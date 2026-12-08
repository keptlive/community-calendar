"use strict";
// node --test test/*.test.cjs
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const lib = require("../server/calendar/lib");
const { loadSite, publicSite } = require("../server/calendar/site");
const { createCalendar } = require("../server/calendar");
const { createServer } = require("../server");
const { createAccounts } = require("../server/accounts");
const planning = require("../web/calendar/planning");
const forum = require("../integrations/community-forum.cjs");

const SITE = {
  name: "Riverton Community Calendar",
  short_name: "Riverton",
  base_url: "https://calendar.example.org",
  timezone: "America/Chicago",
  locality: { home_match: "riverton", nearby_match: "lakeside|maple hollow" },
};
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "calendar-test-"));
const L = lib.create(loadSite(SITE));
const soon = (days) => L.addDays(L.day(), days);

function seed(dir, events) {
  fs.writeFileSync(
    path.join(dir, "pipeline-events.json"),
    JSON.stringify(events),
  );
}
const sample = (over = {}) => ({
  id: "e1",
  title: "Story Time",
  date: soon(3),
  time: "10:00am",
  end_time: "10:45am",
  location: "Riverton Public Library",
  source: "Riverton Public Library",
  source_key: "library",
  category: "events",
  locality: "local",
  url: "https://library.example/event/story-time",
  ...over,
});

test("site config: defaults, merging and what the page receives", () => {
  const site = loadSite(SITE);
  assert.equal(site.host, "calendar.example.org");
  assert.equal(site.timezone_label, "Central Time");
  assert.equal(site.digest_title, "Your Riverton weekend");
  assert.match(site.user_agent, /calendar\.example\.org/);
  assert.equal(site.locality.home_key, "local"); // not given: default kept
  assert.equal(
    loadSite({ base_url: "https://x.example/" }).base_url,
    "https://x.example",
  );
  assert.equal(
    loadSite({}, { base_url: "https://y.example" }).host,
    "y.example",
  );
  assert.throws(() => loadSite({ timezone: "Mars/Olympus" }), /time zone/);
  assert.equal(loadSite({ surprise: 1 }).surprise, undefined);
  const page = publicSite(site);
  assert.equal(page.name, SITE.name);
  assert.equal(page.user_agent, undefined);
});

test("times: clocks, time zone and the hour that does not exist", () => {
  assert.equal(lib.clock("7:05 PM"), "19:05");
  assert.equal(lib.clock("12:00 am"), "00:00");
  assert.equal(lib.clock("25:00"), "");
  assert.equal(lib.dateOnly("2026-02-30"), false);
  // 18:00 in Chicago is 00:00 UTC in winter and 23:00 UTC in summer.
  assert.equal(
    L.instant("2026-12-01", "18:00").toISOString(),
    "2026-12-02T00:00:00.000Z",
  );
  assert.equal(
    L.instant("2026-07-01", "18:00").toISOString(),
    "2026-07-01T23:00:00.000Z",
  );
  assert.throws(() => L.instant("2026-03-08", "02:30"), /does not exist/);
});

test("normalize: locality rules, overnight end, relative links", () => {
  const base = { id: "a", title: "T", date: "2026-12-01" };
  assert.equal(L.normalize({ ...base, locality: "nearby" }).locality, "nearby");
  assert.equal(L.normalize({ ...base, locality: "local" }).locality, "local");
  assert.equal(
    L.normalize({ ...base, location: "Lakeside Hall" }).locality,
    "nearby",
  );
  assert.equal(
    L.normalize({ ...base, location: "Riverton Hall near Lakeside" }).locality,
    "local",
  );
  assert.equal(
    L.normalize({ ...base, location: "Somewhere" }).locality,
    "local",
  );
  const late = L.normalize({ ...base, time: "10:00 PM", end_time: "1:00 AM" });
  assert.equal(late.end_date, "2026-12-02");
  assert.equal(L.normalize({ ...base, url: "/events/1" }).url, "");
  const custom = lib.create(
    loadSite({
      ...SITE,
      relative_url_base: "https://news.example",
      locality: { home_key: "riverton" },
    }),
  );
  assert.equal(
    custom.normalize({ ...base, url: "/events/1" }).url,
    "https://news.example/events/1",
  );
  assert.equal(
    custom.normalize({ ...base, locality: "local" }).locality,
    "riverton",
  );
  assert.equal(custom.normalize(base).timezone, "America/Chicago");
});

