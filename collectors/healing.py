"""How a source heals: when it is read, how long it waits after a site asked
us to slow down, and how it comes back on a lighter schedule.

Everything here is decided from the saved status of each source
(pipeline-sources.json) and the time, so restarts change nothing.

* A source is read when its interval since the last ATTEMPT has passed. A
  source never tried is read at once, and so is one whose settings changed
  or whose local file is newer than its last read (never one that waits). The interval is the normal one
  (``every``, 6 hours by default), stretched by the source's level:
  normal, 2x, 4x ... but never longer than once a day, and never shorter
  than the normal interval.
* A flag (401, 403, 429 or a bot-check page) opens an episode: the source
  waits ``first_wait_hours`` (24), then ONE probe, its normal read. Refused
  again: twice as long (48 h, 96 h ...) up to ``longest_wait_days`` (7).
  A 429's Retry-After counts when it is longer. A good probe closes the
  episode; the source comes back one level lighter than before the flag.
* The level steps back one after ``recovery_days`` (30) without a flag,
  one level per period.
* A flag holds the site family: the other sources on that family wait for
  the flagged source's probe.
* A source whose reads give nothing usable (status "failed": no answer, or
  not what the reader expects) for ATTENTION_DAYS needs a person.

The server keeps the same numbers for its page reader
(server/calendar/healing.js; a test keeps the two equal).
"""
import math
from datetime import datetime, timedelta, timezone

from sites import families_of

DEFAULTS = {"first_wait_hours": 24, "longest_wait_days": 7, "recovery_days": 30}
# (lowest, highest). The lowest is the default: a site may be gentler,
# never rougher.
LIMITS = {"first_wait_hours": (24, 168), "longest_wait_days": (7, 60), "recovery_days": (30, 365)}
EVERY_HOURS = 6  # the normal interval
EVERY_LIMITS = (1, 168)
SLOWEST_HOURS = 24  # a lighter schedule is never slower than once a day (unless normal is slower)
ATTENTION_DAYS = 3  # unusable reads (or a wait) this long: the operator is told
REFUSED = (401, 403, 429)


def heal_settings(value):
    """The site's "healing" settings: ``(settings, problems)``. A value
    outside the limits is moved to the nearest end."""
    out, found = dict(DEFAULTS), []
    if value in (None, {}):
        return out, found
    if not isinstance(value, dict):
        return out, ['"healing" must be an object such as {"first_wait_hours": 24, "longest_wait_days": 7, '
                     '"recovery_days": 30}; the defaults are used.']
    for name, number in value.items():
        if name.startswith("_"):
            continue
        if name not in LIMITS:
            found.append(f'"healing" has an unknown setting "{name}". Known: {", ".join(LIMITS)}.')
            continue
        low, high = LIMITS[name]
        if isinstance(number, bool) or not isinstance(number, (int, float)) or not math.isfinite(number):
            found.append(f'"healing" "{name}" must be a number from {low} to {high}; the default is used.')
            continue
        if not low <= number <= high:
            found.append(f'"healing" "{name}" must be from {low} to {high} (never shorter than the default); '
                         f"the nearest allowed value is used.")
        out[name] = min(high, max(low, number))
    return out, found


def every_hours(value):
    """The normal interval in hours, within EVERY_LIMITS (default 6)."""
    try:
        number = float(value)
    except (TypeError, ValueError):
        return EVERY_HOURS
    if not math.isfinite(number) or number <= 0:
        return EVERY_HOURS
    return min(EVERY_LIMITS[1], max(EVERY_LIMITS[0], number))


def max_level(every):
    """The lightest level: the first whose interval reaches a day."""
    return 0 if every >= SLOWEST_HOURS else math.ceil(math.log2(SLOWEST_HOURS / every))


def interval_hours(level, every):
    """normal, 2x, 4x ..., at most once a day, never faster than normal."""
    return min(every * 2 ** max(0, int(level)), max(every, SLOWEST_HOURS))


def wait_hours(count, heal, retry_after=None):
    """How long a flagged source waits before its probe, after its
    ``count``-th refusal in a row (1 = the first)."""
    ceiling = max(heal["longest_wait_days"] * 24, heal["first_wait_hours"])
    wait = min(ceiling, heal["first_wait_hours"] * 2 ** max(0, int(count) - 1))
    if retry_after and retry_after / 3600 > wait:
        wait = min(ceiling, retry_after / 3600)
    return wait


# -- times --------------------------------------------------------------------

def parse(value):
    """An ISO time from the status file, aware, or None."""
    if not isinstance(value, str) or not value:
        return None
    try:
        moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def iso(moment):
    return moment.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


