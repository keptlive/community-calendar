# Writing a parser

A parser (the code calls it an **adapter**) turns one kind of calendar page
into events. It is a single Python function. Most are 20 to 40 lines.

This guide builds one from start to finish, then covers the patterns you
will meet on other sites.

- [Before you write one](#before-you-write-one)
- [The shape of a parser](#the-shape-of-a-parser)
- [Worked example](#worked-example)
- [The context: what `ctx` gives you](#the-context-what-ctx-gives-you)
- [Common patterns](#common-patterns)
- [Rules of thumb](#rules-of-thumb)
- [Testing your parser](#testing-your-parser)
- [When something goes wrong](#when-something-goes-wrong)
- [Sharing a parser](#sharing-a-parser)

## Before you write one

Check the cheaper options first. Open the organization's events page and
view its source.

| You find | Do this instead |
|---|---|
| A "Subscribe" or "iCal" link, or `?ical=1` works | Use type `ics` or `ics_recurring`. |
| A Google Calendar embed | Use `ics_recurring` with the calendar's public `.ics` address. |
| `lc-event`, `fsCalendarDate`, `em-item-title`, `data-mec-cell`, `/wp-json/tribe/`, `digitalsports.com` | A built-in type already reads it. See [Data sources](data-sources.md). |
| One odd page you do not want to maintain code for | Use type `firecrawl`. |
| You already have a script that scrapes it | Use type `command` and keep your script. |

Write a parser when the site has a steady structure, none of the above
fits, and you want exact results without a per-run cost.

## The shape of a parser

```python
from registry import adapter

@adapter("my_site", requires=("url",))
def my_site(ctx):
    """One line saying what this reads."""
    page = ctx.get(ctx.src["url"])
    page.raise_for_status()
    events = []
    # ... find each event in page.text ...
    events.append(ctx.event("Story Time", date="2027-03-05", time="10:00 AM"))
    return events
```

That is the whole contract:

1. `@adapter("name")` registers the function. `name` is what a source puts
   in `"type"`. `requires` lists settings a source must have; `--check`
   reports a missing one. Use a name of your own: a plugin that registers a
   built-in type's name (`ics`, `finalsite`, ...) replaces that type for
   every source.
2. The function receives `ctx`, the context for one source.
3. It returns a list of events built with `ctx.event(...)`.

Save the file in `collectors/plugins/`. The collector loads every `.py` file
there. (To keep parsers elsewhere, list folders in the `CALENDAR_PLUGINS`
environment variable.)

You do not handle retries, time limits, bad dates, duplicates, or what
happens when the site is down. The collector does:

- If your function raises an error, the source is marked failed and keeps
  the events it had. So let errors happen; do not wrap everything in
  `try`/`except`.
- Events with a date that is missing, unreadable, in the past or more than
  a year ahead are dropped.
- Each source has three minutes.

## Worked example

The Riverton Community Center publishes a weekly schedule. The page looks
like this (`examples/plugin/sample-page.html`):

```html
<h2>Monday</h2>
<p><strong>6:30pm:</strong> Open Gym <a href="/open-gym">details</a></p>
<p><strong>8:00pm:</strong> Board Games</p>
<h2>Thursday</h2>
<p><strong>10:00am:</strong> Walking Group</p>
```

To follow along, you need nothing but this repository. The saved page and
the finished parser are in `examples/plugin/`.

### 1. Save a copy of the page

Work from a saved copy while you write. It is faster, and the organizer's
site is not fetched over and over. For a real site:

```sh
curl -A "RivertonCalendar/1.0 (+https://calendar.example.org/calendar)" \
  -o /tmp/schedule.html https://the-real-site/schedule
```

The Riverton Community Center is made up, so for this walk-through copy the
page that ships with the example instead:

```sh
cp examples/plugin/sample-page.html /tmp/schedule.html
```

### 2. Add the source

In `config/sources.json`:

```json
"community_center": {
  "name": "Riverton Community Center",
  "type": "weekly_listing",
  "url": "https://www.rivertoncc.example/schedule",
  "weeks": 2,
  "category": "events",
  "locality": "local",
  "location_default": "Riverton Community Center, 3 Park Lane"
}
```

(If you have no `config/sources.json` yet, create one that holds just this
entry inside `{ }`.)

`weeks` is a setting this parser invents. A source may carry any setting
you like; read it with `ctx.src.get("weeks", 4)`.

### 3. Write the parser

Create `collectors/plugins/weekly_listing.py` with the code below, or copy
the finished file: `cp examples/plugin/weekly_listing.py collectors/plugins/`.

```python
import re
from datetime import timedelta
from urllib.parse import urljoin

from eventmodel import clean
from registry import adapter

WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]


@adapter("weekly_listing", requires=("url",))
def weekly_listing(ctx):
    """A page with one heading per weekday and a list of timed activities."""
    page = ctx.get(ctx.src["url"])
    page.raise_for_status()

    events = []
    # One section per <h2>Weekday</h2>, up to the next <h2>.
    for section in re.finditer(r"<h2>\s*(\w+)\s*</h2>(.*?)(?=<h2>|\Z)", page.text, re.S):
        name = section.group(1).lower()
        if name not in WEEKDAYS:
            continue
        for line in re.finditer(r"<strong>\s*(\d{1,2}:\d{2}\s*[ap]m)\s*:?\s*</strong>(.*?)</p>",
                                section.group(2), re.S):
            time, rest = line.group(1), line.group(2)
            link = re.search(r'href="([^"]+)"', rest)
            title = clean(re.sub(r"<a\b.*?</a>", "", rest, flags=re.S))
            if not title:
                continue
            # The page gives a weekday, not dates: write out the next few weeks.
            day = ctx.today()
            day += timedelta(days=(WEEKDAYS.index(name) - day.weekday()) % 7)
            for _ in range(int(ctx.src.get("weeks", 4))):
                events.append(ctx.event(
                    title,
                    date=day.isoformat(),
                    time=time,
                    url=urljoin(ctx.src["url"], link.group(1)) if link else ctx.src["url"],
                ))
                day += timedelta(days=7)
    ctx.log(f"{len(events)} occurrences")
    return events
```

What to notice:

- `ctx.get` fetches the page. Never call `requests` yourself: `ctx.get`
  identifies the calendar, honors `"fetch": "firecrawl"`, and records what
  the site answered.
- `clean()` turns a scrap of HTML into plain text.
- `ctx.event()` fills in the source's name, category, locality and default
  place, and any [`defaults`](data-sources.md#defaults) the source states.
  You pass what the page says.
- `ctx.today()` is today in the site's time zone, not the server's.
- Relative links are made absolute with `urljoin`.

### 4. Try it against the saved page

```sh
python3 collectors/collect.py --try community_center --fixture /tmp/schedule.html
```

```
6 occurrences
status: ok
pages read: 200
  2026-11-30 6:30 PM   Open Gym  @ Riverton Community Center, 3 Park Lane
  2026-11-30 8:00 PM   Board Games  @ Riverton Community Center, 3 Park Lane
  2026-12-03 10:00 AM  Walking Group  @ Riverton Community Center, 3 Park Lane
  ...
6 events. Nothing was saved.
```

(Three activities, written out for two weeks. Your dates will differ.)

`--try` runs one source and prints what it found. `--fixture` answers every
request with your saved file. Nothing is written, so run it as often as you
like. Anything your parser prints shows up here too, and an error shows its
full traceback. Add `--json` to see every field.

### 5. Try it live, then collect

With a real site (the example address does not exist, so these two only
work once `url` points at a real page):

```sh
python3 collectors/collect.py --try community_center     # real request, still saves nothing
python3 collectors/collect.py --source community_center  # for real
```

The events are on the calendar the next time the server refreshes (within
15 minutes, or restart it).

## The context: what `ctx` gives you

### About the source

| | |
|---|---|
| `ctx.key` | The source's key in `sources.json`. |
| `ctx.src` | The source's settings, a dict. `ctx.src["url"]`, `ctx.src.get("weeks", 4)`. |
| `ctx.tz` | The site's time zone (`zoneinfo.ZoneInfo`). |
| `ctx.base_dir` | The folder of `sources.json`, for relative file paths. |

### Fetching

| | |
|---|---|
| `ctx.get(url, **kwargs)` | GET a page. Returns a response with `.status_code`, `.ok`, `.text`, `.json()` and `.raise_for_status()`. Extra arguments (`headers=`, `params=`, `timeout=`) go to `requests`. Add `optional=True` for a page the result can do without (see below). |
| `ctx.post(url, **kwargs)` | POST. Not available when the source uses `"fetch": "firecrawl"`. |

Timeouts are capped at 20 seconds per request. After a 401, 403 or 429,
`ctx.get` raises `SourceHold` and refuses further requests: the site said
no. Let that error through.

### Time

| | |
|---|---|
| `ctx.today()` | Today's date in the site's time zone. |
| `ctx.now()` | Now, with the time zone attached. |
| `ctx.local_now()` | Now as a plain wall-clock value, for arithmetic with plain dates. |
| `ctx.parse_date(text)` | `"March 5, 2027"`, `"3/5/2027"`, `"Sat, Mar 5"` → `"2027-03-05"`, or `""`. Without a year it picks the year that puts the date between two months ago and ten months ahead. |
| `ctx.parse_time(text)` | `"7-9 pm"` → `("7:00 PM", "9:00 PM")`; `"7:30pm"` → `("7:30 PM", "")`. |

### Building events

**`ctx.event(title, date=..., time=..., end_time=..., location=..., description=..., url=..., audience=..., tags=[...], **more)`**

| Argument | Format |
|---|---|
| `title` | Text. |
| `date` | `YYYY-MM-DD`. Use `ctx.parse_date` for anything else. |
| `time`, `end_time` | `7:00 PM`, `7pm`, `19:00`, or `All Day`. A range like `7-9 pm` in `time` is split for you. Leave empty when the page gives none. |
| `location` | Text. Empty uses the source's `location_default`. |
| `description` | Text, or a scrap of HTML. Kept as plain text: tags removed, spacing tidied, up to 2,000 characters; a longer one is cut between words and ends with "…". |
| `url` | The event's own page if it has one, otherwise the listing page. |
| `audience` | Text such as `Kids` or `Adults`. |
| `tags` | A list of words. |
| more | Any optional field from [Event fields](event-schema.md): `cost="Free"`, `registration="required"`, `age_min=6`, `status="canceled"`, `end_date=...`. |

The source's `defaults` fill only what you leave empty, so pass a value
only when the page states it.

**`ctx.from_record(record, mapping=None)`** builds an event from a dict that
uses someone else's field names (a JSON API, JSON-LD). It understands the
common spellings (`name`, `startDate`, `venue`, `price`, …) and returns
`None` when there is no title or date. See
["What a record may look like"](data-sources.md#what-a-record-may-look-like).

### Reporting

| | |
|---|---|
| `ctx.log(message)` | A note shown by `--try` and `--verbose`. `print()` works too. |
| `ctx.mark_checked(when=None)` | Call this when you read live data without `ctx.get` (a local file, a database), so the source counts as checked. Pass `when` (a datetime) if the data is older than now, such as a file's last-written time. |

### Helpers you can import

```python
from eventmodel import clean        # HTML scrap -> plain single-line text
from titletimes import title_time   # "Board Meeting, 5-7 pm" -> ("Board Meeting", "5:00 PM", "7:00 PM")
```

## Common patterns

### Several pages

Stop when a page adds nothing new. Do not rely on a page count.

```python
events, seen = [], set()
for number in range(1, 11):                      # hard upper limit
    page = ctx.get(ctx.src["url"], params={"page": number})
    if page.status_code != 200:
        break
    added = 0
    for block in re.findall(r'<article class="event">(.*?)</article>', page.text, re.S):
        link = re.search(r'href="([^"]+)"', block)
        if not link or link.group(1) in seen:
            continue
        seen.add(link.group(1))
        ...
        added += 1
    if not added:
        break
```

If any page answers with an error, the collector discards the whole result
for this run and keeps the previous events. Half a calendar is worse than
yesterday's calendar.

### Details on each event's own page

Fetch each distinct page once, and keep the count small. Mark the request
`optional=True`: if one event page is missing, that event goes without the
extra detail instead of the whole source being thrown away.

```python
for link in sorted({e["url"] for e in events})[:40]:
    detail = ctx.get(link, optional=True)
    if detail.status_code != 200:
        continue
    ...
```

Often you do not need this at all: add `"enrich": true` to the source and
the server reads event pages for you, a few per pass, gently. It takes the
details from schema.org `Event` data, and from any other page at least a
description ([Descriptions and tags](descriptions.md)).

### A JSON API behind the page

Open the browser's network tab and reload the events page. If the page loads
its events from a JSON address, read that instead of the HTML.

```python
@adapter("rec_api", requires=("url",))
def rec_api(ctx):
    """The recreation department's programs API."""
    reply = ctx.get(ctx.src["url"], params={"from": ctx.today().isoformat()})
    reply.raise_for_status()
    records = reply.json()["programs"]
    return [e for e in (ctx.from_record(r, {"title": "programName", "start": "startsAt",
                                            "location": "facility.name"}) for r in records) if e]
```

If the API needs nothing special, you may not need a parser at all: type
`json` with `events_path` and `map` does the same from `sources.json`.

### Event data embedded in the page (JSON-LD)

Many sites embed `<script type="application/ld+json">` with schema.org
events. `from_record` reads that shape directly.

```python
import json

for block in re.findall(r'<script type="application/ld\+json">(.*?)</script>', page.text, re.S):
    try:
        data = json.loads(block)
    except ValueError:
        continue
    for item in data if isinstance(data, list) else [data]:
        if isinstance(item, dict) and str(item.get("@type", "")).endswith("Event"):
            event = ctx.from_record(item)
            if event:
                events.append(event)
```

### Dates in odd shapes

```python
date = ctx.parse_date("Saturday, March 5")            # "2027-03-05"
start, end = ctx.parse_time("10am to noon")           # ("10:00 AM", "12:00 PM")
```

For a date range ("March 5-7"), pass `end_date=` for a single multi-day
event, or add one event per day when each day stands on its own.

### A page that needs JavaScript

Do not add a browser to your parser. Add `"fetch": "firecrawl"` to the
source; `ctx.get` then returns the page after its scripts have run, and your
parser stays the same.

### Settings for your parser

Read them from `ctx.src` with a default, and say what they mean in the
function's docstring. `--list` prints the first line of that docstring.
Do not reuse the name of a
[setting every source can have](data-sources.md#settings-every-source-can-have),
such as `defaults`: the collector reads those itself.

```python
limit = int(ctx.src.get("max_pages", 5))
```

## Rules of thumb

- **Never guess.** If the page gives no time, pass no time. If it gives no
  year and you cannot be sure, use `ctx.parse_date`, which picks the nearest
  sensible year, or skip the event. The calendar shows "not provided" for
  missing facts; a wrong fact sends someone to a locked door.
- **Do not invent cancellations.** An event missing from the page is simply
  not returned. Set `status="canceled"` only when the organizer says so.
- **Link to the organizer.** `url` should be the most specific page that
  describes the event.
- **Keep ids stable.** The id comes from source, title and date. If the site
  has its own event id, use `ctx.from_record` with an `id` field, or set
  `event["id"]` yourself, so that a renamed event is still the same event.
- **One request where one will do.** Use the listing; fetch detail pages
  only for what the listing lacks.
- **Read text, not layout.** Match on class names and attributes that mean
  something (`event-title`, `datetime="…"`). They survive a redesign more
  often than position does.
- **Let it fail loudly.** A parser that raises keeps yesterday's good data.
  A parser that swallows errors and returns three of forty events replaces
  nothing but hides the problem.

## Testing your parser

`--try … --fixture` is the quick check. For a parser you will keep, add a
test so a later change does not break it. The saved page is the test data.

`collectors/tests/test_my_parser.py`:

```python
import sys
import unittest
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import collect
from registry import load_adapters

HERE = Path(__file__).resolve().parent


class WeeklyListingTest(unittest.TestCase):
    def test_reads_the_schedule(self):
        load_adapters([HERE.parents[1] / "examples/plugin"])   # the folder with the parser
        src = {"name": "Community Center", "type": "weekly_listing",
               "url": "https://www.rivertoncc.example/schedule", "weeks": 1,
               "location_default": "3 Park Lane"}
        settings = {"timezone": "America/Chicago", "user_agent": "Test/1.0",
                    "sources_file": None, "data": None}
        page = collect.FixtureFetcher(src, "Test/1.0", HERE.parents[1] / "examples/plugin/sample-page.html")
        result = collect.run_source("community_center", src, settings, fetch=page)

        self.assertEqual(result["status"], "ok")
        titles = sorted(e["title"] for e in result["events"])
        self.assertEqual(titles, ["Board Games", "Open Gym", "Walking Group"])
        gym = next(e for e in result["events"] if e["title"] == "Open Gym")
        self.assertEqual(gym["time"], "6:30 PM")
        self.assertEqual(gym["url"], "https://www.rivertoncc.example/open-gym")
```

```sh
python3 -m unittest discover -s collectors/tests
```

When you save a real page as a fixture, cut it down to a few events and
remove anything personal (names in comments, email addresses, tracking
ids). Check that the site's terms allow keeping a copy.

## When something goes wrong

| What you see | Likely cause |
|---|---|
| `unknown type "…"` | The plugin file is not in `collectors/plugins/` (or `CALENDAR_PLUGINS`), its name starts with `_`, or the `@adapter` name differs from `"type"`. If the file has an error, the collector says `plugin not loaded: …` with the reason; `--check` shows it too. |
| `--fixture: no such file` | The saved page is not where you said. Save it first (step 1). |
| `status: held`, `0 events` | Your parser returned an empty list. The pattern did not match: print `page.text[:2000]` and compare it with what the browser shows. The page may be built by JavaScript (try `"fetch": "firecrawl"`). |
| `status: held`, pages read `200 404` | A later page failed. Stop paging one step earlier, or check how the site numbers its pages. |
| `status: held`, pages read `403` | The site refused. Do not retry in a loop. Check its terms; ask the organizer; consider `"fetch": "firecrawl"` only if the site permits automated reading. |
| Events found by `--try` but not on the calendar | Dates outside "two days ago to a year ahead" are dropped; `--try` says how many were left out. Or the server has not refreshed yet. |
| Times show "time not provided" | The time text was not a clock the calendar can read (`7`, `evening`). Use `ctx.parse_time`, or pass `7:00 PM`. |
| Every event is on the wrong day | The date was built with the server's clock. Use `ctx.today()` and `ctx.now()`. |
| Strange characters in titles | The page declares the wrong text encoding. Decode `page.content` yourself with the right one. |
| `status: failed` and a traceback | An ordinary bug in the parser. `--try` prints where. |

## Sharing a parser

Parsers for calendar platforms that many towns use are welcome in this
repository. One for a single local business is better kept with your own
deployment, in `collectors/plugins/`.

To contribute one:

1. Move the function into the right file under `collectors/adapters/`
   (`platforms.py` for hosted calendar products, `school_calendar.py` and
   `school_sports.py` for school district calendars and athletics sites,
   `wordpress.py` for WordPress plugins, `feeds.py` for standard formats).
2. Name the type after the platform, not the town.
3. Add a small fixture and a test to `collectors/tests/test_collect.py`.
   Write the fixture by hand in the platform's markup, with made-up events.
   Do not commit a real site's page.
4. Add the type to [Data sources](data-sources.md) with a "how to tell" line.
5. Add an example to `config/sources.example.json` using an `.example`
   domain.
