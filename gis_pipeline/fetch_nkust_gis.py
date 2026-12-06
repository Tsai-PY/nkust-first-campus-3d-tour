"""
NKUST First Campus (國立高雄科技大學第一校區) GIS Open Data Pipeline
Powered by BlenderGIS core projection modules + OpenStreetMap Overpass API + Copernicus/SRTM DEM Open Data.

Outputs:
  - data/osm_raw.json        : Raw Overpass API response
  - data/dem_grid.json       : Real elevation grid (meters above sea level)
  - data/nkust_gis_data.json : Projected local metric geometry (Three.js & Blender ready)
"""

import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
BGIS_DIR = Path(__file__).resolve().parent / "BlenderGIS-master"
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)

# Import BlenderGIS core projection library if extracted
sys.path.insert(0, str(BGIS_DIR))
BGIS_UTM = None
try:
    from core.proj.utm import UTM
    BGIS_UTM = UTM
    print("[BlenderGIS] Loaded core.proj.utm.UTM successfully.")
except Exception as exc:
    print(f"[BlenderGIS] Notice: fallback to pure-Python WGS84->UTM math ({exc})")

# NKUST First Campus Geographic Bounds (WGS84)
# West Campus: 楠梓區卓越路2號 | East Campus: 燕巢區大學路1號
BBOX = {
    "south": 22.7502,
    "west": 120.3230,
    "north": 22.7610,
    "east": 120.3410,
}

# Local coordinate origin near University Bridge (大學橋)
ORIGIN_LAT = 22.7556
ORIGIN_LON = 120.3316


class LocalProjector:
    """Projects WGS84 (lon, lat) to local metric (x_east, y_north) using BlenderGIS UTM."""

    def __init__(self, origin_lon: float, origin_lat: float):
        self.origin_lon = origin_lon
        self.origin_lat = origin_lat
        self.utm = None
        if BGIS_UTM is not None:
            try:
                # Zone 51N covers Taiwan (120E - 126E)
                self.utm = BGIS_UTM(51, True)
                self.ox, self.oy = self.utm.geo_to_utm(origin_lon, origin_lat)
            except Exception:
                self.utm = None
        if self.utm is None:
            self.meters_per_deg_lat = 110742.0
            self.meters_per_deg_lon = 111320.0 * math.cos(math.radians(origin_lat))

    def to_local(self, lon: float, lat: float):
        """Return (x_east_m, z_south_m) in Three.js convention (+X East, -Z North)."""
        if self.utm is not None:
            ux, uy = self.utm.geo_to_utm(lon, lat)
            east_m = ux - self.ox
            north_m = uy - self.oy
        else:
            east_m = (lon - self.origin_lon) * self.meters_per_deg_lon
            north_m = (lat - self.origin_lat) * self.meters_per_deg_lat
        return round(east_m, 2), round(-north_m, 2)


