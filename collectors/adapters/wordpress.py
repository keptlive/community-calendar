"""Common WordPress event plugins."""
import json
import re
from datetime import datetime, timedelta
from urllib.parse import urlparse

from eventmodel import clean
from registry import SourceHold, Unexpected, adapter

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
    (default 1); optional ``towns`` mapping (``{"town name": "local"|"nearby"}``)
    to keep only events in those cities (setting each event's ``locality``);
    optional ``states`` list (e.g. ``["NY"]``) to restrict by state/province.
    The description is the event's text, or its excerpt when the text is
    empty; the cost is the plugin's cost field as written ("Free" for 0).
    """
    src = ctx.src
    base = (src.get("api_base") or _origin(src["url"])).rstrip("/")
    start = (ctx.local_now() - timedelta(days=2)).strftime("%Y-%m-%d")
    url = f"{base}/wp-json/tribe/events/v1/events?per_page=50&start_date={start}"
    if src.get("venue_id"):
        url += f"&venue={src['venue_id']}"

    def norm_town(name):
        return re.sub(r"[\s-]+", " ", clean(str(name or ""))).strip().lower()

    raw_towns = src.get("towns")
    towns = {norm_town(k): str(v) for k, v in raw_towns.items() if norm_town(k)} if isinstance(raw_towns, dict) else None
    raw_states = src.get("states")
    states = {str(s).strip().upper() for s in raw_states if str(s).strip()} if isinstance(raw_states, list) else None

    def clock(stamp):  # "2026-08-01 07:00:00" -> "7:00 AM"
        try:
            return datetime.strptime(stamp[11:16], "%H:%M").strftime("%I:%M %p").lstrip("0")
        except ValueError:
            return ""

    events, listed = [], 0
    for _ in range(max(1, int(src.get("pages", 1)))):
        reply = ctx.get(url, timeout=20)
        reply.raise_for_status()
        data = reply.json()
        if not isinstance(data, dict) or not isinstance(data.get("events", []), list) or \
                ("events" not in data and "total" not in data):
            raise Unexpected("The Events Calendar API did not answer with its list of events.")
        listed += len(data.get("events", []))
        for item in data.get("events", []):
            title = clean(item.get("title", ""))
            begins, ends = item.get("start_date", ""), item.get("end_date", "")
            if not title or len(begins) < 10:
                continue
            venue = item.get("venue") or {}
            if isinstance(venue, list):  # the API sends [] when there is none
                venue = {}
            extra = {}
            if states:
                st = str(venue.get("state") or venue.get("stateprovince") or venue.get("province") or "").strip().upper()
                if st and st not in states:
                    continue
            locality_override = None
            if towns is not None:
                city = norm_town(venue.get("city", ""))
                locality_override = towns.get(city)
                if not locality_override:
                    continue
            place = ", ".join(part for part in [
                venue.get("venue", ""), venue.get("address", ""), venue.get("city", "")] if part)
            whole_day = item.get("all_day") is True
            if whole_day and ends[:10] > begins[:10]:
                extra["end_date"] = ends[:10]
            cost = _tribe_cost(item)
            if cost:
                extra["cost"] = cost
            web = _text(item.get("website")).strip()
            if web.startswith("https://") and web != _text(item.get("url")).strip() and re.search(
                r"(?:eventbrite|ticketmaster|spektrix|simpletix|signupgenius|forms\.gle|docs\.google\.com/forms|givebutter|zeffy|exploretock|dice\.fm|brownpapertickets|recdesk|civicrec|activecommunities|showclix|ovationtix|etix|seetickets|libcal)|/(?:register|registration|tickets?|rsvp|sign-?up)\b",
                web, re.I,
            ):
                extra["registration_url"] = web
            cats = [clean(c.get("name", "")) for c in (item.get("categories") or [])
                    if isinstance(c, dict) and clean(c.get("name", ""))]
            ev = ctx.event(
                title, date=begins[:10],
                time="All Day" if whole_day else clock(begins),
                end_time="" if whole_day else clock(ends),
                location=clean(place),
                description=_text(item.get("description")) or _text(item.get("excerpt")),
                url=item.get("url", ""), tags=cats or None, **extra)
            if locality_override:
                ev["locality"] = locality_override
            events.append(ev)
        url = data.get("next_rest_url")
        if not url:
            break
    ctx.log(f"Events Calendar API: {len(events)} events")
    if not listed or (towns is not None and not events):
        ctx.nothing_listed()  # the API's own answer: no matching events from that date on
    return events


def _text(value):
    return value if isinstance(value, str) else ""


def _tribe_cost(item):
    """The plugin's cost as the organizer wrote it ("$10", "Free", "$5 - $15").
    A bare 0 is free; a bare number gets the currency symbol the API sends."""
    cost = clean(_text(item.get("cost")))[:60]
    if not cost:
        return ""
    if re.fullmatch(r"0+(?:[.,]0+)?", cost):
        return "Free"
    if re.fullmatch(r"\d+(?:[.,]\d{2})?", cost):
        details = item.get("cost_details") if isinstance(item.get("cost_details"), dict) else {}
        symbol = clean(_text(details.get("currency_symbol")))[:3]
        if not symbol:
            return ""  # a number with no currency: not printed as a price
        return symbol + cost if details.get("currency_position") != "suffix" else cost + " " + symbol
    return cost


@adapter("events_manager", requires=("url",))
def events_manager(ctx):
    """"Events Manager" plugin list pages (``em-event em-item`` blocks).

    Each block has the title and link in ``.em-item-title``, a date such as
    "July 17, 2026" in ``.em-event-date`` and a time in ``.em-event-time``;
    the plugin's default list also shows a short excerpt
    (``.em-item-desc``, the description) and, while bookings are open, the
    price range (``.em-event-prices``, the cost). Follows ``?pno=N`` for up
    to five pages. Settings: ``url``.
    """
    src = ctx.src
    events, seen = [], set()
    for page in range(1, 6):
        more = ("&" if "?" in src["url"] else "?") + f"pno={page}" if page > 1 else ""
        reply = ctx.get(src["url"] + more, timeout=15)
        if reply.status_code != 200:
            break
        if page == 1 and ctx.page_says_nothing_listed(reply.text):
            ctx.nothing_listed()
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
            extra = {}
            excerpt = re.search(r'<div class="[^"]*\bem-item-desc\b[^"]*"[^>]*>(.*?)</div>', block, re.S)
            if excerpt:
                extra["description"] = excerpt.group(1)
            price = re.search(r'class="[^"]*\bem-event-prices\b[^"]*"[^>]*>(.*?)</div>', block, re.S)
            price = clean(re.sub(r"<span[^>]*>\s*</span>", "", price.group(1)))[:60] if price else ""
            if price:
                extra["cost"] = "Free" if re.fullmatch(r"(?i)free|[$€£]?\s*0+(?:[.,]0+)?", price) else price
            events.append(ctx.event(
                title, date=f"{when.group(3)}-{month:02d}-{int(when.group(2)):02d}",
                time=clock.group(1).strip() if clock else "", url=link, **extra))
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
    is read once; its description (the page's schema.org event, else its
    og:description) is kept too.

    Settings: ``url``; ``mec_id`` (the calendar's shortcode id, found in the
    page source as ``id="mec_skin_<id>"``) to also load next month.
    """
    src = ctx.src
    reply = ctx.get(src["url"], timeout=20)
    reply.raise_for_status()
    if ctx.page_says_nothing_listed(reply.text):
        ctx.nothing_listed()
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

    times, about = {}, {}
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
            about[link] = _page_description(page.text)
        except SourceHold:
            raise  # the site said no: stop, do not work around it
        except Exception:
            pass  # an event page that cannot be read leaves its time unknown
    # A text that pages of differently named events share is the site's
    # general description, not an event's.
    named = {}
    for (_, link), title in found.items():
        if about.get(link):
            named.setdefault(about[link], set()).add(title.lower())
    about = {link: text for link, text in about.items() if len(named.get(text, ())) == 1}
    events = []
    for (date, link), title in sorted(found.items()):
        time, end_time = times.get(link, ("", ""))
        events.append(ctx.event(title, date=date, time=time, end_time=end_time, url=link,
                                description=about.get(link, "")))
    ctx.log(f"Modern Events Calendar: {len(events)} events, {len(times)} event pages read")
    return events


def _page_description(html):
    """An event page's description: its schema.org Event, else its
    og:description. Empty when it has neither."""
    for block in re.findall(r'<script[^>]+application/ld\+json[^>]*>(.*?)</script>', html, re.S | re.I):
        try:
            data = json.loads(block.strip())
        except ValueError:
            continue
        items = data if isinstance(data, list) else data.get("@graph", [data]) if isinstance(data, dict) else []
        for item in items:
            kind = item.get("@type") if isinstance(item, dict) else None
            kinds = kind if isinstance(kind, list) else [kind]
            if any(isinstance(k, str) and k.endswith("Event") for k in kinds):
                text = _text(item.get("description"))
                if text.strip():
                    return text
    meta = re.search(r'<meta[^>]+property="og:description"[^>]+content="([^"]*)"', html, re.I) or \
        re.search(r'<meta[^>]+content="([^"]*)"[^>]+property="og:description"', html, re.I)
    return meta.group(1) if meta else ""
