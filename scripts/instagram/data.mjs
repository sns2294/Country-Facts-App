// Data side of the Instagram post generator: the 195 countries, their facts, quiz questions and captions.
// Everything comes from this repo (data/countries.json, the shape data, the built map and country pages); nothing is fetched.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { ALL_MAPS, MAP_REGIONS } from "../map-regions.mjs";

const require = createRequire(import.meta.url);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const T = require(path.join(ROOT, "country-text.js"));
export const all = JSON.parse(fs.readFileSync(path.join(ROOT, "data/countries.json"), "utf8"));
export const sovereign = all.filter((c) => c.sovereign);
export const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
export { ALL_MAPS, MAP_REGIONS };

export const nameOf = (c) => T.getBorderDisplayName(c.name);
export const slugify = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
export const countrySlug = (c) => slugify(nameOf(c));
export const pick = (list) => list[Math.floor(Math.random() * list.length)];
export const shuffle = (list) => list.map((x) => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);

export function findCountry(code) {
  const k = String(code || "").toUpperCase();
  const c = sovereign.find((x) => x.alpha3Code === k || x.alpha2Code === k || nameOf(x).toUpperCase() === k || x.name.toUpperCase() === k);
  if (!c) throw new Error(`No country "${code}" among the 195 (use an alpha-2 or alpha-3 code, e.g. BR or BRA)`);
  return c;
}

// ---- region names ----
// The data uses UN statistical names; captions and slides use the familiar ones. Names not listed here are used as they are.
const FRIENDLY_REGIONS = {
  "Middle Africa": "Central Africa",
  "Northern Africa": "North Africa",
  "Western Africa": "West Africa",
  "Eastern Africa": "East Africa",
  "Southern Asia": "South Asia",
  "Eastern Asia": "East Asia",
  "South-Eastern Asia": "Southeast Asia",
  "Western Asia": "the Middle East",
  "Northern America": "North America",
  Americas: "the Americas",
  Caribbean: "the Caribbean",
};
// In a sentence ("in the Middle East"), or bare for a label or hashtag ("Middle East").
export const regionName = (r, { bare = false } = {}) => {
  const n = FRIENDLY_REGIONS[r] || r;
  return bare ? n.replace(/^the /, "") : n;
};

