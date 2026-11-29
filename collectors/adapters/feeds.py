"""Standard feeds: iCalendar (.ics) and RSS/Atom."""
import re
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from eventmodel import clean, parse_moment
from registry import adapter


def _unfold(text):
    """Join RFC 5545 continuation lines and normalize line ends."""
    return re.sub(r"\n[ \t]", "", text.replace("\r", ""))


def _unescape(value):
    return value.replace("\\,", ",").replace("\\;", ";").replace("\\n", " ").replace("\\N", " ").strip()


def _field(block, name):
    match = re.search(rf"^{name}(?:;[^:\n]*)?:(.*)$", block, re.M)
    return match.group(1).strip() if match else ""


def _when(block, name, tz):
    """Read DTSTART or DTEND. Returns ``(aware datetime, date_only)`` or None.

    ``20261205`` is a date. ``...T190000Z`` is UTC and is converted to the
    site's zone. ``TZID=Zone:...T190000`` is read in that zone, and a bare
    local value in the site's zone.
    """
    match = re.search(rf"^{name}((?:;[^:\n]*)?):([\dTZ]+)\s*$", block, re.M)
    if not match:
        return None
    params, raw = match.groups()
    if re.fullmatch(r"\d{8}", raw):
        return datetime.strptime(raw, "%Y%m%d").replace(tzinfo=tz), True
    moment = datetime.strptime(raw[:15], "%Y%m%dT%H%M%S")
    if raw.endswith("Z"):
        return moment.replace(tzinfo=timezone.utc).astimezone(tz), False
    zone = tz
    named = re.search(r"TZID=([^;:]+)", params)
    if named:
        try:
            zone = ZoneInfo(named.group(1).strip('"'))
        except Exception:
            zone = tz
    return moment.replace(tzinfo=zone), False


def _clock(moment):
    return moment.strftime("%I:%M %p").lstrip("0")


@adapter("ics", requires=("feed",))
def ics(ctx):
    """An iCalendar feed, one event per VEVENT.

    Settings: ``feed`` (the .ics URL). Recurrence rules are not expanded;
    use ``ics_recurring`` for feeds that rely on RRULE.
    """
    src = ctx.src
    reply = ctx.get(src["feed"], timeout=15)
    reply.raise_for_status()
    events = []
    for block in re.findall(r"BEGIN:VEVENT(.*?)END:VEVENT", _unfold(reply.text), re.S):
        summary = _unescape(_field(block, "SUMMARY"))
        if not summary:
            continue
        try:
            start = _when(block, "DTSTART", ctx.tz)
            end = _when(block, "DTEND", ctx.tz)
        except ValueError:
            continue
        if not start:
            continue
        begin, date_only = start
        begin = begin if date_only else begin.astimezone(ctx.tz)
        end_time = "" if not end or end[1] else _clock(end[0].astimezone(ctx.tz))
        time = "" if date_only else _clock(begin)
        if date_only and src.get("date_only_is_all_day"):
            time = "All Day"
        extra = {}
        if date_only and end and end[1] and end[0] - begin > timedelta(days=1):
            # DTEND of a dated event is the day after its last day.
            extra["end_date"] = (end[0] - timedelta(days=1)).strftime("%Y-%m-%d")
        if re.search(r"^STATUS:CANCELLED", block, re.M):
            extra["status"] = "canceled"
        events.append(ctx.event(
            summary, date=begin.strftime("%Y-%m-%d"), time=time, end_time=end_time,
            location=_field(block, "LOCATION"),
            description=_unescape(_field(block, "DESCRIPTION"))[:300],
            url=_field(block, "URL") or src.get("url", ""), **extra))
    ctx.log(f"ICS: {len(events)} events")
    return events


def _moment_keys(block, name, zone):
    """Every value of EXDATE or RECURRENCE-ID as keys that can be compared
    with an occurrence: ``YYYYMMDD`` for a date, the UTC minute for a time."""
    keys = set()
    for match in re.finditer(rf"^{name}((?:;[^:\n]*)?):(.*)$", block, re.M):
        params, values = match.groups()
        named = re.search(r"TZID=([^;:]+)", params)
        try:
            local = ZoneInfo(named.group(1).strip('"')) if named else zone
        except Exception:
            local = zone
        for raw in values.split(","):
            raw = raw.strip()
            if re.fullmatch(r"\d{8}", raw):
                keys.add(raw)
                continue
            try:
                moment = datetime.strptime(raw[:15], "%Y%m%dT%H%M%S")
            except ValueError:
                continue
            moment = moment.replace(tzinfo=timezone.utc if raw.endswith("Z") else local)
            keys.add(moment.astimezone(timezone.utc).strftime("%Y%m%dT%H%M"))
    return keys


def _key(moment):
    return moment.astimezone(timezone.utc).strftime("%Y%m%dT%H%M")