test("validate: what a member may publish", () => {
  const good = {
    title: "Chess Club",
    date: "2026-12-01",
    time: "14:00",
    location: "Library",
  };
  assert.equal(L.validate(good).time, "14:00");
  assert.throws(() => L.validate({ ...good, title: "ab" }), /title/);
  assert.throws(() => L.validate({ ...good, time: "" }), /start time/);
  // An end before the start means "past midnight" unless the end date says otherwise.
  assert.equal(
    L.validate({ ...good, end_time: "13:00" }).end_date,
    "2026-12-02",
  );
  assert.throws(
    () => L.validate({ ...good, end_time: "13:00", end_date: "2026-12-01" }),
    /after the start/,
  );
  assert.throws(
    () => L.validate({ ...good, age_min: 12, age_max: 6 }),
    /Maximum age/,
  );
  assert.equal(L.validate({ ...good, time: "", all_day: true }).all_day, true);
  assert.equal(
    L.validate({ ...good, registration_url: "javascript:alert(1)" })
      .registration_url,
    "",
  );
});

test("filters: free, ages, nearby, search", () => {
  const e = L.normalize({
    id: "a",
    title: "Bird Walk",
    date: "2026-12-01",
    cost: "Free",
    locality: "nearby",
    ages: ["All ages"],
    tags: ["nature"],
  });
  assert.equal(lib.matches(e, {}), false); // nearby is opt-in
  assert.equal(lib.matches(e, { nearby: "1", free: "1", q: "nature" }), true);
  assert.equal(
    lib.matches({ ...e, cost: "$5" }, { nearby: "1", free: "1" }),
    false,
  );
  assert.equal(
    lib.matches(
      { ...e, cost: "Free with $5 parking" },
      { nearby: "1", free: "1" },
    ),
    false,
  );
  assert.equal(
    lib.matches({ ...e, ages: [], age_min: 16 }, { nearby: "1", age: "12" }),
    false,
  );
  assert.equal(
    lib.matches({ ...e, ages: [], age_min: 16 }, { nearby: "1", age: "30" }),
    true,
  );
});

test("calendar files: escaping, folding, identity, cancellations", () => {
  const e = L.normalize({
    id: "abc",
    title: "Soup; Bread, and Talk",
    date: "2026-12-01",
    time: "18:00",
    end_time: "19:30",
    location: "Hall",
    status: "canceled",
    description: "x".repeat(200),
  });
  const text = L.ics([e], "https://calendar.example.org");
  assert.match(
    text,
    /PRODID:-\/\/Riverton Community Calendar\/\/Community Calendar\/\/EN/,
  );
  assert.match(text, /UID:abc@calendar\.example\.org/);
  assert.match(text, /SUMMARY:Soup\\; Bread\\, and Talk/);
  assert.match(text, /DTSTART:20261202T000000Z/);
  assert.match(text, /STATUS:CANCELLED/);
  assert.ok(text.split("\r\n").every((line) => Buffer.byteLength(line) <= 75));
  const allDay = L.ics(
    [
      L.normalize({
        id: "d",
        title: "Fair",
        date: "2026-12-05",
        all_day: true,
      }),
    ],
    "https://x.example",
  );
  assert.match(
    allDay,
    /DTSTART;VALUE=DATE:20261205\r\nDTEND;VALUE=DATE:20261206/,
  );
  assert.match(
    L.google(e, "https://calendar.example.org"),
    /ctz=America%2FChicago/,
  );
});

test("plans: overlaps and tight changes of place", () => {
  const a = {
    title: "A",
    date: "2026-12-01",
    time: "10:00",
    end_time: "11:00",
    location: "X",
    status: "scheduled",
  };
  const b = {
    title: "B",
    date: "2026-12-01",
    time: "10:30",
    end_time: "12:00",
    location: "Y",
    status: "scheduled",
  };
  const c = {
    title: "C",
    date: "2026-12-01",
    time: "11:10",
    end_time: "12:00",
    location: "Y",
    status: "scheduled",
  };
  assert.deepEqual(planning.warnings([a, b], 1), ["Overlaps with A."]);
  assert.match(
    planning.warnings([a, c], 1)[0],
    /10 minutes after A at a different location/,
  );
  assert.deepEqual(planning.warnings([a, { ...c, status: "canceled" }], 1), []);
});

