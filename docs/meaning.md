# Closest in meaning

The search is strict on purpose: when nothing answers a question, it says so.
Often a sentence embedding (a model that turns texts into vectors, so that
texts of similar meaning are near each other) would have had a sensible
event: "karioke" (a karaoke night), "my grandma needs help learning how to
use her phone" (a technology session for older adults). Just as often it
has a near miss, found just as confidently: "pilates" gets a qigong
workshop, "snowshoeing" a winter walk. No score tells the two apart.

So a meaning match never poses as an answer. When the strict answer's main
list is empty, a site that switches this on shows, last and apart, up to
three events nearest in meaning, under a plain heading:

> Nothing matches exactly. Closest in meaning:
>
> Not answers: the events nearest in meaning to the question, for you to judge.

It is off unless a site switches it on. Off, nothing of it exists: no
setting reaches the page, no request is made, no heading is drawn, and the
API's answers have no field for it.

- [Switching it on](#switching-it-on)
- [Settings](#settings)
- [The embedder contract](#the-embedder-contract)
- [What is offered, and when](#what-is-offered-and-when)
- [How the calendar keeps the vectors](#how-the-calendar-keeps-the-vectors)
- [On a small server](#on-a-small-server)
- [Privacy](#privacy)
- [Wrapping another embedder](#wrapping-another-embedder)
- [What it does not do](#what-it-does-not-do)

## Switching it on

The embedding model is not part of the calendar, which has no
dependencies. A site that wants this runs a small HTTP embedder on its own
machine and names its address in the site settings:

```json
"meaning": { "embedder": "http://127.0.0.1:8781/embed" }
```

Any service that keeps [the contract](#the-embedder-contract) will do.
`tools/embedder/` is a reference one, in Python with its own requirements
(onnxruntime, tokenizers, numpy), for any ONNX sentence-embedding model.
With [EmbeddingGemma](https://ai.google.dev/gemma/docs/embeddinggemma)
(300M, its 4-bit ONNX export):

```sh
pip install -r tools/embedder/requirements.txt
python3 tools/embedder/embedder.py \
  --model /srv/models/embeddinggemma/onnx/model_q4.onnx \
  --query-prefix "task: search result | query: " \
  --document-template "title: {title} | text: {text}"
```

It listens on `127.0.0.1:8781` by default. See
[tools/embedder/README.md](../tools/embedder/README.md).

Restart the calendar. Within a few seconds it starts computing a vector for
each upcoming event in the background. Until that first pass is done, a
question is compared only with the events that already have a vector (the
soonest first), and nothing is offered while fewer than 20 events have one.
The pass never rebuilds the calendar's list of events or changes an answer:
a start with the block on builds that list as often as one with it off
(measured), and when the pass ends only the `closest` parts kept for a
minute are worked out again.

## Settings

In `config/site.json`, under `meaning`. Everything but `embedder` is
optional.

| Setting | Default | Meaning |
|---|---|---|
| `embedder` | none (off) | The embedder's address, `http://` or `https://`. Setting it switches the feature on. It should be on this machine or one of the site's own: visitors' questions are sent there. The server warns at start-up when it is not on this machine or a private network. Never sent to the page. |
| `stand_out` | `3` | How far an event must stand out to be offered, in standard deviations above the mean (below), from 1 to 10. Higher offers less. |
| `timeout_ms` | `2000` | How long a request with `closest=1` waits for its question's vector, from 100 to 5000; a larger value is capped at 5000, with a warning. A request for events' vectors may take twenty times as long. |
| `batch` | `8` | Events per request while vectors are computed, from 1 to 32. |

A bad value keeps its default, and the server says so when it starts
(`Site config: meaning.stand_out should be a number from 1 to 10; using
3.`). An `embedder` that is not an http or https address, or that holds a
user name or password, leaves the feature off, with a warning.

## The embedder contract

One request, `POST` to the address in `embedder`:

```
POST /embed
Content-Type: application/json

{"kind": "query", "texts": ["karioke friday"]}
{"kind": "document", "texts": ["Holiday Sing Night\nSing your favorite carols with friends.", "..."]}
```

- `kind` is `query` for a visitor's question and `document` for an event.
  Embedders that read the two differently (most retrieval models have a
  prompt or prefix for each) use it; others ignore it.
- `texts` holds 1 to `batch` texts (1 for a question). A question is at
  most 200 characters. A document is the event's title, a line break, and
  its description, white space folded, at most 2,000 characters (the title
  at most 200); an event with no description is its title alone. An
  embedder that wants the title apart takes the first line.

The answer:

```json
{"vectors": [[0.0132, -0.0871, 0.0405, ...]], "model": "embeddinggemma-300m-q4"}
```

- `vectors`: one per text, in the same order. Every vector has the same
  length, from 8 to 4096 numbers, and the same length for questions and
  documents. They need not be unit vectors: the calendar normalizes them.
- `model` (optional): a name. When it changes, or the length does, the
  calendar computes every event's vector again; with no name, the length
  is the only sign, so delete `data/meaning.json` after changing the model
  behind the same address.
- Anything else counts as the embedder being down: another status than
  200, an answer that is not JSON, a wrong number of vectors, vectors of
  different lengths or with something other than numbers, an answer over
  8 MB, a redirect, or no complete answer within the timeout. Nothing is
  offered then, and nothing else changes.

## What is offered, and when

Only when the strict answer's main list is empty: nothing at all, or only
"other possible matches" (every result in the lower tier,
[Search](search.md#using-it-from-code)), and only for a question about
something (words or a subject; a question only about dates, people or a
price has nothing for meaning to match). Then:

1. The question's vector is compared with every event's (cosine
   similarity).
2. **The stand-out.** The measure the search documents for outside scores
   (`extraStandOut` in [Search](search.md#using-it-from-code)): how many
   standard deviations an event's similarity is above the mean similarity
   of the events in the question's dates (its days and times of day). When
   those dates hold fewer than 20 events with a vector, the mean and spread
   are taken over all upcoming events with a vector instead: a handful of
   events says little about what is ordinary. An event below `stand_out`
   is never offered. The floor does not keep out every question of
   gibberish: with a real model, a string of random letters can still
   land near one event by chance (see "What it does not do"). That is
   one reason these events are shown as "not answers".
3. **What the question allows.** The strict search is run again with the
   similarities as outside scores (`extraScores`) and every event let in,
   so it applies everything else the question says: its dates, days and
   times, who it is for, a price, a setting, a registration, and what it
   leaves out ("not on saturday", "no sports"), the page's filters and the
   nearby-towns rule. The events it adds to the strict answer are the ones
   matched only by meaning; nothing the strict answer already shows is
   offered again.
4. Canceled and postponed events are left out. A repeating event is
   offered once, with its other dates (`more`), as in the answers; so is an
   event listed twice under one title.
5. At most three, the most similar first.

They are never mixed into the answers: `results`, `total`, the tiers, the
notes and the reading stay exactly as without the feature.

**The API.** `GET search` ([HTTP API](api.md#get-searchq)) gains
`closest` in that case, and only when the request asks for it with
`closest=1` (the page does). Every other request gets the answer as it is,
at once: it never waits for the embedder, and its question is never sent
there.

```json
"closest": {
  "results": [{ "id": "c41f0e2a9b10", "date": "2026-12-12", "similarity": 0.512, "stand_out": 4.21, "more": [], "nearby": false, "status": "scheduled" }],
  "events": [{ "id": "c41f0e2a9b10", "title": "Holiday Sing Night", "...": "..." }]
}
```

These are not answers: they are the events nearest in meaning, for the
reader to judge. Show them apart from the answers, under a heading that
says so. `similarity` is the cosine (comparable only within one model),
`stand_out` the number of standard deviations above the mean. `events`
holds the same events with the fields of `GET events`, in the same order.
With nothing to offer (the main list has answers, nothing stands out, the
embedder is down or still computing) the field is absent.

**The page.** It runs the search itself, in the browser. When the
question's main list is empty and the site has the feature on, it makes one
request (`GET search` with `closest=1`, the question and the page's own
filters and date) 0.7 seconds after the question last changed, only in the
main view ("Coming up"). Typing never waits for it; a new question cancels
it; a failure shows nothing. The events come last, under the heading above,
in their normal rows under their days (in month view too, as they may be in
another month), quieter than answers (dashed outline, no fill). The same
question asked again on the page is answered from the page's own copy:
events found stay in it; an answer with nothing to offer stays a minute; a
failure (another status than 200, or no connection) is not kept, so the
question is asked again on a later change of the page.

## How the calendar keeps the vectors

`server/calendar/meaning.js`, with no dependency (Node's own `fetch` and
typed arrays).

- **One vector per upcoming event** (its last day today or later), computed
  in the background after the events change (within two seconds of a
  change, and five seconds after a start), `batch` events per request,
  soonest first, with a short pause between requests. Only events whose
  title or description changed, or that are new, are sent: each vector is
  kept with a hash of the text it came from. Vectors of events that are
  gone or past are dropped.
- **Saved** in `meaning.json` in the calendar's data directory (beside
  `calendar.json`, file mode 600), at the end of each pass and every 30
  seconds during a long one, so a restart computes nothing again. It holds
  the embedder's address, the model's name and the length: another address
  starts over.
- **Never in the way.** No request waits for an event's vector. When the
  embedder fails, the pass stops and tries again after a minute, then two,
  doubling up to thirty; the server says once that the embedder is not
  answering, and once that it answers again.
- **A question's vector** is asked for once and kept for ten minutes (at
  most 500 questions). After a question fails, no question is sent for
  thirty seconds, so a dead embedder costs nothing. The same question asked
  twice at once is sent once. An answer to `GET search` with `closest` is
  kept for a minute, like the rest of the answer, while the vectors stay
  the same.
- **At most 2 questions at once, and 30 a minute**, are sent to the
  embedder, by the whole server (fixed numbers, not settings). A new
  question over either limit gets no `closest`, at once: it does not wait
  in a queue, and it is not remembered as having none, so it is sent when
  asked again within the limits. A kept vector, or the same question being
  sent already, costs nothing. The events' vectors go one request at a
  time beside them, so the embedder has at most three requests from the
  calendar at once: a burst of questions cannot hold up the events' pass
  for more than those few questions, nor the pass hold up a question for
  more than one request of events. The server says once in ten minutes
  that questions were over the limits.
- **Similarity** is computed in Node: one dot product per event.

## On a small server

Measured on a phone-class ARM CPU (8 cores, the embedder given 4 threads)
with EmbeddingGemma 300M in its 4-bit ONNX export, 768 numbers per
vector, on a calendar of about 1,500 events (1,200 upcoming):

| | |
|---|---|
| The embedder's memory | about 480 MB once loaded, about 610 MB at its peak; 8 seconds to load |
| Events' vectors | about 9 events per second (1,204 events in 130 seconds, 8 per request, about 225 characters each) |
| A question's vector | about 45 ms (median 40, at most 95), over HTTP |
| The calendar's work per question (when the main list is empty) | about 12 ms on average, at most 34: the similarities, the stand-out and the search run again with them. A pass with nothing to compute (after any change of the events) about 30 to 50 ms |
| Vectors in the calendar's memory | 3 KB per event (768 × 4 bytes): about 3.7 MB for 1,200 events |
| `meaning.json` | 4.8 MB for 1,204 events; read in about 0.15 seconds at a start |

At that pace a calendar of 1,500 upcoming events has every vector in about
three minutes; after that only new and changed events are sent. A smaller
model, fewer threads or `--dim` (for models trained for shorter vectors)
trade quality for speed and memory.

Under load (a stand-in embedder that, like a real one on a small server,
runs one request at a time, 110 ms a text): 120 different questions at once,
none with an answer, while every one of 181 events' vectors was being
computed again. The embedder never had more than 2 questions and 1 request
of events from the calendar at once. 2 of the 120 questions were sent and
got `closest`; the other 118 got none at once. The pass took 22.5 seconds
against 22.4 alone. The slowest of the 120 answers took 1.0 second, against
1.2 for the same burst with the block off (the time is the search itself).
With a faster embedder (10 ms a text) 30 were sent, the limit for a minute.

## Privacy

- A visitor's question leaves the calendar's server only for the site's
  own embedder, only when the request asks for `closest` (`closest=1`, as
  the page does) and the strict answer's main list is empty. Put
  the embedder on the same machine or one of the site's own, not a service
  run by someone else; the server warns at start-up when the address is not
  on this machine or a private network.
- No question is logged by this feature, by the calendar or by the
  reference embedder. Messages about the embedder say only what failed.
- Questions are cut to 200 characters and documents to 2,000; a request
  holds at most `batch` texts.
- The page's request is a `GET search`, with the same limit (600 per
  address per hour) as any other.
- `meaning.json` holds only vectors and hashes of public event texts.

## Wrapping another embedder

Anything that turns texts into vectors can be wrapped in the contract in a
few lines. With [sentence-transformers](https://www.sbert.net/), for
example:

```python
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from sentence_transformers import SentenceTransformer

model = SentenceTransformer("all-MiniLM-L6-v2")

class Embed(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        vectors = model.encode(body["texts"], normalize_embeddings=True).tolist()
        out = json.dumps({"vectors": vectors, "model": "all-MiniLM-L6-v2"}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    def log_message(self, *args):  # never log the texts
        pass

HTTPServer(("127.0.0.1", 8781), Embed).serve_forever()
```

A hosted service (an OpenAI-compatible `/v1/embeddings`, Ollama's
`/api/embed`, Text Embeddings Inference) needs the same small adapter: the
calendar speaks only this contract. Use a retrieval model, and its query and
document prompts when it has them.

## What it does not do

- It never answers a question: the main list, its count, its tiers and its
  notes are the strict search's alone.
- No confidence score: the stand-out says how unusual an event's
  similarity is for that question, not whether the event fits. "Pilates"
  and a qigong workshop can stand out as far as "karioke" and a karaoke
  night.
- It does not tell nonsense from a real question. Measured with
  EmbeddingGemma on a calendar of 1,200 upcoming events, about half of 70
  strings of random letters had an event at a stand-out of 3 or more (a
  quarter at 3.5, one in ten at 4), more often than real questions with no
  answer did: random text is near nothing in particular, so the spread of
  its similarities is small and one chance match stands out. A higher
  `stand_out` offers less of both.
- No meaning for questions only about dates, people or a price, and none
  outside the question's dates.
- Only the title and description are compared: not the place, organizer,
  tags or ages (the strict search reads those).
- The page asks only in its main view, "Coming up" (as a list or a month),
  not in the registration, school or newcomer views, nor in a plan.
