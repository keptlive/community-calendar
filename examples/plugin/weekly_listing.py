"""Example adapter plugin: a page that lists a weekly schedule.

Copy this file to collectors/plugins/ (or to a folder named in the
CALENDAR_PLUGINS environment variable) and it is picked up automatically.
Then use it from sources.json:

    "community_center": {
      "name": "Riverton Community Center",
      "type": "weekly_listing",
      "url": "https://www.rivertoncc.example/schedule",
      "weeks": 4,
      "category": "events",
      "locality": "local",
      "location_default": "Riverton Community Center, 3 Park Lane"
    }

The page this parser expects looks like:

    <h2>Monday</h2>
    <p><strong>6:30pm:</strong> Open Gym <a href="/open-gym">details</a></p>
    <p><strong>8:00pm:</strong> Board Games</p>
    <h2>Thursday</h2>
    ...

docs/writing-a-parser.md explains each step.
"""
import re
from datetime import timedelta
from urllib.parse import urljoin

from eventmodel import clean
from registry import adapter

WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]


@adapter("weekly_listing", requires=("url",))
def weekly_listing(ctx):
    """A page with one heading per weekday and a list of timed activities."""
    page = ctx.get(ctx.src["url"])
    page.raise_for_status()

    events = []
    # One section per <h2>Weekday</h2>, up to the next <h2>.
    for section in re.finditer(r"<h2>\s*(\w+)\s*</h2>(.*?)(?=<h2>|\Z)", page.text, re.S):
        name = section.group(1).lower()
        if name not in WEEKDAYS:
            continue
        for line in re.finditer(r"<strong>\s*(\d{1,2}:\d{2}\s*[ap]m)\s*:?\s*</strong>(.*?)</p>",
                                section.group(2), re.S):
            time, rest = line.group(1), line.group(2)
            link = re.search(r'href="([^"]+)"', rest)
            title = clean(re.sub(r"<a\b.*?</a>", "", rest, flags=re.S))
            if not title:
                continue
            # The page gives a weekday, not dates: write out the next few weeks.
            day = ctx.today()
            day += timedelta(days=(WEEKDAYS.index(name) - day.weekday()) % 7)
            for _ in range(int(ctx.src.get("weeks", 4))):
                events.append(ctx.event(
                    title,
                    date=day.isoformat(),
                    time=time,
                    url=urljoin(ctx.src["url"], link.group(1)) if link else ctx.src["url"],
                ))
                day += timedelta(days=7)
    ctx.log(f"{len(events)} occurrences")
    return events
