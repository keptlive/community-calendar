"use strict";
// Search topics (docs/search-topics.md): the shipped topics on by default,
// switched off by the setting exactly as if not loaded, a topic that fails,
// topic() refusals and order, the page's scripts, a site's own topics from
// site-topics/ on the server and the page, the site check, and the example
// topic in examples/search-topic/.
// Every name and date is made up (the invented town of Riverton).
//
// Assertions compare short strings only (see search.test.cjs).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const S = require("../web/calendar/search.js");
const { checkSearch } = require("../server/calendar/site");
const { createServer } = require("../server");

const ROOT = path.join(__dirname, "..");
const WEB = path.join(ROOT, "web", "calendar");
const SEARCH = require.resolve("../web/calendar/search.js");
const EXAMPLE = path.join(ROOT, "examples", "search-topic", "trash-pickup.js");
const NY = "America/New_York";
const NOW = "2026-11-30T15:00:00Z"; // Monday Nov 30, 10:00 in New York
// The topic files shipped (topics/), as the module and the page load them.
const SHIPPED = fs.readdirSync(path.join(WEB, "topics")).filter((f) => /^[a-z][a-z0-9-]*\.js$/.test(f)).sort();
const ALL_ON = ["school-calendar", "school-sports", "civic-meetings"];

const base = { status: "scheduled", setting: "unknown", registration: "unknown", ages: [], tags: [], cost: "", time: "", end_time: "", locality: "local", description: "" };
const school = (id, title, date, more = {}) => ({ ...base, id, title, date, end_date: date, all_day: !more.time, category: "schools", source: "Riverton School District", source_key: "schools", location: "Riverton School District", ...more });
const game = (id, title, date, time, tags) => ({ ...base, id, title, date, end_date: date, time, all_day: false, category: "schools", source: "Riverton High School Athletics", source_key: "athletics", location: /\(away\)/.test(title) ? "Away" : "Riverton High School", tags: [...tags, "school sports"] });
const town = (id, title, date, more = {}) => ({ ...base, id, title, date, end_date: date, time: "18:00", all_day: false, category: "events", source: "Riverton Recreation", source_key: "rec", location: "Riverton Community Center", ...more });
const pickup = (id, title, date) => town(id, title, date, { all_day: true, time: "", category: "town", source: "Riverton Public Works", source_key: "dpw", location: "" });
const EVENTS = [
  school("boe", "Board of Education Business Meeting", "2026-12-02", { time: "19:30" }),
  school("half", "Half Day - Students Dismissed at 11:30", "2026-12-23"),
  ...["2026-12-24", "2026-12-25", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"].map((d, i) => school("hol" + i, "NO SCHOOL - WINTER HOLIDAY", d)),
  school("last", "Final Day of Classes", "2027-06-22"),
  // Timed games with no end time: a school game is taken to run two hours.
  game("hockey", "Boys Varsity Ice Hockey vs. Lakeside (home)", "2026-12-01", "19:00", ["hockey", "boys", "varsity", "home"]),
  game("bbg", "Girls Varsity Basketball at Maple Hollow High School (away)", "2026-12-04", "18:00", ["basketball", "girls", "varsity", "away"]),
  game("bbb", "Boys Varsity Basketball vs. Lakeside (home)", "2026-12-04", "19:30", ["basketball", "boys", "varsity", "home"]),
  town("gym", "Open Gym Basketball", "2026-12-03"),
  town("craft", "Craft Morning for Kids", "2026-12-29", { time: "10:00" }),
  town("dance", "Pine Hollow Dance School Winter Recital", "2026-12-12", { time: "14:00" }),
  town("swim", "Diving Lessons at the Riverton Pool", "2026-12-05", { time: "09:00" }),
  pickup("trash1", "Trash Pickup - North Route", "2026-12-01"),
  pickup("trash2", "Trash Pickup - North Route", "2026-12-08"),
  pickup("recy1", "Recycling Collection - North Route", "2026-12-04"),
];

// One question, read and run: small values only.
function ask(mod, text, settings = {}, now = NOW) {
  const q = mod.read(text, { now, timezone: NY, settings, events: EVENTS });
  const r = mod.run(q, EVENTS);
  return {
    q,
    r,
    school: String(q.school),
    sports: q.sports ? q.sports.sports.join(",") + "/" + q.sports.genders.join(",") + (q.sports.gameOnly ? "/game" : "") : String(q.sports),
    words: q.words.join(" "),
    subjects: q.subjects.join(" "),
    corrections: q.corrections.map((c) => c.from + ">" + c.to).join(","),
    when: q.when.map((w) => w.label).join(" | "),
    ids: r.results.map((x) => x.id).join(" "),
    note: r.note,
  };
}
// The whole reading and answer as one text, without search.topics (the
// setting itself is the one thing allowed to differ).
function whole(a) {
  return JSON.stringify({ q: { ...a.q, settings: { ...a.q.settings, topics: undefined } }, r: a.r });
}
// Where two texts first differ, for a short failure message.
function firstDiff(a, b) {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `at ${i}: ${a.slice(Math.max(0, i - 60), i + 60)} | ${b.slice(Math.max(0, i - 60), i + 60)}`;
}

// A second copy of the module (its own topics), leaving the shared one alone.
function freshModule() {
  const keep = require.cache[SEARCH];
  delete require.cache[SEARCH];
  try {
    return require(SEARCH);
  } finally {
    require.cache[SEARCH] = keep;
  }
}

// The page's scripts under /calendar/assets/, in the order index.html has them.
function pageScripts() {
  const html = fs.readFileSync(path.join(WEB, "index.html"), "utf8");
  return [...html.matchAll(/<script src="\/calendar\/assets\/([^"]+)"[^>]*><\/script>/g)].map((m) => m[1]);
}

// Loads browser files into a bare context, as plain scripts: no require, no
// module, no window. Returns the context's CalendarSearch.
function browser(files, dir = WEB) {
  const ctx = vm.createContext({});
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(dir, f), "utf8"), ctx, { filename: f });
  return ctx.CalendarSearch;
}

// The page with a document: index.html's scripts from `dir` in order, then
// DOMContentLoaded, then the site's topic files search.js adds (the site
// settings as the server sends them). Resolves to CalendarSearch once ready.
// o.base: the scripts' address (o.query is added to search.js's); o.hang:
// site files that never answer (o.release(file) lets one come in later);
// o.ctx is the page.
// A script that throws is said to window first, then loads, as a browser
// does.
async function page(dir, site, files = ["search.js", ...SHIPPED.map((f) => "topics/" + f)], o = {}) {
  const ctx = vm.createContext({ CALENDAR_SITE: site, setTimeout, clearTimeout });
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(dir, f), "utf8"), ctx, { filename: f });
  const waiting = [], onWindow = [], hung = new Map();
  const base = o.base || "/calendar/assets/";
  ctx.errors = [];
  ctx.appended = [];
  ctx.addEventListener = (name, fn) => name === "error" && onWindow.push(fn);
  ctx.removeEventListener = (name, fn) => name === "error" && onWindow.splice(onWindow.indexOf(fn), 1);
  const load = (s, rel) => {
    try {
      run(rel);
    } catch (error) {
      ctx.errors.push(error.message);
      for (const fn of [...onWindow]) fn({ filename: s.src, message: "Uncaught " + error.message });
    }
    setTimeout(() => (fs.existsSync(path.join(dir, rel)) ? s.onload() : s.onerror()), 0);
  };
  ctx.document = {
    readyState: "loading",
    currentScript: null,
    createElement: () => ({}),
    addEventListener: (name, fn) => name === "DOMContentLoaded" && waiting.push(fn),
    head: {
      appendChild(s) {
        ctx.appended.push(s.src);
        const rel = s.src.slice(s.src.indexOf("/calendar/assets/") + 17);
        if ((o.hang || []).includes(rel)) hung.set(rel, () => load(s, rel));
        else load(s, rel);
      },
    },
  };
  o.release = (rel) => hung.get(rel)();
  for (const f of files) {
    ctx.document.currentScript = { src: base + f + (f === "search.js" && o.query ? o.query : "") };
    run(f);
  }
  ctx.document.currentScript = null;
  ctx.document.readyState = "interactive";
  for (const fn of waiting) fn();
  o.ctx = ctx;
  await ctx.CalendarSearch.ready;
  return ctx.CalendarSearch;
}

