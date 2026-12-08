"use strict";
// Facts, topics and online links read from an event's own words
// (server/calendar/facts.js), and the shared tag vocabulary
// (web/calendar/tagwords.js) on both sides: events and questions.
// Invented events and questions only.
//   NODE_OPTIONS=--max-old-space-size=384 node --test test/tags.test.cjs
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const facts = require("../server/calendar/facts");
const tags = require("../server/calendar/tags");
const words = require("../web/calendar/tagwords");
const lib = require("../server/calendar/lib");
const { loadSite } = require("../server/calendar/site");

// A collected event whose source left every field empty.
const listing = (title, description, over = {}) => ({
  id: "x",
  title,
  description,
  source: "Riverton Public Library",
  source_key: "library",
  category: "events",
  location: "Riverton Public Library, 12 Elm Street",
  cost: "",
  registration: "unknown",
  setting: "unknown",
  tags: [],
  ...over,
});
const fill = (title, description, over) => facts.fill(listing(title, description, over));
const inferred = (out, field) => Array.isArray(out.from_description) && out.from_description.includes(field);

// [title, description, field, value]: the value the field gets from the
// words, or undefined when it must stay empty. For "ages" the value is
// "min-max"; for "tags" the topics added (in the vocabulary's order); for
// "notags" topics that must not be added. Traps are marked.
const CASES = [
  // --- where: online, outdoors, indoors, both
  ["Book Club (Virtual)", "", "setting", "online"],
  ["Virtual: Author Talk", "", "setting", "online"],
  ["Genealogy Basics – Online", "", "setting", "online"],
  ["Storytime (Virtual)", "Songs for little ones.", "setting", "online"],
  ["Knitting Circle", "This program will be held on Zoom.", "setting", "online"],
  ["Medicare Basics Webinar", "", "setting", "online"],
  ["Book Chat", "Join us on Zoom.", "setting", "online"],
  ["Book Club", "Join us for a virtual book club.", "setting", "online"],
  ["Charla para padres", "La charla será por Zoom.", "setting", "online"],
  ["Taller", "Taller virtual para padres.", "setting", "online"],
  ["Virtual Reality Lab", "Try the headsets.", "setting", undefined], // trap
  ["Tech Help", "Register online at our website.", "setting", undefined], // trap
  ["Lecture", "Online registration is required.", "setting", undefined], // trap
  ["Info Session", "Learn about our online courses.", "setting", undefined], // trap
  ["Storytime Hour", "Zoom link to follow.", "setting", undefined], // trap
  ["Board Meeting", "Watch the live stream on our channel.", "setting", undefined], // trap
  ["Online Safety for Seniors", "Stay safe online. Held in the computer lab.", "setting", undefined], // trap
  ["Zoom Lens Basics", "Learn to use a zoom lens.", "setting", undefined], // trap
  ["Gamers Night", "Online multiplayer tournament in the Teen Room.", "setting", undefined], // trap
  ["Spring Lecture", "This year's lecture will not be held online. Join us at Lakeside Hall.", "setting", undefined], // trap: negated
  ["Local History Night", "Last year this program was held on Zoom; this year it is back in the library auditorium.", "setting", undefined], // trap: another time
  ["Seminar Viewing Party", "Watch a recorded webinar together in the Community Room.", "setting", undefined], // trap: watched in a room
  ["Mystery Readers", "This month's novel follows two neighbors who first meet on Zoom.", "setting", undefined], // trap: a plot
  ["Garden Chat", "Our webinar series returns next month; today's chat is in person.", "setting", undefined], // trap
  ["Talk", "Join us in the Community Room or on Zoom.", "setting", "hybrid"],
  ["Talk", "This is a hybrid event, in person and on Zoom.", "setting", "hybrid"],
  ["Poetry Club", "This program is held on Zoom and at the library.", "setting", "hybrid"],
  ["Charla de jardinería", "Charla virtual y presencial.", "setting", "hybrid"],
  ["Genealogy Help", "Join the meeting: https://zoom.us/j/5551234567", "setting", "online"], // a meeting link
  ["Council Preview", "Join us at the library or online: https://meet.google.com/abc-defg-hij", "setting", "hybrid"],
  ["Summer Concert", "Outdoors on the lawn.", "setting", "outdoors"],
  ["Concert on the Green", "Rain or shine!", "setting", "outdoors"],
  ["Movie Night", "Bring lawn chairs.", "setting", "outdoors"],
  ["Tubing Day", "Outdoors at Pine Hollow Park.", "setting", "outdoors"],
  ["Star Party", "Weather permitting. Meet at the Lakeside lot.", "setting", "outdoors"],
  ["Guided Hike", "", "setting", "outdoors"],
  ["Yoga", "Held outdoors; in rain we move indoors.", "setting", undefined], // trap
  ["Movie Night", "Shown outdoors; in case of rain, in the gym.", "setting", undefined], // trap
  ["Morning Walk", "We'll walk outside if the weather is nice; otherwise in the gym.", "setting", undefined], // trap
  ["Book Sale", "No outside food.", "setting", undefined], // trap
  ["Bird Walk", "", "setting", undefined], // trap: a walk may be anywhere
  ["Dawn Bird Walk", "Meet at the preserve gate.", "setting", "outdoors"], // at an outdoor place (phase 8)
  ["Lights Walk", "Meet at the park gate.", "setting", undefined], // trap: not a nature walk
  ["Trail Club Meeting", "Monthly meeting in the Community Room. This month: planning summer hikes.", "setting", undefined], // trap
  ["Hiking Safety Talk", "A ranger explains how to get ready for a hike.", "setting", undefined], // trap
  ["Walking for Wellness", "A slideshow about local hiking trails, shown in the auditorium.", "setting", undefined], // trap
  ["Outside the Lines: Teen Art", "An exhibit of teen art.", "setting", undefined], // trap
  ["Outdoor Gear Swap", "Held in the middle school gym.", "setting", undefined], // trap
  ["Craft Hour", "Held indoors in the Community Room.", "setting", "indoors"],
  ["Pickleball", "Indoor courts.", "setting", "indoors"],
  ["Indoor Volleyball", "Pickup games.", "setting", "indoors"],
  ["Plant Swap", "Bring indoor plants to trade.", "setting", undefined], // trap
  ["Swim Day", "Indoor/outdoor pool.", "setting", undefined], // trap
  // --- what it costs
  ["Concert", "Free admission.", "cost", "Free"],
  ["Lecture", "Free and open to the public.", "cost", "Free"],
  ["Storytime Hour", "Free! No registration needed.", "cost", "Free"],
  ["Concert on the Lawn", "Free! Bring a blanket.", "cost", "Free"],
  ["Movie Night – FREE", "Popcorn on us.", "cost", "Free"],
  ["Fiesta", "¡Gratis para toda la familia!", "cost", "Free"],
  ["Clase de cocina", "Entrada gratuita.", "cost", "Free"],
  ["Clase de baile", "Clase gratis para toda la familia.", "cost", "Free"],
  ["Gala", "Tickets are $45.", "cost", "$45"],
  ["Open House", "Free parking. Admission $5.", "cost", "$5"],
  ["Spring Recital", "Admission $15. Free parking behind the hall.", "cost", "$15"],
  ["Waffle Breakfast", "Waffles $7 at the door.", "cost", "$7"],
  ["Fall Concert", "Ticket price $12, taxes included.", "cost", "$12"],
  ["Paint Night", "$35 includes all supplies.", "cost", "$35"],
  ["Workshop", "$10 materials fee.", "cost", "$10"],
  ["Gala", "Tickets $45; members free.", "cost", undefined], // a price for some, free for others
  ["Members Evening", "No cost for members, $12 for guests.", "cost", undefined], // trap
  ["Puppet Hour", "No charge for members; others $4.", "cost", undefined], // trap
  ["Open Pottery", "Free for kids under 10, $6 for adults.", "cost", undefined], // trap
  ["Tea", "Free parking in the rear lot.", "cost", undefined], // trap
  ["Coffee Hour", "Free coffee and donuts.", "cost", undefined], // trap
  ["Museum Movie", "Free with museum admission.", "cost", undefined], // trap
  ["Garden Tour", "Free for members.", "cost", undefined], // trap
  ["Clase", "Gratis para miembros.", "cost", undefined], // trap
  ["Benefit Concert", "Suggested donation $10.", "cost", undefined], // trap
  ["Benefit Night", "Free event! $5 suggested donation.", "cost", undefined], // trap
  ["Fundraiser", "Help us raise $5,000 for the library.", "cost", undefined], // trap
  ["Raffle", "Win a $50 gift card!", "cost", undefined], // trap
  ["Bingo Bash", "Cards are free. $50 grand prize!", "cost", undefined], // trap
  ["Tax Clinic", "Free tax help for households earning $58,000 or less.", "cost", undefined], // trap
  ["Cookie Swap", "Bring a $10 wrapped gift to trade.", "cost", undefined], // trap: a gift, not a price
  ["Winter Bazaar", "Admission is free; vendors pay a $30 table fee.", "cost", undefined], // trap
  ["Dinner", "Adults $12, children $6.", "cost", undefined], // two prices
  ["Fun Run", "Registration fee $25 ($30 on the day).", "cost", undefined], // two prices
  ["Family Concert", "This is a smoke-free event for all ages.", "cost", undefined], // trap: "-free"
  ["Teen Night", "An alcohol-free, substance-free evening.", "cost", undefined], // trap
  ["Baking for Diabetics", "A sugar-free class with a nutritionist.", "cost", undefined], // trap
  ["Calm Hour", "A fragrance-free event; please skip perfume.", "cost", undefined], // trap
  ["Parents' Circle", "A judgment-free space for new parents.", "cost", undefined], // trap
  ["Winter Recital", "Tickets at the box office. The library also hosts free programs every Friday.", "cost", undefined], // trap: other events
  ["Riverton Chorale", "Tickets at the door. See our other free concerts on the website.", "cost", undefined], // trap
  ["Late Show", "Feel free to stay after for a chat with the cast.", "cost", undefined], // trap
  ["Benefit Supper", "Please note that this is not a free event.", "cost", undefined], // trap: negated
  ["Concierto de primavera", "La entrada no es gratuita.", "cost", undefined], // trap: negated
  ["Harvest Lecture", "Free admission ended last season; tickets are sold at the door.", "cost", undefined], // trap
  ["Swing Night", "Free will offering at the door.", "cost", undefined], // trap
  ["Lego Hour", "Free play with bricks for all.", "cost", undefined], // trap
  ["Author Evening", "The Lakeside Free Library hosts a local author.", "cost", undefined], // trap: a name
  ["Yoga Basics", "Free mats to borrow. Class fee applies.", "cost", undefined], // trap
  // --- registration
  ["Workshop", "Registration is required.", "registration", "required"],
  ["Workshop", "Space is limited; please register.", "registration", "required"],
  ["Workshop", "Register online at riverton.example.", "registration", "required"],
  ["Class", "Sign up at the front desk.", "registration", "required"],
  ["Class", "To register, call the front desk.", "registration", "required"],
  ["First Aid Course", "For ages 11 to 15. Must pre-register.", "registration", "required"],
  ["Clase", "Se requiere inscripción.", "registration", "required"],
  ["Noche de juegos", "Evento gratuito. Se requiere inscripción.", "registration", "required"],
  ["Concert", "Tickets required.", "registration", "required"],
  ["Workshop", "No registration required.", "registration", "drop-in"],
  ["Workshop", "Registration is not required.", "registration", "drop-in"],
  ["Workshop", "Registration encouraged but not required.", "registration", "drop-in"],
  ["Yarn Club", "Registration is not required, but appreciated.", "registration", "drop-in"],
  ["Documentary Night", "RSVP appreciated but not required.", "registration", "drop-in"],
  ["Open Studio", "Drop in anytime between 2 and 4.", "registration", "drop-in"],
  ["Kids Drop-In Blocks", "Build with bricks.", "registration", "drop-in"],
  ["Trivia", "Walk-ins welcome.", "registration", "drop-in"],
  ["Concert", "No tickets needed, just come by.", "registration", "drop-in"],
  ["Clase", "No se requiere inscripción.", "registration", "drop-in"],
  ["Voter Drive", "Register to vote at the table.", "registration", undefined], // trap
  ["Voter Sign-Up Table", "Residents must register to vote by the deadline. Stop by our table.", "registration", undefined], // trap
  ["Harvest Potluck", "Sign up to bring a side dish!", "registration", undefined], // trap
  ["Robot Club", "Registration is encouraged. Register online at the library website.", "registration", undefined], // trap
  ["Poetry Circle", "Registration recommended. Sign up at the desk.", "registration", undefined], // trap
  ["Craft Market", "Vendors must register by October 1. Shoppers welcome.", "registration", undefined], // trap
  ["Invention Fair", "Students must register their projects by April 1.", "registration", undefined], // trap
  ["Plant Sale", "Volunteers must register to help set up.", "registration", undefined], // trap
  ["Library News", "Sign up for our newsletter to hear about new programs.", "registration", undefined], // trap
  ["Field Trip", "Registration required for the bus.", "registration", undefined], // trap
  ["Talk", "RSVP appreciated.", "registration", undefined], // trap
  ["Food Drive", "Please drop in the box any cans.", "registration", undefined], // trap
  ["Workshop", "No registration required; please register for the lunch.", "registration", undefined], // both
  ["Lego Club", "Registration opens December 1.", "registration", undefined], // trap
  // --- ages
  ["First Aid Course", "For ages 11 to 15. Must pre-register.", "ages", "11-15"],
  ["Trivia Night", "Adults only. Teams of up to six.", "ages", "18-"],
  ["Teen Art Lab", "Ages 12 to 18. Supplies provided.", "ages", "12-18"],
  ["Teen Film Night", "For teens. Parents of children ages 5-10 can wait in the craft room.", "ages", undefined], // trap
  ["Senior Social", "For adults 60 and over; grandchildren ages 3-12 are welcome too.", "ages", undefined], // trap
  ["Family Swim", "Children under 8 must be with an adult.", "ages", undefined], // trap
  // --- topics: the title may be enough; the description needs a stronger phrase
  ["Comedy Night", "", "tags", ["comedy"]],
  ["An Evening with Sam Rivera", "The comedian brings a new hour of stories.", "tags", ["comedy"]],
  ["Jazz in the Park", "Live music by the Riverton Trio.", "tags", ["music"]],
  ["Teen Movie Night", "", "tags", ["film"]],
  ["Cine Club", "A different classic each month.", "tags", ["film"]],
  ["Space Otter Movie Marathon", "Three films back to back.", "tags", ["film"]],
  ["Pickleball Open Play", "", "tags", ["sports"]],
  ["Riverton History Talk", "", "tags", ["history", "talks"]],
  ["Martial Arts Demo", "", "tags", ["fitness"]], // not art
  ["Craft Beer Tasting", "", "tags", ["food"]], // not crafts
  ["Cooking Together", "Learn how to prepare this meal: a bowl of vegetable soup.", "tags", ["food"]],
  ["Experiment with Flavors", "A spice-blending class with a local chef.", "tags", ["food"]],
  ["Chicken BBQ Fundraiser", "Half chicken dinners to go.", "tags", ["food", "charity"]],
  ["Coat Drive", "Bring gently used coats.", "tags", ["charity"]],
  ["Caregiver Support Group", "Meets monthly.", "tags", ["health", "support groups"]],
  ["Holiday Sing-Along", "Carols by the fireplace.", "tags", ["music", "holiday"]],
  ["Cat in the Hat Storytime", "Stories by a famous author of rhymes.", "tags", ["books", "storytime"]],
  ["Reading Hour", "Stand up and stretch between chapters.", "tags", ["books"]],
  ["Toddler Rhyme Time", "Children must come with a parent or caregiver.", "tags", ["storytime"]],
  ["Book Signing", "Meet at the Fair Street door of the bookshop.", "tags", ["books"]],
  ["Fossil Fuel Forum", "A discussion of the town pension fund.", "tags", ["talks"]],
  ["Fall Concert", "Ticket price $12, taxes included.", "tags", ["music"]],
  ["Stretching Your Grocery Budget", "Tips for saving money at the store.", "tags", ["finance"]],
  ["Crafting a Winning Resume", "One-on-one help with job applications.", "tags", ["careers"]],
  ["Movie in the Park", "Pets welcome.", "tags", ["film"]], // not animals
  ["Fair Housing Workshop", "", "tags", undefined], // trap
  ["Hot Dog Social", "", "tags", ["social"]], // not animals
  ["Stand-Up Paddleboarding", "", "tags", undefined], // trap
  ["Raffle", "Drawing at 3 pm.", "tags", undefined], // trap
  ["Door Prize Drawing", "Tickets sold at the door all evening.", "tags", undefined], // trap
  ["Solar Panel Info Night", "", "tags", undefined], // trap
  ["Gala", "Volunteer docents lead tours of the historic downtown.", "tags", undefined], // trap
  ["Play-Based Learning for Toddlers", "A play-based class for toddlers and their caregivers.", "tags", undefined], // trap
  ["Pond Loop Walk", "A fair-weather stroll around the pond.", "tags", undefined], // trap
  ["Fix-It Clinic: Lamps and Speakers", "Volunteers repair small appliances.", "tags", undefined], // trap
  ["Small Business Saturday Stroll", "Shop local stores on Main Street.", "tags", undefined], // trap
  ["Library Closed", "The library is closed for the holiday. Due to COVID precautions, masks are optional.", "tags", undefined], // trap
  ["Teen Advisory Board", "Plan next season's teen programs: games, films and art nights.", "tags", undefined], // trap: a list of other programs
  ["Space Otter Movie Marathon", "Three films back to back.", "notags", ["fitness"]],
  ["Chicken BBQ Fundraiser", "Half chicken dinners to go.", "notags", ["animals"]],
  ["Cat in the Hat Storytime", "Stories by a famous author of rhymes.", "notags", ["animals"]],
  ["Reading Hour", "Stand up and stretch between chapters.", "notags", ["comedy", "fitness"]],
  ["Experiment with Flavors", "A spice-blending class with a local chef.", "notags", ["science"]],
  ["Toddler Rhyme Time", "Children must come with a parent or caregiver.", "notags", ["health"]],
];

const got = (out, field) => {
  if (field === "tags") return inferred(out, "tags") ? out.tags_from_description : undefined;
  if (field === "notags") return out.tags_from_description || [];
  if (!inferred(out, field)) return undefined;
  if (field === "ages") return `${out.age_min ?? ""}-${out.age_max ?? ""}`;
  return out[field];
};

test("tagger: the case table (traps included)", () => {
  assert.ok(CASES.length >= 180, String(CASES.length));
  const wrong = [];
  for (const [title, description, field, want] of CASES) {
    const value = got(fill(title, description), field);
    if (field === "notags") {
      const bad = want.filter((t) => value.includes(t));
      if (bad.length) wrong.push(`${title} | ${description} | got topics ${bad.join(", ")}`);
    } else if (JSON.stringify(value) !== JSON.stringify(want))
      wrong.push(`${title} | ${description} | ${field}: got ${JSON.stringify(value)}, want ${JSON.stringify(want)}`);
  }
  assert.equal(wrong.join("\n"), "");
});

