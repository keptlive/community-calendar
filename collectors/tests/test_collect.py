"""Collector tests. No network: a small local server plays every remote site.

    python3 -m unittest discover -s collectors/tests
"""
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
COLLECTORS = HERE.parent
sys.path.insert(0, str(COLLECTORS))

import collect  # noqa: E402
import eventmodel  # noqa: E402
from registry import ADAPTERS, load_adapters  # noqa: E402
from titletimes import title_time  # noqa: E402

TZ = ZoneInfo("America/Chicago")
SOON = datetime.now(TZ) + timedelta(days=10)
DAY = SOON.strftime("%Y-%m-%d")
STAMP = SOON.strftime("%Y%m%d")
PRETTY = SOON.strftime("%B %-d, %Y")
EVENING = SOON.replace(hour=19, minute=0, second=0, microsecond=0)
OFFSET = EVENING.strftime("%z")[:3] + ":" + EVENING.strftime("%z")[3:]  # Chicago's UTC offset that evening

ICS = f"""BEGIN:VCALENDAR\r
BEGIN:VEVENT\r
SUMMARY:Bird Walk\\, with coffee\r
DTSTART;TZID=America/Chicago:{STAMP}T083000\r
DTEND;TZID=America/Chicago:{STAMP}T100000\r
LOCATION:Pine Hollow Nature Center\\n 9 Trail Rd\r
URL:https://nature.example/bird-walk\r
END:VEVENT\r
BEGIN:VEVENT\r
SUMMARY:Night Sky Talk\r
DTSTART:{STAMP}T010000Z\r
STATUS:CANCELLED\r
END:VEVENT\r
BEGIN:VEVENT\r
SUMMARY:Trail Cleanup Day\r
DTSTART;VALUE=DATE:{STAMP}\r
END:VEVENT\r
END:VCALENDAR\r
"""

RECURRING = f"""BEGIN:VCALENDAR
BEGIN:VEVENT
UID:trivia-1
SUMMARY:Trivia Night
DTSTART;TZID=America/Chicago:{(SOON - timedelta(days=28)).strftime("%Y%m%d")}T190000
DTEND;TZID=America/Chicago:{(SOON - timedelta(days=28)).strftime("%Y%m%d")}T210000
RRULE:FREQ=WEEKLY
EXDATE;TZID=America/Chicago:{STAMP}T190000
END:VEVENT
BEGIN:VEVENT
UID:staff-1
SUMMARY:Staff only planning
DTSTART;TZID=America/Chicago:{STAMP}T090000
END:VEVENT
END:VCALENDAR
"""

FAR = (SOON + timedelta(days=83))
# 7 pm in Chicago, written in UTC (the next day, 00:00 or 01:00 by the season).
EVENING_UTC = EVENING.astimezone(ZoneInfo("UTC"))
RECURRING_UTC = f"""BEGIN:VCALENDAR
BEGIN:VEVENT
UID:jam-1
SUMMARY:Jam Session
DTSTART;TZID=America/Chicago:{(SOON - timedelta(days=14)).strftime("%Y%m%d")}T190000
RRULE:FREQ=WEEKLY
EXDATE:{EVENING_UTC:%Y%m%dT%H%M%S}Z
END:VEVENT
BEGIN:VEVENT
UID:jam-1
RECURRENCE-ID;TZID=America/Chicago:{(SOON + timedelta(days=7)).strftime("%Y%m%d")}T190000
SUMMARY:Jam Session
DTSTART;TZID=America/Chicago:{(SOON + timedelta(days=7)).strftime("%Y%m%d")}T190000
STATUS:CANCELLED
END:VEVENT
BEGIN:VEVENT
UID:gala-1
SUMMARY:Spring Gala
DTSTART;TZID=America/Chicago:{FAR.strftime("%Y%m%d")}T180000
END:VEVENT
BEGIN:VEVENT
UID:fair-1
SUMMARY:Three Day Fair
DTSTART;VALUE=DATE:{STAMP}
DTEND;VALUE=DATE:{(SOON + timedelta(days=3)).strftime("%Y%m%d")}
END:VEVENT
END:VCALENDAR
"""

