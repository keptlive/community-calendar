# Deployment

This page sets up the standalone server on a Linux machine behind nginx. To
run the calendar inside another application instead, see
[Host integration](host-integration.md).

## What you need

| | |
|---|---|
| Node.js 22.12 or newer | the server |
| Python 3.10 or newer | the collector |
| A domain with HTTPS | browsers require it for the camera and for calendar subscriptions |
| About 200 MB of memory | without the optional photo-reader model |
| Optional: Tesseract and Pillow | reading flyers from photos |
| Optional: about 1.3 GB more memory | the local language model for the photo reader |

A small VPS is enough.

## Install

```sh
# 1. Code
sudo git clone https://github.com/keptlive/community-calendar.git /opt/community-calendar
cd /opt/community-calendar
sudo npm ci --omit=dev

# 2. Collector
sudo python3 -m venv .venv
sudo .venv/bin/pip install -r collectors/requirements.txt

# 3. A user, a private data folder, a config folder
sudo useradd --system --home /var/lib/community-calendar --shell /usr/sbin/nologin calendar
sudo install -d -o calendar -g calendar -m 700 /var/lib/community-calendar
sudo install -d -m 755 /etc/community-calendar
sudo cp config/site.example.json    /etc/community-calendar/site.json
sudo cp config/sources.example.json /etc/community-calendar/sources.json
```

Edit `/etc/community-calendar/site.json` ([Configuration](configuration.md))
and `/etc/community-calendar/sources.json` ([Data sources](data-sources.md)).
Set `base_url` to your public address. Then check the sources and run the
collector once:

```sh
cd /opt/community-calendar
sudo -u calendar env CALENDAR_DATA_DIR=/var/lib/community-calendar \
  .venv/bin/python collectors/collect.py \
  --site /etc/community-calendar/site.json \
  --sources /etc/community-calendar/sources.json --check

sudo -u calendar env CALENDAR_DATA_DIR=/var/lib/community-calendar \
  .venv/bin/python collectors/collect.py \
  --site /etc/community-calendar/site.json \
  --sources /etc/community-calendar/sources.json --verbose
```

## Run it as a service

```sh
sudo cp deploy/community-calendar.service.example /etc/systemd/system/community-calendar.service
sudo systemctl daemon-reload
sudo systemctl enable --now community-calendar
curl -s http://127.0.0.1:4873/healthz        # {"ok":true}
journalctl -u community-calendar -n 20
```

The unit sets the data folder, both config files, the collector's Python and
`CALENDAR_TRUST_PROXY=1`. Read it before you start; the paths are at the top.

## nginx and HTTPS

```sh
sudo cp deploy/nginx.conf.example /etc/nginx/sites-available/calendar
sudo ln -s /etc/nginx/sites-available/calendar /etc/nginx/sites-enabled/
# put the limit_req_zone line from the top of that file into /etc/nginx/conf.d/
sudo certbot --nginx -d calendar.example.org
sudo nginx -t && sudo systemctl reload nginx
```

Two things in that file matter:

- `/public/calendar/extract` allows an 8 MB body and a 140-second answer.
  Reading a flyer on a small server can take that long.
- The proxy sets `X-Forwarded-For` to the visitor's address. The server uses
  it for rate limits. Do not set `CALENDAR_TRUST_PROXY=1` unless a proxy you
  control sets that header.

The server already sends a content security policy, `nosniff` and frame
protection. To keep the calendar out of search engines while you test, add
`add_header X-Robots-Tag "noindex" always;` to the server block.

When another application owns the domain, set `page_path` and pass on only
the calendar's own addresses; the last part of `deploy/nginx.conf.example`
shows them.

## Accounts

Reading needs no account. Publishing, following and corrections do. There
are two ways to give people accounts on the standalone server.

