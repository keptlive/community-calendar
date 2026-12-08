"use strict";
// Reading each event's own page, for sources marked "enrich" in
// sources.json: which pages to read, how fast one site may be asked, and how
// what a page says is merged with the listing. Pure functions; index.js does
// the reading and keeps the state (docs/descriptions.md).
//
// The pace belongs to the site (the host name) and to its family (the hosts
// one operator runs, familyOf), not to a source: sources that share a family
// share one pace, and the gentlest of their settings applies. It is saved
// with the calendar, so a restart never starts it over.
//   - at most `pages` requests to a host, and to its family, in any 15
//     minutes, and `per_day` in any 24 hours; every redirect hop is a
//     request;
//   - `pause` seconds from the END of one request in a family to the start
//     of the next, whether the first one worked or not;
//   - after a server error (5xx), a timeout or no answer, the host waits
//     10 minutes, then twice as long after each further failure, up to a day
//     (longer when the site asks for it with Retry-After);
//   - a refusal (401, 403, 429) holds the whole host until a person lifts it;
//   - a page is read at most once a day, whatever its listing does.

const MINUTE = 60000;
const DAY = 86400000;
const DEFAULTS = Object.freeze({ pages: 5, pause: 10, per_day: 100, reread_days: 7 });
// [lowest, highest]: a value outside is moved to the nearest end. The same
// limits are in collectors/collect.py (ENRICH_LIMITS), which reports a value
// outside them. The loosest allowed pace is 10 requests to a host in 15
// minutes, ten seconds apart at least, 300 a day: a public library's site
// refused us after about 160 pages read two seconds apart.
const LIMITS = Object.freeze({
  pages: Object.freeze([1, 10]),
  pause: Object.freeze([10, 600]),
  per_day: Object.freeze([10, 300]),
  reread_days: Object.freeze([1, 90]),
});
const WINDOW = 15 * MINUTE; // `pages` counts the requests of any 15 minutes
const RETRY_DAYS = 1; // a page that failed for a passing reason: tried again after a day
const ONCE_A_DAY = DAY; // no page is read twice within this time
const SERIES_PER_DAY = 3; // pages of one series (same source and title) read in 24 hours
// A pass is offered this many times its budget of pages, in order: when a
// host goes on hold or into trouble during the pass, the pages of its
// siblings take its places (the pace still stops the pass at the budget).
const CANDIDATES = 3;
const BACKOFF_FIRST = 10 * MINUTE;
const BACKOFF_CEILING = DAY;
const RETRY_AFTER_CEILING = 7 * DAY;
// fetchPage gives up on a request after 30 seconds: a request whose end was
// never recorded (the server stopped during it) ended by then.
const REQUEST_LIMIT = 30000;
// The first page pass after the server starts waits this long, so a server
// that keeps restarting does not keep asking.
const START_WAIT = 3 * MINUTE;
const REFUSED = Object.freeze([401, 403, 429]);
// A member's link refused: members' links to that site wait a day (401,
// 403), or as long as the site asks (429; an hour when it does not say).
// The sources' pages are read as before.
const LINK_HOLD = DAY;
const LINK_HOLD_SHORT = 60 * MINUTE;
const KEPT_TIMES = 400; // request times kept per host (24 hours of them)

// `enrich` from sources.json: true, or an object such as
// {"pages": 5, "pause": 10, "per_day": 100, "reread_days": 7}. Anything
// else: off.
function readingSettings(value) {
  if (value !== true && !(value && typeof value === "object" && !Array.isArray(value)))
    return null;
  const out = { ...DEFAULTS };
  if (value === true) return out;
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) {
    const v = value[k];
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    out[k] = Math.min(hi, Math.max(lo, k === "pause" ? v : Math.round(v)));
  }
  return out;
}

// Both apply: null (off) when either is off, else the gentlest of the two.
const gentler = (a, b) => (a && b ? gentlest(a, b) : null);
// The gentlest of two settings: the longer pause and re-read wait, the
// smaller budgets.
function gentlest(a, b) {
  if (!a) return b;
  if (!b) return a;
  return {
    pages: Math.min(a.pages, b.pages),
    pause: Math.max(a.pause, b.pause),
    per_day: Math.min(a.per_day, b.per_day),
    reread_days: Math.max(a.reread_days, b.reread_days),
  };
}

