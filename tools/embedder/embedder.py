#!/usr/bin/env python3
"""A small HTTP embedder for Community Calendar's "closest in meaning".

Not part of the calendar: a separate tool with its own requirements
(onnxruntime, tokenizers, numpy; see requirements.txt). It serves any ONNX
sentence-embedding model whose inputs are input_ids and attention_mask
(token_type_ids too, if the model has it, filled with zeros), on this
machine only by default, with the calendar's contract (docs/meaning.md):

    POST /embed  {"kind": "query" | "document", "texts": ["...", ...]}
    -> 200       {"vectors": [[...], ...], "model": "<name>"}
    -> 400       a body that is not such an object (any reason, nesting too)
    -> 503       MAX_WAITING requests already wait for the model (at once)
    GET  /       {"ok": true, "model": "<name>", "dim": <numbers per vector>}

A request that does not send its line, headers and body within
BODY_TIMEOUT seconds is dropped.

A document is the event's title, a line break, and its description; the
template (--document-template) can use {title}, {text} (the description, or
the title when there is none) and {all} (the whole text as sent). A question
gets --query-prefix in front. Vectors come back as unit vectors.

    python3 embedder.py --model /path/model.onnx [--tokenizer tokenizer.json]
        [--query-prefix "..."] [--document-template "..."] [--port 8781]

The texts are never logged. See README.md.
"""
import argparse
import json
import os
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# What a request may hold. The calendar sends far less (docs/meaning.md).
MAX_BODY = 2 * 1024 * 1024
MAX_TEXTS = 64
MAX_CHARS = 4000
KINDS = ("query", "document")
# Requests waiting for the model or using it: one more is answered 503 at
# once, instead of piling up threads that compute for callers long gone.
MAX_WAITING = 8
# Seconds a request may take to send its line, headers and body.
BODY_TIMEOUT = 10


def parse_args(argv=None):
    p = argparse.ArgumentParser(
        description="HTTP embedder for Community Calendar's closest in meaning (docs/meaning.md).")
    p.add_argument("--model", required=True, help="the ONNX file of a sentence-embedding model")
    p.add_argument("--tokenizer", default=None,
                   help="its tokenizer.json (default: next to the model file, or one folder up)")
    p.add_argument("--host", default="127.0.0.1",
                   help="address to listen on (default 127.0.0.1: this machine only)")
    p.add_argument("--port", type=int, default=8781, help="port (default 8781)")
    p.add_argument("--query-prefix", default="",
                   help='put before every question, e.g. "task: search result | query: "')
    p.add_argument("--document-template", default="{all}",
                   help='how an event is written for the model: {title}, {text}, {all} '
                        '(default "{all}"), e.g. "title: {title} | text: {text}"')
    p.add_argument("--max-tokens", type=int, default=256,
                   help="tokens per text; longer texts are cut (default 256)")
    p.add_argument("--batch", type=int, default=4,
                   help="texts the model runs at once; questions go first between batches (default 4)")
    p.add_argument("--threads", type=int, default=2, help="CPU threads for the model (default 2)")
    p.add_argument("--output", default=None,
                   help='the model output to use (default "sentence_embedding" when the model has it, '
                        'else its first output; token vectors are averaged)')
    p.add_argument("--dim", type=int, default=None,
                   help="keep only the first DIM numbers (only for models trained for it, "
                        "such as Matryoshka models); default all")
    p.add_argument("--name", default=None,
                   help="the model's name in answers (default: its folder and file name). "
                        "The calendar computes every event again when it changes.")
    a = p.parse_args(argv)
    problems = []
    if not 1 <= a.port <= 65535:
        problems.append("--port must be from 1 to 65535")
    if not 8 <= a.max_tokens <= 8192:
        problems.append("--max-tokens must be from 8 to 8192")
    if not 1 <= a.batch <= MAX_TEXTS:
        problems.append(f"--batch must be from 1 to {MAX_TEXTS}")
    if not 1 <= a.threads <= 64:
        problems.append("--threads must be from 1 to 64")
    if a.dim is not None and not 8 <= a.dim <= 4096:
        problems.append("--dim must be from 8 to 4096")
    bad = set(re.findall(r"\{([^{}]*)\}", a.document_template)) - {"title", "text", "all"}
    if bad:
        problems.append("--document-template knows {title}, {text} and {all}, not " +
                        ", ".join("{" + b + "}" for b in sorted(bad)))
    if problems:
        p.error("; ".join(problems))
    if a.tokenizer is None:
        a.tokenizer = find_tokenizer(a.model)
    if a.name is None:
        model = os.path.abspath(a.model)
        a.name = os.path.basename(os.path.dirname(model)) + "/" + os.path.basename(model)
    return a


