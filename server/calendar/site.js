"use strict";
// Site configuration: everything that makes one deployment different from
// another (name, URL, time zone, wording). See docs/configuration.md.
const fs = require("node:fs");
const path = require("node:path");
const search = require("../../web/calendar/search.js");
const tags = require("./tags");
const meaning = require("./meaning");
const healing = require("./healing");
const page = require("./page");

const ROOT = path.resolve(__dirname, "../..");

const DEFAULTS = {
  // Shown in the page title, masthead, feeds and emails.
  name: "Community Calendar",
  // Short place name used in phrases like "Your Riverton weekend". Optional.
  short_name: "",
  tagline: "Local events. Familiar faces.",
  // Small line above the headline, e.g. "RIVERTON & OUR NEIGHBORS". Optional.
  region_label: "",
  // Public origin with no trailing slash. Used in links, feeds and emails.
  base_url: "http://localhost:4873",
  // Where the calendar page is, when it is not /calendar: one part, such as
  // "/events". For the standalone server.
  page_path: "",
  // Title, description and preview image of the calendar page in search
  // results and shared links. Empty: written from the name.
  page_title: "",
  page_description: "",
  og_image: "",
  // Plain links to the coming events in the page, each event's details in
  // its own page, /events-sitemap.xml, and 404 for an event that is gone.
  event_links: false,
  // Wording, colours, masthead and footer of the page. See
  // docs/configuration.md, "The page", and server/calendar/page.js.
  page: null,
  // IANA time zone for every date and time on the site.
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  // Wording for the time zone, e.g. "Eastern Time". Derived when empty.
  timezone_label: "",
  locality: {
    // Value stored on events that happen in the home area. Change only to
    // stay compatible with data that already uses another value.
    home_key: "local",
    home_label: "In town",
    // Optional regular expressions (case-insensitive) used when a source
    // gives no locality: a location matching nearby_match and not
    // home_match is filed under "nearby".
    home_match: "",
    nearby_match: "",
    // The nearby towns by name, e.g. ["Lakeside", "Maple Hollow"]: the
    // page says which of them the hidden nearby events are in ("12 more
    // from Lakeside and Maple Hollow"). Optional.
    nearby_towns: [],
  },
  // The categories events are filed under, in the order the page shows
  // them: [{ "key": "sports", "label": "School sports", "color": "#b4541c",
  // "contrast": "#7a3209" }, ...]. Absent: the shipped four (CATEGORIES
  // below). An event of any other category is filed under "events", which
  // is always one. See docs/configuration.md, "Categories".
  categories: null,
  // Where the masthead brand and "account" button lead.
  home_url: "/",
  // Masthead navigation: [{ "label": "Topics", "href": "/" }, ...]
  nav: [],
  // Footer links: [{ "label": "Privacy", "href": "/privacy" }, ...]
  footer_links: [],
  // Optional link under the filters, e.g. a page that takes source suggestions.
  suggest_source_url: "",
  signin: {
    // Where people sign in. The page must store the account in localStorage
    // under storage_key as {"accountId": "<token>"} (same origin).
    url: "",
    label: "Sign in",
    storage_key: "calendar-account",
  },
  // Browser storage key for a visitor's saved plan. Change only to keep
  // plans saved under an older key.
  plan_storage_key: "calendar-plan",
  // Prefix for source links that start with "/". Empty drops such links.
  relative_url_base: "",
  // Sent with every request the calendar makes to an organizer's site.
  user_agent: "",
  // The photo and link reader on the "Add an event" form.
  photo_enabled: true,
  // Topic tags read from event descriptions: words added to the built-in
  // topics, topics of the site's own, phrases that do not count. See
  // docs/descriptions.md. Checked by tags.settings().
  tags: null,
  // Member accounts, email and phone notifications from the community-notify
  // module, for the standalone server. Absent: invite links only. The value
  // is handed to createNotify() as its options; see docs/host-integration.md.
  notify: null,
  // UI feature flag for integrated alerts, digest & follow controls.
  // null (default): follows whether a notification engine (community-notify or
  // host notify()) is active. false: hides notification UI. true or an object
  // { enabled, client_url, account_url, push, email }: turns full UI on.
  notifications: null,
  // Optional server-cached National Weather Service forecast for the 7-day
  // week strip: { "lat": 41.2084, "lon": -73.8912 }. Off when absent.
  weather: null,
  // How the search box reads questions: weekend, week start, times of day,
  // holidays, synonyms, suggestions. See docs/search.md. Checked by
  // search.settings(); a bad value falls back to its default with a warning.
  search: null,
  // Closest in meaning: when a question's strict answer is empty, events
  // nearest in meaning, shown apart. Off unless `embedder` names the site's
  // own embedding service. See docs/meaning.md. Checked by
  // meaning.checkSettings().
  meaning: null,
  // How the collector and the page reader heal after a site asks them to
  // slow down: { "first_wait_hours": 24, "longest_wait_days": 7,
  // "recovery_days": 30 }. Gentler only: each value can be made longer,
  // never shorter (docs/configuration.md, "Healing"). Checked by
  // healing.settings().
  healing: null,
};