// The site a link belongs to: its host name, without "www.".
function hostOf(url) {
  try {
    return new URL(String(url)).hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  } catch {
    return "";
  }
}

// A site family: the hosts one operator runs (b0.library.example and
// b1.library.example, or the tenants of one hosting platform). It is the
// registrable name: the last two labels of the host name, three under a
// country's shared second level (co.uk, com.au), four under the shared
// local names of the US (k12.ny.us). A short built-in list, not the whole
// public suffix list: a name it does not know is grouped more widely,
// which only makes the pace gentler. An IP address is its own family.
const SHARED_SECOND = new Set(
  "ac co com edu gob gouv gov govt go info k12 lib ltd ne net nhs nom or org plc police sch".split(" "),
);
const US_LOCAL = new Set("cc cog dst gen k12 lib mus state tec".split(" "));
function familyOf(host) {
  const h = String(host || "").toLowerCase().replace(/\.$/, "");
  if (!h || h.includes(":") || /^[\d.]+$/.test(h)) return h;
  const labels = h.split(".");
  const tld = labels[labels.length - 1],
    second = labels[labels.length - 2];
  let n = 2;
  if (tld.length === 2 && (SHARED_SECOND.has(second) || (tld === "us" && second?.length === 2))) {
    n = 3;
    if (tld === "us" && US_LOCAL.has(labels[labels.length - 3])) n = 4;
  }
  return labels.slice(-n).join(".");
}

// What the collector says about a source's listing. "held" (refused, or no
// usable answer) or a refusal among its answers: the source's pages wait
// too. `refused` also holds the listing's host for every source.
function listingState(status) {
  if (!status || typeof status !== "object") return { held: false, refused: null };
  const answers = Array.isArray(status.http_statuses) ? status.http_statuses.map(Number) : [];
  const refused = answers.find((s) => REFUSED.includes(s)) || null;
  return { held: status.status === "held" || !!refused, refused };
}

const filled = (v) =>
  v !== undefined &&
  v !== null &&
  v !== "" &&
  v !== "unknown" &&
  !(Array.isArray(v) && !v.length);

// What a page read is compared against: the listing's date, time and
// status (scheduled, canceled, postponed). A title that changes on every
// collection ("3 seats left") does not count.
const statusOf = (e) => (e?.status === "canceled" || e?.status === "postponed" ? e.status : "scheduled");
const listingKey = (e) => JSON.stringify({ date: e.date || "", time: e.time || "", status: statusOf(e) });
// Saved keys from before were [title, date, time] or [date, time], without
// a status: those count as "scheduled".
function listingMoved(saved, e) {
  let k;
  try {
    k = JSON.parse(saved);
  } catch {
    return false;
  }
  let date, time, status;
  if (Array.isArray(k)) {
    if (k.length < 2) return false;
    [date, time] = k.length >= 3 ? [k[1], k[2]] : [k[0], k[1]];
  } else if (k && typeof k === "object") ({ date, time, status } = k);
  else return false;
  return (
    String(date || "") !== String(e.date || "") ||
    String(time || "") !== String(e.time || "") ||
    statusOf({ status }) !== statusOf(e)
  );
}
const plainTitle = (t) =>
  String(t || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

// A saved time: a number of milliseconds, or null when it is missing, not
// a date, or ahead of the clock (an odd clock or a hand edit). Such a value
// makes the page due once; reading it writes a real time.
function savedTime(value, now) {
  if (typeof value !== "string") return null;
  const t = Date.parse(value);
  return Number.isFinite(t) && t <= now + MINUTE ? t : null;
}

// Errors that may pass: the page is tried again after a day.
const PASSING = new Set(["network", "timeout", "unfinished", "deferred", "held"]);
const passing = (error) => PASSING.has(error) || /^http-5/.test(error || "");

// 0: never read; 1: the listing's date or time changed since; 2: due
// again; -1: not due.
function due(e, entry, settings, now) {
  if (!entry || typeof entry !== "object" || entry.attempted_at === undefined) return 0;
  const last = savedTime(entry.attempted_at, now);
  if (last === null) return 2;
  if (now - last < ONCE_A_DAY) return -1;
  if (entry.listing && listingMoved(entry.listing, e)) return 1;
  let wait = settings.reread_days * DAY;
  if (entry.error === "unfinished")
    // The server stopped while reading it, maybe because of it: wait longer
    // each time.
    wait = Math.min(30, 2 ** Math.max(0, (Number(entry.unfinished) || 1) - 1)) * RETRY_DAYS * DAY;
  else if (passing(entry.error)) wait = RETRY_DAYS * DAY;
  return now - last >= wait ? 2 : -1;
}

// ------------------------------------------------------------- pace per host
// A host's saved pace: { times: [request start, ms], last_end, failures,
// retry_at }. Odd values are cleaned: a time ahead of the clock counts as
// now, anything that is not a number is dropped.
function pace(raw, now) {
  const x = raw && typeof raw === "object" ? raw : {};
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.min(v, now) : null);
  const times = (Array.isArray(x.times) ? x.times : [])
    .map(num)
    .filter((t) => t !== null && t > now - DAY)
    .sort((a, b) => a - b)
    .slice(-KEPT_TIMES);
  const retry = typeof x.retry_at === "number" && Number.isFinite(x.retry_at) ? x.retry_at : null;
  return {
    times,
    last_end: num(x.last_end),
    failures: Math.max(0, Math.floor(Number(x.failures) || 0)),
    retry_at: retry === null ? null : Math.min(retry, now + RETRY_AFTER_CEILING),
    ...(typeof x.trouble === "string" ? { trouble: x.trouble } : {}),
  };
}

