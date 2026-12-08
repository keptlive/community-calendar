"""Descriptions and costs the listing itself carries: each adapter keeps what
its feed or page states. Hand-written replies stand in for the organizers'
sites; nothing is fetched.

    python3 -m unittest discover -s collectors/tests
"""
import argparse
import json
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import collect  # noqa: E402
import eventmodel  # noqa: E402
from registry import ADAPTERS, Context, load_adapters  # noqa: E402

TZ = ZoneInfo("America/Chicago")
SOON = datetime.now(TZ) + timedelta(days=10)
DAY = SOON.strftime("%Y-%m-%d")
STAMP = SOON.strftime("%Y%m%d")
PRETTY = SOON.strftime("%B %-d, %Y")


class Reply:
    def __init__(self, body, status=200):
        self.text = body if isinstance(body, str) else json.dumps(body)
        self.status_code = status
        self.ok = status == 200

    def json(self):
        return json.loads(self.text)

    def raise_for_status(self):
        if not self.ok:
            raise RuntimeError(f"HTTP {self.status_code}")


class Pages:
    """A fetcher that answers from a dict of address part -> reply body."""

    def __init__(self, pages):
        self.pages = pages
        self.asked = []

    def get(self, url, **kwargs):
        self.asked.append(url)
        for part, body in self.pages.items():
            if part in url:
                return Reply(body)
        return Reply("missing", 404)

    post = get


def run(kind, src, pages):
    load_adapters()
    ctx = Context("test", {"name": "Riverton Test Source", "type": kind, **src}, TZ, "Test/1.0", ".",
                  fetch=Pages(pages))
    return {e["title"]: e for e in ADAPTERS[kind](ctx)}


ROOT = Path(__file__).resolve().parents[2]
NODE = shutil.which("node")


def node_json(script, payload=None):
    """What the server's own code says (no network; skipped without Node)."""
    done = subprocess.run([NODE, "-e", script], input=json.dumps(payload), capture_output=True, text=True,
                          cwd=ROOT, timeout=60,
                          env={"PATH": "/usr/bin:/bin", "NODE_OPTIONS": "--max-old-space-size=384"})
    if done.returncode:
        raise AssertionError(done.stderr)
    return json.loads(done.stdout)


class ShortcodeTest(unittest.TestCase):
    def test_wordpress_shortcodes_are_dropped(self):
        text = eventmodel.description_text
        self.assertEqual(text('[caption id="attachment_5" width="300"]<img src="a.jpg"> Photo by the staff'
                              '[/caption]Jazz on the lawn.'), "Jazz on the lawn.")
        self.assertEqual(text("[vc_row][vc_column]Bring a chair.[/vc_column][/vc_row]"), "Bring a chair.")
        self.assertEqual(text('[button url="https://x.example"]Sign up[/button] today'), "Sign up today")
        self.assertEqual(text("Read more [&hellip;]"), "Read more …")
        # Bracketed words that are not shortcodes stay.
        self.assertEqual(text("[Virtual] Book Chat [Canceled]"), "[Virtual] Book Chat [Canceled]")
        self.assertEqual(text("&lt;img src=&quot;x.jpg&quot;&gt;Caf&eacute; gratis"), "Café gratis")

    TRICKY = ["[café]Hi[/café]", "[caf\u00e9 x=1]Hi", "[button\u00a0url=x]Sign up[/button]", "[\u212a]a[/\u212a]",
              "[playli\u017ft]x[/playli\u017ft]", "[Ünï]x[/Ünï]", "[x-y]a[/x-y] [ab_c]b[/AB_C]", "[b\u2003x=1]y",
              "Join<https://meet.riverton.example/j/42>", "Write to   <first.last@riverton.example>.", "<a@b.c.>",
              "[gallery ids=\"1\"]x[/gallery]after", "&#91;vc_row&#93;x",
              "[caption]a [caption]b[/caption] c", "[caption]no closing one", "[gallery x[gallery x]y",
              "[a   =b]c", "[vc_aaa", "[x\u00a0y=z]w", "[CAPTION id=1]p[/Caption]q[/caption]r",
              "[embed]u[/embed][video]v[/VIDEO][audio x]w"]

    def test_non_ascii_shortcode_names_as_in_the_server(self):
        text = eventmodel.description_text
        self.assertEqual(text("[café]Hi[/café]"), "[café]Hi[/café]")  # not a shortcode name (ASCII only)
        self.assertEqual(text("[button\u00a0url=x]Sign up[/button]"), "Sign up")
        self.assertEqual(text("[\u212a]a[/\u212a]"), "[\u212a]a[/\u212a]")  # the Kelvin sign is not a "k"

    @unittest.skipUnless(NODE, "needs node")
    def test_same_text_as_the_server(self):
        script = ("const {descriptionText} = require('./server/calendar/sources');"
                  "let s = ''; process.stdin.on('data', (c) => (s += c));"
                  "process.stdin.on('end', () => console.log(JSON.stringify(JSON.parse(s).map((x) => descriptionText(x)))));")
        server = node_json(script, self.TRICKY)
        for case, theirs in zip(self.TRICKY, server):
            self.assertEqual(eventmodel.description_text(case), theirs, case)

    def test_shortcode_like_text_costs_little(self):
        # The reviewer's inputs: each took between 0.1 and 6.6 seconds before.
        cases = {"galleryOpen": "[gallery x" * 5000, "captionOpen": "[caption]" * 4444,
                 "attrSpaces": "[a" + " " * 40000, "attrSpacesEq": "[a" + " " * 20000 + "=" + " " * 20000,
                 "builderWord": "[vc_" + "a" * 40000, "builderOpen": "[vc_row " * 5000,
                 "plainOpen": "[b]" * 13000 + "[/b]"}
        for name, case in cases.items():
            started = time.monotonic()
            eventmodel.description_text(case)
            self.assertLess(time.monotonic() - started, 0.25, name)

    def test_long_runs_of_spaces_cost_little(self):
        # A pattern that could match the same spaces many ways took 14 s here.
        for case in (" " * 200000 + "x", " " * 200000 + "<", "\t\n " * 70000, "<a@" + "b." * 20000 + "x"):
            started = time.monotonic()
            eventmodel.description_text(case)
            self.assertLess(time.monotonic() - started, 1.0, repr(case[:10]))


