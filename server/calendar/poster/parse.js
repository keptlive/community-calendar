"use strict";
const { clock, dateOnly, addDays, text } = require("../lib");
const months = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const registrationDate =
  /\b(?:registration|register|sign[ -]?up|booking|rsvp|tickets?)\b.*\b(?:opens?|starts?|begins?|closes?|ends?|deadline|by|before|until)\b|\bdeadline\b/i;
const alternateDate = /\brain date\b|\breschedul|\bpostponed from\b/i;
function parseDate(line) {
  const out = [];
  for (const m of String(line).matchAll(
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?[,]?\s+(20\d{2})\b/gi,
  )) {
    const d = `${m[3]}-${String(months.findIndex((x) => x.startsWith(m[1].toLowerCase().slice(0, 3))) + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
    if (dateOnly(d)) out.push(d);
  }
  for (const m of String(line).matchAll(/\b20\d{2}-\d{2}-\d{2}\b/g))
    if (dateOnly(m[0])) out.push(m[0]);
  for (const m of String(line).matchAll(
    /\b(\d{1,2})\/(\d{1,2})\/(20\d{2}|\d{2})\b/g,
  )) {
    const d =
      (m[3].length === 2 ? "20" + m[3] : m[3]) +
      "-" +
      m[1].padStart(2, "0") +
      "-" +
      m[2].padStart(2, "0");
    if (dateOnly(d)) out.push(d);
  }
  return [...new Set(out)];
}
function parseTimes(input) {
  const line = String(input)
    .replace(/\bnoon\b/gi, "12:00 PM")
    .replace(/\bmidnight\b/gi, "12:00 AM");
  const times = [
    ...line.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?(?!\w)/gi),
  ]
    .map((m) => clock(m[1] + ":" + (m[2] || "00") + " " + m[3] + "m"))
    .filter(Boolean);
  const shared = line.match(
    /\b(\d{1,2})(?::(\d{2}))?\s*[-–—]\s*(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m/i,
  );
  if (times.length === 1 && shared) {
    const a = clock(
        shared[1] + ":" + (shared[2] || "00") + " " + shared[5] + "m",
      ),
      b = clock(shared[3] + ":" + (shared[4] || "00") + " " + shared[5] + "m");
    return a && b && a < b ? [a, b] : []; // "11–1 pm" leaves the start meridiem ambiguous.
  }
  return times;
}
function sourceLines(input) {
  const lines = String(input)
    .replace(/\r/g, "")
    .split("\n")
    .map((s) => ({ text: text(s, 1000) }))
    .filter((l) => l.text);
  if (
    lines.length > 120 ||
    lines.reduce((n, l) => n + l.text.length, 0) > 12000
  )
    throw new Error(
      "This flyer has too much text for one submission. Crop to one event or enter the details.",
    );
  if (lines.reduce((n, l) => n + l.text.length, 0) < 15)
    throw new Error(
      "There isn’t enough readable text. Try a sharper photo of the whole flyer.",
    );
  return lines;
}
function fallbackRecord(lines) {
  const eligible = lines
    .map((l, i) => ({ ...l, i }))
    .filter(
      (l) =>
        l.text.length >= 4 &&
        l.text.length < 180 &&
        !parseDate(l.text).length &&
        !parseTimes(l.text).length &&
        !/^(?:test fixture|ages?\b|free\b|registration|register\b|https?:|www\.|\d+\s|no registration|hosted by|at\b|location:)/i.test(
          l.text,
        ),
    );
  const title =
    eligible.sort((a, b) => (b.height || 0) - (a.height || 0))[0]?.i ?? -1;
  const dates = lines
    .map((l, i) => ({ text: l.text, i }))
    .filter(
      (l) =>
        parseDate(l.text).length &&
        !registrationDate.test(l.text) &&
        !alternateDate.test(l.text),
    );
  const date =
    dates.length === 1 && parseDate(dates[0].text).length === 1
      ? dates[0].i
      : -1;
  const time = lines.findIndex(
    (l) =>
      (parseTimes(l.text).length || /\ball[ -]day\b/i.test(l.text)) &&
      !registrationDate.test(l.text),
  );
  const location = lines
    .map((l, i) => ({ text: l.text, i }))
    .filter(
      (l) =>
        /\b(?:venue:|location:|at)\s|\b\d{1,5}\s+[\w .'-]+\s+(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Drive|Dr\.?)\b/i.test(
          l.text,
        ) &&
        !registrationDate.test(l.text) &&
        !/hosted by/i.test(l.text),
    )
    .map((l) => l.i);
  return { title, date, time, location, details: lines.map((_, i) => i) };
}
function makeDraft(lines, record) {
  const questions = [];
  const get = (i) => (i >= 0 ? lines[i]?.text || "" : "");
  let title = get(record.title),
    dateText = get(record.date),
    timeText = get(record.time);
  if (
    !title ||
    title.length > 180 ||
    parseDate(title).length ||
    parseTimes(title).length ||
    registrationDate.test(title) ||
    /^test fixture/i.test(title)
  ) {
    title = "";
    questions.push("Add the event title.");
  }
  if (registrationDate.test(dateText) || alternateDate.test(dateText)) {
    dateText = "";
    questions.push(
      "Confirm the event date; a registration or alternate date was selected.",
    );
  }
  const dates = parseDate(dateText);
  const date = dates.length === 1 ? dates[0] : "";
  if (!date)
    questions.push(
      "Confirm the event date, including the year. It was not unambiguously printed.",
    );
  if (registrationDate.test(timeText)) timeText = "";
  const times = parseTimes(timeText);
  let time = times[0] || "",
    end_time = times[1] || "";
  const selected = [
    ...new Set([
      record.title,
      record.date,
      record.time,
      ...record.location,
      ...record.details,
    ]),
  ]
    .filter((i) => i >= 0)
    .sort((a, b) => a - b)
    .map(get);
  const whole = selected.join("\n");
  const description = whole
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "")
    .replace(/(?:\+?1[-. ]?)?\(?\d{3}\)?[-. ]\d{3}[-. ]\d{4}/g, "");
  const schedules = [
    ...new Set(
      selected
        .filter((s) => !registrationDate.test(s) && !alternateDate.test(s))
        .map((s) => parseTimes(s))
        .filter((ts) => ts.length)
        .map((ts) => ts.join("|")),
    ),
  ];
  if (!time && schedules.length === 1) {
    [time, end_time = ""] = schedules[0].split("|");
  }
  if (schedules.length > 1) {
    time = "";
    end_time = "";
    questions.push(
      "Conflicting event times are printed. Confirm the schedule with the organizer.",
    );
  }
  const all_day = /\ball[ -]day\b/i.test(timeText || dateText);
  if (!time && !all_day)
    questions.push("Confirm the start time, including AM or PM.");
  const location = [
    ...new Set(
      record.location
        .map(get)
        .filter(
          (s) =>
            !registrationDate.test(s) &&
            !/^ages?\b|^free\b|^\$/i.test(s) &&
            !parseDate(s).length,
        )
        .map((s) =>
          s
            .replace(/^.*?\b(?:at|venue:|location:)\s+/i, "")
            .replace(/^\s*[|:]\s*/, ""),
        ),
    ),
  ].join(", ");
  if (!location) questions.push("Add the venue and location.");
  const ageLine =
    selected.find((s) =>
      /\b(?:ages?|grades?)\s*:?\s*\d|\bgrades?\s*:|\b(?:adults?|teens?)\b.*\d+\+/i.test(
        s,
      ),
    ) ||
    selected.find((s) =>
      /^(?:\(?adults?\b|\(?teens?\b|children\b|all ages\b)/i.test(s),
    ) ||
    "";
  if (
    /\b(?:ages?|grades?)\s*:/i.test(ageLine) &&
    !/\b(?:ages?|grades?)\s*:\s*\d/i.test(ageLine)
  )
    questions.push(
      "The printed age or grade range is unclear. Confirm it from the flyer.",
    );
  const ages = ageLine.match(
    /\bages?\s+(\d{1,2})\s*(?:[-–—]|to|through)\s*(\d{1,2})/i,
  );
  const minimum = ageLine.match(
    /\b(?:ages?|adults?|teens?)\b.*?\b(\d{1,2})\s*\+/i,
  );
  const ageMin =
      ages && +ages[1] <= +ages[2] ? +ages[1] : minimum ? +minimum[1] : null,
    ageMax = ages && ageMin !== null ? +ages[2] : null;
  const costs = selected.filter(
    (s) =>
      /\$\s*\d|\bfree (?:admission|entry|event|program)\b|^free\b/i.test(s) &&
      !/^free (?:parking|snacks?|materials|coffee|refreshments)/i.test(s),
  );
  const registration =
    /\b(?:registration|booking) (?:is )?closed\b|\bsold out\b/i.test(whole)
      ? "closed"
      : /\b(?:join|on|confirmed|available|add.*to) (?:the )?waitlist\b|\bwaitlist (?:only|available|open)\b/i.test(
            whole,
          )
        ? "waitlist"
        : /no registration (?:is )?(?:required|needed|necessary)|\bdrop[ -]in\b/i.test(
              whole,
            )
          ? "drop-in"
          : /registration (?:is )?required|register (?:now|online|by|at)|\brsvp\b/i.test(
                whole,
              )
            ? "required"
            : "unknown";
  const indoors = /\bindoor[s]?\b/i.test(whole),
    outdoors = /\boutdoor[s]?\b/i.test(whole);
  const registrationDates = {};
  for (const [field, pattern] of [
    [
      "registration_opens",
      /\b(?:registration|booking|sign[ -]?up).*\b(?:opens?|starts?|begins?)\b/i,
    ],
    ["registration_deadline", registrationDate],
  ]) {
    const row = selected.find(
      (s) =>
        pattern.test(s) &&
        (field !== "registration_deadline" ||
          !/\bopens?|begins?|starts?\b/i.test(s)),
    );
    if (row) {
      const ds = parseDate(row),
        ts = parseTimes(row);
      if (ds.length === 1 && ts.length === 1)
        registrationDates[field] = ds[0] + "T" + ts[0];
      else
        questions.push(
          "Confirm the " +
            (field === "registration_opens"
              ? "registration opening"
              : "registration deadline") +
            " date and time before setting a reminder.",
        );
    }
  }
  if (
    /\b(?:every|weekly|monthly|each (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/i.test(
      whole,
    )
  )
    questions.push(
      "This appears to be a recurring event. Confirm each session and any exceptions.",
    );
  const weekdays = [
    "sunday",
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
  ];
  const weekday = dateText.match(
    /\b(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\b/i,
  );
  if (
    date &&
    weekday &&
    weekdays[new Date(date + "T12:00:00Z").getUTCDay()] !==
      weekday[1].toLowerCase()
  )
    questions.push(
      "The printed weekday does not match the date. Verify the organizer’s date.",
    );
  const url = (whole.match(/https?:\/\/[^\s<>]+/i) || [])[0] || "";
  const event = {
    title,
    date,
    time,
    end_time,
    end_date:
      date && end_time && time && end_time < time ? addDays(date, 1) : date,
    all_day,
    description,
    location,
    organizer: (
      selected.find((s) => /^(?:hosted|presented|organized) by\b/i.test(s)) ||
      ""
    ).replace(/^(?:hosted|presented|organized) by\s*/i, ""),
    url,
    cost: [...new Set(costs)].join(" · "),
    ages: ageLine ? [ageLine] : [],
    age_min: ageMin,
    age_max: ageMax,
    registration,
    setting:
      indoors && outdoors
        ? "mixed"
        : indoors
          ? "indoors"
          : outdoors
            ? "outdoors"
            : /zoom|virtual|meet\.google/i.test(whole)
              ? "online"
              : "unknown",
    welcoming: selected
      .filter((s) =>
        /beginners? welcome|come alone|equipment (?:provided|supplied)|materials provided|no membership required/i.test(
          s,
        ),
      )
      .join(" "),
    accessibility: selected
      .filter((s) =>
        /wheelchair|accessible|accessibility|hearing loop|asl interpretation|step.free/i.test(
          s,
        ),
      )
      .join(" "),
    parking: selected.filter((s) => /\bparking\b/i.test(s)).join(" "),
    rain_plan: selected
      .filter((s) => /\brain|\bweather|\bindoors if/i.test(s))
      .join(" "),
    category: "events",
    locality: "local",
    ...registrationDates,
  };
  return {
    event,
    questions,
    evidence: {
      title: get(record.title),
      date: dateText,
      time: timeText,
      location: record.location.map(get),
    },
  };
}
function fromText(input, { lines: geometry = [] } = {}) {
  const lines = geometry.length ? geometry : sourceLines(input);
  sourceLines(lines.map((l) => l.text).join("\n"));
  const result = makeDraft(lines, fallbackRecord(lines));
  const dates = lines.filter(
    (l) =>
      parseDate(l.text).length &&
      !registrationDate.test(l.text) &&
      !alternateDate.test(l.text),
  );
  if (dates.length > 1)
    result.questions.push(
      "Several event dates were found. Add each event separately or use model-assisted photo extraction.",
    );
  return {
    events: [result.event],
    questions: [...new Set(result.questions)],
    method: "local-ocr",
    evidence: [result.evidence],
  };
}
module.exports = {
  parseDate,
  parseTimes,
  sourceLines,
  fallbackRecord,
  makeDraft,
  fromText,
  registrationDate,
};
