#!/usr/bin/env python3
"""Raw geodata -> the small files the country detail pages are built from.

Run by scripts/build-country-details.mjs (do not run it by hand). It needs the raw downloads in raw/ (git-ignored) and a Python with
rasterio, numpy, Pillow and pyshp (a virtualenv outside the repo: see the README, "Country detail pages").

    python -I scripts/country-details-prepare.py <config.json>

The config (written by the .mjs, which owns the projection and the colours) holds the country, its map frame and the colour ramps.
Outputs:
  <outDir>/density-light.webp, density-dark.webp   population density, 1 km cells, in the page's projection (clipped to the country by the SVG)
  <outDir>/relief-light.webp,  relief-dark.webp    shaded relief with elevation tints, same projection
  map-data/country-details/<slug>.json             states, cities, rivers and lakes (degrees) for the page's SVG

Sources (all in raw/, see the README for licences):
  WorldPop R2024A global 1 km constrained population mosaic (CC BY 4.0), Natural Earth 10m vectors (public domain),
  NOAA ETOPO 2022 15 arc-second surface elevation tiles.
"""
import json
import math
import sys

import numpy as np
import rasterio
import shapefile
from PIL import Image, ImageDraw
from rasterio import Affine
from rasterio.crs import CRS
from rasterio.merge import merge
from rasterio.warp import Resampling, reproject
from rasterio.windows import from_bounds

R_EARTH = 6371000.0  # the page's projection is on a sphere of this radius (scripts/build-country-details.mjs uses a unit sphere)


def hex_rgb(h):
    return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], dtype=np.float32)


def destination(cfg, raster_scale=None):
    f = cfg["frame"]
    rs = raster_scale or f["rasterScale"]
    s = f["scale"] * rs  # pixels per unit-sphere length
    px_m = R_EARTH / s
    crs = CRS.from_proj4(f"+proj=laea +lat_0={f['lat0']} +lon_0={f['lon0']} +x_0=0 +y_0=0 +R={R_EARTH} +units=m +no_defs")
    width, height = int(round(f["width"] * rs)), int(round(f["height"] * rs))
    transform = Affine(px_m, 0, f["minX"] * R_EARTH, 0, -px_m, f["maxY"] * R_EARTH)
    return crs, transform, width, height, px_m


def resampling_of(cfg):
    """Averaging when the page's pixels are much bigger than the source cells (large countries), so no cell is skipped; bilinear otherwise."""
    return Resampling.average if cfg.get("resampling") == "average" else Resampling.bilinear


def density(cfg, crs, transform, width, height):
    """People per km2 on the page's grid, from WorldPop's counts per ~1 km cell (divided by each cell's true area first)."""
    b = cfg["geoBox"]  # west, south, east, north
    with rasterio.open(cfg["sources"]["population"]) as src:
        win = from_bounds(b[0], b[1], b[2], b[3], src.transform).round_offsets().round_lengths()
        counts = src.read(1, window=win).astype(np.float64)
        tr = src.window_transform(win)
        nodata = src.nodata
    if nodata is not None:
        counts[counts == nodata] = 0
    counts[~np.isfinite(counts)] = 0
    counts[counts < 0] = 0
    rows = np.arange(counts.shape[0])
    lat_top = tr.f + rows * tr.e
    lat_bot = lat_top + tr.e
    dlon = math.radians(abs(tr.a))
    area_km2 = (R_EARTH / 1000.0) ** 2 * dlon * np.abs(np.sin(np.radians(lat_top)) - np.sin(np.radians(lat_bot)))
    dens = (counts / area_km2[:, None]).astype(np.float32)
    out = np.zeros((height, width), dtype=np.float32)
    reproject(dens, out, src_transform=tr, src_crs="EPSG:4326", dst_transform=transform, dst_crs=crs, resampling=resampling_of(cfg))
    return out


