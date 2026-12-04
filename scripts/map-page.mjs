// Pieces of the map pages that every map shares (scripts/build-maps.mjs, scripts/build-density-map.mjs): the theme and dark-mode
// toggle scripts, the full-screen viewer (tap to open, pinch/scroll to zoom).
export const DARK_MODE_KEY = "countryFacts.darkMode".replace("countryFacts.", "countryFactsApp.");

// Cloudflare Web Analytics beacon, written just before </body> on every public page (map pages here, country pages, hub and 404 via
// scripts/build-pages.mjs; index.html carries the same text by hand). Not used by scripts/instagram/.
export const ANALYTICS_SNIPPET = `<!-- Cloudflare Web Analytics --><script type='module' src='https://static.cloudflareinsights.com/beacon.min.js' data-cf-beacon='{"token": "343745cb2e694b1b8d64676fa629fe97"}'></script><!-- End Cloudflare Web Analytics -->`;

export const THEME_SNIPPET = `try{var s=localStorage.getItem(${JSON.stringify(DARK_MODE_KEY)});var d=s===null?matchMedia("(prefers-color-scheme: dark)").matches:s==="true";document.documentElement.classList.toggle("dark",d)}catch(e){}`;
export const TOGGLE_SNIPPET = `(function(){var b=document.getElementById("dark-mode-toggle"),i=document.getElementById("dark-mode-icon"),r=document.documentElement;function sync(){var d=r.classList.contains("dark");b.setAttribute("aria-pressed",String(d));i.textContent=d?"\\u2600\\uFE0F":"\\uD83C\\uDF19"}sync();b.addEventListener("click",function(){var d=!r.classList.contains("dark");r.classList.toggle("dark",d);try{localStorage.setItem(${JSON.stringify(DARK_MODE_KEY)},String(d))}catch(e){}sync()})})();`;

