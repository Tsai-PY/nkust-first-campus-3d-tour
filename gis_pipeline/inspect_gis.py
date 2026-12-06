import json
from pathlib import Path

p = Path(r"C:\download\nkust-first-campus-3d-tour\data\nkust_gis_data.json")
d = json.loads(p.read_text(encoding="utf-8"))

print(f"=== BUILDINGS ({len(d['buildings'])}) ===")
for i, b in enumerate(d["buildings"]):
    print(f"{i:02d} | id={b['osm_id']} | name={b['name']!r} | c={b['centroid']} | h={b['height']} | lv={b['levels']} | pts={len(b['polygon'])}")

print(f"\n=== WATERS ({len(d['waters'])}) ===")
for w in d["waters"]:
    print(f"id={w['osm_id']} | name={w['name']!r} | c={w['centroid']} | pts={len(w['polygon'])}")

print(f"\n=== LEISURES ({len(d['leisures'])}) ===")
for l in d["leisures"]:
    print(f"id={l['osm_id']} | name={l['name']!r} | leisure={l['leisure']} | sport={l['sport']} | c={l['centroid']}")

print(f"\n=== PARKINGS ({len(d['parkings'])}) ===")
for pk in d["parkings"]:
    print(f"id={pk['osm_id']} | name={pk['name']!r} | c={pk['centroid']}")

print(f"\n=== POIS ({len(d['pois'])}) ===")
for poi in d["pois"]:
    print(f"id={poi['id']} | name={poi['name']!r} | pos=({poi['x']}, {poi['z']}) | tags={poi['tags']}")
