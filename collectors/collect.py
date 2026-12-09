#!/usr/bin/env python3
"""Collect events from every source in sources.json.

    python3 collectors/collect.py                 collect everything
    python3 collectors/collect.py --source KEY    collect one source
    python3 collectors/collect.py --try KEY       run one source and print
                                                  what it finds; write nothing
    python3 collectors/collect.py --check         check sources.json
    python3 collectors/collect.py --list          list the adapter types

Results go to the data folder: ``pipeline-events.json`` (the events) and
``pipeline-sources.json`` (when each source was last read and how it went).
The calendar server reads both.

Rules the collector keeps:

* A source that fails keeps the events it had. Nothing is deleted because a
  site was down, and a missing entry is never treated as a cancellation.
* A source is read when its interval since the last attempt has passed,
  whatever restarts happen (healing.py). A run reads only the sources that
  are due.
* A site that answers 401, 403 or 429, or with a bot check, has asked us to
  slow down: the source waits (a day, then longer), is checked once, and
  comes back on a lighter schedule. ``--retry-held`` checks it now.
* Each source runs in its own process with a time limit, so one slow or
  broken site cannot stall the rest; a run starts no new source after
  RUN_DEADLINE.
"""
import argparse
import contextlib
import fcntl
import io
import json
import os
import re
import signal
import socket
import subprocess
import sys
import time
import traceback
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))

import requests  # noqa: E402

import healing  # noqa: E402
from fetchers import FetchProviderError, Fetcher, Page  # noqa: E402
from eventmodel import (COLLECTOR_MARKS, CONTINUES_MARK, FINAL_ID_MARK, KNOWN_ONLY_MARK,  # noqa: E402
                        SERIES_MARK, WHOLE_FEED_MARK, source_defaults, unique_ids)
from registry import (ADAPTERS, HOLD_STATUSES, PLUGIN_ERRORS, REPLACED, REQUIRES,  # noqa: E402
                      Context, Unexpected, load_adapters, source_type)
from sites import family_of, host_of  # noqa: E402

WORKER_TIMEOUT = 180  # seconds per source
# One run starts no new source after RUN_DEADLINE seconds (the rest are read
# by the next run); with the last source's WORKER_TIMEOUT a run ends within
# RUN_LIMIT. A lock held longer than that belongs to a run that hangs.
RUN_DEADLINE = 45 * 60
RUN_LIMIT = RUN_DEADLINE + WORKER_TIMEOUT + 60
LOCK_STALE = RUN_LIMIT + 10 * 60
WINDOW_BACK, WINDOW_AHEAD = 2, 365  # days of events kept from a fresh read
# "enrich": the server reads each event's own page. true, or an object that
# sets the pace; (lowest, highest) for each setting. The server applies the
# same limits (LIMITS in server/calendar/pages.js; a test keeps them equal):
# at most `pages` requests to one site in any 15 minutes, `pause` seconds
# between two, `per_day` in any 24 hours.
ENRICH_LIMITS = {"pages": (1, 10), "pause": (10, 600), "per_day": (10, 300), "reread_days": (1, 90)}


def enrich_setting(src):
    """What the server is told about reading this source's event pages:
    True, a dict of pace settings, or False (off)."""
    value = src.get("enrich")
    if value is True:
        return True
    if isinstance(value, dict):
        return {k: v for k, v in value.items() if k in ENRICH_LIMITS}
    return False


def enrich_problems(src):
    value = src.get("enrich")
    if value in (None, True, False):
        return []
    if not isinstance(value, dict):
        return ['"enrich" must be true, false or an object such as {"pages": 5, "pause": 10, "per_day": 100}.']
    found = []
    for name, number in value.items():
        if name.startswith("_"):
            continue
        if name not in ENRICH_LIMITS:
            found.append(f'"enrich" has an unknown setting "{name}". Known: {", ".join(ENRICH_LIMITS)}.')
            continue
        low, high = ENRICH_LIMITS[name]
        whole = name != "pause"
        if isinstance(number, bool) or not isinstance(number, (int, float)) or \
                (whole and number != int(number)) or not low <= number <= high:
            kind = "a whole number" if whole else "a number"
            found.append(f'"enrich" "{name}" must be {kind} from {low} to {high}; '
                         f"the server uses the nearest allowed value.")
    return found


# -- settings ---------------------------------------------------------------

def first_existing(*paths):
    for path in paths:
        if path and Path(path).is_file():
            return Path(path)
    return None


def system_timezone():
    if os.environ.get("TZ"):
        return os.environ["TZ"]
    try:
        return Path("/etc/timezone").read_text().strip()
    except OSError:
        pass
    try:
        return str(Path("/etc/localtime").resolve()).split("zoneinfo/")[1]
    except (OSError, IndexError):
        return "UTC"


def load_settings(args):
    """Where things are and how the site is set up."""
    for flag, value in (("--site", args.site), ("--sources", args.sources)):
        if value and not Path(value).is_file():
            raise SystemExit(f"{flag}: no such file: {value}")
    site_file = first_existing(args.site, os.environ.get("CALENDAR_SITE_CONFIG"),
                               ROOT / "config/site.json")
    site = json.loads(site_file.read_text(encoding="utf-8")) if site_file else {}
    base_url = str(os.environ.get("CALENDAR_BASE_URL") or site.get("base_url")
                   or "http://localhost:4873").rstrip("/")
    sources_file = first_existing(args.sources, os.environ.get("CALENDAR_SOURCES_FILE"),
                                  ROOT / "config/sources.json")
    # The server hands its normalized "healing" settings over
    # (CALENDAR_HEALING), as it does the time zone and the client name.
    heal_raw = site.get("healing")
    if os.environ.get("CALENDAR_HEALING"):
        try:
            heal_raw = json.loads(os.environ["CALENDAR_HEALING"])
        except ValueError:
            pass
    heal, heal_problems = healing.heal_settings(heal_raw)
    return {
        "timezone": os.environ.get("CALENDAR_TIMEZONE") or site.get("timezone") or system_timezone(),
        "user_agent": (os.environ.get("CALENDAR_USER_AGENT") or site.get("user_agent")
                       or f"CommunityCalendar/1.0 (+{base_url}/calendar)"),
        "sources_file": sources_file,
        "data": Path(args.data or os.environ.get("CALENDAR_DATA_DIR") or ROOT / "data"),
        # The normal interval: --every, or what the server says
        # (CALENDAR_COLLECT_EVERY_HOURS), default 6 hours.
        "every_hours": healing.every_hours(getattr(args, "every", None)
                                           or os.environ.get("CALENDAR_COLLECT_EVERY_HOURS") or healing.EVERY_HOURS),
        "healing": heal,
        "site_problems": [f"site config: {problem}" for problem in heal_problems],
    }


