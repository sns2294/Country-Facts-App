// Builds data/country-of-day.json, the homepage's "Country of the day" list: the order countries come up in, each with its
// "Did you know?" fact. The facts are the Instagram generator's (scripts/instagram/data.mjs); a hand-written one in
// scripts/instagram/fact-overrides.json wins. Run it after data/countries.json, the overrides or the fact logic change:
//
//   node scripts/build-country-of-day.mjs               # rewrite the file
//   node scripts/build-country-of-day.mjs --check       # exit 1 if it is out of date
//   node scripts/build-country-of-day.mjs --csv=<path>  # also export every entry, for fact-checking
//
// The order already in the file is kept and newcomers go at the end, so a data refresh does not reshuffle the days.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ROOT, T, sovereign, funFacts, nameOf, read } from "./instagram/data.mjs";

const OUT = "data/country-of-day.json";
// Day 1 of the list, as a calendar date.
const START = "2026-12-25";

const overrides = JSON.parse(read("scripts/instagram/fact-overrides.json"));
// A country whose best automatic fact is only the population-density filler (score 40) is left out, unless it has a hand-written one.
const pool = sovereign.filter((c) => c.capital && c.population && c.flags?.svg && (overrides[c.alpha3Code] || funFacts(c)[0].score > 40));
const byCode = new Map(pool.map((c) => [c.alpha3Code, c]));

const previous = fs.existsSync(path.join(ROOT, OUT)) ? JSON.parse(read(OUT)).countries.map((e) => e.code) : [];
const kept = previous.filter((code) => byCode.has(code));
// Shuffled by a hash of the code: looks random, and is the same on every machine.
const rank = (code) => crypto.createHash("sha1").update(`country-of-day:${code}`).digest("hex");
const added = [...byCode.keys()].filter((code) => !kept.includes(code)).sort((a, b) => rank(a).localeCompare(rank(b)));

const entries = [...kept, ...added].map((code) => {
  const override = overrides[code];
  return { code, fact: override || funFacts(byCode.get(code))[0].text, ...(override ? { override: true } : {}) };
});
const text = `{"start": "${START}", "countries": [\n${entries.map((e) => JSON.stringify(e)).join(",\n")}\n]}\n`;

if (process.argv.includes("--check")) {
  if (!fs.existsSync(path.join(ROOT, OUT)) || read(OUT) !== text) {
    console.error(`${OUT} is out of date. Run: node scripts/build-country-of-day.mjs, then node scripts/stamp-version.mjs`);
    process.exit(1);
  }
  console.log(`${OUT} is up to date (${entries.length} countries).`);
} else {
  fs.writeFileSync(path.join(ROOT, OUT), text);
  console.log(`Wrote ${OUT} (${entries.length} countries).`);
}

const csvPath = (process.argv.find((a) => a.startsWith("--csv=")) || "").slice(6);
if (csvPath) {
  const cell = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const rows = entries.map((e, i) => {
    const c = byCode.get(e.code);
    return [i + 1, nameOf(c), c.capital, T.formatPopulation(c.population), e.fact, e.override ? "override" : "automatic"];
  });
  // The byte-order mark makes Excel read the accents correctly.
  fs.writeFileSync(csvPath, "\uFEFF" + [["day order", "country", "capital", "population", "fact", "fact source"], ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n");
  console.log(`Wrote ${csvPath} (${rows.length} rows).`);
}
