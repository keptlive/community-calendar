"use strict";
// What the page shows, in its address (web/calendar/filters.js), and the
// same choices on the server: several categories and organizations in GET
// events and feed.ics, the site's categories, school sports, feed names,
// and the list the page shows against the feed it hands out.
// Run alone: NODE_OPTIONS=--max-old-space-size=384 node --test test/filters.test.cjs
// (Plain values only are compared: no page elements in asserts.)
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const F = require("../web/calendar/filters.js");
const { isFree } = require("../web/calendar/search.js");

const CATS = ["events", "schools", "sports", "government"];
const SOURCES = ["arts", "athletics", "district", "library", "parks", "town"];
const CTX = { categories: CATS, sources: SOURCES, month: "2026-12" };
const write = (s, keep) => F.write(s, CTX, keep);
const plain = (s) => ({
  ...s,
  quick: { ...s.quick },
  catOnly: s.catOnly ? [...s.catOnly].sort() : null,
  catNot: [...s.catNot].sort(),
  srcOnly: s.srcOnly ? [...s.srcOnly].sort() : null,
  srcNot: [...s.srcNot].sort(),
});
const state = (over) => Object.assign(F.blank(), over);

test("address: the default page has no parameters", () => {
  assert.equal(write(F.blank()), "");
  // The current month is the default; another month is written.
  assert.equal(write(state({ month: "2026-12" })), "");
  assert.equal(write(state({ month: "2027-01" })), "month=2027-01");
  assert.equal(write(state({ q: "   " })), "");
  // A category hidden and shown again: nothing.
  const s = F.blank();
  F.toggleCategory(s, "sports");
  F.toggleCategory(s, "sports");
  assert.equal(write(s), "");
});

test("address: each control round-trips", () => {
  const cases = [
    ["q=free+music", state({ q: "free music" })],
    ["view=weekend", state({ range: "weekend" })],
    ["view=today", state({ range: "today" })],
    ["view=month", state({ layout: "month" })],
    ["view=month&month=2027-02", state({ layout: "month", month: "2027-02" })],
    ["section=registration", state({ view: "registration" })],
    ["section=schools", state({ view: "schools" })],
    ["section=newcomer", state({ view: "newcomer" })],
    ["date=2026-12-12", state({ date: "2026-12-12", month: "2026-12" })],
    ["date=2027-01-09", state({ date: "2027-01-09", month: "2027-01" })],
    ["age=7", state({ age: "7" })],
    ["free=1&kids=1", state({ quick: { free: true, kids: true } })],
    ["adults=1&indoors=1&dropin=1", state({ quick: { adults: true, indoors: true, dropin: true } })],
    ["nearby=1", state({ nearby: true })],
    ["category=sports", state({ catOnly: new Set(["sports"]) })],
    ["category=schools,sports", state({ catOnly: new Set(["schools", "sports"]) })],
    ["not_category=government", state({ catNot: new Set(["government"]) })],
    ["not_category=schools", state({ catNot: new Set(["schools"]) })],
    ["schooldates=1", state({ school: true })],
    ["not_category=government&schooldates=1", state({ school: true, catNot: new Set(["government"]) })],
    ["source=library", state({ srcOnly: new Set(["library"]) })],
    ["source=library,parks", state({ srcOnly: new Set(["library", "parks"]) })],
    ["not_source=town", state({ srcNot: new Set(["town"]) })],
    ["not_source=athletics,town", state({ srcNot: new Set(["athletics", "town"]) })],
  ];
  for (const [address, s] of cases)
    for (const ctx of [{}, CTX]) {
      const read = F.read(address, ctx);
      // Read back, the state is the one written...
      assert.deepEqual(plain(read), plain(s), address);
      // ...and written again, the same address.
      assert.equal(write(read), address, address);
    }
});

test("address: the visitor's own form is kept, only the trivial forms fold", () => {
  // Only school sports.
  let s = F.noCategories(F.blank());
  F.toggleCategory(s, "sports");
  assert.equal(write(s), "category=sports");
  // "Only these" stays "only these", however many: a category or an
  // organization added to the site later is not let in.
  s = F.noCategories(F.blank());
  for (const k of ["sports", "events"]) F.toggleCategory(s, k);
  assert.equal(write(s), "category=events,sports");
  s = F.read("category=sports,events", CTX);
  assert.equal(write(F.settle(s, CTX)), "category=events,sports");
  assert.equal(F.feed(s, CTX).toString(), "category=events%2Csports");
  s = F.noSources(F.blank());
  for (const k of ["arts", "athletics", "district", "library", "parks"]) F.toggleSource(s, k);
  F.settle(s, CTX);
  assert.equal(write(s), "source=arts,athletics,district,library,parks");
  // A seventh organization later: the address and the feed do not change.
  const later = { ...CTX, sources: [...SOURCES, "museum"] };
  assert.equal(F.write(s, later), write(s));
  assert.equal(F.feed(s, later).toString(), F.feed(s, CTX).toString());
  // "All but these" stays that.
  s = F.blank();
  for (const k of ["arts", "athletics", "district", "library", "parks"]) F.toggleSource(s, k);
  assert.equal(write(s), "not_source=arts,athletics,district,library,parks");
  s = F.blank();
  F.toggleCategory(s, "government");
  assert.equal(write(s), "not_category=government");
  // The two trivial forms fold: every category listed, every organization
  // listed.
  s = F.read("category=events,schools,sports,government", CTX);
  assert.equal(write(F.settle(s, CTX)), "schooldates=1");
  s = F.noSources(F.blank());
  for (const k of SOURCES) F.toggleSource(s, k);
  F.settle(s, CTX);
  assert.equal(s.srcOnly, null);
  // (Organizations chosen by name showed school-day notices: still shown.)
  assert.equal(write(s), "schooldates=1");
  // None: the reserved word, read back as none chosen, so the next tap is
  // "only this one"; an organization or category added to the site later
  // does not slip in (the address and the feed stay the same).
  s = F.noSources(F.blank());
  assert.equal(write(s), "source=none");
  assert.equal(F.write(s, later), "source=none");
  assert.equal(F.feed(s, later).toString(), "source=none");
  const back = F.read(write(s), CTX);
  assert.deepEqual(plain(back).srcOnly, []);
  assert.equal(write(F.toggleSource(back, "library")), "source=library");
  s = F.noCategories(F.blank());
  assert.equal(write(s), "category=none");
  assert.equal(F.write(s, { ...CTX, categories: [...CATS, "arts"] }), "category=none");
  assert.equal(F.feed(s, CTX).toString(), "category=none");
  assert.deepEqual(plain(F.read(write(s), CTX)).catOnly, []);
  // Before the organizations are known, too.
  assert.deepEqual(plain(F.read("source=none", { categories: CATS })).srcOnly, []);
  // Any case; beside other keys it adds nothing.
  assert.deepEqual(plain(F.read("category=None", CTX)).catOnly, []);
  assert.deepEqual(plain(F.read("category=none,sports", CTX)).catOnly, ["sports"]);
  // Older links that hide every one still mean none, and are written the
  // new way on the next change.
  for (const [old, now] of [
    ["not_category=events,schools,sports,government", "category=none"],
    ["not_source=arts,athletics,district,library,parks,town", "source=none"],
  ]) {
    const o = F.read(old, CTX);
    assert.equal(write(F.settle(o, CTX)), now, old);
  }
});

