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
// The Pinterest crop of the Europe map, in the page's SVG units (the page is 1400 x 1017): Portugal to Moscow, Cape to Crete, without Greenland.
const PIN_CROP = [322, 22, 808, 972];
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
  // A tall 2:3 Pinterest pin of the Europe terrain map (see COMPOSE_TALL). Its own id, so naming "europe" still draws only the wide image.
  const eu = pageScale(cfg.europe);
  list.push({
    id: "europe-pinterest", rasterId: "europe", kind: "terrain", file: "terrain-europe-pinterest.png", dark: THEME.terrain === "dark",
    url: `file://${ROOT}/maps/europe/index.html#terrain`, svgSel: "svg.map-svg", rasterDir: path.join(RASTERS, "europe"), expect: { width: eu.width, height: eu.height },
    title: "Terrain of Europe", sub: "Elevation, shaded relief and major landforms",
    scale: { km: 1000, units: (1000 * eu.scale) / 6371 },
    pinterest: { canvas: [1000, 1500], pad: 40, crop: PIN_CROP },
  });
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
  const [cx, cy, cw, ch] = p.crop, MH = Math.round((MW * ch) / cw), k = MW / cw; // k: pixels per SVG unit
  svg.setAttribute("viewBox", [cx, cy, cw, ch].join(" "));
  const style = document.createElement("style");
  style.textContent = "html,body{margin:0!important;padding:0!important;background:" + bg + "!important;min-width:0!important;overflow:visible!important}" +
    "main,.page-card,.map-card{margin:0!important;padding:0!important;border:0!important;box-shadow:none!important;background:transparent!important;max-width:none!important}" +
    ".map-open{display:block!important;width:" + MW + "px!important;height:" + MH + "px!important;max-width:none!important;margin:0 " + PAD + "px!important;pointer-events:none!important;cursor:default!important;border-radius:12px!important;overflow:hidden!important}" +
    ".map-open::after,.map-open::before{display:none!important}.map-open svg.map-svg{display:block!important;width:" + MW + "px!important;height:" + MH + "px!important}";
  document.head.appendChild(style);
  card.style.cssText += ";display:block!important;position:relative!important;box-sizing:border-box!important;width:" + CW + "px!important;height:" + CH + "px!important;min-width:0!important;padding:0!important;background:" + bg + ";color:" + fg + ";font-family:'Helvetica Neue',Helvetica,Arial,'Segoe UI',sans-serif;overflow:hidden";
  const mk = (css, text) => { const d = document.createElement("div"); d.style.cssText = css; if (text) d.textContent = text; return d; };
  const head = mk("padding:" + p.top + "px " + PAD + "px 0;margin:0 0 " + p.gap + "px");
  head.append(mk("font-size:58px;font-weight:700;line-height:1.1;letter-spacing:-0.01em", p.title), mk("font-size:27px;margin-top:8px;opacity:0.72", p.sub));
  card.insertBefore(head, btn);

  // ----- the larger rasters, as in the wide image -----
  const imgs = [...svg.querySelectorAll("image.raster")];
  for (const im of imgs) im.setAttribute("href", "file://" + p.rasterDir + "/" + im.getAttribute(p.dark ? "data-dark" : "data-light"));
  const shown = imgs.filter((im) => im.getBoundingClientRect().width > 0);
  await Promise.all(imgs.filter((im) => im.closest("g:not([style*='none'])")).map((im) => new Promise((res, rej) => { const i = new Image(); i.onload = () => i.decode().then(res, res); i.onerror = () => rej(new Error("raster missing: " + im.getAttribute("href"))); i.src = im.getAttribute("href"); })));
  await document.fonts.ready;

  // ----- labels: enlarge for a phone, then sort out what collides -----
  const log = { dropped: [], moved: [], leaders: [] };
  const frame = svg.getBoundingClientRect();
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest(".legend"); };
  const onFrame = (el) => { const r = el.getBoundingClientRect(); return r.right > frame.left && r.left < frame.right && r.bottom > frame.top && r.top < frame.bottom; };
  const txt = (el) => el.textContent.replace(/\s+/g, " ").trim();
  const corners = (el, pad) => { const b = el.getBBox(), m = el.getScreenCTM(); return [[b.x - pad, b.y - pad], [b.x + b.width + pad, b.y - pad], [b.x + b.width + pad, b.y + b.height + pad], [b.x - pad, b.y + b.height + pad]].map(([x, y]) => { const q = new DOMPoint(x, y).matrixTransform(m); return [q.x, q.y]; }); };
  const sat = (A, B) => { for (const poly of [A, B]) for (let i = 0; i < 4; i++) { const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % 4], nx = y1 - y2, ny = x2 - x1; let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9; for (const [x, y] of A) { const d = x * nx + y * ny; a0 = Math.min(a0, d); a1 = Math.max(a1, d); } for (const [x, y] of B) { const d = x * nx + y * ny; b0 = Math.min(b0, d); b1 = Math.max(b1, d); } if (a1 < b0 || b1 < a0) return false; } return true; };
  const inside = (poly) => poly.every(([x, y]) => x >= frame.left + 8 && x <= frame.right - 8 && y >= frame.top + 8 && y <= frame.bottom - 8);
  const scaleAbout = (el, K, mode) => {
    const b = el.getBBox(); let ox = b.x + b.width / 2, oy = b.y + b.height / 2;
    if (mode === "anchor") { const t = el.querySelector("tspan") || el; ox = +(t.getAttribute("x") ?? el.getAttribute("x") ?? 0); oy = +(t.getAttribute("y") ?? el.getAttribute("y") ?? 0); }
    el.dataset.base = el.getAttribute("transform") || "";
    el.dataset.ox = ox; el.dataset.oy = oy;
    el.setAttribute("transform", el.dataset.base + " translate(" + ox + " " + oy + ") scale(" + K + ") translate(" + -ox + " " + -oy + ")");
  };
  const setPlace = (el, K, dx, dy) => { const ox = +el.dataset.ox, oy = +el.dataset.oy; el.setAttribute("transform", "translate(" + dx + " " + dy + ") " + el.dataset.base + " translate(" + ox + " " + oy + ") scale(" + K + ") translate(" + -ox + " " + -oy + ")"); };
  const dotsAll = [...svg.querySelectorAll("circle.cap, circle.th-city, circle.c")].filter((c) => c.getBoundingClientRect().width > 0);
  const dotBox = (c) => { const r = c.getBoundingClientRect(); return [[r.left - 1, r.top - 1], [r.right + 1, r.top - 1], [r.right + 1, r.bottom + 1], [r.left - 1, r.bottom + 1]]; };
  const dotPt = (c) => [+c.getAttribute("cx"), +c.getAttribute("cy")];
  const nearestDot = (el) => { const t = el.querySelector("tspan") || el, x = +(t.getAttribute("x") ?? el.getAttribute("x") ?? 0), y = +(t.getAttribute("y") ?? el.getAttribute("y") ?? 0); let best = null, bd = 1e9; for (const c of dotsAll) { const [px, py] = dotPt(c), d = Math.hypot(px - x, py - y); if (d < bd) { bd = d; best = c; } } return bd < 16 ? best : null; };

  const all = [...svg.querySelectorAll("text")].filter((t) => vis(t) && onFrame(t));
  const MINOR = ["North European Plain", "East European Plain", "Meseta"]; // plains and plateaus give way to capitals; mountain ranges do not
  const kind = (t) => t.classList.contains("th-range") ? (MINOR.includes(txt(t)) ? "minor" : "range") : t.classList.contains("sea") ? "sea" : t.classList.contains("capname") || t.classList.contains("th-cityname") ? "city" : t.classList.contains("lbl") ? (t.classList.contains("small") || t.closest(".callouts") || (+t.getAttribute("font-size") || 99) < 12.5 ? "small" : "country") : "other";
  // sizes are set in pixels of the final image (a label's font size in SVG units times k), so every small label gets a legible size whatever its native one
  const PX = { small: [p.px.small, p.px.smallMin], city: [p.px.city, p.px.cityMin], range: [p.px.range, p.px.rangeMin], minor: [p.px.range, p.px.rangeMin], sea: [p.px.sea, p.px.seaMin] };
  const fsOf = (t) => (+t.getAttribute("font-size") || 10) * k;
  const rank = { country: 0, small: 1, range: 2, city: 3, minor: 4, sea: 5, other: 6 };

  const toSvgRect = (r) => { const m = svg.getScreenCTM().inverse(), a = new DOMPoint(r.left, r.top).matrixTransform(m), b = new DOMPoint(r.right, r.bottom).matrixTransform(m); return [a.x, a.y, b.x, b.y]; };
  // a callout label (Monaco, Malta...) is joined to its dot by a leader; find the leader from where its end is, and the dot from where it starts
  const calloutLeader = (t) => { if (!t.closest(".callouts")) return null; const r = toSvgRect(t.getBoundingClientRect()); let best = null, bd = 1e9; for (const l of svg.querySelectorAll("g.callouts line.leader")) { const px = +l.getAttribute("x2"), py = +l.getAttribute("y2"), d = Math.hypot(Math.max(r[0] - px, 0, px - r[2]), Math.max(r[1] - py, 0, py - r[3])); if (d < bd) { bd = d; best = l; } } return bd < 25 ? best : null; };
  const dotOf = (t) => { const q = t.previousElementSibling; return q && q.matches("circle.cap, circle.th-city") ? q : nearestDot(t); }; // a capital's dot is drawn just before its name
  const hideLeadersAt = (dot) => { if (!dot) return; const [px, py] = dotPt(dot); for (const l of svg.querySelectorAll("line.leader")) for (const [ex, ey] of [[+l.getAttribute("x1"), +l.getAttribute("y1")], [+l.getAttribute("x2"), +l.getAttribute("y2")]]) if (Math.hypot(ex - px, ey - py) < 3) l.style.display = "none"; };
  const dotAt = (x, y) => dotsAll.find((c) => Math.hypot(...dotPt(c).map((v, i) => v - [x, y][i])) < 3) || null;
  // 1. labels that are only dropped for this image: the Balkans capitals (their dots stay)
  for (const t of all) if (kind(t) === "city" && p.dropNames.includes(txt(t))) {
    t.style.display = "none"; log.dropped.push(txt(t) + " (named drop)"); hideLeadersAt(dotOf(t));
  }
  const items = all.filter((t) => t.style.display !== "none").sort((a, b) => rank[kind(a)] - rank[kind(b)] || (kind(a) === "city" ? a.getBBox().width - b.getBBox().width : kind(a) === "small" ? (+a.getAttribute("font-size") || 10) - (+b.getAttribute("font-size") || 10) || a.getBBox().width - b.getBBox().width : b.getBBox().width * b.getBBox().height - a.getBBox().width * a.getBBox().height));

  const landPaths = [...svg.querySelectorAll("path[data-code]")];
  const onLand = (t) => { // does a sea name's baseline run across land? (lakes are on land by nature)
    if (/^(Lake|Vänern|Vättern)/.test(txt(t))) return false;
    const b = t.getBBox(), m = t.getCTM(), y = b.y + b.height * 0.6;
    for (let i = 0; i <= 18; i++) { const q = new DOMPoint(b.x + (b.width * i) / 18, y).matrixTransform(m); if (landPaths.some((c) => c.isPointInFill(q.matrixTransform(c.getCTM().inverse())))) return true; }
    return false;
  };
  const placed = []; // [{poly, el}]
  const hits = (poly, own) => placed.some((q) => sat(poly, q.poly)) || dotsAll.some((c) => c !== own && sat(poly, dotBox(c)));
  const lux = items.find((t) => txt(t) === "LUXEMBOURG");
  // 2. every other label, most important first: the biggest size that fits, in the first free spot (a capital's name may go left, above or below its dot);
  // a label that fits nowhere is dropped (a capital keeps its dot)
  for (const t of items) {
    if (t === lux) continue;
    const kd = kind(t), cl = kd === "small" ? calloutLeader(t) : null, own = kd === "city" ? dotOf(t) : null;
    if (kd === "country" || kd === "other") {
      let poly = corners(t, 1.5);
      if (!inside(poly)) { // a big name touching the frame: slide it in, or leave it out if it would have to move far
        const xs = poly.map((q) => q[0]), ys = poly.map((q) => q[1]);
        const sx = Math.min(...xs) < frame.left + 8 ? frame.left + 8 - Math.min(...xs) : Math.max(...xs) > frame.right - 8 ? frame.right - 8 - Math.max(...xs) : 0;
        const sy = Math.min(...ys) < frame.top + 8 ? frame.top + 8 - Math.min(...ys) : Math.max(...ys) > frame.bottom - 8 ? frame.bottom - 8 - Math.max(...ys) : 0;
        if (Math.hypot(sx, sy) / k > 40 || t.classList.contains("context")) { t.style.display = "none"; log.dropped.push(txt(t) + " (at the edge)"); continue; }
        scaleAbout(t, 1, "center"); setPlace(t, 1, sx / k, sy / k); poly = corners(t, 1.5); log.moved.push(txt(t));
      }
      placed.push({ poly, el: t });
      continue;
    }
    scaleAbout(t, 1, kd === "city" ? "anchor" : "center");
    const W = t.getBBox().width, anchor = t.getAttribute("text-anchor") || (t.classList.contains("lbl") ? "middle" : "start"), sg = anchor === "end" ? -1 : 1, fs = +t.getAttribute("font-size") || 10;
    const [tpx, mpx] = PX[kd], sizes = [...new Set([tpx, tpx * 0.88, tpx * 0.77, tpx * 0.66].map((v) => Math.max(1, Math.max(v, mpx) / fsOf(t))))]; // only ever enlarged
    if (kd === "small") sizes.push(Math.max(1, 8.5 / fsOf(t))); // a country name is never left out: as a last resort it keeps about its own size
    let ok = false;
    for (const kk of sizes) {
      const ax = -sg * (5.5 + (W * kk) / 2), up = -7.3, dn = 0.7 + 7 * kk, hw = 5.5 + (W * kk) / 2, below = 12.5 + 6.75 * kk;
      const spots = kd === "city"
        ? (anchor === "middle"
          ? [[0, 0], [0, below], [hw, 9.8], [-hw, 9.8], [hw, 0], [-hw, 0]] // centred above its dot: below it, or beside it
          : [[0, 0], [-sg * (11 + W * kk), 0], [ax, up], [ax, dn], [0, up - 2], [0, dn + 1], [-sg * (11 + W * kk), up - 2], [-sg * (11 + W * kk), dn + 1]])
        : [[0, 0], [-14, 0], [14, 0], [0, -11], [0, 11], [-14, -11], [14, -11], [-14, 11], [14, 11], [-30, 0], [30, 0], [-45, 0], [45, 0], [0, -22], [0, 22]];
      for (const [dx, dy] of spots) {
        setPlace(t, kk, dx, dy);
        const poly = corners(t, 1.5);
        if (inside(poly) && !hits(poly, own) && !(kd === "sea" && onLand(t))) { placed.push({ poly, el: t }); ok = true; if (dx || dy) { log.moved.push(txt(t)); if (kd === "city") hideLeadersAt(own); } break; }
      }
      if (ok) break;
    }
    if (!ok && kd === "small" && !cl) { // a country name with no room of its own: the nearest free spot, joined to the country's dot by a short leader
      setPlace(t, 1, 0, 0); // back to where the page put it, to find the country's dot
      const b0 = toSvgRect(t.getBoundingClientRect()), mx = (b0[0] + b0[2]) / 2, my = (b0[1] + b0[3]) / 2;
      let dot = null, dd = 30; for (const c of dotsAll) { const [px, py] = dotPt(c), d = Math.hypot(px - mx, py - my); if (d < dd && c.matches("circle.cap, circle.c")) { dd = d; dot = c; } }
      const kk = Math.max(PX.small[1], 8.5) / fsOf(t), ox = +t.dataset.ox, oy = +t.dataset.oy;
      if (dot) for (let r = 6; r <= 46 && !ok; r += 2) for (let a = 0; a < 360 && !ok; a += 15) {
        const [px, py] = dotPt(dot), tx = px + r * Math.cos((a * Math.PI) / 180) - ox, ty = py + r * Math.sin((a * Math.PI) / 180) - oy;
        setPlace(t, kk, tx, ty);
        const poly = corners(t, 2.5);
        if (inside(poly) && !hits(poly, dot)) {
          const [x0, y0, x1, y1] = toSvgRect(t.getBoundingClientRect()), pad = 1.5, sx = px, sy = py;
          const ln = document.createElementNS(svg.namespaceURI, "line"); ln.setAttribute("class", "leader");
          ln.setAttribute("x1", sx); ln.setAttribute("y1", sy);
          ln.setAttribute("x2", sx < x0 ? x0 - pad : sx > x1 ? x1 + pad : sx); ln.setAttribute("y2", sy < y0 ? y0 - pad : sy > y1 ? y1 + pad : sy);
          t.parentNode.appendChild(ln); placed.push({ poly, el: t }); ok = true; log.moved.push(txt(t) + " (leader)");
        }
      }
    }
    if (!ok) { t.style.display = "none"; log.dropped.push(txt(t)); if (cl) cl.style.display = "none"; if (kd === "city") hideLeadersAt(own); }
  }
  let luxMoved = false;
  if (lux) {
    scaleAbout(lux, 1, "center");
    const dot = dotsAll.find((c) => Math.hypot(...dotPt(c).map((v, i) => v - [660.1, 626.5][i])) < 3);
    let best = null;
    let kk = 1;
    if (dot) {
      const [dx0, dy0] = dotPt(dot), cx0 = +lux.dataset.ox, cy0 = +lux.dataset.oy;
      // the largest size that fits within 55 units of the dot; failing that, the nearest spot at any size
      for (const [pxz, rmax] of [[PX.small[0], 55], [PX.small[0] * 0.85, 55], [PX.small[0] * 0.72, 55], [PX.small[1], 55], [PX.small[1], 170]]) {
        kk = Math.max(pxz, PX.small[1]) / fsOf(lux);
        for (let r = 12; r <= rmax && !best; r += 2) for (let a = 0; a < 360; a += 10) {
          const tx = dx0 + r * Math.cos((a * Math.PI) / 180) - cx0, ty = dy0 + r * Math.sin((a * Math.PI) / 180) - cy0;
          setPlace(lux, kk, tx, ty);
          const poly = corners(lux, 4.5); // clear of BELGIUM, so the two names do not read as one
          if (!hits(poly, null) && inside(poly)) { best = { tx, ty, poly }; break; }
        }
        if (best) break;
      }
    }
    if (best) { setPlace(lux, kk, best.tx, best.ty); luxMoved = true; placed.push({ poly: best.poly, el: lux }); log.moved.push("LUXEMBOURG"); } else { lux.style.display = "none"; log.dropped.push("LUXEMBOURG (no spot)"); }
  }
  if (luxMoved) { // Luxembourg's leader is found by its dot, since the label is no longer where the leader ended
    const l = [...svg.querySelectorAll("g.callouts line.leader")].find((q) => Math.hypot(+q.getAttribute("x1") - 660.1, +q.getAttribute("y1") - 626.5) < 3);
    if (l) { l.dataset.snapped = "1"; const [x0, y0, x1, y1] = toSvgRect(lux.getBoundingClientRect()), sx = +l.getAttribute("x1"), sy = +l.getAttribute("y1"), pad = 1.5;
      l.setAttribute("x2", sx < x0 ? x0 - pad : sx > x1 ? x1 + pad : sx); l.setAttribute("y2", sy < y0 ? y0 - pad : sy > y1 ? y1 + pad : sy); log.leaders.push("LUXEMBOURG"); }
  }
  // 3. callout leaders follow their labels: the end on the label snaps to the label's edge nearest the dot
  const toSvg = (r) => { const m = svg.getScreenCTM().inverse(), a = new DOMPoint(r.left, r.top).matrixTransform(m), b = new DOMPoint(r.right, r.bottom).matrixTransform(m); return [a.x, a.y, b.x, b.y]; };
  for (const t of svg.querySelectorAll("g.callouts text.lbl")) {
    if (t.style.display === "none") continue;
    const [x0, y0, x1, y1] = toSvg(t.getBoundingClientRect()), pad = 1.5;
    let best = null, bd = 1e9;
    for (const l of svg.querySelectorAll("g.callouts line.leader")) {
      const ex = +l.getAttribute("x2"), ey = +l.getAttribute("y2"), ox = +l.dataset.ox2, oy = +l.dataset.oy2;
      const px = isNaN(ox) ? ex : ox, py = isNaN(oy) ? ey : oy;
      const d = Math.hypot(Math.max(x0 - px, 0, px - x1), Math.max(y0 - py, 0, py - y1));
      if (d < bd) { bd = d; best = l; }
    }
    if (best && bd < 25 && !best.dataset.snapped) {
      best.dataset.snapped = "1"; best.dataset.ox2 = best.getAttribute("x2"); best.dataset.oy2 = best.getAttribute("y2");
      const sx = +best.getAttribute("x1"), sy = +best.getAttribute("y1");
      const nx = Math.min(Math.max(sx, x0 - pad), x1 + pad), ny = Math.min(Math.max(sy, y0 - pad), y1 + pad);
      // leave from the edge of the label's box nearest the dot (outside it by a hair)
      const ex = sx < x0 ? x0 - pad : sx > x1 ? x1 + pad : nx, ey = sy < y0 ? y0 - pad : sy > y1 ? y1 + pad : ny;
      best.setAttribute("x2", ex); best.setAttribute("y2", ey); log.leaders.push(txt(t));
    }
  }

  const sizes = {};
  for (const t of svg.querySelectorAll("text")) { if (t.style.display === "none" || !vis(t) || !onFrame(t)) continue; const m = t.getScreenCTM(), fs = (+t.getAttribute("font-size") || 10) * Math.hypot(m.a, m.b); (sizes[kind(t)] ||= []).push(Math.round(fs * 10) / 10); }
  log.sizes = Object.fromEntries(Object.entries(sizes).map(([kd, v]) => [kd, { n: v.length, min: Math.min(...v), median: v.sort((a, b) => a - b)[v.length >> 1], max: Math.max(...v) }]));
  // ----- legend and scale bar below the map -----
  const lg = svg.querySelector(".th-terrain .legend");
  const row = mk("display:flex;justify-content:space-between;align-items:flex-end;margin:" + p.gap + "px " + PAD + "px 0");
  if (lg) {
    const L = 218, H = 76, S = p.legendScale, ns = "http://www.w3.org/2000/svg", ls = document.createElementNS(ns, "svg");
    ls.setAttribute("class", "map-svg legend-svg"); ls.setAttribute("data-view", "terrain"); ls.setAttribute("viewBox", "-1 -1 " + (L + 2) + " " + (H + 2));
    ls.style.cssText = "display:block;width:" + (L + 2) * S + "px;height:" + (H + 2) * S + "px;overflow:visible;flex:none";
    const g = lg.cloneNode(true); g.removeAttribute("transform"); ls.appendChild(g); row.appendChild(ls);
  }
  if (p.scale) {
    const Lb = p.scale.units * k, h = 12, fs = 21, ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), w = Lb + fs * 3;
    s.setAttribute("width", w); s.setAttribute("height", h + fs * 2 + 6); s.setAttribute("viewBox", "0 0 " + w + " " + (h + fs * 2 + 6)); s.style.cssText = "display:block;overflow:visible;flex:none";
    let g = ""; const x0 = 2;
    [0, 0.25, 0.5, 0.75].forEach((a, i) => { g += '<rect x="' + (x0 + a * Lb) + '" y="' + fs * 1.4 + '" width="' + Lb / 4 + '" height="' + h + '" fill="' + (i % 2 ? "none" : fg) + '" stroke="' + fg + '" stroke-width="1.6"/>'; });
    const lab = (x, t, a) => '<text x="' + x + '" y="' + fs + '" font-size="' + fs + '" fill="' + fg + '" text-anchor="' + a + '">' + t + "</text>";
    g += lab(x0, "0", "start") + lab(x0 + Lb / 2, (p.scale.km / 2).toLocaleString("en-US"), "middle") + lab(x0 + Lb, p.scale.km.toLocaleString("en-US") + " km", "middle");
    s.innerHTML = g; row.appendChild(s);
  }
  card.appendChild(row);
  const foot = mk("position:absolute;left:" + PAD + "px;right:" + PAD + "px;bottom:" + p.footBottom + "px");
  foot.append(mk("font-size:19px;opacity:0.62;margin-bottom:8px", "Approximate: the scale varies across the map"), mk("font-size:" + p.creditSize + "px;opacity:0.78;white-space:nowrap", p.credit));
  card.appendChild(foot);
  await new Promise((r) => setTimeout(r, 900));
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

