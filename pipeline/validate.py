"""Garde-fous anti-hallucination et anti-spoiler sur les fichiers d'extraction.

Usage : python pipeline/validate.py data/extractions/B1C03.json [...]
        python pipeline/validate.py --all
Code de sortie 1 si un problème bloquant est trouvé.
"""
import json, re, sys, unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
chap = {c["id"]: c for c in json.load(open(ROOT / "data" / "chapters.json"))}
order = {k: c["global_index"] for k, c in chap.items()}
places = json.load(open(ROOT / "data" / "places.json"))
geo_regions = {"nord", "conflans", "iles-de-fer", "dorne", "terres-orage", "val", "ouest", "terres-couronne",
               "bief", "nouveau-don", "don-brandon", "au-dela-du-mur", "essos", "royaume"}
TYPES = {"trait", "relation", "événement", "statut", "rumeur"}
REQUIRED = ["id", "book", "chapter", "pov", "summary_short", "summary", "locations", "characters", "facts", "houses", "omens", "reader_inferences", "control"]

norm = lambda s: re.sub(r"\s+", " ", unicodedata.normalize("NFKC", s).replace("’", "'").replace(" ", " ")).strip()
files = sorted((ROOT / "data" / "extractions").glob("B*C*.json")) if "--all" in sys.argv else [Path(a) for a in sys.argv[1:]]
bad = warn = 0
for f in files:
    e = json.load(open(f)); cid = e["id"]; text = norm(chap[cid]["text"])
    def err(m):
        global bad; bad += 1; print(f"[{cid}] ERREUR {m}")
    def wrn(m):
        global warn; warn += 1; print(f"[{cid}] attention {m}")
    for k in REQUIRED:
        if k not in e: err(f"champ manquant : {k}")
    if f.stem != cid: err("le nom du fichier ne correspond pas à l'id")
    ids = {c["id"] for c in e.get("characters", [])}
    for k in ("locations", "facts", "houses", "omens", "control"):
        for x in e.get(k, []):
            q = x.get("quote", "")
            if not q: err(f"citation absente ({k})")
            elif norm(q) not in text: err(f"citation introuvable dans le chapitre ({k}) : {q[:70]}")
            elif len(q.split()) > 25: wrn(f"citation de plus de 25 mots ({k})")
    for x in e.get("facts", []):
        if x["subject"] not in ids: err(f"sujet absent de characters : {x['subject']}")
        if x["type"] not in TYPES: err(f"type de fait inconnu : {x['type']}")
    for x in e.get("control", []):
        if x["region"] not in geo_regions: err(f"région inconnue : {x['region']}")
    for l in e.get("locations", []):
        if l["place_id"] not in places: wrn(f"lieu sans coordonnées dans data/places.json : {l['place_id']}")
    mv = e.get("movement") or {}
    for k in ("from", "to"):
        if mv.get(k) and mv[k] not in places: wrn(f"movement.{k} absent de data/places.json : {mv[k]}")
    for r in e.get("reader_inferences", []):
        for ev in r.get("evidence", []):
            if order.get(ev, 1e9) > order[cid]: err(f"déduction appuyée sur un chapitre futur : {ev}")
    for d in e.get("deaths", []):
        if d.get("id") not in ids: err(f"deaths.id absent de characters : {d.get('id')}")
        if norm(d.get("quote", "")) not in text: err("deaths sans citation du chapitre")
    for l in e.get("kinship", []):
        if l.get("rel") not in {"parent", "conjoint", "fiance", "fratrie"}: err(f"kinship.rel inconnue : {l.get('rel')}")
        if norm(l.get("quote", "")) not in text: err("kinship sans citation du chapitre")
    for l in e.get("identity_links", []):
        if norm(l.get("quote", "")) not in text: err("identity_link sans citation du chapitre courant")
    if not any(c.get("role", "").startswith("POV") for c in e.get("characters", [])) and chap[cid]["kind"] == "pov":
        wrn("aucun personnage marqué POV")
print(f"{len(files)} fichier(s), {bad} erreur(s), {warn} avertissement(s)")
sys.exit(1 if bad else 0)
