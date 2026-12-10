"""Browserbase failures, access holds and cleanup, without a cloud account.

The browser/API doubles contain invented pages and keys. No network.
"""
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import requests
from fetchers import BrowserbaseFetcher, FetchProviderError, make_fetcher
from registry import Context, SourceHold

URL = "https://calendar.riverton.example/events"
ENV = {"BROWSERBASE_API_KEY": "test-private-key", "BROWSERBASE_PROJECT_ID": "test-project"}
SESSION = {"id": "session-1", "connectUrl": "wss://connect.browserbase.com?apiKey=test-private-key"}


class Browser:
    def __init__(self, status=200, html="<article>Story Time</article>", headers=None, error=None,
                 script_redirect=False):
        self.status, self.html, self.headers, self.error = status, html, headers or {}, error
        self.script_redirect = script_redirect
        self.closed = False
        self.pages = []
        self.contexts = [self]
        self.cdp = mock.Mock()
        self.cdp.send.return_value = {"frameTree": {"frame": {"id": "main"}}}

    def new_page(self):
        page = mock.Mock()
        page.content.return_value = self.html
        page.goto.side_effect = lambda *a, **kw: self.goto(*a, **kw)
        self.pages.append(page)
        return page

    def new_cdp_session(self, page):
        return self.cdp

    def goto(self, url, **kwargs):
        if self.error:
            raise RuntimeError(self.error)
        listener = self.cdp.on.call_args.args[1]
        listener({"requestId": "request-1", "frameId": "main"})
        listener({"requestId": "request-1", "frameId": "main", "responseStatusCode": self.status,
                  "responseHeaders": [{"name": k, "value": v} for k, v in self.headers.items()]})
        if self.status in (301, 302, 303, 307, 308, 401, 403, 429):
            raise RuntimeError("Navigation aborted")
        if self.script_redirect:
            listener({"requestId": "request-2", "frameId": "main"})
        return SimpleNamespace(status=self.status, headers=self.headers, url=url)

    def close(self):
        self.closed = True


