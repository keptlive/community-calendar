"use strict";
// Civic meetings (docs/meetings.md): the search topic civic-meetings (a
// body by its name or short name, "village meeting tonight", "public
// hearing", the links asked for, the notes when none is listed), its
// boundary with the school calendar, questions that are not about meetings
// read exactly as with the topic off, the setting meeting_bodies, and the
// server's meeting fields (meeting_body, agenda, packet, minutes; links on
// the site's own news site; the calendar file). The fix pass after the
// independent review added: only meetings-source or government events are
// meetings; at most 60 boards learned, quickly; honest notes (words beside
// a board, a meeting under way); a board's name inside another event's
// name; the exact board first; slips in a board's name; "hearing" alone;
// a kind asked; whether a meeting is off.
// Every name and date is made up (the invented village of Riverton, its
// boards, and its neighbours Lakeside, Maple Hollow and Pine Hollow).
//
// Assertions compare short strings only (see search.test.cjs).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const S = require("../web/calendar/search.js");
const lib = require("../server/calendar/lib");
const { checkSearch, loadSite } = require("../server/calendar/site");

const WEB = path.join(__dirname, "..", "web", "calendar");
const NY = "America/New_York";
const NOW = "2026-12-01T15:00:00Z"; // Tue Dec 1, 10:00 in New York
const OFF = ["school-calendar", "school-sports"]; // civic meetings off
const BODIES = { "Riverton Village Board": ["BOT"], "Zoning Board of Appeals": ["ZBA"], "Historic Review Commission": ["HRC"] };

const base = { status: "scheduled", setting: "unknown", registration: "unknown", ages: [], tags: [], cost: "", time: "", end_time: "", locality: "local", description: "" };
// A meeting as the meetings type lists it (agenda rule on).
const gov = (id, title, date, time, more = {}) => ({ ...base, id, title, date, end_date: date, time, all_day: false, category: "government", source: "Riverton Village Meetings", source_key: "meetings", location: "Riverton Village Hall, 1 Main Street", listed_with_agenda: true, ...more });
const school = (id, title, date, time) => ({ ...base, id, title, date, end_date: date, time, all_day: !time, category: "schools", source: "Riverton School District", source_key: "schools", location: "Riverton School District" });
const ev = (id, title, date, time, more = {}) => ({ ...base, id, title, date, end_date: date, time, all_day: !time, category: "events", source: "Riverton Public Library", source_key: "library", location: "Riverton Public Library", ...more });
const EVENTS = [
  gov("vb1", "Riverton Village Board Regular Meeting", "2026-12-07", "19:30", { meeting_body: "Riverton Village Board", agenda_url: "https://news.example/meeting/101/agenda", watch_url: "https://video.example/riverton" }),
  gov("vb2", "Riverton Village Board Work Session", "2026-12-14", "18:00", { meeting_body: "Riverton Village Board" }),
  gov("vb3", "Riverton Village Board Regular Meeting", "2027-01-11", "19:30", { meeting_body: "Riverton Village Board" }),
  gov("pb1", "Planning Board Meeting", "2026-12-03", "19:00", { meeting_body: "Planning Board", packet_url: "https://news.example/meeting/102/packet" }),
  gov("pb2", "Planning Board Meeting", "2027-01-07", "", { meeting_body: "Planning Board" }),
  gov("zba1", "Zoning Board of Appeals", "2026-12-10", "19:30", { meeting_body: "Zoning Board of Appeals" }),
  gov("zba2", "Zoning Board of Appeals - CANCELED", "2026-12-17", "19:30", { meeting_body: "Zoning Board of Appeals", status: "canceled" }),
  gov("zba3", "Zoning Board of Appeals", "2027-01-14", "19:30", { meeting_body: "Zoning Board of Appeals" }),
  gov("cc1", "Conservation Council Meeting", "2026-12-15", "19:00", { meeting_body: "Conservation Council" }),
  // No board field: the board from the title; a hearing of the village board.
  gov("cc2", "Special Meeting of the Conservation Council", "2027-01-19", "19:00"),
  gov("ph1", "Public Hearing on the 2027 Budget", "2026-12-09", "19:00", { meeting_body: "Riverton Village Board" }),
  // A neighbour's board, from a source without the agenda rule.
  gov("lk1", "Lakeside Town Board Meeting", "2026-12-08", "19:00", { meeting_body: "Lakeside Town Board", locality: "nearby", source: "Lakeside Town Meetings", source_key: "lakeside", location: "Lakeside Town Hall", listed_with_agenda: false }),
  school("boe1", "Board of Education Business Meeting", "2026-12-02", "19:30"),
  school("boe2", "BOE Finance Committee", "2026-12-09", "17:30"),
  ev("mom", "Mom Meetup at the Playground", "2026-12-05", "10:00", { source: "Riverton Parents Group", source_key: "parents", location: "Riverton Park" }),
  ev("gs", "Girl Scouts Troop Meeting", "2026-12-01", "18:30", { source: "Riverton Girl Scouts", source_key: "scouts", location: "Riverton Community Center" }),
  ev("book", "Book Club Meeting", "2026-12-03", "19:00"),
  ev("santa", "Meet Santa at the Library", "2026-12-12", "11:00"),
  ev("lib", "Library Board of Trustees Meeting", "2026-12-16", "19:00"),
  ev("garden", "Garden Club Meeting", "2026-12-04", "13:00", { source: "Riverton Garden Club", source_key: "garden" }),
  ev("boat", "Riverton Boat Show", "2026-12-12", "10:00", { location: "Pine Hollow Marina" }),
  ev("story", "Storytime", "2026-12-02", "10:30"),
  ev("craft", "Holiday Craft Fair", "2026-12-05", "10:00", { location: "Riverton Community Center" }),
  ev("skate", "Public Skating Session", "2026-12-05", "13:00", { location: "Maple Hollow Rink", source: "Maple Hollow Rink", source_key: "rink", locality: "nearby" }),
];

