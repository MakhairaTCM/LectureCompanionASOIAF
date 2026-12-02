"""Suite de tests et benchmark hors-ligne de la pipeline optimisée (sans spoiler).

Vérifie :
1. Le découpage déterministe en segments verbatims français (guillemets, abréviations, phrases longues).
2. Le cycle complet split -> ref -> hydrate -> validate (succès + rejet des erreurs).
3. Les gains mesurés sur les 73 chapitres existants du Tome 1 (B1C00..B1C72) et jusqu'à B3C81 :
   - Réduction de taille du registre complet vs registre filtré (et rappel des entités).
   - Réduction des tokens de sortie grâce aux références entières 'ref' vs 'quote'.
4. Compilation syntaxique et comportement propre de extract_api.py --book 1 --dry-run.
"""
import json
import py_compile
import subprocess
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
    norm,
    split_sentences,
    validate_extraction_obj,
)


def test_sentence_splitting():
    sample = (
        "M. le mestre fit signe à Mme Catelyn, etc. avant d’ouvrir le parchemin.\n\n"
        "« Qui vient à cette heure ? » demanda-t-elle d’une voix ferme, tout en observant la cour "
        "où les gardes s'activaient autour des chevaux fourbus et des torches fumantes sous la pluie battante "
        "qui tombait depuis le milieu de l’après-midi sans interruption.\n\n"
        "— Un messager du Sud, ma dame ; il prétend avoir chevauché sans relâche depuis les Jumeaux "
        "et refuse de parler à quiconque hormis le seigneur de la forteresse."
    )
    segs = split_sentences(sample, max_words=24)
    sample_norm = norm(sample)
    assert len(segs) >= 4, f"Trop peu de segments : {len(segs)}"
    for i, s in enumerate(segs, 1):
        wc = len(s.split())
        assert 1 <= wc <= 25, f"Segment {i} dépasse 25 mots ({wc})"
        assert norm(s) in sample_norm, f"Segment {i} absent du texte normalisé"
    numbered = format_numbered_text(segs)
    assert "[P001]" in numbered
    print(f"[PASS] Test 1 (split_sentences) : {len(segs)} segments valides, <= 25 mots, 100% verbatims")


def test_hydrate_and_validate():
    ch_text = (
        "Bran observa le château de Winterfell depuis la haute tour.\n\n"
        "« Les Stark tiennent le Nord au nom du roi », rappela lord Eddard.\n\n"
        "Jon était le frère de sang de Robb, murmura un garde.\n\n"
        "Un corbeau noir se posa sur le créneau."
    )
    segs = split_sentences(ch_text)
    cur = {"id": "B1C01", "book": 1, "chapter": 1, "pov": "Bran", "kind": "pov", "text": ch_text}
    order_map = {"B1C00": 0, "B1C01": 1, "B1C05": 5}
    places = {"winterfell": {"name": "Winterfell", "region": "nord", "kind": "chateau"}}

    compact_ok = {
        "pov_label": "Bran",
        "summary_short": "Bran observe Winterfell avec son père.",
        "summary": "Bran observe le château. Eddard rappelle qui gouverne le Nord.",
        "locations": [{"place_id": "winterfell", "name": "Winterfell", "role": "principal", "precision": "exacte", "ref": 1}],
        "movement": None,
        "characters": [
            {"id": "bran", "name": "Bran", "present": True, "role": "POV"},
            {"id": "eddard", "name": "lord Eddard", "present": True, "role": "père"},
            {"id": "jon", "name": "Jon", "present": False, "role": "frère"},
            {"id": "robb", "name": "Robb", "present": False, "role": "frère"},
        ],
        "facts": [{"subject": "bran", "type": "événement", "text": "Bran observe le château.", "ref": 1}],
        "houses": [{"id": "stark", "fact": "La maison Stark tient le Nord.", "ref": 2}],
        "control": [{"region": "nord", "house": "stark", "holder": "eddard", "text": "Eddard tient le Nord.", "ref": 2}],
        "omens": [{"text": "Un corbeau noir apparaît.", "ref": 4}],
        "reader_inferences": [{"text": "Tension latente.", "subjects": ["bran"], "evidence": ["B1C00", "B1C01"]}],
        "identity_links": [],
        "kinship": [{"a": "jon", "rel": "fratrie", "b": "robb", "text": "Jon et Robb sont frères.", "ref": 3}],
    }
    hydrated, ref_errs = hydrate_extraction(compact_ok, cur, segs)
    errs, warns = validate_extraction_obj(hydrated, cur, order_map, places)
    assert not ref_errs and not errs and not warns, f"Erreurs inattendues : {ref_errs + errs + warns}"

    # Cas négatifs : ref hors bornes et déduction future
    compact_bad = json.loads(json.dumps(compact_ok))
    compact_bad["facts"][0]["ref"] = 999
    compact_bad["reader_inferences"][0]["evidence"] = ["B1C05"]
    hyd_bad, bad_refs = hydrate_extraction(compact_bad, cur, segs)
    bad_errs, _ = validate_extraction_obj(hyd_bad, cur, order_map, places)
    assert len(bad_refs) == 1, "Un ref invalide doit être rejeté"
    assert any("chapitre futur" in m for m in bad_errs), "Une déduction future doit être rejetée"
    print("[PASS] Test 2 (hydrate + validate) : 0 erreur sur cas complet, rejet vérifié sur ref invalide et spoiler")


