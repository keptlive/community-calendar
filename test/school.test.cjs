"use strict";
// School calendar and school sports questions, on an invented district.
// Every name, team and date is made up.
//
// Assertions compare short strings only (see search.test.cjs).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const S = require("../web/calendar/search.js");
const lib = require("../server/calendar/lib");
const { checkSearch } = require("../server/calendar/site");
const { createServer } = require("../server");

const NY = "America/New_York";
// Mondays at 10:00 in New York, and the days around the winter break.
const AT = {
  nov: "2026-11-30T15:00:00Z", // before the winter break
  dec23: "2026-12-23T15:00:00Z", // the half day before it
  dec28: "2026-12-28T15:00:00Z", // inside it
  jan4: "2027-01-04T15:00:00Z", // just after it
  feb12: "2027-02-12T15:00:00Z", // the Friday before Presidents' Day
  fri: "2026-12-04T15:00:00Z", // a Friday
};
const TEAMS = { teams: ["Rams", "Riverton High"] };

const base = { status: "scheduled", setting: "unknown", registration: "unknown", ages: [], tags: [], cost: "", time: "", end_time: "", locality: "local", description: "" };
const school = (id, title, date, end, more = {}) => ({ ...base, id, title, date, end_date: end || date, all_day: !more.time, category: "schools", source: "Riverton School District", source_key: "schools", location: "Riverton School District", ...more });
const other = (id, title, date, more = {}) => ({ ...base, id, title, date, end_date: date, time: "18:00", all_day: false, category: "events", source: "Riverton Public Library", source_key: "library", location: "Riverton Public Library", ...more });
const days = (prefix, title, list) => list.map((d, i) => school(prefix + i, title, d));
// The invented district's year: closings written several ways (a run of
// one-day entries in capitals, one entry over several days, a holiday on
// its own), observance markers that are not days off, a half day, a staff
// day, exams over several days, board and parent meetings.
const DISTRICT = [
  school("thx", "No School - Thanksgiving Recess", "2026-11-26", "2026-11-27"),
  school("boe1", "Board of Education Business Meeting", "2026-12-02", "", { time: "19:30" }),
  school("pto", "PTO Monthly Meeting", "2026-12-03", "", { time: "09:30" }),
  school("hanukkah", "Hanukkah (first night)", "2026-12-04"),
  school("boec", "BOE Finance Committee", "2026-12-09", "", { time: "17:30" }),
  school("staff", "Professional Development Day - Staff Only", "2026-12-14"),
  school("concert", "Band and Chorus Winter Concert", "2026-12-17", "", { time: "19:00", location: "Riverton High School" }),
  school("half", "Half Day - Students Dismissed at 11:30", "2026-12-23"),
  ...days("hol", "NO SCHOOL - WINTER HOLIDAY", ["2026-12-24", "2026-12-25", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"]),
  school("kwanzaa", "First Day of Kwanzaa", "2026-12-26"),
  school("orthodox", "Orthodox Christmas", "2027-01-07"),
  school("mlk", "SCHOOLS CLOSED - MLK DAY", "2027-01-18"),
  school("boe2", "Board of Education Budget Hearing", "2027-01-20", "", { time: "19:00" }),
  school("exams", "Midyear Exams - High School", "2027-01-25", "2027-01-28"),
  school("cards", "Report Cards Posted Online", "2027-02-09"),
  school("pres", "Presidents' Day - No School", "2027-02-15"),
  school("win", "Winter Break Week - No School", "2027-02-16", "2027-02-19"),
  school("psat", "PSAT Testing - Grade 10", "2027-03-03"),
  // A single staff day off in March, before the spring break.
  school("staff2", "No School for Students - Staff Workshop Day", "2027-03-05"),
  school("eid", "Eid al-Fitr (observed)", "2027-03-10"),
  school("ptc", "Parent-Teacher Conferences (Elementary)", "2027-03-11", "", { time: "13:00" }),
  school("early", "Early Dismissal for Conferences", "2027-03-11"),
  school("pics", "Picture Day Retakes", "2027-03-17"),
  ...days("spr", "Spring Break - No School", ["2027-04-12", "2027-04-13", "2027-04-14", "2027-04-15", "2027-04-16"]),
  school("passover", "First Day of Passover", "2027-04-22"),
  school("last", "Final Day of Classes", "2027-06-22"),
  // Look-alikes from other sources.
  other("council", "Riverton Town Council Meeting", "2026-12-10", { source: "Town of Riverton", source_key: "town" }),
  other("towncon", "Riverton Community Band Holiday Concert", "2026-12-13", { source: "Town of Riverton", source_key: "town" }),
  other("parksboard", "Parks Board Monthly Meeting", "2026-12-14", { source: "Town of Riverton", source_key: "town" }),
  other("libearly", "Library Closes Early - Christmas Eve", "2026-12-24", { all_day: true, time: "" }),
  other("crafts", "Craft Morning for Kids", "2026-12-29", { ages: ["Kids"], time: "10:00" }),
];
const game = (id, title, date, time, tags, more = {}) => ({ ...base, id, title, date, end_date: date, time, all_day: false, category: "schools", source: "Riverton High School Athletics", source_key: "athletics", location: /\(away\)/.test(title) ? "Away" : "Riverton High School", tags: [...tags, "school sports"], ...more });
const SPORTS = [
  game("hockey", "Boys Varsity Ice Hockey vs. Lakeside (home)", "2026-11-30", "19:00", ["hockey", "boys", "varsity", "home"]),
  game("bbg", "Girls Varsity Basketball at Maple Hollow High School (away)", "2026-12-04", "18:00", ["basketball", "girls", "varsity", "away"]),
  game("bbb", "Boys Varsity Basketball vs. Lakeside (home)", "2026-12-04", "19:30", ["basketball", "boys", "varsity", "home"]),
  game("bbgjv", "Girls JV Basketball vs. Lakeside (home)", "2026-12-02", "16:30", ["basketball", "girls", "jv", "home"]),
  game("fb", "Boys Varsity Football vs. Northfield (home)", "2026-12-04", "18:00", ["football", "boys", "varsity", "home"]),
  game("fbjv", "Boys JV Football at Northfield (away)", "2026-12-05", "10:00", ["football", "boys", "jv", "away"]),
  game("socb", "Boys Varsity Soccer vs. Lakeside (home)", "2026-12-01", "15:45", ["soccer", "boys", "varsity", "home"]),
  game("socg", "Girls Varsity Soccer at Hillcrest (away)", "2026-12-05", "11:00", ["soccer", "girls", "varsity", "away"]),
  game("socjv", "Boys JV Soccer vs. Lakeside (home)", "2026-12-03", "15:45", ["soccer", "boys", "jv", "home"]),
  game("wres", "Boys Varsity Wrestling vs. Northfield (home)", "2026-12-09", "17:00", ["wrestling", "boys", "varsity", "home"]),
  game("swim", "Coed Varsity Swim Meet at Lakeside (away)", "2026-12-10", "16:00", ["swimming", "coed", "varsity", "away"]),
  game("track", "Boys Varsity Indoor Track Meet at Armory (away)", "2026-12-12", "09:00", ["track", "boys", "varsity", "away"]),
  game("lax", "Girls Modified Lacrosse vs. Hillcrest (home)", "2027-03-30", "16:00", ["lacrosse", "girls", "modified", "home"]),
  game("bbpp", "Boys Varsity Basketball vs. Hillcrest (home)", "2026-12-11", "19:30", ["basketball", "boys", "varsity", "home"], { status: "postponed" }),
  game("bbcx", "Girls Varsity Basketball vs. Northfield (home)", "2026-12-08", "18:00", ["basketball", "girls", "varsity", "home"], { status: "canceled" }),
  // Called off in the title only.
  game("vbpp", "POSTPONED - Girls Varsity Volleyball vs. Lakeside (home)", "2026-12-07", "17:00", ["volleyball", "girls", "varsity", "home"]),
  other("parktrack", "Track Open Hours at Riverton Park", "2026-12-05", { source: "Town of Riverton", source_key: "town", location: "Riverton Park" }),
  other("chess", "Chess for Kids", "2026-12-04", { ages: ["Kids"] }),
  other("opengym", "Basketball Open Gym", "2026-12-03", { source: "Town of Riverton", source_key: "town", location: "Community Center" }),
  other("swimles", "Swim Lessons", "2026-12-05", { source: "Riverton YMCA", source_key: "ymca", location: "YMCA Pool" }),
  other("clinic", "Girls Basketball Clinic", "2026-12-06", { source: "Town of Riverton", source_key: "town", location: "Community Center", ages: ["Grades 3-5"] }),
  other("boardgames", "Board Game Night", "2026-11-30", { time: "18:30" }),
  other("videogames", "Video Game Tournament", "2026-12-06", { time: "13:00" }),
];
const ALL = [...DISTRICT, ...SPORTS];
const GAME_IDS = new Set(SPORTS.filter((e) => e.source_key === "athletics").map((e) => e.id));

// One answer as a short string: id, the run of a closing ("[12-24..01-01]"),
// "~" for the lower tier, "!" and the status when called off.
const md = (d) => d.slice(5);
const show = (r) =>
  r.results
    .map((x) => x.id + (x.span ? `[${md(x.span.from)}..${md(x.span.to)}]` : "") + (x.tier === 2 ? "~" : "") + (x.status !== "scheduled" ? "!" + x.status : ""))
    .join(" ");
const idsOf = (r) => r.results.map((x) => x.id);
function ask(text, now, events = ALL, settings = TEAMS, options = {}) {
  const q = S.read(text, { now: new Date(now), timezone: NY, events, settings });
  return { q, r: S.run(q, events, options) };
}

// [when asked, question, the answers, the note (null: none)]
const SCHOOL = [
  ["nov", "is there school on december 24", "hol0[12-24..01-01]", null],
  // The half day before the break is not a day off.
  ["nov", "is there school on december 23", "", "No school closing is listed for Wed Dec 23."],
  ["nov", "when is winter break", "hol0[12-24..01-01]", null],
  ["nov", "no school in january", "hol6[12-24..01-01] mlk[01-18..01-18]", null],
  ["nov", "next day off from school", "hol0[12-24..01-01] mlk[01-18..01-18] pres[02-15..02-19] staff2[03-05..03-05] spr0[04-12..04-16]", null],
  ["nov", "february break", "pres[02-15..02-19]", null],
  ["nov", "mid-winter recess", "pres[02-15..02-19]", null],
  ["nov", "when is spring break", "spr0[04-12..04-16]", null],
  ["nov", "christmas break", "hol0[12-24..01-01]", null],
  ["nov", "thanksgiving break", "", "Thanksgiving break ended Fri Nov 27; no later one is listed."],
  ["nov", "half days", "half early", null],
  ["nov", "early dismissal", "early half", null],
  ["nov", "parent teacher conferences", "ptc", null],
  ["nov", "when do report cards come out", "cards", null],
  ["nov", "midyear exams", "exams", null],
  ["nov", "school concert", "concert towncon~", null],
  ["nov", "is there school tomorrow", "", "No school closing is listed for Tue Dec 1."],
  ["nov", "is school open friday", "", "No school closing is listed for Fri Dec 4."],
  // The board's own meetings first; its committees follow.
  ["nov", "school board meeting", "boe1 boe2 boec~", null],
  // The words as written first, then the short form.
  ["nov", "board of education", "boe1 boe2 boec~", null],
  ["nov", "pta meeting", "pto", null],
  ["nov", "when does school start again after christmas", "hol0[12-24..01-01]", "School closings end Fri Jan 1; school is back Mon Jan 4."],
  ["nov", "picture day", "pics", null],
  ["nov", "psat", "psat", null],
  ["nov", "is school closed on presidents day", "pres[02-15..02-19]", null],
  ["nov", "no school dec 24", "hol0[12-24..01-01]", null],
  ["nov", "days off", "hol0[12-24..01-01] mlk[01-18..01-18] pres[02-15..02-19] staff2[03-05..03-05] spr0[04-12..04-16]", null],
  ["nov", "when is school closed", "hol0[12-24..01-01] mlk[01-18..01-18] pres[02-15..02-19] staff2[03-05..03-05] spr0[04-12..04-16]", null],
  ["nov", "kids crafts over winter break", "crafts", null],
  ["dec23", "is there school tomorrow", "hol0[12-24..01-01]", null],
  ["dec28", "when is winter break", "hol2[12-24..01-01]", null],
  ["dec28", "is there school tomorrow", "hol3[12-24..01-01]", null],
  ["dec28", "when do we go back to school", "hol2[12-24..01-01]", "School closings end Fri Jan 1; school is back Mon Jan 4."],
  // Just after: the district's February "Winter Break Week" is the next one.
  ["jan4", "when is winter break", "pres[02-15..02-19]", null],
  ["jan4", "christmas break", "", "Christmas break ended Fri Jan 1; no later one is listed."],
  ["jan4", "when does school start again after christmas", "", "School closings ended Fri Jan 1."],
  ["jan4", "next day off", "mlk[01-18..01-18] pres[02-15..02-19] staff2[03-05..03-05] spr0[04-12..04-16]", null],
  ["jan4", "is there school tomorrow", "", "No school closing is listed for Tue Jan 5."],
  ["feb12", "is there school monday", "pres[02-15..02-19]", null],
  ["feb12", "when is winter break", "pres[02-15..02-19]", null],
];

test("school calendar: closings, breaks, days off and school terms", () => {
  for (const [at, text, want, note] of SCHOOL) {
    const { r } = ask(text, AT[at], DISTRICT);
    assert.equal(show(r), want, `${text} (${at})`);
    assert.equal(r.note, note, `${text} (${at}): note`);
  }
});

test("school calendar: the reading, the run's days and the other winter break", () => {
  const { q, r } = ask("when is winter break", AT.nov, DISTRICT);
  assert.equal(q.label, "winter break, Thu Dec 24 – Fri Jan 1, from the school calendar");
  // The district also calls its February week "Winter Break Week".
  assert.equal(q.alternative.label, "Mon Feb 15 – Fri Feb 19");
  assert.equal(JSON.stringify(r.results[0].span), '{"from":"2026-12-24","to":"2027-01-01","days":7}');
  // Observance markers and the staff day are not days off.
  for (const t of ["days off", "when is school closed", "no school in december"]) {
    const ids = show(ask(t, AT.nov, DISTRICT).r).split(" ").map((x) => x.replace(/[[~!].*$/, ""));
    for (const marker of ["hanukkah", "kwanzaa", "orthodox", "passover", "eid", "staff", "exams"]) assert.ok(!ids.includes(marker), `${t}: ${marker}`);
  }
  // School terms search the whole listed school year, and say so.
  const half = ask("half days", AT.nov, DISTRICT).q;
  assert.equal(half.when[0].to, "2027-06-22");
  assert.match(half.label, /school year, to Tue Jun 22$/);
  // Spring break asked in November finds April: the run named spring, not
  // the single staff day off in March, and that day is not offered.
  const spring = ask("spring break", AT.nov, DISTRICT).q;
  assert.equal(spring.when[0].from + "/" + spring.when[0].to, "2027-04-12/2027-04-16");
  assert.equal(spring.alternative, null);
  // A break as the time of something else is a window, not a closing.
  const crafts = ask("kids crafts over winter break", AT.nov, DISTRICT).q;
  assert.equal(crafts.when[0].from + "/" + crafts.when[0].to, "2026-12-24/2027-01-01");
  // Look-alikes from other sources stay below school entries, or out.
  assert.ok(!show(ask("school board meeting", AT.nov, DISTRICT).r).includes("parksboard"));
  assert.ok(!show(ask("early dismissal", AT.nov, DISTRICT).r).includes("libearly"));
});

test("school calendar: a weekday missing from a recess list still joins the run", () => {
  const list = [
    school("a", "Winter Holiday - No School", "2026-12-24"),
    school("b", "Winter Holiday - No School", "2026-12-28", "2027-01-01"),
  ];
  assert.equal(show(ask("winter break", AT.nov, list).r), "a[12-24..01-01]");
});

// [question, the answers]; asked Monday Nov 30 with the team names set.
const GAMES = [
  ["girls basketball", "bbgjv bbg bbcx!canceled opengym~ clinic~"],
  ["varsity soccer schedule", "socb socg"],
  ["jv football", "fbjv"],
  ["track meet", "track"],
  ["wrestling", "wres"],
  ["swim meet", "swim"],
  ["modified lacrosse", "lax"],
  ["home games this week", "hockey socb bbgjv socjv fb bbb"],
  ["away games saturday", "fbjv socg"],
  ["is there a home football game friday", "fb"],
  ["who do they play friday", "fb bbg bbb"],
  ["rams game tonight", "hockey"],
  ["mens basketball", "bbb bbpp!postponed opengym~"],
  ["boys' soccer", "socb socjv"],
  ["v basketball", "bbg bbb bbcx!canceled bbpp!postponed"],
  ["chess", "chess"],
  // A game, match or meet alone means the school's games.
  ["is there a game tonight", "hockey boardgames~"],
  ["any matches saturday", "fbjv socg"],
];

test("school sports: sport, level, boys or girls, home or away, team names", () => {
  for (const [text, want] of GAMES) assert.equal(show(ask(text, AT.nov).r), want, text);
  // No game that day: a note, and the next games, soonest first.
  const sunday = ask("is there a game sunday", AT.nov);
  assert.equal(sunday.r.note, "No games are listed for Sun Dec 6. The next is Wed Dec 9.");
  // Games on other days are not listed (no game on a later Sunday; see
  // docs/search.md); the reading offers them.
  assert.equal(show(sunday.r), "");
  // "next": the soonest first.
  assert.equal(show(ask("next home game", AT.nov).r).split(" ").slice(0, 3).join(" "), "hockey socb bbgjv");
  assert.equal(show(ask("the next basketball game", AT.nov).r).split(" ")[0], "bbgjv");
  assert.equal(show(ask("next game", AT.nov).r).split(" ").slice(0, 2).join(" "), "hockey socb");
  // The team's name means its games; the whole listed season.
  const team = ask("when do the rams play", AT.nov);
  assert.equal(team.r.total, 16);
  // "game night", "board games", "video games" stay what they are.
  for (const [t, first] of [["board games", "boardgames"], ["game night", "boardgames"], ["video games", "videogames"]]) {
    const got = show(ask(t, AT.nov).r).split(" ");
    assert.equal(got[0], first, t);
    assert.ok(!got.includes("hockey"), t);
  }
  // With other words, "game" is not about the school's games.
  assert.equal(show(ask("chess game tonight", AT.nov).r).includes("hockey"), false);
  assert.match(team.q.label, /^school sports · the season, to Tue Mar 30$/);
  // Without the setting the name is only a word.
  assert.match(ask("rams game tonight", AT.nov, ALL, {}).q.label, /^“rams game” · tonight/);
  // A game called off in its title shows as such.
  assert.equal(show(ask("volleyball", AT.nov).r), "vbpp!postponed");
  // A sport is a telling word: no basketball, nothing for girls instead.
  const noGames = [other("code", "Girls Who Code", "2026-12-03"), game("soc", "Boys Varsity Soccer vs. Lakeside (home)", "2026-12-01", "15:45", ["soccer"])];
  assert.equal(ask("girls basketball", AT.nov, noGames).r.total, 0);
  // Without school games, a sport is an ordinary word.
  const rec = [other("rec", "Basketball Open Gym", "2026-12-03", { source: "Town of Riverton", source_key: "town" })];
  assert.equal(show(ask("basketball", AT.nov, rec).r), "rec");
});

test("school sports: team names are checked like other settings", () => {
  assert.equal(JSON.stringify(checkSearch({ teams: ["Rams"] }).value.teams), '["Rams"]');
  assert.equal(checkSearch({ teams: "Rams" }).problems.length, 1);
  assert.equal(JSON.stringify(checkSearch({ school_terms: ["moving up"] }).value.school_terms), '["moving up"]');
  assert.equal(checkSearch({ school_terms: [3] }).problems.length, 1);
});

// The next Monday at least a week ahead, so a two-day closing is two school days.
function weekdaysAhead(today) {
  const d = lib.addDays(today, 7), wd = new Date(d + "T12:00:00Z").getUTCDay();
  return lib.addDays(d, (8 - wd) % 7);
}

test("school dates and games are searched even when school dates are hidden; note, span and tier in the API", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-school-"));
  const today = new Date().toISOString().slice(0, 10);
  const d = (n) => lib.addDays(today, n), mon = weekdaysAhead(today);
  fs.writeFileSync(
    path.join(dir, "pipeline-events.json"),
    JSON.stringify([
      school("c1", "Winter Break - No School", mon),
      school("c2", "Winter Break - No School", lib.addDays(mon, 1)),
      game("g1", "Girls Varsity Basketball vs. Lakeside (home)", d(3), "18:00", ["basketball", "girls", "varsity", "home"]),
    ]),
  );
  const site = { timezone: NY, base_url: "https://calendar.example.org", search: TEAMS };
  const app = createServer({ dir, site, collect: false });
  await new Promise((done) => app.server.listen(0, "127.0.0.1", done));
  t.after(() => app.server.close());
  await app.calendar.refresh({ enrich: false });
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const get = async (qs) => (await fetch(origin + "/public/calendar/search?" + qs)).json();
  const breaks = await get("q=days+off&schooldates=0");
  assert.equal(breaks.results.map((r) => r.id + ":" + r.span.days + ":" + r.tier).join(" "), "c1:2:1");
  assert.equal(breaks.note, null);
  assert.equal((await get("q=girls+basketball&schooldates=0")).events.map((e) => e.id).join(" "), "g1");
  assert.equal((await get("q=rams+games&schooldates=0")).events.map((e) => e.id).join(" "), "g1");
  const none = await get("q=is+there+school+tomorrow&schooldates=0");
  assert.equal(none.total, 0);
  // Tomorrow is a school day with no closing, or a Saturday or Sunday.
  assert.match(none.note, /^(?:No school closing is listed for \w{3} \w{3} \d{1,2}|\w{3} \w{3} \d{1,2} is a weekend)\.$/);
});

test("who: an exact age on a day; children named, then everyone, then nothing stated", () => {
  const sat = "2026-12-05";
  const ev = (id, title, more = {}) => ({ ...base, id, title, date: sat, end_date: sat, time: "10:00", all_day: false, category: "events", source: "Riverton Parks", source_key: "parks", location: "Riverton Commons", ...more });
  const list = [
    ev("story", "Storytime", { ages: ["Ages 2-5"], age_min: 2, age_max: 5 }),
    ev("family", "Family Fun Day"),
    ev("kidsclub", "Craft Morning for Kids and Families"),
    ev("walk", "Bird Walk", { description: "All ages welcome." }),
    ev("fair", "Holiday Fair", { ages: ["All ages"] }),
    ev("concert", "Brass Concert"),
    ev("sale", "Book Sale"),
  ];
  const r = ask("for my 4 year old on saturday", AT.nov, list).r;
  const kinds = r.results.map((x) => x.id);
  assert.equal(kinds[0], "story");
  assert.equal(kinds.slice(1, 3).sort().join(" "), "family kidsclub");
  assert.equal(kinds.slice(3).sort().join(" "), "fair walk");
  // Fewer than three of those: the events that state nothing follow.
  const few = ask("for my 4 year old on saturday", AT.nov, list.filter((e) => !["family", "fair"].includes(e.id))).r.results.map((x) => x.id);
  assert.equal(few.slice(0, 3).join(" "), "story kidsclub walk");
  assert.equal(few.slice(3).sort().join(" "), "concert sale");
});

test("outside scores: a stand-out instead of a fixed floor", () => {
  const day = "2026-12-03";
  const ev = (i) => ({ ...base, id: "e" + i, title: "Event " + i, date: day, end_date: day, time: "18:00", all_day: false, category: "events", source: "Riverton Library", source_key: "library", location: "Library" });
  const list = Array.from({ length: 30 }, (_, i) => ev(i));
  // Most score about 0.3; one stands far out, one a little.
  const scores = new Map(list.map((e, i) => [e.id, 0.3 + ((i % 5) - 2) * 0.03]));
  scores.set("e0", 0.9);
  scores.set("e1", 0.55);
  const run = (options) => {
    const q = S.read("quokka", { now: new Date(AT.nov), timezone: NY });
    return S.run(q, list, { extraScores: scores, ...options });
  };
  // Without the option: the floor (0.5) keeps both.
  assert.equal(run({}).results.map((x) => x.id).sort().join(" "), "e0 e1");
  assert.equal(run({}).results[0].confidence, undefined);
  // With it: only the one that stands out, with how far.
  const out = run({ extraStandOut: 3 });
  assert.equal(out.results.map((x) => x.id).join(" "), "e0");
  assert.ok(out.results[0].confidence > 3);
  // The floor, when given, still applies.
  assert.equal(run({ extraStandOut: 3, extraFloor: 0.95 }).total, 0);
  // Under 20 scored events: the floor decides.
  const few = new Map([...scores].slice(0, 10));
  const q = S.read("quokka", { now: new Date(AT.nov), timezone: NY });
  assert.equal(S.run(q, list, { extraScores: few, extraStandOut: 3 }).results.map((x) => x.id).sort().join(" "), "e0 e1");
});

test("local words come from the site's settings: school_terms", () => {
  const list = [
    ...DISTRICT,
    school("moving", "Moving Up Ceremony", "2027-06-18", "", { time: "10:00" }),
    other("career", "Moving Up: Career Workshop", "2026-12-10"),
  ];
  // Without the setting: an ordinary phrase, in the next 90 days.
  const plain = ask("moving up", AT.nov, list, {});
  assert.equal(show(plain.r), "career");
  // With it: a school question, through the school year, school entries first.
  const local = ask("moving up", AT.nov, list, { school_terms: ["moving up"] });
  assert.match(local.q.label, /school year, to Tue Jun 22$/);
  assert.equal(show(local.r), "moving career~");
});

// ------------------------------------------------ review findings, one each
// Entries at the school and near it that are not games.
const AROUND = [
  ...ALL,
  school("grad", "Graduation Ceremony - Class of 2027", "2026-12-18", "", { time: "18:00", location: "Riverton High School" }),
  school("openhouse", "Open House for New Families", "2026-12-08", "", { time: "18:30", location: "Riverton High School" }),
  school("orient", "Freshman Orientation", "2026-12-08", "", { time: "17:00", location: "Riverton High School" }),
  school("play", "Winter Play: The Lighthouse Keeper", "2026-12-11", "", { time: "19:00", location: "Riverton High School" }),
  other("hsswim", "Homeschool Swim Hour", "2026-12-07", { source: "Riverton YMCA", source_key: "ymca", location: "YMCA Pool", time: "13:00" }),
  other("libmusic", "Live Music: The Maple Hollow Trio", "2026-12-04", { time: "19:00" }),
];
const noGameBefore = (r, id) => {
  const ids = idsOf(r), at = ids.indexOf(id);
  return at >= 0 && !ids.slice(0, at).some((x) => GAME_IDS.has(x));
};

test("finding 3: a team name means sports only beside a sport, level, game, schedule or play word, or alone", () => {
  for (const settings of [TEAMS, { teams: ["Rams", "Riverton Rams"] }]) {
    const graduation = ask("riverton high graduation", AT.nov, AROUND, settings);
    assert.equal(graduation.q.sports, null);
    assert.equal(idsOf(graduation.r)[0], "grad");
    assert.ok(!idsOf(graduation.r).some((x) => GAME_IDS.has(x)), "graduation: no games");
    const concert = ask("concert at riverton high", AT.nov, AROUND, settings);
    assert.equal(concert.q.sports, null);
    assert.equal(idsOf(concert.r)[0], "concert");
    const open = ask("riverton high open house", AT.nov, AROUND, settings);
    assert.equal(idsOf(open.r)[0], "openhouse");
    // The school's play is a play, not "the team plays".
    const play = ask("riverton high school play", AT.nov, AROUND, settings);
    assert.equal(play.q.sports, null);
    assert.equal(idsOf(play.r)[0], "play");
  }
  // Beside a sport, a game or a play word, or alone, it still means the games.
  assert.equal(show(ask("riverton high basketball", AT.nov, AROUND).r).split(" ")[0], "bbgjv");
  assert.equal(show(ask("rams tonight", AT.nov, AROUND).r), "hockey");
  assert.equal(ask("rams", AT.nov, AROUND).r.total, 16);
  assert.equal(ask("is riverton high playing friday", AT.nov, AROUND).q.sports.sports.length, 0);
  assert.equal(show(ask("is riverton high playing friday", AT.nov, AROUND).r), "fb bbg bbb");
});

test("finding 4: a level or home/away needs a sport, boys or girls, or a game beside it; who is playing needs nothing else", () => {
  const orientation = ask("freshman orientation", AT.nov, AROUND);
  assert.equal(orientation.q.sports, null);
  assert.equal(show(orientation.r), "orient");
  const swim = ask("home school swim", AT.nov, AROUND);
  assert.equal(swim.q.sports, null);
  assert.equal(idsOf(swim.r)[0], "hsswim");
  const library = ask("who is playing at the library friday", AT.nov, AROUND);
  assert.equal(library.q.sports, null);
  assert.ok(noGameBefore(library.r, "libmusic"), show(library.r));
  // Variations: beside a sport, boys or girls, or a game; a chain of them; alone.
  assert.equal(show(ask("jv this weekend", AT.nov, AROUND).r), "fbjv");
  assert.equal(show(ask("girls jv basketball", AT.nov, AROUND).r), "bbgjv");
  assert.equal(show(ask("home and away games saturday", AT.nov, AROUND).r), "fbjv socg");
  assert.equal(show(ask("away", AT.nov, AROUND).r).split(" ").slice(0, 2).join(" "), "bbg fbjv");
  assert.equal(show(ask("who is playing friday", AT.nov, AROUND).r), "fb bbg bbb");
  // "at home" alone is about things to do at home, not home games.
  assert.equal(ask("things to do at home", AT.nov, AROUND).q.sports, null);
});

test("finding 5: back to school night is an event, not the end of a break", () => {
  const list = [
    ...DISTRICT,
    school("btsn", "Back-to-School Night - Middle School", "2027-01-14", "", { time: "18:30" }),
    school("picnic", "PTO Back to School Picnic", "2027-01-16", "", { time: "12:00" }),
    other("sale", "Back to School Sale", "2026-12-12", { source: "Riverton Shops", source_key: "shops" }),
  ];
  const night = ask("back to school night", AT.nov, list);
  assert.equal(night.q.closings, false);
  assert.equal(night.r.note, null);
  assert.equal(idsOf(night.r)[0], "btsn");
  assert.equal(idsOf(ask("back to school picnic", AT.nov, list).r)[0], "picnic");
  assert.equal(idsOf(ask("back to school sale", AT.nov, list).r)[0], "sale");
  assert.equal(idsOf(ask("back-to-school night", AT.nov, list).r)[0], "btsn");
  // The question about the end of a break is unchanged.
  const back = ask("back to school", AT.dec28, list);
  assert.equal(back.r.note, "School closings end Fri Jan 1; school is back Mon Jan 4.");
});

test("finding 6: reopening, half days and meetings are not closings", () => {
  const list = [
    ...DISTRICT,
    school("exec", "BOE Meeting - Executive Session (Closed)", "2026-12-16", "", { time: "18:00" }),
    school("reopen", "Schools Reopen After Winter Break", "2027-01-04"),
    school("before", "Last Day Before Spring Break - Half Day", "2027-04-09"),
    school("resume", "Spring Recess Ends - Classes Resume", "2027-04-19"),
    school("release", "Early Release - Winter Break Begins", "2026-12-23"),
  ];
  assert.equal(ask("is there school on december 16", AT.nov, list).r.note, "No school closing is listed for Wed Dec 16.");
  assert.equal(show(ask("winter break", AT.nov, list).r), "hol0[12-24..01-01]");
  assert.equal(show(ask("spring break", AT.nov, list).r), "spr0[04-12..04-16]");
  assert.equal(ask("is there school on january 4", AT.nov, list).r.note, "No school closing is listed for Mon Jan 4.");
  assert.equal(ask("is there school on april 19", AT.nov, list).r.total, 0);
  // A day named by "day after" is still a day off.
  const tg = [school("tg", "Thanksgiving - Schools Closed", "2026-11-26"), school("dat", "No School - Day After Thanksgiving", "2026-11-27")];
  assert.equal(show(ask("thanksgiving break", "2026-11-20T15:00:00Z", tg).r), "tg[11-26..11-27]");
});

test("finding 7: only the school calendar's own closings count", () => {
  const music = other("music", "Closed for Holiday", "2026-12-01", { source: "Riverton Music School", source_key: "music_school", all_day: true, time: "" });
  const pto = other("ptosale", "No School Day Bake Sale", "2026-12-02", { source: "Riverton School PTO", source_key: "pto" });
  const list = [...DISTRICT, music, pto];
  const tomorrow = ask("is there school tomorrow", AT.nov, list);
  assert.equal(show(tomorrow.r), "");
  assert.equal(tomorrow.r.note, "No school closing is listed for Tue Dec 1.");
  assert.ok(!show(ask("days off", AT.nov, list).r).includes("music"));
  assert.ok(!show(ask("no school days in december", AT.nov, list).r).includes("ptosale"));
  // It does not join the Thanksgiving recess into a longer run.
  assert.equal(show(ask("thanksgiving break", "2026-11-20T15:00:00Z", list).r), "thx[11-26..11-27]");
});

test("finding 8: a weekend asked about is a weekend, or part of its break", () => {
  const sat = ask("is there school on december 26", AT.nov, DISTRICT);
  assert.equal(show(sat.r), "hol0[12-24..01-01]");
  assert.equal(sat.r.note, null);
  assert.equal(show(ask("is there school on december 27", AT.nov, DISTRICT).r), "hol0[12-24..01-01]");
  const saturday = ask("is there school saturday", AT.nov, DISTRICT);
  assert.equal(saturday.r.total, 0);
  assert.equal(saturday.r.note, "Sat Dec 5 is a weekend.");
  assert.equal(ask("is there school tomorrow", AT.fri, DISTRICT).r.note, "Sat Dec 5 is a weekend.");
  assert.equal(ask("is there school this weekend", AT.nov, DISTRICT).r.note, "Sat Dec 5 – Sun Dec 6 is a weekend.");
  // The Saturday after a break is a weekend, not part of it.
  assert.equal(ask("is there school on january 2", AT.nov, DISTRICT).r.note, "Sat Jan 2 is a weekend.");
  // A weekday the list leaves out inside a break: that break.
  const gap = DISTRICT.filter((e) => e.id !== "hol1");
  assert.equal(show(ask("is there school on december 25", AT.nov, gap).r), "hol0[12-24..01-01]");
});

test("finding 9: default breaks are this school year's, asked any month", () => {
  const none = [other("x", "Story Hour", "2026-12-05")];
  const at = (when) => when.from + "/" + when.to;
  for (const [now, want] of [["2026-11-30T15:00:00Z", "2026-12-24/2027-01-01"], ["2027-01-01T15:00:00Z", "2027-01-01/2027-01-01"], ["2026-12-31T15:00:00Z", "2026-12-31/2027-01-01"], ["2027-03-15T15:00:00Z", "2027-12-24/2028-01-01"], ["2027-07-04T15:00:00Z", "2027-12-24/2028-01-01"]])
    assert.equal(at(ask("winter break", now, none, {}).q.when[0]), want, now);
  const feb = { breaks: { february: "third monday of february..third monday of february +4" } };
  assert.equal(at(ask("february break", "2027-01-10T15:00:00Z", none, feb).q.when[0]), "2027-02-15/2027-02-19");
  assert.equal(at(ask("february break", "2027-03-01T15:00:00Z", none, feb).q.when[0]), "2028-02-21/2028-02-25");
});

test("finding 10: a holiday season that ends in December stays in December", () => {
  const none = [other("x", "Story Hour", "2026-12-05")];
  const at = (q) => q.when[0].from + "/" + q.when[0].to;
  const season = (s) => ({ holiday_season: s });
  assert.equal(at(ask("over the holidays", AT.nov, none, season({ from: "saturday before 12-25", to: "12-31" })).q), "2026-12-19/2026-12-31");
  assert.equal(at(ask("over the holidays", "2026-12-30T15:00:00Z", none, season({ from: "saturday before 12-25", to: "12-31" })).q), "2026-12-30/2026-12-31");
  assert.equal(at(ask("holiday week", AT.nov, none, season({ from: "12-20", to: "12-24" })).q), "2026-12-20/2026-12-24");
  // Ending in January, as by default.
  assert.equal(at(ask("over the holidays", AT.nov, none, {}).q), "2026-12-19/2027-01-01");
  assert.equal(at(ask("over the holidays", "2027-01-01T15:00:00Z", none, {}).q), "2027-01-01/2027-01-01");
});

test("finding 11: a run's closed days are school days, Monday to Friday", () => {
  const span = (list, text = "winter break", now = AT.nov) => JSON.stringify(ask(text, now, list).r.results[0].span);
  assert.equal(span([school("w", "Winter Holiday - No School", "2026-12-23", "2027-01-01")]), '{"from":"2026-12-23","to":"2027-01-01","days":8}');
  assert.equal(span([school("t", "Thanksgiving Recess - No School", "2027-11-24", "2027-11-28")], "thanksgiving break"), '{"from":"2027-11-24","to":"2027-11-28","days":3}');
  assert.equal(span([school("f", "Mid-Winter Recess - No School", "2027-02-13", "2027-02-21")], "february break"), '{"from":"2027-02-13","to":"2027-02-21","days":5}');
});

test("finding 12: separate holidays stay separate; a missing Christmas or New Year's Day joins", () => {
  const ask2 = (list, now = "2027-10-01T14:00:00Z") => show(ask("days off", now, list).r);
  assert.equal(ask2([school("a", "Indigenous Peoples' Day - No School", "2027-10-11"), school("b", "Staff Day - No School", "2027-10-13")]), "a[10-11..10-11] b[10-13..10-13]");
  // One day, then three: still two.
  assert.equal(ask2([school("a", "No School", "2027-10-11"), school("b", "Fall Recess - No School", "2027-10-13", "2027-10-15")]), "a[10-11..10-11] b[10-13..10-15]");
  // Two runs of two days or more around one missing weekday: one break.
  assert.equal(ask2([school("a", "Winter Break - No School", "2027-02-15", "2027-02-16"), school("b", "Winter Break - No School", "2027-02-18", "2027-02-19")], "2027-02-01T14:00:00Z"), "a[02-15..02-19]");
  // New Year's Day left off the list.
  assert.equal(ask2([school("a", "Holiday Break - No School", "2026-12-28", "2026-12-31"), school("b", "No School", "2027-01-04")], AT.nov), "a[12-28..01-04]");
});

test("finding 13: a game that started this evening is still on tonight", () => {
  const at = (iso) => ask("is there a game tonight", iso);
  assert.equal(show(at("2026-12-01T01:30:00Z").r).split(" ")[0], "hockey"); // 8:30 pm
  assert.equal(show(at("2026-12-01T01:50:00Z").r).split(" ")[0], "hockey"); // 8:50 pm
  // Two hours after the start it is over: no more games tonight, and the next.
  const late = at("2026-12-01T02:30:00Z"); // 9:30 pm
  assert.equal(late.r.note, "No more games tonight, Mon Nov 30. The next is Tue Dec 1.");
  // A stated end time is kept.
  const ended = SPORTS.map((e) => (e.id === "hockey" ? { ...e, end_time: "20:00" } : e));
  assert.equal(ask("is there a game tonight", "2026-12-01T01:30:00Z", ended).r.note, "No more games tonight, Mon Nov 30. The next is Tue Dec 1.");
});

test("finding 14: other names of a break reach the setting", () => {
  const none = [other("x", "Story Hour", "2026-12-05")];
  const at = (text, settings, now = AT.nov) => { const q = ask(text, now, none, settings).q; return q.when[0].from + "/" + q.when[0].to + (q.words.length ? " " + q.words.join(" ") : ""); };
  const feb = { breaks: { february: "third monday of february..third monday of february +4" } };
  assert.equal(at("mid-winter recess", feb), "2027-02-15/2027-02-19");
  assert.equal(at("presidents week", feb), "2027-02-15/2027-02-19");
  assert.equal(at("presidents day week", feb), "2027-02-15/2027-02-19");
  assert.equal(at("december break", {}), "2026-12-24/2027-01-01");
  assert.equal(at("christmas vacation", {}), "2026-12-24/2027-01-01");
  // The setting's own names are read the same way.
  assert.equal(at("february break", { breaks: { "Mid-Winter Recess": "02-15..02-19" } }), "2027-02-15/2027-02-19");
  assert.equal(at("spring recess", { breaks: { spring: "04-12..04-16" } }), "2027-04-12/2027-04-16");
  // A month's name takes another name's break only when it lies in that month.
  assert.match(at("march break", { breaks: { spring: "04-12..04-16" } }), / march break$/);
  assert.equal(at("april break", { breaks: { spring: "04-12..04-16" } }), "2027-04-12/2027-04-16");
});

test("makeup games: 'Postponed from' in a title is not postponed", () => {
  const list = [
    game("make", "Girls Varsity Basketball vs. Lakeside (home) - Postponed from Dec 3", "2026-12-10", "18:00", ["basketball", "girls", "varsity", "home"]),
    game("ppd", "POSTPONED - Boys Varsity Basketball vs. Lakeside (home)", "2026-12-11", "18:00", ["basketball", "boys", "varsity", "home"]),
    game("cx", "Girls JV Basketball vs. Lakeside (home) - Canceled", "2026-12-12", "18:00", ["basketball", "girls", "jv", "home"]),
  ];
  assert.equal(show(ask("basketball", AT.nov, list).r), "make ppd!postponed cx!canceled");
});

// Words of a real town must not be in this repository. The list is private:
// a file named by CALENDAR_PRIVATE_WORDS, one word or phrase per line. A line
// "allow: <text>" names an exact text that may stay (a link the site's owner
// chose to show); it is taken out before the scan.
//
// Two passes over each file, lower case, each finding given as the file, the
// line and the number of the word in the list (never the word itself):
// - the text with every run of spaces and line breaks as one space, so a
//   phrase split over two lines is found; the word must stand alone;
// - for words of five or more letters, each run of text between spaces with
//   everything but letters and digits taken out, so a plural ("words") or a
//   word glued into a link or file name ("word-news.example") is found.
function privateWords(text, banned, allowed) {
  let lower = text.toLowerCase();
  // An allowed text becomes spaces, keeping its line breaks (and so the lines).
  for (const a of allowed) lower = lower.split(a).join(a.replace(/[^\n]/g, " "));
  const flat = [], lineOf = [];
  let line = 1;
  for (let i = 0; i < lower.length; i++) {
    const ch = lower[i];
    if (/\s/.test(ch)) {
      if (flat[flat.length - 1] !== " ") flat.push(" "), lineOf.push(line);
      if (ch === "\n") line++;
    } else flat.push(ch), lineOf.push(line);
  }
  const one = flat.join("");
  const letters = (w) => w.replace(/[^\p{L}\p{N}]+/gu, "");
  const chunks = [];
  lower.split("\n").forEach((l, n) => {
    for (const c of l.split(/\s+/)) if (c) chunks.push([letters(c), n + 1]);
  });
  const found = [];
  for (const [i, raw] of banned.entries()) {
    const w = raw.replace(/\s+/g, " ").trim();
    if (!w) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "gu");
    const seen = new Set();
    for (const m of one.matchAll(re)) seen.add(lineOf[m.index]), found.push(`${lineOf[m.index]}: private word ${i + 1}`);
    const bare = letters(w);
    if (bare.replace(/\p{N}+/gu, "").length >= 5) for (const [c, n] of chunks) if (!seen.has(n) && c.includes(bare)) found.push(`${n}: private word ${i + 1} (letters only)`);
  }
  return [...new Set(found)];
}

test("the private-word scan finds split phrases, plurals and glued words, by line", () => {
  // Invented words: the scan itself, on texts written here.
  const banned = ["maple hollow", "pinecrest", "oak", "parcel 12"];
  const scan = (text, allowed = []) => privateWords(text, banned, allowed);
  assert.deepEqual(scan("A fair in Maple\n  Hollow on Sunday."), ["1: private word 1"]);
  assert.deepEqual(scan("line one\nThe Pinecrests play today"), ["2: private word 2 (letters only)"]);
  assert.deepEqual(scan("x\ny\nsee https://maple-hollow-news.example/a"), ["3: private word 1 (letters only)"]);
  assert.deepEqual(scan("logo: img/pinecrest_logo.png"), ["1: private word 2"]);
  assert.deepEqual(scan("logo: img/pinecrestlogo.png"), ["1: private word 2 (letters only)"]);
  assert.deepEqual(scan("PINECREST"), ["1: private word 2"]);
  // Short words only as whole words: "oak" is found, "oaks" and "soak" are not.
  assert.deepEqual(scan("an oak tree"), ["1: private word 3"]);
  assert.deepEqual(scan("oaks soak"), []);
  // Digits stay in the letters-only pass: "parcel 12" is not every "parcel".
  assert.deepEqual(scan("a parcel of land\nsee map-parcel-12.png"), ["2: private word 4 (letters only)"]);
  // An allowed text is taken out first, and the lines after it keep their numbers.
  const link = "https://pinecrest.example/calendar";
  assert.deepEqual(scan(`see ${link}\nand Maple Hollow`, [link]), ["2: private word 1"]);
  assert.deepEqual(scan(`see ${link}`, [link]), []);
});

test("the repository holds no words from the private list", (t) => {
  // The built-in word tables name no places or schools: only general words.
  const tables = JSON.stringify([S.words.sports, S.words.levels, S.words.genders, S.words.schoolTerms, S.words.same, S.words.broader]);
  assert.ok(!/[A-Z]/.test(tables), "built-in words are lower case, general words");
  const file = process.env.CALENDAR_PRIVATE_WORDS;
  if (!file) {
    t.skip("CALENDAR_PRIVATE_WORDS is not set: set it to a file of private words (one per line) to check the repository");
    return;
  }
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).map((w) => w.trim().toLowerCase()).filter(Boolean);
  const allowed = lines.filter((w) => w.startsWith("allow:")).map((w) => w.slice(6).trim()).filter(Boolean);
  const banned = lines.filter((w) => !w.startsWith("allow:"));
  assert.ok(banned.length > 0, "the private list is empty");
  const root = path.join(__dirname, "..");
  // Every file a commit would take: tracked and untracked, not ignored.
  let files;
  try {
    files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
  } catch {
    files = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
        const rel = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!["node_modules", ".git", "data", "demo-data", "models", "__pycache__", ".venv"].includes(entry.name)) walk(rel);
        } else files.push(rel);
      }
    };
    walk("");
  }
  const found = [];
  for (const f of files) {
    if (f.split(/[\\/]/).includes("node_modules")) continue;
    let text;
    try {
      text = fs.readFileSync(path.join(root, f));
    } catch {
      continue; // listed by git but deleted
    }
    if (text.includes(0)) continue; // binary
    for (const x of privateWords(text.toString("utf8"), banned, allowed)) found.push(`${f}:${x}`);
  }
  // Only the file and the line number of the word are shown, never the word.
  assert.deepEqual(found, []);
});

