"""Prépare l'extraction des liens de parenté à partir des faits déjà extraits (pas du texte des livres).

Écrit :
  work/kin/registry.json      id -> {names, first} (premier chapitre où l'id apparaît, index global)
  work/kin/input_<ID>.json    personnages du chapitre + faits susceptibles de contenir une parenté
Usage : python pipeline/prepare_kin.py
"""
import json, re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
chapters = json.load(open(ROOT / "data" / "chapters.json"))
EXT = ROOT / "data" / "extractions"
OUT = ROOT / "work" / "kin"; OUT.mkdir(parents=True, exist_ok=True)
KW = re.compile(r"\b(fils|fille|p[èe]re|m[èe]re|fr[èe]re|s(œ|oe)ur|[ée]pou|mari|femme|veu|oncle|tante|neveu|ni[èe]ce|cousin|b[âa]tard|enfant|h[ée]riti|grand-|fianc|promis|mari[ée]|beau-|belle-|aïeul|ancêtre|descend|lign[ée]e|sang|famille|parent|jumea|cadet|aîné|naissance|né[e]? )", re.I)

registry, n = {}, 0
for c in chapters:
    f = EXT / f"{c['id']}.json"
    if not f.exists(): continue
    e = json.load(open(f))
    for ch in e["characters"]:
        r = registry.setdefault(ch["id"], {"names": [], "first": c["global_index"]})
        if ch["name"] not in r["names"]: r["names"].append(ch["name"])
    facts = [dict(subject=x["subject"], type=x["type"], text=x["text"], quote=x["quote"])
             for x in e["facts"] if KW.search(x["text"]) or x["type"] == "relation"]
    if not facts and not any(KW.search(x.get("role", "")) for x in e["characters"]): continue
    json.dump(dict(id=c["id"], index=c["global_index"],
                   characters=[dict(id=x["id"], name=x["name"], role=x.get("role", "")) for x in e["characters"]], facts=facts),
              open(OUT / f"input_{c['id']}.json", "w"), ensure_ascii=False, indent=0)
    n += 1
json.dump(registry, open(OUT / "registry.json", "w"), ensure_ascii=False, indent=0)
print(f"{n} chapitres avec des faits de parenté, {len(registry)} personnages au registre")
