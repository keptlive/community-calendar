"use strict";
// One release for every town: a town is its site config and nothing else.
// Each site config here is loaded and served; CALENDAR_TEST_SITES names more
// (files separated by ":"), so a town's real config is tested the same way.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createServer } = require("../server");
const { createCalendar } = require("../server/calendar");
const { loadSite, publicSite } = require("../server/calendar/site");
const page = require("../server/calendar/page");

const ROOT = path.resolve(__dirname, "..");
const SHIPPED = fs.readFileSync(path.join(ROOT, "web/calendar/index.html"), "utf8");
const NEWS = path.join(ROOT, "config/site.news.example.json");
const SITES = [
  path.join(ROOT, "config/site.example.json"),
  NEWS,
  ...(process.env.CALENDAR_TEST_SITES || "").split(":").filter(Boolean),
];

const soon = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const event = (more = {}) => ({
  id: "story",
  title: "Story Time",
  date: soon(3),
  time: "10:30",
  end_time: "11:00",
  source: "Town Library",
  source_key: "library",
  url: "https://library.example/story",
  category: "events",
  locality: "local",
  ...more,
});

test("site settings that were read once can be read again", () => {
  const warnings = [];
  const warn = (w) => warnings.push(w);
  const once = loadSite(NEWS, { warn });
  assert.deepEqual(loadSite(once, { warn }).page, once.page);
  assert.deepEqual(warnings, []);
});