// A copy of the search files, the site check and given extra files, in a
// folder of its own (a site's checkout), so this one is left alone.
function checkout(t, extra = {}, { topics = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-topics-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const web = path.join(dir, "web", "calendar"), server = path.join(dir, "server", "calendar");
  fs.mkdirSync(web, { recursive: true });
  fs.mkdirSync(server, { recursive: true });
  // search.js and the page's other scripts (the server requires some of them).
  for (const f of fs.readdirSync(WEB)) if (f.endsWith(".js")) fs.copyFileSync(path.join(WEB, f), path.join(web, f));
  if (topics) {
    fs.mkdirSync(path.join(web, "topics"));
    for (const f of SHIPPED) fs.copyFileSync(path.join(WEB, "topics", f), path.join(web, "topics", f));
  }
  const here = path.join(ROOT, "server", "calendar");
  for (const f of fs.readdirSync(here)) if (f.endsWith(".js")) fs.copyFileSync(path.join(here, f), path.join(server, f));
  for (const [rel, text] of Object.entries(extra)) {
    fs.mkdirSync(path.dirname(path.join(web, rel)), { recursive: true });
    fs.writeFileSync(path.join(web, rel), text);
  }
  return { web, search: () => require(path.join(web, "search.js")), site: () => require(path.join(server, "site.js")) };
}
// A topic file as a site writes one (the shape of the shipped files).
const topicFile = (body) => `"use strict";
(function (root) {
  function define(core) {
    return ${body};
  }
  if (typeof module === "object" && module && module.exports && typeof require === "function") module.exports = define;
  else if (root.CalendarSearch) root.CalendarSearch.topic(define);
  else (root.CalendarSearchTopics = root.CalendarSearchTopics || []).push(define);
})(typeof globalThis === "object" ? globalThis : this);
`;

test("the shipped topics are on by default, in order", () => {
  assert.equal(S.topics().slice().sort().join(","), SHIPPED.map((f) => f.slice(0, -3)).join(","));
  assert.equal(S.topics().join(","), "school-calendar,school-sports,civic-meetings");
  // Without the list the shipped ones are on: the files in topics/ (and the
  // page's script tags, below), whatever else is loaded.
  assert.equal(S.topicsFor({}).slice().sort().join(","), SHIPPED.map((f) => f.slice(0, -3)).join(","));
  // (everyday_words, a site's own everyday words, came with pass 4.)
  assert.equal(Object.keys(S.DEFAULTS).join(","), "weekend_starts,week_starts,next_weekday,times_of_day,default_days,cheap,holidays,synonyms,everyday_words,suggestions,teams,school_terms,nearby,holiday_season,breaks,meeting_bodies,scoring");
  assert.equal(S.problems().length, 0);

  const closed = ask(S, "is there school on dec 24");
  assert.equal(closed.school, "true");
  assert.equal(closed.subjects, "school-closed");
  assert.equal(closed.q.check, true);
  assert.equal(closed.ids, "hol0");
  const brk = ask(S, "when is winter break");
  assert.equal(brk.when, "winter break, Thu Dec 24 – Fri Jan 1, from the school calendar");
  assert.equal(brk.ids, "hol0");
  const bb = ask(S, "boys basketball");
  assert.equal(bb.sports, "basketball/boys");
  assert.equal(bb.when, "the season, to Fri Dec 4");
  assert.equal(bb.ids, "bbb gym");
  const tonight = ask(S, "is there a game tonight");
  assert.equal(tonight.sports, "//game");
  assert.equal(tonight.note, "No games are listed for Mon Nov 30. The next is Tue Dec 1.");
  // Games on other days are not listed (docs/search.md: other days are offered).
  assert.equal(tonight.ids, "");
  // The key order of a reading is the one it always had.
  const keys = Object.keys(closed.q);
  assert.equal(keys.slice(keys.indexOf("school"), keys.indexOf("check") + 1).join(","), "school,sports,next,closings,break_window,ended,note,check");
  // The whole list given is the same as no list.
  assert.equal(whole(ask(S, "boys basketball", { topics: ALL_ON })), whole(ask(S, "boys basketball")));
});

test("words: the word tables of the topics on, in the order they always had", () => {
  // (signUp, noSignUp and spellings came with tags in questions, at the end;
  // narrower and together, beside broader: a jam session is live music but
  // not a concert; leaving out "spanish" leaves out "español". See
  // docs/search.md, "Tags in questions" and "Synonyms"; everyday, the
  // words that never name a subject, at the end: "Everyday words";
  // moneyUnits and moneyTens, the written-out prices ("five dollars"),
  // after holidays; tagNames (more names of a tag, "comedians") and
  // groupThings (a group word in a thing's name, "kids menu"), beside the
  // sign-up words.)
  const ORDER = "weekdays,months,numbers,groups,allAges,seniorOf,otherSchools,schoolTerms,sports,levels,shortLevels,genders,game,schedule,whoPlays,dateWords,hints,times,settings,free,cheap,under,dropIn,negate,filler,stop,generic,grade,side,eventKinds,same,broader,narrower,together,holidays,moneyUnits,moneyTens,signUp,noSignUp,tagNames,groupThings,spellings,everyday,boards,meetings,civic,agendas,schools";
  const SPORTS = ["sports", "levels", "shortLevels", "genders", "game", "schedule", "whoPlays"];
  // (The civic meetings topic's tables came with it, at the end; named by
  // words of their own values, so the names add nothing to the spelling
  // words.)
  const CIVIC = ["boards", "meetings", "civic", "agendas", "schools"];
  assert.equal(Object.keys(S.words).join(","), ORDER);
  // General words stay in the core whatever topics are on: "music school",
  // the school synonyms ("pta", "board of education").
  // (28 groups: theater/theatre and the Hanukkah spellings moved to
  // `spellings` with tags in questions; bars, pubs and breweries came; card
  // games and playing cards came.)
  assert.equal(S.words.same.length, 28);
  assert.equal(S.words.same.some((g) => g.includes("pta")), true);
  assert.equal("otherSchools" in S.words, true);
  assert.equal(JSON.stringify(S.wordsFor({})), JSON.stringify(S.words));
  const cal = S.wordsFor({ topics: ["school-calendar"] });
  assert.equal(Object.keys(cal).join(","), ORDER.split(",").filter((k) => !SPORTS.includes(k) && !CIVIC.includes(k)).join(","));
  const sports = S.wordsFor({ topics: ["school-sports"] });
  assert.equal(Object.keys(sports).join(","), ORDER.split(",").filter((k) => k !== "schoolTerms" && !CIVIC.includes(k)).join(","));
  const none = S.wordsFor({ topics: [] });
  // (25 tables, the five that came with tags in questions, everyday, and
  // the four of review 2: moneyUnits, moneyTens, tagNames, groupThings.)
  assert.equal(Object.keys(none).length, 35);
  assert.equal(none.same.length, 28); // (card games came: see above)
  // A topic's tables are its own; the module's words list the shipped ones.
  assert.equal(S.ownerOf("teams"), "school-sports");
  assert.equal(S.ownerOf("breaks"), "school-calendar");
  assert.equal(S.ownerOf("cheap"), null);
  // words (and DEFAULTS) are copies: changing them changes nothing.
  const M = freshModule(), before = whole(ask(M, "drop in yoga")) + whole(ask(M, "pta meeting"));
  M.words.dropIn = "zzzz";
  M.words.same.length = 0;
  M.DEFAULTS.default_days = 5;
  assert.equal(whole(ask(M, "drop in yoga")) + whole(ask(M, "pta meeting")), before);
  assert.equal(M.wordsFor({}).same.length, 28);
});

test("school calendar off by setting: its questions are ordinary words; sports still work", () => {
  const off = { topics: ["school-sports"] };
  assert.equal(S.settings(off).topics.join(","), "school-sports");
  // Its settings are gone with it.
  assert.equal("breaks" in S.settings(off), false);
  assert.equal("school_terms" in S.settings(off), false);
  const closed = ask(S, "is there school on dec 24", off);
  assert.equal(closed.school, "undefined");
  assert.equal(closed.words, "school");
  assert.equal(closed.subjects, "");
  assert.equal(closed.q.check, undefined);
  assert.equal(closed.note, null);
  const brk = ask(S, "when is winter break", off);
  assert.equal(brk.words, "winter break");
  assert.equal(brk.when, "next 90 days");
  assert.equal(brk.ids, "");
  // "music school", "dance school": one thing, with the topic on or off.
  for (const text of ["music school", "dance school recital"]) {
    assert.equal(ask(S, text, off).words, ask(S, text).words, text);
    assert.equal(ask(S, text, off).ids, ask(S, text).ids, text);
  }
  assert.equal(ask(S, "dance school recital", off).ids, "dance");
  assert.equal(ask(S, "board of education", off).when, "next 90 days");
  // The other topic is untouched.
  assert.equal(ask(S, "boys basketball", off).ids, "bbb gym");
  assert.equal(ask(S, "is there a game tonight", off).note, "No games are listed for Mon Nov 30. The next is Tue Dec 1.");
});

test("school sports off by setting: its questions are ordinary words; the school calendar still works", () => {
  const off = { topics: ["school-calendar"] };
  assert.equal("teams" in S.settings(off), false);
  const bb = ask(S, "boys basketball", off);
  assert.equal(bb.sports, "undefined");
  assert.equal(bb.words, "boys basketball");
  assert.equal(bb.when, "next 90 days");
  // Two ordinary words (docs/search-topics.md): the boys' basketball game
  // first, then the boys' hockey game (it says "boys"); not the girls' game.
  assert.equal(bb.ids, "bbb hockey");
  const tonight = ask(S, "is there a game tonight", off);
  assert.equal(tonight.sports, "undefined");
  // "game" names the games tag of the shared vocabulary (tagwords.js): a
  // tag of the reading, no longer a free word.
  assert.equal(tonight.words, "");
  assert.equal(tonight.q.tags.map((t) => t.tag).join(","), "games");
  assert.equal(tonight.q.any, false);
  assert.equal(tonight.note, null);
  assert.equal(tonight.ids, "");
  // Team names count as telling words again.
  assert.equal(ask(S, "rams", { teams: ["Rams"], topics: ["school-calendar"] }).ids, "");
  // Sport names stay known words: "diving" is not "driving".
  assert.equal(ask(S, "diving lessons", off).corrections, "");
  assert.equal(ask(S, "diving lessons", off).ids, "swim");
  // The other topic is untouched.
  assert.equal(ask(S, "is there school on dec 24", off).ids, "hol0");
  assert.equal(ask(S, "when is winter break", off).when, "winter break, Thu Dec 24 – Fri Jan 1, from the school calendar");
  assert.equal(ask(S, "board of education", off).when, "school year, to Tue Jun 22");
});

test("both topics off: plain word search", () => {
  const off = { topics: [] };
  for (const text of ["is there school tomorrow", "when is winter break", "is there a game tonight", "boys basketball", "days off"]) {
    const a = ask(S, text, off);
    assert.equal(a.school + " " + a.sports + " " + a.subjects, "undefined undefined ", text);
  }
  assert.equal(ask(S, "boys basketball", off).ids, "bbb hockey");
  assert.equal(ask(S, "diving", off).corrections, "");
});

test("a topic off by the setting is the same as its file not loaded, at any hour", () => {
  const texts = [
    "tonight", "happening now", "this evening", "hockey", "hockey tonight", "is there a game tonight", "boys basketball", "basketball tonight",
    "rams", "rams tonight", "next game", "varsity hockey", "is there school tomorrow", "when is winter break", "board of education",
    "half day", "days off", "pta meeting", "music school", "dance school recital", "diving lessons", "craft", "trash pickup", "open gym",
  ];
  const nows = [
    NOW, // Mon 10:00
    "2026-12-02T00:30:00Z", // Tue Dec 1, 19:30: the hockey game (19:00, no end time) is on
    "2026-12-02T01:45:00Z", // Tue Dec 1, 20:45: still on, as a school game
    "2026-12-05T01:00:00Z", // Fri Dec 4, 20:00: the second basketball game is on
  ];
  const tags = pageScripts();
  const variants = [
    [[], ["search.js"]],
    [["school-calendar"], ["search.js", "topics/school-calendar.js"]],
    [["school-sports"], ["search.js", "topics/school-sports.js"]],
    // All on: the setting, no setting and the page's own scripts.
    [ALL_ON, tags.slice(tags.indexOf("search.js"), tags.indexOf("calendar.js"))],
    [undefined, tags.slice(tags.indexOf("search.js"), tags.indexOf("calendar.js"))],
  ];
  let n = 0;
  // One events array for every setting, asked in turn: nothing of one
  // setting's topics stays for the next.
  for (const now of nows)
    for (const [on, files] of variants) {
      // (The page loads tagwords.js before search.js, whatever topics are
      // on.)
      const bare = browser(["tagwords.js", ...files]);
      for (const text of texts) {
        const a = whole(ask(S, text, { teams: ["Rams"], topics: on }, now));
        const b = whole(ask(bare, text, { teams: ["Rams"] }, now));
        n++;
        assert.equal(a === b, true, `"${text}" at ${now} with ${JSON.stringify(on)}: ${firstDiff(a, b)}`);
      }
    }
  assert.equal(n, texts.length * nows.length * variants.length);
  // The game under way: on with the topic, as before; never with it off.
  const evening = "2026-12-02T01:45:00Z";
  assert.equal(ask(S, "happening now", { topics: ALL_ON }, evening).ids.split(" ").includes("hockey"), true);
  assert.equal(ask(S, "happening now", { topics: ["school-calendar"] }, evening).ids.split(" ").includes("hockey"), false);
  const q = S.read("hockey", { now: evening, timezone: NY, settings: { topics: ["school-calendar"] } });
  const hockey = EVENTS.find((e) => e.id === "hockey");
  assert.equal(S.inWindow(S.read("happening now", { now: evening, timezone: NY, settings: { topics: ["school-calendar"] } }), hockey), false);
  assert.equal(S.inWindow(S.read("happening now", { now: evening, timezone: NY }), hockey), true);
  assert.equal(q.words.join(" "), "hockey");
  // The vocabulary is kept per set of topics: what an off topic's scan
  // keeps is not in it.
  const keys = (v) => Object.keys(v).sort().join(",");
  assert.equal(keys(S.vocabulary(EVENTS, { topics: [] })), keys(browser(["search.js"]).vocabulary(EVENTS)));
  assert.equal(keys(S.vocabulary(EVENTS, { topics: ["school-calendar"] })), keys(browser(["search.js", "topics/school-calendar.js"]).vocabulary(EVENTS)));
  assert.equal("gameEnd" in S.vocabulary(EVENTS, { topics: ["school-calendar"] }), false);
  assert.equal("gameEnd" in S.vocabulary(EVENTS), true);
});

test("a topic that fails never breaks the search; what failed is kept in problems()", () => {
  const M = freshModule(), plain = freshModule();
  const fail = (what) => {
    throw new Error("broken " + what);
  };
  M.topic(() => ({
    name: "bad-prep",
    prep(p) {
      p.d1 = -1;
      p.ev = null;
      fail("prep");
    },
  }));
  M.topic(() => ({
    name: "bad-scan",
    scan(v) {
      v.count = null;
      fail("scan");
    },
  }));
  M.topic(() => ({
    name: "bad-early",
    early(c) {
      for (const t of c.T) t.used = true;
      c.parts.push({ kind: "junk" });
      fail("early");
    },
  }));
  M.topic(() => ({
    name: "bad-about",
    about(q, x) {
      q.when = null;
      x.parts.length = 0;
      fail("about");
    },
  }));
  M.topic(() => ({
    name: "bad-answer",
    answer(x) {
      x.r = null;
      x.fixed = true;
      fail("answer");
    },
    // No error, but no answer either: put back.
    final(x) {
      x.r = { groups: 5 };
    },
  }));
  M.topic(() => ({ name: "bad-empty", empty: () => fail("empty") }));
  M.topic(() => ({ name: "bad-settings", settings: { bad_level: 1 }, compile: () => fail("compile"), clean: () => fail("clean") }));
  M.topic(() => ({ name: "bad-fit", fit: () => fail("fit"), quiet: () => fail("quiet") }));
  M.topic((core) => ({
    name: "bad-subject",
    subjects: { "bad-thing": { label: "gadgets", match: () => fail("match") } },
    early(c) {
      core.R(c, "gadgets?", () => ({ kind: "subject", value: "bad-thing", label: "gadgets" }));
    },
  }));
  // (Topics added in code are on where the list names them.)
  const on = { topics: M.topics() };
  for (const text of ["is there school on dec 24", "boys basketball", "is there a game tonight", "craft", "yoga on dec 3", "trash pickup next week", "xylophone"]) {
    const a = ask(M, text, { ...on, bad_level: 2 }), b = ask(plain, text);
    assert.equal(a.words + " | " + a.when + " | " + a.ids + " | " + a.note, b.words + " | " + b.when + " | " + b.ids + " | " + b.note, text);
  }
  assert.doesNotThrow(() => ask(M, "gadgets", on));
  assert.equal(ask(M, "gadgets", on).ids, "");
  assert.doesNotThrow(() => M.vocabulary(EVENTS, on));
  assert.equal(M.inWindow(ask(M, "this week", on).q, EVENTS[0]), true);
  const seen = M.problems().map((p) => p.topic + "/" + p.hook);
  for (const want of ["bad-prep/prep", "bad-scan/scan", "bad-early/early", "bad-about/about", "bad-answer/answer", "bad-answer/final", "bad-empty/empty", "bad-settings/compile", "bad-settings/clean", "bad-fit/fit", "bad-fit/quiet", "bad-subject/subjects.bad-thing"])
    assert.equal(seen.includes(want), true, want);
  // Each failure once, with a count: no list per event.
  assert.equal(M.problems().length, 12);
  assert.equal(M.problems().find((p) => p.hook === "prep").count >= EVENTS.length, true);
  assert.equal(M.problems().find((p) => p.hook === "prep").message, "broken prep");
  assert.equal(plain.problems().length, 0);
  // Something of the wrong shape, with no error in the hook itself: counted
  // as a failure of that hook, and undone (more in the next test).
  const shape = freshModule(), shape2 = freshModule(), shape3 = freshModule();
  shape.topic(() => ({ name: "bad-part", early: (c) => void c.parts.push({ kind: "when" }) }));
  shape2.topic(() => ({ name: "bad-groups", answer: (x) => void (x.r.groups = [{ lead: {}, items: [] }]) }));
  shape3.topic(() => ({
    name: "bad-base",
    answer(x) {
      x.base.when = null;
      x.r.total = 0;
    },
  }));
  for (const text of ["boys basketball", "craft", "is there school on dec 24"]) {
    const b = ask(plain, text);
    for (const M of [shape, shape2, shape3]) {
      const a = ask(M, text, { topics: M.topics() });
      assert.equal(whole(a) === whole(b), true, `${text}: ${firstDiff(whole(a), whole(b))}`);
    }
  }
  const said = (M) => [...new Set(M.problems().map((p) => p.topic + "/" + p.hook))].join(" ");
  assert.equal(said(shape), "bad-part/early");
  assert.equal(said(shape2), "bad-groups/answer");
  assert.equal(said(shape3), "bad-base/answer");
});

test("what a hook leaves is checked: a wrong shape is a failure of that hook, undone", () => {
  const plain = freshModule();
  const cases = [
    ["bad-exclude", "settle", { settle: (q) => void (q.exclude = { words: 5 }) }],
    ["bad-audience", "reading", { reading: (q) => void (q.audience = {}) }],
    ["bad-when", "about", { about: (q) => q.when.push({ from: 1 }) > 0 }],
    ["bad-listed", "settle", { settle: (q, x) => void (x.listed = { end: 30000, name: 5 }) }],
    ["bad-word", "first", { first: (c) => void c.T.push({ t: 5 }) }],
    ["bad-window", "early", { early: (c) => void c.parts.push({ kind: "when", toks: [c.T[0]], label: "when" }) }],
    ["bad-subject", "late", { late: (c) => void c.parts.push({ kind: "subject", toks: [c.T[0]], label: "x" }) }],
    ["bad-time", "dates", { dates: (c) => void c.parts.push({ kind: "time", time: "teatime", toks: [c.T[0]] }) }],
    ["bad-base", "answer", { answer: (x) => void (x.base.days = [1]) }],
    ["bad-items", "final", { final: (x) => void x.r.groups.push({ lead: { e: {}, day: "x" }, items: [] }) }],
    ["bad-reading", "final", { final: (x) => void x.q.subjects.push(7) }],
    // Throws after changing what it was handed, x.c and c.T included: undone.
    ["changes-then-throws", "about", { about(q, x) { x.c.T.forEach((t) => (t.used = true)); x.c.parts.length = 0; q.words.length = 0; throw new Error("about"); } }],
  ];
  for (const [name, hook, hooks] of cases) {
    const M = freshModule();
    M.topic(() => ({ name, ...hooks }));
    for (const text of ["boys basketball", "craft for kids", "is there school on dec 24", "free yoga tonight"]) {
      const a = whole(ask(M, text, { topics: [...ALL_ON, name] })), b = whole(ask(plain, text));
      assert.equal(a === b, true, `${name}, "${text}": ${firstDiff(a, b)}`);
    }
    assert.equal([...new Set(M.problems().map((p) => p.topic + "/" + p.hook))].join(" "), `${name}/${hook}`, name);
    if (name !== "changes-then-throws") assert.match(M.problems()[0].message, /^left .+; what it changed was put back$/, name);
  }
});

test("a reading or a search that fails anyway is done once more without topics; a core error stays the core's", () => {
  // A failure no hook check sees, caused by a topic (it breaks what the core
  // worked out of each event): the answer without topics, and problems()
  // names the topics that were on.
  const P = freshModule(), plain = freshModule();
  P.topic(() => ({ name: "breaks-events", prep: (p) => void (p.tt = null) }));
  for (const text of ["craft for kids", "boys basketball"]) {
    const a = ask(P, text, { topics: [...ALL_ON, "breaks-events"] });
    assert.equal(JSON.stringify(a.r), JSON.stringify(plain.run({ ...a.q, settings: { topics: [] } }, EVENTS)), text);
  }
  assert.equal([...new Set(P.problems().map((p) => p.topic + "/" + p.hook))].join(" "), "school-calendar, school-sports, civic-meetings, breaks-events/run");
  // A core error (a reading the core cannot use, made by hand): one more
  // try without topics, then the error itself; problems() unchanged.
  const M = freshModule();
  let tries = 0;
  M.topic(() => ({ name: "count", quiet: () => (tries++, []) }));
  const q = ask(M, "knitting", { topics: [...ALL_ON, "count"] }).q;
  tries = 0;
  assert.throws(() => M.run({ ...q, exclude: { ...q.exclude, words: 5 } }, EVENTS), /is not a function/);
  assert.equal(tries, 1);
  assert.equal(M.problems().length, 0);
  assert.throws(() => S.run({ ...q, settings: {}, exclude: { ...q.exclude, words: 5 } }, EVENTS), /is not a function/);
  assert.equal(S.problems().length, 0);
});

test("a topic that is off does not run at all", () => {
  const M = freshModule(), calls = [];
  const spy = (name) => () => {
    calls.push(name);
    return undefined;
  };
  const hooks = ["compile", "clean", "prep", "scan", "first", "early", "dates", "late", "about", "reading", "settle", "quiet", "fit", "answer", "final", "empty"];
  M.topic(() => ({ name: "spy", settings: { spy_level: 1 }, ...Object.fromEntries(hooks.map((h) => [h, spy(h)])) }));
  const off = { topics: ALL_ON, spy_level: 3 };
  for (const text of ["boys basketball", "is there school tomorrow", "xylophone", "craft on dec 29"]) {
    const a = ask(M, text, off);
    M.inWindow(a.q, EVENTS[0]);
  }
  M.vocabulary(EVENTS, off);
  assert.equal(calls.join(","), "");
  // Not shipped: off without a list too.
  ask(M, "boys basketball", { spy_level: 3 });
  assert.equal(calls.join(","), "");
  // On (named in the list), it runs: the spy works.
  ask(M, "boys basketball", { spy_level: 3, topics: [...ALL_ON, "spy"] });
  for (const h of ["compile", "clean", "prep", "scan", "early", "about", "answer"]) assert.equal(calls.includes(h), true, h);
});

test("empty(x) always gets an answer in x.r", () => {
  const M = freshModule(), seen = [];
  M.topic(() => ({
    name: "watch",
    empty(x) {
      seen.push(Object.keys(x.r).join(",") + " " + Array.isArray(x.r.groups) + " " + Array.isArray(x.r.missing));
      return undefined;
    },
  }));
  const on = { topics: [...ALL_ON, "watch"] };
  ask(M, "xylophone", on); // a word in no event: nothing is searched
  const n = seen.length;
  assert.equal(n >= 1, true);
  // Searched on its date, nothing found. (read() also runs the question to
  // offer other days, so the hooks may be called more than once.)
  ask(M, "craft on feb 10", on);
  assert.equal(seen.length > n, true);
  // (elsewhere and timeCut: what the note says removed the events.)
  for (const s of seen) assert.equal(s, "groups,total,matched,leftOut,leftNear,when,missing,elsewhere,timeCut,notices true true");
});

test("topic(): what is refused changes nothing, and says why", () => {
  const M = freshModule();
  const state = () => JSON.stringify([M.topics(), Object.keys(M.DEFAULTS), Object.keys(M.words), ask(M, "boys basketball").ids, ask(M, "is there school on dec 24").ids]);
  const before = state();
  const refused = [
    [() => ({ order: 1 }), /lower-case name/],
    [() => ({ name: "Trash" }), /lower-case name/],
    [() => 5, /a topic is an object/],
    [() => ({ name: "clash", settings: { cheap: 5 } }), /"cheap" is taken/],
    [() => ({ name: "clash", settings: { topics: [] } }), /"topics" is taken/],
    [() => ({ name: "clash", settings: { topic_files: [] } }), /"topic_files" is taken/],
    [() => ({ name: "clash", words: { same: [] } }), /word table "same" is taken/],
    [() => ({ name: "clash", subjects: { thing: { label: "x" } } }), /needs a match/],
    [() => ({ name: "clash", prep: "no" }), /prep must be a function/],
    [() => ({ name: "clash", phrase: () => null }), /"phrase" is not something a topic can have/],
    [() => ({ name: "clash", order: "first" }), /order must be a number/],
    [() => ({ name: "clash", synonyms: ["a", "b"] }), /synonyms must be a list of word groups/],
    [() => ({ name: "clash", settings: { when: () => 1 } }), /plain data/],
    // Plain data only, each part of the declaration read once.
    [() => ({ name: "big", words: { big: 10n } }), /the word table "big" must be plain data/],
    [() => ({ name: "fn", words: { fn: () => 1 } }), /the word table "fn" must be plain data/],
    [() => ({ name: "getter", words: { get bad() { throw new Error("no"); } } }), /topic "getter": could not be read: no/],
    [() => ({ get name() { throw new Error("no name"); } }), /could not be read: no name/],
    [() => ({ name: "proto", settings: JSON.parse('{"__proto__": {"x": 1}}') }), /"__proto__" is not a name a topic can use/],
    [() => ({ name: "date", settings: { from: { when: new Date(0) } } }), /the default of "from" must be plain data/],
    [() => ({ name: "loop", settings: { loop } }), /the default of "loop" must be plain data/],
    [() => ({ name: "inf", settings: { far: Infinity } }), /the default of "far" must be plain data/],
    [() => ({ name: "table", words: new (class Table {})() }), /words must be an object/],
    [() => ({ name: "label", subjects: { x: { label: 5, match: () => null } } }), /its label must be text/],
    // A replacement that is refused leaves the topic it would replace in place.
    [() => ({ name: "school-sports", settings: { cheap: 1 } }), /"cheap" is taken/],
    [() => fail(), /define\(core\) failed/],
  ];
  function fail() {
    throw new Error("nope");
  }
  const loop = { a: 1 };
  loop.self = loop;
  for (const [define, why] of refused) {
    assert.throws(() => M.topic(define), why);
    assert.equal(state(), before, String(why));
  }
  assert.equal(M.problems().filter((p) => p.hook === "topic" || p.hook === "define").length, refused.length);
  // What a topic declares is read once and copied: a getter runs once, and
  // changing the declaration afterwards changes nothing.
  const O = freshModule();
  let reads = 0;
  const list = ["frisbee"];
  O.topic({ name: "once", get words() { reads++; return { list }; } });
  list.push("zzz");
  assert.equal(reads, 1);
  assert.equal(JSON.stringify(O.wordsFor({ topics: ["once"] }).list), '["frisbee"]');
  // clean() must give plain data, else the default stays and it is said.
  O.topic({ name: "cleaner", settings: { level: 1 }, clean: () => () => 2 });
  assert.equal(O.settings({ topics: ["cleaner"], level: 3 }).level, 1);
  assert.equal(O.problems().some((p) => p.topic === "cleaner" && p.hook === "clean"), true);
  // The same name replaces: the shipped topic is gone, nothing of it stays.
  M.topic(() => ({ name: "school-sports", order: 20 }));
  assert.equal(M.topics().join(","), "school-calendar,school-sports,civic-meetings");
  assert.equal("teams" in M.DEFAULTS, false);
  assert.equal("game" in M.words, false);
  assert.equal(ask(M, "boys basketball").sports, "undefined");
  // The shared module is untouched.
  assert.equal(ask(S, "boys basketball").sports, "basketball/boys");
});

test("topics run by order, then by name, on the server and the page alike", () => {
  const a = { name: "beta", order: 50 }, b = { name: "alpha", order: 50 }, c = { name: "first", order: 5 };
  const M = freshModule();
  for (const t of [a, b, c]) M.topic(() => ({ ...t }));
  assert.equal(M.topics().join(","), "first,school-calendar,school-sports,civic-meetings,alpha,beta");
  const ctx = vm.createContext({});
  for (const f of ["search.js", ...SHIPPED.map((f) => "topics/" + f)]) vm.runInContext(fs.readFileSync(path.join(WEB, f), "utf8"), ctx);
  for (const t of [c, b, a]) ctx.CalendarSearch.topic(() => ({ ...t }));
  assert.equal(ctx.CalendarSearch.topics().join(","), M.topics().join(","));
});

test("the page loads search.js, then the shipped topic files, then calendar.js", () => {
  const files = pageScripts();
  const at = (f) => files.indexOf(f);
  // Every shipped topic file is on the page, in name order, as Node loads them.
  assert.equal(files.filter((f) => f.startsWith("topics/")).join(","), SHIPPED.map((f) => "topics/" + f).join(","));
  for (const f of SHIPPED) {
    assert.equal(at("topics/" + f) > at("search.js"), true, f);
    assert.equal(at("calendar.js") > at("topics/" + f), true, f);
  }
  // Loaded the way the page loads them, without Node.
  const CS = browser(files.slice(at("search.js"), at("calendar.js")));
  assert.equal(CS.topics().join(","), S.topics().join(","));
  assert.equal(Object.keys(CS.DEFAULTS).join(","), Object.keys(S.DEFAULTS).join(","));
  assert.equal(JSON.stringify(CS.words), JSON.stringify(S.words));
  const closed = ask(CS, "is there school on dec 24");
  assert.equal(closed.school + " " + closed.ids, "true hol0");
  const bb = ask(CS, "boys basketball");
  assert.equal(bb.sports + " " + bb.ids, "basketball/boys bbb gym");
  assert.equal(ask(CS, "is there a game tonight").note, ask(S, "is there a game tonight").note);
  assert.equal(ask(CS, "when is winter break", { topics: ["school-sports"] }).words, "winter break");
  // A page where a global `module` happens to exist is still a page.
  const ctx = vm.createContext({ module: { exports: {} } });
  for (const f of ["search.js", ...SHIPPED.map((f) => "topics/" + f)]) vm.runInContext(fs.readFileSync(path.join(WEB, f), "utf8"), ctx);
  assert.equal(ctx.CalendarSearch.topics().join(","), S.topics().join(","));
});

test("a topic script that runs before search.js is added late and reported", () => {
  const CS = browser(["topics/school-sports.js", "search.js", "topics/school-calendar.js"]);
  assert.equal(CS.topics().join(","), "school-calendar,school-sports");
  assert.equal(CS.problems().map((p) => p.topic + "/" + p.hook + ": " + p.message).join(" "), "school-sports/load: its script ran before search.js; it was added late");
  assert.equal(ask(CS, "boys basketball").ids, "bbb gym");
});

test("the site check: one list of topics; a topic that is off sends nothing to the page", () => {
  const ok = checkSearch({ topics: ["school-calendar"] });
  assert.equal(ok.problems.length, 0);
  assert.equal(JSON.stringify(ok.value.topics), '["school-calendar"]');
  assert.equal("teams" in ok.value, false);
  assert.equal("breaks" in ok.value, true);
  assert.equal(ok.value.topic_files, undefined);
  const teams = checkSearch({ teams: ["Rams"], topics: ["school-calendar"] });
  assert.equal(teams.problems.join(" "), "search.teams is a setting of the search topic school-sports, which is off; ignored.");
  assert.equal("teams" in teams.value, false);
  // Without the list: the shipped ones.
  assert.equal(checkSearch({}).value.topics, undefined);
  assert.equal(JSON.stringify(checkSearch({ teams: ["Rams"] }).value.teams), '["Rams"]');
  const old = checkSearch({ topics: { "school-sports": false } });
  assert.equal(old.problems.join(" "), 'search.topics should be a list of topic names, such as ["school-calendar", "school-sports"]; using the default.');
  assert.equal(old.value.topics, undefined);
  // (A name with no file here, whatever site topics this checkout has.)
  let none = "no-such-topic";
  for (let i = 2; ["topics", "site-topics"].some((d) => fs.existsSync(path.join(WEB, d, none + ".js"))); i++) none = "no-such-topic-" + i;
  // A name that cannot be taken: ignored, and what is on now is said.
  assert.equal(
    checkSearch({ topics: [none, "school-sports"] }).problems.join("\n"),
    `search.topics: "${none}" is not a search topic (no web/calendar/topics/${none}.js or site-topics/${none}.js); ignored.\nsearch.topics: on: school-sports; off: school-calendar, civic-meetings.`,
  );
  assert.equal(checkSearch({ topics: [5] }).problems.join("\n"), "search.topics: 5 is not a topic name; ignored.\nsearch.topics: on: none; off: school-calendar, school-sports, civic-meetings.");
  assert.equal(JSON.stringify(checkSearch({ topics: ["school-sports", "school-sports"] }).value.topics), '["school-sports"]');
  // The page's files are the server's to say; a settings object checked
  // before (which has them) passes again unchanged.
  const files = checkSearch({ topic_files: ["site-topics/x.js"] });
  assert.equal(files.problems.join(" "), "search.topic_files is set by the server from search.topics; ignored.");
  assert.equal(files.value.topic_files, undefined);
  for (const raw of [{}, { topics: ["school-calendar"] }]) {
    const once = checkSearch(raw).value, twice = checkSearch(once);
    assert.equal(twice.problems.length, 0);
    assert.equal(JSON.stringify(twice.value), JSON.stringify(once));
  }
  // Every setting is checked by one rule: a wrong value is one problem and
  // keeps the default.
  for (const k of Object.keys(S.DEFAULTS)) {
    const r = checkSearch({ [k]: 1.5 });
    assert.equal(r.problems.length, 1, k);
    assert.equal(r.problems[0].startsWith(`search.${k} `), true, k);
    assert.equal(JSON.stringify(r.value[k]), JSON.stringify(S.DEFAULTS[k]), k);
  }
});

test("the server serves the topic files, the page lists them, the setting reaches the page", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-topics-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const site = { timezone: NY, base_url: "https://calendar.example.org", search: { topics: ["school-calendar"], teams: ["Rams"] } };
  const app = createServer({ dir, site, collect: false });
  await new Promise((done) => app.server.listen(0, "127.0.0.1", done));
  t.after(() => app.server.close());
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  for (const f of SHIPPED) {
    const res = await fetch(origin + "/calendar/assets/topics/" + f);
    assert.equal(res.status, 200, f);
    assert.match(res.headers.get("content-type"), /javascript/);
    assert.equal((await res.arrayBuffer()).byteLength, fs.statSync(path.join(WEB, "topics", f)).size);
  }
  assert.equal((await fetch(origin + "/calendar/assets/topics/../../../package.json")).status === 200, false);
  const page = await (await fetch(origin + "/calendar")).text();
  for (const f of SHIPPED) assert.match(page, new RegExp(`/calendar/assets/topics/${f.replace(".", "\\.")}`));
  const pub = await (await fetch(origin + "/public/calendar/site")).json();
  assert.equal(JSON.stringify(pub.search.topics), '["school-calendar"]');
  // The setting of the topic that is off is not sent.
  assert.equal("teams" in pub.search, false);
});

