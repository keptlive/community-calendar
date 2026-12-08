"use strict";
// The search and the shared tag vocabulary (web/calendar/tagwords.js): tags
// named in questions, the main list of strong answers, and the general
// reading rules that came with them (docs/search.md). Every name, place and
// event is invented (Riverton and its neighbours Lakeside, Maple Hollow and
// Pine Hollow).
//
// Assertions compare small values only (ids joined into one string, labels):
// a failing comparison of two large objects prints both, and that has run
// this kind of machine out of memory.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const S = require("../web/calendar/search.js");
const { loadSite, publicSite } = require("../server/calendar/site");

const WEB = path.join(__dirname, "..", "web", "calendar");
const NY = "America/New_York";
const NOW = "2026-11-30T15:00:00Z"; // Monday Nov 30 2026, 10:00 in New York

const base = {
  status: "scheduled",
  setting: "unknown",
  registration: "unknown",
  ages: [],
  tags: [],
  cost: "",
  time: "18:00",
  end_time: "",
  all_day: false,
  locality: "local",
  description: "",
  category: "events",
  source: "Riverton Public Library",
  source_key: "library",
  location: "Riverton Public Library, 12 Mill Street",
};
const ev = (id, title, date, more = {}) => ({ ...base, id, title, date, end_date: date, ...more });
const game = (id, title, date, tags) =>
  ev(id, title, date, {
    time: "17:00",
    category: "schools",
    source: "Riverton High School Athletics",
    source_key: "athletics",
    location: /\(away\)/.test(title) ? "Away" : "Riverton High School",
    tags: [...tags, "school sports"],
  });

// One question, read and run: small values only.
function ask(text, events, settings = {}, mod = S, now = NOW) {
  const q = mod.read(text, { now: new Date(now), timezone: NY, settings, events });
  const r = mod.run(q, events);
  const tier = (n) => r.results.filter((x) => (x.tier || 1) === n).map((x) => x.id).join(" ");
  return {
    q,
    r,
    ids: r.results.map((x) => x.id).join(" "),
    first: r.results.length ? r.results[0].id : "",
    main: tier(1),
    lower: tier(2),
    words: q.words.join(" "),
    tags: (q.tags || []).map((t) => t.tag).join(","),
  };
}
const has = (list, id) => list.split(" ").includes(id);

// ------------------------------------------------- tags named in questions
test("tags: a topic tag named in a question is a part of it, with a chip that can be removed", () => {
  const a = ask("storytime this week", []);
  assert.equal(a.tags, "storytime");
  assert.equal(a.words, "", "the tag's word leaves the free text");
  assert.match(a.q.label, /storytime/);
  const chip = a.q.chips.find((c) => c.kind === "tag");
  assert.equal(chip && chip.label, "storytime");
  // Removing the chip asks the question without its words.
  assert.equal(chip.without, "this week");
  assert.equal(ask(chip.without, []).tags, "");
  // Plural and singular name the same tag; a word that is not the tag's own
  // name stays a word ("lectures" for talks).
  assert.equal(ask("music", []).tags, "music");
  assert.equal(ask("a talk", []).tags, "talks");
  assert.equal(ask("lectures", []).tags, "");
  assert.equal(ask("lectures", []).words, "lectures");
  // A question with no tag has no tags field (readings stay as they were).
  assert.equal("tags" in ask("brick builders club", []).q, false);
});

test("tags: an event that carries the tag is a full answer; the question's word in a title ranks at least as high", () => {
  const events = [
    ev("babies", "Babies and Books", "2026-12-01", { time: "10:00", tags: ["storytime"] }),
    ev("story", "Storytime with Ms. Lee", "2026-12-03", { time: "10:00" }),
    ev("pajama", "Pajama Night", "2026-12-02", { description: "Wear pajamas and hear a story time classic." }),
    ev("lego", "Brick Builders Club", "2026-12-02", { time: "15:30" }),
  ];
  const a = ask("storytime", events);
  assert.ok(has(a.main, "babies") && has(a.main, "story"), a.main);
  assert.equal(a.first, "story");
  assert.equal(has(a.main, "pajama"), false, "a description is not a strong answer");
  assert.equal(has(a.ids, "lego"), false);
});

test("tags: a tag no event carries, and no event has its words: nothing, with the honest note", () => {
  const events = [ev("lego", "Brick Builders Club", "2026-12-02"), ev("knit", "Knitting Circle", "2026-12-03")];
  const a = ask("theater this weekend", events);
  assert.equal(a.ids, "");
  assert.equal(a.r.unmatched.join(","), "theater", "the page says no event mentions it");
  // Look-alike: a play in its title is found though no event carries the tag.
  const b = ask("theater", [...events, ev("play", "Riverton Players: A Winter Theater Night", "2026-12-12")]);
  assert.equal(b.first, "play");
});

// ----------------------------------------------- facets: setting, sign-up
const talks = [
  ev("online", "Author Talk", "2026-12-01", { setting: "online" }),
  ev("hybrid", "History Talk", "2026-12-02", { setting: "hybrid" }),
  ev("virtual", "Garden Talk (Virtual)", "2026-12-03"),
  ev("unknown", "Bird Talk", "2026-12-04"),
  ev("indoors", "River Talk", "2026-12-05", { setting: "indoors" }),
];

test("facets: online: stated online or hybrid, or the title says so, is a full answer; indoors is not; unknown follows", () => {
  const a = ask("virtual talks", talks);
  assert.equal(a.q.setting, "online");
  for (const id of ["online", "hybrid", "virtual"]) assert.ok(has(a.main, id), id + " in " + a.main);
  assert.equal(has(a.ids, "indoors"), false);
  assert.equal(has(a.main, "unknown"), false, "a setting not stated is never in the main list");
  // With no other words, an event that does not say is not an answer.
  const b = ask("online events", talks);
  assert.equal(has(b.ids, "unknown"), false);
  assert.equal(has(b.ids, "indoors"), false);
});

test("facets: hybrid is not left out of an in-person, indoor or outdoor question; mixed is indoors and outdoors", () => {
  const yoga = [
    ev("out", "Yoga in the Park", "2026-12-01", { setting: "outdoors", location: "Riverton Commons" }),
    ev("mixed", "Yoga Festival", "2026-12-02", { setting: "mixed" }),
    ev("in", "Chair Yoga", "2026-12-03", { setting: "indoors" }),
    ev("hyb", "Morning Yoga", "2026-12-04", { setting: "hybrid", location: "Lakeside" }),
    ev("web", "Yoga Stretch", "2026-12-05", { setting: "online" }),
  ];
  const a = ask("outdoor yoga", yoga);
  assert.ok(has(a.main, "out") && has(a.main, "mixed"), a.main);
  assert.equal(has(a.ids, "in"), false);
  assert.equal(has(a.ids, "web"), false);
  assert.ok(has(a.lower, "hyb"), "hybrid says nothing about outdoors: it follows " + a.lower);
  // Its place may still say: hybrid at the library is indoors.
  const lib = ask("outdoor yoga", [...yoga.slice(0, 3), ev("hyblib", "Morning Yoga", "2026-12-04", { setting: "hybrid" })]);
  assert.equal(has(lib.ids, "hyblib"), false);
  const b = ask("indoor yoga", yoga);
  assert.ok(has(b.main, "in") && has(b.main, "mixed"), b.main);
  assert.equal(has(b.ids, "out"), false);
  const c = ask("in person yoga", yoga);
  assert.equal(has(c.ids, "web"), false);
  assert.ok(has(c.ids, "hyb"), c.ids);
});

test("facets: a facet named as not wanted leaves those events out", () => {
  const a = ask("talks not online", talks);
  assert.equal(has(a.ids, "online"), false);
  assert.ok(has(a.ids, "indoors"), a.ids);
});

test("facets: drop in; a title that says it first; walks in the forest are walks", () => {
  const events = [
    ev("baby", "Baby Lapsit", "2026-12-01", { time: "10:00", registration: "drop-in" }),
    ev("chess", "Chess Corner (Drop-In)", "2026-12-02", { time: "16:00" }),
    ev("class", "Watercolor Class", "2026-12-01", { registration: "required" }),
    ev("club", "Movie Club", "2026-12-01"),
    ev("walk", "Forest Walk", "2026-12-05", { time: "09:00", setting: "outdoors", location: "Pine Hollow Preserve" }),
  ];
  const a = ask("drop in", events);
  assert.equal(a.q.registration, "drop-in");
  assert.equal(a.first, "chess");
  assert.ok(has(a.main, "baby"), a.main);
  assert.equal(has(a.ids, "class"), false);
  assert.equal(has(a.ids, "club"), false, "registration not stated, no words: not an answer");
  assert.equal(ask("no registration needed", events).q.registration, "drop-in");
  for (const text of ["walk in forest", "walk in the woods", "a walk in the park"]) {
    const w = ask(text, events);
    assert.equal(w.q.registration, null, text);
    assert.equal(w.first, "walk", text);
  }
  // Look-alike: a walk-in event is still drop-in.
  assert.equal(ask("walk-in flu clinic", []).q.registration, "drop-in");
});

test("facets: sign-up asked in other words", () => {
  for (const text of ["registration required", "rsvp needed", "classes you register in advance for"])
    assert.equal(ask(text, []).q.registration, "required", text);
  // Look-alike: a question about registering is not a demand.
  assert.equal(ask("summer camp registration", []).q.registration, null);
});

// ------------------------------------------------------ main list rule
test("main list: strong answers only; a stray word in a description is no answer", () => {
  const events = [
    ev("soup", "Soup Night", "2026-12-01", { description: "Warm up with a bowl of soup and bread." }),
    ev("dogread", "Reading Buddies", "2026-12-02", { description: "Children read aloud to Rufus, our therapy dog." }),
    ev("clubhouse", "Walking Group", "2026-12-03", { location: "Lakeside Golf Clubhouse, 4 Fairway Road" }),
    ev("studio", "Open Studio Night", "2026-12-04", { description: "Try the pottery wheel with our clay teacher. Pottery tools provided." }),
    ev("pottery", "Pottery for Beginners", "2026-12-05"),
  ];
  assert.equal(ask("bowling", events).ids, "");
  assert.equal(ask("dog adoption", events).ids, "");
  assert.equal(ask("golf", events).ids, "");
  assert.equal(ask("pottery", events).main, "pottery");
  // With no title or tag that has it, the description, as written, follows
  // in the lower tier.
  const p = ask("pottery", events.filter((e) => e.id !== "pottery"));
  assert.equal(p.main, "");
  assert.equal(p.lower, "studio");
});

// -------------------------------------------------- reading: time of day
test("time of day: events that start then; one sitting that began earlier is left out", () => {
  const events = [
    ev("seven", "Riverton Quiz Night", "2026-11-30", { time: "19:00", end_time: "21:00" }),
    ev("long", "Pottery Intensive", "2026-11-30", { time: "15:00", end_time: "21:00" }),
    ev("tomorrow", "Choir Practice", "2026-12-01", { time: "19:00" }),
  ];
  const a = ask("tonight", events);
  assert.equal(a.main, "seven");
  // A time of day holds in every tier: not a possible match either.
  assert.equal(has(a.ids, "long"), false, a.ids);
  assert.equal(has(a.ids, "tomorrow"), false);
  // Look-alike: a kind of event one visits, open four hours or more, is on
  // while it is open (docs/search.md: A time of day).
  const b = ask("tonight", [...events, ev("bazaar", "Holiday Bazaar", "2026-11-30", { time: "15:00", end_time: "21:00" })]);
  assert.equal(b.main.split(" ").sort().join(" "), "bazaar seven");
});

test("time of day: a bare hour after after/before is a time; ages are not", () => {
  const times = (text) => {
    const q = ask(text, []).q;
    return q.times ? q.times.map((t) => t.from + "-" + t.to).join(",") : "none";
  };
  assert.match(times("tomorrow after 5"), /^17:00-/);
  assert.match(times("after 5pm"), /^17:00-/);
  assert.match(times("before noon"), /-12:00$/);
  assert.match(times("saturday before 11"), /-11:00$/);
  assert.equal(times("for kids after 5 years old"), "none");
  assert.equal(times("brick builders for 8 year olds"), "none");
});

// ----------------------------------------------------- reading: filler
test("filler: what's going on, anything, things to do, a misspelt something are not subjects", () => {
  for (const text of ["what's going on friday", "what is happening this weekend", "whats on tomorrow", "anything this evening", "things to do saturday", "events next week", "something tonight"])
    assert.equal(ask(text, []).words, "", text);
  const a = ask("somethign fun for a 7 year old", [ev("lego", "Brick Builders Club", "2026-12-01")]);
  assert.equal(a.words, "");
  assert.equal(a.q.audience && a.q.audience.ages.join(","), "7");
  // Look-alike: a real word next to filler stays.
  assert.equal(ask("anything with pottery", []).words, "pottery");
});

test("dates: the week after a holiday is seven days", () => {
  const w = ask("the week after christmas", []).q.when[0];
  assert.equal(w.from + "/" + w.to, "2026-12-26/2027-01-01");
  const b = ask("the week before christmas", []).q.when[0];
  assert.equal(b.from + "/" + b.to, "2026-12-18/2026-12-24");
});

test("accents fold: pokemon finds Pokémon and the other way", () => {
  const events = [ev("poke", "Pokémon Card League", "2026-12-02"), ev("pk2", "Pokemon Trading Day", "2026-12-04"), ev("cafe", "Cafe Night", "2026-12-03")];
  assert.equal(ask("pokemon cards", events).first, "poke");
  assert.ok(has(ask("Pokémon", events).main, "pk2"));
  assert.equal(ask("café", events).first, "cafe");
});

test("spelling variants of a holiday find each other", () => {
  const events = [ev("menorah", "Hanukkah Menorah Lighting", "2026-12-06", { location: "Riverton Village Green" }), ev("hannah", "Hannah's Book Club", "2026-12-07")];
  for (const text of ["hanukah", "chanukah", "hanukkah", "Chanukkah"]) assert.equal(ask(text, events).ids, "menorah", text);
  const t = [ev("theatre", "Youth Theatre Showcase", "2026-12-06")];
  assert.equal(ask("theater", t).first, "theatre");
});

