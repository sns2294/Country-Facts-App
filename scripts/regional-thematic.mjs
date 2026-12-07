// The Population and Terrain views of a regional map page (maps/<id>/): one page, one SVG, three views behind a Political | Population | Terrain switcher.
// Called by scripts/build-maps.mjs for the regions listed in THEMATIC below (and for their insets, which only need rasters). Everything the political view
// already placed (country names, capitals, pointer-line labels, seas, lakes) is reused in the same spot; this module adds what is particular to the new views:
//   - the two raster layers (scripts/regional-rasters.py draws them from the WorldPop and ETOPO downloads),
//   - the legends (placed where they cover no land of a country on the map and the fewest labels),
//   - up to 13 big-city dots (about 12) with names on the Population view, largest first. A city's name goes beside its dot, smaller, or on a pointer line; and when
//     a political label sits on the city's spot, that label (a pointer-line callout or a country name) is placed again on this view only, so the city is kept,
//   - hand-placed landform names on the Terrain view,
//   - the switcher, the per-view texts and the script that loads each raster only when its view is first opened.
// The CSS is in maps/maps.css ("thematic:start"). See the README, "Regional Population and Terrain views".

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { BAR_MAX, DENSITY, RELIEF, RELIEF_DARK, RELIEF_LIGHT } from "./thematic-style.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VENV_PYTHON = process.env.COUNTRY_DETAILS_PYTHON || path.join(process.env.HOME, ".cache/country-details-venv/bin/python");
// raster pixels per SVG unit. THEMATIC_RASTER_SCALE and THEMATIC_RASTER_OUT (a folder; each page gets its own <id>/ inside) redraw the rasters larger and somewhere else, for the
// poster images of scripts/reddit-maps.mjs; the committed rasters and pages are untouched.
const RASTER_SCALE = Number(process.env.THEMATIC_RASTER_SCALE) || 1;

// Places WorldPop's mosaic has no estimate for: drawn with a "no data" pattern (not a color), never given a guessed value.
const NODATA_NAMES = { GRL: "Greenland", KIR: "Kiribati", TKL: "Tokelau", SJM: "Svalbard and Jan Mayen", CCK: "the Cocos Islands" };
// Places WorldPop does give cells for, but cells that cannot be used: in R2024A (the constrained and the unconstrained mosaic alike) Thailand's 71 million people
// sit in a handful of patches (about 50 million in a box around Bangkok, whose real metropolitan area has 11 to 12 million; none in Chiang Mai, Khon Kaen or Hat Yai),
// with single cells of 408,000 people per km2. They are drawn like the places above, never with the faulty values. Remove an entry when WorldPop corrects its release.
// (scripts/regional-rasters.py stops the build if any other country's cells look like this.)
const NODATA_UNUSABLE = { THA: "Thailand" };

