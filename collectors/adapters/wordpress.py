"""Common WordPress event plugins."""
import re
from datetime import datetime, timedelta
from urllib.parse import urlparse

from eventmodel import clean
from registry import SourceHold, adapter

MONTHS = {name: number for number, name in enumerate(
    ["january", "february", "march", "april", "may", "june", "july",
     "august", "september", "october", "november", "december"], 1)}


def _origin(url):
    return "{0.scheme}://{0.netloc}".format(urlparse(url))


@adapter("tribe_api", requires=("url",))
def tribe_api(ctx):
    """"The Events Calendar" plugin, through its public REST API.

    Prefer this to the site's ``?ical=1`` export, which only lists the
    nearest few dozen events.

    Settings: ``api_base`` (site origin, default: origin of ``url``);
    ``venue_id`` to keep one venue only; ``pages`` of 50 events to read
    (default 1).
    """
    src = ctx.src
    base = (src.get("api_base") or _origin(src["url"])).rstrip("/")
    start = (ctx.local_now() - timedelta(days=2)).strftime("%Y-%m-%d")
    url = f"{base}/wp-json/tribe/events/v1/events?per_page=50&start_date={start}"
    if src.get("venue_id"):
        url += f"&venue={src['venue_id']}"

    def clock(stamp):  # "2026-08-01 07:00:00" -> "7:00 AM"
        try:
            return datetime.strptime(stamp[11:16], "%H:%M").strftime("%I:%M %p").lstrip("0")
        except ValueError:
            return ""

    events = []
    for _ in range(max(1, int(src.get("pages", 1)))):
        reply = ctx.get(url, timeout=20)
        reply.raise_for_status()
        data = reply.json()
        for item in data.get("events", []):
            title = clean(item.get("title", ""))
            begins, ends = item.get("start_date", ""), item.get("end_date", "")
            if not title or len(begins) < 10:
                continue
            venue = item.get("venue") or {}
            if isinstance(venue, list):  # the API sends [] when there is none
                venue = {}
            place = ", ".join(part for part in [
                venue.get("venue", ""), venue.get("address", ""), venue.get("city", "")] if part)
            whole_day = item.get("all_day") is True
            extra = {"end_date": ends[:10]} if whole_day and ends[:10] > begins[:10] else {}
            events.append(ctx.event(
                title, date=begins[:10],
                time="All Day" if whole_day else clock(begins),
                end_time="" if whole_day else clock(ends),
                location=clean(place), description=clean(item.get("description", ""))[:300],
                url=item.get("url", ""), **extra))
        url = data.get("next_rest_url")
        if not url:
            break
    ctx.log(f"Events Calendar API: {len(events)} events")
    return events


@adapter("events_manager", requires=("url",))
def events_manager(ctx):
    """"Events Manager" plugin list pages (``em-event em-item`` blocks).

    Each block has the title and link in ``.em-item-title``, a date such as
    "July 17, 2026" in ``.em-event-date`` and a time in ``.em-event-time``.
    Follows ``?pno=N`` for up to five pages. Settings: ``url``.
    """
    src = ctx.src
    events, seen = [], set()
    for page in range(1, 6):
        more = ("&" if "?" in src["url"] else "?") + f"pno={page}" if page > 1 else ""
        reply = ctx.get(src["url"] + more, timeout=15)
        if reply.status_code != 200:
            break
        added = 0
        for block in re.findall(
                r'<div class="em-event em-item [^"]*"[^>]*>(.*?)em-item-actions', reply.text, re.S):
            heading = re.search(r'class="em-item-title"><a href="([^"]+)">(.*?)</a>', block, re.S)
            if not heading:
                continue
            link, title = heading.group(1), clean(heading.group(2))
            if not title or link in seen:
                continue
            when = re.search(
                r'em-event-date[^"]*"[^>]*>\s*(?:<span[^>]*></span>)?\s*(\w+)\s+(\d+),\s+(\d{4})', block)
            month = MONTHS.get(when.group(1).lower(), 0) if when else 0
            if not month:
                continue
            clock = re.search(
                r'em-event-time[^"]*"[^>]*>\s*(?:<span[^>]*></span>)?\s*(\d+:\d+\s*[ap]m)', block, re.I)
            seen.add(link)
            events.append(ctx.event(
                title, date=f"{when.group(3)}-{month:02d}-{int(when.group(2)):02d}",
                time=clock.group(1).strip() if clock else "", url=link))
            added += 1
        if not added:
            break
    ctx.log(f"Events Manager: {len(events)} events")
    return events


@adapter("mec", requires=("url",))
def mec(ctx):
    """"Modern Events Calendar" plugin, monthly view.

    The month grid marks each day ``data-mec-cell="YYYYMMDD"``. The current
    month comes from the page; the next month from the plugin's month
    loader. Times are only on the event pages, so each distinct event page
    is read once.

    Settings: ``url``; ``mec_id`` (the calendar's shortcode id, found in the
    page source as ``id="mec_skin_<id>"``) to also load next month.
    """
    src = ctx.src
    reply = ctx.get(src["url"], timeout=20)
    reply.raise_for_status()
    months = [reply.text]
    if src.get("mec_id"):
        following = ctx.local_now().replace(day=1) + timedelta(days=32)
        try:
            more = ctx.post(
                _origin(src["url"]) + "/wp-admin/admin-ajax.php",
                data={"action": "mec_monthly_view_load_month",
                      "mec_year": following.strftime("%Y"),
                      "mec_month": following.strftime("%m"),
                      "id": str(src["mec_id"]),
                      "atts[sk-options][monthly_view][style]": src.get("mec_style", "simple")},
                timeout=20, optional=True)
            if more.ok:
                months.append(more.json().get("month", ""))
        except SourceHold:
            raise
        except Exception as error:
            ctx.log(f"next month not loaded ({error}); current month only")

    found = {}  # (date, link) -> title
    for html in months:
        for cell in re.finditer(r'data-mec-cell="(\d{8})"(.*?)(?=data-mec-cell="|\Z)', html, re.S):
            day = cell.group(1)
            date = f"{day[:4]}-{day[4:6]}-{day[6:]}"
            for item in re.finditer(
                    r'href="([^"]+)"[^>]*>\s*<h4 class="mec-event-title">([^<]+)</h4>', cell.group(2)):
                found[(date, item.group(1))] = clean(item.group(2))
    cutoff = (ctx.local_now() - timedelta(days=2)).strftime("%Y-%m-%d")
    found = {key: title for key, title in found.items() if key[0] >= cutoff}

    times = {}
    for link in {link for _, link in found}:
        times[link] = ("", "")
        try:
            page = ctx.get(link, timeout=15, optional=True)
            for match in re.finditer(r"mec-events-abbr[^>]*>\s*([^<]+)", page.text):
                clock = re.match(
                    r"\s*(\d{1,2}:\d{2}\s*[ap]m)(?:\s*-\s*(\d{1,2}:\d{2}\s*[ap]m))?", match.group(1), re.I)
                if clock:
                    times[link] = (clock.group(1).upper(), (clock.group(2) or "").upper())
                    break
        except SourceHold:
            raise  # the site said no: stop, do not work around it
        except Exception:
            pass  # an event page that cannot be read leaves its time unknown
    events = []
    for (date, link), title in sorted(found.items()):
        time, end_time = times.get(link, ("", ""))
        events.append(ctx.event(title, date=date, time=time, end_time=end_time, url=link))
    ctx.log(f"Modern Events Calendar: {len(events)} events, {len(times)} event pages read")
    return events
