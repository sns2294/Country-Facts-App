#!/usr/bin/env node
// Checks the maps on the country detail pages in a real browser (headless Chrome), using the text as it is actually drawn:
//   - no label overlaps another label, a legend or the scale bar,
//   - no label touches the edge of the frame (every label is whole),
//   - no legend covers land of the featured country.
// (That no two neighbouring subdivisions share a colour is checked by the build itself.)
//
//   node scripts/check-country-details.mjs            all pages in site.config.json "detailPages"
//   node scripts/check-country-details.mjs italy      one page
//   CHROME=/path/to/chrome node scripts/check-country-details.mjs
//
// Exit code 1 lists every collision; 2 when no Chrome is found.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHROME = [process.env.CHROME, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => p && fs.existsSync(p));
if (!CHROME) { console.error("No Chrome found (set CHROME=/path/to/chrome)."); process.exit(2); }

// Runs inside the page: measures every label of every map and writes the problems to <body data-check>.
function measure() {
  const problems = [];
  const hit = (a, b, m = 1) => a[0] < b[2] - m && a[2] > b[0] + m && a[1] < b[3] - m && a[3] > b[1] + m;
  document.querySelectorAll("svg.map-svg").forEach((svg) => {
    const card = svg.closest(".details-map"), map = card ? card.id.replace("map-", "") : "map";
    const vb = svg.viewBox.baseVal, r = svg.getBoundingClientRect(), k = vb.width / r.width;
    const unit = (b) => [(b.left - r.left) * k, (b.top - r.top) * k, (b.right - r.left) * k, (b.bottom - r.top) * k];
    const items = [];
    svg.querySelectorAll("text").forEach((t) => {
      if (!t.textContent.trim()) return;
      const inLegend = !!t.closest(".legend"), size = parseFloat(getComputedStyle(t).fontSize) * k;
      const name = t.textContent.trim().replace(/\s+/g, " ");
      if (t.querySelector("textPath")) { // a river name along its river: one small box per letter
        const pathEl = document.querySelector(t.querySelector("textPath").getAttribute("href"));
        if (pathEl && t.getComputedTextLength() > pathEl.getTotalLength() + 0.5) problems.push(map + ": the river name \"" + name + "\" is longer than the stretch of river it runs along (cut off; text " + t.getComputedTextLength().toFixed(1) + ", path " + pathEl.getTotalLength().toFixed(1) + ")");
        const n = t.getNumberOfChars();
        for (let i = 0; i < n; i++) {
          const a = t.getStartPositionOfChar(i), b = t.getEndPositionOfChar(i), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, h = size * 0.38;
          if (name[i] !== " ") items.push({ name, box: [x - h, y - h, x + h, y + h], river: true });
        }
        return;
      }
      const b = unit(t.getBoundingClientRect()), h = b[3] - b[1];
      items.push({ name, box: [b[0], b[1] + h * 0.18, b[2], b[3] - h * 0.12], legend: inLegend, scale: !!t.closest(".scalebar") });
    });
    const legends = [...svg.querySelectorAll(".legend-box")].map((e) => unit(e.getBoundingClientRect()));
    const frameBad = new Set(), pairBad = new Set();
    items.forEach((it, i) => {
      const [x0, y0, x1, y1] = it.box;
      if (x0 < 3 || y0 < 3 || x1 > vb.width - 3 || y1 > vb.height - 3) frameBad.add(it.name);
      if (!it.legend) legends.forEach((l) => { if (hit(it.box, l, -2)) problems.push(map + ": \"" + it.name + "\" is under the legend"); });
      for (let j = i + 1; j < items.length; j++) {
        const o = items[j];
        if (o.name === it.name && it.river) continue; // letters of one river name
        if (it.legend && o.legend) continue;
        if (hit(it.box, o.box, -1.5)) pairBad.add([it.name, o.name].sort().join("\u0000"));
      }
    });
    frameBad.forEach((n) => problems.push(map + ": \"" + n + "\" touches the edge of the frame"));
    pairBad.forEach((p) => problems.push(map + ": \"" + p.split("\u0000").join("\" overlaps \"") + "\""));
    // a legend over land of the featured country
    const home = svg.querySelector("use.nat-outline"), shape = home && document.getElementById(home.getAttribute("href").slice(1));
    if (shape && shape.isPointInFill) legends.forEach((l) => {
      let n = 0;
      for (let x = l[0] + 3; x < l[2]; x += 5) for (let y = l[1] + 3; y < l[3]; y += 5) if (shape.isPointInFill(new DOMPoint(x, y))) n++;
      if (n) problems.push(map + ": the legend covers land of the country (" + n + " sample points)");
    });
  });
  document.body.setAttribute("data-check", JSON.stringify(problems));
}
const MEASURE = `(${measure.toString()})()`;

const config = JSON.parse(fs.readFileSync(path.join(ROOT, "site.config.json"), "utf8"));
const wanted = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const slugs = wanted.length ? wanted : config.detailPages;
let bad = 0;
for (const slug of slugs) {
  const dir = path.join(ROOT, "country", slug, "details"), src = path.join(dir, "index.html"), tmp = path.join(dir, "_check.html");
  const html = fs.readFileSync(src, "utf8").replace("</body>", `<script>addEventListener("load",function(){setTimeout(function(){${MEASURE}},300)})</script></body>`);
  fs.writeFileSync(tmp, html);
  let out;
  try {
    out = execFileSync(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--window-size=1100,6800", "--virtual-time-budget=6000", "--dump-dom", "file://" + tmp], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 28 });
  } finally { fs.rmSync(tmp, { force: true }); }
  const m = out.match(/data-check="([^"]*)"/);
  if (!m) { console.log(`${slug}: the check did not run`); bad++; continue; }
  const problems = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">"));
  console.log(problems.length ? `${slug}: ${problems.length} problem(s)` : `${slug}: ok`);
  for (const p of problems) console.log("  " + p);
  bad += problems.length;
}
process.exit(bad ? 1 : 0);
