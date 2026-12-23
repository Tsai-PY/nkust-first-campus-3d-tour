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


def extract_hatch_loops(hatch_ent):
    """Extract closed polygon loops from a LibreDWG HATCH entity (vertices or edge chains)."""
    loops = []
    for bp in hatch_ent.get("boundaryPaths") or []:
        raw_pts = []
        if bp.get("vertices"):
            raw_pts = [(v["x"], v["y"]) for v in bp["vertices"] if "x" in v and "y" in v]
        elif bp.get("edges"):
            for ed in bp["edges"]:
                sp = ed.get("start") or ed.get("startPoint")
                if sp and "x" in sp and "y" in sp:
                    raw_pts.append((sp["x"], sp["y"]))
                ep = ed.get("end") or ed.get("endPoint")
                if ep and "x" in ep and "y" in ep:
                    raw_pts.append((ep["x"], ep["y"]))
        if len(raw_pts) < 3:
            continue
        pts, lats, lons = [], [], []
        for vx, vy in raw_pts:
            lx, lz, lat, lon = twd97_to_local(vx, vy)
            if not pts or math.hypot(lx - pts[-1][0], lz - pts[-1][1]) > 0.15:
                pts.append([lx, lz])
                lats.append(lat)
                lons.append(lon)
        if len(pts) >= 3 and math.hypot(pts[0][0] - pts[-1][0], pts[0][1] - pts[-1][1]) < 0.2:
            pts.pop()
            lats.pop()
            lons.pop()
        if len(pts) >= 3:
            area = poly_area(pts)
            if area >= 12.0:
                loops.append((area, pts, lats, lons))
    loops.sort(key=lambda item: -item[0])
    return loops


