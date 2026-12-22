// The "news" theme's own script: the reader's light or dark choice, shared
// with the rest of the site under its storage key (page.theme_storage_key),
// today's date in the masthead, and the masthead's theme button. The
// calendar's own theme logic (calendar.js) reads "calendar-theme".
(function () {
  "use strict";
  if (typeof document === "undefined") return; // not a browser page
  var CAL_KEY = "calendar-theme";
  var mine = document.currentScript ? document.currentScript.dataset : {};
  var SITE_KEY = mine.themeKey || "site-theme";
  function saved() {
    try {
      var t = localStorage.getItem(SITE_KEY);
      return t === "dark" || t === "light" ? t : null;
    } catch (e) {
      return null;
    }
  }
  function store(theme) {
    try {
      localStorage.setItem(SITE_KEY, theme);
      localStorage.setItem(CAL_KEY, JSON.stringify(theme));
    } catch (e) {}
  }
  // Before first paint: the reader's choice on the site's other pages holds here too.
  var chosen = saved();
  try {
    if (chosen) {
      localStorage.setItem(CAL_KEY, JSON.stringify(chosen));
      document.documentElement.dataset.theme = chosen;
    } else {
      localStorage.removeItem(CAL_KEY);
    }
  } catch (e) {}

  function isDark() {
    var t = document.documentElement.dataset.theme;
    if (t === "dark" || t === "light") return t === "dark";
    return matchMedia("(prefers-color-scheme: dark)").matches;
  }
  document.addEventListener("DOMContentLoaded", function () {
    var date = document.getElementById("news-date");
    if (date) {
      var wide = matchMedia("(min-width: 481px)").matches;
      date.textContent =
        "· " +
        new Intl.DateTimeFormat("en-US", {
          timeZone: mine.timezone || undefined,
          weekday: wide ? "long" : undefined,
          month: wide ? "long" : "short",
          day: "numeric",
          year: "numeric",
        }).format(new Date());
    }
    var button = document.getElementById("news-theme");
    var inner = document.getElementById("theme-toggle");
    if (!button) return;
    function label() {
      var dark = isDark();
      button.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
      button.title = dark ? "Light mode" : "Dark mode";
    }
    button.addEventListener("click", function () {
      var next = isDark() ? "light" : "dark";
      store(next);
      // Let the calendar's own switch apply it, so its state stays in step.
      if (inner && (inner.getAttribute("aria-pressed") === "true") !== (next === "dark")) inner.click();
      document.documentElement.dataset.theme = next;
      store(next);
      label();
    });
    label();
  });
})();
