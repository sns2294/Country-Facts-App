#!/usr/bin/env node
// Poster images of the Population and Terrain views of the regional maps, and of the population density maps of the country detail pages, for posting
// to map communities (r/MapPorn, r/geography, r/dataisbeautiful). Not part of the public site: the output goes to reddit-maps/, which is in .gitignore.
//
//   node scripts/reddit-maps.mjs                  draw every image (the 11 regions x population and terrain, and the 6 detail pages' density maps)
//   node scripts/reddit-maps.mjs africa canada    only these ids (a region id or a detail-page country slug)
//   node scripts/reddit-maps.mjs --rasters        first redraw the rasters at twice the page's size (about 3 minutes; needs the raw downloads, see the README);
//                                                 they go to reddit-maps/rasters/<id>/ and are kept, so this is only needed once
//   --population=light|dark  --terrain=light|dark  the theme of each kind (default: see THEME below)
//
// How it works: headless Chrome opens the site's own page (maps/<id>/#population, country/<slug>/details/), the script strips everything but the map
// (no tabs, buttons, header, footer or viewer), puts a title, a scale bar and the credit line around it, swaps in the larger rasters, and takes a
// screenshot at a size that puts the long side near LONG_SIDE pixels. The map itself (shapes, labels, legend) is the page's, so the images show
// exactly what the site shows. The regional pages have no scale bar of their own: the one drawn here is computed from the page's projection
// (Lambert azimuthal equal-area, so true at the projection's center and only approximate elsewhere, which the image says).
// Needs Google Chrome (CHROME_PATH to set another) and, for the PNG optimization, the Python environment of the country detail pages.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { MAP_REGIONS } from "./map-regions.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "reddit-maps");
const RASTERS = path.join(OUT, "rasters");
const VENV_PYTHON = process.env.COUNTRY_DETAILS_PYTHON || path.join(os.homedir(), ".cache/country-details-venv/bin/python");
const CHROME = process.env.CHROME_PATH || ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => fs.existsSync(p));
// The credit names only the data each kind of image actually shows.
const CREDIT = {
  population: "countryfacts.app · Data: WorldPop (CC BY 4.0) / Natural Earth",
  terrain: "countryfacts.app · Data: NOAA ETOPO 2022 / Natural Earth",
  political: "countryfacts.app · Data: Natural Earth",
};
const LONG_SIDE = Number(process.env.LONG_SIDE) || 2600; // pixels on the long side of each image
const MAX_BYTES = 4.8 * 1024 * 1024; // Reddit's limit is 20 MB; the request was under 5 MB
// The Pinterest crop of the Europe map, in the page's SVG units (the page is 1400 x 1017): Portugal to Moscow, Cape to Crete, without Greenland.
const PIN_CROP = [322, 74, 808, 943];
// Per region, the tall Pinterest pins (terrain and population): the crop in the page's SVG units (null: the whole page), and the landforms and waters named.
// Country names, the Kashmir label and the legend are always kept. A name that finds no room at a readable size is dropped.
const PIN_REGIONS = {
  "central-asia": { crop: [175, 40, 1370, 1253],
    keepRanges: ["Tian Shan", "Pamir", "Hindu Kush", "Altai", "Kopet Dag", "Karakum Desert", "Kyzylkum Desert"], keepSeas: ["Caspian Sea", "Aral Sea", "Lake Balkhash"], forceNames: ["Aral Sea"], keepLakes: ["Aral Sea", "Lake Balkhash"],
    cities: ["Kabul", "Tashkent", "Almaty", "Bishkek", "Dushanbe"] }, // cities: named on the population pin only, biggest first (the last ones go first if a country name would not fit)
};
Object.assign(PIN_REGIONS, {
  "north-america": { crop: [0, 20, 1650, 1855], maxMH: { terrain: 940, population: 880 },
    keepRanges: ["Rocky Mountains", "Appalachians", "Sierra Madre Occidental", "Alaska Range", "Canadian Shield", "Great Plains", "Sierra Nevada", "Cascade Range", "Brooks Range", "Mackenzie Mountains"],
    keepSeas: ["Pacific Ocean", "Gulf of Mexico", "Hudson Bay", "Caribbean Sea", "Arctic Ocean", "Great Bear Lake", "Great Slave Lake", "Lake Superior", "Lake Winnipeg"],
    keepLakes: ["Great Bear Lake", "Great Slave Lake", "Lake Superior", "Lake Winnipeg"], cities: ["Mexico City", "New York", "Los Angeles", "Chicago", "Toronto", "Houston"] },
  "europe": { political: { relocate: { RUSSIA: [1010, 400] }, nudge: { FRANCE: [-10, 22], BELGIUM: [18, -8], SWITZERLAND: [30, 40], GERMANY: [-6, 28], NETHERLANDS: [-30, 3] }, promote: { MOLDOVA: "country" }, forceNames: ["SLOVAKIA", "CZECHREPUBLIC"] }, crop: [300, 74, 830, 886], maxMH: { terrain: 930, population: 880 }, countryPx: 22, contextPx: 18, seaFirst: true, seaMinPx: 16, forceNames: ["BELGIUM"],
    keepRanges: ["Alps", "Scandinavian Mountains", "Pyrenees", "Carpathians", "Caucasus", "Ural Mountains", "Apennines", "Scottish Highlands"],
    keepSeas: ["Mediterranean Sea", "North Sea", "Norwegian Sea", "Baltic Sea", "Black Sea", "Barents Sea", "Atlantic Ocean"],
    cities: ["Moscow", "London", "Paris", "Madrid", "Berlin", "Rome", "Kyiv"] },
  "south-america": { political: { maxMH: 900 }, crop: [0, 30, 1540, 2120], maxMH: 1000, legendInside: { corner: "right", lift: 0 }, legendScale: { terrain: 1.2, population: 1.0 },
    keepRanges: ["Andes", "Amazon Basin", "Atacama Desert", "Brazilian Highlands", "Patagonia", "Pampas", "Guiana Highlands", "Gran Chaco"],
    keepSeas: ["Pacific Ocean", "Caribbean Sea", "Lake Titicaca"], keepLakes: ["Lake Titicaca"],
    cities: ["São Paulo", "Buenos Aires", "Lima", "Bogotá", "Rio de Janeiro", "Santiago"] },
});
Object.assign(PIN_REGIONS, {
  "africa": { crop: [20, 40, 1480, 1380], maxMH: { terrain: 940, population: 880 }, countryPx: 20, contextPx: 17,
    keepRanges: ["Sahara", "Atlas Mountains", "Ethiopian Highlands", "Congo Basin", "Kalahari", "Namib Desert", "Drakensberg", "Great Rift Valley", "Libyan Desert", "Nubian Desert", "Ahaggar", "Tibesti"],
    keepSeas: ["Atlantic Ocean", "Indian Ocean", "Mediterranean Sea", "Red Sea", "Gulf of Guinea", "Arabian Sea", "Lake Tanganyika", "Lake Malawi"], keepLakes: ["Lake Tanganyika", "Lake Malawi"],
    cities: ["Cairo", "Kinshasa", "Johannesburg", "Nairobi", "Addis Ababa"] },
  "middle-east": { political: { hide: ["Mediterranean Sea", "Red Sea"], hideSmall: ["Persian Gulf"], promote: { LEBANON: "country" }, labelLeaders: ["LEBANON"], nudge: { LEBANON: [-105, 40], CYPRUS: [30, 25] } }, crop: [0, 0, 1650, 1400], maxMH: { terrain: 940, population: 880 }, countryPx: 22, contextPx: 18, seaFirst: true, seaMinPx: 15, offLand: ["CYPRUS"],
    keepRanges: ["Zagros Mountains", "Taurus Mountains", "Elburz", "Caucasus", "Rub' al Khali", "Nafud Desert", "Syrian Desert", "Anatolian Plateau", "Iranian Plateau", "Asir Mountains", "Sinai"],
    keepSeas: ["Persian Gulf", "Red Sea", "Mediterranean Sea", "Black Sea", "Caspian Sea", "Arabian Sea", "Gulf of Aden", "Gulf of Oman"],
    cities: ["Istanbul", "Tehran", "Cairo", "Baghdad", "Riyadh", "Ankara"] },
});
Object.assign(PIN_REGIONS, {
  "south-asia": { political: { hide: ["Sri Jayawardenepura Kotte"] }, crop: [60, 40, 1590, 1420], nudge: { "Himalayas": [10, -115] }, maxMH: { terrain: 940, population: 880 }, countryPx: 22, contextPx: 18,
    keepRanges: ["Himalayas", "Thar Desert", "Karakoram", "Hindu Kush", "Western Ghats", "Deccan Plateau", "Eastern Ghats", "Ganges Plain", "Sulaiman Range", "Aravalli Range", "Balochistan"],
    keepSeas: ["Arabian Sea", "Bay of Bengal", "Indian Ocean"],
    cities: ["Mumbai", "New Delhi", "Kolkata", "Dhaka", "Karachi", "Bengaluru", "Lahore"] },
  "east-asia": { political: { nudge: { "Lake Baikal": [35, -45], "Yellow Sea": [-50, 70], "NORTH KOREA": [25, -40], "SOUTH KOREA": [40, 45], "JAPAN": [-5, -40] } }, crop: [100, 110, 1290, 889], legendScale: { terrain: 1.9, population: 1.55 }, ctaPx: 34, compact: 44, cityAlt: true, maxMH: { terrain: 940, population: 880 }, countryPx: 22, contextPx: 18, seaFirst: true, seaMinPx: 15,
    keepRanges: ["Tibetan Plateau", "Gobi Desert", "Taklamakan Desert", "Tian Shan", "Kunlun", "Altai", "Greater Khingan", "Sichuan Basin", "North China Plain", "Loess Plateau", "Qinling", "Yunnan Plateau", "Changbai Mountains"],
    keepSeas: ["Sea of Japan (East Sea)", "East China Sea", "Yellow Sea", "South China Sea", "Philippine Sea", "Pacific Ocean", "Sea of Okhotsk", "Lake Baikal"], keepLakes: ["Lake Baikal"],
    cities: ["Tokyo", "Shanghai", "Beijing", "Seoul", "Guangzhou", "Osaka", "Chongqing", "Taipei"] },
});
Object.assign(PIN_REGIONS, {
  "southeast-asia": { political: { ownLand: true, nudge: { PHILIPPINES: [0, -45], MALAYSIA: [8, 48] } }, crop: [0, 0, 1650, 1366], nudge: { "PHILIPPINES": [0, -75], "SPRATLY IS. (DISPUTED)": [-154, 98] }, forceNames: ["South China Sea"], disputeReach: 90, promote: { "BRUNEI": "country", "SINGAPORE": "country", "TIMOR-LESTE": "country", "PARACEL IS. (DISPUTED)": "dispute", "SPRATLY IS. (DISPUTED)": "dispute", "SCARBOROUGH SHOAL (DISPUTED)": "dispute" }, maxMH: { terrain: 940, population: 880 }, countryPx: 22, contextPx: 18, seaMinPx: 15,
    keepRanges: ["Annamite Range", "Barisan Mountains", "Bornean Highlands", "New Guinea Highlands", "Shan Plateau", "Arakan Yoma", "Central Plain", "Mekong Delta", "Khorat Plateau", "Cordillera Central"],
    keepSeas: ["South China Sea", "Andaman Sea", "Java Sea", "Philippine Sea", "Gulf of Thailand", "Celebes Sea", "Banda Sea", "Indian Ocean", "Pacific Ocean", "Sulu Sea"],
    cityAlt: true, cities: ["Manila", "Ho Chi Minh City", "Jakarta", "Bangkok", "Hanoi", "Yangon"] },
  "oceania": { crop: [40, 300, 1010, 740], forceNames: ["Great Dividing Range"], promote: { "NEW ZEALAND": "country", "FIJI": "country", "SOLOMON ISLANDS": "country", "VANUATU": "country", "TONGA": "country", "SAMOA": "country"}, maxMH: { terrain: 940, population: 880 }, countryPx: 22, contextPx: 18, legendScale: { terrain: 1.9, population: 1.55 },
    keepRanges: ["Great Dividing Range", "Great Sandy Desert", "Simpson Desert", "Great Victoria Desert", "Southern Alps", "Gibson Desert", "Kimberley", "Cape York Peninsula"],
    keepSeas: ["South Pacific Ocean", "North Pacific Ocean", "Coral Sea", "Tasman Sea", "Indian Ocean", "Timor Sea", "Arafura Sea", "Great Australian Bight"],
    cities: ["Sydney", "Melbourne", "Auckland", "Perth", "Brisbane"] },
});
Object.assign(PIN_REGIONS, {
  "central-america-caribbean": { political: { hideSmall: ["Caribbean Sea"] }, crop: [0, 470, 1130, 860], maxMH: { terrain: 940, population: 880 }, countryPx: 22, contextPx: 18, seaMinPx: 15, cityAlt: true,
    promote: { BAHAMAS: "country", JAMAICA: "country", "EL SALVADOR": "country" }, compact: 60, legendScale: { terrain: 1.9, population: 1.55 },
    keepRanges: ["Sierra Madre de Chiapas", "Guatemalan Highlands", "Cordillera Central", "Sierra Maestra", "Mosquito Coast", "Yucatán Peninsula"],
    keepSeas: ["Caribbean Sea", "Gulf of Mexico", "Pacific Ocean", "Atlantic Ocean", "Bay of Campeche", "Gulf of Honduras"], keepLakes: ["Lake Nicaragua"],
    cities: ["Havana", "Guatemala City", "Panama City", "Santo Domingo", "Managua", "San José", "Port-au-Prince", "Kingston"] },
});
// The political view's per-region settings: the capitals in order of prominence (the famous ones win the space), a country name that sits off the crop, small countries to name.
const CALLOUTS = { "east-asia": ["Seoul", "Pyongyang", "Taipei", "Ulaanbaatar"], "south-america": ["Buenos Aires", "Bogotá"], "southeast-asia": ["Bangkok", "Manila", "Hanoi", "Kuala Lumpur"], africa: ["Kinshasa"], "middle-east": ["Baghdad"], oceania: ["Wellington"], "central-america-caribbean": ["Guatemala City"] }; // capitals that may take a name in open space with a short leader line
const POLITICAL = {
  europe: { capitals: ["Paris", "Berlin", "London", "Madrid", "Rome", "Moscow", "Kyiv", "Warsaw", "Athens", "Vienna", "Stockholm", "Oslo", "Helsinki", "Bucharest", "Lisbon", "Budapest", "Prague", "Amsterdam", "Brussels", "Dublin", "Belgrade", "Sofia", "Bern", "Copenhagen", "Minsk"] },
  "east-asia": { capitals: ["Beijing", "Tokyo", "Seoul", "Pyongyang", "Ulaanbaatar", "Taipei"] },
  africa: { capitals: ["Cairo", "Abuja", "Addis Ababa", "Kinshasa", "Nairobi", "Algiers", "Khartoum", "Luanda", "Cape Town", "Tripoli", "Rabat", "Dakar", "Accra", "Dar es Salaam", "Antananarivo"] },
  "middle-east": { capitals: ["Tehran", "Ankara", "Riyadh", "Baghdad", "Cairo", "Damascus", "Amman", "Jerusalem", "Beirut", "Baku", "Tbilisi", "Yerevan", "Sanaa", "Muscat", "Abu Dhabi"] },
  "central-asia": { capitals: ["Astana", "Tashkent", "Kabul", "Ashgabat", "Bishkek", "Dushanbe"] },
  "south-asia": { capitals: ["New Delhi", "Islamabad", "Dhaka", "Kathmandu", "Thimphu", "Sri Jayawardenepura Kotte"] },
  "southeast-asia": { capitals: ["Jakarta", "Manila", "Bangkok", "Hanoi", "Kuala Lumpur", "Naypyidaw", "Phnom Penh", "Vientiane"] },
  oceania: { capitals: ["Canberra", "Wellington", "Port Moresby"] },
  "north-america": { capitals: ["Washington, D.C.", "Ottawa", "Mexico City", "Honolulu"] },
  "south-america": { capitals: ["Brasília", "Buenos Aires", "Bogotá", "Lima", "Santiago", "Caracas", "Quito", "Montevideo", "Asunción"] },
  "central-america-caribbean": { capitals: ["Havana", "Guatemala City", "Panama City", "Santo Domingo", "San José", "Kingston", "Managua", "Tegucigalpa", "Port-au-Prince"] },
};
const COUNTRY_PINS = {
  germany: { seas: ["North Sea", "Baltic Sea"], cities: ["Berlin", "Hamburg", "Munich", "Cologne", "Frankfurt", "Stuttgart"], compact: 60, cityAlt: true, maxMH: 900 },
  italy: { nudge: { "Ligurian Sea": [-55, 0], "Adriatic Sea": [50, -5] }, seas: ["Mediterranean Sea", "Adriatic Sea", "Tyrrhenian Sea", "Ionian Sea", "Ligurian Sea"], cities: ["Rome", "Milan", "Naples", "Palermo"], compact: 60, cityAlt: true, maxMH: 900 },
  brazil: { nudge: { "São Paulo": [0, 34], "Atlantic Ocean": [65, 0] }, seas: ["Atlantic Ocean"], cities: ["São Paulo", "Rio de Janeiro", "Brasília", "Salvador", "Manaus", "Fortaleza"], compact: 60, cityAlt: true, maxMH: 900 },
  mexico: { seas: ["Gulf of Mexico", "Pacific Ocean"], cities: ["Mexico City", "Guadalajara", "Monterrey", "Tijuana"], compact: 60, cityAlt: true, maxMH: 900 },
  canada: { nudge: { "Ottawa": [0, 13], "Toronto": [0, 6], "Hudson Bay": [-45, 25], "Atlantic Ocean": [70, 50] }, seas: ["Pacific Ocean", "Atlantic Ocean", "Hudson Bay", "Arctic Ocean", "Labrador Sea"], cities: ["Toronto", "Montreal", "Ottawa", "Vancouver", "Calgary"], compact: 60, cityAlt: true, maxMH: 900 },
  australia: { nudge: { "Southern Ocean": [-85, 10] }, seas: ["Indian Ocean", "Coral Sea", "Tasman Sea", "Southern Ocean"], cities: ["Sydney", "Melbourne", "Brisbane", "Perth", "Canberra"], compact: 60, cityAlt: true, maxMH: 900 },
};
const DETAIL_COUNTRIES = JSON.parse(fs.readFileSync(path.join(ROOT, "site.config.json"), "utf8")).detailPages;