def load_sources(settings):
    file = settings["sources_file"]
    if not file:
        raise SystemExit("No sources file. Copy config/sources.example.json to "
                         "config/sources.json, or pass --sources FILE.")
    sources = json.loads(file.read_text(encoding="utf-8"))
    if not isinstance(sources, dict):
        raise SystemExit(f"{file}: expected an object of sources keyed by a short name.")
    # Keys starting with "_" are comments.
    return {key: src for key, src in sources.items() if not key.startswith("_")}


def problems(sources):
    """Mistakes in sources.json that can be seen without fetching anything."""
    found = []
    for key, src in sources.items():
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,79}", key):
            found.append(f'{key}: use a short key of lowercase letters, digits, "_" or "-".')
        if not isinstance(src, dict):
            found.append(f"{key}: must be an object.")
            continue
        if not src.get("name"):
            found.append(f'{key}: needs a "name" (shown to visitors).')
        found += [f"{key}: {problem}" for problem in source_defaults(src)[1]]
        found += [f"{key}: {problem}" for problem in enrich_problems(src)]
        if not src.get("type"):
            found.append(f'{key}: needs a "type". Run --list to see the types.')
            continue
        kind = source_type(src)
        if kind not in ADAPTERS:
            found.append(f'{key}: unknown type "{kind}". Run --list to see the types.')
            continue
        for setting in REQUIRES.get(kind, ()):
            if src.get(setting) in (None, ""):
                found.append(f'{key}: type "{kind}" needs "{setting}".')
        if kind == "json" and not (src.get("feed") or src.get("path")):
            found.append(f'{key}: type "json" needs "feed" (a URL) or "path" (a file).')
        if kind == "meetings":
            if not (src.get("url") or src.get("path")):
                found.append(f'{key}: type "meetings" needs "url" (an address) or "path" (a file).')
            if "fields" in src and not isinstance(src["fields"], dict):
                found.append(f'{key}: "fields" must be an object: {{"page_id": "meeting_id"}}.')
            if "body_names" in src and not (isinstance(src["body_names"], list)
                                            and all(isinstance(n, str) for n in src["body_names"])):
                found.append(f'{key}: "body_names" must be a list of names: ["Planning Board"].')
            if "page_url" in src and not (isinstance(src["page_url"], str) and "{" in src["page_url"]):
                found.append(f'{key}: "page_url" must be an address with a {{placeholder}}: "/meeting/{{meeting_id}}".')
            if "require_agenda" in src and not isinstance(src["require_agenda"], bool):
                found.append(f'{key}: "require_agenda" must be true or false (without quotes); '
                             f'{json.dumps(src["require_agenda"])} counts as true.')
            if "default_body" in src and not (isinstance(src["default_body"], str) and src["default_body"].strip()):
                found.append(f'{key}: "default_body" must be a board\'s name: "Village Board".')
            if src.get("category") not in (None, "", "government"):
                found.append(f'{key}: a meetings source\'s events are always in category "government"; '
                             f'"category" is not used.')
        if kind == "firecrawl" and not (src.get("url") or src.get("urls")):
            found.append(f'{key}: type "firecrawl" needs "url" or "urls".')
        if "urls" in src and not isinstance(src["urls"], list):
            found.append(f'{key}: "urls" must be a list: ["https://...", "https://..."].')
        patterns = [(option, src.get(option)) for option in ("skip_title_re", "skip_location_re")]
        patterns += [("location_rules title_match", rule.get("title_match"))
                     for rule in src.get("location_rules") or [] if isinstance(rule, dict)]
        patterns += [("locality_rules location_match", rule.get("location_match"))
                     for rule in src.get("locality_rules") or [] if isinstance(rule, dict)]
        for option, pattern in patterns:
            if pattern:
                try:
                    re.compile(pattern)
                except re.error as error:
                    found.append(f"{key}: {option} is not a valid pattern ({error}).")
    return found


# -- one source -------------------------------------------------------------

class FixtureFetcher(Fetcher):
    """Answers every request with a saved page (``--try KEY --fixture FILE``)."""
    name = "fixture"

    def __init__(self, src, user_agent, file):
        super().__init__(src, user_agent)
        if not Path(file).is_file():
            raise SystemExit(f"--fixture: no such file: {file}\n"
                             "Save the page first, for example: curl -o page.html <the page's address>")
        self.body = Path(file).read_text(encoding="utf-8", errors="replace")

    def get(self, url, **kwargs):
        return Page(200, self.body, url)

    post = get


def tidy(events, key, src, tz, live, checked=None):
    """Rules applied to every source after its adapter has run."""
    now = datetime.now(timezone.utc).isoformat()
    today = datetime.now(tz).date()
    skip_title = re.compile(src["skip_title_re"], re.I) if src.get("skip_title_re") else None
    skip_place = re.compile(src["skip_location_re"], re.I) if src.get("skip_location_re") else None
    kept, dropped = [], 0
    for event in events:
        try:
            day = datetime.strptime(event.get("date", ""), "%Y-%m-%d").date()
        except (ValueError, TypeError):
            dropped += 1
            continue
        if not str(event.get("title") or "").strip() or not event.get("id"):
            dropped += 1
            continue
        event["date"] = day.isoformat()  # "2027-3-5" becomes "2027-03-05"
        if not today - timedelta(days=WINDOW_BACK) <= day <= today + timedelta(days=WINDOW_AHEAD):
            dropped += 1
            continue
        if (skip_title and skip_title.search(event.get("title", ""))) or \
                (skip_place and skip_place.search(event.get("location", ""))):
            dropped += 1
            continue
        for rule in src.get("location_rules") or []:
            if re.search(rule.get("title_match", "$^"), event.get("title", ""), re.I):
                event["location"] = rule.get("location", event["location"])
        for rule in src.get("locality_rules") or []:
            if re.search(rule.get("location_match", "$^"), event.get("location", ""), re.I):
                event["locality"] = rule.get("locality", event["locality"])
        if live:
            event["checked_at"] = checked or now
        if "all_day" not in event:
            event["all_day"] = str(event.get("time", "")).lower() == "all day"
        kept.append(event)
    return kept, dropped


KEPT = "Listings on hand are kept."


def _trouble(error, ctx):
    """``(trouble, message)`` for a read that gave nothing usable:
    "unreachable" (no answer, a timeout, a server error: the site's own
    trouble) or "unexpected" (an answer, but not what the reader expects:
    the markup changed, an error page with status 200, a cut-off reply, a
    move to another site)."""
    last = next((s for s in reversed(ctx.statuses) if s != 200), None)
    if ctx.not_followed:  # first: what the reader then found is a result of it
        return "unexpected", f"{ctx.not_followed}. {KEPT} Check the source's address."
    if isinstance(error, Unexpected):
        return "unexpected", f"{error} {KEPT}"
    if isinstance(error, requests.RequestException) and not isinstance(error, requests.HTTPError):
        return "unreachable", f"The site could not be reached ({type(error).__name__}). {KEPT}"
    if last is not None and last >= 500:
        return "unreachable", f"The site had trouble answering (HTTP {last}). {KEPT}"
    if last is not None:
        return "unexpected", f"The address answered HTTP {last}. {KEPT}"
    if isinstance(error, (ValueError, LookupError, TypeError, AttributeError)):
        return "unexpected", f"The reply is not what the reader expects. {KEPT}"
    return "unreachable", f"The source could not be read. {KEPT}"


