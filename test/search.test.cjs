"use strict";
// Plain-question search: how questions are read, how events are matched and
// ranked, the search endpoint, the description limit and the facts filled
// from descriptions. Every name and place is invented.
//
// Assertions compare small values only: a failing comparison of two large
// objects prints both, and that has run this kind of machine out of memory.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const S = require("../web/calendar/search.js");
const lib = require("../server/calendar/lib");
const { factsFrom, fill } = require("../server/calendar/facts");
const { loadSite, checkSearch } = require("../server/calendar/site");
const { createServer } = require("../server");

const CHI = "America/Chicago",
  AKL = "Pacific/Auckland";
// Sunday Nov 29 2026, 09:00 in Chicago.
const SUN = "2026-11-29T15:00:00Z";
// The week after, each day at 10:00 in Chicago (UTC-6).
const DAY = {
  mon: "2026-11-30T16:00:00Z",
  tue: "2026-12-01T16:00:00Z",
  wed: "2026-12-02T16:00:00Z",
  thu: "2026-12-03T16:00:00Z",
  fri: "2026-12-04T16:00:00Z",
  sat: "2026-12-05T16:00:00Z",
  sun: "2026-12-06T16:00:00Z",
};
const read = (text, now = SUN, tz = CHI, more = {}) =>
  S.read(text, { now: new Date(now), timezone: tz, ...more });

// Checks only the fields an expectation names.
function check(text, now, tz, exp, settings, events) {
  const q = read(text, now, tz, { ...(settings ? { settings } : {}), ...(events ? { events } : {}) });
  const at = `${JSON.stringify(text)} asked ${now} in ${tz}`;
  const w = q.when[0] || {};
  const eq = (a, b, what) => assert.deepEqual(a, b, `${at}: ${what}`);
  if ("when" in exp) eq(w.from + "/" + w.to, exp.when, "dates");
  if ("start" in exp) eq(w.start, exp.start, "start");
  if ("end" in exp) eq(w.end, exp.end, "end");
  if ("dated" in exp) eq(q.dated, exp.dated, "dated");
  if ("weekdays" in exp) eq(q.weekdays, exp.weekdays, "weekdays");
  if ("dayStarts" in exp) eq(q.day_starts, exp.dayStarts, "day starts");
  if ("times" in exp)
    eq(q.times && q.times.map((t) => t.from + "-" + t.to), exp.times, "times");
  if ("groups" in exp) eq(q.audience && q.audience.groups, exp.groups, "who");
  if ("ages" in exp) eq(q.audience && q.audience.ages, exp.ages, "ages");
  if ("range" in exp)
    eq(
      q.audience && q.audience.range && q.audience.range.min + "-" + q.audience.range.max,
      exp.range,
      "age range",
    );
  if ("price" in exp) eq(q.price && q.price.max, exp.price, "price");
  if ("setting" in exp) eq(q.setting, exp.setting, "setting");
  if ("noAudience" in exp) eq(q.exclude.audience, exp.noAudience, "left out: who");
  if ("noDays" in exp) eq(q.exclude.weekdays, exp.noDays, "left out: days");
  if ("noWords" in exp) eq(q.exclude.words, exp.noWords, "left out: words");
  if ("noSettings" in exp) eq(q.exclude.settings, exp.noSettings, "left out: settings");
  if ("registration" in exp) eq(q.registration, exp.registration, "registration");
  if ("words" in exp) eq(q.topic, exp.words, "remaining words");
  if ("alt" in exp)
    eq(q.alternative && q.alternative.when.from, exp.alt, "alternative");
  if ("altText" in exp) eq(q.alternative && q.alternative.text, exp.altText, "alternative text");
  if ("fixed" in exp)
    eq(q.corrections.map((c) => c.to).join(" "), exp.fixed, "corrections");
  if ("label" in exp) assert.match(q.label, exp.label, `${at}: label`);
  return q;
}
const table = (rows, now = SUN, tz = CHI) =>
  rows.forEach(([text, exp]) => check(text, now, tz, exp));

test("read: every date phrase, asked on Sunday Nov 29 2026", () => {
  table([
    ["today", { when: "2026-11-29/2026-11-29", start: "2026-11-29T09:00", end: "2026-11-30T00:00", dated: true }],
    ["later today", { when: "2026-11-29/2026-11-29" }],
    ["tonight", { when: "2026-11-29/2026-11-29", times: ["17:00-24:00"] }],
    ["tomorrow", { when: "2026-11-30/2026-11-30", start: "2026-11-30T00:00" }],
    ["tomorrow night", { when: "2026-11-30/2026-11-30", times: ["17:00-24:00"] }],
    ["day after tomorrow", { when: "2026-12-01/2026-12-01" }],
    ["this morning", { when: "2026-11-29/2026-11-29", times: ["06:00-12:00"] }],
    // Asked on Sunday, this weekend is what is left of it.
    ["this weekend", { when: "2026-11-29/2026-11-29", start: "2026-11-29T09:00", end: "2026-11-30T00:00" }],
    ["next weekend", { when: "2026-12-05/2026-12-06", start: "2026-12-04T17:00", alt: null }],
    // Asked on the last day of the week, "this week" runs to the next one's end.
    ["this week", { when: "2026-11-29/2026-12-06" }],
    ["next week", { when: "2026-11-30/2026-12-06", start: "2026-11-30T00:00" }],
    ["this month", { when: "2026-11-29/2026-11-30" }],
    ["next month", { when: "2026-12-01/2026-12-31" }],
    ["in December", { when: "2026-12-01/2026-12-31" }],
    ["December", { when: "2026-12-01/2026-12-31" }],
    ["in May", { when: "2027-05-01/2027-05-31" }],
    ["Tuesday", { when: "2026-12-01/2026-12-01" }],
    ["this Tuesday", { when: "2026-12-01/2026-12-01" }],
    ["on Tuesday", { when: "2026-12-01/2026-12-01" }],
    ["next Tuesday", { when: "2026-12-01/2026-12-01", alt: null }],
    ["Tuesdays", { when: "2026-11-29/2027-02-27", weekdays: [2], dated: false }],
    ["every Tuesday", { weekdays: [2] }],
    ["on weekends", { weekdays: [5, 6, 0], dayStarts: { 5: "17:00" } }],
    ["weekdays", { weekdays: [1, 2, 3, 4, 5] }],
    ["weeknights", { weekdays: [1, 2, 3, 4], times: ["17:00-21:00"] }],
    ["Tuesdays in December", { when: "2026-12-01/2026-12-31", weekdays: [2] }],
    ["Dec 5", { when: "2026-12-05/2026-12-05", start: "2026-12-05T00:00" }],
    ["December 5th", { when: "2026-12-05/2026-12-05" }],
    ["5 December", { when: "2026-12-05/2026-12-05" }],
    ["5th of December", { when: "2026-12-05/2026-12-05" }],
    ["12/5", { when: "2026-12-05/2026-12-05" }],
    ["12/5/2027", { when: "2027-12-05/2027-12-05" }],
    ["2026-12-24", { when: "2026-12-24/2026-12-24" }],
    ["the 5th", { when: "2026-12-05/2026-12-05" }],
    ["on the 30th", { when: "2026-11-30/2026-11-30" }],
    ["Nov 1", { when: "2027-11-01/2027-11-01" }],
    ["Feb 29", { when: "2028-02-29/2028-02-29" }],
    ["Dec 5 to 12", { when: "2026-12-05/2026-12-12" }],
    ["Dec 5-12", { when: "2026-12-05/2026-12-12" }],
    ["December 5 through December 12", { when: "2026-12-05/2026-12-12" }],
    ["from 12/5 to 12/12", { when: "2026-12-05/2026-12-12" }],
    ["between Dec 5 and 12", { when: "2026-12-05/2026-12-12" }],
    ["Dec 28 to Jan 3", { when: "2026-12-28/2027-01-03" }],
    ["until Dec 12", { when: "2026-11-29/2026-12-12", start: "2026-11-29T09:00" }],
    ["Friday to Sunday", { when: "2026-12-04/2026-12-06" }],
    ["next 7 days", { when: "2026-11-29/2026-12-05", start: "2026-11-29T09:00" }],
    ["next two weeks", { when: "2026-11-29/2026-12-12" }],
    ["the next few days", { when: "2026-11-29/2026-12-01" }],
    ["nothing in particular", { when: "2026-11-29/2027-02-27", dated: false }],
  ]);
});

test("read: holidays, from the built-in table", () => {
  table([
    // A holiday named alone is what the events are about, searched from now
    // until the day; the day itself is offered as the other reading.
    ["Christmas", { when: "2026-11-29/2026-12-25", words: "christmas", alt: "2026-12-25", altText: "on Christmas", dated: false, label: /^“christmas” · up to Christmas, Sun Nov 29 – Fri Dec 25$/ }],
    ["xmas", { when: "2026-11-29/2026-12-25", words: "xmas", alt: "2026-12-25" }],
    ["christmas events", { when: "2026-11-29/2026-12-25", words: "christmas" }],
    // Beyond the usual 90 days: the usual window, the day still offered.
    ["Thanksgiving", { when: "2026-11-29/2027-02-27", words: "thanksgiving", alt: "2027-11-25" }],
    ["Christmas Eve", { when: "2026-12-24/2026-12-24" }],
    ["on Christmas Day", { when: "2026-12-25/2026-12-25" }],
    ["New Year's Eve", { when: "2026-12-31/2026-12-31" }],
    ["New Year's Day", { when: "2027-01-01/2027-01-01" }],
    ["Memorial Day weekend", { when: "2027-05-29/2027-05-31", start: "2027-05-28T17:00" }],
    ["Labor Day weekend", { when: "2027-09-04/2027-09-06", start: "2027-09-03T17:00" }],
    ["July 4th", { when: "2027-07-04/2027-07-04", label: /^July 4th/ }],
    ["Fourth of July", { when: "2027-07-04/2027-07-04" }],
    ["Halloween", { words: "halloween", alt: "2027-10-31" }],
    ["Easter", { words: "easter", alt: "2027-03-28" }],
    ["on Easter", { when: "2027-03-28/2027-03-28" }],
    ["Good Friday", { alt: "2027-03-26" }],
    ["MLK Day", { when: "2027-01-18/2027-01-18" }],
    ["Presidents' Day", { when: "2027-02-15/2027-02-15" }],
    ["Mother's Day", { when: "2027-05-09/2027-05-09" }],
    ["Valentine's Day", { when: "2027-02-14/2027-02-14" }],
    // Asked on the Sunday of Thanksgiving weekend: what is left of it.
    ["Thanksgiving weekend", { when: "2026-11-29/2026-11-29" }],
    // Beside other words a holiday is what the event is about, searched in
    // the usual window; it is a date when the question says so.
    ["Christmas concert", { when: "2026-11-29/2027-02-27", words: "christmas concert", dated: false }],
    ["christmas tree lighting", { dated: false, words: "christmas tree lighting" }],
    ["xmas market", { dated: false, words: "xmas market" }],
    ["christmas for kids", { when: "2026-11-29/2026-12-25", words: "christmas", groups: ["kids"] }],
    ["concert on Christmas Eve", { when: "2026-12-24/2026-12-24", words: "concert" }],
    ["concert on Christmas", { when: "2026-12-25/2026-12-25", words: "concert" }],
    ["fireworks on July 4th", { when: "2027-07-04/2027-07-04", words: "fireworks" }],
    ["July 4th fireworks", { when: "2027-07-04/2027-07-04", words: "fireworks" }],
    ["over Thanksgiving", { when: "2027-11-25/2027-11-25" }],
    ["Memorial Day weekend parade", { when: "2027-05-29/2027-05-31", words: "parade" }],
    ["holiday events", { dated: false, words: "holiday" }],
  ]);
});

test("read: times of day, who it is for, price, setting, leaving out", () => {
  table([
    ["morning", { times: ["06:00-12:00"], dated: false }],
    ["afternoon", { times: ["12:00-17:00"] }],
    ["evening", { times: ["17:00-21:00"] }],
    // "night" is the evening on; "late night" is late.
    ["night", { times: ["17:00-24:00"] }],
    ["late night", { times: ["21:00-24:00"] }],
    ["lunchtime", { times: ["11:30-13:30"] }],
    ["after school", { times: ["14:30-18:00"] }],
    ["after work", { times: ["17:00-21:00"] }],
    ["after 6 pm", { times: ["18:00-24:00"] }],
    ["before noon", { times: ["00:00-12:00"] }],
    ["morning or afternoon", { times: ["06:00-12:00", "12:00-17:00"] }],
    // "game night" is an event, not a time of day.
    ["game night", { times: null, words: "game night" }],
    ["toddler", { groups: ["young"] }],
    ["for preschoolers", { groups: ["young"] }],
    ["kids", { groups: ["kids"] }],
    ["for the children", { groups: ["kids"] }],
    ["teens", { groups: ["teens"] }],
    ["grown-ups", { groups: ["adults"] }],
    ["seniors", { groups: ["older"] }],
    ["older people", { groups: ["older"] }],
    ["family", { groups: ["families"] }],
    ["with the kids", { groups: ["families"] }],
    ["my 3 year old", { ages: [3] }],
    ["for a 7-year-old", { ages: [7] }],
    ["my 4 and 7 year olds", { ages: [4, 7] }],
    ["ages 6 to 10", { range: "6-10" }],
    ["ages 6-10", { range: "6-10" }],
    ["kids under 5", { range: "0-4" }],
    ["12 and up", { range: "12-120" }],
    ["adults only", { noAudience: "adults-only", groups: ["adults"] }],
    ["kid-free", { noAudience: "adults-only" }],
    ["no kids", { noAudience: "children", groups: null }],
    ["free", { price: 0 }],
    ["free of charge", { price: 0 }],
    ["no cost", { price: 0 }],
    ["under $20", { price: 20 }],
    ["less than 15 dollars", { price: 15 }],
    ["cheap", { price: 10 }],
    ["gluten-free baking", { price: null, words: "gluten free baking" }],
    ["indoors", { setting: "indoors" }],
    ["rainy day", { setting: "indoors" }],
    ["outdoors", { setting: "outdoors" }],
    ["outside", { setting: "outdoors" }],
    ["online", { setting: "online" }],
    ["virtual", { setting: "online" }],
    ["on zoom", { setting: "online" }],
    ["in person", { setting: "in-person" }],
    ["drop-in", { registration: "drop-in" }],
    ["no registration needed", { registration: "drop-in" }],
    ["not trivia", { noWords: ["trivia"] }],
    ["without music", { noWords: ["music"] }],
    ["no karaoke please", { noWords: ["karaoke"] }],
    ["except Sundays", { noDays: [0], dated: false }],
    ["not on weekends", { noDays: [6, 0] }],
    ["not outdoors", { noSettings: ["outdoors"], setting: null }],
    ["not online", { setting: "in-person" }],
  ]);
});

