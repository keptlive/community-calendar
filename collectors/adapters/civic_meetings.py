"""Civic meetings: a meetings feed from an agenda system or a news site.

meetings   a JSON list of meetings, from a file (``path``) or an address (``url``)

Each meeting becomes one event in category ``government`` that names its
board (``meeting_body``: "Planning Board") and carries its links by name: the
meeting page (``url``), the agenda (``agenda_url``), the packet
(``packet_url``), the video or stream (``watch_url``), the minutes
(``minutes_url``) and coverage (``reporting_url``). By default a meeting is
listed only once its agenda is published: no agenda, no event. A canceled or
moved meeting is listed when its agenda was published or it is listed
already (so a listing on hand never stays "scheduled" by mistake); one that
never had an agenda never appears.

The feed's own event id is the event's id, for good: a page that appears, a
new title or a new date never changes it, and no other meeting ever takes it
(``FINAL_ID_MARK``). A record without one keeps the id rules of every
source. A good read is the whole feed (``WHOLE_FEED_MARK``): a meeting dated
after today that it no longer has is removed; today's and past ones stay
(see ``collect.merge_source``).

The search page's civic meetings topic reads the body names. The feed
format and every setting are in docs/meetings.md.
"""
import json
import math
import re
from datetime import datetime, timezone
from hashlib import md5
from pathlib import Path
from urllib.parse import quote

from eventmodel import FINAL_ID_MARK, KNOWN_ONLY_MARK, WHOLE_FEED_MARK, clean, dig, parse_moment, split_times
from registry import adapter

# (No import from this package: a copy of this file works as a plugin, see
# docs/data-sources.md.)

MAX_BYTES = 10 * 1024 * 1024

# Where each part of a meeting is found, most specific first. A source's
# ``fields`` setting is tried before these ({"page_id": "meeting_id"});
# dots walk into nested objects ("links.agenda").
FIELDS = {
    "id": ("id", "event_id", "meeting_uid", "uid", "guid"),
    "body": ("meeting_body", "body", "body_name", "board", "committee", "organization"),
    "title": ("title", "name", "meeting_name"),
    "date": ("date", "meeting_date", "start_date", "day"),
    "start": ("start", "time", "start_time", "starts_at", "datetime"),
    "end": ("end", "end_time", "ends_at"),
    "location": ("location", "place", "venue", "room", "address", "where"),
    "agenda_published": ("agenda_published", "agenda_posted", "has_agenda", "agenda_available"),
    "page_id": ("page_id", "meeting_id", "slug"),
    "status": ("status", "state", "meeting_status"),
    "new_date": ("new_date", "rescheduled_to", "moved_to"),
    "new_start": ("new_start", "new_time"),
    "description": ("description", "details", "notes"),
    # Links. "agenda", "minutes" and "video" count only when they hold an
    # address; an agenda written out as text is the event's agenda.
    "page": ("page_url", "url", "link", "meeting_url", "links.page", "links.meeting"),
    "agenda": ("agenda_url", "links.agenda", "agenda"),
    "packet": ("packet_url", "agenda_packet_url", "links.packet", "packet"),
    "watch": ("watch_url", "video_url", "stream_url", "livestream_url", "links.video", "links.watch",
              "links.stream", "video"),
    "minutes": ("minutes_url", "links.minutes", "minutes"),
    "coverage": ("coverage_url", "reporting_url", "story_url", "article_url", "links.coverage", "coverage"),
}
# The event field each link is kept in.
LINKS = {"agenda": "agenda_url", "packet": "packet_url", "watch": "watch_url",
         "minutes": "minutes_url", "coverage": "reporting_url"}
