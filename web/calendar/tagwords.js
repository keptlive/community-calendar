/* Calendar tag words: one vocabulary of tags for events and for questions.
 *
 * The same file runs in the page (a plain script: it sets the global
 * `CalendarTags`) and on the server (a Node module: require it). It has no
 * dependencies. docs/descriptions.md ("Tags and the shared vocabulary")
 * describes the format and how a site adds words.
 *
 *   CalendarTags.compile(siteTags)            the vocabulary in force
 *   CalendarTags.tagsOfText(title, text, v)   tags an event's own words give
 *   CalendarTags.tagsOfQuestion(question, v)  tags a question names, with
 *                                             the words and their offsets
 *
 * Two kinds of tag:
 *   topic  what an event is about: music, film, food ... An event's topics
 *          are added to its `tags`.
 *   facet  how one takes part: online, outdoors, indoors, free, drop-in,
 *          sign-up required. On an event these are fields (setting, cost,
 *          registration), decided by the server from these words plus
 *          checks on prices, places and conditions (server/calendar/facts.js).
 *
 * Each tag lists words or phrases:
 *   title  give the tag in an event's title (and name it in a question)
 *   text   give it in the title or the description; for a topic, phrases
 *          strong enough to say what the event is ("live music", not
 *          "music"); for a facet, plain statements ("admission is free")
 *   alone  give it when they stand alone: "(Virtual)", "Free!", "Cost: free",
 *          "Movie Night – FREE"
 *   lead   (facets) give it at the start of a sentence: "Register at ..."
 *   weak   (facets) count on the server only when nothing in the text says
 *          otherwise (a place to attend, a talk held in a room)
 *   ask    name it only in a question: the words people type ("virtual",
 *          "from home", "no sign up")
 *   not    phrases in which none of the above counts ("free parking",
 *          "martial arts", "register online")
 *   before words just before a match that cancel it ("other free programs")
 *   after  words just after a match that cancel it ("free for members")
 *
 * Phrase syntax: words separated by spaces; "(a|b|c)" one of several
 * words; "(a|b)?" optional. Case is ignored, except for a phrase written in
 * capitals with two or more letters (STEM, ESL, DJ). Accents and
 * apostrophes are ignored ("reunion" finds "reunión", "farmers market"
 * finds "farmers' market"). A space in a phrase also matches a hyphen,
 * comma, "&" or "/" in the text; a hyphen in a phrase matches a hyphen or no
 * space ("stand-up" finds "stand-up" and "standup", not "stand up"). The
 * last word also matches its plural ("concert" finds "concerts"). A word
 * glued by a hyphen to the word before or after it is part of that word and
 * never matches on its own ("alcohol-free", "play-based", "fair-weather").
 */