test("read: remaining words, filler, and whole questions", () => {
  table([
    ["story time", { words: "story time" }],
    ["storytime", { words: "storytime" }],
    ["things to do", { words: "" }],
    ["what's on", { words: "" }],
    ["is there anything near me", { words: "" }],
    ["fun events in town", { words: "" }],
    [
      "free things to do Saturday morning",
      { price: 0, when: "2026-12-05/2026-12-05", times: ["06:00-12:00"], words: "" },
    ],
    [
      "events for older people next Tuesday",
      { groups: ["older"], when: "2026-12-01/2026-12-01", words: "" },
    ],
    ["anything tonight", { when: "2026-11-29/2026-11-29", times: ["17:00-24:00"], words: "" }],
    [
      "outdoor yoga for seniors this weekend",
      { setting: "outdoors", groups: ["older"], words: "yoga", when: "2026-11-29/2026-11-29" },
    ],
    ["library story time for my 3 year old", { words: "library story time", ages: [3] }],
  ]);
  const q = read("free yoga Saturday for kids");
  assert.deepEqual(
    q.chips.map((c) => c.kind),
    ["price", "words", "when", "audience"],
  );
  // Removing a part removes its words from the question.
  assert.equal(q.chips[2].without, "free yoga for kids");
  assert.equal(q.chips[3].without, "free yoga Saturday");
  assert.equal(q.topic, "yoga");
  assert.match(q.label, /^free · “yoga” · Saturday, Sat Dec 5 · kids$/);
});

test("read: asked on each day of the week", () => {
  const weekend = { when: "2026-12-05/2026-12-06", start: "2026-12-04T17:00", end: "2026-12-07T00:00" };
  const expected = {
    mon: { weekend, tue: "2026-12-01", next: ["2026-12-08", "2026-12-01"], tomorrow: "2026-12-01" },
    tue: { weekend, tue: "2026-12-01", next: ["2026-12-08", "2026-12-01"], tomorrow: "2026-12-02" },
    wed: { weekend, tue: "2026-12-08", next: ["2026-12-08", null], tomorrow: "2026-12-03" },
    thu: { weekend, tue: "2026-12-08", next: ["2026-12-08", null], tomorrow: "2026-12-04" },
    fri: { weekend, tue: "2026-12-08", next: ["2026-12-08", null], tomorrow: "2026-12-05" },
    sat: {
      weekend: { when: "2026-12-05/2026-12-06", start: "2026-12-05T10:00" },
      tue: "2026-12-08",
      next: ["2026-12-08", null],
      tomorrow: "2026-12-06",
    },
    sun: {
      weekend: { when: "2026-12-06/2026-12-06", start: "2026-12-06T10:00" },
      tue: "2026-12-08",
      next: ["2026-12-08", null],
      tomorrow: "2026-12-07",
    },
  };
  for (const [day, exp] of Object.entries(expected)) {
    check("this weekend", DAY[day], CHI, exp.weekend);
    check("Tuesday", DAY[day], CHI, { when: exp.tue + "/" + exp.tue });
    check("next Tuesday", DAY[day], CHI, {
      when: exp.next[0] + "/" + exp.next[0],
      alt: exp.next[1],
    });
    check("tomorrow", DAY[day], CHI, { when: exp.tomorrow + "/" + exp.tomorrow });
    check("today", DAY[day], CHI, { start: DAY[day].slice(0, 10) + "T10:00" });
  }
  // Asked on Tuesday, "Tuesday" is today until it is over.
  check("Tuesday", DAY.tue, CHI, { start: "2026-12-01T10:00" });
  // The other reading is offered as a question that reads that way.
  check("events for older people next Tuesday", DAY.mon, CHI, {
    altText: "events for older people this tuesday",
  });
  // "Next weekend" on a weekday: the weekend after this one, or this one.
  check("next weekend", DAY.mon, CHI, { when: "2026-12-12/2026-12-13", alt: "2026-12-05" });
  check("next weekend", DAY.fri, CHI, { when: "2026-12-12/2026-12-13", alt: "2026-12-05" });
  check("next weekend", DAY.sat, CHI, { when: "2026-12-12/2026-12-13", alt: null });
});

test("read: midnight, daylight saving, the year's end, other time zones", () => {
  // Just before and after midnight on Saturday Dec 5.
  check("today", "2026-12-06T05:59:00Z", CHI, { when: "2026-12-05/2026-12-05", start: "2026-12-05T23:59" });
  check("tonight", "2026-12-06T05:59:00Z", CHI, { when: "2026-12-05/2026-12-05" });
  check("tomorrow", "2026-12-06T05:59:00Z", CHI, { when: "2026-12-06/2026-12-06" });
  check("today", "2026-12-06T06:01:00Z", CHI, { when: "2026-12-06/2026-12-06", start: "2026-12-06T00:01" });
  check("tomorrow", "2026-12-06T06:01:00Z", CHI, { when: "2026-12-07/2026-12-07" });
  check("this weekend", "2026-12-06T06:01:00Z", CHI, { when: "2026-12-06/2026-12-06", start: "2026-12-06T00:01" });
  // Clocks go forward in Chicago at 2:00 on Sunday Mar 8 2026.
  check("today", "2026-03-08T05:30:00Z", CHI, { when: "2026-03-07/2026-03-07", start: "2026-03-07T23:30" });
  check("tomorrow", "2026-03-08T05:30:00Z", CHI, { when: "2026-03-08/2026-03-08", end: "2026-03-09T00:00" });
  check("this weekend", "2026-03-08T05:30:00Z", CHI, { when: "2026-03-07/2026-03-08", start: "2026-03-07T23:30" });
  check("today", "2026-03-08T08:30:00Z", CHI, { when: "2026-03-08/2026-03-08", start: "2026-03-08T03:30" });
  check("today", "2027-03-14T07:59:00Z", CHI, { start: "2027-03-14T01:59" });
  check("today", "2027-03-14T08:00:00Z", CHI, { start: "2027-03-14T03:00" });
  // Clocks go back at 2:00 on Sunday Nov 1 2026: 1:30 happens twice.
  check("today", "2026-11-01T06:30:00Z", CHI, { when: "2026-11-01/2026-11-01", start: "2026-11-01T01:30" });
  check("today", "2026-11-01T07:30:00Z", CHI, { when: "2026-11-01/2026-11-01", start: "2026-11-01T01:30" });
  check("tomorrow", "2026-10-31T21:00:00Z", CHI, { when: "2026-11-01/2026-11-01" });
  check("next week", "2026-10-31T21:00:00Z", CHI, { when: "2026-11-02/2026-11-08" });
  // Monday Dec 28 2026: the week and weekend run into January.
  const DEC28 = "2026-12-28T16:00:00Z";
  table(
    [
      ["next week", { when: "2027-01-04/2027-01-10" }],
      ["this weekend", { when: "2027-01-02/2027-01-03", start: "2027-01-01T17:00" }],
      ["this week", { when: "2026-12-28/2027-01-03" }],
      ["next month", { when: "2027-01-01/2027-01-31" }],
      ["next 7 days", { when: "2026-12-28/2027-01-03" }],
      ["New Year's Eve", { when: "2026-12-31/2026-12-31" }],
      ["New Year's Day", { when: "2027-01-01/2027-01-01" }],
      ["Christmas", { words: "christmas", alt: "2027-12-25" }],
      ["on Christmas", { when: "2027-12-25/2027-12-25" }],
      ["Jan 2", { when: "2027-01-02/2027-01-02" }],
      ["the 2nd", { when: "2027-01-02/2027-01-02" }],
      ["Dec 30", { when: "2026-12-30/2026-12-30" }],
      ["next Saturday", { when: "2027-01-09/2027-01-09", alt: "2027-01-02" }],
    ],
    DEC28,
  );
  // One moment, two places: Sunday morning in Chicago is Monday in Auckland.
  check("today", SUN, CHI, { when: "2026-11-29/2026-11-29" });
  check("today", SUN, AKL, { when: "2026-11-30/2026-11-30", start: "2026-11-30T04:00" });
  check("this weekend", SUN, AKL, { when: "2026-12-05/2026-12-06", start: "2026-12-04T17:00" });
  check("next Tuesday", SUN, AKL, { when: "2026-12-08/2026-12-08", alt: "2026-12-01" });
  // Auckland's clocks go forward at 2:00 on Sunday Sep 27 2026.
  check("today", "2026-09-26T13:30:00Z", AKL, { when: "2026-09-27/2026-09-27", start: "2026-09-27T01:30" });
  check("today", "2026-09-26T14:30:00Z", AKL, { when: "2026-09-27/2026-09-27", start: "2026-09-27T03:30" });
  // New Year's Day has begun in Auckland while it is New Year's Eve in Chicago.
  check("New Year's Day", "2026-12-31T11:30:00Z", AKL, { when: "2027-01-01/2027-01-01", start: "2027-01-01T00:30" });
  check("New Year's Eve", "2026-12-31T11:30:00Z", CHI, { when: "2026-12-31/2026-12-31", start: "2026-12-31T05:30" });
  // An unknown time zone is read as UTC rather than failing.
  assert.equal(read("today", SUN, "Mars/Olympus").timezone, "UTC");
});

test("read: typing mistakes are corrected and said", () => {
  table([
    ["chirstmas", { when: "2026-11-29/2026-12-25", fixed: "christmas", label: /read “chirstmas” as “christmas”/ }],
    ["satruday mornng", { when: "2026-12-05/2026-12-05", times: ["06:00-12:00"], fixed: "saturday morning" }],
    ["tomorow", { when: "2026-11-30/2026-11-30" }],
    ["outdors", { setting: "outdoors", fixed: "outdoors" }],
    ["toddlr", { groups: ["young"] }],
    ["weeknd", { when: "2026-11-29/2026-11-29", fixed: "weekend" }],
    // A word that is not a slip of a known one is left alone.
    ["pottery", { words: "pottery", fixed: "" }],
  ]);
  // Words the events use count as known; slips of them are corrected.
  const events = [{ id: "a", title: "Storytime", date: "2026-12-01" }];
  const q = read("storytme", SUN, CHI, { events });
  assert.equal(q.topic, "storytime");
  assert.equal(read("storytime", SUN, CHI, { events }).corrections.length, 0);
});

test("read: junk, long, control and right-to-left text never break it", () => {
  const junk = [
    "",
    "   ",
    "!!!",
    "\u0000\u0007\u001b[31m",
    "😀🎉🎈",
    "مرحبا بالعالم",
    "‮evil‬",
    "a".repeat(5000),
    "<script>alert(1)</script>",
    "$$$ /// --- +++",
    "12/45",
    "Feb 30",
    "the 99th",
    "next 9999 days",
    "ages 99 to 1",
    "under $",
    "after 13 pm",
    "the the the the",
    "next next next",
    "no no no",
    null,
    undefined,
    12345,
    {},
    [],
  ];
  for (const text of junk) {
    const q = S.read(text, { now: new Date(SUN), timezone: CHI });
    assert.equal(typeof q.label, "string");
    assert.ok(q.when.length >= 1);
    assert.ok(q.text.length <= 200);
    const r = S.run(q, [{ id: "x", title: "Walk", date: "2026-12-01" }]);
    assert.ok(Array.isArray(r.results));
  }
  assert.throws(() => S.read("today", {}), /needs options\.now/);
});

// ---------------------------------------------------------------- matching
const ev = (o) => ({
  status: "scheduled",
  setting: "unknown",
  registration: "unknown",
  ages: [],
  tags: [],
  cost: "",
  time: "",
  end_time: "",
  location: "Riverton Public Library, 12 Mill Street",
  source: "Riverton Public Library",
  source_key: "library",
  category: "events",
  locality: "local",
  ...o,
});
const story = (id, date) =>
  ev({ id, title: "Storytime", date, time: "10:00", end_time: "10:45", ages: ["Ages 2-5"], age_min: 2, age_max: 5, cost: "Free", setting: "indoors" });
