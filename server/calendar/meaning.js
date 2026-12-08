"use strict";
// Closest in meaning (docs/meaning.md). Off unless the site names an
// embedder (site setting `meaning.embedder`).
//
// When a question's strict answer has nothing in its main list, the events
// nearest to it in meaning, inside the question's own dates, are offered
// apart from the answers ("closest" in GET search), never as answers: a
// meaning match is often sensible ("karioke": a karaoke night) and just as
// often a near miss ("pilates": a qigong workshop), and no score tells the
// two apart. The reader judges.
//
// The embedder is not part of the calendar: any small HTTP service on the
// site's own machine that turns texts into vectors (the contract is in
// docs/meaning.md; tools/embedder/ is a reference one). This module keeps
// one vector per upcoming event, computed in the background a few at a time
// for events whose title or description changed, saved next to the
// calendar's data (meaning.json) so a restart does not compute them again.
// A question's vector is asked for once and kept a short while. Similarity
// is computed here. When the embedder is down or answers nonsense, nothing
// is offered and nothing else changes.
//
// Privacy: a visitor's question leaves the server only for the site's own
// embedder, and is never logged here.
const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  os = require("node:os");

// What is sent and taken: a question is cut to 200 characters, an event's
// text (title, line break, description) to 2,000, a request holds at most
// `batch` texts (at most 32), and an answer may be at most 8 MB.
const LIMITS = Object.freeze({
  query: 200,
  title: 200,
  document: 2000,
  batch: 32,
  response: 8 * 1024 * 1024,
  min_dim: 8,
  max_dim: 4096,
});
const DEFAULTS = Object.freeze({ stand_out: 3, timeout_ms: 2000, batch: 8 });
// A question waits at most this long for its vector (timeout_ms is capped).
const MAX_TIMEOUT_MS = 5000;
// Questions sent to the embedder: at most this many at once in the whole
// process, and this many a minute. A question over either gets no closest
// at once (no queue, no wait). Fixed numbers: an embedder on a small server
// keeps time for the events' vectors, and a burst of questions cannot pile
// up there.
const QUESTIONS_AT_ONCE = 2;
const QUESTIONS_PER_MINUTE = 30;
// At most this many events are offered.
const MAX = 3;
// The stand-out needs this many events to measure against.
const MIN_POOL = 20;
// A document request may take this many times a question's timeout.
const DOCUMENT_TIMEOUT_TIMES = 20;
const FILE = "meaning.json";
const LE = os.endianness() === "LE";

const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);

// An address on this machine or a private network.
function local(hostname) {
  const h = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".lan")) return true;
  if (h === "::1" || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h)) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h);
  if (!m) return false;
  const [a, b] = [+m[1], +m[2]];
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

// The "meaning" section of the site settings. Off (null) unless `embedder`
// is an http or https address. A bad value keeps its default; each problem
// is one sentence for the start-up message.
function checkSettings(raw) {
  const problems = [];
  if (raw === undefined || raw === null) return { value: null, problems };
  if (!isObject(raw))
    return { value: null, problems: ["meaning should be an object; closest in meaning is off."] };
  let url = null;
  try {
    url = new URL(String(raw.embedder ?? ""));
  } catch {
    url = null;
  }
  if (!url || !["http:", "https:"].includes(url.protocol)) {
    problems.push('meaning.embedder should be the address of an embedder, such as "http://127.0.0.1:8781/embed"; closest in meaning is off.');
    return { value: null, problems };
  }
  // (Not repeated: the address holds a password.)
  if (url.username || url.password) {
    problems.push("meaning.embedder should not hold a user name or password; closest in meaning is off.");
    return { value: null, problems };
  }
  const v = { embedder: url.href, ...DEFAULTS };
  for (const k of Object.keys(raw))
    if (!["embedder", "stand_out", "timeout_ms", "batch"].includes(k)) problems.push(`meaning.${k} is not a setting; ignored.`);
  const number = (k, lo, hi, whole) => {
    if (!Object.hasOwn(raw, k)) return;
    const x = raw[k];
    if (typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi && (!whole || Number.isInteger(x))) v[k] = x;
    else problems.push(`meaning.${k} should be ${whole ? "a whole number" : "a number"} from ${lo} to ${hi}; using ${DEFAULTS[k]}.`);
  };
  number("stand_out", 1, 10, false);
  // Longer than MAX_TIMEOUT_MS: capped, and said so.
  if (Number.isInteger(raw.timeout_ms) && raw.timeout_ms > MAX_TIMEOUT_MS) {
    problems.push(`meaning.timeout_ms is at most ${MAX_TIMEOUT_MS}; using ${MAX_TIMEOUT_MS}.`);
    v.timeout_ms = MAX_TIMEOUT_MS;
  } else number("timeout_ms", 100, MAX_TIMEOUT_MS, true);
  number("batch", 1, LIMITS.batch, true);
  if (!local(url.hostname))
    problems.push(`meaning.embedder is not on this machine or a private network: visitors' questions will be sent to ${url.host}.`);
  return { value: Object.freeze(v), problems };
}

