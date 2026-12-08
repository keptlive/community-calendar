"""Calendar feed details: extra dates (RDATE), each event's own link, and
DURATION. Hand-written feeds stand in for the organizers' sites.

    python3 -m unittest discover -s collectors/tests
"""
import sys
import tempfile
import time
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import collect  # noqa: E402
from adapters.feeds import _duration  # noqa: E402
from eventmodel import CONTINUES_MARK, SERIES_MARK  # noqa: E402
from registry import load_adapters  # noqa: E402

TZ = ZoneInfo("America/Chicago")
SOON = datetime.now(TZ) + timedelta(days=10)
SOURCE_PAGE = "https://www.rivertonseniors.example/calendar"


def stamp(days):
    """``YYYYMMDD``, ``days`` after SOON."""
    return (SOON + timedelta(days=days)).strftime("%Y%m%d")


def day(days):
    return (SOON + timedelta(days=days)).strftime("%Y-%m-%d")


def local_clock(days, utc_time):
    """The site's clock for a UTC time on that day, as the calendar writes it."""
    moment = datetime.strptime(stamp(days) + utc_time, "%Y%m%d%H%M").replace(tzinfo=timezone.utc)
    return moment.astimezone(TZ).strftime("%I:%M %p").lstrip("0")


YOGA = "Riverton Chair Yoga"
SERIES = f"""BEGIN:VCALENDAR
BEGIN:VEVENT
UID:yoga-1
SUMMARY:{YOGA}
DTSTART;TZID=America/Chicago:{stamp(-14)}T100000
DURATION:PT45M
RRULE:FREQ=WEEKLY;COUNT=5
RDATE:{stamp(2)}T160000Z
RDATE;TZID=America/New_York:{stamp(3)}T100000,{stamp(4)}T100000
RDATE;VALUE=PERIOD:{stamp(5)}T150000Z/PT2H
RDATE;VALUE=PERIOD:{stamp(6)}T150000Z/{stamp(6)}T170000Z
RDATE;TZID=America/Chicago:{stamp(8)}T100000
EXDATE;TZID=America/Chicago:{stamp(8)}T100000
RDATE;TZID=America/Chicago:{stamp(14)}T100000
URL:https://www.rivertonseniors.example/yoga
END:VEVENT
BEGIN:VEVENT
UID:yoga-1
RECURRENCE-ID;TZID=America/New_York:{stamp(3)}T100000
SUMMARY:{YOGA}
DTSTART;TZID=America/Chicago:{stamp(3)}T130000
DURATION:PT45M
URL:https://www.rivertonseniors.example/yoga-moved
END:VEVENT
BEGIN:VEVENT
UID:yoga-1
RECURRENCE-ID;TZID=America/Chicago:{stamp(7)}T100000
SUMMARY:{YOGA}
DTSTART;TZID=America/Chicago:{stamp(7)}T110000
END:VEVENT
BEGIN:VEVENT
UID:talk-1
SUMMARY:Riverton History Talk
DTSTART;TZID=America/Chicago:{stamp(1)}T190000
DTEND;TZID=America/Chicago:{stamp(1)}T203000
RDATE;TZID=America/Chicago:{stamp(9)}T190000
RDATE;TZID=America/Chicago:{stamp(100)}T190000
RDATE;VALUE=DATE:{stamp(20)}
END:VEVENT
BEGIN:VEVENT
UID:sale-1
SUMMARY:Riverton Book Sale
DTSTART;VALUE=DATE:{stamp(0)}
DTEND;VALUE=DATE:{stamp(1)}
RRULE:FREQ=YEARLY;COUNT=1
RDATE;VALUE=DATE:{stamp(11)}
RDATE;VALUE=DATE:{stamp(12)}
EXDATE;VALUE=DATE:{stamp(12)}
END:VEVENT
BEGIN:VEVENT
UID:choir-1
SUMMARY:Riverton Choir Rehearsal
DTSTART;TZID=America/Chicago:{stamp(2)}T180000
RRULE:FREQ=WEEKLY;COUNT=2
RDATE;TZID=America/Chicago:{stamp(5)}T180000
STATUS:CANCELLED
URL:javascript:alert(1)
END:VEVENT
END:VCALENDAR
"""