// Which theme reads better at a glance, per kind of image.
const THEME = { population: "dark", terrain: "light", political: "light" };
for (const a of process.argv) { const m = a.match(/^--(population|terrain)=(light|dark)$/); if (m) THEME[m[1]] = m[2]; }

// Population images whose frame shows Thailand say why it is dotted (see NODATA_UNUSABLE in scripts/regional-thematic.mjs).
const THAILAND_NOTE = "Thailand is dotted: WorldPop's 2024 cells for it are faulty (most of its people in a few patches), so no density is drawn.";
const NOTE = { "southeast-asia": THAILAND_NOTE, "east-asia": THAILAND_NOTE, "south-asia": THAILAND_NOTE };
const NAME = { "middle-east": "the Middle East" }; // "Population density of the Middle East"
const regionName = (r) => NAME[r.id] || r.name;
const countryName = (slug) => slug.charAt(0).toUpperCase() + slug.slice(1);

// ---------- the regional maps' projection: the page's scale in SVG units per Earth radius ----------
// The frames are in scripts/build-maps.mjs (REGIONS); read here instead of copied, evaluating only that object literal.
function regionConfigs() {
  const src = fs.readFileSync(path.join(ROOT, "scripts/build-maps.mjs"), "utf8");
  const i = src.indexOf("const REGIONS = {");
  let depth = 0, j = src.indexOf("{", i);
  const start = j;
  for (; j < src.length; j++) { if (src[j] === "{") depth++; else if (src[j] === "}" && !--depth) break; }
  const stub = new Proxy(function () {}, { get: (t, k) => (k === Symbol.iterator ? function* () {} : stub), apply: () => stub }); // the data lists the object refers to are not needed here
  const scope = new Proxy({}, { has: (t, k) => typeof k === "string" && !(k in globalThis), get: (t, k) => (k === Symbol.unscopables ? undefined : stub) });
  return new Function("scope", `with (scope) { return (${src.slice(start, j + 1)}); }`)(scope);
}
function pageScale(R) { // the same fit as build-maps.mjs: SVG units per unit of the unit sphere, and the page's height
  const D2R = Math.PI / 180, lon0 = R.lon0 * D2R, lat0 = R.lat0 * D2R;
  const laea = (lon, lat) => {
    const l = lon * D2R, p = lat * D2R;
    const k = Math.sqrt(2 / (1 + Math.sin(lat0) * Math.sin(p) + Math.cos(lat0) * Math.cos(p) * Math.cos(l - lon0)));
    return [k * Math.cos(p) * Math.sin(l - lon0), k * (Math.cos(lat0) * Math.sin(p) - Math.sin(lat0) * Math.cos(p) * Math.cos(l - lon0))];
  };
  const F = R.frame, pts = [];
  if (F.points) for (const [lo, la] of F.points) pts.push(laea(lo, la));
  else for (let i = 0; i <= 200; i++) {
    const lon = F.west + ((F.east - F.west) * i) / 200, lat = F.south + ((F.north - F.south) * i) / 200;
    pts.push(laea(lon, F.south), laea(lon, F.north), laea(F.west, lat), laea(F.east, lat));
  }
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  let minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  if (F.points) { const m = (F.margin ?? 0.03) * Math.max(maxX - minX, maxY - minY); minX -= m; maxX += m; minY -= m; maxY += m; }
  const width = R.width || 1400, scale = width / (maxX - minX);
  return { scale, width, height: Math.round((maxY - minY) * scale) };
}
// A round length for the scale bar: the one that makes the bar closest to 15% of the map's width.
function niceBar(unitsPerKm, mapWidth) {
  const options = [50, 100, 200, 250, 300, 500, 1000, 1500, 2000, 2500, 3000, 4000, 5000];
  return options.reduce((best, km) => (Math.abs(km * unitsPerKm - 0.15 * mapWidth) < Math.abs(best * unitsPerKm - 0.15 * mapWidth) ? km : best));
}