STATUS = {
    "scheduled": "scheduled", "confirmed": "scheduled", "tentative": "scheduled", "active": "scheduled",
    "canceled": "canceled", "cancelled": "canceled", "cancel": "canceled",
    "postponed": "postponed", "rescheduled": "rescheduled", "moved": "rescheduled",
}
_TRUE = {"true", "yes", "y", "1", "published", "posted"}
_FALSE = {"false", "no", "n", "0", "", "none", "null", "unpublished", "draft"}
# "Canceled" or "postponed" counts in a title only as a marker:
# - first, when the rest names the meeting ("Canceled Planning Board
#   Meeting", "CANCELLED: Conservation Council", "Postponed - Work Session");
# - after a dash, a colon or a bracket, whatever follows ("Planning Board --
#   Cancelled due to weather", "Zoning Board of Appeals (Postponed)");
# - last ("Planning Board Meeting Canceled").
# Elsewhere it is part of the name: "Hearing on the Canceled Contract",
# "Review of Postponed Projects".
_OFF_WORD = r"(cancell?ed|postponed)"
_OFF_START = re.compile(r"^\W*(?:\(\s*" + _OFF_WORD + r"\s*\)|" + _OFF_WORD + r"\b)\s*[:\-\u2013\u2014!|]*\s*(.*)$",
                        re.I | re.S)
_OFF_AFTER = re.compile(r"(?:[\-\u2013\u2014|]|:|[(\[])\s*" + _OFF_WORD + r"\b", re.I)
_OFF_END = re.compile(r"(?:^|[\s,*])" + _OFF_WORD + r"[\s)\]!*.]*$", re.I)
_MEETING_NAME = re.compile(r"\b(?:meetings?|sessions?|hearings?|workshops?|forums?)\b", re.I)
_PLACEHOLDER = re.compile(r"\{([A-Za-z0-9_.]+)\}")

# The body in a title: "Riverton Village Board Regular Meeting" is the
# Riverton Village Board, "Special Meeting of the Conservation Council" the
# Conservation Council. A name without a body word ("Public Hearing on the
# Budget") names no body.
_BODY_WORD = re.compile(r"\b(?:boards?|councils?|commissions?|committees?|subcommittees?|trustees|authority|"
                        r"agency|legislature|selectboard|aldermen|task force)\b", re.I)
_MARKS = re.compile(r"\(?\b(?:cancell?ed|postponed|rescheduled|revised|amended|updated)\b\)?:?", re.I)
_KINDS = r"(?:(?:regular|special|monthly|annual|joint|emergency|organizational|reorganization|business|budget|public)\s+)*" \
         r"(?:meetings?|work\s+sessions?|sessions?|workshops?|hearings?)"
_KIND_OF = re.compile(r"^\s*" + _KINDS + r"\s+of\s+(?:the\s+)?", re.I)
_KIND_TAIL = re.compile(r"[\s,]*\b" + _KINDS + r"\b.*$", re.I)


def _body_of_title(title):
    """The body a meeting's title names, or ""."""
    text = re.sub(r"\s+", " ", _MARKS.sub(" ", str(title or ""))).strip()
    for part in re.split(r"\s+[-–—|:]\s+|:\s+|\s+[-–—]$", text):
        name = _KIND_TAIL.sub("", _KIND_OF.sub("", part)).strip(" ,-–—:")
        if name and len(name) <= 80 and _BODY_WORD.search(name):
            return name
    return ""


def _named_in(title, names):
    """The longest of the source's body names that the title contains."""
    low = " " + re.sub(r"[^\w&']+", " ", str(title).lower()) + " "
    found = [n for n in names if " " + re.sub(r"[^\w&']+", " ", n.lower()).strip() + " " in low]
    return max(found, key=len) if found else ""


def _flag(value):
    """True, False or None (not stated) for an agenda-published flag."""
    if isinstance(value, bool):
        return value
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return value != 0
    word = str(value).strip().lower()
    return True if word in _TRUE else False if word in _FALSE else None


def _link(value):
    """An address a visitor can open: http(s), or a path on the site ("/meeting/12")."""
    if not isinstance(value, str):
        return ""
    value = value.strip()
    # (No backslash in a path: browsers read a path that starts "/\" as
    # another site's address.)
    if re.match(r"^https?://\S+$", value, re.I) or re.match(r"^/[^/\\\s][^\s\\]*$", value):
        return value[:2000]
    return ""


