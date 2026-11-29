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
* A site that answers 401, 403 or 429 is put on hold and is not tried again
  until someone runs ``--retry-held``.
* Each source runs in its own process with a time limit, so one slow or
  broken site cannot stall the rest.
"""
import argparse
import contextlib
import fcntl
import io
import json
import os
import re
import subprocess
import sys
import traceback
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))

from fetchers import FetchProviderError, Fetcher, Page  # noqa: E402
from eventmodel import unique_ids  # noqa: E402
from registry import (ADAPTERS, HOLD_STATUSES, PLUGIN_ERRORS, REQUIRES,  # noqa: E402
                      Context, load_adapters, source_type)

WORKER_TIMEOUT = 180  # seconds per source
WINDOW_BACK, WINDOW_AHEAD = 2, 365  # days of events kept from a fresh read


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
    return {
        "timezone": os.environ.get("CALENDAR_TIMEZONE") or site.get("timezone") or system_timezone(),
        "user_agent": (os.environ.get("CALENDAR_USER_AGENT") or site.get("user_agent")
                       or f"CommunityCalendar/1.0 (+{base_url}/calendar)"),
        "sources_file": sources_file,
        "data": Path(args.data or os.environ.get("CALENDAR_DATA_DIR") or ROOT / "data"),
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


def run_source(key, src, settings, fetch=None, debug=False):
    """Run one source. Returns ``{"events": [...] or None, "status": ...}``.

    ``events`` is None whenever the result should not replace what the
    calendar already has.
    """
    tz = ZoneInfo(settings["timezone"])
    kind = source_type(src)
    if kind not in ADAPTERS:
        return {"events": None, "status": "failed", "message": f'Unknown source type "{kind}".'}
    base_dir = settings["sources_file"].parent if settings["sources_file"] else ROOT
    try:
        ctx = Context(key, src, tz, settings["user_agent"], base_dir, fetch)
    except ValueError as error:
        return {"events": None, "status": "failed", "message": str(error)}
    result = {"notes": ctx.notes}
    printed = io.StringIO()  # anything an adapter prints becomes a note
    try:
        with contextlib.redirect_stdout(printed), contextlib.redirect_stderr(printed):
            events = ADAPTERS[kind](ctx)
    except FetchProviderError as error:
        ctx.notes.extend(printed.getvalue().splitlines())
        return {**result, "events": None, "status": "failed", "message": str(error),
                "http_statuses": ctx.statuses}
    except Exception:
        ctx.notes.extend(printed.getvalue().splitlines())
        if debug:
            ctx.notes.append(traceback.format_exc())
        held = any(status in HOLD_STATUSES for status in ctx.statuses)
        return {**result, "events": None, "status": "held" if held else "failed",
                "message": ("The source refused access. Listings on hand are kept and it will not be "
                            "retried automatically." if held else
                            "The source could not be read. Listings on hand are kept."),
                "http_statuses": ctx.statuses}
    ctx.notes.extend(printed.getvalue().splitlines())
    result["http_statuses"] = ctx.statuses
    if events is None:
        return {**result, "events": None, "status": "manual-refresh-required",
                "message": "Not collected automatically. An organizer update or a supported feed is needed."}
    if not events or any(status != 200 for status in ctx.statuses):
        return {**result, "events": None, "status": "held",
                "message": "The source did not return a complete, usable result. Listings on hand are kept."}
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
    return {**result, "events": unique_ids(kept),
            "status": "ok" if live else "manual-refresh-required",
            "checked_at": (checked or datetime.now(timezone.utc).isoformat()) if live else None}


# -- everything -------------------------------------------------------------

def write_json(path, data):
    scratch = path.with_suffix(".tmp")
    scratch.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    os.chmod(scratch, 0o600)
    scratch.replace(path)


def worker_command(key, args):
    command = [sys.executable, str(Path(__file__).resolve()), "--worker", key]
    for flag, value in (("--sources", args.sources), ("--site", args.site), ("--data", args.data)):
        if value:
            command += [flag, str(value)]
    return command


def collect(args, settings, sources):
    data = settings["data"]
    if not data.exists():
        data.mkdir(parents=True, mode=0o700)
        os.chmod(data, 0o700)
    with (data / "collector.lock").open("w") as lock:
        os.chmod(lock.name, 0o600)
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("The collector is already running.")
        events_file, status_file = data / "pipeline-events.json", data / "pipeline-sources.json"
        events = json.loads(events_file.read_text(encoding="utf-8")) if events_file.exists() else []
        statuses = json.loads(status_file.read_text(encoding="utf-8")) if status_file.exists() else {}

        forgotten = set(statuses.get("_forgotten") or [])
        if args.forget:
            events = [e for e in events if e.get("source_key") != args.forget]
            statuses.pop(args.forget, None)
            statuses["_forgotten"] = sorted(forgotten | {args.forget})
            write_json(events_file, events)
            write_json(status_file, statuses)
            print(f"{args.forget}: events and status removed")
            return

        for key, src in sources.items():
            if args.source and key != args.source:
                continue
            prior = statuses.get(key, {})
            on_hold = any(s in HOLD_STATUSES for s in prior.get("http_statuses", []))
            if on_hold and not args.retry_held:
                print(key, "on hold (use --retry-held to try again)", flush=True)
                continue
            try:
                done = subprocess.run(worker_command(key, args), capture_output=True, text=True,
                                      timeout=WORKER_TIMEOUT)
                result = json.loads(done.stdout) if done.returncode == 0 else {
                    "events": None, "status": "failed",
                    "message": "The collector stopped unexpectedly. Listings on hand are kept."}
            except subprocess.TimeoutExpired:
                result = {"events": None, "status": "failed",
                          "message": "The source took too long. Listings on hand are kept."}
            except json.JSONDecodeError:
                result = {"events": None, "status": "failed",
                          "message": "The collector stopped unexpectedly. Listings on hand are kept."}
            fresh = result.pop("events")
            if key in forgotten and fresh is not None:  # collected again: no longer forgotten
                forgotten.discard(key)
                statuses["_forgotten"] = sorted(forgotten)
            statuses[key] = {
                "name": src.get("name", key),
                "url": src.get("url", src.get("feed", "")),
                "type": source_type(src),
                "status": result["status"],
                "message": result.get("message", ""),
                "http_statuses": result.get("http_statuses", []),
                "attempted_at": datetime.now(timezone.utc).isoformat(),
                # Keep the time of the last good read when this one failed.
                "checked_at": result.get("checked_at") or prior.get("checked_at"),
                # The server reads each event page of an "enrich" source.
                "enrich": src.get("enrich") is True,
            }
            if args.retry_held:  # also lifts a hold the server set while reading event pages
                statuses[key]["holds_cleared_at"] = statuses[key]["attempted_at"]
            elif prior.get("holds_cleared_at"):
                statuses[key]["holds_cleared_at"] = prior["holds_cleared_at"]
            if fresh is not None:
                old = [e for e in events if e.get("source_key") == key]
                # An event keeps its id when its page stays the same and only
                # the title or date changed, so followers hear about the change.
                # A past event is left alone: a "next meeting" page that is reused
                # for every meeting must not rewrite the one that already happened.
                recent = (datetime.now(ZoneInfo(settings["timezone"])).date()
                          - timedelta(days=WINDOW_BACK)).isoformat()
                for event in fresh:
                    same_page = [o for o in old if event.get("url") and o.get("url") == event["url"]
                                 and str(o.get("date", "")) >= recent]
                    if len(same_page) == 1 and sum(n.get("url") == event["url"] for n in fresh) == 1:
                        event["id"] = same_page[0]["id"]
                merged = {e["id"]: e for e in old}
                merged.update({e["id"]: e for e in fresh})
                events = [e for e in events if e.get("source_key") != key] + list(merged.values())
            if args.keep_past_days:
                oldest = (datetime.now(ZoneInfo(settings["timezone"])).date()
                          - timedelta(days=args.keep_past_days)).isoformat()
                events = [e for e in events if str(e.get("date", "")) >= oldest]
            write_json(events_file, events)
            write_json(status_file, statuses)
            print(key, statuses[key]["status"], len(fresh) if fresh is not None else "kept", flush=True)
            if args.verbose:
                for note in result.get("notes", []):
                    print("   ", note, flush=True)


def try_source(args, settings, sources):
    """Run one source in this process and show the result. Writes nothing."""
    key = args.try_key
    if key not in sources:
        raise SystemExit(f'No source "{key}" in {settings["sources_file"]}.')
    src = sources[key]
    fetch = FixtureFetcher(src, settings["user_agent"], args.fixture) if args.fixture else None
    result = run_source(key, src, settings, fetch, debug=True)
    events = result.pop("events")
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
    parser.add_argument("--retry-held", action="store_true", help="also try sources that are on hold")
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
            result = run_source(args.worker, sources[args.worker], settings)
        except Exception:
            result = {"events": None, "status": "failed",
                      "message": "The collector hit an error. Listings on hand are kept."}
        print(json.dumps(result))
        return 0

    found = problems(sources) + [f"plugin not loaded: {line}" for line in PLUGIN_ERRORS]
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