test("accounts: invite tokens, private file", () => {
  const dir = tmp();
  const accounts = createAccounts(dir);
  const token = accounts.add({ name: "Ana", admin: true });
  assert.ok(token.length >= 24);
  assert.equal(accounts.getAccount(token).name, "Ana");
  assert.equal(accounts.isAdmin(token), true);
  assert.equal(accounts.getAccount("__proto__"), null);
  assert.equal(accounts.getAccount("nope"), null);
  assert.equal(fs.statSync(accounts.file).mode & 0o777, 0o600);
  assert.equal(accounts.remove(token), true);
  assert.equal(accounts.getAccount(token), null);
});

test("preview account: in memory with --dev only, never on disk", async (t) => {
  const dir = tmp();
  const listen = async (app) => {
    await new Promise((done) => app.server.listen(0, "127.0.0.1", done));
    t.after(() => app.server.close());
    return `http://127.0.0.1:${app.server.address().port}`;
  };
  const mine = (origin) =>
    fetch(origin + "/public/calendar/mine", {
      headers: { Authorization: "Bearer dev-test-member-token" },
    });
  // A real server and a preview server share one data folder.
  const real = await listen(createServer({ dir, site: SITE, collect: false }));
  const preview = await listen(
    createServer({ dir, site: SITE, collect: false, development: true }),
  );
  const asPreview = await mine(preview);
  assert.equal(asPreview.status, 200);
  assert.equal((await asPreview.json()).admin, true);
  // The well-known token works on the preview only and was never written down.
  assert.equal((await mine(real)).status, 401);
  assert.equal(fs.existsSync(path.join(dir, "accounts.json")), false);
  assert.equal(
    (await fetch(preview + "/dev", { redirect: "manual" })).headers.get(
      "location",
    ),
    "/calendar#signin=dev-test-member-token",
  );
  // A malformed address is a bad request, not a crash.
  assert.equal((await fetch(real + "/calendar/assets/%E0%A4%A")).status, 400);
  assert.equal((await fetch(real + "/healthz")).status, 200);
});

test("bad collected values are contained, not contagious", async (t) => {
  const dir = tmp();
  seed(dir, [
    sample(),
    sample({ id: "no-title", title: "  " }),
    sample({ id: "bad-date", date: "2027-3-5" }),
    null,
    // Date-only deadline, a script link, and a clock that does not exist
    // (02:30 on the night clocks go forward in Chicago).
    sample({
      id: "odd",
      title: "Odd One",
      date: "2027-03-14",
      time: "2:30 AM",
      registration_deadline: "2027-03-01",
      registration_url: "javascript:alert(1)",
      watch_url: "https://video.example/watch",
    }),
    sample({
      id: "junk-deadline",
      title: "Junk Deadline",
      registration_deadline: "soon",
    }),
  ]);
  const app = createServer({ dir, site: SITE, collect: false });
  await new Promise((done) => app.server.listen(0, "127.0.0.1", done));
  t.after(() => app.server.close());
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const result = await app.calendar.refresh({ enrich: false });
  assert.equal(result.error, null);
  assert.equal(result.count, 3); // the two unusable records and the null are skipped

  const list = await (
    await fetch(origin + "/public/calendar/events?to=2028-01-01")
  ).json();
  const odd = list.events.find((e) => e.id === "odd");
  assert.equal(odd.time, ""); // not a real time: shown as not provided
  assert.equal(odd.time_unknown, true);
  assert.equal(odd.registration_url, "");
  assert.equal(odd.watch_url, "https://video.example/watch");
  assert.equal(odd.registration_deadline, "2027-03-01");
  assert.match(odd.registration_google_url, /dates=20270301%2F20270302/);
  assert.equal(
    list.events.find((e) => e.id === "junk-deadline").registration_deadline,
    "",
  );

  // Registration reminders: only events that have a date, and never an error.
  const reminders = await fetch(
    origin + "/public/calendar/feed.ics?kind=registration&to=2028-01-01",
  );
  assert.equal(reminders.status, 200);
  const text = await reminders.text();
  assert.equal(text.match(/BEGIN:VEVENT/g).length, 1);
  assert.match(text, /DTSTART;VALUE=DATE:20270301/);
  assert.equal(
    (await fetch(origin + "/public/calendar/feed.ics?to=2028-01-01")).status,
    200,
  );

  // Odd ids are "not found", and internal errors never reach the visitor.
  const proto = await fetch(origin + "/public/calendar/plan?id=__proto__");
  assert.equal(proto.status, 404);
  assert.equal((await proto.json()).error, "This plan was not found.");
  assert.equal(
    (await fetch(origin + "/public/calendar/event?id=constructor")).status,
    404,
  );
});

