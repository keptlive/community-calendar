"use strict";
// Adapter for a host application that already has members, verified email
// and push notifications. Written for Community Forum
// (https://github.com/keptlive/community-forum); use it as the pattern for
// any other host. docs/host-integration.md explains each piece.
//
// In the host, after its own account and admin code is ready:
//
//   const calendar = require("/opt/community-calendar/integrations/community-forum.cjs")
//     .initialize({
//       PUBLIC_URL,                                  // "https://forum.example.org"
//       getAccount: (id) => accounts[id] || null,    // token -> account object
//       isAdmin: (id) => admins.has(id),
//       clientIp, acctEmail, sendEmail, pushToAccount,
//     });
//
//   // in the request handler, before the host's other public routes:
//   if (await calendar.handle(req, res)) return;
//
//   // once, when the host starts listening:
//   calendar.start();
const path = require("node:path");
const crypto = require("node:crypto");
const fs = require("node:fs");
const { createCalendar } = require("../server/calendar");

// Turn a calendar message into the host's email or push call.
// Returns true only when the host reports a delivery.
function notificationAdapter({ acctEmail, sendEmail, pushToAccount }) {
  return async ({ token, account, channel, title, body, url, unsubscribe }) => {
    if (channel === "email") {
      const email = acctEmail(account);
      if (!email) return false;
      return !!(await sendEmail(
        email,
        title,
        body + "\n\n" + url + "\n\nStop calendar alerts: " + unsubscribe,
        unsubscribe,
      ));
    }
    if (channel === "push")
      return (
        (await pushToAccount(token, account, {
          title,
          body,
          url,
          // One notification per event page; a newer one replaces the older.
          tag:
            "calendar-" +
            crypto.createHash("sha256").update(url).digest("hex").slice(0, 16),
        })) > 0
      );
    return false;
  };
}

function initialize(context) {
  const root = path.resolve(__dirname, "..");
  const venv = path.join(root, ".venv/bin/python");
  const sources =
    context.sourcesFile ||
    process.env.CALENDAR_SOURCES_FILE ||
    path.join(root, "config/sources.json");
  return createCalendar({
    dir: context.dataDir || process.env.CALENDAR_DATA_DIR,
    site: context.site,
    base: context.PUBLIC_URL,
    getAccount: context.getAccount,
    isAdmin: context.isAdmin,
    clientIp: context.clientIp,
    notify: notificationAdapter(context),
    collectorScript: path.join(root, "collectors/collect.py"),
    sourcesFile: fs.existsSync(sources) ? sources : undefined,
    python:
      process.env.CALENDAR_PYTHON || (fs.existsSync(venv) ? venv : "python3"),
  });
}

module.exports = { initialize, notificationAdapter };
