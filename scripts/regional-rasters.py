#!/usr/bin/env python3
"""Regional Population and Terrain rasters (the thematic views of the regional maps).

Run by scripts/build-maps.mjs --rasters (do not run it by hand). Same Python environment as the country detail pages
(see the README, "Country detail pages"): rasterio, numpy, Pillow and pyshp.

    python -I scripts/regional-rasters.py <config.json>

Outputs, next to the region's page (maps/<id>/; an inset's files carry its prefix, e.g. hawaii-population-light.webp):
  population-light.webp, population-dark.webp   people per km2 of land, 8 classes (the site's density palette), lossless
  terrain-light.webp,    terrain-dark.webp      shaded relief with elevation tints
and, for a whole page, map-data/regional-thematic/<id>.json: the big cities (Natural Earth populated places) inside the frame, for the page's city dots.
Places WorldPop has no estimate for (Greenland, Kiribati...) are left transparent on the population raster: the page draws its "no data" pattern there.

All rasters are in the page's own projection (Lambert azimuthal equal-area, so a pixel is the same area everywhere) and carry the merged land
outline as anti-aliased alpha: sea is transparent, so the page needs no clip-path and the sea costs almost nothing to download.

Sources (raw/, git-ignored; see the README for licences):
  WorldPop R2024A global 1 km constrained population mosaic (CC BY 4.0), NOAA ETOPO 2022 global 60 arc-second surface file, Natural Earth populated places.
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
from rasterio.warp import Resampling, reproject

R_EARTH = 6371000.0  # the page's projection is on a sphere of this radius
SS = 3  # supersampling of the land mask (anti-aliased coastline)
MAX_PLAUSIBLE_DENSITY = 150000.0  # people per km2 in one source cell; real cells reach about 120,000 (Cairo, Hong Kong, Macao), while Thailand's R2024A cells reach 408,000
MAX_SPIKES = 20  # a frame may hold a few stray cells above that (the mosaic has one of 524,887 at Hyderabad, Pakistan; Karachi 2, Lagos 3, Manila 1: at most 10 in any frame) but not a cluster (Thailand: 44, 42 of them around Bangkok)
MIN_LAND_SHARE = 0.12  # a pixel with less land than this is treated as if it had this much (an atoll pixel: its people live on a few km2 of it)


def hex_rgb(h):
    return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], dtype=np.float32)


def destination(cfg):
    f = cfg["frame"]
    rs = f["rasterScale"]
    px_m = R_EARTH / (f["scale"] * rs)
    crs = CRS.from_proj4(f"+proj=laea +lat_0={f['lat0']} +lon_0={f['lon0']} +x_0=0 +y_0=0 +R={R_EARTH} +units=m +no_defs")
    width, height = int(round(f["width"] * rs)), int(round(f["height"] * rs))
    transform = Affine(px_m, 0, f["minX"] * R_EARTH, 0, -px_m, f["maxY"] * R_EARTH)
    return crs, transform, width, height, px_m


def mask(polys, width, height, scale):
    """polys: [[ring, ...], ...] in the page's SVG units (outer rings only). Returns the covered share of each pixel, 0..1 (anti-aliased)."""
    img = Image.new("L", (width * SS, height * SS), 0)
    dr = ImageDraw.Draw(img)
    k = scale * SS
    for rings in polys:
        if len(rings[0]) >= 3:
            dr.polygon([(x * k, y * k) for x, y in rings[0]], fill=255)
    return np.asarray(img.resize((width, height), Image.BOX), dtype=np.float32) / 255.0


def box_mask(boxes, crs, transform, width, height):
    """Pixels whose centre lies in one of the lon/lat boxes [west, south, east, north] (used for a few specks too small for a country outline)."""
    out = np.zeros((height, width), dtype=bool)
    if not boxes:
        return out
    from rasterio.warp import transform as warp_transform
    cols, rows = np.meshgrid(np.arange(width) + 0.5, np.arange(height) + 0.5)
    xs, ys = transform * (cols, rows)
    lon, lat = warp_transform(crs, "EPSG:4326", xs.ravel().tolist(), ys.ravel().tolist())
    lon = np.array(lon).reshape(height, width)
    lat = np.array(lat).reshape(height, width)
    for w, s, e, n in boxes:
        out |= (lon >= w) & (lon <= e) & (lat >= s) & (lat <= n)
    return out