def _fill(template, values, record):
    """The page address from a template such as ``/meeting/{meeting_id}``,
    or "" when a value it names is missing (the page does not exist yet)."""
    missing = []

    def one(match):
        name = match.group(1)
        value = values.get(name)
        if value in (None, ""):
            value = dig(record, name)
        if value in (None, "") or isinstance(value, (bool, dict, list)):
            missing.append(name)
            return ""
        return quote(str(value).strip(), safe="-_.~")

    filled = _PLACEHOLDER.sub(one, str(template))
    return "" if missing else filled


def _document(ctx):
    src = ctx.src
    if src.get("path"):
        file = Path(src["path"])
        file = file if file.is_absolute() else ctx.base_dir / file
        if file.stat().st_size > MAX_BYTES:
            raise ValueError("The meetings file is larger than 10 MB.")
        text = file.read_text(encoding="utf-8")
        when = datetime.fromtimestamp(file.stat().st_mtime, timezone.utc)
    else:
        reply = ctx.get(src["url"], timeout=20)
        reply.raise_for_status()
        text, when = reply.text, None
        if len(text) > MAX_BYTES:
            raise ValueError("The meetings feed is larger than 10 MB.")
    # An empty or half-written file is no answer: the listings on hand stay.
    if not text.strip():
        raise ValueError("The meetings feed is empty.")
    document = json.loads(text)
    if src.get("path"):
        # The data is as fresh as the file, not as this run.
        ctx.mark_checked(when)
    return document


def _records(document, src):
    if src.get("events_path"):
        document = dig(document, src["events_path"])
    elif isinstance(document, dict):
        for key in ("meetings", "events", "items", "data", "results"):
            if isinstance(document.get(key), list):
                document = document[key]
                break
    if not isinstance(document, list):
        raise ValueError("No list of meetings found. Set events_path.")
    return document


def _feed_id(value):
    """The feed's own id as text, or "": 9101, "9101", 9101.0 and " 9101 "
    are one id."""
    if value is None or isinstance(value, (bool, dict, list)):
        return ""
    if isinstance(value, float):
        if not math.isfinite(value):
            return ""
        return str(int(value)) if value.is_integer() else repr(value)
    text = re.sub(r"\s+", " ", str(value)).strip()
    if re.fullmatch(r"-?\d+\.0+", text):
        text = text.split(".")[0]
    return text[:200]


def _off_in_title(title):
    """ "canceled" or "postponed" when the title says so as a marker."""
    word = ""
    match = _OFF_START.match(title)
    if match:
        rest = match.group(3)
        if rest.strip() and (_BODY_WORD.search(rest) or _MEETING_NAME.search(rest)):
            word = match.group(1) or match.group(2)
    if not word:
        match = _OFF_AFTER.search(title) or _OFF_END.search(title)
        word = match.group(1) if match else ""
    return "postponed" if word.lower() == "postponed" else "canceled" if word else ""


# Clock text: "19:30", "7:30 PM", "7-9 pm", "7:00 PM - 9:00 PM", "noon".
_CLOCK_TEXT = re.compile(r"\s*(?:(?:\d{1,2}(?::\d{2}){0,2}(?!\d)|noon|midnight)\s*(?:[ap]\.?\s*m\.?)?\s*"
                         r"(?:(?:-|–|—|to\b|until\b)\s*)?)+", re.I)
_NO_TIME = re.compile(r"\s*(?:tb[ad]|to be (?:determined|announced)|time tb[ad]|n/?a|none)\s*", re.I)
_HALF_DAY = re.compile(r"[ap]\.?\s*m\b|noon|midnight", re.I)
_BARE_HOUR = re.compile(r"(?<![\d:])[1-9](?::[0-5]\d)?(?![\d:])(?!\s*[ap]\.?\s*m)", re.I)


def _clock(value):
    """Clock text for the model's ``split_times``, "" for no time ("TBD"), or
    None when the value is no clock (a date and time, a timestamp).

    A one-digit hour with no am or pm is evening: a public meeting at "7:30"
    or "7-9" is at 7:30 PM or 7 to 9 PM. Two digits are a 24-hour clock
    ("09:00", "19:30"); "7:30 am" says morning.
    """
    if not isinstance(value, str):
        return None
    text = value.strip()
    if _NO_TIME.fullmatch(text):
        return ""
    if not _CLOCK_TEXT.fullmatch(text) or not re.search(r"\d|noon|midnight", text, re.I):
        return None
    if not _HALF_DAY.search(text):
        text = _BARE_HOUR.sub(lambda match: match.group(0) + " pm", text)
    return text


