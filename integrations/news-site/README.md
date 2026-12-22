# Events from a news site

For a site that already collects the town's events. `import_events.py` turns
its JSON file into the two files the calendar reads, so the calendar runs
without a collector of its own (`CALENDAR_COLLECT=0`). Python 3.11 or newer,
no packages.

## Usage

```sh
cp integrations/news-site/settings.example.json /etc/community-calendar/import.json
python3 integrations/news-site/import_events.py /etc/community-calendar/import.json
```

Run it on a timer, and as a user that may read the events file and write the
calendar's data folder. A file that cannot be read, or that holds no usable
event, changes nothing.

## Configuration

| Setting | Meaning |
|---|---|
| `format` | `snapshot`: `{"checked_at", "sources": {name: receipt}, "events": [...]}`. `listing`: a plain list of events with `start_at`, `end_at`, `exclusive_end_date`, `verification` and `source_status`. |
| `timezone` | The town's time zone. |
| `input`, `output` | The events file, and the calendar's data folder. |
| `owner` | The user the written files belong to, when the importer runs as root. |
| `categories` | Rules, first match wins: `source` (a name or a list), `title` (a pattern), `from` (the category given, `snapshot` only), and `to`. Without a match the given category stays, or `default_category`, or `events`. |
| `locations` | Rules that rewrite a place: `source`, `match` (a pattern), `to`. |
| `location_from_source` | Categories whose events without a place are at the source itself. |
| `location_from_title` | Sources that write the place in the title, after ` @ `. |
| `meeting_url` | `snapshot`: the page about a committee's meetings; `{committee}` is filled in. |
| `meeting_bodies` | `listing`: rules `source`, `title` and the `body` that meets. |
| `mirrors` | `listing`: copies to leave out when the organizer's own list has the same title, day and start: `source` and `host` of the copy, `of` (the organizer), `of_key` (its `official_source_key`). |
| `id_prefix` | `listing`: put before every event id. |

An event that disappears from the file leaves the calendar, unless it is today
or past.
