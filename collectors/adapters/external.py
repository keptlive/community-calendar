"""Bring your own scraper: JSON documents, local commands, and Firecrawl.

All three accept loosely shaped records (see ``eventmodel.from_record``), so
the output of most scraping tools can be used as it is.
"""
import json
import os
import re
import shlex
import subprocess
from datetime import datetime, timezone
from pathlib import Path

from fetchers import FirecrawlFetcher
from registry import HOLD_STATUSES, SourceHold, adapter
from eventmodel import dig

MAX_BYTES = 10 * 1024 * 1024


def _expand(value):
    """Replace ``${NAME}`` with the environment variable, for secrets."""
    def lookup(match):
        if not os.environ.get(match.group(1)):
            # Sending an empty key would look like a refusal by the other side.
            raise ValueError(f"Environment variable {match.group(1)} is not set.")
        return os.environ[match.group(1)]
    return re.sub(r"\$\{(\w+)\}", lookup, str(value))


def _records(document, src):
    """Find the list of records in a JSON document."""
    if src.get("events_path"):
        document = dig(document, src["events_path"])
    elif isinstance(document, dict):
        for key in ("events", "items", "data", "results"):
            if isinstance(document.get(key), list):
                document = document[key]
                break
    if not isinstance(document, list):
        raise ValueError("No list of events found. Set events_path.")
    return document


def _events(ctx, document):
    records = _records(document, ctx.src)
    if not records:
        ctx.nothing_listed()  # a well-formed, empty list
    events = [event for event in (ctx.from_record(r) for r in records) if event]
    ctx.log(f"{len(events)} events from {len(records)} records")
    return events


@adapter("json")
def json_source(ctx):
    """A JSON document of events, from a URL or a local file.

    Settings: ``feed`` (URL) or ``path`` (file, relative to sources.json);
    ``events_path`` if the list is nested (``"data.items"``); ``map`` when
    field names differ (``{"title": "headline", "start": "when.begin"}``);
    ``headers`` for the request, where ``${NAME}`` reads an environment
    variable so keys stay out of the file.

    A scraper that runs on its own schedule can simply write a file and
    point ``path`` at it.
    """
    src = ctx.src
    if src.get("path"):
        file = Path(src["path"])
        file = file if file.is_absolute() else ctx.base_dir / file
        if file.stat().st_size > MAX_BYTES:
            raise ValueError("File is larger than 10 MB.")
        # The data is as fresh as the file, not as this run.
        ctx.mark_checked(datetime.fromtimestamp(file.stat().st_mtime, timezone.utc))
        return _events(ctx, json.loads(file.read_text(encoding="utf-8")))
    headers = {name: _expand(value) for name, value in (src.get("headers") or {}).items()}
    # With keys in the headers, do not follow a redirect to another address.
    reply = ctx.get(src["feed"], timeout=20, headers=headers, allow_redirects=not headers)
    reply.raise_for_status()
    if len(reply.text) > MAX_BYTES:
        raise ValueError("Document is larger than 10 MB.")
    return _events(ctx, reply.json())


