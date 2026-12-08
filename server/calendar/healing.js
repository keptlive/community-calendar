"use strict";
// How a source heals, on the server's side: the same numbers as the
// collector's (collectors/healing.py; test/healing.test.cjs keeps the two
// equal).
//
// * A site that asks us to slow down (401, 403, 429 or a bot-check page)
//   is left alone for first_wait_hours (24), then checked ONCE with a
//   normal read. Refused again: twice as long (48 h, 96 h ...) up to
//   longest_wait_days (7). A 429's Retry-After counts when it is longer.
// * After a good check the site comes back lighter, one level per episode:
//   the collector reads the listing every 2x, 4x ... the normal interval
//   (at most once a day); the page reader halves the pages per 15 minutes
//   and per day and doubles the pause, per level (within pages.LIMITS).
// * One level back toward normal after recovery_days (30) without a flag.
// * The site config may make these gentler ("healing"), never rougher.
//
// This module also words a source's health for visitors and the operator:
// plain words, never more than "the site asked us to slow down".

const HOUR = 3600000,
  DAY = 24 * HOUR;
const DEFAULTS = Object.freeze({ first_wait_hours: 24, longest_wait_days: 7, recovery_days: 30 });
// [lowest, highest]: the lowest is the default.
const LIMITS = Object.freeze({
  first_wait_hours: Object.freeze([24, 168]),
  longest_wait_days: Object.freeze([7, 60]),
  recovery_days: Object.freeze([30, 365]),
});
const EVERY_HOURS = 6; // the collector's normal interval
const EVERY_LIMITS = Object.freeze([1, 168]);
const SLOWEST_HOURS = 24;
const ATTENTION_DAYS = 3;
const PAGE_LEVELS = 2; // the page reader: at most a quarter of its pace
const PACE_FLOOR = Object.freeze({ pages: 1, per_day: 10, pause: 600 }); // pages.LIMITS ends

// The site config's "healing": { value, problems }. A value outside the
// limits moves to the nearest end; an unknown name is ignored.
function settings(raw) {
  const value = { ...DEFAULTS },
    problems = [];
  if (raw === undefined || raw === null) return { value, problems };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    problems.push('"healing" must be an object such as {"first_wait_hours": 24, "longest_wait_days": 7, "recovery_days": 30}; the defaults are used.');
    return { value, problems };
  }
  for (const [name, n] of Object.entries(raw)) {
    if (name.startsWith("_")) continue;
    if (!LIMITS[name]) {
      problems.push(`"healing" has an unknown setting "${name}". Known: ${Object.keys(LIMITS).join(", ")}.`);
      continue;
    }
    const [low, high] = LIMITS[name];
    if (typeof n !== "number" || !Number.isFinite(n)) {
      problems.push(`"healing" "${name}" must be a number from ${low} to ${high}; the default is used.`);
      continue;
    }
    if (n < low || n > high)
      problems.push(`"healing" "${name}" must be from ${low} to ${high} (never shorter than the default); the nearest allowed value is used.`);
    value[name] = Math.min(high, Math.max(low, n));
  }
  return { value, problems };
}

function everyHours(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return EVERY_HOURS;
  return Math.min(EVERY_LIMITS[1], Math.max(EVERY_LIMITS[0], n));
}
const maxLevel = (every) => (every >= SLOWEST_HOURS ? 0 : Math.ceil(Math.log2(SLOWEST_HOURS / every)));
const intervalHours = (level, every) =>
  Math.min(every * 2 ** Math.max(0, Math.trunc(level) || 0), Math.max(every, SLOWEST_HOURS));

// How long to wait before the check after the count-th refusal in a row,
// in ms. retryAfter: the site's Retry-After, in ms.
function waitMs(count, heal = DEFAULTS, retryAfter = null) {
  const ceiling = Math.max(heal.longest_wait_days * 24, heal.first_wait_hours) * HOUR;
  let wait = Math.min(ceiling, heal.first_wait_hours * HOUR * 2 ** Math.max(0, (Math.trunc(count) || 1) - 1));
  if (Number.isFinite(retryAfter) && retryAfter > wait) wait = Math.min(ceiling, retryAfter);
  return wait;
}

// The page reader's pace, `level` steps lighter: half the pages per 15
// minutes and per day, twice the pause, per level, within pages.LIMITS.
function lighter(pace, level) {
  const l = Math.min(PAGE_LEVELS, Math.max(0, Math.trunc(level) || 0));
  if (!pace || !l) return pace;
  const f = 2 ** l;
  return {
    ...pace,
    pages: Math.max(PACE_FLOOR.pages, Math.floor(pace.pages / f)),
    per_day: Math.max(Math.min(PACE_FLOOR.per_day, pace.per_day), Math.floor(pace.per_day / f)),
    pause: Math.min(PACE_FLOOR.pause, Math.max(pace.pause, pace.pause * f)),
  };
}

// One level back toward normal after recovery_days without a flag.
// `entry`: { level, since, last_flag_at } (ISO times). Changed in place;
// true when it changed.
function stepBack(entry, now, heal = DEFAULTS) {
  if (!entry || !(entry.level > 0)) return false;
  const times = [Date.parse(entry.last_flag_at), Date.parse(entry.since)].filter(Number.isFinite);
  const latest = times.length ? Math.max(...times) : now;
  if (now - latest < heal.recovery_days * DAY) return false;
  entry.level -= 1;
  entry.since = new Date(now).toISOString();
  entry.stepped_back_at = entry.since;
  return true;
}

