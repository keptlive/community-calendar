"""Built-in adapters. Importing this package registers all of them.

feeds            ics, ics_recurring, rss
wordpress        tribe_api, events_manager, mec
platforms        librarycalendar, civicplus
school_calendar  finalsite
school_sports    digitalsports
civic_meetings   meetings
chabad           chabad
schedule         static_weekly, manual
external         json, command, firecrawl
"""
from . import chabad, civic_meetings, external, feeds, platforms, schedule, school_calendar, school_sports, wordpress  # noqa: F401
