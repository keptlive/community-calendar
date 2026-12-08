#!/usr/bin/env node
"use strict";
// Fill the data folder with made-up events for a made-up town, so the
// calendar can be tried before any real source is set up.
//
//   npm run demo                        seeds ./demo-data and starts a preview
//   node scripts/seed-demo.js [folder]  seed a folder yourself (default ./demo-data)
//
// The demo has its own folder on purpose. Never seed your real data folder:
// the sample events would show up on your real calendar.
//
// Every name and place below is invented. Dates are placed in the coming
// three weeks each time the script runs.
const fs = require("node:fs");
const path = require("node:path");

const SOURCES = {
  library: [
    "Riverton Public Library",
    "Riverton Public Library, 12 Mill Street",
  ],
  town: ["Town of Riverton", "Riverton Town Hall, 1 Main Street"],
  schools: ["Riverton School District", "Riverton School District"],
  nature: [
    "Maple Hollow Nature Center",
    "Maple Hollow Nature Center, 9 Trail Road, Maple Hollow",
  ],
  arts: ["Riverton Arts Council", "Riverton Arts Center, 20 Depot Square"],
  market: ["Riverton Farmers Market", "Depot Square, Riverton"],
};

// [days from today, start, end, source, title, extra fields]
const EVENTS = [
  [
    0,
    "10:00",
    "10:45",
    "library",
    "Story Time",
    {
      audience: "Kids",
      ages: ["Ages 2-5"],
      age_min: 2,
      age_max: 5,
      cost: "Free",
      registration: "drop-in",
      setting: "indoors",
    },
  ],
  [
    0,
    "19:00",
    "20:30",
    "town",
    "Town Board Meeting",
    {
      category: "government",
      agenda: "Budget hearing; Main Street crosswalks; parks summer schedule.",
      attendance: "In person at Town Hall or by video link.",
      setting: "indoors",
    },
  ],
  [
    1,
    "18:30",
    "20:00",
    "arts",
    "Open Studio Night",
    {
      cost: "Free",
      registration: "drop-in",
      setting: "indoors",
      welcoming: "Beginners welcome. Materials provided.",
    },
  ],
  [1, "", "", "schools", "Early Dismissal", { category: "schools" }],
  [
    2,
    "08:30",
    "13:00",
    "market",
    "Riverton Farmers Market",
    { cost: "Free", setting: "outdoors", rain_plan: "Rain or shine." },
  ],
  [
    2,
    "09:00",
    "11:00",
    "nature",
    "Morning Bird Walk",
    {
      locality: "nearby",
      cost: "Free",
      registration: "required",
      setting: "outdoors",
      welcoming: "Beginners welcome. Binoculars to borrow.",
    },
  ],
  [
    2,
    "14:00",
    "16:00",
    "library",
    "Chess Club",
    {
      audience: "Teens",
      ages: ["Teens", "Adults"],
      cost: "Free",
      registration: "drop-in",
      setting: "indoors",
      welcoming: "Come alone. All skill levels.",
    },
  ],
  [
    3,
    "11:00",
    "12:30",
    "arts",
    "Family Printmaking",
    {
      ages: ["Ages 6-12 with an adult"],
      age_min: 6,
      age_max: 12,
      cost: "$10 per family",
      registration: "required",
      setting: "indoors",
    },
  ],
  [
    3,
    "15:00",
    "17:00",
    "nature",
    "Creek Cleanup",
    {
      locality: "nearby",
      cost: "Free",
      setting: "outdoors",
      rain_plan: "Moves to the following Sunday if it rains.",
    },
  ],
  [
    4,
    "18:00",
    "19:00",
    "library",
    "Book Group: Short Stories",
    {
      audience: "Adults",
      ages: ["Adults"],
      cost: "Free",
      registration: "drop-in",
      setting: "indoors",
    },
  ],
  [
    5,
    "19:00",
    "",
    "town",
    "Planning Board",
    {
      category: "government",
      agenda: "Site plan review: 14 Dock Street.",
      setting: "indoors",
    },
  ],
  [
    6,
    "17:30",
    "18:30",
    "library",
    "Homework Help",
    {
      audience: "Kids",
      ages: ["Grades 3-8"],
      cost: "Free",
      registration: "drop-in",
      setting: "indoors",
    },
  ],
  [
    7,
    "19:30",
    "21:30",
    "arts",
    "Riverfront Jazz Evening",
    {
      location: "Riverfront Hall, 1 Dock Street",
      cost: "$15",
      registration: "required",
      setting: "indoors",
    },
  ],
  [
    8,
    "",
    "",
    "schools",
    "No School: Staff Development Day",
    { category: "schools" },
  ],
  [
    9,
    "08:30",
    "13:00",
    "market",
    "Riverton Farmers Market",
    { cost: "Free", setting: "outdoors", rain_plan: "Rain or shine." },
  ],
  [
    9,
    "10:00",
    "12:00",
    "nature",
    "Beginner Trail Run",
    {
      locality: "nearby",
      ages: ["Ages 16+"],
      age_min: 16,
      cost: "$5",
      registration: "required",
      setting: "outdoors",
      welcoming: "Beginners welcome.",
    },
  ],
  [
    9,
    "13:00",
    "15:00",
    "library",
    "Seed Swap",
    { cost: "Free", registration: "drop-in", setting: "indoors" },
  ],
  [
    10,
    "10:00",
    "16:00",
    "arts",
    "Craft Fair",
    {
      location: "Depot Square, Riverton",
      cost: "Free",
      setting: "mixed",
      rain_plan: "Indoors at the Arts Center if it rains.",
    },
  ],
  [
    12,
    "18:30",
    "20:00",
    "library",
    "Repair Cafe",
    {
      cost: "Free",
      registration: "drop-in",
      setting: "indoors",
      welcoming: "Bring one broken thing. Volunteers help you fix it.",
    },
  ],
  [
    13,
    "19:00",
    "20:30",
    "town",
    "Parks Committee",
    {
      category: "government",
      agenda: "Playground replacement options.",
      setting: "indoors",
    },
  ],
  [
    14,
    "19:00",
    "21:00",
    "arts",
    "Community Choir Open Rehearsal",
    {
      cost: "Free",
      registration: "drop-in",
      setting: "indoors",
      welcoming: "No audition. Come alone.",
    },
  ],
  [
    16,
    "08:30",
    "13:00",
    "market",
    "Riverton Farmers Market",
    { cost: "Free", setting: "outdoors", rain_plan: "Rain or shine." },
  ],
  [
    16,
    "11:00",
    "14:00",
    "nature",
    "Maple Sugaring Day",
    {
      locality: "nearby",
      ages: ["All ages"],
      cost: "$8, children free",
      registration: "opens-soon",
      setting: "outdoors",
    },
  ],
  [
    18,
    "18:00",
    "19:30",
    "library",
    "Intro to Sourdough",
    {
      audience: "Adults",
      ages: ["Adults"],
      cost: "Free",
      registration: "waitlist",
      setting: "indoors",
    },
  ],
  [
    20,
    "19:00",
    "20:30",
    "town",
    "Town Board Meeting",
    {
      category: "government",
      agenda: "Vote on the summer parks schedule.",
      setting: "indoors",
    },
  ],
];