def find_tokenizer(model_path):
    here = os.path.dirname(os.path.abspath(model_path))
    for d in (here, os.path.dirname(here)):
        f = os.path.join(d, "tokenizer.json")
        if os.path.exists(f):
            return f
    return os.path.join(here, "tokenizer.json")


def fill(template, text):
    """An event's text as the model reads it: the template with {title}
    (the first line), {text} (the rest, or the title when there is none) and
    {all}. Filled once: braces in the event's words stay as they are."""
    title, _, rest = text.partition("\n")
    title, rest = title.strip(), rest.strip()
    values = {"title": title, "text": rest or title, "all": text.strip()}
    return re.sub(r"\{(title|text|all)\}", lambda m: values[m.group(1)], template)


def model_texts(kind, texts, query_prefix, document_template):
    if kind == "query":
        return [query_prefix + t.strip() for t in texts]
    return [fill(document_template, t) for t in texts]


def check_request(raw):
    """(kind, texts) from a request body (bytes), or raises ValueError with a
    sentence for the caller."""
    try:
        body = json.loads(raw.decode("utf-8"))
    except Exception:  # not UTF-8, not JSON, nested too deep (RecursionError), ...
        raise ValueError("The body must be JSON.")
    if not isinstance(body, dict):
        raise ValueError('The body must be an object: {"kind": ..., "texts": [...]}.')
    kind = body.get("kind")
    if kind not in KINDS:
        raise ValueError('"kind" must be "query" or "document".')
    texts = body.get("texts")
    if not isinstance(texts, list) or not texts:
        raise ValueError('"texts" must be a list of one or more texts.')
    if len(texts) > MAX_TEXTS:
        raise ValueError(f'"texts" may hold at most {MAX_TEXTS} texts.')
    for t in texts:
        if not isinstance(t, str):
            raise ValueError('Every text must be a string.')
        if len(t) > MAX_CHARS:
            raise ValueError(f"A text may be at most {MAX_CHARS} characters.")
    return kind, texts


class Gate:
    """One model run at a time; a waiting question goes before documents."""

    def __init__(self):
        self.cv = threading.Condition()
        self.busy = False
        self.questions = 0

    def enter(self, question):
        with self.cv:
            if question:
                self.questions += 1
            try:
                while self.busy or (not question and self.questions):
                    self.cv.wait()
            finally:
                if question:
                    self.questions -= 1
            self.busy = True

    def leave(self):
        with self.cv:
            self.busy = False
            self.cv.notify_all()


class Model:
    """An ONNX sentence-embedding model. embed(texts) -> unit vectors (lists)."""

    def __init__(self, model_path, tokenizer_path, max_tokens=256, threads=2, output=None, dim=None):
        import numpy as np  # noqa: the tool's own requirements, loaded only here
        import onnxruntime as ort
        from tokenizers import Tokenizer

        self.np = np
        tok = Tokenizer.from_file(tokenizer_path)
        tok.enable_truncation(max_tokens)
        if tok.padding is None:
            pad = next((t for t in ("<pad>", "[PAD]", "<|pad|>", "<|endoftext|>") if tok.token_to_id(t) is not None), None)
            tok.enable_padding(pad_id=tok.token_to_id(pad) if pad else 0, pad_token=pad or "[PAD]")
        self.tok = tok
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = threads
        opts.inter_op_num_threads = 1
        opts.log_severity_level = 3
        self.sess = ort.InferenceSession(model_path, opts, providers=["CPUExecutionProvider"])
        inputs = {i.name for i in self.sess.get_inputs()}
        if not {"input_ids", "attention_mask"} <= inputs:
            raise SystemExit(f"{model_path}: the model's inputs are {sorted(inputs)}; "
                             "this tool needs input_ids and attention_mask.")
        self.types = "token_type_ids" in inputs
        names = [o.name for o in self.sess.get_outputs()]
        if output is None:
            output = "sentence_embedding" if "sentence_embedding" in names else names[0]
        if output not in names:
            raise SystemExit(f"{model_path}: no output {output!r}; it has {names}.")
        self.output = output
        self.dim_keep = dim
        self.dim = len(self.embed(["dimension check"])[0])

    def embed(self, texts):
        np = self.np
        enc = self.tok.encode_batch(list(texts))
        ids = np.array([e.ids for e in enc], dtype=np.int64)
        mask = np.array([e.attention_mask for e in enc], dtype=np.int64)
        feed = {"input_ids": ids, "attention_mask": mask}
        if self.types:
            feed["token_type_ids"] = np.zeros_like(ids)
        out = self.sess.run([self.output], feed)[0].astype(np.float32)
        if out.ndim == 3:  # token vectors: their mean over the real tokens
            m = mask[:, :, None].astype(np.float32)
            out = (out * m).sum(axis=1) / np.maximum(m.sum(axis=1), 1.0)
        if self.dim_keep:
            out = out[:, : self.dim_keep]
        norm = np.linalg.norm(out, axis=1, keepdims=True)
        out = out / np.maximum(norm, 1e-12)
        return np.round(out, 6).tolist()