class ListingDescriptionTest(unittest.TestCase):
    def test_events_calendar_api_keeps_cost_and_falls_back_to_the_excerpt(self):
        events = run("tribe_api", {"url": "https://parks.example/events"}, {"/wp-json/tribe/events/v1/events": {
            "events": [
                {"title": "Riverton Concert", "start_date": f"{DAY} 19:00:00", "end_date": f"{DAY} 21:00:00",
                 "description": "<p>An evening of <strong>jazz</strong>.</p>[caption id=\"a\"]x[/caption]",
                 "excerpt": "<p>Jazz.</p>", "cost": "$10 – $15", "url": "https://parks.example/concert"},
                {"title": "Riverton Pond Walk", "start_date": f"{DAY} 09:00:00", "end_date": f"{DAY} 10:00:00",
                 "description": "", "excerpt": "<p>A slow walk around the pond.</p>", "cost": "0",
                 "url": "https://parks.example/walk"},
                {"title": "Riverton Pottery", "start_date": f"{DAY} 13:00:00", "end_date": f"{DAY} 15:00:00",
                 "cost": "25", "cost_details": {"currency_symbol": "$", "currency_position": "prefix"},
                 "url": "https://parks.example/pottery"},
                {"title": "Riverton Mystery Cost", "start_date": f"{DAY} 13:00:00", "end_date": f"{DAY} 15:00:00",
                 "cost": "25", "url": "https://parks.example/mystery"},
            ]}})
        concert = events["Riverton Concert"]
        self.assertEqual(concert["description"], "An evening of jazz.")
        self.assertEqual(concert["cost"], "$10 – $15")
        walk = events["Riverton Pond Walk"]
        self.assertEqual((walk["description"], walk["cost"]), ("A slow walk around the pond.", "Free"))
        self.assertEqual(events["Riverton Pottery"]["cost"], "$25")
        self.assertNotIn("cost", events["Riverton Mystery Cost"])  # a number without a currency

    def test_events_manager_list_keeps_the_excerpt_and_price(self):
        def block(title, extra):
            return f"""<div class="em-event em-item em-item-1" data-id="1">
  <h3 class="em-item-title"><a href="https://theater.example/events/{title.lower().replace(' ', '-')}/">{title}</a></h3>
  <div class="em-item-meta-line em-event-date em-event-meta-datetime"><span class="em-icon"></span> {PRETTY}</div>
  <div class="em-item-meta-line em-event-time em-event-meta-datetime"><span class="em-icon"></span> 7:30 pm</div>
  {extra}
  <div class="em-item-actions input"></div>
</div>"""
        page = "<html><body>" + block("Spring Play", """
  <div class="em-item-meta-line em-event-prices">
    <span class="em-icon-ticket em-icon"></span>
    $10.00 - $20.00
  </div>
  <div class="em-item-desc">
    A comedy in two acts by the Riverton Players &amp; friends...
  </div>""") + block("Open Rehearsal", """
  <div class="em-item-meta-line em-event-prices"><span class="em-icon"></span> Free </div>""") + \
            block("Set Building", "") + "</body></html>"
        events = run("events_manager", {"url": "https://theater.example/events/"}, {"pno=": "<html></html>",
                                                                                     "theater.example": page})
        play = events["Spring Play"]
        self.assertEqual(play["description"], "A comedy in two acts by the Riverton Players & friends...")
        self.assertEqual(play["cost"], "$10.00 - $20.00")
        self.assertEqual(events["Open Rehearsal"]["cost"], "Free")
        self.assertNotIn("cost", events["Set Building"])
        self.assertEqual(events["Set Building"]["description"], "")

    def test_modern_events_calendar_keeps_the_page_description_not_a_shared_one(self):
        month = f"""<div data-mec-cell="{STAMP}">
          <a href="https://club.example/events/quiz/"><h4 class="mec-event-title">Quiz Night</h4></a>
          <a href="https://club.example/events/swap/"><h4 class="mec-event-title">Seed Swap</h4></a>
          <a href="https://club.example/events/talk/"><h4 class="mec-event-title">Garden Talk</h4></a>
          <a href="https://club.example/events/tour/"><h4 class="mec-event-title">Garden Tour</h4></a></div>"""
        shared = '<meta property="og:description" content="The Riverton Garden Club: growing together since long ago.">'
        pages = {
            "/events/quiz/": '<span class="mec-events-abbr">7:00 pm - 9:00 pm</span><script type="application/ld+json">'
                             + json.dumps({"@type": "Event", "name": "Quiz Night",
                                           "description": "<p>Teams of up to six. Prizes!</p>"}) + "</script>",
            "/events/swap/": '<meta property="og:description" content="Bring seeds, take seeds: an afternoon swap.">',
            "/events/talk/": shared,
            "/events/tour/": shared,
            "club.example/calendar": month,
        }
        events = run("mec", {"url": "https://club.example/calendar"}, pages)
        self.assertEqual(events["Quiz Night"]["description"], "Teams of up to six. Prizes!")
        self.assertEqual(events["Quiz Night"]["time"], "7:00 PM")
        self.assertEqual(events["Seed Swap"]["description"], "Bring seeds, take seeds: an afternoon swap.")
        self.assertEqual(events["Garden Talk"]["description"], "")  # the site's own text
        self.assertEqual(events["Garden Tour"]["description"], "")

    def test_rss_prefers_the_full_text(self):
        feed = f"""<?xml version="1.0"?><rss><channel>
<item><title>Poetry Night</title><link>https://cafe.example/poetry</link><pubDate>{SOON.strftime('%a, %d %b %Y')} 19:00:00 -0600</pubDate>
<description><![CDATA[Open mic [&#8230;]]]></description>
<content:encoded><![CDATA[<p>Open mic for poets of all ages. Sign up at the door.</p>]]></content:encoded></item>
<item><title>Chess</title><link>https://cafe.example/chess</link><pubDate>{SOON.strftime('%a, %d %b %Y')} 18:00:00 -0600</pubDate>
<description>Bring a board and a friend for an evening of chess.</description>
<content:encoded><![CDATA[<p>Chess.</p>]]></content:encoded></item>
</channel></rss>"""
        events = run("rss", {"feed": "https://cafe.example/feed"}, {"feed": feed})
        self.assertEqual(events["Poetry Night"]["description"], "Open mic for poets of all ages. Sign up at the door.")
        self.assertEqual(events["Chess"]["description"], "Bring a board and a friend for an evening of chess.")
        atom = f"""<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
<entry><title>Poetry &amp; Pie</title><link rel="alternate" href="https://cafe.example/pie"/>
<published>{DAY}T19:00:00-06:00</published><summary>Open mic.</summary>
<content type="html">&lt;p&gt;Open mic with pie for everyone who reads.&lt;/p&gt;</content></entry></feed>"""
        events = run("rss", {"feed": "https://cafe.example/atom"}, {"atom": atom})
        self.assertEqual(events["Poetry & Pie"]["description"], "Open mic with pie for everyone who reads.")

    def test_ics_uses_the_html_description_when_the_plain_one_is_empty(self):
        feed = f"""BEGIN:VCALENDAR
BEGIN:VEVENT
UID:a
SUMMARY:Riverton Book Club
DTSTART;TZID=America/Chicago:{STAMP}T190000
X-ALT-DESC;FMTTYPE=text/html:<html><body><p>We read <b>short stories</b>\\, then talk.</p></body></html>
END:VEVENT
BEGIN:VEVENT
UID:b
SUMMARY:Riverton Chess
DTSTART;TZID=America/Chicago:{STAMP}T180000
DESCRIPTION:Bring a board.
X-ALT-DESC;FMTTYPE=text/html:<p>Other text</p>
END:VEVENT
END:VCALENDAR
"""
        for kind in ("ics", "ics_recurring"):
            events = run(kind, {"feed": "https://club.example/feed.ics"}, {"feed.ics": feed})
            self.assertEqual(events["Riverton Book Club"]["description"], "We read short stories, then talk.", kind)
            self.assertEqual(events["Riverton Chess"]["description"], "Bring a board.", kind)