// ---------------------------------------------------------- places
test("places: events at the place named come first; a team playing a town of that name follows or not at all", () => {
  const events = [
    ev("center1", "Winter Tracks", "2026-12-05", { location: "Maple Hollow Nature Center, 9 Ridge Road", source: "Maple Hollow Nature Center" }),
    ev("center2", "Owl Prowl", "2026-12-12", { location: "Maple Hollow Nature Center, 9 Ridge Road", source: "Maple Hollow Nature Center" }),
    game("g1", "Girls Varsity Basketball vs. Maple Hollow (home)", "2026-12-01", ["basketball", "girls", "varsity", "home"]),
  ];
  const a = ask("maple hollow", events);
  assert.ok(has(a.main, "center1") && has(a.main, "center2"), a.main);
  assert.equal(has(a.main, "g1"), false);
  // Asked as a game, the game is the answer.
  assert.ok(has(ask("riverton vs maple hollow", events).main, "g1"));
});

test("places: an opening-hours notice follows the events at a library", () => {
  const events = [
    ev("hours", "The Library will be closed", "2026-12-01", { all_day: true, time: "" }),
    ev("knit", "Knitting Circle", "2026-12-03"),
  ];
  const a = ask("riverton library events", events);
  assert.equal(a.first, "knit");
  assert.equal(has(a.main, "hours"), false);
  // Asked about opening hours, the notice is the answer.
  assert.equal(ask("is the library open tuesday", events).first, "hours");
});

// ------------------------------------------------------ who it is for
test("family friendly: events for families before a talk marked Everyone", () => {
  const events = [
    ev("talk", "River History Lecture", "2026-12-05", { time: "10:00", ages: ["Everyone"] }),
    ev("craft", "Snowflake Crafts for Families", "2026-12-05", { time: "11:00" }),
    ev("fam", "Family Movie Morning", "2026-12-05", { time: "10:30", ages: ["Families"] }),
  ];
  for (const text of ["family-friendly events", "stuff the whole family can do"]) {
    const a = ask(text, events);
    assert.notEqual(a.first, "talk", text);
    assert.ok(a.ids.indexOf("craft") < a.ids.indexOf("talk") || !has(a.ids, "talk"), text + ": " + a.ids);
  }
});

test("school names are places, not ages", () => {
  assert.equal(ask("riverton middle school", []).q.audience, null);
  assert.equal(ask("pine hollow high school play", []).q.audience, null);
  assert.equal(ask("middle school dance", []).q.audience.groups.join(","), "tweens");
});

// ------------------------------------------------------------- X but not Y
test("but not: concerts away from bars, pubs and breweries", () => {
  const events = [
    ev("brew", "Saturday Concert Series", "2026-12-05", { location: "Riverton Brewery, 3 Dock Road", tags: ["concerts"] }),
    ev("pub", "Fiddle Concert", "2026-12-04", { location: "The Rusty Pub", tags: ["concerts"] }),
    ev("choir", "Choir Concert", "2026-12-06", { location: "Riverton Arts Center", tags: ["concerts"] }),
    ev("barber", "Barbershop Quartet Concert", "2026-12-07", { location: "Lakeside Grange Hall" }),
  ];
  const a = ask("concerts but not at a bar", events);
  assert.equal(has(a.ids, "brew"), false);
  assert.equal(has(a.ids, "pub"), false);
  assert.ok(has(a.ids, "choir") && has(a.ids, "barber"), a.ids);
  // ("concerts" asks for the music topic; "but" is not a subject.)
  assert.equal(a.words, "", "but is not a subject");
  assert.equal(a.tags, "music");
});

test("but not: a list after except, and a phrase", () => {
  const events = [
    ev("karaoke", "Karaoke Night", "2026-12-01", { ages: ["Adults"] }),
    ev("bar", "Darts League", "2026-12-02", { ages: ["Adults"], location: "Mill Street Pub & Grill" }),
    ev("book", "Mystery Book Club", "2026-12-03", { ages: ["Adults"] }),
    ev("mic", "Open Mic for Young Writers", "2026-12-01", { time: "16:00", ages: ["Children"] }),
    ev("lego", "Brick Builders Club", "2026-12-02", { time: "15:30", ages: ["Children"] }),
  ];
  const a = ask("something for grown-ups except karaoke and pubs", events);
  assert.equal(has(a.ids, "karaoke"), false);
  assert.equal(has(a.ids, "bar"), false);
  assert.ok(has(a.ids, "book"), a.ids);
  const b = ask("for children but not open mic", events);
  assert.equal(has(b.ids, "mic"), false);
  assert.ok(has(b.ids, "lego"), b.ids);
  assert.equal(b.q.exclude.words.join(","), "open mic");
});

// ------------------------------------------------------------ not listed
test("not listed: diving lessons are not a swim meet; the town board is not the library board", () => {
  const events = [
    game("meet", "Boys Varsity Swimming and Diving vs. Lakeside (home)", "2026-12-08", ["swimming", "boys", "varsity", "home"]),
    ev("libboard", "Library Board of Trustees Meeting", "2026-12-09"),
    ev("fair", "Town Holiday Fair", "2026-12-12", { source: "Town of Riverton", location: "Town Hall" }),
  ];
  assert.equal(ask("diving lessons", events).ids, "");
  assert.equal(ask("town board meeting", events).ids, "");
  // Look-alikes: the meet asked as a meet; the town board's own meeting.
  assert.ok(has(ask("swim meet", events).ids, "meet"));
  const board = [...events, ev("tboard", "Town Board Work Session", "2026-12-14", { source: "Town of Riverton", location: "Town Hall" })];
  assert.equal(ask("town board meeting", board).ids, "tboard");
});

test("sports alone: the school's games before a video-game club with sports in its name", () => {
  const events = [
    ev("esports", "Maple Hollow Sports Gaming Club", "2026-12-07", { time: "15:30", tags: ["games"] }),
    game("hoops", "Girls Varsity Basketball vs. Lakeside (home)", "2026-12-08", ["basketball", "girls", "varsity", "home"]),
  ];
  const a = ask("any sports the week of december 7", events);
  assert.equal(a.first, "hoops");
});

test("school on a weekend day: nothing", () => {
  const events = [
    ev("open", "School Holiday Concert", "2027-01-11", { category: "schools", source: "Riverton School District", location: "Riverton Middle School" }),
  ];
  assert.equal(ask("school saturday jan 9", events).ids, "");
});

// ------------------------------------------------ site tags, page, no tags
const SITE_TAGS = { add: { pickleball: ["pickleball", "paddle ball"] } };
const PICKLE = [ev("pb", "Open Play Wednesdays", "2026-12-02", { tags: ["pickleball"] }), ev("lego", "Brick Builders Club", "2026-12-02")];

test("site tags: the site's own tag words reach the search settings, on the server and the page", () => {
  const warn = [];
  const plain = loadSite({ base_url: "https://riverton.example", timezone: NY }, { warn: (x) => warn.push(x) });
  assert.equal("tags" in plain.search, false, "no own words: nothing sent");
  const own = loadSite({ base_url: "https://riverton.example", timezone: NY, tags: SITE_TAGS }, { warn: (x) => warn.push(x) });
  assert.equal(JSON.stringify(own.search.tags), JSON.stringify(own.tags));
  assert.equal(JSON.stringify(publicSite(own).search.tags), JSON.stringify(own.tags));
  assert.equal(warn.length, 0);
  const a = ask("pickleball", PICKLE, own.search);
  assert.equal(a.tags, "pickleball");
  assert.equal(a.main, "pb");
  // Without the site's words the word is a plain word (the event's tag still
  // has it, as written).
  assert.equal(ask("pickleball", PICKLE).tags, "");
  // Set by hand in the search section: said and ignored.
  loadSite({ base_url: "https://riverton.example", timezone: NY, search: { tags: SITE_TAGS } }, { warn: (x) => warn.push(x) });
  assert.match(warn.join("\n"), /search\.tags is set by the server/);
});

// The page's scripts under /calendar/assets/, in the order index.html has
// them (calendar.js draws the page and needs a document: left out).
function pageScripts() {
  const html = fs.readFileSync(path.join(WEB, "index.html"), "utf8");
  return [...html.matchAll(/<script src="\/calendar\/assets\/([^"]+)"[^>]*><\/script>/g)].map((m) => m[1]).filter((f) => f !== "calendar.js");
}
function browser(files) {
  const ctx = vm.createContext({});
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(WEB, f), "utf8"), ctx, { filename: f });
  return ctx;
}

test("page: index.html loads tagwords.js before search.js; the page reads tags as the server does", () => {
  const files = pageScripts();
  assert.ok(files.indexOf("tagwords.js") >= 0 && files.indexOf("tagwords.js") < files.indexOf("search.js"), files.join(" "));
  const ctx = browser(files);
  assert.equal(typeof ctx.CalendarTags, "object");
  const own = loadSite({ base_url: "https://riverton.example", timezone: NY, tags: SITE_TAGS }, { warn: () => {} });
  const settings = JSON.parse(JSON.stringify(publicSite(own).search));
  for (const [text, events, set] of [
    ["storytime", talks, {}],
    ["virtual talks", talks, {}],
    ["drop in", talks, {}],
    ["pickleball", PICKLE, settings],
  ]) {
    const page = ask(text, events, set, ctx.CalendarSearch);
    const server = ask(text, events, set);
    assert.equal(page.tags, server.tags, text);
    assert.equal(page.q.label, server.q.label, text);
    assert.equal(page.ids, server.ids, text);
  }
  assert.equal(ask("pickleball", PICKLE, settings, ctx.CalendarSearch).tags, "pickleball");
});

test("without tagwords.js the search still works as before", () => {
  const ctx = browser(["search.js"]);
  assert.equal(ctx.CalendarTags, undefined);
  const T = ctx.CalendarSearch;
  const a = ask("virtual talks", talks, {}, T);
  assert.equal(a.q.setting, "online");
  assert.equal(a.tags, "");
  assert.ok(has(a.ids, "online") && has(a.ids, "virtual"), a.ids);
  const events = [ev("story", "Storytime with Ms. Lee", "2026-12-03", { time: "10:00" }), ev("chess", "Chess Corner (Drop-In)", "2026-12-02")];
  const b = ask("storytime", events, {}, T);
  assert.equal(b.words, "storytime");
  assert.equal(b.first, "story");
  assert.equal(ask("drop in", events, {}, T).q.registration, "drop-in");
  assert.equal(ask("walk in forest", events, {}, T).q.registration, null);
});

test("tags: a tag the server read from the description follows one the source states or the title gives, when the title names another kind of event", () => {
  const events = [
    ev("read", "Winter Party", "2026-12-01", { tags: ["dance"], tags_from_description: ["dance"], description: "Music and dancing in the hall." }),
    ev("source", "Ballroom Basics", "2026-12-02", { tags: ["dance"] }),
    ev("title", "Holiday Dance Party", "2026-12-03"),
  ];
  const a = ask("dance", events);
  assert.ok(has(a.main, "source") && has(a.main, "title"), a.main);
  assert.equal(has(a.main, "read"), false);
  assert.ok(has(a.lower, "read"), a.lower);
});

test("tags: several facets with no subject: an answer has them all, or there is none", () => {
  const events = [
    ev("park", "Snowshoe Walk", "2026-12-05", { setting: "outdoors", location: "Pine Hollow Preserve" }),
    ev("fair", "Craft Fair", "2026-12-05", { setting: "indoors", cost: "Free" }),
  ];
  // (Nothing has them all; the safety net shows the answer without the
  // price, all in the lower tier, and says what was left out.)
  const a = ask("outdoors and free on saturday", events);
  assert.equal(a.main, "");
  assert.equal(a.lower, "park");
  assert.equal(a.r.note, "None of these says it is free.");
  assert.equal(a.r.left_out_condition, "price");
  assert.equal(a.r.relaxed, null);
  // Look-alike: one subject with the price: the events with no price listed
  // still follow, said so.
  const b = ask("free snowshoe walk", events);
  assert.equal(b.ids, "park");
  assert.match(String(b.r.relaxed), /No price is listed/);
});

test("tags: a tag the server read from the title is carried as strongly as one the source states", () => {
  // The server lists every topic it read from the event's own words in
  // tags_from_description, the title's too.
  const events = [
    ev("jazz", "Jazz Night", "2026-12-01", { tags: ["music"], tags_from_description: ["music"] }),
    ev("social", "Winter Party", "2026-12-02", { tags: ["music"], tags_from_description: ["music"], description: "A jazz trio plays." }),
  ];
  const a = ask("music", events);
  assert.equal(a.main, "jazz");
  assert.equal(a.lower, "social");
});

test("main list: a word is enough in the description when no event that has it strongly answers the rest", () => {
  const events = [
    ev("woods", "Winter Hilltop Walk", "2026-12-02", { description: "An easy forest walk with a ranger." }),
    ev("mall", "Indoor Walking Club", "2026-12-01", { location: "Lakeside Mall" }),
    ev("show", "Forest Photo Show", "2026-12-03", { location: "Maple Hollow Forest Center" }),
  ];
  const a = ask("walk in the forest", events);
  assert.equal(a.main, "woods");
  assert.ok(has(a.lower, "mall") && has(a.lower, "show"), a.lower);
  // Look-alike: one event has both strongly: the description alone follows.
  const b = ask("walk in the forest", [...events, ev("guided", "Guided Forest Walk", "2026-12-04")]);
  assert.equal(b.main, "guided");
  assert.ok(has(b.lower, "woods"), b.lower);
});

// ------------------------------------- places and audience of the vocabulary

test("places: \"not at a bar\" leaves out the kind of place too, by the vocabulary", () => {
  const events = [
    ev("brew", "Jazz Night", "2026-12-02", { tags: ["music"], location: "Riverton Brewing Company, 5 Main St" }),
    ev("garden", "Polka Afternoon", "2026-12-05", { tags: ["music"], location: "Maple Hollow Beer Garden" }),
    ev("lib", "Winter Choral Concert", "2026-12-03", { tags: ["music"] }),
    // Look-alike: "bar" inside another word is not a bar.
    ev("barber", "Barbershop Quartet", "2026-12-04", { tags: ["music"] }),
  ];
  for (const text of ["music but not in a pub", "music not at a brewery"]) {
    const a = ask(text, events);
    assert.equal(a.ids, "lib barber", text);
    assert.deepEqual(a.q.exclude.places, ["bar"]);
  }
  // The server's place_tags are used as they are.
  const b = ask("music but not in a pub", [...events, ev("pub", "Fiddle Night", "2026-12-06", { tags: ["music"], location: "The Old Mill", place_tags: ["bar"] })]);
  assert.equal(has(b.ids, "pub"), false);
  // Asking for music finds them all; "not bars" alone still leaves out the word.
  assert.equal(ask("music", events).ids.split(" ").length, 4);
  // Without tagwords.js only the words count: the brewing company stays.
  const T = browser(["search.js"]).CalendarSearch;
  assert.ok(has(ask("music but not in a pub", events, {}, T).ids, "brew"));
});

