"use strict";
// Dates, validation, filtering and calendar-file output.
// Pure helpers are exported directly; create(site) adds the functions that
// depend on the site's time zone, name and locality rules.
const crypto = require("node:crypto");
// Shared with the page: what counts as free, and the plain-question search.
const { isFree } = require("../../web/calendar/search.js");
const facts = require("./facts");
const tags = require("./tags");
// Longest description kept, for collected events and member submissions.
const DESCRIPTION_LIMIT = 2000;
// Fields the collector may fill from a source's `defaults`; it lists them in
// `from_defaults`, which is kept with the event but never published.
const DEFAULTABLE = [
  "audience",
  "ages",
  "age_min",
  "age_max",
  "cost",
  "tags",
  "setting",
  "organizer",
  "registration",
  "accessibility",
  "parking",
];
const fromDefaults = (v) =>
  Array.isArray(v)
    ? [...new Set(v.filter((f) => DEFAULTABLE.includes(f)))]
    : undefined;
const text = (v, n = 4000) =>
  String(v ?? "")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
    .trim()
    .slice(0, n);
// Cut long text between words, marked with "…".
function clip(v, n = DESCRIPTION_LIMIT) {
  const s = String(v ?? "");
  if (s.length <= n) return s;
  const cut = s.slice(0, n - 1),
    space = cut.search(/\s\S*$/);
  return (space > n * 0.8 ? cut.slice(0, space) : cut).trimEnd() + "…";
}
const hash = (v) => crypto.createHash("sha256").update(String(v)).digest("hex");
const id = () => crypto.randomBytes(16).toString("hex");
function dateOnly(v) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(v || "") &&
    !isNaN(Date.parse(v)) &&
    new Date(v).toISOString().slice(0, 10) === v
  );
}
function addDays(d, n) {
  const t = new Date(d + "T12:00:00Z");
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
function clock(v) {
  if (!v) return "";
  const m = String(v)
    .trim()
    .match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i);
  if (!m) return "";
  let h = +m[1],
    mm = +m[2];
  if (mm > 59 || (m[3] ? h < 1 || h > 12 : h > 23)) return "";
  if (m[3]) h = (h % 12) + (/pm/i.test(m[3]) ? 12 : 0);
  return String(h).padStart(2, "0") + ":" + String(mm).padStart(2, "0");
}
function safeURL(v) {
  try {
    const u = new URL(v);
    return ["https:", "http:"].includes(u.protocol) &&
      !u.username &&
      !u.password
      ? u.href
      : "";
  } catch {
    return "";
  }
}
// The address of an online event: https only, as published.
function httpsURL(v) {
  const s = String(v || "").trim();
  if (!s || s.length > 2000 || /[\s\x00-\x1f\x7f<>"'`]/.test(s)) return "";
  try {
    const u = new URL(s);
    return u.protocol === "https:" && !u.username && !u.password ? s : "";
  } catch {
    return "";
  }
}
// A person's corrections: fields (and "tags:<topic>") the description must
// not fill again (facts.js).
function notInferred(v) {
  if (!Array.isArray(v)) return [];
  return [
    ...new Set(
      v
        .map((x) => String(x || "").trim().toLowerCase())
        .filter((x) => facts.INFERABLE.includes(x) || /^tags:[\p{L}\p{N}][\p{L}\p{N} &'’-]{0,39}$/u.test(x)),
    ),
  ].slice(0, 50);
}
// The shipped categories, when a site names none (site.js has their
// labels and colours).
const DEFAULT_CATEGORIES = ["events", "schools", "sports", "government"];
// An organization's key. "none" (any case) is the address's word for no
// organizations (source=none, as category=none: docs/api.md), so a source
// keyed that way is listed as "none_".
function sourceKey(k) {
  const key = text(k, 80);
  return key.toLowerCase() === "none" ? key + "_" : key;
}
// A list filter (category, not_category, source, not_source): comma
// separated or given more than once (a plain object's value may also be an
// array, for the server's own callers); the set of its keys, or null when
// none. Read as the page reads it: at most 100 keys of 80 characters.
function listParam(q, k, lower) {
  const raw =
    q instanceof URLSearchParams
      ? q.getAll(k)
      : q[k] == null || q[k] === ""
        ? []
        : [].concat(q[k]);
  const set = new Set();
  for (const v of raw)
    for (const x of String(v).split(",")) {
      if (set.size >= 100) return set;
      const key = (lower ? x.toLowerCase() : x).trim().slice(0, 80);
      if (key) set.add(key);
    }
  return set.size ? set : null;
}
// The test a query asks for (GET events, feed.ics, GET search), its
// parameters read once for all the events it is matched against.
function matcher(q = {}) {
  const get = (k) => (q instanceof URLSearchParams ? q.get(k) : q[k]);
  const noSchools = get("schooldates") === "0";
  const from = get("from"),
    to = get("to"),
    term = String(get("q") || "").toLowerCase();
  const nearby = get("nearby") === "1" || get("nearby") === true;
  // Categories and organizations: the only list first (category=,
  // source=), then the exclusions taken out (not_category=, not_source=),
  // as the page reads them.
  const only = listParam(q, "category", true),
    not = listParam(q, "not_category", true);
  const by = listParam(q, "source"),
    notBy = listParam(q, "not_source");
  const free = get("free"),
    indoors = get("indoors"),
    dropin = get("dropin"),
    kids = get("kids"),
    adults = get("adults"),
    seniors = get("seniors");
  const said = get("age"),
    hasAge = said !== null && said !== undefined && said !== "",
    age = +said;
  const newcomer = get("newcomer"),
    topic = get("topic") ? String(get("topic")).toLowerCase() : "";
  return (e) => {
    if (noSchools && e.category === "schools") return false;
    if ((from && (e.end_date || e.date) < from) || (to && e.date > to)) return false;
    if (!nearby && e.locality === "nearby") return false;
    if ((only && !only.has(e.category)) || (not && not.has(e.category)))
      return false;
    if ((by && !by.has(e.source_key)) || (notBy && notBy.has(e.source_key)))
      return false;
    if (
      term &&
      !`${e.title} ${e.description} ${e.location} ${e.source} ${(e.tags || []).join(" ")}`
        .toLowerCase()
        .includes(term)
    )
      return false;
    if (free && !isFree(e.cost)) return false;
    if (indoors && e.setting !== "indoors") return false;
    if (dropin && e.registration !== "drop-in") return false;
    const ages = (e.ages || []).join(" ").toLowerCase();
    if (
      kids &&
      !/kids|children|family|everyone|all ages|tween|grades/.test(ages) &&
      !(e.age_min !== null && e.age_min !== undefined && e.age_min < 13)
    )
      return false;
    if (
      adults &&
      !/adult|senior|everyone|all ages/.test(ages) &&
      !(
        (e.age_max !== null && e.age_max !== undefined && e.age_max >= 18) ||
        (e.age_min != null && e.age_min >= 18)
      )
    )
      return false;
    if (
      seniors &&
      !/senior|older adult|55\+|60\+|62\+|65\+|retiree/.test(ages) &&
      !(Array.isArray(e.audience_tags) && e.audience_tags.includes("seniors")) &&
      !(e.age_min != null && e.age_min >= 55)
    )
      return false;
    if (hasAge) {
      if (
        e.age_min == null &&
        e.age_max == null &&
        !/everyone|all ages/.test(ages)
      )
        return false;
      if (
        (e.age_min != null && age < e.age_min) ||
        (e.age_max != null && age > e.age_max)
      )
        return false;
    }
    if (newcomer && !e.welcoming) return false;
    if (
      topic &&
      !`${e.title} ${e.description} ${e.agenda || ""}`
        .toLowerCase()
        .includes(topic)
    )
      return false;
    return true;
  };
}
// One event against a query (a loop over many: matcher, once).
function matches(e, q = {}) {
  return matcher(q)(e);
}
function escICS(v) {
  return text(v, 12000)
    .replace(/\\/g, "\\\\")
    .replace(/\r\n?|\n/g, "\\n")
    .replace(/\x7f/g, "")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}
function fold(line) {
  let result = "",
    chunk = "";
  for (const c of line) {
    if (Buffer.byteLength(chunk + c) > 73) {
      result += chunk + "\r\n ";
      chunk = "";
    }
    chunk += c;
  }
  return result + chunk;
}
function stamp(d) {
  return new Date(d)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z/, "Z");
}
// stamp() of a date that may be missing, unreadable or outside the years
// 1970 to 2100: now instead.
function safeStamp(d) {
  const when = d ? new Date(d) : new Date(),
    year = when.getUTCFullYear();
  return stamp(Number.isNaN(when.getTime()) || year < 1970 || year > 2100 ? new Date() : when);
}

function create(site) {
  const TZ = site.timezone;
  // The site's tag vocabulary, compiled once (web/calendar/tagwords.js).
  const vocabulary = tags.compile(site.tags);
  // What the description adds to an event depends only on these fields
  // (and the vocabulary, fixed for this site), so it is worked out once per
  // distinct content: a series that repeats one text, and every rebuild
  // after a refresh or a save, reuse it. Only the changed fields are kept.
  const FILL_FIELDS = [
    "title", "description", "location", "cost", "ages", "audience", "age_min", "age_max",
    "registration", "setting", "online_url", "tags", "from_defaults", "not_inferred", "category",
    "source_key", "source", "organizer",
    // The stored list of filled fields says which were guessed.
    "from_description",
  ];
  const fillCache = new Map();
  function fill(e) {
    if (!e || typeof e !== "object") return e;
    // The date counts only when a link's sentence names a date (another
    // day's link is not this event's way in): most texts share one fill.
    const key = JSON.stringify(FILL_FIELDS.map((k) => e[k] ?? null)) + (facts.readsDate(e) ? "|" + String(e.date || "") : "");
    let delta = fillCache.get(key);
    if (delta === undefined) {
      const out = facts.fill(e, { vocabulary, kinds: true });
      // A link read from the event's words passes the same check as a
      // stored one (normalize): https only, nothing that could end an
      // attribute.
      if (out !== e && out.online_url !== e.online_url && !httpsURL(out.online_url)) {
        if ("online_url" in e) out.online_url = e.online_url;
        else delete out.online_url;
        if (Array.isArray(out.from_description)) out.from_description = out.from_description.filter((f) => f !== "online_url");
      }
      delta = null;
      if (out !== e) {
        delta = {};
        for (const k of Object.keys(out)) if (out[k] !== e[k]) delta[k] = out[k];
      }
      if (fillCache.size >= 20000) fillCache.clear();
      fillCache.set(key, delta);
    }
    return delta ? { ...e, ...delta } : e;
  }
  // "nearby" stays nearby, the home key (or the alias "local") stays home.
  // Anything else is decided by the optional patterns in the site config.
  function locality(e) {
    const home = site.locality.home_key;
    if (e.locality === "nearby") return "nearby";
    if (e.locality === home || e.locality === "local") return home;
    const where = e.location || "";
    return site.nearbyPattern?.test(where) && !site.homePattern?.test(where)
      ? "nearby"
      : home;
  }
  // Building a formatter is slow and these are used for every event, so
  // each is built once.
  const dayFormat = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const wallFormat = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  function day(now = new Date()) {
    return dayFormat.format(now);
  }
  function instant(date, time = "00:00") {
    if (!dateOnly(date) || !clock(time))
      throw new Error("Enter a valid date and time.");
    const target = Date.parse(date + "T" + clock(time) + ":00Z");
    let ms = target;
    for (let i = 0; i < 4; i++) {
      const parts = Object.fromEntries(
        wallFormat.formatToParts(new Date(ms)).map((x) => [x.type, x.value]),
      );
      const wall = Date.parse(
        `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`,
      );
      if (wall === target) return new Date(ms);
      ms += target - wall;
    }
    throw new Error(
      "That local time does not exist because the clocks change. Choose another time.",
    );
  }
  // A clock time that does not exist on that date (the hour skipped when
  // clocks go forward) is treated as not provided. Only the small hours can
  // be affected, so only those are checked.
  function real(date, time) {
    if (!time || time >= "04:00") return time;
    try {
      instant(date, time);
      return time;
    } catch {
      return "";
    }
  }
  // Links from any source are kept only when they are plain web addresses.
  // A link that starts with "/" (a page on the site's own news site, as a
  // meetings feed gives it) is completed with relative_url_base, as the
  // event's own address is.
  const LINKS = ["registration_url", "watch_url", "reporting_url", "agenda_url", "packet_url", "minutes_url"];
  const onSite = (v) =>
    String(v || "").startsWith("/") && site.relative_url_base
      ? site.relative_url_base + v
      : v;
  function links(e) {
    const out = {};
    for (const k of LINKS) if (k in e) out[k] = safeURL(onSite(e[k]));
    return out;
  }
  // Registration dates are "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM". Anything else
  // is dropped rather than shown or turned into a reminder.
  function registrationDates(e) {
    const out = {};
    for (const k of ["registration_opens", "registration_deadline"])
      if (k in e) {
        const v = String(e[k] || "");
        const ok =
          /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(v) &&
          dateOnly(v.slice(0, 10)) &&
          (v.length === 10 || clock(v.slice(11)) === v.slice(11));
        out[k] = ok
          ? v.length === 10
            ? v
            : real(v.slice(0, 10), v.slice(11))
              ? v
              : v.slice(0, 10)
          : "";
      }
    return out;
  }
  // The site's categories (site setting `categories`); an event filed
  // under any other is a community event ("events").
  const CATEGORIES = new Set(
    (Array.isArray(site.categories) && site.categories.length
      ? site.categories.map((c) => c.key)
      : DEFAULT_CATEGORIES
    ).concat("events"),
  );
  function normalize(e) {
    const t = dateOnly(e.date) ? real(e.date, clock(e.time)) : clock(e.time),
      et = clock(e.end_time);
    return {
      ...e,
      id: String(
        e.id || hash([e.source, e.url, e.date, e.title].join("|")).slice(0, 20),
      ),
      title: text(e.title, 180),
      // Up to 4,000 characters, as written. Collected text arrives already
      // cut to 2,000 by the collector.
      description: text(e.description),
      date: e.date,
      time: t,
      end_time: et,
      end_date: dateOnly(e.end_date)
        ? e.end_date
        : t && et && et < t
          ? addDays(e.date, 1)
          : e.date,
      location: text(e.location, 350),
      source: text(e.source, 160),
      source_key: sourceKey(e.source_key),
      url: safeURL(
        String(e.url || "").startsWith("/") && site.relative_url_base
          ? site.relative_url_base + e.url
          : e.url,
      ),
      category: CATEGORIES.has(e.category) ? e.category : "events",
      locality: locality(e),
      ages: Array.isArray(e.ages)
        ? e.ages.map((v) => text(v, 70))
        : e.audience
          ? [text(e.audience, 160)]
          : [],
      tags: Array.isArray(e.tags) ? e.tags.map((v) => text(v, 80)) : [],
      status: ["scheduled", "canceled", "postponed"].includes(e.status)
        ? e.status
        : "scheduled",
      registration: e.registration || "unknown",
      ...links(e),
      // A civic meeting's board ("Planning Board"), for search; set only
      // by a meetings source (collectors/adapters/civic_meetings.py).
      ...("meeting_body" in e ? { meeting_body: text(e.meeting_body, 160) } : {}),
      ...("online_url" in e ? { online_url: httpsURL(e.online_url) } : {}),
      ...("not_inferred" in e ? { not_inferred: notInferred(e.not_inferred) } : {}),
      ...registrationDates(e),
      setting: e.setting || "unknown",
      cost: text(e.cost, 250),
      all_day: e.all_day === true,
      time_unknown: !t && !e.all_day,
      timezone: TZ,
      from_defaults: fromDefaults(e.from_defaults),
    };
  }
  function validate(input) {
    const e = normalize(input);
    if (e.all_day) {
      e.time = "";
      e.end_time = "";
    }
    if (e.title.length < 3)
      throw new Error("Give the event a title (at least 3 characters).");
    if (!dateOnly(e.date)) throw new Error("Choose the event date.");
    if (!e.location)
      throw new Error("Add a venue, address, or an online meeting location.");
    if (!e.all_day && !clock(input.time))
      throw new Error("Add a start time or select All day.");
    if (e.time) instant(e.date, e.time);
    if (e.end_date < e.date)
      throw new Error("The end date must follow the start date.");
    if (input.end_time && !clock(input.end_time))
      throw new Error("Enter a valid end time.");
    if (
      e.end_time &&
      instant(e.end_date, e.end_time) <= instant(e.date, e.time || "00:00")
    )
      throw new Error("The end must be after the start.");
    if (
      ![
        "unknown",
        "drop-in",
        "required",
        "opens-soon",
        "waitlist",
        "closed",
      ].includes(e.registration)
    )
      throw new Error("Choose a registration status.");
    if (
      !["unknown", "indoors", "outdoors", "online", "mixed", "hybrid"].includes(
        e.setting,
      )
    )
      throw new Error("Choose an indoor/outdoor setting.");
    const allowed = [
      "title",
      "description",
      "date",
      "time",
      "end_date",
      "end_time",
      "location",
      "url",
      "category",
      "locality",
      "ages",
      "tags",
      "status",
      "registration",
      "setting",
      "cost",
      "all_day",
      "time_unknown",
      "timezone",
    ];
    const out = Object.fromEntries(allowed.map((k) => [k, e[k]]));
    for (const k of [
      "accessibility",
      "parking",
      "rain_plan",
      "welcoming",
      "agenda",
      "attendance",
      "comment_instructions",
      "organizer",
    ])
      out[k] = text(input[k], 1500);
    // (A meeting's board and its documents stay when its organizer edits it.)
    if ("meeting_body" in input) out.meeting_body = text(input.meeting_body, 160);
    for (const k of LINKS)
      if (k in input || ["registration_url", "watch_url", "reporting_url"].includes(k))
        out[k] = safeURL(input[k]);
    // Where an online event is attended (https only), and what a person
    // says the description must not fill (facts.js).
    if (input.online_url && !httpsURL(input.online_url))
      throw new Error("Use an https:// link for the online event.");
    out.online_url = httpsURL(input.online_url);
    if ("not_inferred" in input) out.not_inferred = notInferred(input.not_inferred);
    for (const k of ["registration_opens", "registration_deadline"]) {
      out[k] = "";
      if (input[k]) {
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input[k]))
          throw new Error("Use a date and time for registration reminders.");
        instant(input[k].slice(0, 10), input[k].slice(11));
        out[k] = input[k];
      }
    }
    if (
      out.registration_opens &&
      out.registration_deadline &&
      out.registration_deadline < out.registration_opens
    )
      throw new Error("The registration deadline must follow the opening.");
    for (const k of ["age_min", "age_max"])
      out[k] = input[k] !== "" && input[k] != null ? Number(input[k]) : null;
    if (
      [out.age_min, out.age_max].some(
        (v) => v !== null && (!Number.isInteger(v) || v < 0 || v > 120),
      )
    )
      throw new Error("Use whole ages between 0 and 120.");
    if (
      out.age_min !== null &&
      out.age_max !== null &&
      out.age_max < out.age_min
    )
      throw new Error("Maximum age must be at least the minimum age.");
    return out;
  }
  function span(e, kind) {
    if (kind === "registration") {
      const v = e.registration_deadline || e.registration_opens;
      if (!v) throw new Error("No registration date has been provided.");
      if (v.length === 10)
        // A date with no clock: an all-day reminder on that date.
        return {
          start: v.replace(/-/g, ""),
          end: addDays(v, 1).replace(/-/g, ""),
          date: true,
        };
      const start = instant(v.slice(0, 10), v.slice(11, 16));
      return {
        start: stamp(start),
        end: stamp(+start + 15 * 60000),
        date: false,
      };
    }
    if (!e.time)
      return {
        start: e.date.replace(/-/g, ""),
        end: addDays(e.end_date || e.date, 1).replace(/-/g, ""),
        date: true,
      };
    const start = instant(e.date, e.time),
      end = e.end_time ? instant(e.end_date || e.date, e.end_time) : null;
    return { start: stamp(start), end: end ? stamp(end) : null, date: false };
  }
  // A feed's name says what it holds: the site's name, then the categories,
  // organizations and filters asked for ("Riverton Community Calendar:
  // School sports"). `params`: the feed's query; `names`: source key ->
  // organization name. The whole calendar is just the site's name.
  const QUICK_NAMES = [
    ["free", "Free"],
    ["kids", "Kids"],
    ["adults", "Adults"],
    ["indoors", "Indoors"],
    ["dropin", "No registration"],
    ["newcomer", "Newcomer friendly"],
  ];
  function feedName(params, names = new Map()) {
    const q = params instanceof URLSearchParams ? params : new URLSearchParams(params || {});
    const label = (k) => (site.categories || []).find((c) => c.key === k)?.label || k;
    const list = (keys, said, many) => {
      const words = [...keys].map(said);
      return words.length > 3
        ? words.length + " " + many
        : words.length > 1
          ? words.slice(0, -1).join(", ") + " and " + words.at(-1)
          : words.join("");
    };
    const order = (site.categories || []).map((c) => c.key);
    const byOrder = (set) =>
      [...set].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
    const parts = [];
    if (q.get("kind") === "registration") parts.push("Registration reminders");
    // ("none": no categories, or no organizations.)
    const some = (set) => [...set].filter((k) => k.toLowerCase() !== "none");
    const only = listParam(q, "category", true),
      not = listParam(q, "not_category", true);
    if (only)
      parts.push(some(only).length ? list(byOrder(some(only)), label, "categories") : "no categories");
    else if (not) parts.push("without " + list(byOrder(not), label, "categories"));
    const by = listParam(q, "source"),
      notBy = listParam(q, "not_source");
    const organization = (k) => names.get(k) || k;
    if (by)
      parts.push(some(by).length ? list(some(by).sort(), organization, "organizations") : "no organizations");
    else if (notBy) parts.push("without " + list([...notBy].sort(), organization, "organizations"));
    for (const [k, said] of QUICK_NAMES) if (q.get(k) && q.get(k) !== "0") parts.push(said);
    if (/^\d{1,3}$/.test(q.get("age") || "")) parts.push("Age " + +q.get("age"));
    const words = text(q.get("q") || "", 60);
    if (words) parts.push("“" + words + "”");
    if (q.get("nearby") === "1") parts.push("with nearby towns");
    const name = parts.length ? site.name + ": " + parts.join(", ") : site.name;
    // (Cut between characters, not inside one.)
    const chars = [...name];
    return chars.length > 160 ? chars.slice(0, 159).join("").trimEnd() + "…" : name;
  }
  // `options.name`: the calendar's name (feeds: feedName); `options.feed`:
  // a subscription, which tells calendar apps to look again every hour.
  function ics(events, base, kind = "event", options = {}) {
    const name = options.name || site.name;
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//" + escICS(site.name) + "//Community Calendar//EN",
      "CALSCALE:GREGORIAN",
      "NAME:" + escICS(name),
      "X-WR-CALNAME:" + escICS(name),
      "X-WR-TIMEZONE:" + TZ,
      ...(options.feed
        ? ["REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H"]
        : []),
    ];
    for (const e of events) {
      let s;
      try {
        s = span(e, kind);
      } catch {
        if (events.length === 1)
          throw new Error(
            kind === "registration"
              ? "No registration date has been provided."
              : "This event's time cannot be put in a calendar file.",
          );
        continue; // leave one unusable event out of a feed
      }
      const url = base + (site.page_path || "/calendar") + "?event=" + encodeURIComponent(e.id);
      // Facts read from the description say so; an online event carries
      // its way in (the organizer's own address, never rewritten).
      const inferred = Array.isArray(e.from_description) ? e.from_description : [];
      const online = ["online", "hybrid"].includes(e.setting),
        join = online ? httpsURL(e.online_url) : "";
      lines.push(
        "BEGIN:VEVENT",
        "UID:" +
          escICS(e.id) +
          (kind === "registration" ? "-registration" : "") +
          "@" +
          site.host,
        // Required: when this copy was made (UTC). A date that cannot be
        // read is now, never the end of the whole feed.
        "DTSTAMP:" + safeStamp(e.updated_at || e.checked_at),
        "SEQUENCE:" + Number(e.sequence || 0),
        "DTSTART" + (s.date ? ";VALUE=DATE" : "") + ":" + s.start,
      );
      if (s.end)
        lines.push("DTEND" + (s.date ? ";VALUE=DATE" : "") + ":" + s.end);
      lines.push(
        "SUMMARY:" +
          escICS(
            (kind === "registration"
              ? e.registration_deadline
                ? "Registration deadline: "
                : "Registration opens: "
              : "") + e.title,
          ),
        // A venue stays the location when online was only read from the
        // description; the link is in URL and the description.
        "LOCATION:" +
          escICS(e.setting === "online" && !(inferred.includes("setting") && e.location && !/https?:|www\./i.test(e.location)) ? join || "Online" : e.location),
        "DESCRIPTION:" +
          escICS(
            [
              e.description,
              e.time_unknown
                ? "Start time not provided; check with the organizer."
                : "",
              join
                ? "Join online: " + join + (inferred.includes("online_url") ? " (link found in the event's description)" : "")
                : "",
              e.cost
                ? "Cost: " + e.cost + (inferred.includes("cost") ? " (read from the event's description)" : "")
                : "",
              e.registration_url ? "Registration: " + e.registration_url : "",
              // A meeting's page and documents, by name.
              // (A meeting with no page of its own yet links to the list of
              // meetings.)
              e.url ? (e.meeting_body !== undefined || e.feed_id !== undefined ? (e.page_pending === true ? "Meetings list: " : "Meeting page: ") : "Organizer: ") + e.url : "",
              ...[["agenda_url", "Agenda"], ["packet_url", "Packet"], ["watch_url", "Watch"], ["minutes_url", "Minutes"], ["reporting_url", "Coverage"]].map(([k, name]) => (e[k] ? name + ": " + e[k] : "")),
              url,
            ]
              .filter(Boolean)
              .join("\n\n"),
          ),
        "URL:" + (join || url),
        "STATUS:" +
          (e.status === "canceled"
            ? "CANCELLED"
            : e.status === "postponed"
              ? "TENTATIVE"
              : "CONFIRMED"),
      );
      if (kind === "registration")
        lines.push(
          "BEGIN:VALARM",
          "TRIGGER:-PT1H",
          "ACTION:DISPLAY",
          "DESCRIPTION:Registration reminder",
          "END:VALARM",
        );
      lines.push("END:VEVENT");
    }
    return lines.concat("END:VCALENDAR").map(fold).join("\r\n") + "\r\n";
  }
  function google(e, base, kind = "event") {
    const s = span(e, kind);
    let end = s.end;
    if (!end && !s.date && e.time) {
      // Default to +1 hour when an organizer gave a start time without an end time.
      end = stamp(+instant(e.date, e.time) + 60 * 60000);
    }
    const p = new URLSearchParams({
      action: "TEMPLATE",
      text:
        (e.status === "canceled"
          ? "Canceled: "
          : e.status === "postponed"
            ? "Postponed: "
            : "") +
        (kind === "registration" ? "Registration: " : "") +
        e.title,
      dates: s.start + "/" + (end || s.start),
      ctz: TZ,
      location: e.location,
      details: [
        e.description,
        e.time_unknown ? "Time not provided. Confirm with organizer." : "",
        e.registration_url,
        base + (site.page_path || "/calendar") + "?event=" + e.id,
      ]
        .filter(Boolean)
        .join("\n\n"),
    });
    return "https://calendar.google.com/calendar/render?" + p;
  }
  return {
    ...pure,
    TZ,
    day,
    instant,
    normalize,
    validate,
    ics,
    feedName,
    google,
    span,
    // Fills empty fields from the event's own words, with the site's
    // vocabulary; cached per content.
    fill,
    vocabulary,
  };
}

const pure = {
  text,
  clip,
  hash,
  id,
  dateOnly,
  addDays,
  clock,
  safeURL,
  matches,
  matcher,
  sourceKey,
  isFree,
  DESCRIPTION_LIMIT,
  DEFAULTABLE,
  // Fills cost, ages, registration, setting, the online link or tags from
  // the event's own words when its source left them empty. Not stored; see
  // facts.js.
  fill: facts.fill,
  httpsURL,
  notInferred,
};
module.exports = { ...pure, create };