// ---- facts ----
const ordinal = (n) => { const v = n % 100; return `${n}${["th", "st", "nd", "rd"][v >= 11 && v <= 13 ? 0 : n % 10 < 4 ? n % 10 : 0]}`; };
const N = sovereign.length;
const rankBy = (c, f, pool = sovereign) => 1 + pool.filter((x) => f(x) > f(c)).length; // 1 = the highest value
const areaOf = (x) => x.area, popOf = (x) => x.population, densityOf = (x) => x.population / x.area;
const gdpPerPerson = (x) => (x.gdp?.value && x.population ? x.gdp.value / x.population : 0);
const joinNames = (names) => (names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// Data known to be out of date, to fix in the data file later. Facts built from these fields are never picked for these countries
// (and no replacement data is written here). Burkina Faso: since its 2023 constitutional change French is a "working language" and the
// national languages are official, but data/countries.json still lists the old official languages.
export const KNOWN_STALE = {
  BFA: ["languages"],
  // Bulgaria adopted the euro on 1 January 2026; data/countries.json still lists the lev, so the currency data needs a refresh.
  BGR: ["currencies"],
};
const stale = (c, field) => KNOWN_STALE[c.alpha3Code]?.includes(field);
const num = (n) => Math.round(n).toLocaleString("en-US");
export const isMicrostate = (c) => c.area < 1000;

// Landlocked, proven from our own shape data (data/countries-50m.json): a country none of whose outline is free coast, because every
// stretch of it is shared with a neighbour. Only countries the shapes prove are listed; the Caspian states and a few whose borders are
// cut by disputed areas are left out rather than guessed.
const landlocked = (() => {
  const topo = JSON.parse(fs.readFileSync(path.join(ROOT, "data/countries-50m.json"), "utf8"));
  const geoms = topo.objects.countries.geometries;
  const flat = (a) => (Array.isArray(a) ? a.flatMap(flat) : [a]);
  const arcs = geoms.map((g) => [...new Set(flat(g.arcs).map((i) => (i < 0 ? ~i : i)))]);
  const users = new Map();
  arcs.forEach((set) => set.forEach((i) => users.set(i, (users.get(i) || 0) + 1)));
  const byNumeric = new Map(all.map((c) => [c.numericCode, c]));
  const out = new Set();
  geoms.forEach((g, i) => {
    const c = byNumeric.get(String(g.id).padStart(3, "0"));
    if (c?.sovereign && arcs[i].every((a) => users.get(a) >= 2)) out.add(c.alpha3Code);
  });
  // The shapes cannot prove these, so they are added by hand. Laos, Afghanistan, Bhutan, Mongolia, Nepal and Tajikistan: a stretch of their
  // border with China or India is not shared with the neighbour's outline in the 50m data, but they have no coast at all. Kazakhstan,
  // Azerbaijan and Turkmenistan: they have a Caspian shore, but the Caspian has no outlet to the ocean and they are standardly classed as
  // landlocked (Kazakhstan is the largest landlocked country).
  for (const code of ["LAO", "AFG", "BTN", "MNG", "NPL", "TJK", "KAZ", "AZE", "TKM"]) out.add(code);
  return out;
})();
// A landlocked country with a single neighbour lies wholly inside it (Vatican City and San Marino in Italy, Lesotho in South Africa).
const surroundedBy = (c) => (landlocked.has(c.alpha3Code) && c.borders?.length === 1 ? sovereign.find((x) => x.alpha3Code === c.borders[0]) : null);
const neighbourCodes = (c) => [...new Set((c.borders || []).map((code) => all.find((x) => x.alpha3Code === code)).filter(Boolean).map((x) => (x.sovereign ? x.alpha3Code : x.parent?.of)).filter((code) => code && code !== c.alpha3Code))];

// Candidate "did you know" facts with a score for how striking each is. Every one is derived from data/countries.json or the shape data.
export function funFacts(c) {
  const name = T.sentenceName(c);
  const out = [];
  const add = (score, text) => out.push({ score, text });

  const inside = sovereign.filter((x) => surroundedBy(x)?.alpha3Code === c.alpha3Code);
  if (inside.length) add(100, `${name} completely surrounds ${inside.length === 1 ? "another country" : `${inside.length} other countries`}: ${joinNames(inside.map(nameOf))}.`);
  const host = surroundedBy(c);
  if (host) add(98, `${name} lies completely inside ${T.nameWithThe(host)}, its only neighbour.`);

  const stats = [
    [popOf, "most populous country in the world", "least populous country in the world"],
    [areaOf, "largest country in the world by area", "smallest country in the world by area"],
  ];
  for (const [f, top, bottom] of stats) {
    const r = rankBy(c, f), low = N + 1 - r;
    if (r <= 3) add(95 - r, r === 1 ? `The ${top}.` : `The ${ordinal(r)} ${top}.`);
    else if (r <= 10) add(75, `The ${ordinal(r)} ${top}.`);
    if (low <= 3) add(95 - low, low === 1 ? `The ${bottom}.` : `The ${ordinal(low)} ${bottom}.`);
    else if (low <= 10) add(75, `The ${ordinal(low)} ${bottom}.`);
  }
  const dens = rankBy(c, densityOf);
  if (dens <= 8) add(72, `${dens === 1 ? "The most" : `The ${ordinal(dens)} most`} densely populated country in the world, with about ${num(densityOf(c))} people per km².`);
  if (N + 1 - dens <= 8) add(72, `One of the emptiest countries in the world, with about ${num(densityOf(c))} ${densityOf(c) < 2 ? "person" : "people"} per km².`);

  const nb = neighbourCodes(c).length;
  if (nb >= 8) {
    const more = sovereign.filter((x) => neighbourCodes(x).length > nb).length;
    add(70 + Math.min(nb, 14), `${name} borders ${nb} other countries${more ? `, and only ${more} ${more === 1 ? "country has" : "countries have"} more` : ", more than any other country"}.`);
  }
  if (landlocked.has(c.alpha3Code) && !host && rankBy(c, areaOf, sovereign.filter((x) => landlocked.has(x.alpha3Code))) === 1) add(82, `The largest landlocked country in the world, by area.`);
  // Scored 82, not just above the 75 of the plain population-rank fact: the picker chooses at random among facts within 6 of the best, so
  // this must clear it by more than that for the landlocked fact to be the one used.
  if (landlocked.has(c.alpha3Code) && !host && rankBy(c, popOf, sovereign.filter((x) => landlocked.has(x.alpha3Code))) === 1) add(82, `The most populous landlocked country in the world.`);
  // "Landlocked" already means no coast, so the wording never adds "no coast on the sea".
  if (landlocked.has(c.alpha3Code) && !host) add(66, nb >= 1 ? `${name} is landlocked, sharing borders with ${plural(nb, "other country", "other countries")}.` : `${name} is landlocked.`);

  for (const [scope, key] of [["subregion", c.subregion], ["region", c.region]]) {
    const group = key ? sovereign.filter((x) => x[scope] === key) : [];
    if (group.length < 4) continue;
    const bonus = scope === "subregion" ? 4 : 0;
    const big = rankBy(c, areaOf, group), small = group.length + 1 - big;
    if (big === 1) add(62 + bonus, `The largest country in ${regionName(key)} by area.`);
    if (small === 1) add(62 + bonus, `The smallest country in ${regionName(key)} by area.`);
    if (rankBy(c, popOf, group) === 1 && big !== 1) add(58 + bonus, `The most populous country in ${regionName(key)}.`);
    if (group.length + 1 - rankBy(c, popOf, group) === 1 && small !== 1) add(58 + bonus, `The least populous country in ${regionName(key)}.`);
  }

  // Mid-tier facts, so a country with no extreme still gets something better than a density figure.
  if (c.subregion) {
    const group = sovereign.filter((x) => x.subregion === c.subregion);
    if (group.length >= 6) {
      const popRank = rankBy(c, popOf, group), areaRank = rankBy(c, areaOf, group);
      if (popRank >= 2 && popRank <= 3) add(54, `The ${ordinal(popRank)} most populous of the ${group.length} countries in ${regionName(c.subregion)}.`);
      if (areaRank >= 2 && areaRank <= 3) add(53, `The ${ordinal(areaRank)} largest of the ${group.length} countries in ${regionName(c.subregion)}, by area.`);
    }
  }
  // No religion or ethnic-group percentages: dull and touchy, so they are never used as "did you know" facts.
  // Further down the world rankings, still worth saying.
  for (const [f, top, bottom] of [[popOf, "most populous country in the world", "least populous country in the world"], [areaOf, "largest country in the world by area", "smallest country in the world by area"]]) {
    const r = rankBy(c, f), low = N + 1 - r;
    if (r > 10 && r <= 25) add(56, `The ${ordinal(r)} ${top}.`);
    if (low > 10 && low <= 25) add(56, `The ${ordinal(low)} ${bottom}.`);
  }
  const worldDensity = sovereign.reduce((s, x) => s + x.population, 0) / sovereign.reduce((s, x) => s + x.area, 0);
  if (densityOf(c) >= 2.5 * worldDensity) add(50, `${name} is ${(densityOf(c) / worldDensity).toFixed(1)} times as crowded as the world average, with about ${num(densityOf(c))} people per km².`);
  if (densityOf(c) <= 0.4 * worldDensity) add(50, `${name} is far emptier than the world average: about ${num(densityOf(c))} people per km², against ${num(worldDensity)} worldwide.`);
  const worldEconomy = c.gdp?.value ? rankBy(c, (x) => x.gdp?.value || 0) : null;
  if (worldEconomy && worldEconomy > 5 && worldEconomy <= 25) add(55, `The ${ordinal(worldEconomy)} largest economy in the world (GDP, ${c.gdp.year}).`);
  // No "official languages" facts: the language data lists commonly used languages, not legally official ones, and several are wrong.
  // (KNOWN_STALE stays for future facts built from fields known to be out of date.)
  const neighbours = neighbourCodes(c).length;
  if (neighbours >= 5 && neighbours < 8) add(52, `${name} borders ${neighbours} other countries.`);
  const rich = c.gdp?.value ? rankBy(c, gdpPerPerson) : null;
  if (rich && rich <= 8) add(68, `One of the 8 richest countries per person, with a GDP of about $${num(gdpPerPerson(c))} each (${c.gdp.year}).`);
  const economy = c.gdp?.value ? rankBy(c, (x) => x.gdp?.value || 0) : null;
  if (economy && economy <= 5) add(68, `${economy === 1 ? "The largest" : `The ${ordinal(economy)} largest`} economy in the world (GDP, ${c.gdp.year}).`);

  const code = !stale(c, "currencies") && c.currencies?.length === 1 ? c.currencies[0].code : null;
  const sharing = code ? sovereign.filter((x) => x.currencies?.some((k) => k.code === code)).length : 0;
  // The euro area grows as countries join, so the euro is stated without a count; other shared currencies keep theirs.
  if (code === "EUR") add(45, `${name} uses the euro.`);
  else if (sharing >= 5) add(58, `${name} shares its currency, the ${c.currencies[0].name}, with ${plural(sharing - 1, "other country", "other countries")}.`);
  // No government-type facts: the data's labels are uneven ("Republic of Cyprus - presidential republic") and some are touchy.
  if (nb === 0 && !host) add(50, `${name} has no land borders.`);

  if (!out.length || Math.max(...out.map((o) => o.score)) < 55) add(40, `About ${num(densityOf(c))} ${densityOf(c) < 2 ? "person lives" : "people live"} on each square kilometre of ${name}.`);
  return out.sort((x, y) => y.score - x.score);
}
// The most striking fact, picked at random among near-equals so repeat posts differ. The capital is never used: there is always something else.
// Countries whose best fact is only the population-density filler (score 40) are left out of the "country of the day" rotation; they
// still appear in quizzes and maps, and `make.mjs country <code>` still makes a post for any of them.
export const countryOfDayPool = sovereign.filter((c) => funFacts(c)[0].score > 40);
// Hand-written facts (fact-overrides.json, keyed by alpha-3 code) win over the automatic pick. Checked on load so a typo cannot slip through.
const OVERRIDE_MAX = 140; // longer than this no longer fits the facts slide's last row
const factOverrides = Object.fromEntries(Object.entries(JSON.parse(read("scripts/instagram/fact-overrides.json"))).filter(([k]) => !k.startsWith("_")));
for (const [code, text] of Object.entries(factOverrides)) {
  const c = all.find((x) => x.alpha3Code === code);
  if (!c) throw new Error(`fact-overrides.json: no country with code "${code}"`);
  if (typeof text !== "string" || !text.trim() || text.length > OVERRIDE_MAX) throw new Error(`fact-overrides.json: the fact for ${code} must be a string of 1-${OVERRIDE_MAX} characters`);
  const names = [nameOf(c), c.capital, c.demonym].filter(Boolean);
  if (!names.some((n) => text.toLowerCase().includes(n.toLowerCase()))) throw new Error(`fact-overrides.json: the fact for ${code} must name ${nameOf(c)}, its capital or its people, so the caption hook reads on its own`);
}
export function funFact(c) {
  if (factOverrides[c.alpha3Code]) return factOverrides[c.alpha3Code];
  const facts = funFacts(c);
  return pick(facts.filter((f) => f.score >= facts[0].score - 6)).text;
}

// The fact as a caption hook that names the country, so it reads on its own outside the image. Facts that already name it pass through;
// fragments ("The 5th largest country...", "One of the emptiest...") become "Brazil is the 5th largest country...". The slide keeps the fragment.
export function hookLine(c, fact) {
  if (fact.toLowerCase().includes(nameOf(c).toLowerCase())) return fact;
  const name = T.sentenceName(c);
  if (/^(The|One of) /.test(fact)) return `${name} is ${fact[0].toLowerCase()}${fact.slice(1)}`;
  return fact;
}

export function languagesText(c) {
  const names = (c.languages || []).map((l) => l.name.replace(/\s*\([^)]*\)\s*/g, " ").trim()).filter(Boolean);
  if (!names.length) return "N/A";
  return names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ");
}

