"""Valide work/deaths/out_<ID>.json et l'écrit dans le champ "deaths" de l'extraction.

Format : [{"id": "<personnage>", "how": "tué|exécuté|mort au combat|…", "certain": true|false,
           "text": "phrase courte", "quote": "citation du fait source"}]
certain = false quand la mort est seulement annoncée ou rapportée sans être confirmée.
Usage : python pipeline/merge_deaths.py [ID ...]
"""
import json, re, sys, unicodedata
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
D = ROOT / "work" / "deaths"
chap = {c["id"]: c for c in json.load(open(ROOT / "data" / "chapters.json"))}
norm = lambda s: re.sub(r"\s+", " ", unicodedata.normalize("NFKC", s).replace("’", "'").replace(" ", " ")).strip()
ids = sys.argv[1:] or sorted(p.stem[4:] for p in D.glob("out_*.json"))
bad = total = 0
for cid in ids:
    out = json.load(open(D / f"out_{cid}.json"))
    ef = ROOT / "data" / "extractions" / f"{cid}.json"; e = json.load(open(ef))
    here = {c["id"] for c in e["characters"]}; text = norm(chap[cid]["text"])
    ok, seen = [], set()
    for d in out:
        if d.get("id") not in here: bad += 1; print(f"[{cid}] rejeté : id absent du chapitre"); continue
        if not d.get("quote") or norm(d["quote"]) not in text: bad += 1; print(f"[{cid}] rejeté : citation introuvable"); continue
        if d["id"] in seen: continue
        seen.add(d["id"]); ok.append({k: d[k] for k in ("id", "how", "certain", "text", "quote") if k in d})
    e["deaths"] = ok; total += len(ok)
    json.dump(e, open(ef, "w"), ensure_ascii=False, indent=1)
print(f"{len(ids)} chapitre(s), {total} morts écrites, {bad} rejetées")
