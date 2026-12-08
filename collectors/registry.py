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
from urllib.parse import urlsplit, urlunsplit

import eventmodel
import sites
from fetchers import make_fetcher

ADAPTERS = {}
REQUIRES = {}  # adapter name -> settings a source of that type must have
PLUGIN_ERRORS = []  # plugin files that could not be loaded
REPLACED = []  # (type, plugin file): a plugin that took a built-in type's name
BUILTIN = {}  # the built-in types (adapters/), as first loaded

# A site that answers with one of these has asked us to stop.
HOLD_STATUSES = (401, 403, 429)


class SourceHold(RuntimeError):
    """The organizer's site refused access. No further requests are made."""


class Unexpected(ValueError):
    """The site answered, but not with what the reader expects (the markup
    changed, an error page with status 200, a cut-off reply, a move to
    another site). Listings on hand are kept; the source is tried again on
    its normal schedule and, after three days of this, needs a person."""


# A page that says plainly that nothing is listed (an off-season venue).
_NOTHING_LISTED = re.compile(
    r"\bthere are (?:currently )?no (?:upcoming |scheduled )?events\b|"
    r"\bno (?:upcoming |current |scheduled )?events? (?:found|scheduled|listed|to (?:display|show)|at this time|"
    r"(?:are |is )?(?:currently )?(?:scheduled|listed|available|planned))\b|"
    r"\bno upcoming events\b|>\s*no (?:upcoming )?events\.?\s*<", re.I)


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

    def __init__(self, key, src, tz, user_agent, base_dir, fetch=None, moved=None, lookup=None):
        self.key = key
        self.src = src
        self.tz = tz
        self.user_agent = user_agent
        self.base_dir = Path(base_dir)
        self.fetch = fetch or make_fetcher(src, user_agent)
        self.checked = False
        self.checked_time = None
        self.refused = False
        self.flag = None  # the refusal that stopped this read (for the collector)
        self.empty_ok = False  # the adapter saw a well-formed reply that lists nothing
        self.notes = []
        self.warnings = []  # problems in the data the site's owner should see
        self.statuses = []  # HTTP status of every page read, in order
        # Redirects met: {"from", "to", "status", "followed", "why"}; moves
        # found (permanent redirects followed to a good answer), and the
        # moves remembered from earlier reads ({address: {"to", "query"}}).
        self.redirects = []
        self.moves = []
        self.moved = dict(moved or {})
        self.not_followed = None  # a needed page sent elsewhere: why
        self.hosts = []  # every host asked, in order
        self.lookup = lookup or sites.resolve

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
        a 401, 403 or 429, or a bot-check page, the source is put on hold
        and ``SourceHold`` is raised: do not catch it to try again.

        Redirects are followed here, not by the fetcher: within the same
        site family, to public https addresses, at most three (see
        ``sites.redirect_target``). A permanent move is remembered and
        asked directly from then on. A redirect elsewhere is not followed:
        the reply is the redirect itself, and the source's status says
        where it was sent. ``allow_redirects=False`` follows none.
        """
        return self._request(self.fetch.get, url, kwargs)

    def post(self, url, **kwargs):
        """POST through the fetcher. A redirect is never followed (the form
        would have to be sent again somewhere else)."""
        kwargs["allow_redirects"] = False
        return self._request(self.fetch.post, url, kwargs)

    def _request(self, call, url, kwargs):
        if self.refused:
            raise SourceHold("Source access hold; no retries.")
        # optional=True: a page the result does not depend on (extra detail,
        # a second month). Its failure does not discard the source's result.
        optional = kwargs.pop("optional", False)
        follow = kwargs.pop("allow_redirects", True)
        kwargs["timeout"] = min(kwargs.get("timeout", 15), 20)
        current, chain = self._moved_to(url), []
        while True:
            reply = call(current, allow_redirects=False, **kwargs)
            host = sites.host_of(current)
            if host and host not in self.hosts:
                self.hosts.append(host)
            status = int(reply.status_code)
            if status in HOLD_STATUSES:
                self._refused(status, current, reply)
            if status not in sites.REDIRECTS:
                break
            location = _header(reply, "location")
            if not follow:
                target, why = None, "the request carries keys or a form, so it is not sent on"
            elif len(chain) >= sites.MAX_HOPS:
                target, why = None, "too many redirects"
            else:
                target, why = sites.redirect_target(current, location, self.lookup)
            self.redirects.append({"from": current, "to": target or _joined(current, location), "status": status,
                                   "followed": bool(target), **({"why": why} if why else {})})
            if not target:
                if not optional:
                    self.not_followed = (f"{current} answered HTTP {status} (moved) and {why}" if location or why
                                         else f"{current} answered HTTP {status}")
                break
            chain.append((current, target, status))
            current = target
        if status == 200:
            sign = sites.challenge_of(_headers(reply), getattr(reply, "text", ""))
            if sign:  # read like a 403
                self._refused(403, current, reply, challenge=sign)
        if optional and status != 200:
            self.log(f"optional page answered HTTP {status}: {url}")
        else:
            self.record_status(status)
        if status == 200 and chain:
            self._remember(url, chain)
        return reply

    def _refused(self, status, url, reply, challenge=None):
        """The site asked us to stop or slow down: no further request."""
        self.refused = True
        self.record_status(status)
        host = sites.host_of(url)
        retry = sites.retry_after_seconds(_header(reply, "retry-after")) if status == 429 else None
        self.flag = {"http_status": status, "url": url, "host": host, "family": sites.family_of(host),
                     **({"challenge": challenge} if challenge else {}),
                     **({"retry_after": retry} if retry else {})}
        raise SourceHold("The site answered with a bot check." if challenge else
                         "Source returned an access restriction.")

    def _moved_to(self, url):
        """Where an address moved for good, as an earlier read found."""
        move = self.moved.get(url)
        if isinstance(move, dict) and move.get("to"):
            return move["to"]
        try:
            parts = urlsplit(url)
        except ValueError:
            return url
        base = urlunsplit((parts.scheme, parts.netloc, parts.path, "", ""))
        move = self.moved.get(base)
        if isinstance(move, dict) and move.get("to") and move.get("query") == "keep":
            return move["to"] + ("?" + parts.query if parts.query else "")
        return url

    def _remember(self, url, chain):
        """A permanent redirect (301, 308) at the start of a chain that ended
        in a good answer: the address moved, and is asked there next time."""
        target = None
        for _, to, status in chain:
            if status not in sites.PERMANENT:
                break
            target = to
        if not target:
            return
        before, after = urlsplit(url), urlsplit(target)
        if before.query == after.query:  # the move keeps any query: one entry for the page
            key = urlunsplit((before.scheme, before.netloc, before.path, "", ""))
            to = urlunsplit((after.scheme, after.netloc, after.path, "", ""))
            self.moves.append({"from": key, "to": to, "query": "keep"})
        else:
            self.moves.append({"from": url, "to": target, "query": "exact"})

    def record_status(self, status):
        """Note the HTTP status of a page read outside ``get``/``post``."""
        self.statuses.append(int(status))

    # -- an empty answer ----------------------------------------------------
    def nothing_listed(self):
        """Say that the reply was what the reader expects and simply lists
        nothing right now (an off-season venue): an empty result is then a
        good read. Without this, an empty result means the reply was not
        what the reader expects (the page may have changed)."""
        self.empty_ok = True

    @staticmethod
    def page_says_nothing_listed(html):
        """True for a whole HTML page (it ends with ``</html>``) that says
        plainly that no events are listed ("There are no upcoming events",
        "No events found")."""
        text = str(html or "")
        return bool(re.search(r"</html\s*>\s*\Z", text[-4096:], re.I)) and bool(_NOTHING_LISTED.search(text))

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

    def warn(self, message):
        """A problem in the source's data (two meetings with one id): the
        read still counts, and the source's status message says it."""
        self.warnings.append(str(message))
        self.notes.append(str(message))