const EVENTS = [
  story("story1", "2026-12-01"),
  story("story2", "2026-12-08"),
  story("story3", "2026-12-15"),
  ev({ id: "park-story", title: "Story Time in the Park", date: "2026-12-05", time: "11:00", location: "Riverton Commons", setting: "outdoors", cost: "Free" }),
  ev({ id: "games", title: "Board Game Night", date: "2026-12-04", time: "18:30", end_time: "21:00", ages: ["Teens", "Adults"], cost: "Free", tags: ["games"] }),
  ev({ id: "lego", title: "LEGO Builders", date: "2026-12-02", time: "15:30", age_min: 6, age_max: 10, cost: "Free" }),
  ev({ id: "teen", title: "Teen Art Lab", date: "2026-12-03", time: "16:00", age_min: 13, age_max: 18, cost: "$5" }),
  ev({ id: "concert", title: "Riverton Choir Holiday Concert", date: "2026-12-12", time: "19:00", cost: "$15", source: "Riverton Arts Council", source_key: "arts", location: "Riverton Arts Center" }),
  ev({ id: "livemusic", title: "Live Music at the Depot", date: "2026-12-05", time: "20:00", location: "Depot Square" }),
  ev({ id: "film", title: "Winter Film Screening", date: "2026-12-06", time: "18:00" }),
  ev({ id: "trivia", title: "Pub Trivia", date: "2026-12-03", time: "19:00", ages: ["Adults 21+"], age_min: 21, location: "Mill Street Tavern" }),
  ev({ id: "yoga", title: "Gentle Yoga for Seniors", date: "2026-12-01", time: "09:30", end_time: "10:30", ages: ["Seniors"], cost: "$5" }),
  ev({ id: "walk", title: "Saturday Bird Walk", date: "2026-12-05", time: "08:00", end_time: "10:00", setting: "outdoors", cost: "Free", description: "Bring binoculars. All ages welcome." }),
  ev({ id: "fair", title: "Winter Craft Fair", date: "2026-12-04", end_date: "2026-12-06", time: "10:00", end_time: "16:00", cost: "Free" }),
  ev({ id: "closed", title: "Schools Closed", date: "2026-12-05", all_day: true, category: "schools", source: "Riverton School District", source_key: "schools" }),
  ev({ id: "market", title: "Holiday Market", date: "2026-12-05", cost: "Free", location: "Depot Square" }),
  ev({ id: "supper", title: "Soup Supper", date: "2026-12-06", time: "17:00", cost: "Donation" }),
  ev({ id: "talk", title: "Author Talk", date: "2026-12-02", time: "19:00", setting: "online", cost: "Free" }),
  ev({ id: "brunch", title: "Sunday Trivia Brunch", date: "2026-12-06", time: "11:00", cost: "$12" }),
];
function find(text, options = {}, now = SUN, settings) {
  const q = S.read(text, { now: new Date(now), timezone: CHI, events: EVENTS, settings });
  return S.run(q, EVENTS, options);
}
const ids = (r) => r.results.map((x) => x.id);

test("run: storytime and story time find each other; a series is shown once", () => {
  for (const text of ["storytime", "story time", "Story-time"]) {
    const r = find(text);
    assert.deepEqual(ids(r).sort(), ["park-story", "story1"], text);
  }
  const lead = find("storytime").results.find((x) => x.id === "story1");
  assert.deepEqual(
    lead.more.map((m) => m.date),
    ["2026-12-08", "2026-12-15"],
  );
  assert.equal(find("storytime").matched, 4);
  assert.deepEqual(ids(find("boardgame")), ["games"]);
  assert.deepEqual(ids(find("board games")), ["games"]);
  // A question that is only a date lists by time.
  const dates = find("saturday").results.map((x) => x.id);
  // All-day and time-unknown events first, with the craft fair (one span
  // from Friday 10:00 to Sunday 16:00, already running); then by time;
  // equals by title. A notice (the schools closed) comes after the events.
  assert.deepEqual(dates, ["market", "fair", "walk", "park-story", "livemusic", "closed"]);
});

test("run: an exact age against stated ranges", () => {
  const r3 = find("for my 3 year old"), three = ids(r3);
  assert.ok(three.includes("story1"));
  assert.ok(three.includes("walk")); // "All ages welcome" in its description
  for (const out of ["lego", "teen", "trivia", "yoga"]) assert.ok(!three.includes(out), out);
  // Few events say they suit a 3-year-old, so those that state no ages
  // follow them, in the lower tier.
  assert.equal(three[0], "story1");
  assert.equal(r3.results.find((x) => x.id === "film").tier, 2);
  const seven = ids(find("for a 7-year-old"));
  assert.ok(seven.includes("lego") && !seven.includes("story1") && !seven.includes("teen"));
  const range = ids(find("ages 6 to 10"));
  assert.ok(range.includes("lego") && !range.includes("story1"));
  // Adults: events that state nothing are kept, but after the ones that do.
  const adults = ids(find("for adults"));
  assert.ok(adults.indexOf("trivia") < adults.indexOf("film"));
  assert.ok(!adults.includes("story1"));
  const olderR = find("events for older people"), older = ids(olderR);
  assert.equal(older[0], "yoga");
  // Events that state no ages only follow, in the lower tier.
  assert.equal(olderR.results.find((x) => x.id === "film").tier, 2);
});

test("run: free never includes an unknown price; those are counted", () => {
  const r = find("free");
  for (const id of ids(r)) {
    const e = EVENTS.find((x) => x.id === id);
    assert.ok(S.isFree(e.cost), id);
  }
  // No price listed: live music, film, trivia, school closure, the supper
  // ("Donation").
  assert.equal(r.left_out, 5);
  const all = find("free", { includeUnpriced: true });
  assert.equal(all.left_out, 0);
  assert.equal(all.total, r.total + 5);
  const under = ids(find("under $10"));
  assert.ok(under.includes("teen") && under.includes("story1") && !under.includes("concert"));
  assert.equal(S.isFree("Free"), true);
  assert.equal(S.isFree("Free with $5 parking"), false);
  assert.equal(S.isFree("$0"), true);
  assert.equal(S.isFree(""), false);
});

test("run: a time of day leaves out events with no known time", () => {
  const morning = ids(find("saturday morning"));
  assert.deepEqual(morning.sort(), ["fair", "park-story", "walk"]);
  const day = ids(find("saturday"));
  assert.ok(day.includes("market") && day.includes("closed"));
  // A multi-day event counts on each of its days.
  assert.ok(ids(find("sunday afternoon", {}, DAY.mon)).includes("fair"));
  assert.ok(ids(find("friday evening", {}, DAY.mon)).includes("games"));
});

test("run: leaving things out", () => {
  const noKids = ids(find("no kids"));
  for (const out of ["story1", "lego", "park-story"]) assert.ok(!noKids.includes(out), out);
  assert.ok(noKids.includes("trivia") && noKids.includes("film"));
  const notTrivia = ids(find("not trivia"));
  assert.ok(!notTrivia.includes("trivia") && !notTrivia.includes("brunch"));
  assert.ok(!ids(find("without music")).includes("livemusic"));
  const noSunday = ids(find("except sundays"));
  for (const out of ["film", "supper", "brunch"]) assert.ok(!noSunday.includes(out), out);
  assert.ok(noSunday.includes("fair")); // also on Friday and Saturday
  const adultsOnly = ids(find("adults only"));
  assert.ok(!adultsOnly.includes("games")); // teens too
  assert.ok(adultsOnly.includes("trivia"));
  assert.deepEqual(ids(find("not outdoors walk")), []);
});

test("run: everyday synonyms, settings, words that rank", () => {
  assert.deepEqual(ids(find("movie")), ["film"]);
  const concert = ids(find("concert"));
  assert.equal(concert[0], "concert");
  assert.ok(concert.includes("livemusic"));
  assert.deepEqual(ids(find("library")).length > 3, true); // by source and place
  assert.deepEqual(ids(find("online")), ["talk"]);
  assert.deepEqual(ids(find("outdoors this weekend", {}, DAY.mon)).sort(), ["park-story", "walk"]);
  // The title counts more than the description.
  const birds = ids(find("binoculars walk"));
  assert.equal(birds[0], "walk");
  // A site's own synonyms.
  const extra = [ev({ id: "paddle", title: "Paddle Night", date: "2026-12-02", time: "18:00" })];
  const q = S.read("pickleball", {
    now: new Date(SUN),
    timezone: CHI,
    settings: { synonyms: [["pickleball", "paddle"]] },
  });
  assert.deepEqual(ids(S.run(q, extra)), ["paddle"]);
});

test("run: nothing matches then: said so, never another window; other days are offered", () => {
  const r = find("trivia tomorrow");
  assert.deepEqual(ids(r), []);
  assert.equal(r.relaxed, null);
  assert.equal(r.note, "Nothing matches “trivia” on Mon Nov 30.");
  const q = S.read("trivia tomorrow", { now: new Date(SUN), timezone: CHI, events: EVENTS });
  assert.equal(q.alternative.label, "trivia on other days (2), next Thu Dec 3");
  assert.equal(q.alternative.text, "trivia");
  assert.equal(q.alternative.other_days, true);
  // A time of day is never dropped either.
  const c = find("concert dec 12 morning");
  assert.deepEqual(ids(c), []);
  // (The note says what removed it: a concert that day, not in the morning.)
  assert.equal(c.note, "“concert” is listed on Sat Dec 12, but not in the morning.");
  // The setting asked for is never dropped: no concert says it is outdoors,
  // so none is in the main list; the two that do not say follow, marked.
  // (A facet is never a hard filter on a field the event leaves unknown:
  // docs/search.md, "Tags in questions".)
  const out = find("concert outdoors");
  assert.equal(out.results.filter((x) => x.tier === 1).length, 0);
  assert.equal(out.results.map((x) => x.id + ":" + x.why.includes("setting not stated")).join(" "), "concert:true livemusic:true");
  // Who it is for and what it is about are never dropped. Pub Trivia is for
  // adults 21+, so it is left out; the brunch states no ages and matches the
  // words, so it stays, marked.
  const kids = find("trivia for kids");
  assert.deepEqual(ids(kids), ["brunch"]);
  assert.ok(kids.results[0].why.includes("ages not stated"));
  assert.equal(kids.relaxed, null);
  assert.equal(find("trivia tomorrow", { relax: false }).total, 0);
});

test("run: extraScores reorders and, above a floor, adds; nothing else changes", () => {
  const q = S.read("winter", { now: new Date(SUN), timezone: CHI });
  const plain = S.run(q, EVENTS);
  assert.deepEqual(ids(plain), ["fair", "film"]); // equals: sooner first
  const swapped = S.run(q, EVENTS, { extraScores: { film: 1, fair: 0 } });
  assert.deepEqual(ids(swapped), ["film", "fair"]);
  assert.equal(swapped.total, plain.total);
  // Without extraScores, the other options change nothing at all.
  const a = JSON.stringify(S.run(q, EVENTS)),
    b = JSON.stringify(S.run(q, EVENTS, { extraFloor: 0.1, extraWeight: 3 }));
  assert.ok(a === b);
  // A meaning match is added at or above the floor (default 0.5) ...
  const added = S.run(q, EVENTS, { extraScores: new Map([["walk", 0.9]]) });
  assert.ok(ids(added).includes("walk"));
  assert.ok(added.results.find((x) => x.id === "walk").why.includes("matched by meaning"));
  assert.ok(!ids(S.run(q, EVENTS, { extraScores: { walk: 0.3 } })).includes("walk"));
  assert.ok(ids(S.run(q, EVENTS, { extraScores: { walk: 0.3 }, extraFloor: 0.2 })).includes("walk"));
  // ... but only when it passes every hard part of the question.
  const kids = S.read("winter for kids", { now: new Date(SUN), timezone: CHI });
  assert.ok(!ids(S.run(kids, EVENTS, { extraScores: { trivia: 1 } })).includes("trivia"));
  // extraWeight scales the meaning score against a word match.
  const heavy = S.run(q, EVENTS, { extraScores: { film: 0.6, fair: 0, walk: 1 }, extraWeight: 10 });
  assert.equal(ids(heavy)[0], "walk");
  // The text a meaning score should use, and the question's words.
  assert.equal(
    S.textOf(EVENTS[12]),
    "Saturday Bird Walk\nRiverton Public Library\nRiverton Public Library, 12 Mill Street\nBring binoculars. All ages welcome.",
  );
  assert.equal(S.read("free outdoor yoga for kids saturday", { now: new Date(SUN) }).topic, "yoga");
});

// --------------------------------------------- word matching: second pass
// A second invented town calendar, with the kinds of titles, broad tags and
// age lists that real library and venue calendars use.
const lib2 = (o) =>
  ev({ source: "Lakeside Library", source_key: "lakeside_library", location: "Lakeside Library", ...o });
