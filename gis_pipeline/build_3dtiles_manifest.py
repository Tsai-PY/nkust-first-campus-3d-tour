"""
NKUST First Campus — OGC 3D Tiles 1.1 Spatial Hierarchy & Quantized Binary Building Chunks
Generates:
  - assets/3dtiles/tileset.json  (OGC 3D Tiles 1.1 spatial quadtree with geometricError & LOD levels)
  - assets/3dtiles/lod0_landmarks.qbin  (quantized Int16 core campus buildings)
  - assets/3dtiles/lod1_context_q0..q3.qbin (quantized Int16 auxiliary & surrounding context chunks)
"""

import json
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BUNDLE_JSON = ROOT / "data" / "nkust_campus_bundle.json"
OUT_DIR = ROOT / "assets" / "3dtiles"


def pack_quantized_buildings(buildings):
    """
    Meshopt-style Int16 quantized polygon footprint + height binary stream.
    Scale: 0.05 m (5 cm precision across +-1638 m campus span).
    Format:
      Header: uint16 count
      Per building: uint16 num_pts, uint16 height_cm, uint8 flags, int16[2*num_pts] (x,z * 20)
    """
    buf = bytearray()
    buf += struct.pack("<H", len(buildings))
    for b in buildings:
        pts = b.get("polygon") or []
        if len(pts) < 3:
            continue
        h_cm = max(100, min(65535, int(round((b.get("height") or 12.0) * 100))))
        flags = (1 if b.get("is_campus") else 0) | (2 if b.get("brick_wall") else 0)
        buf += struct.pack("<HHB", len(pts), h_cm, flags)
        for p in pts:
            qx = max(-32767, min(32767, int(round(p[0] * 20.0))))
            qz = max(-32767, min(32767, int(round(p[1] * 20.0))))
            buf += struct.pack("<hh", qx, qz)
    return bytes(buf)


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    bundle = json.loads(BUNDLE_JSON.read_text(encoding="utf-8"))
    bldgs = bundle.get("buildings", [])

    lod0 = [b for b in bldgs if b.get("is_campus") and b.get("code") != "設施"]
    lod1_all = [b for b in bldgs if not (b.get("is_campus") and b.get("code") != "設施")]

    # Split LOD1 into 4 spatial quadrants (West/East x North/South around X=170, Z=50)
    quads = {0: [], 1: [], 2: [], 3: []}
    for b in lod1_all:
        cx, cz = b.get("centroid", [0, 0])
        qx = 0 if cx < 170 else 1
        qy = 0 if cz < 50 else 1
        quads[qy * 2 + qx].append(b)

    lod0_bin = pack_quantized_buildings(lod0)
    (OUT_DIR / "lod0_landmarks.qbin").write_bytes(lod0_bin)

    children = []
    quad_boxes = [
        [-330, 0, -190, 500, 0, 0, 0, 50, 0, 0, 0, 240],   # Q0: West-North
        [670, 0, -190, 500, 0, 0, 0, 50, 0, 0, 0, 240],    # Q1: East-North
        [-330, 0, 287.5, 500, 0, 0, 0, 50, 0, 0, 0, 237.5],# Q2: West-South
        [670, 0, 287.5, 500, 0, 0, 0, 50, 0, 0, 0, 237.5], # Q3: East-South
    ]
    total_qbin = len(lod0_bin)
    for qid in range(4):
        qbin = pack_quantized_buildings(quads[qid])
        fname = f"lod1_context_q{qid}.qbin"
        (OUT_DIR / fname).write_bytes(qbin)
        total_qbin += len(qbin)
        children.append({
            "boundingVolume": {"box": quad_boxes[qid]},
            "geometricError": 18.0,
            "refine": "ADD",
            "content": {"uri": fname},
            "extras": {"lod": 1, "quadrant": qid, "buildingCount": len(quads[qid]), "bytes": len(qbin)},
        })

    tileset = {
        "asset": {
            "version": "1.1",
            "generator": "NKUST First Campus BlenderGIS 3D Tiles LOD Pipeline",
            "compression": "Int16-Quantized-Binary (Meshopt-style 5cm grid)",
        },
        "geometricError": 120.0,
        "root": {
            "boundingVolume": {"box": [170, 0, 47.5, 1000, 0, 0, 0, 60, 0, 0, 0, 477.5]},
            "geometricError": 48.0,
            "refine": "ADD",
            "content": {"uri": "lod0_landmarks.qbin"},
            "extras": {"lod": 0, "buildingCount": len(lod0), "bytes": len(lod0_bin)},
            "children": children,
        },
        "terrainLodPyramid": {
            "bounds": {"minX": -830, "maxX": 1170, "minZ": -430, "maxZ": 525},
            "lod0": {"uri": "../maps/tiles_lod/lod0_overview.jpg", "width": 1024, "height": 489, "maxDist": 9999},
            "lod1": {"grid": [2, 2], "pattern": "../maps/tiles_lod/lod1_{tx}_{ty}.jpg", "maxDist": 780},
            "lod2": {"grid": [4, 4], "pattern": "../maps/tiles_lod/lod2_{gx}_{gy}.jpg", "maxDist": 420},
            "roof2k": {"uri": "../maps/tiles_lod/lod1_roof_2k.jpg"},
        },
    }

    (OUT_DIR / "tileset.json").write_text(json.dumps(tileset, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        f"[3D Tiles Manifest] Saved tileset.json + 5 quantized chunks: "
        f"LOD0={len(lod0)} bldgs ({len(lod0_bin)/1024:.1f} KB), "
        f"LOD1={len(lod1_all)} bldgs ({(total_qbin-len(lod0_bin))/1024:.1f} KB), "
        f"Total={total_qbin/1024:.1f} KB"
    )


if __name__ == "__main__":
    main()