// Phone viewer: a tap on the map opens it full screen, fitted whole (Reset and a rotation fit it again); one finger drags, two fingers pinch, the buttons zoom.
// With `maxPxPerUnit` the viewer zooms in until one map unit is that many screen pixels (instead of a fixed 10x) and offers
// window.mapViewer (open, focus on a point, current scale, and onshow/onchange/onhide hooks) to the page's own script. Without it
// the output is the plain viewer the regional maps use.
export const viewerSnippet = (opt = {}) => {
const A = Boolean(opt.maxPxPerUnit), C = opt.coarseBelow;
return `(function(){
var open=document.getElementById("map-open"),viewer=document.getElementById("map-viewer"),stage=document.getElementById("map-stage");
if(!open||!viewer||!stage)return;
var svg=null,s=1,tx=0,ty=0,base=1,w0=0,h0=0,MAX=10,minS=1,${A?"vbW=1,":""}pts={},last=null,pushed=false,pinch=null,sz=[0,0],org=[0,0],raf=0,vb0=[0,0,1,1],k0=1,st=0,mx=0,my=0,EW=0,EH=0,bs=1,btx=0,bty=0${C?',cp=null,cmode=0':''};
// The stage's size and position are measured once (on open, on resize, and when a ResizeObserver reports a change), never during a gesture:
// a layout read between touch events would force a layout every time.
function measure(){var r=stage.getBoundingClientRect();sz=[r.width,r.height];org=[r.left,r.top]}
// If the page itself is pinch-zoomed (browser zoom), a fixed element is still laid out against the whole page, so the viewer and its close button could lie
// off the part of the page that is on screen, with no way to zoom the page back out. While the page is zoomed the viewer is therefore placed and sized on
// the visual viewport (what is actually on screen) and follows it as it moves. Its button bar is NOT sized with CSS zoom (iOS Safari does not honour it the
// way desktop WebKit does): above a page zoom of 1.05 it is taken out of the flow, made v.width*scale wide and drawn with transform scale(1/scale) from its
// top-left corner, so it covers exactly the visible width at normal on-screen size; the hint text is hidden and only the buttons (close pinned top right,
// at least 44 screen px tall) are shown, with - + Reset only when they fit. The viewer itself is NOT scaled with a transform: the browser draws a page at
// (page zoom x pixel ratio), and a viewer laid out at full size and shrunk by a transform would be drawn at that scale in full, which ran an iPhone out of
// memory. Laid out at the size it is seen at, it costs the same as without page zoom. When the page is not zoomed the viewer is left to the stylesheet.
var vv=window.visualViewport,vvRaf=0,bar=viewer.querySelector(".map-viewer-bar");
function barReset(){if(!bar)return;bar.style.cssText="";viewer.classList.remove("vv-zoomed","vv-tight")}
function vvFit(){vvRaf=0;if(viewer.hidden)return;var v=window.visualViewport,x=viewer.style;
 if(v&&v.scale>1.005){x.left=v.offsetLeft+"px";x.top=v.offsetTop+"px";x.width=v.width+"px";x.height=v.height+"px";x.right=x.bottom="auto";
  if(bar){if(v.scale>1.05){var bw=v.width*v.scale;viewer.classList.add("vv-zoomed");viewer.classList.toggle("vv-tight",bw<290);
   bar.style.width=bw+"px";bar.style.transform="scale("+1/v.scale+")";bar.style.transformOrigin="0 0"}else barReset()}}
 else{x.left=x.top=x.width=x.height=x.right=x.bottom="";barReset()}
 if(svg)measure()}
function vvSchedule(){if(!vvRaf)vvRaf=requestAnimationFrame(vvFit)}
function vvOn(on){if(!vv)return;var f=on?"addEventListener":"removeEventListener";vv[f]("resize",vvSchedule);vv[f]("scroll",vvSchedule)}
function size(){return sz}
function clamp(){var sz=size(),W=w0*s,H=h0*s;
 tx=W<=sz[0]?(sz[0]-W)/2:Math.min(0,Math.max(sz[0]-W,tx));ty=H<=sz[1]?(sz[1]-H)/2:Math.min(0,Math.max(sz[1]-H,ty))}
// Sharp after the gesture, smooth during it. The view (s, tx, ty) is where the whole map sits on the stage. The SVG element is only ever a
// little bigger than the stage (MARGIN of it on every side) and its viewBox is cropped to what that element shows ("baked"), so the browser
// draws the vectors at the size they are seen at: sharp at any zoom, and never a bitmap of the whole map blown up. While a finger or the wheel
// is moving, the element is instead moved and scaled by a CSS transform relative to the last bake (cheap, but a bitmap stretched while it lasts);
// when the gesture has been still for SETTLE ms, or the transformed element would stop covering the stage, the view is baked again. Bake and
// transform reset happen in one frame, so the old picture stays until the new one is painted. A pan that stays inside the margin needs no re-draw.
var MARGIN=0.3,SETTLE=140;
function bake(){if(!svg)return;clearTimeout(st);mx=Math.round(sz[0]*MARGIN);my=Math.round(sz[1]*MARGIN);EW=sz[0]+2*mx;EH=sz[1]+2*my;var k=k0*s;${C?`
 // Level of detail: the land has a coarser copy (data-d2) that is drawn while the screen shows at most ${C} px per map unit; above that the full shapes. Swapped here, in the bake, in the same frame as the new viewBox, never during a gesture.
 if(cp){var m=k>${C}?0:1;if(m!==cmode){cmode=m;for(var q=0;q<cp.length;q++)cp[q][0].setAttribute("d",cp[q][m?2:1])}}`:''}
 svg.setAttribute("viewBox",(vb0[0]+(-mx-tx)/k)+" "+(vb0[1]+(-my-ty)/k)+" "+EW/k+" "+EH/k);
 svg.style.width=EW+"px";svg.style.height=EH+"px";svg.style.left=-mx+"px";svg.style.top=-my+"px";svg.style.transform="";
 bs=s;btx=tx;bty=ty${A?';if(api.onchange)api.onchange()':''}}
function settle(){st=0;if(!svg)return;if(raf||Object.keys(pts).length){schedule();return}
 var r=s/bs;if(Math.abs(r-1)>0.001||Math.abs(tx-btx)>mx*0.5||Math.abs(ty-bty)>my*0.5)bake()}
function schedule(){clearTimeout(st);st=setTimeout(settle,SETTLE)}
// window.mapViewer.onchange (the density map's border width, hatching, name toggle and focus ring, all set from the zoom) runs after a bake, not
// on every frame of a gesture: it changes style on the whole SVG, which is the expensive thing to do while a finger is moving.
// Touch events can arrive faster than frames (120 per second on some phones); the view state is updated on each, the page once per frame.
function flush(force){raf=0;if(!svg)return;var r=s/bs,T=tx+mx-r*(mx+btx),U=ty+my-r*(my+bty);
 if(force===true||T-mx>0.5||r*EW+T-mx<sz[0]-0.5||U-my>0.5||r*EH+U-my<sz[1]-0.5)bake();
 else{svg.style.transform="translate("+T+"px,"+U+"px) scale("+r+")";schedule()}}
function apply(now){clamp();if(now){if(raf){cancelAnimationFrame(raf);raf=0}flush(true)}else if(!raf)raf=requestAnimationFrame(flush)}
function zoomAt(f,cx,cy,now){var n=Math.min(MAX,Math.max(minS,s*f));f=n/s;tx=cx-(cx-tx)*f;ty=cy-(cy-ty)*f;s=n;apply(now)}
function fit(){measure();var ratio=vb0[3]/vb0[2];w0=sz[0];h0=w0*ratio;k0=w0/vb0[2];${A?`vbW=vb0[2];MAX=${opt.maxPxPerUnit}*vbW/w0;`:''}
 pts={};pinch=null;minS=Math.min(1,sz[1]/h0);s=minS;tx=(sz[0]-w0*s)/2;ty=(sz[1]-h0*s)/2;apply(true)}
function show(){svg=open.querySelector("svg").cloneNode(true);svg.removeAttribute("class");svg.setAttribute("class","map-svg map-svg-big");
 svg.style.minWidth="0";
 // The page map's soft shadow under the land is an SVG filter, which the browser has to run again on every re-draw of a big, zoomed picture; the full-screen copy goes without it.
 Array.prototype.forEach.call(svg.querySelectorAll('[filter="url(#shadow)"]'),function(g){g.removeAttribute("filter")});var v=svg.viewBox.baseVal;vb0=[v.x,v.y,v.width,v.height];bs=1;btx=bty=0;${C?'cp=Array.prototype.map.call(svg.querySelectorAll("path[data-d2]"),function(e){return[e,e.getAttribute("d"),e.getAttribute("data-d2")]});cmode=0;':''}stage.innerHTML="";stage.appendChild(svg);viewer.hidden=false;vvOn(true);vvFit();document.documentElement.classList.add("map-viewer-open");
 ${A?'if(api.onshow)api.onshow(svg);':''}fit();document.getElementById("map-close").focus();try{history.pushState({mapViewer:1},"");pushed=true}catch(e){}}
function hide(fromPop){if(viewer.hidden)return;if(raf){cancelAnimationFrame(raf);raf=0}clearTimeout(st);${C?'cp=null;':''}${A?'if(api.onhide)api.onhide();':''}viewer.hidden=true;vvOn(false);if(vvRaf){cancelAnimationFrame(vvRaf);vvRaf=0}viewer.style.cssText="";barReset();document.documentElement.classList.remove("map-viewer-open");stage.innerHTML="";svg=null;
 if(pushed&&!fromPop){pushed=false;try{history.back()}catch(e){}}pushed=false;open.focus()}
${A?`var api=window.mapViewer={stage:stage,svg:function(){return svg},isOpen:function(){return !viewer.hidden},open:function(){if(viewer.hidden)show()},
 px:function(){return s*w0/vbW},
 focus:function(cx,cy,k){var n=Math.min(MAX,Math.max(minS,k*vbW/w0)),sz=size();s=n;tx=sz[0]/2-cx*(w0/vbW)*s;ty=sz[1]/2-cy*(w0/vbW)*s;apply(true)}};
`:''}open.addEventListener("click",show);
window.addEventListener("popstate",function(){if(!viewer.hidden)hide(true)});
stage.setAttribute("tabindex","0");stage.setAttribute("role","group");stage.setAttribute("aria-label","Map. Use plus and minus to zoom, the arrow keys to move, zero to reset.");
function focusables(){return Array.prototype.filter.call(viewer.querySelectorAll("button,[tabindex='0']"),function(el){return !el.disabled})}
document.addEventListener("keydown",function(e){if(viewer.hidden)return;
 if(e.key==="Escape"){hide();return}
 if(e.key==="Tab"){var f=focusables();if(!f.length)return;var first=f[0],end=f[f.length-1],a=document.activeElement;
  if(!viewer.contains(a)){e.preventDefault();first.focus()}
  else if(e.shiftKey&&a===first){e.preventDefault();end.focus()}
  else if(!e.shiftKey&&a===end){e.preventDefault();first.focus()}
  return}
 if(e.ctrlKey||e.metaKey||e.altKey)return;
 var c=center(),k=e.key,step=80;
 if(k==="+"||k==="="){zoomAt(1.6,c[0],c[1],true)}else if(k==="-"||k==="_"){zoomAt(1/1.6,c[0],c[1],true)}else if(k==="0"){fit()}
 else if(k==="ArrowLeft"){tx+=step;apply(true)}else if(k==="ArrowRight"){tx-=step;apply(true)}
 else if(k==="ArrowUp"){ty+=step;apply(true)}else if(k==="ArrowDown"){ty-=step;apply(true)}
 else return;
 e.preventDefault()});
document.addEventListener("focusin",function(e){if(!viewer.hidden&&!viewer.contains(e.target))document.getElementById("map-close").focus()});
document.getElementById("map-close").addEventListener("click",function(){hide()});
function center(){var sz=size();return[sz[0]/2,sz[1]/2]}
document.getElementById("map-zoom-in").addEventListener("click",function(){var c=center();zoomAt(1.6,c[0],c[1],true)});
document.getElementById("map-zoom-out").addEventListener("click",function(){var c=center();zoomAt(1/1.6,c[0],c[1],true)});
document.getElementById("map-zoom-reset").addEventListener("click",function(){fit()});
window.addEventListener("resize",function(){if(!viewer.hidden)fit()});
if(window.ResizeObserver)new ResizeObserver(function(){if(svg&&!viewer.hidden){var home=s<=minS*1.0001;if(home)fit();else{measure();apply(true)}}}).observe(stage);
function rel(e){return[e.clientX-org[0],e.clientY-org[1]]}
// Ways out besides the close button, Escape and Back: a short tap on the empty background (outside the map's own picture, e.g. the bands above and below
// it when the whole map is in view), and pinching in past the smallest size (fingers together at "whole map" size, by a wide margin, and only if the pinch began with the whole map in view; it closes on release, never mid-gesture).
var tap=null,shrink=1,closeOnUp=false,bgTap=false,homeStart=false;
stage.addEventListener("pointerdown",function(e){try{stage.setPointerCapture(e.pointerId)}catch(x){}pts[e.pointerId]=rel(e);last=null;pinch=null;bgTap=false;
 var n=Object.keys(pts).length;if(n===1){var p=rel(e);tap={x:p[0],y:p[1],t:Date.now(),ok:true};shrink=1;closeOnUp=false}else{if(n===2)homeStart=s<=minS*1.0001;if(tap)tap.ok=false}});
stage.addEventListener("pointermove",function(e){if(!pts[e.pointerId])return;var p=rel(e),prev=pts[e.pointerId];pts[e.pointerId]=p;var ids=Object.keys(pts);
 if(ids.length===1){tx+=p[0]-prev[0];ty+=p[1]-prev[1];apply()}
 else if(ids.length===2){var a=pts[ids[0]],b=pts[ids[1]],d=Math.hypot(a[0]-b[0],a[1]-b[1]),m=[(a[0]+b[0])/2,(a[1]+b[1])/2];
  if(pinch){var f=d/pinch.d;tx+=m[0]-pinch.m[0];ty+=m[1]-pinch.m[1];
   // fingers together while the whole map is already in view: count how far past the smallest size it would go
   if(s<=minS*1.0001&&f<1)shrink*=f;else if(f>1)shrink=Math.min(1,shrink*f);closeOnUp=homeStart&&shrink<0.45;
   zoomAt(f,m[0],m[1])}pinch={d:d,m:m}}
 if(tap&&Math.hypot(pts[e.pointerId][0]-tap.x,pts[e.pointerId][1]-tap.y)>10)tap.ok=false});
function up(e){var one=Object.keys(pts).length===1,p=pts[e.pointerId];delete pts[e.pointerId];pinch=null;if(raf){cancelAnimationFrame(raf);raf=0;flush()}
 if(!Object.keys(pts).length){
  if(closeOnUp){closeOnUp=false;tap=null;hide();return}
  if(one&&tap&&tap.ok&&e.type==="pointerup"&&Date.now()-tap.t<400){var W=w0*s,H=h0*s;if(tap.x<tx||tap.x>tx+W||tap.y<ty||tap.y>ty+H){tap=null;bgTap=true;return}}
  tap=null}}
// closed on the click that follows the tap (not on pointerup), so that click cannot fall through to the page map underneath and open the viewer again
stage.addEventListener("click",function(){if(bgTap){bgTap=false;hide()}});
stage.addEventListener("pointerup",up);stage.addEventListener("pointercancel",up);
stage.addEventListener("wheel",function(e){e.preventDefault();var p=rel(e);zoomAt(Math.exp(-e.deltaY*0.0015),p[0],p[1])},{passive:false});
stage.addEventListener("dblclick",function(e){var p=rel(e);zoomAt(s>=MAX/2?minS/s:2,p[0],p[1],true)});
})();`;
};
export const VIEWER_SNIPPET = viewerSnippet();

