import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import collect  # noqa: E402


class CrossSourceDedupeTests(unittest.TestCase):
    def test_collapses_cross_source_duplicate_keeping_richer_listing(self):
        events = [
            {
                "id": "a1",
                "title": "Winter Holiday Market",
                "date": "2026-12-12",
                "time": "10:00 AM",
                "location": "Village Green",
                "description": "",
                "source": "Village Calendar",
                "source_key": "village",
                "locality": "local",
            },
            {
                "id": "b1",
                "title": "Winter Holiday Market!",
                "date": "2026-12-12",
                "time": "10:00",
                "location": "Village Green, Main St",
                "description": "Local makers, hot cider, live carols, and crafts for families.",
                "url": "https://library.example/market",
                "cost": "Free",
                "source": "Public Library",
                "source_key": "library",
                "locality": "local",
            },
        ]
        out = collect.dedupe_cross_source(events)
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["id"], "b1")
        self.assertEqual(out[0]["also_listed_by"], ["Village Calendar"])

    def test_never_collapses_same_source_events(self):
        events = [
            {
                "id": "s1",
                "title": "Storytime with Chris",
                "date": "2026-12-12",
                "time": "10:00",
                "location": "Room A",
                "source": "Library",
                "source_key": "library",
            },
            {
                "id": "s2",
                "title": "Storytime with Chris",
                "date": "2026-12-12",
                "time": "10:00",
                "location": "Room B",
                "source": "Library",
                "source_key": "library",
            },
        ]
        out = collect.dedupe_cross_source(events)
        self.assertEqual(len(out), 2)

    def test_keeps_different_times_separate(self):
        events = [
            {
                "id": "t1",
                "title": "Community Yoga Class",
                "date": "2026-12-12",
                "time": "09:00",
                "source": "Parks",
                "source_key": "parks",
            },
            {
                "id": "t2",
                "title": "Community Yoga Class",
                "date": "2026-12-12",
                "time": "18:00",
                "source": "Library",
                "source_key": "library",
            },
        ]
        out = collect.dedupe_cross_source(events)
        self.assertEqual(len(out), 2)

    def test_never_collapses_different_venues_sharing_street_word_or_same_title(self):
        events = [
            {
                "id": "v1",
                "title": "Closed for Holiday",
                "date": "2026-11-26",
                "time": "",
                "all_day": True,
                "location": "Riverton Free Library, 10 River Dr",
                "source": "Riverton Free Library",
                "source_key": "riverton_lib",
            },
            {
                "id": "v2",
                "title": "The Library is Closed for Holiday",
                "date": "2026-11-26",
                "time": "",
                "all_day": True,
                "location": "Maple Public Library, 53 Riverton Ave",
                "source": "Maple Public Library",
                "source_key": "maple_lib",
            },
            {
                "id": "v3",
                "title": "Morning Storytime",
                "date": "2026-12-12",
                "time": "10:00",
                "location": "Riverton Free Library",
                "source": "Riverton Free Library",
                "source_key": "riverton_lib",
            },
            {
                "id": "v4",
                "title": "Morning Storytime",
                "date": "2026-12-12",
                "time": "10:00",
                "location": "Maple Public Library",
                "source": "Maple Public Library",
                "source_key": "maple_lib",
            },
        ]
        out = collect.dedupe_cross_source(events)
        self.assertEqual(len(out), 4)

    def test_same_source_dedupe_collapses_exact_duplicates_keeps_different_rooms(self):
        events = [
            {
                "id": "dup1",
                "title": "Storytime Yoga",
                "date": "2026-12-12",
                "time": "10:30 AM",
                "location": "Community Room",
                "description": "",
                "source": "Riverton Library",
                "source_key": "library",
            },
            {
                "id": "dup2",
                "title": "Storytime Yoga!",
                "date": "2026-12-12",
                "time": "10:30",
                "location": "Community Room",
                "description": "Gentle stretching and stories for toddlers and caregivers.",
                "source": "Riverton Library",
                "source_key": "library",
            },
            {
                "id": "roomB",
                "title": "Storytime Yoga",
                "date": "2026-12-12",
                "time": "10:30",
                "location": "Room B",
                "description": "Second session in Room B.",
                "source": "Riverton Library",
                "source_key": "library",
            },
        ]
        out = collect.dedupe_same_source(events)
        self.assertEqual([e["id"] for e in out], ["dup2", "roomB"])


if __name__ == "__main__":
    unittest.main()
