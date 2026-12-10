"""Chabad markup, written by hand with fictional Riverton events."""
import copy
import sys
import unittest
from datetime import date
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import collect
from eventmodel import FINAL_ID_MARK, SERIES_MARK
from fetchers import Page
from registry import ADAPTERS, Context, Unexpected, load_adapters


ARTICLE = "https://riverton-chabad.example/upcoming"
CALENDAR = "https://riverton-chabad.example/templates/events.htm"
SOURCE = {"name": "Riverton Chabad", "type": "chabad", "url": ARTICLE}
TZ = ZoneInfo("America/New_York")


def article(*sections):
    return '<html><body><div class="co_body article-body cf">' + "".join(sections) + '</div></body></html>'


def section(title="Community Dinner", when="Friday, December 4 · 6:00 PM", link="/details"):
    return (f'<section><h2>{title}</h2><p><strong>{when}</strong></p>'
            f'<p>A gathering for the community.</p><p><a href="{link}">Details &amp; Registration</a></p>'
            '<hr></section>')


def item(title="Study Class", clock="9:15am", eid="1001", series="50", place="Riverton Center"):
    return f'''<div class="category_item label_green float_right">
      <div class="event_options list_info float_right right">
        <a href="/calendar/view/newevent.asp?EID={series}&amp;act=reminder">Off</a>
        <a name="export" href="/calendar/view/eventexport.asp?eid={eid}&amp;mid=12">Download</a>
        <div>{clock}</div>
      </div><div class="event_wrapper float_left">
        <div class="event_name">{title}</div>
        <div class="event_info">Bring a notebook.</div>
        <div><div class="event_name float_left">Where:</div>
          <div class="event_info">{place}<br>10 River Road, Riverton</div></div>
      </div></div>'''


def group(day, *items):
    return ('<div class="category_collection list_item clearfix"><div class="date_stamp">'
            f'<div class="date">{day}</div><div>17 Tevet, 5787</div>'
            '<div class="zmanim_template">Shabbat Ends 5:19 PM</div></div>'
            + "".join(items) + '</div>')


def calendar(*groups):
    return '<html><body><div id="calendar" class="list">' + "".join(groups) + '</div></body></html>'


class Pages:
    def __init__(self, values):
        self.values = values
        self.asked = []

    def get(self, url, **kwargs):
        self.asked.append(url)
        reply = self.values[url]
        return reply if isinstance(reply, Page) else Page(200, reply, url)


def context(html, *, at=date(2026, 12, 9), src=None):
    src = {**SOURCE, **(src or {})}
    fetch = Pages(html if isinstance(html, dict) else {src["url"]: html})
    ctx = Context("chabad", src, TZ, "Test/1.0", ".", fetch=fetch)
    ctx.today = lambda: at
    return ctx


class ChabadTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        load_adapters()

    def test_article_keeps_past_year_and_two_sessions_distinct(self):
        ctx = context(article(section(), section("Community Study", "Tuesday, December 8 · 10:30 AM &amp; 7:00 PM")))
        events = ADAPTERS["chabad"](ctx)
        self.assertEqual([e["date"] for e in events], ["2026-12-04", "2026-12-08", "2026-12-08"])
        self.assertEqual([e["time"] for e in events], ["6:00 PM", "10:30 AM", "7:00 PM"])
        self.assertEqual(len({e["id"] for e in events}), 3)
        self.assertTrue(all(e[SERIES_MARK] for e in events))
        self.assertEqual(events[0]["registration_url"], "https://riverton-chabad.example/details")
        self.assertNotIn("registration", events[0])  # a link does not establish that registration is required
        self.assertEqual(ctx.fetch.asked, [ARTICLE])

    def test_range_is_one_event_and_unknown_clock_is_blank(self):
        events = ADAPTERS["chabad"](context(article(
            section("Evening Social", "Saturday, December 5 · 8:30–10:30 PM"),
            section("Time To Follow", "Sunday, December 6 · TBD"),
            section("Ambiguous Range", "Sunday, December 6 · 11–1 PM"))))
        self.assertEqual((events[0]["time"], events[0]["end_time"]), ("8:30 PM", "10:30 PM"))
        self.assertEqual(events[1]["time"], "")
        self.assertEqual(events[2]["time"], "")

    def test_yearless_december_remains_previous_year_in_january(self):
        event = ADAPTERS["chabad"](context(article(section()), at=date(2027, 1, 3)))[0]
        self.assertEqual(event["date"], "2026-12-04")

    def test_unidentified_or_invalid_dates_fail_whole_page(self):
        for when in ("December 8 · 7 PM", "Tuesday, December 45 · 7 PM", "Monday, December 8, 2026 · 7 PM"):
            with self.subTest(when=when), self.assertRaises(Unexpected):
                ADAPTERS["chabad"](context(article(section(), section("Bad Date", when))))

    def test_explicit_year_and_missing_time_are_kept(self):
        event = ADAPTERS["chabad"](context(article(section(when="December 20, 2026"))))[0]
        self.assertEqual((event["date"], event["time"], event["all_day"] if "all_day" in event else False),
                         ("2026-12-20", "", False))

    def test_calendar_dates_locations_and_native_occurrences(self):
        html = calendar(
            group("Wednesday, December 30, 2026", item(place="Online via Zoom", eid="1001")),
            group("Shabbat, January 2, 2027", item(eid="1002")),
            group("Shabbat, January 9, 2027"))
        ctx = context(html, src={"url": CALENDAR})
        events = ADAPTERS["chabad"](ctx)
        self.assertEqual([e["date"] for e in events], ["2026-12-30", "2027-01-02"])
        self.assertEqual([e["title"] for e in events], ["Study Class", "Study Class"])
        self.assertEqual(events[0]["time"], "9:15 AM")
        self.assertEqual(events[0]["setting"], "online")
        self.assertEqual(events[1]["location"], "Riverton Center 10 River Road, Riverton")
        self.assertEqual(events[1]["description"], "Bring a notebook.")
        self.assertTrue(all(e[FINAL_ID_MARK] for e in events))
        self.assertNotEqual(events[0]["id"], events[1]["id"])
        self.assertEqual(events[0]["url"], CALENDAR)

    def test_native_id_survives_title_date_correction(self):
        before = ADAPTERS["chabad"](context(calendar(group("December 20, 2026", item())), src={"url": CALENDAR}))[0]
        after = ADAPTERS["chabad"](context(calendar(group("December 21, 2026", item(title="Renamed Study"))), src={"url": CALENDAR}))[0]
        self.assertEqual(before["id"], after["id"])

    def test_shared_registration_url_cannot_transfer_identity(self):
        first = ADAPTERS["chabad"](context(article(section("River Park Lighting", "Sunday, December 6 · 5:30 PM", "/lightings"))))
        saved = collect.merge_source([], "chabad", copy.deepcopy(first), date(2026, 12, 5))
        second = ADAPTERS["chabad"](context(article(section("Town Square Lighting", "Monday, December 7 · 6 PM", "/lightings"))))
        merged = collect.merge_source(saved, "chabad", copy.deepcopy(second), date(2026, 12, 7))
        self.assertEqual(len(merged), 2)
        self.assertEqual({e["id"] for e in merged}, {first[0]["id"], second[0]["id"]})

    def test_remaining_evening_session_keeps_id(self):
        full = ADAPTERS["chabad"](context(article(section("Community Study", "Tuesday, December 8 · 10:30 AM &amp; 7:00 PM"))))
        last = ADAPTERS["chabad"](context(article(section("Community Study", "Tuesday, December 8 · 7:00 PM"))))
        self.assertEqual(last[0]["id"], full[1]["id"])

    def test_changed_markup_fails_and_explicit_empty_succeeds(self):
        for html in ("<html><body>Server maintenance</body></html>", article("<h2>Redesigned events</h2>"),
                     calendar(group("December 20, 2026", item().replace('class="event_name">Study Class', 'class="changed">Study Class')))):
            with self.subTest(html=html), self.assertRaises(Unexpected):
                ADAPTERS["chabad"](context(html))
        ctx = context(article("<p>No upcoming events</p>"))
        self.assertEqual(ADAPTERS["chabad"](ctx), [])
        self.assertTrue(ctx.empty_ok)

    def test_failed_second_page_returns_no_partial_refresh(self):
        src = {**SOURCE, "urls": [ARTICLE, CALENDAR]}
        for status, expected in ((503, "failed"), (403, "held")):
            pages = Pages({ARTICLE: article(section()), CALENDAR: Page(status, "unavailable", CALENDAR)})
            result = collect.run_source("chabad", src, {"timezone": str(TZ), "user_agent": "Test/1.0", "sources_file": None}, fetch=pages)
            self.assertEqual(result["status"], expected)
            self.assertIsNone(result["events"])
            self.assertEqual(pages.asked, [ARTICLE, CALENDAR])

    def test_two_page_source_and_repeated_urls(self):
        ctx = context({ARTICLE: article(section()), CALENDAR: calendar(group("December 20, 2026", item()))},
                      src={"urls": [ARTICLE, CALENDAR, ARTICLE]})
        self.assertEqual(len(ADAPTERS["chabad"](ctx)), 2)
        self.assertEqual(ctx.fetch.asked, [ARTICLE, CALENDAR])

    def test_bad_detail_link_is_not_published(self):
        event = ADAPTERS["chabad"](context(article(section(link="javascript:alert(1)"))))[0]
        self.assertEqual(event["url"], ARTICLE)
        self.assertNotIn("registration_url", event)

    def test_ungrouped_item_cannot_hide_behind_a_valid_event(self):
        ctx = context(calendar(group("December 20, 2026", item()), item(eid="1002")), src={"url": CALENDAR})
        with self.assertRaises(Unexpected):
            ADAPTERS["chabad"](ctx)

    def test_exact_article_calendar_pair_uses_native_id_and_registration(self):
        full = calendar(group("December 20, 2026", item(title="Community Dinner", clock="6pm")))
        native = ADAPTERS["chabad"](context(full, src={"url": CALENDAR}))[0]
        ctx = context({ARTICLE: article(section(when="Sunday, December 20 · 6:00 PM")), CALENDAR: full},
                      src={"urls": [ARTICLE, CALENDAR]})
        events = ADAPTERS["chabad"](ctx)
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["id"], native["id"])
        self.assertEqual(events[0]["location"], "Riverton Center 10 River Road, Riverton")
        self.assertEqual(events[0]["registration_url"], "https://riverton-chabad.example/details")

    def test_two_native_venues_are_not_fused_with_one_unknown_article_venue(self):
        full = calendar(group("December 20, 2026", item(title="Community Dinner", clock="6pm", eid="1001"),
                              item(title="Community Dinner", clock="6pm", eid="1002", place="River Hall")))
        ctx = context({ARTICLE: article(section(when="Sunday, December 20 · 6:00 PM")), CALENDAR: full},
                      src={"urls": [ARTICLE, CALENDAR]})
        self.assertEqual(len(ADAPTERS["chabad"](ctx)), 3)

    def test_native_row_cannot_reuse_one_id_for_separate_sessions(self):
        ctx = context(calendar(group("December 20, 2026", item(clock="10:30am &amp; 7pm"))), src={"url": CALENDAR})
        with self.assertRaises(Unexpected):
            ADAPTERS["chabad"](ctx)


if __name__ == "__main__":
    unittest.main()