// More of the village's and its neighbours' events, for the fix-pass tests:
// boards that share words, a neighbour's board of trustees, events whose
// names start with a board's name, a hearing aid clinic.
const EXTRA = [
  gov("bot1", "Board of Trustees Regular Meeting", "2026-12-07", "19:30", { meeting_body: "Board of Trustees" }),
  gov("lbt1", "Library Board of Trustees Meeting", "2026-12-16", "19:00", { meeting_body: "Library Board of Trustees" }),
  gov("mh1", "Maple Hollow Village Board of Trustees Meeting", "2026-12-21", "19:00", { meeting_body: "Maple Hollow Village Board of Trustees", locality: "nearby", source: "Maple Hollow Meetings", source_key: "maplehollow", location: "Maple Hollow Village Hall" }),
  gov("bar1", "Board of Assessment Review", "2026-12-02", "18:00", { meeting_body: "Board of Assessment Review" }),
  gov("arts1", "Arts Council Meeting", "2026-12-14", "19:00", { meeting_body: "Arts Council" }),
  ev("arts2", "Arts Council Holiday Show", "2026-12-06", "12:00", { source: "Riverton Arts Council", source_key: "arts" }),
  gov("rec1", "Recreation Commission Meeting", "2026-12-16", "19:00", { meeting_body: "Recreation Commission" }),
  ev("rec2", "Recreation Commission Ski Trip", "2026-12-19", "07:00", { source: "Riverton Recreation", source_key: "rec" }),
  ev("tor", "Trustees of Reservations Winter Hike", "2026-12-06", "10:00", { location: "Pine Hollow Reservation" }),
  ev("bg", "Board Game Night", "2026-12-04", "19:00", { location: "Riverton Game Cafe" }),
  ev("hac", "Hearing Aid Clinic", "2026-12-04", "10:00", { location: "Riverton Senior Center" }),
];
const ALL = [...EVENTS, ...EXTRA];
const str = (x) => (typeof x === "string" ? x : "");
const AT = new Map(ALL.map((e) => [e.id, e.date + " " + (e.time || "~")]));
const more = (text, settings = {}, now = NOW) => ask(text, settings, now, S, ALL);
function ask(text, settings = {}, now = NOW, mod = S, events = EVENTS) {
  const q = mod.read(text, { now, timezone: NY, settings, events });
  const r = mod.run(q, events);
  return {
    q,
    r,
    meeting: q.meetings ? "yes" : "no",
    subjects: q.subjects.join(" "),
    words: q.words.join(" "),
    corrections: q.corrections.map((c) => c.from + ">" + c.to).join(","),
    when: q.when.map((w) => w.label).join(" | "),
    // The answers (a repeat of the same title is grouped under the first;
    // "~": a possible match, in the lower part) and every meeting listed,
    // by date.
    ids: r.results.map((x) => x.id + (x.tier === 2 ? "~" : "")).join(" "),
    listed: r.results.flatMap((x) => [x.id, ...(x.more || []).map((y) => y.id)]).sort((a, b) => str(AT.get(a)).localeCompare(str(AT.get(b))) || (a < b ? -1 : 1)).join(" "),
    note: r.note,
  };
}
// The whole reading and answer as one text, without the settings (the one
// thing allowed to differ with the topic on or off).
const whole = (a) => JSON.stringify({ q: { ...a.q, settings: undefined, next_day: a.q.next_day ? { ...a.q.next_day, query: { ...a.q.next_day.query, settings: undefined } } : a.q.next_day }, r: a.r });
function firstDiff(a, b) {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `at ${i}: ${a.slice(Math.max(0, i - 60), i + 60)} | ${b.slice(Math.max(0, i - 60), i + 60)}`;
}

test("the topic is shipped and on by default; the setting switches it off", () => {
  assert.equal(S.topics().includes("civic-meetings"), true);
  assert.equal(S.topicsFor({}).join(","), "school-calendar,school-sports,civic-meetings");
  assert.equal(JSON.stringify(S.DEFAULTS.meeting_bodies), "{}");
  assert.equal(S.ownerOf("meeting_bodies"), "civic-meetings");
  const on = ask("planning board"), off = ask("planning board", { topics: OFF });
  assert.equal(on.meeting + " " + on.subjects, "yes civic-meeting");
  assert.equal(off.meeting + " " + off.subjects + " | " + off.words, "no  | planning board");
});

test("a body by its name, the end of its name, either side of 'of', soonest first through the last listed", () => {
  for (const text of ["planning board", "planning board meeting", "when is the next planning board meeting", "planning boards", "planning board's agenda"]) {
    const a = ask(text);
    assert.equal(a.ids + " | " + a.listed, "pb1 | pb1 pb2", text);
    assert.equal(a.when, "meetings listed, to Thu Jan 7", text);
  }
  for (const text of ["zoning board of appeals", "zoning board", "board of appeals", "next zoning board meeting"]) assert.equal(ask(text).listed, "zba1 zba2 zba3", text);
  // ("Board of appeals" from a board word on: another board may share it,
  // so its meetings are possible matches.)
  assert.equal(ask("board of appeals").ids, "zba1~ zba2~");
  // The end of a longer name: "village board" is the Riverton Village Board.
  assert.equal(ask("village board").listed, "vb1 ph1 vb2 vb3");
  assert.equal(ask("riverton village board").listed, "vb1 ph1 vb2 vb3");
  // A body named only in a title ("Special Meeting of the Conservation Council").
  assert.equal(ask("conservation council").listed, "cc1 cc2");
  // A neighbour's board is a body too; nearby, as any nearby event.
  assert.equal(ask("lakeside town board").ids, "lk1");
  // A body word alone names no body.
  assert.equal(ask("board").meeting, "no");
  assert.equal(ask("council").meeting, "no");
});

