# Event fields

Every event, whatever its source, ends up as one record with the fields
below. Parsers produce them, members fill them in on the form, and the API
returns them.

One rule covers all of them: **a fact the organizer did not state stays
empty.** The page then says "not provided" instead of showing a guess.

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
| `end_date` | `YYYY-MM-DD` | Only for events that end on another day. |
| `all_day` | `true` / `false` | |
| `location` | text, up to 350 characters | Venue and address, or "Online". |
| `locality` | `local` or `nearby` | `local` is your town. Visitors see `nearby` only on request. When empty, the server decides from the place. |
| `setting` | `unknown`, `indoors`, `outdoors`, `online`, `mixed` | |
| `timezone` | IANA name | Set by the server. Read-only. |

## What it is

| Field | Format | Notes |
|---|---|---|
| `description` | text | Parsers: cut at 500 characters. Members: up to 4000. |
| `category` | `events`, `schools`, `government` | Community events, school dates, civic meetings. |
| `url` | http(s) address | The organizer's page for this event. This and every other link field is dropped unless it is a plain `http` or `https` address. |
| `tags` | list of words | Used by search and interest matching. |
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

Shown for `category: government`.

| Field | Format |
|---|---|
| `agenda` | text |
| `attendance` | text: how to attend |
| `comment_instructions` | text: how to submit comments |
| `watch_url` | http(s) address: stream or recording |
| `reporting_url` | http(s) address: related coverage |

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

## Added by the API

Each event returned by the API also has:

| Field | Notes |
|---|---|
| `event_url` | Its page on your calendar. |
| `google_url` | "Add to Google Calendar" link. |
| `ics_url` | Its `.ics` file, for Apple Calendar and Outlook. |
| `registration_google_url` | A Google Calendar reminder for the registration date, when there is one. |
| `changes` | The last ten changes: which field, before, after, when. |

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