test("a site's own topic: one list loads it on the server and the page, in the same order", async (t) => {
  // As docs/search-topics.md says: the file in site-topics/, named in the list.
  const site = checkout(t, { "site-topics/trash-pickup.js": fs.readFileSync(EXAMPLE, "utf8"), "site-topics/not-listed.js": topicFile('{ name: "not-listed" }') });
  const C = site.search(), check = site.site().checkSearch;
  assert.equal(C.topics().join(","), "school-calendar,school-sports,civic-meetings");
  const raw = { topics: ["school-calendar", "school-sports", "trash-pickup"], pickup_days: { trash: "tuesday", recycling: "friday" } };
  const checked = check(raw);
  assert.equal(checked.problems.length, 0);
  assert.equal(JSON.stringify(checked.value.topic_files), '["site-topics/trash-pickup.js"]');
  assert.equal(JSON.stringify(checked.value.pickup_days), '{"trash":"tuesday","recycling":"friday"}');
  assert.equal(C.topicsFor(checked.value).join(","), "school-calendar,school-sports,trash-pickup");
  // A site's own topic is not one of the module's: on only where listed.
  assert.equal(C.topics().join(","), "school-calendar,school-sports,civic-meetings");
  assert.equal(C.topicsFor({}).join(","), "school-calendar,school-sports,civic-meetings");
  // A wrong value of its setting: one problem, the default.
  const wrong = check({ ...raw, pickup_days: ["tuesday"] });
  assert.equal(wrong.problems.join(" "), "search.pickup_days should be an object like its default; using the default.");
  assert.equal(JSON.stringify(wrong.value.pickup_days), "{}");
  // The page: the same topics, the same answers.
  const P = await page(site.web, { search: checked.value });
  assert.equal(P.topicsFor(checked.value).join(","), C.topicsFor(checked.value).join(","));
  assert.equal(P.problems().length, 0);
  for (const text of ["when is trash pickup", "is there recycling pickup tomorrow", "boys basketball", "is there school on dec 24"]) {
    const a = whole(ask(C, text, checked.value)), b = whole(ask(P, text, checked.value));
    assert.equal(a === b, true, `${text}: ${firstDiff(a, b)}`);
  }
  assert.equal(ask(C, "is there recycling pickup tomorrow", checked.value).note, "No recycling pickup is listed for Tue Dec 1. Recycling is picked up on Fridays.");
  // A file the list does not name is not loaded.
  assert.equal(C.topicsFor({ topics: ["not-listed"] }).join(","), "");
  // Not in the list: off, as if not loaded.
  // Checked twice (the server does): the same, with no warning.
  const again = check(checked.value);
  assert.equal(again.problems.length, 0);
  assert.equal(JSON.stringify(again.value), JSON.stringify(checked.value));
  const off = check({ topics: ["school-calendar", "school-sports"], pickup_days: { trash: "tuesday" } });
  assert.equal(off.problems.join(" "), "search.pickup_days is a setting of the search topic trash-pickup, which is off; ignored.");
  assert.equal(ask(C, "garbage day", off.value).subjects, "");
});

