"use strict";
// Descriptions: cleaning, the summary of a page without event data, which
// event pages are read and when, how fast one site is asked, and how a page
// read is merged with the listing. Invented sites only; no network: a fake
// site on 127.0.0.1 answers every request and records when it came.
//   NODE_OPTIONS=--max-old-space-size=384 node --test test/descriptions.test.cjs
const test = require("node:test");
const { before, after } = test;
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const https = require("node:https");
const dns = require("node:dns");

// ------------------------------------------------------------ the clock
// A clock the tests can move (`clock.now`), or the real one (null).
const RealDate = Date;
// `skew` moves the wall clock only (Date), not the monotonic clock the
// server is given (`monotonic`): a clock that jumps or runs fast.
const clock = { now: null, skew: 0 };
const wall = () => (clock.now === null ? RealDate.now() : clock.now + clock.skew);
class TestDate extends RealDate {
  constructor(...a) {
    if (a.length) super(...a);
    else super(wall());
  }
  static now() {
    return wall();
  }
}
const monotonic = () => clock.now;
global.Date = TestDate;
// Sleeping moves the test clock: two sleeps that start together end
// together. A sleep past a restart never ends (see `life` below).
const fakeSleep = async (ms) => {
  const wake = clock.now + Math.max(0, ms);
  if (wake >= life.killAt || life.dead) {
    kill();
    return new Promise(() => {});
  }
  await Promise.resolve();
  clock.now = Math.max(clock.now, wake);
};

// ------------------------------------------------------------ the fake site
// Every request the calendar sends, with the (test) time it started and
// ended. `site.respond(url)` answers; `site.latency(url)` is how long the
// answer takes on the test clock.
const site = { log: [], respond: null, latency: () => 400 };
const server = http.createServer((req, res) => {
  const url = "https://" + req.headers["x-host"] + req.url;
  const r = (site.respond && site.respond(url)) || { status: 404, body: "Not here." };
  if (r.drop) return req.socket.destroy();
  res.writeHead(r.status, r.headers || { "content-type": "text/html" });
  res.end(r.body || "");
});
dns.promises.lookup = async () => [{ address: "203.0.113.10", family: 4 }];
// A restart "kills" the running server: a sleep past that moment never
// ends, and a request sent after it, or answered after it, never comes back.
const life = { killAt: Infinity, dead: false, onKill: null };
const kill = () => {
  clock.now = life.killAt;
  life.dead = true;
  life.onKill?.();
};
const hung = () => Object.assign(new (require("node:events").EventEmitter)(), { setTimeout() {}, destroy() {} });
https.get = (u, opts, cb) => {
  const url = typeof u === "string" ? new URL(u) : u;
  if (clock.now !== null && (life.dead || clock.now >= life.killAt)) {
    kill();
    return hung();
  }
  // t: the wall clock (as the server sees it); m: the real (monotonic) time.
  const entry = { t: Date.now(), m: clock.now, host: url.hostname, path: url.pathname + url.search, url: url.href };
  site.log.push(entry);
  if (clock.now !== null) {
    clock.now += site.latency(url.href);
    entry.end = clock.now;
    if (clock.now >= life.killAt) {
      kill();
      return hung();
    }
  }
  return http.get(
    { host: "127.0.0.1", port: server.address().port, path: url.pathname + url.search, headers: { ...opts.headers, "x-host": url.hostname } },
    (res) => {
      if (clock.now === null) res.on("end", () => (entry.end = Date.now()));
      cb(res);
    },
  );
};
before(() => new Promise((done) => server.listen(0, "127.0.0.1", done)));
after(() => server.close());

const lib = require("../server/calendar/lib");
const pages = require("../server/calendar/pages");
const { descriptionText, summaryOf, structured, scanPage } = require("../server/calendar/sources");
const { loadSite } = require("../server/calendar/site");
const { createCalendar } = require("../server/calendar");

const SITE = {
  name: "Riverton Community Calendar",
  base_url: "https://calendar.example.org",
  timezone: "America/Chicago",
};
const L = lib.create(loadSite(SITE));
const today = L.day();
const soon = (days) => L.addDays(today, days);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "calendar-pages-"));
const MINUTE = 60000,
  HOUR = 3600000,
  DAY = 86400000;

// ------------------------------------------------------------ cleaning
test("cleaning: tags, entities, script, shortcodes and the length limit", () => {
  assert.equal(descriptionText("<p>Hello <b>world</b>!</p>\n\n<ul><li>One</li><li>Two</li></ul>"), "Hello world! One Two");
  assert.equal(descriptionText("Fish &amp; chips &lt; $10&nbsp;today"), "Fish & chips < $10 today");
  assert.equal(descriptionText("&lt;p&gt;Open mic.&lt;/p&gt;"), "Open mic."); // HTML sent as text
  assert.equal(descriptionText("<style>p{}</style><script>go()</script><!-- note -->Plain"), "Plain");
  assert.equal(descriptionText("<span>Register</span><span>Map</span>"), "Register Map");
  assert.equal(descriptionText("Players x<y and y>z only. Press <Enter>."), "Players x<y and y>z only. Press <Enter>.");
  assert.equal(
    descriptionText("Join the meeting<https://meet.riverton.example/j/42> or call"),
    "Join the meeting <https://meet.riverton.example/j/42> or call",
  );
  assert.equal(descriptionText("Write to   <first.last@riverton.example>."), "Write to <first.last@riverton.example>.");
  assert.equal(
    descriptionText('[caption id="attachment_5" width="300"]<img src="a.jpg"> Photo by the staff[/caption]Jazz on the lawn.'),
    "Jazz on the lawn.",
  );
  assert.equal(descriptionText("[vc_row][vc_column]Bring a chair.[/vc_column][/vc_row]"), "Bring a chair.");
  assert.equal(descriptionText('[button url="https://x.example"]Sign up[/button] today'), "Sign up today");
  assert.equal(descriptionText("Read more [&hellip;]"), "Read more …");
  assert.equal(descriptionText("[Virtual] Book Chat [Canceled]"), "[Virtual] Book Chat [Canceled]"); // not shortcodes
  assert.equal(descriptionText("Caf&eacute; con le&ntilde;a &#8211; gratis"), "Café con leña – gratis");
  assert.equal(descriptionText("A&#0;B‮C\u0007D"), "ABCD");
  assert.equal(descriptionText(null), "");
  const long = descriptionText("word ".repeat(1000));
  assert.ok(long.length <= 2000 && long.endsWith("…"), String(long.length));
  assert.equal(descriptionText("x".repeat(5000)).length, 2000);
  // Half an emoji is never left at the cut.
  const emoji = descriptionText("😀".repeat(1500));
  assert.ok(!/[\ud800-\udbff]…$/.test(emoji));
});

test("cleaning: shortcode names are ASCII, as in the collector", () => {
  // collectors/tests/test_listing_descriptions.py checks the same strings.
  assert.equal(descriptionText("[café]Hi[/café]"), "[café]Hi[/café]");
  assert.equal(descriptionText("[café x=1]Hi"), "[café x=1]Hi");
  assert.equal(descriptionText("[button url=x]Sign up[/button]"), "Sign up");
  assert.equal(descriptionText("[K]a[/K]"), "[K]a[/K]");
  assert.equal(descriptionText("[playliſt]x[/playliſt]"), "[playliſt]x[/playliſt]");
});

// ------------------------------------------------------------ cost of hostile text (point 7)
const ms = (fn) => {
  const t = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - t) / 1e6;
};
test("hostile text: long runs of spaces and brackets cost little", () => {
  // These took seconds each before (a pattern that could match the same
  // spaces many ways).
  for (const s of [" ".repeat(200000) + "x", " ".repeat(200000) + "<", "\t\n ".repeat(70000), "<a@" + "b.".repeat(20000) + "x", ("<http:" + " ".repeat(500)).repeat(300)])
    assert.ok(ms(() => descriptionText(s)) < 500, JSON.stringify(s.slice(0, 20)));
});

test("hostile text: shortcode-like text costs little (reviewer's inputs)", () => {
  // Each took between 0.3 and 4 seconds before (a pattern that scanned to
  // the end of the text from every "[", or matched spaces many ways).
  const cases = {
    galleryOpen: "[gallery x".repeat(5000),
    captionOpen: "[caption]".repeat(4444),
    attrSpaces: "[a" + " ".repeat(40000),
    attrSpacesEq: "[a" + " ".repeat(20000) + "=" + " ".repeat(20000),
    builderWord: "[vc_" + "a".repeat(40000),
    builderOpen: "[vc_row ".repeat(5000),
    plainOpen: "[b]".repeat(13000) + "[/b]",
  };
  for (const [name, text] of Object.entries(cases)) assert.ok(ms(() => descriptionText(text)) < 150, name);
  // Still the same results on real shortcodes.
  assert.equal(descriptionText('[caption id="1"]Photo[/caption] A [gallery ids="2"]x[/GALLERY]talk.'), "A talk.");
  assert.equal(descriptionText("[caption]a [caption]b[/caption] c"), "c");
  assert.equal(descriptionText("[caption]no closing one"), "[caption]no closing one");
});

test("hostile pages: a 3 MB page costs well under a second to read", () => {
  const MB3 = 3 * 1024 * 1024;
  const fill = (unit) => unit.repeat(Math.floor(MB3 / unit.length));
  const shapes = {
    paragraphs: "<html><body><main>" + fill("<p>a</p>") + "</main></body></html>",
    nested: "<main>" + fill("<div class=x>"),
    formatting: "<main><p>" + fill("<b>"),
    spaces: `<meta property="og:description" content="${" ".repeat(MB3)}x"><main><p>${" ".repeat(1000)}</p></main>`,
    brokenTags: fill("<a "),
    comments: fill("<!--"),
    scripts: fill("<script>"),
    ldAtTheEnd:
      "<main>" + fill("<p>filler</p>").slice(0, MB3 - 400) +
      '<script type="application/ld+json">{"@type":"Event","name":"Lantern Walk","startDate":"2027-01-09T18:00:00-06:00","description":"Bring a lantern."}</script>',
  };
  for (const [name, html] of Object.entries(shapes)) {
    let parsed, summary;
    const took = ms(() => {
      parsed = structured(html, "https://library.example/e", "America/Chicago", { title: "Lantern Walk", date: "2027-01-09" }, { excerpt: false });
      if (!parsed) summary = summaryOf(html);
    });
    // Well under a second on a fast machine; a slow phone gets some room.
    assert.ok(took < 1500, `${name}: ${took.toFixed(0)} ms`);
    if (name === "ldAtTheEnd") assert.equal(parsed.description, "Bring a lantern."); // JSON-LD anywhere is found
    else assert.equal(typeof (summary ?? ""), "string");
  }
});

test("page scan: bounded, whole markup; event data and meta tags found anywhere", () => {
  const page = scanPage(
    `<!doctype html><head><title>T</title><meta name="description" content="Plain &amp; simple"><script type="application/ld+json">{"@type":"Event"}</script></head>` +
      `<body><main><p>One<b>two<i>three</b>four</i><div>x<y</div><svg><svg></svg><p>gone</p></svg><!-- c --><p>last</main></body>`,
  );
  assert.deepEqual(page.ld, ['{"@type":"Event"}']);
  assert.equal(page.meta.description, "Plain &amp; simple");
  assert.ok(!page.html.includes("gone") && !page.html.includes("<svg") && !page.html.includes("<!--"));
  assert.ok(page.html.includes("x&lt;y")); // a stray "<" is text
  // Every element opened is closed.
  const opened = (page.html.match(/<(?!\/)(?!meta|title)[a-z]+/g) || []).length,
    closed = (page.html.match(/<\/(?!title)[a-z]+>/g) || []).length;
  assert.equal(opened, closed);
  const deep = scanPage("<div>".repeat(50000));
  assert.ok((deep.html.match(/<div>/g) || []).length <= 40);
});

// ------------------------------------------------------------ summary
test("pages without event data: og:description, meta description, then the main text", () => {
  const og = '<html><head><meta property="og:description" content="Stories, songs and rhymes for little ones every week."><meta name="description" content="The site."></head><body><main><p>Other text that is long enough to count.</p></main></body></html>';
  assert.equal(summaryOf(og), "Stories, songs and rhymes for little ones every week.");
  const meta = '<html><head><meta name="description" content="A hands-on evening of pottery for adults; clay provided."></head></html>';
  assert.equal(summaryOf(meta), "A hands-on evening of pottery for adults; clay provided.");
  // Too short, or a site's boilerplate: the main content's first paragraphs.
  const body = `<html><head><meta name="description" content="Events"></head><body>
    <nav><p>Home · Events · About us and all the other pages</p></nav>
    <div class="cookie"><p>We use cookies to make this site work for you.</p></div>
    <div class="entry-content"><p>Short.</p><p>The Riverton Garden Club meets to plan the spring plant sale.</p>
    <p>Bring seedlings to share with your neighbours.</p><p>Read more about the club on our page here.</p></div>
    <footer><p>Copyright Riverton Garden Club, all rights reserved.</p></footer></body></html>`;
  assert.equal(
    summaryOf(body),
    "The Riverton Garden Club meets to plan the spring plant sale. Bring seedlings to share with your neighbours.",
  );
  assert.equal(summaryOf("<html><body><p>Hi</p></body></html>"), "");
  assert.equal(summaryOf(""), "");
});

// ------------------------------------------------------------ structured
const ld = (...events) =>
  `<html><script type="application/ld+json">${JSON.stringify(events.length > 1 ? { "@graph": events } : events[0])}</script><main>Event</main></html>`;

test("structured data: one event per page; clean description; attendance modes", () => {
  const page = ld({ "@type": "Event", name: "Riverton Quilt Circle", startDate: `${soon(5)}T13:00:00-06:00`, description: "<p>Stitch &amp; talk.</p>" });
  const found = structured(page, "https://x.example/e", "America/Chicago", { title: "Quilting", date: soon(5) });
  assert.equal(found.title, "Riverton Quilt Circle"); // the page's only event is this listing's
  assert.equal(found.description, "Stitch & talk.");
  // Facts only the description states are left to the serving step.
  const free = structured(
    ld({ "@type": "Event", name: "Talk", startDate: soon(2), description: "Free admission. No registration required. Ages 6-10." }),
    "https://x.example/e",
    "America/Chicago",
  );
  assert.equal(free.cost, "");
  assert.equal(free.registration, "unknown");
  assert.equal(free.age_min, undefined);
  // Mixed attendance in structured data is in person and online: hybrid.
  const hybrid = structured(
    ld({ "@type": "Event", name: "Talk", startDate: soon(2), eventAttendanceMode: "https://schema.org/MixedEventAttendanceMode" }),
    "https://x.example/e",
    "America/Chicago",
  );
  assert.equal(hybrid.setting, "hybrid");
});

test("structured data: a page with several events gives a listing only its own (point 8)", () => {
  const page = ld(
    { "@type": "Event", name: "Lego Club", startDate: "2026-12-05T15:00:00-06:00", description: "Build with bricks. Free!", location: { name: "Teen Room" }, offers: { price: "0" } },
    { "@type": "Event", name: "Storytime for Toddlers", startDate: "2026-12-05T10:00:00-06:00", description: "Songs and stories.", offers: { price: "5" } },
    { "@type": "Event", name: "Storytime for Toddlers", startDate: "2026-12-12T10:00:00-06:00", description: "Songs and stories (week 2)." },
  );
  const tz = "America/Chicago";
  // No event of that name: nothing, not the first event, not one on the same day.
  assert.equal(structured(page, "https://library.example/st", tz, { title: "Story Time", date: "2026-12-05" }), false);
  assert.equal(structured(page, "https://library.example/st", tz, { title: "Chess", date: "2026-12-05" }), false);
  // Its name and date.
  const own = structured(page, "https://library.example/st", tz, { title: "Storytime for Toddlers", date: "2026-12-12" });
  assert.equal(own.description, "Songs and stories (week 2).");
  assert.equal(own.date, "2026-12-12");
  // Its name on another date: that event (the merge keeps the listing's date and time).
  const other = structured(page, "https://library.example/st", tz, { title: "storytime  FOR toddlers", date: "2026-12-19" });
  assert.equal(other.title, "Storytime for Toddlers");
  // Without a wish (the "add from a link" form) the first one, as before.
  assert.equal(structured(page, "https://library.example/st", tz).title, "Lego Club");
});

test("structured data: an online event's link (online_url)", () => {
  const tz = "America/Chicago";
  const read = (location, more = {}) =>
    structured(ld({ "@type": "Event", name: "Book Chat", startDate: soon(3), location, ...more }), "https://library.example/e", tz);
  // Online only.
  const online = read({ "@type": "VirtualLocation", url: "https://meet.riverton.example/j/42" });
  assert.equal(online.online_url, "https://meet.riverton.example/j/42");
  // Hybrid (schema.org mixed attendance): the place stays the location,
  // and the link comes too.
  const hybrid = read(
    [
      { "@type": "Place", name: "Riverton Public Library", address: { streetAddress: "1 Main St", addressLocality: "Riverton" } },
      { "@type": "VirtualLocation", url: "https://meet.riverton.example/j/43" },
    ],
    { eventAttendanceMode: "https://schema.org/MixedEventAttendanceMode" },
  );
  assert.equal(hybrid.location, "Riverton Public Library, 1 Main St, Riverton");
  assert.equal(hybrid.online_url, "https://meet.riverton.example/j/43");
  assert.equal(hybrid.setting, "hybrid");
  // A list with the virtual one first, a full schema.org type name.
  const list = read([{ "@type": "https://schema.org/VirtualLocation", url: "https://stream.lakeside.example/live" }, "Lakeside Hall"]);
  assert.equal(list.online_url, "https://stream.lakeside.example/live");
  assert.equal(list.location, "Lakeside Hall");
  // Not https, not a link, or not a virtual location: nothing.
  assert.equal(read({ "@type": "VirtualLocation", url: "http://meet.riverton.example/j/1" }).online_url, undefined);
  assert.equal(read({ "@type": "VirtualLocation", url: "javascript:alert(1)" }).online_url, undefined);
  assert.equal(read({ "@type": "VirtualLocation", url: "https://user:pw@meet.riverton.example/" }).online_url, undefined);
  assert.equal(read({ "@type": "VirtualLocation", url: "https://" }).online_url, undefined);
  assert.equal(read({ "@type": "VirtualLocation", url: ["not a link"] }).online_url, undefined);
  assert.equal(read({ "@type": "Place", name: "Hall", url: "https://hall.riverton.example/" }).online_url, undefined);
  // Several events: the link of this listing's event only.
  const page = ld(
    { "@type": "Event", name: "Chess Club", startDate: `${soon(3)}T16:00:00-06:00`, location: { "@type": "VirtualLocation", url: "https://meet.riverton.example/chess" } },
    { "@type": "Event", name: "Book Chat", startDate: `${soon(3)}T18:00:00-06:00`, location: { "@type": "Place", name: "Room B" } },
  );
  const mine = structured(page, "https://library.example/e", tz, { title: "Book Chat", date: soon(3) });
  assert.equal(mine.online_url, undefined);
  assert.equal(mine.location, "Room B");
  assert.equal(structured(page, "https://library.example/e", tz, { title: "Chess Club", date: soon(3) }).online_url, "https://meet.riverton.example/chess");
  // The merge takes it like any value the page states, and an empty one never wipes it.
  assert.equal(pages.merge({ date: soon(3) }, { data: { date: soon(9), online_url: "https://meet.riverton.example/j/42" } }).values.online_url, "https://meet.riverton.example/j/42");
  assert.equal("online_url" in pages.merge({ date: soon(3), online_url: "https://meet.riverton.example/j/1" }, { data: { online_url: "" } }).values, false);
});