def population(cfg, crs, transform, width, height, px_m):
    """People per km2 of land on the page's grid. GDAL adds up WorldPop's counts that fall in each pixel (the grid is equal-area, so a pixel's area is
    known exactly); the caller divides by the pixel's land area."""
    out = np.full((height, width), -1, dtype=np.float32)
    with rasterio.open(cfg["sources"]["population"]) as src:
        reproject(rasterio.band(src, 1), out, dst_transform=transform, dst_crs=crs, src_nodata=src.nodata, dst_nodata=-1,
                  resampling=Resampling.sum, init_dest_nodata=True, warp_mem_limit=1024)
    return np.where(out < 0, 0, out)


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
        sys.exit(f"{cfg['id']}: {int(live.sum())} WorldPop cells (more than a few stray ones) hold more than {MAX_PLAUSIBLE_DENSITY:,.0f} people per km2 (e.g. {a[tuple(bad[k])]:,.0f} at {lo[k]:.2f}E {la[k]:.2f}N): "
                 "the estimate is not usable for the country it lies in. Add that country to NODATA_UNUSABLE in scripts/regional-thematic.mjs so it is drawn as no data.")


def elevation(cfg, crs, transform, width, height, px_m):
    out = np.zeros((height, width), dtype=np.float32)
    with rasterio.open(cfg["sources"]["elevation"]) as src:
        # 1 pixel of the page is 2.5 or more source cells: average (so no cell is skipped), otherwise bilinear
        coarse = px_m / (src.res[0] * 111320.0) > 1.6
        reproject(rasterio.band(src, 1), out, dst_transform=transform, dst_crs=crs, resampling=Resampling.average if coarse else Resampling.bilinear, warp_mem_limit=1024)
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
    return np.clip(np.sin(alt) * np.cos(slope) + np.cos(alt) * np.sin(slope) * np.cos(az - aspect), 0, 1)


def ramp(z, stops):
    xs = np.array([s[0] for s in stops], dtype=np.float32)
    cols = np.array([hex_rgb(s[1]) for s in stops], dtype=np.float32)
    return np.stack([np.interp(z, xs, cols[:, k]) for k in range(3)], axis=-1)


def save_webp(arr, path, lossless=False, quality=80):
    Image.fromarray(arr).save(path, "WEBP", lossless=lossless, quality=quality, method=6)


def laea(lon, lat, lon0, lat0):
    """Lambert azimuthal equal-area on the unit sphere (the same formula as scripts/build-maps.mjs)."""
    l, p, l0, p0 = math.radians(lon), math.radians(lat), math.radians(lon0), math.radians(lat0)
    den = 1 + math.sin(p0) * math.sin(p) + math.cos(p0) * math.cos(p) * math.cos(l - l0)
    if den < 1e-9:
        return None
    k = math.sqrt(2 / den)
    return k * math.cos(p) * math.sin(l - l0), k * (math.cos(p0) * math.sin(p) - math.sin(p0) * math.cos(p) * math.cos(l - l0))


