"""Découpe les EPUB FR du Trône de fer (dossier books/) en chapitres alignés sur les livres VO.

Sortie : data/chapters.json (contient le texte : ne jamais le committer).
Usage : python pipeline/split_epubs.py

Pour ajouter un livre : déposer l'EPUB dans books/ et compléter BOOKS ci-dessous.
Chaque livre VO liste ses fichiers dans l'ordre ; un motif peut viser une intégrale
ou plusieurs tomes poche. Un livre dont les fichiers sont absents est ignoré.
"""
import json, re, zipfile
from pathlib import Path
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent.parent
BOOKS_DIR = ROOT / "books"
OUT = ROOT / "data" / "chapters.json"

BOOKS = [  # (n° livre VO, titre VO, motifs glob des fichiers, dans l'ordre)
    (1, "A Game of Thrones", ["*Tr_ne_de_Fer_-_1.epub", "*onjon_rouge*.epub"]),
    (2, "A Clash of Kings", ["*Bataille_des_Rois*.epub", "*Ombre_Mal_fique*.epub", "*nvincible_forteresse*.epub"]),
    (3, "A Storm of Swords", ["*Int_grale_3*.epub"]),
    (4, "A Feast for Crows", ["*Int_grale_4*.epub"]),
    (5, "A Dance with Dragons", ["*Int_grale_5*.epub"]),
]

def spine(z):
    opf = [n for n in z.namelist() if n.endswith(".opf")][0]
    s = BeautifulSoup(z.read(opf), "xml")
    base = opf.rsplit("/", 1)[0] + "/" if "/" in opf else ""
    man = {i["id"]: i["href"] for i in s.find_all("item")}
    for r in s.find_all("itemref"):
        try:
            yield BeautifulSoup(z.read(base + man[r["idref"]]), "html.parser")
        except KeyError:
            pass

def chapters(path):
    """[(pov, [paragraphes])]. Titre = <h1> (poches) ou p.chap-tit (intégrales Pygmalion)."""
    out = []
    for doc in spine(zipfile.ZipFile(path)):
        for el in doc.find_all(["h1", "p"]):
            t = el.get_text(" ", strip=True)
            is_title = el.name == "h1" or "chap-tit" in (el.get("class") or [])
            if is_title and t and len(t) < 30:
                out.append([t, []])
            elif el.name == "p" and out and t:
                out[-1][1].append(t)
    return [c for c in out if not re.match(r"(?i)carte|remerciements|notes", c[0])]

res, g = [], 0
for num, title, pats in BOOKS:
    files = [next(iter(sorted(BOOKS_DIR.glob(p))), None) for p in pats]
    if not all(files):
        print(f"Livre {num} ({title}) : fichiers absents, ignoré"); continue
    n = 0
    for f in files:
        for pov, paras in chapters(f):
            p = pov.strip().capitalize()
            kind = "prologue" if re.match(r"(?i)pr[ée]lude|prologue", p) else "epilogue" if re.match(r"(?i)[ée]pilogue", p) else "pov"
            res.append(dict(id=f"B{num}C{n:02d}", global_index=g, book=num, book_title=title, chapter=n,
                            pov=p, kind=kind, source=f.name, words=sum(len(x.split()) for x in paras),
                            text="\n\n".join(paras)))
            n += 1; g += 1
    print(f"Livre {num} ({title}) : {n} chapitres")
OUT.parent.mkdir(exist_ok=True)
json.dump(res, open(OUT, "w"), ensure_ascii=False, indent=1)
print(f"{len(res)} chapitres -> {OUT}")