// ------------------------------------- questions asked by hand after the fixes
const BY_HAND = [
  ...AROUND,
  other("tots", "Soccer Tots (ages 2-4)", "2026-12-05", { time: "09:00", source: "Riverton Rec", source_key: "rec", ages: ["Ages 2-4"] }),
  other("camp", "Holiday Break Camp", "2026-12-28", { time: "09:00", source: "Riverton Rec", source_key: "rec", ages: ["Kids"] }),
  other("febcamp", "February Break Art Camp", "2027-02-16", { time: "09:00", source: "Riverton Rec", source_key: "rec", ages: ["Kids"] }),
  other("sundayschool", "Sunday School Pageant Rehearsal", "2026-12-09", { time: "18:00", source: "First Church", source_key: "church" }),
  other("watch", "Home Game Watch Party: Pro Football", "2026-12-06", { time: "13:00", source: "Riverton Taproom", source_key: "taproom" }),
  other("bingo", "Senior Center Bingo", "2026-12-02", { time: "13:00", ages: ["Seniors"] }),
];

test("by hand: the last day, midterms, the day after a holiday, how long", () => {
  for (const t of ["when is the last day of school", "last day of classes", "final day of school"]) assert.equal(idsOf(ask(t, AT.nov, DISTRICT).r)[0], "last", t);
  for (const t of ["when are midterms", "midterm exams", "midyear exams"]) assert.equal(idsOf(ask(t, AT.nov, DISTRICT).r).join(" "), "exams", t);
  assert.equal(show(ask("is there school the day after thanksgiving", "2026-11-20T15:00:00Z", DISTRICT).r), "thx[11-26..11-27]");
  assert.match(ask("the day after christmas", AT.nov, DISTRICT).q.label, /^the day after Christmas, Sat Dec 26/);
  assert.equal(show(ask("is there school on the day after christmas", AT.nov, DISTRICT).r), "hol0[12-24..01-01]");
  assert.equal(show(ask("how long is winter break", AT.nov, DISTRICT).r), "hol0[12-24..01-01]");
  assert.equal(show(ask("how many days off in december", AT.nov, DISTRICT).r), "hol0[12-24..01-01]");
  // "No school" before a day is the same question as "is there school".
  const span = (r) => r.results.map((x) => (x.span ? x.span.from + ".." + x.span.to : x.id)).join(" ");
  assert.equal(span(ask("no school next week", AT.dec23, DISTRICT).r), "2026-12-24..2027-01-01");
  assert.equal(span(ask("no school tomorrow", AT.dec23, DISTRICT).r), "2026-12-24..2027-01-01");
  assert.equal(ask("no school this friday", AT.nov, DISTRICT).r.note, "No school closing is listed for Fri Dec 4.");
});

