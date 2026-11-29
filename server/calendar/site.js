"use strict";
// Site configuration: everything that makes one deployment different from
// another (name, URL, time zone, wording). See docs/configuration.md.
const fs = require("node:fs");
const path = require("node:path");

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
  },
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
  // Member accounts, email and phone notifications from the community-notify
  // module, for the standalone server. Absent: invite links only. The value
  // is handed to createNotify() as its options; see docs/host-integration.md.
  notify: null,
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
  site.host = origin.hostname;
  site.timezone_label = site.timezone_label || timezoneLabel(site.timezone);
  site.user_agent =
    site.user_agent || `CommunityCalendar/1.0 (+${site.base_url}/calendar)`;
  site.nav = links(site.nav);
  site.footer_links = links(site.footer_links);
  site.locality.home_key = String(site.locality.home_key || "local");
  site.homePattern = pattern(site.locality.home_match, "home_match");
  site.nearbyPattern = pattern(site.locality.nearby_match, "nearby_match");
  // Phrases built from the short name.
  const place = site.short_name ? site.short_name + " " : "";
  site.digest_title = `Your ${place}weekend`;
  site.plan_title = `Our ${place}plan`;
  return site;
}

// The subset the browser needs. Never include secrets here.
function publicSite(site, extra = {}) {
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
    },
    home_url: site.home_url,
    nav: site.nav,
    footer_links: site.footer_links,
    suggest_source_url: site.suggest_source_url,
    signin: { ...site.signin },
    plan_storage_key: site.plan_storage_key,
    digest_title: site.digest_title,
    plan_title: site.plan_title,
    photo_enabled: site.photo_enabled !== false,
    ...extra,
  };
}

module.exports = { loadSite, publicSite, DEFAULTS };