// The text of an event sent to the embedder: its title, a line break, and
// its description, white space folded, at most 2,000 characters (the title
// at most 200). An event with no description is its title alone.
function documentText(e) {
  const fold = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const title = fold(e && e.title).slice(0, LIMITS.title);
  const rest = fold(e && e.description);
  return (rest ? title + "\n" + rest : title).slice(0, LIMITS.document);
}
// A question as sent: white space folded, at most 200 characters.
function queryText(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim().slice(0, LIMITS.query);
}
const hash = (text) => crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);

function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
// A list of numbers as a unit vector, or null (not numbers, or all zero).
function unit(list, dim) {
  if (!Array.isArray(list) || list.length !== dim) return null;
  const v = new Float32Array(dim);
  let n = 0;
  for (let i = 0; i < dim; i++) {
    const x = list[i];
    if (typeof x !== "number" || !Number.isFinite(x)) return null;
    v[i] = x;
    n += x * x;
  }
  if (!(n > 0) || !Number.isFinite(n)) return null;
  const k = 1 / Math.sqrt(n);
  for (let i = 0; i < dim; i++) v[i] *= k;
  return v;
}
const encode = (v) => Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64");
function decode(text, dim) {
  const b = Buffer.from(String(text), "base64");
  if (b.length !== dim * 4) return null;
  const v = new Float32Array(dim);
  new Uint8Array(v.buffer).set(b);
  return v.every(Number.isFinite) ? v : null;
}

