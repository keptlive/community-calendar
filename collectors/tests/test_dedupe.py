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

    def test_collapses_aggregator_at_venue_and_prefixed_titles_by_street_address(self):
        events = [
            {
                "id": "v1",
                "title": "Open Mic Night",
                "date": "2026-12-11",
                "time": "19:00",
                "location": "Riverton Books, 67 Central Ave",
                "description": "Bring a poem or acoustic song for open mic night.",
                "url": "https://rivertonbooks.example/open-mic",
                "source": "Riverton Books",
                "source_key": "riverton_books",
            },
            {
                "id": "agg1",
                "title": "Open Mic at Riverton Books",
                "date": "2026-12-11",
                "time": "19:00",
                "location": "67 Central Ave, Riverton, NY",
                "description": "",
                "url": "https://livemusic.example/events/open-mic",
                "source": "Regional Live Music",
                "source_key": "regional_music",
            },
            {
                "id": "brew1",
                "title": "🧠 TRIVIA: Weekly Pub Trivia!",
                "date": "2026-12-09",
                "time": "19:00",
                "location": "444 Saw Mill Rd, Lakeside, NY",
                "description": "",
                "source": "Lakeside Brewing",
                "source_key": "lakeside_brewing",
            },
            {
                "id": "triv1",
                "title": "Weekly Pub Trivia at Lakeside Brewing",
                "date": "2026-12-09",
                "time": "19:00",
                "location": "Lakeside Brewing, 444 Saw Mill Rd, Lakeside, NY",
                "description": "Free team trivia every Wednesday with prizes.",
                "source": "Pub Trivia Network",
                "source_key": "trivia_net",
            },
        ]
        out = collect.dedupe_cross_source(events)
        self.assertEqual(len(out), 2)
        by_id = {e["id"]: e for e in out}
        self.assertIn("v1", by_id)
        self.assertEqual(by_id["v1"]["also_listed_by"], ["Regional Live Music"])
        self.assertIn("triv1", by_id)
        self.assertEqual(by_id["triv1"]["also_listed_by"], ["Lakeside Brewing"])

        # Subtitle mismatch ("Holiday in Vegas: Tribute Act" vs "Tribute Act Starring Performer at PAC")
        sub_events = [
            {
                "id": "pac1",
                "title": "Holiday in Vegas: Viva Las Retro",
                "date": "2026-12-11",
                "time": "7:30 PM",
                "location": "Maple PAC, 480 North Bedford Road, Maple",
                "description": "An evening tribute concert at the performing arts center.",
                "source": "Maple PAC",
                "source_key": "maple_pac",
            },
            {
                "id": "agg2",
                "title": "Viva Las Retro Starring Alex Ray at Maple Performing Arts Center",
                "date": "2026-12-11",
                "time": "19:30",
                "location": "Maple Performing Arts Center, 480 N Bedford Rd, Maple, NY",
                "description": "",
                "source": "Regional Live Music",
                "source_key": "regional_music",
            },
        ]
        sub_out = collect.dedupe_cross_source(sub_events)
        self.assertEqual(len(sub_out), 1)
        self.assertEqual(sub_out[0]["id"], "pac1")
        self.assertEqual(sub_out[0]["also_listed_by"], ["Regional Live Music"])
        self.assertEqual(sub_out[0]["merged_ids"], ["agg2"])

    def test_never_collapses_different_street_addresses_or_relative_urls(self):
        # Two venues in the same town with different street addresses on NYE
        # (library early closure vs bar NYE party) must NEVER merge.
        nye_events = [
            {
                "id": "lib-nye",
                "title": "Closed Early for New Year's Eve",
                "date": "2026-12-31",
                "time": "17:00",
                "location": "Riverton Free Library, 171 Maple Dr",
                "source": "Riverton Free Library",
                "source_key": "library",
            },
            {
                "id": "bar-nye",
                "title": "New Years Eve at The Corner Bar",
                "date": "2026-12-31",
                "time": "17:00",
                "location": "The Corner Bar Riverton, 130 Main St, Riverton",
                "source": "The Corner Bar Riverton",
                "source_key": "corner_bar",
            },
        ]
        self.assertEqual(len(collect.dedupe_cross_source(nye_events)), 2)

        # Two municipalities with identical relative CivicPlus feed paths must
        # NEVER merge on URL equality.
        muni_events = [
            {
                "id": "town-a",
                "title": "Christmas Day (City Hall Closed)",
                "date": "2026-12-25",
                "location": "- Northvale NY 10501",
                "url": "/common/modules/iCalendar/iCalendar.aspx?feed=calendar&catID=14",
                "source": "City of Northvale",
                "source_key": "northvale",
            },
            {
                "id": "town-b",
                "title": "Christmas Day",
                "date": "2026-12-25",
                "location": "-",
                "url": "/common/modules/iCalendar/iCalendar.aspx?feed=calendar&catID=14",
                "source": "Village of Southport",
                "source_key": "southport",
            },
        ]
        self.assertEqual(len(collect.dedupe_cross_source(muni_events)), 2)


if __name__ == "__main__":
    unittest.main()