test("structured data: a status only when the page states one (H1)", () => {
  const tz = "America/Chicago";
  const read = (more) => structured(ld({ "@type": "Event", name: "Storytime", startDate: soon(3), ...more }), "https://library.example/e", tz);
  assert.equal("status" in read({}), false);
  assert.equal(read({ eventStatus: "https://schema.org/EventCancelled" }).status, "canceled");
  assert.equal(read({ eventStatus: "EventPostponed" }).status, "postponed");
  assert.equal(read({ eventStatus: "https://schema.org/EventScheduled" }).status, "scheduled");
  assert.equal("status" in read({ eventStatus: { odd: 1 } }), false);
});

// ------------------------------------------------------------ reading settings (point 6)
test("page reading settings: true, an object, limits", () => {
  assert.equal(pages.readingSettings(undefined), null);
  assert.equal(pages.readingSettings(false), null);
  assert.equal(pages.readingSettings("yes"), null);
  assert.deepEqual(pages.readingSettings(true), { pages: 5, pause: 10, per_day: 100, reread_days: 7 });
  assert.deepEqual(pages.readingSettings({ pages: 3 }), { pages: 3, pause: 10, per_day: 100, reread_days: 7 });
  // What got us refused (160 pages two seconds apart) cannot be set.
  assert.deepEqual(pages.readingSettings({ pages: 50, pause: 2, per_day: 5000, reread_days: 0 }), { pages: 10, pause: 10, per_day: 300, reread_days: 1 });
  assert.deepEqual(pages.readingSettings({ pages: "9", pause: 12.5 }), { pages: 5, pause: 12.5, per_day: 100, reread_days: 7 });
  assert.deepEqual(pages.LIMITS.pause, [10, 600]);
  assert.deepEqual(pages.LIMITS.pages, [1, 10]);
  // The gentlest of two sources on one host.
  assert.deepEqual(pages.gentlest({ pages: 5, pause: 10, per_day: 100, reread_days: 7 }, { pages: 8, pause: 30, per_day: 50, reread_days: 3 }), {
    pages: 5,
    pause: 30,
    per_day: 50,
    reread_days: 7,
  });
  assert.equal(pages.hostOf("https://WWW.Library.example./event/1"), "library.example");
  assert.equal(pages.hostOf("not a link"), "");
});

// ------------------------------------------------------------ pace (pure)
const S5 = { pages: 5, pause: 10, per_day: 100, reread_days: 7 };
test("pace: pause from the end of the last request, 15-minute and daily budgets, back-off", () => {
  const t0 = RealDate.parse("2026-12-01T15:00:00Z");
  // The pause counts from the end, failed or not.
  let p = pages.requestEnded(pages.requestStarted(null, t0), t0 + 25000, { trouble: null });
  assert.equal(pages.nextRequestAt(p, S5, t0 + 25000), t0 + 35000);
  // A request whose end was never saved (the server stopped during it): it
  // ended at the latest when fetchPage gives up.
  p = pages.requestStarted(null, t0);
  assert.equal(pages.nextRequestAt(p, S5, t0 + 1000), t0 + pages.REQUEST_LIMIT + 10000);
  // Five requests in 15 minutes: the sixth waits until the first is 15 minutes old.
  p = null;
  for (let i = 0; i < 5; i++) p = pages.requestEnded(pages.requestStarted(p, t0 + i * 11000), t0 + i * 11000 + 500);
  assert.equal(pages.nextRequestAt(p, S5, t0 + 60000), t0 + 15 * MINUTE);
  // The daily budget counts any 24 hours.
  p = null;
  for (let i = 0; i < 10; i++) p = pages.requestEnded(pages.requestStarted(p, t0 + i * HOUR), t0 + i * HOUR + 500);
  assert.equal(pages.nextRequestAt(p, { ...S5, per_day: 10 }, t0 + 10 * HOUR), t0 + DAY);
  // Trouble: 10 minutes, then twice as long each time, at most a day.
  p = null;
  const waits = [];
  for (let i = 0; i < 10; i++) {
    p = pages.requestEnded(pages.requestStarted(p, t0), t0, { trouble: "HTTP 503" });
    waits.push((p.retry_at - t0) / MINUTE);
  }
  assert.deepEqual(waits, [10, 20, 40, 80, 160, 320, 640, 1280, 1440, 1440]);
  // Any other answer ends it; a Retry-After longer than the back-off counts.
  assert.equal(pages.requestEnded(p, t0, { trouble: null }).retry_at, null);
  assert.equal(pages.requestEnded(null, t0, { trouble: "HTTP 503", retryAfter: 2 * HOUR }).retry_at, t0 + 2 * HOUR);
  assert.equal(pages.requestEnded(null, t0, { trouble: "HTTP 503", retryAfter: 90 * DAY }).retry_at, t0 + 7 * DAY);
});

test("pace: odd saved values are cleaned, never trusted (point 9)", () => {
  const t0 = RealDate.parse("2026-12-01T15:00:00Z");
  const p = pages.pace({ times: [t0 + 5 * DAY, "x", null, t0 - 2 * DAY, t0 - HOUR], last_end: "soon", failures: -3, retry_at: t0 + 400 * DAY }, t0);
  assert.deepEqual(p.times, [t0 - HOUR, t0]); // the future one counts as now; the rest are dropped
  assert.equal(p.last_end, null);
  assert.equal(p.failures, 0);
  assert.equal(p.retry_at, t0 + pages.RETRY_AFTER_CEILING);
  assert.equal(pages.pace("garbage", t0).times.length, 0);
});

// ------------------------------------------------------------ plan
const ev = (id, title, days, over = {}) => ({
  id,
  title,
  date: soon(days),
  time: "10:00",
  source_key: "library",
  url: `https://library.example/event/${id}`,
  ...over,
});
const statuses = { library: { status: "ok", enrich: { pages: 3 }, url: "https://library.example/events" } };
const planFor = (listings, more = {}) =>
  pages.plan({ listings, statuses, today, until: soon(90), now: Date.now(), ...more });
const urls = (plan) => plan.families.flatMap((q) => q.pages.map((p) => p.url.split("/").pop()));
const read = (e, ago, more = {}) => ({ attempted_at: new Date(Date.now() - ago * DAY).toISOString(), listing: pages.listingKey(e), ...more });

test("plan: never-read pages first, soonest first, three times the 15-minute budget offered", () => {
  const listings = [ev("d", "Dance", 9), ev("b", "Book Club", 2), ev("c", "Chess", 4), ev("a", "Art", 2, { time: "09:00" }), ev("e", "Euchre", 1)];
  const plan = planFor(listings, { enriched: { e: read(listings[4], 0) }, statuses: { library: { enrich: { pages: 1 } } } });
  assert.deepEqual(urls(plan), ["a", "b", "c"]); // e was read today; 3 x 1 page offered (the pace reads 1)
  assert.equal(plan.families[0].settings.pages, 1);
  assert.equal(plan.families[0].family, "library.example");
  assert.equal(plan.families[0].pages[0].host, "library.example");
});

test("plan: read ahead to the search window only; past events never", () => {
  const listings = [ev("far", "Far", 120), ev("near", "Near", 80), ev("past", "Past", -2), ev("long", "Fair", -2, { end_date: soon(1) })];
  assert.deepEqual(urls(planFor(listings)).sort(), ["long", "near"]);
});

test("plan: re-read after reread_days, a day after a passing failure, never twice a day (point 5)", () => {
  const a = ev("a", "Art", 2),
    b = ev("b", "Book Club", 3),
    c = ev("c", "Chess", 4),
    d = ev("d", "Dance", 5),
    f = ev("f", "Film", 6),
    g = ev("g", "Games", 7),
    h = ev("h", "Hiking", 8);
  const enriched = {
    a: read(a, 3), // read 3 days ago: not due (7 days)
    b: read(b, 8), // due again
    c: { ...read(c, 1.5), listing: pages.listingKey({ ...c, time: "18:00" }) }, // its time changed: early
    d: read(d, 1.5, { error: "http-503" }), // a server error: tried again after a day
    f: read(f, 1.5, { error: "http-404" }), // a page that is not there: as a read page
    g: { ...read(g, 0.5), listing: pages.listingKey({ ...g, date: soon(9) }) }, // moved, but read 12 hours ago
    h: { ...read(h, 2), listing: JSON.stringify(["Hiking (3 seats left)", h.date, h.time]) }, // an older key: only the title changed
  };
  const plan = planFor([a, b, c, d, f, g, h], { enriched, statuses: { library: { enrich: { pages: 10, reread_days: 7 } } } });
  assert.deepEqual(urls(plan), ["c", "b", "d"]);
});

test("plan: a listing whose title changes every run is not read again (point 5)", () => {
  const e = ev("a", "Robotics (3 seats left)", 2);
  const enriched = { a: { ...read(e, 2), listing: pages.listingKey(e) } };
  const changed = { ...e, title: "Robotics (2 seats left)" };
  assert.deepEqual(urls(planFor([changed], { enriched })), []);
  assert.equal(pages.due(changed, enriched.a, S5, Date.now()), -1);
  assert.equal(pages.due({ ...e, time: "11:00" }, enriched.a, S5, Date.now()), 1);
});

test("plan: one request for a link many listings share; a new listing on a page read today gets that reading", () => {
  const series = [1, 8, 15].map((n) => ev("s" + n, "Knitting Circle", n, { url: "https://library.example/event/knit" }));
  const listPage = [ev("x", "Trivia", 2, { url: "https://library.example/calendar" }), ev("y", "Bingo", 3, { url: "https://library.example/calendar" })];
  const own = [ev("z", "Yoga", 2, { url: "https://library.example/events/" })];
  const insecure = [ev("w", "Walk", 2, { url: "http://library.example/event/w" })];
  const plan = planFor([...series, ...listPage, ...own, ...insecure]);
  assert.equal(plan.families.length, 1);
  assert.equal(plan.families[0].pages.length, 1);
  assert.equal(plan.families[0].pages[0].url, "https://library.example/event/knit");
  assert.deepEqual(plan.families[0].pages[0].ids, ["s1", "s8", "s15"]);
  // s22 is new; its page was read for the others this morning.
  const s22 = ev("s22", "Knitting Circle", 22, { url: "https://library.example/event/knit" });
  const enriched = Object.fromEntries(series.map((e) => [e.id, { ...read(e, 0.2), url: e.url, data: { description: "Bring yarn." } }]));
  const again = planFor([...series, s22], { enriched });
  assert.deepEqual(urls(again), []);
  assert.equal(again.copies.length, 1);
  assert.equal(again.copies[0].id, "s22");
  assert.ok(["s1", "s8", "s15"].includes(again.copies[0].from));
});

test("plan: a series with a link per date: at most three of its pages a day (point 5)", () => {
  const dates = Array.from({ length: 13 }, (_, i) =>
    ev("k" + i, "Knitting Circle", 1 + 7 * i, { url: `https://library.example/event/knit?occurrence=${soon(1 + 7 * i)}` }),
  );
  const first = planFor(dates, { statuses: { library: { enrich: { pages: 10 } } } });
  assert.equal(urls(first).length, 3);
  // Three read this morning: none more today.
  const enriched = Object.fromEntries(dates.slice(0, 3).map((e) => [e.id, { ...read(e, 0.3), url: e.url }]));
  assert.equal(urls(planFor(dates, { enriched, statuses: { library: { enrich: { pages: 10 } } } })).length, 0);
});

test("plan: held sources, held hosts, refused or held listings and removed sources are left out (point 2, 5)", () => {
  const listings = [
    ev("a", "Art", 2),
    ev("k", "Kids Lego", 2, { source_key: "kids", url: "https://library.example/kids/k" }),
    ev("p", "Park Walk", 2, { source_key: "parks", url: "https://parks.example/p" }),
  ];
  const all = { library: statuses.library, kids: { status: "ok", enrich: true }, parks: { status: "ok", enrich: true } };
  const keys = (plan) => plan.families.flatMap((q) => q.pages.map((p) => p.key)).sort();
  assert.deepEqual(keys(planFor(listings, { statuses: all })), ["kids", "library", "parks"]);
  assert.deepEqual(keys(planFor(listings, { statuses: all, holds: { parks: { status: 403 } } })), ["kids", "library"]);
  // A host on hold: every source on it.
  assert.deepEqual(keys(planFor(listings, { statuses: all, hostHolds: { "library.example": { status: 403 } } })), ["parks"]);
  // The collector's own word on a listing.
  assert.deepEqual(keys(planFor(listings, { statuses: { ...all, parks: { status: "held", enrich: true } } })), ["kids", "library"]);
  assert.deepEqual(keys(planFor(listings, { statuses: { ...all, parks: { status: "failed", http_statuses: [429], enrich: true } } })), ["kids", "library"]);
  // Switched off, removed from the sources file (as the collector marks it, or as the server sees the file).
  assert.deepEqual(keys(planFor(listings, { statuses: { ...all, parks: { enrich: false } } })), ["kids", "library"]);
  assert.deepEqual(keys(planFor(listings, { statuses: { ...all, parks: { status: "ok", enrich: true, in_sources: false } } })), ["kids", "library"]);
  assert.deepEqual(keys(planFor(listings, { statuses: all, inSources: new Set(["library", "parks"]) })), ["library", "parks"]);
  // Two sources on one host: one queue, the gentlest settings.
  const shared = planFor(listings, { statuses: { ...all, kids: { status: "ok", enrich: { pause: 40, pages: 8 } } } });
  const host = shared.families.find((q) => q.family === "library.example");
  assert.deepEqual(host.settings, { pages: 3, pause: 40, per_day: 100, reread_days: 7 });
  assert.deepEqual(host.pages.map((p) => p.key).sort(), ["kids", "library"]);
});

test("plan: odd saved attempt times make a page due once (point 9)", () => {
  const e = (id) => ev(id, "Program " + id, 2);
  const enriched = {
    a: { attempted_at: "2031-01-01T00:00:00Z", data: { description: "Old." } },
    b: { attempted_at: 12345, data: { description: "Old." } },
    c: { attempted_at: "yesterday" },
    d: { attempted_at: null },
  };
  assert.deepEqual(urls(planFor(["a", "b", "c", "d"].map(e), { enriched, statuses: { library: { enrich: { pages: 10 } } } })).sort(), ["a", "b", "c", "d"]);
});

// ------------------------------------------------------------ merge
test("merge: a page never wipes a listing's value with an empty one", () => {
  const listing = { title: "Story Time", date: soon(3), time: "10:00", audience: "Families", ages: ["Ages 3-5"], description: "Songs." };
  const { values } = pages.merge(listing, {
    data: { title: "Story Time", date: soon(3), ages: [], audience: "", registration: "unknown", setting: "unknown", description: "Songs, rhymes and stories for families." },
  });
  assert.equal("ages" in values, false);
  assert.equal("audience" in values, false);
  assert.equal("registration" in values, false);
  assert.equal(values.description, "Songs, rhymes and stories for families.");
});

test("merge: a page about another date keeps the listing's date, time and title", () => {
  const listing = { title: "Knitting Circle (week 3)", date: soon(15), time: "18:00", description: "" };
  const { values } = pages.merge(listing, {
    data: { title: "Knitting Circle", date: soon(1), time: "10:00", end_time: "11:00", description: "Bring yarn.", location: "Riverton Library" },
  });
  assert.equal("title" in values, false);
  assert.equal("time" in values, false);
  assert.equal("end_time" in values, false);
  assert.equal("date" in values, false);
  assert.equal(values.description, "Bring yarn.");
  assert.equal(values.location, "Riverton Library");
  // The same date: the page fills what the listing left empty; what the
  // listing states (its title, its time) stays (H2).
  const same = pages.merge({ ...listing, date: soon(1) }, { data: { title: "Knitting Circle", date: soon(1), time: "10:00", end_time: "11:00" } }).values;
  assert.equal("title" in same, false);
  assert.equal("time" in same, false);
  assert.equal("end_time" in same, false); // the page's end of another start time
  const open = pages.merge({ ...listing, date: soon(1), time: "" }, { data: { title: "Knitting Circle", date: soon(1), time: "10:00", end_time: "11:00" } }).values;
  assert.equal(open.time, "10:00");
  assert.equal(open.end_time, "11:00");
  assert.equal(pages.merge({ ...listing, date: soon(1), time: "10:00" }, { data: { date: soon(1), time: "10:00", end_time: "11:30" } }).values.end_time, "11:30");
});

test("merge: 'all day' from a page only with what makes it true (point 10)", () => {
  // An all-day listing stays all day when the page says false but gives no time.
  const allDay = { title: "Book Sale", date: soon(7), time: "", all_day: true };
  assert.equal("all_day" in pages.merge(allDay, { data: { date: soon(7), all_day: false } }).values, false);
  // A listing that states "all day" stays all day, whatever time a page
  // gives (H2: a stated fact stays).
  const timed = pages.merge(allDay, { data: { date: soon(7), all_day: false, time: "09:00", end_time: "12:00" } }).values;
  assert.deepEqual(Object.keys(timed), []);
  // A listing that says neither: the page's own start time, and with it
  // "not all day".
  const open = pages.merge({ title: "Book Sale", date: soon(7), time: "" }, { data: { date: soon(7), all_day: false, time: "09:00" } }).values;
  assert.equal(open.all_day, false);
  assert.equal(open.time, "09:00");
  // A page that only gives a date never turns a listing with a time into "all day".
  assert.equal("all_day" in pages.merge({ date: soon(7), time: "10:00", all_day: false }, { data: { date: soon(7), all_day: true } }).values, false);
  // An event's own link stays: a page's address is never merged.
  assert.equal("url" in pages.merge({ date: soon(7) }, { data: { url: "https://cdn.library.example/x", date: soon(7) } }).values, false);
  assert.equal("url" in pages.pageData({ url: "https://cdn.library.example/x", title: "X" }), false);
});