class Busy(Exception):
    """MAX_WAITING requests already wait for the model."""


class Embedder:
    """The model behind the gate, with the settings applied to the texts."""

    def __init__(self, model, name, query_prefix="", document_template="{all}", batch=4,
                 max_waiting=MAX_WAITING):
        self.model, self.name = model, name
        self.query_prefix, self.document_template = query_prefix, document_template
        self.batch = batch
        self.gate = Gate()
        self.max_waiting = max_waiting
        self.lock = threading.Lock()
        self.waiting = 0

    def vectors(self, kind, texts):
        """Raises Busy, at once, when max_waiting requests already wait for
        the model or use it."""
        with self.lock:
            if self.waiting >= self.max_waiting:
                raise Busy()
            self.waiting += 1
        try:
            todo = model_texts(kind, texts, self.query_prefix, self.document_template)
            step = len(todo) if kind == "query" else self.batch
            out = []
            for i in range(0, len(todo), step):
                self.gate.enter(kind == "query")
                try:
                    out.extend(self.model.embed(todo[i:i + step]))
                finally:
                    self.gate.leave()
            return out
        finally:
            with self.lock:
                self.waiting -= 1


def make_handler(embedder, verbose=False, body_timeout=BODY_TIMEOUT):
    class Handler(BaseHTTPRequestHandler):
        server_version = "CalendarEmbedder/1.0"
        protocol_version = "HTTP/1.1"
        # Every read and write on the connection (the request line, headers,
        # body) gives up after this many seconds; the connection is closed.
        timeout = body_timeout

        def log_message(self, *args):  # never the texts; requests only with --verbose
            pass

        def send(self, status, value, headers=()):
            body = json.dumps(value, separators=(",", ":")).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            for k, v in headers:
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            self.send(200, {"ok": True, "model": embedder.name, "dim": getattr(embedder.model, "dim", None)})

        def do_POST(self):
            t0 = time.time()
            try:
                n = int(self.headers.get("Content-Length") or "-1")
            except ValueError:
                n = -1
            if n < 0:
                self.close_connection = True
                return self.send(411, {"error": "Send a Content-Length."})
            if n > MAX_BODY:
                self.close_connection = True
                return self.send(413, {"error": f"The body may be at most {MAX_BODY} bytes."})
            try:
                raw = self.rfile.read(n)
            except OSError:  # the body did not come in time (or the caller left)
                self.close_connection = True
                return
            if len(raw) < n:  # the caller closed before sending it all
                self.close_connection = True
                return
            try:
                kind, texts = check_request(raw)
            except ValueError as e:
                return self.send(400, {"error": str(e)})
            try:
                vectors = embedder.vectors(kind, texts)
            except Busy:
                return self.send(503, {"error": "Too many requests are waiting; try again shortly."},
                                 headers=[("Retry-After", "1")])
            except Exception as e:  # the model failed: say so, without the texts
                sys.stderr.write(f"embedder: the model failed ({type(e).__name__})\n")
                return self.send(500, {"error": "The model failed."})
            self.send(200, {"vectors": vectors, "model": embedder.name})
            if verbose:
                sys.stderr.write(f"embedder: {kind} x{len(texts)} in {1000 * (time.time() - t0):.0f} ms\n")

    return Handler


def serve(embedder, host, port, verbose=False, body_timeout=BODY_TIMEOUT):
    server = ThreadingHTTPServer((host, port), make_handler(embedder, verbose, body_timeout))
    server.daemon_threads = True
    return server


def main(argv=None):
    a = parse_args(argv)
    t0 = time.time()
    model = Model(a.model, a.tokenizer, a.max_tokens, a.threads, a.output, a.dim)
    embedder = Embedder(model, a.name, a.query_prefix, a.document_template, a.batch)
    server = serve(embedder, a.host, a.port, verbose=os.environ.get("EMBEDDER_VERBOSE") == "1")
    sys.stderr.write(f"embedder: {a.name}, {model.dim} numbers, loaded in {time.time() - t0:.1f} s; "
                     f"listening on http://{a.host}:{server.server_address[1]}/embed\n")
    sys.stderr.flush()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
