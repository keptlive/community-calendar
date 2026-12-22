"use strict";
(() => {
  const $ = (s) => document.querySelector(s),
    $$ = (s) => [...document.querySelectorAll(s)],
    API = "/public/calendar/";
  // Site wording and settings, set by /public/calendar/site.js (see
  // docs/configuration.md). Every value has a neutral fallback.
  const SITE = window.CALENDAR_SITE || {},
    TZ = SITE.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
    TZ_LABEL = SITE.timezone_label || TZ,
    PLACE = SITE.short_name || "",
    HOME = SITE.locality?.home_key || "local",
    SIGNIN = SITE.signin || {},
    SIGNIN_URL = SIGNIN.url || SITE.home_url || "/",
    NOTIFY_CFG = SITE.notifications || { enabled: false, mode: "off" },
    NOTIFY_ON = Boolean(NOTIFY_CFG.enabled),
    ACCOUNT_KEY = SIGNIN.storage_key || "calendar-account",
    PLAN_KEY = SITE.plan_storage_key || "calendar-plan";
  // Plain-question search (search.js). Without it the box falls back to
  // matching the typed letters.
  const SEARCH = window.CalendarSearch || null;
  const escape = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const localDay = () =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  // An event is on every day from its date to its end date.
  const onDay = (e, d) => e.date <= d && (e.end_date || e.date) >= d;
  const plus = (d, n) => {
    const x = new Date(d + "T12:00:00Z");
    x.setUTCDate(x.getUTCDate() + n);
    return x.toISOString().slice(0, 10);
  };
  const dateLabel = (
    d,
    options = { weekday: "long", month: "long", day: "numeric" },
  ) =>
    new Date(d + "T12:00:00Z").toLocaleDateString("en-US", {
      ...options,
      timeZone: "UTC",
    });
  const PAGE_PATH =
    SITE.page_path ||
    (typeof location !== "undefined" && location.pathname === "/"
      ? "/"
      : "/calendar");
  const icsUrl = (e) =>
    e.ics_url || API + "event.ics?id=" + encodeURIComponent(e.id);
  function googleCalendarUrl(e, kind = "event") {
    if (kind === "registration" && e.registration_google_url)
      return e.registration_google_url;
    if (kind === "event" && e.google_url) return e.google_url;
    const base = SITE.base_url || location.origin;
    const compact = (d, t) =>
      d.replace(/-/g, "") +
      (t ? "T" + t.replace(":", "") + "00" : "");
    let dates = "";
    if (kind === "registration") {
      const v = e.registration_deadline || e.registration_opens;
      if (!v) return "";
      if (v.length === 10)
        dates = v.replace(/-/g, "") + "/" + plus(v, 1).replace(/-/g, "");
      else {
        const d = v.slice(0, 10),
          [h, m] = v.slice(11, 16).split(":").map(Number);
        const mins = h * 60 + m + 15;
        const endD = mins >= 1440 ? plus(d, 1) : d;
        const endM = mins % 1440;
        const endT =
          String(Math.floor(endM / 60)).padStart(2, "0") +
          ":" +
          String(endM % 60).padStart(2, "0");
        dates = compact(d, v.slice(11, 16)) + "/" + compact(endD, endT);
      }
    } else if (!e.time) {
      dates =
        e.date.replace(/-/g, "") +
        "/" +
        plus(e.end_date || e.date, 1).replace(/-/g, "");
    } else {
      const start = compact(e.date, e.time);
      let end = "";
      if (e.end_time) {
        end = compact(e.end_date || e.date, e.end_time);
      } else {
        // Default to +1 hour when an organizer gave a start time without an end time.
        const [h, m] = e.time.split(":").map(Number);
        const mins = h * 60 + (m || 0) + 60;
        const endD = mins >= 1440 ? plus(e.date, 1) : e.date;
        const endM = mins % 1440;
        const endT =
          String(Math.floor(endM / 60)).padStart(2, "0") +
          ":" +
          String(endM % 60).padStart(2, "0");
        end = compact(endD, endT);
      }
      dates = start + "/" + end;
    }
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
      dates,
      ctz: TZ,
      location: e.location || "",
      details: [
        e.description,
        e.time_unknown ? "Time not provided. Confirm with organizer." : "",
        e.registration_url,
        base + PAGE_PATH + "?event=" + encodeURIComponent(e.id),
      ]
        .filter(Boolean)
        .join("\n\n"),
    });
    return "https://calendar.google.com/calendar/render?" + p;
  }
  const timeLabel = (t) => {
    if (!t) return "Time not provided";
    const [h, m] = t.split(":").map(Number);
    return (
      (h % 12 || 12) +
      (m ? ":" + String(m).padStart(2, "0") : "") +
      " " +
      (h < 12 ? "am" : "pm")
    );
  };
  function readLocal(k, fallback) {
    try {
      return JSON.parse(localStorage.getItem(k)) ?? fallback;
    } catch {
      return fallback;
    }
  }
  function writeLocal(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
      return true;
    } catch {
      toast("Browser storage is unavailable. Share a plan link to keep it.");
      return false;
    }
  }
  let account = () => readLocal(ACCOUNT_KEY, null),
    events = [],
    sources = [],
    saved = new Set(readLocal(PLAN_KEY, [])),
    prefs = {},
    mine = [],
    inbox = [],
    corrections = [],
    claims = [],
    admin = false,
    view = "agenda",
    layout = "list",
    range = "",
    limit = 45,
    editing = null,
    drafts = [],
    draftIndex = 0,
    photo = "",
    currentEvent = null,
    requestController = null,
    sharedPlan = null,
    extractionRun = 0,
    loaded = false,
    pastLoaded = false,
    pastLoading = false,
    // The question in the search box: { query, result, more } while there
    // is one. includeUnpriced: "show them" for events with no price listed.
    question = null,
    includeUnpriced = false,
    includeNearby = false,
    searchTimer = null,
    searchWarmed = false,
    forcePushAddress = false,
    lastReading = null;
  // A sign-in link (/calendar#signin=<token>) stores the account in this
  // browser and takes the token out of the address bar. The token is in the
  // part after "#", which browsers do not send to servers or put in logs.
  (() => {
    const token = (location.hash.match(/^#signin=([A-Za-z0-9_-]{16,128})$/) ||
      [])[1];
    if (!token) return;
    history.replaceState(null, "", location.pathname + location.search);
    const signedIn = readLocal(ACCOUNT_KEY, null)?.accountId;
    // A link must not quietly swap the account someone is already using.
    if (
      signedIn &&
      signedIn !== token &&
      !confirm(
        "This link signs you in to a different account on this device. Continue?",
      )
    )
      return;
    writeLocal(ACCOUNT_KEY, { accountId: token });
  })();
  // Put the site's name and wording into the page.
  (() => {
    const name = SITE.name || "Community Calendar";
    // The server's own title and description for the page or the event stay
    // (page_title, page_description, event_links).
    if (!SITE.keep_title) document.title = name;
    const set = (key, text) =>
      $$(`[data-site="${key}"]`).forEach((el) => {
        el.textContent = text;
        el.hidden = !text;
      });
    set("name", name);
    set("tagline", SITE.tagline || "");
    set("region", SITE.region_label || "");
    set("digest-title", (SITE.digest_title || "Your weekend") + ".");
    set("timezone", TZ_LABEL);
    set("home-label", SITE.locality?.home_label || "In town");
    set("signin-label", (SIGNIN.label || "Sign in") + " ↗");
    $$('[data-site-href="home"]').forEach(
      (a) => (a.href = SITE.home_url || "/"),
    );
    $$('[data-site-href="signin"]').forEach((a) => (a.href = SIGNIN_URL));
    $$('option[data-site-value="home"]').forEach((o) => (o.value = HOME));
    const links = (el, list, current) => {
      if (!el) return;
      el.replaceChildren(
        ...(list || []).map((l) => {
          const a = document.createElement("a");
          a.href = l.href;
          a.textContent = l.label;
          const p = location.pathname.replace(/\/+$/, "") || "/";
          const h = (l.href || "").replace(/\/+$/, "") || "/";
          if (current && (h === p || (h === "/" && p === "/calendar")))
            a.setAttribute("aria-current", "page");
          return a;
        }),
      );
      el.hidden = !list?.length;
    };
    links($("#site-nav"), SITE.nav, true);
    links($("#site-footer-links"), SITE.footer_links);
    const suggest = $("#suggest-source");
    if (suggest) {
      suggest.hidden = !SITE.suggest_source_url;
      if (SITE.suggest_source_url) suggest.href = SITE.suggest_source_url;
    }
    if (SITE.photo_enabled === false)
      for (const id of ["camera", "upload", "link-form"])
        if ($("#" + id)) $("#" + id).hidden = true;
    // Notification engine UI feature flag (site.notifications).
    if ($("#alerts-btn")) $("#alerts-btn").hidden = !NOTIFY_ON;
    if ($("#digest")) $("#digest").hidden = !NOTIFY_ON;
    $$('[data-view="updates"]').forEach((b) => (b.hidden = !NOTIFY_ON));
    if (
      NOTIFY_ON &&
      NOTIFY_CFG.client_url &&
      NOTIFY_CFG.client_url.startsWith("/") &&
      !NOTIFY_CFG.client_url.startsWith("//") &&
      !window.CommunityNotify
    ) {
      const s = document.createElement("script");
      s.src = NOTIFY_CFG.client_url;
      s.async = true;
      s.onload = () => {
        const cn = window.CommunityNotify;
        if (!cn) return;
        cn.onChange?.(() => {
          loadMine(false);
          syncAlertsButton();
        });
        cn.refreshPush?.();
        syncAlertsButton();
      };
      document.head.appendChild(s);
    }
    const meta = document.querySelector('meta[name="description"]');
    if (meta && PLACE && !SITE.keep_title)
      meta.content = `Find something to do in ${PLACE}. Community events, school dates, registration reminders and plans with friends.`;
  })();
  const quick = {},
    today = localDay();
  // What the page shows travels in its address (filters.js, documented in
  // docs/api.md): the town switch, the categories and organizations shown,
  // the quick filters, the question, the section, the view, the month and
  // the day. A shared link opens the same calendar; back and forward work.
  // `sel` holds the categories, organizations, town and school-day notices;
  // the rest is in the controls and the variables above.
  const F = window.CalendarFilters;
  // The site's categories, in the site's order (docs/configuration.md,
  // `categories`).
  const CATEGORIES = (
    Array.isArray(SITE.categories) && SITE.categories.length
      ? SITE.categories
      : [
          { key: "events", label: "Community" },
          { key: "schools", label: "School dates" },
          { key: "sports", label: "School sports" },
          { key: "government", label: "Civic meetings" },
        ]
  ).map((c, index) => ({ ...c, index }));
  const CATEGORY_KEYS = CATEGORIES.map((c) => c.key);
  // The "Add an event" form offers the site's categories.
  (() => {
    const menu = document.querySelector('#event-form select[name="category"]');
    if (menu)
      menu.innerHTML = CATEGORIES.map(
        (c) => `<option value="${escape(c.key)}">${escape(c.label)}</option>`,
      ).join("");
  })();
  let sel = F.blank(),
    // The counts for the chips and the town switch, from the last render.
    facets = null,
    // The shared event or plan the address opened (event=, plan=) has been
    // opened (or could not be): from then on those parameters leave the
    // address with their pop-up or view.
    linksOpened = false,
    // A shared plan was shown at the last address written.
    planShown = false,
    // Some events are in nearby towns (the town switch is shown).
    hasNearby = false,
    nearbyLoaded = false,
    nearbyLoading = false,
    nearbyByMonth = {},
    weatherDays = {},
    // Organization names by key, and whether all their chips are shown.
    sourceNames = new Map(),
    sourcesOpen = false,
    // The phone bars (phoneBars) are due at the next frame.
    barsQueued = false;
  // Up to this many organization chips before "Show all".
  const SOURCES_FEW = 12;
  $("#month").value = today.slice(0, 7);
  // The address as the page's state (?q= is the question, so a search can
  // be shared, as before). The organizations are known once the events are
  // in (load); a shared event or plan opens then.
  const linked = new URLSearchParams(location.search);
  apply(F.read(location.search, { categories: CATEGORY_KEYS }));
  const shorten = (text, n) => {
    const s = String(text || "").replace(/\s+/g, " ").trim();
    if (s.length <= n) return s;
    const cut = s.slice(0, n),
      space = cut.lastIndexOf(" ");
    return (space > n * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, "") + "…";
  };
  // Dynamic one-tap questions under the box: showcase rich natural-language
  // queries and active local topics instead of duplicating the Quick Filters
  // row sitting directly underneath (Today, This weekend, Free, Kids, Indoors).
  const QUICK_DUPES = new Set([
    "today",
    "this weekend",
    "free",
    "kids",
    "for kids",
    "adults",
    "indoors",
    "no registration",
  ]);
  function drawSuggestions(list) {
    $("#search-suggest").innerHTML =
      SEARCH && list.length
        ? '<span class="reading-label">Try</span>' +
          list
            .map(
              (s) =>
                `<button type="button" data-search-replace="${escape(s)}">${escape(s)}</button>`,
            )
            .join("")
        : "";
  }
  drawSuggestions(
    SITE.search?.suggestions || [
      "Free this weekend",
      "Storytime",
      "Live music",
      "Next home game",
      "Outdoors",
    ],
  );
  function refreshSuggestions() {
    if (!SEARCH || !events.length) return;
    const horizon = plus(today, 30);
    const upcoming = events.filter(
      (e) =>
        e.status === "scheduled" &&
        e.category !== "schools" &&
        (e.end_date || e.date) >= today &&
        e.date <= horizon,
    );
    if (!upcoming.length) return;
    // Count recurring tags in the next 30 days to surface what's actually on.
    const tagCounts = new Map();
    for (const e of upcoming)
      for (const t of e.tags || []) {
        const clean = String(t || "").trim();
        if (/^[a-zA-Z][a-zA-Z -]{2,20}$/.test(clean)) {
          const key = clean.toLowerCase();
          if (!QUICK_DUPES.has(key)) tagCounts.set(key, (tagCounts.get(key) || 0) + 1);
        }
      }
    const topTags = [...tagCounts.entries()]
      .filter(([, n]) => n >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([w]) => w[0].toUpperCase() + w.slice(1));
    const configured = (SITE.search?.suggestions || []).filter(
      (s) => !QUICK_DUPES.has(String(s || "").trim().toLowerCase()),
    );
    const candidates = [
      ...configured,
      "Free Saturday morning",
      "Storytime",
      "Live music",
      "Next home game",
      "Board of Trustees",
      "Holiday",
      "Outdoors",
      ...topTags,
    ];
    const picked = [];
    const seen = new Set();
    for (const label of candidates) {
      const norm = label.toLowerCase();
      if (seen.has(norm) || QUICK_DUPES.has(norm)) continue;
      seen.add(norm);
      try {
        const q = SEARCH.read(label, {
          now: new Date(),
          timezone: TZ,
          settings: SITE.search,
          events: upcoming,
        });
        const r = SEARCH.run(q, upcoming, { nearby: "include" });
        if ((r.results || []).some((x) => (x.tier || 1) === 1)) {
          picked.push(label);
          if (picked.length >= 5) break;
        }
      } catch {}
    }
    if (picked.length >= 3) drawSuggestions(picked);
  }
  async function api(route, body, method = "GET") {
    const headers = {};
    const a = account();
    if (a?.accountId) headers.Authorization = "Bearer " + a.accountId;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const r = await fetch(API + route, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const d = await r.json();
    if (!r.ok) {
      const e = new Error(d.error || "Something went wrong. Please try again.");
      e.status = r.status;
      e.data = d;
      throw e;
    }
    return d;
  }
  function toast(s) {
    $("#toast").textContent = s;
    $("#toast").hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => ($("#toast").hidden = true), 4500);
  }
  function errorBox(el, e) {
    el.textContent = e.message || e;
    el.hidden = false;
    el.setAttribute("role", "alert");
    el.tabIndex = -1;
    if (!el.closest("dialog") || el.closest("dialog").open) el.focus();
  }
  function showDialog(id) {
    const d = $(id);
    if (!d.open) {
      d.returnFocus = document.activeElement;
      d.returnEvent =
        document.activeElement?.dataset?.event ||
        document.activeElement?.dataset?.save;
      d.showModal();
    } else if (!d.contains(document.activeElement)) {
      const heading = d.querySelector("h2");
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
    }
  }
  $$("dialog .close").forEach(
    (b) => (b.onclick = () => b.closest("dialog").close()),
  );
  $$("dialog").forEach((d) => {
    d.addEventListener("close", () => {
      if (d.id === "add-dialog") extractionRun++;
      const other = $$("dialog[open]").at(-1);
      if (other && !other.contains(d.returnFocus)) return;
      const target = d.returnFocus?.isConnected
        ? d.returnFocus
        : d.returnEvent
          ? document.querySelector(
              '[data-event="' + CSS.escape(d.returnEvent) + '"]',
            )
          : $("#view-title");
      target?.focus({ preventScroll: true });
    });
    let outside = false;
    d.addEventListener("pointerdown", (e) => {
      const r = d.getBoundingClientRect();
      outside =
        e.target === d &&
        (e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom);
    });
    d.addEventListener("click", (e) => {
      if (outside && e.target === d) d.close();
      outside = false;
    });
  });
  $("#account").onclick = () => window.open(SIGNIN_URL, "_blank", "noopener");
  // Light / dark theme switch: follows OS preference unless the visitor picks one.
  (() => {
    const btn = $("#theme-toggle");
    if (!btn) return;
    const KEY = "calendar-theme";
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const effective = () => {
      const savedTheme = readLocal(KEY, null);
      return savedTheme === "dark" || savedTheme === "light"
        ? savedTheme
        : mq.matches
          ? "dark"
          : "light";
    };
    const syncTheme = (explicit) => {
      if (explicit === "dark" || explicit === "light") {
        document.documentElement.dataset.theme = explicit;
      } else {
        delete document.documentElement.dataset.theme;
      }
      const dark = effective() === "dark";
      btn.setAttribute("aria-pressed", String(dark));
      btn.textContent = dark ? "Light" : "Dark";
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) metaTheme.content = dark ? "#121815" : "#234d3d";
    };
    syncTheme(readLocal(KEY, null));
    mq.addEventListener?.("change", () => {
      if (!readLocal(KEY, null)) syncTheme(null);
    });
    btn.onclick = () => {
      const next = effective() === "dark" ? "light" : "dark";
      writeLocal(KEY, next);
      syncTheme(next);
    };
  })();
  function get(id) {
    return events.find((e) => e.id === id);
  }
  function renderUpdates() {
    $("#view-title").textContent = "Your updates";
    $("#result-count").textContent = inbox.length + " updates";
    $("#view-description").innerHTML =
      '<p class="view-note">Changes to events you follow and your Thursday weekend digest. <button class="text-button" id="update-prefs">Notification preferences</button></p>';
    $("#update-prefs").onclick = () => preferences();
    $("#more").hidden = true;
    $("#events").innerHTML = inbox.length
      ? inbox
          .slice()
          .reverse()
          .map(
            (n) =>
              `<article class="event-row"><div class="event-body"><p class="event-meta">${escape(new Date(n.at).toLocaleString("en-US", { timeZone: TZ }))} ${escape(TZ_LABEL)}</p><h3>${escape(n.title)}</h3><p class="detail-description">${escape(n.body)}</p><a href="${escape(n.url)}">Open calendar →</a></div></article>`,
          )
          .join("")
      : '<div class="empty"><h3>A quieter kind of update.</h3><p>Follow an event or organization to hear about meaningful changes. Your Thursday digest will appear here too.</p></div>';
    $$("[data-view]").forEach((b) =>
      b.classList.toggle("active", b.dataset.view === view),
    );
  }
  function sourceHealth() {
    const labels = {
      ok: "Refreshing automatically",
      imported: "Imported listing · direct check not yet recorded",
      "manual-refresh-required": "Imported listing · organizer update needed",
      held: "Refresh paused · last-good listings retained",
      failed: "Refresh failed · last-good listings retained",
    };
    utility(
      "Know where it comes from.",
      `<p class="tiny">The pipeline runs on our server. When a source is unavailable, existing events stay visible and their original check time is preserved. When a site asks us to slow down, we wait, check once, and come back on a lighter schedule.</p><div class="source-health">${sources.map((s) => `<div class="source-health-row"><strong>${escape(s.name)}</strong><p>${escape(s.health?.text || labels[s.status] || s.status)}</p>${s.health?.pages?.text ? `<p>${escape(s.health.pages.text + " The listing is still refreshed.")}</p>` : !s.health && s.pages?.status === "held" ? `<p>${escape("Event pages paused. The listing is still refreshed.")}</p>` : ""}<small>${s.checked_at ? "Checked " + escape(new Date(s.checked_at).toLocaleString("en-US", { timeZone: TZ })) + " " + escape(TZ_LABEL) : "No direct source check recorded"}</small></div>`).join("")}</div>`,
    );
  }
  function claimOrganization() {
    utility(
      "Manage your organization.",
      `<p class="tiny">Verified organizers can correct or cancel imported listings. Provide a public source showing your role; an administrator checks it before granting access.</p><form id="claim-form" class="utility-form"><label>Organization<select name="source">${sources
        .filter((s) => s.key !== "community")
        .map(
          (s) => `<option value="${escape(s.key)}">${escape(s.name)}</option>`,
        )
        .join(
          "",
        )}</select></label><label>Public page confirming your role<input name="proof" type="url" required placeholder="https://your-organization.example/team"></label><label>Anything else we should know?<textarea name="note" rows="3"></textarea></label><div class="notice error" id="claim-error" hidden></div><button class="primary">Request organizer access</button></form>`,
    );
    $("#claim-form").onsubmit = async (ev) => {
      ev.preventDefault();
      const d = new FormData(ev.target);
      try {
        await api("claim-organization", Object.fromEntries(d), "POST");
        $("#utility-dialog").close();
        toast("Organizer request submitted for verification.");
      } catch (e) {
        errorBox($("#claim-error"), e);
      }
    };
  }
  function reviewQueue() {
    utility(
      "Organizer desk.",
      `<h3>Organizer requests</h3>${
        claims
          .filter((c) => c.status === "pending")
          .map(
            (c) =>
              `<article class="notice"><strong>${escape(c.name)} · ${escape(sources.find((s) => s.key === c.source)?.name || c.source)}</strong><p>${escape(c.note)}</p><a href="${escape(c.proof)}" target="_blank" rel="noopener">Check public evidence ↗</a><p><button data-approve-claim="${escape(c.id)}">Verify organizer</button> <button data-decline-claim="${escape(c.id)}">Decline</button></p></article>`,
          )
          .join("") || '<p class="tiny">No pending organizer requests.</p>'
      }<h3 style="margin-top:25px">Corrections</h3>${
        corrections
          .filter((c) => c.status === "open")
          .map(
            (c) =>
              `<article class="notice"><strong>${escape(get(c.event_id)?.title || "Event")}</strong><p>${escape(c.message)}</p>${c.source_url ? `<a href="${escape(c.source_url)}" target="_blank" rel="noopener">Organizer’s source ↗</a>` : ""}<p><button data-review-event="${escape(c.event_id)}">Open event to correct</button> <button data-resolve="${escape(c.id)}">Mark resolved</button></p></article>`,
          )
          .join("") || '<p class="tiny">No open corrections.</p>'
      }<div id="review-error" class="notice error" hidden></div>`,
    );
    $$("[data-approve-claim],[data-decline-claim]").forEach(
      (b) =>
        (b.onclick = async () => {
          try {
            await api(
              "verify-organizer",
              {
                id: b.dataset.approveClaim || b.dataset.declineClaim,
                approve: !!b.dataset.approveClaim,
              },
              "POST",
            );
            await loadMine();
            reviewQueue();
          } catch (e) {
            errorBox($("#review-error"), e);
          }
        }),
    );
    $$("[data-resolve]").forEach(
      (b) =>
        (b.onclick = async () => {
          try {
            await api("resolve-correction", { id: b.dataset.resolve }, "POST");
            await loadMine();
            reviewQueue();
          } catch (e) {
            errorBox($("#review-error"), e);
          }
        }),
    );
    $$("[data-review-event]").forEach(
      (b) =>
        (b.onclick = () => {
          $("#utility-dialog").close();
          openEvent(b.dataset.reviewEvent);
        }),
    );
  }
  // The page's own buttons and menus. Categories, organizations and towns
  // are tested apart (shown()), so each chip can be counted without its
  // own test.
  function filters() {
    const q = { ...quick };
    if ($("#age").value) q.age = $("#age").value;
    if (!SEARCH && $("#search").value.trim())
      q.q = $("#search").value.trim().toLowerCase();
    return q;
  }
  // A question about something (words, or school closings) is in the box:
  // it shows school-day notices too (filters.js, schoolDates).
  function asking() {
    return !!(question && (question.query.words.length || question.query.subjects?.length));
  }
  // The tests of the category and organization chips and the town switch
  // (filters.js, tests: one rule for the list, the chips, the box and the
  // feed). A question looks in nearby towns as the site's search.nearby
  // says (answer()), so for a question the town test passes everything.
  function shown(forQuestion = !!question) {
    return F.tests(sel, { asking: asking(), question: forQuestion });
  }
  // One rule for "free", shared with the server and the question reader.
  const isFree = SEARCH ? SEARCH.isFree : (cost) => /^free$/i.test(String(cost || ""));
  function matches(e, q) {
    if (
      q.q &&
      !`${e.title} ${e.description} ${e.source} ${e.location} ${(e.tags || []).join(" ")}`
        .toLowerCase()
        .includes(q.q)
    )
      return false;
    // The quick filters and the age: the server's rules (filters.js).
    return F.wants(e, q, isFree);
  }
  // The "This weekend" button means what the search box means by "this
  // weekend": the site's weekend rule (Friday evening included) and, during
  // the weekend, what is left of it.
  function weekendReading() {
    try {
      return SEARCH
        ? SEARCH.read("this weekend", {
            now: new Date(),
            timezone: TZ,
            settings: SITE.search,
          })
        : null;
    } catch {
      return null;
    }
  }
  function weekend() {
    const w = weekendReading()?.when?.[0];
    if (w) return [w.start.slice(0, 10), w.to];
    const d = new Date(today + "T12:00:00Z").getUTCDay();
    const start = plus(today, d === 0 ? 0 : d === 6 ? 0 : 6 - d);
    return [start, plus(start, d === 0 ? 0 : 1)];
  }
  function inWeekend(list) {
    const reading = weekendReading();
    if (reading) return list.filter((e) => SEARCH.inWindow(reading, e));
    const [a, b] = weekend();
    return list.filter((e) => e.date >= a && e.date <= b);
  }
  function registrationSoon(e) {
    const week = plus(today, 7);
    return (
      e.status === "scheduled" &&
      (e.registration === "waitlist" ||
        (e.registration_opens?.slice(0, 10) >= today &&
          e.registration_opens.slice(0, 10) <= week) ||
        (e.registration_deadline?.slice(0, 10) >= today &&
          e.registration_deadline.slice(0, 10) <= week))
    );
  }
  // Reads the question in the box. Runs at the start of every render, so
  // "today" and "tonight" stay right on a page left open.
  // The reading is kept while the question, the events and the minute stay
  // the same, so saving an event or opening one does not read it again.
  let readKey = "",
    readKept = null;
  // Prefix index of upcoming-event words for live typeahead while typing.
  // Built once per event list in a few milliseconds; zero server load.
  const COMPLETE_SKIP = new Set(
    "in on at to of by or is as no my we do go up an be it so if am pm us me he the and for with from this that near around town today tonight tomorrow weekend week month next free kids adults teens family indoor indoors outdoor outdoors online open play art tea fun all any what when where who how".split(
      " ",
    ),
  );
  let prefixCache = { key: "", counts: new Map(), sorted: [] };
  function prefixIndex() {
    const key = [events.length, events[0]?.id, events.at(-1)?.id].join("|");
    if (prefixCache.key === key) return prefixCache;
    const counts = new Map();
    for (const e of events) {
      if ((e.end_date || e.date) < today) continue;
      const seen = new Set();
      const text = `${e.title || ""} ${(e.tags || []).join(" ")} ${e.source || ""} ${e.location || ""}`;
      for (const m of text.toLowerCase().matchAll(/[a-z][a-z'-]{2,24}/g)) {
        const w = m[0].replace(/^['-]+|['-]+$/g, "");
        if (w.length >= 3 && !seen.has(w)) {
          seen.add(w);
          counts.set(w, (counts.get(w) || 0) + 1);
        }
      }
    }
    const sorted = [...counts.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    );
    prefixCache = { key, counts, sorted };
    return prefixCache;
  }
  function wordCompletions(raw) {
    if (!raw || /\s$/.test(raw)) return null;
    const m = raw.match(/^(.*?)([a-zA-Z]{2,20})$/);
    if (!m) return null;
    const base = m[1],
      typed = m[2].toLowerCase();
    if (COMPLETE_SKIP.has(typed)) return null;
    const { counts, sorted } = prefixIndex();
    // A finished word that already exists in upcoming events wins.
    if (counts.has(typed)) return null;
    const words = [];
    for (const [w] of sorted) {
      if (w.length > typed.length && w.startsWith(typed)) {
        words.push(w);
        if (words.length >= 5) break;
      }
    }
    return words.length ? { typed, base, words } : null;
  }
  function warmSearch() {
    if (searchWarmed || !loaded || !SEARCH) return;
    searchWarmed = true;
    try {
      prefixIndex();
      SEARCH.read("today", {
        now: new Date(),
        timezone: TZ,
        settings: SITE.search,
        events,
      });
    } catch {
      // Non-fatal warm-up.
    }
  }
  function readQuestion() {
    const raw = $("#search").value;
    const text = raw.trim();
    question = null;
    if (!text || !SEARCH) return;
    try {
      const key = [text, events.length, Math.floor(Date.now() / 60000)].join("|");
      const query =
        key === readKey
          ? readKept
          : SEARCH.read(text, {
              now: new Date(),
              timezone: TZ,
              settings: SITE.search,
              events,
            });
      readKey = key;
      readKept = query;
      question = { query, completing: wordCompletions(raw) };
      // In month view, a new question with a date shows its month.
      if (
        layout === "month" &&
        query.dated &&
        text !== readQuestion.last &&
        query.when[0]?.from
      )
        $("#month").value = query.when[0].from.slice(0, 7);
      readQuestion.last = text;
      // A date in the question replaces the page's own date choice.
      if (query.dated && (range || $("#ondate").value)) {
        range = "";
        $("#ondate").value = "";
      }
    } catch {
      question = null;
    }
  }
  // The events a question is asked of: the view's, on the page's own date
  // when the question names none.
  function questionPool(list) {
    if (view === "registration") list = list.filter(registrationSoon);
    const inSection = F.section(sel);
    if (inSection) list = list.filter(inSection);
    if (!question.query.dated) {
      const on = $("#ondate").value;
      if (on)
        list = list.filter((e) => e.date <= on && (e.end_date || e.date) >= on);
      else if (range === "today") list = list.filter((e) => onDay(e, today));
      else if (range === "tonight") list = list.filter(isTonight);
      else if (range === "tomorrow")
        list = list.filter((e) => onDay(e, plus(today, 1)));
      else if (range === "weekend") list = inWeekend(list);
    }
    return list;
  }
  // Under a question the chips count its answers in every category,
  // organization and town; the answer on the page is asked of the chosen
  // ones only, as before. Kept while the question and the page's other
  // choices stay the same, so a chip's tap asks one question, not two.
  function questionFacets(list) {
    const key = [view, range, $("#ondate").value, includeUnpriced, list.length, list[0]?.id, list.at(-1)?.id].join("|");
    const kept = questionFacets.kept;
    let found = kept?.query === question.query && kept.key === key ? kept.found : null;
    if (!found) {
      const pool = questionPool(list);
      try {
        const byId = new Map(pool.map((e) => [e.id, e]));
        found = SEARCH.run(question.query, pool, { includeUnpriced, nearby: "include" })
          .results.map((r) => byId.get(r.id))
          .filter(Boolean);
      } catch {
        found = pool;
      }
      questionFacets.kept = { query: question.query, key, found };
    }
    return F.counts(found, shown(true));
  }
  // The events that answer the question, best first. The page's own buttons
  // and menus have already been applied to the list.
  function answer(list) {
    list = questionPool(list);
    const nearby =
      sel.nearby || includeNearby
        ? "include"
        : SITE.search?.nearby || "include";
    // (The chips too: two choices can leave lists of one length.)
    const chips = F.write(sel, { categories: CATEGORY_KEYS }).toString();
    const key = [view, range, $("#ondate").value, includeUnpriced, nearby, chips, list.length, list[0]?.id, list.at(-1)?.id].join("|");
    let result = answer.kept?.query === question.query && answer.kept.key === key ? answer.kept.result : null;
    if (!result) {
      try {
        result = SEARCH.run(question.query, list, { includeUnpriced, nearby });
        // While typing an unfinished word ("yo", "sto", "hol", "triv") that
        // either yields no Tier-1 hits OR only matched because search.js
        // typo-corrected the partial prefix (e.g. "hol" -> "hole"), preview
        // the top prefix completions ("holiday"!) instead of wrong/empty hits.
        const tier1Count = Array.isArray(result?.results)
          ? result.results.filter((r) => (r.tier || 1) === 1).length
          : 0;
        const partialCorrected = !!(
          question.completing &&
          (question.query.corrections || []).some(
            (c) => String(c.from || "").toLowerCase() === question.completing.typed,
          )
        );
        if ((tier1Count < 3 || partialCorrected) && question.completing?.words?.length) {
          const merged = new Map();
          const tried = [];
          for (const w of question.completing.words.slice(0, 3)) {
            try {
              const altQ = SEARCH.read(question.completing.base + w, {
                now: new Date(),
                timezone: TZ,
                settings: SITE.search,
                events,
              });
              const altR = SEARCH.run(altQ, list, { includeUnpriced, nearby });
              const hits = (altR.results || []).filter((r) => (r.tier || 1) === 1);
              if (hits.length) {
                tried.push(w);
                for (const h of hits) if (!merged.has(h.id)) merged.set(h.id, h);
              }
            } catch {}
          }
          if (merged.size) {
            result = {
              ...result,
              results: [...merged.values()],
              total: merged.size,
              unmatched: [],
              note:
                "Showing matches for " +
                tried.map((w) => "“" + w + "”").join(", ") +
                " while you type.",
            };
          }
        }
      } catch {
        result = { results: list.map((e) => ({ id: e.id, more: [], tier: 1 })) };
      }
      answer.kept = { query: question.query, key, result };
    }
    const byId = new Map(list.map((e) => [e.id, e]));
    question.result = result;
    question.more = new Map(result.results.map((r) => [r.id, r.more]));
    // School closings come as runs ("Thu Dec 24 – Fri Jan 1"); a game the
    // title calls off shows as such.
    question.spans = new Map(result.results.filter((r) => r.span).map((r) => [r.id, r.span]));
    question.status = new Map(result.results.map((r) => [r.id, r.status]));
    // On the page: full matches first, then other possible matches (ages
    // not stated, found by meaning), each in date order. The API keeps
    // the ranking.
    const order = (a, b) =>
      (a.date + " " + (a.time || "")).localeCompare(b.date + " " + (b.time || ""));
    const tier = (n) =>
      result.results
        .filter((r) => (r.tier || 1) === n)
        .map((r) => byId.get(r.id))
        .filter(Boolean)
        .sort(order);
    const first = tier(1),
      second = tier(2);
    question.split = second.length && first.length ? first.length : -1;
    return [...first, ...second];
  }
  // The days shown: the day chosen, today, the weekend or the month (in the
  // list, the current month from today on).
  const isTonight = (e) =>
    onDay(e, today) &&
    !e.all_day &&
    ((e.time && e.time >= "17:00") || (e.end_time && e.end_time >= "18:00"));
  function inDates(list) {
    if ($("#ondate").value)
      return list.filter((e) => onDay(e, $("#ondate").value));
    if (range === "today") return list.filter((e) => onDay(e, today));
    if (range === "tonight") return list.filter(isTonight);
    if (range === "tomorrow")
      return list.filter((e) => onDay(e, plus(today, 1)));
    if (range === "weekend") return inWeekend(list);
    const month = $("#month").value;
    return list.filter(
      (e) =>
        e.date.slice(0, 7) <= month &&
        (e.end_date || e.date).slice(0, 7) >= month &&
        (layout === "month" ||
          month !== today.slice(0, 7) ||
          (e.end_date || e.date) >= today),
    );
  }
  // The events of the view. Categories, organizations and the town switch
  // are applied last, in one pass that also counts their chips (facets).
  function active() {
    facets = null;
    if (view === "mine") return mine;
    if (view === "plan")
      return events.filter((e) =>
        sharedPlan ? sharedPlan.ids.includes(e.id) : saved.has(e.id),
      );
    const q = filters();
    let list = events.filter((e) => matches(e, q));
    // A question also looks in nearby towns, as the site's search.nearby
    // says; the switch applies when no question is typed. A question about
    // something (words, or school closings) also searches school dates.
    if (question) {
      facets = questionFacets(list);
      const ok = shown(true);
      return answer(list.filter((e) => ok.cat(e) && ok.src(e)));
    }
    if (view === "registration") {
      facets = F.counts(list.filter(registrationSoon), shown(false));
      return facets.shown.sort((a, b) =>
        (
          a.registration_deadline ||
          a.registration_opens ||
          "9999"
        ).localeCompare(
          b.registration_deadline || b.registration_opens || "9999",
        ),
      );
    }
    const inSection = F.section(sel);
    if (inSection) list = list.filter(inSection);
    facets = F.counts(inDates(list), shown(false));
    return facets.shown;
  }
  function updatePlan() {
    writeLocal(PLAN_KEY, [...saved]);
    $("#plan-count").textContent = saved.size;
  }
  function ageText(e) {
    return [
      e.age_min != null
        ? e.age_max != null
          ? "Ages " + e.age_min + "–" + e.age_max
          : "Ages " + e.age_min + "+"
        : "",
      (e.ages || []).join(" · "),
    ]
      .filter(Boolean)
      .join(" · ");
  }
  function tags(e) {
    const result = [];
    // An answer from a nearby town says so where it is easy to see.
    if (question && e.locality === "nearby") result.push(["Nearby town", "reg"]);
    const status = e.status !== "scheduled" ? e.status : question?.status?.get(e.id) || e.status;
    if (status === "canceled") result.push(["Canceled", "cancel"]);
    else if (status === "postponed") result.push(["Postponed", "cancel"]);
    // A value read from the event's description is marked as such.
    const by = (f) =>
      Array.isArray(e.from_description) && e.from_description.includes(f);
    if (e.cost) result.push([e.cost, "", by("cost")]);
    if (ageText(e)) result.push([ageText(e), "", by("ages")]);
    if (e.registration === "drop-in")
      result.push(["Drop in", "", by("registration")]);
    if (e.registration === "required")
      result.push(["Registration required", "reg", by("registration")]);
    if (e.registration === "waitlist") result.push(["Waitlist", "reg"]);
    if (e.registration === "closed")
      result.push(["Registration closed", "reg"]);
    if (e.setting && e.setting !== "unknown")
      result.push([settingLabel(e), "", by("setting")]);
    // (The category, "School dates" among them, is named in the row's
    // first line, with its mark.)
    return result
      .slice(0, 5)
      .map(
        ([s, c, inferred]) =>
          `<span class="tag ${c}${inferred ? " inferred" : ""}"${inferred ? ' title="Read from the event’s description"' : ""}>${escape(s)}${inferred ? '<span class="sr-only"> (from the description)</span>' : ""}</span>`,
      )
      .join("");
  }
  // A repeating event found by a question is listed once; its other dates
  // open from here.
  function moreDates(e) {
    const span = question?.spans?.get(e.id);
    if (span) {
      const day = (d) => dateLabel(d, { weekday: "short", month: "short", day: "numeric" });
      return `<p class="event-span">${span.from === span.to ? escape(day(span.from)) : escape(day(span.from) + " – " + day(span.to))} · ${span.days} school ${span.days === 1 ? "day" : "days"} closed</p>`;
    }
    const more = question?.more?.get(e.id) || [];
    if (!more.length) return "";
    return `<details class="more-dates"><summary>+${more.length} more ${more.length === 1 ? "date" : "dates"}</summary><ul>${more
      .slice(0, 30)
      .map(
        (m) =>
          `<li><button class="text-button" data-event="${escape(m.id)}">${escape(dateLabel(m.date, { weekday: "short", month: "short", day: "numeric" }))} · ${escape(m.time ? timeLabel(m.time) : "time not listed")}</button></li>`,
      )
      .join(
        "",
      )}${more.length > 30 ? `<li>and ${more.length - 30} more</li>` : ""}</ul></details>`;
  }
  // The line under the search box: how the question was read, as parts that
  // can be removed, and the other reading of a date when there is one.
  function renderReading() {
    const q = question?.query;
    const hasText = !!$("#search").value.trim() && !!SEARCH;
    $("#search-suggest").hidden = hasText;
    $(".finder")?.classList.toggle("has-reading", hasText);
    let html = "";
    if (q) {
      const comp = question?.completing;
      const compHtml = comp?.words?.length
        ? '<span class="reading-label">Matches</span>' +
          comp.words
            .map(
              (w) =>
                `<button type="button" class="reading-chip complete-chip" data-search-replace="${escape(comp.base + w)}" aria-label="Complete with ${escape(w)}">${escape(w)}</button>`,
            )
            .join("")
        : "";
      html =
        (q.chips.length ? '<span class="reading-label">Read as</span>' : "") +
        q.chips
          .map(
            (c) =>
              `<button type="button" class="reading-chip" data-search-without="${escape(c.without)}" aria-label="${escape(c.label)}. Remove from the question">${escape(c.label)}<span aria-hidden="true">×</span></button>`,
          )
          .join("") +
        (q.default_window && q.chips.length
          ? `<span class="reading-note">next ${escape(q.when[0]?.label?.replace(/^next /, "") || "90 days")}</span>`
          : "") +
        compHtml;
    }
    // The other reading of a date and the words as typed get a line of
    // their own, so they stay visible on a phone.
    const extra = q
      ? (q.alternative
          ? `<button type="button" class="text-button reading-alt" data-search-replace="${escape(q.alternative.text)}">or ${escape(q.alternative.label)}?</button>`
          : "") +
        q.corrections
          .map(
            (x) =>
              `<span class="reading-note">Read “${escape(x.from)}” as “${escape(x.to)}”.</span> <button type="button" class="text-button reading-alt" data-search-replace="${escape(x.instead)}">Search for “${escape(x.from)}” instead</button>`,
          )
          .join(" ")
      : "";
    if (html + extra !== lastReading) {
      $("#search-reading").innerHTML = html;
      $("#search-extra").innerHTML = extra;
      $("#search-extra").hidden = !extra;
      lastReading = html + extra;
    }
  }
  // One short sentence for screen readers, once typing has paused: "Read
  // as free, Saturday morning. 3 events."
  let announceTimer = null;
  function announce(delay = 1200) {
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => {
      const q = question?.query,
        r = question?.result;
      if (!q || !r) {
        $("#search-status").textContent = "";
        return;
      }
      const n = r.total ?? r.results.length;
      $("#search-status").textContent =
        (q.chips.length
          ? "Read as " + q.chips.map((c) => c.label.replace(/[“”]/g, "")).join(", ") + ". "
          : "") +
        n +
        (n === 1 ? " event." : " events.") +
        (r.relaxed ? " " + r.relaxed + "." : "") +
        (r.note ? " " + r.note : "") +
        (r.unmatched?.length && !n ? " Nothing mentions " + r.unmatched.join(" or ") + "." : "");
    }, delay);
  }
  function setQuestion(text) {
    $("#search").value = text;
    includeUnpriced = false;
    includeNearby = false;
    limit = 45;
    render();
    syncAddress();
    announce(300);
  }
  // Each category's colour, from the site's settings: set once, as rules for
  // [data-cat] in a constructed style sheet (so a strict content security
  // policy allows it), the high-contrast colour for prefers-contrast. A shape
  // marks each category too, so colour is never the only sign.
  // The first eight categories each have a shape of their own; from the
  // ninth on they repeat (the name is always shown too).
  const SHAPES = ["circle", "square", "triangle", "diamond", "plus", "down", "bar", "star"];
  const categoryOf = new Map(CATEGORIES.map((c) => [c.key, c]));
  (() => {
    const hex = (v) => /^#[0-9a-f]{6}$/i.test(String(v || ""));
    let css = "";
    for (const c of CATEGORIES) {
      if (!/^[a-z0-9][a-z0-9_-]*$/.test(c.key)) continue;
      const at = `[data-cat="${c.key}"]`;
      if (hex(c.color)) css += `${at}{--cat:${c.color}}`;
      if (hex(c.contrast))
        css += `@media (prefers-contrast: more){${at}{--cat:${c.contrast}}}`;
    }
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    } catch {
      // An older browser: every category in the page's own colour, still
      // with its shape and name.
    }
  })();
  const mark = (key) =>
    `<span class="cat-mark" data-shape="${SHAPES[(categoryOf.get(key)?.index || 0) % SHAPES.length]}" aria-hidden="true"></span>`;
  // The category on an event: its mark and its name.
  function categoryTag(e) {
    return `<span class="event-cat">${mark(e.category)}${escape(categoryLabel(e.category))}</span>`;
  }
  // The chips and the town switch, from the counts of the last render
  // (facets: null in views the chips do not apply to). Chips are updated in
  // place, their pressed state and count, so a tap redraws only what changed
  // and the keyboard focus stays where it is.
  function renderFacets() {
    const on = !!facets;
    $("#town-switch").hidden = !on || !hasNearby;
    if (!on) {
      $("#category-filter").hidden = true;
      $("#source-filter").hidden = true;
      $("#town-hint").hidden = true;
      return;
    }
    // A group with no chips (no events at all) is not shown.
    const categoryChips = F.categoryChips(sel, CATEGORIES, facets.category, asking());
    $("#category-filter").hidden = !categoryChips.length;
    $("#calendar-main")?.classList.toggle(
      "cat-active",
      !!(sel.catOnly || sel.catNot.size || sel.school),
    );
    drawChips(
      $("#category-chips"),
      categoryChips,
      (c) =>
        `<button type="button" class="chip cat-chip" data-chip="${escape(c.key)}" data-cat="${escape(c.key)}" aria-pressed="${c.on}">${mark(c.key)}<span class="chip-label">${escape(c.label)}</span> <span class="chip-count">${c.count}</span><span class="sr-only"> ${c.count === 1 ? "event" : "events"}</span></button>`,
    );
    // Many organizations: the biggest few, and any set apart from the rest
    // (hidden, or chosen by name), until "Show all" is pressed.
    const all = F.sourceChips(sel, sourceNames, facets.source),
      apart = (c) => (sel.srcOnly ? c.on : !c.on),
      few = all.filter((c, i) => i < SOURCES_FEW || apart(c)),
      many = few.length < all.length;
    $("#source-filter").hidden = !all.length;
    drawChips(
      $("#source-chips"),
      sourcesOpen || !many ? all : few,
      (c) =>
        `<button type="button" class="chip src-chip" data-chip="${escape(c.key)}" aria-pressed="${c.on}"><span class="chip-label">${escape(c.label)}</span> <span class="chip-count">${c.count}</span><span class="sr-only"> ${c.count === 1 ? "event" : "events"}</span></button>`,
    );
    const more = $("#sources-more");
    more.hidden = !many;
    if (many) {
      const text = sourcesOpen ? "Show fewer" : "Show all " + all.length + " organizations";
      if (more.textContent !== text) more.textContent = text;
      more.setAttribute("aria-expanded", sourcesOpen);
    }
    renderTown();
  }
  function drawChips(box, chips, html) {
    const keys = chips.map((c) => c.key).join("\n");
    if (box.dataset.keys !== keys) {
      const focused = box.contains(document.activeElement)
        ? document.activeElement.dataset.chip
        : null;
      box.innerHTML = chips.map(html).join("");
      box.dataset.keys = keys;
      if (focused != null)
        [...box.children].find((b) => b.dataset.chip === focused)?.focus();
    }
    chips.forEach((c, i) => {
      const b = box.children[i];
      if (!b) return;
      if (b.getAttribute("aria-pressed") !== String(c.on))
        b.setAttribute("aria-pressed", c.on);
      const n = b.querySelector(".chip-count");
      if (n.textContent !== String(c.count)) n.textContent = c.count;
    });
  }
  // The town switch: this town only, or with the nearby towns, each with
  // its count; and, while nearby events are hidden, how many and where.
  function renderTown() {
    const t = facets.town;
    // When a search question automatically includes nearby towns (site
    // setting search.nearby="include"), reflect that honestly in the switch
    // instead of keeping "This town only" highlighted above nearby results.
    const showingNearby =
      sel.nearby ||
      (!!question &&
        (includeNearby || (SITE.search?.nearby || "include") === "include"));
    const isUnfilteredMonth =
      view === "agenda" &&
      layout !== "month" &&
      !question &&
      !range &&
      !$("#ondate").value &&
      !sel.catOnly &&
      !sel.catNot?.size &&
      !sel.school &&
      !sel.srcOnly &&
      !sel.srcNot?.size &&
      !Object.values(quick).some(Boolean) &&
      !$("#age").value;
    const monthKey = $("#month").value;
    const hasMonthHint =
      !nearbyLoaded && hasNearby && isUnfilteredMonth && monthKey in nearbyByMonth;
    const hideNearbyCount = !nearbyLoaded && hasNearby && !hasMonthHint;
    const nearbyTotal = hasMonthHint ? nearbyByMonth[monthKey] : t.nearby;
    for (const [id, pressed, n, hideCount] of [
      ["#town-home", !showingNearby, t.home, false],
      ["#town-nearby", showingNearby, nearbyTotal, hideNearbyCount],
    ]) {
      const b = $(id);
      if (b.getAttribute("aria-pressed") !== String(pressed))
        b.setAttribute("aria-pressed", pressed);
      const c = b.querySelector(".chip-count");
      const sr = b.querySelector(".sr-only");
      c.hidden = hideCount;
      if (sr) sr.hidden = hideCount;
      if (!hideCount && c.textContent !== String(n)) c.textContent = n;
    }
    // Not for a question: its own note says what it left out.
    const hidden = !sel.nearby && !question ? facets.nearby : [];
    const hint = $("#town-hint");
    hint.hidden = !hidden.length;
    if (hidden.length) {
      const text =
        hidden.length +
        " more from " +
        F.townList(F.townsOf(hidden, SITE.locality?.nearby_towns)) +
        " one tap away";
      if (hint.dataset.text !== text) {
        $("#town-hint-button").textContent = text;
        hint.dataset.text = text;
      }
    }
  }
  // The page's state as filters.js has it, and back.
  function snapshot() {
    const s = F.copy(sel);
    s.q = $("#search").value.trim();
    s.view = view;
    s.layout = layout;
    s.range = range;
    s.month = $("#month").value;
    s.date = $("#ondate").value;
    s.age = $("#age").value;
    s.quick = { ...quick };
    return s;
  }
  function apply(s) {
    sel = F.copy(s);
    $("#search").value = s.q;
    view = s.view;
    layout = s.layout;
    range = s.range;
    $("#month").value = s.month || today.slice(0, 7);
    $("#ondate").value = s.date;
    $("#age").value = s.age;
    for (const k of Object.keys(quick)) delete quick[k];
    Object.assign(quick, s.quick);
    syncSwitches();
  }
  // The categories and organizations the chips show, for the closest
  // request (a question about something: filters.js decides school-day
  // notices as for the list).
  function chipParams() {
    return F.ask(sel, {
      categories: CATEGORY_KEYS,
      sources: sources.map((s) => s.key),
    });
  }
  // The keys the calendar has (the organizations once the events are in)
  // and this month, the default.
  function addressContext() {
    return {
      categories: CATEGORY_KEYS,
      sources: loaded ? sources.map((s) => s.key) : null,
      month: today.slice(0, 7),
      asking: asking(),
    };
  }
  // The controls that show `sel` besides the chips.
  function syncSwitches() {
    $("#school-layer").checked = F.schoolDates(sel, asking());
  }
  // The address of what the page shows, written on every render. Only the
  // page's own parameters change (filters.js, OWN), and only when what is
  // shown changed; a host's own stay byte for byte. A new place (a section,
  // the list or the month, another month or day) is a step of its own that
  // back returns to; a filter's change replaces the current step. event=
  // and plan= leave with their pop-up or view (linkParams).
  function syncAddress() {
    const ctx = addressContext();
    // The two trivial forms folded (every category or organization
    // listed); nothing shown changes.
    sel.view = view;
    F.settle(sel, ctx);
    syncSwitches();
    const now = snapshot(),
      was = F.settle(F.read(location.search, ctx), ctx);
    let qs = location.search.replace(/^\?/, "");
    if (!F.same(was, now, ctx)) qs = F.write(now, ctx, qs);
    const drop = linkParams();
    if (drop.length) qs = F.edit(qs, [], drop);
    // Leaving a shared plan is a step of its own too: back shows it again.
    const leftPlan = planShown && !(view === "plan" && sharedPlan);
    planShown = view === "plan" && !!sharedPlan;
    const pushNow = forcePushAddress;
    forcePushAddress = false;
    const url = location.pathname + (qs ? "?" + qs : "") + location.hash;
    if (url === location.pathname + location.search + location.hash) return;
    try {
      history[leftPlan || F.moved(was, now, ctx) || pushNow ? "pushState" : "replaceState"](null, "", url);
    } catch {
      // A browser that refuses (too many changes in a short time): the
      // page still works; the address catches up on the next change.
    }
  }
  // A shared event (event=) stays in the address while its details are
  // open, a shared plan (plan=) while it is shown; a link copied after
  // that does not open them again.
  function linkParams() {
    if (!linksOpened) return [];
    const drop = [];
    if (!$("#detail-dialog").open) drop.push("event");
    if (!(view === "plan" && sharedPlan)) drop.push("plan");
    return drop;
  }
  // Back and forward: the page as that address says.
  window.addEventListener("popstate", () => {
    apply(F.read(location.search, addressContext()));
    limit = 45;
    includeUnpriced = false;
    includeNearby = false;
    // Back to the shared plan's own step: the plan again (fetched again if
    // the page has let it go).
    const plan = new URLSearchParams(location.search).get("plan");
    if (plan && sharedPlan?.link !== plan) return openSharedPlan(plan);
    if (plan) view = "plan";
    render();
  });
  // A shared event's details closed: event= leaves the address.
  $("#detail-dialog").addEventListener("close", () => {
    if (loaded) syncAddress();
  });
  // Client-side "Happening now" / "Starts in Xm" badge for today's events.
  function nowMinutesLocal() {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: TZ,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date());
    const h = Number(parts.find((p) => p.type === "hour")?.value || 0);
    const m = Number(parts.find((p) => p.type === "minute")?.value || 0);
    return h * 60 + m;
  }
  function liveBadge(e) {
    if (e.date !== today || e.status !== "scheduled" || e.all_day || !e.time)
      return "";
    const [sh, sm] = e.time.split(":").map(Number);
    if (!Number.isFinite(sh)) return "";
    const start = sh * 60 + (sm || 0);
    const now = nowMinutesLocal();
    let end = start + 60;
    if (e.end_time) {
      const [eh, em] = e.end_time.split(":").map(Number);
      if (Number.isFinite(eh)) end = eh * 60 + (em || 0);
      if (end <= start) end = start + 60;
    }
    if (now >= start && now < end)
      return '<span class="live-badge now">Happening now</span>';
    const diff = start - now;
    if (diff > 0 && diff <= 120) {
      const label =
        diff >= 60
          ? Math.floor(diff / 60) + "h" + (diff % 60 ? " " + (diff % 60) + "m" : "")
          : diff + "m";
      return `<span class="live-badge soon">Starts in ${label}</span>`;
    }
    return "";
  }
  function signupLink(e) {
    if (e.status && e.status !== "scheduled") return null;
    const isReg = ["required", "waitlist", "opens-soon"].includes(e.registration);
    const url = e.registration_url || (isReg ? e.url : "");
    if (!url) return null;
    const paid =
      !!e.cost &&
      !/^(?:free\b|\$0(?:\.00)?\b)/i.test(String(e.cost).trim()) &&
      !/^\s*(?:suggested |optional )?donations?\b/i.test(String(e.cost).trim());
    const label =
      e.registration === "waitlist"
        ? "Join the waitlist"
        : e.registration === "closed"
          ? "Check registration"
          : paid
            ? "Tickets & sign-up"
            : "Register with the organizer";
    const short =
      e.registration === "waitlist"
        ? "Waitlist"
        : paid
          ? "Tickets"
          : "Register";
    return { url, label, short };
  }
  const UNMAPPABLE_PLACE_RE =
    /^(?:online|virtual|zoom|remote|webinar|tbd|tba|n\/a|none|various(?:\s+locations?)?|multiple\s+locations?|home|united\s+states|u\.?s\.?a?\.?|everywhere|anywhere|district[- ]?wide|all\s+schools|see\s+description|check\s+(?:with\s+)?organizer)$/i;
  const ROOM_ONLY_RE =
    /\b(?:room|hall|gym|gymnasium|auditorium|gallery|studio|floor|basement|lobby|patio|terrace|courtyard|wing|annex|cafeteria|media\s+center|meeting\s+room|community\s+room|program\s+room|board\s+room|conference\s+room|multi[- ]?purpose)\b/i;
  function directionsQuery(e) {
    if ((e.setting === "online" && !onlineRead(e)) || !hasVenue(e)) return "";
    let loc = String(e.location || "")
      .replace(/\s+/g, " ")
      .replace(
        /\s*\([^)]*\b(?:room|floor|hall|gym|gymnasium|auditorium|theater|theatre|gallery|studio|lobby|wing|annex|level|basement|cafeteria|terrace|patio|lawn|courtyard|stage|tent|lounge|deck)\b[^)]*\)\s*$/i,
        "",
      )
      .replace(/^[\s,\-–—·]+|[\s,\-–—·]+$/g, "");
    if (!loc || UNMAPPABLE_PLACE_RE.test(loc)) return "";
    const hasStreetOrRegion =
      /\b\d+\s+[A-Za-z]/.test(loc) || /,|\b[A-Z]{2}\b|\b\d{5}\b/.test(loc);
    if (!hasStreetOrRegion && ROOM_ONLY_RE.test(loc) && e.source) {
      const src = String(e.source)
        .replace(/\s*\([^)]*\)\s*/g, " ")
        .replace(/\s+Athletics\b/i, "")
        .trim();
      if (src && !loc.toLowerCase().includes(src.toLowerCase()) && !/^(?:community|village meetings|hear it there)$/i.test(src)) {
        loc = src;
      }
    }
    const homePlace = SITE.locality?.home_label || PLACE;
    if (
      e.locality !== "nearby" &&
      homePlace &&
      !/\b[A-Z]{2}\b|\b\d{5}\b/.test(loc)
    ) {
      const low = loc.toLowerCase();
      const knownPlaces = [
        homePlace,
        PLACE,
        ...(SITE.locality?.nearby_towns || []),
      ]
        .filter(Boolean)
        .map((p) => String(p).toLowerCase());
      if (!knownPlaces.some((p) => low.includes(p))) {
        loc += ", " + homePlace;
      }
    }
    return loc;
  }
  function directionsLink(e) {
    const dest = directionsQuery(e);
    if (!dest) return null;
    const q = encodeURIComponent(dest);
    const hasNav = typeof navigator !== "undefined";
    const ua = hasNav ? navigator.userAgent || "" : "";
    const uaPlatform = hasNav ? navigator.userAgentData?.platform || "" : "";
    const navPlatform = hasNav ? navigator.platform || "" : "";
    const maxTouch = hasNav ? navigator.maxTouchPoints || 0 : 0;
    const isAndroid = /Android/i.test(ua) || /Android/i.test(uaPlatform);
    const isApple =
      !isAndroid &&
      (/iPhone|iPad|iPod/i.test(ua) ||
        /^(?:iOS|macOS)$/i.test(uaPlatform) ||
        (navPlatform === "MacIntel" && maxTouch > 1) ||
        /Macintosh|Mac OS X/i.test(ua));
    if (isAndroid) {
      return { url: "geo:0,0?q=" + q, external: false, dest };
    }
    if (isApple) {
      return { url: "https://maps.apple.com/?daddr=" + q, external: true, dest };
    }
    return {
      url: "https://www.google.com/maps/dir/?api=1&destination=" + q,
      external: true,
      dest,
    };
  }
  function card(e) {
    const checked = saved.has(e.id);
    const reg = signupLink(e);
    const dir = directionsLink(e);
    return `<article class="event-row ${e.category === "schools" ? "school" : e.category === "government" ? "civic" : ""}" data-cat="${escape(e.category)}"><div class="event-body"><div class="event-meta"><span class="time">${e.all_day ? "All day" : timeLabel(e.time)}${e.end_time ? " – " + timeLabel(e.end_time) : ""}</span>${liveBadge(e)}${categoryTag(e)}${e.locality === "nearby" ? "<span>Nearby</span>" : ""}${e.changes?.length ? "<span>Updated</span>" : ""}</div><h3><button class="event-title" data-event="${escape(e.id)}">${escape(e.title)}</button></h3><p class="event-place">${placeHTML(e, "Location not provided")}</p>${question && e.description ? `<p class="event-snippet">${escape(shorten(e.description, 160))}</p>` : ""}<div class="event-tags">${tags(e)}</div>${moreDates(e)}${view === "registration" ? `<p class="tiny">${e.registration_deadline ? "Registration deadline: " + escape(e.registration_deadline.replace("T", " ")) : e.registration_opens ? "Registration opens: " + escape(e.registration_opens.replace("T", " ")) : "Confirmed waitlist"}</p>` : ""}<div class="row-actions">${reg ? `<a href="${escape(reg.url)}" target="_blank" rel="noopener">${escape(reg.short)} ↗</a>` : ""}${dir ? `<a class="directions-link" href="${escape(dir.url)}"${dir.external ? ' target="_blank" rel="noopener"' : ""} aria-label="${escape("Directions to " + dir.dest)}">Directions ↗</a>` : ""}<a href="${escape(googleCalendarUrl(e))}" target="_blank" rel="noopener">+ Google Calendar</a><button data-event="${escape(e.id)}">Details ↗</button></div>${e.category === "government" && ["agenda_url", "packet_url", "watch_url", "minutes_url", "reporting_url"].some((k) => e[k]) ? `<div class="row-actions meeting-links">${[["agenda_url", "Agenda"], ["packet_url", "Packet"], ["watch_url", "Watch"], ["minutes_url", "Minutes"], ["reporting_url", "Coverage"]].filter(([k]) => e[k]).map(([k, name]) => `<a href="${escape(e[k])}" target="_blank" rel="noopener" aria-label="${escape(`${name}: ${e.title}, ${dateLabel(e.date)} (opens in a new tab)`)}">${name}</a>`).join("")}</div>` : ""}<p class="event-source">${escape(e.source)}${e.source_key === "community" ? " · added by a member" : ""}</p></div><button class="event-save ${checked ? "saved" : ""}" data-save="${escape(e.id)}" aria-label="${checked ? "Remove from" : "Save to"} my plan: ${escape(e.title)}" aria-pressed="${checked}">${checked ? "✓" : "+"}</button></article>`;
  }
  const viewNames = {
    updates: "Your updates",
    agenda: "Coming up",
    registration: "Register now, attend later",
    schools: "School-day planning",
    newcomer: "New here? Start here",
    plan: "Your plan",
    mine: "Your events",
  };
  function clearFilter(key) {
    if (key === "all") {
      reset();
      return;
    }
    if (key === "range") range = "";
    else if (key in quick) delete quick[key];
    else if (key === "nearby") sel.nearby = false;
    else if (key === "school-layer") sel.school = false;
    else if (key === "categories") {
      if (sel.catOnly) F.defaultCategories(sel);
      else sel.catNot = new Set();
    } else if (key === "sources") F.allSources(sel);
    else $("#" + key).value = "";
    syncSwitches();
    limit = 45;
  }
  // "School sports", "School sports and Community", "3 organizations".
  function names(keys, label, many) {
    const list = [...keys].map(label);
    return list.length > 2 ? list.length + " " + many : list.join(" and ");
  }
  const categoryLabel = (k) => categoryOf.get(k)?.label || k;
  const sourceLabel = (k) => sourceNames.get(k) || k;
  function renderControls() {
    const ordinary = !["plan", "mine", "updates"].includes(view);
    if (!loaded || view === "updates") {
      facets = null;
      renderFacets();
    }
    $$("[data-range]").forEach((button) => {
      const selected = button.dataset.range === range;
      button.classList.toggle("selected", selected);
      button.setAttribute("aria-pressed", selected);
    });
    const chips = [];
    const labels = {
      free: "Free",
      kids: "Kids",
      adults: "Adults",
      seniors: "Seniors",
      indoors: "Indoors",
      dropin: "No registration",
    };
    for (const [key, label] of Object.entries(labels)) {
      const btn = document.querySelector('[data-filter="' + key + '"]');
      if (btn) btn.setAttribute("aria-pressed", !!quick[key]);
      if (quick[key]) chips.push([key, label]);
    }
    if (range) {
      const rangeLabels = {
        today: "Today",
        tonight: "Tonight",
        tomorrow: "Tomorrow",
        weekend: "This weekend",
      };
      chips.push(["range", rangeLabels[range] || range]);
    }
    if ($("#search").value.trim())
      chips.push(["search", "“" + $("#search").value.trim() + "”"]);
    if ($("#age").value) chips.push(["age", "Age " + $("#age").value]);
    if ($("#ondate").value)
      chips.push(["ondate", dateLabel($("#ondate").value)]);
    if (sel.catOnly)
      chips.push([
        "categories",
        sel.catOnly.size
          ? "Only " + names(sel.catOnly, categoryLabel, "categories")
          : "No categories",
      ]);
    else if (sel.catNot.size)
      chips.push([
        "categories",
        "Hiding " + names(sel.catNot, categoryLabel, "categories"),
      ]);
    if (sel.srcOnly)
      chips.push([
        "sources",
        sel.srcOnly.size
          ? "Only " + names(sel.srcOnly, sourceLabel, "organizations")
          : "No organizations",
      ]);
    else if (sel.srcNot.size)
      chips.push([
        "sources",
        "Hiding " + names(sel.srcNot, sourceLabel, "organizations"),
      ]);
    if (sel.nearby) chips.push(["nearby", "Nearby towns"]);
    // School-day notices asked for (not the ones a section, organizations
    // or a question show by themselves).
    if (!sel.catOnly && sel.school && !sel.catNot.has(F.SCHOOLS))
      chips.push(["school-layer", "School notices"]);
    $("#active-filters").hidden = !ordinary || !chips.length;
    $("#active-filters").innerHTML =
      chips
        .map(
          ([key, label]) =>
            '<button data-clear-filter="' +
            key +
            '" aria-label="Remove filter: ' +
            escape(label) +
            '">' +
            escape(label) +
            '<span aria-hidden="true">×</span></button>',
        )
        .join("") +
      (chips.length > 1
        ? '<button data-clear-filter="all" class="clear-all">Clear all</button>'
        : "");
    $$("[data-view]").forEach((b) => {
      b.classList.toggle("active", b.dataset.view === view);
      b.setAttribute("aria-pressed", b.dataset.view === view);
    });
    $(".views").hidden = !["agenda", "schools", "newcomer"].includes(view);
    $(".date-nav").hidden = !["agenda", "schools", "newcomer"].includes(view);
    $("#today").hidden = !["agenda", "schools", "newcomer"].includes(view);
    $("#week-ribbon").hidden =
      view !== "agenda" || layout !== "list" || !loaded || !!question;
    if ($("#week-ribbon").hidden) return;
    const month = $("#month").value;
    let first = month === today.slice(0, 7) ? today : month + "-01";
    const selected = $("#ondate").value;
    if (selected && (selected < first || selected > plus(first, 6)))
      first = selected;
    const q = filters(),
      ok = shown(false);
    const pool = events.filter(
      (e) => matches(e, q) && ok.cat(e) && ok.src(e) && ok.town(e),
    );
    const wxSvg = (d) =>
      `<svg class="wx-ic" viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
    const wxGlyph = {
      sun: wxSvg('<circle cx="8" cy="8" r="3"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4"/>'),
      partly: wxSvg('<circle cx="6" cy="6" r="2.4"/><path d="M6 1.8v1.2M1.8 6H3M3 3l.9.9M9 3l-.9.9"/><path d="M5.5 13h6.3a2.4 2.4 0 0 0 .3-4.8A3.2 3.2 0 0 0 6 7.5a2.6 2.6 0 0 0-.5 5.5z" fill="var(--paper)"/>'),
      cloud: wxSvg('<path d="M4.5 12.5h7.3a2.6 2.6 0 0 0 .3-5.2A3.6 3.6 0 0 0 5.3 6.2a3 3 0 0 0-.8 6.3z"/>'),
      rain: wxSvg('<path d="M4.5 9.5h7.2a2.3 2.3 0 0 0 .3-4.6A3.2 3.2 0 0 0 5.8 4a2.7 2.7 0 0 0-1.3 5.5z"/><path d="M5.5 12l-.8 2.2M8.5 12l-.8 2.2M11.5 12l-.8 2.2"/>'),
      snow: wxSvg('<path d="M4.5 9.5h7.2a2.3 2.3 0 0 0 .3-4.6A3.2 3.2 0 0 0 5.8 4a2.7 2.7 0 0 0-1.3 5.5z"/><circle cx="5.5" cy="13" r=".7" fill="currentColor"/><circle cx="8.5" cy="13.8" r=".7" fill="currentColor"/><circle cx="11.5" cy="13" r=".7" fill="currentColor"/>'),
      storm: wxSvg('<path d="M4.5 9h7.2a2.3 2.3 0 0 0 .3-4.6A3.2 3.2 0 0 0 5.8 3.5a2.7 2.7 0 0 0-1.3 5.5z"/><path d="M8.5 9.5l-1.5 3h2l-1 2.5"/>'),
      fog: wxSvg('<path d="M3 6h10M2 9h12M4 12h8"/>'),
    };
    const tomorrow = plus(today, 1);
    $("#week-ribbon").innerHTML =
      '<p class="ribbon-label">A little room in your week</p><div class="week-days">' +
      Array.from({ length: 7 }, (_, i) => {
        const date = plus(first, i),
          count = pool.filter((e) => onDay(e, date)).length,
          wx = weatherDays[date] || null,
          wxHtml =
            wx && Number.isFinite(wx.temp)
              ? `<span class="week-wx${wx.precip >= 50 ? " is-wet" : ""}" title="${escape(`${wx.temp}°${wx.unit || "F"} · ${wx.short}${wx.precip >= 30 ? ` (${wx.precip}% precip)` : ""} — National Weather Service`)}" aria-hidden="true">${wxGlyph[wx.icon] || "☀"} ${wx.temp}°</span>`
              : "",
          chosen =
            selected === date ||
            ((range === "today" || range === "tonight") && date === today) ||
            (range === "tomorrow" && date === tomorrow) ||
            (range === "weekend" &&
              date >= weekend()[0] &&
              date <= weekend()[1]);
        return (
          '<button class="week-day" data-date="' +
          date +
          '" aria-pressed="' +
          chosen +
          '" aria-label="' +
          escape(
            dateLabel(date) +
              ", " +
              count +
              " " +
              (count === 1 ? "event" : "events") +
              (wx && Number.isFinite(wx.temp)
                ? `, ${wx.temp}°${wx.unit || "F"} ${wx.short}`
                : ""),
          ) +
          '"><span>' +
          escape(
            date === today ? "Today" : dateLabel(date, { weekday: "short" }),
          ) +
          "</span><strong>" +
          Number(date.slice(8)) +
          "</strong>" +
          wxHtml +
          "<small>" +
          count +
          " " +
          (count === 1 ? "event" : "events") +
          "</small></button>"
        );
      }).join("") +
      "</div>";
  }
  // Closest in meaning (docs/meaning.md). When the site has it on
  // (SITE.closest) and a question's main list is empty, the page asks the
  // server once, after a pause, for the events nearest to it in meaning
  // (GET search, its `closest` part) and draws them last, under a heading of
  // their own, apart from the answers. Typing never waits for it, a new
  // question cancels it, and a failure shows nothing. Off: nothing at all.
  const closest = { key: "", timer: null, ctrl: null, kept: new Map() };
  // The request for the question on the page, or "" when none is due: off,
  // no question, not the main view, answers in the main list, or nothing
  // asked about but dates, people or a price.
  function closestKey() {
    const r = question?.result,
      q = question?.query,
      text = $("#search").value.trim().slice(0, 160);
    if (!SITE.closest || !SEARCH || !r || !q || !text || view !== "agenda") return "";
    if (!Array.isArray(r.results) || r.results.some((x) => (x.tier || 1) === 1)) return "";
    if (!(q.words?.length || q.subjects?.length)) return "";
    // (closest=1: the server works out `closest` only when asked.)
    const p = new URLSearchParams({ q: text, limit: "1", closest: "1" });
    // The page's own buttons and menus, as for its own answer.
    for (const [k, v] of Object.entries(filters()))
      if (k !== "q" && k !== "nearby" && v !== false && v !== "" && v != null) p.set(k, v === true ? "1" : String(v));
    // The categories and organizations the chips show, the towns the
    // switch shows.
    for (const [k, v] of chipParams()) p.set(k, v);
    if (sel.nearby || includeNearby) p.set("nearby", "1");
    // The page's own date when the question names none.
    if (!q.dated) {
      const [from, to] = $("#ondate").value
        ? [$("#ondate").value, $("#ondate").value]
        : range === "today"
          ? [today, today]
          : range === "weekend"
            ? weekend()
            : [];
      if (from) p.set("from", from);
      if (to) p.set("to", to);
    }
    return "search?" + p;
  }
  // Called on every render: asks, after a pause, or draws what came back.
  function closestFor() {
    const key = closestKey();
    if (key !== closest.key) {
      clearTimeout(closest.timer);
      closest.ctrl?.abort();
      closest.timer = closest.ctrl = null;
      closest.key = key;
    }
    if (!key) return;
    // Events found are kept; "nothing" for a minute; a failure not at all.
    const kept = closest.kept.get(key);
    if (kept && !kept.found.results.length && Date.now() - kept.at >= 60000) closest.kept.delete(key);
    else if (kept) {
      // After this render has drawn the list.
      queueMicrotask(() => {
        if (closestKey() === key) drawClosest(kept.found);
      });
      return;
    }
    if (closest.timer || closest.ctrl) return;
    closest.timer = setTimeout(() => askClosest(key), 700);
  }
  async function askClosest(key) {
    closest.timer = null;
    if (closestKey() !== key) return;
    const ctrl = new AbortController();
    closest.ctrl = ctrl;
    let found = null;
    try {
      const r = await fetch(API + key, { signal: ctrl.signal, headers: { Accept: "application/json" } });
      // (Another status: a failure.)
      const d = r.ok ? await r.json() : null;
      if (d) found = d.closest && Array.isArray(d.closest.results) ? d.closest : { results: [], events: [] };
    } catch {
      // Cancelled for a new question, or a failure.
    } finally {
      if (closest.ctrl === ctrl) closest.ctrl = null;
    }
    // A failure shows nothing and is not kept: asked again on a later render.
    if (!found) return;
    if (closest.kept.size >= 30) closest.kept.delete(closest.kept.keys().next().value);
    closest.kept.set(key, { found, at: Date.now() });
    if (closest.key === key && closestKey() === key) drawClosest(found);
  }
  // Last on the page, quieter than answers: each event in its normal row.
  function drawClosest(found) {
    const box = $("#events");
    box.querySelector(".closest")?.remove();
    const page = !question?.query?.dated && ($("#ondate").value || range);
    const rows = (found.results || [])
      .map((r, i) => {
        const e = get(r.id) || found.events?.[i];
        if (!e || e.id !== r.id) return "";
        // (The page's own date, read as the page reads it.)
        if (page && !($("#ondate").value ? onDay(e, $("#ondate").value) : range === "today" ? onDay(e, today) : inWeekend([e]).length)) return "";
        question.more?.set(e.id, Array.isArray(r.more) ? r.more : []);
        // Under its day, as in the list (in month view too: these may be
        // in another month).
        const day = String(r.date || e.date);
        return `<section class="day-group"><div class="date-stamp"><small>${escape(dateLabel(day, { weekday: "short" }))}</small><strong>${Number(day.slice(8))}</strong><small>${escape(dateLabel(day, { month: "short" }))}</small></div><div>${card(e)}</div></section>`;
      })
      .filter(Boolean);
    if (!rows.length) return;
    box.insertAdjacentHTML(
      "beforeend",
      `<section class="closest" aria-labelledby="closest-title"><h3 class="closest-title" id="closest-title">Nothing matches exactly. Closest in meaning:</h3><p class="closest-note">Not answers: the events nearest in meaning to the question, for you to judge.</p>${rows.join("")}</section>`,
    );
  }
  function render() {
    readQuestion();
    // (The section shown decides school-day notices too: filters.js.)
    sel.view = view;
    if (loaded) syncAddress();
    queueBars();
    renderReading();
    const focusedSave = document.activeElement?.dataset?.save;
    if (focusedSave)
      queueMicrotask(() => {
        const scope = $$("dialog[open]").at(-1) || document;
        const target = scope.querySelector(
          '[data-save="' + CSS.escape(focusedSave) + '"]',
        );
        (target || $("#view-title")).focus({ preventScroll: true });
      });
    if (loaded && !pastLoaded && needsPast()) loadPast();
    renderControls();
    if (!loaded) {
      $("#events").innerHTML =
        '<div class="loading"><span class="loading-orbit" aria-hidden="true"></span><p>Gathering the community calendar…</p></div>';
      return;
    }
    if (view === "updates") {
      renderUpdates();
      return;
    }

    $$("[data-range]").forEach((b) => {
      b.classList.toggle("selected", b.dataset.range === range);
      b.setAttribute("aria-pressed", b.dataset.range === range);
    });
    $("#plan-count").textContent = saved.size;
    $("#view-title").textContent =
      range === "weekend" && view === "agenda"
        ? "A weekend around " + (PLACE || "town")
        : range === "today" && view === "agenda"
          ? "Today " + (PLACE ? "in " + PLACE : "around town")
          : range === "tonight" && view === "agenda"
            ? "Tonight " + (PLACE ? "in " + PLACE : "around town")
            : range === "tomorrow" && view === "agenda"
              ? "Tomorrow " + (PLACE ? "in " + PLACE : "around town")
              : viewNames[view];
    if (view === "agenda" && $("#ondate").value)
      $("#view-title").textContent = dateLabel($("#ondate").value);
    $$("[data-view]").forEach((b) =>
      b.classList.toggle("active", b.dataset.view === view),
    );
    $("#list-view").setAttribute("aria-pressed", layout === "list");
    $("#month-view").setAttribute("aria-pressed", layout === "month");
    if ($("#places-view"))
      $("#places-view").setAttribute("aria-pressed", layout === "places");
    $("#age-note").hidden = !$("#age").value;
    const list = active();
    renderFacets();
    // (Drawn after this render, when due: see closestFor.)
    closestFor();
    $("#result-count").textContent =
      list.length + " " + (list.length === 1 ? "event" : "events");
    $("#more").hidden =
      layout === "month" || layout === "places" || list.length <= limit;
    $("#view-description").innerHTML =
      view === "registration"
        ? '<p class="view-note">Openings and deadlines in the next seven days, plus confirmed waitlists. <strong>Save a registration reminder separately from the event.</strong></p>'
        : view === "schools"
          ? '<p class="view-note">School dates carry their own colour and mark. Choose a school closure below to find community activities on that day.</p>'
          : view === "newcomer"
            ? '<p class="view-note">A little easier to walk through the door. These events have organizer-provided details about joining in.</p>'
            : view === "plan"
              ? '<p class="view-note">Saved on this device, with no account needed. Share a link so everyone has the same plan.</p><div class="plan-tools"><button class="primary" id="share-plan">Share this plan ↗</button><button id="export-plan-ics">Download .ics</button><button id="clear-plan">Clear saved plan</button></div>'
              : view === "mine"
                ? '<p class="view-note">Change or cancel your events here. Each recurring session is independent.</p>'
                : "";
    if (view === "mine")
      $("#view-description").insertAdjacentHTML(
        "beforeend",
        '<div class="plan-tools"><button id="claim-org">Manage an organization</button>' +
          (admin
            ? '<button id="review-queue">Organizer requests & corrections</button>'
            : "") +
          "</div>",
      );
    if (view === "mine") {
      $("#claim-org").onclick = claimOrganization;
      if (admin) $("#review-queue").onclick = reviewQueue;
    }
    if (view === "plan" && sharedPlan) {
      $("#view-title").textContent = sharedPlan.title;
      $("#view-description").innerHTML =
        '<p class="view-note">A shared plan. Your own saved events stay on this device.</p><div class="plan-tools"><button class="primary" id="save-shared">Save all to my plan</button><button id="export-plan-ics">Download .ics</button><button id="own-plan">View my saved plan</button><button id="share-plan">Share this plan ↗</button></div>';
      $("#save-shared").onclick = () => {
        sharedPlan.ids.forEach((id) => saved.add(id));
        updatePlan();
        render();
        toast("Events added to your saved plan.");
      };
      $("#own-plan").onclick = () => {
        sharedPlan = null;
        render();
      };
    }
    if (view === "plan") {
      $("#share-plan").onclick = sharePlan;
      if ($("#export-plan-ics")) {
        $("#export-plan-ics").hidden = !list.length;
        $("#export-plan-ics").onclick = () => downloadPlanICS(list);
      }
      if ($("#clear-plan"))
        $("#clear-plan").onclick = () => {
          saved.clear();
          updatePlan();
          render();
        };
    }
    // An organization or a category chosen by name that has no events at
    // all right now (between seasons, or its listing is down): said plainly.
    // It stays chosen, in the address and in the feed.
    if (facets) {
      const quiet = (keys, has) =>
        [...(keys || [])].filter((k) => !events.some((e) => has(e, k)));
      const words = (a) =>
        a.length > 1 ? a.slice(0, -1).join(", ") + " or " + a.at(-1) : a[0];
      const orgs = quiet(sel.srcOnly, (e, k) => e.source_key === k).map(sourceLabel),
        cats = quiet(sel.catOnly, (e, k) => e.category === k).map(categoryLabel);
      const notes = [];
      if (orgs.length) notes.push(`No events from ${escape(words(orgs))} right now.`);
      if (cats.length) notes.push(`Nothing in ${escape(words(cats))} right now.`);
      if (notes.length)
        $("#view-description").insertAdjacentHTML(
          "beforeend",
          `<p class="view-note quiet-note">${notes.join(" ")}</p>`,
        );
    }
    if (question?.result) {
      const r = question.result;
      let notes = "";
      if (r.unmatched?.length)
        notes += `<p class="view-note search-note">Nothing mentions ${r.unmatched.map((w) => "“" + escape(w) + "”").join(" or ")}${r.total ? ", so the other words were used." : "."}</p>`;
      if (r.relaxed)
        notes += `<p class="view-note search-note">${escape(r.relaxed)}.</p>`;
      if (r.note) notes += `<p class="view-note search-note">${escape(r.note)}</p>`;
      // Month view shows one month; say where the other answers are.
      if (layout === "month" && list.length) {
        const shown = $("#month").value,
          elsewhere = list.filter((e) => e.date.slice(0, 7) !== shown).length;
        if (elsewhere)
          notes += `<p class="view-note search-note">${elsewhere} of ${list.length} ${list.length === 1 ? "answer is" : "answers are"} in other months. <button class="text-button" id="search-as-list">Show all as a list</button></p>`;
      }
      if (r.left_out_nearby || includeNearby)
        notes += `<p class="view-note search-note">${includeNearby ? "Answers in nearby towns are included." : r.left_out_nearby + (r.left_out_nearby === 1 ? " more is" : " more are") + " in nearby towns."} <button class="text-button" id="toggle-nearby">${includeNearby ? "Hide them" : "Show them"}</button></p>`;
      if (r.left_out || includeUnpriced)
        notes += `<p class="view-note search-note">${includeUnpriced ? "Events with no price listed are included." : r.left_out + (r.left_out === 1 ? " more has" : " more have") + " no price listed."} <button class="text-button" id="toggle-unpriced">${includeUnpriced ? "Hide them" : "Show them"}</button></p>`;
      if (notes) {
        $("#view-description").insertAdjacentHTML("beforeend", notes);
        if ($("#search-as-list"))
          $("#search-as-list").onclick = () => {
            layout = "list";
            render();
            $("#view-title").focus({ preventScroll: true });
          };
        if ($("#toggle-nearby"))
          $("#toggle-nearby").onclick = () => {
            includeNearby = !includeNearby;
            render();
            $("#toggle-nearby")?.focus();
          };
        if ($("#toggle-unpriced"))
          $("#toggle-unpriced").onclick = () => {
            includeUnpriced = !includeUnpriced;
            render();
            $("#toggle-unpriced")?.focus();
          };
      }
    }
    if (view === "plan" && list.length > 1 && list.length <= 10) {
      const map = planMap(list);
      if (map)
        $("#view-description .plan-tools").insertAdjacentHTML(
          "beforeend",
          '<a class="plan-map" target="_blank" rel="noopener" href="' +
            escape(map) +
            '">Map this plan ↗</a>',
        );
    }
    if (!list.length) {
      $("#events").innerHTML =
        `<div class="empty"><h3>${view === "plan" ? "Leave a little room for plans." : question ? "Nothing matches that question yet." : "Nothing here just yet."}</h3><p>${view === "plan" ? "Tap the + on an event to build a plan." : question ? "Try fewer words, another day, or remove a part of the question above it." : view === "registration" ? "No verified registration openings, deadlines, or waitlists match these filters. Check the organizer for details." : "Try another date or fewer filters. Unknown ages, cost, or registration rules are never treated as a match."}</p><button id="empty-reset">${view === "plan" ? "Browse events" : "Clear filters"}</button></div>`;
      $("#empty-reset").onclick = () => reset();
      return;
    }
    if (
      layout === "month" &&
      !["registration", "plan", "mine"].includes(view)
    ) {
      renderMonth(list);
      return;
    }
    if (
      layout === "places" &&
      !["registration", "plan", "mine"].includes(view)
    ) {
      renderPlaces(list);
      return;
    }
    const CLOSURE_NOTICE_RE =
      /\b(?:closed for|is closed\b|will be closed\b|library closed\b|city hall closed\b|village hall closed\b|offices? closed\b|early closing\b|closing early\b|closed early\b|holiday closing\b|closed for a private event)\b|\(\s*closed\s*\)/i;
    const softClosures = !question && view === "agenda" && !sel.srcOnly;
    let html = "",
      last = "",
      rows = "",
      closedRows = [];
    const flush = () => {
      if (!last) return;
      const label = dateLabel(last, { weekday: "short" });
      let closureHtml = "";
      if (closedRows.length) {
        const names = closedRows
          .map((ce) => (ce.source ? `${ce.source}: ${ce.title}` : ce.title))
          .slice(0, 2)
          .join(" · ");
        closureHtml = `<details class="day-closures"><summary>${closedRows.length} closure ${closedRows.length === 1 ? "notice" : "notices"} · ${escape(names)}${closedRows.length > 2 ? "…" : ""}</summary><div class="day-closures-list">${closedRows.map(card).join("")}</div></details>`;
      }
      html += `<section class="day-group${last === today ? " is-today" : ""}"><div class="date-stamp"><small>${escape(label)}</small><strong>${Number(last.slice(8))}</strong><small>${escape(dateLabel(last, { month: "short" }))}</small>${last === today ? '<span class="today-label">TODAY</span>' : ""}</div><div>${rows}${closureHtml}</div></section>`;
    };
    const split = question?.split ?? -1;
    list.slice(0, limit).forEach((e, i) => {
      // Answers that only may fit come after a small heading of their own.
      if (i === split) {
        flush();
        last = "";
        rows = "";
        closedRows = [];
        html += '<h3 class="search-tier">Other possible matches</h3>';
      }
      if (e.date !== last) {
        flush();
        last = e.date;
        rows = "";
        closedRows = [];
      }
      if (view === "plan")
        for (const warning of CalendarPlanning.warnings(list, list.indexOf(e)))
          rows += '<p class="plan-warning">' + escape(warning) + "</p>";
      if (
        softClosures &&
        e.category !== "schools" &&
        CLOSURE_NOTICE_RE.test(e.title || "")
      ) {
        closedRows.push(e);
      } else {
        rows += card(e);
      }
    });
    flush();
    $("#events").innerHTML = html;
  }
  function downloadPlanICS(list) {
    if (!list.length) {
      toast("Save an event first.");
      return;
    }
    const esc = (s) =>
      String(s || "")
        .replace(/\\/g, "\\\\")
        .replace(/\r\n?|\n/g, "\\n")
        .replace(/;/g, "\\;")
        .replace(/,/g, "\\,");
    const stamp = new Date()
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}Z/, "Z");
    const base = SITE.base_url || location.origin;
    const host = (SITE.host || location.hostname || "calendar.local").replace(
      /[^a-zA-Z0-9.-]/g,
      "",
    );
    const calName = sharedPlan?.title || (SITE.name || "Community Calendar") + " — My Plan";
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//" + esc(SITE.name || "Community Calendar") + "//Plan//EN",
      "CALSCALE:GREGORIAN",
      "X-WR-CALNAME:" + esc(calName),
      "X-WR-TIMEZONE:" + TZ,
    ];
    for (const e of list) {
      const compact = (d, t) =>
        d.replace(/-/g, "") + (t ? "T" + t.replace(":", "") + "00" : "");
      lines.push(
        "BEGIN:VEVENT",
        "UID:" + esc(e.id) + "@" + host,
        "DTSTAMP:" + stamp,
      );
      if (!e.time || e.all_day) {
        lines.push(
          "DTSTART;VALUE=DATE:" + e.date.replace(/-/g, ""),
          "DTEND;VALUE=DATE:" + plus(e.end_date || e.date, 1).replace(/-/g, ""),
        );
      } else {
        lines.push("DTSTART;TZID=" + TZ + ":" + compact(e.date, e.time));
        if (e.end_time)
          lines.push(
            "DTEND;TZID=" + TZ + ":" + compact(e.end_date || e.date, e.end_time),
          );
      }
      lines.push(
        "SUMMARY:" + esc(e.title),
        "LOCATION:" + esc(placeLabel(e) || e.location || ""),
        "DESCRIPTION:" +
          esc(
            [e.description, base + PAGE_PATH + "?event=" + encodeURIComponent(e.id)]
              .filter(Boolean)
              .join("\n\n"),
          ),
        "URL:" + base + PAGE_PATH + "?event=" + encodeURIComponent(e.id),
        "END:VEVENT",
      );
    }
    lines.push("END:VCALENDAR");
    const blob = new Blob([lines.join("\r\n") + "\r\n"], {
      type: "text/calendar;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "my-plan.ics";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast("Downloaded " + list.length + (list.length === 1 ? " event" : " events") + " (.ics).");
  }
  function planMap(list) {
    const stops = list
      .filter((e) => e.location && !e.location.startsWith("http"))
      .map((e) => e.location);
    if (stops.length < 2) return "";
    const q = new URLSearchParams({
      api: "1",
      origin: stops[0],
      destination: stops.at(-1),
    });
    if (stops.length > 2)
      q.set("waypoints", stops.slice(1, -1).slice(0, 8).join("|"));
    return "https://www.google.com/maps/dir/?" + q;
  }
  function renderPlaces(list) {
    const groups = new Map();
    for (const e of list) {
      const onlineOnly = e.setting === "online" && !onlineRead(e);
      const rawPlace = onlineOnly
        ? "Online"
        : directionsQuery(e) || placeLabel(e) || e.source || "Other places";
      const key = rawPlace.toLowerCase();
      if (!groups.has(key)) {
        groups.set(key, {
          name: rawPlace,
          locality: e.locality,
          dir: onlineOnly ? null : directionsLink(e),
          events: [],
        });
      }
      groups.get(key).events.push(e);
    }
    const sorted = [...groups.values()].sort(
      (a, b) =>
        (a.name === "Online") - (b.name === "Online") ||
        (a.locality === "nearby") - (b.locality === "nearby") ||
        b.events.length - a.events.length ||
        a.name.localeCompare(b.name),
    );
    $("#events").innerHTML =
      `<p class="month-instructions">${sorted.length} ${sorted.length === 1 ? "place" : "places"} with upcoming events. Tap any event for details or open directions in your device’s maps app.</p>` +
      `<div class="places-grid">` +
      sorted
        .map((g) => {
          const items = g.events
            .slice(0, 4)
            .map(
              (ev) =>
                `<li><button class="text-button" data-event="${escape(ev.id)}"><strong>${escape(ev.title)}</strong><span>${escape(dateLabel(ev.date, { weekday: "short", month: "short", day: "numeric" }))}${ev.all_day ? " · All day" : ev.time ? " · " + escape(timeLabel(ev.time)) : ""}</span></button></li>`,
            )
            .join("");
          const more =
            g.events.length > 4
              ? `<p class="tiny places-more">+${g.events.length - 4} more upcoming</p>`
              : "";
          return `<article class="place-card"><div class="place-head"><div><h3>${escape(g.name)}</h3><p class="tiny">${g.events.length} ${g.events.length === 1 ? "event" : "events"}${g.locality === "nearby" ? " · Nearby" : ""}</p></div>${g.dir ? `<a class="directions-link place-dir" href="${escape(g.dir.url)}"${g.dir.external ? ' target="_blank" rel="noopener"' : ""} aria-label="${escape("Directions to " + g.dir.dest)}">Directions ↗</a>` : ""}</div><ul class="place-events">${items}</ul>${more}</article>`;
        })
        .join("") +
      `</div>`;
  }
  function renderMonth(list) {
    const month = $("#month").value,
      start = new Date(month + "-01T12:00:00Z"),
      days = new Date(
        start.getUTCFullYear(),
        start.getUTCMonth() + 1,
        0,
      ).getDate();
    let html =
      '<div class="month-grid">' +
      ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
        .map((d) => `<div class="month-weekday">${d}</div>`)
        .join("");
    for (let i = 0; i < start.getUTCDay(); i++)
      html += '<div class="month-cell blank"></div>';
    for (let i = 1; i <= days; i++) {
      const d = month + "-" + String(i).padStart(2, "0"),
        es = list.filter((e) => onDay(e, d));
      // Each category's events that day, in the site's order: named in
      // the day's label, marked under its number on phones.
      const kinds = new Map();
      for (const e of es) kinds.set(e.category, (kinds.get(e.category) || 0) + 1);
      const order = [...kinds].sort(
        (a, b) => (categoryOf.get(a[0])?.index ?? 99) - (categoryOf.get(b[0])?.index ?? 99),
      );
      const said = order.map(([k, n]) => n + " " + categoryLabel(k)).join(", ");
      html += `<div class="month-cell ${d === today ? "today" : ""}"><button class="month-date" data-date="${d}" aria-label="Show ${dateLabel(d)}, ${es.length} ${es.length === 1 ? "event" : "events"}${said ? ": " + escape(said) : ""}" ${d === today ? 'aria-current="date"' : ""}>${i}<span class="month-count">${es.length ? es.length + " " + (es.length === 1 ? "event" : "events") : ""}</span>${order.length ? `<span class="month-marks" aria-hidden="true">${order.map(([k]) => `<span data-cat="${escape(k)}">${mark(k)}</span>`).join("")}</span>` : ""}</button>${es
        .slice(0, 3)
        .map(
          (e) =>
            `<button class="month-event" data-event="${escape(e.id)}" data-cat="${escape(e.category)}" title="${escape(timeLabel(e.time) + " " + e.title + " · " + categoryLabel(e.category))}" aria-label="${escape(e.title + ", " + categoryLabel(e.category))}">${mark(e.category)}${escape(e.title)}</button>`,
        )
        .join(
          "",
        )}${es.length > 3 ? `<button class="month-more" data-date="${d}">+${es.length - 3} more</button>` : ""}</div>`;
    }
    $("#events").innerHTML =
      '<p class="month-instructions">Choose a date to see its events. Use arrow keys to move between dates.</p>' +
      html +
      "</div>";
  }
  // `draw`: false for a caller that changes more before drawing (one step
  // in the address, not two).
  function reset(draw = true) {
    sharedPlan = null;
    for (const k of Object.keys(quick)) delete quick[k];
    range = "";
    view = "agenda";
    layout = "list";
    limit = 45;
    for (const k of ["search", "age", "ondate"]) $("#" + k).value = "";
    sel = F.blank();
    syncSwitches();
    $("#month").value = today.slice(0, 7);
    includeUnpriced = false;
    includeNearby = false;
    $$("[data-filter]").forEach((b) => b.setAttribute("aria-pressed", "false"));
    $$("[data-range]").forEach((b) => b.classList.remove("selected"));
    if (draw !== false) render();
  }
  function needsPast() {
    const m = $("#month").value,
      d = $("#ondate").value;
    if (d && d < plus(today, -1)) return true;
    if (m && m < today.slice(0, 7)) return true;
    if (layout === "month" && m === today.slice(0, 7) && today.slice(8) > "02")
      return true;
    return false;
  }
  function needsNearby() {
    if (sel.nearby || view === "plan") return true;
    if ($("#search").value.trim()) return true;
    if (linked.get("event") || linked.get("plan")) return true;
    if (linked.get("source") || linked.get("not_source")) return true;
    return false;
  }
  async function loadNearby() {
    if (nearbyLoaded || nearbyLoading || !loaded || !hasNearby) return;
    nearbyLoading = true;
    try {
      const route =
        "events?nearby=1&locality=nearby&slim=1" +
        (pastLoaded ? "" : "&from=" + encodeURIComponent(plus(today, -1)));
      const data = await api(route);
      nearbyLoaded = true;
      if (Array.isArray(data.events) && data.events.length) {
        const have = new Set(events.map((e) => e.id));
        const added = data.events.filter((e) => !have.has(e.id));
        if (added.length) {
          events = [...events, ...added].sort(
            (a, b) =>
              (a.date + " " + (a.time || "")).localeCompare(
                b.date + " " + (b.time || ""),
              ) || a.title.localeCompare(b.title),
          );
          readKey = "";
          searchWarmed = false;
          render();
        }
      }
    } catch {
      // Non-fatal: local town events are already shown.
    } finally {
      nearbyLoading = false;
    }
  }
  async function loadPast() {
    if (pastLoaded || pastLoading || !loaded) return;
    pastLoading = true;
    try {
      const data = await api(
        "events?" +
          (nearbyLoaded ? "nearby=1&" : "") +
          "slim=1&to=" +
          encodeURIComponent(plus(today, -2)),
      );
      pastLoaded = true;
      if (Array.isArray(data.events) && data.events.length) {
        const have = new Set(events.map((e) => e.id));
        const older = data.events.filter((e) => !have.has(e.id));
        if (older.length) {
          events = [...older, ...events].sort(
            (a, b) =>
              (a.date + " " + (a.time || "")).localeCompare(
                b.date + " " + (b.time || ""),
              ) || a.title.localeCompare(b.title),
          );
          readKey = "";
          render();
        }
      }
    } catch {
      // Non-fatal: upcoming events are already shown.
    } finally {
      pastLoading = false;
    }
  }
  async function load() {
    $("#events").setAttribute("aria-busy", "true");
    try {
      const wantPast = needsPast();
      const wantNearby = needsNearby();
      const route =
        "events?slim=1" +
        (wantNearby ? "&nearby=1" : "") +
        (wantPast ? "" : "&from=" + encodeURIComponent(plus(today, -1)));
      const data = await api(route);
      pastLoaded = wantPast;
      nearbyLoaded = wantNearby;
      events = data.events;
      loaded = true;
      $("#events").setAttribute("aria-busy", "false");
      sources = data.sources.sort((a, b) => a.name.localeCompare(b.name));
      sourceNames = new Map(sources.map((s) => [s.key, s.name]));
      hasNearby =
        Boolean(data.has_nearby) || events.some((e) => e.locality === "nearby");
      nearbyByMonth =
        data.nearby_months && typeof data.nearby_months === "object"
          ? data.nearby_months
          : {};
      $("#preview-notice").hidden = !data.preview_mode;
      $("#source-status").hidden = !data.source_error;
      if (data.source_error)
        $("#source-status").textContent = data.source_error;
      await loadMine(false);
      // (What the address asks for was read when the page started; the
      // organizations it names are known now, and one the calendar does
      // not have is ignored.)
      if (!linksOpened) {
        const named = F.read(location.search, addressContext());
        sel.srcOnly = named.srcOnly;
        sel.srcNot = named.srcNot;
      }
      render();
      refreshSuggestions();
      if (SITE.weather_enabled && !Object.keys(weatherDays).length) {
        api("weather")
          .then((w) => {
            if (w && w.days && Object.keys(w.days).length) {
              weatherDays = w.days;
              renderControls();
            }
          })
          .catch(() => {});
      }
      if (typeof requestIdleCallback === "function")
        requestIdleCallback(warmSearch, { timeout: 1500 });
      else setTimeout(warmSearch, 600);
      if (!linksOpened) {
        if (linked.get("event")) await openEvent(linked.get("event"));
        if (linked.get("plan")) await openSharedPlan(linked.get("plan"));
        linksOpened = true;
        syncAddress();
      }
    } catch (e) {
      $("#events").innerHTML =
        `<div class="empty"><h3>The calendar couldn’t load.</h3><p>${escape(e.message)}</p><button id="retry">Try again</button></div>`;
      $("#events").setAttribute("aria-busy", "false");
      $("#result-count").textContent = "Calendar unavailable";
      $("#retry").onclick = load;
    }
  }
  function syncAlertsButton() {
    const b = $("#alerts-btn");
    if (!b || !NOTIFY_ON) return;
    const cn = window.CommunityNotify;
    const on = Boolean(
      prefs.digest ||
        prefs.email ||
        prefs.push ||
        (prefs.follow && prefs.follow.length) ||
        (prefs.sources && prefs.sources.length) ||
        cn?.pushOn?.(),
    );
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  }
  async function loadMine(showError = true) {
    if (!account()?.accountId) {
      mine = [];
      prefs = {};
      inbox = [];
      admin = false;
      corrections = [];
      claims = [];
      $("#account").textContent = "Your account ↗";
      syncAlertsButton();
      return;
    }
    try {
      const d = await api("mine");
      mine = d.events;
      prefs = d.preferences;
      admin = d.admin;
      inbox = d.inbox || [];
      corrections = d.corrections || [];
      claims = d.organizer_claims || [];
      $("#account").textContent = d.name || "Your account ↗";
      syncAlertsButton();
    } catch (e) {
      if (showError) toast(e.message);
    }
  }
  function detailFact(label, value, inferred) {
    if (!value || value === "Details not provided") return "";
    return `<div><dt>${label}</dt><dd>${escape(value)}${inferred ? '<small class="inferred"> · from the description</small>' : ""}</dd></div>`;
  }
  // Online events: online only, or hybrid (in person and online).
  function isOnline(e) {
    return e.setting === "online" || e.setting === "hybrid";
  }
  // One clear way in: the link to attend, else the sign-up that sends it,
  // else the organizer's own page. Links are the organizer's, as given.
  function wayIn(e) {
    if (!isOnline(e)) return null;
    if (e.online_url)
      return {
        label: "Join online",
        url: e.online_url,
        inferred: (e.from_description || []).includes("online_url"),
      };
    if (e.registration_url)
      return {
        label: "Sign up for the link",
        url: e.registration_url,
        registration: true,
      };
    if (e.url) return { label: "Details on the organizer’s page", url: e.url };
    return null;
  }
  // A location that names a place: not a link, nor text with a link in it
  // ("Zoom: https://...").
  function hasVenue(e) {
    return !!e.location && !/https?:|www\./i.test(e.location);
  }
  // Online read from the description (not stated by the source).
  function settingRead(e) {
    return isOnline(e) && Array.isArray(e.from_description) && e.from_description.includes("setting");
  }
  // ... for an event with a venue.
  function onlineRead(e) {
    return settingRead(e) && hasVenue(e);
  }
  // An online-only event's place is "Online"; one held both ways shows both.
  // Online read from the description never hides the venue: the venue
  // stays, and "online" follows it, marked (placeHTML).
  function placeLabel(e) {
    if (onlineRead(e)) return e.location;
    if (e.setting === "online") return "Online";
    if (isOnline(e)) return (hasVenue(e) ? e.location + " · " : "") + "and online";
    return e.location || "";
  }
  function placeHTML(e, empty) {
    const text = escape(placeLabel(e) || empty || "");
    if (!settingRead(e)) return text;
    const mark = '<span class="sr-only"> (from the description)</span>';
    if (onlineRead(e))
      return `${text} · <small class="inferred" title="Read from the event’s description">${e.setting === "online" ? "online" : "and online"}${mark}</small>`;
    // No venue: "Online" is itself what was read.
    return `<small class="inferred" title="Read from the event’s description">${text}${mark}</small>`;
  }
  function settingLabel(e) {
    if (e.setting === "online") return "Online";
    if (e.setting === "hybrid") return "In person and online";
    if (e.setting === "mixed") return "Indoor & outdoor";
    return e.setting ? e.setting[0].toUpperCase() + e.setting.slice(1) : "";
  }
  // Topics: the source's own tags as given, those read from the
  // description marked.
  function topicsFact(e) {
    const tags = Array.isArray(e.tags) ? e.tags : [];
    if (!tags.length) return "";
    const read = new Set(
      Array.isArray(e.tags_from_description) ? e.tags_from_description : [],
    );
    const own = tags.filter((t) => !read.has(t)),
      found = tags.filter((t) => read.has(t));
    return `<div><dt>Topics</dt><dd>${escape(own.join(", "))}${own.length && found.length ? "; " : ""}${found.length ? `${escape(found.join(", "))}<small class="inferred"> · from the description</small>` : ""}</dd></div>`;
  }
  const regLabels = {
    unknown: "Details not provided",
    "drop-in": "Drop in · no registration",
    required: "Registration required",
    "opens-soon": "Registration opens soon",
    waitlist: "Confirmed waitlist",
    closed: "Registration closed",
  };
  async function openEvent(id, { offerNextDraft = false } = {}) {
    let e = get(id);
    if (!e)
      try {
        e = await api("event?id=" + encodeURIComponent(id));
      } catch (err) {
        toast(err.message);
        return;
      }
    currentEvent = e;
    const canEdit = mine.some((m) => m.id === id),
      followed = (prefs.follow || []).includes(id),
      description = e.description || "",
      longDescription = description.length > 600,
      fmtStamp = (iso) => {
        if (!iso) return "";
        const [d, t] = String(iso).split("T");
        const dl = /^\d{4}-\d{2}-\d{2}$/.test(d)
          ? dateLabel(d, { weekday: "short", month: "short", day: "numeric" })
          : d;
        return t ? `${dl} at ${timeLabel(t.slice(0, 5))}` : dl;
      },
      inferred = Array.isArray(e.from_description) ? e.from_description : [],
      way = wayIn(e),
      regCta = signupLink(e),
      factsHtml = [
        detailFact("Total cost", e.cost, inferred.includes("cost")),
        detailFact("Ages", ageText(e), inferred.includes("ages")),
        detailFact("Registration", regLabels[e.registration], inferred.includes("registration")),
        detailFact("Duration", e.time && e.end_time ? timeLabel(e.time) + "–" + timeLabel(e.end_time) : e.all_day ? "All day" : ""),
        detailFact("Setting", e.setting === "unknown" ? "" : settingLabel(e), inferred.includes("setting")),
        topicsFact(e),
        detailFact("Accessibility", e.accessibility),
        detailFact("Parking", e.parking),
        detailFact("Rain plan", e.rain_plan),
      ].join(""),
      seenDates = new Set([`${e.date}|${e.time || ""}`]),
      otherDates = events
        .filter((x) => {
          if (
            x.id === e.id ||
            x.source_key !== e.source_key ||
            x.title !== e.title ||
            x.date < today
          )
            return false;
          const dk = `${x.date}|${x.time || ""}`;
          if (seenDates.has(dk)) return false;
          seenDates.add(dk);
          return true;
        })
        .slice(0, 8);
    const dir = directionsLink(e);
    $("#detail-content").innerHTML =
      `<p class="eyebrow detail-cat" data-cat="${escape(e.category)}">${mark(e.category)}${escape(e.source)}${e.category === "government" ? " · CIVIC MEETING" : e.category !== "events" ? " · " + escape(categoryLabel(e.category).toUpperCase()) : ""}</p><h2 id="detail-title">${escape(e.title)}</h2>${e.status !== "scheduled" ? `<div class="notice error"><strong>${e.status === "canceled" ? "This event is canceled." : "This event is postponed."}</strong> Check the organizer’s source before making plans.</div>` : ""}<p class="detail-time">${escape(dateLabel(e.date))} · ${e.all_day ? "All day" : timeLabel(e.time)}${e.end_time ? "–" + timeLabel(e.end_time) : ""}</p><p class="detail-location">${placeHTML(e)}</p>${way && way.url && e.status === "scheduled" ? `<p class="way-in"><a class="primary" target="_blank" rel="noopener" href="${escape(way.url)}">${escape(way.label)} ↗</a>${way.inferred ? '<small class="inferred"> · link found in the description</small>' : ""}</p>` : ""}${
        e.changes?.length
          ? `<div class="change-log"><strong>What changed</strong>${e.changes
              .slice(0, 3)
              .map(
                (c) =>
                  `<p class="tiny">${new Date(c.at).toLocaleString("en-US", { timeZone: TZ })} ${escape(TZ_LABEL)}</p><ul>${c.fields.map((f) => `<li>${escape(f.label)}: ${escape(f.before)} → <strong style="display:inline">${escape(f.after)}</strong></li>`).join("")}</ul>`,
              )
              .join("")}</div>`
          : ""
      }${description ? `<p class="detail-description" id="detail-description">${escape(longDescription ? shorten(description, 420) : description)}</p>${longDescription ? '<button class="text-button detail-more" id="detail-more" aria-expanded="false" aria-controls="detail-description">Show more</button>' : ""}` : ""}${e.welcoming ? `<div class="notice"><strong>A good place to start</strong><p>${escape(e.welcoming)}</p></div>` : ""}${factsHtml ? `<dl class="detail-facts">${factsHtml}</dl>` : ""}${regCta && !way?.registration ? `<p style="margin-bottom:18px"><a class="primary" target="_blank" rel="noopener" href="${escape(regCta.url)}">${escape(regCta.label)} ↗</a></p>` : ""}${e.registration_opens || e.registration_deadline ? `<div class="notice"><strong>Register now, attend later</strong>${e.registration_opens ? `<p>Opens: ${escape(fmtStamp(e.registration_opens))} ${escape(TZ_LABEL)}</p>` : ""}${e.registration_deadline ? `<p>Deadline: ${escape(fmtStamp(e.registration_deadline))} ${escape(TZ_LABEL)}</p>` : ""}<a href="${API}event.ics?id=${encodeURIComponent(id)}&kind=registration">Save registration reminder (.ics)</a> · <button class="text-button" id="google-registration">Google registration reminder ↗</button></div>` : ""}${e.category === "government" ? `<section class="notice"><strong>The civic connection</strong><p>${escape(e.agenda || "Read the organizer’s agenda and related reporting for this meeting.")}</p>${e.attendance ? `<p>${escape(e.attendance)}</p>` : ""}${e.comment_instructions ? `<p>${escape(e.comment_instructions)}</p>` : ""}${e.url ? `<a href="${escape(e.url)}" target="_blank" rel="noopener">Agenda & meeting information ↗</a>` : ""}${e.watch_url ? `<p><a href="${escape(e.watch_url)}" target="_blank" rel="noopener">Watch / recording ↗</a></p>` : ""}${e.reporting_url ? `<p><a href="${escape(e.reporting_url)}" target="_blank" rel="noopener">Related reporting & project history ↗</a></p>` : ""}${NOTIFY_ON ? '<button class="text-button" id="follow-topic">Follow a topic or project</button>' : ""}</section>` : ""}<div class="detail-actions">${dir ? `<a class="directions-link" href="${escape(dir.url)}"${dir.external ? ' target="_blank" rel="noopener"' : ""} aria-label="${escape("Directions to " + dir.dest)}">Directions ↗</a>` : ""}<a class="primary" href="${escape(googleCalendarUrl(e))}" target="_blank" rel="noopener">+ Google Calendar</a><a href="${escape(icsUrl(e))}">Apple / Outlook / .ics</a><button data-save="${escape(id)}">${saved.has(id) ? "✓ In your plan" : "+ Save to your plan"}</button>${NOTIFY_ON ? `<button id="follow-event">${followed ? "✓ Following changes" : "Follow changes"}</button>` : ""}<button id="share-event">Share event ↗</button></div>${otherDates.length ? `<details class="more-dates detail-series"><summary>Other upcoming dates (${otherDates.length})</summary><ul>${otherDates.map((m) => `<li><button class="text-button" data-event="${escape(m.id)}">${escape(dateLabel(m.date, { weekday: "short", month: "short", day: "numeric" }))} · ${escape(m.all_day ? "All day" : m.time ? timeLabel(m.time) : "time not listed")}</button></li>`).join("")}</ul></details>` : ""}${e.category === "schools" ? '<p style="margin-top:15px"><button id="school-activities">Find activities on this date →</button></p>' : ""}<div class="source-check">${e.url ? `<a href="${escape(e.url)}" target="_blank" rel="noopener">Organizer’s source ↗</a>` : ""}<p>Checked ${e.checked_at ? escape(new Date(e.checked_at).toLocaleString("en-US", { timeZone: TZ })) + " " + escape(TZ_LABEL) : "date not provided"}.</p><button class="text-button" id="correct-event">Suggest a correction</button>${canEdit ? '<button class="text-button" id="edit-event">Edit or cancel this session</button>' : ""}</div>`;
    if (offerNextDraft && drafts.length && !editing) {
      $("#detail-content").insertAdjacentHTML(
        "beforeend",
        '<p class="notice"><button id="next-flyer">Review next flyer event (' +
          drafts.length +
          " remaining) →</button></p>",
      );
      $("#next-flyer").onclick = () => {
        $("#detail-dialog").close();
        fillForm(drafts[0]);
        $("#draft-select").innerHTML = drafts
          .map(
            (e, i) =>
              '<option value="' +
              i +
              '">' +
              escape(e.title || "Event " + (i + 1)) +
              "</option>",
          )
          .join("");
        $("#draft-picker").hidden = drafts.length < 2;
        showDialog("#add-dialog");
      };
    }
    showDialog("#detail-dialog");
    if ($("#detail-more"))
      $("#detail-more").onclick = () => {
        const open = $("#detail-more").getAttribute("aria-expanded") !== "true";
        $("#detail-description").textContent = open
          ? description
          : shorten(description, 420);
        $("#detail-more").setAttribute("aria-expanded", open);
        $("#detail-more").textContent = open ? "Show less" : "Show more";
      };
    if ($("#follow-event")) $("#follow-event").onclick = () => followEvent(e);
    $("#share-event").onclick = async () => {
      const url = location.origin + PAGE_PATH + "?event=" + encodeURIComponent(id);
      const when =
        dateLabel(e.date, { weekday: "short", month: "short", day: "numeric" }) +
        (e.all_day ? " · All day" : e.time ? " · " + timeLabel(e.time) : "");
      const where = placeLabel(e);
      const summary = [e.title, when, where].filter(Boolean).join(" — ") + "\n" + url;
      if (navigator.share && matchMedia("(pointer: coarse)").matches) {
        try {
          await navigator.share({
            title: e.title,
            text: [e.title, when, where].filter(Boolean).join(" — "),
            url,
          });
          return;
        } catch (err) {
          if (err?.name === "AbortError") return;
        }
      }
      copyLink(url, summary);
    };
    $("#correct-event").onclick = () => correction(e);
    if (canEdit)
      $("#edit-event").onclick = () => {
        $("#detail-dialog").close();
        openAdd();
        editing = e.id;
        fillForm(e);
        $("#add-title").textContent = "Edit this session.";
        $("#publish").textContent = "Save changes →";
        $("#edit-status").hidden = false;
        $("#repeat-fields").hidden = true;
      };
    if ($("#school-activities"))
      $("#school-activities").onclick = () => {
        $("#detail-dialog").close();
        reset(false);
        $("#ondate").value = e.date;
        $("#month").value = e.date.slice(0, 7);
        // Community events only.
        F.noCategories(sel);
        F.toggleCategory(sel, "events");
        syncSwitches();
        render();
      };
    if ($("#follow-topic")) $("#follow-topic").onclick = () => preferences();
    if ($("#google-registration"))
      $("#google-registration").onclick = () =>
        window.open(googleCalendarUrl(e, "registration"), "_blank", "noopener");
  }
  async function copyLink(url, summary) {
    utility(
      "Share this link",
      '<p class="tiny">Anyone with the link can open it.</p><div class="copy-row" style="margin-top:18px"><input id="share-link" aria-label="Share link" readonly value="' +
        escape(url) +
        '"><button id="copy-share">Copy link</button></div>' +
        (summary
          ? '<p style="margin-top:12px"><button id="copy-summary" class="secondary">Copy text summary for chat</button></p>'
          : "") +
        '<p style="margin-top:16px"><a href="' +
        escape(url) +
        '" target="_blank" rel="noopener">Open shared page ↗</a></p>',
    );
    $("#copy-share").onclick = async () => {
      try {
        await navigator.clipboard.writeText(url);
        $("#copy-share").textContent = "Copied ✓";
        toast("Link copied.");
      } catch {
        $("#share-link").focus();
        $("#share-link").select();
        toast("Copy the selected link.");
      }
    };
    if ($("#copy-summary") && summary) {
      $("#copy-summary").onclick = async () => {
        try {
          await navigator.clipboard.writeText(summary);
          $("#copy-summary").textContent = "Summary copied ✓";
          toast("Event summary copied.");
        } catch {
          toast("Could not copy automatically.");
        }
      };
    }
  }
  function utility(title, html) {
    $("#utility-content").innerHTML =
      `<p class="eyebrow">${escape((SITE.name || "Community Calendar").toUpperCase())}</p><h2 id="utility-title">${title}</h2>${html}`;
    showDialog("#utility-dialog");
  }
  async function sharePlan() {
    const ids = sharedPlan ? sharedPlan.ids : [...saved];
    if (!ids.length) {
      toast("Save an event first.");
      return;
    }
    try {
      const d = await api(
        "plan",
        {
          ids: ids.filter((id) => get(id)),
          title: sharedPlan?.title || SITE.plan_title || "Our plan",
        },
        "POST",
      );
      await copyLink(d.url);
    } catch (e) {
      toast(e.message);
    }
  }
  async function openSharedPlan(id) {
    try {
      const p = await api("plan?id=" + encodeURIComponent(id));
      for (const e of p.events) if (!get(e.id)) events.push(e);
      view = "plan";
      layout = "list";
      sharedPlan = Object.assign(p, { link: id });
      render();
      toast("Shared plan opened. Your saved events are unchanged.");
    } catch (e) {
      toast(e.message);
      render();
    }
  }
  async function followEvent(e) {
    if (!NOTIFY_ON) return;
    if (!account()?.accountId) {
      preferences(e.id);
      return;
    }
    if (!prefs.created_at) {
      preferences(e.id);
      return;
    }
    const follow = new Set(prefs.follow || []);
    follow.has(e.id) ? follow.delete(e.id) : follow.add(e.id);
    try {
      prefs = await api("preferences", { follow: [...follow] }, "POST");
      syncAlertsButton();
      openEvent(e.id);
      toast(
        follow.has(e.id)
          ? "You’ll hear about meaningful changes."
          : "Event change alerts are off.",
      );
    } catch (err) {
      toast(err.message);
    }
  }
  async function preferences(followId) {
    if (!NOTIFY_ON) return;
    await loadMine(false);
    const cn = window.CommunityNotify || null;
    const acctUrl = NOTIFY_CFG.account_url || SIGNIN_URL;
    if (!account()?.accountId) {
      if (cn) {
        utility(
          escape(SITE.digest_title || "Calendar alerts") + ".",
          `<p class="tiny">Get the Thursday weekend digest and change alerts for events you follow — no passwords, no ads.</p>` +
            (NOTIFY_CFG.push
              ? `<div class="notify-panel" id="notify-push-box"><strong>Quickest: alerts on this device</strong><p class="tiny" id="notify-push-hint">Checking browser notification support…</p><button type="button" class="primary" id="notify-quick-push" hidden>Turn on alerts on this device</button></div>`
              : "") +
            (NOTIFY_CFG.email
              ? `<form class="utility-form notify-panel" id="notify-email-form"><strong>Or sign in with email</strong><label>Email address<input name="email" type="email" required autocomplete="email" placeholder="you@example.com"></label><label>Your name (optional)<input name="name" maxlength="80" autocomplete="name" placeholder="Neighbor"></label><div id="notify-code-step" hidden><label>6-digit code from your email<input name="code" inputmode="numeric" maxlength="10" placeholder="123456"></label></div><div id="notify-signin-err" class="notice error" hidden></div><div id="notify-signin-ok" class="notice" hidden></div><button class="primary" id="notify-signin-btn">Send sign-in code</button></form>`
              : "") +
            `<p class="tiny" style="margin-top:12px"><a href="${escape(acctUrl)}">Open full account page ↗</a></p>`,
        );
        if (NOTIFY_CFG.push && $("#notify-quick-push")) {
          const st = await cn.pushState().catch(() => "none");
          const hint = $("#notify-push-hint"),
            btn = $("#notify-quick-push");
          if (st === "ready") {
            hint.textContent = "One tap enables browser or phone notifications for calendar updates.";
            btn.hidden = false;
            btn.onclick = async () => {
              btn.disabled = true;
              try {
                const res = await cn.enablePush({});
                if (res?.denied) {
                  hint.textContent = "Notifications are blocked in browser settings for this site.";
                  btn.disabled = false;
                } else if (res?.dismissed) {
                  btn.disabled = false;
                } else {
                  toast("Device notifications are on.");
                  preferences(followId);
                }
              } catch (err) {
                hint.textContent = err.message || "Could not turn on notifications here.";
                btn.disabled = false;
              }
            };
          } else if (st === "ios") {
            hint.textContent = "On iPhone/iPad: tap Share → Add to Home Screen first, then open from the Home Screen to enable phone notifications.";
          } else if (st === "denied") {
            hint.textContent = "Notifications are currently blocked in your browser settings for this site.";
          } else {
            $("#notify-push-box").hidden = true;
          }
        }
        if (NOTIFY_CFG.email && $("#notify-email-form")) {
          let pendingId = null;
          $("#notify-email-form").onsubmit = async (ev) => {
            ev.preventDefault();
            const f = ev.target,
              errBox = $("#notify-signin-err"),
              okBox = $("#notify-signin-ok");
            errBox.hidden = true;
            okBox.hidden = true;
            try {
              if (!pendingId) {
                const r = await cn.signin(
                  f.elements.email.value.trim(),
                  f.elements.name.value.trim(),
                  PAGE_PATH,
                );
                pendingId = r.id || r.signinId || "sent";
                $("#notify-code-step").hidden = false;
                $("#notify-signin-btn").textContent = "Verify code & sign in";
                okBox.textContent = "Check your email for the 6-digit code (or tap the link in the email).";
                okBox.hidden = false;
                f.elements.code.focus();
              } else {
                const code = f.elements.code.value.trim();
                await cn.complete({ id: pendingId, code });
                toast("Signed in.");
                preferences(followId);
              }
            } catch (err) {
              errorBox(errBox, err);
            }
          };
        }
        return;
      }
      utility(
        "Make it your weekend.",
        `<p>Sign in to choose interests and receive the Thursday digest or event updates.</p><p style="margin-top:20px"><a class="primary" href="${escape(acctUrl)}" target="_blank" rel="noopener">${escape(SIGNIN.label || "Sign in")} ↗</a></p>`,
      );
      return;
    }
    const p = prefs;
    utility(
      escape(SITE.digest_title || "Your weekend") + ".",
      `<p class="tiny">A short selection on Thursdays at 4 p.m. ${escape(TZ_LABEL)}. Your choices, no guesswork.</p>` +
        (cn && NOTIFY_CFG.push
          ? `<div class="notify-device" id="notify-device-bar"><span id="notify-device-status">Checking this device…</span><button type="button" class="text-button" id="notify-device-toggle" hidden></button></div>`
          : "") +
        `<form class="utility-form" id="prefs-form"><label class="toggle"><input type="checkbox" name="digest" ${p.digest ? "checked" : ""}>Send me the Thursday weekend digest</label><label>Interests<input name="interests" value="${escape((p.interests || []).join(", "))}" placeholder="e.g. music, hiking, art"></label><label>Ages to plan for (optional)<input name="ages" value="${escape((p.ages || []).join(", "))}" placeholder="e.g. 6, 10"></label><label class="toggle"><input type="checkbox" name="free" ${p.free ? "checked" : ""}>Only events explicitly listed as free</label><label class="toggle"><input type="checkbox" name="nearby" ${p.nearby ? "checked" : ""}>Include nearby towns</label><label>Follow organizations for changes<select name="sources" multiple size="5">${sources.map((s) => `<option value="${escape(s.key)}" ${(p.sources || []).includes(s.key) ? "selected" : ""}>${escape(s.name)}</option>`).join("")}</select></label><p class="hint">Select multiple organizations to hear about new events and meaningful changes.</p><label>Topics or projects to follow<input name="topics" value="${escape((p.topics || []).join(", "))}" placeholder="e.g. waterfront, zoning"></label>` +
        `<fieldset class="notify-channels"><legend>Delivery channels</legend>` +
        (NOTIFY_CFG.email
          ? `<label class="toggle"><input type="checkbox" name="email" ${p.email ? "checked" : ""}>Email to my verified address</label>`
          : "") +
        (NOTIFY_CFG.push
          ? `<label class="toggle"><input type="checkbox" name="push" ${p.push ? "checked" : ""}>Notifications on my phone / device</label>`
          : "") +
        `<p class="hint">Leave both unchecked for in-app updates only. ${acctUrl ? `<a href="${escape(acctUrl)}" target="_blank" rel="noopener">Manage email &amp; devices ↗</a>` : ""}</p></fieldset>` +
        `<div id="digest-preview" class="digest-preview" hidden></div>` +
        `<div id="prefs-error" class="notice error" hidden></div>` +
        `<div class="notify-form-actions"><button class="primary" type="submit">Save preferences</button><button type="button" id="preview-digest-btn">Preview Thursday digest</button></div></form>`,
    );
    if (cn && NOTIFY_CFG.push && $("#notify-device-bar")) {
      const renderDevice = async () => {
        const st = await cn.pushState().catch(() => "none");
        const on = cn.pushOn();
        const label = $("#notify-device-status"),
          btn = $("#notify-device-toggle");
        if (on) {
          label.textContent = "Push alerts are on for this device.";
          btn.textContent = "Turn off";
          btn.hidden = false;
          btn.onclick = async () => {
            await cn.disablePush();
            syncAlertsButton();
            renderDevice();
          };
        } else if (st === "ready") {
          label.textContent = "Push alerts are off for this device.";
          btn.textContent = "Turn on here";
          btn.hidden = false;
          btn.onclick = async () => {
            const res = await cn.enablePush({});
            if (!res?.denied && !res?.dismissed) {
              const pushBox = $("#prefs-form")?.elements?.push;
              if (pushBox) pushBox.checked = true;
              syncAlertsButton();
              toast("Device notifications turned on.");
            }
            renderDevice();
          };
        } else if (st === "ios") {
          label.textContent = "iPhone/iPad: add to Home Screen first for phone push alerts.";
          btn.hidden = true;
        } else if (st === "denied") {
          label.textContent = "Browser notifications are blocked for this site.";
          btn.hidden = true;
        } else {
          $("#notify-device-bar").hidden = true;
        }
      };
      renderDevice();
    }
    $("#preview-digest-btn").onclick = async () => {
      const f = $("#prefs-form"),
        d = new FormData(f),
        box = $("#digest-preview");
      box.hidden = false;
      box.innerHTML = '<p class="tiny">Building preview…</p>';
      try {
        const prev = await api(
          "digest-preview",
          {
            interests: String(d.get("interests") || "")
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
            ages: String(d.get("ages") || "")
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
            free: d.has("free"),
            nearby: d.has("nearby"),
          },
          "POST",
        );
        const items = prev.events || [];
        box.innerHTML = items.length
          ? `<p class="tiny"><strong>Preview (${escape(prev.schedule)}):</strong> ${items.length} matching ${items.length === 1 ? "event" : "events"}</p><ul>${items.slice(0, 8).map((ev) => `<li><strong>${escape(ev.title)}</strong> · ${escape(dateLabel(ev.date, { weekday: "short", month: "short", day: "numeric" }))}${ev.time ? " · " + escape(timeLabel(ev.time)) : ""}</li>`).join("")}</ul>`
          : `<p class="tiny">No upcoming weekend events match those filters right now.</p>`;
      } catch (err) {
        box.innerHTML = `<p class="tiny">${escape(err.message || "Preview unavailable.")}</p>`;
      }
    };
    $("#prefs-form").onsubmit = async (ev) => {
      ev.preventDefault();
      const f = ev.target,
        d = new FormData(f);
      const follow = new Set(p.follow || []);
      if (followId) follow.add(followId);
      try {
        prefs = await api(
          "preferences",
          {
            digest: d.has("digest"),
            interests: String(d.get("interests"))
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
            ages: String(d.get("ages"))
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
            topics: String(d.get("topics"))
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
            sources: [...f.elements.sources.selectedOptions].map(
              (o) => o.value,
            ),
            free: d.has("free"),
            nearby: d.has("nearby"),
            email: d.has("email"),
            push: d.has("push"),
            follow: [...follow],
          },
          "POST",
        );
        syncAlertsButton();
        $("#utility-dialog").close();
        toast("Calendar preferences saved.");
      } catch (e) {
        errorBox($("#prefs-error"), e);
      }
    };
  }
  function subscribe() {
    // The feed of exactly what the chips, the town switch, the quick
    // filters and the section show (filters.js, feed); the server names it
    // for what it holds. The search words are not applied (the dialog says
    // so), so a question in the box changes nothing here either.
    const q = F.feed(snapshot(), {
      categories: CATEGORY_KEYS,
      sources: sources.map((s) => s.key),
      asking: false,
    }).toString();
    const feedUrl = (qs) => location.origin + API + "feed.ics" + (qs ? "?" + qs : "");
    const feed = feedUrl(q);
    const what =
      view === "registration"
        ? "Subscribe to registration reminders: the registration deadlines and openings of events matching your current categories, organizations, towns, age and quick filters, the later ones too, not only this week’s."
        : "Subscribe to future events matching your current categories, organizations, towns, age, quick filters and section.";
    // Curated one-tap feeds directory leveraging the live /feed.ics filters.
    const presets = [
      { label: "All local events", qs: "schooldates=0" },
      { label: "Free events only", qs: "free=1&schooldates=0" },
      { label: "Kids & family", qs: "kids=1&schooldates=0" },
      { label: "Seniors", qs: "seniors=1&schooldates=0" },
    ];
    for (const c of CATEGORIES) {
      if (c.key !== "events")
        presets.push({ label: c.label, qs: "category=" + encodeURIComponent(c.key) });
    }
    const orgCounts = new Map();
    for (const e of events)
      if (e.date >= today && e.source_key)
        orgCounts.set(e.source_key, (orgCounts.get(e.source_key) || 0) + 1);
    const topOrgs = [...orgCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([k]) => ({
        label: sourceLabel(k),
        qs: "source=" + encodeURIComponent(k) + "&nearby=1",
      }));
    const dirRows = [...presets, ...topOrgs]
      .map((p) => {
        const u = feedUrl(p.qs);
        return `<li><span class="feed-name">${escape(p.label)}</span><span class="feed-btns"><a href="${escape(u.replace(/^https?:/, "webcal:"))}">Apple/ICS</a><a href="https://calendar.google.com/calendar/u/0/r?cid=${encodeURIComponent(u)}" target="_blank" rel="noopener">Google</a><button type="button" class="text-button" data-copy-feed="${escape(u)}">Copy</button></span></li>`;
      })
      .join("");
    utility(
      PLACE ? "Take " + escape(PLACE) + " with you." : "Take it with you.",
      `<p>${what} Search words and date shortcuts are not applied to a continuing subscription.</p><div class="utility-links"><a href="https://calendar.google.com/calendar/u/0/r?cid=${encodeURIComponent(feed)}" target="_blank" rel="noopener">Subscribe in Google Calendar ↗</a><a href="${escape(feed.replace(/^https?:/, "webcal:"))}">Subscribe in Apple Calendar / a calendar app ↗</a><a href="${escape(feed)}">Download calendar (.ics)</a></div><label class="tiny">For Outlook or another app: add a calendar from the web</label><div class="copy-row"><input id="feed-url" aria-label="Subscription URL" readonly value="${escape(feed)}"><button id="copy-feed">Copy</button></div><details class="feed-directory"><summary>Browse ready-made calendar feeds (${presets.length + topOrgs.length})</summary><ul class="feed-dir-list">${dirRows}</ul></details><p class="hint" style="margin-top:12px">Subscriptions refresh on your calendar app’s schedule. Downloading a file is a one-time import. For prompt change alerts, follow an event here.</p>`,
    );
    $("#copy-feed").onclick = () => copyLink(feed);
    $$("[data-copy-feed]").forEach(
      (b) =>
        (b.onclick = async () => {
          const u = b.dataset.copyFeed;
          try {
            await navigator.clipboard.writeText(u);
            toast("Feed URL copied.");
          } catch {
            copyLink(u);
          }
        }),
    );
  }
  function correction(e) {
    if (!account()?.accountId) {
      toast("Sign in to submit a correction.");
      return;
    }
    utility(
      "Help keep this accurate.",
      `<p class="tiny">${escape(e.title)}</p><form id="correction-form" class="utility-form"><label>What needs changing?<textarea name="message" required minlength="10" rows="4"></textarea></label><label>Organizer’s source link<input type="url" name="url" value="${escape(e.url)}"></label><div id="correction-error" class="notice error" hidden></div><button class="primary">Send correction</button></form>`,
    );
    $("#correction-form").onsubmit = async (ev) => {
      ev.preventDefault();
      const d = new FormData(ev.target);
      try {
        await api(
          "correction",
          { id: e.id, message: d.get("message"), url: d.get("url") },
          "POST",
        );
        $("#utility-dialog").close();
        toast("Correction submitted for verification.");
      } catch (err) {
        errorBox($("#correction-error"), err);
      }
    };
  }
  function openAdd() {
    extractionRun++;
    editing = null;
    drafts = [];
    photo = "";
    $("#event-form").reset();
    $("#event-link").value = "";
    $("#add-title").textContent = "Add something good.";
    $("#extraction-announcement").textContent = "";
    $("#add-options").hidden = false;
    $("#event-form").hidden = true;
    $("#extracting").hidden = true;
    $("#extraction-error").hidden = true;
    $("#publish-error").hidden = true;
    $("#draft-questions").hidden = true;
    $("#draft-picker").hidden = true;
    $("#photo-aside").hidden = true;
    $("#edit-status").hidden = true;
    $("#repeat-fields").hidden = false;
    $("#publish").textContent = "Publish event →";
    $("#signin-required").hidden = !!account()?.accountId;
    showDialog("#add-dialog");
  }
  function fillForm(e) {
    const f = $("#event-form");
    f.reset();
    for (const [k, v] of Object.entries(e)) {
      const el = f.elements.namedItem(k);
      if (!el) continue;
      if (el.type === "checkbox") el.checked = v === true;
      else el.value = Array.isArray(v) ? v.join(", ") : (v ?? "");
    }
    if (!f.elements.end_date.value)
      f.elements.end_date.value = f.elements.date.value;
    f.elements.date.dataset.previous = f.elements.date.value;
    f.elements.time.required = !f.elements.all_day.checked;
    $("#add-options").hidden = true;
    $("#event-form").hidden = false;
    $("#photo-aside").hidden = !photo;
    if (photo) $("#photo-preview").src = photo;
    $("#publish-error").hidden = true;
    if ($("#add-dialog").open) f.elements.title.focus();
  }
  async function extract(payload) {
    const run = ++extractionRun;
    if (!account()?.accountId) {
      $("#signin-required").hidden = false;
      return;
    }
    $("#add-options").hidden = true;
    $("#event-form").hidden = true;
    $("#extracting").hidden = false;
    $("#extracting p").textContent =
      "Dates, times, places, and the small print.";
    $("#extraction-error").hidden = true;
    const reassurance = setTimeout(() => {
      if (run === extractionRun && $("#add-dialog").open)
        $("#extracting p").textContent = payload.image
          ? "Still reading the flyer. Detailed posters can take a little longer."
          : "Still reading the listing. Detailed pages can take a little longer.";
    }, 10000);
    try {
      const result = await api("extract", payload, "POST");
      if (run !== extractionRun) return;
      drafts = result.events;
      draftIndex = 0;
      fillForm(drafts[0]);
      $("#draft-picker").hidden = drafts.length < 2;
      $("#draft-select").innerHTML = drafts
        .map(
          (e, i) =>
            `<option value="${i}">${escape(e.title || "Event " + (i + 1))}</option>`,
        )
        .join("");
      const questions = [...(result.questions || [])];
      for (const e of drafts) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date || ""))
          questions.push("Confirm the full event date, including the year.");
        if (!e.time && !e.all_day) questions.push("Add the start time.");
      }
      $("#draft-questions").hidden = !questions.length;
      $("#draft-questions").innerHTML =
        "<strong>Please check</strong><ul>" +
        [...new Set(questions)]
          .map((q) => "<li>" + escape(q) + "</li>")
          .join("") +
        "</ul>";
      $("#extraction-announcement").textContent =
        drafts.length +
        " event " +
        (drafts.length === 1 ? "draft is" : "drafts are") +
        " ready to review.";
      (questions.length
        ? $("#draft-questions")
        : $("#event-form").elements.title
      ).focus();
    } catch (e) {
      if (run !== extractionRun) return;
      $("#add-options").hidden = false;
      errorBox($("#extraction-error"), e);
    } finally {
      clearTimeout(reassurance);
      if (run === extractionRun) $("#extracting").hidden = true;
    }
  }
  async function photoFile(file) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      errorBox($("#extraction-error"), "Choose a photo or screenshot.");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      errorBox($("#extraction-error"), "Choose an image smaller than 25 MB.");
      return;
    }
    try {
      const img = new Image(),
        url = URL.createObjectURL(file);
      try {
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = () =>
            reject(
              new Error(
                "This image format cannot be read in this browser. Try a JPEG or PNG screenshot.",
              ),
            );
          img.src = url;
        });
        const scale = Math.min(1, 2000 / Math.max(img.width, img.height)),
          canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas
          .getContext("2d")
          .drawImage(img, 0, 0, canvas.width, canvas.height);
        photo = canvas.toDataURL("image/jpeg", 0.88);
      } finally {
        URL.revokeObjectURL(url);
      }
      await extract({ image: photo });
    } catch (e) {
      errorBox($("#extraction-error"), e);
    }
  }
  $("#expand-photo").onclick = () =>
    utility(
      "Your original flyer.",
      '<img alt="Original flyer" style="width:100%;height:auto;margin-top:18px" src="' +
        photo +
        '">',
    );
  $("#camera").onclick = () => {
    $("#camera-file").value = "";
    $("#camera-file").click();
  };
  $("#upload").onclick = () => {
    $("#upload-file").value = "";
    $("#upload-file").click();
  };
  $("#camera-file").onchange = (e) => photoFile(e.target.files[0]);
  $("#upload-file").onchange = (e) => photoFile(e.target.files[0]);
  $("#manual").onclick = () =>
    fillForm({ date: today, category: "events", locality: HOME });
  $("#link-form").onsubmit = (e) => {
    e.preventDefault();
    if ($("#event-link").value) extract({ url: $("#event-link").value });
  };
  $("#draft-select").onchange = (e) => {
    const f = $("#event-form"),
      d = Object.fromEntries(new FormData(f));
    drafts[draftIndex] = {
      ...drafts[draftIndex],
      ...d,
      all_day: f.elements.all_day.checked,
    };
    draftIndex = Number(e.target.value);
    fillForm(drafts[draftIndex]);
  };
  $("#check-signin").onclick = () => {
    $("#signin-required").hidden = !!account()?.accountId;
    loadMine();
    if (!account()?.accountId)
      toast("Finish signing in, then try again.");
  };
  $("#event-form").elements.date.onchange = (e) => {
    const f = $("#event-form");
    if (
      !f.elements.end_date.value ||
      f.elements.end_date.value === e.target.dataset.previous
    )
      f.elements.end_date.value = e.target.value;
    e.target.dataset.previous = e.target.value;
  };
  $("#event-form").elements.all_day.onchange = (e) => {
    $("#event-form").elements.time.required = !e.target.checked;
    if (e.target.checked) {
      $("#event-form").elements.time.value = "";
      $("#event-form").elements.end_time.value = "";
    }
  };
  $("#event-form").onsubmit = async (ev) => {
    ev.preventDefault();
    if (!account()?.accountId) {
      $("#signin-required").hidden = false;
      return;
    }
    const f = ev.target,
      d = new FormData(f),
      event = Object.fromEntries(d);
    for (const k of ["ages", "tags"])
      event[k] = String(event[k] || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    event.all_day = d.has("all_day");
    const b = {
      event,
      confirmed: d.has("confirmed"),
      repeat: {
        interval: event.repeat_interval,
        count:
          event.repeat_interval === "none" ? 1 : Number(event.repeat_count),
      },
    };
    delete event.confirmed;
    delete event.repeat_interval;
    delete event.repeat_count;
    if (editing) b.id = editing;
    $("#publish").disabled = true;
    $("#publish-error").hidden = true;
    try {
      const result = await api(
        editing ? "event" : "events",
        b,
        editing ? "PUT" : "POST",
      );
      if (editing) {
        events = events.map((e) => (e.id === editing ? result : e));
      } else events.push(...result.events);
      events.sort((a, b) =>
        (a.date + " " + a.time).localeCompare(b.date + " " + b.time),
      );
      await loadMine(false);
      $("#add-dialog").close();
      reset();
      const resultEvent = editing ? result : result.events[0];
      if (!editing && drafts.length) {
        drafts.splice(draftIndex, 1);
        draftIndex = 0;
      }
      $("#month").value = resultEvent.date.slice(0, 7);
      $("#ondate").value = resultEvent.date;
      render();
      openEvent(resultEvent.id, { offerNextDraft: true });
      toast(
        editing
          ? "Your changes are published."
          : "Your event is on the community calendar.",
      );
    } catch (e) {
      if (e.status === 409 && e.data.duplicates) {
        $("#publish-error").innerHTML =
          "<strong>This may already be listed.</strong><p>" +
          e.data.duplicates
            .map(
              (x) =>
                `<a href="${PAGE_PATH}?event=${encodeURIComponent(x.id)}" target="_blank" rel="noopener">${escape(x.title)}</a>`,
            )
            .join("<br>") +
          "</p><p>Check the existing listing and suggest a correction if needed.</p>";
        $("#publish-error").hidden = false;
      } else errorBox($("#publish-error"), e);
    } finally {
      $("#publish").disabled = false;
    }
  };
  document.addEventListener("keydown", (e) => {
    // Desktop keyboard shortcuts when not typing in a field or open dialog.
    if (
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !document.querySelector("dialog[open]")
    ) {
      const tag = document.activeElement?.tagName;
      const inField =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        document.activeElement?.isContentEditable;
      if (!inField) {
        if (e.key === "/") {
          e.preventDefault();
          $("#search").focus();
          $("#search").select();
          return;
        }
        if (e.key === "m" || e.key === "M") {
          layout = "month";
          range = "";
          $("#ondate").value = "";
          render();
          return;
        }
        if (e.key === "l" || e.key === "L") {
          layout = "list";
          render();
          return;
        }
        if (e.key === "t" || e.key === "T") {
          reset();
          return;
        }
      } else if (document.activeElement === $("#search") && e.key === "Escape") {
        if ($("#search").value) {
          $("#search").value = "";
          clearTimeout(searchTimer);
          limit = 45;
          includeUnpriced = false;
          includeNearby = false;
          render();
          syncAddress();
        } else {
          $("#search").blur();
        }
        return;
      }
    }
    const date = e.target?.closest?.(".month-date");
    if (!date) return;
    const shifts = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    let next;
    if (e.key in shifts) next = plus(date.dataset.date, shifts[e.key]);
    else if (e.key === "Home")
      next = plus(
        date.dataset.date,
        -new Date(date.dataset.date + "T12:00:00Z").getUTCDay(),
      );
    else if (e.key === "End")
      next = plus(
        date.dataset.date,
        6 - new Date(date.dataset.date + "T12:00:00Z").getUTCDay(),
      );
    if (!next) return;
    e.preventDefault();
    if (next.slice(0, 7) !== $("#month").value) {
      $("#month").value = next.slice(0, 7);
      render();
    }
    document.querySelector('.month-date[data-date="' + next + '"]')?.focus();
  });
  document.addEventListener("click", (e) => {
    const part = e.target.closest("[data-search-without],[data-search-replace]");
    if (part) {
      const chipsBefore = [...document.querySelectorAll("#search-reading .reading-chip")];
      const index = chipsBefore.indexOf(part);
      loadNearby();
      setQuestion(part.dataset.searchReplace ?? part.dataset.searchWithout);
      // On a touch screen, opening the keyboard would hide the answers:
      // keep focus on the parts (the next one, or the row).
      if (matchMedia("(pointer: coarse)").matches) {
        const chips = [...document.querySelectorAll("#search-reading .reading-chip")];
        (chips[Math.min(Math.max(index, 0), chips.length - 1)] || $("#search-reading")).focus();
      } else $("#search").focus();
      return;
    }
    const event = e.target.closest("[data-event]");
    if (event) {
      openEvent(event.dataset.event);
      return;
    }
    const save = e.target.closest("[data-save]");
    if (save) {
      const id = save.dataset.save;
      saved.has(id) ? saved.delete(id) : saved.add(id);
      updatePlan();
      render();
      if ($("#detail-dialog").open && currentEvent?.id === id) openEvent(id);
      toast(saved.has(id) ? "Saved to your plan." : "Removed from your plan.");
      return;
    }
    const clear = e.target.closest("[data-clear-filter]");
    if (clear) {
      clearFilter(clear.dataset.clearFilter);
      includeUnpriced = false;
      render();
      $("#view-title").focus({ preventScroll: true });
      return;
    }
    const date = e.target.closest("[data-date]");
    if (date) {
      $("#ondate").value = date.dataset.date;
      layout = "list";
      range = "";
      $("#month").value = date.dataset.date.slice(0, 7);
      render();
      $("#view-title").focus({ preventScroll: true });
    }
  });
  $$("[data-filter]").forEach(
    (b) =>
      (b.onclick = () => {
        quick[b.dataset.filter] = !quick[b.dataset.filter];
        if (!quick[b.dataset.filter]) delete quick[b.dataset.filter];
        b.setAttribute("aria-pressed", !!quick[b.dataset.filter]);
        limit = 45;
        render();
      }),
  );
  $$("[data-range]").forEach(
    (b) =>
      (b.onclick = () => {
        range = range === b.dataset.range ? "" : b.dataset.range;
        view = "agenda";
        $("#ondate").value = "";
        layout = "list";
        $$("[data-range]").forEach((x) =>
          x.classList.toggle("selected", x.dataset.range === range),
        );
        render();
      }),
  );
  // The chips, the town switch and the hint: the list is redrawn at once,
  // and the address follows (a filter: the current step is replaced).
  function chipChanged() {
    limit = 45;
    syncSwitches();
    render();
  }
  $("#category-chips").addEventListener("click", (e) => {
    const b = e.target.closest("[data-chip]");
    if (!b) return;
    F.toggleCategory(sel, b.dataset.chip, asking());
    chipChanged();
  });
  $("#source-chips").addEventListener("click", (e) => {
    const b = e.target.closest("[data-chip]");
    if (!b) return;
    F.toggleSource(sel, b.dataset.chip);
    chipChanged();
  });
  $("#categories-all").onclick = () => {
    F.allCategories(sel);
    chipChanged();
  };
  $("#categories-none").onclick = () => {
    F.noCategories(sel);
    chipChanged();
  };
  $("#sources-all").onclick = () => {
    F.allSources(sel);
    chipChanged();
  };
  $("#sources-none").onclick = () => {
    F.noSources(sel);
    chipChanged();
  };
  $("#sources-more").onclick = () => {
    sourcesOpen = !sourcesOpen;
    renderFacets();
  };
  const townTo = (nearby) => {
    if (sel.nearby === nearby) return;
    sel.nearby = nearby;
    if (nearby) loadNearby();
    chipChanged();
  };
  $("#town-home").onclick = () => townTo(false);
  $("#town-nearby").onclick = () => townTo(true);
  $("#town-hint-button").onclick = () => {
    townTo(true);
    $("#town-nearby").focus();
  };
  $("#school-layer").addEventListener("change", () => {
    if ($("#school-layer").checked !== F.schoolDates(sel, asking()))
      F.toggleCategory(sel, F.SCHOOLS, asking());
    chipChanged();
  });
  // Phones: the search and the town switch stay at the top of the screen
  // once scrolled past, and a "Today" button brings today back when the
  // page is scrolled away from it (or shows another month or day).
  const phone = matchMedia("(max-width: 650px)");
  const todayTarget = () =>
    layout === "month"
      ? document.querySelector("#events .month-cell.today")
      : document.querySelector("#events .day-group.is-today");
  function phoneBars() {
    barsQueued = false;
    const slot = $("#finder-slot"),
      bar = $("#finder-bar");
    const stuck = phone.matches && slot.getBoundingClientRect().top < 0;
    if (stuck !== bar.classList.contains("stuck")) {
      slot.style.minHeight = stuck ? slot.offsetHeight + "px" : "";
      bar.classList.toggle("stuck", stuck);
    }
    let show = false;
    if (phone.matches && loaded && ["agenda", "schools", "newcomer"].includes(view)) {
      const elsewhere =
        $("#month").value !== today.slice(0, 7) ||
        ($("#ondate").value && $("#ondate").value !== today) ||
        range === "weekend";
      const t = todayTarget();
      show =
        !!elsewhere ||
        (t
          ? t.getBoundingClientRect().bottom < (stuck ? bar.offsetHeight : 0)
          : $("#events").getBoundingClientRect().top < -innerHeight / 2);
    }
    if ($("#today-float").hidden === show) $("#today-float").hidden = !show;
  }
  function queueBars() {
    if (barsQueued) return;
    barsQueued = true;
    requestAnimationFrame(phoneBars);
  }
  addEventListener("scroll", queueBars, { passive: true });
  addEventListener("resize", queueBars, { passive: true });
  $("#today-float").onclick = () => {
    if (
      $("#month").value !== today.slice(0, 7) ||
      $("#ondate").value ||
      range === "weekend"
    ) {
      $("#month").value = today.slice(0, 7);
      $("#ondate").value = "";
      if (range === "weekend") range = "";
      limit = 45;
      render();
    }
    (todayTarget() || $("#events")).scrollIntoView({
      block: "start",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
    $("#events").focus({ preventScroll: true });
  };
  $$("[data-view]").forEach(
    (b) =>
      (b.onclick = async () => {
        if (
          ["mine", "updates"].includes(b.dataset.view) &&
          !account()?.accountId
        ) {
          toast("Sign in to manage your events.");
          window.open(SIGNIN_URL, "_blank", "noopener");
          return;
        }
        view = b.dataset.view;
        if (view === "plan") sharedPlan = null;
        range = "";
        layout = "list";
        if (view === "mine" || view === "updates") {
          if (!account()?.accountId) {
            toast("Sign in to manage your events.");
            window.open(SIGNIN_URL, "_blank", "noopener");
            return;
          }
          await loadMine();
        }
        render();
      }),
  );
  // Warm the search index, lazy-load nearby towns, and reveal "Try" suggestions
  // only while the search box or suggestion strip is active.
  let searchBlurTimer = null;
  function openSearchHelp() {
    clearTimeout(searchBlurTimer);
    $(".finder")?.classList.add("search-open");
  }
  function closeSearchHelpSoon() {
    clearTimeout(searchBlurTimer);
    searchBlurTimer = setTimeout(() => {
      const active = document.activeElement;
      if (active !== $("#search") && !$("#search-suggest")?.contains(active)) {
        $(".finder")?.classList.remove("search-open");
      }
    }, 140);
  }
  $("#search").addEventListener(
    "focus",
    () => {
      openSearchHelp();
      warmSearch();
      loadNearby();
    },
    { passive: true },
  );
  $("#search").addEventListener("blur", closeSearchHelpSoon, { passive: true });
  $("#search-suggest").addEventListener("focusin", openSearchHelp);
  $("#search-suggest").addEventListener("focusout", closeSearchHelpSoon);
  $("#search-suggest").addEventListener("mousedown", (e) => {
    if (e.target.closest("button")) e.preventDefault();
  });
  // The question is read as it is typed, after a short pause.
  $("#search").addEventListener("input", () => {
    loadNearby();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      limit = 45;
      includeUnpriced = false;
      includeNearby = false;
      render();
      syncAddress();
      announce();
    }, 150);
  });
  $("#search").addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    clearTimeout(searchTimer);
    limit = 45;
    forcePushAddress = true;
    render();
    syncAddress();
    announce(0);
  });
  // The age, a filter: its address replaces the current step.
  $("#age").addEventListener("input", () => {
    limit = 45;
    render();
  });
  $("#ondate").addEventListener("change", () => {
    limit = 45;
    range = "";
    if ($("#ondate").value) $("#month").value = $("#ondate").value.slice(0, 7);
    render();
  });
  $("#list-view").onclick = () => {
    layout = "list";
    render();
  };
  $("#month-view").onclick = () => {
    layout = "month";
    range = "";
    $("#ondate").value = "";
    render();
  };
  if ($("#places-view"))
    $("#places-view").onclick = () => {
      layout = "places";
      render();
    };
  $("#month").onchange = () => {
    range = "";
    $("#ondate").value = "";
    if (!$("#month").value) $("#month").value = today.slice(0, 7);
    render();
  };
  function shiftMonth(n) {
    const d = new Date($("#month").value + "-15T12:00:00Z");
    d.setUTCMonth(d.getUTCMonth() + n);
    $("#month").value = d.toISOString().slice(0, 7);
    range = "";
    $("#ondate").value = "";
    render();
  }
  $("#prev-month").onclick = () => shiftMonth(-1);
  $("#next-month").onclick = () => shiftMonth(1);
  $("#today").onclick = reset;
  $("#reset").onclick = reset;
  $("#more").onclick = () => {
    limit += 45;
    render();
  };
  $("#apply-filters").onclick = () => {
    render();
    $("#filters").classList.remove("open");
    $("#calendar-main")?.classList.remove("filters-open");
    $("#filter-toggle").setAttribute("aria-expanded", "false");
    $("#filter-toggle").textContent = "Filters";
    $("#view-title").focus();
  };
  $("#filter-toggle").onclick = () => {
    const open = $("#filters").classList.toggle("open");
    $("#calendar-main")?.classList.toggle("filters-open", open);
    $("#filter-toggle").setAttribute("aria-expanded", open);
    $("#filter-toggle").textContent = open ? "Close filters" : "Filters";
    if (open)
      $("#filters").scrollIntoView({
        block: "start",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
  };
  ["hero-add", "footer-add", "floating-add"].forEach(
    (id) => ($("#" + id).onclick = openAdd),
  );
  $("#digest").onclick = () => preferences();
  if ($("#alerts-btn")) $("#alerts-btn").onclick = () => preferences();
  $("#source-health").onclick = sourceHealth;
  $("#subscribe").onclick = subscribe;
  window.addEventListener("storage", (e) => {
    if (e.key === ACCOUNT_KEY) {
      loadMine(false);
      $("#signin-required").hidden = !!account()?.accountId;
    }
  });
  load();
  // The site's own search topics (search.topics) load beside the events, in
  // a few seconds at most, and never hold them up: once they are in, the
  // question on the page is read again with them.
  if (SEARCH && SEARCH.ready)
    SEARCH.ready.then(() => {
      readKey = "";
      if (loaded) render();
    });
  // Register offline/repeat-visit service worker when standalone server advertises
  // it (never shadows a host site's own root push-notification service worker).
  const swUrl = document.querySelector('meta[name="calendar-sw"]')?.content;
  if (
    swUrl &&
    "serviceWorker" in navigator &&
    (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")
  ) {
    window.addEventListener("load", () => {
      navigator.serviceWorker
        .register(swUrl, { scope: SITE.page_path || "/calendar" })
        .catch(() => {});
    });
  }
})();