test("audience: the vocabulary's audience tags of an event count like its description", () => {
  const events = [
    ev("rangers", "Little Rangers", "2026-12-02", { tags: ["nature"], description: "For children ages 3 to 5 and their caregivers.", location: "Pine Hollow Preserve" }),
    ev("photo", "Nature Photo Show", "2026-12-03", { tags: ["nature"], location: "Maple Hollow Nature Center" }),
    ev("server", "Owl Prowl", "2026-12-04", { tags: ["nature"], audience_tags: ["kids"], place_tags: ["park"] }),
  ];
  const a = ask("nature programs for kids", events);
  assert.equal(a.tags, "nature");
  const why = (id) => a.r.results.find((x) => x.id === id).why.join(" / ");
  assert.match(why("rangers"), /may suit kids/);
  assert.match(why("server"), /may suit kids/);
  assert.match(why("photo"), /ages not stated/);
  // (All three follow: none states its ages. Read from words, who it is
  // for counts as little as the search's own reading of a description.)
  assert.equal(a.main, "");
  // Look-alike: stated ages decide before any words ("Ages 13-18").
  // (Then nothing is for kids; the safety net shows it lower, said so.)
  const b = ask("nature programs for kids", [ev("teen", "Teen Trail Crew", "2026-12-02", { tags: ["nature"], ages: ["Ages 13-18"], age_min: 13, age_max: 18, description: "Kids love it." })]);
  assert.equal(b.main, "");
  assert.equal(b.lower, "teen");
  assert.equal(b.r.note, "None of these says it is for kids.");
  // "No kids" leaves them out.
  assert.equal(has(ask("nature not for kids", events).ids, "rangers"), false);
});

test("tags: a filler or generic word at the end of the vocabulary's phrase stays a word", () => {
  assert.equal(ask("volunteer opportunities", []).q.label.split(" · ")[0], "volunteer");
  const a = ask("fitness class", []);
  assert.equal(a.tags, "fitness");
  assert.equal(a.words, "class");
  // (Also "nature programs": the nature tag, and "programs" a word.)
  assert.equal(ask("nature programs", []).words, "programs");
  // Look-alike: the tag's own name with a generic word is the tag ("story time").
  assert.equal(ask("story time", []).tags, "storytime");
});

test("synonyms: a jam session or an open mic is live music, not a concert", () => {
  const events = [ev("jam", "Riverton Fiddle Jam Session", "2026-12-03"), ev("mic", "Open Mic at the Mill", "2026-12-04"), ev("band", "Lakeside Brass Band Concert", "2026-12-05")];
  assert.equal(ask("live music", events).ids.split(" ").sort().join(" "), "band jam mic");
  assert.equal(ask("concert", events).ids, "band");
  assert.equal(ask("open mic", events).ids, "mic");
});

test("synonyms: leaving out a language leaves out its own name for itself; asking for it does not find it", () => {
  const events = [
    ev("cine", "Soirée Cinéma en Français", "2026-12-01", { tags: ["film"] }),
    ev("matinee", "Riverton Film Matinee", "2026-12-02", { tags: ["film"] }),
    ev("lesson", "Beginner French Circle", "2026-12-03"),
  ];
  assert.equal(ask("films not in french", events).ids, "matinee");
  assert.equal(ask("learn french", events).ids, "lesson");
});

test("words: \"see\" says nothing about the event", () => {
  const events = [ev("santa", "Visit with Santa", "2026-12-05", { description: "Come see the big man." }), ev("tree", "Tree Lighting", "2026-12-05", { description: "Come see the lights." })];
  const a = ask("where can i see santa", events);
  assert.equal(a.main, "santa");
  assert.equal(a.lower, "");
});

test("sign-up: \"what I have to sign up for ahead of time\" asks for sign-up; \"do I need to\" does not", () => {
  const events = [
    ev("pottery", "Pottery Wheel Class", "2026-12-02", { registration: "required" }),
    ev("chess", "Chess Club", "2026-12-03", { registration: "drop-in" }),
  ];
  for (const text of ["what i have to sign up for ahead of time", "things you have to register for", "sign up ahead of time"]) {
    const a = ask(text, events);
    assert.equal(a.q.registration, "required", text);
    assert.equal(a.ids, "pottery", text);
  }
  // Look-alike: a question about whether one must sign up asks about the
  // thing.
  const b = ask("do i need to sign up for chess", events);
  assert.equal(b.q.registration, null);
  assert.equal(b.ids, "chess");
});

// ------------------------------------------------ fixes after the review
test("names: a word read as a facet or price never swallows an event whose title has the phrase", () => {
  const events = [
    ev("freeplay", "Free Play", "2026-12-03", { time: "10:00", cost: "$5" }),
    ev("group", "Play Group", "2026-12-02", { time: "10:00", cost: "Free" }),
    ev("vr", "Virtual Reality Lab", "2026-12-04", { time: "16:00", setting: "in-person" }),
    ev("hour", "Story Hour (Virtual)", "2026-12-04", { time: "11:00", setting: "online" }),
    ev("club", "Riverton Book Club", "2026-12-05", { time: "19:00", setting: "in-person" }),
  ];
  // "free" is a price; the event called Free Play costs $5 and is still the answer, first.
  const a = ask("free play", events);
  assert.equal(a.main, "freeplay");
  assert.equal(a.lower, "group");
  assert.equal(a.q.title_phrases.map((x) => x.words.join(" ") + (x.whole ? "!" : "")).join(","), "free play!");
  // "virtual" is the online facet; the in-person lab with that name is the answer.
  assert.equal(ask("virtual reality", events).first, "vr");
  // Any order, small words between: the phrase is the words beside the facet word.
  assert.equal(ask("play for free", events).first, "freeplay");
  // Look-alike: no title has the words: the facet holds.
  // (The safety net then shows the in-person club, lower, said so.)
  const b = ask("virtual book club", events);
  assert.equal(b.main, "", b.ids);
  assert.equal(b.lower, "club");
  assert.equal(b.r.note, "None of these says it is online.");
  assert.equal(b.q.setting, "online");
  // A phrase that is part of a longer question: the named event joins the
  // full answers, first; the others stay.
  const c = ask("free play group", [...events, ev("gym", "Free Play Group Gym", "2026-12-06", { cost: "$3" })]);
  assert.equal(c.first, "gym");
  // A group read in the phrase: the title must name that group too. A
  // school's senior class is not older adults.
  const seniors = [
    ev("car", "Senior Class Car Wash Fundraiser", "2026-12-05", { time: "10:00", category: "schools", source: "Riverton High School" }),
    ev("phone", "Smartphone Class for Seniors", "2026-12-06", { time: "10:00" }),
  ];
  const d = ask("classes for seniors", seniors);
  assert.equal(d.q.title_phrases.map((x) => (x.groups || []).join()).join(), "older");
  assert.equal(d.main, "phone");
  assert.equal(d.lower, "car");
});

test("quotes: words in quotes are read as written: no facet, tag, price, filler, date or time", () => {
  const events = [ev("freeplay", "Free Play", "2026-12-03", { cost: "$5" }), ev("vr", "Virtual Reality Lab", "2026-12-04", { setting: "in-person" })];
  const a = ask('"free play"', events);
  assert.equal(a.q.price, null);
  assert.equal(a.words, "free play");
  assert.equal(a.main, "freeplay");
  const b = ask("“virtual reality”", events);
  assert.equal(b.q.setting, null);
  assert.equal(b.main, "vr");
  assert.equal(ask('"after 8"', []).q.times, null);
  assert.equal(ask('"something"', []).words, "something");
  assert.equal(ask('"music"', []).tags, "");
  // Look-alike: the same words without quotes are read.
  assert.deepEqual(ask("after 8", []).q.times.map((t) => t.from), ["20:00"]);
});

test("sports: only a question about sports as such is about the school's games", () => {
  const events = [
    ev("vgn", "Lakeside Sports Video Game Night", "2026-12-07", { time: "15:30", tags: ["games"] }),
    ev("pub", "Sports Trivia at the Mill", "2026-12-08", { time: "19:00", location: "The Old Mill Tavern" }),
    game("hoops", "Girls Varsity Basketball vs. Lakeside (home)", "2026-12-08", ["basketball", "girls", "varsity", "home"]),
  ];
  for (const text of ["sports", "sports the week of dec 7", "school sports", "any sports tonight"]) assert.ok(ask(text, events, {}, S, "2026-12-07T15:00:00Z").q.sports, text);
  assert.equal(ask("sports the week of dec 7", events, {}, S, "2026-12-03T15:00:00Z").first, "hoops");
  // Beside another word: a name or a phrase, not the school's games.
  const a = ask("sports video game night", events);
  assert.equal(a.q.sports, null);
  assert.equal(a.first, "vgn");
  assert.equal(has(a.main, "hoops"), false);
  const b = ask("sports trivia", events);
  assert.equal(b.q.sports, null);
  assert.equal(b.first, "pub");
  assert.equal(ask("sports bar", events).q.sports, null);
});

test("slips: a word one slip from a filler or generic word is that word, before anything else", () => {
  const events = [
    ev("lego", "Brick Builders", "2026-12-05", { time: "10:00", ages: ["Kids"] }),
    ev("late", "Late Skate", "2026-11-30", { time: "20:00" }),
  ];
  const a = ask("happenning tonight", events);
  assert.equal(a.q.corrections.map((x) => x.from + ">" + x.to).join(), "happenning>happening");
  assert.equal(a.words, "");
  assert.equal(a.main, "late");
  const b = ask("kids activites saturday", events);
  assert.equal(b.q.corrections.map((x) => x.to).join(), "activities");
  assert.equal(b.main, "lego");
  assert.equal(ask("activitys", []).q.corrections.map((x) => x.to).join(), "activity");
  assert.equal(ask("somethign", []).q.corrections.map((x) => x.to).join(), "something");
  // Look-alikes: a word that is already one ("shows", "classes"), and a word
  // the events use as typed, are left alone.
  assert.equal(ask("shows", []).q.corrections.length, 0);
  assert.equal(ask("classes", []).q.corrections.length, 0);
  assert.equal(ask("thingz", [ev("swap", "Thingz Swap", "2026-12-05")]).q.corrections.length, 0);
  // A letter added at the end makes another word, unless it is an s.
  assert.equal(ask("films shown on sunday evening", []).q.corrections.length, 0);
});

test("hours: a number is a time only when the words around it say so", () => {
  const t = (text) => (ask(text, []).q.times || []).map((x) => x.from + "-" + x.to).join(",");
  assert.equal(t("from 2 to 4"), "14:00-16:00");
  assert.equal(t("from 7 to 9"), "19:00-21:00");
  assert.equal(t("from 11 to 2 pm"), "11:00-14:00");
  assert.equal(t("between 10 and 12"), "10:00-12:00");
  assert.equal(t("after 8"), "20:00-24:00");
  assert.equal(t("after 9"), "21:00-24:00");
  assert.equal(t("after 5"), "17:00-24:00");
  assert.equal(t("before 10"), "00:00-10:00");
  // Ages after a word for a group; addresses and counts before another word.
  const kids = ask("kids from 3 to 5", []).q;
  assert.equal(kids.times, null);
  assert.deepEqual([kids.audience.range.min, kids.audience.range.max], [3, 5]);
  assert.equal(t("children between 2 and 4"), "");
  assert.equal(t("events at 12 main st"), "");
  assert.equal(t("at 3 elm st"), "");
  assert.equal(t("after 5 years"), "");
  // Look-alike: a date or time word after the hour keeps it a time.
  assert.equal(t("after 8 on friday"), "20:00-24:00");
});

test("tag alone: an event that carries the tag is a full answer however it was read", () => {
  const events = [
    ev("class", "Dance Class: Salsa", "2026-12-03", { time: "19:00", tags: ["dance"] }),
    ev("nut", "The Nutcracker", "2026-12-12", { time: "14:00", tags_from_description: ["dance"], description: "The Riverton Ballet's holiday performance." }),
    // Look-alike: the title names a kind of event one goes to; the tag was
    // read from its description only.
    ev("party", "Holiday Party", "2026-12-18", { time: "19:00", tags_from_description: ["dance"], description: "Food, a raffle and dancing." }),
  ];
  const a = ask("dance", events);
  assert.equal(a.main, "class nut");
  assert.equal(a.lower, "party");
  // Free text of several words keeps the strong-only rule.
  assert.equal(has(ask("dance class", events).main, "nut"), false);
});

test("only possible matches: the answer says so", () => {
  const events = [ev("walk", "Winter Woods Walk", "2026-12-02", { description: "An easy walk with a naturalist." })];
  // No ages stated: it may suit teens, a possible match only.
  const r = ask("woods walk for teens", events).r;
  assert.equal(r.results.length, 1);
  assert.equal(r.lower_only, true);
  assert.match(r.note, /possible matches/);
  // Look-alike: with a full answer, nothing is said.
  const full = ask("woods walk", events).r;
  assert.equal("lower_only" in full, false);
  assert.equal(full.note, null);
});

test("time of day: an event across days or with opening hours is on while it is open", () => {
  const events = [
    ev("fair", "Riverton Craft Fair", "2026-12-11", { time: "10:00", end_time: "16:00", end_date: "2026-12-13" }),
    ev("market", "Holiday Market", "2026-12-12", { time: "09:00", end_time: "14:00" }),
    // Look-alike: a long class is one sitting: on when it starts.
    ev("class", "Pottery Intensive", "2026-12-12", { time: "09:00", end_time: "14:00" }),
  ];
  assert.equal(ask("craft fair saturday morning", events, {}, S, "2026-12-07T15:00:00Z").main, "fair");
  assert.equal(ask("craft fair sunday afternoon", events, {}, S, "2026-12-07T15:00:00Z").main, "fair");
  const eve = ask("craft fair saturday evening", events, {}, S, "2026-12-07T15:00:00Z");
  assert.equal(eve.main, "");
  const aft = ask("saturday afternoon", events, {}, S, "2026-12-07T15:00:00Z");
  assert.ok(has(aft.main, "fair") && has(aft.main, "market"), aft.main);
  assert.equal(has(aft.main, "class"), false);
  // Look-alike: a camp across days that needs a sign-up is attended from its
  // start, not dropped into.
  const camp = ev("camp", "Winter Camp", "2026-12-28", { time: "09:00", end_date: "2026-12-30", registration: "required" });
  const kids = ask("monday afternoon", [camp], {}, S, "2026-12-27T15:00:00Z");
  assert.equal(kids.main, "");
  assert.equal(ask("monday morning", [camp], {}, S, "2026-12-27T15:00:00Z").main, "camp");
});

