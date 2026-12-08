"""The ``meetings`` type (adapters/civic_meetings.py): a meetings feed read
from a file or an address. Field names as feeds write them, missing fields,
no agenda (no event), the feed's ids (final: never changed, never taken),
canceled and moved meetings, title markers, clock text, a bad or empty feed
that keeps the listings on hand, runs one after another (the whole feed:
a future meeting it drops is removed, a past one stays; a switch from
another source type), and the --check rules. Every name is made up (the
invented village of Riverton). No network: a stand-in fetcher plays the
feed's address.

    python3 -m unittest discover -s collectors/tests
"""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from hashlib import md5
from pathlib import Path
from zoneinfo import ZoneInfo

COLLECTORS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(COLLECTORS))

import collect  # noqa: E402
import registry  # noqa: E402
from eventmodel import FINAL_ID_MARK, KNOWN_ONLY_MARK  # noqa: E402
from fetchers import Fetcher, Page  # noqa: E402
from registry import load_adapters  # noqa: E402

TZ = ZoneInfo("America/Chicago")
TODAY = datetime.now(TZ).date()
DAY = [(TODAY + timedelta(days=n)).isoformat() for n in range(40)]
YESTERDAY = (TODAY - timedelta(days=1)).isoformat()
SETTINGS = {"timezone": "America/Chicago", "user_agent": "Test/1.0", "sources_file": None, "data": None}


def owner_feed():
    """A news site's hourly meetings file, as it writes it."""
    return [
        {"event_id": 9101, "meeting_id": None, "title": "Riverton Village Board Regular Meeting",
         "date": DAY[6], "time": "19:30", "agenda_published": True},
        {"event_id": 9102, "meeting_id": 455, "title": "Planning Board Meeting",
         "date": DAY[3], "time": "19:00", "agenda_published": True},
        {"event_id": 9103, "meeting_id": None, "title": "Zoning Board of Appeals",
         "date": DAY[10], "time": "19:30", "agenda_published": False},
    ]


def meeting(feed_id, title, day, page=None, agenda=True, **more):
    """One record of the news site's file; ``day`` counts from today."""
    return {"event_id": feed_id, "meeting_id": page, "title": title, "date": DAY[day] if isinstance(day, int) else day,
            "time": "19:30", "agenda_published": agenda, **more}


def own_id(feed_id):
    return md5(f"meetings:#{feed_id}".encode()).hexdigest()[:12]


class Feed(Fetcher):
    """Answers every request with one document (or a refusal)."""
    name = "stand-in"

    def __init__(self, body, status=200):
        super().__init__({}, "Test/1.0")
        self.body, self.status, self.seen = body, status, []

    def get(self, url, **kwargs):
        self.seen.append(url)
        return Page(self.status, self.body, url)


class MeetingsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        load_adapters()

    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        (self.folder / "sources.json").write_text("{}")
        self.settings = {**SETTINGS, "sources_file": self.folder / "sources.json"}

    def source(self, **fields):
        return {"name": "Riverton Village Meetings", "type": "meetings", "path": "meetings.json", **fields}

    def run_file(self, records, **fields):
        (self.folder / "meetings.json").write_text(records if isinstance(records, str) else json.dumps(records))
        return collect.run_source("meetings", self.source(**fields), self.settings)

    def events(self, records, **fields):
        result = self.run_file(records, **fields)
        self.assertEqual(result["status"], "ok", result)
        return {e["title"]: e for e in result["events"]}

    def merged(self, saved, records, **fields):
        """The saved events after one run of the source (as the collector
        merges a good read; a held or failed read changes nothing)."""
        fields = {"page_url": "/meeting/{meeting_id}", "fallback_url": "/meetings", **fields}
        result = self.run_file(records, **fields)
        if result["events"] is None:
            return saved, result
        return collect.merge_source(saved, "meetings", result["events"], TODAY), result

    @staticmethod
    def listed(events):
        """(title, id, date, time, status, url) of the source's events, by date."""
        return sorted((e["title"], e["id"], e["date"], e.get("time", ""), e.get("status"), e.get("url"))
                      for e in events if e.get("source_key") == "meetings")

    # -- the type --------------------------------------------------------------
    def test_the_registry_loads_it_from_its_file(self):
        self.assertEqual(registry.ADAPTERS["meetings"].__module__, "adapters.civic_meetings")
        self.assertEqual(registry.REQUIRES["meetings"], ())

    def test_a_news_sites_file_is_read_as_it_is(self):
        # event_id, meeting_id (null until a page exists), title, date,
        # time, agenda_published: no converter, only the page address.
        got = self.events(owner_feed(), page_url="/meeting/{meeting_id}", fallback_url="/meetings",
                          default_location="Riverton Village Hall, 1 Main Street")
        self.assertEqual(sorted(got), ["Planning Board Meeting", "Riverton Village Board Regular Meeting"])
        board, plan = got["Riverton Village Board Regular Meeting"], got["Planning Board Meeting"]
        self.assertEqual((board["date"], board["time"], board["category"], board["status"]),
                         (DAY[6], "19:30", "government", "scheduled"))
        self.assertEqual(board["meeting_body"], "Riverton Village Board")
        self.assertEqual(plan["meeting_body"], "Planning Board")
        self.assertNotIn("body", board)
        # The meeting's page on the news site once it exists; until then the
        # fallback address, marked so (the calendar file calls it the list).
        self.assertEqual((plan["url"], "page_pending" in plan), ("/meeting/455", False))
        self.assertEqual((board["url"], board["page_pending"]), ("/meetings", True))
        # All in one building unless an entry says otherwise.
        self.assertEqual(board["location"], "Riverton Village Hall, 1 Main Street")
        # The id is the portal's event id, kept as feed_id too.
        self.assertEqual((board["id"], board["feed_id"]), (own_id(9101), "9101"))
        self.assertIs(board["listed_with_agenda"], True)

    def test_field_names_as_other_feeds_write_them(self):
        start = datetime.fromisoformat(DAY[5] + "T19:00:00").replace(tzinfo=TZ)
        got = self.events([
            {"uid": "a-1", "body_name": "Conservation Council", "start": start.isoformat(),
             "end": (start + timedelta(hours=2)).isoformat(), "place": "Riverton Library, Room B",
             "agenda_posted": "yes",
             "links": {"agenda": "https://agendas.example/cc/1", "packet": "https://agendas.example/cc/1/packet",
                       "video": "https://video.example/cc-1", "minutes": "/minutes/cc-1",
                       "coverage": "https://news.example/story/cc"}},
            # The agenda as text is the event's agenda; a link is agenda_url.
            {"meeting_uid": "a-2", "board": "Planning Board", "meeting_date": DAY[8], "start_time": "7:00 PM",
             "has_agenda": 1, "agenda": "Site plan review: 12 Mill Street.", "video_url": "https://video.example/pb"},
        ], default_location="Riverton Village Hall")
        council = got["Conservation Council Meeting"]
        self.assertEqual((council["date"], council["time"], council["end_time"]), (DAY[5], "19:00", "21:00"))
        self.assertEqual(council["location"], "Riverton Library, Room B")
        self.assertEqual((council["agenda_url"], council["packet_url"], council["watch_url"], council["minutes_url"],
                          council["reporting_url"]),
                         ("https://agendas.example/cc/1", "https://agendas.example/cc/1/packet", "https://video.example/cc-1",
                          "/minutes/cc-1", "https://news.example/story/cc"))
        plan = got["Planning Board Meeting"]
        self.assertEqual((plan["time"], plan["agenda"], plan["watch_url"]), ("7:00 PM", "Site plan review: 12 Mill Street.",
                                                                            "https://video.example/pb"))
        self.assertNotIn("agenda_url", plan)
        self.assertEqual(plan["location"], "Riverton Village Hall")

    def test_links_are_addresses_or_paths_on_the_site(self):
        got = self.events([meeting(1, "Planning Board Meeting", 3, url="javascript:alert(1)", agenda_url="data:text/html,x",
                                   watch_url="/\\video.example/pb", minutes_url="//video.example/pb",
                                   packet_url="/meeting/455/packet")], fallback_url="/meetings")["Planning Board Meeting"]
        self.assertEqual((got["url"], got.get("agenda_url"), got.get("watch_url"), got.get("minutes_url"), got["packet_url"]),
                         ("/meetings", None, None, None, "/meeting/455/packet"))

    def test_a_sources_own_field_names(self):
        got = self.events({"data": {"rows": [
            {"key": 7, "what": "Zoning Board of Appeals", "when": {"day": DAY[4], "at": "19:30"}, "ok": "posted",
             "page": "zba-7"}]}},
            events_path="data.rows", page_url="https://news.example/meetings/{page_id}",
            fields={"id": "key", "title": "what", "date": "when.day", "start": "when.at",
                    "agenda_published": "ok", "page_id": "page"})
        zba = got["Zoning Board of Appeals"]
        self.assertEqual((zba["date"], zba["time"], zba["url"], zba["meeting_body"]),
                         (DAY[4], "19:30", "https://news.example/meetings/zba-7", "Zoning Board of Appeals"))
        self.assertEqual(zba["id"], own_id(7))

    def test_missing_fields(self):
        result = self.run_file([
            {"id": 1, "body": "Planning Board", "date": DAY[2], "agenda_published": True},  # no title, time, place
            {"id": 2, "date": DAY[2], "agenda_published": True},  # no title, no body
            {"id": 3, "title": "Conservation Council Meeting", "agenda_published": True},  # no date
            {"id": 4, "title": "Conservation Council Meeting", "date": "soon", "agenda_published": True},
            "not a meeting",
        ], location_default="Riverton Village Hall")
        self.assertEqual(result["status"], "ok", result)
        [one] = result["events"]
        self.assertEqual((one["title"], one["time"], one["location"], one["url"]),
                         ("Planning Board Meeting", "", "Riverton Village Hall", ""))
        self.assertIn("1 meetings listed from 5 records", result["notes"][0])
        self.assertIn("2 no date", result["notes"][0])

    def test_no_agenda_no_event(self):
        records = [
            {"id": 1, "title": "Planning Board Meeting", "date": DAY[3], "agenda_published": False},
            {"id": 2, "title": "Conservation Council Meeting", "date": DAY[4], "agenda_published": "false"},
            # Not stated: an agenda link says it is published.
            {"id": 3, "title": "Zoning Board of Appeals", "date": DAY[5], "agenda_url": "https://agendas.example/zba"},
            {"id": 4, "title": "Riverton Village Board Regular Meeting", "date": DAY[6]},
        ]
        self.assertEqual(sorted(self.events(records)), ["Zoning Board of Appeals"])
        # The rule given as text is still the rule (--check says so).
        self.assertEqual(sorted(self.events(records, require_agenda="false")), ["Zoning Board of Appeals"])
        everything = self.events(records, require_agenda=False)
        self.assertEqual(len(everything), 4)
        # Always stated, so the search page knows which boards wait for one.
        self.assertIs(everything["Planning Board Meeting"]["listed_with_agenda"], False)

    def test_the_id_stays_when_a_page_appears_or_the_title_changes(self):
        first = self.events(owner_feed(), page_url="/meeting/{meeting_id}")["Riverton Village Board Regular Meeting"]
        later = owner_feed()
        later[0].update(meeting_id=812, title="Riverton Village Board Regular Meeting (Revised Agenda)")
        second = self.events(later, page_url="/meeting/{meeting_id}")["Riverton Village Board Regular Meeting (Revised Agenda)"]
        self.assertEqual(first["id"], second["id"])
        self.assertEqual((first["url"], second["url"]), ("", "/meeting/812"))
        self.assertEqual(second["meeting_body"], "Riverton Village Board")
        # Without an id of its own: source, title and date, as other types.
        plain = self.events([{"title": "Planning Board Meeting", "date": DAY[3], "agenda_published": True}])
        self.assertEqual(plain["Planning Board Meeting"]["id"],
                         md5(f"meetings:Planning Board Meeting:{DAY[3]}".encode()).hexdigest()[:12])
        self.assertEqual(plain["Planning Board Meeting"]["feed_id"], "")

    def test_one_id_however_the_feed_writes_it(self):
        # 9101, "9101", 9101.0 and " 9101 " are one meeting's id.
        for value in (9101, "9101", 9101.0, " 9101 ", "9101.0"):
            got = self.events([meeting(value, "Planning Board Meeting", 3)])["Planning Board Meeting"]
            self.assertEqual((got["id"], got["feed_id"]), (own_id(9101), "9101"), repr(value))
        # Not an id: true, an object, a list (source, title and date instead).
        for value in (True, {"n": 1}, [1]):
            got = self.events([meeting(value, "Planning Board Meeting", 3)])["Planning Board Meeting"]
            self.assertEqual(got["feed_id"], "", repr(value))

    def test_two_records_with_one_id_the_listable_one_keeps_it(self):
        # The first has no agenda yet; the second has: the second is the
        # meeting under that id.
        result = self.run_file([meeting(9101, "Board of Trustees Regular Meeting (draft)", 6, agenda=False),
                                meeting(9101, "Board of Trustees Regular Meeting", 6)])
        self.assertEqual([(e["title"], e["id"]) for e in result["events"]],
                         [("Board of Trustees Regular Meeting", own_id(9101))])
        self.assertIn("“Board of Trustees Regular Meeting (draft)” is left out", result["message"])
        # A canceled one never listed (known only) gives way to a listable one.
        result = self.run_file([meeting(9102, "Planning Board Meeting", 3, agenda=False, status="canceled"),
                                meeting(9102, "Planning Board Meeting", 4)])
        self.assertEqual([(e["date"], e.get(KNOWN_ONLY_MARK)) for e in result["events"]], [(DAY[4], None)])

    def test_two_records_with_one_id_list_the_first_and_say_so(self):
        result = self.run_file([meeting(9101, "Riverton Village Board Regular Meeting", 6),
                                meeting("9101", "Planning Board Meeting", 3, page=455)])
        self.assertEqual(result["status"], "ok", result)
        self.assertEqual([e["title"] for e in result["events"]], ["Riverton Village Board Regular Meeting"])
        self.assertEqual(result["events"][0]["id"], own_id(9101))
        self.assertIn("Two meetings in the feed have the id 9101", result["message"])
        self.assertIn("“Planning Board Meeting”", result["message"])
        self.assertTrue(any("1 a second record with the same id" in note for note in result["notes"]), result["notes"])

    def test_clock_text(self):
        # One-digit hours with no am or pm are evening; two digits are a
        # 24-hour clock; "TBD" is no time.
        cases = {
            "19:30-21:00": ("19:30", "21:00"),
            "7:00 PM - 9:00 PM": ("7:00 PM", "9:00 PM"),
            "7-9 pm": ("7:00 PM", "9:00 PM"),
            "7-9": ("7:00 PM", "9:00 PM"),
            "7:30": ("7:30 PM", ""),
            "7:30 am": ("7:30 AM", ""),
            "09:00": ("09:00", ""),
            "noon": ("12:00 PM", ""),
            "TBD": ("", ""),
            "To be announced": ("", ""),
        }
        records = [{"id": n, "title": f"Planning Board Meeting {n}", "date": DAY[3], "time": text,
                    "agenda_published": True} for n, text in enumerate(cases)]
        got = {e["feed_id"]: e for e in self.run_file(records)["events"]}
        for n, (text, want) in enumerate(cases.items()):
            self.assertEqual((got[str(n)]["time"], got[str(n)]["end_time"]), want, text)
        # A clock in "start" with the date in "date", and an end alone.
        [one] = self.run_file([{"id": 1, "title": "Planning Board Meeting", "date": DAY[3], "start": "7",
                                "end": "9:30", "agenda_published": True}])["events"]
        self.assertEqual((one["time"], one["end_time"]), ("7:00 PM", "9:30 PM"))

    def test_canceled_and_moved_meetings(self):
        result = self.run_file([
            # Canceled after it was listed: its agenda is gone. Listed only if
            # it is listed already (the collector keeps or drops it).
            {"id": 1, "title": "Planning Board Meeting", "date": DAY[3], "status": "Cancelled", "agenda_published": False},
            {"id": 2, "title": "CANCELED: Conservation Council Meeting", "date": DAY[4], "agenda_published": True},
            {"id": 3, "title": "Zoning Board of Appeals", "date": DAY[5], "time": "19:30", "status": "rescheduled",
             "new_date": DAY[12], "new_time": "18:00", "agenda_published": True},
            {"id": 4, "title": "Riverton Village Board Work Session", "date": DAY[6], "status": "rescheduled",
             "agenda_published": True},
            # Moved to another time the same day: rescheduled, the new time.
            {"id": 5, "title": "Historic Review Commission", "date": DAY[7], "time": "19:30", "status": "rescheduled",
             "new_time": "18:00", "agenda_published": True},
            # Never listed and not canceled: still waits for its agenda.
            {"id": 6, "title": "Riverton Village Board Regular Meeting", "date": DAY[7], "status": "scheduled"},
        ])
        got = {e["title"]: e for e in result["events"]}
        self.assertEqual(sorted(got), ["CANCELED: Conservation Council Meeting", "Historic Review Commission",
                                       "Planning Board Meeting", "Riverton Village Board Work Session",
                                       "Zoning Board of Appeals"])
        self.assertEqual(got["Planning Board Meeting"]["status"], "canceled")
        self.assertIs(got["Planning Board Meeting"].get(KNOWN_ONLY_MARK), True)
        self.assertEqual(got["CANCELED: Conservation Council Meeting"]["status"], "canceled")
        self.assertNotIn(KNOWN_ONLY_MARK, got["CANCELED: Conservation Council Meeting"])
        self.assertEqual(got["CANCELED: Conservation Council Meeting"]["meeting_body"], "Conservation Council")
        moved = got["Zoning Board of Appeals"]
        self.assertEqual((moved["date"], moved["time"], moved["status"]), (DAY[12], "18:00", "scheduled"))
        was = datetime.fromisoformat(DAY[5])
        self.assertTrue(moved["description"].startswith(f"Moved from {was:%A, %B} {was.day}, {was.year}."))
        self.assertEqual(moved["id"], own_id(3))
        self.assertEqual(got["Riverton Village Board Work Session"]["status"], "postponed")
        same_day = got["Historic Review Commission"]
        self.assertEqual((same_day["date"], same_day["time"], same_day["status"], same_day["description"]),
                         (DAY[7], "18:00", "scheduled", "Moved from 7:30 PM."))
        self.assertTrue(all(e.get(FINAL_ID_MARK) for e in result["events"]))

    def test_canceled_in_the_title_only_as_a_marker(self):
        titles = {
            # First, in any letter case, when the rest names the meeting.
            "CANCELED: Conservation Council Meeting": "canceled",
            "CANCELED Riverton Village Board Work Session": "canceled",
            "Canceled Planning Board Meeting": "canceled",
            "Cancelled: Historic Review Commission": "canceled",
            "POSTPONED - Zoning Board of Appeals": "postponed",
            "(Canceled) Arts Council Meeting": "canceled",
            # After a dash, a colon or a bracket, whatever follows; or last.
            "Planning Board Meeting - CANCELLED": "canceled",
            "Planning Board: Canceled": "canceled",
            "Zoning Board of Appeals (Postponed)": "postponed",
            "Planning Board -- Cancelled due to weather": "canceled",
            "Planning Board - Cancelled - Rescheduled to Dec 9": "canceled",
            "Recreation Commission Meeting Canceled": "canceled",
            # Part of the name: still scheduled.
            "Public Hearing on Canceled Bus Route": "scheduled",
            "Hearing on the Canceled Contract": "scheduled",
            "Review of Postponed Projects": "scheduled",
            "Postponed Projects Showcase": "scheduled",
        }
        records = [{"id": n, "title": title, "date": DAY[3], "agenda_published": True} for n, title in enumerate(titles)]
        got = {e["title"]: e["status"] for e in self.run_file(records)["events"]}
        self.assertEqual(got, titles)

    def test_the_board_a_title_names_a_default_board_and_always_government(self):
        got = self.events([
            {"id": 1, "title": "Special Joint Meeting: Riverton Village Board and Planning Board", "date": DAY[3],
             "agenda_published": True},
            {"id": 2, "title": "Budget Workshop - Board of Trustees", "date": DAY[4], "agenda_published": True},
            {"id": 3, "title": "Public Hearing on the Village Budget", "date": DAY[5], "agenda_published": True},
        ], body_names=["Riverton Village Board", "Board of Trustees"])
        self.assertEqual(got["Special Joint Meeting: Riverton Village Board and Planning Board"]["meeting_body"],
                         "Riverton Village Board")
        self.assertEqual(got["Budget Workshop - Board of Trustees"]["meeting_body"], "Board of Trustees")
        # No board word: no board, still a government event.
        hearing = got["Public Hearing on the Village Budget"]
        self.assertNotIn("meeting_body", hearing)
        self.assertEqual(hearing["category"], "government")
        # A source's default board, for titles that name none.
        named = self.events([{"id": 1, "title": "Work Session", "date": DAY[3], "agenda_published": True},
                             {"id": 2, "title": "Planning Board Meeting", "date": DAY[4], "agenda_published": True}],
                            default_body="Riverton Village Board")
        self.assertEqual((named["Work Session"]["meeting_body"], named["Planning Board Meeting"]["meeting_body"]),
                         ("Riverton Village Board", "Planning Board"))
        # Always government, whatever "category" says (--check says so).
        self.assertEqual(self.events([{"id": 1, "title": "Planning Board Meeting", "date": DAY[3], "agenda_published": True}],
                                     category="events")["Planning Board Meeting"]["category"], "government")

    def test_a_bad_or_empty_feed_keeps_what_is_on_hand(self):
        for text in ("", "   \n", "{not json", '{"meetings": "soon"}'):
            result = self.run_file(text)
            self.assertEqual((result["status"], result["events"]), ("failed", None), repr(text))
            self.assertIn("Listings on hand are kept", result["message"])
        # Nothing to list (no agendas yet, or an empty list): a good read
        # that lists nothing right now; merging it replaces nothing.
        for records in ([], {"meetings": []}, owner_feed()[2:]):
            result = self.run_file(records)
            self.assertEqual((result["status"], result["events"], result["listed"]), ("ok", [], 0), records)
            self.assertEqual(result["message"], "Nothing listed right now.")

    def test_an_address_is_read_through_the_sources_fetcher(self):
        feed = Feed(json.dumps({"meetings": owner_feed()}))
        result = collect.run_source("meetings", {"name": "Riverton Village Meetings", "type": "meetings",
                                                 "url": "https://news.example/meetings.json"}, self.settings, fetch=feed)
        self.assertEqual((result["status"], len(result["events"]), result["http_statuses"]), ("ok", 2, [200]))
        self.assertEqual(feed.seen, ["https://news.example/meetings.json"])
        # The fallback for a feed read by address is no link (its address is the feed's).
        self.assertEqual({e["url"] for e in result["events"]}, {""})
        self.assertFalse(any("page_pending" in e for e in result["events"]))
        # A refusal holds the source; nothing is replaced.
        refused = collect.run_source("meetings", {"name": "Riverton Village Meetings", "type": "meetings",
                                                  "url": "https://news.example/meetings.json"}, self.settings, fetch=Feed("no", 403))
        self.assertEqual((refused["status"], refused["events"]), ("held", None))

    def test_check_names_what_is_missing(self):
        found = collect.problems({
            "meetings": {"name": "Riverton Village Meetings", "type": "meetings"},
            "other": {"name": "Lakeside Meetings", "type": "meetings", "path": "x.json", "fields": ["title"],
                      "body_names": "Planning Board", "page_url": "/meeting/"},
            "fine": {"name": "Maple Hollow Meetings", "type": "meetings", "url": "https://news.example/m.json",
                     "page_url": "/meeting/{meeting_id}", "fields": {"page_id": "meeting_id"}, "body_names": ["Town Board"],
                     "require_agenda": False, "default_body": "Town Board", "category": "government"},
            "loose": {"name": "Pine Hollow Meetings", "type": "meetings", "path": "y.json", "require_agenda": "false",
                      "default_body": " ", "category": "events"},
        })
        self.assertEqual(len(found), 7, found)
        self.assertTrue(found[0].startswith('meetings: type "meetings" needs "url"'))
        self.assertTrue(all(f.startswith("other: ") for f in found[1:4]))
        self.assertEqual(found[4:], [
            'loose: "require_agenda" must be true or false (without quotes); "false" counts as true.',
            'loose: "default_body" must be a board\'s name: "Village Board".',
            'loose: a meetings source\'s events are always in category "government"; "category" is not used.',
        ])

    # -- runs one after another ------------------------------------------------
    def test_runs_a_meeting_gone_and_a_new_one_never_share_an_id(self):
        # Neither has a page: both link to the list of meetings. The new one
        # never takes the old one's id (the same address is no reason).
        saved, _ = self.merged([], [meeting(9101, "Board of Trustees Regular Meeting", 1),
                                    meeting(9102, "Planning Board Meeting", 3, page=455)])
        saved, _ = self.merged(saved, [meeting(9102, "Planning Board Meeting", 3, page=455),
                                       meeting(9105, "Zoning Board of Appeals", 9)])
        self.assertEqual(self.listed(saved), [
            ("Planning Board Meeting", own_id(9102), DAY[3], "19:30", "scheduled", "/meeting/455"),
            ("Zoning Board of Appeals", own_id(9105), DAY[9], "19:30", "scheduled", "/meetings"),
        ])

    def test_runs_a_future_meeting_dropped_is_removed_a_past_one_stays(self):
        other = {"id": "lib1", "source_key": "library", "title": "Storytime", "date": DAY[2]}
        saved, _ = self.merged([other], [meeting(9101, "Board of Trustees Regular Meeting", 6),
                                         meeting(9102, "Planning Board Meeting", 3, page=455),
                                         meeting(9104, "Conservation Council Meeting", 2)])
        # 9104 took place yesterday; the feed then drops it and 9101 (its
        # agenda withdrawn).
        for e in saved:
            if e["id"] == own_id(9104):
                e["date"] = YESTERDAY
        saved, _ = self.merged(saved, [meeting(9101, "Board of Trustees Regular Meeting", 6, agenda=False),
                                       meeting(9102, "Planning Board Meeting", 3, page=455)])
        self.assertEqual([e[1] for e in self.listed(saved)], [own_id(9104), own_id(9102)])
        self.assertIn(other, saved)
        # A read with nothing to list (a good read: "nothing listed") removes nothing.
        again, result = self.merged(saved, [meeting(9102, "Planning Board Meeting", 3, page=455, agenda=False)])
        self.assertEqual((result["status"], again), ("ok", saved))

    def test_runs_a_page_title_date_and_time_change_keep_the_id(self):
        saved, _ = self.merged([], [meeting(9101, "Board of Trustees Regular Meeting", 6)])
        saved, _ = self.merged(saved, [meeting(9101, "Board of Trustees Regular Meeting and Public Hearing", 6, page=470)])
        self.assertEqual(self.listed(saved), [("Board of Trustees Regular Meeting and Public Hearing", own_id(9101), DAY[6],
                                               "19:30", "scheduled", "/meeting/470")])
        saved, _ = self.merged(saved, [meeting(9101, "Board of Trustees Regular Meeting", 8, page=470, time="18:00")])
        self.assertEqual(self.listed(saved), [("Board of Trustees Regular Meeting", own_id(9101), DAY[8], "18:00",
                                               "scheduled", "/meeting/470")])
        # Two meetings with one title, date and time (two rooms): two ids, kept.
        for _ in range(2):
            saved, _ = self.merged(saved, [meeting(9101, "Public Hearing", 6), meeting(9106, "Public Hearing", 6)])
            self.assertEqual([e[1] for e in self.listed(saved)], sorted([own_id(9101), own_id(9106)]))

    def test_runs_a_second_record_with_an_id_never_takes_it(self):
        saved, _ = self.merged([], [meeting(9101, "Board of Trustees Regular Meeting", 6),
                                    meeting(9102, "Planning Board Meeting", 3, page=455)])
        saved, result = self.merged(saved, [meeting(9101, "Board of Trustees Regular Meeting", 6),
                                            meeting(9101, "Planning Board Meeting", 3, page=455)])
        self.assertIn("have the id 9101", result["message"])
        self.assertEqual(self.listed(saved), [("Board of Trustees Regular Meeting", own_id(9101), DAY[6], "19:30",
                                               "scheduled", "/meetings")])
        # Fixed in the next run: back under its own id.
        saved, _ = self.merged(saved, [meeting(9101, "Board of Trustees Regular Meeting", 6),
                                       meeting(9102, "Planning Board Meeting", 3, page=455)])
        self.assertEqual([e[1] for e in self.listed(saved)], [own_id(9101), own_id(9102)])

    def test_runs_a_canceled_meeting_without_an_agenda_only_if_listed(self):
        saved, _ = self.merged([], [meeting(9102, "Planning Board Meeting", 3, page=455),
                                    meeting(9103, "Zoning Board of Appeals", 10)])
        saved, _ = self.merged(saved, [
            meeting(9102, "Planning Board Meeting", 3, page=455, agenda=False, status="canceled"),
            meeting(9103, "Zoning Board of Appeals", 10, agenda=False, status="rescheduled", new_date=DAY[17]),
            # Never listed: canceled or moved before its agenda, never shown.
            meeting(9107, "Conservation Council Meeting", 4, agenda=False, status="canceled"),
            meeting(9108, "Historic Review Commission", 5, agenda=False, status="rescheduled", new_date=DAY[19]),
        ])
        self.assertEqual(self.listed(saved), [
            ("Planning Board Meeting", own_id(9102), DAY[3], "19:30", "canceled", "/meeting/455"),
            ("Zoning Board of Appeals", own_id(9103), DAY[17], "19:30", "scheduled", "/meetings"),
        ])

    def test_runs_todays_meeting_stays_when_the_feed_drops_it(self):
        # A feed of upcoming meetings drops today's once it has begun.
        saved, _ = self.merged([], [meeting(9101, "Riverton Village Board Regular Meeting", 0),
                                    meeting(9102, "Planning Board Meeting", 5, page=455)])
        saved, _ = self.merged(saved, [meeting(9102, "Planning Board Meeting", 5, page=455)])
        self.assertEqual([e[1] for e in self.listed(saved)], [own_id(9102), own_id(9101)])

    def test_runs_a_read_with_nothing_left_to_list_removes_nothing(self):
        # Every scheduled meeting lost its agenda flag; the one record left
        # is a canceled meeting never listed: no good read, nothing removed.
        saved, _ = self.merged([], [meeting(9101, "Board of Trustees Regular Meeting", 2),
                                    meeting(9102, "Planning Board Meeting", 9, page=455)])
        again, result = self.merged(saved, [meeting(9101, "Board of Trustees Regular Meeting", 2, agenda=None),
                                            meeting(9102, "Planning Board Meeting", 9, page=455, agenda=None),
                                            meeting(9104, "Conservation Council Meeting", 12, agenda=False, status="canceled")])
        self.assertEqual(result["status"], "ok")
        self.assertEqual(self.listed(again), self.listed(saved))

    def test_runs_records_without_ids_keep_the_rules_of_every_source(self):
        def rec(title, day, **more):
            return {"title": title, "date": DAY[day], "time": "19:00", "agenda_published": True, **more}
        # With a page of its own: the listing keeps its id through a new
        # title and date (the same page).
        saved, _ = self.merged([], [rec("Planning Board Meeting", 9, url="https://agendas.example/m/77"),
                                    rec("Zoning Board of Appeals", 16, url="https://agendas.example/m/78")])
        first = {e["title"]: e["id"] for e in saved}
        saved, _ = self.merged(saved, [rec("Planning Board Meeting - Amended Agenda", 10, url="https://agendas.example/m/77"),
                                       rec("Zoning Board of Appeals", 16, url="https://agendas.example/m/78")])
        self.assertEqual(self.listed(saved), [
            ("Planning Board Meeting - Amended Agenda", first["Planning Board Meeting"], DAY[10], "19:00", "scheduled",
             "https://agendas.example/m/77"),
            ("Zoning Board of Appeals", first["Zoning Board of Appeals"], DAY[16], "19:00", "scheduled",
             "https://agendas.example/m/78"),
        ])
        # Without one (the list of meetings stands in): a new title is a new
        # listing, and the old one leaves (the whole feed); the shared list
        # address never passes an id on.
        saved, _ = self.merged([], [rec("Planning Board Meeting", 9), rec("Zoning Board of Appeals", 16)])
        saved, _ = self.merged(saved, [rec("Planning Board Meeting and Public Hearing", 9),
                                       rec("Conservation Council Meeting", 12)])
        self.assertEqual([e[0] for e in self.listed(saved)], ["Conservation Council Meeting",
                                                              "Planning Board Meeting and Public Hearing"])
        self.assertEqual(len({e["id"] for e in saved}), 2)
        self.assertNotIn(first["Zoning Board of Appeals"], {e["id"] for e in saved})

    def test_runs_a_switch_from_another_type_lists_each_meeting_once(self):
        # The source was a plain json source (ids from title and date, no
        # feed_id). Its first meetings read retires those listings, so no
        # meeting is listed twice.
        def old_id(title, day):
            return md5(f"meetings:{title}:{day}".encode()).hexdigest()[:12]
        before = [
            {"id": old_id("Board of Trustees Regular Meeting", DAY[6]), "source_key": "meetings",
             "title": "Board of Trustees Regular Meeting", "date": DAY[6], "time": "19:30", "url": "/meetings",
             "status": "scheduled"},
            {"id": old_id("Planning Board Meeting", YESTERDAY), "source_key": "meetings",
             "title": "Planning Board Meeting", "date": YESTERDAY, "time": "19:00", "url": "/meeting/440",
             "status": "scheduled"},
            {"id": "lib1", "source_key": "library", "title": "Storytime", "date": DAY[2]},
        ]
        saved, _ = self.merged(before, [meeting(9101, "Board of Trustees Regular Meeting", 6)])
        self.assertEqual(self.listed(saved), [("Board of Trustees Regular Meeting", own_id(9101), DAY[6], "19:30",
                                               "scheduled", "/meetings")])
        self.assertIn(before[2], saved)
        # From then on the feed's own listings in the past stay as history.
        for e in saved:
            e["date"] = YESTERDAY if e["id"] == own_id(9101) else e["date"]
        saved, _ = self.merged(saved, [meeting(9102, "Planning Board Meeting", 3, page=455)])
        self.assertEqual([e[1] for e in self.listed(saved)], [own_id(9101), own_id(9102)])
        # A record without an id of its own: also the feed's, kept when past.
        saved, _ = self.merged(saved, [{"title": "Arts Council Meeting", "date": DAY[2], "agenda_published": True}])
        arts = [e for e in saved if e["title"] == "Arts Council Meeting"]
        self.assertEqual([e["feed_id"] for e in arts], [""])
        arts[0]["date"] = YESTERDAY
        saved, _ = self.merged(saved, [meeting(9102, "Planning Board Meeting", 3, page=455)])
        self.assertIn("Arts Council Meeting", [e[0] for e in self.listed(saved)])

    def test_an_empty_file_never_wipes_the_calendar(self):
        # The whole run, twice: a good file, then the file empty (a writer
        # caught halfway). The second run keeps the first run's events.
        (self.folder / "sources.json").write_text(json.dumps({"meetings": self.source(page_url="/meeting/{meeting_id}")}))
        data = self.folder / "data"

        def collect_run():
            env = {**os.environ, "CALENDAR_TIMEZONE": "America/Chicago"}
            done = subprocess.run([sys.executable, str(COLLECTORS / "collect.py"), "--sources", str(self.folder / "sources.json"),
                                   "--data", str(data)], capture_output=True, text=True, env=env, timeout=120)
            self.assertEqual(done.returncode, 0, done.stderr)
            return (json.loads((data / "pipeline-events.json").read_text()),
                    json.loads((data / "pipeline-sources.json").read_text())["meetings"])

        (self.folder / "meetings.json").write_text(json.dumps(owner_feed()))
        events, status = collect_run()
        self.assertEqual((len(events), status["status"]), (2, "ok"))
        # No collector mark is ever saved.
        self.assertFalse(any(k.startswith("_") for e in events for k in e))
        (self.folder / "meetings.json").write_text("")
        again, status = collect_run()
        self.assertEqual(status["status"], "failed")
        self.assertEqual(sorted(e["id"] for e in again), sorted(e["id"] for e in events))
        # The page appears: same ids, the new address.
        later = owner_feed()
        later[0]["meeting_id"] = 812
        (self.folder / "meetings.json").write_text(json.dumps(later))
        third, status = collect_run()
        self.assertEqual(status["status"], "ok")
        self.assertEqual(sorted(e["id"] for e in third), sorted(e["id"] for e in events))
        self.assertIn("/meeting/812", {e["url"] for e in third})


class BodyFieldTest(unittest.TestCase):
    """A "body" field elsewhere (a CMS export's description) is no board."""

    @classmethod
    def setUpClass(cls):
        load_adapters()

    def test_a_json_sources_body_is_not_a_meeting_field(self):
        folder = Path(tempfile.mkdtemp())
        (folder / "sources.json").write_text("{}")
        (folder / "cms.json").write_text(json.dumps([
            {"id": 1, "title": "Storytime", "date": DAY[1], "time": "10:30", "location": "Riverton Public Library",
             "body": "<p>Songs and stories for ages 2-5.</p>"},
            {"id": 2, "title": "Chess Club", "date": DAY[2], "time": "16:00", "location": "Riverton Public Library",
             "body": "Planning Board members welcome; boards provided."},
        ]))
        result = collect.run_source("library", {"name": "Riverton Public Library", "type": "json", "path": "cms.json"},
                                    {**SETTINGS, "sources_file": folder / "sources.json"})
        self.assertEqual(result["status"], "ok", result)
        for event in result["events"]:
            self.assertEqual([k for k in ("body", "meeting_body", "feed_id") if k in event], [], event["title"])
            self.assertEqual(event["category"], "events")


if __name__ == "__main__":
    unittest.main()
