#!/usr/bin/env node
"use strict";
// Manage the standalone server's invite-link accounts.
//
//   node bin/calendar-account.js add "Ana Lopez"          a member
//   node bin/calendar-account.js add "Sam Reyes" --admin  an administrator
//   node bin/calendar-account.js list
//   node bin/calendar-account.js remove <token>
//
// "add" prints a sign-in link. Send it to that person only: whoever opens it
// is signed in as them.
const path = require("node:path");
const { createAccounts } = require("../server/accounts");
const { loadSite } = require("../server/calendar/site");

const dir = path.resolve(
  process.env.CALENDAR_DATA_DIR || path.join(__dirname, "../data"),
);
const accounts = createAccounts(dir);
const [command, ...rest] = process.argv.slice(2);
const flags = rest.filter((a) => a.startsWith("--"));
const words = rest.filter((a) => !a.startsWith("--"));

if (command === "add" && words[0]) {
  const token = accounts.add({
    name: words.join(" "),
    admin: flags.includes("--admin"),
  });
  console.log(
    `Added ${words.join(" ")}${flags.includes("--admin") ? " (administrator)" : ""}.`,
  );
  console.log(`Sign-in link: ${loadSite().base_url}/calendar#signin=${token}`);
} else if (command === "list") {
  for (const a of accounts.list())
    console.log(
      `${a.token}  ${a.admin ? "admin " : "member"}  ${a.name}  (${a.created_at.slice(0, 10)})`,
    );
  console.log(`${accounts.list().length} account(s) in ${accounts.file}`);
} else if (command === "remove" && words[0]) {
  console.log(accounts.remove(words[0]) ? "Removed." : "No such account.");
  process.exitCode = 0;
} else {
  console.log(
    'Usage:\n  calendar-account add "Name" [--admin]\n  calendar-account list\n  calendar-account remove <token>',
  );
  process.exitCode = 1;
}