def _headers(reply):
    headers = getattr(reply, "headers", None)
    return headers if headers is not None else {}


def _header(reply, name):
    """A response header, whatever its case."""
    for key, value in _headers(reply).items():
        if str(key).lower() == name:
            return value
    return None


def _joined(current, location):
    from urllib.parse import urljoin
    try:
        return urljoin(current, str(location or ""))
    except ValueError:
        return str(location or "")


def load_adapters(extra_dirs=()):
    """Import the built-in adapters, then any plugin modules.

    Plugins are ``*.py`` files in ``collectors/plugins/`` and in each folder
    listed in the ``CALENDAR_PLUGINS`` environment variable (separated like
    ``PATH``). A plugin registers adapters with ``@adapter("name")``.
    """
    importlib.import_module("adapters")
    BUILTIN.update({k: v for k, v in ADAPTERS.items() if v.__module__.startswith("adapters")})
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
            before = {kind: ADAPTERS.get(kind) for kind in BUILTIN}
            try:
                spec = importlib.util.spec_from_file_location(name, file)
                module = importlib.util.module_from_spec(spec)
                sys.modules[name] = module
                spec.loader.exec_module(module)
            except Exception as error:  # one broken plugin must not stop the rest
                sys.modules.pop(name, None)
                PLUGIN_ERRORS.append(f"{file}: {type(error).__name__}: {error}")
            # A plugin may keep a built-in type's name: it then replaces the
            # built-in type, and --list and --check say so.
            REPLACED.extend((kind, str(file)) for kind, fn in before.items() if ADAPTERS.get(kind) is not fn)
    return ADAPTERS
