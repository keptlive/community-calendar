"use strict";
// An example search topic: trash and recycling pickup. Walked through in
// docs/search-topics.md; test/topics.test.cjs runs it.
//
// It reads "when is trash pickup", "is there recycling pickup tomorrow",
// "garbage day", "bulk pickup this week", finds the town's pickup entries
// ("Trash Pickup - North Route", "Recycling Collection"), and when none is
// listed for the day asked, says so, with the weekly day from the setting
// search.pickup_days ({"trash": "tuesday", "recycling": "friday"}).
//
// To use it on a site: copy it to web/calendar/site-topics/trash-pickup.js
// and add "trash-pickup" to the site setting search.topics (with the topics
// you keep on); the server and the page then both load it. See "Adding a
// topic to a site" in docs/search-topics.md.
(function (root) {
  function define(core) {
    const { EN, str, isObj, cap, fmt, span, R } = core;
    // The kinds of pickup, each with the words for it.
    const W = {
      pickupKinds: [
        ["trash", "trash|garbage|refuse|rubbish"],
        ["recycling", "recycling|recyclables?"],
        ["bulk", "bulk(?: items?)?|large items?"],
        ["yard waste", "yard waste|leaf|leaves|brush"],
      ],
      pickupWords: "pick ?ups?|pick - ups?|collections?|days?|schedule",
    };
    const KINDS = W.pickupKinds.map(([kind]) => kind);
    const kindOf = (text) => (W.pickupKinds.find(([, src]) => new RegExp(`^(?:${src})$`).test(text)) || [null])[0];
    // An entry of the pickup schedule: its title names a kind and a pickup.
    const pickupIn = (title) => {
      const t = " " + core.wordsIn(title).join(" ") + " ";
      if (!new RegExp(` (?:${W.pickupWords}) `).test(t)) return null;
      return W.pickupKinds.find(([, src]) => new RegExp(` (?:${src}) `).test(t)) || null;
    };

    return {
      name: "trash-pickup",
      words: W,
      synonyms: [["trash", "garbage", "refuse"]],
      settings: {
        // The weekly pickup day of each kind, for the note when no pickup is
        // listed: {"trash": "tuesday", "recycling": "friday"}.
        pickup_days: {},
      },
      // One subject per kind: an event has it when its title says that kind
      // and a pickup word ("Recycling Collection - South Route").
      subjects: Object.fromEntries(
        KINDS.map((kind) => [
          "pickup-" + kind.replace(" ", "-"),
          {
            label: kind + " pickup",
            match(p) {
              const k = pickupIn(str(p.ev.title));
              return k && k[0] === kind ? { w: 1, where: "title", via: kind + " pickup" } : null;
            },
          },
        ]),
      ),
      // Only kinds this topic knows, each with a weekday.
      clean(name, value) {
        if (name !== "pickup_days" || !isObj(value)) return undefined;
        return Object.fromEntries(Object.entries(value).filter(([k, d]) => KINDS.includes(k) && EN.weekdays.includes(str(d).toLowerCase())).map(([k, d]) => [k, str(d).toLowerCase()]));
      },
      compile(v) {
        return { days: isObj(v.pickup_days) ? v.pickup_days : {} };
      },
      // The last pickup listed, so "when is trash pickup" looks that far.
      scan(v, list) {
        v.pickupEnd = -Infinity;
        for (const p of list) if (pickupIn(str(p.ev.title))) v.pickupEnd = Math.max(v.pickupEnd, p.d1);
      },
      // Before the core reads "day" or "schedule" as anything else.
      early(c) {
        const kinds = W.pickupKinds.map(([, src]) => `(${src})`).join("|");
        R(c, `(?:${kinds}) (?:${W.pickupWords})`, (m) => {
          const kind = kindOf(m.slice(1).find(Boolean).trim());
          return { kind: "subject", value: "pickup-" + kind.replace(" ", "-"), pickup: kind, label: kind + " pickup" };
        });
      },
      about(q, x) {
        const part = x.parts.find((p) => p.pickup);
        q.pickup = part ? part.pickup : null;
        return !!part;
      },
      // With no date asked: the whole listed schedule.
      settle(q, x) {
        if (q.pickup) x.listed = { end: x.c.vocab ? x.c.vocab.pickupEnd : -Infinity, name: "the pickup schedule" };
      },
      // "Is there trash pickup tomorrow?" is about that day: never widened.
      answer(x) {
        if (x.q.pickup && x.q.dated) x.fixed = true;
      },
      // Nothing listed: say so, with the weekly day when the site gives one.
      empty(x, my) {
        const kind = x.q.pickup, w = x.base.when[0];
        if (!kind || !w) return undefined;
        const day = my.days[kind];
        return `No ${kind} pickup is listed for ${w.f === w.t ? fmt(w.f) : span(w.f, w.t)}.` + (day ? ` ${cap(kind)} is picked up on ${cap(day)}s.` : "");
      },
    };
  }
  if (typeof module === "object" && module && module.exports && typeof require === "function") module.exports = define;
  else if (root.CalendarSearch) root.CalendarSearch.topic(define);
  // (Loaded before search.js: search.js adds it when it loads, and says so.)
  else (root.CalendarSearchTopics = root.CalendarSearchTopics || []).push(define);
})(typeof globalThis === "object" ? globalThis : this);