**Sign-in by email, with email and phone alerts.** Add
[Community Notify](host-integration.md#community-notify-accounts-email-and-phone-alerts):
a second small checkout, an email key, and a few lines in `site.json`.
This is the right choice for a public site.

**Invite links** are built in and need nothing else. Create an account and send the person the
link it prints:

```sh
cd /opt/community-calendar
sudo -u calendar env CALENDAR_DATA_DIR=/var/lib/community-calendar \
  CALENDAR_SITE_CONFIG=/etc/community-calendar/site.json \
  node bin/calendar-account.js add "Ana Lopez"
sudo -u calendar env CALENDAR_DATA_DIR=/var/lib/community-calendar \
  CALENDAR_SITE_CONFIG=/etc/community-calendar/site.json \
  node bin/calendar-account.js add "Sam Reyes" --admin
sudo -u calendar env CALENDAR_DATA_DIR=/var/lib/community-calendar \
  node bin/calendar-account.js list
```

A link looks like `https://calendar.example.org/calendar#signin=…`. Whoever
opens it is signed in as that person on that device, so send it privately.
(The part after `#` is never sent to the server, so it does not appear in
access logs. If someone is already signed in on the device, the page asks
before switching accounts.) `remove <token>` ends an account. Administrators approve
organizer claims and resolve corrections.

Invite links have no email and no phone notifications. Members see updates
under "Your updates" on the page.

## The collector's schedule

The server starts the collector five seconds after it starts and then every
six hours. Nothing else is needed.

To use cron instead (for a different interval, or to collect on another
machine), set `CALENDAR_COLLECT=0` in the unit and add:

```cron
17 */4 * * *  calendar  cd /opt/community-calendar && CALENDAR_DATA_DIR=/var/lib/community-calendar .venv/bin/python collectors/collect.py --site /etc/community-calendar/site.json --sources /etc/community-calendar/sources.json >> /var/log/calendar-collect.log 2>&1
```

The server picks up new results within 15 minutes.

## Photo reader (optional)

```sh
sudo apt install tesseract-ocr python3-pil
```

That is enough for a basic reading of clear, single-event flyers. For
better results with multi-event flyers, add the local language model:
[Photo reader](photo-pipeline.md).

To switch the feature off, set `"photo_enabled": false` in `site.json`.

## What to back up

Everything that cannot be rebuilt is in the data folder:

| File | Contents | If lost |
|---|---|---|
| `calendar.json` | Member events, edits, plans, preferences, change history | Gone for good |
| `accounts.json` | Invite-link accounts | Everyone needs a new link |
| `members/` | Community Notify, if you use it: accounts and the phone-notification key | Everyone signs in again, and every phone must turn notifications on again |
| `pipeline-events.json`, `pipeline-sources.json` | Collected events and source status | Rebuilt by the next collection, except events that have since left their feeds |

Also back up `/etc/community-calendar/`.

The folder is created with mode 700 and its files with 600. Keep it that
way, keep it outside any web root, and treat backups as private: the files
contain account tokens.

## One server per data folder

The calendar keeps its state in one JSON file and assumes a single writer.
Run exactly one server process against a data folder. Do not put two
instances behind a load balancer.

## Updating

```sh
cd /opt/community-calendar
sudo git pull
sudo npm ci --omit=dev
sudo .venv/bin/pip install -r collectors/requirements.txt
sudo systemctl restart community-calendar
```

Restarting loses nothing. Rate-limit counters start over.

## Checking that it works

```sh
curl -s https://calendar.example.org/public/calendar/events | head -c 300
curl -sI https://calendar.example.org/public/calendar/feed.ics | head -3
```

Then on the page: open "Source freshness & coverage" and confirm each source
says "Refreshing automatically" with a recent time.

| Symptom | Look at |
|---|---|
| The page loads but shows no events | `ls -la /var/lib/community-calendar`: is there a `pipeline-events.json`? Run the collector by hand with `--verbose`. |
| "The source could not be refreshed" on the page | `pipeline-events.json` is missing, empty or damaged. The page keeps showing the last good data. |
| Publishing fails with "Invalid request origin" | `base_url` does not match the address in the browser. |
| A source says "Refresh paused" | It was refused or returned nothing. See [source status](data-sources.md#source-status). |
| Photo reading says "unavailable" | Tesseract or Pillow is missing for the Python in `CALENDAR_OCR_PYTHON`. |
