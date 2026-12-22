"use strict";
// Starts the calendar the way a service does: `node server.js` as its own
// process, once for each town's site config. The other tests call
// createServer() inside the test, which never runs the start-up code at the
// end of server.js. CALENDAR_TEST_SITES names more configs, separated by ":".
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const SITES = [
  path.join(ROOT, "config/site.example.json"),
  path.join(ROOT, "config/site.news.example.json"),
  ...(process.env.CALENDAR_TEST_SITES || "").split(":").filter(Boolean).map((f) => path.resolve(f)),
];
const EVENT = {
  id: "story",
  title: "Story Time",
  date: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
  time: "10:30",
  source: "Town Library",
  source_key: "library",
  url: "https://library.example/story",
  category: "events",
  locality: "local",
};

async function freePort() {
  const s = net.createServer().listen(0, "127.0.0.1");
  await once(s, "listening");
  const { port } = s.address();
  s.close();
  await once(s, "close");
  return port;
}

// Starts the server and waits until it answers its health check. Fails with
// the server's own output if it exits first.
async function start(t, env, args = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "start-"));
  fs.writeFileSync(path.join(dir, "pipeline-events.json"), JSON.stringify([EVENT]));
  fs.writeFileSync(path.join(dir, "pipeline-sources.json"), JSON.stringify({ library: { status: "ok" } }));
  const port = await freePort();
  // Only these settings: nothing from the shell that runs the tests.
  const child = spawn(process.execPath, ["server.js", ...args], {
    cwd: ROOT,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: "production",
      HOST: "127.0.0.1",
      PORT: String(port),
      CALENDAR_DATA_DIR: dir,
      CALENDAR_COLLECT: "0",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (output += d));
  const closed = once(child, "close");
  const running = () => child.exitCode === null && child.signalCode === null;
  t.after(async () => {
    if (running()) child.kill("SIGKILL");
    await closed;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${port}`;
  const get = async (route) => {
    const r = await fetch(origin + route, { redirect: "manual", signal: AbortSignal.timeout(5000) });
    return { status: r.status, text: await r.text() };
  };
  for (const end = Date.now() + 20000; ; ) {
    if (!running()) {
      await closed;
      assert.fail(`node server.js exited (${child.exitCode ?? child.signalCode}):\n${output}`);
    }
    const health = await get("/public/calendar/health").catch(() => null);
    if (health?.status === 200 && JSON.parse(health.text).status === "ok" && output.includes("Data folder: ")) break;
    if (Date.now() > end) assert.fail(`not healthy after 20 seconds: ${health?.text}\n${output}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  return { child, closed, running, origin, get, output: () => output };
}

for (const file of SITES)
  test(`node server.js starts with ${path.relative(ROOT, file)}, serves the calendar and stops`, async (t) => {
    const site = JSON.parse(fs.readFileSync(file, "utf8"));
    const at = site.page_path || "/calendar";
    const app = await start(t, { CALENDAR_SITE_CONFIG: file });
    assert.ok(app.output().includes(`${site.name}: ${app.origin}${at}\n`), app.output());

    const page = await app.get(at);
    assert.equal(page.status, 200);
    assert.ok(page.text.includes("<h1"), "the page has its heading");
    // Every town's page answers at /events or at /calendar; /events only
    // where the config says so.
    assert.equal((await app.get("/events")).status, at === "/events" ? 200 : 404);

    const manifest = await app.get("/calendar/assets/manifest.webmanifest");
    assert.equal(manifest.status, 200);
    assert.equal(JSON.parse(manifest.text).start_url, at);

    const sitemap = await app.get("/events-sitemap.xml");
    assert.equal(sitemap.status, site.event_links ? 200 : 404);
    if (site.event_links) assert.ok(sitemap.text.includes(`${at}?event=story</loc>`), sitemap.text);

    assert.ok(app.running(), app.output());
    app.child.kill("SIGTERM");
    await app.closed;
    assert.doesNotMatch(app.output(), /Error/);
  });

test("node server.js --dev starts and signs the test member in", async (t) => {
  const app = await start(t, { NODE_ENV: "development" }, ["--dev"]);
  assert.match(app.output(), /Preview mode\. .*\/dev\n/);
  assert.equal((await app.get("/dev")).status, 302);
});