(function (root, make) {
  "use strict";
  const api = make();
  // Node: a module. A page: the global CalendarTags (also on a page where
  // some other script defined a global `module`).
  if (typeof module === "object" && module && module.exports && typeof require === "function") module.exports = api;
  else root.CalendarTags = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";

  // The start of a description says what the event is; the end often lists
  // other programs. Topics read this much of it; facets read TEXT_READ.
  const DESCRIPTION_READ = 800;
  const TEXT_READ = 4000;
  const MAX_TAGS = 12;

  const EVENT =
    "event|program|programme|class|classes|workshop|meeting|talk|lecture|session|storytime|story time|book club|discussion|presentation|tour|concert|performance|gathering|meetup|seminar|series|trivia|game night|author talk|open house|info session|information session|book talk|chat|support group|course|yoga|club|group|conference|movie|film|screening";
  // Street names: "Park Street", "Church Rd" are an address, not a place.
  const STREET =
    "street|st|road|rd|avenue|ave|lane|ln|drive|dr|place|pl|way|court|ct|boulevard|blvd|terrace|ter|parkway|pkwy|circle|cir|row|square|sq|plaza|extension|ext|hill|heights|ridge|crossing|turnpike|tpke|highway|hwy|route|rte";
  const ONLINE_WAYS =
    "online|virtually|on zoom|via zoom|over zoom|by zoom|on google meet|via google meet|on microsoft teams|via microsoft teams|on teams|via teams|on webex|via webex";

  const VOCABULARY = {
    // ---------------------------------------------------------------- facets
    online: {
      kind: "facet",
      field: "setting",
      value: "online",
      // The first word of a title: "Virtual Genealogy Club", "Online Book Swap".
      start: ["virtual", "online"],
      alone: ["virtual", "online", "zoom", "webinar", "en línea", "online only", "virtual only",
        "virtual event", "online event", "virtual program", "online program"],
      title: ["webinar", "on zoom", "via zoom", "over zoom", `(virtual|online) (${EVENT})`, `(${EVENT}|cine club) (virtual|online|en línea)`],
      text: [
        "online only", "virtual only", "webinar",
        `(held|hosted|presented|offered|meets|will meet|takes place|will take place|happens|streams) (entirely|fully|only|completely|exclusively)? (${ONLINE_WAYS})`,
        `(${EVENT}) (is|will be) (entirely|fully|only|completely|exclusively)? (online|virtual)`,
        "(is|will be) (a|an) (virtual|online) (event|program|programme|class|meeting|session|workshop|talk|lecture)",
        "a través de (la plataforma)? zoom", "por zoom",
        "(de forma|de manera|en formato) virtual",
        "(evento|programa|clase|charla|reunión|taller|sesión|presentación|conferencia) (virtual|en línea)",
      ],
      weak: [
        "on zoom", "via zoom", "over zoom", "virtual event",
        "(via|on|over|using) (google meet|microsoft teams|webex|gotomeeting|goto meeting)",
        "zoom (meeting|webinar|session|event|program|class|presentation|talk|lecture|workshop|discussion)",
        "join (us)? (online|virtually|from home)",
        "(attend|participate|watch|join) (online|virtually|from home)",
        `(virtual|online) (${EVENT})`,
      ],
      ask: ["zoom", "online", "virtual", "virtually", "(join|joining|watch|watching|attend|attending|participate|take part|do) from home", "on zoom", "over zoom", "via zoom",
        "by zoom", "zoom (events|programs|classes|meetings|talks|sessions|lectures)", "remote", "remotely",
        "livestream", "live stream", "livestreamed", "streamed", "streaming", "webinar", "en línea"],
      not: ["(the|this|that|my|our|your) zoom (meeting|meetings|link|links|call|calls|password|id)", "(register|registration|sign up|signup|apply|pay|payment|buy|order|donate|reserve|book|rsvp) online",
        "online (registration|form|forms|catalog|catalogue|safety|resources|resource|database|databases|tickets|ticket|payment|payments|banking|shopping|privacy|scams|scam|security|dating|presence)",
        "(registration|tickets|payment) (is|are)? online", "tickets online",
        "virtual reality", "zoom lens", "zoom lenses", "zoom in (on|and|or)", "zoom out",
        "(available|posted|found|listed|published) online", "at home (with|in)",
        "remote (control|controlled|controls|car|cars|plane|planes|airplane|airplanes|boat|boats|work|working|worker|workers)",
        "(streaming|stream) (service|services|device|devices|tv|television|apps|app|basics|stick|sticks|box|boxes|restoration|cleanup|clean-up|walk|study|ecology|monitoring)"],
      before: ["about", "about our", "explore", "explore our", "access", "access our", "browse", "browse our",
        "other", "more", "upcoming", "many", "find", "using", "use", "navigate", "enroll in", "learn about",
        "registration", "register", "tickets", "rsvp", "payment", "safe", "stay safe", "stay", "shop", "shopping"],
    },
    // In person and online at once (`setting` "hybrid"). Questions only; an
    // event's own words give the setting itself (server/calendar/facts.js).
    hybrid: {
      kind: "facet",
      field: "setting",
      value: "hybrid",
      ask: ["hybrid", "hybrid (event|class|meeting|program|session|talk|lecture|workshop|club|group)",
        "(in person|in-person) (and|or) (online|virtual|zoom|on zoom)", "(online|virtual|zoom|on zoom) (and|or) (in person|in-person)",
        "both (in person|in-person) and online", "both online and (in person|in-person)"],
      not: ["hybrid (car|vehicle|engine|tea rose|rose|bike|bicycle|plant|seed|variety|varieties|cloud|work|working|schedule|tomato|tomatoes|corn|lily|lilies)"],
    },
    outdoors: {
      kind: "facet",
      field: "setting",
      value: "outdoors",
      alone: ["outdoors", "outside", "outdoor event", "al aire libre"],
      title: ["outdoors", "in the park", "al aire libre",
        "outdoor (concert|movie|film|screening|show|performance|market|festival|fair|yoga|fitness|class|storytime|story time|program|event|party|celebration|games|theater|theatre|service|worship|mass|picnic|adventure|walk|exploration|cinema|music|dining|movie night|skating|rink|swim|education|classroom|learning|play|recreation|activities|activity|fun|gathering|exhibit|art show|workout|bootcamp|boot camp)"],
      text: ["outdoors", "outside", "on the (trail|trails)", "rain or shine", "weather permitting", "rain date",
        "(bring|pack) (a|your|your own)? (lawn|beach|camp|folding) (chair|chairs|blanket|blankets)",
        "al aire libre",
        "outdoor (concert|movie|film|screening|show|performance|market|festival|fair|yoga|fitness|class|storytime|story time|program|event|party|celebration|games|theater|theatre|service|worship|mass|picnic|adventure|walk|exploration|cinema|music|dining|movie night|skating|rink|swim|education|classroom|learning|play|recreation|activities|activity|fun|gathering|exhibit|art show|workout|bootcamp|boot camp)"],
      weak: ["bird walk", "nature walk", "guided walk", "trail walk", "hit the trails", "beachcombing", "hike", "hiking", "guided hike", "nature hike"],
      ask: ["outdoor", "outdoors", "outside", "open air", "open-air", "al aire libre", "fresh air"],
      not: ["(what|how) the weather is (like)? outside", "(weather|it) is (like)? outside", "no matter (what|how) the weather", "nice out", "nice outside", "outside (food|drink|drinks|beverage|beverages|vendor|vendors|of|group|groups|organization|organizations|agency|agencies|link|links|source|sources|speaker|speakers|help|funding|catering|alcohol|the|our|your|its|town|village|city|county|area|school|hours|business|businesses)",
        "outdoor (gear|plants|plant|furniture|clothing|equipment|lighting)",
        "great outdoors"],
      before: ["no", "price", "rate", "fee", "tuition", "tax"],
    },
    indoors: {
      kind: "facet",
      field: "setting",
      value: "indoors",
      alone: ["indoors", "indoor event"],
      title: ["indoor", "indoors"],
      text: ["indoors", "indoor"],
      // Question words say it plainly: a word that is often part of an
      // event's name ("Mall Laps", "Pool Party", "Gym Night") never names
      // a facet by itself.
      ask: ["(indoors|inside|indoor) (if|when|in case) it (rains|snows|pours)", "(if|in case) it rains", "indoors when it rains", "(indoor|indoors|inside) (things|activities|events|fun|stuff)? (for|on) a rainy day", "when it rains", "indoor", "indoors", "inside", "rainy day", "rainy-day", "out of the rain", "out of the cold"],
      not: ["indoor (plant|plants|air|cat|cats|outdoor|and outdoor|or outdoor|plumbing|temperature|temperatures)",
        "indoors or outdoors", "indoors and outdoors", "(move|moves|moved|moving) indoors", "indoors if",
        "indoors in case", "indoors (when|for) (it|rain)", "inside (out|of|the lines|scoop|story|look)"],
    },
    free: {
      kind: "facet",
      field: "cost",
      value: "Free",
      alone: ["free", "gratis", "free event", "free admission", "free entry", "no charge", "no cost", "free of charge"],
      title: [`free (${EVENT}|activity|activities|entry|entrance|family event|family fun|movie night|admission|day|fun)`],
      text: [
        "free admission", "admission (is)? free", "free entry", "free entrance",
        `this (${EVENT}|activity) is (also|always|completely|totally)? free`,
        "free and open to (the public|all|everyone)",
        "free of charge", "no charge",
        `free (${EVENT}|activity|activities|entry|entrance|family event|family fun|movie night|community event)`,
        "free to (attend|the public|all|everyone|participate)",
        "free for (all|everyone|the public|all ages|the whole family|the family|families)",
        "(at)? no (admission|entrance|entry)? (cost|fee|cover charge|cover)",
        "(entry|entrance|attendance|participation) (is)? free",
        "gratis", "gratuito", "gratuita", "gratuitos", "gratuitas",
        "entrada (libre|gratuita|gratis)", "sin costo", "sin cargo",
      ],
      // "Doesn't cost anything", "won't cost me" (not "won't cost me a fortune").
      // "Talks that cost us nothing" is free: the longer phrase wins over
      // "that cost" (paid).
      ask: ["(pay|paying) nothing", "that (cost|costs) (us|me|you)? nothing", "(cost|costs) (us|me|you) nothing",
        "(didnt|doesnt|dont|wont) cost (any)? money", "does not cost", "do not cost", "wont cost", "will not cost", "didnt cost",
        "doesnt cost anything", "for nothing", "free", "no cost", "no charge", "costs nothing", "cost nothing", "gratis",
        "gratuito", "without paying",
        "free of charge", "free admission", "free entry", "no fee", "no fees", "doesnt cost", "dont cost",
        "no admission"],
      not: ["free-for-all", "(doesnt|wont) cost (me|us)? (a fortune|an arm|much|a lot|too much|more than)", "free parking", "feel free", "free will", "free time", "free play", "free speech", "free throw",
        "free verse", "free press", "free wifi", "free wi-fi", "free coffee", "free refreshments",
        "free snacks", "free food", "free lunch", "free gift", "free gifts", "free giveaways", "free samples",
        "free coat check", "free books", "free shipping", "free trial", "free download", "free app",
        "free library", "free public library", "free yoga mats", "free materials", "free supplies",
        "free childcare", "free shuttle", "free popcorn", "free pizza", "free t-shirt", "free t-shirts",
        "free with (museum|paid|general|regular)? admission", "free throws", "free tax"],
      // "Members get a free tour", "kids receive a free book".
      before: [/\b(?:members?|subscribers?|seniors|veterans|students|residents|volunteers|donors|participants|ticket holders|campers|guests|kids|children|families|attendees|the first \d+)\s+(?:also\s+)?(?:get|gets|receive|receives|enjoy|enjoys|are offered|are given|can get|will get|will receive|will be given)\s+(?:a\s+|an\s+|one\s+)?$/i,
        "other", "our other", "more", "upcoming", "many", "also hosts", "hosts", "also offers",
        "check out our", "members", "member", "kids", "children", "child", "seniors", "students", "residents",
        "veterans", "teens", "babies", "infants", "toddlers", "members are", "kids eat", "children eat", "kid", "child", "adult", "pet", "pets", "smoke", "alcohol", "gluten", "nut", "dairy", "screen", "stress", "phone", "cell phone", "fragrance", "scent", "sugar", "allergen", "peanut", "car", "drama", "tax", "duty", "toll", "debt", "cruelty", "plastic", "waste", "worry", "hassle", "clutter"],
      after: [
        /^[\s,]*(?:for (?!all\b|everyone\b|the public\b|all ages\b|the whole family\b|the family\b|families\b)|with\b(?!\s+(?:pre-?|advance\s+)?(?:registration|reservations?|sign[- ]?ups?|rsvp)\b)|on\b|during\b|after\b|before\b|until\b|when\b|if\b|thanks\b|courtesy\b|but\b|except\b|to (?!attend\b|the public\b|all\b|everyone\b|participate\b)|\(|para (?!todos\b|todas\b|toda\b|el p[uú]blico\b)|con\b|excepto\b|s[oó]lo\b|ended\b|is over\b|no longer\b|was\b|were\b)/i,
      ],
    },

    // A price is stated and it is not free. Questions only: an event's
    // own fields decide (cost present and not free).
    paid: {
      kind: "facet",
      field: "cost",
      value: "paid",
      // "That costs", "the ones you pay for" ("not the ones you pay for" is not paid).
      ask: ["that costs", "that cost", "you (have to|need to|must)? pay for", "paid", "paid (event|events|admission|activity|activities|program|programs|class|classes|show|shows)",
        "(costs|cost|that cost|that costs) money", "not free", "isnt free", "arent free", "ticketed",
        "(with|has|have|charge|charges)? (an|a)? admission (fee|fees|charge)", "with (a|an)? (fee|fees|cover charge|entry fee)",
        "for a fee", "fee-based", "fee based", "pay to (attend|get in|enter|go|join|play)", "cover charge"],
      not: ["pay for (parking|lunch|food|drinks|materials|supplies|shipping|it later)", "paid (parking|internship|internships|job|jobs|position|positions|leave|subscription|subscriptions|staff|work|opportunity|opportunities|gig|gigs|time off|family leave)",
        "not free (parking|wifi|wi-fi|to (attend|go|come|join))", "isnt free (parking|wifi)"],
    },
    "drop-in": {
      kind: "facet",
      field: "registration",
      value: "drop-in",
      alone: ["no rsvp", "no rsvp needed", "no reservation needed", "just show up", "drop-in", "drop in", "walk-ins welcome", "no registration", "no registration required",
        "no registration needed", "no sign-up needed", "no sign up needed"],
      title: ["drop-in", "drop in", "walk-in"],
      text: ["(do not|dont|does not|doesnt) need (a|any)? (reservation|reservations|registration|ticket|tickets|rsvp)", "(do not|dont|does not|doesnt) need to (register|sign up|reserve|rsvp)", "just show up", "just walk in", "walk right in", 
        "no (pre|advance)? (registration|sign up|signup|sign-up|sign ups|signups|rsvp|rsvps|reservation|reservations|ticket|tickets|appointment|appointments) (is|are)? (required|needed|necessary)",
        "no (preregistration|pre-registration) (is)? (required|needed|necessary)",
        "(registration|sign up|signup|sign-up|sign ups|signups|rsvp|rsvps|reservation|reservations|ticket|tickets|preregistration|pre-registration|appointment|appointments) (is|are)? not (required|needed|necessary)",
        "(encouraged|recommended|appreciated|requested|preferred|suggested|available) but not (required|necessary|mandatory)",
        "no need to (pre-register|preregister|register|sign up|rsvp|reserve)",
        "no (preregistration|pre-registration|registration)",
        "just (drop|stop|come) (in|by)", "drop-in",
        "drop in (any time|anytime|between|whenever|at any time)",
        "walk-ins (are|will be)? (welcome|welcomed|accepted)", "walk-in welcome", "walk ins (are|will be)? (welcome|welcomed|accepted)", "come and go",
        "(drop|stop) by (anytime|any time|at any time)",
        "first come first (served|serve)",
        "no (se)? (requiere|necesita) (la|el)? (inscripción|registro|registrarse|inscribirse)",
        "sin (inscripción|registro) (previa|previo)?",
      ],
      ask: ["(do not|dont|does not|doesnt) need (a|any)? (reservation|reservations|registration|rsvp|ticket|tickets)", "(do not|dont|does not|doesnt) need to (register|sign up|reserve|rsvp)", "no reservation needed", "no reservation required", "without (a)? (sign up|signup|sign-up|signing up|registration|registering|reservation|reservations|rsvp|tickets|ticket)", "just walk in", "(can|could) (i|we|you) (just)? walk in", "walk in to", "drop-in", "drop in", "walk-in", "walk in", "no sign up", "no signup", "no sign-up", "no registration",
        "without registering", "without registration", "without signing up", "just show up", "show up",
        "no need to register", "no reservation", "no reservations", "no rsvp", "no tickets", "come and go",
        "drop by", "no registration required"],
      // ("Drop in on your neighbours" is a visit; "drop in on Saturday" is
      // drop-in.)
      not: ["drop in (the|a|an|your|our|box|bin|mail|slot|basket|temperature|temperatures|attendance|price|prices)",
        "drop in on (your|our|my|his|her|their|him|them|us|me|friends|neighbors|neighbours)",
        "walk in (the|a|an|our|nature|park|woods|forest)", "walk-in (closet|freezer|cooler|clinic)",
        "show up (for work|on time)", "walk in (clinic|clinics|care|urgent care|closet|freezer|cooler|tub|shower)", "walk-in (clinics|care|urgent care|tub|shower)"],
      // No sign-up for someone else: "no registration needed for spectators".
      after: [/^(?:\s+(?:is|are))?(?:\s+(?:needed|required|necessary))?\s+for (?:the )?(?:spectators|observers|audience|audience members|parents|caregivers|visitors|guests|siblings|fans)\b/i],
    },
    "sign-up required": {
      kind: "facet",
      field: "registration",
      value: "required",
      alone: ["by reservation only", "reservation only", "by appointment only", "rsvp only", "registration required", "registration is required", "rsvp required", "pre-registration required",
        "preregistration required", "tickets required", "sign-up required", "reservations required",
        "registration necessary"],
      lead: ["register", "sign up", "rsvp", "pre-register", "preregister", "to register", "to sign up", "to rsvp",
        "to reserve (a|your) (spot|seat|place)", "reserve (a|your) (spot|seat|place)"],
      text: ["(by)? (reservation|reservations|appointment|rsvp|invitation) only", "reservation required", 
        "(pre)? registration (is)? (required|necessary|mandatory)",
        "preregistration (is)? (required|necessary|mandatory)",
        "must (pre-register|preregister|register|sign up|rsvp|reserve)",
        "rsvp (is)? (required|necessary)",
        "(sign-ups|sign ups|signup|signups|sign-up|reservations|reservation|tickets|ticket|rsvps) (is|are)? (required|necessary|mandatory)",
        "(please|be sure to) (pre-register|preregister|register|sign up|rsvp)",
        "click (here)? to (pre-register|preregister|register|sign up|rsvp)",
        "(please|be sure to) reserve (a|your) (spot|seat|place)",
        "(register|sign up|rsvp) (in advance|ahead of time|ahead|early)",
        "(se requiere|es necesaria|es necesario|es obligatoria|es obligatorio) (la|el)? (inscripción|registro|registrarse|inscribirse|reservación)",
        "(inscripción|registro) (es)? (requerida|requerido|obligatoria|obligatorio|necesaria|necesario)",
        "inscripción previa",
      ],
      // "Reserve a spot", "book a spot", "register ahead of time" (not "book club", "a spot by the river").
      ask: ["by reservation only", "reservation only", "by appointment only", "reserve (a|my)? (spot|seat|place|ticket)", "(have|has|need|needs|must) to reserve", "book (a|my)? (spot|seat|place)", "(register|sign up) (in advance|ahead of time|ahead|beforehand)", "registration required", "requires registration", "require registration", "requiring registration",
        "sign up required", "sign-up required", "signup required", "must register", "must sign up",
        "need to register", "need to sign up", "have to register", "pre-register", "preregister",
        "pre-registration", "preregistration", "registration needed", "reservation required",
        "reservations required", "tickets required", "rsvp required", "advance registration", "(need|needs|require|requires|requiring|needing) (registration|sign up|signup|sign-up|an rsvp|rsvp|reservations|a reservation|tickets|a ticket)", "(rsvp|registration|sign up|signup|reservation|reservations) (needed|required|necessary)"],
      not: ["sign up (for|to) (our|the) (newsletter|mailing list|email list|emails|updates|reminders)", "no (pre|advance)? registration", "no preregistration", "without registration",
        "(registration|rsvp|sign up|signup|tickets|reservations) (is|are)? not (required|needed|necessary)",
        "no (sign up|signup|sign-up|rsvp|tickets|reservations) (required|needed|necessary)"],
      before: ["vendors", "vendor", "exhibitors", "exhibitor", "volunteers", "volunteer", "sponsors", "sponsor",
        "performers", "crafters", "coaches", "teams", "booth holders", "residents", "voters"],
      after: [
        "to (vote|win|bring|help|volunteer|receive|donate|sell|exhibit)",
        "to get (updates|reminders|a reminder|news|emails)",
        // "Sign up here: https://... to get reminders."
        /^[^.!?;]{0,100}\bto (?:get|receive) (?:a |the |our )?(?:reminders?|updates?|notifications?|news|newsletters?|e-?mails?|alerts?)\b/i,
        "for (updates|our newsletter|the newsletter|news|emails|e-mails|reminders|alerts|a reminder|text alerts)",
        "(day|night|sheet|sheets|form|forms|table|link|page|appreciated|requested|encouraged|recommended|optional|welcome|opens|closes|deadline)",
        "is (optional|recommended|encouraged|appreciated|requested|welcome|open|closed)",
        "their (project|projects|entry|entries|booth|booths|table|tables|vehicle|vehicles|team|teams|business|businesses|car|cars)",
        "(a|your) (booth|table|vendor space)",
        /^[\s,]*(?:for (?:groups?|parties|teams|large|tours?|classes|schools|carpools?|lunch|dinner|meals?|childcare|members|the (?:meal|lunch|dinner|bus|trip|shuttle|workshop portion|raffle|contest|competition)|\d)|if\b|only (?:for|if)\b|in advance for\b)/i,
      ],
    },

    // Sign-up that opens later (registration "opens-soon"). Questions only.
    "sign-up opens soon": {
      kind: "facet",
      field: "registration",
      value: "opens-soon",
      // Few forms: each one costs the first question its time ("sign-up"
      // also reads "signup").
      ask: ["(sign up|sign-up|registration|enrollment) (isnt|is not|not) (open|available) yet",
        "(sign up|sign-up|registration|enrollment) (isnt|is not|not) yet (open|available)",
        "(sign ups|sign-ups) (arent|are not|not) (open|available) yet",
        "(sign up|sign-up|sign ups|sign-ups|registration|enrollment) (opens|opening|starts) (soon|later)",
        "(opens|opening) (for|to) (registration|sign up|sign-up|sign ups|sign-ups|enrollment)",
        // "classes that open for registration", not "classes open for
        // registration" (open now).
        "(that|which|they) open (for|to) (registration|sign up|sign-up|sign ups|sign-ups|enrollment)",
        "not (yet)? open (for|to) (registration|sign up|sign-up|sign ups|sign-ups)",
        "about to open (for|to) (registration|sign up|sign-up|sign ups|sign-ups|enrollment)",
        "(opens|opening|open) soon (for|to) (registration|sign up|sign-up|sign ups|sign-ups|enrollment)",
        "open (registration|sign ups|sign-ups|enrollment) soon"],
    },
    // Sign-up on a waitlist (registration "waitlist"). Questions only; the
    // server sets registration: "waitlist" from the source or page facts.
    "sign-up waitlist": {
      kind: "facet",
      field: "registration",
      value: "waitlist",
      ask: ["waitlist", "waitlisted", "wait list", "wait-list", "waiting list",
        "on (the|a) waitlist", "(with|has|have) (a)? waitlist"],
    },
    // Sign-up that has closed or is full (registration "closed"). Questions
    // only: "are sign-ups full" (not "library closed on Monday").
    "sign-up closed": {
      kind: "facet",
      field: "registration",
      value: "closed",
      ask: ["(sign up|sign-up|sign ups|sign-ups|registration) (is|are)? closed", "(sign-ups|registration) (are|is)? full",
        "registration (has|have) closed",
        "(closed|full) (for|to) (registration|sign-ups)",
        "no longer (taking|accepting) (registration|registrations|sign ups|sign-ups)", "sold out", "sold-out", "(now|already) full"],
      // On an event, said of this event: "This workshop is now full", "Sold
      // out" standing alone, "(Full)", "tickets are sold out", "waitlist
      // only" (not "her first book sold out in a week", "a sold-out show").
      alone: ["full", "sold out", "now full", "fully booked", "waitlist only", "wait list only"],
      text: ["(session|class|program|event|workshop|course|tour|trip|camp|show|series|concert|performance) is (now)? (full|sold out)",
        "tickets (are|have)? (now)? sold out", "we are (now)? (full|sold out|at capacity)", "waitlist only", "wait list only",
        "fully booked", "(registration|sign-ups|signups|sign ups) (is|are)? (now)? (closed|full)",
        "(registration|sign-ups|signups|sign ups) (has|have) closed", "no (more|longer any)? (spots|seats|space|spaces|openings) (available|left|remaining)"],
      not: ["(when|once|until|till|if|before|unless) we are (now)? (full|sold out|at capacity)", "full (moon|day|days|week|refund|price|of|time|house|year|length|size|service|swing|color|colour|day of)", "sold out (in|last|within) (minutes|hours|days|year|week)"],
    },



    // ---------------------------------------------------------------- topics
    music: {
      kind: "topic",
      title: ["rock and roll", "rock n roll", "rock (show|concert|night|band|music)", "live music", "music", "concert", "jazz", "blues", "bluegrass", "orchestra", "symphony", "philharmonic", "choir",
        "chorus", "chorale", "a cappella", "band", "big band", "trio", "quartet", "quintet", "sextet", "ensemble", "musician", "singer", "songwriter", "vocalist", "recital",
        "opera", "karaoke", "drum circle", "sing-along", "singalong", "fiddle", "ukulele", "guitar", "piano", "acoustic", "cabaret", "hootenanny", "reggae",
        "tribute (band|show|concert|experience|act)", "punk (rock|band|show|music)", "folk (music|band|singer|duo|trio|show|concert)",
        "carols", "caroling", "DJ", "open mic", "jam session", "hip hop", "concierto", "música"],
      text: ["rock and roll", "rock n roll", "rock (show|concert|night|band|music)", "music (program|programs|class|classes|lesson|lessons|and movement|time)", "live music", "live (band|set|jam)", "music by", "music from", "musical performance", "musical guests", "concert",
        "jazz", "bluegrass", "blues band", "folk (music|band|singer|duo|trio|show|concert)", "reggae", "punk (rock|band|show|music|project)", "indie (rock|band|music|folk|pop)",
        "tribute (band|show|concert|experience|act)", "acoustic (set|show|music|performance|duo|trio|guitar)", "(jazz|piano|acoustic|string|brass|organ|guitar|vocal) trio",
        "orchestra", "symphony orchestra", "philharmonic", "big band", "cabaret", "hootenanny",
        "choir", "chorus", "chorale", "a cappella", "string quartet", "brass band", "concert band", "jazz band",
        "rock band", "musicians", "singer-songwriter", "songwriter", "holiday (music|tunes|songs)", "recital", "opera", "karaoke", "drum circle",
        "sing-along", "singalong", "caroling", "christmas carols", "open mic", "jam session", "DJ",
        "música en vivo", "concierto"],
      ask: ["rock and roll", "rock n roll", "rock music", "songs", "singing", "gig", "live band", "musical"],
      not: ["band-aid", "wristband", "wrist band", "rubber band", "resistance band", "headband", "armband",
        "arm band", "band together", "age band", "concert hall", "opera house", "winter blues", "baby blues",
        "holiday blues", "band of", "piano (movers|mover|moving|delivery|for sale)",
        "trio of", "(cheese|wine|chocolate|dessert|dip|appetizer|salad|pasta|tea|coffee|soup|beer|taco|slider|flavor|flavour|color|colour|mini) trio",
        "rock (climbing|painting|garden|wall|hound|hunting|collecting|pool|skipping|salt)",
        "acoustic (panel|panels|foam|ceiling|tile|tiles|insulation)"],
    },
    comedy: {
      kind: "topic",
      title: ["(funny|comedy) (tour|show|shows|night|nights|hour)", "dad jokes", "comedy", "comedian", "stand-up", "improv", "sketch comedy", "comedy show"],
      text: ["(funny|comedy) (tour|show|night|hour)", "comedy", "comedian", "comedians", "stand-up comedy", "stand up comedy", "stand-up comic",
        "stand-up set", "stand-up show", "improv", "improv troupe", "sketch comedy", "comic performer",
        "comedy club", "headliner"],
      ask: ["comedian", "comedians", "standup", "stand-up comedy", "improv", "jokes", "dad jokes", "joke night", "comedy night",
        "funny", "laughs", "stand up comedy", "stand-up"],
      not: ["(funny|comedy) (tour|show) (bus|buses|guide|guides|boat|boats)", "stand-up (paddle|paddleboard|paddleboarding|desk|desks|meeting|meetings)"],
    },
    film: {
      kind: "topic",
      title: ["film", "movie", "cinema", "documentary", "matinee", "screening", "cine", "cine club", "cineclub",
        "película", "anime"],
      text: ["film screening", "movie screening", "screening of", "documentary", "documentaries", "film festival",
        "movie night", "film series", "short films", "feature film", "the film", "the movie",
        "watch (a|the) (film|movie)", "showing of", "will be shown", "cine club", "cineclub",
        "classic (film|movie)", "family (film|movie)", "rated (g|pg|pg-13|r)", "big screen",
        "noche de cine", "película"],
      ask: ["movies", "films", "flick", "flicks"],
      not: ["film the", "plastic film", "cling film", "on film", "film camera", "film photography",
        "film photographer", "film crew", "film permit", "(health|cancer|blood pressure|hearing|vision|eye|skin|diabetes|cholesterol|memory|depression|bone density|covid|flu|lead|developmental|kindergarten|preschool|dental|mammogram|mammography|prostate|colon|colorectal|lung|glaucoma|osteoporosis|stroke|heart|wellness|medical|autism|speech|scoliosis) (screening|screenings)"],
    },
    theater: {
      kind: "topic",
      title: ["nutcracker", "pantomime", "panto", "stage show", "theater", "theatre", "musical", "stage play", "drama", "puppet show", "puppets", "playhouse"],
      text: ["the nutcracker (ballet)? (performance|performances|production|show)",
        "(presents|present|presenting|performs|perform|performing|stages|staging|production of|performance of|tickets to|tickets for) the nutcracker", "pantomime", "stage show", "musical theater", "musical theatre", "the musical", "a musical", "stage play", "staged reading",
        "play reading", "playwright", "drama club", "puppet show", "puppet theater", "puppetry", "broadway",
        "one-act", "community theater", "community theatre", "children's theater", "the play", "a play",
        "theater production", "theatre production", "performance of (the|a)? play", "teatro"],
      ask: ["plays", "theatre", "musicals", "a show"],
      // "An orchestra playing Broadway musicals", "songs from the musical".
      before: ["playing", "performing", "plays", "performs", "sing", "sings", "singing", "songs from", "music from", "tunes from",
        "selections from", "hits from", "favorites from", "medley of", "music of", "songs of", "numbers from", "classics from"],
      not: ["nutcracker (ornament|ornaments|craft|crafts|tea|party|cookie|cookies|decorating|workshop|class|classes|camp|storytime|puppet|puppets|doll|dolls|display|collection|market|run|5k|march|sweater|hat|hats)", "nutcracker ballet (class|classes|camp|workshop|lesson|lessons|intensive|audition|auditions)", "movie theater", "movie theatre", "lecture theater", "lecture theatre", "home theater",
        "(the|a) play (area|space|date|group|room|kitchen|ground)", "play date", "playgroup",
        "come out and play", "and play", "to play", "play with", "play games", "musical (instrument|instruments|chairs)",
        "drama free", "on broadway"],
    },

    // A magic show, not a card game or a product named Magic.
    magic: {
      kind: "topic",
      title: ["(night|evening|champions|masters|wonders|festival|world|legends) of magic", "magic show", "magician", "illusionist", "magic act", "magic tricks", "sleight of hand", "close-up magic",
        "mentalist", "mentalism", "espectáculo de magia"],
      text: ["(night|evening|champions|masters|wonders|festival|world|legends) of magic", "magic show", "magician", "illusionist", "magic act", "magic tricks", "sleight of hand", "close-up magic",
        "mentalist", "mentalism", "espectáculo de magia"],
      ask: ["magic", "illusions", "magic trick"],
      not: ["magic the gathering", "magic the gathering", "magic (card|cards|deck|decks|tree house|kingdom|school bus|eraser|mushroom|mushrooms|carpet|number|numbers|hour|hours)",
        "black magic"],
    },
    dance: {
      kind: "topic",
      title: ["dance", "dancing", "ballet", "ballroom", "tango", "waltz", "polka", "salsa", "flamenco", "clogging",
        "hula", "baile"],
      text: ["dance", "dancing", "dancers", "ballet", "ballroom", "swing dance", "contra dance", "square dance",
        "line dancing", "tap dance", "folk dance", "salsa dancing", "salsa lessons", "tango", "waltz", "polka",
        "clogging", "flamenco", "baile"],
      ask: ["dances", "dance party"],
      not: ["dance along", "(sing|clap|move) and dance along", "dance around the", "song and dance"],
    },
    art: {
      kind: "topic",
      title: ["art", "arts", "artist", "artists", "painting", "paint", "drawing", "gallery", "exhibit", "exhibition",
        "sculpture", "pottery", "ceramics", "watercolor", "watercolour", "printmaking", "photography", "mural",
        "calligraphy", "collage", "sketching", "arte"],
      text: ["art class", "art workshop", "art exhibit", "art exhibition", "art show", "art gallery",
        "artist talk", "art project", "art activities", "artwork", "artworks", "the artists", "local artists",
        "student art", "painting", "paint night", "paint and sip", "paint & sip", "watercolor", "watercolour",
        "acrylic painting", "oil painting", "sculpture", "pottery", "ceramics", "printmaking", "photography",
        "mural", "calligraphy", "collage", "sketching", "drawing class", "drawing workshop", "life drawing",
        "figure drawing", "taller de arte", "(wildlife|nature|landscape|portrait|digital|smartphone) (photos|photography)",
        "zoom lens", "camera (class|workshop|basics|club)", "photo (class|workshop|walk|club|contest)"],
      ask: ["painting", "drawing", "arts", "art class"],
      not: ["(photo|art|poster|coloring) contest (winner|winners)", "martial arts", "martial art", "language arts", "liberal arts", "culinary arts", "state of the art",
        "the art of", "arts center", "arts centre", "art center", "art centre", "arts council", "arts commission",
        "performing arts center", "fine arts center", "arts building", "(raffle|prize|door prize|50 50) drawing",
        "drawing (for|will|at|of the|to win|held|takes place|winners)", "paint the town", "wet paint"],
    },
    crafts: {
      kind: "topic",
      title: ["sew", "blacksmith", "blacksmithing", "quilters", "craft", "crafts", "knitting", "knit", "crochet", "sewing", "quilting", "quilt", "origami",
        "scrapbooking", "beading", "woodworking", "embroidery", "needlework", "weaving", "makerspace", "DIY",
        "wreath making", "make and take", "manualidades"],
      text: ["blacksmith (shop|workshop|class|demonstration|demo)", "blacksmithing", "quilters", "crafts", "craft project", "craft activity", "craft activities", "craft time", "make a craft",
        "arts and crafts", "knitting", "crochet", "crocheting", "sewing", "quilting", "origami", "scrapbooking",
        "jewelry making", "beading", "woodworking", "wood carving", "embroidery", "needlework", "needlepoint",
        "weaving", "make and take", "makerspace", "maker space", "DIY", "wreath making", "card making",
        "ornament making", "manualidades"],
      ask: ["crafty", "arts and crafts"],
      not: ["(crafts|craft) (makers|maker|vendors|sellers|artisans)", "craft (beer|beers|brewery|breweries|brewing|brew|cocktail|cocktails|spirits|distillery|room|fair|fairs|market|markets|vendor|vendors|show|shows)",
        "close-knit", "tight-knit", "crafting (a|an|your|the)", "craft of", "the craft"],
    },
    books: {
      kind: "topic",
      title: ["book", "books", "author", "authors", "poetry", "poem", "poet", "reading", "writers", "writing",
        "literary", "novel", "libro", "libros"],
      text: ["book club", "book discussion", "book group", "book talk", "book sale", "book signing", "book launch",
        "book swap", "author talk", "author visit", "meet the author", "author", "authors", "poetry", "poem",
        "poet", "literary", "literature", "reading group", "writers", "writing workshop", "writing group",
        "writers group", "creative writing", "memoir writing", "storytelling", "graphic novel", "novelist",
        "picture book", "read aloud", "read-aloud", "the novel", "this month's (book|novel|read)",
        "club de lectura"],
      ask: ["read", "reading", "library books", "book clubs"],
      not: ["(visual|digital|brand) storytelling", "book (a|an|your|now|online|the room|a room|a table)", "to book", "booking", "reading glasses",
        "meter reading", "reading of the (minutes|agenda)", "first reading", "second reading"],
    },
    storytime: {
      kind: "topic",
      title: ["mother goose", "storytime", "story time", "story hour", "story walk", "storywalk", "stories", "baby time",
        "toddler time", "lapsit", "rhyme time", "hora del cuento", "cuentos"],
      text: ["mother goose (time|rhymes|songs|storytime|story time|lapsit)", "stories rhymes (and)? songs", "stories songs (and)? rhymes", "rhymes songs (and)? stories", "songs rhymes (and)? stories", "stories and rhymes", "rhymes and stories", "storytime", "story time", "story hour", "stories and songs", "songs and stories", "baby time",
        "toddler time", "lapsit", "lap sit", "rhyme time", "rhymetime", "story walk", "storywalk",
        "hora del cuento"],
      ask: ["stories for (kids|children|toddlers|preschoolers|little ones|babies)", "stories", "read aloud"],
    },
    games: {
      kind: "topic",
      title: ["card tournament", "card game tournament", "(pub|bar|trivia) quiz", "quiz night", "magic the gathering", "animal crossing", "d&d", "game", "games", "gaming", "trivia", "bingo", "chess", "checkers", "mahjong", "puzzle", "puzzles",
        "scrabble", "bridge club", "D&D", "dungeons and dragons", "escape room", "video games", "esports",
        "lotería", "loteria", "juegos", "video gaming", "e-sports", "pokemon", "trading card game", "trading cards",
        "TCG", "magic the gathering", "yu-gi-oh"],
      text: ["(pub|bar|trivia) quiz", "quiz night", "magic the gathering", "animal crossing", "d&d", "board game", "boardgame", "card game", "game night", "games night", "trivia", "bingo", "chess",
        "checkers", "mahjong", "mah jongg", "mahjongg", "jigsaw puzzle", "puzzle swap", "puzzles",
        "dungeons & dragons", "dungeons and dragons", "D&D", "tabletop games", "tabletop gaming", "video game",
        "gaming", "esports", "scrabble", "bridge club", "duplicate bridge", "play bridge", "euchre", "canasta",
        "cribbage", "pinochle", "dominoes", "backgammon", "role-playing game", "escape room", "game show",
        "pokemon", "trading card game", "trading cards", "trade cards", "TCG", "magic the gathering", "yu-gi-oh"],
      ask: ["(pub|bar)? quiz (night)?", "d&d", "dnd", "games", "board games", "game"],
      not: ["(sports|sport|ball) (game|games)", "(olympic|highland|pickup|mind|ball|football|soccer|basketball|baseball|hockey|home|away) games",
        "(olympic|highland|pickup|mind|ball|football|soccer|basketball|baseball|hockey|home|away) game",
        "game (day|time) (for|of) (the|our)", "game plan", "game changer", "game-changer"],
    },
    fitness: {
      kind: "topic",
      title: ["yoga", "tai chi", "qigong", "pilates", "zumba", "aerobics", "fitness", "workout", "exercise",
        "bootcamp", "boot camp", "fun run", "5k", "10k", "marathon", "half marathon", "spin class", "karate",
        "taekwondo", "judo", "jiu-jitsu", "kung fu", "self-defense", "self defense", "martial arts", "barre",
        "kickboxing", "walking club", "running club", "run club", "stretch class", "ejercicio"],
      text: ["yoga", "tai chi", "qigong", "pilates", "zumba", "aerobics", "fitness class", "fitness classes",
        "workout", "strength training", "stretching class", "gentle stretching", "stretch class", "bootcamp",
        "boot camp", "walking club", "running club", "run club", "fun run", "5k", "10k", "half marathon",
        "marathon (race|training)", "spin class", "cycling class", "martial arts", "karate", "taekwondo",
        "judo", "jiu-jitsu", "kung fu", "self-defense", "self defense", "chair exercise", "chair yoga",
        "sit and be fit", "water aerobics", "aqua aerobics", "barre class", "kickboxing", "dance fitness",
        "exercise class", "low-impact exercise"],
      ask: ["exercise", "work out", "get fit", "gym", "fitness"],
      not: ["fitness (center|centre|room)", "coding (boot camp|bootcamp)",
        "(movie|film|reading|game|gaming|binge|tv|cartoon) marathon", "marathon (session|reading|viewing)"],
    },
    sports: {
      kind: "topic",
      title: ["basketball", "soccer", "football", "baseball", "softball", "volleyball", "hockey", "lacrosse",
        "tennis", "pickleball", "golf", "wrestling", "swim", "swimming", "track and field", "track meet",
        "bowling", "skating", "kickball", "rugby", "cheerleading", "gymnastics", "frisbee", "badminton",
        "ping pong", "table tennis", "archery", "sports", "athletics", "varsity", "JV", "fútbol"],
      text: ["basketball", "soccer", "football", "baseball", "softball", "volleyball", "hockey", "lacrosse",
        "tennis", "pickleball", "mini golf", "disc golf", "golf", "wrestling", "swim meet", "swim lessons",
        "open swim", "swimming", "track and field", "track & field", "track meet", "cross country", "bowling",
        "ice skating", "roller skating", "kickball", "rugby", "cheerleading", "gymnastics", "ultimate frisbee",
        "badminton", "table tennis", "ping pong", "archery", "varsity", "junior varsity", "JV", "pickup games"],
      // "bball", "b-ball", "hoops": basketball.
      ask: ["b-ball", "hoops", "basketball", "sports", "sport", "athletics", "team sports"],
      not: ["hula (hoop|hoops|hooping)", "jump through hoops", "(hoop|hoops) (earring|earrings|skirt|skirts)", "swimming pool", "golf (course|club)", "(football|soccer|baseball|softball) field",
        "(tennis|basketball) court", "bowling alley", "fantasy football", "sports bar", "swim (suit|suits|diaper|diapers)", "(sports|sport) video (gaming|game|games)", "video (game|games|gaming) (sports|sport)", "esports", "e-sports", "fantasy sports"],
    },
    nature: {
      kind: "topic",
      title: ["nature", "hike", "hiking", "bird", "birds", "birding", "wildlife", "waterfowl", "stargazing", "astronomy", "trail",
        "trails", "woods", "forest", "owl", "owls", "kayak", "kayaking", "canoe", "canoeing", "fishing",
        "camping", "campfire", "maple sugaring", "fossils", "wildflowers", "naturaleza",
        // Walks, gardens and preserves named as what happens.
        "(nature|bird|birding|woods|woodland|forest|wildflower|wildflowers|trail|pond|marsh|wetland|wetlands|meadow|creek|stream|river|lake|tree|trees|foliage|full moon|moonlight|owl|frog|mushroom|fungi|preserve|garden|gardens|botanical|beach|tide pool|sunrise|sunset) (walk|walks|stroll|ramble|hike|hikes|tour|tours)",
        "nature preserve", "(preserve|refuge|sanctuary) (walk|hike|tour|cleanup|clean-up|workday|stewardship)",
        "botanical garden", "botanical gardens", "arboretum", "wildflower", "foraging", "wild edibles", "tide pools",
        "pond study", "stream study", "nature play", "nature journaling", "ecology", "snowshoe", "snowshoeing",
        "bug hunt", "insects", "animal tracks", "animal tracking", "butterflies", "pollinator walk"],
      text: ["hit the (trail|trails)", "beachcombing", "nature walks", "guided (walk|walks) (at|through|along) (the)? (preserve|sanctuary|park|woods|forest|marsh|wetlands|refuge|shore)", "nature walk", "nature hike", "guided hike", "bird walk", "birding", "bird watching", "birdwatching",
        "bird count", "wildlife", "waterfowl", "stargazing", "star party", "night sky", "wildflower", "butterfly", "butterflies",
        "insects", "tree identification", "fossils", "fossil hunt", "geology", "kayaking", "canoeing", "fishing",
        "camping", "campfire", "on the (trail|trails)", "trail walk", "park cleanup", "river cleanup",
        "beach cleanup", "owl prowl", "maple sugaring", "nature center", "nature preserve", "walk in the woods",
        "hike", "hiking"],
      ask: ["nature", "outdoorsy", "woods", "trails", "wildlife", "birds", "hikes", "in nature", "nature walks",
        "nature programs", "hiking", "bird watching", "birdwatching", "birding", "wildflowers", "nature center",
        "nature preserve", "botanical garden", "arboretum", "foraging"],
      not: ["(sculpture|beer) (garden|gardens)", "nature of", "human nature", "second nature", "good nature", "trail mix", "paper trail",
        "campaign trail", "trail of", "trail (road|rd|drive|dr|way|lane|ln|street|st|avenue|ave)",
        "fossil fuel", "fossil fuels", "early bird", "early-bird", "bird's-eye", "birds eye"],
    },
    gardening: {
      kind: "topic",
      title: ["garden", "gardens", "gardening", "gardener", "gardeners", "plants", "seeds", "compost", "horticulture",
        "houseplant", "houseplants", "succulents", "pollinator", "plant sale", "plant swap", "jardín", "jardinería"],
      text: ["gardening", "gardener", "gardeners", "master gardener", "garden club", "plant sale", "plant swap",
        "seed library", "seed starting", "composting", "compost", "horticulture", "houseplant", "succulents",
        "pollinator", "native plants", "tree planting", "bulb planting", "herb garden", "vegetable garden",
        "community garden", "flower arranging", "floral design", "landscaping", "beekeeping", "jardines",
        "jardín", "jardinería"],
      ask: ["seed library", "roses", "gardens", "plants", "gardening"],
      not: ["beer garden", "garden (apartment|apartments|level|state|variety)", "madison square garden",
        "olive garden", "(power|water|treatment|manufacturing|sewage) plant", "plants (that|which) make"],
    },
    food: {
      kind: "topic",
      title: ["foodie", "food", "cooking", "cook", "baking", "bake", "chef", "dinner", "dinners", "supper", "lunch",
        "luncheon", "breakfast", "brunch", "potluck", "pancake", "pancakes", "bbq", "barbecue", "tasting",
        "tea party", "tea", "chili", "fish fry", "soup", "cookies", "wine", "cocina", "comida"],
      text: ["food truck (festival|fest|rally|night|friday|fridays|round-up|roundup)", "(cookie|cookies) (decorating|baking|swap|exchange)", "cooking", "cooking class", "cooking demo", "baking", "bake sale", "bake-off",
        "food festival", "wine tasting", "beer tasting", "tasting", "chili cook-off", "cook-off",
        "pancake breakfast", "spaghetti dinner", "potluck", "pot luck", "farmers market", "barbecue", "bbq",
        "fish fry", "ice cream social", "tea party", "afternoon tea", "brunch", "food tour", "culinary",
        "recipe", "recipes", "chef", "luncheon", "(prepare|cook|make) (a|this|the|your)? (meal|dish|dinner|lunch)",
        "learn (how)? to (cook|bake)", "vegetable soup", "chicken dinner", "community meal",
        "clase de cocina", "spice", "spices"],
      ask: ["eat", "eating", "meal", "meals", "food", "something to eat"],
      not: ["hybrid tea (rose|roses)", "baking soda", "recipe for (success|disaster)", "tasting room", "outside food", "no food",
        "food (drive|drives|pantry|pantries|allergies|allergy|bank|banks)", "food (and|or) (drink|drinks) (are|is) not",
        "tea (light|lights)"],
    },
    history: {
      kind: "topic",
      title: ["history", "historical", "historic", "heritage", "genealogy", "antiques", "civil war", "archaeology",
        "historia"],
      text: ["genealogy", "family tree", "local history", "historical society", "history museum", "history talk",
        "history lecture", "history walk", "history tour", "historic house", "historic site", "living history",
        "oral history", "reenactment", "reenactors", "civil war", "revolutionary war", "world war", "archaeology",
        "antiques", "antique appraisal", "historian", "heritage day", "heritage festival", "the history of"],
      ask: ["history", "historic"],
      not: ["(medical|credit|browser|search|purchase|order) history", "(make|made|making) history",
        "history of present illness"],
    },
    science: {
      kind: "topic",
      title: ["science", "STEM", "STEAM", "robotics", "robot", "robots", "coding", "engineering", "chemistry",
        "physics", "biology", "astronomy", "planetarium", "stargazing", "dinosaur", "dinosaurs", "ciencia"],
      text: ["science", "STEM", "STEAM", "robotics", "robots", "coding", "computer programming",
        "programming class", "engineering", "chemistry", "physics", "biology", "astronomy", "planetarium",
        "science fair", "science experiment", "science experiments", "hands-on experiments", "3D printing",
        "3-D printing", "microscope", "microscopes", "dinosaur", "dinosaurs", "space exploration", "eclipse",
        "rocket", "rockets", "telescope", "telescopes"],
      ask: ["stem", "science", "experiments", "robots"],
      not: ["stem (cell|cells|cutting|cuttings|ginger)", "political science", "science fiction", "rocket science", "experiment with"],
    },
    technology: {
      kind: "topic",
      title: ["technology", "tech", "computer", "computers", "smartphone", "smartphones", "iphone", "ipad",
        "android", "laptop", "laptops", "internet", "email", "social media", "excel", "spreadsheet",
        "spreadsheets", "online safety", "cybersecurity", "AI", "VR", "virtual reality", "drone", "drones",
        "3D printer", "digital", "tecnología", "zoom (basics|101|class|tutorial|training|help)"],
      text: ["technology", "tech help", "tech support", "tech time", "computer class", "computer basics",
        "computer help", "computer skills", "smartphone", "smartphones", "iphone", "ipad", "laptop", "laptops",
        "email basics", "internet basics", "digital literacy", "social media", "microsoft excel", "excel basics",
        "spreadsheet", "spreadsheets", "microsoft word", "microsoft office", "google docs", "google drive",
        "cybersecurity", "online safety", "internet safety", "AI", "artificial intelligence", "3D printer",
        "3-D printer", "virtual reality", "VR", "drone", "drones", "VR headsets"],
      // Help with a phone or a computer: "help with my phone", "learn to use a tablet".
      ask: ["help with (my|a)? (phone|cell phone|smartphone|iphone|tablet|ipad|computer|laptop|email|kindle)", "learn (to|how to) use (a|my)? (tablet|phone|smartphone|iphone|ipad|computer|laptop|email)", "tablet help", "tech help", "technology help", "smartphone help", "iphone help", "computers", "tech", "phone help", "computer help"],
      not: ["computer (based|adaptive)", "computer-based", "computer-adaptive", "digital (sign|signs)", "tech week"],
    },
    health: {
      kind: "topic",
      title: ["health", "wellness", "blood pressure", "flu", "vaccine", "vaccines", "mental health", "meditation",
        "mindfulness", "nutrition", "diabetes", "dementia", "alzheimer's", "caregiver", "caregivers", "CPR",
        "first aid", "narcan", "grief", "bereavement", "support group", "blood drive", "hearing", "covid",
        "salud"],
      text: ["health fair", "health talk", "health workshop", "health clinic", "health screening",
        "health screenings", "wellness (class|program|workshop|fair|check)", "blood pressure (check|checks|screening|clinic)",
        "flu shot", "flu shots", "flu clinic", "vaccine clinic", "vaccination clinic",
        "covid (vaccine|vaccines|booster|boosters|test|testing|shot|shots)", "mental health", "meditation",
        "mindfulness", "nutrition", "diabetes", "dementia", "alzheimer's", "caregiver support",
        "caregiver workshop", "caregiving", "blood drive", "CPR", "first aid", "narcan", "naloxone",
        "hearing screening", "hearing loss", "vision screening", "support group", "grief", "bereavement",
        "fall prevention", "healthy aging", "stress relief", "health insurance", "feria de salud"],
      ask: ["health", "wellness", "medical", "doctor"],
      not: ["(board|department) of health", "health department", "financial health", "health of the",
        "covid (precautions|protocols|guidelines|policy|policies)", "hearing (room|officer|on the)",
        "(public|zoning|court|budget|planning|board|council|disciplinary|appeal|appeals|parole|variance|tax|special|open) (hearing|hearings)",
        "hearing (on|about|regarding|re|for the|to consider|date|dates|schedule)"],
    },
    language: {
      kind: "topic",
      // "French Conversation Circle", "Spanish conversation group"; not "A Conversation with the Mayor".
      title: ["ESOL", "en español", "en espanol", "bilingüe", "in (spanish|french|italian|german|mandarin|chinese|cantonese|japanese|korean|arabic|russian|portuguese|hebrew|hindi|polish|vietnamese|tagalog|haitian creole|creole|greek|asl|sign language)", "(spanish|french|italian|german|mandarin|chinese|japanese|korean|arabic|russian|portuguese|hebrew|hindi|english|latin|greek|polish|vietnamese|tagalog|asl|sign language) conversation", "ESL", "English class", "language", "languages", "sign language", "ASL", "bilingual",
        "citizenship", "learn spanish", "spanish class", "french class", "inglés", "idiomas", "(spanish|french|italian|german|mandarin|chinese|japanese|korean|arabic|russian|portuguese|hebrew|hindi|english|latin|greek|polish|vietnamese|tagalog|asl|sign language) for (kids|children|toddlers|beginners|adults|families|teens|everyone|little ones|preschoolers|travelers|travellers|babies)", "learn (spanish|french|italian|german|mandarin|chinese|japanese|korean|arabic|russian|portuguese|hebrew|hindi|english|latin|greek|polish|vietnamese|tagalog|asl|sign language)"],
      text: ["ESOL", "en español", "en espanol", "bilingüe", "bilingual", "in (spanish|french|italian|german|mandarin|chinese|cantonese|japanese|korean|arabic|russian|portuguese|hebrew|hindi|polish|vietnamese|tagalog|haitian creole|creole|greek|asl|sign language)", "(spanish|french|italian|german|mandarin|chinese|japanese|korean|arabic|russian|portuguese|hebrew|hindi|english|latin|greek|polish|vietnamese|tagalog|asl|sign language) conversation", "ESL", "English as a second language", "English conversation", "English class", "English classes", "language exchange",
        "language class", "language classes", "Spanish class", "French class", "learn Spanish", "learn English",
        "learn French", "citizenship class", "citizenship test", "sign language", "ASL", "foreign language",
        "language learning", "clases de (inglés|español)", "(spanish|french|italian|german|mandarin|chinese|japanese|korean|arabic|russian|portuguese|hebrew|hindi|latin|greek|polish|vietnamese|tagalog|asl|sign language) for (kids|children|toddlers|beginners|adults|families|teens|everyone|little ones|preschoolers|travelers|travellers|babies)", "learn (italian|german|mandarin|chinese|japanese|korean|arabic|russian|portuguese|hebrew|hindi|latin|greek|polish|vietnamese|tagalog|asl|sign language)"],
      ask: ["esol", "english as a second language", "english class", "english classes", "in (spanish|french|italian|german|mandarin|chinese|cantonese|japanese|korean|arabic|russian|portuguese|hebrew|hindi|polish|vietnamese|tagalog|haitian creole|creole|greek|asl|sign language)", "en español", "en espanol", "bilingual", "bilingüe", "(for)? (spanish|french|italian|german|mandarin|chinese|cantonese|japanese|korean|arabic|russian|portuguese|hebrew|hindi|polish|vietnamese|tagalog|haitian creole|creole|greek|asl|sign language) speakers", "(spanish|french|italian|german|mandarin|chinese|cantonese|japanese|korean|arabic|russian|portuguese|hebrew|hindi|polish|vietnamese|tagalog|haitian creole|creole|greek|asl|sign language) speaking", "(spanish|french|italian|german|mandarin|chinese|cantonese|japanese|korean|arabic|russian|portuguese|hebrew|hindi|polish|vietnamese|tagalog|haitian creole|creole|greek|asl|sign language)-speaking", "(spanish|french|italian|german|mandarin|chinese|japanese|korean|arabic|russian|portuguese|hebrew|hindi|english|latin|greek|polish|vietnamese|tagalog|asl|sign language) conversation", "languages", "learn english", "esl", "english lessons", "spanish lessons", "(spanish|french|italian|german|mandarin|chinese|japanese|korean|arabic|russian|portuguese|hebrew|hindi|english|latin|greek|polish|vietnamese|tagalog|asl|sign language) (class|classes|lessons|for kids|for children|for beginners|for adults)", "learn (spanish|french|italian|german|mandarin|chinese|japanese|korean|arabic|russian|portuguese|hebrew|hindi|english|latin|greek|polish|vietnamese|tagalog|asl|sign language)"],
      not: ["(english)? language arts", "(body|programming|legal|plain|strong|foul) language"],
    },
    volunteer: {
      kind: "topic",
      title: ["volunteer", "volunteers", "volunteering", "day of service", "service day", "cleanup", "clean-up",
        "community service", "voluntarios"],
      text: ["volunteering", "volunteers needed", "volunteers wanted", "volunteer opportunity",
        "volunteer opportunities", "call for volunteers", "seeking volunteers", "looking for volunteers",
        "volunteer orientation", "volunteer training", "volunteer day", "volunteer with us", "service project",
        "community service", "cleanup day", "clean-up day", "park cleanup", "river cleanup", "beach cleanup",
        "litter pickup", "community cleanup", "blood drive", "day of service",
        "help (us)? (clean|plant|pack|sort|serve)"],
      ask: ["volunteering", "volunteer", "help out", "give back"],
      not: ["volunteer (fire|firefighter|firefighters|ambulance)", "volunteer-run", "volunteer-led",
        "volunteer run", "volunteer led", "volunteers (must|will) (register|repair|staff|lead)"],
    },
    charity: {
      kind: "topic",
      title: ["fundraiser", "fundraising", "benefit", "charity", "food drive", "coat drive", "toy drive", "book drive",
        "donation drive", "clothing drive", "blood drive", "telethon", "walkathon", "auction", "recaudación"],
      text: ["fundraiser", "fundraising", "raise (money|funds)", "raises (money|funds)", "raising (money|funds)",
        "help us raise", "proceeds (benefit|support|go to|will go to|will benefit|will support)", "all proceeds",
        "benefit (concert|dinner|show|night|gala|performance|sale|breakfast|auction|walk|run)", "silent auction",
        "charity", "charitable", "donation drive", "food drive", "coat drive", "toy drive", "book drive",
        "clothing drive", "school supply drive", "diaper drive", "collecting donations",
        "bring (a)? (canned|non-perishable|nonperishable) (food|goods|item|items)", "non-perishable"],
      ask: ["charity", "fundraiser", "fundraisers", "donate", "donating", "good cause"],
      not: ["benefits", "benefit from", "(medicare|social security|veterans|employee|tax) benefit"],
    },
    "support groups": {
      kind: "topic",
      title: ["support group", "support circle", "support meeting", "grief group", "bereavement group",
        "caregiver support", "peer support", "recovery meeting", "AA meeting", "Al-Anon", "grupo de apoyo"],
      text: ["support (and|&) education for (people|those|individuals|families|anyone) (living with|affected by|with|caring for)", "support group", "support circle", "peer support", "peer-led support", "recovery meeting",
        "twelve-step", "12-step", "grupo de apoyo"],
      // Grief in plain words: "lost my husband", "since my dad died" (not "lost my keys").
      ask: ["(mom|moms|mothers|mommy|dad|dads|fathers|parent|parents|parenting) (group|club)", "parent support",
        "lost my (husband|wife|mom|mother|dad|father|son|daughter|child|baby|partner|spouse|parent|parents|brother|sister|grandmother|grandfather|grandma|grandpa|best friend|loved one)",
        "since my (husband|wife|mom|mother|dad|father|son|daughter|partner|brother|sister) (died|passed away)",
        "my (husband|wife|mom|mother|dad|father|son|daughter|partner) (died|passed away)", "grieving", "bereavement", "bereaved",
        "widow", "widows", "widowed", "widower", "widowers", "loss of a loved one", "coping with loss", "support group",
        "support groups", "grief", "recovery", "someone to talk to", "people to talk to",
        "(a|some)? group to talk to", "grief group", "grief groups", "caregiver support", "caregivers support"],
    },
    holiday: {
      kind: "topic",
      title: ["las posadas", "posadas", "eid-al-fitr", "eid al-fitr", "eid al fitr", "eid-al-adha", "eid al-adha", "eid al adha", "eid ul-fitr", "hanukah", "hanuka", "hannukah", "hannukkah", "chanuka", "chanukkah", "kwanza", "valentines", "st pattys",
        "st paddys", "st pattys day", "st paddys day", "mlk day", "holiday", "holidays", "christmas", "hanukkah", "chanukah",
        "kwanzaa", "diwali", "lunar new year",
        "chinese new year", "new year's eve", "new year's day", "easter", "passover", "halloween",
        "thanksgiving", "fourth of july", "4th of july", "independence day", "memorial day", "veterans day",
        "juneteenth", "valentine's day", "st patrick's day", "mother's day", "father's day", "eid", "ramadan",
        "rosh hashanah", "yom kippur", "día de los muertos", "dia de muertos", "cinco de mayo", "solstice",
        "tree lighting", "menorah lighting", "santa", "trick-or-treat", "trunk or treat", "egg hunt",
        "navidad", "wreath", "wreaths", "wreath making", "gingerbread", "ornament making", "ornament workshop", "holiday ornaments", "dreidel", "latkes", "ugly sweater", "yule log", "nutcracker"],
      text: ["las posadas", "eid-al-fitr", "eid al-fitr", "eid-al-adha", "eid al-adha", "(ready|celebrate|prepare) for (thanksgiving|christmas|hanukkah|halloween|kwanzaa|the holidays)", "hanukah", "hannukah", "hannukkah", "chanuka", "chanukkah", "kwanza", "valentines day", "st pattys day",
        "st paddys day", "mlk day",
        "holiday (party|celebration|concert|market|fair|craft|crafts|program|show|sing-along|festival|lights|parade|open house|movie|stories|storytime|story time|tea|bazaar)",
        "christmas", "hanukkah", "chanukah", "kwanzaa", "diwali", "lunar new year", "chinese new year",
        "new year's eve", "easter egg", "egg hunt", "passover seder", "halloween", "thanksgiving dinner",
        "fourth of july", "4th of july", "juneteenth", "valentine's day", "st patrick's day", "día de los muertos",
        "dia de muertos", "cinco de mayo", "tree lighting", "menorah lighting",
        "visit with santa", "photos with santa", "trick-or-treat", "trick or treat", "trunk or treat", "wreath making", "wreath-making", "make a wreath", "gingerbread (house|houses|cookies|cookie|man|men|village)", "ornament making", "make an ornament", "holiday ornaments"],
      // Names as people spell them ("a chanuka party", "st paddys parade").
      ask: ["eid", "las posadas", "posadas", "hanukah", "hanuka", "hannukah", "hannukkah", "chanukah", "chanuka", "chanukkah", "kwanzaa", "kwanza", "new years",
        "new years eve", "valentines", "valentines day", "st patricks day", "st pattys", "st paddys",
        "saint (patricks|pattys|paddys) day", "mlk", "mlk day",
        "valentine (party|card|craft|dance|tea|social|event)", "holiday", "holidays", "christmas", "halloween", "hanukkah", "thanksgiving", "new year's"],
      not: ["(solstice|equinox) (sunrise|sunset|morning|day)? (hike|walk|paddle)", "(christmas|holiday|new years|new years day|first day) (bird count|count|hike|paddle)", "(closed|close|closes|closing) (for|on) (the)? (holiday|holidays|christmas|thanksgiving|easter|new year's)",
        "in observance of", "holiday (hours|schedule|closing|closings|closure|closures)", "holiday inn", "(christmas|xmas|holiday) tree (recycling|pickup|pick-up|collection|disposal|drop-off|chipping|removal)"],
    },
    talks: {
      kind: "topic",
      title: ["talk", "talks", "lecture", "presentation", "panel", "q&a", "seminar", "symposium", "forum",
        "speaker series", "guest speaker", "author talk", "fireside chat", "conferencia", "charla"],
      text: ["curator (talk|talks)", "encore presentation", "(a|an) (illustrated|indoor|special|short|brief|virtual)? presentation (on|about|by|of)", "lecture", "lecture series", "panel discussion", "guest speaker", "keynote", "keynote speaker",
        "speaker series", "author talk", "seminar", "symposium", "fireside chat", "presentation by", "talk by",
        "(a|the) talk (on|about|by|with)", "gives a talk", "will speak", "will speak about", "slideshow",
        "slide show", "slide presentation", "question and answer session", "charla", "conferencia"],
      ask: ["talks", "lectures", "speaker", "speakers", "presentation", "q&a"],
      not: ["(spanish|french|italian|german|mandarin|chinese|cantonese|japanese|korean|arabic|russian|portuguese|hebrew|hindi|polish|vietnamese|tagalog|haitian creole|creole|greek|asl|sign language|english) (speakers|speaking)", "solar panel", "solar panels", "panel of judges", "talk show"],
      // "Talk to a lawyer", "come talk with neighbors": a verb.
      before: [talkVerb],
    },
    // A gathering to meet people: a meetup, a social, a coffee hour, a
    // conversation group. "A great way to meet new people" in a
    // description is a passing word, so only the question side reads it.
    social: {
      kind: "topic",
      title: ["meetup", "meet-up", "social", "socials", "social hour", "ice cream social", "coffee hour",
        "coffee and conversation", "conversation group", "conversation circle", "conversation hour", "get-together",
        "newcomers club", "(singles|community|neighborhood|neighbourhood|newcomers|holiday) mixer", "friendship circle",
        "social club"],
      text: ["social hour", "ice cream social", "coffee hour", "coffee and conversation", "conversation group",
        "conversation circle", "(singles|community|neighborhood|neighbourhood|newcomers) mixer"],
      ask: ["meetup", "meetups", "meet up", "meet-up", "meet-ups", "get-together", "get-togethers", "get together",
        "meet people", "meet new people", "make friends", "make new friends", "socialize", "socialise", "socializing",
        "social", "social events", "social gatherings", "something social", "mingle"],
      not: ["social (media|security|services|service|studies|justice|work|worker|workers|skills|emotional|distancing|anxiety|issues|change|impact|network|networks|networking|norms|history|science|sciences|enterprise|entrepreneurship|determinants|cue|cues|story|stories)",
        "meet up (for|at|before|after) (the|a|an)", "(on|via|through) meetup", "meetup (com|app)"],
    },
    market: {
      kind: "topic",
      title: ["market", "bazaar", "flea market", "rummage sale", "yard sale", "garage sale", "tag sale", "book sale",
        "plant sale", "bake sale", "craft fair", "craft show", "vendor fair", "swap meet", "mercado", "sale"],
      text: ["farmers market", "flea market", "craft fair", "craft market", "holiday market", "bazaar",
        "rummage sale", "yard sale", "garage sale", "tag sale", "book sale", "plant sale", "bake sale",
        "swap meet", "artisan market", "makers market", "vendor fair", "thrift sale", "estate sale",
        "night market", "street market", "mercado", "local vendors", "vendors will (be|sell)"],
      ask: ["markets", "shopping", "vendors", "flea market"],
      not: ["(stock|housing|job|real estate|labor) market", "market (value|rate|price|street|st)",
        "fair market value", "for sale by", "on sale"],
    },
    festival: {
      kind: "topic",
      title: ["festival", "fest", "fair", "carnival", "parade", "street fair", "block party",
        "jamboree", "fireworks", "feria", "festival de"],
      text: ["festival", "carnival", "parade", "street fair", "county fair", "the fair", "block party",
        "jamboree", "fireworks", "festivities"],
      ask: ["festivals", "fairs", "parade", "parades", "street fair", "fiesta", "fiestas"],
      // "Main Street Parade Karaoke": a night named after a parade.
      after: [/^\s+(?:\S+\s+)?(?:karaoke|trivia|bingo|playlist|dance party)\b/i],
      not: ["(job|career|college|science|health|resource|vendor|craft|book|benefits|employment|transfer|housing) fair",
        "fair (housing|trade|price|share|use|market value|labor|chance|play|warning|amount|weather|street|st|avenue|ave|road|rd|lane|ln|oaks|haven|grounds|game)",
        "fair and square", "feria de (salud|empleo|trabajo)"],
    },
    careers: {
      kind: "topic",
      title: ["career", "careers", "job", "jobs", "resume", "résumé", "hiring", "interview", "interviews",
        "employment", "workforce", "linkedin", "job fair", "empleo"],
      text: ["job fair", "career fair", "career day", "career night", "career exploration", "career development",
        "career workshop", "career services", "career counseling", "career readiness", "job search",
        "job seeker", "job seekers", "job application", "job applications", "resume writing", "resume help",
        "resume workshop", "resume review", "interview skills", "mock interview", "mock interviews",
        "hiring event", "job training", "workforce development", "networking event", "linkedin",
        "entrepreneurship", "small business (workshop|seminar|class|counseling|startup|basics)",
        "feria de empleo"],
      ask: ["resume", "resumes", "work on (your|my)? resume", "job fair", "jobs", "job", "career", "careers", "job hunting", "employment", "hiring"],
      not: ["odd jobs", "inside job", "nose job", "job well done", "(hearing|board|council) interview"],
    },
    finance: {
      kind: "topic",
      title: ["tax", "taxes", "finance", "finances", "financial", "money", "budget", "budgeting", "investing",
        "retirement", "estate planning", "social security", "medicare", "credit", "homebuying", "home buying",
        "impuestos"],
      text: ["tax help", "tax preparation", "tax prep", "income tax", "tax return", "tax returns",
        "financial literacy", "financial planning", "personal finance", "retirement planning", "budgeting",
        "investing", "estate planning", "social security", "money management", "credit score",
        "identity theft", "homebuying", "first-time homebuyer", "home buyer", "home buyers",
        "medicare (basics|enrollment|counseling|plans|options)", "saving money", "save money"],
      ask: ["money", "taxes", "finance", "financial help", "budget"],
      not: ["on a (budget|tight budget|shoestring|shoestring budget)", "(plus|including|incl) (tax|taxes)", "(tax|taxes) (included|extra|not included)",
        "tax (exempt|deductible)", "property (tax|taxes)", "extra credit", "credit card accepted",
        "(cash|credit|debit) (card|cards)? (only|accepted)", "budget (hearing|meeting|vote|workshop) (of|for) the", "retirement (party|celebration|reception|luncheon|lunch|dinner|gathering|send-off|sendoff|open house|tea|toast|brunch)", "credit recovery", "(class|course|college|school|extra) credit",
        "(cost|costs|costing|pay|paying|spend|spending) (money|any money|no money|nothing)"],
    },
    animals: {
      kind: "topic",
      // "Animal Encounter", "Animal Tracks"; "animal" alone may be part of a band's name.
      title: ["animal (encounter|encounters|interaction|interactions|ambassador|ambassadors|show|visit|visits|program|programs|tales|stories|tracks|yoga|friends|care|rescue|shelter|feeding|habitat|habitats|adventure|adventures|meet and greet|discovery|exploration|science)", "dog", "dogs", "puppy", "puppies", "cat", "cats", "kitten", "kittens", "pet", "pets",
        "animals", "horse", "horses", "alpaca", "alpacas", "llama", "llamas", "goat", "goats", "petting zoo",
        "reptile", "reptiles", "animales", "mascotas"],
      text: ["therapy dog", "therapy dogs", "read to a dog", "read to dogs", "pet adoption", "adopt a pet",
        "animal shelter", "dog show", "farm animals", "petting zoo", "reptile", "reptiles", "birds of prey",
        "raptor", "raptors", "animal ambassadors", "live animals", "meet the animals",
        "adoptable (dogs|cats|pets|animals)"],
      ask: ["pets", "animals", "dogs", "cats", "petting zoo"],
      not: ["animal crossing", "(hot|corn|top) dog", "dog days", "dog-eared", "pet peeve", "no (pets|dogs)",
        "(pets|dogs) (are)? not (allowed|permitted)", "service (animal|animals|dog|dogs)", "cat scan",
        "(pets|dogs) welcome", "pet-friendly", "dog-friendly", "leashed dogs", "well-behaved dogs",
        "copy cat", "copycat", "cat in the hat", "pet sounds"],
    },
    // -------------------------------------------------------------- audience
    // Who an event is for. The names are the search's groups of people
    // (web/calendar/search.js): families, babies, young (toddlers and
    // preschoolers), kids (school age), tweens, teens, adults, older (older
    // adults, "seniors"). An event's stated fields count first (audience,
    // ages, age_min, age_max: see audienceOfFields); its words count only as
    // plain statements: a title word, or a strong phrase in the description.
    // A group named in a price ("Kids eat free", "$5 for seniors"), after
    // "no" or "not", or as someone else's ("parents of children ages 5-10")
    // does not count.
    families: {
      kind: "audience",
      title: ["family", "families", "family friendly", "kid friendly", "kids friendly", "child friendly", "all ages",
        "parent and child", "parent-child", "parents and children", "adult and child", "caregiver and child",
        "(grown-up|grownup|grown-ups|grownups) and me", "(mommy|mommies|daddy|mama|papa) and me", "intergenerational",
        "(grandparents|grandparent|grandma|grandpa|grandmas|grandpas) and (grandkids|grandchildren|grandkid|grandchild|me)",
        "(daddy|dad|father|mommy|mom|mother) (and)? (daughter|son|daughters|sons)",
        "familia", "familias", "en familia"],
      text: ["for (the)? families", "for (the|your)? (whole|entire) family", "(bring|brings) (the|your)? (whole|entire) family",
        "fun for (the)? (whole|entire)? family", "fun for all ages", "family friendly", "kid friendly", "kids friendly",
        "child friendly", "families (are)? welcome", "families with (young)? (children|kids|little ones|toddlers)",
        "for all ages", "all ages (are)? welcome", "open to all ages", "(suitable|appropriate|great|perfect|fun) for all ages",
        "(kids|children|child|toddlers|little ones|babies|infants) (and|with) (their|a|an) (grown-ups|grownups|grown-up|grownup|caregivers|caregiver|parents|parent|adult|adults|family|families)",
        "(parents|caregivers|grown-ups|grownups) (and|with) (their)? (kids|children|child|little ones|toddlers|babies)",
        "parent and child", "parent-child", "adult and child", "intergenerational", "en familia",
        "(and|with) (their|a|an|your) (grown-up|grown-ups|grownup|grownups)",
        // "Child and caregiver", "a parent or caregiver with a child".
        "(child|children|kids|kid|toddler|toddlers|baby|babies) (and|with) (caregiver|caregivers|grownup|grownups|parent|parents|guardian|guardians)",
        "(caregiver|caregivers|parent|parents|guardian|guardians|grownup|grownups) with (a|their|your)? (child|children|kid|kids|toddler|toddlers|baby|babies)",
        "(grandparents|grandparent) and (grandkids|grandchildren)",
        "para toda la familia", "para (las)? familias"],
      // Parents asking ("events for dads", "a new moms club"); new parents are
      // also `babies`, a parents' group also `support groups`.
      ask: ["moms", "mothers", "dads", "fathers", "parents", "new (parents|moms|mothers|dads|fathers)",
        "(expecting|expectant) (parents|moms|mothers)",
        "(mom|moms|mothers|mommy|dad|dads|fathers|parent|parents|parenting) (group|club)", "parent support", "family", "families",
        "family friendly", "kid friendly", "kids friendly", "child friendly", "all ages",
        "for (the)? (whole|entire)? family", "with (the|my|our)? (kids|kid|children|child|grandkids|grandchildren|grandson|grandsons|granddaughter|granddaughters|family)",
        "(me|us) and (the|my|our) (kids|children|grandkids)", "parent and child", "intergenerational", "en familia"],
      not: ["(supports|support|serves|serving|helps|helping|benefits|benefiting|benefitting|assists|assisting) (families|children|kids)", "(parents|parent|moms|mothers|dads|fathers) of", "(mothers|fathers|moms|dads) day", "founding fathers",
        "(parent|parents) (night|teacher|orientation|council|university|academy|workshop|education|only|meeting|conference|association)",
        "(moms|mothers|dads|fathers|parents) (night|nights) out", "mother nature", "family (history|histories|tree|trees|court|law|band|caregiver|caregivers|caregiving|planning|medicine|practice|physician|doctor|dentistry|business|businesses|estate|farm|feud|reunion|reunions|photo|photos|photograph|photographs|pictures|recipe|recipes|stories|heirloom|heirlooms|papers|records|documents|archives|letters|services|service|support|resource|resources|therapy|counseling|counselling|violence|leave|member|members|room|dollar|style|owned|run|name|names|search|research|genealogy|matters|promise)",
        "(families|family) of", "single family", "(families|family) in need"],
    },
    babies: {
      kind: "audience",
      title: ["baby", "babies", "infant", "infants", "newborn", "newborns", "lapsit", "lap sit", "bebés"],
      text: ["for (babies|infants|newborns)", "(babies|infants) and (their)? (caregivers|caregiver|parents|parent|grown-ups|grownups|families)",
        "lapsit", "lap sit", "para bebés"],
      ask: ["new (parents|moms|mothers|dads|fathers)", "(expecting|expectant) (parents|moms|mothers)", "baby", "babies", "infant",
        "infants", "newborn", "newborns", "lapsit", "for (my|our|the)? (baby|babies|infant|newborn)", "bebés"],
      not: ["baby (boomer|boomers|shower|showers|blues|carrots|back|grand|food|gear|clothes|clothing|items|supplies|formula|wipes|sitter|sitters|sitting|proofing|teeth|steps)",
        // Young animals: "Baby Lambs", "meet the farm babies".
        "baby (goat|goats|animal|animals|chick|chicks|lamb|lambs|duck|ducks|duckling|ducklings|bunny|bunnies|rabbit|rabbits|piglet|piglets|pig|pigs|turtle|turtles|owl|owls|bird|birds|alpaca|alpacas|calf|calves|cow|cows|goslings|deer|seal|seals|shark|sharks|sheep|horse|horses|foal|foals|kittens|puppies|plants|plant|greens|spinach|kale|carrot)",
        "(farm|barnyard|spring|animal) (babies|baby)"],
    },
    young: {
      kind: "audience",
      title: ["toddler", "toddlers", "preschool", "preschooler", "preschoolers", "pre-k", "pre-school", "little ones", "tots",
        "young children", "early childhood", "early learners", "wee ones", "pequeños"],
      text: ["for (toddlers|preschoolers|little ones|young children|wee ones)",
        "(toddlers|preschoolers|little ones|young children) and (their)? (caregivers|caregiver|parents|parent|grown-ups|grownups|families|adults|adult)",
        "toddler friendly", "preschool age", "preschool aged"],
      ask: ["(my|our|the) little one", "(my|our|the) little ones", "toddler", "toddlers", "preschool", "preschooler", "preschoolers", "pre-k", "little ones", "little kids", "young children",
        "young kids", "tots", "for (my|our|the)? (toddler|toddlers|preschooler|little one|little ones)"],
      not: ["tater (tots|tot)", "preschool (open house|registration|enrollment|enrolment|teacher|teachers|staff|director|board|fair|application|applications)",
        "early childhood (educators|educator|teachers|teacher|professionals|staff|conference|workshop|workshops|providers)"],
    },
    kids: {
      kind: "audience",
      title: ["kids", "kid", "children", "child", "childrens", "school age", "grade schoolers", "big kids", "niños", "niñas", "infantil"],
      text: ["for (kids|children)", "(kids|children) (ages|aged|age|in grades|in grade|in kindergarten)",
        "for school age (kids|children)", "school age (kids|children)",
        "(kids|childrens) (program|programs|activity|activities|craft|crafts|corner|zone|area|club|class|classes|workshop|workshops|event|events)",
        "in the childrens (room|area|department|library|wing)", "boys and girls", "girls and boys",
        "elementary (school)? (students|kids|age|aged)", "grade schoolers", "para niños"],
      // Grandchildren are kids, also beside "with" (a family).
      ask: ["grandkids", "grandkid", "grandchildren", "grandchild", "grandson", "grandsons", "granddaughter", "granddaughters", "kids", "kid", "children", "child", "childrens", "for (my|our|the)? (kids|kid|children|child|grandkids|grandchildren|grandson|granddaughter)",
        "school age", "grade schoolers", "elementary", "big kids", "niños"],
      not: ["(supports|serves|serving|helps|helping|benefits|benefiting|benefitting|assists|assisting) (families with)? (children|kids)", "(kids|kid|childrens|children|child) (menu|menus|meal|meals)", "kids eat free", "(kids|children|child) in need", "child care", "child abuse", "child support", "child (safety|car|passenger) (seat|seats)",
        "child labor", "inner child", "(kids|children|childrens) consignment",
        "childrens (hospital|hospitals|home|services|service|book author|book authors|book illustrator|book illustrators|book writers|book writing|literature|writers|writing)",
        "adult (child|children)", "kid gloves"],
      // What a book or an award is for, not who comes: "a prize for the
      // year's best picture book for children".
      before: ["picture book", "picture books", "literature", "award", "awards", "medal", "prize", "prizes", "author", "authors",
        "illustrator", "illustrators", "written", "illustrated"],
    },
    tweens: {
      kind: "audience",
      title: ["tween", "tweens", "preteen", "preteens", "pre-teen", "pre-teens", "middle schoolers", "middle school students"],
      text: ["for (tweens|preteens|pre-teens)", "tweens (ages|aged|age|in grades)", "middle schoolers", "middle school students"],
      ask: ["tween", "tweens", "preteen", "preteens", "pre-teen", "middle schoolers", "middle school students", "for (my|our|the)? (tween|tweens|preteen)"],
    },
    teens: {
      kind: "audience",
      title: ["teen", "teens", "teenager", "teenagers", "teenage", "young adult", "young adults", "YA", "high schoolers",
        "high school students", "jóvenes", "adolescentes"],
      text: ["open to (both)? (teens|teenagers) (and|or) (adults|grown-ups|parents|seniors)", "(teens|teenagers) and adults (are)? welcome", "for (teens|teenagers|young adults)", "teens (ages|aged|age|in grades)", "for (tweens|teens) and (teens|tweens)",
        "teen (program|programs|night|nights|lounge|room|advisory board|advisory group|volunteers|volunteer|book club|club|space|zone|area|event|events|workshop|workshops)",
        "(high school|middle and high school) students", "high schoolers", "teens (are)? welcome", "para jóvenes", "para adolescentes"],
      ask: ["high school kids", "high school age", "high-schoolers", "teen", "teens", "teenager", "teenagers", "teenage", "for (my|our|the)? (teen|teens|teenager|teenagers)", "youth",
        "young adult", "young adults", "high schoolers", "high school students", "jóvenes", "adolescentes"],
    },
    adults: {
      kind: "audience",
      title: ["adult", "adults", "adults only", "grown-ups", "grownups", "adultos"],
      text: ["for adults", "adults only", "(for|open to) adults (ages|aged|age)?",
        "this (program|event|class|workshop|session|series|group) is for adults", "(geared|designed|intended) (toward|towards|for) adults",
        "adult (program|programs|class|classes|workshop|workshops|book club|book group|craft|crafts|coloring|education|learners|night|nights|series)",
        "grown-ups only", "para adultos"],
      // A night out without the kids, "date night" (never a date), college
      // students. ("No kids" and "kid-free" stay a group left out.)
      ask: ["date night", "date nights", "(night|evening) out without (the|my)? (kids|children)", "just (adults|grown-ups|grown ups|grownups)", "college (kids|students|student)", "university students", "adult", "adults", "adults only", "grown ups", "grown-ups", "grownups", "for adults", "for grown-ups", "adultos"],
      not: ["young (adult|adults)", "adult (and|&) child", "adult child", "adult children", "adult (day|daycare)",
        "adult (supervision|chaperone|chaperones)", "(with|by) (an|a|one) adult", "accompanied by (an|a)? (adult|adults|parent)",
        "(adult|adults) (must|needs to|need to|should) (accompany|attend|stay|remain|be present|be with)"],
    },
    older: {
      kind: "audience",
      title: ["senior", "seniors", "senior citizens", "older adults", "older adult", "elders", "elderly", "retirees", "golden age",
        "personas mayores", "adultos mayores", "tercera edad"],
      text: ["for (seniors|older adults|senior citizens|retirees|elders)", "(seniors|older adults) (ages|aged|age)",
        "senior citizens", "older adults", "seniors (are)? welcome",
        "senior (center|centre|program|programs|lunch|luncheon|club|exercise|fitness|yoga|social|socials|services|living|housing)",
        "para personas mayores"],
      // A grandparent asked about, or an older person's age (in agesInQuestion).
      ask: ["grandma", "grandpa", "grandmother", "grandfather", "granny", "senior", "seniors", "senior citizens", "older adults", "older adult", "older folks", "older people", "elderly", "retirees",
        "for (my|our|the)? (grandma|grandpa|grandmother|grandfather|grandparents)", "personas mayores", "adultos mayores"],
      // A school's seniors: "Senior Night", "senior prom".
      after: ["(high|night|nights|prom|class|trip|portraits|portrait|pictures|picture|photos|photo|awards|award|banquet|recognition|recital|recitals|project|projects|showcase|day|game|games|sunrise|scholarship|scholarships|pastor|director|manager|vice president|partner|fellow|staff|editor|associate|engineer|year|seminar|thesis|capstone|parade|send-off|sendoff)"],
      before: ["high school", "graduating", "varsity", "college", "school", "honoring", "honoring our", "celebrating our", "caring for",
        "care for", "caregivers of", "children of", "parents of", "our graduating"],
      not: ["(grandmas|grannys) (recipe|cookie|kitchen|attic|quilt|garden)"],
    },
    // ----------------------------------------------------------------- places
    // What kind of place an event is held in, read from its location (or,
    // when that names none, its organizer), never from the description. In a
    // title or description these words after "at", "in"... mark a venue's
    // name ("at the Riverton Theater"), whose words give no topic. In a
    // question they count after "at", "in", "near"...: "at a bar". `weak`
    // words count only when no other place does.
    bar: {
      kind: "place",
      title: ["bar", "bars", "pub", "pubs", "tavern", "brewery", "brewing", "brewing company", "brewpub", "brew pub", "taproom",
        "tap room", "taphouse", "tap house", "saloon", "bar and grill", "winery", "distillery", "cidery", "meadery",
        "alehouse", "ale house", "beer garden", "biergarten", "wine bar", "cocktail lounge", "speakeasy", "growler", "growlers", "beer hall", "public house"],
      weak: ["lounge"],
      ask: ["pub", "pubs", "brewery", "breweries", "brewpub", "brewpubs", "taproom", "taprooms", "tavern", "taverns", "winery",
        "wineries", "distillery", "distilleries", "beer garden", "beer gardens", "beer hall", "beer halls", "taphouse", "taphouses", "cidery", "cideries", "tap room", "tap rooms", "craft beer", "craft beers", "local beer"],
      not: ["bar (association|exam|mitzvah|harbor|code|codes)",
        "(snack|salad|juice|coffee|espresso|oxygen|candy|granola|chocolate|protein|cereal|tool|grab|monkey|sand|space|status|menu|nav|navigation|title|scroll|towel|curtain|pull-up|parallel|horizontal|balance|raw|ballet|sushi|sundae|nacho|taco|toppings|hot chocolate|cocoa|mashed potato|ice cream) (bar|bars)",
        "(teen|student|students|faculty|staff|senior|seniors|family|community|study|reading|quiet|kids|youth|tween|parent|parents|patient|patients|visitor|visitors|member|members|vip|departure|airport|executive|employee|employees|game|gaming) lounge"],
    },
    library: {
      kind: "place",
      title: ["library", "libraries", "public library", "biblioteca", "bookmobile"],
      ask: ["library", "libraries", "biblioteca", "bookmobile"],
      not: ["(seed|tool|toy|law|digital|online|music|film|video|game|games|sample|samples|clip|photo|image|component|code|software|python|javascript|media) library",
        "library of things", "library park"],
    },
    park: {
      kind: "place",
      title: ["park", "parks", "state park", "nature preserve", "preserve", "nature center", "nature centre", "trail", "trails",
        "trailhead", "rail trail", "arboretum", "botanical garden", "botanical gardens", "public garden", "community garden",
        "garden", "gardens", "playground", "beach", "campground", "forest", "state forest", "woods", "farm", "orchard", "village green",
        "town green", "wildlife refuge", "wildlife sanctuary", "bird sanctuary", "nature sanctuary", "library park"],
      ask: ["parks", "nature preserve", "nature preserves", "preserves", "nature center", "nature centers", "playground",
        "playgrounds", "orchard", "orchards", "arboretum", "botanical garden", "botanical gardens", "farms"],
      not: [
        "(office|industrial|business|corporate|research|technology|tech|science|trailer|mobile home|car|retail|medical) park",
        "park (and|&) ride", "(park|parks) (department|dept|commission|commissioner|board|district|police|and recreation|& recreation|and rec|& rec|budget|staff|crew|crews)", "(park|gardens|woods|forest|green|farm|orchard) (apartments|senior living|assisted living|nursing|rehabilitation|rehab|retirement|condominiums|condos|estates|manor|commons|towers|plaza|mall|center|centre|elementary|middle|high|school|academy|hospital|medical|office|offices|hotel|inn|motel|country club|golf club|village)",
        "beer garden", "garden (center|centre|club|apartments|state|level|room|court|city)",
        "farm (bureau|stand|stands|store|supply|supplies|credit|insurance|equipment|to table)", "(online|data) farm"],
    },
    school: {
      kind: "place",
      title: ["school", "schools", "elementary", "elementary school", "middle school", "high school", "junior high",
        "intermediate school", "primary school", "preschool", "pre-school", "nursery school", "montessori"],
      ask: ["schools"],
      not: [
        "(sunday|home|music|dance|art|arts|driving|swim|swimming|cooking|culinary|language|karate|martial arts|ballet|bible|hebrew|religious|ski|surf|sailing|flight|acting|drama|riding|charm|film|beauty|summer|night|graduate|law|medical|nursing|business|cosmetology|barber|trade|tutoring|after) (school|schools)",
        "school (district|board) (office|offices|building|headquarters|administration)", "district office",
        // A district is an organizer, not a building: "Riverton Central School District".
        "school (district|districts)"],
    },
    "theater venue": {
      kind: "place",
      title: ["theater", "theatre", "theaters", "theatres", "playhouse", "opera house", "music hall", "concert hall",
        "performing arts center", "performing arts centre", "center for the performing arts", "auditorium", "cinema",
        "cinemas", "movie theater", "movie theatre", "amphitheater", "amphitheatre", "bandshell", "band shell", "teatro"],
      ask: ["theaters", "theatres", "playhouse", "cinema", "cinemas", "concert hall", "opera house"],
      not: [
        "(theater|theatre|playhouse) (company|companies|group|guild|players|troupe|ensemble|club|camp|camps|class|classes|workshop|workshops|program|programs|department|kids|arts|academy|school|festival|production|productions|night|nights|games|lovers)",
        "community (theater|theatre)", "home (theater|theatre)", "musical (theater|theatre)", "childrens (theater|theatre)",
        "puppet (theater|theatre)", "(theater|theatre) of the mind"],
    },
    "place of worship": {
      kind: "place",
      title: ["church", "churches", "chapel", "cathedral", "basilica", "temple", "synagogue", "mosque", "masjid", "parish",
        "parish hall", "parish center", "congregation", "fellowship hall", "meetinghouse", "friends meeting house",
        "kingdom hall", "gurdwara", "abbey", "monastery", "convent", "iglesia", "unitarian universalist"],
      ask: ["church", "churches", "synagogue", "synagogues", "temple", "temples", "mosque", "mosques", "house of worship",
        "houses of worship", "place of worship", "places of worship", "iglesia"],
      not: [],
    },
    museum: {
      kind: "place",
      title: ["museum", "museums", "museo", "history center", "heritage center", "science center", "historical society",
        "historic site", "house museum", "planetarium", "art museum", "gallery", "galleries", "art gallery"],
      ask: ["museum", "museums", "historical society", "planetarium", "science center", "gallery", "galleries"],
      not: ["museum (pass|passes)", "(photo|image|video|picture|shooting|peanut) gallery"],
    },
    restaurant: {
      kind: "place",
      title: ["restaurant", "restaurants", "diner", "bistro", "eatery", "pizzeria", "trattoria", "steakhouse", "grill", "brasserie",
        "cantina", "taqueria", "restaurante"],
      ask: ["restaurant", "restaurants", "diner", "diners", "bistro"],
      not: ["bar (and|&) grill"],
    },
    cafe: {
      kind: "place",
      title: ["cafe", "cafes", "coffee shop", "coffee shops", "coffeehouse", "coffee house", "coffee bar", "tea room", "tearoom",
        "tea house", "teahouse", "bakery", "bakeshop", "panadería"],
      ask: ["cafe", "cafes", "coffee shop", "coffee shops", "coffeehouse", "coffee house", "tea room", "bakery", "bakeries"],
      not: [],
    },
  };

  // ------------------------------------------------------------- matching

  // ("&" standing alone is read as "and": "Free & open to all", "Paint &
  // Sip"; "D&D", "Q&A" are words.)
  const TOKEN = /[\p{L}\p{N}]+(?:['’&][\p{L}\p{N}]+)*|&/gu;
  const MARK = /\p{M}/gu;
  const ASCII = /^[\x20-\x7e]*$/;
  function fold(s) {
    return ASCII.test(s) ? s.replace(/'/g, "") : s.normalize("NFD").replace(MARK, "").replace(/['’]/g, "");
  }
  // Spellings read as the usual word: "game nite", "trivia nite tonite".
  const SPELLINGS = new Map([["nite", "night"], ["nites", "nights"], ["tonite", "tonight"], ["2nite", "tonight"]]);
  function tokenize(text) {
    const out = [];
    TOKEN.lastIndex = 0;
    let m;
    while ((m = TOKEN.exec(text))) {
      const raw = fold(m[0]);
      const word = raw === "&" ? "and" : raw.toLowerCase();
      out.push({ raw, word: SPELLINGS.get(word) || word, start: m.index, end: m.index + m[0].length });
    }
    return out;
  }
  // What may stand between the words of one phrase.
  const JOIN = /^[\s,&/+'’-]+$/;
  const STOP = /[.!?;]/;
  // A text read once: its words, and what stands between word k-1 and k.
  function makeDoc(text) {
    const toks = tokenize(text),
      gaps = new Array(toks.length),
      join = new Array(toks.length);
    for (let k = 1; k < toks.length; k++) {
      gaps[k] = text.slice(toks[k - 1].end, toks[k].start);
      join[k] = JOIN.test(gaps[k]);
    }
    // The card game's name is written with a colon: "Magic: The Gathering".
    for (let k = 1; k + 1 < toks.length; k++)
      if (toks[k].word === "the" && toks[k - 1].word === "magic" && toks[k + 1].word === "gathering" && /^:\s*$/.test(gaps[k])) join[k] = true;
    return { text, toks, gaps, join };
  }
  const gapBefore = (doc, i) => (i > 0 ? doc.gaps[i] : null);
  const gapAfter = (doc, j) => (j < doc.toks.length ? doc.gaps[j] : null);

  // "a (b|c)? d" -> ["a b d", "a c d", "a d"]
  function expand(phrase) {
    let out = [""];
    for (const m of String(phrase).matchAll(/\(([^()]*)\)(\?)?|[^()]+/g)) {
      const options = m[1] !== undefined ? m[1].split("|").concat(m[2] ? [""] : []) : [m[0]];
      const next = [];
      for (const s of out) for (const o of options) next.push(s + o);
      out = next;
      if (out.length > 5000) break;
    }
    return [...new Set(out.map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean))];
  }
  // A phrase in capitals (two or more letters, none lowercase) keeps its case.
  const exactCase = (phrase) => phrase === phrase.toUpperCase() && (phrase.match(/\p{L}/gu) || []).length >= 2;
  // The token sequences one written phrase stands for: as written, and with
  // its hyphenated words joined ("stand-up" -> "standup").
  function variants(phrase) {
    const toks = tokenize(phrase);
    if (!toks.length) return [];
    const exact = exactCase(phrase);
    const split = toks.map((t, k) => ({
      w: exact ? t.raw : t.word,
      hyphen: k > 0 && phrase.slice(toks[k - 1].end, t.start) === "-",
    }));
    const out = [split];
    if (split.some((t) => t.hyphen)) {
      const joined = [];
      for (const t of split)
        if (t.hyphen) joined[joined.length - 1] = { w: joined[joined.length - 1].w + t.w, hyphen: false };
        else joined.push({ ...t });
      out.push(joined);
    }
    const plural = /\p{L}$/u.test(phrase.trim());
    // `last`: the forms the last word may take (itself and its plurals),
    // one shared set per word.
    return out.map((tokens) => {
      const w = tokens[tokens.length - 1].w;
      return { tokens, exact, plural, last: plural ? lastForms(w) : null };
    });
  }
  const LAST_FORMS = new Map();
  function lastForms(w) {
    let set = LAST_FORMS.get(w);
    if (!set) LAST_FORMS.set(w, (set = new Set([w, ...plurals(w)])));
    return set;
  }
  function plurals(w) {
    const out = [w + "s", w + "es"];
    if (/[^aeiou]y$/.test(w)) out.push(w.slice(0, -1) + "ies");
    return out;
  }
  // Number of tokens the entry matches at token i, or 0.
  function at(entry, doc, i) {
    const n = entry.tokens.length,
      toks = doc.toks;
    if (i < 0 || i + n > toks.length) return 0;
    for (let k = 0; k < n; k++) {
      const t = toks[i + k],
        want = entry.tokens[k];
      if (k > 0 && (want.hyphen ? doc.gaps[i + k] !== "-" : !doc.join[i + k])) return 0;
      const w = entry.exact ? t.raw : t.word;
      if (w === want.w) continue;
      if (k === n - 1 && entry.last && entry.last.has(w)) continue;
      return 0;
    }
    return n;
  }
  // Entries by their first word (one-word phrases) and by their first two
  // words (longer ones), lower case; a last word also under its plurals.
  function index(entries) {
    const one = new Map(),
      two = new Map();
    const add = (map, key, e) => {
      let list = map.get(key);
      if (!list) map.set(key, (list = []));
      list.push(e);
    };
    for (const e of entries) {
      const first = e.tokens[0].w.toLowerCase();
      if (e.tokens.length === 1) {
        for (const f of new Set([first, ...[...(e.last || [])].map((x) => x.toLowerCase())])) add(one, f, e);
        continue;
      }
      const second = e.tokens[1].w.toLowerCase();
      const seconds = e.tokens.length === 2 && e.last ? [...e.last].map((x) => x.toLowerCase()) : [second];
      // By first word, then second: most words start no phrase.
      if (!two.has(first)) two.set(first, new Map());
      for (const w of new Set([second, ...seconds])) add(two.get(first), w, e);
    }
    return { one, two };
  }
  function compilePhrases(list) {
    const out = [];
    for (const p of list || [])
      if (typeof p === "string") for (const s of expand(p)) out.push(...variants(s));
    return out;
  }

  // Words that turn a statement around: "not a free event", "will not be
  // held online", "no es gratuita". "Don't miss" is not one.
  const NEGATION = new Set(["not", "no", "never", "isnt", "arent", "wasnt", "werent", "wont", "cannot", "cant",
    "dont", "doesnt", "nor", "ni"]);
  const NOT_NEGATION = new Set(["miss", "forget", "worry", "hesitate", "wait", "only", "just", "matter", "doubt"]);
  function negated(doc, i) {
    return negationAt(doc, i) >= 0;
  }
  // The token of the negation before token i, or -1.
  function negationAt(doc, i) {
    for (let k = i - 1; k >= Math.max(0, i - 3); k--) {
      if (/[.!?;:,]/.test(doc.text.slice(doc.toks[k].end, doc.toks[k + 1].start))) return -1;
      if (NEGATION.has(doc.toks[k].word) && !NOT_NEGATION.has(doc.toks[k + 1].word)) return k;
    }
    return -1;
  }
  // A sentence about another time or another session: "last year this
  // program was held on Zoom", "free admission ended last year", "our
  // January session will be online", "our next livestream".
  const OTHER_TIME =
    /\b(?:last|past|previous|prior) (?:year|years|month|months|season|seasons|week|time|spring|summer|fall|autumn|winter|event|events|session|sessions)\b|\b(?:next|upcoming|future|following|later|other|another|alternate) (?:session|sessions|meeting|meetings|class|classes|livestream|livestreams|stream|streams|event|events|program|programs|month|months|time|date|dates|season)\b|\b(?:january|february|march|april|june|july|august|september|october|november|december) (?:session|sessions|meeting|meetings|class|classes|program|programs|livestream|event|events)\b|\bpreviously\b|\bin the past\b|\bused to\b|\bformerly\b|\bno longer\b|\bel año pasado\b|\bin (?:19|20)\d\d\b/i;
  // A lesson in using the meeting tool itself is not held on it: "learn how
  // to join a Zoom meeting", "getting started with Zoom", "Zoom basics"
  // ("learn about Medicare in this webinar" is held online).
  const TOOL_LESSON_BEFORE =
    /(?:\b(?:how to|learn(?:ing)? (?:how )?to|teach(?:es|ing)? (?:you )?(?:how )?to|help(?:s|ing)? you(?: to)?|show(?:s|ing)? you how to)\s+(?:use|join|set up|setup|host|navigate|download|install|log ?in to|sign in to|get on|start|schedule|run)|\b(?:getting started with|introduction to|intro to|basics of|help with|questions about|tips for using|a class on|a lesson on))\s+(?:a |an |the |your )?$/i;
  const TOOL_LESSON_AFTER = /^\s*(?:basics|101|for beginners|tutorial|tutorials|help|tips|questions|for seniors|for older adults)\b/i;
  // Indoors or outdoors under a condition said before it: "if the weather
  // is fine we gather outside", "if it rains we move inside". ("Outdoors,
  // unless it rains" and "when it snows, come sled outside" are outdoors.)
  const FAIR_IF =
    /\b(?:if|when|whenever)\b[^.!?;]{0,60}\b(?:weather (?:permits|allows|cooperates|is (?:nice|good|fine|warm|pleasant))|(?:it is|it's|it’s|it gets|it’s) (?:nice|warm|sunny|nice out)|(?:nice|good|warm|fine) weather)\b[^.!?;]*$/i;
  const FOUL_IF = /\b(?:if|when|whenever|in case)\b[^.!?;]{0,60}\b(?:rain|rains|raining|rainy|snow|snows|cold|bad weather|inclement weather)\b[^.!?;]*$/i;
  // Another day, by a contrast in the text: "the webinar is next Tuesday;
  // today is lunch only", "next week's session is on Zoom; this week we
  // meet at the barn". ("Join us next Tuesday on Zoom" is this event.)
  const NEXT_DAY = /\bnext (?:week(?:'s|’s)?|weekend|month|time|(?:mon|tues|wednes|thurs|fri|satur|sun)day(?:'s|’s)?)\b/i;
  const NOW_CONTRAST = /\b(?:today|tonight|this (?:week|weekend|time|session|month|(?:mon|tues|wednes|thurs|fri|satur|sun)day))\b/i;
  function otherTime(e, tag, text, start, end) {
    if (tag.kind !== "facet") return false;
    const cl = clause(text, start, end);
    if (OTHER_TIME.test(cl)) return true;
    if (NEXT_DAY.test(cl) && NOW_CONTRAST.test(text.replace(cl, " "))) return true;
    const before = text.slice(Math.max(0, start - 80), start).split(/[.!?;]\s/).pop();
    if (e.tag === "online" && (TOOL_LESSON_BEFORE.test(before) || TOOL_LESSON_AFTER.test(text.slice(end, end + 30)))) return true;
    if (tag.field === "setting" && tag.value === "outdoors" && FAIR_IF.test(before)) return true;
    if (tag.field === "setting" && tag.value === "indoors" && FOUL_IF.test(before)) return true;
    return false;
  }
  function clause(text, start, end) {
    let a = start,
      b = end;
    while (a > 0 && !/[.!?;\n]/.test(text[a - 1])) a--;
    while (b < text.length && !/[.!?;\n]/.test(text[b])) b++;
    return text.slice(a, b);
  }
  // Standing alone: at the start of the text or after a stop, a colon, a
  // bracket or a spaced dash; and before one of those or the end.
  const ALONE_START = /^[\s(\[•|"'“‘*-]*$/;
  const ALONE_BEFORE = /(?:[.!?:;(\[•|]|\s[-–—]|^[-–—])\s*$/;
  const ALONE_END = /^[\s.!?)\]"'”’*]*$/;
  const ALONE_AFTER = /^\s*(?:[.!?:;)\]•|]|[-–—]\s)/;
  const LEAD_BEFORE = /(?:[.!?•]|\n)\s*$/;

  // "Free" said of the event among other words: "a free, easy, 3-mile
  // ramble", "a lively, free, bilingual song hour", "Free bar trivia",
  // and "this guided hike is free", "the program is free".
  // Up to seven words between, in one sentence, none a preposition, a verb
  // or an article. The free tag's own guards then apply as to any phrase
  // ("free parking", "free for members", "kids free", "not free").
  const FREE_RUN = { tag: "free", kind: "facet", list: "text", n: -1, tokens: [] };
  const FREE_NOUN = new Set([...EVENT.split("|").filter((w) => !/\s/.test(w)), "walk", "walks", "hike", "hikes", "loop", "exhibit",
    "exhibition", "show", "shows", "festival", "fair", "celebration", "party", "lesson", "lessons", "camp", "demo", "demonstration",
    "webinar", "tasting", "reading", "recital", "outing", "excursion", "lectures", "programs", "events", "tours", "concerts"]);
  const FREE_STOP = new Set(["for", "with", "to", "at", "in", "on", "of", "by", "from", "into", "about", "after", "before", "during",
    "until", "per", "is", "are", "was", "were", "be", "will", "can", "may", "must", "has", "have", "had", "includes", "including",
    "the", "a", "an", "our", "your", "their", "this", "that", "these", "those", "not", "no", "but", "or", "if", "when", "while"]);
  const FREE_GAP = /^[\s,/()&+'’-]*$/;
  // Something free besides the event ("free beer tasting and an open mic",
  // "free extended day program for camp families"), or only a part of it
  // ("the first workshop is free").
  const FREE_EXTRA = new Set(["coffee", "tea", "beer", "wine", "cider", "food", "snacks", "snack", "refreshments", "drinks", "pizza",
    "lunch", "breakfast", "dinner", "popcorn", "cookies", "treats", "parking", "shuttle", "childcare", "babysitting", "extended",
    "aftercare", "wifi", "gift", "gifts", "giveaways", "swag", "samples", "hot", "ice", "bagels", "donuts", "candy", "raffle"]);
  const FREE_PART = new Set(["first", "second", "third", "1st", "2nd", "3rd", "initial", "introductory", "trial", "opening"]);
  const FREE_PAIRS = new Set(EVENT.split("|").filter((w) => /^\S+ \S+$/.test(w)).concat(["story time"]));
  const freeGap = (doc, k) => FREE_GAP.test(doc.gaps[k]) || (doc.gaps[k] === "." && /^\d+$/.test(doc.toks[k - 1].word) && /^\d/.test(doc.toks[k].word));
  function freeRuns(doc, found) {
    const toks = doc.toks;
    for (let i = 0; i < toks.length; i++) {
      if (toks[i].word !== "free" || doc.gaps[i] === "-" || doc.gaps[i + 1] === "-") continue;
      // Forward: free, words, the event's noun.
      for (let k = i + 1; k < toks.length && k <= i + 8; k++) {
        // (A stop word inside a hyphenated word is part of it: "easy-to-moderate".)
        const inWord = doc.gaps[k] === "-" && doc.gaps[k + 1] === "-";
        if (!freeGap(doc, k) || (FREE_STOP.has(toks[k].word) && !inWord) || FREE_EXTRA.has(toks[k].word) || FREE_PART.has(toks[k].word)) break;
        if (k > i + 1 && (FREE_NOUN.has(toks[k].word) || (k > i + 2 && FREE_PAIRS.has(toks[k - 1].word + " " + toks[k].word)))) {
          found.push({ e: FREE_RUN, i, j: k + 1 });
          break;
        }
      }
      // Backward: this (words) noun is free.
      if (i < 2 || !/^(?:is|are)$/.test(toks[i - 1].word) || !/^\s+$/.test(doc.gaps[i]) || !/^\s+$/.test(doc.gaps[i - 1])) continue;
      if (!FREE_NOUN.has(toks[i - 2].word)) continue;
      for (let k = i - 3; k >= Math.max(0, i - 6); k--) {
        if (!/^[\s,-]+$/.test(doc.gaps[k + 1])) break;
        if (FREE_PART.has(toks[k].word) || FREE_EXTRA.has(toks[k].word)) break;
        if (/^(?:this|the|our|each|every)$/.test(toks[k].word)) {
          if (k === 0 || !FREE_STOP.has(toks[k - 1].word) || /^(?:while|but|and)$/.test(toks[k - 1].word)) found.push({ e: FREE_RUN, i: k, j: i + 1 });
          break;
        }
        if (FREE_STOP.has(toks[k].word)) break;
      }
    }
  }
  // (In a question, what follows a facet's words is the rest of the
  // question, not a condition on the event: "free on saturday", "costs
  // nothing on a saturday morning", "drop-in for kids". The after-guards
  // are for event texts: "free on the first Sunday", "free for members".)
  function guarded(tag, doc, i, j, question) {
    for (const g of tag.before) {
      if (typeof g === "function") {
        if (g(doc, i, j)) return true;
        continue;
      }
      if (g instanceof RegExp) {
        if (g.test(doc.text.slice(Math.max(0, doc.toks[i].start - 60), doc.toks[i].start))) return true;
        continue;
      }
      const n = g.tokens.length;
      if (i - n < 0 || STOP.test(doc.text.slice(doc.toks[i - 1].end, doc.toks[i].start))) continue;
      if (at(g, doc, i - n) === n) return true;
    }
    if (question && tag.kind === "facet") return false;
    for (const g of tag.after) {
      if (g instanceof RegExp) {
        const end = doc.toks[j - 1].end;
        // (A link counts as one word: its dots end no sentence.)
        if (g.test(doc.text.slice(end, end + 200).replace(/https?:\/\/\S+/g, "link").slice(0, 100))) return true;
        continue;
      }
      if (j >= doc.toks.length || STOP.test(doc.text.slice(doc.toks[j - 1].end, doc.toks[j].start))) continue;
      if (at(g, doc, j)) return true;
    }
    return false;
  }

  // Venues. A place word ("theater", "park", "brewery") after a place
  // preposition, with only a name between ("at the Riverton Theater", "in
  // Lakeside Park", "at our local brewery"), names where the event is.
  const STREET_WORDS = new Set(STREET.split("|"));
  const LINK_OR_MAIL = /\b(?:https?:\/\/|www\.)[^\s<>"']+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gi;
  // Capitalized words that end a venue's name without saying what kind of
  // place it is: "at the Riverton Dance Studio", "at Lakeside Arts Center".
  const BUILDING = new Set(["building", "buildings", "grounds", "lobby", "steps", "parking"]);
  const VENUE_HEADS = new Set(["center", "centre", "hall", "studio", "studios", "arena", "stadium", "rink", "gym", "gymnasium",
    "field", "fields", "pavilion", "lodge", "barn", "clubhouse", "ballroom", "academy", "conservatory", "complex", "inn",
    "hotel", "annex", "commons", "grange", "armory", "house", "course"]);
  const PLACE_PREPS = new Set(["at", "in", "inside", "outside", "near", "from", "en", "within", "behind", "beside"]);
  const NAME_WORDS = new Set(["the", "a", "an", "our", "my", "your", "local", "this", "that", "of", "de", "del", "la", "el",
    "los", "las", "and", "some", "any", "nearby", "historic", "old"]);
  const NAME_BREAK = /[.!?;:()\[\]|•–—"“”]/;
  // The token where the venue's words start (its preposition), or -1.
  // `loose` (a question): up to three words of any kind between.
  function venueStart(doc, i, loose) {
    for (let k = i - 1, steps = 0; k >= 0 && steps < 6; k--, steps++) {
      const gap = doc.gaps[k + 1];
      if (gap.includes("@")) return k + 1;
      if (NAME_BREAK.test(gap)) return -1;
      const t = doc.toks[k];
      if (PLACE_PREPS.has(t.word)) return k;
      if (!(NAME_WORDS.has(t.word) || /^[\p{Lu}\p{N}]/u.test(t.raw) || (loose && steps < 3))) return -1;
    }
    return i > 0 && doc.gaps[i] && doc.gaps[i].includes("@") ? i : -1;
  }
  // A venue's name may go on after the place word: "Museum of Natural History".
  function venueEnd(doc, j) {
    let end = j;
    for (let k = j, steps = 0; k < doc.toks.length && steps < 6; k++, steps++) {
      if (NAME_BREAK.test(doc.gaps[k]) || /[,]/.test(doc.gaps[k])) break;
      const t = doc.toks[k];
      if (/^[\p{Lu}\p{N}]/u.test(t.raw) && !PLACE_PREPS.has(t.word)) end = k + 1;
      else if (!["of", "the", "de", "del", "for"].includes(t.word)) break;
    }
    return end;
  }
  // Where the words of a known name stand (the event's location, a venue
  // that organizes it): [[i, j], ...].
  function nameSpans(doc, names) {
    const out = [];
    for (const name of names || [])
      for (let i = 0; i + name.length <= doc.toks.length; i++) {
        let k = 0;
        while (k < name.length && doc.toks[i + k].word === name[k] && (k === 0 || doc.join[i + k])) k++;
        if (k === name.length) out.push([i, i + k]);
      }
    return out;
  }

  // All matches in one text. `lists` says which lists count, per kind.
  // `mode`: "event" (a title or description: place words only mark venues,
  // whose words give no topic or audience), "question" (place words count
  // after a preposition) or "place" (a location: place words count).
  // `names`: word lists of the event's own venue names.
  function scan(v, text, lists, limit, mode, names) {
    const doc = makeDoc(text);
    const found = [],
      blocked = new Map(),
      toks = doc.toks;
    const look = (cands, i) => {
      for (const e of cands) {
        if (e.list !== "not" && !(lists[e.kind] || []).includes(e.list)) continue;
        const n = at(e, doc, i);
        if (!n) continue;
        if (e.list === "not") {
          if (!blocked.has(e.tag)) blocked.set(e.tag, []);
          blocked.get(e.tag).push([i, i + n]);
        } else found.push({ e, i, j: i + n });
      }
    };
    const lookAll = (ix) => {
      for (let i = 0; i < toks.length; i++) {
        const w = toks[i].word;
        const one = ix.one.get(w);
        if (one) look(one, i);
        const next = i + 1 < toks.length ? ix.two.get(w) : null;
        const two = next && next.get(toks[i + 1].word);
        if (two) look(two, i);
      }
    };
    lookAll(v.index);
    if (mode === "event" && v.tags.has("free")) freeRuns(doc, found);
    // Question words in an index of their own: events never read them.
    if (lists.ask) lookAll(v.askIndex);
    // Words inside a link or an e-mail address are not the text's words:
    // "us02web.zoom.us", "riverton.example/music".
    if (/https?:|www\.|@/i.test(text)) {
      const links = [...text.matchAll(LINK_OR_MAIL)].map((m) => [m.index, m.index + m[0].length]);
      if (links.length) {
        const inLink = (k) => links.some(([a, b]) => toks[k].start >= a && toks[k].start < b);
        for (let n = found.length - 1; n >= 0; n--) if (inLink(found[n].i)) found.splice(n, 1);
      }
    }
    // In the order of the text, then of the vocabulary.
    found.sort((a, b) => a.i - b.i || a.e.n - b.e.n);
    const out = [],
      venues = mode === "event" ? nameSpans(doc, names) : [],
      places = [];
    if (mode === "event")
      for (let i = 1; i < toks.length; i++)
        if (VENUE_HEADS.has(toks[i].word) && /^\p{Lu}/u.test(toks[i].raw)) {
          const k = venueStart(doc, i, false);
          if (k >= 0 && k < i) venues.push([k + (PLACE_PREPS.has(toks[k].word) ? 1 : 0), venueEnd(doc, i + 1)]);
        }
    // A place named as a building ("the Old Theater Building"), or a last
    // part of a title that is only a venue's name ("...: Riverton Playhouse").
    const named = (i, j) => {
      if (j < toks.length && BUILDING.has(toks[j].word) && /^\s+$/.test(doc.gaps[j])) return [i, j + 1];
      if (mode !== "event" || j < toks.length) return null;
      let k = i;
      while (k > 0 && /^\s+$/.test(doc.gaps[k]) && /^[\p{Lu}\p{N}]/u.test(toks[k - 1].raw) && i - k < 6) k--;
      return k > 0 && /[:|–—]\s*$|\s-\s*$/.test(doc.gaps[k]) && /^[\p{Lu}\p{N}]/u.test(toks[k].raw) ? [k, j] : null;
    };
    for (const { e, i, j } of found) {
      const tag = v.tags.get(e.tag);
      const start = doc.toks[i].start,
        end = doc.toks[j - 1].end;
      if ((tag.kind === "topic" || tag.kind === "audience") && limit && start >= limit) continue;
      // (In a question, a phrase of the ask list that holds a "not" phrase
      // is the longer one and wins: "indoors when it rains".)
      if ((blocked.get(e.tag) || []).some(([a, b]) => i < b && j > a && !(mode === "question" && e.list === "ask" && i <= a && b <= j && j - i > b - a))) continue;
      // Part of a hyphenated word: "alcohol-free", "play-based".
      if (gapBefore(doc, i) === "-" || gapAfter(doc, j) === "-") continue;
      if (e.list === "alone") {
        const before = i > 0 ? ALONE_BEFORE.test(gapBefore(doc, i)) : ALONE_START.test(text.slice(0, start));
        const after = j < doc.toks.length ? ALONE_AFTER.test(gapAfter(doc, j)) : ALONE_END.test(text.slice(end));
        if (!before || !after) continue;
      }
      if (e.list === "lead" && !(i > 0 ? LEAD_BEFORE.test(gapBefore(doc, i)) : ALONE_START.test(text.slice(0, start))))
        continue;
      // A title's first words: "Virtual Genealogy Club".
      if (e.list === "start" && !(i === 0 && ALONE_START.test(text.slice(0, start)))) continue;
      // (A run of words after "free" is guarded right after "free": "free
      // for members", not "a free program for kids".)
      if (guarded(tag, doc, i, e === FREE_RUN && toks[i].word === "free" ? i + 1 : j, mode === "question")) continue;
      if (tag.kind === "place") {
        // A street's name: "Park Avenue", "12 Library Lane", "Church St".
        if (j < toks.length && STREET_WORDS.has(toks[j].word) && /^\s+$/.test(doc.gaps[j])) continue;
        if (mode === "place") places.push({ e, i, j, a: i });
        else if (e.list === "ask") places.push({ e, i, j, a: i });
        else {
          // A place word names a venue only after a preposition.
          const k = venueStart(doc, i, mode === "question");
          if (k < 0) {
            const span = named(i, j);
            if (span && mode === "event") venues.push(span);
            continue;
          }
          if (mode === "question") places.push({ e, i, j, a: k });
          else venues.push([k + (PLACE_PREPS.has(doc.toks[k].word) ? 1 : 0), venueEnd(doc, j)]);
        }
        continue;
      }
      out.push({
        tag: e.tag,
        kind: tag.kind,
        list: e.list,
        words: text.slice(start, end),
        start,
        end,
        i,
        j,
        negated: (tag.kind === "facet" || tag.kind === "audience") && negated(doc, i),
        // (Indoors or outdoors under a condition is not said of the event:
        // "if the weather is fine we gather outside", "if it rains we
        // move inside".)
        other_time: otherTime(e, tag, text, start, end),
      });
    }
    // Places: a weak word ("lounge") only when no other place is named.
    const strong = places.filter((p) => p.e.list !== "weak");
    for (const p of strong.length ? strong : places) {
      const start = doc.toks[p.a].start,
        end = doc.toks[p.j - 1].end;
      out.push({ tag: p.e.tag, kind: "place", list: p.e.list, words: text.slice(start, end), start, end, i: p.a, j: p.j,
        negated: negated(doc, p.a), other_time: false });
    }
    // On an event, a venue's name gives no topic and no audience: "Concert
    // at the Riverton Theater", "Pumpkins at Riverton Family Farm". (A
    // question keeps its topics: the search weighs "at the theater".)
    const inside = (m, spans) => spans.some(([a, b]) => m.i >= a && m.j <= b);
    let kept = out.filter((m) => !((m.kind === "topic" || m.kind === "audience") && inside(m, venues)));
    // A group inside a longer one: "older adults" is not "adults", "with
    // kids" is a family, "young children" are not school-age kids.
    kept = kept.filter(
      (m) => m.kind !== "audience" || (m.list === "ask" && /^grand/i.test(m.words)) || !kept.some((o) => o.kind === "audience" && o.tag !== m.tag && o.i <= m.i && o.j >= m.j && o.j - o.i > m.j - m.i),
    );
    kept.venues = venues.map(([a, b]) => text.slice(doc.toks[a].start, doc.toks[b - 1].end));
    kept.doc = doc;
    return kept;
  }

  const EVENT_LISTS = {
    title: { topic: ["title", "text"], facet: ["title", "text", "alone", "weak", "start"], audience: ["title", "text"], place: ["title", "weak"] },
    description: { topic: ["text"], facet: ["text", "alone", "lead", "weak"], audience: ["text"], place: ["title", "weak"] },
  };
  const QUESTION_LISTS = {
    topic: ["title", "text", "alone", "ask"],
    facet: ["title", "alone", "ask"],
    audience: ["title", "text", "alone", "ask"],
    place: ["title", "weak", "ask"],
    ask: true,
  };
  const PLACE_LISTS = { place: ["title", "weak"] };
  const LABEL_LISTS = { audience: ["title", "text", "ask"], ask: true };

  // ------------------------------------------------------------- ages
  // Ages as the search sorts them (web/calendar/search.js): 0-2 babies,
  // 3-5 young, 6-12 kids, 13-17 teens, 18-54 adults, 55 and over older.
  const AGE_GROUPS = [["babies", 0, 2], ["young", 3, 5], ["kids", 6, 12], ["teens", 13, 17], ["adults", 18, 54], ["older", 55, 120]];
  const groupOfAge = (a) => AGE_GROUPS.find(([, lo, hi]) => a >= lo && a <= hi)?.[0] || "older";
  // The years of each group, tweens (9 to 14) among them.
  const GROUP_YEARS = { babies: [0, 2], young: [3, 5], kids: [6, 12], tweens: [9, 14], teens: [13, 17], adults: [18, 54], older: [55, 120] };
  // Whether a group named by a word fits the ages an event states, [lo, hi]
  // (hi 120: "and up"): its years meet them; families when a child (under
  // 18) may come. A site's own groups always fit.
  function fitsAges(tag, ages) {
    if (!ages) return true;
    if (tag === "families") return ages[0] <= 17;
    const y = GROUP_YEARS[tag];
    return !y || (y[0] <= ages[1] && y[1] >= ages[0]);
  }
  const joinAges = (a, b) => (!a ? b : !b ? a : [Math.min(a[0], b[0]), Math.max(a[1], b[1])]);
  // The groups an event for ages lo to hi (hi empty: "and up") is for.
  // All ages together, from a small child to an adult, is a family event;
  // 9 to 14 (middle school) is tweens; otherwise each group with three of
  // the years, half of them, or two thirds of the group's own years
  // ("under 5" is babies and young children).
  function groupsOfRange(lo, hi) {
    lo = lo == null || !Number.isFinite(+lo) ? 0 : Math.max(0, Math.round(+lo));
    const open = hi == null || !Number.isFinite(+hi) || +hi >= 99;
    if (open) {
      if (lo >= 55) return ["older"];
      if (lo >= 18) return ["adults"];
      if (lo <= 5) return ["families"];
      return lo >= 11 ? ["teens", "adults"] : ["kids", "teens", "adults"];
    }
    hi = Math.round(+hi);
    if (hi < lo || hi > 120) return [];
    if (lo <= 5 && hi >= 18) return ["families"];
    if (lo >= 9 && hi <= 14 && hi - lo <= 5) return ["tweens"];
    const n = hi - lo + 1,
      out = [];
    for (const [g, a, b] of AGE_GROUPS) {
      const years = Math.max(0, Math.min(b, hi) - Math.max(a, lo) + 1);
      if (years >= 3 || (years > 0 && (years / n >= 0.5 || years / (b - a + 1) >= 2 / 3))) out.push(g);
    }
    return out;
  }
  // Grades by school: pre-K and kindergarten young children, grades 1 to 5
  // kids, 6 to 8 tweens, 9 to 12 teens; a school counts with two of its
  // grades or half the range ("Grades 6-12" is tweens and teens, "grade 5"
  // kids, "grades 5-8" tweens). Pre-K is -1, kindergarten 0.
  const GRADE_LEVELS = [["kids", 1, 5], ["tweens", 6, 8], ["teens", 9, 12]];
  function groupsOfGrades(lo, hi) {
    const out = [];
    if (lo <= -1 || (lo <= 0 && hi <= 1)) out.push("young");
    const n = hi - lo + 1;
    for (const [g, a, b] of GRADE_LEVELS) {
      const k = Math.max(0, Math.min(b, hi) - Math.max(a, lo) + 1);
      if (k >= 2 || (k > 0 && k / n >= 0.5)) out.push(g);
    }
    return out;
  }
  const GRADE = "(pre-?k|k|kindergarten|\\d{1,2})(?:st|nd|rd|th)?";
  const TO = "\\s*(?:-|–|to|through|thru)\\s*";
  // "Grades K-4", "grades 6 to 8", "grade 1 through grade 5", "3rd-5th
  // grade", "2nd grade through 4th grade", "kindergarten through grade 4",
  // "grade 4", "4th graders".
  const GRADES = new RegExp(
    `\\b(?:grades?|gr\\.)\\s*${GRADE}${TO}(?:grades?\\s*)?${GRADE}(?![\\w-])` +
      `|\\b${GRADE}(?:\\s+grade)?${TO}${GRADE}\\s+grades?\\b` +
      `|\\b(pre-?k|kindergarten)${TO}grades?\\s*${GRADE}(?![\\w-])` +
      `|\\b(?:grades?|gr\\.)\\s*${GRADE}(?![\\w-])` +
      `|\\b(\\d{1,2})(?:st|nd|rd|th)\\s+grade(?:rs?)?\\b`,
    "gi",
  );
  const gradeNumber = (g) => (/^pre/i.test(g) ? -1 : /^k/i.test(g) ? 0 : +g);
  // { lo, hi } in grades and `ages` [lo, hi] in years (grade 1 is 6 to 7).
  function gradeRange(m) {
    const a = m[1] ?? m[3] ?? m[5] ?? m[7] ?? m[8],
      b = m[2] ?? m[4] ?? m[6] ?? a;
    if (a == null) return null;
    const lo = gradeNumber(a),
      hi = gradeNumber(b);
    if (lo > 12 || hi > 12 || hi < lo) return null;
    return { lo, hi, ages: [lo + 5, hi + 6] };
  }
  // Years from a number and its unit: "6 weeks" is 0, "18 months" 1.
  const UNIT = "(weeks?|wks?|months?|mos?|years?|yrs?)";
  function yearsOf(n, unit) {
    if (/^(?:birth|newborn)/i.test(n)) return 0;
    if (/^w/i.test(unit || "")) return Math.floor(+n / 52);
    if (/^m/i.test(unit || "")) return Math.floor(+n / 12);
    return +n;
  }
  // [lo, hi] in years from a stated span: "8 weeks to 4 years" (each its
  // own unit), "18-36 months" (one unit for both), "birth to 5".
  function spanOf(lo, loUnit, hi, hiUnit) {
    const first = loUnit || (/^[wm]/i.test(hiUnit || "") ? hiUnit : "");
    const a = yearsOf(lo, first),
      b = yearsOf(hi, hiUnit);
    if (!(a <= b) || b > 120) return null;
    return [a, b >= 99 ? 120 : b];
  }
  // "55 and older", "Adults 60+", "21+", "55 and better". The word before
  // is kept: with "ages", "adults" or "seniors" the number is an age.
  const NUMBERED = /\b(?:(adults?|seniors?|ages?|aged|for)\s+)?(\d{1,2})\s*(\+|(?:and|&) (?:older|over|up|better)\b|or (?:older|over)\b)/gi;
  // "N+" with no age word before is an age only alone or before these:
  // "a 21+ event", "(18+)"; "40+ vendors", "12+ food trucks" are counts.
  const PLUS_AGE_AFTER = /^\s*(?:$|[).,;:!?\]]|(?:only|events?|shows?|crowd|nights?|welcome|adults?|guests|patrons|audiences?|with (?:a |valid )?(?:photo )?id|id required)\b)/i;
  const plusAge = (m, text) => m[3] !== "+" || /^(?:adults?|seniors?|ages?|aged)$/i.test(m[1] || "") ||
    PLUS_AGE_AFTER.test(text.slice(m.index + m[0].length, m.index + m[0].length + 30));
  // "Under 5", "12 and under", "5 and younger".
  // ("Under 10 bucks", "under 5 minutes" are no ages.)
  const UNDER = /\bunder\s+(?:age\s+)?(\d{1,2})\b(?!\s*(?:bucks|dollars?|usd|euros?|pounds?|cents?|minutes?|mins?|hours?|hrs?|miles?|mi|km|blocks?|people|guests|players)\b)|\b(\d{1,2})\s*(?:and|&|or)\s*(?:under|younger|below)\b/gi;
  // "Ages 3-5", "4 to 104", "18 months - 3 years", "Birth - 5".
  const RANGE = new RegExp(`\\b(?:ages?\\s+)?(?:from\\s+)?(birth|\\d{1,2})\\s*${UNIT}?(?:\\s+old)?${TO}(?:age\\s+)?(\\d{1,3})\\s*${UNIT}?\\b`, "gi");
  // Labels that name a school: "Middle School", "High School".
  const SCHOOL_LABELS = [
    [/^\s*(?:middle school|junior high|intermediate school)(?:\s+(?:students?|age|aged|kids|grades))?\s*$/i, "tweens"],
    [/^\s*high school(?:\s+(?:students?|age|aged|grades))?\s*$/i, "teens"],
    [/^\s*(?:elementary|elementary school|grade school)(?:\s+(?:students?|age|aged|kids|grades))?\s*$/i, "kids"],
  ];
  // Groups in a stated audience or age label: "Ages 6-10", "Grades K-4",
  // "Adults 60+", "Older adults", "All ages". The ages a label states
  // decide: a group its words name is kept only when it fits them ("Kids
  // (ages 0-5)" is babies and young children). { groups, ages }.
  function agesOfLabel(v, label) {
    const words = new Set(),
      numbers = new Set();
    let ages = null;
    const take = (groups, span) => {
      for (const g of groups) numbers.add(g);
      ages = joinAges(ages, span);
    };
    for (const m of scan(v, label, LABEL_LISTS, 0, null)) if (m.kind === "audience" && !m.negated) words.add(m.tag);
    for (const [re, g] of SCHOOL_LABELS) if (re.test(label) && v.tags.has(g)) words.add(g);
    let m;
    GRADES.lastIndex = 0;
    while ((m = GRADES.exec(label))) {
      const r = gradeRange(m);
      if (r) take(groupsOfGrades(r.lo, r.hi), r.ages);
    }
    if (!numbers.size) {
      RANGE.lastIndex = 0;
      while ((m = RANGE.exec(label))) {
        const span = spanOf(m[1], m[2], m[3], m[4]);
        if (span) take(groupsOfRange(span[0], span[1]), span);
      }
      NUMBERED.lastIndex = 0;
      while ((m = NUMBERED.exec(label))) take(groupsOfRange(+m[2], null), [+m[2], 120]);
      UNDER.lastIndex = 0;
      while ((m = UNDER.exec(label))) {
        const top = m[1] != null ? +m[1] - 1 : +m[2];
        if (top >= 0) take(groupsOfRange(0, top), [0, top]);
      }
      const one = /^\s*(?:ages?|aged)\s+(\d{1,2})\s*$/i.exec(label);
      if (one) take(groupsOfRange(+one[1], +one[1]), [+one[1], +one[1]]);
    }
    const groups = new Set(numbers);
    for (const g of words) if (fitsAges(g, ages)) groups.add(g);
    return { groups, ages };
  }
  function groupsOfLabel(v, label) {
    return agesOfLabel(v, label).groups;
  }
  // The labels and years of an event's stated fields: `audience`, `ages`
  // (labels as printed) and `age_min` / `age_max` (years).
  function fieldLabels(e) {
    return [...(Array.isArray(e.ages) ? e.ages : []), e.audience]
      .map((x) => (typeof x === "string" ? x.trim().slice(0, 120) : ""))
      .filter(Boolean)
      .slice(0, 10);
  }
  const ageNumber = (x) => (x === "" || x == null || !Number.isFinite(+x) ? null : +x);
  // `age_min` / `age_max` as [lo, hi], or null.
  function yearsOfFields(e) {
    const lo = ageNumber(e.age_min),
      hi = ageNumber(e.age_max);
    return lo == null && hi == null ? null : [Math.max(0, lo ?? 0), hi == null || hi >= 99 ? 120 : hi];
  }
  // The ages an event's fields state, [lo, hi], or null when they state
  // none in numbers: `age_min` / `age_max`, else the labels' ages together
  // with the years of the groups other labels name ("Tweens (grades 5-8)",
  // "Teens", "Adults" is 10 and up). A family label sets no limit.
  function agesOfFields(e, v) {
    if (!e || typeof e !== "object") return null;
    const years = yearsOfFields(e);
    if (years) return years;
    let ages = null,
      numbers = false;
    for (const label of fieldLabels(e)) {
      const r = agesOfLabel(v, label);
      if (r.ages) {
        numbers = true;
        ages = joinAges(ages, r.ages);
        continue;
      }
      for (const g of r.groups) {
        if (!GROUP_YEARS[g]) return null;
        ages = joinAges(ages, GROUP_YEARS[g]);
      }
    }
    return numbers ? ages : null;
  }
  // The groups an event's stated fields give. Stated ages decide: a group
  // a label names in words is kept only when it fits the label's own ages
  // and `age_min` / `age_max`.
  function audienceOfFields(e, vocabulary) {
    const v = vocabulary || builtin();
    if (!e || typeof e !== "object") return [];
    const out = new Set();
    const years = yearsOfFields(e);
    for (const label of fieldLabels(e)) for (const g of agesOfLabel(v, label).groups) if (fitsAges(g, years)) out.add(g);
    if (years) for (const g of groupsOfRange(ageNumber(e.age_min), ageNumber(e.age_max))) out.add(g);
    return v.order.filter((t) => out.has(t) && v.tags.get(t).kind === "audience");
  }

  // ------------------------------------------------------------- events
  // Who organizes an event, as a place may be read from it.
  const organizerOf = (e) => (e && (e.organizer || (e.source_key && e.source_key !== "community" ? e.source : ""))) || "";
  const whereOf = (e) => ({ location: (e && e.location) || "", organizer: organizerOf(e) });
  // Names too plain to be a venue's own name.
  const GENERIC = new Set(["community", "public", "town", "village", "city", "county", "municipal", "central", "main", "the",
    "our", "local", "school", "memorial"]);
  // The event's own venue names, as word lists: its location's first part,
  // and an organizer that is a place (a theater, a library).
  function venueNames(v, where) {
    const out = [];
    const head = tokenize(String(where.location || "").split(/[,\n|]/)[0].slice(0, 120)).map((t) => t.word);
    if (head.length >= 2 && head.length <= 8 && !GENERIC.has(head[0])) out.push(head);
    const org = String(where.organizer || "").slice(0, 120);
    const words = tokenize(org).map((t) => t.word);
    if (words.length >= 2 && words.length <= 8 && !GENERIC.has(words[0]) && placesIn(v, org).length) out.push(words);
    return out;
  }
  // Audience groups numbered in an event's words: grades ("for grades
  // K-4"), ages ("ages 3-5", "for 6 to 8 year olds") and older ages ("55
  // and older"); a price or someone else's ("parents of 3rd graders") does
  // not count. Each match keeps the ages it states (`ages`, [lo, hi]).
  // "For 6 to 8 year olds", "your 3-5 year old" (a grown-up comes along).
  const YEAR_OLDS = /\b(your\s+|you and your\s+)?(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})[\s-]*(?:years?|yrs?)[\s-]*olds?\b|\b(your\s+|you and your\s+)(\d{1,2})[\s-]*(?:years?|yrs?)[\s-]*olds?\b/gi;
  // "Ages 3-5", "ages 18 to 36 months", "ages 8 weeks to 4 years", "ages 4
  // to 104", "ages birth to 5", "ages 8 and up" in an event's words.
  const AGES = new RegExp(
    `\\b(?:ages?|aged)\\s+(?:from\\s+)?(birth|newborns?|\\d{1,2})\\s*${UNIT}?(?:\\s+old)?${TO}(?:age\\s+)?(\\d{1,3})\\s*${UNIT}?\\b` +
      `|\\b(?:ages?|aged)\\s+(\\d{1,2})\\s*(?:\\+|(?:and|&) (?:up|over|older|better)\\b|or (?:older|over|up)\\b)`,
    "gi",
  );
  // Ages of someone else: "parents of children ages 5-10", "grandchildren
  // ages 3-12 are welcome too".
  const OTHERS_BEFORE = /\b(?:parents?|caregivers?|famil(?:y|ies)|grandparents?|teachers?|educators?|mothers?|fathers?|moms?|dads?|coaches) of\b[^.;:!?]{0,30}$|\b(?:grandchildren|grandkids|siblings|brothers and sisters)\s*\(?\s*$/i;
  const OTHERS_AFTER = /^\)?\s*(?:are|is)?\s*(?:also|too)\b|^[^.;:!?]{0,25}\b(?:welcome|admitted|allowed) (?:too|also|as well)\b/i;
  function numbered(v, ms, where, limit) {
    const doc = ms.doc,
      text = doc.text,
      out = [];
    // Words already read as a group; "adults" in "adults 60 and over" is
    // read again as older adults (read() drops the plain "adults").
    const spans = ms.filter((m) => m.kind === "audience" && m.tag !== "adults").map((m) => [m.start, m.end]);
    const add = (tag, m, range, ages) => {
      const start = m.index,
        end = m.index + m[0].trim().length;
      if (!v.tags.has(tag) || (limit && start >= limit)) return;
      if (!range && spans.some(([a, b]) => start < b && end > a)) return;
      if (OTHERS_BEFORE.test(text.slice(Math.max(0, start - 60), start)) || OTHERS_AFTER.test(text.slice(end, end + 40))) return;
      const i = doc.toks.findIndex((t) => t.start >= start),
        j = doc.toks.findIndex((t) => t.start >= end);
      if (i < 0) return;
      const jj = j < 0 ? doc.toks.length : j;
      if (guarded(v.tags.get(tag), doc, i, jj) || negated(doc, i)) return;
      out.push({ tag, kind: "audience", list: "text", words: text.slice(start, end), start, end, i, j: jj, negated: false,
        other_time: false, in: where, range: !!range, ages });
    };
    let m;
    GRADES.lastIndex = 0;
    if (/grade|gr\./i.test(text))
      while ((m = GRADES.exec(text))) {
        const r = gradeRange(m);
        if (r) for (const g of groupsOfGrades(r.lo, r.hi)) add(g, m, true, r.ages);
      }
    AGES.lastIndex = 0;
    if (/\bage/i.test(text))
      while ((m = AGES.exec(text))) {
        const span = m[5] != null ? [+m[5], 120] : spanOf(m[1], m[2], m[3], m[4]);
        if (span) for (const g of groupsOfRange(span[0], span[1] >= 120 ? null : span[1])) add(g, m, true, span);
      }
    YEAR_OLDS.lastIndex = 0;
    if (/old/i.test(text))
      while ((m = YEAR_OLDS.exec(text))) {
        const lo = +(m[2] || m[5]),
          hi = +(m[3] || m[5]);
        for (const g of groupsOfRange(lo, hi)) add(g, m, true, [lo, hi]);
        if ((m[1] || m[4]) && hi <= 12) add("families", m, true, [lo, hi]);
      }
    NUMBERED.lastIndex = 0;
    if (/\d\s*(?:\+|and |& |or )/.test(text))
      while ((m = NUMBERED.exec(text))) {
        const n = +m[2];
        if (n >= 18 && plusAge(m, text) && !out.some((o) => o.start <= m.index && o.end > m.index))
          for (const g of groupsOfRange(n, null)) add(g, m, false, [n, 120]);
      }
    return out;
  }
  // A group's word next to its stated ages: the ages say which group
  // ("kids ages 1-4" are babies and young children, "children in grades
  // 6-8" are tweens).
  function byAges(ms, ns) {
    return ms.filter(
      (m) => m.kind !== "audience" || m.tag === "families" ||
        !ns.some((n) => n.range && m.end >= n.start - 2 && m.start <= n.end && !ns.some((o) => o.start === n.start && o.tag === m.tag)),
    );
  }
  // Title words that are also first names: followed by a capitalized word
  // the vocabulary does not know (a surname), a person ("Art Lindqvist";
  // not "Art Show", "Art & Wine").
  const FIRST_NAMES = new Set(["art"]);
  const COMMON_TITLE_WORDS = ["studio", "lab", "camp", "night", "day", "hour", "time", "walk", "show", "fair", "sale", "market", "party",
    "festival", "exhibit", "exhibition", "gallery", "lesson", "lessons", "supplies", "kit", "cart", "project", "projects", "reception",
    "opening", "contest", "competition", "journal", "therapy", "history", "explorers", "adventures", "corner", "space", "room", "making",
    "attack", "hop", "crawl", "stroll", "auction", "drop", "swap", "jam", "break", "box", "bus", "truck", "center", "centre", "house"];
  const knownWords = new WeakMap();
  function knownWord(v, w) {
    let set = knownWords.get(v);
    if (!set) {
      set = new Set([...EVENT.split("|").flatMap((x) => x.split(" ")), ...NAME_ONLY, ...GROUP_HEADS, ...COMMON_TITLE_WORDS]);
      const take = (list) => list.forEach((e) => e.tokens.forEach((t) => set.add(t.w.toLowerCase())));
      for (const list of v.index.one.values()) take(list);
      for (const map of v.index.two.values()) for (const list of map.values()) take(list);
      knownWords.set(v, set);
    }
    return set.has(w);
  }
  // A title that offers a volunteer's job at another event ("Volunteer
  // Sign-up for the Science Fair") is the job: the other event's words name
  // where it is, not what it is.
  const VOLUNTEER_FOR = /^\s*(?:(?:teen|adult|student|youth)\s+)?volunteers?(?:\s+(?:registration|sign[- ]?ups?|signups?|opportunit(?:y|ies)|shifts?|orientation|needed|wanted|training|call))?\s+(?:for|at)\s+(?:(?:the|our|a|an)\s+)?(?:[\p{L}\p{N}'’&-]+\s+){0,3}$/iu;
  const volunteerFor = (doc, m) => m.tag !== "volunteer" && VOLUNTEER_FOR.test(doc.text.slice(0, doc.toks[m.i].start));
  // (A name starts the title, or follows "with", "by", "featuring", "and"
  // or a colon or dash: "An Evening with Art Lindqvist"; not "Teen Art
  // Studio".)
  const NAME_BEFORE = /(?:^|\b(?:with|by|featuring|feat|and|presents)\s+|[:\-–—|]\s*)$/i;
  function firstName(v, doc, m) {
    const k = m.j;
    return m.j === m.i + 1 && FIRST_NAMES.has(doc.toks[m.i].word) && /^\p{Lu}/u.test(doc.toks[m.i].raw) && k < doc.toks.length &&
      NAME_BEFORE.test(doc.text.slice(0, doc.toks[m.i].start).trimEnd() + (m.i ? " " : "")) &&
      /^[ \t]+$/.test(doc.gaps[k]) && /^\p{Lu}\p{Ll}/u.test(doc.toks[k].raw) && !knownWord(v, doc.toks[k].word);
  }
  // "Talk" followed in the title by "Group" or "Club" names the group.
  function groupName(doc, m) {
    if (m.tag !== "talks" || m.j !== m.i + 1 || !/^(?:talk|talks|chat)$/.test(doc.toks[m.i].word)) return false;
    for (let k = m.j; k < Math.min(doc.toks.length, m.j + 6); k++) {
      if (!/^[ \t]+$/.test(doc.gaps[k])) return false;
      if (/^(?:group|groups|club|clubs|circle|society)$/.test(doc.toks[k].word)) return true;
    }
    return false;
  }
  // A walk, tour or cleanup at a preserve, a nature center or on a trail is
  // about nature, though the place's name alone is not.
  const NATURE_ACTIVITY = /\b(?:walks?|walking|stroll|ramble|exploration|explore|explorers|scavenger hunt|clean-?up|work ?day|tours?|adventures?|discovery|outing)\b/i;
  const NATURE_NOT = /\b(?:charity|fundraiser|benefit|memorial|awareness|walk-?a-?thon|5k|10k|fun run|race|ghost|haunted|history|historic|historical|art|arts|architecture|architectural|downtown|pub|bar|brewery|house|home|holiday lights|museum|mall|shop|shopping|tasting|book|books|story)\b/i;
  const NATURE_PLACE = /\b(?:preserve|nature cent(?:er|re)|arboretum|botanical gardens?|trail(?:head)?s?|woods|forest|wildlife (?:refuge|sanctuary|area)|(?:bird|nature) sanctuary|wetlands?|marsh|state park)\b/i;
  // A gig listing: "<act>, LIVE @ <venue>", "<act> LIVE at <venue>", "<act>
  // Live @ <venue>", when the title names no topic of its own (not "LIVE @
  // 5: town hall stream", "Live animals at the farm", "Live Demonstration").
  const LIVE_ACT = /^\s*[^@:]*\p{L}[^@:]*?[,\s–—-]\s*(?:LIVE\s*(?:@|at\b)|Live\s*@)\s*(?!\d)\p{L}/u;
  function liveAct(v, title, out) {
    if (!v.tags.has("music") || out.some((m) => m.in === "title" && m.kind === "topic") || !LIVE_ACT.test(title)) return null;
    const at = title.search(/\bLIVE\b|\bLive\s*@/);
    return { tag: "music", kind: "topic", list: "title", words: title.slice(at, at + 4), start: at, end: at + 4,
      negated: false, other_time: false, in: "title" };
  }
  function natureWalk(v, title, tm, dm, where) {
    if (!v.tags.has("nature") || tm.some((m) => m.tag === "nature") || dm.some((m) => m.tag === "nature")) return null;
    const a = NATURE_ACTIVITY.exec(title);
    if (!a || NATURE_NOT.test(title)) return null;
    if (!NATURE_PLACE.test([...tm.venues, ...dm.venues, String((where && where.location) || "")].join(" | "))) return null;
    return { tag: "nature", kind: "topic", list: "title", words: a[0], start: a.index, end: a.index + a[0].length,
      negated: false, other_time: false, in: "title" };
  }

  // A meeting of a board, a committee, a council or trustees, a hearing or a
  // work session: its agenda names subjects that are not what it is.
  const BODY = "(?:boards?(?!\\s+(?:games?|gaming|books?|walk))|committees?|subcommittees?|commissions?|councils?|trustees|boosters?|pta|pto|ptsa|hoa|selectboard|legislature|aldermen|caucus)";
  const MEETING_TITLE = new RegExp(
    `\\b(?:public hearings?|budget (?:hearings?|votes?|meetings?|presentations?|forums?|adoption)|(?:work|executive|special|regular|organizational|reorganization) (?:sessions?|meetings?)|board of (?:ed|education|trustees|directors|selectmen|aldermen|managers|commissioners|appeals|elections|assessment review|health|fire commissioners)|(?:finance|planning|zoning|budget|audit|personnel|policy|facilities|negotiations|nominating|steering|executive|advisory|conservation|historic|architectural|ethics|traffic|parking|recreation|library|school|town|village|city|county|education|curriculum|wellness|safety|technology|communications|legislative) (?:board|committee|commission|council|subcommittee)|committee (?:on|of)|subcommittee|task force|town board|village board|city council|town council|village council)\\b|\\b${BODY}\\b.*\\b(?:meeting|meetings|mtg|session|hearing|vote|agenda)\\b|\\b(?:meeting|meetings|mtg|session|hearing)\\b.*\\b${BODY}\\b|\\b(?:hearing) (?:on|re|regarding)\\b`,
    "i",
  );
  // "Library Board Game Night" is a game night; "Arts Council Presents a
  // Jazz Quartet" is a concert.
  const PRESENTS = /\b(?:council|committee|commission|board|trustees)\s+(?:presents|present|hosts|host|welcomes|sponsors)\b/i;
  const NOT_PRESENTED = /\b(?:meeting|meetings|mtg|hearing|session|budget|agenda|vote)\b/i;
  const meetingTitle = (t) =>
    !(PRESENTS.test(t) && !NOT_PRESENTED.test(t)) && MEETING_TITLE.test(t.replace(/\bboard[- ]?(?:games?|gaming)\b/gi, "games"));
  // A notice that something is closed, a school recess: no event.
  const CLOSED_TITLE =
    /\b(?:closed(?![- ]caption)|closes|closure|closures|closing(?!\s+(?:reception|ceremony|ceremonies|night|party|celebration|concert|performance|show|weekend|day|gala|event|remarks|bell))|no school|recess|early dismissal|early release|delayed opening|holiday hours)\b/i;
  // A proper name in a description: "won awards at the Riverton Film
  // Festival", "grab a Play Pals sticker sheet". A topic word joined to
  // a capitalized neighbour, mid-sentence, is part of a name, not what the
  // event is. Text written all in capitals or title case is not read so.
  // A word of nationality or faith is no name: "an American Christmas
  // film" is a Christmas film.
  const PEOPLES = new Set(("american african asian european latin latino latina hispanic native caribbean " +
    "english british irish scottish welsh french spanish italian german dutch greek polish russian ukrainian " +
    "portuguese mexican cuban chinese japanese korean indian filipino vietnamese thai arab jewish christian " +
    "muslim hindu buddhist catholic").split(" "));
  // Words of one name: a space, or " & " ("Riverton Museum of Tools & Crafts").
  const nameGap = (doc, k) => /^(?:[ \t]+|[ \t]*&[ \t]*)$/.test(doc.gaps[k] || "");
  const sentenceStart = (doc, k) => k === 0 || /[.!?:;•\n]\s*$/.test(doc.gaps[k] || "") || /^\s*[-–—|(]\s*$/.test(doc.gaps[k] || "");
  function inName(doc, m) {
    const caps = (k) =>
      k >= 0 && k < doc.toks.length && (/^\p{Lu}/u.test(doc.toks[k].raw) || doc.toks[k].raw === "&") && doc.toks[k].raw !== "I" && !(k < m.i && PEOPLES.has(doc.toks[k].word));
    const before = caps(m.i) && m.i > 0 && nameGap(doc, m.i) && caps(m.i - 1) && !sentenceStart(doc, m.i - 1) && !sentenceStart(doc, m.i);
    const after = caps(m.j - 1) && m.j < doc.toks.length && nameGap(doc, m.j) && caps(m.j);
    if (!before && !after) return false;
    // Text written in title case or capitals: most of its words (leaving
    // out those that start a sentence, and the name itself) capitalized.
    let a = m.i,
      b = m.j;
    while (a > 0 && nameGap(doc, a) && caps(a - 1)) a--;
    while (b < doc.toks.length && nameGap(doc, b) && caps(b)) b++;
    // The name of a club or group that meets says what it does: "The Pine
    // Hollow Walking Club meets", "our Raptor Rescue Group volunteers".
    for (let k = m.j - 1; k < b; k++) if (GROUP_HEADS.has(doc.toks[k].word)) return false;
    return !titleCase(doc, a, b);
  }
  const GROUP_HEADS = new Set(["club", "clubs", "group", "groups", "society", "circle", "team", "league", "guild", "ensemble",
    "choir", "chorus", "band", "players", "troupe", "collective", "workshop", "class"]);
  // Counted once per text: the words of four letters or more that do not
  // start a sentence, and how many are capitalized.
  function capsCount(doc, a, b) {
    let n = 0,
      c = 0;
    for (let k = a; k < b; k++) {
      const t = doc.toks[k];
      if (t.word.length < 4 || sentenceStart(doc, k)) continue;
      n++;
      if (/^\p{Lu}/u.test(t.raw)) c++;
    }
    return [n, c];
  }
  function titleCase(doc, a, b) {
    if (!doc.caps) doc.caps = capsCount(doc, 0, doc.toks.length);
    const [nn, cc] = capsCount(doc, a, b);
    const n = doc.caps[0] - nn,
      c = doc.caps[1] - cc;
    return n >= 4 && c / n >= 0.6;
  }
  // A topic a description names in passing, not what the event is:
  // - how something is taught or explored, in a list after "through"
  //   ("teaches Spanish through music, movement and puppetry", "let's
  //   find out through games and crafts"; not "a walk through the woods");
  // - work a helper does ("volunteers assist with crafts");
  // - a comparison ("a book club for movies", "think of it as a concert");
  // - a festival where a film or work was shown or won an award.
  const THROUGH = /\b([\p{L}'’]+)\s+through\s+(?:(?!through\b)[^.!?;])*$/iu;
  const MOTION = /^(?:walk|walks|walking|hike|hikes|hiking|stroll|strolls|tour|tours|journey|journeys|trip|trips|travel|travels|paddle|paddles|drive|drives|ride|rides|wander|wanders|winds?|run|runs|go|goes|going|went|flip|flipping|browse|browsing|look|looking|scroll|read|reads|reading|sort|sorting|come|comes|pass|passes|passing|move|moves|moving|led|lead|leads|guide|guides|guided|way)$/i;
  const HELPING = /\b(?:assist|assists|assisting|help|helps|helping|helpers?|volunteers? (?:to|for))\s+(?:out\s+)?(?:with|at|run|running|lead|leading)\s+(?:the\s+|our\s+|a\s+|an\s+)?(?:[\p{L}'’-]+[,\s]+(?:and\s+)?){0,3}$/iu;
  const LIKE = /\b(?:like a|like an|similar to|think of it as(?: a| an)?|kind of like(?: a| an)?|sort of like(?: a| an)?|akin to(?: a| an)?|reminiscent of(?: a| an)?|in the style of(?: a| an)?|inspired by(?: a| an)?)\s*$/i;
  const CREDITS = /\b(?:won|wins|winning|award-winning|awards?|prizes?|premiered|premiere|screened|official selection|selected for|nominated|nominee|honoree|played at|shown at|featured at|toured)\b/i;
  const FORMAT_END = /\b(?:club|clubs|group|groups|circle|circles|night|nights|series|swap)$/i;
  // - something to bring, or that one may have ("if you have a laptop or
  //   an iPad, bring it", "bring a water bottle");
  // - what the host is ("hosted by the Riverton Friends, a 501(c)3
  //   charity");
  // - what will be there besides ("food trucks will be on site").
  const EQUIPMENT = /\b(?:if you (?:don['’]?t |do not )?have|bring|bringing|don['’]?t forget)\s+(?:(?:a|an|your|your own|their|their own|any)\s+)?(?:[\p{L}\p{N}'’-]+[,\s]+(?:or\s+|and\s+)?(?:a\s+|an\s+|your\s+)?){0,4}$/iu;
  const HOST_IS = /\b(?:hosted|sponsored|presented|organized|organised|run) by\b[^,.;!?]*,\s*(?:a|an|the|our)\b[^.;!?]*$/i;
  const THERE_TOO = /^\s+(?:will be|are|is)\s+(?:also\s+)?(?:there|on site|on-site|on hand|available|selling|for sale)\b/i;
  function passing(v, doc, m) {
    const text = doc.text;
    let a = m.start;
    while (a > 0 && !/[.!?;\n]/.test(text[a - 1])) a--;
    let b = m.end;
    while (b < text.length && !/[.!?;\n]/.test(text[b])) b++;
    const before = text.slice(a, m.start);
    const t = THROUGH.exec(before);
    if (t && !MOTION.test(t[1])) {
      // A list: "through music, movement and puppetry" (up to "to learn").
      const list = text.slice(a + t.index, b).split(/\s+to\s+(?=\p{L})/u)[0];
      if (/,|\band\b|&/.test(list)) return true;
    }
    if (HELPING.test(before) || LIKE.test(before) || EQUIPMENT.test(before) || HOST_IS.test(before)) return true;
    if (THERE_TOO.test(text.slice(m.end, m.end + 40))) return true;
    // "A book club for movies": a club, group or night for another subject.
    const after = /^\s+for\s+(?:the\s+|a\s+|an\s+)?/.exec(text.slice(m.end, m.end + 20));
    if (after && FORMAT_END.test(m.words)) {
      const from = m.end + after[0].length;
      const next = scan(v, text.slice(from, from + 40), QUESTION_LISTS, 0, "question");
      if (next.some((o) => o.kind === "topic" && o.tag !== m.tag && o.i === 0)) return true;
    }
    return m.tag === "festival" && CREDITS.test(text.slice(a, b));
  }

  // Every match in an event's title and description, with where it was
  // found: topics, facets and audience groups (place words only mark the
  // venue's own name, whose words give no topic). `where`: the event's
  // { location, organizer }, when known. The server's facts step reads
  // facets from this.
  function read(title, description, vocabulary, where) {
    const v = vocabulary || builtin();
    const t = String(title || "").slice(0, 400),
      d = String(description || "").slice(0, TEXT_READ);
    const names = where ? venueNames(v, where) : [];
    const tm = scan(v, t, EVENT_LISTS.title, 0, "event", names),
      dm = scan(v, d, EVENT_LISTS.description, DESCRIPTION_READ, "event", names);
    const nt = numbered(v, tm, "title"),
      nd = numbered(v, dm, "description", DESCRIPTION_READ);
    // "For adults 60 and over": older adults, not every adult.
    const older = (ns, m) => m.tag === "adults" && ns.some((n) => n.tag === "older" && m.start < n.end && m.end > n.start);
    let out = [
      ...byAges(tm, nt).filter((m) => !older(nt, m)).map((m) => ({ ...m, in: "title" })),
      ...byAges(dm, nd).filter((m) => !older(nd, m)).map((m) => ({ ...m, in: "description" })),
      ...nt.filter((n) => !(n.tag === "adults" && tm.some((m) => m.tag === "adults"))),
      ...nd.filter((n) => !(n.tag === "adults" && dm.some((m) => m.tag === "adults"))),
    ];
    // Stated ages decide: a group named only by a word is kept when it
    // fits the ages the title or description states ("a program for kids
    // and their parents, ages 0-5" is not for school-age kids).
    const stated = [...nt, ...nd].reduce((a, n) => joinAges(a, n.ages), null);
    if (stated) out = out.filter((m) => m.kind !== "audience" || m.ages || fitsAges(m.tag, stated));
    // A word of a name in the title: a first name ("Art Lindqvist"), a
    // talk in a group's name ("Talk of the Town Book Group").
    out = out.filter((m) => !(m.in === "title" && m.kind === "topic" && (firstName(v, tm.doc, m) || groupName(tm.doc, m) || volunteerFor(tm.doc, m))));
    const nature = natureWalk(v, t, tm, dm, where);
    if (nature) out.push(nature);
    const live = liveAct(v, t, out);
    if (live) out.push(live);
    // A meeting gets no topic from its agenda, nor any audience but its
    // title's; a closing notice gets neither.
    const meeting = meetingTitle(t),
      closed = CLOSED_TITLE.test(t);
    // "Riverton Arts Council Presents ...": the body's name
    // is not what the event is.
    const presents = PRESENTS.exec(t);
    if (presents) out = out.filter((m) => !(m.kind === "topic" && m.in === "title" && m.end <= presents.index + presents[0].length));
    if (meeting || closed)
      return out.filter((m) => m.kind !== "topic" && !(m.kind === "audience" && (closed || m.in !== "title")));
    return out.filter((m) => !(m.kind === "topic" && m.in === "description" && (inName(dm.doc, m) || passing(v, dm.doc, m))));
  }
  // The tags an event's own words give, in the vocabulary's order: topics,
  // audience groups, and facets plainly stated (not negated, not about
  // another time; `weak` phrases left out). On the server, facts.js decides
  // an event's fields. Given an event object instead of a title, the same
  // as tagsOfEvent.
  function tagsOfText(title, description, vocabulary, matches) {
    if (title && typeof title === "object") return tagsOfEvent(title, description);
    const v = vocabulary || builtin();
    const found = new Set();
    for (const m of matches || read(title, description, v))
      if (m.kind === "topic" || (!m.negated && !m.other_time && m.list !== "weak")) found.add(m.tag);
    return v.order.filter((t) => found.has(t));
  }
  // The place kinds of a location or organizer name.
  // Many events share a location: each name is read once per vocabulary.
  const PLACE_PARTS = /\s*(?:[,;|()\n@•]|\s[-–—]\s|\bat\s)\s*/i;
  const BUSINESS_PLACES = new Set(["bar", "restaurant", "cafe"]);
  const SHOP_HEAD = /\b(?:(?:hair|nail|beauty|day)\s+)?(?:salon|salons|spa|barbershop|barber shop|barbers?|boutique|bank|realty|realtors?|real estate|insurance|pharmacy|cleaners|florist|nails|dental|dentistry|optical|opticians?|jewelers?|jewellers?|tattoo|tattoo studio)\s*$/i;
  const placeCache = new WeakMap();
  function placesIn(v, text) {
    text = String(text || "").slice(0, 300);
    if (!text) return [];
    let cache = placeCache.get(v);
    if (!cache) placeCache.set(v, (cache = new Map()));
    let found = cache.get(text);
    if (!found) {
      const tags = new Set();
      // Each part of the name on its own ("Riverton Library, Room B",
      // "Lakeside Park @ the Riverton Tavern"). A business named after
      // another kind of place is the business: "Pine Hollow Library Pub" is
      // a bar; a shop or a salon ("Gallery Nine Nail Salon") is none of the
      // kinds.
      for (const part of text.split(PLACE_PARTS)) {
        if (!part || !part.trim() || SHOP_HEAD.test(part)) continue;
        const ms = scan(v, part, PLACE_LISTS, 0, "place").filter((m) => m.kind === "place");
        // Another kind right before a bar, restaurant or cafe names it:
        // "Library Pub", "Farm Brewery" (not "Library Book Cafe").
        const named = (m) => !BUSINESS_PLACES.has(m.tag) &&
          ms.some((o) => BUSINESS_PLACES.has(o.tag) && o.start > m.start && /^\s+$/.test(part.slice(m.end, o.start)));
        for (const m of ms) if (!named(m)) tags.add(m.tag);
      }
      found = [...tags];
      if (cache.size >= 5000) cache.clear();
      cache.set(text, found);
    }
    return found.slice();
  }
  // A location that is only a room ("Community Room", "Meeting Room B,
  // 2nd floor"): the room of the organizer's own building.
  const ROOM_ONLY = /^[^,\d]{0,40}\b(?:room|rm|lobby|wing|lab|studio|annex|gym|gymnasium|area|space|corner)\b(?:\s+[a-z0-9])?\s*(?:,\s*(?:\d+(?:st|nd|rd|th)|first|second|third|ground|lower|upper|main) (?:floor|level))?\s*$/i;
  // What kind of place an event is held in: from its location; when it has
  // none (or names only a room), from its organizer. Never from the
  // description. `online`: an event held online has no place.
  function placesOf(location, organizer, vocabulary, online) {
    const v = vocabulary || builtin();
    location = String(location || "").trim();
    let found = placesIn(v, location);
    if (!found.length && organizer && !online && (!location || ROOM_ONLY.test(location))) found = placesIn(v, organizer);
    return v.order.filter((t) => found.includes(t));
  }
  // An event's audience groups and place kinds: { audience, places }.
  // `matches`: read(...) for the event, when already done.
  function kindsOf(e, vocabulary, matches) {
    const v = vocabulary || builtin();
    const audience = new Set(audienceOfFields(e, v));
    // Ages the source states decide over the event's words.
    const ages = agesOfFields(e, v);
    // A meeting's agenda names many groups that are not its audience.
    if (e.category !== "government")
      for (const m of matches || read(e.title, e.description, v, whereOf(e)))
        if (m.kind === "audience" && !m.negated && fitsAges(m.tag, ages)) audience.add(m.tag);
    // Only an online setting the source states keeps the organizer's place
    // out: one read from the description may be wrong (the event may be
    // held at the organizer's own place).
    const guessed = Array.isArray(e.from_description) && e.from_description.includes("setting");
    return { audience: v.order.filter((t) => audience.has(t)), places: placesOf(e.location, organizerOf(e), v, e.setting === "online" && !guessed) };
  }
  // The facets an event's fields give: setting, cost (free or paid),
  // registration.
  function facetsOfFields(e) {
    const out = [];
    if (e.setting === "online" || e.setting === "hybrid") out.push("online");
    if (e.setting === "hybrid") out.push("hybrid");
    if (e.setting === "outdoors" || e.setting === "mixed") out.push("outdoors");
    if (e.setting === "indoors" || e.setting === "mixed") out.push("indoors");
    const cost = String(e.cost || "").trim();
    if (/^(?:free\b|\$0(?:\.00)?\b)/i.test(cost) && !/\$\s*[1-9]|\$\s*0\.[1-9]/.test(cost)) out.push("free");
    // A price above zero (not only a suggested donation), or an explicit
    // paid/ticketed label: "$15", "Adults $12, children $6", "Ticketed", "Paid".
    else if (
      (/[$€£]\s*0*[1-9]|[$€£]\s*0?\.\d*[1-9]/.test(cost) ||
        /^(?:paid|ticketed|tickets?\s+required|admission\s+fee|fee\s+required)\b/i.test(cost)) &&
      !/^\s*(?:suggested |optional )?donations?\b/i.test(cost)
    )
      out.push("paid");
    if (e.registration === "drop-in") out.push("drop-in");
    if (e.registration === "required") out.push("sign-up required");
    if (e.registration === "opens-soon") out.push("sign-up opens soon");
    if (e.registration === "waitlist") out.push("sign-up waitlist");
    if (e.registration === "closed") out.push("sign-up closed");
    return out;
  }
  // All the tags of an event, in the vocabulary's order: its topics (its
  // own tags that are topics, and, for a collected listing, those its words
  // give), the facets of its fields, its audience groups and place kinds.
  // An event from the API already carries `audience_tags` and `place_tags`
  // (worked out by the server with the same vocabulary); they are used as
  // they are.
  function tagsOfEvent(e, vocabulary) {
    const v = vocabulary || builtin();
    if (!e || typeof e !== "object") return [];
    const found = new Set();
    for (const t of Array.isArray(e.tags) ? e.tags : []) {
      const name = String(t).toLowerCase();
      if (v.tags.has(name) && v.tags.get(name).kind === "topic") found.add(name);
    }
    let kinds;
    if (Array.isArray(e.audience_tags) && Array.isArray(e.place_tags)) kinds = { audience: e.audience_tags, places: e.place_tags };
    else {
      const matches = read(e.title, e.description, v, whereOf(e));
      const no = Array.isArray(e.not_inferred) ? e.not_inferred : [];
      if (e.category !== "government" && e.source_key && e.source_key !== "community" && !no.includes("tags"))
        for (const m of matches) if (m.kind === "topic" && !no.includes("tags:" + m.tag)) found.add(m.tag);
      kinds = kindsOf(e, v, matches);
    }
    for (const t of [...kinds.audience, ...kinds.places, ...facetsOfFields(e)]) if (v.tags.has(t)) found.add(t);
    return v.order.filter((t) => found.has(t));
  }

  // Ages in a question: "for a 4 year old", "ages 6 to 8", "my 18 month
  // old", "21+", "55 and better", "12 and under", "3rd graders". Named as a
  // group only when the age says which one; the number stays in the
  // question for the search.
  // Up to an age: a small child (babies, young) or a child (kids); "under
  // 18" names no one group.
  // A person's stated age: "my mom who is 80", "my dad is 75", "my son,
  // who's 9" (not "my dad is 5 minutes away").
  const PERSON_AGE =
    /\b(?:mom|mother|mum|dad|father|grandma|grandmother|grandpa|grandfather|granny|husband|wife|partner|spouse|aunt|uncle|neighbou?r|friend|son|daughter|kid|child|grandson|granddaughter|nephew|niece|brother|sister|he|she)\b,?\s+(?:who\s+is|who['’]?s|is|turned|turns|just turned|will be)\s+(\d{1,3})\b(?!\s*(?:minutes?|mins?|miles?|hours?|hrs?|blocks?|km|dollars?|bucks|percent|%|feet|ft|inches|pounds?|lbs?|am|pm|a\.m|p\.m|o['’]?clock|:|\.\d|weeks?|wks?|months?|mos?|days?))/gi;
  // A grade in words: "my third grader", "a first grader", "my kindergartner".
  const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth"];
  const GRADE_WORDS = new RegExp(`\\b(?:(${ORDINALS.join("|")})[\\s-]+grade(?:rs?)?|kindergart(?:e)?ners?)\\b`, "gi");
  const underGroup = (top) => (top < 0 ? null : top <= 2 ? "babies" : top <= 5 ? "young" : top <= 12 ? "kids" : null);
  const QUESTION_AGES = [
    [/\b(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})[\s-]*(?:years?|yrs?)[\s-]*olds?\b|\bages?\s+(\d{1,2})\s*(?:-|–|to|through|thru|and)\s*(\d{1,2})\b/gi,
      (m) => [+(m[1] || m[3]), +(m[2] || m[4])]],
    [/\b(\d{1,2})[\s-]*months?[\s-]*olds?\b/gi, (m) => (+m[1] <= 35 ? [0, 2] : null)],
    [/\b(\d{1,2})[\s-]*(?:years?|yrs?)[\s-]*olds?\b|\b(\d{1,2})\s*y\.?o\b|\b(?:age|aged)\s+(\d{1,2})\b(?!\s*(?:-|–|to|through|and|\+))/gi,
      (m) => [+(m[1] || m[2] || m[3]), +(m[1] || m[2] || m[3])]],
    [/\b(?:ages?\s+)?(\d{1,2})\s*(?:\+|(?:and|&) (?:up|over|older|better)\b|or (?:older|over)\b)/gi, (m) => (+m[1] >= 18 ? [+m[1], 200] : null)],
    [UNDER, (m) => ({ groups: [underGroup(m[1] != null ? +m[1] - 1 : +m[2])].filter(Boolean) })],
    [GRADES, (m) => {
      const r = gradeRange(m);
      return r ? { groups: groupsOfGrades(r.lo, r.hi) } : null;
    }],
    [PERSON_AGE, (m) => [+m[1], +m[1]]],
    [GRADE_WORDS, (m) => {
      const n = m[1] ? ORDINALS.indexOf(m[1].toLowerCase()) + 1 : 0;
      return { groups: groupsOfGrades(n, n) };
    }],
  ];
  function agesInQuestion(v, doc) {
    const out = [],
      taken = [];
    for (const [re, range] of QUESTION_AGES) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(doc.text))) {
        const start = m.index,
          end = m.index + m[0].length;
        if (taken.some(([a, b]) => start < b && end > a)) continue;
        taken.push([start, end]);
        const r = range(m);
        if (!r) continue;
        // Named only when the ages fall in one group, as for an event's
        // stated ages ("9 to 12" is tweens); ages across groups are the
        // search's business.
        const groups = !Array.isArray(r) ? r.groups
          : r[1] >= 200 ? [r[0] >= 55 ? "older" : "adults"] : r[0] === r[1] ? [groupOfAge(r[0])] : groupsOfRange(r[0], r[1]);
        const a = groups[0];
        if (groups.length !== 1 || !v.tags.has(a)) continue;
        if (Array.isArray(r) && r[1] < 200 && a !== "tweens" && groupOfAge(r[0]) !== groupOfAge(r[1])) continue;
        const i = doc.toks.findIndex((t) => t.start >= start);
        out.push({ tag: a, kind: "audience", list: "ask", words: m[0], start, end, i });
      }
    }
    return out;
  }
  const NAME_ONLY = new Set(["mall", "home", "garden", "park", "pool", "court", "gym", "studio", "table", "floor", "field", "beach",
    "lake", "pond", "barn", "lawn", "yard", "patio", "deck", "porch", "rooftop", "plaza", "square", "commons", "green"]);
  const NAME_FILLER = new Set(["in", "the", "at", "a", "an", "from", "on", "to", "of", "by", "my", "our", "your", "shopping"]);
  function nameOnly(doc, i, j) {
    let named = false;
    for (let k = i; k < j; k++) {
      const w = doc.toks[k].word;
      if (NAME_ONLY.has(w) || NAME_ONLY.has(w.replace(/e?s$/, ""))) named = true;
      else if (!NAME_FILLER.has(w)) return false;
    }
    return named;
  }
  // ("In person" alone is not online too; "in person and online" is
  // hybrid, the longer phrase.)
  const NOT_ONLINE_ASK = /\b(?:in[- ]person only|only in[- ]person|in[- ]person|offline|off-line|face[- ]to[- ]face|irl|(?:no|without|not on|not over|not via|not using) zoom)\b/gi;
  // Besides the words that turn a statement around: "nothing online",
  // "without zoom".
  const QUESTION_NEGATION = new Set(["nothing", "without", "except", "excluding"]);
  // The tags a question names: [{ tag, kind, words, start, end, negated }],
  // in the order they appear. `words` is the question's own text from start
  // to end; `negated` is true for "not online", "not in a pub" ("no sign
  // up" is drop-in). Kinds: topic, facet, audience, place.
  function tagsOfQuestion(question, vocabulary) {
    const v = vocabulary || builtin();
    const text = String(question || "").slice(0, 500);
    const ms = scan(v, text, QUESTION_LISTS, 0, "question");
    const doc = ms.doc;
    const best = new Map();
    const extra = [];
    // "Kid-free", "child-free": not for kids.
    if (v.tags.has("kids"))
      for (const m of text.matchAll(/\b(?:kid|child)[- ]?free\b|\b(?:kids|children)-free\b/gi)) extra.push({ tag: "kids", kind: "audience", words: m[0], start: m.index, end: m.index + m[0].length, i: -1, not: true });
    // "In person only", "offline", "face to face": not online.
    if (v.tags.has("online"))
      for (const m of text.matchAll(NOT_ONLINE_ASK)) extra.push({ tag: "online", kind: "facet", words: m[0], start: m.index, end: m.index + m[0].length, i: -1, not: true });
    const ages = agesInQuestion(v, doc);
    const all = [...ms, ...ages, ...extra];
    // A facet's words inside a longer phrase of another facet are that
    // phrase's: "that cost nothing" is free, not "that cost" (paid); "in
    // person and online" is hybrid, not "in person" (not online).
    const outdone = (m) => m.kind === "facet" &&
      all.some((o) => o !== m && o.kind === "facet" && o.tag !== m.tag && o.start <= m.start && o.end >= m.end && o.end - o.start > m.end - m.start);
    for (const m of all) {
      if (outdone(m)) continue;
      // A group's word next to an age that names a group: the age decides
      // ("kids under 5" are young children).
      if (m.kind === "audience" && !ages.includes(m) && ages.some((n) => n.tag !== m.tag && m.end >= n.start - 2 && m.start <= n.end)) continue;
      // A word that is often part of an event's name never names a facet
      // by itself: "laps at the mall", "music in the park", "pool party".
      if (m.kind === "facet" && m.i >= 0 && nameOnly(doc, m.i, m.j)) continue;
      let no = m.not;
      if (!no && m.i >= 0) {
        const k = negationAt(doc, m.i);
        // A negation that is part of another match is that match's own:
        // "not free" (paid), "registration isn't open yet". A match that
        // shares words with it is dropped ("free" in "not free").
        const owner = k >= 0 && all.find((o) => o !== m && o.i >= 0 && o.i <= k && o.j > k && !o.not);
        if (owner && m.i < owner.j && m.j > owner.i) continue;
        no = (k >= 0 && !owner) || (m.i > 0 && QUESTION_NEGATION.has(doc.toks[m.i - 1].word)) ||
          // "Without the kids", "except my teens".
          (m.i > 1 && /^(?:the|my|our|any|a|an)$/.test(doc.toks[m.i - 1].word) && QUESTION_NEGATION.has(doc.toks[m.i - 2].word)) ||
          // "Anything but online", "everything but sports".
          (m.i > 1 && doc.toks[m.i - 1].word === "but" && /^(?:anything|everything|all|something|nothing)$/.test(doc.toks[m.i - 2].word));
      }
      const hit = { tag: m.tag, kind: m.kind, words: m.words, start: m.start, end: m.end, negated: !!no };
      // "Date night" is never a date: said so for the search's date reader.
      if (/\bdates?\b/i.test(m.words)) hit.not_a_date = true;
      const had = best.get(m.tag);
      if (!had || hit.start < had.start || (hit.start === had.start && hit.end > had.end)) best.set(m.tag, hit);
    }
    return [...best.values()].sort((a, b) => a.start - b.start || b.end - a.end);
  }

  // ------------------------------------------------------- site settings

  const NAME = /^[\p{L}\p{N}][\p{L}\p{N} &'’-]{0,39}$/u;
  const HOST = /^(?=.{4,100}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
  const LISTS = ["title", "text", "ask"];
  const KINDS = ["topic", "facet", "audience", "place"];
  // Words before a group that make it someone else's ("parents of
  // children"), and prices ("Kids eat free", "$5 for seniors").
  const AUDIENCE_BEFORE = ["parents of", "parent of", "caregivers of", "caregiver of", "families of", "grandparents of",
    "teachers of", "mothers of", "fathers of", "moms of", "dads of", "educators of", "raising", "working with", "work with"];
  const AUDIENCE_PRICE_BEFORE =
    /(?:(?:\$\s*\d+(?:\.\d\d)?|\bfree|\bhalf[- ]price|\bdiscounts?|\bdiscounted\s+\w+)\s+(?:admission\s+|tickets?\s+|entry\s+)?(?:for|to)\s+(?:all\s+|our\s+)?|\$\s*\d+(?:\.\d\d)?\s*(?:\/|per|each)?\s*)$/i;
  // "$10 for seniors", "free for kids under 12", "Children $5".
  // "talk" followed by "to" or "with" is a verb ("talk to a lawyer"),
  // unless a word such as "a" or "the" makes it a noun ("a talk with the
  // author").
  const TALK_NOUN = new Set(["a", "the", "this", "that", "our", "their", "his", "her", "its", "special", "public", "short", "brief", "free"]);
  function talkVerb(doc, i, j) {
    if (j !== i + 1 || !/^talks?$/.test(doc.toks[i].word) || j >= doc.toks.length) return false;
    if (!/^(?:to|with)$/.test(doc.toks[j].word) || !/^[ \t]+$/.test(doc.gaps[j] || "")) return false;
    return !(i > 0 && TALK_NOUN.has(doc.toks[i - 1].word) && /^[ \t]+$/.test(doc.gaps[i] || ""));
  }
  function audiencePrice(doc, i) {
    const before = doc.text.slice(Math.max(0, doc.toks[i].start - 60), doc.toks[i].start);
    if (!/[$]|free|half|discount/i.test(before)) return false;
    if (AUDIENCE_PRICE_BEFORE.test(before)) return true;
    const w = doc.toks[i].word;
    return (w === "for" || w === "to") && /(?:\bfree|\$\s*\d+(?:\.\d\d)?|\bhalf[- ]price|\bdiscount(?:ed)?)\s*$/i.test(before);
  }
  const AUDIENCE_PRICE_AFTER =
    /^[\s,:]*(?:\(?\s*(?:ages?\s*)?(?:\d{1,2}\s*(?:\+|and (?:under|over|up|older)|-\s*\d{1,2})|under \d{1,2})\s*\)?\s*)?(?:are |is |get in |go |ride |eat |enter |pay |admitted )?(?:free\b|\$|half[- ]price|half off|discount|\d+\s*%|\d+(?:\.\d\d)?\s*(?:dollars|each))/i;
  // A group named as someone else's people: "Grades 7/8 Parent Night",
  // "Teen Center Staff Meeting", "Newborn Care Class" (for parents),
  // "kids' teachers".
  const AUDIENCE_OTHERS_AFTER =
    /^\s*(?:[\/&]\s*\d{1,2}(?:st|nd|rd|th)?\s*)*(?:grades?\s+)?(?:(?:center|centre|room|program|programs|department|dept|services?|ministry|library)\s+)?(?:parents?|parenting|teachers?|staff|coaches|counselors?|counsellors?|caregivers?|care|cpr|first aid|providers?|professionals?|educators?|librarians?|chaperones?|employees|workers|advocates?|nurses?)\b/i;
  // A group word in the name of a work: "Puppet Show: The Children of the Moon".
  const WORK_TITLE_AFTER = /^\s+(?:of|Of|OF)\s+(?:(?:the|The|THE)\s+)?(?!(?:All|Any|Every|Our|Your|Ages?|Members?|Staff|Parents?|ALL|ANY|AGES)\b)\p{Lu}/u;
  const isObject = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
  // One level of "(a|b)" groups, balanced.
  // The forms one written phrase stands for, without writing them out.
  const MAX_FORMS = 64,
    MAX_SITE_FORMS = 4000;
  function formsOf(phrase) {
    let n = 1;
    for (const m of String(phrase).matchAll(/\(([^()]*)\)(\?)?/g)) {
      n *= m[1].split("|").length + (m[2] ? 1 : 0);
      if (n > 1e6) break;
    }
    return /-/.test(phrase) ? n * 2 : n;
  }
  const groupsOK = (w) => /^[^()]*(?:\([^()]*\)\??[^()]*)*$/.test(w);
  const wordList = (words) =>
    Array.isArray(words) &&
    words.length <= 200 &&
    words.every((w) => typeof w === "string" && w.trim() && w.length <= 80 && /[\p{L}\p{N}]/u.test(w) && groupsOK(w));

  // Checks the "tags" section of a site's settings. Returns { value,
  // problems }; a bad part is left out and described in one sentence.
  //   { "builtin": true,
  //     "add": { "pickleball": ["pickleball", "paddle sports"],
  //              "music": ["steel drum"],
  //              "online": { "ask": ["livestreamed"] } },
  //     "not": { "art": ["art deco"] },
  //     "meeting_hosts": ["meet.example.org"] }
  // A switched-off tag is an empty list, in the value as in the settings,
  // so that the value checked again is the same value (the server sends it
  // to the page, whose search checks it again).
  const switchedOff = (lists) => Array.isArray(lists) && !lists.length;
  const own = (o, k) => o !== null && typeof o === "object" && Object.hasOwn(o, k);
  function settings(raw) {
    const value = { builtin: true, add: {}, not: {}, meeting_hosts: [] },
      problems = [];
    if (raw == null) return { value, problems };
    if (!isObject(raw)) {
      problems.push('tags should be an object such as {"add": {"pickleball": ["pickleball"]}}; using the built-in tags.');
      return { value, problems };
    }
    for (const key of Object.keys(raw))
      if (!["builtin", "add", "not", "meeting_hosts"].includes(key) && !key.startsWith("_"))
        problems.push(`tags.${key} is not a setting; ignored.`);
    if (own(raw, "builtin")) {
      if (typeof raw.builtin === "boolean") value.builtin = raw.builtin;
      else problems.push("tags.builtin should be true or false; using true.");
    }
    // At most 200 words in a list, also when one tag is named twice ("Art"
    // and "art").
    const join = (where, had, words) => {
      const all = [...had, ...words.map((w) => w.trim())];
      const note = `tags.${where}: at most 200 words; the rest are ignored.`;
      if (all.length > 200 && !problems.includes(note)) problems.push(note);
      return all.slice(0, 200);
    };
    for (const part of ["add", "not"]) {
      if (!own(raw, part)) continue;
      if (!isObject(raw[part])) {
        problems.push(`tags.${part} should be an object of tags and word lists; ignored.`);
        continue;
      }
      // ("_note" keys are comments; "__proto__" is reported below.)
      const entries = Object.entries(raw[part]).filter(([k]) => !k.startsWith("_") || k in Object.prototype);
      if (entries.length > 100) problems.push(`tags.${part}: at most 100 tags; the rest are ignored.`);
      for (const [name, words] of entries.slice(0, 100)) {
        const tag = name.trim().toLowerCase();
        // ("constructor", "tostring": names every object has.)
        if (!NAME.test(tag) || tag in Object.prototype) {
          problems.push(`tags.${part}: "${name.slice(0, 40)}" is not a usable tag name (up to 40 letters, digits, spaces, hyphens, apostrophes or "&"); ignored.`);
          continue;
        }
        if (part === "add" && switchedOff(value.add[tag])) {
          problems.push(`tags.add.${tag} is switched off by an empty list; its other words are ignored.`);
          continue;
        }
        if (part === "add" && isObject(words)) {
          const bad = Object.keys(words).filter((k) => !LISTS.includes(k) && k !== "kind" && !k.startsWith("_"));
          const lists = LISTS.filter((k) => own(words, k));
          if (bad.length || !lists.length || !lists.every((k) => wordList(words[k]))) {
            problems.push(`tags.add.${tag} should be a list of words, or an object with "title", "text" or "ask" lists of words (up to 200, at most 80 characters each); ignored.`);
            continue;
          }
          // A tag of the site's own may be a kind of audience or of place.
          let kind = null;
          if (own(words, "kind")) {
            const builtinKind = own(VOCABULARY, tag) ? VOCABULARY[tag].kind : null;
            if (!KINDS.includes(words.kind) || words.kind === "facet")
              problems.push(`tags.add.${tag}.kind should be "topic", "audience" or "place"; using "topic".`);
            else if (builtinKind && builtinKind !== words.kind)
              problems.push(`tags.add.${tag}.kind: "${tag}" is a built-in ${builtinKind}; its kind stays.`);
            else kind = words.kind;
          }
          const into = (value.add[tag] = value.add[tag] || { title: [], text: [], ask: [] });
          if (kind) into.kind = kind;
          for (const k of lists) into[k] = join(`add.${tag}.${k}`, into[k], words[k]);
          continue;
        }
        if (!wordList(words)) {
          problems.push(`tags.${part}.${tag} should be a list of up to 200 words or phrases of at most 80 characters; ignored.`);
          continue;
        }
        if (part === "add") {
          // An empty list switches the tag off, whatever came before it.
          if (!words.length) value.add[tag] = [];
          else {
            const into = (value.add[tag] = value.add[tag] || { title: [], text: [], ask: [] });
            for (const k of LISTS) into[k] = join(`add.${tag}`, into[k], words);
          }
        } else value.not[tag] = join(`not.${tag}`, value.not[tag] || [], words);
      }
    }
    // Each phrase with choices stands for several forms ("(a|b) (c|d)" is
    // four); the site's words go to every visitor's page, so their forms
    // are capped: per phrase, and in all.
    let total = 0,
      refused = 0;
    const refuse = (text) => {
      if (++refused <= 10) problems.push(text);
    };
    const allowed = (where, w) => {
      const n = formsOf(w);
      if (n > MAX_FORMS) refuse(`tags.${where}: "${w.slice(0, 40)}" stands for ${n} forms (at most ${MAX_FORMS}); left out.`);
      else if (total + n > MAX_SITE_FORMS) refuse(`tags.${where}: "${w.slice(0, 40)}" left out: the site's words stand for more than ${MAX_SITE_FORMS} forms in all.`);
      else {
        total += n;
        return true;
      }
      return false;
    };
    for (const [tag, lists] of Object.entries(value.add)) {
      if (switchedOff(lists)) continue;
      // A phrase in several lists is counted, and left out, once.
      const ok = new Map();
      for (const k of LISTS) for (const w of lists[k]) if (!ok.has(w)) ok.set(w, allowed(`add.${tag}`, w));
      for (const k of LISTS) lists[k] = lists[k].filter((w) => ok.get(w));
    }
    for (const tag of Object.keys(value.not)) value.not[tag] = value.not[tag].filter((w) => allowed(`not.${tag}`, w));
    if (refused > 10) problems.push(`tags: ${refused - 10} more phrases left out for the same reasons.`);
    // A "not" list for a tag that does not exist would do nothing.
    for (const tag of Object.keys(value.not))
      if (!(value.builtin && own(VOCABULARY, tag)) && !(own(value.add, tag) && !switchedOff(value.add[tag]))) {
        problems.push(`tags.not.${tag}: there is no tag "${tag}"; ignored.`);
        delete value.not[tag];
      }
    if (own(raw, "meeting_hosts")) {
      const hosts = raw.meeting_hosts;
      if (!Array.isArray(hosts) || hosts.length > 50) problems.push("tags.meeting_hosts should be a list of up to 50 host names such as meet.example.org; ignored.");
      else
        for (const h of hosts) {
          const host = String(h || "").trim().toLowerCase().replace(/^www\./, "");
          if (typeof h === "string" && HOST.test(host)) value.meeting_hosts.push(host);
          else problems.push(`tags.meeting_hosts: "${String(h).slice(0, 60)}" is not a host name such as meet.example.org; ignored.`);
        }
    }
    return { value, problems };
  }

  // The vocabulary in force for a site: the built-in tags merged with the
  // site's settings (the value settings() returns; null for none). Compiled
  // once per settings value.
  const compiled = new WeakMap();
  let builtinVocabulary = null;
  function builtin() {
    return (builtinVocabulary = builtinVocabulary || build(settings(null).value));
  }
  function compile(value) {
    if (!isObject(value)) return builtin();
    if (!compiled.has(value)) compiled.set(value, build(value));
    return compiled.get(value);
  }
  function build(v) {
    const defs = new Map();
    if (v.builtin !== false)
      for (const [name, t] of Object.entries(VOCABULARY)) {
        const copy = { ...t };
        for (const k of ["title", "text", "alone", "lead", "start", "weak", "ask", "not", "before", "after"])
          copy[k] = [...(t[k] || [])];
        defs.set(name, copy);
      }
    for (const [name, words] of Object.entries(v.add || {})) {
      if (switchedOff(words)) {
        defs.delete(name); // an empty list switches a tag off
        continue;
      }
      const t = defs.get(name) || { kind: words.kind || "topic", title: [], text: [], alone: [], lead: [], start: [], weak: [], ask: [], not: [], before: [], after: [] };
      for (const k of LISTS) t[k].push(...(words[k] || []));
      defs.set(name, t);
    }
    for (const [name, words] of Object.entries(v.not || {})) if (defs.has(name)) defs.get(name).not.push(...words);
    const tags = new Map();
    for (const [name, t] of defs) {
      if (t.kind === "audience") {
        t.before = [...(t.before || []), ...AUDIENCE_BEFORE, audiencePrice];
        t.after = [...(t.after || []), AUDIENCE_PRICE_AFTER, AUDIENCE_OTHERS_AFTER, WORK_TITLE_AFTER];
      }
      tags.set(name, {
        name,
        kind: t.kind,
        field: t.field,
        value: t.value,
        // A word before a match is matched as written (no plural).
        before: (t.before || []).flatMap((g) => (g instanceof RegExp || typeof g === "function" ? [g] : compilePhrases([g]).map((e) => ({ ...e, last: null })))),
        after: (t.after || []).flatMap((g) => (g instanceof RegExp ? [g] : compilePhrases([g]))),
      });
    }
    // The phrases, written out, by first words: built when first read (a
    // page that never reads a question never builds the question words).
    // `n` keeps the vocabulary's order: tag, then list, then phrase.
    const PHRASE_LISTS = ["title", "text", "alone", "lead", "start", "weak", "ask", "not"];
    const phrases = (ask) => () => {
      const entries = [];
      let ti = 0;
      for (const [name, t] of defs) {
        PHRASE_LISTS.forEach((list, li) => {
          if ((list === "ask") !== ask) return;
          compilePhrases(t[list]).forEach((e, k) => {
            e.tag = name;
            e.kind = t.kind;
            e.list = list;
            e.n = ti * 1e6 + li * 1e5 + k;
            entries.push(e);
          });
        });
        ti++;
      }
      return index(entries);
    };
    const out = {
      tags,
      order: [...tags.keys()],
      topics: [...tags.values()].filter((t) => t.kind === "topic").map((t) => t.name),
      facets: [...tags.values()].filter((t) => t.kind === "facet").map((t) => t.name),
      audience: [...tags.values()].filter((t) => t.kind === "audience").map((t) => t.name),
      places: [...tags.values()].filter((t) => t.kind === "place").map((t) => t.name),
      meeting_hosts: [...(v.meeting_hosts || [])],
    };
    // Question words in an index of their own: events never read them.
    lazy(out, "index", phrases(false));
    lazy(out, "askIndex", phrases(true));
    return out;
  }
  function lazy(obj, key, make) {
    Object.defineProperty(obj, key, {
      configurable: true,
      enumerable: true,
      get() {
        const value = make();
        Object.defineProperty(obj, key, { value, enumerable: true });
        return value;
      },
    });
  }

  return {
    VOCABULARY,
    DESCRIPTION_READ,
    TEXT_READ,
    MAX_TAGS,
    settings,
    compile,
    read,
    tagsOfText,
    tagsOfQuestion,
    tagsOfEvent,
    audienceOfFields,
    placesOf,
    kindsOf,
    whereOf,
    expand,
  };
});
