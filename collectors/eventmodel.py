"""The event record every adapter produces, and helpers to build one.

Two ways to build an event:

* ``make_event`` when your parser already has clean values (title, a
  ``YYYY-MM-DD`` date, a clock time).
* ``from_record`` when you hold somebody else's record (a JSON feed, the
  output of a scraping tool) with its own field names and date formats.

The full field list is in docs/event-schema.md.
"""
import re
from datetime import datetime
from hashlib import md5
from html import unescape

from titletimes import title_time

try:  # python-dateutil is in requirements.txt; degrade to ISO-only without it
    from dateutil import parser as _dateparser
except ImportError:  # pragma: no cover
    _dateparser = None


def clean(text):
    """Plain single-line text: no tags, entities, ICS escapes or stray commas."""
    text = unescape(str(text))
    text = re.sub(r"\\[nN]", ", ", text)  # ICS line break -> separator
    text = re.sub(r"\\([,;\\])", r"\1", text)  # ICS escaped , ; \
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(r"(?:,\s*){2,}", ", ", text)
    return text.strip().strip(",").strip()


_CLOCK = re.compile(r"^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(?:([ap])\.?\s*m\.?)?$", re.I)
_RANGE = re.compile(r"\s*(?:-|\u2013|\u2014|\bto\b|\buntil\b)\s*", re.I)


def tidy_clock(text):
    """One clock time in the form the calendar reads, or the text unchanged.

    ``7pm`` -> ``7:00 PM``, ``7:30 p.m.`` -> ``7:30 PM``, ``19:00`` stays,
    ``noon`` -> ``12:00 PM``, ``all day`` -> ``All Day``.
    """
    value = str(text or "").strip()
    low = value.lower().rstrip(".")
    if low in ("all day", "all-day", "allday"):
        return "All Day"
    if low in ("noon", "12 noon"):
        return "12:00 PM"
    if low == "midnight":
        return "12:00 AM"
    match = _CLOCK.match(value)
    if not match:
        return value
    hour, minute, half = int(match.group(1)), match.group(2) or "00", match.group(3)
    if half:
        return f"{hour}:{minute} {half.upper()}M" if 1 <= hour <= 12 else value
    # No am/pm: only a 24-hour clock with minutes is unambiguous.
    return f"{hour:02d}:{minute}" if match.group(2) and hour <= 23 else value


def _readable(value):
    return value == "All Day" or bool(re.fullmatch(r"\d{1,2}:\d{2}(?: [AP]M)?", value))


def _half_day_minutes(value):
    hour, minute = value.split(" ")[0].split(":")
    return (int(hour) % 12) * 60 + int(minute)


def split_times(time, end_time=""):
    """``("7-9 pm", "")`` -> ``("7:00 PM", "9:00 PM")``.

    A range written in the start time is split when there is no end time.
    A start without am/pm borrows it from the end only when that keeps the
    range in order (7-9 pm). Across noon (11-1 pm) the text is left as it
    is: the calendar then shows "time not provided" instead of a guess.
    """
    time, end_time = str(time or "").strip(), str(end_time or "").strip()
    if tidy_clock(time) == "All Day":
        return "All Day", ""
    parts = _RANGE.split(time)
    if end_time or len(parts) != 2 or not all(parts):
        return tidy_clock(time), tidy_clock(end_time)
    start_text, end = parts[0].strip(), tidy_clock(parts[1])
    if not _readable(end):
        return time, ""
    bare = _CLOCK.match(start_text)
    if bare and not bare.group(3) and int(bare.group(1)) <= 12 and end[-2:] in ("AM", "PM"):
        borrowed = tidy_clock(start_text + end[-2:])
        if _readable(borrowed) and _half_day_minutes(borrowed) < _half_day_minutes(end):
            return borrowed, end
        return time, ""
    start = tidy_clock(start_text)
    return (start, end) if _readable(start) else (time, "")


def event_id(source_key, title, date):
    """Stable id: the same source, title and date always give the same id."""
    return md5(f"{source_key}:{title}:{date}".encode()).hexdigest()[:12]


