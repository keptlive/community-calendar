# Community Calendar

A self-hosted events calendar for a town or neighborhood. It gathers events
from the places that already publish them (the library, the schools, town
hall, venues), lets members add more from a photo of a flyer, and gives
everyone one place to look.

It runs on a small server with no cloud services. Data sources are plugins:
use the built-in parsers, point it at [Firecrawl](https://www.firecrawl.dev/)
or any scraper you already have, or write a parser for a site in about
thirty lines.

- **Example deployment:** [croton.forum/calendar](https://croton.forum/calendar)
- **Works well with:** [Community Notify](https://github.com/keptlive/community-notify)
  for sign-in by email, email alerts and notifications on phones, and
  [Community Forum](https://github.com/keptlive/community-forum), whose
  members the calendar can share
- **License:** MIT

## What visitors get

- List and month views, search, and filters that combine: free, kids, adults,
  an exact age, indoors, no registration needed, nearby towns, school dates.
- Add any event to Google Calendar, Apple Calendar or Outlook, or subscribe
  to a feed of the filters you chose.
- A plan you can save without an account and share as a link, with warnings
  when two events overlap or are too close together in different places.
- Registration deadlines as their own reminders.
- "Follow" an event or an organization and see when a date, time or place
  changes; a weekend digest on Thursdays. Delivered by email or to a phone
  when the site has those ([Host integration](docs/host-integration.md)),
  otherwise shown under "Your updates".
- Where every listing came from and when it was last checked.

## What members and organizers get

- **Add an event from a photo.** Take a picture of a flyer; the calendar
  reads it on your own server and fills in the form. The member checks the
  details and publishes. Nothing is published without that check, and the
  photo is not kept.
- Add an event from a link (reads the page's event data) or by typing.
- Repeating sessions that can each be changed or canceled.
- "Suggest a correction" on any listing. Organizers can claim their
  organization and edit its listings once an administrator approves.

## Try it in two minutes

You need Node 22 or newer.

```sh
git clone https://github.com/keptlive/community-calendar.git
cd community-calendar
npm install
npm run demo
```

Open <http://localhost:4873/dev>. You are signed in as a test member, looking
at made-up events for a made-up town. Add one, save a plan, open the month
view.

The demo keeps everything in its own folder, `demo-data/`, so it never mixes
with a real calendar. Delete the folder to start over.

## Set it up for your town

1. **Describe your site.** Copy `config/site.example.json` to
   `config/site.json` and set the name, public address and time zone.
   [Configuration](docs/configuration.md) lists every setting.

2. **List your sources.** Copy `config/sources.example.json` to
   `config/sources.json` and replace the examples with your town's
   organizations. [Data sources](docs/data-sources.md) explains each type.

   ```sh
   python3 -m venv .venv && .venv/bin/pip install -r collectors/requirements.txt
   .venv/bin/python collectors/collect.py --check          # is the file right?
   .venv/bin/python collectors/collect.py --try library    # what does one source find?
   .venv/bin/python collectors/collect.py                  # collect everything
   ```

3. **Start it.** `npm start`, then put it behind HTTPS.
   [Deployment](docs/deployment.md) has the systemd unit and nginx file.

4. **Let people in.** Reading needs no account. To publish or follow, people
   need one. Three ways, all in [Host integration](docs/host-integration.md):
   add Community Notify for sign-in by email with email and phone alerts;
   connect the site you already have; or hand out sign-in links
   (`node bin/calendar-account.js add "Ana Lopez"`).

## Where events come from

Each organization is one entry in `config/sources.json`:

```json
"library": {
  "name": "Riverton Public Library",
  "type": "librarycalendar",
  "url": "https://riverton.librarycalendar.example/events/upcoming",
  "category": "events",
  "locality": "local",
  "location_default": "Riverton Public Library, 12 Mill Street"
}
```

| If the organization has… | Use type |
|---|---|
| An iCalendar (`.ics`) feed or a public Google Calendar | `ics`, `ics_recurring` |
| A WordPress site with The Events Calendar, Events Manager or Modern Events Calendar | `tribe_api`, `events_manager`, `mec` |
| LibraryCalendar, Finalsite or CivicPlus | `librarycalendar`, `finalsite`, `civicplus` |
| A page with no feed and no pattern | `firecrawl` (Firecrawl reads the page and returns the events) |
| A page that needs JavaScript or blocks simple clients | any parser plus `"fetch": "firecrawl"` |
| A scraper you already run (Playwright, Scrapy, Apify, a script) | `command` or `json` |
| A fixed weekly schedule and nothing online | `static_weekly` |
| Something else | [write a parser](docs/writing-a-parser.md) |

The collector is careful by design. A source that fails keeps the events it
had. A missing entry is never treated as a cancellation. A site that says
"no" (HTTP 401, 403 or 429) is left alone until a person decides to try
again. The page shows visitors which sources are fresh and which are not.

## How it fits together

```
organizers' sites ──► collectors/collect.py ──► data/pipeline-events.json
   (feeds, pages)      one parser per source     data/pipeline-sources.json
                                                        │
members ──► photo / link / form ──► server/calendar ◄───┘
                                     │  merges, validates, tracks changes,
                                     │  serves /public/calendar/*
                                     ▼
                        web/calendar (the page)   .ics feeds   notifications
```

| Path | What it is |
|---|---|
| `server.js` | Standalone server: the page, the API, the collector on a timer |
| `server/calendar/` | The calendar as a module you can mount in another Node app |
| `server/calendar/poster/` | Flyer reader: local OCR, optional local language model |
| `collectors/` | The collector (Python): parsers, fetchers, plugin loader |
| `web/calendar/` | The page: plain HTML, CSS and JavaScript, no build step |
| `integrations/` | Adapter for a host application with its own members |
| `test/notify.test.cjs` | The calendar and Community Notify together (runs when that module is present) |
| `config/` | Example site and source settings |
| `deploy/` | systemd and nginx examples |
| `examples/` | A sample scraper for `command`, a sample parser plugin |
| `test/`, `collectors/tests/` | `npm test`, `npm run test:collectors` |

## Documentation

- [Data sources](docs/data-sources.md): every source type and option, Firecrawl, your own scrapers
- [Writing a parser](docs/writing-a-parser.md): step by step, with a worked example
- [Event fields](docs/event-schema.md): what an event can carry
- [Configuration](docs/configuration.md): site settings and environment variables
- [Deployment](docs/deployment.md): a real server, backups, updates
- [Host integration](docs/host-integration.md): accounts and notifications from your own site
- [HTTP API](docs/api.md)
- [Photo reader](docs/photo-pipeline.md): OCR, the optional model, limits

## Privacy

- The calendar stores events, shared plans, and for members their
  preferences and notification history. It stores no passwords.
- Flyer photos are read in memory and discarded. Text read from them is not
  logged.
- The photo reader's language model, if you enable it, must listen on the
  same machine. The code refuses any other address.
- No analytics, no third-party scripts, no external fonts.
- `data/` is private. Keep it out of the web root and in your backups.

## Tests

```sh
npm test                    # server, page logic, flyer reader
npm run test:collectors     # parsers and the collector (needs Python 3.10+)
```

Neither touches the network.

## Contributing

Parsers for more calendar platforms are the most useful contribution. See
[CONTRIBUTING.md](CONTRIBUTING.md).