// When the next request to a host may start (ms).
function nextRequestAt(saved, settings, now) {
  const p = pace(saved, now);
  let at = now;
  const lastStart = p.times.length ? p.times[p.times.length - 1] : null;
  let end = p.last_end;
  if (lastStart !== null && (end === null || end < lastStart)) end = lastStart + REQUEST_LIMIT;
  if (end !== null) at = Math.max(at, end + settings.pause * 1000);
  const recent = p.times.filter((t) => t > now - WINDOW);
  if (recent.length >= settings.pages) at = Math.max(at, recent[recent.length - settings.pages] + WINDOW);
  if (p.times.length >= settings.per_day)
    at = Math.max(at, p.times[p.times.length - settings.per_day] + DAY);
  if (p.retry_at !== null) at = Math.max(at, p.retry_at);
  return at;
}

// A request starts: saved BEFORE it is sent.
function requestStarted(saved, now) {
  const p = pace(saved, now);
  p.times.push(now);
  return p;
}

// A request ended. `trouble` (a 5xx, a timeout, no answer) makes the host
// wait longer each time; any other answer ends the waiting. `retryAfter`
// (ms) is what the site asked for.
function requestEnded(saved, now, { trouble = null, retryAfter = null } = {}) {
  const p = pace(saved, now);
  p.last_end = now;
  if (!trouble) {
    p.failures = 0;
    p.retry_at = null;
    delete p.trouble;
    return p;
  }
  p.failures += 1;
  p.trouble = trouble;
  let wait = Math.min(BACKOFF_CEILING, BACKOFF_FIRST * 2 ** (p.failures - 1));
  if (typeof retryAfter === "number" && Number.isFinite(retryAfter) && retryAfter > 0)
    wait = Math.max(wait, Math.min(retryAfter, RETRY_AFTER_CEILING));
  p.retry_at = now + wait;
  return p;
}