def make_event(source_key, src, title, date="", time="", end_time="",
               location="", description="", url="", audience="", tags=None,
               **extra):
    """Build one event record.

    ``date`` is ``YYYY-MM-DD``. ``time`` and ``end_time`` are clock times such
    as ``7:00 PM``, ``7pm`` or ``19:00`` (or ``All Day``); a range such as
    ``7-9 pm`` in ``time`` is split for you. Leave anything
    the source does not state empty: the calendar shows "not provided"
    rather than a guess. ``extra`` takes the optional fields from
    docs/event-schema.md (cost, registration, age_min, ...).
    """
    def s(value):
        return str(value).strip() if value else ""

    title, time, end_time = s(title), s(time), s(end_time)
    if src.get("title_times"):
        title, time, end_time = title_time(title, time, end_time)
    time, end_time = split_times(time, end_time)
    event = {
        "id": event_id(source_key, title, date),
        "source": src["name"],
        "source_key": source_key,
        "tier": src.get("tier", 1),
        "title": title,
        "date": s(date),
        "time": time,
        "end_time": end_time,
        "location": clean(s(location)) or src.get("location_default", ""),
        "description": s(description)[:500],
        "url": s(url),
        "category": src.get("category", "events"),
        # Empty lets the server decide from the place (site config patterns).
        "locality": src.get("locality", ""),
        "audience": s(audience),
        "tags": list(tags or []),
    }
    for key, value in extra.items():
        if key in OPTIONAL_FIELDS and value not in (None, "", []):
            event[key] = value
    return event


# Optional fields an adapter may add. The server validates them again.
OPTIONAL_FIELDS = {
    "end_date", "all_day", "status", "cost", "ages", "age_min", "age_max",
    "registration", "registration_url", "registration_opens",
    "registration_deadline", "setting", "organizer", "accessibility",
    "parking", "rain_plan", "welcoming", "agenda", "attendance",
    "comment_instructions", "watch_url", "reporting_url",
}

# Names other tools use for the same thing, most specific first.
ALIASES = {
    "title": ("title", "name", "summary", "event_name", "headline"),
    "start": ("start", "start_date", "startDate", "start_time", "startTime",
              "datetime", "dtstart", "begin", "starts_at"),
    "end": ("end", "end_date", "endDate", "end_datetime", "dtend",
            "ends_at"),
    "location": ("location", "venue", "place", "address", "where"),
    "description": ("description", "details", "body", "content", "excerpt"),
    "url": ("url", "link", "event_url", "href", "permalink"),
    "cost": ("cost", "price", "admission", "fee"),
    "audience": ("audience", "age_group"),
    "organizer": ("organizer", "host", "presenter"),
}
STATUS = {
    "scheduled": "scheduled", "confirmed": "scheduled",
    "canceled": "canceled", "cancelled": "canceled",
    "postponed": "postponed", "rescheduled": "postponed",
}
REGISTRATION = {"unknown", "drop-in", "required", "opens-soon", "waitlist",
                "closed"}
SETTING = {"unknown", "indoors", "outdoors", "online", "mixed"}


def dig(record, path):
    """``dig({"a": {"b": 1}}, "a.b") -> 1``; missing parts give ``None``."""
    value = record
    for part in str(path).split("."):
        if isinstance(value, dict):
            value = value.get(part)
        elif isinstance(value, list) and part.isdigit() and int(part) < len(value):
            value = value[int(part)]
        else:
            return None
    return value


def _first(record, names, mapping):
    for name in names:
        value = dig(record, mapping[name]) if name in mapping else record.get(name)
        if value not in (None, "", [], {}):
            return value
    return None


def _place(value):
    """A location may be text, an object such as schema.org Place, or a list."""
    if isinstance(value, dict):
        address = value.get("address")
        if isinstance(address, dict):
            address = ", ".join(str(address[k]) for k in (
                "streetAddress", "street", "addressLocality", "city")
                if address.get(k))
        parts = [value.get("name") or value.get("venue"), address,
                 value.get("city")]
        return ", ".join(dict.fromkeys(str(p) for p in parts if p and not isinstance(p, (dict, list))))
    if isinstance(value, list):
        return ", ".join(dict.fromkeys(filter(None, (_place(v) for v in value))))
    return str(value or "")


def _name(value):
    """A person or organization given as text, an object, or a list of either."""
    if isinstance(value, list):
        value = value[0] if value else ""
    if isinstance(value, dict):
        value = value.get("name") or ""
    return str(value or "")


def _time_only(value):
    """True for a clock with no date: ``7:00 PM``, ``19:00``, ``7-9 pm``, ``noon``."""
    if not isinstance(value, str):
        return False
    return _readable(split_times(value)[0])


def parse_moment(value, tz):
    """Read a date or date-time in almost any format.

    Returns ``(date, time)`` as ``("2026-12-05", "19:00")``; ``time`` is empty
    for a date without a clock. A value with a UTC offset is converted to the
    site's time zone; a value without one is taken as local time.
    """
    if value in (None, ""):
        return "", ""
    if isinstance(value, (int, float)):  # epoch seconds or milliseconds
        seconds = value / 1000 if value > 1e11 else value
        moment = datetime.fromtimestamp(seconds, tz)
        return moment.strftime("%Y-%m-%d"), moment.strftime("%H:%M")
    text = str(value).strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        return text, ""
    if re.fullmatch(r"\d{8}", text):
        return f"{text[:4]}-{text[4:6]}-{text[6:]}", ""
    moment = None
    try:
        moment = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        if _dateparser:
            try:
                moment = _dateparser.parse(text)
            except (ValueError, OverflowError):
                moment = None
    if moment is None:
        return "", ""
    if moment.tzinfo is not None:
        moment = moment.astimezone(tz)
    has_clock = bool(re.search(r"\d{1,2}:\d{2}|\d\s*[ap]\.?m|T\d{2}", text, re.I))
    return moment.strftime("%Y-%m-%d"), moment.strftime("%H:%M") if has_clock else ""