test("leaving out: a name of several words is left out whole and none of it is asked for", () => {
  const events = [
    ev("growler", "Thursday Trivia", "2026-12-02", { time: "19:00", location: "The Blue Heron Lodge, 5 River Rd" }),
    ev("pub", "Trivia at the Tavern", "2026-12-03", { time: "20:00", location: "Riverton Tavern" }),
    ev("garden", "Blue Ribbon Trivia", "2026-12-04", { time: "18:00" }),
  ];
  const a = ask("trivia but not blue heron lodge", events);
  assert.deepEqual(a.q.exclude.words, ["blue heron lodge"]);
  assert.equal(a.words, "trivia");
  assert.equal(a.main.split(" ").sort().join(" "), "garden pub");
  // It ends at a date word; a list leaves out each.
  assert.deepEqual(ask("trivia not blue heron lodge saturday", events).q.exclude.words, ["blue heron lodge"]);
  assert.deepEqual(ask("no sports or board games", []).q.exclude.words, ["sports", "board games"]);
});

test("walk in: a walk when a place or a thing to walk in follows; drop-in otherwise", () => {
  const events = [
    ev("walk", "Morning Walk", "2026-12-02", { time: "08:00", location: "Lakeside Park, Lakeside" }),
    ev("clinic", "Vaccine Clinic (Walk-In)", "2026-12-03", { time: "09:00", registration: "drop-in" }),
  ];
  for (const text of ["walk in lakeside", "walk in the park", "walk in forest", "walk in the woods"]) assert.equal(ask(text, events).q.registration, null, text);
  assert.equal(ask("walk in lakeside", events).first, "walk");
  // Look-alikes: a way in.
  for (const text of ["walk in", "walk-in hours", "walk in hours"]) assert.equal(ask(text, events).q.registration, "drop-in", text);
});

test("accents: a word written two ways: as asked first, the other spelling after", () => {
  const events = [ev("tasting", "Rosé Tasting", "2026-12-04", { time: "18:00" }), ev("prune", "Rose Pruning Workshop", "2026-12-05", { time: "10:00" })];
  assert.equal(ask("rose", events).main, "prune tasting");
  assert.equal(ask("rosé", events).main, "tasting prune");
  // Look-alike: one spelling only among the events: either finds it.
  assert.equal(ask("rose", [events[0]]).main, "tasting");
  assert.equal(ask("cafe", [ev("cafe", "Science Café", "2026-12-04")]).main, "cafe");
});

test("spellings and sign-up: \"theatre\" names the theater tag; bare \"sign up\" asks for sign-up", () => {
  assert.equal(ask("theatre", []).tags, "theater");
  assert.equal(ask("theatres", []).tags, "theater");
  for (const text of ["sign up", "signup", "sign ups", "yoga sign up"]) assert.equal(ask(text, []).q.registration, "required", text);
  assert.equal(ask("sign up not needed", []).q.registration, "drop-in");
  assert.equal(ask("registration is not required", []).q.registration, "drop-in");
  assert.equal(ask("do i need to sign up for chess", []).q.registration, null);
});

test("together: a language and its own name for itself are left out together, not found for each other", () => {
  const events = [
    ev("cine", "Ciné-Club en Français", "2026-12-01", { tags: ["film"] }),
    ev("films", "Riverton Film Society", "2026-12-02", { tags: ["film"] }),
    ev("lesson", "French for Travelers", "2026-12-03"),
  ];
  assert.equal(ask("movies not in french", events).ids, "films");
  assert.equal(ask("learn french", events).ids, "lesson");
  assert.equal(has(ask("francais", events).ids, "lesson"), false);
});

test("narrower: a site adds its own narrower words with the setting", () => {
  const { checkSearch } = require("../server/calendar/site.js");
  const checked = checkSearch({ narrower: { puppetry: ["marionettes"] } });
  assert.equal(checked.problems.length, 0);
  const events = [ev("mar", "Marionettes on Main", "2026-12-05"), ev("pup", "Puppetry Workshop", "2026-12-06")];
  assert.equal(ask("puppetry", events).ids, "pup");
  assert.equal(ask("puppetry", events, checked.value).ids, "pup mar");
  // One way: the narrower word does not find the broader one.
  assert.equal(ask("marionettes", events, checked.value).ids, "mar");
  assert.equal(checkSearch({ narrower: { x: "y" } }).problems.length, 1);
  // Not one of the defaults: a reading without it is unchanged.
  assert.equal("narrower" in ask("puppetry", []).q.settings, false);
});

test("this year: a date, not a word", () => {
  const a = ask("concerts this year", []);
  assert.equal(a.tags, "music");
  assert.equal(a.words, "");
  assert.equal(a.q.when[0].to, "2026-12-31");
  assert.equal(ask("next year", []).q.when[0].from, "2027-01-01");
  // "could use" says nothing.
  assert.equal(ask("i could use a book club", []).words, "book club");
});

// ------------------------------------------------ pass 3: general rules
// Each rule with invented events (Riverton and its neighbours).
const gameAt = (id, title, date, time = "17:00") => ({ ...game(id, title, date, ["basketball"]), time });

test("conditions hold in every tier: a time of day or a clock time leaves out what fails it", () => {
  const events = [
    ev("talk", "Evening Talk", "2026-12-01", { time: "20:00" }),
    ev("count", "Riverside Heron Count", "2026-12-02", { time: "08:00" }),
    ev("brunch", "Pancake Brunch", "2026-12-02", { time: "10:00" }),
    ev("late", "Jazz Late Set", "2026-12-03", { time: "21:30" }),
  ];
  // Nothing after 9:15 pm but the late set; the 8 pm talk is not a possible match.
  assert.equal(ask("anything going on after 9:15 pm", events).ids, "late");
  assert.equal(ask("anything going on after 9:15 pm", events.slice(0, 3)).ids, "");
  // A time of day and a clock bound together: both hold.
  const early = ask("early morning before 8:30am", events);
  assert.equal(early.ids, "count");
  assert.equal(early.q.times.length, 1);
  assert.equal(early.q.times[0].to, "08:30");
  // "At 7 pm": events that start then, not the half hour before.
  const at = [ev("half", "Choir Rehearsal", "2026-12-04", { time: "18:30" }), ev("seven", "Comedy Hour", "2026-12-04", { time: "19:00" })];
  assert.equal(ask("anything at 7 pm", at).ids, "seven");
  assert.equal(ask("around 7 pm", at).ids.split(" ").sort().join(" "), "half seven");
  // "In the daytime": before evening.
  assert.equal(ask("in the daytime", events).ids.split(" ").sort().join(" "), "brunch count");
});

test("other days are offered; a weekday alone with nothing then lists the same weekday after it, lower", () => {
  const events = [ev("b", "Grange Hall Pottery Social", "2026-12-12", { time: "20:00", location: "Riverton Grange Hall" })];
  const a = ask("pottery tuesday night", events);
  // (Pass 6: only the same weekday is listed; a Saturday is not.)
  assert.equal(a.ids, "", "no answer from another weekday, in either tier");
  assert.equal(a.r.note, "Nothing matches “pottery” on Tue Dec 1 at night.");
  assert.equal(a.q.alternative.label, "pottery night on other days (1), next Sat Dec 12");
  assert.equal(a.q.alternative.text, "pottery night");
  assert.equal(a.q.alternative.other_days, true);
  // The same weekday in the weeks after, first.
  const pil = [ev("p", "Chair Pilates", "2026-12-09", { time: "10:00" })];
  const b = ask("pilates on wednesday", pil);
  assert.equal(b.main, "");
  assert.equal(b.lower, "p");
  assert.equal(b.q.alternative.label, "pilates on other Wednesdays (1), next Wed Dec 9");
  // Only a date (a holiday) with nothing then: nothing, said so; nothing offered.
  const v = ask("mlk day", events);
  assert.equal(v.ids, "");
  assert.equal(v.r.note, "Nothing is listed on Mon Jan 18.");
  assert.equal(v.q.alternative, null);
  // Only people asked: no full answer that day is nothing that day.
  const teens = [ev("tag", "Laser Tag Night", "2026-12-10", { time: "18:00", ages: ["Teens"] }), ev("slam", "Story Slam", "2026-12-03", { time: "19:00" })];
  const c = ask("teens thursday night", teens);
  assert.equal(c.main, "");
  assert.equal(c.lower, "tag");
  assert.equal(c.r.note, "Nothing this Thursday. Next: Thu Dec 10.");
  assert.equal(c.q.alternative.label, "teens night on other Thursdays (1), next Thu Dec 10");
});

test("school games on a day: that day's games, never a later one first", () => {
  const events = [
    gameAt("sat", "Riverton Boys Varsity Basketball vs. Lakeside High School", "2026-12-05", "10:00"),
    gameAt("later", "Riverton Girls Varsity Basketball vs. Maple Hollow High School", "2026-12-19", "10:00"),
    gameAt("eve", "Riverton Boys JV Basketball vs. Pine Hollow High School", "2026-12-05", "18:00"),
  ];
  const a = ask("riverton hs sports saturday morning", events);
  assert.equal(a.ids, "sat");
  // A day with no game: the note names the next after it; no game is
  // listed, and the other days are offered.
  const b = ask("is there a game sunday", events);
  // (Pass 6: no game on a later Sunday, so none is listed.)
  assert.equal(b.ids, "");
  assert.equal(b.r.note, "No games are listed for Sun Dec 6. The next is Sat Dec 19.");
  assert.equal(b.q.alternative.label, "is there a game on other days (3), next Sat Dec 5");
  const c = ask("basketball games sunday", events);
  assert.equal(c.ids, "");
  assert.equal(c.r.note, "Nothing matches “basketball” on Sun Dec 6.");
  assert.equal(c.q.alternative.text, "basketball games");
});

test("misspelt date words are read as the date: saterday, wendsday, febuary, tommorow", () => {
  assert.equal(ask("saterday afternoon", []).q.when[0].from, "2026-12-05");
  assert.equal(ask("wendsday", []).q.when[0].from, "2026-12-02");
  assert.equal(ask("tommorow", []).q.when[0].from, "2026-12-01");
  assert.equal(ask("febuary", []).q.when[0].from, "2027-02-01");
  assert.equal(ask("pottery nite", []).words, "pottery night");
  // A weekday's plural is not a slip of the weekday.
  assert.equal(ask("pilates wednesdays", []).q.weekdays.join(","), "3");
});

test("the week of a date: the site's week (Monday to Sunday) that holds it", () => {
  const a = ask("the week of december 14", []);
  assert.equal(a.q.when[0].from, "2026-12-14");
  assert.equal(a.q.when[0].to, "2026-12-20");
  assert.equal(a.words, "");
  assert.equal(ask("week of dec 16", []).q.when[0].from, "2026-12-14");
});

test("framing words are filler: what time is, when is, where is, how much is, is there a, do they have", () => {
  for (const [text, words] of [
    ["when is pottery", "pottery"],
    ["where is the plant sale", "plant sale"],
    ["how much is the winter recital", "winter recital"],
    ["is there a stamp club", "stamp club"],
    ["do they have checkers", "checkers"],
    ["does the library have checkers", "library checkers"],
  ])
    assert.equal(ask(text, []).words, words, text);
  const g = ask("what time is the boys jv game on friday dec 11", [{ ...gameAt("g", "Riverton Boys JV Basketball vs. Lakeside High School", "2026-12-11"), tags: ["basketball", "boys", "jv", "school sports"] }]);
  assert.equal(g.words, "");
  assert.equal(g.ids, "g");
});

test("negation without an apostrophe and in other words", () => {
  for (const text of ["girls games that arent hockey", "girls games that isnt hockey", "girls games but not hockey", "girls games other than hockey", "girls games besides hockey", "girls games except hockey"])
    assert.deepEqual(ask(text, []).q.exclude.words, ["hockey"], text);
  assert.deepEqual(ask("music thats not polka", []).q.exclude.words, ["polka"]);
  assert.equal(ask("workshops that dont need sign up", []).q.registration, "drop-in");
});

test("both readings: a town the games are against, beside a word for games, reads both ways", () => {
  const school = gameAt("bb", "Riverton Boys Varsity Basketball vs. Lakeside High School", "2026-12-08");
  const night = ev("gn", "Board Game Night", "2026-12-03", { time: "19:00", tags: ["games"], location: "Lakeside Tavern, 4 Shore Rd, Lakeside", locality: "nearby" });
  const other = ev("cn", "Card Night", "2026-12-04", { time: "19:00", tags: ["games"], location: "Pine Hollow Hall, Pine Hollow", locality: "nearby" });
  // Both readings hold answers: both in the main list, each with its reason; the label says both.
  const both = ask("lakeside games", [school, night, other]);
  assert.equal(both.main.split(" ").sort().join(" "), "bb gn");
  assert.equal(both.q.chips[0].label, "“lakeside games” or school games");
  assert.match(both.q.label, /or school games/);
  assert.match(both.r.results.find((x) => x.id === "bb").why.join("; "), /school sports/);
  assert.match(both.r.results.find((x) => x.id === "gn").why.join("; "), /lakeside/);
  // The school's games only: they are the answer.
  const games = ask("lakeside games", [school, other]);
  assert.equal(games.main, "bb");
  assert.doesNotMatch(games.q.label, / or /);
  // The game nights only (no game against Lakeside): they are.
  const nights = ask("lakeside games", [gameAt("x", "Riverton Boys Varsity Basketball vs. Maple Hollow High School", "2026-12-08"), night]);
  assert.equal(nights.main, "gn");
  assert.doesNotMatch(nights.q.label, /school games/);
});