test("a forgotten source leaves at once; other missing events stay with a note", async () => {
  const dir = tmp();
  const calendar = createCalendar({ dir, site: SITE });
  seed(dir, [
    sample(),
    sample({ id: "m1", title: "Market", source_key: "market" }),
    sample({ id: "g1", title: "Gone Feed Event", source_key: "club" }),
  ]);
  await calendar.refresh({ enrich: false });
  fs.writeFileSync(
    path.join(dir, "pipeline-sources.json"),
    JSON.stringify({ _forgotten: ["market"], library: { status: "ok" } }),
  );
  seed(dir, [sample()]);
  await calendar.refresh({ enrich: false });
  assert.equal(calendar.get("m1"), undefined);
  assert.match(calendar.get("g1").source_note, /Not in the latest source feed/);
});

test("event pages: a UTC time is converted, a local one is kept as written", () => {
  const { structured } = require("../server/calendar/sources");
  const page = (start, end) =>
    `<html><script type="application/ld+json">${JSON.stringify({ "@type": "Event", name: "Night Sky Talk", startDate: start, endDate: end })}</script><main>Talk</main></html>`;
  const utc = structured(
    page("2026-12-06T01:00:00Z", "2026-12-06T02:30:00Z"),
    "https://x.example/e",
    "America/Chicago",
  );
  assert.deepEqual(
    [utc.date, utc.time, utc.end_date, utc.end_time],
    ["2026-12-05", "19:00", "2026-12-05", "20:30"],
  );
  const local = structured(
    page("2026-12-05T19:00:00-06:00", ""),
    "https://x.example/e",
    "America/Chicago",
  );
  // No end date unless the page states an end (descriptions.md).
  assert.deepEqual(
    [local.date, local.time, local.end_date, local.end_time],
    ["2026-12-05", "19:00", "", ""],
  );
});

test("refresh: reads the collector's file, keeps listings when it breaks", async () => {
  const dir = tmp();
  const calendar = createCalendar({ dir, site: SITE });
  seed(dir, [
    sample(),
    sample({
      id: "e2",
      title: "Bird Walk",
      locality: "nearby",
      location: "Maple Hollow",
    }),
  ]);
  let result = await calendar.refresh({ enrich: false });
  assert.equal(result.count, 2);
  assert.equal(result.error, null);
  // The file disappears or is damaged: nothing is lost, the page is told.
  fs.writeFileSync(path.join(dir, "pipeline-events.json"), "{ not json");
  result = await calendar.refresh({ enrich: false });
  assert.equal(result.count, 2);
  assert.match(result.error, /last successful update/);
  // An event that leaves the feed stays, with a note, instead of vanishing.
  seed(dir, [sample()]);
  await calendar.refresh({ enrich: false });
  const walk = calendar.get("e2");
  assert.match(walk.source_note, /Not in the latest source feed/);
  assert.equal(calendar.get("e1").source_note, undefined);
  // Files are private.
  assert.equal(
    fs.statSync(path.join(dir, "calendar.json")).mode & 0o777,
    0o600,
  );
});