test("a site's own topic of a shipped topic's name replaces it where the list names it, on the server and the page alike", async (t) => {
  const site = checkout(t, { "site-topics/school-sports.js": topicFile('{ name: "school-sports", order: 20, words: { siteGames: "frisbee" } }') });
  const C = site.search(), checked = site.site().checkSearch({ topics: ALL_ON });
  assert.equal(checked.problems.length, 0);
  assert.equal(JSON.stringify(checked.value.topic_files), '["site-topics/school-sports.js"]');
  const P = await page(site.web, { search: checked.value });
  for (const M of [C, P]) {
    assert.equal(M.topicsFor(checked.value).join(","), "school-calendar,school-sports,civic-meetings");
    assert.equal("siteGames" in M.wordsFor(checked.value), true);
    assert.equal("game" in M.wordsFor(checked.value), false);
    assert.equal("teams" in M.defaultsFor(checked.value), false);
    assert.equal(ask(M, "boys basketball", checked.value).sports, "undefined");
    // An override needs the list: without one, the shipped topic.
    assert.equal(ask(M, "boys basketball").sports, "basketball/boys");
    assert.equal("game" in M.words, true);
  }
});

test("site topics that cannot be loaded are reported, and nothing else changes", async (t) => {
  const site = checkout(t, {
    "site-topics/broken.js": 'throw new Error("oops");\n',
    "site-topics/wrong-name.js": topicFile('{ name: "other-name" }'),
    "site-topics/clash.js": topicFile('{ name: "clash", settings: { cheap: 1 } }'),
  });
  const C = site.search();
  const r = site.site().checkSearch({ topics: ["school-calendar", "broken", "wrong-name", "clash", "nothing-here"] });
  assert.equal(
    r.problems.join("\n"),
    [
      "search.topics: site-topics/broken.js: could not load: oops; ignored.",
      'search.topics: site-topics/wrong-name.js: the file wrong-name.js must define the topic "wrong-name"; ignored.',
      'search.topics: site-topics/clash.js: topic "clash": the setting "cheap" is taken; ignored.',
      'search.topics: "nothing-here" is not a search topic (no web/calendar/topics/nothing-here.js or site-topics/nothing-here.js); ignored.',
      "search.topics: on: school-calendar; off: school-sports, civic-meetings.",
    ].join("\n"),
  );
  assert.equal(JSON.stringify(r.value.topics), '["school-calendar"]');
  assert.equal(r.value.topic_files, undefined);
  assert.equal(C.topics().join(","), "school-calendar,school-sports,civic-meetings");
});

