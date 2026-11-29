#!/usr/bin/env node
"use strict";
// Check a local model setup for the photo reader.
//
//   CALENDAR_LOCAL_MODEL_URL=http://127.0.0.1:8098 node scripts/evaluate-photo-reader.js
//
// Runs the written-out flyers in test/fixtures/flyers.json through the
// reader, with the real model, and reports which fields came out right.
// It reads text, not images: OCR is checked by trying a photo on the site.
const fixtures = require("../test/fixtures/flyers.json");
const extract = require("../server/calendar/local-extract");

const EXACT = [
  "title",
  "date",
  "time",
  "end_time",
  "end_date",
  "age_min",
  "age_max",
  "all_day",
  "registration",
  "setting",
  "registration_opens",
  "registration_deadline",
];

function problems(fixture, result) {
  const found = [];
  if (result.events.length !== fixture.expected.length)
    found.push(
      `expected ${fixture.expected.length} event(s), got ${result.events.length}`,
    );
  fixture.expected.forEach((want, i) => {
    for (const [field, value] of Object.entries(want)) {
      const got = result.events[i]?.[field];
      const same =
        EXACT.includes(field) || value === ""
          ? got === value
          : String(got).toLowerCase().includes(String(value).toLowerCase());
      if (!same)
        found.push(
          `event ${i + 1} ${field}: got ${JSON.stringify(got)}, expected ${JSON.stringify(value)}`,
        );
    }
  });
  if (
    fixture.question &&
    !result.questions.some((q) => q.includes(fixture.question))
  )
    found.push(`should have asked about "${fixture.question}"`);
  return found;
}

(async () => {
  if (!process.env.CALENDAR_LOCAL_MODEL_URL) {
    console.error(
      "Set CALENDAR_LOCAL_MODEL_URL to the local model, e.g. http://127.0.0.1:8098",
    );
    process.exit(2);
  }
  let passed = 0;
  for (const fixture of fixtures) {
    const started = Date.now();
    let found;
    let method = "";
    try {
      const result = await extract.interpret(
        fixture.lines.map((text) => ({ text })),
      );
      method = result.method;
      found = problems(fixture, result);
      if (method !== "local-model")
        found.unshift("the model was not used (is it running?)");
    } catch (error) {
      found = [error.message];
    }
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    if (!found.length) passed++;
    console.log(
      `${found.length ? "FAIL" : "ok  "}  ${fixture.id.padEnd(18)} ${seconds}s  ${method}`,
    );
    for (const line of found) console.log("        " + line);
  }
  console.log(`${passed} of ${fixtures.length} passed`);
  process.exit(passed === fixtures.length ? 0 : 1);
})();