# -- one source's saved state -------------------------------------------------

def refusal_of(status):
    """The refusal in a status's last answers (older files), or None."""
    for answer in status.get("http_statuses") or []:
        try:
            if int(answer) in REFUSED:
                return int(answer)
        except (TypeError, ValueError):
            continue
    return None


def open_flag(status, heal=DEFAULTS):
    """The source's open flag (it waits for a good probe), or None. A status
    written before flags were kept (held after a 401, 403 or 429) counts
    as a first refusal at its last attempt."""
    if not isinstance(status, dict):
        return None
    flag = status.get("flag")
    if isinstance(flag, dict) and parse(flag.get("next_try_at")):
        return flag
    refused = refusal_of(status)
    if status.get("status") == "held" and refused and not status.get("flag_closed_at"):
        since = parse(status.get("attempted_at")) or datetime.now(timezone.utc)
        return {"count": 1, "since": iso(since), "last_at": iso(since), "http_status": refused,
                "next_try_at": iso(since + timedelta(hours=wait_hours(1, heal))),
                "reason": "refused", "from_older_status": True}
    return None


def level_of(status):
    pace = status.get("pace") if isinstance(status, dict) else None
    try:
        return max(0, int(pace.get("level", 0))) if isinstance(pace, dict) else 0
    except (TypeError, ValueError):
        return 0


def step_back(status, now, heal):
    """One level lighter-to-normal after ``recovery_days`` without a flag.
    True when the level changed (the status is changed in place)."""
    pace = status.get("pace")
    if not isinstance(pace, dict) or level_of(status) <= 0 or open_flag(status, heal):
        return False
    latest = max([t for t in (parse(pace.get("last_flag_at")), parse(pace.get("since"))) if t] or [now])
    if now - latest < timedelta(days=heal["recovery_days"]):
        return False
    pace["level"] = level_of(status) - 1
    pace["since"] = iso(now)
    pace["stepped_back_at"] = iso(now)
    if pace["level"] == 0:
        status["pace"] = {"level": 0, "since": iso(now), "last_flag_at": pace.get("last_flag_at")}
    return True


def families(src, status):
    """The site families a source reads: of its addresses, and of every host
    its last read asked."""
    src = src if isinstance(src, dict) else {}
    status = status if isinstance(status, dict) else {}
    asked = [f"https://{host}/" for host in status.get("hosts") or [] if isinstance(host, str)]
    found = families_of(src.get("url"), src.get("feed"), src.get("api_base"), src.get("site"), *asked)
    flag = status.get("flag") if isinstance(status.get("flag"), dict) else {}
    if flag.get("family"):
        found.add(flag["family"])
    return found


class Schedule:
    """What each source does now, from all the sources' saved statuses."""

    def __init__(self, sources, statuses, now, every, heal, changed=()):
        self.sources, self.statuses, self.now = sources, statuses, now
        self.every, self.heal = every, heal
        # Sources whose settings changed, or whose local file is newer than
        # their last read: read at once, like a new source (never a source
        # that waits after a flag).
        self.changed = set(changed)

    def family_sets(self):
        return {key: families(src, self.statuses.get(key)) for key, src in self.sources.items()}

    def owners(self):
        """{family: key of the source whose probe the family waits for}."""
        out, fams = {}, self.family_sets()
        for key in self.sources:
            flag = open_flag(self.statuses.get(key), self.heal)
            if not flag:
                continue
            for family in fams[key]:
                best = out.get(family)
                if best is None or (open_flag(self.statuses.get(best), self.heal)["next_try_at"], best) > \
                        (flag["next_try_at"], key):
                    out[family] = key
        return out

    def level(self, key):
        """The source's level: the highest of the sources sharing a family."""
        fams = self.family_sets()
        mine = fams.get(key, set())
        return max([level_of(self.statuses.get(key))] +
                   [level_of(self.statuses.get(other)) for other, theirs in fams.items()
                    if other != key and mine & theirs])

    def decide(self, key, explicit=False, retry_held=False):
        """``(action, why, when)``: action "read", "probe", "wait" (a flag:
        until `when`) or "later" (not due until `when`)."""
        status = self.statuses.get(key) or {}
        owners = self.owners()
        mine = self.family_sets().get(key, set())
        flag = open_flag(status, self.heal)
        if flag:
            other = next((owners[f] for f in sorted(mine) if owners.get(f) not in (None, key)), None)
            if other:
                return "wait", f"waits for the check of {other} (same site)", \
                    parse(open_flag(self.statuses.get(other), self.heal)["next_try_at"])
            due = parse(flag["next_try_at"])
            if retry_held or self.now >= due:
                return "probe", "one check after the wait", self.now
            return "wait", "the site asked us to slow down", due
        other = next((owners[f] for f in sorted(mine) if owners.get(f) not in (None, key)), None)
        if other:
            if retry_held and key in self.sources:
                pass  # still waits: the probe of `other` goes first in the run
            return "wait", f"waits for the check of {other} (same site)", \
                parse(open_flag(self.statuses.get(other), self.heal)["next_try_at"])
        last = parse(status.get("attempted_at"))
        if explicit or last is None or key in self.changed:
            return "read", "asked for" if explicit else "never read" if last is None else "changed", self.now
        due = last + timedelta(hours=interval_hours(self.level(key), self.every))
        if self.now >= due:
            return "read", "due", self.now
        return "later", "not due", due

    def next_due(self):
        """The earliest time any source has something to do, or None."""
        times = []
        for key in self.sources:
            action, _, when = self.decide(key)
            if action in ("read", "probe"):
                return self.now
            if when:
                times.append(when)
        return min(times) if times else None