def elevation(cfg, crs, transform, width, height):
    b = cfg["geoBox"]
    srcs = [rasterio.open(p) for p in cfg["sources"]["elevation"]]
    try:
        mosaic, tr = merge(srcs, bounds=(b[0], b[1], b[2], b[3]))
    finally:
        for s in srcs:
            s.close()
    out = np.zeros((height, width), dtype=np.float32)
    reproject(mosaic[0].astype(np.float32), out, src_transform=tr, src_crs="EPSG:4326", dst_transform=transform, dst_crs=crs, resampling=resampling_of(cfg))
    return out


def hillshade(z, px_m, exaggeration, azimuth=315.0, altitude=42.0):
    zz = z * exaggeration
    p = np.pad(zz, 1, mode="edge")
    a, b, c = p[:-2, :-2], p[:-2, 1:-1], p[:-2, 2:]
    d, f = p[1:-1, :-2], p[1:-1, 2:]
    g, h, i = p[2:, :-2], p[2:, 1:-1], p[2:, 2:]
    dzdx = ((c + 2 * f + i) - (a + 2 * d + g)) / (8 * px_m)
    dzdy = ((g + 2 * h + i) - (a + 2 * b + c)) / (8 * px_m)
    slope = np.arctan(np.hypot(dzdx, dzdy))
    aspect = np.arctan2(dzdy, -dzdx)
    az, alt = math.radians(360 - azimuth + 90), math.radians(altitude)
    shade = np.sin(alt) * np.cos(slope) + np.cos(alt) * np.sin(slope) * np.cos(az - aspect)
    return np.clip(shade, 0, 1)


def ramp(z, stops):
    xs = np.array([s[0] for s in stops], dtype=np.float32)
    cols = np.array([hex_rgb(s[1]) for s in stops], dtype=np.float32)
    return np.stack([np.interp(z, xs, cols[:, k]) for k in range(3)], axis=-1)


SS = 3  # supersampling for the anti-aliased mask


def mask_alpha(polys, width, height, scale):
    """polys: [[outer, hole, ...], ...] rings in the page's SVG units. Returns an 8-bit alpha (255 inside) at width x height."""
    img = Image.new("L", (width * SS, height * SS), 0)
    dr = ImageDraw.Draw(img)
    k = scale * SS
    for rings in polys:
        for i, ring in enumerate(rings):
            if len(ring) >= 3:
                dr.polygon([(x * k, y * k) for x, y in ring], fill=255 if i == 0 else 0)
    return np.asarray(img.resize((width, height), Image.BOX))


def save_webp(arr, path, lossless=False, quality=80):
    Image.fromarray(arr).save(path, "WEBP", lossless=lossless, quality=quality, method=6)


MAX_PLAUSIBLE_DENSITY = 150000.0  # people per km2 in one source cell, and how many cells above it a frame may hold; see scripts/regional-rasters.py
MAX_SPIKES = 20


def check_source(cfg, crs, transform, width, height, ignore):
    """Stops the build when a WorldPop cell inside the frame (outside `ignore`, the pixels drawn as no data or sea) holds an impossible number of people, more of them than a few stray cells.
    The constrained mosaic can put a whole country's people into a few patches (Thailand, R2024A); drawn as it is, they would show as solid blobs of the top class."""
    from rasterio.warp import transform as warp_xy
    from rasterio.windows import from_bounds
    cs = [(0, 0), (width, 0), (0, height), (width, height)] + [(i * width / 8, j * height / 8) for i in range(9) for j in range(9)]
    lon, lat = warp_xy(crs, "EPSG:4326", [(transform * c)[0] for c in cs], [(transform * c)[1] for c in cs])
    with rasterio.open(cfg["sources"]["population"]) as src:
        win = from_bounds(min(lon) - 0.1, min(lat) - 0.1, max(lon) + 0.1, max(lat) + 0.1, src.transform).round_offsets().round_lengths()
        a = src.read(1, window=win, boundless=True, fill_value=src.nodata).astype("float64")
        tr = src.window_transform(win)
    bad = np.argwhere((a > MAX_PLAUSIBLE_DENSITY) & (a != src.nodata))
    if not len(bad):
        return
    lo = tr.c + (bad[:, 1] + 0.5) * tr.a
    la = tr.f + (bad[:, 0] + 0.5) * tr.e
    xs, ys = warp_xy("EPSG:4326", crs, lo.tolist(), la.tolist())
    col, row = ~transform * (np.array(xs), np.array(ys))
    col, row = np.floor(col).astype(int), np.floor(row).astype(int)
    inside = (col >= 0) & (col < width) & (row >= 0) & (row < height)
    live = inside.copy()
    live[inside] = ~ignore[row[inside], col[inside]]
    if live.sum() > MAX_SPIKES:
        k = int(np.argmax(live))
        raise SystemExit(f"{cfg['slug']}: {int(live.sum())} WorldPop cells (more than a few stray ones) hold more than {MAX_PLAUSIBLE_DENSITY:,.0f} people per km2 (e.g. {a[tuple(bad[k])]:,.0f} at {lo[k]:.2f}E {la[k]:.2f}N): "
                 "the estimate is not usable for the country it lies in. Draw this country as no data.")


