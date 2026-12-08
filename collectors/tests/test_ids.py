"""Event ids from run to run: what keeps an id, and what may never take one.

Followers and saved plans hang on ids, so an event must keep its id when
nothing about it changed, and an occurrence of a repeating series must never
take over the id of another occurrence.

    python3 -m unittest discover -s collectors/tests
"""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import date, datetime, time, timedelta
from pathlib import Path
from unittest import mock
from zoneinfo import ZoneInfo

COLLECTORS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(COLLECTORS))

import collect  # noqa: E402
import registry  # noqa: E402
from eventmodel import CONTINUES_MARK, SERIES_MARK, event_id, unique_ids  # noqa: E402

TZ = ZoneInfo("America/Chicago")
SETTINGS = {"timezone": "America/Chicago", "user_agent": "Test/1.0", "sources_file": None, "data": None}
LIBRARY = "https://www.rivertonlibrary.example/events"


def frozen_at(moment):
    """A datetime class whose ``now()`` is ``moment``: the clock for one run."""
    class Frozen(datetime):
        @classmethod
        def now(cls, tz=None):
            return moment.astimezone(tz) if tz else moment.replace(tzinfo=None)
    return Frozen


def soon(days):
    return datetime.now(TZ) + timedelta(days=10 + days)


def stamp(days):
    return soon(days).strftime("%Y%m%d")


def day(days):
    return soon(days).strftime("%Y-%m-%d")


class IdTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        registry.load_adapters()
        cls.tmp = tempfile.TemporaryDirectory()
        cls.dir = Path(cls.tmp.name)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def read(self, key, src, feed_text, at=None):
        """Run one source against a saved feed, as the collector would at ``at``."""
        at = at or datetime.now(TZ)
        feed = self.dir / f"{key}.ics"
        feed.write_text(feed_text, encoding="utf-8")
        fetch = collect.FixtureFetcher(src, "Test/1.0", feed)
        with mock.patch.object(collect, "datetime", frozen_at(at)), \
                mock.patch.object(registry, "datetime", frozen_at(at)):
            result = collect.run_source(key, src, SETTINGS, fetch=fetch)
        self.assertEqual(result["status"], "ok", result)
        return result["events"]

    def test_monthly_series_occurrences_keep_their_own_ids(self):
        first = (datetime.now(TZ).date() + timedelta(days=40)).replace(day=1)
        following = (first + timedelta(days=32)).replace(day=1)
        meeting = datetime.combine(first, time(9), TZ)
        title = "Riverton Garden Club Meeting"
        feed = f"""BEGIN:VCALENDAR
BEGIN:VEVENT
UID:club-1
SUMMARY:{title}
DTSTART;TZID=America/Chicago:{meeting:%Y%m%dT%H%M%S}
DURATION:PT1H
RRULE:FREQ=MONTHLY;COUNT=3
URL:https://www.rivertongardenclub.example/meetings
END:VEVENT
END:VCALENDAR
"""
        src = {"name": "Riverton Garden Club", "type": "ics_recurring",
               "feed": "https://www.rivertongardenclub.example/club.ics",
               "url": "https://www.rivertongardenclub.example/", "recur_horizon": 30}
        # Four weeks ahead of the meeting: it is the only one in the window.
        at_first = meeting - timedelta(days=28) + timedelta(hours=3)
        fresh = self.read("club", src, feed, at_first)
        self.assertEqual([e["date"] for e in fresh], [first.isoformat()])
        events = collect.merge_source([], "club", fresh, at_first.date())
        meeting_id = events[0]["id"]
        # A month later, two days after that meeting: only next month's is in
        # the window, while this one still counts as recent and has the same page.
        at_second = at_first + timedelta(days=30)
        fresh = self.read("club", src, feed, at_second)
        self.assertEqual([e["date"] for e in fresh], [following.isoformat()])
        events = collect.merge_source(events, "club", fresh, at_second.date())
        by_date = {e["date"]: e for e in events}
        self.assertEqual(sorted(by_date), [first.isoformat(), following.isoformat()])
        self.assertEqual(by_date[first.isoformat()]["id"], meeting_id)  # not renamed
        self.assertEqual(by_date[following.isoformat()]["id"], event_id("club", title, following.isoformat()))
        self.assertFalse(any(SERIES_MARK in e for e in events))

    def test_ids_saved_before_this_update_are_kept(self):
        library_feed = f"""BEGIN:VCALENDAR
BEGIN:VEVENT
UID:knit-1
SUMMARY:Riverton Knitting Circle
DTSTART;TZID=America/Chicago:{stamp(0)}T140000
RRULE:FREQ=WEEKLY;COUNT=3
URL:https://www.rivertonlibrary.example/knitting
END:VEVENT
BEGIN:VEVENT
UID:knit-1
RECURRENCE-ID;TZID=America/Chicago:{stamp(7)}T140000
SUMMARY:Riverton Knitting Circle
DTSTART;TZID=America/Chicago:{stamp(8)}T140000
END:VEVENT
BEGIN:VEVENT
UID:fair-1
SUMMARY:Riverton Craft Fair
DTSTART;TZID=America/Chicago:{stamp(3)}T100000
URL:https://www.rivertonlibrary.example/craft-fair
END:VEVENT
BEGIN:VEVENT
UID:talk-1
SUMMARY:Riverton Author Talk
DTSTART;TZID=America/Chicago:{stamp(4)}T190000
URL:https://www.rivertonlibrary.example/author-talk
END:VEVENT
BEGIN:VEVENT
UID:sale-1
SUMMARY:Riverton Book Sale
DTSTART;TZID=America/Chicago:{stamp(5)}T090000
END:VEVENT
END:VCALENDAR
"""
        museum_feed = f"""BEGIN:VCALENDAR
BEGIN:VEVENT
SUMMARY:Riverton Map Exhibit
DTSTART;TZID=America/Chicago:{stamp(1)}T100000
URL:https://www.rivertonmuseum.example/maps
END:VEVENT
BEGIN:VEVENT
SUMMARY:Riverton Quilt Talk
DTSTART;TZID=America/Chicago:{stamp(2)}T180000
URL:/events/42
END:VEVENT
BEGIN:VEVENT
SUMMARY:Riverton Members Night
DTSTART;TZID=America/Chicago:{stamp(2)}T190000
END:VEVENT
END:VCALENDAR
"""
        library = {"name": "Riverton Library", "type": "ics_recurring",
                   "feed": "https://www.rivertonlibrary.example/feed.ics", "url": LIBRARY}
        museum = {"name": "Riverton Museum", "type": "ics",
                  "feed": "https://www.rivertonmuseum.example/feed.ics", "url": "https://www.rivertonmuseum.example/"}

        def saved(key, title, days, clock, url, id_title=None):
            return {"id": event_id(key, id_title or title, day(days)), "source_key": key,
                    "title": title, "date": day(days), "time": clock, "url": url}

        # What the collector saved before this update: ics_recurring gave every
        # event the source's page. The author talk keeps an id from an earlier
        # rename ("Riverton Author Visit").
        before = [
            saved("library", "Riverton Knitting Circle", 0, "2:00 PM", LIBRARY),
            saved("library", "Riverton Knitting Circle", 8, "2:00 PM", LIBRARY),
            saved("library", "Riverton Knitting Circle", 14, "2:00 PM", LIBRARY),
            saved("library", "Riverton Craft Fair", 3, "10:00 AM", LIBRARY),
            saved("library", "Riverton Author Talk", 4, "7:00 PM", LIBRARY, id_title="Riverton Author Visit"),
            saved("library", "Riverton Book Sale", 5, "9:00 AM", LIBRARY),
            saved("museum", "Riverton Map Exhibit", 1, "10:00 AM", "https://www.rivertonmuseum.example/maps"),
            saved("museum", "Riverton Quilt Talk", 2, "6:00 PM", "/events/42"),
            saved("museum", "Riverton Members Night", 2, "7:00 PM", "https://www.rivertonmuseum.example/"),
        ]
        ids = {(e["source_key"], e["title"], e["date"]): e["id"] for e in before}
        events = [dict(e) for e in before]
        for _ in range(2):  # the first run after the update, and the next one
            events = collect.merge_source(events, "library", self.read("library", library, library_feed), date.today())
            events = collect.merge_source(events, "museum", self.read("museum", museum, museum_feed), date.today())
            self.assertEqual({(e["source_key"], e["title"], e["date"]): e["id"] for e in events}, ids)
            self.assertEqual(len(events), len(before))
            self.assertFalse(any(key.startswith("_") for e in events for key in e))
        links = {e["title"] + " " + e["date"]: e["url"] for e in events}
        knitting = "https://www.rivertonlibrary.example/knitting"
        self.assertEqual([links[f"Riverton Knitting Circle {day(n)}"] for n in (0, 8, 14)], [knitting] * 3)
        self.assertEqual(links[f"Riverton Author Talk {day(4)}"], "https://www.rivertonlibrary.example/author-talk")
        self.assertEqual(links[f"Riverton Book Sale {day(5)}"], LIBRARY)
        self.assertEqual(links[f"Riverton Quilt Talk {day(2)}"], "/events/42")  # ics links as before

    def test_page_rule(self):
        today = date(2027, 3, 1)

        def event(event_id_, title, when, clock, url, **more):
            return {"id": event_id_, "source_key": "k", "title": title, "date": when, "time": clock,
                    "url": url, **more}

        page = "https://www.rivertonbookclub.example/next"
        old = [event("a", "Riverton Book Club", "2027-03-05", "7:00 PM", page)]
        # A renamed event on the same page keeps its id, as before.
        renamed = collect.merge_source(old, "k", [event("b", "Riverton Readers", "2027-03-05", "7:00 PM", page)],
                                       today)
        self.assertEqual([(e["id"], e["title"]) for e in renamed], [("a", "Riverton Readers")])
        # An occurrence of a series never takes over another's id that way.
        repeat = collect.merge_source(old, "k", [event("c", "Riverton Book Club", "2027-04-02", "7:00 PM", page,
                                                       **{SERIES_MARK: True})], today)
        self.assertEqual(sorted((e["id"], e["date"]) for e in repeat), [("a", "2027-03-05"), ("c", "2027-04-02")])
        self.assertFalse(any(SERIES_MARK in e for e in repeat))
        # An id another fresh event still has is never taken: no event is lost.
        both = collect.merge_source(old, "k", [
            event("a", "Riverton Book Club", "2027-03-05", "7:00 PM", page + "/book-club"),
            event("d", "Riverton Poetry Night", "2027-03-06", "8:00 PM", page)], today)
        self.assertEqual(sorted((e["id"], e["title"]) for e in both),
                         [("a", "Riverton Book Club"), ("d", "Riverton Poetry Night")])

    def test_try_shows_no_collector_marks(self):
        feed = self.dir / "weekly.ics"
        feed.write_text(f"""BEGIN:VCALENDAR
BEGIN:VEVENT
UID:yoga-1
SUMMARY:Riverton Chair Yoga
DTSTART;TZID=America/Chicago:20200106T100000
RRULE:FREQ=WEEKLY
END:VEVENT
END:VCALENDAR
""", encoding="utf-8")  # weekly since 2020: always some in the window, whatever the clock
        sources = self.dir / "sources.json"
        sources.write_text(json.dumps({"yoga": {"name": "Riverton Senior Center", "type": "ics_recurring",
                                                "feed": "https://www.rivertonseniors.example/feed.ics"}}))
        env = {**os.environ, "CALENDAR_TIMEZONE": "America/Chicago"}
        tried = subprocess.run([sys.executable, str(COLLECTORS / "collect.py"), "--sources", str(sources),
                                "--try", "yoga", "--fixture", str(feed), "--json"],
                               capture_output=True, text=True, env=env, timeout=120)
        self.assertEqual(tried.returncode, 0, tried.stderr)
        events = json.loads(tried.stdout)
        self.assertGreaterEqual(len(events), 8)
        self.assertFalse(any(key.startswith("_") for e in events for key in e))

    def test_ids_never_swap_or_double(self):
        today = date(2027, 3, 1)
        title = "Riverton Story Time"

        def listed(when, clock, url, where):
            return {"id": event_id("lib", title, when), "source_key": "lib", "title": title, "date": when,
                    "time": clock, "url": "https://www.rivertonlibrary.example/e/" + url, "location": where}

        def two_runs(first, second):
            saved = collect.merge_source([], "lib", unique_ids([dict(e) for e in first]), today)
            before = {(e["location"], e["date"]): e["id"] for e in saved}
            after = collect.merge_source([dict(e) for e in saved], "lib", unique_ids([dict(e) for e in second]),
                                         today)
            return before, after

        # Two branches list the same title, day and hour, each with its own
        # page; the next read lists them the other way round.
        north = listed("2027-03-05", "10:00 AM", "1", "North Branch")
        south = listed("2027-03-05", "10:00 AM", "2", "South Branch")
        before, after = two_runs([north, south], [south, north])
        self.assertEqual({(e["location"], e["date"]): e["id"] for e in after}, before)
        # One session moves onto the day of another with the same title,
        # at an hour before it or after it.
        for moved_to, other in (("9:00 AM", "10:00 AM"), ("10:00 AM", "11:00 AM")):
            monday = listed("2027-03-08", "10:00 AM", "1", "Room 1")
            wednesday = listed("2027-03-10", other, "2", "Room 2")
            moved = dict(monday, date="2027-03-10", time=moved_to, id=event_id("lib", title, "2027-03-10"))
            before, after = two_runs([monday, wednesday], [moved, wednesday])
            self.assertEqual({e["location"]: e["id"] for e in after},
                             {"Room 1": before[("Room 1", "2027-03-08")], "Room 2": before[("Room 2", "2027-03-10")]},
                             moved_to)

    def test_a_moved_occurrence_takes_over_the_original(self):
        title = "Riverton Pottery Class"
        series = f"""BEGIN:VEVENT
UID:pottery-1
SUMMARY:{title}
DTSTART;TZID=America/Chicago:{stamp(0)}T180000
DURATION:PT2H
RRULE:FREQ=WEEKLY;COUNT=4
URL:https://www.rivertonarts.example/pottery
END:VEVENT
"""

        def feed(override=""):
            return "BEGIN:VCALENDAR\n" + series + override + "END:VCALENDAR\n"

        def moved(to, extra=""):
            return f"""BEGIN:VEVENT
UID:pottery-1
RECURRENCE-ID;TZID=America/Chicago:{stamp(7)}T180000
SUMMARY:{title}
DTSTART;TZID=America/Chicago:{stamp(to)}T180000
{extra}END:VEVENT
"""

        src = {"name": "Riverton Arts Council", "type": "ics_recurring",
               "feed": "https://www.rivertonarts.example/feed.ics"}

        def run(events, text):
            events = collect.merge_source(events, "arts", self.read("arts", src, text), date.today())
            return events, {e["date"]: e for e in events}

        events, first = run([], feed())
        original = first[day(7)]["id"]
        # Moved from day 7 to day 8: the old copy is replaced, not left behind,
        # and its followers follow the moved class.
        events, moved_once = run(events, feed(moved(8)))
        self.assertNotIn(day(7), moved_once)
        self.assertEqual(moved_once[day(8)]["id"], original)
        self.assertEqual(len(events), 4)
        # The next read changes nothing.
        events, again = run(events, feed(moved(8)))
        self.assertEqual({d: e["id"] for d, e in again.items()}, {d: e["id"] for d, e in moved_once.items()})
        # Moved back: day 7 again, same id, no copy left on day 8.
        events, back = run(events, feed())
        self.assertEqual((sorted(back), back[day(7)]["id"]), (sorted(first), original))
        # Canceled where it stands: same id, listed as canceled.
        events, canceled = run(events, feed(moved(7, "STATUS:CANCELLED\n")))
        self.assertEqual((canceled[day(7)]["id"], canceled[day(7)]["status"]), (original, "canceled"))
        self.assertEqual(len(events), 4)
        # Canceled and moved at once: the move still takes the listing over.
        events, both = run(events, feed(moved(9, "STATUS:CANCELLED\n")))
        self.assertEqual((both[day(9)]["id"], both[day(9)]["status"]), (original, "canceled"))
        self.assertNotIn(day(7), both)
        self.assertFalse(any(key.startswith("_") for e in events for key in e))

    def test_a_move_from_outside_the_window_takes_nothing_over(self):
        title = "Riverton Book Club"
        now = datetime.now(TZ)
        past = (now - timedelta(days=5)).strftime("%Y%m%d")
        far = (now + timedelta(days=100)).strftime("%Y%m%d")
        soon_ = (now + timedelta(days=3)).strftime("%Y%m%d")
        series = f"""BEGIN:VEVENT
UID:books-1
SUMMARY:{title}
DTSTART;TZID=America/Chicago:{past}T180000
RRULE:FREQ=DAILY;INTERVAL=7
END:VEVENT
"""
        src = {"name": "Riverton Library", "type": "ics_recurring",
               "feed": "https://www.rivertonlibrary.example/books.ics", "recur_horizon": 30}
        # Read a week ago, when the meeting five days back was still ahead.
        earlier = self.read("books", src, "BEGIN:VCALENDAR\n" + series + "END:VCALENDAR\n",
                            now - timedelta(days=7))
        events = collect.merge_source([], "books", earlier, (now - timedelta(days=7)).date())
        past_day = (now - timedelta(days=5)).strftime("%Y-%m-%d")
        past_id = {e["date"]: e["id"] for e in events}[past_day]
        overrides = "".join(f"""BEGIN:VEVENT
UID:books-1
RECURRENCE-ID;TZID=America/Chicago:{original}T180000
SUMMARY:{title}
DTSTART;TZID=America/Chicago:{soon_}T{clock}
END:VEVENT
""" for original, clock in ((past, "190000"), (far, "200000")))
        fresh = self.read("books", src, "BEGIN:VCALENDAR\n" + series + overrides + "END:VCALENDAR\n")
        events = collect.merge_source(events, "books", fresh, now.date())
        on_soon = [e for e in events if e["date"] == (now + timedelta(days=3)).strftime("%Y-%m-%d")]
        self.assertEqual(sorted(e["time"] for e in on_soon), ["7:00 PM", "8:00 PM"])
        # The past meeting is left alone; the moves get ids of their own.
        self.assertEqual({e["date"]: e["id"] for e in events}[past_day], past_id)
        self.assertNotIn(past_id, {e["id"] for e in on_soon})
        self.assertEqual(len({e["id"] for e in events}), len(events))


if __name__ == "__main__":
    unittest.main()