async function serve(t, site, events = [event()], sources = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "town-"));
  fs.writeFileSync(path.join(dir, "pipeline-events.json"), JSON.stringify(events));
  fs.writeFileSync(path.join(dir, "pipeline-sources.json"), JSON.stringify(sources));
  const app = createServer({ dir, site, collect: false });
  await new Promise((done) => app.server.listen(0, "127.0.0.1", done));
  t.after(() => {
    app.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await app.calendar.refresh({ enrich: false });
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const get = async (route) => {
    const r = await fetch(origin + route, { redirect: "manual" });
    return { status: r.status, headers: r.headers, text: await r.text() };
  };
  return { app, dir, get };
}
const versionless = (html) => html.replace(/\?v=[\w-]{10}/g, "");

for (const file of SITES)
  test(`site config ${path.relative(ROOT, file)}: loads without a warning and serves its page`, async (t) => {
    const warnings = [];
    const site = loadSite(file, { warn: (w) => warnings.push(w) });
    assert.deepEqual(warnings, []);
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    const { get } = await serve(t, file, [event()], { library: { status: "ok" } });
    const at = site.page_path || "/calendar";
    const main = await get(at);
    assert.equal(main.status, 200);
    // Every setting of the page that is a text is on the page.
    const shown = (s) => page.apply("<h1></h1>", { page: { ...page.settings({}).value, heading: s } }).slice(4, -5);
    for (const s of [
      raw.page?.heading,
      raw.page?.intro,
      raw.page?.masthead?.title,
      raw.page?.masthead?.place,
      raw.page?.footer?.note,
      ...(raw.page?.masthead?.nav || []).map((l) => l.label),
      ...(raw.page?.masthead?.more || []).map((l) => l.label),
      ...(raw.page?.footer?.links || []).map((l) => l.label),
    ].filter(Boolean))
      assert.ok(main.text.includes(shown(s)), s);
    // Every file of the calendar's own that the page names is served.
    for (const [, asset] of main.text.matchAll(/(?:src|href)="(\/calendar\/assets\/[^"]+)"/g))
      assert.equal((await get(asset)).status, 200, asset);
    const manifest = JSON.parse((await get("/calendar/assets/manifest.webmanifest")).text);
    assert.equal(manifest.start_url, at);
    const settings = JSON.parse((await get("/public/calendar/site")).text);
    assert.equal(settings.name, raw.name);
    assert.deepEqual(settings.categories.map((c) => c.key), site.categories.map((c) => c.key));
    // Every link the calendar hands out leads to the page.
    const list = JSON.parse((await get("/public/calendar/events")).text);
    assert.equal(list.events[0].event_url, `${site.base_url}${at}?event=story`);
    const feed = (await get("/public/calendar/feed.ics")).text.replace(/\r\n /g, "");
    assert.ok(feed.includes(`${site.base_url}${at}?event=story`));
  });

test("without page settings the page is the shipped one", async (t) => {
  const { get } = await serve(t, { name: "Plain Calendar", base_url: "https://calendar.example" });
  const { text, status } = await get("/calendar");
  assert.equal(status, 200);
  const body = (html) => html.slice(html.indexOf("<body"));
  assert.equal(body(text), body(SHIPPED));
  assert.equal(
    versionless(text.slice(text.indexOf('<link rel="stylesheet"'), text.indexOf("<meta property="))).trim(),
    SHIPPED.slice(SHIPPED.indexOf('<link rel="stylesheet"'), SHIPPED.indexOf("</head>")).trim(),
  );
  for (const tag of ["canonical", "og:image", "<style", "themes/"]) assert.equal(text.includes(tag), false, tag);
  // As before event_links: no sitemap, and a gone event shows the calendar.
  assert.equal((await get("/events-sitemap.xml")).status, 404);
  assert.equal((await get("/calendar?event=gone")).status, 200);
  assert.match((await get("/calendar?event=story")).text, new RegExp(`"startDate":"${soon(3)}T10:30"`));
  assert.equal(
    (await get("/calendar/assets/manifest.webmanifest")).text,
    fs.readFileSync(path.join(ROOT, "web/calendar/manifest.webmanifest"), "utf8"),
  );
  assert.equal((await get("/calendar/sw.js")).headers.get("service-worker-allowed"), "/calendar");
  const settings = publicSite(loadSite({ name: "Plain Calendar" }));
  assert.equal("page_path" in settings || "keep_title" in settings, false);
});

test("page_path, the news theme and event_links", async (t) => {
  const { get } = await serve(t, NEWS, [
    event({ title: 'Tea & "Talk" <b>', description: "Bring a mug." }),
    event({ id: "off", title: "Called Off", status: "canceled" }),
    event({ id: "old", title: "Past", date: soon(-3) }),
    event({ id: "far", title: "Far Off", date: soon(45) }),
  ]);
  const main = await get("/events");
  assert.equal(main.text, (await get("/calendar")).text); // either way through a proxy
  assert.match(main.text, /<title>Millbrook Events Calendar: Town Meetings, Library Programs &amp; School Dates<\/title>/);
  assert.match(main.text, /<link rel="canonical" href="https:\/\/news\.example\.org\/events" \/>/);
  assert.match(main.text, /<body class="news">/);
  assert.match(main.text, /<a href="\/events" aria-current="page">Calendar<\/a>/);
  assert.match(main.text, /<a href="\/tips" class="strong">/);
  assert.match(main.text, /#hero-add,#floating-add,#footer-add/);
  assert.match(main.text, /<meta name="calendar-sw" content="\/events\/sw\.js" \/>/);
  assert.match(main.text, /<li><a href="\/events\?event=story">Tea &amp; &quot;Talk&quot; &lt;b&gt;<\/a>/);
  assert.equal(/Called Off|Far Off/.test(main.text), false);
  // The theme script comes before the first style, and without "defer".
  assert.ok(main.text.indexOf("themes/news.js") < main.text.indexOf('rel="stylesheet"'));
  // The theme's style comes after the calendar's own.
  assert.ok(main.text.indexOf("themes/news.css") > main.text.indexOf("refinement.css"));

  assert.equal((await get("/events/sw.js")).headers.get("service-worker-allowed"), "/events");
  assert.equal((await get("/")).headers.get("location"), "/events");
  assert.equal((await get("/events/")).headers.get("location"), "/events");

  const one = await get("/events?event=story");
  assert.equal(one.status, 200);
  assert.match(one.text, /<section class="event-links"[^>]*><h2>Tea &amp;/);
  assert.match(one.text, /"startDate":"[\d-]+T1[45]:30:00\.000Z"/); // 10:30 in New York
  assert.match(one.text, /<link rel="canonical" href="https:\/\/news\.example\.org\/events\?event=story" \/>/);
  assert.equal((await get("/events?event=gone")).status, 404);

  const map = await get("/events-sitemap.xml");
  assert.equal(map.status, 200);
  assert.deepEqual([...map.text.matchAll(/<loc>([^<]+)/g)].map((m) => m[1]), ["https://news.example.org/events?event=story"]);

  const manifest = JSON.parse((await get("/calendar/assets/manifest.webmanifest")).text);
  assert.equal(`${manifest.name}|${manifest.short_name}|${manifest.scope}`, "Millbrook Community Calendar|Millbrook Events|/events");
  assert.equal(JSON.parse((await get("/public/calendar/site")).text).keep_title, true);
});

test("bad page settings are left out with a warning; a bad page_path stops the server", () => {
  const { value, problems } = page.settings({
    theme: "neon",
    theme_color: "red",
    icon: "javascript:alert(1)",
    fonts: { text: '/x.woff2");}body{display:none' },
    links: [{ label: "Bad", href: "//elsewhere.example" }, { label: "Good", href: "/good" }],
    footer: { links: "none" },
  });
  assert.equal(problems.length, 6);
  assert.deepEqual([value.theme, value.theme_color, value.icon, value.fonts], ["", "", "", {}]);
  assert.deepEqual(value.links.map((l) => l.label), ["Good"]);
  assert.equal(page.settings("news").value, null);
  for (const bad of ["events", "/a/b", "/Events", "/public", "/events/"])
    assert.throws(() => loadSite({ page_path: bad }), /page_path/, bad);
});

test("an imported snapshot: its own check time, and what it drops leaves at once", async (t) => {
  const checked = new Date(Date.now() - 3600000).toISOString();
  const one = event({ snapshot_id: "story" });
  const two = event({ id: "two", snapshot_id: "two", title: "Second", description: "" });
  const { app, dir } = await serve(t, { name: "Snapshot" }, [one, two], { _snapshot: { checked_at: checked } });
  assert.equal(app.calendar.state.fetched_at, checked);
  assert.ok(app.calendar.get("two"));
  fs.writeFileSync(path.join(dir, "pipeline-events.json"), JSON.stringify([one]));
  await app.calendar.refresh({ enrich: false });
  assert.equal(app.calendar.get("two"), undefined);
  // The link is the organizer's page, not a meeting's.
  const feed = createCalendar({ dir, site: { name: "Snapshot" }, collect: false });
  assert.ok(feed.get("story"));
});
