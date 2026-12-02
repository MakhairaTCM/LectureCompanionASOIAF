"""Assemble site/data/companion.json à partir des extractions (jamais du texte des livres).

Usage :
  python pipeline/build_site_data.py               (reconstruction complète depuis data/chapters.json)
  python pipeline/build_site_data.py --sync-places (met à jour uniquement places & houses dans companion.json)
"""
import json, math, sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
D = ROOT / "data"
geo = json.load(open(ROOT / "site" / "data" / "geo.json", encoding="utf-8"))
P = geo["proj"]

def eval_tps(tps, lon, lat):
    lx = tps["ax"][0] + tps["ax"][1] * lon + tps["ax"][2] * lat
    ly = tps["ay"][0] + tps["ay"][1] * lon + tps["ay"][2] * lat
    for (px, py), wx, wy in zip(tps["pts"], tps["wx"], tps["wy"]):
        r2 = (lon - px) ** 2 + (lat - py) ** 2
        if r2 > 0:
            u = 0.5 * r2 * math.log(r2)
            lx += wx * u
            ly += wy * u
    return lx, ly

def proj(lon, lat):
    # même recalage que la géométrie : Westeros (lon < 46 dans l'ancien repère) avec tps_w, le reste avec tps
    tps = P.get("tps_w") if (lon < 46 and "tps_w" in P) else P.get("tps")
    if tps:
        lon, lat = eval_tps(tps, lon, lat)
    return round((lon - P["lon0"]) * P["k"] * P["cosl"], 1), round((P["lat1"] - lat) * P["k"], 1)

# Overrides ponctuels pour les quelques lieux d'Essos dont le lonlat historique était inversé/hors carte
CANONICAL_OVERRIDES = {
    "mer-de-jade": (81.0, 5.5),       # La mer de Jade est au sud-est de Qarth, entre Essos et Moraq/Ulthos
    "desert-rouge": (57.0, 19.5),     # Le Désert Rouge entre la Baie des Serfs / Lhazar et Qarth
    "baie-des-serfs": (37.5, 19.0),   # La Baie des Serfs (Astapor, Yunkaï, Meereen)
    "mer-dothrak": (34.0, 35.0),      # La Mer Dothrak entre Qohor et Vaes Dothrak
    "terres-des-agnelets": (46.0, 26.5),
    "camp-collines-brunes": (50.0, 24.5),
    "mer-entre-qarth-et-pentos": (28.0, 9.0),
    "iles-d-ete": (-12.5, 6.0),
    "rhoyne": (7.5, 29.0),
    "foret-de-qohor": (11.5, 35.5),
}

def proj_loiaf(lon, lat):
    return round((lon - P["lon0"]) * P["k"] * P["cosl"], 1), round((P["lat1"] - lat) * P["k"], 1)

BOOK_INFO = {
    1: ("A Game of Thrones", "tomes poche 1 et 2"),
    2: ("A Clash of Kings", "tomes poche 3 à 5"),
    3: ("A Storm of Swords", "intégrale 3"),
    4: ("A Feast for Crows", "intégrale 4"),
    5: ("A Dance with Dragons", "intégrale 5"),
}
ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV"]

# --- lieux : on résout les coordonnées -------------------------------------
places_src = {k: v for k, v in json.load(open(D / "places.json", encoding="utf-8")).items() if not k.startswith("_")}
by_en = {l["en"]: l for l in geo["locations"]}
by_en_lower = {l["en"].lower(): l for l in geo["locations"]}

