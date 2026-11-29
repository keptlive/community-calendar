"use strict";
// Warnings for a saved plan: overlaps, missing times, tight changes of place.
// Loaded by the page and by the tests.
(function (root) {
  function wall(event, end = false) {
    const time = end ? event.end_time : event.time;
    if (!time || event.all_day) return null;
    const date = end ? event.end_date || event.date : event.date;
    return Date.parse(date + "T" + time + ":00Z");
  }
  function warnings(events, index) {
    const event = events[index];
    if (event.status !== "scheduled") return [];
    const start = wall(event),
      end = wall(event, true),
      out = [];
    for (const previous of events.slice(0, index)) {
      if (previous.status !== "scheduled") continue;
      const a = wall(previous),
        b = wall(previous, true);
      if (
        previous.date !== event.date &&
        (!previous.end_date || previous.end_date < event.date)
      )
        continue;
      if (start === null || a === null || b === null) {
        out.push(
          "A time or duration is missing for " +
            previous.title +
            ". Check for conflicts before planning both.",
        );
        continue;
      }
      if (start < b && (end === null || end > a))
        out.push("Overlaps with " + previous.title + ".");
    }
    if (start !== null) {
      const previous = events
        .slice(0, index)
        .filter(
          (e) =>
            e.status === "scheduled" &&
            wall(e, true) !== null &&
            wall(e, true) <= start,
        )
        .sort((a, b) => wall(b, true) - wall(a, true))[0];
      if (previous && previous.location !== event.location) {
        const gap = (start - wall(previous, true)) / 60000;
        if (gap < 30)
          out.push(
            gap +
              " minutes after " +
              previous.title +
              " at a different location. Check travel time.",
          );
      }
    }
    return [...new Set(out)];
  }
  const api = { warnings };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CalendarPlanning = api;
})(typeof globalThis === "object" ? globalThis : this);