function addDays(days) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + days);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Write fresh sample events into dir. Dates always start today.
function seed(dir) {
  const now = new Date().toISOString();
  const events = EVENTS.map(([days, time, end_time, key, title, extra], i) => ({
    id: "demo" + String(i).padStart(8, "0"),
    source: SOURCES[key][0],
    source_key: key,
    tier: 1,
    title,
    date: addDays(days),
    time,
    end_time,
    location: SOURCES[key][1],
    description:
      "Sample listing for the demo. Replace it with your own sources.",
    url: "",
    category: "events",
    locality: "local",
    tags: [],
    all_day: !time && key === "schools",
    checked_at: now,
    ...extra,
  }));
  const statuses = Object.fromEntries(
    Object.entries(SOURCES).map(([key, [name]]) => [
      key,
      {
        name,
        url: "",
        type: "manual",
        status: "ok",
        checked_at: now,
        http_statuses: [],
        enrich: false,
      },
    ]),
  );

  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    path.join(dir, "pipeline-events.json"),
    JSON.stringify(events),
    { mode: 0o600 },
  );
  fs.writeFileSync(
    path.join(dir, "pipeline-sources.json"),
    JSON.stringify(statuses),
    { mode: 0o600 },
  );
  return events.length;
}

module.exports = { seed };

if (require.main === module) {
  const dir = path.resolve(
    process.argv[2] || path.join(__dirname, "../demo-data"),
  );
  console.log(`Wrote ${seed(dir)} sample events to ${dir}`);
}
