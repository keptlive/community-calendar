"""Times that organizers write into event titles.

Some calendars (school districts especially) have no time field and publish
``Board Meeting, 5-7 pm`` as the title. ``title_time`` moves that clock into
the time fields and leaves anything ambiguous or malformed untouched.
Turn it on for a source with ``"title_times": true``.
"""
import re

_CLOCK = r"(?:1[0-2]|0?[1-9])(?::[0-5]\d)?"
_MERIDIEM = r"[ap]\.?m\.?"
_RANGE = re.compile(
    rf"(?:,\s*|\s+)(?P<start>{_CLOCK})\s*(?P<sm>{_MERIDIEM})?"
    rf"\s*[-–—]\s*(?P<end>{_CLOCK})\s*(?P<em>{_MERIDIEM})\s*$", re.I)
_SINGLE = re.compile(
    rf"(?:,\s*|\s+)(?P<start>{_CLOCK})\s*(?P<sm>{_MERIDIEM})\s*$", re.I)
_TRUNCATED_RANGE = re.compile(rf"(?:,\s*|\s+)({_CLOCK})\s*[-–—]\s*$")


def _clock(value, meridiem):
    hour, _, minute = value.partition(":")
    return f"{int(hour)}:{minute or '00'} {meridiem[0].upper()}M"


def title_time(title, time="", end_time=""):
    """Return (title, start, end), preserving explicit times when no suffix exists.

    A missing first meridiem is accepted only for an increasing range in
    the same half-day (5-7 pm). A crossing-noon form such as 11-1 pm is
    left intact unless both meridiems are explicit; guessing is unnecessary.
    A range that an earlier pass split (first clock left at the title's end,
    last clock already in ``time``) is rejoined before parsing.
    """
    title = re.sub(r"\s+", " ", title or "").strip()
    original = (title, time or "", end_time or "")
    candidate = title
    if time and not end_time and _TRUNCATED_RANGE.search(title):
        candidate += str(time).strip()
    match = _RANGE.search(candidate)
    if match:
        start, end = match.group("start"), match.group("end")
        sm, em = match.group("sm"), match.group("em")
        if not sm:
            def minute_of_halfday(value):
                hour, _, minute = value.partition(":")
                return (int(hour) % 12) * 60 + int(minute or 0)
            if minute_of_halfday(start) >= minute_of_halfday(end):
                return original
            sm = em
        return (candidate[:match.start()].rstrip(", "),
                _clock(start, sm), _clock(end, em))
    match = _SINGLE.search(candidate)
    if match:
        prefix = candidate[:match.start()].rstrip(", ")
        # The end of a range that could not be read (11-1 pm, 17-19 pm) is
        # not a start time on its own.
        if re.search(r"[\d:]+\s*[-–—]\s*$", prefix):
            return original
        return prefix, _clock(match.group("start"), match.group("sm")), end_time or ""
    return original
