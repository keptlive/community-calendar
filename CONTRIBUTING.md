# Contributing

Thank you for helping. The most useful contributions:

- **A parser for a calendar platform other towns use.** Follow
  [docs/writing-a-parser.md](docs/writing-a-parser.md); the last section
  says where the code, the test and the documentation go.
- **A fix for a parser a site redesign broke.** Include a small hand-written
  fixture that shows the new markup.
- **A fetcher for another scraping service.** See `collectors/fetchers.py`:
  subclass `Fetcher`, implement `get`, add it to `FETCHERS`.
- **Bug reports** with the steps, what you expected and what happened.

## Before you open a pull request

```sh
npm test
npm run test:collectors
python3 collectors/collect.py --sources config/sources.example.json --check
```

All three must pass. They do not use the network.

## Ground rules

- **No real data.** No real event listings, saved pages from real sites,
  flyers, names, email addresses or keys. Fixtures are written by hand with
  made-up towns (the examples use "Riverton") and `.example` domains.
- **Never guess a fact.** A parser or reader that cannot find a time leaves
  it empty. See "Rules of thumb" in the parser guide.
- **Missing is not canceled.** Nothing may delete or cancel an event because
  a source stopped listing it.
- **No new services.** The calendar runs on one small server with no cloud
  account. Optional integrations (such as Firecrawl) stay optional.
- **Plain words** in anything a visitor or an operator reads: short
  sentences, common words, and say what to do next.

## Layout

| Path | Language | Notes |
|---|---|---|
| `server/`, `server.js`, `integrations/` | Node 22.12, CommonJS | One dependency (`cheerio`). Formatted with Prettier defaults. |
| `web/calendar/` | HTML, CSS, JavaScript | No build step, no framework. |
| `collectors/` | Python 3.10+ | `requests` and `python-dateutil` only. |

## Security

Please report a security problem privately through GitHub's "Report a
vulnerability" on this repository, not in a public issue.