// Per region. landforms: [name, lon, lat, rotation in degrees (negative = rising to the right)]. exaggeration: relief vertical exaggeration (omitted: from the pixel size).
// An entry with `inset` is an inset of a page (the same code draws it in its own projection): it only needs rasters, written next to the parent's page.
export const THEMATIC = {
  europe: {
    exaggeration: 14,
    landforms: [
      ["Alps", 10.3, 46.55, 0], ["Pyrenees", 0.4, 42.75, 0], ["Carpathians", 24.6, 47.6, 0], ["Scandinavian Mountains", 13.4, 65.2, -52],
      ["Apennines", 13.0, 42.7, 48], ["Dinaric Alps", 17.6, 43.9, 36], ["Scottish Highlands", -4.7, 57.1, 0], ["Massif Central", 3.0, 45.1, 0],
      ["Balkan Mountains", 24.6, 42.85, 0], ["Cantabrian Mountains", -5.3, 43.1, 0], ["Meseta", -4.2, 40.0, 0], ["Caucasus", 42.0, 43.0, -35], ["Ural Mountains", 58.8, 58.5, -75],
      ["North European Plain", 17.5, 52.6, 0], ["East European Plain", 36.5, 54.0, 0], ["Great Hungarian Plain", 20.3, 46.7, 0],
    ],
  },
  oceania: {
    exaggeration: 22,
    landforms: [
      ["Great Dividing Range", 149.9, -31.5, -78], ["Southern Alps", 170.2, -43.6, -42], ["New Guinea Highlands", 143.6, -5.9, 0],
      ["Great Sandy Desert", 124.6, -21.4, 0], ["Gibson Desert", 125.6, -24.8, 0], ["Great Victoria Desert", 127.5, -29.0, 0], ["Simpson Desert", 137.0, -25.6, 0],
      ["Nullarbor Plain", 127.5, -31.3, 0], ["Hamersley Range", 117.5, -22.6, 0], ["MacDonnell Ranges", 133.0, -23.7, 0], ["Kimberley", 126.0, -16.4, 0],
      ["Arnhem Land", 134.5, -13.2, 0], ["Cape York Peninsula", 142.8, -13.6, -80],
    ],
  },
  africa: {
    landforms: [
      ["Atlas Mountains", -4.5, 32.2, -22], ["Sahara", 12.0, 24.0, 0], ["Ahaggar", 5.8, 23.3, 0], ["Tibesti", 17.5, 21.0, 0], ["Libyan Desert", 25.5, 27.0, 0],
      ["Nubian Desert", 33.5, 20.5, 0], ["Ethiopian Highlands", 38.8, 9.6, 0], ["Congo Basin", 23.0, -0.5, 0], ["Kalahari", 22.5, -23.5, 0],
      ["Namib Desert", 15.0, -24.5, -80], ["Drakensberg", 29.2, -29.3, -50], ["Madagascar Highlands", 46.8, -19.0, -80], ["Great Rift Valley", 35.8, -3.5, -70],
    ],
  },
  "middle-east": {
    landforms: [
      ["Zagros Mountains", 49.0, 33.0, 42], ["Taurus Mountains", 33.5, 37.1, 0], ["Elburz", 51.7, 36.3, -8], ["Caucasus", 44.0, 42.3, -15], ["Rub' al Khali", 50.5, 20.5, 0],
      ["Nafud Desert", 41.0, 28.2, 0], ["Syrian Desert", 39.5, 33.4, 0], ["Anatolian Plateau", 34.0, 39.2, 0], ["Asir Mountains", 42.6, 18.5, -80], ["Yemen Highlands", 44.2, 14.6, 0],
      ["Sinai", 33.8, 29.0, 0], ["Iranian Plateau", 55.5, 32.5, 0], ["Hejaz", 38.5, 24.0, -75],
    ],
  },
  "central-asia": {
    landforms: [
      ["Tian Shan", 78.5, 42.0, -12], ["Pamir", 72.6, 38.3, 0], ["Altai", 86.0, 49.5, 0], ["Hindu Kush", 68.5, 35.4, -32], ["Kopet Dag", 58.0, 37.7, -25],
      ["Karakum Desert", 59.5, 40.0, 0], ["Kyzylkum Desert", 64.5, 42.3, 0], ["Kazakh Steppe", 68.0, 49.5, 0], ["Ustyurt Plateau", 56.0, 44.0, 0],
      ["Taklamakan Desert", 82.5, 38.8, 0], ["Fergana Valley", 71.4, 40.6, 0], ["Betpak-Dala", 70.5, 46.0, 0],
    ],
  },
  "south-asia": {
    landforms: [
      ["Himalayas", 84.5, 28.4, 12], ["Karakoram", 76.5, 35.7, 28], ["Hindu Kush", 70.8, 35.6, -38], ["Western Ghats", 75.0, 14.5, 78], ["Eastern Ghats", 79.8, 15.0, -45],
      ["Deccan Plateau", 77.8, 17.5, 0], ["Thar Desert", 71.5, 27.0, 0], ["Ganges Plain", 80.5, 26.4, 0], ["Aravalli Range", 74.3, 25.3, -50],
      ["Tibetan Plateau", 85.5, 32.8, 0], ["Sulaiman Range", 69.6, 30.5, -80], ["Arakan Yoma", 94.2, 20.0, -78], ["Balochistan", 65.0, 28.3, 0],
    ],
  },
  "east-asia": {
    landforms: [
      ["Tibetan Plateau", 89.0, 33.0, 0], ["Tian Shan", 81.5, 42.4, -10], ["Altai", 91.0, 48.2, 0], ["Gobi Desert", 105.0, 43.3, 0], ["Taklamakan Desert", 83.0, 38.5, 0],
      ["Loess Plateau", 109.0, 36.2, 0], ["Sichuan Basin", 105.3, 30.5, 0], ["North China Plain", 115.5, 35.0, 0], ["Greater Khingan", 121.5, 49.0, -78],
      ["Changbai Mountains", 128.2, 42.0, 0], ["Kunlun", 87.0, 36.2, -12], ["Qinling", 108.2, 33.7, 0], ["Yunnan Plateau", 102.8, 25.4, 0],
    ],
  },
  "southeast-asia": {
    landforms: [
      ["Annamite Range", 106.0, 16.3, 62], ["Arakan Yoma", 94.4, 20.0, -78], ["Tenasserim Hills", 98.9, 13.0, 78], ["Barisan Mountains", 101.2, -1.6, 42],
      ["Shan Plateau", 98.0, 21.8, 0], ["Khorat Plateau", 103.0, 15.6, 0], ["Cordillera Central", 120.9, 17.0, -80], ["Bornean Highlands", 115.5, 1.5, 0],
      ["New Guinea Highlands", 139.0, -4.4, 0], ["Central Plain", 100.4, 15.3, 0], ["Mekong Delta", 105.6, 9.9, 0],
    ],
  },
  "north-america": {
    landforms: [
      ["Rocky Mountains", -114.5, 50.0, 52], ["Appalachians", -80.5, 37.5, -40], ["Sierra Nevada", -119.3, 37.3, 48], ["Cascade Range", -121.8, 45.5, 80], ["Great Plains", -100.5, 42.0, 0],
      ["Canadian Shield", -88.0, 52.5, 0], ["Sierra Madre Occidental", -105.8, 26.5, 52], ["Sierra Madre Oriental", -100.4, 25.0, 45], ["Yucatán Peninsula", -89.0, 20.0, 0],
      ["Alaska Range", -150.5, 63.3, -12], ["Brooks Range", -152.0, 68.0, 0], ["Great Basin", -116.5, 40.0, 0], ["Colorado Plateau", -110.5, 37.0, 0], ["Mackenzie Mountains", -131.0, 63.5, 40],
    ],
  },
  "central-america-caribbean": {
    landforms: [
      ["Sierra Madre de Chiapas", -92.4, 15.7, -42], ["Guatemalan Highlands", -90.9, 15.0, 0], ["Cordillera Central", -84.3, 9.8, -20], ["Cordillera Central", -70.7, 19.0, 0],
      ["Sierra Maestra", -76.8, 20.0, 0], ["Yucatán Peninsula", -88.6, 19.4, 0], ["Mosquito Coast", -84.0, 14.3, 0], ["Blue Mountains", -76.6, 18.1, 0],
    ],
  },
  "south-america": {
    landforms: [
      ["Andes", -69.2, -27.5, -85], ["Andes", -76.2, -2.5, -62], ["Amazon Basin", -62.0, -4.5, 0], ["Guiana Highlands", -62.5, 5.0, 0], ["Brazilian Highlands", -47.5, -15.0, 0],
      ["Pantanal", -56.8, -17.8, 0], ["Gran Chaco", -61.0, -24.0, 0], ["Pampas", -62.0, -34.5, 0], ["Patagonia", -69.5, -44.0, 0], ["Atacama Desert", -69.0, -22.5, -86],
      ["Altiplano", -68.2, -17.5, 0], ["Llanos", -68.0, 7.0, 0],
    ],
  },
  // insets: rasters only (their labels are the inset's own, drawn by the political code)
  "middle-east-levant": { inset: { prefix: "levant-" } },
  "north-america-hawaii": { inset: { prefix: "hawaii-" } },
  "central-america-caribbean-lesser-antilles": { inset: { prefix: "lesser-antilles-" } },
  "south-america-galapagos": { inset: { prefix: "galapagos-" } },
};

const DEBUG = Boolean(process.env.TH_DEBUG);
const VIEWS = ["political", "population", "terrain"];