test("merge: descriptions — longer page text wins; a summary only fills an empty one", () => {
  const long = "A longer description from the event page itself.";
  assert.equal(pages.merge({ date: soon(1), description: "Short." }, { data: { date: soon(1), description: long } }).values.description, long);
  assert.equal("description" in pages.merge({ date: soon(1), description: long + " More." }, { data: { date: soon(1), description: long } }).values, false);
  assert.equal("description" in pages.merge({ date: soon(1), description: "Short." }, { data: { description: long, summary: true } }).values, false);
  assert.equal(pages.merge({ date: soon(1), description: "" }, { data: { description: long, summary: true } }).values.description, long);
});

test("merge: a guessed value never replaces a stated one and stays open to the description", () => {
  const guess = { data: { date: soon(1), setting: "indoors", derived: ["setting"] } };
  const open = pages.merge({ date: soon(1), setting: "unknown" }, guess);
  assert.equal(open.values.setting, "indoors");
  assert.deepEqual(open.derived, ["setting"]);
  assert.equal("setting" in pages.merge({ date: soon(1), setting: "outdoors" }, guess).values, false);
  assert.equal(pages.merge({ date: soon(1), setting: "outdoors", from_defaults: ["setting"] }, guess).values.setting, "indoors");
});

test("merge: a page never undoes a cancellation; a title that says so stays (H1)", () => {
  const day = soon(4);
  const canceled = { title: "CANCELED: Storytime", date: day, time: "10:00", status: "canceled" };
  // What older versions saved ("scheduled" when the page said nothing), and
  // what a page states now.
  for (const data of [
    { title: "Storytime", date: day, status: "scheduled", description: "Songs and rhymes." },
    { title: "Storytime", date: day, description: "Songs and rhymes." },
    { title: "Storytime", date: day, status: "postponed" },
  ]) {
    const { values } = pages.merge(canceled, { data });
    assert.equal("status" in values, false);
    assert.equal("title" in values, false);
  }
  // The page's description still comes.
  assert.equal(pages.merge(canceled, { data: { date: day, description: "Songs and rhymes." } }).values.description, "Songs and rhymes.");
  // A postponed listing stays postponed, even when the page says canceled.
  assert.equal("status" in pages.merge({ title: "Yoga", date: day, status: "postponed" }, { data: { date: day, status: "canceled" } }).values, false);
  // A cancellation the page states counts for a scheduled listing.
  assert.equal(pages.merge({ title: "Yoga", date: day, status: "scheduled" }, { data: { date: day, status: "canceled" } }).values.status, "canceled");
  assert.equal("status" in pages.merge({ title: "Yoga", date: day, status: "scheduled" }, { data: { date: day, status: "scheduled" } }).values, false);
  // Listing titles that say the event was called off, moved or sold out stay.
  for (const title of ["Storytime - SOLD OUT", "MOVED to Room B: Chess Club", "Rescheduled: Yoga", "Postponed - Book Sale", "Cancelled Storytime", "Concert (new date)"])
    assert.equal("title" in pages.merge({ title, date: day, status: "scheduled" }, { data: { date: day, title: "Something else" } }).values, false, title);
  // Any title the listing states stays (H2).
  assert.equal("title" in pages.merge({ title: "Story Time", date: day }, { data: { date: day, title: "Storytime for Toddlers" } }).values, false);
  assert.equal(pages.merge({ title: "", date: day }, { data: { date: day, title: "Storytime for Toddlers" } }).values.title, "Storytime for Toddlers");
});

test("plan: a change of the listing's status makes its page due again (H1)", () => {
  const e = ev("a", "Storytime", 3);
  const now = Date.now();
  const entry = { attempted_at: new Date(now - 2 * DAY).toISOString(), listing: pages.listingKey(e) };
  assert.equal(pages.due(e, entry, S5, now), -1);
  assert.equal(pages.due({ ...e, status: "canceled" }, entry, S5, now), 1);
  assert.equal(pages.due({ ...e, status: "postponed" }, { ...entry, listing: pages.listingKey({ ...e, status: "canceled" }) }, S5, now), 1);
  // Keys saved by older versions had no status: "scheduled".
  const old = { ...entry, listing: JSON.stringify(["Storytime", e.date, e.time]) };
  assert.equal(pages.due(e, old, S5, now), -1);
  assert.equal(pages.due({ ...e, status: "canceled" }, old, S5, now), 1);
  // Still never twice a day.
  assert.equal(pages.due({ ...e, status: "canceled" }, { ...entry, attempted_at: new Date(now - HOUR).toISOString() }, S5, now), -1);
});

test("site families: hosts one operator runs (M2)", () => {
  const f = (h) => pages.familyOf(h);
  assert.equal(f("b0.lib.example"), "lib.example");
  assert.equal(f("lib.example"), "lib.example");
  assert.equal(f("events.riverton.co.uk"), "riverton.co.uk");
  assert.equal(f("riverton.co.uk"), "riverton.co.uk");
  assert.equal(f("www.parks.riverton.com.au"), "riverton.com.au");
  assert.equal(f("calendar.riverton.ny.us"), "riverton.ny.us");
  assert.equal(f("hs.riverton.k12.ny.us"), "riverton.k12.ny.us");
  assert.equal(f("203.0.113.7"), "203.0.113.7");
  assert.equal(f("localhost"), "localhost");
  // Hosts of one family share one queue and the gentlest settings.
  const listings = [
    ev("a", "Art", 2, { url: "https://b0.lib.example/e/a" }),
    ev("b", "Book Club", 3, { source_key: "branch", url: "https://b1.lib.example/e/b" }),
    ev("c", "Chess", 4, { source_key: "branch", url: "https://b1.lib.example/e/c" }),
    ev("p", "Park Walk", 2, { source_key: "parks", url: "https://parks.example/p" }),
  ];
  const plan = planFor(listings, {
    statuses: { library: { enrich: { pages: 8 } }, branch: { enrich: { pause: 30 } }, parks: { enrich: true } },
  });
  const lib = plan.families.find((q) => q.family === "lib.example");
  assert.deepEqual(lib.settings, { pages: 5, pause: 30, per_day: 100, reread_days: 7 });
  assert.deepEqual(lib.pages.map((p) => p.host), ["b0.lib.example", "b1.lib.example", "b1.lib.example"]);
  // A hold stays on the host that refused: its siblings are still read.
  const held = planFor(listings, { statuses: { library: { enrich: true }, branch: { enrich: true } }, hostHolds: { "b1.lib.example": { status: 403 } } });
  assert.deepEqual(urls(held), ["a"]);
});

test("plan: links that differ only in #fragment are one page; the source's own address is never read (M3)", () => {
  const list = Array.from({ length: 6 }, (_, i) => ev("l" + i, "Program " + i, 2 + i, { url: `https://library.example/events#event-${i}` }));
  const series = Array.from({ length: 4 }, (_, i) => ev("k" + i, "Knitting Circle", 2 + 7 * i, { url: `https://library.example/event/knit#${soon(2 + 7 * i)}` }));
  const own = [
    ev("o1", "Yoga", 2, { url: "https://www.Library.example/calendar/#yoga" }),
    ev("o2", "Tai Chi", 3, { url: "https://library.example/calendar//" }),
  ];
  const plan = planFor([...list, ...series, ...own], { statuses: { library: { enrich: { pages: 10 }, url: "https://library.example/calendar" } } });
  // The list page (different titles) and the listing address: not read. The
  // series: one request for its four dates.
  assert.equal(plan.families.length, 1);
  assert.equal(plan.families[0].pages.length, 1);
  assert.equal(plan.families[0].pages[0].url, "https://library.example/event/knit");
  assert.deepEqual(plan.families[0].pages[0].ids, ["k0", "k1", "k2", "k3"]);
  assert.equal(pages.addressKey("https://WWW.library.example/calendar/#x"), pages.addressKey("https://library.example/calendar"));
  // Read today with a fragment: the same page.
  const enriched = { k0: { attempted_at: new Date(Date.now() - HOUR).toISOString(), url: series[0].url, data: { description: "Bring yarn." } } };
  assert.deepEqual(urls(planFor(series, { enriched })), []);
});

test("plan: the sources file counts at once: the gentler of it and the collector's status (low c)", () => {
  const listings = [ev("a", "Art", 2), ev("b", "Book Club", 3)];
  const loose = { library: { enrich: { pages: 10, pause: 10, per_day: 300 } } };
  const tight = planFor(listings, { statuses: loose, configured: new Map([["library", { pages: 1, pause: 600, per_day: 10 }]]) });
  assert.deepEqual(tight.families[0].settings, { pages: 1, pause: 600, per_day: 10, reread_days: 7 });
  // Switched off in the file: not read, whatever the status says.
  assert.equal(urls(planFor(listings, { statuses: loose, configured: new Map([["library", undefined]]) })).length, 0);
  // Looser in the file than in the status: the status's.
  const looser = planFor(listings, { statuses: { library: { enrich: { pages: 2 } } }, configured: new Map([["library", true]]) });
  assert.equal(looser.families[0].settings.pages, 2);
});

// ------------------------------------------------------------ the reader, against the fake site
function setup(listings, sourceStatuses, dir = tmp()) {
  fs.writeFileSync(path.join(dir, "pipeline-events.json"), JSON.stringify(listings));
  fs.writeFileSync(path.join(dir, "pipeline-sources.json"), JSON.stringify(sourceStatuses));
  return dir;
}
const listed = (id, title, days, over = {}) => ({
  id,
  title,
  date: soon(days),
  time: "10:00am",
  location: "Riverton Public Library",
  source: "Riverton Public Library",
  source_key: "library",
  category: "events",
  locality: "local",
  url: `https://library.example/event/${id}`,
  ...over,
});
const eventPage = (name, days, description, more = {}) =>
  ld({ "@type": "Event", name, startDate: `${soon(days)}T10:00:00-06:00`, description, ...more });
// Many listings: `n` events of source `key` on `host`.
const many = (key, host, n, over = {}) =>
  Array.from({ length: n }, (_, i) =>
    listed(`${key}-${i}`, `${key} program ${i}`, 1 + (i % 80), { source_key: key, source: key, url: `https://${host}/event/${key}-${i}`, ...over }),
  );
// A page for every event link: the event's own name and date.
function answerEvents(listings) {
  const byUrl = new Map(listings.map((e) => [e.url, e]));
  return (url) => {
    const e = byUrl.get(url.split("?")[0]) || byUrl.get(url);
    return e ? { status: 200, body: ld({ "@type": "Event", name: e.title, startDate: `${e.date}T10:00:00-06:00`, description: "Bring a friend." }) } : null;
  };
}
// Runs the server on the test clock: a page pass every 15 minutes for
// `hours`, starting over (a new process on the same data) every
// `restartEvery` ms; returns the requests the fake site saw.
async function run({ dir, hours, restartEvery = Infinity, startWait = 0, onPass, more = {} }) {
  const start = clock.now;
  const end = start + hours * HOUR;
  site.log = [];
  let calendar;
  try {
    while (clock.now < end) {
      const t0 = clock.now;
      Object.assign(life, { killAt: restartEvery < Infinity ? t0 + restartEvery : Infinity, dead: false, onKill: null });
      calendar = createCalendar({ dir, site: SITE, collect: false, sleep: fakeSleep, monotonic, startWait, ...more });
      for (let tick = t0; !life.dead && tick < end && tick < life.killAt; tick += 15 * MINUTE) {
        clock.now = Math.max(clock.now, tick);
        await Promise.race([calendar.refresh(), new Promise((done) => (life.onKill = done))]);
        if (!life.dead) onPass?.(calendar);
      }
      clock.now = Math.max(clock.now, Math.min(end, t0 + restartEvery));
    }
  } finally {
    Object.assign(life, { killAt: Infinity, dead: false, onKill: null });
  }
  return { calendar, log: site.log.slice() };
}
function withClock(fn) {
  return async () => {
    clock.now = RealDate.now();
    try {
      await fn();
    } finally {
      clock.now = null;
      clock.skew = 0;
      site.respond = null;
      site.latency = () => 400;
    }
  };
}
// The most requests in any window of `span` ms.
function most(log, span) {
  let best = 0;
  for (let i = 0, j = 0; i < log.length; i++) {
    while (log[i].t - log[j].t >= span) j++;
    best = Math.max(best, i - j + 1);
  }
  return best;
}
// The shortest time from the end of one request to the start of the next.
const shortestPause = (log) => Math.min(Infinity, ...log.slice(1).map((r, i) => r.t - log[i].end));

test(
  "reader: one pace per host across sources, the gentlest settings, a daily cap (point 1)",
  withClock(async () => {
    const listings = [...many("main", "library.example", 60), ...many("kids", "www.library.example", 60), ...many("teens", "library.example", 60), ...many("parks", "parks.example", 20)];
    site.respond = answerEvents(listings);
    const dir = setup(listings, {
      main: { status: "ok", enrich: true },
      kids: { status: "ok", enrich: { pause: 30, pages: 4 } },
      teens: { status: "ok", enrich: { per_day: 40 } },
      parks: { status: "ok", enrich: true },
    });
    const { log } = await run({ dir, hours: 26 });
    const library = log.filter((r) => r.host.endsWith("library.example"));
    const parks = log.filter((r) => r.host === "parks.example");
    // One budget for the three sources (www. or not): the gentlest of them.
    assert.ok(most(library, 15 * MINUTE) <= 4, String(most(library, 15 * MINUTE)));
    assert.ok(most(library, HOUR) <= 16);
    assert.ok(shortestPause(library) >= 30000, String(shortestPause(library)));
    assert.equal(most(library, DAY), 40); // teens' per_day applies to the host
    // Another host has its own pace.
    assert.equal(parks.length, 20);
    assert.ok(shortestPause(parks) >= 10000);
    assert.ok(most(parks, 15 * MINUTE) <= 5);
  }),
);

test(
  "reader: redirects are requests, paced; the event keeps its own link (point 1)",
  withClock(async () => {
    const listings = many("main", "library.example", 6);
    const pagesAt = answerEvents(listings);
    site.respond = (url) => {
      const u = new URL(url);
      const hop = Number(u.searchParams.get("hop") || 0);
      if (u.hostname === "library.example" && hop < 2) return { status: 302, headers: { location: `${u.pathname}?hop=${hop + 1}` } };
      if (u.hostname === "library.example") return { status: 301, headers: { location: `https://cdn.library-files.example${u.pathname}` } };
      return pagesAt(`https://library.example${u.pathname}`);
    };
    const dir = setup(listings, { main: { status: "ok", enrich: true } });
    const { calendar, log } = await run({ dir, hours: 1 });
    const library = log.filter((r) => r.host === "library.example");
    const cdn = log.filter((r) => r.host === "cdn.library-files.example");
    assert.ok(library.length >= 6 && library.length <= 20, String(library.length));
    assert.ok(most(library, 15 * MINUTE) <= 5); // three hops a page: the hops use the budget
    assert.ok(shortestPause(library) >= 10000, String(shortestPause(library)));
    assert.ok(cdn.length >= 1);
    const read = listings.filter((e) => calendar.get(e.id).description === "Bring a friend.");
    assert.ok(read.length >= 1);
    for (const e of read) assert.equal(calendar.get(e.id).url, e.url);
  }),
);

test(
  "reader: a refusal holds the whole host at once, survives restarts, shows, and lifts only by --retry-held (point 2)",
  withClock(async () => {
    const listings = [...many("main", "library.example", 30), ...many("kids", "library.example", 30), ...many("parks", "parks.example", 10)];
    const pagesAt = answerEvents(listings);
    let refuse = true;
    site.respond = (url) => (refuse && site.log.filter((r) => r.host === "library.example").length > 3 && url.includes("library.example") ? { status: 403, body: "No." } : pagesAt(url));
    const sources = { main: { status: "ok", enrich: true }, kids: { status: "ok", enrich: true }, parks: { status: "ok", enrich: true } };
    const dir = setup(listings, sources);
    const { calendar } = await run({ dir, hours: 2, restartEvery: HOUR });
    const library = site.log.filter((r) => r.host === "library.example");
    assert.equal(library.length, 4); // the 403 stopped both sources at once, across a restart
    assert.equal(site.log.filter((r) => r.host === "parks.example").length, 10);
    const hold = calendar.state.host_holds["library.example"];
    assert.equal(hold.status, 403);
    assert.match(hold.reason, /HTTP 403/);
    // Saved: a new process reads nothing there either.
    const again = await run({ dir, hours: 1 });
    assert.equal(again.log.filter((r) => r.host === "library.example").length, 0);
    // Shown for every source on the host; the listing's own status is unchanged.
    const app = require("../server").createServer({ dir, site: SITE, collect: false });
    await new Promise((done) => app.server.listen(0, "127.0.0.1", done));
    try {
      const was = clock.now;
      clock.now = null;
      const r = await fetch(`http://127.0.0.1:${app.server.address().port}/public/calendar/events`);
      clock.now = was;
      const body = await r.json();
      for (const key of ["main", "kids"]) {
        const s = body.sources.find((x) => x.key === key);
        assert.equal(s.status, "ok");
        assert.equal(s.pages.status, "held");
        assert.equal(s.pages.http_status, 403);
        assert.equal(s.pages.host, "library.example");
        assert.match(s.pages.reason, /HTTP 403/);
      }
      assert.equal(body.sources.find((x) => x.key === "parks").pages.status, "reading");
    } finally {
      app.server.close();
    }
    // --retry-held for a source on another host does not lift it; for one on this host it does.
    refuse = false;
    const later = (s) => ({ ...s, holds_cleared_at: new Date(clock.now + 1000).toISOString() });
    setup(listings, { ...sources, parks: later(sources.parks) }, dir);
    assert.equal((await run({ dir, hours: 0.5 })).log.filter((r) => r.host === "library.example").length, 0);
    setup(listings, { ...sources, kids: later(sources.kids) }, dir);
    const lifted = await run({ dir, hours: 0.5 });
    assert.equal(lifted.calendar.state.host_holds["library.example"], undefined);
    assert.ok(lifted.log.filter((r) => r.host === "library.example").length > 0);
  }),
);