test("short names from the settings, read as typed", () => {
  for (const [text, listed] of [["zba", "zba1 zba2 zba3"], ["bot", "vb1 ph1 vb2 vb3"], ["zba tonight", ""], ["bot agenda", "vb1 ph1 vb2 vb3"]]) {
    const a = ask(text, { meeting_bodies: BODIES });
    assert.equal(a.listed, listed, text);
    assert.equal(a.corrections, "", text);
  }
  assert.equal(ask("zba tonight", { meeting_bodies: BODIES }).note, "No Zoning Board of Appeals meeting is listed tonight, Tue Dec 1. The next is Thu Dec 10. Meetings are listed once their agenda is posted.");
  // Without them: ordinary words.
  for (const text of ["zba", "bot", "the board"]) assert.equal(ask(text).meeting, "no", text);
  // A short name that is an everyday phrase ("the board", which the docs
  // warn against) is the board alone, never inside another event's name.
  const nick = { meeting_bodies: { "Riverton Village Board": ["the board"] } };
  assert.equal(more("the board", nick).listed, "vb1 ph1 vb2 vb3");
  for (const text of ["the board game night", "is the board game cafe open"]) {
    const a = more(text, nick), b = more(text, { topics: OFF });
    assert.equal(whole(a) === whole(b), true, `${text}: ${firstDiff(whole(a), whole(b))}`);
  }
  // A short name that looks like a slip of another word is read as typed:
  // "cratf" alone is "craft"; named for a body, it is that body.
  assert.equal(ask("cratf meeting").corrections, "cratf>craft");
  const cratf = ask("cratf meeting", { meeting_bodies: { "Conservation Council": ["CRATF"] } });
  assert.equal(cratf.corrections + " | " + cratf.listed, " | cc1 cc2");
  // A body named only in the settings is known before its first meeting.
  // Whether its meetings wait for an agenda is not known: the remark only
  // when every meetings source has the rule (here Lakeside's has not).
  assert.equal(ask("hrc", { meeting_bodies: BODIES }).note, "No Historic Review Commission meeting is listed in the next 90 days.");
  assert.equal(ask("historic review commission", { meeting_bodies: BODIES }).note, ask("hrc", { meeting_bodies: BODIES }).note);
  const ruled = EVENTS.filter((e) => e.id !== "lk1");
  assert.equal(ask("hrc", { meeting_bodies: BODIES }, NOW, S, ruled).note, "No Historic Review Commission meeting is listed in the next 90 days. Meetings are listed once their agenda is posted.");
  // The settings, cleaned: names and short names as text, within limits.
  const clean = S.settings({ meeting_bodies: { " Planning Board ": ["PB", 5, ""], "": ["x"], "Zoning Board of Appeals": "ZBA" } }).meeting_bodies;
  assert.equal(JSON.stringify(clean), '{"Planning Board":["PB"],"Zoning Board of Appeals":[]}');
  assert.equal(JSON.stringify(S.settings({ meeting_bodies: ["ZBA"] }).meeting_bodies), "{}");
});

test("a window: the body's meetings in it, or said plainly, with the next and the agenda rule", () => {
  assert.equal(ask("planning board in january").ids, "pb2");
  const tonight = ask("village board meeting tonight");
  assert.equal(tonight.ids, "");
  assert.equal(tonight.note, "No Riverton Village Board meeting is listed tonight, Tue Dec 1. The next is Mon Dec 7. Meetings are listed once their agenda is posted.");
  assert.equal(ask("village board meeting tonight", {}, "2026-12-07T15:00:00Z").ids, "vb1");
  assert.equal(ask("conservation council in february").note, "No Conservation Council meeting is listed between Mon Feb 1 and Sun Feb 28. The next is Tue Dec 15. Meetings are listed once their agenda is posted.");
  assert.equal(ask("village board this week").note, "No Riverton Village Board meeting is listed between Tue Dec 1 and Sun Dec 6. The next is Mon Dec 7. Meetings are listed once their agenda is posted.");
  // A neighbour's source without the rule: no remark about agendas.
  assert.equal(ask("lakeside town board tomorrow").note, "No Lakeside Town Board meeting is listed on Wed Dec 2. The next is Tue Dec 8.");
});

test("next: soonest first; a meeting without a time, a canceled one first, a link asked for and missing", () => {
  const untimed = ask("next planning board meeting", {}, "2026-12-04T15:00:00Z");
  assert.equal(untimed.ids, "pb2");
  assert.equal(untimed.note, "The next Planning Board meeting (Thu Jan 7) is listed without a time.");
  // A canceled meeting stays in its place, first; the note says so, and
  // when the next is.
  const zba = ask("next zoning board meeting", {}, "2026-12-11T15:00:00Z");
  assert.equal(zba.ids, "zba2 zba3");
  assert.equal(zba.note, "The Zoning Board of Appeals meeting on Thu Dec 17 is canceled. The next is Thu Jan 14.");
  assert.equal(ask("zoning board in december", {}, "2026-12-16T15:00:00Z").note, "The Zoning Board of Appeals meeting on Thu Dec 17 is canceled.");
  // Any meeting asked: the meeting's own title, without its "CANCELED".
  assert.equal(ask("what meetings are on dec 17").note, "Zoning Board of Appeals on Thu Dec 17 is canceled.");
  assert.equal(ask("planning board agenda").note, "No agenda is linked for the next Planning Board meeting (Thu Dec 3).");
  assert.equal(ask("planning board packet").note, null);
  assert.equal(ask("village board agenda").note, null);
  assert.equal(ask("watch the village board meeting").listed, "vb1 ph1 vb2 vb3");
  assert.equal(ask("watch the village board meeting").note, null);
  assert.equal(ask("zba minutes", { meeting_bodies: BODIES }).note, "No minutes are linked for the next Zoning Board of Appeals meeting (Thu Dec 10).");
  assert.equal(ask("is the bot meeting online", { meeting_bodies: BODIES }).listed, "vb1 ph1 vb2 vb3");
});

