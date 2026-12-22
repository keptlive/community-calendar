#!/usr/bin/env python3
"""Fill the calendar from a news site that already collects the town's events.

    python3 import_events.py settings.json

Reads one JSON file of events and writes pipeline-events.json and
pipeline-sources.json into the calendar's data folder, where the calendar
(started with CALENDAR_COLLECT=0) picks them up. Everything that belongs to
one town is in the settings file; see README.md. A file that cannot be read
or that holds no usable event changes nothing.
"""
import hashlib
import json
import os
import pwd
import re
import sys
import tempfile
from collections import Counter
from datetime import date, datetime, timedelta
from pathlib import Path
from urllib.parse import quote_plus, urlsplit
from zoneinfo import ZoneInfo

CANCELED = {"cancelled": "canceled", "canceled": "canceled"}
GONE = ("unlisted_requires_recheck", "removed")


def source_key(name):
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def moment(value, zone):
    """An event's date and time in the town's zone, or None."""
    if not value:
        return None
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        raise ValueError("An event time needs a time zone.")
    return parsed.astimezone(zone)


def clock(value):
    return value.strftime("%H:%M") if value else ""


def _is(rule, name, value):
    wanted = rule.get(name)
    return wanted is None or value in (wanted if isinstance(wanted, list) else [wanted])


def _fits(rule, source, title, category=None):
    return (_is(rule, "source", source) and _is(rule, "from", category)
            and ("title" not in rule or re.search(rule["title"], title, re.I) is not None))


def category_of(settings, source, title, given):
    for rule in settings.get("categories", []):
        if _fits(rule, source, title, given):
            return rule["to"]
    return settings.get("default_category") or given or "events"


def location_of(settings, source, title, given, category):
    place = given or ""
    for rule in settings.get("locations", []):
        if _is(rule, "source", source) and re.search(rule["match"], place):
            place = rule["to"]
    if not place and source in settings.get("location_from_title", []) and " @ " in title:
        place = title.rsplit(" @ ", 1)[1]
    if not place and category in settings.get("location_from_source", []):
        place = source
    return place


def convert_snapshot(data, settings, now=None):
    """{"checked_at", "sources": {name: receipt}, "events": [...]}"""
    zone = ZoneInfo(settings["timezone"])
    receipts, events, seen = data["sources"], [], set()
    checked = datetime.fromisoformat(data["checked_at"])
    for raw in sorted(data["events"], key=lambda e: (e["date"], e.get("start") or "", e["id"])):
        if raw.get("time_status") == "source_conflict" or raw.get("status") in GONE:
            continue
        source, title, url = raw["source"], raw["title"], raw["url"]
        time = "" if raw.get("all_day") else clock(moment(raw.get("start"), zone))
        same = (source, raw["date"], time, title.casefold(), url)
        if same in seen:
            continue
        seen.add(same)
        category = category_of(settings, source, title, raw["category"])
        receipt = receipts.get(source, {})
        item = {
            "id": raw["id"], "feed_id": raw["id"], "title": title, "date": raw["date"],
            "time": time, "end_time": clock(moment(raw.get("end"), zone)) if time else "",
            "all_day": bool(raw.get("all_day")) and raw.get("time_status") != "not_posted",
            "category": category, "source": source, "source_key": source_key(source), "url": url,
            "checked_at": raw.get("fetched_at") or receipt.get("last_success"),
            "location": location_of(settings, source, title, raw.get("location"), category),
            "locality": "local",
            "status": CANCELED.get(raw.get("status"), "scheduled"),
            "sequence": raw.get("sequence") or 0,
        }
        if raw.get("description"):
            item["description"] = raw["description"]
        if raw.get("all_day_end"):  # the day after the last one
            item["end_date"] = (date.fromisoformat(raw["all_day_end"]) - timedelta(days=1)).isoformat()
        elif raw.get("end"):
            item["end_date"] = moment(raw["end"], zone).date().isoformat()
        if raw.get("committee"):
            item["meeting_body"] = raw["committee"]
            if settings.get("meeting_url"):
                item["reporting_url"] = settings["meeting_url"].replace(
                    "{committee}", quote_plus(raw["committee"]))
        if receipt.get("status") not in (None, "ok", "zero_relevant"):
            item["source_note"] = "The source could not be fully refreshed. Confirm the event with the organizer."
        events.append(item)
    counts = Counter(e["source_key"] for e in events)
    sources = {}
    for name, receipt in receipts.items():
        ok = receipt.get("status") in ("ok", "zero_relevant")
        sources[source_key(name)] = {
            "name": name, "url": receipt.get("page"), "listed": counts[source_key(name)],
            "checked_at": receipt.get("last_success"), "fetched_at": receipt.get("last_success"),
            "attempted_at": receipt.get("last_attempt"), "status": "ok" if ok else "failed",
            "error": None if ok else "Organizer source refresh incomplete",
        }
    sources["_snapshot"] = {"checked_at": checked.isoformat()}
    return events, sources, []