test(
  "reader: a listing the collector was refused: its pages are not read, nor any page on that host (point 2)",
  withClock(async () => {
    const listings = [...many("main", "library.example", 10), ...many("kids", "library.example", 10), ...many("parks", "parks.example", 5)];
    site.respond = answerEvents(listings);
    const dir = setup(listings, {
      main: { status: "held", http_statuses: [403], enrich: true, url: "https://library.example/events", attempted_at: new Date().toISOString() },
      kids: { status: "ok", enrich: true },
      parks: { status: "held", http_statuses: [200, 500], enrich: true },
    });
    const { calendar, log } = await run({ dir, hours: 2 });
    assert.equal(log.length, 0);
    assert.deepEqual(calendar.state.host_holds, {}); // follows the collector's status, not stored
    const app = require("../server").createServer({ dir, site: SITE, collect: false });
    await new Promise((done) => app.server.listen(0, "127.0.0.1", done));
    try {
      const was = clock.now;
      clock.now = null;
      const body = await (await fetch(`http://127.0.0.1:${app.server.address().port}/public/calendar/events`)).json();
      clock.now = was;
      const pagesOf = (key) => body.sources.find((x) => x.key === key).pages;
      assert.equal(pagesOf("main").status, "held");
      assert.equal(pagesOf("main").http_status, 403);
      assert.equal(pagesOf("kids").status, "held");
      assert.equal(pagesOf("kids").host, "library.example");
      assert.equal(pagesOf("parks").status, "held");
      assert.match(pagesOf("parks").reason, /listing/);
    } finally {
      app.server.close();
    }
  }),
);

test(
  "reader: trouble makes it slower — growing waits under 503, timeouts and no answer (point 3)",
  withClock(async () => {
    const listings = many("main", "library.example", 100);
    site.respond = () => ({ status: 503, body: "Busy." });
    const dir = setup(listings, { main: { status: "ok", enrich: true } });
    const { calendar, log } = await run({ dir, hours: 48 });
    // 10 min, 20, 40, ... a day at most: 10 requests in two days, not hundreds.
    assert.ok(log.length >= 8 && log.length <= 11, String(log.length));
    const gaps = log.slice(1).map((r, i) => (r.t - log[i].end) / MINUTE);
    gaps.forEach((gap, i) => assert.ok(gap >= Math.min(1440, 10 * 2 ** i), gaps.join(",")));
    const status = JSON.parse(JSON.stringify(calendar.state.page_hosts["library.example"]));
    assert.ok(status.failures >= 8);
    // A site that asks for longer with Retry-After gets it.
    clock.now = RealDate.now();
    site.respond = () => ({ status: 503, headers: { "retry-after": "21600", "content-type": "text/html" }, body: "Later." });
    const asked = await run({ dir: setup(listings, { main: { status: "ok", enrich: true } }), hours: 12 });
    assert.equal(asked.log.length, 2); // now, and six hours later
    // No answer at all: the same.
    clock.now = RealDate.now();
    site.respond = () => ({ drop: true });
    site.latency = () => 30000;
    const silent = await run({ dir: setup(listings, { main: { status: "ok", enrich: true } }), hours: 24 });
    assert.ok(silent.log.length >= 5 && silent.log.length <= 9, String(silent.log.length));
    // And the pause counts from the end of a slow answer.
    clock.now = RealDate.now();
    site.respond = answerEvents(listings);
    site.latency = () => 25000;
    const slow = await run({ dir: setup(listings, { main: { status: "ok", enrich: true } }), hours: 1 });
    assert.ok(shortestPause(slow.log) >= 10000, String(shortestPause(slow.log)));
  }),
);

test(
  "reader: restarts cannot cause bursts — the pace is saved, the first pass waits (point 4)",
  withClock(async () => {
    const listings = many("main", "library.example", 300);
    site.respond = answerEvents(listings);
    // A restart every two minutes: the first pass of each start waits three minutes, so nothing is read.
    const looping = await run({ dir: setup(listings, { main: { status: "ok", enrich: true } }), hours: 2, restartEvery: 2 * MINUTE, startWait: pages.START_WAIT });
    assert.equal(looping.log.length, 0);
    // A restart every 20 minutes: never more than a steady server.
    const twenty = await run({ dir: setup(listings, { main: { status: "ok", enrich: true } }), hours: 6, restartEvery: 20 * MINUTE, startWait: pages.START_WAIT });
    assert.ok(most(twenty.log, HOUR) <= 20, String(most(twenty.log, HOUR)));
    assert.ok(most(twenty.log, 15 * MINUTE) <= 5);
    assert.ok(shortestPause(twenty.log) >= 10000);
    // The pace is saved: a new process right after five requests waits for the window.
    const dir = setup(listings, { main: { status: "ok", enrich: true } });
    const first = await run({ dir, hours: 0.1 });
    assert.equal(first.log.length, 5);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, "calendar.json"), "utf8"));
    assert.equal(saved.page_hosts["library.example"].times.length, 5);
    const next = await run({ dir, hours: 0.2 });
    assert.equal(next.log.length, 0);
  }),
);

test("reader: the attempt is saved before the request, so a crash cannot repeat it (point 4)", async () => {
  const listings = many("main", "library.example", 6);
  const dir = setup(listings, { main: { status: "ok", enrich: true } });
  const asked = [];
  for (let boot = 0; boot < 3; boot++) {
    const calendar = createCalendar({
      dir,
      site: SITE,
      collect: false,
      startWait: 0,
      sleep: async () => {},
      // The process "dies" while the page is fetched or parsed: the promise never settles.
      fetchPage: (url) => {
        asked.push(url);
        return new Promise(() => {});
      },
    });
    calendar.refresh().catch(() => {});
    for (let i = 0; i < 20 && asked.length <= boot; i++) await new Promise((done) => setImmediate(done));
  }
  // Each start asked for at most one page, and never the same one again;
  // in fact the saved pace stops the later starts (the unfinished request
  // counts until fetchPage would have given up).
  assert.equal(new Set(asked).size, asked.length);
  assert.equal(asked.length, 1);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, "calendar.json"), "utf8"));
  assert.equal(saved.enriched["main-0"].error, "unfinished");
  assert.ok(saved.enriched["main-0"].attempted_at);
  // Tried once more after a day; after a second unfinished try, after two.
  const entry = saved.enriched["main-0"],
    listing = L.normalize(listings[0]);
  assert.equal(pages.due(listing, entry, S5, Date.now() + 0.5 * DAY), -1);
  assert.equal(pages.due(listing, entry, S5, Date.now() + 1.1 * DAY), 2);
  assert.equal(pages.due(listing, { ...entry, unfinished: 2 }, S5, Date.now() + 1.5 * DAY), -1);
});

test(
  "reader: no page is read more than it has to be (point 5)",
  withClock(async () => {
    const listings = [
      ...many("main", "library.example", 40, { title: undefined }),
      ...Array.from({ length: 12 }, (_, i) => listed(`series-${i}`, "Knitting Circle", 1 + i * 7, { source_key: "main", url: "https://library.example/event/knit" })),
      ...Array.from({ length: 12 }, (_, i) => listed(`walk-${i}`, "Bird Walk", 2 + i * 7, { source_key: "main", url: `https://library.example/event/walk?date=${soon(2 + i * 7)}` })),
    ].map((e, i) => ({ ...e, title: e.title || `Robotics ${i} (${i % 7} seats left)` }));
    let run_ = 0;
    const listing = () => listings.map((e, i) => (e.title.startsWith("Robotics") ? { ...e, title: `Robotics ${i} (${(i + run_) % 7} seats left)` } : e));
    site.respond = answerEvents(listings);
    const dir = setup(listing(), { main: { status: "ok", enrich: { per_day: 300, pages: 10, reread_days: 1 } } });
    // The collector runs every 6 hours, each time with new seat counts.
    const { log } = await run({
      dir,
      hours: 72,
      onPass: () => {
        if (clock.now % (6 * HOUR) < 15 * MINUTE) {
          run_++;
          setup(listing(), { main: { status: "ok", enrich: { per_day: 300, pages: 10, reread_days: 1 } } }, dir);
        }
      },
    });
    const perPath = new Map();
    for (const r of log) {
      const key = r.path;
      if (!perPath.has(key)) perPath.set(key, []);
      perPath.get(key).push(r.t);
    }
    // Never twice within a day, whatever the listing does.
    for (const [p, times] of perPath)
      for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= DAY, `${p} read twice in a day`);
    // The shared link: one request a day at most for 12 listings.
    assert.ok(perPath.get("/event/knit").length <= 3);
    // The series with a link per date: at most three of them a day.
    const walks = log.filter((r) => r.path.startsWith("/event/walk"));
    assert.ok(most(walks, DAY) <= 3, String(most(walks, DAY)));
  }),
);

test(
  "reader: a source no longer in the sources file is not read (point 5)",
  withClock(async () => {
    const listings = [...many("main", "library.example", 5), ...many("old", "old.example", 5)];
    site.respond = answerEvents(listings);
    const dir = setup(listings, { main: { status: "ok", enrich: true }, old: { status: "ok", enrich: true } });
    const sourcesFile = path.join(dir, "sources.json");
    fs.writeFileSync(sourcesFile, JSON.stringify({ main: { name: "Riverton Library", type: "ics", feed: "https://library.example/f.ics", enrich: true } }));
    site.log = [];
    const calendar = createCalendar({ dir, site: SITE, collect: false, sleep: fakeSleep, monotonic, startWait: 0, sourcesFile });
    await calendar.refresh();
    assert.equal(site.log.filter((r) => r.host === "old.example").length, 0);
    assert.ok(site.log.filter((r) => r.host === "library.example").length > 0);
  }),
);

test(
  "reader: odd saved state is due once and rewritten, never 'never again' (point 9)",
  withClock(async () => {
    const listings = many("main", "library.example", 4);
    site.respond = answerEvents(listings);
    const dir = setup(listings, { main: { status: "ok", enrich: true } });
    fs.writeFileSync(
      path.join(dir, "calendar.json"),
      JSON.stringify({
        events: {}, overrides: {}, prefs: {}, plans: {}, changes: [], corrections: [], organizations: {}, deliveries: {}, cache: [], fetched_at: null,
        enriched: {
          "main-0": { attempted_at: "2031-01-01T00:00:00Z", data: { description: "Old." } },
          "main-1": { attempted_at: 12345 },
          "main-2": { attempted_at: "yesterday" },
          "main-3": { attempted_at: { odd: true } },
        },
        page_hosts: { "library.example": { times: [Date.now() + 9 * DAY], last_end: "x", retry_at: "never" } },
      }),
    );
    const { calendar, log } = await run({ dir, hours: 2 });
    assert.equal(log.length, 4); // each once
    for (const e of listings) {
      const at = Date.parse(calendar.state.enriched[e.id].attempted_at);
      assert.ok(Math.abs(at - log.find((r) => r.path.endsWith(e.id)).t) < 1000);
      assert.equal(calendar.get(e.id).description, "Bring a friend.");
    }
  }),
);

test(
  "reader: several events on a page and none of them this listing: nothing taken (point 8)",
  withClock(async () => {
    const listings = [listed("st", "Story Time", 3, { url: "https://library.example/event/st" })];
    site.respond = () => ({
      status: 200,
      body:
        ld(
          { "@type": "Event", name: "Lego Club", startDate: `${soon(3)}T15:00:00-06:00`, description: "Build with bricks. Free!", location: { name: "Teen Room" } },
          { "@type": "Event", name: "Chess Club", startDate: `${soon(3)}T10:00:00-06:00`, description: "Boards provided." },
        ).replace("</html>", '<meta property="og:description" content="Lego Club: build with bricks every week in the Teen Room."></html>'),
    });
    const dir = setup(listings, { library: { status: "ok", enrich: true } });
    const { calendar } = await run({ dir, hours: 0.5 });
    const e = calendar.get("st");
    assert.equal(e.title, "Story Time");
    assert.equal(e.time, "10:00");
    assert.equal(e.description, "");
    assert.equal(e.location, "Riverton Public Library");
    assert.equal(calendar.state.enriched.st.error, "no-match");
  }),
);

test("reader: the pause, on the real clock", async () => {
  // Two pages of one site, ten seconds apart at least, counted from the
  // end of the first request.
  const listings = many("main", "library.example", 2);
  site.respond = answerEvents(listings);
  site.log = [];
  const dir = setup(listings, { main: { status: "ok", enrich: true } });
  const calendar = createCalendar({ dir, site: SITE, collect: false, startWait: 0 });
  await calendar.refresh();
  site.respond = null;
  assert.equal(site.log.length, 2);
  const gap = site.log[1].t - site.log[0].end;
  assert.ok(gap >= 9990 && gap < 13000, String(gap));
  assert.equal(calendar.get("main-1").description, "Bring a friend.");
});

// The most requests in any `span` of real (monotonic) time.
function mostReal(log, span) {
  return most(log.map((r) => ({ ...r, t: r.m })), span);
}

test(
  "reader: a page read never undoes a cancellation, now or from older saved readings (H1)",
  withClock(async () => {
    const listings = [
      listed("c", "CANCELED: Storytime", 3, { status: "canceled", url: "https://library.example/event/st" }),
      listed("p", "Chess Club", 4, { url: "https://library.example/event/chess" }),
    ];
    site.respond = (url) =>
      url.endsWith("/st")
        ? { status: 200, body: eventPage("Storytime", 3, "Songs and rhymes.") }
        : { status: 200, body: eventPage("Chess Club", 4, "Boards provided.", { eventStatus: "https://schema.org/EventCancelled" }) };
    const dir = setup(listings, { library: { status: "ok", enrich: true } });
    const { calendar, log } = await run({ dir, hours: 0.5 });
    assert.equal(log.length, 2);
    const c = calendar.get("c");
    assert.equal(c.status, "canceled");
    assert.equal(c.title, "CANCELED: Storytime");
    assert.equal(c.description, "Songs and rhymes.");
    // A cancellation the page states counts.
    assert.equal(calendar.get("p").status, "canceled");
    // A reading saved by an older version ("scheduled", the page's title)
    // under an old key: served as canceled, and read again once, early.
    const old = path.join(dir, "calendar.json");
    const state = JSON.parse(fs.readFileSync(old, "utf8"));
    state.enriched.c = {
      attempted_at: new Date(Date.now() - 2 * DAY).toISOString(),
      read_at: new Date(Date.now() - 2 * DAY).toISOString(),
      listing: JSON.stringify(["CANCELED: Storytime", soon(3), "10:00"]),
      source_key: "library",
      data: { title: "Storytime", date: soon(3), time: "10:00", status: "scheduled", description: "Songs and rhymes." },
    };
    fs.writeFileSync(old, JSON.stringify(state));
    const upgraded = createCalendar({ dir, site: SITE, collect: false });
    await upgraded.refresh({ enrich: false });
    assert.equal(upgraded.get("c").status, "canceled");
    assert.equal(upgraded.get("c").title, "CANCELED: Storytime");
    assert.equal(pages.due(upgraded.state.cache.find((e) => e.id === "c"), state.enriched.c, S5, Date.now()), 1);
  }),
);

test(
  "reader: ten sibling hosts share one family budget (M2); a refusal holds the whole family (pass 4, M3)",
  withClock(async () => {
    const listings = Array.from({ length: 10 }, (_, k) => many("s" + k, `b${k}.lib.example`, 30)).flat();
    const pagesAt = answerEvents(listings);
    const statuses = Object.fromEntries(Array.from({ length: 10 }, (_, k) => ["s" + k, { status: "ok", enrich: true }]));
    site.respond = pagesAt;
    let dir = setup(listings, statuses);
    let { calendar, log } = await run({ dir, hours: 26 });
    // One budget for the family: the ceilings of one host.
    assert.ok(mostReal(log, 15 * MINUTE) <= 5, String(mostReal(log, 15 * MINUTE)));
    assert.ok(mostReal(log, HOUR) <= 20);
    assert.equal(mostReal(log, DAY), 100);
    assert.ok(shortestPause(log) >= 10000, String(shortestPause(log)));
    // A refusal from b3: no page of any of the ten is asked for after it,
    // across a restart; the hold is saved under the host that refused.
    site.respond = (url) => (url.includes("//b3.") && site.log.filter((r) => r.host === "b3.lib.example").length > 2 ? { status: 403, body: "No." } : pagesAt(url));
    dir = setup(listings, statuses);
    ({ calendar, log } = await run({ dir, hours: 6, restartEvery: 2 * HOUR }));
    assert.deepEqual(Object.keys(calendar.state.host_holds), ["b3.lib.example"]);
    const b3 = log.filter((r) => r.host === "b3.lib.example");
    assert.equal(b3.length, 3);
    const refusedAt = b3[2].m;
    assert.deepEqual(log.filter((r) => r.m > refusedAt).map((r) => r.host), []);
    assert.ok(log.filter((r) => r.host !== "b3.lib.example").length > 0); // read before it
    // 5xx and timeouts still make only their own host wait (next test).
  }),
);

test(
  "reader: a sibling host in trouble waits alone; the family goes on (M2)",
  withClock(async () => {
    const listings = Array.from({ length: 3 }, (_, k) => many("s" + k, `b${k}.lib.example`, 20)).flat();
    const pagesAt = answerEvents(listings);
    site.respond = (url) => (url.includes("//b0.") ? { status: 503, body: "Busy." } : pagesAt(url));
    const dir = setup(listings, Object.fromEntries(Array.from({ length: 3 }, (_, k) => ["s" + k, { status: "ok", enrich: true }])));
    const { log } = await run({ dir, hours: 2 });
    // 10 minutes, then 20, then 40 (passes every 15 minutes): four tries.
    const b0 = log.filter((r) => r.host === "b0.lib.example").length;
    assert.ok(b0 >= 3 && b0 <= 4, String(b0));
    assert.ok(log.filter((r) => r.host !== "b0.lib.example").length >= 30, String(log.length));
    assert.ok(mostReal(log, 15 * MINUTE) <= 5);
  }),
);

