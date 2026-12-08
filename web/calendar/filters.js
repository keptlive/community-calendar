"use strict";
// What the page shows, as state that travels in its address: the town
// switch, the categories and organizations shown, the quick filters, the
// search, the section, the view (list or month), the month and the day.
// Pure functions, no page needed: loaded by the page (CalendarFilters) and
// by the tests. The rules the page's list is drawn by live here too
// (schoolDates, tests, section, wants), so the list, the chips, the feed
// and the server can be checked against each other. The parameters are
// documented in docs/api.md, "Links to the calendar page".
(function (root) {
  const QUICK = ["free", "kids", "adults", "seniors", "indoors", "dropin"];
  // The category that starts hidden on the page: school-day notices
  // ("Include school-day notices"). See schoolDates for when they show.
  const SCHOOLS = "schools";
  const SECTIONS = ["registration", "schools", "newcomer"];
  // "No categories" and "no organizations" in an address (category=none,
  // source=none): a word no category or organization can have, so one
  // added to the site later does not slip into a shared link or a feed.
  const NONE = "none";
  // The parameters the page owns: it reads them, and writes them when the
  // visitor changes what is shown. It also reads `event` and `plan` (a
  // shared event or plan) and takes them out when that pop-up or view is
  // closed. Every other parameter is the host's, kept byte for byte where
  // it is.
  const OWN = [
    "q", "view", "section", "month", "date", "age", ...QUICK, "nearby",
    "category", "not_category", "schooldates", "source", "not_source",
  ];
  // Where the visitor is (a step of its own in the browser's history); the
  // other parameters are filters, whose changes replace the current step.
  const NAV = ["section", "view", "month", "date"];
  // At most this many keys in a list, of at most this many characters (the
  // server reads lists the same way).
  const MAX_KEYS = 100,
    MAX_KEY = 80;

  function blank() {
    return {
      q: "",
      view: "agenda",
      layout: "list",
      range: "",
      month: "",
      date: "",
      age: "",
      quick: {},
      nearby: false,
      // School-day notices asked for (schooldates=1, "Include school-day
      // notices"); hidden for good is not_category=schools (catNot).
      school: false,
      catOnly: null,
      catNot: new Set(),
      srcOnly: null,
      srcNot: new Set(),
    };
  }
  function copy(s) {
    return {
      ...s,
      quick: { ...s.quick },
      catOnly: s.catOnly ? new Set(s.catOnly) : null,
      catNot: new Set(s.catNot),
      srcOnly: s.srcOnly ? new Set(s.srcOnly) : null,
      srcNot: new Set(s.srcNot),
    };
  }
  const yes = (v) => v === "1" || v === "true" || v === "yes" || v === "on";
  // Years the page and its feeds take: 1970 to 2100.
  const inYears = (y) => +y >= 1970 && +y <= 2100;
  const validMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m) && inYears(m.slice(0, 4));
  const validDate = (d) =>
    /^\d{4}-\d{2}-\d{2}$/.test(d) && inYears(d.slice(0, 4)) &&
    !isNaN(Date.parse(d + "T12:00:00Z")) &&
    new Date(d + "T12:00:00Z").toISOString().slice(0, 10) === d;
  // A list parameter: comma separated, or given more than once. Keys are
  // trimmed; empty ones are dropped. Categories are lower case.
  function list(p, name, lower) {
    const out = [];
    for (const v of p.getAll(name))
      for (const k of String(v).split(",")) {
        if (out.length >= MAX_KEYS) return out;
        const key = (lower ? k.toLowerCase() : k).trim().slice(0, MAX_KEY);
        if (key && !out.includes(key)) out.push(key);
      }
    return out;
  }
  function params(input) {
    if (input instanceof URLSearchParams) return input;
    return new URLSearchParams(String(input || "").replace(/^\?/, ""));
  }
  // The keys the calendar has (`universe`; every key while it is not
  // known yet), spelled as the calendar spells them.
  function known(keys, universe) {
    if (!universe || !universe.length) return keys;
    const out = [];
    for (const k of keys) {
      const key = universe.includes(k)
        ? k
        : universe.find((u) => typeof u === "string" && u.toLowerCase() === k.toLowerCase());
      if (key && !out.includes(key)) out.push(key);
    }
    return out;
  }
  // "Only these" and "all but these" as the server reads them: the only
  // list first, then the exclusions taken out. Keys the calendar does not
  // have are ignored (a host's or a newsletter's own source= tag), so they
  // never empty the list. `none` (NONE) in the only list is none chosen;
  // so is every key hidden (as older links say it).
  function choose(only, not, universe) {
    const none = only.some((k) => k.toLowerCase() === NONE);
    only = known(
      only.filter((k) => k.toLowerCase() !== NONE),
      universe,
    );
    not = known(not, universe);
    if (only.length || none)
      return { only: new Set(only.filter((k) => !not.includes(k))), not: new Set() };
    if (universe && universe.length && universe.every((k) => not.includes(k)))
      return { only: new Set(), not: new Set() };
    return { only: null, not: new Set(not) };
  }

  // The address (location.search) as state. Unknown or bad values are left
  // at their default; old links (q, view=weekend, category=<one>,
  // source=<one>, schooldates=1) mean what they meant. `ctx`: { categories,
  // sources }, the keys the calendar has (leave sources out until known).
  function read(input, ctx = {}) {
    const p = params(input),
      s = blank();
    s.q = String(p.get("q") || "").slice(0, 160);
    const view = String(p.get("view") || "").toLowerCase();
    if (
      view === "weekend" ||
      view === "today" ||
      view === "tonight" ||
      view === "tomorrow"
    )
      s.range = view;
    else if (view === "month" || view === "places") s.layout = view;
    const section = String(p.get("section") || "").toLowerCase();
    if (SECTIONS.includes(section)) s.view = section;
    const month = String(p.get("month") || "");
    if (validMonth(month)) s.month = month;
    // A day wins over a month that disagrees with it.
    const date = String(p.get("date") || "");
    if (validDate(date)) {
      s.date = date;
      s.range = "";
      s.layout = "list";
      s.month = date.slice(0, 7);
    }
    const age = String(p.get("age") || "");
    if (/^\d{1,3}$/.test(age) && +age <= 120) s.age = String(+age);
    for (const k of QUICK) if (yes(p.get(k))) s.quick[k] = true;
    s.nearby = yes(p.get("nearby"));
    // schooldates=0 leaves school-day notices out, as on the server.
    const notCats = list(p, "not_category", true);
    const said = p.get("schooldates");
    if (said === "0") notCats.push(SCHOOLS);
    else if (yes(said)) s.school = true;
    const c = choose(list(p, "category", true), notCats, ctx.categories);
    s.catOnly = c.only;
    s.catNot = c.not;
    const o = choose(list(p, "source"), list(p, "not_source"), ctx.sources);
    s.srcOnly = o.only;
    s.srcNot = o.not;
    return s;
  }

  // Are school-day notices in? The one rule for the list, the chips, the
  // "Include school-day notices" box, the feed and the closest request. A
  // list of categories says; hidden for good (not_category=schools) is no;
  // asked for (schooldates=1) is yes. Otherwise they start hidden, and
  // show with the school-day planning view, with organizations chosen by
  // name (their school-day notices too), or with a question about
  // something (`asking`: words or school closings in the search box), as
  // they always have.
  function schoolDates(s, asking) {
    if (s.catOnly) return s.catOnly.has(SCHOOLS);
    if (s.catNot.has(SCHOOLS)) return false;
    return !!(s.school || s.view === SCHOOLS || s.srcOnly || asking);
  }
  // Is this category shown? `asking` as for schoolDates.
  function categoryShown(s, key, asking) {
    if (key === SCHOOLS) return schoolDates(s, asking);
    return s.catOnly ? s.catOnly.has(key) : !s.catNot.has(key);
  }
  function sourceShown(s, key) {
    return s.srcOnly ? s.srcOnly.has(key) : !s.srcNot.has(key);
  }
  // The page's three tests, apart, so each chip can be counted without its
  // own (counts): category, organization, town. `asking` as for
  // schoolDates; `question`: a question is in the search box, which looks
  // in nearby towns as the site's search.nearby says, so the town test
  // passes everything.
  function tests(s, { asking = false, question = false } = {}) {
    const school = schoolDates(s, asking);
    return {
      cat: (e) =>
        e.category === SCHOOLS ? school : s.catOnly ? s.catOnly.has(e.category) : !s.catNot.has(e.category),
      src: (e) => sourceShown(s, e.source_key),
      town: (e) => question || s.nearby || e.locality !== "nearby",
    };
  }
  // The events of a section (school-day planning, new here), or null. The
  // registration section's "within a week" is the page's (registrationSoon).
  function section(s) {
    if (s.view === SCHOOLS) return (e) => e.category === SCHOOLS;
    if (s.view === "newcomer") return (e) => !!e.welcoming;
    return null;
  }
  // The quick filters and the age (`q`: { free, kids, adults, indoors,
  // dropin, age }), the server's rules (lib.js matches) exactly. `isFree`:
  // the shared rule for "free" (search.js).
  function wants(e, q, isFree) {
    if (q.free && !isFree(e.cost)) return false;
    if (q.indoors && e.setting !== "indoors") return false;
    if (q.dropin && e.registration !== "drop-in") return false;
    const ages = (e.ages || []).join(" ").toLowerCase();
    if (
      q.kids &&
      !/kids|children|family|everyone|all ages|tween|grades/.test(ages) &&
      !(e.age_min != null && e.age_min < 13)
    )
      return false;
    if (
      q.adults &&
      !/adult|senior|everyone|all ages/.test(ages) &&
      !(e.age_max != null && e.age_max >= 18) &&
      !(e.age_min != null && e.age_min >= 18)
    )
      return false;
    if (
      q.seniors &&
      !/senior|older adult|55\+|60\+|62\+|65\+|retiree/.test(ages) &&
      !(Array.isArray(e.audience_tags) && e.audience_tags.includes("seniors")) &&
      !(e.age_min != null && e.age_min >= 55)
    )
      return false;
    if (q.age != null && q.age !== "") {
      if (e.age_min == null && e.age_max == null && !/everyone|all ages/.test(ages)) return false;
      if ((e.age_min != null && +q.age < e.age_min) || (e.age_max != null && +q.age > e.age_max)) return false;
    }
    return true;
  }

  // A chip's tap. The school-day chip is the "Include school-day notices"
  // box: one state, two controls. Turning school-day notices off where they
  // only show by default (schoolDates) hides them for good
  // (not_category=schools); turning them on where they would not show asks
  // for them (schooldates=1). `asking` as for schoolDates.
  function toggleCategory(s, key, asking) {
    const on = categoryShown(s, key, asking);
    if (s.catOnly) {
      if (on) s.catOnly.delete(key);
      else s.catOnly.add(key);
    } else if (key === SCHOOLS) {
      s.catNot.delete(SCHOOLS);
      s.school = false;
      if (schoolDates(s, asking) === on) {
        if (on) s.catNot.add(SCHOOLS);
        else s.school = true;
      }
    } else if (on) s.catNot.add(key);
    else s.catNot.delete(key);
    return s;
  }
  function allCategories(s) {
    s.catOnly = null;
    s.catNot = new Set();
    s.school = true;
    return s;
  }
  function noCategories(s) {
    s.catOnly = new Set();
    s.catNot = new Set();
    s.school = false;
    return s;
  }
  // Back to the default: everything, school-day notices as schoolDates says.
  function defaultCategories(s) {
    s.catOnly = null;
    s.catNot = new Set();
    s.school = false;
    return s;
  }
  function toggleSource(s, key) {
    if (s.srcOnly) {
      if (s.srcOnly.has(key)) s.srcOnly.delete(key);
      else s.srcOnly.add(key);
    } else if (s.srcNot.has(key)) s.srcNot.delete(key);
    else s.srcNot.add(key);
    return s;
  }
  function allSources(s) {
    s.srcOnly = null;
    s.srcNot = new Set();
    return s;
  }
  function noSources(s) {
    s.srcOnly = new Set();
    s.srcNot = new Set();
    return s;
  }
  const sorted = (keys, order) =>
    [...keys].sort((a, b) => {
      const i = order.indexOf(a),
        j = order.indexOf(b);
      return (i < 0 ? 1e6 : i) - (j < 0 ? 1e6 : j) || (a < b ? -1 : a > b ? 1 : 0);
    });
  // The categories as parameters, in the visitor's own form: "only these"
  // stays category=, "all but these" stays not_category=. `ctx`: {
  // categories: the site's keys, in order; asking: as for schoolDates }.
  // `mode`:
  //   "page": the page's address, school-day notices as the visitor set
  //     them (schooldates=1, or not_category=schools for good);
  //   "feed": the server's feed and GET events, whose default includes
  //     school-day notices: schoolDates decides, and schooldates=0 says no;
  //   "ask": a question request, where the server looks in school-day
  //     notices for any question about something: schoolDates decides, and
  //     not_category=schools says no.
  function categoryParams(s, ctx = {}, mode = "page") {
    if (Array.isArray(ctx)) ctx = { categories: ctx };
    if (mode === true) mode = "feed";
    else if (!mode) mode = "page";
    const order = ctx.categories || [];
    const out = [];
    const say = (name, keys) => keys.length && out.push([name, sorted(keys, order).join(",")]);
    if (s.catOnly) {
      if (s.catOnly.size) say("category", [...s.catOnly]);
      else out.push(["category", NONE]);
      return out;
    }
    const hidden = [...s.catNot].filter((k) => k !== SCHOOLS);
    const schoolsKnown = !order.length || order.includes(SCHOOLS);
    if (mode === "page") {
      if (s.catNot.has(SCHOOLS)) hidden.push(SCHOOLS);
      say("not_category", hidden);
      if (s.school && !s.catNot.has(SCHOOLS) && schoolsKnown) out.push(["schooldates", "1"]);
      return out;
    }
    const school = schoolDates(s, !!ctx.asking);
    if (mode === "ask" && !school && schoolsKnown) hidden.push(SCHOOLS);
    say("not_category", hidden);
    if (mode === "feed" && !school && schoolsKnown) out.push(["schooldates", "0"]);
    return out;
  }
  // The organizations, the same way.
  function sourceParams(s) {
    if (s.srcOnly) {
      if (s.srcOnly.size) return [["source", [...s.srcOnly].sort().join(",")]];
      return [["source", NONE]];
    }
    return s.srcNot.size ? [["not_source", [...s.srcNot].sort().join(",")]] : [];
  }
  // The page's own parameters for this state: only what differs from the
  // default, in a fixed order. `ctx`: { categories, sources, month (the
  // current month, the default) }.
  function pairs(s, ctx = {}) {
    const out = [];
    const q = String(s.q || "").trim();
    if (q) out.push(["q", q.slice(0, 160)]);
    if (SECTIONS.includes(s.view)) out.push(["section", s.view]);
    if (s.layout === "month" || s.layout === "places")
      out.push(["view", s.layout]);
    else if (
      s.range === "weekend" ||
      s.range === "today" ||
      s.range === "tonight" ||
      s.range === "tomorrow"
    )
      out.push(["view", s.range]);
    if (s.date) out.push(["date", s.date]);
    else if (s.month && s.month !== ctx.month) out.push(["month", s.month]);
    if (s.age !== "" && s.age != null) out.push(["age", String(s.age)]);
    for (const k of QUICK) if (s.quick[k]) out.push([k, "1"]);
    if (s.nearby) out.push(["nearby", "1"]);
    out.push(...categoryParams(s, ctx, "page"), ...sourceParams(s, ctx));
    return out;
  }
  // Commas and spaces as they read best in an address.
  const enc = (v) =>
    encodeURIComponent(String(v)).replace(/%20/g, "+").replace(/%2C/gi, ",");
  const dec = (v) => {
    try {
      return decodeURIComponent(v.replace(/\+/g, " "));
    } catch {
      return v;
    }
  };
  // `search` (an address's query, with or without its "?") with the
  // parameters named in `names` set as `want` says ([name, value] pairs):
  // each where it first was (its own bytes kept when its value is the
  // same), new ones at the end, the rest of those names taken out. Every
  // other parameter is kept byte for byte, in its place.
  function edit(search, want, names = OWN) {
    const raw = String(search || "").replace(/^\?/, "");
    const wanted = new Map(want);
    const out = [],
      done = new Set();
    for (const part of raw ? raw.split("&") : []) {
      const at = part.indexOf("="),
        name = dec(at < 0 ? part : part.slice(0, at));
      if (!names.includes(name)) {
        out.push(part);
        continue;
      }
      if (done.has(name) || !wanted.has(name)) continue;
      done.add(name);
      const value = wanted.get(name);
      out.push(at >= 0 && dec(part.slice(at + 1)) === value ? part : enc(name) + "=" + enc(value));
    }
    for (const [name, value] of wanted) if (!done.has(name)) out.push(enc(name) + "=" + enc(value));
    return out.join("&");
  }
  // State as the page's address (the query, without "?"). `keep`: the
  // address it replaces, whose other parameters stay as they are (edit).
  function write(s, ctx = {}, keep) {
    const own = pairs(s, ctx);
    return keep == null ? own.map(([k, v]) => enc(k) + "=" + enc(v)).join("&") : edit(keep, own);
  }
  // The calendar feed (feed.ics) of what the page shows, for subscribing:
  // the chips, the town switch, the quick filters and the age, and the
  // section (school-day planning: school-day notices only; new here:
  // newcomer=1; registration: the registration reminders), without the
  // question and the dates. `ctx` as for categoryParams, but the question
  // is not part of a feed: `asking` is ignored, so a question typed in the
  // box never changes what a subscription holds.
  function feed(s, ctx = {}) {
    const p = new URLSearchParams();
    if (s.view === "registration") p.set("kind", "registration");
    if (s.view === "newcomer") p.set("newcomer", "1");
    for (const k of QUICK) if (s.quick[k]) p.set(k, "1");
    if (s.age !== "" && s.age != null) p.set("age", String(s.age));
    if (s.nearby) p.set("nearby", "1");
    const cats =
      s.view === SCHOOLS
        ? schoolDates(s, false)
          ? [["category", SCHOOLS]]
          : [["category", SCHOOLS], ["schooldates", "0"]]
        : categoryParams(s, { ...ctx, asking: false }, "feed");
    for (const [k, v] of [...cats, ...sourceParams(s, ctx)]) p.set(k, v);
    return p;
  }
  // The categories and organizations for a question about something (the
  // page's closest request, GET search), as [name, value] pairs.
  function ask(s, ctx = {}) {
    return [...categoryParams(s, { ...ctx, asking: true }, "ask"), ...sourceParams(s, ctx)];
  }
  // The same address? The same place (moved: a step of its own)?
  const same = (a, b, ctx = {}) => write(a, ctx) === write(b, ctx);
  const navOf = (s, ctx) =>
    pairs(s, ctx)
      .filter(([k]) => NAV.includes(k))
      .map(([k, v]) => k + "=" + v)
      .join("&");
  const moved = (a, b, ctx = {}) => navOf(a, ctx) !== navOf(b, ctx);
  // The two trivial forms, folded: every category listed is no list, and
  // every organization listed is no list. Nothing shown changes (school-day
  // notices that showed because organizations were chosen by name stay,
  // asked for). `ctx` as for write().
  function settle(s, ctx = {}) {
    const cats = ctx.categories || [],
      srcs = ctx.sources || [];
    if (s.catOnly && cats.length && cats.every((k) => s.catOnly.has(k))) {
      s.catOnly = null;
      s.catNot = new Set();
      s.school = true;
    }
    if (s.srcOnly && srcs.length && srcs.every((k) => s.srcOnly.has(k))) {
      const before = schoolDates(s, false);
      s.srcOnly = null;
      s.srcNot = new Set();
      if (before && !schoolDates(s, false)) s.school = true;
    }
    return s;
  }

  // Counts for the chips and the town switch, in one pass over `pool` (the
  // events of the view and dates shown, every other filter applied). `ok`
  // gives three tests (tests()): cat(e), src(e), town(e). Each count leaves
  // its own test out, so a chip's number is what tapping it would show.
  // `shown`: the events that pass all three; `nearby`: those only the town
  // switch hides.
  function counts(pool, ok) {
    const category = new Map(),
      source = new Map(),
      town = { home: 0, nearby: 0 },
      shown = [],
      nearby = [];
    for (const e of pool) {
      const c = ok.cat(e),
        s = ok.src(e),
        t = ok.town(e);
      if (s && t) category.set(e.category, (category.get(e.category) || 0) + 1);
      if (c && t) source.set(e.source_key, (source.get(e.source_key) || 0) + 1);
      if (c && s) {
        if (e.locality === "nearby") town.nearby++;
        else town.home++;
        if (t) shown.push(e);
        else nearby.push(e);
      }
    }
    return { category, source, town, shown, nearby };
  }
  // One chip per category with events (or one the visitor named), in the
  // site's order. `categories`: [{ key, label }]; `asking` as for
  // schoolDates.
  function categoryChips(s, categories, count, asking) {
    return categories
      .map((c, index) => ({
        key: c.key,
        label: c.label,
        count: count.get(c.key) || 0,
        on: categoryShown(s, c.key, asking),
        index,
      }))
      .filter((c) => c.count || (s.catOnly ? s.catOnly.has(c.key) : s.catNot.has(c.key)));
  }
  // One chip per organization, biggest first. `names`: key -> name.
  function sourceChips(s, names, count) {
    const keys = new Set([...count.keys(), ...(s.srcOnly || []), ...s.srcNot]);
    return [...keys]
      .filter((k) => names.has(k) || count.get(k))
      .map((key) => ({ key, label: names.get(key) || key, count: count.get(key) || 0, on: sourceShown(s, key) }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }
  // The nearby towns named in the site's settings that the hidden events are
  // in, most events first. Matched on the event's place and organization,
  // whole words, any case. A name the settings give in lower case only (as
  // read from the site's nearby_match pattern) is written as the events
  // write it.
  function townsOf(events, towns) {
    const found = new Map(),
      spelled = new Map();
    const tests = [...new Set((towns || []).filter((t) => typeof t === "string" && t.trim()).map((t) => t.trim()))].map(
      (t) => [t, new RegExp("(^|[^\\p{L}\\p{N}])(" + t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")($|[^\\p{L}\\p{N}])", "iu")],
    );
    for (const e of events) {
      const where = String(e.location || "") + " " + String(e.source || "");
      for (const [name, re] of tests) {
        const m = re.exec(where);
        if (!m) continue;
        found.set(name, (found.get(name) || 0) + 1);
        if (!spelled.has(name) && !/\p{Lu}/u.test(name) && /\p{Lu}/u.test(m[2])) spelled.set(name, m[2]);
        break;
      }
    }
    return [...found].sort((a, b) => b[1] - a[1]).map(([name]) => spelled.get(name) || name);
  }
  // "Lakeside", "Lakeside and Maple Hollow", "Lakeside, Maple Hollow and
  // Pine Hollow", "Lakeside, Maple Hollow and 2 other towns".
  function townList(names) {
    if (!names.length) return "nearby towns";
    if (names.length === 1) return names[0];
    if (names.length <= 3) return names.slice(0, -1).join(", ") + " and " + names.at(-1);
    return names.slice(0, 2).join(", ") + " and " + (names.length - 2) + " other towns";
  }

  const api = {
    QUICK,
    SCHOOLS,
    NONE,
    SECTIONS,
    OWN,
    NAV,
    blank,
    copy,
    read,
    write,
    edit,
    feed,
    ask,
    same,
    moved,
    settle,
    schoolDates,
    categoryShown,
    sourceShown,
    tests,
    section,
    wants,
    toggleCategory,
    allCategories,
    noCategories,
    defaultCategories,
    toggleSource,
    allSources,
    noSources,
    categoryParams,
    sourceParams,
    counts,
    categoryChips,
    sourceChips,
    townsOf,
    townList,
  };
  root.CalendarFilters = api;
  if (typeof module === "object" && module && module.exports) module.exports = api;
})(typeof globalThis === "object" ? globalThis : this);