test("several parts: the event that has every part is the first answer", () => {
  const events = [
    ev("all", "Open Table: Board Games", "2026-12-04", { tags: ["games"], ages: ["Adults"], cost: "Free", registration: "drop-in" }),
    ev("reg", "Strategy Board Games Evening", "2026-12-02", { tags: ["games"], ages: ["Adults"], cost: "Free", registration: "required" }),
    ev("kids", "Board Games Club for Kids", "2026-12-01", { tags: ["games"], ages: ["Kids"], cost: "Free", registration: "drop-in" }),
    ev("paid", "Board Games at the Riverton Tavern", "2026-12-03", { tags: ["games"], ages: ["Adults"], cost: "$10", registration: "drop-in" }),
  ];
  const a = ask("free drop-in board games for grown-ups", events);
  assert.equal(a.first, "all");
  assert.equal(a.main, "all");
  assert.equal(a.q.sports, null, "not the school's games");
});

test("a phrase found whole in a description beats its words found apart", () => {
  const events = [
    ev("soc", "Riverton Pen and Ink Society", "2026-12-08", { description: "Members practice creative writing and share drafts." }),
    ev("letters", "Letter Circle", "2026-12-01", { source: "Lakeside Creative Arts Center", location: "Lakeside Creative Arts Center", description: "Practice writing letters in a friendly group." }),
  ];
  const a = ask("creative writing club", events);
  assert.equal(a.first, "soc");
  assert.equal(a.main, "soc");
  assert.equal(has(a.main, "letters"), false);
  // A name of two words: one found only by its telling word that lacks the other follows.
  const nights = [ev("gn", "Game Night for Grown-Ups", "2026-12-03", { ages: ["Adults"], tags: ["games"] }), ev("can", "Canasta Afternoon", "2026-12-02", { ages: ["Adults"], tags: ["games"] })];
  const b = ask("game night for grownups", nights);
  assert.equal(b.main, "gn");
  assert.equal(b.lower, "can");
});

test("a word only in the name of an event's place is weaker than in what the event is", () => {
  const walks = [
    ev("venue", "Winter Walk at Pine Hollow Wildlife Sanctuary", "2026-12-05", { time: "10:00", location: "Pine Hollow Wildlife Sanctuary, Pine Hollow" }),
    ev("ww", "Wildlife Walk", "2026-12-12", { time: "10:00", location: "Riverton Park" }),
  ];
  for (const text of ["wildlife walk", "wildlife"]) {
    const a = ask(text, walks);
    assert.equal(a.main, "ww", text);
    assert.equal(a.lower, "venue", text);
  }
  const art = [ev("gal", "Holiday Market at the Riverton Art Center", "2026-12-05", { location: "Riverton Art Center, 3 Main St" }), ev("cls", "Watercolor Art Class", "2026-12-12")];
  assert.equal(ask("art", art).first, "cls");
  // Alone, it is still an answer (a possible match).
  assert.equal(ask("wildlife", [walks[0]]).ids, "venue");
});

test("small children only: no first answer for a topic asked with no one named", () => {
  const toddler = ev("tod", "Tiny Tunes Sing-Along", "2026-12-01", { time: "10:30", ages: ["Little Kids (ages 0-5)"], age_min: 0, age_max: 5 });
  const concerts = [ev("jazz", "Jazz Trio", "2026-12-04", { time: "19:00" }), ev("choir", "Choir Concert", "2026-12-06", { time: "16:00" })];
  const music = [toddler, ...concerts].map((e) => ({ ...e, tags: ["music"] }));
  const a = ask("music", music);
  assert.equal(a.main.split(" ").sort().join(" "), "choir jazz");
  assert.equal(a.lower, "tod");
  assert.match(a.r.results.find((x) => x.id === "tod").why.join("; "), /for little kids/);
  // A question that names children or an age: a full answer.
  assert.equal(has(ask("music for toddlers", music).main, "tod"), true);
  assert.equal(has(ask("music for a 3 year old", music).main, "tod"), true);
  // The only answers: they are the answers.
  assert.equal(ask("music", [music[0]]).main, "tod");
  // A topic that is itself for small children keeps them as full answers.
  const story = [
    ev("s1", "Toddler Storytime", "2026-12-01", { tags: ["storytime"], ages: ["Toddlers"], age_min: 1, age_max: 3 }),
    ev("s2", "Baby Storytime", "2026-12-02", { tags: ["storytime"], ages: ["Babies"], age_min: 0, age_max: 2 }),
    ev("s3", "Pajama Storytime", "2026-12-03", { tags: ["storytime"], ages: ["Families"] }),
  ];
  assert.equal(ask("storytime", story).lower, "");
});

test("notices are not things to do; they answer questions about them", () => {
  const events = [
    ev("cl", "Riverton Library Closed for MLK Day", "2027-01-18", { time: "" }),
    ev("mk", "Martin Luther King Jr. Day", "2027-01-18", { time: "", category: "schools", source: "Riverton Schools" }),
  ];
  const a = ask("anything to do on mlk day", events);
  assert.equal(a.ids, "");
  assert.equal(a.q.to_do, true);
  assert.equal(a.r.note, "Nothing to do is listed on Mon Jan 18; only closings and notices.");
  assert.equal(has(ask("is the library open on mlk day", events).ids, "cl"), true);
  // With an event that day, the event is the answer, alone.
  assert.equal(ask("anything to do on mlk day", [...events, ev("film", "Film at the Grange", "2027-01-18", { time: "15:00" })]).ids, "film");
});

test("parts of a month and a month's weekends", () => {
  const w = (t) => ask(t, []).q.when[0];
  assert.deepEqual([w("early march").from, w("early march").to], ["2027-03-01", "2027-03-10"]);
  assert.deepEqual([w("mid january").from, w("mid january").to], ["2027-01-11", "2027-01-20"]);
  assert.deepEqual([w("late december").from, w("late december").to], ["2026-12-21", "2026-12-31"]);
  // "The end of" a month is its last seven days (pass 4), said so.
  assert.deepEqual([w("end of december").from, w("end of december").to], ["2026-12-25", "2026-12-31"]);
  assert.equal(ask("end of december", []).q.label, "the end of December, Fri Dec 25 – Thu Dec 31");
  assert.deepEqual([w("last weekend of february").from, w("last weekend of february").to], ["2027-02-27", "2027-02-28"]);
  assert.deepEqual([w("first weekend of march").from, w("first weekend of march").to], ["2027-03-06", "2027-03-07"]);
  assert.equal(ask("last weekend of february", []).words, "");
});

test("school breaks as dates: the events on them, not the closings; a break's dates are its closings", () => {
  const closed = ["2026-12-23", "2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"].map((d, i) =>
    ev("c" + i, "Winter Recess - Schools Closed", d, { time: "", category: "schools", source: "Riverton Schools" }),
  );
  const camp = ev("camp", "Winter Craft Camp", "2026-12-28", { time: "10:00", ages: ["Kids"] });
  const before = ev("before", "Kids Cookie Swap", "2026-12-12", { time: "10:00", ages: ["Kids"] });
  const events = [...closed, camp, before];
  for (const text of ["whats happening for kids over winter school break", "activities for kids on days off school"]) {
    const a = ask(text, events);
    assert.equal(a.ids, "camp", text);
    assert.equal(a.q.break_window, true, text);
  }
  const dates = ask("winter break schedule", events);
  assert.equal(dates.words, "");
  assert.equal(dates.first, "c0");
  const back = ask("when do we go back to school", events);
  assert.equal(back.r.note, "School closings end Fri Jan 1; school is back Mon Jan 4.");
  assert.equal(ask("first day back after the holiday", events).r.note, back.r.note);
});

test("grades are never a date: grade 11/12, grades 11/12, 11th/12th grade", () => {
  for (const text of ["grade 11/12 info night", "grades 11/12 info night", "11th/12th grade info night"]) {
    const a = ask(text, []);
    assert.equal(a.q.dated, false, text);
  }
  // Without a grade word it is a date.
  assert.equal(ask("info night 11/12", []).q.dated, true);
});

test("a slip that keeps a known phrase from being read is corrected to the word that completes it", () => {
  assert.equal(ask("no sign up requird", []).q.registration, "drop-in");
  // Nothing of the way of saying it is left to search.
  for (const text of ["no sign up requird", "no sign up required"]) assert.equal(ask(text, []).words, "", text);
  assert.deepEqual(ask("crafts but not story tmie", []).q.exclude.words, ["story time"]);
  assert.equal(ask("new yeas eve", []).q.when[0].from, "2026-12-31");
  assert.equal(ask("story tmie", []).tags, "storytime");
});

test("a subject no coming event has: nothing, not events that share a place's word", () => {
  const events = [
    ev("swim", "Riverton Swim Meet", "2026-12-08", { location: "Lakeside Science Center Pool, Lakeside", category: "schools" }),
    gameAt("bb", "Riverton Girls Varsity Basketball vs. Maple Hollow High School", "2026-12-03"),
    ev("past", "Science Symposium", "2026-11-18", { location: "Riverton Middle School" }),
  ];
  assert.equal(ask("science symposium at the middle school", events).ids, "");
  // A place's own name with a word no event has: the events there follow.
  const park = [ev("fair", "Holiday Fair", "2026-12-05", { location: "Maple Hollow Park, Maple Hollow" })];
  assert.equal(ask("maple hollow arboretum", park).ids, "fair");
});

test("a board's own meeting comes before its committees and work sessions", () => {
  const events = [
    ev("fac", "BOE Facilities Subcommittee Meeting", "2026-12-01", { category: "schools", source: "Riverton Schools" }),
    ev("reg", "BOE Monthly Meeting", "2026-12-03", { category: "schools", source: "Riverton Schools" }),
    ev("ws", "BOE Budget Work Session Meeting", "2026-12-10", { category: "schools", source: "Riverton Schools" }),
  ];
  for (const text of ["BOE meeting", "school board meeting in december", "board of ed meeting in december"]) {
    const a = ask(text, events);
    assert.equal(a.first, "reg", text);
    assert.equal(a.main, "reg", text);
    assert.equal(a.lower.split(" ").sort().join(" "), "fac ws", text);
  }
  // Asked for, the work session is the answer.
  assert.equal(ask("boe budget work session", events).first, "ws");
});

test("generic words need not appear beside other parts: programs, classes, resources", () => {
  const events = [
    ev("film", "Online Film Club", "2026-12-02", { setting: "online", cost: "Free", ages: ["Adults"] }),
    ev("brick", "Brick Builders Club", "2026-12-01", { setting: "online", cost: "Free", ages: ["Kids", "Tweens", "Teens"], age_min: 8, age_max: 18 }),
    ev("show", "A Classic Holiday Show", "2026-12-03", { setting: "online", cost: "Free" }),
  ];
  const a = ask("free online classes for grown-ups", events);
  assert.equal(a.first, "film");
  // Ages 8 to 18 for kids, tweens and teens touch adults only at 18: no answer.
  assert.equal(has(a.ids, "brick"), false, a.ids);
  // "Classes" is not "classic": the show follows only for being online and free, ages not stated.
  assert.equal(a.lower, "show");
  assert.doesNotMatch(a.r.results.find((x) => x.id === "show").why.join("; "), /class/);
  // A class for the people asked: the word holds.
  const b = ask("classes for grown-ups", [...events, ev("wheel", "Wheel-Throwing Class", "2026-12-05", { ages: ["Adults"] })]);
  assert.equal(b.main, "wheel");
});

test("with kids: events for children are full answers", () => {
  const events = [ev("k", "Kids Science Hour", "2026-12-05", { time: "10:00", ages: ["Kids"], setting: "indoors" })];
  assert.equal(ask("indoor fun with the kids on saturday", events).main, "k");
});

// ------------------------------------------- the vocabulary's newer words

test("paid: a price above zero is stated; free is out, no price follows, a donation says neither", () => {
  const events = [
    ev("free", "Riverton Players Reading", "2026-12-02", { tags: ["theater"], cost: "Free" }),
    ev("tix", "Riverton Players: Winter Comedy", "2026-12-04", { tags: ["theater"], cost: "$12 adults, $6 kids" }),
    ev("none", "Lakeside Puppet Play", "2026-12-03", { tags: ["theater"] }),
    ev("gift", "Maple Hollow Play Night", "2026-12-05", { tags: ["theater"], cost: "Suggested donation $5" }),
    ev("farm", "Pine Hollow Farm Supper Theater", "2026-12-06", { tags: ["theater"], cost: "$30", location: "Pine Hollow Farm" }),
  ];
  for (const text of ["shows that cost money", "plays that are not free", "not free plays", "ticketed events"]) {
    const a = ask(text, events);
    assert.equal(a.q.price && a.q.price.paid, true, text);
    assert.equal(a.q.exclude.words.length, 0, text);
    assert.equal(a.first, "tix", text);
    assert.equal(has(a.ids, "free"), false, text);
    assert.equal(has(a.ids, "none") || has(a.ids, "gift"), false, text + ": no price stated, counted apart");
    assert.ok(a.r.left_out >= 2, text);
  }
  // "Not free plays" is plays, paid: the negation is the price's own.
  assert.equal(ask("not free plays", events).q.label.includes("paid"), true);
  // With a place left out, and with a most.
  assert.equal(ask("ticketed events not at a farm", events).ids, "tix");
  const b = ask("paid plays under $20", events);
  assert.equal(b.q.price.max, 20);
  assert.equal(b.ids, "tix");
  // Look-alikes: "free" is the free price; "paid parking" is words.
  assert.equal(ask("free plays", events).q.price.max, 0);
  assert.equal(ask("paid parking", events).q.price, null);
  // Without tagwords.js, "not free" leaves out the word, as before.
  const T = browser(["search.js"]).CalendarSearch;
  assert.equal(ask("not free", events, {}, T).q.exclude.words.join(), "free");
});

test("sign-up opens soon: its own reading and label", () => {
  const events = [
    ev("soon", "Lakeside Wreath Workshop", "2027-01-09", { registration: "opens-soon" }),
    ev("req", "Riverton Wreath Workshop", "2026-12-05", { registration: "required" }),
    ev("open", "Maple Hollow Wreath Workshop", "2026-12-06"),
  ];
  for (const text of ["workshops where registration isnt open yet", "wreath workshop registration opens soon"]) {
    const a = ask(text, events);
    assert.equal(a.q.registration, "opens-soon", text);
    assert.match(a.q.label, /sign-up opens soon/, text);
    assert.equal(a.main, "soon", text);
    assert.equal(has(a.ids, "req"), false, text);
  }
});

