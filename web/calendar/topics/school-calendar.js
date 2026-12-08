"use strict";
// Search topic: the school calendar. A district's closings, breaks, half
// days, exams and board meetings: "is there school tomorrow", "when is winter
// break", "days off", "when does school start again after Christmas", and the
// district's own words (setting search.school_terms) and breaks (setting
// search.breaks). Closings are read only from entries in category "schools".
// The topic interface is described at the top of the topics section of
// search.js and in docs/search-topics.md. In Node, search.js loads this file
// itself; the page loads it as a plain script after search.js.
(function (root) {
  function define(core) {
    const { EN, STOP, DAY, MON_SHORT, WD, MON_RE, str, isObj, cap, esc, phrase, tokenize, dayNum, dateOf, ymd, wday, fmt, span, stamp, holidayRule, monOf, R, win, when, prep } = core;
    // Words that make a question one about the school calendar, as used
    // across US districts. A state's or district's own words (an exam's
    // name, a local program) come from the setting search.school_terms.
    // (The words that make "music school" another kind of school, and the
    // school synonyms such as "BOE" and "PTO", are general language: they
    // are in the core, EN.otherSchools and EN.same.)
    const W = {
      schoolTerms: "half days?|early dismissals?|early release|recess|breaks?|conferences?|report cards?|exams?|finals|midterms?|testing|tests|psat|sats?|picture (?:day|retake)|first day|last day|graduation|prom|homecoming|open house|back to school night|pta|ptsa|pto|school board|board (?:of )?education|boe|superintendent|staff development|professional development|snow days?|school concert|school",
    };
    const BREAKS = { winter: "12-24..01-01" };

    // A closing day: an entry of the school calendar (category "schools")
    // whose title says closed, no school, recess, vacation or break, and not
    // that school reopens or is in session: "Schools Reopen After Winter
    // Break", "Last Day Before Spring Break - Half Day", "BOE Meeting -
    // Executive Session (Closed)" are not days off, and neither is "Hanukkah
    // Begins". A music school's "Closed for Holiday" is not the district's.
    const CLOSED = /\b(?:closed|no school|recess|vacation|break)\b/i;
    // ("No School - Day After Thanksgiving" is a day off: "day before" and
    // "day after" name the day.)
    const NOT_CLOSED = /\b(?:re-?open(?:s|ing)?|resumes?|resuming|returns?|returning|back|(?<!\bday[\s-]+)(?:before|after)|ends?|ending|sessions?|meetings?|half[\s-]*days?|early (?:dismissal|release))\b/i;
    // "No school" or "schools closed" in a title is always a day off: "Winter
    // Break - No School (Classes Resume Jan 4)", "Schools Closed - Students
    // Return Monday".
    const STRONG_CLOSED = /\bno school\b|\bschools? (?:are |is )?closed\b/i;
    const isSchool = (p) => p.ev.category === "schools" || p.to.has("school");
    const closedTitle = (title) => (STRONG_CLOSED.test(title) || !NOT_CLOSED.test(title) ? CLOSED.exec(title) : null);
    const closing = (p) => p.ev.category === "schools" && !!closedTitle(str(p.ev.title));
    // The closing days the events list, by day (from the vocabulary), or null.
    const closingsOf = (c) => (c.vocab && c.vocab.closings && c.vocab.closings.size ? c.vocab.closings : null);

    // Closing days into runs: weekends between closing days join them. One
    // unlisted weekday joins two runs only when it is Christmas Day or New
    // Year's Day (left off a recess list), or when both runs are of two or
    // more days; a Monday and a Wednesday holiday stay two answers.
    const isWeekend = (d) => wday(d) === 0 || wday(d) === 6;
    function closingRuns(days) {
      const runs = [];
      for (const d of [...days].sort((a, b) => a - b)) {
        const last = runs[runs.length - 1];
        let gap = 0;
        if (last) for (let g = last.to + 1; g < d; g++) if (!isWeekend(g)) gap++;
        if (last && gap === 0) {
          last.to = d;
          last.n++;
        } else runs.push({ from: d, to: d, n: 1, gap: last ? gap : Infinity });
      }
      const out = [];
      for (const r of runs) {
        const last = out[out.length - 1];
        let missing = null;
        if (last && r.gap === 1) for (let g = last.to + 1; g < r.from; g++) if (!isWeekend(g)) missing = g;
        const md = missing === null ? "" : dateOf(missing).slice(5);
        if (last && r.gap === 1 && (md === "12-25" || md === "01-01" || (last.n >= 2 && r.n >= 2))) {
          last.to = r.to;
          last.n += r.n;
        } else out.push({ from: r.from, to: r.to, n: r.n });
      }
      return out.map(({ from, to }) => ({ from, to }));
    }
    // Every closing day the events list (an entry of up to 60 days counts on
    // each of its days).
    function closingDays(list) {
      const all = new Set();
      for (const e of list) {
        const p = isObj(e) ? prep(e) : null;
        if (p && p.ok && closing(p) && p.d1 - p.d0 < 60) for (let d = p.d0; d <= p.d1; d++) all.add(d);
      }
      return all;
    }
    // School closings: each run of closing days is one answer, from its first
    // to its last day ("Thu Dec 24 – Fri Jan 1"), in date order.
    function runsOf(groups, list) {
      const items = groups.flatMap((g) => g.items).filter((it) => closing(it.p)).sort((a, b) => a.at - b.at);
      const all = closingDays(list);
      const runs = closingRuns(all), out = new Map();
      for (const it of items) {
        const r = runs.find((r) => it.day >= r.from && it.day <= r.to);
        if (!r) continue;
        const g = out.get(r);
        if (g) g.items.push(it);
        // School days: Monday to Friday ("Thu Dec 24 – Fri Jan 1" as one entry is 7).
        else out.set(r, { lead: it, items: [it], score: it.score, span: { from: dateOf(r.from), to: dateOf(r.to), days: [...all].filter((d) => d >= r.from && d <= r.to && !isWeekend(d)).length } });
      }
      return [...out.values()];
    }
    // "Is there school ...?" with no closing that day: every day asked a
    // Saturday or Sunday (an evening start leaves out its own day) is a
    // weekend; otherwise no closing is listed.
    function checkNote(base) {
      const w = base.when[0], asked = [];
      for (const v of base.when) {
        const first = Math.max(v.f, Math.floor(v.s / DAY));
        for (let d = first; d <= v.t && asked.length < 400; d++) if (!(d === first && v.s - d * DAY >= 17 * 60 && v.t > d)) asked.push(d);
      }
      const when = w.f === w.t ? fmt(w.f) : span(w.f, w.t);
      return asked.length && asked.every(isWeekend) ? `${asked.length === 1 ? fmt(asked[0]) : span(asked[0], asked[asked.length - 1])} is a weekend.` : `No school closing is listed for ${when}.`;
    }

    // "winter break", "february break": the run of school closings the events
    // show in that season, else the setting breaks.
    const BREAK_MONTHS = { winter: [12, 1], christmas: [12, 1], holiday: [12, 1], spring: [3, 4], easter: [3, 4], summer: [6, 8], thanksgiving: [11, 11], fall: [10, 11], midwinter: [2, 2], "mid winter": [2, 2], presidents: [2, 2] };
    // The run a break's name means: winter (christmas, holiday, December)
    // includes Dec 25; February (mid-winter, presidents week) lies in
    // February; spring (easter, April) is named spring or lies in March or
    // April; thanksgiving includes Thanksgiving; a month lies in that month.
    // Another run the district names the same way is the other reading.
    // Names a run's own titles may use for each break ("Spring Recess").
    const BREAK_NAMES = { winter: "winter|holiday|christmas", christmas: "holiday|christmas", holiday: "holiday|christmas", midwinter: "mid ?winter|winter|presidents?", "mid winter": "mid ?winter|winter|presidents?", presidents: "presidents?|mid ?winter|winter", spring: "spring|easter", easter: "spring|easter", thanksgiving: "thanksgiving", summer: "summer", fall: "fall|autumn" };
    function breakFor(c, name, mo) {
      const closings = closingsOf(c);
      const all = closingRuns(closings.keys()), runs = all.filter((r) => r.to >= c.today);
      const titles = (r) => { let t = ""; for (let d = r.from; d <= r.to; d++) t += closings.get(d) || ""; return t; };
      const has = (r, m1, m2) => { for (let d = r.from; d <= r.to; d++) { const m = ymd(d)[1]; if (m1 <= m2 ? m >= m1 && m <= m2 : m >= m1 || m <= m2) return true; } return false; };
      const holiday = (rule) => (r) => { const [y1] = ymd(r.from), [y2] = ymd(r.to); return [y1, y2].some((y) => { const d = holidayRule(rule)(y); return d >= r.from && d <= r.to; }); };
      let season;
      if (mo) season = (r) => has(r, mo, mo);
      else if (/^(?:winter|christmas|holiday)$/.test(name)) season = (r) => holiday("12-25")(r) || has(r, 12, 12);
      else if (/^(?:midwinter|mid winter|presidents)$/.test(name)) season = (r) => has(r, 2, 2);
      else if (/^(?:spring|easter)$/.test(name)) season = (r) => has(r, 3, 4);
      else if (name === "thanksgiving") season = holiday("fourth thursday of november");
      else { const m = BREAK_MONTHS[name]; season = m ? (r) => has(r, m[0], m[1]) : () => false; }
      // The run whose own titles name the break wins over one that only lies
      // in the right months; an exact match on the break's asked name beats a
      // synonym (e.g. a February "Winter Recess" beats a December "Holiday
      // Recess" when "winter recess" is asked, while a December "Winter Break"
      // wins both exact and season); a run of days beats a single day.
      const words = mo ? EN.months[mo - 1] : BREAK_NAMES[name] || name.split(" ")[0];
      const re = new RegExp(`\\b(?:${words})\\b`);
      const exactRe = mo ? re : new RegExp(`\\b${esc(name)}\\b`);
      const normTitle = (r) => titles(r).replace(/[^a-z]+/g, " ");
      const named = (r) => re.test(normTitle(r));
      const exactNamed = (r) => exactRe.test(normTitle(r));
      const days = (r) => { let n = 0; for (let d = r.from; d <= r.to; d++) if (closings.has(d)) n++; return n; };
      const rank = (r) => (exactNamed(r) ? 4 : named(r) ? 2 : 0) + (season(r) ? 1 : 0);
      const best = (list, latest) => {
        const cands = list.filter((r) => rank(r) > (mo ? 0 : 0) && (mo ? season(r) : true));
        const multi = cands.filter((r) => days(r) >= 2), pool = multi.length ? multi : cands;
        return pool.sort((a, b) => rank(b) - rank(a) || (latest ? b.from - a.from : a.from - b.from))[0] || null;
      };
      const run = best(runs);
      if (!run) {
        // Only one already past: say when it ended.
        const past = best(all.filter((r) => r.to < c.today && c.today - r.to < 366), true);
        return past ? { run: past, past: true } : null;
      }
      // The district's own name for another run of days is the other reading.
      const other = runs.find((r) => r !== run && named(r) && days(r) >= 2);
      return { run, other };
    }
    // Names of a break, for the setting "breaks": lower case, letters only,
    // without "break", "recess" or "vacation" ("Mid-Winter Recess" is
    // "midwinter", "Presidents' Week" is "presidents").
    const breakKey = (s) => str(s).toLowerCase().replace(/[^a-z\s]+/g, "").trim().replace(/\s+(?:break|recess|vacation)$/, "").replace(/^presidents?(?:\s+day)?(?:\s+week)?$/, "presidents").replace(/\s+/g, "");
    // Other names of the same break, tried in this order.
    const BREAK_ALSO = {
      winter: ["christmas", "holiday", "december"], christmas: ["holiday", "winter", "december"], holiday: ["christmas", "winter", "december"],
      midwinter: ["presidents", "february"], presidents: ["midwinter", "february"],
      spring: ["easter", "march", "april"], easter: ["spring", "march", "april"], thanksgiving: ["november"], fall: ["autumn"], autumn: ["fall"],
      december: ["winter", "christmas", "holiday"], february: ["midwinter", "presidents"], march: ["spring", "easter"], april: ["spring", "easter"], november: ["thanksgiving"],
    };
    const inMonth = (a, b, mo) => { for (let d = a; d <= b; d++) if (ymd(d)[1] === mo) return true; return false; };

    return {
      name: "school-calendar",
      order: 10,
      words: W,
      settings: {
        // More words that mean "about the school calendar" in this district
        // ("state exams", a local program's name), added to the built-in ones.
        school_terms: [],
        // "winter break" when the events show no school closings: "MM-DD..MM-DD"
        // or holiday rules, by name.
        breaks: BREAKS,
      },
      subjects: {
        "school-closed": {
          label: "no school",
          match(p) {
            const m = p.ev.category === "schools" && closedTitle(str(p.ev.title));
            return m ? { w: 1, where: "title", via: m[0].toLowerCase() } : null;
          },
        },
      },
      // Breaks by name: only the ranges written as text.
      clean(name, value) {
        if (name === "breaks") return isObj(value) ? Object.fromEntries(Object.entries(value).filter(([, r]) => typeof r === "string")) : undefined;
        return undefined;
      },
      compile(v) {
        const range = (v) => {
          const [a, b] = str(v).split("..").map((x) => x.trim());
          const from = holidayRule(a), to = holidayRule(b);
          return from && to ? { from, to, wraps: from(2026) > to(2026) } : null;
        };
        // (Read as the question's remaining words are: without stop words.)
        const terms = (Array.isArray(v.school_terms) ? v.school_terms : []).map((n) => tokenize(str(n)).map((t) => t.t).filter((w) => !STOP.has(w)).join(" ")).filter(Boolean);
        return {
          schoolTerms: new RegExp(" (?:" + [W.schoolTerms, ...terms.map(esc)].join("|") + ") "),
          breaks: new Map(Object.entries(isObj(v.breaks) ? v.breaks : {}).map(([k, r]) => [breakKey(k), range(r)]).filter((x) => x[0] && x[1])),
        };
      },
      // School closing days, for "winter break" and the like; the last school entry.
      scan(v, list) {
        v.closings = new Map();
        v.schoolEnd = -Infinity;
        for (const p of list) {
          if (isSchool(p)) v.schoolEnd = Math.max(v.schoolEnd, p.d1);
          if (closing(p) && p.d1 - p.d0 < 60) for (let d = p.d0; d <= p.d1; d++) v.closings.set(d, (v.closings.get(d) || "") + " " + str(p.ev.title).toLowerCase());
        }
      },
      early(c) {
        // "Is there school tomorrow?": the closings that day, or a note.
        R(c, `(?:is there|will there be|do (?:we|they|kids|the kids) have|is it a) (?:any )?school(?: day)?|is (?:the )?school (?:open|closed|in session|on)|are (?:the )?schools? (?:open|closed)|(?:(?:no|without) )?(?<!(?:${EN.otherSchools}|after|before|high|middle|elementary|primary|grade|public|private|charter|prep|at|at the|to|to the|near|near the) )school(?= (?:tomorrow|today|on|this|next|${WD}|${MON_RE}) )`, () => ({ kind: "subject", value: "school-closed", check: true, label: "school closings" }));
        // "When does school start again after Christmas?": that break. "Back to
        // school" is this question only at the end or before a date ("back to
        // school after the break"); "back to school night", "back to school
        // movie night" are events.
        // "When do we go back", "first day back after the holiday": the same.
        // "After the holidays" (or the break) with no name is the break
        // under way or the next.
        const AFTER = "(?: after (?:the )?(?:holidays?|break|recess|vacation))?";
        R(c, `(?:(?:when )?(?:does|do|will) (?:school|schools|classes|kids) (?:start|go back|resume|begin|reopen|open|come back)(?: again| back up)?|(?:school|classes) (?:starts?|resumes?|reopens?) again|(?:when )?(?:do|does|will|can) (?:we|they|kids|the kids|students|i|you) (?:go|get|come) back(?: to school)?|(?:the )?first (?:school )?day back(?: (?:to|at) school)?)${AFTER}|back to school(?= $| (?:after|on|this|next|tomorrow|today|in|from|${WD}|${MON_RE}|\\d+) )`, () => ({ kind: "subject", value: "school-closed", resume: true, label: "school closings" }));
        R(c, "(?:next |any |upcoming )days? off(?: (?:from |of )?school)?|days off(?: (?:from |of )?school)?|days? off (?:from |of )?school|school holidays?", () => ({ kind: "subject", value: "school-closed", label: "days off" }));
        // "No school" asks for school closings; it does not leave schools out.
        R(c, "(?:no|without) school(?: days?)?|schools? (?:are |is )?(?:closed|closings?|closures?|out)|days? off (?:from |of )?school|school (?:holidays?|vacations?|breaks?|closings?|closures?|recess)", () => ({ kind: "subject", value: "school-closed", label: "no school" }));
      },
      // "winter break", "february break": the run of school closings the
      // events show in that season, else the setting breaks.
      dates(c, my) {
        const closings = closingsOf(c);
        // "The last day before christmas vacation", "the day before the
        // holiday break starts": the day before the break's first day (the
        // last weekday for "last day"), said so, with the break after it.
        R(c, `(?:the )?(last (?:school )?day|day) before (?:the )?(?:(winter|spring|thanksgiving|christmas|holiday|easter|mid (?:- )?winter|midwinter|presidents?|${MON_RE}) )?(?:school )?(?:break|recess|vacation)(?: (?:starts?|begins?))?`, (m) => {
          if (!closings) return false;
          const name = (m[2] || "").replace(/ - /, " ").replace(/^presidents?.*$/, "presidents"), mo = name ? monOf(name) : 0;
          let run = null;
          if (name) {
            const found = breakFor(c, name, mo);
            run = found && !found.past ? found.run : null;
          } else {
            const days = (r) => { let n = 0; for (let d = r.from; d <= r.to; d++) if (closings.has(d)) n++; return n; };
            run = closingRuns(closings.keys()).filter((r) => r.from > c.today).find((r) => days(r) >= 2) || null;
          }
          if (!run) return false;
          let d = run.from - 1;
          if (/^last/.test(m[1])) while (wday(d) === 0 || wday(d) === 6) d--;
          if (d < c.today) return false;
          const label = name ? (mo ? cap(EN.months[mo - 1]) : name === "presidents" ? "Presidents' week" : /^(?:christmas|thanksgiving|easter)$/.test(name) ? cap(name) : name) + (name === "presidents" ? "" : " break") : "the break";
          // (Said plainly: an ordinary school day, or a weekend day.)
          const what = isWeekend(d) ? "a weekend day" : "a school day (no closing is listed)";
          const title = `${/^last/.test(m[1]) ? "the last school day" : "the day"} before ${label}`, note = `${fmt(d)} is ${what}; ${label} starts ${fmt(run.from)}`;
          // "Is there school the day before ...": that day is checked; else
          // the day and the break after it.
          if (c.parts.some((p) => p.check)) return when(win(c, d, d), title, { note });
          return when(win(c, d, run.to), title, { src: "the school calendar", isBreak: true, note });
        });
        // ("February school break dates", "when is winter break": the break.)
        // ("The dates of spring break", "February break week": the break.)
        R(c, `(?:(?:over|during|for|through|thru) )?(?:(?:the )?dates? (?:of|for) )?(?:the )?(?:(winter|spring|summer|fall|thanksgiving|christmas|holiday|easter|mid (?:- )?winter|midwinter|presidents? (?:day )?week|presidents?|${MON_RE}) (?:school )?(?:break|recess|vacation)|(presidents? (?:day )?week))(?: (?:dates?|days|week|schedule))?`, (m) => {
          const name = (m[1] || m[2]).replace(/ - /, " ").replace(/^presidents?.*$/, "presidents"), mo = monOf(name);
          const label = (mo ? cap(EN.months[mo - 1]) : name === "presidents" ? "Presidents' week" : name) + (name === "presidents" ? "" : " break");
          const found = closings && breakFor(c, name, mo);
          if (found) {
            const r = found.run, o = found.other;
            if (found.past) return when(win(c, r.from, r.to), label, { src: "the school calendar", isBreak: true, ended: true, note: `${cap(label)} ended ${fmt(r.to)}; no later one is listed` });
            const alt = o ? { w: win(c, o.from, o.to), text: `${MON_SHORT[ymd(o.from)[1] - 1].toLowerCase()} ${ymd(o.from)[2]} to ${MON_SHORT[ymd(o.to)[1] - 1].toLowerCase()} ${ymd(o.to)[2]}` } : undefined;
            return when(win(c, r.from, r.to), label, { src: "the school calendar", isBreak: true, alt });
          }
          // The setting "breaks": the name asked, then the names that mean the
          // same break (BREAK_ALSO). A month's name takes another name's break
          // only when it lies in that month.
          const key = mo ? EN.months[mo - 1] : breakKey(name), [y] = ymd(c.today);
          for (const k of [key, ...(BREAK_ALSO[key] || [])]) {
            const rule = my.breaks.get(k);
            if (!rule) continue;
            // From last year's (a break across New Year, asked in January).
            for (const j of [-1, 0, 1]) {
              const a = rule.from(y + j), b = rule.to(y + j + (rule.wraps ? 1 : 0));
              if (isNaN(a) || isNaN(b) || b < c.today) continue;
              if (mo && k !== key && !inMonth(a, b, mo)) break;
              return when(win(c, a, b), label, { isBreak: true });
            }
          }
          // No school calendar and no setting: the words stay a subject.
          return { kind: "words", asWords: true };
        });
        // "Over break" with no name: the break under way, else the next run of
        // two or more days, from the school calendar.
        R(c, "(?:over|during|through|thru) (?:the |this )?(?:break|recess|vacation)", () => {
          if (!closings) return false;
          const runs = closingRuns(closings.keys()).filter((r) => r.to >= c.today);
          const days = (r) => { let n = 0; for (let d = r.from; d <= r.to; d++) if (closings.has(d)) n++; return n; };
          const run = runs.find((r) => r.from <= c.today) || runs.find((r) => days(r) >= 2);
          if (!run) return false;
          return when(win(c, run.from, run.to), run.from <= c.today ? "this break" : "the next break", { src: "the school calendar", isBreak: true });
        });
      },
      // Its terms ("half days", "last day", "picture day"): their words are
      // the question's subject, never everyday words (t.keep; see
      // "Everyday words" in docs/search.md).
      late(c, my) {
        const toks = c.T.filter((t) => !t.used && /^\p{L}/u.test(t.t) && !STOP.has(t.t)), at = [];
        let text = " ";
        for (const t of toks) {
          at.push(text.length);
          text += t.t + " ";
        }
        const re = new RegExp(my.schoolTerms.source.replace(/^ /, "(?<= )").replace(/ $/, "(?= )"), "g");
        for (const m of text.matchAll(re)) toks.forEach((t, i) => {
          if (at[i] >= m.index && at[i] < m.index + m[0].length) t.keep = true;
        });
      },
      // A school calendar question: closings, a break, or school terms.
      about(q, x, my) {
        const { c, parts, words } = x;
        const breakPart = parts.find((p) => p.isBreak), subjects = parts.filter((p) => p.value === "school-closed");
        // ("home school", "music school", "sunday school" are other schools.)
        const schoolWords = (" " + words + " ").replace(phrase(`(?:${EN.otherSchools}) school`), " ");
        // A break with nothing else asked is its closing days; with people, a
        // price, a setting, a time of day or "things to do" it is the window.
        const others = c.events || parts.some((p) => ["audience", "price", "setting", "registration", "time"].includes(p.kind));
        x.breakOnly = !!breakPart && !words && !others;
        // The break is the window for the other parts ("kids' programs
        // during February break"): its closings are no answer (see fit).
        x.breakWindow = !!breakPart && !x.breakOnly;
        q.school = !!(subjects.length || x.breakOnly || (words && my.schoolTerms.test(schoolWords)));
        return q.school;
      },
      reading(q, x, my) {
        const { c, parts, words } = x, subjects = parts.filter((p) => p.value === "school-closed");
        // "When is winter break": the break itself (its closing days).
        if (x.breakOnly && !q.subjects.includes("school-closed")) q.subjects.push("school-closed");
        q.closings = q.subjects.includes("school-closed") && !words;
        // "When does school start again after Christmas": that break's run.
        // With no break named: the run under way, else the next one.
        const closings = closingsOf(c);
        if (subjects.some((p) => p.resume) && closings) {
          const p = parts.find((p) => p.holiday || p.isBreak);
          const recent = p && p.prev !== undefined && p.prev <= c.today && c.today - p.prev < 30;
          const d = !p ? c.today : recent ? p.prev : p.day !== undefined ? p.day : p.win.from;
          const runs = closingRuns(closings.keys());
          const run = p ? runs.find((r) => r.to >= d - 7 && r.from <= d + 7) : runs.find((r) => r.to >= c.today);
          if (run) {
            const w = win(c, run.from, run.to);
            q.when = [{ from: dateOf(w.from), to: dateOf(w.to), start: stamp(w.s), end: stamp(w.e), label: span(w.shown, w.to) }];
            // The first school day after it: the next weekday not closed.
            let back = run.to + 1;
            while (isWeekend(back) || closings.has(back)) back++;
            q.note = `School closings ${run.to < c.today ? "ended" : "end"} ${fmt(run.to)}` + (run.to < c.today ? "" : `; school is back ${fmt(back)}`);
            if (run.to < c.today) q.ended = true;
            if (p) p.label = span(w.shown, w.to);
            else x.label = span(w.shown, w.to);
          }
        }
        // "Things to do with kids on a day off school", "art classes when
        // school is closed": the closing days are the dates, and the
        // question's other parts are answered by events on them (the
        // closings themselves are no answer: see fit).
        const off = subjects.filter((p) => !p.check && !p.resume);
        const others = c.events || parts.some((p) => ["audience", "price", "setting", "registration", "time", "tag"].includes(p.kind)) || (words && !my.schoolTerms.test(" " + words + " "));
        if (off.length && others && closings && !subjects.some((p) => p.check || p.resume)) {
          const lo = q.when.length ? Math.max(c.today, ...q.when.map((w) => dayNum(w.from))) : c.today;
          const hi = q.when.length ? Math.max(...q.when.map((w) => dayNum(w.to))) : c.today + c.S.days;
          const runs = closingRuns([...closings.keys()].filter((d) => d >= lo && d <= hi));
          if (runs.length) {
            q.when = runs.map((r) => {
              const w = win(c, Math.max(r.from, c.today), r.to);
              return { from: dateOf(w.from), to: dateOf(w.to), start: stamp(w.s), end: stamp(w.e), label: span(w.shown, w.to) };
            });
            q.subjects = q.subjects.filter((k) => k !== "school-closed");
            q.closings = false;
            q.dated = true;
            x.breakWindow = true;
            for (const p of off) p.label = "days off school";
          }
        }
        q.break_window = !!x.breakWindow;
      },
      settle(q, x) {
        const { c, parts } = x;
        // A single day asked about closings: say so when there are none.
        q.check = !!(q.closings && (parts.some((p) => p.value === "school-closed" && p.check) || (q.when.length === 1 && q.when[0].from === q.when[0].to && q.dated)));
        // School questions look through the school year (what is listed).
        if (q.school) x.listed = { end: c.vocab ? c.vocab.schoolEnd : -Infinity, name: "school year" };
      },
      // On a school question, school entries come before look-alikes from
      // other sources (when there are school entries).
      fit(p, q) {
        if (q.break_window && closing(p)) return false;
        return q.school ? { alike: !isSchool(p) } : undefined;
      },
      // "Is there school ...?": the answer is never widened.
      answer(x) {
        if (x.q.check) x.fixed = true;
      },
      final(x) {
        const { q, list, base, go } = x;
        // "Is there school on Dec 26?": a day inside a break (its weekend, or a
        // weekday the list leaves out) is answered with that break.
        if (q.check && !x.r.total && q.ended !== true) {
          const today = dayNum(q.today), inside = closingRuns(closingDays(list)).filter((run) => run.to >= today && base.when.some((w) => run.from <= w.t && run.to >= Math.floor(w.s / DAY)));
          if (inside.length) {
            const t = go({ ...base, times: null, days: null, when: inside.map((run) => { const f = isNaN(today) ? run.from : Math.max(run.from, today); return { f, t: run.to, s: f * DAY, e: (run.to + 1) * DAY, label: "" }; }) });
            if (t.total) x.r = { ...t, when: x.r.when };
          }
        }
        if (q.closings) x.r.groups = runsOf(x.r.groups, list);
      },
      // "Is there school Monday?" with nothing to show: no closing that day,
      // or a weekend (also when no closing could be read at all).
      empty(x) {
        return x.q.check && x.base.when.length ? checkNote(x.base) : undefined;
      },
    };
  }
  if (typeof module === "object" && module && module.exports && typeof require === "function") module.exports = define;
  else if (root.CalendarSearch) root.CalendarSearch.topic(define);
  // (Loaded before search.js: search.js adds it when it loads, and says so.)
  else (root.CalendarSearchTopics = root.CalendarSearchTopics || []).push(define);
})(typeof globalThis === "object" ? globalThis : this);