WALK_ON = "Walk on. " * 400
LENGTHS = f"""BEGIN:VCALENDAR
BEGIN:VEVENT
SUMMARY:Riverton Pottery Class
DTSTART;TZID=America/Chicago:{stamp(1)}T190000
DURATION:PT1H30M
URL:https://www.rivertonarts.example/pottery
END:VEVENT
BEGIN:VEVENT
SUMMARY:Riverton Quilt Show
DTSTART;VALUE=DATE:{stamp(2)}
DURATION:P3D
END:VEVENT
BEGIN:VEVENT
SUMMARY:Riverton Art Week
DTSTART;VALUE=DATE:{stamp(3)}
DURATION:P1W
END:VEVENT
BEGIN:VEVENT
SUMMARY:Riverton Bake Sale
DTSTART;VALUE=DATE:{stamp(4)}
DURATION:P1D
END:VEVENT
BEGIN:VEVENT
SUMMARY:Riverton Story Hour
DTSTART;TZID=America/Chicago:{stamp(5)}T100000
DURATION:PT45M
END:VEVENT
BEGIN:VEVENT
SUMMARY:Riverton Mystery Meeting
DTSTART;TZID=America/Chicago:{stamp(6)}T190000
DURATION:about an hour
END:VEVENT
BEGIN:VEVENT
SUMMARY:Riverton Backwards Meeting
DTSTART;TZID=America/Chicago:{stamp(6)}T200000
DURATION:-PT1H
END:VEVENT
BEGIN:VEVENT
SUMMARY:Riverton Both Ends
DTSTART;TZID=America/Chicago:{stamp(7)}T190000
DTEND;TZID=America/Chicago:{stamp(7)}T200000
DURATION:PT3H
END:VEVENT
BEGIN:VEVENT
SUMMARY:Riverton Lantern Weekend
DTSTART;TZID=America/Chicago:{stamp(8)}T170000
DURATION:P2DT1H
END:VEVENT
BEGIN:VEVENT
SUMMARY:Riverton Late Dance
DTSTART;TZID=America/Chicago:{stamp(8)}T210000
DURATION:PT4H
END:VEVENT
BEGIN:VEVENT
UID:walk-1
SUMMARY:Riverton Morning Walk
DTSTART;TZID=America/Chicago:{stamp(1)}T080000
DURATION:PT1H15M
RRULE:FREQ=WEEKLY;COUNT=2
DESCRIPTION:<p>Meet at the <b>Riverton</b> gazebo.</p>\\nBring water\\, a hat &amp; good shoes. {WALK_ON}
END:VEVENT
END:VCALENDAR
"""


EDGES = f"""BEGIN:VCALENDAR
BEGIN:VEVENT
SUMMARY:Riverton Alarm Talk
DTSTART;TZID=America/Chicago:{stamp(1)}T190000
DESCRIPTION:The talk itself.
BEGIN:VALARM
ACTION:DISPLAY
DESCRIPTION:Reminder
TRIGGER:-PT30M
DURATION:PT15M
REPEAT:2
END:VALARM
END:VEVENT
BEGIN:VEVENT
SUMMARY:Riverton Forever Talk
DTSTART;TZID=America/Chicago:{stamp(2)}T190000
DURATION:PT9999999H
END:VEVENT
BEGIN:VEVENT
SUMMARY:Riverton Typo Meeting
DTSTART;TZID=America/Chicago:{stamp(2)}T180000
DTEND;TZID=America/Chicago:{int(stamp(2)[:4]) + 10}{stamp(2)[4:]}T190000
END:VEVENT
BEGIN:VEVENT
SUMMARY:Riverton Map Exhibit
DTSTART;VALUE=DATE:{stamp(3)}
DTEND;VALUE=DATE:{stamp(43)}
END:VEVENT
BEGIN:VEVENT
SUMMARY:Riverton Far Future
DTSTART;TZID=America/Chicago:99991231T230000
END:VEVENT
BEGIN:VEVENT
SUMMARY:Riverton Bad Date
DTSTART;TZID=America/Chicago:20271345T100000
END:VEVENT
BEGIN:VEVENT
SUMMARY:Riverton Relative Link
DTSTART;TZID=America/Chicago:{stamp(4)}T100000
URL:/events/42
END:VEVENT
BEGIN:VEVENT
SUMMARY:Riverton Script Link
DTSTART;TZID=America/Chicago:{stamp(4)}T110000
URL:javascript:alert(1)
END:VEVENT
BEGIN:VEVENT
SUMMARY:Riverton Mail Link
DTSTART;TZID=America/Chicago:{stamp(4)}T120000
URL:mailto:desk@rivertonlibrary.example
END:VEVENT
BEGIN:VEVENT
UID:club-9
SUMMARY:Riverton Club
DTSTART;TZID=America/Chicago:{stamp(5)}T180000
RRULE:FREQ=WEEKLY;COUNT=3
END:VEVENT
BEGIN:VEVENT
UID:club-9
RECURRENCE-ID;TZID=America/Chicago:{stamp(12)}T180000
SUMMARY:Riverton Club
DTSTART;TZID=America/Chicago:{stamp(13)}T180000
END:VEVENT
BEGIN:VEVENT
UID:same-1
SUMMARY:Riverton Concert Night
DTSTART;TZID=America/Chicago:{stamp(4)}T190000
URL:https://www.rivertonarts.example/concert
END:VEVENT
BEGIN:VEVENT
UID:same-1
SUMMARY:Riverton Bake Sale Day
DTSTART;TZID=America/Chicago:{stamp(5)}T090000
END:VEVENT
BEGIN:VEVENT
UID:group-1
SUMMARY:Riverton Weekly Group
DTSTART;TZID=America/Chicago:{stamp(0)}T190000
RRULE:FREQ=WEEKLY;COUNT=2
RDATE;TZID=America/Chicago:99991231T230000
RDATE;TZID=Asia/Tokyo:00010101T000000
RDATE;VALUE=DATE:99991231
EXDATE:99991231T230000Z
END:VEVENT
BEGIN:VEVENT
UID:group-1
RECURRENCE-ID;TZID=America/Chicago:99991231T190000
SUMMARY:Riverton Weekly Group
DTSTART;TZID=America/Chicago:{stamp(3)}T190000
END:VEVENT
END:VCALENDAR
"""