class PageReadingSettingTest(unittest.TestCase):
    def test_enrich_true_or_a_pace(self):
        self.assertIs(collect.enrich_setting({"enrich": True}), True)
        self.assertIs(collect.enrich_setting({}), False)
        self.assertIs(collect.enrich_setting({"enrich": "yes"}), False)
        self.assertEqual(collect.enrich_setting({"enrich": {"pages": 3, "pause": 20, "per_day": 50, "_note": "x"}}),
                         {"pages": 3, "pause": 20, "per_day": 50})
        self.assertEqual(collect.enrich_problems({"enrich": {"pages": 3, "pause": 20, "per_day": 50,
                                                             "reread_days": 14}}), [])
        self.assertEqual(collect.enrich_problems({"enrich": True}), [])
        found = collect.enrich_problems({"enrich": {"pages": 0, "pause": 1, "reread_days": 2.5, "speed": 1,
                                                    "per_day": 1000}})
        self.assertEqual(len(found), 5, found)
        self.assertTrue(collect.enrich_problems({"enrich": "yes"}))
        # What got a site to refuse us (about 160 pages two seconds apart) cannot be set.
        found = collect.enrich_problems({"enrich": {"pages": 50, "pause": 2}})
        self.assertEqual(len(found), 2, found)

    def test_problems_lists_a_bad_pace(self):
        found = collect.problems({"library": {"name": "Riverton Library", "type": "ics",
                                              "feed": "https://library.example/feed.ics",
                                              "enrich": {"pages": 100}}})
        self.assertEqual(len(found), 1, found)
        self.assertIn('"pages"', found[0])

    @unittest.skipUnless(NODE, "needs node")
    def test_the_same_limits_and_defaults_as_the_server(self):
        server = node_json("const p = require('./server/calendar/pages');"
                           "console.log(JSON.stringify({limits: p.LIMITS, defaults: p.DEFAULTS}))")
        self.assertEqual({k: list(v) for k, v in collect.ENRICH_LIMITS.items()}, server["limits"])
        self.assertEqual(set(server["defaults"]), set(collect.ENRICH_LIMITS))
        for name, value in server["defaults"].items():
            low, high = collect.ENRICH_LIMITS[name]
            self.assertTrue(low <= value <= high, name)
        # A value --check reports is one the server moves, and the reverse.
        script = ("const p = require('./server/calendar/pages'); let s = '';"
                  "process.stdin.on('data', (c) => (s += c)); process.stdin.on('end', () => "
                  "console.log(JSON.stringify(JSON.parse(s).map((v) => p.readingSettings(v)))));")
        cases = [{"pause": 9.5}, {"pause": 10}, {"pages": 11}, {"pages": 10}, {"per_day": 301}, {"per_day": 10},
                 {"reread_days": 0}, {"reread_days": 90}]
        for case, settings in zip(cases, node_json(script, cases)):
            name, value = next(iter(case.items()))
            self.assertEqual(bool(collect.enrich_problems({"enrich": case})), settings[name] != value, case)


