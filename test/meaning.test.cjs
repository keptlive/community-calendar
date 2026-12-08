"use strict";
// Closest in meaning (docs/meaning.md), end to end with a fake embedder
// (test/fixtures/fake-embedder.cjs), and the page's part in a bare context.
//   NODE_OPTIONS=--max-old-space-size=384 node --test test/meaning.test.cjs
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const vm = require("node:vm");

const lib = require("../server/calendar/lib");
const { loadSite, publicSite } = require("../server/calendar/site");
const { createCalendar } = require("../server/calendar");
const { createServer } = require("../server");
const meaning = require("../server/calendar/meaning");
const fake = require("./fixtures/fake-embedder.cjs");

const SITE = {
  name: "Riverton Community Calendar",
  short_name: "Riverton",
  base_url: "https://calendar.example.org",
  timezone: "America/Chicago",
  locality: { home_match: "riverton", nearby_match: "lakeside|maple hollow|pine hollow" },
};
const L = lib.create(loadSite(SITE));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "calendar-meaning-"));
const seed = (dir, events) => fs.writeFileSync(path.join(dir, "pipeline-events.json"), JSON.stringify(events));

// ------------------------------------------------------------- the events
// 160 ordinary events (no word of the fake embedder's concepts), a few near
// chosen questions, one canceled, one past.
const THINGS = ["Book Sale", "Council Meeting", "Farmers Market", "Board Game Night", "Knitting Circle", "Bird Count", "Pottery Basics", "Chess Club", "Garden Club Talk", "Coin Collectors", "Model Train Show", "Quilting Bee", "Old Mills Lecture", "Watercolor Class", "Robotics Club", "Seed Swap", "Woodworking Demo", "Poetry Reading", "Film Screening", "Bake Sale", "Blood Drive", "Tax Help Clinic", "Job Fair", "Spanish Conversation", "Puppet Show", "Science Fair", "Craft Fair", "Trivia Night", "Fishing Derby", "Fire Station Open House", "Historical Society Meeting", "Photography Club", "Book Club", "Origami Hour", "Stamp Collectors", "Neighbors Breakfast", "Pancake Supper", "Toy Drive", "Hockey Clinic", "Library Board"];
const PLACES = ["Riverton Public Library", "Riverton Town Hall", "Lakeside Community Center", "Maple Hollow Grange", "Pine Hollow School"];
const today = L.day();
const wd = new Date(today + "T12:00:00Z").getUTCDay();
const nextSat = (k) => L.addDays(today, ((6 - wd + 7) % 7 || 7) + 7 * k);
const nextTue = (k) => L.addDays(today, ((2 - wd + 7) % 7 || 7) + 7 * k);
const ev = (id, over) => ({ id, date: L.addDays(today, 3), time: "10:00", location: "Riverton Public Library", source: "Riverton Public Library", source_key: "library", category: "events", locality: "local", url: "https://library.example/e/" + id, ...over });
function events() {
  const out = [];
  for (let r = 0; r < 4; r++)
    THINGS.forEach((t, i) => {
      const n = r * THINGS.length + i;
      out.push(ev("f" + n, { title: r ? `${t} ${["", "at the Grange", "for Beginners", "Social"][r]}` : t, description: `${t} for neighbors, round ${r + 1}, with coffee and a short welcome from volunteers.`, date: L.addDays(today, 1 + (n % 60)), time: String(9 + (n % 9)).padStart(2, "0") + ":00", location: PLACES[n % PLACES.length] }));
    });
  out.push(ev("sing", { title: "Holiday Sing Night", description: "Sing your favorite carols with friends; words on the big screen.", date: L.addDays(today, 5), time: "19:00" }));
  out.push(ev("qigong", { title: "Qigong Workshop", description: "Gentle qigong movement to stretch and breathe.", date: nextTue(0), time: "11:00" }));
  for (let k = 0; k < 4; k++) out.push(ev("taichi" + k, { title: "Tai Chi in the Park", description: "Slow tai chi forms outdoors.", date: nextSat(k), time: "08:00", location: "Riverton Park" }));
  out.push(ev("stretch", { title: "Morning Stretch", description: "Stretch and limber up before work.", date: L.addDays(today, 9), time: "07:00" }));
  out.push(ev("limber", { title: "Limber Seniors", description: "Easy stretching to stay limber.", date: nextSat(1), time: "13:00" }));
  out.push(ev("gone", { title: "Stretch Stretch Stretch", description: "Stretch qigong tai chi limber breathe.", date: L.addDays(today, 6), status: "canceled" }));
  out.push(ev("gadget", { title: "Gadget Help Hour", description: "Bring your gadgets and touchscreen questions.", date: L.addDays(today, 8), time: "14:00" }));
  out.push(ev("gadget2", { title: "Gadget Corner", description: "Gadgets and gadgets, explained slowly.", date: L.addDays(today, 10), time: "15:00" }));
  out.push(ev("snow", { title: "Frosty Morning Walk", description: "A frosty walk in mittens along the river.", date: L.addDays(today, 15), time: "09:00", location: "Riverton Park" }));
  out.push(ev("past", { title: "Snowy Mittens Social", description: "Frosty mittens.", date: L.addDays(today, -3) }));
  return out;
}
// Events the calendar keeps vectors for: upcoming ones.
const UPCOMING = events().filter((e) => (e.end_date || e.date) >= today).length;

const QUIET = { startDelayMs: 0, debounceMs: 0, pauseMs: 0, retryMs: 20, maxRetryMs: 40 };

async function listen(handler) {
  const server = http.createServer(handler);
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(done); }) };
}
// A calendar on a fake embedder, served over HTTP. over: { meaning (site
// setting), knobs, events, emb (a running fake), dir }.
async function setup(over = {}) {
  const emb = over.emb || (await fake.start());
  const dir = over.dir || tmp();
  if (!over.dir) seed(dir, over.events || events());
  const logs = [];
  const site = { ...SITE, meaning: { embedder: emb.url, ...over.meaning } };
  const cal = createCalendar({ dir, site, meaning: { ...QUIET, log: (l) => logs.push(l), ...over.knobs } });
  if (!over.dir) await cal.refresh({ enrich: false });
  await cal.meaning.idle();
  const web = await listen(async (req, res) => {
    if (!(await cal.handle(req, res))) {
      res.writeHead(404);
      res.end();
    }
  });
  // closest=1, as the page asks; plain = false: as any other client.
  const ask = async (q, extra = "", plain = false) => {
    const r = await fetch(web.origin + "/public/calendar/search?q=" + encodeURIComponent(q) + (plain ? "" : "&closest=1") + extra);
    assert.equal(r.status, 200);
    return r.json();
  };
  const close = async () => {
    cal.stop();
    await web.close();
    if (!over.emb) await emb.close();
  };
  return { emb, dir, cal, logs, ask, close, site };
}
const ids = (x) => (x.closest ? x.closest.results.map((r) => r.id) : []);
const saved = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "meaning.json"), "utf8"));