// -- health, in plain words ----------------------------------------------

const when = (iso, timeZone) => {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  return new Date(t).toLocaleString("en-US", {
    timeZone: timeZone || "UTC",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
};
const everyWords = (h) => (h % 24 === 0 ? (h === 24 ? "once a day" : `every ${h / 24} days`) : `every ${h} hours`);

// An open flag in a collector status: { next_try_at, since, count } or
// null. A status from before flags were kept (held after a refusal)
// counts as a first refusal at its last attempt.
function openFlag(s, heal = DEFAULTS) {
  if (!s || typeof s !== "object") return null;
  if (s.flag && typeof s.flag === "object" && Number.isFinite(Date.parse(s.flag.next_try_at))) return s.flag;
  const refused = (Array.isArray(s.http_statuses) ? s.http_statuses : []).map(Number).find((n) => [401, 403, 429].includes(n));
  if (s.status === "held" && refused && !s.flag_closed_at) {
    const at = Date.parse(s.attempted_at);
    const since = Number.isFinite(at) ? at : Date.now();
    return {
      count: 1,
      since: new Date(since).toISOString(),
      next_try_at: new Date(since + waitMs(1, heal)).toISOString(),
      http_status: refused,
      from_older_status: true,
    };
  }
  return null;
}

// A source's health from the collector's status:
//   { state, text, since?, until?, every_hours?, normal_every_hours? }
// state: "healthy" | "waiting" (the site asked us to slow down) |
// "lighter" (back, on a lighter schedule) | "retrying" (the last reads gave
// nothing usable, for less than ATTENTION_DAYS) | "needs-attention" |
// "manual" (not collected automatically) | "unknown" (no status yet).
function health(s, { now = Date.now(), every = EVERY_HOURS, heal = DEFAULTS, timeZone } = {}) {
  if (!s || typeof s !== "object") return { state: "unknown", text: "Not checked yet." };
  if (s.status === "manual-refresh-required")
    return { state: "manual", text: "Not collected automatically: listings come from the organizer." };
  const flag = openFlag(s, heal);
  if (flag)
    return {
      state: "waiting",
      text: `Paused: the site asked us to slow down. We check once more around ${when(flag.next_try_at, timeZone)}. Listings on hand stay.`,
      since: flag.since || null,
      until: flag.next_try_at,
    };
  if (s.status === "failed") {
    if (s.needs_attention_since) {
      const since = s.trouble_since || s.needs_attention_since;
      return {
        state: "needs-attention",
        text:
          s.trouble === "unreachable"
            ? `Needs attention: the site has not answered since ${when(since, timeZone)}. Listings on hand stay.`
            : `Needs attention: the listing has not been readable since ${when(since, timeZone)} (the page may have changed). Listings on hand stay.`,
        since,
      };
    }
    return {
      state: "retrying",
      text: "The last read did not work. Listings on hand stay; it is read again on its usual schedule.",
      since: s.trouble_since || s.attempted_at || null,
    };
  }
  const level = Math.max(0, Math.trunc(s.pace?.level) || 0);
  const listed = s.status === "ok" && s.listed === 0 ? " Nothing listed right now." : "";
  if (level > 0) {
    const hours = intervalHours(level, every);
    if (hours > every) {
      const times = [Date.parse(s.pace.last_flag_at), Date.parse(s.pace.since)].filter(Number.isFinite);
      const normal = times.length ? new Date(Math.max(...times) + heal.recovery_days * DAY).toISOString() : null;
      return {
        state: "lighter",
        text: `Refreshing ${everyWords(hours)} instead of ${everyWords(every)}, since the site asked us to slow down.${listed}`,
        since: s.pace.since || null,
        every_hours: hours,
        normal_every_hours: every,
        ...(normal ? { normal_from: normal } : {}),
      };
    }
  }
  if (s.status === "held")
    return { state: "retrying", text: "Refresh paused. Listings on hand stay.", since: s.attempted_at || null };
  return { state: "healthy", text: `Refreshing automatically.${listed}` };
}

// The page reader's hold on a family, in plain words.
function pagesHealth(hold, level, { timeZone, now = Date.now() } = {}) {
  if (hold)
    return {
      state: "waiting",
      text:
        hold.until > now
          ? `Event pages paused: the site asked us to slow down. We check once more around ${when(new Date(hold.until).toISOString(), timeZone)}.`
          : "Event pages paused: the site asked us to slow down. We check once more soon.",
      until: new Date(hold.until).toISOString(),
      since: hold.since || hold.at || null,
    };
  if (level > 0)
    return { state: "lighter", text: `Event pages are read at ${level > 1 ? "a quarter" : "half"} the usual pace, since the site asked us to slow down.` };
  return null;
}

module.exports = {
  DEFAULTS,
  LIMITS,
  EVERY_HOURS,
  EVERY_LIMITS,
  SLOWEST_HOURS,
  ATTENTION_DAYS,
  PAGE_LEVELS,
  settings,
  everyHours,
  maxLevel,
  intervalHours,
  waitMs,
  lighter,
  stepBack,
  openFlag,
  health,
  pagesHealth,
};
