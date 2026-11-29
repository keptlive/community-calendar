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
    "name": "Cedar Falls Nature Center",
    "type": "ics",
    "feed": "https://www.cedarfallsnature.example/events/?ical=1",
    "category": "events",
    "locality": "nearby",
    "location_default": "Cedar Falls Nature Center"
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
| `category` | `events` (default), `schools` or `government`. Decides which filter and view the events appear under. |
| `locality` | `local` for your town, `nearby` for neighbors. Visitors see nearby events only when they ask for them. Leave it out for a regional source and each event is filed by its place, using `home_match` and `nearby_match` in the [site config](configuration.md); an event that matches neither counts as local. |
| `location_default` | Used when an event states no place. Usually the organization's address. |
| `url` | The page a visitor should open for this source. Most parsers also read it. |
| `fetch` | `direct` (default) or `firecrawl`. How pages are fetched. See [Firecrawl](#firecrawl). |
| `enrich` | `true` when each event has its own page with structured data. The server then reads up to 20 event pages per pass. What the event page states (title, date, time, place, description, ages, cost, registration) replaces what the listing gave, because the event page is the more exact source. Works for LibraryCalendar and for any page with schema.org `Event` data. |
| `skip_title_re` | Drop events whose title matches this pattern, e.g. `"private\|staff only"`. |
| `skip_location_re` | Drop events whose place matches this pattern. |
| `title_times` | `true` to move a time written in the title ("Board Meeting, 5-7 pm") into the time fields. |
| `locality_rules` | Set the locality from the place: `[{"location_match": "riverton", "locality": "local"}]`. For regional sources that list some events in your town. |
| `location_rules` | Set the place from the title: `[{"title_match": "riverfront concert", "location": "Riverfront Park"}]`. For events an organizer runs away from its own address. |
| `tier` | A number you can use to rank your sources. The calendar does not act on it. |

Patterns are regular expressions and ignore case.

## Built-in types

### `ics`: an iCalendar feed

Most calendar software can publish one. Look for "Subscribe", "Export",
"iCal" or a link ending in `.ics`. On WordPress sites using The Events
Calendar, add `?ical=1` to the events page address.

```json
{ "name": "Cedar Falls Nature Center", "type": "ics",
  "feed": "https://www.cedarfallsnature.example/events/?ical=1" }
```

| Setting | Meaning |
|---|---|
| `feed` | **Required.** The feed address. |
| `date_only_is_all_day` | `true` to show events that have a date but no clock as "All day". By default they show "time not provided". |

Times are converted to your site's time zone. An event the feed marks
`STATUS:CANCELLED` is shown as canceled. Repeat rules are not expanded; use
`ics_recurring` for those.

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
| `recur_horizon` | How many days ahead to write out repeats. Default 60. Events that do not repeat are kept however far ahead they are. |
| `url` | Used as each event's link, since these feeds rarely carry one. |
| `removed_as_canceled` | Default `true`: an occurrence the organizer deleted from a series, or marked canceled, is listed as **canceled**. Set `false` to leave such occurrences out instead. |

Honors end dates and single occurrences that were moved. At most 20
occurrences per series per run.

Why removed occurrences show as canceled: the calendar never deletes a
listing because it went missing, so an occurrence that was already listed
would otherwise stay "scheduled" after the organizer took it out.

### `rss`: an RSS or Atom feed

Each item becomes an event on the item's date (`pubDate` in RSS,
`published` or `updated` in Atom). Only right for feeds that publish one
item per event, dated the day of the event. Items carry no clock time. For a
news feed that happens to mention events, use `firecrawl` instead.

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

Events the site marks as all-day are listed as all-day.

How to tell: open `https://<site>/wp-json/tribe/events/v1/events` in a
browser. JSON with an `events` list means this type will work.

### `events_manager`: WordPress, Events Manager

Reads list pages built from `em-event em-item` blocks and follows `?pno=2`
and so on, up to five pages.

| Setting | Meaning |
|---|---|
| `url` | **Required.** The events list page. |

How to tell: view the page source and search for `em-item-title`.

### `mec`: WordPress, Modern Events Calendar

Reads the monthly grid, then each event's own page for its time. If an
event page or the next month cannot be read, the events found are still
kept (without a time, or for the current month only).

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

With `"enrich": true` the server also reads each event's page for age
groups, program types, registration state and registration dates.

How to tell: search the page source for `lc-event`.

### `finalsite`: Finalsite school calendars

| Setting | Meaning |
|---|---|
| `url` | **Required.** The district's calendar page. |

Times written into titles are moved to the time fields. School calendars
often list rotation days ("A Day", "B Day"); drop them with
`"skip_title_re": "^[A-F] Day$"`. Use `"category": "schools"` so these show
under school dates.

How to tell: search the page source for `fsCalendarDate`.

### `civicplus`: CivicPlus municipal calendars

| Setting | Meaning |
|---|---|
| `url` | **Required.** The address containing `calendar.aspx`, with the `CID` of the calendars you want. |

Use `"category": "government"` for board and committee meetings.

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
| Text | `description`, `details`, `body`, `content`, `excerpt` | text; HTML is stripped |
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
  there is one, otherwise from source, title and date. If an upcoming
  event's page address stays the same while its title or date changes, the
  event keeps its id, so followers are told about the change. Past events
  are never rewritten this way.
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
