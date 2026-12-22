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
| `page_path` | `/calendar` | Where the calendar page is on your site, one part: `/events`. Used in every link. Standalone server only. |
| `page_title`, `page_description`, `og_image` | from the name | Title, description and preview image of the calendar page in search results and shared links. |
| `event_links` | `false` | For search engines and readers without scripts: plain links to the coming events in the page, an event's details in its own page, `/events-sitemap.xml`, and 404 for an event that is gone. Standalone server only. |
| `page` | as shipped | Wording, colours, masthead and footer. See [The page](#the-page). |
| `timezone` | the server's | IANA name such as `America/Chicago`. Every date and time on the site uses it. |
| `timezone_label` | derived | Wording for the zone, e.g. `Central Time`. |
| `locality.home_label` | `In town` | Label for your town in the "Area" choice on the form. |
| `locality.home_match` | empty | Pattern for places that are in town. Used for events from a source that sets no `locality`, and for events members add. |
| `locality.nearby_match` | empty | Pattern for places that are nearby, e.g. `lakeside\|pine hollow\|maple hollow`. A place that matches this and not `home_match` is filed under nearby. |
| `locality.home_key` | `local` | The value stored on in-town events. Change it only to keep data that already uses another value. |
| `locality.nearby_towns` | from `nearby_match` | The nearby towns by name: `["Lakeside", "Maple Hollow", "Pine Hollow"]` (up to 30). While the page shows this town only, it says how many events the nearby towns hold and which: "12 more from Lakeside and Maple Hollow one tap away". Left empty, a `nearby_match` made only of names gives them, written as the events write them; otherwise the page says "nearby towns". |
| `categories` | the four below | The categories events are filed under, in the order the page shows them. See [Categories](#categories). |
| `home_url` | `/` | Where the masthead name and the account button lead. |
| `nav` | none | Masthead links: `[{"label": "Topics", "href": "/"}, {"label": "Calendar", "href": "/calendar"}]`. |
| `footer_links` | none | Footer links, same shape: privacy, terms. |
| `suggest_source_url` | empty | A page where people can suggest a source. Shows a link under the filters. |
| `signin.url` | `home_url` | Where "Sign in" leads. |
| `signin.label` | `Sign in` | |
| `signin.storage_key` | `calendar-account` | Where the page finds the signed-in account in the browser. See [Host integration](host-integration.md). |
| `plan_storage_key` | `calendar-plan` | Where a visitor's saved plan is kept in their browser. |
| `relative_url_base` | empty | Prefix for event links that start with `/`: the event's own link and a meeting's links (agenda, packet, video, minutes, coverage), as a [meetings feed](meetings.md) may give them. Empty drops such links. |
| `user_agent` | `CommunityCalendar/1.0 (+<base_url>/calendar)` | Sent with every request to an organizer's site. Name your calendar and give a page where they can reach you. |
| `photo_enabled` | `true` | The photo and link reader on the "Add an event" form. |
| `tags` | built-in tags | The shared tag vocabulary, for events and questions alike: words to add to a built-in tag (a topic such as `music`, or a facet such as `online` or `free`), tags of your own, phrases that do not count, extra meeting hosts for online links, or `"builtin": false`. Example: `{"add": {"pickleball": ["pickleball"], "online": {"ask": ["livestreamed"]}}, "not": {"art": ["art deco"]}, "meeting_hosts": ["meet.example.org"]}`. See [Descriptions and tags](descriptions.md#adding-words). A bad part is left out with a warning. |
| `search` | see [Search](search.md#settings) | How the search box reads questions: when the weekend starts, the first day of the week, what "next Tuesday" means, the hours of "morning" or "after school", how far ahead to look, holidays (add, replace or turn off), extra synonyms, and the questions offered under the box. |
| `meaning` | off | [Closest in meaning](meaning.md): when a question's strict answer is empty, up to three events nearest in meaning, shown apart from the answers. Off unless `embedder` names an embedding service on the site's own machine: `{"embedder": "http://127.0.0.1:8781/embed"}`. Also `stand_out` (3), `timeout_ms` (2000, at most 5000), `batch` (8). An address with a user name or password leaves it off. The page is told only that it is on. |
| `notify` | none | Standalone server only. Turns on member accounts, email and phone alerts through [Community Notify](host-integration.md#community-notify-accounts-email-and-phone-alerts). The value is that module's options, for example `{"admins": ["clerk@example.org"], "mail": {"mailgun": {"domain": "mail.example.org"}}}`. |
| `notifications` | follows `notify` | UI feature flag controlling the integrated Alerts button, Thursday weekend digest card, inline Community Notify sign-in/push controls, and event Follow buttons. Leave unset to turn on automatically whenever `notify` (or a host `notify()` callback) is configured; set `false` to hide all notification UI, or `true` / `{"enabled": true, "client_url": "/public/notify/client.js", "account_url": "/public/notify/", "push": true, "email": true}` to customize UI integration explicitly. |
| `weather` | off | Optional server-cached National Weather Service daily forecast shown in the 7-day week strip (`{"lat": 41.2084, "lon": -73.8912}`). Fetched on the server (zero third-party browser requests) and cached for 3 hours. |

Unknown settings are ignored. A bad time zone or address stops the server at
startup with a message that says which. A bad value under `search` falls
back to its default, and the server prints a warning that names it.

### The page

A town's calendar differs from another's only in its site config. `page`
holds what the page looks like; without it the page is served as shipped.
The standalone server applies it; a host application that serves
`web/calendar/index.html` itself does not.
`config/site.news.example.json` is a complete example.

| Setting | Meaning |
|---|---|
| `heading`, `intro` | The headline and the lines under it. |
| `links` | Links under the introduction. Every link is `{"label", "href"}`, a path or an `https://` address. |
| `search_placeholder` | The hint in the search box. |
| `add_title`, `add_text` | Wording of the "Add an event" card. |
| `add_events` | `false` hides the "Add an event" buttons and "My events". |
| `theme_color`, `icon`, `apple_icon`, `app_short_name` | The browser's colour, the icons, and the name under the icon on a phone's home screen. |
| `feeds` | RSS feeds the page announces. |
| `stylesheets` | Your own stylesheets, loaded last. |
| `fonts` | `{"text", "display"}`: `.woff2` files to use in place of the shipped faces. |
| `theme` | `news`: a newspaper masthead, navigation and footer in place of the shipped ones. Its colours are the properties at the top of `web/calendar/themes/news.css`. |
| `theme_storage_key` | With `news`: the browser storage key where your site keeps the reader's `light` or `dark`. |
| `masthead` | With `news`: `title`, `tagline`, `place`, `nav` (links), and `more` (links in a menu named `more_label`; `"strong": true` sets one apart). |
| `footer` | With `news`: `title`, `links`, `note`, `note_link` (one link after the note), `related` (links, after `related_label`). |

A setting that cannot be used is left out, and the server prints a warning
that names it. To check a config before using it:

```sh
CALENDAR_TEST_SITES=/path/to/site.json node --test test/town-settings.test.cjs test/start.test.cjs
```

### Categories

Every event has one category, set by its source (`"category"` in
`config/sources.json`) or by the member who adds it. The page shows one
chip per category that has events, with its count, its colour and its
mark, and the same colour and mark on each of its events in the list and
the month grid. Visitors turn categories on and off; links and calendar
feeds can ask for several (`category=sports,events`) or all but some
(`not_category=government`); see [the API](api.md#get-events).

```json
"categories": [
  { "key": "events", "label": "Community", "color": "#2f6f8f", "contrast": "#164a63" },
  { "key": "schools", "label": "School dates", "color": "#66784f", "contrast": "#3e4f27" },
  { "key": "sports", "label": "School sports", "color": "#b4541c", "contrast": "#7a3209" },
  { "key": "government", "label": "Civic meetings", "color": "#7b4f9e", "contrast": "#4f2a6b" }
]
```

That is the default. Each entry:

| Field | Meaning |
|---|---|
| `key` | Lower-case letters, digits and hyphens, up to 32. What sources, links and feeds use. Not `none`: a link's `category=none` means no categories (refused, with a warning). |
| `label` | The chip's and the event's category name. Default: the shipped label, or the key. |
| `color` | `#rrggbb`. Marks the category's chip and events. It must stand out at least 3:1 on the page's white; one that does not is refused, with a warning, and the default for that place is used instead. The shipped ones are over 4:1. Default: the shipped colour, or one of the page's four spare colours in turn. |
| `contrast` | `#rrggbb`, a darker colour used when the visitor's system asks for more contrast (at least 3:1 too, or refused the same way). Default: the shipped one, or `color`. |

Colour is never the only sign: each category also has a mark of its own
shape, by its place in the list (circle, square, triangle, diamond, plus,
downward triangle, bar, star), and its name on every event. The first
eight categories each have their own shape; from the ninth on, the shapes
start again from the circle, so two categories can share a shape (and,
past the four shipped and four spare colours, a colour): their names,
always shown, tell them apart. Keep to eight categories where you can.

- `events` is always a category, and an event filed under a category the
  list does not name is shown under `events`. (Left out of the list, it is
  added first, with a warning.)
- `schools` (school-day notices: closings, early dismissals) is special:
  the page starts with it hidden, and shows it for a question about
  something, in the school-day planning view, with organizations chosen
  by name, and when the visitor turns it on ("Include school-day notices",
  or its chip). The page's feed follows the same rule.
- Up to 12 categories. A bad entry is left out with a warning; a bad list
  keeps the default.

### `search`

```json
"search": {
  "weekend_starts": "Friday 17:00",
  "week_starts": "Monday",
  "next_weekday": "following-week",
  "times_of_day": { "after_school": "15:00-18:00" },
  "default_days": 90,
  "cheap": 10,
  "holidays": { "extra": { "Riverton Days": "second saturday of june" } },
  "synonyms": [["pickleball", "paddle"]],
  "suggestions": ["Today", "This weekend", "For kids", "Free", "Outdoors"],
  "nearby": "include",
  "teams": ["Rams", "Riverton Rams"],
  "school_terms": ["state exams", "moving up day"],
  "meeting_bodies": { "Zoning Board of Appeals": ["ZBA"] },
  "topics": ["school-calendar", "school-sports", "civic-meetings"]
}
```

| Setting | Default | Meaning |
|---|---|---|
| `weekend_starts` | `Friday 17:00` | When the weekend starts: `Friday HH:MM`, `Friday` (all day) or `Saturday` (no time). With `Saturday`, "this weekend" and "next weekend" are Saturday and Sunday only. |
| `week_starts` | `Monday` | First day of the week. |
| `next_weekday` | `following-week` | Or `nearest`. What "next Tuesday" means; the other reading is offered either way. |
| `times_of_day` | morning 06:00-12:00, afternoon 12:00-17:00, evening 17:00-21:00, night 17:00-24:00, late_night 21:00-24:00, tonight 17:00-24:00, lunchtime 11:30-13:30, after_school 14:30-18:00, after_work 17:00-21:00, daytime 06:00-17:00 | Change any of them. |
| `default_days` | `90` | How far ahead a question with no date looks, 1 to 366. |
| `cheap` | `10` | "Cheap" means at most this many dollars. |
| `holidays` | built-in US holidays | `false`: none. `{"extra": {...}}`: add yours. `{"builtin": false, "extra": {...}}`: only yours. Dates are written as in [Search](search.md#settings). |
| `synonyms` | none | Word groups added to the built-in ones. |
| `everyday_words` | none | Words that never name a subject in your town's questions, added to the built-in everyday words (`["yall"]`; letters only): beside the rest of a question they are ignored, and the reading says so. See [Search](search.md), "Everyday words". |
| `narrower` | none | Narrower words a phrase also finds, one way, added to the built-in ones: `{"live music": ["jam session", "open mic"]}`. Up to 100 phrases of up to 20 words. See [Search](search.md#settings). |
| `suggestions` | Today, This weekend, For kids, Free, Outdoors | Up to 8 questions offered under the box. `[]` shows none. |
| `nearby` | `include` | Nearby towns in answers to a question: `include` (marked, ranked a little lower), `offer` (left out, with "Show them"), or `exclude`. |
| `holiday_season` | Saturday before Christmas to New Year's Day | What "over the holidays" means: `{"from": rule, "to": rule}`, each a holiday date (`"12-31"`, `"fourth thursday of november +1"`) or `"<weekday> before MM-DD"`. A `to` on or after `from` in the same year ends the season that December; otherwise it ends in January. |
| `breaks` | `{"winter": "12-24..01-01"}` | School calendar topic. School breaks by name, used when the events hold no school closings: `{"february": "third monday of february..third monday of february +4"}`. Other names of a break reach the same key ("mid-winter recess" and "Presidents' week" find `february`); the list is in [Search](search.md#settings). |
| `teams` | none | School sports topic. The school's team names, up to 20 (`["Rams", "Riverton Rams"]`). Right next to a sport, level, boys or girls, home or away, game, schedule or play word, or alone with at most a day, they mean school sports ("rams game tonight", "when do the rams play"); anywhere else in the question they are ordinary words ("rams bake sale at the game"). Do not list the school's plain name. |
| `school_terms` | none | School calendar topic. Up to 50 more words or phrases that mean "about the school calendar" in your district, such as your state's exam names. |
| `meeting_bodies` | none | Civic meetings topic. The town's boards and councils as the events name them, each with up to 10 short names: `{"Zoning Board of Appeals": ["ZBA"], "Riverton Village Board": ["BOT"]}` (up to 50). A board named here is known before any meeting of it is listed. Use initials, not everyday words: a short name such as "the board" or "trustees" would take questions about other things. See [Civic meetings](meetings.md#how-search-reads-meeting-questions). |
| `topics` | the shipped topics | The [search topics](search-topics.md) that are on, by name, in one list for the server and the page. The shipped topics are `school-calendar`, `school-sports` and `civic-meetings`, and without the list only they are on: `["school-calendar"]` leaves school sports off, exactly as if it were not there (its questions are read as ordinary words, and its setting `teams` is ignored with a warning). A site's own topic is named here too and loaded from `web/calendar/site-topics/<name>.js`; it is on only for a site that names it, and one with a shipped topic's name replaces that topic only there. A name with no topic is ignored with a warning that says which topics are on. This setting is the one switch: leave the script tags in `web/calendar/index.html` as they are. |
| `scoring` | see [Search](search.md#advanced-scoring) | Advanced: the scoring constants and method (`weighted` or `bm25f`). Most sites should leave them. |

Town, school, team and state words belong here, not in the code: see
[Words only your town uses](search.md#words-only-your-town-uses).

The page receives these settings with the rest of the public site settings
(`GET site`).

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
| `BROWSERBASE_API_KEY` | Key for sources with `"fetch": "browserbase"`. Requires the optional Browserbase dependencies. |
| `BROWSERBASE_PROJECT_ID` | Browserbase project to use for those sources. See [Browserbase](data-sources.md#browserbase). |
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
  Friday to Sunday. (The search box's weekend is set separately, under
  `search`.)
- The collector runs every six hours from the server. The page data
  refreshes every 15 minutes.
- The interface is in English and uses US date and time formats.
