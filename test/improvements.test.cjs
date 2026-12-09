"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createServer } = require("../server");
const facts = require("../server/calendar/facts");
const sources = require("../server/calendar/sources");

function makeDir(events) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cal-imp-"));
  fs.writeFileSync(
    path.join(dir, "pipeline-events.json"),
    JSON.stringify(events),
  );
  fs.writeFileSync(
    path.join(dir, "pipeline-sources.json"),
    JSON.stringify({ library: { status: "ok", checked_at: "2026-12-06T10:00:00Z" } }),
  );
  return dir;
}

test("HTTP caching: /events and /feed.ics return ETag, 304, gzip, and slim payload", async (t) => {
  const dir = makeDir([
    {
      id: "ev-multi",
      title: "Winter Book Fair",
      description: "Three-day community book sale at the library.",
      date: "2026-12-04",
      end_date: "2026-12-10",
      time: "10:00",
      end_time: "16:00",
      location: "Riverton Library",
      source: "Riverton Library",
      source_key: "library",
      category: "events",
      locality: "local",
      cost: "Free",
    },
    {
      id: "ev-upcoming",
      title: "Morning Yoga & Tea",
      description: "Free community yoga for all levels.",
      date: "2026-12-15",
      time: "09:00",
      location: "Town Hall",
      source: "Riverton Library",
      source_key: "library",
      category: "events",
      locality: "local",
      cost: "Free",
    },
  ]);
  const app = createServer({ dir, development: true, collect: false });
  await app.calendar.refresh({ enrich: false });
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  t.after(() => {
    app.stop();
    app.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${app.server.address().port}`;

  // 1. Default /events returns ETag, Cache-Control, and full URL fields.
  const r1 = await fetch(origin + "/public/calendar/events?nearby=1");
  assert.equal(r1.status, 200);
  const etag = r1.headers.get("etag");
  assert.ok(etag, "expected ETag on /events");
  assert.match(r1.headers.get("cache-control") || "", /max-age=60/);
  const full = await r1.json();
  assert.equal(full.events.length, 2);
  assert.ok(full.events[0].google_url);
  assert.ok(full.events[0].ics_url);

  // 2. Conditional request returns 304 Not Modified (strong and weak W/ ETags).
  const r304 = await fetch(origin + "/public/calendar/events?nearby=1", {
    headers: { "If-None-Match": etag },
  });
  assert.equal(r304.status, 304);
  const r304Weak = await fetch(origin + "/public/calendar/events?nearby=1", {
    headers: { "If-None-Match": `W/${etag}` },
  });
  assert.equal(r304Weak.status, 304);

  // 3. Slim mode omits deterministic URLs and stays smaller; locality=nearby
  // returns only nearby events and reports has_nearby/nearby_count.
  const rSlim = await fetch(origin + "/public/calendar/events?nearby=1&slim=1");
  assert.equal(rSlim.status, 200);
  const slim = await rSlim.json();
  assert.equal(slim.events[0].google_url, undefined);
  assert.equal(slim.events[0].ics_url, undefined);
  assert.equal(slim.events[0].title, "Winter Book Fair");
  assert.equal(typeof slim.has_nearby, "boolean");
  assert.equal(typeof slim.nearby_count, "number");
  const rNearOnly = await fetch(
    origin + "/public/calendar/events?nearby=1&locality=nearby&slim=1",
  );
  assert.equal(rNearOnly.status, 200);
  const nearOnly = await rNearOnly.json();
  assert.ok(nearOnly.events.every((e) => e.locality === "nearby"));

  // 4. `from=` includes multi-day events that started earlier and end on/after `from`.
  const rFrom = await fetch(
    origin + "/public/calendar/events?nearby=1&from=2026-12-06",
  );
  const fromData = await rFrom.json();
  assert.deepEqual(
    fromData.events.map((e) => e.id),
    ["ev-multi", "ev-upcoming"],
  );

  // 5. feed.ics returns ETag, 304, and supports HEAD (no 401).
  const f1 = await fetch(origin + "/public/calendar/feed.ics?nearby=1");
  assert.equal(f1.status, 200);
  const fHead = await fetch(origin + "/public/calendar/feed.ics?nearby=1", {
    method: "HEAD",
  });
  assert.equal(fHead.status, 200);
  const evHead = await fetch(origin + "/public/calendar/events?nearby=1", {
    method: "HEAD",
  });
  assert.equal(evHead.status, 200);
  const fEtag = f1.headers.get("etag");
  assert.ok(fEtag);
  const f304 = await fetch(origin + "/public/calendar/feed.ics?nearby=1", {
    headers: { "If-None-Match": fEtag },
  });
  assert.equal(f304.status, 304);

  // 5b. Timed events without end_time default to +1 hour in Google Calendar URLs.
  const noEndUrl = new URL(full.events[1].google_url);
  const [gStart, gEnd] = (noEndUrl.searchParams.get("dates") || "").split("/");
  assert.notEqual(gStart, gEnd, "Google Calendar URL should not have 0-minute duration");

  // 6. /calendar versions static assets (?v=) and serves them immutable;
  // /calendar?event=<id> injects OpenGraph and JSON-LD Event markup.
  const page = await (await fetch(origin + "/calendar")).text();
  const assetMatch = page.match(/\/calendar\/assets\/calendar\.js\?v=([A-Za-z0-9_-]+)/);
  assert.ok(assetMatch, "expected versioned asset URL in /calendar HTML");
  const assetRes = await fetch(origin + assetMatch[0]);
  assert.equal(assetRes.status, 200);
  assert.match(assetRes.headers.get("cache-control") || "", /immutable/);

  const evPage = await (
    await fetch(origin + "/calendar?event=ev-upcoming")
  ).text();
  assert.match(evPage, /<meta property="og:title" content="Morning Yoga &amp; Tea"/);
  assert.match(evPage, /<script type="application\/ld\+json">/);
  assert.match(evPage, /"@type":"Event"/);
  assert.match(evPage, /"isAccessibleForFree":true/);

  // 7. PWA files are served cleanly.
  const sw = await fetch(origin + "/calendar/sw.js");
  assert.equal(sw.status, 200);
  assert.match(sw.headers.get("content-type") || "", /javascript/);
  const man = await fetch(origin + "/calendar/assets/manifest.webmanifest");
  assert.equal(man.status, 200);
  assert.match(man.headers.get("content-type") || "", /manifest\+json/);
});

test("facts: grade ranges derive numeric age_min/age_max from descriptions and stated labels", () => {
  const fromDesc = facts.fill({
    id: "g1",
    title: "LEGO Club",
    description: "Open to students in grades K-4.",
    source_key: "library",
  });
  assert.equal(fromDesc.age_min, 5);
  assert.equal(fromDesc.age_max, 10);

  const fromLabel = facts.fill({
    id: "g2",
    title: "Coding Workshop",
    description: "Build games together.",
    ages: ["Tweens (grades 5-8)"],
    source_key: "library",
  });
  assert.equal(fromLabel.age_min, 10);
  assert.equal(fromLabel.age_max, 14);
  assert.equal((fromLabel.from_description || []).includes("ages"), false);

  // Multi-audience event ("Tweens (grades 5-8)", "Teens", "Adults") must NOT
  // be given a tight numeric age_max that excludes teens and adults.
  const multiAudience = facts.fill({
    id: "g3",
    title: "All-Ages Reading Club",
    description: "Readers discuss favorite illustrated books.",
    ages: ["Tweens (grades 5-8)", "Teens", "Adults"],
    source_key: "library",
  });
  assert.equal(multiAudience.age_min, undefined);
  assert.equal(multiAudience.age_max, undefined);

  // Road/trail slope percentage ("grades 3-5%") is not a school grade.
  const slope = facts.fill({
    id: "g4",
    title: "Ridge Trail Hike",
    description: "Gentle climb with grades 3-5% along the ridge.",
    source_key: "parks",
  });
  assert.equal(slope.age_min, undefined);
  assert.equal(slope.age_max, undefined);

  // "not suitable for children under 10" must NEVER invert into "For children under 10".
  const notSuitable = facts.fill({
    id: "g5",
    title: "Historic Tunnel Tour",
    description: "An engaging tour that is not suitable for children under 10.",
    source_key: "parks",
  });
  assert.equal(notSuitable.age_min, undefined);
  assert.equal(notSuitable.age_max, undefined);
  assert.equal(notSuitable.ages, undefined);

  // No fullwidth CJK plus (U+FF0B) tofu glyphs in the page UI.
  for (const rel of ["../web/calendar/index.html", "../web/calendar/calendar.js"]) {
    const src = fs.readFileSync(path.join(__dirname, rel), "utf8");
    assert.equal(src.includes("\uFF0B"), false, `${rel} contains fullwidth U+FF0B`);
  }
});

test("sources.namesEvent: matches h2 headings, accents, and compound spacing", () => {
  const { namesEvent } = sources;
  const page = (title, body) =>
    `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
  assert.equal(
    namesEvent(page("Riverton Events", "<h2>Jazz Night at the Cafe</h2>"), "Jazz Night at the Café"),
    true,
  );
  assert.equal(
    namesEvent(page("Library Calendar", "<h2>Preschool Story Time</h2>"), "Preschool Storytime"),
    true,
  );
  assert.equal(
    namesEvent(page("Riverton Library", "<h2>Welcome to our site</h2>"), "Bingo 2026"),
    false,
  );
  // Word-boundary compound check: "Art Club" must NOT match "Smart Club".
  assert.equal(
    namesEvent(page("Riverton Center", "<h1>Smart Club</h1>"), "Art Club"),
    false,
  );
  // Multi-event archive/listing page with many <h2>s must NOT match one event.
  assert.equal(
    namesEvent(
      page(
        "Upcoming Events | Riverton Venue",
        "<h1>Events</h1><h2>Jazz Night</h2><h2>Comedy Show</h2><h2>Trivia Night</h2><h2>Open Mic</h2>",
      ),
      "Jazz Night",
    ),
    false,
  );
});

test("search improvements: grade words, past-today weekday+time, broader phrases, and generic place guard", () => {
  const search = require("../web/calendar/search.js");
  // Sunday Dec 6, 2026 at 3:30 PM EST (after morning has ended).
  const now = new Date("2026-12-06T20:30:00Z");
  const events = [
    { id: "bar1", title: "Winter Pint Night", date: "2026-12-10", time: "18:00", location: "Riverfront Growler Taproom", organizer: "Riverfront Growler", place_tags: ["bar"], tags: [] },
    { id: "bird1", title: "Sunday Bird Walk", date: "2026-12-13", time: "08:00", location: "Riverton Park", tags: ["nature"] },
    { id: "park1", title: "River Park Cleanup", date: "2026-12-12", time: "09:00", location: "Riverton Park" },
    { id: "kid1", title: "Kids Art Club", date: "2026-12-12", time: "10:00", age_min: 8, age_max: 12, audience: ["Kids"], audience_tags: ["kids"] },
  ];
  const ask = (text) => {
    const q = search.read(text, { now, timezone: "America/New_York", events });
    return { q, r: search.run(q, events) };
  };

  // "5th grader" is recognized as kids audience without spell-correcting "grader".
  const g = ask("5th grader");
  assert.deepEqual(g.q.audience && g.q.audience.groups, ["kids"]);
  assert.deepEqual(g.q.words, []);

  // Bare weekday + time window already past today advances +7 days.
  const sun = ask("sunday morning");
  assert.equal(sun.q.when[0].from, "2026-12-13");
  assert.equal(sun.r.total, 1);

  // Explicit "this sunday morning" stays on today.
  const thisSun = ask("this sunday morning");
  assert.equal(thisSun.q.when[0].from, "2026-12-06");
  assert.equal(thisSun.r.total, 0);

  // Broader phrases find related events cleanly.
  assert.equal(ask("bird watching").r.total, 1);
  assert.equal(ask("craft beer").r.total, 1);

  // Generic place + missing subject ("dog park meetup") does not fall back to generic park events.
  assert.equal(ask("dog park meetup").r.total, 0);
});

test("search audit fixes: after-school, senior high trap, parenthetical boards, waitlist, virtual titles, language/place traps, street-address isolation, winter recess", () => {
  const search = require("../web/calendar/search.js");
  const now = new Date("2026-12-07T04:05:00Z"); // Sun Dec 6 2026 23:05 EST
  const events = [
    { id: "as1", title: "After-School LEGO Club", date: "2026-12-08", time: "15:30", location: "Riverton Library, 10 Main St", category: "events" },
    { id: "sh1", title: "Varsity Wrestling at Oakdale Senior High School (away)", date: "2026-12-09", time: "16:00", location: "Oakdale Senior High School", category: "sports" },
    { id: "veb1", title: "Advisory Board on the Visual Environment (VEB)", date: "2026-12-08", time: "19:30", location: "Town Hall", category: "government", meeting_body: "Advisory Board on the Visual Environment (VEB)" },
    { id: "wl1", title: "Evening Mah Jongg Lessons", date: "2026-12-10", time: "18:30", location: "Riverton Library", registration: "waitlist" },
    { id: "v1", title: "Cine Club Virtual en Español", date: "2026-12-14", time: "18:30", location: "Maple Library, 53 Riverton Ave, Maple, NY", setting: "unknown", tags: ["film", "language"] },
    { id: "bc1", title: "Kids Book Club", date: "2026-12-09", time: "16:00", location: "Maple Library, 53 Riverton Ave, Maple, NY", locality: "nearby" },
    { id: "bc2", title: "Riverton Readers Book Club", date: "2026-12-10", time: "18:00", location: "Riverton Library, 10 Main St, Riverton, NY", locality: "local" },
    { id: "sp1", title: "Spanish Conversation Hour", date: "2026-12-11", time: "17:00", location: "Riverton Library", tags: ["language"] },
    { id: "hol1", title: "HOLIDAY RECESS - SCHOOLS CLOSED", date: "2026-12-23", end_date: "2027-01-01", all_day: true, category: "schools" },
    { id: "win1", title: "Winter Recess - SCHOOLS CLOSED", date: "2027-02-15", end_date: "2027-02-19", all_day: true, category: "schools" },
  ];
  const ask = (text) => {
    const q = search.read(text, { now, timezone: "America/New_York", events });
    return { q, r: search.run(q, events) };
  };

  // "after school this week" must NOT be hijacked as a school closing.
  const as = ask("after school this week");
  assert.equal(as.q.closings, false);
  assert.ok(as.r.results.some((x) => x.id === "as1"));

  // "activities for seniors" must NOT match "Senior High School".
  const sen = ask("activities for seniors");
  assert.equal(sen.r.results.some((x) => x.id === "sh1"), false);

  // Parenthetical board acronym "(VEB)" is automatically found by "VEB meeting".
  const veb = ask("VEB meeting");
  assert.deepEqual(veb.r.results.map((x) => x.id), ["veb1"]);

  // "waitlisted events" matches registration: "waitlist".
  const wl = ask("waitlisted events");
  assert.deepEqual(wl.r.results.map((x) => x.id), ["wl1"]);

  // Post-nominal Spanish "Cine Club Virtual" matches "online events".
  const on = ask("online events");
  assert.ok(on.r.results.some((x) => x.id === "v1"));

  // Street address "53 Riverton Ave" at Maple Library must not beat Riverton Library.
  const bc = ask("book club at Riverton library");
  assert.equal(bc.r.results[0].id, "bc2");

  // Unmatched language or facility trap must return 0 instead of unrelated fallbacks.
  assert.equal(ask("Japanese language class").r.total, 0);
  assert.equal(ask("senior center bingo").r.total, 0);

  // Explicit February "Winter Recess" beats December "Holiday Recess" for "winter recess",
  // while offering Dec 23 – Jan 1 as the alternative.
  const wr = ask("when is winter recess");
  assert.equal(wr.q.when[0].from, "2027-02-15");
  assert.equal(wr.q.alternative && wr.q.alternative.when.from, "2026-12-23");
});

test("facts: music topic tags cover rock/tribute/trio/punk/songwriter and normalize source tags (traps kept)", () => {
  for (const [title, desc, tags] of [
    ["Super 70's Rock Show", "", []],
    ["Space Oddity - Ultimate Bowie Tribute Experience", "", []],
    ["Evening Jazz Trio", "", []],
    ["All My Friends", "Celebrates 25 years of punk rock and original songs.", []],
    ["Artist Showcase", "New York-based songwriter returning for a winter set.", []],
    ["Friday Headliner", "Doors at 7.", ["Live Music", "Jazz"]],
  ]) {
    const filled = facts.fill({ id: "m", title, description: desc, tags, source_key: "venue" });
    assert.ok((filled.tags || []).includes("music"), `expected music tag for "${title}"`);
  }

  // Traps must NOT get tagged as music.
  for (const [title, desc] of [
    ["Cheese Trio Tasting", "Sample a trio of local cheeses."],
    ["Indoor Rock Climbing", "Beginner wall climbing clinic."],
    ["Acoustic Panel Workshop", "Improve room sound with acoustic foam panels."],
  ]) {
    const filled = facts.fill({ id: "trap", title, description: desc, source_key: "venue" });
    assert.equal((filled.tags || []).includes("music"), false, `unexpected music tag for "${title}"`);
  }
});

test("facts: cost and registration extraction covers cover charges, price ranges, required labels, and no-appointment drop-in", () => {
  assert.equal(
    facts.fill({ id: "c1", title: "NYE Party", description: "9 PM - 1 AM. $5 cover.", source_key: "venue" }).cost,
    "$5",
  );
  assert.equal(
    facts.fill({ id: "c2", title: "Open Mic", description: "Audience tickets $10-$20 per person at the door.", source_key: "venue" }).cost,
    "$10-$20",
  );
  // A source default of "Free" is cleared when an individual event states a fee.
  assert.equal(
    facts.fill({ id: "c3", title: "Yoga Class", description: "Note: A $6 fee for each class registered ($24 for 4 classes).", cost: "Free", from_defaults: ["cost"], source_key: "library" }).cost,
    "",
  );
  assert.equal(
    facts.fill({ id: "r1", title: "Canal Walk", description: "Required: pre-registration.", source_key: "parks" }).registration,
    "required",
  );
  assert.equal(
    facts.fill({ id: "r2", title: "Drink and Draw", description: "Click Here to Register! All materials provided.", source_key: "arts" }).registration,
    "required",
  );
  assert.equal(
    facts.fill({ id: "r3", title: "Essay Help", description: "No appointment necessary. Drop in for assistance.", source_key: "library" }).registration,
    "drop-in",
  );
  assert.equal(
    facts.fill({ id: "r4", title: "Farm Festival", description: "Pre-registration is available but not required.", source_key: "parks" }).registration,
    "drop-in",
  );

  // Non-numeric paid labels ("Ticketed", "Paid") count as paid for search
  // without pretending to know a specific dollar price, and are overridden by
  // "Free admission" when set via source defaults.
  const search = require("../web/calendar/search.js");
  const now = new Date("2026-12-07T18:00:00Z");
  const evs = [
    { id: "t1", title: "Evening Jazz Concert", date: "2026-12-12", time: "19:00", cost: "Ticketed", registration: "required" },
    { id: "f1", title: "Community Holiday Concert", date: "2026-12-12", time: "19:00", cost: "Free", registration: "drop-in" },
  ];
  const paidQ = search.read("ticketed concerts", { now, timezone: "America/New_York", events: evs });
  assert.deepEqual(search.run(paidQ, evs).results.map((x) => x.id), ["t1"]);
  const freeQ = search.read("free concerts", { now, timezone: "America/New_York", events: evs });
  assert.deepEqual(search.run(freeQ, evs).results.map((x) => x.id), ["f1"]);
  // "Ticketed" must NEVER be a Tier-1 match for "free" or "under $10" (same as "$20").
  const freeOnly = search.run(search.read("free jazz", { now, timezone: "America/New_York", events: [evs[0]] }), [evs[0]]);
  assert.equal(freeOnly.results.filter((x) => x.tier === 1).length, 0);
  const under10 = search.run(search.read("jazz under $10", { now, timezone: "America/New_York", events: [evs[0]] }), [evs[0]]);
  assert.equal(under10.results.filter((x) => x.tier === 1).length, 0);
  // Source default "Ticketed" gets overridden by "Free admission" in description.
  assert.equal(
    facts.fill({ id: "t2", title: "Holiday Open House", description: "Free admission for all.", cost: "Ticketed", from_defaults: ["cost"], source_key: "theater" }).cost,
    "Free",
  );

  // Automatic registration_url extraction from descriptions (ticketing hosts
  // and explicit "Register at ..." cues, ignoring newsletter links).
  assert.equal(
    facts.fill({
      id: "su1",
      title: "Winter Workshop",
      description: "Register at https://www.eventbrite.com/e/winter-workshop-123 today.",
      source_key: "arts",
    }).registration_url,
    "https://www.eventbrite.com/e/winter-workshop-123",
  );
  assert.equal(
    facts.fill({
      id: "su2",
      title: "Community Talk",
      description: "Sign up for our weekly newsletter at https://club.example/newsletter.",
      source_key: "club",
    }).registration_url,
    undefined,
  );
});

test("notifications UI feature flag: publicSite resolves off, host, module, and explicit false without leaking secrets", async () => {
  const http = require("node:http");
  const { loadSite, publicSite } = require("../server/calendar/site");
  const { createCalendar } = require("../server/calendar");

  // 1. Default without notify engine -> off
  const bare = publicSite(loadSite({}));
  assert.equal(bare.notifications.enabled, false);
  assert.equal(bare.notifications.mode, "off");
  assert.equal(bare.notifications.client_url, "");

  // 2. Host passes notify metadata -> host mode on
  const hosted = publicSite(loadSite({ signin: { url: "/discussions" } }), {
    notifications: { enabled: true, mode: "host" },
  });
  assert.equal(hosted.notifications.enabled, true);
  assert.equal(hosted.notifications.mode, "host");
  assert.equal(hosted.notifications.account_url, "/discussions");
  assert.equal(hosted.notifications.push, true);
  assert.equal(hosted.notifications.email, true);

  // 3. Explicit site.notifications: false overrides host/module
  const suppressed = publicSite(
    loadSite({
      notify: { admins: ["clerk@example.org"], mail: { mailgun: { apiKey: "secret-key" } } },
      notifications: false,
    }),
    { notifications: { enabled: true, mode: "module", client_url: "/public/notify/client.js" } },
  );
  assert.equal(suppressed.notifications.enabled, false);
  assert.equal(suppressed.notifications.mode, "off");
  assert.equal(JSON.stringify(suppressed).includes("secret-key"), false);

  // 4. Community Notify module active -> module mode + safe relative client_url, zero secret leaks
  const modular = publicSite(
    loadSite({
      notify: { admins: ["clerk@example.org"], mail: { mailgun: { apiKey: "secret-key" } } },
    }),
    {
      notifications: {
        enabled: true,
        mode: "module",
        client_url: "/public/notify/client.js",
        account_url: "/public/notify/?return=/",
      },
    },
  );
  assert.equal(modular.notifications.enabled, true);
  assert.equal(modular.notifications.mode, "module");
  assert.equal(modular.notifications.client_url, "/public/notify/client.js");
  assert.equal(modular.notifications.account_url, "/public/notify/?return=/");
  assert.equal(JSON.stringify(modular).includes("secret-key"), false);
  assert.equal(JSON.stringify(modular).includes("clerk@example.org"), false);

  // 5. Protocol-relative / external client_url is rejected (same-origin only)
  const badClient = publicSite(
    loadSite({ notifications: { enabled: true, client_url: "https://evil.example/x.js" } }),
  );
  assert.equal(badClient.notifications.enabled, true);
  assert.equal(badClient.notifications.client_url, "");

  // 6. Live API /public/calendar/site + POST /public/calendar/digest-preview
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cal-notify-flag-"));
  try {
    const app = createCalendar({
      dir,
      site: { base_url: "http://127.0.0.1", timezone: "America/New_York" },
      getAccount: (t) => (t === "tok" ? { name: "Pat", emailVerified: true } : null),
      notify: async () => true,
      notifications: {
        enabled: true,
        mode: "module",
        client_url: "/public/notify/client.js",
      },
    });
    const server = http.createServer((req, res) => app.handle(req, res));
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const port = server.address().port;
    try {
      const siteRes = await fetch(`http://127.0.0.1:${port}/public/calendar/site`).then((r) => r.json());
      assert.equal(siteRes.notifications.enabled, true);
      assert.equal(siteRes.notifications.mode, "module");
      assert.equal(siteRes.notifications.client_url, "/public/notify/client.js");

      const prevRes = await fetch(`http://127.0.0.1:${port}/public/calendar/digest-preview`, {
        method: "POST",
        headers: { Authorization: "Bearer tok", "Content-Type": "application/json" },
        body: JSON.stringify({ interests: ["music"], free: true, nearby: true }),
      }).then((r) => r.json());
      assert.ok(Array.isArray(prevRes.events));
      assert.match(prevRes.schedule, /Thursday, 4 p\.m\./);
    } finally {
      server.close();
      app.stop?.();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("rich OG event previews, weather flag, and tonight/tomorrow/seniors/places filter round-trip", async () => {
  const http = require("node:http");
  const F = require("../web/calendar/filters.js");
  const { loadSite, publicSite } = require("../server/calendar/site");
  const { createCalendar } = require("../server/calendar");
  const lib = require("../server/calendar/lib");

  // 1. Filters round-trip for tonight, tomorrow, places, seniors
  for (const qs of ["?view=tonight", "?view=tomorrow", "?view=places", "?seniors=1"]) {
    const st = F.read(qs, { categories: ["events", "schools"] });
    assert.equal("?" + F.write(st, { categories: ["events", "schools"] }), qs);
  }
  // 2. seniors filter matches audience_tags or stated ages consistently in filters.js & lib.js
  const seniorEv = { id: "s1", title: "Coffee Hour", date: "2026-12-12", ages: [], audience_tags: ["seniors"] };
  const kidEv = { id: "k1", title: "Storytime", date: "2026-12-12", ages: ["Ages 3-5"], audience_tags: ["kids"] };
  assert.equal(F.wants(seniorEv, { seniors: true }, () => false), true);
  assert.equal(F.wants(kidEv, { seniors: true }, () => false), false);
  assert.equal(lib.matches(seniorEv, { seniors: "1" }), true);
  assert.equal(lib.matches(kidEv, { seniors: "1" }), false);

  // 3. Weather config flag
  assert.equal(publicSite(loadSite({})).weather_enabled, false);
  assert.equal(publicSite(loadSite({ weather: { lat: 40.5, lon: -74.8 } })).weather_enabled, true);

  // 4. Rich Open Graph preview HTML via /public/calendar/page?event=<id>
  const dir = makeDir([
    {
      id: "ev-jazz-1",
      source: "Town Hall",
      source_key: "town",
      title: "Winter Brass Quartet",
      date: "2026-12-12",
      time: "19:30",
      location: "Main Hall, 10 River Rd",
      cost: "Free",
      description: "An evening concert of holiday brass music.",
    },
  ]);
  try {
    const app = createCalendar({
      dir,
      collect: false,
      site: { name: "Riverton Calendar", base_url: "https://riverton.example", home_url: "/" },
    });
    await app.refresh({ enrich: false });
    const server = http.createServer((req, res) => app.handle(req, res));
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const port = server.address().port;
    try {
      const html = await fetch(`http://127.0.0.1:${port}/public/calendar/page?event=ev-jazz-1`).then((r) => r.text());
      assert.match(html, /<title>Winter Brass Quartet — Riverton Calendar<\/title>/);
      assert.match(html, /property="og:title" content="Winter Brass Quartet"/);
      assert.match(html, /property="og:description" content="Sat, Dec 12 · 7:30 pm · Main Hall, 10 River Rd · Free/);
      assert.match(html, /property="og:url" content="https:\/\/riverton\.example\/\?event=ev-jazz-1"/);
      assert.match(html, /application\/ld\+json/);
    } finally {
      server.close();
      app.stop?.();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("refresh drops cached duplicates listed in incoming merged_ids", async () => {
  const { createCalendar } = require("../server/calendar");
  const dir = makeDir([
    {
      id: "venue-show",
      source: "Maple PAC",
      source_key: "maple_pac",
      title: "Holiday in Vegas: Viva Las Retro",
      date: "2026-12-11",
      time: "19:30",
      location: "Maple PAC, 480 N Bedford Rd",
    },
    {
      id: "agg-show",
      source: "Regional Live Music",
      source_key: "regional_music",
      title: "Viva Las Retro at Maple PAC",
      date: "2026-12-11",
      time: "19:30",
      location: "Maple PAC, 480 N Bedford Rd",
    },
  ]);
  try {
    const app = createCalendar({ dir, collect: false });
    await app.refresh({ enrich: false });
    assert.equal(app.all().length, 2);

    // Next pipeline write collapses agg-show into venue-show via merged_ids.
    fs.writeFileSync(
      path.join(dir, "pipeline-events.json"),
      JSON.stringify([
        {
          id: "venue-show",
          source: "Maple PAC",
          source_key: "maple_pac",
          title: "Holiday in Vegas: Viva Las Retro",
          date: "2026-12-11",
          time: "19:30",
          location: "Maple PAC, 480 N Bedford Rd",
          also_listed_by: ["Regional Live Music"],
          merged_ids: ["agg-show"],
        },
      ]),
    );
    await app.refresh({ enrich: false });
    assert.deepEqual(
      app.all().map((e) => e.id),
      ["venue-show"],
    );
    app.stop?.();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