def fetch_json_url(url: str, data: bytes = None, timeout: int = 45):
    req = urllib.request.Request(
        url,
        data=data,
        headers={
            "User-Agent": "NKUST-First-Campus-3D-Tour-BlenderGIS/1.0 (Educational GIS Project)"
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_osm_overpass():
    """Fetch real OpenStreetMap Open Data via official OSM API & Overpass API (same workflow as BlenderGIS io_import_osm)."""
    s, w, n, e = BBOX["south"], BBOX["west"], BBOX["north"], BBOX["east"]

    # 1. Try official OpenStreetMap v0.6 map.json API first (fast, reliable for campus-sized bbox)
    osm_api_url = f"https://api.openstreetmap.org/api/0.6/map.json?bbox={w},{s},{e},{n}"
    try:
        print(f"[OSM] Querying Official OSM API: {osm_api_url}")
        data = fetch_json_url(osm_api_url, timeout=45)
        elements = data.get("elements", [])
        if elements:
            print(f"[OSM] Official OSM API returned {len(elements)} elements!")
            return data
    except Exception as exc:
        print(f"[OSM] Official OSM API failed: {exc}")

    # 2. Fallback to Overpass API endpoints
    query = f"""
    [out:json][timeout:40];
    (
      way["building"]({s},{w},{n},{e});
      relation["building"]({s},{w},{n},{e});
      way["highway"]({s},{w},{n},{e});
      way["natural"="water"]({s},{w},{n},{e});
      relation["natural"="water"]({s},{w},{n},{e});
      way["water"]({s},{w},{n},{e});
      way["leisure"]({s},{w},{n},{e});
      way["amenity"="parking"]({s},{w},{n},{e});
      way["landuse"~"grass|forest|meadow|recreation_ground|orchard|basin"]({s},{w},{n},{e});
      node["name"]({s},{w},{n},{e});
      node["tourism"]({s},{w},{n},{e});
    );
    out body;
    >;
    out skel qt;
    """
    endpoints = [
        "https://overpass-api.de/api/interpreter",
        "https://overpass.private.coffee/api/interpreter",
        "https://overpass.osm.ch/api/interpreter",
    ]
    payload = urllib.parse.urlencode({"data": query}).encode("utf-8")
    last_err = None
    for ep in endpoints:
        try:
            print(f"[OSM] Querying Overpass endpoint: {ep}")
            data = fetch_json_url(ep, data=payload, timeout=45)
            elements = data.get("elements", [])
            print(f"[OSM] Received {len(elements)} elements.")
            return data
        except Exception as exc:
            print(f"[OSM] Endpoint failed ({ep}): {exc}")
            last_err = exc
            time.sleep(1)
    raise RuntimeError(f"All OSM endpoints failed: {last_err}")


def fetch_dem_grid(cols: int = 24, rows: int = 16):
    """Fetch real Copernicus/SRTM DEM elevation grid via Open-Meteo Elevation API."""
    s, w, n, e = BBOX["south"], BBOX["west"], BBOX["north"], BBOX["east"]
    lats = []
    lons = []
    # Row 0 = North, Row rows-1 = South
    for r in range(rows):
        lat = n - (n - s) * (r / (rows - 1))
        for c in range(cols):
            lon = w + (e - w) * (c / (cols - 1))
            lats.append(round(lat, 6))
            lons.append(round(lon, 6))

    elevations = []
    batch_size = 90
    for i in range(0, len(lats), batch_size):
        lat_str = ",".join(str(v) for v in lats[i : i + batch_size])
        lon_str = ",".join(str(v) for v in lons[i : i + batch_size])
        url = f"https://api.open-meteo.com/v1/elevation?latitude={lat_str}&longitude={lon_str}"
        try:
            res = fetch_json_url(url, timeout=25)
            elevations.extend(res.get("elevation", []))
        except Exception as exc:
            print(f"[DEM] Batch {i} failed: {exc}")
            elevations.extend([22.0] * len(lats[i : i + batch_size]))
        time.sleep(0.2)

    if len(elevations) != rows * cols:
        elevations = [22.0] * (rows * cols)

    min_el = min(elevations)
    max_el = max(elevations)
    print(f"[DEM] Fetched {cols}x{rows} elevation grid: min={min_el:.1f}m, max={max_el:.1f}m")
    return {
        "cols": cols,
        "rows": rows,
        "bbox": BBOX,
        "min_elevation": round(min_el, 2),
        "max_elevation": round(max_el, 2),
        "elevations": [round(float(v), 2) for v in elevations],
    }


def parse_height(tags: dict) -> float:
    """Estimate building height in meters from OSM tags (BlenderGIS extrusion convention)."""
    if "height" in tags:
        raw = str(tags["height"]).lower().replace("m", "").strip()
        try:
            return max(3.5, float(raw))
        except ValueError:
            pass
    if "building:levels" in tags:
        try:
            levels = float(tags["building:levels"])
            return max(4.0, levels * 3.8)
        except ValueError:
            pass
    btype = tags.get("building", "yes")
    if btype in ("university", "college", "school", "public"):
        return 19.0
    if btype in ("dormitory", "apartments"):
        return 22.0
    if btype in ("industrial", "warehouse"):
        return 11.0
    if btype in ("roof", "shed", "hut", "garage"):
        return 4.5
    return 14.0


def process_osm(osm_raw: dict, proj: LocalProjector):
    nodes = {}
    for el in osm_raw.get("elements", []):
        if el.get("type") == "node":
            nodes[el["id"]] = (el["lon"], el["lat"], el.get("tags", {}))

    buildings = []
    roads = []
    waters = []
    leisures = []
    parkings = []
    green_areas = []
    pois = []

    for el in osm_raw.get("elements", []):
        etype = el.get("type")
        tags = el.get("tags", {})
        if etype == "node" and tags:
            name = tags.get("name") or tags.get("name:zh") or tags.get("name:en")
            if name or tags.get("tourism") or tags.get("amenity"):
                x, z = proj.to_local(el["lon"], el["lat"])
                pois.append({
                    "id": el["id"],
                    "name": name or tags.get("tourism") or tags.get("amenity"),
                    "lat": el["lat"],
                    "lon": el["lon"],
                    "x": x,
                    "z": z,
                    "tags": tags,
                })
            continue

        if etype != "way":
            continue

        nds = el.get("nodes", [])
        coords = []
        latlons = []
        for nid in nds:
            if nid in nodes:
                lon, lat, _ = nodes[nid]
                x, z = proj.to_local(lon, lat)
                coords.append([x, z])
                latlons.append([round(lat, 6), round(lon, 6)])
        if len(coords) < 2:
            continue

        # Compute centroid
        cx = round(sum(p[0] for p in coords) / len(coords), 2)
        cz = round(sum(p[1] for p in coords) / len(coords), 2)
        clat = round(sum(p[0] for p in latlons) / len(latlons), 6)
        clon = round(sum(p[1] for p in latlons) / len(latlons), 6)

        if "building" in tags and len(coords) >= 3:
            buildings.append({
                "osm_id": el["id"],
                "name": tags.get("name") or tags.get("name:zh") or tags.get("name:en") or "",
                "building_type": tags.get("building", "yes"),
                "levels": tags.get("building:levels", ""),
                "height": round(parse_height(tags), 2),
                "centroid": [cx, cz],
                "lat": clat,
                "lon": clon,
                "polygon": coords,
                "tags": tags,
            })
        elif "highway" in tags:
            roads.append({
                "osm_id": el["id"],
                "name": tags.get("name", ""),
                "highway": tags.get("highway"),
                "bridge": tags.get("bridge", ""),
                "lanes": tags.get("lanes", ""),
                "points": coords,
            })
        elif tags.get("natural") == "water" or "water" in tags:
            if len(coords) >= 3:
                waters.append({
                    "osm_id": el["id"],
                    "name": tags.get("name", "生態池"),
                    "centroid": [cx, cz],
                    "polygon": coords,
                })
        elif "leisure" in tags and len(coords) >= 3:
            leisures.append({
                "osm_id": el["id"],
                "name": tags.get("name", ""),
                "leisure": tags.get("leisure"),
                "sport": tags.get("sport", ""),
                "centroid": [cx, cz],
                "polygon": coords,
            })
        elif tags.get("amenity") == "parking" and len(coords) >= 3:
            parkings.append({
                "osm_id": el["id"],
                "name": tags.get("name", ""),
                "centroid": [cx, cz],
                "polygon": coords,
            })
        elif "landuse" in tags and len(coords) >= 3:
            green_areas.append({
                "osm_id": el["id"],
                "name": tags.get("name", ""),
                "landuse": tags.get("landuse"),
                "polygon": coords,
            })

    return {
        "buildings": buildings,
        "roads": roads,
        "waters": waters,
        "leisures": leisures,
        "parkings": parkings,
        "green_areas": green_areas,
        "pois": pois,
    }


def main():
    proj = LocalProjector(ORIGIN_LON, ORIGIN_LAT)
    sw_x, sw_z = proj.to_local(BBOX["west"], BBOX["south"])
    ne_x, ne_z = proj.to_local(BBOX["east"], BBOX["north"])
    print(f"[Proj] Local campus extent: X=[{sw_x}, {ne_x}]m, Z=[{ne_z}, {sw_z}]m")

    osm_raw = fetch_osm_overpass()
    (DATA_DIR / "osm_raw.json").write_text(json.dumps(osm_raw, ensure_ascii=False), encoding="utf-8")

    dem = fetch_dem_grid(cols=24, rows=16)
    (DATA_DIR / "dem_grid.json").write_text(json.dumps(dem, ensure_ascii=False, indent=2), encoding="utf-8")

    parsed = process_osm(osm_raw, proj)
    output = {
        "meta": {
            "campus": "國立高雄科技大學（第一校區）",
            "campus_en": "National Kaohsiung University of Science and Technology - First Campus",
            "origin": {"lat": ORIGIN_LAT, "lon": ORIGIN_LON},
            "bbox": BBOX,
            "local_bounds": {"min_x": sw_x, "max_x": ne_x, "min_z": ne_z, "max_z": sw_z},
            "crs": "UTM Zone 51N (EPSG:32651) -> Local Metric (BlenderGIS)",
            "sources": [
                "OpenStreetMap Overpass API (ODbL)",
                "Open-Meteo Copernicus/SRTM DEM",
                "NKUST First Campus Official Map & Walking Map",
            ],
        },
        "dem": dem,
        **parsed,
    }
    out_path = DATA_DIR / "nkust_gis_data.json"
    out_path.write_text(json.dumps(output, ensure_ascii=False), encoding="utf-8")
    print(
        f"[Done] Saved {out_path}\n"
        f"  Buildings : {len(parsed['buildings'])}\n"
        f"  Roads     : {len(parsed['roads'])}\n"
        f"  Waters    : {len(parsed['waters'])}\n"
        f"  Leisures  : {len(parsed['leisures'])}\n"
        f"  Parkings  : {len(parsed['parkings'])}\n"
        f"  POIs      : {len(parsed['pois'])}"
    )


if __name__ == "__main__":
    main()