// The five rows of the facts slide. Pass the fact already chosen so the slide and the caption use the very same sentence.
export function factRows(c, fact = funFact(c)) {
  return [
    ["Capital", c.capital || "N/A"],
    ["Population", `${T.formatPopulation(c.population)}${c.populationYear ? ` (${c.populationYear})` : ""}`],
    ["Languages", languagesText(c)],
    ["Area", T.formatArea(c.area)],
    ["Did you know?", fact],
  ];
}

// The country's flag as an emoji (two regional-indicator letters). Used in captions only; no emoji are ever drawn into an image.
export const flagEmoji = (c) => String.fromCodePoint(...[...c.alpha2Code.toUpperCase()].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));

// ---- maps ----
export function regionalMapFor(c) {
  for (const { id } of MAP_REGIONS) if (read(`maps/${id}/index.html`).includes(`data-code="${c.alpha3Code}"`)) return id;
  return null;
}
// `outline: false` drops the white box on a regional map that marks where its inset (the Levant) comes from; it only means something beside the inset.
export function mapSvg(id, { outline = true } = {}) {
  const m = read(`maps/${id}/index.html`).match(/<svg class="map-svg"[\s\S]*?<\/svg>\s*<\/button>/);
  if (!m) throw new Error(`No map found in maps/${id}/index.html`);
  // Straight apostrophes in the labels (Côte d'Ivoire) become typographic ones; only text between tags is touched.
  const svg = outline ? m[0] : m[0].replace(/<path class="inset-outline"[^>]*\/>/, "");
  return svg.replace(/\s*<\/button>$/, "").replace(/>([^<>]*)</g, (all, t) => (t.includes("'") ? `>${t.replace(/'/g, "’")}<` : all));
}
// The country page's locator map: the country (and any disputed area beside it) framed on its own, with the neighbours and sea left out.
export function locatorSvg(c, { silhouette = false } = {}) {
  const html = read(`country/${countrySlug(c)}/index.html`);
  // The locator holds a nested inset <svg>, so cut from its opening tag to the inset's closing tag (or its own end when there is no inset).
  const open = html.indexOf('<svg class="country-map"');
  const inset = html.indexOf('<svg class="map-inset"', open);
  const outerClose = inset >= 0 && inset < html.indexOf("</svg>", open) ? html.indexOf("</svg>", html.indexOf("</svg>", inset) + 6) : html.indexOf("</svg>", open);
  let svg = html.slice(open, outerClose + 6);
  if (silhouette) svg = svg.replace(/<svg class="map-inset"[\s\S]*?<\/svg>/, "").replace(/<rect[^>]*class="map-sea"[^>]*\/>/, "").replace(/<path class="map-land"[^>]*\/>/, "").replace(/<rect[^>]*class="map-inset-frame"[^>]*\/>/, "");
  return svg;
}
export const hasRing = (c) => /map-ring/.test(locatorSvg(c));