test("notifications: a followed source changes, one message is sent once", async () => {
  const dir = tmp();
  const sent = [];
  const account = { name: "Ana", emailVerified: true };
  const calendar = createCalendar({
    dir,
    site: SITE,
    getAccount: (token) => (token === "tok-ana-0000000000" ? account : null),
    notify: async (message) => sent.push(message) > 0,
  });
  seed(dir, [sample()]);
  await calendar.refresh({ enrich: false });
  calendar.state.prefs["tok-ana-0000000000"] = {
    follow: [],
    sources: ["library"],
    topics: [],
    interests: [],
    ages: [],
    digest: false,
    email: true,
    push: false,
    nearby: false,
    free: false,
    created_at: new Date().toISOString(),
    unsubscribe: "u".repeat(32),
  };
  // Only changes made after someone starts following are sent to them.
  await new Promise((done) => setTimeout(done, 15));
  seed(dir, [sample({ time: "11:00am" })]);
  await calendar.refresh({ enrich: false });
  await calendar.refresh({ enrich: false });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].channel, "email");
  assert.match(sent[0].title, /Story Time — updated/);
  assert.match(sent[0].body, /Start time: 10:00 → 11:00/);
  assert.match(
    sent[0].unsubscribe,
    /^https:\/\/calendar\.example\.org\/public\/calendar\/unsubscribe\?token=u+$/,
  );
});

test("host adapter: email and push go to the host's functions", async () => {
  const calls = [];
  const notify = forum.notificationAdapter({
    acctEmail: (a) => a.email,
    sendEmail: async (...args) => calls.push(["email", ...args]) > 0,
    pushToAccount: async (...args) => calls.push(["push", ...args]) && 2,
  });
  const message = {
    token: "t",
    account: { email: "ana@example.org" },
    title: "T",
    body: "B",
    url: "https://x.example/calendar?event=1",
    unsubscribe: "https://x.example/u",
  };
  assert.equal(await notify({ ...message, channel: "email" }), true);
  assert.equal(calls[0][1], "ana@example.org");
  assert.match(calls[0][3], /Stop calendar alerts: https:\/\/x\.example\/u$/);
  assert.equal(await notify({ ...message, channel: "push" }), true);
  assert.match(calls[1][3].tag, /^calendar-[0-9a-f]{16}$/);
  assert.equal(
    await notify({ ...message, account: {}, channel: "email" }),
    false,
  );
  assert.equal(await notify({ ...message, channel: "pigeon" }), false);
});

