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
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { createCalendar } = require("./server/calendar");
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

  const calendar = createCalendar({
    dir,
    site: options.site,
    base: options.base,
    development,
    getAccount: (token) =>
      development && token === DEV_TOKEN
        ? DEV_ACCOUNT
        : accounts.getAccount(token),
    isAdmin: (token) =>
      (development && token === DEV_TOKEN) || accounts.isAdmin(token),
    clientIp: (req) =>
      (trustProxy &&
        String(req.headers["x-forwarded-for"] || "")
          .split(",")
          .pop()
          .trim()) ||
      req.socket.remoteAddress,
    // No email or push here: updates appear in "Your updates" on the page.
    // A host application supplies notify() to deliver them elsewhere.
    notify: options.notify,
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
  function file(res, base, relative, cache) {
    // Resolve inside the folder only; anything else is a 404.
    const target = path.normalize(path.join(base, relative));
    if (!target.startsWith(base + path.sep)) return send(res, 404, "Not found");
    fs.readFile(target, (error, body) => {
      if (error) return send(res, 404, "Not found");
      send(res, 200, body, {
        "Content-Type":
          TYPES[path.extname(target)] || "application/octet-stream",
        "Cache-Control": cache,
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
    if (route.startsWith("/public/calendar/")) {
      for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v);
      if (await calendar.handle(req, res)) return;
    }
    if (req.method !== "GET" && req.method !== "HEAD")
      return send(res, 405, "Method not allowed");
    if (route === "/")
      return send(res, 302, "", { Location: "/calendar" + url.search });
    if (route === "/calendar/")
      return send(res, 308, "", { Location: "/calendar" + url.search });
    if (route === "/calendar")
      return file(res, WEB, "calendar/index.html", "no-cache");
    if (route.startsWith("/calendar/assets/"))
      return file(
        res,
        path.join(WEB, "calendar"),
        route.slice("/calendar/assets/".length),
        "no-cache",
      );
    if (route.startsWith("/fonts/"))
      return file(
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
        Location: "/calendar#signin=" + DEV_TOKEN,
      });
    send(res, 404, "Not found");
  }

  return { server, calendar, accounts, dir };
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
    app.calendar.start();
    const where = `http://${host === "0.0.0.0" ? "localhost" : host}:${port}`;
    console.log(`${app.calendar.site.name}: ${where}/calendar`);
    console.log(`Data folder: ${app.dir}`);
    if (development)
      console.log(`Preview mode. Sign in as the test member: ${where}/dev`);
  });
}

module.exports = { createServer };
