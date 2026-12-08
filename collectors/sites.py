"""What the collector knows about the sites it reads, the same way the
server's page reader knows it (server/calendar/pages.js and sources.js; a
test keeps the two equal):

* ``host_of`` and ``family_of``: a site is a host name without "www."; a
  family is the sites one operator runs (the registrable name).
* ``challenge_of``: a page that answers 200 but is a bot check or a block
  page ("Just a moment..."), read like a 403.
* ``redirect_target``: whether a listing read may follow a redirect: to
  https only (http to https is the one upgrade), port 443, no user name or
  password, within the same site family, and only to public addresses.
"""
import html
import ipaddress
import json
import re
import socket
from urllib.parse import urljoin, urlsplit

# -- sites and families -------------------------------------------------------

SHARED_SECOND = set("ac co com edu gob gouv gov govt go info k12 lib ltd ne net nhs nom or org plc police sch".split())
US_LOCAL = set("cc cog dst gen k12 lib mus state tec".split())


def host_of(url):
    """The site a link belongs to: its host name in lower case, without
    "www." and a final dot; "" when it is not a link."""
    try:
        host = urlsplit(str(url)).hostname or ""
    except ValueError:
        return ""
    host = host.lower().rstrip(".")
    return host[4:] if host.startswith("www.") else host


def family_of(host):
    """The registrable name of a host (pages.js familyOf): the last two
    labels; three under a country's shared second level (co.uk); four under
    the shared local names of the US (k12.ny.us). An IP address is its own
    family."""
    h = str(host or "").lower().rstrip(".")
    if not h or ":" in h or re.fullmatch(r"[\d.]+", h):
        return h
    labels = h.split(".")
    tld = labels[-1]
    second = labels[-2] if len(labels) > 1 else None
    n = 2
    if len(tld) == 2 and (second in SHARED_SECOND or (tld == "us" and second is not None and len(second) == 2)):
        n = 3
        if tld == "us" and len(labels) > 2 and labels[-3] in US_LOCAL:
            n = 4
    return ".".join(labels[-n:])


def families_of(*urls):
    """The site families of some links (empty ones left out)."""
    return {family_of(host_of(u)) for u in urls if u and host_of(u)}


# -- bot checks and block pages (sources.js challengeOf) ----------------------

PHRASE = ("just a moment|attention required|access denied|verifying you are (?:a )?human|are you a (?:robot|human)|"
          "security check|pardon our interruption|request blocked|bot verification|"
          "please verify(?: you are (?:a )?human)?|checking your browser|one more step")
VENDOR = "cloudflare|imperva|incapsula|datadome|akamai|sucuri|perimeterx|human|aws waf"
INTERSTITIAL = re.compile(rf"(?:{PHRASE})[\s.!?…]*(?:[|:\-–—]\s*(?:{VENDOR})[\s.!?]*)?", re.I)
CHALLENGE_MARKUP = re.compile(
    r"/cdn-cgi/challenge-platform/(?!scripts/jsd/)|_cf_chl_opt|captcha-delivery\.com|\bpx-captcha\b", re.I)
CHALLENGE_TEXT = re.compile(
    r"\bverify(?:ing)? (?:that )?you are (?:a )?human\b|\bare you a robot\b|"
    r"\bchecking (?:if the site connection is secure|your browser)\b|"
    r"\bneeds to review the security of your connection\b|\benable javascript and cookies to continue\b|"
    r"\bplease complete the security check\b|\bpress (?:&|and) hold\b|"
    r"\bunusual traffic from your (?:computer|network)\b|\bincapsula incident\b|\bwhy have i been blocked\b|"
    r"\byou have been blocked\b|\bpardon our interruption\b|\brequest (?:was )?blocked\b|\bbot verification\b|"
    r"\bmade us think you were a bot\b", re.I)
LITTLE_TEXT = 2000  # characters of visible text: a page that says little
HOST_NAME = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\.?", re.I)
_LD = re.compile(r"<script\b([^<>]*)>(.*?)</script\s*>", re.I | re.S)
_RAW = re.compile(r"<(script|style|textarea|title|xmp|noscript|iframe|noembed|noframes)\b[^<>]*>.*?(?:</\1\b[^<>]*>|\Z)",
                  re.I | re.S)
_DROPPED = re.compile(r"<(svg|math|template)\b[^<>]*>.*?(?:</\1\b[^<>]*>|\Z)", re.I | re.S)
_COMMENT = re.compile(r"<!--.*?(?:-->|\Z)", re.S)
_TAG = re.compile(r"</?[a-zA-Z][a-zA-Z0-9:-]*(?=[\s/>])[^<>]*>|<[!?][^<>]*>")


def _title(body):
    found = re.search(r"<title\b[^>]*>([^<]{0,500})", body[:256 * 1024], re.I)
    return re.sub(r"\s+", " ", html.unescape(found.group(1))).strip() if found else ""


