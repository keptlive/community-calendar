"""How a source's pages are fetched.

A fetcher has ``get(url, **kwargs)`` and ``post(url, **kwargs)`` and returns
a response with ``status_code``, ``ok``, ``text``, ``json()`` and
``raise_for_status()`` (the parts of ``requests.Response`` adapters use).

``direct``     plain HTTP from this machine (the default)
``firecrawl``  the page is fetched and rendered by Firecrawl, for sites that
               need JavaScript or turn away simple clients
``browserbase`` a fresh Browserbase browser renders the page (optional)

Pick one per source with ``"fetch": "firecrawl"``. To add another service,
subclass ``Fetcher``, implement ``get``, and add it to ``FETCHERS``.
"""
import json
import os
from urllib.parse import quote, urlsplit

import requests


class FetchProviderError(RuntimeError):
    """The fetching service itself failed (bad key, no credits, outage).

    This says nothing about the organizer's site, so the source is reported
    as failed, not as held.
    """


class Page:
    """Minimal stand-in for ``requests.Response``."""

    def __init__(self, status_code, text, url="", headers=None):
        self.status_code = status_code
        self.text = text or ""
        self.url = url
        self.headers = dict(headers or {})
        self.ok = 200 <= status_code < 400

    @property
    def content(self):
        return self.text.encode("utf-8")

    def json(self):
        return json.loads(self.text)

    def raise_for_status(self):
        if not self.ok:
            raise requests.HTTPError(f"HTTP {self.status_code} for {self.url}")


class Fetcher:
    name = "base"

    def __init__(self, src, user_agent):
        self.src = src
        self.user_agent = user_agent

    def get(self, url, **kwargs):
        raise NotImplementedError

    def post(self, url, **kwargs):
        raise FetchProviderError(f"The {self.name} fetcher cannot send POST requests.")


class DirectFetcher(Fetcher):
    """Plain requests session that identifies the calendar."""
    name = "direct"

    def __init__(self, src, user_agent):
        super().__init__(src, user_agent)
        self.session = requests.Session()
        self.session.headers.update({"User-Agent": user_agent})

    @staticmethod
    def _decoded(reply):
        # Without a charset in the header, requests assumes Latin-1 and turns
        # every dash and accent into noise. Most pages are UTF-8: use it when
        # the bytes are valid UTF-8.
        if "charset" not in reply.headers.get("Content-Type", "").lower():
            try:
                reply.content.decode("utf-8")
                reply.encoding = "utf-8"
            except UnicodeDecodeError:
                pass
        return reply

    def get(self, url, **kwargs):
        return self._decoded(self.session.get(url, **kwargs))

    def post(self, url, **kwargs):
        return self._decoded(self.session.post(url, **kwargs))


class FirecrawlFetcher(Fetcher):
    """Fetch through Firecrawl's scrape endpoint (v2) and return the page HTML.

    Environment:
      FIRECRAWL_API_KEY   API key. Optional for light keyless use.
      FIRECRAWL_API_URL   Base URL, for a self-hosted Firecrawl
                          (default https://api.firecrawl.dev).

    Per-source options (all optional), under ``"firecrawl": {...}``:
      wait_ms       wait this long for scripts before reading the page
      max_age_ms    accept a cached copy this fresh (default 0: always live)
      timeout_ms    Firecrawl's own time limit for the page
      main_content  true to drop navigation, headers and footers
    """
    name = "firecrawl"

    def __init__(self, src, user_agent):
        super().__init__(src, user_agent)
        self.api = os.environ.get("FIRECRAWL_API_URL", "https://api.firecrawl.dev").rstrip("/")
        self.key = os.environ.get("FIRECRAWL_API_KEY", "").strip()
        self.options = src.get("firecrawl") if isinstance(src.get("firecrawl"), dict) else {}
        self.http = requests.Session()

    def scrape(self, url, formats, timeout=120):
        """One call to /v2/scrape. Returns the ``data`` object of the reply."""
        body = {"url": url, "formats": formats,
                "maxAge": int(self.options.get("max_age_ms", 0)),
                "onlyMainContent": bool(self.options.get("main_content", False))}
        if self.options.get("wait_ms"):
            body["waitFor"] = int(self.options["wait_ms"])
        if self.options.get("timeout_ms"):
            body["timeout"] = int(self.options["timeout_ms"])
        headers = {"Content-Type": "application/json"}
        if self.key:  # an empty Authorization header is rejected; omit it
            headers["Authorization"] = "Bearer " + self.key
        try:
            reply = self.http.post(self.api + "/v2/scrape", json=body, headers=headers, timeout=timeout)
        except requests.RequestException as error:
            raise FetchProviderError("Firecrawl could not be reached.") from error
        if reply.status_code != 200:
            raise FetchProviderError(f"Firecrawl request failed (HTTP {reply.status_code}).")
        try:
            payload = reply.json()
        except ValueError as error:
            raise FetchProviderError("Firecrawl sent an unreadable reply.") from error
        if not payload.get("success") or not isinstance(payload.get("data"), dict):
            raise FetchProviderError("Firecrawl reported a failed scrape.")
        return payload["data"]

    def get(self, url, **kwargs):
        if kwargs.get("params"):  # keep ctx.get(url, params={...}) working
            url = requests.Request("GET", url, params=kwargs["params"]).prepare().url
        data = self.scrape(url, ["rawHtml"])
        # metadata.statusCode is what the organizer's site answered.
        status = int((data.get("metadata") or {}).get("statusCode") or 200)
        return Page(status, data.get("rawHtml") or data.get("html") or "", url)