const TOWN = [
  lib2({ id: "chess", title: "Chess Club", date: "2026-12-02", time: "16:00", tags: ["Classes & Workshops", "Crafts & Hobbies", "Learning & Education", "Technology"], ages: ["Kids", "Teens"] }),
  lib2({ id: "lego2", title: "LEGO Builders", date: "2026-12-03", time: "15:30", tags: ["Crafts & Hobbies", "Classes & Workshops"], ages: ["Kids"] }),
  lib2({ id: "craft", title: "Holiday Craft Afternoon", date: "2026-12-05", time: "14:00", tags: ["Crafts & Hobbies"], ages: ["Kids"] }),
  lib2({ id: "techhelp", title: "Tech Help Drop-In", date: "2026-12-04", time: "10:00", tags: ["Technology"], ages: ["Adults"] }),
  lib2({ id: "laptop", title: "Laptop Basics", date: "2026-12-07", time: "10:00", tags: ["Technology", "Classes & Workshops"], ages: ["Adults"] }),
  lib2({ id: "grief", title: "Grief Support Circle", date: "2026-12-03", time: "18:00", ages: ["Adults"] }),
  lib2({ id: "shred", title: "Paper Shredding Morning", date: "2026-12-12", time: "09:00", location: "Lakeside Village Hall" }),
  lib2({ id: "dems", title: "Lakeside Democratic Committee", date: "2026-12-09", time: "19:00", location: "Lakeside Village Hall", source: "Lakeside Events", source_key: "events" }),
  lib2({ id: "storyt", title: "Storytime for Little Ones", date: "2026-12-04", time: "10:30", tags: ["Storytimes"], ages: ["Little Kids (ages 0-5)"], audience: "Little" }),
  lib2({ id: "babytime", title: "Babytime Bounce", date: "2026-12-02", time: "10:00", ages: ["Little Kids (ages 0-5)"], audience: "Little" }),
  lib2({ id: "trivia2", title: "Trivia Night at the Mill", date: "2026-12-03", time: "19:00", location: "Mill Tavern", source: "Mill Tavern", source_key: "tavern" }),
  lib2({ id: "movie2", title: "Family Movie Night", date: "2026-12-04", time: "18:00", ages: ["Everyone"] }),
  lib2({ id: "screen", title: "Documentary Screening: River Towns", date: "2026-12-06", time: "14:00", ages: ["Adults"] }),
  lib2({ id: "jazz", title: "Friday Night Jazz", date: "2026-12-04", time: "20:00", location: "Mill Tavern", source: "Mill Tavern", source_key: "tavern", description: "Live music with a local trio." }),
  lib2({ id: "kidsmusic", title: "Music and Movement", date: "2026-12-02", time: "11:00", ages: ["Little Kids (ages 0-5)"], tags: ["Music & Movement"] }),
  lib2({ id: "bakery", title: "Cookie Making Party", date: "2026-12-05", time: "13:00", ages: ["Kids"] }),
  lib2({ id: "tree", title: "Lakeside Christmas Tree Lighting", date: "2026-12-03", time: "17:00", location: "Lakeside Green", source: "Lakeside Events", source_key: "events" }),
  lib2({ id: "market2", title: "Holiday Makers Market", date: "2026-12-12", time: "10:00", description: "Local makers. " + "Vendors include potters, painters and weavers. ".repeat(10) + "Hand-knitted scarves." }),
  lib2({ id: "vboard", title: "Village Board Meeting", date: "2026-12-08", time: "19:00", category: "government", location: "Lakeside Village Hall", source: "Village of Lakeside", source_key: "village" }),
  lib2({ id: "libboard", title: "Library Board Meeting", date: "2026-12-14", time: "19:00", tags: ["Board Meetings"] }),
  ev({ id: "recess", title: "Winter Break - No Classes", date: "2026-12-23", end_date: "2027-01-01", all_day: true, category: "schools", source: "Lakeside Schools", source_key: "schools", location: "All schools" }),
  ev({ id: "concert3", title: "Winter Band Concert", date: "2026-12-10", time: "19:00", category: "schools", source: "Lakeside Schools", source_key: "schools", location: "Lakeside High School" }),
  lib2({ id: "tweens", title: "Page Turners Book Club", date: "2026-12-08", time: "16:00", ages: ["Tweens (grades 5-8)", "Teens"], audience: "Tweens" }),
  lib2({ id: "adultbook", title: "Evening Book Club", date: "2026-12-10", time: "19:00", ages: ["Adults"] }),
  lib2({ id: "family2", title: "Family Holiday Sing-Along", date: "2026-12-13", time: "15:00", ages: ["Adults", "Kids"] }),
  lib2({ id: "all2", title: "Gingerbread Contest", date: "2026-12-12", time: "12:00", ages: ["Everyone"], description: "Holiday fun." }),
  lib2({ id: "nostated", title: "Holiday Lights Walk", date: "2026-12-11", time: "18:00", ages: [], audience: "" }),
];
const ask = (text, options = {}, now = SUN) =>
  S.run(S.read(text, { now: new Date(now), timezone: CHI, events: TOWN }), TOWN, options);

test("words: one concept counts once, and why names the word found", () => {
  const live = ask("live music");
  assert.deepEqual(ids(live).sort(), ["concert3", "jazz"]);
  assert.ok(!ids(live).includes("kidsmusic")); // "music" alone is not live music
  const jazz = live.results.find((r) => r.id === "jazz");
  assert.equal(jazz.why.length, 1);
  assert.equal(jazz.why[0], "“live music” in description");
  assert.match(live.results.find((r) => r.id === "concert3").why[0], /^“live music” \(as “(?:band|concert)”\) in title$/);
  // A meeting of a body: with the civic meetings topic on (the default), a
  // public meeting of that body; with it off, its words, as before.
  const board = ask("village board meeting");
  assert.equal(ids(board)[0], "vboard");
  assert.deepEqual(board.results[0].why, ["“public meeting” (as “Village Board”) in title"]);
  const off = { now: new Date(SUN), timezone: CHI, events: TOWN, settings: { topics: ["school-calendar", "school-sports"] } };
  const words = S.run(S.read("village board meeting", off), TOWN);
  assert.equal(ids(words)[0], "vboard");
  assert.deepEqual(words.results[0].why, ["“village” in title", "“board meeting” in title"]);
});

test("words: generic words never carry a result alone; unknown words are said", () => {
  // "night" is generic: trivia nights only, not every event at night.
  assert.deepEqual(ids(ask("trivia night")), ["trivia2"]);
  // Nothing mentions knitting in a way that counts (one word deep in a long
  // vendor list is not enough), and "learn" alone carries nothing.
  const knit = ask("learn to knit");
  assert.equal(knit.total, 0);
  assert.deepEqual(knit.unmatched, ["knit"]);
  assert.equal(knit.relaxed, null);
  assert.equal(ask("knitting").total, 0);
  const swim = ask("swimming lessons");
  assert.equal(swim.total, 0);
  assert.deepEqual(swim.unmatched, ["swimming"]);
  // "movie night": the screenings, not other things at night.
  assert.deepEqual(ids(ask("movie night")).sort(), ["movie2", "screen"]);
  // A phrase with a generic word: its other word also counts, a little less.
  // No event says "game night"; chess and trivia are games.
  assert.deepEqual(ids(ask("game night")).sort(), ["chess", "trivia2"]);
  // "or" between words: any one will do.
  assert.deepEqual(ids(ask("chess or lego")).sort(), ["chess", "lego2"]);
});

test("words: broad tags count little unless the question names the whole tag", () => {
  // Chess and LEGO are tagged "Crafts & Hobbies"; the craft afternoon says it.
  // (The makers market, makers being crafters, follows as ages not stated.)
  const crafts = ask("crafts for kids");
  assert.equal(ids(crafts)[0], "craft");
  assert.ok(!ids(crafts).includes("chess") && !ids(crafts).includes("lego"));
  // "Technology" is a whole tag: everything tagged so is an answer.
  assert.deepEqual(ids(ask("technology")).sort(), ["chess", "laptop", "techhelp"]);
  // "tech help" is about the help desk, not everything tagged Technology.
  assert.deepEqual(ids(ask("tech help")), ["techhelp"]);
});

test("words: endings and longer forms", () => {
  assert.deepEqual(ids(ask("shredding")), ["shred"]);
  assert.deepEqual(ids(ask("democrats")), ["dems"]);
  assert.ok(ids(ask("story")).includes("storyt"));
  assert.deepEqual(ids(ask("grieving")), ["grief"]);
  assert.ok(ids(ask("babies")).indexOf("babytime") === 0);
  // Not a slip and not a longer form: "baking" does not find "making".
  assert.equal(ask("baking").total, 0);
  // "show" does not find "shower"; four-letter words need a real ending.
  assert.equal(S.run(S.read("show", { now: new Date(SUN) }), [ev({ id: "s", title: "Baby Shower Drive", date: "2026-12-02" })]).total, 0);
});

test("words: holidays as subjects, no school as a subject", () => {
  // The tree lighting is on Dec 3: a subject search finds it.
  assert.deepEqual(ids(ask("christmas tree lighting")), ["tree"]);
  assert.ok(ids(ask("holiday events")).includes("craft"));
  assert.ok(ids(ask("holiday market")).includes("market2"));
  const q = S.read("no school days in december", { now: new Date(SUN), timezone: CHI });
  assert.deepEqual(q.subjects, ["school-closed"]);
  assert.deepEqual(q.exclude.words, []);
  assert.deepEqual(ids(ask("no school days in december")), ["recess"]);
  assert.deepEqual(ids(ask("when are schools closed")), ["recess"]);
});

test("who: every listed age group counts; unknown ages; no kids", () => {
  // Tweens and teens together: a book club for teens.
  const teens = ids(ask("book club for teens"));
  assert.deepEqual(teens, ["tweens"]);
  assert.ok(!teens.includes("adultbook"));
  // Holiday events for kids: stated first, then those that state nothing,
  // marked; events for adults only are left out.
  const r = ask("holiday events for kids");
  const order = ids(r);
  assert.ok(order.indexOf("craft") < order.indexOf("nostated"));
  assert.ok(r.results.find((x) => x.id === "nostated").why.includes("ages not stated"));
  // A question only about people that finds nothing widens to events that
  // state no ages, and says so.
  const only = S.run(S.read("for teens", { now: new Date(SUN), timezone: CHI }), [TOWN.find((e) => e.id === "nostated")]);
  assert.deepEqual(ids(only), ["nostated"]);
  assert.match(only.relaxed, /^No events say they are for teens/);
  // No kids: anything listing a children's group goes, even beside adults;
  // events for everyone and those that say nothing stay, after adult ones.
  const noKids = ids(ask("no kids"));
  for (const out of ["family2", "craft", "storyt", "babytime", "chess"]) assert.ok(!noKids.includes(out), out);
  assert.ok(noKids.indexOf("grief") < noKids.indexOf("all2"));
  assert.ok(noKids.indexOf("grief") < noKids.indexOf("nostated"));
});

test("words: the list ends where relevance ends", () => {
  // "library" is in the title of one, the place of many: all are answers.
  assert.ok(ask("library").total > 10);
  // A description mention near the start counts when nothing better exists.
  const jazz = ask("trio");
  assert.deepEqual(ids(jazz), ["jazz"]);
  // An event matching only the commoner of two words is dropped.
  assert.deepEqual(ids(ask("lakeside democratic")), ["dems"]);
});

test("nearby towns: included and marked, offered, or left out", (t) => {
  const home = (o) => ev({ locality: "local", ...o });
  const away = (o) => ev({ locality: "nearby", location: "Maple Hollow Community Room", source: "Maple Hollow Library", source_key: "maple", ...o });
  const list = [
    away({ id: "knit-away", title: "Knitting Circle", date: "2026-12-02", time: "18:00" }),
    home({ id: "knit-home", title: "Open Studio", date: "2026-12-03", time: "18:00", source: "Riverton Knitting Guild", source_key: "guild" }),
    home({ id: "yarn-home", title: "Knitting for Beginners", date: "2026-12-09", time: "10:00" }),
    away({ id: "knit-away2", title: "Knitting Circle Two", date: "2026-12-01", time: "18:00" }),
  ];
  const q = S.read("knitting", { now: new Date(SUN), timezone: CHI });
  const r = S.run(q, list);
  const order = ids(r);
  // A home match first among equals; a strong nearby match (the title)
  // still beats a weaker home match (the organizer's name).
  assert.ok(order.indexOf("yarn-home") < order.indexOf("knit-away"));
  assert.ok(order.indexOf("knit-away") < order.indexOf("knit-home"));
  const mark = r.results.find((x) => x.id === "knit-away");
  assert.equal(mark.nearby, true);
  assert.ok(mark.why.includes("in a nearby town"));
  assert.equal(r.results.find((x) => x.id === "yarn-home").nearby, false);
  // "offer": left out and counted.
  const offer = S.run(q, list, { nearby: "offer" });
  assert.deepEqual(ids(offer).sort(), ["knit-home", "yarn-home"]);
  assert.equal(offer.left_out_nearby, 2);
  // "exclude": ignored.
  const none = S.run(q, list, { nearby: "exclude" });
  assert.equal(none.total, 2);
  assert.equal(none.left_out_nearby, 0);
  // Only in the next town: found, not "nothing mentions knitting".
  const onlyAway = S.run(q, list.filter((e) => e.locality === "nearby"));
  assert.equal(onlyAway.total, 2);
  assert.deepEqual(onlyAway.unmatched, []);
  // The site's setting is the default; an option overrides it.
  const offered = S.read("knitting", { now: new Date(SUN), timezone: CHI, settings: { nearby: "offer" } });
  assert.equal(S.run(offered, list).left_out_nearby, 2);
  assert.equal(S.run(offered, list, { nearby: "include" }).total, 4);
  const { value, problems } = checkSearch({ nearby: "sometimes" });
  assert.equal(value.nearby, "include");
  assert.match(problems[0], /search\.nearby should be/);
  assert.equal(checkSearch({ nearby: "offer" }).value.nearby, "offer");
});

test("a timed event over several days is one span", () => {
  // A festival from Friday 5 pm to Sunday 6 pm.
  const fest = ev({ id: "fest", title: "River Festival", date: "2026-12-04", time: "17:00", end_date: "2026-12-06", end_time: "18:00" });
  const has = (text, now = DAY.mon) => ids(S.run(S.read(text, { now: new Date(now), timezone: CHI }), [fest], { relax: false })).includes("fest");
  assert.equal(has("friday evening"), true); // from 5 pm on its first day
  assert.equal(has("friday morning"), false); // not before it starts
  assert.equal(has("saturday morning"), true); // all day in between
  assert.equal(has("saturday at 3 am"), true);
  assert.equal(has("sunday afternoon"), true); // until 6 pm on its last day
  assert.equal(has("sunday late night"), false); // over by then
  assert.equal(has("this weekend"), true);
  // An all-day event over several days counts on each of its days.
  const fair = ev({ id: "fest", title: "Book Fair", date: "2026-12-04", end_date: "2026-12-06", all_day: true });
  assert.equal(ids(S.run(S.read("sunday", { now: new Date(DAY.mon), timezone: CHI }), [fair])).length, 1);
  assert.equal(ids(S.run(S.read("sunday morning", { now: new Date(DAY.mon), timezone: CHI }), [fair], { relax: false })).length, 0);
});

test("inWindow: the page's weekend button uses the same weekend", () => {
  const wq = S.read("this weekend", { now: new Date(DAY.mon), timezone: CHI });
  const fri = (time) => ev({ id: "f" + time, title: "T", date: "2026-12-04", time });
  assert.equal(S.inWindow(wq, fri("18:00")), true);
  assert.equal(S.inWindow(wq, fri("10:00")), false);
  assert.equal(S.inWindow(wq, ev({ id: "s", title: "T", date: "2026-12-06", all_day: true })), true);
  assert.equal(S.inWindow(wq, null), false);
});