// A short reason, never the texts asked about.
const fault = (reason) => Object.assign(new Error(reason), { meaning: true });
async function readCapped(r, cap) {
  const reader = r.body && r.body.getReader ? r.body.getReader() : null;
  if (!reader) return "";
  const chunks = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > cap) {
      await reader.cancel().catch(() => {});
      throw fault("an answer larger than " + Math.round(cap / 1048576) + " MB");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// createMeaning({ settings, dir, events, today, search, ...knobs })
//   settings   the checked site setting (checkSettings().value), not null
//   dir        the calendar's data directory (meaning.json goes there)
//   events     () => the calendar's events (all of them; past ones are skipped)
//   today      () => "YYYY-MM-DD" on the site's clock
//   search     the search module (web/calendar/search.js)
//   log        (line) => void; default console.error
//   knobs (tests): startDelayMs 5000, debounceMs 2000, pauseMs 100,
//   retryMs 60000 (doubling up to maxRetryMs 1800000), saveEveryMs 30000,
//   downMs 30000 (after a failed question, questions are not sent for this
//   long), keepMs 600000 (a question's vector is kept this long).
function createMeaning(o) {
  const settings = o.settings;
  const search = o.search;
  const log = typeof o.log === "function" ? o.log : (line) => console.error(line);
  const knob = (k, d) => (Number.isFinite(o[k]) && o[k] >= 0 ? o[k] : d);
  const startDelay = knob("startDelayMs", 5000),
    debounce = knob("debounceMs", 2000),
    pause = knob("pauseMs", 100),
    retryBase = knob("retryMs", 60000),
    retryMax = knob("maxRetryMs", 1800000),
    saveEvery = knob("saveEveryMs", 30000),
    downFor = knob("downMs", 30000),
    keepFor = knob("keepMs", 600000);
  const file = path.join(o.dir, FILE);
  const docTimeout = settings.timeout_ms * DOCUMENT_TIMEOUT_TIMES;

  // The vectors: id -> { h: hash of the text sent, v: unit Float32Array }.
  // model and dim are the embedder's: another model or another length
  // means every vector is computed again.
  let store = { model: null, dim: 0, items: new Map() };
  // generation: counts changes to the vectors (a kept answer is good while
  // it stays the same).
  let generation = 0;
  let dirty = false,
    savedAt = Date.now();
  function load() {
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return;
    }
    if (!isObject(raw) || raw.version !== 1 || raw.embedder !== settings.embedder || raw.le !== LE) return;
    const dim = raw.dim;
    if (!Number.isInteger(dim) || dim < LIMITS.min_dim || dim > LIMITS.max_dim || !isObject(raw.vectors)) return;
    const items = new Map();
    for (const [id, x] of Object.entries(raw.vectors)) {
      if (!Array.isArray(x) || typeof x[0] !== "string") continue;
      const v = decode(x[1], dim);
      if (v) items.set(id, { h: x[0], v });
    }
    store = { model: typeof raw.model === "string" ? raw.model : null, dim, items };
  }
  function save() {
    const vectors = {};
    for (const [id, x] of store.items) vectors[id] = [x.h, encode(x.v)];
    const body = JSON.stringify({ version: 1, embedder: settings.embedder, model: store.model, dim: store.dim, le: LE, vectors });
    const tmp = file + ".tmp";
    try {
      fs.writeFileSync(tmp, body, { mode: 0o600 });
      fs.renameSync(tmp, file);
      dirty = false;
      savedAt = Date.now();
    } catch (error) {
      log(`calendar: closest in meaning: the vectors could not be saved (${error.code || "error"}).`);
    }
  }
  load();

  // The embedder's health, said once per change.
  let down = false;
  function failed(error) {
    if (!down) log(`calendar: the meaning embedder is not answering (${error && error.meaning ? error.message : error && error.name === "TimeoutError" ? "no answer in time" : "no connection"}); closest in meaning is off until it answers.`);
    down = true;
  }
  function answered() {
    if (down) log("calendar: the meaning embedder answers again.");
    down = false;
  }

  // One request: { vectors (unit Float32Arrays), model, dim }, or a fault.
  async function embed(kind, texts, ms) {
    const r = await fetch(settings.embedder, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ kind, texts }),
      signal: AbortSignal.timeout(ms),
      redirect: "error",
    });
    if (!r.ok) {
      await r.body?.cancel().catch(() => {});
      throw fault("HTTP " + r.status);
    }
    const body = await readCapped(r, LIMITS.response);
    let data;
    try {
      data = JSON.parse(body);
    } catch {
      throw fault("an answer that is not JSON");
    }
    if (!isObject(data) || !Array.isArray(data.vectors) || data.vectors.length !== texts.length)
      throw fault("not one vector per text");
    const dim = Array.isArray(data.vectors[0]) ? data.vectors[0].length : 0;
    if (dim < LIMITS.min_dim || dim > LIMITS.max_dim) throw fault("vectors of an unusable length");
    const vectors = data.vectors.map((x) => unit(x, dim));
    if (vectors.some((v) => !v)) throw fault("vectors that are not lists of numbers of one length");
    const model = typeof data.model === "string" && data.model ? data.model.slice(0, 200) : null;
    return { vectors, model, dim };
  }

  // ---------------------------------------------------------- the events
  let timer = null,
    retryTimer = null,
    retryMs = retryBase,
    running = null,
    again = false,
    probe = false,
    stopped = false;
  const sleep = (ms) =>
    new Promise((done) => {
      const t = setTimeout(done, ms);
      t.unref?.();
    });
  // A pass soon (the events changed). The changes of the next `debounce` ms
  // make one pass with it; changes that never stop still get one.
  function schedule(ms = debounce) {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    // (The embedder is down: its retry comes first. One is on its way.)
    if (retryTimer || timer) return;
    timer = setTimeout(() => {
      timer = null;
      run();
    }, ms);
    timer.unref?.();
  }
  function run() {
    if (running || stopped) return running;
    running = pass()
      .catch((error) => log(`calendar: closest in meaning: a pass failed (${error && error.name ? error.name : "error"}).`))
      .finally(() => {
        running = null;
        if (again && !stopped && !retryTimer) {
          again = false;
          schedule();
        }
      });
    return running;
  }
  function retryLater() {
    clearTimeout(timer);
    timer = null;
    if (retryTimer || stopped) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      run();
    }, retryMs);
    retryTimer.unref?.();
    retryMs = Math.min(retryMax, retryMs * 2);
  }
  // The events that need a vector: upcoming ones (by their last day), by id.
  function wanted() {
    const day = o.today();
    const want = new Map();
    for (const e of o.events() || []) {
      if (!e || e.id === undefined || e.id === null) continue;
      if (String(e.end_date || e.date || "") < day) continue;
      const t = documentText(e);
      if (t) want.set(String(e.id), { t, h: hash(t) });
    }
    return want;
  }
  async function pass() {
    const want = wanted();
    let todo = [...want].filter(([id, w]) => {
      const x = store.items.get(id);
      return !x || x.h !== w.h;
    });
    // A question came back from another model or with another length: one
    // event is asked again, to see whether the embedder changed.
    if (probe && !todo.length && want.size) todo = [[...want][0]];
    probe = false;
    // (Stale vectors whose events are gone are dropped at the end.)
    try {
      for (let i = 0; i < todo.length; i += settings.batch) {
        if (stopped) return;
        const part = todo.slice(i, i + settings.batch);
        let got;
        try {
          got = await embed("document", part.map(([, w]) => w.t), docTimeout);
        } catch (error) {
          failed(error);
          retryLater();
          return;
        }
        answered();
        retryMs = retryBase;
        let changed = false;
        if (store.dim && (got.dim !== store.dim || got.model !== store.model)) {
          // Another model: the vectors so far cannot be compared with its.
          log(`calendar: the meaning embedder changed (${store.model || "unnamed"}, ${store.dim} numbers -> ${got.model || "unnamed"}, ${got.dim}); computing every event again.`);
          store = { model: got.model, dim: got.dim, items: new Map() };
          changed = true;
        }
        if (!store.dim) store = { model: got.model, dim: got.dim, items: store.items };
        part.forEach(([id, w], k) => store.items.set(id, { h: w.h, v: got.vectors[k] }));
        dirty = true;
        generation++;
        if (changed) {
          // Start over: every other event needs its vector again.
          again = true;
          return;
        }
        if (Date.now() - savedAt >= saveEvery) save();
        if (pause && i + settings.batch < todo.length) await sleep(pause);
      }
      // Events gone or past: their vectors go.
      for (const id of [...store.items.keys()])
        if (!want.has(id)) {
          store.items.delete(id);
          dirty = true;
          generation++;
        }
    } finally {
      if (dirty) save();
    }
  }

  // --------------------------------------------------------- the question
  const kept = new Map(),
    asking = new Map();
  let downUntil = 0,
    probedAt = -Infinity;
  // Questions sent now, and when the last minute's were sent; how many got
  // none for being over a limit (status), and when that was last said.
  let sending = 0,
    refused = 0,
    refusedSaidAt = -Infinity;
  const sentAt = [];
  // A question's vector: { v (unit Float32Array), model }, or null. Kept
  // for keepMs (at most 500 questions); the same question asked twice at
  // once is sent once. Neither costs a request. A new question over the
  // limits (QUESTIONS_AT_ONCE, QUESTIONS_PER_MINUTE) is not sent: null.
  async function queryVector(text) {
    const key = queryText(text).toLowerCase();
    if (!key) return null;
    const now = Date.now();
    const k = kept.get(key);
    if (k && now - k.at < keepFor) return k;
    if (asking.has(key)) return asking.get(key);
    if (now < downUntil) return null;
    while (sentAt.length && now - sentAt[0] >= 60000) sentAt.shift();
    if (sending >= QUESTIONS_AT_ONCE || sentAt.length >= QUESTIONS_PER_MINUTE) {
      refused++;
      if (now - refusedSaidAt >= 600000) {
        refusedSaidAt = now;
        log(`calendar: closest in meaning: more questions than the embedder is sent (${QUESTIONS_AT_ONCE} at once, ${QUESTIONS_PER_MINUTE} a minute); the others get none.`);
      }
      return null;
    }
    sending++;
    sentAt.push(now);
    const p = (async () => {
      try {
        const got = await embed("query", [queryText(text)], settings.timeout_ms);
        answered();
        kept.delete(key);
        if (kept.size >= 500) kept.delete(kept.keys().next().value);
        const x = { v: got.vectors[0], model: got.model, at: Date.now() };
        kept.set(key, x);
        return x;
      } catch (error) {
        failed(error);
        downUntil = Date.now() + downFor;
        return null;
      } finally {
        sending--;
        asking.delete(key);
      }
    })();
    asking.set(key, p);
    return p;
  }

  // closest({ text, query, pool, nearby, found }): up to three events nearest
  // in meaning to a question whose strict answer (found: what search.run
  // gave for query and pool) has nothing in its main list. Each is
  // { id, date, similarity, stand_out, more, nearby, status }, best first.
  //   text    the question as typed
  //   query   its reading (search.read)
  //   pool    the events it was answered from (after the request's filters)
  //   nearby  the nearby-towns option the answer used
  // Empty when the main list has answers, the question asks about nothing
  // (only dates, people, a price), the embedder is down, or nothing stands
  // out. Never throws. The same `asked` object (a kept search answer's) is
  // answered from a copy for a minute while the vectors stay the same.
  const answers = new WeakMap();
  async function closest(asked) {
    if (!isObject(asked)) return [];
    const k = answers.get(asked);
    if (k && k.generation === generation && Date.now() - k.at < 60000) return k.list;
    const how = { sure: true };
    try {
      const list = await find(asked, how);
      if (how.sure) answers.set(asked, { list, generation, at: Date.now() });
      return list;
    } catch (error) {
      log(`calendar: closest in meaning failed (${error && error.name ? error.name : "error"}).`);
      return [];
    }
  }
  async function find({ text, query, pool, nearby, found }, how) {
    if (stopped || !isObject(query) || !Array.isArray(pool) || !isObject(found)) return [];
    const main = found.total > 0 && !found.lower_only;
    if (main) return [];
    // Meaning is about words: a question only about dates, people or a
    // price has nothing for it to match.
    const words = (Array.isArray(query.words) ? query.words.length : 0) + (Array.isArray(query.subjects) ? query.subjects.length : 0);
    if (!words) return [];
    how.sure = false;
    if (!store.dim || !store.items.size) return [];
    const asked = await queryVector(text);
    if (!asked || stopped) return [];
    how.sure = true;
    const q = asked.v;
    if (q.length !== store.dim || asked.model !== store.model) {
      // The embedder answers with another model or length than the events
      // have: one event is asked again (at most every ten minutes) to see
      // whether it changed; until then, nothing (and no copy is kept).
      how.sure = false;
      if (Date.now() - probedAt > 600000) {
        probedAt = Date.now();
        if (!down) log("calendar: the meaning embedder answered a question with another model or length than the events have; checking.");
        probe = true;
        schedule(0);
      }
      return [];
    }
    const sims = new Map();
    for (const e of pool) {
      const x = e && store.items.get(String(e.id));
      if (x) sims.set(e.id, dot(q, x.v));
    }
    if (!sims.size) return [];
    // The stand-out: how many standard deviations above the mean of the
    // events in the question's dates (all upcoming events with a vector,
    // when the dates hold fewer than 20).
    const live = (e) => e.status !== "canceled" && e.status !== "postponed";
    let ref = pool.filter((e) => sims.has(e.id) && live(e) && search.inWindow(query, e)).map((e) => sims.get(e.id));
    if (ref.length < MIN_POOL) ref = pool.filter((e) => sims.has(e.id) && live(e)).map((e) => sims.get(e.id));
    if (ref.length < MIN_POOL) return [];
    const mean = ref.reduce((a, b) => a + b, 0) / ref.length;
    const sd = Math.sqrt(ref.reduce((a, b) => a + (b - mean) ** 2, 0) / ref.length);
    if (!(sd > 0)) return [];
    const standOut = (s) => (s - mean) / sd;
    // Only events that can stand out are tried.
    const extra = new Map();
    for (const [id, s] of sims) if (standOut(s) >= settings.stand_out) extra.set(id, Math.max(0, Math.min(1, s)));
    if (!extra.size) return [];
    // The events the question allows (its dates, who, price, setting,
    // exclusions): the strict search with these as outside scores, every
    // one let in (extraFloor 0, no stand-out of its own). Those it adds
    // to the strict answer are matched by meaning only.
    const all = search.run(query, pool, { nearby, extraScores: extra, extraFloor: 0, extraStandOut: -1e9 });
    const shown = new Set();
    const strict = found.total > (Array.isArray(found.results) ? found.results.length : 0) ? search.run(query, pool, { nearby }) : found;
    for (const r of strict.results || []) {
      shown.add(r.id);
      for (const m of r.more || []) shown.add(m.id);
    }
    const byId = new Map(pool.map((e) => [e && e.id, e]));
    const titles = new Set(),
      out = [];
    for (const r of all.results || []) {
      if (shown.has(r.id) || !extra.has(r.id)) continue;
      if (r.status === "canceled" || r.status === "postponed") continue;
      const e = byId.get(r.id);
      const title = String((e && e.title) || "").trim().toLowerCase();
      out.push({ r, s: sims.get(r.id), title });
    }
    out.sort((a, b) => b.s - a.s);
    const pick = [];
    for (const x of out) {
      if (pick.length >= MAX) break;
      if (x.title && titles.has(x.title)) continue;
      titles.add(x.title);
      pick.push(x);
    }
    return pick.map(({ r, s }) => ({
      id: r.id,
      date: r.date,
      similarity: Math.round(s * 1000) / 1000,
      stand_out: Math.round(standOut(s) * 100) / 100,
      more: r.more || [],
      nearby: !!r.nearby,
      status: r.status,
    }));
  }

  // The first pass, a little after the start.
  schedule(startDelay);
  return {
    // The events changed: a pass soon.
    changed: () => schedule(),
    closest,
    // Tests: run a pass that is waiting now, and wait for passes to end
    // (not for a retry after a failure).
    async idle() {
      for (let i = 0; i < 50; i++) {
        if (timer) {
          clearTimeout(timer);
          timer = null;
          run();
        }
        if (!running) return;
        await running;
      }
    },
    // Tests: retry now after a failure.
    retry() {
      clearTimeout(retryTimer);
      retryTimer = null;
      return run();
    },
    status: () => ({ on: true, down, model: store.model, dim: store.dim, vectors: store.items.size, waiting: !!(timer || retryTimer), running: !!running, questions: { sending, last_minute: sentAt.filter((t) => Date.now() - t < 60000).length, refused } }),
    stop() {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(retryTimer);
      timer = retryTimer = null;
    },
  };
}

module.exports = { createMeaning, checkSettings, documentText, queryText, LIMITS, DEFAULTS, MAX_TIMEOUT_MS, QUESTIONS_AT_ONCE, QUESTIONS_PER_MINUTE };
