// Builds one static page per sovereign country (country/<slug>/index.html),
// plus a country index, the "More maps" hub (maps/index.html), sitemap.xml and robots.txt, from data/countries.json.
// The pages are plain files, so GitHub Pages serves them as they are.
//
//   node scripts/build-pages.mjs                          # every sovereign country
//   node scripts/build-pages.mjs --only=japan,germany     # just these slugs (pilot)
//   node scripts/build-pages.mjs --check                  # exit 1 if the pages are out of date
//
// The site's address comes from site.config.json (`baseUrl`): change it there
// and rebuild to move from the github.io address to a custom domain.
// Run it after node scripts/update-data.mjs, then commit country/, sitemap.xml
// and robots.txt with the data.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { MAP_REGIONS, ALL_MAPS } from "./map-regions.mjs";
import { OG_W, OG_H, socialTags as socialTagsFor } from "./social-tags.mjs";
import { ANALYTICS_SNIPPET } from "./map-page.mjs";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const topojson = require(path.join(ROOT, "vendor/topojson-client.min.js"));
const T = require(path.join(ROOT, "country-text.js"));

// shape-rules.js is a browser script that sets window.SHAPE_RULES.
const rulesContext = { window: {} };
vm.runInNewContext(read("shape-rules.js"), rulesContext);
const SHAPE_RULES = rulesContext.window.SHAPE_RULES;

const DARK_MODE_KEY = "countryFactsApp.darkMode"; // same key as app.js
const SITE_NAME = "Country Facts";
const SPEC_ONLY = (process.argv.find((a) => a.startsWith("--only=")) || "").slice(7).split(",").filter(Boolean);
const CHECK = process.argv.includes("--check");

// site.config.json: `baseUrl` is the site's address; `indexable` is false until
// launch, which marks every generated page noindex.
const { baseUrl: rawBase, indexable: rawIndexable, detailPages: DETAIL_PAGES = [] } = JSON.parse(read("site.config.json"));
const BASE_URL = rawBase.replace(/\/+$/, "");
if (typeof rawIndexable !== "boolean") throw new Error('site.config.json needs "indexable": true or false');
const INDEXABLE = rawIndexable;

const esc = (t) =>
  String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const hash = (...texts) => {
  const h = crypto.createHash("sha1");
  texts.forEach((t) => h.update(t));
  return h.digest("hex").slice(0, 8);
};

// ---------- data ----------

const allCountries = JSON.parse(read("data/countries.json"));
const meta = JSON.parse(read("data/meta.json"));
const byAlpha3 = new Map(allCountries.map((c) => [c.alpha3Code, c]));
const byAlpha2 = new Map(allCountries.map((c) => [c.alpha2Code, c]));

// The name shown everywhere: the app's common name ("North Korea", not the
// official "Korea (Democratic People's Republic of)").
const displayName = (c) => T.getBorderDisplayName(c.name);

const slugify = (name) =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const sovereign = allCountries.filter((c) => c.sovereign).sort((a, b) => displayName(a).localeCompare(displayName(b)));
const slugOf = new Map();
{
  const seen = new Map();
  for (const c of sovereign) {
    const slug = slugify(displayName(c));
    if (!slug) throw new Error(`Empty slug for ${c.name}`);
    if (seen.has(slug)) throw new Error(`Slug "${slug}" is used by both ${seen.get(slug)} and ${c.name}`);
    seen.set(slug, c.name);
    slugOf.set(c.alpha3Code, slug);
  }
}

const unknownOnly = SPEC_ONLY.filter((s) => ![...slugOf.values()].includes(s));
if (unknownOnly.length) throw new Error(`Unknown slug(s) in --only: ${unknownOnly.join(", ")}`);
const built = sovereign.filter((c) => !SPEC_ONLY.length || SPEC_ONLY.includes(slugOf.get(c.alpha3Code)));
const hasPage = new Set(built.map((c) => c.alpha3Code));

