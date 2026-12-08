"""School athletics schedules.

digitalsports   DigitalSports athletics sites (``https://<number>.digitalsports.com/``)

Each game becomes one event whose title and tags say the sport, boys or
girls, the level, home or away and "school sports": the words the search
page's school sports topic reads. To read another athletics product, see
"Adapting the school types to another district" in docs/data-sources.md.
"""
import json
import re
import time
from datetime import datetime, timedelta
from urllib.parse import urlparse

from eventmodel import clean
from registry import adapter

# (No import from this package: a copy of this file works as a plugin, see
# docs/data-sources.md.)


def _origin(url):
    return "{0.scheme}://{0.netloc}".format(urlparse(url))


# Seconds between two month requests, to go easy on the site.
DIGITALSPORTS_PAUSE = 1.0
# The category games are filed under (the page's "School sports" chip),
# unless the source sets "category".
SPORTS_CATEGORY = "sports"
# Level marks in titles: "(V)", "(JV)", "(MOD)"... -> words for the title,
# and words for tags. An unknown mark is kept as written.
_LEVELS = {
    "v": ("Varsity", ["varsity"]), "var": ("Varsity", ["varsity"]), "varsity": ("Varsity", ["varsity"]),
    "jv": ("JV", ["junior varsity", "jv"]), "j.v.": ("JV", ["junior varsity", "jv"]),
    "v/jv": ("Varsity/JV", ["varsity", "junior varsity", "jv"]),
    "mod": ("Modified", ["modified"]), "m": ("Modified", ["modified"]), "modified": ("Modified", ["modified"]),
    "f": ("Freshman", ["freshman"]), "fr": ("Freshman", ["freshman"]), "fresh": ("Freshman", ["freshman"]),
    "frosh": ("Freshman", ["freshman"]), "freshman": ("Freshman", ["freshman"]),
    "u": ("Unified", ["unified"]), "uni": ("Unified", ["unified"]), "unified": ("Unified", ["unified"]),
    "ms": ("Middle School", ["middle school"]),
}
_TEAMS = [(re.compile(r"^(?:boys\s*(?:and|&)\s*girls|girls\s*(?:and|&)\s*boys|co-?ed|mixed)\b", re.I), "Coed", "coed"),
          (re.compile(r"^(?:girls|women'?s|women)\b", re.I), "Girls", "girls"),
          (re.compile(r"^(?:boys|men'?s|men)\b", re.I), "Boys", "boys")]
# "Postponed from 12/3" (or "Postponed (from 12/3)", "Postponed: from 12/3")
# is the makeup game, not a postponed one.
_POSTPONED = re.compile(r"\b(?:postponed|ppd|pp'd)\b(?!\W*from\b)", re.I)
_CANCELED = re.compile(r"\b(?:cancell?ed|canceled)\b", re.I)
# "4:30PM @ Lakeside High School - Lakeside Gym - note" (away) or
# "4:30PM Vs Lakeside High School - Riverton Gym - " (home).
_MATCHUP = re.compile(r"^\s*(?:(?P<clock>\d{1,2}:\d{2}\s*[ap]\.?m\.?|tba|tbd)\s+)?(?P<side>@|at|vs\.?)\s+(?P<rest>.+)$",
                      re.I)
# The parts of "opponent - place - note": " - " with a space (or the end)
# after the dash, so "Riverton-Lakeside" stays one name and an empty part
# ("Lakeside -  - note") stays a part.
_PARTS = re.compile(r"\s+-(?=\s|$)")
# Other dashes written as separators become " - " first: an em dash or a
# horizontal bar always, an en dash, minus or other hyphen with a space on
# either side ("Lakeside – Riverton Gym").
_DASHES = re.compile(r"\s*[\u2014\u2015]\s*|\s+[\u2010-\u2013\u2212]\s*|\s*[\u2010-\u2013\u2212]\s+")
# Where a name or a place still holds a dash with a space on one side
# ("Riverton Gym -Pat Example"), or a bracket ("Lakeside (Bus at 4:30)"):
# what follows is note.
_CUT = re.compile(r"\s-|-\s|\s*\(")
# Line breaks in the description, before it is cleaned to one line.
_LINES = re.compile(r"<br\s*/?>|</p\s*>|</div\s*>|\r\n?|\n|\\[nN]", re.I)
# A note counts as a status only when it opens with the word ("PPD to 12/5"),
# not when it mentions it ("makeup of the postponed game") or names the date
# the game was moved from ("Postponed from 12/3").
_NOTE_STATUS = re.compile(r"^\W*(?:(?P<off>cancell?ed|canceled)|(?P<later>postponed|ppd|pp'd))\b(?!\W*from\b)", re.I)
# Words at the end of a title that say the game was moved, not what it is:
# "Girls (V) Basketball [H] - Rescheduled", "... (Postponed from 12/3)".
_TITLE_TAIL = re.compile(r"(?:\s+-\s*|\s*\(\s*|\s+)(?:re-?scheduled|make-?up(?:\s+game)?|time\s+change|new\s+(?:time|date|day)"
                         r"|updated|changed|moved|(?:postponed|ppd|pp'd|re-?scheduled|moved|make-?up)\W*from\b[^()\[\]]*)"
                         r"\s*\)?\s*$", re.I)
