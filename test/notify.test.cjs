"use strict";
// The calendar with member accounts and notifications from community-notify.
// Skipped when that module is not installed (set CALENDAR_NOTIFY_MODULE to
// its folder, or keep it in a folder next to this repository).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");

function findModule() {
  const places = [
    process.env.CALENDAR_NOTIFY_MODULE,
    "community-notify",
    path.resolve(__dirname, "../../community-notify"),
  ];
  for (const name of places) {
    if (!name) continue;
    try {
      require.resolve(name);
      return name;
    } catch {}
  }
  return null;
}
const moduleName = findModule();

const freePort = () =>
  new Promise((resolve) => {
    const probe = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

test(
  "community-notify: one sign-in for both, alerts by email",
  { skip: !moduleName && "community-notify is not installed" },
  async (t) => {
    process.env.CALENDAR_NOTIFY_MODULE = moduleName;
    t.after(() => delete process.env.CALENDAR_NOTIFY_MODULE);
    const { createServer } = require("../server");
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-notify-"));
    const day = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    const event = (time) => ({
      id: "e1",
      title: "Story Time",
      date: day,
      time,
      location: "Riverton Public Library",
      source: "Riverton Public Library",
      source_key: "library",
    });
    const seed = (time) =>
      fs.writeFileSync(
        path.join(dir, "pipeline-events.json"),
        JSON.stringify([event(time)]),
      );
    seed("10:00 AM");

    const mail = []; // every email the site would send
    const app = createServer({
      dir,
      collect: false,
      site: {
        name: "Riverton Community Calendar",
        base_url: origin,
        timezone: "America/Chicago",
        notify: {
          admins: ["clerk@example.org"],
          mail: { send: async (message) => mail.push(message) > 0 },
          log: { log() {}, error() {} },
        },
      },
    });
    await new Promise((done) => app.server.listen(port, "127.0.0.1", done));
    t.after(() => {
      app.stop();
      app.server.close();
    });
    await app.calendar.refresh({ enrich: false });

    const call = async (route, { token, body } = {}) => {
      const response = await fetch(origin + route, {
        method: body ? "POST" : "GET",
        headers: {
          ...(token ? { Authorization: "Bearer " + token } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await response.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {}
      return { status: response.status, text, json };
    };
    // Sign in the way a person does: ask for the email, type its code.
    const signIn = async (email, name) => {
      const asked = await call("/public/notify/api/signin", {
        body: { email, name },
      });
      assert.equal(asked.status, 200, asked.text);
      const code = /(\d{3}) (\d{3})/.exec(mail.at(-1).text);
      const done = await call("/public/notify/api/signin-complete", {
        body: { id: asked.json.id, code: code[1] + code[2] },
      });
      assert.equal(done.status, 200, done.text);
      return done.json.accountId;
    };

    // The calendar's "Sign in" leads to the module's account page.
    const site = await call("/public/calendar/site");
    assert.equal(site.json.signin.url, "/public/notify/?return=/calendar");
    assert.equal(site.json.signin.storage_key, "calendar-account");
    const page = await call("/public/notify/");
    assert.equal(page.status, 200);
    assert.match(page.text, /calendar-account/); // it writes the key the calendar reads

    // One account works for both.
    const ana = await signIn("ana@example.org", "Ana");
    const mine = await call("/public/calendar/mine", { token: ana });
    assert.equal(mine.status, 200);
    assert.equal(mine.json.name, "Ana");
    assert.equal(mine.json.admin, false);
    // A verified address may choose email alerts.
    const prefs = await call("/public/calendar/preferences", {
      token: ana,
      body: { email: true, sources: ["library"] },
    });
    assert.equal(prefs.status, 200, prefs.text);
    // Phone alerts need a device with notifications turned on.
    const push = await call("/public/calendar/preferences", {
      token: ana,
      body: { push: true },
    });
    assert.equal(push.status, 400);

    // The library moves Story Time: Ana gets one email, with a way out.
    const before = mail.length;
    await new Promise((done) => setTimeout(done, 15));
    seed("11:00 AM");
    await app.calendar.refresh({ enrich: false });
    await app.calendar.refresh({ enrich: false });
    const alerts = mail.slice(before);
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].to, "ana@example.org");
    assert.match(alerts[0].subject, /Story Time — updated/);
    assert.match(alerts[0].text, /Start time: 10:00 → 11:00/);
    assert.match(
      alerts[0].unsubscribe,
      /\/public\/calendar\/unsubscribe\?token=/,
    );
    const inbox = (await call("/public/calendar/mine", { token: ana })).json
      .inbox;
    assert.equal(inbox.length, 1);

    // Administrators are the verified addresses on the "admins" list.
    const clerk = await signIn("clerk@example.org", "Clerk");
    assert.equal(
      (await call("/public/calendar/mine", { token: clerk })).json.admin,
      true,
    );
    // Invite-link accounts are not used when the module is on.
    const invite = app.accounts.add({ name: "Old link" });
    assert.equal(
      (await call("/public/calendar/mine", { token: invite })).status,
      401,
    );
  },
);

test("a notify section without the module says what to do", () => {
  const { createServer } = require("../server");
  const saved = process.env.CALENDAR_NOTIFY_MODULE;
  process.env.CALENDAR_NOTIFY_MODULE = "/nonexistent/community-notify";
  try {
    assert.throws(
      () =>
        createServer({
          dir: fs.mkdtempSync(path.join(os.tmpdir(), "calendar-notify-")),
          collect: false,
          site: { notify: { admins: [] } },
        }),
      /community-notify module was not found/,
    );
  } finally {
    if (saved) process.env.CALENDAR_NOTIFY_MODULE = saved;
    else delete process.env.CALENDAR_NOTIFY_MODULE;
  }
});