// ------------------------------------------------------- third pass (review)
test("dates: the word before a date decides the window", () => {
  // Asked Wednesday Dec 2 2026, 10:00 in Chicago.
  table(
    [
      ["before christmas", { when: "2026-12-02/2026-12-24", start: "2026-12-02T10:00" }],
      ["until christmas", { when: "2026-12-02/2026-12-25" }],
      ["after christmas", { when: "2026-12-26/2027-03-26", start: "2026-12-26T00:00" }],
      ["after Dec 5", { when: "2026-12-06/2027-03-06" }],
      ["starting Dec 5", { when: "2026-12-05/2027-03-05" }],
      ["since Dec 5", { when: "2026-12-05/2027-03-05" }],
      ["from Dec 5", { when: "2026-12-05/2027-03-05" }],
      ["until Friday", { when: "2026-12-02/2026-12-04" }],
      ["by Friday", { when: "2026-12-02/2026-12-04" }],
      ["before friday", { when: "2026-12-02/2026-12-03", end: "2026-12-04T00:00" }],
      ["until next friday", { when: "2026-12-02/2026-12-11" }],
      ["until Friday Dec 11", { when: "2026-12-02/2026-12-11" }],
      ["Friday Dec 11", { when: "2026-12-11/2026-12-11" }],
      // Thanksgiving was a week ago: after that one.
      ["after thanksgiving", { when: "2026-12-02/2027-03-02" }],
      ["before the weekend", { when: "2026-12-02/2026-12-04", end: "2026-12-04T17:00" }],
      ["between friday and sunday", { when: "2026-12-04/2026-12-06" }],
      ["mon-fri", { when: "2026-12-07/2026-12-11" }],
      ["two weeks from now", { when: "2026-12-16/2026-12-16" }],
      ["a week from today", { when: "2026-12-09/2026-12-09" }],
      ["in two weeks", { when: "2026-12-16/2026-12-16" }],
      ["next several days", { when: "2026-12-02/2026-12-06" }],
      ["sat morning", { when: "2026-12-05/2026-12-05", times: ["06:00-12:00"] }],
    ],
    DAY.wed,
  );
  // "A or B" is both days.
  const either = read("tomorrow or saturday", DAY.wed);
  assert.deepEqual(either.when.map((w) => w.from), ["2026-12-03", "2026-12-05"]);
  assert.equal(either.weekdays, null);
  // "through Sunday" asked on a Sunday: through next Sunday.
  check("through Sunday", DAY.sun, CHI, { when: "2026-12-06/2026-12-13" });
  // Late on Sunday, "this weekend" offers the next one.
  check("this weekend", "2026-12-07T01:00:00Z", CHI, { when: "2026-12-06/2026-12-06", alt: "2026-12-12" });
  check("this weekend", DAY.sun, CHI, { alt: null });
  // "next 1 month" from Jan 31 ends on the last day of February.
  check("next 1 month", "2027-01-31T16:00:00Z", CHI, { when: "2027-01-31/2027-02-28" });
  check("next 1 month", "2027-01-15T16:00:00Z", CHI, { when: "2027-01-15/2027-02-14" });
});

test("holidays: a bare name searches the run-up, the day is offered", () => {
  const list = [
    ev({ id: "lighting", title: "Riverton Christmas Tree Lighting", date: "2026-12-05", time: "17:00" }),
    ev({ id: "carols", title: "Carol Sing", date: "2026-12-19", time: "15:00", description: "Christmas carols for everyone." }),
    ev({ id: "after", title: "Christmas Bird Count", date: "2026-12-28", time: "08:00" }),
  ];
  for (const text of ["christmas", "xmas", "christmas events"]) {
    const q = read(text, DAY.wed);
    const r = S.run(q, list);
    assert.deepEqual(ids(r).sort(), ["carols", "lighting"], text);
    assert.equal(q.alternative.when.from, "2026-12-25", text);
  }
  assert.match(read("christmas", DAY.wed).alternative.text, /^on christmas$/);
  assert.deepEqual(ids(S.run(read("on christmas", DAY.wed), list, { relax: false })), []);
});

test("who: an exact age fits only a stated span that contains it", () => {
  const list = [
    ev({ id: "lapsit", title: "Baby Lapsit", date: "2026-12-05", time: "10:00", ages: ["Babies 0-24 months"] }),
    ev({ id: "tweenclub", title: "Tween Club", date: "2026-12-05", time: "11:00", ages: ["Tweens (grades 5-8)"] }),
    ev({ id: "lego6", title: "Brick Builders Club", date: "2026-12-05", time: "12:00", ages: ["Ages 6-10", "Parents welcome"] }),
    ev({ id: "kidsong", title: "Kids Sing", date: "2026-12-05", time: "13:00", ages: ["Little Kids (ages 0-5)", "Big Kids (grades K-4)"] }),
  ];
  const fits = (text) => ids(S.run(read(text, DAY.wed), list, { relax: false })).sort();
  assert.deepEqual(fits("for my 12 year old"), ["tweenclub"]);
  assert.deepEqual(fits("for my 3 year old"), ["kidsong"]);
  assert.deepEqual(fits("under 5"), ["kidsong", "lapsit"]);
  assert.deepEqual(fits("for my 8 year old"), ["kidsong", "lego6"]);
  assert.deepEqual(fits("ages 6 to 10"), ["kidsong", "lego6", "tweenclub"]);
  // A range in years decides a group question too.
  assert.ok(!fits("toddlers").includes("lego6"));
});

test("who: description and title words count both ways; negation and prices do not", () => {
  const list = [
    ev({ id: "brew", title: "Brewery Night", date: "2026-12-05", time: "19:00", description: "Adults 21 and over only. No children or pets." }),
    ev({ id: "songs", title: "Library Fun", date: "2026-12-05", time: "10:00", description: "Songs and stories for toddlers and their caregivers." }),
    ev({ id: "titled", title: "Brick Builders Club (ages 6-10)", date: "2026-12-05", time: "11:00" }),
    ev({ id: "grades", title: "Science Club", date: "2026-12-05", time: "12:00", ages: ["Grades 3-5"] }),
    ev({ id: "cafe", title: "Grown-up Game Night", date: "2026-12-05", time: "20:00", description: "Kids eat free at the cafe next door. This event is for adults." }),
    ev({ id: "wine", title: "Wine Tasting", date: "2026-12-05", time: "18:00", ages: ["21+"] }),
  ];
  const got = (text) => ids(S.run(read(text, DAY.wed), list, { relax: false }));
  assert.ok(!got("kids").includes("brew"));
  assert.ok(!got("toddlers").includes("brew"));
  assert.ok(got("toddlers").includes("songs"));
  for (const text of ["no kids", "adults only", "21+"]) {
    const r = got(text);
    for (const out of ["songs", "titled", "grades"]) assert.ok(!r.includes(out), `${text}: ${out}`);
    assert.ok(r.includes("cafe") && r.includes("brew") && r.includes("wine"), text);
  }
});

test("school closings are searched even when school dates are hidden", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-search-"));
  const today = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(
    path.join(dir, "pipeline-events.json"),
    JSON.stringify([
      ev({ id: "closed", title: "Winter Break - No Classes", date: lib.addDays(today, 3), all_day: true, category: "schools", source: "Riverton Schools", source_key: "schools" }),
      ev({ id: "walk", title: "Bird Walk", date: lib.addDays(today, 3), time: "08:00" }),
    ]),
  );
  const app = createServer({ dir, site: { timezone: CHI, base_url: "https://calendar.example.org" }, collect: false });
  await new Promise((done) => app.server.listen(0, "127.0.0.1", done));
  t.after(() => app.server.close());
  await app.calendar.refresh({ enrich: false });
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const get = async (qs) => (await fetch(origin + "/public/calendar/search?" + qs)).json();
  assert.deepEqual((await get("q=no+school&schooldates=0")).events.map((e) => e.id), ["closed"]);
  // A question only about dates follows schooldates.
  const dated = (await get("q=next+7+days&schooldates=0")).events.map((e) => e.id);
  assert.ok(!dated.includes("closed") && dated.includes("walk"));
  // when: the real start and end of each window.
  const weekend = await get("q=this+weekend");
  assert.match(weekend.when[0].start, /T(?:17:00|\d\d:\d\d)$/);
  assert.ok(weekend.when[0].end > weekend.when[0].start);
  // The answer is kept for a minute and dropped when the events change.
  assert.equal((await get("q=bird")).total, 1);
  fs.writeFileSync(path.join(dir, "pipeline-events.json"), JSON.stringify([ev({ id: "walk2", title: "Bird Walk Two", date: lib.addDays(today, 4), time: "08:00" }), ev({ id: "walk3", title: "Bird Walk Three", date: lib.addDays(today, 5), time: "08:00" })]));
  await app.calendar.refresh({ enrich: false });
  assert.equal((await get("q=bird")).total, 3); // the first walk is kept with a note, plus two new
  // Searching is rate limited like other public routes.
  let status = 200;
  for (let i = 0; i < 600 && status === 200; i++) status = (await fetch(origin + "/public/calendar/search?q=bird")).status;
  assert.equal(status, 429);
});

test("facts: online and ages are not read from look-alikes", () => {
  for (const text of [
    "Attend at Village Hall. Join on Zoom: https://zoom.example/j/1",
    "The meeting is held in Town Hall and streamed; watch on Zoom.",
    "Held at the Riverton Community Center. Also available on Zoom.",
    "This is not a virtual event.",
    "Hybrid: on Zoom and at the library",
  ])
    assert.equal(factsFrom("Talk", text).setting, undefined, text);
  assert.equal(factsFrom("Talk", "Join us on Zoom.").setting, "online");
  for (const text of [
    "Free for ages 12-18.",
    "Tickets $10; $5 for ages 65+.",
    "Discount for ages 65 and up.",
    "Half price for ages 65 and up",
    "Seniors (ages 65+) get in free",
    "Not for ages 6-10.",
  ])
    assert.equal(factsFrom("Talk", text).ages, undefined, text);
  assert.equal(factsFrom("Talk", "Ages 5-12 (younger siblings welcome)").age_max, 12);
});

test("phrases: friendly, X-free, kids free; spelling never into a stop word", () => {
  for (const text of ["family friendly", "kid-friendly", "child friendly"]) check(text, SUN, CHI, { groups: ["families"], words: "" });
  for (const text of ["gluten free", "sugar-free", "scent free", "smoke free"]) check(text, SUN, CHI, { price: null });
  check("kids free", SUN, CHI, { groups: ["kids"], price: 0, noAudience: null });
  check("kid-free", SUN, CHI, { noAudience: "adults-only" });
  check("free things to do", SUN, CHI, { price: 0 });
  const events = [ev({ id: "t", title: "Table Tennis", date: "2026-12-02" })];
  // Not into a stop word, not into a word the events do not use.
  check("rally", SUN, CHI, { fixed: "", words: "rally" });
  assert.equal(read("table tennis", SUN, CHI, { events }).corrections.length, 0);
  const q = read("tabel tennis", SUN, CHI, { events });
  assert.equal(q.topic, "table tennis");
  assert.equal(q.corrections[0].instead, "“tabel” tennis");
  // A word in quotes is searched as typed.
  assert.equal(read("“tabel” tennis", SUN, CHI, { events }).topic, "tabel tennis");
});

test("ranking: the cut uses what is shown; series lead with a live date; tiers", () => {
  const away = (o) => ev({ locality: "nearby", location: "Maple Hollow Hall", source: "Maple Hollow Library", source_key: "maple", ...o });
  const list = [
    away({ id: "far", title: "Pottery Class", date: "2026-12-03", time: "10:00" }),
    ev({ id: "near", title: "Open Studio", date: "2026-12-04", time: "10:00", source: "Riverton Pottery Guild", source_key: "guild" }),
  ];
  const offered = S.run(read("pottery", DAY.wed), list, { nearby: "offer" });
  assert.deepEqual(ids(offered), ["near"]); // not hidden by the left-out nearby match
  assert.equal(offered.left_out_nearby, 1);
  const series = [
    ev({ id: "s1", title: "Chess Club", date: "2026-12-03", time: "16:00", status: "canceled" }),
    ev({ id: "s2", title: "Chess Club", date: "2026-12-10", time: "16:00" }),
    ev({ id: "s3", title: "Chess Club", date: "2026-12-17", time: "16:00" }),
  ];
  const r = S.run(read("chess", DAY.wed), series);
  assert.equal(r.results[0].id, "s2");
  assert.deepEqual(r.results[0].more.map((m) => m.id + ":" + m.status), ["s1:canceled", "s3:scheduled"]);
  const kids = S.run(read("chess for kids", DAY.wed), [...series.slice(1), ev({ id: "k", title: "Chess for Kids", date: "2026-12-12", time: "10:00", ages: ["Kids"] })]);
  assert.deepEqual(kids.results.map((x) => x.id + ":" + x.tier), ["k:1", "s2:2"]);
});

test("settings: own keys only; weekend rule as documented", () => {
  assert.equal(S.holidayRule("constructor monday of may"), null);
  assert.equal(S.holidayRule("first monday of constructor"), null);
  assert.doesNotThrow(() => read("x", SUN, CHI, { settings: { holidays: { extra: { Founders: "constructor monday of may" } } } }));
  const { problems } = checkSearch({
    weekend_starts: "Saturday 10:00",
    times_of_day: { constructor: "06:00-12:00" },
    holidays: { builtin: true, surprise: 1, extra: { Founders: "toString monday of may" } },
  });
  assert.equal(problems.length, 4);
  assert.equal(checkSearch({ weekend_starts: "Friday" }).value.weekend_starts, "Friday");
  assert.equal(checkSearch({ weekend_starts: "saturday" }).value.weekend_starts, "Saturday");
});

