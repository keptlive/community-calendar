#!/usr/bin/env node
"use strict";
// Standalone server: the calendar page, its API and the collector, in one
// process. Put a TLS proxy (nginx, Caddy) in front for a public site; see
// docs/deployment.md.
//
//   node server.js           production settings
//   node server.js --dev     local preview: test member at /dev, no origin check
//   node server.js --demo    preview with made-up events, in its own folder
//                            (./demo-data), so it never mixes with real data
//
// Environment (all optional):
//   PORT, HOST               where to listen (default 127.0.0.1:4873)
//   CALENDAR_DATA_DIR        private data folder (default ./data)
//   CALENDAR_SITE_CONFIG     site config (default config/site.json)
//   CALENDAR_SOURCES_FILE    sources list (default config/sources.json)
//   CALENDAR_BASE_URL        public origin, overrides the site config
//   CALENDAR_PYTHON          Python for the collector (default .venv or python3)
//   CALENDAR_COLLECT=0       do not run the collector from this process
//   CALENDAR_TRUST_PROXY=1   take the visitor's address from X-Forwarded-For
//   CALENDAR_NOTIFY_MODULE   where community-notify is installed, when the site
//                            config has a "notify" section (default: the
//                            package name, community-notify)
//   MAILGUN_API_KEY          the email key for that module
const http = require("node:http");
const zlib = require("node:zlib");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { createCalendar } = require("./server/calendar");
const { loadSite } = require("./server/calendar/site");
const pageSettings = require("./server/calendar/page");
const { createAccounts } = require("./server/accounts");

const ROOT = __dirname;
const WEB = path.join(ROOT, "web");
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};
const SECURITY = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  // Inline style attributes are used by the page; scripts are files only.
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; " +
    "script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

// The preview account. Its token is public knowledge, so it exists only in the
// memory of a server started with --dev and is never written to the accounts
// file, where a real server sharing the folder would pick it up.
const DEV_TOKEN = "dev-test-member-token";
const DEV_ACCOUNT = { name: "Test Member", admin: true };

function firstFile(...files) {
  return files.find((f) => f && fs.existsSync(f));
}

// Member accounts, email and phone notifications come from the optional
// community-notify module when the site config has a "notify" section.
// Without one, the server uses its own invite-link accounts.
function createMembers(site, dir, trustProxy) {
  if (!site.notify) return null;
  const name = process.env.CALENDAR_NOTIFY_MODULE || "community-notify";
  let createNotify;
  try {
    ({ createNotify } = require(name));
  } catch {
    throw new Error(
      `The site config has a "notify" section, but the community-notify module was not found ("${name}"). ` +
        "Install it, or set CALENDAR_NOTIFY_MODULE to the folder it is in.",
    );
  }
  const settings = { ...site.notify };
  // The email key stays in the environment, not in the config file.
  if (settings.mail?.mailgun)
    settings.mail = {
      ...settings.mail,
      mailgun: {
        apiKey: process.env.MAILGUN_API_KEY,
        ...settings.mail.mailgun,
      },
    };
  return createNotify({
    siteName: site.name,
    trustProxy,
    ...settings,
    dir: path.join(dir, "members"),
    baseUrl: site.base_url,
    // The key the calendar page reads, so one sign-in serves both.
    storageKey: site.signin.storage_key,
  });
}

