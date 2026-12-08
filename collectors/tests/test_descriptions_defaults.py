"""Full descriptions, and defaults a source states for all its events.

    python3 -m unittest discover -s collectors/tests
"""
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

COLLECTORS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(COLLECTORS))

import collect  # noqa: E402
import eventmodel  # noqa: E402
from registry import load_adapters  # noqa: E402

TZ = ZoneInfo("America/Chicago")
DAY = (datetime.now(TZ) + timedelta(days=10)).strftime("%Y-%m-%d")
SETTINGS = {"timezone": "America/Chicago", "user_agent": "Test/1.0"}

SENIOR_DEFAULTS = {
    "_note": "Everything here is for older adults and free.",
    "audience": "Older adults", "cost": "Free", "tags": ["seniors", "Music"],
    "setting": "indoors", "registration": "drop-in", "organizer": "Riverton Senior Center",
}


def units(text):
    """Length as JavaScript counts it (UTF-16 code units)."""
    return len(text.encode("utf-16-le")) // 2


class DescriptionTest(unittest.TestCase):
    def test_description_becomes_clean_text(self):
        text = eventmodel.description_text
        self.assertEqual(eventmodel.DESCRIPTION_LIMIT, 2000)
        self.assertEqual(text("<p>Hello <b>world</b>!</p>\n\n<ul><li>One</li><li>Two</li></ul>"),
                         "Hello world! One Two")
        self.assertEqual(text("Fish &amp; chips &lt; $10&nbsp;today"), "Fish & chips < $10 today")
        self.assertEqual(text("&lt;p&gt;Open mic.&lt;/p&gt;"), "Open mic.")  # HTML sent as text
        self.assertEqual(text("Bring\x00 a\x07 friend\x1b.\r\n\tThanks"), "Bring a friend. Thanks")
        self.assertEqual(text("<style>p{}</style><script>go()</script><!-- note -->Plain"), "Plain")
        # A tag between two words leaves a space; Word's <o:p> goes too.
        self.assertEqual(text("<span>Register</span><span>Map</span>"), "Register Map")
        self.assertEqual(text("<o:p></o:p>Riverton<o:p></o:p>"), "Riverton")
        # Plain text with angle brackets keeps them: links and emails as
        # Outlook and Teams write them, and anything that is not an HTML tag.
        self.assertEqual(text("Join the meeting<https://meet.rivertonlibrary.example/j/42> or call"),
                         "Join the meeting <https://meet.rivertonlibrary.example/j/42> or call")
        self.assertEqual(text("Questions: Pat Lee <pat@rivertonlibrary.example>"),
                         "Questions: Pat Lee <pat@rivertonlibrary.example>")
        self.assertEqual(text("Players x<y and y>z only. Press <Enter>."), "Players x<y and y>z only. Press <Enter>.")
        # NUL and text-direction controls are dropped.
        self.assertEqual(text("A&#0;B&#x0;C\u202eD\u2066E"), "ABCDE")
        # Anything but text gives nothing.
        for value in (None, True, 7, 2.5, ["First part."], {"html": "x"}, ""):
            self.assertEqual(text(value), "", value)

    def test_long_html_description_keeps_2000_characters(self):
        words = " ".join(f"Riverton{n}" for n in range(1000))
        record = {"title": "Riverton Garden Tour", "date": DAY,
                  "description": f"<div><h2>About &amp; more</h2>\n<p>{words}</p></div>"}
        event = eventmodel.from_record("k", {"name": "Riverton Garden Club"}, record, TZ)
        full = "About & more " + words
        description = event["description"]
        self.assertLessEqual(units(description), 2000)
        self.assertGreater(len(description), 1980)
        self.assertTrue(description.endswith("…"))  # it was cut
        kept = description[:-1]
        self.assertTrue(full.startswith(kept))
        self.assertEqual(full[len(kept)], " ")  # cut between two words
        # Adapters that build events themselves get the same.
        made = eventmodel.make_event("k", {"name": "x"}, "Talk", date=DAY, description="word " * 600)
        self.assertTrue(made["description"].endswith("word…"))
        self.assertLessEqual(units(made["description"]), 2000)
        # One very long word is cut at the limit; a short text is not marked.
        self.assertEqual(units(eventmodel.description_text("x" * 5000)), 2000)
        self.assertEqual(eventmodel.description_text("Short."), "Short.")
        # Emoji count twice in JavaScript: still at most 2,000 there.
        party = eventmodel.description_text("\U0001F389 " * 1200)
        self.assertLessEqual(units(party), 2000)
        self.assertGreater(units(party), 1990)
        # Cleaning a kept description again changes nothing.
        self.assertEqual(eventmodel.description_text(party), party)

    def test_hostile_html_is_cleaned_quickly(self):
        hostile = ["<!-- x" * 20000, "<script>x" * 20000, "<style>x" * 20000, "&lt;!-- " * 20000,
                   "<script " * 20000, "<p " * 40000, "&lt;" * 40000, "<b>x</b>" * 20000,
                   "<a href='" + "x" * 200000]
        started = time.perf_counter()
        for value in hostile:
            self.assertLessEqual(units(eventmodel.description_text(value)), 2000)
        eventmodel.clean("<" * 200000)
        self.assertLess(time.perf_counter() - started, 10)  # about 0.3 s on a phone


class DefaultsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        load_adapters()
        cls.tmp = tempfile.TemporaryDirectory()
        cls.dir = Path(cls.tmp.name)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def run_records(self, records, **fields):
        (self.dir / "records.json").write_text(json.dumps(records))
        src = {"name": "Riverton Senior Center", "type": "json", "path": "records.json", **fields}
        return collect.run_source("seniors", src, {**SETTINGS, "sources_file": self.dir / "sources.json"})

    def test_defaults_fill_only_what_an_event_leaves_empty(self):
        result = self.run_records([
            {"title": "Riverton Jazz Social", "date": DAY, "cost": "$5", "audience": "Everyone",
             "tags": ["music", "jazz"], "setting": "outdoors", "registration": "unknown",
             "organizer": "Riverton Jazz Club"},
            {"title": "Riverton Card Games", "date": DAY},
            {"title": "Riverton Tag Day", "date": DAY, "tags": [f"tag{n}" for n in range(12)]},
        ], defaults=SENIOR_DEFAULTS)
        self.assertEqual(result["status"], "ok", result)
        events = {e["title"]: e for e in result["events"]}
        jazz = events["Riverton Jazz Social"]
        self.assertEqual((jazz["cost"], jazz["audience"], jazz["setting"], jazz["organizer"]),
                         ("$5", "Everyone", "outdoors", "Riverton Jazz Club"))
        self.assertEqual(jazz["registration"], "drop-in")  # "unknown" counts as empty
        self.assertEqual(jazz["tags"], ["music", "jazz", "seniors"])  # "Music" is already there
        cards = events["Riverton Card Games"]
        self.assertEqual((cards["cost"], cards["audience"], cards["setting"], cards["registration"],
                          cards["organizer"], cards["tags"]),
                         ("Free", "Older adults", "indoors", "drop-in", "Riverton Senior Center",
                          ["seniors", "Music"]))
        self.assertEqual(len(events["Riverton Tag Day"]["tags"]), 12)  # the tag limit holds
        self.assertNotIn("_note", cards)
        # Each event says which fields came from defaults. Tags are added to
        # an event's own; they are listed only when the event had none, so
        # the server may still add topics read from the description.
        self.assertEqual(jazz["from_defaults"], ["registration"])
        self.assertEqual(cards["from_defaults"],
                         ["audience", "cost", "tags", "setting", "registration", "organizer"])

    def test_defaults_are_marked_so_the_description_can_win(self):
        # The organizer's description states a price and registration. The
        # collector does not read descriptions; it marks the fields it filled
        # from defaults, and the server lets the description's words win.
        result = self.run_records([
            {"title": "Riverton Gala", "date": DAY, "description": "Tickets are $45. Registration required."},
            {"title": "Riverton Choir", "date": DAY, "cost": "$10", "registration": "required",
             "setting": "outdoors", "organizer": "Riverton Choir", "audience": "Everyone"},
        ], defaults={"cost": "Free", "registration": "drop-in"})
        events = {e["title"]: e for e in result["events"]}
        gala = events["Riverton Gala"]
        self.assertEqual((gala["cost"], gala["registration"], gala["from_defaults"]),
                         ("Free", "drop-in", ["cost", "registration"]))
        self.assertEqual(gala["description"], "Tickets are $45. Registration required.")
        self.assertNotIn("from_defaults", events["Riverton Choir"])  # nothing filled: no list

    def test_a_place_from_location_default_is_marked_as_a_default(self):
        # The source's usual place fills an event that names none, and is
        # marked, so the event's own page may give its real address; an
        # event's own place is not marked.
        result = self.run_records([
            {"title": "Riverton Craft Fair", "date": DAY},
            {"title": "Riverton River Walk", "date": DAY, "location": "Riverside Park Pavilion"},
        ], location_default="Riverton Arts Center", defaults={"cost": "Free"})
        events = {e["title"]: e for e in result["events"]}
        fair = events["Riverton Craft Fair"]
        self.assertEqual((fair["location"], fair["from_defaults"]), ("Riverton Arts Center", ["location", "cost"]))
        walk = events["Riverton River Walk"]
        self.assertEqual((walk["location"], walk["from_defaults"]), ("Riverside Park Pavilion", ["cost"]))

    def test_ages_default_and_empty_values(self):
        result = self.run_records([
            {"title": "Riverton Tea", "date": DAY},
            {"title": "Riverton Teen Night", "date": DAY, "audience": "Teens"},
            {"title": "Riverton Story Time", "date": DAY, "ages": ["Ages 3-5"]},
        ], defaults={"ages": ["Adults 60+", "", "x" * 90] + [f"Group {n}" for n in range(10)],
                     "tags": [], "cost": "", "audience": "  ", "setting": "", "registration": None})
        self.assertEqual(result["status"], "ok", result)
        events = {e["title"]: e for e in result["events"]}
        tea = events["Riverton Tea"]
        self.assertEqual(len(tea["ages"]), 8)  # at most 8, as for records
        self.assertEqual(tea["ages"][:2], ["Adults 60+", "x" * 70])  # 70 characters each
        self.assertEqual(tea["from_defaults"], ["ages"])
        self.assertEqual(tea["tags"], [])
        self.assertNotIn("cost", tea)
        # "audience" and "ages" say the same thing: the event's own wins.
        self.assertNotIn("ages", events["Riverton Teen Night"])
        self.assertEqual(events["Riverton Story Time"]["ages"], ["Ages 3-5"])
        self.assertEqual(collect.problems({"x": {"name": "X", "type": "manual", "defaults": {
            "tags": [], "cost": "", "ages": "Adults 60+"}}}), [])

    def test_defaults_reach_events_built_by_any_adapter(self):
        src = {"name": "Riverton Senior Center", "type": "static_weekly", "event_title": "Riverton Bingo",
               "weekday": 2, "time": "1:00 PM",
               "until": (datetime.now(TZ) + timedelta(days=30)).strftime("%Y-%m-%d"),
               "defaults": {"cost": "Free", "tags": "seniors"}}
        result = collect.run_source("bingo", src, {**SETTINGS, "sources_file": None})
        self.assertTrue(result["events"])
        self.assertEqual({(e["cost"], tuple(e["tags"])) for e in result["events"]}, {("Free", ("seniors",))})

    def test_bad_defaults_are_reported_and_the_source_skipped(self):
        found = collect.problems({"seniors": {
            "name": "Riverton Senior Center", "type": "json", "path": "records.json",
            "defaults": {"setting": "indoor", "cots": "Free", "tags": [3], "cost": 0,
                         "registration": ["drop-in"], "location": "Hall", "_note": "fine"}}})
        self.assertEqual(len(found), 6, found)
        self.assertTrue(all(line.startswith("seniors: ") for line in found))
        joined = "\n".join(found)
        for part in ('"setting" must be one of unknown, indoors, outdoors, online, mixed, hybrid; "indoor" is not',
                     'unknown setting "cots"', '"tags" must be a list', '"cost" must be text',
                     '"registration" must be one of', 'set "location_default"'):
            self.assertIn(part, joined)
        self.assertEqual(collect.problems({"x": {"name": "X", "type": "manual", "defaults": "Free"}}),
                         ['x: "defaults" must be an object, for example {"cost": "Free"}.'])
        # The source is not run, so nothing wrong is written into its events.
        result = self.run_records([{"title": "Riverton Card Games", "date": DAY}],
                                  defaults={"setting": "indoor"})
        self.assertEqual((result["status"], result["events"]), ("failed", None))
        self.assertIn('"setting"', result["message"])

    def test_full_run_reports_a_bad_default_and_keeps_listings(self):
        sources, data = self.dir / "run-sources.json", self.dir / "run-data"
        (self.dir / "records.json").write_text(json.dumps([{"title": "Riverton Card Games", "date": DAY}]))

        def write(defaults):
            sources.write_text(json.dumps({"seniors": {
                "name": "Riverton Senior Center", "type": "json", "path": "records.json",
                "defaults": defaults}}))

        def collector(*flags):
            env = {**os.environ, "CALENDAR_TIMEZONE": "America/Chicago"}
            return subprocess.run([sys.executable, str(COLLECTORS / "collect.py"), "--sources", str(sources),
                                   "--data", str(data), *flags],
                                  capture_output=True, text=True, env=env, timeout=120)

        write({"cost": "Free"})
        self.assertEqual(collector("--check").returncode, 0)
        self.assertEqual(collector().returncode, 0)
        events = json.loads((data / "pipeline-events.json").read_text())
        self.assertEqual([e["cost"] for e in events], ["Free"])

        write({"cost": "Free", "setting": "indoor"})
        checked = collector("--check")
        self.assertEqual(checked.returncode, 1)
        self.assertIn('seniors: defaults "setting" must be one of', checked.stdout)
        run = collector()
        self.assertIn('warning: seniors: defaults "setting"', run.stderr)
        status = json.loads((data / "pipeline-sources.json").read_text())["seniors"]
        self.assertEqual(status["status"], "failed")
        self.assertIn('"setting"', status["message"])
        self.assertEqual(json.loads((data / "pipeline-events.json").read_text()), events)  # kept


if __name__ == "__main__":
    unittest.main()