test("server: static files have an ETag, answer 304 and are gzipped", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-search-"));
  const app = createServer({ dir, site: { timezone: CHI }, collect: false });
  await new Promise((done) => app.server.listen(0, "127.0.0.1", done));
  t.after(() => app.server.close());
  const url = `http://127.0.0.1:${app.server.address().port}/calendar/assets/search.js`;
  const first = await fetch(url, { headers: { "Accept-Encoding": "gzip" } });
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("content-encoding"), "gzip");
  const body = await first.text();
  assert.equal(body, fs.readFileSync(path.join(__dirname, "../web/calendar/search.js"), "utf8"));
  const etag = first.headers.get("etag");
  assert.match(etag, /^"[\w-]+"$/);
  const again = await fetch(url, { headers: { "If-None-Match": etag } });
  assert.equal(again.status, 304);
});

// ----------------------------------------------------- scoring and methods
test("scoring: one table of constants; explicit defaults change nothing", () => {
  assert.equal(S.DEFAULTS.scoring.method, "weighted");
  for (const text of ["storytime", "live music", "trivia night", "free this weekend", "for my 3 year old", "village board meeting"]) {
    const q = S.read(text, { now: new Date(SUN), timezone: CHI, events: TOWN });
    const plain = JSON.stringify(S.run(q, TOWN));
    assert.ok(plain === JSON.stringify(S.run(q, TOWN, { scoring: { ...S.DEFAULTS.scoring } })), text);
    assert.ok(plain === JSON.stringify(S.run(q, TOWN, { scoring: { method: "weighted", cut: "x", title: -1 } })), text);
  }
  // A constant can be changed per search: with no cut, weaker matches stay.
  const q = S.read("story", { now: new Date(SUN), timezone: CHI });
  const list = [
    ev({ id: "t", title: "Story Walk", date: "2026-12-02" }),
    ev({ id: "d", title: "Open House", date: "2026-12-03", description: "A story or two." }),
  ];
  assert.deepEqual(ids(S.run(q, list)), ["t"]);
  assert.deepEqual(ids(S.run(q, list, { scoring: { cut: 0 } })), ["t", "d"]);
  // And for a whole site, through its settings.
  const site = S.read("story", { now: new Date(SUN), timezone: CHI, settings: { scoring: { cut: 0 } } });
  assert.deepEqual(ids(S.run(site, list)), ["t", "d"]);
});

for (const method of ["weighted", "bm25f"])
  test(`scoring (${method}): rare beats common, title beats description, repeats do not win`, () => {
    const opts = { scoring: { method }, relax: false };
    const q = (text) => S.read(text, { now: new Date(SUN), timezone: CHI });
    // "harp" is rare, "concert" is everywhere: the harp concert comes first.
    const common = [
      ...Array.from({ length: 8 }, (_, i) => ev({ id: "c" + i, title: "Winter Concert " + i, date: "2026-12-0" + (i + 1) })),
      ev({ id: "harp", title: "Harp Concert", date: "2026-12-09" }),
    ];
    assert.equal(ids(S.run(q("harp concert"), common, opts))[0], "harp");
    // A title hit beats a description hit.
    const place = [
      ev({ id: "desc", title: "Open House", date: "2026-12-02", description: "Pottery on show all day." }),
      ev({ id: "title", title: "Pottery Morning", date: "2026-12-05" }),
    ];
    assert.equal(ids(S.run(q("pottery"), place, { ...opts, scoring: { method, cut: 0 } }))[0], "title");
    // A long description that repeats the word does not beat a short one
    // that says it once in the title.
    // (Among ordinary events, a word said six times in a long description.)
    const repeat = [
      ev({ id: "spam", title: "Open House", date: "2026-12-02", description: "Board games, cards, puzzles and more. ".repeat(20) + "Bring a chess set. ".repeat(6) }),
      ev({ id: "club", title: "Chess Club", date: "2026-12-05" }),
      ...Array.from({ length: 4 }, (_, i) => ev({ id: "o" + i, title: "Story Walk " + i, date: "2026-12-0" + (i + 2), description: "A walk with stories for all." })),
    ];
    assert.equal(ids(S.run(q("chess"), repeat, { ...opts, scoring: { method, cut: 0 } }))[0], "club");
    // Everything outside the word score is the same: dates, unknown words.
    assert.equal(S.run(q("learn to knit"), common, opts).total, 0);
    assert.deepEqual(S.run(q("learn to knit"), common, opts).unmatched, ["knit"]);
  });

test("scoring: site settings are checked like the others", () => {
  const { value, problems } = checkSearch({ scoring: { method: "bm25f", title: 2, cut: -1, bogus: 1 } });
  assert.equal(value.scoring.method, "bm25f");
  assert.equal(value.scoring.title, 2);
  assert.equal(value.scoring.cut, 0.5);
  assert.equal(problems.length, 2);
  assert.match(checkSearch({ scoring: { method: "magic" } }).problems[0], /search\.scoring\.method should be/);
});

// ------------------------------------------------ hand-read results (owner)
test("hand-read: a phrase found nowhere falls back to its words", () => {
  const list = [
    ev({ id: "sanct", title: "Take a Walk at Riverton Wildlife Sanctuary", date: "2026-12-05", time: "09:00" }),
    ev({ id: "joint", title: "Lakeside Loop Walk", date: "2026-12-06", time: "10:00" }),
    ev({ id: "hike", title: "Guided Hike", date: "2026-12-05", time: "13:00", description: "A guided hike on the scenic trails." }),
    ev({ id: "cine", title: "Lakeside Cine Night", date: "2026-12-04", time: "19:00" }),
  ];
  const r = S.run(read("nature walk this weekend", DAY.wed), list);
  assert.deepEqual(ids(r).sort(), ["hike", "joint", "sanct"]);
  assert.deepEqual(r.unmatched, []);
  assert.deepEqual(ids(S.run(read("movie", DAY.wed), list)), ["cine"]);
  // "nature" only supports: alone it would not carry an answer.
  assert.equal(S.run(read("nature walk", DAY.wed), [ev({ id: "n", title: "Nature Journal", date: "2026-12-05" })]).total, 0);
});

test("hand-read: a stated group ranks above ages not stated; everyone may suit", () => {
  const list = [
    ev({ id: "artist", title: "Art Quibbleworth and Friends", date: "2026-12-05", time: "19:00" }),
    ev({ id: "artkids", title: "Kids Art Studio", date: "2026-12-06", time: "10:00", ages: ["Kids"] }),
    ev({ id: "farm", title: "Farm Friends", date: "2026-12-05", time: "10:00", ages: ["Kids"] }),
    ev({ id: "reno", title: "Library Renovation Talk", date: "2026-12-05", time: "09:00", ages: ["Everyone"] }),
    ev({ id: "family", title: "Family Storytime", date: "2026-12-05", time: "11:00", ages: ["Families"] }),
    ev({ id: "santa", title: "Visit with Santa", date: "2026-12-05", time: "12:00" }),
  ];
  const art = S.run(read("art for kids", DAY.wed), list);
  assert.equal(ids(art)[0], "artkids");
  assert.ok(ids(art).indexOf("artist") > ids(art).indexOf("artkids"));
  assert.equal(art.results.find((x) => x.id === "artist").tier, 2);
  const six = S.run(read("something to do with my 6 year old this saturday", DAY.wed), list);
  const order = ids(six);
  // Events for children and families first, then "everyone", then no ages.
  assert.deepEqual(order.slice(0, 2).sort(), ["family", "farm"]);
  assert.ok(order.indexOf("reno") > 1 && order.indexOf("santa") > order.indexOf("reno"));
  assert.equal(six.results.find((x) => x.id === "reno").tier, 2);
});

test("hand-read: notices come after events on a question with no words", () => {
  const list = [
    ev({ id: "closed", title: "Schools Closed", date: "2026-12-31", all_day: true, category: "schools", source: "Riverton Schools", source_key: "schools" }),
    ev({ id: "early", title: "Library Closes Early on New Year's Eve", date: "2026-12-31", all_day: true }),
    ev({ id: "hours", title: "Riverton Library Open from 10am to 2pm", date: "2026-12-31", all_day: true }),
    ev({ id: "concert", title: "New Year's Eve Concert", date: "2026-12-31", time: "20:00" }),
    ev({ id: "trivia", title: "Riverton Quiz Night", date: "2026-12-31", time: "19:00" }),
  ];
  const r = S.run(read("new year's eve", DAY.wed), list);
  assert.deepEqual(ids(r).slice(0, 2).sort(), ["concert", "trivia"]);
  assert.deepEqual(r.results.slice(2).map((x) => x.tier), [2, 2, 2]);
  // A question about closings finds them first.
  assert.equal(ids(S.run(read("library closed", DAY.wed), list))[0], "early");
});

test("hand-read: filler is not a subject; free with no stated price; widening with outside scores", () => {
  check("somewhere to dance", SUN, CHI, { words: "dance" });
  check("anywhere to go skating", SUN, CHI, { words: "skating" });
  check("where can I go dancing", SUN, CHI, { words: "dancing" });
  // "free yoga": yoga exists but no price is listed: shown lower, marked.
  const yoga = [
    ev({ id: "y1", title: "Gentle Yoga", date: "2026-12-03", time: "09:00" }),
    ev({ id: "y2", title: "Chair Yoga", date: "2026-12-04", time: "09:00" }),
  ];
  const free = S.run(read("free yoga", DAY.wed), yoga);
  assert.deepEqual(ids(free).sort(), ["y1", "y2"]);
  assert.ok(free.results.every((x) => x.tier === 2 && x.why.includes("price not listed")));
  assert.match(free.relaxed, /No price is listed/);
  // With outside scores, words that find nothing do not widen the dates.
  const later = [ev({ id: "late", title: "Lantern Stroll", date: "2026-12-20", time: "18:00" })];
  const q = read("nature walk this weekend", DAY.wed);
  const plain = S.run(q, later), meant = S.run(q, later, { extraScores: { late: 0.9 } });
  assert.equal(plain.total, meant.total);
  assert.equal(plain.relaxed, meant.relaxed);
  assert.deepEqual(ids(S.run(read("zzyzx gathering this weekend", DAY.wed), later, { extraScores: { late: 0.9 } })), []);
});

// ------------------------------------------------- more date phrase kinds
test("dates: night is the evening; short forms; weekday and any weekend", () => {
  table(
    [
      ["trivia tomorrow night", { when: "2026-12-01/2026-12-01", times: ["17:00-24:00"], words: "trivia" }],
      ["any live music friday night?", { when: "2026-12-04/2026-12-04", times: ["17:00-24:00"], words: "live music" }],
      ["jam session tues night", { when: "2026-12-01/2026-12-01", times: ["17:00-24:00"] }],
      ["late night", { times: ["21:00-24:00"] }],
      ["yoga sat morning", { when: "2026-12-05/2026-12-05", times: ["06:00-12:00"], words: "yoga" }],
      ["sun afternoon", { when: "2026-12-06/2026-12-06", times: ["12:00-17:00"] }],
      ["fri. night", { when: "2026-12-04/2026-12-04" }],
      ["weds", { when: "2026-12-02/2026-12-02" }],
      ["thur", { when: "2026-12-03/2026-12-03" }],
      ["mon", { when: "2026-11-30/2026-11-30" }],
      ["this wknd", { when: "2026-12-05/2026-12-06", start: "2026-12-04T17:00" }],
      ["this wkend", { when: "2026-12-05/2026-12-06" }],
      ["w/e", { when: "2026-12-05/2026-12-06" }],
      ["tom night", { when: "2026-12-01/2026-12-01", times: ["17:00-24:00"] }],
      ["tom", { when: "2026-12-01/2026-12-01" }],
      ["tom hanks film", { words: "tom hanks film", dated: false }],
      ["on a weekday morning", { weekdays: [1, 2, 3, 4, 5], times: ["06:00-12:00"], dated: false, words: "" }],
      ["weekday", { weekdays: [1, 2, 3, 4, 5] }],
      ["on a weekend", { weekdays: [5, 6, 0], dated: false }],
      ["any weekend", { weekdays: [5, 6, 0], dated: false }],
      ["every weekend", { weekdays: [5, 6, 0] }],
      ["sept 12", { when: "2027-09-12/2027-09-12" }],
    ],
    DAY.mon,
  );
});

test("dates: between named days, the holidays, before a holiday", () => {
  table(
    [
      ["the week between christmas and new year's", { when: "2026-12-26/2026-12-31", alt: "2026-12-25", words: "" }],
      ["between christmas and new years", { when: "2026-12-26/2026-12-31" }],
      ["from christmas to new year's", { when: "2026-12-25/2027-01-01" }],
      ["christmas through new years", { when: "2026-12-25/2027-01-01" }],
      ["between tomorrow and friday", { when: "2026-12-01/2026-12-04" }],
      ["between friday and sunday", { when: "2026-12-04/2026-12-06" }],
      ["between dec 5 and 12", { when: "2026-12-05/2026-12-12" }],
      ["over the holidays", { when: "2026-12-19/2027-01-01", words: "" }],
      ["during the holidays", { when: "2026-12-19/2027-01-01" }],
      ["for the holidays", { when: "2026-12-19/2027-01-01" }],
      ["holiday week", { when: "2026-12-19/2027-01-01" }],
      ["holiday events", { words: "holiday", dated: false }],
      ["open mic before new years", { when: "2026-11-30/2026-12-31", words: "open mic" }],
      ["concerts until new year's eve", { when: "2026-11-30/2026-12-31" }],
      ["after new years", { when: "2027-01-02/2027-04-02" }],
    ],
    DAY.mon,
  );
  // The alternative reads back as the inclusive stretch.
  const q = read("the week between christmas and new year's", DAY.mon);
  assert.equal(q.alternative.text, "from christmas to new year's");
  check(q.alternative.text, DAY.mon, CHI, { when: "2026-12-25/2027-01-01" });
  // The holiday season can be set.
  check("over the holidays", DAY.mon, CHI, { when: "2026-12-24/2027-01-02" }, { holiday_season: { from: "12-24", to: "01-02" } });
});

