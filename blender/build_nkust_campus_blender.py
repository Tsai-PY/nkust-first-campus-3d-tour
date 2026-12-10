"""
Blender / BlenderGIS 3D Campus Scene Generator for NKUST First Campus
(國立高雄科技大學第一校區 — BlenderGIS 3D 場景建置腳本)

Usage inside Blender (or headless CLI):
  blender --background --python blender/build_nkust_campus_blender.py

This script consumes the GIS open data extracted by gis_pipeline/fetch_nkust_gis.py
(using BlenderGIS core projection + OpenStreetMap + Copernicus/SRTM DEM) together with
the curated NKUST First Campus official map & walking map catalog, builds a full
georeferenced 3D campus in Blender, saves `nkust_first_campus.blend`, and exports
`nkust_first_campus.glb` for web/AR/VR use.
"""

import json
import math
from pathlib import Path

try:
    import bpy
    import bmesh
except ImportError:
    raise SystemExit(
        "This script must be run inside Blender:\n"
        "  blender --background --python blender/build_nkust_campus_blender.py"
    )

ROOT = Path(__file__).resolve().parent.parent
GIS_PATH = ROOT / "data" / "nkust_gis_data.json"
OUT_BLEND = Path(__file__).resolve().parent / "nkust_first_campus.blend"
OUT_GLB = Path(__file__).resolve().parent / "nkust_first_campus.glb"


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def get_or_create_collection(name: str):
    if name in bpy.data.collections:
        return bpy.data.collections[name]
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def make_material(name: str, rgba, roughness: float = 0.65, metallic: float = 0.0):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = rgba
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
    return mat


def sample_dem(dem: dict, bounds: dict, x: float, z: float, exag: float = 1.0) -> float:
    cols = dem["cols"]
    rows = dem["rows"]
    elevs = dem["elevations"]
    min_el = dem["min_elevation"]
    u = max(0.0, min(1.0, (x - bounds["min_x"]) / max(1.0, bounds["max_x"] - bounds["min_x"])))
    v = max(0.0, min(1.0, (z - bounds["min_z"]) / max(1.0, bounds["max_z"] - bounds["min_z"])))
    fc = u * (cols - 1)
    fr = v * (rows - 1)
    c0 = min(cols - 2, int(fc))
    r0 = min(rows - 2, int(fr))
    dc = fc - c0
    dr = fr - r0
    e00 = elevs[r0 * cols + c0]
    e10 = elevs[r0 * cols + c0 + 1]
    e01 = elevs[(r0 + 1) * cols + c0]
    e11 = elevs[(r0 + 1) * cols + c0 + 1]
    e0 = e00 * (1 - dc) + e10 * dc
    e1 = e01 * (1 - dc) + e11 * dc
    el = e0 * (1 - dr) + e1 * dr
    return (el - min_el) * exag


def build_dem_terrain(dem: dict, bounds: dict, col):
    cols = dem["cols"]
    rows = dem["rows"]
    elevs = dem["elevations"]
    min_el = dem["min_elevation"]

    mesh = bpy.data.meshes.new("NKUST_DEM_Terrain")
    bm = bmesh.new()
    verts_grid = []
    for r in range(rows):
        row_v = []
        z_three = bounds["min_z"] + (bounds["max_z"] - bounds["min_z"]) * (r / (rows - 1))
        # Blender Z is up, Y is north (-z_three)
        y_bl = -z_three
        for c in range(cols):
            x_bl = bounds["min_x"] + (bounds["max_x"] - bounds["min_x"]) * (c / (cols - 1))
            z_bl = (elevs[r * cols + c] - min_el) * 1.0
            row_v.append(bm.verts.new((x_bl, y_bl, z_bl)))
        verts_grid.append(row_v)

    for r in range(rows - 1):
        for c in range(cols - 1):
            bm.faces.new((
                verts_grid[r][c],
                verts_grid[r][c + 1],
                verts_grid[r + 1][c + 1],
                verts_grid[r + 1][c],
            ))
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for face in bm.faces:
        for loop in face.loops:
            vx, vy = loop.vert.co.x, loop.vert.co.y
            u = (vx - (-830.0)) / 2000.0
            v = 1.0 - ((-vy) - (-625.0)) / 1350.0
            loop[uv_layer].uv = (u, v)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new("NKUST_DEM_Terrain", mesh)
    sat_path = ROOT / "assets" / "maps" / "nkust_aerial_4k.jpg"
    if not sat_path.exists():
        sat_path = ROOT / "assets" / "maps" / "nkust_satellite.jpg"
    if sat_path.exists():
        mat = bpy.data.materials.new(name="Terrain_Google_Satellite")
        mat.use_nodes = True
        nt = mat.node_tree
        bsdf = nt.nodes.get("Principled BSDF")
        tex_node = nt.nodes.new("ShaderNodeTexImage")
        tex_node.image = bpy.data.images.load(str(sat_path))
        nt.links.new(tex_node.outputs["Color"], bsdf.inputs["Base Color"])
        bsdf.inputs["Roughness"].default_value = 0.9
        obj.data.materials.append(mat)
    else:
        obj.data.materials.append(make_material("Terrain_Grass", (0.36, 0.56, 0.30, 1.0), 0.9))
    col.objects.link(obj)


