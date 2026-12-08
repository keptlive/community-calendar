"use strict";
// Plain-question search. read() turns "free things to do Saturday morning"
// into a date window, time of day, who it is for, price, setting, things to
// leave out and the remaining words; run() finds and ranks events for that
// reading. One file for the page (window.CalendarSearch) and for Node
// (require). Pure functions: the caller passes the current time.
// Questions that need more than words (the school calendar, school sports,
// civic meetings) are read by search topics, in topics/: see the topics
// section at the end.
// See docs/search.md and docs/search-topics.md.
(function (root) {
  // ------------------------------------------------------------------ words
  // English. Patterns are written for lower-case words separated by single
  // spaces, the way a question is tokenized: "kid-friendly" arrives as
  // "kid - friendly", "$20" as "$ 20", "4th" as "4 th", "year's" as "years".
  const EN = {
    weekdays: "sunday monday tuesday wednesday thursday friday saturday".split(" "),
    months: "january february march april may june july august september october november december".split(" "),
    numbers: { a: 1, one: 1, two: 2, couple: 2, three: 3, few: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fourteen: 14, thirty: 30, several: 5 },
    // Groups of people: label, the ages each covers, the words for it.
    // Families come first: "kid-friendly" is about families, not kids.
    groups: {
      // (Mothers, fathers and new parents: a group for them is for
      // families, "New Moms Support Group"; "Parents welcome" beside the
      // ages names no group.)
      families: ["families", [0, 120], "famil(?:y|ies)|(?:family|kids?|child|children) (?:- )?friendly|parents? and (?:kids|children|child|caregivers?)|moms|mommies|mothers|dads|daddies|fathers|new (?:moms?|dads?|parents?|mothers?|fathers?)"],
      babies: ["babies", [0, 2], "bab(?:y|ies)|infants?|newborns?"],
      young: ["young children", [0, 5], "toddlers?|preschool(?:ers?)?|pre (?:- )?k|tots?|little ones|little kids|young (?:children|kids)|under (?:5|fives?) s?"],
      kids: ["kids", [5, 12], "kids?|child|children|childrens|school (?:- )?age|elementary|grade schoolers?|boys and girls|big kids"],
      tweens: ["tweens", [9, 13], "tweens?|preteens?|pre (?:- )?teens?|middle school(?:ers?)?"],
      teens: ["teens", [13, 18], "teens?|teenagers?|teenage|youth|young adults?|high school(?:ers?)?"],
      adults: ["adults", [18, 120], "adults?|grown (?:- )?ups?|grownups?|(?:18|21) (?:\\+|and (?:over|up|older))|over (?:18|21)"],
      // "senior night", "senior prom": a school's seniors ("seniors" is
      // always older adults).
      older: ["older adults", [55, 120], "senior citizens?|seniors|senior(?! (?:high(?: school)?|night|nights|prom|class|trip|portraits?|pictures?|photos?|awards?|banquet|recognition) )|older (?:adults?|people|folks?|persons?)|elders?|elderly|retirees?|55 \\+|60 \\+|65 \\+"],
    },
    allAges: "all ages|everyone|all welcome|any age",
    // After "senior": one thing that is never "senior" alone ("senior prom").
    seniorOf: "high(?: school)?|night|nights|prom|class|trip|portraits?|pictures?|photos?|awards?|banquet|recognition",
    // Words before "school" that make it another kind of school, not the
    // school calendar ("home school swim", "music school recital"): general
    // language, so they stay here whatever topics are on.
    otherSchools: "home|sunday|music|dance|art|arts|driving|swim|swimming|cooking|culinary|language|karate|martial arts|ballet|bible|hebrew|religious|ski|surf|sailing|flight|acting|drama|riding|nursery|charm|film|beauty",
    // (The school calendar's and school sports' own word tables are in their
    // topics: topics/school-calendar.js, topics/school-sports.js.)
    // Words the date and time phrases use, for spelling corrections.
    dateWords: "today tonight tomorrow weekend weekends weekday weekdays weeknight weeknights week month next coming upcoming every each later rest",
    // Only ever read from an event, never from a question.
    hints: { young: "storytimes?|story times?|lapsits?|lap sit|playgroups?|play groups?" },
    times: [
      ["morning", "(?:in the )?(?:early |late )?mornings?"],
      ["afternoon", "(?:in the )?(?:early |late )?afternoons?"],
      ["evening", "(?:in the )?(?:early |late )?evenings?"],
      ["late_night", "late (?:- )?nights?|late at night"],
      ["night", "(?:at )?nights?|night ?time"],
      ["lunchtime", "lunch ?time|lunch hour|midday|noon|(?:at|over|during) lunch"],
      ["after_school", "after (?:- )?school|afterschool"],
      ["after_work", "after (?:- )?work"],
      ["daytime", "(?:in the |during the )?day ?time|during the day|in the day"],
    ],
    settings: [
      ["indoors", "indoors?|inside|rainy (?:- )?days?|rainy|(?:if|when|in case) it rains|in the rain"],
      ["outdoors", "outdoors?|outside|open (?:- )?air|al fresco"],
      ["online", "online|virtual(?:ly)?|(?:on |via |over )?zoom|remote(?:ly)?|live ?streams?(?:ed)?|webinars?|from home"],
      ["in-person", "in (?:- )?person"],
    ],
    free: "(?:for )?free(?: of charge| admission| entry)?|no (?:cost|charge|fee|admission fee)|costs? nothing|zero cost|without paying|\\$ 0",
    cheap: "cheap(?:ly)?|inexpensive|affordable|low (?:- )?cost|budget (?:- )?friendly|on a budget|not (?:too )?expensive",
    under: "(?:under|less than|below|cheaper than|no more than|up to|max(?:imum)?|at most) \\$ (\\d{1,4})(?: dollars?| bucks?)?|(?:under|less than|below|no more than|up to) (\\d{1,4}|MONEYWORDS) (?:dollars?|bucks?)|\\$ (\\d{1,4}) or (?:less|under|below)",
    // Amounts in words, read as the digits ("five dollars", "ten bucks",
    // "twenty five dollars"): one to twenty, the tens to a hundred.
    moneyUnits: { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 },
    moneyTens: { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 },
    // Asking for events one signs up for ("register ahead", "registration
    // required").
    signUp: "(?:have|need|got) to (?:register|sign (?:- )?up|signup|rsvp|reserve|book)(?: for)?(?: (?:ahead(?: of time)?|in advance|beforehand|early))?|(?:register|sign (?:- )?up|signup|rsvp|reserve|book)(?: for)? (?:ahead(?: of time)?|in advance|beforehand|early)(?: (?:needed|required|necessary))?|(?:pre (?:- )?)?(?:registration|sign (?:- )?ups?|signups?|rsvps?|reservations?) (?:is |are )?(?:required|needed|necessary)|sign (?:- )?ups?(?! (?:not|isn t|isnt|aren t|arent) )|signups?(?! (?:not|isn t|isnt|aren t|arent) )",
    noSignUp: "(?:no|without) (?:pre (?:- )?)?(?:registration|sign (?:- )?ups?|signups?|rsvp|reservations?)(?: (?:needed|required|necessary))?|(?:registration|sign (?:- )?ups?|signups?|rsvps?|reservations?) (?:is |are )?(?:not|isn t|isnt|aren t|arent) (?:needed|required|necessary)|(?:don t|dont|do not|doesn t|doesnt|does not) (?:need|have|require)(?: to)? (?:(?:pre (?:- )?)?register|registration|(?:a )?sign (?:- )?ups?|signups?|rsvp|reserve|reservations?)",
    dropIn: "(?:no|without) (?:pre (?:- )?)?(?:registration|sign (?:- )?ups?|signups?|rsvp|reservations?)(?: (?:needed|required|necessary))?|(?:registration|sign (?:- )?ups?|signups?|rsvps?|reservations?) (?:is |are )?(?:not|isn t|isnt|aren t|arent) (?:needed|required|necessary)|(?:don t|dont|do not|doesn t|doesnt|does not) (?:need|have|require)(?: to)? (?:(?:pre (?:- )?)?register|registration|(?:a )?sign (?:- )?ups?|signups?|rsvp|reserve|reservations?)|drop (?:- )?ins?|walk (?:- )?ins?",
    negate: "no|not|without|except(?: for)?|excluding|but not|other than|rather than|apart from|besides|minus|skip|aren t|arent|isn t|isnt|don t|dont|doesn t|doesnt|wasn t|wasnt|weren t|werent|ain t|aint",
    filler: "somewhere|anywhere|someplace|some place|(?:a )?places? to(?: go)?|where (?:can|could|do|should) (?:i|we)(?: go)?|where to(?: go)?|(?:fun )?things? to do|stuff to do|something to do|anything to do|what to do|what can (?:i|we) do|what (?:is )?(?:on|happening|going(?: on)?)|whats (?:on|happening|going(?: on)?)|(?:is|are) there(?: any)?|going on|near (?:me|here|by|home)|close to (?:me|here|home)|around here|nearby|in (?:the )?town|around town|in the area|show me|find me|tell me|(?:i|we) want|(?:i|we) (?:could|would) use|could use|what time(?: (?:is|are|does|do|will))?|(?:when|where) (?:is|are|does|do|will)|how much (?:is|are|does|do)(?: (?:it|they))?(?: cost)?|(?:is|are) there (?:a|an)|do (?:they|you|we) have|does (?:it|he|she|they) have|looking for|(?:can|could) (?:i|we)|to do|to go|for us|fun things?|things|stuff|events?|activit(?:y|ies)|happenings?|happening|anything|everything|something|whats|whens|wheres|hows|whos|places? to go|ideas?|options?|plans?|opportunit(?:y|ies)|calendar|comes? out|coming out|how long|how many(?: days)?",
    stop: "a an the and or of for with in on at to from by about next my me i we us our you your it its is are be am was this that these those there here some any all can could would will do does did what where when which who how please get want like need go out up around near good fun cool great nice best just really very much more other also so if into than then too maybe until till through thru before after since between during over someone somebody anyone anybody person they them upcoming soonest but have has had thats start starts begin begins",
    // Words that say little about what an event is. They count for little,
    // and never carry a result alone when the question has a word that says
    // more ("trivia night", "learn to knit").
    generic: "night day class club group meeting session lesson course workshop event program series time hour help learn see fun show open play week weekly monthly annual community local special activity discussion talk chat conversation live level team resource meetup meetups making",
    // Words for how hard a thing is, not what it is. Beside a telling word they weigh like a generic word
    // ("beginner knitting class" is about knitting); with only generic words around, they carry the question
    // ("classes for beginners").
    grade: "beginner beginners intermediate advanced intro introductory introduction",
    // Words about an event's arrangements, not its subject. Missing from every event, they do not make
    // the question one about something that is not there ("winter break camp registration" is the camp).
    side: "registration register signup tickets ticket agenda minutes vendors vendor schedule info information details hours directions parking admission rsvp deadline prizes lovers fans enthusiasts dates date",
    // Words for the kind of event ("fair", "market"): in a two-word phrase
    // found nowhere, the other word tells more ("craft fair": craft).
    eventKinds: "fair market sale bazaar boutique expo show festival fest party celebration parade tasting lighting",
    // A word for people that begins the name of a thing ("adult coloring",
    // "kids menu", "senior prom"): the thing is asked for, not who it is for.
    // (Also any such two words in an event's title: see audience.)
    // Other names for a whole topic of the shared vocabulary (a topic
    // named, as by its own name: see topicTags): those who do it, the
    // forms of its name.
    tagNames: { comedy: "comedian|comedians|stand up|standup|stand up comedy|standup comedy|comedy show|comedy shows|comedy night|comedy nights|improv night|improv nights|dad jokes" },
    groupThings: "adult coloring|adult education|adult ed|adult literacy|adult swim|kids menu|kids meal|childrens menu|senior prom|senior night|senior center|senior centre|teen center|youth center",
    // Everyday words for community events. "same": words that mean the same
    // thing. "broader": a word and narrower words it covers ("card game"
    // finds canasta; "canasta" does not find every card game). A site adds
    // its own groups with search.synonyms (each group: words that mean the same).
    same: [
      ["movie", "film", "screening", "cinema", "cine", "flix", "flick", "flicks", "matinee", "picture show"],
      ["walk", "hike", "trail", "trek", "stroll", "nature walk"],
      ["card game", "play cards"],
      // (An open mic or a jam session is played by those who come: not a
      // concert.)
      ["live music", "concert", "gig", "recital", "band"],
      ["exercise", "fitness", "workout"],
      ["craft", "crafts", "diy", "artisan", "artisans", "handmade", "handcrafted", "maker", "makers"],
      ["fair", "market", "bazaar", "boutique", "expo", "sale", "shopping"],
      ["talk", "lecture", "presentation"],
      ["book club", "book group", "reading group"],
      ["board game", "tabletop game", "boardgame"],
      ["trivia", "quiz"],
      ["comedy", "stand up comedy", "standup comedy", "improv comedy"],
      ["storytime", "story time", "story hour"],
      ["christmas", "xmas"],
      ["grief", "grieving", "bereavement", "mourning"],
      ["tech", "technology"],
      ["choir", "chorus"],
      ["dinner", "supper"],
      ["kids", "children", "child"],
      ["board", "committee", "commission", "council"],
      ["school board", "board of education", "board education", "boe"],
      ["pta", "ptsa", "pto"],
      ["half day", "early dismissal", "early release", "half days"],
      ["last day", "final day"],
      ["midterms", "midterm", "midterm exams", "midyear exams", "midyear exam", "mid year exams"],
      ["festival", "fest"],
      ["cleanup", "clean up"],
      // Leaving out "bars" leaves out pubs and breweries too.
      ["bar", "pub", "tavern", "brewery", "brewpub", "taproom", "saloon"],
    ],
    // One word spelled more than one way: each finds the others as fully as
    // itself ("hanukah" is Hanukkah).
    spellings: [
      ["hanukkah", "chanukah", "hanukah", "chanukkah", "hannukah", "hanukka", "hanuka", "chanuka", "hannuka", "hannukkah", "channukah", "chanukka"],
      ["theater", "theatre"],
      ["kwanzaa", "kwanza"],
      ["mah jongg", "mahjong", "mah jong", "mahjongg"],
      // (An ampersand name in a question is read as written without it:
      // "D&D" as "dnd"; see readWith.)
      ["d&d", "dnd", "dungeons & dragons"],
      ["r&b", "rnb", "rhythm and blues"],
      ["q&a", "qna", "q and a"],
      ["basketball", "bball", "b-ball"],
      ["high school", "hs"],
    ],
    // Everyday words: the most common words of conversational English that
    // never name what an event is about (verbs, adjectives, pronouns, family
    // and filler nouns). Beside anything else the question says, they are
    // not searched and the reading names them as ignored. A site adds its
    // own with the setting everyday_words.
    everyday: "needs needed needing wants wanted wanting likes liked liking love loves loved loving enjoy enjoys enjoyed made took taken gave keep keeps kept keeping let lets put puts brings brought find finds found finding look looks looked try tries tried trying use uses used using know knows knew think thinks thought feel feels felt seem seems leave leaves call calls called say says said tell tells asks asked wait stays staying spend spending hang hanging hope hoping wish wonder wondering mean means goes went gone come comes came getting gets got gotten attend attending join joining visiting visited check checking see seeing meet able allowed supposed new old good better great nice best cool cold warm cozy rainy sunny wet busy bored boring quiet easy simple hard different interesting exciting fancy real whole entire same own sure ready happy sad lonely safe far long short quick fast slow extra spare usual normal regular typical whatever thing things stuff stuffs place places spot spots way ways kind kinds sort sorts type types option options idea ideas time times minute minutes day days week weeks month months year years while bit lot lots bunch couple part piece info information detail details question questions answer reason chance choice choices list husband wife spouse partner boyfriend girlfriend sister sisters brother brothers sibling siblings grandma grandpa granny grandmother grandfather friend friends buddy buddies neighbor neighbors neighbour neighbours cousin cousins aunt uncle niece nephew relatives guest guests myself ourselves yourself themselves everyone everybody people folks their theirs his her hers him he she mine ours yours whose whom weather outside inside advance ahead available lost lose losing passed died away looking last actually probably usually still even ever only again already anyway somehow kinda sorta pretty quite stuck cooped coming as held hosted hosting going",
    broader: {
      music: ["live music", "concert", "band", "gig", "recital", "choir", "orchestra", "jam session", "open mic", "tunes"],
      exercise: ["yoga", "pilates", "zumba", "aerobics", "tai chi"],
      craft: ["knitting", "sewing", "quilting", "crochet", "beading", "origami"],
      game: ["board game", "card game", "game night", "tabletop game", "chess", "trivia", "bingo"],
      "card game": ["canasta", "bridge", "mahjong", "mah jongg", "poker", "euchre", "cribbage"],
      market: ["farmers market", "flea market", "bazaar", "craft fair", "boutique"],
      art: ["painting", "drawing", "sculpture", "printmaking", "pottery", "ceramics", "exhibit"],
      science: ["stem", "robotics", "coding", "engineering"],
      food: ["dinner", "supper", "potluck", "tasting", "breakfast", "brunch", "lunch"],
      sing: ["choir", "chorus", "sing along", "karaoke"],
      dance: ["ballet", "salsa", "contra", "square dance"],
      volunteer: ["cleanup", "clean up", "service day"],
      meeting: ["hearing", "council", "commission", "committee", "board meeting"],
      holiday: ["christmas", "xmas", "hanukkah", "chanukah", "kwanzaa", "santa", "solstice"],
      christmas: ["santa", "holiday", "tree lighting", "carols", "caroling"],
      halloween: ["trick or treat", "costume", "haunted"],
      technology: ["computer", "smartphone", "tablet"],
      garden: ["plant", "seed"],
      theater: ["musical", "drama"],
      talk: ["speaker", "seminar"],
      festival: ["carnival", "fair"],
      "bird watching": ["bird walk", "birding", "bird count", "waterfowl", "birdwatching"],
      "craft beer": ["brewery", "brewing", "brewpub", "taproom", "taphouse", "alehouse", "growler", "beer garden", "beer hall"],
    },
    // "narrower": narrower words of a phrase itself, not of its equals (a
    // jam session or an open mic is live music, not a concert).
    narrower: {
      "live music": ["jam session", "open mic"],
    },
    // "together": a language and its own name for itself, left out
    // together but not found for each other: "films not in french" leaves
    // out a film club "en Français"; "learn french" does not find it, and
    // "francais" does not find a French lesson. The common ones written in
    // the Latin alphabet, without accents (the search folds them).
    together: [
      ["spanish", "espanol"],
      ["french", "francais"],
      ["german", "deutsch"],
      ["italian", "italiano"],
      ["portuguese", "portugues"],
      ["dutch", "nederlands"],
      ["polish", "polski"],
      ["creole", "kreyol"],
      ["turkish", "turkce"],
    ],
    // US holidays as dates. Rules: "MM-DD", "YYYY-MM-DD" (that year only),
    // "fourth thursday of november", "last monday of may", "easter", each
    // with an optional day offset ("easter -2"). The first name is shown.
    holidays: [
      ["New Year's Day|New Years|New Year", "01-01"],
      ["Martin Luther King Jr. Day|Martin Luther King Day|MLK Day|MLK Jr. Day|MLK|Martin Luther King", "third monday of january"],
      ["Valentine's Day|Valentines", "02-14"],
      ["Presidents' Day|President's Day", "third monday of february"],
      ["St. Patrick's Day|Saint Patrick's Day|St. Paddy's Day|St. Patty's Day|St. Patrick's|St. Paddy's|St. Patty's", "03-17"],
      ["Good Friday", "easter -2"],
      ["Easter|Easter Sunday", "easter"],
      ["Mother's Day", "second sunday of may"],
      ["Memorial Day", "last monday of may"],
      ["Father's Day", "third sunday of june"],
      ["Juneteenth", "06-19"],
      ["July 4th|Fourth of July|4th of July|July Fourth|July 4|Independence Day", "07-04"],
      ["Labor Day", "first monday of september"],
      ["Indigenous Peoples' Day|Columbus Day", "second monday of october"],
      ["Halloween", "10-31"],
      ["Veterans Day", "11-11"],
      ["Thanksgiving|Thanksgiving Day", "fourth thursday of november"],
      ["Black Friday", "fourth thursday of november +1"],
      ["Christmas Eve|Xmas Eve", "12-24"],
      ["Christmas|Christmas Day|Xmas", "12-25"],
      ["Kwanzaa|Kwanza", "12-26"],
      ["New Year's Eve|NYE", "12-31"],
    ],
  };
  const STOP = new Set(EN.stop.split(" "));
  // Words that say nothing or little (EN.filler, EN.generic): a slip of one
  // is that word, not a subject (see slipOf).
  const FILLER_ONE = new RegExp(`^(?:${EN.filler})$`);
  const GENERIC_FORMS = new Set(EN.generic.split(" ").flatMap((w) => [w, /[^aeiou]y$/.test(w) ? w.slice(0, -1) + "ies" : /(?:s|x|z|ch|sh)$/.test(w) ? w + "es" : w + "s"]));
  const sayLittle = (w) => FILLER_ONE.test(w) || GENERIC_FORMS.has(w);
  // More known words, for spelling corrections only: ordinary words the
  // school calendar and school sports topics also use (sports, levels, school
  // terms). A word here is never "corrected" to another, whatever topics are
  // on ("diving lessons" stays diving).
  const KNOWN = "against back ball baseball basketball bball boe bout bouts bowling boy break breaks cards cheerleading coed conference conferences country cross development dismissal dismissals diving education exam exams female fencing field final finals football freshman frosh games genders girl golf grader graders graduation gymnastics half hockey homecoming hoops house ice invitational invitationals junior kindergartener kindergarteners kindergartner kindergartners lacrosse ladies lax levels male match meet meets men mens mid midterm midterms midyear mixed mod modified playing professional psat pta pto ptsa recess release report retake rowing sat sats schedules scrimmage scrimmages season seasons skiing snow soccer softball sports staff superintendent tennis testing tests tournament tournaments track unified var varsity versus volleyball whos women womens wrestling";
  const WD_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const MON_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  // ---------------------------------------------------------------- scoring
  // How answers are scored. The defaults were chosen on test questions; most
  // sites should leave them. A site can change them under search.scoring, a
  // caller per search with run(..., { scoring }).
  const SCORING = {
    method: "weighted", // "weighted" (best place per concept) or "bm25f"
    title: 1, // a word found in the title
    organizer: 0.6, // in the organizer or source
    place: 0.5, // in the place
    tags: 0.3, // in a tag
    whole_tag: 0.8, // the question names a whole tag ("technology")
    description: 0.3, // in the description
    prefix: 0.7, // a longer form ("story" finds "storytime")
    synonym: 0.75, // a word that means the same
    broader: 0.75, // a narrower word of a broader one ("card game": canasta)
    phrase_start: 0.5, // a two-word phrase near the start of the description
    partial: 0.8, // a phrase's telling word alone ("game night": games)
    generic: 0.3, // weight of a generic word (night, class, club, ...)
    rarity_floor: 0.1, // weight of a word found in every event
    rarity_slope: 0.9, // weight added for a word found in few events
    deep_chars: 300, // a description word after this many characters ...
    deep_weight: 0.5, // ... counts this much
    floor: 0.2, // the weakest mention that can make an answer
    cut: 0.5, // answers under this share of the best word score are dropped
    nearby: 0.85, // score multiplier for answers in nearby towns
    may_suit: 0.8, // who it is for, read from the title and tags only
    described: 0.5, // who it is for, read from the description only
    adults_assumed: 0.4, // states no ages, asked about adults
    ages_not_stated: 0.3, // states no ages, kept for other groups
    soon_first: 20, // scores are compared in steps of 1/this; then sooner first
    k1: 1.2, // bm25f: how fast repeated words stop counting
    b_title: 0.3, // bm25f: length normalization of the title
    b_short: 0.3, // bm25f: of the organizer, place and tags
    b_description: 0.75, // bm25f: of the description
  };
  let K = SCORING;
  // A scoring object over the defaults; anything not a number >= 0 (or a
  // known method) is left at its default.
  function scoring(raw, base = SCORING) {
    if (!isObj(raw)) return base;
    const out = { ...base };
    for (const k of Object.keys(SCORING)) {
      if (!Object.hasOwn(raw, k)) continue;
      if (k === "method") {
        if (raw.method === "weighted" || raw.method === "bm25f") out.method = raw.method;
      } else if (typeof raw[k] === "number" && Number.isFinite(raw[k]) && raw[k] >= 0) out[k] = raw[k];
    }
    return out;
  }

  // --------------------------------------------------------------- settings
  // The core's settings. Each topic adds its own (see the topics section);
  // DEFAULTS holds them all, in SETTING_ORDER.
  const CORE_DEFAULTS = {
    weekend_starts: "Friday 17:00",
    week_starts: "Monday",
    next_weekday: "following-week",
    times_of_day: { morning: "06:00-12:00", afternoon: "12:00-17:00", evening: "17:00-21:00", night: "17:00-24:00", late_night: "21:00-24:00", tonight: "17:00-24:00", lunchtime: "11:30-13:30", after_school: "14:30-18:00", daytime: "06:00-17:00", after_work: "17:00-21:00" },
    default_days: 90,
    cheap: 10,
    holidays: { builtin: true, extra: {} },
    synonyms: [],
    // The site's own everyday words, beside the built-in ones (EN.everyday):
    // words that never name what an event is about ("ya", "yall").
    everyday_words: [],
    suggestions: ["Today", "This weekend", "For kids", "Free", "Outdoors"],
    // Events in nearby towns (locality "nearby"): "include" them in answers,
    // marked and ranked a little lower; "offer" them (left out and counted);
    // or "exclude" them.
    nearby: "include",
    // "over the holidays": from the Saturday before Christmas to New Year's.
    holiday_season: { from: "saturday before 12-25", to: "01-01" },
    scoring: SCORING,
  };
  // The order the settings are listed in (DEFAULTS, and a reading's
  // "settings"). The shipped topics' settings (teams, school_terms, breaks)
  // keep the places they had before topics were separate files, so a reading
  // is the same text as before; any other topic's settings come after the
  // core's, before "scoring". Only the order: the core does not read them.
  const SETTING_ORDER = ["weekend_starts", "week_starts", "next_weekday", "times_of_day", "default_days", "cheap", "holidays", "synonyms", "everyday_words", "suggestions", "teams", "school_terms", "nearby", "holiday_season", "breaks", "scoring"];
  const DEFAULTS = {};
  const DAY = 1440, ASSUMED = 60, MAX_TEXT = 200;
  const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
  const str = (v) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const pad = (n) => String(n).padStart(2, "0");
  function mins(t) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(str(t).trim());
    if (!m || +m[2] > 59) return NaN;
    const v = +m[1] * 60 + +m[2];
    return v <= DAY ? v : NaN;
  }
  const hhmm = (v) => pad(Math.floor(v / 60)) + ":" + pad(v % 60);
  const WD2 = { su: 0, mo: 1, tu: 2, we: 3, th: 4, fr: 5, sa: 6 };
  const wdOf = (s) => (Object.hasOwn(WD2, str(s).slice(0, 2)) ? WD2[str(s).slice(0, 2)] : undefined);

  // The shared tag vocabulary: web/calendar/tagwords.js (CalendarTags). In
  // the page its script comes before this one; in Node it is required from
  // beside this file. Without it the search reads questions as it did
  // before tags: settings and registration from its own words, no tags.
  let nodeTags = null;
  const tagLib = () => {
    const T = root.CalendarTags || nodeTags;
    return T && typeof T.tagsOfQuestion === "function" && typeof T.compile === "function" ? T : null;
  };
  function tagVocabulary(raw) {
    const T = tagLib();
    if (!T) return null;
    try {
      return T.compile(isObj(raw) && typeof T.settings === "function" ? T.settings(raw).value : null);
    } catch {
      return null;
    }
  }
  let settingsCache = new WeakMap();
  // The site's "search" settings laid over the defaults. The server checks
  // them at start-up and says what is wrong (server/calendar/site.js); here a
  // value of the wrong kind is simply left at its default.
  function settings(raw) {
    if (isObj(raw) && settingsCache.has(raw)) return settingsCache.get(raw);
    // The topics that are on: those named in the list search.topics, else
    // the shipped ones. A topic that is off is as if it were not loaded: its
    // settings are not in the reading either.
    const list = listIn(raw), on = onFor(list), D = defaultsOf(on);
    const owner = new Map(on.flatMap((t) => Object.keys(t.settings).map((k) => [k, t])));
    const v = JSON.parse(JSON.stringify(D));
    if (isObj(raw))
      for (const k of Object.keys(v)) {
        const x = raw[k], d = D[k];
        if (x === undefined) continue;
        const own = owner.get(k);
        if (own) {
          // A topic's setting: its own clean(); undefined from it (or no
          // clean) takes a value of the same kind as the default. What
          // clean() returns must be plain data, else the default stays.
          const y = own.clean ? safe(own, "clean", [k, x]) : undefined;
          if (y !== undefined) {
            if (isPlain(y)) v[k] = y;
            else problem(own, "clean", `clean("${k}") must return plain data (text, numbers, lists, objects); the default is used`);
          } else if (typeof x === typeof d && Array.isArray(x) === Array.isArray(d) && x !== null) v[k] = x;
        } else if (k === "times_of_day") {
          if (isObj(x)) for (const t of Object.keys(d)) if (/^\d{1,2}:\d\d-\d{1,2}:\d\d$/.test(str(x[t])) && mins(x[t].split("-")[0]) < mins(x[t].split("-")[1])) v[k][t] = x[t];
        } else if (k === "holidays") v[k] = x === false ? { builtin: false, extra: {} } : isObj(x) ? { builtin: x.builtin !== false, extra: isObj(x.extra) ? x.extra : {} } : v[k];
        else if (k === "scoring") v[k] = scoring(x);
        else if (k === "holiday_season") v[k] = isObj(x) && typeof x.from === "string" && typeof x.to === "string" ? { from: x.from, to: x.to } : v[k];
        else if (k === "synonyms") v[k] = Array.isArray(x) ? x.filter((g) => Array.isArray(g) && g.every((w) => typeof w === "string")).map((g) => g.map((w) => w.toLowerCase())) : [];
        else if (typeof x === typeof d && Array.isArray(x) === Array.isArray(d)) v[k] = x;
      }
    // The list of topics that are on. Not one of DEFAULTS, so a reading
    // without it is unchanged.
    if (list) v.topics = list;
    // The site's own tag words (its "tags" setting; the server puts them
    // here): the question is read with the same vocabulary as the events.
    // Also not one of DEFAULTS: without them, the built-in tags.
    if (isObj(raw) && isObj(raw.tags)) v.tags = raw.tags;
    // The site's own narrower words ("narrower"): { phrase: [narrower words
    // or phrases] }, added to EN.narrower. Not one of DEFAULTS either.
    if (isObj(raw) && isObj(raw.narrower)) {
      const n = {};
      for (const [head, list] of Object.entries(raw.narrower)) if (head.trim() && Array.isArray(list) && list.every((w) => typeof w === "string" && w.trim())) n[head.trim().toLowerCase()] = list.map((w) => w.trim().toLowerCase());
      if (Object.keys(n).length) v.narrower = n;
    }
    settingsCache.set(v, v);
    if (isObj(raw)) settingsCache.set(raw, v);
    return v;
  }

  let compiled = new WeakMap();
  function compile(v) {
    let c = compiled.get(v);
    if (c) return c;
    const we = /^(friday)(?: (\d{1,2}:\d\d))?$|^(saturday)$/i.exec(v.weekend_starts.trim()) || [, "friday", "17:00"];
    if (we[3]) we[1] = we[3];
    const ok = (n, lo, hi, d) => (Number.isInteger(n) && n >= lo && n <= hi ? n : d);
    c = { v, weekendDay: wdOf(we[1].toLowerCase()), weekendMin: we[2] && mins(we[2]) < DAY ? mins(we[2]) : 0, weekStart: wdOf(v.week_starts.toLowerCase()) ?? 1, nearest: v.next_weekday === "nearest", days: ok(v.default_days, 1, 366, 90), cheap: ok(v.cheap, 1, 10000, 10), times: {} };
    for (const [k, r] of Object.entries(v.times_of_day)) c.times[k] = r.split("-").map(mins);
    c.season = isObj(v.holiday_season) ? (() => { const f = holidayRule(v.holiday_season.from), t = holidayRule(v.holiday_season.to); return f && t ? { from: f, to: t } : null; })() : null;
    // The topics that are on (the list search.topics, else the shipped
    // ones), in order, each with what it worked out from the settings. A
    // topic that is off is not here, so none of it runs. (What a topic
    // declares is plain data, read once when it was added; only its hooks
    // are its own code, and each runs inside safe().)
    c.on = onFor(Array.isArray(v.topics) ? v.topics : null).map((t) => {
      const my = t.compile ? safe(t, "compile", [v]) : undefined;
      return [t, isObj(my) ? my : {}];
    });
    c.key = c.on.map(([t]) => t.name).join("|");
    c.state = stateOf(c.key);
    // The topics' subjects; a match() that fails finds nothing.
    c.subjects = {};
    for (const [t] of c.on)
      for (const [k, s] of Object.entries(t.subjects))
        c.subjects[k] = { label: s.label, match: (p) => { try { return s.match(p); } catch (error) { problem(t, "subjects." + k, error); return null; } } };
    const topicSyn = c.on.flatMap(([t]) => t.synonyms);
    c.holidays = [];
    const add = (names, rule) => {
      const list = names.map((n) => tokenize(n).map((t) => t.t).join(" ")).filter(Boolean);
      if (list.length && holidayRule(rule)) c.holidays.push({ name: names[0], names: list, rule });
    };
    if (v.holidays.builtin) for (const [n, r] of EN.holidays) add(n.split("|"), r);
    for (const [n, r] of Object.entries(v.holidays.extra)) add(isObj(r) ? [n, ...(Array.isArray(r.aliases) ? r.aliases.map(str) : [])] : [n], str(isObj(r) ? r.date : r));
    const names = c.holidays.flatMap((h, i) => h.names.map((n) => [n, i])).sort((a, b) => b[0].length - a[0].length);
    c.holidayIndex = new Map(names);
    c.holidaySrc = names.length ? names.map((n) => esc(n[0])).join("|") : "(?!)";
    const MON = EN.months.join("|");
    c.markerRe = new RegExp(`^(?:the )?(?:first (?:day|night) of |last day of )?(?:${c.holidaySrc})(?: (?:day|eve|begins|starts|ends|observed|holiday|weekend|(?:${MON}) \\d{1,2}|\\d{1,2}))*$`);
    // Synonyms: stem of a word or joined phrase -> the words it also finds.
    c.syn = new Map();
    c.phrases = new Set();
    const keyed = (w) => stem(w.replace(/[^\p{L}\p{N}]+/gu, ""));
    const link = (from, to, broader, spelled) => {
      const k = keyed(from), t = keyed(to), list = c.syn.get(k) || [];
      for (const w of [from, to]) if (/\s/.test(w.trim())) c.phrases.add(keyed(w));
      if (t !== k && !list.some((x) => x.s === t)) list.push(spelled ? { w: to, s: t, b: false, sp: true } : { w: to, s: t, b: !!broader });
      c.syn.set(k, list);
    };
    // (Other spellings first: they count as the word itself. Then the
    // built-in groups, the topics', the site's.)
    for (const group of EN.spellings) for (const a of group) for (const b of group) link(a, b, false, true);
    const groups = [...EN.same, ...topicSyn, ...v.synonyms];
    for (const group of groups) for (const a of group) for (const b of group) link(a, b);
    // A broader word's narrower words also belong to its equals ("xmas").
    for (const [head, list] of Object.entries(EN.broader))
      for (const h of [head, ...groups.filter((g) => g.includes(head)).flat()]) for (const b of list) link(h, b, true);
    for (const [head, list] of [...Object.entries(EN.narrower), ...Object.entries(v.narrower || {})]) for (const b of list) link(head, b, true);
    c.together = new Map();
    for (const group of EN.together) for (const a of group) c.together.set(keyed(a), group.filter((b) => b !== a));
    // Known words, for spelling corrections: the built-in words (whatever
    // topics are on) and the words of the topics that are on.
    c.lex = new Set();
    const lexText = [JSON.stringify(EN), KNOWN, ...c.on.map(([t]) => JSON.stringify([t.words, t.synonyms])), names.map((n) => n[0]).join(" "), JSON.stringify(v.synonyms), JSON.stringify(v.narrower || {})].join(" ").toLowerCase();
    for (const w of lexText.match(/[a-z]{3,}\??/g)) {
      if (!w.endsWith("?")) c.lex.add(w);
      else c.lex.add(w.slice(0, -1)).add(w.slice(0, -2));
    }
    c.lexStems = new Set([...c.lex].map(stem));
    // Words a slip may be corrected to: the reading's own words.
    const reading = JSON.stringify([EN.weekdays, EN.months, EN.dateWords, EN.groups, EN.allAges, EN.times, EN.settings]) + " " + names.map((n) => n[0]).join(" ");
    c.reading = new Set();
    for (const w of reading.toLowerCase().match(/[a-z]{3,}\??/g)) {
      if (!w.endsWith("?")) c.reading.add(w);
      else c.reading.add(w.slice(0, -1)).add(w.slice(0, -2));
    }
    // The shared tag vocabulary (tagwords.js), with the site's own words.
    c.tagv = tagVocabulary(v.tags);
    // The shared vocabulary's words: a slip may be corrected to one of them
    // though no event has it ("potery" is pottery, not listed).
    c.vocabWords = new Set();
    for (const ix of c.tagv ? [c.tagv.index, c.tagv.askIndex] : []) if (isObj(ix) && ix.one instanceof Map) for (const w of ix.one.keys()) if (/^\p{L}{4,}$/u.test(w)) c.vocabWords.add(w);
    c.freeOk = new RegExp(" (?:" + [EN.filler, ...Object.values(EN.groups).map((g) => g[2]), "totally|completely|entirely|always|is|are|anything|things"].join("|") + ") ");
    c.noFix = new Set([...STOP, ...(EN.filler.match(/[a-z]{3,}/g) || [])]);
    c.everyday = new Set([...EN.everyday.split(" "), ...(Array.isArray(v.everyday_words) ? v.everyday_words : []).map((w) => str(w).trim().toLowerCase()).filter((w) => /^\p{L}+$/u.test(w))]);
    compiled.set(v, c);
    return c;
  }

  // ------------------------------------------------------------ dates (days)
  // A day is a whole number (days since 1970-01-01); a moment is minutes
  // since then, on the site's wall clock. Wall-clock arithmetic is what makes
  // daylight-saving changes harmless: a day is always a day.
  function mkDay(y, m, d) {
    const t = Date.UTC(y, m - 1, d), x = new Date(t);
    return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? t / 864e5 : NaN;
  }
  function dayNum(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(s));
    return m ? mkDay(+m[1], +m[2], +m[3]) : NaN;
  }
  const dateOf = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
  const ymd = (n) => dateOf(n).split("-").map(Number);
  const wday = (n) => (((n + 4) % 7) + 7) % 7;
  const stamp = (m) => dateOf(Math.floor(m / DAY)) + "T" + hhmm(m - Math.floor(m / DAY) * DAY);
  const unstamp = (s) => dayNum(str(s).slice(0, 10)) * DAY + mins(str(s).slice(11));
  const fmt = (n) => { const [, m, d] = ymd(n); return `${WD_SHORT[wday(n)]} ${MON_SHORT[m - 1]} ${d}`; };
  const span = (a, b) => (a >= b ? fmt(a) : fmt(a) + " – " + fmt(b));
  const lastOfMonth = (y, m) => Date.UTC(y, m, 0) / 864e5;
  function easter(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    return mkDay(y, Math.floor((h + l - 7 * m + 114) / 31), ((h + l - 7 * m + 114) % 31) + 1);
  }
  const ORDINAL = { first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, "4th": 4, fifth: 5, "5th": 5, last: -1 };
  // Returns (year) => day, or null when the rule cannot be read.
  function holidayRule(rule) {
    const m = /^\s*(.*?)(?:\s+([+-])\s*(\d{1,2}))?\s*$/.exec(str(rule).toLowerCase());
    if (!m || !m[1]) return null;
    const shift = m[2] ? (m[2] === "-" ? -1 : 1) * +m[3] : 0, r = m[1];
    let f = null, x;
    if ((x = /^(\d{1,2})-(\d{1,2})$/.exec(r))) f = (y) => mkDay(y, +x[1], +x[2]);
    else if ((x = /^(\d{4})-(\d{2})-(\d{2})$/.exec(r))) f = (y) => (y === +x[1] ? mkDay(y, +x[2], +x[3]) : NaN);
    else if (r === "easter") f = easter;
    else if ((x = /^(\w+) before (\d{1,2})-(\d{1,2})$/.exec(r)) && EN.weekdays.includes(x[1])) {
      const wd = wdOf(x[1]);
      f = (y) => { const d = mkDay(y, +x[2], +x[3]); return d - 1 - ((wday(d - 1) - wd + 7) % 7); };
    }
    else if ((x = /^(\w+) (\w+) (?:of|in) (\w+)$/.exec(r)) && Object.hasOwn(ORDINAL, x[1]) && EN.weekdays.includes(x[2]) && EN.months.includes(x[3])) {
      const nth = ORDINAL[x[1]], wd = wdOf(x[2]), mo = EN.months.indexOf(x[3]) + 1;
      f = (y) => {
        if (nth < 0) { const l = lastOfMonth(y, mo); return l - ((wday(l) - wd + 7) % 7); }
        const first = mkDay(y, mo, 1), d = first + ((wd - wday(first) + 7) % 7) + (nth - 1) * 7;
        return ymd(d)[1] === mo ? d : NaN;
      };
    }
    if (!f || isNaN(f(2030)) && isNaN(f(2026)) && !/^\d{4}/.test(r)) return null;
    return (y) => f(y) + shift;
  }

  // --------------------------------------------------------------- tokens
  const TOKEN = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*|\p{Nd}+|[$€£+/:&–—-]/gu;
  // Accents are left out, in questions and events alike: "pokemon" finds
  // "Pokémon", "espanol" "Español".
  const PLAIN = /^[\x00-\x7f]*$/, MARKS = /\p{M}/gu;
  const fold = (s) => (PLAIN.test(s) ? s : s.normalize("NFD").replace(MARKS, "").normalize("NFC"));
  function tokenize(text, max = 80) {
    const out = [];
    for (const m of str(text).matchAll(TOKEN)) {
      const t = fold(m[0]).toLowerCase().replace(/['’]/g, "").replace(/[–—]/g, "-");
      if (t) out.push({ t, s: m.index, e: m.index + m[0].length });
      if (out.length >= max) break;
    }
    return out;
  }
  const flat = (text) => " " + tokenize(text, 400).map((t) => t.t).join(" ") + " ";
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // (Patterns are kept for reuse, at most 2,000: a topic may build them from
  // the question.)
  const reCache = new Map();
  const phrase = (src, flags = "g") => {
    let re = reCache.get(src + flags);
    if (!re && reCache.size >= 2000) reCache.clear();
    if (!re) reCache.set(src + flags, (re = new RegExp(" (?:" + src + ")(?= )", flags)));
    re.lastIndex = 0;
    return re;
  };
  // Light stemming, the same for questions and events: plurals, -ing, -ed,
  // a final e or y. "Storytimes" and "storytime" both become "storytim".
  function stem(word) {
    let s = str(word).toLowerCase();
    if (s.length <= 3) return s;
    if (s.endsWith("ies") && s.length > 4) s = s.slice(0, -3) + "i";
    else if (s.endsWith("sses")) s = s.slice(0, -2);
    else if (/(?:[sxz]|ch|sh)es$/.test(s) && s.length > 4) s = s.slice(0, -2);
    else if (s.endsWith("s") && !/(?:ss|us|is)$/.test(s)) s = s.slice(0, -1);
    if (s.length > 5 && s.endsWith("ing")) s = undouble(s.slice(0, -3));
    else if (s.length > 4 && s.endsWith("ed")) s = undouble(s.slice(0, -2));
    if (s.length > 3 && s.endsWith("y")) s = s.slice(0, -1) + "i";
    if (s.length > 3 && s.endsWith("e")) s = s.slice(0, -1);
    return s;
  }
  const undouble = (s) => (/([b-df-hj-km-np-rtv-z])\1$/.test(s) && !/[lsz]$/.test(s) ? s.slice(0, -1) : s);
  const keyOf = (s) => (s.endsWith("i") ? s.slice(0, -1) : s);
  const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu;
  const words = (text) => (fold(str(text)).toLowerCase().match(WORD) || []).map((w) => w.replace(/['’]/g, ""));
  const alnum = (c) => (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c > 127;
  // Where a word with this stem is in the (lower-case) text, or -1.
  function at(text, s) {
    const k = keyOf(s);
    if (!k) return -1;
    for (let i = text.indexOf(k); i !== -1; i = text.indexOf(k, i + 1)) {
      if (i > 0 && alnum(text.charCodeAt(i - 1))) continue;
      let j = i + k.length;
      while (j < text.length && alnum(text.charCodeAt(j))) j++;
      if (j - i <= k.length + 4 && stem(text.slice(i, j)) === s) return i;
    }
    return -1;
  }
  const inText = (text, s) => at(text, s) >= 0;
  // "boardgame" also finds "board game" and "board-game".
  function splitIn(text, w) {
    for (let k = 3; k <= w.length - 3; k++)
      for (const sep of [" ", "-"]) {
        const p = w.slice(0, k) + sep + w.slice(k);
        for (let i = text.indexOf(p); i !== -1; i = text.indexOf(p, i + 1))
          if ((i === 0 || !alnum(text.charCodeAt(i - 1))) && !alnum(text.charCodeAt(i + p.length) || 32)) return true;
      }
    return false;
  }
  // One typing slip apart: a letter added, left out, swapped with the next,
  // or replaced by a neighbouring key ("bsking" is "baking", "making" is not).
  const KEYS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
  const near = (x, y) => {
    const p = (ch) => { for (let r = 0; r < 3; r++) if (KEYS[r].includes(ch)) return [r, KEYS[r].indexOf(ch) + r * 0.4]; return [9, 99]; };
    const [a, b] = [p(x), p(y)];
    return Math.abs(a[0] - b[0]) <= 1 && Math.abs(a[1] - b[1]) <= 1.2;
  };
  // Letters that sound alike: vowels for each other ("karioke"), c and s
  // ("sciense"), c and k, s and z.
  const alike = (x, y) => (/[aeiouy]/.test(x) && /[aeiouy]/.test(y)) || /^(?:cs|sc|ck|kc|sz|zs)$/.test(x + y);
  // How small a slip from a to b is (within1): a doubled letter left out
  // or added ("potery", "stuf") 0.5; two letters swapped 0.8; any other
  // letter 1.
  // The words the events carry only in names (a school's, a town's, a
  // person's): in an organizer's or a place's name, or in capitals inside
  // a sentence of a description, and never in small letters in one
  // ("Streng", "Lakeside", "Hollow"; not "concert"). Built once per list.
  function properOf(v) {
    if (v.proper) return v.proper;
    const low = new Set(), named = new Set(v.named);
    for (const d of v.caps)
      for (const m of d.matchAll(/\p{L}+/gu)) {
        const w = m[0];
        if (/^\p{Ll}/u.test(w)) low.add(w);
        else if (w.length > 1 && w !== w.toUpperCase() && m.index > 0 && !/[.!?:;"“(\n•|-]\s*$/u.test(d.slice(Math.max(0, m.index - 4), m.index))) named.add(w.toLowerCase());
      }
    v.proper = new Set([...named].filter((w) => !low.has(w) && v.count.has(w)));
    return v.proper;
  }
  function slipCost(a, b) {
    const [s, l] = a.length < b.length ? [a, b] : [b, a];
    if (s.length !== l.length) {
      let i = 0;
      while (i < s.length && s[i] === l[i]) i++;
      return (i > 0 && l[i] === l[i - 1]) || l[i] === l[i + 1] ? 0.5 : 1;
    }
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    return a[i] === b[i + 1] && a[i + 1] === b[i] ? 0.8 : 1;
  }
  function within1(a, b) {
    if (a === b) return false;
    const la = a.length, lb = b.length;
    if (Math.abs(la - lb) > 1) return false;
    let i = 0;
    while (i < la && i < lb && a[i] === b[i]) i++;
    if (la === lb) return (a.slice(i + 1) === b.slice(i + 1) && (near(a[i], b[i]) || alike(a[i], b[i]))) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
    return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
  }
  // The word one slip away (a letter left out, added, swapped or replaced)
  // that completes a phrase the reading knows where the word as typed does
  // not: a holiday's name, a way of saying sign-up or drop-in, a tag of the
  // shared vocabulary ("story time"). Only a word the events or the reading
  // know is taken; the nearest first.
  function phraseSlip(c, t, vocab) {
    const w = t.t, i = c.T.indexOf(t);
    const known = (x) => c.S.lex.has(x) || (vocab && vocab.count.has(x));
    const abc = "abcdefghijklmnopqrstuvwxyz", cands = new Set();
    for (let k = 0; k <= w.length; k++) {
      if (k < w.length) cands.add(w.slice(0, k) + w.slice(k + 1));
      if (k + 1 < w.length) cands.add(w.slice(0, k) + w[k + 1] + w[k] + w.slice(k + 2));
      for (const x of abc) {
        cands.add(w.slice(0, k) + x + w.slice(k));
        if (k < w.length) cands.add(w.slice(0, k) + x + w.slice(k + 1));
      }
    }
    const list = [...cands].filter((x) => x !== w && x.length >= 3 && !STOP.has(x) && known(x)).sort();
    if (!list.length) return "";
    const joined = (x) => {
      const words = c.T.map((y, k) => (k === i ? x : y.t));
      let at = 1;
      const offs = words.map((y) => ((at += y.length + 1), at - y.length - 1));
      return { text: " " + words.join(" ") + " ", at: offs[i], end: offs[i] + x.length };
    };
    const srcs = [c.S.holidaySrc, EN.noSignUp, EN.signUp, EN.dropIn].filter(Boolean);
    const covers = (j, re) => [...j.text.matchAll(re)].some((m) => m.index < j.at && m.index + m[0].length >= j.end);
    const T = tagLib(), v = c.S.tagv;
    const tagged = (j) => {
      if (!T || !v || typeof T.tagsOfQuestion !== "function") return false;
      try {
        const hits = T.tagsOfQuestion(j.text, v);
        return Array.isArray(hits) && hits.some((h) => isObj(h) && h.start <= j.at && h.end >= j.end && (h.end - h.start) > j.end - j.at);
      } catch {
        return false;
      }
    };
    const before = joined(w);
    if (srcs.some((src) => covers(before, phrase(src))) || tagged(before)) return "";
    // The word whose phrase reaches furthest ("new yeas eve": "years",
    // which completes New Year's Eve, before "year", New Year's alone).
    const reach = (j) => {
      let n = 0;
      for (const src of srcs) for (const m of j.text.matchAll(phrase(src))) if (m.index < j.at && m.index + m[0].length >= j.end) n = Math.max(n, m[0].length);
      return n;
    };
    let best = "", most = 0;
    for (const x of list) {
      const j = joined(x), n = reach(j) || (tagged(j) ? 1 : 0);
      if (n > most) [best, most] = [x, n];
    }
    return best;
  }
  const MONEY_WORDS = `(?:${Object.keys(EN.moneyTens).join("|")})(?: (?:- )?(?:${Object.keys(EN.moneyUnits).slice(0, 9).join("|")}))?|(?:a |one )?hundred|${Object.keys(EN.moneyUnits).join("|")}`;
  const moneyOf = (s) => {
    const w = str(s).trim();
    if (/^\d+$/.test(w)) return +w;
    if (/hundred$/.test(w)) return 100;
    return w.split(/[\s-]+/).reduce((n, x) => n + (EN.moneyTens[x] || EN.moneyUnits[x] || 0), 0);
  };
  // A sport by the people who play it ("wrestlers", "swimmers") or its
  // nickname ("hoops"): the sport.
  const SPORT_FORMS = { wrestler: "wrestling", wrestlers: "wrestling", swimmer: "swimming", swimmers: "swimming", diver: "diving", divers: "diving", skier: "skiing", skiers: "skiing", bowler: "bowling", bowlers: "bowling", fencer: "fencing", fencers: "fencing", golfer: "golf", golfers: "golf", gymnast: "gymnastics", gymnasts: "gymnastics", cheerleader: "cheerleading", cheerleaders: "cheerleading", hoops: "basketball", ballers: "basketball", hoopers: "basketball", sprinters: "track", rowers: "rowing", skaters: "skating", wrestle: "wrestling", wrestles: "wrestling" };
  // Sports and teams named: then the verbs of a fixture ("face", "take
  // on", "go up against", "versus") are no words to find.
  const SPORT_NAMED = /^(?:basketball|bball|soccer|football|hockey|lacrosse|lax|baseball|softball|wrestling|swimming|swim|diving|track|volleyball|tennis|cheerleading|bowling|golf|fencing|skiing|gymnastics|rowing|varsity|jv|modified|team|teams)$/;
  const INFORMAL = { nite: "night", nites: "nights", tonite: "tonight", wk: "week", wks: "weeks", wknd: "weekend", wknds: "weekends", wkend: "weekend", wkends: "weekends", tmrw: "tomorrow", tmw: "tomorrow", tmrow: "tomorrow" };
  // A misspelt day, month, "tomorrow" or "tonight" ("saterday", "wendsday",
  // "febuary", "tommorow"): that word. The same first letter; one slip (as
  // in within1) for a short word, two of any kind (a letter left out,
  // added, swapped or replaced) for a word of seven letters or more.
  const DATE_FORMS = [...EN.weekdays, ...EN.weekdays.map((d) => d + "s"), ...EN.months.filter((m) => m.length >= 5), "tomorrow", "tonight", "weekend", "weekends"];
  function editDistance(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++)
      for (let j = 1; j <= b.length; j++) {
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    return d[a.length][b.length];
  }
  function dateSlip(w) {
    let best = "", score = Infinity;
    if (DATE_FORMS.includes(w)) return "";
    for (const x of DATE_FORMS) {
      if (x === w || x[0] !== w[0]) continue;
      const n = w.length >= 7 && x.length >= 7 ? editDistance(w, x) : within1(w, x) ? 1 : 9;
      if (n <= 2 && n < score) [best, score] = [x, n];
    }
    return best;
  }
  // The filler or generic word one slip away (a letter left out, added,
  // swapped or next to it on the keyboard), or "". A word that is one of
  // them already ("shows", "classes") is not a slip; one that shares a
  // generic word's stem only is a slip of a filler word ("activitys"). A
  // letter added at the end is a slip only when it is an s ("activitys");
  // otherwise it makes another word ("shown", "classy").
  function slipOf(w) {
    if (sayLittle(w)) return "";
    const generic = GENERIC.has(stem(w));
    const abc = "abcdefghijklmnopqrstuvwxyz", out = new Set();
    for (let i = 0; i <= w.length; i++) {
      if (i < w.length) out.add(w.slice(0, i) + w.slice(i + 1));
      if (i + 1 < w.length) out.add(w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2));
      for (const x of abc) {
        out.add(w.slice(0, i) + x + w.slice(i));
        if (i < w.length) out.add(w.slice(0, i) + x + w.slice(i + 1));
      }
    }
    return [...out].filter((x) => x.length > 2 && (generic ? FILLER_ONE.test(x) : sayLittle(x)) && within1(w, x) && (x !== w.slice(0, -1) || w.endsWith("s"))).sort((a, b) => FILLER_ONE.test(b) - FILLER_ONE.test(a) || a.localeCompare(b))[0] || "";
  }

  // ------------------------------------------------------------- events
  // What counts as free: the same rule as the page's "Free" button. Text that
  // starts with "Free" or "$0" and names no other price.
  function isFree(cost) {
    const s = str(cost);
    return /^(free|\$?0(?:\.00)?)(?:\s|$)/i.test(s) && !/(?:[$€£]\s*(?:[1-9]\d*|0\.\d*[1-9])|\b(?:USD|EUR|GBP)\s*[1-9]|\b[1-9]\d*(?:\.\d+)?\s*(?:dollars?|euros?|pounds?))/i.test(s);
  }
  function costOf(v) {
    const s = str(v);
    if (!s.trim()) return { kind: "unknown" };
    if (isFree(s)) return { kind: "free", max: 0 };
    const nums = [...s.matchAll(/[$€£]\s*(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s*(?:dollars?|usd|euros?|pounds?)\b|\b(?:usd|eur|gbp)\s*(\d[\d,]*(?:\.\d+)?)/gi)].map((m) => parseFloat((m[1] || m[2] || m[3]).replace(/,/g, "")));
    if (nums.length) return { kind: "priced", max: Math.max(...nums), all: nums };
    if (/^\s*(?:paid|ticketed|tickets?\s+required|admission\s+fee|fee\s+required)\b/i.test(s))
      return { kind: "priced", max: Infinity, all: [] };
    return { kind: "unknown" };
  }
  // The text the search looks at, in a fixed order.
  function textOf(e) {
    if (!isObj(e)) return "";
    const list = (v) => (Array.isArray(v) ? v.map(str).filter(Boolean).join(", ") : str(v));
    return [e.title, list(e.tags), e.organizer, e.source, e.location, e.description, list(e.ages), e.audience].map(str).filter(Boolean).join("\n");
  }
  let groupRe = null;
  const SPAN = (g) => (g === "all" ? [0, 120] : EN.groups[g][1]);
  // The group a range of ages belongs to, by its middle.
  const groupOf = (r) => { const m = r[1] >= 100 ? r[0] : (r[0] + r[1]) / 2; return m <= 2 ? "babies" : m <= 5 ? "young" : m < 13 ? "kids" : m < 18 ? "teens" : m >= 55 ? "older" : "adults"; };
  // Who a text says an event is for: { groups, spans } (spans: ages in
  // years). A group after "no", "not", "without" or "except" ("No children
  // or pets") and anything in a sentence about prices ("Kids eat free",
  // "$5 for ages 65+") is not counted. Grades count as children's groups.
  function audienceOf(text, hints) {
    if (!groupRe) {
      const names = Object.keys(EN.groups);
      const src = (h) => [...names.map((g) => (h && EN.hints[g] ? EN.hints[g] + "|" : "") + EN.groups[g][2]), EN.allAges].map((s) => "(" + s + ")").join("|");
      groupRe = [phrase(src(false)).source, phrase(src(true)).source].map((s) => new RegExp(s, "g"));
      groupRe.names = [...names, "all"];
    }
    const out = { groups: new Set(), spans: [], nums: [] }, re = groupRe[hints ? 1 : 0];
    const add = (g, span) => {
      out.groups.add(g);
      if (g === "all") return; // for everyone: "may suit", see ageFit
      out.spans.push(span || SPAN(g));
      if (span) out.nums.push(span);
    };
    for (const clause of str(text).split(/[.;!?()\[\]\n]+/)) {
      if (!/[\p{L}\p{N}]/u.test(clause) || /\bfree\b|[$€£]|\bdiscount|\bprices?\b|\bhalf\b|\beats?\b|\bcost/i.test(clause)) continue;
      const f = flat(clause);
      const negated = (i) => / (?:no|not|without|except|excluding)(?: [^ ]+){0,2} ?$/.test(f.slice(Math.max(0, i - 40), i + 1));
      re.lastIndex = 0;
      for (const m of f.matchAll(re)) if (!negated(m.index)) for (let i = 1; i < m.length; i++) if (m[i] !== undefined) add(groupRe.names[i - 1]);
      const r = rangeIn(clause);
      if (r && !negated(f.search(/ \d/))) add(groupOf(r), r);
      const g = / grades? (k|\d{1,2})(?: (?:-|to|through) (k|\d{1,2}))? /.exec(f);
      if (g && !negated(g.index)) {
        // Grades as rough ages (kindergarten at 5), only to compare ages.
        const lo = g[1] === "k" ? 0 : +g[1], hi = g[2] ? (g[2] === "k" ? 0 : +g[2]) : lo;
        add((lo + hi) / 2 <= 4 ? "kids" : (lo + hi) / 2 <= 8 ? "tweens" : "teens", [lo + 5, hi + 6]);
      }
    }
    return out;
  }
  const groupsIn = (text, hints) => audienceOf(text, hints).groups;
  function rangeIn(text) {
    const s = flat(text);
    let m = / (?:ages? )?(\d{1,2}) (?:-|to|through) (\d{1,3}) (?:months?|mos?) /.exec(s);
    if (m && +m[1] <= +m[2]) return [Math.floor(+m[1] / 12), Math.ceil(+m[2] / 12)];
    if ((m = / ages? (\d{1,2}) (?:-|to|through) (\d{1,2}) /.exec(s)) && +m[1] <= +m[2]) return [+m[1], +m[2]];
    // "Birth to 4 years old", "3-6 year olds".
    if ((m = / (?:from )?birth (?:-|to|through|until) (\d{1,2})(?: (?:years?|yrs?))? /.exec(s))) return [0, +m[1]];
    if ((m = / (\d{1,2}) (?:-|to|through) (\d{1,2}) (?:- )?(?:years?|yrs?) (?:- )?olds? /.exec(s)) && +m[1] <= +m[2]) return [+m[1], +m[2]];
    if ((m = / (\d{1,2}) (?:\+|and (?:up|older|over)) /.exec(s))) return [+m[1], 120];
    if ((m = / (?:under|younger than) (\d{1,2}) /.exec(s)) && +m[1] > 0) return [0, +m[1] - 1];
    return null;
  }
  const age = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(+v) ? null : +v);
  // Stems of the words in a text, and of each pair joined ("board game"
  // also gives "boardgame"). Places and organizers repeat, so those are kept.
  const sets = new Map();
  function wordSet(text, raw, keep) {
    let set = keep && sets.get(text);
    if (!set) {
      set = new Set();
      const ws = words(text);
      for (let i = 0; i < ws.length; i++) {
        set.add(stem(ws[i]));
        if (i) set.add(stem(ws[i - 1] + ws[i]));
        // "board of education": the phrase with and without its "of".
        if (i > 1 && ws[i - 1] === "of") set.add(stem(ws[i - 2] + "of" + ws[i])).add(stem(ws[i - 2] + ws[i]));
      }
      set.raw = ws.filter((w) => /^\p{L}{3,}$/u.test(w));
      if (keep && sets.size < 5000) sets.set(text, set);
    }
    for (const w of set.raw) raw.add(w);
    return set;
  }
  // What is worked out from the events is kept per set of topics that are on
  // (a topic's prep and scan add to it), so a topic that is off leaves no
  // trace: "school-calendar|school-sports" -> { prep: event -> its working
  // copy, vocab: events array -> vocabulary }.
  let states = new Map();
  function stateOf(key) {
    let st = states.get(key);
    if (!st) states.set(key, (st = { prep: new WeakMap(), vocab: new WeakMap() }));
    return st;
  }
  // The compiled settings in effect while read(), run(), inWindow() or
  // vocabulary() works; outside them, every topic loaded is on.
  let ACTIVE = null, allOn = null;
  const active = () => ACTIVE || allOn || (allOn = compile(settings(undefined)));
  function within(S, fn) {
    const before = ACTIVE;
    ACTIVE = S;
    try {
      return fn();
    } finally {
      ACTIVE = before;
    }
  }
  // Everything search needs from one event, worked out once and kept for as
  // long as the event object lives.
  function prep(e) {
    const S = active(), cache = S.state.prep;
    let p = cache.get(e);
    if (p) return p;
    p = { ok: false };
    try {
      const d0 = dayNum(e.date);
      if (!isNaN(d0)) build(e, p, d0, S);
    } catch {
      p = { ok: false };
    }
    cache.set(e, p);
    return p;
  }
  function build(e, p, d0, S) {
    let d1 = dayNum(e.end_date);
    if (isNaN(d1) || d1 < d0) d1 = d0;
    d1 = Math.min(d1, d0 + 400);
    const t0 = e.all_day === true ? NaN : mins(e.time), t1 = mins(e.end_time);
    Object.assign(p, { ok: true, d0, d1 });
    // A timed event is one span: from its time on its date to its end time
    // on its end date ("Friday 5 pm to Sunday 6 pm"), all day in between.
    if (isNaN(t0)) p.untimed = true;
    else if (d1 === d0) Object.assign(p, { s: d0 * DAY + t0, e: d0 * DAY + (t1 > t0 ? t1 : t0 + ASSUMED) });
    else Object.assign(p, { s: d0 * DAY + t0, e: Math.max(d1 * DAY + (isNaN(t1) ? DAY : t1), d0 * DAY + t0 + 1) });
    const title = str(e.title), tags = Array.isArray(e.tags) ? e.tags.map(str).join(" , ") : "";
    // A notice: a closing, opening hours; or a day's marker, an untimed
    // entry whose title is only a holiday's name ("Christmas", "Kwanzaa
    // Ends", "First Night of Hanukkah").
    const plain = tokenize(title).map((t) => t.t).join(" ");
    p.marker = !!p.untimed && S.markerRe.test(plain);
    p.notice = NOTICE_TITLE.test(title) || p.marker;
    p.raw = new Set();
    p.tt = wordSet(title, p.raw);
    p.tg = wordSet(tags, p.raw);
    p.to = wordSet([e.organizer, e.source, e.category, str(e.source_key).replace(/[_-]/g, " ")].map(str).join(" , "), p.raw, true);
    // Strip a street-number + street-name segment after a comma when a venue
    // precedes it ("Maple Library, 53 Riverton Ave, Maple, NY") so searching
    // "Riverton library" does not match a nearby venue on Riverton Ave.
    const locRaw = str(e.location);
    const locForWords = locRaw.includes(",")
      ? locRaw
          .split(",")
          .map((part, idx) =>
            idx > 0 &&
            /^\s*\d+[A-Za-z]?\s+[\p{L}\d\s.'-]+?\b(?:st|street|rd|road|ave|avenue|dr|drive|ln|lane|blvd|boulevard|pl|place|ct|court|way|pkwy|parkway|cir|circle|ter|terrace|hwy|highway|rte|route)\b\.?\s*$/iu.test(
              part,
            )
              ? ""
              : part,
          )
          .filter(Boolean)
          .join(", ")
      : locRaw;
    p.tl = wordSet(locForWords, p.raw, true);
    p.desc = fold(str(e.description)).toLowerCase();
    p.titleText = fold(title).toLowerCase();
    // Words of the title that are only there as part of its place's or
    // organizer's name ("Winter Walk at Pine Hollow Wildlife Sanctuary" at
    // "Pine Hollow Wildlife Sanctuary"): two or more words in a row that the
    // place or organizer has too, every time the word is in the title.
    p.venue = venueWords(words(title), [str(e.location), str(e.organizer)].filter(Boolean).map((x) => words(x)));
    // Each tag as a whole ("Board Meetings" -> "boardmeet"): a question that
    // names the whole tag counts more than one word of a broad tag.
    p.tagKeys = new Set((Array.isArray(e.tags) ? e.tags : []).map((t) => stem(words(t).join(""))));
    // Every field in one lower-case text, to rule events out quickly.
    p.head = fold([title, tags, e.organizer, e.source, e.category, e.location].map(str).join(" \n ")).toLowerCase();
    p.all = p.head + " \n " + p.desc;
    p.cost = costOf(e.cost);
    p.setting = str(e.setting) || "unknown";
    p.key = title.toLowerCase().replace(/\s+/g, " ").trim() + "|" + str(e.location).toLowerCase().replace(/\s+/g, " ").trim();
    p.ev = e;
    // Each topic that is on may add to it (a school game runs two hours). A
    // prep that fails is undone; the event stays.
    for (const [t] of S.on) if (typeof t.prep === "function") safe(t, "prep", [p], snap(p));
  }
  // Who an event is for, worked out the first time a question asks. Every
  // entry of `ages` counts ("Tweens (grades 5-8)", "Teens"); a stated range
  // in years also names the groups it covers.
  function who(p) {
    if (p.stated) return p;
    const e = p.ev, listed = (Array.isArray(e.ages) ? e.ages : []).map(str).filter(Boolean);
    // `audience` is often the first word of an `ages` entry ("Little").
    const entries = [...listed, ...[str(e.audience)].filter((a) => a && !listed.some((t) => t.toLowerCase().startsWith(a.toLowerCase())))];
    const lo = age(e.age_min), hi = age(e.age_max);
    p.range = lo !== null || hi !== null ? [lo ?? 0, hi ?? 120] : null;
    p.stated = new Set();
    p.spans = [];
    p.nums = [];
    // Within one entry, stated years or grades are more exact than its
    // group word ("Big Kids (grades K-4)").
    for (const t of entries) {
      const a = audienceOf(t, false);
      for (const g of a.groups) p.stated.add(g);
      p.spans.push(...(a.nums.length ? a.nums : a.spans));
      p.nums.push(...a.nums);
    }
    // "Everyone" (or "all welcome") with no word for children or families:
    // open to anyone, which may suit a family, after those for families or
    // all ages.
    p.everyone = entries.some((t) => /\b(?:everyone|all welcome)\b/i.test(t)) && !entries.some((t) => /\b(?:all ages|any age|famil|kids?|child|children)\b/i.test(t));
    const n = audienceOf(str(e.title) + " . " + (Array.isArray(e.tags) ? e.tags.map(str).join(" . ") : ""), true);
    p.named = n.groups;
    p.nspans = n.nums.length ? n.nums : n.spans;
    p.nnums = n.nums;
    return p;
  }

  // Words the events use, for spelling corrections, and what each topic that
  // is on keeps from the whole list (school closing days, the sports of the
  // games). Kept per events array. settings (optional): the site's search
  // settings, for which topics are on; default every topic loaded.
  function vocabulary(events, raw) {
    if (raw !== undefined) return within(compile(settings(raw)), () => vocabulary(events));
    if (!Array.isArray(events)) return null;
    const S = active(), cache = S.state.vocab;
    let v = cache.get(events);
    if (v && v.n === events.length) return v;
    v = { n: events.length, count: new Map(), descs: [], places: new Set(), names: new Map(), titles: [], titleDays: [], caps: [], named: new Set() };
    const list = [];
    // The events' names (titles, organizers, the first part of a location),
    // as words, each with the days it is on: by every word in it.
    const seqs = new Map();
    const addName = (text, d) => {
      const toks = nameToks(text);
      if (toks.length < 2) return;
      const k = toks.join(" ");
      let n = seqs.get(k);
      if (!n) {
        seqs.set(k, (n = { toks, days: [] }));
        for (const w of new Set(toks)) (v.names.get(w) || v.names.set(w, []).get(w)).push(n);
      }
      n.days.push(d);
    };
    for (const e of events) {
      if (!isObj(e)) continue;
      const p = prep(e);
      if (!p.ok) continue;
      list.push(p);
      for (const w of p.raw) v.count.set(w, (v.count.get(w) || 0) + 1);
      for (const w of p.tl.raw) v.places.add(stem(str(w).toLowerCase()));
      addName(e.title, p.d0);
      addName(e.organizer, p.d0);
      addName(str(e.location).split(",")[0], p.d0);
      for (const w of [...nameToks(e.organizer), ...nameToks(str(e.location).split(",")[0])]) v.named.add(w);
      // (The titles, organizers and places as words; the descriptions as
      // written, for names in capitals: see assemble.)
      v.titles.push([e.title, e.organizer, str(e.location).split(",")[0]].map((x) => nameToks(x).join(" ")).join(" | "));
      v.titleDays.push(p.d0);
      if (typeof e.description === "string") v.caps.push(e.description.slice(0, 4000));
      if (p.desc) v.descs.push(p.desc);
    }
    v.stems = new Set([...v.count.keys()].map(stem));
    // A scan that fails is undone.
    for (const [t] of S.on) if (typeof t.scan === "function") safe(t, "scan", [v, list], snap(v));
    cache.set(events, v);
    return v;
  }

  // ------------------------------------------------------------------ read
  const MON_RE = "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec";
  const MON_SAFE = "january|february|april|june|july|august|september|october|november|december|jan|feb|apr|jun|jul|aug|sept?|oct|nov|dec";
  const WDF = "sunday|monday|tuesday|wednesday|thursday|friday|saturday";
  // Words that may follow an hour (a date or time word), and words for a
  // group that a number after is an age ("kids from 3 to 5").
  const TIME_NEXT = new RegExp(`^(?:o|oclock|ish|pm|am|tonite|morning|afternoon|evening|night|nights|daily|${EN.dateWords.split(" ").join("|")}|(?:${WDF}|${EN.months.join("|")})s?|sun|mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)$`);
  const AGE_LEAD = /^(?:kids?|children|child|boys|girls|toddlers?|babies|baby|teens?|tweens?|ages?|aged|grades?|students|youths?|olds)$/;
  const WD = `${WDF}|tues?|weds?|thurs?|thu|fri|sat|sun|mon`;
  const WD_WORD = new RegExp(`^(?:${WD}|sat|sun|mon|wed)$`);
  const monOf = (s) => { const i = "janfebmaraprmayjunjulaugsepoctnovdec".indexOf(str(s).slice(0, 3)); return i % 3 === 0 && i >= 0 && /^[a-z]+$/.test(s) && (s.length <= 4 || EN.months[i / 3] === s) ? i / 3 + 1 : 0; };
  const numOf = (s) => (/^\d{1,3}$/.test(s) ? +s : Object.hasOwn(EN.numbers, s) ? EN.numbers[s] : NaN);

  // Reads a question. options: { now (Date, ms or ISO text; required),
  // timezone (IANA, default UTC), settings (the site's "search" settings),
  // events (optional: the events, for spelling corrections) }.
  function read(text, options = {}) {
    const o = isObj(options) ? options : {};
    const now = o.now instanceof Date ? o.now : o.now !== undefined && o.now !== null ? new Date(o.now) : null;
    if (!now || isNaN(now)) throw new TypeError("CalendarSearch.read needs options.now");
    const sv = settings(o.settings), S = compile(sv);
    const q = guarded(() => {
      const kept = keepProblems();
      try {
        return within(S, () => readWith(text, o, now, sv, S));
      } catch (error) {
        return without(error, "read", sv, kept, (v, S2) => within(S2, () => readWith(text, o, now, v, S2)));
      }
    });
    if (!o.hourPick && Array.isArray(o.events) && o.events.length && isObj(q) && q.bare_hour) return pickHour(text, q, o);
    if (!o.reading && Array.isArray(o.events) && o.events.length && isObj(q) && typeof q.other_reading === "string" && q.other_reading) return bothReadings(text, q, o);
    if (!o.either && Array.isArray(o.events) && o.events.length && isObj(q) && q.any && !q.also) eitherReadings(text, q, o);
    if (!o.noOffer && Array.isArray(o.events) && o.events.length && isObj(q)) offerOtherDays(q, o);
    return q;
  }
  // "Or" between two things asked: either is a full answer. Each side is
  // read as its own question with the rest of it ("where can adults play
  // cards or board games on a friday": adults playing cards on Friday, or
  // adults playing board games on Friday), and run() answers with both
  // (q.either). A single word before "or" and a phrase after it that ends
  // in a kind of event share that ending ("card or board game nights": card
  // game nights or board game nights; "pottery or painting class"); not
  // otherwise ("yoga or tai chi"). With no answer on either side, the
  // question is answered as read, any word of either side counting.
  const EITHER_HEAD = /^(?:games?|nights?|class|classes|clubs?|concerts?|shows?|lessons?|workshops?|groups?|camps?|meetings?|walks?|tours?|talks?|events?|programs?|sessions?|parties|party|festivals?|fairs?|markets?|sales?|nights?|days?|hours?|times?|meetups?)$/;
  function eitherReadings(text, q, o) {
    try {
      const t = str(text), ors = [...t.matchAll(/(^|[^\p{L}\p{N}])or(?=$|[^\p{L}\p{N}])/giu)];
      if (ors.length !== 1) return;
      const at = ors[0].index + ors[0][1].length;
      const subj = (Array.isArray(q.chips) ? q.chips : []).filter((ch) => (ch.kind === "words" || ch.kind === "tag") && typeof ch.text === "string" && ch.text.trim());
      const low = t.toLowerCase(), word = (i) => i >= 0 && i < t.length && /[\p{L}\p{N}]/u.test(t[i]);
      // The things asked right before "or" and right after it, next to it.
      let ls = at, k = t.slice(0, at).replace(/\s+$/, "").length;
      for (;;) {
        const ch = subj.find((x) => { const n = x.text.length; return k - n >= 0 && low.slice(k - n, k) === x.text.toLowerCase() && !word(k - n - 1); });
        if (!ch) break;
        ls = k - ch.text.length;
        k = t.slice(0, ls).replace(/\s+$/, "").length;
      }
      const le = t.slice(0, at).replace(/\s+$/, "").length;
      let re = at + 2, j = re + (t.slice(re).length - t.slice(re).replace(/^\s+/, "").length);
      const rs = j;
      for (;;) {
        const ch = subj.find((x) => { const n = x.text.length; return low.slice(j, j + n) === x.text.toLowerCase() && !word(j + n); });
        if (!ch) break;
        re = j + ch.text.length;
        j = re + (t.slice(re).length - t.slice(re).replace(/^\s+/, "").length);
      }
      if (ls >= le || re <= rs) return;
      const left = t.slice(ls, le), right = t.slice(rs, re);
      const lw = tokenize(left).map((x) => x.t).filter((w) => /^[\p{L}\p{N}]/u.test(w)), rw = tokenize(right).map((x) => x.t).filter((w) => /^[\p{L}\p{N}]/u.test(w));
      const share = lw.length === 1 && rw.length >= 2 && EITHER_HEAD.test(rw[rw.length - 1]) && !EITHER_HEAD.test(lw[0]);
      const one = share ? `${left} ${right.replace(/^\S+\s+/, "")}` : left;
      const tidy = (s) => s.replace(/\s+/g, " ").trim();
      const a = read(tidy(t.slice(0, ls) + one + t.slice(re)), { ...o, either: true, noOffer: true });
      const b = read(tidy(t.slice(0, ls) + right + t.slice(re)), { ...o, either: true, noOffer: true });
      if (!isObj(a) || !isObj(b) || a.any || b.any) return;
      q.either = [a, b];
      // The label names both: "“card game nights” or “board game nights”".
      const la = a.chips.map((ch) => ch.label), lb = b.chips.map((ch) => ch.label);
      const onlyA = la.filter((x) => !lb.includes(x)), onlyB = lb.filter((x) => !la.includes(x));
      if (onlyA.length && onlyB.length && a.label.includes(onlyA.join(" · "))) q.label = a.label.replace(onlyA.join(" · "), `${onlyA.join(" · ")} or ${onlyB.join(" · ")}`);
    } catch {}
  }
  // An hour with no am or pm ("concert at 8", "after 9"): read by what the
  // events do. When events that answer the rest of the question are at that
  // hour in the evening and none in the morning, it is the evening; the
  // other way round, the morning; when both or neither, the afternoon or
  // evening. The label says which was taken, and the other is offered as
  // the reading's alternative when it has answers ("8 am").
  function pickHour(text, q, o) {
    const b = q.bare_hour;
    let am, pm;
    try {
      am = read(text, { ...o, hourPick: "am" });
      pm = read(text, { ...o, hourPick: "pm" });
    } catch {
      return q;
    }
    const full = (x) => run(x, o.events, { relax: false, limit: 50 }).results.filter((r) => r.tier === 1).length;
    const na = full(am), np = full(pm);
    const [pick, other, side] = na && !np ? [am, pm, "pm"] : [pm, am, "am"];
    if (!pick.alternative && (side === "am" ? na : np)) {
      const t = str(text);
      pick.alternative = { label: other.chips.filter((ch) => ch.kind === "time").map((ch) => ch.label).join(" ") || side, text: t.slice(0, b.end) + " " + side + t.slice(b.end), when: null };
    }
    return pick;
  }
  // Words that read two ways ("Lakeside games": the school's games against
  // Lakeside, or game nights in Lakeside; a topic says so by naming its
  // reading in q.other_reading): both are read, and each is tried on the
  // events. When only one holds answers, it is the reading; when both do,
  // the reading is the first with the other in q.also, the label names
  // both, and run() shows the answers of both (each says why it is there).
  function bothReadings(text, a, o) {
    const name = a.other_reading;
    let b;
    try {
      b = read(text, { ...o, reading: name, noOffer: true });
    } catch {
      return a;
    }
    delete a.other_reading;
    if (!isObj(b) || b.other_reading === undefined) return a;
    delete b.other_reading;
    // (Each holds when it has an answer with every word it asks for, in
    // either tier: a word of a place counted lower never hides a reading.)
    const holds = (q) => run(q, o.events, { relax: false, limit: 50 }).whole === true;
    const ha = holds(a), hb = holds(b);
    if (hb && !ha) return b;
    if (!(ha && hb)) return a;
    a.also = b;
    // The part of the reading with the word read both ways says so
    // ("“lakeside games” or school games").
    const both = isObj(b.both) ? b.both : null, extra = both ? str(b.both.label) : "";
    const chip = both && a.chips.find((ch) => (" " + tokenize(str(ch.text)).map((t) => t.t).join(" ") + " ").includes(" " + str(both.word) + " "));
    if (chip && extra) {
      const was = chip.label;
      chip.label = `${was} or ${extra}`;
      a.label = a.label.replace(was, chip.label);
    } else a.label += ` · or ${extra || b.label}`;
    delete b.both;
    return a;
  }
  // A subject asked on a date, a weekday or at a time of day with no full
  // answer then ("pilates on wednesday", "pottery tuesday night", "comedy
  // at 9"): the answer says so, and the same question on other days (or at
  // other times) is offered as the reading's alternative ("pottery night on
  // other days (3), next Sat Dec 12"), the link the page shows. The other
  // days are never listed as answers. Counted are full answers only, never
  // on the days asked; an alternative the reading has already ("this
  // Tuesday" for "next Tuesday") stays only when it has full answers
  // itself: an empty one is never offered.
  function offerOtherDays(q, o) {
    try {
      if (q.note || q.ended || (q.alternative && q.alternative.other_days)) return;
      // (Only people asked, "teens thursday night": nothing then is no full
      // answer then; the events that do not state ages are not offered.)
      const subject = (x) => x.words.length || (Array.isArray(x.tags) && x.tags.length) || x.subjects.length;
      const people = !subject(q) && isObj(q.audience);
      if (!subject(q) && !people) return;
      const chips = Array.isArray(q.chips) ? q.chips : [];
      const dateChip = q.dated ? chips.find((x) => x.kind === "when" || x.kind === "weekdays") : null;
      const timeChip = chips.find((x) => x.kind === "time");
      if (!dateChip && !timeChip) return;
      const full = (r) => r.results.filter((x) => x.tier === 1);
      if (full(run(q, o.events, { relax: false, limit: 50 })).length) return;
      if (q.alternative) {
        let held = false;
        try {
          held = full(run(read(str(q.alternative.text), { ...o, noOffer: true }), o.events, { relax: false, limit: 50 })).length > 0;
        } catch {}
        if (held) return;
        q.alternative = null;
      }
      // (The words left, without punctuation and a dangling "on a": "bingo
      // on a monday".)
      const bare = (t) => str(t).replace(/[^\p{L}\p{N}\s'’&$-]+/gu, " ").replace(/\s+/g, " ").replace(/(?:\s+(?:on|a|an|the|for|this|next|at|in|of|during|over))+\s*$/i, "").trim();
      const cut = (t, part) => bare(str(t).replace(str(part), " "));
      const asked = new Set();
      for (const w of Array.isArray(q.when) && dateChip ? q.when : []) for (let d = dayNum(w.from); d <= dayNum(w.to); d++) asked.add(dateOf(d));
      const tries = [];
      if (dateChip) {
        const without = bare(dateChip.without);
        // A weekday named ("teens thursday night"): the same weekday in the
        // weeks after first ("teens on other Thursdays"); then any day; then,
        // with a time of day too, any day and time.
        const day = tokenize(str(dateChip.text)).map((t) => t.t).find((w) => EN.weekdays.includes(w));
        if (day) tries.push([tokenize(bare(q.text)).map((t) => (t.t === day ? day + "s" : t.t)).join(" "), `${without} on other ${cap(day)}s`]);
        if (without) tries.push([without, `${without} on other days`]);
        if (timeChip && without) {
          const neither = cut(without, timeChip.text);
          if (neither) tries.push([neither, `${neither} on other days and times`]);
        }
      } else {
        const without = bare(timeChip.without);
        if (without) tries.push([without, `${without} at other times`]);
      }
      // (A weekday alone, "home basketball saturday", not a date written:
      // see offerNextDay.)
      const chipToks = dateChip ? tokenize(str(dateChip.text)) : [];
      const bareDay = chipToks.some((t) => EN.weekdays.includes(t.t)) && chipToks.every((t) => !/\d/.test(t.t) && !monOf(t.t));
      const lastAsked = [...asked].sort().pop() || "";
      for (const [text, say] of tries) {
        const other = read(text, { ...o, noOffer: true });
        if (other.dated || !(subject(other) || (people && isObj(other.audience)))) continue;
        const found = full(run(other, o.events, { relax: false }));
        const dates = found.map((x) => x.date).filter((d) => d && !asked.has(d));
        if (!dates.length) continue;
        const first = dates.sort()[0];
        q.alternative = { label: `${say} (${dates.length}), next ${fmt(dayNum(first))}`, text, when: other.when[0] ? { from: other.when[0].from, to: other.when[0].to, start: other.when[0].start, end: other.when[0].end } : null, other_days: true };
        // (The next day after the one asked: "Next: Sat Dec 12", never a
        // day before it.)
        // (A day with only a canceled or postponed event is not it.)
        // (Only the same weekday: "Nothing this Saturday. Next: Sat Dec
        // 12."; another weekday stays the link alone.)
        const after = found.filter((x) => !/cancel|postpon/i.test(str(x.status))).map((x) => x.date).filter((d) => d && d > lastAsked).sort()[0];
        const sameDay = !!after && EN.weekdays[wday(dayNum(after))] === tokenize(str(dateChip.text)).map((t) => t.t).find((w) => EN.weekdays.includes(w));
        if (bareDay && sameDay && !q.school) offerNextDay(q, o, bare(dateChip.without), after, dateChip);
        return;
      }
    } catch {
      // (An offer that cannot be worked out is not made.)
    }
  }
  // A weekday alone with nothing on the coming one ("free concert friday"
  // with no free concert this Friday): besides the link to the other days,
  // run() lists the next day that has full answers, lower, said so
  // ("Nothing this Friday. Next: Fri Dec 11."). q.next_day holds that day's
  // reading. Not for a date written ("pottery on dec 5"): that stays the
  // link alone.
  function offerNextDay(q, o, without, date, chip) {
    try {
      const [y, m, d] = date.split("-").map(Number);
      const day = tokenize(str(chip.text)).map((t) => t.t).find((w) => EN.weekdays.includes(w)) || "";
      const r = read(`${without} on ${EN.months[m - 1]} ${d} ${y}`, { ...o, noOffer: true, either: true });
      if (!isObj(r) || !r.dated || !Array.isArray(r.when) || !r.when.length || r.when[0].from !== date) return;
      if (!day) return;
      q.next_day = { date, label: fmt(dayNum(date)), note: `Nothing this ${cap(day)}. Next: ${fmt(dayNum(date))}.`, query: r };
    } catch {}
  }
  // A reading or a search that fails with topics on, in a way no hook check
  // caught: done once more with no topic on. When that works, the topics
  // that were on are named in problems(); when it fails too, the error is
  // the core's own: problems() is put back as it was and the error goes to
  // the caller.
  function without(error, what, sv, kept, fn) {
    kept();
    const names = compile(sv).on.map(([t]) => t.name);
    if (!names.length) throw error;
    const none = settings({ ...sv, topics: [] });
    let out;
    try {
      out = fn(none, compile(none));
    } catch {
      kept();
      throw error;
    }
    problem(names.join(", "), what, error);
    return out;
  }
  function readWith(text, o, now, sv, S) {
    let tz = str(o.timezone) || "UTC", local;
    try {
      local = wall(now, tz);
    } catch {
      tz = "UTC";
      local = wall(now, tz);
    }
    const c = { S, today: local.day, nowAbs: local.day * DAY + local.min, parts: [], corrections: [], reading: str(o.reading), hourPick: o.hourPick === "am" || o.hourPick === "pm" ? o.hourPick : null };
    c.text = str(text).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ").slice(0, MAX_TEXT);
    c.T = tokenize(c.text);
    // A name with an ampersand and no spaces ("D&D", "R&B", "Q&A") is one
    // word, as people write it without the ampersand ("dnd", "rnb"); the
    // built-in spellings (EN.spellings) find it in events either way.
    for (let i = 0; i + 2 < c.T.length; i++) {
      const [a, m, b] = c.T.slice(i, i + 3);
      if (m.t === "&" && a.e === m.s && m.e === b.s && /^\p{L}{1,3}$/u.test(a.t) && /^\p{L}{1,3}$/u.test(b.t)) c.T.splice(i, 3, { ...a, t: a.t + "n" + b.t, e: b.e, amp: true });
    }
    // Words in quotes are read as written: no tag, facet, price, group,
    // filler, date or time, and no spelling correction ("“free play”",
    // "“after 8”"). They are kept from every reader and given back as
    // words at the end.
    for (const m of c.text.matchAll(/["“”]([^"“”]+)["“”]/g)) {
      const a = m.index + 1, b = m.index + m[0].length - 1;
      for (const t of c.T) if (t.s >= a && t.e <= b) t.quoted = t.used = true;
    }
    const vocab = vocabulary(o.events);
    c.vocab = vocab;
    // The question is an event's name, a venue or an organizer ("the 7th
    // inning", a quiz night's host, "riverton high spring musical"): see
    // nameIn.
    const name = nameIn(c, vocab);
    c.asName = !!o.asName;
    if (name) {
      c.name = name;
      for (const t of c.T.slice(name.a, name.b)) {
        t.named = true;
        if (o.asName) t.quoted = t.used = true;
      }
    }
    correct(c, vocab);
    // "My daughter", "my son" beside a word of sports: a girl, a boy, read
    // as those words ("my daughter's basketball game": the girls' games).
    // Not inside a name ("Father-Son Woodshop"), and not without
    // sports ("my daughter wants violin lessons" is no girls' game).
    const sporty = c.T.some((t) => SPORTY.test(t.t));
    for (const t of c.T) if (sporty && !t.quoted && !t.named && Object.hasOwn(KIN, t.t) && !inTitleWith(c, t)) t.t = KIN[t.t];
    let w = 1;
    for (const t of c.T) {
      t.w = w;
      w += t.t.length + 1;
    }
    parse(c);
    // A word of the name read as a date, a time or an age ("19th", "night",
    // "spring", "grades 3 and 4"): the question is read again with the name
    // as written, as if in quotes.
    // (Not when every word of it is read so: "christmas eve" is a day.)
    if (name && !o.asName && c.parts.some((p) => p.kind && (/^(?:when|weekdays|time)$/.test(p.kind) || (p.kind === "audience" && p.toks.some((t) => /\d/.test(t.t)))) && p.toks.some((t) => t.named))
      && c.T.some((t) => t.named && !t.used && /^\p{L}{3,}$/u.test(t.t) && !STOP.has(t.t)))
      return readWith(text, { ...o, asName: true }, now, sv, S);
    // Every word of the name read as something, a day among them, but not
    // all as the day ("free friday": free, on Friday; and "Free Friday
    // Film" on another Friday): both readings are tried (bothReadings), the
    // name's as if in quotes.
    if (o.reading === "name" && !o.asName) {
      const b = readWith(text, { ...o, asName: true }, now, sv, S);
      if (isObj(b)) b.other_reading = "";
      return b;
    }
    const twoWays = !!name && !o.asName && !o.reading && c.parts.some((p) => /^(?:when|weekdays)$/.test(p.kind || "") && p.toks.some((t) => t.named)) && c.T.some((t) => t.named && !c.parts.some((p) => /^(?:when|weekdays|time)$/.test(p.kind || "") && p.toks.includes(t)) && !STOP.has(t.t));
    for (const t of c.T) if (t.quoted) t.used = false;
    const q = assemble(c, now, tz, sv);
    if (twoWays && isObj(q) && q.other_reading === undefined) q.other_reading = "name";
    if (c.bareHour && isObj(q) && Array.isArray(q.times) && q.times.length) Object.defineProperty(q, "bare_hour", { value: c.bareHour, enumerable: false });
    return q;
  }
  // The question, but for framing words ("when is", "date", "schedule"), is
  // the name of an event, its venue or its organizer, two or more words in
  // a row: { a, b } (its words in c.T) and the days those events are on.
  const KIN = { daughter: "girls", daughters: "girls", son: "boys", sons: "boys" };
  const SPORTY = /^(?:games?|match(?:es)?|meets?|teams?|varsity|jv|modified|practices?|tryouts?|sports?|basketball|bball|hoops|soccer|football|hockey|lacrosse|lax|baseball|softball|wrestling|swim|swimming|track|volleyball|tennis|cheer|cheerleading|bowling|golf|fencing|skiing|gymnastics|plays)$/;
  const NAME_START = /^(?:when|whens|what|whats|where|wheres|which|is|are|was|does|do|did|will|the|a|an)$/;
  const NAME_END = /^(?:date|dates|time|times|schedule|info|details|day|days|hours|tickets)$/;
  function nameIn(c, vocab) {
    if (!vocab || !vocab.names) return null;
    let a = 0, b = c.T.length;
    while (a < b && NAME_START.test(c.T[a].t)) a++;
    // (Two words are kept: "after hours" is a name, not "after" and its
    // hours.)
    while (b > a + 2 && NAME_END.test(c.T[b - 1].t)) b--;
    const q = c.T.slice(a, b).map((t) => (t.t === "&" ? "and" : t.t)).filter((w) => /^[\p{L}\p{N}]/u.test(w));
    if (q.length < 2 || !q.some((w) => /^\p{L}{3,}$/u.test(w) && !STOP.has(w))) return null;
    const days = [];
    for (const n of vocab.names.get(q[0]) || [])
      for (let i = 0; i + q.length <= n.toks.length; i++)
        if (q.every((w, j) => n.toks[i + j] === w)) {
          days.push(...n.days);
          break;
        }
    return days.length ? { a, b, days } : null;
  }
  const wallFormats = new Map();
  function wall(now, tz) {
    let f = wallFormats.get(tz);
    if (!f) wallFormats.set(tz, (f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })));
    const p = {};
    for (const x of f.formatToParts(now)) p[x.type] = x.value;
    return { day: mkDay(+p.year, +p.month, +p.day), min: (+p.hour % 24) * 60 + +p.minute };
  }
  // A word found nowhere is corrected only to a word the events use or a
  // word of the reading itself (a date, holiday, time, group or setting
  // word), never to a stop or filler word. A word in quotes is left alone,
  // and every correction offers the word as typed ("instead").
  function correct(c, vocab) {
    // "Board of ed": the board of education (as "BOE").
    c.T.forEach((t, i) => {
      if (t.t === "ed" && i >= 2 && c.T[i - 1].t === "of" && c.T[i - 2].t === "board") t.t = "education";
    });
    // Informal spellings of the times of day ("trivia nite", "friday nite"),
    // read as the word, said so.
    for (const t of c.T) {
      const to = !t.quoted && INFORMAL[t.t];
      if (!to) continue;
      c.corrections.push({ from: t.t, to, instead: c.text.slice(0, t.s) + "“" + c.text.slice(t.s, t.e) + "”" + c.text.slice(t.e) });
      t.t = to;
    }
    for (const t of c.T) if (!t.quoted && Object.hasOwn(SPORT_FORMS, t.t)) t.t = SPORT_FORMS[t.t];
    // A name the events write as one word, asked as two ("maple van
    // hollow middle school": "Maple VanHollow MS"; "the field house":
    // "Riverton Fieldhouse"): one word, when the events' names have it so
    // with the word before or after it (a school's MS, HS or ES for middle,
    // high or elementary), or when it is a word of the events' places.
    const SHORT_SCHOOL = { middle: "ms", high: "hs", elementary: "es" };
    if (c.vocab && Array.isArray(c.vocab.titles))
      for (let i = 0; i + 1 < c.T.length; i++) {
        const [x, y] = [c.T[i], c.T[i + 1]];
        if (x.quoted || y.quoted || !/^\p{L}{2,}$/u.test(x.t) || !/^\p{L}{2,}$/u.test(y.t) || STOP.has(x.t) || !c.vocab.count.has(x.t + y.t)) continue;
        const p = c.T[i - 1], n = c.T[i + 2], ab = x.t + y.t;
        const after = n ? [n.t, SHORT_SCHOOL[n.t]].filter(Boolean).map(esc).join("|") : "";
        const re = new RegExp(`(?:^|[ |])(?:${p ? esc(p.t) + " " + ab : "\\0"}|${n ? ab + " (?:" + after + ")" : "\\0"})(?=$|[ |])`);
        const placed = x.t.length >= 3 && y.t.length >= 3 && c.vocab.places.has(stem(ab)) && new RegExp(`(?:^|[ |])${esc(ab)}(?=$|[ |])`).test(c.vocab.titles.join(" | "));
        if (!placed && !c.vocab.titles.some((v) => re.test(v))) continue;
        x.t = ab;
        x.e = y.e;
        c.T.splice(i + 1, 1);
      }
    for (const t of c.T) {
      const w = t.t;
      if (w.length < 4 || !/^\p{L}+$/u.test(w) || t.quoted) continue;
      const s = stem(w);
      if (c.S.lex.has(w)) continue;
      // (Never a word the events have in another simple form, singular or
      // plural: "walks" when an event says "walk" is no slip of "talks".)
      // ("christmass" is a slip: a double s is no plural.)
      const forms = [w, ...(/s$/.test(w) ? [] : [w + "s", w + "es"]), w.replace(/([^s])s$/, "$1"), w.replace(/([^s])es$/, "$1"), w.replace(/ies$/, "y"), w.replace(/y$/, "ies")];
      if (vocab && forms.some((x) => x !== "" && vocab.count.has(x))) continue;
      // A slip that keeps a known phrase from being read ("no sign up
      // neede", "not story tiem", "new yers eve"): the word that completes
      // it. Shorter words too, as the phrase around them vouches for them.
      const fix = !(vocab && vocab.count.has(w)) && phraseSlip(c, t, vocab);
      if (fix) {
        c.corrections.push({ from: w, to: fix, instead: c.text.slice(0, t.s) + "“" + c.text.slice(t.s, t.e) + "”" + c.text.slice(t.e) });
        t.t = fix;
        continue;
      }
      // A four-letter slip of an everyday or filler word by a doubled
      // letter left out ("stuf"): that word.
      if (w.length === 4 && !(vocab && vocab.count.has(w)) && !c.S.lex.has(w)) {
        const d = [...w].map((ch, i) => w.slice(0, i + 1) + ch + w.slice(i + 1)).find((x) => sayLittle(x) || c.S.everyday.has(x));
        if (d) {
          c.corrections.push({ from: w, to: d, instead: c.text.slice(0, t.s) + "“" + c.text.slice(t.s, t.e) + "”" + c.text.slice(t.e) });
          t.t = d;
          continue;
        }
      }
      // A four-letter word that no event, the vocabulary nor the core
      // knows, two letters of which swapped make a word the events or the
      // vocabulary have ("bnad"): that word.
      if (w.length === 4 && !(vocab && vocab.count.has(w)) && !c.S.everyday.has(w) && !c.S.lexStems.has(s) && !(c.S.vocabWords && c.S.vocabWords.has(w))) {
        let d = null, n = -1;
        for (let i = 0; i < 3; i++) {
          const x = w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2), k = vocab && vocab.count.has(x) ? vocab.count.get(x) : c.S.vocabWords && c.S.vocabWords.has(x) ? 0 : -1;
          if (x !== w && k > n) [d, n] = [x, k];
        }
        if (d) {
          c.corrections.push({ from: w, to: d, instead: c.text.slice(0, t.s) + "“" + c.text.slice(t.s, t.e) + "”" + c.text.slice(t.e) });
          t.t = d;
          continue;
        }
      }
      if (w.length < 5) continue;
      // A slip of a word that says nothing or little ("somethign",
      // "happenning", "activites"): that word. Checked before the stem, which
      // a slip often shares with a known word; not when the events use the
      // word as typed.
      const slip = !(vocab && vocab.count.has(w)) && (dateSlip(w) || slipOf(w));
      if (slip) {
        c.corrections.push({ from: w, to: slip, instead: c.text.slice(0, t.s) + "“" + c.text.slice(t.s, t.e) + "”" + c.text.slice(t.e) });
        t.t = slip;
        continue;
      }
      if (c.S.lexStems.has(s) || (c.S.vocabWords && c.S.vocabWords.has(w))) continue;
      if (vocab && (vocab.count.has(w) || vocab.stems.has(s) || vocab.descs.some((d) => inText(d, s)))) continue;
      // The closest word first (slipCost), then the one more events have; a
      // word of the shared vocabulary that no event has may be the closest
      // ("potery": pottery, not the listed poetry), and then nothing is
      // listed for it.
      let best = null, score = -1, cost = 9;
      const consider = (cand, n) => {
        if (c.S.noFix.has(cand) || !within1(w, cand) || stem(cand) === s) return;
        const k = slipCost(w, cand);
        // Never into a name ("string": not the Streng School of the
        // Riverton-Lakeside district), but by two letters swapped or one
        // doubled.
        // (Nor when the word asked lacks a letter of it, which a real word
        // seldom does: "sprng" is spring, though "spring" is only in names
        // here. A word the search itself knows is no name.)
        if (k >= 1 && vocab && n > 0.5 && cand.length !== w.length + 1 && !(c.S.vocabWords && c.S.vocabWords.has(cand)) && !c.S.lex.has(cand) && properOf(vocab).has(cand)) return;
        if (k < cost || (k === cost && (n > score || (n === score && cand < best)))) [best, score, cost] = [cand, n, k];
      };
      for (const cand of c.S.reading) consider(cand, 0.5);
      if (vocab) for (const [cand, n] of vocab.count) consider(cand, n);
      // (A vocabulary word only for the smallest slips: a doubled letter, two
      // letters swapped.)
      for (const cand of c.S.vocabWords || []) if (!(vocab && vocab.count.has(cand)) && within1(w, cand) && slipCost(w, cand) < 1) consider(cand, 0);
      if (best) {
        c.corrections.push({ from: w, to: best, instead: c.text.slice(0, t.s) + "“" + c.text.slice(t.s, t.e) + "”" + c.text.slice(t.e) });
        t.t = best;
      }
    }
  }

  // Applies one phrase pattern to the words not yet used. fn returns a part,
  // null (use the words, no part) or false (leave them).
  function R(c, src, fn, guard) {
    const work = " " + c.T.map((t) => (t.used ? "_".repeat(t.t.length) : t.t)).join(" ") + " ";
    const re = guard ? new RegExp("(?<!-)" + phrase(src).source, "g") : phrase(src);
    for (const m of [...work.matchAll(re)]) {
      const a = m.index + 1, b = m.index + m[0].length;
      const toks = c.T.filter((t) => !t.used && t.w >= a && t.w < b);
      if (toks.length) take(c, toks, fn(m, toks));
    }
  }
  function take(c, toks, part) {
    if (part === false) return;
    for (const t of toks) t.used = true;
    if (part) c.parts.push(Object.assign(part, { toks }));
  }
  // --- date windows: { from, to } days and { s, e } moments, e exclusive.
  function win(c, from, to, s) {
    let start = s === undefined ? from * DAY : s;
    const end = (to + 1) * DAY, s0 = start;
    if (start < c.nowAbs && c.nowAbs < end) {
      start = c.nowAbs;
      from = Math.max(from, c.today);
    }
    return { from, to, s: start, e: end, s0, shown: Math.floor(start / DAY) };
  }
  const when = (w, label, extra) => Object.assign({ kind: "when", win: w, name: label || span(w.shown, w.to), label: (label ? label + ", " + span(w.shown, w.to) : span(w.shown, w.to)) + (extra && extra.src ? ", from " + extra.src : "") }, extra);
  const weekStartOf = (c, d) => d - ((wday(d) - c.S.weekStart + 7) % 7);
  function weekend(c, sunday) {
    const startDay = sunday - (7 - c.S.weekendDay);
    return win(c, c.S.weekendMin ? startDay + 1 : startDay, sunday, startDay * DAY + c.S.weekendMin);
  }
  // The weekend under way, or the next one.
  function thisWeekend(c) {
    const sun = c.today + ((7 - wday(c.today)) % 7);
    const w = weekend(c, sun);
    return c.nowAbs >= w.s ? { w, inside: true, sun } : { w, inside: false, sun };
  }
  function nearestDay(c, wd) {
    return c.today + ((wd - wday(c.today) + 7) % 7);
  }
  // "next Tuesday": the following week's when this week's is still ahead.
  function nextDay(c, wd) {
    const near = nearestDay(c, wd);
    const ws = weekStartOf(c, c.today), thisWeeks = ws + ((wd - c.S.weekStart + 7) % 7);
    const following = thisWeeks >= c.today ? thisWeeks + 7 : near;
    return c.S.nearest ? { d: near, alt: following } : { d: following, alt: near };
  }
  function yearFor(c, m, d, notBefore) {
    const [y] = ymd(c.today);
    for (let k = 0; k < 5; k++) {
      const n = mkDay(y + k, m, d);
      if (!isNaN(n) && n >= notBefore) return n;
    }
    return NaN;
  }
  // One date written out: "Dec 5", "December 5th, 2026", "5 Dec", "12/5",
  // "2026-12-05", "the 5th". ref: the first date of a range.
  function dateTerm(c, i, ref) {
    const T = c.T, t = (k) => (T[i + k] && !T[i + k].used ? T[i + k].t : "");
    const floor = ref ? ref.d : c.today;
    const ord = (k) => (/^(?:st|nd|rd|th)$/.test(t(k)) ? 1 : 0);
    const year = (k) => (/^20\d\d$/.test(t(k)) ? +t(k) : 0);
    let m = monOf(t(0)), k, d, y, n;
    if (m && /^\d{1,2}$/.test(t(t(1) === "the" ? 2 : 1))) {
      k = t(1) === "the" ? 2 : 1;
      d = +t(k++);
      k += ord(k);
      if ((y = year(k))) k++;
    } else if (/^\d{1,2}$/.test(t(0)) && (m = monOf(t(1 + ord(1) + (t(1 + ord(1)) === "of" ? 1 : 0))))) {
      d = +t(0);
      k = 2 + ord(1) + (t(1 + ord(1)) === "of" ? 1 : 0);
      if ((y = year(k))) k++;
    } else if (/^\d{1,2}$/.test(t(0)) && t(1) === "/" && /^\d{1,2}$/.test(t(2))) {
      [m, d, k] = [+t(0), +t(2), 3];
      if (t(3) === "/" && /^(?:\d\d|20\d\d)$/.test(t(4))) [y, k] = [+t(4) < 100 ? 2000 + +t(4) : +t(4), 5];
    } else if (/^20\d\d$/.test(t(0)) && t(1) === "-" && /^\d{1,2}$/.test(t(2)) && t(3) === "-" && /^\d{1,2}$/.test(t(4))) {
      [y, m, d, k] = [+t(0), +t(2), +t(4), 5];
    } else if (t(0) === "the" && /^\d{1,2}$/.test(t(1)) && ord(2) && !/^(?:grade|graders?|street|st|avenue|ave|floor|annual|birthday|anniversary|century)$/.test(t(3))) {
      const day = +t(1);
      for (let back = 0, [yy, mm] = ymd(floor); back < 14; back++, mm = (mm % 12) + 1, yy += mm === 1 ? 1 : 0) {
        n = mkDay(yy, mm, day);
        if (!isNaN(n) && n >= floor) return { d: n, n: 3 };
      }
      return null;
    } else return null;
    n = y ? mkDay(y, m, d) : yearFor(c, m, d, floor);
    return isNaN(n) ? null : { d: n, n: k };
  }
  // Dates and ranges: "Dec 5", "Dec 5 to 12", "from 12/5 to 12/12", "between
  // Dec 28 and Jan 3", "until Friday Dec 11".
  function dates(c) {
    const T = c.T, w = (k) => (T[k] && !T[k].used ? T[k].t : "");
    for (let i = 0; i < T.length; i++) {
      if (T[i].used) continue;
      const lead = w(i), led = /^(?:from|between|on|for|starting|since)$/.test(lead);
      let j = led ? i + 1 : i;
      const at = j;
      // "Friday Dec 11": the weekday belongs to the date.
      const wdFirst = WD_WORD.test(w(j)) && dateTerm(c, j + 1);
      const a = wdFirst || dateTerm(c, j);
      if (!a) continue;
      // "Grade 11/12", "grades 11/12", "11th/12th grade", "11/12 graders":
      // grades, never a date.
      const after = T[j + (wdFirst ? 1 : 0) + a.n];
      if ((!wdFirst && /^(?:grades?|gr)$/.test((T[at - 1] || {}).t || "")) || (after && /^(?:grades?|graders?)$/.test(after.t))) {
        i = at + a.n - 1;
        continue;
      }
      if (wdFirst) j++;
      let k = j + a.n, b = null;
      if (/^(?:to|through|thru|until|till|-|and)$/.test(w(k)) && (w(k) !== "and" || lead === "between")) {
        b = dateTerm(c, k + 1, a);
        if (!b && /^\d{1,2}$/.test(w(k + 1))) {
          const [y, m] = ymd(a.d);
          let d = mkDay(y, m, +w(k + 1));
          if (d < a.d) d = mkDay(y + (m === 12 ? 1 : 0), (m % 12) + 1, +w(k + 1));
          if (!isNaN(d)) b = { d, n: 1 + (/^(?:st|nd|rd|th)$/.test(w(k + 2)) ? 1 : 0) };
        }
        if (b) k += 1 + b.n;
      }
      // A weekday after the date is the date's own ("Jan 9 Saturday"); one
      // that is not that day's, before or after it, is left aside, said so.
      let note = null;
      const wdAt = wdFirst ? j - 1 : !b && WD_WORD.test(w(k)) ? k : -1;
      if (wdAt >= 0) {
        if (wdOf(w(wdAt)) !== wday(a.d)) note = `${MON_SHORT[ymd(a.d)[1] - 1]} ${ymd(a.d)[2]} is a ${cap(EN.weekdays[wday(a.d)])}; “${w(wdAt)}” is left aside`;
        if (wdAt === k) k++;
      }
      // "from Dec 5" with no end is left to leads(), which makes it open-ended.
      take(c, T.slice(led && (b || /^(?:on|for)$/.test(lead)) ? i : at, k), when(win(c, a.d, b ? Math.max(a.d, b.d) : a.d), "", note ? { note } : undefined));
      // More days after a single date: "Dec 21 22 23", "Dec 5 or 6", "Dec 5
      // and 12", "Dec 31 or Jan 1": each a day of its own (any of them). Not
      // a number that is an hour ("Dec 5 2 pm") or a count.
      if (!b) {
        let last = a.d;
        for (;;) {
          let m = k;
          if (/^(?:or|and|&)$/.test(w(m))) m++;
          let d = NaN, n = 0;
          const nx = dateTerm(c, m, { d: last });
          if (nx) [d, n] = [nx.d, nx.n];
          else if (/^\d{1,2}$/.test(w(m)) && !(T[m + 1] && TIME_NEXT.test(T[m + 1].t) && !/^(?:st|nd|rd|th)$/.test(T[m + 1].t)) && !(T[m + 1] && /^(?::|years?|yrs?|olds?|people|kids|tickets?|dollars|bucks)$/.test(T[m + 1].t))) {
            const [y, mo, dd] = ymd(last), v = +w(m);
            if (v > dd && v <= 31) [d, n] = [mkDay(y, mo, v), 1 + (/^(?:st|nd|rd|th)$/.test(w(m + 1)) ? 1 : 0)];
          }
          if (isNaN(d) || d < last) break;
          take(c, T.slice(k, m + n), when(win(c, d, d)));
          last = d;
          k = m + n;
        }
      }
      i = k - 1;
    }
  }
  // "over the holidays": the Christmas to New Year stretch (setting
  // holiday_season). Then the topics' own dates ("winter break": the school
  // calendar's closings).
  function seasons(c) {
    R(c, "(?:over|during|for|through|thru) (?:the )?holidays|(?:the )?holiday (?:week|season)", () => {
      const r = c.S.season;
      if (!r) return false;
      const [y] = ymd(c.today);
      for (const k of [-1, 0, 1]) {
        // The end in the same year when it is not before the start
        // ("12-31"), else in the next ("01-01").
        const a = r.from(y + k), same = r.to(y + k), b = same >= a ? same : r.to(y + k + 1);
        if (!isNaN(a) && !isNaN(b) && b >= c.today) return when(win(c, a, b), "the holidays");
      }
      return false;
    });
    hook(c.S, "dates", [c], () => cWrong(c, c.S));
  }
  function holidays(c) {
    // "The day after Thanksgiving": that one day.
    R(c, `(?:(?:on|for) )?(?:the )?day (before|after) (?:the )?(${c.S.holidaySrc})`, (m) => {
      const h = c.S.holidays[c.S.holidayIndex.get(m[2])], rule = holidayRule(h.rule), [y] = ymd(c.today), by = m[1] === "after" ? 1 : -1;
      for (let k = 0; k < 3; k++) {
        const d = rule(y + k) + by;
        if (!isNaN(d) && d >= c.today) return when(win(c, d, d), `the day ${m[1]} ${h.name}`);
      }
      return false;
    });
    // "Christmas week", "the week of Thanksgiving": the week it falls in.
    R(c, `(?:(?:on|for|over|during|in) )?(?:the )?(?:(${c.S.holidaySrc}) week|week of (?:the )?(${c.S.holidaySrc}))`, (m) => {
      const h = c.S.holidays[c.S.holidayIndex.get(m[1] || m[2])], [y] = ymd(c.today), rule = holidayRule(h.rule);
      for (let k = 0; k < 3; k++) {
        const d = rule(y + k);
        if (isNaN(d)) continue;
        const a = weekStartOf(c, d);
        if ((a + 7) * DAY > c.nowAbs) return when(win(c, a, a + 6, a <= c.today ? c.nowAbs : undefined), h.name + " week", { holiday: h.name });
      }
      return false;
    });
    R(c, `(?:(on|for|over|during|around) )?(?:the )?(${c.S.holidaySrc})(?: (weekend))?`, (m) => {
      const h = c.S.holidays[c.S.holidayIndex.get(m[2])];
      const [y] = ymd(c.today), rule = holidayRule(h.rule);
      // A holiday is a date when the question says so: "on Thanksgiving",
      // "over New Year's", "Christmas Eve", "Memorial Day weekend", "July
      // 4th". Otherwise, beside other words, it is what the event is about
      // ("Christmas concert"); see assemble().
      const dated = !!m[3] || /^(?:on|over|during)$/.test(m[1] || "") || /(?:^| )(?:day|eve|nye|july)(?: |$)|\d/.test(m[2]);
      for (let k = 0; k < 3; k++) {
        const d = rule(y + k);
        if (isNaN(d)) continue;
        if (m[3]) {
          const wd = wday(d);
          const sd = d - wd - (7 - c.S.weekendDay);
          const w = wd === 1 || wd === 2 ? win(c, c.S.weekendMin ? sd + 1 : sd, d, sd * DAY + c.S.weekendMin) : wd === 4 || wd === 5 ? win(c, d, d + 7 - wd) : wd === 6 || wd === 0 ? weekend(c, d + (wd === 6 ? 1 : 0)) : win(c, d, d);
          if (w.e > c.nowAbs) return when(w, h.name + " weekend", { holiday: h.name });
        } else if (d >= c.today) return when(win(c, d, d), h.name, { holiday: h.name, soft: !dated, day: d, prev: rule(y + k - 1) });
      }
      return false;
    });
  }
  function relative(c) {
    const day = (d, label, extra) => when(win(c, d, d), label, extra);
    const NUM = "\\d{1,3}|a|one|two|three|four|five|six|seven|eight|nine|ten|couple|few|several";
    R(c, `(${NUM}) (days?|weeks?) from (?:now|today)|in (${NUM}) (days?|weeks?)`, (m) => {
      const n = numOf(m[1] || m[3]), unit = m[2] || m[4];
      if (!(n > 0) || n > 400) return false;
      const d = c.today + n * (unit[0] === "w" ? 7 : 1);
      return when(win(c, d, d), `${n} ${unit.replace(/s$/, "")}${n > 1 ? "s" : ""} from now`);
    });
    R(c, "right now|happening now|now|at the moment", () => when({ from: c.today, to: c.today, s: c.nowAbs, e: Math.min(c.nowAbs + 180, (c.today + 1) * DAY), shown: c.today }, "now"));
    R(c, "(?:the )?day after tomorrow", () => day(c.today + 2, "day after tomorrow"));
    R(c, "tonight|tonite", () => day(c.today, "tonight", { time: "tonight" }));
    R(c, "this (morning|afternoon|evening)", (m) => day(c.today, "this " + m[1], { time: m[1] }));
    R(c, "(?:later |rest of )?today|rest of (?:the )?day", () => day(c.today, "today"));
    R(c, "tomorrow|tomorow|tmrw|tmw|tom(?= (?:morning|afternoon|evening|night|late)| *$)", () => day(c.today + 1, "tomorrow"));
    const WKND = "(?:weekend|wknd|wkend|w / e)";
    // "The first (second, third, fourth, last) weekend of March": that
    // month's first (...) Saturday and the Sunday after it, as the site's
    // weekends go.
    R(c, `(?:(?:on|during|for|over) )?(?:the )?(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|last) ${WKND} (?:of|in) (${MON_RE})`, (m) => {
      const mo = monOf(m[2]), [y0, cm] = ymd(c.today), yy = mo >= cm ? y0 : y0 + 1, first = mkDay(yy, mo, 1), last = lastOfMonth(yy, mo);
      const sat1 = first + ((6 - wday(first) + 7) % 7), sats = [];
      for (let d = sat1; d <= last; d += 7) sats.push(d);
      const n = { first: 0, "1st": 0, second: 1, "2nd": 1, third: 2, "3rd": 2, fourth: 3, "4th": 3, fifth: 4, "5th": 4 }[m[1]];
      const sat = m[1] === "last" ? sats[sats.length - 1] : sats[n];
      if (sat === undefined) return false;
      const w = weekend(c, sat + 1);
      if (w.e <= c.nowAbs) return false;
      return when(w, `the ${m[1]} weekend of ${cap(EN.months[mo - 1])}`);
    });
    // "on a weekend", "any weekend": Saturdays and Sundays, every week.
    R(c, `(?:(?:on|during|for) )?(?:a|any|every) ${WKND}`, () => ({ kind: "weekdays", days: c.S.weekendDay === 5 ? [5, 6, 0] : [6, 0], from5: c.S.weekendDay === 5 ? c.S.weekendMin : undefined, label: "weekends" }));
    R(c, `(?:(?:for|on|over|during) )?next ${WKND}`, () => {
      const cur = thisWeekend(c), following = cur.sun + 7, near = cur.inside ? following : cur.sun;
      const a = c.S.nearest ? near : following, b = c.S.nearest ? following : near;
      const text = c.S.nearest ? `${MON_SHORT[ymd(b - 1)[1] - 1]} ${ymd(b - 1)[2]} to ${MON_SHORT[ymd(b)[1] - 1]} ${ymd(b)[2]}`.toLowerCase() : "this weekend";
      return when(weekend(c, a), "next weekend", a !== b ? { alt: { w: weekend(c, b), text } } : {});
    });
    R(c, `(?:(?:for|on|over|during) )?(?:this |the )?(?:coming |upcoming )?${WKND}`, () => {
      const cur = thisWeekend(c);
      // Late on Sunday, "this weekend" may well mean the next one.
      const late = cur.inside && wday(c.today) === 0 && c.nowAbs >= c.today * DAY + 18 * 60;
      return when(cur.w, "this weekend", late ? { alt: { w: weekend(c, cur.sun + 7), text: "next weekend" } } : {});
    });
    R(c, "(?:(?:for|during) )?(?:the )?rest of (?:the |this )week|(?:(?:for|during) )?this week", () => {
      const end = weekStartOf(c, c.today) + 6;
      return when(win(c, c.today, end === c.today ? end + 7 : end), "this week");
    });
    R(c, "(?:(?:for|during) )?next week", () => {
      const s = weekStartOf(c, c.today) + 7;
      return when(win(c, s, s + 6), "next week");
    });
    R(c, "(?:(?:in|for|during|over) )?(?:the )?(?:next|coming|upcoming) (\\d{1,3}|a|one|two|three|four|five|six|seven|eight|nine|ten|couple|few|several)(?: of)? (days?|weeks?|months?)", (m) => {
      const n = numOf(m[1]);
      if (!(n > 0)) return false;
      const unit = m[2][0], [y, mo, d] = ymd(c.today);
      const last = Date.UTC(y, mo - 1 + n + 1, 0) / 864e5, same = Date.UTC(y, mo - 1 + n, d) / 864e5;
      const end = unit === "d" ? c.today + n - 1 : unit === "w" ? c.today + n * 7 - 1 : d > ymd(last)[2] ? last : same - 1;
      return when(win(c, c.today, Math.min(end, c.today + 731)), `next ${n} ${m[2].replace(/s$/, "")}${n > 1 ? "s" : ""}`);
    });
    R(c, "(?:the |this )?coming week|(?:the )?week ahead", () => when(win(c, c.today, c.today + 6), "next 7 days"));
    // A part of a month (see below for one named): early (1st to 10th), mid
    // (11th to 20th), late (21st to the end), the end (its last seven days).
    const monthPart = (part, yy, mo) => {
      const last = lastOfMonth(yy, mo);
      const [a, b] = /^(?:early|beginning|start|first)$/.test(part) ? [1, 10] : /^(?:mid|middle)$/.test(part) ? [11, 20] : /^(?:end|last)$/.test(part) ? [ymd(last)[2] - 6, ymd(last)[2]] : [21, ymd(last)[2]];
      const from = mkDay(yy, mo, a), to = mkDay(yy, mo, b);
      if ((to + 1) * DAY <= c.nowAbs) return false;
      return [from, to, part === "mid" || part === "middle" ? "mid" : part === "beginning" || part === "start" || part === "first" ? "early" : part === "end" || part === "last" ? "the end of" : part];
    };
    // "The end of the month", "early next month": that part of this month
    // or the next.
    R(c, "(?:(?:in|during|for|by|around|at|toward|towards) )?(?:the )?(early|mid|middle(?: of)?|late|(?:beginning|start|first part|end|last part)(?: of)?) (?:the |this )?(next )?month", (m) => {
      const [y, cm] = ymd(c.today), mo = m[2] ? (cm % 12) + 1 : cm, yy = m[2] && cm === 12 ? y + 1 : y;
      const got = monthPart(m[1].split(" ")[0], yy, mo);
      return got && when(win(c, got[0], got[1]), `${got[2]} ${m[2] ? "next" : "this"} month`);
    });
    R(c, "(?:(?:for|during) )?(?:the )?rest of (?:the |this )month|(?:(?:for|during) )?this month", () => {
      const [y, m] = ymd(c.today);
      return when(win(c, c.today, lastOfMonth(y, m)), "this month");
    });
    R(c, "(?:(?:in|for|during) )?next month", () => {
      const [y, m] = ymd(c.today), ny = y + (m === 12 ? 1 : 0), nm = (m % 12) + 1;
      return when(win(c, mkDay(ny, nm, 1), lastOfMonth(ny, nm)), "next month");
    });
    // "This year": to its end; "next year": all of it. ("Year" is not a
    // word to look for: "concerts this year" is not about New Year's Day.)
    R(c, "(?:(?:for|during) )?(?:the )?rest of (?:the |this )year|(?:(?:in|for|during) )?this year", () => when(win(c, c.today, mkDay(ymd(c.today)[0], 12, 31)), "this year"));
    R(c, "(?:(?:in|for|during) )?next year", () => {
      const y = ymd(c.today)[0] + 1;
      return when(win(c, mkDay(y, 1, 1), mkDay(y, 12, 31)), "next year");
    });
    // A season, "this winter", "over the summer", "next spring", or one
    // ending the question ("ski trips winter"): a time, never a word to
    // find. Winter is December to February, spring March to May, summer
    // June to August, fall September to November; this one from today when
    // it has begun. ("Winter concert", "summer camp": names, not read so.)
    R(c, "(?:(?:in|for|during|over|through|all) )?(this coming|later this|this|next|the) (winter|summer|spring|fall|autumn)(?: (?:season|time|months))?(?= $| (?:for|with|in|at|on|near|around|nearby|anywhere|please|and|or)(?: |$))|(winter|summer|spring)$", (m) => {
      const name = (m[2] || m[3]).replace("autumn", "fall"), first = { winter: 12, spring: 3, summer: 6, fall: 9 }[name];
      const [y, mo] = ymd(c.today);
      // (The season now, or the coming one.)
      const inIt = (mo - first + 12) % 12 < 3;
      let sy = inIt ? (mo >= first ? y : y - 1) : mo < first ? y : y + 1;
      if (m[1] === "next" && inIt) sy += 1;
      const from = mkDay(sy, first, 1), endM = ((first + 1) % 12) + 1, endY = first + 2 > 12 ? sy + 1 : sy;
      const to = lastOfMonth(endY, endM);
      if ((to + 1) * DAY <= c.nowAbs) return false;
      return when(win(c, Math.max(from, c.today), to), (m[1] === "next" ? "next " : "this ") + name);
    });
    const month = (m) => {
      const mo = monOf(m[2] || m[3]), [y, cm] = ymd(c.today);
      const yy = mo > cm || (mo === cm && m[1] !== "next") ? y : y + 1;
      return when(win(c, mkDay(yy, mo, 1), lastOfMonth(yy, mo)), cap(EN.months[mo - 1]));
    };
    // A part of a month: "early March" (1st to 10th), "mid January"
    // (11th to 20th), "late December" (21st to the end); "the beginning of
    // March" as early March; "the end of January", "the last part": its
    // last seven days.
    const yearOf = (mo) => {
      const [y, cm] = ymd(c.today);
      return mo >= cm ? y : y + 1;
    };
    R(c, `(?:(?:in|during|for|by|around|at) )?(?:the )?(early|mid|middle(?: of)?|late|(?:beginning|start|first part|end|last part)(?: of)?) (?:- )?(?:in )?(${MON_RE})`, (m) => {
      const mo = monOf(m[2]), got = monthPart(m[1].split(" ")[0], yearOf(mo), mo);
      return got && when(win(c, got[0], got[1]), `${got[2]} ${cap(EN.months[mo - 1])}`);
    });
    // "The first week of December" (1st to 7th), the second (8th to 14th),
    // the third, the fourth; "the last week of January": its last seven days.
    R(c, `(?:(?:in|during|for|over) )?(?:the |this )?(first|1st|second|2nd|third|3rd|fourth|4th|last) week (?:of|in) (${MON_RE})`, (m) => {
      const mo = monOf(m[2]);
      if (!mo) return false;
      const yy = yearOf(mo), last = ymd(lastOfMonth(yy, mo))[2], k = { first: 0, "1st": 0, second: 1, "2nd": 1, third: 2, "3rd": 2, fourth: 3, "4th": 3 }[m[1]];
      const [a, b] = m[1] === "last" ? [last - 6, last] : [1 + 7 * k, 7 + 7 * k];
      const from = mkDay(yy, mo, a), to = mkDay(yy, mo, b);
      if ((to + 1) * DAY <= c.nowAbs) return false;
      return when(win(c, from, to), `the ${{ "1st": "first", "2nd": "second", "3rd": "third", "4th": "fourth" }[m[1]] || m[1]} week of ${cap(EN.months[mo - 1])}`);
    });
    // A date that does not exist ("feb 30", "april 31"): the month, said so.
    R(c, `(?:(?:on|for) )?(${MON_RE}) (\\d{1,2})(?: (?:st|nd|rd|th))?(?! (?:-|to|through|thru|until|and) )`, (m) => {
      const mo = monOf(m[1]), d = +m[2];
      if (!mo || d < 1 || d > 31 || d <= ymd(lastOfMonth(2028, mo))[2]) return false;
      const yy = yearOf(mo), name = cap(EN.months[mo - 1]);
      return when(win(c, mkDay(yy, mo, 1), lastOfMonth(yy, mo)), name, { note: `There is no ${name} ${d}; showing all of ${name}` });
    });
    R(c, `(in|during|this|next|for|over|throughout|all of) (${MON_RE})|(${MON_SAFE})`, month);
  }
  function weekdays(c) {
    const day = (d, label, extra) => when(win(c, d, d), label, extra);
    R(c, `(?:every|each) (${WD}|sat|sun|mon|wed)|(?:on )?(${WDF})s`, (m) => ({ kind: "weekdays", days: [wdOf(m[1] || m[2])], label: cap(EN.weekdays[wdOf(m[1] || m[2])]) + "s" }));
    R(c, "(?:(?:on|during) )?(?:the )?weekends", () => ({ kind: "weekdays", days: c.S.weekendDay === 5 ? [5, 6, 0] : [6, 0], from5: c.S.weekendDay === 5 ? c.S.weekendMin : undefined, label: "weekends" }));
    R(c, "(?:on )?(?:a |any )?weekdays?|during the week", () => ({ kind: "weekdays", days: [1, 2, 3, 4, 5], label: "weekdays" }));
    R(c, "(?:on )?weeknights?", () => ({ kind: "weekdays", days: [1, 2, 3, 4], time: "evening", label: "weeknights" }));
    const WDA = `${WD}|sat|sun|mon|wed`;
    R(c, `(?:from )?(${WDA}) (?:to|through|thru|until|till|-) (${WDA})|between (${WDA}) and (${WDA})`, (m) => {
      const x = wdOf(m[1] || m[3]), y = wdOf(m[2] || m[4]);
      const a = nearestDay(c, x), b = a + ((y - x + 7) % 7);
      return when(win(c, a, b));
    });
    R(c, `(?:on )?next (${WD}|sat|sun|mon|wed)`, (m) => {
      const wd = wdOf(m[1]), r = nextDay(c, wd);
      return day(r.d, "next " + cap(EN.weekdays[wd]), r.alt !== r.d ? { alt: { w: win(c, r.alt, r.alt), text: c.S.nearest ? MON_SHORT[ymd(r.alt)[1] - 1].toLowerCase() + " " + ymd(r.alt)[2] : "this " + EN.weekdays[wd] } } : { wd });
    });
    // "Sunday school" is not a Sunday.
    R(c, `(?:on |this |this coming |coming |on this )(${WD}|sat|sun|mon|wed)|(?!(?:sunday|saturday) school )(${WD})|(sat|sun|mon|wed)(?= (?:morning|afternoon|evening|night)s?)`, (m) => {
      const wd = wdOf(m[1] || m[2] || m[3]);
      return day(nearestDay(c, wd), cap(EN.weekdays[wd]), { wd });
    });
  }
  // The word before a date decides the window: "before Christmas" is today
  // to the day before, "until Friday" today to Friday, "after Dec 5" the day
  // after onward, "from Dec 5" that day onward.
  const LEADS = /^(?:before|until|till|by|through|thru|after|from|starting|since)$/;
  function between(c) {
    const T = c.T, partAt = (i) => c.parts.find((p) => p.kind === "when" && p.win && p.toks[0] === T[i]);
    for (let i = 0; i < T.length; i++) {
      // "between A and B", or "from A to B" / "A through B" for named days.
      const lead = T[i].used ? "" : T[i].t, A = lead === "between" || lead === "from" ? partAt(i + 1) : partAt(i);
      if (!A) continue;
      const k = T.indexOf(A.toks[A.toks.length - 1]) + 1;
      const join = T[k] && !T[k].used ? T[k].t : "";
      if (lead === "between" ? join !== "and" : !/^(?:to|through|thru|-)$/.test(join)) continue;
      const B = partAt(k + 1);
      if (!B || (lead !== "between" && !A.holiday && !B.holiday)) continue;
      if (lead !== "between" && lead !== "from") i--;
      // "the week between": part of the phrase.
      let start = i;
      if (T[i - 1] && !T[i - 1].used && /^weeks?$/.test(T[i - 1].t)) start = T[i - 2] && T[i - 2].t === "the" ? i - 2 : i - 1;
      const both = lead === "between" && A.holiday && B.holiday, a = A.win, b = B.win;
      const inner = both ? win(c, a.to + 1, b.from - 1) : win(c, a.from, b.to, a.s0);
      if (inner.e <= inner.s) continue;
      const toks = [...(lead === "between" || lead === "from" ? T.slice(start, i + 1) : []), ...A.toks, T[k], ...B.toks];
      for (const t of toks) t.used = true;
      c.parts = c.parts.filter((p) => p !== A && p !== B);
      const full = win(c, a.from, b.to, a.s0);
      c.parts.push(when(inner, lead === "between" ? `between ${A.name} and ${B.name}` : `${A.name} to ${B.name}`, { toks, alt: both ? { w: full, text: c.text.slice(0, toks[0].s) + `from ${c.text.slice(A.toks[0].s, A.toks[A.toks.length - 1].e)} to ${c.text.slice(B.toks[0].s, B.toks[B.toks.length - 1].e)}` + c.text.slice(toks[toks.length - 1].e) } : undefined }));
    }
  }
  function leads(c) {
    between(c);
    for (const p of c.parts) {
      if (p.kind !== "when" || !p.win) continue;
      // "The week of December 21", "week of Christmas": that day's week, from
      // the site's first day of the week (week_starts) to the day before it
      // comes round again; "week of" is part of the phrase.
      const i1 = c.T.indexOf(p.toks[0]), of = c.T[i1 - 1], wk1 = c.T[i1 - 2];
      if (of && !of.used && of.t === "of" && wk1 && !wk1.used && wk1.t === "week" && p.win.from === p.win.to) {
        const from = weekStartOf(c, p.win.from);
        if ((from + 7) * DAY <= c.nowAbs) continue;
        const w = win(c, from, from + 6);
        const the = c.T[i1 - 3], lead = [...(the && !the.used && the.t === "the" ? [the] : []), wk1, of];
        for (const x of lead) x.used = true;
        p.toks.unshift(...lead);
        Object.assign(p, { win: w, label: `the week of ${p.name}, ${span(w.shown, w.to)}`, alt: undefined, soft: false, wd: undefined, lead: "week of" });
        continue;
      }
      const t = c.T[c.T.indexOf(p.toks[0]) - 1];
      if (!t || t.used || !LEADS.test(t.t)) continue;
      const X = p.win, lead = t.t, now = c.nowAbs;
      // "The week after Christmas", "the week before Thanksgiving": seven
      // days, not the default window; "week" is part of the phrase.
      const i0 = c.T.indexOf(t), wk = /^(?:after|before)$/.test(lead) && c.T[i0 - 1] && !c.T[i0 - 1].used && c.T[i0 - 1].t === "week" ? c.T[i0 - 1] : null;
      const D = wk ? 6 : c.S.days;
      let w;
      if (wk && lead === "before") {
        if (X.s0 <= now) continue;
        const end = Math.floor((X.s0 - 1) / DAY);
        w = win(c, Math.max(c.today, end - 6), end, Math.max(now, (end - 6) * DAY));
        w.e = X.s0;
      } else if (lead === "before") {
        if (X.s0 <= now) continue;
        w = win(c, c.today, Math.floor((X.s0 - 1) / DAY), now);
        w.e = X.s0;
      } else if (/^(?:until|till|by|through|thru)$/.test(lead)) {
        // "through Sunday" asked on a Sunday: next Sunday.
        const to = p.wd !== undefined && X.from === c.today ? X.to + 7 : X.to;
        w = win(c, c.today, to, now);
      } else if (lead === "after") {
        // After a holiday just past: the one just past ("after Thanksgiving"
        // in early December).
        let end = X.e;
        if (p.holiday && p.prev !== undefined && !isNaN(p.prev) && p.prev <= c.today && c.today - p.prev < 30) end = (p.prev + 1) * DAY;
        const from = Math.floor(Math.max(end, now) / DAY);
        w = win(c, from, from + D, Math.max(end, now));
      } else w = win(c, X.from, X.from + D, X.s0);
      t.used = true;
      p.toks.unshift(t);
      if (wk) {
        wk.used = true;
        p.toks.unshift(wk);
        const the = c.T[i0 - 2];
        if (the && !the.used && the.t === "the") (the.used = true), p.toks.unshift(the);
      }
      Object.assign(p, { win: w, label: `${wk ? "the week " : ""}${lead} ${p.name}, ${span(w.shown, w.to)}`, alt: undefined, soft: false, wd: undefined, lead });
    }
  }
  function timesOfDay(c) {
    const clock = (h, m, ap) => {
      let v = +h;
      if (v < 1 || v > 12 || (m && +m > 59)) return NaN;
      if (ap) v = (v % 12) + (ap[0] === "p" ? 12 : 0);
      return v * 60 + (m ? +m : 0);
    };
    // An hour with no am or pm, as people say the hours of events: the
    // reading that asks for something, never one that holds almost every
    // event. "After 8", "from 9" (open-ended): the afternoon or evening
    // (after 8 am would be nearly the whole day). "Before", "at", "around":
    // 8 to 11 in the morning, 12 noon, 1 to 7 in the afternoon or evening.
    // A number is a time only when the words around it say so: not after a
    // word for a group ("kids from 3 to 5": ages), not before a word that is
    // not of a date or a time ("at 12 main st", "at 3 elm st": addresses;
    // "after 5 years").
    const ageBefore = (toks) => {
      const p = c.T[c.T.indexOf(toks[0]) - 1];
      return !!p && AGE_LEAD.test(p.t);
    };
    const wordAfter = (toks) => {
      const n = c.T[c.T.indexOf(toks[toks.length - 1]) + 1];
      return !!n && !n.used && /^[\p{L}\d]/u.test(n.t) && !STOP.has(n.t) && !TIME_NEXT.test(n.t);
    };
    const hourOf = (h, m, open) => (h === 12 ? 12 : open || h <= 7 ? h + 12 : h) * 60 + (m ? +m : 0);
    // "At 8 pm": events that start then, give or take a quarter of an hour
    // (8:00, 8:15), not those that start half an hour before; "around 8":
    // from half an hour before to an hour after.
    const near = (how, v) => (how === "at" ? [Math.max(0, v - 15), Math.min(DAY, v + 30)] : [Math.max(0, v - 30), Math.min(DAY, v + 60)]);
    const shown = (v) => `${((Math.floor(v / 60) + 11) % 12) + 1}${v % 60 ? ":" + String(v % 60).padStart(2, "0") : ""} ${v >= 720 ? "pm" : "am"}`;
    // "From 2 to 4", "between 10 and 12", "from 11 to 2 pm": starting then.
    R(c, "(?:from|between) (\\d{1,2})(?: : (\\d{2}))?(?: (am|pm|a m|p m))? (?:to|till|until|and|-) (\\d{1,2})(?: : (\\d{2}))?(?: (am|pm|a m|p m))?", (m, toks) => {
      const [h1, h2] = [+m[1], +m[4]];
      if (h1 < 1 || h1 > 12 || h2 < 1 || h2 > 12 || (m[2] && +m[2] > 59) || (m[5] && +m[5] > 59)) return false;
      if (ageBefore(toks) || (!m[3] && !m[6] && wordAfter(toks))) return false;
      const at = (h, mm, ap) => (h % 12 + (ap === "p" ? 12 : 0)) * 60 + (mm ? +mm : 0);
      const [p1, p2] = [m[3] && m[3][0], m[6] && m[6][0]];
      const other = (x) => (x === "p" ? "a" : "p");
      const tries = p1 && p2 ? [[p1, p2]] : p2 ? [[p2, p2], [other(p2), p2]] : p1 ? [[p1, p1], [p1, other(p1)]] : [[null, null], ["p", "p"], ["a", "p"], ["a", "a"]];
      for (const [x, y] of tries) {
        const a = x ? at(h1, m[2], x) : hourOf(h1, m[2]), b = y ? at(h2, m[5], y) : hourOf(h2, m[5]);
        if (a < b && b - a <= 720) return { kind: "time", range: [a, b], label: `from ${shown(a)} to ${shown(b)}` };
      }
      return false;
    });
    // "12 noon", "12 midnight": that hour.
    R(c, "(?:(after|before|from|at|around) )?12 (noon|midnight)", (m) => {
      const v = m[2] === "noon" ? 720 : 0, how = m[1] || "at";
      const r = how === "before" ? [0, v || DAY] : how === "after" || how === "from" ? [v, DAY] : near(how, v);
      return r[0] < r[1] && { kind: "time", range: r, label: `${how} 12 ${m[2]}` };
    });
    R(c, "(after|before|from|at|around) (?:(\\d{1,2})(?: : (\\d{2}))? (am|pm|a m|p m)|(noon|midnight))", (m) => {
      const v = m[5] ? (m[5] === "noon" ? 720 : 0) : clock(m[2], m[3], m[4].replace(" ", ""));
      if (isNaN(v)) return false;
      const r = m[1] === "before" ? [0, v || DAY] : m[1] === "after" || m[1] === "from" ? [v, DAY] : near(m[1], v);
      if (r[0] >= r[1]) return false;
      return { kind: "time", range: r, label: m[1] + " " + (m[5] || (m[2] + (m[3] ? ":" + m[3] : "") + " " + m[4].replace(" ", ""))) };
    });
    R(c, "(after|before|from|at|around) (\\d{1,2})(?: : (\\d{2}))?(?! (?:years?|yrs?|yo|y|months?|mos?|weeks?|days?|hours?|hrs?|minutes?|mins?|th|st|nd|rd|people|kids|children|adults|dollars|bucks|- year)(?= ))", (m, toks) => {
      const h = +m[2];
      if (h < 1 || h > 12 || (m[3] && +m[3] > 59)) return false;
      if (ageBefore(toks) || wordAfter(toks)) return false;
      // ("At 8", "after 9": morning or evening, by what the events do; see
      // pickHour. c.hourPick is the side being tried.)
      const open = m[1] === "after" || m[1] === "from";
      if (h !== 12 && m[1] !== "before") c.bareHour = { end: toks[toks.length - 1].e, how: m[1], h };
      const v = h !== 12 && m[1] !== "before" && c.hourPick ? ((h % 12) + (c.hourPick === "pm" ? 12 : 0)) * 60 + (m[3] ? +m[3] : 0) : hourOf(h, m[3], open);
      const r = m[1] === "before" ? [0, v] : m[1] === "after" || m[1] === "from" ? [v, DAY] : near(m[1], v);
      if (r[0] >= r[1]) return false;
      return { kind: "time", range: r, label: `${m[1]} ${h}${m[3] ? ":" + m[3] : ""} ${v >= 720 ? "pm" : "am"}` };
    });
    // "10am", "10:30 pm" with no word before: events that start then.
    R(c, "(\\d{1,2})(?: : (\\d{2}))? (am|pm|a m|p m)", (m) => {
      const v = clock(m[1], m[2], m[3].replace(" ", ""));
      if (isNaN(v)) return false;
      const r = near("at", v);
      return r[0] < r[1] && { kind: "time", range: r, label: "at " + m[1] + (m[2] ? ":" + m[2] : "") + " " + m[3].replace(" ", "") };
    });
    // "Saturday night" is a time; "game night" and "movie night" are events.
    for (const [name, src] of EN.times)
      R(c, src, (m, toks) => {
        const prev = c.T[c.T.indexOf(toks[0]) - 1];
        if (name === "night" && prev && !prev.used && /^\p{L}+$/u.test(prev.t) && !STOP.has(prev.t)) return false;
        return { kind: "time", time: name, label: name.replace("_", " ") };
      });
  }
  function audience(c) {
    const part = (extra, label) => Object.assign({ kind: "audience", groups: [], ages: [], range: null, label }, extra);
    const ok = (...n) => n.every((x) => x >= 0 && x <= 120);
    R(c, "(?:for |with )?(?:my |our |a |an |the )?(\\d{1,2}) (?:and|&) (\\d{1,2}) (?:- )?(?:years?|yrs?) (?:- )?olds", (m) => ok(+m[1], +m[2]) && part({ ages: [+m[1], +m[2]] }, `ages ${m[1]} and ${m[2]}`));
    R(c, "(?:for )?(?:kids |children )?(?:ages?|aged) (\\d{1,2}) (?:-|to|through|thru|and) (\\d{1,2})(?: (?:- )?(?:years?|yrs?) (?:- )?olds?)?|(?:for )?(\\d{1,2}) (?:-|to) (\\d{1,2}) (?:- )?(?:years?|yrs?) (?:- )?olds?", (m) => {
      const a = +(m[1] || m[3]), b = +(m[2] || m[4]);
      return a <= b && ok(a, b) && part({ range: { min: a, max: b } }, `ages ${a}–${b}`);
    });
    // "Kids from 3 to 5", "children between 2 and 4": after a word for a
    // group, two numbers are ages (see timesOfDay).
    R(c, "(?:from|between) (\\d{1,2}) (?:-|to|through|thru|and) (\\d{1,2})(?: (?:- )?(?:years?|yrs?)(?: (?:- )?olds?| old)?)?", (m, toks) => {
      const p = c.T[c.T.indexOf(toks[0]) - 1], a = +m[1], b = +m[2];
      return !!p && AGE_LEAD.test(p.t) && a <= b && ok(a, b) && part({ range: { min: a, max: b } }, `ages ${a}–${b}`);
    });
    R(c, "(?:for )?(?:kids |children )?(?:ages? )?(\\d{1,2}) (?:\\+|and (?:up|older|over))",(m) => part({ range: { min: +m[1], max: 120 } }, `ages ${m[1]}+`));
    R(c, "(?:for )?(?:(?:kids|children|ages?) )?(?:under|younger than) (\\d{1,2})(?: s)?", (m) => +m[1] > 0 && +m[1] <= 18 && part({ range: { min: 0, max: +m[1] - 1 } }, `under ${m[1]}`));
    R(c, "(?:for |with )?(?:my |our |a |an |the )?(\\d{1,2}) (?:- )?(?:years?|yrs?|yr) (?:- )?olds?|(?:for |with )?(?:my |our |a |an )?(\\d{1,2}) (?:yo|y o)|(?:for )?(?:ages?|aged) (\\d{1,2})", (m) => ok(+(m[1] || m[2] || m[3])) && part({ ages: [+(m[1] || m[2] || m[3])] }, "age " + (m[1] || m[2] || m[3])));
    R(c, "(?:family|kids?|child|children) (?:- )?friendly|(?:for |with )?(?:the |my |our )?(?:whole )?family|with (?:the |my |our )?(?:kids|children)|(?:for )?all ages", () => part({ groups: ["families"] }, "families"));
    // "at the high school", "near the senior center": a place, not who it is for.
    // (Also "middle school gym", "high school pool": a room of the
    // school.)
    const place = (toks) => {
      const t = c.T[c.T.indexOf(toks[0]) - 1], z = toks[toks.length - 1], n = c.T[c.T.indexOf(z) + 1];
      return (!!t && /^(?:at|near|to|outside|behind|beside|from)$/.test(t.t)) || (z.t === "school" && !!n && SCHOOL_ROOM.test(n.t));
    };
    // "Pine Hollow Middle School", "Riverton High School": a
    // school's name (a place), when a name comes just before: not who it
    // is for, and the name before it says which school ("middle school"
    // itself is on every entry of the district).
    const named = (m, toks) => /^ (?:middle|high|elementary|grade) school/.test(m[0]) && (() => { const t = c.T[c.T.indexOf(toks[0]) - 1]; return !!t && !t.used && /^\p{L}{2,}$/u.test(t.t) && !STOP.has(t.t) && !Object.values(EN.groups).some((g) => new RegExp(`^(?:${g[2]})$`).test(t.t)); })();
    // The shared vocabulary's ways of saying who it is for, an age or a
    // grade ("12 and under", "55 and better", "3rd graders"), a phrase
    // ("older adults", "date night", "my little one") or a word for people
    // ("grandma", "grandkids"): read before the single group words, so the
    // whole phrase decides ("older adults" is older adults, not adults).
    // Several hits on the same words give each group ("with the grandkids":
    // families and kids). Not a phrase with a kind of event in it ("kids
    // club": the club is still asked for), nor one that is in an event's
    // name ("Father Son Breakfast"), nor a word another tag reads ("teen
    // volunteer": a volunteer topic, for teens). A time of day in it is a
    // time ("date night": adults, at night).
    const groupWord = new RegExp(`^(?:${Object.values(EN.groups).map((g) => g[2]).join("|")})$`);
    // A word for people with the word after it, a thing's name ("adult
    // coloring", "kids menu", "senior prom": EN.groupThings, or two words
    // an event's title has): those words are what is asked for.
    const things = new Set(EN.groupThings.split("|"));
    const thing = (toks) => {
      const i = c.T.indexOf(toks[toks.length - 1]), t = c.T[i], n = c.T[i + 1];
      if (!t || !n || n.used || !/^\p{L}{2,}$/u.test(n.t) || STOP.has(n.t) || !groupWord.test(t.t)) return false;
      return things.has(t.t + " " + n.t) || inTitleWith(c, t, 1, true);
    };
    // A school grade that events name in their titles ("9th grade parents":
    // "Grades 9/10 Parent Night", "Incoming 9th Grade Parent Orientation"):
    // the words are searched, as "grade 9", and a word for parents beside
    // it too; not who it is for.
    const gt = gradeTitled(c);
    for (const h of tagHits(c)) {
      if (gt && h.kind === "audience" && h.toks.some((t) => gt.includes(t) || PARENT_WORD.test(t.t))) continue;
      if (h.kind !== "audience" || h.negated || !Object.hasOwn(EN.groups, h.tag) || h.toks.some((t) => t.used) || place(h.toks)) continue;
      if (thing(h.toks.slice(0, 1)) || h.toks.some((t, k) => k > 0 && things.has(h.toks[k - 1].t + " " + t.t))) continue;
      const words = h.toks.filter((t) => !STOP.has(t.t) && !/^(?:for|with)$/.test(t.t));
      // (A single word for a group, "senior", is read below with the
      // phrases it begins: "senior citizens".)
      if (words.length === 1 && groupWord.test(words[0].t)) continue;
      if (!words.length || words.some((t) => !/^(?:night|evening)$/.test(t.t) && (GENERIC.has(stem(t.t)) || KINDS.has(stem(t.t))))) continue;
      if (tagHits(c).some((x) => x !== h && x.kind !== "audience" && x.toks.some((t) => h.toks.includes(t)))) continue;
      if (words.length > 1 && !words.some((t) => /\d/.test(t.t)) && inNames(c, h.toks)) continue;
      const groups = [h.tag, ...tagHits(c).filter((x) => x !== h && x.kind === "audience" && !x.negated && Object.hasOwn(EN.groups, x.tag) && x.toks.some((t) => h.toks.includes(t))).map((x) => x.tag)];
      const tod = h.toks.find((t) => /^(?:night|evening)$/.test(t.t));
      const rest = h.toks.filter((t) => t !== tod);
      if (tod && rest.length && h.tag === "adults") take(c, [tod], { kind: "time", time: tod.t, label: tod.t });
      take(c, tod && rest.length && h.tag === "adults" ? rest : h.toks, part({ groups: [...new Set(groups)] }, EN.groups[h.tag][0]));
    }
    for (const [g, [label, , src]] of Object.entries(EN.groups))
      R(c, `(?:for |with )?(?:the |my |our |your |a |an |some )?(?:${src})`, (m, toks) => !place(toks) && !thing(toks) && (named(m, toks) ? null : part({ groups: [g] }, label)));
  }
  // The word with the next word that is not a small word, before or after
  // it, is in an event's title, organizer or place, or in a description in
  // capitals ("run by Let's Play Quiz"): part of a name.
  // (end: the words close the title or a part of it, "Senior Night:", not
  // "Kids Art Class": there the group is who it is for.)
  function inTitleWith(c, t, only, end) {
    const V = c.vocab;
    if (!V || !V.titles) return false;
    const i = c.T.indexOf(t);
    const hop = (d) => {
      for (let j = i + d; j >= 0 && j < c.T.length; j += d) if (!STOP.has(c.T[j].t)) return /^\p{L}/u.test(c.T[j].t) ? j : -1;
      return -1;
    };
    return (only ? [hop(only)] : [hop(-1), hop(1)]).some((j) => {
      if (j < 0) return false;
      const toks = c.T.slice(Math.min(i, j), Math.max(i, j) + 1).map((x) => x.t);
      const re = new RegExp(`(?:^|[^\\p{L}\\p{N}])${toks.map(esc).join(" ")}${end ? "(?=\\s*(?:$|[^\\p{L}\\p{N}\\s]))" : "(?![\\p{L}\\p{N}])"}`, "u");
      if (V.titles.some((x) => re.test(x))) return true;
      if (end) return false;
      const capRe = new RegExp(`(?<![\\p{L}\\p{N}])${toks.map((w) => esc(w[0].toUpperCase()) + [...w.slice(1)].map((ch) => esc(ch) + "['’]?").join("")).join("[\\s-]+")}(?![\\p{L}\\p{N}])`, "u");
      return V.caps.some((x) => capRe.test(x));
    });
  }
  // The words, in a row, are in an event's title, organizer or place (the
  // events the question is asked of): a name.
  // A grade in the question that some event's title names (see audience):
  // its words, the number written as a number ("9th" as "9", "freshman"
  // as "9"); null when none does.
  const GRADE_NAMES = { freshman: 9, freshmen: 9, sophomore: 10, sophomores: 10, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12, sixth: 6, seventh: 7, eighth: 8 };
  const PARENT_WORD = /^(?:parents?|families|family|guardians?)$/;
  function gradeTitled(c) {
    const V = c.vocab;
    if (!V || !V.titles || !V.titles.length) return null;
    const T = c.T;
    for (let i = 0; i < T.length; i++) {
      const w = T[i].t, m = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(w);
      const near = (k) => T[k] && /^(?:grade|grades|graders?)$/.test(T[k].t);
      let n = NaN, toks = null;
      const sfx = T[i + 1] && /^(?:st|nd|rd|th)$/.test(T[i + 1].t) ? 1 : 0;
      if (m && (near(i + 1 + sfx) || near(i - 1))) [n, toks] = [+m[1], near(i + 1 + sfx) ? T.slice(i, i + 2 + sfx) : [T[i - 1], T[i]]];
      else if (Object.hasOwn(GRADE_NAMES, w) && !near(i + 1)) [n, toks] = [GRADE_NAMES[w], [T[i]]];
      else if (Object.hasOwn(GRADE_NAMES, w)) [n, toks] = [GRADE_NAMES[w], [T[i], T[i + 1]]];
      if (!(n >= 1 && n <= 12)) continue;
      const re = new RegExp(`(?:^|\\s)(?:grades? (?:\\d{1,2} )*${n}(?!\\d)|${n} ?(?:st|nd|rd|th) grade)`);
      // (An event coming up, in the next 120 days.)
      if (!V.titles.some((x, k) => re.test(x) && !(Array.isArray(V.titleDays) && (V.titleDays[k] < c.today || V.titleDays[k] > c.today + 120)))) continue;
      // ("9th": one word "9"; "freshman": "9 grade", as the titles say it.)
      for (const t of toks) if (!/^(?:st|nd|rd|th)$/.test(t.t) && !/^grades?$/.test(t.t)) t.t = /^grade/.test(t.t) ? "grade" : String(n);
      const sx = toks.findIndex((t) => /^(?:st|nd|rd|th)$/.test(t.t));
      if (sx > 0) {
        toks[sx - 1].e = toks[sx].e;
        T.splice(T.indexOf(toks[sx]), 1);
        toks.splice(sx, 1);
      }
      if (toks.length === 1) {
        toks[0].t = String(n);
        const g = { ...toks[0], t: "grade" };
        T.splice(T.indexOf(toks[0]) + 1, 0, g);
        toks.push(g);
      }
      return toks;
    }
    return null;
  }
  function inNames(c, toks) {
    const V = c.vocab, ws = toks.map((t) => t.t).filter((w) => /^[\p{L}\p{N}]/u.test(w));
    if (!V || !V.titles || ws.length < 2) return false;
    const re = new RegExp(`(?:^|[^\\p{L}\\p{N}])${ws.map(esc).join(" ")}(?![\\p{L}\\p{N}])`, "u");
    return V.titles.some((x) => re.test(x));
  }
  // --- Tags in questions (the shared vocabulary, tagwords.js).
  // The tags the question names: [{ tag, kind, negated, toks }], each on
  // words of the question. After each one found, the rest of the question
  // is read again for the same tag, so a tag named twice is found twice
  // ("virtual book club, online from home").
  function tagHits(c) {
    if (c.tagHits) return c.tagHits;
    const T = tagLib(), v = c.S.tagv, out = (c.tagHits = []);
    if (!T || !v) return out;
    // The question with its corrections ("story tiem" read as "story
    // time"), and where each word stands in it and in the question.
    let text = c.text, back = (n) => n;
    if (c.corrections.length) {
      const map = [];
      let at = 0;
      text = "";
      for (const t of c.T) {
        text += c.text.slice(at, t.s);
        const from = text.length, typed = c.text.slice(t.s, t.e), word = fold(typed).toLowerCase().replace(/['’]/g, "") === t.t ? typed : t.t;
        text += word;
        map.push([from, text.length, t.s, t.e]);
        at = t.e;
      }
      text += c.text.slice(at);
      back = (n, end) => {
        for (const [a, b, s0, e0] of map) if (end ? n <= b && n > a : n >= a && n < b) return end ? e0 : s0;
        const k = map.findIndex(([a]) => a >= n);
        return end ? (k > 0 ? map[k - 1][3] : n) : k >= 0 ? map[k][2] : c.text.length;
      };
    }
    const read = (from) => {
      try {
        const hits = T.tagsOfQuestion(text.slice(from), v);
        return (Array.isArray(hits) ? hits : []).filter((h) => isObj(h) && v.tags.has(h.tag) && h.end > h.start).map((h) => ({ ...h, start: back(h.start + from), end: back(h.end + from, true), at: h.end + from }));
      } catch {
        return [];
      }
    };
    const add = (h) => {
      const toks = c.T.filter((t) => t.s >= h.start && t.e <= h.end);
      if (toks.length && !out.some((x) => x.tag === h.tag && x.start < h.end && h.start < x.end)) out.push({ tag: h.tag, kind: v.tags.get(h.tag).kind, start: h.start, end: h.end, negated: !!h.negated, toks });
    };
    // Each tag once; then the rest of the question after it, for the same
    // tag named again.
    for (const h of read(0)) {
      add(h);
      for (let at = h.at, n = 0; n < 2; n++) {
        const again = read(at).find((x) => x.tag === h.tag);
        if (!again) break;
        add(again);
        at = again.at;
      }
    }
    out.sort((a, b) => a.start - b.start);
    return out;
  }
  // How one takes part: a facet the question names (online, outdoors,
  // indoors, drop-in, sign-up required, sign-up opening soon) is the reading's
  // setting or registration. Of the prices, "paid" ("shows that cost
  // money", "not free", "ticketed") is the reading's price: a price is
  // stated and it is not free; the others stay the core's own reading
  // ("free", "under $10"). A negation inside the facet's words is the
  // facet's own: "not free concerts" is paid concerts.
  // "Online chess club", "virtual lectures": the facet is "online", "virtual"; the
  // rest is what the event is. "Do I need to sign up for chess?" asks about
  // chess: the sign-up words are left out, not asked for.
  function facets(c) {
    const T = tagLib(), v = c.S.tagv;
    // The longer reading of the same words wins: "that cost nothing" is
    // free, never "that cost" (paid) and a word "nothing".
    const hits = tagHits(c);
    const longer = (h) => hits.some((x) => x !== h && x.kind === "facet" && x.toks.length > h.toks.length && x.toks.some((t) => h.toks.includes(t)));
    for (const h of hits) {
      if (h.kind === "facet" && longer(h)) continue;
      // "Not the ones you pay for", "nothing you have to pay for": events
      // with a price are left out (those that list none may follow). The
      // words of the negation before it go with it.
      if (h.kind === "facet" && h.negated && v.tags.get(h.tag).field === "cost" && v.tags.get(h.tag).value === "paid" && !h.toks.some((t) => t.used)) {
        let i = c.T.indexOf(h.toks[0]);
        while (i > 0 && !c.T[i - 1].used && /^(?:the|ones?|those|any|events?|things|but|and|no|not|nothing|none|without|except|excluding|minus|besides|arent|isnt|dont|doesnt)$/.test(c.T[i - 1].t)) i--;
        take(c, c.T.slice(i, c.T.indexOf(h.toks[h.toks.length - 1]) + 1), { kind: "exclude", what: "paid", label: "not paid" });
        continue;
      }
      if (h.kind !== "facet" || h.negated) continue;
      const tag = v.tags.get(h.tag);
      const paid = tag.field === "cost" && tag.value === "paid";
      // (Free in other words than "free": "costs nothing", "won't
      // cost us". "Free" itself is the core's own: see EN.free.)
      const gratis = tag.field === "cost" && str(tag.value).toLowerCase() === "free" && !h.toks.some((t) => t.t === "free");
      if (tag.field !== "setting" && tag.field !== "registration" && !paid && !gratis) continue;
      let toks = h.toks;
      // (A last word that another tag names, or that only says it is an
      // event, is given back.)
      const other = (t) => tagHits(c).some((x) => x !== h && x.toks.includes(t)) || GENERIC.has(stem(t.t)) || KINDS.has(stem(t.t)) || /^(?:events?|activit(?:y|ies)|programs?|things|stuff)$/.test(t.t);
      while (toks.length > 1 && other(toks[toks.length - 1])) {
        const shorter = toks.slice(0, -1);
        let again = [];
        try {
          again = T.tagsOfQuestion(c.text.slice(shorter[0].s, shorter[shorter.length - 1].e), v);
        } catch {}
        if (!(Array.isArray(again) && again.some((x) => isObj(x) && x.tag === h.tag && !x.negated))) break;
        toks = shorter;
      }
      if (toks.some((t) => t.used)) continue;
      if (gratis) {
        take(c, toks, c.parts.some((p) => p.kind === "price" && p.max === 0) ? null : { kind: "price", max: 0, label: "free" });
        continue;
      }
      if (paid) {
        take(c, toks, c.parts.some((p) => p.kind === "price" && p.paid) ? null : { kind: "price", paid: true, label: "paid" });
        continue;
      }
      if (tag.value === "drop-in" && walkTo(c, toks)) continue;
      // "No sign up required": the last word is part of the way of saying
      // it, not a word to search ("required" also names sign-up).
      if (tag.value === "drop-in") {
        const n = c.T[c.T.indexOf(toks[toks.length - 1]) + 1];
        if (n && !n.used && /^(?:needed|required|necessary)$/.test(n.t) && /^(?:no|without)$/.test(toks[0].t)) toks = [...toks, n];
      }
      if (tag.field === "registration") {
        const asking = /\b(?:do|does|will|would|should|must|have to) (?:i|we|you|they|kids|one|people)(?: (?:still|really|also|even))? (?:need|have|got) to$|\b(?:do|does|will|would|should|must) (?:i|we|you|they|kids|one|people)$/i.test(c.text.slice(0, toks[0].s).trim());
        if (asking || c.parts.some((p) => p.kind === "registration")) take(c, toks, null);
        else take(c, toks, { kind: "registration", value: tag.value, label: tag.value === "drop-in" ? (/drop|walk/i.test(c.text.slice(toks[0].s, toks[toks.length - 1].e)) ? "drop-in" : "no registration needed") : tag.value === "opens-soon" ? "sign-up opens soon" : tag.value === "waitlist" ? "waitlist" : tag.value === "closed" ? "sign-up closed" : "sign-up required" });
        continue;
      }
      const had = c.parts.find((p) => p.kind === "setting" && p.value === tag.value);
      take(c, toks, had ? null : { kind: "setting", value: tag.value, label: tag.value });
    }
  }
  // "Walk in" that leads to a place or a thing to walk in is a walk, not a
  // way in ("walk in the park", "walk in Lakeside", "walk in the woods",
  // "walk in forest"; "walk-in clinic", "walk in hours" are ways in). What
  // follows decides: a small word ("the", "our"), a word of the events'
  // places (their locations), a word the shared tags read as a place, or
  // an outdoor word (OUT_WORDS).
  function walkTo(c, toks) {
    const last = toks[toks.length - 1];
    if (toks[0].t !== "walk" || c.text.slice(toks[0].s, last.e).includes("-")) return false;
    const n = c.T[c.T.indexOf(last) + 1];
    if (!n) return false;
    if (STOP.has(n.t) || OUT_WORDS.test(n.t) || (c.vocab && c.vocab.places.has(stem(n.t)))) return true;
    return tagHits(c).some((h) => h.kind === "place" && !h.negated && h.toks.includes(n));
  }
  // A topic named by its own name, singular or plural ("music", "sports",
  // "support groups") is a tag of the reading: events that carry it are
  // full answers. A narrower word ("jazz", "christmas", "parade") stays a
  // word: it asks for less than the whole topic. Its label is the words as
  // asked ("story time" for the tag storytime).
  // Nor is a tag's name inside a phrase that is one thing ("live music",
  // "dance school"): the phrase asks for less than the topic.
  // Verbs that name no subject inside the vocabulary's phrase ("make new
  // friends", "lend a hand", "make and take": the tag the vocabulary reads),
  // though they are not everyday words alone ("make a wreath").
  // Verbs of doing that name no subject before what is done (see the
  // everyday words in readWith).
  const ASK_TOPIC = {
    music: /^(?:concerts?|live music)$/,
    language: /^(?:esl|esol|english (?:class|classes)|in spanish|en espanol|en español|bilingual|bilingue|bilingüe|(?:for )?spanish speakers?)$/,
  };
  const HELD_IN = /^(?:in spanish|en espanol|en español|bilingual|bilingue|bilingüe|(?:for )?spanish speakers?)$/;
  const DOING = /^(?:make|makes|making|take|takes|taking|give|gives|giving|bring|brings|bringing)$/;
  const PHRASE_VERB = /^(?:make|makes|making|take|takes|taking|give|gives|giving|learn|learns|learning|lend|hand|hands|back)$/;
  function topicTags(c) {
    const S = c.S, one = (a, b) => S.phrases.has(stem(a + b)) || S.syn.has(stem(a + b));
    const school = new RegExp(`^(?:${EN.otherSchools})$`);
    // A filler or generic word at either end of the vocabulary's phrase is
    // not part of the tag ("volunteer opportunities": volunteer; "nature
    // programs": nature, and "programs" stays a word).
    const filler = new RegExp(`^(?:${EN.filler})$`), loose = (t) => filler.test(t.t) || GENERIC.has(stem(t.t));
    for (const h0 of tagHits(c)) {
      let a = 0, b = h0.toks.length;
      if (!namesTag(h0.toks.map((t) => t.t), h0.tag)) {
        while (b - a > 1 && loose(h0.toks[b - 1])) b--;
        while (b - a > 1 && loose(h0.toks[a])) a++;
      }
      const h = a || b < h0.toks.length ? { ...h0, toks: h0.toks.slice(a, b) } : h0;
      // A phrase none of whose words names a subject ("a group to talk to",
      // "meet people", "lost my husband": small, generic, filler and
      // everyday words; two or more, one at least not small) asks for the
      // tag the vocabulary reads in it: the tag is the subject, and its
      // words are not searched.
      const bare = h0.kind === "topic" && !h0.negated && h0.toks.length >= 2 && !h0.toks.some((t) => t.used) && h0.toks.some((t) => !STOP.has(t.t))
        && h0.toks.every((t) => STOP.has(t.t) || loose(t) || S.everyday.has(t.t) || /^(?:someone|somebody|anyone|anybody|people|others|folks)$/.test(t.t) || PHRASE_VERB.test(t.t));
      if (bare) {
        take(c, h0.toks, { kind: "tag", tag: h0.tag, label: h0.tag });
        continue;
      }
      // A phrase the vocabulary reads as a topic and as people, the same
      // words ("mom groups": support groups, for families): both.
      const whom = h0.kind === "topic" && !h0.negated && h0.toks.length >= 2 && !h0.toks.some((t) => t.used) && tagHits(c).filter((x) => x.kind === "audience" && !x.negated && Object.hasOwn(EN.groups, x.tag) && x.toks.length === h0.toks.length && x.toks.every((t, k) => t === h0.toks[k]));
      if (whom && whom.length) {
        take(c, h0.toks, { kind: "tag", tag: h0.tag, label: h0.tag });
        c.parts.push({ kind: "audience", groups: [...new Set(whom.map((x) => x.tag))], ages: [], range: null, label: EN.groups[whom[0].tag][0], toks: h0.toks, withTopic: true });
        continue;
      }
      // Words that ask for the whole topic though they are not its name:
      // "concert", "live music" (music; a title that says it comes first),
      // "esl", "english classes" (language, taught), "in spanish", "bilingual",
      // "spanish speakers" (language, held in it: see heldIn).
      // (Not inside a phrase that names one kind: "christmas concert",
      // "symphony concert" stay words.)
      // ("live music": the vocabulary finds "music"; the phrase asks.)
      const pre = c.T[c.T.indexOf(h.toks[0]) - 1];
      const ht = h.tag === "music" && h.toks.length === 1 && h.toks[0].t === "music" && pre && !pre.used && pre.t === "live" ? [pre, ...h.toks] : h.toks;
      const said = ht.map((t) => t.t).join(" ");
      const before = c.T[c.T.indexOf(ht[0]) - 1], after = c.T[c.T.indexOf(ht[ht.length - 1]) + 1];
      const apart = (t) => !t || STOP.has(t.t) || S.everyday.has(t.t) || TIME_NEXT.test(t.t) || EN.weekdays.includes(t.t) || /^(?:free|live|outdoor|outdoors|indoor|local|cheap|any|good|big|upcoming|nearby|weekend|weekends|tonight|today|tomorrow|this|next|near|for|with|or|and)$/.test(t.t);
      if (h.kind === "topic" && !h.negated && !ht.some((t) => t.used) && Object.hasOwn(ASK_TOPIC, h.tag) && ASK_TOPIC[h.tag].test(said) && (h.tag !== "music" || (apart(before) && apart(after)))) {
        // ("live music" boosts no title word: "Live Piano" is not it.)
        take(c, ht, { kind: "tag", tag: h.tag, label: said, boost: h.tag === "music" && said !== "live music" ? ht.map((t) => t.t).filter((w) => !STOP.has(w)) : [], held: h.tag === "language" && HELD_IN.test(said) ? said : "" });
        continue;
      }
      if (h.kind !== "topic" || h.negated || h.toks.some((t) => t.used) || !namesTag(h.toks.map((t) => t.t), h.tag)) continue;
      const at = c.T.indexOf(h.toks[0]), prev = c.T[at - 1], next = c.T[at + h.toks.length], own = h.toks.map((t) => t.t).join("");
      if ((next && !next.used && (one(own, next.t) || (next.t === "school" && school.test(own)))) || (prev && !prev.used && one(prev.t, own))) continue;
      take(c, h.toks, { kind: "tag", tag: h.tag, label: h.toks.map((t) => t.t).join(" ") });
    }
  }
  // "Not at a bar", "not at a brewery": the kind of place the shared
  // vocabulary names is left out too (an event at a brewing company), beside
  // the words themselves.
  function placesLeftOut(c) {
    for (const h of tagHits(c)) {
      if (h.kind !== "place" || !h.negated) continue;
      const part = c.parts.find((p) => p.kind === "exclude" && p.what === "word" && p.toks && p.toks.some((t) => h.toks.includes(t)));
      if (part) part.place = h.tag;
      else {
        const free = h.toks.filter((t) => !t.used && !STOP.has(t.t) && /^\p{L}{2,}$/u.test(t.t));
        if (free.length) take(c, free, { kind: "exclude", what: "word", word: free.map((t) => t.t).join(" "), place: h.tag, label: "not " + free.map((t) => t.t).join(" ") });
      }
    }
  }
  // The words name the tag by its own name, singular or plural, or by
  // another spelling of it (EN.spellings: "theatre" names theater).
  const namesTag = (ws, tag) => {
    const a = stem(ws.join("")), b = stem(tokenize(tag).map((t) => t.t).join(""));
    if (!a) return false;
    if (Object.hasOwn(EN.tagNames, tag) && EN.tagNames[tag].split("|").includes(ws.join(" "))) return true;
    return a === b || (active().syn.get(a) || []).some((y) => y.sp && stem(tokenize(y.w).map((t) => t.t).join("")) === b);
  };
  function parse(c) {
    const S = c.S, NEG = EN.negate;
    // Topics read first: a topic's "first" sees every word of the question
    // free; "early" reads before the core's own patterns.
    hook(S, "first", [c], () => cWrong(c, S));
    hook(S, "early", [c], () => cWrong(c, S));
    // Leaving things out comes first: "no kids" is not a question for kids.
    // ("For adults but not kids": no event for kids, even beside adults.)
    R(c, "(?:no|without|not for|not with|(?:but |and )?not) (?:the |my |our |any )?(?:kids|children|kid|child|babies|toddlers)", () => ({ kind: "exclude", what: "children", label: "no kids" }));
    // "kid-free" is adults only; "kids free" is kids, free.
    R(c, "(?:kid|child) (?:- )?free|(?:kids|children) - free|adults? (?:- )?only|grown (?:- )?ups? only|(?:18|21) (?:\\+|and (?:over|up|older))|over (?:18|21)", () => ({ kind: "exclude", what: "adults-only", label: "adults only" }));
    // A question about an event's facts ("is chess club free", "do i have to
    // sign up", "how much is it"): its cost or sign-up is shown with each
    // answer (q.facts), and no answer is left out for it. (Not "are there
    // free concerts": that asks for free ones.)
    const fact = (k) => {
      (c.facts = c.facts || new Set()).add(k);
      return null;
    };
    R(c, "(?:or )?(?:do|does|will|would) (?:i|we|you|they|one|kids|people|someone) (?:have|need|got) to (?:sign up|signup|register|pre register|preregister|book|reserve|rsvp)(?: in advance| ahead| first| beforehand)?|(?:or )?(?:is|are) (?:a )?(?:sign up|signup|registration|rsvp|pre registration|preregistration|a reservation) (?:required|needed|necessary)", () => fact("registration"));
    R(c, "how much (?:is|are|does|do)(?: it| they| that)?(?: cost)?|(?:or )?(?:do|does) (?:it|they|that) cost(?: anything| money)?|(?:or )?(?:do|does) (?:i|we|you) (?:have|need) to pay|what (?:does it|do they|does that) cost", () => fact("price"));
    if (c.T.length > 2 && /^(?:is|are|does|do|will)$/.test(c.T[0].t) && !/^(?:there|theres|anything|any|something|everything)$/.test(c.T[1].t))
      R(c, "(?:for )?free(?: of charge)?|(?:a )?(?:fee|cost|charge)", () => fact("price"));
    // A sign-up that is not open yet: the events whose sign-up opens soon
    // (with tagwords.js, its facet "sign-up opens soon": see facets).
    if (!c.S.tagv) R(c, "(?:(?:the )?(?:sign (?:- )?ups?|signups?|registrations?) (?:isn t|isnt|is not|aren t|arent|are not|not) (?:open|opened|available)(?: yet)?|(?:sign (?:- )?ups?|signups?|registrations?) (?:opens?|opening) (?:soon|later)|not (?:open|opened) (?:for (?:registration|sign (?:- )?ups?) )?yet)", () => ({ kind: "registration", value: "opens-soon", label: "sign-up opens soon" }));
    // How one takes part, named with the shared tag words: online,
    // outdoors, indoors, drop-in, sign-up required (without tagwords.js,
    // the core's own words below).
    facets(c);
    R(c, c.S.tagv ? EN.noSignUp : EN.dropIn, (m, toks) => (walkTo(c, toks) ? false : { kind: "registration", value: "drop-in", label: "no registration needed" }));
    // ("Do I need to sign up for chess?" asks about chess: the words are left
    // out, not asked for.)
    if (!c.parts.some((p) => p.kind === "registration"))
      R(c, EN.signUp, (m, toks) => (/\b(?:do|does|will|would|should|must) (?:i|we|you|they|kids|one|people)(?: (?:still|really|also|even))?$/i.test(c.text.slice(0, toks[0].s).trim()) ? null : { kind: "registration", value: "required", label: "sign-up required" }));
    R(c, EN.under.replace("MONEYWORDS", MONEY_WORDS), (m) => {
      const n = moneyOf(m[1] || m[2] || m[3]);
      return n > 0 && { kind: "price", max: n, label: "under $" + n };
    });
    // A price named ("events that cost 30 dollars", "$30", "40 bucks", "5
    // dollar events", "five dollars"): events that list that price.
    R(c, `(?:(?:costs?|costing|priced at|for|is|are) )?(?:\\$ (\\d{1,4})(?: dollars?| bucks?)?|(\\d{1,4}|${MONEY_WORDS}) (?:dollars?|bucks?))`, (m) => {
      const n = moneyOf(m[1] || m[2]);
      return n > 0 && { kind: "price", max: n, at: n, label: "$" + n };
    });
    R(c, EN.cheap, () => ({ kind: "price", max: S.cheap, label: `cheap (up to $${S.cheap})` }));
    // Open or closed asked ("will anything be open on Thanksgiving", "what's
    // closed tomorrow"): the closings and opening hours are answers, first
    // (q.status). Not "open house", "open mic", "open play".
    R(c, "(?:(?:is|are|will be|be|stays?|still) (?:anything|everything|anywhere|any ?place|something|it|stores?|shops?)? ?|(?:what s|whats|what is|what are|anything|everything|whats still|what s still) )(open|closed)(?! (?:house|houses|mic|mics|studio|play|swim|gym|skate|call|forum|enrollment|registration|session|sessions|space|lab|hours))", (m) => ({ kind: "status", value: m[1], label: "open or closed" }));
    // Free time is not a price: "an hour free", "free time", "we're free".
    R(c, "(?:(?:an?|one|two|three|few|couple(?: of)?|some|the) )?(?:hours?|minutes?|mins?) free|free (?:time|hours?|minutes?)|(?:i m|im|i am|we re|were|we are|you re|youre) free", () => null);
    // "free" is a price alone or after filler, people or "is"; "gluten free",
    // "scent-free", "smoke free" are not.
    R(c, EN.free, (m, toks) => {
      const prev = c.T[c.T.indexOf(toks[0]) - 1];
      if (prev && !prev.used && /^\p{L}+$/u.test(prev.t) && !STOP.has(prev.t) && !c.S.freeOk.test(" " + prev.t + " ")) return false;
      return { kind: "price", max: 0, label: "free" };
    }, true);
    R(c, `(?:${NEG}) (?:on )?(${WDF})s?`, (m) => ({ kind: "exclude", what: "weekday", days: [wdOf(m[1])], label: `except ${cap(m[1])}s` }));
    R(c, `(?:${NEG}) (?:on )?(?:the )?weekends?`, () => ({ kind: "exclude", what: "weekday", days: [6, 0], label: "except weekends" }));
    R(c, `(?:${NEG}) (?:on )?weekdays`, () => ({ kind: "exclude", what: "weekday", days: [1, 2, 3, 4, 5], label: "except weekdays" }));
    R(c, `(?:${NEG}) (?:outdoors?|outside)`, () => ({ kind: "exclude", what: "setting", value: "outdoors", label: "not outdoors" }));
    R(c, `(?:${NEG}) (?:indoors?|inside)`, () => ({ kind: "exclude", what: "setting", value: "indoors", label: "not indoors" }));
    R(c, `(?:${NEG}) (?:online|virtual|on zoom|zoom)`, () => ({ kind: "setting", value: "in-person", label: "in person" }));
    R(c, `(?:${NEG}) (?:in the )?(morning|afternoon|evening|night)s?`, (m) => ({ kind: "exclude", what: "time", time: m[1], label: `not in the ${m[1]}` }));
    for (let i = 0; i < c.T.length - 1; i++) {
      const t = c.T[i];
      // (Also without an apostrophe or in other words: "arent", "isnt",
      // "dont", "besides", "other than", "rather than", "apart from".)
      const two = (t.t === "than" && /^(?:other|rather)$/.test((c.T[i - 1] || {}).t || "")) || (t.t === "from" && (c.T[i - 1] || {}).t === "apart");
      if (t.used || !(two || /^(?:no|not|without|except|excluding|minus|besides|arent|isnt|dont|doesnt|wasnt|werent|aint)$/.test(t.t))) continue;
      let j = i + 1;
      // ("Other than go to the Riverton Hall", "besides going to": the place.)
      while (j < c.T.length && !c.T[j].used && /^(?:any|the|a|an|more|for|on|at|in|go|going|to|be|being|visit|visiting|attend|attending)$/.test(c.T[j].t)) j++;
      const n = c.T[j];
      if (!(n && !n.used && /^\p{L}{2,}$/u.test(n.t) && !STOP.has(n.t))) continue;
      // What is left out runs to the next small word, date or time word,
      // filler word or "and"/"or": "not open mic", "but not blue heron lodge"
      // leave out the whole name, and none of its words is asked for.
      const more = (x) => !!x && !x.used && /^\p{L}{2,}$/u.test(x.t) && !STOP.has(x.t) && !TIME_NEXT.test(x.t) && !FILLER_ONE.test(x.t) && !/^(?:nor|but)$/.test(x.t);
      const upTo = (a) => {
        let b = a;
        while (b - a < 3 && more(c.T[b + 1])) b++;
        return b;
      };
      j = upTo(j);
      const word = c.T.slice(c.T.indexOf(n), j + 1).map((x) => x.t).join(" ");
      take(c, c.T.slice(two && !c.T[i - 1].used ? i - 1 : i, j + 1), { kind: "exclude", what: "word", word, label: "not " + word });
      // "except karaoke and pubs", "no sports or games": each is left out.
      for (let k = j + 1; k + 1 < c.T.length && /^(?:and|or|nor|,)$/.test(c.T[k].t) && !c.T[k].used; ) {
        let m = k + 1;
        while (m < c.T.length && !c.T[m].used && /^(?:any|the|a|an|more)$/.test(c.T[m].t)) m++;
        const x = c.T[m];
        if (!(x && !x.used && /^\p{L}{2,}$/u.test(x.t) && !STOP.has(x.t))) break;
        const z = upTo(m), w2 = c.T.slice(m, z + 1).map((y) => y.t).join(" ");
        take(c, c.T.slice(k, z + 1), { kind: "exclude", what: "word", word: w2, label: "not " + w2 });
        k = z + 1;
      }
    }
    // "Anything but sports", "everything but jazz": a topic the shared
    // vocabulary reads as left out, after "but", is left out (its words, and
    // the events that carry the tag they name).
    for (const h of tagHits(c)) {
      if (h.kind !== "topic" || !h.negated || h.toks.some((t) => t.used)) continue;
      let i = c.T.indexOf(h.toks[0]) - 1;
      while (i >= 0 && !c.T[i].used && STOP.has(c.T[i].t) && c.T[i].t !== "but") i--;
      const words = h.toks.filter((t) => /^\p{L}{2,}$/u.test(t.t) && !STOP.has(t.t));
      if (i < 0 || c.T[i].used || c.T[i].t !== "but" || !words.length) continue;
      const word = words.map((t) => t.t).join(" ");
      take(c, c.T.slice(i, c.T.indexOf(h.toks[h.toks.length - 1]) + 1), { kind: "exclude", what: "word", word, label: "not " + word });
    }
    seasons(c);
    holidays(c);
    dates(c);
    relative(c);
    weekdays(c);
    leads(c);
    timesOfDay(c);
    audience(c);
    // A topic named by its own name ("music", "sports", "support groups").
    topicTags(c);
    placesLeftOut(c);
    // (A setting said twice, "indoor fun, indoors": one part.)
    for (const [value, src] of EN.settings)
      R(c, `(?:(?:at|in|on|for) )?(?:the )?(?:${src})`, (m, toks) => {
        const had = c.parts.find((p) => p.kind === "setting" && p.value === value);
        if (!had) return { kind: "setting", value, label: value.replace("-", " ") };
        const T = c.T, a = T.indexOf(had.toks[had.toks.length - 1]), b = T.indexOf(toks[0]);
        if (b > a && T.slice(a + 1, b).every((t) => t.used || STOP.has(t.t))) had.toks.push(...toks);
        return null;
      });
    // "Things to do", "activities": events, not the closings of a break.
    R(c, EN.filler, (m) => {
      if (/\b(?:do|activit\w*|events?|happening|going on|stuff|things|ideas|plans|options|places)\b/.test(m[0])) c.events = true;
      return null;
    });
    hook(S, "late", [c], () => cWrong(c, S));
  }

  function assemble(c, now, tz, sv) {
    const S = c.S;
    const q = { text: c.text, now: now.toISOString(), timezone: tz, today: dateOf(c.today), when: [], dated: false, default_window: false, weekdays: null, day_starts: null, times: null, audience: null, exclude: { audience: null, weekdays: [], settings: [], times: [], words: [] }, price: null, setting: null, registration: null, words: [], subjects: [], any: false, topic: "", boost: [], corrections: c.corrections, label: "", chips: [], alternative: null, settings: sv };
    const isWord = (t) => !t.used && !STOP.has(t.t) && (/^\p{L}{2,}$/u.test(t.t) || /^\d+$/.test(t.t));
    // A holiday named without a date word is what the events are about
    // ("Christmas concert", "christmas"). Beside other words it is searched
    // in the usual window; alone, from now until the holiday, with the day
    // itself offered as the other reading.
    const alone = !c.T.some(isWord) && !c.parts.some((p) => p.kind === "subject");
    // (Beside a question about closings, "is school closed for mlk day", "anything
    // open on christmas", the holiday is the day asked.)
    const dayAsk = c.parts.some((p) => (p.kind === "subject" && p.value === "school-closed") || p.kind === "status");
    for (const p of c.parts)
      if (p.asWords) {
        for (const t of p.toks) t.used = false;
        p.kind = null;
      } else if (p.soft && !dayAsk) {
        for (const t of p.toks) t.used = false;
        p.kind = null;
        if (alone) {
          const d = p.win.to, toks = p.toks;
          const alt = { w: win(c, d, d), text: (c.text.slice(0, toks[0].s) + "on " + c.text.slice(toks[0].s)).replace(/\s+/g, " ").trim() };
          if (d - c.today <= S.days) Object.assign(p, { kind: "when", runup: true, alt, win: win(c, c.today, d, c.nowAbs), label: `up to ${p.holiday}, ${span(c.today, d)}` });
          else c.runupAlt = Object.assign(p, { alt });
        }
      }
    const parts = c.parts.filter((p) => p.kind).sort((a, b) => a.toks[0].s - b.toks[0].s);
    const time = (name, label) => {
      const r = S.times[name];
      (q.times = q.times || []).push({ name, label: label || name.replace("_", " "), from: hhmm(r[0]), to: hhmm(r[1]) });
    };
    const whens = parts.filter((p) => p.kind === "when" && !p.runup);
    // "Tuesday in December": the single weekday becomes a filter.
    // ("Tomorrow or Saturday" stays two days.)
    for (const p of whens) if (p.wd !== undefined && whens.some((o) => o.wd === undefined && o.win && o.win.to - o.win.from >= 6)) Object.assign(p, { kind: "weekdays", days: [p.wd], label: cap(EN.weekdays[p.wd]) });
    // Two windows, one inside the other ("in December next week", "this
    // weekend in December"): the narrower one.
    for (const p of whens)
      if (p.kind === "when" && p.win && whens.some((o) => o !== p && o.kind === "when" && o.win && o.win.from >= p.win.from && o.win.to <= p.win.to && o.win.to - o.win.from < p.win.to - p.win.from)) Object.assign(p, { outer: true, label: p.name });
    // "This year" beside another date ("dates of spring break this year"):
    // the coming one, not a window of its own.
    for (const p of whens) if (p.kind === "when" && p.name === "this year" && whens.some((o) => o !== p && o.kind === "when" && !o.outer)) Object.assign(p, { outer: true, label: p.name });
    // Free and paid from words side by side ("free admission fee"): not
    // both; the one said first, and the other is named as left aside.
    {
      const free = parts.find((p) => p.kind === "price" && !p.paid && p.max === 0), paid = parts.find((p) => p.kind === "price" && p.paid);
      const ix = (p, k) => c.T.indexOf(k ? p.toks[p.toks.length - 1] : p.toks[0]);
      if (free && paid && Math.max(ix(free), ix(paid)) - Math.min(ix(free, 1), ix(paid, 1)) <= 1) {
        const later = ix(free) <= ix(paid) ? paid : free;
        later.kind = null;
        parts.splice(parts.indexOf(later), 1);
        (q.ignored = q.ignored || []).push(later.toks.map((t) => t.t).join(" "));
      }
    }
    for (const p of parts) {
      if (p.kind === "tag" && Array.isArray(p.boost)) q.boost.push(...p.boost);
      if (p.kind === "tag" && p.held) q.held_in = "spanish";
      if (p.kind === "subject") q.subjects.push(p.value);
      else if (p.kind === "when" && p.outer) continue;
      else if (p.kind === "when") {
        const w = p.win;
        if (p.holiday) q.boost.push(...tokenize(p.holiday).map((t) => t.t).filter((t) => t.length > 2));
        q.when.push({ from: dateOf(w.from), to: dateOf(w.to), start: stamp(w.s), end: stamp(w.e), label: p.label });
        if (!p.runup) q.dated = true;
        if (p.time) time(p.time);
        if (p.alt && !q.alternative) {
          const toks = p.toks;
          q.alternative = { label: span(p.alt.w.shown, p.alt.w.to), text: (c.text.slice(0, toks[0].s) + p.alt.text + c.text.slice(toks[toks.length - 1].e)).replace(/\s+/g, " ").trim(), when: { from: dateOf(p.alt.w.from), to: dateOf(p.alt.w.to), start: stamp(p.alt.w.s), end: stamp(p.alt.w.e) } };
        }
      } else if (p.kind === "weekdays") {
        q.weekdays = [...new Set([...(q.weekdays || []), ...p.days])];
        if (p.from5 !== undefined && p.from5 > 0) q.day_starts = { 5: hhmm(p.from5) };
        if (p.time) time(p.time);
      } else if (p.kind === "status") q.status = p.value;
      else if (p.kind === "time") {
        if (p.range) (q.times = q.times || []).push({ name: "custom", label: p.label, from: hhmm(p.range[0]), to: hhmm(p.range[1]) });
        else time(p.time);
      } else if (p.kind === "audience") {
        const a = (q.audience = q.audience || { groups: [], ages: [], range: null, words: [] });
        // The asker's own word ("babies", "toddlers") also ranks events that use it.
        a.words = (a.words || []).concat(p.toks.map((t) => t.t).filter((w) => /^\p{L}{3,}$/u.test(w) && !STOP.has(w) && !/^(?:years?|yrs?|olds?|ages?|aged|under|younger|than|older|people|folks?|persons?|whole)$/.test(w)));
        for (const g of p.groups) if (!a.groups.includes(g)) a.groups.push(g);
        a.ages.push(...p.ages);
        if (p.range) a.range = p.range;
        // (Read with a topic from the same words, "mom groups": an event
        // that may suit them is a full answer; see attempt.)
        if (p.withTopic && !a.hard) a.soft = true;
        else {
          delete a.soft;
          Object.defineProperty(a, "hard", { value: true, enumerable: false, configurable: true });
        }
      } else if (p.kind === "exclude") {
        const x = q.exclude;
        if (p.what === "children" || p.what === "adults-only") {
          x.audience = x.audience === "adults-only" ? x.audience : p.what;
          if (p.what === "adults-only") {
            q.audience = q.audience || { groups: [], ages: [], range: null };
            if (!q.audience.groups.includes("adults")) q.audience.groups.push("adults");
          }
        } else if (p.what === "weekday") x.weekdays.push(...p.days);
        else if (p.what === "paid") x.paid = true;
        else if (p.what === "setting") x.settings.push(p.value);
        else if (p.what === "time") x.times.push({ name: p.time, from: hhmm(S.times[p.time][0]), to: hhmm(S.times[p.time][1]) });
        else {
          x.words.push(p.word);
          if (p.place && !(x.places || []).includes(p.place)) (x.places = x.places || []).push(p.place);
        }
      } else if (p.kind === "price") {
        // "Paid" ({ paid: true }) with a most ("paid events under $20"): both.
        const was = q.price || {};
        if (p.paid) q.price = { ...was, paid: true, label: was.label ? "paid, " + was.label : "paid" };
        else q.price = { ...(was.paid ? { paid: true } : {}), ...(p.at ? { at: p.at } : {}), max: Math.min(p.max, Number.isFinite(was.max) ? was.max : Infinity), label: was.paid ? "paid, " + p.label : p.label };
      }
      else if (p.kind === "setting") q.setting = p.value;
      else if (p.kind === "registration") q.registration = p.value;
      else if (p.kind === "tag" && !(q.tags || []).some((t) => t.tag === p.tag)) (q.tags = q.tags || []).push({ tag: p.tag, words: p.toks.map((t) => t.t) });
    }
    // A time of day and an hour together ("early morning before 9 am",
    // "tonight after 8"): the hours in both, unless the question says "or".
    if (Array.isArray(q.times) && q.times.length > 1 && !c.T.some((t) => t.t === "or")) {
      const named = q.times.filter((t) => t.name !== "custom"), hours = q.times.filter((t) => t.name === "custom");
      const both = [];
      for (const a of named)
        for (const b of hours) {
          const from = Math.max(mins(a.from), mins(b.from)), to = Math.min(mins(a.to), mins(b.to));
          if (from < to) both.push({ name: "custom", label: b.label, from: hhmm(from), to: hhmm(to) });
        }
      if (named.length && hours.length && both.length) q.times = both;
    }
    // A bare weekday + time of day whose time window on today already ended
    // ("sunday morning" asked on Sunday at 3:30 pm): advance to next week's
    // occurrence of that weekday instead of returning zero events.
    if (
      q.when.length === 1 &&
      Array.isArray(q.times) &&
      q.times.length > 0 &&
      q.times.every((t) => mins(t.to) <= c.nowAbs - c.today * DAY)
    ) {
      const wp = parts.find(
        (p) =>
          p.kind === "when" &&
          !p.outer &&
          !p.runup &&
          p.wd !== undefined &&
          p.win &&
          p.win.from === c.today &&
          p.win.to === c.today,
      );
      if (wp && !/^this\b/i.test(c.text.slice(wp.toks[0].s, wp.toks[wp.toks.length - 1].e))) {
        const nextD = c.today + 7;
        const nw = win(c, nextD, nextD);
        wp.win = nw;
        wp.label = `${cap(EN.weekdays[wp.wd])}, ${fmt(nextD)}`;
        q.when[0] = {
          from: dateOf(nw.from),
          to: dateOf(nw.to),
          start: stamp(nw.s),
          end: stamp(nw.e),
          label: wp.label,
        };
      }
    }
    if (c.runupAlt && !q.alternative) {
      const a = c.runupAlt.alt.w;
      q.alternative = { label: span(a.shown, a.to), text: c.runupAlt.alt.text, when: { from: dateOf(a.from), to: dateOf(a.to), start: stamp(a.s), end: stamp(a.e) } };
    }
    // Everyday words (EN.everyday and the site's everyday_words): beside
    // anything else the question says (a part of the reading, or another
    // word), they are not searched, and the reading names them as ignored
    // ("my 6 year old needs ideas": ignoring “needs”). Not one a
    // topic keeps as its own (t.keep: "half days", "last day" of the
    // school calendar), nor one
    // that is part of a name with the next word that is not a small word,
    // before or after it: in an event's title, organizer or place ("open
    // house"), or in a description in capitals ("run by Let's Play Quiz").
    {
      // (A verb of doing before what is done names no subject: "making
      // birdhouses", "somewhere to take a preschooler", "make a wreath"; alone, or
      // before a small word, it stays: "make and take".)
      const after = (t) => c.T[c.T.indexOf(t) + 1];
      // ("Bring your own": what to bring is the subject, "bring your own
      // yarn".)
      const doing = (t) => DOING.test(t.t) && !!after(t) && /^[\p{L}]/u.test(after(t).t) && (!STOP.has(after(t).t) || /^(?:a|an|the|my|our|your|his|her|their|some)$/.test(after(t).t)) && !(c.T[c.T.indexOf(t) + 2] && c.T[c.T.indexOf(t) + 2].t === "own");
      // (And "house" in "stuck in the house", "out of my house": home.)
      const home = (t) => /^(?:house|home)$/.test(t.t) && /\b(?:out of|stuck (?:in|at)|cooped up in|around|bored at) (?:the|my|our)? ?$/.test(c.T.slice(Math.max(0, c.T.indexOf(t) - 4), c.T.indexOf(t)).map((x) => x.t).join(" ") + " ");
      // (And a parent beside other people asked, "where can mom take the
      // baby": the one who goes along. Alone it stays a word: "mommy and me".)
      const along = (t) => /^(?:mom|mommy|mother|dad|daddy|father)$/.test(t.t) && parts.some((p) => p.kind === "audience" && !(p.toks || []).includes(t));
      // (And with a sport or a team named, the verbs of a fixture: "who do
      // the boys face", "when do the girls take on Lakeside", "go up against".)
      // (Boys or girls with such a verb are a team too: "when do the girls
      // take on Lakeside".)
      const sporty = c.T.some((t) => SPORT_NAMED.test(t.t)) || (c.T.some((t) => /^(?:boys|girls)$/.test(t.t)) && c.T.some((t, i) => /^(?:face|faces|facing|versus|vs|against)$/.test(t.t) || (/^(?:take|takes|taking)$/.test(t.t) && (c.T[i + 1] || {}).t === "on") || (/^(?:go|goes|going)$/.test(t.t) && (c.T[i + 1] || {}).t === "up")));
      const nx = (t, k = 1) => (c.T[c.T.indexOf(t) + k] || {}).t, pv = (t, k = 1) => (c.T[c.T.indexOf(t) - k] || {}).t;
      const fixture = (t) => sporty && (/^(?:face|faces|facing|versus|vs|against|play|plays|playing|compete|competes|competing)$/.test(t.t) || (/^(?:take|takes|taking)$/.test(t.t) && nx(t) === "on") || (/^(?:go|goes|going)$/.test(t.t) && nx(t) === "up" && nx(t, 2) === "against") || (t.t === "up" && pv(t) && /^(?:go|goes|going)$/.test(pv(t)) && nx(t) === "against"));
      const rest = c.T.filter(isWord), day = (t) => S.everyday.has(t.t) || doing(t) || home(t) || along(t) || fixture(t);
      const titled = (t) => inTitleWith(c, t);
      const said = parts.some((p) => p.kind && !p.runup) || rest.some((t) => !day(t) && !/^\d+$/.test(t.t));
      if (said) for (const t of rest.filter((t) => day(t) && !t.named && !t.keep && !titled(t))) {
        t.used = true;
        (q.ignored = q.ignored || []).push(t.t);
      }
      // ("Not" before an everyday word, "not too long", says nothing to
      // leave out, and is no word to find.)
      if (said)
        for (const t of rest.filter((t) => t.t === "not" && !t.used)) {
          const i = c.T.indexOf(t);
          const n = c.T.slice(i + 1).find((x) => !STOP.has(x.t));
          if (!n || (n.used && q.ignored && q.ignored.includes(n.t))) t.used = true;
        }
    }
    // The topics: is the question about them? Each that says so adds its own
    // fields to the reading (q.school, q.sports).
    // (The words of a tag named count among them, in the question's order:
    // to a topic, "dance" in "dance school" is a word of the question.)
    const tagged = new Set(parts.filter((p) => p.kind === "tag").flatMap((p) => p.toks));
    const words = c.T.filter((t) => isWord(t) || tagged.has(t)).map((t) => t.t).join(" ");
    const x = { c, parts, words, label: null, listed: null };
    // "Things to do", "what can we do", "plans", "what is going on": the
    // question asks for things to do, so notices are no answer (see attempt).
    const dateToks = new Set(parts.filter((p) => p.kind === "when" || p.kind === "weekdays" || p.kind === "time" || p.isBreak || (p.value === "school-closed" && !p.check)).flatMap((p) => p.toks));
    q.to_do = !!c.events && !NOTICE_ASK.test(" " + c.T.filter((t) => !dateToks.has(t)).map((t) => t.t).join(" ") + " ");
    let about = false;
    // (What each of these hooks leaves is checked: see readingWrong.)
    const left = () => readingWrong(q, x, parts, c, S);
    for (const [t, my] of S.on) if (typeof t.about === "function" && call(t, "about", [q, x], my, left)) about = true;
    // "next": the soonest first, on a question about a topic.
    q.next = !!(about && c.T.some((t) => !t.used && /^(?:next|upcoming|soonest)$/.test(t.t)));
    // Days off school asked ("what days off do the kids have in february"):
    // the kids are the school's, not who an event is for; the answer is the
    // closings. (Not when things to do are asked: "what is on for kids
    // during the break" asks for events for kids.)
    const toDo = c.events || /(?:^|[^\p{L}])(?:what(?:'s|s| is) on|anything|something|things?|activit\w*|events?|to do|fun|happening|going on)(?![\p{L}])/u.test(c.text.toLowerCase());
    if (!toDo && parts.some((p) => p.kind === "subject" && p.value === "school-closed") && isObj(q.audience) && Array.isArray(q.audience.groups) && q.audience.groups.length && q.audience.groups.every((g) => /^(?:kids|children|teens|tweens|students)$/.test(g)) && !q.audience.range && !(q.audience.ages || []).length) {
      q.audience = null;
      for (let i = parts.length - 1; i >= 0; i--) if (parts[i].kind === "audience") parts.splice(i, 1);
    }
    // The topics' answers to the reading: closings, a note, a window.
    hook(S, "reading", [q, x], left);
    if (!q.note) {
      const noted = parts.find((p) => p.note);
      if (noted) Object.assign(q, { note: noted.note, ended: !!noted.ended });
    }
    q.ended = !!q.ended;
    if (c.facts && c.facts.size) q.facts = [...c.facts].sort();
    if (typeof q.note !== "string") q.note = null;
    hook(S, "settle", [q, x], left);
    // A question about a topic looks through what is listed (up to a year):
    // x.listed, from the last topic that gave one.
    let extraLabel = x.label;
    // (From a day of its own when it says so: the last games listed.)
    const listed = x.listed ? x.listed.end : -Infinity;
    if (!q.when.length && listed >= c.today) {
      const from = typeof x.listed.from === "number" && x.listed.from > c.today ? x.listed.from : c.today;
      const w = win(c, from, Math.max(from, Math.min(listed, c.today + 366)), from > c.today ? undefined : c.nowAbs);
      extraLabel = from > c.today ? `${x.listed.name}, ${w.to > from ? span(from, w.to) : fmt(from)}` : `${x.listed.name}, to ${fmt(w.to)}`;
      q.when.push({ from: dateOf(w.from), to: dateOf(w.to), start: stamp(w.s), end: stamp(w.e), label: extraLabel });
    }
    // A name asked whose events all come after the usual window ("the
    // spring gala" in April): the window runs to the first of them.
    const later = c.name ? c.name.days.filter((d) => d >= c.today) : [];
    const beyond = !q.when.length && later.length > 0 && Math.min(...later) > c.today + S.days && Math.min(...later) <= c.today + 400;
    if (beyond) {
      const w = win(c, c.today, Math.min(...later), c.nowAbs);
      extraLabel = `to ${fmt(w.to)}`;
      q.when.push({ from: dateOf(w.from), to: dateOf(w.to), start: stamp(w.s), end: stamp(w.e), label: extraLabel });
    }
    if (!q.when.length) {
      const w = win(c, c.today, c.today + S.days, c.nowAbs);
      q.when.push({ from: dateOf(w.from), to: dateOf(w.to), start: stamp(w.s), end: stamp(w.e), label: `next ${S.days} days` });
      q.default_window = true;
    }
    // The name (see nameIn), for run: its events come first. `strong`: a
    // word of it was read otherwise (a date, a time, an age), or its events
    // are past the usual window; then the other answers follow, lower.
    // (Not a day's name, every word of it read as the day: "christmas eve"
    // is the day, not "Closed for Christmas Eve".)
    const dayName = c.name && c.T.slice(c.name.a, c.name.b).every((t) => STOP.has(t.t) || c.parts.some((p) => /^(?:when|weekdays|time)$/.test(p.kind || "") && (p.toks || []).includes(t)));
    if (c.name && !dayName) {
      const read = c.asName || c.parts.some((p) => /^(?:when|weekdays|time|audience)$/.test(p.kind || "") && (p.toks || []).some((t) => t.named));
      q.name = { words: c.T.slice(c.name.a, c.name.b).map((t) => (t.t === "&" ? "and" : t.t)).filter((w) => /^[\p{L}\p{N}]/u.test(w)), strong: !!(read || beyond) };
      // (Strong only for being past the usual window: see attempt.)
      if (beyond && !read) Object.defineProperty(q.name, "beyond", { value: true, enumerable: false });
    }
    // The remaining words, and chips for every part. Neighbouring words
    // share a chip ("story time").
    const chips = parts.filter((p) => !p.runup).map((p) => ({ kind: p.kind, label: p.label, s: p.toks[0].s, e: p.toks[p.toks.length - 1].e }));
    let run = null;
    c.T.forEach((t, i) => {
      if (!isWord(t)) return;
      q.words.push(t.t);
      if (run && run.last === i - 1) Object.assign(run, { e: t.e, last: i }).words.push(t.t);
      else chips.push((run = { kind: "words", s: t.s, e: t.e, words: [t.t], last: i }));
    });
    // (Tags named and the remaining words, in the question's order.)
    const named = [...parts.filter((p) => p.kind === "tag").map((p) => ({ s: p.toks[0].s, w: p.label })), ...c.T.filter(isWord).map((t) => ({ s: t.s, w: t.t }))].sort((a, b) => a.s - b.s);
    q.topic = [...parts.filter((p) => p.kind === "subject").map((p) => p.label), ...named.map((x) => x.w)].join(" ");
    // "yoga or pilates": any one of the words will do.
    // (A topic may have said so already: "is there a game", a game or any
    // event called a game.)
    q.any = (q.words.length > 1 && c.T.some((t) => !t.used && t.t === "or")) || q.any;
    const titled = titlePhrases(c, parts, isWord);
    if (titled.length) q.title_phrases = titled;
    q.chips = chips
      .sort((a, b) => a.s - b.s)
      .map((ch) => ({
        kind: ch.kind,
        // (A run of words as written when only spacing differs: “7th inning”.)
        label: ch.kind === "words" ? "“" + (c.text.slice(ch.s, ch.e).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") === ch.words.join("") && /\d\p{L}|&/u.test(c.text.slice(ch.s, ch.e)) ? c.text.slice(ch.s, ch.e).toLowerCase() : ch.words.join(" ")) + "”" : ch.label,
        text: c.text.slice(ch.s, ch.e),
        without: (c.text.slice(0, ch.s) + " " + c.text.slice(ch.e)).replace(/\s+/g, " ").trim(),
      }));
    q.label = q.chips.map((ch) => ch.label).join(" · ");
    if (q.label && q.default_window) q.label += ` · next ${S.days} days`;
    if (q.label && extraLabel) q.label += " · " + extraLabel;
    for (const p of parts) if (p.runup) q.label += " · " + p.label;
    if (c.corrections.length) q.label += (q.label ? " · " : "") + c.corrections.map((x) => `read “${x.from}” as “${x.to}”`).join(", ");
    if (q.ignored) q.label += (q.label ? " · " : "") + "ignoring " + q.ignored.map((w) => `“${w}”`).join(", ");
    return q;
  }
  // Phrases that may be an event's name: a word read as a facet, a tag, a
  // price ("free") or a group, with the words beside it, two or more words
  // in all ("free play", "play for free", "virtual reality", "sports
  // video game night"). Small words between do not part them; a date, a time or a
  // filler word does. `whole`: the phrase is every word of the question but
  // its dates and times. An event whose title has every word of one is an
  // answer whatever the reading made of the word (see attempt). `groups`:
  // the groups of people read in it; the title must name them too ("classes
  // for seniors" is not the Senior Class Car Wash, a school's senior class).
  const READ_KINDS = new Set(["setting", "registration", "price", "audience", "tag"]);
  function titlePhrases(c, parts, isWord) {
    const of = new Map();
    for (const p of parts) if (p.kind) for (const t of p.toks) of.set(t, p);
    const content = (t) => /^\p{L}{2,}$/u.test(t.t) && !STOP.has(t.t);
    const read = (t) => {
      const p = of.get(t);
      return !!p && READ_KINDS.has(p.kind) && (p.kind !== "price" || p.max === 0);
    };
    const runs = [];
    let run = null;
    for (const t of c.T) {
      if (read(t) || isWord(t)) {
        run = run || { toks: [], read: false, groups: new Set() };
        if (content(t)) run.toks.push(t);
        if (read(t) && content(t)) run.read = true;
        if (read(t) && of.get(t).kind === "audience") for (const g of of.get(t).groups || []) run.groups.add(g);
      } else if (!(STOP.has(t.t) && !t.used)) {
        if (run) runs.push(run);
        run = null;
      }
    }
    if (run) runs.push(run);
    const all = c.T.filter((t) => content(t) && (read(t) || isWord(t))).length;
    return runs.filter((r) => r.read && r.toks.length >= 2).map((r) => ({ words: r.toks.map((t) => t.t), whole: r.toks.length === all, ...(r.groups.size ? { groups: [...r.groups] } : {}) }));
  }

  // ------------------------------------------------------------------- run
  // Where a word is found counts: the title most; organizer, source and place
  // in between; tags and description least. Tags are often broad program
  // types ("Classes & Workshops"), so a tag counts as much as the title only
  // when the question names the whole tag.
  const fields = () => [["tt", K.title, "title"], ["to", K.organizer, "organizer"], ["tl", K.place, "place"], ["tg", K.tags, "tags"]];
  const synWeight = (y) => (y.sp ? 1 : y.b ? K.broader : K.synonym);
  const GENERIC = new Set(EN.generic.split(" ").map(stem));
  // Generic words that say only "an event", not a kind of one: beside a
  // place's words they never become what must be found ("library programs"
  // is the library's events; "riverton high school play" is a play).
  const ANY_EVENT = new Set("event program series session time hour help see fun community local special activity resource level weekly monthly annual day week open live".split(" ").map(stem));
  // A word for people ("adult", "kids", "seniors").
  const GROUP_WORD = new RegExp(`^(?:${Object.values(EN.groups).map((g) => g[2]).join("|")})$`);
  // (As written, singular or plural: "park" is not "parking".)
  const SIDE_WORDS = new Set(EN.side.split(" "));
  const ARRANGE = { has: (w) => SIDE_WORDS.has(w) || (/[^s]s$/.test(w) && SIDE_WORDS.has(w.slice(0, -1))) };
  const GRADE = new Set(EN.grade.split(" ").map((w) => stem(w)));
  const KINDS = new Set(EN.eventKinds.split(" ").map(stem));
  // How well an event for one group suits a question about another.
  const COMPAT = {
    babies: { babies: 1, young: 0.8, families: 0.8, all: 0.8 },
    young: { young: 1, babies: 1, families: 0.8, all: 0.8, kids: 0.5 },
    kids: { kids: 1, young: 1, babies: 0.8, tweens: 1, families: 1, all: 0.8 },
    tweens: { tweens: 1, kids: 0.8, teens: 0.8, all: 0.8 },
    teens: { teens: 1, tweens: 1, all: 0.8 },
    adults: { adults: 1, older: 1, all: 0.8 },
    older: { older: 1, adults: 0.6, all: 0.6 },
    families: { families: 1, all: 1, kids: 0.8, young: 0.8, babies: 0.8, tweens: 0.6 },
  };
  const CHILDREN = ["babies", "young", "kids", "tweens", "families"];
  // A question about a child's age or a children's group.
  function childAsk(A, under = 13) {
    const ages = [...(Array.isArray(A.ages) ? A.ages : []), ...(isObj(A.range) ? [A.range.min, A.range.max] : [])].map(Number);
    const gs = Array.isArray(A.groups) ? A.groups : [];
    return (ages.length > 0 || gs.length > 0) && ages.every((a) => a < under) && gs.every((x) => CHILDREN.includes(x) || (under > 13 && x === "teens"));
  }
  const ADULT_PLACE = /\b(?:pubs?|taverns?|brewery|breweries|brewing|brewpub|taproom|tap room|winery|wineries|cocktails?|(?<!root )beer|wine|happy hour|nightclub|night club|saloon)\b|(?<!(?:salad|granola|candy|snack|chocolate|juice|sundae|taco|nacho|cereal) )\bbars?\b(?! mitzvah)|\b(?:21|18) ?\+|\b(?:21|18) and (?:over|up|older)\b/i;
  const described = (p) => p.dg || (p.dg = audienceOf(p.desc.slice(0, 2000), true));
  // Who an event is for by its words: the description as the search reads
  // it, and the audience tags of the shared vocabulary (tagwords.js): those
  // the server worked out (audience_tags), else those the event's fields and
  // words give. They count like the description: "may suit". (Stated ages
  // and groups decide before this.)
  function wordGroups(p) {
    const T = tagLib(), v = active().tagv;
    if (p.wgv === v && p.wg) return p.wg;
    const out = new Set(described(p).groups);
    if (T && v) {
      try {
        const e = p.ev, tags = Array.isArray(e.audience_tags) ? e.audience_tags : T.kindsOf(e, v).audience;
        for (const t of tags) if (Object.hasOwn(COMPAT, t)) out.add(t);
      } catch {}
    }
    p.wgv = v;
    return (p.wg = out);
  }
  // The kinds of place an event is held in (bar, library, park ...), from
  // the shared vocabulary: place_tags from the server, else its location
  // (or organizer). Without tagwords.js, none.
  function placeTags(p) {
    const T = tagLib(), v = active().tagv;
    if (p.ptv === v && p.pt) return p.pt;
    let out = [];
    if (T && v) {
      try {
        const e = p.ev, w = T.whereOf(e);
        out = Array.isArray(e.place_tags) ? e.place_tags.map(str) : T.placesOf(w.location, w.organizer, v);
      } catch {}
    }
    p.ptv = v;
    return (p.pt = out);
  }
  // An exact age or range of ages fits an event only when a stated span
  // contains it: its ages, else its title and tags (a little less), else its
  // description (less); with nothing stated, adults are assumed possible.
  // Ages asked as years ("for 3 to 6 year olds", "preschoolers": 3 to 5):
  // events whose own ages fit them closely come first among the answers;
  // one whose ages only touch them (a babytime for birth to 4) follows. 1
  // when the event's narrowest stated ages share half or more of the
  // years of both, or hold the ages asked well inside, else 0.
  function nearAges(q) {
    const A = q.audience;
    if (!isObj(A)) return null;
    if (isObj(A.range) && Number.isFinite(+A.range.min) && Number.isFinite(+A.range.max)) return [+A.range.min, +A.range.max];
    // (One age, "my 10 year old": every event for it fits alike, soonest
    // first.)
    if (Array.isArray(A.ages) && A.ages.length > 1) return [Math.min(...A.ages.map(Number)), Math.max(...A.ages.map(Number))];
    if (Array.isArray(A.words) && A.words.some((w) => /^(?:preschool|preschoolers?|prek|prekindergarten)$/.test(str(w)))) return [3, 5];
    return null;
  }
  // How an event says it is for the people asked: 2 when its title names
  // them ("Family Puppet Hour", "Baby Bounce"), 1 when its own audience or
  // ages do (as given, not read from its description), 0 otherwise (a
  // range that holds them, "Everyone", a tag read from a sentence). Among
  // full answers the higher come first ("family events", "baby
  // storytime").
  const saidRes = new Map();
  function saidFor(e, groups, words) {
    if (!Array.isArray(groups) || !groups.length) return 0;
    // (The word asked itself in the title first: "Toddler Tales" for
    // "toddlers", before "Preschool Storytime".)
    const own = (Array.isArray(words) ? words : []).map(str).filter((w) => /^\p{L}{3,}$/u.test(w)).map((w) => w.replace(/(?:ies)$/, "y").replace(/s$/, ""));
    if (own.length && new RegExp(`(?:^|[^\\p{L}])(?:${own.map(esc).join("|")})`, "iu").test(str(e.title))) return 3;
    const k = groups.join(",");
    if (!saidRes.has(k)) saidRes.set(k, groups.filter((g) => Object.hasOwn(EN.groups, g)).map((g) => new RegExp(`(?:^|[^\\p{L}])(?:${EN.groups[g][2]})(?:(?![\\p{L}])|(?=times?(?![\\p{L}])))`, "iu")));
    const res = saidRes.get(k);
    if (!res.length) return 0;
    const title = str(e.title).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ");
    if (res.some((re) => re.test(title))) return 2;
    const fromText = Array.isArray(e.from_description) && e.from_description.some((f) => /^(?:audience|ages)$/.test(str(f)));
    const stated = [str(e.audience), ...(Array.isArray(e.ages) ? e.ages.map(str) : [])].join(" , ").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ");
    return !fromText && res.some((re) => re.test(stated)) ? 1 : 0;
  }
  // Held in Spanish ("spanish speakers", "en español", "bilingual"): an
  // event that is in it or says bilingual first (2), then one whose title
  // names the language and is no class in it (1), then the classes (0).
  function heldIn(e) {
    const t = fold(str(e.title)).toLowerCase(), d = fold(str(e.description)).toLowerCase().slice(0, 2000);
    if (/(?:^|[^\p{L}])(?:en espanol|espanol|bilingue|bilingual)(?![\p{L}])/u.test(t + " " + d)) return 2;
    return /(?:^|[^\p{L}])spanish(?![\p{L}])/u.test(t) && !/(?:^|[^\p{L}])(?:class|classes|lessons?|learn|learning|beginners?|intermediate|for kids)(?![\p{L}])/u.test(t) ? 1 : 0;
  }
  function ageClose(p, lo, hi) {
    who(p);
    // (Ages in years only: a group's span, "Kids", says less.)
    const spans = [...(p.range ? [p.range] : []), ...(p.nums || []), ...(described(p).nums || [])].filter((r) => Array.isArray(r) && r[0] <= hi && r[1] >= lo);
    if (!spans.length) return 0;
    const [a, b] = spans.reduce((x, y) => (y[1] - y[0] < x[1] - x[0] ? y : x));
    // (Or the ages asked lie well inside its own, a span for a few years:
    // a 4-year-old at a storytime for 3 to 6, not at the edge of one for
    // birth to 4, nor at an event for every age.)
    return (Math.min(b, hi) - Math.max(a, lo) + 1) / (Math.max(b, hi) - Math.min(a, lo) + 1) >= 0.5 || (a < lo && hi < b && b - a <= Math.max(8, 2 * (hi - lo + 1))) ? 1 : 0;
  }
  function ageFit(p, lo, hi) {
    const inside = (spans) => spans.some(([a, b]) => lo <= b && hi >= a);
    if (p.range) return inside([p.range]) ? 1 : 0;
    if (p.spans.length && inside(p.spans)) return 1;
    // For everyone or all ages: it may suit, after events for that age.
    if (p.stated.has("all")) return K.may_suit;
    if (p.spans.length) return 0;
    if (p.nspans.length) return inside(p.nspans) ? K.may_suit : 0;
    const d = described(p);
    if (d.spans.length) return inside(d.spans) ? K.described : 0;
    if (d.groups.has("all")) return K.described;
    return lo >= 18 ? K.adults_assumed : 0;
  }
  // How well an event suits one group of people: 0 (not at all) to 1.
  function groupFit(p, g, e) {
    const gr = EN.groups[g][1];
    // Ages stated in years decide: "Ages 6-10" is not for toddlers.
    const byYears = (r) => (g === "older" ? (r[0] >= 50 ? 1 : r[1] >= 55 ? 0.6 : 0) : g === "families" ? (r[0] <= 12 ? 0.9 : 0) : r[0] <= gr[1] && r[1] >= gr[0] ? 1 : 0);
    const best = (set) => Math.max(0, ...[...set].map((x) => (x === "all" && g === "families" && p.everyone && !p.named.has("families") ? K.may_suit : COMPAT[g][x] || 0)));
    // Ages that only touch the group at its edge ("ages 8-18" for adults)
    // with groups stated ("Kids, Tweens, Teens"): the groups decide.
    if (p.range) return g !== "older" && g !== "families" && p.stated.size && (p.range[1] === gr[0] || p.range[0] === gr[1]) ? Math.min(byYears(p.range), best(p.stated)) : byYears(p.range);
    if (p.nums.length && !p.stated.has("all")) return Math.max(...p.nums.map(byYears));
    if (!p.stated.size && p.nnums.length) return Math.max(...p.nnums.map(byYears)) * K.may_suit;
    if (p.stated.size) return best(p.stated);
    // A title that names the group asked ("Crafts for Families"), with no
    // ages stated: for them.
    if (p.named.size) return p.named.has(g) ? 1 : best(p.named) * K.may_suit;
    const d = described(p), wg = wordGroups(p);
    if (d.nums.length) return Math.max(...d.nums.map(byYears)) * K.described;
    if (wg.size) return best(wg) * K.described;
    return g === "adults" ? K.adults_assumed : 0;
  }
  // open: also keep events that state nothing about ages (ranked low). Used
  // when the question asks for something by name too, and when a question
  // only about people found nothing.
  function audienceFit(p, A, e, open) {
    if (!A) return 1;
    let fit = 1;
    if (Array.isArray(A.ages)) for (const a of A.ages) fit = Math.min(fit, ageFit(p, +a, +a));
    if (isObj(A.range)) fit = Math.min(fit, ageFit(p, +A.range.min, +A.range.max));
    const gs = Array.isArray(A.groups) ? A.groups.filter((g) => Object.hasOwn(COMPAT, g)) : [];
    // "With kids", "with the children": a family that brings children; an
    // event for children is a full answer, as one for families.
    if (gs.includes("families") && Array.isArray(A.words) && A.words.some((w) => /^(?:kids?|child|children|grandkids?|grandchild|grandchildren)$/.test(str(w)))) gs.push("kids");
    if (gs.length) fit = Math.min(fit, Math.max(0, ...gs.map((g) => groupFit(p, g, e))));
    if (!fit && open && !p.range && !p.stated.size && !p.named.size && !wordGroups(p).size) fit = K.ages_not_stated;
    return fit;
  }
  // "No kids": anything that lists a children's group, even beside adults.
  // "Adults only": anything with minors or for all ages.
  // The ages, title, tags and description all count; grades are children.
  function excludedAudience(p, level) {
    const strict = level === "adults-only", r = p.range;
    if (r) return r[0] < (strict ? 18 : 13);
    const set = new Set([...p.stated, ...p.named, ...wordGroups(p)]);
    return [...CHILDREN, ...(strict ? ["teens", "all"] : [])].some((g) => set.has(g));
  }
  // With only "no kids" in the question: events for adults first, then for
  // everyone, then those that say nothing.
  const leftFit = (p) => (p.range || p.stated.has("adults") || p.stated.has("older") ? 1 : p.stated.has("all") || p.named.has("all") ? 0.6 : 0.5);

  // --- the question's words as concepts
  // A concept is a word, or a phrase that is one thing ("live music", "story
  // time"), with its other forms and synonyms. An event scores each concept
  // once, by the best place it is found.
  // (A four-letter word and another word written as one is another thing:
  // "book" never finds "bookmark", "card" never "cardboard".)
  const COMPOUND_TAIL = /^(?:mark|marks|board|boards|work|works|ball|balls|guard|guards|case|cases|shelf|shelves|store|stores|house|houses|land|lands|line|lines|place|places|side|sides|keeper|keepers|worm|worms|coming|mate|mates|light|lights|stand|stands|ware|wares)$/;
  const okSuffix = (x, w) => (x.length >= 5 && !GENERIC.has(stem(x)) ? w.length > x.length : w.length - x.length >= 3 && !w.startsWith(x + "er") && !(x.length === 4 && COMPOUND_TAIL.test(w.slice(4))));
  function concept(parts, S) {
    // (A phrase's own word comes in only as an equal: "nature walk" and
    // "walk"; "live music" does not bring "music", which is broader.)
    const key = stem(parts.join(""));
    const syn = (S.syn.get(key) || []).filter((y) => !GENERIC.has(y.s) && y.s !== key);
    const label = parts.join(" "), c = { label, parts, key, syn, generic: parts.length === 1 && GENERIC.has(key), cands: [] };
    // Prefixes for longer forms: "story" finds "storytime", "democrat" finds
    // "democratic". Four-letter ones need a real ending ("tech" -> "technology",
    // not "show" -> "shower").
    if (parts.length === 1) {
      const y = key.endsWith("i") ? key.slice(0, -1) + "y" : ""; // "babies" -> "baby" -> "babytime"
      // (A generic word too: "class" finds "classroom", not "classic".)
      const gen = GENERIC.has(key);
      for (const x of new Set([label, key, keyOf(key), y])) if (/^\p{L}+$/u.test(x) && ((x.length >= 5 && !gen) || ((x.length === 4 || gen) && x.length >= 4 && (x === label || x === y || gen)))) c.cands.push(x);
    }
    // "game night", "board meeting": the word that says something also
    // counts alone, a little less ("Board Game Day", "Village Board").
    // (A phrase that is a thing of its own, with its own synonyms, does not:
    // "live music" is not any music.)
    // (A word for people is as weak: "adult coloring" is about coloring.
    // "School" is no telling word alone: "riverton high school play" is not any school
    // event; the school calendar is a topic of its own.)
    const weak = (w) => GENERIC.has(stem(w)) || GROUP_WORD.test(w);
    const tell = parts.length === 2 && weak(parts[0]) !== weak(parts[1]) ? (weak(parts[0]) ? parts[1] : parts[0]) : "";
    // (The word alone as written, never as the start of a longer word:
    // "book club" is no "Bookmark" craft.)
    if (tell && !/^schools?$/.test(tell) && !(weak(parts[0]) && S.syn.has(key))) c.core = Object.assign(concept([tell], S), { cands: [] });
    if (parts.length === 2) c.second = keyOf(stem(parts[1]));
    if (parts.length === 2) c.re = new RegExp(`(?<![\\p{L}\\p{N}])${esc(keyOf(stem(parts[0])))}\\p{L}{0,4}[\\s-]+${esc(keyOf(stem(parts[1])))}\\p{L}{0,4}(?![\\p{L}\\p{N}])`, "u");
    // Bits of text one of the forms must contain; an event without any of
    // them is passed over at once.
    // (A long word may be written as two: "boardgame", "board game".)
    c.probe = [...new Set([keyOf(key), keyOf(stem(parts[0])), ...c.cands, ...(label.length >= 6 ? [label.slice(0, 4)] : []), ...syn.map((y) => keyOf(stem(y.w.split(/[\s-]+/)[0])))])].filter(Boolean);
    return c;
  }
  // Canceled or postponed in the title ("POSTPONED - ..."); "Postponed from
  // Dec 3" is the makeup game itself.
  const OFF_TITLE = /\b(?:cancell?ed|postponed)\b(?!\W*from\b)/i;
  function concepts(q, S, list) {
    const ws = (Array.isArray(q.words) ? q.words : []).map(str).filter(Boolean), out = [];
    let single = null;
    for (let i = 0; i < ws.length; ) {
      let n = 1;
      if (i + 1 < ws.length) {
        const k = stem(ws[i] + ws[i + 1]);
        // A known phrase, or two words the events write as one ("storytime").
        if (S.phrases.has(k) || S.syn.has(k) || (single || (single = singles(list))).has(k)) n = 2;
      }
      // "senior prom": one thing; never "senior" alone (a Senior High School).
      const senior = n === 1 && ws[i] === "senior" && i + 1 < ws.length && new RegExp(`^(?:${EN.seniorOf})$`).test(ws[i + 1]);
      // "music school", "dance school": one thing, not any school event;
      // found nowhere, "music" carries it.
      const kindOf = n === 1 && ws[i + 1] === "school" && new RegExp(`^(?:${EN.otherSchools})$`).test(ws[i]);
      if (senior || kindOf) n = 2;
      const c = concept(ws.slice(i, i + n), S);
      if (senior) Object.assign(c, { core: null, whole: GENERIC.has(stem(ws[i + 1])), tell: ws[i + 1] });
      if (kindOf) Object.assign(c, { core: null, tell: ws[i] });
      out.push(c);
      i += n;
    }
    // Subjects read from the question as a whole ("no school"), from the topics.
    for (const s of Array.isArray(q.subjects) ? q.subjects : []) if (Object.hasOwn(S.subjects, s)) out.push({ ...S.subjects[s], parts: [], syn: [], generic: false });
    // Tags the question names ("music", "sports"): an event that carries
    // the tag has it, as does one with the question's own words.
    for (const t of Array.isArray(q.tags) ? q.tags : []) {
      if (!isObj(t) || !str(t.tag)) continue;
      const ws = (Array.isArray(t.words) ? t.words : []).map(str).filter(Boolean);
      const c = concept(ws.length ? ws : tokenize(t.tag).map((x) => x.t), S);
      // (Asked by another of its names, "comedians", "stand up": the
      // topic's own name is found too.)
      const own = str(t.tag).toLowerCase();
      if (ws.length && Object.hasOwn(EN.tagNames, own) && EN.tagNames[own].split("|").includes(ws.join(" "))) {
        const k = stem(tokenize(own).map((x) => x.t).join(""));
        if (!c.syn.some((y) => y.s === k)) c.syn = [...c.syn, { w: own, s: k, b: false }];
        c.probe = [...new Set([...(c.probe || []), keyOf(k)])];
      }
      out.push(Object.assign(c, { tag: own, core: null, generic: false }));
    }
    return out;
  }
  // The topic tags an event carries: each of its tags that is a tag's name,
  // singular or plural ("music", "Storytimes"), however it came (the
  // source, the organizer, the server's reading of the description). A
  // broad heading ("Arts & Leisure") is not the tag: its words still count
  // as words of its tags.
  // A tag the server read from the event's words (listed in
  // tags_from_description) that its title alone does not give was read from
  // the description: it is carried less strongly than one the source states
  // or the title gives ("read").
  const tagKey = (t) => stem(tokenize(str(t)).map((x) => x.t).join(""));
  function tagsOf(p) {
    if (p.tagset) return p.tagset;
    const set = new Set(), read = new Set((Array.isArray(p.ev.tags_from_description) ? p.ev.tags_from_description : []).map(tagKey));
    if (read.size) {
      const T = tagLib(), v = active().tagv;
      try {
        if (T && v) for (const t of T.tagsOfText(str(p.ev.title), "", v)) read.delete(tagKey(t));
      } catch {}
    }
    for (const raw of Array.isArray(p.ev.tags) ? p.ev.tags : []) {
      const k = tagKey(raw);
      if (k && !read.has(k)) set.add(k);
    }
    p.tagsRead = read;
    return (p.tagset = set);
  }
  // What the shared vocabulary reads in an event's title, for a topic tag:
  // "yes" (this tag), "other" (another topic and not this one) or "".
  // The words of a name (q.name) in a row in the event's title, organizer
  // or place.
  // A name's words: "&" is "and"; no other marks ("Mother-Daughter" is
  // "mother daughter").
  const nameToks = (text) => tokenize(str(text)).map((t) => (t.t === "&" ? "and" : t.t)).filter((w) => /^[\p{L}\p{N}]/u.test(w));
  function nameOf(p, e, words, placeOnly) {
    if (!p.names) p.names = [e.title, e.organizer, str(e.location).split(",")[0]].map(nameToks);
    return p.names.slice(placeOnly ? 1 : 0).some((toks) => {
      for (let i = 0; i + words.length <= toks.length; i++) if (words.every((w, j) => toks[i + j] === w)) return true;
      return false;
    });
  }
  function titleTopics(p, tag) {
    const T = tagLib(), v = active().tagv;
    if (!T || !v || !v.tags.has(tag) || v.tags.get(tag).kind !== "topic") return "yes";
    if (p.topicv !== v) {
      p.topicv = v;
      p.topics = new Set();
      try {
        for (const t of T.tagsOfText(str(p.ev.title), "", v)) if (v.tags.has(t) && v.tags.get(t).kind === "topic") p.topics.add(t);
      } catch {}
    }
    return p.topics.has(tag) ? "yes" : p.topics.size ? "other" : "";
  }
  const carries = (p, tag) => (tagsOf(p).has(tagKey(tag)) ? "source" : p.tagsRead.has(tagKey(tag)) ? "read" : "");
  // A phrase found in no event falls back to its words: the last telling
  // word carries ("nature walk": walk), the others only support it.
  function fallback(C, list, S) {
    const out = [];
    for (const c of C) {
      if (c.match || c.tag || c.whole || !c.parts || c.parts.length !== 2 || list.some((e) => isObj(e) && prep(e).ok && matchConcept(prep(e), c))) {
        out.push(c);
        continue;
      }
      const kind = (w) => KINDS.has(stem(w)) || GENERIC.has(stem(w));
      // "craft fair" written as "Makers Market": with a kind of event as
      // one word, events with both words (or their synonyms) count both.
      const each = c.parts.map((w) => concept([w], S));
      if (c.parts.some((w) => KINDS.has(stem(w))) && !c.parts.every(kind) && list.some((e) => isObj(e) && prep(e).ok && each.every((x) => matchConcept(prep(e), x)))) {
        out.push(...each);
        continue;
      }
      const telling = c.tell || [...c.parts].reverse().find((w) => !kind(w)) || [...c.parts].reverse().find((w) => !GENERIC.has(stem(w))) || c.parts[1];
      for (const w of c.parts) out.push(w === telling ? concept([w], S) : { ...concept([w], S), generic: true, support: true });
    }
    return out;
  }
  function singles(list) {
    const out = new Set();
    for (const e of list) {
      const p = prep(e);
      if (p.ok) for (const f of [p.tt, p.tg]) for (const w of f.raw) out.add(stem(w));
    }
    return out;
  }
  function prefixIn(text, cands) {
    for (const x of cands)
      for (let i = text.indexOf(x); i !== -1; i = text.indexOf(x, i + 1)) {
        if (i > 0 && alnum(text.charCodeAt(i - 1))) continue;
        let j = i + x.length;
        while (j < text.length && alnum(text.charCodeAt(j))) j++;
        if (okSuffix(x, text.slice(i, j))) return { w: text.slice(i, j), i };
      }
    return null;
  }
  // The best place a concept is found in an event: { w, where, via }.
  function matchConcept(p, c) {
    if (c.match) return c.match(p);
    // (Weighed as a whole tag named, under the question's own word in the
    // title, which ranks first: "Storytime" before a baby time tagged
    // storytime.)
    const has = c.tag ? carries(p, c.tag) : "";
    if (has) {
      const own = c.probe.some((k) => p.all.includes(k)) ? matchFull(p, c) : null;
      if (has === "source") return own && own.where === "title" && own.w >= K.whole_tag ? own : { w: K.whole_tag, where: "tags", via: c.tag, tagged: true };
      // (Read from the description only: an answer that follows, unless its
      // own words say more, or the question is the tag alone: see strength.)
      const read = { w: K.whole_tag * K.partial, where: "description", via: c.tag, read: true };
      return own && own.where === "title" ? own : own && own.where !== "tags" && own.w > read.w ? { ...own, read: true } : read;
    }
    let full = c.probe.some((k) => p.all.includes(k)) ? matchFull(p, c) : null;
    // A topic's word in the title of an event the shared vocabulary reads
    // as another topic and not this one is that other thing's name ("magic"
    // in the title of a card game); a longer form of the word ("magical")
    // in a title the vocabulary reads as nothing says little. Either is an
    // answer that follows (see strength).
    if (c.tag && full && full.where === "title") {
      const r = titleTopics(p, c.tag);
      if (r === "other" || (r === "" && full.form)) full = { ...full, other: true };
    }
    const part = c.core && (!full || full.w < 1) ? matchConcept(p, c.core) : null;
    return part && (!full || part.w * K.partial > full.w) ? { ...part, w: part.w * K.partial, core: true } : full;
  }
  // A word deep in a long description (a list of vendors, a biography) says
  // less than one near its start.
  function matchFull(p, c) {
    let best = null;
    const offer = (w, where, via, form) => {
      if (!best || w > best.w) best = form ? { w, where, via, form } : { w, where, via };
    };
    for (const [f, fw, where] of fields()) {
      const F = p[f];
      if (F.has(c.key)) {
        offer(f === "tg" && p.tagKeys.has(c.key) ? K.whole_tag : fw, where, c.label);
        continue;
      }
      for (const x of c.cands) {
        const w = F.raw.find((r) => r.startsWith(x) && okSuffix(x, r) && stem(r) !== c.key);
        if (w) offer(fw * K.prefix, where, w, true);
      }
      for (const y of c.syn) if (F.has(y.s)) offer(fw * synWeight(y), where, y.w);
    }
    const WEAK = K.description;
    if ((!best || best.w < WEAK) && p.desc) {
      const d = p.desc, deep = (i) => (i < K.deep_chars ? 1 : K.deep_weight);
      let i = at(d, c.key), m;
      if (i < 0 && c.re && d.includes(c.second) && (m = c.re.exec(d))) i = m.index;
      if (i < 0 && c.parts.length === 1 && c.label.length >= 6 && splitIn(d, c.label)) i = 0;
      // A whole phrase ("live music") near the start says more than one word.
      if (i >= 0) offer((c.parts.length > 1 && i < K.deep_chars ? K.phrase_start : WEAK) * deep(i), "description", c.label);
      // The word as written, deep in a long description: a passing mention.
      // It is an answer that follows, never a full one, and it is never
      // "no event mentions" it (see attempt).
      if (i >= 0 && best && best.where === "description" && best.w < K.floor && literalIn(d, c, best)) best = { w: K.floor, where: "description", via: best.via, passing: true };
      else {
        const pre = prefixIn(d, c.cands);
        if (pre) offer(WEAK * K.prefix * deep(pre.i), "description", pre.w);
        for (const y of c.syn) {
          const j = /\s/.test(y.w) ? d.indexOf(y.w) : at(d, y.s);
          if (j >= 0) offer(WEAK * synWeight(y) * deep(j), "description", y.w);
        }
      }
    }
    return best;
  }
  // --- bm25f: the sum over concepts of idf * tf / (k1 + tf), where tf adds up
  // each field's occurrences (forms at their reduced weights) times the
  // field's weight, each field normalized by its length. Scaled to 0..1 by
  // the best event, so the cut and the blends work as with "weighted".
  // Occurrences of a concept in a list of words (with their stems), each
  // form at its weight; at(i) gives a position's weight multiplier.
  function occurrences(words, stems, c, at = () => 1) {
    let n = 0;
    const pair = (i) => (i + 1 < words.length ? stem(words[i] + words[i + 1]) : "");
    const needPair = c.parts.length === 2 || c.syn.some((y) => /\s/.test(y.w));
    for (let i = 0; i < words.length; i++) {
      const s1 = stems[i], s2 = needPair ? pair(i) : "";
      let w = 0;
      if (c.parts.length === 2 ? s2 === c.key || (s1 === stem(c.parts[0]) && stems[i + 1] === stem(c.parts[1])) : s1 === c.key) w = 1;
      else if (c.cands.some((x) => words[i].startsWith(x) && okSuffix(x, words[i]))) w = K.prefix;
      else {
        const y = c.syn.find((y) => y.s === s1 || (s2 && y.s === s2));
        if (y) w = synWeight(y);
      }
      if (w) n += w * at(i);
    }
    return n;
  }
  function bm25Prepare(W, list) {
    const keys = ["tt", "to", "tl", "tg", "desc"], sum = { tt: 0, to: 0, tl: 0, tg: 0, desc: 0 };
    let n = 0;
    for (const e of list) {
      const p = isObj(e) ? prep(e) : null;
      if (!p || !p.ok) continue;
      n++;
      for (const k of keys) sum[k] += lengths(p)[k];
    }
    const avg = Object.fromEntries(keys.map((k) => [k, n ? sum[k] / n || 1 : 1]));
    W.bm = { avg, top: 0 };
    for (const hits of W.hits.values()) W.bm.top = Math.max(W.bm.top, bm25(W, hits));
  }
  function lengths(p) {
    if (!p.len) p.len = { tt: p.tt.raw.length, to: p.to.raw.length, tl: p.tl.raw.length, tg: p.tg.raw.length, desc: (p.desc.match(WORD) || []).length };
    return p.len;
  }
  // Words and stems of a field, worked out once per event.
  function stemsOf(p, f) {
    const key = "_" + f;
    if (!p[key]) {
      if (f === "desc") {
        const words = [], at = [];
        for (const m of p.desc.matchAll(WORD)) {
          words.push(m[0].replace(/['’]/g, ""));
          at.push(m.index);
        }
        p[key] = { words, stems: words.map(stem), at };
      } else p[key] = { words: p[f].raw, stems: p[f].raw.map(stem) };
    }
    return p[key];
  }
  function bm25(W, hits) {
    if (hits.bm !== undefined) return hits.bm;
    const p = hits.p, len = lengths(p), avg = W.bm.avg;
    const norm = (k, b) => 1 - b + (b * len[k]) / avg[k];
    let total = 0;
    W.C.forEach((c, i) => {
      if (!hits[i] || !c.df) return;
      let tf = 0;
      if (c.match) tf = hits[i].w; // a subject ("no school"): its own strength
      else {
        for (const [f, fw] of fields()) {
          const F = stemsOf(p, f), n = occurrences(F.words, F.stems, c);
          const w = f === "tg" && p.tagKeys.has(c.key) ? K.whole_tag : fw;
          if (n) tf += (w * n) / norm(f, f === "tt" ? K.b_title : K.b_short);
        }
        if (p.desc) {
          // Deep in the description, at the deep weight.
          const D = stemsOf(p, "desc");
          const n = occurrences(D.words, D.stems, c, (j) => (D.at[j] < K.deep_chars ? 1 : K.deep_weight));
          if (n) tf += (K.description * n) / norm("desc", K.b_description);
        }
        if (!tf) tf = hits[i].w; // found only as a compound written apart
      }
      total += c.idf * (tf / (K.k1 + tf)) * (c.generic ? K.generic : 1);
    });
    hits.bm = total;
    return total;
  }
  // One event against all concepts: { count, value, hits } or null. value
  // is the share of the question's (rarity-weighted) concepts it has; with
  // "or" between them, its best one.
  function lexical(W, hits) {
    if (!hits) return null;
    let sum = 0, best = 0, strong = false, count = 0, hit = 0;
    const group = new Map();
    W.C.forEach((c, i) => {
      const h = hits[i];
      if (!h || !c.df) return;
      count++;
      // (Twins count once, the better of the two: see W.twin.)
      const g = W.twin ? W.twin[i] : i;
      group.set(g, Math.max(group.get(g) || 0, c.w * h.w));
      hit = Math.max(hit, h.w);
      best = Math.max(best, (c.w * h.w) / W.top);
      if (!c.generic) strong = true;
    });
    for (const v of group.values()) sum += v;
    // Only passing mentions deep in a description: not an answer.
    if (!count || (W.strong && !strong) || hit < K.floor) return null;
    if (W.bm) return { count, value: W.bm.top ? bm25(W, hits) / W.bm.top : 0, hits };
    return { count, value: W.any ? best : sum / W.total, hits };
  }

  function scoresMap(x) {
    if (x instanceof Map) return x;
    return isObj(x) ? new Map(Object.entries(x)) : null;
  }
  const num = (v, d) => (v !== undefined && v !== null && v !== "" && Number.isFinite(+v) ? +v : d);
  // Finds and ranks events for a reading from read(). options: { limit,
  // includeUnpriced (also show events with no price when the question names
  // a price), nearby ("include", "offer" or "exclude"; default: the site's
  // search.nearby), relax (default true), extraScores (Map or object: event
  // id -> 0..1), extraFloor (default 0.5), extraWeight (default 1) }.
  function run(query, events, options = {}) {
    const q = isObj(query) ? query : {};
    const S = compile(settings(q.settings));
    const before = K;
    K = scoring(isObj(options) ? options.scoring : null, S.v.scoring || SCORING);
    try {
      return guarded(() => {
        const kept = keepProblems();
        try {
          return within(S, () => search(q, events, isObj(options) ? options : {}, S));
        } catch (error) {
          return without(error, "run", S.v, kept, (v, S2) => within(S2, () => search({ ...q, settings: v }, events, isObj(options) ? options : {}, S2)));
        }
      });
    } finally {
      K = before;
    }
  }
  // The safety net. A question with a subject or people and a condition (a
  // price, a sign-up, a setting, who it is for) that has no answer: the
  // answer without the one condition that emptied it, all in the lower
  // tier, and the note names what was left out ("None of these says it is
  // free."). The conditions are tried in this order: price, sign-up,
  // setting, who it is for (only beside a subject). Days and times are
  // never dropped: the reading offers the other days or times as its
  // alternative (offerOtherDays).
  function search(q, events, o, S) {
    const r = searchOne(q, events, o, S);
    // (A weekday alone with nothing then: the next day that has answers,
    // lower; see offerNextDay.)
    // Only when the day asked has nothing at all: with a time of day
    // ("pottery tuesday night") and answers that day at another time, the
    // note says so and nothing else is listed. A topic's own note that
    // already names that next day is kept ("No games are listed for Sun
    // Dec 6. The next is Sat Dec 19.").
    const fullOf = (x) => x.results.some((y) => (y.tier || 1) === 1);
    if (!r.total && isObj(q.next_day) && isObj(q.next_day.query) && !o.netted && !o.oneReading && o.relax !== false) {
      const timed = Array.isArray(q.times) && q.times.length > 0;
      const that = timed && !/that day has/.test(str(r.note)) ? searchOne({ ...q, times: null }, events, { ...o, netted: true }, S) : null;
      if (!/that day has/.test(str(r.note)) && !(that && fullOf(that))) {
        const n = searchOne(q.next_day.query, events, { ...o, netted: true }, S);
        const note = r.note && str(r.note).includes(q.next_day.label) ? r.note : q.next_day.note;
        if (n.total) return { ...n, results: n.results.map((x) => ({ ...x, tier: 2 })), lower_only: true, relaxed: null, note, next_day: q.next_day.date };
      }
    }
    if (r.total || o.netted || o.oneReading || o.relax === false) return r;
    const subject = (Array.isArray(q.words) && q.words.length > 0) || (Array.isArray(q.tags) && q.tags.length > 0) || (Array.isArray(q.subjects) && q.subjects.length > 0);
    const drops = netDrops(q, subject);
    // (No subject and no people: only with two conditions or more, "outdoors
    // on saturday and free".)
    if (!subject && !isObj(q.audience) && drops.length < 2) return r;
    for (const [k, say] of drops) {
      const r2 = searchOne({ ...q, [k]: null, ...(k === "price" || k === "registration" ? { facts: [...new Set([...(Array.isArray(q.facts) ? q.facts : []), k])].sort() } : {}) }, events, { ...o, netted: true }, S);
      if (!r2.total) continue;
      return { ...r2, results: r2.results.map((x) => ({ ...x, tier: 2 })), lower_only: true, relaxed: null, note: say, left_out_condition: k };
    }
    return r;
  }
  function netDrops(q, subject) {
    const out = [], P = q.price;
    if (isObj(P))
      out.push(["price", P.paid === true ? "None of these lists a price." : +P.max === 0 ? "None of these says it is free." : Number.isFinite(+P.at) ? `None of these lists $${+P.at}.` : `None of these lists a price of $${+P.max} or less.`]);
    if (q.registration) out.push(["registration", `None of these says ${{ "drop-in": "it is drop-in", required: "sign-up is required", "opens-soon": "sign-up opens soon", closed: "sign-up is closed" }[q.registration] || "how to sign up"}.`]);
    if (q.setting) out.push(["setting", `None of these says it is ${{ "in-person": "in person" }[q.setting] || q.setting}.`]);
    const who = (Array.isArray(q.chips) ? q.chips : []).find((ch) => ch.kind === "audience");
    if (subject && isObj(q.audience)) out.push(["audience", `None of these says it is for ${who ? str(who.label) : "them"}.`]);
    return out;
  }
  function searchOne(q, events, o, S) {
    // Two readings (see bothReadings): the answers of both, full answers
    // first, each list in its own order by score, then the lower ones.
    if (isObj(q.also) && !o.oneReading) {
      const a = search({ ...q, also: null }, events, { ...o, oneReading: true }, S), b = search(q.also, events, { ...o, oneReading: true }, S);
      const seen = new Set(), out = [];
      const add = (list) => {
        for (const r of list) if (!seen.has(r.id)) seen.add(r.id) && out.push(r);
      };
      const by = (t) => [...a.results, ...b.results].filter((r) => r.tier === t).sort((x, y) => y.score - x.score);
      add(by(1));
      add([...a.results, ...b.results].filter((r) => r.tier !== 1).sort((x, y) => (x.tier || 1) - (y.tier || 1) || y.score - x.score));
      const limit = Number.isFinite(+o.limit) && +o.limit > 0 ? +o.limit : out.length;
      const lower = !out.some((r) => r.tier === 1);
      const r = { ...a, results: out.slice(0, limit), total: out.length, matched: a.matched + b.matched, note: a.note && a.note === b.note ? a.note : lower ? a.note || b.note : null, unmatched: a.unmatched.filter((w) => b.unmatched.includes(w)) };
      if (lower) r.lower_only = true;
      else delete r.lower_only;
      return r;
    }
    // "Or" (see eitherReadings): the answers of each side, the full ones
    // first, by score; with none on either side, the question as read.
    if (Array.isArray(q.either) && q.either.length === 2 && !o.oneReading && !o.eitherDone) {
      const [a, b] = q.either.map((x) => (isObj(x) ? search(x, events, { ...o, oneReading: true }, S) : null));
      if (a && b && (a.total || b.total)) {
        const seen = new Set(), out = [];
        for (const r of [...a.results, ...b.results].sort((x, y) => (x.tier || 1) - (y.tier || 1) || y.score - x.score)) if (!seen.has(r.id)) seen.add(r.id) && out.push(r);
        const limit = Number.isFinite(+o.limit) && +o.limit > 0 ? +o.limit : out.length;
        const lower = !out.some((r) => (r.tier || 1) === 1);
        const one = a.total ? a : b;
        const r = { ...one, results: out.slice(0, limit), total: out.length, matched: a.matched + b.matched, relaxed: null, note: lower ? (a.total && b.total ? "No event matches the whole question; these are possible matches." : one.note) : null, unmatched: a.unmatched.filter((w) => b.unmatched.includes(w)) };
        if (lower) r.lower_only = true;
        else delete r.lower_only;
        Object.defineProperty(r, "whole", { value: !!(a.whole || b.whole), enumerable: false });
        return r;
      }
      return searchOne(q, events, { ...o, eitherDone: true }, S);
    }
    // A generic word ("programs", "classes", "resources") beside who it is
    // for, a price, a setting, a sign-up or a tag, and no word that says
    // more: it need not appear. When no event that answers those parts says
    // it in its title or tags, the question is answered without it ("free
    // online classes for grown-ups": the free online events for adults);
    // otherwise it holds ("classes for grown-ups": the classes for adults).
    if (!o.generic_checked && Array.isArray(q.words) && q.words.length && !q.any) {
      const qw = q.words.map(str), gen = qw.filter((w) => GENERIC.has(stem(w)));
      const other = isObj(q.audience) || isObj(q.price) || !!q.setting || !!q.registration || (Array.isArray(q.tags) && q.tags.length > 0);
      if (gen.length && gen.length === qw.length && other) {
        const r2 = searchOne({ ...q, words: [] }, events, { ...o, generic_checked: true }, S);
        const byId = new Map((Array.isArray(events) ? events : []).filter(isObj).map((e) => [e.id, e]));
        const says = r2.results.some((r) => {
          const e = byId.get(r.id), p = e && prep(e);
          return r.tier === 1 && p && p.ok && gen.some((w) => p.tt.has(stem(w)) || p.tg.has(stem(w)));
        });
        if (!says && r2.total) return r2;
      }
    }
    const list = Array.isArray(events) ? events : [];
    const extra = scoresMap(o.extraScores);
    const given = (x) => x !== undefined && x !== null && Number.isFinite(+x);
    const X = extra ? { map: extra, floor: num(o.extraFloor, 0.5), floorSet: given(o.extraFloor), z: given(o.extraStandOut) ? +o.extraStandOut : null, weight: Math.max(0, num(o.extraWeight, 1)) } : null;
    // Where each concept is found, over all the events: a concept found in
    // many events counts for less.
    const C = fallback(concepts(q, S, list), list, S), hits = new Map();
    // "beginner", "intro", "advanced": generic when the question also names a thing.
    const graded = (c) => c.parts && c.parts.length === 1 && GRADE.has(stem(c.parts[0]));
    if (C.some((c) => !c.generic && !c.match && !graded(c))) for (const c of C) if (graded(c)) c.generic = true;
    let N = 0;
    if (C.length)
      for (const e of list) {
        if (!isObj(e)) continue;
        const p = prep(e);
        if (!p.ok) continue;
        N++;
        let a = null;
        C.forEach((c, i) => {
          const h = matchConcept(p, c);
          if (h) (a = a || new Array(C.length).fill(null))[i] = h;
        });
        if (a) hits.set(p, Object.assign(a, { p }));
      }
    // Only mentions that can carry an answer count (not a word deep in a
    // long description).
    C.forEach((c, i) => {
      c.df = 0;
      for (const a of hits.values()) if (a[i] && a[i].w >= K.floor) c.df++;
    });
    // Words about arrangements ("dates", "tickets") beside a word that says
    // what the event is: they count for little, like generic words ("kwanzaa
    // dates" is about Kwanzaa, not a snow date).
    const sideOnly = (c) => !c.match && !c.tag && c.parts && c.parts.length === 1 && ARRANGE.has(c.parts[0]);
    if (C.some((c) => !c.generic && !sideOnly(c) && c.df)) for (const c of C) if (sideOnly(c)) c.generic = c.side = true;
    C.forEach((c) => {
      const idf = Math.log((N + 1) / (c.df + 1)) / Math.log(N + 2);
      c.w = (K.rarity_floor + K.rarity_slope * Math.max(0, idf)) * (c.generic ? K.generic : 1);
      // bm25f: the usual inverse document frequency.
      c.idf = Math.log(1 + (N - c.df + 0.5) / (c.df + 0.5));
      // A subject read from the whole question ("no school", school games,
      // a title with "game") is not a word: how many events have it says
      // nothing, and "is there a game" weighs a meet and a match alike.
      if (c.match && c.df) [c.w, c.idf] = [1, 1];
    });
    accents(C, hits, q);
    const live = C.filter((c) => c.df);
    // Two words of the question that are each other's other words ("band
    // concert", "movie film"): one thing, counted once (the better of the
    // two), so an event with both does not outweigh one with a rarer word
    // ("cover band concert": the cover band's show first).
    const twin = C.map((c, i) => (c.df ? C.findIndex((d, j) => j < i && d.df && ((d.syn || []).some((y) => y.s === c.key) || (c.syn || []).some((y) => y.s === d.key))) : -1));
    const lead = (i) => (twin[i] >= 0 ? lead(twin[i]) : i);
    const groupW = new Map();
    C.forEach((c, i) => c.df && groupW.set(lead(i), Math.max(groupW.get(lead(i)) || 0, c.w)));
    const W = { C, hits, twin: C.map((c, i) => lead(i)), any: !!q.any, strong: live.some((c) => !c.generic), total: [...groupW.values()].reduce((a, w) => a + w, 0), top: Math.max(0, ...live.map((c) => c.w)) };
    // A word of a topic's vocabulary ("golf", "music") says what an event
    // is: found only in the name of its place it is not the event's subject
    // (a meeting at a golf club). Another word that more events have in
    // their place than in their title ("library", a town's name) names a
    // place: events there are its answers; one that only names it in the
    // title (a game against that town) follows. (Not in a question about
    // teams: "Riverton vs Lakeside".)
    const Tg = tagLib(), tv = S.tagv;
    // ("Play" as a verb: "who do they play"; "riverton high school play" is a show.)
    const teams = (Array.isArray(q.words) ? q.words : []).some((w) => /^(?:vs|versus|against|plays|playing)$/.test(w)) || /\b(?:who|they|we|to|will|does|do|did|can) play\b/i.test(str(q.text)) || isObj(q.sports);
    for (const c of C) {
      if (c.match || c.tag || !c.parts || !c.parts.length) continue;
      if (Tg && tv) {
        try {
          const hit = Tg.tagsOfQuestion(c.parts.join(" "), tv);
          c.kindWord = Array.isArray(hit) && hit.some((h) => isObj(h) && h.kind === "topic");
        } catch {}
      }
      if (!c.kindWord && !c.generic && !teams && !(c.parts && c.parts.every((w) => STREET.test(w)))) {
        let inPlace = 0, inTitle = 0;
        for (const a of hits.values()) {
          if (a.p.tl.has(c.key)) inPlace++;
          if (a.p.tt.has(c.key)) inTitle++;
        }
        c.place = inPlace > 0 && inPlace >= inTitle;
      }
    }
    if (K.method === "bm25f") bm25Prepare(W, list);
    // A word that says something and is found nowhere: no answer from the
    // generic words alone ("learn to knit" when nothing mentions knitting),
    // nor from a generic facility noun alone ("dog park meetup" when nothing
    // mentions "dog", while still preserving proper town/venue names like
    // "lakeside potluck" or "maple hollow arboretum").
    const PLACE_NOUN = /^(?:parks?|halls?|rooms?|cent(?:er|re)s?|buildings?|fields?|lots?|houses?|libraries|library|schools?|church(?:es)?|gyms?)$/;
    const isPlaceNoun = (c) => Array.isArray(c.parts) && c.parts.length === 1 && PLACE_NOUN.test(c.parts[0]);
    const missingWord = C.some((c) => !c.generic && !c.side && !isPlaceNoun(c) && !c.df && Array.isArray(c.parts) && c.parts.some((w) => /^\p{L}{3,}$/u.test(w)));
    const onlyGenericOrPlaceNoun = !live.some((c) => !c.generic && !isPlaceNoun(c));
    W.none =
      C.length > 0 &&
      (!live.length ||
        (C.some((c) => !c.generic) && !W.strong) ||
        (missingWord && onlyGenericOrPlaceNoun));
    // (A word about arrangements found nowhere is named too: "agenda".)
    const unmatched = C.filter((c) => (!c.generic || c.side) && !c.df).map((c) => c.label);
    // The question's distinctive words: not generic, not a subject read from
    // the whole question, not a word a topic says is quiet (the site's team
    // names: they name the school, like "school"). When one is in no event in
    // the window, no answer is a full one (see attempt).
    const quiet = new Set(S.on.flatMap(([t, my]) => {
      const w = typeof t.quiet === "function" ? safe(t, "quiet", [my]) : null;
      return Array.isArray(w) ? w.filter((x) => typeof x === "string") : [];
    }));
    // A bare number ("level 1") is not one either.
    // Nor is a word about arrangements ("tickets", "agenda", "registration"),
    // nor one that says how two sides meet ("against", "vs").
    W.distinct = C.map((c, i) => (!c.generic && !c.match && !(c.parts && c.parts.length === 1 && (ARRANGE.has(c.parts[0]) || /^(?:vs|versus|against)$/.test(c.parts[0])))
      && !(c.parts && c.parts.every((w) => quiet.has(w) || /^\d+$/.test(w))) ? i : -1)).filter((i) => i >= 0);
    // Every telling word a place's ("library club"): the
    // plain word beside it says what is asked for, and must be there too
    // (not every game at a high school).
    // (Or a quiet word's: "school".)
    // (In what the event is: its title or tags.)
    W.promoted = new Set();
    if ((!W.distinct.length || (C.some((c) => !c.generic && !c.match) && W.distinct.every((i) => C[i].place || C[i].namesPlace))))
      for (const i of C.map((c, i) => (c.generic && !c.match && c.parts && c.parts.length === 1 && !c.side && !ANY_EVENT.has(stem(c.parts[0])) ? i : -1)).filter((i) => i >= 0)) {
        W.distinct.push(i);
        W.promoted.add(i);
      }
    // The question's phrases: two or more telling words in a row ("public
    // speaking"), one at least not a word of places.
    W.phrases = [];
    {
      const tw = tokenize(str(q.text)).map((t) => t.t);
      const idxOf = (w) => W.C.findIndex((c) => !c.generic && !c.match && !c.tag && c.df && c.parts && c.parts.length === 1 && c.parts[0] === w);
      const form = (w) => `(?:${esc(w)}${w.length > 4 && w.endsWith("s") ? "|" + esc(w.slice(0, -1)) : ""})(?:s|es)?`;
      let run = [];
      const flush = () => {
        if (run.length >= 2 && run.some((i) => !W.C[i].place)) W.phrases.push({ idx: [...run], re: new RegExp(`(?:^|[^\\p{L}\\p{N}])${run.map((i) => form(W.C[i].parts[0])).join("[^\\p{L}\\p{N}]+")}(?![\\p{L}\\p{N}])`, "u") });
        run = [];
      };
      for (const w of tw) {
        const i = idxOf(w);
        if (i >= 0 && !run.includes(i)) run.push(i);
        else flush();
      }
      flush();
    }
    const ex = isObj(q.exclude) ? q.exclude : {};
    // "Village board": an event titled for another board ("Library Board")
    // is not it.
    const qw = (Array.isArray(q.words) ? q.words : []).map(str);
    // The words of a place asked ("at the high school", "near the
    // library"): up to the next word that is not part of a name.
    W.placeAsked = new Set();
    {
      const tw = tokenize(str(q.text)).map((t) => t.t);
      for (let i = 0; i < tw.length; i++) {
        // ("on the river", "in the park", "along the lake": with "the".)
        if (!/^(?:at|near|inside)$/.test(tw[i]) && !(/^(?:on|in|along|by)$/.test(tw[i]) && tw[i + 1] === "the")) continue;
        let j = i + 1;
        while (j < tw.length && /^(?:the|a|an)$/.test(tw[j])) j++;
        for (; j < tw.length && /^\p{L}+$/u.test(tw[j]) && !STOP.has(tw[j]); j++) W.placeAsked.add(stem(tw[j]));
      }
    }
    // A word that names a place (a place's word, a place asked, or a town
    // on a question about teams): in an event's title that is also its
    // place's or organizer's name, it counts in full (see strength).
    for (const c of C) c.namesPlace = !!c.place || teams || (Array.isArray(c.parts) && c.parts.length > 0 && c.parts.every((w) => W.placeAsked.has(stem(w))));
    // A body asked ("BOE meeting", "village board"): its
    // committees and work sessions follow its own meetings, unless the
    // question asks for one of them.
    W.subBody = qw.some((w) => (BODY.test(w) && !/^committees?$/.test(w)) || w === "boe") && !qw.some((w) => SUB_BODY_WORD.test(w));
    W.bodies = qw.map((w, i) => (i && BODY.test(w) && !GENERIC.has(stem(qw[i - 1])) && /^\p{L}{2,}$/u.test(qw[i - 1]) ? qw[i - 1] : null)).filter(Boolean);
    const T = {
      notWords: (ex.words || []).map((w) => stem(str(w))),
      // What is left out: the word as written (singular or plural), its
      // equals ("bars": pubs, breweries) and, for a tag's name, the events
      // that carry the tag ("not sports").
      not: (ex.words || []).map((w) => notConcept(str(w), S)),
      // Kinds of place left out ("not at a bar": a brewing company too).
      places: (Array.isArray(ex.places) ? ex.places : []).map(str),
      boost: (q.boost || []).map((w) => stem(str(w))),
      who: (isObj(q.audience) && Array.isArray(q.audience.words) ? q.audience.words : []).map((w) => concept([str(w)], S)),
      fits: S.on.filter(([t]) => typeof t.fit === "function"),
    };
    const base = { ...view(q), open: C.length > 0 };
    const near = ["include", "offer", "exclude"].includes(o.nearby) ? o.nearby : ["offer", "exclude"].includes(S.v.nearby) ? S.v.nearby : "include";
    o = { ...o, nearby: near };
    const empty = { results: [], total: 0, matched: 0, relaxed: null, left_out: 0, left_out_nearby: 0, note: null, unmatched, when: [] };
    const quoted = (list) => list.map((w) => `“${w}”`).join(" or ");
    // Where the question looks, in words: "on Fri Dec 4", "in the next 90 days".
    const where = base.when.map((w) => (q.default_window ? "in the " + w.label : w.f === w.t ? "on " + fmt(w.t) : `between ${fmt(Math.floor(w.s / DAY))} and ${fmt(w.t)}`)).join(" or ");
    const go = (v, more = {}) => attempt(q, list, v, W, T, X, { ...o, ...more });
    // What the topics' run hooks see and may change (see the topics section).
    // r starts as an answer with nothing in it.
    const x = { q, list, base, go, r: { groups: [], total: 0, matched: 0, leftOut: 0, leftNear: 0, when: base.when, missing: [], elsewhere: [], timeCut: 0, notices: false }, note: null, fixed: false };
    // What answer and final leave is checked (see answerWrong); the reading
    // only when it was right to begin with (a caller may pass its own).
    const qOk = !readingWrong(q, null, null, null, S), left = () => answerWrong(x, base, qOk ? q : null, S);
    // An empty answer: a topic's note for it ("No school closing is listed
    // for Tue Dec 1."), from the last topic that gives one.
    const emptyNote = (note) => {
      for (const [t, my] of S.on)
        if (typeof t.empty === "function") {
          const n = safe(t, "empty", [x, my]);
          if (typeof n === "string" || n === null) note = n;
        }
      return note;
    };
    if (!base.when.length || (W.none && !X)) {
      // "Is there school Monday?" with no closings read at all: still the
      // closing or weekend note. (Words found in no event are in unmatched.)
      const note = emptyNote(null);
      return { ...empty, note, when: base.when.map((w) => ({ from: dateOf(w.f), to: dateOf(w.t), start: stamp(w.s), end: stamp(w.e) })) };
    }
    let r = go(base), relaxed = null;
    // A break already over: no answers, only the note saying when it ended.
    if (q.ended === true) r = { ...r, groups: [], total: 0, matched: 0, leftOut: 0, leftNear: 0 };
    // 6. Nothing states the price asked for, but answers with no price
    // listed exist: show those, lower, said so. Not when the price is one
    // of several tags asked with no subject ("free and outdoors"): an
    // answer has them all, and none does.
    if (!r.total && r.leftOut && !o.includeUnpriced && !(!C.length && (q.setting || q.registration))) {
      r = go(base, { includeUnpriced: true });
      relaxed = r.total ? `No price is listed for ${r.total === 1 ? "this one" : "these"}; check with the organizer` : null;
    }
    // 7. A question only about people with few answers that say so: those
    // that state no ages follow them.
    if (q.audience && !C.length && r.total && r.total < 5 && o.relax !== false) {
      const open = go({ ...base, open: true });
      if (open.total > r.total) r = open;
    }
    if (isObj(q.audience) && childAsk(q.audience) && !C.length && r.groups.filter((g) => g.lead.cls === 1 || g.lead.cls === 2).length >= 3) {
      r.groups = r.groups.filter((g) => g.lead.cls !== 3);
      r.total = r.groups.length;
    }
    // The topics' turn: one may replace the answer and say why ("No games
    // are listed for Sun Dec 6."), or keep it as it is (x.fixed).
    x.r = r;
    hook(S, "answer", [x], left);
    r = x.r;
    if (typeof x.note !== "string") x.note = null;
    // Nothing in the window asked: never another window. With a subject
    // the answer says so, and read() offers the other days as the
    // reading's alternative (offerOtherDays). A question only about people
    // with no answer: the events that state no ages.
    if (!r.total && o.relax !== false && !W.none && !x.fixed && !q.note && !x.note) {
      const A = q.audience;
      if (A && !C.length) {
        const whom = Array.isArray(A.groups) && Object.hasOwn(EN.groups, A.groups[0] || "") ? EN.groups[A.groups[0]][0] : "that age";
        const t = go({ ...base, open: true });
        if (t.total && !t.missing.length) {
          r = t;
          relaxed = cap(`no events say they are for ${whom} ${where}; showing events that do not state ages`.replace(/\s+/g, " ").trim());
        }
      }
    }
    // The topics, last ("is there school on Dec 26": the break
    // that day is in; closings as runs of days).
    x.r = r;
    hook(S, "final", [x], left);
    r = x.r;
    if (typeof x.note !== "string") x.note = null;
    r.total = r.groups.length;
    let note = x.note || (isObj(q) && typeof q.note === "string" ? q.note + "." : null);
    if (!r.total) note = emptyNote(note);
    // Only people asked on a date with no full answer then, and other days
    // offered ("teens thursday night"): what may follow is only an event that
    // states ages or a group of its own that may suit them ("Magic Show for
    // Kids" for "family events this weekend"); not one for everyone or that
    // states nothing, nor a topic's look-alike (the school's games). With
    // none, the answer is empty, said so.
    if (isObj(q.alternative) && q.alternative.other_days && !C.length && q.audience && !r.groups.some((g) => !(g.lead.cls || g.lead.meaning))) {
      const own = (it) => !it.topicLower && !it.alike && it.fit > 0 && (!!it.p.range || [...it.p.stated, ...it.p.named].some((x) => x !== "all"));
      const kept = r.groups.filter((g) => own(g.lead));
      if (kept.length < r.groups.length) r = { ...r, groups: kept, total: kept.length };
      if (!kept.length) {
        relaxed = null;
        const g0 = Array.isArray(q.audience.groups) ? q.audience.groups[0] : "";
        if (!note) note = `Nothing is listed for ${Object.hasOwn(EN.groups, g0 || "") ? EN.groups[g0][0] : "that age"} ${where}.`;
      }
    }
    // The main list is empty: say which word no event in the window has.
    // (A word no event has at all is in unmatched, and said apart.) When
    // the others are there ("recycling pickup" on a pickup day), first.
    const missing = r.missing.filter((w) => !unmatched.includes(w));
    // (Events have the word on other days or at other times than those
    // asked: that, not the word, is what left them out; said so.)
    const elsewhere = Array.isArray(r.elsewhere) ? r.elsewhere : [];
    const daysSaid = (Array.isArray(q.chips) ? q.chips : []).filter((ch) => ch.kind === "time" || ch.kind === "weekdays").map((ch) => {
      const l = str(ch.label);
      return ch.kind === "weekdays" ? "on " + l : /^(?:at|after|before|from|around|between|until|by)\b/.test(l) ? l : /^(?:morning|afternoon|evening)$/.test(l) ? "in the " + l : l === "late night" ? "late at night" : l === "night" ? "at night" : l;
    });
    if (!note && !r.total && missing.length && daysSaid.length && missing.every((w) => elsewhere.includes(w))) note = `${cap(quoted(missing))} ${missing.length > 1 ? "are" : "is"} listed ${where}, but not ${daysSaid.join(" ")}.`;
    // (Or they are on then, but started before the time asked.)
    if (!note && !r.total && r.timeCut && daysSaid.length && W.C.length) note = `${cap(quoted(W.C.map((c) => c.label)).replace(/” or “/g, "” and “"))} ${W.C.length > 1 ? "are" : "is"} listed ${where}, but nothing starts ${daysSaid.join(" ")}.`;
    if (!note && missing.length && missing.length < W.distinct.length) note = `No event mentions ${quoted(missing)} ${where}.`;
    // A subject on a date with nothing then: said so plainly (the other
    // days are offered by the reading).
    // (With "or": the parts as asked, "“quilt show”, “kite festival”".)
    const askedParts = W.any ? (Array.isArray(q.chips) ? q.chips : []).filter((ch) => ch.kind === "words" || ch.kind === "tag").map((ch) => str(ch.label)) : [];
    const matchesSaid = askedParts.length ? askedParts.join(", ") : W.C.map((c) => `“${c.label}”`).join(" and ");
    if (!note && !r.total && !relaxed && q.dated && C.length && W.C.length) note = `Nothing matches ${matchesSaid} ${[where, ...daysSaid].join(" ")}.`;
    // Things to do asked, and only notices then: said so.
    if (!note && !r.total && !relaxed && r.notices) note = `Nothing to do is listed ${where}; only closings and notices.`;
    // Only a date, and nothing then: said so.
    if (!note && !r.total && !relaxed && q.dated && !C.length && !(q.exclude && Array.isArray(q.exclude.words) && q.exclude.words.length)) note = q.audience || q.price || q.setting || q.registration ? `Nothing matches ${where}.` : Array.isArray(q.times) && q.times.length ? (daysSaid.length ? `Nothing is listed ${[where, ...daysSaid].join(" ")}.` : `Nothing matches ${where}.`) : `Nothing is listed ${where}.`;
    // (Only a time of day, no date: the same, "Nothing is listed late at
    // night in the next 90 days.")
    if (!note && !r.total && !relaxed && !C.length && daysSaid.length && !(q.exclude && Array.isArray(q.exclude.words) && q.exclude.words.length)) note = `Nothing is listed ${daysSaid.join(" ")} ${where}.`;
    if (!note && missing.length) note = `No event mentions ${quoted(missing)} ${where}.`;
    // Words asked and nothing at all: never an empty list without a word.
    if (!note && !r.total && !relaxed && W.C.length) note = `Nothing matches ${matchesSaid} ${[where, ...daysSaid].join(" ")}.`;
    // No full answer (tier 1), only answers that follow (tier 2): the list
    // holds possible matches only. lower_only says so, and so does the note
    // when there is no other.
    const lowerOnly = r.total > 0 && !r.groups.some((g) => !(g.lead.cls || g.lead.meaning));
    if (!note && lowerOnly && !relaxed) note = "No event matches the whole question; these are possible matches.";
    const limit = Math.max(0, Math.floor(num(o.limit, Infinity)));
    const res = {
      results: r.groups.slice(0, limit).map((g) => ({ id: g.lead.e.id, date: dateOf(g.lead.day), score: Math.round(g.score * 1000) / 1000, why: why(g.lead, q, W), more: g.items.slice(1).map((x) => ({ id: x.e.id, date: dateOf(x.day), time: str(x.e.time), status: str(x.e.status) || "scheduled" })), nearby: g.lead.e.locality === "nearby", tier: g.lead.cls || g.lead.meaning ? 2 : 1, status: statusOf(g.lead.e), ...(g.span ? { span: g.span } : {}), ...(g.lead.confidence !== undefined ? { confidence: g.lead.confidence } : {}) })),
      total: r.total,
      ...(lowerOnly ? { lower_only: true } : {}),
      matched: r.matched,
      relaxed,
      left_out: r.leftOut,
      left_out_nearby: r.leftNear,
      note,
      unmatched,
      when: r.when.map((w) => ({ from: dateOf(w.f), to: dateOf(w.t), start: stamp(w.s), end: stamp(w.e) })),
    };
    // (Not in the answer: whether some event has every word asked, in any
    // tier. bothReadings reads it.)
    Object.defineProperty(res, "whole", { value: r.groups.some((g) => !(g.lead.cls || g.lead.meaning) || g.lead.allWords === true), enumerable: false });
    return res;
  }
  // The time part of a reading, in moments: windows, weekdays, times of day.
  function view(q) {
    const ex = isObj(q.exclude) ? q.exclude : {};
    const parseTimes = (list) => (Array.isArray(list) && list.length ? list.map((t) => [mins(t.from), mins(t.to)]).filter((r) => r[0] < r[1]) : null);
    return {
      when: (Array.isArray(q.when) ? q.when : []).map((w) => ({ f: dayNum(w.from), t: dayNum(w.to), s: unstamp(w.start), e: unstamp(w.end), label: w.label })).filter((w) => !isNaN(w.f + w.t + w.s + w.e)),
      days: Array.isArray(q.weekdays) && q.weekdays.length ? new Set(q.weekdays) : null,
      dayFrom: isObj(q.day_starts) ? Object.fromEntries(Object.entries(q.day_starts).map(([k, v]) => [k, mins(v)])) : {},
      notDays: ex.weekdays && ex.weekdays.length ? new Set(ex.weekdays) : null,
      times: parseTimes(q.times),
      notTimes: parseTimes(ex.times),
      setting: q.setting || null,
    };
  }
  // Is the event in the reading's dates, days and times of day? The page
  // uses it for its own "This weekend" button.
  const views = new WeakMap();
  function inWindow(query, e) {
    // (The reading's settings say which topics are on: a topic's prep may
    // change when an event ends.)
    if (isObj(query) && isObj(query.settings) && ACTIVE === null) return within(compile(settings(query.settings)), () => inWindow(query, e));
    const p = isObj(e) ? prep(e) : { ok: false };
    if (!p.ok || !isObj(query)) return false;
    let v = views.get(query);
    if (!v) views.set(query, (v = view(query)));
    return whenDay(p, v) >= 0;
  }
  function attempt(q, list, v, W, T, X, o) {
    let items = [], unpriced = [], away = [], inWin = 0;
    const ex = q.exclude || {}, seen = [];
    const price = isObj(q.price) && Number.isFinite(+q.price.max) ? +q.price.max : null, paidAsk = isObj(q.price) && q.price.paid === true;
    const kidAsk = isObj(q.audience) && childAsk(q.audience), youthAsk = isObj(q.audience) && childAsk(q.audience, 18), passing = [];
    const near = nearAges(q);
    const TP = (Array.isArray(q.title_phrases) ? q.title_phrases : []).filter((x) => isObj(x) && Array.isArray(x.words) && x.words.length);
    const NM = isObj(q.name) && Array.isArray(q.name.words) && q.name.words.length > 1 ? q.name.words.map((w) => str(w).toLowerCase()) : null;
    // (A name whose words name a place, "maple hollow", is the name of the
    // place: an event there, or by an organizer of that name; a game
    // against the town only names it in its title, and is no name match.)
    const NMplace = !!NM && NM.every((w) => STOP.has(w) || W.C.some((c) => c.place && Array.isArray(c.parts) && c.parts.includes(w)));
    const toDo = q.to_do === true && !(Array.isArray(q.subjects) && q.subjects.length);
    const markerAsk = NOTICE_ASK.test(" " + tokenize(str(q.text)).map((t) => t.t).join(" ") + " ");
    let notices = 0;
    // (The dates alone, without the days and times asked: which words the
    // events on other days or at other times have, for the note.)
    const vDates = v.days || v.notDays || v.times || v.notTimes ? { ...v, days: null, notDays: null, times: null, notTimes: null } : null;
    const seenElse = [], seenPassing = [];
    let timeCut = 0;
    // The words each condition was read from (see no() below).
    const KW = {};
    for (const k of ["price", "setting", "registration", "audience"]) {
      const ch = (Array.isArray(q.chips) ? q.chips : []).filter((c) => isObj(c) && c.kind === k);
      KW[k] = ch.length ? new Set(ch.flatMap((c) => tokenize(str(c.text)).map((t) => t.t))) : null;
    }
    for (const e of list) {
      if (!isObj(e)) continue;
      const p = prep(e);
      if (!p.ok) continue;
      const day = whenDay(p, v);
      if (day < 0) {
        const hh = vDates && W.hits.get(p);
        if (hh && !(toDo && p.notice) && whenDay(p, vDates) >= 0) for (const i of W.distinct) if (hh[i] && hh[i].w >= K.floor) seenElse[i] = (seenElse[i] || 0) + 1;
        continue;
      }
      // A question for things to do: closings, opening hours and the days'
      // markers are no answer, in no tier (they are counted, for the note).
      if (toDo && p.notice) {
        notices++;
        continue;
      }
      // Open or closed asked ("anything open new years day"): a day's
      // marker ("… Begins", "… Ends": an untimed holiday's day) says neither.
      if (q.status && (p.marker || (p.untimed && /\b(?:begins|ends|starts)\b/i.test(str(e.title)) && !NOTICE_TITLE.test(str(e.title))))) continue;
      // Which distinctive words the events in the window have at all.
      inWin++;
      // (A day's marker, "Kwanzaa Begins", is not an event that has the
      // word when the question asks for more than the day, unless it asks
      // about closings or what is open.)
      const hh = W.hits.get(p);
      if (hh && !(p.marker && !markerAsk && W.distinct.length > 1))
        for (const i of W.distinct) {
          if (hh[i] && hh[i].passing) seenPassing[i] = (seenPassing[i] || 0) + 1;
          else if (hh[i] && hh[i].w >= K.floor) seen[i] = (seen[i] || 0) + 1;
        }
      if (ex.audience || q.audience) who(p);
      if (ex.audience && excludedAudience(p, ex.audience)) continue;
      // An event whose title has every word of a phrase that may be its name
      // ("free play", "virtual reality") is an answer whatever the reading made of
      // a word of it (a facet, a tag, a price, a group): never left out or
      // put lower for it, and first among its equals. (no(): skip the event,
      // unless it is named so; then note that the reading would have.)
      const has = (x) => x.words.every((w) => p.tt.has(stem(str(w).toLowerCase()))) && (!Array.isArray(x.groups) || x.groups.every((g) => p.named.has(g)));
      // (The question is the event's name, its venue's or its organizer's:
      // see nameIn.)
      const isName = !!NM && !(p.notice && !markerAsk) && nameOf(p, e, NM, NMplace);
      const byTP = TP.length > 0 && TP.some(has), byTPWhole = byTP && TP.some((x) => x.whole && has(x));
      const named = isName || byTP, namedWhole = isName || byTPWhole;
      let swallowed = false;
      // (A phrase shields an event only from what its own words were read
      // as: "kids classes that cost nothing" is not "Kids Art Class" at
      // $10, though the title has "kids classes".)
      const no = (k) => !named || (!!k && !!KW[k] && !isName && !TP.some((x) => has(x) && x.words.some((w) => KW[k].has(str(w).toLowerCase())))) || !(swallowed = true);
      // A setting or registration asked (online, outdoors, drop-in ...):
      // what the event says decides, never a guess. A stated setting first,
      // then one the event's own words give (indoors or outdoors); one that
      // says otherwise is out; one that does not say may only follow, after
      // those that do, when its words answer the question (see below).
      let worded = null, unsure = false;
      if (v.setting) {
        const a = settingIs(p, v.setting);
        if (a === "no" && no("setting")) continue;
        if (a === "worded") worded = true;
        else if (a === "" && no("setting")) unsure = true;
        else if (v.setting === "outdoors" || v.setting === "indoors") worded = false;
      }
      if (ex.settings && ex.settings.some((x) => (x === "outdoors" ? p.setting === "outdoors" || p.setting === "mixed" : p.setting === x))) continue;
      if (q.registration) {
        const a = registrationIs(p, q.registration);
        if (a === "no" && no("registration")) continue;
        if (a === "" && no("registration")) unsure = true;
      }
      if (T.not.length && T.not.some((x) => leftOut(p, x))) continue;
      if (T.places.length && placeTags(p).some((t) => T.places.includes(t))) continue;
      let fit = q.audience ? audienceFit(p, q.audience, e, v.open) : ex.audience ? leftFit(p) : 1;
      if (q.audience && fit < 0.99 && !no("audience")) fit = 1;
      if (!fit) continue;
      // For children or teens, an event that states no ages but sits in a
      // bar or brewery, or talks of beer or 21+, is not offered.
      if (youthAsk && !p.range && !p.stated.size && !p.named.size && !wordGroups(p).size && ADULT_PLACE.test(p.all) && no("audience")) continue;
      let unknownPrice = false;
      if (price !== null) {
        if (p.cost.kind === "unknown") unknownPrice = no("price");
        else if (p.cost.kind === "priced" && (price === 0 || p.cost.max > price) && no("price")) continue;
        // (A price named: one of the event's prices is that one.)
        else if (Number.isFinite(+q.price.at) && !(p.cost.kind === "priced" && p.cost.all.some((n) => Math.abs(n - q.price.at) < 0.5)) && p.cost.kind !== "unknown" && no("price")) continue;
      }
      // Not paid: an event with a price is out.
      if (ex.paid && paidIs(p) === "yes") continue;
      // Paid: a price above zero is stated (not a donation); a free event
      // is out, and one with no price listed is counted with the others
      // that list none.
      if (paidAsk) {
        const a = paidIs(p);
        if (a === "no" && no("price")) continue;
        if (a === "" && !unknownPrice) unknownPrice = no("price");
      }
      let lex = null, x = 0, deferred = false;
      if (W.C.length) {
        lex = W.none ? null : lexical(W, W.hits.get(p));
        // "Lakeside board meeting": the village's board, not the library's.
        if (lex && W.bodies.length && otherBody(p, W.bodies, W.C.some((c, i) => c.parts && c.parts.length > 1 && c.parts.some((w) => BODY.test(w)) && lex.hits[i] && lex.hits[i].where === "title" && (c.syn || []).some((y) => y.w === lex.hits[i].via)))) continue;
        x = X ? Math.min(1, Math.max(0, num(X.map.get(e.id), 0))) : 0;
        // Every event that passes the hard parts counts for the stand-out.
        if (X && X.z !== null && X.map.has(e.id)) passing.push(x);
        if (!lex) {
          if (!X) continue;
          if (X.z === null) {
            if (x < X.floor) continue;
          } else if (X.floorSet && x < X.floor) continue;
          else deferred = X.z !== null;
        }
      }
      let score = fit;
      if (W.C.length) {
        const value = lex ? lex.value : 0;
        const topic = X ? (value + X.weight * x) / (1 + X.weight) : value;
        score = 0.75 * topic + 0.25 * fit;
      }
      if (T.boost.length && T.boost.some((s) => p.tt.has(s) || p.tg.has(s) || inText(p.desc, s))) score = Math.min(1, score + 0.05);
      // Not saying the setting or registration asked: only beside words
      // that answer the question.
      if (unsure && !lex) continue;
      // The title itself says it ("Drop-In Knitting", "(Virtual)"): first.
      if (!named && ((q.registration && !titleSays(p, q.registration === "required" ? "sign-up required" : q.registration)) || (v.setting && v.setting !== "in-person" && !titleSays(p, v.setting)))) score *= K.may_suit;
      if (T.who.some((c) => { const h = matchConcept(p, c); return h && h.w >= 0.5; })) score = Math.min(1, score + 0.1);
      if (statusOf(e) !== "scheduled") score *= 0.8;
      // Nearby towns: a little lower than the home town, not a separate block.
      const nearby = e.locality === "nearby";
      if (nearby && o.nearby === "exclude") continue;
      if (nearby) score *= K.nearby;
      const at = p.untimed ? day * DAY : Math.max(p.s, day * DAY);
      // The kind of answer, which sorts before the score: 0 a full match; 1
      // "may suit" (for everyone, read from the title); 2 lower (ages not
      // stated, no price listed, found by meaning, and on a question with
      // no words, notices such as closings and opening hours).
      let cls = q.audience || ex.audience ? (fit >= 0.99 || (fit >= K.may_suit - 1e-9 && q.audience && q.audience.soft === true) ? 0 : fit >= K.may_suit - 1e-9 ? 1 : 2) : 0;
      // An exact age or group, below the full matches: events whose own
      // words name children or families (1), then for everyone (2), then
      // those that state nothing (3).
      if (kidAsk && !W.C.length && cls) {
        const own = new Set([...p.stated, ...p.named, ...wordGroups(p)]);
        cls = p.range || CHILDREN.some((g) => own.has(g)) ? 1 : own.has("all") ? 2 : 3;
      }
      // The topics asked about judge the event: false leaves it out; lower
      // puts it after those that fit surely (a game that does not say the
      // level asked); alike marks a look-alike from another source (a town's
      // open gym on a basketball question), which follows the topic's own
      // entries when there are some. The last topic that answers decides.
      let lower = false, alike = null, out = false;
      for (const [t, my] of T.fits) {
        let f;
        try {
          f = t.fit(p, q, my);
        } catch (error) {
          problem(t, "fit", error);
        }
        if (f === false) {
          out = true;
          break;
        }
        if (isObj(f)) [lower, alike] = [!!f.lower, typeof f.alike === "boolean" ? f.alike : null];
      }
      if (out && no()) continue;
      if (lower && no()) cls = Math.max(cls, 1);
      // An event whose title has every telling word of the question (two or
      // more: "back to school movie night") is the answer, never a
      // look-alike that steps down for a topic's own entries.
      const titled = !!lex && !W.any && W.C.filter((c) => c.df).length > 1 && W.C.every((c, i) => !c.df || (lex.hits[i] && lex.hits[i].where === "title"));
      const alike0 = alike;
      if (named || titled) alike = null;
      if (W.subBody && lex && SUB_BODY.test(str(e.title))) cls = Math.max(cls, 1);
      // Notices (closings, opening hours) follow events, unless the question
      // asks about them; with no words asked, so does the school calendar
      // (as before).
      // (Open or closed asked: they are the answer.)
      const notice = q.status ? false : !W.C.length ? NOTICE.test(str(e.title) + (e.category === "schools" ? " school" : "")) : NOTICE_TITLE.test(str(e.title)) && !(NOTICE_ASK.test(" " + str(q.text).toLowerCase() + " ") || (Array.isArray(q.subjects) && q.subjects.length));
      if (unknownPrice || notice) cls = Math.max(cls, kidAsk ? 4 : 2);
      // A time of day asked ("tonight", "this afternoon"): events that start
      // then, or that are open then (see onAt). One that started earlier and
      // only runs into it is no answer, in no tier: a time of day asked
      // holds for every answer, as a date or a weekday does.
      if (v.times && !p.untimed && !onAt(p, day, v)) {
        if (!W.C.length || lex) timeCut++;
        continue;
      }
      // Found by meaning only: ranked by its score, shown in the lower tier.
      const cls0 = cls;
      if (alike) cls = Math.max(cls, 1);
      const item = { e, p, day, at, score, lex, x, fit, cls, cls0, alike, topicLower: !!lower, topicAlike: titled ? null : alike0, byTP: [byTP, byTPWhole], worded, deferred, unsure, meaning: W.C.length > 0 && !lex, named, namedWhole, isName, status: !q.status || !p.notice ? 0 : (q.status === "open" ? /\bopen|hours\b/i : /\bclos(?:ed|ing|ure)/i).test(str(e.title)) ? 2 : 1, swallowed, otherSpelling: !!lex && W.C.some((c) => c.alt && c.alt.has(p)), close: near ? ageClose(p, near[0], near[1]) : 0, said: q.held_in ? heldIn(e) : isObj(q.audience) && !(Array.isArray(q.words) && q.words.length) ? saidFor(e, q.audience.groups, q.audience.words) : 0 };
      (nearby && o.nearby === "offer" ? away : unknownPrice && !o.includeUnpriced ? unpriced : items).push(item);
    }
    // (A distinctive word that no event in the window has: see "missing"
    // below.)
    const down = (it, n = 2) => ([it.cls, it.cls0] = [Math.max(it.cls, n), Math.max(it.cls0, n)]);
    // How each event has each telling word of the question (those some
    // event in the window has): strong (its title, a tag it carries, its
    // organizer or place), solid (its description, as written) or a stray
    // mention (a word that only shares a stem, deep in a long text, or a
    // topic's word that only names its place). The main list holds the
    // events with every telling word strong (with "or", one); the others
    // follow, lower, when one of their words is strong or solid; an event
    // with only stray mentions is no answer ("bowling": not "a bowl of
    // soup"; "golf": not a meeting at a golf club).
    // (A question that is a tag alone, "theater": see strength. Alone: no
    // other word found in the events, a generic one neither: "craft
    // workshop" asks for workshops, not every event whose description
    // mentions crafts.)
    const asked = W.C.map((c, i) => i).filter((i) => W.C[i].df);
    const lone = asked.length === 1 && W.distinct.length === 1 && W.distinct[0] === asked[0] && W.C[asked[0]].tag ? asked[0] : -1;
    // A phrase of the question found whole in an event's title or
    // description ("creative writing"): its words are strong there.
    const wholeIn = (it, ph) => (ph.re.test(it.p.titleText) ? "title" : ph.re.test(it.p.desc) ? "description" : "");
    let grade = (it, i) => (W.phrases.some((ph) => ph.idx.includes(i) && wholeIn(it, ph)) ? "strong" : strength(W.C[i], it.lex.hits[i], it.p, i === lone));
    // (How far down the list goes is set before this: see below.)
    for (const it of [...items, ...unpriced, ...away]) [it.pre, it.pre0] = [it.cls, it.cls0];
    if (W.C.length && !W.none) {
      // A word that no event in the window has strongly, only in
      // descriptions ("practice creative writing": no title says
      // "practice"), is enough as written in a description for the main
      // list; a word some event has strongly must be strong (see "must").
      const all = [...items, ...unpriced, ...away].filter((it) => it.lex);
      // A word must be strong when some event has it strongly and answers
      // the rest of the question too (strongly or as written in its
      // description); otherwise as written in a description is enough
      // ("walk in the forest": no walk says forest in its title).
      const fair = (g) => g === "strong" || g === "solid";
      const somewhere = (i) => all.some((it) => grade(it, i) === "strong" && need.every((j) => j === i || fair(grade(it, j))));
      const inWindow = W.distinct.filter((i) => seen[i]);
      // (Twins, "band concert", are one word here: the better of the two.)
      const need = [...new Set((inWindow.length ? inWindow : W.C.map((c, i) => (c.df && !c.match ? i : -1)).filter((i) => i >= 0)).map((i) => W.twin[i]))];
      const rank = { strong: 2, solid: 1 };
      const grade1 = grade;
      // A school's own entry on a question about a school place ("concert
      // at the high school"): it is at the school's buildings, so the place
      // asked counts as said, though not strongly (an event that names the
      // place comes first).
      const askedPlace = (i) => W.placeAsked.size > 0 && (W.C[i].parts || []).length > 0 && W.C[i].parts.every((w) => W.placeAsked.has(stem(w)));
      const schoolPlace = (i) => W.placeAsked.size > 0 && (W.C[i].parts || []).includes("school") && W.C[i].parts.every((w) => W.placeAsked.has(stem(w)));
      const grade2 = (it, i) => W.C.reduce((b, c, j) => (W.twin[j] === i && c.df && it.lex.hits[j] && (rank[grade1(it, j)] || 0) > (rank[b] || 0) ? grade1(it, j) : b), grade1(it, i)) || (it.topicAlike === false && schoolPlace(i) ? "solid" : "");
      grade = (it, i) => {
        const g = grade2(it, i);
        return W.promoted && W.promoted.has(i) && g !== "strong" ? "" : g;
      };
      const must = new Set(need.filter(somewhere));
      const cover = (list) =>
        list.filter((it) => {
          if (!it.lex || !need.length) {
            if (it.unsure && it.lex) down(it);
            return !it.unsure || !!it.lex;
          }
          const g = need.map((i) => grade(it, i)), strong = g.filter((x) => x === "strong").length, solid = g.filter((x) => x === "solid").length;
          if (!strong && !solid) return false;
          // (Every word found, in any tier: a reading with such an answer
          // holds; see bothReadings.)
          it.allWords = need.every((i, k) => !!g[k]);
          // A word for people ("adult coloring") never carries an answer
          // alone when something else is asked for; nor do the words of a
          // place that very many events in the window have (a fifth, and
          // five or more: "jazz concert at the middle school" is not the
          // games at every high school). Another place word carries one
          // last of all ("walk in the forest": a forest center's show).
          const people = (i) => (W.C[i].parts || []).every((w) => GROUP_WORD.test(w)), by = (i) => askedPlace(i) || !!W.C[i].place || people(i);
          const common = (i) => people(i) || ((seen[i] || 0) >= 5 && seen[i] >= 0.2 * inWin);
          if (need.some((i) => !by(i)) && need.every((i, k) => !g[k] || by(i))) {
            if (need.every((i, k) => !g[k] || common(i))) return false;
            if (it.unsure) return false;
            // (More of the words found first: "maple hollow playhouse
            // lakeside", the playhouse's shows before the games at the town.)
            down(it, 6 + 2 * (need.length - strong - solid) + (solid ? 1 : 0));
            return true;
          }
          // (Found only as passing mentions, deep in a description: an
          // answer that follows, after all the others.)
          if (need.every((i, k) => !g[k] || !!(it.lex.hits[i] && it.lex.hits[i].passing))) {
            if (it.unsure) return false;
            down(it, 7);
            return true;
          }
          const main = W.any ? strong > 0 : strong > 0 && need.every((i, k) => g[k] === "strong" || (g[k] === "solid" && !must.has(i)));
          // A setting or registration not stated: never in the main list;
          // it follows, after those that state it, when its words are a
          // full answer.
          if (it.unsure && !main) return false;
          if (it.unsure) down(it);
          // (Among those that follow: more of the words first, then more of
          // them strong.)
          if (!main) down(it, W.any ? (strong ? 2 : 3) : 2 + 2 * (need.length - strong - solid) + (solid ? 1 : 0));
          return true;
        });
      [items, unpriced, away] = [cover(items), cover(unpriced), cover(away)];
      // With the phrase found whole in some event, an event that has its
      // words only apart, not all in what it is (title or tags), follows
      // ("creative writing club": not a letter circle at a creative arts
      // center whose description mentions writing). Found whole only in
      // descriptions (no title has it), those come first.
      const pool = [...items, ...unpriced, ...away].filter((it) => it.lex);
      for (const ph of W.phrases) {
        const where = new Map(pool.map((it) => [it, wholeIn(it, ph)]));
        if (![...where.values()].some(Boolean)) continue;
        const inTitle = [...where.values()].includes("title");
        for (const it of pool) {
          const w = where.get(it);
          if (!w && !ph.idx.every((i) => { const h = it.lex.hits[i]; return h && (h.where === "title" || h.where === "tags") && strength(W.C[i], h, it.p, false) === "strong"; })) down(it);
          else if (w === "description" && !inTitle) it.score = Math.min(1, it.score + 0.1);
        }
      }
      // Likewise a name of two words ("game night"): one found only by its
      // telling word that lacks the other ("Canasta Afternoon", a games
      // tag) follows, whether or not some event has it whole ("book club"
      // on a Saturday morning with no club then: a storytime with a books
      // tag is no full answer).
      W.C.forEach((c, i) => {
        if (!c.core || !c.parts || c.parts.length !== 2) return;
        const other = stem(c.parts.find((w) => w !== c.core.parts[0]) || "");
        for (const it of pool) {
          const h = it.lex.hits[i];
          if (h && h.core && !(it.p.tt.has(other) || it.p.tg.has(other))) down(it);
        }
      });
    }
    // A distinctive word that no event in the window has (counting stems,
    // longer forms and synonyms): the question asks for something that is
    // not there. What the events have of its other distinctive words decides
    // what may still be shown:
    // - nothing, when the other words are only common ones (a word found in
    //   at least a fifth of the events in the window, and in five or more:
    //   the school's name on every game, "library" on every library event),
    //   or only say what kind of event it is ("quilt fair" with no quilt is
    //   not any fair; "lantern parade" not any parade);
    // - a full answer, when the missing words are the smaller part and the
    //   event has every other distinctive word, of which there are two or
    //   more ("tree lighting gala" with no "gala" anywhere is still
    //   the tree lighting; "town board meeting agenda" is the meeting);
    // - otherwise the lower tier, under the "possible matches" note, for an
    //   event with another of the words strong (in its title, tags,
    //   organizer or place): "snowshoe hike" with no snowshoe shows the
    //   hikes, "tango dancing" the dance class, "choir concert" the
    //   concerts. A mention in a description is not enough ("dog adoption"
    //   with no adoption: not a reading program with a therapy dog), nor the
    //   words of a place asked ("on the river").
    // With "or", the same holds for each choice: "kayaking or canoeing on
    // the river" with neither listed finds nothing.
    let missing = [];
    if (W.C.length && !W.none && W.distinct.length) {
      missing = W.distinct.filter((i) => !seen[i]);
      if (missing.length) {
        const common = (i) => seen[i] >= 5 && seen[i] >= 0.2 * inWin;
        const rest = W.distinct.filter((i) => seen[i] && !common(i));
        const has = (it, i) => grade(it, i) === "strong";
        // (A word for people found is no more: "adult coloring" with no
        // coloring is not any event for adults.)
        // (Nor a game alone: "pickleball games" with no pickleball is no
        // game night.)
        const PLACE_KIND = /^(?:parks?|halls?|rooms?|cent(?:er|re)s?|buildings?|fields?|lots?|houses?|libraries|library|schools?|church(?:es)?|gyms?)$/;
        const kindOnly = rest.length > 0 && rest.every((i) => W.C[i].tag === "language" || W.C[i].parts.every((w) => KINDS.has(stem(w)) || GENERIC.has(stem(w)) || GROUP_WORD.test(w) || PLACE_KIND.test(w) || /^(?:games?|match|matches|meets?|tournaments?|leagues?|languages?)$/.test(w)));
        // What may follow answers part of what is asked for, in what the
        // event is (its title or tags), not only where it is: the words of
        // the place asked ("at the high school") or a word found only in an
        // event's place or organizer never carry an answer alone ("science
        // symposium at the middle school", with no symposium coming up: not
        // a swim meet at a science center's pool).
        const placeWord = (i) => (W.C[i].parts || []).every((w) => W.placeAsked.has(stem(w)));
        // Nor does the word before a missing last word of a two-word name
        // ("science symposium" with no symposium: "science" alone is
        // another subject; "dog adoption": not any dog).
        const tw = tokenize(str(q.text)).map((t) => t.t), at = (i) => (W.C[i].parts && W.C[i].parts.length === 1 ? tw.indexOf(W.C[i].parts[0]) : -1);
        // (Not a place's own name: "maple hollow arboretum" is Maple Hollow's; but when
        // the question says where ("at the high school"), a place's word
        // before the missing one names a thing, not where.)
        const ownPlace = (i) => !!W.C[i].place && !W.placeAsked.size;
        // An event that mentions the missing word too, even only in its
        // description ("handmade gifts": an artisan market whose text says
        // gifts), is not cut for it.
        const headOf = (i) => {
          const k = at(i);
          if (ownPlace(i) || k < 0) return -1;
          const j = missing.find((j) => at(j) === k + 1 && !(W.C.some((c, n) => at(n) === k - 1 && n !== j)) && (k + 2 >= tw.length || !W.C.some((c, n) => at(n) === k + 2)));
          return j === undefined ? -1 : j;
        };
        const heads = new Map(rest.map((i) => [i, headOf(i)]));
        const subjOf = (it) => rest.filter((i) => !placeWord(i) && (heads.get(i) < 0 || !!(it.lex && it.lex.hits[heads.get(i)])));
        const what = (it, i) => has(it, i) && (ownPlace(i) || (!!it.lex.hits[i] && (it.lex.hits[i].where === "title" || it.lex.hits[i].where === "tags")));
        // counted in words: a phrase read as one thing ("tree lighting") is two
        // (and words of one meaning, "band" and "concert", once)
        const words = (list) => [...new Map(list.map((i) => [W.twin[i], Math.max(1, (W.C[i].parts || []).length)])).values()].reduce((n, k) => n + k, 0);
        const full = words(rest) >= 2 && words(missing) < words(rest);
        const carry = W.distinct.filter((i) => seen[i] && !placeWord(i));
        // (With "or", a word that only says what kind of event it is,
        // beside a missing word of its choice, carries nothing: "quilt fair
        // or kite festival" is no holiday fair; nor does the word before a
        // missing last word, "carol pageant or puppet play".)
        const kindBeside = (i) => (W.C[i].parts || []).every((w) => KINDS.has(stem(w)) || GENERIC.has(stem(w))) && at(i) >= 0 && missing.some((j) => at(j) >= 0 && Math.abs(at(j) - at(i)) === 1);
        const sort = W.any
          ? (list) => list.filter((it) => !it.lex || it.isName || carry.some((i) => has(it, i) && !kindBeside(i) && !(heads.get(i) >= 0 && !(it.lex && it.lex.hits[heads.get(i)]))))
          : (list) => list.filter((it) => {
              if (!it.lex || it.isName) return true;
              // (A passing mention of the missing word, deep in a
              // description: the word is there; it follows, last. Only
              // with every word missing there too: a film whose text
              // mentions a concert is no "symphony concert".)
              if (missing.some((j) => it.lex.hits[j] && it.lex.hits[j].passing) && missing.every((j) => it.lex.hits[j])) {
                down(it, 5);
                return true;
              }
              const whole = full && rest.every((i) => has(it, i));
              if (kindOnly || !rest.some((i) => has(it, i)) || !subjOf(it).some((i) => what(it, i))) return false;
              if (!whole) down(it);
              return true;
            });
        [items, unpriced, away] = [sort(items), sort(unpriced), sort(away)];
      }
    }
    // A topic asked with no one named ("music", "dance", "yoga"): an event
    // for babies and small children only is no first answer when events
    // for everyone answer it too; it follows them, in the lower tier, said
    // so ("for little kids"). Not when the topic is itself for small
    // children (half or more of its full answers are: "storytime",
    // "babytime"),
    // not when the question names children, a family or an age (q.audience),
    // and not when only such events answer.
    // (Counted by title: a weekly event counts once.)
    if (W.C.length && !W.none && !q.audience && !ex.audience) {
      const full = [...items, ...unpriced, ...away].filter((it) => it.lex && !it.cls && !it.meaning);
      const titles = (list) => new Set(list.map((it) => str(it.e.title).toLowerCase())).size;
      const little = full.filter((it) => littleOnly(it.p));
      if (little.length && titles(little) * 2 < titles(full))
        for (const it of little) {
          down(it);
          it.little = true;
        }
    }
    // The question is an event's name ("free play") and the reading of one
    // of its words would have left that event out or put it lower: the
    // event is the answer; the others follow.
    if ([...items, ...unpriced, ...away].some((it) => it.namedWhole && it.swallowed && it.cls === 0 && it.lex)) for (const it of [...items, ...unpriced, ...away]) if (!it.named) down(it);
    // The question is an event's name, its venue's or its organizer's ("the
    // 7th inning", "riverton spring musical"): those events are the answer,
    // first, whatever else its words could be read as; no word of it is
    // missing. When a word of it was read otherwise or its events are past
    // the usual window (q.name.strong), the others follow, lower.
    let byDate = false;
    if ([...items, ...unpriced, ...away].some((it) => it.isName)) {
      for (const it of [...items, ...unpriced, ...away]) {
        // (When the topic's reading took every word and none was read as a
        // date, a time or people (not q.name.strong), the topic's verdict
        // stands: "girls basketball" is the school's games first, a clinic
        // of that name after; a library workshop named like the school's
        // ceremony follows the ceremony.)
        const kept = !q.name.strong && (it.topicLower || it.topicAlike === true);
        if (it.isName && !kept) [it.cls, it.cls0, it.meaning, it.alike] = [0, 0, false, it.topicAlike === false ? false : null];
        else if (it.isName) {
          it.cls = Math.max(it.cls, 1);
          if (it.topicAlike === true) it.alike = true;
          [it.isName, it.named, it.namedWhole] = [false, ...it.byTP];
        } else if (q.name.strong && !(q.name.beyond && it.lex && !it.cls && !it.meaning)) down(it);
      }
      // A name whose events are all past the usual window ("farmers
      // market" in May) does not go before the answers that come sooner
      // (a winter farmers market in the new year): all in date order.
      if (q.name.beyond && [...items, ...unpriced, ...away].some((it) => !it.isName && it.lex && !it.cls && !it.meaning)) {
        for (const it of [...items, ...unpriced, ...away]) if (it.isName) it.isName = false;
        byDate = true;
      }
      missing = [];
    }
    // The list ends where relevance ends: word matches far below the best
    // one are dropped. Events added by meaning keep their place.
    // The best of what is shown sets the cut; left-out answers are counted
    // against the best of all.
    const top = (list) => Math.max(0, ...list.map((it) => (it.lex ? it.lex.value : 0)));
    // With who it is for asked, events that say so set the cut: a stated
    // match found in its description is not dropped for a title match in an
    // event that states no ages.
    // (Only the main list's answers, when there are some: an answer that
    // follows never pushes one of them out.)
    // (Each as it stood before the main list was sorted out above: a weaker
    // answer for its words still sets the depth as before.)
    const fitting = q.audience ? items.filter((it) => (it.pre ?? it.cls) === 0 && it.lex) : [];
    // (A look-alike a topic names, the video-game club for "sports", is an
    // answer that follows too.)
    const main = items.filter((it) => (it.pre0 ?? it.cls0) < 2 && it.lex && !it.alike);
    const shown = fitting.length ? top(fitting) : main.length ? top(main) : top(items), all = Math.max(shown, top(unpriced), top(away));
    const keep = (best) => (it) => !it.lex || it.named || it.lex.value >= K.cut * best;
    items = items.filter(keep(shown));
    unpriced = unpriced.filter(keep(all));
    away = away.filter(keep(all));
    // Outside scores with a stand-out: an event found only by its outside
    // score stays when that score is at least extraStandOut deviations above
    // the mean over the events that pass the question's hard parts. Under 20
    // such events, extraFloor decides, as without the option.
    if (X && X.z !== null) {
      const n = passing.length, mean = n ? passing.reduce((a, b) => a + b, 0) / n : 0;
      const sd = n ? Math.sqrt(passing.reduce((a, b) => a + (b - mean) ** 2, 0) / n) : 0;
      const keepIt = (it) => {
        if (!it.deferred) return true;
        if (n < 20 || !(sd > 0)) return it.x >= X.floor;
        const z = (it.x - mean) / sd;
        it.confidence = Math.round(z * 100) / 100;
        return z >= X.z;
      };
      items = items.filter(keepIt);
      unpriced = unpriced.filter(keepIt);
      away = away.filter(keepIt);
    }
    // Look-alikes only step down when there is a school entry to put first,
    // one that answers the whole question itself ("recital at the middle
    // school": a band's recital at the middle school is the answer when the
    // school's own recital does not say where).
    if (!items.some((it) => it.alike === false && !it.cls0 && !it.meaning)) for (const it of items) it.cls = it.cls0;
    // Stated settings before those read from the event's words, when one
    // of them is a full answer (with "outdoor kids events" and no kids'
    // event that states outdoors, a kids' farm morning outdoors by its own
    // title is one).
    if (items.some((it) => it.worded === false && !it.cls && !it.meaning)) for (const it of items) if (it.worded) it.cls = Math.max(it.cls, 1);
    const groups = group(items);
    if (q.next || byDate) groups.sort((a, b) => a.lead.cls - b.lead.cls || a.lead.at - b.lead.at);
    // Answers left out, counted once per repeating event.
    const keys = new Set(groups.map((g) => g.lead.p.key));
    const more = (list) => new Set(list.map((i) => i.p.key).filter((k) => !keys.has(k))).size;
    // (Of the missing words: those some event mentions in passing, and
    // those events on other days or at other times have, for the note.)
    const missingIdx = missing.filter((i) => !seenPassing[i]);
    return { groups, total: groups.length, matched: items.length, leftOut: more(unpriced), leftNear: more(away), when: v.when, missing: missingIdx.map((i) => W.C[i].label), elsewhere: missingIdx.filter((i) => seenElse[i]).map((i) => W.C[i].label), timeCut, notices: !inWin && notices > 0 };
  }
  // An event has the question's word as written: the word, its singular,
  // a longer word that starts with it ("story": "storytime"), a phrase, or
  // a synonym; not only a word that shares its stem ("live": "living").
  function literal(p, W, i) {
    const c = W.C[i], hh = W.hits.get(p), h = hh && hh[i];
    if (!h || h.w < K.floor) return false;
    if (c.parts.length > 1 || c.syn.some((y) => y.w === h.via)) return true;
    const forms = [c.label];
    if (/ies$/.test(c.label)) forms.push(c.label.slice(0, -3) + "y");
    else if (/[^s]s$/.test(c.label)) forms.push(c.label.slice(0, -1));
    const has = (w) => forms.some((f) => str(w).toLowerCase().startsWith(f));
    return ["tt", "to", "tl", "tg"].some((f) => p[f].raw.some(has)) || forms.some((f) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(f)}`, "u").test(str(p.desc).toLowerCase()));
  }
  // Canceled or postponed, from the status or the title ("POSTPONED: ...").
  function statusOf(e) {
    const s = str(e.status) || "scheduled";
    const m = s === "scheduled" && OFF_TITLE.exec(str(e.title));
    return m ? (/post/i.test(m[0]) ? "postponed" : "canceled") : s;
  }
  // A repeating event (same title and place) is shown once, at its next date.
  function group(items) {
    items.sort((a, b) => a.at - b.at);
    const by = new Map();
    for (const it of items) {
      const g = by.get(it.p.key);
      if (g) {
        g.items.push(it);
        g.score = Math.max(g.score, it.score);
      } else by.set(it.p.key, { lead: it, items: [it], score: it.score });
    }
    // A repeating event leads with its first date that is not canceled.
    const off = (it) => statusOf(it.e) !== "scheduled";
    for (const g of by.values()) {
      const live = g.items.find((it) => !off(it));
      if (live && live !== g.items[0]) g.items = [live, ...g.items.filter((it) => it !== live)];
      g.lead = g.items[0];
    }
    // Sooner first among equals: scores are compared in steps of 0.05.
    return [...by.values()].sort((a, b) => a.lead.cls - b.lead.cls || (b.lead.said || 0) - (a.lead.said || 0) || (b.lead.close || 0) - (a.lead.close || 0) || !!b.lead.isName - !!a.lead.isName || (b.lead.status || 0) - (a.lead.status || 0) || !!b.lead.named - !!a.lead.named || a.lead.otherSpelling - b.lead.otherSpelling || Math.round(b.score * K.soon_first) - Math.round(a.score * K.soon_first) || a.lead.at - b.lead.at || str(a.lead.e.title).localeCompare(str(b.lead.e.title)));
  }
  // Notices rather than events: closings, opening hours, school dates.
  const NOTICE = /\b(?:closed|closure|closing early|closes early|will be (?:open|closed)|no school|recess|office hours|holiday hours|opening hours|open from)\b| school$/i;
  // When no setting is stated, the event's own words: its title, place,
  // tags and organizer ("Guided Hike" at a preserve; a talk at the library).
  const OUT_WORDS = /\b(?:outdoors?|outside|hik(?:e|es|ing)|walks?|trails?|parks?|preserves?|sanctuary|gardens?|farms?|nature|lakes?|rivers?|beach(?:es)?|fields?|woods|forest|ponds?|orchards?)\b/i;
  // Rooms of a school ("middle school gym": a place, not who it is for) and
  // words for a kind of room (see strength).
  const SCHOOL_ROOM = /^(?:gym|gyms|gymnasium|auditorium|cafeteria|field|fields|track|pool|library|stage|theater|theatre|lobby|courtyard|parking)$/;
  const ROOM_KIND = /^(?:gym|gyms|gymnasium|gymnasiums|auditorium|auditoriums|cafeteria|rink|rinks|arena|stadium|fieldhouse)$/;
  const IN_WORDS = /\b(?:indoors?|inside|library|gym|gymnasium|hall|room|studio|theater|theatre)\b/i;
  function wordedSetting(p) {
    if (p.worded !== undefined) return p.worded;
    const e = p.ev, text = [e.title, e.location, Array.isArray(e.tags) ? e.tags.join(" , ") : "", e.organizer].map(str).join(" , ");
    const out = OUT_WORDS.test(text), inside = IN_WORDS.test(text);
    return (p.worded = out && !inside ? "outdoors" : inside && !out ? "indoors" : null);
  }
  // A question that asks about notices itself ("is the library open", "holiday hours").
  // (In a title, for a question with words: "Midyear Exams - High School"
  // is not a notice.)
  const NOTICE_TITLE = /\b(?:closed|closure|closing early|closes early|will be (?:open|closed)|no school|recess|office hours|holiday hours|opening hours|open from)\b/i;
  const NOTICE_ASK = / (?:clos(?:ed|es|ing|ings|ure|ures)|hours|open|opening|school|schools|recess) /;
  // Does the event take place as asked? "yes"; "worded" (no setting stated,
  // its title, place or tags say indoors or outdoors); "no" (it says
  // otherwise); "" (it does not say). "mixed" is indoors and outdoors;
  // "hybrid" is in person and online, and says nothing about indoors or
  // outdoors.
  function settingIs(p, want) {
    const s = p.setting;
    if (want === "in-person") return s === "online" ? "no" : "yes";
    if (want === "online") return s === "online" || s === "hybrid" || (s === "unknown" && titleSays(p, "online")) ? "yes" : s === "unknown" ? "" : "no";
    // Hybrid (in person and online at once): the event says so, in its
    // setting or the shared vocabulary's tag; an online-only event is not.
    if (want === "hybrid") return s === "hybrid" || carries(p, "hybrid") === "source" || (s === "unknown" && titleSays(p, "hybrid")) ? "yes" : s === "unknown" ? "" : "no";
    if (want !== "indoors" && want !== "outdoors") return "yes";
    if (s === want || s === "mixed") return "yes";
    if (s === "indoors" || s === "outdoors" || s === "online") return "no";
    const ws = wordedSetting(p);
    return ws === want ? "worded" : ws ? "no" : "";
  }
  // The same for registration: "drop-in" or "required" (to sign up:
  // required, opens soon, a waitlist, closed).
  // Paid ("plays that cost money"): "yes" when the event states a price
  // above zero that is not a donation, or carries the shared vocabulary's
  // tag "paid"; "no" when it says free; "" when it does not say (a
  // suggested donation says neither).
  function paidIs(p) {
    const costStr = str(p.ev.cost);
    const donation = /^\s*(?:suggested |optional )?donations?\b/i.test(costStr);
    if (p.cost.kind === "priced" && p.cost.max > 0 && !donation) return "yes";
    if (p.cost.kind === "free") return "no";
    if (/^\s*(?:paid|ticketed|tickets?\s+required|admission\s+fee|fee\s+required)\b/i.test(costStr) && !donation) return "yes";
    if (carries(p, "paid")) return "yes";
    if (carries(p, "free")) return "no";
    return p.cost.kind === "priced" && !donation ? "no" : "";
  }
  function registrationIs(p, want) {
    const r = str(p.ev.registration), signUp = /^(?:required|opens-soon|waitlist|closed)$/.test(r);
    if (want === "drop-in") return r === "drop-in" || (!signUp && titleSays(p, "drop-in")) ? "yes" : signUp ? "no" : "";
    if (want === "required") return signUp || (r !== "drop-in" && titleSays(p, "sign-up required")) ? "yes" : r === "drop-in" ? "no" : "";
    return r === want ? "yes" : r && r !== "unknown" ? "no" : "";
  }
  // The event's title states a facet of the shared vocabulary plainly
  // ("Drop-In Knitting", "Book Talk (Virtual)"). Without tagwords.js, never.
  function titleSays(p, facet) {
    const T = tagLib(), v = active().tagv;
    if (!T || !v || typeof T.read !== "function") return false;
    if (p.facetv !== v) {
      p.facetv = v;
      p.facets = new Set();
      try {
        for (const m of T.read(str(p.ev.title), "", v)) if (isObj(m) && m.kind === "facet" && !m.negated && !m.other_time && m.list !== "weak") p.facets.add(m.tag);
      } catch {}
    }
    return p.facets.has(facet);
  }
  // Did the event start in the time of day asked, on the day it is in the
  // window? (One that started earlier and runs into it did not.)
  function startsIn(p, day, v) {
    const at = p.s - day * DAY;
    return v.times.some(([x, y]) => at >= x && at < y);
  }
  // Is the event on in the time of day asked, on that day? An event of one
  // sitting: it starts then. One that runs across days, or keeps opening
  // hours (a kind of event one visits, EN.eventKinds, four hours or more:
  // a fair, a market, a festival): it is open then. Across days with an
  // end time two hours or more after its start time, those are its hours
  // each day (a fair Friday to Sunday, 10 to 4, on "Saturday morning");
  // otherwise it is open from its start to its end. An event that needs a sign-up is
  // attended from its start, as one sitting.
  const OPEN_HOURS = 240, DAILY_HOURS = 120;
  function onAt(p, day, v) {
    if (startsIn(p, day, v)) return true;
    // One signs up for it (a camp, a course): attended from its start.
    if (/^(?:required|opens-soon|waitlist|closed)$/.test(str(p.ev.registration))) return false;
    const across = p.d1 > p.d0;
    if (!across && !(p.e - p.s >= OPEN_HOURS && [...p.tt].some((x) => KINDS.has(x)))) return false;
    const t0 = p.s - p.d0 * DAY, t1 = mins(p.ev.end_time);
    let a = p.s - day * DAY, b = p.e - day * DAY;
    // Hours each day are two hours or more ("10 to 4"); a festival from
    // Friday 5 pm to Sunday 6 pm is one span, on all Saturday.
    if (across && !isNaN(t1) && t1 - t0 >= DAILY_HOURS) [a, b] = [t0, t1];
    return v.times.some(([x, y]) => a < y && b > x);
  }
  // How an event has one concept of the question: "strong", "solid" or ""
  // (a stray mention); see attempt().
  function venueWords(tw, names) {
    const inside = tw.map(() => false);
    for (const nw of names)
      for (let i = 0; i < tw.length; i++)
        for (let j = 0; j < nw.length; j++) {
          let k = 0;
          while (i + k < tw.length && j + k < nw.length && tw[i + k] === nw[j + k]) k++;
          if (k >= 2) for (let m = 0; m < k; m++) inside[i + m] = true;
        }
    const every = new Map();
    tw.forEach((w, i) => every.set(w, (every.has(w) ? every.get(w) : true) && inside[i]));
    const out = new Set();
    for (const [w, v] of every) if (v) out.add(stem(w));
    return out;
  }
  function strength(c, h, p, alone) {
    if (!h || h.w < K.floor) return "";
    if (c.match || h.tagged) return "strong";
    if (h.other) return "solid";
    // A tag read from the description: as written there. On a question
    // that is the tag alone ("theater", "dance", "talks"), the event carries
    // it as fully as any, unless its title says it is something else.
    if (h.read) return alone && !titleOtherwise(p) ? "strong" : "solid";
    if (c.place) return p.tl.has(c.key) || p.to.has(c.key) ? "strong" : h.where === "title" || h.where === "tags" || (h.where === "description" && literalIn(p.desc, c, h)) ? "solid" : "";
    // A word of the title that is only its place's name ("... at Read
    // Wildlife Sanctuary" for "wildlife"): weaker than one that says what
    // the event is, unless the question names the place (c.namesPlace:
    // "lakeside games", "who is playing at riverton hall", a place's word).
    if (h.where === "title" && p.venue && p.venue.has(c.key) && !(c.parts && c.parts.length > 1) && !c.namesPlace) return "solid";
    if (h.where === "title" || h.where === "tags") return "strong";
    // (A word for a kind of room, "gym", "auditorium": found in the place,
    // the event is in one; as said, not strongly.)
    if (h.where === "organizer" || h.where === "place") return !(c.kindWord && h.where === "place") ? "strong" : Array.isArray(c.parts) && c.parts.length > 0 && c.parts.every((w) => ROOM_KIND.test(w)) ? "solid" : "";
    // A phrase whole in the description of an event whose title names its
    // last word ("farmers market": a "Winter Market" that is an indoor
    // winter farmers market) is said as fully as in a title.
    if (h.where === "description" && Array.isArray(c.parts) && c.parts.length > 1 && p.tt.has(stem(c.parts[c.parts.length - 1])) && literalIn(p.desc, c, h)) return "strong";
    return h.where === "description" && literalIn(p.desc, c, h) ? "solid" : "";
  }
  // A word written two ways among the events, with and without an accent
  // ("rose" and "rosé"; "Pokémon" and "Pokemon"): both are answers, and the
  // events that write it as asked come first in their list; one that has
  // only the other spelling follows them (c.alt, item.otherSpelling). With
  // one spelling only among the events, either way of writing it finds them
  // alike.
  function accents(C, hits, q) {
    const typed = new Map();
    for (const m of str(q.text).matchAll(TOKEN)) {
      const raw = m[0].normalize("NFC").toLowerCase().replace(/['’]/g, "");
      const k = fold(raw);
      if (!typed.has(k)) typed.set(k, raw);
    }
    const plural = (w) => [w, w + "s", w + "es"];
    C.forEach((c, i) => {
      c.alt = null;
      if (!c.parts || c.parts.length !== 1 || c.tag || c.match) return;
      const w = typed.get(c.parts[0]);
      if (!w) return;
      const forms = plural(w), key = plural(fold(w));
      const exact = new Set(), other = new Set();
      for (const a of hits.values()) {
        if (!a[i]) continue;
        const p = a.p;
        if (!p.headWords) p.headWords = new Set((str(p.ev.title) + " " + (Array.isArray(p.ev.tags) ? p.ev.tags.map(str).join(" ") : "") + " " + str(p.ev.organizer) + " " + str(p.ev.location)).normalize("NFC").toLowerCase().match(/[\p{L}\p{M}]+/gu) || []);
        if (forms.some((f) => p.headWords.has(f))) exact.add(p);
        else if ([...p.headWords].some((x) => x !== w && key.includes(fold(x)))) other.add(p);
      }
      if (exact.size && other.size) c.alt = other;
    });
  }
  // The title says the event is something else: it names a kind of event
  // one goes to (EN.eventKinds: a market, a fair, a party, a parade), and
  // the tag read from its description is only part of it (crafts at a
  // farmers market, dancing at a holiday party). A title that names a
  // subject does not ("Investing 101" is a talk; "Holiday Play" theater).
  function titleOtherwise(p) {
    return [...p.tt].some((x) => KINDS.has(x));
  }
  // The concept as written in a text: the word or phrase (singular or
  // plural), the longer form or the synonym found; not a word that only
  // shares its stem ("bowling": not "bowl").
  function literalIn(text, c, h) {
    const forms = new Set([c.label, str(h.via).toLowerCase()].filter(Boolean));
    for (const f of [...forms]) forms.add(/ies$/.test(f) ? f.slice(0, -3) + "y" : /[^s]s$/.test(f) ? f.slice(0, -1) : f);
    for (const f of forms) if (new RegExp(`(?<![\\p{L}\\p{N}])${esc(f).replace(/ /g, "[\\s-]+")}(?:e?s)?(?![\\p{L}\\p{N}])`, "u").test(text)) return true;
    return false;
  }
  // A word left out ("not sports", "except bars"): as written, singular or
  // plural; its equals in the title, tags, organizer or place ("bars":
  // pubs, breweries); and the events that carry the tag it names.
  const BODY = /^(?:boards?|councils?|committees?|commissions?|trustees)$/;
  const SUB_BODY = /\b(?:(?:sub)?committees?|work(?:ing)? ?sessions?|workshops?|executive sessions?|task ?forces?|retreats?|study sessions?)\b/i;
  const SUB_BODY_WORD = /^(?:(?:sub)?committees?|work|working|workshops?|executive|task|retreats?|study)$/;
  // Words of a street address ("12 Mill Road"): never a place's name.
  const STREET = /^(?:drives?|dr|roads?|rd|streets?|st|avenues?|ave|lanes?|ln|ways?|courts?|ct|boulevards?|blvd|highways?|hwy|routes?|rte|parkways?|pkwy|turnpikes?|tpke|terraces?|circles?)$/;
  function notConcept(w, S) {
    const forms = new Set([w, /ies$/.test(w) ? w.slice(0, -3) + "y" : /[^s]s$/.test(w) ? w.slice(0, -1) : w + "s"]);
    const same = [...(S.syn.get(stem(w)) || []).filter((y) => !y.b && !y.sp).map((y) => y.w), ...((S.together && S.together.get(stem(w))) || [])];
    const re = (list) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...list].map((f) => esc(f).replace(/ /g, "[\\s-]+")).join("|")})(?:e?s)?(?![\\p{L}\\p{N}])`, "u");
    const v = S.tagv, tag = v ? v.topics.find((n) => namesTag(w.split(" "), n)) || null : null;
    return { own: re(forms), same: same.length ? re(same) : null, spelled: (S.syn.get(stem(w)) || []).filter((y) => y.sp).map((y) => y.s), tag };
  }
  function leftOut(p, x) {
    if (x.tag && carries(p, x.tag)) return true;
    if (x.own.test(p.all)) return true;
    if (x.spelled.length && x.spelled.some((s) => ["tt", "to", "tl", "tg"].some((f) => p[f].has(s)))) return true;
    return !!x.same && x.same.test(p.head);
  }
  // A board, council or committee asked ("village board"): the title names
  // another one ("Library Board"), or none at all (an event the village
  // runs is not its board's meeting).
  function otherBody(p, asked, named) {
    // (The title names the body asked in other words, "BOE" for "school
    // board": the same one.)
    if (named) return false;
    const tw = words(str(p.ev.title) + " , " + (Array.isArray(p.ev.tags) ? p.ev.tags.map(str).join(" , ") : ""));
    if (!tw.some((w) => BODY.test(w) || /^(?:meetings?|sessions?|hearings?)$/.test(w))) return true;
    if (asked.some((a) => tw.includes(a))) return false;
    if (tw.some((w, i) => i > 0 && BODY.test(w) && /^\p{L}{2,}$/u.test(tw[i - 1]) && !STOP.has(tw[i - 1]))) return true;
    // A title that names no body ("Board Meeting"): its organizer's ("the
    // library board": the library's; not for "Lakeside board").
    const ow = words(str(p.ev.organizer));
    if (ow.length) return !asked.some((a) => ow.includes(a));
    // A short name of another body ("BOE": the board of education). (Not
    // the body's own word: "Board Meeting" is no short name of one.)
    const S = active();
    return tw.some((w) => !BODY.test(w) && !/^(?:meetings?|sessions?|hearings?)$/.test(w) && (S.syn.get(stem(w)) || []).some((y) => { const ys = str(y.w).split(" "); return ys.length > 1 && ys.some((x) => BODY.test(x)) && !ys.some((x) => asked.includes(x)); }));
  }
  // The first day on which the event falls in the window and the question's
  // days and times of day, or -1.
  function whenDay(p, v) {
    for (const w of v.when) {
      const d = p.untimed ? untimedIn(p, w, v) : timedIn(p, w, v);
      if (d >= 0) return d;
    }
    return -1;
  }
  function untimedIn(p, w, v) {
    if (v.times) return -1;
    for (let d = Math.max(p.d0, w.f), last = Math.min(p.d1, w.t); d <= last; d++) {
      const wd = wday(d);
      if (v.notDays && v.notDays.has(wd)) continue;
      if (v.days && (!v.days.has(wd) || v.dayFrom[wd])) continue;
      return d;
    }
    return -1;
  }
  function timedIn(p, w, v) {
    for (const [s, e] of [[p.s, p.e]]) {
      const a = Math.max(s, w.s), b = Math.min(e, w.e);
      if (a >= b) continue;
      if (!v.days && !v.notDays && !v.times && !v.notTimes) return Math.floor(a / DAY);
      for (let d = Math.floor(a / DAY); d * DAY < b; d++) {
        const wd = wday(d);
        if (v.notDays && v.notDays.has(wd)) continue;
        let lo = Math.max(a, d * DAY);
        const hi = Math.min(b, (d + 1) * DAY);
        if (v.days) {
          if (!v.days.has(wd)) continue;
          if (v.dayFrom[wd]) lo = Math.max(lo, d * DAY + v.dayFrom[wd]);
        }
        if (lo >= hi) continue;
        if (v.notTimes && s >= d * DAY && s < (d + 1) * DAY && v.notTimes.some(([x, y]) => s - d * DAY >= x && s - d * DAY < y)) continue;
        if (!v.times) return d;
        for (const [x, y] of v.times) {
          const ra = Math.max(lo, d * DAY + x), rb = Math.min(hi, d * DAY + y);
          if (ra < rb && ((s >= ra && s < rb) || (s < ra && e - ra >= Math.min(60, rb - ra)))) return d;
        }
      }
    }
    return -1;
  }
  // Short reasons, for people and for checking: the words actually found.
  function why(it, q, W) {
    const out = [];
    if (it.lex)
      it.lex.hits.forEach((h, i) => {
        const c = W.C[i];
        if (h) out.push(`“${c.label}”` + (h.via && h.via !== c.label ? ` (as “${h.via}”)` : "") + " in " + h.where);
      });
    else if (W.C.length) out.push("matched by meaning");
    const p = it.p, e = it.e;
    const g0 = q.audience && Array.isArray(q.audience.groups) ? q.audience.groups[0] : "";
    const whom = Object.hasOwn(EN.groups, g0 || "") ? EN.groups[g0][0] : "that age";
    if (q.audience) out.push(it.fit >= 0.99 ? "for " + whom : !p.range && !p.stated.size && !p.named.size && !wordGroups(p).size ? "ages not stated" : "may suit " + whom);
    // (The facts asked about, "is it free", "do i have to sign up", too.)
    const facts = Array.isArray(q.facts) ? q.facts : [];
    if (q.price || facts.includes("price")) out.push(p.cost.kind === "free" ? "free" : p.cost.kind === "priced" ? str(e.cost) : "price not listed");
    if (q.setting) out.push(it.worded ? q.setting + " (from its title or place)" : p.setting === "unknown" ? "setting not stated" : p.setting);
    if (q.registration || facts.includes("registration")) out.push(str(e.registration) && e.registration !== "unknown" ? "registration: " + e.registration : "registration not stated");
    if (it.little) out.push("for little kids");
    if (e.locality === "nearby") out.push("in a nearby town");
    return out;
  }
  // An event for babies and small children only: its stated ages end at 5
  // or before, or the only groups it names are babies and young children.
  function littleOnly(p) {
    who(p);
    if (p.range) return p.range[1] <= 5;
    const g = p.stated.size ? p.stated : p.named;
    return g.size > 0 && [...g].every((x) => x === "babies" || x === "young");
  }


  // ----------------------------------------------------------------- topics
  // A topic is a subject that needs more than words. Three come with this
  // file (the shipped topics): the school calendar (closings, breaks, "is
  // there school tomorrow") in topics/school-calendar.js, school sports
  // (games, levels, team names) in topics/school-sports.js and civic
  // meetings (boards and councils, agendas) in topics/civic-meetings.js. A
  // site's own topics live in site-topics/ (not in git). A topic file is
  // named after its topic (<name>.js) and calls topic(define): define(core)
  // gets the toolkit (CORE, below) and returns the topic. See
  // docs/search-topics.md.
  //
  // Which topics are on: the site setting search.topics, a list of names
  // (["school-calendar", "school-sports"]); without it the shipped ones
  // (SHIPPED). Any other topic is on only for a site whose list names it;
  // so is a site's own topic of a shipped name, which then replaces the
  // shipped one for that site. A topic that is off is exactly as if it were
  // not loaded: none of its hooks, words, settings, subjects or synonyms
  // count, and it takes no names.
  //
  // A topic may declare (nothing else; all but the hooks is plain data,
  // read once and copied when the topic is added):
  //   name      Required: lower case, letters, digits and hyphens.
  //   order     A number, default 100. Topics run in this order, then by
  //             name; when two answer the same thing (the window, how an
  //             event ranks, the note for nothing found), the later decides.
  //   words     Its word tables, by key (lower case). Known to spelling
  //             corrections and listed in the module's words.
  //   synonyms  Groups of words that mean the same, like search.synonyms.
  //   settings  Its own settings under "search", with their defaults.
  //   subjects  {key: {label, match(p)}}: what a question can be about as a
  //             whole (q.subjects lists the key); match(p) says where an
  //             event has it, {w, where, via}, or null.
  // A word table or a setting the core has is refused, and so are the
  // setting names "topics" and "topic_files". Two topics that are on for a
  // site may not share a word table, a setting or a subject: the one that
  // runs later is off for that site, and problems() says so. A topic of the
  // same name replaces the one added before.
  //
  // Hooks, all optional. `my` is what its compile returned (an object); it
  // keeps its own values on c, x and v under names of its own. A hook that
  // throws, or leaves the reading or the answer in a shape the core cannot
  // use (see readingWrong and answerWrong), counts as if the topic had no
  // such hook for that call: what it changed is put back and the failure is
  // kept in problems(). A reading or a search that fails anyway is done once
  // more with no topic on (without()).
  //   compile(v)          -> my: what it needs from the site's settings v.
  //   clean(name, value)  A site's value for one of its settings, cleaned.
  //                       To refuse a value, return the default; undefined
  //                       means "no opinion": a value of the same kind as
  //                       the default is then used as it is.
  //   prep(p)             Once per event, after the core worked it out (see
  //                       docs/search-topics.md for p): may add to p.
  //   scan(v, list)       Once per events list (list: the events worked out):
  //                       keep on v what it needs from all of them (c.vocab).
  // Reading a question (c: c.T the words, c.parts what is read so far):
  //   first(c, my)        Before anything else reads it: every word is free.
  //   early(c, my)        Before the core's "no ...", prices, dates, people.
  //   dates(c, my)        Among the dates, after "over the holidays".
  //   late(c, my)         After the core: what is left are words. (A word a
  //                       topic leaves but owns gets keep: true: it is never
  //                       ignored as an everyday word.)
  //   about(q, x, my)     -> true when the question is about the topic; adds
  //                       its own fields to the reading q (x: c, parts, words).
  //   reading(q, x, my)   Its answer to the reading: a window, q.note, q.ended.
  //   settle(q, x, my)    Last. x.listed = {end, name, from?}: with no date
  //                       asked, look through what is listed (end, and from
  //                       when given: day numbers).
  // Finding answers (x: q, list, base, go, r, note, fixed; r is always an
  // answer: {groups, total, matched, leftOut, leftNear, when, missing,
  // notices}):
  //   quiet(my)           -> words that never count as telling words.
  //   fit(p, q, my)       -> false (leave the event out), {lower, alike}, or
  //                       undefined (no say). lower: after the sure fits;
  //                       alike: a look-alike from elsewhere, after the
  //                       topic's own entries when there are some.
  //   answer(x, my)       The first answer is found: may replace x.r, set
  //                       x.note, or set x.fixed (kept as it is).
  //   final(x, my)        Last, before the note: may replace x.r.
  //   empty(x, my)        -> the note for an answer with nothing in it, or
  //                       undefined.
  const HOOKS = ["compile", "clean", "prep", "scan", "first", "early", "dates", "late", "about", "reading", "settle", "quiet", "fit", "answer", "final", "empty"];
  const FIELDS = new Set(["name", "order", "words", "synonyms", "settings", "subjects", ...HOOKS]);
  const NAME = /^[a-z][a-z0-9-]*$/;
  // Setting names no topic may take.
  const RESERVED = new Set(["topics", "topic_files"]);
  // The topics on for a site without the list search.topics: those that
  // come with the module, in topics/ (a test keeps this, the folder and the
  // page's script tags in step).
  const SHIPPED = ["school-calendar", "school-sports", "civic-meetings"];
  // The order of the word tables in the module's words: the shipped topics'
  // tables keep the places they had in one table before, so words reads as
  // before. Only the order; any other topic's tables come last.
  const WORD_ORDER = ["weekdays", "months", "numbers", "groups", "allAges", "seniorOf", "otherSchools", "schoolTerms", "sports", "levels", "shortLevels", "genders", "game", "schedule", "whoPlays", "dateWords", "hints", "times", "settings", "free", "cheap", "under", "dropIn", "negate", "filler", "stop", "generic", "grade", "side", "eventKinds", "same", "broader", "narrower", "together", "holidays"];
  // The module's topics (the shipped ones and any added with topic()), in
  // the order they run; a site's own topics (site-topics/), by name.
  const topics = [], siteTopics = new Map(), WORDS = {};
  // In the page, the site's own topic files as they load (siteScripts), and
  // how long the page waits for them at most.
  let siteLoad = null;
  const WAIT = 3000;
  const orderOf = (t) => (Number.isFinite(t.order) ? t.order : 100);
  const byOrder = (a, b) => orderOf(a) - orderOf(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

  // Node (CommonJS): a page that happens to have a global `module` but no
  // require is still a page.
  const NODE = typeof module === "object" && !!module && !!module.exports && typeof require === "function";
  const messageOf = (error) => {
    try {
      return str(error instanceof Error || isObj(error) ? error.message : error) || "failed";
    } catch {
      return "failed";
    }
  };
  // What went wrong in topics, for the site's owner: each different failure
  // once, with how often it happened (at most 50). reportProblems(fn) hands
  // each one over once (the server prints them).
  const PROBLEMS = [];
  let reporter = null, reported = 0, busy = 0;
  function problem(t, hook, error) {
    const name = isObj(t) && typeof t.name === "string" ? t.name : str(t) || "(a topic)";
    const message = messageOf(error).slice(0, 300);
    const found = PROBLEMS.find((x) => x.topic === name && x.hook === hook && x.message === message);
    if (found) found.count++;
    else if (PROBLEMS.length < 50) {
      PROBLEMS.push({ topic: name, hook, message, count: 1 });
      // In the page, a topic that could not be loaded is said once.
      if ((hook === "load" || hook === "site") && !NODE && typeof console === "object") console.warn(`CalendarSearch: topic ${name}: ${message}`);
    }
    if (!busy) tell();
  }
  // Hands the problems not handed over yet to the reporter. During a
  // reading or a search this waits for its end, so a try that is undone is
  // never reported.
  function tell() {
    reported = Math.min(reported, PROBLEMS.length);
    while (reporter && reported < PROBLEMS.length) {
      const p = PROBLEMS[reported++];
      try {
        reporter({ ...p });
      } catch {
        // (the reporter's own failure)
      }
    }
  }
  function guarded(fn) {
    busy++;
    try {
      return fn();
    } finally {
      if (!--busy) tell();
    }
  }
  // What problems() holds now; calling it forgets what was added since (a
  // try that is undone).
  function keepProblems() {
    const n = PROBLEMS.length, counts = PROBLEMS.map((x) => x.count);
    return () => {
      PROBLEMS.length = n;
      counts.forEach((c, i) => (PROBLEMS[i].count = c));
    };
  }
  // A snapshot of objects (their own properties) and arrays (their items);
  // calling it puts them back.
  function snap(...things) {
    const kept = things.filter((o) => o && typeof o === "object").map((o) => [o, Array.isArray(o) ? [...o] : { ...o }]);
    return () => {
      for (const [o, was] of kept)
        if (Array.isArray(o)) o.splice(0, o.length, ...was);
        else {
          for (const k of Object.keys(o)) if (!Object.hasOwn(was, k)) delete o[k];
          Object.assign(o, was);
        }
    };
  }
  // Calls one hook of one topic, or a topic's match(); one that throws
  // counts as if the topic had no such hook for that call: undo() puts back
  // what it changed.
  function safe(t, name, args, undo) {
    try {
      return t[name](...args);
    } catch (error) {
      if (undo) undo();
      problem(t, name, error);
      return undefined;
    }
  }
  // What each hook is handed, to put back when it fails: the reading, what
  // the reading is made of (x.c: c.T, c.parts), the answer and what it is
  // found from. (c.S, c.vocab and my are shared: a hook only reads them.)
  const inner = (o) => (isObj(o) ? Object.values(o).filter((v) => v && typeof v === "object" && !(v instanceof Map) && !(v instanceof Set)) : []);
  const items = (a) => (Array.isArray(a) ? a : []);
  const readingUndo = (c) => snap(c, c.T, ...items(c.T), c.parts, ...items(c.parts));
  const aboutUndo = (q, x) => snap(q, ...inner(q), ...inner(q.exclude), ...inner(q.audience), ...items(q.when), x, ...inner(x), ...items(x.parts), ...(isObj(x.c) ? [x.c.T, ...items(x.c.T), x.c.parts, ...items(x.c.parts)] : []));
  const answerUndo = (x) => snap(x, x.r, isObj(x.r) ? x.r.groups : null, x.base, isObj(x.base) ? x.base.when : null, x.list, x.q, ...inner(x.q), ...inner(isObj(x.q) ? x.q.exclude : null));
  const UNDO = { first: readingUndo, early: readingUndo, dates: readingUndo, late: readingUndo, about: aboutUndo, reading: aboutUndo, settle: aboutUndo, answer: answerUndo, final: answerUndo };

  // --- What the core reads after a hook, checked: lists stay lists,
  // objects stay objects, words stay text, numbers stay numbers. Each
  // returns "" or what is wrong.
  const fin = Number.isFinite, text = (v) => typeof v === "string", bool = (v) => typeof v === "boolean";
  const none = (v) => v === null || v === undefined;
  const every = (a, ok) => Array.isArray(a) && a.every(ok);
  const isTok = (t) => isObj(t) && text(t.t) && fin(t.s) && fin(t.e) && fin(t.w);
  const isWin = (w) => isObj(w) && fin(w.from) && fin(w.to) && fin(w.s) && fin(w.e);
  const isDays = (a) => every(a, (d) => Number.isInteger(d) && d >= 0 && d <= 6);
  const isWhen = (w) => isObj(w) && text(w.from) && text(w.to) && text(w.start) && text(w.end) && (none(w.label) || text(w.label));
  const isTimes = (a) => every(a, (t) => isObj(t) && text(t.from) && text(t.to));
  // A part of a reading (c.parts): what assemble() reads of its kind.
  function partWrong(p, S) {
    if (!isObj(p)) return "a part that is not an object";
    const k = p.kind;
    if (!k && !p.asWords && !p.soft) return "";
    if (k && !text(k)) return "a part whose kind is not text";
    const say = (m) => `a "${k || "words"}" part ${m}`;
    const time = (n) => !n || Object.hasOwn(S.times, n);
    if (!every(p.toks, isTok) || !p.toks.length) return say("without its words (toks)");
    if ((p.soft || k === "when") && !isWin(p.win)) return say("without a window (win)");
    if ((k === "when" || k === "weekdays") && !time(p.time)) return say("with an unknown time of day");
    if (k === "subject" && !text(p.value)) return say("without a value");
    if (k === "tag" && !text(p.tag)) return say("without a tag");
    if (k === "weekdays" && !isDays(p.days)) return say("without weekdays (days)");
    if (k === "time" && !(p.range ? every(p.range, fin) && p.range.length === 2 : p.time && time(p.time))) return say("without a time");
    if (k === "audience" && !(every(p.groups, text) && Array.isArray(p.ages))) return say("without groups and ages");
    // (A price part is a top price, or paid: "that cost money", the shared
    // vocabulary's paid.)
    if (k === "price" && !fin(p.max) && p.paid !== true) return say("without a price (max)");
    if ((k === "setting" || k === "registration") && !text(p.value)) return say("without a value");
    if (k === "exclude") {
      const w = p.what;
      if (w === "weekday" ? !isDays(p.days) : w === "setting" ? !text(p.value) : w === "time" ? !(p.time && time(p.time)) : w !== "children" && w !== "adults-only" && !text(p.word)) return say("that does not say what it leaves out");
    }
    return "";
  }
  // What a question is read into so far (c), after first, early, dates, late.
  function cWrong(c, S) {
    if (c.S !== S || !text(c.text) || !fin(c.today) || !fin(c.nowAbs) || !Array.isArray(c.corrections)) return "c.S, c.text, c.today, c.nowAbs or c.corrections changed";
    if (!every(c.T, isTok)) return "a word in c.T that is not {t, s, e, w}";
    if (!Array.isArray(c.parts)) return "c.parts not a list";
    for (const p of c.parts) {
      const w = partWrong(p, S);
      if (w) return "in c.parts " + w;
    }
    return "";
  }
  // The reading's own fields (a topic's are its own): those always there,
  // then those that may be null.
  const Q = {
    text, now: text, timezone: text, today: text, label: text, topic: text, dated: bool, default_window: bool, any: bool, to_do: bool,
    when: (v) => every(v, isWhen), words: (v) => every(v, text), subjects: (v) => every(v, text), boost: (v) => every(v, text),
    corrections: Array.isArray, chips: (v) => every(v, isObj), settings: isObj, status: (v) => v === undefined || v === "open" || v === "closed",
    exclude: (v) => isObj(v) && (none(v.audience) || text(v.audience)) && (none(v.weekdays) || isDays(v.weekdays)) && (none(v.settings) || every(v.settings, text)) && (none(v.times) || isTimes(v.times)) && (none(v.words) || every(v.words, text)) && (none(v.places) || every(v.places, text)),
  };
  const Q_OR_NULL = {
    weekdays: isDays, day_starts: isObj, times: isTimes, setting: text, registration: text, note: text, ended: bool, next: bool, alternative: isObj,
    tags: (v) => every(v, (t) => isObj(t) && text(t.tag) && every(t.words, text)),
    title_phrases: (v) => every(v, (t) => isObj(t) && every(t.words, text) && t.words.length > 0 && (t.groups === undefined || every(t.groups, text))),
    name: (v) => isObj(v) && every(v.words, text) && v.words.length > 1,
    audience: (a) => isObj(a) && every(a.groups, text) && Array.isArray(a.ages) && (none(a.words) || every(a.words, text)) && (none(a.range) || Array.isArray(a.range)),
    price: (p) => isObj(p) && (fin(p.max) || (p.paid === true && none(p.max))),
    facts: (v) => every(v, (x) => x === "price" || x === "registration"),
    ignored: (v) => every(v, text),
  };
  // After about, reading and settle: the reading, x, the parts and c.
  function readingWrong(q, x, parts, c, S) {
    if (!isObj(q)) return "the reading not an object";
    for (const [k, ok] of Object.entries(Q)) if (!ok(q[k])) return `q.${k} in a wrong shape`;
    for (const [k, ok] of Object.entries(Q_OR_NULL)) if (!none(q[k]) && !ok(q[k])) return `q.${k} in a wrong shape`;
    if (x && x.listed && !(isObj(x.listed) && (none(x.listed.end) || typeof x.listed.end === "number") && (none(x.listed.from) || typeof x.listed.from === "number") && text(x.listed.name))) return "x.listed that is not {from, end, name}";
    if (x && !none(x.label) && !text(x.label)) return "x.label that is not text";
    for (const p of items(parts)) {
      const w = partWrong(p, S);
      if (w) return "in x.parts " + w;
    }
    return c ? cWrong(c, S) : "";
  }
  // After answer and final: the answer, what it is found from (base) and
  // the reading (when it was right before).
  const isWins = (a) => every(a, (w) => isObj(w) && fin(w.f) && fin(w.t) && fin(w.s) && fin(w.e));
  const isItem = (i) => isObj(i) && isObj(i.e) && fin(i.day);
  const isAnswer = (r) => isObj(r) && Array.isArray(r.missing) && isWins(r.when) && every(r.groups, (g) => isObj(g) && isItem(g.lead) && every(g.items, isItem));
  function answerWrong(x, base, q, S) {
    if (!isAnswer(x.r)) return "x.r that is not an answer: {groups, total, matched, leftOut, leftNear, when, missing}";
    const pairs = (a) => none(a) || every(a, (r) => every(r, fin));
    if (!isWins(base.when) || !pairs(base.times) || !pairs(base.notTimes) || !isObj(base.dayFrom) || !(none(base.days) || base.days instanceof Set) || !(none(base.notDays) || base.notDays instanceof Set)) return "x.base in a wrong shape";
    return q ? readingWrong(q, null, null, null, S) : "";
  }
  // Calls one hook of one topic and checks what it left (check(): "" or
  // what is wrong). A hook that throws or leaves something wrong counts as
  // if the topic had no such hook for that call: what it changed is put
  // back and problems() says why.
  function call(t, name, args, my, check) {
    const undo = UNDO[name] ? UNDO[name](...args) : null;
    let out;
    try {
      out = t[name](...args, my);
    } catch (error) {
      if (undo) undo();
      problem(t, name, error);
      return undefined;
    }
    let wrong;
    try {
      wrong = check ? check() : "";
    } catch (error) {
      wrong = "something that cannot be read (" + messageOf(error) + ")";
    }
    if (!wrong) return out;
    if (undo) undo();
    problem(t, name, `left ${wrong}; what it changed was put back`);
    return undefined;
  }
  // Calls one hook of every topic that is on, in order.
  function hook(S, name, args, check) {
    for (const [t, my] of S.on) if (typeof t[name] === "function") call(t, name, args, my, check);
  }

  // --- Adding topics.
  // Plain data (text, finite numbers, true or false, null, lists and plain
  // objects), copied; anything else (a function, a BigInt, a loop, a class)
  // is refused, with what says where.
  const refuse = (m) => Object.assign(new TypeError(m), { refused: true });
  const isPlainObj = (v) => isObj(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v));
  function plain(v, what, depth = 0) {
    if (v === null || typeof v === "string" || typeof v === "boolean") return v;
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (Array.isArray(v) && depth < 20) return Array.from(v, (x) => plain(x, what, depth + 1));
    if (isPlainObj(v) && depth < 20) {
      const out = {};
      for (const [k, x] of Object.entries(v)) {
        if (k === "__proto__") throw refuse(`${what} has the key "__proto__"`);
        out[k] = plain(x, what, depth + 1);
      }
      return out;
    }
    throw refuse(`${what} must be plain data (text, numbers, true or false, lists, objects)`);
  }
  const isPlain = (v) => {
    try {
      plain(v, "");
      return true;
    } catch {
      return false;
    }
  };
  // A topic as the module keeps it: define(core) is called (a topic object
  // is taken as it is), then everything it declares is read once, checked
  // and copied; its hooks are kept as they are. Returns {t} or {name, hook,
  // why}. Nothing is changed here.
  function declared(define) {
    let d, name = "(a topic)";
    try {
      d = typeof define === "function" ? define(CORE) : define;
    } catch (error) {
      return { name, hook: "define", why: "define(core) failed: " + messageOf(error) };
    }
    const no = (m) => ({ name, hook: "topic", why: name === "(a topic)" ? m : `topic "${name}": ${m}` });
    try {
      if (!isObj(d)) return no("a topic is an object; define(core) returned something else");
      const got = {};
      for (const k of Object.keys(d)) got[k] = d[k];
      if (typeof got.name !== "string" || !NAME.test(got.name)) return { ...no("a topic needs a lower-case name (letters, digits and hyphens)"), name: typeof got.name === "string" && got.name ? got.name.slice(0, 60) : name };
      name = got.name;
      for (const k of Object.keys(got)) if (!FIELDS.has(k)) return no(`"${k}" is not something a topic can have (see docs/search-topics.md)`);
      for (const h of HOOKS) if (got[h] !== undefined && typeof got[h] !== "function") return no(`${h} must be a function`);
      if (got.order !== undefined && !Number.isFinite(got.order)) return no("order must be a number");
      for (const f of ["words", "settings", "subjects"]) if (got[f] !== undefined && !isPlainObj(got[f])) return no(`${f} must be an object`);
      const t = { name, order: got.order === undefined ? 100 : got.order, words: {}, synonyms: [], settings: {}, subjects: {} };
      const named = (k) => {
        if (k === "__proto__") throw refuse('"__proto__" is not a name a topic can use');
        return k;
      };
      for (const [k, w] of Object.entries(got.words || {})) {
        if (Object.hasOwn(EN, named(k))) return no(`the word table "${k}" is taken`);
        t.words[k] = plain(w, `the word table "${k}"`);
      }
      if (got.synonyms !== undefined) {
        const s = plain(got.synonyms, "synonyms");
        if (!every(s, (g) => every(g, text))) return no("synonyms must be a list of word groups");
        t.synonyms = s;
      }
      for (const [k, dv] of Object.entries(got.settings || {})) {
        if (RESERVED.has(named(k)) || Object.hasOwn(CORE_DEFAULTS, k)) return no(`the setting "${k}" is taken`);
        if (dv === undefined) return no(`the default of "${k}" must be plain data (text, numbers, lists, objects)`);
        t.settings[k] = plain(dv, `the default of "${k}"`);
      }
      for (const [k, s] of Object.entries(got.subjects || {})) {
        const label = isObj(s) ? s.label : undefined, match = isObj(s) ? s.match : undefined;
        if (typeof match !== "function") return no(`subject "${named(k)}" needs a match(p) function`);
        if (label !== undefined && !text(label)) return no(`subject "${k}": its label must be text`);
        t.subjects[k] = { label: label === undefined ? k : label, match };
      }
      for (const h of HOOKS) if (got[h]) t[h] = got[h];
      return { t };
    } catch (error) {
      return no(error && error.refused ? error.message : "could not be read: " + messageOf(error));
    }
  }
  // Puts a topic in: one of the module's (in place of one of the same name)
  // or a site's own. Everything worked out before is forgotten.
  function put(t, site) {
    if (site) siteTopics.set(t.name, t);
    else {
      const old = topics.findIndex((x) => x.name === t.name);
      if (old >= 0) topics.splice(old, 1, t);
      else topics.push(t);
      topics.sort(byOrder);
    }
    refresh();
  }
  // Adds a topic (see above) and returns the module. A topic that cannot be
  // added changes nothing: the error says why, and problems() keeps it. (In
  // the page, once the site's own topic files load, a topic of a name in
  // search.topic_files is the site's own.)
  function topic(define) {
    const got = declared(define), name = got.t ? got.t.name : got.name;
    let why = got.why, hook = got.hook, site = false;
    if (got.t && !NODE && siteLoad && siteLoad.started) {
      if (siteLoad.names.has(name)) site = true;
      else if (!siteLoad.settled) [why, hook] = [`topic "${name}": while the site's topic files load, only the topics they are named after are added`, "site"];
    }
    if (why) {
      problem(name, hook, why);
      throw new TypeError("CalendarSearch.topic: " + why);
    }
    put(got.t, site);
    if (site) siteLoad.arrived(name);
    return api;
  }
  // Adds the topic a file defines (site: a site's own); the file is named
  // after the topic. Returns "" or what went wrong.
  function fromFile(define, name, site) {
    if (typeof define !== "function") return "not a topic: the file must define a topic (see docs/search-topics.md)";
    const got = declared(define);
    if (!got.t) return got.why;
    if (got.t.name !== name) return `the file ${name}.js must define the topic "${name}"`;
    put(got.t, site);
    return "";
  }

  // --- Which topics are on.
  // The list search.topics in a site's settings, or null.
  const listIn = (raw) => (isObj(raw) && Array.isArray(raw.topics) ? raw.topics.filter((n) => typeof n === "string") : null);
  // The topics on for a list (null: the shipped ones), in the order they
  // run. A listed name is the site's own topic of that name when one is
  // loaded, else the module's. Of two that share a word table, a setting or
  // a subject, the later is off (problems() says so).
  let onMemo = new Map();
  function onFor(list) {
    const key = list ? JSON.stringify(list) : "";
    let on = onMemo.get(key);
    if (on) return on;
    const pick = (list ? [...new Set(list)] : SHIPPED).map((n) => (list && siteTopics.get(n)) || topics.find((t) => t.name === n)).filter(Boolean).sort(byOrder);
    const taken = new Map();
    on = [];
    for (const t of pick) {
      const names = [["word table", t.words], ["setting", t.settings], ["subject", t.subjects]].flatMap(([what, o]) => Object.keys(o).map((k) => `the ${what} "${k}"`));
      const clash = names.find((n) => taken.has(n));
      if (clash) {
        problem(t, "topics", `off where ${taken.get(clash).name} is on: both have ${clash}`);
        continue;
      }
      for (const n of names) taken.set(n, t);
      on.push(t);
    }
    onMemo.set(key, on);
    return on;
  }
  // The defaults with those of the given topics, in SETTING_ORDER.
  let defaultsMemo = new WeakMap();
  function defaultsOf(on) {
    let D = defaultsMemo.get(on);
    if (D) return D;
    const all = { ...CORE_DEFAULTS };
    for (const t of on) Object.assign(all, t.settings);
    const last = SETTING_ORDER.indexOf("scoring") - 0.5, rank = (k) => (SETTING_ORDER.includes(k) ? SETTING_ORDER.indexOf(k) : last);
    D = {};
    for (const k of Object.keys(all).sort((a, b) => rank(a) - rank(b))) D[k] = all[k];
    defaultsMemo.set(on, D);
    return D;
  }
  // The word tables with those of the given topics, in WORD_ORDER.
  function wordsOf(list) {
    const all = { ...EN };
    for (const t of list) Object.assign(all, t.words);
    const out = {};
    for (const k of WORD_ORDER) if (Object.hasOwn(all, k)) out[k] = all[k];
    for (const k of Object.keys(all)) if (!Object.hasOwn(out, k)) out[k] = all[k];
    return out;
  }
  const copy = (v) => JSON.parse(JSON.stringify(v));
  // The word tables and the defaults in effect for a site's search settings
  // (the topics on), as copies.
  const wordsFor = (raw) => copy(wordsOf(onFor(listIn(raw))));
  const defaultsFor = (raw) => copy(defaultsOf(onFor(listIn(raw))));
  // Lays out DEFAULTS and words again (copies: changing them changes
  // nothing), and forgets what was worked out before (settings, events).
  function refresh() {
    onMemo = new Map();
    defaultsMemo = new WeakMap();
    settingsCache = new WeakMap();
    compiled = new WeakMap();
    states = new Map();
    allOn = null;
    const on = onFor(null);
    for (const k of Object.keys(DEFAULTS)) delete DEFAULTS[k];
    Object.assign(DEFAULTS, copy(defaultsOf(on)));
    for (const k of Object.keys(WORDS)) delete WORDS[k];
    Object.assign(WORDS, copy(wordsOf(on)));
  }
  // The toolkit a topic gets: the module's own word tables and helpers.
  // Days are whole numbers (days since 1970-01-01), moments minutes since
  // then, both on the site's wall clock. See docs/search-topics.md. The
  // tables are read-only (frozen).
  const freeze = (o) => {
    if (o && typeof o === "object" && !Object.isFrozen(o)) {
      Object.freeze(o);
      for (const v of Object.values(o)) freeze(v);
    }
    return o;
  };
  const CORE = Object.freeze({
    EN: freeze(EN), STOP, DAY, MON_SHORT: freeze(MON_SHORT), WD, MON_RE,
    str, isObj, cap, esc, phrase, tokenize, stem, wordsIn: words, mins,
    dayNum, dateOf, ymd, wday, fmt, span, stamp, holidayRule, monOf, wall,
    R, win, when, prep, statusOf,
    // A problem for the site's owner, kept under the topic's name (as a
    // failing hook's is): what a topic had to set aside.
    report: (name, message) => problem(str(name) || "(a topic)", "note", str(message)),
  });

  const api = {
    read, run, inWindow, settings, isFree, textOf, stem, vocabulary, holidayRule, tokenize, DEFAULTS, words: WORDS,
    topic,
    // The module's topics (the shipped ones and any added with topic()), in
    // the order they run. A site's own topics are not among them.
    topics: () => topics.map((t) => t.name),
    // The topics on for a site's search settings, in the order they run.
    topicsFor: (raw) => onFor(listIn(raw)).map((t) => t.name),
    // The setting a topic has -> that topic's name (any topic loaded, on or
    // off); else null.
    ownerOf: (setting) => {
      const t = [...topics, ...siteTopics.values()].find((x) => Object.hasOwn(x.settings, setting));
      return t ? t.name : null;
    },
    wordsFor,
    defaultsFor,
    problems: () => PROBLEMS.map((x) => ({ ...x })),
    // fn(problem) once for each problem: those kept so far, then each new
    // one (the server prints them). fn null stops it.
    reportProblems: (fn) => {
      reporter = typeof fn === "function" ? fn : null;
      tell();
    },
    ready: typeof Promise === "function" ? Promise.resolve() : null,
  };
  refresh();
  if (NODE) {
    module.exports = api;
    if (typeof __dirname === "string") {
      const fs = require("node:fs"), path = require("node:path");
      try {
        nodeTags = require(path.join(__dirname, "tagwords.js"));
      } catch {
        nodeTags = null;
      }
      refresh();
      const named = (f) => /^[a-z][a-z0-9-]*\.js$/.test(f);
      // The shipped topics (topics/) come with the module, in name order, as
      // the page's script tags load them. Dotfiles and other files are not
      // topics.
      let files = null;
      try {
        files = fs.readdirSync(path.join(__dirname, "topics")).filter(named).sort();
      } catch (error) {
        problem("(topics)", "load", `no topics folder (${path.join(__dirname, "topics")}): ${error.code || error.message}`);
      }
      for (const f of files || []) {
        const name = f.slice(0, -3);
        let define, why;
        try {
          define = require(path.join(__dirname, "topics", f));
        } catch (error) {
          why = "could not load: " + messageOf(error);
        }
        why = why || fromFile(define, name, false);
        if (why) problem(name, "load", why);
      }
      // A site's own topics (site-topics/<name>.js, not in git), for the
      // names given: on for a site whose list names them; one of a shipped
      // topic's name is used in its place there. Returns the files the page
      // must load too and what went wrong ([{name, message}]). A name with
      // no file there is left to the caller.
      const fromSite = new Map();
      api.loadSiteTopics = (names) => {
        const out = { files: [], problems: [] };
        for (const name of Array.isArray(names) ? names : []) {
          if (typeof name !== "string" || !NAME.test(name)) continue;
          const file = path.join(__dirname, "site-topics", name + ".js");
          if (!fs.existsSync(file)) continue;
          let define, why;
          try {
            define = require(file);
          } catch (error) {
            why = "could not load: " + messageOf(error);
          }
          if (!why && fromSite.get(name) !== define) why = fromFile(define, name, true);
          if (why) {
            problem(name, "site", why);
            out.problems.push({ name, message: `site-topics/${name}.js: ${why}` });
          } else {
            fromSite.set(name, define);
            out.files.push(`site-topics/${name}.js`);
          }
        }
        return out;
      };
    }
  } else {
    root.CalendarSearch = api;
    // Topic scripts that ran before this file (the page has them in the wrong
    // order): added now, and said in problems().
    const early = root.CalendarSearchTopics;
    if (Array.isArray(early))
      for (const define of early.splice(0)) {
        const got = declared(define);
        if (!got.t) {
          problem(got.name, "load", got.why);
          continue;
        }
        problem(got.t.name, "load", "its script ran before search.js; it was added late");
        put(got.t, false);
      }
    api.ready = siteScripts(root);
  }

  // In the page: the site's own topics (search.topic_files, from the
  // server), loaded once the page's own scripts have run (a site's topic of
  // a shipped name is then not taken for the shipped one). ready settles
  // when each file is in or has failed, and after WAIT at most: the page
  // never waits longer for them. Each that fails, or does not add the topic
  // it is named after, is said in problems(); one that comes in later is on
  // from then.
  function siteScripts(root) {
    const doc = root.document, site = root.CALENDAR_SITE;
    const files = isObj(site) && isObj(site.search) && Array.isArray(site.search.topic_files) ? site.search.topic_files.filter((f) => typeof f === "string" && /^site-topics\/[a-z][a-z0-9-]*\.js$/.test(f)) : [];
    if (!files.length || !isObj(doc) || typeof doc.createElement !== "function") return Promise.resolve();
    const me = isObj(doc.currentScript) && typeof doc.currentScript.src === "string" ? doc.currentScript.src : "";
    const nameOf = (f) => f.slice(12, -3);
    const done = new Set(), late = new Set(), errors = new Map(), srcs = new Map();
    const L = (siteLoad = {
      names: new Set(files.map(nameOf)),
      started: false,
      settled: false,
      got: new Set(),
      arrived(name) {
        L.got.add(name);
        if (late.delete(name)) problem(name, "site", `came in after ${WAIT / 1000} s; on from now`);
      },
    });
    const finish = (name, why) => {
      if (done.has(name)) return;
      done.add(name);
      if (why) problem(name, "site", why);
    };
    // A script that throws (or does not parse) still loads; the page says
    // the error to window first.
    const onError = (ev) => {
      if (ev && srcs.has(ev.filename)) errors.set(srcs.get(ev.filename), str(ev.message) || "an error");
    };
    const start = () => {
      if (L.started) return L.ready;
      L.started = true;
      if (typeof root.addEventListener === "function") root.addEventListener("error", onError);
      const each = files.map(
        (f) =>
          new Promise((resolve) => {
            const name = nameOf(f), s = doc.createElement("script");
            s.src = urlOf(me, f);
            srcs.set(s.src, name);
            s.onload = () => {
              finish(name, L.got.has(name) ? "" : errors.has(name) ? `its script failed: ${errors.get(name)}` : `its script ran but did not add the topic "${name}"`);
              resolve();
            };
            s.onerror = () => {
              finish(name, "could not load " + s.src);
              resolve();
            };
            (doc.head || doc.documentElement).appendChild(s);
          }),
      );
      let timer = null;
      const limit = new Promise((resolve) => {
        if (typeof setTimeout === "function") timer = setTimeout(resolve, WAIT);
      });
      return (L.ready = Promise.race([Promise.all(each), limit]).then(() => {
        if (timer !== null && typeof clearTimeout === "function") clearTimeout(timer);
        L.settled = true;
        if (typeof root.removeEventListener === "function") root.removeEventListener("error", onError);
        for (const f of files)
          if (!done.has(nameOf(f))) {
            late.add(nameOf(f));
            finish(nameOf(f), `did not load within ${WAIT / 1000} s (${urlOf(me, f)}); the search runs without it`);
          }
      }));
    };
    if (doc.readyState === "complete") return new Promise((done) => setTimeout(() => start().then(done), 0));
    return new Promise((done) => {
      const go = () => start().then(done);
      doc.addEventListener("DOMContentLoaded", go, { once: true });
      root.addEventListener && root.addEventListener("load", go, { once: true });
    });
  }
  // A site topic file's address: next to search.js, whose own address may
  // have a query or a hash (dropped).
  function urlOf(me, f) {
    if (!me) return "/calendar/assets/" + f;
    try {
      return new URL(f, me).href;
    } catch {
      return me.replace(/[?#].*$/s, "").replace(/[^/]*$/, "") + f;
    }
  }
})(typeof globalThis === "object" ? globalThis : this);
