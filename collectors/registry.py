"""Adapter registry and the context every adapter receives.

An adapter is a function that takes a ``Context`` and returns a list of
events. Register it under the name used as ``"type"`` in sources.json:

    from registry import adapter

    @adapter("my_site")
    def my_site(ctx):
        page = ctx.get(ctx.src["url"])
        ...
        return [ctx.event(title, date="2026-12-05", time="7:00 PM", url=link)]

docs/writing-a-parser.md walks through a complete one.
"""
import importlib
import importlib.util
import os
import re
import sys
from datetime import datetime
from pathlib import Path

import eventmodel
from fetchers import make_fetcher

ADAPTERS = {}
REQUIRES = {}  # adapter name -> settings a source of that type must have
PLUGIN_ERRORS = []  # plugin files that could not be loaded

# A site that answers with one of these has asked us to stop.
HOLD_STATUSES = (401, 403, 429)


class SourceHold(RuntimeError):
    """The organizer's site refused access. No further requests are made."""


def adapter(name, requires=()):
    """Decorator: register ``fn`` as the adapter for sources of this type.

    ``requires`` lists settings the source must have, e.g. ``("url",)``, so
    that ``collect.py --check`` can point out a missing one.
    """
    def register(fn):
        ADAPTERS[name] = fn
        REQUIRES[name] = tuple(requires)
        return fn
    return register


def source_type(src):
    """The adapter name for a source: its ``type`` (``manual`` when absent)."""
    return src.get("type") or "manual"


class Context:
    """Everything an adapter needs for one source.

    key        the source's key in sources.json
    src        the source's settings (a dict; add any option you like)
    tz         the site's time zone (``zoneinfo.ZoneInfo``)
    base_dir   folder of sources.json, for relative paths
    fetch      the fetcher chosen for this source (see fetchers.py)
    """

    def __init__(self, key, src, tz, user_agent, base_dir, fetch=None):
        self.key = key
        self.src = src
        self.tz = tz
        self.user_agent = user_agent
        self.base_dir = Path(base_dir)
        self.fetch = fetch or make_fetcher(src, user_agent)
        self.checked = False
        self.checked_time = None
        self.refused = False
        self.notes = []
        self.statuses = []  # HTTP status of every page read, in order

    # -- time ---------------------------------------------------------------
    def now(self):
        """Current time in the site's time zone (aware)."""
        return datetime.now(self.tz)

    def local_now(self):
        """Current wall-clock time in the site's time zone (naive)."""
        return self.now().replace(tzinfo=None)

    def today(self):
        return self.now().date()

    # -- fetching -----------------------------------------------------------
    def get(self, url, **kwargs):
        """GET a page through this source's fetcher.

        Returns a response with ``status_code``, ``ok``, ``text``, ``json()``
        and ``raise_for_status()``. Timeouts are capped at 20 seconds. Pass
        ``optional=True`` for a page the result can do without. After
        a 401, 403 or 429 the source is put on hold and ``SourceHold`` is
        raised: do not catch it to try again.
        """
        return self._request(self.fetch.get, url, kwargs)

    def post(self, url, **kwargs):
        return self._request(self.fetch.post, url, kwargs)

    def _request(self, call, url, kwargs):
        if self.refused:
            raise SourceHold("Source access hold; no retries.")
        # optional=True: a page the result does not depend on (extra detail,
        # a second month). Its failure does not discard the source's result.
        optional = kwargs.pop("optional", False)
        kwargs["timeout"] = min(kwargs.get("timeout", 15), 20)
        reply = call(url, **kwargs)
        if reply.status_code in HOLD_STATUSES:
            self.refused = True
            self.record_status(reply.status_code)
            raise SourceHold("Source returned an access restriction.")
        if optional and reply.status_code != 200:
            self.log(f"optional page answered HTTP {reply.status_code}: {url}")
        else:
            self.record_status(reply.status_code)
        return reply

    def record_status(self, status):
        """Note the HTTP status of a page read outside ``get``/``post``."""
        self.statuses.append(int(status))

    # -- building events ----------------------------------------------------
    def event(self, title, **fields):
        """Build an event from clean values. See ``eventmodel.make_event``."""
        return eventmodel.make_event(self.key, self.src, title, **fields)

    def from_record(self, record, mapping=None):
        """Build an event from somebody else's record, or ``None``.

        See ``eventmodel.from_record`` for the spellings it understands.
        """
        return eventmodel.from_record(self.key, self.src, record, self.tz,
                                      mapping if mapping is not None else self.src.get("map"))

    def parse_date(self, text):
        """Read a date written almost any way; returns ``YYYY-MM-DD`` or "".

        ``"March 5, 2027"``, ``"3/5/2027"``, ``"Sat, Mar 5"``. When the text
        has no year, the year is chosen so that the date falls between two
        months ago and ten months ahead: a list of upcoming events printed
        "Dec 30" on January 3 means last week, not next December.
        """
        date, _ = eventmodel.parse_moment(text, self.tz)
        if not date:
            return ""
        if re.search(r"\b(?:19|20)\d{2}\b|\b\d{1,2}/\d{1,2}/\d{2}\b", str(text)):
            return date
        today = self.today()
        month, day = int(date[5:7]), int(date[8:10])
        for year in (today.year - 1, today.year, today.year + 1):
            try:
                candidate = today.replace(year=year, month=month, day=day)
            except ValueError:  # February 29 in a year that has none
                continue
            if -60 <= (candidate - today).days < 305:
                return candidate.isoformat()
        return ""

    def parse_time(self, text):
        """Read ``"7-9 pm"`` or ``"7:30 PM"``; returns ``(start, end)``."""
        return eventmodel.split_times(text)

    # -- reporting ----------------------------------------------------------
    def mark_checked(self, when=None):
        """Say that live data was read without an HTTP request (a local file
        or a command), so the source counts as checked. ``when`` is the time
        the data was produced, if it is older than now (a file's age)."""
        self.checked = True
        self.checked_time = when

    def log(self, message):
        """Progress note, shown by ``collect.py --try`` and ``--verbose``."""
        self.notes.append(str(message))


def load_adapters(extra_dirs=()):
    """Import the built-in adapters, then any plugin modules.

    Plugins are ``*.py`` files in ``collectors/plugins/`` and in each folder
    listed in the ``CALENDAR_PLUGINS`` environment variable (separated like
    ``PATH``). A plugin registers adapters with ``@adapter("name")``.
    """
    importlib.import_module("adapters")
    here = Path(__file__).resolve().parent
    folders = [here / "plugins", *map(Path, extra_dirs)]
    folders += [Path(p) for p in os.environ.get("CALENDAR_PLUGINS", "").split(os.pathsep) if p]
    for folder in folders:
        if not folder.is_dir():
            continue
        for file in sorted(folder.glob("*.py")):
            if file.name.startswith("_"):
                continue
            name = "calendar_plugin_" + file.stem
            if name in sys.modules:
                continue
            try:
                spec = importlib.util.spec_from_file_location(name, file)
                module = importlib.util.module_from_spec(spec)
                sys.modules[name] = module
                spec.loader.exec_module(module)
            except Exception as error:  # one broken plugin must not stop the rest
                sys.modules.pop(name, None)
                PLUGIN_ERRORS.append(f"{file}: {type(error).__name__}: {error}")
    return ADAPTERS
