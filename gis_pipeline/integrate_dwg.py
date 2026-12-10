"""
NKUST First Campus — Survey-Grade 1/1000 DWG Integration Pipeline
Upgrades 3D campus buildings from coarse OSM polygons to survey-grade TWD97 TM2 (EPSG:3826)
DWG polygons (layers 93110 RC buildings + 93130 steel/canopy structures) with exact real
surveyed floor counts from 93110_T (e.g. 2R, 4R, 5R, 6R, 8R, 10R).

Outputs updated:
  - data/nkust_campus_bundle.json
  - data/nkust_campus_bundle.js
"""

import json
import math
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
DWG_JSON = DATA_DIR / "dwg_parsed.json"
BUNDLE_JSON = DATA_DIR / "nkust_campus_bundle.json"
BUNDLE_JS = DATA_DIR / "nkust_campus_bundle.js"

ORIGIN_LAT = 22.7556
ORIGIN_LON = 120.3316
M_LAT = 110742.0
M_LON = 111320.0 * math.cos(math.radians(ORIGIN_LAT))


def twd97_to_wgs84(x: float, y: float):
    a = 6378137.0
    b = 6356752.314245
    lon0 = math.radians(121.0)
    k0 = 0.9999
    dx = 250000.0
    e = math.sqrt(1.0 - (b * b) / (a * a))
    e2 = e * e
    x -= dx
    M = y / k0
    mu = M / (a * (1.0 - e2 / 4.0 - 3 * e2**2 / 64.0 - 5 * e2**3 / 256.0))
    e1 = (1.0 - math.sqrt(1.0 - e2)) / (1.0 + math.sqrt(1.0 - e2))
    J1 = 3 * e1 / 2 - 27 * e1**3 / 32
    J2 = 21 * e1**2 / 16 - 55 * e1**4 / 32
    J3 = 151 * e1**3 / 96
    J4 = 1097 * e1**4 / 512
    fp = mu + J1 * math.sin(2 * mu) + J2 * math.sin(4 * mu) + J3 * math.sin(6 * mu) + J4 * math.sin(8 * mu)
    ep2 = e2 / (1.0 - e2)
    C1 = ep2 * math.cos(fp) ** 2
    T1 = math.tan(fp) ** 2
    R1 = a * (1.0 - e2) / ((1.0 - e2 * math.sin(fp) ** 2) ** 1.5)
    N1 = a / math.sqrt(1.0 - e2 * math.sin(fp) ** 2)
    D = x / (N1 * k0)
    Q1 = N1 * math.tan(fp) / R1
    Q2 = D**2 / 2.0
    Q3 = (5 + 3 * T1 + 10 * C1 - 4 * C1**2 - 9 * ep2) * D**4 / 24.0
    Q4 = (61 + 90 * T1 + 298 * C1 + 45 * T1**2 - 3 * C1**2 - 252 * ep2) * D**6 / 720.0
    lat = fp - Q1 * (Q2 - Q3 + Q4)
    Q5 = D
    Q6 = (1 + 2 * T1 + C1) * D**3 / 6.0
    Q7 = (5 - 2 * C1 + 28 * T1 - 3 * C1**2 + 8 * ep2 + 24 * T1**2) * D**5 / 120.0
    lon = lon0 + (Q5 - Q6 + Q7) / math.cos(fp)
    return math.degrees(lon), math.degrees(lat)


def twd97_to_local(x: float, y: float):
    lon, lat = twd97_to_wgs84(x, y)
    lx = (lon - ORIGIN_LON) * M_LON
    lz = -(lat - ORIGIN_LAT) * M_LAT
    return round(lx, 2), round(lz, 2), round(lat, 6), round(lon, 6)


def poly_area(pts) -> float:
    n = len(pts)
    if n < 3:
        return 0.0
    s = 0.0
    for i in range(n):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % n]
        s += x1 * y2 - x2 * y1
    return abs(s) * 0.5


