"""Prépare le contexte optimisé d'extraction pour un chapitre (compatible agent & API).

Usage :
  python3 pipeline/prepare_opt.py next [--out-dir work/opt_extractions]
  python3 pipeline/prepare_opt.py B1C03 [--out-dir work/opt_extractions]
  python3 pipeline/prepare_opt.py hydrate B1C03 raw.json [--out-dir work/opt_extractions]

Règles strictes (CLAUDE.md) :
- N'affiche jamais le texte du chapitre, ni noms, faits ou citations dans le terminal.
- Produit des segments verbatims numérotés [P001]..[PNNN] et un registre filtré.
"""
import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(Path(__file__).resolve().parent) not in sys.path:
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from opt_common import (
    build_full_registry,
    filter_registry,
    format_numbered_text,
    hydrate_extraction,
    load_geo_location_index,
    split_sentences,
    suggest_place_maps,
    validate_extraction_obj,
)


def _load_chapters():
    ch_path = ROOT / "data" / "chapters.json"
    if not ch_path.exists():
        print(
            "data/chapters.json est absent. Déposez les EPUB dans books/ puis exécutez :\n"
            "  python3 pipeline/split_epubs.py",
            file=sys.stderr,
        )
        sys.exit(1)
    return json.load(open(ch_path, encoding="utf-8"))


def _load_meta():
    places_raw = json.load(open(ROOT / "data" / "places.json", encoding="utf-8"))
    places = {k: v for k, v in places_raw.items() if not k.startswith("_")}
    houses_raw = json.load(open(ROOT / "data" / "houses.json", encoding="utf-8"))
    houses = {k: v for k, v in houses_raw.items() if not k.startswith("_")}
    return places, houses


def _load_prev_extractions(prev_chapters, out_dir, fallback_dir, isolated=False):
    exts = []
    missing = []
    for c in prev_chapters:
        p = out_dir / f"{c['id']}.json"
        if not p.exists() and not isolated:
            p_fb = fallback_dir / f"{c['id']}.json"
            if p_fb.exists():
                p = p_fb
        if not p.exists():
            missing.append(c["id"])
        else:
            exts.append(json.load(open(p, encoding="utf-8")))
    return exts, missing


def cmd_next(out_dir):
    chapters = _load_chapters()
    done = {p.stem for p in out_dir.glob("B*C*.json")}
    nxt = next((c for c in chapters if c["id"] not in done), None)
    print(nxt["id"] if nxt else "TERMINE")


def cmd_prepare(cid, out_dir, isolated=False):
    chapters = _load_chapters()
    places, houses = _load_meta()
    cur = next((c for c in chapters if c["id"] == cid), None)
    if cur is None:
        sys.exit(f"Chapitre introuvable : {cid}")

    prev_chapters = [c for c in chapters if c["global_index"] < cur["global_index"]]
    prev_exts, missing = _load_prev_extractions(
        prev_chapters, out_dir, ROOT / "data" / "extractions", isolated=isolated
    )
    if missing:
        sys.exit(f"Chapitres précédents non traités ({len(missing)}) : {missing[:5]}")

    full_reg = build_full_registry(prev_exts, places)
    compact_reg, stats = filter_registry(full_reg, cur["text"], cur["pov"], places, houses)

    sentences = split_sentences(cur["text"])
    numbered = format_numbered_text(sentences)

    opt_dir = ROOT / "work" / "opt"
    opt_dir.mkdir(parents=True, exist_ok=True)
    (opt_dir / f"{cid}.numbered.txt").write_text(
        f"ID: {cid} | Livre: {cur['book']} | Chapitre: {cur['chapter']} | POV: {cur['pov']}\n\n{numbered}",
        encoding="utf-8",
    )
    json.dump(sentences, open(opt_dir / f"{cid}.sentences.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    json.dump(compact_reg, open(opt_dir / "registry_compact.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)

    red_pct = (
        100.0 * (1.0 - stats["compact_est_tokens"] / stats["full_est_tokens"])
        if stats["full_est_tokens"]
        else 0.0
    )
    print(
        f"{cid} prêt ({cur['words']} mots, {len(sentences)} segments [P001..P{len(sentences):03d}]) | "
        f"registre : {stats['full_chars_count']}->{stats['compact_chars_count']} pers, "
        f"{stats['full_places_count']}->{stats['compact_places_count']} lieux, "
        f"{stats['full_houses_count']}->{stats['compact_houses_count']} maisons | "
        f"{stats['full_registry_bytes']}o (~{stats['full_est_tokens']} tok) -> "
        f"{stats['compact_registry_bytes']}o (~{stats['compact_est_tokens']} tok, -{red_pct:.1f}%)"
    )


def cmd_hydrate(cid, raw_path, out_dir):
    chapters = _load_chapters()
    places, _ = _load_meta()
    cur = next((c for c in chapters if c["id"] == cid), None)
    if cur is None:
        sys.exit(f"Chapitre introuvable : {cid}")
    order_map = {c["id"]: c["global_index"] for c in chapters}

    opt_dir = ROOT / "work" / "opt"
    sent_file = opt_dir / f"{cid}.sentences.json"
    if sent_file.exists():
        sentences = json.load(open(sent_file, encoding="utf-8"))
    else:
        sentences = split_sentences(cur["text"])

    raw_obj = json.load(open(raw_path, encoding="utf-8"))
    hydrated, ref_errors = hydrate_extraction(raw_obj, cur, sentences)
    errors, warnings = validate_extraction_obj(hydrated, cur, order_map, places)
    all_errors = ref_errors + errors

    out_dir.mkdir(parents=True, exist_ok=True)
    out_file = out_dir / f"{cid}.json"
    json.dump(hydrated, open(out_file, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

    geo_idx = load_geo_location_index(ROOT)
    sugg = suggest_place_maps(hydrated, places, ROOT, geo_idx)
    if sugg:
        opt_dir.mkdir(parents=True, exist_ok=True)
        sugg_path = opt_dir / f"{cid}.place_suggestions.json"
        json.dump(sugg, open(sugg_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

    for err in all_errors:
        print(f"[{cid}] ERREUR {err}")
    for wrn in warnings:
        print(f"[{cid}] attention {wrn}")
    print(f"[{cid}] hydraté -> {out_file.relative_to(ROOT)} : {len(all_errors)} erreur(s), {len(warnings)} avertissement(s), {len(sugg)} nouveau(x) lieu(x)")
    sys.exit(1 if all_errors else 0)


def main():
    p = argparse.ArgumentParser(description="Préparation et hydratation optimisées d'un chapitre.")
    p.add_argument("args", nargs="+", help="'next', '<ID>', ou 'hydrate <ID> <raw.json>'")
    p.add_argument("--out-dir", default="work/opt_extractions", help="Dossier cible des extractions")
    p.add_argument("--isolated", action="store_true", help="Ne lire les chapitres précédents que depuis --out-dir")
    ns = p.parse_args()
    out_dir = ROOT / ns.out_dir

    if ns.args[0] == "next":
        cmd_next(out_dir)
    elif ns.args[0] == "hydrate":
        if len(ns.args) != 3:
            sys.exit("Usage : python3 pipeline/prepare_opt.py hydrate <ID> <raw.json>")
        cmd_hydrate(ns.args[1], Path(ns.args[2]), out_dir)
    else:
        cmd_prepare(ns.args[0], out_dir, isolated=ns.isolated)


if __name__ == "__main__":
    main()
