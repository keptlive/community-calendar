"""The event record every adapter produces, and helpers to build one.

Two ways to build an event:

* ``make_event`` when your parser already has clean values (title, a
  ``YYYY-MM-DD`` date, a clock time).
* ``from_record`` when you hold somebody else's record (a JSON feed, the
  output of a scraping tool) with its own field names and date formats.

The full field list is in docs/event-schema.md.
"""
import json
import re
from datetime import datetime
from hashlib import md5
from html import unescape
from urllib.parse import urljoin

from titletimes import title_time

try:  # python-dateutil is in requirements.txt; degrade to ISO-only without it
    from dateutil import parser as _dateparser
except ImportError:  # pragma: no cover
    _dateparser = None


# Invisible characters that can reorder or hide text on the page.
_BIDI = re.compile("[‪-‮⁦-⁩]")


def clean(text):
    """Plain single-line text: no tags, entities, ICS escapes or stray commas."""
    text = unescape(str(text))
    text = re.sub(r"\\[nN]", ", ", text)  # ICS line break -> separator
    text = re.sub(r"\\([,;\\])", r"\1", text)  # ICS escaped , ; \
    text = re.sub(r"<[^<>]+>", " ", text)
    text = _BIDI.sub("", text)
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(r"(?:,\s*){2,}", ", ", text)
    return text.strip().strip(",").strip()


# Set by an adapter on each occurrence of a repeating series (``True``). The
# occurrences share one page, so the collector never lets one take over
# another's id by that page.
SERIES_MARK = "_series"
# Set by an adapter on a moved or changed occurrence of a series: the
# ``[title, date, time]`` the occurrence had before it was moved, so it keeps
# that listing's id (see ``collect.merge_source``).
CONTINUES_MARK = "_continues"
# Set by an adapter on an event whose id is its source's own (a meetings
# feed's event id): the id is final. No other listing's title, date or page
# passes its id to the event (see ``collect.merge_source``).
FINAL_ID_MARK = "_final_id"
# Set by an adapter whose good read is its source's whole list (a meetings
# feed): a listing of the source dated after today that the read no longer
# has is removed (see ``collect.merge_source``).
WHOLE_FEED_MARK = "_whole_feed"
# Set on an event that is listed only when it is listed already (its id is
# saved from an earlier run): a canceled meeting whose agenda was never
# posted.
KNOWN_ONLY_MARK = "_known_only"
# All are for the collector only and are removed before events are saved.
COLLECTOR_MARKS = (SERIES_MARK, CONTINUES_MARK, FINAL_ID_MARK, WHOLE_FEED_MARK, KNOWN_ONLY_MARK)

# How much of an event's description is kept, counted the way the server
# (JavaScript) counts length: in UTF-16 code units. Search reads it, so keep
# more than a teaser.
DESCRIPTION_LIMIT = 2000

# HTML elements. Only these count as tags, so "x<y and y>z" or "<Enter>" in
# plain text stays as it is. Prefixed names cover Word's <o:p>.
_ELEMENTS = (
    "a|abbr|address|area|article|aside|audio|b|base|bdi|bdo|big|blockquote|body|br|"
    "button|canvas|caption|center|cite|code|col|colgroup|data|dd|del|details|dfn|dialog|"
    "div|dl|dt|em|embed|fieldset|figcaption|figure|font|footer|form|h[1-6]|head|header|"
    "hr|html|i|iframe|img|input|ins|kbd|label|legend|li|link|main|map|mark|meta|nav|"
    "noscript|object|ol|optgroup|option|p|param|picture|pre|q|s|samp|section|select|"
    "small|source|span|strike|strong|sub|summary|sup|svg|table|tbody|td|template|"
    "textarea|tfoot|th|thead|time|title|tr|tt|u|ul|var|video|wbr|[a-z]+:[a-z][a-z0-9]*")
# Elements that sit inside a line of text. Removing one between two words
# leaves a space; next to punctuation it leaves nothing ("<b>Free</b>!").
_INLINE = {"a", "abbr", "b", "bdi", "bdo", "big", "cite", "code", "data", "del", "dfn",
           "em", "font", "i", "ins", "kbd", "mark", "q", "s", "samp", "small", "span",
           "strike", "strong", "sub", "sup", "time", "tt", "u", "var"}