def run_source(key, src, settings, fetch=None, debug=False, moved=None, lookup=None):
    """Run one source. Returns ``{"events": [...] or None, "status": ...}``.

    ``events`` is None whenever the result should not replace what the
    calendar already has. ``status`` is "ok" (``listed`` events; 0 when the
    site lists nothing right now), "held" (the site asked us to slow down:
    ``flag``), "failed" (``trouble``: "unreachable" or "unexpected") or
    "manual-refresh-required". ``moved`` maps addresses to where an earlier
    read found they moved for good.
    """
    tz = ZoneInfo(settings["timezone"])
    kind = source_type(src)
    if kind not in ADAPTERS:
        return {"events": None, "status": "failed", "message": f'Unknown source type "{kind}".'}
    # A wrong default would be written into every event: run nothing.
    mistakes = source_defaults(src)[1]
    if mistakes:
        return {"events": None, "status": "failed",
                "message": "A default in this source's settings is not valid. Listings on hand are kept. "
                           + " ".join(mistakes)}
    base_dir = settings["sources_file"].parent if settings["sources_file"] else ROOT
    try:
        ctx = Context(key, src, tz, settings["user_agent"], base_dir, fetch, moved=moved, lookup=lookup)
    except ValueError as error:
        return {"events": None, "status": "failed", "message": str(error)}
    result = {"notes": ctx.notes}

    def reached():
        return {"http_statuses": ctx.statuses, "hosts": ctx.hosts, "redirects": ctx.redirects, "moves": ctx.moves}

    printed = io.StringIO()  # anything an adapter prints becomes a note
    try:
        with contextlib.redirect_stdout(printed), contextlib.redirect_stderr(printed):
            events = ADAPTERS[kind](ctx)
    except FetchProviderError as error:
        ctx.notes.extend(printed.getvalue().splitlines())
        return {**result, "events": None, "status": "failed", "trouble": "unreachable", "message": str(error),
                **reached()}
    except Exception as error:
        ctx.notes.extend(printed.getvalue().splitlines())
        if debug:
            ctx.notes.append(traceback.format_exc())
        refused = ctx.flag or next(({"http_status": s} for s in ctx.statuses if s in HOLD_STATUSES), None)
        if refused:
            if "host" not in refused:
                host = host_of(src.get("url") or src.get("feed") or src.get("site") or "")
                refused = {**refused, "host": host, "family": family_of(host)}
            return {**result, "events": None, "status": "held", "flag": refused, **reached(),
                    "message": ("The site answered with a bot check" if refused.get("challenge") else
                                f"The site refused access (HTTP {refused['http_status']})")
                               + f". {KEPT} The collector waits, then checks once."}
        trouble, message = _trouble(error, ctx)
        return {**result, "events": None, "status": "failed", "trouble": trouble, "message": message, **reached()}
    ctx.notes.extend(printed.getvalue().splitlines())
    result.update(reached())
    if events is None:
        return {**result, "events": None, "status": "manual-refresh-required",
                "message": "Not collected automatically. An organizer update or a supported feed is needed."}
    if ctx.not_followed:
        return {**result, "events": None, "status": "failed", "trouble": "unexpected",
                "message": f"{ctx.not_followed}. {KEPT} Check the source's address."}
    bad = [status for status in ctx.statuses if status != 200]
    if bad:
        worst = max(bad)
        return {**result, "events": None, "status": "failed",
                "trouble": "unreachable" if worst >= 500 else "unexpected",
                "message": (f"A page of this source answered HTTP {worst}, so the result is not complete. {KEPT}")}
    if not events and not ctx.empty_ok:
        return {**result, "events": None, "status": "failed", "trouble": "unexpected",
                "message": ("The reply has no listings the reader recognizes: the page or feed may have "
                            f"changed. {KEPT}")}
    live = bool(ctx.statuses) or ctx.checked
    # Data read from a file is as fresh as the file, not as this run.
    checked = ctx.checked_time.isoformat() if ctx.checked_time and not ctx.statuses else None
    try:
        kept, dropped = tidy(events, key, src, tz, live, checked)
    except re.error as error:
        return {**result, "events": None, "status": "failed",
                "message": f"A pattern in this source's settings is not valid ({error})."}
    if dropped:
        ctx.notes.append(f"{dropped} left out (no title, no usable date, outside the next year, or skipped by a rule)")
    if not events:
        result["message"] = "Nothing listed right now."
    if ctx.warnings:
        result["message"] = " ".join(ctx.warnings)[:1000]
    return {**result, "events": unique_ids(kept), "listed": len(kept),
            "status": "ok" if live else "manual-refresh-required",
            "checked_at": (checked or datetime.now(timezone.utc).isoformat()) if live else None}


# -- everything -------------------------------------------------------------

def write_json(path, data):
    """Write a data file whole: a scratch copy, flushed to the disk, then
    renamed over the old one in one step. A run killed at any moment leaves
    the old file or the new one, never half of one."""
    scratch = path.with_suffix(".tmp")
    with open(scratch, "w", encoding="utf-8") as out:
        os.chmod(scratch, 0o600)
        out.write(json.dumps(data, ensure_ascii=False))
        out.flush()
        os.fsync(out.fileno())
    scratch.replace(path)
    try:
        folder = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(folder)
        finally:
            os.close(folder)
    except OSError:
        pass


def load_json(path, empty):
    """A data file as saved, or ``empty`` when there is none. A file that
    cannot be read stops the run: starting over without it would forget
    every source's last attempt and wait, and read every site at once."""
    if not path.exists():
        return empty
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (ValueError, UnicodeDecodeError, OSError) as error:
        raise SystemExit(f"{path} cannot be read ({error}). Nothing was changed and nothing was read. "
                         f"Restore it from a backup; the collector keeps every site's wait in it.")


def _norm_title(title):
    return re.sub(r"[^a-z0-9]+", " ", str(title or "").lower()).strip()


def _core_title(title):
    """Strip aggregator 'at <Venue>' suffixes and leading category labels
    (e.g. 'TRIVIA: ...', 'Live Music: ...') for cross-source dedupe."""
    raw = str(title or "").strip()
    raw = re.sub(r"\s+(?:at|@)\s+[^–—|]{2,80}$", "", raw, flags=re.I)
    norm = _norm_title(raw)
    norm = re.sub(
        r"^(?:theme\s+trivia|trivia|live\s+music|music|concert|show|event)\s+",
        "",
        norm,
    ).strip()
    return norm or _norm_title(title)


