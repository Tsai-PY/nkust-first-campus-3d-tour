"""
Convert and voxel-downsample the K_First1.las 3D point cloud of campus sculpture
「⑭ 公共藝術－初芽」 into a lightweight web-ready JS bundle (data/chuya_pointcloud.js).

Input : 106,854 points (3.46 MB LAS 1.2 Format 3 with 16-bit RGB)
Output: ~12,000-16,000 voxel-averaged points (~180 KB Base64 in data/chuya_pointcloud.js)
        Coordinate convention: Three.js Y-up (X = east, Y = up from base 0, Z = south)
"""

import base64
import json
import struct
from pathlib import Path

LAS_PATH = Path(
    r"C:\Users\tsai_\.gemini\antigravity\brain\0618a9bc-cfbf-447a-8711-1a1f1207b8ed\.user_uploaded\media_1797472126955_d76e9231.las"
)
OUT_JS = Path(__file__).resolve().parent.parent / "data" / "chuya_pointcloud.js"
VOXEL_SIZE = 0.018  # 1.8 cm voxel grid -> ~14k-18k crisp, evenly spaced points


def main():
    raw = LAS_PATH.read_bytes()
    if raw[:4] != b"LASF":
        raise ValueError("Not a valid LAS file")

    hsz, offset, _ = struct.unpack_from("<HII", raw, 94)
    pfmt, plen, npts = struct.unpack_from("<BHI", raw, 104)
    sx, sy, sz, ox, oy, oz = struct.unpack_from("<6d", raw, 131)
    maxx, minx, maxy, miny, maxz, minz = struct.unpack_from("<6d", raw, 179)

    cx = 0.5 * (minx + maxx)
    cy = 0.5 * (miny + maxy)
    z0 = minz

    # Voxel grid accumulator: (vx, vy, vz) -> [sum_x, sum_y, sum_z, sum_r, sum_g, sum_b, count]
    voxels = {}
    inv_v = 1.0 / VOXEL_SIZE
    rgb_off = 28 if pfmt == 3 else 20

    pos = offset
    for _ in range(npts):
        xi, yi, zi = struct.unpack_from("<iii", raw, pos)
        r16, g16, b16 = struct.unpack_from("<HHH", raw, pos + rgb_off)
        pos += plen

        # Local meters, centered in XY, base at 0
        lx = xi * sx + ox - cx
        ly = yi * sy + oy - cy
        lz = zi * sz + oz - z0

        # Three.js Y-up: (tx, ty, tz) = (lx, lz, -ly)
        tx, ty, tz = lx, lz, -ly
        key = (int(tx * inv_v), int(ty * inv_v), int(tz * inv_v))
        acc = voxels.get(key)
        r8 = r16 >> 8
        g8 = g16 >> 8
        b8 = b16 >> 8
        if acc is None:
            voxels[key] = [tx, ty, tz, r8, g8, b8, 1]
        else:
            acc[0] += tx
            acc[1] += ty
            acc[2] += tz
            acc[3] += r8
            acc[4] += g8
            acc[5] += b8
            acc[6] += 1

    # Pack into compact binary: Int16 (mm) x, y, z + Uint8 r, g, b (9 bytes/point)
    count = len(voxels)
    buf = bytearray(count * 9)
    off = 0
    for acc in voxels.values():
        c = acc[6]
        mx = max(-32767, min(32767, int(round((acc[0] / c) * 1000.0))))
        my = max(-32767, min(32767, int(round((acc[1] / c) * 1000.0))))
        mz = max(-32767, min(32767, int(round((acc[2] / c) * 1000.0))))
        r = max(0, min(255, int(round(acc[3] / c))))
        g = max(0, min(255, int(round(acc[4] / c))))
        b = max(0, min(255, int(round(acc[5] / c))))
        struct.pack_into("<hhhBBB", buf, off, mx, my, mz, r, g, b)
        off += 9

    b64 = base64.b64encode(bytes(buf)).decode("ascii")
    payload = {
        "name": "公共藝術－初芽",
        "source": "K_First1.las",
        "original_points": npts,
        "points": count,
        "voxel_m": VOXEL_SIZE,
        "unit_scale": 0.001,
        "height_m": round(maxz - minz, 3),
        "width_m": round(maxx - minx, 3),
        "depth_m": round(maxy - miny, 3),
        "b64": b64,
    }
    js_text = f"window.NKUST_CHUYA_PC = {json.dumps(payload, ensure_ascii=False)};\n"
    OUT_JS.write_text(js_text, encoding="utf-8")

    print(
        f"[LAS Convert Done] {npts:,} -> {count:,} pts "
        f"({100.0 * count / npts:.1f}%), binary={len(buf)/1024:.1f} KB, "
        f"JS={len(js_text)/1024:.1f} KB -> {OUT_JS.name}"
    )


if __name__ == "__main__":
    main()