test("address: keys the calendar does not have are ignored, never obeyed", () => {
  // A host's or a newsletter's own source= tag, a key that is not a
  // category, an object's own property names: the whole calendar.
  for (const address of ["source=newsletter", "category=unknownkey", "category=constructor", "category=__proto__", "source=toString&category=hasOwnProperty", "not_category=nonsense"]) {
    const s = F.read(address, CTX);
    assert.equal(F.same(s, F.blank(), CTX), true, address);
    for (const k of CATS.filter((k) => k !== "schools")) assert.equal(F.categoryShown(s, k), true, address + " " + k);
    for (const k of SOURCES) assert.equal(F.sourceShown(s, k), true, address + " " + k);
  }
  // Known keys beside an unknown one are kept; any case for organizations.
  assert.equal(write(F.read("category=sports,unknownkey", CTX)), "category=sports");
  assert.equal(write(F.read("source=Library,newsletter", CTX)), "source=library");
  // Nothing written until the visitor changes something (the page compares
  // states: F.same), then the unknown value leaves the address, a host's
  // own parameters stay where they are.
  const address = "utm_medium=email&source=newsletter&ref";
  const s = F.read(address, CTX);
  assert.equal(F.same(F.read(address, CTX), s, CTX), true);
  s.quick.free = true;
  assert.equal(write(s, address), "utm_medium=email&ref&free=1");
  // Before the organizations are known (the page's first moment), a source
  // is kept as written.
  assert.deepEqual(plain(F.read("source=newsletter", { categories: CATS })).srcOnly, ["newsletter"]);
});

test("address: a host's own parameters stay byte for byte, in their place", () => {
  const address = "?utm_source=a%20b&ref&category=sports&x=1+2&utm_campaign=Fall%2Cwinter&e=%E2%9C%93";
  const s = F.read(address, CTX);
  // Unchanged: the same bytes.
  assert.equal(write(s, address), address.slice(1));
  // A category added: changed where it was, the rest as it arrived.
  F.toggleCategory(s, "events");
  assert.equal(write(s, address), "utm_source=a%20b&ref&category=events,sports&x=1+2&utm_campaign=Fall%2Cwinter&e=%E2%9C%93");
  // A new parameter of the page's goes at the end; one turned off leaves.
  s.nearby = true;
  assert.equal(write(s, address), "utm_source=a%20b&ref&category=events,sports&x=1+2&utm_campaign=Fall%2Cwinter&e=%E2%9C%93&nearby=1");
  F.defaultCategories(s);
  assert.equal(write(s, address), "utm_source=a%20b&ref&x=1+2&utm_campaign=Fall%2Cwinter&e=%E2%9C%93&nearby=1");
  // event and plan stay (the page takes them out itself, F.edit).
  assert.equal(write(F.read("q=story+time&view=weekend&event=abc123"), "?q=story+time&view=weekend&event=abc123"), "q=story+time&view=weekend&event=abc123");
  assert.equal(F.edit("event=abc&utm_source=x&plan=p1", [], ["event", "plan"]), "utm_source=x");
  // A parameter of the page's given twice: once, where it first was.
  assert.equal(write(F.read("free=1&a=b&free=0", CTX), "free=1&a=b&free=0"), "free=1&a=b");
  // Upper case is not the page's.
  assert.equal(write(F.read("CATEGORY=sports", CTX), "CATEGORY=sports"), "CATEGORY=sports");
  // What the page owns, as documented.
  assert.deepEqual(F.OWN, ["q", "view", "section", "month", "date", "age", "free", "kids", "adults", "seniors", "indoors", "dropin", "nearby", "category", "not_category", "schooldates", "source", "not_source"]);
});

test("address: old links mean what they meant; bad values are left out", () => {
  let s = F.read("?q=story+time&view=weekend&event=abc123", CTX);
  assert.equal(s.q, "story time");
  assert.equal(s.range, "weekend");
  s = F.read("category=government", CTX);
  assert.equal(F.categoryShown(s, "government"), true);
  assert.equal(F.categoryShown(s, "events"), false);
  s = F.read("category=schools", CTX);
  assert.equal(F.categoryShown(s, "schools"), true);
  assert.equal(F.schoolDates(s), true);
  // schooldates=0 (the feed's own word) is school-day notices left out.
  s = F.read("source=library&free=true&schooldates=0", CTX);
  assert.equal(F.sourceShown(s, "library"), true);
  assert.equal(F.sourceShown(s, "parks"), false);
  assert.equal(s.quick.free, true);
  assert.equal(F.categoryShown(s, "schools"), false);
  assert.equal(F.categoryShown(s, "schools", true), false);
  // Lists: comma separated or repeated, any case for categories.
  s = F.read("category=Sports&category=events,%20government", CTX);
  assert.deepEqual([...s.catOnly].sort(), ["events", "government", "sports"]);
  // Bad values are left at their default; upper case words are read.
  s = F.read("view=year&section=mine&month=2026-13&date=2026-02-30&age=-3&age=300&free=maybe", CTX);
  assert.equal(write(s), "");
  assert.equal(F.read("view=MONTH").layout, "month");
  assert.equal(F.read("section=Schools").view, "schools");
  assert.equal(F.read("age=300").age, "");
  assert.equal(F.read("q=" + "x".repeat(400)).q.length, 160);
  // At most 100 keys of 80 characters, as the server reads them.
  const many = Array.from({ length: 150 }, (_, i) => "org" + i).join(",");
  assert.equal(F.read("not_source=" + many).srcNot.size, 100);
  assert.equal([...F.read("source=" + "y".repeat(200)).srcOnly][0].length, 80);
});

test("address: a day wins over its month; years 1970 to 2100 only", () => {
  let s = F.read("date=2027-02-28&month=2026-05", CTX);
  assert.equal(s.date, "2027-02-28");
  assert.equal(s.month, "2027-02");
  assert.equal(write(s), "date=2027-02-28");
  s = F.read("month=2026-05&date=2027-02-28&view=month", CTX);
  assert.equal(s.month, "2027-02");
  assert.equal(s.layout, "list");
  for (const bad of ["month=0000-01", "month=1969-12", "month=2101-01", "month=9999-12", "date=1969-12-31", "date=2101-01-01", "date=0000-01-01"]) {
    const t = F.read(bad, CTX);
    assert.equal(t.month + t.date, "", bad);
    assert.equal(write(t), "", bad);
  }
  assert.equal(F.read("month=1970-01").month, "1970-01");
  assert.equal(F.read("date=2100-12-31").date, "2100-12-31");
});

test("history: a new place is a step of its own, a filter's change is not", () => {
  const base = F.read("section=schools&category=sports", CTX);
  const step = (change) => {
    const s = F.copy(base);
    change(s);
    return F.moved(base, s, CTX);
  };
  // Filters: the chips, the quick filters, the town switch, the age, the
  // question.
  assert.equal(step((s) => F.toggleCategory(s, "events")), false);
  assert.equal(step((s) => F.toggleSource(s, "library")), false);
  assert.equal(step((s) => (s.quick.free = true)), false);
  assert.equal(step((s) => (s.nearby = true)), false);
  assert.equal(step((s) => (s.age = "7")), false);
  assert.equal(step((s) => (s.q = "soccer")), false);
  assert.equal(step((s) => (s.school = true)), false);
  // Places: a section, the list or the month, another month or day, a range.
  assert.equal(step((s) => (s.view = "agenda")), true);
  assert.equal(step((s) => (s.view = "registration")), true);
  assert.equal(step((s) => (s.layout = "month")), true);
  assert.equal(step((s) => (s.month = "2027-01")), true);
  assert.equal(step((s) => ((s.date = "2026-12-12"), (s.month = "2026-12"))), true);
  assert.equal(step((s) => (s.range = "weekend")), true);
  // The current month said or not: the same place.
  assert.equal(F.moved(F.read("", CTX), state({ month: "2026-12" }), CTX), false);
});

