// HTML for each Instagram slide (1080x1350, the site's dark style) and the headless-Chrome step that turns it into a PNG.
// No emoji are drawn: the icon is favicon-192.png and every other mark is text, SVG or a flag from flag-icons (MIT).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { ROOT, all, read, nameOf, regionName, T } from "./data.mjs";

export const W = 1080, H = 1350;
const CHROME = process.env.CHROME_PATH || ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => fs.existsSync(p));
// Typographic apostrophes and quotes (’ “ ”) for everything drawn into an image, then HTML-escaped.
const typo = (s) => String(s).replace(/(^|[\s(\[\u2014-])"/g, "$1\u201C").replace(/"/g, "\u201D").replace(/(^|[\s(\[\u2014-])'/g, "$1\u2018").replace(/'/g, "\u2019");
const esc = (s) => typo(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const b64 = (file, type) => `data:${type};base64,${fs.readFileSync(path.join(ROOT, file)).toString("base64")}`;
const ICON = b64("favicon-192.png", "image/png");
export const flagUri = (c) => b64(c.flags.svg, "image/svg+xml");
const MAPS_CSS = read("maps/maps.css");

const CSS = `
*{box-sizing:border-box;margin:0}
html,body{width:${W}px;height:${H}px;overflow:hidden}
body{background:radial-gradient(1100px 650px at 20% 0%,#1a2236 0%,#12141c 70%);color:#eef0f3;font-family:-apple-system,"SF Pro Display","Helvetica Neue",Helvetica,Arial,sans-serif;position:relative}
.accent{position:absolute;left:0;top:0;bottom:0;width:12px;background:#ffb02e}
.brand{position:absolute;left:64px;top:44px;display:flex;align-items:center;gap:16px;font-size:34px;font-weight:700;letter-spacing:-.01em}
.brand img{width:60px;height:60px}
.url{position:absolute;left:64px;bottom:42px;font-size:30px;color:#9aa2ad}
.count{position:absolute;right:64px;bottom:42px;font-size:30px;color:#9aa2ad}
.kicker{font-size:30px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#ffb02e}
h1{font-weight:800;letter-spacing:-.03em;line-height:1.02}
.panel{position:absolute;left:64px;right:64px;border-radius:24px;overflow:hidden;box-shadow:0 12px 40px rgba(0,0,0,.5);outline:2px solid rgba(255,255,255,.12)}
.flagbox{display:flex;align-items:center;justify-content:center}
.flag{display:block;max-width:100%;max-height:100%;border-radius:14px;box-shadow:0 10px 36px rgba(0,0,0,.55);outline:2px solid rgba(255,255,255,.16)}
.sub{color:#9aa2ad}
.opt{display:flex;align-items:center;gap:26px;padding:0 34px;border-radius:22px;background:#1e2433;border:2px solid rgba(255,255,255,.12);font-size:44px;font-weight:600}
.opt b{flex:none;width:68px;height:68px;border-radius:50%;background:#ffb02e;color:#12141c;display:flex;align-items:center;justify-content:center;font-size:38px}
.opt.right{background:#ffb02e;color:#12141c;border-color:#ffb02e}.opt.right b{background:#12141c;color:#ffb02e}
.hatch-base{fill:#9db4cb}.hatch-line{stroke:#0b1d30;stroke-width:1}
`;
const frame = (inner, { page = "", css = "", mapsCss = false } = {}) => `<!doctype html><html class="dark"><meta charset="utf-8"><style>${mapsCss ? MAPS_CSS : ""}${CSS}${css}</style><div class="accent"></div><div class="brand"><img src="${ICON}" alt=""><span>Country Facts</span></div>${inner}<div class="url">countryfacts.app</div>${page ? `<div class="count">${page}</div>` : ""}`;

// ---- map panels ----
const MAP_BASE = `
.map-svg{display:block;width:100%;height:100%}
.map-svg .ocean{fill:#0f2233}.map-svg .lakes path{fill:#0f2233}`;
// The country slide shows the shapes only; a map post keeps the map's own labels.
const MAP_OVERRIDES = `${MAP_BASE}
.map-svg .seas,.map-svg .labels,.map-svg .callouts,.map-svg .capitals,.map-svg .lake-names{display:none}`;
const hlCss = `
.map-svg .c{fill:#2a3550;stroke:#0f1626;stroke-width:.8}
.map-svg .c.ctx{fill:#232b40}
.map-svg .c.hl{fill:#ffb02e;stroke:#0b1d30;stroke-width:1.4}
.map-svg .halo{fill:none;stroke:#ffb02e;stroke-width:5}`;

// Slide 1 of "country of the day": the country in amber on its regional map, zoomed in when it is small.
export function countryMapSlide(c, mapSvgMarkup, locator) {
  const flag = flagUri(c);
  const code = c.alpha3Code;
  const panel = { x: 64, y: 140, w: 952, h: 840 };
  const map = mapSvgMarkup || "";
  const body = `
<div class="panel maps-page" style="top:${panel.y}px;height:${panel.h}px;background:#0f2233" id="panel">${map || locator}</div>
<div style="position:absolute;left:64px;right:64px;top:${panel.y + panel.h + 44}px;display:flex;align-items:center;gap:36px">
  <div class="flagbox" style="width:230px;height:154px;flex:none"><img class="flag" src="${flag}" alt=""></div>
  <div><div class="kicker">Country of the day</div><h1 style="font-size:${nameOf(c).length > 16 ? 64 : 84}px;margin-top:10px">${esc(nameOf(c))}</h1><div class="sub" style="font-size:34px;margin-top:10px">${esc(regionName(c.subregion || c.region, { bare: true }))}</div></div>
</div>`;
  const css = `${MAP_OVERRIDES}${hlCss}`;
  const script = map ? `<script>
const svg=document.querySelector(".map-svg"),vb=svg.viewBox.baseVal,pw=${panel.w},ph=${panel.h},A=pw/ph;
const hl=[...svg.querySelectorAll('path.c[data-code="${code}"]')];
if(hl.length){hl.forEach(p=>p.classList.add("hl"));
 const b=hl[0].getBBox();const cx=b.x+b.width/2,cy=b.y+b.height/2;
 const want=Math.max(b.width,b.height*A)*2.4;
 let fw=Math.min(vb.width,Math.max(want,vb.width/4)),fh=fw/A;
 if(fh>vb.height){fh=vb.height;fw=fh*A}
 const fx=fw>=vb.width?(vb.width-fw)/2:Math.min(Math.max(cx-fw/2,0),vb.width-fw),fy=fh>=vb.height?(vb.height-fh)/2:Math.min(Math.max(cy-fh/2,0),vb.height-fh);
 svg.setAttribute("viewBox",[fx,fy,fw,fh].join(" "));
 if(Math.max(b.width,b.height)<fw*0.07){const r=fw*0.05;const ring=document.createElementNS("http://www.w3.org/2000/svg","circle");ring.setAttribute("class","halo");ring.setAttribute("cx",cx);ring.setAttribute("cy",cy);ring.setAttribute("r",r);ring.setAttribute("stroke-width",fw*0.006);svg.appendChild(ring)}}
</script>` : "";
  return `${frame(body, { page: "1/2", css, mapsCss: !!map })}${script}`;
}

// Slide 2: the facts.
export function factsSlide(c, rows) {
  const flag = flagUri(c);
  const list = rows.map(([k, v], i) => `<div style="padding:34px 0;border-top:${i ? "2px solid rgba(255,255,255,.1)" : "0"}"><div class="kicker" style="font-size:24px;color:#ffb02e">${esc(k)}</div><div style="font-size:${String(v).length > 100 ? 38 : String(v).length > 60 ? 46 : 60}px;font-weight:700;margin-top:8px;line-height:1.18">${esc(v)}</div></div>`).join("");
  const body = `
<div style="position:absolute;left:64px;right:64px;top:140px;display:flex;align-items:center;gap:32px"><div class="flagbox" style="width:150px;height:100px;flex:none"><img class="flag" src="${flag}" alt=""></div><h1 style="font-size:${nameOf(c).length > 16 ? 56 : 72}px">${esc(nameOf(c))}</h1></div>
<div style="position:absolute;left:64px;right:64px;top:300px">${list}</div>`;
  return frame(body, { page: "2/2" });
}

// ---- quiz ----
function optionsHtml(q, top, reveal, pitch = 124) {
  return q.options.map((o, i) => `<div class="opt${reveal && i === q.answerIndex ? " right" : ""}" style="position:absolute;left:64px;right:64px;top:${top + i * pitch}px;height:${pitch - 24}px"><b>${q.letters[i]}</b><span>${esc(o)}</span></div>`).join("");
}
export function quizQuestionSlide(q, locator) {
  const c = q.country;
  const titles = { outline: ["Name this country", "Which country has this outline?"], flag: ["Whose flag is this?", "Pick the country."], capital: [`What's the capital of`, ""] };
  const [title] = titles[q.type];
  let visual = "", optTop = 740, pitch = 124;
  if (q.type === "outline") {
    visual = `<div style="position:absolute;left:64px;right:64px;top:290px;height:420px"><div class="silo" style="height:100%">${locator}</div></div>`;
  } else if (q.type === "flag") {
    visual = `<div class="flagbox" style="position:absolute;left:64px;right:64px;top:290px;height:420px"><img class="flag" src="${flagUri(c)}" alt="" style="max-height:420px"></div>`;
  } else {
    visual = `<h1 style="position:absolute;left:64px;right:64px;top:290px;font-size:${nameOf(c).length > 14 ? 96 : 120}px;color:#ffb02e">${esc(nameOf(c))}?</h1>`;
    optTop = 540;
    pitch = 170;
  }
  const head = `<div style="position:absolute;left:64px;right:64px;top:140px"><div class="kicker">Quiz</div><h1 style="font-size:78px;margin-top:10px">${esc(title)}</h1></div>`;
  const tighten = q.type === "outline" ? `<script>const s=document.querySelector(".silo svg");if(s){const els=[...s.querySelectorAll(".map-country,.map-disputed,.map-dots")];let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;for(const e of els){const b=e.getBBox();x0=Math.min(x0,b.x);y0=Math.min(y0,b.y);x1=Math.max(x1,b.x+b.width);y1=Math.max(y1,b.y+b.height)}const p=Math.max(x1-x0,y1-y0)*0.04;s.setAttribute("viewBox",[x0-p,y0-p,x1-x0+2*p,y1-y0+2*p].join(" "));s.setAttribute("preserveAspectRatio","xMidYMid meet")}</script>` : "";
  return frame(`${head}${visual}${optionsHtml(q, optTop, false, pitch)}`, { page: "1/2", css: `.silo .map-country{fill:#ffb02e;stroke:#0b1d30;stroke-width:2;stroke-linejoin:round}.silo .map-disputed{fill:url(#disputed-hatch);stroke:#0b1d30;stroke-width:1.4}.silo .map-dots circle{fill:#ffb02e;stroke:#0b1d30;stroke-width:1.4}.silo svg{height:100%;width:100%}` }) + tighten;
}
export function quizAnswerSlide(q, fact) {
  const c = q.country;
  const label = q.type === "capital" ? `The capital of ${T.nameWithThe(c)} is` : "It's";
  const answer = q.type === "capital" ? c.capital : nameOf(c);
  const body = `
<div style="position:absolute;left:64px;right:64px;top:150px"><div class="kicker">Answer</div><div class="sub" style="font-size:40px;margin-top:18px">${esc(label)}</div><h1 style="font-size:${answer.length > 14 ? 92 : 116}px;margin-top:6px;color:#ffb02e">${esc(answer)}</h1></div>
<div class="flagbox" style="position:absolute;left:64px;right:64px;top:490px;height:300px"><img class="flag" src="${flagUri(c)}" alt="" style="max-height:300px"></div>
<div style="position:absolute;left:64px;right:64px;top:835px"><div class="kicker" style="font-size:24px">Did you know?</div><div style="font-size:${String(fact).length > 100 ? 40 : 46}px;font-weight:700;margin-top:12px;line-height:1.2">${esc(fact)}</div></div>
<div style="position:absolute;left:64px;right:64px;top:1112px;height:110px;border-radius:22px;background:#ffb02e;color:#12141c;display:flex;align-items:center;justify-content:center;font-size:40px;font-weight:800">More quizzes at countryfacts.app</div>`;
  return frame(body, { page: "2/2" });
}

// ---- map posts ----
// No label may be cut by the frame. Run in the page after the map is cropped. A label that crosses the edge (or comes within 10px of it) is
// moved inward only if the move is safe, otherwise hidden (with the capital dot beside a hidden city name):
//   - a country name may slide as far as needed, as long as it stays inside its own country's shape (Russia on Europe's first slide);
//   - any other label may move at most 40% of its own size;
//   - and a move that would touch another label is not made: the label is hidden instead.
// Two more rules, so the crop never misleads:
//   - a pointer label (callout) whose target lies outside the frame is hidden with its line, or it would seem to name whatever is beside it;
//   - a capital dot never shows without its name: the name is added next to it where it fits, otherwise the dot is hidden.
// Capital names come from the country data (single-city capitals only), keyed by the alpha-3 code on the land under the dot.
const CAPITALS = JSON.stringify(Object.fromEntries(all.filter((c) => c.capital && !/[,/]/.test(c.capital)).map((c) => [c.alpha3Code, c.capital])));
// Country names (upper case, as the maps print them), keyed the same way, for the pass that labels every country mostly in the frame.
const NAMES = JSON.stringify(Object.fromEntries(all.map((c) => [c.alpha3Code, nameOf(c).toUpperCase()])));
const FIT_LABELS = () => `<script>
(function () {
  const CAPITALS = ${CAPITALS}, NAMES = ${NAMES};
  const panel = document.querySelector(".panel").getBoundingClientRect(), M = 10;
  const L = panel.left + M, R = panel.right - M, T = panel.top + M, B = panel.bottom - M;
  const svg = document.querySelector(".map-svg"), dots = [...svg.querySelectorAll(".capitals circle")], lands = [...svg.querySelectorAll("path.c")];
  const texts = [...svg.querySelectorAll("text")];
  const shown = (t) => { const r = t.getBoundingClientRect(); return r.width && r.height && t.style.display !== "none" ? r : null; };
  const visible = (r) => !(r.right < panel.left || r.left > panel.right || r.bottom < panel.top || r.top > panel.bottom);
  const touches = (a, b) => a.left < b.right + 3 && a.right > b.left - 3 && a.top < b.bottom + 3 && a.bottom > b.top - 3;
  const centre = (t) => { const b = t.getBBox(), m = t.transform.baseVal.numberOfItems ? t.transform.baseVal.consolidate().matrix : new DOMMatrix(); return new DOMPoint(b.x + b.width / 2, b.y + b.height / 2).matrixTransform(m); };
  const landAt = (p) => lands.find((l) => l.isPointInFill(p));
  // A pointer label whose target is outside the frame goes, with its line (a leader runs from the target (x1,y1) to the label).
  const leaders = [...svg.querySelectorAll(".callouts line")], notes = [...svg.querySelectorAll(".callouts text")];
  leaders.forEach((ln, i) => {
    const m = ln.getScreenCTM(), p = new DOMPoint(+ln.getAttribute("x1"), +ln.getAttribute("y1")).matrixTransform(m);
    if (p.x < panel.left || p.x > panel.right || p.y < panel.top || p.y > panel.bottom) { ln.style.display = "none"; if (notes[i]) notes[i].style.display = "none"; }
  });
  for (const t of texts) {
    const r = shown(t);
    if (!r || !visible(r)) continue;
    if (r.left >= L && r.right <= R && r.top >= T && r.bottom <= B) continue;
    let dx = 0, dy = 0;
    if (r.left < L) dx = L - r.left; else if (r.right > R) dx = R - r.right;
    if (r.top < T) dy = T - r.top; else if (r.bottom > B) dy = B - r.bottom;
    const k = t.parentNode.getScreenCTM().a, isCountry = /country/.test(t.getAttribute("class") || "");
    let placed = null;
    if (r.width <= R - L && r.height <= B - T) {
      const from = isCountry ? centre(t) : null, land = from ? landAt(from) : null;
      // A country name tries the inward move first, then the same move a line or two higher or lower; other labels only the plain move.
      for (const step of isCountry ? [0, -1, 1, -2, 2, -3, 3] : [0]) {
        const ddy = dy + step * r.height, moved = { left: r.left + dx, right: r.right + dx, top: r.top + ddy, bottom: r.bottom + ddy };
        if (moved.top < T || moved.bottom > B) continue;
        const inOwnLand = isCountry ? !!land && land.isPointInFill(new DOMPoint(from.x + dx / k, from.y + ddy / k)) : Math.abs(dx) <= r.width * 0.4 && Math.abs(dy) <= r.height * 0.4;
        if (inOwnLand && !texts.some((o) => o !== t && shown(o) && touches(moved, o.getBoundingClientRect()))) { placed = [dx, ddy]; break; }
      }
    }
    if (placed) {
      t.setAttribute("transform", "translate(" + placed[0] / k + " " + placed[1] / k + ") " + (t.getAttribute("transform") || ""));
    } else {
      t.style.display = "none";
      // The capital dot next to a hidden city name goes too; a hidden country name leaves its capital dots alone.
      if (!isCountry) for (const d of dots) { const c = d.getBoundingClientRect(); if (c.right > r.left - 16 && c.left < r.right + 16 && c.bottom > r.top - 16 && c.top < r.bottom + 16) d.style.display = "none"; }
    }
  }
  // A country name must not sit against a lake (Lake Tuz beside TURKEY): a name whose box comes within 14px of a lake is slid sideways, then up
  // or down, by the smallest move that clears every lake, stays in the frame and in its own country, and touches no other label.
  const lakeBoxes = () => [...svg.querySelectorAll(".lakes path")].map((l) => l.getBoundingClientRect()).filter((b) => b.width && visible(b));
  const nearLake = (b, lakes) => lakes.some((l) => b.left < l.right + 14 && b.right > l.left - 14 && b.top < l.bottom + 14 && b.bottom > l.top - 14);
  const lakes = lakeBoxes();
  for (const t of texts) {
    if (!/country/.test(t.getAttribute("class") || "")) continue;
    const r = shown(t);
    if (!r || !visible(r) || !nearLake(r, lakes)) continue;
    const k = t.parentNode.getScreenCTM().a, from = centre(t), land = landAt(from);
    const tries = [];
    for (let dx = -200; dx <= 200; dx += 6) for (let dy = -36; dy <= 36; dy += 6) tries.push([dx, dy]);
    tries.sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]));
    for (const [dx, dy] of tries) {
      const m = { left: r.left + dx, right: r.right + dx, top: r.top + dy, bottom: r.bottom + dy };
      if (m.left < L || m.right > R || m.top < T || m.bottom > B || nearLake(m, lakes)) continue;
      const inLand = !land || [0, -1, 1].every((f) => land.isPointInFill(new DOMPoint(from.x + (dx + f * r.width / 2) / k, from.y + dy / k)));
      if (!inLand || texts.some((o) => o !== t && shown(o) && touches(m, o.getBoundingClientRect())) || dots.some((d) => d.style.display !== "none" && touches(m, d.getBoundingClientRect()))) continue;
      t.setAttribute("transform", "translate(" + dx / k + " " + dy / k + ") " + (t.getAttribute("transform") || ""));
      break;
    }
  }
  // A sea name with any letter lying under land is hidden too: it would read as a broken word.
  for (const t of svg.querySelectorAll("text.sea")) {
    if (!shown(t)) continue;
    const m = t.getScreenCTM();
    for (let i = 0; i < t.getNumberOfChars(); i++) {
      const e = t.getExtentOfChar(i);
      if (!e.width) continue;
      const p = new DOMPoint(e.x + e.width / 2, e.y + e.height / 2).matrixTransform(m);
      const top = document.elementFromPoint(p.x, p.y);
      if (top && top.matches("path.c")) { t.style.display = "none"; break; }
    }
  }
  // A leader whose label was hidden (by the checks above or the fitting) is hidden with it, so no line points at nothing.
  leaders.forEach((ln, i) => { if (notes[i] && notes[i].style.display === "none") ln.style.display = "none"; });
  // A capital's pointer label (name in open space, a thin leader to its dot; the maps' leaders beyond those of the micro-states) shows only
  // when it can be read as pointing at its own dot: the dot is inside the frame, the leader is drawn at least 1.2px wide and 12px long (at a
  // zoomed-out crop it is a hairline that vanishes, and the name then reads as belonging to whatever lies beside it), and the name itself is
  // inside the frame. Otherwise the name, its leader and its dot all go; the name is not re-added beside the dot, where it would be ambiguous.
  const pointerLog = [];
  for (const ln of leaders.slice(notes.length)) {
    const m = ln.getScreenCTM(), a = new DOMPoint(+ln.getAttribute("x1"), +ln.getAttribute("y1")).matrixTransform(m), b = new DOMPoint(+ln.getAttribute("x2"), +ln.getAttribute("y2")).matrixTransform(m);
    const t = [...svg.querySelectorAll(".capitals text.capname")].find((c) => { const r = c.getBoundingClientRect(); return b.x >= r.left - 4 && b.x <= r.right + 4 && b.y >= r.top - 4 && b.y <= r.bottom + 4; });
    if (!t) continue;
    const r = t.getBoundingClientRect(), width = m.a * 0.9, len = Math.hypot(b.x - a.x, b.y - a.y);
    const dotIn = a.x >= L && a.x <= R && a.y >= T && a.y <= B, labelIn = !!shown(t) && r.left >= L && r.right <= R && r.top >= T && r.bottom <= B;
    const ok = ln.style.display !== "none" && dotIn && labelIn && width >= 1.2 && len >= 12;
    pointerLog.push({ name: t.textContent, shown: ok, dotIn, labelIn, leaderPx: +len.toFixed(1), strokePx: +width.toFixed(2) });
    if (ok) continue;
    ln.style.display = "none"; t.style.display = "none";
    for (const d of dots) if (Math.hypot(+d.getAttribute("cx") - +ln.getAttribute("x1"), +d.getAttribute("cy") - +ln.getAttribute("y1")) < 1) d.style.display = "none";
  }
  document.documentElement.dataset.pointerLabels = JSON.stringify(pointerLog);
  // A capital dot must have its name beside it (its own label, or a pointer label that is still showing). Otherwise add the name where
  // it fits (not over another label, dot or the frame edge), or hide the dot.
  const charBoxes = (t) => { const m = t.getScreenCTM(), out = []; for (let i = 0; i < t.getNumberOfChars(); i++) { const e = t.getExtentOfChar(i); if (!e.width) continue; const q = [[e.x, e.y], [e.x + e.width, e.y], [e.x, e.y + e.height], [e.x + e.width, e.y + e.height]].map((a) => new DOMPoint(a[0], a[1]).matrixTransform(m)); out.push({ left: Math.min(...q.map((a) => a.x)), right: Math.max(...q.map((a) => a.x)), top: Math.min(...q.map((a) => a.y)), bottom: Math.max(...q.map((a) => a.y)) }); } return out; };
  const hits = (a, b) => a.left < b.right + 3 && a.right > b.left - 3 && a.top < b.bottom + 3 && a.bottom > b.top - 3;
  // A name wholly outside the crop does not count: a country name out there goes with its leader, and its dot is then treated as unnamed.
  notes.forEach((n, i) => { const r = shown(n); if (r && !visible(r)) { n.style.display = "none"; if (leaders[i]) leaders[i].style.display = "none"; } });
  for (const d of dots) {
    if (d.style.display === "none") continue;
    const dr = d.getBoundingClientRect();
    if (!visible(dr)) continue;
    const next = d.nextElementSibling, ownBox = next && next.matches("text.capname") && shown(next), own = ownBox && visible(ownBox);
    const cx = +d.getAttribute("cx"), cy = +d.getAttribute("cy");
    const pointed = leaders.some((ln, i) => ln.style.display !== "none" && notes[i] && shown(notes[i]) && Math.hypot(+ln.getAttribute("x1") - cx, +ln.getAttribute("y1") - cy) < 1);
    if (own || pointed) continue;
    let name = null;
    for (const [ox, oy] of [[0, 0], [4, 0], [-4, 0], [0, 4], [0, -4], [3, 3], [-3, 3], [3, -3], [-3, -3]]) {
      const l = landAt(new DOMPoint(cx + ox, cy + oy));
      if (l && CAPITALS[l.dataset.code]) { name = CAPITALS[l.dataset.code]; break; }
    }
    let placed = false;
    if (name) {
      const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
      t.setAttribute("class", "capname"); t.setAttribute("font-size", "9"); t.dataset.added = name; t.textContent = name;
      d.parentNode.insertBefore(t, d.nextSibling);
      const others = texts.concat(notes).filter((o) => shown(o)).flatMap(charBoxes).concat(dots.filter((o) => o !== d && o.style.display !== "none").map((o) => o.getBoundingClientRect()));
      const spots = [[cx + 5.5, cy + 2.8, "start"], [cx - 5.5, cy + 2.8, "end"], [cx, cy - 6, "middle"], [cx, cy + 12, "middle"]];
      // A dot inside the frame's margin (Reykjavik at the left edge) leaves none of those room: the name then starts at the margin, above or below.
      const edge = L + 1 - (dr.left + dr.width / 2);
      if (edge > 0) for (const dy of [-6, 12, -11, 17]) spots.push([cx + edge / d.getScreenCTM().a, cy + dy, "start"]);
      for (const [x, y, a] of spots) {
        t.setAttribute("x", x); t.setAttribute("y", y); t.setAttribute("text-anchor", a);
        const mine = charBoxes(t);
        if (mine.every((b) => b.left >= L && b.right <= R && b.top >= T && b.bottom <= B && !others.some((o) => hits(b, o)))) { placed = true; break; }
      }
      if (!placed) t.remove();
    }
    if (!placed) d.style.display = "none";
  }
  // A capital dot cut by the frame edge (half a dot at the border) goes, with its name and any pointer label or line that belongs to it.
  const cutLog = [];
  for (const d of dots) {
    if (d.style.display === "none") continue;
    const r = d.getBoundingClientRect();
    if (!visible(r) || (r.left >= panel.left + 1 && r.right <= panel.right - 1 && r.top >= panel.top + 1 && r.bottom <= panel.bottom - 1)) continue;
    const cx = +d.getAttribute("cx"), cy = +d.getAttribute("cy"), next = d.nextElementSibling;
    d.style.display = "none";
    if (next && next.matches("text.capname")) next.style.display = "none";
    leaders.forEach((ln, i) => { if (Math.hypot(+ln.getAttribute("x1") - cx, +ln.getAttribute("y1") - cy) < 1) { ln.style.display = "none"; if (notes[i]) notes[i].style.display = "none"; } });
    cutLog.push({ at: [Math.round(r.left), Math.round(r.top)], name: next && next.matches("text.capname") ? next.textContent : null });
  }
  document.documentElement.dataset.cutDots = JSON.stringify(cutLog);
  // Every country mostly in the frame carries its name. A name the fitting above hid, or that the map never had at
  // this crop (JORDAN under the Levant crop), is set again: the largest size (60px down to 30px) at the open spot nearest the middle of the
  // part of the country that shows, where the whole name sits inside that country, clear of lakes, other names, dots and the frame edge.
  const addedLog = [];
  {
    const ctm = svg.getScreenCTM(), k = ctm.a, inv = ctm.inverse();
    const toSvg = (x, y) => new DOMPoint(x, y).matrixTransform(inv), toScr = (x, y) => new DOMPoint(x, y).matrixTransform(ctm);
    const f0 = toSvg(L, T), f1 = toSvg(R, B), inFrame = (x, y) => x >= f0.x && x <= f1.x && y >= f0.y && y <= f1.y;
    const lakePaths = [...svg.querySelectorAll(".lakes path")], inLake = (p) => lakePaths.some((l) => l.isPointInFill(p));
    const labelled = new Set();
    for (const t of svg.querySelectorAll("text.country")) { const r = shown(t); if (r && visible(r)) { const l = landAt(centre(t)); if (l) labelled.add(l); } }
    const host = (svg.querySelector("text.lbl.country") || {}).parentNode || svg;
    for (const land of lands) {
      const code = land.dataset.code;
      if (!code || !NAMES[code] || labelled.has(land) || land.classList.contains("ctx")) continue;
      const bb = land.getBBox(), n = 40, pts = [];
      let total = 0;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const p = new DOMPoint(bb.x + (i + 0.5) * bb.width / n, bb.y + (j + 0.5) * bb.height / n);
        if (!land.isPointInFill(p)) continue;
        total++;
        if (inFrame(p.x, p.y)) pts.push(p);
      }
      // Mostly in the frame: over half the country shows, or what shows is a big part of the frame (Jordan's far south is cut off, yet its north fills a quarter of it).
      const frameShare = pts.length * (bb.width * bb.height / (n * n)) / ((f1.x - f0.x) * (f1.y - f0.y));
      if (!total || (pts.length / total <= 0.5 && frameShare < 0.1)) continue;
      const mx = pts.reduce((a, p) => a + p.x, 0) / pts.length, my = pts.reduce((a, p) => a + p.y, 0) / pts.length;
      const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
      t.setAttribute("class", "lbl country"); t.textContent = NAMES[code]; t.dataset.added = NAMES[code];
      host.appendChild(t);
      const others = [...svg.querySelectorAll("text")].filter((o) => o !== t && shown(o)).map((o) => o.getBoundingClientRect())
        .concat(dots.filter((d) => d.style.display !== "none").map((d) => d.getBoundingClientRect()));
      let best = null;
      for (const px of [60, 52, 44, 36, 30]) {
        const fs = px / k;
        t.setAttribute("font-size", fs); t.setAttribute("dy", fs * 0.36); t.setAttribute("transform", "translate(0 0)");
        const bx = t.getBBox(), w = bx.width + 8 / k, h = bx.height + 8 / k, ox = bx.x + bx.width / 2, oy = bx.y + bx.height / 2;
        for (const p of pts) {
          const rect = { x0: p.x - w / 2, y0: p.y - h / 2, x1: p.x + w / 2, y1: p.y + h / 2 };
          if (!inFrame(rect.x0, rect.y0) || !inFrame(rect.x1, rect.y1)) continue;
          let ok = true;
          for (let i = 0; ok && i <= 8; i++) for (let j = 0; ok && j <= 2; j++) {
            const q = new DOMPoint(rect.x0 + (rect.x1 - rect.x0) * i / 8, rect.y0 + (rect.y1 - rect.y0) * j / 2);
            if (!land.isPointInFill(q) || inLake(q)) ok = false;
          }
          if (!ok) continue;
          const a = toScr(rect.x0, rect.y0), b = toScr(rect.x1, rect.y1), box = { left: a.x, right: b.x, top: a.y, bottom: b.y };
          if (others.some((o) => touches(box, o))) continue;
          const d = Math.hypot(p.x - mx, p.y - my);
          if (!best || d < best.d) best = { d, x: p.x - ox, y: p.y - oy };
        }
        if (best) { t.setAttribute("transform", "translate(" + best.x + " " + best.y + ")"); addedLog.push({ name: NAMES[code], px }); break; }
      }
      if (!best) t.remove();
    }
  }
  document.documentElement.dataset.addedLabels = JSON.stringify(addedLog);
})();
</script>`;

// A map's inset (the Levant on the Middle East map) is a complete map of its own, drawn in its own units. A section with `inset: true` shows
// that inset full-frame: the nested map becomes the whole map, so no box, header or border and none of the main map around it.
function insetMap(svg) {
  const open = svg.match(/<svg x="[\d.]+" y="[\d.]+" width="([\d.]+)" height="([\d.]+)" viewBox="0 0 [\d.]+ [\d.]+">/);
  if (!open) throw new Error("This map has no inset to enlarge");
  const start = open.index + open[0].length, end = svg.indexOf("</svg>", start);
  const defs = (svg.match(/<defs>[\s\S]*?<\/defs>/) || [""])[0].replace(/<clipPath[\s\S]*?<\/clipPath>/, "");
  return `<svg class="map-svg" viewBox="0 0 ${open[1]} ${open[2]}" xmlns="http://www.w3.org/2000/svg">${defs}${svg.slice(start, end)}</svg>`;
}

// One slide of a map carousel: the map cropped to `view` (see sections.mjs) in a panel right under the title.
export function mapSlide(title, kicker, svg, ocean, view, counter) {
  if (view.inset) svg = insetMap(svg);
  const [, vw, vh] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).map(Number);
  const twoLines = title.length > 18;
  let top = twoLines ? 345 : 295;
  const maxW = 1016, maxH = 1250 - top;
  let pw = maxW, ph = maxH, r;
  if (view.whole) {
    r = { x: 0, y: 0, w: vw, h: vh };
    const ratio = vw / vh;
    pw = Math.round(Math.min(maxW, maxH * ratio)); ph = Math.round(pw / ratio);
    if (ph < maxH * 0.7) top += Math.round((maxH - ph) / 2 - 20); // a wide world map sits in the middle of the space, not stuck under the title
  } else {
    const A = maxW / maxH;
    let w = view.w * vw, h = w / A;
    if (h > vh) { h = vh; w = h * A; }
    if (w > vw) { w = vw; h = w / A; }
    r = { x: Math.min(Math.max(view.cx * vw - w / 2, 0), vw - w), y: Math.min(Math.max(view.cy * vh - h / 2, 0), vh - h), w, h };
  }
  // A crop that would cut through the map's inset box leaves the inset out: its edges and title bar would read as stray lines.
  const inset = /<g class="inset" transform="translate\(([\d.]+) ([\d.]+)\)">[\s\S]*?<rect class="inset-border" width="([\d.]+)" height="([\d.]+)"[^>]*\/>\s*<\/g>/;
  const box = svg.match(inset);
  if (box) {
    const [x, y, w, h] = box.slice(1).map(Number);
    if (x < r.x || y < r.y || x + w > r.x + r.w || y + h > r.y + r.h) svg = svg.replace(inset, "");
  }
  const cropped = svg.replace(/viewBox="0 0 [\d.]+ [\d.]+"/, `viewBox="${[r.x, r.y, r.w, r.h].map((n) => Math.round(n * 10) / 10).join(" ")}"`);
  const css = `${MAP_BASE}\n.panel{left:${Math.round((W - pw) / 2)}px;width:${pw}px;right:auto;top:${top}px;height:${ph}px;background:${ocean}}`;
  const body = `<div style="position:absolute;left:64px;right:64px;top:140px"><div class="kicker">${esc(kicker)}</div><h1 style="font-size:${twoLines ? 64 : 84}px;margin-top:10px;line-height:1.05">${esc(title)}</h1></div><div class="panel maps-page">${cropped}</div>`;
  return frame(body, { css, mapsCss: true, page: counter }) + FIT_LABELS();
}

// ---- Chrome ----
export function renderSlides(slides) {
  if (!CHROME) throw new Error("Google Chrome is needed to draw the images. Install it or set CHROME_PATH.");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ig-"));
  try {
    for (const { html, out } of slides) {
      const src = path.join(tmp, "slide.html");
      fs.writeFileSync(src, html);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      // --run-all-compositor-stages-before-draw: without it Chrome sometimes takes the screenshot while compositor tiles are still being painted, and a few tiles
      // below the map panel show its ocean colour (about 1 render in 6 of the map posts).
      execFileSync(CHROME, ["--headless=new", "--run-all-compositor-stages-before-draw", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1", `--window-size=${W},${H}`, "--virtual-time-budget=3000", `--user-data-dir=${path.join(tmp, "profile")}`, `--screenshot=${out}`, "file://" + src], { stdio: "ignore" });
      if (!fs.existsSync(out)) throw new Error(`Chrome did not draw ${out}`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ---- detail maps (the maps on country/<slug>/details/) ----
// The detail page's own SVG is used as it is (same CSS, dark theme), with the page's shared <defs> and the raster mapped to a data URI.
// The map already fills its own viewBox (cropped to the country), so it is scaled to the slide, as large as the header and footer allow.
// For a phone the legend and the city, capital, subdivision and landform labels are enlarged (LABEL_SCALE), and then a collision pass runs:
// labels are placed in order of importance and one that would touch a more important one (or the frame) is dropped, with its marker.
// A label is never left partly covered: it fits whole, clear of the legend and the others, or it is dropped.
// Importance, high to low: subdivision names, national capital, subdivision capitals, landforms, other country names, minor cities,
// sea, lake and river names. Subdivision names are never dropped (one that overflows the frame is moved inside it).
const DETAILS_CSS = read("country-details.css");
const LABEL_SCALE = 1.5;
export function detailMapSlide({ title, countryName, mapId, defs, svg, ratio, page }) {
  const maxW = 1000, maxH = 960, bandTop = 270;
  const w = Math.min(maxW, Math.round(maxH * ratio)), h = Math.round(w / ratio);
  const top = bandTop + Math.round((maxH - h) * 0.35); // a little closer to the header than the footer
  // The legend is enlarged for the map's scale on the slide (so its text is the same size on every country), within limits.
  const legendScale = Math.min(1.7, Math.max(1.3, (1.35 * 952) / w));
  const body = `
<div style="position:absolute;left:64px;right:64px;top:128px"><div class="kicker">${esc(countryName)}</div><h1 style="font-size:78px;margin-top:8px">${esc(title)}</h1></div>
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${defs}</defs></svg>
<main class="maps-page details-page"><section id="map-${mapId}"><div class="panel" id="panel" style="left:${(W - w) / 2}px;top:${top}px;width:${w}px;height:${h}px;background:#0f2233">${svg}</div></section></main>`;
  const css = `${DETAILS_CSS}
.maps-page{padding:0;margin:0;background:none}.details-page .map-svg{display:block;width:100%;height:100%}
/* leader lines and rings are drawn firmer than on the site so they read on a phone */
.details-page .map-svg line.leader{stroke:#fff;stroke-width:1.7;stroke-opacity:.9}.details-page .map-svg .callout-ring{stroke:#fff;stroke-width:1.7}`;
  const script = `<script>
(function(){
const SVGNS="http://www.w3.org/2000/svg",K=${LABEL_SCALE},K1=1+(${LABEL_SCALE}-1)*0.5,LS=${legendScale};
const svg=document.querySelector(".map-svg"),panel=document.getElementById("panel").getBoundingClientRect();
const sc=panel.width/svg.viewBox.baseVal.width,clipG=svg.querySelector("g[clip-path]"),inv=svg.getScreenCTM().inverse();
const toSvg=(x,y)=>{const p=new DOMPoint(x,y).matrixTransform(inv);return [p.x,p.y]};
const L=svg.querySelector(".legend");
if(L){const vb=svg.viewBox.baseVal,m=/translate\\(([-\\d.]+)[ ,]+([-\\d.]+)\\)/.exec(L.getAttribute("transform")),tx=+m[1],ty=+m[2],b=L.getBBox();
 const px=tx+b.x+b.width/2>vb.width/2?tx+b.x+b.width:tx+b.x,py=ty+b.y+b.height/2>vb.height/2?ty+b.y+b.height:ty+b.y;
 L.setAttribute("transform","translate("+(px-(px-tx)*LS)+" "+(py-(py-ty)*LS)+") scale("+LS+")")}

// ---- the labels ----
// kind: state (never dropped), range, cap (national capital), sc (subdivision capital), city, ctx (a sovereign neighbor: never dropped),
// terr (a territory's name), water (sea, lake, river).
function mk(el,pri,kind,o){const b=el.getBBox(),a=el.getAttribute("text-anchor")||getComputedStyle(el).textAnchor;
 return Object.assign({el,pri,kind,anchor:a,ax:a==="end"?b.x+b.width:a==="middle"?b.x+b.width/2:b.x,ay:b.y+b.height/2,orig:el.getAttribute("transform")||"",marker:null,pt:null,line:null,ring:null,extra:[]},o)}
// scale about the anchor point, then move by (dx,dy) screen px
function put(it,k,dx,dy){it.el.setAttribute("transform",((dx||dy?"translate("+dx/sc+" "+dy/sc+") ":"")+it.orig+" translate("+it.ax+" "+it.ay+") scale("+k+") translate("+(-it.ax)+" "+(-it.ay)+")").trim())}
const items=[];
svg.querySelectorAll("text.state-lbl").forEach(t=>items.push(mk(t,100,"state")));
svg.querySelectorAll("text.range").forEach(t=>items.push(mk(t,60,"range")));
const caps=svg.querySelector("g.capitals");
if(caps){const names=[...caps.querySelectorAll("text.capname")],marks=[...caps.querySelectorAll("circle.cap,circle.city,rect.city")];
 let ci=0;
 names.forEach((t,i)=>{const mkr=marks.length===names.length?marks[i]:null,c=mkr?mkr.classList:null,kind=c&&c.contains("big")?"cap":c&&c.contains("sc")?"sc":"city";
  // the cities come in order of size on the page, so the larger ones are placed first
  items.push(mk(t,kind==="cap"?90:kind==="sc"?70:30-(ci++)*0.1,kind,{marker:mkr}))})}
svg.querySelectorAll("g.ctx-capitals text.capname").forEach(t=>items.push(mk(t,10,"city",{ctxName:true})));
// neighbor names: a sovereign country keeps its name (a territory, "(FRANCE)", does not have to)
svg.querySelectorAll("text.lbl.context").forEach(t=>{const sov=t.textContent.indexOf("(")<0,it=mk(t,sov?55:20,sov?"ctx":"terr",{home:true});
 const r=t.previousElementSibling,l=r&&r.previousElementSibling;if(r&&r.classList.contains("callout-ring")&&l&&l.classList.contains("leader")){it.ring=r;it.line=l;it.pt0=[+r.getAttribute("cx"),+r.getAttribute("cy")]}
 items.push(it)});
svg.querySelectorAll("g.seas text,g.lake-names text,text.river-name").forEach(t=>items.push(mk(t,8,"water")));

const fixed=[];svg.querySelectorAll(".legend,.scalebar").forEach(e=>fixed.push(e.getBoundingClientRect()));
const homeUse=svg.querySelector("use.nat-outline"),homePath=homeUse&&document.querySelector(homeUse.getAttribute("href"));
const PAINT=/^(path|use|rect|circle|polygon|polyline|line|ellipse)$/,pad=1.5,edge=6;
items.forEach(it=>{it.el.style.pointerEvents="all"});
const hit=(a,b)=>a.left<b.right+pad&&a.right>b.left-pad&&a.top<b.bottom+pad&&a.bottom>b.top-pad;
const inside=(r)=>r.left>=panel.left+edge&&r.right<=panel.right-edge&&r.top>=panel.top+edge&&r.bottom<=panel.bottom-edge;
// a neighbor's name must not run onto the home country (grey on its colors it reads as cut off)
function onHome(r){if(!homePath)return false;for(let i=0;i<=14;i++)for(let j=0;j<=2;j++){const p=new DOMPoint(r.left+r.width*(0.02+0.96*i/14),r.top+r.height*(0.2+0.6*j/2)).matrixTransform(inv);if(homePath.isPointInFill(p))return true}return false}
// is any part of the label painted over by something else (land, legend, a marker)?
function covered(el,r){for(let i=0;i<=14;i++)for(let j=0;j<=2;j++){const x=r.left+r.width*(0.04+0.92*i/14),y=r.top+r.height*(0.25+0.5*j/2),list=document.elementsFromPoint(x,y),k=list.indexOf(el);
 if(k>0&&list.slice(0,k).some(e=>PAINT.test(e.tagName)&&e.closest("svg")===svg&&!e.closest("defs")&&getComputedStyle(e).visibility!=="hidden"&&getComputedStyle(e).opacity!=="0"))return true}return false}
const kept=[],dropped=[],forced=[],callouts=[];
const ok=(it,r)=>inside(r)&&!fixed.some(f=>hit(r,f))&&!kept.some(q=>hit(r,q))&&!(it.home&&onHome(r))&&(it.onTop||!covered(it.el,r));
const rectOf=(it)=>it.el.getBoundingClientRect();
function toTop(it){if(!it.onTop){clipG.appendChild(it.el);it.onTop=true}}
// 1) beside where it is: as it is, across its marker, above or below
function near(it,k){put(it,k,0,0);const r0=rectOf(it),side=(it.anchor==="end"?1:-1)*(r0.width+14),hh=r0.height*0.8;
 const tr=it.kind==="water"||it.kind==="terr"||it.kind==="ctx"?[[0,0]]:[[0,0],[side,0],[0,-hh],[0,hh],[side,-hh],[side,hh]];
 for(const [dx,dy] of tr){put(it,k,dx,dy);const r=rectOf(it);if(ok(it,r))return {r,k,dx,dy}}return null}
// 2) open space around it, nearest first, joined to its marker (or ring) by a leader line
function far(it,k,maxR){for(let rad=24;rad<=maxR;rad+=16)for(let a=0;a<24;a++){const th=a*Math.PI/12+(a%2?0.13:0),dx=rad*Math.cos(th),dy=rad*Math.sin(th);
 put(it,k,dx,dy);const r=rectOf(it);if(ok(it,r))return {r,k,dx,dy}}return null}
function mkLine(it,r){const p=it.pt;if(!p)return;if(!it.line&&fixed.some(f=>p[0]>=f.left&&p[0]<=f.right&&p[1]>=f.top&&p[1]<=f.bottom))return;// its spot is under the legend: no ring pointing at the legend
 const qx=Math.min(Math.max(p[0],r.left),r.right),qy=Math.min(Math.max(p[1],r.top),r.bottom);
 if(Math.hypot(qx-p[0],qy-p[1])<9&&!it.line)return;
 const a=toSvg(p[0],p[1]),b=toSvg(qx,qy);
 if(it.line){it.line.setAttribute("x2",b[0]);it.line.setAttribute("y2",b[1]);return}
 const ln=document.createElementNS(SVGNS,"line");ln.setAttribute("class","leader");ln.setAttribute("x1",a[0]);ln.setAttribute("y1",a[1]);ln.setAttribute("x2",b[0]);ln.setAttribute("y2",b[1]);
 clipG.appendChild(ln);it.extra.push(ln);
 if(it.kind==="ctx"&&!it.ring){const c=document.createElementNS(SVGNS,"circle");c.setAttribute("class","callout-ring");c.setAttribute("cx",a[0]);c.setAttribute("cy",a[1]);c.setAttribute("r",4.2);clipG.appendChild(c);it.extra.push(c)}}
function hide(it){[it.el,it.marker,it.line,it.ring,...it.extra].forEach(e=>{if(e)e.style.display="none"})}
function accept(it,res,leader){kept.push(res.r);if(it.marker)kept.push(it.marker.getBoundingClientRect());if(leader||res.dx||res.dy)mkLine(it,res.r)}

items.sort((a,b)=>b.pri-a.pri);
for(const it of items){
 const r1=(()=>{it.el.removeAttribute("transform");if(it.orig)it.el.setAttribute("transform",it.orig);return rectOf(it)})();
 if(!r1.width)continue;
 it.pt=it.marker?(()=>{const m=it.marker.getBoundingClientRect();return [m.left+m.width/2,m.top+m.height/2]})():it.pt0?(()=>{const q=new DOMPoint(it.pt0[0],it.pt0[1]).matrixTransform(svg.getScreenCTM());return [q.x,q.y]})():[r1.left+r1.width/2,r1.top+r1.height/2];
 const k0=it.kind==="state"||it.kind==="range"||it.kind==="cap"||it.kind==="sc"||it.kind==="city"?K:1;
 if(it.kind==="state"){// a subdivision name stays: slide it inside the frame if it crosses
  put(it,k0,0,0);const r=rectOf(it),ex=r.left<panel.left+edge?panel.left+edge-r.left:r.right>panel.right-edge?panel.right-edge-r.right:0,ey=r.top<panel.top+edge?panel.top+edge-r.top:r.bottom>panel.bottom-edge?panel.bottom-edge-r.bottom:0;
  if(ex||ey)put(it,k0,ex,ey);kept.push(rectOf(it));continue}
 let res=null,leader=false;
 if(it.kind==="cap"||it.kind==="sc"||it.kind==="city"){
  // a capital is never dropped: nearby, then slightly smaller, then with a leader line into open space, then small
  res=near(it,K)||near(it,K1);
  if(!res){res=far(it,K1,it.kind==="city"?150:230);leader=!!res}
  if(!res&&it.kind!=="city"){res=far(it,1,420);leader=!!res}
  if(!res&&it.kind!=="city"){put(it,1,0,0);res={r:rectOf(it),k:1,dx:0,dy:0};forced.push(it.el.textContent)}}
 else if(it.kind==="ctx"||it.kind==="terr"){
  // a sovereign country keeps its name: where it is, or a ring and leader line to a spot in open space
  res=near(it,1);
  if(!res){toTop(it);res=far(it,1,460)||far(it,0.85,460);leader=!!res}
  if(!res&&it.kind==="ctx"){put(it,1,0,0);res={r:rectOf(it),k:1,dx:0,dy:0};forced.push(it.el.textContent)}
  if(res&&(res.dx||res.dy))callouts.push(it.el.textContent)}
 else res=near(it,it.kind==="range"?K:1)||(it.kind==="range"?near(it,K1):null);
 if(!res){put(it,1,0,0);it.el.removeAttribute("transform");if(it.orig)it.el.setAttribute("transform",it.orig);hide(it);dropped.push(it.el.textContent);continue}
 accept(it,res,leader)}
document.documentElement.setAttribute("data-dropped",JSON.stringify(dropped));
document.documentElement.setAttribute("data-forced",JSON.stringify(forced));
document.documentElement.setAttribute("data-callouts",JSON.stringify(callouts));
})();
</script>`;
  return `${frame(body, { page, css, mapsCss: true })}${script}`;
}