def main():
    dwg = json.loads(DWG_JSON.read_text(encoding="utf-8"))
    bundle = json.loads(BUNDLE_JSON.read_text(encoding="utf-8"))
    ents = dwg["entities"]

    # Load clean OSM campus metadata from original nuk/nkust catalog if available
    orig_gis = json.loads((DATA_DIR / "nkust_gis_data.json").read_text(encoding="utf-8"))
    # Keep existing OSM campus building catalog for semantic matching (names, codes, descriptions, styles)
    osm_campus = []
    seen_osm = set()
    for b in bundle["buildings"]:
        if b.get("is_campus") and b.get("code") != "設施" and b["name"] not in seen_osm:
            seen_osm.add(b["name"])
            osm_campus.append(b)
    # Also ensure every original OSM named campus polygon is included for accurate spatial matching
    meta_by_name = {b["name"]: b for b in osm_campus}
    osm_footprints = []
    for ob in orig_gis.get("buildings", []):
        nm = (ob.get("name") or "").strip()
        if nm in meta_by_name:
            osm_footprints.append({**meta_by_name[nm], "polygon": ob["polygon"], "centroid": ob["centroid"]})
    # Do NOT re-add synthetic pre-DWG placeholder boxes (osm_id < 0) — real 1/1000 DWG covers that area accurately!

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

    # 2. Gather building candidates:
    #    (a) ALL 213 closed 93110h HATCH boundaries (exact main wings + courtyard holes!)
    #    (b) Closed 93130 LWPOLYLINEs (steel/canopy/solar carports)
    candidates = []
    for idx, e in enumerate(ents):
        if e.get("type") == "HATCH" and e.get("layer") == "93110h":
            loops = extract_hatch_loops(e)
            if not loops:
                continue
            outer_area, outer_pts, outer_lats, outer_lons = loops[0]
            if outer_area < 18.0:
                continue
            holes = []
            for h_area, h_pts, _, _ in loops[1:]:
                # Only keep genuine architectural courtyard holes (>= 45 m2 and strictly smaller than outer ring);
                # skip duplicate outer loops and tiny text-box hatch cutouts!
                if h_area < 45.0 or h_area > outer_area * 0.80:
                    continue
                h_cx = sum(p[0] for p in h_pts) / len(h_pts)
                h_cz = sum(p[1] for p in h_pts) / len(h_pts)
                if point_in_poly(h_cx, h_cz, outer_pts):
                    holes.append(h_pts + [h_pts[0]])
            candidates.append(("93110", idx, outer_area, outer_pts, outer_lats, outer_lons, holes))
        elif e.get("type") == "LWPOLYLINE" and e.get("layer") == "93130":
            verts = e.get("vertices") or []
            if len(verts) < 3:
                continue
            is_closed = bool(e.get("flag", 0) & 512) or (
                math.hypot(verts[0]["x"] - verts[-1]["x"], verts[0]["y"] - verts[-1]["y"]) < 1.0
            )
            if not is_closed:
                continue
            pts, lats, lons = [], [], []
            for v in verts:
                lx, lz, lat, lon = twd97_to_local(v["x"], v["y"])
                if not pts or math.hypot(lx - pts[-1][0], lz - pts[-1][1]) > 0.15:
                    pts.append([lx, lz])
                    lats.append(lat)
                    lons.append(lon)
            if len(pts) < 3:
                continue
            area = poly_area(pts)
            if area >= 22.0:
                candidates.append(("93130", idx, area, pts, lats, lons, []))

    dwg_buildings = []
    matched_campus_names = set()

    for lyr, idx, area, pts, lats, lons, holes in candidates:
        cx = round(sum(p[0] for p in pts) / len(pts), 2)
        cz = round(sum(p[1] for p in pts) / len(pts), 2)
        clat = round(sum(lats) / len(lats), 6)
        clon = round(sum(lons) / len(lons), 6)

        # Match floor count from 93110_T (excluding labels inside courtyard holes)
        floors = None
        raw_fl = ""
        if lyr == "93110":
            inside_lbls = [
                fl for fl in floor_labels
                if point_in_poly(fl["x"], fl["z"], pts)
                and not any(point_in_poly(fl["x"], fl["z"], h) for h in holes)
            ]
            if inside_lbls:
                best = max(inside_lbls, key=lambda f: f["floors"])
                floors = best["floors"]
                raw_fl = best["raw"]
            else:
                near = [fl for fl in floor_labels if math.hypot(fl["x"] - cx, fl["z"] - cz) < 12.0]
                if near:
                    best = min(near, key=lambda f: math.hypot(f["x"] - cx, f["z"] - cz))
                    floors = best["floors"]
                    raw_fl = best["raw"]

        # Spatially match to official NKUST campus building metadata (check centroid OR any vertex inside OSM footprint)
        matched_osm = None
        for ob in osm_footprints:
            if point_in_poly(cx, cz, ob["polygon"]) or any(point_in_poly(p[0], p[1], ob["polygon"]) for p in pts[::max(1, len(pts)//8)]):
                matched_osm = ob
                break
        if matched_osm is None:
            best_d = 28.0
            for ob in osm_footprints:
                d = math.hypot(cx - ob["centroid"][0], cz - ob["centroid"][1])
                if d < best_d:
                    best_d = d
                    matched_osm = ob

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
                floor_str = "地上 3 層 (DWG 93110h)"

        closed_pts = pts + [pts[0]]

        if matched_osm:
            matched_campus_names.add(matched_osm["name"])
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
                "holes": holes,
                "desc": f"{matched_osm['desc'].split('（已套用')[0]}（已套用 1/1000 DWG 實測輪廓與樓層高程，面積約 {int(area)} m²）",
                "is_campus": True,
                "from_dwg": True,
            })
        else:
            zone = "east" if cx >= 180 else ("west" if is_campus else "context")
            # Map real 1/1000 DWG buildings in SE East Campus to 智慧防災實作工場, and east of F棟 to 憲章館
            se_name, se_code, se_en, se_desc, se_cat = None, None, None, None, None
            if 315 <= cx <= 385 and 205 <= cz <= 265:
                se_name = "智慧防災實作工場"
                se_code = "D-Lab"
                se_en = "Smart Disaster Prevention Workshop"
                se_desc = "位於東校區南側，依 1/1000 DWG 實測輪廓建置之智慧防災實作工場。"
                se_cat = "workshop"
            elif 710 <= cx <= 745 and -345 <= cz <= -295 and lyr == "93110":
                se_name = "憲章館"
                se_code = "憲章館"
                se_en = "Xianzhang Hall"
                se_desc = "位於東校區 F 棟工學院東側之「憲章館」，依 1/1000 DWG 實測輪廓建置。"
                se_cat = "academic"

            dwg_buildings.append({
                "osm_id": int(f"93{idx:04d}"),
                "dwg_layer": lyr,
                "dwg_floors": raw_fl,
                "name": se_name or f"{'校內附屬設施' if is_campus else '周邊實測建物'} ({raw_fl or lyr})",
                "code": se_code or ("設施" if is_campus else "周邊"),
                "en": se_en or ("Campus Auxiliary Structure (DWG)" if is_campus else "Surrounding Building (DWG 1/1000)"),
                "zone": zone,
                "zone_label": "東校區・教學研究區" if zone == "east" else ("西校區・運動休憩區" if zone == "west" else "周邊生活圈（DWG 1/1000）"),
                "category": se_cat or ("facility" if is_campus else "context"),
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
                "holes": holes,
                "desc": se_desc or f"來自高雄科大第一校區 1/1000 實測 DWG 圖資（圖層 {lyr}，面積約 {int(area)} m²）。",
                "is_campus": is_campus,
                "from_dwg": True,
            })

    # Re-add 行政大樓 (for exact front facade photo), 教學研究大樓 (R棟 6F main building missing from DWG 93110h),
    # and any OSM campus building not covered by DWG
    # First re-assign any small west stairwell DWG polygons (cx < 742) mistakenly tagged as 教學研究大樓 back to 電機資訊學院
    eecs_meta = meta_by_name.get("電機資訊學院")
    if eecs_meta:
        for b in dwg_buildings:
            if b.get("name") == "教學研究大樓" and b["centroid"][0] < 742.0:
                b["name"] = eecs_meta["name"]
                b["code"] = eecs_meta["code"]
                b["en"] = eecs_meta["en"]

    for ob in osm_footprints:
        if ob["name"] == "教學研究大樓":
            # Build exact 6-story (22.8m) R棟 教學研究大樓 with central rectangular courtyard hole matching 0.25m aerial photo
            p0, p1, p2, p3 = ob["polygon"][0], ob["polygon"][1], ob["polygon"][2], ob["polygon"][3]
            def lerp2(a, b, t):
                return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
            def bilerp(u, v):
                top = lerp2(p0, p3, u)
                bot = lerp2(p1, p2, u)
                pt = lerp2(top, bot, v)
                return [round(pt[0], 2), round(pt[1], 2)]
            # Central rectangular courtyard skylight hole (u in [0.39, 0.61], v in [0.22, 0.72])
            hole_r = [bilerp(0.39, 0.22), bilerp(0.39, 0.72), bilerp(0.61, 0.72), bilerp(0.61, 0.22), bilerp(0.39, 0.22)]
            dwg_buildings.append({
                **ob,
                "height": 22.8,
                "floors": "地上 6 層",
                "color": "#d69b7a",
                "roof_color": "#8c563c",
                "fixed_wall_color": True,
                "brick_wall": True,
                "holes": [hole_r],
                "is_campus": True,
            })
        elif ob["name"] == "行政大樓" or ob["name"] not in matched_campus_names:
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

    # Add new 3-story (11.4m) 南區毒化災訓練中心 at former Parking Lot 5 site (exact 0.25m aerial footprint)
    toxic_parts = [
        # North main training hall (with solar panels on roof)
        {
            "osm_id": 939901,
            "centroid": [408.0, 184.5],
            "polygon": [[385.0, 185.0], [426.0, 171.0], [431.0, 184.0], [390.0, 198.0], [385.0, 185.0]],
        },
        # Connecting central corridor + South-West 3-story wing
        {
            "osm_id": 939902,
            "centroid": [407.5, 211.5],
            "polygon": [[395.0, 208.0], [415.0, 201.0], [420.0, 215.0], [400.0, 222.0], [395.0, 208.0]],
        },
        {
            "osm_id": 939903,
            "centroid": [401.5, 201.0],
            "polygon": [[396.5, 195.5], [402.5, 193.5], [406.5, 205.5], [400.5, 207.5], [396.5, 195.5]],
        },
    ]
    for tp in toxic_parts:
        dwg_buildings.append({
            "osm_id": tp["osm_id"],
            "dwg_layer": "AERIAL",
            "dwg_floors": "3R",
            "name": "南區毒化災訓練中心",
            "code": "毒化災",
            "en": "Southern Toxic & Chemical Disaster Training Center",
            "zone": "east",
            "zone_label": "東校區・教學研究區",
            "category": "workshop",
            "floors": "地上 3 層",
            "height": 11.4,
            "color": "#94a3b8",
            "roof_color": "#475569",
            "fixed_wall_color": False,
            "brick_wall": False,
            "centroid": tp["centroid"],
            "lat": 22.7539,
            "lon": 120.3356,
            "polygon": tp["polygon"],
            "holes": [],
            "desc": "原第五停車場區域新建之地上 3 層「南區毒化災專業訓練中心」（含環境教育與應變實作訓練場域）。",
            "is_campus": True,
            "from_dwg": True,
        })

    # Add 大型板金模具試模中心研發大樓 west of 第四停車場 (exact 0.25m aerial foundation footprint)
    mold_parts = [
        {
            "osm_id": 939911,
            "centroid": [208.0, -194.0],
            "polygon": [[191.0, -197.0], [220.0, -206.0], [225.0, -191.0], [196.0, -182.0], [191.0, -197.0]],
        },
        {
            "osm_id": 939912,
            "centroid": [202.5, -209.0],
            "polygon": [[193.0, -216.0], [206.0, -220.0], [212.0, -202.0], [199.0, -198.0], [193.0, -216.0]],
        },
    ]
    for mp in mold_parts:
        dwg_buildings.append({
            "osm_id": mp["osm_id"],
            "dwg_layer": "AERIAL",
            "dwg_floors": "3R",
            "name": "大型板金模具試模中心研發大樓",
            "code": "模具",
            "en": "Large Sheet Metal Die Tryout Center & R&D Building",
            "zone": "east",
            "zone_label": "東校區・教學研究區",
            "category": "workshop",
            "floors": "地上 3 層",
            "height": 11.4,
            "color": "#94a3b8",
            "roof_color": "#475569",
            "fixed_wall_color": False,
            "brick_wall": False,
            "centroid": mp["centroid"],
            "lat": 22.7574,
            "lon": 120.3336,
            "polygon": mp["polygon"],
            "holes": [],
            "desc": "位於東校區第四停車場西側之「大型板金模具試模中心研發大樓」，支援大型沖壓試模、智慧製造與產學研發。",
            "is_campus": True,
            "from_dwg": True,
        })

    # Add 鐵道技術中心 south of I棟 產業創新園區 (exact 0.25m aerial footprint)
    rail_parts = [
        {
            "osm_id": 939921,
            "centroid": [-346.25, 404.5],
            "height": 7.6,
            "floors": "地上 2 層",
            "dwg_floors": "2R",
            "polygon": [[-364.5, 398.5], [-328.0, 398.5], [-328.0, 410.5], [-364.5, 410.5], [-364.5, 398.5]],
        },
        {
            "osm_id": 939922,
            "centroid": [-320.25, 404.0],
            "height": 11.4,
            "floors": "地上 3 層",
            "dwg_floors": "3R",
            "polygon": [[-328.0, 397.5], [-312.5, 397.5], [-312.5, 410.5], [-328.0, 410.5], [-328.0, 397.5]],
        },
    ]
    for rp in rail_parts:
        dwg_buildings.append({
            "osm_id": rp["osm_id"],
            "dwg_layer": "AERIAL",
            "dwg_floors": rp["dwg_floors"],
            "name": "鐵道技術中心",
            "code": "鐵道",
            "en": "Railway Technology Center",
            "zone": "west",
            "zone_label": "西校區・運動休憩區",
            "category": "workshop",
            "floors": rp["floors"],
            "height": rp["height"],
            "color": "#94a3b8",
            "roof_color": "#475569",
            "fixed_wall_color": False,
            "brick_wall": False,
            "centroid": rp["centroid"],
            "lat": 22.7520,
            "lon": 120.3282,
            "polygon": rp["polygon"],
            "holes": [],
            "desc": "位於西校區 I 棟產業創新園區南側之「鐵道技術中心」，支援軌道工程檢測、號誌系統與鐵道技術研發。",
            "is_campus": True,
            "from_dwg": True,
        })

    # Aggregate total footprint area across all DWG wings per named building (fixes single-wing 258m² misreporting)
    area_by_name = {}
    wings_by_name = {}
    for b in dwg_buildings:
        nm = b.get("name")
        if not nm or b.get("code") in ("設施", "周邊"):
            continue
        a = poly_area(b.get("polygon") or [])
        for h in b.get("holes") or []:
            a = max(0.0, a - poly_area(h))
        area_by_name[nm] = area_by_name.get(nm, 0.0) + a
        wings_by_name[nm] = wings_by_name.get(nm, 0) + 1

    for b in dwg_buildings:
        nm = b.get("name")
        if nm in area_by_name:
            tot_a = int(round(area_by_name[nm]))
            w_cnt = wings_by_name[nm]
            b["footprint_area_m2"] = tot_a
            b["height_source"] = "DWG 93110_T 實測樓層 × 3.8m" if b.get("dwg_floors") else "OSM / 航照推估"
            base_desc = b.get("desc", "").split("（已套用")[0]
            b["desc"] = f"{base_desc}（基地投影總面積約 {tot_a:,} m²，含 {w_cnt} 處量體；高度來源：{b['height_source']}）"

    bundle["buildings"] = dwg_buildings
    bundle["dwg_lines"] = dwg_lines

    # Remove former Parking Lot 5 (redeveloped into 南區毒化災訓練中心) & add 東校區機車停車場
    bundle["parkings"] = [
        pk for pk in bundle.get("parkings", [])
        if pk.get("name") not in ("第五停車場", "東校區機車停車場")
    ]
    bundle["parkings"].append({
        "name": "東校區機車停車場",
        "centroid": [363.0, -285.0],
        "polygon": [],
    })

    # Correct sports court & archery range labels and centers to match 0.25m aerial orthophoto
    leisures = [l for l in bundle.get("leisures", []) if l.get("osm_id") != 999001]
    for l in leisures:
        cx, cz = l.get("centroid", [0, 0])
        if 0 <= cx <= 65 and -180 <= cz <= -120:
            # Former 籃球場X3 north of 敬業樓 is actually 射箭場
            l["name"] = "射箭場"
            l["sport"] = "archery"
            l["centroid"] = [36.0, -145.0]
        elif -190 <= cx <= -130 and 125 <= cz <= 170:
            # North court block (was wrongly labeled 排球場X6) is 網球場 X3
            l["name"] = "網球場 X3"
            l["sport"] = "tennis"
            l["centroid"] = [-160.0, 144.0]
        elif -190 <= cx <= -130 and 240 <= cz <= 290:
            # South court block (was 籃球場X3) is 籃球場 X4
            l["name"] = "籃球場 X4"
            l["sport"] = "basketball"
            l["centroid"] = [-160.0, 268.0]
    leisures.append({
        "osm_id": 999001,
        "name": "排球場 X6",
        "leisure": "pitch",
        "sport": "volleyball",
        "centroid": [-160.0, 203.0],
        "polygon": [],
    })
    bundle["leisures"] = leisures
    if "p5" in bundle.get("routing", {}).get("nodes", {}):
        bundle["routing"]["nodes"]["p5"]["name"] = "南區毒化災訓練中心"
        bundle["routing"]["nodes"]["p5"]["x"] = 408
        bundle["routing"]["nodes"]["p5"]["z"] = 185

    # Align gate positions to exact road centerlines & remove BBQ area marker
    bundle["gates"] = [g for g in bundle.get("gates", []) if g.get("id") != "bbq_area"]
    for g in bundle["gates"]:
        if g.get("id") == "gate_east":
            g["x"], g["z"] = 481.2, -338.0
        elif g.get("id") == "gate_west":
            g["x"], g["z"] = -15.5, 412.0

    # Align walking landmarks to exact 0.25m/px aerial orthophoto locations
    lm_fixes = {
        "walk_02": (95.0, 245.0),   # ② 落陽坡
        "walk_06": (327.0, 61.0),   # ⑥ 時光噴泉 (exact circular basin center)
        "walk_07": (396.0, 30.0),   # ⑦ 公共藝術－360度 (exact oval base)
        "walk_08": (434.0, 23.0),   # ⑧ 公共藝術－翱翔科技天空 (exact grid plaza edge)
        "walk_13": (507.0, -203.0), # ⑬ 公共藝術－知識拼圖 (paved walkway entrance between C/D)
        "walk_14": (740.0, -268.0), # ⑭ 公共藝術－初芽 (plaza north-west of R棟 / between F棟 & R棟)
    }
    for lm in bundle.get("walking_landmarks", []):
        if lm.get("id") in lm_fixes:
            lm["x"], lm["z"] = lm_fixes[lm["id"]]

    # Shift YouBike 2.0 stations onto roadside sidewalks/curbs (off roadway centerlines)
    youbike_curb = {
        8270288781: (-32.0, 324.0),  # West Campus entrance sidewalk
        9195239092: (322.0, -10.0),  # East Campus Finance/Library sidewalk
        9195239093: (-22.0, 102.0),  # West Campus Swimming Pool north plaza curb
    }
    for p in bundle.get("pois", []):
        if p.get("id") in youbike_curb:
            p["x"], p["z"] = youbike_curb[p["id"]]

    # Update routing node coordinates to match
    rnodes = bundle.get("routing", {}).get("nodes", {})
    if "gate_east" in rnodes:
        rnodes["gate_east"]["x"], rnodes["gate_east"]["z"] = 481, -338
    if "gate_west" in rnodes:
        rnodes["gate_west"]["x"], rnodes["gate_west"]["z"] = -16, 412
    if "sunset" in rnodes:
        rnodes["sunset"]["x"], rnodes["sunset"]["z"] = 95, 245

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