test("tagger: a value the source states is never replaced; topics are added to its tags", () => {
  const stated = fill("Talk", "This program will be held on Zoom. Free admission. Registration required.", {
    cost: "$5",
    registration: "drop-in",
    setting: "indoors",
    tags: ["lectures"],
  });
  assert.equal(stated.cost, "$5");
  assert.equal(stated.registration, "drop-in");
  assert.equal(stated.setting, "indoors");
  // The source's own tag stays first; the topic read from the title is
  // added after it, and listed as read from the description.
  assert.deepEqual(stated.tags, ["lectures", "talks"]);
  assert.deepEqual(stated.tags_from_description, ["talks"]);
  assert.deepEqual(stated.from_description, ["tags"]);
  // A library's own "Social" tag does not stop a cooking class being food.
  const social = fill("Cooking with Kids", "Learn to bake bread.", { tags: ["Social"] });
  assert.deepEqual(social.tags, ["Social", "food"]);
  // A topic the source already gave is not added twice.
  assert.equal(fill("Jazz Night", "", { tags: ["Music"] }).tags_from_description, undefined);
});

test("tagger: plain online wording beats an indoors that came only from a default", () => {
  const out = fill("Knitting Circle", "This program will be held on Zoom.", {
    setting: "indoors",
    from_defaults: ["setting"],
  });
  assert.equal(out.setting, "online");
  assert.ok(inferred(out, "setting"));
  // A price in the text replaces a source's "Free" default.
  const priced = fill("Gala", "Tickets are $45.", { cost: "Free", from_defaults: ["cost"] });
  assert.equal(priced.cost, "$45");
  // Several prices: the default is wrong and the price unclear.
  const unclear = fill("Dinner", "Adults $12, children $6.", { cost: "Free", from_defaults: ["cost"] });
  assert.equal(unclear.cost, "");
  // An amount that is not a price for taking part leaves the default alone.
  assert.equal(fill("Cookie Swap", "Bring a $10 wrapped gift.", { cost: "Free", from_defaults: ["cost"] }).cost, "Free");
  assert.equal(fill("Bazaar", "Vendors pay a $30 table fee.", { cost: "Free", from_defaults: ["cost"] }).cost, "Free");
});

test("tagger: topics only for collected events, never more than the limit", () => {
  const defaults = fill("Comedy Night", "", { tags: ["seniors"], from_defaults: ["tags"] });
  assert.deepEqual(defaults.tags, ["seniors", "comedy"]);
  // A meeting agenda names subjects that are not what the meeting is.
  assert.deepEqual(fill("Board Meeting", "Agenda: park trail, music festival permit.", { category: "government" }).tags, []);
  // A member's own listing: their tags are theirs.
  assert.deepEqual(fill("Comedy Night", "", { source_key: "community" }).tags, []);
  const many = fill("Jazz Concert", "Comedy, dance, chess, yoga, hiking, cooking, robots and poetry.", {
    tags: Array.from({ length: 10 }, (_, i) => "t" + i),
  });
  assert.equal(many.tags.length, tags.MAX_TAGS);
  assert.equal(fill("Jazz", "", { tags: Array.from({ length: 12 }, (_, i) => "t" + i) }).from_description, undefined);
});

test("tagger: a person's correction sticks", () => {
  // "Not free", "not online", "no such topic": listed in not_inferred,
  // the description does not fill them again.
  const text = "Free admission. This program is held on Zoom: https://zoom.us/j/5550001111. A jazz concert.";
  const before = fill("Evening", text);
  assert.deepEqual(before.from_description, ["cost", "setting", "online_url", "tags"]);
  const after = fill("Evening", text, { not_inferred: ["cost", "setting", "online_url", "tags:music"] });
  assert.equal(after.cost, "");
  assert.equal(after.setting, "unknown");
  assert.equal(after.online_url, undefined);
  assert.equal(after.from_description, undefined);
  // Only the topic named is withheld.
  const one = fill("Jazz and Poetry Night", "", { not_inferred: ["tags:music"] });
  assert.deepEqual(one.tags_from_description, ["books"]);
  // Corrections are checked when stored.
  assert.deepEqual(lib.notInferred(["COST", "tags:music", "secret", "tags:<b>", 5, "setting"]), ["cost", "tags:music", "setting"]);
});

test("tagger: the shared vocabulary follows the site's settings", () => {
  const { value, problems } = tags.settings({
    add: { pickleball: ["pickleball"], music: ["steel drum"], sports: [], online: { ask: ["livestreamed"] } },
    not: { art: ["art deco"] },
    meeting_hosts: ["meet.riverton.example"],
    _note: "comments are ignored",
    surprise: 1,
  });
  assert.deepEqual(problems, ["tags.surprise is not a setting; ignored."]);
  const v = tags.compile(value);
  assert.deepEqual(tags.topicsOf("Pickleball Open Play", "", v), ["pickleball"]); // sports switched off
  assert.deepEqual(tags.topicsOf("Evening", "A steel drum band.", v), ["music"]);
  assert.deepEqual(tags.topicsOf("Art Deco Walk", "", v), []);
  // The same words name the tag in a question.
  assert.deepEqual(words.tagsOfQuestion("pickleball this weekend", v).map((t) => t.tag), ["pickleball"]);
  assert.deepEqual(words.tagsOfQuestion("steel drum", v).map((t) => t.tag), ["music"]);
  assert.deepEqual(words.tagsOfQuestion("livestreamed talks", v).map((t) => t.tag), ["online", "talks"]);
  assert.deepEqual(words.tagsOfQuestion("art deco", v), []);
  // A site's meeting host: a link there is the way in.
  const out = facts.fill(listing("Board Q&A", "Join at https://meet.riverton.example/board-q-a"), { vocabulary: v });
  assert.equal(out.online_url, "https://meet.riverton.example/board-q-a");
  assert.equal(out.setting, "online");
  // builtin: false keeps only the site's own tags.
  const own = tags.compile(tags.settings({ builtin: false, add: { robotics: ["robot"] } }).value);
  assert.deepEqual(tags.topicsOf("Comedy Robot Night", "", own), ["robotics"]);
  assert.deepEqual(words.tagsOfQuestion("free comedy", own), []);
  // Bad values are reported and left out; the good ones still count.
  const bad = tags.settings({
    add: { "": ["x"], ok: "not a list", mixed: [1, "word"], fine: ["chorus line"], odd: { title: ["x"], other: [] } },
    not: { nosuchtag: ["x"] },
    meeting_hosts: ["not a host", "meet.example.org"],
    builtin: "yes",
  });
  assert.equal(bad.problems.length, 7, bad.problems.join("; "));
  assert.deepEqual(bad.value.meeting_hosts, ["meet.example.org"]);
  const kept = tags.compile(bad.value);
  assert.deepEqual(tags.topicsOf("Word Night", "", kept), []);
  assert.deepEqual(tags.topicsOf("Chorus Line Revue", "", kept), ["music", "fine"]);
  // Through the site: lib.create(site).fill uses the site's vocabulary, and
  // the page gets the same settings.
  const site = loadSite({ base_url: "https://calendar.example.org", tags: { add: { pickleball: ["pickleball"] } } });
  const L = lib.create(site);
  assert.deepEqual(L.fill(listing("Pickleball Open Play", "")).tags, ["sports", "pickleball"]);
  const { publicSite } = require("../server/calendar/site");
  const page = words.compile(JSON.parse(JSON.stringify(publicSite(site))).tags);
  assert.deepEqual(words.tagsOfQuestion("pickleball", page).map((t) => t.tag), ["sports", "pickleball"]);
});

test("tagger: capitals, plurals, hyphens, accents and how far the description is read", () => {
  const v = tags.compile(tags.settings(null).value);
  assert.deepEqual(tags.topicsOf("STEM Club", "", v), ["science"]);
  assert.deepEqual(tags.topicsOf("Stem Cuttings", "", v), []); // STEM is written in capitals
  assert.deepEqual(tags.topicsOf("Evening", "Three concerts this week.", v), ["music"]);
  assert.deepEqual(tags.topicsOf("Evening", "A night of stand-up comedy.", v), ["comedy"]);
  assert.deepEqual(tags.topicsOf("Evening", "Please stand up for the anthem.", v), []);
  assert.deepEqual(tags.topicsOf("Reunión de jardinería", "", v), ["gardening"]);
  assert.deepEqual(tags.topicsOf("Evening", "Visit the farmers' market.", v), ["food", "market"]);
  const late = "x ".repeat(tags.DESCRIPTION_READ) + "jazz";
  assert.deepEqual(tags.topicsOf("Evening", late, v), []);
  // Phrase syntax.
  assert.deepEqual(words.expand("(a|b) c (d)?"), ["a c d", "a c", "b c d", "b c"]);
});

// ------------------------------------------------------------- online link

test("online link: each source of the link", () => {
  // The listing's location is the link.
  const loc = fill("Book Talk", "An author on her new novel.", { location: "https://zoom.us/j/5551112222" });
  assert.equal(loc.online_url, "https://zoom.us/j/5551112222");
  assert.equal(loc.setting, "online");
  // A meeting link in the title.
  const title = fill("Tech Q&A https://meet.google.com/abc-defg-hij", "Bring your questions.");
  assert.equal(title.online_url, "https://meet.google.com/abc-defg-hij");
  // In the description, exactly as published (query string and all).
  const hosts = [
    "https://zoom.us/j/5551234567?pwd=Ab12",
    "https://riverton.zoom.us/w/5551234567",
    "https://meet.google.com/abc-defg-hij",
    "https://teams.microsoft.com/l/meetup-join/19%3ameeting_x/0",
    "https://teams.live.com/meet/9876543210",
    "https://riverton.webex.com/meet/library",
    "https://meet.goto.com/555123456",
    "https://global.gotomeeting.com/join/555123456",
    "https://www.youtube.com/live/AbCdEf12345",
    "https://www.facebook.com/RivertonLibrary/live",
    "https://www.twitch.tv/rivertonlibrary",
    "https://vimeo.com/event/123456",
  ];
  for (const url of hosts) {
    const out = fill("Evening Program", `Join here: ${url}.`);
    assert.equal(out.online_url, url, url);
    assert.equal(out.setting, "online", url);
    assert.ok(inferred(out, "online_url"), url);
  }
  // A watch link counts only when the text says it is live.
  assert.equal(fill("Concert", "Watch live: https://youtu.be/AbCdEf12345").online_url, "https://youtu.be/AbCdEf12345");
  assert.equal(fill("Concert", "Watch it here: https://youtu.be/AbCdEf12345").online_url, undefined);
  // A Facebook event page gives the address of an event already online.
  assert.equal(fill("Storytime (Virtual)", "Details: https://www.facebook.com/events/12345").online_url, "https://www.facebook.com/events/12345");
  assert.equal(fill("Storytime", "Details: https://www.facebook.com/events/12345").online_url, undefined);
});

test("online link: guards", () => {
  const none = [
    // The text says the event is not online.
    ["Annual Lecture", "This lecture will not be held online. https://zoom.us/j/5551234567"],
    ["Annual Lecture", "In-person only; no Zoom this year. https://zoom.us/j/5551234567"],
    // Last year's, a recording of a past event.
    ["History Talk", "Last year's talk on Zoom: https://zoom.us/j/5551234567"],
    ["History Talk", "Watch the recording of the spring talk: https://www.youtube.com/watch?v=AbCdEf12345"],
    ["History Talk", "Missed it? https://zoom.us/rec/share/AbCdEf"],
    // The organizer's home page, any host.
    ["Library Night", "Details at https://zoom.us/"],
    ["Library Night", "Details at https://riverton-library.example/"],
    // A sign-up link: register online, then the link is sent.
    ["Webinar Prep", "Register online at https://zoom.us/webinar/register/WN_abc123"],
    ["Webinar Prep", "Register at https://attendee.gotowebinar.com/register/555"],
    ["Webinar Prep", "To register, visit https://zoom.us/j/5551234567"],
    // Not https; not a meeting host; no assembling from a meeting number.
    ["Evening", "Join at http://zoom.us/j/5551234567"],
    ["Evening", "Meeting ID 555 123 4567, passcode 1234, on Zoom at the library."],
    ["Evening", "More at https://riverton-library.example/events/evening"],
    // Watched together in a room.
    ["Webinar Watch Party", "Watch together in Room B: https://zoom.us/j/5551234567"],
  ];
  for (const [title, description] of none) assert.equal(fill(title, description).online_url, undefined, description);
});

test("online link: precedence and marks", () => {
  const text = "Join on Zoom: https://zoom.us/j/5551234567";
  // A link the source (or the event's page) states always wins.
  const stated = fill("Talk", text, { online_url: "https://meet.google.com/xyz-abcd-efg" });
  assert.equal(stated.online_url, "https://meet.google.com/xyz-abcd-efg");
  assert.ok(!inferred(stated, "online_url"));
  // ... and says the event is online when the source left the setting.
  assert.equal(stated.setting, "online");
  // The location link comes before one in the words.
  const both = fill("Talk", text, { location: "https://teams.live.com/meet/1234567" });
  assert.equal(both.online_url, "https://teams.live.com/meet/1234567");
  // A setting the source stated stays; the link is not used for an
  // event it says is held indoors.
  const indoors = fill("Talk", text, { setting: "indoors" });
  assert.equal(indoors.setting, "indoors");
  assert.equal(indoors.online_url, undefined);
  // A link and a place to attend: in person and online.
  const hybrid = fill("Talk", "Join us in the Community Room or here: https://zoom.us/j/5551234567");
  assert.equal(hybrid.setting, "hybrid");
  assert.equal(hybrid.online_url, "https://zoom.us/j/5551234567");
  // A source's "mixed" is indoor and outdoor: a link in its text is not used.
  const fair = fill("Fair", "Booths inside and out. Planning call: https://zoom.us/j/5551234567", { setting: "mixed" });
  assert.equal(fair.setting, "mixed");
  assert.equal(fair.online_url, undefined);
  // Stored values are checked: https only.
  assert.equal(lib.httpsURL("https://zoom.us/j/1"), "https://zoom.us/j/1");
  for (const bad of ["http://zoom.us/j/1", "javascript:alert(1)", "https://zoom.us/j/1\nX", "https://u:p@zoom.us/j/1"])
    assert.equal(lib.httpsURL(bad), "", bad);
  const L = lib.create(loadSite({ base_url: "https://calendar.example.org" }));
  assert.equal(L.normalize({ id: "a", title: "T", date: "2026-12-01", online_url: "javascript:x" }).online_url, "");
});

