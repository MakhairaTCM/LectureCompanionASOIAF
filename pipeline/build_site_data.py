"""Assemble site/data/companion.json à partir des extractions (jamais du texte des livres).

Usage : python pipeline/build_site_data.py
"""
import json, re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
D = ROOT / "data"
geo = json.load(open(ROOT / "site" / "data" / "geo.json"))
P = geo["proj"]

def proj(lon, lat):
    return round((lon - P["lon0"]) * P["k"] * P["cosl"], 1), round((P["lat1"] - lat) * P["k"], 1)

BOOK_INFO = {
    1: ("A Game of Thrones", "tomes poche 1 et 2"),
    2: ("A Clash of Kings", "tomes poche 3 à 5"),
    3: ("A Storm of Swords", "intégrale 3"),
    4: ("A Feast for Crows", "intégrale 4"),
    5: ("A Dance with Dragons", "intégrale 5"),
}
ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV"]

# --- index des chapitres, sans texte --------------------------------------
chapters = json.load(open(D / "chapters.json"))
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
    e = json.load(open(f)); ext[e["id"]] = e

# --- lieux : on résout les coordonnées -------------------------------------
places_src = {k: v for k, v in json.load(open(D / "places.json")).items() if not k.startswith("_")}
by_en = {l["en"]: l for l in geo["locations"]}
places, missing = {}, set()
for pid, p in places_src.items():
    if "map" in p and p["map"] in by_en:
        x, y = by_en[p["map"]]["x"], by_en[p["map"]]["y"]
    elif "lonlat" in p:
        x, y = proj(*p["lonlat"])
    else:
        missing.add(pid); continue
    places[pid] = dict(name=p["name"], x=x, y=y, kind=p.get("kind", "lieu"), region=p.get("region"),
                       r=round(p["r"] * P["k"], 1) if "r" in p else None)
for e in ext.values():
    for l in e["locations"]:
        if l["place_id"] not in places: missing.add(l["place_id"])
if missing:
    print("Lieux sans coordonnées (à ajouter dans data/places.json) :", ", ".join(sorted(missing)))

houses = {k: v for k, v in json.load(open(D / "houses.json")).items() if not k.startswith("_doc")}
out = dict(books={k: dict(title=v[0], source=v[1]) for k, v in BOOK_INFO.items()},
           chapters=index, extractions=ext, places=places, houses=houses)
dest = ROOT / "site" / "data" / "companion.json"
json.dump(out, open(dest, "w"), ensure_ascii=False, separators=(",", ":"))
print(f"{dest.name}: {len(index)} chapitres, {len(ext)} analysés, {len(places)} lieux, {dest.stat().st_size/1e3:.0f} Ko")