const PIN = { top: 36, gap: 18, px: { small: 13.5, smallMin: 10, city: 16, cityMin: 11.5, range: 16, rangeMin: 12, sea: 15, seaMin: 11 }, legendScale: 1.2, footBottom: 28, creditSize: 23, dropNames: ["Podgorica", "Pristina", "Skopje", "Tirana"] };
// The tall pin: composed at exactly canvas size, photographed at twice that and scaled down to canvas size (sharper text than drawing at 1x).
async function renderTall(chrome, job) {
  const [cw, ch] = job.pinterest.canvas;
  const params = { ...PIN, ...job.pinterest, dark: job.dark, svgSel: job.svgSel, title: job.title, sub: job.sub, credit: CREDIT[job.kind], scale: job.scale, rasterRoot: undefined, rasterDir: job.rasterDir };
  const res = await chrome.send("Runtime.evaluate", { expression: `${COMPOSE_TALL}(${JSON.stringify(params)})`, awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
  const m = res.result.value;
  if (!m.rasters) throw new Error(`${job.id}: no raster is showing`);
  if (process.env.PIN_DEBUG) console.log(JSON.stringify(m));
  await chrome.send("Emulation.setDeviceMetricsOverride", { width: cw, height: ch, deviceScaleFactor: 2, mobile: false });
  await new Promise((r) => setTimeout(r, 1500));
  const shot = await chrome.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: cw, height: ch, scale: 1 }, captureBeyondViewport: false, fromSurface: true });
  const file = path.join(OUT, job.file);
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
