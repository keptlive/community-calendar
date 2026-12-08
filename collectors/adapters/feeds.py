"""Standard feeds: iCalendar (.ics) and RSS/Atom."""
import re
from datetime import datetime, time as clock_time, timedelta, timezone
from zoneinfo import ZoneInfo

from eventmodel import CONTINUES_MARK, SERIES_MARK, clean, description_text, parse_moment
from registry import Unexpected, adapter

# A date outside these years is a typing mistake in the feed: it can never be
# listed, and it is skipped instead of breaking date arithmetic.
_YEARS = range(1900, 2200)
# An end further than this after the start is a mistake in the feed (a wrong
# year, a length of years): the event is listed without an end.
_LONGEST = {False: timedelta(days=31), True: timedelta(days=366)}  # timed, dated
# A block that belongs to a repeating series.
_SERIES_PART = re.compile(r"^(?:RRULE|RDATE|RECURRENCE-ID)[;:]", re.M)
# What one bad VEVENT can raise. It is skipped and noted; the rest is kept.
_BAD_EVENT = (ValueError, OverflowError, TypeError)


def _unfold(text):
    """Join RFC 5545 continuation lines and normalize line ends."""
    return re.sub(r"\n[ \t]", "", text.replace("\r", ""))


def _vevents(text):
    """Each VEVENT's lines, without the alarms inside it: an alarm's DURATION
    or DESCRIPTION is not the event's."""
    return [re.sub(r"^BEGIN:VALARM[ \t]*$.*?^END:VALARM[ \t]*$\n?", "", block, flags=re.S | re.M)
            for block in re.findall(r"BEGIN:VEVENT(.*?)END:VEVENT", _unfold(text), re.S)]


def _unescape(value):
    return value.replace("\\,", ",").replace("\\;", ";").replace("\\n", " ").replace("\\N", " ").strip()


def _field(block, name):
    match = re.search(rf"^{name}(?:;[^:\n]*)?:(.*)$", block, re.M)
    return match.group(1).strip() if match else ""


def _description(block):
    """DESCRIPTION, or when that is empty the HTML one some calendars send
    alone (``X-ALT-DESC;FMTTYPE=text/html``)."""
    return _unescape(_field(block, "DESCRIPTION")) or _unescape(_field(block, "X-ALT-DESC"))


def _when(block, name, tz):
    """Read DTSTART or DTEND. Returns ``(aware datetime, date_only)`` or None.

    ``20261205`` is a date. ``...T190000Z`` is UTC and is converted to the
    site's zone. ``TZID=Zone:...T190000`` is read in that zone, and a bare
    local value in the site's zone. A year outside 1900-2199 gives None.
    """
    match = re.search(rf"^{name}((?:;[^:\n]*)?):([\dTZ]+)\s*$", block, re.M)
    if not match:
        return None
    params, raw = match.groups()
    if re.fullmatch(r"\d{8}", raw):
        moment = datetime.strptime(raw, "%Y%m%d")
        return (moment.replace(tzinfo=tz), True) if moment.year in _YEARS else None
    moment = datetime.strptime(raw[:15], "%Y%m%dT%H%M%S")
    if moment.year not in _YEARS:
        return None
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


_DURATION = re.compile(
    r"\+?P(?:(\d{1,9})W)?(?:(\d{1,9})D)?(?:T(?=\d)(?:(\d{1,9})H)?(?:(\d{1,9})M)?(?:(\d{1,9})S)?)?")


def _duration(text):
    """Read a DURATION such as ``PT1H30M``, ``P1D`` or ``P1W``.

    Returns ``(days, exact)``: the days and weeks, and the hours, minutes and
    seconds, as two timedeltas. None when the text is not a duration, or is
    negative or zero.
    """
    match = _DURATION.fullmatch(text.strip().upper())
    if not match or not any(match.groups()):
        return None
    weeks, days, hours, minutes, seconds = (int(part or 0) for part in match.groups())
    try:
        length = (timedelta(weeks=weeks, days=days),
                  timedelta(hours=hours, minutes=minutes, seconds=seconds))
    except OverflowError:
        return None
    return length if any(length) else None