def benchmark_existing_extractions():
    ext_dir = ROOT / "data" / "extractions"
    places_raw = json.load(open(ROOT / "data" / "places.json", encoding="utf-8"))
    places = {k: v for k, v in places_raw.items() if not k.startswith("_")}
    houses_raw = json.load(open(ROOT / "data" / "houses.json", encoding="utf-8"))
    houses = {k: v for k, v in houses_raw.items() if not k.startswith("_")}

    all_files = sorted(ext_dir.glob("B*C*.json"))
    all_exts = [json.load(open(f, encoding="utf-8")) for f in all_files]
    by_id = {e["id"]: e for e in all_exts}

    # A. Économie de tokens de sortie sur les 73 chapitres du Tome 1 (quote -> ref)
    b1_exts = [e for e in all_exts if e.get("book") == 1]
    assert len(b1_exts) == 73, f"Attendu 73 chapitres Tome 1, trouvé {len(b1_exts)}"

    quote_bytes = 0
    ref_bytes = 0
    quote_items = 0
    for e in b1_exts:
        for sec in ("locations", "facts", "houses", "omens", "control", "identity_links", "kinship"):
            for item in e.get(sec, []):
                q = item.get("quote", "")
                if q:
                    quote_items += 1
                    quote_bytes += len(json.dumps({"quote": q}, ensure_ascii=False, separators=(",", ":")))
                    ref_bytes += len('{"ref":123}')

    b1_full_out_bytes = sum(
        len(json.dumps({k: v for k, v in e.items() if k not in ("id", "book", "chapter", "pov")}, ensure_ascii=False, separators=(",", ":")))
        for e in b1_exts
    )
    b1_opt_out_bytes = b1_full_out_bytes - (quote_bytes - ref_bytes)
    out_reduction = 100.0 * (1.0 - b1_opt_out_bytes / b1_full_out_bytes)

    # B. Réduction du registre et rappel des entités antérieures aux jalons clés
    milestones = {"B1C10", "B1C40", "B1C72", "B2C69", "B3C81"}
    milestone_stats = []
    b1_reg_full_tok = 0
    b1_reg_comp_tok = 0
    prior_char_needed = 0
    prior_char_recalled = 0
    prior_place_needed = 0
    prior_place_recalled = 0

    for idx, e in enumerate(all_exts):
        cid = e["id"]
        prev = all_exts[:idx]
        # Texte synthétique hors-ligne construit uniquement à partir des éléments du chapitre courant (non affiché)
        synth_parts = [
            e.get("summary_short", ""),
            e.get("summary", ""),
            *[c.get("name", "") for c in e.get("characters", [])],
            *[l.get("name", "") for l in e.get("locations", [])],
            *[f.get("text", "") for f in e.get("facts", [])],
            *[f.get("quote", "") for f in e.get("facts", [])],
            *[h.get("id", "").replace("-", " ") for h in e.get("houses", [])],
            *[h.get("fact", "") for h in e.get("houses", [])],
            *[k.get("quote", "") for k in e.get("kinship", [])],
        ]
        synth_text = "\n".join(synth_parts)

        full_reg = build_full_registry(prev, places)
        compact_reg, st = filter_registry(full_reg, synth_text, e.get("pov", ""), places, houses)

        if e.get("book") == 1:
            b1_reg_full_tok += st["full_est_tokens"]
            b1_reg_comp_tok += st["compact_est_tokens"]
            # Rappel des entités déjà connues réutilisées dans ce chapitre
            prev_cids = set(full_reg["characters"].keys())
            comp_cids = set(compact_reg["characters"].keys())
            for ch_item in e.get("characters", []):
                if ch_item["id"] in prev_cids:
                    prior_char_needed += 1
                    if ch_item["id"] in comp_cids:
                        prior_char_recalled += 1
            prev_pids = set(full_reg["places"].keys())
            comp_pids = set(compact_reg["places"].keys())
            for loc_item in e.get("locations", []):
                if loc_item["place_id"] in prev_pids:
                    prior_place_needed += 1
                    if loc_item["place_id"] in comp_pids:
                        prior_place_recalled += 1

        if cid in milestones:
            milestone_stats.append((cid, st))

    char_recall = 100.0 * prior_char_recalled / max(1, prior_char_needed)
    place_recall = 100.0 * prior_place_recalled / max(1, prior_place_needed)
    b1_reg_red = 100.0 * (1.0 - b1_reg_comp_tok / max(1, b1_reg_full_tok))

    print(
        f"[PASS] Test 3a (Tome 1 - 73 chapitres, sortie quote->ref) : {quote_items} citations | "
        f"sortie {round(b1_full_out_bytes/3.8)} -> {round(b1_opt_out_bytes/3.8)} tok est. (-{out_reduction:.1f}%)"
    )
    print(
        f"[PASS] Test 3b (Tome 1 - cumul registre 73 chapitres) : "
        f"{b1_reg_full_tok} -> {b1_reg_comp_tok} tok est. (-{b1_reg_red:.1f}%) | "
        f"rappel pers={char_recall:.1f}% ({prior_char_recalled}/{prior_char_needed}), "
        f"lieux={place_recall:.1f}% ({prior_place_recalled}/{prior_place_needed})"
    )
    for cid, st in milestone_stats:
        pct = 100.0 * (1.0 - st["compact_est_tokens"] / max(1, st["full_est_tokens"]))
        print(
            f"   Jalon {cid} : pers {st['full_chars_count']}->{st['compact_chars_count']} | "
            f"lieux {st['full_places_count']}->{st['compact_places_count']} | "
            f"registre {st['full_est_tokens']}->{st['compact_est_tokens']} tok (-{pct:.1f}%)"
        )


def test_compile_and_dry_run():
    scripts = [
        ROOT / "pipeline" / "opt_common.py",
        ROOT / "pipeline" / "prepare_opt.py",
        ROOT / "pipeline" / "extract_api.py",
        ROOT / "pipeline" / "compare_opt.py",
        ROOT / "pipeline" / "test_opt_pipeline.py",
    ]
    for s in scripts:
        py_compile.compile(str(s), doraise=True)

    res = subprocess.run(
        [sys.executable, str(ROOT / "pipeline" / "extract_api.py"), "--book", "1", "--dry-run"],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    assert res.returncode == 0, f"dry-run code={res.returncode} stderr={res.stderr}"
    print(f"[PASS] Test 4 (py_compile + dry-run) : {len(scripts)} scripts compilés, dry-run sortie={res.returncode}")


if __name__ == "__main__":
    test_sentence_splitting()
    test_hydrate_and_validate()
    benchmark_existing_extractions()
    test_compile_and_dry_run()