test("any civic meeting: village, town, government meetings, public hearings", () => {
  const tonight = ask("is there a village meeting tonight", {}, "2026-12-07T15:00:00Z");
  assert.equal(tonight.ids + " | " + tonight.note, "vb1 | null");
  assert.equal(ask("is there a village meeting tonight").note, "No village meeting is listed tonight, Tue Dec 1. The next is Thu Dec 3. Meetings are listed once their agenda is posted.");
  for (const text of ["town meetings", "government meetings", "village meetings this month"]) {
    const a = ask(text);
    assert.equal(a.meeting, "yes", text);
    assert.equal(a.ids.split(" ").every((id) => /^(?:vb|pb|zba|cc|ph|lk)\d$/.test(id)), true, text);
  }
  assert.equal(ask("government meetings").listed, "pb1 vb1 lk1 ph1 zba1 vb2 cc1 zba2 pb2 vb3 zba3 cc2");
  assert.equal(ask("public hearing").ids, "ph1");
  assert.equal(ask("public hearings in december").ids, "ph1");
  // A body's hearing: its meetings, where its hearings are held.
  assert.equal(ask("zoning board hearing").ids + " | " + ask("zoning board hearing").listed, "zba1 zba2 | zba1 zba2 zba3");
});

test("meetings alone: the civic ones first, other events called meetings after, never Meet Santa", () => {
  // (The board of education's meetings are events called meetings too.)
  assert.equal(ask("meetings").ids, "pb1 vb1 lk1 ph1 zba1 vb2 cc1 zba2 cc2 gs~ boe1~ book~ garden~ lib~");
  // This week: one civic meeting; the rest follow as possible matches.
  assert.equal(ask("what meetings are this week").ids, "pb1 gs~ boe1~ book~ garden~");
  // None civic in the window: said so, and the others follow.
  const tonight = ask("meeting tonight");
  assert.equal(tonight.ids + " | " + tonight.note, "gs~ | No public meeting is listed tonight, Tue Dec 1. The next is Thu Dec 3. Meetings are listed once their agenda is posted.");
  // Agendas asked: civic meetings only.
  for (const text of ["meeting agenda", "agendas"]) {
    const a = ask(text);
    assert.equal(a.listed, "pb1 vb1 lk1 ph1 zba1 vb2 cc1 zba2 pb2 vb3 zba3 cc2", text);
    assert.equal(a.note, "No agenda is linked for the next public meeting (Thu Dec 3).", text);
  }
});

test("the school board stays the school calendar's: the same reading with the topic on or off", () => {
  for (const text of ["school board meeting", "board of education", "board of ed meeting", "boe meeting", "boe finance committee", "pta meeting", "school board agenda", "next school board meeting", "is there school tomorrow", "planning board meeting at the high school"]) {
    const a = ask(text), b = ask(text, { topics: OFF });
    assert.equal(a.meeting, "no", text);
    assert.equal(whole(a) === whole(b), true, `${text}: ${firstDiff(whole(a), whole(b))}`);
  }
  assert.equal(ask("school board meeting").ids.split(" ")[0], "boe1");
});

test("questions not about meetings read exactly as with the topic off", () => {
  const texts = [
    "mom meetup", "girl scouts meeting", "book club meeting", "meet santa", "garden club meeting", "library board", "library board of trustees",
    "chess club", "storytime tomorrow", "free things to do this weekend", "craft fair saturday", "public skating", "public skating session", "public session",
    "local meetings", "meetup", "boat show", "watch party", "live stream", "online events", "virtual story time", "news", "minutes", "in 30 minutes", "events in 30 minutes",
    "town hall", "city tour", "county fair", "trustees", "commission", "committee", "art council show", "kids events next week", "meet santa saturday morning",
  ];
  for (const now of [NOW, "2026-12-07T23:30:00Z"])
    for (const text of texts) {
      const a = ask(text, {}, now), b = ask(text, { topics: OFF }, now);
      assert.equal(a.meeting, "no", text);
      assert.equal(whole(a) === whole(b), true, `${text} at ${now}: ${firstDiff(whole(a), whole(b))}`);
    }
});

test("the site check: meeting_bodies with the topic on; ignored, and said, with it off", () => {
  const ok = checkSearch({ meeting_bodies: { " Zoning Board of Appeals ": [" ZBA "] } });
  assert.equal(ok.problems.length, 0);
  assert.equal(JSON.stringify(ok.value.meeting_bodies), '{"Zoning Board of Appeals":["ZBA"]}');
  const bad = checkSearch({ meeting_bodies: { "Zoning Board of Appeals": "ZBA" } });
  assert.equal(bad.problems.join(" "), 'search.meeting_bodies should be an object of up to 50 body names and their short names, such as {"Zoning Board of Appeals": ["ZBA"]}; using the default.');
  assert.equal(JSON.stringify(bad.value.meeting_bodies), "{}");
  const off = checkSearch({ topics: OFF, meeting_bodies: { "Zoning Board of Appeals": ["ZBA"] } });
  assert.equal(off.problems.join(" "), "search.meeting_bodies is a setting of the search topic civic-meetings, which is off; ignored.");
  assert.equal("meeting_bodies" in off.value, false);
  // Checked twice (the server does): the same.
  assert.equal(JSON.stringify(checkSearch(ok.value).value), JSON.stringify(ok.value));
});