test("anything but, everything but: the topic after \"but\" is left out", () => {
  const events = [
    ev("bingo", "Riverton Bingo Night", "2026-12-04", { tags: ["games"] }),
    ev("pots", "Pottery Open Studio", "2026-12-05", { tags: ["art"] }),
  ];
  for (const text of ["everything but bingo this weekend", "anything but bingo this weekend"]) {
    const a = ask(text, events);
    assert.deepEqual(a.q.exclude.words, ["bingo"], text);
    assert.equal(a.ids, "pots", text);
  }
});

test("ages of the vocabulary: a number or a grade with a group, a phrase of two group words", () => {
  const g = (text) => (ask(text, []).q.audience || { groups: [] }).groups.join(",");
  assert.equal(g("crafts for 12 and under"), "kids");
  assert.equal(g("story time for 2nd graders"), "kids");
  assert.equal(g("pottery for older adults"), "older");
  assert.equal(g("chess for the 55 and better crowd"), "older");
  // Two people words with no event of that name are who it is for ("father
  // son breakfast": families); the name of an event listed stays its words
  // (docs/search.md, "Names first"). A club for kids is still a club.
  assert.equal(ask("father son breakfast", []).words, "breakfast");
  assert.equal(g("father son breakfast"), "families");
  const fsb = [ev("fsb", "Father Son Breakfast", "2026-12-12", { time: "09:00" }), ev("pb", "Pancake Breakfast", "2026-12-05", { time: "09:00" })];
  assert.equal(ask("father son breakfast", fsb).words, "father son breakfast");
  assert.equal(ask("father son breakfast", fsb).ids, "fsb");
  assert.equal(ask("kids club", []).words, "club");
});

test("support groups: a phrase of small words asks for the topic itself", () => {
  const events = [
    ev("circle", "Grief Support Circle", "2026-12-03", { tags: ["support groups"] }),
    ev("lecture", "Talk: The History of Mill Street", "2026-12-02", { tags: ["talks"] }),
  ];
  const a = ask("someone to talk to after a loss", events);
  assert.equal((a.q.tags || []).map((t) => t.tag).join(), "support groups");
  assert.equal(a.first, "circle");
  assert.equal(has(a.ids, "lecture"), false);
});

test("a topic's word in a title the vocabulary reads as another topic follows", () => {
  const events = [
    ev("cards", "Magic Card Game Night", "2026-12-02", { tags: ["games"] }),
    ev("lights", "Magical Winter Lights", "2026-12-03"),
    ev("marvels", "Marvels of Magic with Professor Pine", "2026-12-09"),
    ev("max", "Magician Max", "2026-12-10"),
  ];
  const a = ask("magic", events);
  assert.equal(a.first, "marvels");
  assert.ok(has(a.main, "max"), a.main);
  assert.ok(has(a.lower, "cards") && has(a.lower, "lights"), a.lower);
});

// ------------------------------------------- reading rules of pass 4
// Causes, not cases (docs/search.md): everyday words, names first,
// misspellings, several dates, a word no event has, prices, the weekend.
const P4 = [
  ev("q7", "Quiz Night at The 7th Inning", "2026-12-03", { time: "19:00", location: "The 7th Inning, 4 Mill Street, Lakeside" }),
  ev("q8", "Quiz Night at Harbor Tap", "2026-12-04", { time: "19:00" }),
  ev("mus", "Riverton High Spring Musical", "2027-03-12", { time: "19:00" }),
  ev("lat", "Latino Families Night: College Pathways", "2026-12-10", { time: "18:00" }),
  ev("kar", "Karaoke Night", "2026-12-12", { time: "20:00" }),
  ev("sci", "Science Saturday for Kids", "2026-12-05", { time: "10:00", ages: ["Kids"] }),
  ev("poem", "Poetry Circle", "2026-12-08", { time: "19:00" }),
  ev("trib", "Tribute Band Night", "2026-12-11", { time: "20:00" }),
  ev("skate", "Learn to Skate", "2026-12-06", { time: "13:00" }),
  ev("hike", "Holiday Hike", "2026-12-13", { time: "09:00" }),
  ev("lunch", "Lunch and Learn: Composting", "2026-12-09", { time: "12:00", end_time: "13:00" }),
  ev("cookie", "Cookie Swap", "2026-12-09", { time: "15:00" }),
  ev("cookie2", "Cookie Swap", "2026-12-22", { time: "15:00" }),
  ev("closed", "Library Closed for Christmas", "2026-12-25", { time: "", all_day: true }),
  ev("open", "The Library Will Be Open 9am to 1pm", "2026-12-24", { time: "", all_day: true }),
  ev("film", "Holiday Film Matinee", "2026-12-24", { time: "14:00" }),
  ev("walk", "Winter Walk", "2026-12-06", { time: "10:00", cost: "Free", setting: "outdoors" }),
  ev("rink", "Ice Skating Party", "2026-12-06", { time: "14:00", cost: "$25", setting: "outdoors" }),
  ev("wreath", "Wreath Making Night", "2026-12-07", { time: "18:00", cost: "$40" }),
  ev("d21", "Solstice Lantern Walk", "2026-12-21", { time: "17:00" }),
  ev("d22", "Gingerbread Workshop", "2026-12-22", { time: "11:00" }),
  ev("d23", "Carol Sing", "2026-12-23", { time: "18:00" }),
  ev("fri", "Friday Night Jazz", "2026-12-04", { time: "20:00" }),
  ev("thu", "Thursday Night Bingo", "2026-12-03", { time: "19:00" }),
  ev("jan16", "Winter Book Sale", "2027-01-16", { time: "10:00" }),
  ev("meet", "New Neighbors Meetup", "2026-12-08", { time: "19:00", tags: ["social"] }),
  ev("grief", "Grief Support Circle", "2026-12-03", { tags: ["support groups"] }),
  ev("dnd", "D&D Adventure Club", "2026-12-04", { time: "16:00", tags: ["games"] }),
  ev("gbh", "Gingerbread House Class", "2026-12-14", { time: "16:00", registration: "closed" }),
];
const p4 = (text, settings = {}, now = NOW) => ask(text, P4, settings, S, now);

test("pass 4, A: everyday words beside the rest of a question are ignored and named; a rarer word still means not listed", () => {
  const a = p4("my 6 year old needs ideas");
  assert.equal((a.q.ignored || []).join(), "needs");
  assert.match(a.q.label, /ignoring “needs”$/);
  assert.equal(a.words.split(" ").includes("needs"), false);
  // An everyday word that is part of an event's name stays a word.
  assert.equal(p4("learn to skate").words, "learn skate");
  assert.equal(p4("learn to skate").ids.split(" ")[0], "skate");
  // ("learn" names a kind of thing, a class, and stays a word: review 2.)
  const whittle = p4("learn to whittle");
  assert.equal(whittle.words, "learn whittle");
  assert.equal(whittle.ids, "");
  assert.deepEqual(whittle.r.unmatched, ["whittle"]);
  // A rarer word no event has: nothing, not the everyday words around it.
  const wheel = p4("pottery wheel");
  assert.equal(wheel.ids, "");
  assert.deepEqual(wheel.r.unmatched, ["pottery", "wheel"]);
  // A site adds its own: search.everyday_words.
  const yall = ask("karaoke yall", P4, { everyday_words: ["yall"] });
  assert.equal(yall.words, "karaoke");
  assert.equal((yall.q.ignored || []).join(), "yall");
  assert.equal(p4("karaoke yall").ids, "");
});

test("pass 4, B: the name of an event, its venue or organizer comes first, whatever its words could also be read as", () => {
  // Venue: "7th" is not a date.
  assert.equal(p4("the 7th inning").ids, "q7");
  // Beyond the usual 90 days: still found, the window runs to it.
  const mus = p4("riverton high spring musical");
  assert.equal(mus.ids, "mus");
  assert.match(mus.q.label, /to Fri Mar 12$/);
  // "Families" and "night" are also a group and a time: the title wins.
  assert.equal(p4("latino families night").first, "lat");
});

test("pass 4, C: misspelt subject words, corrected to the events' words or the vocabulary's", () => {
  const fix = (t) => p4(t).q.corrections.map((c) => c.from + ">" + c.to).join();
  assert.equal(fix("karioke night"), "karioke>karaoke");
  assert.equal(p4("karioke night").first, "kar");
  assert.equal(fix("sciense club"), "sciense>science");
  assert.equal(p4("sciense club").first, "sci");
  assert.equal(fix("holiday stuf"), "stuf>stuff");
  assert.equal(fix("tribute bnad"), "bnad>band");
  assert.equal(p4("tribute bnad").first, "trib");
  // The closer real word wins, though no event has it: pottery, not the
  // listed poetry; and then nothing is listed.
  const pot = p4("potery wheel");
  assert.equal(fix("potery wheel"), "potery>pottery");
  assert.equal(pot.ids, "");
});

test("pass 4, D: several dates in one question", () => {
  const when = (t, now) => p4(t, {}, now).q.when.map((w) => w.from.slice(5) + (w.to === w.from ? "" : ".." + w.to.slice(5))).join(" ");
  assert.equal(when("dec 21 22 or 23"), "12-21 12-22 12-23");
  assert.equal(p4("dec 21 22 or 23").ids, "d21 d22 cookie2 d23");
  assert.equal(when("dec 5 or 6 events"), "12-05 12-06");
  assert.equal(when("thursday or friday night"), "12-03 12-04");
  assert.equal(p4("thursday or friday night").ids, "grief q7 thu q8 fri");
  // A weekday that contradicts the date is left aside, said so.
  const jan = p4("jan 16 friday");
  assert.equal(when("jan 16 friday"), "01-16");
  assert.equal(jan.r.note, "Jan 16 is a Saturday; “friday” is left aside.");
  // A month and a week inside it: the narrower window.
  assert.equal(when("cookie swap in december next week"), "12-07..12-13");
  assert.equal(p4("cookie swap in december next week").ids, "cookie");
  // "12 noon" is a time.
  assert.equal(p4("12 noon next wednesday").ids, "lunch");
  assert.match(p4("12 noon next wednesday").q.label, /^at 12 noon/);
  // The end of this month or the next: its last seven days.
  assert.equal(when("end of the month", "2026-12-10T15:00:00Z"), "12-25..12-31");
  assert.equal(when("end of next month", "2026-12-10T15:00:00Z"), "01-25..01-31");
});

test("review 2, H3: a word no event has: events of the kind the other word names follow, lower; a generic or kind word carries nothing", () => {
  const P = [...P4, ev("dance", "Beginner Dance Class", "2026-12-07")];
  // "Snowshoe hike" with no snowshoe: the hikes (and walks) follow, as
  // possible matches; the main list is empty and the word is named.
  const snow = ask("snowshoe hike", P);
  assert.equal(snow.main, "");
  assert.equal(snow.lower.split(" ")[0], "hike");
  assert.deepEqual(snow.r.unmatched, ["snowshoe"]);
  assert.equal(snow.r.note, "No event matches the whole question; these are possible matches.");
  assert.equal(ask("ballroom dancing", P).lower, "dance");
  // Two words of one meaning ("band", "concert") count once: one found
  // and one missing is no full answer.
  assert.equal(p4("cover band concert").main, "");
  assert.equal(p4("cover band concert").lower, "trib");
  // Nothing, when what is left only says what kind of event it is ("quilt
  // party"), or is a generic word ("chess night"), or names a thing only
  // beside a missing last word ("lantern parade": not any lantern).
  for (const t of ["quilt party", "chess night", "lantern parade", "menorah lighting"]) assert.equal(p4(t).ids, "", t);
  // A word of the same meaning as the event's ("concert" for "band") is
  // no missing word.
  assert.equal(p4("tribute concert").ids, "trib");
});

test("pass 4, F: open or closed asked: the notices are the answer", () => {
  assert.equal(p4("will anything be open on christmas").ids, "closed");
  assert.equal(p4("what is closed on christmas").ids, "closed");
  // On a day with both, the opening hours come first for "open".
  assert.equal(p4("what will be open on christmas eve").ids, "open film");
  // "Open mic", "open house" are events, not this question.
  assert.equal(p4("open mic on christmas eve").q.status, undefined);
});

test("pass 4, H: price words", () => {
  const price = (t) => JSON.stringify(p4(t).q.price);
  assert.equal(price("things that won't cost us"), '{"max":0,"label":"free"}');
  assert.equal(p4("things that won't cost us").ids, "walk");
  // A price named: events that list it.
  assert.equal(price("40 bucks"), '{"at":40,"max":40,"label":"$40"}');
  assert.equal(p4("40 bucks").ids, "wreath");
  assert.equal(p4("events that cost 25 dollars").ids, "rink");
  // "That cost": paid.
  assert.equal(price("outdoor events that cost"), '{"paid":true,"label":"paid"}');
  assert.equal(p4("outdoor events that cost").ids, "rink");
  // Cheap, an evening, for adults.
  const date = p4("inexpensive date night");
  assert.equal(date.q.label.split(" · ").slice(0, 3).join(" · "), "cheap (up to $10) · adults · night");
  assert.equal(p4("on a budget this weekend").q.price.label, "cheap (up to $10)");
});

test("pass 4, I: the weekend follows weekend_starts; with Saturday, Saturday and Sunday only", () => {
  const w = (t, set) => { const q = p4(t, set, "2026-12-02T15:00:00Z").q; return q.when.map((x) => x.start + "/" + x.to).join() + " | " + q.label; };
  assert.equal(w("this weekend", {}), "2026-12-04T17:00/2026-12-06 | this weekend, Fri Dec 4 – Sun Dec 6");
  assert.equal(w("this weekend", { weekend_starts: "Saturday" }), "2026-12-05T00:00/2026-12-06 | this weekend, Sat Dec 5 – Sun Dec 6");
  assert.equal(w("next weekend", { weekend_starts: "Saturday" }), "2026-12-12T00:00/2026-12-13 | next weekend, Sat Dec 12 – Sun Dec 13");
});

