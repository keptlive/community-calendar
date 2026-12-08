"use strict";
// Facts an event states only in its own words. When a source left cost,
// ages, registration, setting, the online link or tags empty and the title
// or description plainly states it, the field is filled in when events are
// prepared for the page and the API. Nothing here is stored, and a value a
// source or a person gave is never replaced. The same step runs for every
// source, on the listing's description and on one read from the event's
// own page alike.
//
// Precision first: a wrong fact is worse than a missing one. A field is
// filled only from a plain statement about this event; when in doubt it
// stays empty. The words come from the shared vocabulary
// (web/calendar/tagwords.js, also used to read questions on the page);
// this file adds the checks on whole statements: prices, places, other
// events, conditions, hybrid events and meeting links.

const words = require("../../web/calendar/tagwords");

// ------------------------------------------------------------------ cost

// Any amount of money anywhere in the text, even for parking, or any of
// these words, means "free" cannot be trusted. "No fee" is not a price.
const PRICE =
  /[$€£]\s*\d|\b\d+(?:\.\d{2})?\s*(?:dollars?|usd|euros?|pounds?)\b|\b(?:usd|eur|gbp)\s*\d|(?<!\bno (?:admission |entrance |entry |registration )?)\b(?:donations?|fees?|suggested|per person|tickets? (?:are|cost))\b/i;
// "Free" (or a price) about something else that the sentence named first:
// "refreshments are free of charge", "parking is $5".
const NOT_ADMISSION =
  /\b(?:parking|refreshments?|snacks?|food|coffee|tea|drinks?|wi-?fi|shuttle|childcare|materials|supplies|gifts?|giveaways?|samples?|t-?shirts?|lunch|breakfast|dinner|pizza|books?|museum admission|raffle|estacionamiento|aparcamiento|refrigerios|bocadillos|comida|bebidas|materiales)\b[^.!?;]*$/i;
// A free or no-cost statement for one group only: "members free", "free
// for kids under 12", "no charge for members". With a price, the cost
// depends on who comes; it is left for a person to read.
const GROUP_FREE =
  /\b(?:free|no (?:charge|cost)|gratis)\b[^.;]{0,20}?\b(?:for|to|para)\s+(?:the\s+)?(?:members?|kids|children|child|seniors?|students?|residents?|veterans?|ages?|those|anyone|teens?|babies|infants|toddlers|under|miembros|niños)\b|\b(?:members?|kids|children|seniors?|students?|residents?|veterans?|teens?|babies|infants|toddlers|under \d+s?)\b[^.;]{0,15}?\b(?:free|no charge|no cost|gratis)\b/i;

// Stated prices. One price for taking part fills an empty cost ("Tickets
// are $15.") and corrects a source's default ("Free" for every event of a
// source whose description says "Tickets are $45").
const AMOUNT = /[$€£]\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:[.,]\d{2})?(?:\s*[-–—]\s*[$€£]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:[.,]\d{2})?)?(?!\d)/g;
// Amounts that are not the price of taking part.
const NOT_PRICE_BEFORE =
  /\b(?:raised?|raising|prizes?|win|wins|winning|winners?|worth|valued?|value of|gift cards?|grants?|scholarships?|budget(?:ed)?|awards?|jackpot|up to|save|saving|savings|discount(?:ed)?|goal|donate|donated|donations?|sponsor(?:ship)?s?|pledges?|bills?|coins?|income|incomes|salary|wages?|earning|earn|earns|rebates?|credits?|refunds?|deposits?|fines?|penalty|bond|loans?|taxes|levy|cost the (?:town|village|city|county|district)|wrapped|bring|households?)\b[^.!?;]*$/i;
const NOT_PRICE_AFTER =
  /^\s*(?:off\b|million\b|billion\b|or less\b|or more\b|and under\b|and below\b|gift\b|gifts\b|gift cards?\b|(?:first |second |third |grand |top )?prizes?\b|in prizes\b|value\b|worth\b|raised\b|grant\b|scholarship\b|budget\b|deposit\b|refund\b|fine\b|donation\b|suggested donation\b|donation suggested\b|for (?:the )?(?:parking|snacks?|food|lunch|dinner|breakfast|t-?shirts?|books?|raffle|refreshments|drinks|meals?|bus|shuttle)\b|parking\b|table fee\b|vendor fee\b|booth fee\b)/i;
// A price needs a word that makes it the cost of taking part.
const COST_WORD =
  /\b(?:tickets?|admission|entry|entrance|cost|costs|fee|fees|price|prices|priced|cover|per (?:person|child|adult|family|couple|class|session|week|participant|player|team|car|household)|at the door|in advance|tuition|charge|pay|registration|adults?|children|child|kids?|seniors?|students?|members?|non-?members?|residents?|non-?residents?|each|a head|includ(?:es|ed|ing)|precio|costo|entrada|boletos?)\b|\/\s*person\b/i;
// A price that changes: "Early bird tickets $10", "$15 until Friday".
const EARLY_BIRD = /\bearly[- ]?bird\b|\b(?:price|prices|tickets?) (?:go|goes|increase|increases|rise|rises) (?:up|to)\b/i;
// Fees paid by sellers, exhibitors or sponsors, not by those who attend.
const SELLER = /\b(?:vendors?|tables?|booths?|exhibitors?|sponsors?|sponsorships?|advertis\w*|crafters?)\b/i;

// ------------------------------------------------------------------ ages

