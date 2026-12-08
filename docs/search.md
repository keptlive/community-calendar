# Search

People type questions, not keywords. The search box reads a question such
as "free things to do Saturday morning" or "storytime for my 3 year old next
Tuesday" and finds the events that answer it.

The same code runs in the page (as you type) and on the server
(`GET search`, see [HTTP API](api.md#get-searchq)). It is
`web/calendar/search.js`, with no dependencies, plus two search topics in
`web/calendar/topics/`: the school calendar and school sports. A topic
reads one kind of question that needs more than words; a site can switch
one off (setting `topics`) or add its own. See
[Search topics](search-topics.md). It reads English.

- [What people can type](#what-people-can-type)
- [House rules for dates](#house-rules-for-dates)
- [The school calendar](#the-school-calendar)
- [How the reading is shown](#how-the-reading-is-shown)
- [Settings](#settings)
- [Words only your town uses](#words-only-your-town-uses)
- [How matching and ranking work](#how-matching-and-ranking-work)
- [What it does not do](#what-it-does-not-do)
- [Using it from code](#using-it-from-code)
- [Search topics](search-topics.md): the school calendar and school sports as topics, and writing your own

## What people can type

Any mix of the parts below, in any order. Whatever is left over is matched
as words.

**When**

| Type | Examples |
|---|---|
| Days | today, tonight, tomorrow, tomorrow night, the day after tomorrow, this morning |
| Weekends and weeks | this weekend, next weekend, this week, next week, the coming week |
| Months and years | this month, next month, in December, next March; this year (to December 31), next year ("concerts this year" is not about New Year's Day) |
| Weekdays | Tuesday, this Tuesday, next Tuesday, Saturday night; short forms mon, tue, tues, wed, weds, thu, thur, thurs, fri, sat, sun (with or without a full stop). "Sunday school" and "Saturday school" are not days. |
| Every week | Tuesdays, every Tuesday, on weekends, on a weekend, any weekend, weekdays, on a weekday morning, weeknights |
| Short forms | wknd, wkend, w/e (weekend); wk, wks (week: "this wk"); tmrw, tmw, tmrow, tom (tomorrow; "tom" only alone or before a time of day) |
| Between named days | the week between Christmas and New Year's (the days in between; the whole stretch is offered), from Christmas to New Year's |
| Seasons | over the holidays, during the holidays, holiday week (setting `holiday_season`); winter break, February break, spring break, "<month> break" (the school calendar's closings, else setting `breaks`) |
| Dates | Dec 5, December 5th, 5 December, 12/5, 12/5/2027, 2026-12-05, the 5th |
| Ranges | Dec 5 to 12, Dec 28 to Jan 3, between Dec 5 and Dec 12, Friday to Sunday, between Friday and Sunday, mon-fri |
| Open-ended | before Christmas, until Friday, by Friday Dec 11, through Sunday, after Dec 5, after Thanksgiving, from Dec 5, starting Dec 5, since Dec 5, before the weekend |
| A week beside a day | the week after Christmas, the week before Thanksgiving: the seven days after (or before) the day |
| The week of a day | the week of December 21, week of Christmas: the site's week that holds the day, Monday to Sunday (setting `week_starts`); "week of" is never a subject |
| Parts of a month | early February (the 1st to the 10th), mid January or the middle of January (11th to 20th), late December (21st to the end), the end of December (its last seven days), the beginning or start of March (1st to 10th); the same of this month or the next ("the end of the month", "early next month"); the first, second, third, fourth or last week of a month ("the first week of December": the seven days from the 1st) |
| A month's weekends | the first, second, third, fourth, fifth or last weekend of March (that Saturday and Sunday, with Friday evening as the site's weekends go) |
| Either | tomorrow or Saturday, Friday and Saturday |
| Several dates | Dec 28 29 30, Jan 9 or 10, Thursday or Friday night: each of the days. A weekday beside a date that is not its weekday is left aside, and the note says so ("Jan 16 Friday": "Jan 16 is a Saturday; “friday” is left aside."). A wider date with a narrower one inside it ("in December next week") is the narrower one. "12 noon" and "12 midnight" are times. |
| Spans | next 7 days, next two weeks, the next few days, next several days, next 3 months |
| From now | two weeks from now, a week from today, in two weeks |
| Holidays | Thanksgiving, Christmas Eve, New Year's Eve, July 4th, Halloween, Easter, Memorial Day weekend, Labor Day weekend, the day after Thanksgiving, the day before Easter; spellings people use (hanuka, hanukah, chanukah, kwanza, new years, valentines, st pattys, mlk); a holiday's week ("christmas week": the site's week that holds it). Dates written out win over a holiday beside them ("christmas week, december 22 or 23": those two days). A date that does not exist is its month, said so ("feb 30": all of February, "There is no February 30"). |
| Time of day | morning, afternoon, evening, night (5 pm on), late night, lunchtime, after school, after work, after 6 pm, before noon, from 2 to 4, between 10 and 12. An hour with no am or pm is read as people mean it for events, never as a reading that holds nearly every event: after "after" or "from" it is the afternoon or evening ("after 8", "after 9": the evening; after 8 in the morning would be nearly the whole day); after "before" or "around", 8 to 11 is the morning, 12 noon and 1 to 7 the afternoon or evening ("saturday before 11"). After "at" it is read by what the events asked for do: "trivia at 7" is 7 pm when the trivia nights start in the evening, "storytime at 10" 10 am; when both or neither, 6 to 11 is the evening; the label says which ("at 7 pm") and the other is offered as the `alternative`. "10am" and "10 am" are times without a word before them ("yoga 10am"). A range takes the reading that keeps it in order ("from 2 to 4": 2 to 4 pm; "from 7 to 9": 7 to 9 pm; "from 11 to 2 pm": 11 am to 2 pm). A number is a time only when the words around it say so: after a word for a group it is an age ("kids from 3 to 5"), before another word that is not of a date or time it is an address or a count ("events at 12 main st", "at 3 elm st", "after 5 years").; daytime, during the day (6 am to 5 pm); at 8 pm (events that start then, from 7:45 to 8:30), around 8 pm (7:30 to 9). A time of day and an hour together hold both: "early morning before 8:30am" is 6 to 8:30 am, "tonight after 8" is 8 pm to midnight; with "or" either. |

**Who it is for**

| Type | Examples |
|---|---|
| Groups | toddlers, preschoolers, kids, children, teens, adults, grown-ups, seniors, senior citizens, older people, families, with the kids. A school's seniors are not older adults: senior night, senior prom, senior class, senior trip, senior portraits, senior awards. People in the shared vocabulary: grandma, grandpa, a person's stated age ("my uncle who is 79": older adults); the grandkids (families and kids); my little one; my second grader, a 3rd grader, my kindergartener (by grade); high school kids (teens); college students, date night, just grown-ups (adults; "date night" is an evening too). A group after "without the" or "except my" is left out. "Senior" before such a word is read with it as one thing, never as "senior" alone; "seniors night out" is older adults. "High school" or "middle school" after at, near, to or from is a place, not teens or tweens ("recital at the high school"), and so is one followed by a room of the
school ("middle school gym", "high school pool"); after a name it is that school's name ("Pine Hollow Middle School", "Riverton High School play"): the name is searched and the words "middle school" say nothing more. |
| Exact ages | my 3 year old, for a 7-year-old, my 4 and 7 year olds, ages 6 to 10, kids from 3 to 5, children between 2 and 4, kids under 5, 12 and up, 3 to 6 year olds, preschool activities (3 to 5). For a range of ages or preschoolers, events whose ages in years fit closely come before those whose range only touches them or spans many years ("programs for 3 to 6 year olds": a preschool storytime for 3 to 6 before a babytime from birth to 4); for one age, every event for it alike, soonest first. |
| Without children | no kids, adults only, kid-free, 21+ |
| Parents | moms, mothers, dads, fathers, new parents: families ("mom groups", "parent groups": support groups for families). In events, a title that names them ("New Moms Support Group") is for families. |
| Not people | a group word that begins a thing's name is the thing: adult coloring, adult education, adult swim, kids menu, senior prom, senior center (`search.words.groupThings`), and a group word with the next word that close an event's title or a part of it ("Senior Night:"). "Kids art" is still art for kids. |

**Subjects read as a whole**

| Type | Examples |
|---|---|
| School closings | no school, no school days in December, schools closed, day off school, school holidays, days off, next day off, when is school closed |
| Is there school | is there school tomorrow, is school open Friday, is school closed on Presidents Day, no school Dec 24, no school next week, is there school the day after Thanksgiving, is there school the day before winter break (that day is checked); "school" right before a day or date ("school saturday jan 9", "school on monday", "school next week"), unless another kind of school comes before it ("dance school this weekend") |
| School breaks | when is winter break, how long is winter break, February break, mid-winter recess, presidents week, spring break, Thanksgiving break, when does school start again after Christmas, when do we go back to school, which day does school start after New Year's (the closing run, and the day school is back), the dates of spring break, February break week, spring break this year (the coming one, not this year's window), the last school day before winter break (that day: a school day, said so, with the break after it) |
| Open or closed | will anything be open on Thanksgiving, what's closed tomorrow, what will be open on Christmas Eve: the closing notices and opening hours that day are the answer and come first (opening hours first when "open" is asked, closings when "closed"); "open house", "open mic", "open play" and the like are events, not this question |
| School terms | half day, early dismissal, early release, recess, conferences, report cards, exams, finals, midterms, testing, PSAT, SAT, picture day, first or last day, graduation, prom, homecoming, open house, back to school night, snow day, superintendent's conference day, staff or professional development day, BOE, school board, board of education, PTA, PTO, PTSA; and the district's own words (setting `school_terms`) |
| School sports | girls basketball, high school basketball, varsity soccer schedule, jv football, modified lacrosse, varsity sports, track meet, swim meet, wrestling, home games this week, away games Saturday, next home game, who do they play Friday, girls bball away (bball, hoops: basketball), the last games of the year, the final home game (the last ones listed, from their day), winter sports, spring sports (a season's games: a sport of one season by that season, football in December being fall's; track, swimming, tennis and cheerleading by the month), and the school's team names (setting `teams`): rams game tonight, when do the rams play. "D&D" and other names with an ampersand are one thing, never school games |
| Holidays as a subject | Christmas concert, christmas tree lighting, Halloween party, holiday market |

**Tags of the shared vocabulary**

| Type | Examples |
|---|---|
| A topic by its own name | music, storytime or story time, sports, dance or dancing, talks or a talk, support groups, food. A narrower word ("jazz", "christmas"), a phrase that is one thing ("live music", "dance school", "board games") or another word for it ("concerts", "lectures") stays words. See [Tags in questions](#tags-in-questions). |
| A facet | online, virtual; outdoors; indoors; drop-in; sign-up required; sign-up opens soon ("registration isn't open yet", "registration opens soon"); paid ("costs money", "not free", "ticketed", "cover charge") |
| A site's own tags | the words of the site's `tags` setting ([Descriptions and tags](descriptions.md#tags-and-the-shared-vocabulary)) |

**Price, setting, registration**

| Type | Examples |
|---|---|
| Price | free, no cost, costs nothing, won't cost us, under $20, less than 15 dollars, cheap, inexpensive, low cost, on a budget; a price named ("events that cost 30 dollars", "$30", "40 bucks", "5 dollar classes", "five dollars", "ten bucks", "twenty dollars": numbers one to nineteen and the tens to ninety written out; the events that list it); paid, costs money, that cost money, the ones you have to pay for, not free, ticketed, with an admission fee (not "paid parking"), also with a most ("paid plays under $20"). The longer reading wins: "that cost nothing", "costs nothing" and "cost us nothing" are free, never "that cost". Free and paid read from words side by side are not both applied: the one whose words come first holds and the other is named as ignored ("free admission fee": free, ignoring “admission fee”). A question whether something is free or needs a sign-up ("is chess club free or do i have to sign up") asks for the thing; the price and the sign-up are shown with it (`facts`), not used to leave events out. "An inexpensive date night" is cheap, in the evening, for adults. Free time is not a price ("an hour free", "when we're free"). |
| Setting | indoors, rainy day, outdoors, outside, online, virtual, on Zoom, in person, hybrid (only events that are both: setting `hybrid` or the vocabulary's tag; an online-only event is not one) |
| Registration | drop-in, drop in, walk-in, no registration needed, sign up not needed; sign-up required, sign up, signup, registration required, register in advance, sign up ahead of time, rsvp needed, reserve a seat, book a seat, sign up in advance, "things I have to sign up for"; sign-up closed (are sign-ups full, registration has closed); can we just walk in (drop-in). "Walk in" that leads to a place or a thing to walk in is a walk, not drop-in: what follows decides, by a rule and not a list: a small word ("walk in the park", "walk in the woods"), a word of the events' own places, from their locations ("walk in Lakeside"), a word the shared vocabulary reads as a kind of place, or an outdoor word ("walk in forest"). "Walk-in" with a hyphen, or "walk in" before anything else ("walk in clinic", "walk in hours"), is drop-in. "Do I need to sign up for chess?" asks about chess. |

**Leaving things out:** not trivia, without music, no karaoke, except
Sundays, not on weekends, not outdoors, not online. What is left out runs
to the next small word, date or time word, filler word, "and" or "or", up
to four words: "trivia but not blue heron lodge" leaves out the Blue
Heron Lodge whole, and none of its words is asked for. Also a list
("except karaoke and pubs", "no sports or board games"), a phrase that is one thing ("not open mic"), a tag ("not
sports": every event that carries the tag), and a word with its equals
("music but not in a pub": bars, pubs, taverns, breweries, brewpubs,
taprooms and saloons, in the title, tags, organizer or place). A kind of
place the shared vocabulary names after "not at" ("not at a bar", "not at
a brewery", "not at the library") leaves out the events held at that kind
of place too: the event's `place_tags` from the server, else the kind its
location (or organizer) names ("Riverton Brewing Company", "Maple Hollow
Beer Garden": a bar). "But" itself is never a subject. The ways of saying
not include those without an apostrophe and in other words: aren't or
arent, isn't or isnt, that's not or thats not, other than, rather than,
apart from, besides, except ("girls games that arent hockey", "music other
than polka"); "dont need to sign up", "doesnt need registration" ask
for drop-in events.

**Filler** is ignored: things to do, what's on, what's going on, what is
happening, is there anything, something, anything, events, activities,
opportunities, near me, in town, somewhere, anywhere, a place to, where can I, could use,
and the words that only frame a question: what time is, when is, where is,
how much is (it), is there a, do they have, does the library have ("what
time is the girls varsity game on friday" asks for the game). A
word one slip away from a filler word or a generic word (the lists
`filler` and `generic` in `search.words`: a letter left out, added,
swapped with its neighbour or replaced by a key next to it) is read as that
word, when no event uses the word as typed: "somethign", "happenning
tonight", "kids activites saturday", "activitys". A letter added at the
end is a slip only when it is an s: "shown" and "classy" are words, not
slips of "show" and "class". This is checked before
anything else is made of the word (a slip often shares the stem of a known
word), and works for every word of those lists, not a list of slips. A word
that is already one of them ("shows", "classes") is left as it is.

**Everyday words** are the most common words of conversational English
that never name a subject: needs, thing, place, new, options, visiting,
likes, husband, day, week, stuff, friends and about 280 more. Words that
can name a thing are not on it: money, hour and hours ("library hours"),
big, hot, house ("open house"), visitor, give, make, take, hand, learn
("learn to skate"), mom, mother, dad, father and son and daughter. Some
are not searched where they say nothing of the subject: make, take and give
before what is done ("making birdhouses", "somewhere to take a preschooler"; alone
they stay: "make and take"); a parent beside other people asked ("where
can mom take the baby": the baby's events; alone it stays: "mommy and
me"); "house" in "stuck in the house"; "not" before an everyday word
("not too long"). Son and daughter beside a word of sports are boys and
girls ("my daughter's basketball game" is girls' basketball); without one
they stay words. The list is built in: `EN.everyday` in
`web/calendar/search.js` (`search.words.everyday`); a site adds its own
with the setting `everyday_words` (a list of words, letters only). When the
rest of the question is understood (a part of the reading or another word),
they are not searched, and the reading names them: "my 6 year old needs
something fun" reads "ignoring “needs”" (`ignored` in the reading). An
everyday word stays a word when, with the word next to it, it is part of
an event's title, organizer or place, or of a name in capitals in a
description ("Learn to Skate", "Open House"), or when a topic keeps it as
its own (the school calendar's "half days", "last day"). A phrase of
everyday and small words that the shared vocabulary reads as a tag asks
for that tag, and so do the verbs make, take, give, learn and lend in such
a phrase: "make new friends" is social, "give back" volunteer, "make and
take" crafts, "since my wife passed away" support groups. A rarer word that no event carries still means "not
listed": everyday words never make a question about something else.

**Typing slips** in a word of five or more letters that no event uses are
corrected: a letter added, left out, swapped with its neighbour, or replaced
by a key next to it ("chirstmas", "satruday", "tomorow", "outdors"). The
corrected word must be one the events use or a word of the reading itself (a
date, holiday, time of day, group of people or setting); a word is never
corrected into a stop word or a filler word ("rally" stays "rally"). The
correction is shown ("Read “chirstmas” as “christmas”") with a button to
search for the word as typed; a word in quotes is never corrected. A word
is never corrected into a name the events carry only as a name (a word
written with a capital inside sentences, an organizer's or a place's
name): "string quartet" stays "string", though a school is named Streng;
a slip of the name itself by two letters swapped or a doubled letter still
is corrected, and so is a word that lacks one letter of it, which a real
word seldom does ("srteng school", "sprng break").
Letters that sound alike count as a slip of one letter (vowels for each
other, c and s, c and k, s and z: "karioke", "sciense"). The closest word
wins first (a doubled letter left out or added, then two letters swapped,
then any other), then the one more events use; a word of the shared
vocabulary that no event uses may be the closest for the smallest slips
("potery" is pottery, not the listed poetry: nothing is listed for it).
Four-letter words: a doubled letter of an everyday or filler word left out
("stuf" is stuff), and two letters swapped into a word the events or the
vocabulary have ("bnad" is band). Words of one meaning ("band" and
"concert", synonyms both ways) count once: "folk band concert" is
answered by a folk band night.
Misspelt date words are corrected like filler words, before anything else
is made of them: a weekday, a month, "tomorrow", "tonight" or "weekend"
one slip away, or two in words of seven letters or more ("saterday
morning", "wendsday", "febuary", "tommorow"); a weekday's plural
("tuesdays") is not a slip. "Nite", "nites" and "tonite" are read as
night, nights and tonight, said so. A word, of any length, one slip from
the word that completes a phrase the reading knows, where the word as
typed completes none, is that word: a holiday's name ("new yers eve"), a
way of saying sign-up or drop-in ("no sign up requird"), a tag of the
shared vocabulary ("not story tmie" leaves out storytime). "Board of ed" is the
board of education (BOE). "Grade 11/12", "grades 11/12" and "11/12
graders" are grades, never a date.

**Accents** count for nothing: "pokemon" finds "Pokémon", "cafe" finds
"Café". When the events write one word both ways, with and without an
accent ("Rose Pruning Workshop", "Rosé Tasting"), both are answers and the
events that write it as asked come first: "rose" finds the pruning
workshop first, "rosé" the tasting. **Spellings**
of one word find each other as fully as the word itself: hanukkah,
chanukah, hanukah; theater, theatre; kwanzaa, kwanza; mah jongg, mahjong. A
spelling names a tag as its own name does ("theatre" is the theater tag).

**Pass 6 reading rules** (each with an invented test in
`test/search-tags.test.cjs`, "pass 6"):

- *Either-or.* "X or Y <head>" and "X or Y" are two questions, sharing the
  head when the left side is one word and the right side ends in one
  ("chess or checkers clubs": chess clubs or checkers clubs; "knitting or
  quilting"). An event that answers either side is a full answer; the
  label shows both (`“chess clubs” or “checkers clubs”`).
- *Sport words in other forms* are the sport: wrestlers, swimmers, divers,
  skiers, golfers, gymnasts, rowers, skaters, sprinters; hoops is
  basketball. Beside a sport, a team or a level, the verbs of a fixture
  (face, play, take on, go up against, versus, against, compete) are not
  words to find; a sport no event has beside "games" finds nothing, never
  another sport's games.
- *A grade the coming titles name* ("parents of 9th graders", "freshman
  parent info", "10th grade parent night": a title in the next 120 days
  says "9th Grade" or "Grade 9") is words of the title, not an age group,
  and the parent words beside it are not people either.
- *No correction of a word whose plural, singular or other simple form is
  in the events* ("walks" when an event says "Walk").
- *With a school-calendar reading* ("kids days off in april") the kids are
  not people to filter by.
- *A place written another way*: two words the events write as one
  ("the field house": Riverton Fieldhouse; "van hollow middle school":
  VanHollow MS, with MS, HS or ES for middle, high or elementary). "held",
  "hosted", "hosting", "going" (on at) are everyday words.
- *A season is a date*: "this winter" (December to February), "next
  spring", "the summer", and a season ending the question ("sledding
  hills this winter"). A season word inside a name ("winter concert")
  stays a word.
- *A four-letter word never finds a compound of it with another word*
  ("book" never "bookmark", "card" never "cardboard"); a passing mention
  in an event's text is listed lower only when every word asked is there.
- *Words that ask for a topic though they are not its name*: concert,
  concerts and live music (music; not inside a phrase that names one kind:
  "christmas concert" stays words), esl, esol, english class (language),
  and held in a language: in spanish, en español, bilingual, spanish
  speakers. Events held in the language (en español, bilingüe in the title
  or text) come before classes that teach it.
- *Who it is for, in order*: the title naming the group asked ("Family
  Movie Night", "Toddler Storytime") before the stated field naming it,
  before the group read from the text, and a stated range that only
  contains the group ("Babies, Toddlers, Preschool") after one that names
  it alone. "But not kids", "and not children" leave out every event whose
  audience includes children, beside adults too.
- *Other than, besides, except, apart from* a place or an organizer leave
  it out ("music other than the riverton grange"); its name is not a word
  to find.
- *Settings from an event's own words* ("Farm Morning for Kids" at Maple
  Hollow Farm: outdoors) are full answers unless an event that states the
  setting answers the whole question; then they follow it.

**Words in quotes** are read as written: no tag, facet, price, group,
filler word, date or time, and no spelling correction. "“free play”" asks
for the words free and play, not for free events; "“after 8”" for the
number. The quoted words are searched as any words are, so an event titled
with them comes first.

**An event's name is never swallowed.** Before a word is taken as a facet,
a tag, a price ("free") or a group, what the events say counts: a word read
so, with the words beside it (two or more words; small words between do not
part them), is kept as a phrase that may be an event's name (the reading's
`title_phrases`: "free play", "play for free", "virtual reality",
"sports video game night", "kids yoga"). An event whose title has every word of such a
phrase is an answer whatever the reading made of the word: the setting,
registration, price, group or topic asked never leave it out or put it
lower, and it comes first among the full answers. A group of people read in
the phrase must be named by the title too, as the title itself is read:
"classes for seniors" does not take the Senior Class Car Wash, a school's
senior class, for older adults. When the phrase is the
whole question (but its dates and times) and the reading would have left
that event out or put it lower, the event is the answer and the others
follow in the lower part ("free play": an event called Free Play that
costs $5, then the free events with play in their title). This holds for any word the
vocabulary or the core reads, not a list of words.

**Names first.** When the question (its framing words, "when is", "the",
aside; two or more words) is an event's title or a part of one, its
venue's or its organizer's name, those events come first, whatever its
words could also be read as: "the 7th inning" is the bar of that name, not
the 7th of the month; "Latino Families Night" is that event, not every
event for families at night. Its events after the usual 90 days are found
too: the window runs to the first of them ("to Fri Mar 12"). When a word of
the name was read as a date, a time or people, or its events are past the
usual window, the other answers follow in the lower part. When a topic
reads every word and none of them as a date, a time or people ("girls
basketball": the school's games), the topic's order stands, and an event
named so follows (the girls basketball clinic). A place's name ("Maple
Hollow") is the name of the events held there or by an organizer of that
name, not of a game against the town. A name that is only a day's name
("christmas eve") is the day.

**Names from your own calendar** work as words with no setup: an
organization ("library", "historical society"), a place ("Depot Square"), a
category ("school", "government").

### Examples

| Question | Read as |
|---|---|
| free things to do Saturday morning | free · Saturday · morning |
| events for older people next Tuesday | older adults · next Tuesday (or the nearer Tuesday, one tap away) |
| anything tonight | tonight, 5 pm to midnight |
| storytime for my 3 year old | storytime (a tag) · age 3 |
| outdoor yoga for seniors this weekend | outdoors · "yoga" · older adults · this weekend |
| Christmas concert | "christmas concert", in the next 90 days |
| concert on Christmas Eve | Christmas Eve · "concert" |
| no school days in December | school closings · December |
| when is winter break | the school calendar's winter break, "Thu Dec 24 – Fri Jan 1", as one answer |
| is there school tomorrow | the closings tomorrow, or "No school closing is listed for Tue Dec 1." |
| girls basketball | girls · "basketball" · the season, school games first |
| learn to knit | "learn" · "knit"; when nothing mentions knitting, the answer is empty and says so |
| trivia, not on weekends | "trivia" · except weekends |

## House rules for dates

All dates and times are in the site's time zone, on its wall clock, so the
changes to and from daylight saving time and the turn of the year need no
special care.

- **The weekend** is Saturday and Sunday, plus Friday from 5 pm. Asked on a
  Saturday or Sunday, "this weekend" is what is left of it.
- **"Tuesday" and "this Tuesday"** mean the nearest Tuesday still to come.
  Today counts until it is over.
- **"Next Tuesday"** means the Tuesday of the following week when this
  week's Tuesday is still ahead, and the nearest one otherwise. When the two
  readings differ, the other one is offered ("or Tue Dec 1?"). "Next
  weekend" works the same way.
- **Weeks** start on Monday. Asked on the last day of a week, "this week"
  runs to the end of the next one.
- **With no date** in the question, the search covers now through the next
  90 days.
- **A date without a year** is the next one still to come: in December,
  "Jan 2" is next January.
- **The word before a date decides the window.** "before X": from now to
  the day before X (to the moment X starts, for a weekend). "until", "by",
  "through", "till" X: from now to the end of X ("through Sunday" asked on a
  Sunday means next Sunday). "after X": from the day after X, for the usual
  90 days ("after Thanksgiving" in early December means after the one just
  past). "from", "starting", "since" X: from X, for 90 days. "between A and
  B" and "A to B" are ranges, for weekdays too; "A or B" and "A and B" are
  both days. "two weeks from now", "in two weeks", "a week from today" are
  that day.
- **A holiday is a date when the question says so:** "on Thanksgiving",
  "over New Year's", "during Easter", "Christmas Eve", "Christmas Day", "New
  Year's Day", "Memorial Day weekend", "July 4th", or a word before it as
  above ("before Christmas"). Otherwise it is what the events are about. On
  its own (or with only filler, people, price or setting: "christmas",
  "christmas events", "christmas for kids") it is searched from now until the
  holiday, so the tree lighting on Dec 5 and the carol sing on Dec 19 are
  found, and the day itself is offered ("or only Fri Dec 25?"); a holiday
  more than 90 days away is searched in the usual window. Beside other words
  ("Christmas concert", "Halloween party") it is searched as a word in the
  usual window. Either way its synonyms count (christmas, xmas, santa,
  holiday, carols, tree lighting).
- **Late on Sunday** (from 6 pm), "this weekend" offers the next weekend as
  the other reading.
- **Between two holidays** means the days in between ("the week between
  Christmas and New Year's": Dec 26 to Dec 31), with the whole stretch
  offered as the other reading; between dates or weekdays includes both.
- **The holidays** ("over the holidays", "holiday week") run from the
  Saturday before Christmas through New Year's Day (setting
  `holiday_season`). When the setting's end falls on or after its start in
  the same year ("12-20" to "12-31"), the season ends that December;
  otherwise it ends in the next January.
- **School breaks** ("winter break", "February break") are read from the
  school calendar when the events hold school closings: the run of closing
  days that the name means ("winter break, Thu Dec 24 – Fri Jan 1, from the
  school calendar"). Without those, a default from the setting `breaks`
  is used (winter: Dec 24 to Jan 1): the one still to come or under way,
  so "winter break" asked on Jan 1 is the break that ends that day, and
  asked in March or July is the next December's. Without one, the words are
  searched as words. See [The school calendar](#the-school-calendar).
- **Events with no known time** (all day, or the time was not given) are in
  the window by their date, but are left out when the question names a time
  of day. On a weekend's Friday they are left out, since the weekend starts
  in the evening.
- **A time of day** matches an event that starts in it ("before 9am": the
  events that start before 9). One of a single sitting that started
  earlier and only runs into it is left out; a fair, a market or an event
  across days counts while it is open (see "A time of day" under ranking).
  Asked today, an event already under way still counts: an event with no
  end time is taken to last an hour, a school game two hours, so "is there
  a game tonight" at 8:30 pm still finds the 7 pm game.
- **An event that runs over several days** counts on each of its days. A
  timed one is one span ("Friday 5 pm to Sunday 6 pm"): from its start time
  on its first day, all day in between, and until its end time on its last
  day. An all-day one counts on each of its dates. The page's own lists (a
  day, today, a month, the week ribbon) show such an event on each of its
  days too.

## The school calendar

(The school calendar topic, `web/calendar/topics/school-calendar.js`. With
`"topics": ["school-sports"]`, which leaves it out, none of this section
applies: "is there school tomorrow" and "winter break" are searched as
words.)

School districts publish closings, half days, exams and board meetings
beside observances ("Hanukkah Begins", "Lunar New Year") that are not days
off. Search reads them this way.

- **A closing day** is an entry in category `schools` whose title says
  closed, no school, recess, vacation or break. A title that also says
  reopen, resume, return, back, before, after, end or ends, session,
  meeting, half day, early dismissal or early release is not a closing
  ("Schools Reopen After Winter Break", "Last Day Before Spring Break - Half
  Day", "Board Meeting - Executive Session (Closed)"); "day before" and "day
  after" are, since they name the day off ("No School - Day After
  Thanksgiving"). A title that says "no school" or "schools closed" (or
  "school is closed", "schools are closed") is always a closing, whatever
  else it says ("Winter Break - No School (Classes Resume Jan 4)", "Schools
  Closed - Students Return Monday", "No School - Staff Development
  Session"). Entries from other sources are never closings, even a music
  school's "Closed for Holiday": closings are read only from category
  `schools`, so give the school district's source that category (see
  [Data sources](data-sources.md)). Observance markers and other school
  entries are not closings either.
- **A break** is a run of closing days. Weekends inside it join it. One
  weekday the list leaves out joins two runs only when that day is
  December 25 or January 1, or when both runs are two days or longer (a
  recess list missing its Wednesday). Two single holidays with a school day
  between them stay two answers.
- **Which run a break's name means**: winter, Christmas, holiday or December
  break is the run that includes December 25 (or lies in December);
  February, mid-winter or Presidents' week break lies in February; spring or
  Easter break lies in March or April; Thanksgiving break includes
  Thanksgiving; "<month> break" lies in that month. A run whose own titles
  name the break ("Spring Recess", "Holiday Break", "Thanksgiving Recess")
  wins over one that only lies in the right months, and a run of two or
  more days wins over a single day off (a staff day before the spring
  recess). When no run fits the season, a later run the district names that
  way is used (a February run titled "Winter Break"); when both exist, the other is
  offered ("or Mon Feb 15 – Fri Feb 19"), and only when it is also a run of
  days. When the only one is past, there are no
  answers and a note says so: "Christmas break ended Fri Jan 1; no later
  one is listed."
- **"When is winter break", "days off", "when is school closed"**: the
  answers are the closing entries, each run once, from its first to its
  last day ("Thu Dec 24 – Fri Jan 1 · 7 school days closed"), in date order.
  The days closed count Monday to Friday only, also when one entry covers
  the whole break.
  So are "dates of the winter break", "winter school break days", "the
  thanksgiving break schedule": the words beside the break's name only ask
  for its dates.
  A break as the time of something else ("kids crafts over winter break",
  "whats happening for kids over winter school break", "activities for kids
  on days off school") is the window of those days, and the answers are
  the events on them, not the closings: those are left out of the answer.
  With nothing else asked, days off are the closings themselves.
- **School questions look through the school year.** A question about
  closings, a break or a school term (half day, conferences, report cards,
  exams, PSAT, picture day, BOE, PTA and the like, plus the setting
  `school_terms`) searches the school
  entries through the last one listed (at most a year ahead), and the
  reading says so ("school year, to Tue Jun 22"). "When is spring break"
  asked in November finds the spring.
- **"Is there school tomorrow?"** shows the closings that day. A day inside
  a break, its weekends included, answers with that break's run. When there
  are none and every day asked is a Saturday or Sunday, the note says so:
  "Sat Dec 5 is a weekend." Otherwise there are no answers and a note says
  so: "No school closing is listed for Tue Dec 1.", also when no closing
  could be read at all (a school source left at the default category). The
  answer is not widened.
- **"When does school start again after Christmas?"**, "when do we go back
  to school", "first day back", "when does school resume" show that
  break's run, with the note "School closings end Fri Jan 1; school is back
  Mon Jan 4." (the first weekday after the run that is not itself a
  closing; "ended", with no answers, once it is over). With no break
  named, the run under way or the next one is meant; with a holiday named,
  the run within a week of it. "Back to school" is this question only at the
  end of the question or before a date or day word (after, on, this, next,
  today, tomorrow, in, from, a weekday, a month or a number): "back to
  school", "back to school after winter break", "back to school on monday".
  Followed by any other word it is an event of that name ("back to school
  night", "back to school movie night", "back to school fun run").
- **Other schools**: a kind of school before "school" (music, dance, art,
  driving, swim, cooking, language, karate, ballet, Sunday, Hebrew, home and
  similar) is never the closings question ("music school on saturday",
  "dance school this weekend"), and the two words are searched as one thing:
  "music school" does not find every school event; found nowhere, the
  first word carries it ("swim school": swimming). Nor is "school" after
  at, to or near a closings question ("concert at the school on
  thursday").
- **A break and other things asked**: a break with nothing else ("winter
  break", "how long is winter break") is its closing days. With people, a
  price, a setting, a time of day or "things to do", "activities", "events"
  ("kids activities over February break", "things to do over winter
  break"), it is the window of those days. "Over break" or "during the
  break" with no name is the break under way, else the next run of two or
  more closing days ("the next break, Thu Dec 24 – Fri Jan 1").
- **Words**: BOE, board of education and school board are one thing; so
  are PTA, PTSA and PTO; half day, early dismissal and early release; last
  day and final day; midterms and midyear exams.
  With a school term in the question, school entries rank above look-alikes
  from other sources (a library's "Closed Early" is not an early dismissal,
  a town concert is not a school concert); look-alikes follow in the lower
  part. An event whose title has every word of the question (two or more)
  is never a look-alike: "back to school movie night" finds the town's Back
  to School Movie Night as the answer.

### School sports

(The school sports topic, `web/calendar/topics/school-sports.js`. With
`"topics": ["school-calendar"]`, which leaves it out, sports, levels, team
names and "is there a game tonight" are searched as words.)

Games and meets from a school's athletics schedule (see
[Data sources](data-sources.md)) are school sports entries: a sport in the
title or tags, from a school or tagged `school sports`, with a level, boys
or girls, home or away, or an opponent ("vs." is home, "at" is away, and a
`home` or `away` tag or "(home)" / "(away)" in the title says so outright).

- **A sport** with or without a level (varsity or V, junior varsity or JV,
  freshman or frosh, modified or mod, unified) and boys, girls or coed
  (also boys', mens, womens). Game, games, match, meet, scrimmage,
  schedule and season next to a sport are not searched as words.
- **A level or home and away** counts only beside a sport, boys or girls,
  or game, games, match or meet ("jv football", "home games this week",
  "away games Saturday", "is there a home football game Friday"), or when
  it is the whole question with a day ("jv this weekend", "away").
  Otherwise it is an ordinary word: "freshman orientation", "home school
  swim". "Home" after at, near, to, from, around, by or of, or before "for"
  or "sweet", is never home games ("things to do at home", "work from
  home", "home for the holidays"). "Near home" and "close to home" mean
  nearby, like "near me", and add no word.
- **Next**: "next game", "the next basketball game", "next home game" list
  the soonest first; "who do they play Friday" lists Friday's games.
- **A sport for a group**: a sport with toddlers, kids, families, adults or
  seniors and no level, boys or girls, home or away or game word ("soccer
  for toddlers", "basketball for adults") is not about the school's games.
  "High school" beside a sport names the school ("high school basketball").
- **Sports, athletics**: next to a level, these words mean the school's
  sports ("modified sports", "jv athletics"). A question about sports as
  such, when the events hold school games ("sports", "sports on saturday",
  "school sports", "any sports tonight": no word but sports, school words,
  dates and times), puts the school's games first, and other events with
  sports in their title or tags follow them (a video-game club with
  "sports" in its name). Beside another word "sports" is part of a name or
  a phrase and is read as such ("sports bar", "sports trivia", "sports
  video game night"): no school-sports reading.
- **Lessons**: a sport with lessons, class, clinic, camp, instruction or
  "for beginners" ("diving lessons", "basketball camp") asks to learn: no
  school games. "Not sports", "no games", "not a game" leave the school's
  games out.
- **Who it is for** with no sport ("teens", "something for kids"): the
  school's games follow the events for them.
- **A game alone**: when the events hold school games, game, games, match,
  meet or playing with no other subject ("is there a game tonight") means
  them, with other events that have "game" in the title in the lower part.
  With none in the time asked, a note says so, naming that time and the
  next game day; no game is listed (the time and day asked hold for every
  answer), and the other days are offered as the reading's alternative:
  - no games that day: "No games are listed for Mon Nov 30. The next is
    Thu Dec 3.";
  - games that day at another time than the one asked: "No games are
    listed for Saturday night, Sat Dec 5; that day has 2 games, from 10
    am.";
  - today's games all over (a game counts as on until its end time, or two
    hours after its start): "No more games tonight, Fri Dec 4. The next is
    Sat Dec 5."

  "Game night", "board games", "video games", "card game", "chess game" and
  "game watch party" stay what they are.
- **Two readings.** A word that is both a team or town the school plays
  and a word of an ordinary question ("lakeside games", "maple hollow
  games": game nights in Lakeside, or the school's games against Lakeside) is read
  both ways when the question has nothing else that decides (no level,
  boys or girls, home or away, sport, people, price, sign-up or setting).
  Each reading is tried on the events: when only one holds full answers,
  that one is the answer and the label; when both do, both are in the main
  list, each answer saying why it is there ("“lakeside” in place", "“school
  sports” in title"), the full answers of each first, and the word's part
  of the label names both ("“lakeside games” or school games"). This holds for any word
  that is both a word of the question's ordinary reading (a tag, a place,
  a word in titles) and part of a school reading (a team name or an
  opponent beside a game word), not a list of towns.
- **Who is playing**: "who is playing Friday", "who's playing tonight",
  "who do they play" mean the school's games only when no other telling
  word is left ("who is playing at the library Friday" is about the
  library). "Who will the girls play next" and "when do the boys play" mean
  the girls' or the boys' games.
- **Team names**: the setting `teams` (for example `["Rams", "Riverton
  Rams"]`) makes those words mean school sports only when a sport, level,
  boys or girls, home or away, game, schedule or play word comes right
  next to the name, before or after it (small words such as "the" between
  them do not count) ("rams game tonight", "when do the rams play",
  "rams basketball"), or when the name is the whole question with at most
  a day ("rams tonight"). Anywhere else in the question it is an ordinary
  word: "rams bake sale at the game" is about the bake sale. So put team
  names here, not the school's plain name: with "Riverton High" in
  `teams`, "riverton high graduation" and "concert at riverton high" are
  still about the graduation and the concert, but a name that is also the
  school will catch questions such as "riverton high schedule". A team
  name never counts as a telling word when deciding whether the question's
  words were found (see [How matching and ranking
  work](#how-matching-and-ranking-work)).
- The sport, level and boys-or-girls words are general and built in
  (varsity, junior varsity, JV, freshman, modified, unified; boys, girls,
  coed). A site adds its own forms through `synonyms` (for example
  `[["varsity", "varsity a"]]`).
- A sports question looks through the listed season (at most a year
  ahead). The level, boys or girls and home or away asked rule out games
  that say otherwise; games that do not say follow those that do. With a
  sport named, school games come before look-alikes from other sources (a
  town's open gym), and with a level, home or away, or game, meet or match,
  look-alikes are left out (a park's track is not a track meet). A sport is
  a telling word: "girls basketball" with no basketball listed finds
  nothing, not everything for girls.
- A game canceled or postponed, by its status or its title ("POSTPONED -
  ..."), is marked so (`status` on the result) and ranked a little lower.
  "Postponed from Dec 3" in a title is a makeup game, not postponed.

## How the reading is shown

Under the search box, one line says how the question was read, as parts:
"Read as: [this weekend, Fri Dec 4 – Sun Dec 6 ×] [kids ×] [free ×]". Each
part is a button; it removes that part from the question. When a date has a
second common reading, a link offers it; when nothing answers the question
on its dates and something does on other days, the link offers those
("or pottery night on other days (3), next Sat Dec 12?"). When a word reads
two ways and both hold answers, its part names both ("“lakeside games” or
school games"). Spelling corrections are shown on
the same line. When the box is empty, the line shows a few questions to try.

Under the heading, a short note appears when a word was found nowhere
("Nothing mentions “knit”.") or nowhere in the window asked ("No event
mentions “jazz” in the next 90 days."), when nothing is on the dates asked
("Nothing matches “pottery” on Tue Dec 1."), when an answer was filled
with events that state no ages or no price, or
when events were left out because they list no price, with a button to show
them. In month view, a note says how many answers fall in other months, with
a button to show them all as a list; a question with a date opens its month.

The question is kept in the address (`/calendar?q=free+this+weekend`), so a
search can be shared or bookmarked. The page's own buttons and menus (Free,
Kids, Adults, Indoors, category, organization, age, nearby towns, school
dates) still work and combine with the question. When the question names a
date, it replaces the Today / This weekend buttons and the date picker. The
This weekend button means the same weekend as the typed words (the
`weekend_starts` rule, Friday evening included).

## Tags in questions

The search reads questions with the same tag vocabulary the server uses to
tag events (`web/calendar/tagwords.js`, global `CalendarTags`; see
[Descriptions and tags](descriptions.md#tags-and-the-shared-vocabulary)).
The page loads `tagwords.js` before `search.js`; the server's search loads
it too. A site's own tag words (its `tags` setting) reach both in the
search settings: the server copies them into `search.tags` when the site
has some, so the page and the server compile the same vocabulary. (Do not
set `search.tags` by hand: it is ignored, with a start-up warning.)

**What becomes a tag.** The words of a question that name a tag leave the
free words and become a part of the reading, with a chip that removes them
like any other part:

- A topic named by its own name, singular or plural, or written as one or
  two words ("music", "storytime", "story time", "dancing", "support
  groups"), also with a filler or generic word the vocabulary's phrase has
  ("volunteer opportunities": volunteer; "fitness class": fitness, and
  "class" stays a word). Its chip shows the words as asked. Another word the vocabulary
  has for the topic ("concerts" for music, "lectures" for talks), a narrower
  word ("jazz") and a phrase that is one thing ("live music", "dance
  school", "board games") stay words: they ask for less than the topic.
- A phrase of three or more words none of which names a subject (small,
  generic and filler words: "a group to talk to", "someone to talk to")
  asks for the topic the vocabulary reads in it (support groups): the
  topic is the subject and its words are not searched.
- A facet: online (and virtual, on Zoom, from home), outdoors, indoors,
  drop-in, sign-up required, sign-up opens soon (its own reading,
  registration `opens-soon`, chip "sign-up opens soon"). Of the prices,
  "paid" is a facet ("plays that cost money", "ticketed", "not free"): a
  price is stated and it is not free. The other prices stay the search's own
  reading ("free", "under $10"). A negation inside the facet's words is
  the facet's own: "not free plays" is paid plays, and the plays are not
  left out. "Do I need to sign up for chess?" asks about chess, not for
  events that need signing up.
- Who it is for, in the vocabulary's words: an age or a grade with a group
  ("12 and under" and "2nd graders": kids; "6th graders": tweens; "55 and
  better": older adults) and a phrase of two or more group words ("older
  adults", "older people": older adults, not adults) are read before the
  search's single group words. Two words that are a subject ("father
  son") stay words, and so does a kind of event beside a group ("kids
  club": the club is still asked for).
- A tag after "not", "no", "except" or "but not" is left out instead ("not
  sports": no event that carries the sports tag), and so is a topic the
  vocabulary reads as left out after "but" ("anything but bingo",
  "everything but jazz").

**How a tag is matched.**

- A topic: an event that carries the tag is a full answer: its `tags` has
  the tag's name (singular or plural, however the tag came: the source, the
  organizer, the server's reading of the title). The question's own words
  in a title count too, and rank at least as high: "Storytime with Ms. Lee"
  before a baby lapsit tagged storytime. A tag the server read from the
  event's words (listed in `tags_from_description`) that the title alone
  does not give was read from the description: that event is an answer
  that follows. A broad source heading ("Arts & Leisure") is not a tag; its words
  are still words of the event's tags. The topic's word in the title of an
  event that does not carry the tag counts unless the vocabulary reads that
  title as another topic and not this one ("magic" in "Magic Card Game
  Night", read as games), or the title has only a longer form of the word
  and the vocabulary reads nothing in it ("Magical Winter Lights" for
  magic): such an event follows.
- A facet is never a hard filter on a field the event leaves unknown. The
  event's field decides: one that says yes is a full answer; one that says
  otherwise is no answer; one that does not say is never in the main list.
  It may follow as a weaker answer when the question's words (a subject)
  are a full answer, never above the events that say yes; with no words
  asked it is not an answer. A title that states the facet plainly
  ("Chess Corner (Drop-In)", "Book Talk (Virtual)") counts as yes when the field
  does not say otherwise, and ranks first.
- Several tags asked with no subject ("outdoors and free on saturday")
  ask for events that have them all: when none does, the answer is empty
  (with the count left out for no price listed), not the events with no
  price listed.
- A tag no event in the dates carries, whose words no event has, finds
  nothing, and the page says "Nothing mentions …" as for any word.

**Without `tagwords.js`** (a page or a program that does not load it), the
search reads questions as before tags: every word is a word, and setting
and registration come from its own patterns ("virtual", "drop in", "no
registration needed").

## Settings

In `config/site.json`, under `search`. Everything is optional.

```json
{
  "search": {
    "weekend_starts": "Friday 17:00",
    "week_starts": "Monday",
    "next_weekday": "following-week",
    "times_of_day": { "morning": "06:00-12:00", "after_school": "15:00-18:00" },
    "default_days": 90,
    "cheap": 10,
    "holidays": { "builtin": true, "extra": { "Riverton Days": "second saturday of june" } },
    "synonyms": [["pickleball", "paddle"], ["contra", "folk dance"]],
    "suggestions": ["Today", "This weekend", "For kids", "Free", "Outdoors"]
  }
}
```

| Setting | Default | Meaning |
|---|---|---|
| `weekend_starts` | `Friday 17:00` | `Friday HH:MM`, `Friday` (all day) or `Saturday`. The weekend ends on Sunday night. By default "this weekend" and "next weekend" run from Friday 5 pm; with `Saturday` they are Saturday and Sunday only. |
| `week_starts` | `Monday` | Any weekday. Used by "this week", "next week" and "next Tuesday". |
| `next_weekday` | `following-week` | `following-week`: "next Tuesday" is the following week's when this week's is still ahead. `nearest`: always the nearest one. Either way the other reading is offered. |
| `times_of_day` | see below | Hours for `morning`, `afternoon`, `evening`, `night`, `tonight`, `lunchtime`, `after_school`, `after_work`, `daytime`, as `HH:MM-HH:MM`. Give only the ones you change. |
| `default_days` | `90` | How far ahead a question with no date looks. |
| `cheap` | `10` | "Cheap" means at most this many dollars. |
| `holidays` | built in | `false` turns holidays off. `{"builtin": false, "extra": {...}}` replaces the built-in list with yours; `{"extra": {...}}` adds to it. |
| `synonyms` | none | More groups of words that mean the same thing, added to the built-in ones. Every word of a group finds the others. |
| `everyday_words` | none | More everyday words, added to the built-in list (`search.words.everyday`): words that never name a subject in your town's questions (`["yall", "fixin"]`). Letters only. See "Everyday words" above. |
| `narrower` | none | More narrower words, added to the built-in ones: an object of a phrase and the narrower words or phrases it also finds, which do not find it back and are not found by its equals (`{"live music": ["jam session", "open mic"]}`: "live music" finds a jam session; "concert", an equal of live music, does not). Up to 100 phrases of up to 20 words each. Not one of the defaults: a reading without it is unchanged. |
| `suggestions` | Today, This weekend, For kids, Free, Outdoors | Up to 8 one-tap questions shown under the box. `[]` hides them. |
| `holiday_season` | `{"from": "saturday before 12-25", "to": "01-01"}` | What "over the holidays" means. `from` and `to` are each a holiday date (the forms below) or `"<weekday> before MM-DD"`. When `to` falls on or after `from` in the same year (`"12-31"`), the season ends that December; otherwise in the next January. |
| `breaks` | `{"winter": "12-24..01-01"}` | School calendar topic. Breaks by name, for when the events hold no school closings: `"<rule>..<rule>"`. Setting it replaces the defaults. Which names in a question reach which key: see below. |
| `teams` | none | School sports topic. The school's team names, up to 20 (`["Rams", "Riverton Rams"]`). Right next to a sport, level, boys or girls, home or away, game, schedule or play word, or alone with at most a day, they mean school sports; see [School sports](#school-sports). |
| `school_terms` | none | School calendar topic. Up to 50 more words or phrases that mean "about the school calendar" in your district (`["state exams", "moving up day"]`), added to the built-in ones. |
| `nearby` | `include` | Events in nearby towns (`locality: "nearby"`) when a question is typed. `include`: in the answers, marked "Nearby town" and ranked a little lower. `offer`: left out, with a note ("5 more are in nearby towns") and a button to show them. `exclude`: never. The page's town switch ("This town only" / "+ Nearby towns") decides only when no question is typed; on "+ Nearby towns", it always includes them. |
| `meeting_bodies` | none | Civic meetings topic. The town's bodies as the events name them, each with up to 10 short names: `{"Zoning Board of Appeals": ["ZBA"], "Riverton Village Board": ["BOT"]}`. Up to 50 bodies. Use initials, not everyday words ("the board", "trustees"). See [Civic meetings](meetings.md#how-search-reads-meeting-questions). |
| `topics` | the shipped topics | The [search topics](search-topics.md) that are on, by name: `["school-calendar"]` leaves school sports and civic meetings off, `[]` all three. A topic left out is exactly as if it were not loaded: its questions are read as ordinary words, and its settings are not in the reading's `settings`. The list also names a site's own topics, which are then loaded from `web/calendar/site-topics/`; without the list only the shipped topics are on. |

Default times of day: morning 06:00–12:00, afternoon 12:00–17:00, evening
17:00–21:00, night 17:00–24:00, late night 21:00–24:00, tonight 17:00–24:00,
lunchtime 11:30–13:30, after school 14:30–18:00, after work 17:00–21:00,
daytime ("during the day") 06:00–17:00.

**Holiday dates** are written as one of:

| Form | Example |
|---|---|
| Month and day | `"06-14"` |
| One date (that year only) | `"2027-06-12"` |
| A weekday of a month | `"second saturday of june"`, `"last monday of may"` |
| Easter | `"easter"` |
| Any of these, moved by some days | `"easter -2"`, `"fourth thursday of november +1"` |

A holiday's name is what people type. To accept other names, give an object:
`"Founders Day": {"date": "03-01", "aliases": ["founders"]}`.

**Break names.** A question names a break as winter, Christmas, holiday,
mid-winter, Presidents' week, spring, Easter, Thanksgiving, fall, summer or
a month, followed by break, recess or vacation ("presidents week" also
alone). The keys of `breaks` are read the same way: lower case, letters
only, a last word break, recess or vacation dropped, and "Presidents'
Day Week" read as `presidents`, so `"Mid-Winter Recess"` is the key
`midwinter`. A question looks for its own name first, then for the other
names of the same break:

| Asked | Also takes the key |
|---|---|
| winter, Christmas, holiday, December | `winter`, `christmas`, `holiday`, `december` |
| mid-winter, Presidents' week, February | `midwinter`, `presidents`, `february` |
| spring, Easter, March, April | `spring`, `easter`, `march`, `april` |
| Thanksgiving, November | `thanksgiving`, `november` |
| fall, autumn | `fall`, `autumn` |

A month's name takes another name's break only when the break lies in that
month: with `{"spring": "04-12..04-16"}`, "April break" finds it and "March
break" does not. A break is the one still to come or under way, so a break
across New Year asked on Jan 1 is the one ending that day.

A bad value is replaced by its default, and the server says so when it
starts: `Site config: search.week_starts should be a weekday such as
"Monday"; using the default.`

## Words only your town uses

The built-in word lists in `search.js` and its topics are general American English: dates,
US holidays, groups of people, everyday event words, school-calendar words
used across US districts, and sports, levels and boys or girls. Nothing in
the code names a town, a school, a team or a state's own programs.
Everything local belongs in the site's own config, under `search`
([Configuration](configuration.md#search)). For the invented town of
Riverton, with Riverton High School and its teams, the Rams:

| Setting | What it is for | Riverton's example |
|---|---|---|
| `teams` | Team names; right next to a sport, game or play word, or alone, they mean school sports. Not the school's plain name. | `["Rams", "Riverton Rams"]`: "rams game tonight" |
| `school_terms` | Words that mean "about the school calendar" here: an exam's name in your state, a local ceremony or program. | `["state exams", "moving up day"]` |
| `meeting_bodies` | The short names people use for the town's boards and councils. | `{"Zoning Board of Appeals": ["ZBA"], "Riverton Village Board": ["BOT"]}`: "zba tonight" |
| `synonyms` | Local nicknames: an opponent everyone calls by a short name, a building everyone calls by its initials, a word for a level. | `[["maple hollow", "the hollow"], ["rhs", "riverton high"], ["varsity", "varsity a"]]` |
| `breaks`, `holiday_season` | Your district's breaks when the events hold no school closings, and what "the holidays" means. | `{"winter": "12-24..01-01", "february": "third monday of february..third monday of february +4"}` |
| `holidays` | Local observances, with their own names and dates. | `{"extra": {"Riverton Days": "second saturday of june"}}` |
| `suggestions` | The one-tap questions under the box. | `["Today", "This weekend", "Rams games", "Free"]` |
| `times_of_day` | Your town's hours for "after school" and the like. | `{"after_school": "15:00-18:00"}` |

Add a word here rather than in the code: a change to the built-in lists
reaches every site.

## How matching and ranking work

**What must match.** Every part of the question that is about time, people,
price, setting or registration must hold:

- **Dates and times** as in the house rules above.
- **Who it is for.** An event's stated ages (`age_min`, `age_max`) decide
  first: an exact age is kept when the stated range includes it and dropped
  when it does not. Without numbers, every entry of the event's `ages` and
  its `audience` decide ("Teens", "Little Kids (ages 0-5)", "All ages",
  "Seniors"); tweens count as both kids and teens. Then words in its title
  and tags ("Toddler Storytime", "Senior Yoga"). An event that says nothing
  about ages is kept for "adults", and for children, teens or older adults
  when its description mentions them, or when the question also names what
  it is about ("holiday events for kids"): then it comes after the events
  that say who they are for, marked "ages not stated". A question only about
  people that finds nothing is widened to events that state no ages, and
  says so.
- **Price.** "Free" uses the same rule as the page's Free button: the cost
  starts with "Free" or "$0" and names no other price. "Under $20" keeps free
  events and events whose highest listed price is $20 or less. "Paid" keeps
  events that state a price above zero (not a suggested donation) or carry
  the vocabulary's tag `paid`; free events are not answers. **An event with
  no price listed is never returned as free, cheap or paid.** The answer says how
  many were left out for that reason, and the page can show them.
- **Setting.** Indoors means `indoors` or `mixed`; outdoors means
  `outdoors` or `mixed`; online means `online` or `hybrid` (in person and
  online), or a title that says so ("(Virtual)"); in person means anything
  but `online`, so `hybrid` counts; hybrid means `hybrid` only. `hybrid` says nothing about indoors or
  outdoors: for those it is read like an unknown setting. `indoors`,
  `outdoors` and `online` that say otherwise are not answers. Few sources
  state a setting, so for indoors and outdoors an event whose setting is
  unknown (or hybrid) counts by its own words: its title, place, tags or
  organizer (outdoor, outside, hike, walk, trail, park, preserve,
  sanctuary, garden, farm, nature, lake, river, beach, field, woods for
  outdoors; indoor, inside, library, gym, hall, room, studio, theater for
  indoors; both kinds of word: neither). Events that state the setting come
  first, those read from their words after them. An event whose words say
  otherwise is not an answer. One that says nothing at all is never in the
  main list: with words asked that it answers fully, it follows in the
  lower part, marked "setting not stated"; with no words asked it is left
  out (see [Tags in questions](#tags-in-questions)). The setting asked for
  is dropped only by the safety net, which says so (see "The safety net").
- **Registration.** Drop-in means `registration` `drop-in`, or a title that
  says so ("Chess Corner (Drop-In)") when the field does not say a sign-up is
  needed; sign-up required means `required`, `opens-soon`, `waitlist` or
  `closed`; sign-up opens soon means `opens-soon` only. An event that says otherwise is not an answer; one that does
  not say (`unknown`) is treated as an unknown setting is.
- **Leaving out.** "No kids" leaves out every event that lists a children's
  group (kids, little kids, families), even beside adults; events for
  everyone and events that state nothing stay, after the ones for adults.
  "Adults only" also leaves out events for teens or for all ages. Ages,
  title, tags and description all count, and grades are children's groups.
  A word to leave out drops events that have it in the title, tags,
  organizer, place or description.

**The remaining words** are first grouped into *concepts*: a word, or a
phrase that is one thing ("live music", "farmers market", "story time",
"book club"). A phrase is a concept when it is in the synonym lists, or when
the events write its two words as one ("storytime"). A concept is found in
an event by its own words, by longer forms, or by its synonyms, and it counts
once per event, at the best place it is found. "Live music" is one concept:
"Tunes and Tumbles" does not match it, and a concert matches it once.

- **Where it is found.** Title most (1); organizer and source (0.6); place
  (0.5); tags and description least (0.3). Tags are often broad program
  types ("Classes & Workshops"), so a tag counts like the title (0.8) only
  when the question names the whole tag ("technology" and the tag
  "Technology"). A word deep in a long description (after its first 300
  characters, such as in a list of vendors) counts half, and a mention that
  weak never makes an answer on its own. A whole two-word phrase near the
  start of a description counts 0.5.
- **Forms.** Plurals, -ing and -ed are the same word. A word of five letters
  or more also finds longer words that start with it ("story" finds
  "storytime", "democrat" finds "democratic", "shred" finds "shredder"), at
  0.7; a four-letter word needs a real ending ("tech" finds "technology",
  "show" does not find "shower").
- **Synonyms** count 0.75. Some are equals (movie, film, screening, flix,
  flick, matinee; fair, market, bazaar, boutique, expo, sale; craft,
  artisan, handmade, handcrafted, makers; christmas, xmas; grief, grieving,
  bereavement; tech, technology; bar, pub, tavern, brewery, brewpub,
  taproom, saloon; school board, board of education, BOE); spellings of one
  word count fully (hanukkah, chanukah, hanukah; theater, theatre). Live
  music, concert, gig, recital and band are equals; an open mic or a jam
  session is live music and music, but not a concert (the table
  `narrower`: a phrase and its narrower words, not its equals; a site adds
  its own pairs with the setting `narrower`, see [Settings](#settings)). A
  language and its own name for itself are left out together without
  finding each other (the table `together`: spanish and español, french
  and français, german and deutsch, italian and italiano, portuguese and
  português, dutch and nederlands, polish and polski, creole and kreyòl,
  turkish and türkçe): "films not in french" leaves out a film club "en
  Français", but "learn french" does not find it. Others go
  one way, from a broader word to narrower ones ("card game" finds canasta
  and mah jongg, "canasta" does not find every card game; "music" finds
  concerts and bands). A phrase never falls back to its own single words
  ("farmers market" does not find every market), except a phrase with a
  generic word: "game night" also finds games, "board meeting" also finds
  boards and committees, a little less (0.8).
- **Rare words count more.** A concept found in a large share of the events
  ("school" on a calendar full of school dates) counts for little next to
  one found in a few.
- **Generic words** (night, day, class, club, group, meeting, lesson,
  session, workshop, event, program, series, discussion, talk, chat, time,
  help, learn, fun, show, live, level, team, and a few more; "live music" is
  still a thing of its own)
  count for little and never carry an answer alone when the question has a
  word that says more. "Trivia night" finds trivia nights, not everything at
  night. Words about arrangements (dates, tickets, agenda, registration)
  count as little beside a word that says what the event is ("kwanzaa
  dates" is about Kwanzaa, not a snow date); found nowhere, they are still
  named ("Nothing mentions “agenda”").
- **A word found nowhere.** When the question's telling words are found in
  no event at all, the answer is empty, not filled with the generic words:
  "learn to knit" on a calendar with no knitting answers nothing, and says
  "Nothing mentions “knit”".
- **A telling word missing in the window.** A telling word is any word of
  the question that is not generic and not read as a date, time, group,
  price, place, setting or subject, and is not one of the `teams` names or
  a bare number.
  Words for how hard a thing is (beginner, intermediate, advanced, intro)
  weigh like a generic word when the question also names the thing:
  "beginner knitting class" is a question about knitting, and a Spanish
  class for beginners is no answer to it. With only generic words around
  them they carry the question ("classes for beginners").
  Words about an event's arrangements never count as telling words:
  registration, tickets, agenda, minutes, vendors, schedule, hours, prizes
  and the like ("winter break camp registration" is a question about the
  camp).
  Each telling word must be found in some event in the window asked
  (counting longer words, stems and synonyms). When one is not, the question
  asks for something that is not there, and the word is named: "Nothing
  mentions “jazz”" when no event has it at all, or the note "No event
  mentions “jazz” in the next 90 days." when only events outside the window
  have it. What the events have of the question's other telling words then
  decides what is shown:
  - Nothing, when the other words are only common ones. A common word is one
    found in at least a fifth of the events in the window and in at least
    five of them, such as the school's name on every game: "riverton high
    graduation" with no graduation listed shows no games.
  - A full answer, when the missing words are the smaller part and the event
    has every other telling word, of which there are two or more: "tree
    lighting gala" with no "gala" anywhere is still the tree lighting, and
    "town board meeting agenda" is the meeting. (Words of one meaning count
    once: "cover band concert" with no "cover" is one word found and one
    missing.)
  - Nothing, when the word found only says what kind of event it is, or is
    the word right before a missing last word of a two-word name ("science
    symposium" with no symposium: science alone is another subject).
  - Otherwise the lower part ("Other possible matches"), for an event whose
    found word names a real kind of thing: "snowshoe hike" with no
    snowshoe shows the hikes, "tango dancing" with no tango the dance
    class, "choir concert" the concerts. To follow at all,
    an event must have one of the other words as written (the word, its
    singular, a longer word that starts with it, a phrase or a synonym) or
    another form of it in its title.
  To follow, the other word must be strong in the event (its title, a tag
  it carries, its organizer or place): a mention in a description is not
  enough ("dog adoption" with no adoption anywhere is not a reading program
  with a therapy dog). And when the other words only say what kind of event
  it is ("quilt fair" with no quilt anywhere), nothing is shown: not any
  fair.
  A wider window is tried as when nothing matched ("Nothing this weekend;
  showing the next 30 days") only when the window asked has no full answer,
  and is used only when every telling word is found in it.
- **The main list holds strong answers only.** Each telling word of the
  question (found in some event in the window) is, in an event, *strong*
  (in its title, a tag it carries, its organizer or its place), *solid*
  (in its description as written: the word, its plural, a longer form or a
  synonym) or a *stray* mention (a word that only shares a stem, "bowling"
  in "a bowl of soup"; a word deep in a long description; a topic's word
  that only names the event's place, "golf" in "Golf Clubhouse"; but a
  word for a kind of room, "gym", "auditorium", "rink", found in the place
  is solid: the event is in one). The main
  list holds the events with every telling word strong (with "or", one).
  A word is enough as written in a description when no event that has it
  strongly also answers the rest of the question ("walk in the forest": a walk
  whose description says forest is in the main list when no walk has
  forest in its title, tags, organizer or place; "practice public
  speaking": no title says "practice").
  An event with some words strong or solid follows in the lower part, those
  with more of the words first; one with only stray mentions is no answer.
  "Holiday concert" puts a winter concert in the lower part; "craft fair"
  puts a holiday boutique whose description says "handmade" there too.
  A question that is a tag alone ("theater", "dance", "talks"; with dates,
  times or people beside it too, but no other word found in the events, a
  generic one neither: "craft workshop" asks for workshops) is different: an event that carries the
  tag is a full answer however the tag was read, from its source, its title
  or its description (the server's `tags_from_description`), as long as its
  title does not say it is something else: a title that names a kind of
  event one goes to (`eventKinds`: a market, a fair, a party, a parade)
  keeps a tag read from the description in the lower part (crafts read from
  a farmers market's description). "Dance" finds a "Nutcracker" whose
  description says ballet; "talks" an "Investing 101" whose description
  says it is a talk. A tag read wrongly from a description is a matter for
  the vocabulary's precision (docs/descriptions.md), not for the search.
  Stray words of a description, and free text of several words, keep the
  rule above.
- **Only possible matches.** When no event is a full answer and some follow,
  the list holds the lower part alone: `run` says `lower_only: true`, and
  its `note` says "No event matches the whole question; these are possible
  matches." when there is no other note. The page shows them without the
  "Other possible matches" heading, with the note; other users of the API
  should present them as possible matches too.
- **Places.** A word found more often in events' places (location) than in
  their titles names a place ("library", a town's name): events at that
  place are strong answers; a title that only has the word follows ("maple
  hollow": the nature center there first; a game against Maple Hollow
  after). Not when the question names a game ("riverton vs maple hollow"),
  and never a street word (road, drive, street, avenue and the like).
- **Boards and councils.** (With the civic meetings topic on, a question
  about a town body's meetings is that topic's: see [Civic
  meetings](meetings.md#how-search-reads-meeting-questions). What follows is
  how the words alone are matched, with the topic off and for bodies it does
  not know.) A board, council, committee, commission or
  trustees with a word before it ("village board", "town board") asks for
  that body: an event titled for another body ("Library Board of Trustees",
  "Planning Board", "BOE Budget Workshop": the board of education) is no
  answer, and nor is an event of the village or town with no body or
  meeting in its title or tags. "School board meeting" finds the board of
  education and its committees ("BOE Finance Committee"). A board's own
  meeting comes first: "BOE meeting", "school board meeting in March",
  "board of ed meeting this month", "trustees meeting" put the body's meetings before
  its committees, subcommittees, work sessions, workshops, executive
  sessions, task forces, retreats and study sessions, which follow in the
  lower part. A question that names one of those ("budget workshop",
  "facilities subcommittee") asks for it.
- **Or.** "yoga or pilates": any one of the words will do.
- **Several parts.** Each part of the question (a subject, who it is for,
  the price, sign-up, the setting, the date and time) is checked on every
  event; the events that say yes to all come first, in the main list, and
  those that miss a part follow. "Free drop-in board games for grown-ups"
  is the free drop-in games for adults first, and is not about the school's
  games.
- **A phrase found whole.** Two or more words of the question next to each
  other ("creative writing", "stained glass") are a phrase. When some
  event has the phrase whole (in its title, else its description), an event
  that has its words only apart, and not all of them strongly in what it is
  (title or tags), follows in the lower part: "creative writing club" is
  the writers' society whose description says creative writing, before a
  letter circle at a creative arts center whose description mentions
  writing. When no title has the phrase, the events whose description has
  it whole come first. A name of two words read as one thing ("game
  night"): with some event that has it whole, one found only by its
  telling word and lacking the other ("Canasta Afternoon" with a games
  tag) follows.
- **What the event is, not where.** A word of the question found in an
  event's title only as part of the name of its place or organizer
  ("Winter Walk at Pine Hollow Wildlife Sanctuary" for "wildlife") is a
  weaker match than the same word in what the event is ("Wildlife Walk"):
  it ranks after, and, when such events answer, in the lower part. Alone,
  it is still an answer, a possible match.
- **A subject that no coming event has.** When a telling word of the
  question is on no event in the window, what may still be shown must
  answer part of it as a person would accept: one of the other words in
  what the event is (title or tags). Words that only say where ("at the
  high school"), a word found only in an event's place or organizer, and
  the word before a missing last word of a name ("science" in "science
  symposium") carry no answer alone, so a symposium held only in the past
  gives nothing rather than events that share a word of their place's
  name. A place's own name with a word no event has ("maple hollow
  arboretum") still finds the events there, unless the question says where
  else ("at the middle school").
- **Generic words.** Programs, classes, resources, stuff, plans, things,
  activities and the like (the list `generic`) need not appear when the
  question has other parts: "free online classes for grown-ups" is the free
  online events for adults. When an event has the word, it counts for it
  ("classes for grown-ups": the wheel-throwing class first). A generic word
  is never matched by a longer word that only starts with it ("classes" is
  not "classic"). Who it is for still decides: a club for kids, tweens and
  teens, ages 8 to 18, touches adults only at 18 and is no answer to a
  question for adults (stated ages that only touch a group at its edge
  yield to the groups the event states).
- **Small children only.** For a topic asked with no one named ("music",
  "dance", "yoga"), an event for babies and small children only (ages up to
  5, or stated as babies, toddlers or preschoolers) is not a first answer
  when events for everyone answer it too: it goes to the lower part, after
  them, marked "for little kids". Not when the topic is itself for small
  children (half or more of its full answers, counted by title, are:
  "storytime", "babytime"), not when the question names children, a family
  or an age ("music for toddlers", "music for a 3 year old", "with the
  kids"), and not when only such events answer. On the page the lower part
  follows the main list, so they are never shown first.
- **With the kids.** "With kids", "with the children", "with my
  grandkids" ask for families: events for children are full answers too,
  as events for families are.

**Ranking.** How much of the question an event matches, weighted by rarity
and by where, comes first, then how surely the event suits who it is for.
The list ends where relevance ends: answers scoring less than half of the
best answer's word score are dropped. Among equals, sooner comes first. A
question that is only about time, price or people ("this weekend") is listed
by time. When the question names a group in its own words ("babies",
"toddlers"), events that use that word come first. Canceled and postponed
events rank a little lower.

**Nearby towns.** A question also looks in nearby towns (setting `nearby`,
default `include`). Their answers are marked and rank a little lower than
the home town's (their score is multiplied by 0.85): a strong match in the
next town still comes before a weak one at home. With `offer` they are left
out and counted; with `exclude` they are ignored.

**Repeating events.** An event with the same title and place on several
dates is listed once, at its next date, with its other dates ("+3 more
dates").

**Every part of the question holds in every tier.** A date, a weekday, a
time of day or a clock time ("after 9 pm", "at 8 pm") is never dropped to
fill the list, in the main list or in "Other possible matches"; nor are who
it is for, the price, indoors or outdoors, except by the safety net below.
The lower tier holds events that answer part of what the question is about
in a way a person would accept (a synonym, the word only in the
description, ages not stated), on the dates and times asked. An event that
has a word asked in its title, tags or description is always at least in
the lower tier, when the dates, times and conditions asked hold: "comedy"
finds an event whose description mentions comedy even when no comedy is
tagged. A place's words that very many events in the window have (a fifth
of them, and five or more: "high school" on every game) never carry an
event alone when something else is asked ("jazz
concert at the middle school" is not the games); another place word does, last, more of the
words found first ("walk in the forest": a forest center's show follows the
walks). A word that only says "an event" (program, event, activity,
series, session) is never what must be found beside a place: "library
programs" is the library's events. An event that has the words only as
passing mentions deep in its description follows all the others. With
"or", a word that only names a kind of event (fair, sale, show) or the
word before a missing last word carries nothing for its choice: "quilt
fair or kite festival" with neither listed finds nothing, not a holiday fair. A word of a place in
the event's own title that is also its own place or organizer counts in
full when the question names that place ("away games at lakeside", "who
is playing at riverton hall").

**The safety net.** A question with a subject or people and a condition
(a price, a sign-up, a setting, who it is for) that has no answer is
answered without the one condition that emptied it, all in the lower tier,
and the note names what was left out: "classes
for kids on saturday morning that cost nothing" with no free class shows the Saturday morning kids'
classes, "None of these says it is free." The conditions are tried in this
order: price, sign-up, setting, who it is for (only beside a subject). A
question with no subject and no people needs two conditions or more
("outside on sunday and free"). Dates, weekdays and times are never
dropped: the other days are offered as a link. `run` says which condition
was left out in `left_out_condition`.

**When nothing matches on the dates asked**, the answer is empty and the
note says so plainly: "Nothing matches “pottery” on Tue Dec 1." for a
subject, "Nothing is listed for teens on Fri Dec 4." for a question only
about people, "Nothing is listed on Sat Jan 16." for a date alone,
"Nothing is listed on Fri Dec 4 late at night." for a date and a time of
day ("Nothing is listed late at night in the next 90 days." for a time of
day alone). Events on
other dates are never listed, but for one case: a weekday alone ("pottery
on thursday", "teens thursday night", not a date written such as "pottery
on dec 3"). When that day has no full answer at all (not even at another
time of day: then the note says "“pottery” is listed on Tue Dec 1, but not
at night." and nothing else is listed), the same weekday after it with a
full answer that is not canceled or postponed is listed, every answer
lower, under the note "Nothing this Thursday. Next: Thu Dec 10."
(`next_day` is that date). When only other weekdays have it, the link
alone is offered. A topic's own note that already names that day is kept
("No games are listed for Sun Dec 6. The next is Sun Dec 13."). When the question has a subject (or only
names people) and events for it are on other dates, they are offered as
the reading's `alternative`, a link that asks the question without its
date: "pottery night on other days (3), next Sat Dec 12". A weekday asked
offers the same weekday first ("pilates on other Wednesdays (2), next
Wed Dec 9"), and other days only when no such weekday has one. A date alone offers
nothing. The count and the next date are those of the full answers on the
other days, never of the day asked or a moment already past; the link is
also offered when the date asked has only possible matches, never when it
would find nothing, and its text has no punctuation. The note says what
removed the events when it was not the word: "“concert” is listed on Sat
Dec 12, but not in the morning." (the events are on other days or at other
times: "“trivia” is listed on Thu Dec 3, but not at 9 pm."); it never says "No event mentions" a word that
an event mentions. "Anything open" on a day is never answered by a day's
marker ("… Begins", "… Ends"): it says neither open nor closed.

**Things to do, not notices.** A question for things to do (it names no
closing, hours, opening or school, and has no subject but filler, people,
price or setting: "anything to do on new year's day", "what's on saturday")
leaves out notices: closings, opening hours, and untimed entries that only
mark a day (a holiday's name, "… begins", "… observed"). The reading's
`to_do` says so. When only notices are listed then, there are no answers
and the note says so: "Nothing to do is listed on Fri Jan 1; only closings
and notices." The notices stay answers to "is the library open on
new year's day", "is there school friday", "library closed".

**Kinds of answers.** Before the score, answers are sorted by kind: first
full matches; then those that may suit (for everyone or all ages, or who it
is for read only from the title); then lower kinds: ages not stated, no
price listed, and, for a question with no words, notices rather than events
(closings, opening hours, school-calendar entries). With words asked, a
notice by its title (closed, closing early, will be open, opening hours,
recess, no school) follows the events too ("riverton library events": the
library's events before "The Library will be closed"), unless the question
asks about closings, hours, opening or school.

**A time of day** ("tonight", "this afternoon", "after 5") asks for events
on then. An event of one sitting is on when it starts then; one that started
earlier and only runs into it is no answer, in either part (a time asked
holds for every answer). An event that runs
across days, or keeps opening hours (a kind of event one goes to, from the
list `eventKinds`: a fair, a market, a sale, a festival, four hours or more
in one day), is on when it is open then, unless it needs a sign-up (a camp
or a course across days is attended from its start): a craft fair Friday to Sunday, 10
to 4, answers "craft fair saturday morning" and "craft fair sunday
afternoon" in the main list. Across days, a start and end time two hours
or more apart are its hours each day (open 10 to 4 on Saturday, not all
night); with no end time, an end time before the start time or less than
two hours after it ("Friday 5 pm to Sunday 6 pm"), it is open from its
start to its end.

**Who it is for, from an event's words.** Stated ages and groups decide
first; then a title that names the group ("Crafts for Families"). After
those, who the event's words say it is for counts like a description:
the search's own reading of the description, and the audience tags of the
shared vocabulary (the server's `audience_tags`, else those the event's
fields and words give: "for children ages 3 to 5"). Such an event "may
suit" the group asked and follows the events that state it; one with
nothing at all says "ages not stated".

**Families.** "Family friendly", "for the whole family": events for
families, kids or all ages first; an event for "Everyone" (or "all
welcome") with no word for children or families may suit, after them. A
title that names the group asked ("Crafts for Families") with no ages
stated is for them. So a children's art
class always comes before a performer named Art whose event states no ages,
and on "new year's eve" the concert comes before "Closed early". A question
about closings ("library closed", "no school") finds them first.

For a child's age or a children's group with no other words ("for my 4
year old on Saturday"), the lower kinds are in this order: events whose own
title, tags, ages or description name children or families; then those for
everyone or all ages; then those that state nothing. When at least three of
the first two kinds exist, the ones that state nothing are left out.

With who it is for and a subject ("toddler music class"), every event that
states the group and matches the subject, even only in its description or
through a synonym, comes before any event that states no ages; the events
that state the group set how far down the list goes, so they are not cut
for a title match in an event that states no ages.

For children's and teens' questions, an event that states no ages is not
offered when its title, place, organizer or text points to adults (bar,
pub, tavern, brewery, taproom, winery, cocktails, beer, wine, happy hour,
nightclub, 21+, 18+). It stays for adults' and general questions.

- A phrase found nowhere, even with its synonyms, falls back to its last
  telling word, with the other words only supporting it ("nature walk":
  walks, hikes and trails). When one word names a kind of event (fair,
  market, sale, bazaar, boutique, expo, show, festival, party), the other
  tells more, and events that have both words, each by itself or through a
  synonym, count both ("craft fair": "Holiday Makers Market", a holiday
  boutique of handmade gifts). Matches like these inside the window keep
  the dates from widening.
- "Free" with a subject that only has events with no price listed shows
  those, lower, marked "price not listed", instead of an empty list.
- A question only about people with fewer than five answers that say so is
  followed by the events that state no ages.
- With outside scores (`extraScores`), words that find nothing never widen
  the dates.
- A look-alike a topic names (a video-game club for "sports") never sets
  how far down the list goes: the school's games are not cut for it.

**On the page**, answers are shown in date order in two parts: the first
kind, then the others under "Other possible matches". The API keeps the
ranking and gives each answer's `tier`.

**School dates.** The page hides school-calendar entries unless its school
switch is on. A question about something (any words, or "no school") also
searches them, so "no school days in December" finds the closings; a
question only about dates follows the switch. `GET search` does the same
with `schooldates=0`. School sports questions ("home games this week") are
questions about something, so they find games whatever the switch says.

## Advanced: scoring

How answers are scored is one table of constants, `SCORING` at the top of
`web/calendar/search.js`. The defaults were chosen on test questions; most
sites should leave them. A site can change any of them under
`search.scoring` in its config (a bad value keeps its default and the server
says so at start-up), and a program can pass `scoring` to `run` for one
search.

| Constant | Default | Meaning |
|---|---|---|
| `method` | `weighted` | `weighted`: each concept counts once, at the best place it is found, weighted by rarity. `bm25f`: standard BM25F (below). Everything else (dates, people, price, leaving out, nearby towns, repeating events, widening, `unmatched`, telling words) is the same for both. |
| `title`, `organizer`, `place`, `tags`, `description` | 1, 0.6, 0.5, 0.3, 0.3 | Weight of a word found in each part of an event. |
| `whole_tag` | 0.8 | The question names a whole tag. |
| `prefix` | 0.7 | A longer form of the word ("story": "storytime"). |
| `synonym`, `broader` | 0.75, 0.75 | A word of the same meaning; a narrower word of a broader one. |
| `phrase_start` | 0.5 | A two-word phrase in the first part of the description. |
| `partial` | 0.8 | A phrase's telling word alone ("game night": games). |
| `generic` | 0.3 | Weight of a generic word. |
| `rarity_floor`, `rarity_slope` | 0.1, 0.9 | A concept's weight: floor + slope × rarity (0 for a word in every event, 1 for a word in one). |
| `deep_chars`, `deep_weight` | 300, 0.5 | A description word after this many characters counts this much. |
| `floor` | 0.2 | The weakest mention that can make an answer on its own. |
| `cut` | 0.5 | Answers whose word score is under this share of the best shown answer's are dropped. |
| `nearby` | 0.85 | Score multiplier for answers in nearby towns. |
| `may_suit`, `described`, `adults_assumed`, `ages_not_stated` | 0.8, 0.5, 0.4, 0.3 | How well an event suits who the question is for when that is read from its title and tags, from its description, assumed (adults), or not stated at all. |
| `soon_first` | 20 | Scores are compared in steps of 1/20; among equals, sooner comes first. Higher: the score decides more. |
| `k1`, `b_title`, `b_short`, `b_description` | 1.2, 0.3, 0.3, 0.75 | BM25F only: saturation, and length normalization of the title, the short fields (organizer, place, tags) and the description. |

With `bm25f`, each concept scores idf × tf / (k1 + tf), where idf comes from
the events being searched and tf adds up the concept's occurrences in each
field (a synonym, longer form or narrower word at its weight; deep
description words at the deep weight), times the field's weight, each field
divided by 1 − b + b × length / average length. An event's word score is the
sum over concepts (generic ones at the generic weight), divided by the best
event's, so the cut and the other weights work as with `weighted`.

## What it does not do

- Only English. The word lists are data at the top of `search.js` and of
  each topic file, so another language could be added beside them.
- No seasons of the year ("this summer", "this fall"): such words are
  matched as plain words. School breaks are read (above).
- No distances or maps. "Near me" is ignored; "nearby towns" is the page's
  own switch.
- No guessing at meaning beyond the synonym list: "something relaxing" will
  not find a yoga class unless the words appear. `run` accepts outside
  scores for that (below).
- Ages are never worked out from school grades.

## Using it from code

```js
const search = require("./web/calendar/search.js"); // window.CalendarSearch in the page
const query = search.read("free things to do saturday morning", {
  now: new Date(),                 // required: the module never reads the clock
  timezone: "America/Chicago",     // the site's time zone (default UTC)
  settings: site.search,           // optional, as in the site config
  events,                          // optional: enables corrections against their words,
                                   // offers of other days and the choice between two readings
});
const answer = search.run(query, events, { limit: 20 });
```

`read` returns the reading: `when` (windows with `from`, `to`, `start`,
`end` in local time), `weekdays`, `times`, `audience` (`groups`, `ages`,
`range`), `price` (`max`, 0 for free; `paid: true` for a price above
zero, with `max` too when one is named), `setting`, `registration`
(`drop-in`, `required` or `opens-soon`),
`exclude` (with `places`, the kinds of place left out, when the question
leaves one out: "not at a bar"), `tags` (the tags of the shared vocabulary
named, each with its words, when there are any), `title_phrases` (phrases
that may be an event's name, each `{ words, whole }`, with `groups` when a
group of people was read in it, when a word of the
question was read as a facet, tag, price or group beside other words: see
"An event's name is never swallowed"), `words` and `topic` (the
remaining words, with the words of the tags named), `corrections`,
`ignored` (the everyday words left out, when there are any: see "Everyday
words"; also the words of a free or paid reading not applied beside the
other: "admission fee"), `facts` (`["price"]`, `["registration"]` or both,
when the question asks whether something is free or needs a sign-up: those
are shown with each answer, not used to leave events out), `name` (`{ words, strong }`, when the question is an event's,
venue's or organizer's name: see "Names first"), `status` (`"open"` or
`"closed"`, when the question asks what is open or closed),
`label`, `chips` (each with the question `without` it) and `alternative`
(`{ label, text, when }`: the other reading of a date, or, with
`other_days: true`, the question without its date when nothing answers it
then and something does on other days; see "When nothing matches on the
dates asked"). `to_do` is true for a question for things to do (no subject
but filler, people, price or setting, and nothing about closings, hours,
opening or school): notices are then no answer. `also`, when present, is a
second reading of the whole question that holds answers too ("lakeside
games": the game nights in Lakeside, and the school's games against
Lakeside): `run` answers both and merges them, the full answers of each
first. It also gives `note`, `ended` (true when the break asked about is over:
`run` then gives no answers, only the note) and `next` (soonest first, on a
question about a topic). The school calendar topic adds `school` (a school
question), `closings` (the answers are closings), `break_window` (the
closing days are the window for the other parts asked, and the closings
themselves are no answer) and `check` (a day asked about); the school sports topic adds `sports` (`sports`, `levels`,
`genders`, `side`, `strict`, `season` and `last` when asked, and `gameOnly: true` when only a game, match or
meet was asked, with no sport), or `null`. A topic that is off adds nothing,
so its fields are absent.

`run` returns `{ results, total, matched, relaxed, left_out, left_out_nearby, note, unmatched, when }`
(`relaxed`: a sentence when events with no price listed, or events that
state no ages, fill an answer that had none; the dates and times are never
widened),
and `lower_only: true` when every result is of the lower kind (tier 2):
none is a full answer; with `left_out_condition` (`price`, `registration`,
`setting` or `audience`) when the safety net answered without that
condition (the note names it: "None of these says it is free.").
`note` is a sentence about school closings or games ("No school closing is
listed for Tue Dec 1.", "Sat Dec 5 is a weekend.", "School closings end Fri
Jan 1; school is back Mon Jan 4.", "No games are listed for Mon Nov 30. The next is Tue Dec 1.", "No
games are listed for Saturday night, Sat Dec 5; that day has 2 games, from
10 am.", "No more games tonight, Fri Dec 4. The next is Sat Dec 5."), about
nothing on the dates asked ("Nothing matches “pottery” on Tue Dec 1.",
"“concert” is listed on Sat Dec 12, but not in the morning.",
"Nothing is listed for teens on Fri Dec 4.", "Nothing is listed on Sat Jan
16.", "Nothing to do is listed on Fri Jan 1; only closings and notices."), or
about a telling word that only events outside the window have ("No event
mentions “jazz” in the next 90 days."; the main list is then empty), or,
with only possible matches, "No event matches the whole question; these are
possible matches.", else `null`.
`unmatched` lists the question's telling words found in no event;
`left_out_nearby` counts answers in nearby towns left out under `offer`.
Each
result is `{ id, date, score, why, more, nearby, tier, status }`; `more`
lists the other dates of a repeating event, `nearby` is true for an answer
in a nearby town, `tier` is 1 for the first kind of answer and 2 for the
others (the page's "Other possible matches"), `status` is `scheduled`,
`canceled` or `postponed` (also read from a title such as "POSTPONED -
...", but not "Postponed from ..."). A run of school closings has
`span: { from, to, days }` (its first and last day, and how many school
days, Monday to Friday, it closes).
Options: `limit`; `includeUnpriced` (also return events with no price
listed); `nearby` (`include`, `offer` or `exclude`; default the site's
setting); `relax: false` (an answer to a question only about people is
never filled with events that state no ages); and, for trying a
meaning-based score, `extraScores` (a Map or object of event id to a number
from 0 to 1), `extraFloor` (default 0.5: an event with no word match is
added when its score reaches this) and `extraWeight` (default 1: how much
the score counts against a word match). Without `extraScores` the answer is
exactly the same as without these options.

`extraStandOut` (a number, default off) replaces the fixed floor with a
confidence reading: an event with no word match is added only when its
outside score is at least that many standard deviations above the mean
outside score of the events that pass the question's hard parts (dates,
who, price, setting, exclusions), counted over those that have a score.
With fewer than 20 such events, `extraFloor` decides as before; a given
`extraFloor` still applies as a minimum. Each result added this way has
`confidence`, its number of deviations above the mean, so a page can show
it or cut on it. Without the option nothing changes.

`topics()` lists the module's topics, in the order they run
(`["school-calendar", "school-sports"]`, and any added in code);
`topicsFor(settings)` lists those on for a site's search settings, its own
topics included; `topic(define)` adds one (see [Search
topics](search-topics.md)). In Node the files in `web/calendar/topics/` are
loaded with `search.js`; in the page each is a script tag after it.
`problems()` lists what went wrong in a topic (a file that could not be
loaded, a hook that failed), each once with a count;
`reportProblems(fn)` hands each one to `fn` once (the server prints them).
`ownerOf(setting)` names the topic a setting belongs to, or `null` for the
core's own.

`words` holds the word tables, by name: the core's and those of the
shipped topics, in the order they always had (`weekdays`, `months`, ...
`same`, `broader`, `narrower`, `together`, `holidays`, then `signUp`,
`noSignUp`, `spellings`). Each is a pattern text
(`"music|dance|..."`), a list, or a table of lists. `same` is the synonym
groups (the school ones, such as `["pta", "ptsa", "pto"]`, are the core's).
`words` is a copy, to read: changing it changes nothing (so since the
search topics were split out of `search.js`, November 2026; before, it was
the module's own tables). The same holds for `DEFAULTS`. To change what a
site's search reads, use its settings (`synonyms`, `holidays`, a topic's
own, such as `teams` or `school_terms`), or a [topic](search-topics.md) of
your own. `wordsFor(settings)` and `defaultsFor(settings)` give the tables
and the defaults for the topics a site has on (`{"topics":
["school-calendar"]}` has no sports tables; a site's own topic's tables
come last).

`textOf(event)` returns the text search looks at, in a fixed order: title,
tags, organizer, source, place, description, ages, audience.

`inWindow(query, event)` says whether an event falls in a reading's dates,
days and times of day; the page uses it for its This weekend button.

When the strict answer is empty, a site can also offer the events closest in meaning, apart from the answers: [Closest in meaning](meaning.md).
