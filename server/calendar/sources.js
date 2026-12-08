"use strict";
const https = require("node:https");
const dns = require("node:dns").promises;
const net = require("node:net");
const cheerio = require("cheerio");
const { text, safeURL, clock, DESCRIPTION_LIMIT } = require("./lib");
const facts = require("./facts");

const DEFAULT_AGENT = "CommunityCalendar/1.0";
function publicIP(ip) {
  if (net.isIPv4(ip)) {
    const p = ip.split(".").map(Number);
    return (
      ![0, 10, 127].includes(p[0]) &&
      p[0] < 224 &&
      !(p[0] === 169 && p[1] === 254) &&
      !(p[0] === 172 && p[1] >= 16 && p[1] <= 31) &&
      !(p[0] === 192 && [0, 168].includes(p[1])) &&
      !(p[0] === 100 && p[1] >= 64 && p[1] <= 127) &&
      !(p[0] === 198 && [18, 19].includes(p[1]))
    );
  }
  // Only globally routed unicast IPv6, not loopback, mapped IPv4, local or multicast.
  return net.isIPv6(ip) && /^[23][0-9a-f]{3}:/i.test(ip);
}
// Fetch one public HTTPS page. Refuses private addresses, non-443 ports,
// credentials in the URL, more than three redirects and bodies over 3 MB.
// With { follow: false } a redirect is not followed but returned as
// { status, redirect: the absolute address, url }, so the caller can pace
// each hop. An error carries `reason` ("timeout", "network", "too-large",
// "bad-link", "bad-redirect", "redirects", "not-public") or `sourceStatus`
// (the HTTP answer) and, when the site sent Retry-After, `retryAfter` (ms).
const failure = (message, more) => Object.assign(new Error(message), more);
function retryAfter(value, now = Date.now()) {
  const s = String(value || "").trim();
  if (/^\d{1,9}$/.test(s)) return Number(s) * 1000;
  const t = Date.parse(s);
  return Number.isFinite(t) && t > now ? t - now : null;
}
// A link fetchPage takes: https, port 443, no credentials, a host, at most
// LINK_LIMIT characters. Returns the URL, or throws fetchPage's error.
const LINK_LIMIT = 2048;
function linkURL(input) {
  const s = String(input ?? "");
  let u = null;
  try {
    u = new URL(s);
  } catch {}
  if (!u || s.length > LINK_LIMIT || u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443") || !u.hostname)
    throw failure("Use a public HTTPS event link.", { reason: "bad-link" });
  return u;
}
// The public addresses of a link's host, or fetchPage's error.
// The name lookup has its own limit (DNS_WAIT), so a slow resolver never
// holds a reading slot for long.
const DNS_WAIT = 10000;
async function publicAddresses(u, lookup = dns.lookup, wait = DNS_WAIT) {
  let addresses, timer;
  try {
    addresses = await Promise.race([
      lookup(u.hostname, { all: true }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(failure("timeout", { reason: "timeout" })), wait);
        timer.unref?.();
      }),
    ]);
  } catch (error) {
    if (error?.reason === "timeout")
      throw failure("The organizer’s site could not be found in time. Try again or enter details.", { reason: "timeout" });
    throw failure("The organizer’s site could not be found.", { reason: "network" });
  } finally {
    clearTimeout(timer);
  }
  if (!addresses.length || addresses.some((a) => !publicIP(a.address)))
    throw failure("Use a public event website.", { reason: "not-public" });
  return addresses;
}
// Everything fetchPage would refuse about a link, checked without sending
// anything to the site (a member's link is checked before it takes a turn
// in the site's pace). Returns the link, or throws fetchPage's error.
async function checkLink(input, { lookup, wait } = {}) {
  const u = linkURL(input);
  await publicAddresses(u, lookup, wait);
  return u.href;
}
async function fetchPage(input, redirects = 0, userAgent = DEFAULT_AGENT, { follow = true } = {}) {
  const u = linkURL(input);
  const addresses = await publicAddresses(u);
  const chosen = addresses[0];
  const result = await new Promise((resolve, reject) => {
    const req = https.get(
      u,
      {
        headers: {
          "User-Agent": userAgent,
          Accept: "text/html,application/json",
        },
        lookup: (host, opts, cb) =>
          opts.all
            ? cb(null, [chosen])
            : cb(null, chosen.address, chosen.family),
      },
      (res) => {
        let bytes = 0;
        const chunks = [];
        res.on("data", (c) => {
          bytes += c.length;
          if (bytes > 3 * 1024 * 1024) {
            req.destroy(
              failure("That page is too large. Add the details manually.", { reason: "too-large" }),
            );
            return;
          }
          chunks.push(c);
        });
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
        res.on("error", (error) => reject(error?.reason ? error : failure(error?.message || "network", { reason: "network" })));
      },
    );
    const slow = () =>
      req.destroy(
        failure("The organizer’s site did not respond. Try again or enter details.", { reason: "timeout" }),
      );
    req.setTimeout(20000, slow); // silence
    const deadline = setTimeout(slow, 30000); // the whole page
    req.on("close", () => clearTimeout(deadline));
    req.on("error", (error) => reject(error?.reason ? error : failure(error?.message || "network", { reason: "network" })));
  });
  if ([301, 302, 303, 307, 308].includes(result.status)) {
    let next;
    try {
      next = new URL(result.headers.location, u).href;
    } catch {
      throw failure("The event link leads nowhere. Use the final event link.", { reason: "bad-redirect" });
    }
    if (!result.headers.location)
      throw failure("The event link leads nowhere. Use the final event link.", { reason: "bad-redirect" });
    if (!follow) return { status: result.status, redirect: next, url: u.href, body: "" };
    if (redirects >= 3)
      throw failure("Too many redirects. Use the final event link.", { reason: "redirects" });
    return fetchPage(next, redirects + 1, userAgent);
  }
  if (result.status !== 200)
    throw failure(
      "The organizer’s page is unavailable (HTTP " +
        result.status +
        "). Enter the details manually.",
      {
        sourceStatus: result.status,
        ...(result.headers["retry-after"] ? { retryAfter: retryAfter(result.headers["retry-after"]) } : {}),
      },
    );
  return { ...result, url: u.href };
}

