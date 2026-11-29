"""Hosted calendar platforms used by libraries, schools and local government."""
import re
from urllib.parse import urlparse

from eventmodel import clean
from registry import adapter
from titletimes import title_time

MONTHS = {"jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
          "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12}


def _origin(url):
    return "{0.scheme}://{0.netloc}".format(urlparse(url))


@adapter("librarycalendar", requires=("url",))
def librarycalendar(ctx):
    """LibraryCalendar.com (public libraries), the "upcoming events" list.

    Each event is a ``<div class="lc-event lc-event--upcoming">`` block: date
    in the ``lc-date-icon`` spans, title in ``lc-event__link``, time in
    ``lc-event-info-item--time``. Follows ``?page=N`` for up to 20 pages.

    Settings: ``url`` (``https://<library>/events/upcoming``). Add
    ``"enrich": true`` to also read ages, program types and registration
    from each event's own page.
    """
    src = ctx.src
    origin = _origin(src["url"])  # links are relative to this library's site
    events, seen = [], set()
    for page in range(20):
        reply = ctx.get(src["url"] + (f"?page={page}" if page else ""), timeout=15)
        if reply.status_code != 200:
            break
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


@adapter("finalsite", requires=("url",))
def finalsite(ctx):
    """Finalsite (school districts), the calendar page.

    Date cells carry ``data-day``, ``data-month`` (0-based) and ``data-year``;
    events are links with ``data-occur-id``. Times written into titles
    ("Board Meeting, 5-7 pm") are moved to the time fields.

    Settings: ``url``. Use ``skip_title_re`` to drop rotation-day entries
    such as "A Day".
    """
    src = ctx.src
    reply = ctx.get(src["url"], timeout=15)
    reply.raise_for_status()
    events, seen, date = [], set(), ""
    for line in reply.text.split("\n"):
        if "fsCalendarDate" in line:
            day = re.search(r'data-day="(\d+)"', line)
            month = re.search(r'data-month="(\d+)"', line)
            year = re.search(r'data-year="(\d+)"', line)
            if day and month and year:
                date = f"{int(year.group(1))}-{int(month.group(1)) + 1:02d}-{int(day.group(1)):02d}"
            else:
                printed = re.search(r'class="fsCalendarDate"[^>]*>(\w+ \d+)', line)
                if printed:
                    date = ctx.parse_date(clean(printed.group(1)))
        occurrence = re.search(r'data-occur-id="(\d+)"[^>]*>(.*?)<', line)
        if not occurrence:
            continue
        number, title = occurrence.group(1), clean(occurrence.group(2))
        if not title or number in seen:
            continue
        seen.add(number)
        title, time, end_time = title_time(title)
        events.append(ctx.event(title, date=date, time=time, end_time=end_time, url=src["url"]))
    ctx.log(f"Finalsite: {len(events)} events")
    return events


@adapter("civicplus", requires=("url",))
def civicplus(ctx):
    """CivicPlus (municipal sites), the ``calendar.aspx`` list view.

    Settings: ``url`` (``https://<town>/calendar.aspx?CID=...``).
    """
    src = ctx.src
    origin = _origin(src["url"])
    reply = ctx.get(src["url"], timeout=15)
    reply.raise_for_status()
    html = reply.text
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
