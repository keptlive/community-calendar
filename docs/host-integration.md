# Host integration

The calendar does not need its own member system. If you already run a site
where people have accounts, the calendar can use them: the same sign-in, the
same verified email addresses, the same phone notifications.

The calendar is a Node module. Your application (the **host**) mounts it and
passes in four small functions.

There are three ways to give the calendar members:

| You have | Do this |
|---|---|
| Nothing yet | [Community Notify](#community-notify-accounts-email-and-phone-alerts): sign-in by email, email alerts, notifications on phones. A few lines of config. |
| A site with its own members | [The contract](#the-contract) below: four small functions. |
| A handful of trusted people | Invite links, built in. See [Deployment](deployment.md#accounts). |

## Community Notify: accounts, email and phone alerts

[Community Notify](https://github.com/keptlive/community-notify) is a
separate small module (no dependencies) that gives a site passwordless
member accounts, email and Web Push. The calendar's standalone server uses
it when the site config has a `notify` section.

1. Put the module on the server:

   ```sh
   sudo git clone https://github.com/keptlive/community-notify.git /opt/community-notify
   ```

2. Tell the calendar where it is and give it the email key (in the systemd
   unit, or the secrets file it loads):

   ```ini
   Environment=CALENDAR_NOTIFY_MODULE=/opt/community-notify
   # in /etc/community-calendar/secrets.env (chmod 600):
   # MAILGUN_API_KEY=...
   ```

3. Add a `notify` section to `config/site.json`:

   ```json
   "notify": {
     "admins": ["clerk@example.org"],
     "mail": { "mailgun": { "domain": "mail.example.org" } }
   }
   ```

4. Restart the calendar.

What changes:

- "Sign in" on the calendar opens the module's account page
  (`/public/notify/`). People sign in or sign up with their email address:
  they get a link and a six-digit code. No passwords.
- On that page they can turn on notifications for the device in their hand.
- In the calendar, "email" and "phone" become real choices for alerts and
  for the Thursday digest. Each email carries a link that stops them.
- Administrators are the people whose verified address is on `admins`.
- Invite links are no longer used.

The `notify` section is handed to the module as its options, so anything in
its [configuration](https://github.com/keptlive/community-notify/blob/main/docs/configuration.md)
can go there (topics, limits, your own mail sender). The calendar fills in
four for you: the data folder (`members/` inside the calendar's data
folder), the public address, the site name, and the browser storage key, so
one sign-in serves both.

Back up `members/` with the rest of the data folder. It holds the accounts
and the key that phone notifications are signed with; if that key is lost,
every phone has to turn notifications on again.

nginx needs nothing new: `/public/notify/` reaches the calendar server
through the same `location /` as everything else.

## The contract

```js
const { createCalendar } = require("/opt/community-calendar/server/calendar");

const calendar = createCalendar({
  site: "/etc/community-calendar/site.json",   // or an object
  dir: "/var/lib/myapp/calendar-data",         // private folder, one writer

  getAccount: (token) => accounts.get(token) || null,
  isAdmin:    (token) => admins.has(token),
  clientIp:   (req)   => req.headers["x-real-ip"] || req.socket.remoteAddress,
  notify:     async (message) => deliver(message),   // true when delivered

  collectorScript: "/opt/community-calendar/collectors/collect.py",
  sourcesFile: "/etc/community-calendar/sources.json",
  python: "/opt/community-calendar/.venv/bin/python",
});

// In your request handler, before your other public routes:
if (await calendar.handle(req, res)) return;

// Once, when your server starts listening:
calendar.start();
```

`calendar.handle` answers everything under `/public/calendar/` and returns
`true`. For any other path it returns `false` and touches nothing.

### `getAccount(token)`

The page sends `Authorization: Bearer <token>` with requests that need a
member. Return the member's account object, or `null`.

The calendar reads these properties:

| Property | Used for |
|---|---|
| `name` | Shown as the source of events the member publishes. |
| `emailVerified` | `true` allows the member to choose email alerts. (Community Forum's older account shape, `verified: true` with `channel: "email"`, is accepted too.) |
| `devices` | A non-empty list allows the member to choose phone notifications. |

Anything else on the object is yours. The calendar passes the object back to
`notify` unchanged.

The token is whatever your site uses to recognize a signed-in browser. The
calendar stores it as the key for that member's preferences and events, so
it must stay the same for the life of the account. It is never sent back to
other visitors.

### `isAdmin(token)`

Return `true` for people who may approve organizer claims, resolve
corrections and edit any listing.

### `clientIp(req)`

The visitor's address, for rate limits. Leave it out to use the socket's
address.

### `notify(message)`

Called when a member should hear about something. Deliver it and resolve to
`true` only if your delivery reported success.

```js
{
  token,        // the member's token
  account,      // what getAccount returned
  channel,      // "email" or "push": the member's choice
  title,        // "Story Time — updated"
  body,         // "Start time: 10:00 → 11:00"
  url,          // the event's page on the calendar
  unsubscribe   // a link that turns calendar alerts off for this member
}
```

Include `unsubscribe` in every email.

The calendar records each message before it calls you and never sends the
same one twice, including after a restart. If your function throws or
returns `false`, the message is marked "failed or unknown" and is not
retried: a second copy of a notification is worse than a missed one. Every
message is also kept in the member's "Your updates" list on the page.

Without `notify`, members get that list and nothing else.

### Other options

| Option | Meaning |
|---|---|
| `base` | The public address. Overrides `base_url` in the site config. |
| `feed` | Address of a ready-made events JSON to read instead of the collector's file. |
| `collectEveryHours` | Default 6. |
| `development` | `true` accepts write requests from any origin. Local previews only. |

Leave out `collectorScript` to run the collector yourself (cron).

### What you get back

| | |
|---|---|
| `handle(req, res)` | Described above. |
| `start()`, `stop()` | Start and stop the 15-minute refresh and the collector timer. |
| `refresh()` | Re-read the collector's output now. |
| `all()`, `get(id)` | The current events. |
| `site` | The loaded site config. |

## The page

The page is static: `web/calendar/index.html` plus the files next to it.
Serve it from your web server or your application.

| Address | Serve |
|---|---|
| `/calendar` | `web/calendar/index.html` |
| `/calendar/assets/*` | the files in `web/calendar/`, with its `topics/` and `site-topics/` folders (the [search topics](search-topics.md)) |
| `/fonts/*` | the files in `web/fonts/` |
| `/public/calendar/*` | your application (which calls `calendar.handle`) |

`deploy/nginx.conf.example` has the nginx lines. Give
`/public/calendar/extract` an 8 MB body limit and a 140-second timeout.

To link to a filtered calendar from your own pages (school sports only,
one organization, this weekend with the nearby towns), put the filters in
the address: `/calendar?category=sports`. The parameters are in
[the API reference](api.md#links-to-the-calendar-page), with the names
the page owns. Any other parameter of yours stays in the address byte for
byte, where you put it. The page sets colours for the
site's categories with a constructed style sheet (`document.adoptedStyleSheets`),
which a content security policy of `style-src 'self'` allows.

### Telling the page who is signed in

The page looks in the browser's `localStorage` for the signed-in account:

```js
localStorage.setItem("calendar-account", JSON.stringify({ accountId: "<token>" }));
```

Your sign-in page, on the same origin, writes that after a successful
sign-in and removes it on sign-out. A calendar page that is open in another
tab notices the change at once.

If your site already stores the account under another key, name it in the
site config instead of changing your site:

```json
"signin": {
  "url": "/",
  "label": "Sign in",
  "storage_key": "my-site-account"
}
```

`signin.url` is where the calendar sends people who need to sign in. It
opens in a new tab, so a half-written event stays open.

### Navigation

Put your site's links in the calendar's masthead and footer:

```json
"home_url": "/",
"nav": [
  { "label": "Topics", "href": "/" },
  { "label": "Calendar", "href": "/calendar" }
],
"footer_links": [
  { "label": "Privacy", "href": "/privacy" },
  { "label": "Terms", "href": "/tos" }
]
```

## Worked example: Community Forum

`integrations/community-forum.cjs` connects the calendar to
[Community Forum](https://github.com/keptlive/community-forum), which has
passwordless accounts, verified email and web push. It is a short file and
the pattern to copy for another host.

In the forum's server, after its admin module is ready:

```js
const calendar = require("/opt/community-calendar/integrations/community-forum.cjs").initialize({
  PUBLIC_URL,
  getAccount: (id) => (Object.hasOwn(webAccounts, id) ? webAccounts[id] : null),
  isAdmin: (id) => Object.hasOwn(webAccounts, id) && admin.isAdmin(acctEmail(webAccounts[id])),
  clientIp, acctEmail, sendEmail, pushToAccount,
});
```

In its request handler, after the gate for external requests and before the
other public routes:

```js
if (await calendar.handle(req, res)) return;
```

Where it starts listening:

```js
calendar.start();
```

And in the calendar's site config, the forum's storage key and links:

```json
"signin": { "url": "/", "label": "Open forum sign-in", "storage_key": "ccf-account" },
"nav": [
  { "label": "Topics", "href": "/" },
  { "label": "Petitions", "href": "/petitions" },
  { "label": "Calendar", "href": "/calendar" }
]
```

The adapter's `notificationAdapter` turns a calendar message into the
forum's `sendEmail(to, subject, text, unsubscribeUrl)` or
`pushToAccount(token, account, { title, body, url, tag })`.

## Checklist

- [ ] The data folder is private (700), backed up, and has one writer.
- [ ] `base_url` (or `base`) is the exact public origin. Write requests from
      any other origin are refused.
- [ ] `/public/calendar/` reaches the application with the visitor's real
      address available to `clientIp`.
- [ ] Your gate for private routes still applies; the calendar only answers
      under `/public/calendar/`.
- [ ] The extract route has the larger body limit and timeout.
- [ ] Signing in on your site makes "Your account" on the calendar show the
      member's name. Signing out clears it.
- [ ] An email alert arrives with a working "stop calendar alerts" link.

## Not Node?

Run the standalone server (`node server.js`) next to your application and
put both behind the same domain. Accounts then come from invite links.

To use your application's accounts instead, write a small Node wrapper
around `createCalendar`. `getAccount` is called on every member request and
must answer at once, so the wrapper keeps its own copy of the accounts it
needs (for example, refreshed from your application every minute) rather
than asking over the network each time.