// ------------------------------------------------------------------ the plan
// The page a link points to: the link without its "#fragment" (a browser
// never sends it, so links that differ only there are one page).
function pageURL(url) {
  return String(url || "").split("#")[0];
}
// A link compared with a source's own address: no fragment, no trailing
// slash, the host without "www." and in lower case.
function addressKey(url) {
  try {
    const u = new URL(pageURL(url));
    return `${hostOf(u.href)}${u.pathname.replace(/\/+$/, "")}${u.search}`;
  } catch {
    return "";
  }
}
// Plan: which pages to read now, per site family: { families: [{ family,
// settings, pages: [{ url, host, key, ids }] }], copies: [{ id, from }],
// settings: Map(family -> settings) }, each family's list cut to three times
// its 15-minute budget (the reader checks the pace before each request and
// stops at the budget).
// A family's settings are the gentlest of all the sources with pages in it.
//   listings   the events as collected (state.cache)
//   statuses   the collector's pipeline-sources.json
//   enriched   saved page readings and attempts, by event id
//   holds      { source key: hold } (sources whose pages wait)
//   hostHolds  { host: hold } (hosts nobody's pages are read from: backing
//              off after trouble)
//   familyHolds { family: hold } (site families that refused: no page of
//              any of their sites is read)
//   inSources  Set of the keys in the sources file, or null when unknown
//   configured Map(source key -> its "enrich" in the sources file), or null:
//              the gentler of that and the collector's status applies
//   today, until   the dates read (the site's search window)
// A page is read once for every listing that links to it (the dates of a
// repeating series share one page); a listing whose page another listing
// had read in the last day gets that reading (`copies`) without a request.
// A link shared by listings with different titles is a list or a calendar
// page, not an event's own page, and is not read; nor is the source's own
// address (apart from a fragment or a trailing slash). Pages of events
// never read come first, soonest event first; the sites of one family take
// turns, the site asked longest ago first, so one site's many pages never
// starve another's. A page that was sent on to a site on hold waits as long
// as that hold stands.
function plan({
  listings,
  statuses = {},
  enriched = {},
  holds = {},
  hostHolds = {},
  familyHolds = {},
  inSources = null,
  configured = null,
  today,
  until,
  now = Date.now(),
}) {
  const heldAt = (host) => hostHolds[host] || familyHolds[familyOf(host)];
  const bySource = readSources({ listings, statuses, holds, inSources, configured });
  // The last attempt at each page and at each site, and the readings of
  // the last day.
  const lastAt = new Map(),
    latest = new Map(),
    hostLast = new Map(),
    reading = new Map(),
    seriesReads = new Map();
  const urlOf = new Map((listings || []).filter((e) => e && e.id != null).map((e) => [String(e.id), e]));
  for (const [id, entry] of Object.entries(enriched || {})) {
    if (!entry || typeof entry !== "object") continue;
    const listing = urlOf.get(id);
    const url = pageURL(typeof entry.url === "string" ? entry.url : listing?.url);
    const t = savedTime(entry.attempted_at, now);
    if (!url || t === null) continue;
    if (!(lastAt.get(url) >= t)) {
      lastAt.set(url, t);
      latest.set(url, entry);
    }
    const host = hostOf(url);
    if (host && !(hostLast.get(host) >= t)) hostLast.set(host, t);
    if (now - t < ONCE_A_DAY) {
      if (entry.error !== "unfinished" && (!reading.has(url) || reading.get(url).t < t))
        reading.set(url, { id, t });
      if (listing) {
        const series = listing.source_key + "\n" + plainTitle(listing.title);
        if (!seriesReads.has(series)) seriesReads.set(series, new Set());
        seriesReads.get(series).add(url);
      }
    }
  }
  const byFamily = new Map(),
    copies = [],
    settingsOf = new Map(); // family -> the gentlest settings of the sources with pages in it
  for (const [key, { settings, events }] of [...bySource].sort(([a], [b]) => a.localeCompare(b))) {
    const window = readableEvents(events, statuses[key], today, until);
    for (const e of window) {
      const family = familyOf(hostOf(e.url));
      settingsOf.set(family, gentlest(settingsOf.get(family), settings));
    }
    for (const e of window) {
      const group = due(e, enriched[e.id], settings, now);
      if (group < 0) continue;
      const host = hostOf(e.url),
        url = pageURL(e.url);
      if (heldAt(host)) continue;
      // Its last request was sent on to a site on hold: not while that holds.
      const last = latest.get(url);
      if (last?.error === "held" && typeof last.held_host === "string" && heldAt(last.held_host)) continue;
      // Read in the last day for another listing: that reading, no request.
      const lastTime = lastAt.get(url);
      if (lastTime !== undefined && now - lastTime < ONCE_A_DAY) {
        const r = reading.get(url);
        if (r && r.id !== String(e.id) && group === 0) copies.push({ id: String(e.id), from: r.id });
        continue;
      }
      const family = familyOf(host);
      if (!byFamily.has(family)) byFamily.set(family, { family, waiting: [] });
      byFamily.get(family).waiting.push({ e, key, group, host, url });
    }
  }
  const out = [];
  for (const q of [...byFamily.values()].sort((a, b) => a.family.localeCompare(b.family))) {
    q.settings = settingsOf.get(q.family);
    q.waiting.sort(
      (a, b) =>
        a.group - b.group ||
        (a.e.date + " " + (a.e.time || "")).localeCompare(b.e.date + " " + (b.e.time || "")) ||
        String(a.e.title).localeCompare(String(b.e.title)) ||
        String(a.e.id).localeCompare(String(b.e.id)),
    );
    const idsOf = new Map(),
      lanes = new Map();
    for (const x of q.waiting) {
      if (!idsOf.has(x.url)) idsOf.set(x.url, []);
      idsOf.get(x.url).push(String(x.e.id));
      if (!lanes.has(x.host)) lanes.set(x.host, []);
      lanes.get(x.host).push(x);
    }
    // The family's sites take turns, the one asked longest ago (or never)
    // first; each keeps its own order.
    let left = [...lanes.keys()]
      .sort((a, b) => (hostLast.get(a) ?? -1) - (hostLast.get(b) ?? -1))
      .map((host) => lanes.get(host));
    const turns = [];
    for (let round = 0; left.length; round++) {
      for (const lane of left) turns.push(lane[round]);
      left = left.filter((lane) => lane.length > round + 1);
    }
    const pagesOut = [],
      seen = new Set();
    for (const { e, key, host, url } of turns) {
      if (seen.has(url)) continue;
      // A series with a link per date: a few of its pages a day.
      const series = key + "\n" + plainTitle(e.title);
      const read = seriesReads.get(series) || new Set();
      if (read.size >= SERIES_PER_DAY) continue;
      read.add(url);
      seriesReads.set(series, read);
      seen.add(url);
      pagesOut.push({ url, host, key, ids: idsOf.get(url) });
      if (pagesOut.length >= q.settings.pages * CANDIDATES) break;
    }
    if (pagesOut.length) out.push({ family: q.family, settings: q.settings, pages: pagesOut });
  }
  return { families: out, copies, settings: settingsOf };
}

