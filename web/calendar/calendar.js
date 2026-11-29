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
    ACCOUNT_KEY = SIGNIN.storage_key || "calendar-account",
    PLAN_KEY = SITE.plan_storage_key || "calendar-plan";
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
    loaded = false;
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
    document.title = name;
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
          if (current && l.href === location.pathname)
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
    const meta = document.querySelector('meta[name="description"]');
    if (meta && PLACE)
      meta.content = `Find something to do in ${PLACE}. Community events, school dates, registration reminders and plans with friends.`;
  })();
  const quick = {},
    today = localDay();
  $("#month").value = today.slice(0, 7);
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
      `<p class="tiny">The pipeline runs on our server. When a source is unavailable, existing events stay visible and their original check time is preserved.</p><div class="source-health">${sources.map((s) => `<div class="source-health-row"><strong>${escape(s.name)}</strong><p>${escape(labels[s.status] || s.status)}</p><small>${s.checked_at ? "Checked " + escape(new Date(s.checked_at).toLocaleString("en-US", { timeZone: TZ })) + " " + escape(TZ_LABEL) : "No direct source check recorded"}</small></div>`).join("")}</div>`,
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
  function filters() {
    const q = {
      ...quick,
      schooldates:
        $("#school-layer").checked ||
        view === "schools" ||
        $("#category").value === "schools" ||
        $("#source").value === "schools"
          ? "1"
          : "0",
    };
    if ($("#nearby").checked) q.nearby = "1";
    for (const k of ["category", "source", "age"])
      if ($("#" + k).value) q[k] = $("#" + k).value;
    if ($("#search").value.trim())
      q.q = $("#search").value.trim().toLowerCase();
    return q;
  }
  function matches(e, q) {
    if (q.schooldates === "0" && e.category === "schools") return false;
    if (!q.nearby && e.locality === "nearby") return false;
    if (q.category && e.category !== q.category) return false;
    if (q.source && e.source_key !== q.source) return false;
    if (
      q.q &&
      !`${e.title} ${e.description} ${e.source} ${e.location} ${(e.tags || []).join(" ")}`
        .toLowerCase()
        .includes(q.q)
    )
      return false;
    if (q.free && !/^(free|\$?0(?:\.00)?)(?:\s|$)/i.test(e.cost || ""))
      return false;
    if (
      q.free &&
      /(?:[$€£]\s*(?:[1-9]\d*|0\.\d*[1-9])|\b(?:USD|EUR|GBP)\s*[1-9]|\b[1-9]\d*(?:\.\d+)?\s*(?:dollars?|euros?|pounds?))/i.test(
        e.cost || "",
      )
    )
      return false;
    if (q.indoors && e.setting !== "indoors") return false;
    if (q.dropin && e.registration !== "drop-in") return false;
    const ages = (e.ages || []).join(" ").toLowerCase();
    if (
      q.kids &&
      !/kids|children|family|everyone|all ages|tween|grades/.test(ages) &&
      !(e.age_min != null && e.age_min < 13)
    )
      return false;
    if (
      q.adults &&
      !/adult|senior|everyone|all ages/.test(ages) &&
      !(e.age_max != null && e.age_max >= 18) &&
      !(e.age_min != null && e.age_min >= 18)
    )
      return false;
    if (q.age) {
      if (
        e.age_min == null &&
        e.age_max == null &&
        !/everyone|all ages/.test(ages)
      )
        return false;
      if (
        (e.age_min != null && +q.age < e.age_min) ||
        (e.age_max != null && +q.age > e.age_max)
      )
        return false;
    }
    return true;
  }
  function weekend() {
    const d = new Date(today + "T12:00:00Z").getUTCDay();
    const start = plus(today, d === 0 ? 0 : d === 6 ? 0 : 6 - d);
    return [start, plus(start, d === 0 ? 0 : 1)];
  }
  function active() {
    let list =
      view === "mine"
        ? mine
        : view === "plan"
          ? events.filter((e) =>
              sharedPlan ? sharedPlan.ids.includes(e.id) : saved.has(e.id),
            )
          : events;
    const q = filters();
    if (!["plan", "mine"].includes(view))
      list = list.filter((e) => matches(e, q));
    if (view === "registration") {
      const week = plus(today, 7);
      return list
        .filter(
          (e) =>
            e.status === "scheduled" &&
            (e.registration === "waitlist" ||
              (e.registration_opens?.slice(0, 10) >= today &&
                e.registration_opens.slice(0, 10) <= week) ||
              (e.registration_deadline?.slice(0, 10) >= today &&
                e.registration_deadline.slice(0, 10) <= week)),
        )
        .sort((a, b) =>
          (
            a.registration_deadline ||
            a.registration_opens ||
            "9999"
          ).localeCompare(
            b.registration_deadline || b.registration_opens || "9999",
          ),
        );
    }
    if (view === "schools") list = list.filter((e) => e.category === "schools");
    if (view === "newcomer") list = list.filter((e) => e.welcoming);
    if (["plan", "mine"].includes(view)) return list;
    if ($("#ondate").value)
      return list.filter((e) => e.date === $("#ondate").value);
    if (range === "today") return list.filter((e) => e.date === today);
    if (range === "weekend") {
      const [a, b] = weekend();
      return list.filter((e) => e.date >= a && e.date <= b);
    }
    const month = $("#month").value;
    return list.filter(
      (e) =>
        e.date.startsWith(month) &&
        (layout === "month" || month !== today.slice(0, 7) || e.date >= today),
    );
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
    if (e.status === "canceled") result.push(["Canceled", "cancel"]);
    else if (e.status === "postponed") result.push(["Postponed", "cancel"]);
    if (e.cost) result.push([e.cost, ""]);
    if (ageText(e)) result.push([ageText(e), ""]);
    if (e.registration === "drop-in") result.push(["Drop in", ""]);
    if (e.registration === "required")
      result.push(["Registration required", "reg"]);
    if (e.registration === "waitlist") result.push(["Waitlist", "reg"]);
    if (e.registration === "closed")
      result.push(["Registration closed", "reg"]);
    if (e.setting && e.setting !== "unknown")
      result.push([e.setting[0].toUpperCase() + e.setting.slice(1), ""]);
    if (e.category === "schools") result.push(["School date", ""]);
    return result
      .slice(0, 5)
      .map(([s, c]) => `<span class="tag ${c}">${escape(s)}</span>`)
      .join("");
  }
  function card(e) {
    const checked = saved.has(e.id);
    return `<article class="event-row ${e.category === "schools" ? "school" : e.category === "government" ? "civic" : ""}"><div class="event-body"><div class="event-meta"><span class="time">${e.all_day ? "All day" : timeLabel(e.time)}${e.end_time ? " – " + timeLabel(e.end_time) : ""}</span>${e.locality === "nearby" ? "<span>Nearby</span>" : ""}${e.changes?.length ? "<span>Updated</span>" : ""}</div><h3><button class="event-title" data-event="${escape(e.id)}">${escape(e.title)}</button></h3><p class="event-place">${escape(e.location || "Location not provided")}</p><div class="event-tags">${tags(e)}</div>${view === "registration" ? `<p class="tiny">${e.registration_deadline ? "Registration deadline: " + escape(e.registration_deadline.replace("T", " ")) : e.registration_opens ? "Registration opens: " + escape(e.registration_opens.replace("T", " ")) : "Confirmed waitlist"}</p>` : ""}<div class="row-actions"><a href="${escape(e.google_url)}" target="_blank" rel="noopener">＋ Google Calendar</a><button data-event="${escape(e.id)}">Details & other calendars ↗</button></div><p class="event-source">${escape(e.source)}${e.source_key === "community" ? " · added by a member" : ""}</p></div><button class="event-save ${checked ? "saved" : ""}" data-save="${escape(e.id)}" aria-label="${checked ? "Remove from" : "Save to"} my plan: ${escape(e.title)}" aria-pressed="${checked}">${checked ? "✓" : "＋"}</button></article>`;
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
    else if (["nearby", "school-layer"].includes(key))
      $("#" + key).checked = false;
    else $("#" + key).value = "";
    limit = 45;
  }
  function renderControls() {
    const ordinary = !["plan", "mine", "updates"].includes(view);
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
      indoors: "Indoors",
      dropin: "No registration",
    };
    for (const [key, label] of Object.entries(labels)) {
      document
        .querySelector('[data-filter="' + key + '"]')
        .setAttribute("aria-pressed", !!quick[key]);
      if (quick[key]) chips.push([key, label]);
    }
    if (range)
      chips.push(["range", range === "today" ? "Today" : "This weekend"]);
    if ($("#search").value.trim())
      chips.push(["search", "“" + $("#search").value.trim() + "”"]);
    if ($("#age").value) chips.push(["age", "Age " + $("#age").value]);
    if ($("#ondate").value)
      chips.push(["ondate", dateLabel($("#ondate").value)]);
    for (const key of ["category", "source"])
      if ($("#" + key).value)
        chips.push([key, $("#" + key).selectedOptions[0].textContent]);
    if ($("#nearby").checked) chips.push(["nearby", "Nearby towns"]);
    if ($("#school-layer").checked)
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
      view !== "agenda" || layout !== "list" || !loaded;
    if ($("#week-ribbon").hidden) return;
    const month = $("#month").value;
    let first = month === today.slice(0, 7) ? today : month + "-01";
    const selected = $("#ondate").value;
    if (selected && (selected < first || selected > plus(first, 6)))
      first = selected;
    const pool = events.filter((e) => matches(e, filters()));
    $("#week-ribbon").innerHTML =
      '<p class="ribbon-label">A little room in your week</p><div class="week-days">' +
      Array.from({ length: 7 }, (_, i) => {
        const date = plus(first, i),
          count = pool.filter((e) => e.date === date).length,
          chosen =
            selected === date ||
            (range === "today" && date === today) ||
            (range === "weekend" &&
              date >= weekend()[0] &&
              date <= weekend()[1]);
        return (
          '<button class="week-day" data-date="' +
          date +
          '" aria-pressed="' +
          chosen +
          '" aria-label="' +
          escape(dateLabel(date)) +
          ", " +
          count +
          " " +
          (count === 1 ? "event" : "events") +
          '"><span>' +
          escape(
            date === today ? "Today" : dateLabel(date, { weekday: "short" }),
          ) +
          "</span><strong>" +
          Number(date.slice(8)) +
          "</strong><small>" +
          count +
          " " +
          (count === 1 ? "event" : "events") +
          "</small></button>"
        );
      }).join("") +
      "</div>";
  }
  function render() {
    const focusedSave = document.activeElement?.dataset?.save;
    if (focusedSave)
      queueMicrotask(() => {
        const scope = $$("dialog[open]").at(-1) || document;
        const target = scope.querySelector(
          '[data-save="' + CSS.escape(focusedSave) + '"]',
        );
        (target || $("#view-title")).focus({ preventScroll: true });
      });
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
          : viewNames[view];
    if (view === "agenda" && $("#ondate").value)
      $("#view-title").textContent = dateLabel($("#ondate").value);
    $$("[data-view]").forEach((b) =>
      b.classList.toggle("active", b.dataset.view === view),
    );
    $("#list-view").setAttribute("aria-pressed", layout === "list");
    $("#month-view").setAttribute("aria-pressed", layout === "month");
    $("#age-note").hidden = !$("#age").value;
    const list = active();
    $("#result-count").textContent =
      list.length + " " + (list.length === 1 ? "event" : "events");
    $("#more").hidden = layout === "month" || list.length <= limit;
    $("#view-description").innerHTML =
      view === "registration"
        ? '<p class="view-note">Openings and deadlines in the next seven days, plus confirmed waitlists. <strong>Save a registration reminder separately from the event.</strong></p>'
        : view === "schools"
          ? '<p class="view-note">School dates have a sage stripe. Choose a school closure below to find community activities on that day.</p>'
          : view === "newcomer"
            ? '<p class="view-note">A little easier to walk through the door. These events have organizer-provided details about joining in.</p>'
            : view === "plan"
              ? '<p class="view-note">Saved on this device, with no account needed. Share a link so everyone has the same plan.</p><div class="plan-tools"><button class="primary" id="share-plan">Share this plan ↗</button><button id="clear-plan">Clear saved plan</button></div>'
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
        '<p class="view-note">A shared plan. Your own saved events stay on this device.</p><div class="plan-tools"><button class="primary" id="save-shared">Save all to my plan</button><button id="own-plan">View my saved plan</button><button id="share-plan">Share this plan ↗</button></div>';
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
      if ($("#clear-plan"))
        $("#clear-plan").onclick = () => {
          saved.clear();
          updatePlan();
          render();
        };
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
        `<div class="empty"><h3>${view === "plan" ? "Leave a little room for plans." : "Nothing here just yet."}</h3><p>${view === "plan" ? "Tap the ＋ on an event to build a plan." : view === "registration" ? "No verified registration openings, deadlines, or waitlists match these filters. Check the organizer for details." : "Try another date or fewer filters. Unknown ages, cost, or registration rules are never treated as a match."}</p><button id="empty-reset">${view === "plan" ? "Browse events" : "Clear filters"}</button></div>`;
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
    let html = "",
      last = "",
      rows = "";
    const flush = () => {
      if (!last) return;
      const label = dateLabel(last, { weekday: "short" });
      html += `<section class="day-group"><div class="date-stamp"><small>${escape(label)}</small><strong>${Number(last.slice(8))}</strong><small>${escape(dateLabel(last, { month: "short" }))}</small>${last === today ? '<span class="today-label">TODAY</span>' : ""}</div><div>${rows}</div></section>`;
    };
    for (const e of list.slice(0, limit)) {
      if (e.date !== last) {
        flush();
        last = e.date;
        rows = "";
      }
      if (view === "plan")
        for (const warning of CalendarPlanning.warnings(list, list.indexOf(e)))
          rows += '<p class="plan-warning">' + escape(warning) + "</p>";
      rows += card(e);
    }
    flush();
    $("#events").innerHTML = html;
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
        es = list.filter((e) => e.date === d);
      html += `<div class="month-cell ${d === today ? "today" : ""}"><button class="month-date" data-date="${d}" aria-label="Show ${dateLabel(d)}, ${es.length} ${es.length === 1 ? "event" : "events"}" ${d === today ? 'aria-current="date"' : ""}>${i}<span class="month-count">${es.length ? es.length + " " + (es.length === 1 ? "event" : "events") : ""}</span></button>${es
        .slice(0, 3)
        .map(
          (e) =>
            `<button class="month-event" data-event="${escape(e.id)}" title="${escape(timeLabel(e.time) + " " + e.title)}" aria-label="${escape(e.title)}">${escape(e.title)}</button>`,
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
  function reset() {
    sharedPlan = null;
    for (const k of Object.keys(quick)) delete quick[k];
    range = "";
    view = "agenda";
    layout = "list";
    limit = 45;
    for (const k of ["search", "age", "category", "source", "ondate"])
      $("#" + k).value = "";
    $("#nearby").checked = false;
    $("#school-layer").checked = false;
    $("#month").value = today.slice(0, 7);
    $$("[data-filter]").forEach((b) => b.setAttribute("aria-pressed", "false"));
    $$("[data-range]").forEach((b) => b.classList.remove("selected"));
    render();
  }
  async function load() {
    $("#events").setAttribute("aria-busy", "true");
    try {
      const data = await api("events?nearby=1");
      events = data.events;
      loaded = true;
      $("#events").setAttribute("aria-busy", "false");
      sources = data.sources;
      $("#preview-notice").hidden = !data.preview_mode;
      $("#source").innerHTML =
        '<option value="">All organizations</option>' +
        sources
          .sort((a, b) => a.name.localeCompare(b.name))
          .map(
            (s) =>
              `<option value="${escape(s.key)}">${escape(s.name)}</option>`,
          )
          .join("");
      $("#source-status").hidden = !data.source_error;
      if (data.source_error)
        $("#source-status").textContent = data.source_error;
      await loadMine(false);
      render();
      const q = new URLSearchParams(location.search);
      if (q.get("view") === "weekend") {
        range = "weekend";
        render();
      }
      if (q.get("event")) await openEvent(q.get("event"));
      if (q.get("plan")) openSharedPlan(q.get("plan"));
    } catch (e) {
      $("#events").innerHTML =
        `<div class="empty"><h3>The calendar couldn’t load.</h3><p>${escape(e.message)}</p><button id="retry">Try again</button></div>`;
      $("#events").setAttribute("aria-busy", "false");
      $("#result-count").textContent = "Calendar unavailable";
      $("#retry").onclick = load;
    }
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
    } catch (e) {
      if (showError) toast(e.message);
    }
  }
  function detailFact(label, value) {
    return `<div><dt>${label}</dt><dd>${escape(value || "Details not provided")}</dd></div>`;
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
      followed = (prefs.follow || []).includes(id);
    $("#detail-content").innerHTML =
      `<p class="eyebrow">${escape(e.source)}${e.category === "government" ? " · CIVIC MEETING" : ""}</p><h2 id="detail-title">${escape(e.title)}</h2>${e.status !== "scheduled" ? `<div class="notice error"><strong>${e.status === "canceled" ? "This event is canceled." : "This event is postponed."}</strong> Check the organizer’s source before making plans.</div>` : ""}<p class="detail-time">${escape(dateLabel(e.date))} · ${e.all_day ? "All day" : timeLabel(e.time)}${e.end_time ? "–" + timeLabel(e.end_time) : ""}</p><p class="detail-location">${escape(e.location)}</p>${
        e.changes?.length
          ? `<div class="change-log"><strong>What changed</strong>${e.changes
              .slice(0, 3)
              .map(
                (c) =>
                  `<p class="tiny">${new Date(c.at).toLocaleString("en-US", { timeZone: TZ })} ${escape(TZ_LABEL)}</p><ul>${c.fields.map((f) => `<li>${escape(f.label)}: ${escape(f.before)} → <strong style="display:inline">${escape(f.after)}</strong></li>`).join("")}</ul>`,
              )
              .join("")}</div>`
          : ""
      }<p class="detail-description">${escape(e.description || "The organizer has not provided a description.")}</p>${e.welcoming ? `<div class="notice"><strong>A good place to start</strong><p>${escape(e.welcoming)}</p></div>` : ""}<dl class="detail-facts">${detailFact("Total cost", e.cost)}${detailFact("Ages", ageText(e))}${detailFact("Registration", regLabels[e.registration])}${detailFact("Duration", e.time && e.end_time ? timeLabel(e.time) + "–" + timeLabel(e.end_time) : e.all_day ? "All day" : "")}${detailFact("Indoor / outdoor", e.setting === "unknown" ? "" : e.setting)}${detailFact("Accessibility", e.accessibility)}${detailFact("Parking", e.parking)}${detailFact("Rain plan", e.rain_plan)}</dl>${e.registration_url && e.status === "scheduled" ? `<p style="margin-bottom:18px"><a class="primary" target="_blank" rel="noopener" href="${escape(e.registration_url)}">${e.registration === "waitlist" ? "Join the waitlist" : e.registration === "closed" ? "Check registration" : "Register with the organizer"} ↗</a></p>` : ""}${e.registration_opens || e.registration_deadline ? `<div class="notice"><strong>Register now, attend later</strong>${e.registration_opens ? `<p>Opens: ${escape(e.registration_opens.replace("T", " "))} ${escape(TZ_LABEL)}</p>` : ""}${e.registration_deadline ? `<p>Deadline: ${escape(e.registration_deadline.replace("T", " "))} ${escape(TZ_LABEL)}</p>` : ""}<a href="${API}event.ics?id=${encodeURIComponent(id)}&kind=registration">Save registration reminder (.ics)</a> · <button class="text-button" id="google-registration">Google registration reminder ↗</button></div>` : ""}${e.category === "government" ? `<section class="notice"><strong>The civic connection</strong><p>${escape(e.agenda || "Read the organizer’s agenda and related reporting for this meeting.")}</p>${e.attendance ? `<p>${escape(e.attendance)}</p>` : ""}${e.comment_instructions ? `<p>${escape(e.comment_instructions)}</p>` : ""}${e.url ? `<a href="${escape(e.url)}" target="_blank" rel="noopener">Agenda & meeting information ↗</a>` : ""}${e.watch_url ? `<p><a href="${escape(e.watch_url)}" target="_blank" rel="noopener">Watch / recording ↗</a></p>` : ""}${e.reporting_url ? `<p><a href="${escape(e.reporting_url)}" target="_blank" rel="noopener">Related reporting & project history ↗</a></p>` : ""}<button class="text-button" id="follow-topic">Follow a topic or project</button></section>` : ""}<div class="detail-actions"><a class="primary" href="${escape(e.google_url)}" target="_blank" rel="noopener">＋ Google Calendar</a><a href="${escape(e.ics_url)}">Apple / Outlook / .ics</a><button data-save="${escape(id)}">${saved.has(id) ? "✓ In your plan" : "＋ Save to your plan"}</button><button id="follow-event">${followed ? "✓ Following changes" : "Follow changes"}</button><button id="share-event">Share event ↗</button></div>${e.category === "schools" ? '<p style="margin-top:15px"><button id="school-activities">Find activities on this date →</button></p>' : ""}<div class="source-check">${e.url ? `<a href="${escape(e.url)}" target="_blank" rel="noopener">Organizer’s source ↗</a>` : ""}<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e.location)}" target="_blank" rel="noopener">Map & directions ↗</a><p>Checked ${e.checked_at ? escape(new Date(e.checked_at).toLocaleString("en-US", { timeZone: TZ })) + " " + escape(TZ_LABEL) : "date not provided"}.</p><button class="text-button" id="correct-event">Suggest a correction</button>${canEdit ? '<button class="text-button" id="edit-event">Edit or cancel this session</button>' : ""}</div>`;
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
    $("#follow-event").onclick = () => followEvent(e);
    $("#share-event").onclick = () =>
      copyLink(location.origin + "/calendar?event=" + encodeURIComponent(id));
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
        reset();
        $("#ondate").value = e.date;
        $("#category").value = "events";
        render();
      };
    if ($("#follow-topic")) $("#follow-topic").onclick = () => preferences();
    if ($("#google-registration"))
      $("#google-registration").onclick = () =>
        window.open(e.registration_google_url, "_blank", "noopener");
  }
  async function copyLink(url) {
    utility(
      "Share this link",
      '<p class="tiny">Anyone with the link can open it.</p><div class="copy-row" style="margin-top:18px"><input id="share-link" aria-label="Share link" readonly value="' +
        escape(url) +
        '"><button id="copy-share">Copy link</button></div><p style="margin-top:16px"><a href="' +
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
      sharedPlan = p;
      render();
      toast("Shared plan opened. Your saved events are unchanged.");
    } catch (e) {
      toast(e.message);
    }
  }
  async function followEvent(e) {
    if (!account()?.accountId) {
      toast("Sign in to follow event changes.");
      window.open(SIGNIN_URL, "_blank", "noopener");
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
    await loadMine(false);
    if (!account()?.accountId) {
      utility(
        "Make it your weekend.",
        `<p>Sign in to choose interests and receive the Thursday digest or event updates.</p><p style="margin-top:20px"><a class="primary" href="${escape(SIGNIN_URL)}" target="_blank" rel="noopener">${escape(SIGNIN.label || "Sign in")} ↗</a></p>`,
      );
      return;
    }
    const p = prefs;
    utility(
      escape(SITE.digest_title || "Your weekend") + ".",
      `<p class="tiny">A short selection on Thursdays at 4 p.m. ${escape(TZ_LABEL)}. Your choices, no guesswork.</p><form class="utility-form" id="prefs-form"><label class="toggle"><input type="checkbox" name="digest" ${p.digest ? "checked" : ""}>Send me the Thursday weekend digest</label><label>Interests<input name="interests" value="${escape((p.interests || []).join(", "))}" placeholder="e.g. music, hiking, art"></label><label>Ages to plan for (optional)<input name="ages" value="${escape((p.ages || []).join(", "))}" placeholder="e.g. 6, 10"></label><label class="toggle"><input type="checkbox" name="free" ${p.free ? "checked" : ""}>Only events explicitly listed as free</label><label class="toggle"><input type="checkbox" name="nearby" ${p.nearby ? "checked" : ""}>Include nearby towns</label><label>Follow organizations for changes<select name="sources" multiple size="5">${sources.map((s) => `<option value="${escape(s.key)}" ${(p.sources || []).includes(s.key) ? "selected" : ""}>${escape(s.name)}</option>`).join("")}</select></label><p class="hint">Select multiple organizations to hear about new events and meaningful changes.</p><label>Topics or projects to follow<input name="topics" value="${escape((p.topics || []).join(", "))}" placeholder="e.g. waterfront, zoning"></label><label>Delivery<select name="delivery"><option value="none">In-app updates only</option><option value="email" ${p.email ? "selected" : ""}>Email to my verified address</option><option value="push" ${p.push ? "selected" : ""}>Notifications on my phone</option></select></label><p class="hint">Set up email or phone notifications in your account first. Calendar updates are separate from any other subscriptions you have.</p><div id="prefs-error" class="notice error" hidden></div><button class="primary">Save preferences</button></form>`,
    );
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
            email: d.get("delivery") === "email",
            push: d.get("delivery") === "push",
            follow: [...follow],
          },
          "POST",
        );
        $("#utility-dialog").close();
        toast("Calendar preferences saved.");
      } catch (e) {
        errorBox($("#prefs-error"), e);
      }
    };
  }
  function subscribe() {
    const q = new URLSearchParams(filters());
    q.delete("q");
    const feed = location.origin + API + "feed.ics?" + q.toString();
    utility(
      PLACE ? "Take " + escape(PLACE) + " with you." : "Take it with you.",
      `<p>Subscribe to future events matching your current category, organization, age and quick filters. Date shortcuts are not applied to a continuing subscription.</p><div class="utility-links"><a href="https://calendar.google.com/calendar/u/0/r?cid=${encodeURIComponent(feed)}" target="_blank" rel="noopener">Subscribe in Google Calendar ↗</a><a href="${escape(feed.replace(/^https?:/, "webcal:"))}">Subscribe in Apple Calendar / a calendar app ↗</a><a href="${escape(feed)}">Download calendar (.ics)</a></div><label class="tiny">For Outlook or another app: add a calendar from the web</label><div class="copy-row"><input id="feed-url" aria-label="Subscription URL" readonly value="${escape(feed)}"><button id="copy-feed">Copy</button></div><p class="hint" style="margin-top:12px">Subscriptions refresh on your calendar app’s schedule. Downloading a file is a one-time import. For prompt change alerts, follow an event here.</p>`,
    );
    $("#copy-feed").onclick = () => copyLink(feed);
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
                `<a href="/calendar?event=${encodeURIComponent(x.id)}" target="_blank" rel="noopener">${escape(x.title)}</a>`,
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
    const date = e.target.closest(".month-date");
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
  [
    "search",
    "age",
    "ondate",
    "category",
    "source",
    "nearby",
    "school-layer",
  ].forEach((id) =>
    $("#" + id).addEventListener(
      ["search", "age"].includes(id) ? "input" : "change",
      () => {
        limit = 45;
        if (id === "ondate") range = "";
        render();
      },
    ),
  );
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
  $("#month").onchange = () => {
    range = "";
    $("#ondate").value = "";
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
    $("#filter-toggle").setAttribute("aria-expanded", "false");
    $("#filter-toggle").textContent = "More filters";
    $("#view-title").focus();
  };
  $("#filter-toggle").onclick = () => {
    const open = $("#filters").classList.toggle("open");
    $("#filter-toggle").setAttribute("aria-expanded", open);
    $("#filter-toggle").textContent = open ? "Close filters" : "More filters";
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
  $("#source-health").onclick = sourceHealth;
  $("#subscribe").onclick = subscribe;
  window.addEventListener("storage", (e) => {
    if (e.key === ACCOUNT_KEY) {
      loadMine(false);
      $("#signin-required").hidden = !!account()?.accountId;
    }
  });
  load();
})();
