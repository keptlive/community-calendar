# HTTP API

Everything is under `/public/calendar/`. Responses are JSON unless noted.
Errors are `{"error": "A sentence a person can read."}` with a 4xx status.

- [Rules for all requests](#rules-for-all-requests)
- [Reading](#reading): site, events, search, one event, calendar files, plans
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
| Search (`GET search`) | 600 per address |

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

Site wording and settings for the page: name, time zone, labels, links,
and the site's `tags` settings, so the page reads questions with the same
tag vocabulary the server uses for events
([Tags and the shared vocabulary](descriptions.md#tags-and-the-shared-vocabulary)),
the site's `categories` (key, label, colour and high-contrast colour, in
the page's order) and `locality.nearby_towns`
([Configuration](configuration.md#categories)).
`GET site.js` is the same as a script that sets `window.CALENDAR_SITE`.

### `GET events`

All events that match, oldest first, with source status.

| Parameter | Meaning |
|---|---|
| `from`, `to` | `YYYY-MM-DD`, inclusive. |
| `q` | Letters to find in title, description, place, source or tags. For questions, use `GET search`. |
| `nearby=1` | Include events in nearby towns. Left out by default. |
| `category` | Only these categories: one key or several, comma separated (`category=sports,events`) or repeated. The keys are the site's categories ([Configuration](configuration.md#categories)); shipped: `events`, `schools`, `sports`, `government`. |
| `not_category` | All categories but these (one key or several, as above). Given with `category`: the `category` list first, then these taken out. |
| `schooldates=0` | Leave out school dates (category `schools`). |
| `source` | Only these sources: one key or several, comma separated or repeated. |
| `not_source` | All sources but these (one key or several). Given with `source`: the `source` list first, then these taken out. |
| `free=1` | Stated as free. |
| `indoors=1` | Stated as indoors. |
| `dropin=1` | No registration needed. |
| `kids=1`, `adults=1` | By stated audience. |
| `age` | A whole number. Events whose stated ages include it. Events with no stated ages are left out. |
| `newcomer=1` | Events that say newcomers are welcome. |
| `topic` | Words to find in title, description or agenda. |

A list reads at most 100 keys, of at most 80 characters each (the
calendar page reads them the same way); the rest is ignored. A key the
calendar does not have matches nothing here (on the page it is ignored:
see [Links to the calendar page](#links-to-the-calendar-page)).
`category=none` and `source=none` match nothing: they are the page's "no
categories" and "no organizations" (a category cannot be keyed `none`;
a source keyed `none` in sources.json is listed as `none_`).

`sources` lists every organization the site has set up, with events right
now or not (between seasons, or a listing that is down): those with events,
then those in the sources file (or, when the server does not have that
file, in the collector's statuses). The page takes its organizations from
it.

```json
{
  "events": [ { "id": "5f424f7cf9df", "title": "Story Time", "date": "2027-03-05", "...": "..." } ],
  "sources": [
    { "key": "library", "name": "Riverton Public Library", "status": "ok", "checked_at": "2027-03-01T09:14:03.000Z",
      "pages": { "status": "held", "host": "library.example", "http_status": 403, "since": "2027-03-01T08:30:12.000Z",
                 "reason": "The site answered HTTP 403 when an event page was read." } },
    { "key": "parks", "name": "Riverton Parks", "status": "ok", "checked_at": "2027-03-01T09:14:10.000Z" }
  ],
  "checked_at": "2027-03-01T09:15:00.000Z",
  "source_error": null,
  "photo_enabled": true,
  "preview_mode": false
}
```

`pages` is present for a source whose event pages the server reads
(`enrich` in sources.json):

- `{"status": "reading"}`; with `held_hosts` (each with `host`,
  `http_status`, `since`, `reason`, and `refused_by` when another site of
  its family refused) when some, not all, of the sites its pages are on are
  held;
- `"held"` with the HTTP answer, since when and why (and the `host`, when
  the hold is on the site of its pages, with `refused_by` when the site that
  refused is another of the same family): a site of its pages' family
  refused a request or answered with a bot check (shown as 403), or its own
  listing was refused or is held by the collector;
- `"waiting"` with `until` and `reason`: the sites of its pages had trouble
  answering (5xx, timeouts) and are tried again later;
- `"quiet"` with `until`, `count` and `reason`: the last `count` pages read
  on its pages' site family gave nothing usable (no event data, no
  description about the event); its pages are read again after `until`.

The source's own `status` is about its listing and is not changed by it. See
[Descriptions and tags](descriptions.md).

Events have the fields in [Event fields](event-schema.md). `source_error` is
a sentence when the last refresh failed and older data is being shown.

### `GET search?q=…`

A question in plain words, read the way the page reads it: "free things to
do Saturday morning", "storytime for my 3 year old next Tuesday". See
[Search](search.md) for what can be asked and how answers are ranked. For
other programs: a news site's "this weekend" box, an assistant, a weekly
digest.

| Parameter | Meaning |
|---|---|
| `q` | The question. At most 160 characters; the rest is ignored. Empty: everything in the next 90 days, by time. |
| `limit` | How many answers, 1 to 100. Default 20. |
| `nearby` | Nearby towns follow the site's `search.nearby` setting (default: included, marked). `nearby=0` leaves them out; `nearby=1` puts them in. |
| `category`, `schooldates`, `source`, `free`, `indoors`, `dropin`, `kids`, `adults`, `age`, `newcomer`, `from`, `to` | As for `GET events`, applied before the question. |
| `closest` | `closest=1` asks for the `closest` part (below) on a site that has [closest in meaning](meaning.md) on. Only such a request may wait for the site's embedder, at most `meaning.timeout_ms` (2 seconds by default, never more than 5). Without it, the answer never waits and never has `closest`. Nothing else in the answer changes. |

```json
{
  "q": "free storytime saturday",
  "label": "free · storytime · Saturday, Sat Dec 5",
  "chips": [
    { "kind": "price", "label": "free", "without": "storytime saturday" },
    { "kind": "tag", "label": "storytime", "without": "free saturday" },
    { "kind": "when", "label": "Saturday, Sat Dec 5", "without": "free storytime" }
  ],
  "alternative": null,
  "corrections": [],
  "when": [{ "from": "2026-12-05", "to": "2026-12-05" }],
  "relaxed": null,
  "left_out": 2,
  "left_out_nearby": 0,
  "note": null,
  "unmatched": [],
  "total": 1,
  "results": [{ "id": "5f424f7cf9df", "why": ["“storytime” in title", "free"], "more": [], "nearby": false, "tier": 1, "status": "scheduled" }],
  "events": [{ "id": "5f424f7cf9df", "title": "Storytime", "date": "2026-12-05", "...": "..." }]
}
```

- `label` says how the question was read; `chips` are its parts, each with
  the question as it would be `without` that part. A chip's `kind` is
  `words` for words searched as written (shown in quotes), `tag` for a tag
  of the shared vocabulary named in the question ("storytime", "music"; see
  [Search](search.md#tags-in-questions)), or the part read (`when`, `weekdays`, `time`, `audience`, `price`,
  `setting`, `registration`, `exclude`, `subject`, and a topic's own).
- `alternative` is the other common reading of a date, when there is one:
  `{"label": "Tue Dec 1", "q": "events for older people this tuesday"}`.
  Ask again with its `q`. When the question has a subject (or only names
  people) and nothing answers it on the dates asked, it offers the other
  days instead: `{"label": "pottery night on other days (3), next Sat Dec
  12", "q": "pottery night"}` (a weekday asked offers that weekday first:
  "pilates on other Wednesdays (2), next Wed Dec 9"). Answers on other dates are
  never listed in `results`. The count and the next date are those of full
  answers on other days; it is offered too when the dates asked have only
  possible matches, and never when it would find nothing. A weekday alone
  with no full answer that day is the one exception: the same weekday
  after it with full answers is listed, every result `tier` 2,
  `lower_only` true, `next_day` that date and `note` "Nothing this
  Thursday. Next: Thu Dec 10." (see [Search](search.md)). A question with "or" between two subjects
  reads both: `either` in the reading holds the two readings, and the
  results are the answers to either. An hour asked
  with no am or pm ("trivia at 7") offers the other half of the day here.
- `relaxed` is a sentence when the answer was filled in another way than
  asked: events with no price listed for a price asked ("No price is listed
  for these; check with the organizer"), or, for a question only about
  people with no answer, events that state no ages ("No events say they are
  for teens this weekend; showing events that do not state ages"). The
  dates and times asked are never widened.
- `left_out` counts answers left out only because they list no price, when
  the question names a price.
- `left_out_condition` (`price`, `registration`, `setting` or `audience`)
  is given when nothing answered the whole question and the answer is the
  question without that one condition (the safety net): every result is
  then `tier` 2, `lower_only` is true and `note` names what was left out
  ("None of these says it is free.", "None of these says it is online.",
  "None of these says it is for kids.").
- `facts` in the reading (`["price"]`, `["registration"]` or both) when the
  question asks whether something is free or needs a sign-up ("is chess
  club free or do i have to sign up"): each answer's `why` shows its price
  and sign-up; neither leaves events out.
- `results[].nearby` is true for an answer in a nearby town;
  `left_out_nearby` counts the nearby answers left out when the site's
  setting is `offer`.
- `note` is a sentence about school closings, games or a missing word, else `null`: "No
  school closing is listed for Tue Dec 1." when a day asked about ("is
  there school tomorrow") has none (then there are no answers), "Sat Dec 5
  is a weekend." when every day asked is a Saturday or Sunday with no
  closing, "School closings end Fri Jan 1; school is back Mon Jan 4." for
  "when does school start again", "Christmas break ended Fri Jan 1; no later one is listed.", "No
  games are listed for Mon Nov 30. The next is Tue Dec 1.", "No games are
  listed for Saturday night, Sat Dec 5; that day has 2 games, from 10 am."
  (games that day, at another time than the one asked), "No more games
  tonight, Fri Dec 4. The next is Sat Dec 5." (today's games are over).
  With nothing on the dates asked it says so plainly, and `results` is
  empty: "“concert” is listed on Sat Dec 12, but not in the morning." (the
  events are there at other times or on other days; also "“trivia” is
  listed on Thu Dec 3, but not at 9 pm."),
  "Nothing matches “pottery” on Tue Dec 1." (a subject), "Nothing
  is listed for teens on Fri Dec 4." (only people asked), "Nothing is
  listed on Sat Jan 16." (only a date), "Nothing to do is listed on Fri Jan
  1; only closings and notices." (a question for things to do when only
  closings, opening hours or day markers are listed then). For "when does
  school start again" it names the first school day too: "School closings
  end Fri Jan 1; school is back Mon Jan 4."
  It also names a telling word that only events outside the window asked
  have: "No event mentions “jazz” in the next 90 days." Then `results`
  usually holds only lower-tier answers (`tier` 2) with the question's
  other words, or nothing; an event that has all the other telling words
  stays a full answer when the missing words are the smaller part ([Search](search.md)).
  A word no event has at all is in `unmatched` instead, with the same effect
  on the answers. When no answer is a full match and some only may fit
  (every result `tier` 2), and no other note applies, `note` is "No event
  matches the whole question; these are possible matches.": show them as
  possible matches, not as answers (the page shows them with that note and
  no heading).
- `results[].span` is given for a run of school closings ("when is winter
  break", "days off"): `{"from": "2026-12-24", "to": "2027-01-01", "days":
  7}`, its first and last day and how many school days (Monday to Friday)
  it closes. Each run is one answer. A day asked about inside a run
  ("is there school on December 26") answers with that run.
- `results[].status` is `scheduled`, `canceled` or `postponed`, also read
  from a title such as "POSTPONED - Girls Varsity Soccer ..." (not from
  "Postponed from Dec 3", a makeup game).
- `unmatched` lists telling words of the question that no event mentions
  ("learn to knit" with no knitting on the calendar: `["knit"]`, and no
  answers). With other telling words found, events that have them may
  follow, all in the lower tier (`tier` 2).
- `when` gives each window's real `start` and `end` (local time; "this
  weekend" starts Friday 17:00) besides its dates.
- `results[].tier` is 1 for full matches and 2 for answers that only may fit
  (ages not stated, found by meaning, look-alikes from other sources); the
  page shows tier 2 under "Other possible matches". A repeating event
  leads with its first date that is not canceled.
- A question about something (any words, or "no school") also searches
  school-calendar entries even with `schooldates=0`; a question only about
  dates follows `schooldates`.
- The same question with the same filters is answered from a short-lived
  copy (a minute, dropped when the events change).
- `total` counts answers. A repeating event is one answer; its other dates
  are in `results[].more` as `{ id, date, time, status }`, `status` being
  each date's own.
- `events` are in the same order as `results`, with the fields of
  `GET events`.
- `closest` is there only when the request has `closest=1`, on a site
  that has [closest in meaning](meaning.md) on, and only when the main
  list is empty (no results, or every result `tier` 2) and some event
  stands out in meaning:
  `{"results": [{"id", "date", "similarity", "stand_out", "more", "nearby",
  "status"}], "events": [...]}`, at most three, the most similar first,
  inside the question's dates and never one it leaves out, never canceled
  or postponed. **Not answers: nearest in meaning, for the reader to
  judge.** Show them apart from the answers, under a heading that says so.
  They are never in `results`, never counted in `total`, and change no
  note. On a site without it, the field never appears. It is also absent
  when the embedder is down or slow, and when more questions are asked of
  it than the server sends (2 at once, 30 a minute): ask again later.

Odd input (control characters, emoji, very long text) never causes an error:
the answer is simply empty or general.

### `GET event?id=<id>`

One event. 404 if there is none.

### `GET event.ics?id=<id>`

One event as an iCalendar file. Add `kind=registration` for a reminder on
its registration deadline or opening instead.

### `GET feed.ics`

A calendar feed for subscribing. Takes the same parameters as `GET events`,
so a visitor can subscribe to "free, kids, in town", or to school sports
only (`feed.ics?category=sports`), or to everything but one organization
(`feed.ics?not_source=town`). Cached for five minutes. `kind=registration`
gives registration reminders, for the matching events that have a
registration date.

The feed is named for what it holds, so it reads right in a calendar app's
list: the site's name, then the categories, organizations and filters it
was asked for ("Riverton Community Calendar: School sports", "Riverton
Community Calendar: Riverton Public Library, Free"; the whole calendar is
just the site's name). The name is in `NAME` and `X-WR-CALNAME`. The feed
asks calendar apps to check for changes every hour (`REFRESH-INTERVAL` and
`X-PUBLISHED-TTL`, `PT1H`). Every event has the fields iCalendar requires
(`UID`, `DTSTAMP` in UTC, `DTSTART`).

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

## Links to the calendar page

The calendar page (`/calendar`) keeps what it shows in its address, so a
shared link, a bookmark or a link from a host's own pages opens the same
calendar, and the browser's back and forward buttons step through the
places the visitor went. A parameter at its default is left out:
`/calendar` is the whole calendar, this month, from today on.

| Parameter | Meaning |
|---|---|
| `q` | The question in the search box (up to 160 characters), read as the search box reads it. |
| `view` | `today` or `weekend` (the Today and This weekend buttons), or `month` (the month grid). Left out: the list. |
| `month` | `YYYY-MM`: the month shown. Left out: this month. |
| `date` | `YYYY-MM-DD`: one day (as a day in the month grid or the week strip opens it). Given with a `month` that disagrees, the day wins. |
| `section` | `registration` (register now, attend later), `schools` (school-day planning) or `newcomer` (new here). |
| `free`, `kids`, `adults`, `indoors`, `dropin` | `1`: the quick filter of that name is on. |
| `age` | A whole number from 0 to 120. |
| `nearby=1` | The town switch on "+ Nearby towns". Left out: this town only. |
| `category` | Only these categories (one key or several, comma separated). |
| `not_category` | Every category but these. `not_category=schools` hides school-day notices even where they would show by themselves (below). |
| `schooldates` | `1`: show school-day notices (category `schools`), which the page starts without. `0`: leave them out, as `not_category=schools`. |
| `source` | Only these organizations (source keys). |
| `not_source` | Every organization but these. |
| `event` | Open this event's details (as before). Taken out of the address when the details are closed. |
| `plan` | Open this shared plan (as before). Taken out of the address when the visitor leaves the plan. |

These are the parameter names the page owns: `q`, `view`, `month`,
`date`, `section`, `free`, `kids`, `adults`, `indoors`, `dropin`, `age`,
`nearby`, `category`, `not_category`, `schooldates`, `source`,
`not_source` (it reads and writes them), and `event` and `plan` (it reads
them, and takes them out as above). Any other parameter in the address (a
host's own, a campaign tag) is the host's: the page never re-encodes,
reorders or removes it, and leaves it byte for byte where it was.

How the page reads and writes them:

- The visitor's own form is kept. "Only these" stays `category=` or
  `source=`, "all but these" stays `not_category=` or `not_source=`, so a
  category or an organization added to the calendar later does not slip
  into a shared link or a subscription. Two forms are folded: every
  category or every organization listed is the same as none listed. "No
  categories" is written `category=none`, "No organizations"
  `source=none`, so nothing added later slips in either; older links that
  hide every one (`not_category=` with every key) still mean none.
- A list given both ways (`category` and `not_category`): the only list
  first, then those taken out, as `GET events` reads it. Lists read at most
  100 keys of 80 characters.
- The keys the page knows are the site's categories (its settings) and the
  organizations the site has set up (the `sources` of `GET events`), with
  events right now or not. An organization or a category chosen in a link
  that has no events right now (between seasons, or a listing that is down)
  stays chosen, in the address and in the feed; the page says "No events
  from" it "right now" and shows its chip with 0.
- A key the site has never had (`category=unknownkey`, or a host's or
  a newsletter's own `source=newsletter`) is ignored: it never empties the
  list. Organizations are any case (`source=Library`). The page does not
  touch the address until the visitor changes something; its first change
  writes the page's parameters again, without the unknown value.
- Years outside 1970 to 2100 in `month` or `date` are ignored. `view` and
  `section` are read in any case.
- School-day notices (category `schools`) start hidden. One rule decides
  whether they are shown, for the list, the chips, the "Include school-day
  notices" box and the feed: shown when asked for (`schooldates=1`, the
  box, or a list of categories that has `schools`), hidden when hidden for
  good (`not_category=schools`, `schooldates=0`, or a list without it);
  otherwise shown in the school-day planning section, when organizations
  are chosen by name (their school-day notices with the rest), and for a
  question about something, and hidden everywhere else.
- Back and forward: a new place is a step of its own (another section,
  the list or the month grid, another month or day, Today or This
  weekend, leaving a shared plan); turning chips, quick filters, the town
  switch, the age or the question on and off changes the current step, so
  back returns to the last place, not the last tap.

Examples for a host's own pages:

- School sports only: `/calendar?category=sports`
- This weekend, free, with the nearby towns: `/calendar?view=weekend&free=1&nearby=1`
- One organization's month: `/calendar?view=month&source=library`
- Everything but civic meetings: `/calendar?not_category=government`
- A question: `/calendar?q=story+time+saturday`

Older links keep working: `q`, `view=weekend`, `event`, `plan`, and one
`category` or `source` mean what they meant.

The page's subscribe button gives the feed of what the page shows: `GET
feed.ics` with the chips, the town switch, the quick filters and the age,
as the parameters above, school-day notices included or left out by the
rule above (`schooldates=0` when left out, since a feed includes them
unless told), without the question or the dates (a question in the box
changes nothing in it). The sections give their own feed: school-day
planning is `category=schools`, new here adds `newcomer=1`, and register
now gives the registration reminders (`kind=registration`: the
registration deadlines and openings, the later ones too, not only the
next seven days the section shows).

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
three redirects and reads at most 3 MB. A link it would refuse (not `https`,
another port than 443, a user name or password, over 2,048 characters, a
host with a private address) is answered `400` at once, before it takes a
turn in the site's pace. It keeps the same holds and pace with the site as
the event-page reader ([Descriptions and tags](descriptions.md)), and
answers within about 20 seconds in all, counting the wait for the site's
turn and every redirect: `409` when the site's family is on hold (it refused
the event-page reader; or it refused a member's link or answered it with a
bot check, which holds members' links to that family for a day, or after a
429 as long as its `Retry-After` asks or an hour), `503` when it is backing
off after trouble or did not answer within the 20 seconds, or while another
server process on the same data reads the pages (a release switch) or the
reader lock in the data folder cannot be written (a full disk), and
`429` when its turn is further away or the server is reading other pages
just then; each `error` says so and when to try again. A bot check answered
to the member's link itself is `400` with that reason.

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
  be today or later, and within two years. `setting` is one of `unknown`,
  `indoors`, `outdoors`, `online`, `mixed` (indoor and outdoor) or `hybrid`
  (in person and online); an online or hybrid event may carry its
  `online_url`, which must be an `https://` link (otherwise 400).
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

`online_url` must be an `https://` link (otherwise 400). The form sends back
values read from the description (those in `from_description`); one left as
it was is not stored as the person's. To correct one, send it empty (`cost:
""`, `setting: "unknown"`, `online_url: ""`, `ages: []`), or send `tags`
without a topic listed in `tags_from_description`: the server records the
field, or `tags:<topic>`, in the event's `not_inferred`, and the description
no longer fills it. `not_inferred` may also be sent directly, as a list of
`cost`, `ages`, `registration`, `setting`, `online_url`, `tags` or
`tags:<topic>`; it replaces the stored list.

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