// ---------- the list of images ----------
function jobs(only) {
  const cfg = regionConfigs(), list = [];
  for (const r of MAP_REGIONS) for (const kind of ["population", "terrain"]) {
    const g = pageScale(cfg[r.id]);
    const km = niceBar(g.scale / 6371, g.width);
    list.push({
      id: r.id, kind, file: `${kind === "population" ? "population-density" : "terrain"}-${r.id}.png`, dark: THEME[kind] === "dark",
      url: `file://${ROOT}/maps/${r.id}/index.html#${kind}`, svgSel: "svg.map-svg", rasterDir: path.join(RASTERS, r.id), expect: { width: g.width, height: g.height },
      title: kind === "population" ? `Population density of ${regionName(r)}` : `Terrain of ${regionName(r)}`,
      sub: kind === "population" ? "People per km² of land, in 1 km cells (2024 estimates)" : "Elevation, shaded relief and major landforms",
      scale: { km, units: (km * g.scale) / 6371 }, note: kind === "population" ? NOTE[r.id] : undefined,
    });
  }
  for (const [id, pc] of Object.entries(PIN_REGIONS)) for (const kind of ["terrain", "population"]) {
    const R = cfg[id], g = pageScale(R), r = MAP_REGIONS.find((x) => x.id === id), km = niceBar(g.scale / 6371, g.width * (pc.crop ? pc.crop[2] / g.width : 1));
    list.push({
      id: `${id}-pinterest-${kind}`, rasterId: id, kind, file: `pinterest/${kind}/${kind === "population" ? "population-density" : "terrain"}-${id}-pinterest.png`, dark: THEME[kind] === "dark",
      url: `file://${ROOT}/maps/${id}/index.html#${kind}`, svgSel: "svg.map-svg", rasterDir: path.join(RASTERS, id), expect: { width: g.width, height: g.height },
      title: `Map of ${regionName(r)}`, sub: kind === "population" ? "Population density" : "Terrain",
      scale: { km, units: (km * g.scale) / 6371 },
      pinterest: { canvas: [1000, 1500], pad: 40, crop: pc.crop || [0, 0, g.width, g.height], keepRanges: pc.keepRanges || [], keepSeas: pc.keepSeas || [], countryNames: true, view: kind, forceNames: pc.forceNames || [], keepLakes: pc.keepLakes || [], keepCities: kind === "population" ? pc.cities || [] : [], legendScale: (typeof pc.legendScale === "object" ? pc.legendScale[kind] : pc.legendScale) || (kind === "population" ? 1.4 : 1.5), maxMH: typeof pc.maxMH === "object" ? pc.maxMH[kind] : pc.maxMH, seaFirst: !!pc.seaFirst, seaMinPx: pc.seaMinPx, nudge: pc.nudge || {}, ...(pc.ctaPx ? { ctaPx: pc.ctaPx } : {}), ...(pc.compact ? { compact: pc.compact } : {}), ...(pc.cityAlt ? { cityAlt: true } : {}), ...(pc.promote ? { promote: pc.promote } : {}), ...(pc.disputeReach ? { disputeReach: pc.disputeReach } : {}), offLand: pc.offLand || [], legendInside: pc.legendInside, ...(pc.countryPx ? { countryPx: pc.countryPx, contextPx: pc.contextPx } : {}) },
    });
  }
  for (const [id, pc] of Object.entries(PIN_REGIONS)) { // the political view: the page's own colours, borders and disputed areas, with country names first and then the capitals that fit
    const R = cfg[id], g = pageScale(R), r = MAP_REGIONS.find((x) => x.id === id), km = niceBar(g.scale / 6371, g.width * (pc.crop ? pc.crop[2] / g.width : 1));
    const html = fs.readFileSync(path.join(ROOT, "maps", id, "index.html"), "utf8"), caps0 = [...new Set([...html.matchAll(/<text class="capname[^"]*"[^>]*>(.*?)<\/text>/g)].map((m) => m[1].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()))], pri = POLITICAL[id]?.capitals || [], caps = [...pri.filter((c) => caps0.includes(c)), ...caps0.filter((c) => !pri.includes(c))];
    list.push({
      id: `${id}-pinterest-political`, rasterId: id, kind: "political", file: `pinterest/political/political-${id}-pinterest.png`, dark: false,
      url: `file://${ROOT}/maps/${id}/index.html`, svgSel: "svg.map-svg", rasterDir: path.join(RASTERS, id), expect: { width: g.width, height: g.height },
      title: `Map of ${regionName(r)}`, sub: "Political map", scale: { km, units: (km * g.scale) / 6371 },
      pinterest: { canvas: [1000, 1500], pad: 40, crop: pc.crop || [0, 0, g.width, g.height], legendSel: ".no-legend", keepRanges: [], keepSeas: pc.keepSeas || [], countryNames: true, view: "political", forceNames: pc.forceNames || [], keepLakes: pc.keepLakes || [], keepCities: caps, cityPx: 19, citiesLast: true, legendScale: 1.4, maxMH: pc.political?.maxMH || (typeof pc.maxMH === "object" ? pc.maxMH.terrain : pc.maxMH), seaFirst: !!pc.seaFirst, seaMinPx: pc.seaMinPx, nudge: pc.political?.nudge || {}, ...(pc.political?.relocate ? { relocate: pc.political.relocate } : {}), ...(pc.political?.cityReach ? { cityReach: pc.political.cityReach } : {}), leaders: CALLOUTS[id] || [], rename: { "København": "Copenhagen" }, ...(pc.political?.labelLeaders ? { labelLeaders: pc.political.labelLeaders, labelCodes: { LEBANON: "LBN" } } : {}), ...(pc.political?.ownLand ? { ownLand: true } : {}), ...(pc.political?.hide ? { hide: pc.political.hide } : {}), ...(CALLOUTS[id] ? {} : {}), ...(pc.political?.hideSmall ? { hideSmall: pc.political.hideSmall } : {}), ...(pc.political?.forceNames ? { forceNames: [...(pc.forceNames || []), ...pc.political.forceNames] } : {}), ...(pc.political?.countryReach ? { countryReach: pc.political.countryReach } : {}), ...(pc.political?.topCities ? { topCities: pc.political.topCities } : {}), debugFail: !!process.env.PIN_DEBUG, ...(pc.political?.promote || pc.promote ? { promote: { ...(pc.promote || {}), ...(pc.political?.promote || {}) } } : {}), ...(pc.disputeReach ? { disputeReach: pc.disputeReach } : {}), offLand: pc.offLand || [], cityAlt: true, countryPx: pc.countryPx || 22, contextPx: pc.contextPx || 18 },
    });
  }
  for (const slug of DETAIL_COUNTRIES) {
    const pc = COUNTRY_PINS[slug] || {}, html = fs.readFileSync(path.join(ROOT, "country", slug, "details", "index.html"), "utf8");
    const vb = html.slice(html.indexOf('id="map-density"')).match(/viewBox="0 0 (\d+) (\d+)"/), W = +vb[1], H = +vb[2];
    const sb = html.slice(html.indexOf('id="map-density"')).match(/class="scalebar"[^>]*>\s*<path d="M0 -4V0H([\d.]+)V-4[^>]*>.*?>([\d,]+) km</s), km = +sb[2].replace(/,/g, "");
    list.push({
      id: `${slug}-pinterest`, rasterId: slug, kind: "population", file: `pinterest/countries/population-density-${slug}-pinterest.png`, dark: THEME.population === "dark",
      url: `file://${ROOT}/country/${slug}/details/index.html`, svgSel: "#map-density svg.map-svg", rasterDir: path.join(RASTERS, slug),
      title: `Map of ${countryName(slug)}`, sub: "Population density", scale: { km, units: +sb[1] },
      pinterest: { canvas: [1000, 1500], pad: 40, crop: pc.crop || [0, 0, W, H], legendSel: ".legend", keepRanges: [], keepSeas: pc.seas || [], countryNames: true, view: "population", forceNames: pc.forceNames || [], keepLakes: [], keepCities: pc.cities || [], legendScale: pc.legendScale || 1.4, maxMH: pc.maxMH, seaFirst: !!pc.seaFirst, seaMinPx: pc.seaMinPx, nudge: pc.nudge || {}, ...(pc.compact ? { compact: pc.compact } : {}), ...(pc.cityAlt ? { cityAlt: true } : {}), ...(pc.promote ? { promote: pc.promote } : {}), offLand: pc.offLand || [], legendInside: pc.legendInside, countryPx: pc.countryPx || 22, contextPx: pc.contextPx || 18 },
    });
  }
  for (const slug of DETAIL_COUNTRIES) list.push({
    id: slug, kind: "population", file: `population-density-${slug}.png`, dark: THEME.population === "dark",
    url: `file://${ROOT}/country/${slug}/details/index.html`, svgSel: "#map-density svg.map-svg", rasterDir: path.join(RASTERS, slug),
    title: `Population density of ${countryName(slug)}`, sub: "People per km² of land, in 1 km cells (2024 estimates)", scale: null,
  });
  return only.length ? list.filter((j) => only.includes(j.id)) : list;
}

// ---------- rasters at twice the page's size ----------
function redrawRasters(ids) {
  const env = { ...process.env, THEMATIC_RASTER_SCALE: "2", THEMATIC_RASTER_OUT: RASTERS, DETAILS_RASTER_SCALE: "2", DETAILS_RASTER_OUT: RASTERS };
  for (const id of ids) {
    fs.mkdirSync(path.join(RASTERS, id), { recursive: true });
    console.log(`rasters: ${id}`);
    const script = DETAIL_COUNTRIES.includes(id) ? "build-country-details.mjs" : "build-maps.mjs";
    execFileSync("node", [path.join(ROOT, "scripts", script), id, "--rasters"], { cwd: ROOT, env, stdio: "ignore" });
  }
}

// ---------- headless Chrome over the DevTools protocol ----------
async function launchChrome() {
  if (!CHROME) throw new Error("Google Chrome is needed. Install it or set CHROME_PATH.");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "reddit-maps-"));
  const port = 9300 + Math.floor(Math.random() * 500);
  const proc = spawn(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--allow-file-access-from-files", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
  let target;
  for (let i = 0; i < 100 && !target; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"); } catch {}
    if (!target) await new Promise((r) => setTimeout(r, 100));
  }
  if (!target) { proc.kill(); throw new Error("Chrome did not start"); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map(), waiters = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
    else if (m.method) for (const w of waiters.slice()) if (w.method === m.method) { waiters.splice(waiters.indexOf(w), 1); w.res(m.params); }
  };
  const send = (method, params = {}) => new Promise((res, rej) => { const n = ++id; pending.set(n, { res, rej }); ws.send(JSON.stringify({ id: n, method, params })); });
  const once = (method) => new Promise((res) => waiters.push({ method, res }));
  await send("Page.enable");
  const close = async () => { try { ws.close(); } catch {} proc.kill(); await new Promise((r) => setTimeout(r, 500)); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); } catch {} };
  return { send, once, close };
}

// What runs in the page: keep only the map, add the title, scale bar and credit, use the larger rasters.
const COMPOSE = String.raw`(async (p) => {
  const root = document.documentElement;
  root.classList.toggle("dark", p.dark);
  await new Promise((r) => setTimeout(r, 400));
  const svg = document.querySelector(p.svgSel);
  if (!svg) throw new Error("no map svg");
  const vb = svg.viewBox.baseVal, W = vb.width, u = W / 1000;
  const btn = svg.closest("button.map-open"), card = btn.parentElement;
  // everything but the map's card and the hidden definitions the map refers to
  for (let n = card; n && n !== root; n = n.parentElement) for (const sib of n.parentElement.children) {
    if (sib !== n && !sib.matches('svg[width="0"], script, style, link')) sib.style.setProperty("display", "none", "important");
  }
  for (const c of card.children) if (c !== btn) c.style.setProperty("display", "none", "important");
  const cs = getComputedStyle(document.body);
  const bg = cs.backgroundColor, fg = cs.color;
  const style = document.createElement("style");
  style.textContent = "html,body{margin:0!important;padding:0!important;background:" + bg + "!important;min-width:0!important;overflow:visible!important}" +
    "main,.page-card,.map-card{margin:0!important;padding:0!important;border:0!important;box-shadow:none!important;background:transparent!important;max-width:none!important}" +
    ".map-open{width:" + W + "px!important;max-width:none!important;margin:0!important;pointer-events:none!important;cursor:default!important;border-radius:" + 10 * u + "px!important}" +
    ".map-open::after,.map-open::before{display:none!important}";
  document.head.appendChild(style);
  const pad = 36 * u;
  card.style.cssText += ";display:block!important;box-sizing:border-box!important;width:" + (W + 2 * pad) + "px!important;min-width:0!important;padding:" + 30 * u + "px " + pad + "px " + 24 * u + "px!important;background:" + bg + ";color:" + fg + ";font-family:'Helvetica Neue',Helvetica,Arial,'Segoe UI',sans-serif";
  const mk = (css, text) => { const d = document.createElement("div"); d.style.cssText = css; if (text) d.textContent = text; return d; };
  const head = mk("margin:0 0 " + 20 * u + "px");
  head.append(mk("font-size:" + 46 * u + "px;font-weight:700;line-height:1.1;letter-spacing:-0.01em", p.title), mk("font-size:" + 22 * u + "px;margin-top:" + 7 * u + "px;opacity:0.72", p.sub));
  card.insertBefore(head, btn);
  const foot = mk("display:flex;justify-content:space-between;align-items:flex-end;gap:" + 30 * u + "px;margin-top:" + 18 * u + "px");
  const left = mk("min-width:0");
  if (p.scale) {
    const L = p.scale.units, h = 8 * u, fs = 14 * u, w = L + fs * 3, ns = "http://www.w3.org/2000/svg";
    const s = document.createElementNS(ns, "svg");
    s.setAttribute("width", w); s.setAttribute("height", h + fs * 2 + 4 * u); s.setAttribute("viewBox", "0 0 " + w + " " + (h + fs * 2 + 4 * u)); s.style.display = "block"; s.style.overflow = "visible";
    const x0 = 1.2 * u, seg = [0, 0.25, 0.5, 0.75];
    let g = "";
    seg.forEach((a, i) => { g += '<rect x="' + (x0 + a * L) + '" y="' + fs * 1.3 + '" width="' + L / 4 + '" height="' + h + '" fill="' + (i % 2 ? "none" : fg) + '" stroke="' + fg + '" stroke-width="' + 1.2 * u + '"/>'; });
    const lab = (x, t, a) => '<text x="' + x + '" y="' + fs * 1.0 + '" font-size="' + fs + '" fill="' + fg + '" text-anchor="' + a + '">' + t + "</text>";
    g += lab(x0, "0", "start") + lab(x0 + L / 2, (p.scale.km / 2).toLocaleString("en-US"), "middle") + lab(x0 + L, p.scale.km.toLocaleString("en-US") + " km", "middle");
    s.innerHTML = g;
    left.append(s, mk("font-size:" + 12.5 * u + "px;opacity:0.62;margin-top:" + 2 * u + "px", "Approximate: the scale varies across the map"));
    if (p.note) left.append(mk("font-size:" + 12.5 * u + "px;opacity:0.62;margin-top:" + 3 * u + "px", p.note));
  }
  const credit = mk("font-size:" + 17 * u + "px;opacity:0.72;text-align:right;white-space:nowrap", p.credit);
  foot.append(left, credit);
  card.appendChild(foot);
  // the larger rasters, once the theme is set (the page puts its own back when the theme changes)
  const imgs = [...svg.querySelectorAll("image.raster")];
  for (const im of imgs) im.setAttribute("href", "file://" + p.rasterDir + "/" + im.getAttribute(p.dark ? "data-dark" : "data-light"));
  const shown = imgs.filter((im) => im.getBoundingClientRect().width > 0);
  await Promise.all(imgs.filter((im) => im.closest("g:not([style*='none'])")).map((im) => new Promise((res, rej) => { const i = new Image(); i.onload = () => i.decode().then(res, res); i.onerror = () => rej(new Error("raster missing: " + im.getAttribute("href"))); i.src = im.getAttribute("href"); })));
  await document.fonts.ready;
  await new Promise((r) => setTimeout(r, 900));
  const r = card.getBoundingClientRect();
  return { w: Math.ceil(r.width), h: Math.ceil(r.height), svgW: W, svgH: vb.height, rasters: shown.length };
})`;

// What runs in the page for the tall Pinterest pin: the same stripped-down page, but the map is cropped to p.crop, the legend and scale bar sit
// below it, and the labels are enlarged for a phone and sorted out (see below). Everything here changes only this one image; the page's own
// labels (what the site and the wide images show) are not touched.
const COMPOSE_TALL = String.raw`(async (p) => {
  const root = document.documentElement;
  root.classList.toggle("dark", p.dark);
  await new Promise((r) => setTimeout(r, 400));
  const svg = document.querySelector(p.svgSel);
  if (!svg) throw new Error("no map svg");
  const btn = svg.closest("button.map-open"), card = btn.parentElement;
  for (let n = card; n && n !== root; n = n.parentElement) for (const sib of n.parentElement.children) {
    if (sib !== n && !sib.matches('svg[width="0"], script, style, link')) sib.style.setProperty("display", "none", "important");
  }
  for (const c of card.children) if (c !== btn) c.style.setProperty("display", "none", "important");
  const cs = getComputedStyle(document.body), bg = cs.backgroundColor, fg = cs.color;
  const [CW, CH] = p.canvas, PAD = p.pad, MW = CW - 2 * PAD;
  const [cx, cy, cw, ch] = p.crop;
  let mapW = MW, MH = Math.round((mapW * ch) / cw);
  if (p.maxMH && MH > p.maxMH) { MH = p.maxMH; mapW = Math.round((MH * cw) / ch); } // a tall region: the map is narrower than the canvas and centered
  const k = mapW / cw, mapLeft = PAD + (MW - mapW) / 2; // k: pixels per SVG unit
  svg.setAttribute("viewBox", [cx, cy, cw, ch].join(" "));
  if (p.countryNames) for (const o of svg.querySelectorAll(".inset, .inset-outline")) o.style.setProperty("display", "none", "important"); // the small corner maps (Hawaii, the Galápagos, the Levant) and the box on the main map that marks where an inset comes from: the pin has no inset
  const style = document.createElement("style");
  style.textContent = "html,body{margin:0!important;padding:0!important;background:" + bg + "!important;min-width:0!important;overflow:visible!important}" +
    "main,.page-card,.map-card{margin:0!important;padding:0!important;border:0!important;box-shadow:none!important;background:transparent!important;max-width:none!important}" +
    ".map-open{display:block!important;width:" + mapW + "px!important;height:" + MH + "px!important;max-width:none!important;margin:0 " + mapLeft + "px!important;pointer-events:none!important;cursor:default!important;border-radius:12px!important;overflow:hidden!important}" +
    ".map-open::after,.map-open::before{display:none!important}.map-open svg.map-svg{display:block!important;width:" + mapW + "px!important;height:" + MH + "px!important}";
  document.head.appendChild(style);
  card.style.cssText += ";display:block!important;position:relative!important;box-sizing:border-box!important;width:" + CW + "px!important;height:" + CH + "px!important;min-width:0!important;padding:0!important;background:" + bg + ";color:" + fg + ";font-family:'Helvetica Neue',Helvetica,Arial,'Segoe UI',sans-serif;overflow:hidden";
  const mk = (css, text) => { const d = document.createElement("div"); d.style.cssText = css; if (text) d.textContent = text; return d; };
  const head = mk("padding:" + p.top + "px " + PAD + "px 0;margin:0 0 " + p.gap + "px");
  const tEl = mk("font-size:" + p.titlePx + "px;font-weight:700;line-height:1.1;letter-spacing:-0.01em;white-space:nowrap", p.title);
  head.append(tEl, mk("font-size:" + p.subPx + "px;font-weight:600;margin-top:8px;opacity:0.72", p.sub));
  card.insertBefore(head, btn);
  for (let px = p.titlePx; px > 40 && tEl.scrollWidth > MW; px -= 2) tEl.style.fontSize = px + "px"; // a long region name shrinks to fit the width

  // ----- the larger rasters, as in the wide image -----
  const imgs = [...svg.querySelectorAll("image.raster")];
  for (const im of imgs) im.setAttribute("href", "file://" + p.rasterDir + "/" + im.getAttribute(p.dark ? "data-dark" : "data-light"));
  const shown = imgs.filter((im) => im.getBoundingClientRect().width > 0);
  await Promise.all(imgs.filter((im) => im.closest("g:not([style*='none'])")).map((im) => new Promise((res, rej) => { const i = new Image(); i.onload = () => i.decode().then(res, res); i.onerror = () => rej(new Error("raster missing: " + im.getAttribute("href"))); i.src = im.getAttribute("href"); })));
  await document.fonts.ready;

  // ----- legend and scale bar below the map -----
  let legendRect = null;
  const lg = svg.querySelector(p.legendSel);
  const row = mk("display:flex;justify-content:space-between;align-items:flex-end;margin:0 " + PAD + "px");
  if (lg) {
    const ns = "http://www.w3.org/2000/svg", g = lg.cloneNode(true), bb = g.querySelector(".legend-box"), S = p.legendScale;
    g.removeAttribute("transform");
    if (p.view === "population") { // the page's tall list of 8 classes, in two columns of 4, so it takes half the height
      const sw = [...g.querySelectorAll(".legend-sw")], tx = [...g.querySelectorAll(".legend-text")];
      const rows = Math.ceil(sw.length / 2); // 8 classes, or 9 where the map has a "No data" class
      sw.forEach((r, i) => { const c = i >= rows ? 1 : 0, rw = i % rows; r.setAttribute("x", 14 + c * 140); r.setAttribute("y", 40 + rw * 17); tx[i].setAttribute("x", 44 + c * 140); tx[i].setAttribute("y", 50 + rw * 17); });
      bb.setAttribute("width", 28 + 280); bb.setAttribute("height", 40 + rows * 17 + 6);
    } else bb.setAttribute("width", 234); // a little wider than the page's: the "m" after 3,000 sat on its edge
    const L = +bb.getAttribute("width"), H = +bb.getAttribute("height"), ls = document.createElementNS(ns, "svg");
    ls.setAttribute("class", "map-svg legend-svg"); ls.setAttribute("data-view", p.view); ls.setAttribute("viewBox", "-1 -1 " + (L + 2) + " " + (H + 2));
    ls.style.cssText = "display:block;width:" + (L + 2) * S + "px;height:" + (H + 2) * S + "px;overflow:visible;flex:none";
    ls.appendChild(g); row.appendChild(ls);
    for (const o of svg.querySelectorAll(".legend")) o.style.setProperty("display", "none", "important"); // the page's own, small legend, if the crop shows it
  }
  if (p.scale) {
    const upk = p.scale.units / p.scale.km, km = [100, 200, 300, 400, 500, 600, 800, 1000, 1200, 1500, 2000, 2500, 3000].find((v) => v * upk * k >= 160) || p.scale.km; // the bar is at least 160 px long, so its numbers do not run together
    p.scale = { km, units: km * upk };
    const Lb = p.scale.units * k, h = 12, fs = 21, ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), w = Lb + fs * 3;
    s.setAttribute("width", w); s.setAttribute("height", h + fs * 2 + 6); s.setAttribute("viewBox", "0 0 " + w + " " + (h + fs * 2 + 6)); s.style.cssText = "display:block;overflow:visible;flex:none";
    let g = ""; const x0 = 2;
    [0, 0.25, 0.5, 0.75].forEach((a, i) => { g += '<rect x="' + (x0 + a * Lb) + '" y="' + fs * 1.4 + '" width="' + Lb / 4 + '" height="' + h + '" fill="' + (i % 2 ? "none" : fg) + '" stroke="' + fg + '" stroke-width="1.6"/>'; });
    const lab = (x, t, a) => '<text x="' + x + '" y="' + fs + '" font-size="' + fs + '" fill="' + fg + '" text-anchor="' + a + '">' + t + "</text>";
    g += lab(x0, "0", "start") + lab(x0 + Lb / 2, (p.scale.km / 2).toLocaleString("en-US"), "middle") + lab(x0 + Lb, p.scale.km.toLocaleString("en-US") + " km", "middle");
    s.innerHTML = g;
    const sc = mk("display:flex;flex-direction:column;align-items:flex-end;flex:none;max-width:400px" + (p.legendInside ? ";background:" + bg + "e6;padding:10px 14px 8px;border-radius:8px" : ""));
    sc.append(s, mk("font-size:" + (p.noteSize - 2) + "px;opacity:0.62;margin-top:10px;text-align:right;white-space:nowrap", "Scale is approximate"));
    row.appendChild(sc);
  }
  if (!lg) row.style.justifyContent = "flex-end";
  card.appendChild(row);
  if (p.legendInside) { // the legend and scale bar sit on the map's empty ocean (corner: "left" or "right"), not in a row under it
    const right = p.legendInside.corner === "right";
    row.style.cssText = "position:absolute;display:flex;flex-direction:column;gap:12px;align-items:" + (right ? "flex-end" : "flex-start") + ";" + (right ? "right" : "left") + ":" + (mapLeft + 22) + "px;top:0";
    const top0 = card.getBoundingClientRect().top, mb = btn.getBoundingClientRect().bottom - top0;
    row.style.top = mb - row.getBoundingClientRect().height - 12 - (p.legendInside.lift || 0) + "px";
    const q = row.getBoundingClientRect(), padq = 6;
    legendRect = [[q.left - padq, q.top - padq], [q.right + padq, q.top - padq], [q.right + padq, q.bottom + padq], [q.left - padq, q.bottom + padq]]; // labels keep clear of it
  }
  // ----- labels: enlarge for a phone, then sort out what collides -----
  const log = { dropped: [], moved: [], leaders: [] };
  const frame = svg.getBoundingClientRect();
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest(".legend"); };
  const onFrame = (el) => { const r = el.getBoundingClientRect(); return r.right > frame.left && r.left < frame.right && r.bottom > frame.top && r.top < frame.bottom; };
  const txt = (el) => el.textContent.replace(/\s+/g, " ").trim();
  const corners = (el, pad) => { const b = el.getBBox(), m = el.getScreenCTM(); return [[b.x - pad, b.y - pad], [b.x + b.width + pad, b.y - pad], [b.x + b.width + pad, b.y + b.height + pad], [b.x - pad, b.y + b.height + pad]].map(([x, y]) => { const q = new DOMPoint(x, y).matrixTransform(m); return [q.x, q.y]; }); };
  const sat = (A, B) => { for (const poly of [A, B]) for (let i = 0; i < 4; i++) { const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % 4], nx = y1 - y2, ny = x2 - x1; let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9; for (const [x, y] of A) { const d = x * nx + y * ny; a0 = Math.min(a0, d); a1 = Math.max(a1, d); } for (const [x, y] of B) { const d = x * nx + y * ny; b0 = Math.min(b0, d); b1 = Math.max(b1, d); } if (a1 < b0 || b1 < a0) return false; } return true; };
  const kind = (t) => (t.classList.contains("lbl") && p.promote[txt(t)]) || kind0(t); // promote: a small callout the region needs (its island states) is placed like a country name or a disputed-area name
  const inside = (poly) => poly.every(([x, y]) => x >= frame.left + 11 && x <= frame.right - 11 && y >= frame.top + 11 && y <= frame.bottom - 11);
  const scaleAbout = (el, K, mode) => {
    const b = el.getBBox(); let ox = b.x + b.width / 2, oy = b.y + b.height / 2;
    if (mode === "anchor") { const t = el.querySelector("tspan") || el; ox = +(t.getAttribute("x") ?? el.getAttribute("x") ?? 0); oy = +(t.getAttribute("y") ?? el.getAttribute("y") ?? 0); }
    el.dataset.base = el.getAttribute("transform") || "";
    el.dataset.ox = ox; el.dataset.oy = oy;
    el.setAttribute("transform", el.dataset.base + " translate(" + ox + " " + oy + ") scale(" + K + ") translate(" + -ox + " " + -oy + ")");
  };
  const setPlace = (el, K, dx, dy) => { const ox = +el.dataset.ox, oy = +el.dataset.oy; el.setAttribute("transform", "translate(" + dx + " " + dy + ") " + el.dataset.base + " translate(" + ox + " " + oy + ") scale(" + K + ") translate(" + -ox + " " + -oy + ")"); };

  if (p.relocate) for (const t of svg.querySelectorAll("text.lbl")) { const q = p.relocate[t.textContent.replace(/\s+/g, " ").trim()]; if (q) t.setAttribute("transform", "translate(" + q[0] + " " + q[1] + ")"); } // a country name that sits off the crop, moved onto the part of the country that shows
  const all = [...svg.querySelectorAll("text")].filter((t) => vis(t) && onFrame(t));
  const kind0 = (t) => t.classList.contains("th-range") ? "range" : t.classList.contains("sea") ? "sea" : t.classList.contains("capname") || t.classList.contains("th-cityname") ? "city" : t.classList.contains("lbl") ? (t.classList.contains("context") ? "context" : t.classList.contains("dispute") ? "dispute" : t.classList.contains("country") && p.countryNames ? "country" : null) || (t.classList.contains("small") || t.closest(".callouts") || (+t.getAttribute("font-size") || 99) < 12.5 ? "small" : "country") : "other";
  const fsOf = (t) => (+t.getAttribute("font-size") || 10) * k; // the label's font size in pixels of the final image

  // A phone shows this pin about 0.4 times its size, so it keeps only what stays readable: the four main seas and the four biggest mountain ranges, each at
  // least p.minPx pixels tall. No country names, capitals, lakes or minor landforms, and so no dots or leader lines either. A name that finds no room is left out.
  // With p.countryNames the pin also keeps every country name (the region's own, the neighbours', the disputed-area label), enlarged to p.countryPx / p.contextPx.
  const keepName = (t, kd) => (kd === "range" && p.keepRanges.includes(txt(t))) || (kd === "sea" && p.keepSeas.includes(txt(t))) || (kd === "city" && p.keepCities.includes(txt(t))) || (p.countryNames && (kd === "country" || kd === "context" || kd === "dispute"));
  for (const t of all) if (!keepName(t, kind(t)) && kind(t) !== "other") { t.style.display = "none"; log.removed = (log.removed || 0) + 1; }
  const dots = [...svg.querySelectorAll("circle.cap, circle.th-city, circle.c, circle.city, rect.city")];
  const dcx = (d) => d.tagName === "rect" ? +d.getAttribute("x") + +d.getAttribute("width") / 2 : +d.getAttribute("cx"), dcy = (d) => d.tagName === "rect" ? +d.getAttribute("y") + +d.getAttribute("height") / 2 : +d.getAttribute("cy");
  for (const d of dots) d.style.display = "none";
  const dotOf = new Map(); // a kept city's dot: the nearest one to its name
  for (const t of all) if (kind(t) === "city" && t.style.display !== "none") {
    const tx = +t.getAttribute("x"), ty = +t.getAttribute("y"); let best, bd = 1e9;
    for (const d of dots) { const dd = Math.hypot(dcx(d) - tx, dcy(d) - ty); if (dd < bd) { bd = dd; best = d; } }
    if (best) dotOf.set(t, best);
    if (best && t.getAttribute("text-anchor") !== "start") { t.setAttribute("text-anchor", "start"); t.setAttribute("x", best.getAttribute("cx")); t.setAttribute("y", +best.getAttribute("cy") + 3); } // a capital's name sits under its dot on the page: it goes beside it, like the other cities
  }
  { const top = svg.querySelector("g.labels") || svg; for (const t of svg.querySelectorAll("text.sea")) if (t.parentNode !== top) top.appendChild(t); } // a sea name is drawn over the land layer, where the country pages put it under
  for (const l of svg.querySelectorAll("line.leader, .scalebar, .callout-ring")) l.style.display = "none"; // the country pages' own scale bar and callout rings: the pin has its own bar

  const landPaths = [...svg.querySelectorAll("path[data-code], g.land path, path.land, defs path[id^=\"shape-\"]")]; // every country shape, the neighbours (drawn over a label in the population view) too
  const onLand = (t, rows = [0.3, 0.7], only = landPaths) => { // does a sea name's baseline run across land?
    const b = t.getBBox(), m = t.getCTM();
    for (const f of rows) for (let i = 0; i <= 40; i++) { const q = new DOMPoint(b.x + (b.width * i) / 40, b.y + b.height * f).matrixTransform(m); if (only.some((c) => c.isPointInFill(q.matrixTransform(c.getCTM().inverse())))) return true; }
    return false;
  };
  const ownCache = new Map();
  const ownPaths = (t) => { // the shapes under the name's original place: the small island it names
    if (!ownCache.has(t)) { const b = t.getBBox(), m = t.getCTM(), c = new DOMPoint(b.x + b.width / 2, b.y + b.height / 2).matrixTransform(m); ownCache.set(t, landPaths.filter((q) => q.hasAttribute("data-code") && q.isPointInFill(c.matrixTransform(q.getCTM().inverse())))); }
    return ownCache.get(t);
  };
  const keepOrder = (t) => { const i = p.keepRanges.indexOf(txt(t)); return i < 0 ? 99 : i; };
  const forced = (t) => p.forceNames.includes(txt(t)), lakeOk = (t) => p.keepLakes.includes(txt(t));
  const rank = (t) => forced(t) ? -1 : (p.seaFirst && kind(t) === "sea") ? -0.7 : (p.countryNames ? { city: p.citiesLast ? ((p.topCities && p.keepCities.indexOf(txt(t)) < p.topCities) ? -0.5 : 2) : -0.5, country: 0, dispute: 1, range: 3, sea: 4, context: 5 } : { range: 0, sea: 1 })[kind(t)] ?? 6; // ranges first, then the countries (when kept), then waters, then the neighbours
  const targetOf = (t) => { const kd = kind(t); return kd === "country" ? p.countryPx : kd === "city" ? p.cityPx : kd === "context" || kd === "dispute" ? p.contextPx : p.targetPx; };
  const minOf = (t) => { const kd = kind(t); return forced(t) ? 17 : (kd === "sea" && p.seaMinPx) ? p.seaMinPx : lakeOk(t) ? 18 : kd === "city" ? p.cityPx * 0.9 : kd === "country" ? p.countryPx * 0.8 : kd === "context" || kd === "dispute" ? p.contextPx * 0.9 : kd === "range" ? p.minPx - 4 : p.minPx; };
  const lblFrom = new Map(); // a country name that moves to a free spot keeps a leader line to where the country is
  if (p.labelLeaders) for (const t of svg.querySelectorAll("text")) if (p.labelLeaders.includes(txt(t))) { const b = t.getBBox(), c = new DOMPoint(b.x + b.width / 2, b.y + b.height / 2).matrixTransform(t.getScreenCTM()); lblFrom.set(t, c); }
  if (p.hide) for (const t of svg.querySelectorAll("text")) if (p.hide.includes(txt(t))) t.style.display = "none"; // tiny or duplicate names the pin does not want
  if (p.hideSmall) for (const nm of p.hideSmall) { const ts = [...svg.querySelectorAll("text")].filter((t) => txt(t) === nm); if (ts.length) { let big = ts[0]; for (const t of ts) if (t.getBoundingClientRect().width > big.getBoundingClientRect().width) big = t; for (const t of ts) if (t !== big) t.style.display = "none"; } } // of a name that appears twice, only the larger stays
  const placed = []; // [{poly, el}]
  if (legendRect) placed.push({ poly: legendRect, el: null });
  const reserved = []; // where the kept cities' names would sit: the country names keep clear of these if they can
  const hits = (poly, res) => placed.some((q) => sat(poly, q.poly)) || (res && reserved.some((q) => sat(poly, q.poly)));
  const items = all.filter((t) => t.style.display !== "none").sort((a, b) => rank(a) - rank(b) || (kind(a) === "range" ? keepOrder(a) - keepOrder(b) : 0) || (p.citiesLast && kind(a) === "city" ? p.keepCities.indexOf(txt(a)) - p.keepCities.indexOf(txt(b)) : 0) || b.getBBox().width * b.getBBox().height - a.getBBox().width * a.getBBox().height); // countries first (when kept), then ranges, then seas, then the neighbours; the longer names first
  const process_debug = !!p.debugFail, codeOf = new Map(), droppedCodes = new Set();
  if (p.citiesLast) { // which country each name belongs to, so that no capital stays on the map when its country's name is dropped
    const shapes = [...svg.querySelectorAll("path[data-code]")];
    const codeAt = (x, y) => { const pt = new DOMPoint(x, y); const hit = shapes.find((sh) => { try { return sh.isPointInFill(pt); } catch (e) { return false; } }); return hit ? hit.getAttribute("data-code") : null; };
    p.codeAt = codeAt;
    const sinv = shapes.length ? shapes[0].getScreenCTM().inverse() : null;
    p.overOther = (poly, own) => { if (!sinv || !own) return false; const xs = poly.map((q) => q[0]), ys = poly.map((q) => q[1]); for (let i = 0; i <= 6; i++) for (let j = 0; j <= 2; j++) { const q = new DOMPoint(Math.min(...xs) + (Math.max(...xs) - Math.min(...xs)) * i / 6, Math.min(...ys) + (Math.max(...ys) - Math.min(...ys)) * (0.2 + 0.3 * j)).matrixTransform(sinv), c = codeAt(q.x, q.y); if (c && c !== own) return true; } return false; };
    for (const t of items) if (kind(t) === "country") { const bb = t.getBBox(), m = t.transform.baseVal.consolidate(); let q = new DOMPoint(bb.x + bb.width / 2, bb.y + bb.height / 2); if (m) q = q.matrixTransform(m.matrix); const c = codeAt(q.x, q.y); if (c) codeOf.set(t, c); }
  }
  const ring = []; // offsets in pixels, nearest first: a label slides only as far as its kind may (reach)
  for (const r of [0, 8, 14, 20, 28, 36, 46, 58, 72, 90, 110, 130, 155, 180, 205]) for (let a = 0; a < (r ? 16 : 1); a++) { const th = (a * Math.PI) / 8 + 0.2; ring.push([Math.round(r * Math.cos(th)), Math.round(r * 0.75 * Math.sin(th)), r]); }
  const reach = (kd) => ({ country: p.countryReach || 90, dispute: p.disputeReach || 36, context: 46, sea: 130, city: p.cityReach || (p.cityAlt ? 26 : 40) })[kd] ?? 155;
  for (const t of items) if (kind(t) === "city" && (!p.citiesLast || (p.topCities && p.keepCities.indexOf(txt(t)) < p.topCities))) { scaleAbout(t, 1, "anchor"); { const nd = p.nudge[txt(t)] || [0, 0]; setPlace(t, Math.max(1, p.cityPx / fsOf(t)), nd[0], nd[1]); } reserved.push({ poly: corners(t, 4), el: t }); t.setAttribute("transform", t.dataset.base); if (!t.dataset.base) t.removeAttribute("transform"); }
  for (const t of items) {
    const kd = kind(t);
    if (kd === "other") continue;
    if (lakeOk(t)) t.classList.add("out"); // the page's halo for a name over land
    const mine = reserved.findIndex((q) => q.el === t); if (mine >= 0) reserved.splice(mine, 1);
    scaleAbout(t, 1, kd === "city" ? "anchor" : "center");
    if (p.offLand.includes(txt(t))) ownPaths(t);
    let ok = false;
    for (const res of kd === "country" || kd === "dispute" ? [true, false] : [true]) {
    for (const kk of [...new Set([targetOf(t), minOf(t)].map((v) => Math.max(1, v / fsOf(t))))]) { // the target size, then the smallest allowed; never smaller than the page's own
      for (const [dx0, dy, rr] of ring) {
        if (rr > (p.offLand.includes(txt(t)) ? 205 : reach(kd))) break;
        for (const flip of kd === "city" && p.cityAlt ? [0, 1, 2] : [0]) { // a city's name goes right of its dot (the dot first, so it never reads as a full stop after the name), with a gap; where that does not fit, centred under the dot or over it
        const nd = p.nudge[txt(t)] || [0, 0], w = kd === "city" ? t.getBBox().width * kk : 0, dxs = [7 / k, -w / 2, -w / 2][flip], dys = [0, (p.cityPx + 6) / k, -10 / k][flip];
        const dx = dx0 + nd[0] + (kd === "city" ? dxs : 0);
        setPlace(t, kk, dx, dy + nd[1] + (kd === "city" ? dys : 0));
        const poly = corners(t, 4);
        if (kd === "city" && process_debug) { const f = ((log.cityFail ||= {})[txt(t)] ||= { out: 0, hit: 0, tried: 0 }); f.tried++; if (!inside(poly)) f.out++; else if (hits(poly, res)) { f.hit++; const q = placed.find((q2) => sat(poly, q2.poly)); (f.by ||= {})[q && q.el ? txt(q.el) : "legend"] = 1; } }
        if (!inside(poly) || hits(poly, res) || (kd === "city" && p.ownLand && dotOf.get(t) && p.overOther(poly, p.codeAt(dcx(dotOf.get(t)), dcy(dotOf.get(t))))) || (kd === "sea" && !lakeOk(t) && onLand(t)) || (p.offLand.includes(txt(t)) && onLand(t, [-0.2, 0.1, 0.5, 0.9, 1.2], ownPaths(t)))) continue; // offLand: a small island whose name would hide it sits beside it, in the water
        placed.push({ poly, el: t }); ok = true; const dot = dotOf.get(t); if (kd === "city") (log.cities ||= []).push(txt(t) + (dot ? " [" + dot.tagName + " " + dcx(dot) + "," + dcy(dot) + "]" : " [no dot]")); if (dot) { dot.style.display = ""; if (dot.tagName === "rect") { const w = 9 / k, x = dcx(dot), y = dcy(dot); dot.setAttribute("x", x - w / 2); dot.setAttribute("y", y - w / 2); dot.setAttribute("width", w); dot.setAttribute("height", w); dot.setAttribute("transform", "rotate(45 " + x + " " + y + ")"); } else dot.setAttribute("r", 4.6 / k); dot.style.setProperty("fill", fg, "important"); dot.style.setProperty("stroke", bg, "important"); dot.style.setProperty("stroke-width", 1.8 / k + "px", "important"); } if (dx || dy) log.moved.push(txt(t)); break;
        }
        if (ok) break;
      }
      if (ok) break;
    }
    if (ok) break;
    }
    if (!ok && kd === "city" && p.leaders && p.leaders.includes(txt(t)) && dotOf.get(t)) { // a capital that fits nowhere beside its dot: a name in open space nearby with a short leader line to the dot
      const dot = dotOf.get(t), nd = p.nudge[txt(t)] || [0, 0], dp = new DOMPoint(dcx(dot), dcy(dot)).matrixTransform(dot.getScreenCTM()), par = dot.parentNode, inv = par.getScreenCTM().inverse();
      const cands = []; for (const rpx of [30, 42, 56, 72, 92, 116, 140, 165]) for (let a = 0; a < 24; a++) { const th = (a * Math.PI) / 12 + 0.1; cands.push([Math.cos(th) * rpx / k, Math.sin(th) * rpx / k]); }
      const kk = Math.max(1, p.cityPx / fsOf(t));
      for (const [ox, oy, pass] of [...cands.map((c) => [...c, 0]), ...cands.map((c) => [...c, 1])]) { // the second pass may take the room of a sea or neighbour name (a capital matters more); never a country name
        setPlace(t, kk, ox + nd[0], oy + nd[1]);
        const poly = corners(t, 4); { const f = ((log.callFail ||= {})[txt(t)] ||= { out: 0, hit: 0, line: 0, n: 0 }); f.n++; if (!inside(poly)) f.out++; else { const bl = placed.filter((q) => sat(poly, q.poly)); if (bl.length) { f.hit++; for (const q of bl) (f.by ||= {})[q.el ? txt(q.el) + ":" + kind(q.el) : "nil"] = (f.by[q.el ? txt(q.el) + ":" + kind(q.el) : "nil"] || 0) + 1; } } }
        if (p.ownLand && p.overOther(poly, p.codeAt(dcx(dot), dcy(dot)))) continue;
        const blockers = placed.filter((q) => sat(poly, q.poly));
        if (!inside(poly) || (pass === 0 ? blockers.length : blockers.some((q) => !q.el || !["sea", "context"].includes(kind(q.el)) || forced(q.el)))) continue;
        const xs = poly.map((q) => q[0]), ys = poly.map((q) => q[1]), nx = Math.min(Math.max(dp.x, Math.min(...xs) + 3), Math.max(...xs) - 3), ny = Math.min(Math.max(dp.y, Math.min(...ys) + 3), Math.max(...ys) - 3);
        const len = Math.hypot(nx - dp.x, ny - dp.y); if (len < 6) continue;
        const ux = (ny - dp.y) / len, uy = -(nx - dp.x) / len, lp = [[dp.x + ux * 1.5, dp.y + uy * 1.5], [nx + ux * 1.5, ny + uy * 1.5], [nx - ux * 1.5, ny - uy * 1.5], [dp.x - ux * 1.5, dp.y - uy * 1.5]];
        if (placed.some((q) => (q.el === null ? q.poly !== legendRect : (kind(q.el) === "city" || (p.ownLand && ["country", "dispute"].includes(kind(q.el))))) && sat(lp, q.poly))) { log.callFail[txt(t)].line++; continue; }
        const a = new DOMPoint(dp.x, dp.y).matrixTransform(inv), b = new DOMPoint(nx, ny).matrixTransform(inv), ln = document.createElementNS("http://www.w3.org/2000/svg", "line");
        ln.setAttribute("x1", a.x); ln.setAttribute("y1", a.y); ln.setAttribute("x2", b.x); ln.setAttribute("y2", b.y); ln.setAttribute("class", "cityleader");
        ln.style.cssText = "stroke:#14171c;stroke-width:1.3px;vector-effect:non-scaling-stroke;pointer-events:none"; par.appendChild(ln);
        for (const q of blockers) { q.el.style.display = "none"; log.dropped.push(txt(q.el) + " (room for " + txt(t) + ")"); placed.splice(placed.indexOf(q), 1); const ix = (log.kept || []).indexOf(txt(q.el)); }
        placed.push({ poly, el: t }); placed.push({ poly: lp, el: null }); ok = true; dot.style.display = "";
        if (dot.tagName === "rect") { const w = 9 / k, x = dcx(dot), y = dcy(dot); dot.setAttribute("x", x - w / 2); dot.setAttribute("y", y - w / 2); dot.setAttribute("width", w); dot.setAttribute("height", w); }
        (log.cities ||= []).push(txt(t) + " [callout]"); break;
      }
    }
    if (!ok) { if (codeOf.has(t)) droppedCodes.add(codeOf.get(t)); t.style.display = "none"; log.dropped.push(txt(t)); if (kd === "country" || kd === "dispute") (log.lostCountries ||= []).push(txt(t)); }
  }
  if (p.citiesLast && droppedCodes.size) for (const t of items) if (kind(t) === "city" && t.style.display !== "none") { // a capital is shown only with its country's name
    const dot = dotOf.get(t), c = dot ? p.codeAt(dcx(dot), dcy(dot)) : null;
    if (c && droppedCodes.has(c)) { t.style.display = "none"; dot.style.display = "none"; log.dropped.push(txt(t) + " (its country has no name)"); }
  }
  for (const [t, c00] of lblFrom) {
    let c0 = c00; const shp = p.labelCodes && p.labelCodes[txt(t)] && svg.querySelector('path[data-code="' + p.labelCodes[txt(t)] + '"]'); if (shp) { const bb = shp.getBBox(); c0 = new DOMPoint(bb.x + bb.width / 2, bb.y + bb.height / 2).matrixTransform(shp.getScreenCTM()); } // the country itself, not where the page put its callout // LEBANON and the like: a line from the name to the country
    if (t.style.display === "none") continue;
    const poly = corners(t, 2), xs = poly.map((q) => q[0]), ys = poly.map((q) => q[1]), nx = Math.min(Math.max(c0.x, Math.min(...xs)), Math.max(...xs)), ny = Math.min(Math.max(c0.y, Math.min(...ys)), Math.max(...ys));
    if (Math.hypot(nx - c0.x, ny - c0.y) < 10) continue;
    const par = t.parentNode, inv = par.getScreenCTM().inverse(), a = new DOMPoint(c0.x, c0.y).matrixTransform(inv), b = new DOMPoint(nx, ny).matrixTransform(inv), ln = document.createElementNS("http://www.w3.org/2000/svg", "line");
    ln.setAttribute("x1", a.x); ln.setAttribute("y1", a.y); ln.setAttribute("x2", b.x); ln.setAttribute("y2", b.y); ln.style.cssText = "stroke:#14171c;stroke-width:1.3px;vector-effect:non-scaling-stroke;pointer-events:none"; par.appendChild(ln);
    const dotc = document.createElementNS("http://www.w3.org/2000/svg", "circle"); dotc.setAttribute("cx", a.x); dotc.setAttribute("cy", a.y); dotc.setAttribute("r", 2.4 / k); dotc.style.cssText = "fill:#14171c"; par.appendChild(dotc);
  }
  if (p.view === "population") for (const t of svg.querySelectorAll("text.lbl")) { // one style for every country name: white with a heavy dark outline (reads on cream land, purple and dark water alike)
    if (t.style.display === "none" || !vis(t)) continue;
    const st = (k2, v) => t.style.setProperty(k2, v, "important");
    st("fill", p.dark ? "#ffffff" : "#14171c"); st("stroke", p.dark ? "#06080c" : "#ffffff"); st("stroke-width", "5px"); st("vector-effect", "non-scaling-stroke"); st("paint-order", "stroke"); st("stroke-linejoin", "round"); st("opacity", "1");
  }
  const sizes = {};
  for (const t of svg.querySelectorAll("text")) { if (t.style.display === "none" || !vis(t) || !onFrame(t)) continue; const m = t.getScreenCTM(), fs = (+t.getAttribute("font-size") || 10) * Math.hypot(m.a, m.b); (sizes[kind(t)] ||= []).push(Math.round(fs * 10) / 10); }
  log.sizes = Object.fromEntries(Object.entries(sizes).map(([kd, v]) => [kd, { n: v.length, min: Math.min(...v), median: v.sort((a, b) => a - b)[v.length >> 1], max: Math.max(...v) }]));
  if (p.rename) for (const t of svg.querySelectorAll("text")) if (p.rename[txt(t)]) t.textContent = p.rename[txt(t)]; // English names, once everything is placed
  log.kept = placed.filter((q) => q.el).map((q) => txt(q.el));
  const cta = mk("position:absolute;left:" + PAD + "px;right:" + PAD + "px;top:0;font-size:" + p.ctaPx + "px;font-weight:600;line-height:1.2;white-space:nowrap", p.cta);
  card.appendChild(cta);
  const foot = mk("position:absolute;left:" + PAD + "px;right:" + PAD + "px;bottom:" + p.footBottom + "px");
  const [site, ...rest] = p.credit.split(" · ");
  foot.append(mk("font-size:" + p.sitePx + "px;font-weight:700;line-height:1.15", site), mk("font-size:" + p.creditSize + "px;opacity:0.78;white-space:nowrap;margin-top:4px", rest.join(" · ")));
  card.appendChild(foot);
  await new Promise((r) => setTimeout(r, 900));
  for (let px = p.ctaPx; px > 22 && cta.scrollWidth > MW; px -= 1) cta.style.fontSize = px + "px"; // one line, whatever the wording
  { // the space left between the map and the footer is split into three equal gaps: map to legend row, row to the call to action, call to action to the footer
    const top = card.getBoundingClientRect().top, mapB = btn.getBoundingClientRect().bottom - top, rowH = row.getBoundingClientRect().height, ctaH = cta.getBoundingClientRect().height, footTop = foot.getBoundingClientRect().top - top;
    if (p.legendInside) {
      const gap = Math.max(14, (footTop - mapB - ctaH) / 2); log.gap = Math.round(gap);
      cta.style.top = mapB + gap + "px";
    } else {
      let gap = Math.max(14, (footTop - mapB - rowH - ctaH) / 3); log.gap = Math.round(gap);
      if (p.compact && gap > p.compact) { // a wide region leaves a lot of height: keep the map, legend, call to action and footer close, and share what is left between the top and the bottom margins
        const extra = 3 * (gap - p.compact), up = p.keepTop ? 0 : extra / 2; // keepTop: the title stays at the top and the spare space goes below the call to action
        head.style.paddingTop = p.top + up + "px"; foot.style.bottom = p.footBottom + up + "px";
        gap = p.compact; log.shiftedBy = Math.round(up);
        row.style.marginTop = gap + "px"; cta.style.top = mapB + up + gap + rowH + gap + "px";
      } else {
        row.style.marginTop = gap + "px"; cta.style.top = mapB + gap + rowH + gap + "px";
      }
    }
  }
  const r = card.getBoundingClientRect(), rb = row.getBoundingClientRect(), fb = foot.getBoundingClientRect();
  return { w: Math.ceil(r.width), h: Math.ceil(r.height), svgW: 1400, svgH: 1017, rasters: shown.length, log, MH, rowBottom: Math.round(rb.bottom - r.top), footTop: Math.round(fb.top - r.top) };
})`;

async function render(chrome, job) {
  await chrome.send("Emulation.setDeviceMetricsOverride", { width: 2000, height: 1400, deviceScaleFactor: 1, mobile: false });
  await chrome.send("Page.navigate", { url: "about:blank" });
  const loaded = chrome.once("Page.loadEventFired");
  await chrome.send("Page.navigate", { url: job.url });
  await loaded;
  await new Promise((r) => setTimeout(r, 500));
  if (job.pinterest) return renderTall(chrome, job);
  const params = { dark: job.dark, svgSel: job.svgSel, title: job.title, sub: job.sub, credit: CREDIT[job.kind], scale: job.scale, note: job.note, rasterDir: job.rasterDir };
  const res = await chrome.send("Runtime.evaluate", { expression: `${COMPOSE}(${JSON.stringify(params)})`, awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
  const m = res.result.value;
  if (job.expect && (Math.round(m.svgW) !== job.expect.width || Math.abs(m.svgH - job.expect.height) > 1)) throw new Error(`${job.id}: the page is ${m.svgW}x${m.svgH}, the projection says ${job.expect.width}x${job.expect.height}`);
  if (!m.rasters) throw new Error(`${job.id}: no raster is showing`);
  const k = LONG_SIDE / Math.max(m.w, m.h);
  await chrome.send("Emulation.setDeviceMetricsOverride", { width: m.w, height: m.h, deviceScaleFactor: k, mobile: false });
  await new Promise((r) => setTimeout(r, 1200));
  const shot = await chrome.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: m.w, height: m.h, scale: 1 }, captureBeyondViewport: false, fromSurface: true });
  const file = path.join(OUT, job.file);
  fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
  return { file, size: `${Math.round(m.w * k)}x${Math.round(m.h * k)}` };
}

