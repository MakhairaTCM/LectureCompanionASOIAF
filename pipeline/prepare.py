"""Prépare le contexte d'extraction d'un chapitre pour Claude Code.

Usage :
  python pipeline/prepare.py next        -> affiche l'id du prochain chapitre à traiter
  python pipeline/prepare.py B1C03       -> écrit work/B1C03.txt et work/registry.json

Le registre ne contient QUE ce qui vient des extractions des chapitres précédents
(identifiants, noms déjà vus, maisons, lieux). Rien du chapitre courant ni de la suite.
Le texte est écrit dans un fichier : ne jamais l'afficher dans le terminal.
"""
import json, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
chapters = json.load(open(ROOT / "data" / "chapters.json"))
EXT = ROOT / "data" / "extractions"
done = {p.stem for p in EXT.glob("B*C*.json")}

if sys.argv[1] == "next":
    nxt = next((c for c in chapters if c["id"] not in done), None)
    print(nxt["id"] if nxt else "TERMINE"); sys.exit()

cid = sys.argv[1]
cur = next(c for c in chapters if c["id"] == cid)
prev = [c for c in chapters if c["global_index"] < cur["global_index"]]
missing = [c["id"] for c in prev if c["id"] not in done]
if missing:
    sys.exit(f"Chapitres précédents non traités : {missing[:5]}… Traiter dans l'ordre.")

reg = dict(chapter=dict(id=cid, book=cur["book"], book_title=cur["book_title"], chapter=cur["chapter"], pov=cur["pov"]),
           characters={}, houses=set(), places=set(), regions_control={})
for c in prev:
    e = json.load(open(EXT / f"{c['id']}.json"))
    for ch in e["characters"]:
        r = reg["characters"].setdefault(ch["id"], dict(names=[], first=c["id"], last_role=""))
        if ch["name"] not in r["names"]: r["names"].append(ch["name"])
        r["last_role"] = ch.get("role", "")
    for l in e.get("identity_links", []):
        reg["characters"].get(l["from"], {})["now_known_as"] = l["to"]
    reg["houses"] |= {h["id"] for h in e["houses"]}
    reg["places"] |= {l["place_id"] for l in e["locations"]}
    for k in e.get("control", []):
        reg["regions_control"][k["region"]] = dict(house=k["house"], holder=k.get("holder"), since=c["id"])
reg["houses"] = sorted(reg["houses"]); reg["places"] = sorted(reg["places"])

W = ROOT / "work"; W.mkdir(exist_ok=True)
(W / f"{cid}.txt").write_text(cur["pov"] + "\n\n" + cur["text"], encoding="utf-8")
json.dump(reg, open(W / "registry.json", "w"), ensure_ascii=False, indent=1)
print(f"{cid} ({cur['pov']}, {cur['words']} mots) prêt : work/{cid}.txt, work/registry.json "
      f"({len(reg['characters'])} personnages connus)")
