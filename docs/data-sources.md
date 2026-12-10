# Data sources

Events come from **sources**. A source is one organization's calendar: the
library, the school district, a venue. Each source is an entry in
`config/sources.json`, and each entry names a **type**: the parser that knows
how to read that kind of calendar.

This page covers every built-in type, how to use Firecrawl and your own
scrapers, and the rules the collector follows. To write a parser for a site
none of these fit, see [Writing a parser](writing-a-parser.md).

- [The sources file](#the-sources-file)
- [Settings every source can have](#settings-every-source-can-have)
- [Built-in types](#built-in-types)
- [Firecrawl](#firecrawl)
- [Browserbase](#browserbase)
- [Your own scraper](#your-own-scraper)
- [Running the collector](#running-the-collector)
- [What the collector promises](#what-the-collector-promises)
- [Being a good guest](#being-a-good-guest)

## The sources file

`config/sources.json` is one JSON object. Each key is a short name for a
source (lowercase letters, digits, `_`, `-`). Start from
`config/sources.example.json`.

```json
{
  "library": {
    "name": "Riverton Public Library",
    "type": "librarycalendar",
    "url": "https://riverton.librarycalendar.example/events/upcoming",
    "category": "events",
    "locality": "local",
    "location_default": "Riverton Public Library, 12 Mill Street"
  },
  "nature_center": {
    "name": "Maple Hollow Nature Center",
    "type": "ics",
    "feed": "https://www.cedarfallsnature.example/events/?ical=1",
    "category": "events",
    "locality": "nearby",
    "location_default": "Maple Hollow Nature Center"
  }
}
```

Keys that start with `_` are ignored, so `"_note": "..."` works as a comment,
at the top level or inside a source.

Keep a source's key stable. Events remember it, and so do people who follow
that organization.

Check the file at any time. Nothing is fetched:

```sh
python3 collectors/collect.py --check
```

## Settings every source can have

| Setting | Meaning |
|---|---|
| `name` | **Required.** The organization's name, shown to visitors. |
| `type` | **Required.** Which parser to use. `python3 collectors/collect.py --list` prints them. |
| `category` | `events` (default), `schools`, `sports`, `government`, or a category of the site's own ([Configuration](configuration.md#categories)). Decides which category chip and view the events appear under; a category the site does not have is shown as `events`. (`digitalsports` sources default to `sports`.) |
| `locality` | `local` for your town, `nearby` for neighbors. Visitors see nearby events only when they ask for them. Leave it out for a regional source and each event is filed by its place, using `home_match` and `nearby_match` in the [site config](configuration.md); an event that matches neither counts as local. |
| `location_default` | Used when an event states no place. Usually the organization's address. |
| `url` | The page a visitor should open for this source. Most parsers also read it. |
| `fetch` | `direct` (default), `firecrawl` or `browserbase`. How pages are fetched. See [Firecrawl](#firecrawl) and [Browserbase](#browserbase). |
| `enrich` | `true` (or a pace such as `{"pages": 5, "pause": 10, "per_day": 100, "reread_days": 7}`) when each event has its own page. The server then reads those pages a few at a time, with one pace per site and per family of sites: by default at most 5 requests in any 15 minutes and 100 a day, 10 seconds apart, events within the search window, never-read ones first. What the event page states (title, times, place, description, ages, cost, registration) replaces what the listing gave, but an empty value never wipes the listing's, and a page about another date never moves the listing. Works for LibraryCalendar and any page with schema.org `Event` data; a page without it gives its summary as the description. A refusal (401, 403, 429) pauses page reading on that whole site. See [Descriptions and tags](descriptions.md). |
| `skip_title_re` | Drop events whose title matches this pattern, e.g. `"private\|staff only"`. |
| `skip_location_re` | Drop events whose place matches this pattern. |
| `title_times` | `true` to move a time written in the title ("Board Meeting, 5-7 pm") into the time fields. |
| `locality_rules` | Set the locality from the place: `[{"location_match": "riverton", "locality": "local"}]`. For regional sources that list some events in your town. |
| `location_rules` | Set the place from the title: `[{"title_match": "riverfront concert", "location": "Riverfront Park"}]`. For events an organizer runs away from its own address. |
| `defaults` | Facts that hold for every event from this source, used where an event states none of its own. See [Defaults](#defaults). |
| `tier` | A number you can use to rank your sources. The calendar does not act on it. |

Patterns are regular expressions and ignore case.

### Defaults

Everything from one source often shares facts the feed never states. A
senior center's programs are for older adults; a library's are free. Say it
once, under `defaults`:

```json
{ "name": "Riverton Senior Center", "type": "command",
  "command": ["python3", "scrapers/senior_center.py"],
  "defaults": { "audience": "Older adults", "cost": "Free",
                "tags": ["seniors"], "setting": "indoors" } }
```

A default is used only where an event has no value of its own. What the
organizer's feed states always wins.

| Default | Meaning |
|---|---|
| `audience` | Who the events are for: `Older adults`, `Kids`. |
| `cost` | `Free`, `$5 suggested donation`. |
| `tags` | A list of words. They are added to each event's own tags, without repeats, up to 12 tags in all. |
| `ages` | A list of age groups as you would print them: `["Adults 60+"]`. At most 8, of up to 70 characters each. |
| `setting` | `indoors`, `outdoors`, `online`, `mixed` (indoor and outdoor) or `hybrid` (in person and online). |
| `registration` | `drop-in`, `required`, `opens-soon`, `waitlist` or `closed`. |
| `organizer` | Who runs the events. |
| `accessibility` | Access information, such as "Step-free entrance on Elm Street". |
| `parking` | Where to park. |

An event that gives `unknown` for `setting` or `registration` counts as
saying nothing. `audience` and `ages` say the same thing, so neither default
is used for an event that states either. A default left empty (`""` or
`[]`) is simply not used. The place, the category and the locality have
settings of their own: `location_default`, `category` and `locality`.

Each event lists the fields it took from defaults, for example
`"from_defaults": ["cost", "registration"]` (default tags are added to an
event's own, and `tags` is listed only for an event that had none).
The calendar can then still let what the event's own description plainly
says win: "Tickets are $45. Registration required." is not shown as free
and drop-in, and topics read from the description are added to default
tags ([Descriptions and tags](descriptions.md)).

Works with every type, including `json`, `command`, `firecrawl` and your
own parsers.

A mistake under `defaults` (an unknown name, or a `setting` that is not one
of the words above) is reported by `--check` and at the start of every run,
naming the source and the default. That source is not collected until the
mistake is fixed: it shows as failed, with the reason, and keeps the events
it had.

## Built-in types

Every type keeps an event's description, so search can find words in it.
It is stored as plain text: HTML tags and WordPress shortcodes removed,
spacing tidied, up to 2,000 characters. A longer one is cut between words
and ends with "…". Web addresses and emails in angle brackets, as Outlook
writes them (`<https://…>`), are kept. Which part of each feed or page is
the description is listed in [Descriptions and tags](descriptions.md).

### `ics`: an iCalendar feed

Most calendar software can publish one. Look for "Subscribe", "Export",
"iCal" or a link ending in `.ics`. On WordPress sites using The Events
Calendar, add `?ical=1` to the events page address.

```json
{ "name": "Maple Hollow Nature Center", "type": "ics",
  "feed": "https://www.cedarfallsnature.example/events/?ical=1" }
```

| Setting | Meaning |
|---|---|
| `feed` | **Required.** The feed address. |
| `date_only_is_all_day` | `true` to show events that have a date but no clock as "All day". By default they show "time not provided". |

Times are converted to your site's time zone. An event the feed marks
`STATUS:CANCELLED` is shown as canceled. The description is `DESCRIPTION`,
or the HTML `X-ALT-DESC` when that is all the event has. Repeat rules and extra dates
(`RRULE`, `RDATE`) are not expanded; use `ics_recurring` for those.

How long an event lasts:

- The end is `DTEND`, or the start plus `DURATION` (such as `PT1H30M` or
  `P3D`) when there is no `DTEND`. A length that cannot be read is ignored.
  Reminders (alarms) inside an event are not part of it.
- An all-day event of several days is listed with its last day as the end
  date.
- A timed event that ends on a later day is listed with that end date and
  end time: one span from the start to that time on that day.
- An end more than 31 days after a timed start, or more than 366 days after
  an all-day start, is a mistake in the feed (a wrong year): the event is
  listed without an end, and the collector notes it.

Each event links to its own page when the feed gives one: a web address, or
a path such as `/events/42` (completed with `relative_url_base`, see
[Configuration](configuration.md)). Anything else, or no link, gives the
source's `url`.

An event the collector cannot read (a date such as the 45th of a month, or
the year 9999) is left out and noted; the rest of the feed is kept.

### `ics_recurring`: a feed with repeating events

For public Google Calendars and any feed that says "every Tuesday" with a
repeat rule instead of listing each date.

A public Google Calendar's feed is
`https://calendar.google.com/calendar/ical/<calendar id>/public/basic.ics`.
The calendar id is in the embed code on the organization's page.

```json
{ "name": "Mill Street Brewing", "type": "ics_recurring",
  "feed": "https://calendar.google.com/calendar/ical/EXAMPLE_ID/public/basic.ics",
  "url": "https://www.millstreetbrewing.example/events",
  "recur_horizon": 60,
  "skip_title_re": "private|staff only" }
```

| Setting | Meaning |
|---|---|
| `feed` | **Required.** |
| `recur_horizon` | How many days ahead to write out repeats. Default 60. Events that do not repeat, and dates added with `RDATE`, are kept however far ahead they are. |
| `url` | The link for events that have no `URL` of their own in the feed. These feeds rarely carry one. |
| `removed_as_canceled` | Default `true`: an occurrence the organizer deleted from a series, or marked canceled, is listed as **canceled**. Set `false` to leave such occurrences out instead. |

Honors single occurrences that were moved, and extra dates the organizer
added to a series or to a single event (`RDATE`). An extra date that the
series already has is listed once. An extra date that is also removed
(`EXDATE`) is treated like any other removed occurrence. At most 20
occurrences per series per run.

Ends, links and unreadable events work as for `ics`. A one-off event is
listed exactly as `ics` lists it. Each occurrence of a series lasts as long
as the series's first one, so a weekend camp of two days, or a night that
runs into the next morning, is listed with its end date.

A moved occurrence uses its own link, or else the series's. It also takes
over the listing it replaces: the copy on the old date does not stay behind,
and people following that occurrence are told it moved. This holds for an
occurrence that was moved back, or canceled, too. A listing more than two
days past is left alone.

Why removed occurrences show as canceled: the calendar never deletes a
listing because it went missing, so an occurrence that was already listed
would otherwise stay "scheduled" after the organizer took it out.

### `rss`: an RSS or Atom feed

Each item becomes an event on the item's date (`pubDate` in RSS,
`published` or `updated` in Atom). Only right for feeds that publish one
item per event, dated the day of the event. Items carry no clock time. For a
news feed that happens to mention events, use `firecrawl` instead. The
description is the item's full text (`content:encoded`, or Atom `content`)
when it is longer than the summary.

| Setting | Meaning |
|---|---|
| `feed` | **Required.** |

### `tribe_api`: WordPress, The Events Calendar

Reads the plugin's public API at `/wp-json/tribe/events/v1/events`. Prefer it
to the same site's `?ical=1` export, which stops after a few dozen events.

```json
{ "name": "Lakeside County Parks", "type": "tribe_api",
  "url": "https://parks.lakesidecounty.example/events/", "venue_id": 12 }
```

| Setting | Meaning |
|---|---|
| `url` | **Required.** The events page. The API address is derived from it. |
| `api_base` | The site's address, if the API is not on the same host as `url`. |
| `venue_id` | Keep one venue only. The number is in the venue page's address or in the API output. |
| `pages` | How many pages of 50 events to read. Default 1. |

Events the site marks as all-day are listed as all-day. The description is
the event's text, or its excerpt when the text is empty. The cost is the
plugin's cost field as the organizer wrote it; `0` is listed as `Free`.

How to tell: open `https://<site>/wp-json/tribe/events/v1/events` in a
browser. JSON with an `events` list means this type will work.

### `events_manager`: WordPress, Events Manager

Reads list pages built from `em-event em-item` blocks and follows `?pno=2`
and so on, up to five pages. The short excerpt the list shows
(`em-item-desc`) is the description, and the price range it shows while
bookings are open (`em-event-prices`) is the cost.

| Setting | Meaning |
|---|---|
| `url` | **Required.** The events list page. |

How to tell: view the page source and search for `em-item-title`.

### `mec`: WordPress, Modern Events Calendar

Reads the monthly grid, then each event's own page for its time and its
description (the page's schema.org event, else its `og:description`; a
text that the pages of differently named events share is the site's, and
is not used). If an event page or the next month cannot be read, the events
found are still kept (without a time, or for the current month only).

| Setting | Meaning |
|---|---|
| `url` | **Required.** The page with the monthly calendar. |
| `mec_id` | The calendar's id, to also load next month. Search the page source for `mec_skin_` and use the number that follows. |
| `mec_style` | The monthly view style if the site does not use `simple`. |

How to tell: search the page source for `data-mec-cell`.

### `librarycalendar`: LibraryCalendar.com

Many public libraries use it. The "upcoming events" list is read page by
page, up to 20 pages.

```json
{ "name": "Riverton Public Library", "type": "librarycalendar",
  "url": "https://riverton.librarycalendar.example/events/upcoming",
  "enrich": true }
```

| Setting | Meaning |
|---|---|
| `url` | **Required.** The address ending in `/events/upcoming`. |

The list carries no description. With `"enrich": true` the server also
reads each event's page for its description, age groups, program types,
registration state and registration dates.

How to tell: search the page source for `lc-event`.

### `finalsite`: Finalsite school calendars

| Setting | Meaning |
|---|---|
| `url` | **Required.** The district's calendar page. |

Times written into titles are moved to the time fields. School calendars
often list rotation days ("A Day", "B Day"); drop them with
`"skip_title_re": "^[A-F] Day$"`. Use `"category": "schools"` so these show
under school dates. Search reads school closings ("No School", "Schools
Closed", "Winter Break") only from category `schools`: a school calendar
left at the default `events` gives no closings, and "is there school
tomorrow" then always answers "No school closing is listed" (see
[Search](search.md#the-school-calendar)).

How to tell: search the page source for `fsCalendarDate`.

### `civicplus`: CivicPlus municipal calendars

| Setting | Meaning |
|---|---|
| `url` | **Required.** The address containing `calendar.aspx`, with the `CID` of the calendars you want. |

Use `"category": "government"` for board and committee meetings.

### `chabad`: Chabad community calendars

Reads the community's `/templates/events.htm` list and featured Upcoming
Events articles with one `<section>` and `<h2>` per event. The calendar list
provides Gregorian dates, clock times, descriptions and places. Hebrew
dates, candle-lighting times and reminder controls are not imported as
events. The featured article keeps each event's details or registration
link and description.

```json
{ "name": "Chabad of Riverton", "type": "chabad",
  "url": "https://www.chabadriverton.example/templates/events.htm",
  "fetch": "browserbase", "category": "events", "locality": "nearby" }
```

| Setting | Meaning |
|---|---|
| `url` | **Required.** The community's event listing. Use its canonical address rather than a sharing-service redirect. |
| `urls` | Optional list of one to four pages to read instead of `url`, for a featured article and the full calendar together. Each page must be readable for the source's result to be accepted. |

Use only the featured article's address to collect its highlighted events.
Use the full calendar to include classes and the other events it lists.
The parser reads the window displayed on those pages; it does not invent
future occurrences of a weekly class or browse every date in the calendar.

A date with a year keeps that year. A featured date without a year must
include a weekday that agrees with a nearby date. A stale December listing
is never advanced to the following December just to make it upcoming.
Unclear dates are reported for review. A pair such as `10:30 AM & 7:00 PM`
becomes two sessions; `8:30–10:30 PM` stays one event with an end time.

The calendar's export link supplies an occurrence ID when available. Shared
registration links do not collapse different events or sessions. A listing
that disappears from the rolling calendar is not canceled.

An article and a calendar entry are combined only when their title, date
and start time match, their places do not conflict, and there is just one
possible match. The calendar's occurrence ID and explicit place are kept;
the article can supply its missing registration link. Differently worded
titles are kept separate. Choose the pages when first adding the source:
adding native-calendar coverage to an existing article-only source can
leave older synthetic records alongside the new ones.

Leave `location_default` unset when events include offsite or online venues.
The full calendar's explicit place is retained; a featured article with no
separate venue field keeps its place wording in the description. The parser
does not assume that every event is held at the organization's address.

### `meetings`: a civic meetings feed

A JSON list of the meetings of a town's boards, councils and commissions,
from an agenda system or a local news site, read from a file or an address.
Each meeting becomes an event in category `government` that names its
board (`meeting_body`) and carries its links by name (meeting page,
agenda, packet, video, minutes, coverage). By default a meeting is listed
only once its agenda is published; a canceled or moved meeting is listed
when its agenda was published or it is listed already. The full format
and an example are in [Civic meetings](meetings.md).

| Setting | Meaning |
|---|---|
| `path` or `url` | **Required.** The feed: a file (relative to `sources.json`) or an address. |
| `events_path` | Where the list is, when it is nested. |
| `fields` | The feed's own names for the parts: `{"id": "event_id", "page_id": "meeting_id"}`. |
| `page_url` | The meeting's page, as a template: `"/meeting/{meeting_id}"`. Not used while a name in it is missing. |
| `fallback_url` | The link when there is no page yet: `"/meetings"`. |
| `require_agenda` | Default `true`: no agenda, no event. `true` or `false`, without quotes. |
| `default_location` | The building, for meetings that name no place. |
| `default_body` | The board, for meetings whose record and title name none. |
| `body_names` | The boards to find in longer titles. |

The events are always in category `government`. The event's id comes from
the feed's own meeting id, for good: a meeting stays the same event when
its page appears, its title changes or it moves, and no other meeting ever
takes its id (a feed should carry ids; see [Civic
meetings](meetings.md#ids-and-runs)). A good read is the whole feed: a
meeting dated after today that it no longer has is removed, from the
calendar too; today's and past ones stay. An empty or unreadable feed, or
one with nothing to list, keeps the listings on hand.

How to tell: you have, or can write, a JSON file of meetings; a news site
that keeps a page per meeting usually has one.

### `digitalsports`: school sports schedules

Many school districts publish games and meets on a separate athletics site
run by DigitalSports, at an address like `https://12345.digitalsports.com/`.
Without a source of this type, school sports do not appear at all.

```json
{ "name": "Riverton High School Athletics", "type": "digitalsports",
  "site": "https://riverton.digitalsports.example/",
  "team_name": "Riverton Rams",
  "home_place": "Riverton High School, 40 School Street",
  "places": ["Riverton High School - Lower Field"],
  "category": "sports", "locality": "local" }
```

| Setting | Meaning |
|---|---|
| `site` | **Required.** The athletics site's address. |
| `entity_id` | The school's number on that site. Read from the schedule page when left out. |
| `months` | How many months to read after this one. Default 3, at most 12. One request per calendar month, with a pause between them, from the month of two days ago through this month and the next `months` (on the 1st and 2nd of a month that is last month too, and the far month is still read). Games more than two days old are left out. |
| `team_name` | Put in front of every title, such as `Riverton Rams`, so visitors can tell your school's teams from others. |
| `home_place` | The place for a home game whose entry names none, or whose place is left out (see below). It also counts as one of `places`. |
| `places` | Place names that hold " - " themselves, as the site writes them, such as `["Riverton High School - Lower Field", "Pine Trail - Pine Hollow Academy"]`. Case and punctuation do not matter. Without this, such a place is cut at its first " - ". |
| `notes` | `true` puts the short note the athletics office types after the place ("Senior Night") into the description, and only there. Left out by default: it is free text and may name a student. |
| `category` | `sports` by default (the "School sports" chip). |
| `own_names` | The ways your school is written on the site, such as `["Riverton"]`. Needed only for teams shared with other schools; see below. Whole names only: "Riverton-Lakeside" matches `Riverton`, "Riverton Christian Academy" does not. |

What visitors see. The site writes `Girls (V) Basketball [A]` with
`4:30PM @ Lakeside High School - Lakeside High School - `. The calendar shows:

- the title `Riverton Rams Girls Varsity Basketball at Lakeside High School (away)`,
  or `Riverton Rams Boys JV Soccer vs. Pine Hollow Academy (home)`; when no
  opponent is named, just `(home)` or `(away)`;
- tags for the sport, `boys`, `girls` or `coed`, the level in words
  (`varsity`, `junior varsity` and `jv`, `modified`, `freshman`, `unified`),
  `home` or `away`, and `school sports`, so a search for "jv soccer" finds it;
- the place from the entry (the venue after the opponent); for a home game
  with none, `home_place`; for an away game with none, the opponent's name;
- the start and end time, and a link to the game's page on the site; when
  the clock written in the entry ("6:00PM") differs from the start time
  the site gives (a start of 00:00), the written clock wins; TBA gives the
  date only;
- the site's own wording in the description, so "(V)" still matches;
- `scrimmage` beside home or away ("(away, scrimmage)") and the tag
  `scrimmage` for a title marked `[S]`. `[S]` does not say home or away:
  "Vs" or "@" in the entry does.

Words at the end of a title that only say the game was moved ("[H] -
Rescheduled", "(Make-up Game)", "(Postponed from 12/3)", "- Postponed:
from 12/3") are left out of the title and tags.

The place and the typed note. The site writes `<time> <Vs or @> <opponent> -
<place> - <note>`. The place is the part after the opponent, cut at the
next " - " unless the longer name is `home_place` or one of `places`.
Everything after the place is the note. When a note follows, a place that
is not `home_place` or one of `places` is left out too, since the office
may have typed the note where the place goes: the game then shows
`home_place` (home) or the opponent's name (away). Unless `notes` is true,
no part of the note reaches the title, description, place or tags. The
note is also found when it is written in these ways:

- after an en dash or em dash instead of " - " ("Vs Lakeside – Riverton
  Gym – note"; an em dash always separates, an en dash or other dash when
  a space is on either side);
- on a second line: everything after the first line break or `<br>` of the
  description is note, even a place written there;
- in brackets after the opponent ("@ Lakeside (Bus at 4:30) - Lakeside
  HS - "): the opponent is cut at the bracket;
- after a dash with a space on one side only, inside the opponent or the
  place ("Riverton Gym -note"): cut there.

What cannot be told apart: a note typed into the place itself, with
nothing after it ("Vs Lakeside - Senior Night - "). That text is in the
place's slot, so it is shown as the place. Check the schedule before
turning the source on, and ask the athletics office to type notes after
the place, never in its place.

A game the site marks POSTPONED, PPD or CANCELLED shows as postponed or
canceled: in the title, or as the first word of a part of the typed note.
A note that only mentions the word ("makeup of the postponed game") changes
nothing, and "Postponed from 12/3", "Postponed (from 12/3)", "Postponed:
from 12/3" or "PPD from 12/3" is the makeup game, not a postponed one. Each game keeps its identity through the site's own game number,
so a rescheduled game stays the same event for its followers.

Teams shared with other schools. When two or three schools field one team,
the site lists that team's home games under the team's own name
(`@ Riverton-Lakeside`), marks them away and names no opponent. Without
help the calendar would show "at Riverton-Lakeside (away)". Set
`"own_names": ["Riverton"]` and such a game is shown as a home game without
an opponent, at the place the entry gives (your school or the partner's).

The site answers one calendar month per request, whatever range is asked,
and only when the range starts on the first of the month. This type asks
that way; if you write your own reader for such a site, do the same.

Games are filed under the `sports` category (the page's "School sports"
chip, its own colour and mark) unless the source sets another `category`;
a feed or link of school sports only is `category=sports`
([API](api.md#links-to-the-calendar-page)). Leave `location_default` out:
away games would get your school's address. Set `home_place` instead.

How to find the address: open the district's or school's athletics page and
follow its "Schedule" link. It leads to
`https://<number>.digitalsports.com/pages/schedule/schedule.php`. Use the
part before `/pages` as `site`. If the site lists several schools, open the
schedule of the one you want and look in the page source for
`entityId: '1234'`; set that number as `entity_id`.

To try it with a saved answer, save one month of the schedule as JSON (the
list the schedule page loads from `schedule-json.php`), set `entity_id`,
and run `--try <key> --fixture month.json`. Every month then reads that file.

This type sends POST requests the way the schedule page does, so it needs
the direct fetcher (not `"fetch": "firecrawl"`). If the months read hold no
games at all (between seasons), the source keeps what it had and shows as
held until games appear; it is tried again every run.

How to tell: the address contains `digitalsports.com`.

### Adapting the school types to another district

The two school types each have their own file, so they can be read, copied
and changed without touching the others:

| Type | File | What search does with it |
|---|---|---|
| `finalsite` | `collectors/adapters/school_calendar.py` | The school calendar topic reads closings, breaks and half days from these entries ([Search](search.md#the-school-calendar)). |
| `digitalsports` | `collectors/adapters/school_sports.py`, with its helpers and tables (`_LEVELS`, `_TEAMS`, the status words, `_matchup`, `_sports_event`) | The school sports topic reads sports, levels, boys or girls and home or away from the titles and tags ([Search](search.md#school-sports)). |

**Another district on the same product needs no code.** For Finalsite: a
new source with the district's calendar `url`, `"category": "schools"`, and
`skip_title_re` for its rotation days. For DigitalSports: `site`,
`team_name`, `home_place`, and `places` or `own_names` when the site needs
them. A level mark the table does not know ("(9TH)") is kept as written, in
the title and as a tag; to write it out in words, add it to `_LEVELS` in
`school_sports.py`.

**A district calendar on another product.** Try the built-in types first:
many district calendar products also publish an iCal feed (`ics`). If none
fits, copy `school_calendar.py` into `collectors/plugins/` (see
[Writing a parser](writing-a-parser.md)), give the type a name of its own
in `@adapter("...")`, after the product, and change only how dates and
titles are found. The copy must not keep the name `finalsite`: a plugin
with a built-in type's name replaces the built-in type for every source.
Keep three things, which the search depends on:

- `"category": "schools"` on the source: closings are read only from that
  category.
- The titles as the district writes them ("No School - Winter Recess",
  "Schools Closed", "Half Day"): the search reads closings from the title.
- One event per closing day or one event over several days: both work.
  An entry of 61 days or more (its last day 60 or more days after its
  first) is not read as a closing.

**An athletics schedule on another product.** Copy `school_sports.py` the
same way, with a type name of its own instead of `digitalsports` (the file
imports nothing from its package, so the copy loads as it is), and replace
the reading of the product's pages. The functions
that do not depend on the product (`_matchup` for "Vs Lakeside - Riverton
Gym - note", `_own_team`, `_clock`, the status words) can be imported from
`adapters.school_sports` instead of copied. Whatever the product, give each
game the same shape, since that is what the school sports topic reads:

- a title such as `Riverton Rams Girls Varsity Basketball at Lakeside High
  School (away)` or `... vs. Lakeside High School (home)`;
- tags: the sport in lower case, `boys`, `girls` or `coed`, the level in
  words (`varsity`, `junior varsity` and `jv`, ...), `home` or `away`, and
  `school sports`;
- `status` `postponed` or `canceled` when the site says so, and the site's
  own game number as `id`, so a rescheduled game stays the same event;
- `"category": "sports"` on each game (as `digitalsports` sets it unless the
  source names another).

Typed notes may name students: leave them out unless the source asks for
them, as `digitalsports` does with `notes`.

### `static_weekly`: a fixed weekly schedule

For something that happens every week and is published nowhere a program can
read: a farmers market, a standing meetup.

```json
{ "name": "Riverton Farmers Market", "type": "static_weekly",
  "event_title": "Riverton Farmers Market",
  "weekday": 5, "time": "8:30 AM", "end_time": "1:00 PM",
  "until": "2027-10-30",
  "url": "https://www.rivertonmarket.example/" }
```

| Setting | Meaning |
|---|---|
| `event_title` | **Required.** |
| `weekday` | **Required.** Monday is 0, Sunday is 6. |
| `until` | **Required.** The last date, `YYYY-MM-DD`. A season that ended must not run on forever, so there is no "forever". Check the organizer's site and move the date forward by hand. |
| `time`, `end_time`, `description` | Optional. |

The page lists these sources as "organizer update needed", because nobody
checks them automatically. After `until` has passed, nothing more is
listed and the status stays the same until you move the date.

### `manual`: no automatic collection

An organization you want listed under source coverage, whose events members
add by hand. Nothing is fetched.

## Firecrawl

[Firecrawl](https://www.firecrawl.dev/) fetches a page in a real browser and
can return either the page or structured data read from it. The calendar
uses it in two ways. Both need an API key for regular use:

```sh
export FIRECRAWL_API_KEY=fc-...
# Self-hosted Firecrawl: also set its address
export FIRECRAWL_API_URL=https://firecrawl.internal.example
```

Put these in the environment of whatever runs the collector (the systemd
unit's `EnvironmentFile`, or your shell). Never in `sources.json`.

### As the fetcher for a built-in parser

The site fits a parser above, but needs JavaScript or turns away simple
clients. Keep the parser and add `"fetch": "firecrawl"`:

```json
{ "name": "Depot Theater", "type": "events_manager",
  "fetch": "firecrawl",
  "firecrawl": { "wait_ms": 2000 },
  "url": "https://www.depottheater.example/events/" }
```

Firecrawl returns the page's HTML and the parser reads it as usual. Each
page fetched is one Firecrawl request, so a parser that follows five pages
makes five. This works for HTML pages; feeds and APIs (`ics`, `tribe_api`,
`json`) should stay on `direct`.

### As the parser: type `firecrawl`

The page has no feed and no pattern a parser can rely on. Firecrawl renders
it and a language model returns the events:

```json
{ "name": "Riverton Arts Council", "type": "firecrawl",
  "url": "https://www.rivertonarts.example/whats-on",
  "prompt": "Only list public events. Ignore classes that have already started.",
  "category": "events", "locality": "local",
  "location_default": "Riverton Arts Center" }
```

| Setting | Meaning |
|---|---|
| `url` | **Required** (or `urls`). The page that lists events. |
| `urls` | Several pages, up to 10: `["…/events?page=1", "…/events?page=2"]`. |
| `prompt` | Extra guidance in plain words. |

Things to know:

- A model reads the page, so a result can be wrong. Each event links back to
  the organizer's page so visitors can check. Prefer a feed or a markup
  parser whenever the site has one.
- When a date has no year, the next occurrence is assumed. Events outside
  the next 12 months are dropped.
- Structured extraction costs more Firecrawl credits than a plain fetch.
  The collector runs every six hours by default.

### Options for both

Under `"firecrawl": { ... }` in the source:

| Option | Meaning |
|---|---|
| `wait_ms` | Wait this long for the page's scripts before reading. |
| `max_age_ms` | Accept Firecrawl's cached copy if it is this fresh. Default 0: always fetch live. A calendar that changes rarely can use `3600000` (one hour) to save credits. |
| `timeout_ms` | Firecrawl's own time limit for the page. |
| `main_content` | `true` to drop navigation, headers and footers before reading. |

If Firecrawl itself fails (bad key, no credits, outage), the source is marked
"failed" and keeps its events. That is different from the organizer's site
refusing access, which puts the source on hold.

## Browserbase

[Browserbase](https://www.browserbase.com/) runs a remote browser for an
existing HTML parser. Choose it per source with `"fetch": "browserbase"`;
the ordinary collector does not need a Browserbase account or Playwright.
This integration reads public HTML pages with GET. Feed downloads, JSON
APIs, POST-based parsers and authenticated requests should keep their
existing fetch method.

Install the optional Python dependency in the collector's environment:

```sh
.venv/bin/pip install -r collectors/requirements-browserbase.txt
```

Set `BROWSERBASE_API_KEY` and `BROWSERBASE_PROJECT_ID` in the calendar
service's environment. Keep them in its private secrets file, as described
in [Configuration](configuration.md#secrets). No local browser download or
additional language model is needed.

Add the source to the existing `sources.json` object, keeping the other
entries. For example:

```json
"chabad": {
  "name": "Chabad of Riverton",
  "type": "chabad",
  "fetch": "browserbase",
  "url": "https://www.chabadriverton.example/templates/events.htm",
  "category": "events",
  "locality": "nearby"
}
```

Then check the settings, preview that source and collect it:

```sh
.venv/bin/python collectors/collect.py --check
.venv/bin/python collectors/collect.py --try chabad --json
.venv/bin/python collectors/collect.py --source chabad
```

These commands use the same site, source and data settings as the server;
set `CALENDAR_SITE_CONFIG`, `CALENDAR_SOURCES_FILE` and `CALENDAR_DATA_DIR`
when those files live elsewhere. The live preview creates Browserbase
sessions but saves no events. Check its dates, venues and links before the
collection command. The calendar's existing six-hour collection schedule
will then refresh the source; no separate cron job is needed.

Optional settings under `"browserbase": { ... }`:

| Setting | Meaning |
|---|---|
| `wait_selector` | Wait for a CSS selector after the document loads. Leave it out when the listing is present in the initial document. |
| `wait_ms` | Extra time for scripts, from 0 to 5,000 milliseconds. Default 0. |
| `timeout_ms` | Page navigation or element wait limit, from 1,000 to 20,000 milliseconds. Default 20,000, also limited by the parser's request timeout. |

Every page request creates a session and requests its release afterwards,
including when extraction fails. Sessions also have a two-minute server
timeout if the collector is interrupted. A source with two pages normally
uses two sessions per collection; redirects can add more. Browserbase usage
is billed by that service.

Browserbase errors (such as an invalid key or exhausted allowance) fail the
source and keep its saved events. A refusal or bot-check page from the
organizer goes through the collector's existing hold rules. Redirects also
go through those rules. Switching fetchers does not clear an existing hold.
The integration does not solve CAPTCHAs or enable proxy or stealth options.

The session lifecycle follows Browserbase's official
[create-session](https://docs.browserbase.com/reference/api/create-a-session)
and [release-session](https://docs.browserbase.com/reference/api/update-a-session)
APIs, with Playwright connected over CDP.

## Your own scraper

If you already scrape a site with Playwright, Scrapy, Apify, a spreadsheet
export or a cron job, you do not need to rewrite it. Two types take events
from outside:

### `command`: run a program

The collector runs your program and reads the JSON it prints.

```json
{ "name": "Riverton Senior Center", "type": "command",
  "command": ["python3", "scrapers/senior_center.py"],
  "url": "https://www.rivertonseniors.example/programs",
  "category": "events", "locality": "local",
  "location_default": "Riverton Senior Center" }
```

| Setting | Meaning |
|---|---|
| `command` | **Required.** The program and its arguments, as a list. No shell is involved. |
| `timeout` | Seconds. Default 120, at most 170. |
| `events_path`, `map` | As for `json`, below. |

The contract:

- Print a JSON list of events, or `{"events": [...]}`, on standard output.
  Print nothing else there; use standard error for logging.
- Exit with status 0. Any other status means "it failed": the calendar keeps
  the events it had.
- The program runs in the folder that holds `sources.json` and receives
  `CALENDAR_SOURCE_KEY`, `CALENDAR_SOURCE_NAME`, `CALENDAR_SOURCE_URL`,
  `CALENDAR_TIMEZONE` and `CALENDAR_USER_AGENT`.

`examples/scraper-command/scrape.py` is a complete example. Any language
works.

Commands come from your own configuration file. Never build one from text a
visitor supplied.

### `json`: read a JSON document

From an address:

```json
{ "name": "Lakeside Events Board", "type": "json",
  "feed": "https://api.lakesideevents.example/v1/events?town=riverton",
  "headers": { "Authorization": "Bearer ${LAKESIDE_API_KEY}" },
  "events_path": "data.items",
  "map": { "title": "headline", "start": "when.begin", "end": "when.finish", "location": "place" } }
```

Or from a file that another tool writes on its own schedule:

```json
{ "name": "Riverton Rec Department", "type": "json", "path": "incoming/rec.json" }
```

| Setting | Meaning |
|---|---|
| `feed` or `path` | **One is required.** An address, or a file (relative to the folder of `sources.json`). |
| `headers` | Request headers. `${NAME}` is replaced by that environment variable, so keys stay out of the file. If the variable is not set, the source fails with a message that says so and no request is made. With headers set, redirects are not followed, so a key is never passed on to another address: use the final address in `feed`. |
| `events_path` | Where the list is inside the document: `"data.items"`. Without it the collector looks for a top-level list, or `events`, `items`, `data` or `results`. |
| `map` | Where a field is when the name differs: `{"title": "headline", "start": "when.begin"}`. Dots walk into nested objects. |

### What a record may look like

Both types are forgiving about names and formats:

| For | These names work | Formats |
|---|---|---|
| Title | `title`, `name`, `summary`, `event_name`, `headline` | text |
| Start | `date` (+ `time`), or `start`, `start_date`, `startDate`, `start_time`, `datetime`, `dtstart`, `begin`, `starts_at` | `2027-03-05`, `2027-03-05T19:00:00-06:00`, `March 5, 2027 7pm`, seconds since 1970 |
| End | `end_time`, or `end`, `end_date`, `endDate`, `dtend`, `ends_at` | same |
| Place | `location`, `venue`, `place`, `address`, `where` | text, or an object with `name` and `address` |
| Link | `url`, `link`, `event_url`, `href`, `permalink` | address |
| Text | `description`, `details`, `body`, `content`, `excerpt` | text or HTML; kept as plain text, up to 2,000 characters |
| Cost | `cost`, `price`, `admission`, `fee` | text, or `0` for free |
| Identity | `id`, `uid`, `guid` | anything stable |

A time with a UTC offset is converted to your site's time zone. A time
without one is taken as local. A start that is only a clock (`"7:00 PM"`)
is read as the time and needs a `date` beside it. A record needs at least a
title and a date; others are skipped.

Give records an `id` when the site has one, so an event keeps its followers
when its title or date changes. If several records share one id (the
sessions of one program), the earliest keeps it and the others get their
own.

For a file (`path`), "last checked" is the time the file was last written,
so a scraper that stops running shows up as stale.

All other fields in [Event fields](event-schema.md) (`cost`, `registration`,
`age_min`, `status`, …) are passed through under their own names.

## Running the collector

```sh
python3 collectors/collect.py                  # every source
python3 collectors/collect.py --source library # one source
python3 collectors/collect.py --verbose        # with each parser's notes
python3 collectors/collect.py --try library    # run one, print the result, save nothing
python3 collectors/collect.py --retry-held     # also try sources that are on hold
python3 collectors/collect.py --forget library # remove one source's events, here and on the page
python3 collectors/collect.py --check          # check sources.json
python3 collectors/collect.py --list           # list the types
```

The server runs the collector for you every six hours when it finds
`config/sources.json` (set `CALENDAR_COLLECT=0` to turn that off and use
cron instead). Either way the collector locks its data folder, so two runs
never overlap.

It writes two files into the data folder, which the server reads:

| File | Contents |
|---|---|
| `pipeline-events.json` | Every collected event. |
| `pipeline-sources.json` | Per source: status, last successful check, HTTP results. |

Events older than 400 days are dropped (`--keep-past-days` changes that; 0
keeps everything).

### Source status

Visitors see this under "Source freshness & coverage".

| Status | Meaning |
|---|---|
| `ok` | Read successfully on the last run. |
| `failed` | Could not be read (site down, page changed, scraper error). Tried again next run. |
| `held` | The site refused access, or returned an incomplete result. After a refusal (401, 403, 429) it is not tried again until `--retry-held`. That command also lifts a pause the server set while reading event pages of an `enrich` source. |

A source whose event pages the server reads (`enrich`) also shows when that
reading is paused: when its pages' site refused a request (401, 403, 429),
or its own listing was refused or is held, it is shown as "Event pages
paused", with the reason, while its listing keeps its own status and keeps
being refreshed. `--retry-held` lifts the pause.
| `manual-refresh-required` | Not collected automatically (`manual`, `static_weekly`). |

## What the collector promises

- **Last good data stays.** A source that fails or returns nothing changes
  nothing. Its events and its last successful check time are kept.
- **Missing is not canceled.** An event that drops out of a feed stays
  listed. Only an explicit signal from the organizer (a canceled status in
  the feed, or an edit by a verified organizer) cancels an event.
- **A complete answer or none.** If any page of a source returns an error,
  the whole result for that source is discarded for this run.
- **Refusals are respected.** After a 401, 403 or 429 the collector makes no
  further request to that source, in this run or later ones, until a person
  runs `--retry-held`.
- **Events keep their identity.** An id comes from the source's own id when
  there is one, otherwise from source, title and date. An event whose
  title, date and start time stay the same keeps its id, even if its page
  address changes. If an upcoming event's page address stays the same while
  its title or date changes, the event keeps its id, so followers are told
  about the change. The occurrences of a repeating series share one page,
  so one never takes over another's id this way; a moved occurrence keeps
  the id of the one it replaces. No two events ever end up with the same
  id, or with each other's. Events more than two days past are never
  rewritten this way.
- **Only whole records.** An event with no title or no real date does not
  leave the collector, and the server skips any such record it is handed,
  so one bad entry cannot stop the rest from refreshing.
- **One slow source cannot stall the rest.** Each source runs in its own
  process with a three-minute limit.
- **Only the next year.** Events more than two days old or more than 365
  days ahead are not taken from a fresh read.

## Being a good guest

You are reading other people's websites on a schedule. Please:

- Identify yourself. Set `user_agent` in `config/site.json` to your
  calendar's name and a page where an organizer can reach you. Every request
  carries it.
- Prefer a feed or an API over scraping pages. Ask the organizer; many are
  glad to be listed and can switch a feed on.
- Read the site's terms and `robots.txt` before adding it. The collector
  does not do that for you.
- Leave the six-hour interval alone unless you have a reason.
- When a source goes on hold, find out why before retrying.