def _said(clock):
    """A clock as people say it: "19:30" -> "7:30 PM"."""
    match = re.fullmatch(r"(\d{1,2}):(\d{2})", clock)
    if not match or int(match.group(1)) > 23:
        return clock
    hour = int(match.group(1))
    return f"{hour % 12 or 12}:{match.group(2)} {'AM' if hour < 12 else 'PM'}"


def _moment(value, tz):
    """``(date, clock text)`` from a date, a date and time, or a clock alone."""
    if value in (None, ""):
        return "", ""
    clock = _clock(value)
    if clock is not None:
        return "", clock
    return parse_moment(value, tz)


def _picker(src, record):
    own = src.get("fields") if isinstance(src.get("fields"), dict) else {}

    def pick(name):
        paths = own.get(name)
        paths = [paths] if isinstance(paths, str) else list(paths or [])
        for path in [*paths, *FIELDS[name]]:
            value = dig(record, path)
            if value not in (None, "", [], {}):
                return value
        return None
    return pick


def meeting_event(ctx, record):
    """One meeting record as an event, or ``(None, why)`` when it is not listed."""
    src = ctx.src
    pick = _picker(src, record)

    def text(name, limit=250):
        value = pick(name)
        return clean(str(value))[:limit] if isinstance(value, (str, int, float)) and not isinstance(value, bool) else ""

    names = [n for n in src.get("body_names") or [] if isinstance(n, str) and n.strip()]
    default_body = clean(src["default_body"])[:160] if isinstance(src.get("default_body"), str) else ""
    title = text("title", 180)
    # The board: the record's, a name of the source's in the title, the
    # title's own, or the source's default board ("Work Session").
    body = text("body", 160) or _named_in(title, names) or _body_of_title(title) or default_body
    title = title or (f"{body} Meeting" if body else "")
    if not title:
        return None, "no title or body"

    # The date: "date" (with a time, or "start" as a clock), or a full
    # start. Clock text goes to the model's own split_times.
    date, time = _moment(pick("date"), ctx.tz)
    start_date, start_time = _moment(pick("start"), ctx.tz)
    date, time = date or start_date, start_time if pick("start") not in (None, "") else time
    if not date:
        return None, "no date"
    end_time = _moment(pick("end"), ctx.tz)[1]
    time, end_time = split_times(time, end_time)

    status = STATUS.get(str(pick("status") or "").strip().lower(), "") or _off_in_title(title) or "scheduled"
    description, moved = text("description", 2000), False
    if status == "rescheduled":
        new_date, new_time = _moment(pick("new_date"), ctx.tz)
        new_time = _moment(pick("new_start"), ctx.tz)[1] or new_time
        new_time = split_times(new_time)[0] if new_time else ""
        if new_date and new_date != date:
            # Moved to a new date: the same event (the same id), on the new
            # date, so its followers are told.
            day = datetime.strptime(date, "%Y-%m-%d")
            description = (f"Moved from {day:%A, %B} {day.day}, {day.year}. " + description).strip()
            date, time, end_time = new_date, new_time or time, end_time if not new_time else ""
            status, moved = "scheduled", True
        elif new_time and new_time != time:
            # Moved to another time the same day.
            description = (f"Moved from {_said(time)}. " if time else "") + description
            description = description.strip()
            time, end_time, status, moved = new_time, "", "scheduled", True
        else:
            # No new date or time yet.
            status = "postponed"

    # No agenda, no event. A canceled or moved meeting without one is
    # listed only when it is listed already (the collector checks).
    links = {name: _link(pick(name)) for name in ("page", *LINKS)}
    published = _flag(pick("agenda_published"))
    if published is None:
        published = bool(links["agenda"])
    require = src.get("require_agenda", True) is not False
    known_only = False
    if require and not published:
        if status == "scheduled" and not moved:
            return None, "no agenda yet"
        known_only = True

    feed_id = _feed_id(pick("id"))
    values = {"id": feed_id, "page_id": pick("page_id"), "date": date, "body": body}
    url = links["page"]
    if not url and src.get("page_url"):
        url = _fill(src["page_url"], values, record)
    # No page of its own yet: the list of meetings.
    pending = not url
    if pending:
        url = _link(src.get("fallback_url")) or (_link(src.get("url")) if src.get("path") else "")

    extra = {"status": status, "meeting_body": body, "listed_with_agenda": require, "page_pending": pending and bool(url)}
    for name, field in LINKS.items():
        if links[name]:
            extra[field] = links[name]
    agenda_text = pick("agenda")
    if isinstance(agenda_text, str) and agenda_text.strip() and not links["agenda"]:
        extra["agenda"] = clean(agenda_text)[:1500]
    event = ctx.event(title, date=date, time=time, end_time=end_time,
                      location=text("location", 350) or src.get("default_location", ""),
                      description=description, url=url, **extra)
    if not extra["page_pending"]:
        event.pop("page_pending", None)
    event["category"] = "government"
    # The feed's own id ("" when it gives none): the event keeps it when a
    # page appears, the title changes or the meeting moves, and no other
    # listing ever takes it. Without one, the id rules of every source
    # (the same title, date and time; the same page of its own).
    event["feed_id"] = feed_id
    if feed_id:
        event["id"] = md5(f"{ctx.key}:#{feed_id}".encode()).hexdigest()[:12]
        event[FINAL_ID_MARK] = True
    # A good read is the whole list of meetings.
    event[WHOLE_FEED_MARK] = True
    if known_only:
        event[KNOWN_ONLY_MARK] = True
    if record.get("locality") in ("local", "nearby"):
        event["locality"] = record["locality"]
    return event, ""