// --------------------------------------------------------------- settings
test("settings: off unless an embedder is named; checked; never sent to the page", () => {
  assert.deepEqual(meaning.checkSettings(undefined), { value: null, problems: [] });
  assert.deepEqual(meaning.checkSettings(null), { value: null, problems: [] });
  const on = meaning.checkSettings({ embedder: "http://127.0.0.1:8781/embed" });
  assert.deepEqual(on.problems, []);
  assert.equal(on.value.embedder, "http://127.0.0.1:8781/embed");
  assert.deepEqual([on.value.stand_out, on.value.timeout_ms, on.value.batch], [3, 2000, 8]);
  // Not an address: off, said so.
  for (const raw of ["yes", { embedder: "" }, { embedder: "ftp://127.0.0.1/x" }, { embedder: "localhost:8781" }, { stand_out: 2 }]) {
    const c = meaning.checkSettings(raw);
    assert.equal(c.value, null, JSON.stringify(raw));
    assert.equal(c.problems.length, 1);
    assert.match(c.problems[0], /closest in meaning is off/);
  }
  // A user name or password in the address: off, said so, never repeated.
  for (const embedder of ["http://calendar:s3cret@127.0.0.1:8781/embed", "http://calendar@127.0.0.1:8781/embed", "http://:s3cret@127.0.0.1:8781/embed"]) {
    const c = meaning.checkSettings({ embedder });
    assert.equal(c.value, null, embedder);
    assert.deepEqual(c.problems, ["meaning.embedder should not hold a user name or password; closest in meaning is off."]);
  }
  // timeout_ms: at most 5000; a longer one is capped, and said so.
  assert.equal(meaning.MAX_TIMEOUT_MS, 5000);
  for (const [t, want, said] of [[5000, 5000, null], [5001, 5000, /^meaning\.timeout_ms is at most 5000; using 5000\.$/], [30000, 5000, /at most 5000; using 5000/], [100, 100, null], [99, 2000, /from 100 to 5000; using 2000/], [2500.5, 2000, /whole number from 100 to 5000/]]) {
    const c = meaning.checkSettings({ embedder: "http://127.0.0.1:8781/embed", timeout_ms: t });
    assert.equal(c.value.timeout_ms, want, String(t));
    if (said) assert.match(c.problems[0], said, String(t));
    else assert.deepEqual(c.problems, [], String(t));
  }
  // Bad values keep their defaults; unknown keys are ignored; each said once.
  const bad = meaning.checkSettings({ embedder: "http://localhost:8781/", stand_out: 0.2, timeout_ms: 5, batch: 40, colour: "red" });
  assert.deepEqual([bad.value.stand_out, bad.value.timeout_ms, bad.value.batch], [3, 2000, 8]);
  assert.equal(bad.problems.length, 4);
  assert.ok(bad.problems.some((p) => /meaning\.colour is not a setting/.test(p)));
  assert.ok(bad.problems.some((p) => /meaning\.stand_out should be a number from 1 to 10; using 3/.test(p)));
  const good = meaning.checkSettings({ embedder: "http://10.0.0.5:9000/v1", stand_out: 2.5, timeout_ms: 500, batch: 3 });
  assert.deepEqual([good.value.stand_out, good.value.timeout_ms, good.value.batch], [2.5, 500, 3]);
  assert.deepEqual(good.problems, []);
  // An address not on this machine or a private network: on, with a warning.
  const far = meaning.checkSettings({ embedder: "https://embed.example.net/v1" });
  assert.equal(far.value.embedder, "https://embed.example.net/v1");
  assert.match(far.problems[0], /not on this machine or a private network: visitors' questions will be sent to embed\.example\.net/);
  for (const host of ["127.0.0.1", "[::1]", "192.168.1.20", "172.20.0.2", "box.local", "localhost"])
    assert.deepEqual(meaning.checkSettings({ embedder: `http://${host}:1/e` }).problems, [], host);

  // Through the site settings: the page learns only that it is on.
  const warned = [];
  const site = loadSite({ ...SITE, meaning: { embedder: "http://127.0.0.1:8781/embed", batch: 99 } }, { warn: (l) => warned.push(l) });
  assert.equal(site.meaning.batch, 8);
  assert.ok(warned.some((l) => /^Site config: meaning\.batch should be a whole number from 1 to 32; using 8\.$/.test(l)));
  const page = publicSite(site);
  assert.equal(page.closest, true);
  assert.equal(JSON.stringify(page).includes("8781"), false);
  assert.equal("meaning" in page, false);
  const off = loadSite(SITE);
  assert.equal(off.meaning, null);
  assert.equal("closest" in publicSite(off), false);
});

test("the texts sent: a document is its title and description, capped; a question is capped", () => {
  assert.equal(meaning.documentText({ title: "  Holiday  Sing Night ", description: "Sing\n\nyour   carols." }), "Holiday Sing Night\nSing your carols.");
  assert.equal(meaning.documentText({ title: "Qigong Workshop" }), "Qigong Workshop");
  const long = meaning.documentText({ title: "T".repeat(500), description: "word ".repeat(3000) });
  assert.equal(long.length, 2000);
  assert.equal(long.split("\n")[0].length, 200);
  assert.equal(meaning.queryText("  karioke   friday ").length, "karioke friday".length);
  assert.equal(meaning.queryText("x".repeat(400)).length, 200);
});

// ------------------------------------------------------------ off: nothing
test("off by default: no setting on the page, no request, no field, no file", async () => {
  const emb = await fake.start();
  const dir = tmp();
  seed(dir, events());
  const app = createServer({ dir, site: SITE, collect: false });
  await new Promise((done) => app.server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  try {
    await app.calendar.refresh({ enrich: false });
    assert.equal(app.calendar.meaning, null);
    const site = await (await fetch(origin + "/public/calendar/site")).json();
    assert.equal("closest" in site, false);
    assert.equal("meaning" in site, false);
    assert.equal((await (await fetch(origin + "/public/calendar/site.js")).text()).includes("closest"), false);
    for (const q of ["karioke", "pilates", "touchscreen", "zqxv blorft"]) {
      const a = await (await fetch(origin + "/public/calendar/search?q=" + encodeURIComponent(q) + "&closest=1")).json();
      assert.equal("closest" in a, false, q);
    }
    assert.equal(emb.requests.length, 0);
    assert.equal(fs.existsSync(path.join(dir, "meaning.json")), false);
  } finally {
    app.stop();
    await new Promise((done) => app.server.close(done));
    await emb.close();
  }
});

// -------------------------------------------------------------- on: works
test("on, over HTTP: the page is told, events get vectors in the background, an empty answer gains closest", async () => {
  const emb = await fake.start();
  const dir = tmp();
  seed(dir, events());
  const site = { ...SITE, meaning: { embedder: emb.url } };
  const app = createServer({ dir, site, collect: false });
  await new Promise((done) => app.server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  try {
    // Before any vector: the answer is the strict one, nothing waits.
    const page = await (await fetch(origin + "/public/calendar/site")).json();
    assert.equal(page.closest, true);
    assert.equal(JSON.stringify(page).includes(String(emb.port)), false);
    await app.calendar.refresh({ enrich: false });
    await app.calendar.meaning.idle();
    // Upcoming events only, at most 8 per request.
    assert.equal(emb.documents().length, UPCOMING);
    assert.ok(emb.requests.every((r) => r.kind !== "document" || (r.texts.length >= 1 && r.texts.length <= 8)));
    assert.ok(emb.requests.every((r) => r.method === "POST" && /^application\/json/.test(r.type)));
    assert.equal(emb.documents().some((t) => t.startsWith("Snowy Mittens Social")), false);
    const file = path.join(dir, "meaning.json");
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(Object.keys(saved(dir).vectors).length, UPCOMING);
    // Not asked for: no closest, and the question is not sent.
    const plain = await (await fetch(origin + "/public/calendar/search?q=karioke")).json();
    assert.equal("closest" in plain, false);
    assert.equal(emb.queries().length, 0);
    const a = await (await fetch(origin + "/public/calendar/search?q=karioke&closest=1")).json();
    assert.equal(a.total, 0);
    assert.deepEqual(a.results, []);
    assert.deepEqual(ids(a), ["sing"]);
    const r = a.closest.results[0];
    assert.equal(r.date, L.addDays(today, 5));
    assert.ok(r.similarity > 0.5 && r.similarity <= 1, String(r.similarity));
    assert.ok(r.stand_out >= 3, String(r.stand_out));
    assert.deepEqual(r.more, []);
    assert.equal(r.status, "scheduled");
    // The events, with the fields of GET events, in the same order.
    assert.equal(a.closest.events.length, 1);
    assert.equal(a.closest.events[0].id, "sing");
    assert.equal(a.closest.events[0].title, "Holiday Sing Night");
    assert.match(a.closest.events[0].ics_url, /event\.ics\?id=sing$/);
  } finally {
    app.stop();
    await new Promise((done) => app.server.close(done));
    await emb.close();
  }
});

test("closest is never an answer: results, total, notes and the reading stay as without it", async () => {
  const on = await setup();
  const dirOff = tmp();
  seed(dirOff, events());
  const off = createCalendar({ dir: dirOff, site: SITE });
  await off.refresh({ enrich: false });
  const web = await listen(async (req, res) => (await off.handle(req, res)) || (res.writeHead(404), res.end()));
  try {
    for (const q of ["karioke", "pilates", "touchscreen", "qigong", "snowshoeing", "pilates not on saturday", "zqxv blorft"]) {
      const a = await on.ask(q);
      const b = await (await fetch(web.origin + "/public/calendar/search?q=" + encodeURIComponent(q))).json();
      assert.equal(a.total, b.total, q);
      assert.equal(a.note, b.note, q);
      assert.equal(a.relaxed, b.relaxed, q);
      assert.equal(a.label, b.label, q);
      assert.deepEqual(a.unmatched, b.unmatched, q);
      assert.deepEqual(a.results.map((r) => [r.id, r.tier]), b.results.map((r) => [r.id, r.tier]), q);
      assert.deepEqual(a.events.map((e) => e.id), b.events.map((e) => e.id), q);
      assert.deepEqual(Object.keys(a).filter((k) => k !== "closest"), Object.keys(b), q);
      // And never one of the answers.
      for (const id of ids(a)) assert.equal(a.results.some((r) => r.id === id || r.more.some((m) => m.id === id)), false, q);
    }
  } finally {
    await on.close();
    await web.close();
  }
});

test("only when the main list is empty, and only for a question about something", async () => {
  const s = await setup();
  try {
    // A full answer: no closest, and the question is not even sent.
    const before = s.emb.queries().length;
    const q = await s.ask("qigong");
    assert.deepEqual(q.results.map((r) => [r.id, r.tier]), [["qigong", 1]]);
    assert.equal("closest" in q, false);
    // Only dates or only people: nothing for meaning to match.
    for (const text of ["this saturday", "kids", "free"]) assert.equal("closest" in (await s.ask(text)), false, text);
    assert.equal(s.emb.queries().length, before);
    // Only "other possible matches" (a word in a description): closest
    // too, never the event already shown.
    const t = await s.ask("touchscreen");
    assert.ok(t.results.length > 0 && t.results.every((r) => r.tier === 2));
    assert.ok(t.results.some((r) => r.id === "gadget"));
    assert.deepEqual(ids(t), ["gadget2"]);
    assert.deepEqual(s.emb.queries(), ["touchscreen"]);
  } finally {
    await s.close();
  }
});

test("inside the question's dates and exclusions; never canceled; repeats once; at most three, closest first", async () => {
  const s = await setup();
  try {
    const p = await s.ask("pilates");
    assert.equal(p.total, 0);
    assert.equal(p.closest.results.length, 3);
    assert.deepEqual(ids(p), ["qigong", "taichi0", "limber"]);
    const sims = p.closest.results.map((r) => r.similarity);
    assert.deepEqual([...sims].sort((a, b) => b - a), sims);
    // The weekly class once, with its other dates.
    const tai = p.closest.results[1];
    assert.deepEqual(tai.more.map((m) => m.id), ["taichi1", "taichi2", "taichi3"]);
    // The canceled one, nearest of all, is never offered.
    assert.equal(ids(p).includes("gone"), false);
    // A date: only that day's.
    const sat = await s.ask("pilates on saturday");
    assert.deepEqual(ids(sat), ["taichi0"]);
    assert.equal(sat.closest.results[0].date, nextSat(0));
    const tue = await s.ask("pilates next tuesday");
    assert.ok(ids(tue).every((id) => id === "qigong"), JSON.stringify(ids(tue)));
    // What the question leaves out stays out.
    const notSat = await s.ask("pilates not on saturday");
    assert.ok(notSat.closest.results.length > 0);
    assert.ok(notSat.closest.results.every((r) => new Date(r.date + "T12:00:00Z").getUTCDay() !== 6));
    assert.equal(ids(notSat).some((id) => id.startsWith("taichi") || id === "limber"), false);
    const notTai = await s.ask("pilates not tai chi");
    assert.ok(notTai.closest.results.length > 0);
    assert.equal(ids(notTai).some((id) => id.startsWith("taichi")), false);
    const indoors = await s.ask("pilates no outdoors");
    assert.equal(ids(indoors).some((id) => id.startsWith("taichi")), false);
    // The page's filters apply too: another source, nothing.
    assert.equal("closest" in (await s.ask("pilates", "&source=parks")), false);
  } finally {
    await s.close();
  }
});

test("the floor: gibberish gets nothing, and a higher stand_out offers less", async () => {
  const s = await setup();
  try {
    for (const q of ["zqxv blorft", "wibble frotz"]) {
      const a = await s.ask(q);
      assert.equal(a.total, 0, q);
      assert.equal("closest" in a, false, q);
    }
    assert.deepEqual(ids(await s.ask("snowshoeing")), ["snow"]);
  } finally {
    await s.close();
  }
  const strict = await setup({ meaning: { stand_out: 10 } });
  try {
    assert.equal("closest" in (await strict.ask("karioke")), false);
    assert.equal("closest" in (await strict.ask("pilates")), false);
  } finally {
    await strict.close();
  }
});

// ------------------------------------------------------- when it goes wrong
test("embedder down: nothing offered, nothing waits, said once; it comes back", async () => {
  const emb = await fake.start();
  emb.mode = "down";
  const s = await setup({ emb, knobs: { retryMs: 60000, maxRetryMs: 60000 } });
  try {
    assert.equal(s.cal.meaning.status().vectors, 0);
    assert.equal(s.cal.meaning.status().down, true);
    const t0 = Date.now();
    const a = await s.ask("karioke");
    assert.ok(Date.now() - t0 < 1500);
    assert.equal(a.total, 0);
    assert.equal("closest" in a, false);
    assert.equal(s.logs.filter((l) => /not answering/.test(l)).length, 1);
    // Back: the retry computes them; said once.
    emb.mode = "ok";
    await s.cal.meaning.retry();
    await s.cal.meaning.idle();
    assert.equal(s.cal.meaning.status().vectors, UPCOMING);
    assert.equal(s.logs.filter((l) => /answers again/.test(l)).length, 1);
    assert.deepEqual(ids(await s.ask("karioke")), ["sing"]);
    // An HTTP error is down too; the vectors so far stay.
    emb.mode = "500";
    const later = events().map((e) => (e.id === "sing" ? { ...e, description: e.description + " Bring a friend." } : e));
    seed(s.dir, later);
    await s.cal.refresh({ enrich: false });
    await s.cal.meaning.idle();
    assert.equal(s.cal.meaning.status().down, true);
    assert.equal(s.cal.meaning.status().vectors, UPCOMING);
    assert.ok(s.logs.some((l) => /not answering \(HTTP 500\)/.test(l)));
  } finally {
    await s.close();
    await emb.close();
  }
});

test("a slow embedder: a question waits at most timeout_ms, and a dead one is not asked again at once", async () => {
  const emb = await fake.start();
  const s = await setup({ emb, meaning: { timeout_ms: 300 }, knobs: { downMs: 60000 } });
  try {
    emb.queryMode = "slow";
    emb.slowMs = 3000;
    let t0 = Date.now();
    const a = await s.ask("karioke");
    const took = Date.now() - t0;
    assert.ok(took >= 250 && took < 1500, String(took));
    assert.equal("closest" in a, false);
    assert.equal(a.total, 0);
    // Within downMs another question is not sent: answered at once.
    const sent = s.emb.queries().length;
    t0 = Date.now();
    assert.equal("closest" in (await s.ask("pilates")), false);
    assert.ok(Date.now() - t0 < 250);
    assert.equal(s.emb.queries().length, sent);
  } finally {
    await s.close();
    await emb.close();
  }
  // Documents: twenty times timeout_ms, then down; the vectors so far stay.
  const emb2 = await fake.start();
  const d = await setup({ emb: emb2, meaning: { timeout_ms: 100 }, knobs: { retryMs: 60000 } });
  try {
    emb2.mode = "slow";
    emb2.slowMs = 4000;
    seed(d.dir, events().map((e) => (e.id === "snow" ? { ...e, title: "Frosty Evening Walk" } : e)));
    const t0 = Date.now();
    await d.cal.refresh({ enrich: false });
    await d.cal.meaning.idle();
    const took = Date.now() - t0;
    assert.ok(took >= 1900 && took < 3900, String(took));
    assert.equal(d.cal.meaning.status().down, true);
    assert.equal(d.cal.meaning.status().vectors, UPCOMING);
  } finally {
    await d.close();
    await emb2.close();
  }
});

test("wrong lengths, another model, garbage: nothing is offered from them", async () => {
  // Garbage from the start: no vectors, no crash, the search answers.
  for (const mode of ["garbage", "count", "nan", "strings", "mixed"]) {
    const emb = await fake.start();
    emb.mode = mode;
    const s = await setup({ emb, knobs: { retryMs: 60000 } });
    try {
      assert.equal(s.cal.meaning.status().vectors, 0, mode);
      assert.equal(s.cal.meaning.status().down, true, mode);
      const a = await s.ask("karioke");
      assert.equal(a.total, 0);
      assert.equal("closest" in a, false, mode);
      assert.equal(fs.existsSync(path.join(s.dir, "meaning.json")), false, mode);
    } finally {
      await s.close();
      await emb.close();
    }
  }
  // Questions answered with another length: nothing, and one event is asked
  // again to see whether the embedder changed (it did not).
  const emb = await fake.start();
  const s = await setup({ emb });
  try {
    emb.queryMode = "dim";
    const before = emb.documents().length;
    assert.equal("closest" in (await s.ask("karioke")), false);
    await s.cal.meaning.idle();
    assert.equal(emb.documents().length, before + 1);
    assert.equal(s.cal.meaning.status().dim, fake.DIM);
    assert.equal(s.cal.meaning.status().vectors, UPCOMING);
    assert.ok(s.logs.some((l) => /another model or length/.test(l)));
    // The embedder now answers everything with another length: every event
    // is computed again, then questions work.
    emb.queryMode = null;
    emb.mode = "dim";
    seed(s.dir, events().map((e) => (e.id === "snow" ? { ...e, description: "A frosty walk." } : e)));
    await s.cal.refresh({ enrich: false });
    await s.cal.meaning.idle();
    assert.equal(s.cal.meaning.status().dim, 24);
    assert.equal(s.cal.meaning.status().vectors, UPCOMING);
    assert.equal(saved(s.dir).dim, 24);
    assert.ok(s.logs.some((l) => /changed .*computing every event again/.test(l)));
    assert.deepEqual(ids(await s.ask("snowshoeing")), ["snow"]);
    // Another model name: the same.
    emb.mode = "model";
    seed(s.dir, events().map((e) => (e.id === "snow" ? { ...e, description: "A frosty walk, again." } : e)));
    await s.cal.refresh({ enrich: false });
    await s.cal.meaning.idle();
    assert.equal(s.cal.meaning.status().model, "fake-embedder-1-other");
    assert.equal(s.cal.meaning.status().dim, fake.DIM);
    assert.equal(s.cal.meaning.status().vectors, UPCOMING);
  } finally {
    await s.close();
    await emb.close();
  }
});

// ---------------------------------------------------- what is sent, when
test("only new and changed events are sent again; the vectors survive a restart", async () => {
  const emb = await fake.start();
  const s = await setup({ emb });
  try {
    assert.equal(emb.documents().length, UPCOMING);
    const changed = events()
      .filter((e) => e.id !== "f3") // gone
      .map((e) =>
        e.id === "f1" ? { ...e, description: "A new description." } : e.id === "f2" ? { ...e, title: "Seed Swap and Plant Sale" } : e.id === "f4" ? { ...e, time: "18:00", location: "Riverton Town Hall" } : e,
      )
      .concat([ev("new1", { title: "Winter Lantern Walk", description: "Lanterns by the river.", date: L.addDays(today, 20) })]);
    seed(s.dir, changed);
    emb.requests.length = 0;
    await s.cal.refresh({ enrich: false });
    await s.cal.meaning.idle();
    const sent = emb.documents();
    assert.equal(sent.length, 3);
    assert.ok(sent.some((t) => t.endsWith("A new description.")));
    assert.ok(sent.some((t) => t.startsWith("Seed Swap and Plant Sale\n")));
    assert.ok(sent.some((t) => t.startsWith("Winter Lantern Walk\n")));
    const file = saved(s.dir);
    // (An event that left the feed stays listed, with a note: it keeps its
    // vector while it is upcoming.)
    assert.equal(Object.keys(file.vectors).length, UPCOMING + 1);
    assert.equal(file.model, "fake-embedder-1");
    assert.equal(file.dim, fake.DIM);
    assert.equal(file.embedder, emb.url);
  } finally {
    await s.close();
  }
  // A restart on the same folder: nothing is computed again.
  emb.requests.length = 0;
  const again = await setup({ emb, dir: s.dir });
  try {
    await again.cal.refresh({ enrich: false });
    await again.cal.meaning.idle();
    assert.equal(emb.documents().length, 0);
    assert.equal(again.cal.meaning.status().vectors, UPCOMING + 1);
    assert.deepEqual(ids(await again.ask("karioke")), ["sing"]);
    assert.deepEqual(emb.queries(), ["karioke"]);
    // The same question again is not sent again.
    await again.ask("karioke");
    await again.ask("KARIOKE ");
    assert.deepEqual(emb.queries(), ["karioke"]);
  } finally {
    await again.close();
  }
  // Another embedder address starts over.
  const other = await fake.start();
  const third = await setup({ emb: other, dir: s.dir });
  try {
    await third.cal.refresh({ enrich: false });
    await third.cal.meaning.idle();
    assert.equal(other.documents().length, UPCOMING + 1);
  } finally {
    await third.close();
    await other.close();
    await emb.close();
  }
});

test("caps: what a request may hold", async () => {
  const list = events().concat([ev("long", { title: "L".repeat(300), description: "Very long. ".repeat(2000), date: L.addDays(today, 2) })]);
  const s = await setup({ events: list, meaning: { batch: 3 } });
  try {
    const docs = s.emb.requests.filter((r) => r.kind === "document");
    assert.ok(docs.length >= Math.ceil((UPCOMING + 1) / 3));
    assert.ok(docs.every((r) => r.texts.length <= 3));
    assert.ok(s.emb.documents().every((t) => t.length <= 2000));
    const long = s.emb.documents().find((t) => t.startsWith("LLL"));
    assert.equal(long.length, 2000);
    // (The title as listed: the calendar keeps at most 180 characters of it.)
    assert.equal(long.indexOf("\n"), Math.min(200, s.cal.get("long").title.length));
    const q = "karioke " + "please ".repeat(21);
    await s.ask(q);
    const sent = s.emb.queries();
    assert.equal(sent.length, 1);
    assert.ok(sent[0].length <= 200);
    assert.ok(s.emb.requests.filter((r) => r.kind === "query").every((r) => r.texts.length === 1));
  } finally {
    await s.close();
  }
});

test("no question is logged", async () => {
  const emb = await fake.start();
  const seen = [];
  const keep = { error: console.error, warn: console.warn, log: console.log, info: console.info };
  for (const k of Object.keys(keep)) console[k] = (...a) => seen.push(a.join(" "));
  try {
    const dir = tmp();
    seed(dir, events());
    // The module's own default log (console.error), not the tests' knob.
    const cal = createCalendar({ dir, site: { ...SITE, meaning: { embedder: emb.url, timeout_ms: 200 } }, meaning: { startDelayMs: 0, debounceMs: 0, pauseMs: 0, retryMs: 60000, downMs: 0 } });
    await cal.refresh({ enrich: false });
    await cal.meaning.idle();
    const web = await listen(async (req, res) => (await cal.handle(req, res)) || (res.writeHead(404), res.end()));
    const secret = "karioke for my neighbor ellie";
    for (const mode of ["down", "500", "garbage", "slow", "dim", "ok"]) {
      emb.queryMode = mode;
      emb.slowMs = 1000;
      const r = await fetch(web.origin + "/public/calendar/search?q=" + encodeURIComponent(secret) + "&closest=1");
      assert.equal(r.status, 200);
      await r.json();
    }
    await cal.meaning.idle();
    cal.stop();
    await web.close();
    assert.ok(seen.some((l) => /meaning embedder/.test(l)));
    assert.equal(seen.some((l) => /karioke|ellie|neighbor/i.test(l)), false, seen.join("\n"));
  } finally {
    Object.assign(console, keep);
    await emb.close();
  }
});

// ------------------------------------------- only when asked; the limits
test("closest only when asked: any other request never waits for the embedder", async () => {
  const emb = await fake.start();
  const s = await setup({ emb, meaning: { timeout_ms: 5000 } });
  try {
    // The embedder hangs on questions.
    emb.queryMode = "slow";
    emb.slowMs = 60000;
    for (const q of ["karioke", "pilates", "snowshoeing", "zqxv blorft"]) {
      const t0 = Date.now();
      const a = await s.ask(q, "", true);
      assert.ok(Date.now() - t0 < 1000, q + " " + (Date.now() - t0));
      assert.equal(a.total, 0, q);
      assert.equal("closest" in a, false, q);
    }
    assert.equal(emb.queries().length, 0);
    // closest=0, or anything but 1: the same.
    assert.equal("closest" in (await s.ask("karioke", "&closest=0", true)), false);
    assert.equal(emb.queries().length, 0);
    // The same answer with and without: closest=1 changes nothing else.
    emb.queryMode = null;
    const plain = await s.ask("karioke", "", true);
    const asked = await s.ask("karioke");
    assert.deepEqual(asked.closest.results.map((r) => r.id), ["sing"]);
    delete asked.closest;
    assert.equal(JSON.stringify(asked), JSON.stringify(plain));
  } finally {
    await s.close();
    await emb.close();
  }
});

test("questions to the embedder: at most 2 at once and 30 a minute; over that, none at once and not remembered", async () => {
  assert.deepEqual([meaning.QUESTIONS_AT_ONCE, meaning.QUESTIONS_PER_MINUTE], [2, 30]);
  const emb = await fake.start();
  const s = await setup({ emb });
  try {
    emb.queryMode = "slow";
    emb.slowMs = 400;
    // Five different questions at once: two are sent, three get none at once.
    const qs = ["karioke", "karioke zza", "karioke zzb", "karioke zzc", "karioke zzd"];
    const t0 = Date.now();
    const timed = await Promise.all(qs.map(async (q) => {
      const a = await s.ask(q);
      return { q, ms: Date.now() - t0, closest: !!a.closest };
    }));
    assert.equal(emb.queries().length, 2);
    assert.equal(emb.maxInflight.query, 2);
    const got = timed.filter((x) => x.closest);
    const none = timed.filter((x) => !x.closest);
    assert.equal(got.length, 2);
    assert.equal(none.length, 3);
    assert.ok(none.every((x) => x.ms < 300), JSON.stringify(none));
    assert.ok(got.every((x) => x.ms >= 350), JSON.stringify(got));
    assert.equal(s.cal.meaning.status().questions.refused, 3);
    assert.equal(s.logs.filter((l) => /more questions than the embedder is sent \(2 at once, 30 a minute\)/.test(l)).length, 1);
    // Not remembered as "nothing": asked again, they are sent.
    emb.queryMode = null;
    for (const x of none) assert.deepEqual(ids(await s.ask(x.q)), ["sing"], x.q);
    assert.equal(emb.queries().length, 5);
    // The same question at once: one request; a kept vector: none.
    emb.queryMode = "slow";
    const same = await Promise.all([1, 2, 3, 4].map(() => s.ask("singalong zzs")));
    assert.ok(same.every((a) => ids(a)[0] === "sing"));
    assert.equal(emb.queries().filter((q) => q === "singalong zzs").length, 1);
    emb.queryMode = null;
    await s.ask("karioke");
    assert.equal(emb.queries().length, 6);
    // 30 sent in this minute: the next new one gets none, without a request.
    for (let i = 0; emb.queries().length < 30; i++) await s.ask(`karioke zz${i}`);
    assert.equal(s.cal.meaning.status().questions.last_minute, 30);
    const over = await s.ask("karioke yy");
    assert.equal("closest" in over, false);
    assert.equal(emb.queries().length, 30);
    assert.equal(s.cal.meaning.status().questions.refused, 4);
    // Kept vectors still cost nothing and still answer.
    assert.deepEqual(ids(await s.ask("karioke")), ["sing"]);
    assert.equal(emb.queries().length, 30);
    assert.equal(s.logs.filter((l) => /more questions than/.test(l)).length, 1);
  } finally {
    await s.close();
    await emb.close();
  }
});

test("under load: 120 different questions at once while a pass runs; neither starves the other", async () => {
  // One model, one request at a time (as on a small server), 10 ms a text.
  // Every event's text changes, so the pass computes every vector again
  // (the old ones answer meanwhile).
  const rewrite = async (c, word) => {
    seed(c.dir, events().map((e) => ({ ...e, description: e.description + " " + word })));
    await c.cal.refresh({ enrich: false });
    const t0 = Date.now();
    return c.cal.meaning.idle().then(() => Date.now() - t0);
  };
  const emb = await fake.start();
  const quiet = await setup({ emb });
  let alone;
  try {
    emb.serialMs = 10;
    alone = await rewrite(quiet, "Updated.");
    assert.equal(emb.documents().length, 2 * UPCOMING);
  } finally {
    await quiet.close();
    await emb.close();
  }
  const emb2 = await fake.start();
  const s = await setup({ emb: emb2 });
  try {
    emb2.serialMs = 10;
    const pass = rewrite(s, "Updated.");
    await new Promise((done) => setTimeout(done, 100));
    const asked = await Promise.all(
      Array.from({ length: 120 }, (_, i) => {
        const t = Date.now();
        return s.ask(`karioke zz${i} blorp${i * 7}`).then((a) => ({ ms: Date.now() - t, closest: !!a.closest }));
      }),
    );
    const took = await pass;
    assert.equal(emb2.documents().length, 2 * UPCOMING);
    assert.equal(s.cal.meaning.status().vectors, UPCOMING);
    assert.ok(emb2.maxInflight.query <= 2, JSON.stringify(emb2.maxInflight));
    assert.equal(emb2.maxInflight.document, 1);
    assert.ok(emb2.maxInflight.all <= 3, JSON.stringify(emb2.maxInflight));
    const sent = emb2.queries().length;
    assert.ok(sent >= 2 && sent <= 30, String(sent));
    const offered = asked.filter((x) => x.closest).length;
    assert.ok(offered >= 1 && offered <= sent, String(offered));
    // The pass is slowed by at most the questions sent (10 ms each) and
    // some slack; the questions are not held up by the pass beyond one
    // batch (8 texts).
    assert.ok(took < alone + sent * 10 + 1500, JSON.stringify({ took, alone, sent }));
    const slowest = Math.max(...asked.map((x) => x.ms));
    assert.ok(slowest < 3000, String(slowest));
    console.log(`# load: pass alone ${alone} ms; with 120 questions at once ${took} ms; questions sent ${sent}; with closest ${offered}; slowest answer ${slowest} ms; in flight at most ${JSON.stringify(emb2.maxInflight)}`);
  } finally {
    await s.close();
    await emb2.close();
  }
});

// ------------------------------------------------------------- the page
// The page's functions, run as the page runs them (as test/tags.test.cjs
// does), with a stand-in page around them.
function pagePart() {
  const src = fs.readFileSync(path.join(__dirname, "../web/calendar/calendar.js"), "utf8");
  const pick = (name) => {
    let at = src.indexOf(`  async function ${name}(`);
    if (at < 0) at = src.indexOf(`  function ${name}(`);
    assert.ok(at > 0, name);
    let depth = 0,
      i = src.indexOf("{", at);
    for (; i < src.length; i++) {
      if (src[i] === "{") depth++;
      else if (src[i] === "}" && --depth === 0) break;
    }
    return src.slice(at, i + 1);
  };
  assert.match(src, /\n {4}closestFor\(\);\n/, "render() calls closestFor()");
  const timers = [];
  const fetched = [];
  const drawn = [];
  const el = {
    "#search": { value: "" },
    "#ondate": { value: "" },
    "#events": {
      html: "",
      querySelector: (s) => (s === ".closest" && el["#events"].html.includes('class="closest"') ? { remove: () => (el["#events"].html = el["#events"].html.replace(/<section class="closest"[\s\S]*<\/section>/, "")) } : null),
      insertAdjacentHTML: (where, html) => {
        el["#events"].html += html;
        drawn.push(html);
      },
    },
  };
  const ctx = {
    SITE: { closest: true },
    SEARCH: {},
    API: "/public/calendar/",
    view: "agenda",
    range: "",
    today: "2026-12-01",
    includeNearby: false,
    question: null,
    events: [],
    URLSearchParams,
    AbortController,
    queueMicrotask,
    Promise,
    Array,
    Map,
    String,
    Object,
    $: (s) => el[s],
    filters: () => ({ ...(ctx.quick || {}) }),
    // The chips and the town switch: the page's own state (filters.js) and
    // its own chipParams (below), as the page has them.
    F: require("../web/calendar/filters.js"),
    CATEGORY_KEYS: ["events", "schools", "sports", "government"],
    sources: [{ key: "library" }, { key: "district" }],
    sel: require("../web/calendar/filters.js").blank(),
    weekend: () => ["2026-12-04", "2026-12-06"],
    inWeekend: (list) => list.filter((e) => e.date >= "2026-12-04" && e.date <= "2026-12-06"),
    onDay: (e, d) => e.date <= d && (e.end_date || e.date) >= d,
    get: (id) => ctx.events.find((e) => e.id === id),
    card: (e) => `<article data-id="${e.id}">${e.title}</article>`,
    escape: (t) => String(t).replace(/[&<>"]/g, (c) => "&#" + c.charCodeAt(0) + ";"),
    dateLabel: (d, o) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { ...o, timeZone: "UTC" }),
    setTimeout: (fn, ms) => {
      const t = { fn, ms, done: false };
      timers.push(t);
      return t;
    },
    clearTimeout: (t) => t && (t.done = true),
    fetch: (url, init) => {
      const call = { url, init };
      fetched.push(call);
      return new Promise((ok, no) => {
        call.ok = ok;
        call.no = no;
        init.signal.addEventListener("abort", () => no(Object.assign(new Error("aborted"), { name: "AbortError" })));
      });
    },
  };
  vm.createContext(ctx);
  vm.runInContext(`const closest = { key: "", timer: null, ctrl: null, kept: new Map() };\n${pick("chipParams")}\n${pick("closestKey")}\n${pick("closestFor")}\n${pick("askClosest")}\n${pick("drawClosest")}\nthis.api = { closestKey, closestFor, askClosest, drawClosest, closest };`, ctx);
  const settle = () => new Promise((done) => setImmediate(done));
  // The pause is over: what was waiting starts (and is not awaited: its
  // request is answered by the test).
  const run = async () => {
    for (const t of timers.filter((x) => !x.done)) {
      t.done = true;
      t.fn();
    }
    await settle();
  };
  return { ctx, el, timers, fetched, drawn, run, settle, ...ctx.api };
}
const asked = (text, results, extra = {}) => ({ query: { text, words: text.split(" "), subjects: [], dated: false, ...extra }, result: { results, total: results.length } });
const reply = (list) => ({ ok: true, json: async () => ({ total: 0, results: [], ...(list ? { closest: { results: list.map((e) => ({ id: e.id, more: [] })), events: list } } : {}) }) });

test("the page: off, a full answer or nothing to ask about: no request", async () => {
  const p = pagePart();
  p.el["#search"].value = "karioke";
  p.ctx.question = asked("karioke", []);
  p.ctx.SITE = {};
  p.closestFor();
  assert.equal(p.timers.length, 0);
  p.ctx.SITE = { closest: true };
  p.ctx.question = asked("karioke", [{ id: "a", tier: 1 }]);
  p.closestFor();
  assert.equal(p.timers.length, 0);
  p.ctx.question = asked("this saturday", [], { words: [], dated: true });
  p.el["#search"].value = "this saturday";
  p.closestFor();
  assert.equal(p.timers.length, 0);
  p.ctx.question = asked("karioke", []);
  p.el["#search"].value = "karioke";
  p.ctx.view = "registration";
  p.closestFor();
  assert.equal(p.timers.length, 0);
  assert.equal(p.fetched.length, 0);
});

test("the page: one request after a pause, cancelled by a new question; drawn last, apart", async () => {
  const p = pagePart();
  const sing = { id: "sing", title: "Holiday Sing Night", date: "2026-12-05" };
  p.ctx.events = [sing];
  p.el["#search"].value = "karioke";
  p.ctx.question = asked("karioke", [{ id: "x", tier: 2 }]);
  p.ctx.quick = { free: true };
  p.ctx.sel.nearby = true;
  p.closestFor();
  // Typing never waits: nothing is asked until the pause is over.
  assert.equal(p.fetched.length, 0);
  assert.equal(p.timers.length, 1);
  assert.equal(p.timers[0].ms, 700);
  // A new question before the pause ends: only it is asked.
  p.el["#search"].value = "karaoke night";
  p.ctx.question = asked("karaoke night", []);
  p.closestFor();
  assert.equal(p.timers[0].done, true);
  await p.run();
  assert.equal(p.fetched.length, 1);
  const url = new URL(p.fetched[0].url, "https://calendar.example.org");
  assert.equal(url.pathname, "/public/calendar/search");
  assert.equal(url.searchParams.get("q"), "karaoke night");
  assert.equal(url.searchParams.get("closest"), "1");
  assert.equal(url.searchParams.get("limit"), "1");
  assert.equal(url.searchParams.get("free"), "1");
  assert.equal(url.searchParams.get("nearby"), "1");
  // A question about something looks in school-day notices too (the
  // page's own rule, filters.js schoolDates): nothing said about them.
  assert.equal(url.searchParams.get("schooldates"), null);
  assert.equal(url.searchParams.get("not_category"), null);
  // Changing the question while the request is out cancels it: not drawn.
  p.el["#search"].value = "karaoke nights";
  p.ctx.question = asked("karaoke nights", []);
  p.closestFor();
  assert.equal(p.fetched[0].init.signal.aborted, true);
  await p.settle();
  assert.equal(p.drawn.length, 0);
  // The new one is asked after its pause and drawn when it comes back.
  await p.run();
  assert.equal(p.fetched.length, 2);
  p.fetched[1].ok(reply([sing]));
  await p.settle();
  await p.settle();
  assert.equal(p.drawn.length, 1);
  assert.match(p.drawn[0], /^<section class="closest" aria-labelledby="closest-title"><h3 class="closest-title" id="closest-title">Nothing matches exactly\. Closest in meaning:<\/h3>/);
  assert.match(p.drawn[0], /Not answers/);
  // Each under its day, as in the list.
  assert.match(p.drawn[0], /<section class="day-group"><div class="date-stamp"><small>Sat<\/small><strong>5<\/strong><small>Dec<\/small><\/div><div><article data-id="sing">Holiday Sing Night<\/article><\/div><\/section><\/section>$/);
  // The same question drawn again (another render): from the copy, no request.
  p.closestFor();
  await p.settle();
  assert.equal(p.fetched.length, 2);
  assert.equal(p.drawn.length, 2);
  assert.equal((p.el["#events"].html.match(/class="closest"/g) || []).length, 1);
  // A full answer now: nothing is drawn or asked.
  p.ctx.question = asked("karaoke nights", [{ id: "sing", tier: 1 }]);
  p.closestFor();
  await p.settle();
  assert.equal(p.drawn.length, 2);
  assert.equal(p.timers.filter((t) => !t.done).length, 0);
});

test("the page: the closest request carries the chips as the page reads them", async () => {
  const p = pagePart();
  const F = p.ctx.F;
  p.el["#search"].value = "karioke";
  p.ctx.question = asked("karioke", []);
  // School-day notices hidden for good (a tap while a question shows
  // them), civic meetings hidden, one organization chosen by name.
  F.toggleCategory(p.ctx.sel, "schools", true);
  F.toggleCategory(p.ctx.sel, "government", true);
  F.toggleSource(F.noSources(p.ctx.sel), "library");
  p.closestFor();
  await p.run();
  assert.equal(p.fetched.length, 1);
  const url = new URL(p.fetched[0].url, "https://calendar.example.org");
  // Said so the server keeps it out for a question too (it drops
  // schooldates for questions about something).
  assert.equal(url.searchParams.get("not_category"), "schools,government");
  assert.equal(url.searchParams.get("schooldates"), null);
  assert.equal(url.searchParams.get("source"), "library");
});

test("the page: a failure is not kept, nothing is kept a minute, events found are kept; the page's own date applies", async () => {
  const p = pagePart();
  const key = () => p.closest.key;
  p.el["#search"].value = "pilates";
  p.ctx.question = asked("pilates", []);
  p.closestFor();
  await p.run();
  // A network error: nothing drawn, nothing kept; the next render asks again.
  p.fetched[0].no(new TypeError("Failed to fetch"));
  await p.settle();
  assert.equal(p.drawn.length, 0);
  assert.equal(p.closest.kept.has(key()), false);
  p.closestFor();
  await p.run();
  assert.equal(p.fetched.length, 2);
  // An error status (here: too many requests): the same.
  p.fetched[1].ok({ ok: false, status: 429, json: async () => ({ error: "Please wait before trying again." }) });
  await p.settle();
  assert.equal(p.drawn.length, 0);
  assert.equal(p.closest.kept.has(key()), false);
  p.closestFor();
  await p.run();
  assert.equal(p.fetched.length, 3);
  // An answer with nothing close: kept for a minute, then asked again.
  p.fetched[2].ok(reply(null));
  await p.settle();
  await p.settle();
  assert.equal(p.drawn.length, 0);
  assert.equal(p.closest.kept.get(key()).found.results.length, 0);
  p.closestFor();
  await p.settle();
  assert.equal(p.timers.filter((t) => !t.done).length, 0);
  assert.equal(p.fetched.length, 3);
  p.closest.kept.get(key()).at -= 60000;
  p.closestFor();
  await p.run();
  assert.equal(p.fetched.length, 4);
  // Events found: kept (here, past a minute), drawn again without a request.
  const a = { id: "a", title: "Tai Chi in the Park", date: "2026-12-05" };
  const b = { id: "b", title: "Qigong Workshop", date: "2026-12-08" };
  p.ctx.events = [a, b];
  p.fetched[3].ok(reply([a]));
  await p.settle();
  await p.settle();
  assert.equal(p.drawn.length, 1);
  p.closest.kept.get(key()).at -= 3600000;
  p.closestFor();
  await p.settle();
  assert.equal(p.fetched.length, 4);
  assert.equal(p.drawn.length, 2);
  // The page's "This weekend", with no date in the question: sent, and
  // what falls outside it is not drawn.
  p.ctx.range = "weekend";
  p.el["#search"].value = "pilates stretch";
  p.ctx.question = asked("pilates stretch", []);
  p.closestFor();
  await p.run();
  const url = new URL(p.fetched[4].url, "https://calendar.example.org");
  assert.deepEqual([url.searchParams.get("from"), url.searchParams.get("to")], ["2026-12-04", "2026-12-06"]);
  p.fetched[4].ok(reply([a, b]));
  await p.settle();
  await p.settle();
  assert.equal(p.drawn.length, 3);
  assert.match(p.drawn[2], /data-id="a"/);
  assert.equal(p.drawn[2].includes('data-id="b"'), false);
});
