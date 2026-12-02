"""Applique work/merges.json ({"alias": "id canonique"}) aux extractions.

Un alias n'est fusionné que si l'id canonique existe déjà au premier chapitre de l'alias
(sinon ce serait révéler une identité trop tôt : ce cas reste un identity_link).
Remplace l'id dans characters, facts, kinship, movement, reader_inferences et identity_links.
Usage : python pipeline/apply_merges.py
"""
import json
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
roster = json.load(open(ROOT / "work" / "roster.json"))
merges = json.load(open(ROOT / "work" / "merges.json"))
ok = {a: b for a, b in merges.items() if a in roster and b in roster and a != b and roster[b]["first_i"] <= roster[a]["first_i"]}
# résolution des chaînes a -> b -> c
def final(x, g=0):
    return final(ok[x], g + 1) if x in ok and g < 10 else x
ok = {a: final(a) for a in ok}
n_files = 0
for f in sorted((ROOT / "data" / "extractions").glob("B*C*.json")):
    e = json.load(open(f)); changed = False
    R = lambda i: ok.get(i, i)
    seen, chars = {}, []
    for c in e["characters"]:
        cid = R(c["id"])
        if cid != c["id"]: changed = True
        if cid in seen:
            seen[cid]["present"] = seen[cid].get("present") or c.get("present"); continue
        c = {**c, "id": cid}; seen[cid] = c; chars.append(c)
    e["characters"] = chars
    for x in e["facts"]: x["subject"] = R(x["subject"])
    for l in e.get("kinship", []): l["a"], l["b"] = R(l["a"]), R(l["b"])
    e["kinship"] = [l for l in e.get("kinship", []) if l["a"] != l["b"]]
    if e.get("movement") and e["movement"].get("character"): e["movement"]["character"] = R(e["movement"]["character"])
    for r in e.get("reader_inferences", []): r["subjects"] = sorted({R(s) for s in r["subjects"]})
    e["identity_links"] = [l for l in e.get("identity_links", []) if R(l["from"]) != R(l["to"])]
    for l in e.get("identity_links", []): l["from"], l["to"] = R(l["from"]), R(l["to"])
    if changed: n_files += 1
    json.dump(e, open(f, "w"), ensure_ascii=False, indent=1)
print(f"{len(merges)} fusions proposées, {len(ok)} appliquées, {len(merges) - len(ok)} refusées (identité révélée plus tard), {n_files} chapitres modifiés")
