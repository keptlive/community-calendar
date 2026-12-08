"""Tests of the reference embedder that need no model: its settings, the
calendar's contract, how texts are written for the model, and the HTTP
side with a stand-in model.

    python3 -m unittest discover -s tools/embedder
"""
import contextlib
import io
import json
import os
import socket
import sys
import threading
import time
import unittest
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import embedder as E  # noqa: E402

GEMMA_DOC = "title: {title} | text: {text}"
GEMMA_QUERY = "task: search result | query: "


class FakeModel:
    """Stands in for Model: one vector per text, made from its length."""

    dim = 8

    def __init__(self, delay=0.0):
        self.seen = []
        self.delay = delay

    def embed(self, texts):
        self.seen.append(list(texts))
        if self.delay:
            time.sleep(self.delay)
        return [[float(len(t) % 7 + 1)] + [0.0] * 7 for t in texts]


class Settings(unittest.TestCase):
    def parse(self, *argv):
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            try:
                return E.parse_args(list(argv)), err.getvalue()
            except SystemExit as e:
                return e.code, err.getvalue()

    def test_defaults_bind_to_this_machine(self):
        a, _ = self.parse("--model", "/models/embgemma/onnx/model_q4.onnx")
        self.assertEqual(a.host, "127.0.0.1")
        self.assertEqual(a.port, 8781)
        self.assertEqual(a.query_prefix, "")
        self.assertEqual(a.document_template, "{all}")
        self.assertEqual((a.max_tokens, a.batch, a.threads, a.dim), (256, 4, 2, None))
        self.assertEqual(a.name, "onnx/model_q4.onnx")
        # No tokenizer found: the one beside the model is named.
        self.assertEqual(a.tokenizer, "/models/embgemma/onnx/tokenizer.json")

    def test_model_is_required(self):
        code, err = self.parse()
        self.assertEqual(code, 2)
        self.assertIn("--model", err)

    def test_bad_values_are_refused_with_a_reason(self):
        for argv, word in [
            (["--port", "0"], "--port"),
            (["--port", "70000"], "--port"),
            (["--max-tokens", "2"], "--max-tokens"),
            (["--batch", "0"], "--batch"),
            (["--batch", "65"], "--batch"),
            (["--threads", "0"], "--threads"),
            (["--dim", "4"], "--dim"),
            (["--document-template", "{title} {body}"], "{body}"),
        ]:
            code, err = self.parse("--model", "m.onnx", *argv)
            self.assertEqual(code, 2, argv)
            self.assertIn(word, err, argv)

    def test_settings_for_embeddinggemma(self):
        a, _ = self.parse("--model", "m.onnx", "--query-prefix", GEMMA_QUERY,
                          "--document-template", GEMMA_DOC, "--name", "embeddinggemma-q4", "--dim", "256")
        self.assertEqual((a.query_prefix, a.document_template, a.name, a.dim),
                         (GEMMA_QUERY, GEMMA_DOC, "embeddinggemma-q4", 256))


class Texts(unittest.TestCase):
    def test_a_document_is_title_and_text(self):
        doc = "Holiday Sing Night\nSing your favorite carols with friends."
        self.assertEqual(E.fill(GEMMA_DOC, doc),
                         "title: Holiday Sing Night | text: Sing your favorite carols with friends.")
        self.assertEqual(E.fill("{all}", doc), doc)

    def test_no_description_reads_the_title_twice(self):
        self.assertEqual(E.fill(GEMMA_DOC, "Qigong Workshop"), "title: Qigong Workshop | text: Qigong Workshop")

    def test_braces_in_an_event_stay_as_written(self):
        self.assertEqual(E.fill(GEMMA_DOC, "Code {text} Night\nBring {title} and {all}."),
                         "title: Code {text} Night | text: Bring {title} and {all}.")

    def test_a_question_gets_the_prefix(self):
        self.assertEqual(E.model_texts("query", ["  karioke "], GEMMA_QUERY, GEMMA_DOC),
                         [GEMMA_QUERY + "karioke"])
        self.assertEqual(E.model_texts("document", ["A\nB"], GEMMA_QUERY, GEMMA_DOC), ["title: A | text: B"])


