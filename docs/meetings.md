# Civic meetings

The meetings of a town's boards, councils and commissions are among the
most asked-about events on a community calendar: "is there a village board
meeting tonight", "when does the planning board meet next", "where is the
zoning board agenda". This module lists them and answers those questions.
It has three parts, each usable without the others:

| Part | File | What it does |
|---|---|---|
| The `meetings` type | `collectors/adapters/civic_meetings.py` | Reads a **meetings feed** (a JSON list of meetings, from a file or an address) into events of category `government`, each naming its board (`meeting_body`) and carrying its links. By default a meeting is listed only once its agenda is published. |
| The search topic `civic-meetings` | `web/calendar/topics/civic-meetings.js` | Reads meeting questions: a board by its name or short name, "village meeting tonight", "public hearing", "planning board agenda", and says plainly when a board has no meeting listed. On by default. |
| The meeting's links | `server/calendar/lib.js`, the event card in `web/calendar/calendar.js` | Agenda, Packet, Watch, Minutes and Coverage, by name, on the event card and in its calendar file. |

Nothing in it names a real town. Riverton, its boards and its neighbours
below are made up.

- [The meetings feed](#the-meetings-feed)
- [A news site's meetings file, as it is](#a-news-sites-meetings-file-as-it-is)
- [Settings](#settings)
- [What each meeting becomes](#what-each-meeting-becomes)
- [When the feed is wrong or empty](#when-the-feed-is-wrong-or-empty)
- [Producing the feed from an agenda system](#producing-the-feed-from-an-agenda-system)
- [How search reads meeting questions](#how-search-reads-meeting-questions)
- [Switching it off](#switching-it-off)
- [Another town](#another-town)

## The meetings feed

A JSON list of meetings, one object each, or an object that holds the list
under `meetings`, `events`, `items`, `data` or `results` (or anywhere,
with `events_path`). The reader is generous: each part may be written in
any of the names below, and a source's `fields` setting adds its own.

```json
{
  "meetings": [
    {
      "id": "rv-2026-1207",
      "body": "Riverton Village Board",
      "title": "Riverton Village Board Regular Meeting",
      "date": "2026-12-07",
      "start": "19:30",
      "place": "Riverton Village Hall, 1 Main Street",
      "agenda_published": true,
      "links": {
        "page": "https://news.example/meetings/rv-2026-1207",
        "agenda": "https://agendas.example/riverton/2026-12-07",
        "packet": "https://agendas.example/riverton/2026-12-07/packet.pdf",
        "video": "https://video.example/riverton-live"
      }
    },
    {
      "id": "pb-2026-1203",
      "body": "Planning Board",
      "date": "2026-12-03",
      "start": "2026-12-03T19:00:00-05:00",
      "end": "21:00",
      "agenda_published": true,
      "links": { "agenda": "https://agendas.example/planning/2026-12-03" }
    },
    {
      "id": "zba-2026-1217",
      "body": "Zoning Board of Appeals",
      "date": "2026-12-17",
      "start": "19:30",
      "status": "canceled"
    }
  ]
}
```

| Part | Names read (first found wins) | Notes |
|---|---|---|
| id | `id`, `event_id`, `meeting_uid`, `uid`, `guid` | The agenda system's own id for the meeting. **The event's id comes from it, for good** ([Ids and runs](#ids-and-runs)), so a feed should always carry one. `9101`, `"9101"`, `9101.0` and `" 9101 "` are one id. Without one: the rules of every source (see [Ids and runs](#ids-and-runs)). Two records with one id: the one that can be listed (its agenda published) keeps it, else the first; the other is left out and the run's message says so. |
| board | `meeting_body`, `body`, `body_name`, `board`, `committee`, `organization` | "Planning Board"; the event's `meeting_body`. Left out: a name in `body_names` that the title contains, else the board the title names ("Special Meeting of the Conservation Council"), else `default_body`. |
| title | `title`, `name`, `meeting_name` | Left out: "<board> Meeting". A record with neither title nor board is left out. |
| date | `date`, `meeting_date`, `start_date`, `day` | `YYYY-MM-DD`, or a date and time. Required: a record without one is left out. |
| start | `start`, `time`, `start_time`, `starts_at`, `datetime` | A clock or a full date and time, which also gives the date. Clock text: `19:30`, `7:30 PM`, `noon`, a range (`19:30-21:00`, `7:00 PM - 9:00 PM`, `7-9 pm`) that also gives the end. **A one-digit hour without am or pm is evening** (`7:30` is 7:30 PM, `7-9` is 7 to 9 PM: public meetings are held in the evening); two digits are a 24-hour clock (`09:00`, `19:30`); `7:30 am` says morning. `TBD`, `TBA`, "to be announced" or left out: the time is not known, and search says so. |
| end | `end`, `end_time`, `ends_at` | Optional. Clock text as for the start. |
| place | `location`, `place`, `venue`, `room`, `address`, `where` | Left out: `default_location`. |
| agenda published | `agenda_published`, `agenda_posted`, `has_agenda`, `agenda_available` | `true`/`false`, `1`/`0`, `"yes"`/`"no"`, `"posted"`. Left out: published when an agenda link is given. |
| status | `status`, `state`, `meeting_status` | `scheduled` (also `confirmed`, `tentative`), `canceled` (`cancelled`), `postponed`, `rescheduled` (`moved`). Left out: read from the title, where "canceled", "cancelled" or "postponed", in any letter case, counts as a marker: first, when the rest names the meeting ("Canceled Planning Board Meeting", "CANCELLED: Conservation Council", "Postponed - Work Session"); after a dash, a colon or a bracket, whatever follows ("Planning Board -- Cancelled due to weather", "Zoning Board of Appeals (Postponed)"); or last ("Planning Board Meeting Canceled"). Else scheduled: the word elsewhere is part of the name ("Hearing on the Canceled Contract", "Review of Postponed Projects"). |
| new date | `new_date`, `rescheduled_to`, `moved_to`; `new_start`, `new_time` | For a rescheduled meeting: the event moves to the new date (same id), and its description starts "Moved from Monday, December 7, 2026."; moved to another time the same day, it takes the new time ("Moved from 7:30 PM."). Either way it is scheduled again. With neither it is listed as postponed. |
| meeting page | `page_url`, `url`, `link`, `meeting_url`, `links.page`, `links.meeting` | The page a visitor opens. Left out: the `page_url` template, then `fallback_url`. |
| page id | `page_id`, `meeting_id`, `slug` | Fills `{page_id}` in the `page_url` template. |
| agenda | `agenda_url`, `links.agenda`, `agenda` | An address. Text in `agenda` (the items themselves) is the event's `agenda` instead. |
| packet | `packet_url`, `agenda_packet_url`, `links.packet`, `packet` | |
| video | `watch_url`, `video_url`, `stream_url`, `livestream_url`, `links.video`, `links.watch`, `links.stream`, `video` | The stream or the recording. |
| minutes | `minutes_url`, `links.minutes`, `minutes` | |
| coverage | `coverage_url`, `reporting_url`, `story_url`, `article_url`, `links.coverage`, `coverage` | A news story about the meeting. |
| description | `description`, `details`, `notes` | Plain text. |
| locality | `locality` | `local` or `nearby`, when one feed lists several towns' meetings. Otherwise the source's. |

Dots walk into nested objects (`links.agenda`). Links must be `http(s)`
addresses or paths on the site's own news site (`/meeting/455`), which the
server completes with `relative_url_base` ([Configuration](configuration.md)).

## A news site's meetings file, as it is

A local news site that keeps a page per meeting may already write a file
such as this every hour:

```json
[
  { "event_id": 9101, "meeting_id": null, "title": "Riverton Village Board Regular Meeting",
    "date": "2026-12-07", "time": "19:30", "agenda_published": true },
  { "event_id": 9102, "meeting_id": 455, "title": "Planning Board Meeting",
    "date": "2026-12-03", "time": "19:00", "agenda_published": true },
  { "event_id": 9103, "meeting_id": null, "title": "Zoning Board of Appeals",
    "date": "2026-12-10", "time": "19:30", "agenda_published": false }
]
```

`event_id` is the agenda portal's id for the meeting; `meeting_id` is the
news page's id, null until the newsroom creates the page. The type reads it
without a converter:

```json
"riverton-meetings": {
  "name": "Riverton Village Meetings",
  "type": "meetings",
  "path": "/srv/news/meetings.json",
  "page_url": "/meeting/{meeting_id}",
  "fallback_url": "/meetings",
  "default_location": "Riverton Village Hall, 1 Main Street",
  "locality": "local"
}
```

- The first two meetings are listed; the zoning board waits for its
  agenda ("no agenda, no event").
- The planning board links to `/meeting/455`; the village board, which has
  no page yet, to `/meetings`. With `relative_url_base` set to the news
  site's address, both open there.
- Each event's id comes from `event_id`. When the newsroom creates the
  village board's page an hour later, the event keeps its id, and only its
  link changes. Followers are not told about a new event.
- The board is read from the title: "Riverton Village Board", "Planning
  Board", "Zoning Board of Appeals". `body_names` helps when titles are
  longer ("Special Joint Meeting: Riverton Village Board and Planning
  Board"); `default_body` when a title names none ("Work Session").
- Every meeting is in the building `default_location` names, unless an
  entry gives its own `location`.

`examples/meetings/` holds this file, with a canceled meeting added (its
agenda was published, so it is listed, marked canceled), and
two source entries: this one, and one for a feed read by address whose
names are its own (`fields`). Try it without saving anything:

```bash
python3 collectors/collect.py --sources examples/meetings/sources.json --try riverton-meetings
```

## Settings

The settings every source can have ([Data sources](data-sources.md#settings-every-source-can-have))
apply, and these:

| Setting | Meaning |
|---|---|
| `path` | **Required** (or `url`). The feed as a file, relative to `sources.json` or absolute. Its age is the file's (`checked_at`): a file that stopped changing does not count as fresh. |
| `url` | **Required** (or `path`). The feed's address. Fetched like any source: the source's `fetch`, the site's `user_agent`, a 20-second limit; a refusal (401, 403, 429) holds the source. |
| `events_path` | Where the list is, when it is nested: `"data.meetings"`. |
| `fields` | Names of the source's own, tried first: `{"id": "key", "page_id": "slug", "date": "when.day"}`. Each value is a name or a list of names; dots walk into objects. The parts are those of the table above: `id`, `body` (the board), `title`, `date`, `start`, `end`, `location`, `agenda_published`, `page_id`, `status`, `new_date`, `new_start`, `description`, `page`, `agenda`, `packet`, `watch`, `minutes`, `coverage`. |
| `page_url` | The meeting's page, for records without one: a template such as `"/meeting/{meeting_id}"` or `"https://news.example/meetings/{page_id}"`. A name in braces is `id`, `page_id`, `date`, `body`, or any field of the record (dots allowed). When a name it uses is missing (the page does not exist yet), the template is not used. |
| `fallback_url` | The link when there is no page: a meetings index such as `"/meetings"`. Left out: no link for a feed read by `url`; the source's own `url` for a file. |
| `require_agenda` | Default `true`: a scheduled meeting is listed only once its agenda is published. A canceled, postponed or moved meeting is listed when its agenda was published, or when it is listed already (so a listing on hand never stays "scheduled" by mistake); one that never had an agenda never appears. `false` lists every meeting. Write it without quotes: `"false"` counts as true. |
| `default_location` | The place for a meeting whose record names none: the village hall. (`location_default` works too.) |
| `default_body` | The board of a meeting whose record and title name none: `"Riverton Village Board"` for a feed of one board's meetings titled "Regular Meeting", "Work Session". |
| `body_names` | The boards to look for in longer titles: `["Riverton Village Board", "Board of Trustees"]`. The longest match wins. Only for records without a board. |

Events of a meetings source are always in category `government` (the
"Civic meetings" category); a `category` setting is not used.

`python3 collectors/collect.py --check` says when `url` and `path` are both
missing, `fields` is not an object, `body_names` is not a list of names,
`page_url` has no `{...}`, `require_agenda` is not `true` or `false`,
`default_body` is not a name, or `category` is set to anything but
`government`.

## What each meeting becomes

One event per meeting, in category `government`, with the [event
fields](event-schema.md#civic-meetings) `meeting_body`, `agenda_url`,
`packet_url`, `watch_url`, `minutes_url` and `reporting_url` when the feed
has them, `status`, `feed_id` (the record's id as text, `""` without one),
`listed_with_agenda` (`true` when the agenda rule is on, else `false`), and
`page_pending: true` when the link is the `fallback_url` because the
meeting has no page yet.

- **Canceled** meetings stay listed, marked canceled, so a visitor who
  planned to go sees it, and followers are told. A listing on hand whose
  record now says canceled (even with its agenda withdrawn) is updated, not
  dropped. A meeting canceled before its agenda was published is never
  listed.
- **Moved** meetings (status `rescheduled` with a new date or time) move,
  keep their id and say where they were; with neither they are postponed.

### Ids and runs

- **The id is final.** It comes from the record's id: the same meeting is
  the same event from its first listing to its minutes, whatever changes
  (its page appears, its title, date or time changes, all in one run). The
  collector's rules that carry a saved event's id over to a changed listing
  (the same title, date and time; the same page address) never apply to
  it, and a new meeting never takes the id of one that left the feed.
- **A record without an id** keeps those rules of every source: it keeps
  its listing through a new title or date while its own page stays the
  same, and through a new time while its title and date stay. The address
  that stands in for a page still to come (`fallback_url`, shared by many
  meetings) is never "the same page". Without a page of its own, a new
  title or date is a new listing, and the old one leaves (below). So a feed
  should carry ids.
- **A good read is the whole feed.** A meeting dated after today that the
  feed no longer has (its agenda withdrawn, the meeting deleted) is
  removed. Today's meeting stays (a feed of upcoming meetings may drop it
  once it has begun), and past ones stay, as history. A read with nothing
  left to list (every record left out, or only a canceled meeting never
  listed) removes nothing. Write canceled meetings with
  `"status": "canceled"` instead of dropping them, so the calendar can say
  so.
- **Switching a source to this type** (from `json` or `ics`, say): the
  listings it made before have ids of another kind. The first meetings read
  removes them, past and future, and lists each meeting once under its
  feed id; nothing is listed twice. Followers of those listings are not
  told about the change, so switch before the meetings are followed, or
  expect each to appear as new once.

**What a visitor sees.** The site's server reads the collector's file at
its next refresh. A meetings source's listing dated after today that the
file no longer has leaves the site: the calendar, search, the event pages,
the calendar files and the feeds. Today's and earlier ones stay. (For every
other source a listing missing from the file stays for 90 days past its
date, marked "Not in the latest source feed" in its data, as before.)
People who saved or follow a meeting that leaves are not sent a notice: the
server sends notices only about listed events.

On the page, the event card shows **Agenda**, **Packet**, **Watch**,
**Minutes** and **Coverage** for the links the meeting has, on a row of
their own under its other actions; each link's name for screen readers
names the meeting ("Agenda: Planning Board Meeting, Thursday, December 3
(opens in a new tab)"). The event's own link (the meeting page) is its title, as for
every event. The calendar file (`.ics`) of a meeting lists "Meeting page:"
(or "Meetings list:" while it links to the `fallback_url`) and each link by
the same names.

## When the feed is wrong or empty

A meetings feed is often written by a job of its own, so the reader
assumes it can be caught halfway:

- **An empty file**, or one with only spaces, is no answer: the source
  fails for that run and the listings on hand are kept.
- **Bad JSON**, or no list where one is expected: the same.
- **An empty list**, or a list in which every record is left out (no
  agendas yet, no dates): the source is held, and the listings on hand are
  kept, none removed.
- **A record without a date**, or without title and board, is left out; the
  run's note counts what was left out and why ("12 meetings listed from 15
  records (left out: 3 no agenda yet)").
- **Two records with one id**: the one that can be listed (its agenda
  published) keeps the id, else the first in the feed; the other is left
  out, never under that id, and the run's message names both titles.
- Over 10 MB: refused.

Any other good read is the whole feed: a meeting dated after today that
it no longer has is removed, today's and past ones stay ([Ids and
runs](#ids-and-runs)).

## Producing the feed from an agenda system

Most agenda and minutes systems publish a list of upcoming meetings: an
RSS feed, an iCalendar feed, a JSON API or a page. If the `ics` or `rss`
type already reads it, that is enough for a plain listing; the meetings
feed adds what those cannot carry: the agenda rule, the board, a stable id,
the packet, video and minutes links, and the link to your own page for the
meeting.

A small job, run every hour on the same machine, can write it:

1. Read the agenda system's list of meetings for the next few months and
   the last two days.
2. For each meeting write one record: the system's meeting id as `id`, the
   board, the date and start time, whether the agenda is published, and the
   links you have.
3. Keep canceled meetings in the list with `"status": "canceled"`.
4. Write the file whole: write `meetings.json.tmp`, then rename it over
   `meetings.json`, so the collector never reads half a file.

Point a `meetings` source at it with `path`. If the job runs elsewhere,
publish the file at an address and use `url` instead. The collector does
the rest on its own schedule; the meetings appear on the next run.

A system whose records use other names needs no converter: map them with
`fields`. Only a feed that is not JSON at all needs a converter, or a
parser of its own ([Writing a parser](writing-a-parser.md)).

## How search reads meeting questions

The search topic `civic-meetings` reads questions about the meetings of
the town's boards. A **civic meeting** is an event in category
`government` (every event of a meetings source is) whose `meeting_body`
names its board, or whose title names a board or says meeting, hearing,
session, workshop or forum. A field alone makes no meeting: an event of
another category is never one, whatever it carries.

The topic knows the boards from those events (their `meeting_body`, else
the board their title names: "Riverton Village Board Regular Meeting" is
the Riverton Village Board) and from the site setting
`search.meeting_bodies`, which adds short names:

```json
"search": {
  "meeting_bodies": {
    "Riverton Village Board": ["BOT"],
    "Zoning Board of Appeals": ["ZBA"],
    "Historic Review Commission": ["HRC"]
  }
}
```

Each key is a board's name as the events give it, with up to 10 short
names (up to 50 boards). A board named here is known before any meeting of
it is listed, so "hrc" says "No Historic Review Commission meeting is
listed" rather than nothing. Short names are read as typed, never
"corrected" into other words: a short name that looks like a slip of an
event's word still means the board.

**Pick short names that are not everyday words or phrases.** A short name
such as "the board", "trustees" or "council" would take the board's place
in questions about other things. The topic keeps it from the worst ("the
board" inside "the board game night" is not the board), but "the board"
alone, for instance, then always means that board. Initials ("BOT", "ZBA")
are safe.

A board is also asked by the end of its name ("village board" for the
Riverton Village Board), the part before "of" ("zoning board") and the
part after it ("board of appeals"). Every way of asking has at least two
words that are not small words: a board word alone ("board", "council"),
or one word of a name ("trustees"), names no board. A board's name inside
a longer name ("Trustees of Reservations Winter Hike", "Recreation
Commission Ski Trip", "Board Game Night") is that event's, read as with
the topic off.

**At most 60 boards are learned from the events**: those with the most
meetings listed. A site whose events name more (a county feed of every
committee) gets a note in `search.problems()` ("The events name 74
boards; the 60 with the most meetings are found by name"); the others
are still found by their words, as any event. Boards in `meeting_bodies`
are always known. The ways of asking are worked out once for each set of
events, and a question with no board word in it costs nothing more.

| Question | Answer |
|---|---|
| "planning board", "zba" | That board's meetings, soonest first, through the last one listed. |
| "village board", "board of trustees" | The board of exactly that name first. A board that only shares the words (a nearby town's "Maple Hollow Village Board of Trustees", the "Library Board of Trustees") comes only when the question names it, or when no board has exactly that name, and then as a possible match, in the lower part. The same for a part of a name from a board word on ("board of appeals", "town board"). |
| "planing board", "zoning bord" | A small slip in a board's name, beside a word of the name as written, is read as the board, and the correction is shown ("planing" to "planning"). Only for words of four letters or more that no event has; questions about something else ("planing a wedding", "bord games") read exactly as with the topic off. |
| "when is the next planning board meeting" | The same: the next first. When it has no start time yet, the note says so: "The next Planning Board meeting (Thu Jan 7) is listed without a time." |
| "village board meeting tonight", "zba this week", "planning board in january" | That board's meetings in that window. None: "No Planning Board meeting is listed between Fri Jan 1 and Sun Jan 31. The next is Thu Dec 3." When the board's meetings come from a source with the agenda rule (a board with none listed: only when every meetings source has the rule), it adds "Meetings are listed once their agenda is posted." |
| "planning board meeting tonight" at 8:30 PM | **A meeting under way is tonight's.** A meeting with no end time counts as three hours, until midnight at the latest, so the 7:00 PM meeting is the answer, and the one for "watch the planning board meeting". Later that night: "The Planning Board meeting tonight, Thu Dec 3, began at 7:00 PM. The next is Thu Jan 7." That is said only on the day the meeting started: a 9:30 PM Tuesday meeting is not Wednesday's. A canceled or postponed meeting is never under way and never "began": "The Conservation Council meeting on Thu Dec 3 is canceled. The next is Tue Jan 12." |
| "planning board tomorrow morning" | A meeting that day at another time is never "none": "No Planning Board meeting is listed in the morning on Thu Dec 3; the one on Thu Dec 3 is at 7:00 PM." |
| "planning board solar farm", "zba 12 mill street" | **Words beside a board's name** that none of its meetings has: the board's meetings, as possible matches, and "No Planning Board meeting mentions “solar farm”; its meetings are listed." Words one of its meetings has, but none in the window: "No Riverton Village Board meeting between Fri Jan 1 and Sun Jan 31 mentions “budget”. The next is Wed Dec 9." |
| "village board work session", "village board hearing" | That kind of meeting first; the board's other meetings follow as possible matches. When the board has none of that kind: its meetings, and "No Planning Board work session is listed; these are its other meetings." (For a hearing, without the note: boards hold hearings at their meetings.) |
| "is the zoning board meeting canceled" | The board's meetings, and the note answers: "The Zoning Board of Appeals meeting on Thu Dec 10 is not canceled. The one on Thu Dec 17 is canceled." |
| "is there a village meeting tonight", "town meetings", "government meetings", "public hearing" | Any civic meeting (a hearing: those that say hearing), soonest first. |
| "what meetings are this week", "meetings", "next meeting" | Civic meetings first; other events called meetings ("Garden Club Meeting") follow as possible matches. None civic: said so, and the others follow. |
| "planning board agenda", "watch the village board meeting", "zba minutes", "meeting agenda" | The meetings, as above. When the first has no such link: "No agenda is linked for the next Planning Board meeting (Thu Dec 3)." |
| A canceled or postponed meeting first | It stays in its place, marked canceled, and the note says so: "The Zoning Board of Appeals meeting on Thu Dec 17 is canceled. The next is Thu Jan 14." (A question about any meeting: the meeting's own title, "Zoning Board of Appeals on Thu Dec 17 is canceled.") |

What it leaves alone:

- **The school board.** "School board meeting", "board of education",
  "BOE meeting", "PTA meeting": any question with a school word is the
  [school calendar's](search.md#the-school-calendar), as before. The topic
  runs after the school topics and reads nothing in such a question; the
  board of education's meetings are school events (category `schools`),
  never civic ones.
- **Other meetings.** "Mom meetup", "girl scouts meeting", "book club
  meeting", "garden club meeting", "meet santa": read as before, as
  ordinary words. Only a question whose words are all about meetings
  ("meetings", "next meeting", "meeting agenda") or names a civic meeting
  is the topic's. "Hearing" alone is no meeting word ("hearing aid
  clinic"); "public hearing" is. A civic phrase that is part of another
  event's name is that event's: "public hearing aid clinic", "yoga in the
  public meeting room", "village meeting house tour" read as with the topic
  off.
- **Other boards.** A library's or a museum's board, not in category
  `government`, is an ordinary event: "library board" finds it by its
  words.
- Questions about anything else read exactly as with the topic off: the
  tests compare whole readings with it on and off.

## Switching it off

- **The search topic**: leave `civic-meetings` out of `search.topics`
  ([Search topics](search-topics.md#switching-a-topic-off)):
  `"topics": ["school-calendar", "school-sports"]`. Meeting questions are
  then ordinary words, as before the topic, and `meeting_bodies` is ignored
  with a warning.
- **The agenda rule**: `"require_agenda": false` on the source.
- **The type**: do not use it. Nothing else depends on it: the topic reads
  any government event, from `civicplus`, `ics` or a member's form.
- **The links on the card** appear only for events that have them.

## Another town

No code changes:

1. A `meetings` source for your feed, with `fields` for names the reader
   does not know, `page_url` if your news site has a page per meeting, and
   `default_location`.
2. Your boards' short names in `search.meeting_bodies` (initials, not
   everyday words).
3. Nothing else: the topic learns the boards from the events.

The type's file imports nothing from its package, so a town whose feed
needs different reading can copy `civic_meetings.py` into
`collectors/plugins/` under a type name of its own (see
[Writing a parser](writing-a-parser.md)) and change only `meeting_event`.
Keep the shape the topic reads: category `government`, `meeting_body`,
the record's own id (with the final-id mark), and `status`.
