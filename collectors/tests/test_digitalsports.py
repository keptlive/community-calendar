"""The "digitalsports" type: school athletics schedules. An invented school
(Riverton High School) and a stand-in for its site; no network.

    python3 -m unittest discover -s collectors/tests
"""
import argparse
import contextlib
import io
import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from hashlib import md5
from pathlib import Path
from unittest import mock
from zoneinfo import ZoneInfo

COLLECTORS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(COLLECTORS))

import collect  # noqa: E402
from adapters import school_sports  # noqa: E402
from fetchers import Fetcher, Page  # noqa: E402
import registry  # noqa: E402
from registry import load_adapters  # noqa: E402

TZ = ZoneInfo("America/Chicago")
# Every test runs on a fixed day, whatever the day it is run.
NOW = datetime(2026, 12, 9, 10, 0, tzinfo=TZ)


class FixedClock(datetime):
    """``datetime`` with ``now()`` fixed at ``FixedClock.at``."""
    at = NOW

    @classmethod
    def now(cls, tz=None):
        return cls.at.astimezone(tz) if tz else cls.at.replace(tzinfo=None)


SITE = "https://00000.digitalsports.example"
SETTINGS = {"timezone": "America/Chicago", "user_agent": "Test/1.0", "sources_file": None, "data": None}
SCHEDULE_PAGE = """<html><script>
jQuery('#full-calendar').fullCalendar({
    events: { url: 'schedule-json.php', type: 'post',
        data: {
            entityId: '4321',
            entityType: '3',
            req_event_team: 'null'
        } } });
</script></html>"""


def at(days, clock):
    """A local wall-clock time ``days`` from the test's today, as the site writes it."""
    return (NOW + timedelta(days=days)).strftime("%Y-%m-%d ") + clock + ":00"


def game(number, title, description, days, clock, end=None):
    return {"id": number, "title": title, "description": description, "start": at(days, clock),
            "end": end if end is not None else at(days, clock), "backgroundColor": "#3366CC", "textColor": "#fff"}


ENTRIES = [
    game(101, "Girls (V) Basketball [A]", "4:30PM @ Lakeside High School - Lakeside High School - ", 5, "16:30",
         at(5, "17:59")),
    game(102, "Boys (JV) Soccer [H]", "5:00PM Vs Pine Hollow Academy - Riverton - Upper Field - ", 6, "17:00",
         at(6, "18:29")),
    game(103, "Boys (MOD) Basketball [H]", "5:00PM Vs Lakeside Middle School - ", 7, "17:00", at(7, "18:29")),
    game(104, "Boys and girls (V) Cross Country [A]",
         "9:00AM @ Pine Hollow Academy - Pine Trail - PHA - Riverton Cup", 8, "09:00", at(8, "13:00")),
    game(105, "Girls (V) Volleyball [H] - POSTPONED", "4:30PM Vs Lakeside High School - Riverton High School - ",
         9, "16:30"),
    game(106, "Boys (V) Wrestling [A]", "5:00PM @ Lakeside High School - Lakeside Gym - CANCELLED", 9, "17:00"),
    game(107, "Girls (JV) Volleyball [A]", "4:30PM @ TBA - TBA - ", 10, "16:30"),
    game(108, "Coed (U) Bowling [H]", "TBA Vs Pine Hollow Academy - Riverton Lanes - ", 11, "00:00"),
    game(109, "Boys (8) Soccer [A]", "3:30PM @ Lakeside Middle School - Lakeside Middle School - ", 12, "15:30"),
    game(111, "Boys (V) Basketball [A]", "6:30PM @ Lakeside High School - Lakeside High School - PPD", 13, "18:30"),
    game(110, "Girls (V) Basketball [H]", "6:00PM Vs Lakeside High School - Riverton High School - ", 40, "18:00",
         at(40, "19:29")),
    # Today's game (the site only lists it when the month is asked from its
    # 1st), a scrimmage, and a game too old to keep.
    game(112, "Boys (V) Basketball [H]", "7:00PM Vs Lakeside High School - Riverton High School - ", 0, "19:00"),
    game(113, "Boys (V) Baseball [S]", "5:00PM @ Lakeside High School - Lakeside High School - ", 14, "17:00"),
    game(114, "Girls (V) Soccer [H]", "4:00PM Vs Lakeside High School - Riverton High School - ", -3, "16:00"),
    # A note that only mentions a status word, and a note with a person's name.
    game(115, "Girls (V) Basketball [H]", "6:00PM Vs Lakeside High School - Riverton High School - Makeup of postponed game",
         15, "18:00"),
    game(116, "Girls (V) Basketball [H]", "6:00PM Vs Lakeside High School - Riverton High School - Senior Night for Pat Example",
         16, "18:00"),
    # A team shared with another school, on its home games: listed under its own name, marked away.
    game(117, "Boys (V) Volleyball [A]", "5:00PM @ Riverton-Lakeside - Riverton High School - ", 17, "17:00"),
    game(118, "Boys (V) Volleyball [A]", "5:00PM @ Riverton-Lakeside - Lakeside High School - ", 18, "17:00"),
    game(119, "Boys (JV) Volleyball [A]", "4:30PM @ Riverton-Lakeside - Riverton-Lakeside - ", 19, "16:30"),
    # Entries the parser must skip, one by one.
    "not an entry",
    {"id": 201, "title": "", "start": at(5, "10:00")},
    {"id": 202, "title": "Girls (V) Tennis [H]", "start": "soon"},
    {"id": 203, "title": "Girls (V) Tennis [H]", "start": "2026-13-45 10:00:00"},
]


