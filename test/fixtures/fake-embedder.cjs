"use strict";
// A fake embedder for the tests of closest in meaning (docs/meaning.md): the
// contract, on 127.0.0.1, with vectors made up so that chosen events are near
// chosen questions.
//
// A vector has DIM numbers. The first ones are "concepts": a text gets one
// unit on a concept's place for each of its words that the concept has
// ("karioke" and "sing" are both SING). The rest is noise made from a hash of
// the whole text, so unrelated texts are near nothing in particular but not
// all alike. Same text, same vector.
const http = require("node:http");
const crypto = require("node:crypto");

const CONCEPTS = [
  ["karioke", "karaoke", "sing", "singalong", "carols"],
  ["pilates", "qigong", "tai", "chi", "stretch", "stretching", "breathe", "limber"],
  ["gadget", "gadgets", "screens", "touchscreen"],
  ["snowshoeing", "snowy", "frosty", "mittens"],
];
const DIM = 32;
const NOISE = 0.25;

function vector(text, dim = DIM) {
  const v = new Array(dim).fill(0);
  const words = String(text).toLowerCase().match(/[a-z]+/g) || [];
  CONCEPTS.forEach((list, i) => {
    for (const w of words) if (list.includes(w)) v[i] += 1;
  });
  const h = crypto.createHash("sha256").update(String(text)).digest();
  for (let i = CONCEPTS.length; i < dim; i++) v[i] = NOISE * ((h[i % h.length] ^ ((i * 37) & 255)) / 127.5 - 1);
  return v;
}

// start({ dim }) -> { url, port, mode, requests, close() }. mode (change it
// any time): "ok"; "down" (the connection is cut); "500"; "slow" (answers
// after slowMs); "dim" (vectors of another length, dim2); "mixed" (vectors
// of two lengths in one answer); "garbage" (not JSON); "count" (one vector
// too few); "nan" (a number that is not); "strings" (numbers as strings);
// "model" (another model name). queryMode, when set, is used for questions
// instead (documents keep mode). requests: every request's { kind, texts }.
// serialMs, when set: one model, one request at a time in arrival order,
// serialMs per text (as a real embedder on a small server). inflight and
// maxInflight: requests taken and not yet answered, by kind and in all.
async function start(options = {}) {
  const state = {
    mode: "ok",
    queryMode: null,
    slowMs: 3000,
    dim: options.dim || DIM,
    dim2: options.dim2 || 24,
    model: options.model || "fake-embedder-1",
    requests: [],
    serialMs: 0,
    inflight: { query: 0, document: 0, all: 0 },
    maxInflight: { query: 0, document: 0, all: 0 },
  };
  // The one model of serialMs: requests wait their turn.
  const line = [];
  let busy = false;
  const pump = () => {
    if (busy || !line.length) return;
    const next = line.shift();
    if (next.gone) return pump();
    busy = true;
    setTimeout(() => {
      busy = false;
      next.run();
      pump();
    }, state.serialMs * Math.max(1, next.n));
  };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      let body = null;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        body = null;
      }
      const kind = body && body.kind;
      const texts = body && Array.isArray(body.texts) ? body.texts : [];
      state.requests.push({ kind, texts, method: req.method, type: req.headers["content-type"] });
      const k = kind === "query" ? "query" : "document";
      state.inflight[k]++;
      state.inflight.all++;
      state.maxInflight[k] = Math.max(state.maxInflight[k], state.inflight[k]);
      state.maxInflight.all = Math.max(state.maxInflight.all, state.inflight.all);
      res.on("close", () => {
        state.inflight[k]--;
        state.inflight.all--;
      });
      const mode = kind === "query" && state.queryMode ? state.queryMode : state.mode;
      if (mode === "down") return req.socket.destroy();
      if (mode === "500") {
        res.writeHead(500, { "Content-Type": "application/json" });
        return res.end('{"error":"broken"}');
      }
      const send = (value, raw) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(raw ?? JSON.stringify(value));
      };
      const vectors = texts.map((t) => vector(t, mode === "dim" ? state.dim2 : state.dim));
      const answer = () => {
        if (mode === "garbage") return send(null, "<html>not json</html>");
        if (mode === "count") return send({ vectors: vectors.slice(1), model: state.model });
        if (mode === "nan") return send(null, JSON.stringify({ vectors, model: state.model }).replace(/^(\{"vectors":\[\[)[^,]+/, "$1NaN"));
        if (mode === "strings") return send({ vectors: vectors.map((v) => v.map(String)), model: state.model });
        if (mode === "mixed") return send({ vectors: vectors.map((v, i) => (i % 2 ? v.slice(1) : v)), model: state.model });
        if (mode === "model") return send({ vectors, model: state.model + "-other" });
        send({ vectors, model: state.model });
      };
      if (mode === "slow") {
        const t = setTimeout(answer, state.slowMs);
        res.on("close", () => clearTimeout(t));
      } else if (state.serialMs) {
        const job = { n: texts.length, run: answer, gone: false };
        res.on("close", () => (job.gone = true));
        line.push(job);
        pump();
      } else answer();
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const port = server.address().port;
  return Object.assign(state, {
    url: `http://127.0.0.1:${port}/embed`,
    port,
    documents: () => state.requests.filter((r) => r.kind === "document").flatMap((r) => r.texts),
    queries: () => state.requests.filter((r) => r.kind === "query").flatMap((r) => r.texts),
    close: () =>
      new Promise((done) => {
        server.closeAllConnections?.();
        server.close(() => done());
      }),
  });
}

module.exports = { start, vector, CONCEPTS, DIM };
