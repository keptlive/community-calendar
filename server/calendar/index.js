"use strict";
const fs = require("node:fs"),
  path = require("node:path");
const { spawn } = require("node:child_process");
const lib = require("./lib"),
  sources = require("./sources");
const { loadSite, publicSite } = require("./site");
const extract = require("./local-extract");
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
//   collectorScript, python   run the collector on a timer (optional)
//   sourcesFile   sources list handed to the collector (optional)
//   feed          URL of a ready-made events JSON instead of the local file
//   development   relaxes the same-origin check for local previews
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
  const collectEvery = (Number(options.collectEveryHours) || 6) * 3600000;
  const limits = new Map();
  let refreshing = null,
    timer = null,
    collecting = false,
    lastCollection = 0;
  state.versions = state.versions || {};
  state.inbox = state.inbox || {};
  state.organizer_claims = state.organizer_claims || [];
  state.source_holds = state.source_holds || {};
  // The merged, sorted list of events is asked for on every request, so it
  // is built once and kept until something it depends on changes.
  let view = null,
    unsaved = false;
  function invalidate() {
    view = null;
  }
  // eventsChanged = false for writes that cannot alter an event (deliveries,
  // preferences, plans), so the view survives them.
  function save(eventsChanged = true) {
    if (eventsChanged) invalidate();
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  // Written by the collector: one entry per configured source.
  function sourceStatuses() {
    try {
      return JSON.parse(
        fs.readFileSync(path.join(dir, "pipeline-sources.json"), "utf8"),
      );
    } catch {
      return {};
    }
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
    if (ready.byId.get(e.id) !== e) return prepare(e);
    if (!ready.published.has(e.id)) ready.published.set(e.id, prepare(e));
    return ready.published.get(e.id);
  }
  function prepare(e) {
    const { owner, ...out } = e;
    return {
      ...out,
      google_url: link(() => L.google(e, base)),
      registration_google_url:
        e.registration_deadline || e.registration_opens
          ? link(() => L.google(e, base, "registration"))
          : null,
      ics_url: API + "event.ics?id=" + encodeURIComponent(e.id),
      event_url: base + "/calendar?event=" + e.id,
      changes: (current().changed.get(e.id) || []).slice(-10).reverse(),
    };
  }
  function current() {
    if (view) return view;
    const source = state.cache.map((e) => ({
      ...e,
      ...state.enriched[e.id]?.data,
      ...state.overrides[e.id],
      id: e.id,
      source: e.source,
      source_key: e.source_key,
    }));
    const list = [...source, ...Object.values(state.events)]
      .filter((e) => L.dateOnly(e.date))
      .map((e) => L.normalize({ ...e, ...state.versions[e.id] }))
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
    };
    return view;
  }
  function all() {
    return current().list;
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
          source: after.url || base + "/calendar?event=" + after.id,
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
    };
    const changed = Object.entries(labels).filter(([k]) => {
      if (
        ["registration", "setting"].includes(k) &&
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
      source: after.url || base + "/calendar?event=" + after.id,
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
  async function refresh({ enrich = true } = {}) {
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
          incoming = new Set(data.map((e) => String(e.id)));
        const retained = state.cache
          .filter(
            (e) =>
              !incoming.has(String(e.id)) &&
              !forgotten.has(e.source_key) &&
              e.date >= L.addDays(L.day(), -90),
          )
          .map((e) => ({
            ...e,
            source_note:
              "Not in the latest source feed. Confirm details with the organizer.",
          }));
        state.cache = [...data.map((e) => L.normalize(e)), ...retained];
        invalidate();
        state.fetched_at = now;
        state.source_error = null;
        for (const e of all()) changes(previous.get(e.id), e);
        save();
      } catch {
        state.source_error =
          "The source could not be refreshed. Showing the last successful update.";
        save();
      }
      if (enrich) {
        // Sources marked "enrich": true have one page per event. Read up to
        // 20 of those pages per pass for the facts a listing leaves out.
        const today = L.day(),
          statuses = sourceStatuses();
        // "collect.py --retry-held" also lifts a hold set here.
        for (const [key, hold] of Object.entries(state.source_holds))
          if (statuses[key]?.holds_cleared_at > hold.at)
            delete state.source_holds[key];
        const candidates = all()
          .filter(
            (e) =>
              !state.source_holds[e.source_key] &&
              statuses[e.source_key]?.enrich === true &&
              e.date >= today &&
              e.date <= L.addDays(today, 45) &&
              /^https:\/\//.test(e.url) &&
              (!state.enriched[e.id] ||
                Date.now() - Date.parse(state.enriched[e.id].attempted_at) >
                  86400000),
          )
          .slice(0, 20);
        for (const e of candidates) {
          try {
            const page = await S.fetchPage(e.url);
            const parsed = S.structured(page.body, page.url);
            if (!parsed) throw new Error("Missing structured event");
            const now = new Date().toISOString();
            const data = { ...parsed, checked_at: now };
            delete data.source_excerpt;
            // Source-local timed fields take precedence; missing facts never become invented defaults.
            for (const k of [
              "title",
              "date",
              "time",
              "end_time",
              "end_date",
              "description",
              "location",
            ])
              if (!data[k]) delete data[k];
            const before = get(e.id),
              hadOriginal = !!state.enriched[e.id]?.data;
            state.enriched[e.id] = { data, attempted_at: now };
            invalidate();
            if (hadOriginal) changes(before, get(e.id));
            save();
          } catch (err) {
            state.enriched[e.id] = {
              ...state.enriched[e.id],
              attempted_at: new Date().toISOString(),
              error: true,
            };
            if ([401, 403, 429].includes(err.sourceStatus)) {
              state.source_holds[e.source_key] = {
                status: err.sourceStatus,
                at: new Date().toISOString(),
              };
              save();
              break;
            }
            save();
          }
        }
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
    if (p.free && !L.matches(e, { free: true, nearby: true })) return false;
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
            base + "/calendar?event=" + e.id,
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
                  `${e.date} ${e.time || "Time not provided"} — ${e.title}\n${base}/calendar?event=${e.id}`,
              )
              .join("\n\n"),
            base + "/calendar?view=weekend",
          );
      }
    }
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
        ip = options.clientIp?.(req) || req.socket.remoteAddress || "unknown";
      if (req.method === "GET" && (route === "site" || route === "site.js")) {
        // Site wording and settings for the page. site.js is loaded by a
        // script tag so the page has them before it draws anything.
        const data = JSON.stringify(
          publicSite(site, { preview_mode: !!options.development }),
        ).replace(/</g, "\\u003c");
        res.writeHead(200, {
          "Content-Type":
            route === "site"
              ? "application/json; charset=utf-8"
              : "text/javascript; charset=utf-8",
          "Cache-Control": "public,max-age=300",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(route === "site" ? data : "window.CALENDAR_SITE=" + data + ";");
        return true;
      }
      if (req.method === "GET" && route === "events") {
        const statuses = sourceStatuses();
        const events = all().filter((e) => L.matches(e, u.searchParams));
        json(res, 200, {
          events: events.map(pub),
          sources: [
            ...new Map(
              all().map((e) => [
                e.source_key,
                {
                  key: e.source_key,
                  name: e.source,
                  status: state.source_holds[e.source_key]
                    ? "held"
                    : statuses[e.source_key]?.status || "imported",
                  checked_at: statuses[e.source_key]?.checked_at || null,
                },
              ]),
            ).values(),
          ],
          checked_at: state.fetched_at,
          source_error: state.source_error,
          photo_enabled: site.photo_enabled !== false,
          preview_mode: !!options.development,
        });
        return true;
      }
      if (
        req.method === "GET" &&
        (route === "event.ics" || route === "feed.ics")
      ) {
        const e = route === "event.ics" ? get(u.searchParams.get("id")) : null;
        if (route === "event.ics" && !e)
          throw Object.assign(new Error("Event not found."), { status: 404 });
        const kind =
          u.searchParams.get("kind") === "registration"
            ? "registration"
            : "event";
        const events = e
          ? [e]
          : all().filter(
              (e) =>
                L.matches(e, u.searchParams) &&
                (kind === "event" ||
                  e.registration_deadline ||
                  e.registration_opens),
            );
        const data = L.ics(events, base, kind);
        res.writeHead(200, {
          "Content-Type": "text/calendar; charset=utf-8",
          "Content-Disposition":
            route === "event.ics"
              ? 'attachment; filename="event.ics"'
              : 'inline; filename="calendar.ics"',
          "Cache-Control": "public,max-age=300",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(data);
        return true;
      }
      if (req.method === "GET" && route === "event") {
        const e = get(u.searchParams.get("id"));
        if (!e)
          throw Object.assign(new Error("Event not found."), { status: 404 });
        json(res, 200, pub(e));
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
        json(res, 201, { id: token, url: base + "/calendar?plan=" + token });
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
          const page = await S.fetchPage(b.url);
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
        const updated = {
          ...e,
          ...L.validate(b.event),
          updated_at: new Date().toISOString(),
          checked_at: new Date().toISOString(),
          sequence: (e.sequence || 0) + 1,
        };
        if (state.events[e.id]) state.events[e.id] = updated;
        else state.overrides[e.id] = updated;
        changes(e, updated);
        save();
        deliver().catch(() => {});
        json(res, 200, pub(updated));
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
      if (req.method === "GET" && route === "digest-preview") {
        json(res, 200, {
          events: digestEvents(pref(token)).map(pub),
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
  function collect() {
    if (
      collecting ||
      !options.collectorScript ||
      Date.now() - lastCollection < collectEvery
    )
      return;
    collecting = true;
    lastCollection = Date.now();
    const args = [options.collectorScript, "--data", dir];
    if (options.sourcesFile) args.push("--sources", options.sourcesFile);
    const p = spawn(options.python || "python3", args, {
      stdio: ["ignore", "ignore", "ignore"],
      env: {
        ...process.env,
        OMP_THREAD_LIMIT: "1",
        // The collector uses the same clock and identity as the site.
        CALENDAR_TIMEZONE: site.timezone,
        CALENDAR_USER_AGENT: site.user_agent,
      },
    });
    p.on("error", () => {
      collecting = false;
    });
    p.on("close", () => {
      collecting = false;
      refresh().catch(() => {});
    });
  }
  function start() {
    if (timer) return;
    setTimeout(() => {
      refresh().catch(() => {});
      collect();
    }, 5000).unref();
    timer = setInterval(() => {
      refresh().catch(() => {});
      collect();
    }, 15 * 60000);
    timer.unref();
  }
  return {
    handle,
    refresh,
    deliver,
    start,
    stop() {
      clearInterval(timer);
    },
    all,
    get,
    state,
    pub,
    digestEvents,
    site,
  };
}
module.exports = { createCalendar };
