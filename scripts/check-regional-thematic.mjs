#!/usr/bin/env node
// Checks the regional maps that have Population and Terrain views (scripts/regional-thematic.mjs) in a real browser (headless Chrome), in all three
// views and both themes, using the text as it is actually drawn:
//   - no label overlaps another label or a legend, none touches the edge of the frame (every view),
//   - no legend covers land of a country coloured on the map (Population and Terrain views),
//   - text contrast: for every label, the colour of its text against what is really under it (read from a screenshot of the same view with the text
//     hidden, so the raster, the veil over context countries, the legend boxes and the halo around the letters are all in it). The median of the
//     label's pixels must reach 4.5:1 and the worst tenth 3:1 (the Political view is only reported: its colours are the original map's).
// (The page script, the lazy loading and the single active raster are checked too: the right <image> has an href, the others have none.)
//
//   node scripts/check-regional-thematic.mjs             every region in THEMATIC
//   node scripts/check-regional-thematic.mjs europe      one region
//   CHROME=/path/to/chrome node scripts/check-regional-thematic.mjs
//
// Exit code 1 lists every problem; 2 when no Chrome is found.

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { THEMATIC } from "./regional-thematic.mjs";

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHROME = [process.env.CHROME, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => p && fs.existsSync(p));
if (!CHROME) { console.error("No Chrome found (set CHROME=/path/to/chrome)."); process.exit(2); }

const VIEWS = ["political", "population", "terrain"], THEMES = ["light", "dark"];
const WIN_W = 1500, WIN_H = 2600;
const MEDIAN_MIN = 4.5, P10_MIN = 3;

