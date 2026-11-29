"use strict";
// Invite-link accounts for the standalone server.
//
// An account is a random token with a name. An administrator creates one with
// `node bin/calendar-account.js add "Name"` and sends the person the sign-in
// link it prints; opening the link stores the token in their browser.
//
// This is deliberately small. A site that already has members should not use
// it: pass its own getAccount / isAdmin / notify to createCalendar instead
// (docs/host-integration.md).
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function createAccounts(dir) {
  const file = path.join(dir, "accounts.json");
  let cache = null,
    stamp = 0;

  // Re-read when the file changes, so accounts added from the command line
  // work without restarting the server.
  function load() {
    let modified = 0;
    try {
      modified = fs.statSync(file).mtimeMs;
    } catch {
      cache = {};
      stamp = 0;
      return cache;
    }
    if (!cache || modified !== stamp) {
      cache = JSON.parse(fs.readFileSync(file, "utf8"));
      stamp = modified;
    }
    return cache;
  }
  function save(accounts) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const scratch = file + ".tmp";
    fs.writeFileSync(scratch, JSON.stringify(accounts, null, 2), {
      mode: 0o600,
    });
    fs.renameSync(scratch, file);
    cache = null;
  }
  const own = (accounts, token) =>
    typeof token === "string" && Object.hasOwn(accounts, token)
      ? accounts[token]
      : null;

  return {
    file,
    getAccount: (token) => own(load(), token),
    isAdmin: (token) => own(load(), token)?.admin === true,
    list: () =>
      Object.entries(load()).map(([token, account]) => ({ token, ...account })),
    add({ name, admin = false, token }) {
      const accounts = { ...load() };
      const id = token || crypto.randomBytes(24).toString("base64url");
      accounts[id] = {
        name: String(name || "Member").slice(0, 120),
        admin: admin === true,
        created_at: new Date().toISOString(),
      };
      save(accounts);
      return id;
    },
    remove(token) {
      const accounts = { ...load() };
      if (!Object.hasOwn(accounts, token)) return false;
      delete accounts[token];
      save(accounts);
      return true;
    },
  };
}

module.exports = { createAccounts };
