# Photo reader

A member photographs a flyer. The calendar reads it and fills in the event
form. The member checks the details and publishes.

Everything happens on your server. No image or text is sent to an outside
service, and nothing is published without the member's check.

## What happens to a photo

```
photo (JPEG, PNG, WebP; up to 5 MB)
  │
  ▼  OCR: Tesseract in a separate process, in memory
lines of text, each with a size and a confidence
  │
  ▼  optional: a small language model on this machine says which lines are
  │  the title, the date, the time and the place of each event
  ▼
rules read the values out of those exact lines
  │
  ▼
an editable draft, and a list of questions about anything unclear
```

- The photo is held in memory and discarded. It is never written to disk,
  logged, or published. The preview the member sees beside the form is their
  own browser's copy.
- Text read from the photo is not logged.
- The draft goes to the member's form. Publishing is a separate step with a
  checkbox: "I've checked the details".

## What it will not do

The reader is built to leave a blank rather than make something up.

- **No invented text.** The model does not write field values. It points at
  lines that OCR actually read; a line it names that is not in the source is
  discarded.
- **No invented year.** "Saturday, March 13" gives an empty date and the
  question "Confirm the event date, including the year."
- **No guessed AM or PM.** "11-1" gives no time and a question.
- **Registration and rain dates are not the event date.**
- **Grades stay grades.** "Grades K-4" is kept as text and not turned into
  ages.
- **Conflicts are reported.** Two different times for one event, a weekday
  that does not match the date, or wording like "every Tuesday" each produce
  a question for the member.
- **Instructions printed on a flyer are ignored.** The text is treated as
  content to read, never as something to do.

## Limits that protect the server

| Limit | Value |
|---|---|
| Photo size | 5 MB, at most 16 million pixels |
| At a time | one photo being read, two waiting; others are asked to retry |
| Wait in the queue | 15 seconds |
| OCR | 42 seconds, then the process and Tesseract are stopped |
| Model | 60 seconds |
| Longest possible request | about 127 seconds: give the proxy 140 |
| Text on one flyer | 120 lines or 12,000 characters |
| Per member | 15 readings a day |

## Setting it up

### OCR (needed)

```sh
sudo apt install tesseract-ocr python3-pil
```

If the Python with Pillow is not the default `python3`, set
`CALENDAR_OCR_PYTHON`.

With OCR alone the reader produces one cautious draft per photo, with the
note "Automatic event matching is unavailable. Check all draft details
carefully." It works well for a clear flyer with one event. It will not
separate two events printed on one sheet.

### The language model (optional, better)

The model finds event boundaries and picks the right lines, which matters
for busy flyers and for sheets with several events. It is a text model that
reads the OCR output; it never sees the photo.

Tested with:

| | |
|---|---|
| Model | LiquidAI LFM2.5-1.2B-Instruct, Q4_K_M quantization, about 700 MB |
| From | `LiquidAI/LFM2.5-1.2B-Instruct-GGUF` on Hugging Face, file `LFM2.5-1.2B-Instruct-Q4_K_M.gguf` |
| Revision | `8ed288026e23958ad9dfa92d53ed773a8eee7125` |
| SHA-256 | `b1b3de114215d9507409a662a501a631095a479a419584e8a2ded6304b19b4f5` |
| Served by | `llama-server` from [llama.cpp](https://github.com/ggml-org/llama.cpp) |
| License | read the model's license on its Hugging Face page before use |

Any model that `llama-server` can run and that follows a JSON schema should
work. Test it with your own flyers before relying on it.

1. Build or download `llama-server` for your machine.
2. Download the model file and check its SHA-256.
3. Put both under `/opt/community-calendar/models/` (the folder is ignored
   by git).
4. Install the service:

   ```sh
   sudo cp deploy/calendar-poster-model.service.example /etc/systemd/system/calendar-poster-model.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now calendar-poster-model
   curl -s http://127.0.0.1:8098/health
   ```

5. Tell the calendar where it is, in the calendar's service:

   ```ini
   Environment=CALENDAR_LOCAL_MODEL_URL=http://127.0.0.1:8098
   ```

The service file binds the model to `127.0.0.1`, gives it no outbound
network access, caps it at 1280 MB of memory and 180% of a CPU, and unloads
the model after two idle minutes.

**The address must be loopback HTTP.** The calendar refuses any other model
address, so a configuration mistake cannot send flyer text off the machine.

If the model is down, slow, or returns something that does not match the
source text, the reader falls back to the OCR-only draft and says so.

### What to expect

On a small VPS with two CPU threads, a dense flyer takes 25 to 55 seconds
with the model. On a desktop it takes a few seconds. The model uses about
900 MB while loaded.

## Checking your setup

With the model running:

```sh
CALENDAR_LOCAL_MODEL_URL=http://127.0.0.1:8098 node scripts/evaluate-photo-reader.js
```

It runs ten written-out flyers (in `test/fixtures/flyers.json`) through the
reader and reports which fields came out right. The model listed above passed
all ten when the reader was built; expect the same from your setup.

Then try real flyers from your town, on the site, signed in. Look at what
the questions say. That tells you more than any score.

`npm test` checks the reader's rules without OCR or a model.

## Known limits

- English only. Handwriting, other languages, heavily cropped photos and
  very dense program sheets are not handled well.
- Decorative lettering is often misread.
- A flyer with a tear-off registration form can produce an extra draft.
- A small model can miss or mix up details. That is why the member's check
  is required and the questions are shown first.

Do not turn this into automatic publishing. The reader is a way to save
typing, not a source of truth.

## Reading a link

The same form accepts an event page's address. The server fetches the page
(public `https` only, no private addresses, 3 MB at most) and reads its
schema.org `Event` data. A page without that data is read as plain text by
the same cautious rules. No model is involved.

## Turning it off

Set `"photo_enabled": false` in the site config. The form then offers typing
only.