test("by hand: things to do over a break are events in it, not its closing", () => {
  assert.equal(idsOf(ask("kids activities over february break", AT.nov, BY_HAND).r)[0], "febcamp");
  assert.equal(idsOf(ask("things to do over winter break", AT.nov, BY_HAND).r).slice(0, 2).sort().join(" "), "camp crafts");
  assert.equal(idsOf(ask("winter break for kids", AT.nov, BY_HAND).r).slice(0, 2).sort().join(" "), "camp crafts");
  // The break alone is still its closing.
  assert.equal(show(ask("winter break", AT.nov, BY_HAND).r), "hol0[12-24..01-01]");
  // A break with no name: the one under way, else the next of two days or more.
  const over = ask("what can we do over break", AT.nov, BY_HAND);
  assert.match(over.q.label, /^the next break, Thu Dec 24 – Fri Jan 1/);
  assert.equal(idsOf(over.r).slice(0, 2).sort().join(" "), "camp crafts");
  assert.match(ask("what can we do over break", AT.dec28, BY_HAND).q.label, /^this break, Mon Dec 28 – Fri Jan 1/);
  assert.equal(idsOf(ask("kids camps during the break", AT.nov, BY_HAND).r).join(" "), "camp");
  assert.equal(show(ask("is there school over the break", AT.dec28, BY_HAND).r), "hol2[12-24..01-01]");
});

