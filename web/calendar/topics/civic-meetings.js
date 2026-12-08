"use strict";
// Search topic: civic meetings. The meetings of a town's boards, councils
// and commissions (events in category government): a board by its name
// ("planning board", "the village board") or by a short name the site gives
// (setting search.meeting_bodies: "ZBA"), "is there a village meeting
// tonight", "what meetings are this week", "public hearing", "planning board
// agenda", "watch the village board meeting", and the notes when none is
// listed. The school board stays the school calendar's. The topic interface
// is described at the top of the topics section of search.js and in
// docs/search-topics.md; the meetings module in docs/meetings.md. In Node,
// search.js loads this file itself; the page loads it as a plain script
// after search.js.
(function (root) {
  function define(core) {
    const { EN, STOP, DAY, str, isObj, esc, tokenize, stem, fmt, wall, wday, R, statusOf, mins } = core;
    const report = typeof core.report === "function" ? core.report : () => {};
    // General words only: a town's own boards come from its events and the
    // site's settings, never from this file. (The tables' names are words of
    // their own values: they join the spelling words, and add none.)
    const W = {
      // What a board is called: "Planning Board", "Conservation Council".
      boards: "boards?|councils?|commissions?|committees?|subcommittees?|trustees|authority|agency|legislature|selectboard|aldermen|selectmen|commissioners",
      // A meeting, asked after a board's name ("planning board work session").
      meetings: "meetings?|mtgs?|work sessions?|sessions?|public hearings?|hearings?|workshops?",
      // The government a meeting is of, before "meeting" ("village meeting").
      // (Not "local": local meetings may be anyone's.)
      civic: "village|town|city|county|municipal|government|governmental|civic|public",
      // What a meeting's listing links to, as asked.
      agendas: [
        ["agenda", "agendas?|agenda packets?"],
        ["packet", "packets?|board packets?|meeting packets?"],
        // ("in 30 minutes" is a time.)
        ["minutes", "(?<!\\d )minutes"],
        ["watch", "watch(?:ing)?|videos?|live ?streams?|streams?|streaming|streamed|recordings?|recorded|online|on zoom|zoom|virtual(?:ly)?|remote(?:ly)?"],
        ["coverage", "coverage|news|reporting|articles?|stories"],
      ],
      // The school board and the school's own words: the school calendar's.
      schools: "schools?|school board|board of (?:ed|education)|boe|pta|pto|ptsa|superintendent",
    };
    // At most this many boards are learned from the events (those with the
    // most meetings); the site's own (meeting_bodies) come on top.
    const MAX_BOARDS = 60;
    // A meeting with no end time: three hours.
    const ASSUMED = 180;
    const DOC_SRC = W.agendas.map(([, src]) => src).join("|");
    const DOC_OF = W.agendas.map(([k, src]) => [k, new RegExp(`^(?:${src})$`)]);
    const SCHOOL = new RegExp(` (?:${W.schools}) `);
    const BODY_T = new RegExp(`^(?:${W.boards})$`);
    // "village meeting", "town meetings", "public hearing", "government
    // meetings". (Not "public session": an ice rink's skating session.)
    const CIVIC_SRC = `((?:(?:${W.civic}) )+)(meetings?|mtgs?|hearings?)`;
    const CIVIC = new RegExp(` ${CIVIC_SRC} `);
    // After the rest is read, a meeting word with nothing else telling
    // ("what meetings are this week", "next meeting", "meeting agenda").
    const LOOSE_TEST = / (?:meetings?|mtgs?|agendas?) /;
    const LOOSE_WORD = new RegExp(`^(?:meetings?|mtgs?|agendas?|scheduled|listed|coming|held|happening|planned|${W.civic}|${DOC_SRC.replace("(?<!\\d )", "")})$`);
    // Whether a meeting is off, asked beside a board: "is the zba meeting
    // canceled". (Read, never a word an event must have.)
    const STATUS_SRC = "canceled|cancelled|cancell?ations?|postponed|rescheduled|called off|still on";
    // The kinds of meeting asked after a board's name, as tokens.
    const KIND_SEQ = [["work", "sessions?"], ["public", "hearings?"], ["meetings?"], ["mtgs?"], ["sessions?"], ["hearings?"], ["workshops?"]].map((ws) => ws.map((w) => new RegExp(`^${w}$`)));
    // ...and before it, "meeting of the planning board".
    const KIND_OF = /^(?:meetings?|mtgs?|sessions?|hearings?|workshops?)$/;
    // Words that are no part of a board's name, in a title.
    const NOT_NAME = new RegExp(`^(?:${W.meetings}|work|regular|special|joint|annual|monthly|emergency|organizational|reorganization|business|budget|public|agenda|notice|canceled|cancelled|postponed|rescheduled|revised|amended|updated|virtual|hybrid|zoom|${[...EN.weekdays, ...EN.months].join("|")})$`);
    const NAME_WORD = (w) => /^\p{L}[\p{L}'’]*$/u.test(w) && !STOP.has(w) && !NOT_NAME.test(w);
    // A government event that is a meeting, by its title.
    const MEETING_TITLE = new RegExp(`\\b(?:${W.meetings}|forums?|${W.boards})\\b`, "i");
    // Another event called a meeting: a look-alike ("Garden Club Meeting").
    // ("Hearing" alone is not: a hearing aid clinic.)
    const MEETING_WORD = /\b(?:meetings?|mtgs?)\b/i;
    const HEARING = /\bhearings?\b/i, PUBLIC_HEARING = /\bpublic hearings?\b/i;
    // Words of a question that only say when ("planning board tonight").
    const TIME_WORD = new RegExp(`^(?:\\d.*|today|tonight|tomorrow|yesterday|now|soon|next|this|last|week|weeks|weekend|weekends|month|months|year|morning|afternoon|evening|night|am|pm|noon|upcoming|coming|${[...EN.weekdays, ...EN.months].join("|")}|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)s?$`);
    const SMALL = new Set(["of", "the", "and", "&", "for", "on", "a", "an"]);

    // (Many meetings share a board's name: each name is read once.)
    const keys = new Map();
    const keyOf = (name) => {
      const s = str(name);
      let k = keys.get(s);
      if (k === undefined) {
        if (keys.size >= 5000) keys.clear();
        keys.set(s, (k = tokenize(s).map((t) => t.t).join(" ")));
      }
      return k;
    };
    const display = (key) => key.split(" ").map((w, i) => (i && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(" ");
    // The boards a title names: "Riverton Village Board Regular Meeting",
    // "Special Meeting of the Conservation Council", "Zoning Board of
    // Appeals - CANCELED". One board word alone ("Board Meeting",
    // "Trustees") names none.
    function bodiesIn(title) {
      const t = tokenize(str(title)).map((x) => x.t), out = [];
      for (let i = 0; i < t.length; i++) {
        if (!BODY_T.test(t[i])) continue;
        let a = i, b = i + 1;
        // "of" and the words after it: "Board of Appeals", "Board of Trustees".
        if (t[b] === "of") {
          let j = b + 1;
          if (t[j] === "the" && t[j + 1] && NAME_WORD(t[j + 1])) j++;
          const from = j;
          while (j < t.length && j - from < 3 && (NAME_WORD(t[j]) || BODY_T.test(t[j]))) j++;
          if (j > from) b = j;
        }
        while (a > 0 && i - a < 5 && (NAME_WORD(t[a - 1]) || (t[a - 1] === "&" && a > 1 && NAME_WORD(t[a - 2])))) a--;
        const words = t.slice(a, b);
        if (words.length > 1) out.push(words.join(" "));
        i = b - 1;
      }
      return out;
    }
    // The ways a board is asked, each with how surely it names the board:
    //   "full"   its name, or its name without "of ..." ("zoning board"),
    //            or turned around ("assessment review board");
    //   "tail"   its name without the first words ("village board" for
    //            "Riverton Village Board"): the board, when it is the
    //            town's own (not a nearby town's);
    //   "shares" from a board word on ("board of trustees" for "Library
    //            Board of Trustees"): another board may be the one asked.
    // Two words or more besides "of" and "the" (never "trustees" alone),
    // never a school board.
    function formsOf(key) {
      const w = key.split(" "), out = new Map([[key, "full"]]);
      const of = w.indexOf("of"), head = of > 0 ? w.slice(0, of) : w, tail = of > 0 ? w.slice(of + 1) : [];
      const after = tail.length ? " of " + tail.join(" ") : "";
      const put = (f, how) => {
        if (!out.has(f)) out.set(f, how);
      };
      if (tail.length) {
        if (head.length > 1) put(head.join(" "), "full");
        if (head.length === 1) put(tail.join(" ") + " " + head[0], "full");
      }
      for (let k = 1; k < head.length; k++) {
        const rest = head.slice(k), how = BODY_T.test(rest[0]) ? "shares" : "tail";
        if (after) put(rest.join(" ") + after, how);
        if (rest.length > 1) put(rest.join(" "), how);
      }
      for (const f of [...out.keys()]) {
        const fw = f.split(" ");
        if (fw.filter((x) => !SMALL.has(x)).length < 2 || SMALL.has(fw[0]) || SCHOOL.test(" " + f + " ")) out.delete(f);
      }
      return out;
    }
    // Two names of one board: the same words, or one the end of the other
    // ("Village Board", "Riverton Village Board").
    const same = (a, b) => a === b || (b.includes(" ") && a.endsWith(" " + b)) || (a.includes(" ") && b.endsWith(" " + a));

    // What an event is as a civic meeting: { keys, names, hearing } or null.
    // A meeting is an event in category government whose title says it is
    // one or names its board, or whose meetings source names its board
    // (meeting_body: only that source sets it; a field alone never makes an
    // event a meeting). Worked out once per event (kept beside the event,
    // not on the core's working copy: that one is made again for every set
    // of settings), and again when its title, board or category changes.
    const seen = new WeakMap();
    function civicOf(p) {
      const e = p.ev;
      if (!isObj(e)) return null;
      const had = seen.get(e);
      if (had && had.title === e.title && had.body === e.meeting_body && had.category === e.category) return had.m;
      let m = null;
      if (e.category === "government") {
        const title = str(e.title), given = str(e.meeting_body).trim();
        const names = given ? given.split(";").map((s) => s.trim()).filter(Boolean) : bodiesIn(title).map(display);
        if (names.length || MEETING_TITLE.test(title)) {
          const own = names.map((n) => [keyOf(n), n]).filter(([k]) => k && !SCHOOL.test(" " + k + " "));
          m = {
            keys: own.map(([k]) => k),
            names: own.map(([, n]) => n),
            hearing: HEARING.test(title) || PUBLIC_HEARING.test(str(e.description) + " " + str(e.agenda)),
          };
        }
      }
      seen.set(e, { title: e.title, body: e.meeting_body, category: e.category, m });
      return m;
    }
    // The ways to ask for a set of boards: form -> [{ key, how }], and, by
    // a form's first word, the forms (as words) that start with it.
    function indexOf(forms) {
      const byFirst = new Map(), words = new Set();
      for (const f of forms.keys()) {
        const fw = f.split(" ");
        (byFirst.get(fw[0]) || byFirst.set(fw[0], []).get(fw[0])).push(fw);
        for (const x of fw) if (!STOP.has(x)) words.add(x);
      }
      for (const list of byFirst.values()) list.sort((a, b) => b.length - a.length);
      // (Words a typed word may be a slip of: four letters or more.)
      const slips = [...words].filter((x) => x.length >= 4 && /^\p{L}+$/u.test(x));
      return { forms, byFirst, words, slips };
    }
    const putForm = (forms, f, key, how) => (forms.get(f) || forms.set(f, []).get(f)).push({ key, how });
    // A board's name in the question ("planing board": a slip of
    // "planning board" counts, beside a word of the name as written).
    // Small slips only: one letter (two in a long word), two swapped.
    function within(a, b) {
      const n = a.length, m = b.length, k = n >= 7 && m >= 7 ? 2 : 1;
      if (Math.abs(n - m) > k || a[0] !== b[0]) return false;
      let prev2 = null, prev = Array.from({ length: m + 1 }, (_, j) => j);
      for (let i = 1; i <= n; i++) {
        const cur = [i];
        let low = i;
        for (let j = 1; j <= m; j++) {
          let d = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
          if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, prev2[j - 2] + 1);
          cur.push(d);
          low = Math.min(low, d);
        }
        if (low > k) return false;
        [prev2, prev] = [prev, cur];
      }
      return prev[m] <= k;
    }
    // The boards named in the question: [{ i, j, form, fixes }], the
    // longest form first at each word. Nothing to do when no word of the
    // question is a word of a board's name.
    function findBoards(c, idx) {
      const T = c.T, has = (w) => idx.some((x) => x.words.has(w));
      const live = T.map((t) => !t.used);
      if (!T.some((t, i) => live[i] && !STOP.has(t.t) && has(t.t))) return [];
      // A typed word that is no event's word, close to one board word only.
      const known = c.vocab && c.vocab.count;
      const canon = T.map((t, i) => {
        if (!live[i] || has(t.t) || STOP.has(t.t) || t.t.length < 4 || !/^\p{L}+$/u.test(t.t) || (known && known.has(t.t))) return { w: t.t };
        const near = new Set();
        for (const x of idx) for (const s of x.slips) if (within(t.t, s)) near.add(s);
        return near.size === 1 ? { w: [...near][0], fix: true } : { w: t.t };
      });
      const word = (k, w, last) => {
        const t = canon[k];
        if (!t || !live[k]) return false;
        return t.w === w || (last && !t.fix && (t.w === w + "s" || t.w === w + "'s" || t.w === w + "’s"));
      };
      const out = [];
      for (let i = 0; i < T.length; i++) {
        if (!live[i]) continue;
        let best = null;
        for (const x of idx)
          for (const fw of x.byFirst.get(canon[i].w) || []) {
            if (best && fw.length <= best.length) break;
            if (fw.every((w, k) => word(i + k, w, k === fw.length - 1))) best = fw;
          }
        if (!best) continue;
        const span = canon.slice(i, i + best.length), fixes = span.filter((t) => t.fix).length;
        const plain = best.filter((w) => !STOP.has(w)).length;
        // (A slip only beside a word of the name as written.)
        if (fixes && fixes >= plain) continue;
        out.push({ i, j: i + best.length, form: best.join(" "), fixes: span.map((t, k) => (t.fix ? i + k : -1)).filter((k) => k >= 0) });
        i += best.length - 1;
      }
      return out;
    }
    // A board's name inside a longer name an event has ("the board game
    // night": "Board Game Night"; "recreation commission ski trip"): the
    // question is that event's, not the board's. The other words of the
    // question that say what, not when; one of them in the title of an
    // event that is no meeting and has the board's words.
    function elsewhere(c, vb, hit, all) {
      if (!vb || !vb.titles.length) return false;
      const fw = hit.form.split(" ").filter((w) => !STOP.has(w));
      if (!fw.length) return false;
      const taken = new Set(all.flatMap((h) => Array.from({ length: h.j - h.i }, (_, k) => h.i + k)));
      const extra = c.T.filter((t, k) => !t.used && !taken.has(k) && !STOP.has(t.t) && /^\p{L}/u.test(t.t) && !TIME_WORD.test(t.t) && !LOOSE_WORD.test(t.t) && !KIND_OF.test(t.t) && !BODY_T.test(t.t)).map((t) => t.t);
      if (!extra.length) return false;
      const fs = fw.map(stem), xs = extra.map(stem);
      const lists = fs.map((w) => vb.titleIndex.get(w) || []);
      const shortest = lists.reduce((a, b) => (b.length < a.length ? b : a));
      return shortest.some((n) => fs.every((w) => vb.titles[n].has(w)) && xs.some((w) => vb.titles[n].has(w)));
    }
    // A civic phrase that is part of another event's name ("public meeting
    // room yoga": Yoga in the Public Meeting Room; "public hearing aid
    // clinic", "village meeting house tour"): the word right after it is in
    // the title of an event that is no meeting, with the phrase's last word.
    function inName(c, vb, toks) {
      if (!vb || !vb.titles.length || !toks.length) return false;
      const next = c.T[c.T.indexOf(toks[toks.length - 1]) + 1];
      if (!next || next.used || STOP.has(next.t) || !/^\p{L}/u.test(next.t) || TIME_WORD.test(next.t) || LOOSE_WORD.test(next.t) || KIND_OF.test(next.t)) return false;
      const a = stem(toks[toks.length - 1].t);
      return (vb.titleIndex.get(stem(next.t)) || []).some((n) => vb.titles[n].has(a));
    }
    // A nickname the spelling corrections changed ("bot" read as "boat"):
    // read as typed.
    function asTyped(c, my) {
      if (!my.nickWords.size || !c.corrections.length) return;
      let changed = false;
      for (const t of c.T) {
        const typed = tokenize(c.text.slice(t.s, t.e))[0];
        if (typed && typed.t !== t.t && my.nickWords.has(typed.t)) [t.t, changed] = [typed.t, true];
      }
      if (!changed) return;
      c.corrections = c.corrections.filter((x) => !my.nickWords.has(x.from));
      place(c);
    }
    // Where each word starts in the text the readers match (R).
    function place(c) {
      let w = 1;
      for (const t of c.T) {
        t.w = w;
        w += t.t.length + 1;
      }
    }
    // The links asked for ("agenda", "watch"), read beside a meeting.
    function docs(c) {
      R(c, `(?:the )?(?:${DOC_SRC})`, (m) => {
        const w = m[0].trim().replace(/^the /, "");
        const k = (DOC_OF.find(([, re]) => re.test(w)) || ["watch"])[0];
        c.civicMeetingDocs = [...new Set([...(c.civicMeetingDocs || []), k])];
        return null;
      });
      R(c, `(?:(?:get|got|been|be|was|is|it) )?(?:${STATUS_SRC})`, () => {
        c.civicMeetingStatus = true;
        return null;
      });
    }
    // The site's boards beside the events' (a site's "Village Board" and
    // the events' "Riverton Village Board" are one): kept with the events'
    // vocabulary, for the site's settings it was made for.
    function siteKeys(vb, my, key) {
      if (!vb) return [key];
      if (!vb.site || vb.site.my !== my) vb.site = { my, keys: new Map() };
      let keys = vb.site.keys.get(key);
      if (!keys) vb.site.keys.set(key, (keys = [key, ...[...vb.bodies.keys()].filter((k) => k !== key && same(k, key))]));
      return keys;
    }
    // A board or a civic meeting named in the question, before anything
    // else reads its words.
    function first(c, my) {
      const vb = c.vocab && c.vocab.civicMeetings;
      asTyped(c, my);
      const text = " " + c.T.map((t) => (t.used ? "_" : t.t)).join(" ") + " ";
      // The school board is the school calendar's question.
      if (SCHOOL.test(text)) return;
      const idx = [vb && vb.index, my.index].filter(Boolean);
      const hits = idx.length ? findBoards(c, idx).filter((h, _, all) => !elsewhere(c, vb, h, all)) : [];
      if (!hits.length && !CIVIC.test(text)) return;
      // Slips of a board's name: read as the name, and said.
      if (hits.some((h) => h.fixes.length)) {
        for (const h of hits)
          for (const k of h.fixes) {
            const t = c.T[k], to = h.form.split(" ")[k - h.i];
            c.corrections.push({ from: t.t, to, instead: c.text.slice(0, t.s) + "“" + c.text.slice(t.s, t.e) + "”" + c.text.slice(t.e) });
            t.t = to;
          }
        place(c);
      }
      for (const h of hits) {
        // Each board the form names, with how surely: the town's own named
        // in full or by the end of its name first; a nearby town's by the
        // end of its name, or another board that shares the words, only
        // when no board is named so (a lower answer).
        const named = new Set(), lower = new Set();
        for (const x of idx)
          for (const { key, how } of x.forms.get(h.form) || []) {
            const local = x === my.index || !(vb && vb.bodies.has(key) && vb.bodies.get(key).nearby);
            const keys = x === my.index ? siteKeys(vb, my, key) : [key];
            for (const k of keys) (how === "full" || (how === "tail" && local) ? named : lower).add(k);
          }
        for (const k of named) lower.delete(k);
        const sure = named.size > 0, keys = sure ? [...named] : [...lower];
        // The words of the form as written in the question, with "the"
        // before and a kind of meeting after ("work session"), or "meeting
        // of the" before.
        let a = h.i, b = h.j;
        const word = (k) => (c.T[k] && !c.T[k].used ? c.T[k].t : "");
        if (word(a - 1) === "the") a--;
        if (word(a - 1) === "of" && KIND_OF.test(word(a - 2))) a -= 2;
        else if (word(a - 2) === "of" && word(a - 1) === "the" && KIND_OF.test(word(a - 3))) a -= 3;
        let kind = "";
        for (const seq of KIND_SEQ)
          if (seq.every((re, k) => re.test(word(b + k)))) {
            kind = c.T.slice(b, b + seq.length).map((t) => t.t).join(" ");
            b += seq.length;
            break;
          }
        const before = c.T.slice(a, h.i).map((t) => t.t).find((w) => KIND_OF.test(w)) || "";
        kind = (kind || before).replace(/s$/, "").replace(/^(?:meeting|mtg)$/, "");
        const toks = c.T.slice(a, b);
        if (toks.some((t) => t.used)) continue;
        const names = keys.map((k) => (sure ? nameOf(vb, my, k) : display(h.form)));
        for (const t of toks) t.used = true;
        c.parts.push({ kind: "subject", value: "civic-meeting", label: [...new Set(names)].join(" or ") + (kind ? " " + kind + "s" : ""), bodies: keys, lower: !sure, names: [...new Set(names)], hearing: HEARING.test(kind), meeting_kind: kind, toks });
      }
      R(c, CIVIC_SRC, (m, toks) => (inName(c, vb, toks) ? false : { kind: "subject", value: "civic-meeting", label: m[0].trim(), hearing: HEARING.test(m[2]) }));
      const mine = c.parts.filter((p) => p.value === "civic-meeting");
      if (!mine.length) return;
      docs(c);
      c.civicMeetingRead = true;
      // The board's name is no event's name here ("village board": not
      // every title with those words); the topic answers it.
      const taken = new Set(mine.flatMap((p) => p.toks || []));
      if (c.name && c.T.slice(c.name.a, c.name.b).every((t) => taken.has(t) || STOP.has(t.t))) c.name = null;
    }
    const nameOf = (vb, my, key) => (vb && vb.bodies.has(key) ? vb.bodies.get(key).name : my.display.get(key) || display(key));
    // After the rest is read: only meeting words left ("what meetings are
    // this week", "next meeting", "meeting agenda").
    function late(c) {
      if (c.civicMeetingRead) return;
      const text = " " + c.T.map((t) => (t.used ? "_" : t.t)).join(" ") + " ";
      if (!LOOSE_TEST.test(text) || SCHOOL.test(text)) return;
      if (c.parts.some((p) => p.kind && /^(?:tag|audience|price|registration|setting|subject|sport|exclude|status)$/.test(p.kind))) return;
      const left = c.T.filter((t) => !t.used && !STOP.has(t.t) && /^\p{L}/u.test(t.t));
      if (!left.length || !left.every((t) => LOOSE_WORD.test(t.t))) return;
      docs(c);
      const asked = !!(c.civicMeetingDocs && c.civicMeetingDocs.length);
      R(c, `(?:(?:${W.civic}) )*(?:meetings?|mtgs?)`, (m) => ({ kind: "subject", value: "civic-meeting", label: m[0].trim(), loose: !asked && !/ /.test(m[0].trim()) }));
      // "agendas" alone: the meetings' agendas.
      if (asked && !c.parts.some((p) => p.value === "civic-meeting")) {
        const t = c.T.find((x) => x.used && x.t.startsWith("agenda"));
        if (t) c.parts.push({ kind: "subject", value: "civic-meeting", label: "meeting agendas", toks: [t] });
      }
      if (c.parts.some((p) => p.value === "civic-meeting")) c.civicMeetingRead = true;
    }

    // The moment it is now, on the site's clock.
    function nowOf(q, base) {
      try {
        const lw = wall(new Date(q.now), str(q.timezone) || "UTC");
        return lw.day * DAY + lw.min;
      } catch {
        return Math.min(...base.when.map((w) => w.s));
      }
    }
    // Where the window is, in words, for a note ("tonight, Tue Dec 1", "in
    // the morning on Wed Dec 2").
    function where(q, base) {
      const w = base.when;
      if (!w.length) return "";
      const label = str((q.when[0] || {}).label);
      if (/^meetings listed\b/.test(label)) return "";
      if (q.default_window) return "in the " + label;
      const f = Math.min(...w.map((x) => x.f)), t = Math.max(...w.map((x) => x.t));
      const time = Array.isArray(q.times) && q.times.length ? str(q.times[0].label) : "";
      if (f === t) {
        if (time === "tonight") return "tonight, " + fmt(f);
        const at = /^(?:morning|afternoon|evening)$/.test(time) ? "in the " + time + " " : time === "night" ? "at night " : time ? time + " " : "";
        return at + "on " + fmt(f);
      }
      return `between ${fmt(Math.floor(Math.max(w[0].s, f * DAY) / DAY))} and ${fmt(t)}`;
    }
    // What the question asks for, in a note: "Planning Board meeting",
    // "village meeting", "public hearing", "Riverton Village Board work
    // session".
    function what(q, x) {
      const m = q.meetings;
      if (m.names.length) return m.names.join(" or ") + " " + (m.kind || "meeting");
      if (m.hearing) return "public hearing";
      const p = (x.q.chips || []).find((ch) => ch.kind === "subject" && /(?:meeting|session)s?$/.test(str(ch.label)));
      const said = p ? str(p.label).replace(/s$/, "") : "";
      return / /.test(said) ? said : "public meeting";
    }
    // Whether an event answers the boards asked.
    const ofAsked = (m, p) => {
      const cv = civicOf(p);
      return !!cv && (!m.bodies.length ? !m.hearing || cv.hearing : cv.keys.some((k) => m.bodies.includes(k)));
    };
    const clock = (p) => {
      const n = (((p.s % DAY) + DAY) % DAY), h = Math.floor(n / 60), mm = n % 60;
      return `${h % 12 || 12}:${String(mm).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
    };
    // The meetings that answer from the first day asked (or today) through
    // the next year, at any time of day, soonest first: one look for the
    // note (the next one, one that began tonight, one at another time).
    function ahead(x, nowAbs) {
      const { q, base, go } = x, m = q.meetings, today = Math.floor(nowAbs / DAY);
      const from = Math.min(today, ...base.when.map((w) => w.f));
      const all = go({ ...base, times: null, days: null, notTimes: null, notDays: null, when: [{ f: from, t: today + 366, s: from * DAY, e: (today + 367) * DAY, label: "" }] });
      return all.groups.flatMap((g) => g.items).filter((it) => ofAsked(m, it.p) && !it.alike).sort((a, b) => a.at - b.at);
    }
    // The agenda rule ("Meetings are listed once their agenda is posted"):
    // said only for boards whose meetings come from a meetings source that
    // lists a meeting once its agenda is posted.
    function ruleFor(x) {
      const m = x.q.meetings, list = (Array.isArray(x.list) ? x.list : []).filter(isObj);
      const fed = list.filter((e) => typeof e.listed_with_agenda === "boolean" && civicOf({ ev: e }));
      if (m.bodies.length) {
        const mine = list.filter((e) => { const cv = civicOf({ ev: e }); return cv && cv.keys.some((k) => m.bodies.includes(k)); });
        if (mine.length) return mine.some((e) => e.listed_with_agenda === true);
        // (A board with nothing listed: when every meetings source has the rule.)
        return fed.length > 0 && fed.every((e) => e.listed_with_agenda === true);
      }
      return fed.some((e) => e.listed_with_agenda === true);
    }
    // Nothing listed for the question: said plainly and truly. A meeting of
    // the boards asked that day at another time, or one that already began
    // tonight, is said; with words beside the board, that none has them.
    function noneNote(x) {
      const { q, base } = x;
      const nowAbs = nowOf(q, base), today = Math.floor(nowAbs / DAY), at = where(q, base), it = what(q, x);
      const items = ahead(x, nowAbs);
      // (When a meeting starts: not the start of the day it is shown on.)
      const start = (y) => (y.p.untimed ? y.at : y.p.s);
      const inWindow = (y) => base.when.some((w) => y.at >= w.s && y.at < w.e);
      const next = items.find((y) => statusOf(y.e) === "scheduled" && start(y) >= nowAbs && !inWindow(y));
      const then = next ? ` The next is ${fmt(next.day)}.` : "";
      const words = Array.isArray(q.words) ? q.words.map(str).filter(Boolean) : [];
      if (words.length) return `No ${it} ${at ? at + (at.includes(",") ? ", " : " ") : ""}mentions “${words.join(" ")}”.` + then;
      // On the days asked, at any time of day: one that began earlier today
      // (and is over), or one at another time than the one asked.
      const days = (y) => base.when.some((w) => y.day >= w.f && y.day <= w.t) && (!base.days || base.days.has(wday(y.day)));
      // A canceled or postponed one those days: said so (it never began).
      const off = items.find((y) => days(y) && statusOf(y.e) !== "scheduled");
      if (off) return `${offName(q, x, off)} on ${fmt(off.day)} is ${statusOf(off.e)}.` + then;
      const timed = items.filter((y) => days(y) && !y.p.untimed && statusOf(y.e) === "scheduled");
      const began = timed.filter((y) => start(y) < nowAbs && Math.floor(start(y) / DAY) === today).pop();
      if (began) return `The ${it} ${Array.isArray(q.times) && q.times.some((t) => t.label === "tonight") ? "tonight" : "today"}, ${fmt(began.day)}, began at ${clock(began.p)}.` + then;
      const other = timed.find((y) => start(y) >= nowAbs);
      if (other && Array.isArray(q.times) && q.times.length) return `No ${it} is listed ${at}; the one on ${fmt(other.day)} is at ${clock(other.p)}.`;
      return `No ${it} is listed${at ? " " + at : ""}.` + then + (ruleFor(x) ? " Meetings are listed once their agenda is posted." : "");
    }
    // A meeting in a note: the board asked ("The Planning Board meeting"),
    // else the meeting's own title without the word that says it is off.
    const offName = (q, x, it) => (q.meetings.names.length ? "The " + what(q, x) : str(it.e.title).replace(/\s*[-–—:(]*\s*\b(?:cancell?ed|postponed)\b\s*\)?\s*:?\s*/gi, " ").trim());
    const LINK = { agenda: ["agenda_url", "No agenda is linked"], packet: ["packet_url", "No packet is linked"], minutes: ["minutes_url", "No minutes are linked"], watch: ["watch_url", "No video link is listed"], coverage: ["reporting_url", "No coverage is linked"] };
    const kindIn = (p, kind) => kind.split(" ").every((w) => new RegExp(`\\b${esc(w)}s?\\b`, "i").test(str(p.ev.title)));

    return {
      name: "civic-meetings",
      // After the school topics: the school board is theirs.
      order: 30,
      words: W,
      settings: {
        // Each board's name as the events give it, with its short names:
        // {"Zoning Board of Appeals": ["ZBA"], "Historic Review
        // Commission": ["HRC"]}. A board named here is known before any of
        // its meetings is listed. Local names belong in the site's
        // settings, never in this file.
        meeting_bodies: {},
      },
      subjects: {
        "civic-meeting": {
          label: "public meeting",
          match(p) {
            const m = civicOf(p);
            return m ? { w: 1, where: "title", via: m.names[0] || "meeting" } : null;
          },
        },
        "meeting-title": {
          label: "meeting",
          match(p) {
            return MEETING_WORD.test(str(p.ev.title)) ? { w: 1, where: "title", via: "meeting" } : null;
          },
        },
      },
      clean(name, value) {
        if (name !== "meeting_bodies") return undefined;
        const out = {};
        if (!isObj(value)) return out;
        for (const [k, list] of Object.entries(value).slice(0, 50))
          if (k.trim() && k.length <= 80) out[k.trim()] = (Array.isArray(list) ? list : []).filter((s) => typeof s === "string" && s.trim() && s.length <= 40).slice(0, 10).map((s) => s.trim());
        return out;
      },
      // The site's boards and short names, read once per set of settings.
      // A short name may be one word ("ZBA"); one that starts with "the"
      // is asked with it.
      compile(v) {
        const forms = new Map(), names = new Map(), nickWords = new Set();
        for (const [name, list] of Object.entries(isObj(v.meeting_bodies) ? v.meeting_bodies : {})) {
          const key = keyOf(name);
          if (!key || SCHOOL.test(" " + key + " ")) continue;
          names.set(key, name.trim());
          for (const f of formsOf(key).keys()) putForm(forms, f, key, "full");
          for (const short of Array.isArray(list) ? list : []) {
            const f = keyOf(short);
            if (!f || SCHOOL.test(" " + f + " ")) continue;
            putForm(forms, f, key, "full");
            for (const w of f.split(" ")) if (!STOP.has(w)) nickWords.add(w);
          }
        }
        return { index: forms.size ? indexOf(forms) : null, display: names, nickWords };
      },
      // A meeting with no end time runs three hours, until midnight at the
      // latest: one under way is tonight's meeting, never tomorrow's. Not
      // one that is canceled or postponed: it is never under way.
      prep(p) {
        if (p.s !== undefined && p.d1 === p.d0 && !(mins(p.ev.end_time) > p.s - p.d0 * DAY) && civicOf(p) && statusOf(p.ev) === "scheduled") p.e = Math.max(p.e, Math.min(p.s + ASSUMED, (p.d0 + 1) * DAY));
      },
      // The boards the events name (the MAX_BOARDS with the most meetings),
      // the ways each is asked, the last listed meeting (all and per
      // board), and the titles of the events that are no meeting (see
      // elsewhere).
      scan(v, list) {
        const bodies = new Map(), titles = [], titleIndex = new Map();
        let last = -Infinity, rule = 0, noRule = 0;
        for (const p of list) {
          const m = civicOf(p);
          if (!m) {
            // (The title's words as the core keeps them: stems.)
            if (!(p.tt instanceof Set)) continue;
            const n = titles.push(p.tt) - 1;
            for (const w of p.tt) (titleIndex.get(w) || titleIndex.set(w, []).get(w)).push(n);
            continue;
          }
          last = Math.max(last, p.d1);
          if (p.ev.listed_with_agenda === true) rule++;
          else if (p.ev.listed_with_agenda === false) noRule++;
          m.keys.forEach((k, i) => {
            const b = bodies.get(k) || { name: m.names[i], last: -Infinity, ps: [], nearby: true };
            b.last = Math.max(b.last, p.d1);
            b.ps.push(p);
            if (p.ev.locality !== "nearby") b.nearby = false;
            bodies.set(k, b);
          });
        }
        let known = [...bodies.keys()];
        if (known.length > MAX_BOARDS) {
          report("civic-meetings", `The events name ${known.length} boards; the ${MAX_BOARDS} with the most meetings are found by name (docs/meetings.md).`);
          known = known.sort((a, b) => bodies.get(b).ps.length - bodies.get(a).ps.length || (a < b ? -1 : 1)).slice(0, MAX_BOARDS);
        }
        const forms = new Map();
        for (const k of known) {
          for (const [f, how] of formsOf(k)) putForm(forms, f, k, how);
          // A trailing parenthetical short name ("Advisory Board on the Visual
          // Environment (VEB)"): index both the short name and the stripped name.
          const bname = bodies.get(k).name;
          const abbr = bname.match(/\(([A-Z][A-Z0-9&/-]{1,7})\)\s*$/);
          if (abbr) {
            const short = keyOf(abbr[1]);
            if (short && !SCHOOL.test(" " + short + " ")) putForm(forms, short, k, "full");
            const stripped = keyOf(bname.slice(0, abbr.index));
            if (stripped && stripped !== k) for (const [f, how] of formsOf(stripped)) putForm(forms, f, k, how);
          }
        }
        v.civicMeetings = { bodies, last, rule, noRule, titles, titleIndex, index: forms.size ? indexOf(forms) : null };
      },
      first,
      late,
      // A meeting question: the boards asked (none: any civic meeting), a
      // hearing or a kind of meeting, the links asked for; "meetings" alone
      // also takes other events called meetings, after the civic ones
      // (look-alikes).
      about(q, x) {
        const parts = x.parts.filter((p) => p.kind === "subject" && p.value === "civic-meeting");
        if (!parts.length) return false;
        const documents = Array.isArray(x.c.civicMeetingDocs) ? x.c.civicMeetingDocs.slice() : [];
        const sure = parts.filter((p) => p.bodies && !p.lower), any = sure.length ? sure : parts.filter((p) => p.bodies);
        const kinds = [...new Set(parts.map((p) => str(p.meeting_kind)).filter(Boolean))];
        q.meetings = {
          bodies: [...new Set(any.flatMap((p) => p.bodies))],
          lower: !sure.length && any.length > 0,
          names: [...new Set(any.flatMap((p) => p.names || []))],
          hearing: parts.some((p) => p.hearing),
          kind: kinds.length === 1 ? kinds[0] : "",
          documents,
          status: !!x.c.civicMeetingStatus,
          unmatched: [],
          loose: parts.every((p) => p.loose) && !documents.length,
        };
        if (q.meetings.loose) {
          q.subjects.push("meeting-title");
          q.any = true;
        }
        return true;
      },
      // Meetings read soonest first; with no date asked, through every
      // listed meeting of the boards asked. Words beside a board that none
      // of its meetings has ("planning board solar farm") are no reason to
      // answer nothing: its meetings are the answer, said so.
      settle(q, x) {
        const m = q.meetings;
        if (!isObj(m)) return;
        q.next = true;
        const vb = x.c.vocab && x.c.vocab.civicMeetings;
        if (!vb) return;
        let end = m.bodies.length ? -Infinity : vb.last;
        for (const k of m.bodies) if (vb.bodies.has(k)) end = Math.max(end, vb.bodies.get(k).last);
        if (end > -Infinity) x.listed = { end, name: "meetings listed" };
        if (!m.bodies.length) return;
        // A kind asked ("work session"): first, when the board has one.
        if (m.kind) m.kind_listed = m.bodies.some((k) => vb.bodies.has(k) && vb.bodies.get(k).ps.some((p) => (m.hearing ? civicOf(p).hearing : kindIn(p, m.kind))));
        // (The words left are still to become q.words. When one is in none
        // of the board's meetings from today on, they are all taken here,
        // and said in the note: "12 mill street" is one thing asked.)
        const ps = m.bodies.flatMap((k) => (vb.bodies.has(k) ? vb.bodies.get(k).ps : [])).filter((p) => p.d1 >= x.c.today);
        const has = (w) => {
          const st = stem(w);
          return ps.some((p) => p.tt.has(st) || p.tg.has(st) || p.to.has(st) || p.tl.has(st) || p.desc.includes(w) || str(p.ev.agenda).toLowerCase().includes(w));
        };
        const left = x.c.T.filter((t) => !t.used && !t.quoted && !STOP.has(t.t) && /^[\p{L}\p{N}]/u.test(t.t));
        if (left.every((t) => has(t.t))) return;
        for (const t of left) t.used = true;
        m.unmatched = left.map((t) => t.t);
      },
      // The boards asked (the lower ones after), a hearing; a look-alike
      // for "meetings" alone. A kind of meeting asked ("work session"):
      // those first, the board's other meetings after.
      fit(p, q) {
        const m = q.meetings;
        if (!isObj(m)) return undefined;
        const cv = civicOf(p);
        if (m.bodies.length) {
          if (!cv || !cv.keys.some((k) => m.bodies.includes(k))) return false;
          const lower = m.lower || m.unmatched.length > 0 || (!!m.kind_listed && !(m.hearing ? cv.hearing : kindIn(p, m.kind)));
          return lower ? { lower: true, alike: false } : { alike: false };
        }
        if (m.hearing) return cv && cv.hearing ? { alike: false } : false;
        if (!cv) return m.loose ? { alike: true } : false;
        return { alike: false };
      },
      // Notes on the first meeting listed: canceled, no time yet, no link
      // asked for, the words no meeting of the board has. "Meetings" with
      // only other events called meetings: said so, and those follow.
      answer(x) {
        const { q } = x, m = q.meetings;
        if (!isObj(m)) return;
        const r = x.r, civic = r.groups.filter((g) => civicOf(g.lead.p) && !g.lead.alike);
        if (!civic.length) {
          if (!r.groups.length) return;
          x.note = noneNote(x);
          const groups = r.groups.map((g) => {
            const lead = { ...g.lead, cls: Math.max(1, g.lead.cls) };
            return { ...g, lead, items: [lead, ...g.items.slice(1)] };
          });
          x.r = { ...r, groups };
          return;
        }
        // The first meeting listed, canceled or postponed: said so, with the
        // next one held. (A board asked: its name; else the meeting's own
        // title, without the word that says it is off.)
        const notes = [], items = civic.flatMap((g) => g.items).filter((it) => civicOf(it.p) && !it.alike).sort((a, b) => a.at - b.at);
        const off = items.length && statusOf(items[0].e) !== "scheduled" ? items[0] : null;
        const lead = items.find((it) => statusOf(it.e) === "scheduled") || civic[0].lead;
        const named = (it) => offName(q, x, it);
        if (m.unmatched.length) notes.push(`No ${what(q, x)} mentions “${m.unmatched.join(" ")}”; ${m.names.length === 1 ? "its" : "their"} meetings are listed.`);
        // (A board's hearing with none listed: its meetings, where its
        // hearings are held.)
        if (m.kind && !m.hearing && !items.some((it) => kindIn(it.p, m.kind)) && !m.unmatched.length) notes.push(`No ${what(q, x)} is listed${where(q, x.base) ? " " + where(q, x.base) : ""}; these are its other meetings.`);
        // (The next the same day: its time, never "the next is" that day.)
        if (off) notes.push(`${named(off)} on ${fmt(off.day)} is ${statusOf(off.e)}.` + (lead === off || statusOf(lead.e) !== "scheduled" ? "" : lead.day !== off.day ? ` The next is ${fmt(lead.day)}.` : lead.p.untimed ? "" : ` The next that day is at ${clock(lead.p)}.`));
        // Asked whether it is off, and the first one is not: said so.
        else if (m.status && statusOf(lead.e) === "scheduled") {
          const offLater = items.find((it) => statusOf(it.e) !== "scheduled");
          notes.push(`${named(lead)} on ${fmt(lead.day)} is not canceled.` + (offLater ? ` The one on ${fmt(offLater.day)} is ${statusOf(offLater.e)}.` : ""));
        }
        const which = !q.dated && statusOf(lead.e) === "scheduled" ? `the next ${what(q, x)} (${fmt(lead.day)})` : `the ${what(q, x)} on ${fmt(lead.day)}`;
        if (lead.p.untimed && !lead.e.all_day) notes.push(`${which.charAt(0).toUpperCase() + which.slice(1)} is listed without a time.`);
        for (const d of m.documents) if (LINK[d] && !str(lead.e[LINK[d][0]])) notes.push(`${LINK[d][1]} for ${which}.`);
        if (notes.length) x.note = notes.join(" ");
      },
      // Nothing listed: said plainly, with the next one, or why none is.
      empty(x) {
        if (!isObj(x.q.meetings)) return undefined;
        return noneNote(x);
      },
    };
  }
  if (typeof module === "object" && module && module.exports && typeof require === "function") module.exports = define;
  else if (root.CalendarSearch) root.CalendarSearch.topic(define);
  // (Loaded before search.js: search.js adds it when it loads, and says so.)
  else (root.CalendarSearchTopics = root.CalendarSearchTopics || []).push(define);
})(typeof globalThis === "object" ? globalThis : this);