test("the Node loader: only topic files, and a missing folder is reported", (t) => {
  const site = checkout(t, {
    "topics/.hidden.js": 'throw new Error("a dotfile was loaded");\n',
    "topics/._school-sports.js": "\u0000\u0005binary",
    "topics/README.md": "# notes\n",
    "topics/Notes.js": 'throw new Error("not a topic name");\n',
    "topics/not-a-topic.js": "module.exports = 42;\n",
  });
  const C = site.search();
  assert.equal(C.topics().join(","), "school-calendar,school-sports,civic-meetings");
  assert.equal(C.problems().map((p) => p.topic + ": " + p.message).join(" "), "not-a-topic: not a topic: the file must define a topic (see docs/search-topics.md)");
  // The site check does not repeat it; the server prints it once, however
  // often it reads its site settings (it does twice as it starts).
  assert.equal(site.site().checkSearch({}).problems.join(" "), "");
  const lines = [], warn = console.warn;
  console.warn = (line) => lines.push(line);
  try {
    const { loadSite } = site.site();
    for (let i = 0; i < 2; i++) loadSite({ timezone: NY, base_url: "https://calendar.example.org", search: { teams: 5 } });
  } finally {
    console.warn = warn;
  }
  assert.equal(
    lines.join("\n"),
    [
      "Site config: search.teams should be a list of up to 20 team names; using the default.",
      "Search topic not-a-topic, load: not a topic: the file must define a topic (see docs/search-topics.md)",
    ].join("\n"),
  );
  const none = checkout(t, {}, { topics: false });
  const N = none.search();
  assert.equal(N.topics().join(","), "");
  assert.match(N.problems().map((p) => p.topic + ": " + p.message).join(" "), /^\(topics\): no topics folder \(.*topics\): ENOENT$/);
  const said = [];
  none.site().loadSite({ timezone: NY, base_url: "https://calendar.example.org" }, { warn: (line) => said.push(line) });
  assert.match(said.join(" "), /^Search topic \(topics\), load: no topics folder/);
});

