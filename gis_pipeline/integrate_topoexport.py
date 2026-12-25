"""
NKUST First Campus — TopoExport Precision Enhancement Pipeline
Integrates two high-value datasets from 高第一1 (East Campus) & 高第一2 (West Campus):
  1. Meta & WRI Global Canopy Height Maps v2 2026 + Overture Maps 2026 individual 3D trees
     (spatially filtered to exclude buildings, highway, courts, track, and eco-pond)
  2. Official Taiwan MOI 20m DTM 2024 (地政司 Taiwan DTM 2024, TWVD2001) 3D contour lines

Outputs lightweight JS bundle: data/tpx_trees_contours.js (~45-70 KB)
Note: 1/1000 Survey DWG buildings are preserved (higher accuracy than Overture 6m defaults).
"""

import json
import math
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BUNDLE_JSON = ROOT / "data" / "nkust_campus_bundle.json"
OUT_JS = ROOT / "data" / "tpx_trees_contours.js"

SOURCES = [
    ("east", Path(r"C:\download\高第一1\topoexport_3D_modeling.dxf"), 96.85, 371.55),
    ("west", Path(r"C:\download\高第一2\topoexport_3D_modeling.dxf"), -666.66, 594.18),
]


def parse_bin_dxf(path: Path):
    raw = path.read_bytes()
    if not raw.startswith(b"AutoCAD Binary DXF\r\n\x1a\x00"):
        raise ValueError(f"Expected AutoCAD Binary DXF: {path}")
    pos = 22
    n = len(raw)
    in_ent = False
    cur_type = None
    cur_layer = ""

    trees = []
    cur_tx = cur_ty = cur_tz = None
    cur_blk = ""

    contours = []
    in_contour_poly = False
    cur_cpts = []
    cur_vx = cur_vy = cur_vz = None

    while pos + 2 <= n:
        code = struct.unpack_from("<H", raw, pos)[0]
        pos += 2
        if (
            (0 <= code <= 9)
            or (100 <= code <= 105)
            or (300 <= code <= 309)
            or (320 <= code <= 369)
            or (390 <= code <= 399)
            or (410 <= code <= 419)
            or (430 <= code <= 439)
            or (470 <= code <= 479)
            or (480 <= code <= 481)
            or code in (999, 1000, 1001, 1002, 1003, 1004, 1005)
        ):
            end = raw.index(b"\x00", pos)
            val = raw[pos:end].decode("utf-8", errors="ignore")
            pos = end + 1
        elif (
            (10 <= code <= 59)
            or (110 <= code <= 149)
            or (210 <= code <= 239)
            or (460 <= code <= 469)
            or (1010 <= code <= 1059)
        ):
            val = struct.unpack_from("<d", raw, pos)[0]
            pos += 8
        elif (
            (60 <= code <= 79)
            or (170 <= code <= 179)
            or (270 <= code <= 289)
            or (370 <= code <= 389)
            or (400 <= code <= 409)
            or code == 1070
        ):
            val = struct.unpack_from("<h", raw, pos)[0]
            pos += 2
        elif (90 <= code <= 99) or (420 <= code <= 429) or (440 <= code <= 459) or code == 1071:
            val = struct.unpack_from("<i", raw, pos)[0]
            pos += 4
        elif 290 <= code <= 299:
            val = raw[pos]
            pos += 1
        elif 160 <= code <= 169:
            val = struct.unpack_from("<q", raw, pos)[0]
            pos += 8
        elif 310 <= code <= 319:
            ln = raw[pos]
            pos += 1 + ln
            val = None
        else:
            end = raw.index(b"\x00", pos)
            val = raw[pos:end].decode("utf-8", errors="ignore")
            pos = end + 1

        if code == 2 and val == "ENTITIES":
            in_ent = True
            continue
        if in_ent and code == 0 and val == "ENDSEC":
            break
        if not in_ent:
            continue

        if code == 0:
            # Flush previous entity
            if cur_type == "INSERT" and cur_layer == "TPX_VEGETATION_TREES_INDIVIDUAL" and cur_tx is not None:
                cls = 2
                parts = cur_blk.rsplit("_", 1)
                if len(parts) == 2 and parts[1].isdigit():
                    cls = max(1, min(4, int(parts[1])))
                trees.append((cur_tx, cur_ty, cur_tz or 15.0, cls))
            elif cur_type == "VERTEX" and in_contour_poly and cur_vx is not None:
                cur_cpts.append((cur_vx, cur_vy, cur_vz or 15.0))
            elif cur_type == "SEQEND" and in_contour_poly:
                if len(cur_cpts) >= 2:
                    contours.append(cur_cpts)
                in_contour_poly = False
                cur_cpts = []

            cur_type = val
            cur_layer = ""
            cur_tx = cur_ty = cur_tz = None
            cur_blk = ""
            cur_vx = cur_vy = cur_vz = None
        elif code == 8:
            cur_layer = val
            if cur_type == "POLYLINE" and val == "TPX_TERRAIN_CONTOUR_LINES":
                in_contour_poly = True
                cur_cpts = []
        elif cur_type == "INSERT" and cur_layer == "TPX_VEGETATION_TREES_INDIVIDUAL":
            if code == 2:
                cur_blk = val
            elif code == 10:
                cur_tx = val
            elif code == 20:
                cur_ty = val
            elif code == 30:
                cur_tz = val
        elif cur_type == "VERTEX" and in_contour_poly:
            if code == 10:
                cur_vx = val
            elif code == 20:
                cur_vy = val
            elif code == 30:
                cur_vz = val

    return trees, contours


