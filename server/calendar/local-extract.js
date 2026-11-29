"use strict";
// Photo or text of a flyer -> editable event drafts. Nothing leaves the
// machine: OCR is a local subprocess and the model listens on loopback only.
// See docs/photo-pipeline.md.
const path = require("node:path");
const parser = require("./poster/parse");
const model = require("./poster/model");
const worker = require("./poster/process");

// One active extraction, two waiting images, no unbounded CPU/memory growth.
let running = false;
const queue = [];
function acquire() {
  if (!running) {
    running = true;
    return Promise.resolve();
  }
  if (queue.length >= 2)
    return Promise.reject(
      new Error("The photo reader is busy. Please try again in a moment."),
    );
  return new Promise((resolve, reject) => {
    const entry = { resolve, reject };
    entry.timer = setTimeout(() => {
      const i = queue.indexOf(entry);
      if (i >= 0) queue.splice(i, 1);
      reject(
        new Error("The photo reader is busy. Please try again in a moment."),
      );
    }, 15000);
    queue.push(entry);
  });
}
function release() {
  const entry = queue.shift();
  if (entry) {
    clearTimeout(entry.timer);
    entry.resolve();
  } else running = false;
}
async function ocr(image) {
  try {
    const output = await worker.run(
      process.env.CALENDAR_OCR_PYTHON || "python3",
      [path.join(__dirname, "poster/ocr.py")],
      { input: image, env: { ...process.env, OMP_THREAD_LIMIT: "1" } },
    );
    const result = JSON.parse(output);
    if (!Array.isArray(result.lines)) throw Error();
    return result;
  } catch (error) {
    if (error.code === "OCR_TIMEOUT")
      throw new Error(
        "That photo took too long to read. Crop to the flyer and try again.",
      );
    if (error.code === "OCR_OUTPUT_LIMIT")
      throw new Error("This flyer has too much text. Crop to one event.");
    if (error.code === "OCR_UNAVAILABLE")
      throw new Error(
        "The local photo reader is unavailable. Enter the details manually.",
      );
    throw new Error("The photo could not be read. Try a clearer JPEG or PNG.");
  }
}
// Turn OCR lines into event drafts. The local model only points at source
// lines; every value is then re-read from those lines by parse.js. Without a
// model (or when its answer is not grounded) a conservative draft is made
// from the text alone and the contributor is told to check everything.
async function interpret(lines, { modelImpl = model.local } = {}) {
  parser.sourceLines(lines.map((l) => l.text).join("\n"));
  let result;
  try {
    result = await modelImpl(lines);
  } catch {}
  if (!result) {
    const fallback = parser.fromText("", { lines });
    fallback.questions.unshift(
      "Automatic event matching is unavailable. Check all draft details carefully, especially flyers with multiple events.",
    );
    return fallback;
  }
  const records = model.validate({ events: result.records }, lines.length);
  const drafts = records.map((r) => parser.makeDraft(lines, r));
  const source = lines.map((l) => l.text).join("\n");
  if (
    /\b(?:signature|i hereby|name:\s*$)/im.test(source) &&
    drafts.length > 1
  ) {
    for (let i = 0; i < drafts.length; i++)
      for (let j = i + 1; j < drafts.length; j++) {
        const a = drafts[i],
          b = drafts[j];
        if (
          a.evidence.date &&
          a.evidence.date === b.evidence.date &&
          a.event.location === b.event.location &&
          a.event.time !== b.event.time
        ) {
          for (const d of [a, b]) {
            d.event.time = "";
            d.event.end_time = "";
            d.questions.push(
              "This registration form repeats a date with conflicting times. Confirm the event and schedule with the organizer.",
            );
          }
        }
      }
  }
  const unique = [
    ...new Map(
      drafts.map((d) => [
        [d.event.title, d.event.date, d.event.time].join("|"),
        d,
      ]),
    ).values(),
  ];
  return {
    events: unique.map((d) => d.event),
    questions: [...new Set(unique.flatMap((d) => d.questions))],
    method: result.method,
    evidence: unique.map((d) => d.evidence),
  };
}
async function fromImage(image) {
  if (
    !Buffer.isBuffer(image) ||
    !image.length ||
    image.length > 5 * 1024 * 1024
  )
    throw new Error("Choose a JPEG, PNG, or WebP smaller than 5 MB.");
  const started = Date.now();
  await acquire();
  try {
    const read = await ocr(image);
    if (read.confidence < 45 || read.quality < 3)
      throw new Error(
        "The text is too unclear to read reliably. Try a sharper, straight-on photo.",
      );
    const result = await interpret(read.lines);
    if (read.confidence < 83)
      result.questions.unshift(
        "Some text is unclear. Compare the details with the original flyer.",
      );
    result.quality = {
      ocr_confidence: read.confidence,
      rotation: read.rotation,
      elapsed_ms: Date.now() - started,
    };
    return result;
  } finally {
    release();
  }
}
module.exports = {
  fromImage,
  fromText: parser.fromText,
  parseDate: parser.parseDate,
  parseTimes: parser.parseTimes,
  interpret,
};