test("by hand: sunday school, a game watch party, senior night are not dates, games or older adults", () => {
  const sunday = ask("sunday school", AT.nov, BY_HAND);
  assert.equal(sunday.q.when[0].label, "next 90 days");
  assert.equal(idsOf(sunday.r)[0], "sundayschool");
  assert.equal(idsOf(ask("sunday school pageant", AT.nov, BY_HAND).r)[0], "sundayschool");
  for (const t of ["home game watch party", "game watch party", "big game watching party"]) {
    const w = ask(t, AT.nov, BY_HAND);
    assert.equal(w.q.sports, null, t);
    assert.equal(idsOf(w.r)[0], "watch", t);
  }
  for (const t of ["senior night", "senior prom", "senior class trip"]) assert.equal(ask(t, AT.nov, BY_HAND).q.audience, null, t);
  const citizens = ask("senior citizens events", AT.nov, BY_HAND);
  assert.equal(citizens.q.audience.groups.join(" "), "older");
  assert.equal(citizens.q.words.length, 0);
  assert.equal(idsOf(citizens.r)[0], "bingo");
});

test("by hand: sports words with a group, and the school's sports", () => {
  for (const t of ["soccer for toddlers", "basketball for adults", "swimming for kids"]) assert.equal(ask(t, AT.nov, BY_HAND).q.sports, null, t);
  assert.equal(idsOf(ask("soccer for toddlers", AT.nov, BY_HAND).r)[0], "tots");
  assert.equal(show(ask("modified sports", AT.nov, BY_HAND).r), "lax");
  assert.equal(show(ask("jv athletics", AT.nov, BY_HAND).r), "bbgjv socjv fbjv");
  assert.equal(show(ask("varsity sports this weekend", AT.nov, BY_HAND).r), "fb bbg bbb socg");
  // "high school basketball" names the school's games: first kind, not "ages not stated".
  const hs = ask("high school basketball", AT.nov, BY_HAND);
  assert.equal(hs.q.audience, null);
  assert.equal(show(hs.r).split(" ").slice(0, 3).join(" "), "bbgjv bbg bbb");
});

