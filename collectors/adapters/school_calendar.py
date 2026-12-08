"""School district calendars.

finalsite   Finalsite district calendar pages (``fsCalendarDate`` cells)

The search page reads these entries as the school calendar (closings,
breaks, half days) when the source has ``"category": "schools"``. To read
another district's calendar product, see "Adapting the school types to
another district" in docs/data-sources.md.
"""
import re

from eventmodel import clean
from registry import adapter
from titletimes import title_time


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
    if ctx.page_says_nothing_listed(reply.text):
        ctx.nothing_listed()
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