// The sources whose event pages are read, with their settings and events:
// Map(key -> { settings, events }).
function readSources({ listings, statuses = {}, holds = {}, inSources = null, configured = null }) {
  const bySource = new Map();
  for (const e of listings || []) {
    if (!e || !e.source_key || holds[e.source_key]) continue;
    const status = statuses[e.source_key];
    if (inSources && !inSources.has(e.source_key)) continue;
    if (status?.in_sources === false || listingState(status).held) continue;
    let settings = readingSettings(status?.enrich);
    if (configured && configured.has(e.source_key))
      settings = settings && gentler(settings, readingSettings(configured.get(e.source_key)));
    if (!settings) continue;
    if (!bySource.has(e.source_key)) bySource.set(e.source_key, { settings, events: [] });
    bySource.get(e.source_key).events.push(e);
  }
  return bySource;
}
// A source's events whose own page may be read, from `today` to `until`:
// an https link that is not the source's own address and that no listing
// with another title shares.
function readableEvents(events, status, today, until) {
  const own = new Set([status?.url, status?.feed].filter(Boolean).map(addressKey));
  const titles = new Map();
  for (const e of events) {
    const page = pageURL(e.url);
    if (!titles.has(page)) titles.set(page, new Set());
    titles.get(page).add(plainTitle(e.title));
  }
  return events.filter(
    (e) =>
      /^https:\/\//.test(e.url || "") &&
      titles.get(pageURL(e.url)).size === 1 &&
      !own.has(addressKey(e.url)) &&
      hostOf(e.url) &&
      (e.end_date && e.end_date > e.date ? e.end_date : e.date) >= today &&
      e.date <= until,
  );
}
// Each site family's settings, as `plan` gives them, without planning:
// Map(family -> the gentlest settings of the sources with pages in it).
function familySettings({ listings, statuses = {}, holds = {}, inSources = null, configured = null, today, until }) {
  const out = new Map();
  for (const [key, { settings, events }] of readSources({ listings, statuses, holds, inSources, configured }))
    for (const e of readableEvents(events, statuses[key], today, until)) {
      const family = familyOf(hostOf(e.url));
      out.set(family, gentlest(out.get(family), settings));
    }
  return out;
}

// What a page read keeps: the values it states (an empty list, "" or
// "unknown" states nothing), without the page's excerpt and without its
// address: the event keeps its own link, also when the page was reached
// through a redirect.
function pageData(parsed) {
  const data = {};
  for (const [k, v] of Object.entries(parsed || {}))
    if (k !== "source_excerpt" && k !== "url" && (filled(v) || typeof v === "boolean")) data[k] = v;
  return data;
}