_TAG_RUN = re.compile(rf"(?:</?(?:{_ELEMENTS})(?=[\s/>])[^<>]*>)+", re.I)
_TAG_NAME = re.compile(r"</?([a-z0-9:]+)", re.I)
# Each of these runs once over the text, also when the end marker is missing.
_COMMENT = re.compile(r"<!--.*?(?:-->|\Z)", re.S)
_SCRIPT = re.compile(r"<(script|style)\b[^<>]*>.*?(?:</\1\s*>|\Z)", re.S | re.I)
_DECLARATION = re.compile(r"<[!?][^<>]*>")
# A web address or email in angle brackets, as Outlook and Teams write them
# in plain text: kept, with a space before it (spaces are collapsed later).
# Written so that no part can match the same characters two ways: the time
# grows with the length of the text, never with its square.
_BRACKETED = re.compile(r"(<(?:(?:https?|ftp|mailto|tel|sips?):[^<>\s]+|[^<>\s@]+@[^<>\s@][^<>\s@.]*\.[^<>\s@]+)>)",
                        re.I)
_NUL_ENTITY = re.compile(r"&#(?:0+|x0+);", re.I)


def _tags_to_spaces(match):
    names = {name.lower() for name in _TAG_NAME.findall(match.group(0))}
    if names - _INLINE:
        return " "  # a paragraph, a line break, a list item...
    text, start, end = match.string, match.start(), match.end()
    between_words = start > 0 and end < len(text) and text[start - 1].isalnum() and text[end].isalnum()
    return " " if between_words else ""


def _strip_tags(text):
    text = _SCRIPT.sub(" ", _COMMENT.sub(" ", text))
    text = _DECLARATION.sub(" ", text)
    text = _BRACKETED.sub(r" \1", text)
    return _TAG_RUN.sub(_tags_to_spaces, text)


# WordPress shortcodes. An image caption or gallery goes with its contents;
# any other shortcode leaves its contents. Bracketed words that are not
# shortcodes ("[Virtual]", "[Canceled]") stay. The same rules as the server's
# descriptionText (server/calendar/sources.js); re.A makes letters, word
# characters and case-blind matching ASCII-only, as JavaScript's are there,
# so a name such as "[café]" is plain text in both.
# Every pattern stops at the next "[" or "]" and none can match the same
# text two ways, so the work grows with the length of the text, never faster.
_BLOCK_NAMES = "caption|wp_caption|gallery|embed|video|audio|playlist"
_SHORTCODE_OPEN = re.compile(r"\[(" + _BLOCK_NAMES + r")\b[^\][]*\]", re.I | re.A)
_SHORTCODE_CLOSE = re.compile(r"\[/(" + _BLOCK_NAMES + r")\]", re.I | re.A)
# JavaScript's \s, which also counts no-break and other Unicode spaces.
_JS_SPACE = "[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]"
_SHORTCODE_WITH_ATTRIBUTES = re.compile(r"\[/?[a-z][\w-]*" + _JS_SPACE + r"[^\][=]*=[^\][]*\]", re.I | re.A)
_SHORTCODE_BUILDER = re.compile(
    r"\[/?(?:vc_|et_pb_|fusion_|av_|su_|mk_|cs_|ux_|tatsu_|themify_|elementor-|tribe_|mec_|fl_builder|"
    r"wpforms|gravityform|contact-form-7|ninja_form)[^\][]*\]", re.I | re.A)
_SHORTCODE_PLAIN = re.compile(r"\[/?([a-z][\w-]*)\]", re.I | re.A)
_SHORTCODE_CLOSER = re.compile(r"\[/([a-z][\w-]*)\]", re.I | re.A)


def _drop_shortcode_blocks(text):
    """"[caption ...]" up to the first "[/caption]" after it goes, contents
    and all; an opening one with no closing one stays for the rules below.
    One pass over the openings, with a pointer into each name's closings."""
    closings = {}
    for m in _SHORTCODE_CLOSE.finditer(text):
        closings.setdefault(m.group(1).lower(), []).append((m.start(), m.end()))
    if not closings:
        return text
    following, out, start = {}, [], 0
    for m in _SHORTCODE_OPEN.finditer(text):
        if m.start() < start:  # inside a block already dropped
            continue
        name = m.group(1).lower()
        found = closings.get(name)
        if not found:
            continue
        j = following.get(name, 0)
        while j < len(found) and found[j][0] < m.end():
            j += 1
        following[name] = j
        if j == len(found):
            continue
        out += [text[start:m.start()], " "]
        start = found[j][1]
    out.append(text[start:])
    return "".join(out)


def _strip_shortcodes(text):
    text = _drop_shortcode_blocks(text)
    closed = {name.lower() for name in _SHORTCODE_CLOSER.findall(text)}
    if closed:  # a [name] ... [/name] pair
        text = _SHORTCODE_PLAIN.sub(lambda m: " " if m.group(1).lower() in closed else m.group(0), text)
    text = _SHORTCODE_BUILDER.sub(" ", _SHORTCODE_WITH_ATTRIBUTES.sub(" ", text))
    return re.sub(r"\[(?:…|\.\.\.)\]", "…", text)  # an excerpt's "read more" mark