ATOM = f"""<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
<entry><title type="html"><![CDATA[Poetry & Pie]]></title>
<link rel="alternate" href="https://cafe.example/poetry"/>
<published>{DAY}T19:00:00-06:00</published><summary><![CDATA[<p>Open mic.</p>]]></summary></entry>
</feed>"""

TRIBE = {"events": [
    {"title": "River Festival", "start_date": f"{DAY} 00:00:00", "end_date": f"{DAY} 23:59:59", "all_day": True,
     "venue": [], "url": "https://parks.example/river-festival"},
    {"title": "Guided Hike", "start_date": f"{DAY} 09:00:00", "end_date": f"{DAY} 11:00:00", "all_day": False,
     "venue": {"venue": "North Trailhead", "city": "Lakeside"}, "url": "https://parks.example/hike"}]}

EVENTS_MANAGER = f"""<html><body>
<div class="em-event em-item em-item-1" data-id="1">
  <h3 class="em-item-title"><a href="https://theater.example/events/spring-play/">Spring Play</a></h3>
  <div class="em-item-meta-line em-event-date em-event-meta-datetime"><span class="em-icon"></span> {PRETTY}</div>
  <div class="em-item-meta-line em-event-time em-event-meta-datetime"><span class="em-icon"></span> 7:30 pm</div>
  <div class="em-item-actions"></div>
</div>
</body></html>"""

LIBRARY = f"""<html><body>
<div class="lc-event lc-event--upcoming" data-id="7"><article>
  <div class="lc-date-icon"><span class="lc-date-icon__item lc-date-icon__item--month"> {SOON.strftime("%b")} </span>
  <span class="lc-date-icon__item lc-date-icon__item--day"> {SOON.day} </span>
  <span class="lc-date-icon__item lc-date-icon__item--year"> {SOON.year} </span></div>
  <h3><a class="lc-event__link" href="/event/story-time-7"> Story Time </a></h3>
  <div class="lc-event-info-item lc-event-info-item--time">10:00am–10:45am</div>
  <div class="lc-event__color-indicator lc-event__color-indicator--kids"></div>
</article> </div>
</body></html>"""

FOREIGN = {"data": {"items": [
    {"headline": "Jazz Night", "when": {"begin": f"{DAY}T19:00:00{OFFSET}", "finish": f"{DAY}T21:00:00{OFFSET}"},
     "place": {"name": "Riverfront Hall", "address": {"streetAddress": "1 Dock St"}}, "price": 0, "id": 41},
    {"headline": "", "when": {"begin": DAY}},  # no title: ignored
]}}


class Site(BaseHTTPRequestHandler):
    """Plays the organizers' sites and the Firecrawl API."""
    seen = []

    def log_message(self, *args):
        pass

    def reply(self, status, body, kind="text/html"):
        payload = body.encode() if isinstance(body, str) else body
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        Site.seen.append(self.path)
        path = self.path.split("?")[0]
        if path == "/feed.ics":
            self.reply(200, ICS, "text/calendar")
        elif path == "/recurring.ics":
            self.reply(200, RECURRING, "text/calendar")
        elif path == "/events.json":
            self.reply(200, json.dumps(FOREIGN), "application/json")
        elif path == "/recurring-utc.ics":
            self.reply(200, RECURRING_UTC, "text/calendar")
        elif path == "/atom.xml":
            self.reply(200, ATOM, "application/atom+xml")
        elif path == "/wp-json/tribe/events/v1/events":
            self.reply(200, json.dumps(TRIBE), "application/json")
        elif path == "/month":
            self.reply(200, f'''<div data-mec-cell="{STAMP}"><a href="{CollectorTest.base}/missing-detail">
                <h4 class="mec-event-title">Quiz Night</h4></a></div>''')
        elif path == "/theater":
            self.reply(200, EVENTS_MANAGER if "pno=" not in self.path else "<html></html>")
        elif path == "/library":
            self.reply(200, LIBRARY if "page=" not in self.path else "<html></html>")
        elif path == "/denied":
            self.reply(403, "no")
        elif path == "/flaky":
            self.reply(200 if os.path.exists(FLAKY_OK) else 500, ICS, "text/calendar")
        else:
            self.reply(404, "missing")

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        Site.seen.append(("POST", self.path, body, self.headers.get("Authorization")))
        if self.path != "/v2/scrape":
            return self.reply(404, "missing")
        if "bad-key" in (self.headers.get("Authorization") or ""):
            return self.reply(401, json.dumps({"success": False, "error": "Unauthorized"}), "application/json")
        formats = body["formats"]
        if formats == ["rawHtml"]:
            data = {"rawHtml": EVENTS_MANAGER if "pno=" not in body["url"] else "<html></html>",
                    "metadata": {"statusCode": 200}}
        else:
            assert formats[0]["type"] == "json" and "schema" in formats[0]
            data = {"json": {"events": [
                {"title": "Gallery Opening", "date": DAY, "time": "6:00 PM", "location": "Arts Center",
                 "url": "https://arts.example/gallery-opening", "cost": "Free"},
                {"title": "Undated thing", "date": ""}]},
                "metadata": {"statusCode": 200}}
        self.reply(200, json.dumps({"success": True, "data": data}), "application/json")