test("dates: school breaks from the school calendar, else the setting, else words", () => {
  const school = (id, title, date, end) =>
    ev({ id, title, date, end_date: end || date, all_day: true, category: "schools", source: "Riverton Schools", source_key: "schools", location: "All schools" });
  const events = [
    school("w1", "Winter Break - No Classes", "2026-12-23", "2026-12-24"),
    school("w2", "Holiday Break - No Classes", "2026-12-28", "2027-01-01"),
    school("f1", "Mid-Winter Recess - No School", "2027-02-15", "2027-02-19"),
    school("s1", "Spring Recess", "2027-04-19", "2027-04-23"),
    school("p", "Report Cards Home", "2026-12-18"),
    ev({ id: "camp", title: "Winter Break Camp", date: "2026-12-28", time: "09:00" }),
  ];
  const withEvents = (text, exp) => check(text, DAY.mon, CHI, exp, undefined, events);
  withEvents("over winter break", { when: "2026-12-23/2027-01-01", label: /winter break, Wed Dec 23 – Fri Jan 1, from the school calendar/ });
  withEvents("february break", { when: "2027-02-15/2027-02-19" });
  withEvents("spring break", { when: "2027-04-19/2027-04-23" });
  withEvents("christmas break", { when: "2026-12-23/2027-01-01" });
  // No school calendar: the site's default, else the words.
  check("over winter break", DAY.mon, CHI, { when: "2026-12-24/2027-01-01", label: /^winter break, Thu Dec 24 – Fri Jan 1$/ });
  check("spring break", DAY.mon, CHI, { words: "spring break", dated: false });
  check("february break", DAY.mon, CHI, { words: "february break", dated: false });
  check("february break", DAY.mon, CHI, { when: "2027-02-15/2027-02-19" }, { breaks: { february: "third monday of february..third monday of february +4" } });
  // The camp in the break is found by its words within that window.
  const r = S.run(read("camp over winter break", DAY.mon, CHI, { events }), events);
  assert.deepEqual(ids(r), ["camp"]);
});

test("settings: house rules can be changed; bad values fall back with a message", () => {
  const sat = { weekend_starts: "Saturday" };
  check("this weekend", DAY.mon, CHI, { when: "2026-12-05/2026-12-06", start: "2026-12-05T00:00" }, sat);
  check("next Tuesday", DAY.sun, CHI, { when: "2026-12-15/2026-12-15", alt: "2026-12-08" }, { week_starts: "Sunday" });
  check("next Tuesday", DAY.mon, CHI, { when: "2026-12-01/2026-12-01", alt: "2026-12-08" }, { next_weekday: "nearest" });
  check("morning", SUN, CHI, { times: ["07:00-11:00"] }, { times_of_day: { morning: "07:00-11:00" } });
  check("yoga", SUN, CHI, { when: "2026-11-29/2026-12-29" }, { default_days: 30 });
  check("cheap", SUN, CHI, { price: 25 }, { cheap: 25 });
  check("christmas", SUN, CHI, { words: "christmas", dated: false }, { holidays: false });
  check("christmas", SUN, CHI, { words: "christmas" }, { holidays: { builtin: false, extra: { "Riverton Days": "second saturday of june" } } });
  check("on Riverton Days", SUN, CHI, { when: "2027-06-12/2027-06-12" }, { holidays: { extra: { "Riverton Days": "second saturday of june" } } });
  check("Riverton Days", SUN, CHI, { alt: "2027-06-12" }, { holidays: { extra: { "Riverton Days": "second saturday of june" } } });
  check("on founders", SUN, CHI, { when: "2027-03-01/2027-03-01" }, { holidays: { extra: { "Founders Day": { date: "03-01", aliases: ["founders"] } } } });
  const { value, problems } = checkSearch({
    weekend_starts: "Funday",
    week_starts: "Sunday",
    times_of_day: { morning: "12:00-06:00", brunch: "10:00-12:00" },
    default_days: 0,
    holidays: { extra: { "Riverton Days": "someday" } },
    synonyms: "music",
    suggestions: ["Today", 5],
    surprise: true,
  });
  assert.equal(value.weekend_starts, "Friday 17:00");
  assert.equal(value.week_starts, "Sunday");
  assert.equal(value.times_of_day.morning, "06:00-12:00");
  assert.equal(value.default_days, 90);
  assert.equal(Object.keys(value.holidays.extra).length, 0);
  assert.equal(problems.length, 8);
  assert.match(problems.join(" "), /search\.weekend_starts should be/);
  const warnings = [];
  const site = loadSite({ search: { week_starts: "Someday" } }, { warn: (m) => warnings.push(m) });
  assert.equal(site.search.week_starts, "Monday");
  assert.match(warnings[0], /^Site config: search\.week_starts/);
  assert.equal(loadSite({}).search.suggestions.length, 5);
});

// ---------------------------------------------- descriptions and their facts
test("descriptions: members keep up to 4,000 characters, uncut below that", () => {
  const L = lib.create(loadSite({ timezone: CHI }));
  const long = "Bring a friend to the river walk. ".repeat(100); // 3,400 characters
  assert.equal(L.normalize({ id: "d", title: "Walk", date: "2026-12-01", description: long }).description, long.trim());
  assert.equal(L.normalize({ id: "d", title: "Walk", date: "2026-12-01", description: "x".repeat(5000) }).description.length, 4000);
  assert.equal(lib.clip("a".repeat(2500)).length, 2000);
});

test("facts from descriptions: each allowed phrase", () => {
  const free = [
    "Free admission.",
    "Admission is free.",
    "This event is free.",
    "Free and open to the public.",
    "There is no charge.",
    "Free of charge for everyone.",
  ];
  for (const text of free) assert.equal(factsFrom("Talk", text).cost, "Free", text);
  const ages = [
    ["For ages 6-10.", 6, 10, "Ages 6-10"],
    ["Ages 6 to 10 welcome.", 6, 10, "Ages 6 to 10"],
    ["Open to ages 12 and up.", 12, null, "Ages 12 and up"],
    ["Ages 12+.", 12, null, "Ages 12+"],
    ["Fun for all ages!", null, null, "For all ages"],
    ["Adults only.", 18, null, "Adults only"],
    ["A program for children under 5.", 0, 4, "For children under 5"],
  ];
  for (const [text, min, max, label] of ages) {
    const f = factsFrom("Program", text);
    assert.equal(f.age_min, min, text);
    assert.equal(f.age_max, max, text);
    assert.equal(f.ages[0], label, text);
  }
  for (const text of ["Registration required.", "Registration is required for this program.", "You must register.", "RSVP required."])
    assert.equal(factsFrom("Class", text).registration, "required", text);
  for (const text of ["Join us on Zoom.", "This is a virtual event.", "Online only."])
    assert.equal(factsFrom("Talk", text).setting, "online", text);
});

test("facts from descriptions: look-alikes are not facts", () => {
  const notFree = [
    "Free parking behind the hall.",
    "Free refreshments.",
    "Free with museum admission.",
    "Free admission for members.",
    "Admission is free. Parking is $5.",
    "Admission is free on the first Sunday.",
    "Refreshments are free of charge.",
    "No charge for parking.",
    "This event is not free.",
    "Free admission; suggested donation welcome.",
    "Tickets $10. Free coffee.",
  ];
  for (const text of notFree) assert.equal(factsFrom("Talk", text).cost, undefined, text);
  const notAges = [
    "Children under 5 free.",
    "Free for children under 5.",
    "Ages 6-10: $5.",
    "Ages 12 and up must be accompanied by an adult.",
    "Ages 3-5 in the morning, ages 6-10 in the afternoon.",
    "Admission free for all ages.",
  ];
  for (const text of notAges) assert.equal(factsFrom("Fair", text).ages, undefined, text);
  const notRequired = [
    "No registration required.",
    "Registration is not required.",
    "Registration required for groups of 10 or more.",
    "Drop in, registration required for the workshop portion.",
  ];
  for (const text of notRequired)
    assert.equal(factsFrom("Class", text).registration, undefined, text);
  const notOnline = [
    "Join us in person or on Zoom.",
    "Meet in the library, also on Zoom.",
    "Hybrid: online and in the hall.",
    "Zoom link to follow.",
  ];
  for (const text of notOnline) assert.equal(factsFrom("Talk", text).setting, undefined, text);
});

test("facts from descriptions: only empty fields, never stored", async (t) => {
  const given = { title: "Talk", description: "Free admission. Registration required.", cost: "$5", registration: "drop-in" };
  assert.equal(fill(given), given); // a source's values stay
  const filled = fill({ title: "Talk", description: "Free admission. Registration required.", setting: "unknown" });
  assert.equal(filled.cost, "Free");
  assert.equal(filled.registration, "required");
  assert.deepEqual(filled.from_description, ["cost", "registration"]);
  // A source default (applied by the collector) is a value like any other.
  assert.equal(fill({ title: "T", description: "Ages 6-10.", audience: "Teens" }).ages, undefined);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-search-"));
  const soon = lib.addDays(new Date().toISOString().slice(0, 10), 5);
  fs.writeFileSync(
    path.join(dir, "pipeline-events.json"),
    JSON.stringify([
      { id: "f1", title: "Riverton Seed Swap", date: soon, time: "10:00", location: "Depot Square", source: "Riverton Garden Club", source_key: "garden", description: "Free and open to the public. Ages 12 and up." },
    ]),
  );
  const app = createServer({ dir, site: { timezone: CHI, base_url: "https://calendar.example.org" }, collect: false });
  await new Promise((done) => app.server.listen(0, "127.0.0.1", done));
  t.after(() => app.server.close());
  await app.calendar.refresh({ enrich: false });
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const shown = (await (await fetch(origin + "/public/calendar/event?id=f1")).json());
  assert.equal(shown.cost, "Free");
  assert.equal(shown.age_min, 12);
  assert.deepEqual(shown.from_description, ["cost", "ages"]);
  const stored = JSON.parse(fs.readFileSync(path.join(dir, "calendar.json"), "utf8"));
  assert.equal(stored.cache[0].cost || "", "");
});

test("facts from descriptions: source defaults give way to stated facts", async (t) => {
  // A source states "Free" and "drop-in" for all its events; this one says
  // otherwise.
  const contradicted = fill({
    title: "Winter Gala",
    description: "Tickets are $45. Registration required.",
    cost: "Free",
    registration: "drop-in",
    from_defaults: ["cost", "registration"],
  });
  assert.equal(contradicted.cost, "$45");
  assert.equal(contradicted.registration, "required");
  assert.deepEqual(contradicted.from_description, ["cost", "registration"]);
  // Several prices: the default "Free" is wrong, the price unclear.
  assert.equal(fill({ title: "Show", description: "Adults $12, children $6.", cost: "Free", from_defaults: ["cost"] }).cost, "");
  // A default audience does not hide stated ages.
  const ages = fill({ title: "Lego Lab", description: "For ages 6-10.", audience: "Older adults", ages: ["Older adults"], from_defaults: ["audience"] });
  assert.deepEqual([ages.age_min, ages.age_max, ages.audience], [6, 10, ""]);
  assert.deepEqual(ages.ages, ["Ages 6-10"]);
  // A default that nothing contradicts stays, and is not reported.
  const kept = { title: "Walk", description: "Meet at the gate.", cost: "Free", registration: "drop-in", from_defaults: ["cost", "registration"] };
  assert.equal(fill(kept), kept);
  // Parking prices do not contradict a free default.
  assert.equal(fill({ title: "Fair", description: "Parking is $5.", cost: "Free", from_defaults: ["cost"] }).cost, "Free");
  // A value the source really gave is never replaced.
  const real = { title: "Gala", description: "Tickets are $45. Registration required.", cost: "Free", registration: "drop-in", from_defaults: [] };
  assert.equal(fill(real), real);
  const L = lib.create(loadSite({ timezone: CHI }));
  const stored = L.normalize({ id: "x", title: "Walk", date: "2026-12-01", from_defaults: ["cost", "secret", "cost"] });
  assert.deepEqual(stored.from_defaults, ["cost"]);
  assert.equal(L.normalize({ id: "y", title: "Walk", date: "2026-12-01" }).from_defaults, undefined);

  // Through the server: shown corrected, from_defaults never published, and
  // a value an organizer sets is not a default any more.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-search-"));
  const soon = lib.addDays(new Date().toISOString().slice(0, 10), 5);
  fs.writeFileSync(
    path.join(dir, "pipeline-events.json"),
    JSON.stringify([
      { id: "g1", title: "Riverton Winter Gala", date: soon, time: "19:00", location: "Riverton Hall", source: "Riverton Arts Council", source_key: "arts", description: "Tickets are $45.", cost: "Free", from_defaults: ["cost"] },
    ]),
  );
  const app = createServer({ dir, site: { timezone: CHI, base_url: "https://calendar.example.org" }, collect: false });
  await new Promise((done) => app.server.listen(0, "127.0.0.1", done));
  t.after(() => app.server.close());
  await app.calendar.refresh({ enrich: false });
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const shown = await (await fetch(origin + "/public/calendar/event?id=g1")).json();
  assert.equal(shown.cost, "$45");
  assert.equal("from_defaults" in shown, false);
  const stored2 = JSON.parse(fs.readFileSync(path.join(dir, "calendar.json"), "utf8"));
  assert.deepEqual(stored2.cache[0].from_defaults, ["cost"]);
  app.calendar.state.overrides.g1 = { cost: "$40" };
  await app.calendar.refresh({ enrich: false });
  assert.equal(app.calendar.get("g1").cost, "$40");
});

