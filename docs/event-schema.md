# Event fields

Every event, whatever its source, ends up as one record with the fields
below. Parsers produce them, members fill them in on the form, and the API
returns them.

One rule covers all of them: **a fact the organizer did not state stays
empty.** The page then says "not provided" instead of showing a guess.
A source's `defaults` in sources.json can state a fact once for all its
events; see [Data sources](data-sources.md#defaults).

## Required

| Field | Format | Notes |
|---|---|---|
| `title` | text, 3 to 180 characters | |
| `date` | `YYYY-MM-DD` | The start date, in the site's time zone. |

A record from a parser needs only these two. An event a member publishes
also needs a place, and either a start time or "all day".

## When and where

| Field | Format | Notes |
|---|---|---|
| `time` | Parsers: `7:00 PM`, `7pm`, `19:00`, `All Day`. API: `19:00`. | Empty means the start time is not known. |
| `end_time` | as `time` | An end earlier than the start means "past midnight". |
| `end_date` | `YYYY-MM-DD` | Only for events that end on another day. A timed event with an end date is one span, from `time` on `date` to `end_time` on `end_date` (a festival from Friday 5 pm to Sunday 6 pm), not the same hours each day. |
| `all_day` | `true` / `false` | |
| `location` | text, up to 350 characters | Venue and address, or "Online". |
| `locality` | `local` or `nearby` | `local` is your town. Visitors see `nearby` only on request. When empty, the server decides from the place. |
| `setting` | `unknown`, `indoors`, `outdoors`, `online`, `mixed`, `hybrid` | `mixed`: indoor and outdoor ("Indoor & outdoor" on the form). `hybrid`: in person and online ("In person and online"); it comes with a place and, when known, an `online_url`. |
| `online_url` | `https://` address | Where an online event is attended: the meeting or stream link, exactly as the organizer published it. Only `https`; anything else is dropped (and refused in the API). Set by a source, the event's own page, a member, or read from the description ([The link to an online event](descriptions.md#the-link-to-an-online-event)). |
| `timezone` | IANA name | Set by the server. Read-only. |

## What it is

| Field | Format | Notes |
|---|---|---|
| `description` | text | Plain text. Collected events: up to 2,000 characters (counted in UTF-16 units, as JavaScript counts string length); the collector cuts longer text between words and ends it with "…". Members: up to 4,000 characters, kept as written; the server cuts only what is longer than 4,000. The page shows descriptions shortened in lists, with "Show more" on the event. |
| `category` | a key of the site's categories | Shipped: `events`, `schools`, `sports`, `government` (community events, school dates, school sports, civic meetings); a site can name its own ([Configuration](configuration.md#categories)). Any other value is stored as `events`. |
| `url` | http(s) address | The organizer's page for this event. This and every other link field is dropped unless it is a plain `http` or `https` address. |
| `tags` | list of words | Used by search and interest matching. Collected events get topics read from the title and description added after their source's own tags ([Descriptions and tags](descriptions.md#tags-and-the-shared-vocabulary)). |
| `organizer` | text | |
| `status` | `scheduled`, `canceled`, `postponed` | Only the organizer's own word changes this. |

## Who it is for, and what it costs

| Field | Format | Notes |
|---|---|---|
| `ages` | list of text | As printed: `["Ages 6-10"]`, `["Teens", "Adults"]`, `["Grades K-4"]`. |
| `age_min`, `age_max` | whole numbers, 0 to 120 | Only when ages are stated in years. Grades are not converted to ages. |
| `audience` | text | A parser's shorthand for one age group; becomes `ages` when `ages` is absent. |
| `cost` | text, up to 250 characters | As printed: `Free`, `$15`, `$10 per family`. The "Free" filter matches text that starts with `Free` or `$0` and names no other price. |
| `welcoming` | text | The organizer's own words for newcomers: "Beginners welcome. Come alone." Events with this appear under "New here? Start here". |

## Registration

| Field | Format | Notes |
|---|---|---|
| `registration` | `unknown`, `drop-in`, `required`, `opens-soon`, `waitlist`, `closed` | |
| `registration_url` | http(s) address | |
| `registration_opens` | `YYYY-MM-DDTHH:MM`, or `YYYY-MM-DD` | Local time. Offered as its own calendar reminder (an all-day one when there is no clock). Members enter date and time. |
| `registration_deadline` | same | Same. |

## Practical details

| Field | Format |
|---|---|
| `accessibility` | text, the organizer's access information |
| `parking` | text |
| `rain_plan` | text |

## Civic meetings

Shown for `category: government`. A [meetings feed](meetings.md) fills
them; so can any parser. Outside category `government` they make no
meeting: the search's civic meetings topic reads only government events.

| Field | Format |
|---|---|
| `meeting_body` | text, up to 160 characters: the board, council or commission that meets ("Planning Board"). The search's civic meetings topic reads it ([Civic meetings](meetings.md#how-search-reads-meeting-questions)). Several boards of a joint meeting: separated by `;`. (A source's own field called `body`, such as a CMS export's description, is not this field.) |
| `agenda` | text |
| `attendance` | text: how to attend |
| `comment_instructions` | text: how to submit comments |
| `agenda_url` | http(s) address: the agenda |
| `packet_url` | http(s) address: the agenda packet (the documents the members read) |
| `watch_url` | http(s) address: stream or recording |
| `minutes_url` | http(s) address: the minutes, once approved |
| `reporting_url` | http(s) address: related coverage |
| `listed_with_agenda` | `true` or `false`, set by a meetings feed: `true` when its source lists a meeting only once its agenda is published (`require_agenda`). The search then says so when a board has no meeting listed. |
| `feed_id` | text, set by a meetings feed: the record's own id (`""` when it has none). The event's id comes from it for good ([Ids and runs](meetings.md#ids-and-runs)). |
| `page_pending` | `true`, set by a meetings feed, when `url` is the feed's `fallback_url` (a list of meetings) because the meeting has no page yet. The calendar file then says "Meetings list:" instead of "Meeting page:". |

The event card shows the links by name (Agenda, Packet, Watch, Minutes,
Coverage) on a row of their own, and the calendar file (`.ics`) of the
event lists them. A link that starts with `/` (a page on the site's own
news site, as a meetings feed may give it) is completed with
`relative_url_base`, as `url` is.

## Set by the system

| Field | Notes |
|---|---|
| `id` | From the source's own id when it has one, otherwise from source, title and date. Member events get a random id. |
| `source` | The organization's name, or the member's name for a submission. |
| `source_key` | The source's key in `sources.json`; `community` for member submissions. |
| `checked_at` | When this listing was last read from its source. |
| `time_unknown` | `true` when there is no start time and it is not an all-day event. |
| `sequence`, `updated_at` | Change counter and time, used by calendar apps to pick up edits. |
| `series_id` | Shared by the sessions of a repeating member event. |
| `source_note` | Set when a collected event is no longer in its source's feed. |
| `from_defaults` | The fields the collector filled from the source's defaults, e.g. `["cost", "registration"]`. Absent when none. Default tags are added to an event's own tags; `tags` is listed only when the event had none of its own. Stored only; not returned by the API. |
| `not_inferred` | Corrections: the fields a person said the description got wrong, so they are not read from it again: any of `cost`, `ages`, `registration`, `setting`, `online_url`, `tags`, or `tags:<topic>` for one topic (at most 50). Set when an editor clears a value read from the description or takes out a topic read from it; the API also takes it directly. |

## Facts stated only in the description

When a source leaves `cost`, `ages`, `registration`, `setting` or
`online_url` empty (or `unknown`), and the event's own title or description
states the fact plainly, the server fills the field in when it prepares
events for the page and the API; it also adds topic tags. The description
may be the listing's or one read from the event's own page
([Descriptions and tags](descriptions.md)). The filled value is not stored,
so it follows the description if that changes. It never replaces a value a
source or a person gave; it does replace a source default, as described
next. The event's `from_description` lists the fields filled this way, and
the page, the list badges and the `.ics` file mark them. These values take no
part in change alerts. When a member edits an event, a value the form showed
from the description and the member left as it was is not saved as theirs;
a value the member sets is theirs and is no longer read from the description
or a default; a value the member clears, or a topic they take out, is listed
in `not_inferred` and is not read from the description again.

**Source defaults.** A source's `defaults` in sources.json fill fields its
events leave empty, and the collector lists those fields in
`from_defaults` (for example `["cost", "registration"]`). A default is the
source's general statement, so a fact this event's own title or
description states plainly replaces it, and the field is then listed in
`from_description`:

- a "Free" default and "Tickets are $45." in the description: the cost
  becomes `$45`; with several prices ("Adults $12, children $6"), or a price
  for some and free for others, it becomes empty (not provided), since the
  default is wrong but the price unclear; an amount that is not a cost for
  attending (a prize, a gift, a vendor's table fee, an income limit) leaves
  the default alone;
- a "drop-in" default and "Registration required.": `required`; a
  "required" default and "No registration required.": `drop-in`;
- an `audience` or `ages` default and "For ages 6-10.": the stated ages, and
  the default audience is cleared;
- an `indoors` default and "This program will be held on Zoom.": `online`;
- default tags and a title such as "Comedy Night": the topic is added to
  the default tags.

A default that nothing contradicts stays. A value a source or a person
really gave, or one read from the event's own page, is never replaced.
`from_defaults` is kept with the stored event (only known field names) and
is never part of what the API returns.

The rules are strict: a wrong fact is worse than a missing one. Nothing is
filled from a statement that is negated ("this is not a free event", "will
not be held online", "no es gratuita"), about another time ("last year this
program was held on Zoom", "free admission ended last season"), about other
events ("the library also hosts free programs") or about other people
(vendors, volunteers, parents). A word glued by a hyphen to another word
counts as part of it ("alcohol-free" says nothing about the cost).

| Field | Filled when the text says | Not when |
|---|---|---|
| `cost` → `Free` | "free admission", "admission is free", "this event is free", "free and open to the public", "free event", "free to attend", "no charge", "no cost", "free of charge", "Free!", "Cost: free", "Movie Night – FREE", "gratis", "entrada gratuita" | a price, fee, ticket price or donation appears anywhere in the text; the phrase is about something else ("free parking", "free coffee", "free play", "feel free", "free will offering", "free with museum admission", a "Free Library"); it has a condition or a group ("free for members", "kids free", "free on Sundays", "gratis para miembros"); "-free" compounds; negations; other events |
| `cost` → a price | exactly one price for taking part, said to be one: "Tickets are $45", "Admission $5", "$7 at the door", "Ticket price $12, taxes included", "$35 includes all supplies", "$10 materials fee" | the amount is a prize, gift card, a gift to bring, money raised, donation, deposit, an income limit, or for parking, food, vendors or tables; two or more prices ("Early bird tickets $10 until Dec 1; $15 after"); a price next to a free group ("Tickets $45; members free") or next to "free" ("Free admission; tickets $10 at the door for the late show") |
| `ages`, `age_min`, `age_max` | "ages 6-10", "ages 6 to 10", "ages 12 and up", "ages 12+", "all ages", "adults only", "for children under 5" | the ages are about prices or rules ("children under 5 free", "ages 6-10: $5", "ages 12 and up must be accompanied"); they are someone else's ("parents of children ages 5-10", "grandchildren ages 3-12 are welcome too"); the text gives two different age statements |
| `registration` → `required` | "registration required", "must register", "RSVP required", "tickets required", "please register", a sentence that starts "Register ...", "Sign up ..." or "RSVP ...", "To register, ...", "se requiere inscripción" | "register to vote", "sign up to bring a dish", "sign up for our newsletter"; registration or appointments "encouraged", "recommended", "appreciated" or "preferred" ("Appointments preferred; walk-ins are welcome too"); what vendors, exhibitors, volunteers or students' projects must do; any "no registration" wording; a condition ("registration required for groups of 10 or more", "for the bus") |
| `registration` → `drop-in` | "no registration required", "registration is not required", "encouraged but not required", "drop in anytime", "Drop-In" in the title, "walk-ins welcome", "walk-ins will be welcome", "no tickets needed", "come and go", "no se requiere inscripción" | "drop in the box"; any wording, even conditional or for one part only, that asks people to sign up ("No registration needed for the talk; sign up for the lunch" fills neither drop-in nor required) |
| `setting` → `online` | "(Virtual)", "[Online]", "Virtual:" or "– Online" in the title; "online only", "this program will be held on Zoom", "held online", "webinar", "por Zoom", "taller virtual"; a meeting link ([`online_url`](descriptions.md#the-link-to-an-online-event)) | the text says it is not held online, or was online at another time; a watch party or recorded webinar in a room; a book's or film's plot; in person, hybrid or presencial wording (that is `hybrid`) |
| `setting` → `online` (weaker wording) | "on Zoom", "via Google Meet", "virtual book club", "online class", "join us online" | the text also names a place to attend (a hall, room, library, park...), a stream, "also on Zoom"; or it is about online things ("learn about our online courses", "online safety"); "register online", "Zoom link to follow" |
| `setting` → `hybrid` (in person and online) | "hybrid", "in person and on Zoom", "in the Community Room or on Zoom", "on Zoom and at the library", "Virtual y presencial."; a meeting link and a place to attend ("Join at Riverton Town Hall or https://zoom.us/j/...") | as for online; a link for another part, date or event ("Part 2 on December 17 will be online: ...", "Also this week: our online author talk at ...") |
| `setting` → `outdoors` | "outdoors", "outside", "on the trail(s)", "outdoor concert", "rain or shine", "weather permitting", "bring lawn chairs", "rain date", "In the Park" in the title, "al aire libre"; "hike" / "hiking" when nothing names a talk or a room | "outside" is about something else ("no outside food", "outside the lines"); "price hike", "outdoor gear"; a talk, meeting or slideshow about hiking; the text also mentions indoors, inside, online, Zoom, a rain location, "in case of rain", or "if the weather ... otherwise" |
| `setting` → `indoors` | "indoors", "indoor" ("indoor courts") | "indoor/outdoor", "indoor plants"; the text also mentions outdoors, outside, rain, weather, online, Zoom or hybrid |
| `online_url` | an `https://` meeting or stream link in the location, title or description; only for an event that is online or hybrid ([The link to an online event](descriptions.md#the-link-to-an-online-event)) | a sign-up link, the organizer's home page, a recording or a past event's link, a text that says the event is not online; never put together from a meeting number |
| `tags` | topic words in the title or the first 800 characters of the description, added after the source's own tags (up to 12 in all) and listed in `tags_from_description` ([Tags](descriptions.md#tags-and-the-shared-vocabulary)) | a civic meeting; a member's listing; the event already has 12 tags; the topic is in `not_inferred` |

**Shown on the page.** An online or hybrid event gets one way in: "Join
online" to `online_url`, else "Sign up for the link" to its registration
link, else "Details on the organizer's page". An event the source states is
online reads "Online" as its place; a hybrid one shows the address and "and
online". A guessed online never hides the venue: when `setting` is in
`from_description` and the event has a location, the page keeps the
location and its map link and adds "online" (or "and online") marked as
read from the description, and the `.ics` entry keeps the location as
`LOCATION`. A location that is a link or has one in it ("Zoom: https://...")
is no venue: the place reads "Online", marked when read from the
description, with no map link. The `.ics` entry's `URL` is the link
(`LOCATION` too, only for an event the source states is online).

## Added by the API

Each event returned by the API also has:

| Field | Notes |
|---|---|
| `event_url` | Its page on your calendar. |
| `google_url` | "Add to Google Calendar" link. |
| `ics_url` | Its `.ics` file, for Apple Calendar and Outlook. |
| `registration_google_url` | A Google Calendar reminder for the registration date, when there is one. |
| `changes` | The last ten changes: which field, before, after, when. |
| `from_description` | Present when fields were filled from the event's own words: a list such as `["cost", "ages", "online_url", "tags"]`. |
| `tags_from_description` | Present when topics were added from the event's own words: the topics added, e.g. `["music", "holiday"]`. The rest of `tags` is the source's own. |
| `audience_tags` | Always present: who the event is for, from its fields (`audience`, `ages`, `age_min`, `age_max`) and its own words, e.g. `["families", "young"]`; `[]` when nothing says. Stated ages decide: a group named only by a word is kept when it fits the ages the fields or the words state ("for kids and their parents" with ages 0-5 is `families`, `babies`, `young`). Groups: `families`, `babies`, `young`, `kids`, `tweens`, `teens`, `adults`, `older` plus a site's own ([Tags](descriptions.md#tags-and-the-shared-vocabulary)). A civic meeting's come from its fields only. |
| `place_tags` | Always present: what kind of place the event is in, from its location (or the organizer's name when the location is empty or only a room, and the source does not state the event is online), e.g. `["library"]`; `[]` when nothing says. A street ("12 Taphouse Lane") is not a place, nor a school district ("Riverton Central School District"); "The Library Tavern" is a `bar`. |

## Example

```json
{
  "id": "5f424f7cf9df",
  "title": "Family Printmaking",
  "date": "2027-03-13",
  "time": "11:00",
  "end_time": "12:30",
  "end_date": "2027-03-13",
  "all_day": false,
  "time_unknown": false,
  "timezone": "America/Chicago",
  "location": "Riverton Arts Center, 20 Depot Square",
  "locality": "local",
  "setting": "indoors",
  "description": "Make a print to take home. Aprons provided.",
  "category": "events",
  "url": "https://www.rivertonarts.example/events/family-printmaking",
  "tags": ["art", "family"],
  "ages": ["Ages 6-12 with an adult"],
  "age_min": 6,
  "age_max": 12,
  "cost": "$10 per family",
  "registration": "required",
  "registration_url": "https://www.rivertonarts.example/register/118",
  "registration_deadline": "2027-03-10T17:00",
  "status": "scheduled",
  "source": "Riverton Arts Council",
  "source_key": "arts_council",
  "checked_at": "2027-03-01T09:14:03.000Z"
}
```
