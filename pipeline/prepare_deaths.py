"""Prépare l'extraction des morts à partir des faits déjà extraits.

Écrit work/deaths/input_<ID>.json : personnages du chapitre + faits qui évoquent une mort.
Usage : python pipeline/prepare_deaths.py
"""
import json, re
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "work" / "deaths"; OUT.mkdir(parents=True, exist_ok=True)
KW = re.compile(r"(mort|meurt|décè|tué|tue |tuer|exécut|décapit|pendu|noy|brûl|assassin|péri|succomb|cadavre|dépouille|funéra|défunt|feu (lord|le roi|sa|son)|égorg|poignard|empoisonn|tête (coupée|tranchée|plantée)|massacr|abattu|occis|trépas|tombe|enterr|bûcher)", re.I)
n = 0
for f in sorted((ROOT / "data" / "extractions").glob("B*C*.json")):
    e = json.load(open(f))
    facts = [dict(subject=x["subject"], type=x["type"], text=x["text"], quote=x["quote"]) for x in e["facts"] if KW.search(x["text"])]
    if not facts: continue
    json.dump(dict(id=e["id"], characters=[dict(id=c["id"], name=c["name"], present=c.get("present", False)) for c in e["characters"]], facts=facts),
              open(OUT / f"input_{e['id']}.json", "w"), ensure_ascii=False, indent=0)
    n += 1
print(n, "chapitres avec des faits évoquant une mort")