class Contract(unittest.TestCase):
    def ok(self, value):
        return E.check_request(json.dumps(value).encode())

    def bad(self, raw):
        with self.assertRaises(ValueError) as c:
            E.check_request(raw if isinstance(raw, bytes) else json.dumps(raw).encode())
        return str(c.exception)

    def test_a_good_request(self):
        self.assertEqual(self.ok({"kind": "query", "texts": ["karioke"]}), ("query", ["karioke"]))
        self.assertEqual(self.ok({"kind": "document", "texts": ["A\nB", "C"]}), ("document", ["A\nB", "C"]))

    def test_bad_requests(self):
        self.assertIn("JSON", self.bad(b"<html>"))
        self.assertIn("JSON", self.bad(b"\xff\xfe"))
        self.assertIn("object", self.bad([1, 2]))
        self.assertIn("kind", self.bad({"texts": ["a"]}))
        self.assertIn("kind", self.bad({"kind": "passage", "texts": ["a"]}))
        self.assertIn("texts", self.bad({"kind": "query"}))
        self.assertIn("texts", self.bad({"kind": "query", "texts": []}))
        self.assertIn("texts", self.bad({"kind": "query", "texts": "a"}))
        self.assertIn("at most", self.bad({"kind": "document", "texts": ["a"] * (E.MAX_TEXTS + 1)}))
        self.assertIn("string", self.bad({"kind": "document", "texts": ["a", 3]}))
        self.assertIn("characters", self.bad({"kind": "document", "texts": ["a" * (E.MAX_CHARS + 1)]}))

    def test_a_body_nested_too_deep_is_a_bad_request(self):
        # json.loads raises RecursionError here, not a ValueError.
        self.assertIn("JSON", self.bad(b"[" * 200000 + b"]" * 200000))
        self.assertIn("JSON", self.bad(b'{"kind":' * 100000 + b"1" + b"}" * 100000))


class Gate(unittest.TestCase):
    def test_a_waiting_question_goes_before_documents(self):
        gate, order = E.Gate(), []
        gate.enter(False)  # a document batch is running
        doc = threading.Thread(target=lambda: (gate.enter(False), order.append("document"), gate.leave()))
        doc.start()
        time.sleep(0.05)
        q = threading.Thread(target=lambda: (gate.enter(True), order.append("query"), gate.leave()))
        q.start()
        time.sleep(0.05)
        gate.leave()
        doc.join(2)
        q.join(2)
        self.assertEqual(order, ["query", "document"])