class RemovedSourceTest(unittest.TestCase):
    def test_a_source_no_longer_in_the_file_stops_page_reading(self):
        data = Path(tempfile.mkdtemp())
        (data / "pipeline-events.json").write_text("[]")
        (data / "pipeline-sources.json").write_text(json.dumps({
            "_forgotten": [],
            "old-library": {"name": "Riverton Old Library", "status": "ok", "enrich": True},
            "parks": {"name": "Riverton Parks", "status": "ok", "enrich": False},
        }))
        args = argparse.Namespace(forget=None, source="nothing-to-run", retry_held=False, keep_past_days=0,
                                  verbose=False, sources=None, site=None, data=str(data))
        settings = {"data": data, "timezone": "America/Chicago", "sources_file": None, "user_agent": "Test/1.0"}
        collect.collect(args, settings, {"parks": {"name": "Riverton Parks", "type": "ics",
                                                   "feed": "https://parks.example/feed.ics"}})
        statuses = json.loads((data / "pipeline-sources.json").read_text())
        self.assertIs(statuses["old-library"]["enrich"], False)
        self.assertIs(statuses["old-library"]["in_sources"], False)
        self.assertEqual(statuses["old-library"]["status"], "ok")  # its listing status stays as it was
        self.assertNotIn("in_sources", statuses["parks"])
        shutil.rmtree(data)


if __name__ == "__main__":
    unittest.main()
