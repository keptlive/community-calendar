"use strict";
// The "page" part of the site config: wording, colours, masthead and footer
// of the calendar page, written into web/calendar/index.html by the
// standalone server. Without it the page is served exactly as shipped.
// See docs/configuration.md, "The page".

const TEXTS = [
  "theme_color",
  "heading",
  "intro",
  "add_title",
  "add_text",
  "search_placeholder",
  "app_short_name",
  "icon",
  "apple_icon",
  "theme_storage_key",
];
const THEMES = ["", "news"];
const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);
const text = (v) => (typeof v === "string" ? v.trim() : "");
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
// An address on the site, or a web address. Nothing else goes in a link.
const address = (v) => {
  const s = text(v);
  return /^(?:\/(?!\/)|https?:\/\/)[^\s"'()<>\\]*$/.test(s) ? s : "";
};

function settings(raw) {
  const problems = [];
  if (raw === null || raw === undefined) return { value: null, problems };
  if (!isObject(raw))
    return { value: null, problems: ["page should be an object; ignored."] };
  const linkList = (list, name) => {
    if (list === undefined) return [];
    if (!Array.isArray(list)) {
      problems.push(`page.${name} should be a list of links; ignored.`);
      return [];
    }
    return list.slice(0, 40).flatMap((l) => {
      const label = text(l?.label);
      const href = address(l?.href);
      if (label && href) return [{ label, href, strong: l.strong === true }];
      problems.push(
        `page.${name}: a link needs a label and an address (/path or https://…); left out.`,
      );
      return [];
    });
  };
  const one = (v, name) =>
    v === undefined || v === null ? null : linkList([v], name)[0] || null;
  const value = {};
  for (const key of TEXTS) value[key] = text(raw[key]);
  if (value.theme_color && !/^#[0-9a-f]{6}$/i.test(value.theme_color)) {
    problems.push(
      `page.theme_color "${value.theme_color}" is not a colour such as "#234d3d"; ignored.`,
    );
    value.theme_color = "";
  }
  for (const key of ["icon", "apple_icon"])
    if (value[key] && !address(value[key])) {
      problems.push(`page.${key} is not an address; ignored.`);
      value[key] = "";
    }
  value.theme = text(raw.theme);
  if (!THEMES.includes(value.theme)) {
    problems.push(`page.theme "${value.theme}" is not known; ignored.`);
    value.theme = "";
  }
  value.add_events = raw.add_events !== false;
  value.links = linkList(raw.links, "links");
  value.feeds = linkList(raw.feeds, "feeds");
  value.stylesheets = (
    Array.isArray(raw.stylesheets) ? raw.stylesheets : []
  ).filter((href) => {
    if (address(href)) return true;
    problems.push("page.stylesheets: not an address; left out.");
    return false;
  });
  value.fonts = {};
  for (const key of ["text", "display"]) {
    const src = isObject(raw.fonts) ? raw.fonts[key] : undefined;
    if (src === undefined) continue;
    if (address(src)) value.fonts[key] = address(src);
    else problems.push(`page.fonts.${key} is not an address; ignored.`);
  }
  const m = isObject(raw.masthead) ? raw.masthead : {};
  value.masthead = {
    title: text(m.title),
    tagline: text(m.tagline),
    place: text(m.place),
    nav: linkList(m.nav, "masthead.nav"),
    more_label: text(m.more_label) || "More",
    more: linkList(m.more, "masthead.more"),
  };
  const f = isObject(raw.footer) ? raw.footer : {};
  value.footer = {
    title: text(f.title),
    links: linkList(f.links, "footer.links"),
    note: text(f.note),
    note_link: one(f.note_link, "footer.note_link"),
    related_label: text(f.related_label),
    related: linkList(f.related, "footer.related"),
  };
  return { value, problems };
}

// Put `value` in place of the one part of the page that matches `find`.
function put(html, find, value) {
  let found = false;
  const out = html.replace(find, () => {
    found = true;
    return value;
  });
  if (!found) throw new Error(`The calendar page has no part ${find}.`);
  return out;
}

const link = (l, extra = "") =>
  `<a href="${esc(l.href)}"${extra}>${esc(l.label)}</a>`;
const row = (list) => list.map((l) => link(l)).join(" · ");

const MOON =
  '<svg class="ico-dark" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 13.3A8.4 8.4 0 1 1 10.7 3.5a6.6 6.6 0 0 0 9.8 9.8z"/></svg>';
const SUN =
  '<svg class="ico-light" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4.1"/><path d="M12 2.4v2.2M12 19.4v2.2M4.2 4.2l1.6 1.6M18.2 18.2l1.6 1.6M2.4 12h2.2M19.4 12h2.2M4.2 19.8l1.6-1.6M18.2 5.8l1.6-1.6"/></svg>';

function newsMasthead(site) {
  const m = site.page.masthead;
  const title = m.title || site.name;
  const here = site.page_path || "/calendar";
  const nav = (l) => link(l, l.href === here ? ' aria-current="page"' : "");
  return `
    <header class="news-masthead">
      <button class="news-theme" id="news-theme" type="button" aria-label="Switch to dark mode" title="Dark mode">${MOON}${SUN}</button>
      <p class="news-title"><a href="${esc(site.home_url)}">${esc(title)}</a></p>${
        m.tagline
          ? `
      <div class="news-tagline">${esc(m.tagline)}</div>`
          : ""
      }
      <div class="news-sub">${esc(m.place)} <span id="news-date"></span></div>
      <div class="news-rule"></div>
    </header>${
      m.nav.length || m.more.length
        ? `
    <nav class="news-nav${m.more.length ? " has-more" : ""}" aria-label="${esc(title)}">
      <div class="news-nav-inner">${m.nav.map(nav).join("")}${
        m.more.length
          ? `<details class="news-more"><summary>${esc(m.more_label)} <span aria-hidden="true">▾</span></summary><div class="news-more-panel">${m.more
              .map((l) => link(l, l.strong ? ' class="strong"' : ""))
              .join("")}</div></details>`
          : ""
      }</div>
    </nav>`
        : ""
    }`;
}

function newsFooter(site) {
  const f = site.page.footer;
  return `
    <footer class="news-footer">
      <div class="news-footer-brand">${esc(f.title || site.page.masthead.title || site.name)}</div>${
        f.links.length
          ? `
      <div class="news-footer-links">${row(f.links)}</div>`
          : ""
      }${
        f.note || f.note_link
          ? `
      <div class="news-footer-note">${esc(f.note)}${f.note_link ? " " + link(f.note_link) : ""}</div>`
          : ""
      }${
        f.related.length
          ? `
      <div class="news-related"><span>${esc(f.related_label)}</span> ${row(f.related)}</div>`
          : ""
      }
    </footer>`;
}

// The page with the site's settings and, with event_links, its plain links.
function apply(html, site, links = "") {
  let out = html;
  if (links) out = put(out, "\n    </main>", `\n      ${links}\n    </main>`);
  const p = site.page;
  if (!p) return out;
  const news = p.theme === "news";
  if (p.theme_color)
    out = put(
      out,
      /<meta name="theme-color" content="[^"]*" \/>/,
      `<meta name="theme-color" content="${esc(p.theme_color)}" />`,
    );
  if (p.heading)
    out = put(out, /<h1>[^<]*<\/h1>/, `<h1>${esc(p.heading)}</h1>`);
  if (p.intro || p.links.length)
    out = put(
      out,
      /<p class="lede">([\s\S]*?)<\/p>/,
      `<p class="lede">${
        esc(p.intro) || html.match(/<p class="lede">([\s\S]*?)<\/p>/)[1]
      }</p>${p.links.length ? `\n          <p class="page-links">${row(p.links)}</p>` : ""}`,
    );
  if (p.add_title)
    out = put(
      out,
      "<strong>Seen a flyer around town?</strong",
      `<strong>${esc(p.add_title)}</strong`,
    );
  if (p.add_text)
    out = put(
      out,
      "<small>Take a photo. We’ll fill in the details.</small",
      `<small>${esc(p.add_text)}</small`,
    );
  if (p.search_placeholder)
    out = put(
      out,
      /placeholder="Ask: [^"]*"/,
      `placeholder="${esc(p.search_placeholder)}"`,
    );

  const face = (family, src, weights) =>
    `@font-face{font-family:${family};src:url("${src}") format("woff2");font-weight:${weights};font-display:swap}`;
  const css =
    (p.fonts.text ? face("Inter", p.fonts.text, "400 700") : "") +
    (p.fonts.display ? face("DMSerif", p.fonts.display, "400 900") : "") +
    (p.add_events
      ? ""
      : '#hero-add,#floating-add,#footer-add,[data-view="mine"]{display:none!important}');
  const head = [
    p.icon &&
      `<link rel="icon"${/\.svg$/.test(p.icon) ? ' type="image/svg+xml"' : ""} href="${esc(p.icon)}" />`,
    p.apple_icon && `<link rel="apple-touch-icon" href="${esc(p.apple_icon)}" />`,
    ...p.feeds.map(
      (f) =>
        `<link rel="alternate" type="application/rss+xml" title="${esc(f.label)}" href="${esc(f.href)}" />`,
    ),
    news &&
      '<link rel="stylesheet" href="/calendar/assets/themes/news.css" />',
    ...p.stylesheets.map((href) => `<link rel="stylesheet" href="${esc(href)}" />`),
    css && `<style>${css}</style>`,
  ].filter(Boolean);
  if (head.length)
    out = put(
      out,
      /(?=\n {4}<!-- Site name, time zone and wording\.)/,
      head.map((h) => "\n    " + h).join(""),
    );
  if (news) {
    // Before the styles and the first paint, so the reader's choice of light
    // or dark never flashes.
    out = put(
      out,
      /(?=\n {4}<link rel="stylesheet")/,
      `\n    <script src="/calendar/assets/themes/news.js" data-theme-key="${esc(p.theme_storage_key)}" data-timezone="${esc(site.timezone)}"></script>`,
    );
    out = put(out, "<body>", '<body class="news">');
    out = put(
      out,
      /(?=\n {4}<header class="masthead">)/,
      newsMasthead(site),
    );
    out = put(
      out,
      /(?=\n {4}<button id="floating-add")/,
      newsFooter(site),
    );
  }
  return out;
}

// The web app manifest with the site's name, address and colour, or null
// when the site sets none of them (the shipped file is served).
function manifest(site, shipped) {
  const p = site.page;
  if (!site.page_path && !p?.theme_color && !p?.app_short_name) return null;
  const at = site.page_path || "/calendar";
  return JSON.stringify(
    {
      ...JSON.parse(shipped),
      name: site.name,
      short_name: p?.app_short_name || site.short_name || site.name,
      start_url: at,
      scope: at,
      ...(p?.theme_color ? { theme_color: p.theme_color } : {}),
    },
    null,
    2,
  );
}

module.exports = { settings, apply, manifest };