@mock.patch.dict(os.environ, ENV)
class BrowserbaseTests(unittest.TestCase):
    def fetcher(self, browser=None, options=None, api_status=201, payload=None, connect_error=None):
        fetcher = make_fetcher({"fetch": "browserbase", "browserbase": options or {}}, "TestCalendar/1.0")
        browser = browser or Browser()
        driver = mock.MagicMock()
        chromium = driver.__enter__.return_value.chromium
        chromium.connect_over_cdp.return_value = browser
        if connect_error:
            chromium.connect_over_cdp.side_effect = RuntimeError(connect_error)
        fetcher._playwright = mock.Mock(return_value=driver)
        fetcher.http = mock.Mock()
        reply = mock.Mock(status_code=api_status)
        reply.json.return_value = SESSION if payload is None else payload
        fetcher.http.post.return_value = reply
        return fetcher, browser, driver

    def assert_released(self, fetcher):
        release = fetcher.http.post.call_args
        self.assertEqual(release.args[0], BrowserbaseFetcher.API + "/session-1")
        self.assertEqual(release.kwargs["json"], {"status": "REQUEST_RELEASE"})
        self.assertFalse(release.kwargs["allow_redirects"])

    def context(self, fetcher):
        return Context("test", {"name": "Riverton Calendar", "url": URL}, ZoneInfo("America/New_York"),
                       "TestCalendar/1.0", Path("."), fetch=fetcher, lookup=lambda host: ["203.0.113.7"])

    def test_rendered_html_and_settings_and_session_cleanup(self):
        fetcher, browser, driver = self.fetcher(options={"wait_selector": ".events", "wait_ms": 20})
        page = fetcher.get(URL, params={"month": "January"})
        self.assertEqual((page.status_code, page.text), (200, browser.html))
        self.assertEqual(page.url, URL + "?month=January")
        settings = fetcher.http.post.call_args_list[0].kwargs
        self.assertEqual(settings["json"], {"projectId": "test-project", "timeout": 120, "keepAlive": False,
                                           "browserSettings": {"solveCaptchas": False}})
        self.assertFalse(settings["allow_redirects"])
        browser.pages[0].wait_for_selector.assert_called_once_with(".events", state="attached", timeout=20000)
        browser.pages[0].wait_for_timeout.assert_called_once_with(20)
        self.assertTrue(browser.closed)
        browser.pages[0].close.assert_called_once()
        self.assert_released(fetcher)

    def test_refusal_reaches_context_and_stops_further_requests(self):
        for status in (401, 403, 429):
            with self.subTest(status=status):
                fetcher, browser, _ = self.fetcher(Browser(status, headers={"Retry-After": "3600"}))
                ctx = self.context(fetcher)
                with self.assertRaises(SourceHold):
                    ctx.get(URL)
                self.assertEqual(ctx.statuses, [status])
                if status == 429:
                    self.assertEqual(ctx.flag["retry_after"], 3600)
                count = fetcher.http.post.call_count
                with self.assertRaises(SourceHold):
                    ctx.get(URL)
                self.assertEqual(fetcher.http.post.call_count, count)
                self.assert_released(fetcher)

    def test_bot_check_with_http_200_becomes_hold_without_waiting_for_events(self):
        challenge = '<title>Just a moment...</title><script src="/cdn-cgi/challenge-platform/test"></script>'
        fetcher, browser, _ = self.fetcher(Browser(html=challenge), options={"wait_selector": ".events"})
        ctx = self.context(fetcher)
        with self.assertRaises(SourceHold):
            ctx.get(URL)
        self.assertEqual(ctx.flag["http_status"], 403)
        browser.pages[0].wait_for_selector.assert_not_called()
        self.assert_released(fetcher)

    def test_http_redirect_returned_to_context_without_browser_following_it(self):
        fetcher, browser, _ = self.fetcher(Browser(302, headers={"Location": "https://elsewhere.example/"}))
        ctx = self.context(fetcher)
        page = ctx.get(URL)
        self.assertEqual(page.status_code, 302)
        self.assertTrue(ctx.not_followed)
        self.assertEqual(len(browser.pages), 1)
        browser.cdp.send.assert_any_call("Fetch.failRequest", {"requestId": "request-1", "errorReason": "Aborted"})
        self.assertEqual(fetcher.http.post.call_count, 2)  # create and release only

    def test_provider_refusal_is_failure_not_source_hold(self):
        for status in (401, 403, 429, 503):
            with self.subTest(status=status):
                fetcher, _, _ = self.fetcher(api_status=status)
                ctx = self.context(fetcher)
                with self.assertRaisesRegex(FetchProviderError, f"HTTP {status}"):
                    ctx.get(URL)
                self.assertFalse(ctx.refused)
                self.assertEqual(ctx.statuses, [])
                self.assertEqual(fetcher.http.post.call_count, 1)

    def test_script_redirect_is_stopped_before_another_navigation(self):
        fetcher, browser, _ = self.fetcher(Browser(script_redirect=True))
        with self.assertRaisesRegex(FetchProviderError, "navigate again"):
            fetcher.get(URL)
        browser.cdp.send.assert_any_call("Fetch.failRequest", {"requestId": "request-2", "errorReason": "Aborted"})
        self.assert_released(fetcher)

    def test_failed_navigation_releases_session_and_redacts_connection_secret(self):
        fetcher, browser, _ = self.fetcher(Browser(error=SESSION["connectUrl"]))
        with self.assertRaises(FetchProviderError) as error:
            fetcher.get(URL)
        self.assertNotIn("test-private-key", str(error.exception))
        self.assertTrue(browser.closed)
        browser.pages[0].close.assert_called_once()
        self.assert_released(fetcher)

    def test_connection_failure_releases_created_session(self):
        fetcher, _, _ = self.fetcher(connect_error=SESSION["connectUrl"])
        with self.assertRaises(FetchProviderError) as error:
            fetcher.get(URL)
        self.assertNotIn("test-private-key", str(error.exception))
        self.assert_released(fetcher)

    def test_invalid_connection_reply_releases_created_session(self):
        fetcher, _, _ = self.fetcher(payload={"id": "session-1"})
        with self.assertRaisesRegex(FetchProviderError, "secure browser connection"):
            fetcher.get(URL)
        self.assert_released(fetcher)

    def test_network_failure_redacts_provider_details(self):
        fetcher, _, _ = self.fetcher()
        fetcher.http.post.side_effect = requests.ConnectionError(SESSION["connectUrl"])
        with self.assertRaisesRegex(FetchProviderError, "could not be reached") as error:
            fetcher.get(URL)
        self.assertNotIn("test-private-key", str(error.exception))

    def test_missing_credentials_and_custom_headers_never_create_session(self):
        fetcher, _, _ = self.fetcher()
        with mock.patch.dict(os.environ, {"BROWSERBASE_API_KEY": ""}):
            with self.assertRaisesRegex(FetchProviderError, "BROWSERBASE_API_KEY"):
                fetcher.get(URL)
        with self.assertRaisesRegex(FetchProviderError, "custom request headers"):
            fetcher.get(URL, headers={"Authorization": "Bearer secret"})
        fetcher.http.post.assert_not_called()

    def test_timeout_is_bounded_and_invalid_options_fail(self):
        fetcher, browser, _ = self.fetcher(options={"timeout_ms": 10000})
        fetcher.get(URL, timeout=3)
        browser.pages[0].set_default_timeout.assert_called_once_with(3000)
        for options in ({"timeout_ms": 0}, {"wait_ms": 6000}, {"wait_ms": True}, {"wait_selector": 123}):
            with self.subTest(options=options), self.assertRaises(ValueError):
                BrowserbaseFetcher({"browserbase": options}, "TestCalendar/1.0")


if __name__ == "__main__":
    unittest.main()