test(
  "reader: fragment links are one page; the listing page itself is never read (M3)",
  withClock(async () => {
    const listings = [
      ...Array.from({ length: 40 }, (_, i) => listed("l" + i, "Program " + i, 1 + i, { url: `https://library.example/events#event-${i}` })),
      ...Array.from({ length: 6 }, (_, i) => listed("k" + i, "Knitting Circle", 1 + 7 * i, { url: `https://library.example/event/knit#w${i}` })),
      listed("own", "Yoga", 2, { url: "https://library.example/calendar/#yoga" }),
    ];
    site.respond = (url) => (url.includes("/event/knit") ? { status: 200, body: eventPage("Knitting Circle", 1, "Bring yarn.") } : { status: 200, body: "<html>List</html>" });
    const dir = setup(listings, { library: { status: "ok", enrich: true, url: "https://library.example/calendar" } });
    const { calendar, log } = await run({ dir, hours: 48 });
    assert.deepEqual(log.map((r) => r.path), ["/event/knit"]); // once in two days
    for (let i = 0; i < 6; i++) assert.equal(calendar.get("k" + i).description, "Bring yarn.");
    assert.equal(calendar.get("k0").url, "https://library.example/event/knit#w0");
  }),
);

test(
  "reader: a wall clock that jumps forward or runs fast never buys more than a day's budget a day (low a)",
  withClock(async () => {
    const listings = many("main", "library.example", 100);
    site.respond = answerEvents(listings);
    const settings = { main: { status: "ok", enrich: { pages: 10, per_day: 10 } } };
    // A jump of 25 hours after the day's budget is spent, in one process.
    const dir = setup(listings, settings);
    const calendar = createCalendar({ dir, site: SITE, collect: false, sleep: fakeSleep, monotonic, startWait: 0 });
    const passes = async (hours) => {
      for (let i = 0; i < hours * 4; i++) {
        await calendar.refresh();
        clock.now += 15 * MINUTE;
      }
    };
    site.log = [];
    const started = clock.now;
    await passes(3);
    assert.equal(site.log.length, 10);
    clock.skew += 25 * HOUR;
    await passes(3);
    assert.equal(site.log.length, 10); // the wall clock says a new day; this process's own clock says not yet
    await passes(19);
    assert.ok(site.log.length > 10 && site.log.length <= 20, String(site.log.length));
    assert.ok(site.log[10].m >= site.log[0].m + DAY, String((site.log[10].m - started) / HOUR));
    // A wall clock running five times too fast, for a day.
    clock.skew = 0;
    const fast = setup(listings, settings, tmp());
    const { log } = await run({ dir: fast, hours: 24, onPass: () => (clock.skew += HOUR) });
    assert.ok(mostReal(log, DAY) <= 10, String(mostReal(log, DAY)));
    assert.ok(log.length >= 10);
  }),
);

test(
  "reader: tightening enrich in the sources file counts at once (low c)",
  withClock(async () => {
    const listings = many("main", "library.example", 50);
    site.respond = answerEvents(listings);
    const dir = setup(listings, { main: { status: "ok", enrich: { pages: 10, pause: 10, per_day: 300 } } });
    const sourcesFile = path.join(dir, "sources.json");
    const file = (enrich) =>
      fs.writeFileSync(sourcesFile, JSON.stringify({ main: { name: "Riverton Library", type: "ics", feed: "https://library.example/f.ics", ...(enrich === undefined ? {} : { enrich }) } }));
    file({ pages: 1, pause: 600 });
    const { log } = await run({ dir, hours: 2, more: { sourcesFile } });
    assert.ok(log.length >= 6 && log.length <= 8, String(log.length));
    assert.ok(shortestPause(log) >= 600000);
    file(undefined);
    assert.equal((await run({ dir, hours: 1, more: { sourcesFile } })).log.length, 0);
  }),
);

test("reader: the member link reader keeps every site's hold and pace (low b)", async () => {
  const dir = setup([listed("a", "Art Club", 3)], { library: { status: "ok", enrich: true } });
  const waits = [];
  const calendar = createCalendar({
    dir,
    site: SITE,
    collect: false,
    startWait: 0,
    getAccount: (t) => (t === "tok-ana-0000000000" ? { name: "Ana", emailVerified: true } : null),
    sleep: async (ms) => waits.push(ms),
    alarm: () => new Promise(() => {}), // the deadline: see the A-M2 test
  });
  calendar.state.host_holds["held.example"] = { status: 403, at: new Date().toISOString(), reason: "x" };
  calendar.state.page_hosts["busy.example"] = { times: [Date.now() - MINUTE], last_end: Date.now() - MINUTE, failures: 2, retry_at: Date.now() + HOUR };
  site.respond = () => ({ status: 200, body: eventPage("Art Club", 3, "Paint with us.") });
  site.log = [];
  const api = http.createServer(async (req, res) => {
    if (!(await calendar.handle(req, res))) res.writeHead(404).end();
  });
  await new Promise((done) => api.listen(0, "127.0.0.1", done));
  const ask = async (url) => {
    const r = await fetch(`http://127.0.0.1:${api.address().port}/public/calendar/extract`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer tok-ana-0000000000" },
      body: JSON.stringify({ url }),
    });
    return { status: r.status, body: await r.json() };
  };
  try {
    const held = await ask("https://held.example/event/1");
    assert.equal(held.status, 409);
    assert.match(held.body.error, /held\.example has asked us not to read its pages \(it answered HTTP 403\)/);
    const busy = await ask("https://busy.example/event/1");
    assert.equal(busy.status, 503);
    assert.match(busy.body.error, /Try again in about 60 minutes/);
    assert.equal(site.log.length, 0); // nothing was sent to either
    // Two links on one site: the second waits for the pause.
    assert.equal((await ask("https://library.example/event/a")).status, 200);
    assert.equal((await ask("https://library.example/event/b")).status, 200);
    assert.equal(site.log.length, 2);
    assert.ok(waits.some((w) => w > 9000 && w <= 10000), JSON.stringify(waits));
    // The site's 15-minute budget spent: the member is told when to try again.
    for (const p of ["c", "d", "e"]) await ask("https://library.example/event/" + p);
    const later = await ask("https://library.example/event/f");
    assert.equal(later.status, 429);
    assert.match(later.body.error, /We read library\.example a short while ago .* Try again in about 1\d minutes/);
    assert.equal(site.log.length, 5);
  } finally {
    api.close();
    site.respond = null;
  }
});

// A member's link, as `POST extract` reads it, without a network: { status,
// error, events, at (the test clock when answered) }. Member `n` has their
// own token and address (each may ask 15 times a day).
const members = (t) => (/^tok-member-\d+-0000000000$/.test(t) ? { name: "Member", emailVerified: true } : null);
function askLink(calendar, url, n = 0) {
  return new Promise((resolve) => {
    const req = new (require("node:events").EventEmitter)();
    Object.assign(req, {
      method: "POST",
      url: "/public/calendar/extract",
      headers: { authorization: `Bearer tok-member-${n}-0000000000`, "content-type": "application/json", origin: SITE.base_url },
      socket: { remoteAddress: "198.51.100." + (n % 250) },
    });
    const res = {
      status: 0,
      writeHead(status) {
        this.status = status;
        return this;
      },
      setHeader() {},
      end(body) {
        let b = {};
        try {
          b = JSON.parse(body);
        } catch {}
        resolve({ status: this.status, error: b.error, events: b.events, at: clock.now });
      },
    };
    calendar.handle(req, res);
    setImmediate(() => {
      req.emit("data", Buffer.from(JSON.stringify({ url })));
      req.emit("end");
    });
  });
}
const never = () => new Promise(() => {});

test(
  "reader: a member's link refused holds members' links to that site only, and only for a while (A-M1)",
  withClock(async () => {
    const listings = many("main", "library.example", 40);
    const pagesOf = answerEvents(listings);
    site.respond = (url) => {
      const { hostname, pathname } = new URL(url);
      if (pathname.startsWith("/private")) return { status: 403, body: "No." };
      if (hostname === "tickets.example") return { status: 401, body: "Log in." };
      if (hostname === "busy.example") return pathname === "/later" ? { status: 429, headers: { "retry-after": "120" } } : { status: 429 };
      return pagesOf(url) || { status: 200, body: eventPage("Art Club", 3, "Paint with us.") };
    };
    const dir = setup(listings, { main: { status: "ok", enrich: true } });
    const calendar = createCalendar({ dir, site: SITE, collect: false, sleep: fakeSleep, monotonic, startWait: 0, getAccount: members, alarm: never });
    const passes = async (hours) => {
      for (let i = 0; i < hours * 4; i++) {
        await calendar.refresh();
        clock.now += 15 * MINUTE;
      }
    };
    site.log = [];
    // 403 on a private part of the source's own site.
    const refused = await askLink(calendar, "https://library.example/private/admin", 1);
    assert.equal(refused.status, 400);
    assert.match(refused.error, /HTTP 403/);
    assert.equal(calendar.state.host_holds["library.example"], undefined);
    const hold = calendar.state.link_holds["library.example"];
    assert.equal(hold.status, 403);
    assert.equal(hold.until - Date.parse(hold.at), DAY);
    // Members' links to that site wait (nothing is sent) ...
    clock.now += MINUTE;
    const sent = site.log.length;
    const again = await askLink(calendar, "https://library.example/event/main-3", 2);
    assert.equal(again.status, 409);
    assert.match(again.error, /library\.example refused a link read for a member .*HTTP 403.* about 24 hours/);
    assert.equal(site.log.length, sent);
    // ... while its event pages are read as before: the day's budget.
    await passes(24);
    const sourcePages = site.log.filter((r) => r.path.startsWith("/event/main-")).length;
    assert.equal(sourcePages, 40, String(sourcePages));
    // After a day, members' links to it are read again.
    const after = await askLink(calendar, "https://library.example/event/main-3", 3);
    assert.equal(after.status, 200);
    assert.equal(calendar.state.link_holds["library.example"], undefined);
    // A site no source uses (the review's held-for-good case): a day.
    assert.equal((await askLink(calendar, "https://tickets.example/e/1", 4)).status, 400);
    assert.equal((await askLink(calendar, "https://tickets.example/e/2", 5)).status, 409);
    clock.now += DAY + MINUTE;
    const before = site.log.length;
    assert.equal((await askLink(calendar, "https://tickets.example/e/3", 6)).status, 400); // asked again
    assert.equal(site.log.length, before + 1);
    // 429: as long as the site asks, or an hour.
    await askLink(calendar, "https://busy.example/later", 7);
    let h = calendar.state.link_holds["busy.example"];
    assert.equal(h.until - Date.parse(h.at), 120000);
    clock.now += 3 * MINUTE;
    await askLink(calendar, "https://busy.example/e", 8);
    h = calendar.state.link_holds["busy.example"];
    assert.equal(h.until - Date.parse(h.at), HOUR);
    assert.equal(calendar.state.page_hosts["busy.example"].retry_at ?? null, null);
    // None of it is a hold of the reader's.
    assert.deepEqual(Object.keys(calendar.state.host_holds), []);
    // A hold an earlier version set for a member's link ends too.
    const old = setup(listings, { main: { status: "ok", enrich: true } });
    const first = createCalendar({ dir: old, site: SITE, collect: false, startWait: 0 });
    first.state.host_holds["tickets.example"] = { status: 401, at: new Date(Date.now() - 2 * DAY).toISOString(), source: "link", url: "https://tickets.example/e/1" };
    first.state.host_holds["held.example"] = { status: 403, at: new Date(Date.now() - 2 * DAY).toISOString(), source: "main", url: "https://held.example/e" };
    await first.refresh({ enrich: false });
    const second = createCalendar({ dir: old, site: SITE, collect: false, sleep: fakeSleep, monotonic, startWait: 0, getAccount: members, alarm: never });
    assert.deepEqual(Object.keys(second.state.host_holds), ["held.example"]);
    assert.equal(second.state.link_holds["tickets.example"].status, 401);
    assert.equal((await askLink(second, "https://tickets.example/e/4", 9)).status, 400); // asked: the day is over
    assert.equal((await askLink(second, "https://held.example/e/5", 10)).status, 409); // the reader's own hold stands
  }),
);

// A clock for requests that take time: every wait, deadline and answer is
// an event on the test clock, run in order.
function timeline() {
  const queue = [];
  let n = 0;
  const at = (t, fn) => queue.push({ t, n: n++, fn });
  const sleep = (ms) => new Promise((done) => at(clock.now + Math.max(0, ms), done));
  // fetchPage on the timeline: `answer(url)` is { latency, redirect } or
  // { latency, status, body } or { hang: true } (given up after 30 s).
  const log = [];
  const fetchPage = (url, { follow } = {}) =>
    new Promise((resolve, reject) => {
      const r = answer(url);
      log.push({ m: clock.now, url });
      if (r.hang)
        return at(clock.now + 30000, () => reject(Object.assign(new Error("The organizer’s site did not respond."), { reason: "timeout" })));
      at(clock.now + (r.latency ?? 400), () => {
        if (r.redirect && follow === false) resolve({ status: 302, redirect: new URL(r.redirect, url).href, url, body: "" });
        else if (r.status && r.status !== 200) reject(Object.assign(new Error("HTTP " + r.status), { sourceStatus: r.status }));
        else resolve({ status: 200, url, body: r.body || "<p>An event.</p>" });
      });
    });
  let answer = () => ({});
  // Time moves on only when nothing else can run: a few turns of the event
  // loop first (the reader yields one between a fetch and its parse).
  async function settle() {
    for (;;) {
      for (let k = 0; k < 4; k++) await new Promise((done) => setImmediate(done));
      if (!queue.length) return;
      queue.sort((a, b) => a.t - b.t || a.n - b.n);
      const next = queue.shift();
      clock.now = Math.max(clock.now, next.t);
      next.fn();
    }
  }
  return { sleep, fetchPage, log, settle, answers: (fn) => (answer = fn) };
}

test(
  "reader: a member has an answer within 20 seconds in all, however slow the site and however many wait (A-M2)",
  withClock(async () => {
    const line = timeline();
    const dir = setup([listed("a", "Art Club", 3)], { library: { status: "ok", enrich: true } });
    const calendar = createCalendar({ dir, site: SITE, collect: false, startWait: 0, getAccount: members, monotonic, sleep: line.sleep, fetchPage: line.fetchPage });
    // Six members at once, each link redirecting three times, each hop
    // answered after 19 seconds (the review's case: each waited 135 s).
    line.answers((url) => {
      const m = url.match(/\/r(\d)-(\d)$/);
      return m && +m[2] < 3 ? { latency: 19000, redirect: `/r${m[1]}-${+m[2] + 1}` } : { hang: true };
    });
    let t0 = clock.now;
    let asks = Array.from({ length: 6 }, (_, k) => askLink(calendar, `https://riverton.example/r${k}-0`, k));
    await line.settle();
    let answers = await Promise.all(asks);
    for (const a of answers) assert.ok(a.at - t0 <= 20000, `${(a.at - t0) / 1000} s`);
    // The first redirect came after 19 s; the next request would have to
    // wait for the pause: everyone is told when to try again.
    assert.deepEqual(answers.map((a) => a.status), [429, 429, 429, 429, 429, 429]);
    for (const a of answers) assert.match(a.error, /We read riverton\.example a short while ago/);
    assert.equal(line.log.length, 1); // one request; nothing sent for an answered member
    // A site that hangs: the member whose request is out is told it did not
    // answer; the others that it is busy; nothing more is sent.
    clock.now += HOUR;
    line.answers(() => ({ hang: true }));
    t0 = clock.now;
    asks = Array.from({ length: 4 }, (_, k) => askLink(calendar, `https://slow.example/e/${k}`, 10 + k));
    await line.settle();
    answers = await Promise.all(asks);
    for (const a of answers) assert.ok(a.at - t0 <= 20000, `${(a.at - t0) / 1000} s`);
    assert.deepEqual(answers.map((a) => a.status), [503, 429, 429, 429]);
    assert.match(answers[0].error, /slow\.example did not answer within 20 seconds/);
    assert.equal(line.log.length, 2);
    // A site that answers in good time: the page, as before.
    clock.now += HOUR;
    line.answers(() => ({ latency: 3000, body: eventPage("Art Club", 3, "Paint with us.") }));
    t0 = clock.now;
    const ok = askLink(calendar, "https://library.example/event/a", 20);
    await line.settle();
    const page = await ok;
    assert.equal(page.status, 200, page.error);
    assert.equal(page.events[0].title, "Art Club");
    assert.equal(page.at - t0, 3000);
  }),
);

test("reader: a member's link before the first pass keeps the sources' pace (A-L1)", async () => {
  for (const [label, status, file] of [
    ["status", { pages: 1, pause: 600, per_day: 10 }, true],
    ["sources file", true, { pages: 1, pause: 600, per_day: 10 }],
  ]) {
    const dir = setup([listed("a", "Art Club", 3)], { library: { status: "ok", enrich: status } });
    const sourcesFile = path.join(dir, "sources.json");
    fs.writeFileSync(sourcesFile, JSON.stringify({ library: { name: "Riverton Library", type: "ics", feed: "https://library.example/f.ics", enrich: file } }));
    await createCalendar({ dir, site: SITE, collect: false, sourcesFile }).refresh({ enrich: false });
    // A restart: the page pass has not run (it waits three minutes).
    const calendar = createCalendar({ dir, site: SITE, collect: false, sourcesFile, getAccount: members, sleep: async () => {}, alarm: never });
    site.respond = () => ({ status: 200, body: eventPage("Art Club", 3, "Paint with us.") });
    site.log = [];
    try {
      assert.equal((await askLink(calendar, "https://library.example/event/a", 1)).status, 200, label);
      const second = await askLink(calendar, "https://library.example/event/b", 2);
      assert.equal(second.status, 429, label);
      assert.match(second.error, /Try again in about 1[05] minutes/, label);
      assert.equal(site.log.length, 1, label);
    } finally {
      site.respond = null;
    }
  }
});

test(
  "reader: a page sent on to a site on hold waits as long as the hold stands (A-L4)",
  withClock(async () => {
    const listings = [listed("a", "Art Club", 5), listed("b", "Book Club", 6)];
    site.respond = (url) =>
      url.endsWith("/event/a") ? { status: 302, headers: { location: "https://held.example/art" } } : answerEvents(listings)(url);
    const dir = setup(listings, { library: { status: "ok", enrich: { reread_days: 1 } } });
    const first = createCalendar({ dir, site: SITE, collect: false, startWait: 0 });
    // The entire 72-hour observation must be inside the hold. Legacy holds
    // with no expiry are migrated to a 24-hour initial wait (tested below).
    first.state.host_holds["held.example"] = { status: 403, at: new Date().toISOString(), until: Date.now() + 4 * DAY, source: "other", url: "https://held.example/x" };
    await first.refresh({ enrich: false });
    let calendar;
    const { log } = await run({ dir, hours: 72, onPass: (c) => (calendar = c) });
    const tries = log.filter((r) => r.path === "/event/a");
    assert.equal(tries.length, 1, String(tries.length)); // not once a day
    assert.equal(log.filter((r) => r.host === "held.example").length, 0);
    assert.equal(calendar.state.enriched.a.error, "held");
    assert.equal(calendar.state.enriched.a.held_host, "held.example");
    assert.ok(log.filter((r) => r.path === "/event/b").length >= 2); // the rest goes on
    // The hold lifted: the page is read again.
    const p = planFor(listings, {
      statuses: { library: { status: "ok", enrich: true } },
      enriched: { a: calendar.state.enriched.a },
      now: Date.now(),
    });
    assert.ok(urls(p).includes("a"));
    assert.ok(!urls(planFor(listings, { statuses: { library: { status: "ok", enrich: true } }, enriched: { a: calendar.state.enriched.a }, hostHolds: { "held.example": {} }, now: Date.now() })).includes("a"));
  }),
);

