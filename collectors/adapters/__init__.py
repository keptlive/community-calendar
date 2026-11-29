"""Built-in adapters. Importing this package registers all of them.

feeds       ics, ics_recurring, rss
wordpress   tribe_api, events_manager, mec
platforms   librarycalendar, finalsite, civicplus
schedule    static_weekly, manual
external    json, command, firecrawl
"""
from . import external, feeds, platforms, schedule, wordpress  # noqa: F401