def _street_key(location):
    """Normalized street number + primary street word (e.g. '201 division',
    '130 grand') so venue-first and address-first strings match cleanly."""
    text = str(location or "").lower()
    m = re.search(
        r"\b(\d{1,5})\s+(?:(?:n|s|e|w|north|south|east|west)\.?\s+)?([a-z0-9]{3,})\b",
        text,
    )
    if not m:
        return ""
    num, word = m.group(1), m.group(2)
    if word in {"am", "pm", "floor", "fl", "st", "nd", "rd", "th", "suite", "ste", "room", "rm"}:
        return ""
    return f"{num} {word}"


def _norm_clock(event):
    if event.get("all_day"):
        return "all-day"
    t = str(event.get("time") or "").strip().lower()
    m = re.match(r"^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$", t)
    if not m:
        return t
    h, mm, ap = int(m.group(1)), int(m.group(2)), m.group(3)
    if ap == "pm" and h < 12:
        h += 12
    elif ap == "am" and h == 12:
        h = 0
    return f"{h:02d}:{mm:02d}"


def _venue_name(location):
    """Primary venue name (before street address/comma), normalized."""
    first = str(location or "").split(",")[0]
    return re.sub(r"[^a-z0-9]+", " ", first.lower()).strip()


def _place_words(location):
    stop = {
        "street", "avenue", "road", "drive", "lane", "place", "court", "blvd",
        "park", "hall", "center", "library", "public", "free", "building",
        "ny", "new", "york", "the", "and", "north", "south", "east", "west",
    }
    # Use the venue part (before the street address) so a street name like
    # "53 River Ave" never collides with "River Free Library".
    venue = _venue_name(location)
    return {w for w in re.findall(r"[a-z0-9]{4,}", venue) if w not in stop}


def _same_place(a, b):
    """True when two listings clearly refer to the same venue, share the same
    street address, or share the exact same absolute event URL."""
    ua = str(a.get("url") or "").strip().rstrip("/").lower()
    ub = str(b.get("url") or "").strip().rstrip("/").lower()
    if ua and ub and ua == ub and ua.startswith(("http://", "https://")):
        return True
    sa, sb = _street_key(a.get("location")), _street_key(b.get("location"))
    if sa and sb:
        return sa == sb
    va, vb = _venue_name(a.get("location")), _venue_name(b.get("location"))
    if not va or not vb:
        return False
    if va == vb or (min(len(va), len(vb)) >= 10 and (va in vb or vb in va)):
        return True
    wa, wb = _place_words(a.get("location")), _place_words(b.get("location"))
    if not wa or not wb:
        return False
    shared = wa & wb
    # Require either at least two distinctive venue words in common or full
    # overlap of the shorter venue's distinctive words.
    return len(shared) >= 2 or (len(shared) >= 1 and len(shared) == min(len(wa), len(wb)))