class Http(unittest.TestCase):
    def setUp(self):
        self.model = FakeModel()
        self.embedder = E.Embedder(self.model, "fake/model.onnx", GEMMA_QUERY, GEMMA_DOC, batch=2)
        self.err = io.StringIO()
        self.server = E.serve(self.embedder, "127.0.0.1", 0)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}/embed"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def post(self, body, raw=None):
        data = raw if raw is not None else json.dumps(body).encode()
        req = urllib.request.Request(self.url, data=data, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            with e:
                return e.code, json.loads(e.read())

    def test_vectors_one_per_text_in_order(self):
        with contextlib.redirect_stderr(self.err):
            status, got = self.post({"kind": "document", "texts": ["A\nshort", "Qigong Workshop\nGentle movement.", "C"]})
        self.assertEqual(status, 200)
        self.assertEqual(got["model"], "fake/model.onnx")
        self.assertEqual(len(got["vectors"]), 3)
        self.assertTrue(all(len(v) == 8 for v in got["vectors"]))
        # Documents in batches of two, written with the template.
        self.assertEqual(self.model.seen, [["title: A | text: short", "title: Qigong Workshop | text: Gentle movement."],
                                           ["title: C | text: C"]])
        # Nothing about the texts is printed.
        self.assertEqual(self.err.getvalue(), "")

    def test_a_question(self):
        status, got = self.post({"kind": "query", "texts": ["karioke"]})
        self.assertEqual((status, len(got["vectors"])), (200, 1))
        self.assertEqual(self.model.seen, [[GEMMA_QUERY + "karioke"]])

    def test_bad_requests_get_a_sentence(self):
        status, got = self.post(None, raw=b"not json")
        self.assertEqual(status, 400)
        self.assertIn("JSON", got["error"])
        status, got = self.post({"kind": "query", "texts": []})
        self.assertEqual(status, 400)
        self.assertEqual(self.model.seen, [])

    def test_health(self):
        with urllib.request.urlopen(self.url.replace("/embed", "/"), timeout=5) as r:
            got = json.loads(r.read())
        self.assertEqual(got, {"ok": True, "model": "fake/model.onnx", "dim": 8})


class BlockingModel(FakeModel):
    """A model that waits until released: requests pile up behind it."""

    def __init__(self):
        super().__init__()
        self.release = threading.Event()
        self.entered = threading.Event()

    def embed(self, texts):
        self.entered.set()
        self.release.wait(10)
        return super().embed(texts)


class Limits(unittest.TestCase):
    def start(self, embedder, body_timeout=E.BODY_TIMEOUT):
        server = E.serve(embedder, "127.0.0.1", 0, body_timeout=body_timeout)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return server, f"http://127.0.0.1:{server.server_address[1]}/embed"

    def post(self, url, body=None, raw=None):
        data = raw if raw is not None else json.dumps(body).encode()
        req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, json.loads(r.read()), dict(r.headers)
        except urllib.error.HTTPError as e:
            with e:
                return e.code, json.loads(e.read()), dict(e.headers)

    def test_over_the_waiting_limit_is_503_at_once(self):
        model = BlockingModel()
        embedder = E.Embedder(model, "fake/model.onnx", max_waiting=3)
        _, url = self.start(embedder)
        self.assertEqual(E.MAX_WAITING, 8)
        answers = []
        threads = [threading.Thread(target=lambda: answers.append(self.post(url, {"kind": "query", "texts": ["karioke"]})[0]))
                   for _ in range(3)]
        for t in threads:
            t.start()
        model.entered.wait(5)
        deadline = time.time() + 5
        while embedder.waiting < 3 and time.time() < deadline:
            time.sleep(0.01)
        self.assertEqual(embedder.waiting, 3)
        # A fourth: answered at once, not queued.
        t0 = time.time()
        status, got, headers = self.post(url, {"kind": "document", "texts": ["Qigong Workshop"]})
        self.assertLess(time.time() - t0, 1.0)
        self.assertEqual(status, 503)
        self.assertEqual(headers.get("Retry-After"), "1")
        self.assertIn("waiting", got["error"])
        model.release.set()
        for t in threads:
            t.join(5)
        self.assertEqual(sorted(answers), [200, 200, 200])
        self.assertEqual(embedder.waiting, 0)
        # Room again.
        self.assertEqual(self.post(url, {"kind": "query", "texts": ["karioke"]})[0], 200)

    def test_a_body_that_never_arrives_is_dropped(self):
        _, url = self.start(E.Embedder(FakeModel(), "fake/model.onnx"), body_timeout=0.3)
        self.assertEqual(E.BODY_TIMEOUT, 10)
        port = int(url.split(":")[2].split("/")[0])
        with socket.create_connection(("127.0.0.1", port), timeout=5) as sock:
            sock.sendall(b"POST /embed HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\n"
                         b"Content-Length: 100\r\n\r\n{\"kind\": ")
            t0 = time.time()
            got = sock.recv(1024)  # the server closes the connection
            took = time.time() - t0
        self.assertEqual(got, b"")
        self.assertGreater(took, 0.2)
        self.assertLess(took, 3)
        # And serves the next one.
        self.assertEqual(self.post(url, {"kind": "query", "texts": ["karioke"]})[0], 200)

    def test_deep_json_answers_400_and_the_server_goes_on(self):
        _, url = self.start(E.Embedder(FakeModel(), "fake/model.onnx"))
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            status, got, _ = self.post(url, raw=b"[" * 500000 + b"]" * 500000)
        self.assertEqual(status, 400)
        self.assertIn("JSON", got["error"])
        self.assertEqual(err.getvalue(), "")
        self.assertEqual(self.post(url, {"kind": "query", "texts": ["karioke"]})[0], 200)


if __name__ == "__main__":
    unittest.main()