// ---------- map pages first ----------
// This build reads the regional map pages (which countries each draws, and their content hashes for sitemap.xml), and those pages are
// written by build-maps.mjs and build-density-map.mjs. So they are rebuilt here first, whatever order the scripts were run in. With
// --check nothing stays changed: a map page that was out of date is put back and the check fails, saying which. `--no-map-builds`
// skips this (scripts/launch.mjs has just run both).
{
  const mapFiles = () => ["maps/maps.css", ...fs.readdirSync(path.join(ROOT, "maps"), { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== "thumbs").map((d) => `maps/${d.name}/index.html`)].filter((f) => fs.existsSync(path.join(ROOT, f)));
  if (!process.argv.includes("--no-map-builds") && !process.argv.some((a) => a.startsWith("--og-only="))) {
    const before = new Map(mapFiles().map((f) => [f, read(f)]));
    for (const script of ["build-maps.mjs", "build-density-map.mjs"]) {
      try {
        execFileSync(process.execPath, [path.join(ROOT, "scripts", script)], { stdio: "pipe" });
      } catch (err) {
        console.error(`scripts/${script} failed, so the map pages cannot be brought up to date:\n${String(err.stderr || err.message).split("\n").slice(0, 8).join("\n")}`);
        process.exit(1);
      }
    }
    const changed = mapFiles().filter((f) => before.get(f) !== read(f));
    if (changed.length && CHECK) {
      for (const f of changed) if (before.has(f)) fs.writeFileSync(path.join(ROOT, f), before.get(f));
      console.error(`${changed.length} map page file(s) are out of date (${changed.slice(0, 4).join(", ")}${changed.length > 4 ? ", ..." : ""}). Run: node scripts/build-pages.mjs (it rebuilds the map pages first), then node scripts/build-map-thumbs.mjs`);
      process.exit(1);
    }
    if (changed.length) console.log(`Rebuilt ${changed.length} map page file(s) first, since this build reads them.`);
  }
}

// ---------- regional maps ----------
// A country is "on" a regional map when that map draws it in color (a path with its code), not when it is only gray context.
// Read from the maps' own pages, so the links follow the maps. Two hand rules, then a check that no country is left out.
const MAP_ADD = { VAT: ["europe"] }; // Vatican City is labeled on the Europe map but is too small to have a shape of its own
const MAP_ONLY = { MEX: "north-america", USA: "north-america" }; // also on a second map, but not shown there as a whole: southern Mexico on the Central America and Caribbean map, Hawaii on Oceania
const mapIdsOf = new Map(); // alpha3 -> ids of the maps it is on, in MAP_REGIONS order
for (const { id } of MAP_REGIONS) {
  const html = read(`maps/${id}/index.html`);
  const svg = html.match(/<svg class="map-svg"[\s\S]*?<\/svg>\s*<\/button>/)?.[0];
  if (!svg) throw new Error(`No map found in maps/${id}/index.html`);
  for (const code of new Set([...svg.matchAll(/<path class="c c\d" data-code="([A-Z]+)"/g)].map((m) => m[1]))) {
    if (!mapIdsOf.has(code)) mapIdsOf.set(code, []);
    mapIdsOf.get(code).push(id);
  }
}
for (const [code, ids] of Object.entries(MAP_ADD)) mapIdsOf.set(code, [...new Set([...(mapIdsOf.get(code) || []), ...ids])]);
for (const [code, id] of Object.entries(MAP_ONLY)) mapIdsOf.set(code, [id]);
for (const c of sovereign) if (!mapIdsOf.get(c.alpha3Code)?.length) throw new Error(`${c.name} is on none of the regional maps (see MAP_ADD in scripts/build-pages.mjs)`);
const mapsOf = (country) => mapIdsOf.get(country.alpha3Code).map((id) => MAP_REGIONS.find((m) => m.id === id));

// Land neighbours, as the app's fact card lists them (country-text.js).
const borderCountries = (country) => T.getBorderChips(country, allCountries);

// ---------- map ----------
// A small static map: the country in the highlight colour over its neighbours,
// framed on its main landmass. Same shape data and shape rules as the globe.

// Two levels of detail: the 50m shapes are enough for a big country's map; small
// countries (Singapore, Malta, the Maldives...) are drawn from the 10m shapes, which
// the 50m ones reduce to a few blocky points.
const padId = (id) => String(id).padStart(3, "0");

function loadShapes(topology) {
  const collection = topology.objects.countries;
  const geometries = collection.geometries;
  const features = topojson.feature(topology, collection).features;
  const alpha2ToNumeric = new Map(allCountries.filter((c) => c.numericCode).map((c) => [c.alpha2Code, c.numericCode]));
  const owner = features.map((f) => {
    if (f.id) return padId(f.id);
    const rule = SHAPE_RULES[f.properties?.name];
    if (!rule || rule.neutral) return null;
    return alpha2ToNumeric.get(rule.linkTo || rule.mergeInto) || null;
  });
  // Areas whose ownership is unsettled (shape-rules.js `neutral`) are drawn hatched, apart from the land.
  const neutral = features.map((f) => !f.id && SHAPE_RULES[f.properties?.name]?.neutral === true);
  // One merged geometry per owner; shapes nobody owns stay as they are.
  const groups = new Map();
  owner.forEach((id, i) => {
    const key = id || `${neutral[i] ? "neutral" : "shape"}-${i}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  });
  const shapes = new Map();
  groups.forEach((indices, key) => {
    const geometry = indices.length === 1 ? features[indices[0]].geometry : topojson.merge(topology, indices.map((i) => geometries[i]));
    shapes.set(key, { type: "MultiPolygon", coordinates: gatherAcrossDateLine(polygonsOf(geometry).map((poly) => poly.map(unwrapRing))) });
  });
  return shapes;
}
const shapes = loadShapes(JSON.parse(read("data/countries-50m.json")));
const shapes10m = loadShapes(JSON.parse(read("data/countries-10m.json")));
// A country whose framed area spans less than this many degrees uses the 10m shapes.
const DETAIL_BELOW_DEGREES = 12;

function polygonsOf(geometry) {
  return geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
}

// The shape data cuts nothing at the date line: a ring that crosses it (Russia's
// Chukotka, Fiji, Kiribati) jumps from lon 180 to -180, which draws as a stripe
// across the whole map. Make such rings continuous (longitudes past 180), and
// draw a second copy one world over so both sides of the line show.
function unwrapRing(ring) {
  let shift = 0;
  return ring.map(([lon, lat], i) => {
    if (i > 0) {
      const jump = lon - ring[i - 1][0];
      if (jump > 180) shift -= 360;
      else if (jump < -180) shift += 360;
    }
    return [lon + shift, lat];
  });
}

// Archipelagos that straddle the line (Kiribati, Fiji): shift each polygon by a
// whole world where needed so the country sits together around its largest island.
function gatherAcrossDateLine(polys) {
  const boxes = polys.map((poly) => ringBox(poly[0]));
  const area = (b) => (b[2] - b[0]) * (b[3] - b[1]);
  const ref = boxes.reduce((best, b) => (area(b) > area(best) ? b : best), boxes[0]);
  const refLon = (ref[0] + ref[2]) / 2;
  return polys.map((poly, i) => {
    const lon = (boxes[i][0] + boxes[i][2]) / 2;
    const shift = lon - refLon > 180 ? -360 : lon - refLon < -180 ? 360 : 0;
    return shift ? poly.map((ring) => ring.map(([x, y]) => [x + shift, y])) : poly;
  });
}

function polygonsWithCopies(geometry) {
  const out = [];
  for (const poly of polygonsOf(geometry)) {
    out.push(poly);
    const [x0, , x1] = ringBox(poly[0]);
    if (x1 > 180) out.push(poly.map((ring) => ring.map(([lon, lat]) => [lon - 360, lat])));
    if (x0 < -180) out.push(poly.map((ring) => ring.map(([lon, lat]) => [lon + 360, lat])));
  }
  return out;
}
function ringBox(ring) {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of ring) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}
const mergeBox = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const boxArea = ([x0, y0, x1, y1]) => (x1 - x0) * (y1 - y0);
const intersects = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

// Frame on the polygons that make up the main landmass: big enough compared
// with the largest one and not far away from it (so Alaska, Hawaii or distant
// islands don't stretch the view).
function frameBox(geometry) {
  const polys = polygonsOf(geometry).map((p) => ({ box: ringBox(p[0]) }));
  const largest = polys.reduce((a, b) => (boxArea(b.box) > boxArea(a.box) ? b : a));
  const lc = [(largest.box[0] + largest.box[2]) / 2, (largest.box[1] + largest.box[3]) / 2];
  // Specks of islands only group with their near neighbours; a big landmass reaches further.
  const largestSpan = Math.max(largest.box[2] - largest.box[0], largest.box[3] - largest.box[1]);
  const reachX = Math.min(60, Math.max(10, largestSpan * 4));
  const reachY = Math.min(40, Math.max(10, largestSpan * 4));
  const keep = polys.filter(({ box }) => {
    const c = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
    return boxArea(box) >= boxArea(largest.box) * 0.03 && Math.abs(c[0] - lc[0]) < reachX && Math.abs(c[1] - lc[1]) < reachY;
  });
  return keep.reduce(
    (b, { box }) => [Math.min(b[0], box[0]), Math.min(b[1], box[1]), Math.max(b[2], box[2]), Math.max(b[3], box[3])],
    [Infinity, Infinity, -Infinity, -Infinity]
  );
}

// Sutherland–Hodgman: cut a ring to the visible rectangle so the page doesn't
// carry the outline of all of Russia or China to draw a corner of it.
function clipRing(ring, [x0, y0, x1, y1]) {
  const edges = [
    [(p) => p[0] >= x0, (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= x1, (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= y0, (a, b) => [a[0] + ((b[0] - a[0]) * (y0 - a[1])) / (b[1] - a[1]), y0]],
    [(p) => p[1] <= y1, (a, b) => [a[0] + ((b[0] - a[0]) * (y1 - a[1])) / (b[1] - a[1]), y1]],
  ];
  let out = ring.slice(0, -1);
  for (const [inside, cross] of edges) {
    const input = out;
    out = [];
    input.forEach((cur, i) => {
      const prev = input[(i + input.length - 1) % input.length];
      if (inside(cur)) {
        if (!inside(prev)) out.push(cross(prev, cur));
        out.push(cur);
      } else if (inside(prev)) {
        out.push(cross(prev, cur));
      }
    });
    if (!out.length) break;
  }
  return out;
}

// ---------- locator inset ----------
// A small world/continent map in a corner of the close-up, with the country
// marked, so a small country can be placed. Every page shares one world outline
// (country/world-land.svg, referenced with <use>); the inset is a crop of it.
// World units: x = (lon + 180) * K, y = (90 - lat) * K. K = 4 is a quarter of a
// degree per unit: coarse, but the inset is only a couple of hundred pixels wide.
const K = 4;
const wx = (lon) => Math.round((lon + 180) * K);
const wy = (lat) => Math.round((90 - lat) * K);

// Douglas–Peucker: drop points that sit within `eps` units of the line between their neighbours.
function simplify(points, eps) {
  if (points.length < 3) return points;
  const [ax, ay] = points[0];
  const [bx, by] = points.at(-1);
  const len = Math.hypot(bx - ax, by - ay) || 1;
  let far = 0;
  let index = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const dist = Math.abs((by - ay) * points[i][0] - (bx - ax) * points[i][1] + bx * ay - by * ax) / len;
    if (dist > far) [far, index] = [dist, i];
  }
  if (far <= eps) return [points[0], points.at(-1)];
  return [...simplify(points.slice(0, index + 1), eps).slice(0, -1), ...simplify(points.slice(index), eps)];
}

// Thin a closed ring of points to a tolerance `eps`: split it at the point farthest
// from the start and simplify the two halves, so the ring's seam isn't pinned.
function simplifyRing(pts, eps) {
  if (pts.length < 6) return pts;
  let mid = 1;
  pts.forEach((q, i) => {
    if (Math.hypot(q[0] - pts[0][0], q[1] - pts[0][1]) > Math.hypot(pts[mid][0] - pts[0][0], pts[mid][1] - pts[0][1])) mid = i;
  });
  return [...simplify(pts.slice(0, mid + 1), eps).slice(0, -1), ...simplify(pts.slice(mid).concat([pts[0]]), eps).slice(0, -1)];
}

function worldPath(geometry, offset = 0, fine = false) {
  const parts = [];
  for (const poly of polygonsWithCopies(geometry)) {
    for (const ring of poly) {
      const [x0, y0, x1, y1] = ringBox(ring);
      if (!fine && x1 - x0 < 0.8 && y1 - y0 < 0.8) continue; // specks
      // A ring starts and ends on the same point, so split it at the point farthest
      // from the start and simplify the two halves.
      // `fine` (the highlighted country) keeps a tenth of a unit and nearly every point,
      // so a mid-size country keeps its real outline; the shared world outline is coarser.
      const r1 = (n) => (fine ? Math.round(n * 10) / 10 : Math.round(n));
      const raw = ring.map(([lon, lat]) => [r1((lon + 180) * K), r1((90 - lat) * K)]);
      const eps = fine ? 0.08 : 0.7;
      let mid = 1;
      raw.forEach((q, i) => {
        if (Math.hypot(q[0] - raw[0][0], q[1] - raw[0][1]) > Math.hypot(raw[mid][0] - raw[0][0], raw[mid][1] - raw[0][1])) mid = i;
      });
      const pts = [...simplify(raw.slice(0, mid + 1), eps).slice(0, -1), ...simplify(raw.slice(mid), eps)];
      if (pts.length < (fine ? 3 : 4)) continue;
      parts.push(`M${pts.map(([x, y]) => `${x + offset} ${y}`).join("L")}Z`);
    }
  }
  return parts.join("");
}

function worldLandSvg() {
  const d = [];
  shapes.forEach((geometry, key) => {
    if (key === "010") return; // Antarctica
    d.push(worldPath(geometry));
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${360 * K} ${180 * K}"><path id="land" d="${d.join("")}"/></svg>\n`;
}

// Crops, in degrees [west, east, south, north]. East can pass 180 (Oceania) because the
// outline is drawn a second time one world to the right. Each crop is sized to take in
// the far-flung parts of the countries in it (Spain's Canaries, Portugal's Azores, Chile's
// Easter Island, New Zealand's sub-Antarctic islands). A view narrower than
// INSET_MIN_ASPECT is widened so the inset box stays a sensible shape.
const INSET_MIN_ASPECT = 1.2;
const INSET_VIEWS = Object.fromEntries(
  Object.entries({
    Europe: [-34, 45, 25, 74],
    Africa: [-31, 70, -37, 40], // Cape Verde in the west, Mauritius and Seychelles with their rings in the east
    Asia: [20, 157, -16, 62],
    "North America": [-180, -50, 1, 86], // with Central America (Costa Rica's Cocos Island) and the Caribbean
    "South America": [-115, -27, -60, 16], // west to Easter Island
    Oceania: [105, 235, -57, 25],
    World: [-180, 180, -62, 88],
  }).map(([name, [w, e, south, north]]) => {
    const wide = INSET_MIN_ASPECT * (north - south);
    const mid = (w + e) / 2;
    return [name, e - w < wide ? [mid - wide / 2, mid + wide / 2, south, north] : [w, e, south, north]];
  })
);
const INSET_MAX_HEIGHT = 175;
const INSET_MARGIN = 0.015; // the country keeps this fraction of the view's size clear of every edge

// The views to try for a country, nearest first; the world always fits.
function insetCandidates(country) {
  const regional = country.region === "Americas" ? (country.subregion === "South America" ? "South America" : "North America") : country.region;
  return [...(INSET_VIEWS[regional] ? [regional] : []), "World"];
}

// Countries whose remote specks may fall outside a regional view rather than push the whole
// inset out to the world: Norway's Bouvet Island, South Africa's Prince Edward Islands, the
// Aleutians west of Alaska. Pieces under INSET_SPECK_DEGREES across are not held to the view;
// the main body still has to fit. scripts/check-insets.mjs allows the same slugs.
const INSET_OUTLIERS_MAY_LEAVE = new Set(["NO", "ZA", "US", "CA"]);
const INSET_SPECK_DEGREES = 3;
const isSpeck = ([x0, y0, x1, y1]) => Math.max(x1 - x0, y1 - y0) < INSET_SPECK_DEGREES;

// Does every part of the country (and the ring, if there is one) sit inside `view` with a margin?
// Pieces may sit a world to the left or right of where the data puts them (Fiji, Kiribati, Chukotka).
function fitsView([w, e, south, north], boxes, ring, outliersMayLeave = false) {
  if (outliersMayLeave) boxes = boxes.filter((b) => !isSpeck(b));
  // Measured on the narrower side as the inset box is drawn, so the world view isn't given a huge margin.
  const m = INSET_MARGIN * Math.min(e - w, INSET_MIN_ASPECT * 1.4 * (north - south));
  // The world view wraps all the way round, so only latitude can leave it.
  const around = e - w >= 360;
  const inside = ([x0, y0, x1, y1]) =>
    y0 >= south + m && y1 <= north - m && (around || [0, -360, 360].some((sh) => x0 + sh >= w + m && x1 + sh <= e - m));
  return boxes.every(inside) && (!ring || inside(ring));
}

// Where the inset goes: the first corner whose rectangle holds no point of the
// country (the close-up is 800 wide), shrinking the inset if every corner is taken.
// The box has exactly the view's shape, so nothing is cropped.
function placeInset(points, aspect, height) {
  const margin = 14;
  let best = null;
  for (const maxWidth of [250, 210, 170]) {
    let width = maxWidth;
    let h = width / aspect;
    if (h > INSET_MAX_HEIGHT) {
      h = INSET_MAX_HEIGHT;
      width = h * aspect;
    }
    width = Math.round(width);
    h = Math.round(h);
    const corners = [
      [800 - width - margin, height - h - margin],
      [800 - width - margin, margin],
      [margin, height - h - margin],
      [margin, margin],
    ];
    for (const [x, y] of corners) {
      const inside = points.filter(([px, py]) => px > x - 8 && px < x + width + 8 && py > y - 8 && py < y + h + 8).length;
      if (!best || inside < best.inside) best = { x, y, width, h, inside };
      if (!inside) return best;
    }
  }
  return best;
}

function insetMarkup(country, target, [fx0, fy0, fx1, fy1], points, mainHeight) {
  const boxes = polygonsOf(target).map((poly) => ringBox(poly[0]));
  const cLon = (fx0 + fx1) / 2;
  const cLat = (fy0 + fy1) / 2;
  const span = Math.max(fx1 - fx0, fy1 - fy0);
  // The real shape is always drawn. A country whose largest island is too small to see at
  // this size also gets a thin open ring, so the eye can find it. Its size depends on the
  // view (a degree is fewer pixels in a wider view), so it is worked out per view.
  const biggestDeg = boxes.reduce((m, [x0, y0, x1, y1]) => Math.max(m, x1 - x0, y1 - y0), 0);
  const ringFor = (view) => {
    const viewW = view[1] - view[0];
    const widthPx = Math.min(250, INSET_MAX_HEIGHT * (viewW / (view[3] - view[2])));
    if ((biggestDeg * widthPx) / viewW >= 9) return null;
    const r = Math.max(span / 2 + (5 * viewW) / widthPx, (7 * viewW) / widthPx);
    return { r, box: [cLon - r, cLat - r, cLon + r, cLat + r] };
  };
  const name = insetCandidates(country).find((n) => fitsView(INSET_VIEWS[n], boxes, ringFor(INSET_VIEWS[n])?.box, INSET_OUTLIERS_MAY_LEAVE.has(country.alpha2Code)));
  if (!name) throw new Error(`${country.name}: no inset view holds the whole country`);
  const [vw0, vw1, vs, vn] = INSET_VIEWS[name];
  const aspect = (vw1 - vw0) / (vn - vs);
  const pos = placeInset(points, aspect, mainHeight);
  const vb = `${(vw0 + 180) * K} ${(90 - vn) * K} ${(vw1 - vw0) * K} ${(vn - vs) * K}`;
  const wrap = vw1 > 180;
  const own = worldPath(target, 0, true);
  const ownWrapped = wrap ? worldPath(target, 360 * K, true) : "";
  const ringInfo = ringFor(INSET_VIEWS[name]);
  // The ring's centre, on whichever side of the date line the view shows.
  const lon = [0, 360, -360].map((sh) => cLon + sh).find((l) => l >= vw0 && l <= vw1) ?? cLon;
  const ring = ringInfo ? `<circle class="inset-ring" cx="${wx(lon)}" cy="${wy(cLat)}" r="${Math.round(ringInfo.r * K * 10) / 10}"/>` : "";
  const land = `<use href="../world-land.svg#land" class="inset-land"/>${wrap ? `<use href="../world-land.svg#land" class="inset-land" x="${360 * K}"/>` : ""}`;
  return `<svg class="map-inset" x="${pos.x}" y="${pos.y}" width="${pos.width}" height="${pos.h}" viewBox="${vb}" preserveAspectRatio="xMidYMid slice">
<rect x="0" y="0" width="${720 * K}" height="${180 * K}" class="map-sea"/>
${land}
<path class="inset-country" d="${own}${ownWrapped}"/>
${ring}
</svg>
<rect class="map-inset-frame" x="${pos.x}" y="${pos.y}" width="${pos.width}" height="${pos.h}"/>`;
}

// A landmass the close-up should show for context (Madagascar, the African coast, Papua
// New Guinea): a polygon of some other country at least this many square degrees in extent,
// with its box covering at least CONTEXT_LAND_SHARE of the close-up (not just a sliver of its tip).
const CONTEXT_LAND_BOX_AREA = 4;
const CONTEXT_LAND_SHARE = 0.06;
const contextLand = [];
shapes.forEach((geometry, key) => {
  for (const poly of polygonsOf(geometry)) {
    const box = ringBox(poly[0]);
    if (boxArea(box) >= CONTEXT_LAND_BOX_AREA) contextLand.push({ key, box });
  }
});
const hasContextLand = (targetKey, view) =>
  contextLand.some(
    ({ key, box }) =>
      key !== targetKey &&
      [0, -360, 360].some((sh) => {
        const overlap = [Math.max(box[0] + sh, view[0]), Math.max(box[1], view[1]), Math.min(box[2] + sh, view[2]), Math.min(box[3], view[3])];
        return overlap[2] > overlap[0] && overlap[3] > overlap[1] && boxArea(overlap) >= CONTEXT_LAND_SHARE * boxArea(view);
      })
  );

// Islands under this many map units across are drawn as a dot of at least DOT_RADIUS, in the
// highlight colour: at their true size the outline would swallow the fill and they'd look dark.
const DOT_BELOW = 4;
const DOT_RADIUS = 3;
// A scattered country's main group: the islands within this many degrees of its largest island.
const MAIN_GROUP_REACH = 6;
// Where the capital is [lon, lat], for scattered archipelagos whose largest island isn't the
// centre of the country (Kiribati's is Kiritimati, a long way from the capital Tarawa).
const CAPITAL_AT = {
  SYC: [55.45, -4.62], // Victoria
  KIR: [173.03, 1.33], // Tarawa
  FSM: [158.16, 6.92], // Palikir
  MHL: [171.38, 7.09], // Majuro
  TON: [-175.2, -21.14], // Nuku'alofa
  TUV: [179.19, -8.52], // Funafuti
  MDV: [73.51, 4.18], // Malé
};

const ringArea = (ring) => {
  let a = 0;
  for (let i = 0; i < ring.length - 1; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  return Math.abs(a) / 2;
};

// The close-up's frame for a box of lon/lat: padded, at least 4 degrees across, 16:10, optionally
// zoomed out by `grow`.
function viewFor([fx0, fy0, fx1, fy1], grow = 1) {
  const kx = Math.cos((((fy0 + fy1) / 2) * Math.PI) / 180);
  let w = Math.max((fx1 - fx0) * 1.5, 4) * kx;
  let h = Math.max((fy1 - fy0) * 1.5, 4);
  if (w / h > 1.6) h = w / 1.6;
  else w = h * 1.6;
  w *= grow;
  h *= grow;
  const cx = ((fx0 + fx1) / 2) * kx;
  const cy = (fy0 + fy1) / 2;
  return { kx, w, h, x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2, unit: 800 / w };
}

// polygonsWithCopies, plus (on the preview card, when the frame crosses the date line) a copy a world
// to the east of the pieces on the western side, so Tonga and Samoa show beside Fiji.
function mapPolygons(geometry, east, og) {
  const out = polygonsWithCopies(geometry);
  if (og && east > 180) {
    for (const poly of polygonsOf(geometry)) {
      if (ringBox(poly[0])[2] <= 180) out.push(poly.map((ring) => ring.map(([lon, lat]) => [lon + 360, lat])));
    }
  }
  return out;
}

function buildMap(country, og = false) {
  const targetKey = padId(country.numericCode);
  let set = shapes;
  let target = shapes.get(targetKey);
  const fine = shapes10m.get(targetKey);
  if (fine) {
    const [a, b, c, d] = frameBox(fine);
    if (!target || Math.max(c - a, d - b) < DETAIL_BELOW_DEGREES) {
      set = shapes10m;
      target = fine;
    }
  }
  if (!target) return null;
  const fullBox = polygonsOf(target).map((poly) => ringBox(poly[0])).reduce(mergeBox);
  let view = viewFor(frameBox(target));
  // Too small to see at this scale (Vatican City, Monaco, the Maldives, Seychelles): the close-up
  // still shows the surrounding area, with a ring round the country's main group of islands.
  const biggest = polygonsOf(target).reduce((m, poly) => {
    const [x0, y0, x1, y1] = ringBox(poly[0]);
    return Math.max(m, (x1 - x0) * view.kx * view.unit, (y1 - y0) * view.unit);
  }, 0);
  const tiny = biggest < (og ? 40 : 20); // the preview card draws the map smaller, so its ring kicks in sooner
  if (tiny) {
    // Frame all of the country, zoomed out until a recognizable landmass is in view, so scattered
    // islands (Seychelles, Kiribati) are all there as dots; the ring picks out the main group.
    // The islands come from the 10m shapes, the surroundings from whichever detail suits the scale.
    target = fine || target;
    let grow = 1;
    for (; grow < 4; grow *= 1.25) {
      view = viewFor(fullBox, grow);
      if (hasContextLand(targetKey, [view.x0 / view.kx, view.y0, view.x1 / view.kx, view.y1])) break;
    }
    set = view.w / view.kx < DETAIL_BELOW_DEGREES * 1.6 ? shapes10m : shapes;
  }
  if (og && !tiny) {
    // An island country with no neighbour in the frame (Fiji, Iceland): zoom out until a piece of
    // another country, big enough to see, comes into view.
    const neighbourShows = (v) => {
      const lonLat = [v.x0 / v.kx, v.y0, v.x1 / v.kx, v.y1];
      for (const [key, geometry] of set) {
        if (key === targetKey) continue;
        for (const poly of mapPolygons(geometry, lonLat[2], og)) {
          const box = ringBox(poly[0]);
          // The land actually inside the frame (not the polygon's bounding box) has to be big enough to see.
          if (!intersects(box, lonLat)) continue;
          const clipped = clipRing(poly[0], lonLat);
          if (clipped.length < 3) continue;
          const [ox0, oy0, ox1, oy1] = ringBox(clipped);
          if (Math.max((ox1 - ox0) * v.kx * v.unit, (oy1 - oy0) * v.unit) >= 40) return true;
        }
      }
      return false;
    };
    // Zoom out only about half as far as it takes to bring a neighbour fully in: its edge shows,
    // and the country stays big.
    const framed = frameBox(target);
    let grow = 1;
    while (grow < 8 && !neighbourShows(viewFor(framed, grow))) grow *= 1.25;
    if (grow > 1) view = viewFor(framed, 1 + (grow - 1) / 2);
    set = view.w / view.kx < DETAIL_BELOW_DEGREES * 1.6 ? shapes10m : shapes;
  }
  const { kx, w, h, unit } = view;
  const px = (lon) => (lon * kx - view.x0) * unit;
  const py = (lat) => (view.y1 - lat) * unit;
  const lonLatView = [view.x0 / kx, view.y0, view.x1 / kx, view.y1];
  const clipBox = [
    view.x0 / kx - (w / kx) * 0.05,
    view.y0 - h * 0.05,
    view.x1 / kx + (w / kx) * 0.05,
    view.y1 + h * 0.05,
  ];

  const num = (n) => Math.round(n * 10) / 10;
  function pathFor(geometry, collect) {
    const parts = [];
    for (const poly of mapPolygons(geometry, lonLatView[2], og)) {
      for (const ring of poly) {
        if (!intersects(ringBox(ring), lonLatView)) continue;
        const clipped = clipRing(ring, clipBox);
        if (clipped.length < 3) continue;
        // Specks under about a pixel can't be seen; don't carry them.
        const [rx0, ry0, rx1, ry1] = ringBox(clipped);
        if (!collect && Math.max((rx1 - rx0) * kx * unit, (ry1 - ry0) * unit) < 1.5) continue;
        // Points closer than half a pixel (a quarter for the highlighted country) are
        // invisible; the 10m shapes carry many of them.
        const pts = simplifyRing(clipped.map(([lon, lat]) => [px(lon), py(lat)]), collect ? 0.25 : 0.6);
        let d = "";
        let last = "";
        pts.forEach(([x, y], i) => {
          const pt = `${num(x)} ${num(y)}`;
          if (pt === last) return;
          if (collect) collect.push([x, y]);
          d += `${i === 0 ? "M" : "L"}${pt}`;
          last = pt;
        });
        if (d.includes("L")) parts.push(`${d}Z`);
      }
    }
    return parts.join("");
  }

  const others = [];
  const disputed = [];
  set.forEach((geometry, key) => {
    if (key === targetKey) return;
    const d = pathFor(geometry);
    if (d) (String(key).startsWith("neutral-") ? disputed : others).push(d);
  });
  const hatch = disputed.length ? `<defs><pattern id="disputed-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" class="hatch-base"/><line x1="0" y1="0" x2="0" y2="7" class="hatch-line"/></pattern></defs>\n` : "";
  const disputedPath = disputed.length ? `<path class="map-disputed" d="${disputed.join("")}"/>\n` : "";
  const points = [];
  const own = pathFor(target, points);
  // Every island too small to read as an island gets a dot.
  const dots = new Map();
  for (const poly of polygonsWithCopies(target)) {
    const box = ringBox(poly[0]);
    if (!intersects(box, lonLatView)) continue;
    if (Math.max((box[2] - box[0]) * kx * unit, (box[3] - box[1]) * unit) >= DOT_BELOW) continue;
    const [dx, dy] = [num(px((box[0] + box[2]) / 2)), num(py((box[1] + box[3]) / 2))];
    dots.set(`${dx} ${dy}`, `<circle cx="${dx}" cy="${dy}" r="${DOT_RADIUS}"/>`);
  }
  const height = Math.round(800 / 1.6);
  let ring = "";
  if (tiny) {
    // An ellipse round the main group: the islands near the largest one (by area). Its own
    // proportions, scaled up just enough to take in every island's corners, at least 18 units
    // across. A thin chain like the Maldives gets a thin ring.
    const polys = polygonsOf(target).map((poly) => ({ box: ringBox(poly[0]), area: ringArea(poly[0]) }));
    // The group is the one round the capital where known, else round the largest island.
    const capital = CAPITAL_AT[country.alpha3Code];
    const gap = ({ box }) =>
      Math.min(...[0, -360, 360].map((sh) => Math.hypot(Math.max(box[0], Math.min(capital[0] + sh, box[2])) - capital[0] - sh, Math.max(box[1], Math.min(capital[1], box[3])) - capital[1])));
    const main = capital
      ? polys.reduce((a, b) => (gap(b) < gap(a) ? b : a))
      : polys.reduce((a, b) => (b.area > a.area ? b : a));
    const [mx, my] = [(main.box[0] + main.box[2]) / 2, (main.box[1] + main.box[3]) / 2];
    const group = polys.filter(({ box }) => Math.abs((box[0] + box[2]) / 2 - mx) <= MAIN_GROUP_REACH && Math.abs((box[1] + box[3]) / 2 - my) <= MAIN_GROUP_REACH);
    const corners = group.flatMap(({ box }) => [[px(box[0]), py(box[1])], [px(box[2]), py(box[1])], [px(box[0]), py(box[3])], [px(box[2]), py(box[3])]]);
    const [bx0, by0, bx1, by1] = corners.reduce(([a, b, c, d], [x, y]) => [Math.min(a, x), Math.min(b, y), Math.max(c, x), Math.max(d, y)], [Infinity, Infinity, -Infinity, -Infinity]);
    const [rcx, rcy] = [(bx0 + bx1) / 2, (by0 + by1) / 2];
    const [hw, hh] = [Math.max((bx1 - bx0) / 2, 9), Math.max((by1 - by0) / 2, 9)];
    const scale = Math.max(1, ...corners.map(([x, y]) => Math.hypot((x - rcx) / hw, (y - rcy) / hh)));
    // On the preview card the ring is a circle; the country pages keep the oval.
    const rx = og ? Math.max(hw, hh) * scale + 10 : hw * scale + 10;
    const ry = og ? rx : hh * scale + 10;
    ring = `<ellipse class="map-ring-halo" cx="${num(rcx)}" cy="${num(rcy)}" rx="${num(rx)}" ry="${num(ry)}"/>\n<ellipse class="map-ring" cx="${num(rcx)}" cy="${num(rcy)}" rx="${num(rx)}" ry="${num(ry)}"/>`;
    // Keep the corner inset off the ring.
    for (let i = 0; i < 16; i++) points.push([rcx + rx * Math.cos((i * Math.PI) / 8), rcy + ry * Math.sin((i * Math.PI) / 8)]);
  }
  const inset = og ? "" : insetMarkup(country, target, fullBox, points, height);
  if (og) return `<svg class="country-map" viewBox="0 0 800 ${height}" preserveAspectRatio="xMidYMid slice">
${hatch}<rect width="800" height="${height}" class="map-sea"/>
<path class="map-land" d="${others.join("")}"/>
${disputedPath}<path class="map-country" d="${own}"/>
${dots.size ? `<g class="map-dots">${[...dots.values()].join("")}</g>\n` : ""}${ring}
</svg>`;
  return `<svg class="country-map" viewBox="0 0 800 ${height}" role="img" aria-label="Map showing the location of ${esc(T.nameWithThe(country))}" preserveAspectRatio="xMidYMid slice">
${hatch}<rect width="800" height="${height}" class="map-sea"/>
<path class="map-land" d="${others.join("")}"/>
${disputedPath}<path class="map-country" d="${own}"/>
${dots.size ? `<g class="map-dots">${[...dots.values()].join("")}</g>\n` : ""}${ring}
${inset}
</svg>`;
}

// ---------- text ----------

function populationWords(n) {
  if (typeof n !== "number") return null;
  if (n >= 1e9) return `${(n / 1e9).toFixed(2).replace(/\.?0+$/, "")} billion`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, "")} million`;
  return n.toLocaleString("en-US");
}

const listWords = (items) =>
  items.length > 2 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items.join(" and ");

function metaDescription(country, name, chips) {
  const lead = [];
  if (country.capital) lead.push(`capital ${country.capital}`);
  const pop = populationWords(country.population);
  if (pop) lead.push(`population ${pop}`);
  let text = `${name} facts: ${lead.join(", ") || "key facts"}`;
  const optional = [];
  if (country.languages?.length) {
    const langs = country.languages.map((l) => l.name);
    optional.push(`${langs.length > 1 ? "languages" : "language"} ${listWords(langs.slice(0, 4))}`);
  }
  // Borders are left out entirely for a country that has none.
  if (chips.length) {
    // a bordering country reads with its article in a sentence ("borders Austria, the Czech Republic ..."); a territory's "Name (Parent)" chip stays as it is
    const names = chips.map((c) => { const full = byAlpha3.get(c.code); return full && full.name === c.name ? T.nameWithThe(full) : c.name; });
    optional.push(names.length > 4 ? `borders ${names.slice(0, 4).join(", ")} and ${names.length - 4} more` : `borders ${listWords(names)}`);
  }
  if (typeof country.area === "number") optional.push(`area ${country.area.toLocaleString("en-US")} km²`);
  for (const piece of optional) {
    if ((text + `, ${piece}.`).length > 150) continue;
    text += `, ${piece}`;
  }
  text += ".";
  for (const tail of [" Flag, map and quiz.", " Flag and map."]) {
    if ((text + tail).length <= 160) {
      text += tail;
      break;
    }
  }
  return text;
}

function introText(country, name) {
  let text = T.buildOverview({ ...country, name });
  const pop = populationWords(country.population);
  if (country.capital) text += ` Its capital is ${country.capital}.`;
  if (pop) text += ` About ${pop} people live there${country.populationYear ? ` (${country.populationYear})` : ""}.`;
  return text;
}

// ---------- preview images (Open Graph / Twitter card) ----------
// One 1200x630 PNG per page in og/, drawn in the site's dark style: the homepage and
// country index share og/home.png; each country gets og/<slug>.png with its flag, name
// and outline on a small map. Chrome (headless) turns an HTML/SVG card into the PNG, so
// the build needs Google Chrome installed; the card's hash is kept in og/manifest.json
// and a PNG is only redrawn when its card changes.
const OG_DIR = "og";
const OG_NAME = "og/manifest.json";
const CHROME = process.env.CHROME_PATH || ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => fs.existsSync(p));
const OG_ONLY = (process.argv.find((a) => a.startsWith("--og-only=")) || "").slice(10).split(",").filter(Boolean);
const NO_OG = process.argv.includes("--no-og");

const socialTags = ({ title, description, image, alt }) => socialTagsFor({ baseUrl: BASE_URL, siteName: SITE_NAME, title, description, image, alt });
const HOME_CARD_ALT = "Country Facts: a globe showing Europe, Africa and Asia, beside the line \"Explore countries, browse the map, and test what you know.\"";

const OG_CSS = `
*{box-sizing:border-box;margin:0}
html,body{width:${OG_W}px;height:${OG_H}px;overflow:hidden}
body{background:radial-gradient(900px 500px at 20% 0%,#1a2236 0%,#12141c 70%);color:#eef0f3;font-family:-apple-system,"SF Pro Display","Helvetica Neue",Helvetica,Arial,sans-serif;position:relative}
.brand{position:absolute;left:64px;top:44px;font-size:38px;font-weight:700;letter-spacing:-.01em;display:flex;gap:14px;align-items:center}
.url{position:absolute;left:64px;bottom:48px;font-size:28px;color:#9aa2ad}
.accent{position:absolute;left:0;top:0;bottom:0;width:10px;background:#ffb02e}
.map-sea{fill:#123a63}.map-land{fill:#9db4cb;stroke:#0b1d30;stroke-width:1.4;stroke-linejoin:round}
.map-country{fill:#ffb02e;stroke:#0b1d30;stroke-width:2;stroke-linejoin:round}
.map-disputed{fill:url(#disputed-hatch);stroke:#0b1d30;stroke-width:1.4;stroke-linejoin:round}.hatch-base{fill:#9db4cb}.hatch-line{stroke:#0b1d30;stroke-width:1}
.map-dots circle{fill:#ffb02e;stroke:#0b1d30;stroke-width:1.4}
.map-ring-halo{fill:none;stroke:#9db4cb;stroke-width:9}.map-ring{fill:none;stroke:#ffb02e;stroke-width:5}
`;

// A globe drawn from the site's own land shapes (orthographic projection), so the cards carry no
// emoji artwork. Points on the far side are pushed out to the rim; the circle's clip hides the rest.
const globeCache = new Map();
function globeLand(R, lon0, lat0, eps) {
  const key = [R, lon0, lat0, eps].join();
  if (globeCache.has(key)) return globeCache.get(key);
  const [l0, f0] = [(lon0 * Math.PI) / 180, (lat0 * Math.PI) / 180];
  const parts = [];
  shapes.forEach((geometry, id) => {
    for (const poly of polygonsOf(geometry)) {
      const ring = poly[0];
      let anyVisible = false;
      const pts = ring.map(([lon, lat]) => {
        const [l, f] = [(lon * Math.PI) / 180, (lat * Math.PI) / 180];
        const x = Math.cos(f) * Math.sin(l - l0);
        const y = Math.cos(f0) * Math.sin(f) - Math.sin(f0) * Math.cos(f) * Math.cos(l - l0);
        const visible = Math.sin(f0) * Math.sin(f) + Math.cos(f0) * Math.cos(f) * Math.cos(l - l0) > 0;
        if (visible) anyVisible = true;
        const len = Math.hypot(x, y) || 1;
        const k = visible ? 1 : 1 / len;
        return [x * k * R, -y * k * R];
      });
      if (!anyVisible) continue;
      const simple = simplifyRing(pts, eps);
      if (simple.length < 3) continue;
      parts.push(`M${simple.map(([x, y]) => `${Math.round(x * 10) / 10} ${Math.round(y * 10) / 10}`).join("L")}Z`);
    }
  });
  const d = parts.join("");
  globeCache.set(key, d);
  return d;
}

// The globe as an <svg> of `size` px, in the colours of the site icon and profile picture: a blue ocean lit from the upper left, green land with
// no country outlines (they turn to clutter at card sizes), a dark shaded limb and a light rim. Same view as the icons (Europe and Africa).
function globeSvg(size, { lon0 = 20, lat0 = 12, glow = false } = {}) {
  const R = 100;
  const pad = glow ? 14 : 2;
  const d = globeLand(R, lon0, lat0, size > 200 ? 0.12 : 0.5);
  return `<svg width="${size}" height="${size}" viewBox="${-R - pad} ${-R - pad} ${2 * (R + pad)} ${2 * (R + pad)}">
<defs><clipPath id="gc"><circle r="${R}"/></clipPath>
<radialGradient id="go" cx="-35" cy="-40" r="${R * 1.45}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#5aa0ee"/><stop offset=".38" stop-color="#2f6fd2"/><stop offset="1" stop-color="#1a3f93"/></radialGradient>
<linearGradient id="gl" x1="-100" y1="-100" x2="100" y2="100" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#f0e98e"/><stop offset=".5" stop-color="#a9c455"/><stop offset="1" stop-color="#6f9a3e"/></linearGradient>
<radialGradient id="gh" cx="-40" cy="-45" r="${R * 1.02}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff" stop-opacity=".18"/><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#050a28" stop-opacity=".5"/></radialGradient></defs>
${glow ? `<circle r="${R + 10}" fill="#3f86c9" opacity=".18"/><circle r="${R + 4}" fill="#3f86c9" opacity=".28"/>` : ""}
<circle r="${R}" fill="url(#go)"/>
<g clip-path="url(#gc)"><path d="${d}" fill="url(#gl)" fill-rule="evenodd"/><circle r="${R}" fill="url(#gh)"/></g>
<circle r="${R}" fill="none" stroke="#96c8ff" stroke-opacity=".4" stroke-width="${size > 200 ? 0.9 : 1.6}"/>
</svg>`;
}

const OG_BRAND = `<div class="brand">${globeSvg(52)}<span>Country Facts</span></div>`;

function ogHome() {
  return `<!doctype html><meta charset="utf-8"><style>${OG_CSS}
.hero{position:absolute;left:64px;top:0;bottom:0;width:560px;display:flex;flex-direction:column;justify-content:center}
h1{font-size:132px;font-weight:800;letter-spacing:-.03em;line-height:.98}
p{font-size:36px;color:#9aa2ad;margin-top:30px;line-height:1.3}
.big{position:absolute;left:640px;top:35px}
.brand{display:none}.url{left:64px}
</style><div class="accent"></div><div class="hero"><h1>Country<br>Facts</h1><p>Explore countries, browse the map, and test what you know.</p></div><div class="big">${globeSvg(560, { glow: true })}</div><div class="url">countryfacts.app</div>`;
}

function ogCountry(country) {
  const name = displayName(country);
  const flag = fs.readFileSync(path.join(ROOT, country.flags.svg), "utf8");
  const flagUri = `data:image/svg+xml;base64,${Buffer.from(flag).toString("base64")}`;
  const map = buildMap(country, true);
  // The name stays in the flag's column (470px), on one line or two: the largest size that fits.
  const COLUMN = 470;
  const wrap = (size) => {
    const lines = [""];
    for (const word of name.split(" ")) {
      const line = lines.at(-1);
      const next = line ? `${line} ${word}` : word;
      if (!line || next.length * size * 0.6 <= COLUMN) lines[lines.length - 1] = next;
      else lines.push(word);
    }
    return lines;
  };
  let size = 96;
  // Two lines must also fit above the bottom edge, so they are capped at 64px.
  const fits = (px) => {
    const lines = wrap(px);
    return lines.every((l) => l.length * px * 0.6 <= COLUMN) && (lines.length === 1 || (lines.length === 2 && px <= 64));
  };
  while (size > 40 && !fits(size)) size -= 2;
  const nameHtml = wrap(size).map(esc).join("<br>");
  return `<!doctype html><meta charset="utf-8"><style>${OG_CSS}
.flag{position:absolute;left:64px;top:140px;width:470px;height:290px;display:flex;align-items:center;justify-content:center}
.flag img{max-width:470px;max-height:290px;border-radius:12px;box-shadow:0 10px 36px rgba(0,0,0,.55);outline:2px solid rgba(255,255,255,.14)}
h1{position:absolute;left:64px;top:462px;width:${COLUMN}px;white-space:nowrap;font-size:${size}px;font-weight:800;letter-spacing:-.02em;line-height:1.05}
.map{position:absolute;left:600px;top:120px;width:540px;height:337.5px;border-radius:18px;overflow:hidden;box-shadow:0 10px 36px rgba(0,0,0,.5);outline:2px solid rgba(255,255,255,.14)}
.map svg{width:540px;height:337.5px;display:block}
.url{left:auto;right:64px;bottom:40px;font-size:22px}
</style><div class="accent"></div>${OG_BRAND}
<div class="flag"><img src="${flagUri}"></div><h1>${nameHtml}</h1><div class="map">${map}</div><div class="url">countryfacts.app</div>`;
}

// The preview card of a regional map: its name, and the map itself (light version) on its ocean color, in the same dark style.
function ogMap({ id, name, kind = "Political map" }) {
  const page = read(`maps/${id}/index.html`);
  const svg = page.match(/<svg class="map-svg"[\s\S]*?<\/svg>\s*<\/button>/)[0].replace(/\s*<\/button>$/, "");
  const [, vw, vh] = svg.match(/viewBox="0 0 (\d+) (\d+)"/).map(Number);
  const BOX_W = 600, BOX_H = 534, k = Math.min(BOX_W / vw, BOX_H / vh);
  const COLUMN = 430;
  const wrap = (size) => {
    const lines = [""];
    for (const word of name.split(" ")) {
      const line = lines.at(-1), next = line ? `${line} ${word}` : word;
      if (!line || next.length * size * 0.58 <= COLUMN) lines[lines.length - 1] = next;
      else lines.push(word);
    }
    return lines;
  };
  let size = 92;
  while (size > 40 && (wrap(size).length > 3 || wrap(size).some((l) => l.length * size * 0.58 > COLUMN))) size -= 2;
  const css = read("maps/maps.css");
  return `<!doctype html><meta charset="utf-8"><style>${css}${OG_CSS}
.title{position:absolute;left:64px;top:150px;width:${COLUMN}px;font-size:${size}px;font-weight:800;letter-spacing:-.02em;line-height:1.05}
.kind{position:absolute;left:64px;bottom:112px;font-size:34px;color:#9aa2ad}
.mapbox{position:absolute;left:560px;top:48px;width:${BOX_W}px;height:${BOX_H}px;border-radius:18px;overflow:hidden;background:#cfe6f2;display:flex;align-items:center;justify-content:center;box-shadow:0 10px 36px rgba(0,0,0,.5);outline:2px solid rgba(255,255,255,.14)}
.mapbox .map-svg{display:block;width:${Math.round(vw * k)}px;height:${Math.round(vh * k)}px}
</style><div class="accent"></div>${OG_BRAND}
<div class="title">${wrap(size).map(esc).join("<br>")}</div><div class="kind">${esc(kind)}</div><div class="maps-page mapbox">${svg}</div><div class="url">countryfacts.app</div>`;
}

function renderOgImages(cards) {
  // cards: Map of "og/<name>.png" -> html. Redraws only the cards whose hash changed.
  const manifestFile = path.join(ROOT, OG_NAME);
  const manifest = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, "utf8")) : {};
  const todo = [];
  for (const [file, html] of cards) {
    const h = hash(html);
    if (manifest[file] !== h || !fs.existsSync(path.join(ROOT, file))) todo.push([file, html, h]);
  }
  if (!todo.length) return 0;
  if (!CHROME) throw new Error("Google Chrome is needed to draw the preview images. Install it or set CHROME_PATH.");
  fs.mkdirSync(path.join(ROOT, OG_DIR), { recursive: true });
  const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "og-"));
  try {
    for (const [file, html, h] of todo) {
      const src = path.join(tmp, "card.html");
      fs.writeFileSync(src, html);
      const out = path.join(ROOT, file);
      execFileSync(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1", `--window-size=${OG_W},${OG_H}`, `--screenshot=${out}`, `--user-data-dir=${path.join(tmp, "profile")}`, "file://" + src], { stdio: "ignore", timeout: 60000 });
      if (!fs.existsSync(out)) throw new Error(`Chrome did not write ${file}`);
      manifest[file] = h;
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(manifestFile, JSON.stringify(sorted, null, 2) + "\n");
  return todo.length;
}

// ---------- page ----------

const styleHash = hash(read("style.css"));
const pageCssHash = hash(read("country-page.css"));
const updatedAt = new Date(meta.updatedAt);
const updatedDay = updatedAt.toISOString().slice(0, 10);
const updatedLong = updatedAt.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

const THEME_SNIPPET = `try{var s=localStorage.getItem(${JSON.stringify(DARK_MODE_KEY)});var d=s===null?matchMedia("(prefers-color-scheme: dark)").matches:s==="true";document.documentElement.classList.toggle("dark",d)}catch(e){}`;
const TOGGLE_SNIPPET = `(function(){var b=document.getElementById("dark-mode-toggle"),i=document.getElementById("dark-mode-icon"),r=document.documentElement;function sync(){var d=r.classList.contains("dark");b.setAttribute("aria-pressed",String(d));i.textContent=d?"\\u2600\\uFE0F":"\\uD83C\\uDF19"}sync();b.addEventListener("click",function(){var d=!r.classList.contains("dark");r.classList.toggle("dark",d);try{localStorage.setItem(${JSON.stringify(DARK_MODE_KEY)},String(d))}catch(e){}sync()})})();`;

const footer = (up) => `<footer class="site-footer">
    <p>Data last updated: ${esc(updatedLong)}</p>
    <p class="data-credits">
      Data:
      <a href="https://countries.dev" target="_blank" rel="noopener">countries.dev</a>
      (<a href="https://www.geonames.org" target="_blank" rel="noopener">GeoNames</a>),
      <a href="https://www.cia.gov/the-world-factbook/" target="_blank" rel="noopener">CIA World Factbook</a>,
      <a href="https://data.worldbank.org" target="_blank" rel="noopener">World Bank</a>,
      <a href="https://www.naturalearthdata.com" target="_blank" rel="noopener">Natural Earth</a>,
      <a href="https://flagicons.lipis.dev" target="_blank" rel="noopener">flag-icons</a>.
    </p>
    <p class="footer-feedback"><a href="${up}maps/">Maps</a> <span aria-hidden="true">·</span> <a href="mailto:hello@countryfacts.app">Send feedback</a> <span aria-hidden="true">·</span> <a href="https://ko-fi.com/countryfacts" target="_blank" rel="noopener">☕ Support Country Facts</a></p>
  </footer>`;

// The top navigation: the same three tabs as the app's (index.html), as plain links, for the static pages. `current` marks the page's own tab.
const siteNav = (up, current) => `<nav class="section-nav" aria-label="Site sections">
      <a href="${up}">Explore</a>
      <a href="${up}?section=quiz">Quiz</a>
      <a href="${up}maps/"${current === "maps" ? ' aria-current="page"' : ""}>Maps</a>
      <a href="https://www.etsy.com/shop/CountryFacts" target="_blank" rel="noopener">Posters&nbsp;<span aria-hidden="true">&#8599;&#xFE0E;</span></a>
    </nav>`;

// `absolute` is for the 404 page, which GitHub Pages serves at any address: its links and files are written from the site root URL, it has no
// canonical address, and it is always noindex.
function shell({ depth, title, description, canonical, jsonLd, body, ogImage, ogAlt, absolute = false }) {
  const up = absolute ? `${BASE_URL}/` : "../".repeat(depth);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}" />
${canonical ? `  <link rel="canonical" href="${esc(canonical)}" />` : ""}${INDEXABLE && !absolute ? "" : '\n  <meta name="robots" content="noindex" />'}
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="${SITE_NAME}" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(description)}" />
${canonical ? `  <meta property="og:url" content="${esc(canonical)}" />\n` : ""}${socialTags({ title, description, image: ogImage, alt: ogAlt })}
  <link rel="icon" type="image/png" sizes="32x32" href="${up}favicon-32.png" />
  <link rel="icon" type="image/png" sizes="192x192" href="${up}favicon-192.png" />
  <link rel="apple-touch-icon" href="${up}apple-touch-icon.png" />
  <script>${THEME_SNIPPET}</script>
  <link rel="stylesheet" href="${up}style.css?v=${styleHash}" />
  <link rel="stylesheet" href="${up}country-page.css?v=${pageCssHash}" />${
    jsonLd ? `\n  <script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script>` : ""
  }
</head>
<body>
  <header class="app-header">
    <div class="app-header-text">
      <a class="site-title" href="${up}">${SITE_NAME}</a>
      <p class="app-subtitle">Explore countries, browse the map, and test what you know.</p>
    </div>
    <button id="dark-mode-toggle" type="button" aria-pressed="false" title="Toggle dark mode">
      <span id="dark-mode-icon" aria-hidden="true">🌙</span>
    </button>
  </header>
${body}
  ${footer(up)}
  <script>${TOGGLE_SNIPPET}</script>
${ANALYTICS_SNIPPET}
</body>
</html>
`;
}

const GOLAN_NOTE = "The Golan Heights, captured from Syria in 1967 and annexed by Israel in 1981, is internationally recognized as Syrian territory; a few countries, including the United States, recognize it as part of Israel.";
// One-off sentences shown under a country's intro (keyed by alpha3).
const COUNTRY_NOTES = {
  UKR: "Crimea has been occupied by Russia since 2014; its annexation is not internationally recognized.",
  ISR: GOLAN_NOTE,
  SYR: GOLAN_NOTE,
};

function countryPage(country) {
  const name = displayName(country);
  const slug = slugOf.get(country.alpha3Code);
  const code = country.alpha2Code.toLowerCase();
  const chips = borderCountries(country);
  const gdp = country.gdp;
  const showNative = country.nativeName && country.nativeName !== name && country.nativeName !== country.name;
  const canonical = `${BASE_URL}/country/${slug}/`;
  const title = `${name}: Capital, Population, Languages & Facts | ${SITE_NAME}`;
  const description = metaDescription(country, name, chips);

  const chipMarkup = chips
    .map((b) => {
      const label = `${esc(b.name)}${b.via ? ` <span class="chip-via">via ${esc(b.via)}</span>` : ""}`;
      // A sovereign country links to its page (by slug, even under --only, where the other pages are simply not rebuilt); anything else
      // (Western Sahara, Kosovo, a territory) opens the app with that entry selected, the same ?country= link the page's own app button uses.
      if (slugOf.has(b.code)) return `<a class="border-chip" href="../${slugOf.get(b.code)}/">${label}</a>`;
      const target = byAlpha3.get(b.code);
      return `<a class="border-chip" href="../../?country=${esc((target.alpha2Code || target.alpha3Code).toLowerCase())}">${label}</a>`;
    })
    .join("");
  const bordersMarkup = chips.length
    ? `<div class="borders-section"><h2 class="stat-heading">Bordering countries</h2><div class="borders-list">${chipMarkup}</div></div>`
    : `<div class="borders-section"><h2 class="stat-heading">Bordering countries</h2><p class="no-borders">${esc(T.sentenceName(country))} has no land borders.</p></div>`;

  const stat = (label, value) => `<div class="stat"><dt>${label}</dt><dd>${value}</dd></div>`;
  const facts = [
    stat("Capital", esc(country.capital || "N/A")),
    stat("Population", `${T.formatPopulation(country.population)}${country.populationYear ? ` <span class="stat-note">(${country.populationYear})</span>` : ""}`),
    stat("Region", esc(T.formatRegion(country))),
    stat("Area", T.formatArea(country.area)),
    stat("Demonym", esc(country.demonym || "N/A")),
    stat("Languages", country.languages?.length ? esc(country.languages.map((l) => l.name).join(", ")) : "N/A"),
    stat("Form of Government", esc(T.formatGovernment(country))),
    stat("Religion", T.formatReligions(country.religions, country)),
    stat("Currency", esc(T.formatCurrencies(T.getCurrencies(country)))),
    stat("GDP", `${gdp ? T.formatGdp(gdp) : T.missingGdp(country)}${gdp ? ` <span class="stat-note">(${gdp.year})</span>` : ""}`),
  ].join("\n          ");

  const map = buildMap(country);
  const peers = built
    .filter((c) => c !== country && c.subregion && c.subregion === country.subregion)
    .slice(0, 12);
  const peersMarkup = peers.length
    ? `<section class="page-card"><h2>More in ${esc(country.subregion)}</h2><div class="borders-list">${peers
        .map((c) => `<a class="border-chip" href="../${slugOf.get(c.alpha3Code)}/">${esc(displayName(c))}</a>`)
        .join("")}</div></section>`
    : "";

  // "See Germany on the Europe map →", or for a country on two maps "See Egypt on the Africa map → or the Middle East map →".
  const mapLinks = mapsOf(country)
    .map((m, i) => `<a href="../../maps/${m.id}/">${i === 0 ? `See ${esc(T.nameWithThe(country))} on the ` : "the "}${esc(m.name)} map <span aria-hidden="true">→</span></a>`)
    .join(' <span class="map-link-or">or</span> ');

  // Pilot: "See Germany in more detail" for countries listed in site.config.json "detailPages" (their pages are built by build-country-details.mjs, noindex).
  const detailsLink = DETAIL_PAGES.includes(slugOf.get(country.alpha3Code)) ? `<p class="map-link details-link"><a href="details/">See ${esc(T.nameWithThe(country))} in more detail <span aria-hidden="true">→</span></a></p>` : "";

  // Where the locator draws a hatched (disputed) area in its frame, a line under it says so; decided from the drawn map, so it follows the data.
  const mapNote = map && map.includes('class="map-disputed"') ? `<p class="map-note">Hatched areas are disputed.</p>` : "";

  const app = `../../?country=${code}`;
  const body = `  <main class="country-page">
    ${siteNav("../../")}
    <nav class="crumbs" aria-label="Breadcrumb"><a href="../../">${SITE_NAME}</a> <span aria-hidden="true">›</span> <a href="../">Countries</a> <span aria-hidden="true">›</span> <span>${esc(name)}</span></nav>
    <article class="fact-card">
      <div class="card-header">
        <img class="flag" src="../../${esc(country.flags.svg)}" alt="Flag of ${esc(T.nameWithThe(country))}" width="64" height="43" />
        <div>
          <h1>${esc(name)}</h1>
          ${showNative ? `<p class="native-name">${esc(country.nativeName)}</p>` : ""}
        </div>
      </div>
      <div class="card-body">
        <p class="intro">${esc(introText(country, name))}</p>${COUNTRY_NOTES[country.alpha3Code] ? `\n        <p class="intro">${esc(COUNTRY_NOTES[country.alpha3Code])}</p>` : ""}
        <dl class="stats-grid">
          ${facts}
        </dl>
        ${bordersMarkup}
      </div>
    </article>
    ${map ? `<section class="page-card"><h2>Where is ${esc(T.nameWithThe(country))}?</h2>${map}${mapNote}<p class="map-link">${mapLinks}</p>${detailsLink}</section>` : ""}
    <section class="page-card cta">
      <h2>Explore and practice</h2>
      <div class="cta-links">
        <a class="quiz-btn-primary" href="${app}&amp;view=globe">See ${esc(T.nameWithThe(country))} on the globe</a>
        <a class="quiz-btn-secondary" href="${app}&amp;view=map">Flat map</a>
        <a class="quiz-btn-secondary" href="../../?section=quiz">Take a quiz</a>
      </div>
    </section>
    ${peersMarkup}
  </main>`;

  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "Country",
      name,
      ...(showNative ? { alternateName: country.nativeName } : {}),
      url: canonical,
      image: `${BASE_URL}/${country.flags.svg}`,
      description,
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: SITE_NAME, item: `${BASE_URL}/` },
        { "@type": "ListItem", position: 2, name: "Countries", item: `${BASE_URL}/country/` },
        { "@type": "ListItem", position: 3, name, item: canonical },
      ],
    },
  ];
  return shell({ depth: 2, title, description, canonical, jsonLd, body, ogImage: `og/${slug}.png`, ogAlt: `The flag of ${T.nameWithThe(country)} beside a map showing where ${T.nameWithThe(country)} is, under the Country Facts name.` });
}

function indexPage() {
  const regions = [...new Set(built.map((c) => c.region))].sort();
  const regionId = (region) => `region-${slugify(region)}`;
  const inRegion = (region) => built.filter((c) => c.region === region);
  const jumps = `<nav class="region-jumps" aria-label="Jump to a continent">${regions
    .map((region) => `<a href="#${regionId(region)}">${esc(region)} <span>${inRegion(region).length}</span></a>`)
    .join("")}</nav>`;
  const sections = regions
    .map((region) => {
      const items = inRegion(region)
        .map(
          (c) =>
            `<li><a href="${slugOf.get(c.alpha3Code)}/"><img class="list-flag" src="../${esc(c.flags.svg)}" alt="" width="20" height="14" loading="lazy" />${esc(displayName(c))}</a></li>`
        )
        .join("");
      return `<section class="page-card" id="${regionId(region)}"><h2>${esc(region)}</h2><ul class="country-list">${items}</ul></section>`;
    })
    .join("\n    ");
  const canonical = `${BASE_URL}/country/`;
  const title = `All Countries: Facts, Capitals & Populations | ${SITE_NAME}`;
  const description = `Facts for ${built.length} countries: capital, population, languages, religion and neighbours, each with a flag and map.`;
  const body = `  <main class="country-page">
    ${siteNav("../")}
    <nav class="crumbs" aria-label="Breadcrumb"><a href="../">${SITE_NAME}</a> <span aria-hidden="true">›</span> <span>Countries</span></nav>
    <h1 class="index-title">Countries of the world</h1>
    ${jumps}
    ${sections}
  </main>`;
  return shell({ depth: 1, title, description, canonical, body, ogImage: "og/home.png", ogAlt: HOME_CARD_ALT });
}

// The "More maps" hub (/maps/): a card for each regional map, then one for each themed map such as population density (thumbnails
// from scripts/build-map-thumbs.mjs). Each map's page is written by scripts/build-maps.mjs or its own script.
function mapsHubPage() {
  for (const { id } of ALL_MAPS) {
    for (const theme of ["light", "dark"]) {
      if (!fs.existsSync(path.join(ROOT, `maps/thumbs/${id}-${theme}.webp`))) throw new Error(`Missing maps/thumbs/${id}-${theme}.webp. Run: node scripts/build-map-thumbs.mjs`);
    }
  }
  const cards = ALL_MAPS.map(
    ({ id, name, blurb }) => `<li><a class="hub-card" href="${id}/">
        <img class="hub-thumb hub-thumb-light" src="thumbs/${id}-light.webp" alt="" width="640" height="480" loading="lazy" decoding="async" />
        <img class="hub-thumb hub-thumb-dark" src="thumbs/${id}-dark.webp" alt="" width="640" height="480" loading="lazy" decoding="async" />
        <span class="hub-card-body"><span class="hub-card-title">${esc(name)}</span><span class="hub-card-text">${esc(blurb)}</span></span>
      </a></li>`
  ).join("\n      ");
  const canonical = `${BASE_URL}/maps/`;
  const title = `Political Maps of the World by Region | ${SITE_NAME}`;
  const description = `Labeled political maps of ${MAP_REGIONS.length} world regions, each with every country, capital city and sea named, and a world map of population density.`;
  const body = `  <main class="country-page maps-hub">
    ${siteNav("../", "maps")}
    <nav class="crumbs" aria-label="Breadcrumb"><a href="../">${SITE_NAME}</a> <span aria-hidden="true">›</span> <span>Maps</span></nav>
    <h1 class="index-title">Maps</h1>
    <p class="hub-intro">Labeled political maps of every region of the world, with each country, capital city and sea named. Pick a region to open its map, or see how crowded each country is on the population density map.</p>
    <ul class="hub-grid">
      ${cards}
    </ul>
  </main>`;
  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: SITE_NAME, item: `${BASE_URL}/` },
        { "@type": "ListItem", position: 2, name: "Maps", item: canonical },
      ],
    },
  ];
  return shell({ depth: 1, title, description, canonical, jsonLd, body, ogImage: "og/home.png", ogAlt: HOME_CARD_ALT });
}


// GitHub Pages serves 404.html for any address that is not a page. It can be shown at any depth, so everything it links is absolute.
function notFoundPage() {
  const body = `  <main class="country-page not-found">
    ${siteNav(`${BASE_URL}/`, null)}
    <h1 class="index-title">Page not found</h1>
    <p class="hub-intro">There is no page at this address. It may have moved, or the link may have a typo. Try one of these instead:</p>
    <div class="not-found-links">
      <a class="quiz-btn-primary" href="${BASE_URL}/">Country Facts home</a>
      <a class="quiz-btn-secondary" href="${BASE_URL}/maps/">Browse the maps</a>
      <a class="quiz-btn-secondary" href="${BASE_URL}/country/">All countries</a>
    </div>
  </main>`;
  return shell({ depth: 0, absolute: true, title: `Page not found | ${SITE_NAME}`, description: "That page doesn't exist. Go to the Country Facts home page, the maps, or the list of countries.", canonical: null, body, ogImage: "og/home.png", ogAlt: HOME_CARD_ALT });
}

// lastmod is the day a page's content last changed: scripts/sitemap-lastmod.json remembers each page's hash and the day it was first seen with that
// content, so rebuilding unchanged pages keeps their date and a changed page gets today's.
const LASTMOD_FILE = "scripts/sitemap-lastmod.json";
let lastmodManifest = null;
function sitemap() {
  const pages = [
    ["", "index.html"],
    ["country/", "country/index.html"],
    ["maps/", "maps/index.html"],
    ...ALL_MAPS.map((m) => [`maps/${m.id}/`, `maps/${m.id}/index.html`]),
    ...built.map((c) => [`country/${slugOf.get(c.alpha3Code)}/`, `country/${slugOf.get(c.alpha3Code)}/index.html`]),
  ];
  const before = fs.existsSync(path.join(ROOT, LASTMOD_FILE)) ? JSON.parse(read(LASTMOD_FILE)) : {};
  const today = new Date().toISOString().slice(0, 10);
  const next = {};
  const urls = pages.map(([p, file]) => {
    const h = hash(outputs.get(file) ?? read(file)); // the regional maps are written by build-maps.mjs, so they are read from disk
    next[file] = before[file]?.hash === h ? before[file] : { hash: h, lastmod: today };
    return `  <url><loc>${esc(`${BASE_URL}/${p}`)}</loc><lastmod>${next[file].lastmod}</lastmod></url>`;
  });
  lastmodManifest = next;
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>
`;
}

// While noindex, robots.txt must not block the pages (crawlers have to fetch
// them to see the tag) and doesn't advertise the sitemap.
const robots = () => `User-agent: *\nAllow: /\n${INDEXABLE ? `\nSitemap: ${BASE_URL}/sitemap.xml\n` : ""}`;

// ---------- write ----------

let outputs_index; // index.html with its robots block updated

// index.html is hand-written, so the build only rewrites its robots block, keeping
// the whole site's indexing on the one `indexable` setting.
{
  const html = read("index.html");
  const block = /(<!-- robots:start[^>]*-->\n)[\s\S]*?(  <!-- robots:end -->)/;
  if (!block.test(html)) throw new Error("index.html is missing its <!-- robots:start --> / <!-- robots:end --> block");
  const social = /(<!-- social:start[^>]*-->\n)[\s\S]*?(  <!-- social:end -->)/;
  if (!social.test(html)) throw new Error("index.html is missing its <!-- social:start --> / <!-- social:end --> block");
  const homeTitle = `${SITE_NAME}: facts, maps and quizzes for every country`;
  const homeDescription = "Capital, population, languages, religion and borders for every country, on a flat map and a 3D globe, with regional maps and quizzes to test what you know.";
  const homeUrl = `${BASE_URL}/`;
  const tags = [
    `<meta name="description" content="${esc(homeDescription)}" />`,
    `<link rel="canonical" href="${homeUrl}" />`,
    `<meta property="og:url" content="${homeUrl}" />`,
    socialTags({ title: homeTitle, description: homeDescription, image: "og/home.png", alt: HOME_CARD_ALT }),
  ].join("\n  ");
  outputs_index = html
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(homeTitle)}</title>`)
    .replace(block, `$1${INDEXABLE ? "" : '  <meta name="robots" content="noindex" />\n'}$2`)
    .replace(social, `$1  ${tags}\n$2`);
}
const outputs = new Map();
outputs.set("index.html", outputs_index);
outputs.set("country/index.html", indexPage());
outputs.set("maps/index.html", mapsHubPage());
for (const c of built) outputs.set(`country/${slugOf.get(c.alpha3Code)}/index.html`, countryPage(c));
outputs.set("country/world-land.svg", worldLandSvg());
outputs.set("404.html", notFoundPage());
outputs.set("sitemap.xml", sitemap());
outputs.set("robots.txt", robots());

// The preview cards: og/home.png for the homepage and country index, og/<slug>.png per country.
const ogCards = new Map([["og/home.png", ogHome()]]);
for (const c of built) ogCards.set(`og/${slugOf.get(c.alpha3Code)}.png`, ogCountry(c));
for (const m of ALL_MAPS) ogCards.set(`og/map-${m.id}.png`, ogMap(m));

if (OG_ONLY.length) {
  // Samples: draw just these cards and leave every other file alone.
  const cards = new Map([...ogCards].filter(([f]) => f === "og/home.png" || OG_ONLY.includes(path.basename(f, ".png"))));
  console.log(`Drew ${renderOgImages(cards)} preview image(s) in og/.`);
  process.exit(0);
}

if (CHECK) {
  const manifest = fs.existsSync(path.join(ROOT, OG_NAME)) ? JSON.parse(read(OG_NAME)) : {};
  for (const [file, html] of ogCards) if (manifest[file] !== hash(html) || !fs.existsSync(path.join(ROOT, file))) outputs.set(file, null);
  const stale = [...outputs].filter(([file, text]) => text === null || !fs.existsSync(path.join(ROOT, file)) || read(file) !== text).map(([f]) => f);
  if (stale.length) {
    console.error(`${stale.length} generated file(s) are out of date. Run: node scripts/build-pages.mjs`);
    process.exit(1);
  }
  console.log("Country pages are up to date.");
} else {
  // Remove pages for slugs no longer built (e.g. a country renamed in the data).
  const countryDir = path.join(ROOT, "country");
  if (fs.existsSync(countryDir)) {
    for (const entry of fs.readdirSync(countryDir, { withFileTypes: true })) {
      if (entry.isDirectory() && !outputs.has(`country/${entry.name}/index.html`)) {
        fs.rmSync(path.join(countryDir, entry.name), { recursive: true });
      }
    }
  }
  for (const [file, text] of outputs) {
    fs.mkdirSync(path.dirname(path.join(ROOT, file)), { recursive: true });
    fs.writeFileSync(path.join(ROOT, file), text);
  }
  fs.writeFileSync(path.join(ROOT, LASTMOD_FILE), JSON.stringify(Object.fromEntries(Object.entries(lastmodManifest).sort(([a], [b]) => a.localeCompare(b))), null, 2) + "\n");
  if (!NO_OG) {
    // Preview images for slugs no longer built are removed along with their manifest entries.
    const drawn = renderOgImages(ogCards);
    console.log(`Drew ${drawn} preview image(s).`);
  }
  console.log(`Wrote ${built.length} country pages, the country index, sitemap.xml and robots.txt (base URL ${BASE_URL}).`);
  // Every border chip must have a working target; a full build fails (exit 1) if one does not. See scripts/check-borders.mjs.
  if (!SPEC_ONLY.length) {
    try {
      process.stdout.write(execFileSync(process.execPath, [path.join(ROOT, "scripts/check-borders.mjs")], { encoding: "utf8" }));
    } catch (err) {
      process.stderr.write(String(err.stdout || "") + String(err.stderr || ""));
      process.exit(1);
    }
  }
}
