# Your own search topics

Put a topic file here as `<name>.js`, where `<name>` is the topic's name
(`election-day.js` defines the topic `"election-day"`). Then name it in the
site settings, in the list of topics that are on:

```json
"search": { "topics": ["school-calendar", "school-sports", "election-day"] }
```

The server loads the topics named there from this folder, and tells the
page to load the same files, so both search with the same topics. A file
here that the list does not name is not loaded, and a site without the
list has the shipped topics only. A file named after a shipped topic
(`school-sports.js`) replaces it for a site whose list names it.

Start from `examples/search-topic/trash-pickup.js` and follow
[docs/search-topics.md](../../../docs/search-topics.md).

Files in this folder are ignored by git (except this note), so topics for
your own town stay with your deployment.