def _end(block, start, tz):
    """When an event ends, in the shape ``_when`` returns, or None.

    DTEND when the feed gives it, otherwise DTSTART plus DURATION. Days and
    weeks keep the clock time (a day is 23 or 25 hours when the clocks
    change); hours, minutes and seconds are exact. A DURATION that cannot be
    read is ignored: the event simply has no end.
    """
    end = _when(block, "DTEND", tz)
    if end or not start:
        return end
    length = _duration(_field(block, "DURATION"))
    if not length:
        return None
    (begin, date_only), (days, exact) = start, length
    try:
        if date_only:  # a dated event lasts whole days
            return (begin + days, True) if days else None
        moment = begin + days
        if exact:
            moment = (moment.astimezone(timezone.utc) + exact).astimezone(moment.tzinfo)
        return moment, False
    except OverflowError:
        return None


def _start_end(ctx, block, summary):
    """DTSTART and the end (see ``_end``) of one VEVENT, as ``_when`` gives
    them. An end more than 31 days after a timed start, or 366 days after a
    dated one, is left out and noted."""
    start = _when(block, "DTSTART", ctx.tz)
    if not start:
        return None, None
    end = _end(block, start, ctx.tz)
    if end and end[0] - start[0] > _LONGEST[start[1]]:
        ctx.log(f"'{summary[:40]}': end ignored, more than {_LONGEST[start[1]].days} days after the start")
        end = None
    return start, end


def _span(begin, date_only, end, tz):
    """``(end_time, end_date)`` for an event that starts at ``begin`` (in the
    site's zone) and ends at ``end`` (as ``_when`` gives it).

    A dated event's end is the day after its last day: an event of several
    days gets ``end_date``, its last day. A timed event that ends on a later
    day gets the end time and ``end_date``: one span from its start to that
    time on that date.
    """
    if not end:
        return "", ""
    moment, end_dated = end
    if end_dated:
        if date_only and moment - begin > timedelta(days=1):
            return "", (moment - timedelta(days=1)).strftime("%Y-%m-%d")
        return "", ""
    last = moment.astimezone(tz)
    later = not date_only and last.date() > begin.date()
    return _clock(last), last.strftime("%Y-%m-%d") if later else ""


def _link(value):
    """The feed's own link for an event: a web address, or a path on the
    organizer's site ("/events/42"), which the server completes with
    ``relative_url_base``. Anything else (mailto:, javascript:) gives ""."""
    value = value.strip()
    return value if re.fullmatch(r"https?://\S+|/(?!/)\S*", value, re.I) else ""


def _clock(moment):
    return moment.strftime("%I:%M %p").lstrip("0")


def parse_ics_text(ctx, text):
    """Parse VEVENT blocks from iCalendar text into event dicts."""
    src = ctx.src
    events = []
    for block in _vevents(text):
        summary = _unescape(_field(block, "SUMMARY"))
        if not summary:
            continue
        try:
            start, end = _start_end(ctx, block, summary)
            if not start:
                continue
            begin, date_only = start
            begin = begin if date_only else begin.astimezone(ctx.tz)
            end_time, end_date = _span(begin, date_only, end, ctx.tz)
            time = "" if date_only else _clock(begin)
            if date_only and src.get("date_only_is_all_day"):
                time = "All Day"
            extra = {"end_date": end_date} if end_date else {}
            if re.search(r"^STATUS:CANCELLED", block, re.M):
                extra["status"] = "canceled"
            event = ctx.event(
                summary, date=begin.strftime("%Y-%m-%d"), time=time, end_time=end_time,
                location=_field(block, "LOCATION"),
                description=_description(block),
                url=_link(_field(block, "URL")) or src.get("url", ""), **extra)
        except _BAD_EVENT as error:
            ctx.log(f"skipped event '{summary[:40]}': {error}")
            continue
        if _SERIES_PART.search(block):
            # Not expanded here, but still part of a series: the parts share
            # a page, so the collector must not move one's id to another.
            event[SERIES_MARK] = True
        events.append(event)
    return events