_STAMP = re.compile(r"(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::\d{2})?")
_CLOCK = re.compile(r"(\d{1,2}):(\d{2})\s*([ap])\.?m\.?", re.I)


def _matchup(text, places=()):
    """``(clock, side, opponent, place, note, shown)`` from an entry's
    description, which the site writes as "<clock> <@ or Vs> <opponent> -
    <place> - <note>". ``side`` is "home", "away" or "".

    The place is the part after the opponent. It takes in the parts after
    it only when the text so joined is one of ``places`` (place names that
    hold " - " themselves, such as "Riverton - Upper Field"; compared on
    letters and digits). Everything after the place is the note the
    athletics office types: free text that may name a student. With no
    note (the text ends with " - "), the place is the first part after the
    opponent, cut at its first " - ". When a note follows, the place is kept
    only when it is one of ``places``: the note may have been typed where
    the place goes. A single part after the opponent is the place only when
    it is one of ``places``. En and em dashes count as " - "; an opponent
    or a place that still holds a dash with a space on one side, or a
    bracket, is cut there and the rest is note. ``shown`` is the
    description without the note."""
    found = _MATCHUP.match(_DASHES.sub(" - ", text or ""))
    if not found:
        return "", "", "", "", "", ""
    side = "home" if found.group("side").lower().startswith("vs") else "away"
    parts = [part.strip() for part in _PARTS.split(found.group("rest"))]
    opponent, rest = parts[0], parts[1:]
    known = {_letters(name) for name in places if _letters(name)}
    cut = []

    def trim(name):
        at = _CUT.search(name)
        if not at or _letters(name) in known:
            return name
        cut.append(name[at.start():].strip(" -()"))
        return name[:at.start()].strip(" -")

    opponent = trim(opponent)
    take = 0
    for size in range(len(rest), 0, -1):
        if _letters(" - ".join(rest[:size])) in known:
            take = size
            break
    if not take and len(rest) > 1 and not rest[-1]:
        take = 1  # no note: the place, cut at its first " - "
    place = trim(" - ".join(rest[:take]).strip(" -"))
    note = " - ".join(part for part in [*cut, *rest[take:]] if part)
    shown = found.string[:found.start("rest")] + " - ".join(part for part in (opponent, place) if part)
    return (found.group("clock") or "").lower(), side, opponent, place, note, shown


def _letters(text):
    return re.sub(r"[^a-z0-9]", "", text.lower())


def _own_team(listed, own_names):
    """Whether the name after "@" is this school's own team shared with
    other schools: split on "-", "/" and "&", its first piece (or first
    pieces joined) is one of ``own_names``, letters only. "Riverton-Lakeside"
    is, with ``["Riverton"]``; "Riverton Christian Academy" is not."""
    own = {_letters(name) for name in own_names if _letters(name)}
    joined = ""
    for piece in re.split(r"\s*[-/&]\s*", listed or ""):
        joined += _letters(piece)
        if joined in own:
            return True
    return False


def _clock(text):
    """"6:00pm" as "18:00", else ""."""
    found = _CLOCK.fullmatch((text or "").strip())
    if not found or not 1 <= int(found.group(1)) <= 12:
        return ""
    hour = int(found.group(1)) % 12 + (12 if found.group(3).lower() == "p" else 0)
    return f"{hour:02d}:{found.group(2)}"