const PIN = { top: 40, gap: 22, minPx: 22, targetPx: 24, legendScale: 1.5, footBottom: 34, creditSize: 26, noteSize: 22, titlePx: 88, subPx: 40, sitePx: 38, countryNames: false, countryPx: 26, contextPx: 21, cityPx: 22, ctaPx: 31, cta: "Population, terrain and political maps of every region", keepCities: [], offLand: [], nudge: {}, promote: {}, forceNames: [], keepLakes: [],
  keepRanges: ["Alps", "Scandinavian Mountains", "Carpathians", "Pyrenees"], keepSeas: ["Mediterranean Sea", "North Sea", "Norwegian Sea", "Baltic Sea", "Barents Sea", "Black Sea"] };
// The tall pin: composed at exactly canvas size, photographed at twice that and scaled down to canvas size (sharper text than drawing at 1x).
async function renderTall(chrome, job) {
  const [cw, ch] = job.pinterest.canvas;
  const params = { view: "terrain", ...PIN, ...job.pinterest, legendSel: job.pinterest.legendSel || `.th-${job.pinterest.view || "terrain"} .legend`, dark: job.dark, svgSel: job.svgSel, title: job.title, sub: job.sub, credit: CREDIT[job.kind], scale: job.scale, rasterRoot: undefined, rasterDir: job.rasterDir };
  let m;
  const compose = async (n, reload) => {
    if (reload) { await chrome.send("Page.navigate", { url: "about:blank" }); const loaded = chrome.once("Page.loadEventFired"); await chrome.send("Page.navigate", { url: job.url }); await loaded; await new Promise((r) => setTimeout(r, 500)); }
    const res = await chrome.send("Runtime.evaluate", { expression: `${COMPOSE_TALL}(${JSON.stringify({ ...params, keepCities: params.keepCities.slice(0, n) })})`, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    return res.result.value;
  };
  // A country name always stays where it can: the names that find no room even with no city named (the smallest states) are given up as they are; the cities
  // are kept as long as they cost no further country name, and otherwise the smallest of them go first.
  let base = new Set();
  const N = params.keepCities.length;
  if (N) { const m0 = await compose(0, false); base = new Set(m0.log.lostCountries || []); }
  const costs = (mm) => (mm.log.lostCountries || []).filter((c) => !base.has(c));
  if (params.citiesLast) { m = await compose(N, true); } else if (N > 12) { // many capitals (the political view): the most that cost no country name, by halving
    let lo = 0, hi = N, best = null;
    m = await compose(N, true);
    if (!costs(m).length) best = N; else {
      while (hi - lo > 1) { const mid = (lo + hi) >> 1, mm = await compose(mid, true); if (costs(mm).length) hi = mid; else { lo = mid; best = mid; } }
      if (best === null) best = 0;
      console.log(`${job.id}: ${best} of ${N} capitals fit without losing a country name`);
      m = await compose(best, true);
    }
  } else for (let n = N; ; n--) {
    m = await compose(n, n < N || N > 0);
    const extra = costs(m);
    if (!extra.length) break;
    if (n === 0) break;
    console.log(`${job.id}: no room for ${extra.join(", ")} with ${n} cities; trying ${n - 1}`);
  }
  if (m.log.lostCountries?.length) console.log(`${job.id}: no room for ${m.log.lostCountries.join(", ")}`);
  if (!m.rasters && job.kind !== "political") throw new Error(`${job.id}: no raster is showing`);
  if (process.env.PIN_DEBUG) console.log(JSON.stringify(m));
  await chrome.send("Emulation.setDeviceMetricsOverride", { width: cw, height: ch, deviceScaleFactor: 2, mobile: false });
  await new Promise((r) => setTimeout(r, 1500));
  const shot = await chrome.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: cw, height: ch, scale: 1 }, captureBeyondViewport: false, fromSurface: true });
  const file = path.join(OUT, job.file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
  return { file, size: `${cw}x${ch}`, resize: [cw, ch] };
}