@adapter("ics", requires=("feed",))
def ics(ctx):
    """An iCalendar feed, one event per VEVENT.

    Settings: ``feed`` (the .ics URL). Recurrence rules and extra dates
    (RRULE, RDATE) are not expanded; use ``ics_recurring`` for feeds that
    rely on them. An event without DTEND ends after its DURATION, if any.
    """
    src = ctx.src
    reply = ctx.get(src["feed"], timeout=15)
    reply.raise_for_status()
    events = parse_ics_text(ctx, reply.text)
    ctx.log(f"ICS: {len(events)} events")
    if not events:
        _empty_calendar(ctx, reply.text, blocks_seen=bool(_vevents(reply.text)))
    return events


def _empty_calendar(ctx, text, blocks_seen=False):
    """An iCalendar answer with nothing to list: a whole calendar without
    events is a good read ("nothing listed"); anything else is not what the
    reader expects."""
    body = _unfold(text or "")
    if not re.search(r"^BEGIN:VCALENDAR[ \t]*$", body, re.M):
        raise Unexpected("The feed is not an iCalendar file (an error page or another kind of page?).")
    if not re.search(r"^END:VCALENDAR[ \t]*$", body, re.M):
        raise Unexpected("The iCalendar file is cut off (no END:VCALENDAR).")
    if blocks_seen:
        raise Unexpected("The feed has events, but none could be read.")
    ctx.nothing_listed()


def _moments(block, name, zone):
    """Every value of a date-list property: RDATE, EXDATE or RECURRENCE-ID.

    Returns ``(aware datetime, date_only)`` pairs. A value is a date
    (``VALUE=DATE``), a UTC time (``...Z``), a time in its ``TZID`` zone, or
    a bare time, read in ``zone``. Lines may repeat and hold several values
    separated by commas. A PERIOD (``start/end`` or ``start/duration``)
    gives its start. A value that cannot be read, or whose year is outside
    1900-2199, is skipped.
    """
    found = []
    for match in re.finditer(rf"^{name}((?:;[^:\n]*)?):(.*)$", block, re.M):
        params, values = match.groups()
        named = re.search(r"TZID=([^;:]+)", params)
        try:
            local = ZoneInfo(named.group(1).strip('"')) if named else zone
        except Exception:
            local = zone
        for raw in values.split(","):
            raw = raw.split("/")[0].strip().upper()
            try:
                if re.fullmatch(r"\d{8}", raw):
                    moment, date_only = datetime.strptime(raw, "%Y%m%d").replace(tzinfo=zone), True
                else:
                    moment, date_only = datetime.strptime(raw[:15], "%Y%m%dT%H%M%S"), False
                    moment = moment.replace(tzinfo=timezone.utc if raw.endswith("Z") else local)
            except ValueError:
                continue
            if moment.year in _YEARS:
                found.append((moment, date_only))
    return found


def _moment_keys(block, name, zone):
    """Every value of EXDATE or RECURRENCE-ID as keys that can be compared
    with an occurrence: ``YYYYMMDD`` for a date, the UTC minute for a time."""
    return {moment.strftime("%Y%m%d") if date_only else _key(moment)
            for moment, date_only in _moments(block, name, zone)}


def _key(moment):
    return moment.astimezone(timezone.utc).strftime("%Y%m%dT%H%M")