def _sports_event(ctx, entry, site, team_name, home_place, notes=False, own_names=(), places=()):
    """One schedule entry as an event, or None when it has no title or no
    readable start."""
    if not isinstance(entry, dict):
        return None
    # The description's first line is the matchup; later lines (a "<br>" or a
    # line break) are note.
    lines = [clean(line) for line in _LINES.split(str(entry.get("description") or ""))]
    lines = [line for line in lines if line]
    raw_title, raw_text = clean(entry.get("title") or ""), lines[0] if lines else ""
    start = _STAMP.fullmatch(str(entry.get("start") or "").strip())
    if not raw_title or not start:
        return None
    clock, side, opponent, place, note, shown = _matchup(raw_text, [*places, home_place])
    note = " - ".join(part for part in (note, *lines[1:]) if part)
    said = f"{raw_title} {shown}"
    # A part of the note that opens with the word ("PPD to 12/5").
    in_note = [found for found in map(_NOTE_STATUS.match, _PARTS.split(note)) if found]
    status = ("canceled" if _CANCELED.search(said) or any(found.group("off") for found in in_note)
              else "postponed" if _POSTPONED.search(said) or any(found.group("later") for found in in_note) else "")
    place = _CANCELED.sub("", _POSTPONED.sub("", place)).strip(" -")
    # A team shared with other schools: on its home games the site names the
    # shared team itself after "@" and marks the game away. That is not an
    # opponent (the feed does not give one), and the game is at home. The
    # place may be this school, a partner school, or the team's name again.
    shared_home = bool(opponent) and _own_team(opponent, own_names)
    if shared_home:
        if _letters(place) == _letters(opponent):
            place = ""
        opponent = ""

    title = _CANCELED.sub(" ", _POSTPONED.sub(" ", raw_title))
    scrimmage = False
    for mark in re.findall(r"\[\s*([a-z]+)\s*\]", title, re.I):
        if mark.lower() in ("h", "a"):
            side = "home" if mark.lower() == "h" else "away"
        elif mark.lower() == "s":
            scrimmage = True
    title = re.sub(r"\[\s*[a-z]+\s*\]", " ", title, flags=re.I)
    if shared_home:
        side = "home"
    level, tags = "", []
    code = re.search(r"\(([^()]*)\)", title)
    if code and not _TITLE_TAIL.fullmatch(code.group(0)):
        mark = code.group(1).strip()
        level, names = _LEVELS.get(mark.lower(), (mark, [mark.lower()]))
        tags = list(names)
        title = title.replace(code.group(0), " ")
    title = _TITLE_TAIL.sub("", title.strip())
    title = re.sub(r"\s+", " ", re.sub(r"[-:|,]+\s*$|^\s*[-:|,]+", "", title.strip())).strip(" -:|,")
    team = ""
    for pattern, word, tag in _TEAMS:
        found = pattern.match(title)
        if found:
            team, title = word, title[found.end():].strip()
            tags.insert(0, tag)
            break
    sport = title
    known = opponent and not re.match(r"tb[ad]\b", opponent, re.I)
    heading = " ".join(part for part in (team_name, team, level, sport) if part)
    if known and side == "away":
        heading += f" at {opponent}"
    elif known and side == "home":
        heading += f" vs. {opponent}"
    marks = ([side] if side else []) + (["scrimmage"] if scrimmage else [])
    if marks:
        heading += f" ({', '.join(marks)})"

    tags = ([sport.lower()] if sport else []) + tags + marks + ["school sports"]
    record = {"title": heading, "tags": list(dict.fromkeys(tags)),
              # The platform's own words stay searchable: "(V)", "[A]". The typed note
              # only with "notes": true.
              "description": f"{raw_title}. {shown}{' - ' + note if notes and note else ''}".strip(" ."),
              "location": place or ("" if shared_home else home_place if side == "home"
                                    else opponent if known else ""),
              "url": f"{site}/file/events/details.php?eid={entry['id']}" if str(entry.get("id", "")).isdigit()
              else f"{site}/pages/schedule/schedule.php"}
    if status:
        record["status"] = status
    if entry.get("id") not in (None, ""):
        record["id"] = entry["id"]  # a rescheduled game keeps its identity
    day, hour, minute = start.groups()
    told = _clock(clock)
    if clock in ("tba", "tbd") or (hour == minute == "00" and not told):
        record["date"] = day  # the time is not known
    else:
        # The clock in the description wins over a start that says otherwise
        # (a start of 00:00 with "6:00PM" written); the end then goes too.
        moved = bool(told) and told != f"{hour}:{minute}"
        if moved:
            hour, minute = told.split(":")
        record["start"] = f"{day} {hour}:{minute}"
        end = _STAMP.fullmatch(str(entry.get("end") or "").strip())
        if end and not moved and f"{end.group(1)} {end.group(2)}:{end.group(3)}" > record["start"]:
            record["end"] = f"{end.group(1)} {end.group(2)}:{end.group(3)}"
    return ctx.from_record(record, {})


def _month_starts(first, months, today=None):
    """The first day of each month from ``first``'s month through ``months``
    months after ``today``'s (default: ``first``'s), and of the month after
    that: the bounds of one request per month. Asked on the 1st, with
    ``first`` two days back, that is last month, this month and the next
    ``months``."""
    month = first.replace(day=1)
    stop = (today or first).replace(day=1)
    for _ in range(months + 1):
        stop = (stop + timedelta(days=32)).replace(day=1)
    bounds = [month]
    while month < stop:
        month = (month + timedelta(days=32)).replace(day=1)
        bounds.append(month)
    return bounds