def _richness(event):
    score = 0
    desc = str(event.get("description") or "").strip()
    if desc:
        score += 3 + min(len(desc) // 100, 5)
    if event.get("url"):
        score += 2
    for f in ("cost", "ages", "registration", "end_time", "location"):
        if event.get(f):
            score += 1
    if event.get("locality") != "nearby":
        score += 1
    # Prefer the venue's own listing over an aggregator's "<Show> at <Venue>"
    # title when richness is otherwise tied.
    if not re.search(r"\s+(?:at|@)\s+[^–—|]{2,80}$", str(event.get("title") or ""), re.I):
        score += 1
    return score


def dedupe_same_source(events):
    """Collapse exact same-source duplicates (identical source_key, date, time,
    normalized title, and location), keeping the richer listing. Sessions at
    the same time in different rooms/locations are never collapsed."""
    by_key = {}
    dropped = set()
    for idx, ev in enumerate(events):
        src = ev.get("source_key")
        date = str(ev.get("date") or "")
        title = _norm_title(ev.get("title"))
        loc = _norm_title(ev.get("location"))
        if not src or not date or len(title) < 6:
            continue
        key = (src, date, _norm_clock(ev), title, loc)
        if key not in by_key:
            by_key[key] = idx
            continue
        prev = by_key[key]
        if _richness(ev) > _richness(events[prev]):
            dropped.add(prev)
            by_key[key] = idx
        else:
            dropped.add(idx)
    if not dropped:
        return events
    return [ev for idx, ev in enumerate(events) if idx not in dropped]


def _title_words(text):
    stop = {
        "the", "and", "for", "with", "from", "into", "this", "that", "your",
        "event", "events", "show", "night", "live", "music", "concert",
        "annual", "community", "special", "starring", "featuring", "presents",
        "hosted", "series", "club", "group", "meeting", "class", "workshop",
        "party", "celebration", "festival", "holiday", "winter", "spring",
        "summer", "fall", "autumn", "open", "free", "day", "evening",
    }
    return {w for w in re.findall(r"[a-z0-9]{3,}", text) if w not in stop}


def _titles_match(title_a, core_a, title_b, core_b):
    # A closure notice ("Closed Early for ...") must not collapse a real event
    # on the same holiday ("New Year's Eve ...").
    closed_a = bool(re.match(r"^(?:closed|closing)\b", title_a))
    closed_b = bool(re.match(r"^(?:closed|closing)\b", title_b))
    if closed_a != closed_b:
        return False
    if title_a == title_b or (core_a and core_a == core_b and len(core_a) >= 6):
        return True
    if min(len(title_a), len(title_b)) >= 14 and (title_a in title_b or title_b in title_a):
        return True
    if min(len(core_a), len(core_b)) >= 8 and (core_a in core_b or core_b in core_a):
        return True
    wa, wb = _title_words(core_a), _title_words(core_b)
    if not wa or not wb:
        return False
    shared = wa & wb
    return len(shared) >= 3 or (len(shared) >= 2 and len(shared) * 2 >= min(len(wa), len(wb)) and min(len(wa), len(wb)) <= 4)


def dedupe_cross_source(events):
    """Collapse duplicate events listed by two different sources on the same
    date, same time, AND same venue (or identical event URL), keeping the
    richer listing and noting ``also_listed_by`` and ``merged_ids``.
    Same-source listings and same-titled events at different venues are never
    collapsed."""
    groups = {}
    for idx, ev in enumerate(events):
        date = str(ev.get("date") or "")
        title = _norm_title(ev.get("title"))
        core = _core_title(ev.get("title"))
        if not date or len(title) < 6:
            continue
        key = (date, _norm_clock(ev))
        groups.setdefault(key, []).append((idx, title, core, ev))
    dropped = set()
    also = {}
    merged = {}
    for items in groups.values():
        if len(items) < 2:
            continue
        # Compare pairs from different sources only.
        for i in range(len(items)):
            idx_a, title_a, core_a, a = items[i]
            if idx_a in dropped:
                continue
            for j in range(i + 1, len(items)):
                idx_b, title_b, core_b, b = items[j]
                if idx_b in dropped or a.get("source_key") == b.get("source_key"):
                    continue
                if not _titles_match(title_a, core_a, title_b, core_b) or not _same_place(a, b):
                    continue
                # Keep the richer event (tie-break: keep earlier/existing).
                if _richness(b) > _richness(a):
                    winner, loser = idx_b, idx_a
                    loser_ev = a
                else:
                    winner, loser = idx_a, idx_b
                    loser_ev = b
                loser_name = loser_ev.get("source") or loser_ev.get("source_key")
                dropped.add(loser)
                if loser_name:
                    also.setdefault(winner, [])
                    if loser_name not in also[winner]:
                        also[winner].append(loser_name)
                bucket = merged.setdefault(winner, [])
                for mid in [loser_ev.get("id"), *(loser_ev.get("merged_ids") or ())]:
                    if mid and mid not in bucket:
                        bucket.append(mid)
                if winner == idx_b:
                    break
    if not dropped:
        return events
    out = []
    for idx, ev in enumerate(events):
        if idx in dropped:
            continue
        if idx in also or idx in merged:
            extra = {}
            if idx in also:
                prev_also = list(ev.get("also_listed_by") or [])
                for name in also[idx]:
                    if name not in prev_also:
                        prev_also.append(name)
                extra["also_listed_by"] = prev_also
            if idx in merged:
                prev_merged = list(ev.get("merged_ids") or [])
                for mid in merged[idx]:
                    if mid not in prev_merged:
                        prev_merged.append(mid)
                extra["merged_ids"] = prev_merged
            ev = {**ev, **extra}
        out.append(ev)
    return out


def merge_source(events, key, fresh, today):
    """All events after a good read of source ``key``.

    The fresh events replace the ones they continue; the source's other
    events stay (missing is not canceled). A fresh event keeps the id of the
    saved event it continues, so its followers keep following it. It
    continues a saved event from the last two days or later that has:

    1. the same listing: the same title, date and start time (even when the
       page address changed, or the id came from an earlier rename);
    2. the listing the adapter says this event had before it was moved
       (``CONTINUES_MARK``: a moved occurrence of a series);
    3. the same page address, when only the title or date changed. Never
       for a part of a repeating series (``SERIES_MARK``): the parts share
       one page, and one must not take over another's id.

    Each rule counts only when it points at exactly one saved event, and the
    first that does wins. Every event's wish is worked out first; an id that
    two fresh events want goes to neither. Then all moves happen at once, so
    two events can swap back to their own ids. A move onto an id that an
    event keeps for itself is undone: the mover keeps its own new id. The
    marks are removed here and never saved.

    An event whose id is final (``FINAL_ID_MARK``: a meetings feed's own
    event id) keeps exactly that id: the rules never apply to it, and no
    other event takes it. A page address that only stands in for a page
    still to come (``page_pending``: the list of meetings) is no page for
    rule 3. An event marked ``KNOWN_ONLY_MARK`` (a canceled meeting whose
    agenda was never posted) is kept only when its id is saved already.

    A read whose events are marked ``WHOLE_FEED_MARK`` (a meetings feed),
    with at least one event left after that, is the whole feed: a listing
    of the source dated after today that the read no longer has is removed
    (its agenda was withdrawn or the meeting deleted); today's and earlier
    ones stay, as history, when the feed made them (they have a ``feed_id``
    field, "" for a record without an id). The source's listings from
    before it was a feed (another source type) are removed in that first
    read, so none is listed twice.
    """
    old = [e for e in events if e.get("source_key") == key]
    recent = (today - timedelta(days=WINDOW_BACK)).isoformat()
    candidates = [o for o in old if str(o.get("date", "")) >= recent]
    marks = [(bool(event.pop(SERIES_MARK, False)), event.pop(CONTINUES_MARK, None),
              bool(event.pop(FINAL_ID_MARK, False)), bool(event.pop(KNOWN_ONLY_MARK, False)),
              bool(event.pop(WHOLE_FEED_MARK, False)))
             for event in fresh]
    known = {e.get("id") for e in old}
    kept = [(event, mark) for event, mark in zip(fresh, marks) if not mark[3] or event["id"] in known]
    fresh[:] = [event for event, _ in kept]
    marks = [mark for _, mark in kept]
    # (Decided on what is left: a read with nothing left to list removes
    # nothing.)
    whole = any(mark[4] for mark in marks)

    def listing(event):
        return event.get("title"), event.get("date"), event.get("time")

    by_listing, by_page = {}, {}
    for saved in candidates:
        by_listing.setdefault(listing(saved), []).append(saved["id"])
        if not saved.get("page_pending"):
            by_page.setdefault(saved.get("url"), []).append(saved["id"])
    listings = Counter(listing(event) for event in fresh)
    pages = Counter(event.get("url") for event in fresh)

    def wish(event, series, before, final):
        if final:
            return None
        same = by_listing.get(listing(event), [])
        if listings[listing(event)] == 1 and len(same) == 1:
            return same[0]
        moved = by_listing.get(tuple(before), []) if before else []
        if len(moved) == 1:
            return moved[0]
        page = by_page.get(event.get("url"), []) if event.get("url") and not event.get("page_pending") else []
        if not series and len(page) == 1 and pages[event.get("url")] == 1:
            return page[0]
        return None

    natural = [event["id"] for event in fresh]
    wanted = [wish(event, series, before, final) for event, (series, before, final, _, _) in zip(fresh, marks)]
    asked = Counter(w for w in wanted if w)
    final = [w if w and asked[w] == 1 else n for w, n in zip(wanted, natural)]
    while True:
        holders = Counter(final)
        clash = [i for i, given in enumerate(final) if given != natural[i] and holders[given] > 1]
        if not clash:
            break
        for i in clash:
            final[i] = natural[i]
    for event, given in zip(fresh, final):
        event["id"] = given
    if whole:
        now, have = today.isoformat(), {event["id"] for event in fresh}
        old = [e for e in old if e.get("id") not in have and "feed_id" in e and str(e.get("date", "")) <= now]
    merged = {e["id"]: e for e in old}
    merged.update({e["id"]: e for e in fresh})
    return [e for e in events if e.get("source_key") != key] + list(merged.values())


def worker_command(key, args):
    command = [sys.executable, str(Path(__file__).resolve()), "--worker", key]
    for flag, value in (("--sources", args.sources), ("--site", args.site), ("--data", args.data)):
        if value:
            command += [flag, str(value)]
    return command


# -- the run lock -------------------------------------------------------------

def _alive(pid):
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def _is_collector(pid):
    """True when process ``pid`` on this machine runs collect.py."""
    try:
        with open(f"/proc/{pid}/cmdline", "rb") as handle:
            return b"collect.py" in handle.read()
    except OSError:
        return False


def _children(pid):
    found = []
    for entry in Path("/proc").glob("[0-9]*"):
        try:
            fields = (entry / "stat").read_text().rsplit(")", 1)[1].split()
        except (OSError, IndexError):
            continue
        if fields[1] == str(pid):
            found.append(int(entry.name))
    return found


def _stop_stale(holder, now):
    """Stop a run that holds the lock past every limit. Only a collector
    run on this machine whose record says it started more than LOCK_STALE
    ago, and whose process is still collect.py, is stopped (its readers
    first). Returns True when the lock can be taken now."""
    if not isinstance(holder, dict) or holder.get("host") != socket.gethostname():
        return False
    started = healing.parse(holder.get("started_at"))
    pid = holder.get("pid")
    if not started or not isinstance(pid, int) or pid == os.getpid() or (now - started).total_seconds() < LOCK_STALE:
        return False
    if not _alive(pid) or not _is_collector(pid):
        return False
    print(f"warning: the collector run started {holder.get('started_at')} (pid {pid}) is still running past "
          f"its limit; it is stopped. Its unfinished read counts as an attempt.", file=sys.stderr)
    for child in _children(pid):
        with contextlib.suppress(OSError):
            os.kill(child, signal.SIGKILL)
    with contextlib.suppress(OSError):
        os.kill(pid, signal.SIGTERM)
    deadline = time.monotonic() + 10
    while _alive(pid) and time.monotonic() < deadline:
        time.sleep(0.2)
    if _alive(pid):
        with contextlib.suppress(OSError):
            os.kill(pid, signal.SIGKILL)
    return True


@contextlib.contextmanager
def run_lock(data, now):
    """One collector run per data folder. The lock (``collector.lock``) is
    an flock, which the system releases when its process ends, however it
    ends; the file also says which run holds it and since when."""
    path = data / "collector.lock"
    with path.open("a+") as lock:
        os.chmod(path, 0o600)
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            lock.seek(0)
            try:
                holder = json.loads(lock.read() or "null")
            except ValueError:
                holder = None
            if not _stop_stale(holder, now):
                since = f" (since {holder['started_at']}, pid {holder['pid']})" if isinstance(holder, dict) and \
                    holder.get("started_at") and holder.get("pid") else ""
                raise SystemExit(f"The collector is already running{since}.")
            for _ in range(50):
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    time.sleep(0.2)
            else:
                raise SystemExit("The collector is already running.")
        lock.seek(0)
        lock.truncate()
        lock.write(json.dumps({"pid": os.getpid(), "host": socket.gethostname(), "started_at": healing.iso(now)}))
        lock.flush()
        yield


# -- the run ----------------------------------------------------------------

def worker_runner(args):
    """Each source in its own process with a time limit."""
    def run(key, src, moved):
        try:
            done = subprocess.run(worker_command(key, args), capture_output=True, text=True,
                                  timeout=WORKER_TIMEOUT)
            if done.returncode == 0:
                return json.loads(done.stdout)
        except subprocess.TimeoutExpired:
            return {"events": None, "status": "failed", "trouble": "unreachable",
                    "message": "The source took too long. Listings on hand are kept."}
        except json.JSONDecodeError:
            pass
        return {"events": None, "status": "failed", "trouble": "unreachable",
                "message": "The collector stopped unexpectedly. Listings on hand are kept."}
    return run


def _main_address(src):
    return src.get("url") or src.get("feed") or src.get("api_base") or src.get("site") or ""


def _moves(prior, result, stamp):
    """Where the source's addresses moved for good, kept until it changes."""
    moved = dict(prior.get("moved") or {}) if isinstance(prior.get("moved"), dict) else {}
    for move in result.get("moves") or []:
        if isinstance(move, dict) and move.get("from") and move.get("to"):
            moved[move["from"]] = {"to": move["to"], "query": move.get("query", "exact"), "since": stamp}
    return dict(list(moved.items())[-20:])


def settings_mark(src):
    """A short fingerprint of a source's settings: a change makes it due."""
    import hashlib
    shown = {k: v for k, v in (src or {}).items() if not str(k).startswith("_")}
    return hashlib.sha256(json.dumps(shown, sort_keys=True, default=str).encode()).hexdigest()[:16]


def changed_sources(sources, statuses, settings):
    """Sources read at once although not due: settings changed since the
    last read (a status from before marks were kept counts as unchanged),
    or a local file (``path``) newer than the last read."""
    base = settings["sources_file"].parent if settings.get("sources_file") else ROOT
    out = set()
    for key, src in sources.items():
        status = statuses.get(key) if isinstance(statuses.get(key), dict) else {}
        last = healing.parse(status.get("attempted_at"))
        if not last:
            continue
        if status.get("settings") and status["settings"] != settings_mark(src):
            out.add(key)
        elif isinstance(src, dict) and src.get("path") and source_type(src) in ("json", "meetings"):  # read first
            file = Path(src["path"]) if Path(src["path"]).is_absolute() else base / src["path"]
            try:
                if datetime.fromtimestamp(file.stat().st_mtime, timezone.utc) > last:
                    out.add(key)
            except OSError:
                pass
    return out


def _status_entry(key, src, prior, result, now, settings, args):
    stamp = healing.iso(now)
    entry = {
        "name": src.get("name", key),
        "url": src.get("url", src.get("feed", "")),
        "type": source_type(src),
        "status": result["status"],
        "message": result.get("message", ""),
        "http_statuses": result.get("http_statuses", []),
        "attempted_at": stamp,
        # Keep the time of the last good read when this one failed.
        "checked_at": result.get("checked_at") or prior.get("checked_at"),
        # The server reads each event page of an "enrich" source, at
        # the pace set there (docs/descriptions.md).
        "enrich": enrich_setting(src),
        "settings": settings_mark(src),
    }
    if result.get("trouble"):
        entry["trouble"] = result["trouble"]
    if "listed" in result:
        entry["listed"] = result["listed"]
    hosts = result.get("hosts") or prior.get("hosts")
    if hosts:
        entry["hosts"] = list(hosts)[:10]
    moved = _moves(prior, result, stamp)
    if moved:
        entry["moved"] = moved
        main = _main_address(src)
        base = main.split("?")[0].split("#")[0]
        move = moved.get(main) or (moved.get(base) if (moved.get(base) or {}).get("query") == "keep" else None)
        if move:
            entry["moved_to"] = move["to"]
    sent_on = [r for r in result.get("redirects") or [] if not r.get("followed")]
    if sent_on:
        entry["redirects"] = sent_on[-3:]
    if args.retry_held:  # also lifts a hold the server set while reading event pages
        entry["holds_cleared_at"] = stamp
    elif prior.get("holds_cleared_at"):
        entry["holds_cleared_at"] = prior["holds_cleared_at"]
    if prior.get("healed") and result["status"] != "held":
        entry["healed"] = prior["healed"]
    healing.after_read(entry, prior, result, now, settings["every_hours"], settings["healing"])
    if entry["status"] == "held" and result["status"] != "held":
        flag = entry["flag"]
        entry["message"] = (f"Waiting: the check after the site asked us to slow down gave no usable answer "
                            f"({result.get('message', '').rstrip('.')}). The next check is at {flag['next_try_at']}. "
                            f"{KEPT}")
    return entry


def _close_family(statuses, sources, key, now, heal):
    """A good read on a site closes the other open flags of its family."""
    mine = healing.families(sources.get(key), statuses.get(key))
    for other, status in statuses.items():
        if other == key or other.startswith("_") or not isinstance(status, dict):
            continue
        if healing.open_flag(status, heal) and mine & healing.families(sources.get(other), status):
            status.pop("flag", None)
            status["flag_closed_at"] = healing.iso(now)
            status["message"] = f"Its site answered {key}'s check; read again on its schedule."


def _unfinished(statuses):
    """Reads a killed run left unfinished: the attempt counts (it may have
    reached the site), the listings on hand stay."""
    for key, status in statuses.items():
        if key.startswith("_") or not isinstance(status, dict) or not status.pop("in_progress", None):
            continue
        if isinstance(status.get("flag"), dict) and status["flag"].get("probe_started_at"):
            status["status"] = "held"
            status["message"] = ("The last check did not finish (the collector was stopped). It counts as a "
                                 f"check; the next one is at {status['flag']['next_try_at']}. {KEPT}")
        else:
            status["status"] = "failed"
            status["trouble"] = "unfinished"
            status["message"] = f"The last read did not finish (the collector was stopped). {KEPT}"


def collect(args, settings, sources, clock=None, runner=None):
    """Read every source that is due, one at a time, and save after each.

    ``clock`` gives the time (aware); ``runner(key, src, moved)`` reads one
    source (default: a worker process with a time limit). Both are for
    tests and simulations.
    """
    clock = clock or (lambda: datetime.now(timezone.utc))
    runner = runner or worker_runner(args)
    settings = {"healing": healing.DEFAULTS, "every_hours": healing.EVERY_HOURS, **settings}
    heal, every = settings["healing"], settings["every_hours"]
    data = settings["data"]
    if not data.exists():
        data.mkdir(parents=True, mode=0o700)
        os.chmod(data, 0o700)
    with run_lock(data, clock()):
        events_file, status_file = data / "pipeline-events.json", data / "pipeline-sources.json"
        events = load_json(events_file, [])
        statuses = load_json(status_file, {})
        if not isinstance(statuses, dict) or not isinstance(events, list):
            raise SystemExit(f"{status_file} or {events_file} is not what the collector wrote. Nothing was changed.")
        run = {"started_at": healing.iso(clock()), "pid": os.getpid(), "every_hours": every, "read": []}
        _unfinished(statuses)

        forgotten = set(statuses.get("_forgotten") or [])
        # A source no longer in the sources file: its listing stays as it was
        # (until --forget), but the server stops reading its event pages.
        removed = [key for key, status in statuses.items() if not key.startswith("_") and key not in sources
                   and isinstance(status, dict) and (status.get("enrich") or status.get("in_sources") is not False)]
        for key in removed:
            statuses[key] = {**statuses[key], "enrich": False, "in_sources": False}
        if removed and not args.forget:
            write_json(status_file, statuses)
        if args.forget:
            events = [e for e in events if e.get("source_key") != args.forget]
            statuses.pop(args.forget, None)
            statuses["_forgotten"] = sorted(forgotten | {args.forget})
            write_json(events_file, events)
            write_json(status_file, statuses)
            print(f"{args.forget}: events and status removed")
            return

        began = time.monotonic()
        changed = changed_sources(sources, statuses, settings)
        # A flagged source's check goes first: when its site answers, the
        # other sources of that site are read in the same run.
        order = sorted(sources, key=lambda k: (0 if healing.open_flag(statuses.get(k), heal) else 1,
                                               list(sources).index(k)))
        try:
            for key in order:
                src = sources[key]
                if args.source and key != args.source:
                    continue
                now = clock()
                prior = statuses.get(key) if isinstance(statuses.get(key), dict) else {}
                if healing.step_back(prior, now, heal):
                    statuses[key] = prior
                    print(key, f"back one step toward its normal schedule (level {healing.level_of(prior)})",
                          flush=True)
                action, why, when = healing.Schedule(sources, statuses, now, every, heal, changed).decide(
                    key, explicit=bool(args.source), retry_held=args.retry_held)
                if action == "wait":
                    print(key, f"waiting until {healing.iso(when)}: {why}"
                          + (" (use --retry-held to check now)" if not args.retry_held else ""), flush=True)
                    continue
                if action == "later":
                    if args.verbose:
                        print(key, f"not due until {healing.iso(when)}", flush=True)
                    continue
                if time.monotonic() - began > RUN_DEADLINE:
                    run["deadline_hit"] = True
                    print(key, "left for the next run (this run reached its time limit)", flush=True)
                    continue
                # The attempt is saved BEFORE the read, so a run killed
                # during it never repeats it (nor a check after a flag).
                marked = {**prior, "attempted_at": healing.iso(now), "in_progress": True}
                if action == "probe":
                    healing.probe_started(marked, now, heal)
                statuses[key] = marked
                write_json(status_file, statuses)
                result = runner(key, src, marked.get("moved"))
                fresh = result.pop("events", None)
                done = clock()
                if key in forgotten and fresh is not None:  # collected again: no longer forgotten
                    forgotten.discard(key)
                    statuses["_forgotten"] = sorted(forgotten)
                entry = _status_entry(key, src, prior, result, done, settings, args)
                statuses[key] = entry
                if result["status"] == "ok" and healing.open_flag(prior, heal):
                    _close_family(statuses, sources, key, done, heal)
                if fresh is not None:
                    events = merge_source(events, key, fresh, done.astimezone(ZoneInfo(settings["timezone"])).date())
                    events = dedupe_same_source(events)
                    events = dedupe_cross_source(events)
                if args.keep_past_days:
                    oldest = (done.astimezone(ZoneInfo(settings["timezone"])).date()
                              - timedelta(days=args.keep_past_days)).isoformat()
                    events = [e for e in events if str(e.get("date", "")) >= oldest]
                changed.discard(key)
                run["read"].append(key)
                write_json(events_file, events)
                write_json(status_file, statuses)
                shown = len(fresh) if fresh is not None else "kept"
                extra = f" (waits until {entry['flag']['next_try_at']})" if entry.get("flag") else ""
                print(key, entry["status"], shown, extra, flush=True)
                if args.verbose:
                    for note in result.get("notes", []):
                        print("   ", note, flush=True)
        finally:
            now = clock()
            due = healing.Schedule(sources, statuses, now, every, heal,
                                   changed_sources(sources, statuses, settings)).next_due()
            run.update({"finished_at": healing.iso(now), "next_due_at": healing.iso(due) if due else None})
            write_json(status_file, statuses)
            # How the run went, for the server's schedule and health check.
            write_json(data / "pipeline-run.json", run)


def try_source(args, settings, sources):
    """Run one source in this process and show the result. Writes nothing."""
    key = args.try_key
    if key not in sources:
        raise SystemExit(f'No source "{key}" in {settings["sources_file"]}.')
    src = sources[key]
    status_file = Path(settings["data"]) / "pipeline-sources.json" if settings.get("data") else None
    statuses = load_json(status_file, {}) if status_file and status_file.exists() else {}
    if not args.fixture and isinstance(statuses, dict):
        action, why, when = healing.Schedule(sources, statuses, datetime.now(timezone.utc),
                                             settings.get("every_hours", healing.EVERY_HOURS),
                                             settings.get("healing", healing.DEFAULTS)).decide(key, explicit=True)
        if action == "wait":
            raise SystemExit(f"{key} is waiting until {healing.iso(when)}: {why}. --try sends nothing to its site "
                             f"now. Use --fixture with a saved page, or check it once with "
                             f"--retry-held --source {key} (that counts as its check).")
    moved = (statuses.get(key) or {}).get("moved") if isinstance(statuses, dict) else None
    fetch = FixtureFetcher(src, settings["user_agent"], args.fixture) if args.fixture else None
    result = run_source(key, src, settings, fetch, debug=True, moved=moved)
    events = result.pop("events")
    for event in events or []:
        for mark in COLLECTOR_MARKS:  # for the collector only
            event.pop(mark, None)
    if args.json:
        print(json.dumps(events or [], indent=2, ensure_ascii=False))
        return 0 if events else 1
    for note in result.get("notes", []):
        print(note)
    print(f"status: {result['status']}" + (f" - {result['message']}" if result.get("message") else ""))
    if result.get("http_statuses"):
        print("pages read:", " ".join(map(str, result["http_statuses"])))
    for event in sorted(events or [], key=lambda e: (e["date"], e.get("time", ""))):
        when = (event["date"] + " " + (event.get("time") or "--")).ljust(20)
        print(f"  {when} {event['title'][:60]}" + (f"  @ {event['location'][:40]}" if event.get("location") else ""))
    unreadable = [e for e in events or [] if e.get("time") and e["time"] != "All Day"
                  and not re.fullmatch(r"\d{1,2}:\d{2}(?: [AP]M)?", e["time"])]
    if unreadable:
        print(f"note: {len(unreadable)} event(s) have a time the calendar cannot read, "
              f'for example "{unreadable[0]["time"]}". Use ctx.parse_time or a form like 7:00 PM.')
    print(f"{len(events or [])} events. Nothing was saved.")
    return 0 if events else 1


def main():
    parser = argparse.ArgumentParser(description="Collect calendar events from the configured sources.")
    parser.add_argument("--data", help="data folder (default: CALENDAR_DATA_DIR or ./data)")
    parser.add_argument("--sources", help="sources file (default: CALENDAR_SOURCES_FILE or config/sources.json)")
    parser.add_argument("--site", help="site config (default: CALENDAR_SITE_CONFIG or config/site.json)")
    parser.add_argument("--source", metavar="KEY", help="collect only this source")
    parser.add_argument("--retry-held", action="store_true",
                        help="check sources that wait after a site asked us to slow down now (once each)")
    parser.add_argument("--every", type=float, metavar="HOURS",
                        help="the normal interval between two reads of a source (default: "
                             "CALENDAR_COLLECT_EVERY_HOURS or 6)")
    parser.add_argument("--forget", metavar="KEY", help="delete a source's events and status")
    parser.add_argument("--keep-past-days", type=int, default=400,
                        help="drop events older than this many days (default 400, 0 keeps all)")
    parser.add_argument("--try", dest="try_key", metavar="KEY", help="run one source and print the result; save nothing")
    parser.add_argument("--fixture", metavar="FILE", help="with --try: read this saved page instead of the network")
    parser.add_argument("--json", action="store_true", help="with --try: print the events as JSON")
    parser.add_argument("--check", action="store_true", help="check sources.json and exit")
    parser.add_argument("--list", action="store_true", help="list the adapter types and exit")
    parser.add_argument("--verbose", action="store_true", help="show each adapter's notes")
    parser.add_argument("--worker", metavar="KEY", help=argparse.SUPPRESS)
    args = parser.parse_args()

    with contextlib.redirect_stdout(sys.stderr):  # plugins may print while loading
        load_adapters()
    if PLUGIN_ERRORS and not args.worker:
        for line in PLUGIN_ERRORS:
            print("warning: plugin not loaded:", line, file=sys.stderr)
    if not args.worker:
        for kind, file in REPLACED:
            print(f'warning: plugin {file} replaces the built-in type "{kind}"', file=sys.stderr)
    if args.list:
        for name in sorted(ADAPTERS):
            summary = (ADAPTERS[name].__doc__ or "").strip().split("\n\n")[0]
            print(f"{name:16} {' '.join(summary.split())}")
        return 0

    settings = load_settings(args)
    try:
        ZoneInfo(settings["timezone"])
    except Exception:
        raise SystemExit(f'Unknown time zone "{settings["timezone"]}".')
    sources = load_sources(settings)

    if args.worker:
        try:
            status = json.loads((settings["data"] / "pipeline-sources.json").read_text(encoding="utf-8"))
            moved = (status.get(args.worker) or {}).get("moved")
        except (OSError, ValueError, AttributeError):
            moved = None
        try:
            result = run_source(args.worker, sources[args.worker], settings, moved=moved)
        except Exception:
            result = {"events": None, "status": "failed",
                      "message": "The collector hit an error. Listings on hand are kept."}
        print(json.dumps(result))
        return 0

    found = problems(sources) + settings["site_problems"] + [f"plugin not loaded: {line}" for line in PLUGIN_ERRORS]
    if args.check:
        for line in found:
            print(line)
        print(f"{len(sources)} sources, {len(found)} problem(s). File: {settings['sources_file']}")
        return 1 if found else 0
    for line in found:
        print("warning:", line, file=sys.stderr)
    if args.try_key:
        return try_source(args, settings, sources)
    collect(args, settings, sources)
    return 0


if __name__ == "__main__":
    sys.exit(main())