// ------------------------------------------------- second review
// Each answer below was wrong before this change (see the test names).

test("review 2, R1: 'no school' or 'schools closed' in a title is a closing, whatever else it says", () => {
  const list = [
    school("brk", "Winter Break - No School (Classes Resume Jan 4)", "2026-12-24", "2027-01-01"),
    school("mp", "End of Marking Period - No School for Students", "2027-01-22"),
    school("sd", "No School - Staff Development Session", "2027-01-29"),
    school("ret", "Schools Closed - Students Return Monday", "2027-02-05"),
    // The first review's titles stay what they are: not closings.
    school("exec", "BOE Meeting - Executive Session (Closed)", "2026-12-16", "", { time: "18:00" }),
    school("reopen", "Schools Reopen After Winter Break", "2027-01-04"),
    school("resume", "Spring Recess Ends - Classes Resume", "2027-04-19"),
  ];
  assert.equal(show(ask("is there school on december 28", AT.nov, list).r), "brk[12-24..01-01]");
  assert.equal(show(ask("is there school on january 22", AT.nov, list).r), "mp[01-22..01-22]");
  assert.equal(show(ask("is there school on january 29", AT.nov, list).r), "sd[01-29..01-29]");
  assert.equal(show(ask("is there school on february 5", AT.nov, list).r), "ret[02-05..02-05]");
  assert.equal(ask("is there school on december 16", AT.nov, list).r.note, "No school closing is listed for Wed Dec 16.");
  assert.equal(ask("is there school on january 4", AT.nov, list).r.note, "No school closing is listed for Mon Jan 4.");
  assert.equal(ask("is there school on april 19", AT.nov, list).r.note, "No school closing is listed for Mon Apr 19.");
});