test("example topic: trash and recycling pickup", () => {
  const M = freshModule();
  M.topic(require(EXAMPLE));
  assert.equal(M.topics().join(","), "school-calendar,school-sports,civic-meetings,trash-pickup");
  // Not a shipped topic: on where the list names it.
  const listed = { topics: [...ALL_ON, "trash-pickup"] };
  assert.equal(Object.keys(M.defaultsFor(listed)).slice(-2).join(","), "pickup_days,scoring");
  assert.equal("pickup_days" in M.DEFAULTS, false);
  assert.equal(ask(M, "garbage day", { pickup_days: { trash: "tuesday" } }).subjects, "");
  // Its setting, cleaned: known kinds, real weekdays.
  assert.equal(JSON.stringify(M.settings({ ...listed, pickup_days: { trash: "Tuesday", recycling: "funday", paper: "monday" } }).pickup_days), '{"trash":"tuesday"}');
  const set = { ...listed, pickup_days: { trash: "tuesday", recycling: "friday" } };
  const when = ask(M, "when is trash pickup", set);
  assert.equal(when.subjects + " | " + when.when + " | " + when.ids, "pickup-trash | the pickup schedule, to Tue Dec 8 | trash1");
  assert.equal(ask(M, "garbage day", set).subjects, "pickup-trash");
  assert.equal(ask(M, "garbage collection next week", set).ids, "trash2");
  const tomorrow = ask(M, "is there recycling pickup tomorrow", set);
  assert.equal(tomorrow.ids, "");
  assert.equal(tomorrow.note, "No recycling pickup is listed for Tue Dec 1. Recycling is picked up on Fridays.");
  assert.equal(ask(M, "is there trash pickup on dec 2", set).note, "No trash pickup is listed for Wed Dec 2. Trash is picked up on Tuesdays.");
  assert.equal(ask(M, "bulk pickup", set).note, "No bulk pickup is listed for Mon Nov 30 – Tue Dec 8.");
  // The shipped topics still answer.
  assert.equal(ask(M, "is there school on dec 24", set).ids, "hol0");
  // Switched off: ordinary words, as any search; the same as the module
  // without it. Nothing that day has them: said so, and nothing else listed.
  const off = ask(M, "is there recycling pickup tomorrow", { ...set, topics: ALL_ON });
  assert.equal(off.words + " | " + off.note, "recycling pickup | No event mentions “recycling” on Tue Dec 1.");
  // The trash pickup that day has the name's last word: a possible match.
  assert.equal(off.ids, "trash1");
  assert.equal(whole(off), whole(ask(freshModule(), "is there recycling pickup tomorrow", { topics: ALL_ON })));
  // A module without it does not know it.
  assert.equal(ask(freshModule(), "garbage day", listed).subjects, "");
});

