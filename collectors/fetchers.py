"""How a source's pages are fetched.

A fetcher has ``get(url, **kwargs)`` and ``post(url, **kwargs)`` and returns
a response with ``status_code``, ``ok``, ``text``, ``json()`` and
``raise_for_status()`` (the parts of ``requests.Response`` adapters use).

``direct``     plain HTTP from this machine (the default)
``firecrawl``  the page is fetched and rendered by Firecrawl, for sites that
               need JavaScript or turn away simple clients

Pick one per source with ``"fetch": "firecrawl"``. To add another service,
subclass ``Fetcher``, implement ``get``, and add it to ``FETCHERS``.
"""
import json
import os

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


FETCHERS = {"direct": DirectFetcher, "firecrawl": FirecrawlFetcher}


def make_fetcher(src, user_agent):
    name = src.get("fetch", "direct")
    if name not in FETCHERS:
        raise ValueError(f'Unknown fetch method "{name}". Known: {", ".join(sorted(FETCHERS))}.')
    return FETCHERS[name](src, user_agent)
