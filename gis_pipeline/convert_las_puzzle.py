"""
Convert and voxel-downsample the 25.5 MB 3DGS/LiDAR LAS 1.4 point cloud of
「⑬ 公共藝術－知識拼圖」 into a lightweight on-demand JS bundle (data/puzzle_pointcloud.js).

Input : 742,308 points (25.49 MB LAS 1.4 Format 7 with 16-bit RGB)
Output: ~14,000-18,000 voxel-averaged points (~180-210 KB Base64, >99% reduction)
        Loaded strictly lazily on demand when camera approaches walk_13 ([507, -203]).
"""

import base64
import json
import struct
from pathlib import Path
import numpy as np

LAS_PATH = Path(r"C:\download\S20\2026-12-15_10-03-32_3DGS_colorized_segmented_segmented.las")
OUT_JS = Path(__file__).resolve().parent.parent / "data" / "puzzle_pointcloud.js"
VOXEL_SIZE = 0.048  # 4.8 cm voxel grid -> ~15,000 crisp, evenly spaced points


def main():
    raw = LAS_PATH.read_bytes()
    if raw[:4] != b"LASF":
        raise ValueError("Not a valid LAS file")

    hsz, offset, _ = struct.unpack_from("<HII", raw, 94)
    pfmt, plen, npts = struct.unpack_from("<BHI", raw, 104)
    vmaj, vmin = struct.unpack_from("<BB", raw, 24)
    if vmaj == 1 and vmin >= 4:
        npts64 = struct.unpack_from("<Q", raw, 247)[0]
        if npts64 > 0:
            npts = npts64

    sx, sy, sz, ox, oy, oz = struct.unpack_from("<6d", raw, 131)
    maxx, minx, maxy, miny, maxz, minz = struct.unpack_from("<6d", raw, 179)

    cx = 0.5 * (minx + maxx)
    cy = 0.5 * (miny + maxy)
    z0 = minz

    # Fast zero-copy NumPy view over LAS 1.4 Format 7 records (36 bytes/pt)
    dt = np.dtype([
        ("x", "<i4"), ("y", "<i4"), ("z", "<i4"),
        ("pad", "V18"),
        ("r", "<u2"), ("g", "<u2"), ("b", "<u2"),
    ])
    assert dt.itemsize == plen, f"Expected {plen}B record, got {dt.itemsize}B"
    arr = np.frombuffer(raw, dtype=dt, count=npts, offset=offset)

    # Local meters -> Three.js Y-up: (tx, ty, tz) = (lx, lz, -ly)
    tx = arr["x"].astype(np.float64) * sx + ox - cx
    ty = arr["z"].astype(np.float64) * sz + oz - z0
    tz = -(arr["y"].astype(np.float64) * sy + oy - cy)

    r8 = (arr["r"] >> 8).astype(np.float64)
    g8 = (arr["g"] >> 8).astype(np.float64)
    b8 = (arr["b"] >> 8).astype(np.float64)

    # 3D voxel grid quantization & averaging
    inv_v = 1.0 / VOXEL_SIZE
    vx = np.floor(tx * inv_v).astype(np.int64)
    vy = np.floor(ty * inv_v).astype(np.int64)
    vz = np.floor(tz * inv_v).astype(np.int64)

    # Shift to non-negative keys and pack into single int64 hash
    vx -= vx.min()
    vy -= vy.min()
    vz -= vz.min()
    keys = (vx << 40) | (vy << 20) | vz

    uniq, inv_idx, counts = np.unique(keys, return_inverse=True, return_counts=True)
    m = len(uniq)

    mx = np.bincount(inv_idx, weights=tx) / counts
    my = np.bincount(inv_idx, weights=ty) / counts
    mz = np.bincount(inv_idx, weights=tz) / counts
    mr = np.bincount(inv_idx, weights=r8) / counts
    mg = np.bincount(inv_idx, weights=g8) / counts
    mb = np.bincount(inv_idx, weights=b8) / counts

    # Pack into compact binary: Int16 (mm) x, y, z + Uint8 r, g, b (9 bytes/point)
    out_dt = np.dtype([("x", "<i2"), ("y", "<i2"), ("z", "<i2"), ("r", "u1"), ("g", "u1"), ("b", "u1")])
    packed = np.empty(m, dtype=out_dt)
    packed["x"] = np.clip(np.round(mx * 1000.0), -32767, 32767).astype(np.int16)
    packed["y"] = np.clip(np.round(my * 1000.0), -32767, 32767).astype(np.int16)
    packed["z"] = np.clip(np.round(mz * 1000.0), -32767, 32767).astype(np.int16)
    packed["r"] = np.clip(np.round(mr), 0, 255).astype(np.uint8)
    packed["g"] = np.clip(np.round(mg), 0, 255).astype(np.uint8)
    packed["b"] = np.clip(np.round(mb), 0, 255).astype(np.uint8)

    raw_bytes = packed.tobytes()
    b64 = base64.b64encode(raw_bytes).decode("ascii")
    payload = {
        "name": "公共藝術－知識拼圖",
        "source": LAS_PATH.name,
        "original_points": int(npts),
        "points": int(m),
        "voxel_m": VOXEL_SIZE,
        "unit_scale": 0.001,
        "height_m": round(maxz - minz, 3),
        "width_m": round(maxx - minx, 3),
        "depth_m": round(maxy - miny, 3),
        "b64": b64,
    }
    js_text = f"window.NKUST_PUZZLE_PC = {json.dumps(payload, ensure_ascii=False)};\n"
    OUT_JS.write_text(js_text, encoding="utf-8")

    print(
        f"[LAS Convert Done] {npts:,} -> {m:,} pts ({100.0 * m / npts:.2f}%), "
        f"raw={LAS_PATH.stat().st_size/1024/1024:.2f} MB -> binary={len(raw_bytes)/1024:.1f} KB, "
        f"JS={len(js_text)/1024:.1f} KB -> {OUT_JS.name}"
    )


if __name__ == "__main__":
    main()