// ------------------------------------------------------------- page scan
// A page is read in one pass over its text before any HTML parser sees it,
// so a huge or hostile page costs little: the pass finds the event data
// (JSON-LD) and the description meta tags anywhere in the page, and hands
// the parser at most PARSE_LIMIT characters of the page's markup, without
// scripts, styles, comments and inline drawings, with every element closed
// and never nested deeper than DEPTH_LIMIT (deep or broken nesting is what
// makes an HTML parser slow). Markup after SCAN_LIMIT characters or
// TAG_LIMIT tags is only searched for JSON-LD and meta tags.
const PARSE_LIMIT = 192 * 1024;
const SCAN_LIMIT = 1024 * 1024;
const TAG_LIMIT = 10000;
const DEPTH_LIMIT = 40;
const LD_LIMIT = 512 * 1024; // characters of one JSON-LD block
const LD_COUNT = 20;
const VOID = new Set("area base br col embed hr img input keygen link meta param source track wbr".split(" "));
// Raw text: everything up to the closing tag is not markup.
const RAW = new Set(["script", "style", "textarea", "title", "xmp", "noscript", "iframe", "noembed", "noframes"]);
// Dropped with everything inside, nested ones included.
const DROPPED = new Set(["svg", "math", "template"]);
// A tag: the name must end at a space, "/" or ">", and nothing inside may
// be "<" or ">", so a failed match never scans past the next "<".
const TOKEN = /<(?:(!--)|(\/?)([a-zA-Z][a-zA-Z0-9:-]*)(?=[\s/>])([^<>]*)>|[!?][^<>]*>)/g;
const LATE = /<(?:(!--)|(script|meta)(?=[\s/>])([^<>]*)>)/gi;
const ATTRIBUTE = /([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const closers = new Map();
function closer(name) {
  if (!closers.has(name)) closers.set(name, new RegExp(`</${name}(?=[\\s/>])[^<>]*>`, "gi"));
  return closers.get(name);
}
const nesting = new Map();
function nested(name) {
  if (!nesting.has(name)) nesting.set(name, new RegExp(`<(/?)${name}(?=[\\s/>])[^<>]*>`, "gi"));
  return nesting.get(name);
}
function attributes(s) {
  const out = {};
  for (const m of String(s).slice(0, 4000).matchAll(ATTRIBUTE)) {
    const k = m[1].toLowerCase();
    if (!(k in out)) out[k] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return out;
}
let lastScan = null;
function scanPage(input) {
  const html = String(input || "");
  if (lastScan && lastScan.source === html) return lastScan.page;
  const ld = [],
    meta = {},
    out = [],
    stack = [];
  let size = 0,
    tags = 0,
    full = false,
    i = 0;
  const note = (attrs) => {
    if ((meta.og !== undefined && meta.description !== undefined) || !/description/i.test(attrs)) return;
    const a = attributes(attrs);
    const kind = String(a.property || a.name || "").toLowerCase();
    if (kind === "og:description" && meta.og === undefined) meta.og = a.content ?? "";
    else if (kind === "description" && meta.description === undefined) meta.description = a.content ?? "";
  };
  const emit = (s) => {
    if (full || !s) return;
    out.push(s);
    size += s.length;
    if (size >= PARSE_LIMIT) full = true;
  };
  // A script's text; `i` moves past its closing tag. False: no closing tag.
  const raw = (name, from, attrs) => {
    const close = closer(name);
    close.lastIndex = from;
    const m = close.exec(html);
    const end = m ? m.index : html.length;
    if (name === "script" && /application\/ld\+json/i.test(attrs) && ld.length < LD_COUNT && end - from <= LD_LIMIT)
      ld.push(html.slice(from, end));
    if (name === "title" && end - from < 2000) emit(`<title>${html.slice(from, end).replace(/</g, "&lt;")}</title>`);
    i = m ? m.index + m[0].length : html.length;
    return !!m;
  };
  TOKEN.lastIndex = 0;
  while (!full && i < html.length) {
    TOKEN.lastIndex = i;
    const m = TOKEN.exec(html);
    const at = m ? m.index : html.length;
    if (at > i) emit(html.slice(i, Math.min(at, i + PARSE_LIMIT - size)).replace(/</g, "&lt;"));
    if (!m) {
      i = html.length;
      break;
    }
    i = at + m[0].length;
    if (++tags > TAG_LIMIT || i > SCAN_LIMIT) full = true;
    if (m[1]) {
      // a comment
      const end = html.indexOf("-->", at + 4);
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    if (!m[3]) continue; // <!DOCTYPE>, <?xml?>, <![CDATA[...]]>
    const name = m[3].toLowerCase(),
      attrs = m[4] || "";
    if (m[2]) {
      // An end tag closes what it matches, with anything left open inside;
      // one that matches nothing open is dropped. Closing tags always go
      // out, so the markup handed on is whole.
      const k = stack.lastIndexOf(name);
      if (k >= 0) while (stack.length > k) out.push(`</${stack.pop()}>`);
      continue;
    }
    if (name === "meta") note(attrs);
    if (RAW.has(name)) {
      raw(name, i, attrs);
      continue;
    }
    if (DROPPED.has(name)) {
      if (attrs.trim().endsWith("/")) continue;
      const re = nested(name);
      re.lastIndex = i;
      let depth = 1,
        n;
      while (depth && (n = re.exec(html))) depth += n[1] ? -1 : 1;
      i = n && !depth ? n.index + n[0].length : html.length;
      continue;
    }
    if (full) continue;
    if (VOID.has(name)) emit(`<${name}${attrs}>`);
    else if (stack.length < DEPTH_LIMIT) {
      emit(`<${name}${attrs.replace(/\/\s*$/, "")}>`);
      stack.push(name);
    }
  }
  // The rest is only searched for event data and meta tags.
  LATE.lastIndex = i;
  for (let m; (m = LATE.exec(html)); ) {
    if (m[1]) {
      const end = html.indexOf("-->", m.index + 4);
      if (end < 0) break;
      LATE.lastIndex = end + 3;
      continue;
    }
    const name = m[2].toLowerCase();
    if (name === "meta") {
      note(m[3] || "");
      continue;
    }
    if (!raw("script", m.index + m[0].length, m[3] || "")) break;
    LATE.lastIndex = i;
  }
  while (stack.length) out.push(`</${stack.pop()}>`);
  const page = { ld, meta, html: out.join("") };
  lastScan = { source: html, page };
  return page;
}
// The page's text, for an excerpt or for reading a date out of it.
function textOf($) {
  $("script,style,noscript,nav,header,footer").remove();
  $("br").replaceWith("\n");
  $("p,div,li,h1,h2,h3,h4,section").append("\n");
  return text(
    $.root()
      .text()
      .replace(/[ \t]+/g, " ")
      .replace(/\n\s*\n/g, "\n"),
    20000,
  );
}
function plain(html) {
  return textOf(cheerio.load(scanPage(html).html));
}
// A description as stored: plain text of at most `limit` characters (as
// JavaScript counts them). HTML tags, comments, script and style content
// are removed, entities decoded, WordPress shortcodes ("[caption ...]")
// dropped, whitespace collapsed to single spaces, control and
// text-direction characters dropped. A longer text is cut between words and
// ends with "…". Plain text with angle brackets keeps them ("Press <Enter>",
// "x<y"), as do web addresses and emails written in angle brackets. The
// same rules as description_text in collectors/eventmodel.py.
const ELEMENTS =
  "a|abbr|address|area|article|aside|audio|b|base|bdi|bdo|big|blockquote|body|br|" +
  "button|canvas|caption|center|cite|code|col|colgroup|data|dd|del|details|dfn|dialog|" +
  "div|dl|dt|em|embed|fieldset|figcaption|figure|font|footer|form|h[1-6]|head|header|" +
  "hr|html|i|iframe|img|input|ins|kbd|label|legend|li|link|main|map|mark|meta|nav|" +
  "noscript|object|ol|optgroup|option|p|param|picture|pre|q|s|samp|section|select|" +
  "small|source|span|strike|strong|sub|summary|sup|svg|table|tbody|td|template|" +
  "textarea|tfoot|th|thead|time|title|tr|tt|u|ul|var|video|wbr|[a-z]+:[a-z][a-z0-9]*";
// Elements inside a line of text: removing one between two words leaves a
// space; next to punctuation it leaves nothing ("<b>Free</b>!").
const INLINE = new Set(
  "a abbr b bdi bdo big cite code data del dfn em font i ins kbd mark q s samp small span strike strong sub sup time tt u var".split(" "),
);
const TAG_RUN = new RegExp(`(?:</?(?:${ELEMENTS})(?=[\\s/>])[^<>]*>)+`, "gi");
const TAG_NAME = /<\/?([a-z0-9:]+)/gi;
const COMMENT = /<!--[\s\S]*?(?:-->|$)/g;
const SCRIPT = /<(script|style)\b[^<>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi;
const DECLARATION = /<[!?][^<>]*>/g;
// A web address or email in angle brackets, as Outlook and Teams write them
// in plain text: kept, with a space before it (spaces are collapsed later).
// Written so that no part can match the same characters two ways: the time
// grows with the length of the text, never with its square.
const BRACKETED =
  /(<(?:(?:https?|ftp|mailto|tel|sips?):[^<>\s]+|[^<>\s@]+@[^<>\s@][^<>\s@.]*\.[^<>\s@]+)>)/gi;
const WORD = /[\p{L}\p{N}]/u;
function stripTags(s) {
  return s
    .replace(COMMENT, " ")
    .replace(SCRIPT, " ")
    .replace(DECLARATION, " ")
    .replace(BRACKETED, " $1")
    .replace(TAG_RUN, (run, at, whole) => {
      const names = [...run.matchAll(TAG_NAME)].map((m) => m[1].toLowerCase());
      if (names.some((n) => !INLINE.has(n))) return " "; // a paragraph, a line break...
      const end = at + run.length;
      return at > 0 && end < whole.length && WORD.test(whole[at - 1]) && WORD.test(whole[end])
        ? " "
        : "";
    });
}
// Entities, decoded by the HTML parser the calendar already uses. Angle
// brackets left in the text are text, so they are escaped first.
function decode(s) {
  if (!s.includes("&")) return s;
  return cheerio
    .load(s.replace(/</g, "&lt;").replace(/>/g, "&gt;"), null, false)
    .root()
    .text();
}
// WordPress shortcodes: an image caption or gallery goes with its contents;
// any other shortcode leaves its contents. Bracketed words that are not
// shortcodes ("[Virtual]", "[Canceled]") stay. Every pattern stops at the
// next "[" or "]" and none can match the same text two ways, so the work
// grows with the length of the text, never faster (hostile text such as
// "[gallery x" or "[a" and 40,000 spaces is cheap). The collector does the
// same (collectors/eventmodel.py, _strip_shortcodes).
const BLOCK_NAMES = "caption|wp_caption|gallery|embed|video|audio|playlist";
const SHORTCODE_OPEN = new RegExp(`\\[(${BLOCK_NAMES})\\b[^\\][]*\\]`, "gi");
const SHORTCODE_CLOSE = new RegExp(`\\[\\/(${BLOCK_NAMES})\\]`, "gi");
const SHORTCODE_WITH_ATTRIBUTES = /\[\/?[a-z][\w-]*\s[^\][=]*=[^\][]*\]/gi;
const SHORTCODE_BUILDER =
  /\[\/?(?:vc_|et_pb_|fusion_|av_|su_|mk_|cs_|ux_|tatsu_|themify_|elementor-|tribe_|mec_|fl_builder|wpforms|gravityform|contact-form-7|ninja_form)[^\][]*\]/gi;
// "[caption ...]" up to the first "[/caption]" after it goes, contents and
// all; an opening one with no closing one stays for the rules below. One
// pass over the openings, with a pointer into each name's closings.
function dropShortcodeBlocks(s) {
  const closings = new Map();
  for (const m of s.matchAll(SHORTCODE_CLOSE)) {
    const name = m[1].toLowerCase();
    if (!closings.has(name)) closings.set(name, []);
    closings.get(name).push([m.index, m.index + m[0].length]);
  }
  if (!closings.size) return s;
  const next = new Map(),
    out = [];
  let from = 0;
  for (const m of s.matchAll(SHORTCODE_OPEN)) {
    if (m.index < from) continue; // inside a block already dropped
    const name = m[1].toLowerCase(),
      list = closings.get(name);
    if (!list) continue;
    const end = m.index + m[0].length;
    let j = next.get(name) || 0;
    while (j < list.length && list[j][0] < end) j++;
    next.set(name, j);
    if (j === list.length) continue;
    out.push(s.slice(from, m.index), " ");
    from = list[j][1];
  }
  out.push(s.slice(from));
  return out.join("");
}
function stripShortcodes(s) {
  s = dropShortcodeBlocks(s);
  const closed = new Set(
    [...s.matchAll(/\[\/([a-z][\w-]*)\]/gi)].map((m) => m[1].toLowerCase()),
  );
  if (closed.size)
    s = s.replace(/\[\/?([a-z][\w-]*)\]/gi, (m, name) =>
      closed.has(name.toLowerCase()) ? " " : m,
    );
  return s
    .replace(SHORTCODE_WITH_ATTRIBUTES, " ")
    .replace(SHORTCODE_BUILDER, " ")
    .replace(/\[(?:…|\.\.\.)\]/g, "…"); // an excerpt's "read more" mark
}
function descriptionText(value, limit = DESCRIPTION_LIMIT) {
  if (typeof value !== "string") return "";
  // Only the start can be kept, so hostile or huge input costs little.
  let s = value.slice(0, limit * 20);
  if (s.length < value.length) s = s.replace(/<[^<>]*$/, ""); // a tag cut in half
  // Tags go before entities are decoded, so "5 &lt; 10" stays text; then
  // once more, for pages that send HTML as escaped text (&lt;p&gt;).
  s = s.replace(/&#(?:0+|x0+);/gi, "");
  s = stripShortcodes(stripTags(decode(stripTags(s))));
  s = s
    .replace(/\s+/g, " ")
    .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "")
    .trim();
  if (s.length <= limit) return s;
  let cut = s.slice(0, limit - 1);
  if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1); // half an emoji
  const space = cut.lastIndexOf(" ");
  if (space > cut.length / 2) cut = cut.slice(0, space);
  return cut.replace(/[\s,;:-]+$/, "") + "…";
}

// The description of a page that has no structured event data: its
// og:description, else its meta description, else the first paragraphs of
// its main content. Only text is taken: never a date, a time or a price.
// Empty when nothing usable is found.
const SUMMARY_NOISE =
  /cookie|javascript|subscribe|newsletter|copyright|©|all rights reserved|skip to|privacy policy|log ?in\b|sign in\b|share this|posted (?:in|on|by)|filed under|read more|continue reading|you are here|powered by/i;
const CONTENT = [
  '[itemprop="description"]',
  ".em-event-content",
  ".tribe-events-single-event-description",
  ".mec-single-event-description",
  ".event-description",
  ".entry-content",
  ".post-content",
  "article",
  "main",
  '[role="main"]',
  "#content",
  "#main",
];
function tidySummary(s) {
  return s
    .replace(/\s*(?:read more|continue reading|learn more|more info)\s*(?:»|›|→|\.{3}|…)?\s*$/i, "")
    .trim();
}
function usableSummary(s) {
  return s.length >= 30 && s.split(" ").length >= 5 && !SUMMARY_NOISE.test(s);
}
const SUMMARY_REMOVED =
  "script,style,noscript,template,nav,header,footer,aside,form,figure,figcaption,button,select,iframe,svg," +
  '.screen-reader-text,.sr-only,[aria-hidden="true"],[hidden],.breadcrumb,.breadcrumbs,.share,.sharing,' +
  ".social,.cookie,.cookies,#cookie-notice,.comments,#comments";
const SUMMARY_PARAGRAPHS = 200; // paragraphs looked at in the main content
// The first paragraphs inside an element, in page order, looking at a
// bounded number of nodes (cheerio's find() takes far longer on big pages).
function paragraphs(root, max = SUMMARY_PARAGRAPHS, visits = 20000) {
  const out = [],
    stack = [root];
  while (stack.length && out.length < max && visits-- > 0) {
    const node = stack.pop();
    if (node !== root && node.type === "tag" && node.name === "p") out.push(node);
    const kids = node.children || [];
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return out;
}
function summaryOf(html) {
  const page = scanPage(html);
  for (const value of [page.meta.og, page.meta.description]) {
    const s = tidySummary(descriptionText(value || ""));
    if (usableSummary(s)) return s;
  }
  const $ = cheerio.load(page.html);
  $(SUMMARY_REMOVED).remove();
  for (const selector of CONTENT) {
    const box = $(selector).first();
    if (!box.length) continue;
    const parts = [];
    let size = 0;
    for (const el of paragraphs(box[0])) {
      const t = descriptionText($(el).html() || "");
      if (t.length < 25 || SUMMARY_NOISE.test(t)) continue;
      parts.push(t);
      size += t.length;
      if (parts.length >= 4 || size >= 800) break;
    }
    if (parts.length) return descriptionText(parts.join(" "));
  }
  return "";
}

// Read a schema.org Event (JSON-LD) from a page. Returns null when the page
// has none. Facts that are not on the page stay empty.
// A time with an explicit offset ("...Z", "+00:00", "-05:00") is converted
// to the site's time zone: its wall clock need not be the local one. A time
// without an offset ("2026-12-05T19:00") is local, as written. A space in
// place of the "T" ("2026-12-13 19:00:00+00:00") reads the same.
const OFFSET = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?\s*(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;
function wallClock(value, timezone) {
  const s = text(value);
  const iso = s.replace(/^(\d{4}-\d{2}-\d{2}) (?=\d{2}:)/, "$1T").replace(/\s+(?=(?:Z|[+-]\d{2}(?::?\d{2})?)$)/i, "");
  if (OFFSET.test(s) && timezone && !isNaN(Date.parse(iso))) {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", {
        timeZone: timezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      })
        .formatToParts(new Date(iso))
        .map((x) => [x.type, x.value]),
    );
    return {
      date: `${p.year}-${p.month}-${p.day}`,
      time: `${p.hour}:${p.minute}`,
    };
  }
  return { date: s.slice(0, 10), time: clock(s.slice(11, 16)) };
}
// The address of an online event, from the page's own structured data: a
// schema.org VirtualLocation with a `url`, alone or beside a place, also in
// a list of locations. HTTPS only, as published; nothing else is guessed.
const isType = (v, name) =>
  (Array.isArray(v?.["@type"]) ? v["@type"] : [v?.["@type"]]).some(
    (t) => typeof t === "string" && t.replace(/^https?:\/\/schema\.org\//i, "") === name,
  );
function onlineURL(locations) {
  for (const l of locations) {
    if (!isType(l, "VirtualLocation")) continue;
    for (const u of (Array.isArray(l.url) ? l.url : [l.url]).slice(0, 5)) {
      if (typeof u !== "string" || u.length > 2000 || !/^https:\/\//i.test(u.trim())) continue;
      const safe = safeURL(u.trim());
      if (safe.startsWith("https://")) return safe;
    }
  }
  return "";
}
// The event's place: the first location that is not a virtual one.
function placeOf(locations) {
  for (const l of locations) {
    if (typeof l === "string" && l.trim()) return { name: l };
    if (l && typeof l === "object" && !isType(l, "VirtualLocation")) return l;
  }
  const virtual = locations.find((l) => l && typeof l === "object");
  return virtual ? { name: virtual.name } : {};
}
const nameKey = (v) =>
  (typeof v === "string" ? v : "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
// The schema.org events in a page's JSON-LD, at most 100, from blocks of
// at most a few levels.
function eventsIn(blocks) {
  const events = [];
  function visit(v, depth) {
    if (!v || typeof v !== "object" || depth > 8 || events.length >= 100) return;
    if (Array.isArray(v)) {
      for (const x of v.slice(0, 500)) visit(x, depth + 1);
      return;
    }
    if ((Array.isArray(v["@type"]) ? v["@type"] : [v["@type"]]).some((t) => typeof t === "string" && /Event$/.test(t)))
      events.push(v);
    if (v["@graph"]) visit(v["@graph"], depth + 1);
  }
  for (const block of blocks) {
    try {
      visit(JSON.parse(block), 0);
    } catch {}
  }
  return events;
}
// The cost a page's offers state: every offer free (or the event "free to
// attend") -> "Free"; every offer the same price -> that price; all priced
// and different -> the range, lowest to highest; free and priced offers
// together ("Members 0, General 15"), different currencies or a price that
// is not a number -> nothing (left for a person to read).
function costOf(offers, freeToAttend) {
  const prices = [],
    currencies = new Set();
  for (const o of offers) {
    const values =
      o.lowPrice !== undefined || o.highPrice !== undefined ? [o.lowPrice, o.highPrice] : [o.price];
    for (const v of values) {
      if (v === undefined || v === null || v === "") continue;
      const s = text(v, 60).replace(/^\$\s*/, "");
      if (/^free$/i.test(s)) {
        prices.push({ n: 0, s: "0" });
        continue;
      }
      if (!/^\d+(?:\.\d+)?$/.test(s)) return "";
      prices.push({ n: Number(s), s });
      if (Number(s) > 0) currencies.add(text(o.priceCurrency, 10).toUpperCase() || "USD");
    }
  }
  if (freeToAttend) prices.push({ n: 0, s: "0" });
  if (!prices.length) return "";
  if (prices.every((p) => p.n === 0)) return "Free";
  if (prices.some((p) => p.n === 0) || currencies.size !== 1) return "";
  const [currency] = currencies;
  prices.sort((a, b) => a.n - b.n);
  const low = prices[0],
    high = prices[prices.length - 1];
  return low.n === high.n ? `${currency} ${low.s}` : `${currency} ${low.s}-${high.s}`;
}

// ------------------------------------------------- bot checks and block pages
// A page that answers 200 but is a bot check or a block page ("Just a
// moment...") is a refusal, read like a 403. A false alarm holds a whole
// site family until a person lifts it, so the rule is strict:
//   - Cloudflare's `cf-mitigated: challenge` header is enough on its own;
//   - otherwise it takes an interstitial TITLE, the whole title ("Just a
//     moment...", "Attention Required! | Cloudflare", or only the site's
//     host name, as DataDome's pages are titled; never a title that goes on
//     with other words, as "Just a Moment | Riverton Players" or "Are You a
//     Robot? Coding for Kids" do), together with a challenge platform's
//     markup (not a form's captcha widget) or challenge wording, on a page
//     with little text (at most LITTLE_TEXT characters) and no event data.
// A form's captcha widget (g-recaptcha, h-captcha, cf-turnstile) never
// counts, and wording never counts without the title. Block pages that do
// not look like one are left to the reader's quiet back-off (index.js).
const PHRASE =
  "just a moment|attention required|access denied|verifying you are (?:a )?human|are you a (?:robot|human)|security check|pardon our interruption|request blocked|bot verification|please verify(?: you are (?:a )?human)?|checking your browser|one more step";
const VENDOR = "cloudflare|imperva|incapsula|datadome|akamai|sucuri|perimeterx|human|aws waf";
const INTERSTITIAL = new RegExp(`^(?:${PHRASE})[\\s.!?…]*(?:[|:\\-–—]\\s*(?:${VENDOR})[\\s.!?]*)?$`, "i");
const CHALLENGE_MARKUP =
  /\/cdn-cgi\/challenge-platform\/(?!scripts\/jsd\/)|_cf_chl_opt|captcha-delivery\.com|\bpx-captcha\b/i;
const CHALLENGE_TEXT =
  /\bverify(?:ing)? (?:that )?you are (?:a )?human\b|\bare you a robot\b|\bchecking (?:if the site connection is secure|your browser)\b|\bneeds to review the security of your connection\b|\benable javascript and cookies to continue\b|\bplease complete the security check\b|\bpress (?:&|and) hold\b|\bunusual traffic from your (?:computer|network)\b|\bincapsula incident\b|\bwhy have i been blocked\b|\byou have been blocked\b|\bpardon our interruption\b|\brequest (?:was )?blocked\b|\bbot verification\b|\bmade us think you were a bot\b/i;
const LITTLE_TEXT = 2000; // characters of visible text: a page that says little
// What the page says, without its markup, scripts and title.
function visibleText(scanned) {
  return decode(scanned.html.replace(/<title>[\s\S]*?<\/title>/gi, " ").replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}
const titleOf = (body) => {
  const m = body.slice(0, 256 * 1024).match(/<title\b[^>]*>([^<]{0,500})/i);
  return m ? decode(m[1]).replace(/\s+/g, " ").trim() : "";
};
// The title is an interstitial's: one of the phrases (with at most a
// vendor's name), or the site's host name alone.
// A whole interstitial title, or a bare host name (DataDome titles its
// challenge with the site's name only).
const HOST_NAME = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\.?$/i;
function interstitialTitle(title) {
  return INTERSTITIAL.test(title) || HOST_NAME.test(title.trim());
}
// The sign a page ({ status, headers, body, url }) is a bot check or a block
// page, or "" when it is not one.
function challengeOf(page) {
  const headers = page?.headers || {};
  if (/challenge/i.test(String(headers["cf-mitigated"] || ""))) return "cf-mitigated: challenge";
  const body = String(page?.body || "");
  const title = titleOf(body);
  if (!title || !interstitialTitle(title)) return "";
  const scanned = scanPage(body);
  if (eventsIn(scanned.ld).length) return "";
  const said = visibleText(scanned);
  if (said.length > LITTLE_TEXT) return "";
  if (CHALLENGE_MARKUP.test(body.slice(0, 256 * 1024))) return `title "${title.slice(0, 80)}" with challenge markup`;
  if (CHALLENGE_TEXT.test(said)) return `title "${title.slice(0, 80)}" with challenge wording`;
  return "";
}

// ------------------------------------------------ is the page about the event
// A page's summary describes an event only when the page names it: its
// title, its og:title, a main heading (h1) or the name of an event or web
// page in its structured data has the event's title, or at least half of
// the title's distinctive words and at least two of them (the one, for a
// title of one such word). "Jim Sample | Riverton Theater" names "Jim
// Sample: The Funny Tour"; a home page, a "page not found", a sign-in page
// or a bot check does not.
const COMMON = new Set(
  "a an and the of for with at in on to by from or our your its is are be this that de la el los las y en del le les des et du".split(" "),
);
const nameWords = (s) =>
  [
    ...new Set(
      String(s || "")
        .normalize("NFD")
        .replace(/\p{M}+/gu, "")
        .toLowerCase()
        .match(/[\p{L}\p{N}]+/gu) || [],
    ),
  ];
const distinctive = (s) => nameWords(s).filter((w) => w.length > 1 && !COMMON.has(w) && !/^\d+$/.test(w));
const NAMED_TYPES = /Event$|WebPage$|Article$|BlogPosting$|CreativeWork$|TheaterEvent|Product$/;
// Names of events and web pages in a page's JSON-LD (at most 50).
function ldNames(blocks) {
  const names = [];
  function visit(v, depth) {
    if (!v || typeof v !== "object" || depth > 6 || names.length >= 50) return;
    if (Array.isArray(v)) {
      for (const x of v.slice(0, 200)) visit(x, depth + 1);
      return;
    }
    const types = Array.isArray(v["@type"]) ? v["@type"] : [v["@type"]];
    if (typeof v.name === "string" && types.some((t) => typeof t === "string" && NAMED_TYPES.test(t))) names.push(v.name);
    if (v["@graph"]) visit(v["@graph"], depth + 1);
  }
  for (const block of blocks) {
    try {
      visit(JSON.parse(block), 0);
    } catch {}
  }
  return names;
}
function namesEvent(html, title) {
  const want = distinctive(title);
  if (!want.length) return false;
  const need = want.length === 1 ? 1 : Math.max(2, Math.ceil(want.length / 2));
  const page = scanPage(html);
  const $ = cheerio.load(page.html);
  const h2 = $("h2");
  // Only consider <h2> on single-event pages (at most 2 <h2> headings total),
  // never on multi-event archive/listing pages that list many events in <h2>s.
  const candidates = [
    $("title").first().text(),
    $('meta[property="og:title"]').attr("content"),
    ...$("h1")
      .slice(0, 3)
      .map((i, el) => $(el).text())
      .get(),
    ...(h2.length <= 2 ? h2.map((i, el) => $(el).text()).get() : []),
    ...ldNames(page.ld),
  ];
  // Word-boundary compound matching ("Storytime" <-> "Story Time") without
  // matching substrings inside unrelated words ("Art Club" vs "Smart Club").
  const joinedSpans = (s) => {
    const toks =
      String(s || "")
        .normalize("NFD")
        .replace(/\p{M}+/gu, "")
        .toLowerCase()
        .match(/[\p{L}\p{N}]+/gu) || [];
    const spans = new Set(toks);
    for (let i = 0; i < toks.length - 1; i++) {
      spans.add(toks[i] + toks[i + 1]);
      if (i + 2 < toks.length) spans.add(toks[i] + toks[i + 1] + toks[i + 2]);
    }
    return spans;
  };
  return candidates.some((c) => {
    const have = new Set(nameWords(c));
    if (want.filter((w) => have.has(w)).length >= need) return true;
    const spans = joinedSpans(c);
    // Match each wanted word either directly or as a joined adjacent pair
    // (e.g. "storytime" matching "story" + "time"), or two adjacent wanted
    // words matching one compound word ("story" + "time" matching "storytime").
    let hits = 0;
    for (let i = 0; i < want.length; i++) {
      if (spans.has(want[i])) hits++;
      else if (i + 1 < want.length && spans.has(want[i] + want[i + 1])) {
        hits += 2;
        i++;
      }
    }
    return hits >= need;
  });
}

// `want` ({ title, date }), when given, is the listing the page is read
// for. A page with several events gives it the one with its name (on its
// date when there is one), and nothing at all (false) when none has its
// name: never the first event on the page, never just one on the same day.
// Without `want` the first event is read. { excerpt: false } leaves out the
// page's text (`source_excerpt`), which only the "add from a link" form
// shows.
function structured(html, url, timezone, want, { excerpt = true } = {}) {
  const page = scanPage(html);
  const events = eventsIn(page.ld);
  if (!events.length) return null;
  let event = events[0];
  if (want && events.length > 1) {
    const named = events.filter((v) => nameKey(want.title) && nameKey(v.name) === nameKey(want.title));
    event =
      named.find((v) => want.date && wallClock(v.startDate, timezone).date === want.date) || named[0] || null;
    if (!event) return false;
  }
  const e = event,
    start = text(e.startDate),
    end = text(e.endDate),
    from = wallClock(e.startDate, timezone),
    until = wallClock(e.endDate, timezone),
    locations = (Array.isArray(e.location) ? e.location : [e.location]).slice(0, 20),
    loc = placeOf(locations),
    address = loc?.address || {};
  const description = descriptionText(e.description);
  const markup = /lc-event/.test(page.html);
  const $ = markup || excerpt ? cheerio.load(page.html) : null;
  const out = {
    title: text(e.name, 180),
    date: from.date,
    time: from.time,
    end_date: until.date, // only an end the page states
    end_time: until.time,
    all_day: start.length === 10,
    description,
    location: [
      typeof loc?.name === "string" ? loc.name : "",
      typeof address === "string" ? address : address.streetAddress,
      typeof address === "object" ? address.addressLocality : "",
    ]
      .filter((x) => typeof x === "string" && x.trim())
      .map((x) => text(x, 300))
      .join(", "),
    organizer: text(e.organizer?.name, 180),
    url,
    registration_url: "",
    cost: "",
    ages: [],
    tags: [],
    registration: "unknown",
    setting: "unknown",
  };
  const online = onlineURL(locations);
  if (online) out.online_url = online;
  // A status only when the page states one: a page that says nothing about
  // it says nothing (pages.merge never lets it undo a listing's
  // cancellation either).
  const eventStatus = typeof e.eventStatus === "string" ? e.eventStatus : "";
  if (/EventCancell?ed/i.test(eventStatus)) out.status = "canceled";
  else if (/EventPostponed/i.test(eventStatus)) out.status = "postponed";
  else if (/Event(?:Scheduled|Rescheduled|MovedOnline)/i.test(eventStatus)) out.status = "scheduled";
  if (/OnlineEventAttendanceMode/.test(e.eventAttendanceMode || ""))
    out.setting = "online";
  else if (/MixedEventAttendanceMode/.test(e.eventAttendanceMode || ""))
    out.setting = "hybrid"; // in person and online
  const offers = (Array.isArray(e.offers) ? e.offers : [e.offers])
    .slice(0, 20)
    .filter((o) => o && typeof o === "object");
  out.cost = costOf(offers, e.isAccessibleForFree === true || e.isAccessibleForFree === "true");
  const offer = offers.find((o) => o.url);
  if (offer) out.registration_url = safeURL(offer.url);
  if (offers.length && offers.every((o) => /SoldOut/i.test(o.availability || ""))) out.registration = "closed";
  // Values the page only guesses (from its markup or its wording): the
  // listing's stated values always stay, and the event's own words may
  // still replace these (pages.merge, facts.js).
  const derived = [];
  // Extra facts from LibraryCalendar event pages (ages, program types,
  // registration state). Detected by markup, so it works for any library
  // on that platform.
  if (markup && $('[class*="lc-event"]').length) {
    out.ages = $(".lc-event__age-groups a")
      .map((i, el) => $(el).text().trim())
      .get();
    out.tags = $(".lc-event__program-types a,.lc-event__program-type a")
      .map((i, el) => $(el).text().trim())
      .get();
    const room = $(".lc-event__room,.lc-event-room,.lc-event-location-room")
      .text()
      .trim();
    // A room says indoors, but only as a guess from the place: the event's
    // own words ("on Zoom") may still say otherwise (facts.js).
    if (room && out.setting === "unknown") {
      out.setting = "indoors";
      derived.push("setting");
    }
    const reg = $('[class*="registration"], [id*="registration"],.lc-messages')
      .text()
      .replace(/\s+/g, " ");
    // Read from the page's markup and wording: a guess. Registration that is
    // optional ("Register for this event (optional)") is not required.
    const before = out.registration;
    if (/waitlist|waiting list/i.test(reg)) out.registration = "waitlist";
    else if (/registration.*(?:closed|full)|no seats remaining/i.test(reg))
      out.registration = "closed";
    else if (/registration.*(?:opens|begins|will open)/i.test(reg))
      out.registration = "opens-soon";
    else if (/\boptional\b|not (?:required|needed|necessary)|encouraged|recommended|appreciated|suggested/i.test(reg)) {
      if (/\bregist|\bsign[ -]?up|\brsvp/i.test(reg)) out.registration_url = url;
    } else if (/registration.*required|register for this event/i.test(reg))
      out.registration = "required";
    if (out.registration !== before) derived.push("registration");
    if (out.registration !== "unknown" && out.registration !== "drop-in")
      out.registration_url = url;
    const regDates = $('[class*="registration"] time[datetime]')
      .map((i, el) => $(el).attr("datetime"))
      .get();
    if (regDates[0]) out.registration_opens = regDates[0].slice(0, 16);
    if (regDates[1]) out.registration_deadline = regDates[1].slice(0, 16);
    const months = [
      "january",
      "february",
      "march",
      "april",
      "may",
      "june",
      "july",
      "august",
      "september",
      "october",
      "november",
      "december",
    ];
    $(".lc-messages__message").each((i, el) => {
      const message = $(el).text().trim();
      const m = message.match(
        /registration.*?(opens?|begins?|close[sd]?).*?([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})\s*@?\s*(\d{1,2}:\d{2}\s*[ap]m)/i,
      );
      if (m && months.includes(m[2].toLowerCase())) {
        const date =
          m[4] +
          "-" +
          String(months.indexOf(m[2].toLowerCase()) + 1).padStart(2, "0") +
          "-" +
          m[3].padStart(2, "0");
        out[
          /close/i.test(m[1]) ? "registration_deadline" : "registration_opens"
        ] = date + "T" + clock(m[5]);
      }
    });
    const min = reg.match(
      /registrants? ages?\s+(\d{1,2})\s+and\s+(?:above|up|older)/i,
    );
    if (min) {
      out.age_min = +min[1];
      derived.push("age_min");
    }
  }
  // Cost, registration, setting and ages that only the description states
  // are read when events are served (facts.js), with its stricter rules,
  // and shown as read from the description. Here only the page's own age
  // labels are refined by a range the description states.
  const ageLabels = out.ages.join(" ");
  const labelRange = !/grades|teen|adult|everyone|senior/i.test(ageLabels)
    ? ageLabels.match(/\bages?\s+(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})/i)
    : null;
  const stated = out.ages.length ? facts.factsFrom("", description) : {};
  if (stated.age_min != null && stated.age_max != null && out.age_min == null) {
    out.age_min = stated.age_min;
    out.age_max = stated.age_max;
    derived.push("age_min", "age_max"); // read from the wording
  } else if (labelRange && out.age_min == null) {
    out.age_min = +labelRange[1];
    out.age_max = +labelRange[2];
  }
  const welcome = description.match(
    /[^.!?\n]*(?:beginners? welcome|all skill levels|come alone|no membership required|equipment (?:is )?(?:provided|supplied))[^.!?\n]*[.!?]?/gi,
  );
  if (welcome) out.welcoming = welcome.join(" ");
  if (derived.length) out.derived = [...new Set(derived)];
  if (excerpt) {
    const main = $("main,article").first();
    out.source_excerpt = text(textOf(main.length ? cheerio.load(main.html() || "") : $), 1000);
  }
  return out;
}
// Bind the site's User-Agent so every request identifies the calendar.
function create(site) {
  return {
    fetchPage: (url, opts) => fetchPage(url, 0, site.user_agent, opts),
    publicIP,
    plain,
    structured: (html, url, want, opts) => structured(html, url, site.timezone, want, opts),
    summaryOf,
    descriptionText,
    challengeOf,
    namesEvent,
    checkLink,
    linkURL,
  };
}
module.exports = {
  create,
  fetchPage,
  scanPage,
  PARSE_LIMIT,
  publicIP,
  plain,
  structured,
  summaryOf,
  descriptionText,
  challengeOf,
  namesEvent,
  checkLink,
  linkURL,
  costOf,
};