def after_read(entry, prior, result, now, every, heal, probe=False):
    """The healing part of a source's new status (``entry``, changed in
    place) after a read whose outcome is ``result``."""
    prior = prior if isinstance(prior, dict) else {}
    status = result["status"]
    flag = open_flag(prior, heal)
    pace = dict(prior["pace"]) if isinstance(prior.get("pace"), dict) else {"level": 0}
    stamp = iso(now)
    entry.pop("flag", None)
    if status == "held":
        refused = result.get("flag") or {}
        retry = refused.get("retry_after")
        if flag:  # a refused probe: wait longer
            count = int(flag.get("count") or 1) + 1
            since = flag.get("since") or stamp
        else:  # a new episode: one level lighter
            count, since = 1, stamp
            pace["level"] = min(max_level(every), level_of({"pace": pace}) + 1)
            pace["since"] = stamp
        pace["last_flag_at"] = stamp
        entry["flag"] = {
            "count": count, "since": since, "last_at": stamp,
            "next_try_at": iso(now + timedelta(hours=wait_hours(count, heal, retry))),
            "http_status": refused.get("http_status"),
            "reason": "bot check" if refused.get("challenge") else
                      "too many requests" if refused.get("http_status") == 429 else "refused",
            **({"challenge": refused["challenge"]} if refused.get("challenge") else {}),
            **({"retry_after": int(retry)} if retry else {}),
            **({"host": refused["host"], "family": refused.get("family")} if refused.get("host") else {}),
        }
    elif flag and status != "ok":
        # The probe was answered without a refusal but gave nothing usable
        # (or no answer): still unknown, so the same wait again.
        count = int(flag.get("count") or 1)
        entry["flag"] = {**flag, "next_try_at": iso(now + timedelta(hours=wait_hours(count, heal))),
                         "last_probe_at": stamp, "last_probe": status}
        entry["flag"].pop("from_older_status", None)
        entry["status"] = "held"
    if status == "ok" and flag:
        entry["flag_closed_at"] = stamp
        entry["healed"] = {"at": stamp, "since": flag.get("since"), "waited": flag.get("count", 1)}
        if flag.get("from_older_status") and level_of({"pace": pace}) == 0:
            # A hold from before flags were kept: back one level lighter.
            pace["level"] = min(max_level(every), 1)
            pace["since"] = stamp
            pace["last_flag_at"] = flag.get("last_at") or stamp
    if level_of({"pace": pace}) > 0 or pace.get("last_flag_at"):
        pace["level"] = level_of({"pace": pace})
        pace["every_hours"] = interval_hours(pace["level"], every)
        entry["pace"] = pace
    # Unusable reads in a row: after ATTENTION_DAYS the source needs a look.
    if status == "failed" and not entry.get("flag"):
        since = prior.get("trouble_since") if prior.get("status") == "failed" else None
        entry["trouble_since"] = since or stamp
        start = parse(entry["trouble_since"]) or now
        if now - start >= timedelta(days=ATTENTION_DAYS):
            entry["needs_attention_since"] = iso(start + timedelta(days=ATTENTION_DAYS))
    elif status == "held":
        if prior.get("trouble_since"):
            entry["trouble_since"] = prior["trouble_since"]
    return entry


def probe_started(status, now, heal):
    """Saved BEFORE a probe is sent: the next try moves to where a refusal
    would put it, so a run killed during the probe cannot send it again."""
    flag = dict(open_flag(status, heal))
    count = int(flag.get("count") or 1)
    flag["next_try_at"] = iso(now + timedelta(hours=wait_hours(count + 1, heal)))
    flag["probe_started_at"] = iso(now)
    status["flag"] = flag
    return status
