"""Hosted calendar platforms used by libraries and local government.

The school ones are in their own files: ``finalsite`` in school_calendar.py,
``digitalsports`` in school_sports.py.
"""
import re
from urllib.parse import urlparse

from adapters.feeds import parse_ics_text
from eventmodel import clean
from registry import adapter

MONTHS = {"jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
          "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12}


def _origin(url):
    return "{0.scheme}://{0.netloc}".format(urlparse(url))


def _dict_values(raw):
    """LibraryCalendar returns taxonomy maps as ``{"id": "Label"}`` or ``[]``."""
    if isinstance(raw, dict):
        return [clean(v) for v in raw.values() if clean(v)]
    if isinstance(raw, list):
        return [clean(v) for v in raw if isinstance(v, str) and clean(v)]
    return []


def _iso_stamp(raw):
    """Turn ``'2026-12-07 19:00:00'`` into ``'2026-12-07T19:00'``; ignore epoch placeholders."""
    text = str(raw or "").strip()
    m = re.match(r"^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})", text)
    if not m or m.group(1) < "2000-01-01":
        return ""
    return f"{m.group(1)}T{m.group(2)}"


def _librarycalendar_json(ctx, origin):
    """Try LibraryCalendar's structured ``/events/feed/json`` endpoint first.

    One HTTP request instead of up to 20 paginated HTML scrapes, with full
    descriptions, rooms, age groups, program types, online links, and
    registration deadlines included. Returns ``None`` if unavailable so the
    caller can fall back to the HTML list view.
    """
    feed_url = ctx.src.get("feed") or (origin + "/events/feed/json")
    try:
        reply = ctx.get(feed_url, timeout=15, optional=True)
        if reply.status_code != 200:
            return None
        data = reply.json()
    except Exception:
        return None
    if not isinstance(data, list):
        return None
    if not data:
        ctx.nothing_listed()
        return []
    if not any(isinstance(item, dict) and item.get("title") and item.get("start_date") for item in data[:10]):
        return None

    events, seen = [], set()
    for item in data:
        if not isinstance(item, dict):
            continue
        if item.get("public") is False or item.get("published") is False:
            continue
        title = clean(item.get("title") or "")
        if not title:
            continue
        start_raw = str(item.get("start_date") or "").strip()
        end_raw = str(item.get("end_date") or "").strip()
        sm = re.match(r"^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?", start_raw)
        if not sm:
            continue
        date = sm.group(1)
        time = sm.group(2) or ""
        end_date = end_time = ""
        em = re.match(r"^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?", end_raw)
        if em:
            if em.group(1) > date:
                end_date = em.group(1)
            if em.group(2) and em.group(2) != time:
                end_time = em.group(2)
        if time == "00:00" and (not end_time or end_time == "23:59"):
            time, end_time = "All Day", ""

        link = str(item.get("url") or "").strip()
        if link.startswith("/"):
            link = origin + link

        # Location: prefer offsite address, else default/branch + room.
        offsite = clean(item.get("offsite_address") or "")
        branches = _dict_values(item.get("branch"))
        rooms = _dict_values(item.get("room"))
        base_loc = ctx.src.get("location_default") or (branches[0] if branches else "")
        if offsite:
            location = offsite
        elif rooms and base_loc and rooms[0].lower() not in base_loc.lower():
            location = f"{base_loc} ({rooms[0]})"
        else:
            location = base_loc

        ages = _dict_values(item.get("age_group"))
        tags = _dict_values(item.get("program_type"))
        desc = item.get("description") or ""
        if not desc and isinstance(item.get("program_description"), str):
            desc = item["program_description"]

        extra = {}
        if end_date:
            extra["end_date"] = end_date
        if ages:
            extra["ages"] = ages
        online_addr = str(item.get("online_address") or "").strip()
        if online_addr:
            extra["setting"] = "online"
        if item.get("registration_enabled"):
            extra["registration"] = "required"
            if link:
                extra["registration_url"] = link
            reg_open = _iso_stamp(item.get("registration_start"))
            reg_end = _iso_stamp(item.get("registration_end"))
            if reg_open:
                extra["registration_opens"] = reg_open
            if reg_end:
                extra["registration_deadline"] = reg_end

        identity = link or f"{title}:{date}:{time}:{location}"
        if identity in seen:
            continue
        seen.add(identity)
        events.append(ctx.event(
            title, date=date, time=time, end_time=end_time,
            location=location, description=desc, url=link,
            audience=ages[0] if ages else "", tags=tags or None, **extra))
    ctx.log(f"LibraryCalendar JSON: {len(events)} events")
    return events


@adapter("librarycalendar", requires=("url",))
def librarycalendar(ctx):
    """LibraryCalendar.com (public libraries).

    Prefers the structured ``/events/feed/json`` endpoint (one request with
    descriptions, age groups, rooms, and registration metadata); falls back
    to scraping ``?page=N`` HTML blocks if the JSON feed is unavailable.
    """
    src = ctx.src
    origin = _origin(src["url"])  # links are relative to this library's site
    from_json = _librarycalendar_json(ctx, origin)
    if from_json is not None:
        return from_json
    events, seen = [], set()
    for page in range(20):
        reply = ctx.get(src["url"] + (f"?page={page}" if page else ""), timeout=15)
        if reply.status_code != 200:
            break
        if not page and ctx.page_says_nothing_listed(reply.text):
            ctx.nothing_listed()
        blocks = re.findall(
            r'<div class="lc-event lc-event--upcoming"[^>]*>(.*?)</article>\s*</div>', reply.text, re.S)
        added = 0
        for block in blocks:
            heading = re.search(r'class="lc-event__link"[^>]*>\s*(.*?)\s*</a>', block, re.S)
            title = clean(heading.group(1)) if heading else ""
            if not title:
                continue
            path = re.search(r'href="(/event/[^"]*)"', block)
            link = origin + path.group(1) if path else ""

            month = re.search(r'lc-date-icon__item--month">\s*(\w+)\s*<', block)
            day = re.search(r'lc-date-icon__item--day">\s*(\d+)\s*<', block)
            year = re.search(r'lc-date-icon__item--year">\s*(\d+)\s*<', block)
            date = ""
            if month and day and year and MONTHS.get(month.group(1).lower()[:3]):
                date = f"{year.group(1)}-{MONTHS[month.group(1).lower()[:3]]:02d}-{int(day.group(1)):02d}"

            time = end_time = ""
            when = re.search(
                r'class="lc-event-info-item lc-event-info-item--time"[^>]*>(.*?)</div>', block, re.S)
            if when:
                text = clean(when.group(1))
                span = re.match(r"(\d+:\d+\s*[ap]m)\s*[–\-]\s*(\d+:\d+\s*[ap]m)", text, re.I)
                single = re.match(r"(\d+:\d+\s*[ap]m)", text, re.I)
                if "all day" in text.lower():
                    time = "All Day"
                elif span:
                    time, end_time = span.group(1).strip(), span.group(2).strip()
                elif single:
                    time = single.group(1).strip()

            audience = ""
            color = re.search(r"lc-event__color-indicator--(\w+)", block)
            if color and color.group(1) != "tid":
                audience = color.group(1).replace("--", " ").replace("-", " ").title()

            identity = link or f"{title}:{date}"
            if identity in seen:
                continue
            seen.add(identity)
            events.append(ctx.event(title, date=date, time=time, end_time=end_time,
                                    url=link, audience=audience))
            added += 1
        if not added:
            break
    ctx.log(f"LibraryCalendar: {len(events)} events")
    return events


@adapter("civicplus", requires=("url",))
def civicplus(ctx):
    """CivicPlus (municipal sites).

    If ``feed`` is set (or ``url`` points at ``iCalendar.aspx``), reads the
    official iCalendar feed in one request; otherwise reads ``calendar.aspx``
    HTML (set ``type: "ics"`` with ``iCalendar.aspx?catID=...&feed=calendar``
    whenever a CivicPlus site exposes its official feed).
    """
    src = ctx.src
    origin = _origin(src["url"])
    if src.get("feed") or "icalendar.aspx" in src["url"].lower():
        reply = ctx.get(src.get("feed") or src["url"], timeout=15)
        reply.raise_for_status()
        events = parse_ics_text(ctx, reply.text)
        if not events and "BEGIN:VCALENDAR" in (reply.text or ""):
            ctx.nothing_listed()
        ctx.log(f"CivicPlus ICS: {len(events)} events")
        return events
    reply = ctx.get(src["url"], timeout=15)
    reply.raise_for_status()
    html = reply.text
    if ctx.page_says_nothing_listed(html):
        ctx.nothing_listed()
    events = []
    for found in re.finditer(
            r'class="[^"]*calendarEvent[^"]*".*?(?=class="[^"]*calendarEvent|$)', html, re.S):
        block = found.group(0)
        heading = re.search(r'class="[^"]*eventTitle[^"]*"[^>]*>(.*?)<', block, re.S)
        if not heading:
            continue
        stamp = re.search(r'datetime="([^"]*)"', block)
        clock = re.search(r'class="[^"]*eventTime[^"]*"[^>]*>(.*?)<', block, re.S)
        path = re.search(r'href="(/calendar[^"]*)"', block, re.I)
        events.append(ctx.event(
            clean(heading.group(1)), date=stamp.group(1)[:10] if stamp else "",
            time=clean(clock.group(1)) if clock else "",
            url=origin + path.group(1) if path else src["url"]))
    ctx.log(f"CivicPlus: {len(events)} events")
    return events
