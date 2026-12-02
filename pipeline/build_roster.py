"""Écrit work/roster.json : pour chaque id de personnage, ses noms, son premier chapitre, ses rôles.

Sert à repérer les doublons (même personne sous deux ids). N'affiche que des nombres.
"""
import json
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
chs = json.load(open(ROOT / "data" / "chapters.json"))
roster = {}
for c in chs:
    f = ROOT / "data" / "extractions" / f"{c['id']}.json"
    if not f.exists(): continue
    e = json.load(open(f))
    for x in e["characters"]:
        r = roster.setdefault(x["id"], {"names": [], "first": c["id"], "first_i": c["global_index"], "roles": []})
        if x["name"] not in r["names"]: r["names"].append(x["name"])
        if x.get("role") and len(r["roles"]) < 6 and x["role"] not in r["roles"]: r["roles"].append(x["role"])
    for l in e.get("identity_links", []):
        if l["from"] in roster: roster[l["from"]]["linked_to"] = l["to"]
(ROOT / "work").mkdir(exist_ok=True)
json.dump(roster, open(ROOT / "work" / "roster.json", "w"), ensure_ascii=False, indent=0)
print(len(roster), "ids")