@adapter("ics_recurring", requires=("feed",))
def ics_recurring(ctx):
    """An iCalendar feed with repeating events expanded.

    Made for public Google Calendars (the ``/ical/<id>/public/basic.ics``
    export) but works with any feed. Honors RRULE, UNTIL and single
    occurrences that were moved (RECURRENCE-ID). An occurrence the organizer
    removed (EXDATE) or marked STATUS:CANCELLED is listed as canceled, so a
    listing already on the calendar is updated instead of going stale.

    Settings: ``feed``; ``recur_horizon`` days of repeats to write out
    (default 60; one-off events are kept however far ahead they are);
    ``url`` shown as the event link; ``removed_as_canceled`` false to leave
    removed and canceled occurrences out instead of listing them as canceled.
    """
    from dateutil.rrule import rrulestr

    src = ctx.src
    reply = ctx.get(src["feed"], timeout=20)
    reply.raise_for_status()
    blocks = re.findall(r"BEGIN:VEVENT(.*?)END:VEVENT", _unfold(reply.text), re.S)

    # Moved or edited occurrences replace the one the series would generate.
    overridden = set()
    for block in blocks:
        uid = _field(block, "UID")
        if uid:
            overridden.update((uid, key) for key in _moment_keys(block, "RECURRENCE-ID", ctx.tz))

    horizon = int(src.get("recur_horizon", 60))
    low = ctx.now() - timedelta(days=2)
    high = ctx.now() + timedelta(days=horizon)
    events = []
    for block in blocks:
        summary = _unescape(_field(block, "SUMMARY"))
        if not summary:
            continue
        try:
            start = _when(block, "DTSTART", ctx.tz)
            end = _when(block, "DTEND", ctx.tz)
        except ValueError:
            continue
        if not start:
            continue
        begin, all_day = start
        duration = end[0] - begin if end and not all_day else None
        uid = _field(block, "UID")
        canceled = bool(re.search(r"^STATUS:CANCELLED", block, re.M))
        rule = re.search(r"^RRULE:(.*)$", block, re.M)
        removed = set()
        if rule:
            removed = _moment_keys(block, "EXDATE", begin.tzinfo)
            try:
                occurrences = rrulestr(rule.group(1), dtstart=begin).between(low, high, inc=True)
            except Exception:
                # An all-day series has a date-only UNTIL, which dateutil will
                # not compare with an aware start. Expand it naive instead.
                try:
                    naive = rrulestr(rule.group(1), dtstart=begin.replace(tzinfo=None))
                    occurrences = [o.replace(tzinfo=begin.tzinfo) for o in naive.between(
                        low.replace(tzinfo=None), high.replace(tzinfo=None), inc=True)]
                except Exception as error:
                    ctx.log(f"skipped repeating event '{summary[:30]}': {error}")
                    continue
            occurrences = [o for o in occurrences[:20]
                           if (uid, _key(o)) not in overridden
                           and (uid, o.strftime("%Y%m%d")) not in overridden]
        else:
            # A single event is kept however far ahead; the collector's own
            # one-year window applies to it like to any other event.
            occurrences = [begin] if begin >= low else []

        for moment in occurrences:
            gone = canceled or _key(moment) in removed or moment.strftime("%Y%m%d") in removed
            if gone and src.get("removed_as_canceled") is False:
                continue  # the older behavior: simply not listed
            moment = moment if all_day else moment.astimezone(ctx.tz)
            end_time = ""
            if duration and duration < timedelta(hours=12):
                end_time = _clock(moment + duration)
            events.append(ctx.event(
                summary, date=moment.strftime("%Y-%m-%d"),
                time="" if all_day else _clock(moment), end_time=end_time,
                location=_field(block, "LOCATION"),
                description=_unescape(_field(block, "DESCRIPTION"))[:300],
                url=src.get("url", ""), **({"status": "canceled"} if gone else {})))
    ctx.log(f"{len(events)} events (repeats written out {horizon} days ahead)")
    return events


def _xml_text(value):
    """Text of an XML element: CDATA unwrapped, tags and entities removed."""
    return clean(re.sub(r"<!\[CDATA\[(.*?)\]\]>", r"\1", value or "", flags=re.S))


@adapter("rss", requires=("feed",))
def rss(ctx):
    """An RSS or Atom feed. Each item becomes an event on its publication date.

    Only useful for feeds that publish one item per event on the event's own
    date. Settings: ``feed``.
    """
    reply = ctx.get(ctx.src["feed"], timeout=15, allow_redirects=True)
    reply.raise_for_status()
    items = re.findall(r"<item\b[^>]*>(.*?)</item>", reply.text, re.S) or \
        re.findall(r"<entry\b[^>]*>(.*?)</entry>", reply.text, re.S)
    events = []
    for item in items:
        heading = re.search(r"<title\b[^>]*>(.*?)</title>", item, re.S)
        title = _xml_text(heading.group(1)) if heading else ""
        if not title:
            continue
        stamp = re.search(r"<pubDate>(.*?)</pubDate>", item, re.S) or \
            re.search(r"<published>(.*?)</published>", item, re.S) or \
            re.search(r"<updated>(.*?)</updated>", item, re.S)
        date, _ = parse_moment(_xml_text(stamp.group(1)), ctx.tz) if stamp else ("", "")
        link = re.search(r"<link\b[^>]*>([^<]+)</link>", item, re.S) or \
            re.search(r'<link\b[^>]*href="([^"]*)"', item)
        summary = re.search(r"<description\b[^>]*>(.*?)</description>", item, re.S) or \
            re.search(r"<summary\b[^>]*>(.*?)</summary>", item, re.S)
        events.append(ctx.event(
            title, date=date,
            description=_xml_text(summary.group(1))[:300] if summary else "",
            url=_xml_text(link.group(1)) if link else ""))
    ctx.log(f"RSS: {len(events)} items")
    return events