function gradeAge(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "k" || s === "kindergarten") return 5;
  const n = parseInt(s, 10);
  return Number.isInteger(n) && n >= 1 && n <= 12 ? n + 5 : null;
}
const AGES = [
  [/\bages? (\d{1,2}) ?(?:-|–|—|to|through) ?(\d{1,2})\b/gi, (m) => [+m[1], +m[2]]],
  [/\bages? (\d{1,2}) ?(?:\+|and (?:up|older|over)\b)/gi, (m) => [+m[1], null]],
  [
    /\bgrades? (k|kindergarten|\d{1,2})(?:st|nd|rd|th)? ?(?:-|–|—|to|through) ?(k|kindergarten|\d{1,2})(?:st|nd|rd|th)?\b(?!\s*%)/gi,
    (m) => {
      const a = gradeAge(m[1]),
        b = gradeAge(m[2]);
      return a != null && b != null && a <= b ? [a, b + 1] : null;
    },
  ],
  [/\b(?:for )?all ages\b(?!\s*\d)/gi, () => [null, null]],
  [/\badults?[ -]only\b/gi, () => [18, null]],
  [/\bfor (?:children|kids) (?:under|younger than) (\d{1,2})\b/gi, (m) => (+m[1] > 0 && +m[1] <= 18 ? [0, +m[1] - 1] : null)],
];
// "Ages 6-10: $5", "children under 5 free", "ages 12 and up must be with an
// adult", "$5 for ages 65+", "Seniors (ages 65+) get in free", "Not for ages
// 6-10": about prices or rules, not who the event is for.
const PRICE_CLAUSE =
  /\bfree\b|[$€£]|\bdiscount|\bprices?\b|\bhalf\b|\bget in\b|\bnot for\b|\bcost/i;
function clauseOf(text, index, length) {
  const before = text.slice(0, index),
    after = text.slice(index + length);
  const a = Math.max(...[".", ";", "!", "?", "\n"].map((c) => before.lastIndexOf(c))) + 1;
  const ends = [".", ";", "!", "?", "\n"].map((c) => after.indexOf(c)).filter((i) => i >= 0);
  return text.slice(a, index + length + (ends.length ? Math.min(...ends) : after.length));
}
// Ages of someone else than those the event is for: "parents of children
// ages 5-10 can visit the craft room", "grandchildren ages 3-12 are welcome
// too" on an event for older adults.
const AGE_AROUND_AFTER =
  /^[\s:,-]*(?:[$€£]|\d+\s*(?:dollars?)|free\b|half\b|must\b|should\b|need\b|are free\b|get in\b|admitted\b|eat\b|pay\b|accompanied\b|(?:are|is) (?:also )?welcome too\b|(?:are|is) also welcome\b|welcome too\b|can (?:visit|come|join|attend|go|wait|stay|play)\b|may (?:visit|come|join|attend|wait|stay|play)\b)/i;
// ("Over 500 members ages 60 and up": a count of people, not the event's
// ages.)
const AGE_AROUND_BEFORE =
  /(?:\b(?:over|more than|nearly|almost|about|around|some|\d[\d,]*\+?)\s+(?:\d[\d,]*\s+)?(?:members|people|residents|participants|seniors|families|households|students|volunteers|veterans|patrons|readers|neighbors|neighbours)|[$€£]\s*\d+(?:\.\d{2})?|\bfree|\bhalf[ -]price|\bdiscount|\badmission|\bprice|\btickets?|\b(?:parents?|grandparents?|caregivers?|guardians?|families|siblings) of (?:children|kids)?|\b(?:grandchildren|grandkids|siblings|younger siblings|older siblings|brothers and sisters))[\s:,-]*$/i;

// ------------------------------------------------------- registration

// Wording that says registration is not needed; any of it means "required"
// cannot be trusted either.
const REQ_LABEL =
  /\brequired\s*:\s*(?:pre-?|advance\s+)?(?:registration|preregistration|rsvp|sign[- ]?up|tickets?)\b/i;
const NO_REGISTRATION =
  /\bno (?:pre-?|advance )?registration\b|\b(?:registration|sign[- ]?ups?|rsvps?|reservations?|tickets?)\b[^.]{0,30}\bnot (?:required|needed|necessary|mandatory)\b|\bdrop[ -]in\b|\bno need to (?:pre-?)?(?:register|sign up|rsvp)\b|\bno (?:se )?requiere\b|\bsin (?:inscripci[oó]n|registro)\b/i;
// Registration that exists, though not asked for here: "registration
// closes when we are full", "space is limited".
const SIGNUP_EXISTS =
  /\b(?:registration|sign[- ]?ups?|enrollment) (?:closes|ends|is limited|deadline|fills|is first come)\b|\b(?:space|spots|seats|places) (?:is|are) limited\b|\bwhen (?:we are|we're|it is|it's) full\b/i;
// Registration that is asked for but not needed.
const OPTIONAL_REGISTRATION =
  /\b(?:registration|registering|pre-?registration|sign[- ]?ups?|rsvps?|reservations?|appointments?)\b[^.]{0,20}?\b(?:encouraged|recommended|optional|suggested|appreciated|preferred|requested|welcome)\b|\b(?:encouraged|recommended|suggested) to (?:pre-?)?(?:register|sign up|rsvp)\b/i;