test("pass 4: the vocabulary's people, groups and sign-up words", () => {
  const aud = (t) => ((p4(t).q.audience || {}).groups || []).join();
  assert.equal(aud("my uncle who is 79"), "older");
  assert.equal(aud("with the grandkids"), "families,kids");
  // A phrase of everyday and small words asks for the vocabulary's tag.
  assert.equal(p4("make new friends").tags, "social");
  assert.equal(p4("make new friends").ids, "meet");
  assert.equal(p4("since my wife passed away").tags, "support groups");
  assert.equal(p4("since my wife passed away").ids, "grief");
  // "D&D" is one name, not school games.
  assert.equal(p4("d&d games").ids, "dnd");
  // Sign-up closed: its own label.
  const full = p4("registration has closed");
  assert.equal(full.q.label, "sign-up closed · next 90 days");
  assert.equal(full.ids, "gbh");
});

// ------------------------------------------------- review 2 and pass 5
// Invented events in Riverton and its neighbours (Lakeside, Maple Hollow,
// Pine Hollow); Monday Nov 30 2026.
const R5 = [
  ev("art5", "Kids Art Class", "2026-12-05", { time: "10:00", ages: ["Kids"], cost: "$10" }),
  ev("lego5", "Kids Lego Class", "2026-12-05", { time: "09:30", ages: ["Kids"], cost: "$8" }),
  ev("com", "Comedy Night", "2026-12-04", { time: "20:00", location: "Lakeside Brewing, 4 Dock Road, Lakeside", locality: "nearby" }),
  ev("triv", "Riverton Trivia Night", "2026-12-03", { time: "19:00" }),
  ev("story", "Storytime", "2026-12-01", { time: "10:00", ages: ["Little Kids (ages 0-5)"] }),
  ev("yoga", "Gentle Yoga", "2026-12-03", { time: "10:00" }),
  ev("hyb", "Book Talk (in person and on Zoom)", "2026-12-08", { time: "19:00", setting: "hybrid" }),
  ev("zoom", "Online Book Talk", "2026-12-09", { time: "19:00", setting: "online" }),
  ev("splay", "High School Winter Play", "2026-12-11", { time: "19:00", tags: ["theater"], category: "schools", source: "Riverton Schools", source_key: "schools", location: "Riverton High School, 1 School Lane" }),
  game("g1", "Riverton Boys Varsity Basketball vs. Lakeside High School (home)", "2026-12-08", ["basketball"]),
  game("g2", "Riverton Girls Varsity Basketball at Pine Hollow High School (away)", "2027-02-20", ["basketball"]),
  game("g3", "Riverton Boys Varsity Basketball at Maple Hollow High School (away)", "2027-02-26", ["basketball"]),
  ev("band", "Riverton Community Band Concert", "2026-12-13", { time: "15:00", location: "Riverton High School, 1 School Lane" }),
  ev("sconc", "Riverton Middle School Spring Concert", "2027-04-22", { time: "", category: "schools", source: "Riverton Schools", source_key: "schools", location: "Riverton Union Free School District" }),
  ev("wmkt", "Lakeside Winter Market", "2027-01-09", { time: "09:00", description: "An indoor winter farmers market with local farms.", locality: "nearby", location: "Lakeside Grange Hall, 12 Grange Road, Lakeside" }),
  ev("fmkt", "Riverton Farmers Market", "2027-05-01", { time: "08:00", location: "Riverton Train Station Lot" }),
  ev("kwz", "Kwanzaa Ends Today", "2027-01-01", { time: "", category: "schools", source: "Riverton Schools", source_key: "schools", location: "Riverton Union Free School District", time_unknown: true }),
  ev("nyclosed", "Library Closed for New Year's Day", "2027-01-01", { time: "", all_day: true }),
  ev("color", "Adult Coloring Club", "2026-12-10", { time: "18:00" }),
  ev("quartet", "Streng Quartet Holiday Program", "2026-12-12", { time: "15:00", location: "Streng School, 9 Hill Road, Riverton", description: "Students of the Streng School perform." }),
  ev("mj", "Chess Lessons", "2026-12-03", { time: "12:30", registration: "required" }),
  ev("mjo", "Chess: Open Play", "2026-12-02", { time: "10:00", registration: "drop-in" }),
  ev("moms", "New Moms Support Group", "2026-12-07", { time: "10:00", tags: ["support groups"], description: "For parents and caregivers of babies." }),
  ev("baby", "Babytime", "2026-12-01", { time: "09:30", description: "For ages birth to 4 years old." }),
  ev("pre", "Riverton Preschool Storytime", "2026-12-02", { time: "10:15", ages: ["Ages 3-6"], age_min: 3, age_max: 6 }),
  ev("fff", "Free Friday Film: The Snow Fox", "2026-12-11", { time: "19:00", cost: "Free" }),
  ev("aft", "After Hours: Art and Cocktails", "2026-12-10", { time: "19:00", location: "Lakeside Art Museum, 1 Shore Drive, Lakeside", locality: "nearby" }),
  ev("hrs", "Holiday Hours at the Library", "2026-12-23", { time: "", all_day: true }),
  ev("libbd", "Board of Trustees Meeting", "2026-12-14", { time: "19:00", organizer: "Riverton Public Library", description: "The library's board of trustees meets." }),
  ev("five", "Craft Night", "2026-12-15", { time: "18:00", cost: "$5" }),
  ev("hk", "Hanukkah Begins at Sundown", "2026-12-04", { time: "", category: "schools", source: "Riverton Schools", source_key: "schools", location: "Riverton Union Free School District", time_unknown: true }),
];
const r5 = (text, settings = {}, now = NOW) => ask(text, R5, settings, S, now);

test("review 2, A1: \"that cost nothing\" is free, the longer reading; with no free answer, the rest follows, said so", () => {
  for (const t of ["classes for kids on saturday morning that cost nothing", "kids classes that costs nothing", "kids classes that cost us nothing"]) {
    const a = r5(t);
    assert.equal(a.q.price && a.q.price.max, 0, t);
    assert.notEqual(a.q.price && a.q.price.paid, true, t);
  }
  assert.equal(r5("classes that cost money").q.price.paid, true);
  // Nothing free: the same question without the price, all lower, the note
  // naming what was left out; the dates still hold.
  const a = r5("classes for kids on saturday morning that cost nothing");
  assert.equal(a.main, "");
  assert.equal(a.lower.split(" ").sort().join(" "), "art5 lego5");
  assert.equal(a.r.note, "None of these says it is free.");
  assert.equal(a.r.left_out_condition, "price");
  assert.equal(a.r.lower_only, true);
  // Free and paid from words side by side: the first, the other named.
  const f = r5("free admission fee");
  assert.equal(f.q.price.max, 0);
  assert.notEqual(f.q.price.paid, true);
  assert.deepEqual(f.q.ignored, ["admission fee"]);
});

test("review 2, A2: an event with the word is shown; the note says what left it out", () => {
  // At a time it does not start: said so, and the other times offered.
  const a = r5("comedy at 9");
  assert.equal(a.ids, "");
  assert.match(a.r.note, /^“comedy” is listed in the next 90 days, but nothing starts at 9 pm\.$/);
  assert.equal(a.q.alternative && a.q.alternative.other_days, true);
  assert.match(a.q.alternative.label, /^comedy at other times \(1\), next Fri Dec 4$/);
  // On a day it is not on: never "No event mentions".
  const b = r5("trivia on saturday");
  assert.doesNotMatch(String(b.r.note), /No event mentions/);
  // The vocabulary's other names of comedy find it.
  for (const t of ["comedians", "standup comedy show", "standup"]) assert.equal(r5(t).ids, "com", t);
});

test("review 2, H1: a place's word in a title that is the event's own place counts in full when the question names the place", () => {
  const a = r5("the play at the high school");
  assert.equal(a.first, "splay");
  assert.equal(a.main, "splay");
  // ("Play" alone is a show here: not the games at other high schools.)
  assert.equal(has(a.ids, "g1"), false);
});

test("review 2, H2: an hour with no am or pm is read by what the events do, and the other offered", () => {
  const t = r5("trivia at 7");
  assert.match(t.q.label, /at 7 pm/);
  assert.equal(t.ids, "triv");
  const s = r5("storytime at 10");
  assert.match(s.q.label, /at 10 am/);
  assert.equal(s.first, "story");
  // "10am" and "10 am" with no word before: a time.
  for (const x of ["yoga 10am", "yoga 10 am"]) {
    const y = r5(x);
    assert.match(y.q.label, /at 10 am/, x);
    assert.equal(y.ids, "yoga", x);
  }
});

test("review 2, M1: words that name things are not everyday words; a daughter is a girl", () => {
  const a = r5("my daughter's basketball game");
  assert.equal(a.words.split(" ").includes("daughter"), false);
  // "make" and "take" are not everyday words: "make and take" is never
  // emptied; the vocabulary reads it as crafts.
  const mt = S.read("make and take", { now: new Date(NOW), timezone: NY });
  assert.equal((mt.ignored || []).length, 0);
  assert.equal(mt.words.join(" ") || mt.tags.map((x) => x.tag).join(), "crafts");
  // Before what is done, a verb of doing names no subject: "make a
  // wreath" is wreaths; "take the baby" the baby's events.
  const wr = S.read("make a wreath", { now: new Date(NOW), timezone: NY });
  assert.equal(wr.words.join(" "), "wreath");
  assert.deepEqual(wr.ignored, ["make"]);
  // Without a word of sports, a daughter is no girls' game.
  const ins = r5("my daughter wants violin lessons");
  assert.equal(ins.words.split(" ").includes("girls"), false);
  assert.equal(r5("where can mom take the baby").q.audience.groups.join(), "babies");
  assert.equal(r5("where can mom take the baby").words, "");
  // "Stuck in the house" says nothing of a house.
  const out = r5("free things when we are stuck in the house");
  assert.equal(out.words, "");
  assert.equal(out.q.ignored.includes("house"), true);
});

test("review 2, M2: the other days offered count full answers on other days only, and never an empty one", () => {
  const a = r5("yoga next tuesday");
  assert.equal(a.ids, "");
  assert.equal(a.q.alternative.label, "yoga on other days (1), next Thu Dec 3");
  assert.doesNotMatch(a.q.alternative.text, /[,.?!]/);
  // Nothing on any other day: no link.
  assert.equal(r5("whittling next tuesday").q.alternative, null);
});

test("review 2, M3: a word for people that begins a thing's name is the thing", () => {
  const a = r5("adult coloring");
  assert.equal(a.q.audience, null);
  assert.equal(a.first, "color");
  assert.equal(r5("kids menu").q.audience, null);
  assert.equal(r5("senior prom").q.audience, null);
  // Still people elsewhere.
  assert.deepEqual(r5("kids art").q.audience.groups, ["kids"]);
});

test("review 2, M4: never corrected into a name the events carry only as a name", () => {
  const a = r5("string quartet");
  assert.deepEqual(a.q.corrections, []);
  // A slip of the name itself by two letters swapped still is.
  assert.equal(r5("srteng school").q.corrections.map((c) => c.to).join(), "streng");
});

test("review 2, low: an exact answer is no possible match; nearer markets first; no such date; markers are not open", () => {
  const a = r5("concerts at the high school");
  assert.equal(a.first, "band");
  assert.equal(has(a.main, "band"), true);
  const m = r5("farmers market");
  assert.equal(m.main, "wmkt fmkt");
  const f = r5("feb 30");
  assert.match(String(f.q.note), /There is no February 30/);
  const o = r5("anything open new years day");
  assert.equal(has(o.ids, "kwz"), false);
  assert.equal(has(o.ids, "nyclosed"), true);
});

test("pass 5: short questions: this wk, hanuka, prices in words, facts asked, holiday weeks, the last games of a month", () => {
  assert.match(r5("yoga this wk").q.label, /this week/);
  assert.equal(r5("when is chanuka").first, "hk");
  for (const t of ["5 dollar things", "$5", "five dollars", "things for five bucks"]) assert.equal(r5(t).ids, "five", t);
  assert.equal(r5("under ten bucks").q.price.max, 10);
  // Is it free, do I have to sign up: facts shown, not conditions; the
  // named thing first.
  const mj = r5("are chess lessons free or do i have to sign up");
  assert.deepEqual(mj.q.facts, ["price", "registration"]);
  assert.equal(mj.q.price, null);
  assert.equal(mj.q.registration, null);
  assert.equal(mj.first, "mj");
  assert.match(mj.r.results[0].why.join("; "), /registration: required/);
  // Written-out dates win over a holiday's name; a holiday's week.
  const w = r5("games christmas week, december 22 or 23");
  assert.deepEqual(w.q.when.map((x) => x.from), ["2026-12-22", "2026-12-23"]);
  assert.match(r5("christmas week").q.label, /Christmas week, Mon Dec 21 – Sun Dec 27/);
  assert.match(r5("first week of december").q.label, /the first week of December, Tue Dec 1 – Mon Dec 7/);
  // The last games of a month: that month's last game day.
  assert.equal(r5("final games in february").ids, "g3");
});

test("pass 5: the vocabulary's people and settings: mom groups, ages that fit closely, hybrid", () => {
  const m = r5("mom groups");
  assert.equal(m.tags, "support groups");
  assert.equal(m.main, "moms");
  // Ages asked: events whose ages fit closely before a babytime whose ages
  // only touch them.
  const p = r5("programs for 3 to 6 year olds");
  assert.equal(p.first, "pre");
  const four = r5("things for my 4 year old");
  assert.equal(has(four.main, "pre"), true);
  assert.equal(has(four.main, "baby"), false);
  // Hybrid: only events that are both; an online-only event is not one.
  const h = r5("hybrid");
  assert.equal(h.ids, "hyb");
  assert.equal(has(r5("in person book talk").ids, "zoom"), false);
  assert.equal(has(r5("in person book talk").ids, "hyb"), true);
});

test("pass 5: a name beside a day's word is read both ways; two words of a name are kept", () => {
  const f = r5("free friday");
  assert.equal(f.first, "fff");
  const h = r5("after hours");
  assert.equal(h.first, "aft");
  // A body's own meeting, its organizer the body asked.
  assert.equal(r5("library board").first, "libbd");
});

test("pass 5: a tag the site switches off stays off for questions, by read(q, { settings })", () => {
  const on = S.read("comedians", { now: new Date(NOW), timezone: NY });
  assert.deepEqual(on.tags.map((x) => x.tag), ["comedy"]);
  // (The site's tags setting: an empty list switches a built-in tag off.)
  const settings = { tags: { add: { comedy: [] } } };
  const off = S.read("comedians", { now: new Date(NOW), timezone: NY, settings });
  assert.deepEqual(off.tags || [], []);
  assert.deepEqual(off.words, ["comedians"]);
  assert.deepEqual(S.read("comedy", { now: new Date(NOW), timezone: NY, settings }).words, ["comedy"]);
  // Another tag stays on.
  assert.deepEqual(S.read("storytime", { now: new Date(NOW), timezone: NY, settings }).tags.map((x) => x.tag), ["storytime"]);
});

