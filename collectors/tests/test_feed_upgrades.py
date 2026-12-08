import json
import sys
import unittest
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import adapters  # noqa: E402,F401
import registry  # noqa: E402


class FakeReply:
    def __init__(self, status_code=200, text=""):
        self.status_code = status_code
        self.ok = 200 <= status_code < 300
        self.text = text
        self.headers = {}

    def json(self):
        return json.loads(self.text)

    def raise_for_status(self):
        if not self.ok:
            raise RuntimeError(f"HTTP {self.status_code}")


class FakeFetch:
    def __init__(self, routes):
        self.routes = routes
        self.calls = []

    def get(self, url, **kwargs):
        self.calls.append(url)
        if url in self.routes:
            status, body = self.routes[url]
            return FakeReply(status, body)
        return FakeReply(404, "not found")


class FeedFirstAdapterTests(unittest.TestCase):
    def setUp(self):
        registry.load_adapters()
        self.tz = ZoneInfo("America/New_York")

    def test_librarycalendar_prefers_json_feed_and_extracts_rich_fields(self):
        payload = [
            {
                "title": "Evening Book Club",
                "url": "https://library.example/event/book-club-1",
                "public": True,
                "published": True,
                "start_date": "2026-12-10 19:00:00",
                "end_date": "2026-12-10 20:15:00",
                "branch": {"1": "Riverton Library"},
                "room": {"2": "Program Room"},
                "age_group": {"3": "Tweens (grades 5-8)"},
                "program_type": {"4": "Books & Reading"},
                "registration_enabled": True,
                "registration_start": "1969-12-31 19:00:00",
                "registration_end": "2026-12-10 18:00:00",
                "description": "<p>Bring your favorite mystery novel.</p>",
            },
            {
                "title": "Online Lecture",
                "url": "/event/online-lecture-2",
                "public": True,
                "published": True,
                "start_date": "2026-12-12 14:00:00",
                "end_date": "2026-12-12 15:00:00",
                "online_address": "https://zoom.example/j/123",
                "description": "Join from home.",
            },
            {
                "title": "Private Staff Meeting",
                "public": False,
                "published": True,
                "start_date": "2026-12-11 09:00:00",
            },
        ]
        fetch = FakeFetch({"https://library.example/events/feed/json": (200, json.dumps(payload))})
        src = {
            "name": "Riverton Library",
            "type": "librarycalendar",
            "url": "https://library.example/events/upcoming",
            "location_default": "Riverton Library, 10 Main St",
            "category": "events",
            "locality": "local",
        }
        ctx = registry.Context("lib", src, self.tz, "TestAgent", Path("."), fetch=fetch)
        events = registry.ADAPTERS["librarycalendar"](ctx)

        self.assertEqual(fetch.calls, ["https://library.example/events/feed/json"])
        self.assertEqual(len(events), 2)
        ev0 = events[0]
        self.assertEqual(ev0["title"], "Evening Book Club")
        self.assertEqual((ev0["date"], ev0["time"], ev0["end_time"]), ("2026-12-10", "19:00", "20:15"))
        self.assertEqual(ev0["location"], "Riverton Library, 10 Main St (Program Room)")
        self.assertEqual(ev0["ages"], ["Tweens (grades 5-8)"])
        self.assertEqual(ev0["tags"], ["Books & Reading"])
        self.assertEqual(ev0["registration"], "required")
        self.assertEqual(ev0["registration_url"], "https://library.example/event/book-club-1")
        self.assertEqual(ev0["registration_deadline"], "2026-12-10T18:00")
        self.assertNotIn("registration_opens", ev0)
        self.assertIn("mystery novel", ev0["description"])

        ev1 = events[1]
        self.assertEqual(ev1["url"], "https://library.example/event/online-lecture-2")
        self.assertEqual(ev1["setting"], "online")

    def test_civicplus_prefers_official_icalendar_feed(self):
        ics_body = (
            "BEGIN:VCALENDAR\r\n"
            "VERSION:2.0\r\n"
            "BEGIN:VEVENT\r\n"
            "SUMMARY:Winter Holiday Market\r\n"
            "DTSTART;TZID=America/New_York:20261212T100000\r\n"
            "DTEND;TZID=America/New_York:20261212T150000\r\n"
            "LOCATION:Town Square\r\n"
            "DESCRIPTION:Local artisans and hot cider.\r\n"
            "URL:https://town.example/Calendar.aspx?EID=99\r\n"
            "END:VEVENT\r\n"
            "END:VCALENDAR\r\n"
        )
        fetch = FakeFetch({
            "https://town.example/common/modules/iCalendar/iCalendar.aspx?catID=14&feed=calendar": (200, ics_body),
        })
        src = {
            "name": "Riverton Village",
            "type": "civicplus",
            "url": "https://town.example/calendar.aspx?CID=14",
            "feed": "https://town.example/common/modules/iCalendar/iCalendar.aspx?catID=14&feed=calendar",
            "category": "events",
            "locality": "local",
        }
        ctx = registry.Context("town", src, self.tz, "TestAgent", Path("."), fetch=fetch)
        events = registry.ADAPTERS["civicplus"](ctx)

        self.assertEqual(len(fetch.calls), 1)
        self.assertIn("iCalendar.aspx?catID=14", fetch.calls[0])
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["title"], "Winter Holiday Market")
        self.assertEqual((events[0]["date"], events[0]["time"], events[0]["end_time"]), ("2026-12-12", "10:00 AM", "3:00 PM"))
        self.assertEqual(events[0]["location"], "Town Square")
        self.assertIn("hot cider", events[0]["description"])

    def test_tribe_api_towns_and_states_filter(self):
        payload = {
            "events": [
                {
                    "title": "Evening Jazz Quartet",
                    "start_date": "2026-12-12 19:30:00",
                    "end_date": "2026-12-12 21:30:00",
                    "venue": {"venue": "River Club", "address": "1 Main St", "city": "River-Town", "state": "NY"},
                    "cost": "$20",
                    "categories": [{"name": "Live Music"}, {"name": "Jazz"}],
                    "url": "https://music.example/events/jazz",
                },
                {
                    "title": "Distant City Show",
                    "start_date": "2026-12-12 20:00:00",
                    "venue": {"venue": "Far Hall", "city": "Faraway", "state": "CT"},
                    "url": "https://music.example/events/far",
                },
                {
                    "title": "Wrong State Same Town",
                    "start_date": "2026-12-12 20:00:00",
                    "venue": {"venue": "Midwest Club", "city": "Maple", "state": "MN"},
                    "url": "https://music.example/events/mn",
                },
                {
                    "title": "Nearby Acoustic Night",
                    "start_date": "2026-12-13 18:00:00",
                    "venue": {"venue": "Maple Cafe", "city": "MAPLE", "state": "NY"},
                    "cost": "0",
                    "url": "https://music.example/events/acoustic",
                },
            ],
            "total": 4,
        }

        class PrefixFetch:
            def get(self, url, **kwargs):
                return FakeReply(200, json.dumps(payload))

        src = {
            "name": "Regional Music Guide",
            "type": "tribe_api",
            "url": "https://music.example/events/",
            "pages": 2,
            "states": ["NY"],
            "towns": {"river town": "local", "maple": "nearby"},
            "category": "events",
            "locality": "nearby",
        }
        ctx = registry.Context("music", src, self.tz, "TestAgent", Path("."), fetch=PrefixFetch())
        events = registry.ADAPTERS["tribe_api"](ctx)

        self.assertEqual([e["title"] for e in events], ["Evening Jazz Quartet", "Nearby Acoustic Night"])
        self.assertEqual([e["locality"] for e in events], ["local", "nearby"])
        self.assertEqual(events[0]["cost"], "$20")
        self.assertEqual(events[0]["tags"], ["Live Music", "Jazz"])
        self.assertEqual(events[1]["cost"], "Free")

    def test_json_adapter_handles_squarespace_relative_urls_and_epoch_ms(self):
        payload = {
            "upcoming": [
                {
                    "id": "sq-1",
                    "title": "Friday Jazz Night",
                    "startDate": 1796774400000,  # 2026-12-08 19:00 EST
                    "endDate": 1796781600000,    # 2026-12-08 21:00 EST
                    "fullUrl": "/happening/friday-jazz-night",
                    "body": "<p>Live jazz quartet. Doors at 6:30 PM.</p>",
                }
            ]
        }
        fetch = FakeFetch({"https://venue.example/happening?format=json": (200, json.dumps(payload))})
        src = {
            "name": "River Hall",
            "type": "json",
            "feed": "https://venue.example/happening?format=json",
            "url": "https://venue.example/calendar",
            "events_path": "upcoming",
            "map": {"start": "startDate", "end": "endDate", "url": "fullUrl", "description": "body"},
            "location_default": "River Hall, 10 Main St",
            "category": "events",
            "locality": "local",
        }
        ctx = registry.Context("venue", src, self.tz, "TestAgent", Path("."), fetch=fetch)
        events = registry.ADAPTERS["json"](ctx)

        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["url"], "https://venue.example/happening/friday-jazz-night")
        self.assertEqual((events[0]["date"], events[0]["time"], events[0]["end_time"]), ("2026-12-08", "19:00", "21:00"))
        self.assertIn("Live jazz quartet", events[0]["description"])


if __name__ == "__main__":
    unittest.main()
