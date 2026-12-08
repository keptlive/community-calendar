"use strict";
// Search topic: school sports. Games and meets from a school's athletics
// schedule: a sport, a level (varsity, JV, ...), boys or girls, home or away,
// the school's team names (setting search.teams), "is there a game tonight",
// "who do they play Friday", and the notes when no game is on.
// The topic interface is described at the top of the topics section of
// search.js and in docs/search-topics.md. In Node, search.js loads this file
// itself; the page loads it as a plain script after search.js.
(function (root) {
  function define(core) {
    const { EN, STOP, DAY, str, cap, phrase, wordsIn: words, mins, fmt, span, wday, wall, R, statusOf, dayNum, dateOf, stamp } = core;
    // The sports, levels, boys or girls, and game words. General words only:
    // a school's own forms come from the site's synonyms.
    const W = {
      sports: [
        ["basketball", "basketball|hoops|bball|b - ball"],
        ["football", "football"],
        ["soccer", "soccer"],
        ["baseball", "baseball"],
        ["softball", "softball"],
        ["volleyball", "volleyball"],
        ["lacrosse", "lacrosse|lax"],
        ["field hockey", "field hockey"],
        ["hockey", "(?:ice )?hockey"],
        ["track", "(?:indoor |outdoor )?track(?: (?:and|&) field)?"],
        ["cross country", "cross (?:- )?country|xc"],
        ["wrestling", "wrestling"],
        ["swimming", "swim(?:ming)?(?: (?:and|&) div(?:e|ing))?|diving"],
        ["tennis", "tennis"],
        ["golf", "golf"],
        ["bowling", "bowling"],
        ["gymnastics", "gymnastics"],
        ["cheerleading", "cheerleading"],
        ["skiing", "skiing|ski team"],
        ["fencing", "fencing"],
        ["rowing", "rowing"],
      ],
      levels: [["junior varsity", "junior varsity|jv|j v"], ["varsity", "varsity"], ["freshman", "freshm[ae]n|frosh"], ["modified", "modified"], ["unified", "unified"]],
      shortLevels: [["varsity", "var|v"], ["freshman", "fr"], ["modified", "mod"]],
      genders: [["boys", "boys?|mens?|men|male"], ["girls", "girls?|womens?|women|ladies|female"], ["coed", "co - ed|coed|mixed"]],
      // A game against another team; schedule words only point to sports.
      game: "games?|matche?s?|meets?|scrimmages?|tournaments?|invitationals?|bouts?",
      schedule: "schedules?|seasons?|play(?:s|ing)?|vs|versus",
      whoPlays: "who (?:do|does|will|are|is) (?:they|we|the team|our team|the [a-z]+) (?:play(?:ing)?|fac(?:e|ing)|up against)(?: next)?|who s playing|whos playing|who is playing",
    };
    // A school game with no end time runs about two hours.
    const GAME_ASSUMED = 120;
    const NOT_GAME = / (?:board|video|card|computer|tabletop|table top|party|lawn|word|trivia|bingo|online|dice|parlou?r|role|mystery|murder|escape|chess|pc|console|arcade) (?:games?|playing|matche?s?)| (?:games?|matche?s?) (?:night|nights|room|club|show|day|days|designers?|library|cafe|lounge|parlou?r|watch|watching|viewing)| meets? (?:the|and|with|santa|up|our|your|a|an|local|author|authors|greet|candidates?|artist|people|new|other)| playing (?:cards|with|in|music|for|a|an|the)| (?:a|the) good match | match(?:es|ing)? (?:gifts?|donations?|funds?)| meet (?:&|n) greet /;
    const HOME_SRC = "(?:at )?home|away|on the road";
    // The seasons of school sports, by month (1 to 12); "autumn" is fall.
    const SEASONS = { winter: [11, 12, 1, 2, 3], spring: [3, 4, 5, 6], fall: [8, 9, 10, 11], autumn: [8, 9, 10, 11] };
    const SEASON_SRC = Object.keys(SEASONS).join("|");
    // The usual season of a sport in US school athletics: a game of a
    // sport with one belongs to it whatever the month (football in
    // December is a fall sport's playoff). A sport played in two seasons
    // (track, swimming, tennis, cheerleading) goes by the month.
    const SPORT_SEASON = { basketball: "winter", hockey: "winter", wrestling: "winter", bowling: "winter", gymnastics: "winter", skiing: "winter", fencing: "winter", football: "fall", soccer: "fall", "field hockey": "fall", "cross country": "fall", volleyball: "fall", lacrosse: "spring", baseball: "spring", softball: "spring", golf: "spring", rowing: "spring" };
    // The last games of the season.
    const LAST_SRC = "(?:the )?(?:last|final) (?:(?:home|away) )?(?:games?|matche?s?|meets?)(?: of the (?:season|year))?|(?:the )?season finale";
    const LAST_RE = new RegExp(` (?:${LAST_SRC}) `);
    // A school sports entry: a sport, from a school (or tagged school sports),
    // with a level, boys or girls, home or away, or an opponent.
    const SPORT_RE = W.sports.map(([k, src]) => [k, new RegExp(` (?:${src}) `)]);
    const SPORT_SRC = W.sports.map(([, src]) => src).join("|");
    const GENDER_SRC = W.genders.map(([, src]) => src).join("|");
    const LEVEL_SRC = [...W.levels.map(([, src]) => src), `(?:${W.shortLevels.map(([, src]) => src).join("|")})(?= (?:${GENDER_SRC}|${SPORT_SRC}) )`].join("|");
    const levelOf = (t) => (W.levels.find(([, src]) => new RegExp(`^(?:${src})$`).test(t)) || W.shortLevels.find(([, src]) => new RegExp(`^(?:${src})$`).test(t)) || [null])[0];
    const genderOf = (t) => (W.genders.find(([, src]) => new RegExp(`^(?:${src})$`).test(t)) || [null])[0];
    const sportsIn = (text) => {
      const out = SPORT_RE.filter(([, re]) => re.test(text)).map(([k]) => k);
      return out.includes("field hockey") ? out.filter((k) => k !== "hockey") : out;
    };
    // Not about the school's games: lessons, classes or a camp of a sport
    // ("diving lessons" asks to learn), and games left out ("not a game").
    const LESSONS = "lessons?|class(?:es)?|clinics?|camps?|instruction|for beginners";
    const NO_GAMES = new RegExp(`${NOT_GAME.source}| (?:${SPORT_SRC}) (?:${LESSONS}) | (?:no|not|without|except) (?:a |an |the |any )?(?:games?|matche?s?|meets?|sports|athletics) `);
    const isSchool = (p) => p.ev.category === "schools" || p.to.has("school");
    // The game an event is, worked out once: { sports, level, gender, side } or null.
    function gameOf(p) {
      if (p.game !== undefined) return p.game;
      const e = p.ev, tags = (Array.isArray(e.tags) ? e.tags : []).map((t) => str(t).toLowerCase());
      const title = str(e.title).toLowerCase(), text = " " + words(title + " , " + tags.join(" , ")).join(" ") + " ";
      const sports = sportsIn(text);
      p.game = null;
      if (!sports.length) return null;
      const lv = new RegExp(` (${LEVEL_SRC}) `).exec(text), level = lv ? levelOf(lv[1]) : null;
      const gs = new Set([...text.matchAll(new RegExp(` (${GENDER_SRC})(?= )`, "g"))].map((m) => genderOf(m[1])));
      const gender = gs.has("coed") || gs.size > 1 ? "coed" : gs.size ? [...gs][0] : null;
      const side = tags.includes("home") || /\(home\)/.test(title) ? "home" : tags.includes("away") || /\(away\)/.test(title) ? "away" : / (?:vs|versus) /.test(text) ? "home" : / (?:at) /.test(text) || /@/.test(title) ? "away" : null;
      const tagged = tags.some((t) => /\b(?:school sports?|athletics|interscholastic)\b/.test(t));
      const school = isSchool(p) || (/^(?:sports?|athletics)$/i.test(str(e.category)) && /school|athletic|high|district|academy|section/i.test([e.source, e.organizer, e.source_key].map(str).join(" ")));
      if (!tagged && !(school && (level || gender || side))) return null;
      return (p.game = { sports: new Set(sports), level, gender, side });
    }
    // The sports the events' games are of (from the vocabulary).
    const gameSports = (c) => (c.vocab && c.vocab.gameSports) || new Set();

    // What each word of the question is to school sports: "T" a team name,
    // "W" who plays, "S" a sport, "L" a level, "X" boys or girls, "H" home or
    // away, "G" a game word, "P" a schedule word, "V" play after the team's
    // name ("do the rams play", not "the riverton high school play"), "N" part of "board
    // games" and the like. unit: the words of one phrase share a number.
    function sportKinds(c, my) {
      const work = " " + c.T.map((t) => (t.used ? "_".repeat(t.t.length) : t.t)).join(" ") + " ";
      const kind = c.T.map(() => ""), unit = c.T.map(() => -1);
      let u = 0;
      const put = (re, k) => {
        for (const m of work.matchAll(re)) {
          const a = m.index + 1, b = m.index + m[0].length;
          u++;
          c.T.forEach((t, i) => {
            if (!t.used && !kind[i] && t.w >= a && t.w < b) [kind[i], unit[i]] = [k, u];
          });
        }
      };
      put(new RegExp(NO_GAMES.source, "g"), "N");
      if (my.teamSrc) put(phrase(my.teamSrc), "T");
      put(phrase(W.whoPlays), "W");
      put(phrase(SPORT_SRC), "S");
      put(phrase(LEVEL_SRC), "L");
      put(phrase(GENDER_SRC), "X");
      put(phrase(HOME_SRC), "H");
      put(phrase(W.game), "G");
      put(phrase("sports|athletics"), "G");
      put(phrase("schedules?|seasons?|vs|versus"), "P");
      put(phrase("play(?:s|ing)?"), "V");
      // ("do the rams play", "when do the girls play")
      kind.forEach((k, i) => {
        if (k !== "V") return;
        let j = i - 1;
        while (j >= 0 && !kind[j] && STOP.has(c.T[j].t)) j--;
        if (j < 0 || (kind[j] !== "T" && kind[j] !== "X")) kind[i] = "";
      });
      return { kind, unit };
    }
    // Which of the movable words (a level, home or away) stand beside an
    // anchor (a sport, boys or girls, a game word), directly or with only
    // small words between, or beside another movable word that does.
    function beside(c, kind, unit, anchors, movable) {
      const ok = kind.map(() => false);
      const reach = (i, dir) => {
        let j = i + dir;
        while (j >= 0 && j < kind.length && (unit[j] === unit[i] || (!kind[j] && STOP.has(c.T[j].t)))) j += dir;
        return j >= 0 && j < kind.length && (anchors.includes(kind[j]) || (movable.includes(kind[j]) && ok[j]));
      };
      for (let changed = true; changed; ) {
        changed = false;
        kind.forEach((k, i) => {
          if (!ok[i] && movable.includes(k) && (reach(i, -1) || reach(i, 1))) changed = ok[i] = true;
        });
      }
      return ok;
    }
    const SIDE = (m) => ({ kind: "sport", side: /home/.test(m[0]) ? "home" : "away", label: /home/.test(m[0]) ? "home" : "away" });
    const LEVEL = (m) => ({ kind: "sport", level: levelOf(m[0].trim()), label: levelOf(m[0].trim()) });
    const GENDER = (m) => ({ kind: "sport", gender: genderOf(m[0].trim()), label: genderOf(m[0].trim()) });
    const TEAM = () => ({ kind: "sport", team: true, label: "school sports" });
    // "who do the girls play": the girls' teams.
    const WHO = (m) => {
      const g = new RegExp(` the (${GENDER_SRC}) `).exec(" " + m[0].trim() + " ");
      return g ? { kind: "sport", game: true, gender: genderOf(g[1]), label: genderOf(g[1]) } : { kind: "sport", game: true, label: "school sports" };
    };
    // School sports words, when the question is about sports: a sport; a
    // team name beside a sport, level, game, schedule or play word; a level or
    // home or away beside a sport, boys or girls, or a game; "next game". A
    // team name, level, home or away, or "who do they play" with nothing else
    // telling in the question is read at the end (lateSports).
    function sports(c, my) {
      // (Words in quotes are read as written: not here.)
      const T = " " + c.T.map((t) => (t.quoted ? "_" : t.t)).join(" ") + " ";
      const { kind, unit } = sportKinds(c, my), has = (k) => kind.includes(k);
      // A team name beside a sport, level, boys or girls, home or away, game,
      // schedule or play word ("otters basketball", "do the otters play"); a
      // team name alone is read at the end (lateSports).
      const team = beside(c, kind, unit, ["S", "L", "X", "H", "G", "P", "V"], ["T"]).some(Boolean);
      const ok = beside(c, kind, unit, ["S", "X", "G", ...(team ? ["T"] : [])], ["L", "H"]);
      // A season with sports ("winter sports", "what sports are there in
      // winter", "the spring season"), and the last games ("last game
      // this season", "final meet"): with school games listed, the school's.
      const listed = gameSports(c).size > 0 && !NO_GAMES.test(T);
      const season = listed && (new RegExp(` (?:${SEASON_SRC}) (?:sports|athletics|season) | (?:sports|athletics) .*(?:in|during|this|for) (?:the )?(?:${SEASON_SRC}) `).test(T) || new RegExp(` (?:in|during|this|for) (?:the )?(?:${SEASON_SRC}) .*(?:sports|athletics) `).test(T));
      const last = listed && LAST_RE.test(T);
      const sporty = has("S") || team || ok.some(Boolean) || has("V") || season || last || (/ (?:next|upcoming) (?:\S+ )?(?:games?|matche?s?|meets?) /.test(T) && !NO_GAMES.test(T));
      // "Is there a game tonight?": with school games listed, a game, match or
      // meet alone means them ("game night", "board games" stay what they are).
      const bare = !sporty && gameSports(c).size > 0 && / (?:games?|matche?s?|meets?|playing) /.test(T) && !NO_GAMES.test(T);
      // "Sports this weekend": with school games listed, the school's games
      // first; other sports events follow them (see fit). The word stays
      // the question's: events that carry the sports tag answer it.
      if (!sporty && !bare && gameSports(c).size > 0 && / (?:sports|athletics) /.test(T) && !NO_GAMES.test(T)) c.sportsAlone = true;
      if (!sporty && !bare) return;
      c.sporty = true;
      c.gameOnly = bare;
      const okAt = (toks) => ok[c.T.indexOf(toks[0])];
      if (last) R(c, LAST_SRC, (m) => ({ ...(/home|away/.test(m[0]) ? { side: /home/.test(m[0]) ? "home" : "away" } : {}), kind: "sport", game: true, last: true, label: "the last games of the season" }));
      if (season) R(c, `(?:(?:in|during|this|for) )?(?:the )?(${SEASON_SRC})(?: (?:sports )?season)?`, (m) => ({ kind: "sport", season: SEASONS[m[1]] ? m[1] : "fall", label: `${m[1]} season` }));
      if (team) R(c, `(?:the )?(?:${my.teamSrc})(?: (?:${W.game}|${W.schedule}))?`, TEAM);
      R(c, W.whoPlays, WHO);
      R(c, `(?:the )?(${GENDER_SRC}) play(?:s|ing)?`, (m) => ({ kind: "sport", game: true, gender: genderOf(m[1]), label: genderOf(m[1]) }));
      R(c, HOME_SRC, (m, toks) => okAt(toks) && SIDE(m));
      R(c, LEVEL_SRC, (m, toks) => okAt(toks) && LEVEL(m));
      R(c, `(?:${GENDER_SRC})(?= )`, GENDER);
      R(c, W.game, (m) => ({ kind: "sport", strict: true, label: ((w) => (/s$/.test(w) ? w : w === "match" ? "matches" : w + "s"))(m[0].trim()) }));
      if (bare) R(c, "play(?:s|ing)?", () => ({ kind: "sport", label: "games" }));
      R(c, W.schedule, () => null);
      // "varsity sports", "jv athletics": the school's sports; "high school
      // basketball" names the school, not who the event is for.
      R(c, "sports|athletics|high schools?", () => null);
    }
    // After the rest of the question is read: a team name alone ("rams",
    // "rams tonight"), or, with school games listed, a level, home or away, or
    // "who do they play" with no other telling word ("jv this weekend", "who
    // is playing friday"). "freshman orientation" and "who is playing at the
    // library" stay words.
    function lateSports(c, my) {
      if (c.sporty) return;
      // A topic asked by another word ("concert at riverton high": music)
      // is a telling word too.
      if (c.parts.some((p) => p.kind === "tag" && !/sport/.test(str(p.tag)))) return;
      const left = [];
      c.T.forEach((t, i) => {
        if (!t.used && !STOP.has(t.t) && (/^\p{L}{2,}$/u.test(t.t) || /^\d+$/.test(t.t))) left.push(i);
      });
      if (!left.length) return;
      const { kind } = sportKinds(c, my), games = gameSports(c).size > 0;
      // "at home", "near home", "close to home", "work from home", "home for
      // the holidays" are about home, not home games.
      const homely = (i) => (c.T[i - 1] && /^(?:at|near|to|from|around|by|of)$/.test(c.T[i - 1].t)) || (c.T[i + 1] && /^(?:for|sweet)$/.test(c.T[i + 1].t));
      const fits = (i) => kind[i] === "T" || kind[i] === "X" || (games && (kind[i] === "L" || kind[i] === "W" || (kind[i] === "H" && !homely(i))));
      if (!left.every(fits) || left.every((i) => kind[i] === "X")) return;
      c.sporty = true;
      R(c, W.whoPlays, WHO);
      if (my.teamSrc) R(c, `(?:the )?(?:${my.teamSrc})`, TEAM);
      R(c, "home|away|on the road", SIDE);
      R(c, LEVEL_SRC, LEVEL);
      R(c, `(?:${GENDER_SRC})(?= )`, GENDER);
    }
    const clockOf = (at) => {
      const m = ((at % DAY) + DAY) % DAY, h = Math.floor(m / 60), mm = m % 60;
      return `${h % 12 || 12}${mm ? ":" + String(mm).padStart(2, "0") : ""} ${h < 12 ? "am" : "pm"}`;
    };

    return {
      name: "school-sports",
      // After the school calendar: a question about both ("school basketball
      // game") looks through the season and ranks as a sports question.
      order: 20,
      words: W,
      settings: {
        // The school's team names ("Rams", "Riverton Rams"): beside a sport,
        // game or play word, or alone, they mean school sports ("rams game
        // tonight"). Not the school's plain name. Local words belong in the
        // site's settings, never in this file.
        teams: [],
      },
      subjects: {
        "school-sports": {
          label: "school sports",
          match(p) {
            return gameOf(p) ? { w: 1, where: "title", via: "school sports" } : null;
          },
        },
        "game-title": {
          label: "game",
          match(p) {
            return /\b(?:games?|matche?s?|meets?)\b/i.test(str(p.ev.title)) ? { w: 1, where: "title", via: "game" } : null;
          },
        },
      },
      compile(v) {
        const teams = (Array.isArray(v.teams) ? v.teams : []).map((n) => core.tokenize(str(n)).map((t) => t.t).join(" ")).filter(Boolean);
        return {
          teamSrc: teams.length ? teams.sort((a, b) => b.length - a.length).map(core.esc).join("|") : null,
          // Team names name the school, like "school": never telling words.
          quiet: (Array.isArray(v.teams) ? v.teams : []).flatMap((t) => str(t).toLowerCase().split(/[^\p{L}\p{N}]+/u)).filter(Boolean),
        };
      },
      // A school game with no end time runs about two hours: at 8:30 pm a
      // 7 pm game is still on "tonight".
      prep(p) {
        if (p.s !== undefined && p.d1 === p.d0 && !(mins(p.ev.end_time) > p.s - p.d0 * DAY) && gameOf(p)) p.e = p.s + GAME_ASSUMED;
      },
      // The last listed game, the sports the games are of, and the words of
      // the games' titles (the towns and schools they are against or at).
      scan(v, list) {
        v.gameEnd = -Infinity;
        v.gameDays = [];
        v.gameSports = new Set();
        v.gameWords = new Set();
        for (const p of list) {
          const g = gameOf(p);
          if (!g) continue;
          v.gameEnd = Math.max(v.gameEnd, p.d1);
          v.gameDays.push(p.d0);
          for (const k of g.sports) v.gameSports.add(k);
          for (const w of words(str(p.ev.title).toLowerCase())) if (/^\p{L}{3,}$/u.test(w) && !STOP.has(w)) v.gameWords.add(w);
        }
      },
      first: sports,
      late(c, my) {
        lateSports(c, my);
        // "game" with other words ("chess game") is not about school games.
        // Words that the games' titles all have too ("Lakeside games": the
        // town the school plays) read both ways: as events of that kind
        // (game nights in Lakeside) and as the school's games; both are
        // tried (q.other_reading, see bothReadings in search.js).
        const isWord = (t) => !t.used && !STOP.has(t.t) && (/^\p{L}{2,}$/u.test(t.t) || /^\d+$/.test(t.t));
        const left = c.T.filter(isWord), gw = c.vocab && c.vocab.gameWords;
        const both = c.gameOnly && left.length > 0 && !!gw && left.every((t) => /^\p{L}{3,}$/u.test(t.t) && gw.has(t.t)) && !c.parts.some((p) => ["audience", "price", "registration", "setting"].includes(p.kind));
        if (both) c.sportsToo = true;
        // Nor with who it is for, a price, a sign-up or a setting asked
        // ("free drop-in board games for grown-ups"): those are game events.
        const asked = c.parts.some((p) => ["audience", "price", "registration", "setting"].includes(p.kind));
        if (c.gameOnly && (left.length || asked) && !(both && !asked && c.reading === "school-sports"))
          for (const p of c.parts)
            if (p.kind === "sport") {
              for (const t of p.toks) t.used = false;
              p.kind = null;
            }
      },
      // A school sports question: sports words beside a sport, or only a sport
      // that the school sports entries have.
      about(q, x) {
        const { c, parts, words } = x;
        // The other reading of the words, to be tried: the school's games.
        if (c.sportsToo) q.other_reading = c.reading === "school-sports" ? "" : "school-sports";
        // (Where the game word is, for the label of both readings.)
        const gp = c.sportsToo && c.reading === "school-sports" && parts.find((p) => p.kind === "sport" && p.toks && p.toks.length);
        if (gp) q.both = { label: "school games", word: gp.toks.map((t) => t.t).join(" ") };
        const sp = parts.filter((p) => p.kind === "sport"), named = sportsIn(" " + words + " ");
        const pure = named.length > 0 && new RegExp(`^(?: (?:${SPORT_SRC}))+ $`).test(" " + words + " ");
        // "soccer for toddlers", "basketball for adults": not the school's games.
        const forOthers = parts.some((p) => p.kind === "audience" && (p.groups.some((g) => g !== "teens" && g !== "tweens") || p.ages.some((a) => a < 12) || (p.range && p.range.max < 12)));
        if (sp.length || (pure && !forOthers && named.some((k) => gameSports(c).has(k)))) {
          q.sports = {
            sports: named,
            levels: [...new Set(sp.map((p) => p.level).filter(Boolean))],
            genders: [...new Set(sp.map((p) => p.gender).filter(Boolean))],
            // "home and away games": either.
            side: new Set(sp.map((p) => p.side).filter(Boolean)).size === 1 ? sp.find((p) => p.side).side : null,
            strict: sp.some((p) => p.strict) && !c.gameOnly,
            ...(sp.some((p) => p.last) ? { last: true } : {}),
            ...(sp.some((p) => p.season) ? { season: sp.find((p) => p.season).season } : {}),
            ...(c.gameOnly ? { gameOnly: true } : {}),
          };
          // Other events with "game" in the title follow, lower; any one of
          // the two will do.
          if (c.gameOnly && !(c.sportsToo && c.reading === "school-sports")) {
            q.subjects.push("game-title");
            q.any = true;
          }
          if (!named.length && !q.subjects.includes("school-sports")) q.subjects.push("school-sports");
        }
        // "sports" alone: the school's games first, other sports after.
        // Only a question about sports as such ("sports", "school sports",
        // "sports on saturday"): beside another word ("sports bar", "sports
        // trivia", "sports video game night") it is a word of a name or phrase.
        else if (c.sportsAlone && !named.length && /^(?: (?:sports?|athletics|schools?|high|middle|varsity|jv|hs))+ $/.test(" " + words + " ")) q.sports = { sports: [], levels: [], genders: [], side: null, strict: false };
        // "Diving lessons", "basketball camp": not the school's games.
        else if (named.length && new RegExp(` (?:${SPORT_SRC}) (?:${LESSONS}) `).test(" " + words + " ")) q.sports = { sports: named, levels: [], genders: [], side: null, strict: false, lessons: true };
        if (!q.sports) q.sports = null;
        return !!q.sports;
      },
      // A sports question looks through the listed season.
      settle(q, x) {
        if (q.sports && !q.sports.lessons) x.listed = { end: x.c.vocab ? x.c.vocab.gameEnd : -Infinity, name: "the season" };
        // The last games: the day of the last one listed.
        if (q.sports && q.sports.last && x.listed.end > -Infinity) x.listed = { from: x.listed.end, end: x.listed.end, name: "the last games listed" };
      },
      quiet: (my) => my.quiet,
      // The level, boys or girls, and home or away asked; entries that do not
      // say follow those that do. Not a school game: a look-alike, or out.
      fit(p, q) {
        const sq = core.isObj(q.sports) ? q.sports : null, g = sq && gameOf(p);
        // "Not sports", "not a game": the school's games are left out.
        if (gameOf(p) && core.isObj(q.exclude) && Array.isArray(q.exclude.words) && q.exclude.words.some((w) => /^(?:games?|sports?|athletics|matche?s|meets?)$/.test(w))) return false;
        // Asked who it is for ("teens", "for kids") and not sports: the
        // school's games follow the events for them.
        if (!sq) return core.isObj(q.audience) && gameOf(p) ? { lower: true } : undefined;
        if (sq.lessons) return g ? false : undefined;
        let lower = false;
        if (g) {
          const has = (list, x) => !Array.isArray(list) || !list.length || !x || list.includes(x) || x === "coed";
          if (!has(sq.levels, g.level) || !has(sq.genders, g.gender) || (sq.side && g.side && g.side !== sq.side)) return false;
          // (A season asked: a game in its months.)
          if (sq.season && SEASONS[sq.season]) {
            const want = sq.season === "autumn" ? "fall" : sq.season, known = [...g.sports].map((x) => SPORT_SEASON[x]).filter(Boolean);
            if (known.length ? !known.includes(want) : !SEASONS[sq.season].includes(core.ymd(p.d0)[1])) return false;
          }
          lower = (sq.levels && sq.levels.length && !g.level) || (sq.genders && sq.genders.length && !g.gender) || (sq.side && !g.side);
        } else {
          // Not a school game: a park's track is not a track meet.
          if (sq.strict || (sq.levels && sq.levels.length) || sq.side) return false;
          const other = { boys: "girls", girls: "boys" };
          if (Array.isArray(sq.genders) && sq.genders.length === 1 && other[sq.genders[0]] && new RegExp(`\\b${other[sq.genders[0]]}\\b`, "i").test(str(p.ev.title))) return false;
        }
        return { lower, alike: !g };
      },
      // "Is there a game tonight?" with none that day: say so, and show the
      // next games, soonest first.
      // The note names the window asked: a game earlier that day or already
      // over does not make "no games that day" true.
      answer(x) {
        const { q, base, go } = x, r = x.r;
        // The last games in the dates asked ("the last games in march"): the
        // last day with a game that answers, its games only.
        if (core.isObj(q.sports) && q.sports.last && q.dated && r.groups.length) {
          const full = r.groups.filter((g) => !g.lead.cls && !g.lead.meaning && gameOf(g.lead.p));
          if (full.length) {
            const d = Math.max(...full.map((g) => g.lead.day));
            r.groups = r.groups.filter((g) => g.lead.day === d && gameOf(g.lead.p));
            r.total = r.groups.length;
          }
          return;
        }
        if (!(core.isObj(q.sports) && q.sports.gameOnly && q.dated && base.when.length && !r.groups.some((g) => gameOf(g.lead.p)))) return;
        const first = Math.min(...base.when.map((w) => w.f)), last = Math.max(...base.when.map((w) => w.t)), w0 = base.when[0];
        let nowAbs = -Infinity;
        try {
          const lw = wall(new Date(q.now), str(q.timezone) || "UTC");
          nowAbs = lw.day * DAY + lw.min;
        } catch {
          nowAbs = Math.min(...base.when.map((w) => w.s));
        }
        const whole = go({ ...base, times: null, days: null, when: base.when.map((w) => ({ f: w.f, t: w.t, s: w.f * DAY, e: (w.t + 1) * DAY, label: "" })) });
        const onDays = whole.groups.filter((g) => gameOf(g.lead.p));
        const from = Math.max(first * DAY, nowAbs);
        const later = go({ ...base, times: null, days: null, when: [{ f: first, t: last + 366, s: from, e: (last + 367) * DAY, label: "" }] });
        const games = later.groups.filter((g) => gameOf(g.lead.p) && g.lead.at >= from).sort((a, b) => a.lead.at - b.lead.at);
        const one = base.when.length === 1 && w0.f === w0.t, tod = Array.isArray(q.times) && q.times.length ? q.times[0] : null;
        const night = tod && /^(?:tonight|night|evening|late night)$/.test(tod.label);
        const left = onDays.filter((g) => g.lead.at >= nowAbs).sort((a, b) => a.lead.at - b.lead.at);
        let head, next = games.find((g) => statusOf(g.lead.e) === "scheduled") || games[0];
        if (!onDays.length || !one) head = `No games are listed for ${one ? fmt(w0.f) : base.when.map((w) => (w.f === w.t ? fmt(w.f) : span(w.f, w.t))).join(" or ")}.`;
        else if (!left.length) head = `No more games ${night ? "tonight" : "today"}, ${fmt(w0.f)}.`;
        else {
          // Games that day, at another time than the one asked: say when.
          const asked = tod ? (tod.label === "tonight" ? "tonight" : cap(EN.weekdays[wday(w0.f)]) + " " + tod.label) + ", " + fmt(w0.f) : fmt(w0.f);
          head = `No games are listed for ${asked}; that day has ${left.length === 1 ? "a game at " + clockOf(left[0].lead.at) : `${left.length} games, from ${clockOf(left[0].lead.at)}`}.`;
          next = null;
        }
        x.note = head + (next ? ` The next is ${fmt(next.lead.day)}.` : "");
        // The note names the games of the day at another time and the next
        // game; none is listed (a time of day and a date hold for every
        // answer). The reading offers the other days (its alternative).
        x.r = { ...later, groups: [], total: 0, when: r.when };
      },
    };
  }
  if (typeof module === "object" && module && module.exports && typeof require === "function") module.exports = define;
  else if (root.CalendarSearch) root.CalendarSearch.topic(define);
  // (Loaded before search.js: search.js adds it when it loads, and says so.)
  else (root.CalendarSearchTopics = root.CalendarSearchTopics || []).push(define);
})(typeof globalThis === "object" ? globalThis : this);
