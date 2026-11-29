#!/usr/bin/env python3
"""Example of a scraper used through the "command" source type.

The collector runs this program and reads the JSON it prints. Any language
works; the only contract is: print a list of events (or {"events": [...]})
and exit with status 0. Exit with another status to say "it failed, keep
what you had".

Field names are forgiving. These all work: title/name, date + time or
start/startDate (ISO 8601), end/endDate, location/venue (text or an object),
description, url/link, cost/price, id. The full list is in
docs/event-schema.md.

In sources.json:

    "senior_center": {
      "name": "Riverton Senior Center",
      "type": "command",
      "command": ["python3", "../examples/scraper-command/scrape.py"],
      "category": "events",
      "locality": "local",
      "location_default": "Riverton Senior Center"
    }
"""
import json
import os
from datetime import date, timedelta

# The collector tells the program which source it is running for.
source_url = os.environ.get("CALENDAR_SOURCE_URL", "")

# A real scraper would fetch and read source_url here (requests, Playwright,
# an API client...). This one makes up two events so the example runs as is.
next_week = date.today() + timedelta(days=7)
events = [
    {
        "id": "lunch-1",  # the site's own id, if it has one, keeps identity stable
        "name": "Community Lunch",
        "start": f"{next_week.isoformat()}T12:00:00",
        "end": f"{next_week.isoformat()}T13:30:00",
        "venue": {"name": "Riverton Senior Center", "address": "8 Elm Street"},
        "price": 0,
        "link": source_url,
    },
    {
        "name": "Chair Yoga",
        "date": (next_week + timedelta(days=1)).isoformat(),
        "time": "10:00 AM",
        "end_time": "11:00 AM",
        "description": "Gentle class. No experience needed.",
    },
]
print(json.dumps({"events": events}))