export function buildThematic(ctx) {
  const { id, R, WIDTH, HEIGHT, SCALE, X0, Y0, shapes, COLOURED, disputedGroups, labelOut, capOut, calloutOut, seaOut, lakeOut, textWidth, CAP_SIZE, CALL_SIZE, CALL_LINE, LINE_H, countryAtMask, esc, f1, project, refitLabel, labelText, insetBox, rastersRequested } = ctx;
  const T = THEMATIC[id];
  const isInset = Boolean(T.inset);
  const parentId = isInset ? Object.keys(THEMATIC).filter((k) => !THEMATIC[k].inset && id.startsWith(k)).sort((a, b) => b.length - a.length)[0] : id;
  const prefix = isInset ? T.inset.prefix : "";
  const outDir = path.join(ROOT, "maps", parentId);
  const dataFile = path.join(ROOT, "map-data/regional-thematic", `${id}.json`);
  const memberSet = new Set(COLOURED);
  const noData = new Set([...Object.keys(NODATA_NAMES), ...Object.keys(NODATA_UNUSABLE)].filter((a) => shapes.has(a)));
  const FILES = ["population-light", "population-dark", "terrain-light", "terrain-dark"].map((f) => prefix + f);

  // ---------- rasters (only on request: they need the raw downloads) ----------
  if (rastersRequested) {
    const polysOf = (a3s) => a3s.filter((a) => shapes.has(a)).flatMap((a) => shapes.get(a).map((p) => p.rings));
    const cfg = {
      id, outDir: process.env.THEMATIC_RASTER_OUT ? path.join(process.env.THEMATIC_RASTER_OUT, parentId) : outDir, prefix, vectorsOut: isInset ? null : dataFile,
      frame: { lon0: R.lon0, lat0: R.lat0, minX: -X0, maxY: Y0, scale: SCALE, width: WIDTH, height: HEIGHT, rasterScale: RASTER_SCALE },
      sources: { population: "raw/worldpop/global_pop_2024_CN_1km_R2024A_v1.tif", elevation: "raw/etopo/ETOPO_2022_v1_60s_N90W180_surface.tif" },
      density: DENSITY, relief: { ...RELIEF, exaggeration: T.exaggeration || null },
      masks: { land: [...polysOf([...shapes.keys()]), ...disputedGroups.flatMap((g) => g.shapes.map((p) => p.rings))], noData: polysOf([...noData]) },
    };
    fs.mkdirSync(path.dirname(dataFile), { recursive: true });
    const cfgFile = path.join(process.env.TMPDIR || "/tmp", `regional-rasters-${id}.json`);
    fs.writeFileSync(cfgFile, JSON.stringify(cfg));
    execFileSync(VENV_PYTHON, ["-I", path.join(ROOT, "scripts/regional-rasters.py"), cfgFile], { cwd: ROOT, stdio: "inherit" });
    fs.unlinkSync(cfgFile);
  }
  for (const f of FILES) if (!fs.existsSync(path.join(outDir, `${f}.webp`))) throw new Error(`Missing maps/${parentId}/${f}.webp: run with --rasters`);
  const image = (kind) => `<g class="th-layer th-${kind}"><image class="raster" data-light="${prefix}${kind}-light.webp" data-dark="${prefix}${kind}-dark.webp" x="0" y="0" width="${WIDTH}" height="${HEIGHT}" preserveAspectRatio="none" /></g>`;
  const rasters = `${image("population")}\n      ${image("terrain")}`;
  if (isInset) return { rasters, views: "", seaHide: new Map(), moved: new Map(), noData };
  // Natural Earth's city data, cleaned: a metropolitan figure that no other figure supports is not used (Amaravati: 5.8 million metropolitan, 103,000 for the
  // city itself, no third figure: it is a new capital under construction), and a name that reads oddly is replaced by the plain one.
  const KEEP_CITY = new Set(["Mexico City", "Kuwait City", "Guatemala City", "Panama City", "Quebec City", "Ho Chi Minh City"]); // "City" is part of the official name
  const NAME_FIX = { "Ciudad Madero Tamaulipas": "Tampico", "León de Los Aldama": "León" };
  const places = JSON.parse(fs.readFileSync(dataFile, "utf8")).cities.map((c) => {
    const pm = c.popMin || 0, po = c.popOther || 0, shaky = pm < 200000 && po < 0.4 * c.pop; // a small city figure and nothing else near the metropolitan one
    let name = NAME_FIX[c.name] || c.name;
    if (!KEEP_CITY.has(name) && c.native && c.native !== name && [`${c.native} City`, `${c.native} County`].includes(name)) name = c.native; // "Puebla City" -> "Puebla", "Yarkant County" -> "Shache"
    const plain = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (c.native && c.native !== name && plain(c.native) === name && plain(name) === name && c.native !== "Montréal" && !/[ĀāĒēĪīŌōŪū]/.test(c.native)) name = c.native; // "Medellin" -> "Medellín" (the local spelling, as the site's country names use)
    return { ...c, name, pop: shaky ? Math.max(pm, po) : c.pop, shaky };
  }).filter((c) => c.pop >= 300000);

  // ---------- geometry: oriented rectangles {cx, cy, w, h, a} (a in radians), tested exactly (separating axes) ----------
  const rect = (cx, cy, w, h, a = 0) => ({ cx, cy, w, h, a });
  const fromBox = (b) => rect((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, b[2] - b[0], b[3] - b[1]);
  const corners = (r) => { const c = Math.cos(r.a), s = Math.sin(r.a), hw = r.w / 2, hh = r.h / 2; return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => [r.cx + x * c - y * s, r.cy + x * s + y * c]); };
  const aabb = (r) => { const k = corners(r), xs = k.map((p) => p[0]), ys = k.map((p) => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
  const hit = (p, q, m = 0) => { // do the two rectangles come within m of each other?
    const cp = corners(p), cq = corners(q);
    for (const r of [p, q]) for (const [ax, ay] of [[Math.cos(r.a), Math.sin(r.a)], [-Math.sin(r.a), Math.cos(r.a)]]) {
      const pa = cp.map(([x, y]) => x * ax + y * ay), pb = cq.map(([x, y]) => x * ax + y * ay);
      if (Math.max(...pa) + m < Math.min(...pb) || Math.max(...pb) + m < Math.min(...pa)) return false;
    }
    return true;
  };
  const segRect = (x0, y0, x1, y1, pad = 1) => rect((x0 + x1) / 2, (y0 + y1) / 2, Math.hypot(x1 - x0, y1 - y0) + pad, pad * 2, Math.atan2(y1 - y0, x1 - x0)); // a pointer line, as a thin rectangle
  const frameOk = (r) => { const b = aabb(r); return b[0] >= 6 && b[1] >= 6 && b[2] <= WIDTH - 6 && b[3] <= HEIGHT - 6; };
  const landAt = (x, y) => { for (const [dx, dy] of [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]]) { const c = countryAtMask(x + dx, y + dy); if (c) return c; } return 0; };

  // ---------- every box the political view already uses; `owner` is the thing that can be moved (a callout, a country name) ----------
  const base = []; // { r, owner, kind }: kind "label" and "callout" can be placed again; the rest stay
  const put = (list, r, owner, kind) => list.push({ r, owner, kind });
  for (const l of labelOut) {
    const w = Math.max(...l.lines.map((t) => textWidth(t, l.size, 0.05))), h = l.lines.length * l.size * LINE_H;
    // (a name on several lines is drawn above its spot: the lines' own dy replaces the text's dy, so the block sits about half a cap height higher)
    const up = l.lines.length > 1 ? l.size * 0.36 : 0;
    put(base, rect(l.x + Math.sin(l.angle || 0) * up, l.y - Math.cos(l.angle || 0) * up, w, h, l.angle || 0), l, l.leader ? "fixed" : "label");
    if (l.leader) put(base, segRect(...l.leader), l, "fixed");
  }
  for (const c of capOut) {
    put(base, rect(c.x, c.y, 8, 8), c, "fixed");
    if (c.name) { const w = textWidth(c.name, CAP_SIZE, 0), x0 = c.anchor === "end" ? c.nx - w : c.anchor === "middle" ? c.nx - w / 2 : c.nx; c._nameOwner = { name: c.name, cap: c }; put(base, fromBox([x0 - 1, c.ny - CAP_SIZE * 0.8, x0 + w + 1, c.ny + CAP_SIZE * 0.3]), c._nameOwner, c.leader ? "fixed" : "capname"); }
    if (c.leader) put(base, segRect(...c.leader), c, "fixed");
  }
  for (const c of calloutOut) { put(base, fromBox([c.box[0] - 1, c.box[1] - 1, c.box[2] + 1, c.box[3] + 1]), c, "callout"); put(base, segRect(c.x, c.y, c.nx, c.ny), c, "callout"); }
  for (const l of lakeOut) { const w = Math.max(...l.lines.map((t) => textWidth(t, l.size, 0.08))), h = l.lines.length * l.size * LINE_H; put(base, rect(l.x, l.y, w, h, (l.rot * Math.PI) / 180), l, "lake"); }
  for (const g of disputedGroups) for (const [x, y, rx, ry] of g.markers || []) put(base, fromBox([x - (rx || 4) - 1, y - (ry || 4) - 1, x + (rx || 4) + 1, y + (ry || 4) + 1]), null, "fixed");
  if (insetBox) put(base, fromBox([insetBox[0] - 4, insetBox[1] - 4, insetBox[2] + 4, insetBox[3] + 4]), null, "fixed");
  const seaBoxes = seaOut.map((s) => rect(s.x, s.y, textWidth(s.t, s.size, s.sp), s.size * 1.1, (s.rot * Math.PI) / 180));
  const baseRects = base.map((b) => b.r);

  // ---------- legends ----------
  const hasNoData = noData.size > 0;
  const popRows = DENSITY.labels.length + (hasNoData ? 1 : 0);
  const popH = 40 + popRows * 17 + 6, popW = 150, barW = 190, terW = barW + 28, terH = 76;
  const landCost = (b) => { // samples over the box: land of a country on the map costs most, neighbouring (faded) land a little
    let home = 0, other = 0;
    for (let x = b[0] + 1.5; x < b[2]; x += 3) for (let y = b[1] + 1.5; y < b[3]; y += 3) { const c = countryAtMask(x, y); if (!c) continue; if (memberSet.has(c)) home++; else other++; }
    return home * 50 + other;
  };
  const legendAt = (w, h) => {
    const xs = [], ys = [];
    for (let x = 16; x <= WIDTH - 16 - w + 0.1; x += 20) xs.push(x);
    for (let y = 16; y <= HEIGHT - 16 - h + 0.1; y += 20) ys.push(y);
    xs.push(WIDTH - 16 - w); ys.push(HEIGHT - 16 - h);
    const cs = [];
    for (const x of xs) for (const y of [16, HEIGHT - 16 - h]) cs.push([x, y]);
    for (const y of ys) for (const x of [16, WIDTH - 16 - w]) cs.push([x, y]);
    let best = null;
    for (const [x, y] of cs) {
      const box = [x, y, x + w, y + h], r = fromBox(box);
      const edge = Math.min(x - 16, WIDTH - 16 - w - x) + Math.min(y - 16, HEIGHT - 16 - h - y);
      const cost = landCost(box) + baseRects.filter((q) => hit(r, q)).length * 400 + seaBoxes.filter((q) => hit(r, q)).length * 40 + edge * 0.05;
      if (!best || cost < best.cost - 1e-9) best = { x, y, box, rect: r, cost };
    }
    return best;
  };
  const legT = legendAt(terW, terH);
  const legP = legendAt(popW, popH);

  // ---------- landforms (terrain view) ----------
  const RANGE_SP = 0.1;
  const rangeItems = T.landforms.map(([name, lon, lat, rot]) => { const [x, y] = project(lon, lat); return { name, x, y, rot, ang: (rot * Math.PI) / 180 }; })
    .filter((r) => r.x > 8 && r.x < WIDTH - 8 && r.y > 8 && r.y < HEIGHT - 8);
  // A name keeps its spot if it is clear, else moves a little (and shrinks one step at most); it never sits out at sea or under another name. Left off if no spot is clear.
  const SPIRAL = [[0, 0], [0, -9], [0, 9], [-14, 0], [14, 0], [0, -18], [0, 18], [-14, -10], [14, -10], [-14, 10], [14, 10], [-28, 0], [28, 0], [0, -28], [0, 28], [-28, -14], [28, -14], [-28, 14], [28, 14], [-42, 0], [42, 0], [0, -40], [0, 40]];
  const placedT = [];
  const landformOut = [], landformDropped = [];
  for (const r of rangeItems) {
    let done = false;
    for (const size of [11, 10, 9]) {
      const w = textWidth(r.name, size, RANGE_SP);
      for (const [dx, dy] of SPIRAL) {
        const x = r.x + dx, y = r.y + dy, box = rect(x, y, w, size * 1.15, r.ang);
        if (!frameOk(box) || baseRects.some((q) => hit(box, q, 1)) || placedT.some((q) => hit(box, q, 2)) || hit(box, legT.rect, 3) || !memberSet.has(landAt(x, y))) continue;
        placedT.push(box); landformOut.push({ ...r, x, y, size }); done = true; break;
      }
      if (done) break;
    }
    if (!done) landformDropped.push(r.name);
  }

  // A sea name whose letters touch land (a narrow sea, checked more finely than the political map does) would sit half on the raster: left off both views.
  const landAt2 = (x, y) => { for (const [dx, dy] of [[0, 0], [1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]]) if (countryAtMask(x + dx, y + dy)) return true; return false; };
  const onLand = (s) => {
    const w = textWidth(s.t, s.size, s.sp), ang = (s.rot * Math.PI) / 180;
    for (let i = 0; i <= 60; i++) for (const dy of [-s.size * 0.42, 0, s.size * 0.32]) {
      const u = -w / 2 + (w * i) / 60;
      if (landAt2(s.x + u * Math.cos(ang) - dy * Math.sin(ang), s.y + u * Math.sin(ang) + dy * Math.cos(ang))) return true;
    }
    return false;
  };
  const seaHide = new Map(); // sea name index -> classes of the views it is left off
  seaBoxes.forEach((b, i) => {
    const cls = [];
    if (onLand(seaOut[i])) cls.push("h-pop", "h-ter");
    if (hit(b, legP.rect, 2) && !cls.includes("h-pop")) cls.push("h-pop");
    if ((hit(b, legT.rect, 2) || placedT.some((q) => hit(b, q, 1))) && !cls.includes("h-ter")) cls.push("h-ter");
    if (cls.length) seaHide.set(i, cls.join(" "));
  });

  // A sea name that touches land where it is (a narrow sea such as the Red Sea or the Persian Gulf) is not simply dropped: it is drawn again on the two
  // data views, nearest to its place, a little smaller or turned a little, where its letters are over water and clear of every other name and legend.
  const seaMoved = new Map(); // sea index -> { x, y, size, rot }
  seaOut.forEach((sea, i) => {
    if (!(seaHide.get(i) || "").includes("h-pop") || !onLand(sea)) return;
    const offs = [];
    for (let dx = -48; dx <= 48; dx += 4) for (let dy = -48; dy <= 48; dy += 4) offs.push([dx, dy]);
    offs.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
    for (const [dx, dy] of offs) for (const k of [1, 0.88, 0.78]) for (const dr of [0, -10, 10, -20, 20]) {
      const size = Math.max(6.5, sea.size * k), cand = { ...sea, x: sea.x + dx, y: sea.y + dy, size, rot: sea.rot + dr };
      if (size < sea.size * k - 1e-9) continue;
      const box = rect(cand.x, cand.y, textWidth(cand.t, size, cand.sp), size * 1.1, (cand.rot * Math.PI) / 180);
      if (!frameOk(box) || onLand(cand) || baseRects.some((q) => hit(box, q, 1)) || hit(box, legP.rect, 2) || hit(box, legT.rect, 2) || placedT.some((q) => hit(box, q, 1))) continue;
      if (seaBoxes.some((q, j) => j !== i && !seaMoved.has(j) && !(seaHide.get(j) || "").includes("h-pop") && hit(box, q, 1))) continue;
      seaMoved.set(i, { x: cand.x, y: cand.y, size, rot: cand.rot, sp: sea.sp, t: sea.t, box });
      break;
    }
    if (seaMoved.has(i)) return;
    if (DEBUG) console.log(`  [debug] sea name ${sea.t}: no clear place over water`);
  });

  // ---------- big cities (population view), largest first ----------
  let pop = base.map((b) => ({ ...b })); // the boxes of this view: political ones (some placed again), legend, cities placed so far
  put(pop, legP.rect, null, "fixed");
  for (const m of seaMoved.values()) put(pop, m.box, null, "fixed");
  const moved = new Map(); // political item -> its markup on this view
  const capDotsXY = capOut.map((c) => [c.x, c.y]);
  const cityOut = [], cityDropped = [], cityNotes = [];
  const seaFree = (r) => !seaBoxes.some((q, i) => !(seaHide.get(i) || "").includes("h-pop") && hit(r, q, 0));
  const hitsOf = (r, m = 1) => pop.filter((b) => hit(r, b.r, m));

  // The places a name can sit around its dot, nearest first: beside it (right, left), above, below, then centred above and below.
  const spotsAround = (x, y, w, h, size) => [["start", x + 5, y + size * 0.36, [x + 4, y - h * 0.62, x + 5 + w, y + h * 0.5]], ["end", x - 5, y + size * 0.36, [x - 5 - w, y - h * 0.62, x - 4, y + h * 0.5]],
    ["start", x + 4, y - 5, [x + 3, y - 5 - h, x + 4 + w, y - 4]], ["end", x - 4, y - 5, [x - 4 - w, y - 5 - h, x - 3, y - 4]],
    ["start", x + 4, y + 5 + size * 0.7, [x + 3, y + 5, x + 4 + w, y + 5 + h]], ["end", x - 4, y + 5 + size * 0.7, [x - 4 - w, y + 5, x - 3, y + 5 + h]],
    ["middle", x, y - 5, [x - w / 2, y - 5 - h, x + w / 2, y - 4]], ["middle", x, y + 5 + size * 0.7, [x - w / 2, y + 5, x + w / 2, y + 5 + h]]];
  // A capital's name placed again, at the same size, on another side of its dot.
  function relocateCapName(c, avoid) {
    const owner = c._nameOwner, w = textWidth(c.name, CAP_SIZE, 0) + 2, h = CAP_SIZE * 1.05;
    // (the capital's own dot keeps its place; the name may also sit a little further off, at a diagonal, when the city next to it takes the near sides)
    const far = [[10, -9, "start"], [-10, -9, "end"], [10, 12, "start"], [-10, 12, "end"], [14, 2, "start"], [-14, 2, "end"], [0, -13, "middle"], [0, 17, "middle"]].map(([dx, dy, anchor]) => {
      const bx = anchor === "start" ? c.x + dx : anchor === "end" ? c.x + dx - w : c.x - w / 2, by = c.y + dy;
      return [anchor, anchor === "start" ? c.x + dx + 1 : anchor === "end" ? c.x + dx - 1 : c.x, by + CAP_SIZE * 0.36, [bx, by - h * 0.62, bx + w, by + h * 0.5]];
    });
    for (const [anchor, tx, ty, box] of [...spotsAround(c.x, c.y, w, h, CAP_SIZE), ...far]) {
      const r = fromBox(box);
      if (!frameOk(r) || avoid.some((b) => b.owner !== owner && hit(r, b.r, 1)) || !seaFree(r)) continue;
      return { rects: [r], text: `<text class="capname" x="${f1(tx)}" y="${f1(ty)}" text-anchor="${anchor}" font-size="${CAP_SIZE}">${esc(c.name)}</text>` };
    }
    return null;
  }
  // A pointer-line callout placed again: the nearest spot (to where it was) that is clear, with a pointer line that crosses nothing.
  function relocateCallout(c, avoid) {
    const w = c.box[2] - c.box[0], h = c.box[3] - c.box[1], cx0 = (c.box[0] + c.box[2]) / 2, cy0 = (c.box[1] + c.box[3]) / 2;
    const len0 = Math.hypot(cx0 - c.x, cy0 - c.y), cands = [];
    for (let dx = -70; dx <= 70; dx += 5) for (let dy = -70; dy <= 70; dy += 5) cands.push([dx, dy]);
    cands.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
    for (const [dx, dy] of cands) {
      const cx = cx0 + dx, cy = cy0 + dy, r = rect(cx, cy, w, h);
      if (!frameOk(r) || avoid.some((b) => b.owner !== c && hit(r, b.r, 1)) || !seaFree(r)) continue;
      const px = Math.max(cx - w / 2, Math.min(cx + w / 2, c.x)), py = Math.max(cy - h / 2, Math.min(cy + h / 2, c.y)); // the point of the box nearest the country
      const len = Math.hypot(px - c.x, py - c.y);
      if (len > len0 + 40 || len < 3) continue;
      const ux = (px - c.x) / len, uy = (py - c.y) / len, seg = segRect(c.x + ux * 5, c.y + uy * 5, px, py, 0.8);
      if (len > 8 && avoid.some((b) => b.owner !== c && hit(seg, b.r, 0))) continue;
      const top = cy - ((c.lines.length - 1) * CALL_LINE) / 2 + CALL_SIZE * 0.36;
      const line = `<line class="leader" x1="${f1(c.x)}" y1="${f1(c.y)}" x2="${f1(px)}" y2="${f1(py)}" />`;
      const text = `<text class="lbl small" font-size="${CALL_SIZE}" text-anchor="middle">${c.lines.map((l, i) => `<tspan x="${f1(cx)}" y="${f1(top + i * CALL_LINE)}">${esc(l)}</tspan>`).join("")}</text>`;
      return { rects: [r, segRect(c.x, c.y, px, py)], line, text };
    }
    return null;
  }
  // A country name placed again (the fit is the political code's, with the new dot and the names already placed as obstacles).
  function relocateLabel(l, avoid) {
    const extra = avoid.filter((b) => b.owner !== l).map((b) => { const q = aabb(b.r); return [q[0] - 1, q[1] - 1, q[2] + 1, q[3] + 1]; });
    const fit = refitLabel(l, extra);
    if (!fit || fit.size < l.size * 0.6) { if (DEBUG) console.log(`  [debug] ${l.name}: refit ${fit ? fit.size : "none"} < ${l.size}`); return null; }
    const nl = { ...l, x: fit.pos[0], y: fit.pos[1], size: fit.size, lines: fit.lines, angle: fit.angle };
    const up = nl.lines.length > 1 ? nl.size * 0.36 : 0;
    const r = rect(nl.x + Math.sin(nl.angle || 0) * up, nl.y - Math.cos(nl.angle || 0) * up, Math.max(...nl.lines.map((t) => textWidth(t, nl.size, 0.05))), nl.lines.length * nl.size * LINE_H, nl.angle || 0);
    const bad = !frameOk(r) ? "frame" : avoid.find((b) => b.owner !== l && hit(r, b.r, -1));
    if (bad) { if (DEBUG) console.log(`  [debug] ${l.name}: refit at ${f1(nl.x)},${f1(nl.y)} size ${f1(nl.size)} blocked by ${bad === "frame" ? bad : (bad.owner?.name || bad.owner?.lines?.join(" ") || "a mark") + " " + bad.kind}`); return null; }
    return { rects: [r], text: labelText(nl) };
  }

  // Ranked by a blend of the metropolitan population (Natural Earth POP_MAX, the figure the page credits) and the geometric mean of that and the city proper
// (POP_MIN): the metropolitan figure alone lets a polycentric area (Katowice, Mannheim, the Ruhr) outrank a true big city such as Munich. A place whose own
// population is under 15% of its metropolitan figure is a polycentric agglomeration named after one of its towns, and is passed over.
// (Natural Earth's POP_MIN is only the city centre for some big cities: Lagos 1,536, Melbourne 93,625. A figure under 200,000 is read as missing, and the
// metropolitan figure is used for the city proper.)
const own = (c) => ((c.popMin || 0) < 200000 ? c.pop : c.popMin);
const rank = (c) => 0.35 * c.pop + 0.65 * Math.sqrt(c.pop * own(c));
  const candidates = places.filter((c) => !c.capital && own(c) >= c.pop * 0.15).map((c) => { const [x, y] = project(c.lon, c.lat); return { ...c, x, y }; })
    .sort((a, b) => rank(b) - rank(a))
    .filter((c) => { const ok = c.x > 12 && c.x < WIDTH - 12 && c.y > 12 && c.y < HEIGHT - 12 && memberSet.has(landAt(c.x, c.y)); if (DEBUG && !ok && c.pop > 2e6) console.log(`  [debug] candidate ${c.name} (${c.adm0}) skipped: not on a member country's land`); return ok; });
  const MAX_CITIES = 13;
  const MIN_GAP = Math.max(11, 85 / (6371 / SCALE)); // about 85 km, never closer than 11 units on the page: nearer is the same urban area, or two dots that run together
  for (const c of candidates) {
    if (cityOut.length >= MAX_CITIES) break;
    if (capDotsXY.some(([x, y]) => Math.hypot(x - c.x, y - c.y) < MIN_GAP) || cityOut.some((o) => Math.hypot(o.x - c.x, o.y - c.y) < MIN_GAP)) { if (DEBUG && c.pop > 2e6) console.log(`  [debug] ${c.name}: within ${MIN_GAP} of a capital or a bigger city`); continue; } // the same urban area as a capital or a bigger city
    const snapshot = pop, movedSnapshot = new Map(moved);
    pop = pop.map((b) => ({ ...b }));
    const dot = rect(c.x, c.y, 7, 7);
    let ok = frameOk(dot), why = "its spot is at the edge";
    const movedHere = [];
    if (ok) {
      // what sits on the dot: a political name that can be placed again is placed again; anything else and the city is left off
      const blockers = hitsOf(dot, 1);
      if (blockers.some((b) => b.kind === "fixed")) { ok = false; why = `its dot is under ${blockers.filter((b) => b.kind === "fixed").map((b) => (b.owner && (b.owner.name || b.owner.lines?.join(" "))) || "a fixed mark").join(", ")}`; }
      else {
        const owners = [...new Set(blockers.map((b) => b.owner))];
        pop = pop.filter((b) => !owners.includes(b.owner));
        put(pop, dot, null, "fixed");
        for (const o of owners) {
          const kind = base.find((b) => b.owner === o && b.kind !== "fixed")?.kind || "label";
          const res = kind === "lake" ? { rects: [], text: "" } : kind === "callout" ? relocateCallout(o, pop) : kind === "capname" ? relocateCapName(o.cap, pop) : relocateLabel(o, pop);
          if (!res) { ok = false; why = `${kind === "callout" ? o.lines.join(" ") : o.name} could not be placed again`; break; }
          for (const r of res.rects) put(pop, r, o, "moved");
          movedHere.push([o, res]);
        }
      }
    }
    let placed = null;
    if (ok) {
      pop = pop.filter((b) => b.r !== dot); // the dot's own box is not an obstacle for its name
      const free = (r) => frameOk(r) && !pop.some((b) => hit(r, b.r, 1)) && seaFree(r);
      for (const size of [10, 9]) {
        const w = textWidth(c.name, size, 0.01) + 2, h = size * 1.05;
        const sides = spotsAround(c.x, c.y, w, h, size);
        for (const [anchor, tx, ty, box] of sides) if (free(fromBox(box))) { placed = { size, anchor, tx, ty, rect: fromBox(box) }; break; }
        if (placed) break;
      }
      if (!placed) { // the name goes out on a pointer line, at full size
        const size = 10, w = textWidth(c.name, size, 0.01) + 2, h = size * 1.05;
        outer: for (const dist of [20, 30, 42, 56, 70]) for (const ang of [-0.6, 0.6, -1.0, 1.0, 0, Math.PI, Math.PI - 0.6, Math.PI + 0.6, -1.57, 1.57, -2.2, 2.2, -0.3, 0.3]) {
          const ex = c.x + Math.cos(ang) * dist, ey = c.y + Math.sin(ang) * dist, right = Math.cos(ang) >= -0.2;
          const r = fromBox(right ? [ex + 1, ey - h / 2, ex + 2 + w, ey + h / 2] : [ex - 2 - w, ey - h / 2, ex - 1, ey + h / 2]);
          const seg = segRect(c.x + Math.cos(ang) * 4, c.y + Math.sin(ang) * 4, ex, ey, 0.8);
          if (!free(r) || pop.some((b) => hit(seg, b.r, 0))) continue;
          placed = { size, anchor: right ? "start" : "end", tx: right ? ex + 2 : ex - 2, ty: ey + size * 0.36, rect: r, leader: [c.x, c.y, ex, ey] };
          break outer;
        }
      }
      if (!placed) { ok = false; why = "no room for its name"; }
    }
    if (!ok) {
      pop = snapshot; moved.clear(); for (const [k, v] of movedSnapshot) moved.set(k, v);
      cityDropped.push(`${c.name} (${why})`);
      continue;
    }
    put(pop, dot, null, "fixed"); put(pop, placed.rect, null, "fixed");
    for (const [o, res] of movedHere) moved.set(o, res);
    cityOut.push({ ...c, ...placed });
    if (movedHere.length) cityNotes.push(`${c.name}: moved ${movedHere.map(([o]) => o.name || o.lines.join(" ")).join(", ")}`);
  }

  // ---------- markup ----------
  const movedMarkup = [...moved.values()].map((m) => m.line || "").join("") + [...moved.values()].map((m) => m.text).join("");
  const seaText = () => [...seaMoved.values()].map((m) => `<text class="sea" transform="translate(${f1(m.x)} ${f1(m.y)}) rotate(${m.rot})" text-anchor="middle" font-size="${f1(m.size)}" letter-spacing="${m.sp}em">${esc(m.t)}</text>`).join("");
  const popView = () => {
    const rows = DENSITY.labels.map((l, i) => `<rect class="legend-sw d${i}" x="14" y="${40 + i * 17}" width="22" height="12" rx="2" /><text class="legend-text" x="44" y="${50 + i * 17}">${l}</text>`).join("");
    const nd = hasNoData ? `<rect class="legend-sw nodata" x="14" y="${40 + DENSITY.labels.length * 17}" width="22" height="12" rx="2" /><text class="legend-text" x="44" y="${50 + DENSITY.labels.length * 17}">No data</text>` : "";
    return `<g class="th-view th-population">
        <g class="th-moved">${movedMarkup}</g>
        <g class="th-seas">${seaText()}</g>
        <g class="th-cities">${cityOut.filter((c) => c.leader).map((c) => `<line class="leader" x1="${f1(c.leader[0])}" y1="${f1(c.leader[1])}" x2="${f1(c.leader[2])}" y2="${f1(c.leader[3])}" />`).join("")}${cityOut.map((c) => `<circle class="th-city" cx="${f1(c.x)}" cy="${f1(c.y)}" r="2.6" /><text class="th-cityname" x="${f1(c.tx)}" y="${f1(c.ty)}" text-anchor="${c.anchor}" font-size="${c.size}">${esc(c.name)}</text>`).join("")}</g>
        <g class="legend" transform="translate(${legP.x} ${legP.y})">
          <rect class="legend-box" x="0" y="0" width="${popW}" height="${popH}" rx="6" />
          <text class="legend-title" x="14" y="24">People per km²</text>
          ${rows}${nd}
        </g>
      </g>`;
  };
  const stopOff = (stops) => stops.filter(([e]) => e <= BAR_MAX).map(([e, h]) => `<stop offset="${(e / BAR_MAX * 100).toFixed(1)}%" stop-color="${h}" />`).join("") + `<stop offset="100%" stop-color="${stops.find(([e]) => e > BAR_MAX)?.[1] || stops.at(-1)[1]}" />`;
  const barX = 14, ticks = [0, 1000, 2000, 3000];
  const terView = () => `<g class="th-view th-terrain">
        <g class="th-seas">${seaText()}</g>
        <g class="th-ranges">${landformOut.map((r) => `<text class="th-range" transform="translate(${f1(r.x)} ${f1(r.y)})${r.rot ? ` rotate(${r.rot})` : ""}" text-anchor="middle" dy="${f1(r.size * 0.35)}" font-size="${r.size}" letter-spacing="${RANGE_SP}em">${esc(r.name)}</text>`).join("")}</g>
        <g class="legend" transform="translate(${legT.x} ${legT.y})">
          <rect class="legend-box" x="0" y="0" width="${terW}" height="${terH}" rx="6" />
          <text class="legend-title" x="14" y="24">Elevation above sea level</text>
          <rect class="relief-bar relief-l" x="${barX}" y="34" width="${barW}" height="12" fill="url(#th-grad-light)" />
          <rect class="relief-bar relief-d" x="${barX}" y="34" width="${barW}" height="12" fill="url(#th-grad-dark)" />
          ${ticks.map((t) => `<line class="tick" x1="${f1(barX + (t / BAR_MAX) * barW)}" x2="${f1(barX + (t / BAR_MAX) * barW)}" y1="46" y2="50" /><text class="legend-text tick-text" x="${f1(barX + (t / BAR_MAX) * barW)}" y="62" text-anchor="middle">${t.toLocaleString("en-US")}</text>`).join("")}
          <text class="legend-text tick-text" x="${barX + barW + 6}" y="62">m</text>
        </g>
      </g>`;

  const name = R.name;
  const joinNames = (l) => (l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : l[0]);
  const noDataNames = [...noData].filter((a) => NODATA_NAMES[a]).map((a) => NODATA_NAMES[a]); // WorldPop has no estimate
  const unusableNames = [...noData].filter((a) => NODATA_UNUSABLE[a]).map((a) => NODATA_UNUSABLE[a]); // WorldPop's cells are not usable
  const areAre = (l) => (l.length > 1 || /^the .*s$/.test(l[0]) ? "are" : "is");
  const noDataSentence = (noDataNames.length ? ` ${joinNames(noDataNames)} ${areAre(noDataNames)} dotted: WorldPop has no population estimate there.` : "")
    + (unusableNames.length ? ` ${joinNames(unusableNames)} ${areAre(unusableNames)} dotted too: WorldPop's 2024 cells for ${unusableNames.length > 1 ? "them are" : "it is"} faulty, putting most of the people in a few places, so no density is drawn.` : "");
  const text = {
    political: { h1: `Political map of ${name}` },
    population: {
      h1: `Population density map of ${name}`,
      desc: `${name} shaded by people per square kilometer of land in 1 km cells, with the countries, capitals and the largest cities named.`,
      lede: `How crowded each part of ${name} is, in people per square kilometer of land.${noDataSentence}`,
    },
    terrain: {
      h1: `Terrain map of ${name}`,
      desc: `The terrain of ${name}: lowlands, uplands and mountain ranges shaded by elevation, with the countries, capitals and major landforms named.`,
      lede: `The land of ${name} shaded by elevation, with the major mountain ranges and plains named. Countries that are only context are faded.`,
    },
  };
  const labelOf = { political: "Political", population: "Population", terrain: "Terrain" };
  const tabs = `<div class="view-tabs" role="tablist" aria-label="Map view" hidden>
        ${VIEWS.map((v, i) => `<button type="button" role="tab" id="tab-${v}" class="view-tab" data-view="${v}" aria-selected="${i === 0}" aria-controls="map-open" tabindex="${i === 0 ? 0 : -1}"${i ? ` data-h1="${esc(text[v].h1)}" data-desc="${esc(text[v].desc)}"` : ""}>${labelOf[v]}</button>`).join("\n        ")}
      </div>`;
  const ledes = VIEWS.slice(1).map((v) => `<p class="map-lede view-text" data-only="${v}" hidden>${esc(text[v].lede)}</p>`).join("\n      ");
  const disputedNote = disputedGroups.length ? " Disputed areas are hatched, as on the political map; they are not given to any country." : "";
  const noteText = `Population: <a href="https://www.worldpop.org" target="_blank" rel="noopener">WorldPop</a> Global 2015–2030 R2024A, constrained 1 km mosaic for 2024 (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>), counted over land only; the cities are Natural Earth populated places (metropolitan population).${disputedNote}${noDataNames.length ? ` Dotted: no WorldPop estimate (${joinNames(noDataNames)}).` : ""}${unusableNames.length ? ` ${noDataNames.length ? "Also dotted" : "Dotted"}: WorldPop's cells are faulty (${joinNames(unusableNames)}; the release puts most of its people in a few patches, about 50 million of Thailand's 71 million in a box around Bangkok), so they are not used.` : ""}`;
  const noteTerrain = `Elevation: <a href="https://doi.org/10.25921/fd45-gt74" target="_blank" rel="noopener">NOAA NCEI ETOPO 2022</a>, 60 arc-second surface model (about 1.8 km cells), shaded with the light from the northwest.${disputedNote}`;
  const note = `<p class="map-note view-text" data-only="population" hidden>${noteText}</p>\n      <p class="map-note view-text" data-only="terrain" hidden>${noteTerrain}</p>`;

  // The switcher script. The page loads as the political map; a raster is requested the first time its view is opened (and warmed when a tab is
  // touched or hovered), only the current theme's file, and only the open view's <image>s keep their href (the others are released).
  const script = `(function(){var svg=document.querySelector("svg.map-svg"),tabs=document.querySelector(".view-tabs");if(!svg||!tabs)return;
var V=["political","population","terrain"],btn={},cur="",h1=document.querySelector(".map-card h1"),h1t=h1?h1.textContent:"",ti=document.getElementById("map-title"),de=document.getElementById("map-desc"),ti0=ti?ti.textContent:"",de0=de?de.textContent:"";
var dir=location.pathname.replace(/[^\\/]*$/,"");function dk(){return document.documentElement.classList.contains("dark")}
function url(im){return dir+im.getAttribute(dk()?"data-dark":"data-light")}
function imgs(v){return [].slice.call(svg.querySelectorAll(".th-"+v+" image.raster"))}
function attach(v){imgs(v).forEach(function(im){im.setAttribute("href",url(im))})}
function warm(v){imgs(v).forEach(function(im){var p=new Image();p.src=url(im)})}
function viewFromHash(){var h=location.hash.replace("#","");return V.indexOf(h)>0?h:"political"}
function show(v){if(v===cur)return;cur=v;svg.setAttribute("data-view",v);V.forEach(function(k){var b=btn[k];b.setAttribute("aria-selected",k===v);b.tabIndex=k===v?0:-1;if(k!==v&&k!=="political")imgs(k).forEach(function(im){im.removeAttribute("href")})});
 if(v!=="political")attach(v);
 var t=btn[v];if(h1)h1.textContent=t.getAttribute("data-h1")||h1t;if(ti)ti.textContent=t.getAttribute("data-h1")||ti0;if(de)de.textContent=t.getAttribute("data-desc")||de0;
 [].forEach.call(document.querySelectorAll(".view-text"),function(e){e.hidden=e.getAttribute("data-only").split(" ").indexOf(v)<0});
 var pl=document.querySelector(".map-card .map-lede:not(.view-text)");if(pl)pl.hidden=v!=="political"}
function go(v){if(v===cur)return;try{history.pushState({v:v},"",v==="political"?location.pathname+location.search:"#"+v)}catch(e){}show(v)}
V.forEach(function(v){var b=document.getElementById("tab-"+v);btn[v]=b;b.addEventListener("click",function(){go(v)});["pointerenter","focus","touchstart"].forEach(function(ev){b.addEventListener(ev,function(){if(v!=="political")warm(v)},{passive:true})});
 b.addEventListener("keydown",function(e){var i=V.indexOf(v),n=e.key==="ArrowRight"?i+1:e.key==="ArrowLeft"?i-1:e.key==="Home"?0:e.key==="End"?2:-1;if(n<0)return;e.preventDefault();n=(n+3)%3;go(V[n]);btn[V[n]].focus()})});
tabs.hidden=false;window.addEventListener("popstate",function(){show(viewFromHash())});
new MutationObserver(function(){if(cur!=="political")attach(cur)}).observe(document.documentElement,{attributes:true,attributeFilter:["class"]});
cur="political";show(viewFromHash())})();`;

  const defs = `<linearGradient id="th-grad-light">${stopOff(RELIEF_LIGHT)}</linearGradient>
      <linearGradient id="th-grad-dark">${stopOff(RELIEF_DARK)}</linearGradient>${hasNoData ? `
      <pattern id="th-nodata" width="6" height="6" patternUnits="userSpaceOnUse"><rect class="th-nd-bg" width="6" height="6" /><circle class="th-nd-dot" cx="1.5" cy="1.5" r="1" /><circle class="th-nd-dot" cx="4.5" cy="4.5" r="1" /></pattern>` : ""}`;

  console.log(`thematic ${id}: cities ${cityOut.map((c) => c.name + (c.leader ? "*" : "")).join(", ")}${cityDropped.length ? `\n  not placed: ${cityDropped.join("; ")}` : ""}${cityNotes.length ? `\n  labels placed again on the Population view: ${cityNotes.join("; ")}` : ""}`);
  console.log(`thematic ${id}: landforms ${landformOut.length}/${rangeItems.length}${landformDropped.length ? ` (left off: ${landformDropped.join(", ")})` : ""}; legends population at ${legP.x},${legP.y} (cost ${f1(legP.cost)}), terrain at ${legT.x},${legT.y} (cost ${f1(legT.cost)}); sea names left off: ${[...seaHide].filter(([i]) => !seaMoved.has(i)).map(([i, c]) => `${seaOut[i].t} (${c})`).join(", ") || "none"}; drawn again on the data views: ${[...seaMoved.values()].map((m) => `${m.t} (${f1(m.size)})`).join(", ") || "none"}; no data: ${noDataNames.join(", ") || "none"}`);
  return {
    rasters, views: `${popView()}\n      ${terView()}`,
    defs, tabs, ledes, note, script, seaHide, moved, noData, cities: cityOut, landforms: landformOut,
    credit: ` <a href="https://www.worldpop.org" target="_blank" rel="noopener">WorldPop</a>, <a href="https://doi.org/10.25921/fd45-gt74" target="_blank" rel="noopener">NOAA ETOPO</a>.`,
  };
}