test("example topic in the browser: a script after search.js", () => {
  const ctx = vm.createContext({});
  for (const f of ["search.js", ...SHIPPED.map((f) => "topics/" + f)]) vm.runInContext(fs.readFileSync(path.join(WEB, f), "utf8"), ctx, { filename: f });
  vm.runInContext(fs.readFileSync(EXAMPLE, "utf8"), ctx, { filename: "trash-pickup.js" });
  const CS = ctx.CalendarSearch;
  assert.equal(CS.topics().join(","), "school-calendar,school-sports,civic-meetings,trash-pickup");
  const set = { topics: [...ALL_ON, "trash-pickup"], pickup_days: { recycling: "friday" } };
  assert.equal(ask(CS, "is there recycling pickup tomorrow", set).note, "No recycling pickup is listed for Tue Dec 1. Recycling is picked up on Fridays.");
  assert.equal(ask(CS, "is there recycling pickup tomorrow", { pickup_days: { recycling: "friday" } }).note, "No event mentions “recycling” on Tue Dec 1.");
});

test("two sites in one process: a site's own topics are on only where its list names them", async (t) => {
  const site = checkout(t, {
    "site-topics/trash-pickup.js": fs.readFileSync(EXAMPLE, "utf8"),
    "site-topics/school-sports.js": topicFile('{ name: "school-sports", order: 20, words: { siteGames: "frisbee" } }'),
  });
  const C = site.search(), check = site.site().checkSearch;
  // Site a lists its own topics; site b has no list; site c lists the
  // shipped names only (school-sports is then the file in site-topics/).
  const a = check({ topics: [...ALL_ON, "trash-pickup"], pickup_days: { trash: "tuesday" } });
  const b = check({ pickup_days: { trash: "tuesday" } });
  const c = check({ topics: ALL_ON });
  assert.equal(a.problems.length + c.problems.length, 0);
  assert.equal(b.problems.join(" "), "search.pickup_days is a setting of the search topic trash-pickup, which is off; ignored.");
  assert.equal(C.topicsFor(a.value).join(","), "school-calendar,school-sports,civic-meetings,trash-pickup");
  assert.equal(C.topicsFor(b.value).join(","), "school-calendar,school-sports,civic-meetings");
  assert.equal(b.value.topic_files, undefined);
  assert.equal("pickup_days" in b.value, false);
  assert.equal(JSON.stringify(c.value.topic_files), '["site-topics/school-sports.js"]');
  // b gets the shipped topics, though a's were loaded first.
  assert.equal(ask(C, "garbage day", a.value).subjects, "pickup-trash");
  assert.equal(ask(C, "garbage day", b.value).subjects, "");
  assert.equal(ask(C, "boys basketball", a.value).sports, "undefined");
  assert.equal(ask(C, "boys basketball", b.value).sports, "basketball/boys");
  assert.equal(ask(C, "boys basketball", c.value).sports, "undefined");
  // Each site's page answers as the server does for it.
  for (const v of [a.value, b.value, c.value]) {
    const P = await page(site.web, { search: v });
    assert.equal(P.topicsFor(v).join(","), C.topicsFor(v).join(","));
    for (const text of ["garbage day", "boys basketball", "is there school on dec 24"]) {
      const x = whole(ask(C, text, v)), y = whole(ask(P, text, v));
      assert.equal(x === y, true, `${text}: ${firstDiff(x, y)}`);
    }
  }
});