def read_places(f):
    """Places of 300,000 people or more (Natural Earth, metropolitan population) whose position falls inside the page's frame."""
    r = shapefile.Reader("raw/natural-earth/ne_10m_populated_places/ne_10m_populated_places", encoding="utf-8")
    fields = [x[0] for x in r.fields[1:]]
    out = []
    for sr in r.iterShapeRecords():
        d = dict(zip(fields, sr.record))
        if int(d["POP_MAX"]) < 300000:
            continue
        xy = laea(d["LONGITUDE"], d["LATITUDE"], f["lon0"], f["lat0"])
        if not xy:
            continue
        X, Y = (xy[0] - f["minX"]) * f["scale"], (f["maxY"] - xy[1]) * f["scale"]
        if -10 <= X <= f["width"] + 10 and -10 <= Y <= f["height"] + 10:
            out.append({"name": d["NAME_EN"] or d["NAME"], "adm0": d["ADM0_A3"], "capital": int(d["ADM0CAP"]), "pop": int(d["POP_MAX"]), "popMin": int(d["POP_MIN"]), "popOther": int(d["POP_OTHER"] or 0), "native": d["NAME"], "ascii": d["NAMEASCII"], "lon": round(d["LONGITUDE"], 4), "lat": round(d["LATITUDE"], 4)})
    out.sort(key=lambda c: -c["pop"])
    return out


def main():
    cfg = json.load(open(sys.argv[1]))
    out_dir = cfg["outDir"]
    crs, transform, width, height, px_m = destination(cfg)
    rs = cfg["frame"]["rasterScale"]
    print(f"{cfg['id']}: raster grid {width}x{height}, {px_m / 1000:.2f} km per pixel, relief exaggeration {cfg['relief']['exaggeration'] or round(min(30.0, max(5.0, 3.1 * px_m / 1000.0)), 1)}")
    land = mask(cfg["masks"]["land"], width, height, rs)  # the merged outline of every country and disputed area on the page
    alpha = np.round(land * 255).astype(np.uint8)

    # ---- population: people per km2 of land, in the site's 8 classes; "no data" where WorldPop has no estimate for the place ----
    d = cfg["density"]
    people = population(cfg, crs, transform, width, height, px_m)
    dens = people / ((px_m / 1000.0) ** 2 * np.maximum(land, MIN_LAND_SHARE))
    idx = np.searchsorted(np.array(d["limits"], dtype=np.float32), dens, side="right")
    nd = mask(cfg["masks"]["noData"], width, height, rs) > 0.02 if cfg["masks"]["noData"] else np.zeros((height, width), dtype=bool)
    nd &= land > 0
    check_source(cfg, crs, transform, width, height, nd | (land <= 0))
    for theme in ("light", "dark"):
        pal = np.array([hex_rgb(h) for h in d["palette"][theme]], dtype=np.uint8)
        rgba = np.zeros((height, width, 4), dtype=np.uint8)
        rgba[..., :3] = pal[idx]
        rgba[..., 3] = np.where(nd, 0, alpha)  # no data: transparent; the page's pattern shows there
        save_webp(rgba, f"{out_dir}/{cfg['prefix']}population-{theme}.webp", lossless=True)

    # ---- terrain: shaded relief with elevation tints ----
    rc = cfg["relief"]
    z = elevation(cfg, crs, transform, width, height, px_m)
    exaggeration = rc["exaggeration"] or min(30.0, max(5.0, 3.1 * px_m / 1000.0))  # about the same look at every scale
    shade = hillshade(z, px_m, exaggeration)
    for theme in ("light", "dark"):
        col = ramp(np.maximum(z, 0), rc["stops"][theme])
        k = rc["shade"][theme]
        rgb = np.clip(col * (k[0] + k[1] * shade)[..., None], 0, 255).astype(np.uint8)
        save_webp(np.dstack([rgb, alpha]), f"{out_dir}/{cfg['prefix']}terrain-{theme}.webp", quality=rc["quality"])

    if cfg.get("vectorsOut"):
        places = read_places(cfg["frame"])
        with open(cfg["vectorsOut"], "w") as f:
            json.dump({"cities": places}, f, ensure_ascii=False, separators=(",", ":"))
        print(f"places of 300,000 or more in the frame: {len(places)}")
    share_nd = float(nd.sum()) / max(1, int((land > 0).sum()))
    print(f"no-data share of land pixels: {share_nd:.3f}; people counted in the frame: {float(people[land > 0].sum()):,.0f}")


if __name__ == "__main__":
    main()