// School-day notices: one rule (filters.js schoolDates) for the list, the
// chips, the box and the feed.
test("school-day notices: hidden by default, shown softly, hidden or asked for by the visitor", () => {
  const s = F.blank();
  assert.equal(F.schoolDates(s), false);
  // Shown by a question about something, the planning view, organizations
  // chosen by name.
  assert.equal(F.schoolDates(s, true), true);
  assert.equal(F.schoolDates(state({ view: "schools" })), true);
  assert.equal(F.schoolDates(F.read("source=district", CTX)), true);
  assert.equal(F.schoolDates(F.read("not_source=district", CTX)), false);
  // The chip shows them pressed; a tap hides them even from the question.
  F.toggleCategory(s, "schools", true);
  assert.equal(F.schoolDates(s, true), false);
  assert.equal(write(s), "not_category=schools");
  assert.equal(F.schoolDates(F.read("not_category=schools", CTX), true), false);
  assert.equal(F.schoolDates(F.read("not_category=schools&section=schools", CTX)), false);
  // A tap brings them back to the default.
  F.toggleCategory(s, "schools", true);
  assert.equal(F.schoolDates(s, true), true);
  assert.equal(write(s), "");
  // Without a question, a tap asks for them; another tap, the default.
  F.toggleCategory(s, "schools");
  assert.equal(write(s), "schooldates=1");
  F.toggleCategory(s, "schools");
  assert.equal(write(s), "");
  // Organizations chosen by name: adding one never takes them away.
  const t = F.noSources(F.blank());
  let shown = -1;
  for (const k of ["district", "library", "parks", "arts", "athletics"]) {
    F.toggleSource(t, k);
    F.settle(t, CTX);
    assert.equal(F.schoolDates(t), true, k);
    const n = SOURCES.filter((x) => F.sourceShown(t, x)).length;
    assert.ok(n > shown);
    shown = n;
  }
  // The box and the chip are one state.
  const u = F.read("source=district", CTX);
  F.toggleCategory(u, "schools");
  assert.equal(F.schoolDates(u), false);
  assert.equal(write(u), "not_category=schools&source=district");
});

test("feed: what the page shows, without the question and the dates", () => {
  const s = F.read("q=soccer&view=weekend&date=2026-12-05&free=1&nearby=1&category=sports&source=athletics", CTX);
  assert.equal(F.feed(s, CTX).toString(), "free=1&nearby=1&category=sports&source=athletics");
  // The server's feed includes school-day notices unless told: the page's
  // default (hidden) says so.
  const feed = (address, extra = {}) => F.feed(F.read(address, CTX), { ...CTX, ...extra }).toString();
  assert.equal(feed(""), "schooldates=0");
  assert.equal(F.feed(F.allCategories(F.blank()), CTX).toString(), "");
  assert.equal(feed("not_category=government"), "not_category=government&schooldates=0");
  assert.equal(feed("age=9&not_source=town"), "age=9&schooldates=0&not_source=town");
  // Shown softly on the page: in the feed too.
  assert.equal(feed("source=district"), "source=district");
  assert.equal(feed("source=district,library"), "source=district%2Clibrary");
  // A question in the box is not part of a feed: the same feed with it.
  for (const address of ["", "not_category=schools", "not_category=government&free=1", "source=district", "section=schools", "category=sports"])
    assert.equal(feed(address, { asking: true }), feed(address), address);
  assert.equal(feed("", { asking: true }), "schooldates=0");
  // The sections: school-day planning is school-day notices only; new
  // here, the newcomer events; registration, its reminders.
  assert.equal(feed("section=schools"), "category=schools");
  assert.equal(feed("section=schools&not_category=schools"), "category=schools&schooldates=0");
  assert.equal(feed("section=newcomer&kids=1"), "newcomer=1&kids=1&schooldates=0");
  assert.equal(feed("section=registration&category=sports"), "kind=registration&category=sports");
  // The closest request (a question): school-day notices said so that a
  // question cannot bring them back.
  assert.deepEqual(F.ask(F.read("not_category=schools,government", CTX), CTX), [["not_category", "schools,government"]]);
  assert.deepEqual(F.ask(F.read("", CTX), CTX), []);
});

test("counts: each chip counts what tapping it would show", () => {
  const events = [
    { id: "1", category: "events", source_key: "library", locality: "local" },
    { id: "2", category: "events", source_key: "library", locality: "nearby", location: "Lakeside Library" },
    { id: "3", category: "sports", source_key: "athletics", locality: "local" },
    { id: "4", category: "sports", source_key: "athletics", locality: "local" },
    { id: "5", category: "schools", source_key: "district", locality: "local" },
    { id: "6", category: "government", source_key: "town", locality: "local" },
    { id: "7", category: "events", source_key: "nature", locality: "nearby", location: "Trail head, maple hollow" },
  ];
  const s = F.read("not_source=town");
  const c = F.counts(events, F.tests(s));
  assert.deepEqual(c.shown.map((e) => e.id), ["1", "3", "4"]);
  // Categories leave out their own test (schools counted though hidden),
  // not the others (the town hidden, government's only source hidden).
  assert.deepEqual([...c.category].sort(), [["events", 1], ["schools", 1], ["sports", 2]]);
  // Organizations: town counted though hidden; schools not (hidden).
  assert.deepEqual([...c.source].sort(), [["athletics", 2], ["library", 1], ["town", 1]]);
  assert.deepEqual(c.town, { home: 3, nearby: 2 });
  assert.deepEqual(c.nearby.map((e) => e.id), ["2", "7"]);
  // Chips: site order, only categories with events (or one named).
  const chips = F.categoryChips(s, [
    { key: "events", label: "Community" },
    { key: "schools", label: "School dates" },
    { key: "sports", label: "School sports" },
    { key: "government", label: "Civic meetings" },
  ], c.category);
  assert.deepEqual(chips.map((x) => [x.key, x.count, x.on]), [["events", 1, true], ["schools", 1, false], ["sports", 2, true]]);
  // No events at all: no chips (the page hides the empty group).
  assert.deepEqual(F.categoryChips(F.blank(), [{ key: "events", label: "Community" }], new Map()), []);
  // Organizations: biggest first; the hidden one stays as a chip.
  const names = new Map([["library", "Riverton Public Library"], ["athletics", "Riverton High School Athletics"], ["town", "Town of Riverton"]]);
  assert.deepEqual(F.sourceChips(s, names, c.source).map((x) => [x.key, x.count, x.on]), [["athletics", 2, true], ["library", 1, true], ["town", 1, false]]);
  // The hint: which nearby towns, most first; a name given in lower case
  // is written as the events write it.
  assert.deepEqual(F.townsOf(c.nearby, ["Lakeside", "maple hollow", "Pine Hollow"]), ["Lakeside", "maple hollow"]);
  assert.deepEqual(F.townsOf([c.nearby[1]], ["maple hollow"]), ["maple hollow"]);
  assert.deepEqual(F.townsOf([{ location: "Maple Hollow Nature Center" }], ["maple hollow"]), ["Maple Hollow"]);
  // Whole words only: "Lakeside" is not in "Lakesideville".
  assert.deepEqual(F.townsOf([{ location: "Lakesideville Hall" }], ["Lakeside"]), []);
  assert.equal(F.townList([]), "nearby towns");
  assert.equal(F.townList(["Lakeside"]), "Lakeside");
  assert.equal(F.townList(["Lakeside", "Maple Hollow"]), "Lakeside and Maple Hollow");
  assert.equal(F.townList(["Lakeside", "Maple Hollow", "Pine Hollow"]), "Lakeside, Maple Hollow and Pine Hollow");
  assert.equal(F.townList(["A", "B", "C", "D", "E"]), "A, B and 3 other towns");
});