test("review 2, R3: senior prom, portraits and awards are not older adults' events; seniors night out is", () => {
  const list = [
    ...BY_HAND,
    other("chair", "Chair Exercise for Seniors", "2026-12-03", { ages: ["Seniors"], time: "10:00" }),
    other("srlunch", "Senior Lunch", "2026-12-08", { ages: ["Seniors"], time: "12:00" }),
    other("srsocial", "Seniors Night Out: Holiday Social", "2026-12-11", { ages: ["Seniors"], time: "18:00" }),
    game("srnight", "Boys Varsity Basketball vs. Lakeside (home) - Senior Night", "2026-12-15", "19:00", ["basketball", "boys", "varsity", "home"]),
  ];
  const older = new Set(["bingo", "chair", "srlunch", "srsocial"]);
  for (const t of ["senior prom", "senior portraits", "senior awards"]) {
    const r = ask(t, AT.nov, list).r;
    assert.equal(r.total, 0, t + ": " + show(r));
  }
  assert.equal(idsOf(ask("seniors night out", AT.nov, list).r)[0], "srsocial");
  const night = ask("senior night", AT.nov, list).r;
  assert.equal(idsOf(night)[0], "srnight");
  assert.ok(!idsOf(night).some((x) => older.has(x) && x !== "srsocial"), show(night));
});

