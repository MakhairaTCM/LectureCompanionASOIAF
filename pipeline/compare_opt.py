"""Comparateur sans spoiler entre extractions de référence et extractions optimisées.

Usage :
  python3 pipeline/compare_opt.py [--opt-dir work/opt_extractions] [--ref-dir data/extractions] [--book 1]

N'affiche strictement aucun nom, fait, citation ni texte : uniquement des agrégats chiffrés.
"""
import argparse
import json
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(Path(__file__).resolve().parent) not in sys.path:
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from opt_common import validate_extraction_obj


def _fold_ascii(s):
    return unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode("ascii").lower()


def _summarize_dir(files, chap_map, order_map, places):
    counts = {
        "files": len(files),
        "characters": 0,
        "facts": 0,
        "locations": 0,
        "houses": 0,
        "control": 0,
        "omens": 0,
        "kinship": 0,
        "reader_inferences": 0,
        "identity_links": 0,
        "bytes": 0,
        "val_errors": 0,
        "val_warnings": 0,
    }
    by_id = {}
    for f in files:
        raw = f.read_text(encoding="utf-8")
        counts["bytes"] += len(raw.encode("utf-8"))
        e = json.loads(raw)
        cid = e["id"]
        by_id[cid] = e
        for k in ("characters", "facts", "locations", "houses", "control", "omens", "kinship", "reader_inferences", "identity_links"):
            counts[k] += len(e.get(k, []))
        if chap_map and cid in chap_map:
            errs, warns = validate_extraction_obj(e, chap_map[cid], order_map, places)
            counts["val_errors"] += len(errs)
            counts["val_warnings"] += len(warns)
    return counts, by_id


def _count_leak_chapters(by_id, chapters):
    """Compte les chapitres ayant des noms propres absents du texte lu jusqu'ici (sans afficher les noms)."""
    word_re = re.compile(r"\b[A-ZÉÈÀÂÎÔÛ][\wéèêëàâîïôûüç'’-]{3,}")
    seen = ""
    suspect_chapters = 0
    for c in chapters:
        seen += " " + _fold_ascii(c["text"])
        e = by_id.get(c["id"])
        if not e:
            continue
        blobs = (
            [e.get("summary", ""), e.get("summary_short", "")]
            + [x.get("text", "") for x in e.get("facts", [])]
            + [x.get("fact", "") for x in e.get("houses", [])]
            + [x.get("name", "") for x in e.get("characters", [])]
            + [x.get("text", "") for x in e.get("omens", [])]
        )
        leaks = {w for b in blobs for w in word_re.findall(b) if _fold_ascii(w).strip("'’-") not in seen}
        if leaks:
            suspect_chapters += 1
    return suspect_chapters


def main():
    p = argparse.ArgumentParser(description="Compare les extractions optimisées à la référence (sans spoiler).")
    p.add_argument("--opt-dir", default="work/opt_extractions")
    p.add_argument("--ref-dir", default="data/extractions")
    p.add_argument("--book", type=int, default=1)
    p.add_argument("--bench", default="work/opt_bench.json")
    ns = p.parse_args()

    opt_dir = ROOT / ns.opt_dir
    ref_dir = ROOT / ns.ref_dir
    pat = f"B{ns.book}C*.json" if ns.book else "B*C*.json"

    opt_files = sorted(opt_dir.glob(pat)) if opt_dir.exists() else []
    opt_ids = {f.stem for f in opt_files}
    ref_files_all = sorted(ref_dir.glob(pat)) if ref_dir.exists() else []
    ref_files = [f for f in ref_files_all if not opt_ids or f.stem in opt_ids]

    ch_path = ROOT / "data" / "chapters.json"
    chapters = json.load(open(ch_path, encoding="utf-8")) if ch_path.exists() else []
    chap_map = {c["id"]: c for c in chapters}
    order_map = {c["id"]: c["global_index"] for c in chapters}
    places_raw = json.load(open(ROOT / "data" / "places.json", encoding="utf-8"))
    places = {k: v for k, v in places_raw.items() if not k.startswith("_")}

    ref_sum, ref_by_id = _summarize_dir(ref_files, chap_map, order_map, places)
    opt_sum, opt_by_id = _summarize_dir(opt_files, chap_map, order_map, places)

    print(f"=== Comparatif Livre {ns.book or 'tous'} ===")
    print(f"Référence ({ns.ref_dir}) : {ref_sum['files']} fichier(s)")
    print(f"Optimisé  ({ns.opt_dir}) : {opt_sum['files']} fichier(s)")

    metrics = ("characters", "facts", "locations", "houses", "control", "omens", "kinship", "reader_inferences")
    for label, s in (("REF", ref_sum), ("OPT", opt_sum)):
        n = max(1, s["files"])
        avgs = " | ".join(f"{k}={s[k]/n:.1f}" for k in metrics)
        val_info = f" | err={s['val_errors']} warn={s['val_warnings']}" if chap_map else ""
        print(f"  [{label}] moy/chap -> {avgs}{val_info}")

    if chap_map and opt_by_id:
        ref_leaks = _count_leak_chapters(ref_by_id, chapters)
        opt_leaks = _count_leak_chapters(opt_by_id, chapters)
        print(f"  Chapitres avec noms hors-texte (leak_check) : REF={ref_leaks} | OPT={opt_leaks}")

    bench_path = ROOT / ns.bench
    if bench_path.exists():
        b = json.load(open(bench_path, encoding="utf-8"))
        t = b.get("totals", {})
        print(
            f"  Bench ({b.get('provider')}/{b.get('model')}, dry_run={b.get('dry_run')}) : "
            f"in={t.get('input_tokens', 0)} cache={t.get('cached_tokens', 0)} out={t.get('output_tokens', 0)} "
            f"| coût=~${t.get('cost_usd', 0):.4f}"
        )


if __name__ == "__main__":
    main()
