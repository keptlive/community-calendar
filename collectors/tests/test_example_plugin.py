"""The example parser from docs/writing-a-parser.md, tested the way the guide
suggests: a saved page stands in for the site."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import collect  # noqa: E402
from registry import load_adapters  # noqa: E402

REPO = Path(__file__).resolve().parents[2]


class WeeklyListingTest(unittest.TestCase):
    def test_reads_the_schedule(self):
        load_adapters([REPO / "examples/plugin"])  # the folder with the parser
        src = {"name": "Community Center", "type": "weekly_listing",
               "url": "https://www.rivertoncc.example/schedule", "weeks": 1,
               "location_default": "3 Park Lane"}
        settings = {"timezone": "America/Chicago", "user_agent": "Test/1.0",
                    "sources_file": None, "data": None}
        page = collect.FixtureFetcher(src, "Test/1.0", REPO / "examples/plugin/sample-page.html")
        result = collect.run_source("community_center", src, settings, fetch=page)

        self.assertEqual(result["status"], "ok")
        titles = sorted(e["title"] for e in result["events"])
        self.assertEqual(titles, ["Board Games", "Open Gym", "Walking Group"])
        gym = next(e for e in result["events"] if e["title"] == "Open Gym")
        self.assertEqual(gym["time"], "6:30 PM")
        self.assertEqual(gym["url"], "https://www.rivertoncc.example/open-gym")
        self.assertEqual(gym["location"], "3 Park Lane")


if __name__ == "__main__":
    unittest.main()