function isObject(v) {
  return v && typeof v === "object" && !Array.isArray(v);
}

function merge(base, extra) {
  const out = { ...base };
  for (const [key, value] of Object.entries(extra || {})) {
    if (!(key in base)) continue; // unknown keys are ignored, not trusted
    out[key] =
      isObject(base[key]) && isObject(value) ? merge(base[key], value) : value;
  }
  return out;
}

function timezoneLabel(timezone) {
  try {
    return (
      new Intl.DateTimeFormat("en-US", {
        timeZone: timezone,
        timeZoneName: "longGeneric",
      })
        .formatToParts(new Date())
        .find((p) => p.type === "timeZoneName")?.value || timezone
    );
  } catch {
    return timezone;
  }
}

function links(list) {
  return (Array.isArray(list) ? list : [])
    .filter((l) => isObject(l) && l.label && l.href)
    .map((l) => ({ label: String(l.label), href: String(l.href) }))
    .slice(0, 12);
}

function pattern(source, name) {
  if (!source) return null;
  try {
    return new RegExp(source, "i");
  } catch {
    throw new Error(`Site config: locality.${name} is not a valid pattern.`);
  }
}

// Start-up warnings about search, each once: the server reads its site
// settings more than once as it starts.
const said = new Set();
function warnOnce(line) {
  if (said.has(line)) return;
  said.add(line);
  console.warn(line);
}

