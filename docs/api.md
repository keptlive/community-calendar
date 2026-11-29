# HTTP API

Everything is under `/public/calendar/`. Responses are JSON unless noted.
Errors are `{"error": "A sentence a person can read."}` with a 4xx status.

- [Rules for all requests](#rules-for-all-requests)
- [Reading](#reading): site, events, one event, calendar files, plans
- [Members](#members): my events, preferences, publish, edit, read a flyer, corrections, organizers
- [Administrators](#administrators)

## Rules for all requests

**Reading is public.** No key, no account.

**Members** send their account token:

```
Authorization: Bearer <token>
```

Without a valid one, member routes answer 401.

**Writes** (`POST`, `PUT`) must:

- carry `Content-Type: application/json`;
- come from the calendar's own origin. A request whose `Origin` header is
  not the site's `base_url`, or that a browser marks as cross-site, gets 403.

**Limits** answer 429. They are per hour unless noted:

| Action | Limit |
|---|---|
| Create a shared plan | 20 per address |
| Read a flyer or link | 15 per member and 30 per address, per day |
| Publish events | 30 per member per day |
| Suggest a correction | 10 per member |
| Claim an organization | 3 per member per day |

| Status | Meaning |
|---|---|
| 400 | Something in the request is wrong. The message says what. |
| 401 | Not signed in. |
| 403 | Signed in, but not allowed; or wrong origin. |
| 404 | No such event, plan or route. |
| 409 | The event may already be listed. |
| 413 | Body too large. |
| 415 | Not JSON. |
| 429 | Too many requests. |
| 500 | A fault on the server. The message never includes internal details. |

## Reading

### `GET site`

Site wording and settings for the page: name, time zone, labels, links.
`GET site.js` is the same as a script that sets `window.CALENDAR_SITE`.

### `GET events`

All events that match, oldest first, with source status.

| Parameter | Meaning |
|---|---|
| `from`, `to` | `YYYY-MM-DD`, inclusive. |
| `q` | Words to find in title, description, place, source or tags. |
| `nearby=1` | Include events in nearby towns. Left out by default. |
| `category` | `events`, `schools` or `government`. |
| `schooldates=0` | Leave out school dates. |
| `source` | One source's key. |
| `free=1` | Stated as free. |
| `indoors=1` | Stated as indoors. |
| `dropin=1` | No registration needed. |
| `kids=1`, `adults=1` | By stated audience. |
| `age` | A whole number. Events whose stated ages include it. Events with no stated ages are left out. |
| `newcomer=1` | Events that say newcomers are welcome. |
| `topic` | Words to find in title, description or agenda. |

```json
{
  "events": [ { "id": "5f424f7cf9df", "title": "Story Time", "date": "2027-03-05", "...": "..." } ],
  "sources": [
    { "key": "library", "name": "Riverton Public Library", "status": "ok", "checked_at": "2027-03-01T09:14:03.000Z" }
  ],
  "checked_at": "2027-03-01T09:15:00.000Z",
  "source_error": null,
  "photo_enabled": true,
  "preview_mode": false
}
```

Events have the fields in [Event fields](event-schema.md). `source_error` is
a sentence when the last refresh failed and older data is being shown.

### `GET event?id=<id>`

One event. 404 if there is none.

### `GET event.ics?id=<id>`

One event as an iCalendar file. Add `kind=registration` for a reminder on
its registration deadline or opening instead.

### `GET feed.ics`

A calendar feed for subscribing. Takes the same parameters as `GET events`,
so a visitor can subscribe to "free, kids, in town". Cached for five
minutes. `kind=registration` gives registration reminders, for the matching
events that have a registration date.

### `POST plan`

Make a shareable plan. No account needed.

```json
{ "ids": ["5f424f7cf9df", "9931190c3d82"], "title": "Saturday with the cousins" }
```

Between 1 and 30 existing events. Returns 201:

```json
{ "id": "3f2b...", "url": "https://calendar.example.org/calendar?plan=3f2b..." }
```

A plan cannot be changed after it is made. Anyone with the link can read it.

### `GET plan?id=<id>`

```json
{ "ids": ["..."], "title": "Saturday with the cousins", "created_at": "...", "events": [ { "...": "..." } ] }
```

### `GET unsubscribe?token=<token>` and `POST`

The link in every calendar email. `GET` shows a page with one button;
`POST` turns off that member's calendar email, push and digest. No sign-in
needed: the token is the proof.

## Members

### `GET mine`

```json
{
  "name": "Ana Lopez",
  "admin": false,
  "events": [ ],
  "preferences": { "digest": true, "email": false, "push": false, "nearby": false, "free": false,
                   "follow": [], "sources": ["library"], "topics": [], "interests": ["music"], "ages": [6, 10] },
  "inbox": [ { "id": "...", "title": "Story Time — updated", "body": "Start time: 10:00 → 11:00", "url": "...", "at": "..." } ]
}
```

`events` are the listings this member may edit. Administrators also receive
`corrections` and `organizer_claims`.

### `POST preferences`

Send only what changes.

| Field | Type | Meaning |
|---|---|---|
| `digest` | boolean | The Thursday weekend digest. |
| `email`, `push` | boolean | How to deliver alerts. Email needs a verified address on the account; push needs a registered device. With neither, alerts stay in the inbox. |
| `nearby`, `free` | boolean | Digest: include nearby towns; only free events. |
| `follow` | list of event ids | Hear about changes to these events. |
| `sources` | list of source keys | Hear about new and changed events from these organizations. |
| `topics` | list of words | Hear about events that mention them. |
| `interests` | list of words | Digest: prefer events that mention them. |
| `ages` | list of whole numbers | Digest: events suitable for these ages. |

Returns the full preferences.

### `POST extract`

Read event details from a flyer photo or an event page. Returns drafts for
the member to check; nothing is published.

```json
{ "image": "data:image/jpeg;base64,/9j/4AAQ..." }
```

JPEG, PNG or WebP, up to 5 MB. Or:

```json
{ "url": "https://www.rivertonarts.example/events/family-printmaking" }
```

A public `https` page. The server refuses private addresses, follows at most
three redirects and reads at most 3 MB.

```json
{
  "events": [ { "title": "Family Printmaking", "date": "2027-03-13", "time": "11:00", "...": "..." } ],
  "questions": [ "Confirm the event date, including the year. It was not unambiguously printed." ],
  "method": "local-model",
  "requires_confirmation": true
}
```

`questions` lists what the reader was unsure about. `method` is
`local-model`, `local-ocr` (no model, cautious), or absent for a page with
structured event data. Allow up to 140 seconds.

### `POST events`

Publish an event.

```json
{
  "confirmed": true,
  "event": {
    "title": "Seed Swap",
    "date": "2027-03-20",
    "time": "13:00",
    "end_time": "15:00",
    "location": "Depot Square, Riverton",
    "cost": "Free",
    "registration": "drop-in"
  },
  "repeat": { "interval": "weekly", "count": 4 }
}
```

- `confirmed` must be `true`: the member has checked the details.
- `event` takes the fields in [Event fields](event-schema.md). Title, date,
  place and a start time (or `"all_day": true`) are required. The date must
  be today or later, and within two years.
- `repeat` is optional: `daily`, `weekly` or `biweekly`, 1 to 52 sessions.
  Each session becomes its own event and can be edited separately.

Returns 201 with `{"events": [...]}`.

If an event with the same title is already listed on that date, the answer
is 409 with the matches in `duplicates`. Send again with
`"allow_duplicate": true` to publish anyway.

### `PUT event`

Change or cancel a listing.

```json
{ "id": "5f424f7cf9df", "confirmed": true, "event": { "...": "all fields, as for POST", "status": "canceled" } }
```

Allowed for the member who published it, a verified organizer of its source,
or an administrator. Others get 403. People who follow the event are told
what changed.

### `POST correction`

```json
{ "id": "5f424f7cf9df", "message": "The library moved this to 11 am.", "url": "https://library.example/event/123" }
```

At least ten characters. Goes to the administrators.

### `POST claim-organization`

Ask to manage a source's listings.

```json
{ "source": "library", "proof": "https://library.example/staff", "note": "I run the events desk." }
```

`proof` is a public page that shows the member's role. An administrator
decides.

### `GET digest-preview`

What this member's next weekend digest would contain.

## Administrators

### `POST verify-organizer`

```json
{ "id": "<claim id>", "approve": true }
```

Approving lets that member edit the source's listings.

### `POST resolve-correction`

```json
{ "id": "<correction id>" }
```

Marks it done. To act on it, edit the event with `PUT event`.
