"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  zlib = require("node:zlib");
const { spawn } = require("node:child_process");
const lib = require("./lib"),
  sources = require("./sources"),
  pages = require("./pages");
const { loadSite, publicSite } = require("./site");
const { createMeaning } = require("./meaning");
const healing = require("./healing");
const extract = require("./local-extract");
const search = require("../../web/calendar/search.js");
const API = "/public/calendar/";

// createCalendar(options) returns the calendar for one site.
//
//   site          site config: an object, a path to a JSON file, or nothing
//                 (config/site.json when present, otherwise defaults)
//   base          public origin; overrides site.base_url
//   dir           private data directory (default: CALENDAR_DATA_DIR or ./data)
//   getAccount    (token) => account object or null      } supplied by the
//   isAdmin       (token) => boolean                     } host application,
//   notify        async (message) => delivered?          } see
//   clientIp      (req) => string                        } docs/host-integration.md
//   collectorScript, python   run the collector on a timer (optional): it
//                 is started when a source is due (pipeline-run.json), never
//                 just because this process started
//   collectEveryHours   the collector's normal interval per source
//                 (default CALENDAR_COLLECT_EVERY_HOURS or 6)
//   collectorLimitMs    a collector run is stopped after this (default 70
//                 minutes; tests shorten it)
//   sourcesFile   sources list handed to the collector (optional)
//   feed          URL of a ready-made events JSON instead of the local file
//   development   relaxes the same-origin check for local previews
//   fetchPage, sleep   how event pages are read and how the reader waits
//                 between them (tests replace them; see pages.js)
//   startWait     ms the first page pass after a start waits (default
//                 pages.START_WAIT; tests set 0)
//   monotonic     () => ms on a clock that only moves forward (default
//                 performance.now); tests and simulations that move Date
//                 must move this too
//   alarm         (ms) => a promise that resolves after ms: the deadline of
//                 a member's link (default `sleep`)
//   meaning       closest in meaning's timings and log, for tests (see
//                 createMeaning in meaning.js); the switch is the site's
//                 `meaning` setting
function createCalendar(options = {}) {
  const site = loadSite(options.site, { base_url: options.base });
  const L = lib.create(site),
    S = sources.create(site);
  const dir =
    options.dir ||
    process.env.CALENDAR_DATA_DIR ||
    path.resolve(__dirname, "../../data");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, "calendar.json");
  let state = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, "utf8"))
    : {
        events: {},
        overrides: {},
        prefs: {},
        plans: {},
        changes: [],
        corrections: [],
        organizations: {},
        deliveries: {},
        cache: [],
        enriched: {},
        fetched_at: null,
      };
  const base = site.base_url;
  const pagePath = site.page_path || "/calendar";
  // The collector's normal interval per source (collectors/healing.py).
  const collectEveryHours = healing.everyHours(
    options.collectEveryHours || process.env.CALENDAR_COLLECT_EVERY_HOURS || healing.EVERY_HOURS,
  );
  const limits = new Map();
  let refreshing = null,
    reading = null,
    timer = null,
    collecting = null;
  state.versions = state.versions || {};
  state.inbox = state.inbox || {};
  state.organizer_claims = state.organizer_claims || [];
  state.source_holds = state.source_holds || {};
  state.enriched = state.enriched || {};
  // Page summaries found on the pages of several different events of one
  // source: the site's general text, never used as a description.
  state.generic_summaries = state.generic_summaries || {};
  // The merged, sorted list of events is asked for on every request, so it
  // is built once and kept until something it depends on changes.
  let view = null,
    unsaved = false;
  // Closest in meaning (docs/meaning.md): null unless the site names an
  // embedder. options.meaning: the module's knobs, for tests.
  const meaning = site.meaning
    ? createMeaning({ ...options.meaning, settings: site.meaning, dir, events: () => all(), today: () => L.day(), search })
    : null;
  function invalidate() {
    view = null;
    meaning?.changed();
  }
  // eventsChanged = false for writes that cannot alter an event (deliveries,
  // preferences, plans), so the view survives them.
  // The state is written whole to a temporary file that then replaces
  // calendar.json in one rename, so a crash in the middle of a write leaves
  // the last complete state (the event-page reader relies on this: it saves
  // before every request it sends). Only calendar.json is ever read back; a
  // half-written calendar.json.tmp is overwritten by the next save.
  function save(eventsChanged = true) {
    if (eventsChanged) invalidate();
    keepReaderState(); // the page reader's state, when another process reads pages
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(tmp, file);
    readerWrote();
  }
  // Written by the collector: one entry per configured source. Cached by
  // file stat (nanosecond mtime + size + inode) so GET /events and feed.ics
  // do not synchronously re-read and re-parse the file on every request.
  const statusesFile = path.join(dir, "pipeline-sources.json");
  let cachedStatuses = { mark: null, value: {} };
  function sourceStatusesInfo() {
    try {
      const st = fs.statSync(statusesFile, { bigint: true });
      const mark = `${st.ino}:${st.size}:${st.mtimeNs}`;
      if (cachedStatuses.mark === mark) return cachedStatuses;
      const value = JSON.parse(fs.readFileSync(statusesFile, "utf8"));
      cachedStatuses = { mark, value };
      return cachedStatuses;
    } catch {
      cachedStatuses = { mark: "", value: {} };
      return cachedStatuses;
    }
  }
  function sourceStatuses() {
    return sourceStatusesInfo().value;
  }
  function rate(key, max, ms = 3600000) {
    const now = Date.now(),
      a = (limits.get(key) || []).filter((x) => x > now - ms);
    if (a.length >= max)
      throw Object.assign(new Error("Please wait before trying again."), {
        status: 429,
      });
    a.push(now);
    limits.set(key, a);
    if (limits.size > 10000)
      for (const [k, v] of limits) if (v.at(-1) < now - ms) limits.delete(k);
  }
  function json(res, status, value) {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(JSON.stringify(value));
  }
  // Cache a serialized, pre-gzipped, ETag-bearing public response on the
  // current view so identical reads reuse bytes and repeat visitors get 304.
  function sendCached(req, res, key, build, contentType, cacheControl, extraHeaders = {}) {
    const cache = current().responses;
    let entry = cache.get(key);
    if (!entry) {
      const raw = build();
      const body = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), "utf8");
      entry = {
        body,
        gzip: body.length > 1024 ? zlib.gzipSync(body) : null,
        etag:
          '"' +
          crypto.createHash("sha256").update(body).digest("base64url").slice(0, 22) +
          '"',
      };
      if (cache.size >= 40) cache.delete(cache.keys().next().value);
      cache.set(key, entry);
    }
    const headers = {
      ...extraHeaders,
      "Content-Type": contentType,
      "Cache-Control": cacheControl,
      ETag: entry.etag,
      Vary: "Accept-Encoding",
      "X-Content-Type-Options": "nosniff",
    };
    const inm = String(req.headers["if-none-match"] || "");
    const etagBare = entry.etag.replace(/^W\//, "");
    const matched =
      inm === "*" ||
      inm
        .split(",")
        .some((tag) => tag.trim().replace(/^W\//, "") === etagBare);
    if (inm && matched) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    const useGzip =
      entry.gzip && /\bgzip\b/.test(req.headers["accept-encoding"] || "");
    if (useGzip) headers["Content-Encoding"] = "gzip";
    res.writeHead(200, headers);
    res.end(req.method === "HEAD" ? "" : useGzip ? entry.gzip : entry.body);
  }
  // One odd value must never break a whole response: a link that cannot be
  // built is left out.
  function link(build) {
    try {
      return build();
    } catch {
      return null;
    }
  }
  function pub(e) {
    // Events taken from the current view are prepared once and reused.
    const ready = current();
    if (ready.byId.get(e.id) !== e) return prepare(L.fill(e));
    if (!ready.published.has(e.id)) ready.published.set(e.id, prepare(e));
    return ready.published.get(e.id);
  }
  function pubSlim(e) {
    const ready = current();
    if (ready.byId.get(e.id) !== e) return prepareSlim(L.fill(e));
    if (!ready.publishedSlim.has(e.id))
      ready.publishedSlim.set(e.id, prepareSlim(e));
    return ready.publishedSlim.get(e.id);
  }
  function prepareSlim(e) {
    const { owner, from_defaults, ...out } = e;
    const ch = (current().changed.get(e.id) || []).slice(-10).reverse();
    return ch.length ? { ...out, changes: ch } : out;
  }
  function prepare(e) {
    // from_defaults is bookkeeping between the collector and the facts step.
    const { owner, from_defaults, ...out } = e;
    return {
      ...out,
      google_url: link(() => L.google(e, base)),
      registration_google_url:
        e.registration_deadline || e.registration_opens
          ? link(() => L.google(e, base, "registration"))
          : null,
      ics_url: API + "event.ics?id=" + encodeURIComponent(e.id),
      event_url: base + pagePath + "?event=" + e.id,
      changes: (current().changed.get(e.id) || []).slice(-10).reverse(),
    };
  }
  function current() {
    if (view) return view;
    const source = state.cache.map((e) => {
      // What the event's own page adds (pages.merge: never an empty value,
      // never another date), then what a person set.
      const page = pages.merge(e, state.enriched[e.id]);
      const own = state.overrides[e.id] || {};
      const given = { ...page.values, ...own };
      // A value read from the event's page or set by a person is not a
      // source default any more; one the page only guessed is.
      const defaults = [
        ...(Array.isArray(e.from_defaults)
          ? e.from_defaults.filter((f) => !pages.filled(given[f]))
          : []),
        ...page.derived.filter((f) => !pages.filled(own[f])),
      ];
      return {
        ...e,
        ...given,
        id: e.id,
        source: e.source,
        source_key: e.source_key,
        from_defaults:
          Array.isArray(e.from_defaults) || defaults.length
            ? [...new Set(defaults)]
            : undefined,
      };
    });
    const list = [...source, ...Object.values(state.events)]
      .filter((e) => L.dateOnly(e.date))
      // Facts stated only in the description fill empty fields here, at
      // view time, so they are never stored as if a source had given them.
      .map((e) => L.fill(L.normalize({ ...e, ...state.versions[e.id] })))
      .sort(
        (a, b) =>
          (a.date + " " + a.time).localeCompare(b.date + " " + b.time) ||
          a.title.localeCompare(b.title),
      );
    // Real changes per event ("new event" notes are not shown as changes).
    const changed = new Map();
    for (const c of state.changes)
      if (c.fields.some((f) => f.field !== "new")) {
        if (!changed.has(c.id)) changed.set(c.id, []);
        changed.get(c.id).push(c);
      }
    view = {
      list,
      byId: new Map(list.map((e) => [e.id, e])),
      changed,
      published: new Map(),
      publishedSlim: new Map(),
      responses: new Map(),
    };
    return view;
  }
  function all() {
    return current().list;
  }
  // The scheduled events of the next 30 days, for the page's plain links and
  // the sitemap. Listings that carry a warning are left out.
  function upcoming() {
    const today = L.day();
    const through = L.addDays(today, 29);
    return all().filter(
      (e) =>
        e.date >= today &&
        e.date <= through &&
        e.status === "scheduled" &&
        !e.source_note,
    );
  }
  function get(id) {
    return current().byId.get(String(id));
  }
  function owner(e, account) {
    return (
      e.owner === account ||
      state.organizations[e.source_key] === account ||
      options.isAdmin?.(account)
    );
  }
  function changes(before, after) {
    if (!before) {
      if (state.fetched_at)
        state.changes.push({
          id: after.id,
          key: L.id(),
          at: new Date().toISOString(),
          source: after.url || base + pagePath + "?event=" + after.id,
          fields: [
            {
              field: "new",
              label: "New event",
              before: "Not previously listed",
              after: after.date + " " + (after.time || ""),
            },
          ],
        });
      state.changes = state.changes.slice(-5000);
      invalidate();
      return;
    }
    const labels = {
      date: "Date",
      time: "Start time",
      end_time: "End time",
      location: "Venue",
      status: "Status",
      setting: "Indoor/outdoor plan",
      registration: "Registration",
      registration_deadline: "Registration deadline",
      registration_opens: "Registration opening",
      online_url: "Online link",
    };
    // A value read from an event's own words is not a change anyone made.
    const inferred = new Set([
      ...(before.from_description || []),
      ...(after.from_description || []),
    ]);
    const changed = Object.entries(labels).filter(([k]) => {
      if (inferred.has(k)) return false;
      if (
        ["registration", "setting", "online_url"].includes(k) &&
        (!before[k] || before[k] === "unknown")
      )
        return false;
      if (k === "location") {
        const norm = (s) =>
          String(s || "")
            .toLowerCase()
            .replace(/\bdr\b/g, "drive")
            .replace(/\bave\b/g, "avenue")
            .replace(/\bst\b/g, "street")
            .replace(/[^a-z0-9]/g, "");
        const a = norm(before[k]),
          b = norm(after[k]);
        if (
          a.length > 12 &&
          b.length > 12 &&
          (a.startsWith(b) || b.startsWith(a))
        )
          return false;
      }
      return String(before[k] || "") !== String(after[k] || "");
    });
    if (!changed.length) return;
    state.versions[after.id] = {
      sequence: Math.max((before.sequence || 0) + 1, after.sequence || 0),
      updated_at: new Date().toISOString(),
    };
    state.changes.push({
      id: after.id,
      key: L.id(),
      at: new Date().toISOString(),
      source: after.url || base + pagePath + "?event=" + after.id,
      fields: changed.map(([k, label]) => ({
        field: k,
        label,
        before: before[k] || "Not provided",
        after: after[k] || "Not provided",
      })),
    });
    state.changes = state.changes.slice(-5000);
    invalidate();
  }
  // Reads the collector's listing, then (enrich) the event pages that are
  // due. The two run separately: a long page pass at a slow pace never holds
  // back the next listing refresh, and only one page pass runs at a time.
  async function refresh({ enrich = true } = {}) {
    const result = await refreshListing();
    if (enrich) await readPagesOnce();
    return result;
  }
  function readPagesOnce() {
    if (!reading)
      reading = (async () => {
        try {
          if (await readPages()) await deliver();
        } catch (error) {
          console.error(
            `calendar: reading event pages failed (${error?.message || "error"})`,
          );
        }
      })().finally(() => {
        reading = null;
      });
    return reading;
  }
  async function refreshListing() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const previous = new Map(all().map((e) => [e.id, e]));
      try {
        let body;
        if (options.feed) {
          const r = await fetch(options.feed, {
            signal: AbortSignal.timeout(20000),
          });
          if (!r.ok) throw new Error("Source HTTP " + r.status);
          body = await r.text();
        } else
          body = fs.readFileSync(
            path.join(dir, "pipeline-events.json"),
            "utf8",
          );
        if (body.length > 10 * 1024 * 1024) throw new Error("Source too large");
        const records = JSON.parse(body);
        if (!Array.isArray(records)) throw new Error("Invalid event source");
        // A record without an id, a title or a real date is skipped. One bad
        // record must not stop every other event from refreshing.
        const data = records.filter(
          (e) =>
            e &&
            typeof e === "object" &&
            e.id &&
            L.text(e.title) &&
            L.dateOnly(e.date),
        );
        if (!data.length) throw new Error("Invalid event source");
        // Sources removed with "collect.py --forget" leave at once.
        const forgotten = new Set(
          options.feed ? [] : sourceStatuses()._forgotten || [],
        );
        const now = new Date().toISOString(),
          incoming = new Set(data.map((e) => String(e.id))),
          // Listings intentionally collapsed into another source by the
          // collector's cross-source deduplicator leave the cache cleanly
          // instead of staying behind as "Not in the latest source feed".
          merged = new Set(
            data.flatMap((e) =>
              Array.isArray(e.merged_ids) ? e.merged_ids.map(String) : [],
            ),
          );
        // A meetings feed's good read is its whole list (docs/meetings.md):
        // a listing of such a source dated after today that the collector's
        // file no longer has was removed there (withdrawn, deleted, or a
        // listing from before the source was a feed), so it leaves here too.
        // Today's and earlier ones stay, as every source's do.
        // An imported listing (snapshot_id) comes from a whole list too, but
        // its link is the organizer's page, not a meeting's.
        const wholeList = (e) => "feed_id" in e || "snapshot_id" in e;
        const today = L.day(),
          feeds = new Set(data.filter(wholeList).map((e) => e.source_key));
        const retained = state.cache
          .filter(
            (e) =>
              !incoming.has(String(e.id)) &&
              !merged.has(String(e.id)) &&
              !forgotten.has(e.source_key) &&
              e.date >= L.addDays(L.day(), -90) &&
              !(e.date > today && (wholeList(e) || feeds.has(e.source_key))),
          )
          .map((e) => ({
            ...e,
            source_note:
              "Not in the latest source feed. Confirm details with the organizer.",
          }));
        state.cache = [...data.map((e) => pages.keepPlaceDefault(L.normalize(e), e)), ...retained];
        invalidate();
        // An importer that writes the events file says when its snapshot was
        // checked (pipeline-sources.json, "_snapshot").
        const checked = options.feed
          ? null
          : sourceStatuses()._snapshot?.checked_at;
        state.fetched_at = Number.isFinite(Date.parse(checked)) ? checked : now;
        state.source_error = null;
        for (const e of all()) changes(previous.get(e.id), e);
        save();
      } catch {
        state.source_error =
          "The source could not be refreshed. Showing the last successful update.";
        save();
      }
      await deliver();
      return {
        count: all().length,
        checked_at: state.fetched_at,
        error: state.source_error,
      };
    })().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }
  // Event pages (sources marked "enrich" in sources.json). pages.js has the
  // schedule, the pace per site and the merge rules; this part reads, and
  // keeps the pace, the attempts and the holds in the saved state, so a
  // restart never starts them over (docs/descriptions.md). Returns true when
  // anything was read.
  const fetchPage = options.fetchPage || S.fetchPage;
  // A member's link is checked as fetchPage would before it takes a turn
  // (sources.checkLink, which looks the host up); with a fetchPage of a test
  // or a simulation, its form only, unless the test gives its own check.
  const checkLink = options.checkLink || (options.fetchPage ? (u) => S.linkURL(u).href : S.checkLink);
  const sleep =
    options.sleep || ((ms) => new Promise((done) => setTimeout(done, ms)));
  // A clock that only moves forward, whatever the wall clock does (tests
  // and simulations that move Date also pass this).
  const mono = options.monotonic || (() => performance.now());
  // A member's link is answered by a deadline: `alarm(ms)` resolves after
  // ms (the given `sleep` when there is one, so tests and simulations keep
  // their own time).
  const alarm = options.alarm || sleep;
  // The first pass after a start waits (tests set startWait: 0).
  const startWait = Number.isFinite(options.startWait)
    ? Math.max(0, options.startWait)
    : pages.START_WAIT;
  const startedAt = mono();
  let firstPass = true;
  const asObject = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  state.page_hosts = asObject(state.page_hosts); // host -> saved pace
  state.host_holds = asObject(state.host_holds); // host -> refusal
  // host -> a refusal of a member's link, with `until` (ms): only members'
  // links to that host wait, and only until then.
  state.link_holds = asObject(state.link_holds);
  // site family -> { run, rounds, until, since }: pages in a row that gave
  // nothing usable, and the quiet back-off they caused (see quietly()).
  state.quiet_families = asObject(state.quiet_families);
  // site family -> { level, since, last_flag_at }: how much lighter the
  // pages of that family are read after a site asked us to slow down
  // (healing.lighter); one level back after recovery_days without a flag.
  state.family_pace = asObject(state.family_pace);
  // What the operator has been told (once each): key -> { kind, since, told_at, healed_at? }.
  state.operator_notices = asObject(state.operator_notices);
  // An earlier version held a host for every reader, for good, when a
  // member's link there was refused: now a hold of members' links only.
  function migrateLinkHolds() {
    for (const [host, hold] of Object.entries(state.host_holds))
      if (hold?.source === "link") {
        const at = Date.parse(hold.at);
        state.link_holds[host] = {
          ...hold,
          until: (Number.isFinite(at) ? at : Date.now()) + (hold.status === 429 ? pages.LINK_HOLD_SHORT : pages.LINK_HOLD),
        };
        delete state.host_holds[host];
      }
  }
  migrateLinkHolds();
  // A host hold from before holds expired (kept until a person lifted it):
  // a first refusal at its time, so it waits first_wait_hours from then
  // and is then checked once.
  function migrateHostHolds() {
    for (const hold of Object.values(state.host_holds)) {
      if (!hold || typeof hold !== "object" || typeof hold.until === "number") continue;
      const at = Date.parse(hold.at);
      hold.count = 1;
      hold.since = hold.at || new Date().toISOString();
      hold.until = (Number.isFinite(at) ? at : Date.now()) + healing.waitMs(1, site.healing);
    }
  }
  migrateHostHolds();
  // One reader per data folder. Two server processes on one data folder (a
  // release switch) never both read pages: the reader lock (pages.lock in
  // the data folder) says which one does. The other serves as usual, sends
  // no page request (a member's link is asked to try again in a minute) and
  // takes over when the holder's process has ended or its lock has not been
  // renewed for LOCK_STALE; it then reloads the reader's saved state (pace,
  // holds, readings) from disk. Until then each of its own saves keeps the
  // reader's state as the holder saved it, so a hold or a request time is
  // never written over with an older one.
  const LOCK_STALE = 5 * 60000,
    LOCK_BEAT = Number(options.lockBeat) > 0 ? Number(options.lockBeat) : 60000; // (tests shorten the beat)
  const lockFile = path.join(dir, "pages.lock");
  const READER_FIELDS = ["page_hosts", "host_holds", "link_holds", "source_holds", "enriched", "generic_summaries", "quiet_families", "family_pace", "operator_notices"];
  // The state file as this process last read or wrote it: another process
  // has written it since when this differs.
  const markOf = () => {
    try {
      const st = fs.statSync(file);
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return "";
    }
  };
  let diskMark = markOf();
  const changedOnDisk = () => markOf() !== diskMark;
  const readerWrote = () => (diskMark = markOf());
  const reader = (() => {
    // A process is told by its machine, its pid and when it started (a pid
    // can come back after a restart); instances in one process (tests) by
    // when they were made: the newest one reads.
    const me = {
      host: require("node:os").hostname(),
      pid: process.pid,
      origin: performance.timeOrigin,
      seq: performance.now(),
      token: L.id(),
    };
    let mine = false,
      beat = null,
      trouble = null, // why the lock cannot be used just now (logged once)
      failed = false; // the lock failed during this check
    // The lock never takes the server down: a lock that cannot be read,
    // written or removed (a full disk, a read-only folder) means this
    // process does not read pages, logged once and again when it recovers;
    // the server serves as before.
    const troubled = (what, error) => {
      const why = `${what} (${error?.code || error?.message || "error"})`;
      if (trouble !== why)
        console.error(`calendar: event pages are not read: cannot ${why} the reader lock ${lockFile}`);
      trouble = why;
      failed = true;
      return false;
    };
    const fine = () => {
      if (trouble) console.error("calendar: the reader lock works again; event pages are read");
      trouble = null;
    };
    // The lock as saved: null when there is none (or it is unreadable as
    // JSON: taken over), { error } when it cannot be read at all.
    const current = () => {
      let text;
      try {
        text = fs.readFileSync(lockFile, "utf8");
      } catch (error) {
        return error?.code === "ENOENT" ? null : { error };
      }
      try {
        const lock = JSON.parse(text);
        return lock && typeof lock === "object" && !Array.isArray(lock) ? lock : null;
      } catch {
        return null;
      }
    };
    const alive = (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch (error) {
        return error?.code === "EPERM";
      }
    };
    // Free to take: no lock, a lock not renewed for LOCK_STALE, or one whose
    // process has ended (on this machine; another machine or container is
    // only known by its silence).
    // A time further ahead than LOCK_STALE (a clock stepped back) counts as
    // stale too.
    const stale = (lock) => {
      const age = Date.now() - lock?.at;
      if (!lock || typeof lock !== "object" || !(age < LOCK_STALE) || age < -LOCK_STALE) return true;
      if (lock.host !== me.host) return false;
      if (lock.pid === me.pid) return lock.origin !== me.origin || !(lock.seq >= me.seq);
      return !Number.isInteger(lock.pid) || !alive(lock.pid);
    };
    // True when the lock was written.
    const write = () => {
      const tmp = `${lockFile}.${me.token}`;
      try {
        fs.writeFileSync(tmp, JSON.stringify({ ...me, at: Date.now() }), { mode: 0o600 });
        fs.renameSync(tmp, lockFile);
        return true;
      } catch (error) {
        try {
          fs.rmSync(tmp, { force: true });
        } catch {}
        return troubled("write", error);
      }
    };
    const lose = () => {
      mine = false;
    };
    return {
      // True when this process reads pages (taking the lock when it is free
      // or stale).
      holds() {
        failed = false;
        try {
          const ok = this.take();
          if (!failed) fine();
          return ok;
        } catch (error) {
          lose();
          return troubled("use", error);
        }
      },
      take() {
        const lock = current();
        if (lock?.error) {
          lose();
          return troubled("read", lock.error);
        }
        if (lock?.token === me.token) {
          const age = Date.now() - lock.at;
          if (!(age < LOCK_BEAT / 2 && age > -LOCK_BEAT) && !write()) {
            lose();
            return false;
          }
          return (mine = true);
        }
        if (!stale(lock)) {
          lose();
          return false;
        }
        if (!write()) {
          lose();
          return false;
        }
        const now = current();
        if (now?.error) {
          lose();
          return troubled("read", now.error);
        }
        if (now?.token !== me.token) {
          lose(); // another process took it at the same moment
          return false;
        }
        // Taken (at the start, or over from another process): the reader's
        // state as last saved, when another process has saved since this one
        // last read or wrote it.
        if (changedOnDisk()) reloadReaderState();
        return (mine = true);
      },
      // A running server takes the lock when it starts (when it is free),
      // and renews it (or takes a free one) every LOCK_BEAT, also between
      // passes (start() calls this).
      watch() {
        if (beat) return;
        this.holds();
        beat = setInterval(() => this.holds(), LOCK_BEAT);
        beat.unref?.();
      },
      // The lock cannot be used just now (a full disk, a read-only folder).
      failing() {
        return !!trouble;
      },
      // This process read pages at its last look (no side effect).
      mine() {
        return mine;
      },
      // Another live process holds the lock.
      elsewhere() {
        if (mine) return false;
        const lock = current();
        return !!lock && !lock.error && lock.token !== me.token && !stale(lock);
      },
      release() {
        clearInterval(beat);
        beat = null;
        try {
          if (current()?.token === me.token) fs.rmSync(lockFile, { force: true });
        } catch (error) {
          troubled("remove", error);
        }
        lose();
      },
    };
  })();
  function reloadReaderState() {
    const mark = markOf();
    let disk;
    try {
      disk = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return;
    }
    diskMark = mark;
    for (const k of READER_FIELDS) if (disk && typeof disk[k] === "object" && disk[k] && !Array.isArray(disk[k])) state[k] = disk[k];
    migrateLinkHolds();
    migrateHostHolds();
    invalidate();
  }
  function keepReaderState() {
    if (reader.elsewhere() && changedOnDisk()) reloadReaderState();
  }
  const MAX_HOPS = 3;
  const familyLocks = new Map();
  let familySettings = new Map(); // site family -> gentlest settings of the sources in it
  let settingsKnown = false;
  // This process's own requests per site family, on the monotonic clock: a
  // wall clock that jumps forward or runs fast never buys more than a day's
  // budget in a day of running.
  const monoPace = new Map(); // family -> { times, last_end }
  function pageError(err) {
    if (err?.sourceStatus) return "http-" + err.sourceStatus;
    return err?.reason || "network";
  }
  const later = (a, b) => {
    const x = Date.parse(a),
      y = Date.parse(b);
    return Number.isFinite(x) && Number.isFinite(y) ? x > y : String(a) > String(b);
  };
  // Hosts of each source's event pages (and of its listing), from the
  // listings on hand; kept until the listings change.
  let hostsMemo = { cache: null, bySource: new Map() };
  function hostsOfSource(key) {
    if (hostsMemo.cache !== state.cache) {
      const bySource = new Map();
      for (const e of state.cache) {
        if (!e?.source_key || !/^https:\/\//.test(e.url || "")) continue;
        const host = pages.hostOf(e.url);
        if (!host) continue;
        if (!bySource.has(e.source_key)) bySource.set(e.source_key, new Set());
        bySource.get(e.source_key).add(host);
      }
      hostsMemo = { cache: state.cache, bySource };
    }
    return [...(hostsMemo.bySource.get(key) || [])];
  }
  // Holds that follow from elsewhere: the collector was refused on a host
  // (no page there is read, for any source, until the collector's check
  // after its wait is answered), and holds an older version set per source
  // (the hosts of that source's pages; they expire like a first refusal).
  let derivedMemo = { statuses: null, holds: {}, at: 0 };
  function derivedHolds(statuses) {
    const now = Date.now();
    if (derivedMemo.statuses === statuses && now - derivedMemo.at < 60000) return derivedMemo.holds;
    const holds = {};
    for (const [key, s] of Object.entries(statuses || {})) {
      if (key.startsWith("_") || !s || typeof s !== "object") continue;
      const flag = healing.openFlag(s, site.healing);
      const refused = pages.listingState(s).refused || (flag ? Number(flag.http_status) || 403 : null);
      if (!refused) continue;
      for (const u of [s.url, s.feed, flag?.host ? `https://${flag.host}/` : null]) {
        const host = pages.hostOf(u);
        if (host && !holds[host])
          holds[host] = {
            status: refused,
            at: s.attempted_at || null,
            source: key,
            ...(flag ? { until: Date.parse(flag.next_try_at), collector: true } : {}),
            reason: flag?.challenge
              ? "The site answered with a bot check when the collector read the listing."
              : `The site answered HTTP ${refused} when the collector read the listing.`,
          };
      }
    }
    for (const [key, hold] of Object.entries(state.source_holds))
      if (sourceHoldStands(hold, now))
        for (const host of hostsOfSource(key))
        if (!holds[host])
          holds[host] = {
            ...hold,
            source: key,
            reason:
              hold.reason ||
              `The site answered HTTP ${hold.status} when an event page was read.`,
          };
    derivedMemo = { statuses, holds, at: now };
    return holds;
  }
  // A per-source hold of an older version: a first refusal at its time.
  const sourceHoldStands = (hold, now = Date.now()) => {
    const at = Date.parse(hold?.at);
    return !Number.isFinite(at) || at + healing.waitMs(1, site.healing) > now;
  };
  const standingSourceHolds = () =>
    Object.fromEntries(Object.entries(state.source_holds).filter(([, h]) => sourceHoldStands(h)));
  // A host hold of the reader stands until its `until`; then the next page
  // of its family is the one check (probeOf), and the hold is closed when
  // that check is answered.
  const holdStands = (hold, now = Date.now()) => !(typeof hold?.until === "number") || hold.until > now;
  let passStatuses = {};
  // A refusal holds its whole site family (the sites one operator runs, as
  // the pace groups them): a refusal is never routed around through a
  // sibling. The hold is saved under the host that refused ({ ..., host }).
  //   all   also the holds whose wait is over but whose check has not been
  //         answered yet (members' links wait for that check too)
  function familyHolds(statuses = passStatuses, { all = false } = {}) {
    const out = {},
      now = Date.now();
    for (const [host, hold] of Object.entries(state.host_holds)) {
      if (!all && !holdStands(hold, now)) continue;
      const family = pages.familyOf(host);
      if (family && !out[family]) out[family] = { ...hold, host };
    }
    for (const [host, hold] of Object.entries(derivedHolds(statuses))) {
      const family = pages.familyOf(host);
      if (family && !out[family]) out[family] = { ...hold, host };
    }
    return out;
  }
  const heldHost = (host, opts) => (host && familyHolds(passStatuses, opts)[pages.familyOf(host)]) || null;
  // The reader's hold in a family whose wait is over: [host, hold], or null.
  // The next request to that family is its one check.
  function probeOf(family, now = Date.now()) {
    for (const [host, hold] of Object.entries(state.host_holds))
      if (pages.familyOf(host) === family && !holdStands(hold, now)) return [host, hold];
    return null;
  }
  // How many levels lighter a family's pages are read: the reader's own
  // (after a refusal of an event page) or the collector's for a source
  // there (after a refusal of its listing), whichever is lighter.
  let collectorLevels = { statuses: null, levels: new Map() };
  function paceLevel(family) {
    if (collectorLevels.statuses !== passStatuses) {
      const levels = new Map();
      for (const [key, s] of Object.entries(passStatuses || {})) {
        if (key.startsWith("_") || !(s?.pace?.level > 0)) continue;
        const hosts = [s.url, s.feed].map((u) => pages.hostOf(u)).concat(Array.isArray(s.hosts) ? s.hosts : []);
        for (const h of hosts) {
          const f = pages.familyOf(h);
          if (f) levels.set(f, Math.max(levels.get(f) || 0, Math.trunc(s.pace.level)));
        }
      }
      collectorLevels = { statuses: passStatuses, levels };
    }
    return Math.min(
      healing.PAGE_LEVELS,
      Math.max(Math.trunc(state.family_pace[family]?.level) || 0, collectorLevels.levels.get(family) || 0),
    );
  }
  // A refusal of a member's link that still stands, in the link's family
  // (members' links only).
  const linkHold = (host) => {
    const family = pages.familyOf(host),
      now = Date.now();
    for (const [where, hold] of Object.entries(state.link_holds))
      if (typeof hold?.until === "number" && hold.until > now && pages.familyOf(where) === family)
        return { ...hold, host: where };
    return null;
  };
  const LINK_HOLDS_KEPT = 1000;
  function pruneLinkHolds() {
    const now = Date.now();
    const standing = Object.entries(state.link_holds).filter(
      ([, h]) => typeof h?.until === "number" && h.until > now,
    );
    standing.sort(([, a], [, b]) => b.until - a.until);
    if (standing.length === Object.keys(state.link_holds).length && standing.length <= LINK_HOLDS_KEPT) return;
    state.link_holds = Object.fromEntries(standing.slice(0, LINK_HOLDS_KEPT));
  }
  // "collect.py --retry-held" lifts holds: a source's own, and a host's when
  // it was run for the source that was refused there or for any source with
  // pages or a listing in that host's family. Lifting ends the wait only:
  // the next page there is the check, the count and the lighter pace stay.
  function liftHolds(statuses) {
    const cleared = (key) => statuses[key]?.holds_cleared_at;
    const now = Date.now();
    for (const [key, hold] of Object.entries(state.source_holds))
      if (cleared(key) && later(cleared(key), hold.at)) delete state.source_holds[key];
    for (const [host, hold] of Object.entries(state.host_holds)) {
      const keys = new Set([hold?.source]),
        family = pages.familyOf(host);
      const inFamily = (h) => !!h && pages.familyOf(h) === family;
      for (const [key, s] of Object.entries(statuses))
        if (
          [s?.url, s?.feed].some((u) => inFamily(pages.hostOf(u))) ||
          hostsOfSource(key).some(inFamily)
        )
          keys.add(key);
      const by = [...keys].map((k) => k && cleared(k)).find((c) => c && later(c, hold?.at) && (!hold.lifted_for || later(c, hold.lifted_for)));
      if (by) {
        hold.until = Math.min(typeof hold.until === "number" ? hold.until : now, now);
        hold.lifted_for = by;
      }
    }
  }
  // The sources file, when the server knows it: a source no longer there is
  // not read (the collector also marks it, on its next run), and its
  // "enrich" there counts at once (the gentler of it and the collector's).
  function configuredSources() {
    if (!options.sourcesFile) return null;
    try {
      const all = JSON.parse(fs.readFileSync(options.sourcesFile, "utf8"));
      if (!all || typeof all !== "object" || Array.isArray(all)) return null;
      const entries = Object.entries(all).filter(([k]) => !k.startsWith("_"));
      return {
        keys: new Set(entries.map(([k]) => k)),
        enrich: new Map(entries.map(([k, v]) => [k, v && typeof v === "object" ? v.enrich : undefined])),
        names: new Map(entries.map(([k, v]) => [k, typeof v?.name === "string" ? v.name : ""])),
      };
    } catch {
      return null;
    }
  }
  // The organizations the site has set up, key -> name, with events right
  // now or not (between seasons, or a listing that is down): the sources
  // file when the server knows it, else the collector's statuses for the
  // sources still in it. A link to one keeps it (the page's address and
  // feeds); only a key the site has never had is ignored.
  function setUpSources(statuses) {
    const out = new Map(),
      file = configuredSources();
    for (const [key, s] of Object.entries(statuses || {})) {
      if (key.startsWith("_") || !s || typeof s !== "object") continue;
      if (file ? !file.keys.has(key) : s.in_sources === false) continue;
      out.set(L.sourceKey(key), typeof s.name === "string" && s.name ? s.name : key);
    }
    if (file)
      for (const [key, name] of file.names)
        if (name || !out.has(L.sourceKey(key))) out.set(L.sourceKey(key), name || key);
    return out;
  }
  // Each site family's settings from the listings on hand, the collector's
  // statuses and the sources file, as a pass works them out: known from the
  // start, so a member's link before the first pass keeps the sources' pace.
  function knowSettings() {
    const configured = configuredSources(),
      today = L.day(),
      statuses = (passStatuses = sourceStatuses()); // and the collector's holds
    familySettings = pages.familySettings({
      listings: state.cache,
      statuses,
      holds: standingSourceHolds(),
      inSources: configured?.keys || null,
      configured: configured?.enrich || null,
      today,
      until: L.addDays(today, site.search.default_days),
    });
    settingsKnown = true;
  }
  // Requests to one site family never overlap, whichever host, source or
  // redirect they come from.
  function withFamily(family, task) {
    const before = familyLocks.get(family) || Promise.resolve();
    const run = before.then(task);
    const tail = run.catch(() => {});
    familyLocks.set(family, tail);
    tail.then(() => {
      if (familyLocks.get(family) === tail) familyLocks.delete(family);
    });
    return run;
  }
  // At most READS_AT_ONCE page reads in flight in the whole process, however
  // many site families are read side by side: the others wait their turn
  // (a queue, first come first served), so pages of up to 3 MB never pile
  // up in memory.
  // Members' links go before the pages of a pass (a person is waiting).
  const READS_AT_ONCE = 2;
  let readsInFlight = 0;
  const readQueue = [],
    memberQueue = [];
  const takeRead = (member = false) =>
    readsInFlight < READS_AT_ONCE
      ? (readsInFlight++, Promise.resolve())
      : new Promise((done) => (member ? memberQueue : readQueue).push(done));
  const freeRead = () => {
    const next = memberQueue.shift() || readQueue.shift();
    if (next) next();
    else readsInFlight--;
  };
  // All saved requests to the hosts of one family, as one pace.
  function familyPace(family, now) {
    const times = [];
    let last = null;
    for (const [host, saved] of Object.entries(state.page_hosts)) {
      if (pages.familyOf(host) !== family) continue;
      const p = pages.pace(saved, now);
      times.push(...p.times);
      if (p.last_end !== null && (last === null || p.last_end > last)) last = p.last_end;
    }
    return { times: times.sort((a, b) => a - b), last_end: last };
  }
  // One request, when the pace of its host and of its site family allows:
  // the window budgets and the pause on the wall clock (saved, so restarts
  // keep them) and on this process's monotonic clock, and the host's
  // back-off. Waits up to the pause (a member's link: until its deadline),
  // not for a full budget, a back-off or a hold: { skip: "later" |
  // "trouble" | "held", until } then, or { skip: "late" } when the member
  // has had an answer already. The request's start is saved BEFORE it is
  // sent (with `onStart`, which marks the attempt on the events), so a crash
  // during it cannot repeat it; its end counts for the pause whether it
  // worked or not.
  //   member  { deadline (on the monotonic clock), done, sending }: a
  //           member's link. A refusal of it holds only members' links to
  //           that host's family, for a while (state.link_holds); trouble
  //           (5xx, no answer) makes the host wait for everyone, as any other.
  function request(url, settings, key, onStart, { member = null } = {}) {
    const host = pages.hostOf(url),
      family = pages.familyOf(host);
    return withFamily(family, async () => {
      if (member?.done) return { skip: "late" };
      if (!host || heldHost(host, { all: !!member }) || (member && linkHold(host))) return { skip: "held" };
      // Lighter after a site of this family asked us to slow down.
      const pace = healing.lighter(pages.gentlest(settings, familySettings.get(family)) || pages.DEFAULTS, paceLevel(family));
      const limit = member ? Math.max(0, member.deadline - mono()) : pace.pause * 1000;
      const now = Date.now(),
        m = mono();
      const own = pages.pace(state.page_hosts[host], now);
      if (own.retry_at !== null && own.retry_at - now > limit)
        return { skip: "trouble", until: own.retry_at };
      if (!monoPace.has(family)) monoPace.set(family, { times: [], last_end: null });
      const wait = Math.max(
        pages.nextRequestAt(own, pace, now) - now,
        pages.nextRequestAt(familyPace(family, now), pace, now) - now,
        pages.nextRequestAt(monoPace.get(family), pace, m) - m,
      );
      if (wait > limit) return { skip: "later", until: now + wait };
      if (wait > 0) await sleep(wait);
      let result, end, probe = null;
      if (member) member.queued = true;
      await takeRead(!!member);
      if (member) member.queued = false;
      try {
        if (member?.done) return { skip: "late" };
        if (heldHost(host, { all: !!member }) || (member && linkHold(host))) return { skip: "held" };
        if (!reader.holds()) return { skip: "later", until: Date.now() + 60000 };
        if (member) member.sending = url;
        const start = Date.now();
        // The one check after a wait: before it is sent, the next one moves
        // to where a refusal would put it, so a restart during it never
        // sends it again.
        probe = member ? null : probeOf(family, start);
        if (probe) {
          probe[1].until = start + healing.waitMs((Number(probe[1].count) || 1) + 1, site.healing);
          probe[1].probe_started_at = new Date(start).toISOString();
        }
        state.page_hosts[host] = pages.requestStarted(state.page_hosts[host], start);
        monoPace.set(family, pages.requestStarted(monoPace.get(family), mono()));
        onStart?.(new Date(start).toISOString());
        save(false);
        try {
          result = { page: await fetchPage(url, { follow: false }) };
        } catch (error) {
          result = { error };
        }
        end = Date.now();
        if (member) member.sending = null;
      } finally {
        freeRead();
      }
      // A bot check or a block page that answers 200 is a refusal, read like
      // a 403: nothing from it is kept (sources.challengeOf). Looked at after
      // a turn of the event loop, so a big page never holds visitors up.
      if (result.page && typeof result.page.redirect !== "string") {
        await breathe();
        const sign = S.challengeOf(result.page);
        if (sign)
          result = {
            error: Object.assign(new Error("The organizer’s site answered with a bot check. Enter the details by hand."), {
              sourceStatus: 403,
              challenge: sign,
            }),
          };
      }
      const status = result.error?.sourceStatus,
        reason = result.error && !status ? pageError(result.error) : null,
        answered = result.error?.challenge
          ? `with a bot check (${result.error.challenge})`
          : `HTTP ${status}`;
      monoPace.set(family, pages.requestEnded(monoPace.get(family), mono()));
      state.page_hosts[host] = pages.requestEnded(state.page_hosts[host], end, {
        trouble:
          status >= 500
            ? "HTTP " + status
            : reason === "timeout" || reason === "network"
              ? reason
              : null,
        retryAfter: result.error?.retryAfter,
      });
      if (pages.REFUSED.includes(status) && member) {
        // A member's link refused (or met with a bot check): members' links
        // to this host's family wait a day (429: as long as the site asks,
        // or an hour). The sources' pages there are read as before: a
        // member's link may be to a private part of a site whose event pages
        // are public.
        const asked = result.error?.retryAfter;
        const wait =
          status !== 429
            ? pages.LINK_HOLD
            : Number.isFinite(asked) && asked > 0
              ? Math.min(asked, pages.RETRY_AFTER_CEILING)
              : pages.LINK_HOLD_SHORT;
        state.link_holds[host] = {
          status,
          at: new Date(end).toISOString(),
          until: end + wait,
          url,
          ...(result.error.challenge ? { challenge: result.error.challenge } : {}),
          reason: `The site answered ${answered} when a member's link was read.`,
        };
        pruneLinkHolds();
        save(false);
      } else if (pages.REFUSED.includes(status)) {
        // The site said no to our own reading: no page in its family is read,
        // for any source or member, for first_wait_hours (24); then one page
        // is the check. Refused again: twice as long, up to
        // longest_wait_days. A 429's Retry-After counts when longer. The
        // family's pages are read lighter afterwards (one level per
        // episode). Listings are still collected.
        const at = new Date(end).toISOString(),
          count = probe ? (Number(probe[1].count) || 1) + 1 : 1,
          asked = status === 429 ? result.error?.retryAfter : null;
        if (probe && probe[0] !== host) delete state.host_holds[probe[0]];
        const fp = (state.family_pace[family] = { level: 0, ...asObject(state.family_pace[family]) });
        if (!probe) {
          fp.level = Math.min(healing.PAGE_LEVELS, (Math.trunc(fp.level) || 0) + 1);
          fp.since = at;
        }
        fp.last_flag_at = at;
        state.host_holds[host] = {
          status,
          at,
          source: key,
          url,
          ...(result.error.challenge ? { challenge: result.error.challenge } : {}),
          reason: `The site answered ${answered} when an event page was read.`,
          count,
          since: probe ? probe[1].since || probe[1].at : at,
          until: end + healing.waitMs(count, site.healing, asked),
          ...(Number.isFinite(asked) && asked > 0 ? { retry_after: asked } : {}),
        };
        save(false);
      } else if (probe) {
        const [where, hold] = probe;
        if (status >= 500 || reason === "timeout" || reason === "network") {
          // No answer to the check: unknown still, so the same wait again.
          hold.until = end + healing.waitMs(Number(hold.count) || 1, site.healing);
          delete hold.probe_started_at;
        } else {
          // Answered: the family's pages are read again, lighter.
          delete state.host_holds[where];
          for (const [h, other] of Object.entries(state.host_holds))
            if (pages.familyOf(h) === family && !holdStands(other, end)) delete state.host_holds[h];
          const at = new Date(end).toISOString();
          const fp = (state.family_pace[family] = { level: 1, since: at, last_flag_at: hold.at || at, ...asObject(state.family_pace[family]) });
          fp.healed_at = at;
        }
        save(false);
      }
      return result;
    });
  }
  // A page, following up to MAX_HOPS redirects, each hop a request paced
  // like any other: { page, url } (the page and where it was found), or
  // { skip, until } when the first request had to wait (nothing was sent),
  // or { failed, error }.
  async function fetchPaced(url, settings, key, onStart, opts) {
    let target = url,
      hops = 0;
    for (;;) {
      if (hops && opts?.member?.done) return { failed: "deferred", skip: "late", at: target };
      const r = await request(target, settings, key, hops ? null : onStart, opts);
      if (r.skip) return hops ? { failed: r.skip === "held" ? "held" : "deferred", skip: r.skip, until: r.until, at: target } : r;
      if (r.error) return { failed: pageError(r.error), error: r.error };
      if (typeof r.page?.redirect !== "string") return { page: r.page, url: target };
      let next = null;
      try {
        next = new URL(r.page.redirect, target);
      } catch {}
      if (!next || next.protocol !== "https:") return { failed: "bad-redirect" };
      if (++hops > MAX_HOPS) return { failed: "redirects" };
      target = next.href;
    }
  }
  // A link a member asks us to read ("add from a link"): the same holds and
  // pace as every other request to that site. The member has an answer
  // within LINK_WAIT in all, counting the wait for its turn and every
  // redirect; otherwise they are told plainly why and when to try again. A
  // request already sent then ends on its own (fetchPage gives up after 30
  // seconds), and no further redirect is followed.
  const LINK_WAIT = 20000;
  const inWords = (ms) => {
    const minutes = Math.max(1, Math.ceil(ms / 60000));
    if (minutes < 90) return `about ${minutes} minute${minutes === 1 ? "" : "s"}`;
    const hours = Math.round(minutes / 60);
    return hours < 48 ? `about ${hours} hours` : `about ${Math.round(hours / 24)} days`;
  };
  async function readLink(url) {
    const fail = (message, status) => Object.assign(new Error(message), { status });
    // The link is checked first, as fetchPage would (scheme, host, port,
    // credentials, length, a public address): a bad one never takes a turn
    // in the site's pace.
    try {
      url = await checkLink(url);
    } catch (error) {
      throw fail(error.message, 400);
    }
    const host = pages.hostOf(url);
    if (!host) throw fail("Use a public HTTPS event link.", 400);
    // Another server process on this data folder reads the pages just now
    // (a release switch): it keeps the pace, so this one asks nothing.
    if (!reader.holds())
      throw fail(
        reader.failing()
          ? "Event pages cannot be read just now. Try again later, or enter the details by hand."
          : "The calendar is switching to a new version. Try again in a minute, or enter the details by hand.",
        503,
      );
    if (!settingsKnown) knowSettings();
    pruneLinkHolds();
    const settings = familySettings.get(pages.familyOf(host)) || pages.DEFAULTS;
    const member = { deadline: mono() + LINK_WAIT, done: false, sending: null, queued: false };
    const r = await Promise.race([
      fetchPaced(String(url), settings, "link", null, { member }),
      alarm(LINK_WAIT).then(() => ({ skip: "late" })),
    ]);
    const { sending, queued } = member;
    member.done = true;
    if (r.page) {
      await breathe(); // the page is parsed next
      return { ...r.page, url: r.url };
    }
    const where = r.at ? pages.hostOf(r.at) : host;
    const later = `Try again in ${inWords((r.until || Date.now()) - Date.now())}, or enter the details by hand.`;
    if (r.skip === "late") {
      if (sending)
        throw fail(
          `${pages.hostOf(sending)} did not answer within ${LINK_WAIT / 1000} seconds. Try again in a few minutes, or enter the details by hand.`,
          503,
        );
      if (queued)
        throw fail(
          `We are reading other sites' pages just now, ${READS_AT_ONCE} at a time. Try again in a minute or two, or enter the details by hand.`,
          429,
        );
      throw fail(
        `We are reading other pages of ${where}'s site just now, one at a time. Try again in a minute or two, or enter the details by hand.`,
        429,
      );
    }
    if (r.skip === "held" || r.failed === "held") {
      const said = (h) => (h.challenge ? " (it answered with a bot check)" : h.status ? ` (it answered HTTP ${h.status})` : "");
      const who = (h) => (h.host && h.host !== where ? `${where} belongs to the same site as ${h.host}, which` : where);
      const hold = heldHost(where, { all: true });
      if (hold)
        throw fail(
          `${who(hold)} has asked us not to read its pages${said(hold)}, so we leave it alone. Enter the event's details by hand.`,
          409,
        );
      const refused = linkHold(where) || {};
      throw fail(
        `${who(refused)} refused a link read for a member a short while ago${said(refused)}, so we do not ask it again for ${inWords((refused.until || Date.now()) - Date.now())}. Enter the event's details by hand.`,
        409,
      );
    }
    if (r.skip === "trouble") throw fail(`${where} had trouble answering a short while ago. ${later}`, 503);
    if (r.skip === "later" || r.failed === "deferred")
      throw fail(`We read ${where} a short while ago and keep a slow pace with every site. ${later}`, 429);
    if (r.error) throw r.error;
    throw fail(
      r.failed === "redirects"
        ? "Too many redirects. Use the final event link."
        : "The event link leads nowhere. Use the final event link.",
      400,
    );
  }
  const breathe = () => new Promise((done) => setImmediate(done));
  const resting = (now) =>
    Object.fromEntries(
      Object.entries(state.page_hosts)
        .filter(([, p]) => typeof p?.retry_at === "number" && p.retry_at > now)
        .map(([host, p]) => [host, { retry_at: p.retry_at }]),
    );
  async function readPages() {
    if (firstPass) {
      firstPass = false;
      const wait = startedAt + startWait - mono();
      if (wait > 0) await sleep(wait);
    }
    // Only the process that holds the data folder's reader lock reads pages
    // (another one, during a release switch, serves and waits its turn).
    if (!reader.holds()) return false;
    const statuses = (passStatuses = sourceStatuses());
    liftHolds(statuses);
    const now = Date.now(),
      today = L.day();
    // One level back toward the usual pace after recovery_days without a
    // refusal (never while a hold of the family is open).
    for (const [family, fp] of Object.entries(state.family_pace)) {
      if (Object.keys(state.host_holds).some((h) => pages.familyOf(h) === family)) continue;
      healing.stepBack(fp, now, site.healing);
      if (!(fp.level > 0)) delete state.family_pace[family];
    }
    // Saved pace cleaned and written back: a time ahead of the clock counts
    // once as now, then ages like any other.
    for (const [host, saved] of Object.entries(state.page_hosts))
      state.page_hosts[host] = pages.pace(saved, now);
    const configured = configuredSources();
    const { families, copies, settings } = pages.plan({
      listings: state.cache,
      statuses,
      enriched: state.enriched,
      holds: standingSourceHolds(),
      // Families on hold or quiet are left out of this pass, and so are
      // hosts backing off after trouble, so their places go to their
      // siblings.
      hostHolds: resting(now),
      familyHolds: { ...quietFamilies(now), ...familyHolds(statuses) },
      inSources: configured?.keys || null,
      configured: configured?.enrich || null,
      today,
      until: L.addDays(today, site.search.default_days),
      now,
    });
    familySettings = settings;
    settingsKnown = true;
    pruneLinkHolds();
    const ids = [...families.flatMap((q) => q.pages.flatMap((p) => p.ids)), ...copies.map((c) => c.id)];
    // What each event looked like, for the changes its page brings.
    const before = new Map(
      ids.filter((id) => state.enriched[id]?.data).map((id) => [id, get(id)]),
    );
    const read = new Set();
    // A listing whose page another listing had read in the last day: that
    // reading, without a request.
    for (const { id, from } of copies) {
      const e = state.cache.find((x) => String(x.id) === id),
        source = state.enriched[from];
      if (!e || !source?.data) continue;
      state.enriched[id] = {
        ...source,
        listing: pages.listingKey(e),
        source_key: e.source_key,
        title: e.title,
      };
      read.add(id);
    }
    // Each site family is read on its own; requests within one wait for
    // each other. A host on hold or backing off is passed over; a family
    // whose budget is spent stops until the next pass.
    await Promise.all(
      families.map(async (q) => {
        const passed = new Set();
        for (const p of q.pages) {
          if (passed.has(p.host)) continue;
          const r = await readPage(q, p);
          if (r === "stop") break;
          if (r === "stop-host") passed.add(p.host);
          else if (r) p.ids.forEach((id) => read.add(id));
        }
      }),
    );
    // Page readings of events that left the calendar are dropped, and the
    // pace of hosts not asked for a day.
    const kept = new Set(state.cache.map((e) => String(e.id)));
    for (const id of Object.keys(state.enriched))
      if (!kept.has(id)) delete state.enriched[id];
    const end = Date.now();
    for (const [host, saved] of Object.entries(state.page_hosts)) {
      const p = pages.pace(saved, end);
      if (!p.times.length && !p.failures && !(p.retry_at > end)) delete state.page_hosts[host];
    }
    if (read.size) {
      invalidate();
      for (const id of read) if (before.get(id) && get(id)) changes(before.get(id), get(id));
    }
    save(read.size > 0);
    return read.size > 0;
  }
  // Read one page for the listings that link to it, following up to three
  // redirects, each hop a request paced like any other. Returns true when
  // the page was read, false when it failed, "stop" when its family must
  // wait and "stop-host" when its host is held or backing off (nothing was
  // asked then).
  async function readPage(q, { url, key, ids }) {
    const listings = ids
      .map((id) => state.cache.find((e) => String(e.id) === String(id)))
      .filter(Boolean);
    if (!listings.length) return false;
    const mark = (e, more) => ({ ...state.enriched[e.id], ...more });
    const attempt = (at) => {
      for (const e of listings) {
        const before = state.enriched[e.id] || {};
        state.enriched[e.id] = {
          ...before,
          attempted_at: at,
          listing: pages.listingKey(e),
          url,
          source_key: key,
          title: e.title,
          error: "unfinished",
          unfinished:
            (before.error === "unfinished" ? Number(before.unfinished) || 1 : 0) + 1,
        };
      }
    };
    const r = await fetchPaced(url, q.settings, key, attempt);
    if (r.skip && !r.failed) return r.skip === "later" ? "stop" : "stop-host";
    const family = q.family || pages.familyOf(pages.hostOf(url));
    const page = r.page || null,
      failed = r.failed || null;
    const at = new Date().toISOString();
    try {
      if (failed) throw { reason: failed };
      // Reading the page never holds visitors up for long: the parsers see
      // a bounded part of it (sources.scanPage), and visitors go first.
      await breathe();
      const first = listings[0];
      const body = String(page?.body ?? "");
      const parsed = S.structured(body, url, { title: first.title, date: first.date }, { excerpt: false });
      if (parsed === false) throw { reason: "no-match" }; // several events, none this one
      let data;
      if (parsed) data = pages.pageData(parsed);
      else {
        // No structured data: the page's own summary, for the description
        // only, and only when the page names the event (its title, a main
        // heading or its structured data): never a home page, a sign-in page
        // or a "not found" page's text. Never a date or any other fact from
        // free text.
        await breathe();
        if (!S.namesEvent(body, first.title)) throw { reason: "not-about" };
        await breathe();
        const summary = S.summaryOf(body);
        if (!summary) throw { reason: "no-description" };
        if (genericSummary(key, summary, listings)) throw { reason: "generic" };
        data = { description: summary, summary: true };
      }
      data.checked_at = at;
      for (const e of listings)
        state.enriched[e.id] = mark(e, { data, read_at: at, error: undefined, unfinished: undefined, held_host: undefined });
      delete state.quiet_families[family]; // one good page resets the count
      // Persist immediately for crash safety, but defer the full view rebuild
      // to the single end-of-pass invalidate() in readPages().
      save(false);
      return true;
    } catch (err) {
      // Sent on to a site on hold: the page waits as long as that hold
      // stands (pages.plan), not a day.
      const held_host = failed === "held" && r.at ? pages.hostOf(r.at) : undefined;
      for (const e of listings)
        state.enriched[e.id] = mark(e, { error: pageError(err), unfinished: undefined, held_host });
      const quiet = EMPTY_PAGE.has(pageError(err)) && quietly(family);
      save(false);
      return quiet ? "stop" : false;
    }
  }
  // A refusal that does not look like one (a 200 "Access denied" in the
  // site's template, a script challenge, a long block page, a 200 "Too many
  // requests") gives page after page with nothing usable. When a family's
  // pages give nothing usable QUIET_AFTER times in a row (no event data,
  // and no description about the event), its pages are not read for a day,
  // then 2, 4, at most 7 days each further time; one good page resets it.
  // A back-off, not a hold: nobody needs to lift it. Members' links to it
  // are still read (a person asks for each).
  const QUIET_AFTER = 10,
    QUIET_FIRST = 86400000,
    QUIET_MOST = 7 * 86400000;
  const EMPTY_PAGE = new Set(["not-about", "generic", "no-description"]);
  // Counts one page with nothing usable; true when the family now rests.
  function quietly(family) {
    const now = Date.now();
    const q = (state.quiet_families[family] = {
      run: 0,
      rounds: 0,
      ...asObject(state.quiet_families[family]),
    });
    q.run = (Number(q.run) || 0) + 1;
    q.rounds = Math.max(0, Number(q.rounds) || 0);
    if (q.run < QUIET_AFTER * (q.rounds + 1)) return false;
    q.until = now + Math.min(QUIET_FIRST * 2 ** q.rounds, QUIET_MOST);
    q.since = new Date(now).toISOString();
    q.rounds += 1;
    return true;
  }
  // Families resting just now, for the plan.
  const quietFamilies = (now) =>
    Object.fromEntries(
      Object.entries(state.quiet_families)
        .filter(([, q]) => typeof q?.until === "number" && q.until > now)
        .map(([family, q]) => [family, { quiet: true, until: q.until }]),
    );
  // A page summary that another event of the same source (with another
  // title) also got is the site's general text: it is not used, and is
  // taken back from the event that had it. Numbers and id-like words are
  // left out of the comparison: the same sentence with a changing reference
  // ("reference 1eefa1") is the same text.
  const sameText = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/[\p{L}\p{N}_-]*\p{N}[\p{L}\p{N}_-]*|[\p{L}\p{N}_-]{16,}/gu, "#")
      .replace(/\s+/g, " ")
      .trim();
  function genericSummary(key, summary, listings) {
    const mark = L.hash(sameText(summary)).slice(0, 16);
    const known = (state.generic_summaries[key] = state.generic_summaries[key] || []);
    if (known.includes(mark)) return true;
    // Titles are compared the same way: "Holiday Concert 1" and "Holiday
    // Concert 2" are one series, which may share its text.
    const titles = new Set(listings.map((e) => sameText(e.title)));
    const others = Object.entries(state.enriched).filter(
      ([, x]) =>
        x?.source_key === key &&
        x.data?.summary &&
        sameText(x.data.description) === sameText(summary) &&
        !titles.has(sameText(x.title)),
    );
    if (!others.length) return false;
    known.push(mark);
    if (known.length > 100) known.splice(0, known.length - 100);
    for (const [id, x] of others)
      state.enriched[id] = { ...x, data: undefined, error: "generic" };
    invalidate();
    return true;
  }
  // A source's health in plain words (healing.health), with its event
  // pages' when the page reader waits there or reads them lighter. Never
  // more than "the site asked us to slow down": no answer codes, no hosts.
  function sourceHealth(key, statuses, now = Date.now()) {
    const s = statuses[key];
    const h = healing.health(s, { now, every: collectEveryHours, heal: site.healing, timeZone: site.timezone });
    if (h.state === "waiting" || !pages.readingSettings(s?.enrich) || s?.in_sources === false) return h;
    const fams = new Set(
      [...hostsOfSource(key), pages.hostOf(s?.url), pages.hostOf(s?.feed)].filter(Boolean).map((x) => pages.familyOf(x)),
    );
    let hold = null,
      level = 0;
    for (const [host, x] of Object.entries(state.host_holds))
      if (fams.has(pages.familyOf(host)) && typeof x?.until === "number" && (!hold || x.until < hold.until)) hold = x;
    for (const f of fams) level = Math.max(level, Math.trunc(state.family_pace[f]?.level) || 0);
    const p = healing.pagesHealth(hold, level, { timeZone: site.timezone, now });
    return p ? { ...h, pages: p } : h;
  }
  // The operator is told once (a log line, and the health route) when a
  // source has waited ATTENTION_DAYS after a site asked us to slow down,
  // or needs attention, or a site's event pages have waited that long; and
  // once when it is healthy again. Only the process that reads pages tells
  // (two processes on one data folder do not both).
  const DAY = 86400000;
  function openNotices(now = Date.now()) {
    const statuses = sourceStatuses(),
      open = new Map(),
      healthy = new Set();
    for (const [key, s] of Object.entries(statuses)) {
      if (key.startsWith("_") || !s || typeof s !== "object" || s.in_sources === false) continue;
      const h = healing.health(s, { now, every: collectEveryHours, heal: site.healing, timeZone: site.timezone });
      const since = Date.parse(h.since);
      const name = typeof s.name === "string" && s.name ? s.name : key;
      if (h.state === "healthy" || h.state === "lighter") healthy.add(`source:${key}`);
      if (h.state === "needs-attention")
        open.set(`source:${key}`, { kind: "needs attention", since: h.since, name, text: h.text, detail: s.message || "" });
      else if (h.state === "waiting" && Number.isFinite(since) && now - since >= healing.ATTENTION_DAYS * DAY)
        open.set(`source:${key}`, { kind: "waiting", since: h.since, until: h.until, name, text: h.text, detail: s.message || "" });
    }
    const families = new Set(Object.keys(state.host_holds).map((h) => pages.familyOf(h)));
    for (const [host, hold] of Object.entries(state.host_holds)) {
      const since = Date.parse(hold?.since || hold?.at);
      if (Number.isFinite(since) && now - since >= healing.ATTENTION_DAYS * DAY)
        open.set(`pages:${pages.familyOf(host)}`, {
          kind: "event pages waiting",
          since: new Date(since).toISOString(),
          name: `event pages on ${pages.familyOf(host)}`,
          text: "Event pages paused: the site asked us to slow down.",
          detail: hold.reason || "",
        });
    }
    for (const k of Object.keys(state.operator_notices))
      if (k.startsWith("pages:") && !families.has(k.slice(6))) healthy.add(k);
    return { open, healthy };
  }
  function tellOperator(now = Date.now()) {
    if (reader.elsewhere()) return;
    const { open, healthy } = openNotices(now);
    const iso = new Date(now).toISOString();
    let changed = false;
    for (const [k, n] of open) {
      const told = state.operator_notices[k];
      if (told && !told.healed_at && told.kind === n.kind) continue;
      state.operator_notices[k] = { kind: n.kind, since: n.since, told_at: iso, name: n.name };
      console.error(
        `calendar: operator notice: ${n.name} (${k}) ${n.kind === "waiting" ? "has waited 3 days or more after its site asked us to slow down" : n.kind === "needs attention" ? "needs attention" : "have waited 3 days or more after the site asked us to slow down"} since ${n.since}${n.until ? `; next check ${n.until}` : ""}. ${n.detail}`.trim(),
      );
      changed = true;
    }
    for (const [k, told] of Object.entries(state.operator_notices)) {
      if (open.has(k)) continue;
      if (!told.healed_at && healthy.has(k)) {
        told.healed_at = iso;
        console.error(`calendar: operator notice: ${told.name} (${k}) is healthy again (${told.kind} since ${told.since}).`);
        changed = true;
      } else if (told.healed_at && now - Date.parse(told.healed_at) > 7 * DAY) {
        delete state.operator_notices[k];
        changed = true;
      }
    }
    if (changed) save(false);
  }
  // For an uptime checker and the operator: GET /public/calendar/health.
  // status "stale" (HTTP 503) when the collector is overdue, "attention"
  // when a source needs a person or has waited ATTENTION_DAYS, else "ok".
  function healthReport(now = Date.now()) {
    const statuses = sourceStatuses();
    const run = runRecord();
    const next = Date.parse(run?.next_due_at);
    const overdue = !!options.collectorScript && !!run && !collecting && Number.isFinite(next) && now - next > COLLECTOR_LATE;
    const counts = { healthy: 0, lighter: 0, waiting: 0, retrying: 0, "needs-attention": 0, manual: 0, unknown: 0 };
    let oldest = null;
    for (const [key, name] of setUpSources(statuses)) {
      const h = healing.health(statuses[key], { now, every: collectEveryHours, heal: site.healing, timeZone: site.timezone });
      counts[h.state] = (counts[h.state] || 0) + 1;
      if (h.state === "manual" || h.state === "unknown") continue;
      const checked = statuses[key]?.checked_at || null;
      if (!oldest || (Date.parse(checked) || 0) < (Date.parse(oldest.checked_at) || 0))
        oldest = { key, name, checked_at: checked, state: h.state };
    }
    const { open } = openNotices(now);
    const families = new Set(
      Object.entries(state.host_holds)
        .filter(([, h]) => holdStands(h, now))
        .map(([h]) => pages.familyOf(h)),
    );
    const lighter = Object.values(state.family_pace).filter((f) => f?.level > 0).length;
    const status = overdue ? "stale" : open.size ? "attention" : "ok";
    return {
      status,
      checked_at: new Date(now).toISOString(),
      collector: {
        runs_here: !!options.collectorScript,
        running: !!collecting,
        last_run_started_at: run?.started_at || null,
        last_run_finished_at: run?.finished_at || null,
        next_due_at: run?.next_due_at || null,
        overdue,
        every_hours: collectEveryHours,
        ...(run?.deadline_hit ? { deadline_hit: true } : {}),
      },
      sources: counts,
      oldest_check: oldest,
      pages: {
        reader: reader.mine() ? "this process" : reader.elsewhere() ? "another process" : "not reading",
        families_waiting: families.size,
        families_lighter: lighter,
      },
      notices: [...open.values()].map((n) => `${n.name}: ${n.kind} since ${n.since}. ${n.text}`),
    };
  }
  // For a source whose event pages are read: { pages: { status, ... } }.
  //   "reading"  its pages are read; `held_hosts` lists the sites that
  //              refused when only some of its sites did;
  //   "held"     none is read: a site refused (`http_status`, `since`,
  //              `reason`, `host`), or the collector holds the listing;
  //   "waiting"  its site had trouble answering; pages are tried again
  //              after `until`.
  // The listing's own status is not changed by it.
  function pagesStatus(key, statuses) {
    const s = statuses[key];
    if (!pages.readingSettings(s?.enrich) || s?.in_sources === false) return {};
    const own = state.source_holds[key];
    if (own && sourceHoldStands(own))
      return {
        pages: {
          status: "held",
          http_status: own.status,
          since: own.at,
          reason:
            own.reason || `The site answered HTTP ${own.status} when an event page was read.`,
        },
      };
    const listing = pages.listingState(s);
    if (listing.held)
      return {
        pages: {
          status: "held",
          ...(listing.refused ? { http_status: listing.refused } : {}),
          since: s.attempted_at || null,
          reason: listing.refused
            ? `The site answered HTTP ${listing.refused} when the collector read the listing; its event pages are not read either.`
            : "The collector holds this source's listing; its event pages wait too.",
        },
      };
    const hosts = hostsOfSource(key),
      byFamily = familyHolds(statuses);
    const held = hosts
      .map((host) => [host, byFamily[pages.familyOf(host)]])
      .filter(([, h]) => h);
    const shown = ([host, h]) => ({
      host,
      // Held because another site of its family refused.
      ...(h.host && h.host !== host ? { refused_by: h.host } : {}),
      http_status: h.status,
      since: h.at,
      reason: h.reason || `The site answered HTTP ${h.status} when an event page was read.`,
    });
    if (hosts.length && held.length === hosts.length)
      return { pages: { status: "held", ...shown(held[0]) } };
    const now = Date.now();
    const quiet = hosts.map((host) => state.quiet_families[pages.familyOf(host)]).filter((q) => typeof q?.until === "number" && q.until > now);
    if (hosts.length && quiet.length === hosts.length)
      return {
        pages: {
          status: "quiet",
          until: new Date(Math.min(...quiet.map((q) => q.until))).toISOString(),
          count: Math.max(...quiet.map((q) => Number(q.run) || 0)),
          reason: `The last ${Math.max(...quiet.map((q) => Number(q.run) || 0))} event pages read on its site gave nothing usable (no event data, no description about the event); its pages are tried again later.`,
        },
      };
    const waiting = hosts
      .map((host) => state.page_hosts[host])
      .filter((p) => typeof p?.retry_at === "number" && p.retry_at > now);
    if (hosts.length && waiting.length === hosts.length)
      return {
        pages: {
          status: "waiting",
          until: new Date(Math.min(...waiting.map((p) => p.retry_at))).toISOString(),
          reason: `The site had trouble answering (${waiting[0].trouble || "no answer"}); its event pages are tried again later.`,
        },
      };
    return { pages: { status: "reading", ...(held.length ? { held_hosts: held.map(shown) } : {}) } };
  }
  function read(req, max = 8 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      let bytes = 0,
        s = "";
      req.on("data", (c) => {
        bytes += c.length;
        if (bytes > max) {
          reject(
            Object.assign(new Error("Upload must be smaller than 8 MB."), {
              status: 413,
            }),
          );
          return;
        }
        s += c;
      });
      req.on("end", () => {
        try {
          resolve(JSON.parse(s || "{}"));
        } catch {
          reject(Object.assign(new Error("Invalid request."), { status: 400 }));
        }
      });
      req.on("error", reject);
    });
  }
  function auth(req) {
    const token = String(req.headers.authorization || "").replace(
      /^Bearer /,
      "",
    );
    const account = token && options.getAccount?.(token);
    if (
      !account ||
      typeof account !== "object" ||
      Array.isArray(account) ||
      !Object.keys(account).length
    )
      throw Object.assign(
        new Error(
          "Sign in to publish events or save notification preferences.",
        ),
        { status: 401 },
      );
    return { token, account };
  }
  function pref(token) {
    return (
      state.prefs[token] || {
        follow: [],
        sources: [],
        topics: [],
        digest: false,
        email: false,
        push: false,
        nearby: false,
        ages: [],
        interests: [],
        free: false,
      }
    );
  }
  function selectedFor(e, p) {
    if (!p.nearby && e.locality === "nearby") return false;
    // "Only events explicitly listed as free": a Free read from the
    // description does not count.
    if (
      p.free &&
      (!L.matches(e, { free: true, nearby: true }) ||
        (e.from_description || []).includes("cost"))
    )
      return false;
    const interest =
      !p.interests.length ||
      p.interests.some((w) =>
        `${e.title} ${e.description} ${(e.tags || []).join(" ")}`
          .toLowerCase()
          .includes(w.toLowerCase()),
      );
    const age =
      !p.ages.length ||
      p.ages.some((a) => L.matches(e, { age: String(a), nearby: true }));
    return interest && age;
  }
  function digestEvents(p, now = new Date()) {
    const today = L.day(now),
      d = new Date(today + "T12:00:00Z").getUTCDay();
    const fri = L.addDays(today, (5 - d + 7) % 7),
      sun = L.addDays(fri, 2);
    return all()
      .filter(
        (e) =>
          e.date >= fri &&
          e.date <= sun &&
          e.status === "scheduled" &&
          selectedFor(e, p),
      )
      .sort(
        (a, b) =>
          Number(p.sources.includes(b.source_key)) -
          Number(p.sources.includes(a.source_key)),
      )
      .slice(0, 8);
  }
  async function send(token, p, key, title, body, url) {
    if (state.deliveries[key]) return;
    const account = options.getAccount?.(token);
    if (!account) return;
    state.inbox[token] = [
      ...(state.inbox[token] || []),
      { id: key, title, body, url, at: new Date().toISOString() },
    ].slice(-200);
    const channel = p.email ? "email" : p.push ? "push" : null;
    if (!channel) {
      state.deliveries[key] = {
        at: new Date().toISOString(),
        status: "in-app",
      };
      unsaved = true; // written once, at the end of the delivery pass
      return;
    }
    // Reserve before delivery. Unknown delivery outcomes are not automatically replayed.
    state.deliveries[key] = {
      at: new Date().toISOString(),
      status: "attempting",
    };
    save(false);
    let ok = false;
    try {
      ok = !!(await options.notify?.({
        token,
        account,
        channel,
        title,
        body,
        url,
        unsubscribe:
          base + API + "unsubscribe?token=" + encodeURIComponent(p.unsubscribe),
      }));
    } catch {}
    state.deliveries[key].status = ok ? "sent" : "failed-or-unknown";
    unsaved = true;
  }
  async function deliver(now = new Date()) {
    try {
      await deliverAll(now);
    } finally {
      if (unsaved) {
        unsaved = false;
        save(false);
      }
    }
  }
  async function deliverAll(now) {
    const local = new Intl.DateTimeFormat("en-US", {
      timeZone: L.TZ,
      weekday: "short",
      hour: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const parts = Object.fromEntries(local.map((x) => [x.type, x.value]));
    for (const [token, p] of Object.entries(state.prefs)) {
      for (const c of state.changes) {
        if (Date.parse(c.at) <= Date.parse(p.created_at || now.toISOString()))
          continue;
        const e = get(c.id);
        if (!e) continue;
        if (
          p.follow.includes(e.id) ||
          p.sources.includes(e.source_key) ||
          p.topics.some((t) =>
            `${e.title} ${e.description} ${e.agenda || ""}`
              .toLowerCase()
              .includes(t.toLowerCase()),
          )
        )
          await send(
            token,
            p,
            L.hash(token + c.key),
            e.title +
              (c.fields.every((f) => f.field === "new")
                ? " — new event"
                : " — updated"),
            c.fields
              .map((f) => f.label + ": " + f.before + " → " + f.after)
              .join("\n"),
            base + pagePath + "?event=" + e.id,
          );
      }
      if (p.digest && parts.weekday === "Thu" && Number(parts.hour) >= 16) {
        const events = digestEvents(p, now);
        if (events.length)
          await send(
            token,
            p,
            L.hash(token + "digest" + L.day(now)),
            site.digest_title,
            events
              .map(
                (e) =>
                  `${e.date} ${e.time || "Time not provided"} — ${e.title}\n${base}${pagePath}?event=${e.id}`,
              )
              .join("\n\n"),
            base + pagePath + "?view=weekend",
          );
      }
    }
  }
  // GET search?q=…: a plain question read with the same module as the page.
  // Other filters of GET events (nearby, category, source, free, …) apply
  // too. Never throws: an answer that cannot be worked out is an empty one.
  const SEARCH_LIMIT = 100;
  function searchAnswer(params) {
    const q = String(params.get("q") || "").slice(0, 160);
    const asked = Number.parseInt(params.get("limit"), 10);
    const limit = Math.min(
      SEARCH_LIMIT,
      Number.isInteger(asked) && asked > 0 ? asked : 20,
    );
    const filters = new URLSearchParams(params);
    for (const k of ["q", "limit", "topic"]) filters.delete(k);
    // Answers are kept for a minute, and dropped when the events change.
    const ready = current();
    ready.searches = ready.searches || new Map();
    const key = JSON.stringify([q, limit, filters.toString()]);
    const kept = ready.searches.get(key);
    if (kept && Date.now() - kept.at < 60000) return kept.answer;
    // Nearby towns follow search.nearby; nearby=0 leaves them out and
    // nearby=1 puts them in.
    const nearby =
      params.get("nearby") === "0"
        ? "exclude"
        : params.get("nearby") === "1"
          ? "include"
          : undefined;
    filters.set("nearby", "1");
    try {
      const everything = all();
      const query = search.read(q, {
        now: new Date(),
        timezone: site.timezone,
        settings: site.search,
        events: everything,
      });
      // A question about something (words, or school closings) searches
      // school-calendar entries too; one only about dates follows
      // schooldates like GET events.
      if (query.words.length || query.subjects.length)
        filters.delete("schooldates");
      const fits = L.matcher(filters);
      const pool = everything.filter(fits);
      const found = search.run(query, pool, { limit, nearby });
      const answer = {
        q: query.text,
        label: query.label,
        chips: query.chips.map(({ kind, label, without }) => ({
          kind,
          label,
          without,
        })),
        alternative: query.alternative
          ? { label: query.alternative.label, q: query.alternative.text }
          : null,
        corrections: query.corrections,
        when: found.when,
        relaxed: found.relaxed,
        left_out: found.left_out,
        left_out_nearby: found.left_out_nearby,
        unmatched: found.unmatched,
        note: found.note,
        total: found.total,
        results: found.results.map(({ id, why, more, nearby, tier, status, span }) => ({
          id,
          why,
          more,
          nearby,
          tier,
          status,
          ...(span ? { span } : {}),
        })),
        events: found.results.map((r) => pub(get(r.id))),
      };
      if (meaning) closestInputs.set(answer, { text: q, query, pool, nearby, found });
      if (ready.searches.size >= 200)
        ready.searches.delete(ready.searches.keys().next().value);
      ready.searches.set(key, { at: Date.now(), answer });
      return answer;
    } catch (error) {
      // The question is not logged: it is what a visitor typed.
      console.error(`calendar: search failed (${error?.name || "error"})`);
      return {
        q,
        label: "",
        chips: [],
        alternative: null,
        corrections: [],
        when: [],
        relaxed: null,
        left_out: 0,
        left_out_nearby: 0,
        note: null,
        unmatched: [],
        total: 0,
        results: [],
        events: [],
      };
    }
  }
  // Closest in meaning (docs/meaning.md): with the site's embedder named and
  // nothing in the strict answer's main list, up to three events nearest in
  // meaning inside the question's dates, as `closest` ({ results, events }),
  // apart from the answers: results, total and notes stay as they are. Off,
  // or nothing close: the answer as it is. Never throws. Only for a request
  // with closest=1 (the search route).
  const closestInputs = new WeakMap(); // answer -> what searchAnswer read
  async function closestPart(answer) {
    const asked = meaning && closestInputs.get(answer);
    if (!asked) return answer;
    const list = (await meaning.closest(asked))
      .map((r) => ({ r, e: get(r.id) }))
      .filter((x) => x.e);
    if (!list.length) return answer;
    return {
      ...answer,
      closest: { results: list.map((x) => x.r), events: list.map((x) => pub(x.e)) },
    };
  }
  const escHtml = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
          c
        ],
    );
  const fmtEventDate = (iso) => {
    try {
      return new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      });
    } catch {
      return iso;
    }
  };
  const fmtEventTime = (t) => {
    if (!t || !/^\d{2}:\d{2}$/.test(t)) return "";
    const [h, m] = t.split(":").map(Number);
    return `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""} ${h < 12 ? "am" : "pm"}`;
  };
  function renderEventPage(html, eventId, at = pagePath) {
    const e = eventId ? get(eventId) : null;
    const base = site.base_url;
    const siteName = site.name || "Community Calendar";
    const cleanPath = at === "/" ? "/" : pagePath;
    let title = siteName,
      desc = site.short_name
        ? `Find something to do in ${site.short_name}. Community events, school dates, registration reminders and plans with friends.`
        : "Find something to do nearby. Community events, school dates, registration reminders and plans with friends.",
      extra =
        `\n    <meta property="og:type" content="website" />` +
        `\n    <meta property="og:site_name" content="${escHtml(siteName)}" />` +
        `\n    <meta property="og:title" content="${escHtml(siteName)}" />` +
        `\n    <meta property="og:description" content="${escHtml(desc)}" />` +
        `\n    <meta property="og:url" content="${escHtml(base + cleanPath)}" />` +
        `\n    <meta name="twitter:card" content="summary" />`;
    if (e) {
      const when = [
        fmtEventDate(e.date),
        e.all_day ? "All day" : fmtEventTime(e.time),
      ]
        .filter(Boolean)
        .join(" · ");
      const parts = [
        when,
        e.setting === "online" ? "Online" : e.location,
        e.cost,
        e.description,
      ].filter(Boolean);
      desc = parts.join(" · ").replace(/\s+/g, " ").trim().slice(0, 220);
      title = `${e.title} — ${siteName}`;
      const url = base + cleanPath + "?event=" + encodeURIComponent(e.id);
      const statusMap = {
        canceled: "https://schema.org/EventCancelled",
        postponed: "https://schema.org/EventPostponed",
        scheduled: "https://schema.org/EventScheduled",
      };
      const modeMap = {
        online: "https://schema.org/OnlineEventAttendanceMode",
        hybrid: "https://schema.org/MixedEventAttendanceMode",
      };
      const ld = {
        "@context": "https://schema.org",
        "@type": "Event",
        name: e.title,
        startDate: e.time ? `${e.date}T${e.time}` : e.date,
        ...(e.end_date || e.end_time
          ? {
              endDate: e.end_time
                ? `${e.end_date || e.date}T${e.end_time}`
                : e.end_date,
            }
          : {}),
        eventStatus: statusMap[e.status] || statusMap.scheduled,
        eventAttendanceMode:
          modeMap[e.setting] || "https://schema.org/OfflineEventAttendanceMode",
        ...(e.location ? { location: { "@type": "Place", name: e.location } } : {}),
        ...(e.source ? { organizer: { "@type": "Organization", name: e.source } } : {}),
        ...(e.description ? { description: e.description.slice(0, 500) } : {}),
        url,
      };
      const ldJson = JSON.stringify(ld).replace(/</g, "\\u003c");
      extra =
        `\n    <link rel="canonical" href="${escHtml(url)}" />` +
        `\n    <meta property="og:type" content="article" />` +
        `\n    <meta property="og:site_name" content="${escHtml(siteName)}" />` +
        `\n    <meta property="og:title" content="${escHtml(e.title)}" />` +
        `\n    <meta property="og:description" content="${escHtml(desc)}" />` +
        `\n    <meta property="og:url" content="${escHtml(url)}" />` +
        `\n    <meta name="twitter:card" content="summary" />` +
        `\n    <meta name="twitter:title" content="${escHtml(e.title)}" />` +
        `\n    <meta name="twitter:description" content="${escHtml(desc)}" />` +
        `\n    <script type="application/ld+json">${ldJson}</script>`;
    }
    return html
      .replace(/<title>[^<]*<\/title>/, `<title>${escHtml(title)}</title>`)
      .replace(
        /<meta\s+name="description"[\s\S]*?\/>/,
        `<meta name="description" content="${escHtml(desc)}" />${extra}`,
      );
  }
  const weatherState = { forecastUrl: "", data: null, fetchedAt: 0, inflight: null };
  function weatherIcon(short) {
    const s = String(short || "").toLowerCase();
    if (/thunder|t-storm|lightning/.test(s)) return "storm";
    if (/snow|sleet|flurr|blizzard|ice|freez/.test(s)) return "snow";
    if (/rain|shower|drizzle/.test(s)) return "rain";
    if (/fog|mist|haze/.test(s)) return "fog";
    if (/partly|mostly sunny|mostly clear/.test(s)) return "partly";
    if (/cloud|overcast/.test(s)) return "cloud";
    return "sun";
  }
  async function getWeather() {
    const w = site.weather;
    if (!w || !Number.isFinite(Number(w.lat)) || !Number.isFinite(Number(w.lon)))
      return { enabled: false, days: {} };
    const TTL = 3 * 60 * 60 * 1000;
    if (weatherState.data && Date.now() - weatherState.fetchedAt < TTL)
      return weatherState.data;
    if (weatherState.inflight) return weatherState.inflight;
    weatherState.inflight = (async () => {
      try {
        const headers = {
          "User-Agent": site.user_agent || "CommunityCalendar/1.0",
          Accept: "application/geo+json",
        };
        if (!weatherState.forecastUrl) {
          const lat = Number(w.lat).toFixed(4),
            lon = Number(w.lon).toFixed(4);
          const pr = await fetch(`https://api.weather.gov/points/${lat},${lon}`, {
            headers,
            signal: AbortSignal.timeout(6000),
          });
          if (!pr.ok) throw new Error("points " + pr.status);
          const pj = await pr.json();
          weatherState.forecastUrl = pj?.properties?.forecast || "";
        }
        if (!weatherState.forecastUrl) throw new Error("no forecast url");
        const fr = await fetch(weatherState.forecastUrl, {
          headers,
          signal: AbortSignal.timeout(6000),
        });
        if (!fr.ok) throw new Error("forecast " + fr.status);
        const fj = await fr.json();
        const days = {};
        for (const p of fj?.properties?.periods || []) {
          const d = String(p.startTime || "").slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
          const precip = Number(p.probabilityOfPrecipitation?.value) || 0;
          if (!days[d] || p.isDaytime) {
            days[d] = {
              temp: Number(p.temperature),
              unit: p.temperatureUnit || "F",
              short: String(p.shortForecast || ""),
              icon: weatherIcon(p.shortForecast),
              precip: Math.max(precip, days[d]?.precip || 0),
              daytime: !!p.isDaytime,
            };
          } else if (precip > (days[d].precip || 0)) {
            days[d].precip = precip;
          }
        }
        weatherState.data = {
          enabled: true,
          days,
          fetched_at: new Date().toISOString(),
          attribution: "National Weather Service",
        };
        weatherState.fetchedAt = Date.now();
        return weatherState.data;
      } catch {
        return weatherState.data || { enabled: true, days: {}, unavailable: true };
      } finally {
        weatherState.inflight = null;
      }
    })();
    return weatherState.inflight;
  }
  const PAGE_HTML_FILE = path.join(__dirname, "../../web/calendar/index.html");
  let pageHtmlCache = "";
  function loadPageHtml() {
    if (!pageHtmlCache && fs.existsSync(PAGE_HTML_FILE))
      pageHtmlCache = fs.readFileSync(PAGE_HTML_FILE, "utf8");
    return pageHtmlCache;
  }

  async function handle(req, res) {
    const u = new URL(req.url, "http://localhost");
    if (!u.pathname.startsWith(API)) return false;
    try {
      if (["POST", "PUT", "DELETE"].includes(req.method)) {
        const origin = req.headers.origin;
        if (origin && origin !== base && !options.development)
          throw Object.assign(new Error("Invalid request origin."), {
            status: 403,
          });
        if (req.headers["sec-fetch-site"] === "cross-site")
          throw Object.assign(new Error("Invalid request origin."), {
            status: 403,
          });
        if (
          !u.pathname.endsWith("/unsubscribe") &&
          !String(req.headers["content-type"] || "").startsWith(
            "application/json",
          )
        )
          throw Object.assign(new Error("Use JSON."), { status: 415 });
      }
      const route = u.pathname.slice(API.length),
        isRead = req.method === "GET" || req.method === "HEAD",
        ip = options.clientIp?.(req) || req.socket.remoteAddress || "unknown";
      if (isRead && route === "weather") {
        const data = await getWeather();
        const body = JSON.stringify(data);
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "public, max-age=1800",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(req.method === "HEAD" ? "" : body);
        return true;
      }
      if (isRead && route === "page") {
        const html = loadPageHtml();
        if (!html) {
          json(res, 404, { error: "Page template not found." });
          return true;
        }
        const eventId = u.searchParams.get("event") || "";
        const at =
          u.searchParams.get("path") === "/" ||
          (site.home_url === "/" && !site.page_path)
            ? "/"
            : pagePath;
        const body = renderEventPage(html, eventId, at);
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(req.method === "HEAD" ? "" : body);
        return true;
      }
      if (isRead && (route === "site" || route === "site.js")) {
        // Site wording and settings for the page. site.js is loaded by a
        // script tag so the page has them before it draws anything.
        const data = JSON.stringify(
          publicSite(site, {
            preview_mode: !!options.development,
            notifications: {
              enabled: !!options.notify,
              mode: options.notify ? "host" : "off",
              ...(options.notifications && typeof options.notifications === "object"
                ? options.notifications
                : {}),
            },
          }),
        ).replace(/</g, "\\u003c");
        res.writeHead(200, {
          "Content-Type":
            route === "site"
              ? "application/json; charset=utf-8"
              : "text/javascript; charset=utf-8",
          "Cache-Control": "public,max-age=300",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(
          req.method === "HEAD"
            ? ""
            : route === "site"
              ? data
              : "window.CALENDAR_SITE=" + data + ";",
        );
        return true;
      }
      if (isRead && route === "health") {
        const report = healthReport();
        if (req.method === "HEAD") {
          res.writeHead(report.status === "stale" ? 503 : 200, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          });
          res.end();
        } else json(res, report.status === "stale" ? 503 : 200, report);
        return true;
      }
      if (isRead && route === "events") {
        const { mark: statusesMark, value: statuses } = sourceStatusesInfo();
        const slim = u.searchParams.get("slim") === "1";
        const key = [
          "events",
          u.searchParams.toString(),
          statusesMark,
          state.fetched_at || "",
          state.source_error || "",
          options.development ? "1" : "0",
        ].join("|");
        sendCached(
          req,
          res,
          key,
          () => {
            const allEvents = all();
            let events = allEvents.filter(L.matcher(u.searchParams));
            if (u.searchParams.get("locality") === "nearby")
              events = events.filter((e) => e.locality === "nearby");
            const fromParam = u.searchParams.get("from") || "";
            const today = L.day();
            const curMonth = today.slice(0, 7);
            const nearbyMonths = {};
            let nearbyCount = 0;
            for (const e of allEvents) {
              if (e.locality !== "nearby") continue;
              const end = e.end_date || e.date;
              if (!fromParam || end >= fromParam) nearbyCount++;
              if (e.category === "schools") continue;
              const m1 = e.date.slice(0, 7),
                m2 = end.slice(0, 7);
              if (m2 < curMonth) continue;
              let m = m1 < curMonth ? curMonth : m1;
              while (m <= m2) {
                if (m !== curMonth || end >= today)
                  nearbyMonths[m] = (nearbyMonths[m] || 0) + 1;
                const y = Number(m.slice(0, 4)),
                  mo = Number(m.slice(5, 7));
                m =
                  mo === 12
                    ? `${y + 1}-01`
                    : `${y}-${String(mo + 1).padStart(2, "0")}`;
              }
            }
            // Every organization with events, then those set up with none
            // right now (setUpSources).
            const listed = new Map(allEvents.map((e) => [e.source_key, e.source]));
            for (const [k, name] of setUpSources(statuses))
              if (!listed.has(k)) listed.set(k, name);
            return JSON.stringify({
              events: events.map(slim ? pubSlim : pub),
              has_nearby: allEvents.some((e) => e.locality === "nearby"),
              nearby_count: nearbyCount,
              nearby_months: nearbyMonths,
              sources: [...listed].map(([k, name]) => ({
                key: k,
                name,
                status: statuses[k]?.status || "imported",
                checked_at: statuses[k]?.checked_at || null,
                ...pagesStatus(k, statuses),
                health: sourceHealth(k, statuses),
              })),
              checked_at: state.fetched_at,
              source_error: state.source_error,
              photo_enabled: site.photo_enabled !== false,
              preview_mode: !!options.development,
            });
          },
          "application/json; charset=utf-8",
          "public, max-age=60, stale-while-revalidate=300",
        );
        return true;
      }
      if (req.method === "GET" && route === "search") {
        rate("search:" + ip, 600);
        // `closest` only when asked (closest=1, as the page asks): no other
        // request ever waits for the embedder. The answer is the same.
        const wantsClosest = u.searchParams.get("closest") === "1";
        u.searchParams.delete("closest");
        const answer = searchAnswer(u.searchParams);
        json(res, 200, wantsClosest ? await closestPart(answer) : answer);
        return true;
      }
      if (isRead && (route === "event.ics" || route === "feed.ics")) {
        const e = route === "event.ics" ? get(u.searchParams.get("id")) : null;
        if (route === "event.ics" && !e)
          throw Object.assign(new Error("Event not found."), { status: 404 });
        const { mark: statusesMark, value: statuses } = sourceStatusesInfo();
        const kind =
          u.searchParams.get("kind") === "registration"
            ? "registration"
            : "event";
        const key = [
          route,
          u.searchParams.toString(),
          route === "feed.ics" ? statusesMark : "",
        ].join("|");
        sendCached(
          req,
          res,
          key,
          () => {
            const fits = e ? null : L.matcher(u.searchParams);
            const events = e
              ? [e]
              : all().filter(
                  (ev) =>
                    fits(ev) &&
                    (kind === "event" ||
                      ev.registration_deadline ||
                      ev.registration_opens),
                );
            // A feed is named for what it holds (organizations by name).
            let feedOpts = {};
            if (!e) {
              const names = new Map();
              for (const x of all())
                if (x.source_key && !names.has(x.source_key))
                  names.set(x.source_key, x.source);
              for (const [k, name] of setUpSources(statuses))
                if (!names.has(k)) names.set(k, name);
              feedOpts = { feed: true, name: L.feedName(u.searchParams, names) };
            }
            return L.ics(events, base, kind, feedOpts);
          },
          "text/calendar; charset=utf-8",
          "public, max-age=300, stale-while-revalidate=600",
          {
            "Content-Disposition":
              route === "event.ics"
                ? 'attachment; filename="event.ics"'
                : 'inline; filename="calendar.ics"',
          },
        );
        return true;
      }
      if (isRead && route === "event") {
        const e = get(u.searchParams.get("id"));
        if (!e)
          throw Object.assign(new Error("Event not found."), { status: 404 });
        if (req.method === "HEAD") {
          res.writeHead(200, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          });
          res.end();
        } else json(res, 200, pub(e));
        return true;
      }
      if (req.method === "GET" && route === "plan") {
        const planId = u.searchParams.get("id") || "";
        const p = Object.hasOwn(state.plans, planId)
          ? state.plans[planId]
          : null;
        if (!p)
          throw Object.assign(new Error("This plan was not found."), {
            status: 404,
          });
        json(res, 200, {
          ...p,
          events: p.ids.map(get).filter(Boolean).map(pub),
        });
        return true;
      }
      if (req.method === "POST" && route === "plan") {
        rate("plan:" + ip, 20);
        const body = await read(req, 20000),
          ids = [...new Set(body.ids || [])];
        if (!ids.length || ids.length > 30 || ids.some((i) => !get(i)))
          throw new Error("Choose between 1 and 30 events.");
        const token = L.id();
        state.plans[token] = {
          ids,
          title: L.text(body.title || site.plan_title, 120),
          created_at: new Date().toISOString(),
        };
        save(false);
        json(res, 201, { id: token, url: base + pagePath + "?plan=" + token });
        return true;
      }
      if (route === "unsubscribe" && ["GET", "POST"].includes(req.method)) {
        const p = Object.values(state.prefs).find(
          (p) => p.unsubscribe && p.unsubscribe === u.searchParams.get("token"),
        );
        if (!p) throw new Error("This unsubscribe link is invalid.");
        if (req.method === "POST") {
          p.email = false;
          p.push = false;
          p.digest = false;
          save();
          json(res, 200, { ok: true });
        } else {
          // This page carries its own small script; allow exactly that one.
          const nonce = L.id();
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'`,
          });
          res.end(
            '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Calendar alerts</title><body><h1>Stop calendar alerts?</h1><p>This stops calendar emails and push messages, including the weekend digest. Nothing else in your account changes.</p><button id="stop">Stop calendar alerts</button><p id="result" role="status"></p><script nonce="' +
              nonce +
              '">document.getElementById("stop").onclick=async()=>{const r=await fetch(location.href,{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});document.getElementById("result").textContent=r.ok?"Calendar alerts are off.":"Please try again.";};</script></body></html>',
          );
        }
        return true;
      }
      const { token, account } = auth(req);
      if (req.method === "GET" && route === "mine") {
        const isAdmin = !!options.isAdmin?.(token);
        json(res, 200, {
          events: all()
            .filter((e) => owner(e, token))
            .map(pub),
          preferences: pref(token),
          name: account.name || "",
          admin: isAdmin,
          inbox: state.inbox[token] || [],
          corrections: isAdmin
            ? state.corrections.map(({ account, ...c }) => c)
            : undefined,
          organizer_claims: isAdmin
            ? state.organizer_claims.map(({ account, ...c }) => c)
            : undefined,
        });
        return true;
      }
      if (req.method === "POST" && route === "preferences") {
        const b = await read(req, 20000),
          p = pref(token),
          next = { ...p };
        for (const k of ["digest", "email", "push", "nearby", "free"])
          if (k in b) next[k] = b[k] === true;
        for (const k of ["follow", "sources", "topics", "interests"])
          if (k in b) {
            if (!Array.isArray(b[k])) throw new Error("Invalid preferences.");
            next[k] = [...new Set(b[k].map((v) => L.text(v, 120)))].slice(
              0,
              100,
            );
          }
        if ("ages" in b)
          next.ages = (Array.isArray(b.ages) ? b.ages : [])
            .map(Number)
            .filter((n) => Number.isInteger(n) && n >= 0 && n <= 120)
            .slice(0, 12);
        if (
          next.email &&
          !(
            account.emailVerified ||
            (account.verified && account.channel === "email")
          )
        )
          throw new Error("Verify an email address in your account first.");
        if (next.push && !account.devices?.length)
          throw new Error(
            "Turn on notifications for this device in your account first.",
          );
        next.created_at = p.created_at || new Date().toISOString();
        next.unsubscribe = p.unsubscribe || L.id();
        state.prefs[token] = next;
        save();
        json(res, 200, next);
        return true;
      }
      if (req.method === "POST" && route === "extract") {
        if (site.photo_enabled === false)
          throw Object.assign(
            new Error("Reading photos and links is turned off on this site."),
            { status: 403 },
          );
        rate("extract:" + token, 15, 86400000);
        rate("extract-ip:" + ip, 30, 86400000);
        const b = await read(req);
        let result;
        if (b.url) {
          const page = await readLink(b.url);
          const structured = S.structured(page.body, page.url);
          result = structured
            ? { events: [structured], questions: [] }
            : extract.fromText(S.plain(page.body));
          result.events = result.events.map((e) => ({ ...e, url: page.url }));
        } else {
          const m = String(b.image || "").match(
            /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/,
          );
          if (!m) throw new Error("Choose a JPEG, PNG or WebP photo.");
          const buf = Buffer.from(m[2], "base64");
          if (buf.length > 5 * 1024 * 1024)
            throw new Error("Choose a photo smaller than 5 MB.");
          const valid =
            m[1] === "image/jpeg"
              ? buf[0] === 255 && buf[1] === 216
              : m[1] === "image/png"
                ? buf
                    .subarray(0, 8)
                    .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
                : buf.subarray(0, 4).toString() === "RIFF" &&
                  buf.subarray(8, 12).toString() === "WEBP";
          if (!valid) throw new Error("This file is not a supported photo.");
          result = await extract.fromImage(buf);
        }
        json(res, 200, { ...result, requires_confirmation: true });
        return true;
      }
      if (req.method === "POST" && route === "events") {
        rate("create:" + token, 30, 86400000);
        const b = await read(req, 100000);
        if (b.confirmed !== true)
          throw new Error("Check the event details before publishing.");
        const input = L.validate(b.event || {});
        if (input.date < L.day())
          throw new Error("Choose today or a future date.");
        if (input.date > L.addDays(L.day(), 730))
          throw new Error("Choose a date within the next two years.");
        const duplicates = all().filter(
          (e) =>
            e.date === input.date &&
            e.title.toLowerCase() === input.title.toLowerCase() &&
            e.status !== "canceled",
        );
        if (duplicates.length && !b.allow_duplicate) {
          json(res, 409, {
            error: "This event may already be listed.",
            duplicates: duplicates.map(pub),
          });
          return true;
        }
        const count = b.repeat?.count ? Number(b.repeat.count) : 1,
          interval =
            b.repeat?.interval === "daily"
              ? 1
              : b.repeat?.interval === "biweekly"
                ? 14
                : 7;
        if (!Number.isInteger(count) || count < 1 || count > 52)
          throw new Error("A series can have 1–52 sessions.");
        const series = L.id(),
          created = [];
        for (let i = 0; i < count; i++) {
          const event = {
            ...input,
            id: L.id(),
            date: L.addDays(input.date, i * interval),
            end_date: L.addDays(input.end_date, i * interval),
            owner: token,
            series_id: count > 1 ? series : null,
            source: input.organizer || account.name || "Community submission",
            source_key: "community",
            checked_at: new Date().toISOString(),
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            sequence: 0,
          };
          state.events[event.id] = event;
          created.push(event);
        }
        for (const e of created) changes(null, e);
        save();
        deliver().catch(() => {});
        json(res, 201, { events: created.map(pub) });
        return true;
      }
      if (req.method === "PUT" && route === "event") {
        const b = await read(req, 100000),
          e = get(b.id);
        if (!e)
          throw Object.assign(new Error("Event not found."), { status: 404 });
        if (!owner(e, token))
          throw Object.assign(
            new Error(
              "Only the event owner or a verified organizer can change this listing. Use Suggest a correction.",
            ),
            { status: 403 },
          );
        if (b.confirmed !== true)
          throw new Error("Check the changes before saving.");
        // Store what the person set. The form also shows values read from
        // the description or a source default; one left as it was is not the
        // person's and is not stored. A field a person sets is theirs: it is
        // no longer filled from the description or a default.
        const input = L.validate(b.event),
          same = (k) =>
            JSON.stringify(input[k] ?? null) === JSON.stringify(e[k] ?? null),
          inferred = new Set(
            (e.from_description || []).flatMap((f) =>
              f === "ages" ? ["ages", "age_min", "age_max"] : [f],
            ),
          );
        // A person who clears a value read from the description, or takes
        // away a topic read from it, says the description is wrong there:
        // it is listed in not_inferred and not filled again (facts.js).
        const sent = b.event || {},
          no = new Set(
            "not_inferred" in sent ? input.not_inferred : e.not_inferred || [],
          ),
          empty = (v) =>
            v == null ||
            v === "" ||
            v === "unknown" ||
            (Array.isArray(v) && !v.length);
        for (const f of ["cost", "registration", "setting", "online_url", "ages"])
          if (f in sent && inferred.has(f) && !same(f) && empty(input[f]))
            no.add(f);
        const readTags = new Set(e.tags_from_description || []);
        if ("tags" in sent && readTags.size) {
          const kept = new Set(input.tags.map((t) => t.toLowerCase()));
          for (const t of readTags) if (!kept.has(t)) no.add("tags:" + t);
          // Topics read from the description stay the description's.
          if (!same("tags"))
            input.tags = input.tags.filter(
              (t) => !readTags.has(t.toLowerCase()),
            );
        }
        if (no.size || e.not_inferred) input.not_inferred = L.notInferred([...no]);
        else delete input.not_inferred;
        for (const k of Object.keys(input))
          if (state.events[e.id] ? inferred.has(k) && same(k) : same(k))
            delete input[k];
        const stamp = {
          updated_at: new Date().toISOString(),
          checked_at: new Date().toISOString(),
          sequence: (e.sequence || 0) + 1,
        };
        if (state.events[e.id])
          state.events[e.id] = { ...state.events[e.id], ...input, ...stamp };
        else
          state.overrides[e.id] = {
            ...(state.overrides[e.id] || {}),
            ...input,
            ...stamp,
          };
        invalidate();
        const after = get(e.id);
        changes(e, after);
        save();
        deliver().catch(() => {});
        json(res, 200, pub(after));
        return true;
      }
      if (req.method === "POST" && route === "correction") {
        rate("correct:" + token, 10);
        const b = await read(req, 10000);
        if (!get(b.id) || L.text(b.message).length < 10)
          throw new Error(
            "Describe the correction and include an organizer source.",
          );
        state.corrections.push({
          id: L.id(),
          event_id: b.id,
          message: L.text(b.message, 2000),
          source_url: L.safeURL(b.url),
          account: token,
          at: new Date().toISOString(),
          status: "open",
        });
        save();
        json(res, 201, { ok: true });
        return true;
      }
      if (req.method === "POST" && route === "claim-organization") {
        rate("claim:" + token, 3, 86400000);
        const b = await read(req, 10000);
        if (
          b.source === "community" ||
          !all().some((e) => e.source_key === b.source) ||
          !L.safeURL(b.proof)
        )
          throw new Error(
            "Choose an organization and provide a public link showing your role.",
          );
        state.organizer_claims.push({
          id: L.id(),
          account: token,
          name: L.text(account.name, 120),
          source: b.source,
          proof: L.safeURL(b.proof),
          note: L.text(b.note, 1000),
          status: "pending",
          at: new Date().toISOString(),
        });
        save();
        json(res, 201, { ok: true });
        return true;
      }
      if (req.method === "POST" && route === "verify-organizer") {
        if (!options.isAdmin?.(token))
          throw Object.assign(new Error("Administrator access required."), {
            status: 403,
          });
        const b = await read(req, 20000),
          claim = state.organizer_claims.find((c) => c.id === b.id);
        if (
          !claim ||
          claim.status !== "pending" ||
          !options.getAccount?.(claim.account)
        )
          throw new Error("Claim not found.");
        claim.status = b.approve === true ? "approved" : "declined";
        if (b.approve === true)
          state.organizations[claim.source] = claim.account;
        save();
        json(res, 200, { ok: true });
        return true;
      }
      if (req.method === "POST" && route === "resolve-correction") {
        if (!options.isAdmin?.(token))
          throw Object.assign(new Error("Administrator access required."), {
            status: 403,
          });
        const b = await read(req, 10000),
          c = state.corrections.find((c) => c.id === b.id);
        if (!c) throw new Error("Correction not found.");
        c.status = "resolved";
        save();
        json(res, 200, { ok: true });
        return true;
      }
      if (
        (req.method === "GET" || req.method === "POST") &&
        route === "digest-preview"
      ) {
        let previewPref = pref(token);
        if (req.method === "POST") {
          const b = await read(req, 10000);
          previewPref = {
            ...previewPref,
            ...(Array.isArray(b.interests)
              ? { interests: b.interests.slice(0, 20).map((s) => String(s).trim().slice(0, 40)).filter(Boolean) }
              : {}),
            ...(Array.isArray(b.ages)
              ? { ages: b.ages.slice(0, 10).map(Number).filter((n) => Number.isFinite(n) && n >= 0 && n <= 120) }
              : {}),
            ...(typeof b.free === "boolean" ? { free: b.free } : {}),
            ...(typeof b.nearby === "boolean" ? { nearby: b.nearby } : {}),
          };
        }
        json(res, 200, {
          events: digestEvents(previewPref).map(pub),
          schedule: "Thursday, 4 p.m. " + site.timezone_label,
        });
        return true;
      }
      json(res, 404, { error: "Not found." });
      return true;
    } catch (e) {
      // Errors raised on purpose are plain Error objects with a sentence for
      // the visitor. Anything else is a bug: say so without the details.
      const internal = e.constructor !== Error;
      json(res, internal ? 500 : e.status || 400, {
        error:
          (!internal && e.message) || "Something went wrong. Please try again.",
      });
      return true;
    }
  }
  // The collector. It reads each source when that source's own time has
  // come (its interval since its last attempt, or the end of a wait after a
  // site asked us to slow down), decided from what it saved, and writes
  // when anything is next due (pipeline-run.json). This process starts it
  // then (looked at every 15 minutes), when it has never run, or when the
  // sources file changed after its last run; never just because this
  // process started. A run past collectorLimitMs is stopped, with its
  // readers.
  const COLLECTOR_LIMIT = Number(options.collectorLimitMs) > 0 ? Number(options.collectorLimitMs) : 70 * 60000;
  const COLLECTOR_LATE = 90 * 60000; // the health check calls it overdue then
  function runRecord() {
    try {
      const run = JSON.parse(fs.readFileSync(path.join(dir, "pipeline-run.json"), "utf8"));
      return run && typeof run === "object" && !Array.isArray(run) ? run : null;
    } catch {
      return null;
    }
  }
  function collectorDue(now = Date.now()) {
    const run = runRecord();
    const started = Date.parse(run?.started_at);
    if (!Number.isFinite(started)) return "never run";
    const next = Date.parse(run.next_due_at);
    if (Number.isFinite(next) && next <= now) return "due";
    if (options.sourcesFile)
      try {
        if (fs.statSync(options.sourcesFile).mtimeMs > started) return "sources changed";
      } catch {}
    if (Number(run.every_hours) !== collectEveryHours) return "interval changed";
    return null;
  }
  function collect({ force = false } = {}) {
    if (collecting || !options.collectorScript) return null;
    const why = force ? "asked" : collectorDue();
    if (!why) return null;
    const args = [options.collectorScript, "--data", dir];
    if (options.sourcesFile) args.push("--sources", options.sourcesFile);
    const run = { started: Date.now(), why, done: null };
    let p;
    try {
      p = spawn(options.python || "python3", args, {
        detached: true, // its own process group: stopped with its readers
        stdio: ["ignore", "ignore", "pipe"],
        env: {
          ...process.env,
          OMP_THREAD_LIMIT: "1",
          // The collector uses the same clock, identity and schedule as the site.
          CALENDAR_TIMEZONE: site.timezone,
          CALENDAR_USER_AGENT: site.user_agent,
          CALENDAR_COLLECT_EVERY_HOURS: String(collectEveryHours),
          CALENDAR_HEALING: JSON.stringify(site.healing),
        },
      });
    } catch (error) {
      console.error(`calendar: the collector could not start (${error?.code || error?.message || "error"})`);
      return null;
    }
    collecting = run;
    let said = "";
    p.stderr.on("data", (chunk) => {
      said = (said + chunk).slice(-4000);
    });
    const stop = (signal) => {
      try {
        process.kill(-p.pid, signal);
      } catch {
        try {
          p.kill(signal);
        } catch {}
      }
    };
    const limit = setTimeout(() => {
      run.stopped = true;
      console.error(
        `calendar: the collector ran past ${Math.round(COLLECTOR_LIMIT / 60000)} minutes and was stopped. Its unfinished read counts as an attempt; nothing is read before it is due.`,
      );
      stop("SIGTERM");
      setTimeout(() => stop("SIGKILL"), 10000).unref();
    }, COLLECTOR_LIMIT);
    limit.unref();
    run.done = new Promise((resolve) => {
      let ended = false;
      const end = (code, signal, error) => {
        if (ended) return;
        ended = true;
        clearTimeout(limit);
        collecting = null;
        if (error) console.error(`calendar: the collector could not start (${error.code || error.message})`);
        else if (code !== 0 && !run.stopped) {
          const last = said.trim().split("\n").filter(Boolean).pop() || "no message";
          console.error(`calendar: the collector stopped with ${code === null ? "signal " + signal : "exit code " + code}: ${last}`);
        }
        resolve({ code, signal });
        refresh()
          .catch(() => {})
          .finally(() => tellOperator());
      };
      p.on("error", (error) => end(null, null, error));
      p.on("close", (code, signal) => end(code, signal));
    });
    return run;
  }
  function start() {
    if (timer) return;
    const tick = () => {
      refresh()
        .catch(() => {})
        .finally(() => tellOperator());
      collect();
    };
    setTimeout(tick, 5000).unref();
    timer = setInterval(tick, 15 * 60000);
    timer.unref();
    reader.watch();
  }
  return {
    handle,
    refresh,
    deliver,
    start,
    stop() {
      clearInterval(timer);
      reader.release();
      meaning?.stop();
    },
    // Closest in meaning's background work (tests): null when off.
    meaning,
    // The collector's schedule, the health report and the operator's
    // notices (the server's timer calls these; tests call them directly).
    collect,
    collectorDue,
    health: healthReport,
    sourceHealth: (key) => sourceHealth(key, sourceStatuses()),
    tellOperator,
    all,
    upcoming,
    instant: L.instant,
    get,
    renderEventPage,
    getWeather,
    state,
    pub,
    digestEvents,
    site,
  };
}
module.exports = { createCalendar };
