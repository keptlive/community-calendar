"""Chabad community calendars and curated Upcoming Events articles.

The HTML is read as a tree so an event's nested venue cannot become its
title, and Hebrew dates and candle-lighting times stay outside events.
"""
import re
from datetime import date, datetime
from hashlib import md5
from html.parser import HTMLParser
from urllib.parse import parse_qs, urljoin, urlsplit

from eventmodel import FINAL_ID_MARK, SERIES_MARK, clean, split_times
from registry import Unexpected, adapter


class _Node:
    def __init__(self, tag="", attrs=()):
        self.tag = tag
        self.attrs = dict(attrs)
        self.children = []

    def has(self, name):
        return name in self.attrs.get("class", "").split()

    def nodes(self):
        return [child for child in self.children if isinstance(child, _Node)]

    def walk(self):
        for child in self.nodes():
            yield child
            yield from child.walk()

    def text(self):
        if self.tag in ("script", "style"):
            return ""
        return clean(" ".join(child.text() if isinstance(child, _Node) else child
                              for child in self.children))


class _Tree(HTMLParser):
    VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta",
            "param", "source", "track", "wbr"}

    def __init__(self, html):
        super().__init__(convert_charrefs=True)
        self.root = _Node()
        self.stack = [self.root]
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        node = _Node(tag, attrs)
        self.stack[-1].children.append(node)
        if tag not in self.VOID:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in self.VOID:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, 0, -1):
            if self.stack[index].tag == tag:
                del self.stack[index:]
                break

    def handle_data(self, text):
        self.stack[-1].children.append(text)


MONTHS = {name: index for index, name in enumerate(
    ("january", "february", "march", "april", "may", "june", "july", "august",
     "september", "october", "november", "december"), 1)}