// ---- quiz ----
// Wrong options are plausible: the same subregion first, then the region, then the world; the closest in size (area) first; and never a
// microstate (under 1,000 km²: Vatican City, Monaco, San Marino...) unless the right answer is one too.
export function distractors(c, getter, n = 3, pool = sovereign, exclude = []) {
  pool = pool.filter((x) => !exclude.includes(x.alpha3Code)); // countries featured elsewhere in the same day's posts are never wrong options
  const right = getter(c);
  const micro = isMicrostate(c);
  const ok = (x) => x !== c && getter(x) && getter(x) !== right && (micro || !isMicrostate(x));
  const gap = (x) => Math.abs(Math.log(x.area) - Math.log(c.area));
  const near = (x) => x.subregion === c.subregion, same = (x) => x.region === c.region;
  // A microstate's options are other microstates first (nearby, then anywhere); everything else comes from the same part of the world.
  const tiers = micro
    ? [pool.filter((x) => ok(x) && isMicrostate(x) && near(x)), pool.filter((x) => ok(x) && isMicrostate(x) && same(x)), pool.filter((x) => ok(x) && isMicrostate(x)), pool.filter((x) => ok(x) && same(x)), pool.filter(ok)]
    : [pool.filter((x) => ok(x) && near(x)), pool.filter((x) => ok(x) && same(x)), pool.filter(ok)];
  const out = [];
  for (const tier of tiers) {
    // Choose among the closest in size, in random order, so the same country does not always get the same options.
    const closest = tier.sort((x, y) => gap(x) - gap(y)).slice(0, Math.max(n + 2, 5));
    for (const x of shuffle(closest)) if (out.length < n && !out.some((o) => getter(o) === getter(x))) out.push(x);
    if (out.length >= n) break;
  }
  return out;
}
export function quizPool(type) {
  if (type === "capital") return sovereign.filter((c) => c.capital && !/[,/]/.test(c.capital));
  if (type === "outline") return sovereign.filter((c) => c.area >= 3000 && fs.existsSync(path.join(ROOT, "country", countrySlug(c), "index.html")) && !hasRing(c));
  return sovereign;
}
export function buildQuiz(type, c, exclude = []) {
  const getter = type === "capital" ? (x) => x.capital : nameOf;
  const wrong = distractors(c, getter, 3, sovereign, exclude);
  const options = shuffle([c, ...wrong]);
  return { type, country: c, options: options.map(getter), answerIndex: options.indexOf(c), letters: ["A", "B", "C", "D"] };
}