def convert_listing(rows, settings, now):
    """[{"title", "date", "source", "url", "start_at", "verification", ...}]"""
    if not isinstance(rows, list) or not rows:
        raise ValueError("The events file is not a list of events.")
    zone = ZoneInfo(settings["timezone"])
    today = now.astimezone(zone).date().isoformat()

    def same_event(row):
        start = moment(row.get("start_at"), zone)
        if start and start.date().isoformat() != row["date"]:
            raise ValueError("An event's date and start time disagree.")
        return (row["date"], " ".join(row["title"].casefold().split()),
                clock(start) or ("00:00" if row.get("all_day") else ""))

    current = []
    for row in rows:
        if row.get("verification") != "source_dated" or row.get("event_status") in GONE:
            continue
        if row.get("expires_at"):
            over = moment(row["expires_at"], zone) <= now
        else:
            over = not row.get("exclusive_end_date") and row["date"] < today
        if over or (row.get("exclusive_end_date") and row["exclusive_end_date"] <= today):
            continue
        link = urlsplit(row["url"])
        if not row["title"].strip() or link.scheme not in ("http", "https") or not link.hostname:
            raise ValueError("An event has no title or no organizer address.")
        same_event(row)  # stops at a date and start that disagree
        current.append(row)

    # A copy on another site is left out only when the organizer's own list
    # has exactly one event with the same title, day and start.
    matched, items, sources = [], {}, {}

    def original_of(row):
        for rule in settings.get("mirrors", []):
            if row["source"] != rule["source"] or urlsplit(row["url"]).hostname != rule["host"]:
                continue
            found = [r for r in current if r["source"] == rule["of"]
                     and _is({"k": rule.get("of_key")}, "k", r.get("official_source_key"))
                     and same_event(r) == same_event(row)]
            if len(found) == 1:
                return found[0]
        return None

    for row in current:
        original = original_of(row)
        if original:
            matched.append([row["url"], original.get("source_event_id")])
            continue
        source, title, all_day = row["source"], row["title"], bool(row.get("all_day"))
        start, end = moment(row.get("start_at"), zone), moment(row.get("end_at"), zone)
        key = source_key(source)
        own_id = row.get("source_event_id") or row["url"] + "|".join(same_event(row))
        uid = settings.get("id_prefix", "") + hashlib.sha256(f"{key}:{own_id}".encode()).hexdigest()[:28]
        if uid in items:
            raise ValueError("Two events have the same id.")
        checked = row.get("verified_at") or row.get("last_success")
        category = category_of(settings, source, title, None)
        status = row.get("event_status")
        item = {
            "id": uid, "snapshot_id": uid, "title": title, "date": row["date"],
            "time": "" if all_day else clock(start), "end_time": "" if all_day else clock(end),
            "all_day": all_day, "category": category, "source": source, "source_key": key,
            "url": row["url"], "checked_at": checked, "locality": "local",
            "location": location_of(settings, source, title, row.get("location"), category),
            "status": "postponed" if status == "postponed" else CANCELED.get(status, "scheduled"),
        }
        for rule in settings.get("meeting_bodies", []):
            if _fits(rule, source, title):
                item["meeting_body"] = rule["body"]
        last = None
        if all_day and row.get("exclusive_end_date"):
            last = (date.fromisoformat(row["exclusive_end_date"]) - timedelta(days=1)).isoformat()
        elif end:
            last = end.date().isoformat()
        if last and last > row["date"]:
            item["end_date"] = last
        record = sources.setdefault(key, {"name": source, "listed": 0, "checked_at": checked,
                                          "fetched_at": checked, "status": "ok", "url": row["url"]})
        record["listed"] += 1
        if row.get("source_status") != "ok":
            item["source_note"] = "The source check was incomplete. Please confirm with the organizer."
            record["status"] = "failed"
        items[uid] = item
    return sorted(items.values(), key=lambda e: (e["date"], e["time"], e["title"])), sources, matched


FORMATS = {"snapshot": convert_snapshot, "listing": convert_listing}


def write_if_changed(path, value, owner=None):
    raw = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()
    if path.exists() and path.read_bytes() == raw:
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix="." + path.name, delete=False) as out:
        out.write(raw)
        out.flush()
        os.fsync(out.fileno())
        if owner:
            os.fchown(out.fileno(), owner.pw_uid, owner.pw_gid)
        os.fchmod(out.fileno(), 0o640)
    os.replace(out.name, path)


def run(settings, now=None):
    convert = FORMATS[settings.get("format", "snapshot")]
    zone = ZoneInfo(settings["timezone"])
    data = json.loads(Path(settings["input"]).read_bytes())
    events, sources, matched = convert(data, settings, now or datetime.now(zone))
    if not events:
        raise ValueError("The events file holds no usable event; nothing was changed.")
    folder = Path(settings["output"])
    owner = pwd.getpwnam(settings["owner"]) if settings.get("owner") else None
    write_if_changed(folder / "pipeline-sources.json", sources, owner)
    write_if_changed(folder / "pipeline-events.json", events, owner)
    return events, sources, matched


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    found, _, copies = run(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")))
    print(f"{len(found)} events; {len(copies)} copies of an organizer's own listing left out")