def write_density(dens, cfg, out_dir, alpha):
    limits = np.array(cfg["density"]["limits"], dtype=np.float32)  # upper limits of the first 7 bins
    idx = np.searchsorted(limits, dens, side="right")  # 0..7
    for theme in ("light", "dark"):
        pal = np.array([hex_rgb(h) for h in cfg["density"]["palette"][theme]], dtype=np.uint8)
        rgba = np.zeros(dens.shape + (4,), dtype=np.uint8)
        rgba[..., :3] = pal[idx]
        rgba[..., 3] = alpha
        save_webp(rgba, f"{out_dir}/density-{theme}.webp", lossless=True)


def write_relief(z, px_m, cfg, out_dir, alpha):
    rc = cfg["relief"]
    shade = hillshade(z, px_m, rc["exaggeration"])
    for theme in ("light", "dark"):
        col = ramp(np.maximum(z, 0), rc["stops"][theme])
        k = rc["shade"][theme]  # (floor, gain): brightness = floor + gain * shade
        rgb = np.clip(col * (k[0] + k[1] * shade)[..., None], 0, 255).astype(np.uint8)
        rgba = np.dstack([rgb, alpha])
        save_webp(rgba, f"{out_dir}/relief-{theme}.webp", quality=rc["quality"])


def read_shp(name):
    r = shapefile.Reader(f"raw/natural-earth/{name}/{name}", encoding="utf-8")
    fields = [f[0] for f in r.fields[1:]]
    for sr in r.iterShapeRecords():
        yield dict(zip(fields, sr.record)), sr.shape


def rings_of(shape):
    parts = list(shape.parts) + [len(shape.points)]
    return [[[round(x, 3), round(y, 3)] for x, y in shape.points[parts[i]:parts[i + 1]]] for i in range(len(shape.parts))]


def hits(bbox, box):
    return bbox[0] <= box[2] and bbox[2] >= box[0] and bbox[1] <= box[3] and bbox[3] >= box[1]


def signed_area(ring):
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:] + ring[:1])) / 2


def outer_rings(shape):
    """The outer rings of a shapefile polygon (clockwise in x/y); hole rings are left out, because the page draws every ring as a filled shape."""
    return [r for r in rings_of(shape) if len(r) >= 3 and signed_area(r) < 0]


def dissolve(shapes):
    """Merge polygons that share borders (Natural Earth's provinces share exact vertices) into one outline: edges that two polygons share, run in
    opposite directions, cancel; what is left is the outer boundary. Returns the clockwise rings (islands and the mainland); holes are dropped."""
    edges = {}
    for shp in shapes:
        parts = list(shp.parts) + [len(shp.points)]
        for i in range(len(shp.parts)):
            pts = [(round(x, 5), round(y, 5)) for x, y in shp.points[parts[i]:parts[i + 1]]]
            if len(pts) < 3:
                continue
            for a, b in zip(pts, pts[1:]):
                if a == b:
                    continue
                if (b, a) in edges and edges[(b, a)] > 0:
                    edges[(b, a)] -= 1
                else:
                    edges[(a, b)] = edges.get((a, b), 0) + 1
    out_edges = {}
    for (a, b), n in edges.items():
        for _ in range(n):
            out_edges.setdefault(a, []).append(b)
    rings = []
    for start in list(out_edges):
        while out_edges.get(start):
            ring, cur = [start], out_edges[start].pop()
            while cur != start and out_edges.get(cur):
                ring.append(cur)
                cur = out_edges[cur].pop()
            if len(ring) >= 3 and cur == start:
                rings.append([[round(x, 3), round(y, 3)] for x, y in ring])
    return [r for r in rings if signed_area(r) < 0]


