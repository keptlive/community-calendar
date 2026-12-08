"use strict";
// Topic tags read from an event's own words ("music", "comedy", "film"...)
// for the server. The words live in one vocabulary shared with the page,
// web/calendar/tagwords.js; this file only names it for the server code.
// The server adds an event's topics to its `tags` (see `fill` in facts.js)
// and lists them in `tags_from_description`. A site adds words, or tags of
// its own, under "tags" in config/site.json (docs/descriptions.md).

const words = require("../../web/calendar/tagwords");

// The topics an event's own words give, in the vocabulary's order.
// `vocabulary` is what compile() returns; the built-in one when left out.
function topicsOf(title, description, vocabulary) {
  const v = vocabulary || words.compile(null);
  return words.tagsOfText(title, description, v).filter((t) => v.tags.get(t).kind === "topic");
}

module.exports = {
  VOCABULARY: words.VOCABULARY,
  DESCRIPTION_READ: words.DESCRIPTION_READ,
  MAX_TAGS: words.MAX_TAGS,
  settings: words.settings,
  compile: words.compile,
  topicsOf,
};