def stamp(entry):
    try:
        return datetime.strptime(entry["start"], "%Y-%m-%d %H:%M:%S").replace(tzinfo=TZ).timestamp()
    except (TypeError, KeyError, ValueError):
        return None


class FakeSite(Fetcher):
    """Answers like a DigitalSports site: ONE calendar month per request,
    whatever the end of the range, and only for a range that starts on the
    month's first day (a later start comes back without that month)."""
    name = "fake"

    def __init__(self, entries=ENTRIES, page=SCHEDULE_PAGE, broken_after=None, status=200):
        super().__init__({}, "Test/1.0")
        self.entries, self.page, self.broken_after, self.status = entries, page, broken_after, status
        self.gets, self.posts = [], []

    def get(self, url, **kwargs):
        self.gets.append(url)
        return Page(200, self.page, url)

    def post(self, url, **kwargs):
        self.posts.append((url, kwargs.get("data"), kwargs.get("headers")))
        if self.status != 200:
            return Page(self.status, "no", url)
        low, high = int(kwargs["data"]["start"]), int(kwargs["data"]["end"])
        if self.broken_after is not None and len(self.posts) > self.broken_after:
            return Page(200, "<html><body>Database error</body></html>", url)
        begin = datetime.fromtimestamp(low, TZ)
        if (begin.day, begin.hour, begin.minute) != (1, 0, 0):
            begin = (begin.replace(day=1, hour=0, minute=0, second=0, microsecond=0) + timedelta(days=32))
        begin = begin.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        end = (begin + timedelta(days=32)).replace(day=1)
        found = [e for e in self.entries if stamp(e) is None or begin.timestamp() <= stamp(e) < end.timestamp()]
        return Page(200, json.dumps(found), url)


def source(**fields):
    return {"name": "Riverton High School Athletics", "type": "digitalsports", "site": SITE + "/",
            "locality": "local", **fields}


class DigitalSportsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        load_adapters()

    def setUp(self):
        for patcher in (mock.patch.object(school_sports, "DIGITALSPORTS_PAUSE", 0),
                        mock.patch.object(registry, "datetime", FixedClock),
                        mock.patch.object(collect, "datetime", FixedClock)):
            patcher.start()
            self.addCleanup(patcher.stop)

    def run_site(self, site=None, **fields):
        site = site or FakeSite()
        result = collect.run_source("riverton_sports", source(**fields), SETTINGS, fetch=site)
        return result, site

    def test_titles_tags_places_and_status(self):
        result, _ = self.run_site(team_name="Riverton Rams", home_place="Riverton High School, 40 School Street",
                                  months=2, places=["Riverton - Upper Field", "pine trail PHA"])
        self.assertEqual(result["status"], "ok", result)
        events = {int(e["url"].rsplit("=", 1)[1]): e for e in result["events"]}
        self.assertEqual(sorted(events), [n for n in range(101, 120) if n != 114])  # 114 is too old
        self.assertNotIn("status", events[115])
        self.assertNotIn("Pat Example", json.dumps(events[116]))
        # Without "own_names" a shared team's home game reads as an away game against itself.
        self.assertEqual(events[117]["title"], "Riverton Rams Boys Varsity Volleyball at Riverton-Lakeside (away)")
        shared, _ = self.run_site(entity_id="4321", team_name="Riverton Rams", home_place="Riverton High School",
                                  months=2, own_names=["Riverton"])
        shared = {int(e["url"].rsplit("=", 1)[1]): e for e in shared["events"]}
        self.assertEqual([(shared[n]["title"], shared[n]["location"]) for n in (117, 118, 119)],
                         [("Riverton Rams Boys Varsity Volleyball (home)", "Riverton High School"),
                          ("Riverton Rams Boys Varsity Volleyball (home)", "Lakeside High School"),
                          ("Riverton Rams Boys JV Volleyball (home)", "")])
        self.assertEqual(shared[101]["title"], events[101]["title"])  # ordinary games are untouched
        # "[S]" is a scrimmage; home or away then comes from "@" / "Vs".
        self.assertEqual((events[113]["title"], events[113]["tags"]),
                         ("Riverton Rams Boys Varsity Baseball at Lakeside High School (away, scrimmage)",
                          ["baseball", "boys", "varsity", "away", "scrimmage", "school sports"]))
        away = events[101]
        self.assertEqual(away["title"], "Riverton Rams Girls Varsity Basketball at Lakeside High School (away)")
        self.assertEqual(away["tags"], ["basketball", "girls", "varsity", "away", "school sports"])
        self.assertEqual((away["location"], away["time"], away["end_time"], away["category"]),
                         ("Lakeside High School", "16:30", "17:59", "sports"))
        self.assertEqual(away["url"], SITE + "/file/events/details.php?eid=101")
        # The platform's own words stay searchable.
        self.assertIn("Girls (V) Basketball [A]", away["description"])
        home = events[102]
        self.assertEqual(home["title"], "Riverton Rams Boys JV Soccer vs. Pine Hollow Academy (home)")
        self.assertEqual(home["tags"], ["soccer", "boys", "junior varsity", "jv", "home", "school sports"])
        self.assertEqual(home["location"], "Riverton - Upper Field")  # a place with " - " in it
        # A home game that names no place: the home place.
        self.assertEqual(events[103]["location"], "Riverton High School, 40 School Street")
        self.assertIn("modified", events[103]["tags"])
        meet = events[104]
        self.assertEqual(meet["title"], "Riverton Rams Coed Varsity Cross Country at Pine Hollow Academy (away)")
        self.assertEqual((meet["location"], meet["tags"][:3]), ("Pine Trail - PHA", ["cross country", "coed", "varsity"]))
        # The note typed after the place ("Riverton Cup") is left out unless "notes" is on.
        self.assertNotIn("Riverton Cup", json.dumps(meet))
        self.assertEqual(meet["description"],
                         "Boys and girls (V) Cross Country [A]. 9:00AM @ Pine Hollow Academy - Pine Trail - PHA")
        with_notes, _ = self.run_site(entity_id="4321", team_name="Riverton Rams", home_place="Riverton High School",
                                      months=2, notes=True, places=["Pine Trail - PHA"])
        kept = next(e for e in with_notes["events"] if e["url"].endswith("=104"))
        self.assertTrue(kept["description"].endswith("Pine Trail - PHA - Riverton Cup"))
        # Postponed and canceled wording sets the status and leaves the title.
        self.assertEqual((events[105]["status"], events[105]["title"]),
                         ("postponed", "Riverton Rams Girls Varsity Volleyball vs. Lakeside High School (home)"))
        self.assertEqual(events[106]["status"], "canceled")
        self.assertEqual(events[111]["status"], "postponed")
        self.assertNotIn("status", away)
        # An opponent "to be announced" is not put in the title; an end that
        # is not after the start is dropped.
        self.assertEqual(events[107]["title"], "Riverton Rams Girls JV Volleyball (away)")
        self.assertEqual(events[107]["end_time"], "")
        # A time "TBA" at midnight: no time; other levels are kept as written.
        self.assertEqual((events[108]["time"], events[108]["title"]),
                         ("", "Riverton Rams Coed Unified Bowling vs. Pine Hollow Academy (home)"))
        self.assertEqual(events[109]["title"], "Riverton Rams Boys 8 Soccer at Lakeside Middle School (away)")
        self.assertTrue(any("entries skipped" in note for note in result["notes"]))

    def test_games_are_school_sports_unless_the_source_says(self):
        # The calendar's "sports" category (the page's School sports chip)
        # by default; a source's own "category" wins.
        result, _ = self.run_site(months=1)
        self.assertEqual(result["status"], "ok", result)
        self.assertTrue(result["events"])
        self.assertEqual({e["category"] for e in result["events"]}, {"sports"})
        result, _ = self.run_site(months=1, category="schools")
        self.assertEqual({e["category"] for e in result["events"]}, {"schools"})

    def test_months_requests_and_identity(self):
        result, site = self.run_site(months=2)
        # The school's id comes from the schedule page; one request per month.
        self.assertEqual(site.gets, [SITE + "/pages/schedule/schedule.php"])
        self.assertEqual(len(site.posts), 3)
        url, data, headers = site.posts[0]
        self.assertEqual(url, SITE + "/pages/schedule/schedule-json.php")
        self.assertEqual({k: data[k] for k in ("entityId", "entityType", "req_event_team", "req_event_season",
                                                "req_event_types")},
                         {"entityId": "4321", "entityType": "3", "req_event_team": "null", "req_event_season": "",
                          "req_event_types": "null"})
        self.assertEqual(headers, {"X-Requested-With": "XMLHttpRequest",
                                   "Referer": SITE + "/pages/schedule/schedule.php"})
        # Every request is one calendar month from its 1st, the first one
        # the month of two days ago.
        for _, asked, _ in site.posts:
            low, high = (datetime.fromtimestamp(int(asked[k]), TZ) for k in ("start", "end"))
            self.assertEqual((low.day, low.hour, low.minute, high.day, high.hour), (1, 0, 0, 1, 0))
            self.assertLess((high - low).days, 32)
        oldest = (NOW - timedelta(days=2)).date()
        self.assertEqual(datetime.fromtimestamp(int(data["start"]), TZ).date(), oldest.replace(day=1))
        # Today's game is there; one older than two days is not.
        self.assertIn(at(0, "19:00")[:10], [e["date"] for e in result["events"] if e["url"].endswith("=112")])
        self.assertFalse([e for e in result["events"] if e["date"] < oldest.isoformat()])
        ids = {e["url"].rsplit("=", 1)[1]: e["id"] for e in result["events"]}
        self.assertIn("110", ids)  # the second month
        self.assertEqual(ids["101"], md5(b"riverton_sports:#101").hexdigest()[:12])
        # A rescheduled game keeps its id; a set entity_id needs no page.
        moved = [dict(e, start=at(6, "18:00"), end=at(6, "19:00")) if isinstance(e, dict) and e.get("id") == 101
                 else e for e in ENTRIES]
        again, site = self.run_site(FakeSite(moved), entity_id="4321", months=1)
        self.assertEqual(site.gets, [])
        self.assertEqual(len(site.posts), 2)
        game_101 = next(e for e in again["events"] if e["url"].endswith("=101"))
        self.assertEqual((game_101["id"], game_101["date"]), (ids["101"], at(6, "18:00")[:10]))
        self.assertEqual(school_sports._month_starts(datetime(2027, 1, 30).date(), 12)[-1], datetime(2028, 2, 1).date())

    def test_failures_keep_what_the_calendar_has(self):
        # An error page instead of the list: the whole source fails.
        broken, _ = self.run_site(FakeSite(broken_after=1), months=2)
        self.assertEqual((broken["status"], broken["events"]), ("failed", None))
        self.assertTrue(any("not a list of games" in note for note in broken["notes"]))
        # No school id on the page: a note says what to set.
        missing, _ = self.run_site(FakeSite(page="<html>Moved</html>"))
        self.assertEqual((missing["status"], missing["events"]), ("failed", None))
        self.assertTrue(any('"entity_id"' in note for note in missing["notes"]))
        # The site refuses: the source is held, as for every type.
        refused, _ = self.run_site(FakeSite(status=403), entity_id="4321")
        self.assertEqual((refused["status"], refused["http_statuses"]), ("held", [403]))
        # Several hundred months are not read: at most 12 (13 requests).
        many, site = self.run_site(entity_id="4321", months=500)
        self.assertEqual(len(site.posts), 13)

    def test_try_with_a_saved_month(self):
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            (folder / "month.json").write_text(json.dumps(ENTRIES[:4]))
            sources = {"sports": source(entity_id="4321", months=1), "sports_no_id": source(months=1)}
            settings = {**SETTINGS, "sources_file": folder / "sources.json"}

            def tried(key, as_json):
                args = argparse.Namespace(try_key=key, fixture=str(folder / "month.json"), json=as_json)
                printed = io.StringIO()
                with contextlib.redirect_stdout(printed):
                    collect.try_source(args, settings, sources)
                return printed.getvalue()
            # A saved month (the JSON the schedule page loads) answers every month.
            self.assertEqual(len(json.loads(tried("sports", True))), 4)
            # It is not a schedule page: without entity_id the note says so.
            no_id = tried("sports_no_id", False)
            self.assertIn('"entity_id"', no_id)
            self.assertIn("status: failed", no_id)

    def site_on(self, day):
        far = {"id": 701, "title": "Girls (V) Lacrosse [H]", "description": "4:00PM Vs Lakeside - Riverton High School - ",
               "start": "2027-05-20 16:00:00", "end": "2027-05-20 17:30:00"}
        back = {"id": 702, "title": "Boys (V) Basketball [A]", "description": "6:00PM @ Lakeside - Lakeside Gym - ",
                "start": "2027-02-28 18:00:00", "end": "2027-02-28 19:30:00"}
        with mock.patch.object(FixedClock, "at", day):
            result, site = self.run_site(FakeSite([far, back]), entity_id="4321", months=2)
        firsts = [datetime.fromtimestamp(int(data["start"]), TZ).strftime("%Y-%m") for _, data, _ in site.posts]
        return sorted(e["url"].rsplit("=", 1)[1] for e in result["events"]), firsts

    def test_the_far_month_is_read_on_the_first_days(self):
        for day in (datetime(2027, 3, 1, 9, 0, tzinfo=TZ), datetime(2027, 3, 2, 23, 30, tzinfo=TZ)):
            ids, firsts = self.site_on(day)
            self.assertEqual(firsts, ["2027-02", "2027-03", "2027-04", "2027-05"], day)
            self.assertEqual(ids, ["701", "702"], day)
        # On the 3rd, two days back is this month: three months, the old game gone.
        ids, firsts = self.site_on(datetime(2027, 3, 3, 9, 0, tzinfo=TZ))
        self.assertEqual((ids, firsts), (["701"], ["2027-03", "2027-04", "2027-05"]))
        # The bounds themselves, across a new year.
        starts = school_sports._month_starts(datetime(2026, 12, 30).date(), 2, datetime(2027, 1, 1).date())
        self.assertEqual([d.isoformat() for d in starts], ["2026-12-01", "2027-01-01", "2027-02-01", "2027-03-01",
                                                          "2027-04-01"])