test("the page loads the topic after search.js and answers as the server does", () => {
  const html = fs.readFileSync(path.join(WEB, "index.html"), "utf8");
  const files = [...html.matchAll(/<script src="\/calendar\/assets\/([^"]+)"[^>]*><\/script>/g)].map((m) => m[1]);
  assert.equal(files.indexOf("topics/civic-meetings.js") > files.indexOf("search.js"), true);
  const ctx = vm.createContext({});
  for (const f of files.slice(files.indexOf("search.js"), files.indexOf("calendar.js"))) vm.runInContext(fs.readFileSync(path.join(WEB, f), "utf8"), ctx, { filename: f });
  const CS = ctx.CalendarSearch;
  assert.equal(CS.topics().join(","), S.topics().join(","));
  for (const [text, settings] of [["next planning board meeting", {}], ["zba tonight", { meeting_bodies: BODIES }], ["meetings", {}], ["school board meeting", {}]]) {
    const a = whole(ask(text, settings, NOW, CS)), b = whole(ask(text, settings));
    assert.equal(a === b, true, `${text}: ${firstDiff(a, b)}`);
  }
});

test("the server keeps a meeting's board and links; a link on the site's own news site is completed", () => {
  const SITE = { name: "Riverton Community Calendar", base_url: "https://calendar.example.org", timezone: "America/New_York" };
  const L = lib.create(loadSite(SITE));
  const meeting = { id: "m1", title: "Planning Board Meeting", date: "2026-12-03", time: "19:00", category: "government", meeting_body: "Planning Board", feed_id: "9102", url: "/meeting/455", agenda_url: "https://agendas.example/pb/1", packet_url: "/meeting/455/packet", minutes_url: "javascript:alert(1)", watch_url: "https://video.example/pb", reporting_url: "https://news.example/story/pb", listed_with_agenda: true };
  const e = L.normalize(meeting);
  assert.equal([e.meeting_body, e.agenda_url, e.packet_url, e.minutes_url, e.watch_url].join(" | "), "Planning Board | https://agendas.example/pb/1 |  |  | https://video.example/pb");
  // relative_url_base completes the meeting page and its links alike.
  const N = lib.create(loadSite({ ...SITE, relative_url_base: "https://news.example" }));
  const n = N.normalize(meeting);
  assert.equal([n.url, n.packet_url].join(" | "), "https://news.example/meeting/455 | https://news.example/meeting/455/packet");
  // An event that is not a meeting gains no new fields.
  const plain = L.normalize({ id: "p1", title: "Storytime", date: "2026-12-02" });
  assert.equal(["meeting_body", "agenda_url", "packet_url", "minutes_url"].some((k) => k in plain), false);
  // A member's event: the meeting fields stay only when given.
  const member = L.validate({ title: "Chess Club", date: "2026-12-01", time: "14:00", location: "Library" });
  assert.equal(["meeting_body", "agenda_url", "packet_url", "minutes_url"].some((k) => k in member), false);
  assert.equal(["registration_url", "watch_url", "reporting_url"].every((k) => k in member), true);
  const edited = L.validate({ ...meeting, url: "https://agendas.example/pb", location: "Riverton Village Hall" });
  assert.equal([edited.meeting_body, edited.agenda_url].join(" | "), "Planning Board | https://agendas.example/pb/1");
  // The calendar file names the meeting page and each link.
  const text = N.ics([n], "https://calendar.example.org").replace(/\r\n /g, "");
  assert.match(text, /Meeting page: https:\/\/news\.example\/meeting\/455/);
  assert.match(text, /Agenda: https:\/\/agendas\.example\/pb\/1/);
  assert.match(text, /Packet: https:\/\/news\.example\/meeting\/455\/packet/);
  assert.match(text, /Watch: https:\/\/video\.example\/pb/);
  assert.match(text, /Coverage: https:\/\/news\.example\/story\/pb/);
  assert.equal(/Minutes:/.test(text), false);
  // A meeting with no page of its own yet links to the list of meetings,
  // and the file says so.
  const pending = N.normalize({ ...meeting, url: "/meetings", page_pending: true });
  const listText = N.ics([pending], "https://calendar.example.org").replace(/\r\n /g, "");
  assert.match(listText, /Meetings list: https:\/\/news\.example\/meetings/);
  assert.equal(/Meeting page:/.test(listText), false);
  // An event with no board keeps "Organizer:", and so does one whose
  // description field is called "body" elsewhere (no meeting field).
  assert.match(L.ics([L.normalize({ id: "o1", title: "Storytime", date: "2026-12-02", url: "https://library.example/story" })], "https://calendar.example.org").replace(/\r\n /g, ""), /Organizer: https:\/\/library\.example\/story/);
  assert.match(L.ics([L.normalize({ id: "o2", title: "Storytime", date: "2026-12-02", url: "https://library.example/story", body: "Songs and stories" })], "https://calendar.example.org").replace(/\r\n /g, ""), /Organizer: https:\/\/library\.example\/story/);
});

// --- The fix pass after the independent review.