class BrowserbaseFetcher(Fetcher):
    """Render public HTML in Browserbase, without bypassing source holds.

    Needs BROWSERBASE_API_KEY, BROWSERBASE_PROJECT_ID and the optional
    collectors/requirements-browserbase.txt dependencies. No local browser
    download is needed. Each GET creates and releases its own session.

    ``browserbase`` options: ``wait_selector`` (an element to wait for),
    ``wait_ms`` (0..5000, default 0), ``timeout_ms`` (1000..20000, default
    20000). Redirects belong to Context, not to the remote browser.
    """
    name = "browserbase"
    API = "https://api.browserbase.com/v1/sessions"

    def __init__(self, src, user_agent):
        super().__init__(src, user_agent)
        self.options = src.get("browserbase") or {}
        if not isinstance(self.options, dict):
            raise ValueError("browserbase must be an object of settings.")
        self.wait_ms = self._number("wait_ms", 0, 0, 5000)
        self.timeout_ms = self._number("timeout_ms", 20000, 1000, 20000)
        self.selector = self.options.get("wait_selector", "")
        if not isinstance(self.selector, str):
            raise ValueError("browserbase.wait_selector must be a string.")
        self.http = requests.Session()

    def _number(self, name, default, minimum, maximum):
        value = self.options.get(name, default)
        if isinstance(value, bool) or not isinstance(value, int) or not minimum <= value <= maximum:
            raise ValueError(f"browserbase.{name} must be a whole number from {minimum} to {maximum}.")
        return value

    @staticmethod
    def _playwright():
        # Keep the ordinary collector usable without a browser dependency.
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            raise FetchProviderError(
                "Browserbase needs Playwright. Install collectors/requirements-browserbase.txt.") from None
        return sync_playwright()

    def get(self, url, **kwargs):
        key = os.environ.get("BROWSERBASE_API_KEY", "").strip()
        project = os.environ.get("BROWSERBASE_PROJECT_ID", "").strip()
        if not key or not project:
            raise FetchProviderError("Set BROWSERBASE_API_KEY and BROWSERBASE_PROJECT_ID to use Browserbase.")
        if kwargs.get("headers"):
            # Browser-wide extra headers also reach embedded third-party
            # resources. Do not accidentally forward an API key to them.
            raise FetchProviderError("Browserbase reads public pages; custom request headers are not supported.")
        if kwargs.get("params"):
            url = requests.Request("GET", url, params=kwargs["params"]).prepare().url
        parts = urlsplit(url)
        if parts.scheme not in ("https", "http") or not parts.hostname or parts.username or parts.password:
            raise ValueError("Browserbase needs a public HTTP or HTTPS page address.")
        driver = self._playwright()  # fail before creating a billable session
        headers = {"X-BB-API-Key": key, "Content-Type": "application/json"}
        session_id, browser = None, None
        try:
            try:
                reply = self.http.post(self.API, headers=headers, timeout=20, allow_redirects=False,
                                       json={"projectId": project, "timeout": 120, "keepAlive": False,
                                             "browserSettings": {"solveCaptchas": False}})
            except requests.RequestException:
                raise FetchProviderError("Browserbase could not be reached.") from None
            if reply.status_code not in (200, 201):
                raise FetchProviderError(f"Browserbase session request failed (HTTP {reply.status_code}).")
            try:
                session = reply.json()
            except ValueError:
                raise FetchProviderError("Browserbase sent an unreadable session reply.") from None
            if not isinstance(session, dict):
                raise FetchProviderError("Browserbase sent an unreadable session reply.")
            session_id = session.get("id")
            if not isinstance(session_id, str) or not session_id:
                session_id = None
                raise FetchProviderError("Browserbase returned no session id.")
            connect_url = session.get("connectUrl")
            if not isinstance(connect_url, str) or urlsplit(connect_url).scheme != "wss":
                raise FetchProviderError("Browserbase returned no secure browser connection.")
            timeout_ms = min(self.timeout_ms, max(1000, int(float(kwargs.get("timeout", 20)) * 1000)))
            with driver as playwright:
                try:
                    browser = playwright.chromium.connect_over_cdp(connect_url, timeout=20000)
                    return self._read_page(browser, url, timeout_ms)
                finally:
                    # Release even after a failed navigation or connection.
                    # The server-side 120-second timeout also bounds orphaned
                    # sessions if the collector process itself is killed.
                    self._release(session_id, headers)
                    session_id = None
                    if browser is not None:
                        try:
                            browser.close()
                        except Exception:
                            pass
        except FetchProviderError:
            raise
        except Exception:
            # Playwright exceptions can include the CDP URL and its key.
            raise FetchProviderError("Browserbase could not read the page. Check the session in Browserbase.") from None
        finally:
            if session_id:
                self._release(session_id, headers)

    def _release(self, session_id, headers):
        try:
            self.http.post(self.API + "/" + quote(session_id, safe=""), headers=headers,
                           json={"status": "REQUEST_RELEASE"}, timeout=10, allow_redirects=False)
        except requests.RequestException:
            pass  # browser.close and the session timeout remain in effect

    def _read_page(self, browser, url, timeout_ms):
        context = browser.contexts[0] if browser.contexts else browser.new_context()
        page = context.new_page()
        page.set_default_timeout(timeout_ms)
        cdp = context.new_cdp_session(page)
        cdp.send("Network.setUserAgentOverride", {"userAgent": self.user_agent})
        main_frame = cdp.send("Page.getFrameTree")["frameTree"]["frame"]["id"]
        stopped = []
        navigations = []
        moved_by_script = []

        def response_paused(event):
            status = event.get("responseStatusCode", 0)
            is_main = event.get("frameId") == main_frame
            if is_main and not status and not event.get("responseErrorReason"):
                if navigations:
                    # JavaScript and meta-refresh can also navigate. Do not
                    # let these bypass Context's explicit redirect checks.
                    moved_by_script.append(True)
                    cdp.send("Fetch.failRequest", {"requestId": event["requestId"], "errorReason": "Aborted"})
                    return
                navigations.append(True)
            if is_main and status in (301, 302, 303, 307, 308, 401, 403, 429):
                response_headers = {item["name"].lower(): item["value"]
                                    for item in event.get("responseHeaders", [])}
                stopped.append(Page(status, "", url, response_headers))
                # Stop before Chrome follows a redirect or runs a refusal
                # page. Context decides whether a redirect may be followed.
                cdp.send("Fetch.failRequest", {"requestId": event["requestId"], "errorReason": "Aborted"})
            else:
                cdp.send("Fetch.continueRequest", {"requestId": event["requestId"]})

        cdp.on("Fetch.requestPaused", response_paused)
        cdp.send("Fetch.enable", {"patterns": [{"resourceType": "Document", "requestStage": stage}
                                               for stage in ("Request", "Response")]})
        try:
            try:
                response = page.goto(url, wait_until="domcontentloaded", timeout=timeout_ms)
            except Exception:
                if stopped:
                    return stopped[0]
                raise
            if stopped:
                return stopped[0]
            if response is None:
                raise FetchProviderError("Browserbase returned no page response.")
            # Read a challenge immediately rather than waiting for an event
            # element that cannot appear. Context will apply its usual hold.
            from sites import challenge_of
            html = page.content()
            if response.status == 200 and not challenge_of(response.headers, html):
                if self.selector:
                    page.wait_for_selector(self.selector, state="attached", timeout=timeout_ms)
                if self.wait_ms:
                    page.wait_for_timeout(self.wait_ms)
                html = page.content()
            if moved_by_script:
                raise FetchProviderError("The page tried to navigate again. Set the source to its final events address.")
            return Page(response.status, html, response.url, response.headers)
        finally:
            try:
                page.close()
            except Exception:
                pass


FETCHERS = {"direct": DirectFetcher, "firecrawl": FirecrawlFetcher, "browserbase": BrowserbaseFetcher}


def make_fetcher(src, user_agent):
    name = src.get("fetch", "direct")
    if name not in FETCHERS:
        raise ValueError(f'Unknown fetch method "{name}". Known: {", ".join(sorted(FETCHERS))}.')
    return FETCHERS[name](src, user_agent)