test("pass 5: a room of the school is a place, not who it is for; a word for a room finds events in one; a time alone with nothing says so", () => {
  const list = [
    ev("hsgame", "Girls Basketball vs. Lakeside", "2026-12-12", { time: "15:00", location: "Riverton Middle School Gym" }),
    ev("teens", "Tween Movie Night", "2026-12-04", { time: "18:00", ages: ["Tweens"] }),
    ev("knit", "Knitting Circle", "2026-12-03", { time: "10:00" }),
  ];
  const a = ask("middle school gym events", list);
  assert.equal(a.q.audience, null);
  assert.equal(a.first, "hsgame");
  assert.equal(has(a.ids, "teens"), false);
  // Still people when no room follows.
  assert.deepEqual(ask("middle school events", list).q.audience.groups, ["tweens"]);
  // "gym": the game in a gym, though the word is only its place's.
  assert.equal(ask("gym", list).first, "hsgame");
  // Nothing late at night: the note says so (never an empty list without a word).
  const l = ask("late night", list);
  assert.equal(l.ids, "");
  assert.equal(l.r.note, "Nothing is listed late at night in the next 90 days.");
  assert.equal(ask("friday late night", list).r.note, "Nothing is listed on Fri Dec 4 late at night.");
});

// ------------------------------------------------ pass 6: general rules
// Each rule with invented events (Riverton and its neighbours).

test("pass 6, A1: either-or, sharing a head when there is one; either side is a full answer", () => {
  const events = [
    ev("chess", "Chess Club", "2026-12-03"),
    ev("check", "Checkers Club", "2026-12-04", { location: "Lakeside Community Center" }),
    ev("book", "Mystery Book Club", "2026-12-05"),
    ev("knit", "Knitting Circle", "2026-12-02"),
    ev("quilt", "Quilting Bee", "2026-12-06"),
    ev("pot", "Pottery Wheel Basics", "2026-12-07"),
  ];
  // "chess or checkers clubs": chess clubs or checkers clubs.
  const a = ask("chess or checkers clubs", events);
  assert.equal(a.main, "chess check");
  assert.match(a.q.label, /^“chess clubs” or “checkers clubs”/);
  // No shared head: each side as said.
  const b = ask("knitting or quilting", events);
  assert.equal(b.main, "knit quilt");
  assert.equal(has(b.ids, "pot"), false);
});

test("pass 6, A2: sport words in other forms; the verbs of a fixture are not words to find", () => {
  const events = [
    game("wr", "Riverton Boys Varsity Wrestling vs. Lakeside High School", "2026-12-05", ["wrestling"]),
    game("sw", "Riverton Girls Swimming vs. Maple Hollow High School", "2026-12-08", ["swimming"]),
    game("bb", "Riverton Boys Varsity Basketball vs. Pine Hollow High School", "2026-12-04", ["basketball"]),
  ];
  assert.equal(ask("swimmers", events).ids, "sw");
  assert.equal(ask("hoops", events).ids, "bb");
  const a = ask("when do the wrestlers go up against lakeside", events);
  assert.equal(a.ids, "wr");
  assert.doesNotMatch(a.words, /\b(?:go|up|against)\b/);
  const b = ask("who are the boys basketball team taking on friday", events);
  assert.equal(b.ids, "bb");
  assert.doesNotMatch(b.words, /taking/);
  // A missing sport beside "games": nothing, not another sport's games.
  assert.equal(ask("lacrosse games", events).ids, "");
});

test("pass 6, A3: the same weekday after it listed for a weekday alone, never for a date written or a day that has it at another time", () => {
  const events = [
    ev("am", "Pottery Morning", "2026-12-01", { time: "10:00" }),
    ev("b", "Grange Hall Pottery Social", "2026-12-12", { time: "20:00" }),
    ev("thu", "Pottery Wheel Night", "2026-12-10", { time: "19:00" }),
  ];
  const a = ask("pottery on thursday", events);
  assert.equal(a.main, "");
  assert.equal(a.lower, "thu");
  assert.equal(a.r.note, "Nothing this Thursday. Next: Thu Dec 10.");
  assert.equal(a.r.next_day, "2026-12-10");
  assert.ok(a.q.alternative, "the link to the other days stays");
  // Only another weekday has it: the link alone.
  const f = ask("pottery on friday", events);
  assert.equal(f.ids, "");
  assert.ok(f.q.alternative);
  // A date written: the link alone.
  const d = ask("pottery on dec 3", events);
  assert.equal(d.ids, "");
  assert.equal(d.r.note, "Nothing matches “pottery” on Thu Dec 3.");
  assert.ok(d.q.alternative);
  // The day asked has it, at another time: said so, nothing else listed.
  const t = ask("pottery tuesday night", events);
  assert.equal(t.ids, "");
  assert.equal(t.r.note, "“pottery” is listed on Tue Dec 1, but not at night.");
});

test("pass 6, B4: a grade the coming titles name is words, not an age group", () => {
  const events = [
    ev("g9", "9th Grade Parent Night", "2026-12-10", { ages: ["Parents"] }),
    ev("g10", "Grade 10 Parent Night", "2026-12-14", { ages: ["Parents"] }),
    ev("kc", "Kindergarten Parent Coffee", "2026-12-09", { ages: ["Parents"] }),
    ev("fam", "Family Skate", "2026-12-11", { ages: ["Families"] }),
  ];
  for (const [text, first] of [["parents of 9th graders", "g9"], ["freshman parent info", "g9"], ["10th grade parent night", "g10"], ["sophomore parents", "g10"]]) {
    const a = ask(text, events);
    assert.equal(a.q.audience, null, text);
    assert.equal(a.first, first, text);
    assert.equal(has(a.ids, "kc") || has(a.ids, "fam"), false, text);
  }
});

test("pass 6, B5: never corrected when the word's simple form is in the events", () => {
  const events = [ev("walk", "Heron Walk", "2026-12-05", { time: "09:00" }), ev("talk", "Library Talks", "2026-12-06"), ev("cls", "Pottery Class", "2026-12-07")];
  const a = ask("morning walks", events);
  assert.deepEqual(a.q.corrections, []);
  assert.equal(a.words, "walks");
  assert.equal(a.ids, "walk");
  // A word with an s added is no plural of it: "clas" is still a slip.
  assert.equal(ask("pottery clas", events).q.corrections.map((c) => c.to).join(), "class");
});

test("pass 6, B7: a place written another way still matches; held, hosted, going on are not words", () => {
  const events = [
    ev("vh", "Winter Band Night", "2026-12-10", { location: "Lakeside VanHollow MS, 4 Elm Road" }),
    ev("fh", "Youth Open Gym", "2026-12-11", { location: "Riverton Fieldhouse" }),
    ev("lib", "Book Sale", "2026-12-12"),
  ];
  assert.equal(ask("what is going on at van hollow middle school", events).ids, "vh");
  const b = ask("events held at the field house", events);
  assert.equal(b.ids, "fh");
  assert.doesNotMatch(b.words, /held/);
  assert.equal(ask("events hosted at vanhollow ms", events).ids, "vh");
});

test("pass 6, B8: a season is a date; four-letter words never find a compound; no junk of another kind", () => {
  const events = [
    ev("sled", "Sledding Hill Opening", "2027-01-16", { location: "Pine Hollow Park" }),
    ev("bm", "Bookmark Craft", "2026-12-05", { ages: ["Children"] }),
    ev("bb", "Basketball Clinic", "2026-12-07"),
  ];
  const a = ask("sledding hills this winter", events);
  assert.equal(a.ids, "sled");
  assert.doesNotMatch(a.words, /winter/);
  assert.equal(a.q.when[0].from, "2026-12-01");
  assert.equal(a.q.when[0].to, "2027-02-28");
  assert.equal(ask("sledding next spring", events).q.when[0].from, "2027-03-01");
  // "book" never finds "bookmark".
  assert.equal(ask("a book club", events).ids, "");
  assert.equal(ask("lacrosse games", events).ids, "");
});

test("pass 6, C9 to C11: who it is for: the title first, then the stated field, then the text; but not kids", () => {
  const fam = [
    ev("desc", "Library Open House", "2026-12-02", { description: "Fun for families of all kinds." }),
    ev("stated", "Gingerbread Workshop", "2026-12-03", { ages: ["Families"] }),
    ev("title", "Family Movie Night", "2026-12-04"),
    ev("adult", "Cider Tasting", "2026-12-05", { ages: ["Adults"] }),
  ];
  assert.equal(ask("things for families", fam).ids, "title stated desc");
  const story = [
    ev("range", "Storytime", "2026-12-02", { ages: ["Babies", "Toddlers", "Preschool"], tags: ["storytime"] }),
    ev("tod", "Toddler Storytime", "2026-12-03", { ages: ["Toddlers"], tags: ["storytime"] }),
  ];
  assert.equal(ask("storytime for my toddler", story).ids, "tod range");
  const adults = [
    ev("adults", "Pottery for Adults", "2026-12-02", { ages: ["Adults"] }),
    ev("mixed", "Family Game Night", "2026-12-03", { ages: ["Adults", "Children"] }),
    ev("kids", "Kids Crafts", "2026-12-04", { ages: ["Children"] }),
  ];
  const c = ask("something for adults and not children", adults);
  assert.equal(c.ids, "adults");
  assert.equal(c.q.exclude.audience, "children");
});

test("pass 6, C12: other than, besides, except a place leaves it out; its name is not a word to find", () => {
  const events = [
    ev("grange", "Fiddle Night", "2026-12-04", { location: "Riverton Grange Hall, 3 Mill Road", tags: ["music"] }),
    ev("arts", "Choir Night", "2026-12-05", { location: "Lakeside Arts Center", tags: ["music"] }),
    ev("book", "Book Sale", "2026-12-05"),
  ];
  assert.equal(ask("music other than the riverton grange", events).ids, "arts");
  assert.equal(ask("music besides lakeside arts center", events).ids, "grange");
  const c = ask("music except at the grange", events);
  assert.equal(c.ids, "arts");
  assert.equal(c.words, "");
});

test("pass 6, C13: outdoors by its own title or place and for kids is a main answer", () => {
  const events = [
    ev("farm", "Farm Morning for Kids", "2026-12-05", { location: "Maple Hollow Farm", ages: ["Children"] }),
    ev("hike", "Winter Hike", "2026-12-06", { setting: "outdoors", ages: ["Adults"] }),
    ev("craft", "Kids Crafts", "2026-12-04", { ages: ["Children"], setting: "indoors" }),
  ];
  const a = ask("outdoor events for kids", events);
  assert.equal(a.main, "farm");
});

test("pass 6, C14 and the vocabulary: held in Spanish first; esl, concert, live music ask for a topic; if it rains", () => {
  const lang = [
    ev("class", "Spanish for Beginners", "2026-12-02", { tags: ["language"] }),
    ev("held", "Cuentos en Español", "2026-12-03", { description: "Cuentos y canciones en español.", tags: ["language"] }),
    ev("esl", "English Chat Circle", "2026-12-05", { tags: ["language"] }),
  ];
  for (const text of ["anything en español this week", "bilingual events"]) {
    const a = ask(text, lang);
    assert.equal(a.tags, "language", text);
    assert.equal(a.first, "held", text);
  }
  assert.equal(ask("esl classes near riverton", lang).tags, "language");
  const music = [
    ev("gig", "The Lakeside Ramblers, LIVE @ Pine Hollow Tavern", "2026-12-04", { time: "20:00", cost: "Free", tags: ["music"] }),
    ev("sym", "Riverton Symphony Holiday Concert", "2026-12-12", { time: "19:00", tags: ["music"] }),
    ev("talk", "History Talk", "2026-12-04"),
  ];
  const f = ask("any free concert this friday", music);
  assert.equal(f.tags, "music");
  assert.equal(f.ids, "gig");
  assert.equal(ask("live music", music).tags, "music");
  // A phrase that names one kind stays words.
  assert.equal(ask("christmas concert", music).words, "christmas concert");
  const rain = [ev("in", "Board Games", "2026-12-04", { setting: "indoors" }), ev("out", "Heron Walk", "2026-12-04", { setting: "outdoors" })];
  const r = ask("what to do if it rains in riverton", rain);
  assert.equal(r.q.setting, "indoors");
  assert.equal(r.ids, "in");
});

test("pass 6, final check: a price part (free or paid) is a valid reading; the topics' hooks run; problems() stays empty", () => {
  // (A fresh copy of the module: problems() is the module's own list.)
  const file = require.resolve("../web/calendar/search.js");
  const kept = require.cache[file];
  delete require.cache[file];
  const M = require(file);
  require.cache[file] = kept;
  const events = [
    game("wr", "Riverton Boys Varsity Wrestling vs. Lakeside High School", "2026-12-05", ["wrestling"]),
    game("bb", "Riverton Boys JV Basketball vs. Pine Hollow High School", "2026-12-04", ["basketball"]),
    ev("craft", "Kids Crafts", "2026-12-06", { ages: ["Children"] }),
    ev("yoga", "Drop-in Yoga", "2026-12-02", { registration: "drop-in" }),
    ev("walk", "Riverside Walk for Kids", "2026-12-06", { ages: ["Children"], setting: "outdoors" }),
    ev("web", "Online Coding Class for Teens", "2026-12-03", { ages: ["Teens"], setting: "online" }),
  ];
  const questions = ["free wrestling meets", "free jv basketball games", "kids crafts on sunday that cost nothing", "wrestling that costs money", "drop in yoga that costs nothing", "free outdoor things for kids on sunday", "free online classes for teens"];
  for (const text of questions) {
    const a = ask(text, events, {}, M);
    assert.equal(JSON.stringify(M.problems()), "[]", text);
    if (/^free (?:wrestling|jv)/.test(text)) {
      assert.ok(a.q.sports, `${text}: still a sports question`);
      assert.match(a.q.label, /^free · /, text);
      assert.match(a.r.relaxed, /^No price is listed for (?:these|this one); check with the organizer$/, text);
    }
  }
  assert.ok(ask("wrestling that costs money", events, {}, M).q.sports);
});
