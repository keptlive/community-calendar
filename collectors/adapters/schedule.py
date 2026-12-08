"""Events that are written down by hand rather than read from a site."""
from datetime import datetime, timedelta

from eventmodel import SERIES_MARK
from registry import adapter


@adapter("static_weekly", requires=("event_title", "weekday", "until"))
def static_weekly(ctx):
    """A weekly event with a fixed schedule, for organizers who publish no
    machine-readable calendar (a farmers market, a standing meetup).

    Settings: ``event_title``; ``weekday`` (Monday is 0); ``time`` and
    ``end_time``; ``until``, the last date as ``YYYY-MM-DD``. ``until`` is
    required so that a season which ended cannot run on forever: check the
    organizer's site and move it forward by hand.
    """
    src = ctx.src
    if src["until"] < ctx.today().isoformat():
        ctx.log(f"The schedule ended on {src['until']}. Move \"until\" forward when the new season is confirmed.")
        return None  # listed as needing an update, not as a failure
    low = ctx.local_now() - timedelta(days=2)
    high = min(ctx.local_now() + timedelta(days=240),
               datetime.strptime(src["until"], "%Y-%m-%d") + timedelta(hours=23, minutes=59))
    day = low + timedelta(days=(int(src["weekday"]) - low.weekday()) % 7)
    events = []
    while day <= high:
        event = ctx.event(
            src["event_title"], date=day.strftime("%Y-%m-%d"),
            time=src.get("time", ""), end_time=src.get("end_time", ""),
            description=src.get("description", ""), url=src.get("url", ""))
        event[SERIES_MARK] = True  # one week must not take over another's id
        events.append(event)
        day += timedelta(days=7)
    ctx.log(f"{len(events)} weekly occurrences until {src['until']}")
    return events


@adapter("manual")
def manual(ctx):
    """No automatic collection. Entries already in the calendar are kept and
    the source is listed as needing an update from its organizer."""
    return None