def from_record(source_key, src, record, tz, mapping=None):
    """Turn a foreign record into an event, or ``None`` if it has no title/date.

    Understands the common spellings (``name``/``title``, ``start``/
    ``startDate``/``date`` + ``time``, ``venue``/``location`` as text or
    object, ...). ``mapping`` names where a field lives when the record uses
    something else: ``{"title": "fields.headline", "start": "when.begin"}``.
    """
    if not isinstance(record, dict):
        return None
    mapping = mapping or {}

    def pick(field):
        return _first(record, ALIASES.get(field, (field,)), mapping)

    def named(field):
        return dig(record, mapping[field]) if field in mapping else record.get(field)

    title = clean(pick("title") or "")
    # The date comes from "date" or from a full start value. A start that is
    # only a clock ("7:00 PM") is a time, never a date.
    date, time = parse_moment(named("date"), tz) if named("date") else ("", "")
    start = pick("start")
    if _time_only(start):
        time = time or start.strip()
    elif start not in (None, ""):
        start_date, start_time = parse_moment(start, tz)
        date, time = date or start_date, time or start_time
    if named("time"):
        time = str(named("time")).strip()
    if not title or not date:
        return None

    end = pick("end")
    if _time_only(end):
        end_date, end_time = "", end.strip()
    else:
        end_date, end_time = parse_moment(end, tz)
    if named("end_time"):
        end_time = str(named("end_time")).strip()

    extra = {}
    if end_date and end_date != date:
        extra["end_date"] = end_date
    all_day = record.get("all_day", record.get("allDay"))
    if all_day is True:
        time, end_time = "All Day", ""
    status = STATUS.get(str(record.get("status", "")).lower().split("/")[-1].replace("event", ""))
    if status:
        extra["status"] = status
    cost = pick("cost")
    if cost not in (None, ""):
        extra["cost"] = "Free" if cost in (0, "0", "0.00") else clean(cost)[:250]
    for field, allowed in (("registration", REGISTRATION), ("setting", SETTING)):
        if record.get(field) in allowed:
            extra[field] = record[field]
    for field in ("age_min", "age_max"):
        value = record.get(field)
        if isinstance(value, int) and 0 <= value <= 120:
            extra[field] = value
    for field in ("registration_url", "watch_url", "reporting_url",
                  "registration_opens", "registration_deadline",
                  "accessibility", "parking", "rain_plan", "welcoming",
                  "agenda", "attendance", "comment_instructions"):
        if isinstance(record.get(field), str) and record[field].strip():
            extra[field] = record[field].strip()
    organizer = _name(pick("organizer"))
    if organizer:
        extra["organizer"] = clean(organizer)[:180]
    ages = record.get("ages")
    if isinstance(ages, str):
        ages = [ages]
    if isinstance(ages, list) and ages:
        extra["ages"] = [clean(a)[:70] for a in ages if a][:8]

    tags = record.get("tags") or record.get("categories") or []
    if isinstance(tags, str):
        tags = [t.strip() for t in tags.split(",")]
    tags = [clean(t)[:80] for t in tags if isinstance(t, str) and t.strip()][:12]

    event = make_event(
        source_key, src, title, date=date, time=time, end_time=end_time,
        location=_place(pick("location")), description=clean(pick("description") or ""),
        url=str(pick("url") or src.get("url", "")), audience=clean(pick("audience") or ""),
        tags=tags, **extra)
    # A record with its own id keeps its identity when the title or date changes.
    foreign_id = record.get("id") or record.get("uid") or record.get("guid")
    if foreign_id not in (None, ""):
        event["id"] = md5(f"{source_key}:#{foreign_id}".encode()).hexdigest()[:12]
    locality = record.get("locality")
    if locality in ("nearby", "local"):
        event["locality"] = locality
    return event


def unique_ids(events):
    """Give events that share an id their own.

    Two sessions of one program can carry the same site id, and two events
    can share a title and a date. The first (by date and time) keeps the id,
    so an id never changes when a second session is added later; the others
    get an id that also depends on their date and time.
    """
    seen = set()
    for event in sorted(events, key=lambda e: (e.get("date", ""), e.get("time", ""), e.get("title", ""))):
        if event["id"] in seen:
            event["id"] = md5(f"{event['id']}:{event.get('date')}:{event.get('time')}".encode()).hexdigest()[:12]
        seen.add(event["id"])
    return events