class DigitalSportsEntryTest(unittest.TestCase):
    """One entry at a time, on a fixed date: places, notes, shared teams,
    makeup games, clocks and title endings."""

    @classmethod
    def setUpClass(cls):
        load_adapters()

    def event(self, description, title="Girls (V) Basketball [H]", start="2027-01-15 18:00:00", notes=False,
              home_place="Riverton High School", places=(), own_names=(), end=None):
        ctx = registry.Context("riverton_sports", source(), TZ, "Test/1.0", ".", fetch=FakeSite())
        entry = {"id": 501, "title": title, "description": description, "start": start, "end": end or start}
        more = {"places": places} if places else {}
        return school_sports._sports_event(ctx, entry, SITE, "Riverton Rams", home_place, notes=notes,
                                       own_names=own_names, **more)

    def test_the_typed_note_never_reaches_the_event(self):
        # The note with one, two and three " - " inside, after a place, after
        # an empty place (written either way), and as the only part.
        notes = ["Pat Example - Senior Night", "Senior Night - Pat Example - Captain",
                 "Senior Night - honoring Pat Example - Lakeside - Riverton High School"]
        heads = ["6:00PM Vs Lakeside - Riverton High School - ", "6:00PM Vs Lakeside -  - ", "6:00PM Vs Lakeside - - ",
                 "6:00PM @ Lakeside - Lakeside Gym - ", "6:00PM Vs Lakeside - Riverton - Upper Field - ",
                 "6:00PM Vs Lakeside - "]
        for note in notes:
            for head in heads:
                for places in ((), ["Riverton - Upper Field", "Riverton High School - Lower Field"]):
                    event = self.event(head + note, places=places)
                    text = json.dumps(event)
                    self.assertNotIn("Pat Example", text, (head, note, places))
                    self.assertNotIn("Senior Night", text, (head, note, places))
                    # With "notes": true the note is in the description, and only there.
                    kept = self.event(head + note, places=places, notes=True)
                    self.assertIn("Pat Example", kept["description"], (head, note))
                    self.assertNotIn("Pat Example", json.dumps({k: v for k, v in kept.items() if k != "description"}))
        # The finding's own entry: the place is the first part, the rest is the note.
        event = self.event("6:00PM Vs Lakeside - Riverton High School - Pat Example - Senior Night")
        self.assertEqual((event["location"], event["title"]),
                         ("Riverton High School", "Riverton Rams Girls Varsity Basketball vs. Lakeside (home)"))
        self.assertEqual(event["description"], "Girls (V) Basketball [H]. 6:00PM Vs Lakeside - Riverton High School")

    def test_other_dashes_line_breaks_and_brackets_keep_the_note_out(self):
        # The note after an en or em dash, on a second line, in brackets after
        # the opponent, or after a dash with no space behind it.
        cases = [
            ("6:00PM Vs Lakeside \u2013 Riverton Gym \u2013 Pat Example Senior Night", "home", "Riverton High School"),
            ("6:00PM Vs Lakeside\u2014Riverton Gym\u2014Pat Example", "home", "Riverton High School"),
            ("6:00PM @ Lakeside \u2014 Pat Example Senior Night", "away", "Lakeside"),
            ("6:00PM @ Lakeside \u2013 Lakeside Gym \u2013 Pat Example \u2013 Senior Night", "away", "Lakeside"),
            ("6:00PM Vs Lakeside<br>Pat Example Senior Night - Riverton Gym - ", "home", "Riverton High School"),
            ("6:00PM Vs Lakeside<BR />Pat Example", "home", "Riverton High School"),
            ("6:00PM Vs Lakeside - Riverton Gym - \nPat Example Senior Night", "home", "Riverton Gym"),
            ("6:00PM Vs Lakeside\r\nPat Example Senior Night", "home", "Riverton High School"),
            ("6:00PM Vs Lakeside\\nPat Example Senior Night", "home", "Riverton High School"),
            ("<p>6:00PM Vs Lakeside</p><p>Pat Example Senior Night</p>", "home", "Riverton High School"),
            ("6:00PM @ Lakeside (Bus at 4:30, Pat Example) - Lakeside HS - ", "away", "Lakeside HS"),
            ("6:00PM @ Lakeside (Pat Example) - Lakeside HS - Senior Night", "away", "Lakeside"),
            ("6:00PM Vs Lakeside - Riverton Gym -Pat Example - ", "home", "Riverton Gym"),
            ("6:00PM Vs Lakeside - Riverton Gym- Pat Example - ", "home", "Riverton Gym"),
            ("6:00PM Vs Lakeside -Pat Example - Riverton Gym - ", "home", "Riverton Gym"),
        ]
        for text, side, place in cases:
            title = "Girls (V) Basketball [H]" if side == "home" else "Girls (V) Basketball [A]"
            event = self.event(text, title=title)
            dumped = json.dumps(event)
            self.assertNotIn("Pat Example", dumped, text)
            self.assertNotIn("Senior Night", dumped, text)
            self.assertNotIn("Bus at", dumped, text)
            self.assertEqual(event["location"], place, text)
            self.assertTrue(event["title"].endswith(("vs. Lakeside (home)", "at Lakeside (away)")), (text, event["title"]))
            # With "notes": true the note is kept, in the description only.
            kept = self.event(text, title=title, notes=True)
            self.assertIn("Pat Example", kept["description"], text)
            self.assertNotIn("Pat Example", json.dumps({k: v for k, v in kept.items() if k != "description"}), text)
        # What cannot be told apart: a note typed into the place itself, with
        # nothing after it. It is shown as the place (the docs say so).
        self.assertEqual(self.event("6:00PM Vs Lakeside - Pat Example - ")["location"], "Pat Example")

    def test_places_with_a_dash_need_the_setting(self):
        text = "5:00PM Vs Pine Hollow Academy - Riverton High School - Lower Field - Pat Example"
        # Without "places" and with no note, the place is cut at the first " - ".
        bare = "5:00PM Vs Pine Hollow Academy - Riverton High School - Lower Field - "
        self.assertEqual(self.event(bare, home_place="")["location"], "Riverton High School")
        self.assertEqual(self.event(bare.replace("Vs", "@"), title="Girls (V) Basketball [A]", home_place="")["location"],
                         "Riverton High School")
        # With a note after it, an unknown place is left out: home_place, or the opponent's name.
        self.assertEqual(self.event(text, home_place="Riverton High School, 40 School Street")["location"],
                         "Riverton High School, 40 School Street")
        self.assertEqual(self.event(text.replace("Vs", "@"), title="Girls (V) Basketball [A]", home_place="")["location"],
                         "Pine Hollow Academy")
        # Listed (case and punctuation do not matter), the whole name is the place.
        for listed in (["Riverton High School - Lower Field"], ["riverton high school lower field"],
                       ["Riverton High School: Lower Field", "Maple Hollow - Pine Field"]):
            event = self.event(text, places=listed)
            self.assertEqual(event["location"], "Riverton High School - Lower Field", listed)
            self.assertNotIn("Pat Example", json.dumps(event))
        # home_place counts as a known place too.
        event = self.event("5:00PM Vs Lakeside - Riverton - Upper Field - Pat Example", home_place="Riverton - Upper Field")
        self.assertEqual(event["location"], "Riverton - Upper Field")
        # A single part after the opponent is the note unless it is a known place.
        self.assertEqual(self.event("5:00PM Vs Lakeside - Riverton Lanes", home_place="")["location"], "")
        self.assertEqual(self.event("5:00PM Vs Lakeside - Riverton Lanes", places=["Riverton Lanes"])["location"],
                         "Riverton Lanes")

    def test_own_names_match_whole_names_only(self):
        own = ["Riverton"]
        shared = ["@ Riverton-Lakeside - Riverton High School - ", "@ Riverton / Maple Hollow - Riverton High School - ",
                  "@ Riverton & Pine Hollow - Riverton High School - ", "@ RIVERTON-Lakeside - Riverton High School - "]
        for text in shared:
            event = self.event("5:00PM " + text, title="Boys (V) Volleyball [A]", own_names=own)
            self.assertEqual(event["title"], "Riverton Rams Boys Varsity Volleyball (home)", text)
        # Another school whose name starts with the same word is an opponent.
        for name in ("Riverton Christian Academy", "Rivertonville Prep", "Lakeside-Riverton"):
            event = self.event(f"5:00PM @ {name} - {name} - ", title="Boys (V) Volleyball [A]", own_names=own)
            self.assertEqual(event["title"], f"Riverton Rams Boys Varsity Volleyball at {name} (away)", name)
        # An own name of two pieces matches the two first pieces joined.
        event = self.event("5:00PM @ Riverton-Lakeside/Maple Hollow - Lakeside High School - ",
                           title="Boys (V) Volleyball [A]", own_names=["Riverton-Lakeside"])
        self.assertEqual(event["title"], "Riverton Rams Boys Varsity Volleyball (home)")

    def test_a_makeup_game_is_not_postponed(self):
        for note in ("Postponed from 12/3", "PPD from 12/3", "postponed  from Dec 3", "PP'D from 12/3 - Pat Example",
                     "Postponed (from 12/3)", "Postponed: from 12/3"):
            event = self.event("6:00PM Vs Lakeside - Riverton High School - " + note)
            self.assertNotIn("status", event, note)
            self.assertEqual(event.get("status", "scheduled"), "scheduled")
        for note in ("PPD to 12/5", "Postponed", "Cancelled - weather"):
            self.assertIn(self.event("6:00PM Vs Lakeside - Riverton High School - " + note)["status"],
                          ("postponed", "canceled"), note)
        # The same in a title: the makeup game, with a clean title.
        event = self.event("6:00PM Vs Lakeside - Riverton High School - ",
                           title="Girls (V) Basketball [H] (Postponed from 12/3)")
        self.assertEqual((event.get("status"), event["title"], event["tags"][0]),
                         (None, "Riverton Rams Girls Varsity Basketball vs. Lakeside (home)", "basketball"))
        for title in ("Girls (V) Basketball [H] - Postponed: from 12/3", "Girls (V) Basketball [H] - Postponed (from 12/3)"):
            event = self.event("6:00PM Vs Lakeside - Riverton High School - ", title=title)
            self.assertEqual((event.get("status"), event["title"]),
                             (None, "Riverton Rams Girls Varsity Basketball vs. Lakeside (home)"), title)

    def test_the_written_clock_wins(self):
        # A start of 00:00 with a clock written: the written clock.
        event = self.event("6:00PM Vs Lakeside - Riverton High School - ", start="2027-01-15 00:00:00")
        self.assertEqual((event["date"], event["time"], event["end_time"]), ("2027-01-15", "18:00", ""))
        event = self.event("12:30PM Vs Lakeside - Riverton High School - ", start="2027-01-15 00:00:00",
                           end="2027-01-15 01:00:00")
        self.assertEqual((event["time"], event["end_time"]), ("12:30", ""))
        # They agree: the end stays.
        event = self.event("4:30PM @ Lakeside - Lakeside Gym - ", title="Girls (V) Basketball [A]",
                           start="2027-01-15 16:30:00", end="2027-01-15 17:59:00")
        self.assertEqual((event["time"], event["end_time"]), ("16:30", "17:59"))
        # No clock and midnight, or TBA: no time.
        self.assertEqual(self.event("Vs Lakeside - Riverton High School - ", start="2027-01-15 00:00:00")["time"], "")
        self.assertEqual(self.event("TBA Vs Lakeside - Riverton High School - ", start="2027-01-15 00:00:00")["time"], "")
    def test_title_endings_are_not_the_sport(self):
        # "Rescheduled" and the like at the end of a title are not part of the sport.
        for title in ("Girls (V) Basketball [H] - Rescheduled", "Girls (V) Basketball - Rescheduled [H]",
                      "Girls (V) Basketball [H] (Rescheduled)", "Girls (V) Basketball [H] - Make-up Game",
                      "Girls (V) Basketball [H] - New Time"):
            event = self.event("6:00PM Vs Lakeside - Riverton High School - ", title=title)
            self.assertEqual((event["title"], event["tags"][0]),
                             ("Riverton Rams Girls Varsity Basketball vs. Lakeside (home)", "basketball"), title)


if __name__ == "__main__":
    unittest.main()
