"use strict";
// The flyer reader, without OCR or a model running: the fixtures are the
// text lines OCR would produce, and the model is played by a function that
// answers the way a good model would (or a bad one).
const test = require("node:test");
const assert = require("node:assert/strict");
const fixtures = require("./fixtures/flyers.json");
const extract = require("../server/calendar/local-extract");
const model = require("../server/calendar/poster/model");
const parse = require("../server/calendar/poster/parse");

const lines = (fixture) => fixture.lines.map((text) => ({ text }));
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

function check(fixture, result) {
  assert.equal(
    result.events.length,
    fixture.expected.length,
    fixture.id + ": event count",
  );
  fixture.expected.forEach((want, i) => {
    for (const [field, value] of Object.entries(want)) {
      const got = result.events[i][field];
      if (EXACT.includes(field) || value === "")
        assert.equal(got, value, `${fixture.id}: ${field}`);
      else
        assert.ok(
          String(got).toLowerCase().includes(String(value).toLowerCase()),
          `${fixture.id}: ${field} = ${JSON.stringify(got)}`,
        );
    }
  });
  if (fixture.question)
    assert.ok(
      result.questions.some((q) => q.includes(fixture.question)),
      `${fixture.id}: should ask about "${fixture.question}"`,
    );
}

// A stand-in for the local model: it copies source lines, as the real one is
// told to, using the line groups written in the fixture.
function goodModel(fixture) {
  return async (ocrLines) => {
    const groups = fixture.groups || [fixture.lines.map((_, i) => i)];
    const events = groups.map((group) => {
      const text = group.map((i) => fixture.lines[i]);
      return {
        title: text[0],
        date:
          text.find(
            (s) => parse.parseDate(s).length && !parse.registrationDate.test(s),
          ) ||
          text.find((s) => /\b\d{1,2}\b/.test(s) && /[A-Z][a-z]+ \d/.test(s)) ||
          "",
        time:
          text.find(
            (s) =>
              (parse.parseTimes(s).length || /\ball[ -]day\b/i.test(s)) &&
              !parse.registrationDate.test(s),
          ) || "",
        location: text.filter((s) =>
          /^(?:at|indoors at|outdoors at)\b/i.test(s),
        ),
      };
    });
    return {
      records: model.ground({ events }, ocrLines),
      method: "local-model",
    };
  };
}

test("flyers: one event each, read with the model's help", async () => {
  for (const fixture of fixtures.filter((f) => !f.groups)) {
    const result = await extract.interpret(lines(fixture), {
      modelImpl: goodModel(fixture),
    });
    assert.equal(result.method, "local-model");
    check(fixture, result);
  }
});

test("flyers: two events on one sheet stay two events", async () => {
  const fixture = fixtures.find((f) => f.id === "two_events");
  check(
    fixture,
    await extract.interpret(lines(fixture), { modelImpl: goodModel(fixture) }),
  );
});

test("flyers: with no model, a cautious draft and a clear warning", async () => {
  const fixture = fixtures.find((f) => f.id === "clean");
  const result = await extract.interpret(lines(fixture), {
    modelImpl: async () => {
      throw new Error("model is not running");
    },
  });
  assert.equal(result.method, "local-ocr");
  assert.match(result.questions[0], /Automatic event matching is unavailable/);
  check(fixture, result);
});

test("flyers: a year that is not printed is never filled in", async () => {
  const fixture = fixtures.find((f) => f.id === "missing_year");
  // The model "helpfully" adds a year. Grounding throws it away.
  const inventive = async (ocrLines) => ({
    records: model.ground(
      {
        events: [
          {
            title: "Community Garden Walk",
            date: "Saturday, November 28, 2026",
            time: "11:00 AM - 12:00 PM",
            location: ["At Mill Pond Park"],
          },
        ],
      },
      ocrLines,
    ),
    method: "local-model",
  });
  const result = await extract.interpret(lines(fixture), {
    modelImpl: inventive,
  });
  assert.equal(result.events[0].date, "");
  assert.ok(result.questions.some((q) => q.includes("year")));
});

test("flyers: text the model made up is rejected", () => {
  const source = lines(fixtures.find((f) => f.id === "clean"));
  assert.throws(
    () =>
      model.ground(
        {
          events: [
            {
              title: "Free Pizza For Everyone",
              date: "",
              time: "",
              location: [],
            },
          ],
        },
        source,
      ),
    /no usable events/,
  );
  // A made-up venue is dropped; the rest of the draft survives.
  const records = model.ground(
    {
      events: [
        {
          title: "Riverton Community Craft Day",
          date: "Saturday, November 28, 2026",
          time: "10:00 AM - 12:00 PM",
          location: ["The Moon"],
        },
      ],
    },
    source,
  );
  assert.deepEqual(records[0].location, []);
});

test("flyers: the model must be on this machine", async () => {
  await assert.rejects(
    model.local([{ text: "x" }], { url: "http://203.0.113.5:8098" }),
    /loopback/,
  );
  await assert.rejects(
    model.local([{ text: "x" }], { url: "https://127.0.0.1:8098" }),
    /loopback/,
  );
});

test("flyers: registration and rain dates are not the event date", () => {
  const draft = parse.fromText(
    [
      "Spring Hike",
      "Rain date: May 9, 2027",
      "Register by April 30, 2027 at 5:00 PM",
      "May 2, 2027",
      "9:00 AM",
      "At Mill Pond Park",
    ].join("\n"),
  );
  assert.equal(draft.events[0].date, "2027-05-02");
  assert.equal(draft.events[0].registration_deadline, "2027-04-30T17:00");
  assert.throws(() => parse.sourceLines("x"), /enough readable text/);
});