// ------------------------------------------------------------ the endpoint
test("GET search: answers questions, caps input, never fails on junk", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-search-"));
  const today = new Date().toISOString().slice(0, 10);
  const day = (n) => lib.addDays(today, n);
  fs.writeFileSync(
    path.join(dir, "pipeline-events.json"),
    JSON.stringify([
      ...[2, 9, 16].map((n) => story("s" + n, day(n))),
      ev({ id: "walk", title: "Saturday Bird Walk", date: day(3), time: "08:00", setting: "outdoors", cost: "Free" }),
      ev({ id: "far", title: "Storytime", date: day(4), time: "10:00", location: "Lakeside Library", locality: "nearby" }),
      ev({ id: "film", title: "Winter Film Screening", date: day(5), time: "18:00", description: "x ".repeat(1500) }),
    ]),
  );
  const app = createServer({
    dir,
    site: { timezone: CHI, base_url: "https://calendar.example.org", search: { suggestions: ["Free"] } },
    collect: false,
  });
  await new Promise((done) => app.server.listen(0, "127.0.0.1", done));
  t.after(() => app.server.close());
  await app.calendar.refresh({ enrich: false });
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const get = async (qs) => {
    const r = await fetch(origin + "/public/calendar/search?" + qs);
    return { status: r.status, json: await r.json() };
  };
  const found = await get("q=" + encodeURIComponent("story time"));
  assert.equal(found.status, 200);
  assert.equal(found.json.total, 2); // the series here, and one in a nearby town
  assert.equal(found.json.results[1].nearby, true);
  assert.equal(found.json.events[0].title, "Storytime");
  assert.equal(found.json.results[0].more.length, 2);
  assert.match(found.json.events[0].event_url, /\/calendar\?event=s2$/);
  // "story time" names the storytime tag: a tag chip, in the words asked.
  assert.match(found.json.label, /^story time · /);
  assert.equal(found.json.chips[0].without, "");
  // A question also looks in nearby towns (search.nearby: "include");
  // nearby=0 leaves them out.
  const both = await get("q=storytime");
  assert.equal(both.json.total, 2, "nearby");
  assert.deepEqual(both.json.results.map((r) => r.nearby), [false, true]);
  assert.equal((await get("q=storytime&nearby=0")).json.total, 1, "nearby=0");
  assert.equal((await get("q=storytime&nearby=1")).json.total, 2, "nearby=1");
  // No price listed: the film, and the nearby storytime.
  assert.equal((await get("q=free")).json.left_out, 2, "left out");
  // A slip is corrected to a word the events use ("screenig" -> "screening").
  assert.equal((await get("q=screenig")).json.events[0].id, "film");
  // The server does not cut descriptions to 2,000 (the collector does).
  assert.equal((await get("q=winter+film")).json.events[0].description.length, 2999);
  // Limits.
  assert.equal((await get("q=&limit=2")).json.events.length, 2);
  assert.ok((await get("limit=100000")).json.events.length <= 100);
  assert.equal((await get("q=" + "a".repeat(5000))).json.q.length, 160);
  for (const q of [
    "%00%07%1b",
    encodeURIComponent("😀🎉"),
    encodeURIComponent("مرحبا بالعالم"),
    encodeURIComponent("‮evil"),
    "%E0%A4%A",
    "next+9999+days",
    "q=q=q",
    encodeURIComponent("<script>"),
  ]) {
    const r = await get("q=" + q + "&limit=abc");
    assert.equal(r.status, 200, q);
    assert.equal(typeof r.json.label, "string");
  }
  const page = await (await fetch(origin + "/public/calendar/site.js")).text();
  assert.match(page, /"suggestions":\["Free"\]/);
  assert.equal((await fetch(origin + "/calendar/assets/search.js")).status, 200);
});

test("member edits: only what the person changed is stored; no alerts for read facts", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-search-"));
  const app = createServer({ dir, site: { timezone: CHI, base_url: "https://calendar.example.org" }, collect: false });
  await new Promise((done) => app.server.listen(0, "127.0.0.1", done));
  t.after(() => app.server.close());
  const token = app.accounts.add({ name: "Ana" });
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const send = (method, route, body) =>
    fetch(origin + "/public/calendar/" + route, { method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }));
  const date = lib.addDays(new Date().toISOString().slice(0, 10), 3);
  // A long description is kept as written (members: up to 4,000).
  const words = "Stitch and talk together. ".repeat(120);
  const made = await send("POST", "events", { confirmed: true, event: { title: "Riverton Quilt Circle", date, time: "13:00", location: "Riverton Hall", description: words + "Free admission." } });
  assert.equal(made.status, 201);
  const id = made.json.events[0].id;
  // The page shows cost "Free", read from the description.
  const shown = (await (await fetch(origin + "/public/calendar/event?id=" + id)).json());
  assert.equal(shown.cost, "Free");
  assert.equal(shown.description.length, words.length + "Free admission.".length - 0);
  // The member saves the form as shown, changing only the time: the read
  // cost is not stored as theirs, and nothing but the time is announced.
  const edited = await send("PUT", "event", { id, confirmed: true, event: { ...shown, time: "14:00" } });
  assert.equal(edited.status, 200);
  const stored = app.calendar.state.events[id];
  assert.equal(stored.cost, "");
  assert.equal("from_description" in stored, false);
  assert.equal("from_defaults" in stored, false);
  const change = app.calendar.state.changes.filter((c) => c.id === id).at(-1);
  assert.deepEqual(change.fields.map((f) => f.field), ["time"]);
  // A value the person sets is theirs: no longer read from the description.
  await send("PUT", "event", { id, confirmed: true, event: { ...shown, time: "14:00", cost: "$5" } });
  const now = app.calendar.get(id);
  assert.equal(now.cost, "$5");
  assert.equal(now.from_description, undefined);
});

// ------------------------------------------------------------------ speed
test("speed: reading a question and searching 2,000 events", (t) => {
  const words = "walk talk craft yoga story music film market garden chess dance art club meeting fair class science book lego trivia".split(" ");
  const many = [];
  for (let i = 0; i < 2000; i++) {
    const w = (k) => words[(i * 7 + k * 3) % words.length];
    many.push(
      ev({
        id: "e" + i,
        title: `${w(0)} ${w(1)} at Riverton ${i % 13}`,
        date: lib.addDays("2026-11-29", i % 120),
        time: i % 9 ? `${String(8 + (i % 12)).padStart(2, "0")}:00` : "",
        description: `Join neighbors for ${w(2)} and ${w(3)}. `.repeat(8),
        cost: i % 4 ? "Free" : i % 3 ? "$5" : "",
        tags: [w(4)],
        age_min: i % 5 ? null : 6,
        age_max: i % 5 ? null : 12,
      }),
    );
  }
  const opts = { now: new Date(SUN), timezone: CHI, events: many };
  const questions = ["free things to do saturday morning", "story time for my 3 year old", "chess club next tuesday", "yoga", "this weekend", "concerts in december"];
  const time = (fn) => {
    const a = process.hrtime.bigint();
    fn();
    return Number(process.hrtime.bigint() - a) / 1e6;
  };
  const cold = time(() => S.run(S.read("garden", opts), many));
  let readMs = 0,
    runMs = 0;
  for (let k = 0; k < 5; k++)
    for (const text of questions) {
      let q;
      readMs += time(() => (q = S.read(text, opts)));
      runMs += time(() => S.run(q, many));
    }
  const n = questions.length * 5;
  t.diagnostic(`first search (prepares 2,000 events): ${cold.toFixed(1)} ms`);
  t.diagnostic(`read: ${(readMs / n).toFixed(2)} ms per question`);
  t.diagnostic(`run: ${(runMs / n).toFixed(2)} ms per search of 2,000 events`);
  assert.ok(readMs / n < 50, "read is slow: " + readMs / n);
  assert.ok(runMs / n < 300, "run is slow: " + runMs / n);
});

// ------------------------------------------------- hand-read, second set
// Six causes found by reading answers by hand, each on invented events.
const HAND = (() => {
  const at = (id, title, date, more = {}) => ev({ id, title, date, end_date: date, time: "18:00", ...more });
  const bar = (where) => ({ location: where, source: where, source_key: where.toLowerCase().replace(/\W+/g, "-") });
  return [
    at("artisan", "Holiday Makers Market", "2026-12-05", { time: "10:00", location: "Depot Square" }),
    at("boutique", "Holiday Boutique", "2026-12-12", { time: "09:00", location: "St. Mark's Hall", description: "Handmade gifts, baked goods and wreaths from local makers." }),
    at("bookfair", "Scholastic Book Fair", "2027-03-01", { all_day: true, time: "", category: "schools", source: "Riverton School District", source_key: "schools" }),
    at("karaoke", "Karaoke Night", "2026-12-05", { time: "20:00", ...bar("Riverton Brewing Co.") }),
    at("reno", "Home Renovation Talk", "2026-12-05", { time: "14:00" }),
    at("band", "The Low Tides", "2026-12-06", { time: "21:00", ...bar("Mill Street Tavern") }),
    at("hike", "Guided Hike", "2026-12-05", { time: "09:00", location: "Riverton Preserve", source: "Riverton Land Trust", source_key: "landtrust" }),
    at("farm", "Farm Day", "2026-12-06", { time: "11:00", location: "Hilltop Farm", source: "Hilltop Farm", source_key: "farm" }),
    at("cleanup", "Trail Cleanup", "2026-12-06", { time: "10:00", setting: "outdoors", location: "Riverton Park", source: "Parks Department", source_key: "parks" }),
    at("pubmusic", "Pub Music Series", "2026-12-03", { time: "19:00", ...bar("Mill Street Tavern") }),
    at("jam", "Jam Session", "2026-12-04", { time: "19:00" }),
    at("schoolconcert", "Winter Concert", "2026-12-16", { time: "19:00", category: "schools", source: "Riverton School District", source_key: "schools" }),
    at("musica", "Música y Movimiento", "2026-12-09", { time: "10:30", ages: ["Ages 1-4"], age_min: 1, age_max: 4, description: "A bilingual music program of songs, rhythm and movement for little ones and their grown-ups." }),
    at("tunes", "Toddler Tunes", "2026-12-10", { time: "10:00", ages: ["Toddlers"], description: "Music and movement for toddlers." }),
    at("brewkaraoke", "Karaoke", "2026-12-04", { time: "20:00", ...bar("Riverton Brewing Co.") }),
    at("tavernband", "Live Band: The Lanterns", "2026-12-04", { time: "21:00", ...bar("Mill Street Tavern") }),
    at("teengames", "Teen Game Night", "2026-12-04", { time: "18:30", ages: ["Teens"], age_min: 13, age_max: 18 }),
    at("openmic", "Open Mic", "2026-12-04", { time: "19:00", location: "Riverton Arts Center", source: "Riverton Arts Council", source_key: "arts" }),
    at("flix", "Friday Night Flix", "2026-12-11", { time: "18:30", ages: ["Families"] }),
    at("screening", "Screening & Discussion: The Long Road", "2026-12-08", { ages: ["Adults"] }),
    at("filmclub", "Film Club", "2026-12-15", { ages: ["Adults"], description: "We watch a classic film and talk about it afterwards. Think of it as a book club for films: no homework, just popcorn and good conversation about what we saw." }),
    at("mystery", "Mystery Book Discussion", "2026-12-14", { time: "18:30", ages: ["Adults"] }),
    at("winterreads", "Book Club: Winter Reads", "2026-12-21", { time: "18:30" }),
  ];
})();
const hand = (text) => {
  const r = S.run(S.read(text, { now: new Date(DAY.mon), timezone: CHI, events: HAND }), HAND);
  return { r, ids: r.results.map((x) => x.id + (x.tier === 2 ? "~" : "")).join(" ") };
};

test("hand-read 2: a phrase with a kind of event counts both words and their synonyms", () => {
  // "craft fair" written as "Makers Market" and "Boutique ... handmade";
  // the school book fair three months out is not offered, nothing widens.
  const r = hand("craft fair");
  // (The boutique has "craft" only in its description, as "handmade": it
  // follows the market, whose title has both. The main list holds strong
  // answers only: docs/search.md, "The main list".)
  assert.equal(r.ids, "artisan boutique~");
  assert.equal(r.r.relaxed, null);
});

test("hand-read 2: indoors and outdoors from the event's own words; never any setting", () => {
  // Stated first, then the events whose title or place says so.
  const r = hand("outdoor activities this weekend");
  assert.equal(r.ids, "cleanup hike~ farm~");
  assert.equal(r.r.relaxed, null);
  // Without a stated one, the worded ones are the answers.
  const worded = S.run(S.read("outdoors this weekend", { now: new Date(DAY.mon), timezone: CHI }), HAND.filter((e) => e.id !== "cleanup"));
  assert.equal(worded.results.map((x) => x.id + (x.tier === 2 ? "~" : "")).join(" "), "hike farm");
  // Facts: outdoors only from plain wording.
  assert.equal(factsFrom("Guided Hike", "").setting, "outdoors");
  assert.equal(factsFrom("Story Walk", "On the trails behind the library.").setting, "outdoors");
  assert.equal(factsFrom("Movie", "Bring a chair; the film is shown outdoors.").setting, "outdoors");
  for (const [t, d] of [["Book Sale", "No outside food."], ["Yoga", "Held outdoors; in rain we move indoors."], ["Budget Talk", "The price hike explained."], ["Bird Walk", ""]])
    assert.equal(factsFrom(t, d).setting, undefined, t);
});

test("hand-read 2: who and a subject: stated matches before ages not stated; no bars for young people", () => {
  // The two toddler music programs (one found by its description) lead;
  // the pub series is not offered for a toddler.
  // (An open mic counts as music too, as a jam session does.)
  assert.equal(hand("toddler music class").ids, "tunes musica jam~ openmic~ schoolconcert~");
  // For teens: no karaoke at a brewery or band at a tavern.
  assert.equal(hand("something for teens this friday night").ids, "teengames jam~ openmic~");
  // For adults they stay.
  assert.ok(hand("karaoke for adults").ids.includes("brewkaraoke"));
});

test("hand-read 2: flix is a film; a generic word needs the telling word", () => {
  assert.equal(hand("kids movie").ids, "flix");
  // "discussion" alone does not make a film screening a book discussion, nor
  // does "a book club for films" in a film club's description.
  assert.equal(hand("book discussion for adults").ids, "mystery winterreads~");
});