// Runs inside the page: measures every label and writes the result to <body data-check>. Each letter is its own small rectangle (tilted with the
// text), so a tilted country name only counts where its letters really are, not its whole bounding box.
function measure(view) {
  const out = { problems: [], labels: [], svg: null, active: null };
  const svg = document.querySelector("svg.map-svg");
  const vb = svg.viewBox.baseVal, r = svg.getBoundingClientRect(), k = vb.width / r.width;
  out.svg = [r.left, r.top, r.width, r.height];
  out.dataView = svg.getAttribute("data-view");
  const toUnit = (x, y) => [(x - r.left) * k, (y - r.top) * k];
  out.active = [...svg.querySelectorAll("image.raster")].map((im) => ({ layer: im.closest(".th-layer")?.className.baseVal.replace("th-layer th-", ""), href: im.getAttribute("href") }));
  const corners = (c) => { const co = Math.cos(c.a), si = Math.sin(c.a), hw = c.w / 2, hh = c.h / 2; return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => [c.cx + x * co - y * si, c.cy + x * si + y * co]); };
  const aabb = (c) => { const q = corners(c), xs = q.map((p) => p[0]), ys = q.map((p) => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
  const sat = (p, q, m) => { // do two rectangles overlap by more than m (m < 0: they may touch a little)?
    const cp = corners(p), cq = corners(q);
    for (const c of [p, q]) for (const [ax, ay] of [[Math.cos(c.a), Math.sin(c.a)], [-Math.sin(c.a), Math.cos(c.a)]]) {
      const pa = cp.map(([x, y]) => x * ax + y * ay), pb = cq.map(([x, y]) => x * ax + y * ay);
      if (Math.max(...pa) + m < Math.min(...pb) || Math.max(...pb) + m < Math.min(...pa)) return false;
    }
    return true;
  };
  const items = [];
  svg.querySelectorAll("text").forEach((t) => {
    if (!t.textContent.trim()) return;
    const b = t.getBoundingClientRect();
    if (b.width < 1 || b.height < 1) return; // not displayed in this view
    const cs = getComputedStyle(t), name = t.textContent.trim().replace(/\s+/g, " "), ctm = t.getScreenCTM(), size = parseFloat(cs.fontSize); // SVG font sizes are in map units
    const legend = !!t.closest(".legend");
    const chars = [];
    const pageChars = (el, m) => { const r = []; for (let i = 0; i < el.getNumberOfChars(); i++) { if (/\s/.test(el.textContent[i] || "")) continue; const e = el.getExtentOfChar(i), ps = [[e.x, e.y], [e.x + e.width, e.y], [e.x, e.y + e.height], [e.x + e.width, e.y + e.height]].map(([x, y]) => new DOMPoint(x, y).matrixTransform(m)); r.push([Math.min(...ps.map((p) => p.x)), Math.min(...ps.map((p) => p.y)), Math.max(...ps.map((p) => p.x)), Math.max(...ps.map((p) => p.y))]); } return r; };
    if (t.querySelector("textPath")) return;
    const n = t.getNumberOfChars();
    for (let i = 0; i < n; i++) {
      if (/\s/.test(t.textContent[i] || "")) continue;
      const a = t.getStartPositionOfChar(i), e = t.getEndPositionOfChar(i);
      const sa = new DOMPoint(a.x, a.y).matrixTransform(ctm), se = new DOMPoint(e.x, e.y).matrixTransform(ctm);
      const ua = toUnit(sa.x, sa.y), ue = toUnit(se.x, se.y), ang = Math.atan2(ue[1] - ua[1], ue[0] - ua[0]), w = Math.hypot(ue[0] - ua[0], ue[1] - ua[1]);
      if (!w) continue;
      // the glyph sits above the baseline: about 0.72 em of cap height, a little under it
      const up = size * 0.36, cx = (ua[0] + ue[0]) / 2 + Math.sin(ang) * up, cy = (ua[1] + ue[1]) / 2 - Math.cos(ang) * up;
      chars.push({ cx, cy, w, h: size * 0.72, a: ang });
    }
    if (!chars.length) return;
    items.push({ name, chars, legend, box: chars.reduce((m, c) => { const q = aabb(c); return [Math.min(m[0], q[0]), Math.min(m[1], q[1]), Math.max(m[2], q[2]), Math.max(m[3], q[3])]; }, [1e9, 1e9, -1e9, -1e9]) });
    out.labels.push({ name, box: [b.left, b.top, b.right, b.bottom], cb: pageChars(t, ctm), legend, fill: cs.fill, fillOpacity: cs.fillOpacity, opacity: cs.opacity, stroke: cs.stroke, strokeOpacity: cs.strokeOpacity, strokeWidth: cs.strokeWidth });
  });
  const legends = [...svg.querySelectorAll(".legend-box")].filter((e) => e.getBoundingClientRect().width > 0).map((e) => { const b = e.getBoundingClientRect(), u = toUnit(b.left, b.top); return { cx: u[0] + (b.width * k) / 2, cy: u[1] + (b.height * k) / 2, w: b.width * k, h: b.height * k, a: 0 }; });
  const near = (a, b, m) => a[0] < b[2] + m && a[2] > b[0] - m && a[1] < b[3] + m && a[3] > b[1] - m;
  const frameBad = new Set(), pairBad = new Set();
  items.forEach((it, i) => {
    if (it.box[0] < 3 || it.box[1] < 3 || it.box[2] > vb.width - 3 || it.box[3] > vb.height - 3) frameBad.add(it.name + " (letters span " + it.box.map((v) => Math.round(v)).join(", ") + " in a " + Math.round(vb.width) + " x " + Math.round(vb.height) + " frame)");
    if (!it.legend) legends.forEach((l) => { if (it.chars.some((c) => sat(c, l, -1))) out.problems.push("\"" + it.name + "\" is under the legend"); });
    for (let j = i + 1; j < items.length; j++) {
      const o = items[j];
      if ((it.legend && o.legend) || !near(it.box, o.box, 0)) continue;
      if (it.chars.some((c) => o.chars.some((d) => sat(c, d, -1)))) pairBad.add([it.name, o.name].sort().join("\u0000"));
    }
  });
  frameBad.forEach((n) => out.problems.push("\"" + n + "\" touches the edge of the frame"));
  pairBad.forEach((p) => out.problems.push("\"" + p.split("\u0000").join("\" overlaps \"") + "\""));
  // a legend over land of a country coloured on the map
  if (view !== "political") {
    const land = [...svg.querySelectorAll(".land path.c:not(.ctx)")];
    legends.forEach((l) => {
      let n = 0;
      for (let x = l.cx - l.w / 2 + 3; x < l.cx + l.w / 2; x += 5) for (let y = l.cy - l.h / 2 + 3; y < l.cy + l.h / 2; y += 5) { const pt = new DOMPoint(x, y); if (land.some((p) => p.isPointInFill(pt))) n++; }
      if (n) out.problems.push("the legend covers land of a country on the map (" + n + " sample points)");
    });
  }
  document.body.setAttribute("data-check", JSON.stringify(out));
}

// ---- a small PNG reader (8-bit RGB/RGBA, not interlaced: what Chrome writes) ----
function readPng(buf) {
  let pos = 8, w = 0, h = 0, ct = 0; const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), type = buf.toString("latin1", pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") { w = data.readUInt32BE(0); h = data.readUInt32BE(4); ct = data[9]; if (data[8] !== 8 || data[12] !== 0) throw new Error("unsupported PNG"); }
    else if (type === "IDAT") idat.push(data);
    pos += 12 + len;
  }
  const bpp = ct === 6 ? 4 : 3, raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp, px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), row = px.subarray(y * stride, (y + 1) * stride), prev = y ? px.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? row[i - bpp] : 0, b = prev ? prev[i] : 0, c = prev && i >= bpp ? prev[i - bpp] : 0;
      let v = src[i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      row[i] = v & 255;
    }
  }
  return { w, h, bpp, px };
}
const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const parseColor = (s) => { const m = String(s).match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
const mix = (top, a, bottom) => [top[0] * a + bottom[0] * (1 - a), top[1] * a + bottom[1] * (1 - a), top[2] * a + bottom[2] * (1 - a)];

// Contrast of one label, measured where its letters are: a pixel counts when the screenshot with the text differs from the one without it (plus the
// halo, if the label has one). For each such pixel the text colour (as drawn, with its opacity) is compared with the colour right behind it, halo included.
// Returns null when the letters cannot be found (text that is not there, or that is the colour of what is behind it).
function contrastOf(l, hidden, visible) {
  const fill = parseColor(l.fill); if (!fill) return null;
  const stroke = l.stroke === "none" ? null : parseColor(l.stroke);
  const op = parseFloat(l.opacity), fo = parseFloat(l.fillOpacity), haloA = stroke && parseFloat(l.strokeWidth) > 0 ? stroke[3] * parseFloat(l.strokeOpacity) * op : 0;
  const x0 = Math.max(0, Math.floor(l.box[0]) - 1), x1 = Math.min(hidden.w - 1, Math.ceil(l.box[2]) + 1), y0 = Math.max(0, Math.floor(l.box[1]) - 1), y1 = Math.min(hidden.h - 1, Math.ceil(l.box[3]) + 1);
  const rs = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (l.cb && !l.cb.some((c) => x >= c[0] - 2 && x <= c[2] + 2 && y >= c[1] - 2 && y <= c[3] + 2)) continue; // only where this label's own letters are (a tilted name's bounding box also holds neighbours' text)
    const i = (y * hidden.w + x) * hidden.bpp, bg = [hidden.px[i], hidden.px[i + 1], hidden.px[i + 2]], vis = [visible.px[i], visible.px[i + 1], visible.px[i + 2]];
    const around = haloA ? mix(stroke, haloA, bg) : bg;
    if (Math.abs(vis[0] - around[0]) + Math.abs(vis[1] - around[1]) + Math.abs(vis[2] - around[2]) < 4) continue; // not touched by a letter
    rs.push(ratio(mix(fill, fill[3] * fo * op, around), around));
  }
  if (rs.length < 6) return null;
  rs.sort((a, b) => a - b);
  return { median: rs[Math.floor(rs.length / 2)], p10: rs[Math.floor(rs.length * 0.1)], n: rs.length };
}