test("online link: the three ways in, in the .ics file", () => {
  const L = lib.create(loadSite({ base_url: "https://calendar.example.org", timezone: "America/Chicago" }));
  const base = "https://calendar.example.org";
  const event = (over) =>
    L.normalize({ id: "o1", title: "Online Book Club", date: "2026-12-03", time: "19:00", location: "Riverton Public Library, 12 Elm Street", setting: "online", ...over });
  const line = (ics, name) => (ics.replace(/\r\n /g, "").split("\r\n").find((l) => l.startsWith(name + ":")) || "").slice(name.length + 1);
  // 1. A link to join: URL and, online only, LOCATION are the link.
  const join = L.ics([event({ online_url: "https://zoom.us/j/5551234567?pwd=Ab12" })], base);
  assert.equal(line(join, "URL"), "https://zoom.us/j/5551234567?pwd=Ab12");
  assert.equal(line(join, "LOCATION"), "https://zoom.us/j/5551234567?pwd=Ab12");
  assert.match(line(join, "DESCRIPTION"), /Join online: https:\/\/zoom\.us\/j\/5551234567\?pwd=Ab12/);
  // 2. and 3. No link to join: the place reads "Online", the event's own
  // page stays the URL.
  const signup = L.ics([event({ registration_url: "https://riverton.example/register/1" })], base);
  assert.equal(line(signup, "LOCATION"), "Online");
  assert.equal(line(signup, "URL"), base + "/calendar?event=o1");
  // Hybrid: the street address stays the place, the link is the URL.
  const hybrid = L.ics([event({ setting: "hybrid", online_url: "https://zoom.us/j/1" })], base);
  assert.equal(line(hybrid, "LOCATION"), "Riverton Public Library\\, 12 Elm Street");
  assert.equal(line(hybrid, "URL"), "https://zoom.us/j/1");
  // Indoor and outdoor ("mixed") is not online: no link, the event's page.
  const fair = L.ics([event({ setting: "mixed", online_url: "https://zoom.us/j/1" })], base);
  assert.equal(line(fair, "URL"), base + "/calendar?event=o1");
  assert.equal(line(fair, "LOCATION"), "Riverton Public Library\\, 12 Elm Street");
  // Read from the description: said so.
  const read = L.ics([{ ...event({ online_url: "https://zoom.us/j/1", cost: "Free" }), from_description: ["online_url", "cost"] }], base);
  assert.match(line(read, "DESCRIPTION"), /link found in the event's description/);
  assert.match(line(read, "DESCRIPTION"), /Cost: Free \(read from the event's description\)/);
  // Online read from the description never hides the venue: it stays the
  // LOCATION, the link goes in URL and the description.
  const guessed = L.ics([{ ...event({ online_url: "https://zoom.us/j/1" }), from_description: ["setting", "online_url"] }], base);
  assert.equal(line(guessed, "LOCATION"), "Riverton Public Library\\, 12 Elm Street");
  assert.equal(line(guessed, "URL"), "https://zoom.us/j/1");
  assert.match(line(guessed, "DESCRIPTION"), /Join online: https:\/\/zoom\.us\/j\/1/);
  // Read, but no venue to keep: "Online" or the link.
  const noVenue = L.ics([{ ...event({ location: "", online_url: "https://zoom.us/j/1" }), from_description: ["setting"] }], base);
  assert.equal(line(noVenue, "LOCATION"), "https://zoom.us/j/1");
  const linkOnly = L.ics([{ ...event({ location: "https://zoom.us/j/2", online_url: "https://zoom.us/j/2" }), from_description: ["setting"] }], base);
  assert.equal(line(linkOnly, "LOCATION"), "https://zoom.us/j/2");
});

test("online link: the three ways in, on the page", () => {
  // The page's helpers, run as the page runs them.
  const src = fs.readFileSync(path.join(__dirname, "../web/calendar/calendar.js"), "utf8");
  const pick = (name) => {
    const at = src.indexOf(`  function ${name}(`);
    assert.ok(at > 0, name);
    let depth = 0,
      i = src.indexOf("{", at);
    for (; i < src.length; i++) {
      if (src[i] === "{") depth++;
      else if (src[i] === "}" && --depth === 0) break;
    }
    return src.slice(at, i + 1);
  };
  const page = vm.runInNewContext(
    `const escape = (s) => String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");\n${pick("isOnline")}\n${pick("wayIn")}\n${pick("hasVenue")}\n${pick("settingRead")}\n${pick("onlineRead")}\n${pick("placeLabel")}\n${pick("placeHTML")}\n${pick("settingLabel")}\n({ wayIn, placeLabel, placeHTML, settingLabel })`,
  );
  const base = { title: "Book Club", location: "Riverton Public Library, 12 Elm Street", setting: "online", url: "https://riverton.example/events/1" };
  const join = page.wayIn({ ...base, online_url: "https://zoom.us/j/1", registration_url: "https://riverton.example/register" });
  assert.deepEqual([join.label, join.url], ["Join online", "https://zoom.us/j/1"]);
  const signup = page.wayIn({ ...base, registration_url: "https://riverton.example/register" });
  assert.deepEqual([signup.label, signup.url], ["Sign up for the link", "https://riverton.example/register"]);
  const details = page.wayIn(base);
  assert.deepEqual([details.label, details.url], ["Details on the organizer’s page", "https://riverton.example/events/1"]);
  // An online-only event's place is "Online"; one held both ways shows both.
  assert.equal(page.placeLabel(base), "Online");
  assert.equal(page.placeLabel({ ...base, setting: "hybrid", online_url: "https://zoom.us/j/1" }), "Riverton Public Library, 12 Elm Street · and online");
  assert.equal(page.settingLabel({ ...base, setting: "hybrid" }), "In person and online");
  assert.deepEqual(page.wayIn({ ...base, setting: "hybrid" }).label, "Details on the organizer’s page");
  // "mixed" is indoor and outdoor: no way in online, the place as given.
  assert.equal(page.settingLabel({ ...base, setting: "mixed" }), "Indoor & outdoor");
  assert.equal(page.wayIn({ ...base, setting: "mixed", online_url: "https://zoom.us/j/1" }), null);
  assert.equal(page.placeLabel({ ...base, setting: "mixed" }), base.location);
  assert.equal(page.wayIn({ ...base, setting: "indoors" }), null);
  // Online read from the description: the venue stays, "online" follows it
  // with the mark of a value read; only a source's own "online" replaces it.
  const read = { ...base, from_description: ["setting"] };
  assert.equal(page.placeLabel(read), base.location);
  assert.match(page.placeHTML(read), /^Riverton Public Library, 12 Elm Street · <small class="inferred"[^>]*>online<span class="sr-only"> \(from the description\)<\/span><\/small>$/);
  assert.match(page.placeHTML({ ...read, setting: "hybrid" }), /<small class="inferred"[^>]*>and online/);
  assert.equal(page.placeHTML(base), "Online");
  assert.equal(page.placeLabel({ ...read, location: "" }), "Online");
  // A location that is a link, or has one in it, is no venue: "Online",
  // itself read from the description, carries the mark.
  const marked = /^<small class="inferred"[^>]*>Online<span class="sr-only"> \(from the description\)<\/span><\/small>$/;
  assert.match(page.placeHTML({ ...read, location: "https://zoom.us/j/1" }), marked);
  assert.match(page.placeHTML({ ...read, location: "Zoom: https://zoom.us/j/1?pwd=abc" }), marked);
  assert.match(page.placeHTML({ ...read, location: "" }), marked);
  assert.equal(page.placeLabel({ ...base, setting: "hybrid", location: "Zoom: https://zoom.us/j/1" }), "and online");
});

// -------------------------------------------------------------- questions

// [question, tags it names (in order), or [] when it names none]
const QUESTIONS = [
  ["virtual storytime", ["online", "storytime"]],
  ["online book club", ["online", "books"]],
  ["anything I can join from home tonight", ["online"]],
  ["zoom talks this week", ["online", "talks"]],
  ["events on zoom", ["online"]],
  ["livestream concerts", ["online", "music"]],
  ["webinars about medicare", ["online", "finance"]],
  ["free fun on sunday", ["free"]],
  ["free outdoor movies", ["free", "outdoors", "film"]],
  ["no cost activities for kids", ["free"]],
  ["things that are gratis", ["free"]],
  ["free admission museum days", ["free"]], // "museum" is a kind of place, not art (phase 8)
  ["outdoor concerts", ["outdoors", "music"]],
  ["something outside for the kids", ["outdoors"]],
  ["open air market", ["outdoors", "market"]],
  ["indoor activities for a rainy day", ["indoors"]],
  ["things to do inside", ["indoors"]],
  ["drop-in crafts", ["drop-in", "crafts"]],
  ["drop in yoga", ["drop-in", "fitness"]],
  ["no sign up needed", ["drop-in"]],
  ["events where I can just show up", ["drop-in"]],
  ["walk-in tech help", ["drop-in", "technology"]],
  ["classes without registration", ["drop-in"]],
  ["workshops that require registration", ["sign-up required"]],
  ["registration required classes", ["sign-up required"]],
  ["jazz", ["music"]],
  ["live music tonight", ["music"]],
  ["comedy shows", ["comedy"]],
  ["movies for teens", ["film"]],
  ["a play this weekend", ["theater"]],
  ["ballet", ["dance"]],
  ["painting classes", ["art"]],
  ["knitting group", ["crafts"]],
  ["book clubs", ["books"]],
  ["story time for toddlers", ["storytime"]],
  ["board games", ["games"]],
  ["chess club", ["games"]],
  ["tai chi", ["fitness"]],
  ["pickleball", ["sports"]],
  ["bird walk", ["nature"]],
  ["a walk in the woods", ["nature"]],
  ["garden club", ["gardening"]],
  ["pancake breakfast", ["food"]],
  ["genealogy help", ["history"]],
  ["robotics for kids", ["science"]],
  ["help with my iphone", ["technology"]],
  ["flu shots", ["health"]],
  ["english classes", ["language"]],
  ["volunteer opportunities", ["volunteer"]],
  ["food drive", ["charity"]],
  ["grief support group", ["health", "support groups"]],
  ["christmas events", ["holiday"]],
  ["lectures", ["talks"]],
  ["farmers market", ["food", "market"]],
  ["street fair", ["festival"]],
  ["job fair", ["careers"]],
  ["tax help", ["finance"]],
  ["petting zoo", ["animals"]],
  ["fiesta", ["festival"]],
  ["clases de inglés", ["language"]],
  // Questions that must not name a tag
  ["register online", []],
  ["free parking nearby", []],
  ["is the zoom meeting cancelled", []],
  ["what time does the library open", []],
  ["feel free to suggest something", []],
  ["what is on at the town hall", []],
  ["events outside the village", []],
  ["zoom lens workshop", ["art"]],
  ["the play area at the park", []],
  ["hot dog stand", []],
  ["martial arts", ["fitness"]],
  ["fair housing", []],
  ["stand-up paddleboarding", []],
  ["online safety", ["technology"]],
  ["virtual reality", ["technology"]],
  ["alcohol-free new year's eve", ["holiday"]],
  ["a walk in the woods with no sign up", ["nature", "drop-in"]],
];

test("questions: the tags a question names, with its own words", () => {
  assert.ok(QUESTIONS.length >= 60, String(QUESTIONS.length));
  const wrong = [];
  for (const [q, want] of QUESTIONS) {
    // Topics and facets; audience groups and places have their own table.
    const found = words.tagsOfQuestion(q).filter((t) => t.kind === "topic" || t.kind === "facet");
    if (found.map((t) => t.tag).join(",") !== want.join(","))
      wrong.push(`${q}: got ${found.map((t) => `${t.tag}(${t.words})`).join(", ") || "none"}, want ${want.join(", ") || "none"}`);
    for (const t of found) if (q.slice(t.start, t.end) !== t.words) wrong.push(`${q}: offsets of ${t.tag}`);
  }
  assert.equal(wrong.join("\n"), "");
  // The exact words and where they are.
  const [free, virt] = words.tagsOfQuestion("Free  Virtual talks?");
  assert.deepEqual([free.tag, free.words, free.start, free.end], ["free", "Free", 0, 4]);
  // The longest phrase that names the tag: "Virtual talks" (an online talk).
  assert.deepEqual([virt.tag, virt.words, virt.start, virt.end], ["online", "Virtual talks", 6, 19]);
  // "virtual" in a question is the online tag: the word events get it by.
  assert.ok(words.tagsOfText("Book Club (Virtual)", "").includes("online"));
  // A tag named the other way round says so ("not free" names the paid
  // facet).
  const [notOnline] = words.tagsOfQuestion("events that are not online");
  assert.deepEqual([notOnline.tag, notOnline.negated], ["online", true]);
  assert.equal(words.tagsOfQuestion("free events")[0].negated, false);
  // Facets and topics are told apart.
  assert.deepEqual(words.tagsOfQuestion("outdoor jazz").map((t) => t.kind), ["facet", "topic"]);
});

test("questions: the vocabulary runs as a plain script in the page", () => {
  const src = fs.readFileSync(path.join(__dirname, "../web/calendar/tagwords.js"), "utf8");
  for (const ctx of [vm.createContext({}), vm.createContext({ module: { exports: {} } })]) {
    vm.runInContext(src, ctx, { filename: "tagwords.js" });
    const CT = ctx.CalendarTags;
    assert.ok(CT, "global CalendarTags");
    assert.equal(JSON.stringify(CT.tagsOfQuestion("virtual storytime")), JSON.stringify(words.tagsOfQuestion("virtual storytime")));
    const v = CT.compile(CT.settings({ add: { pickleball: ["pickleball"] } }).value);
    assert.equal(CT.tagsOfQuestion("pickleball", v).map((t) => t.tag).join(","), "sports,pickleball");
  }
  // The page loads it before search.js.
  const html = fs.readFileSync(path.join(__dirname, "../web/calendar/index.html"), "utf8");
  assert.ok(html.indexOf("/calendar/assets/tagwords.js") > 0);
  assert.ok(html.indexOf("/calendar/assets/tagwords.js") < html.indexOf("/calendar/assets/search.js"));
});

// ------------------------------------------------- audience and place tags
// An event through tagsOfEvent, its tags split by kind. The organizer is a
// plain events office (no place) unless a row says otherwise.
const builtinKind = (t) => words.compile(null).tags.get(t).kind;
const eventKinds = (title, description, over = {}, v) => {
  const e = { title, description, location: "", source: "Riverton Events Office", source_key: "events", category: "events", tags: [], ...over };
  const all = words.tagsOfEvent(e, v);
  const by = (k) => all.filter((t) => (v ? v.tags.get(t).kind : builtinKind(t)) === k);
  return { topics: by("topic"), audience: by("audience"), places: by("place"), facets: by("facet") };
};
const HALL = { location: "Riverton Town Hall, 1 Main St" };

// [title, description, over, audience groups]. Traps: the words name a
// group that is not who the event is for.
const AUDIENCE_EVENTS = [
  ["Family Movie Night", "", HALL, ["families"]],
  ["Storytime for Families", "", HALL, ["families"]],
  ["Pajama Storytime", "Bring the whole family for stories and songs.", HALL, ["families"]],
  ["Winter Fair", "Family-friendly fun with crafts and cocoa.", HALL, ["families"]],
  ["Lantern Walk", "All ages welcome!", HALL, ["families"]],
  ["Music and Movement", "For kids ages 1-4 and their grown-ups.", HALL, ["families", "babies", "young"]],
  ["Parent and Child Yoga", "", HALL, ["families"]],
  ["Teen Advisory Board", "", HALL, ["teens"]],
  ["Teen Gaming Club", "", HALL, ["teens"]],
  ["Lego Club", "For grades K-4.", HALL, ["kids"]],
  ["Homework Help", "For students in grades 6 to 8.", HALL, ["tweens"]],
  ["Senior Fitness", "", HALL, ["older"]],
  ["Chair Yoga", "For adults 55 and older.", HALL, ["older"]],
  ["Medicare Basics", "For older adults and caregivers.", HALL, ["older"]],
  ["Adult Coloring Club", "", HALL, ["adults"]],
  ["Trivia Night (21+)", "", HALL, ["adults"]],
  ["Baby Lapsit Storytime", "", HALL, ["babies"]],
  ["Toddler Time", "", HALL, ["young"]],
  ["Tween Book Club", "", HALL, ["tweens"]],
  ["Kids Cooking Class", "", HALL, ["kids"]],
  ["Grandparents and Grandkids Craft Day", "", HALL, ["families"]],
  ["Mommy and Me Music", "", HALL, ["families"]],
  ["Sensory Play for Toddlers", "", HALL, ["young"]],
  ["Babysitting Course", "For ages 11-15.", HALL, ["teens"]],
  ["Young Adult Book Club", "", HALL, ["teens"]],
  ["Adult and Child Swim", "", HALL, ["families"]],
  ["Holiday Crafts", "Kids and their caregivers are welcome to drop in.", HALL, ["families"]],
  ["Science Saturday", "Hands-on experiments for children ages 6-10.", HALL, ["kids"]],
  ["Ukulele Jam", "Open to adults of all skill levels.", HALL, ["adults"]],
  ["Read to a Dog", "Children in grades 1-3 practice reading aloud.", HALL, ["kids"]],
  ["Daddy Daughter Dance", "", HALL, ["families"]],
  ["Story Walk", "A story for the whole family along the trail.", HALL, ["families"]],
  // traps
  ["Craft Room Open House", "Parents of children ages 5-10 can visit the craft room.", HALL, []],
  ["Senior Social", "Grandchildren welcome too.", HALL, ["older"]],
  ["Senior Lunch", "For adults 60 and over; grandchildren ages 3-12 are welcome too.", HALL, ["older"]],
  ["Family History Research", "", HALL, []],
  ["Family Court Help Desk", "", HALL, []],
  ["The Pine Hollow Family Band", "Live bluegrass.", HALL, []],
  ["Kids Eat Free Tuesdays", "", HALL, []],
  ["Wine Tasting", "Adults $25, seniors $20.", HALL, []],
  ["Holiday Concert", "Tickets: $15; $10 for seniors and students; free for kids under 12.", HALL, []],
  ["Senior Night", "Honoring our graduating seniors on the basketball team.", HALL, []],
  ["Caregiver Support Group", "For adults caring for aging parents.", HALL, ["adults"]],
  ["Kids Consignment Sale", "", HALL, []],
  ["Child Safety Seat Check", "", HALL, []],
  ["Toy Drive", "Donate new toys for children in need.", HALL, []],
  ["Food Drive", "Help families in need this winter.", HALL, []],
  ["Board of Trustees Meeting", "Discussion of kindergarten enrollment and the teen center.", { ...HALL, category: "government", source_key: "town" }, []],
  ["Babysitter Training", "Learn first aid and child care basics.", HALL, []],
  ["Kidney Health Talk", "", HALL, []],
  ["Family Feud Trivia", "", HALL, []],
  ["Family Planning Clinic", "", HALL, []],
  ["Adult Children of Aging Parents", "", HALL, []],
  ["Wine and Paint Night", "Adults only. No children please.", HALL, ["adults"]],
  ["Lecture: Childhood in the 1800s", "", HALL, []],
  ["Estate Planning Seminar", "Protect your family and your home.", HALL, []],
  ["Book Talk", "The author reads from her novel about a family of five.", HALL, []],
  ["Dog Adoption Day", "Find a dog for your family.", HALL, []],
  ["Blood Drive", "Donors must be 17 or older, or 16 with a parent's consent.", HALL, []],
  ["Library Board Meeting", "", { ...HALL, category: "government", source_key: "town" }, []],
  ["Pumpkin Patch Volunteers Needed", "Help the children's garden committee.", HALL, []],
  ["Comedy Night", "Mature content; not for kids.", HALL, []],
  ["Pumpkin Picking at Riverton Family Farm", "Hayrides and apples.", HALL, []],
  ["Bingo at the Maple Hollow Senior Center", "", HALL, []],
];

test("audience: who an event is for, from its own words (traps included)", () => {
  assert.ok(AUDIENCE_EVENTS.length >= 60, String(AUDIENCE_EVENTS.length));
  assert.ok(AUDIENCE_EVENTS.filter((r) => r[0] === "Craft Room Open House" || AUDIENCE_EVENTS.indexOf(r) > 31).length >= 30);
  const wrong = [];
  for (const [title, description, over, want] of AUDIENCE_EVENTS) {
    const got = eventKinds(title, description, over).audience;
    if (got.join(",") !== want.join(",")) wrong.push(`${title}: got ${got.join(",") || "none"}, want ${want.join(",") || "none"}`);
  }
  assert.equal(wrong.join("\n"), "");
});

test("audience: the stated fields (audience, ages, age_min, age_max)", () => {
  const cases = [
    [{ audience: "Kids" }, "kids"],
    [{ audience: "Families" }, "families"],
    [{ audience: "Seniors" }, "older"],
    [{ ages: ["Ages 3-5"] }, "young"],
    [{ ages: ["Ages 0-2"] }, "babies"],
    [{ ages: ["Ages 1-4"] }, "babies,young"],
    [{ ages: ["Under 5"] }, "babies,young"],
    [{ ages: ["Ages 18-36 months"] }, "babies"],
    [{ ages: ["Babies & toddlers"] }, "babies,young"],
    [{ ages: ["Pre-K"] }, "young"],
    [{ ages: ["Grades K-4"] }, "kids"],
    [{ ages: ["3rd-5th grade"] }, "kids"],
    [{ ages: ["Grades 6-8"] }, "tweens"],
    [{ ages: ["Grades 9-12"] }, "teens"],
    [{ ages: ["Ages 13-18"] }, "teens"],
    [{ ages: ["Young adults"] }, "teens"],
    [{ ages: ["Teens", "Adults"] }, "teens,adults"],
    [{ ages: ["Adults"] }, "adults"],
    [{ ages: ["18+"] }, "adults"],
    [{ ages: ["Adults 60+"] }, "older"], // not every adult
    [{ ages: ["Older adults"] }, "older"],
    [{ ages: ["All ages"] }, "families"],
    [{ ages: ["Ages 3 and up"] }, "families"],
    [{ ages: ["Ages 12+"] }, "teens,adults"],
    [{ ages: ["Ages 5-10"], audience: "Families" }, "families,kids"],
    [{ age_min: 3, age_max: 5 }, "young"],
    [{ age_min: 6, age_max: 12 }, "kids"],
    [{ age_min: 9, age_max: 12 }, "tweens"],
    [{ age_min: 13 }, "teens,adults"],
    [{ age_min: 21 }, "adults"],
    [{ age_min: 55 }, "older"],
    [{ age_min: 0, age_max: 99 }, "families"],
    [{ age_min: "x" }, ""],
    [{ audience: "Parents of teens" }, ""],
    [{ ages: "Ages 6-10" }, ""], // not a list: ignored
  ];
  for (const [fields, want] of cases) assert.equal(words.audienceOfFields(fields).join(","), want, JSON.stringify(fields));
  // A meeting's words name no audience, but its stated fields do.
  const meeting = { title: "Youth Council", description: "For teens in grades 9-12.", category: "government", source_key: "town", ages: ["Teens"] };
  assert.deepEqual(words.kindsOf(meeting).audience, ["teens"]);
  assert.deepEqual(words.kindsOf({ ...meeting, ages: [] }).audience, []);
});

// [title, location, over, place kinds]. Places come from the location (or,
// when it is empty or only a room, the organizer); never the description.
const PLACE_EVENTS = [
  ["Trivia Night", "Maple Hollow Taproom, 12 Main St", {}, ["bar"]],
  ["Open Mic Evening", "Lakeside Brewing Company, 40 Mill Rd", {}, ["bar"]],
  ["Pub Quiz", "The Riverton Tavern", {}, ["bar"]],
  ["Paint and Sip", "Lakeside Winery", {}, ["bar"]],
  ["Chess Club", "Riverton Public Library, Community Room", {}, ["library"]],
  ["Book Club", "Riverton Public Library - Teen Lounge", {}, ["library"]], // a weak "lounge" yields
  ["Craft Fair", "Pine Hollow Park, Pavilion B", {}, ["park"]],
  ["Winter Walk", "Riverton Nature Preserve", {}, ["park"]],
  ["Harvest Day", "Pine Hollow Farm", {}, ["park"]],
  ["Science Night", "Riverton Middle School Gym", {}, ["school"]],
  ["Dance Showcase", "Riverton High School Auditorium", {}, ["school", "theater venue"]],
  ["Holiday Concert", "Riverton Playhouse, 5 Main St", {}, ["theater venue"]],
  ["Choir Concert", "Riverton Grace Church, Fellowship Hall", {}, ["place of worship"]],
  ["Quilt Exhibit", "Lakeside History Museum", {}, ["museum"]],
  ["Breakfast Social", "Maple Hollow Diner", {}, ["restaurant"]],
  ["Knitting Circle", "Riverton Bean Cafe", {}, ["cafe"]],
  ["Lego Club", "", { organizer: "Lakeside Public Library" }, ["library"]],
  ["Tech Help", "Meeting Room B", { organizer: "Lakeside Public Library" }, ["library"]],
  ["Jazz Brunch", "", { source: "Maple Hollow Brewing Co.", source_key: "brewery" }, ["bar"]],
  // traps
  ["Book Swap", "12 Library Lane, Riverton", {}, []],
  ["Yard Sale", "45 Park Avenue", {}, []],
  ["Town Forum", "Riverton Town Hall", {}, []],
  ["Clothing Drive", "Church Street Commons", {}, []],
  ["Readers Theater", "Riverton Community Center", { organizer: "Riverton Theater Company" }, []],
  ["Cleanup Day", "Riverton Community Center", { organizer: "Friends of Pine Hollow Park" }, []],
  ["Bus Trip", "Lakeside Park & Ride lot", {}, []],
  ["Job Fair", "Riverton Office Park, Suite 200", {}, []],
  ["Ballet Recital", "Riverton Ballet School", {}, []],
  ["Seed Swap", "Riverton Garden Center", {}, []],
  ["Bingo", "Maple Hollow Senior Center", {}, []],
  ["Saving for College", "Online", { organizer: "Riverton Public Library", setting: "online" }, []],
  ["Movie Night", "Pine Hollow Apartments Clubhouse", {}, []],
  ["Snack Bar Volunteers", "Riverton Community Center, Snack Bar", {}, []],
  ["Legal Clinic", "Riverton Bar Association, 3 Court St", {}, []],
  ["Family Swim", "Riverton Aquatic Center", {}, []],
  ["Garden Talk", "Riverton Community Center", { description: "Walk to the park after the talk, then lunch at a pub." }, []],
];

test("places: what kind of place an event is in, from its location and organizer (traps included)", () => {
  assert.ok(PLACE_EVENTS.length >= 30, String(PLACE_EVENTS.length));
  const wrong = [];
  for (const [title, location, over, want] of PLACE_EVENTS) {
    const { description = "", ...rest } = over;
    const got = eventKinds(title, description, { location, ...rest }).places;
    if (got.join(",") !== want.join(",")) wrong.push(`${title} @ ${location}: got ${got.join(",") || "none"}, want ${want.join(",") || "none"}`);
  }
  assert.equal(wrong.join("\n"), "");
  // The same through placesOf.
  assert.deepEqual(words.placesOf("Lakeside Brewing Company", ""), ["bar"]);
  assert.deepEqual(words.placesOf("", "Lakeside Public Library"), ["library"]);
  assert.deepEqual(words.placesOf("Riverton Community Center", "Lakeside Public Library"), []);
  assert.deepEqual(words.placesOf("", "Lakeside Public Library", null, true), []);
});

// [title, description, over, topics]: a venue's name gives no topic; what
// happens there does.
const VENUE_EVENTS = [
  ["Holiday Concert at the Riverton Theater", "An evening of carols.", {}, ["music", "holiday"]],
  ["Holiday Concert", "An evening of carols at the Riverton Theater.", { location: "Riverton Theater" }, ["music", "holiday"]],
  ["Walking Tour of Downtown", "Meet at the Lakeside Playhouse.", {}, []],
  ["Jazz Night at Maple Hollow Brewing", "", {}, ["music"]],
  ["Trivia Night at the Lakeside Art Museum", "", {}, ["games"]],
  ["Book Sale at Pine Hollow Park", "", {}, ["books", "market"]],
  ["Craft Fair at the Riverton Historical Society Museum", "", {}, ["market"]],
  ["Comedy Night", "Join us at the Riverton Music Hall for a night of laughs.", { location: "Riverton Music Hall" }, ["comedy"]],
  ["Story Time at the Pine Hollow Nature Center", "", {}, ["storytime"]],
  ["Dinner at the Lakeside Sports Bar & Grill", "", {}, ["food"]],
  ["Riverton Theater presents A Winter Carol Sing", "", { organizer: "Riverton Theater" }, []],
  ["Yoga", "Class meets at the Riverton Dance Studio.", {}, ["fitness"]],
  ["Bingo", "Held in the Lakeside Arts Center gallery.", {}, ["games"]],
  ["Open House at the Lakeside Science Museum", "", {}, []],
  // what happens still counts
  ["Concert in the Park", "", {}, ["music"]],
  ["Art in the Park", "", {}, ["art"]],
  ["Music at the Museum", "", {}, ["music"]],
  ["Nature Walk at Riverton Preserve", "", {}, ["nature"]],
  ["Dance at the Riverton Community Center", "", {}, ["dance"]],
  ["Art Show", "Art from local students at the Riverton Arts Center.", {}, ["art"]],
];

test("places: a venue's name never gives a topic", () => {
  const wrong = [];
  for (const [title, description, over, want] of VENUE_EVENTS) {
    const got = eventKinds(title, description, over).topics;
    if (got.join(",") !== want.join(",")) wrong.push(`${title}: got ${got.join(",") || "none"}, want ${want.join(",") || "none"}`);
  }
  assert.equal(wrong.join("\n"), "");
  // The words of the venue are marked; the facts step sees the same.
  const ms = words.read("Holiday Concert at the Riverton Theater", "", null, { location: "", organizer: "" });
  assert.ok(!ms.some((m) => m.tag === "theater"));
  const out = facts.fill(listing("Holiday Concert", "Carols at the Riverton Playhouse.", { location: "Riverton Playhouse" }), { kinds: true });
  assert.deepEqual(out.tags_from_description, ["music", "holiday"]);
  assert.deepEqual(out.place_tags, ["theater venue"]);
});

// [title, description, location, nature?]
const NATURE_EVENTS = [
  ["Bird Walk", "", "", true],
  ["Wildflower Hike", "", "", true],
  ["Full Moon Hike", "", "", true],
  ["Garden Walk", "", "", true],
  ["Butterfly Count", "", "", true],
  ["Pond Study for Kids", "", "", true],
  ["Owl Prowl", "Listen for owls on a night walk in the woods.", "", true],
  ["Trail Cleanup", "", "Pine Hollow Park", true],
  ["Winter Walk", "Meet at the kiosk.", "Riverton Nature Preserve", true],
  ["Volunteer Workday", "", "Lakeside Nature Preserve", true],
  // traps
  ["Walk for Hunger 5K", "", "Pine Hollow Park", false],
  ["Historic Homes Walking Tour", "", "", false],
  ["Walk-In Flu Clinic", "", "", false],
  ["Trail Mix Snack Workshop", "", "", false],
  ["Paper Trail: Records Talk", "", "", false],
  ["Human Nature Book Discussion", "", "", false],
  ["Beer Garden Social", "", "", false],
  ["Ghost Walk", "", "Riverton Woods", false],
  ["Charity Walk", "", "Lakeside Park", false],
  ["Nature of Grief Workshop", "", "", false],
];

test("nature: walks, hikes, birding, gardens and preserves (traps included)", () => {
  const wrong = [];
  for (const [title, description, location, want] of NATURE_EVENTS) {
    const got = eventKinds(title, description, { location }).topics.includes("nature");
    if (got !== want) wrong.push(`${title}: nature ${got}, want ${want}`);
  }
  assert.equal(wrong.join("\n"), "");
});

// [question, tags in order]: every kind. Traps: words that look like a
// group or a place and are not.
const KIND_QUESTIONS = [
  ["nature walks for families", ["nature", "families"]],
  ["outdoor fun with my kids", ["outdoors", "families"]],
  ["jazz, but not in a pub", ["music", "bar"]],
  ["an afternoon with my grandchildren", ["families", "kids"]],
  ["something for my toddler", ["young"]],
  ["events for teens", ["teens"]],
  ["programs for seniors", ["older"]],
  ["older adults exercise class", ["older", "fitness"]],
  ["trivia at a bar", ["games", "bar"]],
  ["storytime at the library", ["storytime", "library"]],
  ["picnic in a park", ["park"]],
  ["family friendly concerts", ["families", "music"]],
  ["kid-friendly events this weekend", ["families"]],
  ["activities for a 4 year old", ["young"]],
  ["ages 6 to 8", ["kids"]],
  ["for my 18 month old", ["babies"]],
  ["programs for 9 to 12 year olds", ["tweens"]],
  ["baby storytimes", ["babies", "storytime"]],
  ["tween book club", ["tweens", "books"]],
  ["adults only events", ["adults"]],
  ["21+ events", ["adults"]],
  ["55+ fitness", ["older", "fitness"]],
  ["plays at the theater", ["theater", "theater venue"]],
  ["church concerts", ["place of worship", "music"]],
  ["brewery events", ["bar"]],
  ["bird walks", ["nature"]],
  ["wildlife programs", ["nature"]],
  ["outdoors in nature", ["outdoors", "nature"]],
  ["hikes for families", ["nature", "families"]],
  ["an outing for the entire family", ["families"]],
  ["parent and child classes", ["families"]],
  ["concerts at the high school", ["music", "school"]],
  ["crafts for preschoolers", ["crafts", "young"]],
  ["dance", ["dance"]],
  // traps
  ["events not for kids", ["kids"]], // negated
  ["date night ideas no kids", ["adults", "kids"]], // a date night is adults; kids negated
  ["live music not in a bar", ["music", "bar"]], // negated
  ["family history research help", ["history"]],
  ["family court", []],
  ["bar exam prep", []],
  ["bar mitzvah", []],
  ["barbecue", ["food"]],
  ["park and ride schedule", []],
  ["where to park downtown", []],
  ["parks department budget", ["finance"]],
  ["the school board meeting tonight", []],
  ["school supply drive", ["charity"]],
  ["after school programs", []],
  ["concerts for a 7 to 14 year old", ["music"]], // ages across groups: the search's business
  ["ages 3 to 12", []],
  ["senior night basketball", ["sports"]],
  ["babysitting jobs", ["careers"]],
  ["child care during meetings", []],
  ["family band concert", ["music"]],
  ["single family zoning hearing", []],
  ["food for families in need", ["food"]],
  ["lounge chairs for sale", ["market"]],
  ["walk in clinic", []], // a kind of clinic
  ["human nature lecture", ["talks"]],
  ["second nature", []],
  ["paper trail", []],
  ["theater company auditions", ["theater"]],
  ["toy library", []],
  ["open to all", []],
];

test("questions: audience groups and places, with their own words (traps included)", () => {
  assert.ok(KIND_QUESTIONS.length >= 60, String(KIND_QUESTIONS.length));
  const wrong = [];
  for (const [q, want] of KIND_QUESTIONS) {
    const found = words.tagsOfQuestion(q);
    if (found.map((t) => t.tag).join(",") !== want.join(","))
      wrong.push(`${q}: got ${found.map((t) => `${t.tag}(${t.words})`).join(", ") || "none"}, want ${want.join(", ") || "none"}`);
    for (const t of found) if (q.slice(t.start, t.end) !== t.words) wrong.push(`${q}: offsets of ${t.tag}`);
  }
  assert.equal(wrong.join("\n"), "");
  // "Not in a pub": the place, its words from the preposition, negated.
  const bar = words.tagsOfQuestion("jazz, but not in a pub").find((t) => t.tag === "bar");
  assert.deepEqual([bar.kind, bar.words, bar.start, bar.end, bar.negated], ["place", "in a pub", 14, 22, true]);
  assert.equal(words.tagsOfQuestion("trivia at a bar")[1].negated, false);
  const [fam] = words.tagsOfQuestion("Fun  with the Grandkids?").filter((t) => t.kind === "audience");
  assert.deepEqual([fam.tag, fam.words, fam.start, fam.end], ["families", "with the Grandkids", 5, 23]);
  // An exact age stays in the question; the group is named only when plain.
  const [age] = words.tagsOfQuestion("for a 4 year old");
  assert.deepEqual([age.tag, age.kind, age.words], ["young", "audience", "4 year old"]);
  assert.deepEqual(words.tagsOfQuestion("events not for kids")[0].negated, true);
});

test("audience and place: the site's own words and tags", () => {
  const { value, problems } = tags.settings({
    add: {
      families: { title: ["multigenerational"], ask: ["multigenerational"] },
      bar: { title: ["beer hall"] },
      "dog park": { kind: "place", title: ["dog park", "dog run"], ask: ["dog parks"] },
      kids: { kind: "place", title: ["playroom"] },
      chess: { kind: "facet", title: ["chess"] },
    },
  });
  assert.deepEqual(problems, [
    'tags.add.kids.kind: "kids" is a built-in audience; its kind stays.',
    'tags.add.chess.kind should be "topic", "audience" or "place"; using "topic".',
  ]);
  const v = tags.compile(value);
  assert.deepEqual(v.audience, ["families", "babies", "young", "kids", "tweens", "teens", "adults", "older"]);
  assert.ok(v.places.includes("dog park"));
  assert.deepEqual(eventKinds("Multigenerational Game Night", "", HALL, v).audience, ["families"]);
  assert.deepEqual(eventKinds("Open Mic Evening", "", { location: "Lakeside Beer Hall" }, v).places, ["bar"]);
  assert.deepEqual(eventKinds("Puppy Meetup", "", { location: "Riverton Dog Run" }, v).places, ["dog park"]);
  assert.deepEqual(eventKinds("Chess", "", HALL, v).topics, ["games", "chess"]);
  assert.ok(words.tagsOfQuestion("meetups at a dog park", v).some((t) => t.tag === "dog park" && t.kind === "place"));
  assert.deepEqual(words.tagsOfQuestion("multigenerational events", v).map((t) => t.tag), ["families"]);
  // A built-in group switched off.
  const off = tags.compile(tags.settings({ add: { tweens: [] } }).value);
  assert.deepEqual(words.tagsOfQuestion("tween book club", off).map((t) => t.tag), ["books"]);
});

test("audience and place: the server stores them on every event; the page uses them as they are", () => {
  const L = lib.create(loadSite({ base_url: "https://calendar.example.org" }));
  const e = L.normalize(listing("Toddler Time", "Songs and stories for little ones and their grown-ups.", { id: "k1", date: "2026-12-01" }));
  const out = L.fill(e);
  assert.deepEqual(out.audience_tags, ["families", "young"]);
  assert.deepEqual(out.place_tags, ["library"]);
  // A source's stated ages count with the words, and decide: "toddler"
  // (young children) does not fit ages 0-2.
  assert.deepEqual(L.fill({ ...e, ages: ["Ages 0-2"] }).audience_tags, ["families", "babies"]);
  // The page: stored lists win, so the server's site words still apply.
  const all = words.tagsOfEvent({ ...out, audience_tags: ["teens"], place_tags: [] });
  assert.ok(all.includes("teens") && !all.includes("young") && !all.includes("library"), all.join(","));
  // Facets from the fields.
  assert.deepEqual(eventKinds("Talk", "", { ...HALL, setting: "hybrid", cost: "Free", registration: "drop-in" }).facets, ["online", "hybrid", "free", "drop-in"]);
  // tagsOfText given an event is tagsOfEvent.
  assert.deepEqual(words.tagsOfText(out), words.tagsOfEvent(out));
});

test("speed: a site's fill is worked out once per content", () => {
  const L = lib.create(loadSite({ base_url: "https://calendar.example.org" }));
  const e = L.normalize(listing("Jazz Night", "Free admission. Join on Zoom: https://zoom.us/j/5551234567", { id: "s1", date: "2026-12-01" }));
  const first = L.fill(e);
  const second = L.fill({ ...e, id: "s2", date: "2026-12-08" });
  assert.equal(second.id, "s2");
  assert.equal(second.date, "2026-12-08");
  assert.deepEqual(second.from_description, first.from_description);
  assert.equal(second.online_url, first.online_url);
  // A change to the words is a new content.
  assert.equal(L.fill({ ...e, description: "Tickets $10." }).cost, "$10");
  // Nothing to add: only the (empty) audience and place lists.
  const plain = L.normalize({ id: "p", title: "Board Meeting", date: "2026-12-01", source_key: "town", category: "government" });
  const filled = L.fill(plain);
  assert.deepEqual(Object.keys(filled).filter((k) => filled[k] !== plain[k]).sort(), ["audience_tags", "place_tags"]);
  assert.deepEqual([filled.audience_tags, filled.place_tags], [[], []]);
  // The facts step alone, without the kinds, still hands the event back.
  assert.equal(facts.fill(plain), plain);
});

test("corrections through the API, and the digest's explicitly free", async (t) => {
  const os = require("node:os");
  const { createServer } = require("../server.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-tags-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const site = { timezone: "America/Chicago", base_url: "https://calendar.example.org" };
  const L = lib.create(loadSite(site));
  const today = L.day(),
    weekday = new Date(today + "T12:00:00Z").getUTCDay(),
    saturday = L.addDays(today, ((5 - weekday + 7) % 7) + 1);
  // A collected listing whose words give a topic.
  fs.writeFileSync(
    path.join(dir, "pipeline-events.json"),
    JSON.stringify([
      { id: "lib1", title: "Jazz and Poetry Night", date: saturday, time: "19:00", location: "Riverton Public Library", source: "Riverton Public Library", source_key: "library", category: "events", tags: ["evening"] },
    ]),
  );
  fs.writeFileSync(path.join(dir, "pipeline-sources.json"), JSON.stringify({ library: { status: "ok" } }));
  const app = createServer({ dir, site, collect: false });
  await new Promise((done) => app.server.listen(0, "127.0.0.1", done));
  t.after(() => app.server.close());
  await app.calendar.refresh({ enrich: false });
  const member = app.accounts.add({ name: "Ana" }),
    admin = app.accounts.add({ name: "Admin", admin: true });
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const send = (token, method, route, body) =>
    fetch(origin + "/public/calendar/" + route, { method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: body && JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }));
  const show = async (id) => (await fetch(origin + "/public/calendar/event?id=" + id)).json();
  const make = async (event) => (await send(member, "POST", "events", { confirmed: true, event: { date: saturday, time: "13:00", location: "Riverton Hall", ...event } })).json.events[0].id;
  const read = await make({ title: "Riverton Quilt Circle", description: "Free admission. This program will be held on Zoom." });
  const stated = await make({ title: "Riverton Yarn Swap", cost: "Free", description: "Bring yarn to trade." });
  // The digest's "only events explicitly listed as free": a Free read from
  // the description does not count.
  assert.equal((await send(member, "POST", "preferences", { digest: true, free: true })).status, 200);
  const digest = (await send(member, "GET", "digest-preview")).json.events.map((e) => e.id);
  assert.ok(digest.includes(stated));
  assert.ok(!digest.includes(read));
  // The member clears the cost and the setting read from the description.
  const shown = await show(read);
  assert.deepEqual([shown.cost, shown.setting], ["Free", "online"]);
  assert.equal((await send(member, "PUT", "event", { id: read, confirmed: true, event: { ...shown, cost: "", setting: "unknown" } })).status, 200);
  assert.deepEqual(app.calendar.state.events[read].not_inferred, ["cost", "setting"]);
  const after = await show(read);
  assert.deepEqual([after.cost, after.setting, after.from_description], ["", "unknown", undefined]);
  // Saving the form again as shown keeps the correction.
  assert.equal((await send(member, "PUT", "event", { id: read, confirmed: true, event: { ...after, time: "14:00" } })).status, 200);
  assert.equal((await show(read)).cost, "");
  // An editor takes a topic read from the words out of a collected event:
  // the source's own tag stays, the other topic is still read.
  const listed = await show("lib1");
  assert.deepEqual(listed.tags_from_description, ["music", "books"]);
  const edited = { ...listed, tags: listed.tags.filter((x) => x !== "music") };
  assert.equal((await send(admin, "PUT", "event", { id: "lib1", confirmed: true, event: edited })).status, 200);
  assert.deepEqual(app.calendar.state.overrides.lib1.not_inferred, ["tags:music"]);
  assert.deepEqual(app.calendar.state.overrides.lib1.tags, ["evening"]);
  const now = await show("lib1");
  assert.deepEqual(now.tags, ["evening", "books"]);
  assert.deepEqual(now.tags_from_description, ["books"]);
  // A link must be https.
  const bad = await send(member, "PUT", "event", { id: read, confirmed: true, event: { ...after, online_url: "http://zoom.us/j/1" } });
  assert.equal(bad.status, 400);
});

// ------------------------------------------- second review and the search
// A link is the way in only when its own sentence offers it for this event,
// now; a guessed "online" never hides the venue (H2, M4).
test("online link: only a link its own sentence offers for this event, now (traps included)", () => {
  const none = [
    // Other times, other sessions, a waitlist.
    "Meets in the Community Room. (Previously https://zoom.us/j/5551234567)",
    "Meets in the Community Room. Our January session will be online: https://zoom.us/j/5551234567",
    "Our next livestream: https://www.youtube.com/live/AbCdEf12345",
    "Join the waitlist: https://zoom.us/j/5551234567",
    // A link no longer used, or negated.
    "Meets in the Community Room. The old link https://zoom.us/j/5551234567 is no longer used.",
    "This link is no longer used: https://zoom.us/j/5551234567",
    "We will not use https://zoom.us/j/5551234567 this time.",
    // The organizer's channel or home page.
    "Meets in the Community Room. Watch our channel: https://www.youtube.com/@rivertonlibrary/live",
    "Subscribe to our channel https://www.youtube.com/@rivertonlibrary",
    // "zoom" inside a link's host is not the word zoom.
    "Read more at https://zoomtown.example/poetry",
    "Photos: https://zoom-photos.example.org/riverton",
  ];
  for (const text of none) {
    const out = fill("Poetry Night", text);
    assert.equal(out.online_url, undefined, text);
    assert.ok(!["online", "hybrid"].includes(out.setting), text);
  }
  // The way in, offered for this event.
  const zoom = fill("Poetry Night", "Join on Zoom: https://zoom.us/j/5551234567");
  assert.deepEqual([zoom.setting, zoom.online_url], ["online", "https://zoom.us/j/5551234567"]);
  const both = fill("Poetry Night", "Meets in the Community Room. Join on Zoom: https://zoom.us/j/5551234567");
  assert.deepEqual([both.setting, both.online_url], ["hybrid", "https://zoom.us/j/5551234567"]);
  // A channel page counts when the sentence says to attend there.
  const channel = fill("Poetry Night", "Join us tonight at https://www.youtube.com/@rivertonlibrary/live");
  assert.equal(channel.online_url, "https://www.youtube.com/@rivertonlibrary/live");
  // "No registration" before a link does not make it a sign-up link.
  const open = fill("Poetry Night", "No registration needed, just join at https://zoom.us/j/5551234567");
  assert.deepEqual([open.setting, open.online_url, open.registration], ["online", "https://zoom.us/j/5551234567", "drop-in"]);
  assert.equal(fill("Poetry Night", "Do not share the link https://zoom.us/j/5551234567 publicly.").online_url, undefined);
});

test("online link: a quote ends a link; the server checks a link read from the words as a stored one", () => {
  // The listing's location with a stray quote: the link without it.
  assert.equal(fill("Book Talk", "", { location: 'https://zoom.us/j/5551234567"' }).online_url, "https://zoom.us/j/5551234567");
  assert.equal(fill("Book Talk", 'Join on Zoom: https://zoom.us/j/5551234567"onclick').online_url, "https://zoom.us/j/5551234567");
  const L = lib.create(loadSite({ base_url: "https://calendar.example.org" }));
  for (const location of ['https://zoom.us/j/1"', '"https://zoom.us/j/1"', 'https://zoom.us/j/1"><b>x', "https://zoom.us/j/1'x", "https://zoom.us/j/1`x"]) {
    const e = L.fill(L.normalize({ id: "a", title: "Talk", date: "2026-12-01", location }));
    if (e.online_url !== undefined) {
      assert.equal(lib.httpsURL(e.online_url), e.online_url, location);
      assert.doesNotMatch(e.online_url, /["'`<>]/, location);
    }
  }
});

test("wording: hybrid and drop-in said in other ways (traps included)", () => {
  assert.equal(fill("Lecture", "This talk is hybrid.").setting, "hybrid");
  assert.equal(fill("Board Meeting", "Hybrid meeting: attend at Lakeside Town Hall or online.").setting, "hybrid");
  assert.equal(fill("Lecture", "This talk is not hybrid; come in person.").setting, "unknown"); // trap
  assert.equal(fill("Rose Talk", "Learn about hybrid tea roses.").setting, "unknown"); // trap
  assert.equal(fill("Car Show", "See hybrid cars and electric cars.").setting, "unknown"); // trap
  assert.equal(fill("Craft Hour", "No need to sign up, just show up!").registration, "drop-in");
  assert.equal(fill("Craft Hour", "No need to register.").registration, "drop-in");
  // A walk-in clinic is a kind of clinic; a walk-in flu clinic still takes
  // whoever walks in.
  assert.equal(fill("Flu Shots", "Walk-in clinic at the pharmacy.").registration, "unknown");
  assert.equal(fill("Walk-In Flu Clinic", "No appointment needed.").registration, "drop-in");
  // A source's own cost label at the start of the text is the event's cost.
  assert.equal(fill("Open Mic Evening", "Free/no cover — sign up at the door.").cost, "Free");
});

// [title, description, topics it gets ("" for none)]. Meetings of a body,
// closures, proper names and passing mentions give no topic (M1).
const TOPIC_RULES = [
  ["Finance Committee Meeting", "Review of the budget and investment policy.", ""],
  ["Budget Hearing", "Public hearing on the health and recreation budget.", ""],
  ["Committee on Hiring", "Interviews for the director job.", ""],
  ["Board of Ed Meeting", "Agenda: sports fields, art program.", ""],
  ["Work Session", "Discussion of library and park funding.", ""],
  ["Library Board of Trustees", "Budget, art program and sports fields.", ""],
  ["Retirement Party", "Celebrate with cake.", ""],
  ["Library Closed: Thanksgiving", "", ""],
  ["SCHOOLS CLOSED - Winter Recess", "", ""],
  ["Library Closing Early: New Year's Eve", "", ""],
  ["Holiday Hours", "The library closes at 3.", ""],
  ["Spanish Fun: FIESTA!", "Songs and games in Spanish.", "language"], // held in Spanish (phase 9)
  ["Pals Saturdays", "Show your member card to grab a Play Pals sticker sheet, and stay for snacks.", ""],
  ["Riverton Pops Orchestra", "The orchestra plays Broadway musicals and film scores.", "music"],
  ["Concert at the Lakeside Theater", "An evening of jazz.", "music"],
  ["Lakeside Theater Building Tour", "See the old projection booth.", ""],
  ["Documentary Night", "This documentary won the jury prize at the Riverton Film Festival and was shown in many towns.", "film"],
  ["Main Street Parade Karaoke", "Sing along.", "music"],
  ["Teen Sports Video Game Club", "Play your favorite sports video games.", "games"],
  ["Esports Club", "Competitive gaming for teens.", "games"],
  ["Talk to a Lawyer", "Free legal help.", ""],
  ["Coffee Hour", "Come talk with neighbors.", "social"],
  ["Health Screenings", "Blood pressure screenings.", "health"],
  ["Piano Movers Needed", "Help move the piano.", ""],
  // Traps: what such events are, said plainly, still counts.
  ["Garden Club Meeting", "Talk about spring bulbs and composting.", "gardening"],
  ["Board Game Night", "Bring a friend.", "games"],
  ["Tech Office Hours", "Bring your laptop and phone questions.", "technology"],
  ["Budget Workshop for Families", "Plan your household budget.", "finance"],
  ["Closing Reception: Lakeside Painters", "Meet the artists.", "art"],
  ["Riverton Film Festival", "Short films all day.", "film,festival"],
  ["Holiday Parade", "Floats and bands.", "holiday,festival"],
  ["Community Theater Auditions", "Bring a song.", "theater"],
  ["Sports Night: Basketball", "Bring sneakers.", "sports"],
  ["Tuesday Matinee", "It is a 1946 American Christmas fantasy film about a banker.", "film,holiday"],
  ["Author Visit", "A talk with the author, then signing.", "books,talks"],
  ["Wreath Making", "Make a wreath from fresh greens.", "crafts,holiday"],
  ["Gingerbread House Decorating", "Decorate a gingerbread house.", "holiday"],
  ["Italian for Kids", "Songs and games.", "language"],
  ["Let's Learn French", "Beginners welcome.", "language"],
  ["Learn Italian", "Beginners welcome.", "language"],
];

test("topics: meetings, closures, names and passing mentions give none (traps included)", () => {
  const bad = [];
  for (const [title, description, want] of TOPIC_RULES) {
    const got = (fill(title, description).tags || []).join(",");
    if (got !== want) bad.push(`${title}: got "${got}", want "${want}"`);
  }
  assert.equal(bad.join("\n"), "");
  // A closure or meeting gives no audience from its words either, apart
  // from a meeting's own title.
  assert.deepEqual(words.kindsOf(listing("Library Closed: Kids Week", "")).audience, []);
});

test("audience and place: ages in years, child and caregiver, beer and wine places (traps included)", () => {
  const aud = (title, description) => words.kindsOf(listing(title, description)).audience.join(",");
  assert.equal(aud("Toddler Time", "For your 3-5 year old."), "families,young");
  assert.equal(aud("Science Club", "For 6 to 8 year olds."), "kids");
  assert.equal(aud("Lego Club", "For 9-12 year olds."), "tweens");
  assert.equal(aud("Music Class", "Child and caregiver class."), "families");
  assert.equal(aud("Messy Art", "One parent or caregiver with a child."), "families");
  assert.equal(aud("Messy Art", "Kids with a grown-up."), "families");
  // Traps: the age of a thing is not an audience.
  assert.equal(aud("Mill Tour", "Celebrating our 25-year-old tradition."), "");
  assert.equal(aud("Tree Walk", "See the 100 year old oak."), "");
  assert.equal(aud("History Talk", "The 150-year-old mill reopens."), "");
  const place = (location) => words.placesOf(location, "", null).join(",");
  for (const location of ["Riverton Taphouse, 4 Main Street", "Maple Hollow Growler & Gill", "Lakeside Cidery", "Pine Hollow Beer Hall", "The Old Mill Public House", "Riverton Tap Room", "Riverton Ale House", "Riverton Meadery"])
    assert.equal(place(location), "bar", location);
  assert.equal(place("12 Taphouse Lane"), ""); // trap: a street
  assert.equal(place("Riverton Public Library"), "library"); // trap: not a public house
  // A mall may be indoors or a street of shops outdoors: its name says
  // neither.
  assert.equal(fill("Mall Walkers", "Laps around the Riverton Mall.", { location: "" }).setting, "unknown");
  // An online setting read from the words keeps the organizer's place.
  const room = { ...listing("Toddler Time", ""), location: "Community Room", setting: "online" };
  assert.equal(words.kindsOf({ ...room, from_description: ["setting"] }).places.join(","), "library");
  assert.equal(words.kindsOf(room).places.join(","), "");
});

test("questions: negations, not online, sign-up and the search's missing words (traps included)", () => {
  const q = (text) =>
    words
      .tagsOfQuestion(text)
      .map((t) => t.tag + (t.negated ? "!" : ""))
      .join(",");
  for (const text of ["no zoom", "without zoom", "nothing online", "in person only", "offline", "face to face"]) assert.equal(q(text), "online!", text);
  assert.equal(q("zoom events"), "online");
  assert.equal(q("is the zoom meeting cancelled"), ""); // trap
  assert.equal(q("health screenings"), "health");
  assert.equal(q("kid free events"), "kids!"); // not free; not for kids (phase 8)
  assert.equal(q("on broadway"), "");
  assert.equal(q("talk to a lawyer"), "");
  assert.equal(q("talk with a nurse"), "");
  assert.equal(q("author talks"), "books,talks"); // trap
  assert.equal(q("wreath making"), "crafts,holiday");
  assert.equal(q("gingerbread"), "holiday");
  assert.equal(q("french lessons for children"), "language,kids");
  assert.equal(q("let's learn french"), "language");
  assert.equal(q("video gaming"), "games");
  assert.equal(q("esports"), "games");
  assert.equal(q("walk-in clinic"), "");
  assert.equal(q("mall walking"), "");
  for (const text of ["taphouse", "beer hall", "cidery"]) assert.equal(q(text), "bar", text);
  assert.equal(q("birding trips for families"), "nature,families");
  // Sign-up asked in other words, as the search reads them.
  const S = require("../web/calendar/search.js");
  const reg = (text) => S.read(text, { now: new Date("2026-11-30T15:00:00Z"), timezone: "America/New_York", settings: {}, events: [] }).registration;
  for (const text of ["have to sign up", "sign up ahead of time", "need registration", "events that need registration", "register ahead", "register in advance", "rsvp needed"])
    assert.equal(reg(text), "required", text);
  assert.equal(reg("do i need to sign up for chess"), null); // trap
});

test("site words: phrases with many forms are capped and reported (M6)", () => {
  // Six groups of four: 4,096 forms for one phrase.
  const big = "(a|b|c|d) (e|f|g|h) (i|j|k|l) (m|n|o|p) (q|r|s|t) (u|v|w|x)";
  const t0 = Date.now();
  const r = words.settings({ add: { boom: Array.from({ length: 45 }, (_, i) => `${big} z${i}`), ok: ["quillwork"] } });
  assert.ok(Date.now() - t0 < 1000);
  assert.match(r.problems[0], /stands for 4096 forms \(at most 64\); left out/);
  assert.equal(r.problems.length, 11, "ten problems and one for the rest");
  assert.match(r.problems[10], /35 more phrases left out/);
  assert.deepEqual(r.value.add.boom.title, []);
  assert.deepEqual(r.value.add.ok.title, ["quillwork"]);
  const v = words.compile(r.value);
  assert.equal(words.tagsOfQuestion("quillwork", v).map((t) => t.tag).join(","), "ok");
  // In all: at most 4,000 forms over the site's words.
  const many = words.settings({ add: Object.fromEntries(Array.from({ length: 10 }, (_, k) => [`t${k}`, Array.from({ length: 200 }, (_, i) => `(red|blue) (fox|owl) w${k}x${i}`)])) });
  assert.match(many.problems[0], /more than 4000 forms in all/);
  // A plain list is never refused.
  assert.deepEqual(words.settings({ add: { many: Array.from({ length: 200 }, (_, i) => `(red|blue) (fox|owl) walk${i}`) } }).problems, []);
});

test("compile: the phrase lists are written out when first read", () => {
  const v = words.compile(words.settings({ add: { quillwork: ["quillwork"] } }).value);
  assert.equal(typeof Object.getOwnPropertyDescriptor(v, "index").get, "function");
  assert.equal(typeof Object.getOwnPropertyDescriptor(v, "askIndex").get, "function");
  assert.equal(words.tagsOfQuestion("quillwork tonight", v).map((t) => t.tag).join(","), "quillwork");
  assert.equal(typeof Object.getOwnPropertyDescriptor(v, "askIndex").get, "undefined", "built once");
  assert.ok(v.index.one instanceof Map);
});

// A word that is often part of an event's name never names a facet by
// itself in a question: "Mall Laps" may be outdoors, "Pool Party" anywhere.
const NAME_WORDS = ["mall", "home", "garden", "park", "pool", "court", "gym", "studio", "table", "floor"];
test("questions: a word of an event's name never names a facet by itself (traps included)", () => {
  const facets = (text) =>
    words
      .tagsOfQuestion(text)
      .filter((t) => t.kind === "facet")
      .map((t) => t.tag)
      .join(",");
  for (const text of ["laps at the mall", "mall walking", "malls", "music in the park", "yoga in the park", "composting at home", "home composting",
    "work from home tips", "pool party", "gym night", "garden party", "studio tour", "table tennis", "floor hockey", "court hearing",
    "remote control car club", "streaming services class"])
    assert.equal(facets(text), "", text);
  // The plain wording still names them.
  assert.equal(facets("indoor activities for a rainy day"), "indoors");
  assert.equal(facets("things to do inside"), "indoors");
  assert.equal(facets("outdoor concerts"), "outdoors");
  assert.equal(facets("anything I can join from home tonight"), "online");
  assert.equal(facets("remote events"), "online");
  // "In the park" in a question is a kind of place; in an event's title
  // it still says outdoors.
  assert.equal(words.tagsOfQuestion("music in the park").map((t) => t.tag).join(","), "music,park");
  assert.equal(fill("Yoga in the Park", "Bring a mat.", { location: "" }).setting, "outdoors");
  // The rule holds for every facet phrase made only of such words, built in
  // or a site's own ("mall" added to indoors by a site names nothing).
  const site = words.compile(words.settings({ add: { indoors: { ask: ["mall", "the mall", "pool hall"] } } }).value);
  assert.equal(facets("the mall"), "");
  assert.equal(words.tagsOfQuestion("the mall", site).map((t) => t.tag).join(","), "");
  assert.equal(words.tagsOfQuestion("pool hall", site).map((t) => t.tag).join(","), "indoors", "a hall is not a name word");
  const filler = new Set(["in", "the", "at", "a", "an", "from", "on", "to", "of", "by", "my", "our", "your"]);
  const bad = new Set();
  const check = (e) => {
    if (e.kind !== "facet" || !["title", "alone", "ask"].includes(e.list)) return;
    const ws = e.tokens.map((t) => t.w);
    const content = ws.filter((w) => !filler.has(w));
    if (!content.length || !content.every((w) => NAME_WORDS.includes(w.replace(/s$/, "")))) return;
    if (words.tagsOfQuestion(ws.join(" "), site).some((t) => t.tag === e.tag)) bad.add(`${e.tag}: ${ws.join(" ")}`);
  };
  for (const ix of [site.index, site.askIndex]) {
    for (const list of ix.one.values()) list.forEach(check);
    for (const sub of ix.two.values()) for (const list of sub.values()) list.forEach(check);
  }
  assert.equal([...bad].join("; "), "");
});

// ------------------------------------------------- third review, bench

// Who an event is for: from its words and fields, for the checks below.
const kinds = (title, description = "", over = {}) => words.kindsOf({ title, description, category: "events", source_key: "library", ...over });

test("audience: stated ages decide over a group's word (traps included)", () => {
  const rows = [
    // [title, description, fields, groups]
    ["Music Together", "A music program for kids and their parents.", { age_min: 0, age_max: 5 }, ["families", "babies", "young"]],
    ["Little Movers", "Great for kids ages 8 weeks to 4 years old.", {}, ["babies", "young"]],
    ["Puppet Show: The Children of the Moon", "An old tale with handmade puppets.", {}, []],
    ["Teen Night", "Ages 16-18.", {}, ["teens"]],
    ["Story Stretch", "For kids and their grown-ups, ages 0-5. Songs for toddlers too.", {}, ["families", "babies", "young"]],
    ["Family Fun Day", "Bring the whole family! Ages 18 and up for the wine tasting area.", {}, ["adults"]],
    ["Kids Club", "", { ages: ["Kids (ages 0-5)"] }, ["babies", "young"]],
    ["Open Swim", "", { audience: "Adults", age_min: 0, age_max: 5 }, ["babies", "young"]],
    // Traps: ages that state nothing about the event's own people.
    ["Kids Craft Hour", "Kids under 5 free.", {}, ["kids"]],
    ["Teen Book Club", "Parents of children ages 5-10 can wait in the lobby.", {}, ["teens"]],
  ];
  const wrong = [];
  for (const [title, description, over, want] of rows) {
    const got = kinds(title, description, over).audience;
    if (got.join(",") !== want.join(",")) wrong.push(`${title}: ${got.join(",")} (want ${want.join(",")})`);
  }
  assert.equal(wrong.join("\n"), "");
});

test("audience: counts, someone else's people, young animals and grades (traps included)", () => {
  const rows = [
    ["Earth Fair", "Meet 30+ green groups and 15+ food trucks.", []],
    ["Holiday Market", "Shop from 40+ vendors.", []],
    ["Comedy Show", "A 21+ event.", ["adults"]],
    ["Late Show (18+)", "", ["adults"]],
    ["Trivia", "For adults 21+ only.", ["adults"]],
    ["Baby Lambs", "Meet the baby lambs in the barn.", []],
    ["Grades 7/8 Parent Night", "", []],
    ["Teen Center Staff Meeting", "", []],
    ["Newborn Care Class", "", []],
    ["Science Club", "For 2nd grade through 4th grade.", ["kids"]],
    ["Art Lab", "For kindergarten through grade 4.", ["kids"]],
    ["Robotics", "For grades 6-12.", ["tweens", "teens"]],
    ["Homework Help", "For grade 5.", ["kids"]],
    ["Math Circle", "For 6th-8th grade.", ["tweens"]],
    // Traps: real audiences next to these words.
    ["Teen Volunteer Corps", "", ["teens"]],
    ["Seniors 55 and better", "", ["older"]],
    ["Lapsit for Babies", "For babies and their caregivers.", ["families", "babies"]],
  ];
  const wrong = [];
  for (const [title, description, want] of rows) {
    const got = kinds(title, description).audience;
    if (got.join(",") !== want.join(",")) wrong.push(`${title}: ${got.join(",")} (want ${want.join(",")})`);
  }
  assert.equal(wrong.join("\n"), "");
  // Fields: labels as sources print them.
  const fields = [
    [{ ages: ["Grades 6-12"] }, "tweens,teens"], [{ ages: ["Grades K-5"] }, "kids"], [{ ages: ["Grade 5"] }, "kids"],
    [{ ages: ["6th-8th grade"] }, "tweens"], [{ ages: ["Middle School"] }, "tweens"], [{ ages: ["High School"] }, "teens"],
    [{ ages: ["Elementary"] }, "kids"], [{ ages: ["12 and under"] }, "babies,young,kids"], [{ ages: ["55 and better"] }, "older"],
    [{ ages: ["Birth - 5"] }, "babies,young"], [{ ages: ["Ages 18 months - 3 years"] }, "babies"], [{ ages: ["Ages 4 to 104"] }, "families"],
    [{ ages: ["Babies (0-24 months)"] }, "babies"], [{ ages: ["Tweens (9-12)"] }, "tweens"], [{ ages: ["Seniors 60+"] }, "older"],
    [{ ages: ["21+"] }, "adults"], [{ ages: ["Pre-K"] }, "young"], [{ ages: ["Children", "Teens", "Adults"] }, "kids,teens,adults"],
  ];
  const bad = [];
  for (const [f, want] of fields) {
    const got = words.audienceOfFields(f).join(",");
    if (got !== want) bad.push(`${JSON.stringify(f)}: ${got} (want ${want})`);
  }
  assert.equal(bad.join("\n"), "");
});

test("places: a district is no school, a business named after a place is the business (traps included)", () => {
  const rows = [
    ["Riverton Central School District", "", []],
    ["", "Riverton School District", []],
    ["Riverton High School, Riverton School District", "", ["school"]],
    ["Riverton High School Auditorium", "", ["school", "theater venue"]],
    ["Pine Hollow Library Pub", "", ["bar"]],
    ["Lakeside Farm Brewery", "", ["bar"]],
    ["Gallery Nine Nail Salon", "", []],
    ["Riverton Public Library Book Cafe", "", ["library", "cafe"]],
    ["Lakeside Park @ the Riverton Tavern", "", ["bar", "park"]],
  ];
  const wrong = [];
  for (const [location, organizer, want] of rows) {
    const got = words.placesOf(location, organizer);
    if (got.join(",") !== want.join(",")) wrong.push(`${location || organizer}: ${got.join(",")} (want ${want.join(",")})`);
  }
  assert.equal(wrong.join("\n"), "");
});

test("wording: split sign-up, preferred appointments, prices that change, hybrid with a named place (traps included)", () => {
  const got = (title, description, more = {}) => {
    const link = facts.linkFrom({ title, description, date: "2026-12-10", ...more });
    return facts.factsFrom(title, description, { link });
  };
  // Appointments preferred is not required; walk-ins welcome is drop-in,
  // unless the text asks to sign up.
  const blood = got("Blood Drive", "Appointments preferred; walk-ins are welcome too.");
  assert.equal(blood.registration, undefined);
  assert.equal(blood.dropIn, true);
  const call = got("Blood Drive", "To sign up, phone the Riverton Library desk. Appointments preferred; walk-ins accepted while chairs last.");
  assert.deepEqual([call.registration, call.dropIn], [undefined, undefined]);
  // Split cases fill neither.
  const split = got("Author Talk", "No registration needed for the talk; sign up for the lunch.");
  assert.deepEqual([split.registration, split.dropIn], [undefined, undefined]);
  // Prices that change, or free next to a price: no single price.
  for (const d of ["Early bird tickets $10 until Dec 1; $15 after.", "Free admission; tickets $10 at the door for the late show.",
    "Free/no cover - Tickets $15 at the door for the late show.", "Tickets $50 in advance, $60 at the door."]) {
    const out = got("Show", d);
    assert.deepEqual([out.price, out.cost], [undefined, undefined], d);
  }
  assert.equal(got("Show", "Tickets are $15.").price, "$15");
  // Hybrid: both ways stated, or a link next to a named place.
  assert.equal(got("Charla", "Virtual y presencial. En la biblioteca.").hybrid, true);
  assert.equal(got("Board Meeting", "Join at Riverton Town Hall or https://zoom.us/j/81234567890").hybrid, true);
  assert.equal(got("Club", "Join us on Zoom: https://zoom.us/j/81234567890").setting, "online");
  // Traps: "hybrid" alone is no setting.
  assert.equal(got("Garden Talk", "All about hybrid tea roses.").hybrid, undefined);
});

test("online link: another part, date or event is not this event's way in (traps included)", () => {
  const Z = "https://zoom.us/j/81234567890";
  const link = (title, description, date = "2026-12-10") => facts.linkFrom({ title, description, date });
  assert.equal(link("Workshop", `Part 1 is in person at the library. Part 2 on December 17 will be online: ${Z}`), null);
  assert.equal(link("Storytime", `Also this week: our online author talk at ${Z}`), null);
  assert.equal(link("Book Talk", `Join us on December 17 at ${Z}`), null);
  // Traps: the same part, or the event's own date.
  assert.equal(link("Workshop Part 2", `Part 2 will be online: ${Z}`).url, Z);
  assert.equal(link("Book Talk", `Join us on December 10 at ${Z}`).url, Z);
  assert.equal(link("Book Talk", `Join us at ${Z}`).url, Z);
});

test("topics: names, passing mentions, comparisons and methods give none (traps included)", () => {
  const rows = [
    // [title, description, must have, must not have]
    ["Film Night", "This documentary won the jury prize at the Riverton Film Festival.", ["film"], ["festival"]],
    ["Documentary Screening", "The film won awards at this year's Lakeside festival and more.", ["film"], ["festival"]],
    ["Karaoke Evening", "Sing along after the Main Street Parade.", ["music"], ["festival"]],
    ["Library Board Game Night", "Bring a friend.", ["games"], []],
    ["Arts Council Presents the Lakeside Jazz Quartet", "An evening of jazz.", ["music"], ["art"]],
    ["Lakeside Card Swap", "Trade Pokemon cards and grab a Play Pals sticker sheet.", ["games"], ["theater"]],
    ["Song Time with Lina", "Lina teaches French through songs, puppet shows and theater games.", [], ["theater"]],
    ["Wildlife in the Cold", "We will learn how foxes stay warm through hands-on games and crafts.", ["nature"], ["crafts"]],
    ["Holiday Nights (Volunteer)", "Volunteers are needed to welcome guests, assist with crafts, and keep things running.", ["volunteer"], ["crafts"]],
    ["Season Concert", "Presented by the Riverton Museum of Tools & Crafts.", ["music"], ["crafts"]],
    ["Lakeside Movie Circle", "It is a book club for movies, held monthly for film fans.", ["film"], ["books"]],
    // Traps: the real thing stays; a club or group that meets says what it does.
    ["Riverton Film Festival", "Three days of films.", ["festival", "film"], []],
    ["Morning Laps", "The Pine Hollow Walking Club meets every Tuesday.", ["fitness"], []],
    ["Barn Visit Day", "Drop in to meet our Raptor Rescue Group volunteers.", ["animals"], []],
    ["Pond Visitors", "Count the geese and other waterfowl resting on Lakeside Pond.", ["nature"], []],
    ["Storytime Hour", "Stories, songs and crafts for little ones.", ["crafts", "storytime"], []],
    ["Craft Night", "Knitting, crochet and more.", ["crafts"], []],
    ["Book Club", "This month's book is a mystery.", ["books"], []],
  ];
  const wrong = [];
  for (const [title, description, must, never] of rows) {
    const got = words.tagsOfText(title, description);
    for (const t of must) if (!got.includes(t)) wrong.push(`${title}: missing ${t} (${got.join(",")})`);
    for (const t of never) if (got.includes(t)) wrong.push(`${title}: has ${t} (${got.join(",")})`);
  }
  assert.equal(wrong.join("\n"), "");
});

test("magic: a show or a magician, not a card game or a product (traps included)", () => {
  assert.ok(words.tagsOfText("Magic Show", "").includes("magic"));
  assert.ok(words.tagsOfText("Family Fun", "Featuring a magician and close-up magic.").includes("magic"));
  assert.ok(words.tagsOfText("Illusionist Night", "").includes("magic"));
  const cards = words.tagsOfText("Card Night", "Magic: The Gathering and other card games.");
  assert.ok(cards.includes("games") && !cards.includes("magic"), cards.join(","));
  assert.ok(!words.tagsOfText("Reading Hour", "We read from the Magic Tree House books.").includes("magic"));
  const q = (s) => words.tagsOfQuestion(s).map((t) => t.tag);
  assert.deepEqual(q("magic show for kids"), ["magic", "kids"]);
  assert.deepEqual(q("illusions"), ["magic"]);
  assert.deepEqual(q("magic the gathering night"), ["games"]);
});

test("questions: paid, sign-up that opens later, ages, support, nite (traps included)", () => {
  const q = (s) => words.tagsOfQuestion(s).map((t) => t.tag + (t.negated ? "(not)" : ""));
  const rows = [
    ["paid events this weekend", ["paid"]],
    ["something that costs money", ["paid"]],
    ["not free concerts", ["paid", "music"]],
    ["concerts that are not free", ["music", "paid"]],
    ["ticketed shows", ["paid"]],
    ["something with an admission fee", ["paid"]],
    ["sign up isn't open yet", ["sign-up opens soon"]],
    ["the registration is not open yet", ["sign-up opens soon"]],
    ["registration opens soon", ["sign-up opens soon"]],
    ["classes that open for registration", ["sign-up opens soon"]],
    ["anything but online", ["online(not)"]],
    ["everything but sports", ["sports(not)"]],
    ["older adults", ["older"]],
    ["older people", ["older"]],
    ["retirees", ["older"]],
    ["events for 55 and better", ["older"]],
    ["55+", ["older"]],
    ["activities for 12 and under", ["kids"]],
    ["under 10", ["kids"]],
    ["kids under 5", ["young"]],
    ["for grade 3 students", ["kids"]],
    ["3rd graders", ["kids"]],
    ["6th graders", ["tweens"]],
    ["someone to talk to", ["support groups"]],
    ["a group to talk to", ["support groups"]],
    ["people to talk to", ["support groups"]],
    ["grief group", ["support groups", "health"]],
    ["caregiver support", ["health", "support groups"]],
    ["game nite", ["games"]],
    ["trivia nite tonite", ["games"]],
    // Traps.
    ["paid parking", []],
    ["free events", ["free"]],
    ["no free events", ["free(not)"]],
    ["under 18", []],
    ["talk to a lawyer", []],
  ];
  const wrong = [];
  for (const [question, want] of rows) {
    const got = q(question);
    if (got.join(",") !== want.join(",")) wrong.push(`${question}: ${got.join(",")} (want ${want.join(",")})`);
  }
  assert.equal(wrong.join("\n"), "");
  // The facets name the field they decide.
  const v = words.compile(null);
  assert.deepEqual([v.tags.get("paid").field, v.tags.get("paid").value], ["cost", "paid"]);
  assert.deepEqual([v.tags.get("sign-up opens soon").field, v.tags.get("sign-up opens soon").value], ["registration", "opens-soon"]);
});

test("events: paid and sign-up opens soon come from the fields", () => {
  const ev = (over) => words.tagsOfEvent({ title: "Gala", description: "", category: "events", audience_tags: [], place_tags: [], ...over });
  assert.ok(ev({ cost: "$15" }).includes("paid"));
  assert.ok(ev({ cost: "Adults $12, children $6" }).includes("paid"));
  assert.ok(!ev({ cost: "Free" }).includes("paid") && ev({ cost: "Free" }).includes("free"));
  assert.ok(!ev({ cost: "$0" }).includes("paid"));
  assert.ok(!ev({ cost: "Suggested donation $5" }).includes("paid"));
  assert.ok(!ev({ cost: "" }).includes("paid"));
  assert.ok(ev({ registration: "opens-soon" }).includes("sign-up opens soon"));
  assert.ok(!ev({ registration: "required" }).includes("sign-up opens soon"));
});

test("questions in everyday words: people, slang, grief, tech help, cost, sign-up (traps included)", () => {
  const q = (s) => words.tagsOfQuestion(s).map((t) => t.tag + (t.negated ? "(not)" : ""));
  const rows = [
    // People: an age said of a person, grandparents, grandchildren, little
    // ones, a grade in words, teenagers, college students, grown-ups.
    ["an outing for my aunt who is 82", ["older"]],
    ["my grandfather is 78", ["older"]],
    ["something to do with granny", ["older"]],
    ["a craft for the grandchildren", ["crafts", "kids"]],
    ["museums with my grandson", ["museum", "families", "kids"]],
    ["songs for our little one", ["music", "young"]],
    ["my second grader", ["kids"]],
    ["a fifth-grader", ["kids"]],
    ["my kindergartener", ["young"]],
    ["high school kids", ["teens"]],
    ["college students", ["adults"]],
    ["an evening out without the children", ["adults"]],
    ["date nights", ["adults"]],
    ["just grown-ups", ["adults"]],
    // Short forms and slang; meeting people.
    ["hoops for teens", ["sports", "teens"]],
    ["b-ball clinic", ["sports"]],
    ["bball", ["sports"]],
    ["d&d night", ["games"]],
    ["a dnd campaign", ["games"]],
    ["meetups for writers", ["social", "books"]],
    ["a get-together for neighbors", ["social"]],
    ["a place to meet new people", ["social"]],
    ["make new friends", ["social"]],
    ["socializing", ["social"]],
    // Grief, help with a device.
    ["lost my brother last year", ["support groups"]],
    ["since my wife passed away", ["support groups"]],
    ["widowed", ["support groups"]],
    ["help with my laptop", ["technology"]],
    ["learn how to use my ipad", ["technology"]],
    ["tablet help", ["technology"]],
    // Cost in plain words.
    ["a show that doesn't cost anything", ["theater", "free"]],
    ["it won't cost us", ["free"]],
    ["concerts that cost", ["music", "paid"]],
    ["the ones you have to pay for", ["paid"]],
    ["not the ones you pay for", ["paid(not)"]],
    // Sign-up in plain words.
    ["reserve a seat", ["sign-up required"]],
    ["do we need to reserve", ["sign-up required"]],
    ["book a seat", ["sign-up required"]],
    ["sign up in advance", ["sign-up required"]],
    ["can we just walk in", ["drop-in"]],
    ["are sign-ups full", ["sign-up closed"]],
    ["registration has closed", ["sign-up closed"]],
    // A group after "without the" is left out.
    ["a hike without the kids", ["nature", "kids(not)"]],
    // Traps.
    ["lost my wallet", []],
    ["the date of the parade", ["festival"]],
    ["a walk in the park", ["park"]],
    ["book club", ["books"]],
    ["a seat by the window", []],
    ["my dad is 10 minutes away", []],
    ["a gift that won't cost me a fortune", []],
    ["where to pay for parking", []],
    ["social media basics", ["technology"]],
    ["social security help", ["finance"]],
    ["where to meet up for the parade", ["festival"]],
    ["grandma's recipes", ["food"]],
    ["hula hoop class", ["dance"]],
    ["jump through hoops", []],
    ["R&D jobs", ["careers"]],
    ["registration opens soon", ["sign-up opens soon"]],
    ["library closed monday", ["library"]],
    ["help with my homework", []],
    ["the little one-act plays", ["theater"]],
    ["college fair", []],
    ["kid-free", ["kids(not)"]], // not for kids (phase 8)
    ["on a budget", []],
    ["cheap", []],
  ];
  const wrong = [];
  for (const [question, want] of rows) {
    const got = q(question);
    if (got.join(",") !== want.join(",")) wrong.push(`${question}: ${got.join(",")} (want ${want.join(",")})`);
  }
  assert.equal(wrong.join("\n"), "");
  // "Date night" is never a date, and says so.
  const [date] = words.tagsOfQuestion("date nights");
  assert.deepEqual([date.tag, date.words, date.not_a_date], ["adults", "date nights", true]);
  assert.equal(words.tagsOfQuestion("the date of the parade").some((t) => t.not_a_date), false);
  const v = words.compile(null);
  assert.deepEqual([v.tags.get("sign-up closed").field, v.tags.get("sign-up closed").value], ["registration", "closed"]);
  assert.equal(v.tags.get("social").kind, "topic");
});

test("events: social gatherings, D&D, grades in words; sign-up closed from the fields (traps included)", () => {
  const rows = [
    ["Holiday Social", "", ["social", "holiday"]],
    ["Coffee Hour", "Meet your neighbors after the service.", ["social"]],
    ["Riverton Conversation Circle", "Practice speaking with others.", ["social"]],
    ["Writers Meetup", "Bring a page to share.", ["social"]],
    ["D&D Night", "New players welcome.", ["games"]],
    // Traps: the platform, social media, a passing word.
    ["Social Media Basics", "Learn to post photos.", ["social"], true],
    ["Pickleball Drop-In", "A great way to meet new people.", ["social"], true],
    ["Book Talk", "RSVP on Meetup.", ["social"], true],
  ];
  const wrong = [];
  for (const [title, description, tags, absent] of rows) {
    const got = words.tagsOfText(title, description);
    for (const t of tags) if (got.includes(t) === !!absent) wrong.push(`${title}: ${got.join(",")} (${absent ? "not " : ""}${t})`);
  }
  assert.equal(wrong.join("\n"), "");
  const kinds = (d) => words.kindsOf({ title: "Homework Club", description: d, category: "events" }).audience.join(",");
  assert.equal(kinds("For a 3rd grader or two."), "kids");
  const ev = (over) => words.tagsOfEvent({ title: "Camp", description: "", category: "events", audience_tags: [], place_tags: [], ...over });
  assert.ok(ev({ registration: "closed" }).includes("sign-up closed"));
  assert.ok(!ev({ registration: "required" }).includes("sign-up closed"));
});

test("questions: every facet phrase reads as itself; of two overlapping facet phrases the longer wins", () => {
  // Each written form of every facet's question phrases, alone, names that
  // facet and no other: a shorter phrase of another facet inside it
  // ("that cost" in "that cost nothing", "in person" in "in person and
  // online") never wins.
  const expand = (phrase) => {
    let out = [""];
    for (const m of String(phrase).matchAll(/\(([^()]*)\)(\?)?|[^()]+/g)) {
      const options = m[1] !== undefined ? m[1].split("|").concat(m[2] ? [""] : []) : [m[0]];
      out = out.flatMap((s) => options.map((o) => s + o));
    }
    return [...new Set(out.map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean))];
  };
  const forms = [];
  for (const [tag, d] of Object.entries(words.VOCABULARY))
    if (d.kind === "facet") for (const phrase of d.ask || []) for (const form of expand(phrase)) forms.push({ tag, form });
  assert.ok(forms.length > 500, String(forms.length));
  const facetsOf = (s) => words.tagsOfQuestion(s).filter((t) => t.kind === "facet").map((t) => t.tag + (t.negated ? "(not)" : ""));
  const wrong = [];
  for (const { tag, form } of forms) {
    const got = facetsOf(form);
    if (got.join(",") !== tag) wrong.push(`${form}: ${got.join(",")} (want ${tag})`);
  }
  assert.equal(wrong.join("\n"), "");
  // Every phrase against every other: the pairs where one facet's phrase
  // holds another facet's, word for word (and so were checked above).
  const pairs = [];
  for (const a of forms)
    for (const b of forms) if (a.tag !== b.tag && a.form !== b.form && ` ${a.form} `.includes(` ${b.form} `)) pairs.push(`${a.form} > ${b.form}`);
  for (const pair of ["that cost nothing > that cost", "didnt cost money > cost money", "not free > free", "in person and online > online", "no registration required > registration required"])
    assert.ok(pairs.includes(pair), pair);
});

test("questions: short plain words for cost, hybrid, comedy, parents, prices and holidays (traps included)", () => {
  const q = (s) => words.tagsOfQuestion(s).map((t) => t.tag + (t.negated ? "(not)" : ""));
  const rows = [
    // Cost: the longer phrase wins.
    ["a lecture that costs nothing", ["talks", "free"]],
    ["it costs us nothing", ["free"]],
    ["classes that cost me nothing", ["free"]],
    ["a show that didn't cost any money", ["theater", "free"]],
    ["you pay nothing", ["free"]],
    ["workshops that cost money", ["paid"]],
    // Hybrid, and in person.
    ["a hybrid workshop", ["hybrid"]],
    ["hybrid book club", ["hybrid", "books"]],
    ["talks in person or online", ["talks", "hybrid"]],
    ["in person or on zoom", ["hybrid"]],
    ["an in-person class", ["online(not)"]],
    ["in person yoga", ["online(not)", "fitness"]],
    // Comedy.
    ["a comedian tonight", ["comedy"]],
    ["improv shows", ["comedy"]],
    ["standup sets", ["comedy"]],
    ["dad jokes for everyone", ["comedy"]],
    // Parents.
    ["a new moms group", ["families", "babies", "support groups"]],
    ["events for dads", ["families"]],
    ["for new parents", ["families", "babies"]],
    ["a parenting club", ["support groups", "families"]],
    // Prices are the search's own business: no price, no paid, no age.
    ["$5 crafts", ["crafts"]],
    ["crafts for 5 dollars", ["crafts"]],
    ["crafts under 20 bucks", ["crafts"]],
    ["twenty dollar crafts", ["crafts"]],
    // Holidays as people spell them.
    ["a hanukah party", ["holiday"]],
    ["chanuka candles", ["holiday"]],
    ["kwanza celebration", ["holiday"]],
    ["valentines dance", ["holiday", "dance"]],
    ["st paddys parade", ["holiday", "festival"]],
    ["mlk day of service", ["holiday", "volunteer"]],
    ["valentine card making", ["holiday", "crafts"]],
    ["saint pattys day", ["holiday"]],
    // Traps.
    ["stand up paddleboarding", []],
    ["mother nature hike", ["nature"]],
    ["hybrid car workshop", []],
    ["hybrid tea roses", ["gardening"]], // not hybrid; roses are gardening (phase 8)
    ["cost of living talk", ["talks"]],
    ["moms night out", []],
    ["founding fathers lecture", ["talks"]],
    ["parents night", []],
    ["a parent teacher conference", []],
    ["st patricks church", ["place of worship"]],
    ["kids under 5", ["young"]],
    ["under 5 minutes away", []],
  ];
  const wrong = [];
  for (const [question, want] of rows) {
    const got = q(question);
    if (got.join(",") !== want.join(",")) wrong.push(`${question}: ${got.join(",")} (want ${want.join(",")})`);
  }
  assert.equal(wrong.join("\n"), "");
  const v = words.compile(null);
  assert.deepEqual([v.tags.get("hybrid").field, v.tags.get("hybrid").value], ["setting", "hybrid"]);
  const ev = (over) => words.tagsOfEvent({ title: "Talk", description: "", category: "events", audience_tags: [], place_tags: [], ...over });
  assert.ok(ev({ setting: "hybrid" }).includes("hybrid") && ev({ setting: "hybrid" }).includes("online"));
  assert.ok(!ev({ setting: "online" }).includes("hybrid"));
});

test("settings: checked again, the value stays the same; a switched-off tag stays off on the page", () => {
  const forms = [
    null, {}, 5, [], { builtin: false }, { add: { sports: [] } }, { add: { Sports: ["x"], sports: [] } }, { add: { sports: [], Sports: ["x"] } },
    { add: { pickleball: { title: ["pickleball"], kind: "topic" }, homeschool: { kind: "audience", title: ["homeschool"] } }, not: { art: ["art deco"] }, meeting_hosts: ["www.Meet.example.org"] },
    { add: { Art: Array(150).fill("a"), art: Array(150).fill("b") }, not: { Music: Array(120).fill("c"), music: Array(120).fill("d") } },
    { add: { x: ["(a|b|c|d|e|f|g|h) (a|b|c|d|e|f|g|h) (a|b)"] } }, { not: { nosuch: ["x"] } }, { add: { music: { ask: ["steel drum"] } }, wrong: 1, _note: "x" },
    { add: { boathouse: { kind: "place", title: ["boathouse"] }, art: { kind: "place", title: ["x"] }, fair: { kind: "facet", ask: ["y"] } } },
    { add: { constructor: ["x"], toString: { title: ["y"] } }, not: { hasOwnProperty: ["z"], valueOf: ["q"] } },
    // The docs' own example.
    { add: { pickleball: ["pickleball", "paddle sports"], music: ["steel drum", "polka band"], online: { ask: ["livestreamed"] }, sports: [] }, not: { art: ["art deco"] }, meeting_hosts: ["meet.example.org"] },
  ];
  for (const x of forms) {
    const once = words.settings(x);
    const twice = words.settings(JSON.parse(JSON.stringify(once.value)));
    assert.deepEqual(twice.value, once.value, JSON.stringify(x));
    assert.deepEqual(twice.problems, [], JSON.stringify(x));
    assert.deepEqual(words.settings(JSON.parse(JSON.stringify(twice.value))).value, once.value);
  }
  // Through the page's path: the site's value goes to the page in its
  // search settings and is checked there again.
  const { publicSite } = require("../server/calendar/site");
  const docs = forms[forms.length - 1];
  const site = loadSite({ base_url: "https://calendar.example.org", tags: docs });
  const page = JSON.parse(JSON.stringify(publicSite(site)));
  for (const raw of [page.search.tags, page.tags]) {
    const v = words.compile(words.settings(raw).value);
    assert.ok(!v.tags.has("sports") && v.tags.has("pickleball"));
    assert.deepEqual(words.tagsOfQuestion("sports this weekend", v).map((t) => t.tag), []);
    assert.deepEqual(words.tagsOfQuestion("pickleball", v).map((t) => t.tag), ["pickleball"]);
    assert.deepEqual(words.settings(raw).problems, []);
  }
  assert.deepEqual(lib.create(site).fill(listing("Basketball Open Gym", "")).tags, []);
  // And through the page's search, which checks the settings once more.
  const S = require("../web/calendar/search");
  const read = (q) => (S.read(q, { now: new Date("2026-12-07T18:00:00Z"), timezone: "America/Chicago", settings: page.search }).tags || []).map((t) => t.tag);
  assert.deepEqual(read("sports this weekend"), []);
  assert.deepEqual(read("pickleball this weekend"), ["pickleball"]);
});

test("settings: a tag named like a property every object has is a problem, never thrown", () => {
  for (const name of ["constructor", "Constructor", "__proto__", "prototype", "__defineGetter__", "isPrototypeOf"]) {
    const raw = JSON.parse(`{"add": {"${name}": ["x"], "${name} ": {"title": ["y"]}}, "not": {"${name}": ["z"]}}`);
    const r = words.settings(raw);
    if (name.toLowerCase() in Object.prototype) {
      assert.ok(!Object.hasOwn(r.value.add, name.toLowerCase()) && !Object.hasOwn(r.value.not, name.toLowerCase()), name);
      assert.ok(r.problems.some((p) => p.includes(`"${name}" is not a usable tag name`)), name + ": " + r.problems.join(" | "));
    }
    const v = words.compile(r.value);
    assert.ok(Array.isArray(words.tagsOfText("Constructor Night", "", v)));
    assert.ok(Array.isArray(words.tagsOfQuestion("constructor", v)));
  }
  const bad = words.settings({ add: { constructor: ["x"] }, not: { constructor: ["y"] } });
  assert.ok(bad.problems.some((p) => p.includes('"constructor" is not a usable tag name')), bad.problems.join(" | "));
  assert.doesNotThrow(() => loadSite({ base_url: "https://calendar.example.org", tags: { add: { constructor: ["x"], toString: { title: ["y"] } }, not: { valueOf: ["z"] } } }, { warn: () => {} }));
});

test("free: '&' as 'and', free among other words before the event's noun, 'this walk is free' (traps kept)", () => {
  const rows = [
    // [title, description, cost]
    ["Grief Circle", "Free & open to everyone in Riverton.", "Free"],
    ["Tuesday Trivia", "Free bar trivia with prizes for the top three teams.", "Free"],
    ["Aqueduct Ramble", "A free, easy, 3-mile loop ramble along the old aqueduct.", "Free"],
    ["Mill Pond Tour", "Free, easy, 90-minute tour of the mill grounds.", "Free"],
    ["Canciones", "Come along to a lively, free, bilingual (French/English) song program for families.", "Free"],
    ["Calm Minds", "A free, non-clinical relaxation program for caregivers.", "Free"],
    ["Owl Prowl", "Although this owl hike is free, please register at the desk.", "Free"],
    ["Garden Talk", "The talk is free with advance registration required.", "Free"],
    ["Lantern Night", "The program is free. Bring a flashlight.", "Free"],
    // Traps: the 27 that held, and a free-for-all.
    ["Dodgeball Night", "A free-for-all dodgeball game for teens in the gym.", ""],
    ["Winter Market", "Free parking behind the hall. Local bakers and farmers.", ""],
    ["Pottery Night", "Feel free to bring your own apron.", ""],
    ["Museum Late", "Free with admission to the museum. Jazz in the atrium.", ""],
    ["Bake Sale", "All treats are gluten free and nut free.", ""],
    ["Yoga in the Park", "Free for members. Bring a mat.", ""],
    ["Story Walk", "Free shuttle from the station to the trailhead.", ""],
    ["Craft Night", "Supplies are free; bring a friend.", ""],
    ["Choir Evening", "Free will offering at the door.", ""],
    ["Dance Class", "First class is a free trial; after that the series costs extra.", ""],
    ["Open Gym", "Free play for toddlers; the class after is $8.", ""],
    ["Talk", "Parking for the program is free.", ""],
    ["Swim", "Kids free with a paying adult at the class.", ""],
    ["Fair", "Free gift wrapping at the craft fair.", ""],
    ["Gala", "Last year the gala was free. This year tickets help the shelter.", ""],
  ];
  const wrong = [];
  for (const [title, description, want] of rows) {
    const got = fill(title, description).cost || "";
    if (got !== want) wrong.push(`${title}: ${description} -> ${got || "(empty)"} (want ${want || "(empty)"})`);
  }
  assert.equal(wrong.join("\n"), "");
  // Free, and sign-up required.
  assert.equal(fill("Garden Talk", "The talk is free with advance registration required.").registration, "required");
  // "&" reads as "and" in phrases and questions.
  assert.deepEqual(tags.topicsOf("Paint & Sip Night", ""), ["art"]);
  assert.deepEqual(words.tagsOfQuestion("arts & crafts").map((t) => t.tag), words.tagsOfQuestion("arts and crafts").map((t) => t.tag));
  assert.deepEqual(tags.topicsOf("D&D Club", ""), ["games"]);
});

test("titles: a word that is often part of a name gives no topic alone (traps included)", () => {
  const rows = [
    ["Art Lindqvist & The Ramblers", "", []],
    ["Art Lindqvist", "", []],
    ["Art Show", "", ["art"]],
    ["Art & Wine Night", "", ["art", "food"]],
    ["Teen Art Studio", "", ["art"]],
    ["Animal Static LIVE at the Brewery", "", ["music"]], // a band's gig, not animals
    ["Animal Encounter: Owls", "", ["nature", "animals"]],
    ["An Evening with Art Lindqvist", "", []],
    ["Animals of the Marsh", "", ["animals"]],
    ["Talk of the Town Book Group", "", ["books"]],
    ["Author Talk", "", ["books", "talks"]],
    ["State Language Arts Test, Computer Based, Grades 3-4", "", []],
    ["Computer Basics", "", ["technology"]],
    ["A Conversation with the Mayor", "", []],
    ["Coffee & Conversation", "", ["social"]],
    ["French Conversation Circle", "", ["language", "social"]],
    ["Spanish conversation group", "", ["language", "social"]],
    // A volunteer's job at another event is the job.
    ["Volunteer Sign-up for the STEAM Night", "", ["volunteer"]],
    ["Teen Volunteers Needed for the Book Sale", "", ["volunteer"]],
    ["Volunteer Appreciation Concert", "", ["music", "volunteer"]],
    ["STEAM Workshop", "", ["science"]],
  ];
  const wrong = [];
  for (const [title, description, want] of rows) {
    const got = tags.topicsOf(title, description);
    if (got.join(",") !== want.join(",")) wrong.push(`${title}: ${got.join(",")} (want ${want.join(",")})`);
  }
  assert.equal(wrong.join("\n"), "");
});

test("questions: narrower words, rain, quiz, zoom, kid-free, sold out (traps included)", () => {
  const q = (s) => words.tagsOfQuestion(s).map((t) => t.tag + (t.negated ? "(not)" : ""));
  const rows = [
    ["the story of the old mill", []],
    ["a story about our river", []],
    ["stories for toddlers", ["storytime", "young"]],
    ["story time on saturday", ["storytime"]],
    ["a museum for teens", ["museum", "teens"]],
    ["volunteer work this weekend", ["volunteer"]],
    ["after work drinks", []],
    ["help with my resume", ["careers"]],
    ["a job fair", ["careers"]],
    ["sports games tonight", ["sports"]],
    ["board games tonight", ["games"]],
    ["fun indoors when it rains", ["indoors"]],
    ["indoor fun for a rainy day", ["indoors"]],
    ["stem for kids", ["science", "kids"]],
    ["STEM nights", ["science"]],
    ["stem cuttings swap", []],
    ["a kid-free night out", ["kids(not)"]],
    ["child-free brunch", ["kids(not)", "food"]],
    ["zoom yoga for beginners", ["online", "fitness"]],
    ["is the zoom link working", []],
    ["crafts without sign up", ["crafts", "drop-in"]],
    ["a pub quiz in lakeside", ["games", "bar"]],
    ["sold out concerts", ["sign-up closed", "music"]],
    ["kids menu at a diner", ["restaurant"]],
    ["an animal crossing night", ["games"]],
    ["language arts homework help", []],
    ["computer based tests", []],
    ["seed library", ["gardening"]],
    ["rock and roll history talk", ["music", "history", "talks"]],
  ];
  const wrong = [];
  for (const [question, want] of rows) {
    const got = q(question);
    if (got.join(",") !== want.join(",")) wrong.push(`${question}: ${got.join(",")} (want ${want.join(",")})`);
  }
  assert.equal(wrong.join("\n"), "");
});

test("setting: a conditional or passing 'outside' leaves the stated or default setting", () => {
  const rows = [
    ["Poetry Circle", "If the weather is fine we gather outside on the lawn.", { setting: "indoors", from_defaults: ["setting"] }, "indoors"],
    ["Mall Walkers", "Laps of the concourse, whatever the weather is like outside.", {}, "unknown"],
    ["Sketch Club", "If it is nice out, bring a folding chair.", {}, "unknown"],
    ["Story Hour", "If the weather is warm we will read outside.", {}, "unknown"],
    // Not conditional: outdoors.
    ["Garden Club", "We meet outside in the herb garden.", {}, "outdoors"],
    ["Dawn Bird Walk", "Meet at the Pine Hollow Preserve gate.", {}, "outdoors"],
    ["Dawn Bird Walk", "", { location: "Pine Hollow Farm, 4 Orchard Road" }, "outdoors"],
    ["Guided Walk", "An hour on foot.", { location: "Lakeside Mall, 2 Center Street" }, "unknown"],
    ["Dawn Bird Walk", "", { location: "" }, "unknown"],
  ];
  const wrong = [];
  for (const [title, description, over, want] of rows) {
    const got = fill(title, description, over).setting;
    if (got !== want) wrong.push(`${title}: ${got} (want ${want})`);
  }
  assert.equal(wrong.join("\n"), "");
});

test("events: words that were missed, each with its traps", () => {
  const rows = [
    // [title, description, topics wanted (in order), topics that must not be there]
    ["Mother Goose Rhymes", "Bounce and rhyme with your baby.", ["storytime"], []],
    ["Little Listeners", "Stories, rhymes and songs for little ones aged 2 to 4.", ["storytime"], []],
    ["Sew a Tote", "Learn to sew a tote bag.", ["crafts"], []],
    ["Blacksmithing Basics", "Forge a hook to take home.", ["crafts"], []],
    ["Winter Market", "Local craft makers and bakers.", ["market"], ["crafts"]],
    ["History of the Mill", "A presentation by the curator of the Lakeside museum.", ["history", "talks"], []],
    ["The Nutcracker", "", ["theater", "holiday"], []],
    ["Riverton Panto", "", ["theater"], []],
    ["Playgroup", "Play with blocks and trains.", [], ["theater"]],
    ["Lakeside Circle", "Support and education for families affected by diabetes.", ["support groups"], []],
    ["Chess Club", "", ["games"], []],
    ["The Big FUNNY TOUR", "", ["comedy"], []],
    ["Stand-up Comedy Night", "", ["comedy"], []],
    ["CHAMPIONS OF MAGIC", "", ["magic"], []],
    ["Magician Show", "A magician amazes everyone.", ["magic"], []],
    ["Magic the Gathering Night", "", ["games"], ["magic"]],
    ["The Magic of Winter", "Snowy pictures from the archive.", [], ["magic"]],
    ["Music Program for Families", "", ["music"], []],
    ["Owl and Bird Walk", "Meet at the Pine Hollow Preserve gate.", ["nature"], []],
    ["Hit the Trails", "Explore the Maple Hollow woods.", ["nature"], []],
    ["Beachcombing", "On the Lakeside shore.", ["nature"], []],
    ["Concourse Stroll", "Laps inside the Lakeside shopping centre.", [], ["nature"]],
    ["Holiday Lights Walk", "Stroll Main Street.", ["holiday"], ["nature"]],
    ["Walk", "", [], ["nature", "fitness"]],
    ["Holiday Bird Count", "Count the birds of the Riverton marsh.", ["nature"], ["holiday"]],
    ["Solstice Sunrise Hike", "", ["nature"], ["holiday"]],
    ["Eid al-Fitr Dinner", "", ["holiday", "food"], []],
    ["Las Posadas", "", ["holiday"], []],
    ["Pottery", "This class is now full.", ["art"], []],
    ["Morning Bird Walk", "Meet at the Pine Hollow Preserve gate.", ["nature"], []],
  ];
  const wrong = [];
  for (const [title, description, want, never] of rows) {
    const got = tags.topicsOf(title, description);
    const missing = want.filter((t) => !got.includes(t));
    const extra = never.filter((t) => got.includes(t));
    if (missing.length || extra.length) wrong.push(`${title}: ${got.join(",")} (missing ${missing.join(",")}; must not ${extra.join(",")})`);
  }
  assert.equal(wrong.join("\n"), "");
  assert.equal(fill("Pottery", "This class is now full.").registration, "closed");
  assert.equal(fill("Spring Show", "SOLD OUT").registration, "closed");
  assert.equal(fill("Full Moon Walk", "Bring a full water bottle.").registration, "unknown");
  assert.equal(fill("Band Night", "Last year it sold out in minutes, so come early.").registration, "unknown");
});

test("descriptions: a topic named in passing is not what the event is", () => {
  const rows = [
    ["Winter Market", "Local makers and bakers. Food trucks will be there all day.", ["food"]],
    ["Phone Help", "Ask your questions. If you have a laptop or a tablet, bring it.", ["technology"]],
    ["Writing Party", "If you have a laptop, bring it. If you don't have a laptop, borrow one of ours.", ["technology"]],
    ["Fun Run", "Hosted by the Riverton Friends, a nonprofit charity.", ["charity"]],
    ["Prize Bingo", "Riverton Cares supports families with children in the hospital.", ["families", "kids"]],
    ["Toddler Rhymes", "We sing and dance along to the counting song.", ["dance"]],
    ["Library Open House", "Meet our photo contest winners.", ["art"]],
  ];
  const wrong = [];
  for (const [title, description, never] of rows) {
    const got = words.tagsOfEvent({ ...listing(title, description), source: "Riverton Events Office", location: "" });
    const extra = never.filter((t) => got.includes(t));
    if (extra.length) wrong.push(`${title}: ${got.join(",")}`);
  }
  assert.equal(wrong.join("\n"), "");
  // Still the topic when it is what the event is.
  assert.ok(tags.topicsOf("Food Truck Friday", "Five trucks on the green.").includes("food"));
  assert.ok(tags.topicsOf("Charity Gala", "All proceeds go to the shelter.").includes("charity"));
  assert.ok(tags.topicsOf("Dance Party", "Dance the night away.").includes("dance"));
  assert.ok(tags.topicsOf("Laptop Basics", "Bring your laptop and learn the basics.").includes("technology"));
});

test("audience: plain words add a further group to the source's label, never remove one", () => {
  const groups = (title, description, audience) => eventKinds(title, description, { audience }).audience;
  assert.deepEqual(groups("Poetry Night", "Open to teens and adults alike.", "Adults"), ["teens", "adults"]);
  assert.deepEqual(groups("Lap Babies", "For babies from birth to 18 months.", "Kids"), ["babies", "kids"]);
  assert.deepEqual(groups("Book Group", "For adults only.", "Adults"), ["adults"]);
  assert.deepEqual(groups("Movie Night", "", "Teens"), ["teens"]);
});

test("fill: one text on two dates gets each date's answer from the shared cache", () => {
  const site = loadSite({ base_url: "https://calendar.example.org" });
  const text = "Talk on December 10: join at https://zoom.us/j/5550001111 from home.";
  const one = (date) => ({ ...listing("Writers Circle Series", text), location: "", date });
  for (const order of [["2026-12-10", "2026-12-17"], ["2026-12-17", "2026-12-10"]]) {
    const f = lib.create(site).fill;
    const got = Object.fromEntries(order.map((d) => [d, f(one(d))]));
    for (const d of order) {
      const fresh = facts.fill(one(d));
      assert.equal(got[d].setting, fresh.setting, `${order.join(" then ")}: ${d}`);
      assert.equal(got[d].online_url || "", fresh.online_url || "", `${order.join(" then ")}: ${d}`);
    }
    assert.notEqual(got["2026-12-10"].online_url || "", got["2026-12-17"].online_url || "");
  }
});

test("facts: a meeting word or link makes an event online only when it is the way into this event", () => {
  const rows = [
    // [title, description, setting, online_url]
    ["Tablet Basics", "Learn how to join a Zoom meeting on your tablet. Bring your device.", "unknown", ""],
    ["Senior Lunch", "The webinar on Medicare is next Tuesday; today is lunch only, in the hall.", "unknown", ""],
    ["Barn Workshop", "Join us on Zoom for the planning call next week; this week the workshop is at the barn.", "unknown", ""],
    ["Library Closed", "The library is closed today. Online resources at https://www.youtube.com/live/abc123def45", "unknown", ""],
    // Still online.
    ["Book Talk", "Join us on Zoom: https://zoom.us/j/5550002222", "online", "https://zoom.us/j/5550002222"],
    ["Garden Webinar", "This webinar covers winter pruning.", "online", ""],
    ["Livestream", "Watch live at https://www.youtube.com/live/abc123def45", "online", "https://www.youtube.com/live/abc123def45"],
  ];
  const wrong = [];
  for (const [title, description, setting, url] of rows) {
    const out = fill(title, description, { location: "" });
    if (out.setting !== setting || (out.online_url || "") !== url) wrong.push(`${title}: ${out.setting} ${out.online_url || ""} (want ${setting} ${url})`);
  }
  assert.equal(wrong.join("\n"), "");
  // Sign-up and ages of someone else.
  assert.equal(fill("Quiz Bowl", "Registration closes when we are full; no registration needed for spectators.").registration, "unknown");
  assert.equal(fill("Poetry Open Stage", "No registration needed for the audience.").registration, "unknown");
  assert.equal(fill("Spelling Bee", "No registration needed for this event.").registration, "drop-in");
  assert.equal(fill("Chess Club", "Sign up here: https://zoom.us/meeting/register/abc to get reminders. We meet in Room 4.").registration, "unknown");
  assert.equal(fill("Chess Club", "Sign up here: https://example.org/chess to take part.").registration, "required");
  assert.equal(facts.factsFrom("Senior Club", "Over 500 members ages 60 and up across the county.").ages, undefined);
  assert.deepEqual(facts.factsFrom("Senior Club", "For members ages 60 and up.").ages, ["Ages 60 and up"]);
});

test("sign-up closed: only when the text says this event is full or sold out", () => {
  const closed = (title, description) => fill(title, description).registration;
  for (const [title, description] of [
    ["Author Visit", "Her first novel sold out in a week."],
    ["Author Visit", "Signed copies of his sold-out memoir will be on sale."],
    ["Ticket Swap", "Got tickets to a sold out show? Trade them here."],
    ["Film Night", "The festival's sold-out favorite comes back for one night."],
    ["Open Studio", "Last spring's open studio sold out in an hour, so register early."],
    ["Book Sale", "Titles sold out are not reordered."],
    ["Book Talk", "The book is sold out at most shops; the library has two copies."],
    ["Bake Sale", "Come early: the pies are usually sold out by noon."],
    ["Quiz Bowl", "Sign-ups close when we are full."],
  ]) assert.notEqual(closed(title, description), "closed", description);
  for (const [title, description] of [
    ["Choir Evening", "SOLD OUT"],
    ["Choir Evening", "(Sold out)"],
    ["Pottery (Full)", ""],
    ["Pottery", "This workshop is now full."],
    ["Pottery", "The class is full; join the waitlist."],
    ["Gala", "Tickets are sold out."],
    ["Gala", "Waitlist only."],
    ["Gala", "Registration is closed."],
  ]) assert.equal(closed(title, description), "closed", title + " " + description);
});

test("online: a lesson in using the meeting tool is not online; a talk held on it is", () => {
  const rows = [
    ["Tablet Basics", "Learn how to set up a Zoom meeting on your tablet.", "unknown"],
    ["Video Calls 101", "Getting started with Zoom: bring your phone.", "unknown"],
    ["Medicare 101", "Learn about Medicare plans in this webinar.", "online"],
    ["Jazz History", "Learn about the history of swing in this online talk.", "online"],
    ["Winter Pruning", "Tips for winter pruning, presented live on Zoom.", "online"],
    ["Seed Starting", "How to start seeds on a windowsill: a virtual workshop.", "online"],
    ["Family History", "Getting started with family trees in an online class.", "online"],
    ["Birding Basics", "Learn to identify winter ducks in this Zoom presentation.", "online"],
  ];
  const wrong = rows.filter(([t, d, want]) => fill(t, d, { location: "" }).setting !== want).map(([t, d]) => `${t}: ${d}`);
  assert.equal(wrong.join("\n"), "");
});

test("another day only by a contrast in the text; 'next Saturday' alone is this event", () => {
  const f = (t, d, over) => fill(t, d, over);
  assert.equal(f("Park Concert", "Come next Saturday for a free concert in the park.").cost, "Free");
  assert.equal(f("Bird Talk", "Join us next Tuesday on Zoom for a talk on owls.", { location: "" }).setting, "online");
  assert.equal(f("Knitting Circle", "Drop in next Thursday, no registration needed.").registration, "drop-in");
  assert.equal(f("Yoga", "Registration is required for next week's class.").registration, "required");
  assert.equal(f("Lecture", "The lecture next Friday is free and open to all.").cost, "Free");
  // A contrast: the facts are another day's.
  assert.equal(f("Senior Lunch", "The webinar on pensions is next Tuesday; today is lunch only, in the hall.", { location: "" }).setting, "unknown");
  assert.equal(f("Barn Workshop", "Next week's session will be on Zoom; this week we meet at the barn.", { location: "" }).setting, "unknown");
});

test("phase 9 words: nutcracker, free parts, weather, quiz, rock and roll, gigs, card game names", () => {
  const rows = [
    // [title, description, wanted, never]
    ["The Nutcracker", "", ["theater"], []],
    ["Nutcracker Ballet", "", ["theater"], []],
    ["Riverton Dance presents The Nutcracker", "", ["theater"], []],
    ["Nutcracker Ornament Craft", "Make a nutcracker ornament.", [], ["theater"]],
    ["Nutcracker Ballet Class for Ages 4-6", "Learn steps from the Nutcracker.", [], ["theater"]],
    ["Nutcracker Tea Party", "", [], ["theater"]],
    ["Funny Tour Bus Stories", "A history bus tour of Riverton.", [], ["comedy"]],
    ["Quiz Night", "", ["games"], []],
    ["Riverton Pub Quiz", "", ["games"], []],
    ["Rock & Roll Revival", "", ["music"], []],
    ["The Marsh Hens, LIVE @ Lakeside Tavern", "", ["music"], []],
    ["The Marsh Hens LIVE at the Grange", "", ["music"], []],
    ["LIVE @ 5: Town Hall Stream", "", [], ["music"]],
    ["Live Animals at the Farm", "", [], ["music"]],
    ["Live Demonstration", "", [], ["music"]],
    ["Magic: The Gathering League", "", ["games"], ["magic"]],
    ["Lakeside Card Tournament", "", ["games"], []],
    ["Rose Garden Tour", "", ["gardening"], []],
  ];
  const wrong = [];
  for (const [title, description, want, never] of rows) {
    const got = tags.topicsOf(title, description);
    if (want.some((t) => !got.includes(t)) || never.some((t) => got.includes(t))) wrong.push(`${title}: ${got.join(",")}`);
  }
  assert.equal(wrong.join("\n"), "");
  const cost = (t, d) => fill(t, d).cost || "";
  assert.equal(cost("Pottery Series", "The first session is free."), "");
  assert.equal(cost("Members Morning", "Members get a free gallery tour."), "");
  assert.equal(cost("Kids Camp", "Free extended day program for camp families."), "");
  assert.equal(cost("Poetry Open Stage", "Free cider tasting and an open mic."), "");
  assert.equal(cost("Aqueduct Ramble", "Free, easy-to-moderate 2.5 hour walk."), "Free");
  assert.equal(cost("Rhyme Time", "A free, fun, interactive story time for little ones."), "Free");
  const setting = (t, d) => fill(t, d).setting;
  assert.equal(setting("Story Walk", "Outdoors on the trail, unless it rains."), "outdoors");
  assert.equal(setting("Sledding Party", "Held outdoors when there is snow; bring a sled."), "outdoors");
  assert.equal(setting("Snow Day Fun", "When it snows, come sled outside on the hill!"), "outdoors");
  assert.equal(setting("Outdoor Movie", "Outdoors on the lawn. If it rains, we will reschedule."), "outdoors");
  assert.equal(setting("Poetry Circle", "If the weather is fine we gather outside on the lawn."), "unknown");
});

test("questions, phase 9: rain, bars, English classes, other languages, opening soon, reservations", () => {
  const q = (s) => words.tagsOfQuestion(s).map((t) => t.tag + (t.negated ? "(not)" : ""));
  const rows = [
    ["indoors if it rains", ["indoors"]],
    ["fun if it rains", ["indoors"]],
    ["tap room trivia", ["bar", "games"]],
    ["esol classes", ["language"]],
    ["english as a second language classes", ["language"]],
    ["story time in spanish", ["storytime", "language"]],
    ["en español", ["language"]],
    ["bilingual programs", ["language"]],
    ["for french speakers", ["language"]],
    ["classes about to open for registration", ["sign-up opens soon"]],
    ["camps opening soon for sign up", ["sign-up opens soon"]],
    ["dont need a reservation", ["drop-in"]],
    ["no reservation needed", ["drop-in"]],
    ["by reservation only", ["sign-up required"]],
  ];
  const wrong = [];
  for (const [question, want] of rows) {
    const got = q(question);
    if (got.join(",") !== want.join(",")) wrong.push(`${question}: ${got.join(",")} (want ${want.join(",")})`);
  }
  assert.equal(wrong.join("\n"), "");
});

test("events, phase 9: reservations, ages in the title, held in another language", () => {
  const reg = (t, d) => fill(t, d).registration;
  assert.equal(reg("Board Game Afternoon", "You do not need a reservation."), "drop-in");
  assert.equal(reg("Board Game Afternoon", "Just show up!"), "drop-in");
  assert.equal(reg("Board Game Afternoon", "You don't need to register; just come."), "drop-in");
  assert.equal(reg("Board Game Afternoon", "No RSVP."), "drop-in");
  assert.equal(reg("Flu Shots", "Walk-in clinic hours."), "unknown");
  assert.equal(reg("Garden Tea", "By reservation only."), "required");
  // Ages in a title give the groups that ages in the text or the field give.
  const groups = (title, description, ages) => eventKinds(title, description, { ages }).audience.join(",");
  assert.equal(groups("Owl Hike (Ages 8+)", "", []), groups("Owl Hike", "Ages 8+.", []));
  assert.equal(groups("Owl Hike (Ages 8+)", "", []), groups("Owl Hike", "", ["Ages 8+"]));
  assert.ok(groups("Owl Hike (Ages 8+)", "", []).includes("kids"));
  assert.equal(groups("Little Movers Ages 3-5", "", []), "young");
  assert.equal(groups("Reading Buddies Grades K-2", "", []), "kids");
  // Held in another language.
  for (const t of ["Cuentos en Español", "Story Time in Spanish", "Hora de cuentos bilingüe", "ESOL Class"]) assert.ok(tags.topicsOf(t, "").includes("language"), t);
});

test("fill: the date is part of the cache key only when a dated link can make it count", () => {
  const site = loadSite({ base_url: "https://calendar.example.org" });
  const real = facts.fill;
  let calls = 0;
  facts.fill = (...a) => (calls++, real(...a));
  try {
    const f = lib.create(site).fill;
    const ev = (date, description) => ({ ...listing("Writers Circle", description), date });
    f(ev("2026-12-10", "Bring a notebook and a pen."));
    f(ev("2026-12-17", "Bring a notebook and a pen."));
    assert.equal(calls, 1, "one fill for a text without a dated link");
    f(ev("2026-12-10", "Talk on December 10: join at https://zoom.us/j/5550003333 from home."));
    f(ev("2026-12-17", "Talk on December 10: join at https://zoom.us/j/5550003333 from home."));
    assert.equal(calls, 3, "one fill per date for a dated link");
  } finally {
    facts.fill = real;
  }
});

test("question: what follows a facet's words does not change the facet", () => {
  // "Costs nothing on Saturday" is free: the rest of a question is not a
  // condition on the event ("free on the first Sunday" is, in an event).
  const TAILS = [" on saturday", " on a saturday morning", " on dec 5", " tomorrow", " tonight", " this week", " this weekend",
    " in december", " for kids", " for my toddler", " near me", " at the library", " after 5", " next week"];
  const FREE = ["cost nothing", "costs nothing", "cost us nothing", "that cost nothing", "that costs nothing", "don't cost anything",
    "doesn't cost anything", "no cost", "at no cost", "no charge", "free of charge", "without paying"];
  const facetsOf = (q) => words.tagsOfQuestion(q).filter((t) => t.kind === "facet").map((t) => t.tag + (t.negated ? " (not)" : "")).sort().join(",");
  const bad = [];
  let walked = 0;
  for (const tag of ["free", "paid", "drop-in", "sign-up required", "online"]) {
    const phrases = new Set(words.VOCABULARY[tag].ask.flatMap((p) => words.expand(p)).map((p) => p.toLowerCase()));
    if (tag === "free") for (const p of FREE) phrases.add(p);
    for (const p of phrases) {
      const alone = facetsOf(p);
      if (!alone) {
        bad.push(`"${p}" alone: no facet`);
        continue;
      }
      for (const tail of TAILS) {
        walked++;
        const got = facetsOf(p + tail);
        if (got !== alone) bad.push(`"${p}${tail}": ${got || "none"}, alone: ${alone}`);
      }
    }
  }
  assert.ok(walked > 5000, `walked ${walked}`);
  assert.equal(bad.length, 0, bad.slice(0, 20).join("\n"));
  for (const q of ["storytime that costs nothing on saturday", "storytime that cost nothing on saturday",
    "kids classes that costs nothing on a saturday morning", "storytime on saturday that costs nothing",
    "yoga that costs nothing this week", "anything that costs nothing tomorrow", "concerts that cost nothing in december",
    "kids classes on a saturday morning that cost nothing"]) assert.equal(facetsOf(q), "free", q);
  // The camera and the visit stay out.
  assert.equal(facetsOf("how to zoom in on a photo"), "");
  assert.equal(facetsOf("drop in on your neighbours"), "");
});
