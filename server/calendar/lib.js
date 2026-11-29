"use strict";
// Dates, validation, filtering and calendar-file output.
// Pure helpers are exported directly; create(site) adds the functions that
// depend on the site's time zone, name and locality rules.
const crypto = require("node:crypto");
const text = (v, n = 4000) =>
  String(v ?? "")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
    .trim()
    .slice(0, n);
const hash = (v) => crypto.createHash("sha256").update(String(v)).digest("hex");
const id = () => crypto.randomBytes(16).toString("hex");
function dateOnly(v) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(v || "") &&
    !isNaN(Date.parse(v)) &&
    new Date(v).toISOString().slice(0, 10) === v
  );
}
function addDays(d, n) {
  const t = new Date(d + "T12:00:00Z");
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
function clock(v) {
  if (!v) return "";
  const m = String(v)
    .trim()
    .match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i);
  if (!m) return "";
  let h = +m[1],
    mm = +m[2];
  if (mm > 59 || (m[3] ? h < 1 || h > 12 : h > 23)) return "";
  if (m[3]) h = (h % 12) + (/pm/i.test(m[3]) ? 12 : 0);
  return String(h).padStart(2, "0") + ":" + String(mm).padStart(2, "0");
}
function safeURL(v) {
  try {
    const u = new URL(v);
    return ["https:", "http:"].includes(u.protocol) &&
      !u.username &&
      !u.password
      ? u.href
      : "";
  } catch {
    return "";
  }
}
function matches(e, q = {}) {
  const get = (k) => (q instanceof URLSearchParams ? q.get(k) : q[k]);
  if (get("schooldates") === "0" && e.category === "schools") return false;
  const from = get("from"),
    to = get("to"),
    term = String(get("q") || "").toLowerCase();
  if ((from && e.date < from) || (to && e.date > to)) return false;
  if (
    get("nearby") !== "1" &&
    get("nearby") !== true &&
    e.locality === "nearby"
  )
    return false;
  if (get("category") && e.category !== get("category")) return false;
  if (get("source") && e.source_key !== get("source")) return false;
  if (
    term &&
    !`${e.title} ${e.description} ${e.location} ${e.source} ${(e.tags || []).join(" ")}`
      .toLowerCase()
      .includes(term)
  )
    return false;
  if (get("free") && !/^(free|\$?0(?:\.00)?)(?:\s|$)/i.test(e.cost || ""))
    return false;
  if (
    get("free") &&
    /(?:[$€£]\s*(?:[1-9]\d*|0\.\d*[1-9])|\b(?:USD|EUR|GBP)\s*[1-9]|\b[1-9]\d*(?:\.\d+)?\s*(?:dollars?|euros?|pounds?))/i.test(
      e.cost || "",
    )
  )
    return false;
  if (get("indoors") && e.setting !== "indoors") return false;
  if (get("dropin") && e.registration !== "drop-in") return false;
  const ages = (e.ages || []).join(" ").toLowerCase();
  if (
    get("kids") &&
    !/kids|children|family|everyone|all ages|tween|grades/.test(ages) &&
    !(e.age_min !== null && e.age_min !== undefined && e.age_min < 13)
  )
    return false;
  if (
    get("adults") &&
    !/adult|senior|everyone|all ages/.test(ages) &&
    !(
      (e.age_max !== null && e.age_max !== undefined && e.age_max >= 18) ||
      (e.age_min != null && e.age_min >= 18)
    )
  )
    return false;
  if (get("age") !== null && get("age") !== undefined && get("age") !== "") {
    const age = +get("age");
    if (
      e.age_min == null &&
      e.age_max == null &&
      !/everyone|all ages/.test(ages)
    )
      return false;
    if (
      (e.age_min != null && age < e.age_min) ||
      (e.age_max != null && age > e.age_max)
    )
      return false;
  }
  if (get("newcomer") && !e.welcoming) return false;
  if (
    get("topic") &&
    !`${e.title} ${e.description} ${e.agenda || ""}`
      .toLowerCase()
      .includes(String(get("topic")).toLowerCase())
  )
    return false;
  return true;
}
function escICS(v) {
  return text(v, 12000)
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}
function fold(line) {
  let result = "",
    chunk = "";
  for (const c of line) {
    if (Buffer.byteLength(chunk + c) > 73) {
      result += chunk + "\r\n ";
      chunk = "";
    }
    chunk += c;
  }
  return result + chunk;
}
function stamp(d) {
  return new Date(d)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z/, "Z");
}