def _has_event_data(body):
    """The page's JSON-LD names a schema.org event (sources.js eventsIn)."""
    def visit(value, depth):
        if not isinstance(value, (dict, list)) or depth > 8:
            return False
        if isinstance(value, list):
            return any(visit(item, depth + 1) for item in value[:500])
        kinds = value.get("@type")
        kinds = kinds if isinstance(kinds, list) else [kinds]
        if any(isinstance(kind, str) and kind.endswith("Event") for kind in kinds):
            return True
        return "@graph" in value and visit(value["@graph"], depth + 1)
    for attrs, text in _LD.findall(body[:1024 * 1024]):
        if "application/ld+json" not in attrs.lower() or len(text) > 512 * 1024:
            continue
        try:
            if visit(json.loads(text.strip()), 0):
                return True
        except ValueError:
            continue
    return False


def _visible_text(body):
    text = _COMMENT.sub(" ", body[:1024 * 1024])
    text = _RAW.sub(" ", text)
    text = _DROPPED.sub(" ", text)
    text = _TAG.sub(" ", text)
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def challenge_of(headers, body):
    """The sign that a page is a bot check or a block page, or "".

    Cloudflare's ``cf-mitigated: challenge`` header is enough on its own.
    Otherwise it takes a whole interstitial title ("Just a moment...", or
    only the site's host name) together with a challenge platform's markup
    or challenge wording, on a page with little text and no event data. A
    form's captcha widget never counts, nor does wording without the title.
    """
    mitigated = ""
    for name, value in (headers or {}).items():
        if str(name).lower() == "cf-mitigated":
            mitigated = str(value)
    if re.search("challenge", mitigated, re.I):
        return "cf-mitigated: challenge"
    body = str(body or "")
    title = _title(body)
    if not title or not (INTERSTITIAL.fullmatch(title) or HOST_NAME.fullmatch(title.strip())):
        return ""
    if _has_event_data(body):
        return ""
    said = _visible_text(body)
    if len(said) > LITTLE_TEXT:
        return ""
    if CHALLENGE_MARKUP.search(body[:256 * 1024]):
        return f'title "{title[:80]}" with challenge markup'
    if CHALLENGE_TEXT.search(said):
        return f'title "{title[:80]}" with challenge wording'
    return ""


# -- redirects ----------------------------------------------------------------

REDIRECTS = (301, 302, 303, 307, 308)
PERMANENT = (301, 308)
MAX_HOPS = 3  # as the page reader


def public_address(address):
    """sources.js publicIP: a globally routed address, never loopback,
    private, link-local, shared (100.64/10), benchmarking or multicast."""
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    if ip.version == 4:
        p = [int(part) for part in str(ip).split(".")]
        return (p[0] not in (0, 10, 127) and p[0] < 224 and not (p[0] == 169 and p[1] == 254)
                and not (p[0] == 172 and 16 <= p[1] <= 31) and not (p[0] == 192 and p[1] in (0, 168))
                and not (p[0] == 100 and 64 <= p[1] <= 127) and not (p[0] == 198 and p[1] in (18, 19)))
    return bool(re.match(r"[23][0-9a-f]{3}:", ip.exploded, re.I))


def resolve(host):
    """Every address of a host name (the collector's own look-up)."""
    return [info[4][0] for info in socket.getaddrinfo(host, 443, proto=socket.IPPROTO_TCP)]


def redirect_target(current, location, lookup=resolve):
    """Where a listing read may go on to: ``(url, "")`` or ``(None, why)``.

    The rules the page reader keeps for every hop (sources.js linkURL and
    publicAddresses): https, port 443, no user name or password, a host
    whose addresses are all public; and, for a listing, the same site
    family as the address it was sent from (www to the bare name, one
    office of a library to another, http to https on the same site)."""
    if not location:
        return None, "it did not say where to"
    try:
        target = urljoin(current, str(location).strip())
        parts = urlsplit(target)
        port = parts.port
    except ValueError:
        return None, "the new address is not a valid link"
    if parts.scheme != "https" or parts.username or parts.password or port not in (None, 443) \
            or not parts.hostname or len(target) > 2048:
        return None, f"the new address ({target[:200]}) is not a public https link"
    before, after = family_of(host_of(current)), family_of(host_of(target))
    if not before or before != after:
        return None, f"the new address is on another site ({host_of(target)})"
    try:
        addresses = lookup(parts.hostname)
    except OSError:
        return None, f"{parts.hostname} could not be found"
    if not addresses or not all(public_address(a) for a in addresses):
        return None, f"{parts.hostname} is not a public address"
    return target.split("#")[0], ""


def retry_after_seconds(value, now=None):
    """A Retry-After header in seconds (a number or an HTTP date), or None."""
    text = str(value or "").strip()
    if re.fullmatch(r"\d{1,9}", text):
        return int(text)
    if not text:
        return None
    from email.utils import parsedate_to_datetime
    from datetime import datetime, timezone
    try:
        when = parsedate_to_datetime(text)
    except (TypeError, ValueError, IndexError):
        return None
    if when is None:
        return None
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    seconds = (when - (now or datetime.now(timezone.utc))).total_seconds()
    return int(seconds) if seconds > 0 else None