test("a meeting is an event of a meetings source or in category government; a field alone makes none", () => {
  // Another feed's event that carries a board's name, or a description
  // field called "body": no meeting, and no planning board's.
  const other = [
    ev("talk", "Village History Talk", "2026-12-08", "19:00", { meeting_body: "Planning Board" }),
    ev("songs", "Songs and Stories", "2026-12-09", "10:30", { body: "Planning Board meeting notes for children" }),
  ];
  const list = [...EVENTS, ...other];
  const pb = ask("planning board", {}, NOW, S, list);
  assert.equal(pb.listed, "pb1 pb2");
  assert.equal(ask("government meetings", {}, NOW, S, list).listed.includes("talk"), false);
  assert.equal(ask("village history talk", {}, NOW, S, list).meeting, "no");
});

test("at most 60 boards are learned from the events (those with the most meetings), the rest is said, and questions stay quick", () => {
  const words = ["alder", "birch", "cedar", "dogwood", "elm", "fir", "gum", "hazel", "ironwood", "juniper"];
  const many = [...EVENTS];
  // 300 boards: the first 60 with two meetings each, the others one.
  for (let i = 0; i < 300; i++) {
    const name = `${words[i % 10]} ${i} commission`;
    for (let k = 0; k < (i < 60 ? 2 : 1); k++) many.push(gov(`h${i}-${k}`, `${name} meeting`, `2026-12-${String(2 + ((i + k * 7) % 27)).padStart(2, "0")}`, "19:00", { meeting_body: name }));
  }
  const t0 = Date.now();
  const frequent = ask("alder 0 commission", {}, NOW, S, many), rare = ask("juniper 299 commission", {}, NOW, S, many);
  assert.equal(frequent.meeting + " " + frequent.ids, "yes h0-0");
  // (A board past the 60 is found by its words, as any event; not by name.)
  assert.equal(rare.meeting + " " + rare.ids.split(" ")[0], "no h299-0");
  assert.equal(S.problems().some((x) => x.topic === "civic-meetings" && x.hook === "note" && /^The events name 30\d boards; the 60 with the most meetings are found by name/.test(x.message)), true);
  for (const text of ["storytime tomorrow", "chess club", "planning board", "meetings", "village board tonight", "planning board solar farm"]) {
    const t = Date.now();
    ask(text, {}, NOW, S, many);
    // (Before the fix a question took eight seconds with 300 boards.)
    assert.equal(Date.now() - t < 1500, true, `${text}: ${Date.now() - t} ms`);
  }
  assert.equal(Date.now() - t0 < 20000, true);
});

test("never 'none is listed' while one is: words beside a board, a meeting under way, another time of day", () => {
  // Words no meeting of the board has: its meetings, lower, said so.
  const solar = ask("planning board solar farm");
  assert.equal(solar.ids + " | " + solar.note, "pb1~ | No Planning Board meeting mentions “solar farm”; its meetings are listed.");
  const vote = ask("village board budget vote");
  assert.equal(vote.listed + " | " + vote.note, "vb1 ph1 vb2 vb3 | No Riverton Village Board meeting mentions “budget vote”; its meetings are listed.");
  assert.equal(ask("zba 12 mill street", { meeting_bodies: BODIES }).note, "No Zoning Board of Appeals meeting mentions “12 mill street”; its meetings are listed.");
  // A word one of its meetings has, but none in the window: said so.
  assert.equal(ask("village board budget in january").note, "No Riverton Village Board meeting between Fri Jan 1 and Sun Jan 31 mentions “budget”. The next is Wed Dec 9.");
  // A meeting under way (no end time: three hours) is tonight's.
  assert.equal(ask("planning board meeting tonight", {}, "2026-12-04T00:30:00Z").ids, "pb1"); // 7:30 PM
  assert.equal(ask("is the planning board meeting tonight", {}, "2026-12-04T01:30:00Z").ids, "pb1"); // 8:30 PM
  assert.equal(ask("watch the planning board meeting", {}, "2026-12-04T01:00:00Z").ids.split(" ")[0], "pb1");
  // Over by then: said, not "none is listed".
  assert.equal(ask("planning board meeting tonight", {}, "2026-12-04T03:30:00Z").note, "The Planning Board meeting tonight, Thu Dec 3, began at 7:00 PM. The next is Thu Jan 7.");
  // Listed that day at another time.
  assert.equal(ask("planning board tomorrow morning", {}, "2026-12-02T15:00:00Z").note, "No Planning Board meeting is listed in the morning on Thu Dec 3; the one on Thu Dec 3 is at 7:00 PM.");
});

test("a board's name inside another event's name, or a board word alone, is no board: read as with the topic off", () => {
  for (const text of ["trustees of reservations hike", "recreation commission ski trip", "arts council holiday show", "trustees", "trustees meeting", "board game night", "hearing aid clinic", "hearing", "commission art", "board of directors"]) {
    const a = more(text), b = more(text, { topics: OFF });
    assert.equal(a.meeting, "no", text);
    assert.equal(whole(a) === whole(b), true, `${text}: ${firstDiff(whole(a), whole(b))}`);
  }
  // The board's own meeting is the board's.
  assert.equal(more("recreation commission meeting").ids, "rec1");
  assert.equal(more("arts council").ids, "arts1");
});

test("the board named exactly first; a nearby town's or one that only shares words, lower and only when none is", () => {
  assert.equal(more("board of trustees").listed, "bot1");
  assert.equal(more("library board of trustees").listed, "lbt1");
  assert.equal(more("village board").listed, "vb1 ph1 vb2 vb3");
  assert.equal(more("maple hollow village board").ids, "mh1");
  // No board of that exact name: those that share it, as possible matches.
  const shared = ask("board of trustees", {}, NOW, S, [...EVENTS, ...EXTRA.filter((e) => e.id !== "bot1")]);
  assert.equal(shared.ids, "lbt1~ mh1~");
  assert.equal(more("town board").ids, "lk1~");
});

