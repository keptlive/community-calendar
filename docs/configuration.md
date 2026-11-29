# Configuration

Three things are configured:

| What | Where |
|---|---|
| Your site: name, address, time zone, wording | `config/site.json` |
| Where events come from | `config/sources.json`, see [Data sources](data-sources.md) |
| How the processes run: ports, folders, keys | environment variables |

Neither config file is in the repository. Copy the `.example.json` files and
edit the copies.

## `config/site.json`

Everything is optional. With no file at all the calendar runs as "Community
Calendar" on `http://localhost:4873` in the server's time zone.

```json
{
  "name": "Riverton Community Calendar",
  "short_name": "Riverton",
  "base_url": "https://calendar.example.org",
  "timezone": "America/Chicago"
}
```

| Setting | Default | Meaning |
|---|---|---|
| `name` | `Community Calendar` | Page title, masthead, calendar feeds, emails. |
| `short_name` | empty | Your place's name. Used in phrases: "Your Riverton weekend", "Today in Riverton", "Our Riverton plan". Leave empty for neutral wording. |
| `tagline` | `Local events. Familiar faces.` | Small line under the name. |
| `region_label` | empty | Small line above the headline, e.g. `RIVERTON & OUR NEIGHBORS`. Hidden when empty. |
| `base_url` | `http://localhost:4873` | The public address, no trailing slash. Used in every link the calendar hands out (feeds, emails, shared plans) and to check that write requests come from your own page. **Set this for a real site.** |
| `timezone` | the server's | IANA name such as `America/Chicago`. Every date and time on the site uses it. |
| `timezone_label` | derived | Wording for the zone, e.g. `Central Time`. |
| `locality.home_label` | `In town` | Label for your town in the "Area" choice on the form. |
| `locality.home_match` | empty | Pattern for places that are in town. Used for events from a source that sets no `locality`, and for events members add. |
| `locality.nearby_match` | empty | Pattern for places that are nearby, e.g. `lakeside\|cedar falls`. A place that matches this and not `home_match` is filed under nearby. |
| `locality.home_key` | `local` | The value stored on in-town events. Change it only to keep data that already uses another value. |
| `home_url` | `/` | Where the masthead name and the account button lead. |
| `nav` | none | Masthead links: `[{"label": "Topics", "href": "/"}, {"label": "Calendar", "href": "/calendar"}]`. |
| `footer_links` | none | Footer links, same shape: privacy, terms. |
| `suggest_source_url` | empty | A page where people can suggest a source. Shows a link under the filters. |
| `signin.url` | `home_url` | Where "Sign in" leads. |
| `signin.label` | `Sign in` | |
| `signin.storage_key` | `calendar-account` | Where the page finds the signed-in account in the browser. See [Host integration](host-integration.md). |
| `plan_storage_key` | `calendar-plan` | Where a visitor's saved plan is kept in their browser. |
| `relative_url_base` | empty | Prefix for event links that start with `/`. Empty drops such links. |
| `user_agent` | `CommunityCalendar/1.0 (+<base_url>/calendar)` | Sent with every request to an organizer's site. Name your calendar and give a page where they can reach you. |
| `photo_enabled` | `true` | The photo and link reader on the "Add an event" form. |
| `notify` | none | Standalone server only. Turns on member accounts, email and phone alerts through [Community Notify](host-integration.md#community-notify-accounts-email-and-phone-alerts). The value is that module's options, for example `{"admins": ["clerk@example.org"], "mail": {"mailgun": {"domain": "mail.example.org"}}}`. |

Unknown settings are ignored. A bad time zone or address stops the server at
startup with a message that says which.

## Environment variables

### Server

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `4873` | |
| `HOST` | `127.0.0.1` | Keep it on loopback behind a proxy. |
| `CALENDAR_DATA_DIR` | `./data` | Private data folder. |
| `CALENDAR_SITE_CONFIG` | `config/site.json` | |
| `CALENDAR_SOURCES_FILE` | `config/sources.json` | |
| `CALENDAR_BASE_URL` | from the site config | Overrides `base_url`. |
| `CALENDAR_PYTHON` | `.venv/bin/python`, else `python3` | Python that runs the collector. |
| `CALENDAR_COLLECT` | on | `0`: do not run the collector from the server. Use cron instead. |
| `CALENDAR_TRUST_PROXY` | off | `1`: take the visitor's address from `X-Forwarded-For`. Set it only behind your own proxy. |
| `CALENDAR_NOTIFY_MODULE` | `community-notify` | Where the Community Notify module is, when the site config has a `notify` section: a folder, or the package name if it is installed with npm. |
| `MAILGUN_API_KEY` | none | The email key for Community Notify. Keep it in the secrets file. |

`node server.js --dev` starts preview mode: a test member at `/dev`, and
write requests are accepted from any origin. Never use it on a public
address.

### Collector

| Variable | Meaning |
|---|---|
| `FIRECRAWL_API_KEY` | Key for Firecrawl sources. |
| `FIRECRAWL_API_URL` | Address of a self-hosted Firecrawl. Default `https://api.firecrawl.dev`. |
| `CALENDAR_PLUGINS` | Extra folders of parser plugins, separated like `PATH`. |
| `CALENDAR_TIMEZONE`, `CALENDAR_USER_AGENT` | Override the site config. The server sets both when it starts the collector. |
| any name used as `${NAME}` in a `json` source's `headers` | Keys for other services. |

The collector also reads `CALENDAR_DATA_DIR`, `CALENDAR_SITE_CONFIG`,
`CALENDAR_SOURCES_FILE` and `CALENDAR_BASE_URL`, and has matching
command-line options (`--data`, `--site`, `--sources`).

### Photo reader

| Variable | Default | Meaning |
|---|---|---|
| `CALENDAR_OCR_PYTHON` | `python3` | Python with Pillow, for OCR. |
| `CALENDAR_LOCAL_MODEL_URL` | none | Address of the local model, e.g. `http://127.0.0.1:8098`. Must be loopback HTTP. Without it the reader works from OCR alone. |
| `CALENDAR_LOCAL_MODEL_NAME` | `calendar-poster` | Model name sent in the request. |
| `CALENDAR_MODEL_TIMEOUT_MS` | `60000` | Time allowed for the model, at most 60 seconds. |

See [Photo reader](photo-pipeline.md).

## Secrets

Keep keys in a file only root and the service can read, and load it from the
systemd unit:

```ini
EnvironmentFile=/etc/community-calendar/secrets.env
```

```sh
# /etc/community-calendar/secrets.env   (chmod 600)
FIRECRAWL_API_KEY=fc-...
```

Nothing secret belongs in `site.json` or `sources.json`.

## Fixed behavior

Some things are not settings:

- The weekend digest goes out on Thursday from 4 p.m. site time and covers
  Friday to Sunday.
- The collector runs every six hours from the server. The page data
  refreshes every 15 minutes.
- Categories are `events`, `schools` and `government`.
- The interface is in English and uses US date and time formats.