test("server: pages, API, sign-in, ownership", async (t) => {
  const dir = tmp();
  seed(dir, [
    sample(),
    sample({
      id: "e2",
      title: "Bird Walk",
      locality: "nearby",
      location: "Maple Hollow",
    }),
  ]);
  fs.writeFileSync(
    path.join(dir, "pipeline-sources.json"),
    JSON.stringify({
      library: { status: "ok", checked_at: new Date().toISOString() },
    }),
  );
  const app = createServer({ dir, site: SITE, collect: false });
  await new Promise((done) => app.server.listen(0, "127.0.0.1", done));
  t.after(() => app.server.close());
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  await app.calendar.refresh({ enrich: false });
  const ana = app.accounts.add({ name: "Ana" });
  const sam = app.accounts.add({ name: "Sam" });
  const call = async (
    route,
    { method = "GET", token, body, headers = {} } = {},
  ) => {
    const response = await fetch(origin + route, {
      method,
      redirect: "manual",
      headers: {
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: response.status, headers: response.headers, text, json };
  };

  // Pages and static files.
  const page = await call("/calendar");
  assert.equal(page.status, 200);
  assert.match(page.text, /<script src="\/public\/calendar\/site\.js" defer>/);
  assert.match(
    page.headers.get("content-security-policy"),
    /script-src 'self'/,
  );
  assert.equal((await call("/")).status, 302);
  assert.equal((await call("/calendar/assets/calendar.js")).status, 200);
  assert.equal((await call("/fonts/Inter.woff2")).status, 200);
  assert.equal(
    (await call("/calendar/assets/..%2F..%2Fserver.js")).status,
    404,
  );
  assert.equal((await call("/data/accounts.json")).status, 404);
  assert.equal((await call("/dev")).status, 404); // only with --dev
  const settings = await call("/public/calendar/site.js");
  assert.match(
    settings.text,
    /^window\.CALENDAR_SITE=\{"name":"Riverton Community Calendar"/,
  );
  assert.doesNotMatch(settings.text, /user_agent/);

  // Reading is open to everyone.
  const local = await call("/public/calendar/events");
  assert.deepEqual(
    local.json.events.map((e) => e.title),
    ["Story Time"],
  );
  assert.equal(
    local.json.sources.find((s) => s.key === "library").status,
    "ok",
  );
  assert.equal(
    (await call("/public/calendar/events?nearby=1")).json.events.length,
    2,
  );
  const feed = await call("/public/calendar/feed.ics");
  assert.match(feed.headers.get("content-type"), /text\/calendar/);
  assert.match(feed.text, /SUMMARY:Story Time/);
  assert.equal((await call("/public/calendar/event?id=missing")).status, 404);

  // Writing needs an account, a JSON body, the same origin and a confirmation.
  const event = {
    title: "Seed Swap",
    date: soon(5),
    time: "13:00",
    location: "Depot Square",
  };
  assert.equal(
    (
      await call("/public/calendar/events", {
        method: "POST",
        body: { event, confirmed: true },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await call("/public/calendar/events", {
        method: "POST",
        token: "not-a-real-token",
        body: { event, confirmed: true },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await call("/public/calendar/events", {
        method: "POST",
        token: ana,
        body: { event, confirmed: true },
        headers: { Origin: "https://evil.example" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await call("/public/calendar/events", {
        method: "POST",
        token: ana,
        body: { event },
      })
    ).status,
    400,
  );
  const created = await call("/public/calendar/events", {
    method: "POST",
    token: ana,
    body: { event, confirmed: true },
  });
  assert.equal(created.status, 201);
  const id = created.json.events[0].id;
  assert.equal(created.json.events[0].owner, undefined); // tokens never leave the server
  assert.equal(created.json.events[0].source, "Ana");
  assert.equal(
    (
      await call("/public/calendar/events", {
        method: "POST",
        token: ana,
        body: { event, confirmed: true },
      })
    ).status,
    409,
  );

  // Only the owner (or an administrator) edits a listing.
  const change = { id, confirmed: true, event: { ...event, time: "14:00" } };
  assert.equal(
    (
      await call("/public/calendar/event", {
        method: "PUT",
        token: sam,
        body: change,
      })
    ).status,
    403,
  );
  const edited = await call("/public/calendar/event", {
    method: "PUT",
    token: ana,
    body: change,
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.json.time, "14:00");
  assert.equal(edited.json.changes[0].fields[0].label, "Start time");
  const mine = await call("/public/calendar/mine", { token: ana });
  assert.deepEqual(
    mine.json.events.map((e) => e.id),
    [id],
  );
  assert.equal(mine.json.admin, false);

  // Shared plans are public and fixed once made.
  const plan = await call("/public/calendar/plan", {
    method: "POST",
    body: { ids: ["e1", id] },
  });
  assert.equal(plan.status, 201);
  const shared = await call("/public/calendar/plan?id=" + plan.json.id);
  assert.equal(shared.json.title, "Our Riverton plan");
  assert.equal(shared.json.events.length, 2);

  // Email alerts need a verified address, which invite-link accounts lack.
  const prefs = await call("/public/calendar/preferences", {
    method: "POST",
    token: ana,
    body: { email: true },
  });
  assert.equal(prefs.status, 400);
  const quiet = await call("/public/calendar/preferences", {
    method: "POST",
    token: ana,
    body: { digest: true, sources: ["library"] },
  });
  assert.equal(quiet.status, 200);
  const stop = await call(
    "/public/calendar/unsubscribe?token=" + quiet.json.unsubscribe,
  );
  assert.match(
    stop.headers.get("content-security-policy"),
    /script-src 'nonce-/,
  );
  assert.equal(
    (
      await call(
        "/public/calendar/unsubscribe?token=" + quiet.json.unsubscribe,
        { method: "POST" },
      )
    ).status,
    200,
  );
  assert.equal(
    (await call("/public/calendar/mine", { token: ana })).json.preferences
      .digest,
    false,
  );
});