def point_in_poly(px, pz, poly):
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, zi = poly[i]
        xj, zj = poly[j]
        if ((zi > pz) != (zj > pz)) and (px < (xj - xi) * (pz - zi) / ((zj - zi) or 1e-9) + xi):
            inside = not inside
        j = i
    return inside


def main():
    bundle = json.loads(BUNDLE_JSON.read_text(encoding="utf-8"))
    bldg_boxes = []
    for b in bundle.get("buildings", []):
        poly = b.get("polygon") or []
        if len(poly) < 3:
            continue
        xs = [p[0] for p in poly]
        zs = [p[1] for p in poly]
        bldg_boxes.append((min(xs) - 2.5, max(xs) + 2.5, min(zs) - 2.5, max(zs) + 2.5, poly))

    def is_blocked(x, z):
        # Campus bounds
        if not (-760 <= x <= 1020 and -415 <= z <= 500):
            return True
        # National Highway No. 1 corridor (~26m half-width)
        hwy_x = 205.5 + (z - 95.0) * 0.2768
        if abs(x - hwy_x) < 26.0:
            return True
        # West Campus 400m athletic track + infield
        if -338 <= x <= -218 and 118 <= z <= 292:
            return True
        # West Campus outdoor tennis/volleyball/basketball courts
        if -188 <= x <= -132 and 115 <= z <= 298:
            return True
        # Archery range
        if 12 <= x <= 62 and -166 <= z <= -124:
            return True
        # Softball field & west courts
        if -600 <= x <= -355 and 120 <= z <= 275:
            return True
        # Eco-pond 鴴池
        if math.hypot(x - (-7.15), z - 239.02) < 56.0:
            return True
        # Parking lots
        for pk in bundle.get("parkings", []):
            cx, cz = pk.get("centroid", [9999, 9999])
            if math.hypot(x - cx, z - cz) < 22.0:
                return True
        # Any 3D building footprint (+2.5m buffer)
        for minx, maxx, minz, maxz, poly in bldg_boxes:
            if minx <= x <= maxx and minz <= z <= maxz:
                if point_in_poly(x, z, poly) or point_in_poly(x + 2.0, z, poly) or point_in_poly(x - 2.0, z, poly) or point_in_poly(x, z + 2.0, poly) or point_in_poly(x, z - 2.0, poly):
                    return True
        return False

    # Spatial grid deduplication (12m cells -> ~2,600 natural, non-overlapping trees, ~55 KB)
    cell_sz = 12.0
    occupied = set()
    final_trees = []
    final_contours = []

    for tag, path, ox, oz in SOURCES:
        if not path.exists():
            continue
        trees, contours = parse_bin_dxf(path)
        print(f"[TopoExport {tag}] Raw trees={len(trees)}, raw contours={len(contours)}")

        for tx, ty, tz, cls in trees:
            lx = tx + ox
            lz = oz - ty
            if is_blocked(lx, lz):
                continue
            key = (int(math.floor(lx / cell_sz)), int(math.floor(lz / cell_sz)))
            if key in occupied:
                continue
            occupied.add(key)
            final_trees.append([round(lx, 1), round(lz, 1), int(cls)])

        for cpts in contours:
            pts_out = []
            z_elev = round(cpts[0][2], 1)
            for vx, vy, vz in cpts:
                lx = vx + ox
                lz = oz - vy
                if not (-820 <= lx <= 1160 and -425 <= lz <= 520):
                    continue
                if not pts_out or math.hypot(lx - pts_out[-1][0], lz - pts_out[-1][1]) >= 8.0:
                    pts_out.append([round(lx, 1), round(lz, 1)])
            if len(pts_out) >= 2:
                final_contours.append({"z": z_elev, "pts": pts_out})

    payload = {
        "source": "TopoExport (Meta/WRI Global Canopy Height v2 2026 + MOI Taiwan DTM 2024 20m)",
        "trees": final_trees,
        "contours": final_contours,
    }
    js_str = f"window.NKUST_TPX_DATA = {json.dumps(payload, ensure_ascii=False, separators=(',', ':'))};\n"
    OUT_JS.write_text(js_str, encoding="utf-8")
    print(
        f"[TopoExport Done] Saved {OUT_JS.name} ({len(js_str)/1024:.1f} KB): "
        f"{len(final_trees)} filtered 3D trees, {len(final_contours)} MOI 2024 DTM contours"
    )


if __name__ == "__main__":
    main()