// The "search" section: how the search box reads questions (docs/search.md).
// A bad value falls back to its default; each problem is one sentence for
// the start-up message.
function checkSearch(raw) {
  const problems = [];
  const bad = (k, want) =>
    problems.push(`search.${k} should be ${want}; using the default.`);
  const minutes = (t) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(t));
    return m && +m[2] < 60 && +m[1] * 60 + +m[2] <= 1440
      ? +m[1] * 60 + +m[2]
      : NaN;
  };
  const clock = (n) =>
    String(Math.floor(n / 60)).padStart(2, "0") +
    ":" +
    String(n % 60).padStart(2, "0");
  const title = (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  const days = [
    "sunday",
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
  ];
  let r = raw;
  if (r != null && !isObject(r)) {
    problems.push("search should be an object; using the defaults.");
    r = {};
  }
  r = r || {};
  const has = (o, k) => Object.hasOwn(o, k);
  // Search topics that are on (docs/search-topics.md): a list of names;
  // without it, the shipped ones. A site's own topic named here
  // (web/calendar/site-topics/<name>.js) is loaded now, and the page is
  // told to load the same files (topic_files), so the server and the page
  // have the same topics. A file that cannot be loaded is left out; one of
  // a shipped topic's name leaves the shipped topic on in its place.
  let list = null,
    files = [];
  if (has(r, "topics")) {
    if (!Array.isArray(r.topics))
      bad("topics", 'a list of topic names, such as ["school-calendar", "school-sports"]');
    else {
      const site = search.loadSiteTopics
        ? search.loadSiteTopics(r.topics)
        : { files: [], problems: [] };
      files = site.files;
      const failed = new Map(site.problems.map((p) => [p.name, p.message]));
      const shipped = (name) => search.topics().includes(name);
      let dropped = false;
      list = [];
      for (const name of r.topics) {
        if (typeof name !== "string") {
          problems.push(`search.topics: ${JSON.stringify(name)} is not a topic name; ignored.`);
          dropped = true;
        } else if (failed.has(name)) {
          dropped = true;
          if (!shipped(name)) problems.push(`search.topics: ${failed.get(name)}; ignored.`);
          else {
            problems.push(`search.topics: ${failed.get(name)}; the shipped topic ${name} is used instead.`);
            if (!list.includes(name)) list.push(name);
          }
        } else if (!files.includes(`site-topics/${name}.js`) && !shipped(name)) {
          problems.push(
            `search.topics: ${JSON.stringify(name)} is not a search topic (no web/calendar/topics/${name}.js or site-topics/${name}.js); ignored.`,
          );
          dropped = true;
        } else if (!list.includes(name)) list.push(name);
      }
      // The list could not be taken as it is (or two topics in it share a
      // name, and the later is off: the search topic warning says which):
      // what is on and off now.
      const on = search.topicsFor({ topics: list });
      if (dropped || on.length < list.length) {
        const off = [...new Set([...search.topics(), ...list])].filter((n) => !on.includes(n));
        problems.push(`search.topics: on: ${on.join(", ") || "none"}; off: ${off.join(", ") || "none"}.`);
      }
    }
  }
  // The defaults of the core and of the topics that are on: the page is not
  // sent the settings of a topic that is off.
  const D = search.defaultsFor(list === null ? {} : { topics: list }),
    v = JSON.parse(JSON.stringify(D));
  const off = (k) => !has(D, k) && search.ownerOf(k) !== null;
  // topic_files is the server's to say (a settings object checked before
  // has it already).
  if (has(r, "topic_files") && JSON.stringify(r.topic_files) !== JSON.stringify(files))
    problems.push("search.topic_files is set by the server from search.topics; ignored.");
  // (tags is the server's to say too: the site's own tag words, from its
  // "tags" section; see loadSite.)
  for (const k of Object.keys(r))
    if (k === "topics" || k === "topic_files" || k === "tags" || k === "narrower") continue;
    else if (off(k))
      problems.push(
        `search.${k} is a setting of the search topic ${search.ownerOf(k)}, which is off; ignored.`,
      );
    else if (!has(D, k)) problems.push(`search.${k} is not a setting; ignored.`);
  // The settings checked here, each by its own rule (run in this order
  // below, for the settings given that are in effect).
  const check = {};
  check.weekend_starts = () => {
    // "Friday HH:MM", "Friday" (all day) or "Saturday".
    const m =
      /^\s*(friday)(?:\s+(\d{1,2}:\d{2}))?\s*$|^\s*(saturday)\s*$/i.exec(
        String(r.weekend_starts),
      );
    if (m && (!m[2] || minutes(m[2]) < 1440))
      v.weekend_starts =
        title(m[1] || m[3]) + (m[2] ? " " + clock(minutes(m[2])) : "");
    else bad("weekend_starts", '"Friday 17:00", "Friday" or "Saturday"');
  };
  check.week_starts = () => {
    const d = days.indexOf(String(r.week_starts).trim().toLowerCase());
    if (d >= 0) v.week_starts = title(days[d]);
    else bad("week_starts", 'a weekday such as "Monday"');
  };
  check.next_weekday = () => {
    if (["following-week", "nearest"].includes(r.next_weekday))
      v.next_weekday = r.next_weekday;
    else bad("next_weekday", '"following-week" or "nearest"');
  };
  check.times_of_day = () => {
    if (!isObject(r.times_of_day)) bad("times_of_day", "an object");
    else
      for (const [k, val] of Object.entries(r.times_of_day)) {
        const m = /^\s*(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\s*$/.exec(
          String(val),
        );
        if (!has(D.times_of_day, k))
          problems.push(
            `search.times_of_day.${k} is not a time of day; ignored.`,
          );
        else if (m && minutes(m[1]) < minutes(m[2]))
          v.times_of_day[k] = clock(minutes(m[1])) + "-" + clock(minutes(m[2]));
        else bad("times_of_day." + k, '"HH:MM-HH:MM", such as "06:00-12:00"');
      }
  };
  for (const [k, lo, hi] of [
    ["default_days", 1, 366],
    ["cheap", 1, 10000],
  ])
    check[k] = () => {
      if (Number.isInteger(r[k]) && r[k] >= lo && r[k] <= hi) v[k] = r[k];
      else bad(k, `a whole number from ${lo} to ${hi}`);
    };
  check.holidays = () => {
    const h = r.holidays;
    if (typeof h === "boolean") v.holidays = { builtin: h, extra: {} };
    else if (!isObject(h)) bad("holidays", "true, false or an object");
    else {
      for (const k of Object.keys(h))
        if (k !== "builtin" && k !== "extra")
          problems.push(`search.holidays.${k} is not a setting; ignored.`);
      if ("builtin" in h) {
        if (typeof h.builtin === "boolean") v.holidays.builtin = h.builtin;
        else bad("holidays.builtin", "true or false");
      }
      if (isObject(h.extra))
        for (const [name, rule] of Object.entries(h.extra)) {
          const date = isObject(rule) ? rule.date : rule;
          if (name.length > 60 || !search.tokenize(name).length)
            problems.push(
              `search.holidays.extra "${name.slice(0, 60)}" needs a short name with letters; ignored.`,
            );
          else if (!search.holidayRule(String(date ?? "")))
            problems.push(
              `search.holidays.extra "${name}" has a date that cannot be read; ignored.`,
            );
          else
            v.holidays.extra[name] =
              isObject(rule) && Array.isArray(rule.aliases)
                ? {
                    date: String(date),
                    aliases: rule.aliases
                      .map(String)
                      .filter((a) => a && a.length <= 60)
                      .slice(0, 10),
                  }
                : String(date);
        }
      else if ("extra" in h) bad("holidays.extra", "an object of names and dates");
    }
  };
  check.synonyms = () => {
    const ok =
      Array.isArray(r.synonyms) &&
      r.synonyms.length <= 200 &&
      r.synonyms.every(
        (g) =>
          Array.isArray(g) &&
          g.length >= 2 &&
          g.length <= 20 &&
          g.every((w) => typeof w === "string" && w.trim() && w.length <= 40),
      );
    if (ok) v.synonyms = r.synonyms.map((g) => g.map((w) => w.trim().toLowerCase()));
    else bad("synonyms", 'a list of word groups, such as [["pickleball", "paddle"]]');
  };
  check.holiday_season = () => {
    const h = r.holiday_season;
    if (
      isObject(h) &&
      search.holidayRule(String(h.from ?? "")) &&
      search.holidayRule(String(h.to ?? ""))
    )
      v.holiday_season = { from: String(h.from), to: String(h.to) };
    else
      bad("holiday_season", '{"from": a date rule, "to": a date rule}, such as {"from": "saturday before 12-25", "to": "01-01"}');
  };
  check.breaks = () => {
    if (!isObject(r.breaks)) bad("breaks", "an object of names and date ranges");
    else {
      v.breaks = {};
      for (const [name, range] of Object.entries(r.breaks)) {
        const [a, b] = String(range).split("..").map((x) => x.trim());
        if (search.holidayRule(a) && search.holidayRule(b)) v.breaks[name] = String(range);
        else
          problems.push(
            `search.breaks.${name} should be a range such as "12-24..01-01"; ignored.`,
          );
      }
    }
  };
  check.scoring = () => {
    // Advanced: the scoring constants (docs/search.md). Each bad one keeps
    // its default.
    if (!isObject(r.scoring)) bad("scoring", "an object");
    else
      for (const [k, val] of Object.entries(r.scoring)) {
        if (!has(D.scoring, k))
          problems.push(`search.scoring.${k} is not a setting; ignored.`);
        else if (k === "method") {
          if (val === "weighted" || val === "bm25f") v.scoring.method = val;
          else bad("scoring.method", '"weighted" or "bm25f"');
        } else if (typeof val === "number" && Number.isFinite(val) && val >= 0)
          v.scoring[k] = val;
        else bad("scoring." + k, "a number of 0 or more");
      }
  };
  check.nearby = () => {
    if (["include", "offer", "exclude"].includes(r.nearby)) v.nearby = r.nearby;
    else bad("nearby", '"include", "offer" or "exclude"');
  };
  check.suggestions = () => {
    const ok =
      Array.isArray(r.suggestions) &&
      r.suggestions.length <= 8 &&
      r.suggestions.every(
        (s) => typeof s === "string" && s.trim() && s.length <= 40,
      );
    if (ok) v.suggestions = r.suggestions.map((s) => s.trim());
    else bad("suggestions", "a list of up to 8 short questions");
  };
  check.teams = () => {
    const ok =
      Array.isArray(r.teams) &&
      r.teams.length <= 20 &&
      r.teams.every((s) => typeof s === "string" && s.trim() && s.length <= 40);
    if (ok) v.teams = r.teams.map((s) => s.trim());
    else bad("teams", "a list of up to 20 team names");
  };
  check.school_terms = () => {
    const ok =
      Array.isArray(r.school_terms) &&
      r.school_terms.length <= 50 &&
      r.school_terms.every((s) => typeof s === "string" && s.trim() && s.length <= 40);
    if (ok) v.school_terms = r.school_terms.map((s) => s.trim());
    else bad("school_terms", "a list of up to 50 short words or phrases");
  };
  // Civic meetings topic: each body's name as the events give it, with its
  // short names ({"Zoning Board of Appeals": ["ZBA"]}).
  check.meeting_bodies = () => {
    const b = r.meeting_bodies;
    const ok =
      isObject(b) &&
      Object.keys(b).length <= 50 &&
      Object.entries(b).every(
        ([name, list]) =>
          name.trim() &&
          name.length <= 80 &&
          Array.isArray(list) &&
          list.length <= 10 &&
          list.every((s) => typeof s === "string" && s.trim() && s.length <= 40),
      );
    if (ok) v.meeting_bodies = Object.fromEntries(Object.entries(b).map(([name, list]) => [name.trim(), list.map((s) => s.trim())]));
    else bad("meeting_bodies", 'an object of up to 50 body names and their short names, such as {"Zoning Board of Appeals": ["ZBA"]}');
  };
  // Any other setting in effect (a site's own topic's): a value of the
  // same kind as its default is passed on, and the topic cleans it.
  for (const k of Object.keys(r)) {
    if (!has(v, k) || has(check, k)) continue;
    const d = D[k], x = r[k];
    if (typeof x === typeof d && Array.isArray(x) === Array.isArray(d) && x !== null)
      v[k] = x;
    else
      bad(
        k,
        `${Array.isArray(d) ? "a list" : typeof d === "object" ? "an object" : "a " + typeof d} like its default`,
      );
  }
  for (const [k, run] of Object.entries(check)) if (has(r, k) && has(v, k)) run();
  // A site's own narrower words, beside the built-in ones (a phrase and the
  // narrower words it also finds, not its equals): not a default, so a
  // reading without them is unchanged (docs/search.md, "Settings").
  if (has(r, "narrower")) {
    const n = r.narrower;
    const ok =
      isObject(n) &&
      Object.keys(n).length <= 100 &&
      Object.entries(n).every(
        ([h, l]) =>
          h.trim() &&
          h.length <= 40 &&
          Array.isArray(l) &&
          l.length >= 1 &&
          l.length <= 20 &&
          l.every((w) => typeof w === "string" && w.trim() && w.length <= 40),
      );
    if (ok)
      v.narrower = Object.fromEntries(
        Object.entries(n).map(([h, l]) => [h.trim().toLowerCase(), l.map((w) => w.trim().toLowerCase())]),
      );
    else bad("narrower", 'an object of a phrase and its narrower words, such as {"live music": ["jam session"]}');
  }
  if (list) v.topics = list;
  if (files.length) v.topic_files = files;
  return { value: v, problems };
}

// The shipped categories: community events (where any other category
// goes), school-day notices, school sports and civic meetings. Each colour
// stands out at least 4:1 on the page; `contrast` is the darker one used
// when a visitor asks for more contrast.
const CATEGORIES = [
  { key: "events", label: "Community", color: "#2f6f8f", contrast: "#164a63" },
  { key: "schools", label: "School dates", color: "#66784f", contrast: "#3e4f27" },
  { key: "sports", label: "School sports", color: "#b4541c", contrast: "#7a3209" },
  { key: "government", label: "Civic meetings", color: "#7b4f9e", contrast: "#4f2a6b" },
];
// Colours for a site's own categories that name none, in turn.
const MORE_COLORS = [
  ["#a23b5b", "#6b1f37"],
  ["#2e7d6b", "#174d41"],
  ["#8a6d1f", "#56430f"],
  ["#5b6770", "#2f3940"],
];
// How far a colour stands out on the page's white (WCAG contrast ratio).
function contrastOnPage(hex) {
  const lum = (h) => {
    const [r, g, b] = [1, 3, 5]
      .map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  return (lum("#fffef9") + 0.05) / (lum(hex) + 0.05);
}
// The "categories" setting: a list of { key, label, color, contrast }. A
// bad entry is left out with a warning; a bad list keeps the shipped one.
// "events" is always a category (added first when missing).
function checkCategories(raw) {
  const problems = [];
  const copy = () => CATEGORIES.map((c) => ({ ...c }));
  if (raw == null) return { value: copy(), problems };
  if (!Array.isArray(raw) || !raw.length || raw.length > 12) {
    problems.push("categories should be a list of 1 to 12 categories; using the shipped ones.");
    return { value: copy(), problems };
  }
  const hex = (v) =>
    typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim().toLowerCase() : null;
  const out = [];
  let spare = 0;
  for (const c of raw) {
    const key = isObject(c) ? c.key : undefined;
    if (typeof key !== "string" || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(key)) {
      problems.push(
        `categories: ${JSON.stringify(key ?? c).slice(0, 40)} needs a key of lower-case letters, digits and hyphens (up to 32); ignored.`,
      );
      continue;
    }
    // (category=none is the page's "no categories".)
    if (key === "none") {
      problems.push(`categories: "none" is the address's word for no categories; choose another key. Ignored.`);
      continue;
    }
    if (out.some((o) => o.key === key)) {
      problems.push(`categories: ${key} is listed twice; the first is used.`);
      continue;
    }
    const shipped = CATEGORIES.find((d) => d.key === key);
    const fallback = shipped ? "using the shipped one" : "using one of the page's";
    // A colour that is not one, or that stands out less than 3:1 on the
    // page, is refused: the slot's own colour is used instead.
    const usable = (k) => {
      if (c[k] == null) return null;
      const v = hex(c[k]);
      if (!v) {
        problems.push(`categories: ${key}.${k} should be a colour such as "#2f6f8f"; ${fallback}.`);
        return null;
      }
      if (contrastOnPage(v) < 3) {
        problems.push(`categories: ${key}.${k} ${v} is hard to see on the page (under 3:1); ${fallback}.`);
        return null;
      }
      return v;
    };
    const own = usable("color");
    let color = own,
      contrast = usable("contrast");
    if (!color) {
      const [a, b] = shipped
        ? [shipped.color, shipped.contrast]
        : MORE_COLORS[spare++ % MORE_COLORS.length];
      color = a;
      contrast = contrast || b;
    }
    // A colour of the site's own is its own darker one too, unless named.
    contrast = contrast || color;
    const label =
      typeof c.label === "string" && c.label.trim()
        ? c.label.trim().slice(0, 40)
        : shipped?.label || key;
    out.push({ key, label, color, contrast });
  }
  if (!out.some((c) => c.key === "events")) {
    out.unshift({ ...CATEGORIES[0] });
    problems.push('categories: "events" (community events, where any other category goes) is always a category; added first.');
  }
  return { value: out, problems };
}

// Accepts nothing (defaults), an object, or a path to a JSON file.
function loadSite(input, overrides = {}) {
  let raw = input;
  if (raw === undefined || raw === null) {
    const file =
      process.env.CALENDAR_SITE_CONFIG || path.join(ROOT, "config/site.json");
    raw = fs.existsSync(file) ? file : {};
  }
  if (typeof raw === "string") raw = JSON.parse(fs.readFileSync(raw, "utf8"));
  if (!isObject(raw)) throw new Error("Site config must be a JSON object.");

  const site = merge(DEFAULTS, raw);
  site.base_url = String(
    overrides.base_url || process.env.CALENDAR_BASE_URL || site.base_url,
  ).replace(/\/+$/, "");
  let origin;
  try {
    origin = new URL(site.base_url);
  } catch {
    throw new Error(
      `Site config: base_url "${site.base_url}" is not a valid address.`,
    );
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: site.timezone });
  } catch {
    throw new Error(`Site config: unknown time zone "${site.timezone}".`);
  }
  if (
    site.page_path &&
    (!/^\/[a-z][a-z0-9-]*$/.test(site.page_path) ||
      ["/public", "/fonts", "/healthz", "/dev"].includes(site.page_path))
  )
    throw new Error(
      `Site config: page_path "${site.page_path}" must be one part, such as "/events".`,
    );
  site.host = origin.hostname;
  site.timezone_label = site.timezone_label || timezoneLabel(site.timezone);
  site.user_agent =
    site.user_agent || `CommunityCalendar/1.0 (+${site.base_url}${site.page_path || "/calendar"})`;
  site.nav = links(site.nav);
  site.footer_links = links(site.footer_links);
  const topics = tags.settings(site.tags);
  site.tags = topics.value;
  for (const problem of topics.problems)
    (overrides.warn || warnOnce)(`Site config: ${problem}`);
  const heal = healing.settings(site.healing);
  site.healing = heal.value;
  for (const problem of heal.problems)
    (overrides.warn || warnOnce)(`Site config: ${problem}`);
  site.locality.home_key = String(site.locality.home_key || "local");
  site.homePattern = pattern(site.locality.home_match, "home_match");
  site.nearbyPattern = pattern(site.locality.nearby_match, "nearby_match");
  const towns = site.locality.nearby_towns;
  // Without names, a nearby_match that is only names ("lakeside|maple
  // hollow") gives them; the page writes them as the events do.
  const named = String(site.locality.nearby_match || "")
    .split("|")
    .map((t) => t.trim());
  if (
    Array.isArray(towns) &&
    !towns.length &&
    named.length <= 30 &&
    named.every((t) => /^[\p{L}][\p{L} .'’-]{0,59}$/u.test(t))
  )
    site.locality.nearby_towns = named;
  else if (
    Array.isArray(towns) &&
    towns.length <= 30 &&
    towns.every((t) => typeof t === "string" && t.trim() && t.length <= 60)
  )
    site.locality.nearby_towns = [...new Set(towns.map((t) => t.trim()))];
  else {
    (overrides.warn || warnOnce)(
      'Site config: locality.nearby_towns should be a list of up to 30 town names, such as ["Lakeside", "Maple Hollow"]; ignored.',
    );
    site.locality.nearby_towns = [];
  }
  const look = page.settings(site.page);
  site.page = look.value;
  for (const problem of look.problems)
    (overrides.warn || warnOnce)(`Site config: ${problem}`);
  const categories = checkCategories(site.categories);
  site.categories = categories.value;
  for (const problem of categories.problems)
    (overrides.warn || warnOnce)(`Site config: ${problem}`);
  // Phrases built from the short name.
  const place = site.short_name ? site.short_name + " " : "";
  site.digest_title = `Your ${place}weekend`;
  site.plan_title = `Our ${place}plan`;
  const given =
    isObject(site.search) && Object.hasOwn(site.search, "tags")
      ? JSON.stringify(site.search.tags)
      : null;
  const checked = checkSearch(site.search);
  site.search = checked.value;
  const say = overrides.warn || warnOnce;
  for (const problem of checked.problems) say(`Site config: ${problem}`);
  // The site's own tag words (its "tags" section) reach the search in its
  // settings, on the server and on the page, so both read questions with
  // the same vocabulary (docs/search.md, "Tags in questions"). Without own
  // words the search uses the built-in vocabulary and is sent nothing.
  if (JSON.stringify(site.tags) !== JSON.stringify(tags.settings(undefined).value))
    site.search.tags = site.tags;
  if (given !== null && given !== JSON.stringify(site.search.tags ?? null))
    say("Site config: search.tags is set by the server from the site's tags; ignored.");
  // A search topic that fails while the server runs, or could not be
  // loaded: each failure once, here (docs/search-topics.md). (A site topic
  // file that could not be loaded is said above.)
  search.reportProblems((p) => p.hook !== "site" && say(`Search topic ${p.topic}, ${p.hook}: ${p.message}`));
  // Closest in meaning (docs/meaning.md): null (off) unless an embedder is
  // named.
  const meant = meaning.checkSettings(site.meaning);
  site.meaning = meant.value;
  for (const problem of meant.problems) say(`Site config: ${problem}`);
  return site;
}

function safeRelativeUrl(v) {
  const s = String(v || "").trim();
  return s.startsWith("/") && !s.startsWith("//") ? s : "";
}

function resolveNotifications(site, extra = {}) {
  const raw = site.notifications;
  const explicitFalse =
    raw === false || (isObject(raw) && raw.enabled === false);
  const explicitTrue = raw === true || (isObject(raw) && raw.enabled === true);
  const cfg = isObject(raw) ? raw : {};
  const host = isObject(extra.notifications) ? extra.notifications : {};
  const enabled = explicitFalse
    ? false
    : explicitTrue || host.enabled === true || !!site.notify;
  const clientUrl = enabled
    ? safeRelativeUrl(cfg.client_url || host.client_url)
    : "";
  const accountUrl = enabled
    ? String(cfg.account_url || host.account_url || site.signin?.url || "").trim()
    : "";
  const mode = !enabled
    ? "off"
    : String(cfg.mode || host.mode || (clientUrl ? "module" : "host"));
  return {
    enabled,
    mode,
    client_url: clientUrl,
    account_url: accountUrl,
    push: enabled && cfg.push !== false && host.push !== false,
    email: enabled && cfg.email !== false && host.email !== false,
  };
}

// The subset the browser needs. Never include secrets here.
function publicSite(site, extra = {}) {
  const { notifications: _hostNotify, ...restExtra } = extra;
  return {
    name: site.name,
    short_name: site.short_name,
    tagline: site.tagline,
    region_label: site.region_label,
    timezone: site.timezone,
    timezone_label: site.timezone_label,
    locality: {
      home_key: site.locality.home_key,
      home_label: site.locality.home_label,
      nearby_towns: site.locality.nearby_towns || [],
    },
    // The categories, their names and colours, in the page's order.
    categories: (site.categories || CATEGORIES).map((c) => ({ ...c })),
    home_url: site.home_url,
    ...(site.page_path ? { page_path: site.page_path } : {}),
    ...(site.page_title || site.page_description || site.event_links
      ? { keep_title: true }
      : {}),
    nav: site.nav,
    footer_links: site.footer_links,
    suggest_source_url: site.suggest_source_url,
    signin: { ...site.signin },
    notifications: resolveNotifications(site, extra),
    weather_enabled: !!(
      isObject(site.weather) &&
      Number.isFinite(Number(site.weather.lat)) &&
      Number.isFinite(Number(site.weather.lon))
    ),
    plan_storage_key: site.plan_storage_key,
    digest_title: site.digest_title,
    plan_title: site.plan_title,
    photo_enabled: site.photo_enabled !== false,
    search: site.search,
    // The site's tag words: the page reads questions with the same
    // vocabulary (CalendarTags.compile(CALENDAR_SITE.tags)).
    tags: site.tags,
    // Closest in meaning is on: the page asks the server for it. (Only
    // that it is on; never the embedder's address.)
    ...(site.meaning ? { closest: true } : {}),
    ...restExtra,
  };
}

module.exports = { loadSite, publicSite, checkSearch, checkCategories, CATEGORIES, DEFAULTS };
