"""Valide work/kin/out_<ID>.json et l'écrit dans le champ "kinship" de l'extraction du chapitre.

Format d'un lien : {"a": id, "rel": "parent|conjoint|fiance|fratrie", "b": id,
                    "note": "bâtard|demi|adoptif|veuf|…" (optionnel), "rumeur": true (optionnel),
                    "text": "phrase courte", "quote": "citation exacte du chapitre"}
"parent" se lit : a est parent de b.
Usage : python pipeline/merge_kin.py [ID ...]   (sans argument : tous les out_*.json)
"""
import json, re, sys, unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KIN = ROOT / "work" / "kin"
chap = {c["id"]: c for c in json.load(open(ROOT / "data" / "chapters.json"))}
reg = json.load(open(KIN / "registry.json"))
RELS = {"parent", "conjoint", "fiance", "fratrie"}
norm = lambda s: re.sub(r"\s+", " ", unicodedata.normalize("NFKC", s).replace("’", "'").replace(" ", " ")).strip()

ids = sys.argv[1:] or sorted(p.stem[4:] for p in KIN.glob("out_*.json"))
bad = total = 0
for cid in ids:
    links = json.load(open(KIN / f"out_{cid}.json"))
    c = chap[cid]; text = norm(c["text"]); idx = c["global_index"]
    ef = ROOT / "data" / "extractions" / f"{cid}.json"; e = json.load(open(ef))
    here = {x["id"] for x in e["characters"]}
    ok, seen = [], set()
    for l in links:
        err = None
        if l.get("rel") not in RELS: err = f"rel inconnue {l.get('rel')}"
        for k in ("a", "b"):
            i = l.get(k)
            if i not in here and (i not in reg or reg[i]["first"] > idx): err = f"id {k} inconnu à ce chapitre"
        if l.get("a") == l.get("b"): err = "a == b"
        if not l.get("quote") or norm(l["quote"]) not in text: err = "citation introuvable"
        key = (l.get("a"), l.get("rel"), l.get("b")) if l.get("rel") != "fratrie" and l.get("rel") != "conjoint" and l.get("rel") != "fiance" \
            else (min(l.get("a"), l.get("b")), l.get("rel"), max(l.get("a"), l.get("b")))
        if err: bad += 1; print(f"[{cid}] rejeté : {err}"); continue
        if key in seen: continue
        seen.add(key); ok.append({k: l[k] for k in ("a", "rel", "b", "note", "rumeur", "text", "quote") if k in l})
    e["kinship"] = ok; total += len(ok)
    json.dump(e, open(ef, "w"), ensure_ascii=False, indent=1)
print(f"{len(ids)} chapitre(s), {total} liens écrits, {bad} rejetés")