def build_places(ext):
    places, missing = {}, set()
    for pid, p in places_src.items():
        g_loc = None
        if "xy" in p:
            x, y = p["xy"]
        elif pid in CANONICAL_OVERRIDES and "tps" in P:
            x, y = proj_loiaf(*CANONICAL_OVERRIDES[pid])
        elif "map" in p and p["map"] in by_en:
            g_loc = by_en[p["map"]]
            x, y = g_loc["x"], g_loc["y"]
        elif "map" in p and p["map"].lower() in by_en_lower:
            g_loc = by_en_lower[p["map"].lower()]
            x, y = g_loc["x"], g_loc["y"]
        elif "lonlat" in p:
            x, y = proj(*p["lonlat"])
        else:
            missing.add(pid); continue
        entry = dict(
            name=p["name"], x=x, y=y, kind=p.get("kind", "lieu"), region=p.get("region"),
            r=round(p["r"] * P["k"], 1) if "r" in p else None,
        )
        if g_loc and "size" in g_loc:
            entry["size"] = g_loc["size"]
        places[pid] = entry
    for e in ext.values():
        for l in e["locations"]:
            if l["place_id"] not in places:
                missing.add(l["place_id"])
    # Lieux intérieurs : posés autour de leur château ou ville (« parent » dans places.json)
    kids = {}
    for pid, p in places_src.items():
        if p.get("parent") in places and pid in places: kids.setdefault(p["parent"], []).append(pid)
    for host, ids in kids.items():
        hx, hy = places[host]["x"], places[host]["y"]
        for i, pid in enumerate(sorted(ids)):
            a = 2 * math.pi * i / len(ids)
            places[pid].update(x=round(hx + 6 * math.cos(a), 1), y=round(hy + 6 * math.sin(a), 1), r=None, parent=host)
    # Lieux terrestres tombés à l'eau (tracé simplifié, recalage) : ramenés sur la côte la plus proche
    snapped = snap_places(places)
    if snapped:
        print(f"{snapped} lieu(x) ramené(s) sur la terre ferme")
    if missing:
        print("Lieux sans coordonnées (à ajouter dans data/places.json) :", ", ".join(sorted(missing)))
    return places

WATER_KINDS = {"mer", "lac", "riviere", "zone", "navire", "region", "route"}
def snap_places(places):
    import re
    from shapely.geometry import Polygon, Point
    from shapely.ops import nearest_points
    acc = None
    for part in re.findall(r"M[^M]*", geo["land"]):
        pts = [tuple(map(float, q.split(","))) for q in re.findall(r"-?[\d.]+,-?[\d.]+", part)]
        if len(pts) >= 3:
            poly = Polygon(pts).buffer(0)
            acc = poly if acc is None else acc.symmetric_difference(poly)
    if acc is None: return 0
    inner = acc.buffer(-2.5)
    n = 0
    for pid, e in places.items():
        if e.get("kind") in WATER_KINDS or (e.get("r") or 0) > 25 or e.get("parent"): continue
        pt = Point(e["x"], e["y"])
        if acc.contains(pt) or acc.distance(pt) > 60: continue
        q = nearest_points(inner if not inner.is_empty else acc, pt)[0]
        e["x"], e["y"] = round(q.x, 1), round(q.y, 1); n += 1
    return n

houses = {k: v for k, v in json.load(open(D / "houses.json", encoding="utf-8")).items() if not k.startswith("_doc")}
dest = ROOT / "site" / "data" / "companion.json"

if "--sync-places" in sys.argv:
    existing = json.load(open(dest, encoding="utf-8"))
    existing["places"] = build_places(existing["extractions"])
    existing["houses"] = houses
    json.dump(existing, open(dest, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(f"{dest.name} (sync): {len(existing['chapters'])} chapitres, {len(existing['extractions'])} analysés, {len(existing['places'])} lieux, {dest.stat().st_size/1e3:.0f} Ko")
    sys.exit(0)

# --- index des chapitres, sans texte --------------------------------------
chapters = json.load(open(D / "chapters.json", encoding="utf-8"))
index, count = [], Counter()
for c in chapters:
    if c["kind"] == "pov":
        count[(c["book"], c["pov"])] += 1
        label = f'{c["pov"]} {ROMAN[count[(c["book"], c["pov"])]]}'
    else:
        label = c["pov"]
    index.append(dict(id=c["id"], i=c["global_index"], book=c["book"], n=c["chapter"], label=label))

# --- extractions ------------------------------------------------------------
ext = {}
for f in sorted((D / "extractions").glob("B*C*.json")):
    e = json.load(open(f, encoding="utf-8")); ext[e["id"]] = e

places = build_places(ext)
out = dict(books={k: dict(title=v[0], source=v[1]) for k, v in BOOK_INFO.items()},
           chapters=index, extractions=ext, places=places, houses=houses)
json.dump(out, open(dest, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(f"{dest.name}: {len(index)} chapitres, {len(ext)} analysés, {len(places)} lieux, {dest.stat().st_size/1e3:.0f} Ko")