FLAKY_OK = ""


class CollectorTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        global FLAKY_OK
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), Site)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"
        cls.tmp = tempfile.TemporaryDirectory()
        cls.dir = Path(cls.tmp.name)
        FLAKY_OK = str(cls.dir / "flaky-ok")
        os.environ["FIRECRAWL_API_URL"] = cls.base
        os.environ.pop("FIRECRAWL_API_KEY", None)
        load_adapters()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.tmp.cleanup()

    def settings(self):
        return {"timezone": "America/Chicago", "user_agent": "TestCalendar/1.0",
                "sources_file": self.dir / "sources.json", "data": self.dir / "data"}

    def source(self, **fields):
        return {"name": "Test Source", "category": "events", "locality": "local",
                "location_default": "Somewhere", **fields}

    def run_one(self, **fields):
        return collect.run_source("test", self.source(**fields), self.settings())

    # -- records ------------------------------------------------------------
    def test_title_times(self):
        self.assertEqual(title_time("Board Meeting, 5-7 pm"), ("Board Meeting", "5:00 PM", "7:00 PM"))
        self.assertEqual(title_time("Lunch 11-1 pm"), ("Lunch 11-1 pm", "", ""))  # ambiguous: untouched

    def test_times_are_tidied_but_never_guessed(self):
        cases = {"7-9 pm": ("7:00 PM", "9:00 PM"), "10am to noon": ("10:00 AM", "12:00 PM"),
                 "1:30-3 pm": ("1:30 PM", "3:00 PM"), "19:00": ("19:00", ""), "all day": ("All Day", ""),
                 # Across noon, or with no am/pm at all, the text is left alone.
                 "11-1 pm": ("11-1 pm", ""), "9-5": ("9-5", ""), "Doors at 7": ("Doors at 7", "")}
        for text, want in cases.items():
            self.assertEqual(eventmodel.split_times(text), want, text)
        event = eventmodel.make_event("k", self.source(), "Concert", date=DAY, time="7pm", end_time="9:30 p.m.")
        self.assertEqual((event["time"], event["end_time"]), ("7:00 PM", "9:30 PM"))

    def test_context_date_helper(self):
        from registry import Context
        ctx = Context("k", self.source(), TZ, "TestCalendar/1.0", self.dir)
        self.assertEqual(ctx.parse_date("March 5, 2027"), "2027-03-05")
        self.assertEqual(ctx.parse_date("3/5/2027"), "2027-03-05")
        self.assertEqual(ctx.parse_date("not a date"), "")
        # No year: the next time that day comes around.
        long_ago = (datetime.now(TZ) - timedelta(days=120))
        rolled = ctx.parse_date(long_ago.strftime("%B %-d"))
        self.assertEqual(rolled[:4], str(long_ago.year + 1))
        self.assertEqual(ctx.parse_time("6:30pm\u20138pm"), ("6:30 PM", "8:00 PM"))

    def test_from_record_reads_common_shapes(self):
        src = self.source(url="https://example.org/events")
        event = eventmodel.from_record("k", src, {
            "name": "Jazz Night", "startDate": "2026-12-05T19:00:00-06:00",
            "endDate": "2026-12-05T21:00:00-06:00", "status": "https://schema.org/EventCancelled",
            "location": {"name": "Hall", "address": {"streetAddress": "1 Dock St", "addressLocality": "Riverton"}},
            "price": "0", "tags": "music, jazz", "id": 9}, TZ)
        self.assertEqual((event["title"], event["date"], event["time"], event["end_time"]),
                         ("Jazz Night", "2026-12-05", "19:00", "21:00"))
        self.assertEqual(event["location"], "Hall, 1 Dock St, Riverton")
        self.assertEqual((event["status"], event["cost"], event["tags"]), ("canceled", "Free", ["music", "jazz"]))
        self.assertEqual(event["url"], "https://example.org/events")
        # UTC is converted to the site's zone; the date moves with it.
        self.assertEqual(eventmodel.parse_moment("2026-12-05T01:00:00Z", TZ), ("2026-12-04", "19:00"))
        self.assertIsNone(eventmodel.from_record("k", src, {"name": "No date"}, TZ))
        # A foreign id keeps the event's identity when its title changes.
        renamed = eventmodel.from_record("k", src, {"name": "Jazz Evening", "startDate": "2026-12-06", "id": 9}, TZ)
        self.assertEqual(renamed["id"], event["id"])

    # -- adapters -----------------------------------------------------------
    def test_ics(self):
        result = self.run_one(type="ics", feed=self.base + "/feed.ics")
        self.assertEqual(result["status"], "ok")
        events = {e["title"]: e for e in result["events"]}
        walk = events["Bird Walk, with coffee"]
        self.assertEqual((walk["date"], walk["time"], walk["end_time"]), (DAY, "8:30 AM", "10:00 AM"))
        self.assertEqual(walk["location"], "Pine Hollow Nature Center, 9 Trail Rd")
        self.assertEqual(walk["url"], "https://nature.example/bird-walk")
        # 01:00 UTC is the evening before in Chicago, and it was canceled by the organizer.
        talk = events["Night Sky Talk"]
        self.assertEqual(talk["date"], (SOON - timedelta(days=1)).strftime("%Y-%m-%d"))
        self.assertEqual(talk["status"], "canceled")
        self.assertEqual(events["Trail Cleanup Day"]["time"], "")
        self.assertTrue(walk["checked_at"])

    def test_ics_recurring_and_skip_rule(self):
        result = self.run_one(type="ics_recurring", feed=self.base + "/recurring.ics",
                              recur_horizon=30, skip_title_re="staff only")
        by_date = {e["date"]: e for e in result["events"]}
        self.assertTrue(all(e["title"] == "Trivia Night" for e in result["events"]))
        # The occurrence the organizer removed is listed as canceled, so a
        # listing already on the calendar does not stay "scheduled".
        self.assertEqual(by_date[DAY].get("status"), "canceled")
        self.assertNotIn("status", by_date[(SOON + timedelta(days=7)).strftime("%Y-%m-%d")])
        quiet = self.run_one(type="ics_recurring", feed=self.base + "/recurring.ics", recur_horizon=30,
                             skip_title_re="staff only", removed_as_canceled=False)
        self.assertNotIn(DAY, {e["date"] for e in quiet["events"]})
        self.assertEqual({e["time"] for e in result["events"]}, {"7:00 PM"})

    def test_markup_adapters(self):
        theater = self.run_one(type="events_manager", url=self.base + "/theater")
        self.assertEqual([(e["title"], e["date"], e["time"], e["url"]) for e in theater["events"]],
                         [("Spring Play", DAY, "7:30 PM", "https://theater.example/events/spring-play/")])
        library = self.run_one(type="librarycalendar", url=self.base + "/library")
        story = library["events"][0]
        self.assertEqual((story["title"], story["date"], story["time"], story["end_time"], story["audience"]),
                         ("Story Time", DAY, "10:00 AM", "10:45 AM", "Kids"))
        self.assertEqual(story["url"], self.base + "/event/story-time-7")

    def test_json_url_with_map_and_path(self):
        fields = dict(events_path="data.items",
                      map={"title": "headline", "start": "when.begin", "end": "when.finish", "location": "place"})
        result = self.run_one(type="json", feed=self.base + "/events.json", **fields)
        self.assertEqual(len(result["events"]), 1)
        jazz = result["events"][0]
        self.assertEqual((jazz["title"], jazz["date"], jazz["time"], jazz["end_time"], jazz["cost"]),
                         ("Jazz Night", DAY, "19:00", "21:00", "Free"))
        self.assertEqual(jazz["location"], "Riverfront Hall, 1 Dock St")
        (self.dir / "drop.json").write_text(json.dumps([{"title": "From a file", "date": DAY, "time": "9:00 AM"}]))
        local = self.run_one(type="json", path="drop.json")
        self.assertEqual((local["status"], local["events"][0]["title"]), ("ok", "From a file"))

    def test_command(self):
        program = f"import json,os;print(json.dumps({{'events':[{{'name':os.environ['CALENDAR_SOURCE_KEY'],'start':'{DAY} 18:00'}}]}}))"
        result = self.run_one(type="command", command=[sys.executable, "-c", program])
        self.assertEqual(result["status"], "ok")
        self.assertEqual((result["events"][0]["title"], result["events"][0]["time"]), ("test", "18:00"))
        failed = self.run_one(type="command", command=[sys.executable, "-c", "raise SystemExit(3)"])
        self.assertEqual((failed["status"], failed["events"]), ("failed", None))

    def test_firecrawl_extract_and_fetch(self):
        extract = self.run_one(type="firecrawl", url="https://arts.example/whats-on", prompt="Public events only.")
        self.assertEqual(extract["status"], "ok")
        self.assertEqual([(e["title"], e["time"], e["cost"]) for e in extract["events"]],
                         [("Gallery Opening", "6:00 PM", "Free")])
        request = [s for s in Site.seen if isinstance(s, tuple)][-1]
        self.assertIsNone(request[3])  # no key set: no Authorization header at all
        self.assertIn("Public events only.", request[2]["formats"][0]["prompt"])
        # Firecrawl as the fetcher for a built-in parser.
        fetched = self.run_one(type="events_manager", fetch="firecrawl", url="https://theater.example/events/",
                               firecrawl={"wait_ms": 1500})
        self.assertEqual(fetched["events"][0]["title"], "Spring Play")
        request = [s for s in Site.seen if isinstance(s, tuple) and s[2]["formats"] == ["rawHtml"]][0]
        self.assertEqual(request[2]["waitFor"], 1500)

    def test_firecrawl_service_error_is_failed_not_held(self):
        os.environ["FIRECRAWL_API_KEY"] = "bad-key"
        try:
            result = self.run_one(type="firecrawl", url="https://arts.example/whats-on")
        finally:
            del os.environ["FIRECRAWL_API_KEY"]
        self.assertEqual((result["status"], result["events"]), ("failed", None))
        self.assertIn("401", result["message"])

    def test_refusal_puts_source_on_hold(self):
        result = self.run_one(type="ics", feed=self.base + "/denied")
        self.assertEqual((result["status"], result["events"], result["http_statuses"]), ("held", None, [403]))

    def test_rules_and_window(self):
        (self.dir / "many.json").write_text(json.dumps([
            {"title": "Parade", "date": DAY, "location": "Main Street, Riverton"},
            {"title": "Riverfront Concert", "date": DAY, "location": ""},
            {"title": "Ancient", "date": "2001-01-01"},
            {"title": "Private rehearsal", "date": DAY}]))
        result = self.run_one(type="json", path="many.json", locality="nearby", skip_title_re="^private",
                              locality_rules=[{"location_match": "riverton", "locality": "local"}],
                              location_rules=[{"title_match": "riverfront", "location": "Riverfront Park"}])
        events = {e["title"]: e for e in result["events"]}
        self.assertEqual(sorted(events), ["Parade", "Riverfront Concert"])
        self.assertEqual(events["Parade"]["locality"], "local")
        self.assertEqual(events["Riverfront Concert"]["location"], "Riverfront Park")

    def test_check_reports_mistakes(self):
        found = collect.problems({"Bad Key": {"name": "x", "type": "ics"},
                                  "ok": {"type": "nonsense", "name": "y"},
                                  "lib": {"name": "z", "type": "librarycalendar", "url": "https://x.example"}})
        self.assertEqual(len(found), 3)
        self.assertTrue(any('needs "feed"' in line for line in found))
        self.assertEqual(collect.problems({"x": {"name": "No type"}}), ['x: needs a "type". Run --list to see the types.'])

    def test_recurring_feed_edge_cases(self):
        result = self.run_one(type="ics_recurring", feed=self.base + "/recurring-utc.ics", recur_horizon=30)
        jam = {e["date"]: e for e in result["events"] if e["title"] == "Jam Session"}
        # An exception date written in UTC still matches the evening it removes.
        self.assertEqual(jam[SOON.strftime("%Y-%m-%d")].get("status"), "canceled")
        # A single occurrence the organizer canceled is said to be canceled.
        self.assertEqual(jam[(SOON + timedelta(days=7)).strftime("%Y-%m-%d")].get("status"), "canceled")
        self.assertNotIn("status", jam[(SOON + timedelta(days=14)).strftime("%Y-%m-%d")])
        # A one-off event beyond the repeat horizon is not lost.
        gala = [e for e in result["events"] if e["title"] == "Spring Gala"]
        self.assertEqual([(e["date"], e["time"]) for e in gala], [(FAR.strftime("%Y-%m-%d"), "6:00 PM")])
        fair = self.run_one(type="ics", feed=self.base + "/recurring-utc.ics")
        days = [e for e in fair["events"] if e["title"] == "Three Day Fair"][0]
        self.assertEqual(days["end_date"], (SOON + timedelta(days=2)).strftime("%Y-%m-%d"))

    def test_atom_and_events_calendar_api(self):
        atom = self.run_one(type="rss", feed=self.base + "/atom.xml")
        self.assertEqual([(e["title"], e["date"], e["url"], e["description"]) for e in atom["events"]],
                         [("Poetry & Pie", DAY, "https://cafe.example/poetry", "Open mic.")])
        parks = self.run_one(type="tribe_api", url=self.base + "/events/")
        events = {e["title"]: e for e in parks["events"]}
        self.assertEqual((events["River Festival"]["time"], events["River Festival"]["all_day"]), ("All Day", True))
        self.assertEqual((events["Guided Hike"]["time"], events["Guided Hike"]["end_time"]), ("9:00 AM", "11:00 AM"))
        self.assertEqual(events["Guided Hike"]["location"], "North Trailhead, Lakeside")

    def test_an_optional_page_may_fail(self):
        # The month page is fine; the event's own page is missing. The event is
        # kept with no time, instead of the whole source being discarded.
        result = self.run_one(type="mec", url=self.base + "/month")
        self.assertEqual(result["status"], "ok")
        self.assertEqual([(e["title"], e["time"]) for e in result["events"]], [("Quiz Night", "")])

    def test_records_are_read_carefully(self):
        src = self.source()
        read = lambda record: eventmodel.from_record("k", src, record, TZ)
        both = read({"title": "A", "date": "2027-03-05", "start_time": "7:00 PM", "end": "9pm"})
        self.assertEqual((both["date"], both["time"], both["end_time"]), ("2027-03-05", "7:00 PM", "9:00 PM"))
        # A clock alone is not a date: no event is made up for "today".
        self.assertIsNone(read({"title": "B", "start_time": "7:00 PM"}))
        listed = read({"title": "C", "start": "2027-03-05T19:00:00",
                       "location": [{"name": "Hall", "address": "1 Dock St"}, "Room 2"],
                       "organizer": [{"name": "Arts Council"}]})
        self.assertEqual((listed["location"], listed["organizer"]), ("Hall, 1 Dock St, Room 2", "Arts Council"))
        self.assertEqual(eventmodel.split_times("All-day"), ("All Day", ""))
        self.assertEqual(read({"title": "D", "date": "2027-03-05"})["locality"], "local")  # the source says so
        unset = dict(src)
        del unset["locality"]
        self.assertEqual(eventmodel.from_record("k", unset, {"title": "D", "date": "2027-03-05"}, TZ)["locality"], "")

    def test_sessions_with_one_site_id_stay_separate(self):
        days = [(SOON + timedelta(days=n)).strftime("%Y-%m-%d") for n in (0, 7, 14)]
        (self.dir / "swim.json").write_text(json.dumps(
            [{"id": "prog-7", "title": "Swim Lessons", "date": day, "time": "9:00 AM"} for day in days]
            + [{"title": "Loose date", "date": SOON.strftime("%Y-%-m-%-d")}, {"title": " ", "date": days[0]}]))
        result = self.run_one(type="json", path="swim.json")
        swim = [e for e in result["events"] if e["title"] == "Swim Lessons"]
        self.assertEqual(len({e["id"] for e in swim}), 3)
        again = self.run_one(type="json", path="swim.json")
        self.assertEqual(sorted(e["id"] for e in again["events"]), sorted(e["id"] for e in result["events"]))
        # Dates leave the collector in one form, and a blank title never does.
        self.assertEqual([e["date"] for e in result["events"] if e["title"] == "Loose date"], [DAY])
        self.assertEqual(len(result["events"]), 4)
        # The data is as fresh as the file.
        self.assertLess(result["checked_at"], datetime.now(ZoneInfo("UTC")).isoformat())

    def test_date_without_a_year(self):
        from registry import Context
        ctx = Context("k", self.source(), TZ, "TestCalendar/1.0", self.dir)
        today = ctx.today()
        last_week = today - timedelta(days=5)
        self.assertEqual(ctx.parse_date(last_week.strftime("%B %-d")), last_week.isoformat())
        ahead = today + timedelta(days=200)
        self.assertEqual(ctx.parse_date(ahead.strftime("%b %-d")), ahead.isoformat())
        self.assertIn(ctx.parse_date("Feb 29"), ("", f"{today.year}-02-29", f"{today.year + 1}-02-29", f"{today.year - 1}-02-29"))

    def test_missing_key_is_a_failure_not_a_refusal(self):
        os.environ.pop("NO_SUCH_KEY", None)
        result = self.run_one(type="json", feed=self.base + "/events.json",
                              headers={"Authorization": "Bearer ${NO_SUCH_KEY}"})
        self.assertEqual((result["status"], result["http_statuses"]), ("failed", []))

    # -- the whole run ------------------------------------------------------
    def collect(self, *flags):
        env = {**os.environ, "CALENDAR_TIMEZONE": "America/Chicago"}
        return subprocess.run(
            [sys.executable, str(COLLECTORS / "collect.py"), "--sources", str(self.dir / "sources.json"),
             "--data", str(self.dir / "data"), *flags], capture_output=True, text=True, env=env, timeout=120)

    @staticmethod
    def age_attempts(data, hours):
        """Move every saved attempt back, as if that much time had passed."""
        file = data / "pipeline-sources.json"
        statuses = json.loads(file.read_text())
        for status in statuses.values():
            if isinstance(status, dict) and status.get("attempted_at"):
                when = datetime.fromisoformat(status["attempted_at"].replace("Z", "+00:00"))
                status["attempted_at"] = (when - timedelta(hours=hours)).isoformat()
        file.write_text(json.dumps(statuses))

    def test_full_run_keeps_last_good_and_respects_holds(self):
        plugins = self.dir / "plugins"
        plugins.mkdir()
        (plugins / "broken.py").write_text("def oops(:\n")  # must not stop the others
        (plugins / "hello.py").write_text(
            "from registry import adapter\n\n@adapter('hello')\ndef hello(ctx):\n"
            f"    ctx.mark_checked()\n    return [ctx.event('Plugin event', date='{DAY}', time='7:00 PM')]\n")
        os.environ["CALENDAR_PLUGINS"] = str(plugins)
        self.addCleanup(os.environ.pop, "CALENDAR_PLUGINS", None)
        (self.dir / "sources.json").write_text(json.dumps({
            "_comment": "ignored",
            "flaky": self.source(name="Flaky Feed", type="ics", feed=self.base + "/flaky"),
            # On another site than the others ("localhost"): a refusal makes
            # every source of the refusing site wait.
            "denied": self.source(name="Denied", type="ics", feed=self.base.replace("127.0.0.1", "localhost") + "/denied"),
            "club": self.source(name="Garden Club", type="manual"),
            "plugin": self.source(name="Plugin", type="hello", enrich=True)}))
        Path(FLAKY_OK).write_text("")

        first = self.collect()
        self.assertEqual(first.returncode, 0, first.stderr)
        data = self.dir / "data"
        events = json.loads((data / "pipeline-events.json").read_text())
        statuses = json.loads((data / "pipeline-sources.json").read_text())
        self.assertEqual(sorted({e["source_key"] for e in events}), ["flaky", "plugin"])
        self.assertEqual({k: v["status"] for k, v in statuses.items()},
                         {"flaky": "ok", "denied": "held", "club": "manual-refresh-required", "plugin": "ok"})
        self.assertTrue(statuses["plugin"]["enrich"])
        checked = statuses["flaky"]["checked_at"]
        self.assertEqual(oct((data / "pipeline-events.json").stat().st_mode & 0o777), "0o600")
        self.assertEqual(oct(data.stat().st_mode & 0o777), "0o700")
        self.assertEqual(oct((data / "collector.lock").stat().st_mode & 0o777), "0o600")
        self.assertIn("plugin not loaded", first.stderr)

        # Seven hours later (the saved attempts are moved back; a source is
        # read when its interval since the last attempt has passed) the
        # feed breaks: its events stay, the last good check time stays.
        self.age_attempts(data, hours=7)
        os.remove(FLAKY_OK)
        denied_before = sum(1 for s in Site.seen if s == "/denied")
        second = self.collect()
        self.assertEqual(second.returncode, 0, second.stderr)
        events = json.loads((data / "pipeline-events.json").read_text())
        statuses = json.loads((data / "pipeline-sources.json").read_text())
        self.assertEqual(sum(e["source_key"] == "flaky" for e in events), 3)
        self.assertEqual((statuses["flaky"]["status"], statuses["flaky"]["checked_at"]), ("failed", checked))
        # A source on hold is left alone until someone asks.
        self.assertEqual(sum(1 for s in Site.seen if s == "/denied"), denied_before)
        self.collect("--retry-held", "--source", "denied")
        self.assertEqual(sum(1 for s in Site.seen if s == "/denied"), denied_before + 1)

        # --try prints and saves nothing; --forget removes one source.
        before = (data / "pipeline-events.json").read_text()
        tried = self.collect("--try", "plugin")
        self.assertIn("Plugin event", tried.stdout)
        self.assertEqual((data / "pipeline-events.json").read_text(), before)
        self.collect("--forget", "plugin")
        events = json.loads((data / "pipeline-events.json").read_text())
        self.assertNotIn("plugin", {e["source_key"] for e in events})
        statuses = json.loads((data / "pipeline-sources.json").read_text())
        self.assertEqual(statuses["_forgotten"], ["plugin"])  # the server drops its events at once
        self.collect("--source", "plugin")  # collected again: remembered again
        statuses = json.loads((data / "pipeline-sources.json").read_text())
        self.assertEqual(statuses["_forgotten"], [])
        self.assertTrue(statuses["denied"]["holds_cleared_at"])  # set by the --retry-held run above

    def test_try_with_saved_page(self):
        (self.dir / "page.html").write_text(EVENTS_MANAGER)
        (self.dir / "sources.json").write_text(json.dumps({
            "theater": self.source(name="Theater", type="events_manager", url="https://theater.example/events/")}))
        tried = self.collect("--try", "theater", "--fixture", str(self.dir / "page.html"), "--json")
        self.assertEqual(tried.returncode, 0, tried.stderr + tried.stdout)
        self.assertEqual(json.loads(tried.stdout)[0]["title"], "Spring Play")


if __name__ == "__main__":
    unittest.main()