test("a slip in a board's name, beside a word of it as written, is read as the board", () => {
  for (const [text, listed, corr] of [["planing board", "pb1 pb2", "planing>planning"], ["planning bord meeting", "pb1 pb2", "bord>board"], ["zoning bord", "zba1 zba2 zba3", "bord>board"], ["conservation counsel", "cc1 cc2", "counsel>council"]]) {
    const a = ask(text);
    assert.equal(a.listed + " | " + a.corrections, listed + " | " + corr, text);
  }
  assert.equal(more("bord of asessment review").listed, "bar1");
  // Not in a question about something else.
  for (const text of ["planing a wedding", "bord games", "zoning out yoga", "estate planing seminar"]) {
    const a = more(text), b = more(text, { topics: OFF });
    assert.equal(whole(a) === whole(b), true, `${text}: ${firstDiff(whole(a), whole(b))}`);
  }
});

test("a kind asked first; whether a meeting is off; 'hearing' alone is no meeting; the agenda remark only where it holds", () => {
  const ws = ask("village board work session");
  assert.equal(ws.ids, "vb2 vb1~ ph1~");
  // (A board's hearing with none listed: its meetings, where it holds them.)
  assert.equal(ask("zoning board hearing").ids, "zba1 zba2");
  const off = ask("is the zoning board meeting canceled");
  assert.equal(off.listed + " | " + off.note, "zba1 zba2 zba3 | The Zoning Board of Appeals meeting on Thu Dec 10 is not canceled. The one on Thu Dec 17 is canceled.");
  assert.equal(ask("did the zba meeting get canceled", { meeting_bodies: BODIES }, "2026-12-11T15:00:00Z").note, "The Zoning Board of Appeals meeting on Thu Dec 17 is canceled. The next is Thu Jan 14.");
  // "Meetings": never the hearing aid clinic.
  assert.equal(more("meetings").listed.includes("hac"), false);
  // A neighbour whose source lists every meeting: no remark (see also the
  // window test); a board of a source with the rule: the remark.
  assert.equal(ask("lakeside town board this week").note, "No Lakeside Town Board meeting is listed between Tue Dec 1 and Sun Dec 6. The next is Tue Dec 8.");
  assert.equal(ask("village board this week").note.endsWith("Meetings are listed once their agenda is posted."), true);
});

test("the card's meeting links: a row of their own, each named for the meeting for screen readers", () => {
  // The card is page code; its link row is evaluated here on its own, with
  // the page's own escape and date label, and compared as plain text.
  const src = fs.readFileSync(path.join(WEB, "calendar.js"), "utf8");
  const piece = (from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));
  const helpers = piece("const escape = (s) =>", "const localDay") + piece("const dateLabel = (", "const timeLabel");
  const cond = piece('e.category === "government" && ["agenda_url"', " ? `<div class=\"row-actions meeting-links\">");
  const start = src.indexOf('[["agenda_url", "Agenda"]');
  const links = src.slice(start, src.indexOf('.join("")', start) + '.join("")'.length);
  const row = (e) => vm.runInNewContext(`${helpers}; (${cond}) ? ${links} : ""`, { e, SITE: {} });
  const e = { title: "Planning Board Meeting & Public Hearing", date: "2026-12-03", category: "government", agenda_url: "https://agendas.example/pb/1", watch_url: "https://video.example/pb", reporting_url: "https://news.example/story/pb" };
  const html = row(e);
  assert.equal([...html.matchAll(/>([^<]+)<\/a>/g)].map((m) => m[1]).join(" "), "Agenda Watch Coverage");
  assert.equal(
    [...html.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]).join(" | "),
    "Agenda: Planning Board Meeting &amp; Public Hearing, Thursday, December 3 (opens in a new tab) | Watch: Planning Board Meeting &amp; Public Hearing, Thursday, December 3 (opens in a new tab) | Coverage: Planning Board Meeting &amp; Public Hearing, Thursday, December 3 (opens in a new tab)",
  );
  // Not for an event outside category government, nor without links.
  assert.equal(row({ ...e, category: "events" }), "");
  assert.equal(row({ title: "Planning Board Meeting", date: "2026-12-03", category: "government" }), "");
  // Its own row (it wraps at phone width: at most five short names).
  assert.equal(src.includes('<div class="row-actions meeting-links">'), true);
});

test("the topic's word tables add no spelling words by their names", () => {
  // Spelling corrections learn the words of every table, names included:
  // each name is a word its own table has.
  for (const name of ["boards", "meetings", "civic", "agendas", "schools"]) assert.equal(new RegExp(`\\b${name}\\b`).test(JSON.stringify(S.words[name])), true, name);
});

// --- The last fix pass before release.