function create(site) {
  const TZ = site.timezone;
  // "nearby" stays nearby, the home key (or the alias "local") stays home.
  // Anything else is decided by the optional patterns in the site config.
  function locality(e) {
    const home = site.locality.home_key;
    if (e.locality === "nearby") return "nearby";
    if (e.locality === home || e.locality === "local") return home;
    const where = e.location || "";
    return site.nearbyPattern?.test(where) && !site.homePattern?.test(where)
      ? "nearby"
      : home;
  }
  // Building a formatter is slow and these are used for every event, so
  // each is built once.
  const dayFormat = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const wallFormat = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  function day(now = new Date()) {
    return dayFormat.format(now);
  }
  function instant(date, time = "00:00") {
    if (!dateOnly(date) || !clock(time))
      throw new Error("Enter a valid date and time.");
    const target = Date.parse(date + "T" + clock(time) + ":00Z");
    let ms = target;
    for (let i = 0; i < 4; i++) {
      const parts = Object.fromEntries(
        wallFormat.formatToParts(new Date(ms)).map((x) => [x.type, x.value]),
      );
      const wall = Date.parse(
        `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`,
      );
      if (wall === target) return new Date(ms);
      ms += target - wall;
    }
    throw new Error(
      "That local time does not exist because the clocks change. Choose another time.",
    );
  }
  // A clock time that does not exist on that date (the hour skipped when
  // clocks go forward) is treated as not provided. Only the small hours can
  // be affected, so only those are checked.
  function real(date, time) {
    if (!time || time >= "04:00") return time;
    try {
      instant(date, time);
      return time;
    } catch {
      return "";
    }
  }
  // Links from any source are kept only when they are plain web addresses.
  function links(e) {
    const out = {};
    for (const k of ["registration_url", "watch_url", "reporting_url"])
      if (k in e) out[k] = safeURL(e[k]);
    return out;
  }
  // Registration dates are "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM". Anything else
  // is dropped rather than shown or turned into a reminder.
  function registrationDates(e) {
    const out = {};
    for (const k of ["registration_opens", "registration_deadline"])
      if (k in e) {
        const v = String(e[k] || "");
        const ok =
          /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(v) &&
          dateOnly(v.slice(0, 10)) &&
          (v.length === 10 || clock(v.slice(11)) === v.slice(11));
        out[k] = ok
          ? v.length === 10
            ? v
            : real(v.slice(0, 10), v.slice(11))
              ? v
              : v.slice(0, 10)
          : "";
      }
    return out;
  }
  function normalize(e) {
    const t = dateOnly(e.date) ? real(e.date, clock(e.time)) : clock(e.time),
      et = clock(e.end_time);
    return {
      ...e,
      id: String(
        e.id || hash([e.source, e.url, e.date, e.title].join("|")).slice(0, 20),
      ),
      title: text(e.title, 180),
      description: text(e.description),
      date: e.date,
      time: t,
      end_time: et,
      end_date: dateOnly(e.end_date)
        ? e.end_date
        : t && et && et < t
          ? addDays(e.date, 1)
          : e.date,
      location: text(e.location, 350),
      source: text(e.source, 160),
      source_key: text(e.source_key, 80),
      url: safeURL(
        String(e.url || "").startsWith("/") && site.relative_url_base
          ? site.relative_url_base + e.url
          : e.url,
      ),
      category: ["events", "schools", "government"].includes(e.category)
        ? e.category
        : "events",
      locality: locality(e),
      ages: Array.isArray(e.ages)
        ? e.ages.map((v) => text(v, 70))
        : e.audience
          ? [text(e.audience, 160)]
          : [],
      tags: Array.isArray(e.tags) ? e.tags.map((v) => text(v, 80)) : [],
      status: ["scheduled", "canceled", "postponed"].includes(e.status)
        ? e.status
        : "scheduled",
      registration: e.registration || "unknown",
      ...links(e),
      ...registrationDates(e),
      setting: e.setting || "unknown",
      cost: text(e.cost, 250),
      all_day: e.all_day === true,
      time_unknown: !t && !e.all_day,
      timezone: TZ,
    };
  }
  function validate(input) {
    const e = normalize(input);
    if (e.all_day) {
      e.time = "";
      e.end_time = "";
    }
    if (e.title.length < 3)
      throw new Error("Give the event a title (at least 3 characters).");
    if (!dateOnly(e.date)) throw new Error("Choose the event date.");
    if (!e.location)
      throw new Error("Add a venue, address, or an online meeting location.");
    if (!e.all_day && !clock(input.time))
      throw new Error("Add a start time or select All day.");
    if (e.time) instant(e.date, e.time);
    if (e.end_date < e.date)
      throw new Error("The end date must follow the start date.");
    if (input.end_time && !clock(input.end_time))
      throw new Error("Enter a valid end time.");
    if (
      e.end_time &&
      instant(e.end_date, e.end_time) <= instant(e.date, e.time || "00:00")
    )
      throw new Error("The end must be after the start.");
    if (
      ![
        "unknown",
        "drop-in",
        "required",
        "opens-soon",
        "waitlist",
        "closed",
      ].includes(e.registration)
    )
      throw new Error("Choose a registration status.");
    if (
      !["unknown", "indoors", "outdoors", "online", "mixed"].includes(e.setting)
    )
      throw new Error("Choose an indoor/outdoor setting.");
    const allowed = [
      "title",
      "description",
      "date",
      "time",
      "end_date",
      "end_time",
      "location",
      "url",
      "category",
      "locality",
      "ages",
      "tags",
      "status",
      "registration",
      "setting",
      "cost",
      "all_day",
      "time_unknown",
      "timezone",
    ];
    const out = Object.fromEntries(allowed.map((k) => [k, e[k]]));
    for (const k of [
      "accessibility",
      "parking",
      "rain_plan",
      "welcoming",
      "agenda",
      "attendance",
      "comment_instructions",
      "organizer",
    ])
      out[k] = text(input[k], 1500);
    for (const k of ["registration_url", "watch_url", "reporting_url"])
      out[k] = safeURL(input[k]);
    for (const k of ["registration_opens", "registration_deadline"]) {
      out[k] = "";
      if (input[k]) {
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input[k]))
          throw new Error("Use a date and time for registration reminders.");
        instant(input[k].slice(0, 10), input[k].slice(11));
        out[k] = input[k];
      }
    }
    if (
      out.registration_opens &&
      out.registration_deadline &&
      out.registration_deadline < out.registration_opens
    )
      throw new Error("The registration deadline must follow the opening.");
    for (const k of ["age_min", "age_max"])
      out[k] = input[k] !== "" && input[k] != null ? Number(input[k]) : null;
    if (
      [out.age_min, out.age_max].some(
        (v) => v !== null && (!Number.isInteger(v) || v < 0 || v > 120),
      )
    )
      throw new Error("Use whole ages between 0 and 120.");
    if (
      out.age_min !== null &&
      out.age_max !== null &&
      out.age_max < out.age_min
    )
      throw new Error("Maximum age must be at least the minimum age.");
    return out;
  }
  function span(e, kind) {
    if (kind === "registration") {
      const v = e.registration_deadline || e.registration_opens;
      if (!v) throw new Error("No registration date has been provided.");
      if (v.length === 10)
        // A date with no clock: an all-day reminder on that date.
        return {
          start: v.replace(/-/g, ""),
          end: addDays(v, 1).replace(/-/g, ""),
          date: true,
        };
      const start = instant(v.slice(0, 10), v.slice(11, 16));
      return {
        start: stamp(start),
        end: stamp(+start + 15 * 60000),
        date: false,
      };
    }
    if (!e.time)
      return {
        start: e.date.replace(/-/g, ""),
        end: addDays(e.end_date || e.date, 1).replace(/-/g, ""),
        date: true,
      };
    const start = instant(e.date, e.time),
      end = e.end_time ? instant(e.end_date || e.date, e.end_time) : null;
    return { start: stamp(start), end: end ? stamp(end) : null, date: false };
  }
  function ics(events, base, kind = "event") {
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//" + escICS(site.name) + "//Community Calendar//EN",
      "CALSCALE:GREGORIAN",
      "X-WR-CALNAME:" + escICS(site.name),
      "X-WR-TIMEZONE:" + TZ,
    ];
    for (const e of events) {
      let s;
      try {
        s = span(e, kind);
      } catch {
        if (events.length === 1)
          throw new Error(
            kind === "registration"
              ? "No registration date has been provided."
              : "This event's time cannot be put in a calendar file.",
          );
        continue; // leave one unusable event out of a feed
      }
      const url = base + "/calendar?event=" + encodeURIComponent(e.id);
      lines.push(
        "BEGIN:VEVENT",
        "UID:" +
          escICS(e.id) +
          (kind === "registration" ? "-registration" : "") +
          "@" +
          site.host,
        "DTSTAMP:" + stamp(e.updated_at || e.checked_at || new Date()),
        "SEQUENCE:" + Number(e.sequence || 0),
        "DTSTART" + (s.date ? ";VALUE=DATE" : "") + ":" + s.start,
      );
      if (s.end)
        lines.push("DTEND" + (s.date ? ";VALUE=DATE" : "") + ":" + s.end);
      lines.push(
        "SUMMARY:" +
          escICS(
            (kind === "registration"
              ? e.registration_deadline
                ? "Registration deadline: "
                : "Registration opens: "
              : "") + e.title,
          ),
        "LOCATION:" + escICS(e.location),
        "DESCRIPTION:" +
          escICS(
            [
              e.description,
              e.time_unknown
                ? "Start time not provided; check with the organizer."
                : "",
              e.cost ? "Cost: " + e.cost : "",
              e.registration_url ? "Registration: " + e.registration_url : "",
              e.url ? "Organizer: " + e.url : "",
              url,
            ]
              .filter(Boolean)
              .join("\n\n"),
          ),
        "URL:" + url,
        "STATUS:" +
          (e.status === "canceled"
            ? "CANCELLED"
            : e.status === "postponed"
              ? "TENTATIVE"
              : "CONFIRMED"),
      );
      if (kind === "registration")
        lines.push(
          "BEGIN:VALARM",
          "TRIGGER:-PT1H",
          "ACTION:DISPLAY",
          "DESCRIPTION:Registration reminder",
          "END:VALARM",
        );
      lines.push("END:VEVENT");
    }
    return lines.concat("END:VCALENDAR").map(fold).join("\r\n") + "\r\n";
  }
  function google(e, base, kind = "event") {
    const s = span(e, kind);
    const p = new URLSearchParams({
      action: "TEMPLATE",
      text:
        (e.status === "canceled"
          ? "Canceled: "
          : e.status === "postponed"
            ? "Postponed: "
            : "") +
        (kind === "registration" ? "Registration: " : "") +
        e.title,
      dates: s.start + "/" + (s.end || s.start),
      ctz: TZ,
      location: e.location,
      details: [
        e.description,
        e.time_unknown ? "Time not provided. Confirm with organizer." : "",
        e.registration_url,
        base + "/calendar?event=" + e.id,
      ]
        .filter(Boolean)
        .join("\n\n"),
    });
    return "https://calendar.google.com/calendar/render?" + p;
  }
  return {
    ...pure,
    TZ,
    day,
    instant,
    normalize,
    validate,
    ics,
    google,
    span,
  };
}

const pure = { text, hash, id, dateOnly, addDays, clock, safeURL, matches };
module.exports = { ...pure, create };
