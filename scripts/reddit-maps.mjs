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
};
const LONG_SIDE = Number(process.env.LONG_SIDE) || 2600; // pixels on the long side of each image
const MAX_BYTES = 4.8 * 1024 * 1024; // Reddit's limit is 20 MB; the request was under 5 MB
const DETAIL_COUNTRIES = JSON.parse(fs.readFileSync(path.join(ROOT, "site.config.json"), "utf8")).detailPages;

// Which theme reads better at a glance, per kind of image.
const THEME = { population: "dark", terrain: "light" };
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

async function render(chrome, job) {
  await chrome.send("Emulation.setDeviceMetricsOverride", { width: 2000, height: 1400, deviceScaleFactor: 1, mobile: false });
  await chrome.send("Page.navigate", { url: "about:blank" });
  const loaded = chrome.once("Page.loadEventFired");
  await chrome.send("Page.navigate", { url: job.url });
  await loaded;
  await new Promise((r) => setTimeout(r, 500));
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

// A PNG of a map is mostly smooth color: optimize it, and only if it is still over the limit reduce the colors (adaptive palette) until it fits.
function shrink(file) {
  const code = `
import sys, os
from PIL import Image
f, limit = sys.argv[1], int(sys.argv[2])
im = Image.open(f).convert("RGB")
im.save(f, optimize=True)
if os.path.getsize(f) > limit:
    for colors in (256, 192, 128, 96, 64):
        im.quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG).save(f, optimize=True)
        if os.path.getsize(f) <= limit:
            break
print(os.path.getsize(f))`;
  return Number(execFileSync(VENV_PYTHON, ["-I", "-c", code, file, String(Math.floor(MAX_BYTES))], { encoding: "utf8" }).trim());
}

const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const list = jobs(args);
if (!list.length) throw new Error(`Nothing to draw for: ${args.join(" ")}`);
fs.mkdirSync(OUT, { recursive: true });
if (process.argv.includes("--rasters")) redrawRasters([...new Set(list.map((j) => j.id))]);
for (const id of new Set(list.map((j) => j.id))) if (!fs.existsSync(path.join(RASTERS, id, list.find((j) => j.id === id).kind === "terrain" ? "terrain-light.webp" : "population-light.webp")) && !fs.existsSync(path.join(RASTERS, id, "density-light.webp"))) throw new Error(`No large rasters for ${id}: run with --rasters`);
const chrome = await launchChrome();
try {
  for (const job of list) {
    const r = await render(chrome, job);
    const bytes = shrink(r.file);
    console.log(`${job.file}  ${r.size}  ${(bytes / 1048576).toFixed(2)} MB  (${job.dark ? "dark" : "light"})`);
  }
} finally { await chrome.close(); }