test(
  "reader: legacy holds without an expiry get the initial 24 hour wait",
  withClock(async () => {
    const listings = [listed("a", "Art Club", 5)];
    const dir = setup(listings, { library: { status: "ok", enrich: true } });
    const initial = createCalendar({ dir, site: SITE, collect: false, startWait: 0 });
    const now = Date.now();
    initial.state.host_holds["held.example"] = { status: 403, at: new Date(now).toISOString(), source: "other", url: "https://held.example/x" };
    await initial.refresh({ enrich: false });
    const next = createCalendar({ dir, site: SITE, collect: false, startWait: 0 });
    assert.equal(next.state.host_holds["held.example"].until, now + DAY);
  }),
);

test("plan: the sites of one family take turns, the one asked longest ago first (A-L3)", () => {
  // b0 has fifty pages never read, all sooner than b1's five.
  const listings = [
    ...Array.from({ length: 50 }, (_, i) => ev("a" + i, "Program a" + i, 1 + (i % 3), { url: `https://b0.library.example/e/a${i}` })),
    ...Array.from({ length: 5 }, (_, i) => ev("b" + i, "Program b" + i, 30 + i, { url: `https://b1.library.example/e/b${i}` })),
  ];
  const one = { library: { status: "ok", enrich: { pages: 1 } } };
  const offered = (enriched = {}) => planFor(listings, { statuses: one, enriched }).families[0].pages.map((p) => p.host.slice(0, 2));
  assert.deepEqual(offered(), ["b0", "b1", "b0"]);
  // b1 asked more recently than b0: b0 first.
  assert.deepEqual(offered({ a0: read(listings[0], 3), b0: read(listings[50], 2) }), ["b0", "b1", "b0"]);
  // b0 asked more recently: b1 first.
  assert.deepEqual(offered({ a0: read(listings[0], 2), b0: read(listings[50], 3) }), ["b1", "b0", "b1"]);
  // Without b1's pages, b0's soonest first, as before.
  assert.deepEqual(planFor(listings.slice(0, 50), { statuses: one }).families[0].pages.map((p) => p.url.split("/").pop()), ["a0", "a12", "a15"]);
});

test(
  "reader: one site's many pages never starve another site of its family (A-L3)",
  withClock(async () => {
    const listings = [
      ...many("big", "b0.library.example", 200),
      ...many("small", "b1.library.example", 6).map((e, i) => ({ ...e, date: soon(40 + i) })),
    ];
    site.respond = answerEvents(listings);
    const dir = setup(listings, {
      big: { status: "ok", enrich: { pages: 1, per_day: 10 } },
      small: { status: "ok", enrich: { pages: 1, per_day: 10 } },
    });
    const { log } = await run({ dir, hours: 24 });
    const small = log.filter((r) => r.host === "b1.library.example").length;
    assert.equal(log.length, 10);
    assert.ok(small >= 4, String(small));
  }),
);

test("merge: a listing title that says in other words that the event is off stays (A-L5)", () => {
  const entry = (title) => ({ data: { date: soon(3), title, description: "Songs and stories." } });
  const listing = (title, more = {}) => ({ title, date: soon(3), ...more });
  for (const own of ["No Storytime Today", "Storytime (CANCELADO)", "Storytime *CXL*", "Storytime - CLOSED for holiday", "Storytime: Moved Indoors", "Storytime - Postponed Due to Weather", "Storytime SUSPENDIDA"])
    assert.equal(pages.merge(listing(own), entry("Family Storytime")).values.title, undefined, own);
  // A postponed or canceled listing keeps its title whatever it says.
  assert.equal(pages.merge(listing("Storytime", { status: "postponed" }), entry("Family Storytime")).values.title, undefined);
  assert.equal(pages.merge(listing("Storytime", { status: "canceled" }), entry("Family Storytime")).values.title, undefined);
  // Since pass 4 every stated title stays (H2), these too.
  assert.equal(pages.merge(listing("STORYTIME"), entry("Family Storytime with Ms. Ana")).values.title, undefined);
  assert.equal(pages.merge(listing("Storytime CLOSED"), entry("Storytime: closed for the holiday")).values.title, undefined);
  assert.equal(pages.merge(listing("Not Your Average Book Club"), entry("Not Your Average Book Club (Adults)")).values.title, undefined);
});

test("state: a crash in the middle of a write never loses the saved state (low e)", async () => {
  const dir = setup([listed("a", "Art Club", 3)], { library: { status: "ok", enrich: true } });
  const first = createCalendar({ dir, site: SITE, collect: false });
  await first.refresh({ enrich: false });
  first.state.page_hosts["library.example"] = { times: [Date.now()], last_end: Date.now() };
  await first.refresh({ enrich: false }); // saved
  // A half-written temporary file left by a crash is never read.
  fs.writeFileSync(path.join(dir, "calendar.json.tmp"), '{"events": {}, "page_hosts": {');
  const second = createCalendar({ dir, site: SITE, collect: false });
  assert.equal(second.state.page_hosts["library.example"].times.length, 1);
  // A write that dies half way: the last whole state stays.
  const write = fs.writeFileSync;
  fs.writeFileSync = (file, data, ...rest) => {
    if (String(file).endsWith(".tmp")) {
      write(file, String(data).slice(0, 20), ...rest);
      throw new Error("killed");
    }
    return write(file, data, ...rest);
  };
  try {
    second.state.page_hosts["library.example"].times.push(Date.now() + 1);
    await assert.rejects(second.refresh({ enrich: false }));
  } finally {
    fs.writeFileSync = write;
  }
  const third = createCalendar({ dir, site: SITE, collect: false });
  assert.equal(third.state.page_hosts["library.example"].times.length, 1);
});

// ------------------------------------------------------------ reader behaviour kept from before
const fake = (fn) => ({ fetchPage: fn, sleep: async () => {}, startWait: 0 });

test("reader: a page without event data gives a description only; a site-wide summary is refused", async () => {
  const dir = setup(
    [listed("a", "Art Club", 1), listed("b", "Book Club", 2), listed("c", "Chess Club", 3, { description: "Bring a board." })],
    { library: { status: "ok", enrich: { pages: 10 } } },
  );
  const general = '<html><head><meta property="og:description" content="Riverton Public Library: books, programs and more for everyone."></head></html>';
  const own = '<html><head><meta property="og:description" content="Paint and draw with friends; all supplies are provided free."></head></html>';
  const calendar = createCalendar({ dir, site: SITE, collect: false, ...fake(async (url) => ({ url, body: url.endsWith("/c") ? own : general })) });
  await calendar.refresh();
  assert.equal(calendar.get("a").description, "");
  assert.equal(calendar.get("b").description, "");
  assert.equal(calendar.get("c").description, "Bring a board.");
  assert.equal(calendar.get("c").time, "10:00");
});

test("reader: page values do not wipe listing values; a series page leaves each date alone", async () => {
  const dir = setup(
    [
      listed("s1", "Knitting Circle", 1, { url: "https://library.example/event/knit", audience: "Adults", time: "6:00pm" }),
      listed("s2", "Knitting Circle", 8, { url: "https://library.example/event/knit", audience: "Adults", time: "6:00pm" }),
    ],
    { library: { status: "ok", enrich: true } },
  );
  let calls = 0;
  const calendar = createCalendar({
    dir,
    site: SITE,
    collect: false,
    ...fake(async (url) => {
      calls++;
      return { url, body: eventPage("Knitting Circle", 1, "Bring yarn and needles.", { startDate: `${soon(1)}T19:00:00-06:00` }) };
    }),
  });
  await calendar.refresh();
  assert.equal(calls, 1);
  const first = calendar.get("s1"),
    later = calendar.get("s2");
  assert.equal(first.audience, "Adults");
  assert.equal(first.time, "18:00"); // the listing's stated time stays (pass 4, H2)
  assert.equal(later.time, "18:00");
  assert.equal(later.date, soon(8));
  assert.equal(later.description, "Bring yarn and needles.");
  assert.deepEqual(later.tags, ["crafts"]);
});

test("reader: a slow page pass never holds back the listing", async () => {
  const dir = setup([listed("a", "Art Club", 1), listed("b", "Book Club", 2)], { library: { status: "ok", enrich: { pause: 600 } } });
  let release;
  const waiting = new Promise((done) => (release = done));
  let asleep = false;
  const calendar = createCalendar({
    dir,
    site: SITE,
    collect: false,
    startWait: 0,
    sleep: async () => {
      asleep = true;
      await waiting;
    },
    fetchPage: async (url) => ({ url, body: eventPage(url.endsWith("/a") ? "Art Club" : "Book Club", url.endsWith("/a") ? 1 : 2, "Bring a friend.") }),
  });
  const first = calendar.refresh();
  while (!asleep) await new Promise((done) => setImmediate(done));
  fs.writeFileSync(path.join(dir, "pipeline-events.json"), JSON.stringify([listed("a", "Art Club", 1), listed("b", "Book Club", 2), listed("n", "New Event", 3)]));
  await calendar.refresh({ enrich: false });
  assert.equal(calendar.get("n").title, "New Event");
  const second = calendar.refresh();
  release();
  await Promise.all([first, second]);
  assert.equal(calendar.get("b").description, "Bring a friend.");
});

test("reader: a room on the page means indoors, unless the event's own words say online", async () => {
  const dir = setup([listed("a", "Knitting Circle", 1), listed("b", "Chess Club", 2)], { library: { status: "ok", enrich: true } });
  const page = (name, days, description) =>
    eventPage(name, days, description).replace("<main>Event</main>", '<main><div class="lc-event"><div class="lc-event__room">Room B</div></div></main>');
  const calendar = createCalendar({
    dir,
    site: SITE,
    collect: false,
    ...fake(async (url) =>
      url.endsWith("/a") ? { url, body: page("Knitting Circle", 1, "This program will be held on Zoom.") } : { url, body: page("Chess Club", 2, "Boards provided.") },
    ),
  });
  await calendar.refresh();
  const knit = calendar.get("a"),
    chess = calendar.get("b");
  assert.equal(knit.setting, "online");
  assert.ok(knit.from_description.includes("setting"));
  assert.equal(chess.setting, "indoors");
  assert.equal((chess.from_description || []).includes("setting"), false);
});

// ------------------------------------------------------------ pass 4
const sources = require("../server/calendar/sources");
const shell = (title, inner = "", head = "") => `<html><head><title>${title}</title>${head}</head><body>${inner}</body></html>`;
const as200 = (body, headers = {}) => ({ status: 200, headers, body });
const words = (n) => Array.from({ length: n }, (_, i) => `Neighbours gather by the river for songs and stories, part ${i}.`).join(" ");

test("bot checks: the header alone, or a whole interstitial title with challenge markup or wording; real pages read normally (H1a, pass 5)", () => {
  const { challengeOf } = sources;
  const at = (body, url = "https://riverton-arts.example/e/1", headers = {}) => challengeOf({ status: 200, headers, body, url });
  // The header is enough on its own, whatever the page says.
  assert.match(challengeOf(as200(eventPage("Art Club", 3, "Paint."), { "cf-mitigated": "challenge" })), /cf-mitigated/);
  assert.equal(challengeOf(as200(shell("Art Club", "<p>Paint.</p>"), { "cf-mitigated": "" })), "");
  // A whole interstitial title with challenge wording or a challenge
  // platform's markup, on a page that says little.
  for (const t of ["Just a moment...", "Attention Required! | Cloudflare", "Access denied", "Verifying you are human", "Are you a robot?", "Security check", "Pardon Our Interruption", "Request blocked", "Bot verification", "Please verify you are a human"])
    assert.match(at(shell(t, "<p>Why have I been blocked? Please complete the security check.</p>")), /^title .* with challenge wording$/, t);
  for (const head of ['<script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1"></script>', '<script>window._cf_chl_opt={cType:"managed"}</script>', '<script src="https://ct.captcha-delivery.com/c.js"></script>', '<div id="px-captcha"></div>'])
    assert.match(at(shell("Just a moment...", "<p>One moment.</p>", head)), /with challenge markup$/, head);
  // DataDome titles its page with the site's host name only.
  assert.match(at(shell("riverton-arts.example", "<p>Please enable JS and disable any ad blocker</p>", '<script src="https://ct.captcha-delivery.com/c.js"></script>')), /challenge markup/);
  assert.equal(at(shell("Riverton Arts", "<p>Please enable JS.</p>", '<script src="https://ct.captcha-delivery.com/c.js"></script>')), "");
  assert.equal(at(shell("riverton-arts.example", "<h1>Holiday Concert</h1><p>Main Hall, 7 pm.</p>")), "");
  // Never: the title alone, a title that goes on with other words, a form's
  // captcha widget, wording or markup without the title, much text, or
  // event data. The review's twelve short real pages all read normally.
  const nav = '<nav><a href="/">Home</a> <a href="/events">Events</a> <a href="/visit">Visit</a></nav>';
  const form = (widget) => `<form action="/rsvp"><input name="n"><input name="e">${widget}<button>RSVP</button></form>`;
  const concert = "<h1>Holiday Concert</h1><p>Saturday, December 13, 7 pm. Main Hall. Free; RSVP below.</p>";
  const real = [
    shell("Holiday Concert | Riverton Arts", nav + concert + form('<div class="g-recaptcha" data-sitekey="x"></div>')),
    shell("Holiday Concert | Riverton Arts", nav + concert + form('<div class="cf-turnstile" data-sitekey="x"></div>')),
    shell("Holiday Concert | Riverton Arts", nav + concert + `<p>${words(10)}</p>` + form('<div class="h-captcha"></div>')),
    shell("Holiday Concert | Riverton Arts", nav + concert + '<script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1"></script>'),
    shell("Holiday Concert | Riverton Arts", nav + concert + '<img src="/cdn-cgi/challenge-platform/h/g/cmg/1" alt="">'),
    shell("Just a Moment", "<h1>Just a Moment</h1><p>A comedy in one act. Dec 13, 7 pm. Tickets $10.</p>"),
    shell("Just a Moment | Riverton Players", "<h1>Just a Moment</h1><p>A comedy in one act.</p>" + form('<div class="g-recaptcha"></div>')),
    shell("Are You a Robot? Coding for Kids | Library", "<h1>Are You a Robot? Coding for Kids</h1><p>Ages 8-12. Build a robot.</p>"),
    shell("Access Denied: Escape Room", "<h1>Access Denied: Escape Room</h1><p>Teens solve puzzles to escape.</p>"),
    shell("Security Check: Protect Your Accounts", "<h1>Security Check</h1><p>A talk on safe passwords.</p>" + form('<div class="g-recaptcha"></div>')),
    shell("Bread Workshop | Riverton Arts", "<h1>Bread Workshop</h1><p>Learn to knead: press and hold the dough, fold and turn.</p>"),
    ld({ "@type": "Event", name: "Holiday Concert", startDate: `${soon(13)}T19:00` }).replace("<main>", "<title>Holiday Concert</title><main>" + form('<div class="g-recaptcha"></div>')),
  ];
  real.forEach((body, i) => assert.equal(at(body), "", `real page ${i}`));
  assert.equal(at(shell("Just a moment...", "<p>Back in a moment.</p>")), ""); // the title alone
  assert.equal(at(shell("Holiday Concert", "<p>Verifying you are human.</p>", '<script src="https://ct.captcha-delivery.com/c.js"></script>')), ""); // no interstitial title
  assert.equal(at(shell("Just a moment...", `<p>${words(60)} Verifying you are human.</p>`)), ""); // much text
  assert.equal(at(ld({ "@type": "Event", name: "Just a moment...", startDate: `${soon(3)}T19:00:00-06:00` }).replace("<html>", "<html><title>Just a moment...</title>")), "");
});

test("page about the event: its title, a heading or its data names the event (H1b)", () => {
  const { namesEvent } = sources;
  const title = "Jim Sample: The Funny Tour";
  // A venue's page for the show: passes.
  assert.equal(namesEvent(shell("Jim Sample | Riverton Theater", "<p>Tickets.</p>"), title), true);
  assert.equal(namesEvent(shell("Riverton Theater", "<h1>The Funny Tour</h1>"), title), true);
  assert.equal(namesEvent(`<html><head><meta property="og:title" content="Jim Sample live"></head></html>`, title), true);
  assert.equal(namesEvent(`<script type="application/ld+json">${JSON.stringify({ "@type": "WebPage", name: "Jim Sample - The Funny Tour" })}</script>`, title), true);
  // Not: a home page, a "page not found" that answered 200, a sign-in page, a
  // bot check, or a page naming only one of the four words.
  for (const page of [
    shell("Riverton Theater | Home", "<h1>Welcome to the Riverton Theater</h1><p>Comedy, music and film all year.</p>"),
    shell("Page not found | Riverton Theater", "<h1>Sorry, we could not find that page</h1>"),
    shell("Sign in | Riverton Tickets", "<h1>Sign in to your account</h1>"),
    shell("Just a moment...", "<p>Verifying you are human.</p>"),
    shell("Jim's Diner", "<h1>Jim's Diner</h1>"),
  ])
    assert.equal(namesEvent(page, title), false, page.slice(0, 60));
  // The measure: half the distinctive words of the title, and at least two
  // (one for a title with one); small words and numbers do not count.
  assert.equal(namesEvent(shell("Funny Tour tickets"), title), true); // 2 of 4
  assert.equal(namesEvent(shell("The Tour"), title), false); // 1 of 4
  assert.equal(namesEvent(shell("Bingo | Riverton Library"), "Bingo"), true);
  assert.equal(namesEvent(shell("Riverton Library"), "Bingo 2026"), false);
  assert.equal(namesEvent(shell("Anything"), "The 2026"), false); // no distinctive word: never about it
});