def _utf16(text):
    return len(text.encode("utf-16-le")) // 2


def description_text(value, limit=DESCRIPTION_LIMIT):
    """A description as plain text of at most ``limit`` UTF-16 code units
    (the length JavaScript counts, so the server never cuts it again).

    HTML tags are removed, entities decoded, WordPress shortcodes
    ("[caption ...]...[/caption]", "[vc_row]") dropped, whitespace collapsed
    to single spaces, and control characters, NUL and text-direction
    controls dropped. Web addresses and emails in angle brackets stay. A longer text is cut at
    the last space before the limit (unless the second half holds none) and
    ends with "…". Anything but text (a number, a list) gives "".
    """
    if not isinstance(value, str):
        return ""
    # Only the start can be kept, so hostile or huge input costs little.
    text = value[:limit * 20]
    if len(value) > len(text):
        text = re.sub(r"<[^<>]*\Z", "", text)  # a tag cut in half
    # Tags go before entities are decoded, so "5 &lt; 10" stays text; then
    # once more, for feeds that send HTML as escaped text (&lt;p&gt;).
    text = _NUL_ENTITY.sub("", text)
    text = _strip_shortcodes(_strip_tags(unescape(_strip_tags(text))))
    text = re.sub(r"\s+", " ", text)
    text = _BIDI.sub("", re.sub(r"[\x00-\x1f\x7f-\x9f]", "", text)).strip()
    if _utf16(text) <= limit:
        return text
    room, units = 0, 0
    for room, char in enumerate(text):  # the longest start that leaves room for "…"
        units += 2 if ord(char) > 0xFFFF else 1
        if units > limit - 1:
            break
    cut = text[:room]
    space = cut.rfind(" ")
    if space > room // 2:
        cut = cut[:space]
    return cut.rstrip(" ,;:-") + "…"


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
    rather than a guess. ``description`` may be HTML; it is kept as plain
    text, up to ``DESCRIPTION_LIMIT`` characters. ``extra`` takes the
    optional fields from docs/event-schema.md (cost, registration, age_min,
    ...). The source's ``defaults`` fill what the event leaves empty.
    """
    def s(value):
        return str(value).strip() if value else ""

    title, time, end_time = s(title), s(time), s(end_time)
    if src.get("title_times"):
        title, time, end_time = title_time(title, time, end_time)
    time, end_time = split_times(time, end_time)
    place = clean(s(location))
    event = {
        "id": event_id(source_key, title, date),
        "source": src["name"],
        "source_key": source_key,
        "tier": src.get("tier", 1),
        "title": title,
        "date": s(date),
        "time": time,
        "end_time": end_time,
        "location": place or src.get("location_default", ""),
        "description": description_text(description),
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
    # "audience" and "ages" say the same thing: the event's own wins.
    states_ages = bool(event["audience"] or event.get("ages"))
    # A place from the source's location_default is a default too: the
    # event's own page may give its real address.
    filled = ["location"] if not place and event["location"] else []
    for key, value in source_defaults(src)[0].items():
        if key == "tags":
            # Added to the event's own. Listed only when the event had none,
            # so the server may still add topics read from its description.
            had = bool(event["tags"])
            add_tags(event["tags"], value)
            if not had and event["tags"]:
                filled.append(key)
        elif key in ("audience", "ages") and states_ages:
            continue
        elif event.get(key) in (None, "", []) or (key in UNKNOWN_IS_EMPTY and event[key] == "unknown"):
            event[key] = value
            filled.append(key)
    if filled:
        # The server may still let a fact the description plainly states
        # replace these: the organizer's own words win over a default.
        event["from_defaults"] = filled
    return event


# Optional fields an adapter may add. The server validates them again.
OPTIONAL_FIELDS = {
    "end_date", "all_day", "status", "cost", "ages", "age_min", "age_max",
    "registration", "registration_url", "registration_opens",
    "registration_deadline", "setting", "organizer", "accessibility",
    "parking", "rain_plan", "welcoming", "agenda", "attendance",
    "comment_instructions", "watch_url", "reporting_url",
    # A civic meeting's board and documents, and its id in the source's
    # own feed (adapters/civic_meetings.py; only that adapter sets
    # meeting_body, feed_id, page_pending and listed_with_agenda).
    "meeting_body", "agenda_url", "packet_url", "minutes_url", "listed_with_agenda",
    "feed_id", "page_pending",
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
REGISTRATION = ("unknown", "drop-in", "required", "opens-soon", "waitlist",
                "closed")
SETTING = ("unknown", "indoors", "outdoors", "online", "mixed", "hybrid")
MAX_TAGS, TAG_LENGTH = 12, 80
MAX_AGES, AGE_LENGTH = 8, 70

# What a source may state once for all its events, under "defaults" in
# sources.json. Text fields with the most characters kept; ``tags`` and
# ``ages`` are lists of words; ``setting`` and ``registration`` take the
# words above.
DEFAULT_TEXT = {"audience": 160, "cost": 250, "organizer": 180,
                "accessibility": 1500, "parking": 1500}
DEFAULT_LISTS = {"tags": (MAX_TAGS, TAG_LENGTH, '["seniors"]'),
                 "ages": (MAX_AGES, AGE_LENGTH, '["Adults 60+"]')}
DEFAULT_CHOICES = {"setting": SETTING, "registration": REGISTRATION}
DEFAULT_KEYS = (*DEFAULT_TEXT, *DEFAULT_LISTS, *DEFAULT_CHOICES)
# "unknown" says the event does not know, so a default may fill it.
UNKNOWN_IS_EMPTY = tuple(DEFAULT_CHOICES)
# Source settings that people may look for under "defaults".
_SET_ELSEWHERE = {"location": "location_default", "category": "category",
                  "locality": "locality"}


def source_defaults(src):
    """Read a source's ``defaults``: values each of its events gets when it
    states none of its own (a senior center's programs are for older adults,
    a library's are free).

    Returns ``(defaults, problems)``. Values are cleaned the way ``from_record``
    cleans them; a value with a problem is left out of ``defaults`` and
    described in ``problems``. Keys starting with "_" are comments.
    """
    given = src.get("defaults")
    if given in (None, {}):
        return {}, []
    if not isinstance(given, dict):
        return {}, ['"defaults" must be an object, for example {"cost": "Free"}.']
    values, problems = {}, []
    for name, value in given.items():
        if name.startswith("_"):
            continue
        if isinstance(value, str):
            value = clean(value)
        if value in (None, "", []) and name in DEFAULT_KEYS:
            continue  # left empty: no default
        if name in DEFAULT_TEXT:
            if isinstance(value, str):
                values[name] = value[:DEFAULT_TEXT[name]]
            else:
                problems.append(f'defaults "{name}" must be text.')
        elif name in DEFAULT_CHOICES:
            allowed = DEFAULT_CHOICES[name]
            if isinstance(value, str) and value in allowed:
                values[name] = value
            else:
                problems.append(f'defaults "{name}" must be one of {", ".join(allowed)}; '
                                f"{json.dumps(value)} is not.")
        elif name in DEFAULT_LISTS:
            most, length, example = DEFAULT_LISTS[name]
            words = [value] if isinstance(value, str) else value
            if isinstance(words, list) and all(isinstance(w, str) for w in words):
                words = [clean(w)[:length] for w in words if clean(w)][:most]
                if words:
                    values[name] = words
            else:
                problems.append(f'defaults "{name}" must be a list of words, for example {example}.')
        elif name in _SET_ELSEWHERE:
            problems.append(f'"{name}" does not go under defaults: set "{_SET_ELSEWHERE[name]}" '
                            "beside the source's other settings.")
        else:
            problems.append(f'defaults has an unknown setting "{name}". '
                            f'Known: {", ".join(DEFAULT_KEYS)}.')
    return values, problems


def add_tags(tags, more):
    """Add tags to a list in place: no repeats (ignoring case), at most
    ``MAX_TAGS`` in all. Tags already there are never removed."""
    have = {str(tag).lower() for tag in tags}
    for tag in more:
        if len(tags) >= MAX_TAGS:
            break
        if tag.lower() not in have:
            tags.append(tag)
            have.add(tag.lower())
    return tags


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
                  "agenda_url", "packet_url", "minutes_url",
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
        extra["ages"] = [clean(a)[:AGE_LENGTH] for a in ages if a][:MAX_AGES]

    tags = record.get("tags") or record.get("categories") or []
    if isinstance(tags, str):
        tags = [t.strip() for t in tags.split(",")]
    tags = [clean(t)[:TAG_LENGTH] for t in tags if isinstance(t, str) and t.strip()][:MAX_TAGS]

    raw_url = str(pick("url") or src.get("url", "")).strip()
    if raw_url.startswith("/") and (src.get("url") or src.get("feed")):
        raw_url = urljoin(src.get("url") or src.get("feed"), raw_url)
    event = make_event(
        source_key, src, title, date=date, time=time, end_time=end_time,
        location=_place(pick("location")), description=pick("description") or "",
        url=raw_url, audience=clean(pick("audience") or ""),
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
