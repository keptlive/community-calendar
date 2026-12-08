# Search topics

Most questions are answered by the core of [Search](search.md): it reads
dates, times of day, who an event is for, prices and settings, and matches
whatever is left as words. Some questions need more than words. "Is there
school tomorrow?" is answered by the district's closings, not by events
that contain "school". "Is there a game tonight?" means the school's games,
and says so when there are none.

A **search topic** reads one such kind of question. Three come with the
calendar, in `web/calendar/topics/`:

| Topic | File | Reads |
|---|---|---|
| `school-calendar` | `topics/school-calendar.js` | Closings, breaks, half days, exams, board meetings: "is there school tomorrow", "when is winter break", "days off", "when does school start again after Christmas". Settings `school_terms`, `breaks`. |
| `school-sports` | `topics/school-sports.js` | Games and meets: "girls basketball", "jv football this weekend", "is there a game tonight", "who do they play Friday", the school's team names. Setting `teams`. |
| `civic-meetings` | `topics/civic-meetings.js` | Meetings of the town's boards, councils and commissions: "next planning board meeting", "is there a village meeting tonight", "public hearing", "planning board agenda", the bodies' short names ("ZBA"). Leaves the school board to the school calendar. Setting `meeting_bodies`. |

What the school topics read is described in [Search](search.md#the-school-calendar),
and civic meetings in [Civic meetings](meetings.md#how-search-reads-meeting-questions).
This page explains how a topic plugs in, uses the two school topics as worked examples,
and walks through writing a small one: trash and recycling pickup days.

- [Switching a topic off](#switching-a-topic-off)
- [How a topic plugs in](#how-a-topic-plugs-in)
- [What a topic declares](#what-a-topic-declares)
- [The hooks](#the-hooks)
- [When a topic fails](#when-a-topic-fails)
- [The toolkit](#the-toolkit)
- [What stays in the core](#what-stays-in-the-core)
- [Worked example: the school calendar](#worked-example-the-school-calendar)
- [Worked example: school sports](#worked-example-school-sports)
- [Writing a topic: trash and recycling pickup](#writing-a-topic-trash-and-recycling-pickup)
- [Adding a topic to a site](#adding-a-topic-to-a-site)

## Switching a topic off

The setting `topics`, under `search` in `config/site.json`, lists the
topics that are on. Without it the shipped topics are on (the three above),
and only they. To keep the school calendar and switch school sports and
civic meetings off:

```json
"search": {
  "topics": ["school-calendar"]
}
```

`[]` switches all three off. The setting is the one switch, for the server and
the page alike: leave the script tags in `web/calendar/index.html` as they
are.

A topic that is off is exactly as if its file were not there, at any hour:
none of its hooks run, its words, synonyms, subjects and settings do not
count, and it takes no names (another topic may have a setting or a word
table of the same name). Its questions are read as ordinary words, ranked
as any words are. With school sports off, "boys basketball" is two words:
in the test calendar of `test/topics.test.cjs` that gives the boys'
basketball game first (it has both words), then the boys' hockey game (it
says "boys"), and not the girls' game; "is there a game tonight" looks for
"game" tonight. With the school calendar off, "winter break" is two words
and "is there school tomorrow" finds events that say "school" tomorrow. General language does not depend
on a topic: "music school" is one thing and "diving" stays a known word
whatever topics are on (see [What stays in the core](#what-stays-in-the-core)).

The server checks the list at start-up: a name with no topic is ignored
with a warning that also says which topics are now on and which are off,
and a setting of a topic that is off is ignored with a warning (`teams`
with school sports off); the page is not sent either. The list reaches the
page with the rest of the search settings, so the page and the server
(`GET search`) answer alike.

## How a topic plugs in

A topic is one JavaScript file, named after the topic (`trash-pickup.js`
holds the topic `trash-pickup`), that works both as a plain script in the
page and as a Node module. It defines one function, `define(core)`, which
gets the core's toolkit and returns the topic:

```js
"use strict";
(function (root) {
  function define(core) {
    // ... word tables and helpers, built from core ...
    return { name: "trash-pickup" /* declarations and hooks */ };
  }
  if (typeof module === "object" && module && module.exports && typeof require === "function") module.exports = define;
  else if (root.CalendarSearch) root.CalendarSearch.topic(define);
  else (root.CalendarSearchTopics = root.CalendarSearchTopics || []).push(define);
})(typeof globalThis === "object" ? globalThis : this);
```

Where topics come from:

- **The shipped topics**, `web/calendar/topics/`. In Node,
  `require("web/calendar/search.js")` loads every file there named like a
  topic (lower-case letters, digits and hyphens, then `.js`), in name order;
  dotfiles and other files are skipped. The page loads the same files as
  script tags after `search.js`. They are the topics on without the list
  (`school-calendar` and `school-sports`, named in `search.js` as
  `SHIPPED`; a test keeps that, the folder and the script tags in step).
- **A site's own topics**, `web/calendar/site-topics/` (ignored by git, as
  `collectors/plugins/` is for parsers). A file there is loaded only when
  the setting `topics` names it, and is on only for a site whose list names
  it: two sites served by one process never get each other's topics. The
  server loads it when it checks the settings, and tells the page to load
  the same files (`topic_files` in the search settings it sends), which
  `search.js` does once the page's own scripts have run. See
  [Adding a topic to a site](#adding-a-topic-to-a-site).
- **Code** can add one with `search.topic(define)` (Node) or
  `CalendarSearch.topic(define)` (page). Unless it has a shipped topic's
  name, it is on only for a site whose list names it, like a site's own.

A site's own topic with the name of a shipped one replaces it, wholly, for
each site whose list names that topic (an override needs the list): with
the file `site-topics/school-sports.js` and `"topics": ["school-calendar",
"school-sports"]`, the site's file is used; a site without the list keeps
the shipped topic. A topic added in code with the name of one already
there replaces it.

`topic()` reads what a topic declares once, into plain data, and checks
all of it before it changes anything. It refuses a topic with a clear
error (also kept in `search.problems()`): a missing or upper-case name,
something a topic cannot have, a hook that is not a function, data that is
not plain (a function where data belongs, a `BigInt`, a date, a loop, a
getter that throws, the key `__proto__`), a word table or a setting the
core has, or the setting names `topics` and `topic_files`. A refused topic
changes nothing. Changing the declared object afterwards changes nothing
either.

Two topics that are on for a site may not share a word table, a setting
or a subject: the one that runs later is off for that site, and
`problems()` says so (`off where school-sports is on: both have the word
table "game"`). A topic that is off takes no names, so a site's own
`my-sports` may have its own `teams` while school sports is off.

Topics run in their `order`, then by name, on the server and the page
alike. `search.topics()` lists the module's topics (the shipped ones and
any added in code) in that order; `search.topicsFor(settings)` the topics
that are on for a site's search settings, a site's own included.

A file that fails to load (a syntax error, a file that defines no topic, or
a topic not named after its file) is not added and is reported: the server
says so at start-up, the page in the console once and in `problems()`. A
missing `topics/` folder is reported the same way. A site file of a
shipped topic's name that fails to load leaves the shipped topic on, and
the warning says so. In the page, a topic script that runs before
`search.js` is added when `search.js` loads, and reported.

In the page, a site's topic files load side by side, and the page never
waits for them: the events are shown at once, and `CalendarSearch.ready`,
a promise, settles when every file is in or has failed, or after 3
seconds at most. The calendar reads the question on screen again then.
Each file that cannot be fetched, throws, does not add the topic it is
named after, or is not in after 3 seconds is said in `problems()` and the
console; one that comes in later is on from then.

## What a topic declares

| Field | What it is |
|---|---|
| `name` | Required. Lower case, letters, digits and hyphens: `school-sports`. The name used in the setting `topics`, and the file's name. |
| `order` | A number; default 100. Topics run in this order, then by name (the school calendar is 10, school sports 20, civic meetings 30). When two topics decide the same thing, the later one wins. |
| `words` | The topic's word tables, by key, as plain data. Their words count as known words, so spelling corrections leave them alone. A shipped topic's tables appear in `search.words`; `search.wordsFor(settings)` gives those of the topics on for a site's list. A key the core has is refused. |
| `synonyms` | Groups of words that mean the same, like the setting `synonyms`: `[["trash", "garbage", "refuse"]]`. Added after the built-in groups, before the site's. |
| `settings` | The topic's own settings under `search`, with their defaults, as plain data: `{ "teams": [] }`. A shipped topic's settings appear in `search.DEFAULTS`, and `search.defaultsFor(settings)` gives those of the topics on for a site's list: after the core's own and before `scoring`, which stays last. |
| `subjects` | What a question can be about as a whole, by key: `{ "school-closed": { label, match(p) } }`. A part read from the question with `kind: "subject"` and that `value` puts the key in the reading's `subjects`; the core then ranks events by `match(p)`, which returns `{ w, where, via }` for an event that has it (`w` from 0 to 1, `where` such as `"title"`, `via` the words shown in `why`) or `null`. |

A topic has these fields and the hooks below, nothing else.

## The hooks

A topic gives only the hooks it needs, and they run only while the topic
is on. Every hook named with `my` gets, as its last argument, what the
topic's `compile` returned for the site's settings (an object). A topic
keeps its own values on the objects it is handed (`p`, `v`, `c`, `x`)
under names of its own.

**Settings and events**

| Hook | When | What it does |
|---|---|---|
| `compile(v)` | Once per settings object | Works out what the topic needs from the cleaned settings `v` (patterns, tables). Returns `my`. |
| `clean(name, value)` | When the site gives one of the topic's settings | Returns the value to use. To refuse a value, return the default. `undefined` means no opinion: a value of the same kind as the default (text, number, list, object) is then used as it is, anything else gives the default. |
| `prep(p)` | Once per event, after the core worked it out | May add to the event's working copy `p` (school sports: a game with no end time runs two hours). |
| `scan(v, list)` | Once per events list | Keeps on `v` what the topic needs from all the events (`list`: their working copies). The school calendar keeps every closing day, school sports the last game and the sports played. A question reads it as `c.vocab`. |

The working copy `p` of one event has `ev` (the event itself), `ok` (false
when its date cannot be read: nothing else is set then), `d0` and `d1`
(its first and last day), `s` and `e` (its start and end moment, `e`
exclusive; absent for an all-day event, which has `untimed: true`), `tt`,
`tg`, `to` and `tl` (the stemmed words of the title, tags, organizer and
source, and place), `desc` (the description, lower case), `all` (every
field in one lower-case text), `cost` (`{ kind: "free" | "priced" |
"unknown", ... }`), `setting` and `key` (title and place, which group the
dates of a repeating event). A timed event with no end time is taken to
last an hour; a topic's `prep` may change `p.e`. The working copies, and
`v`, are kept per set of topics that are on, so what a topic adds is never
seen with it off.

**Reading a question.** The core reads the question's words left to right
with phrase patterns, each taking the words it matches. A topic reads with
the same tool, `core.R(c, pattern, fn)` (see [The toolkit](#the-toolkit)).
Who reads first matters, so there are four places to read:

| Hook | When | Used by |
|---|---|---|
| `first(c, my)` | Before anything else; every word is free | School sports: a sport, a level, boys or girls, home or away, a team name |
| `early(c, my)` | Before the core's "no ...", prices, people and dates | School calendar: "is there school", "days off", "no school", "back to school after ..." |
| `dates(c, my)` | Among the dates, after "over the holidays" | School calendar: "winter break", "over break" |
| `late(c, my)` | After the core; what is left are words | School sports: a team name alone, "jv this weekend"; school calendar: its terms' words are its own (`keep`) |

`c` has `T` (the question's words, each `{ t, s, e, w, used }`: the word in
lower case, its place in the question text, its place in the text `R`
matches over, and `true` once a reader took it; a reader may set `keep:
true` on a word it leaves as a word but that is its own, so the core never
ignores it as an everyday word: the school calendar keeps "days" in "half
days" and "last day"), `parts` (what was read so
far), `text`, `today` (a day number), `nowAbs` (now, a moment), `vocab`
(what `scan` kept) and `S` (the compiled settings).

Then the reading is put together:

| Hook | What it does |
|---|---|
| `about(q, x, my)` | Returns `true` when the question is about the topic, and adds the topic's own fields to the reading `q` (`q.school`, `q.sports`). `x` has `c`, `parts` (what was read) and `words` (the words left over, with the words of any tag named, in the question's order, as one text). When any topic says `true`, "next" means soonest first. |
| `reading(q, x, my)` | The topic's answer to the reading: a window (`q.when`), a note (`q.note`), `q.ended`. |
| | A topic may also offer a second reading of the whole question: `q.other_reading` (the topic's name) asks `read()` to read the question again with `x.c.reading` set to that name; the topic then reads it its other way and sets `q.both = { label, word }`. When both readings have full answers, the first gets `q.also` (the second reading) and `run()` merges the two answers; the chip of `word` is labelled "`<its label>` or `<label>`". Only one reading with answers: that one is the reading. |
| `settle(q, x, my)` | Last. `x.listed = { end, name }` asks the core to look through what is listed when no date was asked: up to day `end` (at most a year), labelled "`name`, to `date`". With `from` (a day number after today), from that day: school sports' last games, `{ from: end, end, name: "the last games listed" }`, labelled "`name`, `date`". |

**Finding answers.** `x` has `q` (the reading), `list` (the events' working
copies), `base` (the view searched: `base.when` lists the windows asked,
each with `f` and `t`, its first and last day, and `s` and `e`, moments),
`go(view)` (searches again with another view, such as `{ ...x.base, when:
[...] }`, and returns an answer), `r` (the answer so far), `note` and
`fixed`. An answer `r` is always `{ groups, total, matched, leftOut,
leftNear, when, missing, notices }`: `groups` are the results in order, each `{
lead, items, score }` with `lead` the date shown and `items` every date of
that event (each with `e`, the event, `p` and `day`); `total` the number of
groups; `matched` the events that matched; `leftOut` and `leftNear` the
answers left out for having no price listed and for being in a nearby town;
`when` the windows; `missing` the telling words no event in the window has;
`notices` is `true` when a question for things to do found only notices
(closings, opening hours) in the window and left them out.

`read()`, given the events, also runs the question itself (to offer other
days as the reading's `alternative`, and to see which reading of an
ambiguous question holds answers), so these hooks may be called more than
once for one question: they should have no side effects beyond the objects
they are handed.

| Hook | What it does |
|---|---|
| `quiet(my)` | A list of words that never count as telling words (school sports: the team names, which name the school as "school" does). |
| `fit(p, q, my)` | How one event fits the question: `false` leaves it out; `{ lower, alike }` ranks it (`lower: true`: after the events that surely fit; `alike: true`: a look-alike from another source, shown after the topic's own entries when there are some; `alike: false`: one of the topic's own entries); `undefined`: no say. The last topic that answers decides. |
| `answer(x, my)` | After the first answer is found. May replace it (`x.r`, another answer), say why (`x.note`, a sentence), or set `x.fixed` so the answer is kept as it is (an empty answer to a question only about people is not filled with events that state no ages). The dates are never widened. |
| `final(x, my)` | Last, before the note. May replace `x.r`. |
| `empty(x, my)` | When nothing is found: the note to show (a sentence, or `null` for none), or `undefined` for no say. The last topic that gives one wins. `x.r` is then an answer with nothing in it. |

## When a topic fails

A hook that throws counts as if the topic had no such hook for that call:
what it changed on the objects it was handed is put back, and `read()` and
`run()` answer as usual. What is put back: for the reading hooks, `c`, its
words `c.T` and parts `c.parts`; for `about`, `reading` and `settle`, the
reading `q` (its fields and the lists and objects in them), `x`, `x.parts`
and `x.c` with its words and parts; for `answer` and `final`, `x`, the
answer `x.r`, `x.base`, `x.list` and the reading `x.q`; for `prep` and
`scan`, the `p` or `v` handed. (`c.S`, `c.vocab` and `my` are shared: a
hook only reads them.) A `match(p)` that throws matches nothing; a
`compile` that throws or returns something other than an object gives `my`
as `{}`; a `clean` that throws, or returns something that is not plain
data, leaves the default.

What a hook leaves is checked before it is taken, so a topic cannot hand
the core something it would trip over later: the reading's own fields keep
their kind (lists stay lists, objects stay objects, words stay text, as
`q.exclude.words` a list of words, `q.exclude.places` of kinds of place), each part read has its words and what
its kind needs (a `when` part a window with numbers, a `subject` part a
value), the words `c.T` stay words, `x.listed` is `{ end, name }` (and a
day `from`, when given), and
after `answer` and `final`, `x.r` is an answer, `x.base` a view and the
reading still right. A hook that leaves something wrong counts as failed:
it is undone and `problems()` says what (`left q.exclude in a wrong shape;
what it changed was put back`).

Should `read()` or `run()` still fail with topics on (say a `prep` that
broke what the core worked out of an event), it is done once more with no
topic on, and `problems()` names the topics that were on. If that fails
too, the error is the core's own: `problems()` is left as it was and the
error reaches the caller.

Each failure is kept once, with how often it happened, in
`search.problems()` (`CalendarSearch.problems()` in the page): `[{ topic,
hook, message, count }]`, at most 50. Nothing is written per event or per
question. Where to look:

- **The server** prints each new failure once to its log (standard error;
  `journalctl -u <service>` under systemd), as `Search topic school-sports,
  settle: ...`, and a site topic file that cannot be loaded as a `Site
  config: search.topics: ...` warning at start-up. Start-up warnings print
  once, though the server reads its settings twice as it starts.
- **The page** says a topic file that cannot be loaded in the browser's
  console once; everything is in `CalendarSearch.problems()` there.
- **Your own code** can be handed each failure once with
  `search.reportProblems(fn)`: `fn({ topic, hook, message, count })` for
  those kept so far, then for each new one (the server does this).

## The toolkit

`define(core)` gets the core's own helpers, so a topic reads and dates
things exactly as the core does. Days are whole numbers (days since
1970-01-01) and moments are minutes since then, both on the site's wall
clock.

- Word tables `EN` and `STOP`; `DAY` (minutes in a day). They are the
  core's own and read-only: `EN` is frozen (a change throws), and `STOP` (a
  set) must not be changed either.
- Text: `str(x)` (a string, `""` for anything else), `isObj`, `cap`, `esc`
  (escape for a pattern), `phrase(src)` (a pattern over words, as `R` uses;
  the last 2,000 are kept for reuse),
  `tokenize`, `stem`, `wordsIn(text)` (its lower-case words).
- Dates: `dayNum("2026-12-01")`, `dateOf(day)`, `ymd(day)` (`[year, month,
  day]`), `wday(day)` (0 is Sunday), `fmt(day)` ("Tue Dec 1"), `span(from,
  to)`, `stamp(moment)`, `holidayRule(text)` (a rule such as `"first monday
  of november +1"` as a function of the year, or `null`), `monOf`, `wall`,
  `mins("19:30")`, and the patterns `WD`, `MON_RE`, `MON_SHORT`.
- `R(c, pattern, fn, guard)` reads: `pattern` is a pattern over the
  question's lower-case words, as one text with one space between words
  (`"(?:trash|garbage) day"`; a hyphen is its own word). For each match over
  words no reader took yet, `fn(m, toks)` gets the match and its words, and
  returns a part (an object with a `kind`; it is added to `c.parts` with
  `toks`), `null` (the words are taken, no part) or `false` (they are left).
  With `guard`, a match never starts right after a hyphen.
- `win(c, from, to, s)` is a window from day `from` to day `to`, starting
  at moment `s` (default: the start of `from`); a window under way starts
  now. It returns `{ from, to, s, e, s0, shown }` (`e` the moment it ends,
  exclusive; `shown` the first day to show).
- `when(w, label, extra)` is the date part for window `w`, to return from a
  reader: `{ kind: "when", win: w, name, label, ...extra }`, labelled
  "`label`, `Tue Dec 1 – Fri Jan 1`" (and ", from `extra.src`").
- `prep(event)` is an event's working copy `p`; `statusOf(event)` is
  `scheduled`, `canceled` or `postponed`.
- `report(name, message)` keeps a note for the site's owner in
  `problems()` (hook `note`), once and counted, as failures are: something
  the topic will not do with this site's events, not an error (the civic
  meetings topic: "The events name 74 boards; the 60 with the most meetings
  are found by name").

The full list, with each hook, is also the comment at the top of the
topics section of `web/calendar/search.js`.

## What stays in the core

The core keeps everything any question can use: dates, windows and their
widening, who an event is for, prices, settings (indoors, online), word
matching and synonyms, spelling corrections, ranking, the two tiers, and
the rule that a telling word found in no event means no full answer.

Some rules that touch schools stay in the core because they are general
language, people or ranking, so switching a topic off never makes an
ordinary question worse:

- "music school", "dance school" and the like are one thing ("music" carries
  them), not any school event. The words are `EN.otherSchools`.
- The synonym groups school board / board of education / BOE, PTA / PTSA /
  PTO, half day / early dismissal, last day / final day, midterms / midyear
  exams are built-in synonyms.
- Spelling corrections know sport names, levels and other ordinary words
  ("diving", "lacrosse", "varsity", "dismissal") whatever topics are on, so
  "diving lessons" is never corrected to "driving lessons".
- "Sunday school" is not a Sunday.
- "senior night", "senior prom": "senior" before such a word is not the
  older-adults group (who an event is for).
- "at the high school", "at the middle school": a place, not an age group.
- On a question with no words, notices rank in the lower tier: titles that
  say closed, no school, office hours, and so on, and school-calendar
  entries (category `schools`) whose title ends in "school".
- "Canceled" or "postponed" in a title marks any event, not only games.
- The order of the settings in a reading lists `teams`, `school_terms` and
  `breaks` where they always were, so the reading's text is unchanged. A
  site's own topic's settings come after the core's and before `scoring`.
- The server's site check (`server/calendar/site.js`) checks `teams`,
  `school_terms` and `breaks` by their own rules, while their topic is on;
  any other topic's setting is checked against its default's kind, and the
  topic's `clean` does the rest.

## Worked example: the school calendar

`web/calendar/topics/school-calendar.js`, order 10.

- **words**: `schoolTerms` (half day, exams, BOE, PTA, ...).
- **settings**: `school_terms` and `breaks`; `clean` keeps only the breaks
  written as text.
- **subjects**: `school-closed`, which an event has when it is in category
  `schools` and its title says it is a day off.
- **compile** builds the school-terms pattern (with the site's own terms)
  and the breaks by name.
- **scan** collects every closing day the events list, and the last school
  entry.
- **early** reads "is there school tomorrow" (a subject, marked as a check),
  "when does school start again", "days off", "no school".
- **dates** reads "winter break" (the run of closings in that season, else
  the setting `breaks`; "the dates of", "week" and "days" with it name the
  break), "over break", and "the day before winter break", "the last day
  before Christmas vacation": the day before the break's first day (the
  last weekday for "last day"), said plainly ("Wed Dec 23 is a school day
  (no closing is listed); winter break starts Thu Dec 24"); with "is there
  school" only that day is checked.
- **late** marks the words of its terms `keep` ("half days", "last day"),
  so the core never ignores them as everyday words.
- **about** says the question is about the school calendar when it named
  closings, a break alone, or a school term; it sets `q.school`.
- **reading** sets `q.closings` (the answers are closings), and for "when
  does school start again" the window and note of that break ("School
  closings end Fri Jan 1; school is back Mon Jan 4."). Days off or a break
  beside other parts ("things to do with kids on a day off school") make
  the closing days the window and set `q.break_window`: the closings are
  then no answer, the events on those days are.
- **settle** sets `q.check` (one day asked about closings) and the listed
  window "school year".
- **fit** leaves the closings out when `q.break_window` is set, and puts
  look-alikes from other sources after the school's entries.
- **answer** keeps a check from being widened; **final** answers a day
  inside a break with that break, and groups closings into runs of days;
  **empty** says "No school closing is listed for Tue Dec 1." or "Sat Dec 5
  is a weekend."

## Worked example: school sports

`web/calendar/topics/school-sports.js`, order 20, after the school
calendar: a question about both looks through the season and ranks as a
sports question.

- **words**: the sports, levels, boys or girls, game and schedule words,
  "who do they play".
- **settings**: `teams`.
- **subjects**: `school-sports` (an event that is a school game) and
  `game-title` (any event with "game", "match" or "meet" in its title).
- **prep**: a game with no end time runs about two hours.
- **scan**: the last listed game, the days with games (`gameDays`), and
  which sports the games are of.
- **first** reads the sports words, but only when the question is about
  sports: a sport, or a team name, level or home/away beside one; a season
  beside sports words ("winter sports", "sports in the spring"), and the
  last games ("the last games of the year", "the final home game") when
  games are listed.
- **late** reads a team name alone ("rams tonight"), and gives back "game"
  when other words are left ("chess game"). A word that is both a town the
  school plays and a word for games' places ("lakeside games") is read both
  ways: the first reading keeps the words, and `about` sets
  `q.other_reading = "school-sports"`; read again as the school's games,
  `q.both` names "school games" (see `reading` above).
- **about** builds `q.sports`; for "is there a game tonight" it adds the
  subjects and sets `q.any`.
- **settle** asks for the listed window "the season"; for "the last game
  this season", "the final home game", the last day with games, from
  that day (`x.listed.from`).
- **quiet** keeps team names from counting as telling words.
- **fit** leaves out games of another level, boys or girls, or home or
  away, and for a season asked ("winter sports") games of another season:
  a sport of one season in US school athletics (basketball, hockey,
  wrestling in winter; football, soccer, volleyball in fall; lacrosse,
  baseball, softball in spring, and a few more) by that season, a sport of
  two (track, swimming, tennis, cheerleading) by the month. It ranks games
  that do not say lower, and marks other events as look-alikes.
- **answer**, for the last games of a time asked ("the
last games in march", "the last home game in march"), keeps the games of the last
  day with games in that window, and nothing else. For "is there a game
  tonight" with no game then, it empties the
  answer and says so, naming the next game day: "No games are listed for
  Mon Nov 30. The next is Tue Dec 1." Games on other days are not listed;
  they are offered as the reading's `alternative`.

## Writing a topic: trash and recycling pickup

The finished file is `examples/search-topic/trash-pickup.js`, and
`test/topics.test.cjs` runs it. It answers "when is trash pickup", "is
there recycling pickup tomorrow", "garbage day" and "bulk pickup this week"
from the town's pickup entries ("Trash Pickup - North Route", "Recycling
Collection - South Route"). When none is listed for the day asked it says
so, with the weekly day from a new setting.

**1. Words.** The kinds of pickup and the words for each, as patterns over
lower-case words (a hyphen is its own word: "pick - up"):

```js
const W = {
  pickupKinds: [
    ["trash", "trash|garbage|refuse|rubbish"],
    ["recycling", "recycling|recyclables?"],
    ["bulk", "bulk(?: items?)?|large items?"],
    ["yard waste", "yard waste|leaf|leaves|brush"],
  ],
  pickupWords: "pick ?ups?|pick - ups?|collections?|days?|schedule",
};
```

Returned as `words: W`, they are known words: spelling corrections leave
"recyclables" alone even when no event uses it.

**2. Which events belong to it.** An entry whose title names a kind and a
pickup word. Each kind is a subject, so the core can rank events by it:

```js
subjects: {
  "pickup-trash": {
    label: "trash pickup",
    match(p) {
      const k = pickupIn(str(p.ev.title));
      return k && k[0] === "trash" ? { w: 1, where: "title", via: "trash pickup" } : null;
    },
  },
  // ... one per kind (the file builds them from W)
},
```

**3. Recognising the question.** In `early`, before the core reads "day" or
"schedule" as anything else, a pattern takes "trash pickup", "garbage day",
"recycling collection" and returns a subject part. The extra field
`pickup` tells the topic's later hooks which kind was asked:

```js
early(c) {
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
```

Everything else in the question is the core's: "tomorrow", "this week",
"on Dec 2", "next week" all work without the topic doing anything.

**4. Its setting.** The weekly pickup days, for the note. The default goes
in `settings`; `clean` keeps only known kinds and real weekdays (to refuse
a value it returns the default, `{}`); `compile` hands them to the other
hooks as `my`:

```js
settings: { pickup_days: {} },
clean(name, value) { /* {"trash": "Tuesday", "paper": "x"} -> {"trash": "tuesday"} */ },
compile(v) {
  return { days: isObj(v.pickup_days) ? v.pickup_days : {} };
},
```

**5. With no date asked.** "When is trash pickup" should look through the
whole listed schedule, not the default 90 days. `scan` finds the last
pickup listed; `settle` asks for that window:

```js
scan(v, list) {
  v.pickupEnd = -Infinity;
  for (const p of list) if (pickupIn(str(p.ev.title))) v.pickupEnd = Math.max(v.pickupEnd, p.d1);
},
settle(q, x) {
  if (q.pickup) x.listed = { end: x.c.vocab ? x.c.vocab.pickupEnd : -Infinity, name: "the pickup schedule" };
},
```

**6. Its answer and note.** A day asked about is about that day (the
search never looks at other days for an answer; `x.fixed` keeps the answer
as it is). When nothing is found, the topic says so:

```js
answer(x) {
  if (x.q.pickup && x.q.dated) x.fixed = true;
},
empty(x, my) {
  const kind = x.q.pickup, w = x.base.when[0];
  if (!kind || !w) return undefined;
  const day = my.days[kind];
  return `No ${kind} pickup is listed for ${w.f === w.t ? fmt(w.f) : span(w.f, w.t)}.` +
    (day ? ` ${cap(kind)} is picked up on ${cap(day)}s.` : "");
},
```

With `"pickup_days": {"recycling": "friday"}`, "is there recycling pickup
tomorrow" asked on a Monday with nothing listed for Tuesday answers "No
recycling pickup is listed for Tue Dec 1. Recycling is picked up on
Fridays." With the topic switched off, the same question searches the words
"recycling pickup" on Tuesday, as any search does: "No event mentions
“recycling” on Tue Dec 1.", with the trash pickup that day as a possible
match.

**7. Test it.** Load it into a copy of the module and ask questions; compare
small values (ids, notes), never whole events. `run` takes the reading,
which carries the time, time zone and settings:

```js
const search = require("./web/calendar/search.js");
search.topic(require("./examples/search-topic/trash-pickup.js"));
// On where the list names it, like a site's own topic:
const settings = { topics: ["school-calendar", "school-sports", "trash-pickup"], pickup_days: { trash: "tuesday" } };
const q = search.read("garbage day", { now, timezone, settings, events });
const r = search.run(q, events);
```

`test/topics.test.cjs` does this, and also loads the file into a bare
`vm` context after `search.js`, the way the page loads it. Check
`search.problems()` too: it is empty when no hook failed.

## Adding a topic to a site

A site's own topics live in `web/calendar/site-topics/`, which git
ignores (except its README), so the checkout stays clean and updates do not
touch them. One list in the site settings loads them on the server and the
page alike. No tracked file changes.

1. Copy the file into `web/calendar/site-topics/`, named after its topic:
   ```sh
   cp examples/search-topic/trash-pickup.js web/calendar/site-topics/trash-pickup.js
   ```
2. In `config/site.json`, under `search`, list every topic that is on, the
   shipped ones you keep and yours, and add your topic's settings:
   ```json
   "search": {
     "topics": ["school-calendar", "school-sports", "trash-pickup"],
     "pickup_days": { "trash": "tuesday", "recycling": "friday" }
   }
   ```
3. Restart the server. It loads the topic, checks its settings (each must
   have the same kind of value as its default; the topic's `clean` does
   the rest) and warns about anything wrong. The page gets the file's name
   with the settings and loads it from `/calendar/assets/site-topics/`
   once its own scripts have run (the events never wait for it).
4. Run the tests: `npm test` passes with your topic in place. To try your
   topic's questions, ask the server (`GET
   /public/calendar/search?q=garbage+day`) or the page, with the topic in
   the list and without it.

To switch your topic off, take it out of the list; the file can stay. Your
topic is on only for a site whose list names it: a site without the list
has the shipped topics, and only those. A file in `site-topics/` with the
name of a shipped topic replaces that topic for a site whose list names it
(an override needs the list); if the file cannot be loaded, the shipped
topic stays on and the server says so.

Words that only your town uses (street names, route names, a program's
name) belong in the settings, not in the topic file.