test("reader: a bot check answered 200 is a refusal: nothing kept, its family held, saved, shown (H1a)", async () => {
  const listings = [0, 1, 2, 3].map((i) => listed("c" + i, "Program " + ["Alder", "Birch", "Cedar", "Dogwood"][i], 1 + i, { url: `https://www.theater.example/e/${i}` }));
  listings.push(listed("o1", "Opening Night", 5, { url: "https://tickets.theater.example/e/9", source_key: "box", source: "box" }));
  const dir = setup(listings, { library: { status: "ok", enrich: true }, box: { status: "ok", enrich: true } });
  let n = 0;
  const asked = [];
  const options = {
    getAccount: members, alarm: never,
    ...fake(async (url) => {
      asked.push(url);
      return { status: 200, url, headers: {}, body: shell("Just a moment...", `<p>Verifying you are human. www.theater.example needs to review the security of your connection (reference ${(++n * 7919).toString(16)}).</p>`) };
    }),
  };
  const calendar = createCalendar({ dir, site: SITE, collect: false, ...options });
  await calendar.refresh();
  assert.equal(asked.length, 1); // the first answer held the family
  for (const e of listings) assert.equal(calendar.get(e.id).description, "", e.id);
  const held = Object.keys(calendar.state.host_holds);
  assert.equal(held.length, 1); // under the host that answered, the first asked
  assert.match(held[0], /^(tickets\.)?theater\.example$/); // (hosts are kept without "www.")
  assert.equal(calendar.state.enriched[held[0].startsWith("tickets") ? "o1" : "c0"].error, "http-403");
  const hold = calendar.state.host_holds[held[0]];
  assert.equal(hold.status, 403);
  assert.match(hold.challenge, /^title "Just a moment/);
  assert.match(hold.reason, /bot check/);
  // Saved: a new process asks nothing there either, nor of its sibling.
  const again = createCalendar({ dir, site: SITE, collect: false, ...options });
  for (const id of Object.keys(again.state.enriched)) again.state.enriched[id].attempted_at = new Date(Date.now() - 2 * DAY).toISOString();
  await again.refresh();
  assert.equal(asked.length, 1);
  // A member's link to the family: held, and nothing is sent.
  const answer = await askLink(again, "https://box.theater.example/e/10");
  assert.equal(answer.status, 409);
  assert.match(answer.error, /box\.theater\.example belongs to the same site as (tickets\.)?theater\.example.*bot check/);
  assert.equal(asked.length, 1);
});

test("reader: a member's link that meets a bot check holds members' links to the family; sources go on (H1a, M3)", async () => {
  const dir = setup([listed("a", "Art Club", 3)], { library: { status: "ok", enrich: true } });
  const asked = [];
  const calendar = createCalendar({
    dir,
    site: SITE,
    collect: false,
    getAccount: members, alarm: never,
    ...fake(async (url) => {
      asked.push(url);
      return url.includes("riverton-tix") ? { status: 200, url, headers: { "cf-mitigated": "challenge" }, body: "<p>Hi</p>" } : { status: 200, url, body: eventPage("Art Club", 3, "Paint.") };
    }),
  });
  await calendar.refresh({ enrich: false });
  const first = await askLink(calendar, "https://a.riverton-tix.example/e/1");
  assert.equal(first.status, 400, first.error);
  assert.match(first.error, /bot check/);
  assert.equal(calendar.state.link_holds["a.riverton-tix.example"].challenge, "cf-mitigated: challenge");
  assert.deepEqual(Object.keys(calendar.state.host_holds), []);
  const second = await askLink(calendar, "https://b.riverton-tix.example/e/2", 1);
  assert.equal(second.status, 409);
  assert.match(second.error, /b\.riverton-tix\.example belongs to the same site as a\.riverton-tix\.example/);
  assert.equal(asked.length, 1);
  await calendar.refresh();
  assert.equal(calendar.get("a").description, "Paint.");
});

test("reader: a summary only from a page about the event; otherwise none, and no hold (H1b)", async () => {
  const listings = [listed("a", "Jim Sample: The Funny Tour", 2, { url: "https://theater.example/shows/jim" }), listed("b", "Quilt Circle", 3, { url: "https://library.example/q" }), listed("c", "Chess Club", 4, { url: "https://library.example/c" }), listed("d", "Bingo", 5, { url: "https://library.example/b" })];
  const dir = setup(listings, { library: { status: "ok", enrich: { pages: 10 } } });
  const og = (s) => `<meta property="og:description" content="${s}">`;
  const bodies = {
    "https://theater.example/shows/jim": shell("Jim Sample | Riverton Theater", "<h1>Jim Sample</h1>", og("An evening of stories from the road, with a new hour of jokes.")),
    "https://library.example/q": shell("Riverton Library | Home", "<h1>Welcome</h1>", og("Books, programs and help for every neighbour of Riverton.")),
    "https://library.example/c": shell("Page not found | Riverton Library", "<h1>Sorry, that page has moved</h1>", og("Find books, programs and help at the Riverton Library.")),
    "https://library.example/b": shell("Sign in | Riverton Library", "<h1>Sign in</h1>", og("Sign in with your library card to see your loans and holds.")),
  };
  const calendar = createCalendar({ dir, site: SITE, collect: false, ...fake(async (url) => ({ status: 200, url, body: bodies[url] })) });
  await calendar.refresh();
  assert.equal(calendar.get("a").description, "An evening of stories from the road, with a new hour of jokes.");
  for (const id of ["b", "c", "d"]) {
    assert.equal(calendar.get(id).description, "", id);
    assert.equal(calendar.state.enriched[id].error, "not-about", id);
  }
  assert.deepEqual(Object.keys(calendar.state.host_holds), []);
});

test("reader: a site-wide summary with a changing number or reference is still the site's general text (H1c)", async () => {
  const names = ["Alder Walk", "Birch Talk", "Cedar Craft"];
  const listings = names.map((t, i) => listed("g" + i, t, 1 + i, { url: `https://library.example/e/${i}` }));
  const dir = setup(listings, { library: { status: "ok", enrich: { pages: 10 } } });
  let n = 0;
  const calendar = createCalendar({
    dir,
    site: SITE,
    collect: false,
    ...fake(async (url) => {
      const i = +url.split("/").pop();
      n++;
      // The same sentence; only a number or an id-like reference changes.
      const tail = i === 1 ? `Visit 3f9a${n}c0de11b7e5d2` : `Visit ${n * 7919}`;
      return { status: 200, url, body: shell(`${names[i]} | Riverton Library`, `<h1>${names[i]}</h1>`, `<meta property="og:description" content="Riverton Library: books, programs and help for every neighbour. ${tail}.">`) };
    }),
  });
  await calendar.refresh();
  for (const e of listings) assert.equal(calendar.get(e.id).description, "", e.id);
  assert.deepEqual(listings.map((e) => calendar.state.enriched[e.id].error), ["generic", "generic", "generic"]);
  // A text that differs in words is not general text.
  const own = createCalendar({ dir: setup([listed("h", "Alder Walk", 2, { url: "https://parks.example/a" }), listed("i", "Birch Talk", 3, { url: "https://parks.example/b" })], { library: { status: "ok", enrich: { pages: 10 } } }), site: SITE, collect: false, ...fake(async (url) => ({ status: 200, url, body: shell(url.endsWith("a") ? "Alder Walk" : "Birch Talk", "", `<meta property="og:description" content="${url.endsWith("a") ? "A slow walk under the alders, 2 miles." : "A talk on birch bark canoes, 7 pm."}">`) })) });
  await own.refresh();
  assert.equal(own.get("h").description, "A slow walk under the alders, 2 miles.");
  assert.equal(own.get("i").description, "A talk on birch bark canoes, 7 pm.");
});

test("structured: only stated facts — no invented end, one cost for every offer, any offset converted, guesses marked (H2)", () => {
  const S = (event, html = (b) => b) => structured(html(ld({ "@type": "Event", name: "Riverton Gala", ...event })), "https://x.example/e", "America/Chicago");
  const day = soon(20);
  // No end unless the page states one.
  assert.equal(S({ startDate: `${day}T19:00:00-06:00` }).end_date, "");
  assert.equal(S({ startDate: `${day}T19:00:00-06:00`, endDate: `${soon(22)}T21:00:00-06:00` }).end_date, soon(22));
  // Cost from every offer.
  const cost = (prices, more = {}) => S({ startDate: `${day}T19:00:00-06:00`, offers: prices.map((p) => ({ price: p, priceCurrency: "USD" })), ...more }).cost;
  assert.equal(cost([0, 0]), "Free");
  assert.equal(cost([12, 12]), "USD 12");
  assert.equal(cost([10, 25]), "USD 10-25");
  assert.equal(cost([0, 15]), ""); // some free, some not: none
  assert.equal(cost([25, 0]), "");
  assert.equal(cost([], { isAccessibleForFree: true }), "Free");
  assert.equal(cost([5], { isAccessibleForFree: true }), "");
  assert.equal(sources.costOf([{ price: "10", priceCurrency: "USD" }, { price: "10", priceCurrency: "EUR" }]), "");
  assert.equal(sources.costOf([{ lowPrice: 8, highPrice: 20, priceCurrency: "USD" }]), "USD 8-20");
  // Any explicit offset is converted to the site's zone; none means local.
  for (const [start, time] of [[`${day}T19:00:00Z`, "13:00"], [`${day}T19:00:00+00:00`, "13:00"], [`${day}T19:00:00-05:00`, "18:00"], [`${day}T19:00:00-06:00`, "19:00"], [`${day}T19:00:00+0100`, "12:00"], [`${day}T19:00:00`, "19:00"]])
    assert.equal(S({ startDate: start }).time, time, start);
  // A guess from markup is marked as one; optional sign-up is not required.
  const lc = (reg) => (b) => b.replace("<main>", `<main><div class="lc-event"><div class="lc-event__registration">${reg}</div></div>`);
  const optional = S({ startDate: `${day}T15:00:00-06:00` }, lc("<a>Register for this event</a> (optional)"));
  assert.equal(optional.registration, "unknown");
  assert.equal(optional.registration_url, "https://x.example/e");
  for (const reg of ["Registration is encouraged but not required", "Registration recommended"]) assert.equal(S({ startDate: `${day}T15:00:00-06:00` }, lc(reg)).registration, "unknown", reg);
  const required = S({ startDate: `${day}T15:00:00-06:00` }, lc("<a>Register for this event</a>"));
  assert.equal(required.registration, "required");
  assert.deepEqual(required.derived, ["registration"]);
  assert.equal(S({ startDate: `${day}T15:00:00-06:00` }, lc("Waitlist only")).registration, "waitlist");
  const ages = S({ startDate: `${day}T15:00:00-06:00` }, lc("Registrants ages 18 and above"));
  assert.equal(ages.age_min, 18);
  assert.ok(ages.derived.includes("age_min"));
});

test("reader: the review's merge rows — what the listing states stays, the page fills what it left empty (H2)", async () => {
  const D = soon(3);
  const page = (x, html = (b) => b) => html(ld({ "@type": "Event", ...x }));
  const lc = (inner) => (b) => b.replace("<main>", `<main><div class="lc-event">${inner}</div>`);
  const rows = [
    { listing: { title: "Lantern Festival", end_date: soon(5), time: "10:00am" }, page: page({ name: "Lantern Festival", startDate: `${D}T10:00:00-06:00`, description: "Three days of lights and music on the green." }), want: { date: D, end_date: soon(5) } },
    { listing: { title: "Harbor Gala", time: "7:00pm", cost: "$15; members free" }, page: page({ name: "Harbor Gala", startDate: `${D}T19:00:00-06:00`, offers: [{ name: "Members", price: "0", priceCurrency: "USD" }, { name: "General", price: "15", priceCurrency: "USD" }] }), want: { cost: "$15; members free" } },
    { listing: { title: "Winter Revue", time: "7:00pm" }, page: page({ name: "Winter Revue", startDate: `${D}T19:00:00-06:00`, offers: [{ name: "Child under 3", price: 0 }, { name: "Adult", price: 25 }] }), want: { cost: "" } },
    { listing: { title: "Afternoon Tea", time: "1:00pm" }, page: page({ name: "Afternoon Tea", startDate: `${D}T19:00:00+00:00`, endDate: `${D}T20:00:00+00:00` }), want: { time: "13:00", end_time: "14:00" } },
    { listing: { title: "Toddler Songs", ages: ["Ages 3-5"], age_min: 3, age_max: 5 }, page: page({ name: "Toddler Songs", startDate: `${D}T10:00:00-06:00`, description: "Songs and stories. Older siblings ages 6-10 can help with the craft." }, lc('<div class="lc-event__age-groups"><a>Kids</a></div>')), want: { ages: ["Ages 3-5"], age_min: 3, age_max: 5 } },
    { listing: { title: "CANCELED: Plant Swap", status: "canceled" }, page: page({ name: "Plant Swap", startDate: `${D}T10:00:00-06:00`, eventStatus: "https://schema.org/EventScheduled" }), want: { title: "CANCELED: Plant Swap", status: "canceled" } },
    { listing: { title: "Plant Swap - Postponed to Spring" }, page: page({ name: "Plant Swap", startDate: `${D}T10:00:00-06:00` }), want: { title: "Plant Swap - Postponed to Spring" } },
    { listing: { title: "Story Walk - Rain Date Sunday" }, page: page({ name: "Story Walk", startDate: `${D}T10:00:00-06:00` }), want: { title: "Story Walk - Rain Date Sunday" } },
    { listing: { title: "Brick Builders", time: "3:00pm", registration: "drop-in" }, page: page({ name: "Brick Builders", startDate: `${D}T15:00:00-06:00` }, lc('<div class="lc-event__registration"><a>Register for this event</a> (optional)</div>')), want: { registration: "drop-in" } },
    { listing: { title: "Seed Swap", cost: "$5" }, page: page({ name: "Seed Swap", startDate: `${D}T10:00:00-06:00`, isAccessibleForFree: true }), want: { cost: "$5" } },
    { listing: { title: "Chess Night", location: "Riverton Library, Room B, 12 Elm St, Riverton" }, page: page({ name: "Chess Night", startDate: `${D}T10:00:00-06:00`, location: { "@type": "Place", name: "Library" } }), want: { location: "Riverton Library, Room B, 12 Elm St, Riverton" } },
    // And what the listing left empty, the page fills.
    { listing: { title: "Clay Studio", time: "", location: "", cost: "" }, page: page({ name: "Clay Studio", startDate: `${D}T18:30:00-06:00`, endDate: `${D}T20:00:00-06:00`, location: { "@type": "Place", name: "Riverton Arts Barn", address: "4 Mill Rd" }, offers: [{ price: 20, priceCurrency: "USD" }] }), want: { time: "18:30", end_time: "20:00", location: "Riverton Arts Barn, 4 Mill Rd", cost: "USD 20" } },
  ];
  const listings = rows.map((r, i) => listed("m" + i, r.listing.title, 3, { ...r.listing, url: `https://case${i}.example/e/${i}`, source_key: "s" + i, source: "s" + i, description: "", location: r.listing.location ?? "Riverton Public Library" }));
  if (!("location" in rows[11].listing)) throw new Error("row 11 needs its empty location");
  listings[11].location = "";
  const dir = setup(listings, Object.fromEntries(rows.map((r, i) => ["s" + i, { status: "ok", enrich: true }])));
  const bodies = new Map(listings.map((e, i) => [e.url, rows[i].page]));
  const calendar = createCalendar({ dir, site: SITE, collect: false, ...fake(async (url) => ({ status: 200, url, body: bodies.get(url) })) });
  await calendar.refresh();
  rows.forEach((r, i) => {
    const e = calendar.get("m" + i);
    assert.equal(calendar.state.enriched["m" + i].error, undefined, `row ${i} read`);
    for (const [k, v] of Object.entries(r.want)) {
      if (Array.isArray(v)) assert.deepEqual(e[k], v, `row ${i} ${k}`);
      else assert.equal(e[k] ?? "", v, `row ${i} ${k}`);
    }
  });
});

test("reader: at most two page reads in flight in the whole process; the others wait their turn (M1)", async () => {
  const listings = Array.from({ length: 12 }, (_, k) => many("f" + k, `site${k}.example`, 3)).flat();
  const dir = setup(listings, Object.fromEntries(Array.from({ length: 12 }, (_, k) => ["f" + k, { status: "ok", enrich: true }])));
  const pagesAt = answerEvents(listings);
  let inFlight = 0,
    peak = 0,
    calls = 0,
    early = 0;
  const calendar = createCalendar({
    dir,
    site: SITE,
    collect: false,
    ...fake(async (url) => {
      calls++;
      peak = Math.max(peak, ++inFlight);
      await new Promise((done) => setTimeout(done, 3));
      inFlight--;
      // The page is looked at only after a turn of the event loop (visitors
      // first): a setImmediate queued as the fetch ends has run by then.
      let turned = false;
      setImmediate(() => (turned = true));
      const body = pagesAt(url).body;
      return {
        status: 200,
        url,
        get body() {
          if (!turned) early++;
          return body;
        },
      };
    }),
  });
  await calendar.refresh();
  assert.equal(peak, 2);
  assert.equal(calls, 36);
  assert.equal(listings.filter((e) => calendar.get(e.id).description === "Bring a friend.").length, 36);
  assert.equal(early, 0);
});

test("reader: a member's link checked as fetchPage would before it takes a turn (L2)", async () => {
  const dir = setup([listed("a", "Art Club", 3)], { library: { status: "ok", enrich: true } });
  const asked = [];
  const make = (more = {}) =>
    createCalendar({ dir, site: SITE, collect: false, getAccount: members, alarm: never, ...fake(async (url) => (asked.push(url), { status: 200, url, body: eventPage("Art Club", 3, "Paint.") })), ...more });
  const calendar = make();
  for (const bad of ["http://riverton.example/e/1", "https://riverton.example:8443/e/1", "https://ann:secret@riverton.example/e/1", `https://riverton.example/${"a".repeat(2100)}`, "https://", "ftp://riverton.example/e/1", "not a link"]) {
    const answer = await askLink(calendar, bad);
    assert.equal(answer.status, 400, bad.slice(0, 60));
    assert.match(answer.error, /public HTTPS event link/);
  }
  // A host that is not public: refused by its address, before a turn.
  const lookedUp = make({ checkLink: (u) => sources.checkLink(u, { lookup: async () => [{ address: "10.1.2.3", family: 4 }] }) });
  assert.equal((await askLink(lookedUp, "https://riverton.example/e/2")).status, 400);
  assert.deepEqual(asked, []);
  assert.deepEqual(calendar.state.page_hosts, {});
  assert.deepEqual(lookedUp.state.page_hosts, {});
  // No turn was taken: a good link to the same site is read at once.
  const good = await askLink(calendar, "https://riverton.example/e/3");
  assert.equal(good.status, 200);
  assert.equal(asked.length, 1);
  // The real check, with the real fetchPage: nothing reaches the site.
  const real = createCalendar({ dir, site: SITE, collect: false, getAccount: members, alarm: never, startWait: 0 });
  site.log = [];
  assert.equal((await askLink(real, "https://riverton.example:8443/e/4")).status, 400);
  assert.equal((await askLink(real, "https://ann:pw@riverton.example/e/5")).status, 400);
  assert.deepEqual(site.log, []);
});

test("reader: two processes on one data folder — one reads, the other waits; a hold is never lost (L3)", async () => {
  const listings = many("library", "library.example", 4);
  const extra = listed("x", "Extra Program", 6, { url: "https://library.example/event/x" });
  const pagesAt = answerEvents([...listings, extra]);
  const lock = (more) => fs.writeFileSync(path.join(dir, "pages.lock"), JSON.stringify({ host: os.hostname(), pid: process.ppid, origin: 1, seq: 1, token: "other", at: Date.now(), ...more }));
  const dir = setup(listings, { library: { status: "ok", enrich: true } });
  const asked = [];
  const make = () =>
    createCalendar({ dir, site: SITE, collect: false, getAccount: members, alarm: never, ...fake(async (url) => (asked.push(url), { status: 200, url, body: (pagesAt(url) || { body: eventPage("Park Walk", 3, "Walk.") }).body })) });
  // Another live process on this machine reads: this one sends nothing.
  lock();
  const second = make();
  await second.refresh();
  assert.deepEqual(asked, []);
  const link = await askLink(second, "https://parks.example/e/1");
  assert.equal(link.status, 503);
  assert.match(link.error, /switching to a new version/);
  // The other process holds a site and saves; this one saves after it (its
  // listing changed): the hold stays, on disk and here.
  const file = path.join(dir, "calendar.json");
  const disk = JSON.parse(fs.readFileSync(file, "utf8"));
  disk.host_holds = { "deny.example": { status: 403, at: new Date().toISOString(), source: "library", reason: "The site answered HTTP 403 when an event page was read." } };
  disk.page_hosts = { "library.example": { times: [Date.now() - 1000], last_end: Date.now() - 900 } };
  fs.writeFileSync(file, JSON.stringify(disk));
  setup([...listings, extra], { library: { status: "ok", enrich: true } }, dir);
  await second.refresh({ enrich: false });
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(Object.keys(saved.host_holds), ["deny.example"]);
  assert.equal(saved.page_hosts["library.example"].times.length, 1);
  assert.ok(saved.cache.some((e) => e.id === "x")); // its own change is saved too
  // The other process ends (its pid is gone): this one takes over, from the
  // saved pace and holds.
  const gone = require("node:child_process").spawnSync(process.execPath, ["-e", ""]).pid;
  lock({ pid: gone });
  await second.refresh();
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "pages.lock"), "utf8")).pid, process.pid);
  assert.equal(asked.length, 4); // 5 in 15 minutes, and the other process's request counts
  assert.equal(second.state.host_holds["deny.example"].status, 403);
  // A lock not renewed for five minutes is free, even if its pid lives.
  lock({ at: Date.now() - 6 * MINUTE });
  const third = make();
  await third.refresh({ enrich: false });
  assert.equal((await askLink(third, "https://parks.example/e/2")).status, 200);
  // A lock from another machine or container is only free when stale.
  lock({ host: "another-box", pid: 1 });
  assert.equal((await askLink(make(), "https://parks.example/e/3")).status, 503);
  // stop() gives the lock back.
  fs.rmSync(path.join(dir, "pages.lock"));
  const fourth = make();
  await askLink(fourth, "https://parks.example/e/4");
  assert.ok(fs.existsSync(path.join(dir, "pages.lock")));
  fourth.stop();
  assert.equal(fs.existsSync(path.join(dir, "pages.lock")), false);
});

