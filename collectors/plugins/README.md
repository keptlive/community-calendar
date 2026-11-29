# Your own parsers

Put a `.py` file here and the collector loads it. A file registers one or
more adapters with `@adapter("type_name")`; sources in `config/sources.json`
then use that name as their `"type"`.

Start from `examples/plugin/weekly_listing.py` and follow
[docs/writing-a-parser.md](../../docs/writing-a-parser.md).

Files in this folder are ignored by git (except this note), so parsers for
your own town stay with your deployment. To share one, see the last section
of the guide.
