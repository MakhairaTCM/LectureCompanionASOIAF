"""Rattache les lieux intérieurs (salles, tours, quartiers…) au château ou à la ville qui les contient.

On compare les positions dans l'ancien repère (lonlat de places.json, ou coordonnées de
got_locations.geojson pour les lieux « map ») : un lieu intérieur à moins de MAX_DEG degrés
d'un château ou d'une ville reçoit "parent". build_site_data.py le place alors sur son parent.
Usage : python pipeline/fix_places.py   (idempotent)
"""
import json, math
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
P = ROOT / "data" / "places.json"
places = json.load(open(P, encoding="utf-8"))
raw = {f["properties"]["name"].lower(): f["geometry"]["coordinates"]
       for f in json.load(open(ROOT / "data" / "raw" / "got_locations.geojson"))["features"] if f["properties"]["name"]}
INNER = {"edifice", "salle", "tour", "quartier", "souterrain", "rue"}
HOSTS = {"chateau", "ville"}
MAX_DEG = 0.6

def old_pos(p):
    if "lonlat" in p: return p["lonlat"]
    if "map" in p: return raw.get(p["map"].lower())
    return None

hosts = {k: old_pos(v) for k, v in places.items() if not k.startswith("_") and v.get("kind") in HOSTS and old_pos(v)}
n = 0
for k, p in places.items():
    if k.startswith("_") or "parent" in p or p.get("kind") not in INNER or "lonlat" not in p: continue
    pos = p["lonlat"]
    best = min(hosts.items(), key=lambda h: math.dist(h[1], pos), default=None)
    if best and math.dist(best[1], pos) <= MAX_DEG:
        p["parent"] = best[0]; n += 1
# Rattachement par le nom pour les lieux intérieurs restants (ex. « roukerie-chateaunoir »)
BY_NAME = [("chateaunoir", "chateaunoir"), ("des-eyrie", "les-eyrie"), ("aux-eyrie", "les-eyrie"),
           ("winterfell", "winterfell"), ("vivesaigues", "vivesaigues"), ("des-jumeaux", "les-jumeaux"),
           ("fort-nox", "fort-nox"), ("meereen", "meereen"), ("peyredragon", "peyredragon"),
           ("donjon-rouge", "port-real"), ("de-port-real", "port-real"), ("maegor", "port-real"),
           ("accalmie", "accalmie"), ("harrenhal", "harrenhal")]
SKIP = ("route", "montagnes", "camp-", "vallee-", "village-", "fortin-", "mur-a-", "auberge-")
for k, p in places.items():
    if k.startswith("_") or "parent" in p or "map" in p or k.startswith(SKIP): continue
    for token, host in BY_NAME:
        if token in k and host in places and host != k:
            p["parent"] = host; n += 1; break
json.dump(places, open(P, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(f"{n} lieux intérieurs rattachés à leur château ou ville")