test("reader: a 429 holds the whole family until a person lifts it, Retry-After or not; 5xx only backs its host off (M3)", async () => {
  const listings = [...many("a", "a.parks.example", 3), ...many("b", "b.parks.example", 3, { source_key: "b" })];
  const statuses = { a: { status: "ok", enrich: true }, b: { status: "ok", enrich: true } };
  const dir = setup(listings, statuses);
  const asked = [];
  const pagesAt = answerEvents(listings);
  let answer = (url) => (url.includes("//a.") ? Promise.reject(Object.assign(new Error("HTTP 429"), { sourceStatus: 429, retryAfter: 60000 })) : null);
  const options = { ...fake(async (url) => (asked.push(url), (await answer(url)) || { status: 200, url, body: pagesAt(url).body })) };
  const calendar = createCalendar({ dir, site: SITE, collect: false, ...options });
  await calendar.refresh();
  const before = asked.length;
  assert.equal(calendar.state.host_holds["a.parks.example"].status, 429);
  assert.equal(asked.findIndex((u) => u.includes("//a.")), before - 1); // nothing after the 429
  // Two days later (far past the minute it asked for), after a restart:
  // nothing in the family is asked.
  const later = createCalendar({ dir, site: SITE, collect: false, ...options });
  for (const e of Object.values(later.state.enriched)) e.attempted_at = new Date(Date.now() - 2 * DAY).toISOString();
  for (const p of Object.values(later.state.page_hosts)) p.times = [];
  await later.refresh();
  assert.equal(asked.length, before);
  // "collect.py --retry-held" for a source in the family lifts it.
  setup(listings, { ...statuses, b: { ...statuses.b, holds_cleared_at: new Date(Date.now() + 1000).toISOString() } }, dir);
  answer = () => null;
  await later.refresh();
  assert.deepEqual(Object.keys(later.state.host_holds), []);
  assert.ok(asked.length > before);
  // A 503 makes only its own host wait.
  const five = setup([...many("c", "c.trail.example", 2), ...many("d", "d.trail.example", 2, { source_key: "d" })], { c: { status: "ok", enrich: true }, d: { status: "ok", enrich: true } });
  const trail = answerEvents([...many("c", "c.trail.example", 2), ...many("d", "d.trail.example", 2, { source_key: "d" })]);
  const seen = [];
  const busy = createCalendar({ dir: five, site: SITE, collect: false, ...fake(async (url) => (seen.push(url), url.includes("//c.") ? Promise.reject(Object.assign(new Error("HTTP 503"), { sourceStatus: 503 })) : { status: 200, url, body: trail(url).body })) });
  await busy.refresh();
  assert.deepEqual(Object.keys(busy.state.host_holds), []);
  assert.ok(busy.state.page_hosts["c.trail.example"].retry_at > Date.now());
  assert.equal(seen.filter((u) => u.includes("//d.")).length, 2);
});

// ------------------------------------------------------------ pass 5
function getJSON(calendar, url) {
  return new Promise((resolve) => {
    const req = new (require("node:events").EventEmitter)();
    Object.assign(req, { method: "GET", url, headers: {}, socket: { remoteAddress: "198.51.100.9" } });
    const res = {
      status: 0,
      writeHead(status) {
        this.status = status;
        return this;
      },
      setHeader() {},
      end(body) {
        let b = {};
        try {
          b = JSON.parse(body);
        } catch {}
        resolve({ status: this.status, body: b });
      },
    };
    calendar.handle(req, res);
    setImmediate(() => req.emit("end"));
  });
}
const turns = async (n = 20) => {
  for (let k = 0; k < n; k++) await new Promise((done) => setImmediate(done));
};
const realWait = (ms) => new Promise((done) => setTimeout(done, ms));

test("reader lock: a data folder that cannot be written never takes the server down; reading pauses and comes back (pass 5, 1)", async () => {
  for (const code of ["ENOSPC", "EROFS"]) {
    const dir = setup([listed("a", "Art Club", 3)], { library: { status: "ok", enrich: true } });
    const asked = [];
    const options = { site: SITE, collect: false, getAccount: members, alarm: never, lockBeat: 5, ...fake(async (url) => (asked.push(url), { status: 200, url, body: eventPage("Art Club", 3, "Paint.") })) };
    await createCalendar({ dir, ...options }).refresh({ enrich: false }); // the listing, saved while the disk is fine
    let full = true;
    const saved = {};
    for (const name of ["writeFileSync", "renameSync", "rmSync", "unlinkSync"]) {
      saved[name] = fs[name];
      fs[name] = function (p, ...rest) {
        if (full && String(p).startsWith(dir)) throw Object.assign(new Error(`${code}: cannot write, ${name} '${p}'`), { code });
        return saved[name].call(this, p, ...rest);
      };
    }
    const said = [];
    const log = console.error;
    console.error = (...a) => said.push(a.join(" "));
    try {
      // At start: start() returns, the heartbeat runs, the server serves.
      const calendar = createCalendar({ dir, ...options });
      assert.doesNotThrow(() => calendar.start());
      await realWait(40);
      assert.equal((await getJSON(calendar, "/public/calendar/events")).status, 200);
      const link = await askLink(calendar, "https://parks.example/e/1");
      assert.equal(link.status, 503);
      assert.match(link.error, /cannot be read just now/);
      await calendar.refresh().catch(() => {});
      assert.deepEqual(asked, []);
      const lockSaid = said.filter((x) => /reader lock/.test(x));
      assert.equal(lockSaid.length, 1, lockSaid.join(" / ")); // logged once
      assert.match(lockSaid[0], new RegExp(`cannot write \\(${code}\\)`));
      // The disk is fine again: the reader takes the lock and reads.
      full = false;
      await realWait(30);
      assert.equal(said.filter((x) => /works again/.test(x)).length, 1);
      await calendar.refresh();
      assert.equal(asked.length, 1);
      // Later: full again while it holds the lock (the heartbeat renews it).
      full = true;
      await realWait(40);
      assert.equal(said.filter((x) => /reader lock/.test(x) && /cannot/.test(x)).length, 2);
      assert.equal((await askLink(calendar, "https://parks.example/e/2", 1)).status, 503);
      assert.equal(asked.length, 1);
      assert.equal((await getJSON(calendar, "/public/calendar/events")).status, 200);
      assert.doesNotThrow(() => calendar.stop()); // the lock cannot be removed either
    } finally {
      Object.assign(fs, saved);
      console.error = log;
    }
  }
});

test("reader: a family whose pages give nothing usable ten times in a row rests a day, then two; one good page resets it (pass 5, 3)", withClock(async () => {
  const listings = many("library", "library.example", 40);
  const foot = `<footer>${"Riverton Public Library, 12 Mill Street. Open Monday to Saturday. ".repeat(30)}</footer>`;
  site.respond = () => ({ status: 200, body: `<html><head><title>Access denied | Riverton Library</title></head><body><main><h1>Access denied</h1><p>You do not have permission to view this page.</p></main>${foot}</body></html>` });
  const dir = setup(listings, { library: { status: "ok", enrich: true } });
  let { calendar, log } = await run({ dir, hours: 26 });
  // Ten requests, a day of rest, ten more, then two days of rest.
  assert.equal(log.length, 20);
  const gap = log[10].m - log[9].m;
  assert.ok(gap >= DAY && gap < DAY + 20 * MINUTE, String(gap / HOUR));
  const q = calendar.state.quiet_families["library.example"];
  assert.equal(q.run, 20);
  assert.equal(q.rounds, 2);
  assert.ok(Math.abs(q.until - (log[19].end + 2 * DAY)) < MINUTE, String((q.until - log[19].end) / HOUR));
  assert.deepEqual(Object.keys(calendar.state.host_holds), []); // a back-off, not a hold
  // Shown as quiet, with the count.
  const shown = (await getJSON(calendar, "/public/calendar/events")).body.sources.find((x) => x.key === "library").pages;
  assert.equal(shown.status, "quiet");
  assert.equal(shown.count, 20);
  assert.equal(shown.until, new Date(q.until).toISOString());
  // After the rest, one good page resets it.
  clock.now = q.until + MINUTE;
  site.respond = answerEvents(listings);
  ({ calendar, log } = await run({ dir, hours: 1 }));
  assert.ok(log.length >= 1);
  assert.equal(calendar.state.quiet_families["library.example"], undefined);
  assert.equal((await getJSON(calendar, "/public/calendar/events")).body.sources.find((x) => x.key === "library").pages.status, "reading");
}));

test("reader lock: a lock dated further ahead than the stale limit is stale (a clock stepped back) (pass 5, 4)", async () => {
  for (const [ahead, taken] of [[HOUR, true], [2 * MINUTE, false]]) {
    const dir = setup([listed("a", "Art Club", 3)], { library: { status: "ok", enrich: true } });
    fs.writeFileSync(path.join(dir, "pages.lock"), JSON.stringify({ host: os.hostname(), pid: process.ppid, origin: 1, seq: 1, token: "other", at: Date.now() + ahead }));
    const asked = [];
    const calendar = createCalendar({ dir, site: SITE, collect: false, ...fake(async (url) => (asked.push(url), { status: 200, url, body: eventPage("Art Club", 3, "Paint.") })) });
    await calendar.refresh();
    assert.equal(asked.length, taken ? 1 : 0, String(ahead));
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "pages.lock"), "utf8")).token === "other", !taken);
  }
});

test("merge: a place from the source's location_default and a 00:00 placeholder time are open to the page; nothing else loosens (pass 5, 5)", async () => {
  const D = soon(13);
  const page = { data: { date: D, time: "19:00", end_time: "21:00", location: "Riverside Park Pavilion, 1 River Rd" } };
  const placed = pages.merge({ title: "Craft Fair", date: D, time: "00:00", location: "Riverton Arts Center", from_defaults: ["location"] }, page).values;
  assert.deepEqual([placed.time, placed.end_time, placed.location], ["19:00", "21:00", "Riverside Park Pavilion, 1 River Rd"]);
  // Stated: stays.
  const own = pages.merge({ title: "Craft Fair", date: D, time: "18:00", location: "Riverton Arts Center" }, page).values;
  assert.deepEqual(Object.keys(own), []);
  assert.deepEqual(Object.keys(pages.merge({ title: "Craft Fair", date: D, time: "", all_day: true, location: "Riverton Arts Center" }, page).values), []);
  // The collector's mark survives the server's cleaning, end to end.
  const dir = setup([listed("p", "Craft Fair", 13, { time: "00:00", location: "Riverton Arts Center", from_defaults: ["location", "cost"], cost: "Free" })], { library: { status: "ok", enrich: true } });
  const calendar = createCalendar({ dir, site: SITE, collect: false, ...fake(async (url) => ({ status: 200, url, body: eventPage("Craft Fair", 13, "Stalls and music.", { startDate: `${D}T10:00:00-06:00`, location: { "@type": "Place", name: "Riverside Park Pavilion", address: "1 River Rd" } }) })) });
  await calendar.refresh();
  const e = calendar.get("p");
  assert.equal(e.location, "Riverside Park Pavilion, 1 River Rd");
  assert.equal(e.time, "10:00");
  assert.equal(e.cost, "Free");
  const shown = (await getJSON(calendar, "/public/calendar/events")).body.events.find((x) => x.id === "p");
  assert.equal(shown.location, "Riverside Park Pavilion, 1 River Rd");
  assert.equal("from_defaults" in shown, false); // never published
  const kept = createCalendar({ dir: setup([listed("q", "Craft Fair", 13, { location: "Riverton Arts Center" })], { library: { status: "ok", enrich: true } }), site: SITE, collect: false, ...fake(async (url) => ({ status: 200, url, body: eventPage("Craft Fair", 13, "Stalls.", { location: { "@type": "Place", name: "Riverside Park Pavilion" } }) })) });
  await kept.refresh();
  assert.equal(kept.get("q").location, "Riverton Arts Center");
});

test("structured: an offset after a space in place of the T is converted too (pass 5, 6)", () => {
  const at = (start) => structured(ld({ "@type": "Event", name: "Riverton Gala", startDate: start }), "https://x.example/e", "America/Chicago");
  assert.deepEqual([at(`${soon(20)} 19:00:00+00:00`).date, at(`${soon(20)} 19:00:00+00:00`).time], [soon(20), "13:00"]);
  assert.equal(at(`${soon(20)} 19:00:00 -05:00`).time, "18:00");
  assert.equal(at(`${soon(20)} 19:00`).time, "19:00");
});

test("reader: members' links go before the pass's pages in the queue of two; a slow name lookup gives up after its limit (pass 5, 7)", async () => {
  const listings = Array.from({ length: 4 }, (_, k) => many("f" + k, `site${k}.example`, 1)).flat();
  const dir = setup(listings, Object.fromEntries(Array.from({ length: 4 }, (_, k) => ["f" + k, { status: "ok", enrich: true }])));
  const pagesAt = answerEvents(listings);
  const order = [],
    gates = [];
  const calendar = createCalendar({
    dir,
    site: SITE,
    collect: false,
    getAccount: members,
    alarm: never,
    ...fake((url) => new Promise((done) => (order.push(url), gates.push(() => done({ status: 200, url, body: (pagesAt(url) || { body: eventPage("Park Walk", 3, "Walk.") }).body }))))),
  });
  await calendar.refresh({ enrich: false });
  const pass = calendar.refresh();
  await turns();
  assert.equal(order.length, 2); // two at once; two pages wait
  const link = askLink(calendar, "https://parks.example/e/1");
  await turns();
  assert.equal(order.length, 2); // the member waits too
  gates.shift()();
  await turns();
  assert.equal(order[2], "https://parks.example/e/1"); // and goes first
  while (order.length < 5 || gates.length) {
    gates.shift()?.();
    await turns(5);
  }
  await pass;
  assert.equal((await link).status, 200);
  // The name lookup has its own limit.
  await assert.rejects(sources.checkLink("https://riverton.example/e/1", { lookup: () => new Promise(() => {}), wait: 20 }), (e) => e.reason === "timeout");
});

// ------------------------------------------------------------ the HTML parser's own faults
test("a page with two low surrogates in a row is read, not a crash (parse5 before 8.1.1)", () => {
  const bad = "\udc00\udc00";
  assert.match(descriptionText(`Bring a mug &amp; a friend ${bad} to the hall.`), /^Bring a mug & a friend/);
  const text = "Bring a mug and a friend to the hall for an evening of stories by the fire.";
  assert.ok(summaryOf(`<main><p>${text}</p><p>${bad}</p></main>`).includes("evening of stories"));
});