@adapter("command", requires=("command",))
def command(ctx):
    """Run a program that prints events as JSON on standard output.

    Use this for anything the built-in adapters cannot do: a Playwright or
    Scrapy script, an API client, a tool in another language.

    Settings: ``command`` as a list (``["python3", "scrapers/town.py"]``) or
    a string; ``timeout`` seconds (default 120, at most 170); ``map`` and
    ``events_path`` as for ``json``. The program runs in the folder of
    sources.json, without a shell, and receives CALENDAR_SOURCE_KEY,
    CALENDAR_SOURCE_NAME, CALENDAR_SOURCE_URL, CALENDAR_TIMEZONE and
    CALENDAR_USER_AGENT in its environment. A non-zero exit status means
    failure; the calendar then keeps what it had.
    """
    src = ctx.src
    argv = src["command"]
    argv = shlex.split(argv) if isinstance(argv, str) else [str(part) for part in argv]
    env = {**os.environ,
           "CALENDAR_SOURCE_KEY": ctx.key,
           "CALENDAR_SOURCE_NAME": src.get("name", ""),
           "CALENDAR_SOURCE_URL": src.get("url", ""),
           "CALENDAR_TIMEZONE": str(ctx.tz),
           "CALENDAR_USER_AGENT": ctx.user_agent}
    done = subprocess.run(
        argv, cwd=ctx.base_dir, env=env, capture_output=True,
        timeout=min(int(src.get("timeout", 120)), 170))
    if done.returncode != 0:
        tail = done.stderr.decode("utf-8", "replace").strip().splitlines()[-1:] or [""]
        raise RuntimeError(f"Command exited with status {done.returncode}. {tail[0][:200]}")
    if len(done.stdout) > MAX_BYTES:
        raise ValueError("Command printed more than 10 MB.")
    ctx.mark_checked()
    return _events(ctx, json.loads(done.stdout.decode("utf-8")))


# What Firecrawl is asked to return. Kept small on purpose: fields the page
# does not state stay empty.
EVENT_LIST_SCHEMA = {
    "type": "object",
    "properties": {
        "events": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "title": {"type": "string"},
                    "date": {"type": "string", "description": "Start date as YYYY-MM-DD"},
                    "time": {"type": "string", "description": "Start time as printed, e.g. 7:00 PM. Empty if not stated."},
                    "end_time": {"type": "string", "description": "End time as printed. Empty if not stated."},
                    "location": {"type": "string", "description": "Venue and address as printed. Empty if not stated."},
                    "description": {"type": "string", "description": "One or two sentences copied from the page."},
                    "url": {"type": "string", "description": "Link to this event's own page, if any."},
                    "cost": {"type": "string", "description": "Price as printed, or Free. Empty if not stated."},
                },
                "required": ["title", "date"],
            },
        },
    },
    "required": ["events"],
}


@adapter("firecrawl")
def firecrawl(ctx):
    """Let Firecrawl read a calendar page and return its events.

    For pages with no feed and no stable markup. Firecrawl renders the page
    and a language model fills the schema above, so results can contain
    mistakes: keep ``url`` pointing at the organizer's page, and prefer a
    feed or a markup adapter when the site has one.

    Settings: ``url``, or ``urls`` for several pages; ``prompt`` for extra
    guidance ("Only list events at the Main Street branch"); ``firecrawl``
    options as described in fetchers.py. Needs FIRECRAWL_API_KEY for
    regular use. JSON extraction costs more Firecrawl credits than a plain
    page fetch.
    """
    src = ctx.src
    client = ctx.fetch if isinstance(ctx.fetch, FirecrawlFetcher) else FirecrawlFetcher(src, ctx.user_agent)
    prompt = (
        f"List the events on this page. Today is {ctx.today().isoformat()}. "
        "Copy titles, times, places and prices exactly as printed. "
        "If a date has no year, use its next occurrence on or after today. "
        "Leave a field empty when the page does not state it. Do not invent events. "
        + str(src.get("prompt", ""))).strip()
    pages = src.get("urls") or [src["url"]]
    pages = [pages] if isinstance(pages, str) else list(pages)
    events = []
    for page in pages[:10]:
        data = client.scrape(page, [{"type": "json", "schema": EVENT_LIST_SCHEMA, "prompt": prompt}])
        status = int((data.get("metadata") or {}).get("statusCode") or 200)
        ctx.record_status(status)
        if status in HOLD_STATUSES:
            raise SourceHold("Source returned an access restriction.")
        if status != 200:
            raise RuntimeError(f"The page answered HTTP {status}.")
        found = (data.get("json") or {}).get("events")
        if not isinstance(found, list):
            raise ValueError("Firecrawl returned no event list.")
        for record in found:
            event = ctx.from_record(record)
            if event:
                if not record.get("url"):
                    event["url"] = page
                events.append(event)
    ctx.log(f"Firecrawl: {len(events)} events from {len(pages[:10])} page(s)")
    return events