// Facts about one date. A page about another date (the first date of a
// series, say) does not move the listing or retitle it.
const OCCURRENCE = [
  "title",
  "time",
  "end_time",
  "end_date",
  "all_day",
  "status",
  "registration_opens",
  "registration_deadline",
];
const KEPT_ASIDE = new Set(["date", "derived", "summary", "url", "checked_at"]);
// The collector marks a place it filled from the source's
// `location_default` in `from_defaults`; the server's cleaning keeps only
// the fields its facts step uses there, so the page reader keeps this one
// mark itself: a page's own address may then replace that default.
function keepPlaceDefault(listing, raw) {
  if (!listing || !Array.isArray(raw?.from_defaults) || !raw.from_defaults.includes("location") || !filled(listing.location))
    return listing;
  return { ...listing, from_defaults: [...new Set([...(listing.from_defaults || []), "location"])] };
}

// The values a page read adds to a listing: { values, derived }. A fact
// the listing states stays: the page fills only what the listing left empty
// (or filled from the source's defaults). Two exceptions: the description,
// which the page's replaces when it is longer (a description that is only
// the page's summary, without structured data, only fills an empty one);
// and the status, which the page sets only when it says canceled or
// postponed and the listing does not already (a page never undoes a
// cancellation). The title, the time, the place, the cost and every other
// stated fact therefore stay (a time of "00:00", a date-only source's
// placeholder, counts as none). An all-day listing takes no time from a page;
// "all day" from a page counts only with what makes it true: `false` only
// together with the page's own start time, `true` never over a start time.
// `derived` lists fields the page only guessed (a room means indoors, a
// "Register" button means sign-up): they count as source defaults, so the
// event's own words may replace them.
function merge(listing, entry) {
  const data = entry && typeof entry.data === "object" && entry.data ? entry.data : null;
  if (!data) return { values: {}, derived: [] };
  const sameDay = !!data.date && data.date === listing.date;
  // A time of "00:00" is a date-only source's placeholder: no time.
  const stated = (k) =>
    filled(listing[k]) &&
    !(k === "time" && listing.time === "00:00") &&
    !(Array.isArray(listing.from_defaults) && listing.from_defaults.includes(k));
  const values = {};
  for (const [k, v] of Object.entries(data)) {
    if (KEPT_ASIDE.has(k)) continue;
    if (!(filled(v) || typeof v === "boolean")) continue;
    if (OCCURRENCE.includes(k) && !sameDay) continue;
    if (k === "status") {
      // Only a cancellation or postponement the page states counts, and
      // never over the listing's own (saved readings of older versions said
      // "scheduled" when the page said nothing).
      if (statusOf({ status: v }) === "scheduled" || statusOf(listing) !== "scheduled") continue;
    } else if (k === "description") {
      const own = String(listing.description || "");
      if (data.summary ? own.trim() : String(v).length <= own.length) continue;
    } else if (stated(k)) continue;
    values[k] = v;
  }
  if (listing.all_day === true && stated("all_day")) {
    delete values.time;
    delete values.end_time;
  }
  // The page's end belongs to the page's start: not after another one.
  if (stated("time") && data.time !== listing.time) delete values.end_time;
  if (values.all_day === false && !filled(values.time)) delete values.all_day;
  if (values.all_day === true && (filled(listing.time) || filled(values.time))) delete values.all_day;
  const derived = (Array.isArray(data.derived) ? data.derived : []).filter((k) => k in values);
  return { values, derived };
}

module.exports = {
  DEFAULTS,
  LIMITS,
  WINDOW,
  RETRY_DAYS,
  ONCE_A_DAY,
  SERIES_PER_DAY,
  BACKOFF_FIRST,
  BACKOFF_CEILING,
  RETRY_AFTER_CEILING,
  REQUEST_LIMIT,
  START_WAIT,
  REFUSED,
  LINK_HOLD,
  LINK_HOLD_SHORT,
  readingSettings,
  gentlest,
  gentler,
  hostOf,
  familyOf,
  pageURL,
  addressKey,
  listingState,
  filled,
  listingKey,
  listingMoved,
  due,
  pace,
  nextRequestAt,
  requestStarted,
  requestEnded,
  plan,
  familySettings,
  pageData,
  merge,
  keepPlaceDefault,
};