def build_extruded_polygon(name: str, polygon, base_z: float, height: float, mat, col, roof_mat=None):
    if len(polygon) < 3:
        return
    # Remove duplicate closing point
    pts = polygon[:-1] if polygon[0] == polygon[-1] else polygon
    if len(pts) < 3:
        return
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bottom_verts = [bm.verts.new((p[0], -p[1], base_z)) for p in pts]
    try:
        face = bm.faces.new(bottom_verts)
        bmesh.ops.recalc_face_normals(bm, faces=[face])
        extruded = bmesh.ops.extrude_face_region(bm, geom=[face])
        top_verts = [g for g in extruded["geom"] if isinstance(g, bmesh.types.BMVert)]
        bmesh.ops.translate(bm, verts=top_verts, vec=(0.0, 0.0, height))
    except Exception:
        bm.free()
        return
    # Project world-space Google Satellite UVs onto roof faces
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        if roof_mat is not None and f.normal.z > 0.5:
            f.material_index = 1
        for loop in f.loops:
            vx, vy = loop.vert.co.x, loop.vert.co.y
            u = (vx - (-830.0)) / 2000.0
            v = 1.0 - ((-vy) - (-625.0)) / 1350.0
            loop[uv_layer].uv = (u, v)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    if roof_mat is not None:
        obj.data.materials.append(roof_mat)
    col.objects.link(obj)


def main():
    if not GIS_PATH.exists():
        raise FileNotFoundError(f"Run gis_pipeline/fetch_nkust_gis.py first: {GIS_PATH}")

    gis = json.loads(GIS_PATH.read_text(encoding="utf-8"))
    clear_scene()

    col_terrain = get_or_create_collection("DEM_Terrain")
    col_bld = get_or_create_collection("OSM_Buildings")
    col_water = get_or_create_collection("Water_Ecology")

    bounds = gis["meta"]["local_bounds"]
    dem = gis["dem"]
    build_dem_terrain(dem, bounds, col_terrain)

    mat_east = make_material("Building_East", (0.86, 0.72, 0.68, 1.0), 0.6)
    mat_terracotta = make_material("Building_Terracotta_FBR", (0.839, 0.608, 0.478, 1.0), 0.72)
    mat_west = make_material("Building_West", (0.76, 0.78, 0.82, 1.0), 0.6)
    mat_water = make_material("Water_Pond", (0.12, 0.45, 0.68, 1.0), 0.15, 0.1)
    mat_sat_roof = bpy.data.materials.get("Terrain_Google_Satellite")

    terracotta_names = {"工學院", "電機資訊學院", "教學研究大樓"}
    for idx, b in enumerate(gis.get("buildings", [])):
        cx, cz = b["centroid"]
        base_z = sample_dem(dem, bounds, cx, cz) - 0.5
        name = b.get("name") or f"OSM_Building_{b['osm_id']}_{idx}"
        if name in terracotta_names:
            mat = mat_terracotta
        else:
            mat = mat_east if cx >= 0 else mat_west
        build_extruded_polygon(name, b["polygon"], base_z, b.get("height", 14.0), mat, col_bld, roof_mat=mat_sat_roof)

    for idx, w in enumerate(gis.get("waters", [])):
        cx, cz = w["centroid"]
        base_z = sample_dem(dem, bounds, cx, cz) + 0.15
        build_extruded_polygon(w.get("name") or f"Water_{idx}", w["polygon"], base_z, 0.2, mat_water, col_water)

    # Save Blender file and export GLB
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT_BLEND))
    bpy.ops.export_scene.gltf(filepath=str(OUT_GLB), export_format="GLB")
    print(f"[BlenderGIS] Exported {OUT_BLEND} and {OUT_GLB}")


if __name__ == "__main__":
    main()