@adapter("digitalsports", requires=("site",))
def digitalsports(ctx):
    """DigitalSports school athletics sites (``https://<number>.digitalsports.com/``).

    Reads the games and meets the site's schedule page shows, one calendar
    month per request: from the month of two days ago through this month
    and the next ``months`` (games more than two days old are left out).
    Titles are written out: "(V) ... [A]" becomes "Girls Varsity Basketball
    at Lakeside High School (away)"; "[S]" marks a scrimmage. Sport, team,
    level, home/away and "school sports" go into the tags. Postponed or
    canceled wording sets the status.

    The place is the part after the opponent, cut at the next " - " unless
    the longer text is ``home_place`` or one of ``places``. What follows it
    is the short note the athletics office types; it is left out of the
    title, description, place and tags unless ``notes`` is true: it is free
    text and may name a student. Beside a note, the place is kept only when
    it is ``home_place`` or one of ``places`` (a home game then shows
    ``home_place``, an away game the opponent's name). With ``own_names`` (the ways the school is
    written on the site), a home game of a team shared with other schools,
    which the site lists under the team's own name and marks away, is
    shown as a home game.

    Settings: ``site``; ``entity_id`` (the school's id; read from the
    schedule page when absent); ``months`` (default 3, at most 12);
    ``team_name`` to start each title with ("Riverton Rams"); ``home_place``
    for home games whose entry names no place; ``places`` (place names that
    hold " - "); ``notes`` (default false); ``own_names`` (a list, default
    empty); ``category`` (default "sports", the calendar's school sports
    category). Needs the direct fetcher.
    """
    src = ctx.src
    site = _origin(src["site"].strip())
    page = site + "/pages/schedule/schedule.php"
    entity = str(src.get("entity_id") or "").strip()
    if not entity:
        reply = ctx.get(page, timeout=20)
        reply.raise_for_status()
        found = re.search(r"entityId\s*:\s*['\"]?(\d+)", reply.text)
        if not found:
            ctx.log(f'No school id (entityId) on {page}. Open that page\'s source, find "entityId", '
                    'and set it as "entity_id" for this source.')
            raise ValueError("entityId not found on the schedule page")
        entity = found.group(1)
    months = max(1, min(int(src.get("months", 3)), 12))
    today = ctx.today()
    oldest = today - timedelta(days=2)
    bounds = _month_starts(oldest, months, today)
    entries = {}
    for number, (begin, end) in enumerate(zip(bounds, bounds[1:])):
        if number:
            time.sleep(DIGITALSPORTS_PAUSE)
        # The site answers ONE calendar month per request and picks it from
        # the start of the range: a range that starts late in a month comes
        # back without that month's games, and a range of two months comes
        # back as the first only. So every request is one month, from its 1st.
        low = datetime.combine(begin, datetime.min.time(), ctx.tz)
        high = datetime.combine(end, datetime.min.time(), ctx.tz)
        reply = ctx.post(site + "/pages/schedule/schedule-json.php", timeout=20,
                         headers={"X-Requested-With": "XMLHttpRequest", "Referer": page},
                         data={"entityId": entity, "entityType": "3", "req_event_team": "null",
                               "req_event_season": "", "req_event_types": "null",
                               "start": str(int(low.timestamp())), "end": str(int(high.timestamp()))})
        reply.raise_for_status()
        try:
            answer = json.loads(reply.text)
        except ValueError:
            answer = None
        if not isinstance(answer, list):
            ctx.log(f"The schedule for {begin:%B %Y} was not a list of games (an error page?): "
                    f"{reply.text[:120]!r}")
            raise ValueError("unexpected schedule answer")
        for entry in answer:
            identity = entry.get("id") if isinstance(entry, dict) else None
            entries[identity if identity not in (None, "") else (len(entries), "no id")] = entry
    if not entries:
        ctx.nothing_listed()  # every month answered with a list, and the lists are empty
    events, skipped = [], 0
    team_name, home_place = str(src.get("team_name") or "").strip(), str(src.get("home_place") or "").strip()
    own_names = src.get("own_names") or []
    own_names = [own_names] if isinstance(own_names, str) else [str(name) for name in own_names]
    places = src.get("places") or []
    places = [places] if isinstance(places, str) else [str(name) for name in places]
    # Games are filed under the "sports" category unless the source names
    # another ("category" in its settings).
    category = str(src.get("category") or "").strip() or SPORTS_CATEGORY
    for entry in entries.values():
        event = _sports_event(ctx, entry, site, team_name, home_place, notes=src.get("notes") is True,
                              own_names=own_names, places=places)
        if not event:
            skipped += 1
        elif event["date"] >= oldest.isoformat():  # the month began before the window does
            event["category"] = category
            events.append(event)
    if skipped:
        ctx.log(f"{skipped} entries skipped (no title or no readable start)")
    ctx.log(f"DigitalSports: {len(events)} games and meets from {len(bounds) - 1} months")
    return events