def point_in_poly(px: float, pz: float, pts) -> bool:
    inside = False
    n = len(pts)
    j = n - 1
    for i in range(n):
        xi, zi = pts[i]
        xj, zj = pts[j]
        if ((zi > pz) != (zj > pz)) and (px < (xj - xi) * (pz - zi) / ((zj - zi) or 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def parse_floor_text(txt: str):
    m = re.match(r"^\s*(\d+)\s*([A-Za-z]*)", txt.strip())
    if not m:
        return None
    floors = int(m.group(1))
    mat = m.group(2).upper() or "R"
    return floors, mat


def main():
    dwg = json.loads(DWG_JSON.read_text(encoding="utf-8"))
    bundle = json.loads(BUNDLE_JSON.read_text(encoding="utf-8"))
    ents = dwg["entities"]

    # Keep existing OSM campus building catalog for semantic matching (names, codes, descriptions, styles)
    osm_campus = [b for b in bundle["buildings"] if b.get("is_campus")]
    # Keep admin building OSM footprint untouched so its exact photo front facade stays pixel-aligned,
    # or match DWG admin building too. Actually let's check DWG admin building vs OSM admin building!

    # 1. Collect floor-count labels from 93110_T
    floor_labels = []
    for e in ents:
        if e.get("type") == "TEXT" and e.get("layer") == "93110_T":
            sp = e.get("startPoint") or e.get("endPoint")
            if not sp:
                continue
            parsed = parse_floor_text(e.get("text", ""))
            if not parsed:
                continue
            lx, lz, _, _ = twd97_to_local(sp["x"], sp["y"])
            floor_labels.append({"x": lx, "z": lz, "floors": parsed[0], "mat": parsed[1], "raw": e.get("text", "").strip()})

    print(f"[DWG] Loaded {len(floor_labels)} floor-count labels from 93110_T.")

    # 2. Extract survey-grade 93110 (RC buildings) and 93130 (metal/canopy/auxiliary structures)
    dwg_buildings = []
    matched_campus_names = set()

    for idx, e in enumerate(ents):
        if e.get("type") != "LWPOLYLINE":
            continue
        lyr = e.get("layer", "")
        if lyr not in ("93110", "93130"):
            continue
        verts = e.get("vertices") or []
        if len(verts) < 3:
            continue

        # Only extrude genuinely CLOSED building polygons (flag & 512 in LibreDWG, or start/end gap < 1.0m)
        # Skipping open polylines prevents bridging across green courtyards/trees!
        is_closed = bool(e.get("flag", 0) & 512) or (
            math.hypot(verts[0]["x"] - verts[-1]["x"], verts[0]["y"] - verts[-1]["y"]) < 1.0
        )
        if not is_closed:
            continue

        pts = []
        lats, lons = [], []
        for v in verts:
            lx, lz, lat, lon = twd97_to_local(v["x"], v["y"])
            if not pts or math.hypot(lx - pts[-1][0], lz - pts[-1][1]) > 0.15:
                pts.append([lx, lz])
                lats.append(lat)
                lons.append(lon)
        if len(pts) < 3:
            continue
        area = poly_area(pts)
        if area < 18.0:
            continue

        cx = round(sum(p[0] for p in pts) / len(pts), 2)
        cz = round(sum(p[1] for p in pts) / len(pts), 2)
        clat = round(sum(lats) / len(lats), 6)
        clon = round(sum(lons) / len(lons), 6)

        # Match floor count from 93110_T
        floors = None
        raw_fl = ""
        if lyr == "93110":
            inside_lbls = [fl for fl in floor_labels if point_in_poly(fl["x"], fl["z"], pts)]
            if inside_lbls:
                best = max(inside_lbls, key=lambda f: f["floors"])
                floors = best["floors"]
                raw_fl = best["raw"]
            else:
                # Nearest label within 10m
                near = [fl for fl in floor_labels if math.hypot(fl["x"] - cx, fl["z"] - cz) < 10.0]
                if near:
                    best = min(near, key=lambda f: math.hypot(f["x"] - cx, f["z"] - cz))
                    floors = best["floors"]
                    raw_fl = best["raw"]

        # Spatially match to official NKUST campus building metadata
        matched_osm = None
        for ob in osm_campus:
            if point_in_poly(cx, cz, ob["polygon"]):
                matched_osm = ob
                break
        if matched_osm is None:
            # Check within 22m of an OSM campus building centroid or vertex
            best_d = 26.0
            for ob in osm_campus:
                d = math.hypot(cx - ob["centroid"][0], cz - ob["centroid"][1])
                if d < best_d:
                    best_d = d
                    matched_osm = ob

        # Determine if inside campus active zone
        in_east_campus = (220 <= cx <= 985 and -395 <= cz <= 285)
        in_west_campus = (-430 <= cx <= 95 and -160 <= cz <= 415)
        is_campus = matched_osm is not None or in_east_campus or in_west_campus

        if lyr == "93130":
            height = round(7.5 if area > 400 else 4.2, 2)
            floor_str = "鋼構棚架／實作設施 (DWG 93130)"
        else:
            if floors is not None:
                height = round(max(4.0, floors * 3.8), 2)
                floor_str = f"地上 {floors} 層 ({raw_fl}・DWG 實測)"
            elif matched_osm:
                height = matched_osm["height"]
                floor_str = matched_osm["floors"]
            else:
                height = 11.4
                floor_str = "地上 3 層 (DWG 93110)"

        # Close polygon cleanly
        closed_pts = pts + [pts[0]]

        if matched_osm:
            matched_campus_names.add(matched_osm["name"])
            # For 行政大樓, keep OSM polygon for the main body so its exact photo facade aligns,
            # and skip duplicate DWG overlap on 行政大樓 main block
            if matched_osm["name"] == "行政大樓" and area > 800:
                continue
            dwg_buildings.append({
                "osm_id": int(f"93{idx:04d}"),
                "dwg_layer": lyr,
                "dwg_floors": raw_fl,
                "name": matched_osm["name"],
                "code": matched_osm["code"],
                "en": matched_osm["en"],
                "zone": matched_osm["zone"],
                "zone_label": matched_osm["zone_label"],
                "category": matched_osm.get("category", "academic"),
                "floors": floor_str,
                "height": height,
                "color": matched_osm["color"],
                "roof_color": matched_osm["roof_color"],
                "fixed_wall_color": matched_osm.get("fixed_wall_color", False),
                "brick_wall": matched_osm.get("brick_wall", False),
                "centroid": [cx, cz],
                "lat": clat,
                "lon": clon,
                "polygon": closed_pts,
                "desc": f"{matched_osm['desc']}（已套用 1/1000 DWG 實測輪廓與樓層高程，面積約 {int(area)} m²）",
                "is_campus": True,
                "from_dwg": True,
            })
        else:
            zone = "east" if cx >= 180 else ("west" if is_campus else "context")
            dwg_buildings.append({
                "osm_id": int(f"93{idx:04d}"),
                "dwg_layer": lyr,
                "dwg_floors": raw_fl,
                "name": f"{'校內附屬設施' if is_campus else '周邊實測建物'} ({raw_fl or lyr})",
                "code": "設施" if is_campus else "周邊",
                "en": "Campus Auxiliary Structure (DWG)" if is_campus else "Surrounding Building (DWG 1/1000)",
                "zone": zone,
                "zone_label": "東校區・教學研究區" if zone == "east" else ("西校區・運動休憩區" if zone == "west" else "周邊生活圈（DWG 1/1000）"),
                "category": "facility" if is_campus else "context",
                "floors": floor_str,
                "height": height,
                "color": "#94a3b8" if lyr == "93130" else "#cbd5e1",
                "roof_color": "#475569",
                "fixed_wall_color": False,
                "brick_wall": False,
                "centroid": [cx, cz],
                "lat": clat,
                "lon": clon,
                "polygon": closed_pts,
                "desc": f"來自高雄科大第一校區 1/1000 實測 DWG 圖資（圖層 {lyr}，面積約 {int(area)} m²）。",
                "is_campus": is_campus,
                "from_dwg": True,
            })

    # Re-add 行政大樓 (for exact front facade photo) and any OSM campus building not covered by DWG
    for ob in osm_campus:
        if ob["name"] == "行政大樓" or ob["name"] not in matched_campus_names:
            dwg_buildings.append(ob)

    # 3. Extract precision DWG CAD vector linework (roads/curbs/walls: layers 97921, 93230a, 93250a)
    dwg_lines = []
    for e in ents:
        if e.get("type") != "LWPOLYLINE":
            continue
        lyr = e.get("layer", "")
        if lyr not in ("97921", "93230a", "93250a"):
            continue
        verts = e.get("vertices") or []
        if len(verts) < 2:
            continue
        pts = []
        for v in verts:
            lx, lz, _, _ = twd97_to_local(v["x"], v["y"])
            if not pts or math.hypot(lx - pts[-1][0], lz - pts[-1][1]) > 1.2:
                pts.append([lx, lz])
        if len(pts) >= 2:
            dwg_lines.append({"layer": lyr, "points": pts})

    bundle["buildings"] = dwg_buildings
    bundle["dwg_lines"] = dwg_lines
    bundle["meta"]["sources"] = [
        "NKUST First Campus 1/1000 Survey DWG (TWD97 TM2 EPSG:3826)",
        "Google Satellite Orthophoto (BlenderGIS TMS)",
        "OpenStreetMap Overpass API (ODbL)",
        "Open-Meteo Copernicus/SRTM DEM",
    ]

    json_str = json.dumps(bundle, ensure_ascii=False)
    BUNDLE_JSON.write_text(json_str, encoding="utf-8")
    BUNDLE_JS.write_text(f"window.NKUST_CAMPUS_DATA = {json_str};\n", encoding="utf-8")

    rc_cnt = sum(1 for b in dwg_buildings if b.get("dwg_layer") == "93110")
    st_cnt = sum(1 for b in dwg_buildings if b.get("dwg_layer") == "93130")
    print(
        f"[DWG Integration Done] Saved nkust_campus_bundle.js ({len(json_str) / 1024:.1f} KB)\n"
        f"  Total 3D Buildings : {len(dwg_buildings)} (DWG 93110 RC={rc_cnt}, DWG 93130 Steel={st_cnt})\n"
        f"  Matched Named Campus Buildings: {len(matched_campus_names)}\n"
        f"  DWG Precision CAD Linework    : {len(dwg_lines)} polylines"
    )


if __name__ == "__main__":
    main()