WEEKDAYS = {name: index for index, name in enumerate(
    ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"))}
WEEKDAYS["shabbat"] = 5
DATE = re.compile(
    r"^(?:(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Shabbat),?\s+)?"
    r"(" + "|".join(MONTHS) + r")\s+(\d{1,2})(?:st|nd|rd|th)?"
    r"(?:,?\s+((?:19|20)\d{2}))?$", re.I)


def _date(text, today):
    match = DATE.fullmatch(clean(text))
    if not match:
        raise Unexpected("A Chabad event has a date the reader cannot recognize.")
    weekday, month, day, year = match.groups()
    month, day = MONTHS[month.lower()], int(day)
    if not year and not weekday:
        raise Unexpected("A Chabad date needs a year or a weekday to identify its year.")
    years = [int(year)] if year else [today.year - 1, today.year, today.year + 1]
    candidates = []
    for candidate_year in years:
        try:
            candidate = date(candidate_year, month, day)
        except ValueError:
            continue
        if weekday and candidate.weekday() != WEEKDAYS[weekday.lower()]:
            continue
        candidates.append(candidate)
    if len(candidates) != 1:
        raise Unexpected("A Chabad event's date and weekday do not identify one year.")
    # A stale date stays in the year its weekday identifies. Never turn a
    # December listing into next year's event just because it has passed.
    return candidates[0].isoformat()


def _clock(value):
    if value == "All Day":
        return value
    for fmt in ("%I:%M %p", "%H:%M"):
        try:
            datetime.strptime(value, fmt)
            return value
        except ValueError:
            pass
    return ""


def _sessions(text):
    # '&' separates two starts; a dash separates a start and end. Use the
    # shared clock reader, including its refusal to guess across noon.
    sessions = []
    for part in re.split(r"\s*(?:&|\band\b)\s*", text, flags=re.I):
        start, end = split_times(part)
        sessions.append((_clock(start), _clock(end)))
    return list(dict.fromkeys(sessions)) or [("", "")]


def _first(nodes, predicate):
    return next((node for node in nodes if predicate(node)), None)


def _link(page_url, href):
    try:
        link = urljoin(page_url, href)
        parts = urlsplit(link)
        return link if parts.scheme in ("http", "https") and parts.netloc else ""
    except ValueError:
        return ""


def _event(ctx, title, day, start, end, page_url, *, location="", description="",
           link="", native_id="", registration_url=""):
    event = ctx.event(title, date=day, time=start, end_time=end, location=location,
                      description=description, url=link or page_url,
                      registration_url=registration_url,
                      setting="online" if re.search(r"\bonline\b|\bzoom\b", location, re.I) else "")
    if native_id:
        identity = f"{ctx.key}:chabad:{native_id}"
        event[FINAL_ID_MARK] = True
    else:
        identity = f"{ctx.key}:chabad:{title}:{day}:{start}:{location}"
        # A registration page may represent several places or sessions;
        # its last remaining event must not take over another event's id.
        event[SERIES_MARK] = True
    event["id"] = md5(identity.encode()).hexdigest()[:12]
    return event


def _calendar(ctx, calendar, page_url):
    events = []
    parsed_items = 0
    for group in (node for node in calendar.walk() if node.has("category_collection")):
        items = [node for node in group.walk() if node.has("category_item")]
        if not items:
            continue  # a date with only candle-lighting times
        stamp = _first(group.walk(), lambda node: node.has("date"))
        if stamp is None:
            raise Unexpected("A Chabad calendar date heading is missing.")
        day = _date(stamp.text(), ctx.today())
        for item in items:
            parsed_items += 1
            wrapper = _first(item.walk(), lambda node: node.has("event_wrapper"))
            title_node = _first(wrapper.nodes(), lambda node: node.has("event_name")) if wrapper else None
            if title_node is None or not title_node.text() or title_node.text().lower() == "where:":
                raise Unexpected("A Chabad event title is missing.")
            description = _first(wrapper.nodes(), lambda node: node.has("event_info"))
            place = ""
            for block in wrapper.nodes():
                label = _first(block.nodes(), lambda node: node.has("event_name"))
                if label and label.text().lower() == "where:":
                    venue = _first(block.nodes(), lambda node: node.has("event_info"))
                    place = venue.text() if venue else ""
                    break
            options = _first(item.walk(), lambda node: node.has("event_options"))
            when = " ".join(node.text() for node in options.nodes() if node.tag == "div") if options else ""
            native_id = ""
            for anchor in options.walk() if options else ():
                href = anchor.attrs.get("href", "")
                if anchor.tag != "a" or not urlsplit(href).path.lower().endswith("/eventexport.asp"):
                    continue
                params = parse_qs(urlsplit(href).query.lower())
                eid = (params.get("eid") or [""])[0]
                if eid.isdigit():
                    native_id = f"{urlsplit(page_url).netloc}:{(params.get('mid') or [''])[0]}:{eid}"
                    break
            detail = _first(title_node.walk(), lambda node: node.tag == "a" and node.attrs.get("href"))
            link = _link(page_url, detail.attrs["href"]) if detail else ""
            sessions = _sessions(when)
            if native_id and len(sessions) > 1:
                raise Unexpected("A Chabad calendar row lists several starts under one occurrence id.")
            for start, end in sessions:
                events.append(_event(ctx, title_node.text(), day, start, end, page_url,
                                     location=place, description=description.text() if description else "",
                                     link=link, native_id=native_id))
    if parsed_items != sum(node.has("category_item") for node in calendar.walk()):
        raise Unexpected("A Chabad calendar event has no recognized date group.")
    return events


def _article(ctx, article, page_url):
    events = []
    for section in (node for node in article.walk() if node.tag == "section"):
        heading = _first(section.nodes(), lambda node: node.tag == "h2")
        if heading is None:
            continue
        paragraphs = [node for node in section.nodes() if node.tag == "p"]
        if not heading.text() or not paragraphs:
            raise Unexpected("A Chabad event section is missing its title or date.")
        parts = paragraphs[0].text().split("·", 1)
        day = _date(parts[0].strip(), ctx.today())
        description, link, registration_url = [], "", ""
        for paragraph in paragraphs[1:]:
            detail = _first(paragraph.walk(), lambda node: node.tag == "a" and node.attrs.get("href"))
            if detail and re.search(r"\bdetails\b|\bregistration\b|\brsvp\b", detail.text(), re.I):
                link = _link(page_url, detail.attrs["href"])
                if re.search(r"\bregistration\b|\brsvp\b", detail.text(), re.I):
                    registration_url = link
            elif paragraph.text():
                description.append(paragraph.text())
        for start, end in _sessions(parts[1].strip() if len(parts) == 2 else ""):
            events.append(_event(ctx, heading.text(), day, start, end, page_url,
                                 description=" ".join(description), link=link,
                                 registration_url=registration_url))
    return events


def _combine(events):
    """Join an exact, unambiguous article/calendar pair; never fuzzy-match."""
    events = list({event["id"]: event for event in events}.values())
    native = [event for event in events if event.get(FINAL_ID_MARK)]
    articles = [event for event in events if not event.get(FINAL_ID_MARK)]

    def signature(event):
        return (event["title"].casefold(), event["date"], event["time"])

    def compatible(a, b):
        return (signature(a) == signature(b) and
                (not a["location"] or not b["location"] or a["location"].casefold() == b["location"].casefold()))

    matches = {event["id"]: [record for record in native if compatible(event, record)] for event in articles}
    removed = set()
    for event in articles:
        candidates = matches[event["id"]]
        if len(candidates) != 1:
            continue
        record = candidates[0]
        if sum(record in possible for possible in matches.values()) != 1:
            continue
        for field in ("description", "registration_url", "location", "end_time"):
            if not record.get(field) and event.get(field):
                record[field] = event[field]
        removed.add(event["id"])
    return [event for event in events if event["id"] not in removed]


@adapter("chabad", requires=("url",))
def chabad(ctx):
    """Chabad full calendars and section-based Upcoming Events articles.

    ``url`` is the main page; optional ``urls`` reads several complementary
    pages as one source. Each page must be readable, so a failed page never
    publishes a partial refresh. No event pages or forms are followed.
    """
    pages = ctx.src.get("urls") or [ctx.src["url"]]
    if not isinstance(pages, list) or not 1 <= len(pages) <= 4 or not all(isinstance(u, str) and u for u in pages):
        raise ValueError("A Chabad source needs one to four page addresses in urls.")
    events = []
    for page_url in dict.fromkeys(pages):
        reply = ctx.get(page_url)
        reply.raise_for_status()
        root = _Tree(reply.text).root
        calendar = _first(root.walk(), lambda node: node.attrs.get("id") == "calendar" and node.has("list"))
        article = _first(root.walk(), lambda node: node.has("article-body"))
        if calendar:
            found = _calendar(ctx, calendar, page_url)
        elif article:
            found = _article(ctx, article, page_url)
        else:
            raise Unexpected("The page is not a recognized Chabad calendar or event article.")
        if not found:
            if not ctx.page_says_nothing_listed(reply.text):
                raise Unexpected("The Chabad page has no event sections the reader recognizes.")
            ctx.nothing_listed()
        events.extend(found)
    # Native export ids survive title/date corrections. An exact article
    # match adds its registration link without duplicating that occurrence.
    events = _combine(events)
    ctx.log(f"Chabad: {len(events)} occurrences from {len(set(pages))} page(s)")
    return events
