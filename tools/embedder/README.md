# Reference embedder

A small HTTP service that turns texts into vectors, for the calendar's
optional [closest in meaning](../../docs/meaning.md). It is not part of the
calendar and has its own requirements; the calendar only needs its address.
Any service that keeps [the contract](../../docs/meaning.md#the-embedder-contract)
can take its place.

It serves any ONNX sentence-embedding model whose inputs are `input_ids` and
`attention_mask` (and `token_type_ids`, filled with zeros, when the model has
it), with a `tokenizer.json`. Its output is the model's `sentence_embedding`
when it has one; otherwise its first output, averaged over the tokens when it
gives one vector per token. Vectors are returned as unit vectors.

## Run it

Python 3.10 or newer.

```sh
python3 -m venv /srv/embedder-venv
/srv/embedder-venv/bin/pip install -r tools/embedder/requirements.txt
/srv/embedder-venv/bin/python tools/embedder/embedder.py --model /srv/models/MODEL/onnx/model.onnx
```

It listens on `127.0.0.1:8781` (this machine only) and prints one line when
it is ready. Then, in the calendar's `config/site.json`:

```json
"meaning": { "embedder": "http://127.0.0.1:8781/embed" }
```

### EmbeddingGemma

[EmbeddingGemma](https://ai.google.dev/gemma/docs/embeddinggemma) (300M
parameters, 768 numbers per vector) has an ONNX export with a 4-bit file,
`onnx/model_q4.onnx` (about 200 MB with its data file). Its prompts are a
prefix for questions and a title-and-text form for documents:

```sh
python3 tools/embedder/embedder.py \
  --model /srv/models/embeddinggemma/onnx/model_q4.onnx \
  --tokenizer /srv/models/embeddinggemma/tokenizer.json \
  --query-prefix "task: search result | query: " \
  --document-template "title: {title} | text: {text}" \
  --name embeddinggemma-300m-q4
```

Check its license before you use it. Models trained for shorter vectors (it
is one: 512, 256 or 128) can be cut with `--dim 256`: less memory in the
calendar, a little less quality.

## Settings

| Option | Default | Meaning |
|---|---|---|
| `--model` | required | The ONNX file. |
| `--tokenizer` | `tokenizer.json` beside the model or one folder up | The tokenizer. |
| `--host`, `--port` | `127.0.0.1`, `8781` | Where it listens. Keep it on this machine: the texts are visitors' questions. |
| `--query-prefix` | none | Put before every question (a retrieval model's query prompt). |
| `--document-template` | `{all}` | How an event is written for the model: `{title}` (the first line the calendar sends), `{text}` (the rest: the description, or the title again when there is none) and `{all}` (all of it). |
| `--max-tokens` | `256` | Longer texts are cut. More is slower. |
| `--batch` | `4` | Texts run through the model at once. A question waiting goes before the next batch of events, so it never waits for more than one batch. |
| `--threads` | `2` | CPU threads for the model. |
| `--output` | `sentence_embedding`, else the first | The model output to use. |
| `--dim` | all | Keep the first numbers only (for models trained for it), then normalize. |
| `--name` | the model's folder and file | The `model` in answers. The calendar computes every event again when it changes. |

`GET /` answers `{"ok": true, "model": ..., "dim": ...}`. With
`EMBEDDER_VERBOSE=1` it prints one line per request: the kind, how many
texts, how long. It never prints or keeps the texts.

A request may hold at most 64 texts of at most 4,000 characters each, and
2 MB in all; the calendar sends far less. A body that is not such a request,
for any reason (not JSON, nested too deep, ...), gets 400. The model runs
one batch at a time; at most 8 requests wait for it or use it, and one more
gets 503 (with `Retry-After: 1`) at once instead of waiting. A request that
does not send its line, headers and body within 10 seconds is dropped. The
calendar itself sends at most 2 questions at once and 30 a minute, and one
request of events at a time.

## What it costs

With EmbeddingGemma's 4-bit file on a phone-class ARM CPU (4 threads): about
480 MB of memory once loaded (about 610 MB at its peak while working), 8
seconds to load, about 9 events per second, about 45 ms per question
(measured from the calendar's side, over HTTP, with the calendar's batches
of 8 and texts of about 225 characters on average).

## As a service

A systemd unit, beside the calendar's:

```ini
[Unit]
Description=Embedder for the community calendar
After=network.target

[Service]
User=calendar
ExecStart=/srv/embedder-venv/bin/python /srv/community-calendar/tools/embedder/embedder.py --model /srv/models/embeddinggemma/onnx/model_q4.onnx --query-prefix "task: search result | query: " --document-template "title: {title} | text: {text}"
Restart=on-failure
MemoryMax=1G

[Install]
WantedBy=multi-user.target
```

## Tests

Tests that need no model (settings, the contract, how texts are written, the
HTTP side with a stand-in model):

```sh
python3 -m unittest discover -s tools/embedder
```