def _with_extra_dates(occurrences, extra, begin, all_day, low):
    """A series's dates plus the ones listed with RDATE: in order, each once,
    at most 20.

    An extra date is kept however far ahead it is, like a one-off event (the
    collector's one-year window still applies), from two days ago on. On an
    all-day event every extra date is a whole day; on a timed event a
    date-only RDATE takes the event's start time.
    """
    occurrences = list(occurrences)
    seen = {_key(moment) for moment in occurrences}
    for moment, date_only in extra:
        if all_day:
            moment = datetime.combine(moment.astimezone(begin.tzinfo).date(), clock_time(), begin.tzinfo)
        elif date_only:
            moment = datetime.combine(moment.date(), begin.timetz())
        else:
            moment = moment.astimezone(begin.tzinfo)
        if moment >= low and _key(moment) not in seen:
            seen.add(_key(moment))
            occurrences.append(moment)
    return sorted(occurrences)[:20]


def _listing(moment, date_only, all_day, tz):
    """``(date, time)`` of an occurrence as this adapter lists it, or None."""
    if all_day:
        return (moment if date_only else moment.astimezone(tz)).strftime("%Y-%m-%d"), ""
    if date_only:
        return None  # a timed series moved by a date alone: the time is unknown
    local = moment.astimezone(tz)
    return local.strftime("%Y-%m-%d"), _clock(local)


@adapter("ics_recurring", requires=("feed",))
def ics_recurring(ctx):
    """An iCalendar feed with repeating events expanded.

    Made for public Google Calendars (the ``/ical/<id>/public/basic.ics``
    export) but works with any feed. Honors RRULE, UNTIL, extra dates
    (RDATE), DTEND or DURATION, and single occurrences that were moved
    (RECURRENCE-ID). An occurrence the organizer removed (EXDATE) or marked
    STATUS:CANCELLED is listed as canceled, so a listing already on the
    calendar is updated instead of going stale.

    Settings: ``feed``; ``recur_horizon`` days of repeats to write out
    (default 60; one-off events and RDATE dates are kept however far ahead
    they are); ``url``, the link for events whose feed entry has no URL of
    its own; ``removed_as_canceled`` false to leave removed and canceled
    occurrences out instead of listing them as canceled.
    """
    from dateutil.rrule import rrulestr

    src = ctx.src
    reply = ctx.get(src["feed"], timeout=20)
    reply.raise_for_status()
    blocks = _vevents(reply.text)

    # Moved or edited occurrences replace the one the series would generate.
    # They use the series's link when they have none of their own, and keep
    # the id of the listing they replace.
    overridden, series = set(), {}
    for block in blocks:
        uid = _field(block, "UID")
        if not uid:
            continue
        try:
            moved = _moment_keys(block, "RECURRENCE-ID", ctx.tz)
            if moved:
                overridden.update((uid, key) for key in moved)
            elif uid not in series:
                start = _when(block, "DTSTART", ctx.tz)
                series[uid] = (_unescape(_field(block, "SUMMARY")), _link(_field(block, "URL")),
                               bool(start and start[1]))
        except _BAD_EVENT:
            continue  # the block is skipped, with a note, below

    horizon = int(src.get("recur_horizon", 60))
    low = ctx.now() - timedelta(days=2)
    high = ctx.now() + timedelta(days=horizon)
    events = []
    for block in blocks:
        summary = _unescape(_field(block, "SUMMARY"))
        if not summary:
            continue
        found = []
        try:
            start, end = _start_end(ctx, block, summary)
            if not start:
                continue
            begin, all_day = start
            if end and all_day and not end[1]:
                end = None  # an all-day event with a clock for its end
            length = end[0] - begin if end else None
            uid = _field(block, "UID")
            canceled = bool(re.search(r"^STATUS:CANCELLED", block, re.M))
            rule = re.search(r"^RRULE:(.*)$", block, re.M)
            extra_dates = _moments(block, "RDATE", begin.tzinfo)
            moved_from = _moments(block, "RECURRENCE-ID", ctx.tz)
            removed = set()
            if rule or extra_dates:  # a series: EXDATE removes dates from both
                removed = _moment_keys(block, "EXDATE", begin.tzinfo)
            if rule:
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
                occurrences = occurrences[:20]
            else:
                # A single event is kept however far ahead; the collector's own
                # one-year window applies to it like to any other event.
                occurrences = [begin] if begin >= low else []
            if rule or extra_dates:
                occurrences = [o for o in _with_extra_dates(occurrences, extra_dates, begin, all_day, low)
                               if (uid, _key(o)) not in overridden
                               and (uid, o.strftime("%Y%m%d")) not in overridden]
            title, series_link, series_all_day = series.get(uid, (summary, "", all_day))
            link = _link(_field(block, "URL")) or (series_link if moved_from else "") or src.get("url", "")
            # A moved occurrence continues the listing it replaces (its date
            # and time before the move), so it keeps that listing's id.
            before = _listing(*moved_from[0], series_all_day, ctx.tz) if moved_from else None
            # Cleaned once here, not once per occurrence.
            location = clean(_field(block, "LOCATION"))
            description = description_text(_description(block))
            for moment in occurrences:
                gone = canceled or _key(moment) in removed or moment.strftime("%Y%m%d") in removed
                if gone and src.get("removed_as_canceled") is False:
                    continue  # the older behavior: simply not listed
                moment = moment if all_day else moment.astimezone(ctx.tz)
                end_time, end_date = _span(moment, all_day, (moment + length, end[1]) if end else None, ctx.tz)
                extra = {"end_date": end_date} if end_date else {}
                if gone:
                    extra["status"] = "canceled"
                event = ctx.event(
                    summary, date=moment.strftime("%Y-%m-%d"),
                    time="" if all_day else _clock(moment), end_time=end_time,
                    location=location, description=description, url=link, **extra)
                if _SERIES_PART.search(block):
                    # Repeats and moved occurrences share the series's page:
                    # the collector must not move one's id to another by it.
                    event[SERIES_MARK] = True
                if before:
                    event[CONTINUES_MARK] = [title, *before]
                found.append(event)
        except _BAD_EVENT as error:
            ctx.log(f"skipped event '{summary[:40]}': {error}")
            continue
        events.extend(found)
    ctx.log(f"{len(events)} events (repeats written out {horizon} days ahead)")
    if not events:
        # A whole calendar whose events are all past or outside the horizon
        # lists nothing right now.
        _empty_calendar(ctx, reply.text)
    return events