// Any request to sign up, even for one part only ("please register for the
// lunch"): with one, "drop in" is not said of the whole event.
// "No registration needed for the talk; sign up for the lunch", "To sign
// up, call ...": a request to sign up, at the start of a clause.
const ANY_SIGNUP =
  /(?:^|[.;:!?]\s*|\n\s*)(?:please\s+|to\s+)?(?:pre-?)?(?:register|sign up|rsvp|reserve)\b(?![^.;!?]{0,30}\b(?:appreciated|encouraged|recommended|optional|preferred|suggested|welcome)\b)|\b(?:please|must|(?<!\bno |\bnot |n['’]t |\bdont )need to|be sure to|should) (?:pre-?)?(?:register|sign up|rsvp|reserve)\b|(?<!\bno (?:pre-?|advance )?)\b(?:registration|reservations?|tickets?|rsvp|sign[- ]?ups?) (?:is |are )?(?:required|necessary|mandatory)\b/i;

// --------------------------------------------------------------- setting

// Online when the text says so plainly ("(Virtual)" in the title, "online
// only", "held on Zoom", "webinar") and nothing says "in person", "hybrid"
// or a recording watched together; weaker wording ("join us on Zoom")
// counts only when nothing names a place to attend.
const NOT_ONLINE_AT_ALL =
  /\bin[ -]person\b|\bhybrid\b|\bpresencial(?:mente)?\b|\ben persona\b|\bnot (?:a |an )?(?:virtual|online|zoom)\b|\bno (?:longer )?(?:virtual|online|on zoom)\b|\b(?:also|or) (?:at|in) (?:the|our)\b/i;
// Watching a recording or a stream together in a room.
const WATCH_TOGETHER =
  /\bwatch[ -]part(?:y|ies)\b|\bwatch (?:it |them |the \w+ )?together\b|\b(?:pre-?)?recorded\b|\brecording of\b|\breplay\b/i;
// Both ways stated: on Zoom and at the library, in person or online.
const HYBRID =
  /\bhybrid\b|\bin[ -]person (?:and|or|&|\/) (?:online|virtual(?:ly)?|on zoom|via zoom|on teams)\b|\b(?:online|virtual(?:ly)?|on zoom|via zoom) (?:and|or|&|\/) in[ -]person\b|\b(?:on zoom|via zoom|online|virtually) (?:and|or) (?:at|in) (?:the|our)\b|\b(?:at|in) (?:the|our) [^.;]{0,40}?\b(?:and|or|also) (?:on zoom|via zoom|online|virtually)\b|\balso (?:available |offered |streamed |shown )?(?:on zoom|via zoom|online|virtually|streamed|livestreamed|on (?:youtube|facebook))\b|\bvirtual y presencial\b|\bpresencial y virtual\b|\b(?:en persona|presencial) (?:o|y) (?:virtual|en l[ií]nea|por zoom)\b/i;
// "This talk is hybrid.", "Hybrid meeting: attend at the hall or online.":
// said of the event itself (not "hybrid cars", "hybrid tea roses").
const HYBRID_EVENT =
  /\b(?:is|will be|are|being) hybrid\b|\bhybrid (?:meeting|meetings|event|events|session|sessions|program|programs|class|classes|format|talk|lecture|workshop|webinar|presentation|gathering|service|services|worship|discussion|book club|forum|hearing|panel)\b|\(\s*hybrid\s*\)|^\s*hybrid\s*[:\-–]/i;
// A place to attend, a stream of an in-person event, a second way to take
// part, or a negation: weak online wording does not count then.
const NOT_ONLY_ONLINE =
  /\bin[ -]person\b|\bhybrid\b|\bstream(?:ed|ing)?\b|\blive ?stream|\bwatch (?:it )?on\b|\b(?:also|or|and)\b[^.]{0,20}\b(?:on zoom|online|virtually|via zoom)\b|\b(?:attend|held|meet|meets|gather)\b[^.]{0,30}\b(?:at|in)\b|\b(?:hall|center|centre|library|room|building|park|church|school|museum|gym|auditorium|campus|street|avenue|road|floor)\b|\bnot (?:a |an )?(?:virtual|online|zoom)\b|\bno zoom\b/i;
// A place to attend in person, next to a meeting link: the event is hybrid.
const PLACE =
  /\bin[ -]person\b|\bhybrid\b|\b(?:at|in) (?:the|our) [^.;]{0,40}?\b(?:hall|center|centre|library|room|building|park|church|school|museum|gym|auditorium|campus|lab|branch|lobby|chapel|theater|theatre)\b|\bpresencial\b|\ben persona\b/i;
// A place named with "at" and no article: "Join at Riverton Town Hall or online".
const NAMED_PLACE =
  /\b(?:[Aa]t|[Ii]n) (?:[A-Z][\w'’.-]*\s+){0,4}(?:Hall|Library|Center|Centre|Room|Church|School|Park|Museum|House|Theater|Theatre|Gym|Auditorium|Building|Cafe|Café|Studio|Club|Lodge|Inn|Barn|Pavilion|Chapel|Temple|Synagogue|Mosque|Arena|Field|Commons|Branch|Lobby)\b/;
// Story of a book or a film: "the novel follows two strangers who meet on
// Zoom".
const PLOT =
  /\b(?:novel|novels|plot|characters?|protagonist|heroine|hero|follows|memoir|tells the story|story of|strangers|romance|thriller|mystery novel|film follows|book follows)\b/i;

// Outdoors: anything indoors, online or a rain plan leaves it for a person
// to read. A hike in a talk or a meeting room is not outdoors.
const NOT_OUTDOORS =
  /\bindoors?\b|\binside\b|\bvirtual(?:ly)?\b|\bon zoom\b|\bonline\b|\brain (?:location|site|plan)\b|\bmoves? (?:in|indoors)\b|\bin case of (?:rain|bad weather|inclement weather)\b|\bif it rains\b(?![,;]?\s+(?:we|it|the (?:event|program|walk|hike|concert|movie|film|show))\s+(?:will\s+|'ll\s+|’ll\s+|may\s+|might\s+)?(?:be\s+)?(?:reschedul|cancel|postpon))|\binclement weather\b|\botherwise\b|\bif the weather\b|\bweather (?:allowing|depending)\b|\bdepending on the weather\b/i;
const TALK_OR_ROOM =
  /\b(?:talk|lecture|presentation|slideshow|slide show|meeting|planning|film|movie|discussion|safety|club meeting|workshop|class|seminar|webinar|book)\b|\b(?:in|inside) (?:the|our|a) [\w'’ -]{0,30}?\b(?:room|auditorium|gym|gymnasium|hall|library|lab|lobby|theater|theatre|cafeteria|classroom|building|center|centre|studio|chapel|church|museum|branch|lounge)\b/i;
const OUTDOOR_PLACE =
  /\b(?:park|preserve|sanctuary|conservancy|reservation|farm|trails?|trailhead|woods|forest|marsh(?:es|lands?)?|wetlands?|refuge|shore|beach|lake|pond|reservoir|meadows?|gardens?|arboretum|orchard|grounds|parking lot|outdoors?)\b/i;
const NOT_INDOORS =
  /\boutdoors?\b|\boutside\b|\brain\b|\bweather\b|\bonline\b|\bvirtual(?:ly)?\b|\bon zoom\b|\bhybrid\b|\bal aire libre\b/i;

// ------------------------------------------------------------ meeting link

// Links to where an online event is attended, by host. "meeting" and
// "stream" links say the event is online; a "video" link only with "live"
// near it; an "event" page (Facebook) only gives the address of an event
// already known to be online. Sign-up pages, recordings and home pages are
// not places to attend.
const LINK_HOSTS = [
  [/(?:^|\.)(?:zoom\.us|zoomgov\.com)$/, (u) => (/^\/(?:j|w|my|s|wc\/join)\/[^/]+/i.test(u.pathname) ? "meeting" : null)],
  [/^meet\.google\.com$/, (u) => (/^\/(?:[a-z]{3,}-[a-z]{3,}-[a-z]{3,}|lookup\/[^/]+)/i.test(u.pathname) ? "meeting" : null)],
  [/^teams\.microsoft\.com$/, (u) => (/^\/(?:l\/meetup-join|meet)\/[^/]+/i.test(u.pathname) ? "meeting" : null)],
  [/^teams\.live\.com$/, (u) => (/^\/meet\/[^/]+/i.test(u.pathname) ? "meeting" : null)],
  [/(?:^|\.)webex\.com$/, (u) => (/\/(?:meet|join)\/[^/]+|\/j\.php|\/wbxmjs\/joinservice\//i.test(u.pathname) ? "meeting" : null)],
  [/(?:^|\.)gotomeeting\.com$|^meet\.goto\.com$/, (u) => (/^\/(?:join\/)?\d{6,}\/?$|^\/[a-z0-9-]{3,}\/?$/i.test(u.pathname) && !/^\/(?:join|login|signin|pricing|features)\/?$/i.test(u.pathname) ? "meeting" : null)],
  [/(?:^|\.)gotowebinar\.com$/, (u) => (/^\/join\/[^/]+/i.test(u.pathname) ? "meeting" : null)],
  [/(?:^|\.)youtube\.com$/, (u) => (/^\/live\/[\w-]+|^\/(?:@[\w.-]+|channel\/[\w-]+|c\/[\w-]+|user\/[\w-]+)\/live\/?$/.test(u.pathname) ? "stream" : u.pathname === "/watch" && u.searchParams.get("v") ? "video" : null)],
  [/^youtu\.be$/, (u) => (/^\/[\w-]{6,}\/?$/.test(u.pathname) ? "video" : null)],
  [/(?:^|\.)facebook\.com$/, (u) => (/\/live\/?$|\/live_videos\/?|^\/watch\/live\/?/.test(u.pathname) ? "stream" : /\/videos\/\d+/.test(u.pathname) ? "video" : /^\/events\/\d+/.test(u.pathname) ? "event" : null)],
  [/^fb\.watch$/, (u) => (u.pathname.length > 2 ? "video" : null)],
  [/^fb\.me$/, (u) => (/^\/e\/[^/]+/.test(u.pathname) ? "event" : null)],
  [/(?:^|\.)twitch\.tv$/, (u) => (/^\/[A-Za-z0-9_]{3,25}\/?$/.test(u.pathname) && !/^\/(?:directory|downloads|jobs|login|signup|search|settings|subscriptions|inventory|wallet|turbo|prime|store|p)\/?$/i.test(u.pathname) ? "stream" : null)],
  [/(?:^|\.)vimeo\.com$/, (u) => (/^\/event\/\d+/.test(u.pathname) ? "stream" : null)],
];
const URL_IN_TEXT = /https?:\/\/[^\s<>"'`{}|\\^[\]]+/gi;
// "No registration needed, just join at ...": not a sign-up link.
const NO_SIGNUP = /\bno (?:need to |advance |pre-?)?(?:register|registration|sign[ -]?ups?|rsvp|tickets?)\b(?: (?:is |are )?(?:needed|necessary|required))?/gi;
const SIGNUP_BEFORE = /\b(?:register|registration|sign[ -]?up|rsvp|reserve|tickets?|apply|enroll|wait ?list|waiting list)\b[^.!?]*$/i;
const PAST = /\b(?:recording|recordings|recorded|replay|watch again|missed|last (?:year|month|week|season|time)|previous|previously|past|formerly|no longer|used to|old link|archive|archived|highlights|trailer|preview|teaser|moved)\b/i;
// The link's own sentence speaks of another session or time, a waitlist,
// a channel or page to follow, or says the link does not work: it is not
// the way into this event now.
const NOT_THIS_TIME =
  /\b(?:next|upcoming|future|following|later|other|another|alternate) (?:session|sessions|meeting|meetings|class|classes|livestream|livestreams|stream|streams|event|events|program|programs|week|month|time|date|dates)\b|\b(?:january|february|march|april|june|july|august|september|october|november|december|spring|summer|fall|autumn|winter) (?:session|sessions|meeting|meetings|class|classes|program|programs|livestream|event|events)\b|\bwait[ -]?list\b|\bwaiting list\b|\bchannel\b|\bsubscribe\b|\bfollow (?:us|our|along)\b|\b(?:our|the|their|organizer'?s|organiser'?s) (?:page|website|web site|home ?page|profile)\b|\bvisit (?:us|our)\b|\bnot (?:be )?(?:used|active|valid|working|in use|available)\b|\b(?:inactive|expired|disabled)\b|\balso (?:this|next|coming|on|happening|upcoming)\b|\bsee also\b|\b(?:more|other) events\b/i;
// Another part or session of a series ("Part 2 on December 17 will be
// online"), unless the title names the same one.
const PART = /\b(?:part|session|week|class|day|night) (\d{1,2}|one|two|three|four|five|six|i{1,3}|iv|v)\b/i;
// A date in the link's sentence that is not the event's.
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DATE_IN = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/i;
function otherDate(sentence, date) {
  const m = DATE_IN.exec(sentence),
    d = /^\d{4}-(\d\d)-(\d\d)/.exec(String(date || ""));
  if (!m || !d) return false;
  return MONTHS.indexOf(m[1].toLowerCase()) + 1 !== +d[1] || +m[2] !== +d[2];
}
// A page that streams whatever the organizer streams (a channel's live
// page): the way in only when its sentence says to watch or join.
const CHANNEL_PAGE = /^https:\/\/(?:www\.)?(?:youtube\.com\/(?:@[\w.-]+|channel\/[\w-]+|c\/[\w-]+|user\/[\w-]+)\/live\/?$|facebook\.com\/[^/]+\/live\/?$|twitch\.tv\/)/i;
const ATTEND = /\b(?:join|joining|attend|attending|watch|watching|tune in|stream|streamed|streaming|livestream|live|participate|here)\b/i;
const LIVE = /\b(?:live|livestream|live-stream|live stream|streamed|streaming|stream|tune in|watch along|join (?:us )?(?:online|virtually|live))\b/i;
// The text says the event is not attended online.
const NOT_ONLINE_TEXT =
  /\bnot (?:be )?(?:held |available |offered |streamed |broadcast )?(?:online|virtually|on zoom|streamed|livestreamed)\b|\bno (?:zoom|virtual option|livestream|live stream|online option)\b|\bin[ -]person only\b|\bwill not be (?:streamed|livestreamed|recorded|online|on zoom|available online)\b/i;

function linkKind(raw, hosts) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  // The organizer's home page is not a place to attend.
  if ((u.pathname === "/" || u.pathname === "") && !u.search) return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  for (const h of hosts || []) if (host === h || host.endsWith("." + h)) return "meeting";
  for (const [re, kind] of LINK_HOSTS) if (re.test(host)) return kind(u);
  return "other";
}
function trimLink(s) {
  return s.replace(/[.,;:!?)\]'"’”]+$/, "");
}
// The address as it may be stored and shown: https, nothing that could end
// an attribute or a line.
const SAFE_LINK = /^https:\/\/[^\s"'<>`\\]+$/;
// The link where an online event is attended, from the listing's location
// or the event's own words: { url, evidence, from } or null. url is the
// address exactly as published. evidence: the link itself says the event is
// online (a meeting or a live stream).
function linkFrom(e, hosts) {
  const location = String(e.location || "").trim();
  // The listing's location is a link: the place to attend.
  const at = location.match(/^https:\/\/\S+$/i) ? [location] : location.match(URL_IN_TEXT) || [];
  for (const raw of at) {
    const url = trimLink(raw),
      kind = linkKind(url, hosts);
    if (!kind || !SAFE_LINK.test(url)) continue;
    return { url, evidence: kind === "meeting" || kind === "stream" || kind === "video", from: "location" };
  }
  for (const [from, text] of [
    ["title", String(e.title || "")],
    ["description", String(e.description || "").slice(0, words.TEXT_READ)],
  ]) {
    if (NOT_ONLINE_TEXT.test(text)) continue;
    for (const m of text.matchAll(URL_IN_TEXT)) {
      const url = trimLink(m[0]),
        kind = linkKind(url, hosts);
      if (!kind || kind === "other") continue;
      const sentence = clauseOf(text, m.index, m[0].length).replace(URL_IN_TEXT, " ");
      const before = text.slice(Math.max(0, m.index - 80), m.index);
      // The way into this event now: not another time or session, a
      // waitlist, a channel to follow, a link no longer used.
      if (PAST.test(sentence) || NOT_THIS_TIME.test(sentence) || SIGNUP_BEFORE.test(before.split(/[.!?]\s/).pop().replace(NO_SIGNUP, " "))) continue;
      const part = PART.exec(sentence);
      if ((part && !new RegExp(`\\b${part[0].replace(/\s+/, "\\s+")}\\b`, "i").test(String(e.title || ""))) || otherDate(sentence, e.date)) continue;
      // "We will not use https://...": negated in the same phrase ("No
      // registration needed, just join at https://..." is not).
      if (/\b(?:not|never|no longer)\b[^,:;]*$/i.test(before.split(/[.!?;]\s/).pop())) continue;
      if (kind === "video" && !LIVE.test(sentence)) continue;
      // A live page named as a resource ("online resources at ...") is not
      // the way into this event: its sentence says to watch or join.
      if (kind === "stream" && !ATTEND.test(sentence)) continue;
      if (CHANNEL_PAGE.test(url) && !ATTEND.test(sentence)) continue;
      if (!SAFE_LINK.test(url)) continue;
      return { url, evidence: kind !== "event", from };
    }
  }
  return null;
}

const SIGNUP_HOSTS =
  /(?:^|\.)(?:eventbrite\.com|ticketmaster\.com|livenation\.com|spektrix\.com|simpletix\.com|signupgenius\.com|forms\.gle|givebutter\.com|zeffy\.com|exploretock\.com|dice\.fm|brownpapertickets\.com|recdesk\.com|civicrec\.com|activecommunities\.com|showclix\.com|ovationtix\.com|etix\.com|axs\.com|seetickets\.us|seetickets\.com|ticketleap\.com|eventcreate\.com|lu\.ma|partiful\.com)$|^docs\.google\.com$/i;
const SIGNUP_NO_NEWSLETTER =
  /\b(?:newsletter|mailing list|email list|updates|reminders|donate|donation|sponsor|volunteer|unsubscribe)\b/i;
function signupLinkFrom(e, hosts) {
  const text = String(e.description || "").slice(0, words.TEXT_READ);
  if (!text || !text.includes("https://")) return null;
  for (const m of text.matchAll(URL_IN_TEXT)) {
    const url = trimLink(m[0]);
    if (!SAFE_LINK.test(url)) continue;
    let u;
    try {
      u = new URL(url);
    } catch {
      continue;
    }
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (linkKind(url, hosts) === "meeting" || linkKind(url, hosts) === "stream") continue;
    const isSignupHost =
      SIGNUP_HOSTS.test(host) && (host !== "docs.google.com" || /^\/forms\//i.test(u.pathname));
    const clause = clauseOf(text, m.index, m[0].length).replace(URL_IN_TEXT, " ");
    const before = text.slice(Math.max(0, m.index - 80), m.index).split(/[.!?]\s/).pop();
    if (PAST.test(clause) || NOT_THIS_TIME.test(clause) || SIGNUP_NO_NEWSLETTER.test(clause)) continue;
    const isSignupCue =
      SIGNUP_BEFORE.test(before.replace(NO_SIGNUP, " ")) ||
      /\/(?:register|registration|tickets?|rsvp|sign-?up)\b/i.test(u.pathname);
    if (isSignupHost || isSignupCue) return url;
  }
  return null;
}

// ------------------------------------------------------------- reading

const kept = (matches, tag, lists) =>
  matches.filter((m) => m.tag === tag && !m.negated && !m.other_time && (!lists || lists.includes(m.list)));
const STRONG = ["title", "text", "alone", "lead"];

// Returns the facts the text states: { cost, ages, age_min, age_max,
// registration, setting }, each only when stated without doubt. cost is
// only ever "Free" here; price is the one stated price (as printed), priced
// says a price for taking part is stated, dropIn that no registration is
// needed, hybrid that the event is held both online and in person (the
// setting "hybrid"; setting itself stays empty then).
// options: { vocabulary (tagwords.compile), matches (tagwords.read),
// link (from linkFrom) }.
function factsFrom(title, description, options = {}) {
  const t = String(title || ""),
    d = String(description || "");
  const text = (t + ". " + d).replace(/\s+/g, " ").slice(0, words.TEXT_READ);
  const matches = options.matches || words.read(t, d, options.vocabulary);
  const source = (m) => (m.in === "title" ? t : d);
  const out = {};

  // Prices for taking part, not for parking, food, prizes or the like.
  const costs = new Set(),
    counted = [],
    others = [];
  for (const m of text.matchAll(AMOUNT)) {
    const sentence = clauseOf(text, m.index, m[0].length);
    const before = text.slice(Math.max(0, m.index - 50), m.index).split(/[.!?;]\s/).pop(),
      after = text.slice(m.index + m[0].length, m.index + m[0].length + 50).split(/[.!?;]\s/)[0];
    if (NOT_ADMISSION.test(before) || NOT_PRICE_BEFORE.test(before) || NOT_PRICE_AFTER.test(after) || SELLER.test(sentence)) continue;
    if (!COST_WORD.test(before + " " + after)) {
      others.push(m);
      continue;
    }
    costs.add(m[0].replace(/\s+/g, ""));
    counted.push(m);
  }
  // Another amount in the sentence of a price is another price of the
  // same thing: "Early bird tickets $10 until Dec 1; $15 after."
  const sameSentence = (a, b) => !/[.!?](?:\s|$)/.test(text.slice(Math.min(a, b), Math.max(a, b)));
  for (const m of others) if (counted.some((c) => sameSentence(c.index, m.index))) costs.add(m[0].replace(/\s+/g, ""));
  const free = kept(matches, "free", STRONG).filter(
    (m) => !NOT_ADMISSION.test(source(m).slice(Math.max(0, m.start - 40), m.start)),
  );
  if (!PRICE.test(text) && free.length) out.cost = "Free";

  const ages = [];
  for (const [re, read] of AGES)
    for (const m of text.matchAll(re)) {
      const before = text.slice(Math.max(0, m.index - 40), m.index),
        after = text.slice(m.index + m[0].length, m.index + m[0].length + 40);
      if (
        AGE_AROUND_AFTER.test(after) ||
        AGE_AROUND_BEFORE.test(before) ||
        /\b(?:not|never|no longer|unsuitable|inappropriate|not (?:suitable|recommended|appropriate|intended|ideal|meant|open|available|geared))\s*$/i.test(before) ||
        PRICE_CLAUSE.test(clauseOf(text, m.index, m[0].length)) ||
        // "Seniors (ages 65+)": a note on a group, not the event's ages.
        /\b[a-z]+s?\s*\(\s*$/i.test(before)
      )
        continue;
      const range = read(m);
      if (!range) continue;
      const [min, max] = range;
      if ((min ?? 0) > (max ?? 120) || (max ?? 0) > 120) continue;
      ages.push({ text: m[0].trim(), min, max });
    }
  // One clear statement only. Two different ones ("ages 3-5 ... ages 6-10")
  // are left for a person to read.
  const distinct = [...new Map(ages.map((a) => [a.min + "-" + a.max, a])).values()];
  if (distinct.length === 1) {
    const a = distinct[0];
    out.ages = [a.text.charAt(0).toUpperCase() + a.text.slice(1)];
    out.age_min = a.min;
    out.age_max = a.max;
  }

  if (
    (kept(matches, "sign-up required", STRONG).length || REQ_LABEL.test(text)) &&
    !NO_REGISTRATION.test(text) &&
    !OPTIONAL_REGISTRATION.test(text)
  )
    out.registration = "required";
  // "This workshop is now full", "Sold out": the sign-up is closed.
  if (kept(matches, "sign-up closed", STRONG).length) out.registration = "closed";

  const setting = settingFrom(matches, text, options.link, options.location);
  if (setting === "hybrid") out.hybrid = true;
  else if (setting) out.setting = setting;

  if (costs.size) out.priced = true;
  // One price only, and nothing free besides: "Free admission; tickets $10
  // at the door for the late show" is left for a person to read.
  if (costs.size === 1 && !GROUP_FREE.test(text) && !free.length && !EARLY_BIRD.test(text)) out.price = [...costs][0];
  // Drop-in only when nothing at all asks people to sign up.
  if (kept(matches, "drop-in", STRONG).length && !out.registration && !ANY_SIGNUP.test(text) && !SIGNUP_EXISTS.test(text)) out.dropIn = true;
  return out;
}

// "online", "hybrid" (in person and online), "outdoors", "indoors" or
// undefined.
function settingFrom(matches, text, link, location) {
  const hybrid = HYBRID.test(text);
  if (HYBRID_EVENT.test(text) && !/\bnot (?:a )?hybrid\b|\bno longer hybrid\b/i.test(text)) return "hybrid";
  if (kept(matches, "online", ["title", "text", "alone", "start"]).length && !WATCH_TOGETHER.test(text))
    return hybrid ? "hybrid" : NOT_ONLINE_AT_ALL.test(text) ? undefined : "online";
  if (link && link.evidence && !WATCH_TOGETHER.test(text)) return hybrid || PLACE.test(text) || NAMED_PLACE.test(text) ? "hybrid" : "online";
  const weak = kept(matches, "online", ["weak"]);
  if (weak.length && hybrid && !WATCH_TOGETHER.test(text)) return "hybrid";
  if (
    weak.length &&
    !NOT_ONLY_ONLINE.test(text) &&
    !WATCH_TOGETHER.test(text) &&
    !weak.every((m) => PLOT.test(clauseOf(text, text.indexOf(m.words), m.words.length)))
  )
    return "online";
  // Both ways stated plainly ("Virtual y presencial.", "in person or on
  // Zoom"), with no other word for online: hybrid. ("Hybrid" alone may be
  // a rose or a car.)
  if (hybrid && HYBRID.test(text.replace(/\bhybrid\b/gi, " ")) && !WATCH_TOGETHER.test(text)) return "hybrid";
  if (hybrid) return undefined;
  if (kept(matches, "outdoors", ["title", "text", "alone"]).length && !NOT_OUTDOORS.test(text)) return "outdoors";
  const weakOut = kept(matches, "outdoors", ["weak"]);
  if (
    weakOut.length &&
    !NOT_OUTDOORS.test(text) &&
    !TALK_OR_ROOM.test(text) &&
    // A "bird walk" or "guided walk" is outdoors at an outdoor place, named
    // in the text or the location (a walk may be in a mall or a museum).
    (!weakOut.every((m) => /\bwalks?\b/i.test(m.words)) || OUTDOOR_PLACE.test(text + " " + String(location || "")))
  )
    return "outdoors";
  if (kept(matches, "indoors").length && !NOT_INDOORS.test(text)) return "indoors";
  return undefined;
}

// Field names a person can list in `not_inferred` (and "tags:<topic>"):
// the description must not fill them again.
const INFERABLE = ["cost", "ages", "registration", "registration_url", "setting", "online_url", "tags"];

// Fills empty fields of an event from its own words. Returns the event
// itself when nothing changes, otherwise a copy with `from_description`
// listing the fields that were filled (and `tags_from_description` the
// topics added to its tags).
// Fields the collector filled from a source's `defaults` (listed in
// `from_defaults`) are open too: a fact the event's own words state plainly
// replaces them ("Free" for the whole source, "Tickets are $45" here).
// Topics read from the words are added to the event's own tags, for
// collected events only.
// options.vocabulary: the site's vocabulary (tagwords.compile); built-in
// when absent.
function fill(e, options = {}) {
  if (!e || typeof e !== "object") return e;
  const vocabulary = options.vocabulary || options.topics || null;
  const defaults = new Set(Array.isArray(e.from_defaults) ? e.from_defaults : []);
  const no = new Set(Array.isArray(e.not_inferred) ? e.not_inferred : []);
  const ages = Array.isArray(e.ages) ? e.ages : [];
  const ownTags = Array.isArray(e.tags) ? e.tags : [];
  // Ages that only repeat a default audience are the default too.
  const agesGiven =
    (ages.length &&
      !defaults.has("ages") &&
      !(
        defaults.has("audience") &&
        ages.length === 1 &&
        String(ages[0]).trim() === String(e.audience || "").trim()
      )) ||
    (e.audience && !defaults.has("audience")) ||
    (e.age_min != null && !defaults.has("age_min") && !defaults.has("ages")) ||
    (e.age_max != null && !defaults.has("age_max") && !defaults.has("ages"));
  const open = {
    cost: (!String(e.cost || "").trim() || defaults.has("cost")) && !no.has("cost"),
    ages: !agesGiven && !no.has("ages"),
    registration:
      (!e.registration || e.registration === "unknown" || defaults.has("registration")) && !no.has("registration"),
    setting: (!e.setting || e.setting === "unknown" || defaults.has("setting")) && !no.has("setting"),
    online_url: !String(e.online_url || "").trim() && !no.has("online_url"),
    registration_url: !String(e.registration_url || "").trim() && !no.has("registration_url"),
    // Collected events only: a member writes the listing and its tags
    // themselves, and a meeting agenda names many subjects that are not
    // what the meeting is.
    tags:
      e.category !== "government" &&
      !!e.source_key &&
      e.source_key !== "community" &&
      !no.has("tags") &&
      ownTags.length < words.MAX_TAGS,
  };
  if (!Object.values(open).some(Boolean) && !options.kinds) return e;
  const v = vocabulary || words.compile(null);
  // The event's own venue (its location, an organizer that is a place):
  // its name in the words gives no topic.
  const matches = words.read(e.title, e.description, v, words.whereOf(e));
  // A link the source or the event's page gave is the way in, and says the
  // event is attended online; otherwise one found in the text.
  const stated = String(e.online_url || "").trim();
  const link = stated
    ? { url: stated, evidence: true, from: "source" }
    : open.online_url || open.setting
      ? linkFrom(e, v.meeting_hosts)
      : null;
  const facts = factsFrom(e.title, e.description, { matches, link: no.has("online_url") ? null : link, location: e.location });
  const out = { ...e },
    filled = [];
  if (open.cost) {
    // Free, or the one stated price. A price anywhere in the text means
    // the text is not taken as free. Prices for different people, or a
    // price besides a free group: the default is wrong and the cost
    // unclear, so it becomes empty (not provided).
    const value = facts.cost || facts.price || (defaults.has("cost") && facts.priced ? "" : null);
    if (value !== null && value !== (e.cost || "")) {
      out.cost = value;
      filled.push("cost");
    }
  }
  let boundsFilled = false;
  // Do not derive a tight numeric cap when other broader age groups
  // ("Teens", "Adults", "Seniors", "Families", "All ages") are also stated.
  const BROADER_AUDIENCE = /\b(?:adults?|seniors?|teens?|teenagers?|families|family|all ages|everyone)\b/i;
  if (open.ages && facts.ages) {
    out.ages = facts.ages;
    out.age_min = facts.age_min;
    out.age_max = facts.age_max;
    if (defaults.has("audience")) out.audience = "";
    filled.push("ages");
  } else if (
    ages.length &&
    e.age_min == null &&
    e.age_max == null &&
    !no.has("ages")
  ) {
    // Source gave an age/grade label like "Big Kids (grades K-4)" or
    // "Little Kids (ages 0-5)" without numeric bounds: derive age_min/age_max
    // ONLY when no other broader audience group (Teens, Adults, Families...)
    // is listed alongside it, so multi-audience events never get capped.
    const bounds = [];
    let hasOtherAudience = false;
    for (const item of ages) {
      const s = String(item || "");
      let matchedHere = false;
      for (const [re, read] of AGES.slice(0, 3)) {
        for (const m of s.matchAll(re)) {
          const range = read(m);
          if (range && (range[0] != null || range[1] != null)) {
            bounds.push(range);
            matchedHere = true;
          }
        }
      }
      if (!matchedHere && BROADER_AUDIENCE.test(s)) hasOtherAudience = true;
    }
    const distinct = [...new Map(bounds.map((b) => [b[0] + "-" + b[1], b])).values()];
    if (distinct.length === 1 && !hasOtherAudience) {
      out.age_min = distinct[0][0];
      out.age_max = distinct[0][1];
      boundsFilled = true;
    }
  }
  if (open.registration) {
    const value = facts.registration || (facts.dropIn ? "drop-in" : "");
    if (value && value !== e.registration) {
      out.registration = value;
      filled.push("registration");
    }
  }
  const setting = facts.hybrid ? "hybrid" : facts.setting;
  if (open.setting && setting && setting !== e.setting) {
    out.setting = setting;
    filled.push("setting");
  }
  if (open.online_url && link && !stated && SAFE_LINK.test(link.url) && ["online", "hybrid"].includes(out.setting)) {
    out.online_url = link.url;
    filled.push("online_url");
  }
  if (open.registration_url) {
    const regLink = signupLinkFrom(e, v.meeting_hosts);
    if (regLink && regLink !== out.online_url) {
      out.registration_url = regLink;
      filled.push("registration_url");
    }
  }
  if (open.tags) {
    const have = new Set(ownTags.map((x) => String(x).toLowerCase()));
    const fromText = words.tagsOfText(e.title, e.description, v, matches);
    // Normalize source-provided category tags (e.g. "Live Music", "Jazz",
    // "Visual Art", "Movie") into canonical topic tags so search finds them.
    const fromOwn = ownTags.length
      ? words.tagsOfText(ownTags.join(" · "), "", v)
      : [];
    const added = [...new Set([...fromText, ...fromOwn])]
      .filter((x) => v.tags.get(x).kind === "topic" && !have.has(x) && !no.has("tags:" + x))
      .slice(0, words.MAX_TAGS - ownTags.length);
    if (added.length) {
      out.tags = [...ownTags, ...added];
      out.tags_from_description = added;
      filled.push("tags");
    }
  }
  // options.kinds: also who the event is for and what kind of place it is
  // in (web/calendar/tagwords.js), from the fields as filled and the words.
  // Always set, so the page can use them as they are.
  if (!filled.length && !boundsFilled && !options.kinds) return e;
  if (filled.length) out.from_description = filled;
  if (options.kinds) {
    const kinds = words.kindsOf(out, v, matches);
    out.audience_tags = kinds.audience;
    out.place_tags = kinds.places;
  }
  return out;
}

// Whether the event's date can change what its words give: only a link in
// the title or description whose sentence names a date (otherDate).
function readsDate(e) {
  const text = String((e && e.title) || "") + " " + String((e && e.description) || "");
  return /https?:\/\//i.test(text) && DATE_IN.test(text);
}

module.exports = { factsFrom, fill, linkFrom, readsDate, INFERABLE };