// A PNG of a map is mostly smooth color: optimize it, and only if it is still over the limit reduce the colors (adaptive palette) until it fits.
function shrink(file, resize) {
  const code = `
import sys, os
from PIL import Image
f, limit = sys.argv[1], int(sys.argv[2])
im = Image.open(f).convert("RGB")
if len(sys.argv) > 4:
    im = im.resize((int(sys.argv[3]), int(sys.argv[4])), Image.Resampling.LANCZOS)
im.save(f, optimize=True)
if os.path.getsize(f) > limit:
    for colors in (256, 192, 128, 96, 64):
        im.quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG).save(f, optimize=True)
        if os.path.getsize(f) <= limit:
            break
print(os.path.getsize(f))`;
  return Number(execFileSync(VENV_PYTHON, ["-I", "-c", code, file, String(Math.floor(MAX_BYTES)), ...(resize ? resize.map(String) : [])], { encoding: "utf8" }).trim());
}

const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const list = jobs(args);
if (!list.length) throw new Error(`Nothing to draw for: ${args.join(" ")}`);
fs.mkdirSync(OUT, { recursive: true });
if (process.argv.includes("--rasters")) redrawRasters([...new Set(list.map((j) => j.rasterId || j.id))]);
for (const id of new Set(list.map((j) => j.rasterId || j.id))) if (!fs.existsSync(path.join(RASTERS, id, list.find((j) => (j.rasterId || j.id) === id).kind === "terrain" ? "terrain-light.webp" : "population-light.webp")) && !fs.existsSync(path.join(RASTERS, id, "density-light.webp"))) throw new Error(`No large rasters for ${id}: run with --rasters`);
const chrome = await launchChrome();
try {
  for (const job of list) {
    const r = await render(chrome, job);
    const bytes = shrink(r.file, r.resize);
    console.log(`${job.file}  ${r.size}  ${(bytes / 1048576).toFixed(2)} MB  (${job.dark ? "dark" : "light"})`);
  }
} finally { await chrome.close(); }