// A distinctive word of the question that no event in the window has: the
// question asks for something that is not there, and the word is named.
// Events with the other distinctive words follow in the lower tier, never
// for a common word; they stay full answers only when the missing words are
// the smaller part and the event has all the others (two or more).
const H1 = [
  other("loss", "Living with Loss Support Group", "2026-12-03"),
  other("piano", "Yoga with Live Piano", "2026-12-05", { time: "09:00" }),
  other("lights", "Holiday Lights at the Farm", "2026-12-12"),
  other("treelight", "Tree Lighting on the Green", "2026-12-06", { time: "17:00" }),
  other("rocks", "Geology Walk: Rocks of the Valley", "2026-12-13", { time: "10:00" }),
  other("story", "Story Time for Toddlers", "2026-12-01", { time: "10:30", ages: ["Toddlers"] }),
  other("yoga", "Gentle Yoga", "2026-12-02", { cost: "Free", time: "09:00" }),
  other("bandcon", "Community Band Holiday Concert", "2026-12-13", { time: "15:00" }),
  other("chessad", "Chess Club", "2026-12-08", { ages: ["Adults"], time: "19:00" }),
  other("chesskid", "Chess for Kids", "2026-12-09", { ages: ["Kids"], time: "16:00" }),
  other("film", "Family Film Afternoon", "2026-12-12", { time: "14:00" }),
  other("bakebasic", "Baking Basics: Pie Crust", "2026-12-10", { time: "18:00" }),
  other("bakesale", "PTO Bake Sale", "2026-12-11", { time: "08:00" }),
  other("dance", "Beginner Dance Class", "2026-12-07", { time: "18:00" }),
  other("paint", "Paint Night at the Mill", "2026-12-09", { time: "19:00" }),
  other("townboard", "Town Board Meeting", "2026-12-08", { time: "19:30", source: "Town of Riverton", source_key: "town" }),
  other("planboard", "Planning Board Meeting", "2026-12-15", { time: "19:30", source: "Town of Riverton", source_key: "town" }),
  other("cookies", "Cookie Decorating for Families", "2026-12-19", { time: "11:00" }),
  ...SPORTS,
];
const h1 = (text, list = H1, now = AT.nov) => {
  const { q, r } = ask(text, now, list);
  return { q, r, s: show(r), note: r.note };
};

test("review 2, H1: a distinctive word found nowhere leaves the main list empty and is named", () => {
  // "live" is no stand-in for "jazz": not "Living", not "Live Piano". A word
  // no event has at all is in unmatched (the page says "Nothing mentions").
  let a = h1("live jazz");
  assert.equal(a.s, "");
  assert.deepEqual(a.r.unmatched, ["jazz"]);
  // A word only events outside the window have: the note names it.
  const later = [...H1, other("jazz", "Jazz Night at the Mill", "2027-05-01", { time: "20:00" }), other("brunch", "Pancake Brunch", "2026-12-06", { time: "10:00" })];
  a = h1("live jazz", later);
  assert.equal(a.s, "");
  assert.equal(a.note, "No event mentions “jazz” in the next 90 days.");
  // One other word is left: what has it follows in the lower tier only.
  a = h1("jazz brunch", later);
  assert.equal(a.s, "brunch~");
  assert.equal(a.note, "No event mentions “jazz” in the next 90 days.");
  // (A lighting is a kind of event, like a parade: a menorah lighting with
  // no menorah listed is not any lighting.)
  a = h1("menorah lighting");
  assert.equal(a.s, "");
  assert.deepEqual(a.r.unmatched, ["menorah"]);
  // The team's or school's name is on every game: no games for a graduation.
  for (const t of ["rams graduation", "riverton high graduation"]) {
    a = h1(t);
    assert.ok(!idsOf(a.r).some((x) => GAME_IDS.has(x)), t + ": " + a.s);
    assert.equal(a.r.results.filter((x) => x.tier === 1).length, 0, t);
    assert.ok(a.r.unmatched.includes("graduation"), t);
  }
  // "back to school night" and "senior night" with no such event: no games.
  for (const t of ["back to school night", "senior night"]) {
    a = h1(t);
    assert.ok(!idsOf(a.r).some((x) => GAME_IDS.has(x)), t + ": " + a.s);
    assert.ok(a.r.unmatched.length > 0, t);
  }
  a = h1("sourdough baking");
  assert.equal(a.s, "bakebasic~ bakesale~");
  assert.deepEqual(a.r.unmatched, ["sourdough"]);
});

test("review 3: a missing side word does not hide the event, and other forms of a word still count", () => {
  // The missing word is the smaller part and the event has all the others: still a full answer, and the word is named.
  for (const [text, want, gone] of [["tree lighting gala", "treelight", "gala"], ["sugar cookie decorating", "cookies", "sugar"],
    // (The Planning Board is another board than the one asked: not an
    // answer for "town board". docs/search.md, "Boards and councils".)
    ["town board meeting agenda", "townboard", "agenda"]]) {
    const a = h1(text);
    assert.equal(a.s, want, text);
    assert.deepEqual(a.r.unmatched, [gone], text);
  }
  // "Tango dancing" with no tango: the dance class follows, in the
  // lower tier, as a possible match. The word is named.
  for (const [text, want, gone] of [["tango dancing", "dance~", "tango"], ["acrylic painting class", "paint~", "acrylic"],
    ["oil painting", "paint~", "oil"]]) {
    const a = h1(text);
    assert.equal(a.s, want, text);
    assert.deepEqual(a.r.unmatched, [gone], text);
  }
  // More missing than found, or one word left: the lower tier only.
  assert.equal(h1("wheelchair accessible dance class").s, "dance~");
  assert.equal(h1("vegan cookie swap").s, "cookies~");
  // A word about arrangements (tickets, agenda, registration) is never the missing subject.
  for (const [text, want] of [["dance class registration", "dance"], ["paint night tickets", "paint"], ["planning board agenda", "planboard"],
    ["cookie decorating schedule", "cookies"]]) assert.equal(h1(text).s, want, text);
  // A word for how hard a thing is ("beginner", "intro", "advanced") never carries an answer when the question
  // also names the thing: the knitting, not every class for beginners.
  const levels = [...H1, other("knit", "Knitting Circle", "2026-12-10", { time: "10:00" }), other("spanish", "Spanish for Beginners", "2026-12-03", { time: "15:30" }),
    other("begyoga", "Beginner Yoga Flow", "2026-12-04", { time: "09:30" }), other("introknit", "Intro to Knitting", "2026-12-17", { time: "10:00" })];
  assert.equal(h1("beginner knitting class", levels).s, "knit introknit");
  assert.equal(h1("intro to knitting", levels).s, "introknit knit");
  assert.equal(h1("yoga for beginners", levels).s.split(" ")[0], "begyoga");
  // With only generic words around it, the word carries the question.
  for (const q of ["classes for beginners", "beginner classes", "beginners"]) assert.deepEqual(h1(q, levels).s.split(" ").sort(), ["begyoga", "dance", "spanish"], q);
  // With a day asked: what is there that day stays, and nothing is said to be missing from it.
  const a = h1("dance class registration on december 7");
  assert.equal(a.s, "dance");
  assert.equal(a.r.relaxed, null);
});

test("review 2, H1: a word common to the events in the window does not carry the lower tier", () => {
  const park = (id, title, date) => other(id, title, date, { location: "Lakeside Park", source: "Lakeside Parks", source_key: "lpark" });
  const elsewhere = [other("a", "Story Time", "2026-12-02"), other("b", "Chess Club", "2026-12-03"), other("c", "Book Sale", "2026-12-04")];
  // Lakeside in 6 of 9 events: common, so nothing follows.
  const many = [...["Walk", "Run", "Skate", "Sled", "Picnic", "Hike"].map((x, i) => park("p" + i, `${x} Day`, `2026-12-0${i + 1}`)), ...elsewhere];
  const a = h1("lakeside potluck", many);
  assert.equal(a.s, "");
  assert.deepEqual(a.r.unmatched, ["potluck"]);
  // In 2 of 9: those two follow in the lower tier.
  const few = [...many.slice(0, 2), ...many.slice(2, 6).map((e) => ({ ...e, location: "Town Green", source: "Town", source_key: "town" })), ...elsewhere];
  const b = h1("lakeside potluck", few);
  assert.equal(b.s, "p0~ p1~");
});

test("review 2, H1: questions whose words are all found are unchanged", () => {
  // Both words match; a price and a word; both words of a phrase; a group
  // and a word; a corrected typo; a second word that is a synonym.
  assert.equal(h1("story time tomorrow").s, "story");
  assert.equal(h1("free yoga").s, "yoga");
  assert.equal(h1("holiday concert").s.split(" ")[0], "bandcon");
  assert.equal(h1("chess for adults").s.split(" ")[0], "chessad");
  const typo = h1("holiday concrt");
  assert.equal(typo.s.split(" ")[0], "bandcon");
  assert.equal(typo.q.corrections.length, 1);
  assert.equal(h1("film screening").s.split(" ")[0], "film");
  for (const t of ["story time tomorrow", "free yoga", "holiday concert", "chess for adults", "holiday concrt", "film screening"]) {
    assert.equal(h1(t).note, null, t);
    assert.equal(h1(t).r.results[0].tier, 1, t);
  }
});

