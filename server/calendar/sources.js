"use strict";
const https = require("node:https");
const dns = require("node:dns").promises;
const net = require("node:net");
const cheerio = require("cheerio");
const { text, safeURL, clock } = require("./lib");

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
async function fetchPage(input, redirects = 0, userAgent = DEFAULT_AGENT) {
  const u = new URL(input);
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    (u.port && u.port !== "443")
  )
    throw new Error("Use a public HTTPS event link.");
  const addresses = await dns.lookup(u.hostname, { all: true });
  if (!addresses.length || addresses.some((a) => !publicIP(a.address)))
    throw new Error("Use a public event website.");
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
              new Error("That page is too large. Add the details manually."),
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
        res.on("error", reject);
      },
    );
    const slow = () =>
      req.destroy(
        new Error(
          "The organizer’s site did not respond. Try again or enter details.",
        ),
      );
    req.setTimeout(20000, slow); // silence
    const deadline = setTimeout(slow, 30000); // the whole page
    req.on("close", () => clearTimeout(deadline));
    req.on("error", reject);
  });
  if ([301, 302, 303, 307, 308].includes(result.status)) {
    if (redirects >= 3)
      throw new Error("Too many redirects. Use the final event link.");
    return fetchPage(
      new URL(result.headers.location, u).href,
      redirects + 1,
      userAgent,
    );
  }
  if (result.status !== 200)
    throw Object.assign(
      new Error(
        "The organizer’s page is unavailable (HTTP " +
          result.status +
          "). Enter the details manually.",
      ),
      { sourceStatus: result.status },
    );
  return { ...result, url: u.href };
}
function plain(html) {
  const $ = cheerio.load(String(html || ""));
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
// Read a schema.org Event (JSON-LD) from a page. Returns null when the page
// has none. Facts that are not on the page stay empty.
// "2026-12-05T19:00:00-05:00" -> date and clock as the organizer wrote them.
// A value in UTC ("...Z") is converted to the site's time zone instead: its
// wall clock is not the local one.
function wallClock(value, timezone) {
  const s = text(value);
  if (/T\d{2}:\d{2}.*Z$/i.test(s) && timezone && !isNaN(Date.parse(s))) {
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
        .formatToParts(new Date(s))
        .map((x) => [x.type, x.value]),
    );
    return {
      date: `${p.year}-${p.month}-${p.day}`,
      time: `${p.hour}:${p.minute}`,
    };
  }
  return { date: s.slice(0, 10), time: clock(s.slice(11, 16)) };
}
function structured(html, url, timezone) {
  const $ = cheerio.load(html);
  let event = null;
  function visit(v) {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach(visit);
    if (
      (Array.isArray(v["@type"]) ? v["@type"] : [v["@type"]]).some((t) =>
        /Event$/.test(t || ""),
      ) &&
      !event
    )
      event = v;
    if (v["@graph"]) visit(v["@graph"]);
  }
  $('script[type="application/ld+json"]').each((i, el) => {
    try {
      visit(JSON.parse($(el).text()));
    } catch {}
  });
  if (!event) return null;
  const e = event,
    start = text(e.startDate),
    end = text(e.endDate),
    from = wallClock(e.startDate, timezone),
    until = wallClock(e.endDate, timezone),
    loc = typeof e.location === "object" ? e.location : { name: e.location },
    address = loc?.address || {};
  const description = plain(e.description);
  const content = plain($("main,article").first().html() || html);
  const out = {
    title: text(e.name, 180),
    date: from.date,
    time: from.time,
    end_date: until.date || from.date,
    end_time: until.time,
    all_day: start.length === 10,
    description,
    location: [
      loc?.name,
      typeof address === "string" ? address : address.streetAddress,
      typeof address === "object" ? address.addressLocality : "",
    ]
      .filter(Boolean)
      .join(", "),
    organizer: text(e.organizer?.name, 180),
    url,
    registration_url: "",
    cost: "",
    ages: [],
    tags: [],
    registration: "unknown",
    setting: "unknown",
    status: "scheduled",
  };
  if (/EventCancelled/i.test(e.eventStatus || "")) out.status = "canceled";
  if (/EventPostponed/i.test(e.eventStatus || "")) out.status = "postponed";
  if (/OnlineEventAttendanceMode/.test(e.eventAttendanceMode || ""))
    out.setting = "online";
  const offer = Array.isArray(e.offers) ? e.offers[0] : e.offers;
  if (e.isAccessibleForFree === true) out.cost = "Free";
  else if (offer && offer.price !== undefined)
    out.cost =
      Number(offer.price) === 0
        ? "Free"
        : `${offer.priceCurrency || "USD"} ${offer.price}`;
  if (offer?.url) out.registration_url = safeURL(offer.url);
  if (/SoldOut/i.test(offer?.availability || "")) out.registration = "closed";
  // Extra facts from LibraryCalendar event pages (ages, program types,
  // registration state). Detected by markup, so it works for any library
  // on that platform.
  if ($('[class*="lc-event"]').length) {
    out.ages = $(".lc-event__age-groups a")
      .map((i, el) => $(el).text().trim())
      .get();
    out.tags = $(".lc-event__program-types a,.lc-event__program-type a")
      .map((i, el) => $(el).text().trim())
      .get();
    const room = $(".lc-event__room,.lc-event-room,.lc-event-location-room")
      .text()
      .trim();
    if (room) out.setting = "indoors";
    const reg = $('[class*="registration"], [id*="registration"],.lc-messages')
      .text()
      .replace(/\s+/g, " ");
    if (/waitlist|waiting list/i.test(reg)) out.registration = "waitlist";
    else if (/registration.*(?:closed|full)|no seats remaining/i.test(reg))
      out.registration = "closed";
    else if (/registration.*(?:opens|begins|will open)/i.test(reg))
      out.registration = "opens-soon";
    else if (/registration.*required|register for this event/i.test(reg))
      out.registration = "required";
    if (
      /no registration (?:is )?(?:required|necessary|needed)|drop[ -]in/i.test(
        description,
      )
    )
      out.registration = "drop-in";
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
    if (min) out.age_min = +min[1];
  }
  if (
    /no registration (?:is )?(?:required|necessary|needed)/i.test(description)
  )
    out.registration = "drop-in";
  if (
    /(?:this (?:event|program|class) is free|free (?:event|program|admission)|free and open to)/i.test(
      description,
    )
  )
    out.cost = "Free";
  const explicitRange = description.match(
    /\bages?\s+(\d{1,2})\s*(?:-|–|to|through)\s*(\d{1,2})\b/i,
  );
  const ageLabels = out.ages.join(" ");
  const labelRange = !/grades|teen|adult|everyone|senior/i.test(ageLabels)
    ? ageLabels.match(/\bages?\s+(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})/i)
    : null;
  if (explicitRange) {
    out.age_min = +explicitRange[1];
    out.age_max = +explicitRange[2];
  } else if (labelRange && out.age_min == null) {
    out.age_min = +labelRange[1];
    out.age_max = +labelRange[2];
  }
  const welcome = description.match(
    /[^.!?\n]*(?:beginners? welcome|all skill levels|come alone|no membership required|equipment (?:is )?(?:provided|supplied))[^.!?\n]*[.!?]?/gi,
  );
  if (welcome) out.welcoming = welcome.join(" ");
  out.source_excerpt = text(content, 1000);
  return out;
}
// Bind the site's User-Agent so every request identifies the calendar.
function create(site) {
  return {
    fetchPage: (url) => fetchPage(url, 0, site.user_agent),
    publicIP,
    plain,
    structured: (html, url) => structured(html, url, site.timezone),
  };
}
module.exports = { create, fetchPage, publicIP, plain, structured };