@adapter("meetings")
def meetings(ctx):
    """A meetings feed: one record per meeting of a board, council or commission.

    Settings: ``path`` (a file, relative to sources.json) or ``url`` (an
    address); ``fields`` where a part is named otherwise
    (``{"page_id": "meeting_id"}``); ``page_url``, a template for the
    meeting's page (``"/meeting/{meeting_id}"``) and ``fallback_url`` when
    a value it names is missing; ``require_agenda`` (default true: no
    agenda, no event); ``default_location``; ``default_body``, the board of
    a meeting whose title names none; ``body_names``, the boards to find in
    longer titles; ``events_path`` when the list is nested. Events are
    always in category ``government``. See docs/meetings.md.
    """
    records = _records(_document(ctx), ctx.src)
    why, read = {}, []
    for record in records:
        if not isinstance(record, dict):
            why["not an object"] = why.get("not an object", 0) + 1
            continue
        event, reason = meeting_event(ctx, record)
        read.append((record, _feed_id(_picker(ctx.src, record)("id")), event, reason))
    # Two records with one id: one is the meeting, the one that can be
    # listed (its agenda published first), else the first; the other is
    # left out and never takes the id.
    rank = {}
    for n, (record, feed_id, event, _) in enumerate(read):
        if feed_id:
            order = (0 if event and KNOWN_ONLY_MARK not in event else 1 if event else 2, n)
            rank[feed_id] = min(rank.get(feed_id, order), order)
    events = []
    for n, (record, feed_id, event, reason) in enumerate(read):
        if feed_id and rank[feed_id][1] != n:
            why["a second record with the same id"] = why.get("a second record with the same id", 0) + 1
            kept = read[rank[feed_id][1]][0]
            names = [clean(str(r.get("title") or ""))[:80] for r in (kept, record)]
            ctx.warn(f'Two meetings in the feed have the id {feed_id} (“{names[0]}”, “{names[1]}”): '
                     f'“{names[1]}” is left out.')
        elif event:
            events.append(event)
        else:
            why[reason] = why.get(reason, 0) + 1
    if not events and "not an object" not in why:
        ctx.nothing_listed()  # a well-formed feed: no meeting to list right now (no agenda yet)
    left = ", ".join(f"{n} {reason}" for reason, n in sorted(why.items()))
    ctx.log(f"{len(events)} meetings listed from {len(records)} records" + (f" (left out: {left})" if left else ""))
    return events