def vectors(cfg):
    box = cfg["geoBox"]
    iso3 = cfg["iso3"]
    out = {"states": [], "cities": [], "rivers": [], "lakes": []}
    group_by = cfg.get("stateGroup")  # e.g. Italy: Natural Earth has its 110 provinces; "region" merges them into the 20 regions
    groups = {}
    for d, shp in read_shp("ne_10m_admin_1_states_provinces"):
        if d["adm0_a3"] != iso3 or not d["name"]:
            continue
        if group_by:
            groups.setdefault(d[group_by], []).append(shp)
        else:
            out["states"].append({"name": d["name"], "rings": outer_rings(shp), "postal": d["postal"], "iso": d["iso_3166_2"]})
    for name, shps in groups.items():
        out["states"].append({"name": name, "rings": dissolve(shps), "postal": "", "iso": ""})
    wanted = cfg["riverNames"]  # NE name -> display group
    for fn in ("ne_10m_rivers_lake_centerlines", "ne_10m_rivers_europe"):
        for d, shp in read_shp(fn):
            if d["name"] in wanted and hits(shp.bbox, box):
                parts = list(shp.parts) + [len(shp.points)]
                lines = [[[round(x, 3), round(y, 3)] for x, y in shp.points[parts[i]:parts[i + 1]]] for i in range(len(shp.parts))]
                out["rivers"].append({"ne": d["name"], "group": wanted[d["name"]], "rank": d["scalerank"], "lines": lines})
    for fn in ("ne_10m_lakes", "ne_10m_lakes_europe"):
        for d, shp in read_shp(fn):
            if hits(shp.bbox, box) and (d["name"] in cfg["lakeNames"]):
                out["lakes"].append({"name": d["name"], "rings": rings_of(shp)})
    for d, shp in read_shp("ne_10m_populated_places"):
        lon, lat = d["LONGITUDE"], d["LATITUDE"]
        if box[0] <= lon <= box[2] and box[1] <= lat <= box[3]:
            out["cities"].append({"name": d["NAME_EN"] or d["NAME"], "adm0": d["ADM0_A3"], "capital": int(d["ADM0CAP"]), "pop": int(d["POP_MAX"]), "popMin": int(d["POP_MIN"]), "native": d["NAME"], "cls": d["FEATURECLA"], "lon": round(lon, 4), "lat": round(lat, 4), "rank": d["SCALERANK"]})
    out["cities"].sort(key=lambda c: -c["pop"])
    return out


def main():
    cfg = json.load(open(sys.argv[1]))
    out_dir = cfg["outDir"]
    crs, transform, width, height, px_m = destination(cfg)
    print(f"raster grid {width}x{height}, {px_m / 1000:.3f} km per pixel")
    dcrs, dtr, dw, dh, _ = destination(cfg, cfg["frame"]["densityScale"])  # the density grid is 1 km: a coarser raster is as true and much lighter
    ds = cfg["frame"]["densityScale"]
    dalpha = mask_alpha(cfg["masks"]["density"], dw, dh, ds)
    check_source(cfg, dcrs, dtr, dw, dh, dalpha == 0)
    write_density(density(cfg, dcrs, dtr, dw, dh), cfg, out_dir, dalpha)
    write_relief(elevation(cfg, crs, transform, width, height), px_m, cfg, out_dir, mask_alpha(cfg["masks"]["relief"], width, height, cfg["frame"]["rasterScale"]))
    v = vectors(cfg)
    with open(cfg["vectorsOut"], "w") as f:
        json.dump(v, f, ensure_ascii=False, separators=(",", ":"))
    print(f"vectors: {len(v['states'])} states, {len(v['cities'])} places, {len(v['rivers'])} river parts, {len(v['lakes'])} lakes")


if __name__ == "__main__":
    main()