// ---- hashtags ----
// Instagram allows 5 hashtags: the two brand tags first, then up to 3 specific ones. Each is built from words (letters and digits only, one
// capital per word) and checked, so a typo or a stray character cannot get through.
const tag = (s) => "#" + slugify(s.replace(/^the /i, "")).split("-").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join("");
export function hashtags(specific = []) {
  const out = [];
  for (const t of ["#Geography", "#CountryFacts", ...specific.map((s) => (s.startsWith("#") ? s : tag(s)))]) {
    if (!/^#[A-Za-z0-9]{3,40}$/.test(t)) throw new Error(`Bad hashtag "${t}"`);
    if (!out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out.slice(0, 5).join(" ");
}

// ---- detail maps ----
// The countries with a country/<slug>/details/ page, each with the title of its political map and a hook that uses only what the page's
// own density caption says (re-read the page before changing one). `spot` is an optional second sentence, placed after the flag.
export const DETAIL_COUNTRIES = [
  { slug: "germany", unit: "states", code: "DEU", political: "States and capitals", tag: "Germany", hook: "About 83.5 million people live in Germany", spot: "Spot the dark clusters: the Ruhr around Essen and Dortmund, plus Berlin, Hamburg, Munich and Frankfurt." },
  { slug: "italy", unit: "regions", code: "ITA", political: "Regions and capitals", tag: "Italy", hook: "Italy’s people pile into the Po plain around Milan and the coastal cities of Campania and Lazio." },
  { slug: "brazil", unit: "states", code: "BRA", political: "States and capitals", tag: "Brazil", hook: "Most of Brazil’s interior and the Amazon basin is thinly settled; the crowds are along the Atlantic coast." },
  { slug: "mexico", unit: "states", code: "MEX", political: "States and capitals", tag: "Mexico", hook: "Mexico’s people cluster in the central highlands around Mexico City, Puebla and Guadalajara, while much of the north and Baja California have far fewer." },
  { slug: "canada", unit: "provinces", code: "CAN", political: "Provinces and territories", tag: "Canada", hook: "Canada is the second-largest country in the world, but nearly all of its people live in a thin belt along the US border." },
  { slug: "australia", unit: "states", code: "AUS", political: "States and territories", tag: "Australia", hook: "Australia’s people hug the east and southeast coasts and the cities of Perth and Adelaide; the interior and the north have the fewest." },
];
export function detailMaps(slug) {
  const html = read(`country/${slug}/details/index.html`);
  const defs = html.match(/<svg width="0" height="0"[^>]*><defs>([\s\S]*?)<\/defs><\/svg>/)?.[1];
  if (!defs) throw new Error(`No shared <defs> in country/${slug}/details/index.html`);
  const out = {};
  for (const id of ["density", "topography", "political"]) {
    const m = html.match(new RegExp(`<section[^>]*id="map-${id}"[\\s\\S]*?(<svg class="map-svg" viewBox="0 0 (\\d+) (\\d+)"[\\s\\S]*?</svg>)\\s*</button>`));
    if (!m) throw new Error(`No ${id} map in country/${slug}/details/index.html`);
    // The raster is a file beside the page: draw the dark one, inlined.
    const svg = m[1].replace(/<image class="raster" data-light="[^"]*" data-dark="([^"]*)"/, (_, f) => `<image class="raster" href="data:image/webp;base64,${fs.readFileSync(path.join(ROOT, "country", slug, "details", f)).toString("base64")}"`);
    out[id] = { svg, ratio: +m[2] / +m[3] };
  }
  return { defs, maps: out };
}