test("review 2, R4: a game note names the window asked, not the whole day", () => {
  const thu = "2026-12-03T20:00:00Z"; // Thursday 3 pm
  const sat = ask("who is playing saturday night", thu);
  assert.equal(sat.r.note, "No games are listed for Saturday night, Sat Dec 5; that day has 2 games, from 10 am.");
  // The time asked holds: that day's games at another time are not listed.
  assert.equal(show(sat.r), "");
  const morning = ask("any games tomorrow morning", thu);
  assert.equal(morning.r.note, "No games are listed for Friday morning, Fri Dec 4; that day has 3 games, from 6 pm.");
  // After the day's last game: no more games tonight, and the next day with games.
  const late = ask("is there a game tonight", "2026-12-05T03:00:00Z"); // Fri 10 pm, after the 7:30 game
  assert.equal(late.r.note, "No more games tonight, Fri Dec 4. The next is Sat Dec 5.");
  // A day with no games at all keeps the old note.
  // (Mon Dec 7 and Tue Dec 8 have a postponed and a canceled game.)
  assert.equal(ask("any games sunday", thu).r.note, "No games are listed for Sun Dec 6. The next is Wed Dec 9.");
});

test("review 2, R5 and R6: back to school with an event word, and other schools, are not closings", () => {
  const list = [
    ...DISTRICT,
    other("btsmovie", "Back to School Movie Night", "2027-01-08", { time: "18:30" }),
    school("kickoff", "Back to School Kickoff", "2027-01-09", "", { time: "11:00" }),
    other("funrun", "Back to School Fun Run", "2027-01-10", { time: "09:00" }),
    other("music", "Riverton Music School Recital", "2027-01-02", { time: "14:00", source: "Riverton Music School", source_key: "musicschool" }),
    other("dance", "Dance School Open Class", "2027-01-03", { time: "10:00", source: "Riverton Dance", source_key: "dance" }),
  ];
  for (const [t, id] of [["back to school movie night", "btsmovie"], ["back to school kickoff", "kickoff"], ["back to school fun run", "funrun"]]) {
    const a = ask(t, AT.dec28, list);
    assert.equal(a.q.closings, false, t);
    assert.equal(a.r.note, null, t);
    assert.equal(idsOf(a.r)[0], id, t);
  }
  // Still the question about the end of the break.
  for (const t of ["back to school", "back to school after winter break", "back to school on monday"]) assert.equal(ask(t, AT.dec28, list).r.note, "School closings end Fri Jan 1; school is back Mon Jan 4.", t);
  for (const [t, id] of [["music school on saturday", "music"], ["dance school this weekend", "dance"]]) {
    const a = ask(t, AT.dec28, list);
    assert.equal(a.q.closings, false, t);
    assert.equal(show(a.r), id, t);
  }
  // "concert at the school on thursday" is the concert, not a closing.
  const concert = ask("concert at the school on thursday", "2026-12-14T15:00:00Z", list);
  assert.equal(concert.q.closings, false);
  assert.equal(idsOf(concert.r)[0], "concert");
});

test("review 2, R7: a closings question with no closing read still gets the closing or weekend note", () => {
  // A school source left at the default category: its closings are not read.
  const list = [other("brk", "Winter Break - No School", "2026-12-24", { all_day: true, time: "", source: "Riverton School District", source_key: "schools" })];
  assert.equal(ask("is there school on december 28", AT.nov, list).r.note, "No school closing is listed for Mon Dec 28.");
  assert.equal(ask("is there school on saturday", AT.nov, list).r.note, "Sat Dec 5 is a weekend.");
});

test("review 2, R8 and R10: home near a place word is not home games; a team name counts only beside a game word", () => {
  for (const t of ["near home", "family fun near home", "close to home"]) {
    const a = ask(t, AT.nov, BY_HAND);
    assert.equal(a.q.sports, null, t);
    assert.ok(!idsOf(a.r).slice(0, 5).some((x) => GAME_IDS.has(x)), t + ": " + show(a.r));
  }
  // "rams" next to "bake", not next to "game": not the team's games.
  const list = [...BY_HAND, other("bake", "Rams Boosters Bake Sale", "2026-12-04", { time: "17:00", location: "Riverton High School" })];
  const sale = ask("rams bake sale at the game", AT.nov, list);
  assert.equal(sale.q.sports, null);
  assert.equal(idsOf(sale.r)[0], "bake");
  // Next to it, or alone with such words, it is.
  assert.notEqual(ask("rams game", AT.nov, list).q.sports, null);
  assert.notEqual(ask("rams basketball", AT.nov, list).q.sports, null);
});

test("review 2, R9: 'Postponed (from 12/3)' and 'Postponed: from 12/3' are makeup games", () => {
  const list = [
    game("m1", "Girls Varsity Basketball vs. Lakeside (home) - Postponed (from 12/3)", "2026-12-10", "18:00", ["basketball", "girls", "varsity", "home"]),
    game("m2", "Boys Varsity Basketball vs. Lakeside (home) - Postponed: from 12/3", "2026-12-11", "18:00", ["basketball", "boys", "varsity", "home"]),
    game("pp", "Girls JV Basketball vs. Lakeside (home) - Postponed", "2026-12-12", "18:00", ["basketball", "girls", "jv", "home"]),
  ];
  assert.equal(show(ask("basketball", AT.nov, list).r), "m1 m2 pp!postponed");
});

test("review 2, H2 and H3: the girls and the boys play; concerts at the high school", () => {
  // Girls' or boys' games (coed ones too), nothing else.
  const girls = ask("who will the girls play next", AT.nov);
  assert.deepEqual(girls.q.sports.genders, ["girls"]);
  assert.equal(show(girls.r), "bbgjv bbg socg swim lax vbpp!postponed bbcx!canceled");
  const boys = ask("when do the boys play", AT.nov);
  assert.deepEqual(boys.q.sports.genders, ["boys"]);
  assert.equal(show(boys.r).split(" ").slice(0, 3).join(" "), "hockey socb socjv");
  // A place, not the teens or the tweens.
  const list = [...ALL, school("mscon", "Middle School Winter Concert", "2026-12-15", "", { time: "19:00", location: "Riverton Middle School" })];
  for (const [t, id] of [["concerts at the high school", "concert"], ["concerts at the middle school", "mscon"]]) {
    const a = ask(t, AT.nov, list);
    assert.equal(a.q.audience, null, t);
    assert.equal(show(a.r).split(" ")[0], id, t);
  }
});

// ------------------------------------------------- pass 4, causes F and G
test("pass 4, F: school dates in everyday words", () => {
  const a = (t) => ask(t, AT.nov, ALL);
  // "This year" beside a break is the coming one, not a window of its own.
  assert.equal(show(a("dates of spring break this year").r), "spr0[04-12..04-16]");
  // "Week", "dates" with a break name the break.
  assert.equal(show(a("february break week").r), "pres[02-15..02-19]");
  assert.equal(show(a("the dates for winter break").r), "hol0[12-24..01-01]");
  // Back after the new year: the closing run, and when school is back.
  const back = a("which day does school start after new year");
  assert.equal(show(back.r), "hol0[12-24..01-01]");
  assert.equal(back.r.note, "School closings end Fri Jan 1; school is back Mon Jan 4.");
  // The day before a break: an ordinary day, said plainly.
  const before = a("is there school the day before winter break");
  assert.equal(before.r.results.length, 0);
  assert.equal(before.r.note, "No school closing is listed for Wed Dec 23.");
  const last = a("last school day before winter break");
  assert.equal(last.r.note, "Wed Dec 23 is a school day (no closing is listed); winter break starts Thu Dec 24.");
  assert.equal(show(last.r), "hol0[12-24..01-01]");
});

test("pass 4, G: school sports in everyday words", () => {
  const a = (t) => ask(t, AT.nov);
  assert.equal(show(a("girls bball away").r), "bbg");
  // The last games: the last listed, said so.
  const fin = a("final home game");
  assert.equal(show(fin.r), "lax");
  assert.match(fin.q.label, /^the last games of the season · the last games listed, Tue Mar 30$/);
  // A season: its sports (a sport of one season by its season, football in
  // December is not a winter sport), others by the month.
  const winter = idsOf(a("winter sports").r);
  assert.ok(winter.includes("bbb") && winter.includes("wres") && winter.includes("hockey"), winter.join(" "));
  assert.ok(!winter.includes("fb") && !winter.includes("socb") && !winter.includes("lax"), winter.join(" "));
  assert.equal(show(a("spring sports").r), "lax");
  // "D&D" is one name: not the school's games.
  assert.ok(!idsOf(a("d&d night").r).some((x) => GAME_IDS.has(x)));
});

test("pass 6, B6: with a school-calendar reading, the kids are not people to filter by", () => {
  for (const text of ["any days off for the kids in april", "kids days off in april", "school closings for kids in april"]) {
    const a = ask(text, AT.nov);
    assert.equal(a.q.audience, null, text);
    assert.equal(show(a.r), "spr0[04-12..04-16]", text);
  }
  // Things to do for the kids during a break: the kids are who it is for.
  assert.deepEqual(ask("what is on for kids during spring break", AT.nov).q.audience.groups, ["kids"]);
});