function createServer(options = {}) {
  const development = options.development === true;
  const dir = path.resolve(
    options.dir || process.env.CALENDAR_DATA_DIR || path.join(ROOT, "data"),
  );
  const accounts = createAccounts(dir);
  const sourcesFile =
    options.sourcesFile ||
    firstFile(
      process.env.CALENDAR_SOURCES_FILE,
      path.join(ROOT, "config/sources.json"),
    );
  const collect =
    options.collect ?? (process.env.CALENDAR_COLLECT !== "0" && !!sourcesFile);
  const trustProxy =
    options.trustProxy ?? process.env.CALENDAR_TRUST_PROXY === "1";

  const site = loadSite(options.site, { base_url: options.base });
  const members = createMembers(site, dir, trustProxy);
  const pagePath = site.page_path || "/calendar";
  // "Sign in" on the calendar leads to the module's account page and back.
  if (members && !site.signin.url)
    site.signin.url = members.prefix + "?return=" + pagePath;
  const people = members || accounts;

  const calendar = createCalendar({
    dir,
    site,
    development,
    getAccount: (token) =>
      development && token === DEV_TOKEN
        ? DEV_ACCOUNT
        : people.getAccount(token),
    isAdmin: (token) =>
      (development && token === DEV_TOKEN) || people.isAdmin(token),
    clientIp: (req) =>
      (trustProxy &&
        String(req.headers["x-forwarded-for"] || "")
          .split(",")
          .pop()
          .trim()) ||
      req.socket.remoteAddress,
    // With community-notify, alerts go out by email or to phones. Without
    // it they appear in "Your updates" on the page only.
    notify: options.notify || members?.notify,
    notifications:
      options.notifications ||
      (members
        ? {
            enabled: true,
            mode: "module",
            client_url: members.prefix + "client.js",
            account_url:
              members.prefix +
              "?return=" +
              encodeURIComponent(site.home_url || pagePath),
            push: true,
            email: true,
          }
        : undefined),
    collectorScript: collect
      ? path.join(ROOT, "collectors/collect.py")
      : undefined,
    sourcesFile,
    python:
      process.env.CALENDAR_PYTHON ||
      firstFile(path.join(ROOT, ".venv/bin/python")) ||
      "python3",
  });

  // Clean up after older versions, which wrote the preview account to disk.
  if (accounts.getAccount(DEV_TOKEN)) accounts.remove(DEV_TOKEN);

  function send(res, status, body, headers = {}) {
    res.writeHead(status, { ...SECURITY, ...headers });
    res.end(body);
  }
  // Short content hash for an asset under web/calendar/, cached by mtime+size,
  // so index.html can reference /calendar/assets/foo.js?v=<hash> and browsers
  // can cache those files immutably instead of revalidating 12 files per visit.
  const assetVersions = new Map();
  function assetVersion(relative) {
    const target = path.normalize(path.join(WEB, "calendar", relative));
    if (!target.startsWith(path.join(WEB, "calendar") + path.sep)) return "";
    try {
      const stat = fs.statSync(target);
      if (!stat.isFile()) return "";
      const kept = assetVersions.get(target);
      if (kept && kept.mtimeMs === stat.mtimeMs && kept.size === stat.size)
        return kept.v;
      const body = fs.readFileSync(target);
      const v = crypto
        .createHash("sha256")
        .update(body)
        .digest("base64url")
        .slice(0, 10);
      assetVersions.set(target, { mtimeMs: stat.mtimeMs, size: stat.size, v });
      return v;
    } catch {
      return "";
    }
  }
  // The web app manifest carries the site's name and address when the site
  // sets them; otherwise the shipped file is served as it is.
  const MANIFEST = "manifest.webmanifest";
  const hash = (body) =>
    crypto.createHash("sha256").update(body).digest("base64url").slice(0, 10);
  const manifest = pageSettings.manifest(
    site,
    fs.readFileSync(path.join(WEB, "calendar", MANIFEST), "utf8"),
  );
  function versionAssets(html) {
    return html.replace(
      /(["'])\/calendar\/assets\/([^"'?#]+)\1/g,
      (m, q, rel) => {
        const v =
          rel === MANIFEST && manifest ? hash(manifest) : assetVersion(rel);
        return v ? `${q}/calendar/assets/${rel}?v=${v}${q}` : m;
      },
    );
  }
  const escHtml = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
          c
        ],
    );
  const fmtDate = (iso) => {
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
  const fmtTime = (t) => {
    if (!t || !/^\d{2}:\d{2}$/.test(t)) return "";
    const [h, m] = t.split(":").map(Number);
    return `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""} ${h < 12 ? "am" : "pm"}`;
  };
  const eventPath = (e) => pagePath + "?event=" + encodeURIComponent(e.id);
  // The page's plain links (event_links): one event's details, or the coming
  // events, for readers and crawlers that run no scripts.
  function eventLinksMarkup(event) {
    if (!site.event_links) return "";
    const when = (e) =>
      [
        fmtDate(e.date),
        e.all_day ? "All day" : fmtTime(e.time) || "Time not posted",
      ].join(" · ");
    if (event) {
      const state = { canceled: " · Canceled", postponed: " · Postponed" };
      const organizer = escHtml(event.source || "Organizer’s listing");
      return (
        '<section class="event-links" aria-label="Event details">' +
        `<h2>${escHtml(event.title)}</h2>` +
        `<p>${escHtml(when(event) + (state[event.status] || ""))}` +
        (event.location ? ` · ${escHtml(event.location)}` : "") +
        "</p>" +
        (event.description ? `<p>${escHtml(event.description)}</p>` : "") +
        `<p>${event.url ? `<a href="${escHtml(event.url)}">${organizer}</a>` : organizer}</p>` +
        `<a href="${pagePath}">Full calendar</a></section>`
      );
    }
    const listed = calendar.upcoming().slice(0, 20);
    if (!listed.length) return "";
    return (
      '<details class="event-links" open><summary>Upcoming event links</summary><ul>' +
      listed
        .map(
          (e) =>
            `<li><a href="${escHtml(eventPath(e))}">${escHtml(e.title)}</a> · ${escHtml(when(e))}</li>`,
        )
        .join("") +
      "</ul></details>"
    );
  }
  function serveEventSitemap(req, res) {
    const xml =
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      calendar
        .upcoming()
        .map((e) => `<url><loc>${escHtml(site.base_url + eventPath(e))}</loc></url>`)
        .join("\n") +
      "\n</urlset>\n";
    return send(res, 200, req.method === "HEAD" ? "" : xml, {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    });
  }
  // Head tags only some sites have: the preview image, and with event_links
  // the page's one address.
  const imageTag = site.og_image
    ? `\n    <meta property="og:image" content="${escHtml(site.og_image)}" />`
    : "";
  const card = site.og_image ? "summary_large_image" : "summary";
  const canonical = (url) =>
    site.event_links
      ? `\n    <link rel="canonical" href="${escHtml(url)}" />`
      : "";
  // A clock in an event's structured data: with event_links the exact
  // moment, otherwise local time as written.
  const ldTime = (date, time) =>
    site.event_links
      ? calendar.instant(date, time).toISOString()
      : `${date}T${time}`;
  function eventHeadMarkup(e) {
    const base = site.base_url;
    const siteName = site.name || "Community Calendar";
    if (!e) {
      const title = site.page_title || siteName;
      const desc = site.page_description
        ? site.page_description
        : site.short_name
          ? `Find something to do in ${site.short_name}. Community events, school dates, registration reminders and plans with friends.`
          : "Find something to do nearby. Community events, school dates, registration reminders and plans with friends.";
      return {
        title,
        desc,
        extra:
          canonical(base + pagePath) +
          (site.event_links
            ? `\n    <link rel="alternate" type="text/calendar" title="${escHtml(siteName)}" href="${escHtml(base)}/public/calendar/feed.ics" />`
            : "") +
          `\n    <meta property="og:type" content="website" />` +
          `\n    <meta property="og:site_name" content="${escHtml(siteName)}" />` +
          `\n    <meta property="og:title" content="${escHtml(title)}" />` +
          `\n    <meta property="og:description" content="${escHtml(desc)}" />` +
          `\n    <meta property="og:url" content="${escHtml(base + pagePath)}" />` +
          imageTag +
          `\n    <meta name="twitter:card" content="${card}" />`,
      };
    }
    const when = [
      fmtDate(e.date),
      e.all_day
        ? "All day"
        : fmtTime(e.time) || (site.event_links ? "Time not posted" : ""),
    ]
      .filter(Boolean)
      .join(" · ");
    const parts = [
      when,
      e.setting === "online" ? "Online" : e.location,
      e.cost,
      e.description,
    ].filter(Boolean);
    const desc = parts.join(" · ").replace(/\s+/g, " ").trim().slice(0, 220);
    const url = base + eventPath(e);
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
      startDate: e.time ? ldTime(e.date, e.time) : e.date,
      ...(e.end_date || e.end_time
        ? {
            endDate: e.end_time
              ? ldTime(e.end_date || e.date, e.end_time)
              : e.end_date,
          }
        : {}),
      eventStatus: statusMap[e.status] || statusMap.scheduled,
      eventAttendanceMode:
        modeMap[e.setting] || "https://schema.org/OfflineEventAttendanceMode",
      url,
      ...(e.description ? { description: e.description.slice(0, 1000) } : {}),
      ...(e.location
        ? {
            location:
              e.setting === "online"
                ? { "@type": "VirtualLocation", url: e.online_url || e.url || url }
                : { "@type": "Place", name: e.location },
          }
        : {}),
      ...(e.source
        ? { organizer: { "@type": "Organization", name: e.source } }
        : {}),
      ...(e.cost && /^free\b/i.test(e.cost)
        ? { isAccessibleForFree: true }
        : {}),
    };
    const safeLd = JSON.stringify(ld).replace(/</g, "\\u003c");
    return {
      title: `${e.title} · ${siteName}`,
      desc,
      extra:
        canonical(url) +
        `\n    <meta property="og:type" content="article" />` +
        `\n    <meta property="og:site_name" content="${escHtml(siteName)}" />` +
        `\n    <meta property="og:title" content="${escHtml(e.title)}" />` +
        `\n    <meta property="og:description" content="${escHtml(desc)}" />` +
        `\n    <meta property="og:url" content="${escHtml(url)}" />` +
        imageTag +
        `\n    <meta name="twitter:card" content="${card}" />` +
        `\n    <script type="application/ld+json">${safeLd}</script>`,
    };
  }
  let cachedIndex = { key: "", body: null, gzip: null, etag: "" };
  function serveCalendarHtml(req, res, url) {
    const target = path.join(WEB, "calendar", "index.html");
    const eventId = url.searchParams.get("event");
    const event = eventId ? calendar.get(eventId) : null;
    const status = site.event_links && eventId && !event ? 404 : 200;
    // The shipped page with the site's own page settings and links.
    const build = (raw) =>
      versionAssets(
        pageSettings.apply(raw, site, eventLinksMarkup(event)),
      );
    fs.stat(target, (error, stat) => {
      if (error || !stat.isFile()) return send(res, 404, "Not found");
      let entry;
      let raw = null;
      let versioned = null;
      if (!event) {
        raw = fs.readFileSync(target, "utf8");
        versioned = build(raw);
        const key = `${stat.mtimeMs}:${stat.size}:${crypto.createHash("sha256").update(versioned).digest("base64url").slice(0, 12)}`;
        if (cachedIndex.key === key && cachedIndex.body) {
          entry = cachedIndex;
        } else {
          cachedIndex = { key, body: null, gzip: null, etag: "" };
        }
      }
      if (!entry) {
        if (!versioned) versioned = build(fs.readFileSync(target, "utf8"));
        const meta = eventHeadMarkup(event);
        const html = versioned
          .replace(/<title>[^<]*<\/title>/, `<title>${escHtml(meta.title)}</title>`)
          .replace(
            /<meta\s+name="description"[\s\S]*?\/>/,
            `<meta name="description" content="${escHtml(meta.desc)}" />`,
          )
          .replace(
            "</head>",
            meta.extra +
              `\n    <meta name="calendar-sw" content="${pagePath}/sw.js" />\n  </head>`,
          );
        const body = Buffer.from(html, "utf8");
        entry = {
          key: event ? "" : cachedIndex.key,
          body,
          gzip: zlib.gzipSync(body),
          etag:
            '"' +
            crypto
              .createHash("sha256")
              .update(body)
              .digest("base64url")
              .slice(0, 22) +
            '"',
        };
        if (!event) cachedIndex = entry;
      }
      const headers = {
        "Cache-Control": "no-cache",
        ETag: entry.etag,
        Vary: "Accept-Encoding",
        "Content-Type": "text/html; charset=utf-8",
      };
      if (status === 200 && req.headers["if-none-match"] === entry.etag)
        return send(res, 304, "", headers);
      const gzip = /\bgzip\b/.test(req.headers["accept-encoding"] || "");
      if (gzip) headers["Content-Encoding"] = "gzip";
      send(res, status, req.method === "HEAD" ? "" : gzip ? entry.gzip : entry.body, headers);
    });
  }
  // Static files carry an ETag (a browser that has the file gets 304), and
  // text is sent gzipped when the browser accepts it. Bodies and their
  // compressed copies are kept until the file changes on disk.
  const assets = new Map();
  function file(req, res, base, relative, cache, extraHeaders = {}) {
    // Resolve inside the folder only; anything else is a 404.
    const target = path.normalize(path.join(base, relative));
    if (!target.startsWith(base + path.sep)) return send(res, 404, "Not found");
    const type = TYPES[path.extname(target)] || "application/octet-stream";
    const serve = (a) => {
      const headers = {
        ...extraHeaders,
        "Cache-Control": cache,
        ETag: a.etag,
        Vary: "Accept-Encoding",
      };
      if (req.headers["if-none-match"] === a.etag)
        return send(res, 304, "", headers);
      const gzip = a.gzip && /\bgzip\b/.test(req.headers["accept-encoding"] || "");
      if (gzip) headers["Content-Encoding"] = "gzip";
      send(res, 200, req.method === "HEAD" ? "" : gzip ? a.gzip : a.body, {
        ...headers,
        "Content-Type": type,
      });
    };
    fs.stat(target, (error, stat) => {
      if (error || !stat.isFile()) return send(res, 404, "Not found");
      const kept = assets.get(target);
      if (kept && kept.mtimeMs === stat.mtimeMs && kept.size === stat.size)
        return serve(kept);
      fs.readFile(target, (error, body) => {
        if (error) return send(res, 404, "Not found");
        const a = {
          mtimeMs: stat.mtimeMs,
          size: stat.size,
          body,
          etag: '"' + crypto.createHash("sha256").update(body).digest("base64url").slice(0, 22) + '"',
          gzip: /^(?:text\/|image\/svg)/.test(type) && body.length > 1024 ? zlib.gzipSync(body) : null,
        };
        if (body.length < 4 * 1024 * 1024) assets.set(target, a);
        serve(a);
      });
    });
  }

  const server = http.createServer((req, res) => {
    respond(req, res).catch(() => {
      if (!res.headersSent) send(res, 500, "Something went wrong.");
      else res.end();
    });
  });
  async function respond(req, res) {
    let url, route;
    try {
      url = new URL(req.url, "http://localhost");
      route = decodeURIComponent(url.pathname);
    } catch {
      return send(res, 400, "Bad request");
    }
    // The members module answers its own pages and routes (sign-in, account
    // page, phone notifications) and sets its own headers.
    if (members && (await members.handle(req, res))) return;
    if (route.startsWith("/public/calendar/")) {
      for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v);
      if (await calendar.handle(req, res)) return;
    }
    if (req.method !== "GET" && req.method !== "HEAD")
      return send(res, 405, "Method not allowed");
    // A proxy may pass page_path on as it is or as /calendar.
    if (route === "/")
      return send(res, 302, "", { Location: pagePath + url.search });
    if (route === "/calendar/" || route === pagePath + "/")
      return send(res, 308, "", { Location: pagePath + url.search });
    if (route === "/calendar" || route === pagePath)
      return serveCalendarHtml(req, res, url);
    if (route === "/events-sitemap.xml" && site.event_links)
      return serveEventSitemap(req, res);
    if (route === "/calendar/sw.js" || route === pagePath + "/sw.js")
      return file(req, res, path.join(WEB, "calendar"), "sw.js", "no-cache", {
        "Service-Worker-Allowed": pagePath,
      });
    if (manifest && route === "/calendar/assets/" + MANIFEST)
      return send(res, 200, req.method === "HEAD" ? "" : manifest, {
        "Cache-Control": url.searchParams.has("v")
          ? "public,max-age=31536000,immutable"
          : "no-cache",
        "Content-Type": TYPES[".webmanifest"],
      });
    if (route.startsWith("/calendar/assets/"))
      return file(
        req,
        res,
        path.join(WEB, "calendar"),
        route.slice("/calendar/assets/".length),
        url.searchParams.has("v")
          ? "public,max-age=31536000,immutable"
          : "no-cache",
      );
    if (route.startsWith("/fonts/"))
      return file(
        req,
        res,
        path.join(WEB, "fonts"),
        route.slice("/fonts/".length),
        "public,max-age=2592000",
      );
    if (route === "/healthz")
      return send(res, 200, JSON.stringify({ ok: true }), {
        "Content-Type": "application/json",
      });
    if (route === "/dev" && development)
      return send(res, 302, "", {
        Location: pagePath + "#signin=" + DEV_TOKEN,
      });
    send(res, 404, "Not found");
  }

  return {
    server,
    calendar,
    accounts,
    members,
    dir,
    pagePath,
    start() {
      members?.start();
      calendar.start();
    },
    stop() {
      calendar.stop();
      members?.stop();
    },
  };
}

if (require.main === module) {
  const demo = process.argv.includes("--demo");
  const development = demo || process.argv.includes("--dev");
  if (demo) {
    // Made-up events in a folder of their own.
    process.env.CALENDAR_DATA_DIR = path.join(ROOT, "demo-data");
    require("./scripts/seed-demo.js").seed(process.env.CALENDAR_DATA_DIR);
  }
  const app = createServer({ development, collect: demo ? false : undefined });
  const port = Number(process.env.PORT) || 4873;
  const host = process.env.HOST || "127.0.0.1";
  app.server.listen(port, host, () => {
    // Show what is on disk right away, then keep refreshing and collecting.
    app.calendar.refresh({ enrich: false }).catch(() => {});
    app.start();
    const where = `http://${host === "0.0.0.0" ? "localhost" : host}:${port}`;
    console.log(`${app.calendar.site.name}: ${where}${app.pagePath}`);
    console.log(`Data folder: ${app.dir}`);
    if (development)
      console.log(`Preview mode. Sign in as the test member: ${where}/dev`);
  });
}

module.exports = { createServer };
