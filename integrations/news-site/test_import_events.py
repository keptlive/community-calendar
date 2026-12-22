import json
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from import_events import convert_listing, convert_snapshot, run

NY = ZoneInfo("America/New_York")
NOW = datetime(2026, 12, 16, 13, tzinfo=NY)
EXAMPLE = json.loads((Path(__file__).parent / "settings.example.json").read_text())

SCHOOL = "Millbrook School District"
LISTING = {
    "timezone": "America/New_York", "id_prefix": "millbrook-",
    "categories": [
        {"title": r"\bdistrict vote\b", "to": "civic"},
        {"title": r"\bboard meeting\b", "to": "government"},
        {"source": [SCHOOL, "School copy"], "title": "no school|recess", "to": "schools"},
        {"source": [SCHOOL, "School copy"], "to": "school-events"},
    ],
    "locations": [{"match": "^See the listing$", "to": ""}],
    "location_from_title": [SCHOOL],
    "meeting_bodies": [{"source": SCHOOL, "title": "board meeting", "body": "School Board"}],
    "mirrors": [{"source": "School copy", "host": "copies.example", "of": SCHOOL, "of_key": "school"}],
}
VOTE = {
    "verification": "source_dated", "source": SCHOOL, "date": "2026-12-17", "source_event_id": "v1",
    "title": "District vote @ Town Library", "source_status": "ok", "location": "See the listing",
    "url": "https://school.example/events", "official_source_key": "school",
    "start_at": "2026-12-17T12:00:00-05:00", "end_at": "2026-12-17T20:00:00-05:00",
}
COPY = {**VOTE, "source": "School copy", "official_source_key": None,
        "url": "https://copies.example/1", "start_at": "2026-12-17 12:00:00 -0500"}


def snapshot(*events, status="ok"):
    return {"checked_at": "2026-12-16T12:00:00+00:00", "events": list(events),
            "sources": {"Town Library": {"status": status, "page": "https://library.example",
                                         "last_success": "2026-12-16T11:00:00+00:00"}}}


STORY = {"id": "s1", "title": "Story Time", "date": "2026-12-18", "source": "Town Library",
         "url": "https://library.example/s1", "category": "libraries",
         "start": "2026-12-18T15:30:00+00:00", "end": "2026-12-18T16:00:00+00:00"}


class Snapshot(unittest.TestCase):
    def convert(self, *events, **more):
        return convert_snapshot(snapshot(*events, **more), EXAMPLE)

    def test_times_place_and_receipt(self):
        events, sources, _ = self.convert(STORY)
        e = events[0]
        self.assertEqual((e["time"], e["end_time"], e["location"], e["end_date"]),
                         ("10:30", "11:00", "Town Library", "2026-12-18"))
        self.assertEqual(sources["town-library"]["listed"], 1)
        self.assertEqual(sources["_snapshot"]["checked_at"], "2026-12-16T12:00:00+00:00")

    def test_categories(self):
        def category(title, given):
            return self.convert({**STORY, "title": title, "category": given})[0][0]["category"]
        self.assertEqual(category("Winter Recess", "schools"), "schools")
        self.assertEqual(category("Concert", "schools"), "school-events")
        self.assertEqual(category("Fair", "community"), "events")
        self.assertEqual(category("Fair", "recreation"), "recreation")

    def test_left_out(self):
        self.assertEqual(self.convert({**STORY, "status": "unlisted_requires_recheck"},
                                      {**STORY, "time_status": "source_conflict"})[0], [])
        self.assertEqual(len(self.convert(STORY, {**STORY, "id": "s2"})[0]), 1)

    def test_all_day_end_is_the_day_after(self):
        e = self.convert({**STORY, "all_day": True, "all_day_end": "2026-12-20"})[0][0]
        self.assertEqual((e["all_day"], e["time"], e["end_date"]), (True, "", "2026-12-19"))

    def test_meeting_and_failed_source(self):
        events, sources, _ = self.convert({**STORY, "committee": "Parks & Trees"}, status="error")
        self.assertEqual(events[0]["reporting_url"],
                         "https://news.example.org/meetings?committee=Parks+%26+Trees")
        self.assertIn("could not be fully refreshed", events[0]["source_note"])
        self.assertEqual(sources["town-library"]["status"], "failed")

    def test_run_writes_both_files_and_keeps_them_when_the_input_is_empty(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder, "in.json")
            settings = {**EXAMPLE, "input": str(source), "output": folder}
            source.write_text(json.dumps(snapshot(STORY)))
            run(settings)
            written = Path(folder, "pipeline-events.json").read_bytes()
            self.assertEqual(json.loads(written)[0]["id"], "s1")
            source.write_text(json.dumps(snapshot()))
            with self.assertRaises(ValueError):
                run(settings)
            self.assertEqual(Path(folder, "pipeline-events.json").read_bytes(), written)


class Listing(unittest.TestCase):
    def test_a_copy_gives_way_to_the_organizer(self):
        for rows in ([VOTE, COPY], [COPY, VOTE]):
            events, _, copies = convert_listing(rows, LISTING, NOW)
            self.assertEqual((len(events), len(copies)), (1, 1))
            e = events[0]
            self.assertEqual((e["source"], e["time"], e["end_time"], e["location"], e["category"]),
                             (SCHOOL, "12:00", "20:00", "Town Library", "civic"))

    def test_another_time_is_another_event(self):
        later = {**COPY, "start_at": "2026-12-17T15:00:00-05:00"}
        self.assertEqual(len(convert_listing([VOTE, later], LISTING, NOW)[0]), 2)

    def test_unconfirmed_and_past_events_are_left_out(self):
        for change in ({"verification": "unknown"}, {"expires_at": "2026-12-16T11:40:00-05:00"},
                       {"event_status": "removed"}):
            self.assertEqual(convert_listing([{**VOTE, **change}], LISTING, NOW)[0], [])

    def test_canceled_and_meeting_body(self):
        e = convert_listing([{**VOTE, "title": "Board Meeting", "event_status": "cancelled"}],
                            LISTING, NOW)[0][0]
        self.assertEqual((e["status"], e["category"], e["meeting_body"]),
                         ("canceled", "government", "School Board"))

    def test_several_days(self):
        recess = {**VOTE, "title": "Winter Recess", "date": "2026-12-24", "start_at": None,
                  "end_at": None, "all_day": True, "exclusive_end_date": "2027-01-02"}
        e = convert_listing([recess], LISTING, NOW)[0][0]
        self.assertEqual((e["end_date"], e["time"], e["category"]), ("2027-01-01", "", "schools"))
        after = datetime(2027, 1, 2, tzinfo=NY)
        self.assertEqual(convert_listing([recess], LISTING, after)[0], [])

    def test_a_bad_file_stops(self):
        for rows in ([], {"state": "busy"}, [VOTE, VOTE], [{**VOTE, "date": "2026-12-18"}],
                     [{**VOTE, "url": "javascript:1"}]):
            with self.assertRaises(ValueError):
                convert_listing(rows, LISTING, NOW)


if __name__ == "__main__":
    unittest.main()