test("the page script loads filters.js before calendar.js, outside the topic files", () => {
  const html = fs.readFileSync(path.join(__dirname, "../web/calendar/index.html"), "utf8");
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  const at = (name) => scripts.findIndex((s) => s.endsWith("/" + name));
  assert.ok(at("filters.js") > at("site.js"));
  assert.ok(at("filters.js") < at("search.js"));
  assert.ok(at("filters.js") < at("calendar.js"));
  // The controls the address drives are on the page, as real buttons.
  for (const id of ["town-home", "town-nearby", "category-chips", "source-chips", "categories-all", "categories-none", "sources-all", "sources-none", "today-float", "town-hint-button", "school-layer"])
    assert.ok(html.includes(`id="${id}"`), id);
  assert.equal(/id="(category|source|nearby)"/.test(html), false, "the old menus and checkbox are gone");
  // calendar.js draws the list with filters.js's rules, not its own.
  const page = fs.readFileSync(path.join(__dirname, "../web/calendar/calendar.js"), "utf8");
  for (const use of ["F.tests(", "F.section(", "F.wants(", "F.schoolDates(", "F.feed(", "F.ask(", "F.moved("]) assert.ok(page.includes(use), use);
  assert.equal(/pushNext|softSchools/.test(page), false);
  // Subscribe: the question in the box is not part of a feed (the dialog
  // says so), so the feed never follows it.
  const subscribe = page.slice(page.indexOf("function subscribe()"), page.indexOf("function correction("));
  assert.match(subscribe, /F\.feed\(snapshot\(\), \{[^}]*asking: false/);
  assert.match(subscribe, /view === "registration"[\s\S]*registration reminders/);
  // Leaving a shared plan is a step of its own (pushState), and back on its
  // address the plan shows again.
  const sync = page.slice(page.indexOf("function syncAddress()"), page.indexOf("function linkParams()"));
  assert.match(sync, /history\[leftPlan \|\| F\.moved\(/);
  const pop = page.slice(page.indexOf('addEventListener("popstate"'), page.indexOf('$("#detail-dialog").addEventListener("close"'));
  assert.match(pop, /openSharedPlan\(plan\)/);
});

// ---- The server: the site's categories, lists in GET events and feeds,
// feed names, school sports from the collector to the chip, and the list
// the page shows against the feed it hands out.
const lib = require("../server/calendar/lib");
const { loadSite, publicSite, checkCategories } = require("../server/calendar/site");
const { createServer } = require("../server");

const SITE = {
  name: "Riverton Community Calendar",
  short_name: "Riverton",
  base_url: "https://calendar.example.org",
  timezone: "America/Chicago",
  locality: { home_match: "riverton", nearby_match: "lakeside|maple hollow" },
};
const quiet = { warn: () => {} };

test("site: the shipped categories, a site's own, and what is wrong with them", () => {
  const site = loadSite(SITE, quiet);
  assert.deepEqual(site.categories.map((c) => c.key), ["events", "schools", "sports", "government"]);
  assert.deepEqual(site.categories.map((c) => c.label), ["Community", "School dates", "School sports", "Civic meetings"]);
  for (const c of site.categories) {
    assert.match(c.color, /^#[0-9a-f]{6}$/);
    assert.match(c.contrast, /^#[0-9a-f]{6}$/);
  }
  // The page is told them, with the nearby towns (read from a nearby_match
  // made only of names).
  const page = publicSite(site);
  assert.deepEqual(page.categories.map((c) => c.key), ["events", "schools", "sports", "government"]);
  assert.deepEqual(page.locality.nearby_towns, ["lakeside", "maple hollow"]);
  const named = loadSite({ ...SITE, locality: { ...SITE.locality, nearby_towns: ["Lakeside", " Maple Hollow ", "Lakeside"] } }, quiet);
  assert.deepEqual(publicSite(named).locality.nearby_towns, ["Lakeside", "Maple Hollow"]);
  const said = [];
  const bad = loadSite({ ...SITE, locality: { nearby_match: "lake(side)?", nearby_towns: "Lakeside" } }, { warn: (l) => said.push(l) });
  assert.deepEqual(bad.locality.nearby_towns, []);
  assert.match(said.join("\n"), /nearby_towns should be a list/);
  // A site's own list: order kept, events added first, bad entries out.
  const own = checkCategories([
    { key: "sports", label: "Games", color: "#123456" },
    { key: "farmers-market", label: "Markets" },
    { key: "Bad Key" },
    { key: "none", label: "Nothing" },
    { key: "sports" },
    { key: "library", color: "#eeeeee" },
    { key: "arts", color: "red" },
    { key: "schools", color: "#ffffff", contrast: "#f0f0f0" },
  ]);
  assert.deepEqual(own.value.map((c) => [c.key, c.label]), [
    ["events", "Community"],
    ["sports", "Games"],
    ["farmers-market", "Markets"],
    ["library", "library"],
    ["arts", "arts"],
    ["schools", "School dates"],
  ]);
  assert.equal(own.value[1].color, "#123456");
  assert.equal(own.value[1].contrast, "#123456");
  assert.match(own.value[2].color, /^#[0-9a-f]{6}$/);
  // A colour under 3:1 on the page is refused: the slot's own is used
  // (the next of the page's for a site's own category, the shipped one for
  // a shipped key), with a warning.
  assert.notEqual(own.value[3].color, "#eeeeee");
  assert.notEqual(own.value[3].color, own.value[2].color);
  assert.deepEqual([own.value[5].color, own.value[5].contrast], ["#66784f", "#3e4f27"]);
  const problems = own.problems.join("\n");
  assert.match(problems, /"Bad Key" needs a key/);
  assert.match(problems, /sports is listed twice/);
  // "none" is the address's word for no categories: refused.
  assert.match(problems, /"none" is the address's word for no categories/);
  assert.match(problems, /library\.color #eeeeee is hard to see on the page \(under 3:1\); using one of the page's/);
  assert.match(problems, /schools\.color #ffffff is hard to see on the page \(under 3:1\); using the shipped one/);
  assert.match(problems, /schools\.contrast #f0f0f0 is hard to see/);
  assert.match(problems, /arts\.color should be a colour/);
  assert.match(problems, /"events" .* is always a category; added first/);
  assert.equal(checkCategories("sports").value.length, 4);
  assert.equal(checkCategories([]).value.length, 4);
});

test("normalize: a category the site does not have is a community event", () => {
  const L = lib.create(loadSite(SITE, quiet));
  const base = { title: "Game", date: "2026-12-10", time: "18:00", source: "Riverton High School Athletics", source_key: "athletics" };
  assert.equal(L.normalize({ ...base, category: "sports" }).category, "sports");
  assert.equal(L.normalize({ ...base, category: "government" }).category, "government");
  assert.equal(L.normalize({ ...base, category: "parade" }).category, "events");
  assert.equal(L.normalize({ ...base }).category, "events");
  // A site's own category is kept; a shipped one it left out is not.
  const own = lib.create(loadSite({ ...SITE, categories: [{ key: "events" }, { key: "markets", label: "Markets" }] }, quiet));
  assert.equal(own.normalize({ ...base, category: "markets" }).category, "markets");
  assert.equal(own.normalize({ ...base, category: "sports" }).category, "events");
});

test("matches: several categories and organizations, all but some, or both", () => {
  const e = { category: "sports", source_key: "athletics", locality: "local", date: "2026-12-10" };
  const m = (q) => lib.matches(e, new URLSearchParams(q));
  assert.equal(m("category=sports"), true);
  assert.equal(m("category=events,sports"), true);
  assert.equal(m("category=events&category=Sports"), true);
  assert.equal(m("category=events"), false);
  assert.equal(m("not_category=sports"), false);
  assert.equal(m("not_category=government,events"), true);
  assert.equal(m("source=library,athletics"), true);
  assert.equal(m("source=library"), false);
  assert.equal(m("not_source=athletics"), false);
  assert.equal(m("not_source=library&not_source=town"), true);
  assert.equal(m("category="), true);
  // Both ways: the only list first, then the exclusions taken out.
  assert.equal(m("category=sports&not_category=sports"), false);
  assert.equal(m("category=sports,events&not_category=events"), true);
  assert.equal(m("source=athletics,library&not_source=athletics"), false);
  // At most 100 keys of 80 characters, as the page reads them.
  const many = Array.from({ length: 120 }, (_, i) => "org" + i);
  assert.equal(m("not_source=" + [...many, "athletics"].join(",")), true);
  assert.equal(m("not_source=" + ["athletics", ...many].join(",")), false);
  assert.equal(m("source=" + "athletics" + " ".repeat(90) + "x"), false);
  assert.equal(lib.matches({ ...e, source_key: "a".repeat(80) }, new URLSearchParams("source=" + "a".repeat(120))), true);
  // Plain objects (the server's own callers) and arrays too.
  assert.equal(lib.matches(e, { category: "sports" }), true);
  assert.equal(lib.matches(e, { category: ["events", "government"] }), false);
  assert.equal(lib.matches(e, { not_source: "athletics" }), false);
  // A request's test is read once (matcher), for all its events; matches
  // reads its query each time.
  const q = new URLSearchParams("category=events");
  const fits = lib.matcher(q);
  assert.equal(fits(e), false);
  q.set("category", "sports");
  assert.equal(fits(e), false);
  assert.equal(lib.matches(e, q), true);
  assert.equal(lib.matcher(q)(e), true);
});

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "calendar-filters-"));
// `set`: { statuses (the collector's pipeline-sources.json), sources (a
// sources file) }: the organizations the site has set up.
async function serve(events, site = SITE, set = {}) {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "pipeline-events.json"), JSON.stringify(events));
  if (set.statuses) fs.writeFileSync(path.join(dir, "pipeline-sources.json"), JSON.stringify(set.statuses));
  let sourcesFile;
  if (set.sources) {
    sourcesFile = path.join(dir, "sources.json");
    fs.writeFileSync(sourcesFile, JSON.stringify(set.sources));
  }
  const app = createServer({ dir, site, collect: false, sourcesFile });
  await new Promise((done) => app.server.listen(0, "127.0.0.1", done));
  await app.calendar.refresh({ enrich: false });
  const origin = "http://127.0.0.1:" + app.server.address().port;
  return {
    origin,
    json: async (p) => (await fetch(origin + "/public/calendar/" + p)).json(),
    text: async (p) => (await fetch(origin + "/public/calendar/" + p)).text(),
    close: () => {
      app.server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
const day = (n) => {
  const d = new Date(Date.now() + n * 864e5);
  return d.toISOString().slice(0, 10);
};
const ev = (id, category, source_key, source, over = {}) => ({
  id,
  title: "Event " + id,
  date: day(3),
  time: "10:00",
  location: "Riverton Commons",
  source,
  source_key,
  category,
  locality: "local",
  url: "https://example.org/" + id,
  ...over,
});
const EVENTS = [
  ev("lib1", "events", "library", "Riverton Public Library"),
  ev("lib2", "events", "library", "Riverton Public Library", { time: "11:00" }),
  ev("game", "sports", "athletics", "Riverton High School Athletics"),
  ev("closed", "schools", "district", "Riverton School District"),
  ev("board", "government", "town", "Town of Riverton"),
  ev("odd", "festival", "parks", "Riverton Parks and Recreation"),
  ev("lake", "events", "lakeside-lib", "Lakeside Library", { locality: "nearby", location: "Lakeside Library" }),
  ev("bad-stamp", "events", "parks", "Riverton Parks and Recreation", { checked_at: "not a date", time: "12:00" }),
];
const ids = (r) => r.events.map((e) => e.id).sort();
const uids = (ics) => [...ics.matchAll(/^UID:(.+?)@/gm)].map((m) => m[1]).sort();

test("GET events and feed.ics: several categories and sources, all but some, or both", async () => {
  const s = await serve(EVENTS);
  try {
    assert.deepEqual(ids(await s.json("events?category=sports")), ["game"]);
    assert.deepEqual(ids(await s.json("events?category=sports,government")), ["board", "game"]);
    assert.deepEqual(ids(await s.json("events?category=sports&category=government")), ["board", "game"]);
    // An unknown category came in as a community event.
    assert.deepEqual(ids(await s.json("events?category=events")), ["bad-stamp", "lib1", "lib2", "odd"]);
    assert.deepEqual(ids(await s.json("events?not_category=events,schools")), ["board", "game"]);
    assert.deepEqual(ids(await s.json("events?source=library,town")), ["board", "lib1", "lib2"]);
    assert.deepEqual(ids(await s.json("events?not_source=library&not_source=parks&schooldates=0")), ["board", "game"]);
    assert.deepEqual(ids(await s.json("events?nearby=1&source=lakeside-lib")), ["lake"]);
    // Both ways, as the page reads them.
    assert.deepEqual(ids(await s.json("events?category=sports,government&not_category=government")), ["game"]);
    assert.deepEqual(ids(await s.json("events?category=sports&not_category=sports")), []);
    assert.deepEqual(ids(await s.json("events?source=library,town&not_source=library")), ["board"]);
    // Old links: one category, one source.
    assert.deepEqual(ids(await s.json("events?category=government")), ["board"]);
    assert.deepEqual(ids(await s.json("events?source=athletics")), ["game"]);
    // The feed takes the same.
    assert.deepEqual(uids(await s.text("feed.ics?category=sports,government")), ["board", "game"]);
    assert.deepEqual(uids(await s.text("feed.ics?not_source=library,parks&schooldates=0")), ["board", "game"]);
    // The page and the server read lists given both ways alike.
    const all = (await s.json("events?nearby=1")).events;
    for (const address of [
      "category=sports,government&not_category=government",
      "category=sports&not_category=sports",
      "category=schools,events&schooldates=0",
      "not_category=schools&schooldates=1&nearby=1",
      "source=library,town&not_source=library",
      "source=library&not_source=library",
      "category=events&source=library,parks,lakeside-lib&not_source=parks&nearby=1",
    ]) {
      const page = F.read(address, { categories: CATS, sources: all.map((e) => e.source_key) });
      const t = F.tests(page);
      const onPage = all.filter((e) => t.cat(e) && t.src(e) && t.town(e)).map((e) => e.id).sort();
      // The address itself, and the feed the page hands out for it.
      assert.deepEqual(ids(await s.json("events?" + address)), onPage, address);
      assert.deepEqual(ids(await s.json("events?" + F.feed(page, CTX))), onPage, "feed of " + address);
    }
  } finally {
    s.close();
  }
});

// The many events the page and its feed are compared over: invented
// organizations, every category, prices, ages, settings, registration,
// newcomer notes, this town and two nearby.
const ORGS = [
  ["library", "Riverton Public Library", "local"],
  ["athletics", "Riverton High School Athletics", "local"],
  ["district", "Riverton School District", "local"],
  ["parks", "Riverton Parks and Recreation", "local"],
  ["town", "Town of Riverton", "local"],
  ["arts", "Riverton Arts Council", "local"],
  ["lakeside-lib", "Lakeside Library", "nearby"],
  ["nature", "Maple Hollow Nature Center", "nearby"],
];
function many(n) {
  let seed = 11;
  const r = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
  const pick = (a) => a[Math.floor(r() * a.length)];
  const out = [];
  for (let i = 0; i < n; i++) {
    const [key, name, locality] = pick(ORGS);
    const category =
      key === "district" ? pick(["schools", "schools", "events"])
      : key === "athletics" ? "sports"
      : key === "town" ? pick(["government", "events"])
      : pick(["events", "events", "schools", "sports"]);
    const min = pick([null, null, 3, 13, 18]);
    out.push({
      id: "e" + i,
      title: "Gathering " + i,
      date: day(1 + (i % 20)),
      time: String(8 + (i % 12)).padStart(2, "0") + ":00",
      location: locality === "nearby" ? name : "Riverton Commons",
      source: name,
      source_key: key,
      category,
      locality,
      url: "https://example.org/e" + i,
      cost: pick(["Free", "$5", "", "free", "$12"]),
      ages: pick([[], ["kids"], ["adults"], ["all ages"], ["seniors"], ["family"]]),
      age_min: min,
      age_max: min == null ? pick([null, 12]) : pick([null, min + 10]),
      setting: pick(["indoors", "outdoors", "unknown"]),
      registration: pick(["drop-in", "required", "unknown"]),
      welcoming: r() < 0.25 ? "A good first visit." : "",
    });
  }
  return out;
}
// The page's list (filters.js, as calendar.js draws it): the quick filters
// and the age, the section, then the chips and the town switch. Dates
// aside: a feed holds every date.
function pageList(events, s, asking = false) {
  const t = F.tests(s, { asking });
  const inSection = F.section(s);
  return events
    .filter((e) => F.wants(e, { ...s.quick, age: s.age }, isFree) && (!inSection || inSection(e)) && t.cat(e) && t.src(e) && t.town(e))
    .map((e) => e.id)
    .sort();
}
// Chip states: the soft cases by hand, the rest at random.
function chipStates(sources) {
  const out = [
    ["only the school district", F.read("source=district"), false],
    ["six by name, the district among them", F.read("source=arts,athletics,district,library,lakeside-lib,nature"), false],
    ["every organization by name", F.read("source=" + sources.join(",")), false],
    ["school-day planning", F.read("section=schools"), false],
    ["school-day planning, notices hidden for good", F.read("section=schools&not_category=schools"), false],
    ["school-day planning, by name, nearby", F.read("section=schools&source=district,lakeside-lib&nearby=1"), false],
    ["new here", F.read("section=newcomer"), false],
    ["new here, kids, free", F.read("section=newcomer&kids=1&free=1"), false],
    ["a question about something", F.blank(), true],
    ["a question, notices hidden for good", F.read("not_category=schools"), true],
    ["a question, civic meetings hidden", F.read("not_category=government"), true],
    ["notices asked for", F.read("schooldates=1"), false],
    ["the feed's own word", F.read("schooldates=0&source=district"), false],
    ["only sports and community, by name", F.read("category=sports,events&source=district,athletics"), false],
    ["no categories", F.noCategories(F.blank()), false],
    ["no organizations", F.noSources(F.blank()), false],
    ["every category", F.allCategories(F.blank()), false],
    ["age 7, nearby", F.read("age=7&nearby=1"), false],
    ["adults, indoors, drop-in", F.read("adults=1&indoors=1&dropin=1"), false],
  ];
  let seed = 5;
  const r = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
  for (let i = 0; out.length < 60; i++) {
    const s = F.blank();
    if (r() < 0.25) F.noCategories(s);
    const asking = r() < 0.2;
    for (const k of CATS) if (r() < 0.35) F.toggleCategory(s, k, asking);
    if (r() < 0.3) F.noSources(s);
    for (const k of sources) if (r() < 0.2) F.toggleSource(s, k);
    s.nearby = r() < 0.4;
    for (const k of F.QUICK) if (r() < 0.12) s.quick[k] = true;
    if (r() < 0.15) s.age = String(Math.floor(r() * 20));
    const v = r();
    s.view = v < 0.15 ? "schools" : v < 0.25 ? "newcomer" : "agenda";
    out.push(["random " + i, s, asking]);
  }
  return out;
}

test("the page's list is its feed's events, for 60 chip states, the soft ones among them", async () => {
  const s = await serve(many(320));
  try {
    const served = await s.json("events?nearby=1");
    const events = served.events;
    const sources = served.sources.map((x) => x.key).sort();
    const ctx = { categories: CATS, sources };
    assert.ok(events.length > 250);
    let soft = 0;
    for (const [name, st, asking] of chipStates(sources)) {
      F.settle(st, ctx);
      // The feed holds the page's list without the question (a question
      // in the box is not part of a subscription, and changes nothing).
      const page = pageList(events, st);
      const feed = F.feed(st, { ...ctx, asking }).toString();
      assert.equal(feed, F.feed(st, ctx).toString(), name + ": the question changes the feed");
      // GET events with the feed's own parameters, and the feed itself.
      const api = ids(await s.json("events?" + feed));
      assert.deepEqual(api, page, name + ": GET events?" + feed);
      assert.deepEqual(uids(await s.text("feed.ics?" + feed)), page, name + ": feed.ics?" + feed);
      // The page's own address, read back, shows the same.
      assert.deepEqual(pageList(events, F.read(F.write(st, ctx), ctx)), page, name + ": reloaded");
      // With the question, the list follows the one school-day rule too:
      // school-day notices in it exactly when the box says so (and some
      // pass the other filters).
      if (asking) {
        const t = F.tests(st, { asking: true }),
          inSection = F.section(st);
        const could = events.some((e) => e.category === "schools" && t.src(e) && t.town(e) && F.wants(e, { ...st.quick, age: st.age }, isFree) && (!inSection || inSection(e)));
        const shows = pageList(events, st, true).some((id) => events.find((e) => e.id === id).category === "schools");
        assert.equal(shows, F.schoolDates(st, true) && could, name + ": with a question");
      }
      // School-day notices shown without being asked for by name.
      const asked = st.school || (st.catOnly && st.catOnly.has("schools"));
      if (!asked && page.some((id) => events.find((e) => e.id === id).category === "schools")) soft++;
    }
    // The soft cases did show school-day notices, in the list and the feed.
    assert.ok(soft >= 8, "school-day notices shown softly in " + soft + " states");
  } finally {
    s.close();
  }
});

test("settle never changes what is shown", () => {
  const events = many(240);
  const sources = [...new Set(events.map((e) => e.source_key))].sort();
  const ctx = { categories: CATS, sources };
  const states = chipStates(sources);
  // The trivial forms themselves, with organizations chosen by name.
  const all = F.read("source=" + sources.join(",") + "&nearby=1");
  states.push(["every organization by name", all, false], ["every category listed", F.read("category=" + CATS.join(",") + "&source=district"), false]);
  // Organizations added one by one after None: the list only grows.
  const growing = F.noSources(F.blank());
  let before = [];
  for (const k of sources) {
    F.toggleSource(growing, k);
    F.settle(growing, ctx);
    const now = pageList(events, growing);
    assert.ok(before.every((id) => now.includes(id)), "adding " + k + " took events away");
    before = now;
  }
  for (const [name, st] of states)
    for (const asking of [false, true]) {
      const raw = pageList(events, st, asking);
      const settled = F.settle(F.copy(st), ctx);
      assert.deepEqual(pageList(events, settled, asking), raw, name + (asking ? " (asking)" : ""));
      // And settled twice is settled once.
      assert.equal(F.write(F.settle(F.copy(settled), ctx), ctx), F.write(settled, ctx), name);
    }
});

// An organization between seasons (or whose listing is down) and a
// category with no events: known because the site set them up, not because
// they have events now. Chosen or hidden by a link, they keep their place in
// the state, the list, the feed and the address after the next tap.
test("an organization or a category with no events right now keeps its place", async () => {
  const events = many(240).filter((e) => e.source_key !== "athletics" && e.category !== "sports");
  events.push(ev("odd", "events", "none", "An Organization Keyed None"));
  // The collector's statuses name every source it reads (one removed from
  // the sources file is marked in_sources: false), the sources file too.
  const statuses = Object.fromEntries(ORGS.map(([key, name]) => [key, { name, status: "ok" }]));
  statuses.oldclub = { name: "Old Club", status: "ok", in_sources: false };
  statuses._forgotten = [];
  for (const set of [{ statuses }, { sources: Object.fromEntries(ORGS.map(([key, name]) => [key, { name, type: "ics" }])) }]) {
    const s = await serve(events, SITE, set);
    try {
      const served = await s.json("events?nearby=1");
      const sources = served.sources.map((x) => x.key);
      const names = new Map(served.sources.map((x) => [x.key, x.name]));
      assert.equal(names.get("athletics"), "Riverton High School Athletics", JSON.stringify(set).slice(0, 40));
      assert.ok(!sources.includes("oldclub") && !sources.includes("none") && sources.includes("none_"), sources.join());
      const ctx = { categories: CATS, sources };
      for (const [address, key, kind, picked] of [
        ["source=athletics&utm_source=x", "athletics", "source", true],
        ["source=athletics,library", "athletics", "source", true],
        ["not_source=athletics&utm_source=x", "athletics", "source", false],
        ["category=sports", "sports", "category", true],
        ["not_category=sports", "sports", "category", false],
      ]) {
        const st = F.settle(F.read(address, ctx), ctx);
        const kept = kind === "source" ? (picked ? st.srcOnly : st.srcNot) : picked ? st.catOnly : st.catNot;
        assert.ok(kept && kept.has(key), address + ": kept in the state");
        // The list: nothing from it (only it: nothing at all).
        const page = pageList(events, st);
        if (address === "source=athletics&utm_source=x" || address === "category=sports") assert.deepEqual(page, [], address);
        else if (picked) assert.deepEqual(page, pageList(events, F.read("source=library", ctx)), address);
        else assert.ok(page.length > 50, address);
        // The feed address names it and holds what the list holds.
        const feed = F.feed(st, ctx).toString();
        assert.match(feed, new RegExp("(^|&)" + (picked ? "" : "not_") + kind + "=([^&]*%2C)?" + key + "(%2C|&|$)"), address + " -> " + feed);
        assert.deepEqual(uids(await s.text("feed.ics?" + feed)), page, address + ": feed.ics?" + feed);
        // One more tap: it stays, and the host's own parameter too.
        const tapped = F.copy(st);
        tapped.quick.free = true;
        const after = F.write(tapped, ctx, address);
        assert.match(after, new RegExp("(^|&)" + (picked ? "" : "not_") + kind + "=([^&]*,)?" + key + "(,|&|$)"), address + " -> " + after);
        if (address.includes("utm_source=x")) assert.match(after, /(^|&)utm_source=x(&|$)/);
        // Its chip: shown with 0, pressed when chosen, not when hidden.
        const t = F.tests(st);
        const counted = F.counts(events, t);
        const chip =
          kind === "source"
            ? F.sourceChips(st, names, counted.source).find((c) => c.key === key)
            : F.categoryChips(st, CATS.map((k) => ({ key: k, label: k })), counted.category).find((c) => c.key === key);
        assert.ok(chip, address + ": its chip is there");
        assert.equal(chip.count, 0, address);
        assert.equal(chip.on, picked, address);
      }
      // The feed is named for it, by name.
      assert.match((await s.text("feed.ics?source=athletics")).replace(/\r\n /g, ""), /^X-WR-CALNAME:Riverton Community Calendar: Riverton High School Athletics\r$/m);
      // A key the site never had is still ignored: the whole calendar.
      const never = F.settle(F.read("source=newsletter", ctx), ctx);
      assert.equal(never.srcOnly, null);
      assert.equal(F.write(never, ctx), "");
      // The reserved word: nothing, named so.
      const none = await s.text("feed.ics?source=none");
      assert.equal(uids(none).length, 0);
      assert.match(none, /^X-WR-CALNAME:Riverton Community Calendar: no organizations\r$/m);
    } finally {
      s.close();
    }
  }
});

// The feed's form (RFC 5545): one calendar; lines end CRLF, none longer
// than 75 octets, a continuation starts with a space; no control
// characters; text escaped (\\ \, \; \n); each VEVENT with the fields
// required, once each; DTSTAMP in UTC in the years 1970 to 2100.
function checkFeed(ics) {
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /\r\nEND:VCALENDAR\r\n$/);
  assert.equal((ics.match(/BEGIN:VCALENDAR/g) || []).length, 1);
  assert.equal(/\r(?!\n)|(?<!\r)\n/.test(ics), false, "a bare CR or LF");
  const physical = ics.slice(0, -2).split("\r\n");
  for (const l of physical) {
    assert.ok(Buffer.byteLength(l) <= 75, "longer than 75 octets: " + l.slice(0, 40));
    assert.equal(/[\x00-\x08\x0a-\x1f\x7f]/.test(l), false, "a control character: " + l.slice(0, 40));
    assert.equal(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(l), false, "half a character: " + l.slice(0, 40));
  }
  const lines = ics.replace(/\r\n[ \t]/g, "").slice(0, -2).split("\r\n");
  for (const l of lines) {
    const m = /^(SUMMARY|DESCRIPTION|LOCATION|NAME|X-WR-CALNAME)(;[^:]*)?:(.*)$/.exec(l);
    if (!m) continue;
    assert.equal(/\\(?![\\,;nN])/.test(m[3].replace(/\\\\/g, "")), false, "a bad escape: " + l.slice(0, 60));
    assert.equal(/(^|[^\\])(\\\\)*[,;]/.test(m[3]), false, "a comma or semicolon not escaped: " + l.slice(0, 60));
  }
  const head = ics.slice(0, ics.indexOf("BEGIN:VEVENT") >>> 0);
  for (const k of ["VERSION:2.0", "PRODID:"]) assert.ok(head.includes("\r\n" + k), k);
  const blocks = ics.split("BEGIN:VEVENT").slice(1);
  for (const b of blocks) {
    const body = b.slice(0, b.indexOf("END:VEVENT"));
    for (const k of ["UID", "DTSTAMP", "DTSTART"])
      assert.equal(body.split("\r\n").filter((l) => l.startsWith(k + ":") || l.startsWith(k + ";")).length, 1, k);
    const stamp = /\r\nDTSTAMP:(\d{4})\d{4}T\d{6}Z\r\n/.exec(body);
    assert.ok(stamp, "DTSTAMP");
    assert.ok(+stamp[1] >= 1970 && +stamp[1] <= 2100, "DTSTAMP year " + stamp[1]);
  }
  return blocks.length;
}
// (Text values are escaped: "\\," is a comma.)
const unescape = (v) => v?.replace(/\\([,;\\])/g, "$1");
const calName = (ics) => [/\r\nNAME:(.*)\r\n/.exec(ics)?.[1], /\r\nX-WR-CALNAME:(.*)\r\n/.exec(ics)?.[1]].map(unescape);

test("feed.ics: named for what it holds, refreshed hourly, every entry complete", async () => {
  const s = await serve(EVENTS);
  try {
    const all = await s.text("feed.ics");
    assert.deepEqual(calName(all), ["Riverton Community Calendar", "Riverton Community Calendar"]);
    assert.match(all, /\r\nREFRESH-INTERVAL;VALUE=DURATION:PT1H\r\n/);
    assert.match(all, /\r\nX-PUBLISHED-TTL:PT1H\r\n/);
    // The event whose checked_at cannot be read is in the feed, stamped now.
    assert.equal(checkFeed(all), 7);
    assert.match(all, /UID:bad-stamp@/);
    const name = async (q) => calName(await s.text("feed.ics?" + q))[0];
    assert.equal(await name("category=sports"), "Riverton Community Calendar: School sports");
    assert.equal(await name("category=government,sports"), "Riverton Community Calendar: School sports and Civic meetings");
    assert.equal(await name("not_category=government&schooldates=0"), "Riverton Community Calendar: without Civic meetings");
    assert.equal(await name("source=library&free=1"), "Riverton Community Calendar: Riverton Public Library, Free");
    assert.equal(await name("not_source=town"), "Riverton Community Calendar: without Town of Riverton");
    assert.equal(await name("source=library,parks,town,athletics"), "Riverton Community Calendar: 4 organizations");
    assert.equal(await name("kids=1&age=7&nearby=1"), "Riverton Community Calendar: Kids, Age 7, with nearby towns");
    assert.equal(await name("kind=registration"), "Riverton Community Calendar: Registration reminders");
    assert.equal(await name("newcomer=1&schooldates=0"), "Riverton Community Calendar: Newcomer friendly");
    // The page's own default feed (school-day notices hidden) is the
    // whole calendar by name.
    assert.equal(await name("schooldates=0"), "Riverton Community Calendar");
    checkFeed(await s.text("feed.ics?category=sports"));
    // One event's file keeps the site's name and asks for no refresh.
    const one = await s.text("event.ics?id=game");
    assert.deepEqual(calName(one), ["Riverton Community Calendar", "Riverton Community Calendar"]);
    assert.equal(/REFRESH-INTERVAL/.test(one), false);
    assert.equal(checkFeed(one), 1);
  } finally {
    s.close();
  }
});

test("feed.ics: awkward names and dates are escaped, folded and stamped right", async () => {
  // Labels and names with commas, semicolons, backslashes, line breaks, a
  // bare CR, a long run, other scripts and an emoji.
  const site = loadSite(
    {
      ...SITE,
      categories: [
        { key: "events", label: "Community, fun; and \\ more" },
        { key: "schools", label: "Line one\nLine two" },
        { key: "sports", label: "S".repeat(60) },
        { key: "government", label: "Réunions civiques – 市议会 🎉" },
        { key: "cr", label: "Bare\rCR" },
      ],
    },
    quiet,
  );
  const L = lib.create(site);
  const odd = [
    ["a", "Lib, Friends; of \\ the\nLibrary", "events", { updated_at: "not a date" }],
    ["b", "Á".repeat(120), "schools", { updated_at: "+275760-09-13T00:00:00Z" }],
    ["c", "Org\rX", "cr", { updated_at: "9999-12-31T23:59:59Z" }],
    ["d", "Riverton 🎉 Club", "government", { updated_at: "0001-01-01T00:00:00Z" }],
    ["e", "Riverton Public Library", "sports", { updated_at: "1969-12-31T23:59:59Z", title: "Story; time, with \\ and\rmore 🎉".repeat(4) }],
  ].map(([key, source, category, over]) =>
    L.normalize(ev(key, category, key, source, { description: "One,\r\ntwo;\rthree\\four", location: "Hall; room 1, upstairs", ...over })),
  );
  const names = new Map(odd.map((e) => [e.source_key, e.source]));
  for (const q of ["category=events,schools,sports", "category=government", "category=cr", "not_category=sports", "source=a", "source=b,c", "source=c", "category=government&source=d&free=1&kids=1&age=7&nearby=1", ""]) {
    const ics = L.ics(odd, "https://calendar.example.org", "event", { feed: true, name: L.feedName(new URLSearchParams(q), names) });
    assert.equal(checkFeed(ics), 5, q);
  }
  // A long name is cut between characters, not inside one.
  const long = L.feedName(new URLSearchParams("source=a,b,c"), new Map(["a", "b", "c"].map((k) => [k, "🎉".repeat(60)])));
  assert.equal([...long].length, 160);
  assert.equal(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(long), false);
  // The stamps: unreadable, missing or out of 1970 to 2100 is now.
  const year = new Date().getUTCFullYear();
  const stamps = [...L.ics(odd, "https://calendar.example.org", "event", { feed: true }).matchAll(/\r\nDTSTAMP:(\d{4})/g)].map((m) => +m[1]);
  assert.deepEqual(stamps, [year, year, year, year, year]);
});

test("school sports end to end: the collector's games, the API, the chip and the feed", async (t) => {
  const { spawnSync } = require("node:child_process");
  const repo = path.join(__dirname, "..");
  // The digitalsports collector run against its test's stand-in athletics
  // site (collectors/tests/test_digitalsports.py), as the collector runs it.
  const script = [
    "import json, sys",
    "sys.path.insert(0, 'collectors'); sys.path.insert(0, 'collectors/tests')",
    "from unittest import mock",
    "import test_digitalsports as T",
    "from adapters import school_sports",
    "import registry, collect",
    "registry.load_adapters()",
    "with mock.patch.object(school_sports, 'DIGITALSPORTS_PAUSE', 0), mock.patch.object(registry, 'datetime', T.FixedClock), mock.patch.object(collect, 'datetime', T.FixedClock):",
    "    r = collect.run_source('riverton_sports', T.source(months=1, team_name='Riverton Rams'), T.SETTINGS, fetch=T.FakeSite())",
    "print(json.dumps(r['events']))",
  ].join("\n");
  const run = spawnSync("python3", ["-c", script], { cwd: repo, encoding: "utf8", timeout: 60000, maxBuffer: 8e6 });
  if (run.error || run.status !== 0) {
    t.skip("python3 could not run the collector: " + String(run.error || run.stderr).slice(0, 200));
    return;
  }
  const games = JSON.parse(run.stdout);
  assert.ok(games.length > 5);
  assert.deepEqual([...new Set(games.map((g) => g.category))], ["sports"]);
  const s = await serve([...games, ...EVENTS.slice(0, 2)]);
  try {
    const all = await s.json("events?nearby=1&from=2000-01-01");
    const sports = all.events.filter((e) => e.category === "sports");
    assert.equal(sports.length, games.length);
    // On the page: the chips count them under "School sports".
    const site = await s.json("site");
    const sel = F.blank();
    const c = F.counts(all.events, F.tests(sel));
    const chip = F.categoryChips(sel, site.categories, c.category).find((x) => x.key === "sports");
    assert.equal(chip.label, "School sports");
    assert.equal(chip.on, true);
    assert.equal(chip.count, all.events.filter((e) => e.category === "sports" && e.locality !== "nearby").length);
    // The chip alone: its feed, named for it.
    const only = F.toggleCategory(F.noCategories(F.blank()), "sports");
    const feed = F.feed(only, { categories: site.categories.map((x) => x.key), sources: all.sources.map((x) => x.key) }).toString();
    assert.equal(feed, "category=sports");
    const ics = await s.text("feed.ics?" + feed + "&nearby=1");
    assert.equal(calName(ics)[0], "Riverton Community Calendar: School sports, with nearby towns");
    assert.equal(checkFeed(ics), sports.length);
  } finally {
    s.close();
  }
});