SPANS = f"""BEGIN:VCALENDAR
BEGIN:VEVENT
UID:fair-2
SUMMARY:Riverton Harvest Fair
DTSTART;VALUE=DATE:{stamp(2)}
DTEND;VALUE=DATE:{stamp(5)}
END:VEVENT
BEGIN:VEVENT
UID:lantern-2
SUMMARY:Riverton Lantern Weekend
DTSTART;TZID=America/Chicago:{stamp(3)}T170000
DURATION:P2DT1H
END:VEVENT
BEGIN:VEVENT
UID:camp-2
SUMMARY:Riverton Weekend Camp
DTSTART;VALUE=DATE:{stamp(1)}
DTEND;VALUE=DATE:{stamp(3)}
RRULE:FREQ=WEEKLY;COUNT=2
END:VEVENT
BEGIN:VEVENT
UID:vigil-2
SUMMARY:Riverton Night Vigil
DTSTART;TZID=America/Chicago:{stamp(1)}T200000
DURATION:PT14H
RRULE:FREQ=WEEKLY;COUNT=2
END:VEVENT
BEGIN:VEVENT
UID:hike-2
SUMMARY:Riverton Long Hike
DTSTART;TZID=America/Chicago:{stamp(2)}T080000
DTEND;TZID=America/Chicago:{stamp(60)}T170000
END:VEVENT
END:VCALENDAR
"""


class IcsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        load_adapters()
        cls.tmp = tempfile.TemporaryDirectory()
        cls.dir = Path(cls.tmp.name)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def run_feed(self, text, **fields):
        feed = self.dir / "feed.ics"
        feed.write_text(text, encoding="utf-8")
        src = {"name": "Riverton Senior Center", "feed": "https://www.rivertonseniors.example/feed.ics",
               "url": SOURCE_PAGE, "recur_horizon": 60, **fields}
        settings = {"timezone": "America/Chicago", "user_agent": "Test/1.0",
                    "sources_file": None, "data": None}
        result = collect.run_source("seniors", src, settings,
                                    fetch=collect.FixtureFetcher(src, "Test/1.0", feed))
        self.assertEqual(result["status"], "ok", result)
        return result["events"]

    def by_title(self, events, title):
        found = {}
        for event in events:
            if event["title"] == title:
                self.assertNotIn(event["date"], found, f"{title} listed twice on {event['date']}")
                found[event["date"]] = event
        return found

    def test_extra_dates_in_every_form(self):
        yoga = self.by_title(self.run_feed(SERIES, type="ics_recurring"), YOGA)
        when = {date: (e["time"], e.get("status")) for date, e in yoga.items()}
        self.assertEqual(when[day(-7)], ("10:00 AM", None))  # from the rule
        self.assertEqual(when[day(0)], ("10:00 AM", None))
        self.assertEqual(when[day(2)], (local_clock(2, "1600"), None))  # RDATE in UTC
        self.assertEqual(when[day(4)], ("9:00 AM", None))  # TZID, second of two values
        self.assertEqual(when[day(5)], (local_clock(5, "1500"), None))  # PERIOD start/duration
        self.assertEqual(when[day(6)], (local_clock(6, "1500"), None))  # PERIOD start/end
        # An extra date that EXDATE takes away is listed as canceled.
        self.assertEqual(when[day(8)], ("10:00 AM", "canceled"))
        # An extra date the rule already gives appears once (by_title checks).
        self.assertEqual(when[day(14)], ("10:00 AM", None))
        self.assertEqual(sorted(yoga), [day(n) for n in (-7, 0, 2, 3, 4, 5, 6, 7, 8, 14)])
        # Each occurrence lasts the series's DURATION.
        self.assertEqual(yoga[day(4)]["end_time"], "9:45 AM")

    def test_moved_extra_date_and_links(self):
        events = self.run_feed(SERIES, type="ics_recurring")
        yoga = self.by_title(events, YOGA)
        # The extra date on day 3 was moved to 1 pm; the move has its own link.
        self.assertEqual((yoga[day(3)]["time"], yoga[day(3)]["end_time"]), ("1:00 PM", "1:45 PM"))
        self.assertEqual(yoga[day(3)]["url"], "https://www.rivertonseniors.example/yoga-moved")
        # A move without a link of its own uses the series's link.
        self.assertEqual((yoga[day(7)]["time"], yoga[day(7)]["url"]),
                         ("11:00 AM", "https://www.rivertonseniors.example/yoga"))
        self.assertEqual({e["url"] for d, e in yoga.items() if d not in (day(3),)},
                         {"https://www.rivertonseniors.example/yoga"})
        # No link in the feed, or one that is not a web address: the source's page.
        talk = self.by_title(events, "Riverton History Talk")
        self.assertEqual({e["url"] for e in talk.values()}, {SOURCE_PAGE})
        choir = self.by_title(events, "Riverton Choir Rehearsal")
        self.assertEqual({e["url"] for e in choir.values()}, {SOURCE_PAGE})

    def test_extra_dates_on_a_single_event_and_whole_days(self):
        events = self.run_feed(SERIES, type="ics_recurring")
        talk = self.by_title(events, "Riverton History Talk")
        # The first date plus the extra dates; an extra date is kept however
        # far ahead, like a one-off event, and a date without a clock takes
        # the event's start time.
        self.assertEqual(sorted(talk), [day(1), day(9), day(20), day(100)])
        self.assertEqual({(e["time"], e["end_time"]) for e in talk.values()}, {("7:00 PM", "8:30 PM")})
        sale = self.by_title(events, "Riverton Book Sale")
        self.assertEqual(sorted(sale), [day(0), day(11), day(12)])
        self.assertEqual({e["time"] for e in sale.values()}, {""})
        self.assertEqual([sale[d].get("status") for d in (day(0), day(11), day(12))], [None, None, "canceled"])
        # A canceled series cancels its extra dates too.
        choir = self.by_title(events, "Riverton Choir Rehearsal")
        self.assertEqual(sorted(choir), [day(2), day(5), day(9)])
        self.assertEqual({e.get("status") for e in choir.values()}, {"canceled"})

    def test_removed_dates_left_out_when_asked(self):
        events = self.run_feed(SERIES, type="ics_recurring", removed_as_canceled=False)
        self.assertNotIn(day(8), self.by_title(events, YOGA))
        self.assertNotIn(day(12), self.by_title(events, "Riverton Book Sale"))
        self.assertEqual(self.by_title(events, "Riverton Choir Rehearsal"), {})
        self.assertFalse(any(e.get("status") for e in events))

    def test_duration_gives_the_end(self):
        events = {e["title"]: e for e in self.run_feed(LENGTHS, type="ics")}
        pottery = events["Riverton Pottery Class"]
        self.assertEqual((pottery["time"], pottery["end_time"]), ("7:00 PM", "8:30 PM"))
        self.assertEqual(pottery["url"], "https://www.rivertonarts.example/pottery")
        self.assertEqual(events["Riverton Story Hour"]["end_time"], "10:45 AM")
        # Whole days: the end date is the last day, as with DTEND.
        self.assertEqual(events["Riverton Quilt Show"]["end_date"], day(4))
        self.assertEqual(events["Riverton Art Week"]["end_date"], day(9))
        self.assertNotIn("end_date", events["Riverton Bake Sale"])
        self.assertEqual(events["Riverton Bake Sale"]["url"], SOURCE_PAGE)  # no URL of its own
        # A length that cannot be read is ignored; the event stays.
        self.assertEqual(events["Riverton Mystery Meeting"]["end_time"], "")
        self.assertEqual(events["Riverton Backwards Meeting"]["end_time"], "")
        # DTEND wins when a feed gives both.
        self.assertEqual(events["Riverton Both Ends"]["end_time"], "8:00 PM")
        self.assertNotIn("end_date", events["Riverton Both Ends"])
        # A timed event that ends on a later day says which day.
        weekend = events["Riverton Lantern Weekend"]
        self.assertEqual((weekend["time"], weekend["end_time"], weekend["end_date"]),
                         ("5:00 PM", "6:00 PM", day(10)))
        dance = events["Riverton Late Dance"]
        self.assertEqual((dance["end_time"], dance["end_date"]), ("1:00 AM", day(9)))

    def test_duration_on_repeats_and_long_descriptions(self):
        walk = self.by_title(self.run_feed(LENGTHS, type="ics_recurring"), "Riverton Morning Walk")
        self.assertEqual({(e["time"], e["end_time"]) for e in walk.values()}, {("8:00 AM", "9:15 AM")})
        text = walk[day(1)]["description"]
        self.assertTrue(text.startswith("Meet at the Riverton gazebo. Bring water, a hat & good shoes. Walk on."))
        self.assertLessEqual(len(text), 2000)
        self.assertGreater(len(text), 1990)
        self.assertRegex(text, r"(Walk|on\.)…$")  # cut between words, and marked
        self.assertNotIn("<", text)

    def test_duration_forms(self):
        hours = timedelta(hours=1)
        cases = {"PT1H30M": (timedelta(0), hours * 1.5), "P1D": (timedelta(days=1), timedelta(0)),
                 "P1W": (timedelta(days=7), timedelta(0)), "PT45M": (timedelta(0), timedelta(minutes=45)),
                 "P1DT2H": (timedelta(days=1), hours * 2), "+PT10S": (timedelta(0), timedelta(seconds=10))}
        for text, want in cases.items():
            self.assertEqual(_duration(text), want, text)
        for text in ("", "P", "PT", "P1DT", "PT0S", "-PT1H", "1 hour", "P99999999999D", "PT1X"):
            self.assertIsNone(_duration(text), text)

    def run_with_notes(self, text, **fields):
        feed = self.dir / "feed.ics"
        feed.write_text(text, encoding="utf-8")
        src = {"name": "Riverton Library", "feed": "https://www.rivertonlibrary.example/feed.ics",
               "url": SOURCE_PAGE, **fields}
        settings = {"timezone": "America/Chicago", "user_agent": "Test/1.0", "sources_file": None, "data": None}
        result = collect.run_source("library", src, settings, fetch=collect.FixtureFetcher(src, "Test/1.0", feed))
        self.assertEqual(result["status"], "ok", result)
        return {e["title"] + " " + e["date"]: e for e in result["events"]}, result["notes"]

    def test_alarms_absurd_values_and_links(self):
        for kind in ("ics", "ics_recurring"):
            events, notes = self.run_with_notes(EDGES, type=kind)
            # An alarm's DURATION and DESCRIPTION are not the event's.
            talk = events[f"Riverton Alarm Talk {day(1)}"]
            self.assertEqual((talk["end_time"], talk["description"]), ("", "The talk itself."), kind)
            # An end years after the start is ignored, with a note; a long
            # exhibit of whole days keeps its end.
            self.assertNotIn("end_date", events[f"Riverton Forever Talk {day(2)}"])
            self.assertEqual(events[f"Riverton Forever Talk {day(2)}"]["end_time"], "")
            self.assertNotIn("end_date", events[f"Riverton Typo Meeting {day(2)}"])
            self.assertTrue(any("Riverton Typo Meeting" in note and "end ignored" in note for note in notes))
            self.assertEqual(events[f"Riverton Map Exhibit {day(3)}"]["end_date"], day(42))
            # A start in the year 9999 or on the 45th of a month: that event
            # alone is left out (the second with a note).
            self.assertFalse(any(key.startswith(("Riverton Far Future", "Riverton Bad Date")) for key in events))
            self.assertTrue(any("skipped event 'Riverton Bad Date'" in note for note in notes), notes)
            # Dates out of range in RDATE, EXDATE and RECURRENCE-ID are skipped;
            # the series itself is still read.
            if kind == "ics_recurring":
                group = sorted(k for k in events if k.startswith("Riverton Weekly Group"))
                self.assertEqual(group, [f"Riverton Weekly Group {day(n)}" for n in (0, 3, 7)])
            # Links: web addresses and site paths stay; anything else falls
            # back to the source's page.
            self.assertEqual(events[f"Riverton Relative Link {day(4)}"]["url"], "/events/42")
            self.assertEqual(events[f"Riverton Script Link {day(4)}"]["url"], SOURCE_PAGE)
            self.assertEqual(events[f"Riverton Mail Link {day(4)}"]["url"], SOURCE_PAGE)
            # Two unrelated events that share a UID do not share a link.
            self.assertEqual(events[f"Riverton Bake Sale Day {day(5)}"]["url"], SOURCE_PAGE)
            self.assertEqual(events[f"Riverton Concert Night {day(4)}"]["url"],
                             "https://www.rivertonarts.example/concert")
            # Parts of a series are marked for the collector, in both types.
            self.assertTrue(events[f"Riverton Club {day(5)}"].get(SERIES_MARK))
            self.assertTrue(events[f"Riverton Club {day(13)}"].get(SERIES_MARK))
            self.assertFalse(events[f"Riverton Concert Night {day(4)}"].get(SERIES_MARK))

    def test_ends_on_later_days_in_repeating_feeds(self):
        events, _ = self.run_with_notes(SPANS, type="ics_recurring")
        # Single events: as in "ics". A dated event lists its last day; a
        # timed one is one span from its start to the end time on its end date.
        self.assertEqual(events[f"Riverton Harvest Fair {day(2)}"]["end_date"], day(4))
        lantern = events[f"Riverton Lantern Weekend {day(3)}"]
        self.assertEqual((lantern["time"], lantern["end_time"], lantern["end_date"]), ("5:00 PM", "6:00 PM", day(5)))
        # Occurrences of a series last as long as the first one.
        for start in (1, 8):
            camp = events[f"Riverton Weekend Camp {day(start)}"]
            self.assertEqual((camp["time"], camp["end_date"]), ("", day(start + 1)))
            vigil = events[f"Riverton Night Vigil {day(start)}"]
            self.assertEqual((vigil["time"], vigil["end_time"], vigil["end_date"]),
                             ("8:00 PM", "10:00 AM", day(start + 1)))
        # An end more than 31 days after a timed start is ignored.
        hike = events[f"Riverton Long Hike {day(2)}"]
        self.assertEqual((hike["end_time"], hike.get("end_date")), ("", None))

    def test_moved_occurrences_say_what_they_replace(self):
        yoga = self.by_title(self.run_feed(SERIES, type="ics_recurring"), YOGA)
        # The listing each moved occurrence had before the move.
        self.assertEqual(yoga[day(3)][CONTINUES_MARK], [YOGA, day(3), "9:00 AM"])
        self.assertEqual(yoga[day(7)][CONTINUES_MARK], [YOGA, day(7), "10:00 AM"])
        self.assertNotIn(CONTINUES_MARK, yoga[day(0)])

    def test_hostile_description_in_a_daily_series_is_quick(self):
        hostile, place = "<!-- x" * 20000 + "<script>x" * 20000, "<" * 50000 + "Riverton Park"
        feed = f"""BEGIN:VCALENDAR
BEGIN:VEVENT
UID:daily-1
SUMMARY:Riverton Daily Walk
DTSTART;TZID=America/Chicago:{stamp(0)}T080000
RRULE:FREQ=DAILY
DESCRIPTION:{hostile}
LOCATION:{place}
END:VEVENT
END:VCALENDAR
"""
        started = time.perf_counter()
        walk = self.by_title(self.run_feed(feed, type="ics_recurring"), "Riverton Daily Walk")
        self.assertEqual(len(walk), 20)
        self.assertLess(time.perf_counter() - started, 20)  # about 1 s on a phone


if __name__ == "__main__":
    unittest.main()
