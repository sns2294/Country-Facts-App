// The colours and class limits shared by every population-density and terrain raster on the site: the country detail pages
// (scripts/build-country-details.mjs) and the regional Population / Terrain views (scripts/regional-thematic.mjs). One definition, so the two
// kinds of map cannot drift apart. The density palette is read from maps/maps.css (written by scripts/build-density-map.mjs).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cssMaps = fs.readFileSync(path.join(ROOT, "maps/maps.css"), "utf8");
const densityBlock = cssMaps.slice(cssMaps.indexOf("/* density:start"), cssMaps.indexOf("/* density:end"));
const palettes = [...densityBlock.matchAll(/--d0: [^}]*\}/g)].map((m) => [...m[0].matchAll(/--d(\d): (#[0-9a-f]{6})/g)].sort((a, b) => a[1] - b[1]).map((x) => x[2]));
if (palettes.length < 2 || palettes.some((p) => p.length !== 8)) throw new Error("density palette not found in maps/maps.css");
const nodata = [...densityBlock.matchAll(/--nodata: (#[0-9a-f]{6})/g)].map((m) => m[1]);
export const DENSITY = {
  limits: [5, 25, 100, 250, 500, 1000, 2500],
  labels: ["Under 5", "5–25", "25–100", "100–250", "250–500", "500–1,000", "1,000–2,500", "2,500 or more"],
  palette: { light: palettes[0], dark: palettes[1] },
  nodata: { light: nodata[0], dark: nodata[1] },
};
// Lowlands green, uplands yellow to tan, high ground brown, the high mountains grey to white. The dark ramp is built for a dark page: darker overall, but with
// wide steps between lowland, upland and Alpine tones so the three zones stay easy to tell apart.
export const RELIEF_LIGHT = [[0, "#8fc487"], [100, "#a9d492"], [250, "#d3e59c"], [400, "#eee7a1"], [600, "#e3c985"], [900, "#cf9f68"], [1300, "#b3794f"], [1800, "#96644a"], [2400, "#a99b96"], [3000, "#d6d0cc"], [3800, "#f4f2f0"]];
export const RELIEF_DARK = [[0, "#2c5a47"], [100, "#3d6c50"], [250, "#62855a"], [400, "#91905f"], [600, "#a38a58"], [900, "#a87550"], [1300, "#92614a"], [1800, "#8c6e66"], [2400, "#aaa09e"], [3000, "#d2cdcc"], [3800, "#f2f0f0"]];
export const RELIEF = { stops: { light: RELIEF_LIGHT, dark: RELIEF_DARK }, shade: { light: [0.5, 0.8], dark: [0.45, 0.95] }, exaggeration: 7, quality: 82 };
export const BAR_MAX = 3200;