test("the server: a meetings source's listing the collector removed leaves the site; other sources keep theirs", async () => {
  const { createCalendar } = require("../server/calendar");
  const SITE = { name: "Riverton Community Calendar", short_name: "Riverton", base_url: "https://calendar.example.org", timezone: NY };
  const L = lib.create(loadSite(SITE));
  const day = (n) => L.addDays(L.day(), n);
  const mt = (id, feed_id, title, n) => ({ id, ...(feed_id === undefined ? {} : { feed_id }), title, date: day(n), time: "19:30", location: "Riverton Village Hall", category: "government", source: "Riverton Village Meetings", source_key: "m", status: "scheduled", url: "/meetings", checked_at: new Date().toISOString() });
  const lb = (id, title, n) => ({ id, title, date: day(n), time: "10:30", location: "Riverton Public Library", category: "events", source: "Riverton Public Library", source_key: "library", url: "https://library.example/e/" + id, checked_at: new Date().toISOString() });
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "meetings-server-"));
  try {
    const cal = createCalendar({ dir, site: SITE });
    const seed = async (list) => {
      fs.writeFileSync(path.join(dir, "pipeline-events.json"), JSON.stringify(list));
      await cal.refresh({ enrich: false });
    };
    const shown = (key) => cal.all().filter((e) => e.source_key === key).map((e) => e.id + (e.source_note ? "*" : "")).sort().join(" ");
    // Before the switch: the source was a plain json source (no feed_id).
    await seed([mt("legacy-future", undefined, "Board of Trustees Regular Meeting", 6), mt("legacy-past", undefined, "Board of Trustees Regular Meeting", -3), lb("story", "Storytime", 4), lb("chess", "Chess Club", 5)]);
    assert.equal(shown("m"), "legacy-future legacy-past");
    // The switch: the collector removed the old listings. The future one
    // leaves the site at once (never listed twice); the past one may stay.
    await seed([mt("bot", "9101", "Board of Trustees Regular Meeting", 6), mt("pb", "9102", "Planning Board Meeting", 9), mt("today", "9103", "Conservation Council Meeting", 0), mt("past", "9104", "Arts Council Meeting", -2), lb("story", "Storytime", 4), lb("chess", "Chess Club", 5)]);
    assert.equal(shown("m"), "bot legacy-past* past pb today");
    // Withdrawn (the collector's whole-feed rule): the future meeting leaves
    // the site, its events, search and feeds alike; today's and past ones
    // stay. The library's missing event stays, with its note, as before.
    await seed([mt("bot", "9101", "Board of Trustees Regular Meeting", 6), lb("chess", "Chess Club", 5)]);
    assert.equal(shown("m"), "bot legacy-past* past* today*");
    assert.equal(cal.get("pb"), undefined);
    assert.equal(shown("library"), "chess story*");
    assert.equal(cal.get("story").source_note, "Not in the latest source feed. Confirm details with the organizer.");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a late meeting without an end time ends at midnight; 'began' only on its own day; a canceled one never began", () => {
  const list = [
    gov("late", "Planning Board Meeting", "2026-12-01", "21:30", { meeting_body: "Planning Board" }),
    gov("late2", "Planning Board Meeting", "2027-01-05", "19:00", { meeting_body: "Planning Board" }),
    gov("off", "Conservation Council Meeting", "2026-12-03", "19:00", { meeting_body: "Conservation Council", status: "canceled" }),
    gov("off2", "Conservation Council Meeting", "2027-01-12", "19:00", { meeting_body: "Conservation Council" }),
    ev("trivia", "Trivia Night", "2026-12-03", "20:00"),
  ];
  const at = (text, now) => { const a = ask(text, {}, now, S, list); return a.ids + " | " + a.note; };
  // Tue 21:30 meeting: under way at 23:00; not "tonight" on Wednesday.
  assert.equal(at("planning board tonight", "2026-12-02T04:00:00Z"), "late | null");
  for (const now of ["2026-12-02T05:30:00Z", "2026-12-02T20:00:00Z"]) assert.equal(at("planning board tonight", now), " | No Planning Board meeting is listed tonight, Wed Dec 2. The next is Tue Jan 5. Meetings are listed once their agenda is posted.");
  // Canceled at 7 PM: at 8:30 PM neither under way nor "began"; said canceled.
  for (const now of ["2026-12-04T01:30:00Z", "2026-12-04T04:00:00Z"]) {
    assert.equal(at("conservation council tonight", now), " | The Conservation Council meeting on Thu Dec 3 is canceled. The next is Tue Jan 12.");
    assert.equal(at("meetings tonight", now), " | Conservation Council Meeting on Thu Dec 3 is canceled. The next is Tue Jan 5.");
    assert.equal(ask("what's on tonight", {}, now, S, list).ids.split(" ").includes("off"), false);
  }
  // Before it, it is listed, canceled.
  assert.equal(at("conservation council tonight", "2026-12-03T23:30:00Z"), "off | The Conservation Council meeting on Thu Dec 3 is canceled.");
  // "The next is" never names the day of a canceled one for another the same day.
  const same = [...list, gov("off3", "Riverton Village Board Regular Meeting", "2026-12-03", "18:00", { meeting_body: "Riverton Village Board", status: "canceled" })];
  const a = ask("meetings on thursday", {}, "2026-12-01T15:00:00Z", S, [...same, gov("pb3", "Planning Board Meeting", "2026-12-03", "21:00", { meeting_body: "Planning Board" })]);
  assert.equal(a.note, "Riverton Village Board Regular Meeting on Thu Dec 3 is canceled. The next that day is at 9:00 PM.");
});

test("a civic phrase inside another event's name is that event's: read and answered as with the topic off", () => {
  const list = [...ALL,
    ev("pmy", "Yoga in the Public Meeting Room", "2026-12-03", "09:00"),
    ev("vmh", "Village Meeting House Tour", "2026-12-06", "11:00"),
    ev("mhc", "Town Meeting House Concert", "2026-12-12", "19:00"),
  ];
  for (const text of ["public hearing aid clinic", "public meeting room yoga", "yoga in the public meeting room", "village meeting house tour", "town meeting house concert"]) {
    const a = ask(text, {}, NOW, S, list), b = ask(text, { topics: OFF }, NOW, S, list);
    assert.equal(a.meeting, "no", text);
    assert.equal(whole(a) === whole(b), true, `${text}: ${firstDiff(whole(a), whole(b))}`);
  }
  // Still the civic meetings: the phrase with what a meeting has.
  for (const text of ["public hearing", "public meeting agenda", "village meeting tonight", "town meetings this week"]) assert.equal(ask(text, {}, NOW, S, list).meeting, "yes", text);
});
