"""Détecte les noms propres d'une extraction absents de tout le texte lu jusqu'à ce chapitre.

Un nom présent dans une extraction mais jamais écrit dans les chapitres déjà lus
vient forcément d'ailleurs (connaissance du modèle) : c'est un spoiler potentiel.
Usage : python pipeline/leak_check.py [B1C44 ...]   (sans argument : tout)
"""
import json, re, sys, unicodedata
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
chs = json.load(open(ROOT / "data" / "chapters.json"))
norm = lambda s: unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
seen, words = "", re.compile(r"\b[A-ZÉÈÀÂÎÔÛ][\wéèêëàâîïôûüç'’-]{3,}")
want = set(sys.argv[1:])
total = 0
for c in chs:
    seen += " " + norm(c["text"])
    f = ROOT / "data" / "extractions" / f"{c['id']}.json"
    if not f.exists() or (want and c["id"] not in want): continue
    e = json.load(open(f))
    blobs = [e["summary"], e["summary_short"]] + [x["text"] for x in e["facts"]] + [x.get("fact", "") for x in e["houses"]] \
        + [x["name"] for x in e["characters"]] + [x.get("text", "") for x in e.get("omens", [])]
    leaks = sorted({w for b in blobs for w in words.findall(b) if norm(w).strip("'’-") not in seen})
    if leaks: total += 1; print(c["id"], len(leaks), "nom(s) jamais lus :", ", ".join(leaks))
print(f"{total} chapitre(s) avec des noms suspects")