def _cdata(value):
    """An XML element's content with CDATA sections unwrapped."""
    return re.sub(r"<!\[CDATA\[(.*?)\]\]>", r"\1", value or "", flags=re.S)


def _xml_text(value):
    """Text of an XML element: CDATA unwrapped, tags and entities removed."""
    return clean(_cdata(value))


@adapter("rss", requires=("feed",))
def rss(ctx):
    """An RSS or Atom feed. Each item becomes an event on its publication date.

    Only useful for feeds that publish one item per event on the event's own
    date. The description is the item's full text (``content:encoded``, or
    Atom ``content``) when the feed carries one longer than its summary.
    Settings: ``feed``.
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
        full = re.search(r"<content:encoded\b[^>]*>(.*?)</content:encoded>", item, re.S) or \
            re.search(r"<content\b[^>]*>(.*?)</content>", item, re.S)
        short = description_text(_cdata(summary.group(1))) if summary else ""
        long = description_text(_cdata(full.group(1))) if full else ""
        events.append(ctx.event(
            title, date=date,
            description=long if len(long) > len(short) else short,
            url=_xml_text(link.group(1)) if link else ""))
    ctx.log(f"RSS: {len(events)} items")
    if not events:
        whole = re.search(r"<rss\b.*</rss\s*>|<feed\b.*</feed\s*>|<rdf:RDF\b.*</rdf:RDF\s*>", reply.text, re.S)
        if not whole:
            raise Unexpected("The feed is not a whole RSS or Atom document (an error page, or cut off?).")
        if not items:
            ctx.nothing_listed()
    return events
