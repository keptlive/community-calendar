# Descriptions and tags

Search and the filters can only use what an event says. Many listings carry
a title and a time and nothing else, so the calendar gathers each event's
description wherever it can, and reads a few plain facts and topics from it:
whether it is online, outdoors or indoors, whether people must sign up, what
it costs, and what it is about (music, comedy, film...).

- [Where descriptions come from](#where-descriptions-come-from)
- [Reading each event's own page](#reading-each-events-own-page)
- [How a description is cleaned](#how-a-description-is-cleaned)
- [Facts read from the description](#facts-read-from-the-description)
- [Tags and the shared vocabulary](#tags-and-the-shared-vocabulary)

## Where descriptions come from

1. **The listing.** Every built-in type keeps the description its feed or
   page carries:

   | Type | Description | Also kept |
   |---|---|---|
   | `ics`, `ics_recurring` | `DESCRIPTION`, or the HTML `X-ALT-DESC` some calendars send alone | |
   | `rss` | the item's full text (`content:encoded`, Atom `content`) when it is longer than its summary | |
   | `tribe_api` | the event's text, or its excerpt when the text is empty | `cost` as the organizer wrote it; `0` becomes `Free` |
   | `events_manager` | the short excerpt the list shows | `cost`: the price range the list shows while bookings are open |
   | `mec` | the event page it already reads for the time: its schema.org description, else its `og:description` (a text that pages of differently named events share is the site's, and is dropped) | |
   | `json`, `command`, `firecrawl`, plugins | the `description` field (also `details`, `body`, `content`, `excerpt`) | |

   `librarycalendar` and `civicplus` lists carry no description; switch on
   page reading for them (below).

2. **The event's own page**, for sources marked `"enrich"` in
   sources.json. Read by the server, at most two pages at a time.

3. **A summary of that page** when it has no structured event data: its
   `og:description`, else its meta description, else the first paragraphs of
   its main content. This gives a description only, only to an event whose
   listing has none, and only when the page is about the event: its title,
   its `og:title`, one of its first three main headings (`h1`) or a name in
   its structured data has the event's title, or at least half of the
   title's distinctive words and at least two of them (the one, for a title
   with one; small words such as "the" or "of" and numbers do not count).
   "Jim Sample | Riverton Theater" is about "Jim Sample: The Funny Tour"; a
   home page, a "page not found" that answers 200, a sign-in page or a bot
   check is not, and gives no description (it is not a refusal either). A
   summary that another event of the same source with another title also got
   is the site's general text and is not used; numbers and id-like words
   ("visit 4f3a2b9c") do not make two texts different. A date, a time, a
   price or any other fact is never taken from such a page.

## Reading each event's own page

Switch it on per source in `config/sources.json`:

```json
"library": { "name": "Riverton Public Library", "type": "librarycalendar",
             "url": "https://riverton.librarycalendar.example/events/upcoming",
             "enrich": true }
```

or set the pace yourself:

```json
"enrich": { "pages": 5, "pause": 10, "per_day": 100, "reread_days": 7 }
```

| Setting | Default | Limits | Meaning |
|---|---|---|---|
| `pages` | 5 | 1 to 10 | Requests to one site, and to its family, in any 15 minutes. |
| `pause` | 10 | 10 to 600 | Seconds from the end of one request to a site (or a site of its family) to the start of the next, whatever the answer was. |
| `per_day` | 100 | 10 to 300 | Requests to one site, and to its family, in any 24 hours. |
| `reread_days` | 7 | 1 to 90 | A page already read is read again after this many days. |

`"enrich": true` means the defaults. `python3 collectors/collect.py
--check` reports a value outside the limits; the server then uses the
nearest allowed value. The server reads both what sources.json says now and
what the collector last noted, and uses the gentler of the two, so
tightening a pace (or switching `enrich` off) in sources.json counts at
once. The limits are low on purpose: a public library
refused us (HTTP 403) after about 160 pages read two seconds apart, which the
old limits (50 pages a pass, 2 seconds apart) allowed.

**One pace per site and per family.** A site is a host name;
`www.library.example` and `library.example` are one site. A family is the
sites one operator runs: `b0.library.example` and `b1.library.example`, or
the tenants of one hosting platform. It is the host's registrable name (the
last two labels; three under a country's shared second level such as
`co.uk`, four under the shared local names of the US such as `k12.ny.us`;
a short built-in list, so a name it does not know is grouped more widely,
which only makes the pace gentler). The limits above hold for each site and
for each family as a whole: ten sites of one family share one budget, not
ten. All sources whose event pages are in one family share its pace, with
the gentlest of their settings: the fewest `pages`, the longest `pause`, the
smallest `per_day`, the longest `reread_days`. Every request counts, whether
it is answered or not, and so does each redirect: it waits its pause like
any other request, and a redirect to another site waits for that site's
pace. The event keeps its own link, not the address it was sent on to.

Pages are read after each listing refresh (every 15 minutes), apart from it:
a slow pace never delays the listing, only one pass runs at a time, and
sites are read side by side, each at its own pace. At most two page
requests are in flight in the whole server at once, pass and members'
links together; the others wait their turn (in order, none is dropped,
members' links before the pass's pages: a person is waiting), and the
server lets other work run between downloading a page and reading it. Sixty sites of 3 MB pages at once took 644 MB and held the server up
for 2.7 seconds without this; with it, 199 MB and 0.26 seconds. With the defaults, a
library with 300 upcoming events has every page read in three days; after
that it sees what re-reading needs (300 pages every 7 days, about 43 a day).

What one site, or one family of sites, sees at most, measured with a
simulated clock (3 days, 300 to 1,500 upcoming events, each request answered
in 0.4 seconds):

| Settings | In any 15 minutes | In any hour | In any 24 hours | Closest two requests (start to start) |
|---|---|---|---|---|
| defaults (`true`) | 5 | 20 | 100 | 10.4 s |
| tightest: `{"pages": 1, "pause": 600, "per_day": 10, "reread_days": 90}` | 1 | 4 | 10 | 15 minutes |
| loosest: `{"pages": 10, "pause": 10, "per_day": 300, "reread_days": 1}` | 10 | 40 | 300 | 10.4 s |

These hold however many sources and sites share the family, with
redirects, with the server restarting at any moment, and with a wall clock
that jumps forward or runs fast while the server runs (the server also
counts its requests on a clock that only moves forward, and never grants
more than a day's budget in a day of running).

A known limit: that second count lives only as long as the server process.
A wall clock that jumps forward while the server is stopped, or a server
that is restarted after each jump, is not caught: the saved times then look
old, and a fresh budget follows. A simulated clock that jumped 25 hours
ahead every 2 hours, with a restart each time, got 840 requests a day
through at the loosest settings (the 15-minute and hourly limits held). A
count that survived restarts would have to treat every stop as a clock
jump, and so hold back a day's reading after every real outage; the
server does not do that. Keep the server's clock synchronised (NTP).

**Starting and restarting.** When each request to a site started and ended
is saved with the calendar's state, so a restart does not start the pace
over. The first pass after the server starts waits three minutes: a server
that restarts again and again reads nothing. A page is marked as tried
before it is requested; if the server stops while reading it, that page is
tried again after a day, and after 2, 4, ... at most 30 days if that keeps
happening. A request whose end was never saved counts as ending 30 seconds
after it started (when it would have been given up). A saved time that is
not a time, or lies in the future, counts once as now.

**When a site has trouble.** A server error (5xx), a timeout or no answer
makes that site wait: 10 minutes before the next request, then 20, 40
and so on, at most a day, until it answers normally again; the other sites
of its family go on within the family's budget. A longer
`Retry-After` from the site is honoured (up to 7 days). The page itself is
tried again after a day. A site that answers 503 to everything sees at most
8 requests in its first day of trouble and one a day after that. Trouble
with a member's link (below) counts too: a site that does not answer is
struggling for every reader.

**Which pages, in which order.** Pages of events from today up to the
site's search window (`search.default_days`, 90 days unless you changed it)
are read; later events wait until they come into the window, past events are
never read. Each pass takes, for each site, first pages never read, then
pages whose listing changed its date or time since the last read, then
pages due again; within each, the soonest event first. The sites of one
family take turns, the site asked longest ago (or never) first, so a site
with many pages never read does not leave its siblings waiting.

- A page is read at most once a day, whatever its listing does. A title
  that changes on every collector run ("3 seats left") never causes a read.
- A page the dates of a repeating series share is one request for all of
  them; a date that appears later the same day gets that reading without a
  request.
- A series whose dates each have their own link (`?occurrence=...`), that is
  listings of one source with one title and different links, has at most
  three of its pages read a day.
- Links that differ only in their `#fragment` are one page (a browser never
  sends the fragment): one request for all the events that link to it.
- A link that listings with different titles share is a list or a calendar
  page, not an event's own page, and is not read; nor is the source's own
  address, also with a fragment or a trailing slash.
- A source taken out of sources.json is no longer read: the server, which
  is given the sources file, sees it at once, and the collector marks it in
  its status on its next run.

**What a page read changes.** A fact the listing states stays: the page
fills only what the listing left empty (or what the source's `defaults`
or `location_default` filled in; a time of `00:00`, a date-only source's
placeholder, counts as no time). The page, often written before the listing changed, knows less
there. So the listing's title, time, place, cost, registration and ages
stay as the listing says them, and a page's "Free" never replaces a stated
"$5". Two exceptions:

- The page's description replaces the listing's when it is longer; a page
  summary (no structured data) only fills an empty one.
- A page never undoes a cancellation or a postponement: its status counts
  only when it states one (schema.org `eventStatus`) and says canceled or
  postponed while the listing does not. Readings saved by older versions
  are served by the same rules. A change of the listing's status (like a
  change of its date or time) makes its page due again.

And within what it may fill:

- A value the page leaves empty (an empty age list, `unknown`) never wipes
  the listing's.
- A page about another date (the first date of a series, say) never moves
  the listing or gives it its title, times or end date; its description,
  place and the like still fill what is empty.
- An all-day listing takes no time from a page. The page's end time comes
  only with its own start time: to a listing without a time, or with the
  same one. "Not all day" counts only together with the page's own start
  time, "all day" never over a time.
- The page gives an end date only when it states an end (schema.org
  `endDate`).
- Its cost comes from all its offers: all free is `Free`; all one price is
  that price (`USD 12`); all priced and different is the range (`USD
  10-25`); some free and some not, or prices in two currencies, is no cost.
  `isAccessibleForFree` alone is `Free`.
- A time with an offset (`Z`, `+00:00`, `-05:00`, `+0100`; also after a
  space in place of the `T`, as in `2026-12-13 19:00:00+00:00`) is converted
  to the site's time zone; a time without one is taken as local.
- A page with several events gives a listing only the event of the same
  name (on the same date when there are several); if none has its name, the
  listing takes nothing from that page, not even a summary.
- An online event's link (schema.org `VirtualLocation` with an `https`
  address) is kept as `online_url`; for an event held both in a room and
  online, the room stays the place.
- A guess the page makes from its markup or wording (a LibraryCalendar room
  means indoors, its "Register for this event" button means sign-up, "ages
  18 and above" in its registration box) never replaces what the listing
  states, and counts as a source default: the event's own words may still
  say "on Zoom" or "drop in". "Register for this event (optional)", or
  wording that registration is encouraged, recommended or not required,
  is not read as required.
- Each event keeps the facts of its own page only; readings of events that
  left the calendar are dropped.

A page is downloaded up to 3 MB (a larger one is not read) within 30
seconds. Event data (`application/ld+json`, at most 20 blocks of 512 KB) and
the description meta tags are found anywhere in it; for the rest, only the
first 1 MB, 10,000 tags and 192 KB of markup, never more than 40 levels deep,
are looked at, so a huge or broken page costs a fraction of a second.

**When a site says no.** An answer of 401, 403 or 429 to the reader's own
request for a source's event page stops page reading on that site's whole
family at once (the sites one operator runs, as the pace groups them), for
every source with pages there and for members' links: a refusal is never
routed around through a sibling. So does a bot check or a block page that
answers 200 ("Just a moment...", a captcha): nothing from it is kept, and
it counts as a 403. Cloudflare's `cf-mitigated: challenge` header is enough
on its own. Otherwise it takes an interstitial title, the whole title ("Just
a moment...", "Attention Required! | Cloudflare", "Access denied",
"Verifying you are human", "Are you a robot?", "Security check", "Pardon
our interruption", "Request blocked", "Bot verification", "Please verify",
or the site's bare host name), together with either a challenge platform's
markup (`/cdn-cgi/challenge-platform/` challenge scripts, `_cf_chl_opt`,
`captcha-delivery`, `px-captcha`) or challenge wording ("verifying you are
human", "why have I been blocked"), on a page with little text (about 2,000
characters at most) and no event data. A title that goes on with other words
("Just a Moment | Riverton Players", "Access Denied: Escape Room"), a form's
captcha widget (`g-recaptcha`, `h-captcha`, `cf-turnstile`, as on an RSVP
form) and wording without the title never count: those pages are read as
usual. The hold, with the
answer, the time, the site that answered and the reason, is saved under that
site and survives restarts. A 429 holds until a person lifts it even when
the answer carries `Retry-After` (stricter on purpose: a site that asks us
to slow down after the pace above wants less than we would guess). Trouble
(5xx, timeouts) is different: it makes only its own site wait, as above. A
page whose link sends us on (a redirect) to a family on hold is not tried
again while that hold stands.

The "add from a link" reader for members (`POST extract`) keeps the same
holds and pace, with the settings of the sources whose pages are on that
family from the moment the server starts. The link is checked first, as
the page reader would (https, port 443, no user name or password, at most
2,048 characters, a host whose addresses are all public): a link that would
be refused is answered at once and takes no turn in the site's pace (the
look-up of its addresses gives up after 10 seconds). A
member who gives a link to a family on hold is told so and asked to enter
the details by hand. A member
has an answer within about 20 seconds in all, counting the wait for the
site's turn and every redirect: when the turn is further away, or the site
is being read for other events just then, or does not answer in time, the
member is told so and when to try again; a request already sent then ends
on its own, and no further redirect is followed. A refusal of a member's
link (401, 403, 429 or a bot check) holds only members' links to that
site's family, and only for a while: a day after 401, 403 or a bot check;
after 429, as long as the site's `Retry-After` asks (at most 7 days), or an
hour. It never touches the
reading of a source's pages there: a member's link may lead to a private
part of a site whose event pages are public, or to a site no source uses,
where nobody would ever lift a hold.

**Pages that give nothing.** A refusal can look like a page (a 200 "Access
denied" inside the site's own template, a firewall's script challenge, a
long block page, a 200 "Too many requests"). When ten pages of one family
in a row give nothing usable (no event data, and no description about the
event: a page that does not name the event, one with no summary, or the
site's general text), the family's pages are not read for a day; the next
time for 2 days, then 4, at most 7. One page that gives something resets
it. This is a back-off, not a hold: nobody needs to lift it. It is shown
with the source as "quiet" (`sources[].pages.status`, with the count and
the time reading resumes). Members' links to it are still read.

When the collector itself was refused for a source's listing (its
status is `held`, or its last run got 401, 403 or 429), that source's pages
are not read, nor any page on its listing's site. The listing is still
collected and refreshed as before. A hold is shown with each source it
affects on the page ("Event pages paused") and in the API
(`sources[].pages`, see [HTTP API](api.md)). Find out why before lifting it
with `python3 collectors/collect.py --retry-held` (add `--source KEY` for
one source): it lifts the collector's holds of the sources it runs and the
server's hold of each site family where one of those sources has its
listing or event pages. Nothing else lifts it.

**Two server processes on one data folder** (a release switch, where the
new server starts before the old one stops) never both read pages. The
first to start holds the reader lock, `pages.lock` in the data folder,
renewed every minute. The other serves visitors as usual but sends no page
request: its passes read nothing, and a member's link is answered "try
again in a minute" (503). It takes over when the holder stops (it gives the
lock back), when the holder's process has ended (on the same machine), or
when the lock has not been renewed for 5 minutes (a holder on another
machine or container, which can only be known by its silence), or is dated
more than 5 minutes ahead (a clock set back); it then
reloads the reader's saved state (pace, holds, page readings) first. Until
then each of its own saves keeps the reader's state as the holder saved it,
so a hold or a request time is never written over with an older one. With
two processes started 3 seconds apart on one folder against a test site,
the family's requests went from 8 in 40 seconds, two of them at the same
instant, to the single pace; the second process sent nothing until the first
was killed, then went on from the saved pace and holds.

The lock never takes the server down. When it cannot be written, read or
removed (a full disk, a read-only data folder), the process counts as not
holding it: it serves visitors as usual, reads no pages, answers a member's
link "event pages cannot be read just now" (503), and logs it once (and
once more when the lock works again, after which reading goes on).

## How a description is cleaned

The collector and the server clean descriptions the same way: HTML tags,
comments, `script` and `style` content removed; entities decoded (also
HTML sent as escaped text, `&lt;p&gt;`); WordPress shortcodes dropped (an
image `[caption]` or `[gallery]` with its contents, page-builder codes such
as `[vc_row]`, any `[name attr="..."]`; bracketed words that are not
shortcodes, such as `[Virtual]`, stay); control and text-direction
characters removed; spacing collapsed. A description is at most 2,000
characters (counted as JavaScript counts them); a longer one is cut between
words and ends with "…".

## Facts read from the description

When a source leaves a field empty or `unknown`, or filled it only from its
`defaults`, and the event's own title or description states the fact
plainly, the server fills the field in when it prepares events for the page
and the API. Nothing read this way is stored: it follows the description
when that changes. The event's `from_description` lists the fields filled
this way. A value a source or a person gave is never replaced. The full
rules are in [Event fields](event-schema.md#facts-stated-only-in-the-description).

Precision comes first: a field is filled only from a plain statement about
this event, and stays empty when in doubt. A statement that is negated ("this
is not a free event", "will not be held online", "no es gratuita"), about
another time ("last year this program was held on Zoom", "free admission
ended last season") or about other events ("the library also hosts free
programs") fills nothing. A word glued by a hyphen to another word is part
of that word: "alcohol-free", "smoke-free" and "sugar-free" say nothing about
the cost.

| Field | From wording such as | Never from |
|---|---|---|
| `setting` → `online` | "(Virtual)", "Online:" or "– Online" in the title, "virtual book club", "online only", "this program will be held on Zoom", "webinar", "por Zoom", "taller virtual"; weaker wording ("join us on Zoom") when nothing names a place to attend; a meeting link (below) | "register online", "online registration", "Zoom link to follow", "learn about our online courses", "online safety", "virtual reality", "zoom lens"; a lesson in using the meeting tool itself ("learn how to join a Zoom meeting on your tablet", "getting started with Zoom", "Zoom basics"; "learn about pensions in this webinar" is online, and so is "this Zoom presentation"); another day, shown by a contrast in the text ("the webinar is next Tuesday; today is lunch only", "next week's session is on Zoom; this week we meet at the barn"; "join us next Tuesday on Zoom" is this event); a live page named as a resource ("online resources at https://..."); a recorded webinar or a watch party in a room; a book's or film's plot ("the novel follows two strangers who meet on Zoom") |
| `setting` → `hybrid` | both ways stated: "hybrid", "this talk is hybrid", "Hybrid meeting: attend at Lakeside Town Hall or online", "in person or on Zoom", "on Zoom and at the library", "in the Community Room or on Zoom", "Virtual y presencial." (also with no other word for online); a meeting link next to a place to attend, with or without an article ("Join at Village Hall or https://zoom.us/j/...") | the same as online; "not hybrid", "hybrid tea roses", "hybrid cars"; a link for another part or event (below) |
| `setting` → `outdoors` | "outdoors", "on the trails", "outdoor concert", "rain or shine", "weather permitting", "bring lawn chairs", "in the park" in the title, "al aire libre"; "hike" or "hiking", "hit the trails", "beachcombing" only when nothing says talk, meeting, slideshow or a room; "bird walk", "nature walk", "guided walk", "trail walk" only then and with an outdoor place in the text or the location (a park, preserve, farm, trail, beach...) | "no outside food", "outside the lines", "price hike", "outdoor gear"; a rain location, "in case of rain", "if the weather is nice ... otherwise in the gym"; a conditional or passing "outside" ("if the weather is fine we gather outside", "whatever the weather is like outside", "if it is nice out"): the stated or default setting stays; indoor or online wording. Still outdoors: a condition after it or about the activity ("Outdoors on the trail, unless it rains", "When it snows, come sled outside"), "if it rains, we will reschedule" |
| `setting` → `indoors` | "indoors", "indoor courts", "Indoor Soccer" | "indoor/outdoor", "indoor plants"; a condition before it ("if it rains we move inside"); any outdoor, rain or online wording |
| `registration` → `required` | "registration required", "must register", "please register", "Register online at ..." or "Sign up at the front desk" opening a sentence, "To register, call ...", "tickets required", "reservation required", "by reservation only", "se requiere inscripción" | "register to vote", "sign up to bring a dish", "sign up for our newsletter", "sign up here: https://... to get reminders", registration that is "encouraged", "recommended" or "appreciated", what vendors, exhibitors or volunteers must do, "students must register their projects", a condition ("required for the bus", "for groups"), any "no registration" wording; appointments or registration that are "preferred" ("Appointments preferred; walk-ins are welcome too") |
| `registration` → `closed` | said of this event: "This workshop is now full", "the class is full", "SOLD OUT" or "(Sold out)" standing alone, "(Full)" in the title, "tickets are sold out", "waitlist only", "fully booked", "registration has closed" | "full moon", "full refund", "sold out in minutes last year", something else sold out ("her first book sold out in a week", "tickets to a sold-out show", "usually sold out by noon"), "registration closes when we are full" |
| `registration` → `drop-in` | "no registration required", "registration is not required, but appreciated", "RSVP appreciated but not required", "no need to sign up, just show up!", "drop in anytime", "Drop-In" in the title, "walk-ins welcome", "walk-ins will be welcome", "no tickets needed", "you do not need a reservation", "just show up", "just walk in", "No RSVP.", "no se requiere inscripción" | "drop in the box", "walk-in clinic" (a kind of clinic); any wording that asks people to sign up, even for one part ("No registration needed for the talk; sign up for the lunch", "To sign up, call ..."), or says a sign-up exists ("registration closes when we are full", "space is limited"); no sign-up for someone else ("no registration needed for spectators") |
| `cost` → `Free` | "free admission", "admission is free", "this event is free", "the program is free", "this guided hike is free", "free and open to the public", "Free & open to everyone", "free" among other words before the event's noun ("Free bar trivia", "a free, easy, 3-mile ramble", "a lively, free, bilingual song hour"), "free with advance registration required" (and sign-up required), "free to attend", "no charge", "no cost", "Free!", "Cost: free", "Movie Night – FREE", "gratis", "entrada gratuita" | "free parking", "free coffee", "free play", "feel free", "free will offering", "free with museum admission", "free for members", "a free-for-all", "supplies are free", "free shuttle", only a part ("the first workshop is free"), something besides the event ("free beer tasting and an open mic", "free extended day program for camp families"), a group's perk ("members get a free tour"), "gratis para miembros", "-free" compounds, negations, other events; any price, fee or donation anywhere in the text |
| `cost` → a price | one price for taking part, said to be one: "Tickets are $45", "Admission $5", "Waffles $7 at the door", "Ticket price $12, taxes included", "$10 materials fee" | an amount that is not a cost for attending (prizes, gift cards, a gift to bring, money raised, donations, incomes, parking, food, vendor or table fees); two or more prices ("Adults $12, children $6", "Early bird tickets $10 until Dec 1; $15 after"); a price next to a free group ("Tickets $45; members free", "no charge for members; others $4") or next to "free" ("Free admission; tickets $10 at the door for the late show") |
| `ages` | "ages 6-10", "ages 12 and up", "all ages", "adults only" (the audience groups also read "ages 8 weeks to 4 years", "ages 4 to 104", "grades K-5"; see Audience below) | ages about prices or rules ("children under 5 free"); ages of someone else ("parents of children ages 5-10", "grandchildren ages 3-12 are welcome too"); a count of people ("over 500 members ages 60 and up"); two different statements |
| `online_url` | a meeting or stream link (below) | see below |

A price for taking part replaces a "Free" that came only from a source's
defaults; several prices, or a price for some and free for others, make it
empty (not provided). Split cases are left to a person in the same way: a
text that says no sign-up is needed for one part and asks to sign up for
another fills neither `drop-in` nor `required`; a text that says "free" and
names a price fills no cost. An amount that is not a cost for attending leaves the
default alone. Plain online wording beats an `indoors` that came only from a
source default or a page's room. English, plus Spanish words that mean the
same without doubt (virtual, Zoom, gratis, inscripción).

### The link to an online event

`online_url` is the address where an online event is attended. A source or
the event's own page may state it (a structured-data virtual location); a
stated link always wins. Otherwise the server takes one, exactly as the
organizer published it, from:

1. the listing's location, when that is an `https://` link;
2. a meeting or stream link in the title or the description: Zoom
   (`zoom.us/j/...`), Google Meet, Microsoft Teams (`teams.microsoft.com`,
   `teams.live.com`), Webex, GoToMeeting (`meet.goto.com`,
   `gotomeeting.com/join`), GoToWebinar join links, YouTube live links
   (`youtube.com/live/...`; a `watch` or `youtu.be` link only when the
   sentence says live or stream), Facebook live links, Twitch channels and
   Vimeo events, plus the hosts a site adds (`meeting_hosts`, below).

A link is the way in only when its own sentence says how to attend this
event, now. Never: an `http://` link; the organizer's home page, or its
channel page (`youtube.com/@name/live`, a Facebook page's `/live`, a Twitch
channel) unless the sentence says to attend there ("Join us tonight at
..."); "follow us", "subscribe", "visit our page"; a sign-up or waitlist link
("register online at ...", "join the waitlist: ...", Zoom and GoToWebinar
registration pages); another time, part or session ("Previously ...", "Our
January session will be online: ...", "our next livestream: ...", "Part 2
on December 17 will be online: ..." for an event that is not Part 2, a
sentence with a date that is not the event's, "last year's talk", "watch
the recording", `zoom.us/rec/...`); another event ("Also this week: our
online author talk at ...", "see also", "other events"); a link said to be
old, moved or no longer used; a negated one ("we will not use ..."); a link
in a text that says the event is not held online; and never a link put
together from a meeting number and a passcode. A word inside a link's
address is not a word of the text: `zoomtown.example` does not say Zoom,
`riverton.example/music` does not say music. A link is cut at a quote mark,
and must still be `https://` with nothing that could end an attribute
(the server checks a link read from the words as it checks a stored one).
A meeting link is itself a plain statement that the event is online, or
`hybrid` (in person and online) when the text also names a place to attend
(the same checks as above apply). A found link is used only for an event
that is online or hybrid, and is listed in `from_description`.

On the page every online or hybrid event gets one clear way in: "Join
online" to `online_url`; else "Sign up for the link" to its registration
link; else "Details on the organizer's page". When the source states the
event is online, its place reads "Online" (the organizer's name stays above
it); a hybrid event shows the address and "and online". A guessed "online"
never hides where the event is: when online or hybrid was read from the
description and the event has a venue, the page keeps the venue and its map
link and adds "online" (or "and online") with the mark of a value read from
the description; the `.ics` file keeps the venue as `LOCATION`. A location
that is a link, or has one in it ("Zoom: https://..."), is no venue: the
place reads "Online" (marked when it was read from the description), with
no map link. The `.ics`
file carries the link as the event's `URL`, as `LOCATION` only for an
event the source states is online, and in the description. Only an online
setting the source states keeps the organizer's own kind of place out of
`place_tags`. (`mixed` is a different value: indoor and outdoor.)

### Marks and corrections

Wherever a value read from the description is shown it says so: "from the
description" in the event's details, a dashed outline on the list badges
(with "from the description" for screen readers), "(read from the event's
description)" after the cost and "(link found in the event's description)"
after the link in the `.ics` file. The Topics line marks only the topics read
from the description (`tags_from_description`); the source's own tags are
shown as given. The filters (Free, Indoors, Drop in) count read values too,
and the list marks them; the weekly digest's "Only events explicitly listed
as free" does not count a "Free" read from the description.

A person who can edit an event corrects a wrong value by clearing it (cost
empty, setting "Details not provided", the online link empty) or by taking a
topic out of its tags. The server then lists the field, or `tags:<topic>`,
in the event's `not_inferred`, and the description does not fill it again.
The API also takes `not_inferred` directly (see [API](api.md)).

The step is worked out once per distinct content (title, description and
the fields it reads) for each site's vocabulary, so a series that repeats one
text, and every rebuild after a refresh or a save, reuse it. The event's date
counts only when the title or description holds a link and a date (a link
for another day is not this event's way in); otherwise every date of a
series shares one reading.

## Tags and the shared vocabulary

One file holds every tag and its words: `web/calendar/tagwords.js`. It has no
dependencies; it runs on the page as a plain script (the global
`CalendarTags`) and on the server as a Node module. Events get tags from
these words, and a question on the page names the same tags with the same
words, so "virtual" in a question is the tag `online`, the one an event
gets from "(Virtual)" in its title.

There are four kinds of tag:

- **Topics**, what an event is about: `music`, `comedy`, `film`,
  `theater`, `magic` (a magic show, a magician, an illusionist; not a card
  game or a product named Magic), `dance`, `art`, `crafts`, `books`, `storytime`, `games`,
  `fitness`, `sports`, `nature`, `gardening`, `food`, `history`, `science`,
  `technology`, `health`, `language`, `volunteer`, `charity` (fundraisers
  and donation drives), `support groups`, `holiday`, `talks`, `social`
  (a gathering to meet people: a meetup, a social, a coffee hour, a
  conversation group, a mixer, named so in the title or the description;
  "a great way to meet new people" in a description is not enough, nor
  social media or Social Security), `market`, `festival`, `careers`,
  `finance`, `animals`. Collected events get the
  topics their title and the first 800 characters of their description
  give, added after the source's own tags (never in place of them), up to
  12 tags in all. The ones added are listed in `tags_from_description`, and
  `tags` in `from_description`. Member listings and civic meetings
  (`category: government`, whose agendas name many subjects) get none.
- **Facets**, how one takes part: `online`, `hybrid`, `outdoors`, `indoors`,
  `free`, `paid`, `drop-in`, `sign-up required`, `sign-up opens soon`,
  `sign-up closed`. On an event
  these are the fields above (`setting`, `cost`, `registration`), decided by
  the server from these words plus the checks on prices, places and
  conditions. `hybrid`, `paid`, `sign-up opens soon` and `sign-up closed`
  have question words only: an event is `hybrid` (and `online` too) when
  its `setting` is `hybrid`; an
  event is `paid` when its `cost` states a price that is not free ("$15",
  "Adults $12, children $6"; not "Free", "$0", nor a suggested donation),
  `sign-up opens soon` when its `registration` is `opens-soon`, `sign-up
  closed` when it is `closed`. Each
  facet carries the field it decides and the value (`free`: `cost` "Free";
  `paid`: `cost` "paid", meaning any price; `hybrid`: `setting` "hybrid";
  `sign-up opens soon`:
  `registration` "opens-soon"; `sign-up closed`: `registration` "closed").
- **Audience**, who an event is for: `families`, `babies` (0 to 2), `young`
  (3 to 5), `kids` (6 to 12), `tweens` (9 to 14), `teens` (13 to 17),
  `adults` (18 to 54), `older` (55 and over), the groups the search uses. From
  the event's fields (below) and its words: "Toddler Time", "for teens",
  "seniors", "child and caregiver", "one parent or caregiver with a child",
  ages in years ("for your 3-5 year old", "for 6 to 8 year olds", "ages 8
  weeks to 4 years", "ages 18 months - 3 years", "ages birth to 5"),
  grades. A range covers the groups it mostly spans: from 5 or under to 18
  or over is `families` ("ages 4 to 104"); 9 to 14 within five years is
  `tweens`; an open range ("ages 18 and up") is `adults`, from 55 `older`
  ("55 and better"). Grades go by school: pre-K and kindergarten `young`,
  grades 1 to 5 `kids`, 6 to 8 `tweens`, 9 to 12 `teens`; a school counts
  when the grades take two of its grades or half the range ("Grades 6-12" is
  tweens and teens, "grade 5" `kids`, "grades 5-8" `tweens`; "2nd grade
  through 4th grade" and "kindergarten through grade 4" are the whole
  range). "Your N-M year old" and the caregiver
  wording add `families`.
  **Stated ages decide.** When an event states ages (its fields, or an age
  range in its title or description), a group named only by a word is kept
  when it fits them: "a music program for kids and their parents" with
  ages 0 to 5 is `families`, `babies` and `young`, not `kids`; "Great for
  kids ages 8 weeks to 4 years old" is `babies` and `young`; "Teen Night,
  ages 16-18" is `teens`. (`families` fits any ages that include a child,
  17 or under.)
  Never: ages about prices ("kids under 5 free", "$5 for adults"), someone
  else's ages ("parents of children 5-10"), the age of a thing ("our
  25-year-old tradition", "the 100 year old oak"), a count ("30+
  green groups", "60+ vendors", "15+ food trucks": "N+" is an
  age beside an age word, alone, or before words such as "event" or
  "only"), a group named as someone else's people ("Grades 7/8 Parent
  Night" is for parents, "Teen Center Staff Meeting" for staff, "Newborn
  Care Class" for parents), young animals ("Baby Lambs"), a group word in
  the name of a work ("Puppet Show: The Children of the Moon"), a civic
  meeting's agenda, what a book or an award is for ("a prize for the year's
  best picture book for children").
- **Place**, what kind of place an event is in: `bar`, `library`, `park`,
  `school`, `theater venue`, `place of worship`, `museum`, `restaurant`,
  `cafe`. From the event's
  location; from the organizer's name only when the location is empty or
  only a room ("Community Room"), and never for an event the source states
  is online. A place word followed by a street word ("12 Taphouse Lane",
  "Park Avenue") is a street, not a place. A school district is an
  organizer, not a building: "Riverton Central School District" is no
  `school` (a school's own name is). Each part of a location is read on its
  own ("Riverton Library, Room B"); a business named after another kind of
  place is the business ("Pine Hollow Library Pub" is a bar, "Lakeside Farm
  Brewery" a bar; "Riverton Public Library Book Cafe" is a library and a
  cafe), and a shop or salon is none of the kinds ("Gallery Nine Nail
  Salon"). Beer and wine places count as
  bars though they do not say so: taphouse, tap room, growler, ale house,
  beer hall, public house, cidery, meadery.

The server stores an event's audience and places as `audience_tags` and
`place_tags` (see [Event fields](event-schema.md#added-by-the-api)); the
page uses them as they are. On the server `CalendarTags.kindsOf(event,
vocabulary)` gives `{ audience, places }`; `audienceOfFields(event)` the
groups the fields alone give; `placesOf(location, organizer, vocabulary,
online)` the kinds of place. `tagsOfEvent(event, vocabulary)` lists all of
an event's tags, every kind, in the vocabulary's order.

**Ages in a title** ("Owl Hike (Ages 8+)", "Little Movers Ages 3-5",
"Reading Buddies Grades K-2", "(for families)") give the same groups as the
same words in the description or in the `ages` field; plain words that name
a further group add it to a source's label and never remove one.

**Which mapping the fields give.** `audience` and `ages` (text such as
"Teens", "Little Kids (ages 0-5)", "All ages", "Adults 55+"), `age_min` and
`age_max` give groups by the rules above: words for groups ("Teens",
"Seniors"), then the years ("ages 0-5" is `babies` and `young`). "All ages"
gives `families`. A label's group words are held to that label's own ages
and to `age_min` / `age_max`, not to another label's ("Tweens (grades
5-8)", "Teens", "Adults" is tweens, teens and adults). Words in the title
and description are held to `age_min` / `age_max`, or else to the labels
together: their ages, and the years of the groups the other labels name
(those three labels are 10 and up); a family or all-ages label sets no
limit. A civic meeting gets its audience from these fields
only.

**A venue is not a topic.** Words in a venue's name never give a topic or an
audience: "Concert at the Lakeside Theater" is music, not theater; a party "at the
Riverton Golf House" is not sports; "Tour of the Old Theater Building" is not theater.
A venue is the event's own location or organizer, a capitalized name ending
in a word such as Center, Hall, Theater, House or Course ("at the Lakeside
Theater"), a name followed by "Building", or a title's last part after a
colon or dash that is only a name.

**What an event is not.** General rules, not lists of exceptions:

- A meeting of a board, committee, council or trustees, a hearing, a budget
  vote or a work session gets no topic and no audience from its agenda
  words ("Finance Committee Meeting", "Budget Hearing", "Committee on
  Hiring", "Board of Ed Meeting"). A club's own meeting ("Garden Club
  Meeting") keeps its topic; "Library Board Game Night" is games, and a
  body that presents something ("Arts Council Presents the Lakeside Jazz
  Quartet") is not a meeting, and the body's own name gives no topic
  (music, not art).
- A notice that something is closed gets none ("Library Closed:
  Thanksgiving", "SCHOOLS CLOSED - Winter Recess", "Library Closing Early:
  New Year's Eve", "Holiday Hours"). A "Closing Reception" is not a closure.
- A word that is part of a proper name or a passing mention in the
  description is not what the event is: "won the jury prize at the Riverton
  Film Festival." is not a festival, "grab a Play Pals sticker sheet" is not
  theater, "presented by the Riverton Museum of Tools & Crafts" is not
  crafts. A topic word joined to a capitalized neighbour (by a space or
  "&") in the middle of a sentence counts as part of a name, unless the
  text as a whole is written in title case or capitals, or the neighbour
  is a word of nationality or faith ("an American Christmas film" is a
  Christmas film). In the description, also not what the event is: how
  something is taught, in a list after "through" ("teaches French through
  songs, puppet shows and theater games", "learn how foxes stay warm
  through hands-on games and crafts"; "a walk through the woods and fields" is not
  such a list); work a helper does ("volunteers assist with crafts"); a
  comparison ("a book club for movies", "think of it as a concert"); a
  festival where a film or a work was shown or won an award ("won awards
  at the Lakeside festival"); something to bring or that one may have ("if
  you have a laptop or a tablet, bring it"); what a host is ("hosted by the
  Riverton Friends, a nonprofit charity"); what will be there besides
  ("food trucks will be on site"); "sing and dance along", "photo contest
  winners", "visual storytelling", and who a charity helps ("supports
  families with children"). The name of a club or group that meets does
  say what it does: "The Pine Hollow Walking Club meets every Tuesday" is
  fitness, "our Raptor Rescue Group volunteers" animals.
- A title word that is often a name: "Art" followed by a capitalized word
  the vocabulary does not know is a person ("Art Lindqvist & The Ramblers";
  "Art Show", "Art & Wine" are art); "animal" alone may be a band's word
  (animals need "animals" or a phrase such as "Animal Encounter"); "Talk"
  in a group's name is the group's ("Talk of the Town Book Group" is a book
  group); "conversation" is a language event only with a language named
  ("French Conversation Circle", "Spanish conversation group"; not "A
  Conversation with the Mayor", "Coffee & Conversation"); "Language Arts"
  and "Computer Based" in a school test's name are neither.
- A holiday's name on a count or a hike is not a holiday event ("Holiday
  Bird Count", "Solstice Sunrise Hike").
- "Nutcracker" is theater as a performance ("The Nutcracker", "Nutcracker
  Ballet", "presents The Nutcracker"), not on a craft, a class or a party
  ("Nutcracker Ornament Craft", "Nutcracker Ballet Class", "Nutcracker Tea
  Party").
- A gig listing with no topic of its own is music: "The Marsh Hens, LIVE @
  Lakeside Tavern", "The Marsh Hens LIVE at the Grange" (not "LIVE @ 5:
  Town Hall Stream", "Live Animals at the Farm", "Live Demonstration").
- An event held in another language is a `language` event too: "en
  Español", "in Spanish", "bilingual", "bilingüe", "ESOL".
- "Quiz night", "pub quiz", "rock and roll" and a card game's name written
  with a colon ("Magic: The Gathering") count on events as in questions.
- A title that offers a volunteer's job at another event is the job: in
  "Volunteer Sign-up for the STEAM Night" or "Teen Volunteers Needed for
  the Book Sale" the words after "for" or "at" name where the job is, not
  what the event is (`volunteer` only).
- Wording around a word: "plays Broadway musicals" (music, not theater),
  "Main Street Parade Karaoke" (karaoke, not a parade), "Teen Sports Video
  Game Club" and esports (games, not sports), "talk to a lawyer" and "come talk
  with neighbors" (a verb, not a talk; "a talk with the author" is one),
  "health screenings" (not film), "piano movers" (not music), "Retirement
  Party" and "credit recovery" (not finance), "kid free" (not free).
- "&" standing alone reads as "and" everywhere: "Free & open to everyone"
  is "free and open to everyone", "Sip & Sketch" is "sip and sketch".

`CalendarTags.compile(settings)` returns the vocabulary in force for a site
(the built-in one for `null`); the page uses `CALENDAR_SITE.tags`, the same
settings the server uses. `CalendarTags.tagsOfText(title, description,
vocabulary)` lists the tags an event's words give. `CalendarTags.
tagsOfQuestion(question, vocabulary)` lists the tags a question names, in
the order they appear, each as `{ tag, kind, words, start, end, negated }`:
`words` is the question's own text from `start` to `end`, and `negated` is
true for "not online", "no zoom", "without zoom", "nothing online",
"anything but online", and for `online` in "in person", "in-person only",
"offline" and "face to face". Of two facets' phrases, one inside the other,
the longer one names its tag: "that cost nothing" is `free` (not "that
cost", `paid`), "in person or online" is `hybrid` (not a negated `online`).
"Not free", "paid", "costs money", "ticketed" and "with an
admission fee" name `paid` (not a negated `free`: a negation inside a
phrase belongs to that phrase, so "not free concerts" is `paid` and
`music`); "sign up isn't open yet", "registration opens soon" and "opens
for registration" name `sign-up opens soon`. Ages name a group when they
say which one, and decide over a group's word next to them: "for my 7 year
old", "12 and under" and "under 10" (`kids`), "kids under 5" (`young`),
"grade 3" and "3rd graders" (`kids`), "6th graders" (`tweens`), "55+" and
"55 and better" (`older`); "under 18" names none. "Nite" is night ("game
nite", "trivia nite tonite").

Everyday words name the same tags:

- People: a person's stated age ("my aunt who is 82", "my grandfather is
  78": `older`; not "my dad is 10 minutes away"), "granny", "grandma",
  "grandpa" (`older`; not "grandma's recipes"); grandchildren (`kids`, and
  `families` too beside "with": "museums with my grandson"); "our little
  one" (`young`; not "little one-act plays"); a grade in words ("my second
  grader", "a fifth-grader": `kids`; "my kindergartener": `young`); "high
  school kids" (`teens`); "college students" (`adults`; not "college
  fair"); "date night", "an evening out without the children", "just
  grown-ups" (`adults`). "No kids", "kid-free" and "child-free" name `kids`
  negated (left out), and a group after "without the" is left out ("a
  hike without the kids"). A
  returned tag whose words hold "date" carries `not_a_date: true` ("date
  night" is never a date; "the date of the parade" names no such tag).
- Things: "bball", "b-ball", "hoops" (`sports`; not "hula hoop", "jump
  through hoops"); "d&d", "dnd" (`games`; not "R&D"); "meetups", "a
  get-together", "meet new people", "make new friends", "socializing"
  (`social`; not "meet up for the parade", "social media").
- Grief and help: "lost my brother", "since my wife passed away",
  "widowed", "bereaved" (`support groups`; not "lost my wallet"); "help with
  my laptop", "learn how to use my ipad", "tablet help" (`technology`; not
  "help with my homework").
- Cost: "doesn't cost anything", "won't cost us" (`free`; not "won't cost
  me a fortune"); "that cost", "the ones you have to pay for" (`paid`; "not
  the ones you pay for" is a negated `paid`; not "pay for parking"). "On a
  budget", "cheap", "inexpensive" and "low cost" name nothing (they are not
  free, and no price is known to compare).
- Sign-up: "reserve a seat", "do we need to reserve", "book a seat", "sign
  up in advance" (`sign-up required`; not "book club", "a seat by the
  window"); "can we just walk in" (`drop-in`; not "a walk in the park");
  "are sign-ups full", "registration has closed" (`sign-up closed`; not
  "library closed monday").
- Setting: "hybrid", "a hybrid class", "in person or on zoom" (`hybrid`;
  not "hybrid cars", "hybrid tea roses"); "in person", "in-person" (a
  negated `online`).
- Parents: "moms", "dads", "fathers", "parents" (`families`); "new
  parents", "expecting moms" (also `babies`); "a moms group", "a parenting
  club" (also `support groups`). Not "parents of teens" (someone else's
  people), "mother nature", "Mother's Day" (`holiday`), "moms night out",
  "founding fathers", "parent night".
- Comedy: "a comedian", "standup sets", "improv shows", "jokes", "dad
  jokes" (`comedy`; not "stand up" alone, "stand-up paddleboard").
- Holidays as people spell them: "a hanukah party", "chanuka candles", "a
  kwanza celebration", "a new years eve dance", "valentines crafts",
  "valentine cards", "st paddys parade", "saint pattys day", "mlk day of
  service" (`holiday`).
- Cost again: "that cost us nothing", "you pay nothing", "doesn't cost any
  money" (`free`). A price ("$5", "5 dollars", "five dollars", "under 10
  bucks") names no tag: the search reads prices itself
  ([Search](search.md)); "under 10 bucks" is no age either.
- Kept narrow: "story" alone, "museum" and "work" name no topic ("the
  story of the mill", "volunteer work"; "museum" is a kind of place);
  "stories for kids", "storytime", "jobs", "resume" and "job fairs" do.
  "Sports games" is `sports` only. "Stem" in any case is `science` (not
  "stem cuttings"). "Zoom yoga" is `online` and `fitness`; "without sign
  up" is `drop-in`; "pub quiz" is `games` (and the place `bar`); "sold
  out shows" is `sign-up closed`; "kids menu", "animal crossing
  tournament" (`games`) and "language arts tutoring" name no audience,
  animals or language.
- "Indoors if it rains", "things to do if it rains" (`indoors`); "tap room"
  (`bar`, as are pub, tavern, brewery, brewpub, taproom); "esl", "esol",
  "english as a second language", "english classes" (`language`); "in
  spanish", "en español", "bilingual", "for spanish speakers"
  (`language`: events held in the language as well as classes that teach
  it); "about to open for registration", "opening soon for sign up"
  (`sign-up opens soon`); "don't need a reservation", "no reservation
  needed" (`drop-in`); "by reservation only" (`sign-up required`).
- In a question, a question phrase that holds a phrase of the tag's `not`
  list is the longer one and counts: "indoors when it rains", "indoor
  things for a rainy day" (`indoors`), though "indoors when it rains" in an
  event's text is a rain plan.

"Register online", "free parking nearby", "a walk in the woods" (nature, not
drop-in), "walk-in clinic", "kid free", "on broadway" and "is the zoom
meeting cancelled" name no facet or topic. A word that is often part of an
event's name (mall, home, garden, park, pool, court, gym, studio, table,
floor, field, beach, lawn, plaza and the like) never names a facet by itself
in a question, whatever list it is in, built in or a site's own: "mall
walk", "the mall", "pool party", "gym night", "home composting",
"streaming services class" and "remote control car club" name none, and
"music in the park" names the place kind `park`, not `outdoors` (a "Mall
Walk" may be held outdoors, and the facet would hide it). The facets'
question words say it plainly: "indoors", "indoor", "inside", "rainy day",
"outdoor", "outside", "online", "virtual", "join from home". A question names audience groups
("for families", "teens", "for my 7 year old") and kinds of place ("at the
library", "in a park", "taphouse") with the same words; how far a place
word reaches is in [Search](search.md).

### How words count

Each tag lists words or phrases:

| List | Counts |
|---|---|
| `title` | in an event's title, and in a question |
| `text` | in the title or the description. For a topic, phrases strong enough to say what the event is ("live music", not "music"; "the comedian", not "stand up"); for a facet, plain statements ("admission is free") |
| `alone` | when standing alone: "(Virtual)", "Free!", "Cost: free", "Movie Night – FREE" |
| `lead` | (facets) at the start of a sentence: "Register at the front desk." |
| `weak` | (facets) on the server, only when nothing in the text says otherwise |
| `start` | only as the first word of a title: "Virtual Genealogy Help" |
| `ask` | only in a question: the words people type ("virtual", "join from home", "no sign up", "just show up") |
| `not` | phrases in which none of the tag's words count ("free parking", "martial arts", "register online") |
| `before`, `after` | words just before or after a match that cancel it ("our other free programs", "free for members") |

A word in a title is often enough ("Jazz Night" is music); in running text a
topic needs a stronger phrase, since the description often names other
things ("children must come with a caregiver" is not about health, "stand
up and stretch" is not comedy).

Phrase syntax: words separated by spaces; `(a|b|c)` one of several words;
`(a|b)?` optional (one level, no groups inside groups). Matching ignores
case, accents and apostrophes ("reunion" finds "reunión", "farmers market"
finds "farmers' market"), except for a phrase written in capitals with two
or more letters (STEM, ESL, DJ): that one must be written the same way. A
space in a phrase also finds a hyphen, comma, "&" or "/" in the text; a
hyphen in a phrase finds a hyphen or no space at all ("stand-up" finds
"stand-up" and "standup", not "stand up"). The last word also finds its
plural ("concert" finds "concerts"). A word glued by a hyphen to the word
before or after it is part of that word and never counts alone
("alcohol-free", "play-based", "fair-weather").

### Adding words

Under `tags` in `config/site.json`. A tag added here counts on both sides:
events get it from these words, and questions name it with them.

```json
"tags": {
  "add": {
    "pickleball": ["pickleball", "paddle sports"],
    "music": ["steel drum", "polka band"],
    "online": { "ask": ["livestreamed"] },
    "sports": []
  },
  "not": { "art": ["art deco"] },
  "meeting_hosts": ["meet.example.org"]
}
```

| Setting | Meaning |
|---|---|
| `add` | Tag name → words or phrases. A list adds the words to the tag's `title`, `text` and `ask` lists (they count in titles, descriptions and questions); an object with `title`, `text` or `ask` lists adds to those only. Adds to a built-in tag (any kind), or makes a tag of your own: a topic, or with `"kind": "audience"` or `"kind": "place"` in the object form an audience group or a kind of place (a built-in tag keeps its kind). An empty list switches a tag off, for events and for questions alike (the checked settings, checked again on the page, stay the same). Tag names: up to 40 letters, digits, spaces, hyphens, apostrophes or "&"; at most 100 tags, 200 phrases each, 80 characters a phrase. |
| `not` | Tag name → phrases in which that tag's words do not count. A tag that does not exist is reported. |
| `meeting_hosts` | Host names (up to 50) whose `https://` links, other than the home page, are meeting links for `online_url`: a site's own video service. |
| `builtin` | `false` keeps only your own tags. Default `true`. |

Tag names that every object has (`constructor`, `toString` and the like)
are refused and reported, never used.

The facets' words are also how descriptions fill an event's fields.
Switching off built-in words (`"builtin": false`) or one of the facets
(`free`, `online`, `outdoors`, `indoors`, `drop-in`, `sign-up required`,
`sign-up closed`) also stops reading that fact from descriptions: no `cost`
"Free" without `free`, no `registration` without the sign-up tags, no
`setting` from words without `online`, `outdoors` or `indoors`. A stated
price, a meeting link and "hybrid" wording are still read.

A place of your own: `"add": { "boathouse": { "kind": "place", "title":
["boathouse"] } }` (a place's words count in a location, and in a question
after "at" or "in"). An audience of your own: `"add": { "homeschool": {
"kind": "audience", "title": ["homeschool", "homeschoolers"] } }`.

**Forms.** A phrase with choices stands for every way of filling them in:
`"(red|blue) (fox|owl) walk"` is four phrases. The site's words go to every
visitor's page, so they are capped: a phrase standing for more than 64
forms, and phrases past 4,000 forms over all the site's words, are left
out and reported (the first ten by name, then a count). `compile()` itself
is cheap: the written-out phrases are indexed when the first event or
question is read (the event words and the question words each on first
use), so a page that never reads a question never builds its index.

Keys starting with `_` are comments. A mistake is reported when the server
starts, naming the setting, and that part is left out. Your town's own
words (a venue, a festival's name) belong here, in your private site
settings, not in the code.