test("a site topic file that cannot be loaded: a shipped name keeps the shipped topic, and the warning says what is on", (t) => {
  const site = checkout(t, { "site-topics/school-sports.js": 'throw new Error("oops");\n' });
  const C = site.search(), check = site.site().checkSearch;
  const r = check({ topics: [...ALL_ON, "school-calender"] });
  assert.equal(
    r.problems.join("\n"),
    [
      "search.topics: site-topics/school-sports.js: could not load: oops; the shipped topic school-sports is used instead.",
      'search.topics: "school-calender" is not a search topic (no web/calendar/topics/school-calender.js or site-topics/school-calender.js); ignored.',
      "search.topics: on: school-calendar, school-sports, civic-meetings; off: none.",
    ].join("\n"),
  );
  assert.equal(JSON.stringify(r.value.topics), JSON.stringify(ALL_ON));
  assert.equal(r.value.topic_files, undefined);
  assert.equal(ask(C, "boys basketball", r.value).sports, "basketball/boys");
  // A list with its one name misspelled: both off, and said.
  assert.equal(check({ topics: ["school-calender"] }).problems.at(-1), "search.topics: on: none; off: school-calendar, school-sports, civic-meetings.");
});

test("a topic that is off takes no names; of two that are on and share one, the later is off", () => {
  const M = freshModule();
  // A site's own sports topic with its own "teams" and "game": fine while
  // school sports is off.
  M.topic(() => ({ name: "my-sports", settings: { teams: ["Hawks"] }, words: { game: "match" } }));
  const mine = { topics: ["school-calendar", "my-sports"] };
  assert.equal(M.topicsFor(mine).join(","), "school-calendar,my-sports");
  assert.equal(JSON.stringify(M.settings(mine).teams), '["Hawks"]');
  assert.equal(M.problems().length, 0);
  // Both on: the one that runs later is off for that site, and said.
  const both = { topics: [...ALL_ON, "my-sports"] };
  assert.equal(M.topicsFor(both).join(","), "school-calendar,school-sports,civic-meetings");
  assert.equal(M.problems().map((p) => `${p.topic}/${p.hook}: ${p.message}`).join(" "), 'my-sports/topics: off where school-sports is on: both have the word table "game"');
  const x = whole(ask(M, "boys basketball", both)), y = whole(ask(S, "boys basketball"));
  assert.equal(x === y, true, firstDiff(x, y));
  // Names the core has stay refused.
  assert.throws(() => M.topic(() => ({ name: "x", settings: { cheap: 5 } })), /"cheap" is taken/);
  assert.throws(() => M.topic(() => ({ name: "x", words: { same: [] } })), /"same" is taken/);
});

test("the page: site topic files load beside each other, and ready never waits more than 3 s", async (t) => {
  const site = checkout(t, {
    "site-topics/trash-pickup.js": fs.readFileSync(EXAMPLE, "utf8"),
    "site-topics/stall.js": topicFile('{ name: "stall", words: { stalled: "zzz" } }'),
  });
  const v = { topics: [...ALL_ON, "stall", "trash-pickup"], topic_files: ["site-topics/stall.js", "site-topics/trash-pickup.js"] };
  // One file never answers, beside one that loads.
  const o = { hang: ["site-topics/stall.js"] }, t0 = Date.now();
  const P = await page(site.web, { search: v }, undefined, o);
  const waited = Date.now() - t0;
  assert.equal(waited >= 2900 && waited < 4500, true, `waited ${waited} ms`);
  assert.equal(P.topicsFor(v).join(","), "school-calendar,school-sports,civic-meetings,trash-pickup");
  assert.equal(P.problems().map((p) => `${p.topic}/${p.hook}: ${p.message}`).join(" "), "stall/site: did not load within 3 s (/calendar/assets/site-topics/stall.js); the search runs without it");
  // It comes in later: on from then, and said.
  o.release("site-topics/stall.js");
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(P.topicsFor(v).join(","), "school-calendar,school-sports,civic-meetings,stall,trash-pickup");
  assert.equal(P.problems().at(-1).message, "came in after 3 s; on from now");
  // Alone, never answering: the same limit.
  const t1 = Date.now();
  await page(site.web, { search: { topics: ["stall"], topic_files: ["site-topics/stall.js"] } }, undefined, { hang: ["site-topics/stall.js"] });
  assert.equal(Date.now() - t1 < 4500, true);
  // calendar.js shows the events without waiting for it, and reads the
  // question again once ready settles.
  const src = fs.readFileSync(path.join(WEB, "calendar.js"), "utf8");
  assert.equal(/SEARCH\.ready/.test(src.slice(src.indexOf("async function load()"), src.indexOf("async function loadMine"))), false);
  assert.match(src, /SEARCH\.ready\.then\(\(\) => \{\s*readKey = "";\s*if \(loaded\) render\(\);\s*\}\);/);
});

test("the page: a site topic file's address, and a file that fails or adds no topic of its name", async (t) => {
  const site = checkout(t, {
    "site-topics/trash-pickup.js": fs.readFileSync(EXAMPLE, "utf8"),
    "site-topics/boom.js": 'throw new Error("boom");\n',
    "site-topics/quiet.js": "// nothing here\n",
    "site-topics/wrong.js": topicFile('{ name: "other-name" }'),
  });
  // search.js's own address with a query that holds a slash, and a hash.
  const o = { base: "https://calendar.example.org/calendar/assets/", query: "?v=2026/11#top" };
  const P = await page(site.web, { search: { topics: ["trash-pickup"], topic_files: ["site-topics/trash-pickup.js"] } }, undefined, o);
  assert.equal(o.ctx.appended.join(" "), "https://calendar.example.org/calendar/assets/site-topics/trash-pickup.js");
  assert.equal(P.topicsFor({ topics: ["trash-pickup"] }).join(","), "trash-pickup");
  // Each failure in problems() (and the console), by file.
  const files = ["boom", "quiet", "wrong"];
  const Q = await page(site.web, { search: { topics: files, topic_files: files.map((f) => `site-topics/${f}.js`) } });
  const said = Object.fromEntries(Q.problems().map((p) => [p.topic, p.message]));
  assert.equal(said.boom, "its script failed: Uncaught boom");
  assert.equal(said.quiet, 'its script ran but did not add the topic "quiet"');
  assert.match(said.wrong, /^its script failed: Uncaught CalendarSearch\.topic: topic "other-name": while the site's topic files load, only the topics they are named after are added$/);
  assert.equal(Q.topicsFor({ topics: [...files, "other-name"] }).join(","), "");
});

test("each topic failure reaches the reporter (the server's log) once", () => {
  const M = freshModule(), seen = [];
  M.topic(() => ({ name: "flaky", fit: () => { throw new Error("fit failed"); } }));
  M.reportProblems((p) => seen.push(`${p.topic}/${p.hook}: ${p.message}`));
  const on = { topics: [...ALL_ON, "flaky"] };
  for (let i = 0; i < 3; i++) for (const text of ["boys basketball", "craft"]) ask(M, text, on);
  assert.equal(seen.join(" | "), "flaky/fit: fit failed");
  assert.equal(M.problems()[0].count > 3, true);
  // A try that is undone (a core error) is never handed over.
  const q = ask(M, "knitting", on).q;
  assert.throws(() => M.run({ ...q, exclude: { ...q.exclude, words: 5 } }, EVENTS));
  assert.equal(seen.length, 1);
  // A reporter set later gets those kept so far, once.
  const later = [];
  M.reportProblems((p) => later.push(p.topic));
  M.reportProblems((p) => later.push(p.topic));
  assert.equal(later.join(","), "");
  M.topic(() => ({ name: "late", about: () => { throw new Error("late"); } }));
  ask(M, "craft", { topics: [...ALL_ON, "late"] });
  assert.equal(later.join(","), "late");
});

test("the toolkit's tables are read-only", () => {
  const M = freshModule();
  assert.throws(() => M.topic((core) => (core.EN.same.push(["a", "b"]), { name: "writer" })), /define\(core\) failed/);
  assert.throws(() => M.topic((core) => ((core.EN.dropIn = "x"), { name: "writer" })), /define\(core\) failed/);
  assert.equal(whole(ask(M, "drop in yoga")), whole(ask(S, "drop in yoga")));
});