async function main() {
  const server = http.createServer((req, res) => {
    const f = path.join(ROOT, decodeURIComponent(req.url.split("?")[0].split("#")[0]));
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": f.endsWith(".html") ? "text/html" : f.endsWith(".webp") ? "image/webp" : f.endsWith(".css") ? "text/css" : f.endsWith(".js") ? "application/javascript" : "application/octet-stream" });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const port = server.address().port;
  const wanted = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const regions = wanted.length ? wanted : Object.keys(THEMATIC).filter((k) => !THEMATIC[k].inset);
  let bad = 0;
  const chrome = (args) => run(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--window-size=${WIN_W},${WIN_H}`, "--force-device-scale-factor=1", "--virtual-time-budget=9000", ...args], { maxBuffer: 1 << 28, encoding: "buffer" }).then((r) => r.stdout).catch((e) => e.stdout || Buffer.alloc(0));
  for (const region of regions) {
    const dir = path.join(ROOT, "maps", region), src = fs.readFileSync(path.join(dir, "index.html"), "utf8");
    const lines = [];
    for (const view of VIEWS) for (const theme of THEMES) {
      const tag = `${region} / ${view} / ${theme}`, problems = [];
      const tmp = path.join(dir, `_check-${view}-${theme}.html`), shot = path.join(ROOT, `.check-${region}-${view}-${theme}.png`);
      const inject = (extra) => src.replace("</head>", `<script>document.documentElement.classList.${theme === "dark" ? "add" : "remove"}("dark");</script>${extra}</head>`);
      try {
        fs.writeFileSync(tmp, inject("").replace("</body>", `<script>addEventListener("load",function(){setTimeout(function(){(${measure.toString()})(${JSON.stringify(view)})},2500)})</script></body>`));
        const url = `http://127.0.0.1:${port}/maps/${region}/${path.basename(tmp)}${view === "political" ? "" : "#" + view}`;
        const dom = (await chrome(["--dump-dom", url])).toString();
        const m = dom.match(/data-check="([^"]*)"/);
        if (!m) { lines.push(`${tag}: the check did not run`); bad++; continue; }
        const res = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">"));
        problems.push(...res.problems);
        if (res.dataView !== view) problems.push(`the page shows "${res.dataView}", not "${view}"`);
        // one raster per view, only the open view's image has an href (political: none)
        // (an inset, such as the Levant, has its own raster pair on the same layer: any number of images, all of the open view's layer)
        const withHref = [...new Set(res.active.filter((a) => a.href).map((a) => a.layer))];
        const expect = view === "political" ? [] : [view];
        if (withHref.join() !== expect.join()) problems.push(`rasters with an href: [${withHref}], expected [${expect}]`);
        // the same view with its text hidden: what is really under each label
        fs.writeFileSync(tmp, inject("<style>svg.map-svg text{visibility:hidden !important}</style>"));
        await chrome([`--screenshot=${shot}`, url]);
        const hidden = readPng(fs.readFileSync(shot));
        fs.writeFileSync(tmp, inject(""));
        await chrome([`--screenshot=${shot}`, url]);
        const visible = readPng(fs.readFileSync(shot));
        let worst = null, n = 0, low = 0;
        const lowNames = [];
        for (const l of res.labels) {
          const c = contrastOf(l, hidden, visible);
          if (!c) { if (view !== "political") lowNames.push(`"${l.name}" (no letters found in the screenshot: hidden or not visible)`); continue; }
          n++;
          if (!worst || c.median < worst.median) worst = { ...c, name: l.name };
          if (c.median < MEDIAN_MIN || c.p10 < P10_MIN) { low++; lowNames.push(`"${l.name}" (median ${c.median.toFixed(1)}, worst tenth ${c.p10.toFixed(1)})`); }
        }
        if (view === "political") { if (low) lines.push(`${tag}: (information) ${low} of ${n} labels under the contrast limits, as on the original map`); }
        else for (const t of lowNames) problems.push(`low text contrast: ${t}`);
        lines.push(`${tag}: ${problems.length ? problems.length + " problem(s)" : "ok"} (${n} labels, lowest median contrast ${worst ? worst.median.toFixed(1) + " " + worst.name : "-"})`);
        for (const p of problems) lines.push("    " + p);
        bad += problems.length;
      } finally { fs.rmSync(tmp, { force: true }); fs.rmSync(shot, { force: true }); }
    }
    console.log(lines.join("\n"));
  }
  server.close();
  console.log(bad ? `\n${bad} problem(s)` : "\nall ok");
  process.exit(bad ? 1 : 0);
}
main();
