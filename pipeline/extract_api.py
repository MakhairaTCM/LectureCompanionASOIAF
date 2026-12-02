"""Orchestrateur API direct « stateless » pour l'extraction optimisée sans spoiler.

Caractéristiques :
- Appels API stateless par chapitre (zéro accumulation de contexte d'historique).
- Registre pré-filtré localement + chapitres numérotés [P001]..[PNNN] + citations par 'ref' entier.
- Structured Outputs (JSON Schema) + Prompt Caching (Anthropic ephemeral / Gemini implicite).
- Hydratation déterministe et validation en mémoire avec boucle de réparation ciblée.
- Supporte Gemini, Anthropic et OpenAI / compatibles OpenAI (stdlib urllib.request uniquement).

Usage :
  python3 pipeline/extract_api.py --book 1 --dry-run
  python3 pipeline/extract_api.py --provider gemini --book 1 --limit 2
  python3 pipeline/extract_api.py --provider anthropic --book 1
"""
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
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

DEFAULT_MODELS = {
    "gemini": "gemini-2.5-flash",
    "anthropic": "claude-haiku-4-5",
    "openai": "gpt-4o-mini",
}

# Tarifs indicatifs ($ / 1M tokens : entrée, entrée en cache, sortie)
PRICING_PER_M = {
    "gemini-2.5-flash": (0.30, 0.03, 2.50),
    "gemini-2.5-flash-lite": (0.10, 0.01, 0.40),
    "claude-haiku-4-5": (1.00, 0.10, 5.00),
    "claude-sonnet-4-5": (3.00, 0.30, 15.00),
    "gpt-4o-mini": (0.15, 0.075, 0.60),
}

EXTRACTION_JSON_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": [
        "pov_label", "summary_short", "summary", "locations", "movement",
        "characters", "facts", "houses", "control", "omens",
        "reader_inferences", "identity_links", "kinship",
    ],
    "properties": {
        "pov_label": {"type": "string"},
        "summary_short": {"type": "string"},
        "summary": {"type": "string"},
        "locations": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["place_id", "name", "role", "precision", "ref"],
                "properties": {
                    "place_id": {"type": "string"},
                    "name": {"type": "string"},
                    "role": {"type": "string", "enum": ["principal", "destination", "mentionné", "souvenir"]},
                    "precision": {"type": "string", "enum": ["exacte", "zone"]},
                    "note": {"type": "string"},
                    "ref": {"type": "integer"},
                },
            },
        },
        "movement": {
            "type": ["object", "null"],
            "additionalProperties": False,
            "required": ["character", "from", "to"],
            "properties": {
                "character": {"type": "string"},
                "from": {"type": "string"},
                "to": {"type": "string"},
                "note": {"type": "string"},
            },
        },
        "characters": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["id", "name", "present", "role"],
                "properties": {
                    "id": {"type": "string"},
                    "name": {"type": "string"},
                    "present": {"type": "boolean"},
                    "role": {"type": "string"},
                    "kind": {"type": "string"},
                },
            },
        },
        "facts": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["subject", "type", "text", "ref"],
                "properties": {
                    "subject": {"type": "string"},
                    "type": {"type": "string", "enum": ["trait", "relation", "événement", "statut", "rumeur"]},
                    "text": {"type": "string"},
                    "ref": {"type": "integer"},
                },
            },
        },
        "houses": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["id", "fact", "ref"],
                "properties": {
                    "id": {"type": "string"},
                    "fact": {"type": "string"},
                    "seat": {"type": "string"},
                    "ref": {"type": "integer"},
                },
            },
        },
        "control": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["region", "house", "holder", "text", "ref"],
                "properties": {
                    "region": {
                        "type": "string",
                        "enum": [
                            "royaume", "nord", "conflans", "iles-de-fer", "dorne",
                            "terres-orage", "val", "ouest", "terres-couronne", "bief",
                            "nouveau-don", "don-brandon", "au-dela-du-mur", "essos",
                        ],
                    },
                    "house": {"type": "string"},
                    "holder": {"type": "string"},
                    "text": {"type": "string"},
                    "ref": {"type": "integer"},
                },
            },
        },
        "omens": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["text", "ref"],
                "properties": {
                    "text": {"type": "string"},
                    "ref": {"type": "integer"},
                },
            },
        },
        "reader_inferences": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["text", "subjects", "evidence"],
                "properties": {
                    "text": {"type": "string"},
                    "subjects": {"type": "array", "items": {"type": "string"}},
                    "evidence": {"type": "array", "items": {"type": "string"}},
                    "note": {"type": "string"},
                },
            },
        },
        "identity_links": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["from", "to", "text", "ref"],
                "properties": {
                    "from": {"type": "string"},
                    "to": {"type": "string"},
                    "text": {"type": "string"},
                    "ref": {"type": "integer"},
                },
            },
        },
        "kinship": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["a", "rel", "b", "text", "ref"],
                "properties": {
                    "a": {"type": "string"},
                    "rel": {"type": "string", "enum": ["parent", "conjoint", "fiance", "fratrie"]},
                    "b": {"type": "string"},
                    "note": {"type": "string"},
                    "rumeur": {"type": "boolean"},
                    "text": {"type": "string"},
                    "ref": {"type": "integer"},
                },
            },
        },
    },
}


def _to_gemini_schema(node):
    """Convertit un JSON Schema standard vers le sous-ensemble OpenAPI 3 de Gemini."""
    if not isinstance(node, dict):
        return node
    out = {}
    t = node.get("type")
    if isinstance(t, list):
        non_null = [x for x in t if x != "null"]
        out["type"] = non_null[0] if non_null else "string"
        if "null" in t:
            out["nullable"] = True
    elif t:
        out["type"] = t
    for k in ("enum", "required"):
        if k in node:
            out[k] = node[k]
    if "properties" in node:
        out["properties"] = {pk: _to_gemini_schema(pv) for pk, pv in node["properties"].items()}
    if "items" in node:
        out["items"] = _to_gemini_schema(node["items"])
    return out


def _http_post_json(url, payload, headers, timeout=180):
    req = urllib.request.Request(
        url,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json", **headers},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {exc.code}: {body[:400]}") from exc


def call_gemini(system_prompt, user_prompt, model, api_key):
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    payload = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        "generationConfig": {
            "temperature": 0.1,
            "responseMimeType": "application/json",
            "responseSchema": _to_gemini_schema(EXTRACTION_JSON_SCHEMA),
        },
    }
    res = _http_post_json(url, payload, {})
    cands = res.get("candidates") or []
    if not cands:
        raise RuntimeError("Réponse Gemini sans candidat")
    txt = "".join(p.get("text", "") for p in cands[0].get("content", {}).get("parts", []))
    u = res.get("usageMetadata") or {}
    cached = u.get("cachedContentTokenCount", 0)
    prompt_tok = u.get("promptTokenCount", 0)
    return json.loads(txt), {
        "input_tokens": max(0, prompt_tok - cached),
        "cached_tokens": cached,
        "output_tokens": u.get("candidatesTokenCount", 0),
    }


def call_anthropic(system_prompt, user_prompt, model, api_key):
    url = "https://api.anthropic.com/v1/messages"
    payload = {
        "model": model,
        "max_tokens": 8192,
        "temperature": 0.1,
        "system": [
            {
                "type": "text",
                "text": system_prompt,
                "cache_control": {"type": "ephemeral"},
            }
        ],
        "tools": [
            {
                "name": "save_extraction",
                "description": "Enregistre l'extraction structurée du chapitre courant.",
                "input_schema": EXTRACTION_JSON_SCHEMA,
            }
        ],
        "tool_choice": {"type": "tool", "name": "save_extraction"},
        "messages": [{"role": "user", "content": user_prompt}],
    }
    res = _http_post_json(
        url,
        payload,
        {"x-api-key": api_key, "anthropic-version": "2023-06-01"},
    )
    tool_use = next(
        (b for b in res.get("content", []) if b.get("type") == "tool_use" and b.get("name") == "save_extraction"),
        None,
    )
    if not tool_use:
        raise RuntimeError("Réponse Anthropic sans tool_use save_extraction")
    u = res.get("usage") or {}
    return tool_use["input"], {
        "input_tokens": u.get("input_tokens", 0) + u.get("cache_creation_input_tokens", 0),
        "cached_tokens": u.get("cache_read_input_tokens", 0),
        "output_tokens": u.get("output_tokens", 0),
    }


def call_openai(system_prompt, user_prompt, model, api_key, base_url=None):
    base = (base_url or "https://api.openai.com/v1").rstrip("/")
    url = f"{base}/chat/completions"
    payload = {
        "model": model,
        "temperature": 0.1,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        "response_format": {
            "type": "json_schema",
            "json_schema": {
                "name": "chapter_extraction",
                "strict": False,
                "schema": EXTRACTION_JSON_SCHEMA,
            },
        },
    }
    try:
        res = _http_post_json(url, payload, {"Authorization": f"Bearer {api_key}"})
    except RuntimeError as exc:
        if "HTTP 400" in str(exc):
            payload["response_format"] = {"type": "json_object"}
            res = _http_post_json(url, payload, {"Authorization": f"Bearer {api_key}"})
        else:
            raise
    msg = res["choices"][0]["message"]["content"]
    u = res.get("usage") or {}
    cached = (u.get("prompt_tokens_details") or {}).get("cached_tokens", 0)
    prompt_tok = u.get("prompt_tokens", 0)
    return json.loads(msg), {
        "input_tokens": max(0, prompt_tok - cached),
        "cached_tokens": cached,
        "output_tokens": u.get("completion_tokens", 0),
    }


def detect_provider(explicit):
    if explicit:
        return explicit
    if os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY"):
        return "gemini"
    if os.environ.get("ANTHROPIC_API_KEY"):
        return "anthropic"
    if os.environ.get("OPENAI_API_KEY"):
        return "openai"
    return "gemini"


def get_api_key(provider):
    if provider == "gemini":
        return os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
    if provider == "anthropic":
        return os.environ.get("ANTHROPIC_API_KEY")
    if provider == "openai":
        return os.environ.get("OPENAI_API_KEY")
    return None


def estimate_cost_usd(model, inp, cached, out):
    rates = PRICING_PER_M.get(model)
    if not rates:
        for k, v in PRICING_PER_M.items():
            if k in model:
                rates = v
                break
    if not rates:
        rates = (0.30, 0.03, 2.50)
    return (inp * rates[0] + cached * rates[1] + out * rates[2]) / 1_000_000.0


def build_user_prompt(cur, compact_reg, numbered_text, repair_errors=None):
    reg_min = json.dumps(compact_reg, ensure_ascii=False, separators=(",", ":"))
    parts = [
        f"Chapitre : {cur['id']} | Livre {cur['book']} | N°{cur['chapter']} | POV : {cur['pov']}",
        f"Registre filtré (antérieur uniquement) :\n{reg_min}",
        f"Texte numéroté :\n{numbered_text}",
    ]
    if repair_errors:
        parts.append(
            "Correction requise suite aux erreurs structurelles suivantes (renvoie le JSON complet corrigé) :\n- "
            + "\n- ".join(repair_errors)
        )
    return "\n\n".join(parts)


def run():
    parser = argparse.ArgumentParser(description="Extraction optimisée stateless par API directe.")
    parser.add_argument("--provider", choices=("gemini", "anthropic", "openai"), default=None)
    parser.add_argument("--model", default=None)
    parser.add_argument("--base-url", default=None, help="Endpoint compatible OpenAI (DeepSeek, OpenRouter, Ollama)")
    parser.add_argument("--book", type=int, default=1, help="Numéro de livre à traiter (défaut : 1)")
    parser.add_argument("--chapters", nargs="*", help="Liste explicite d'IDs (ex: B1C00 B1C01)")
    parser.add_argument("--limit", type=int, default=0, help="Nombre max de chapitres à traiter")
    parser.add_argument("--out-dir", default="work/opt_extractions", help="Dossier de sortie (jamais data/extractions en test)")
    parser.add_argument("--isolated", action="store_true", help="Lire les chapitres précédents uniquement depuis --out-dir")
    parser.add_argument("--dry-run", action="store_true", help="Prépare et estime le budget tokens sans appel réseau")
    parser.add_argument("--max-retries", type=int, default=2)
    ns = parser.parse_args()

    ch_path = ROOT / "data" / "chapters.json"
    if not ch_path.exists():
        msg = (
            "Impossible de lancer l'extraction : data/chapters.json est absent.\n"
            "Prérequis :\n"
            "  1. Déposer les EPUB (ex. Tome 1) dans books/\n"
            "  2. Exécuter : python3 pipeline/split_epubs.py"
        )
        print(msg)
        sys.exit(0 if ns.dry_run else 1)

    provider = detect_provider(ns.provider)
    model = ns.model or DEFAULT_MODELS[provider]
    api_key = get_api_key(provider)
    if not ns.dry_run and not api_key and not ns.base_url:
        env_hint = {
            "gemini": "GEMINI_API_KEY (ou GOOGLE_API_KEY)",
            "anthropic": "ANTHROPIC_API_KEY",
            "openai": "OPENAI_API_KEY",
        }[provider]
        sys.exit(f"Clé API manquante pour {provider} : définissez {env_hint} ou utilisez --dry-run.")

    chapters = json.load(open(ch_path, encoding="utf-8"))
    order_map = {c["id"]: c["global_index"] for c in chapters}
    places_raw = json.load(open(ROOT / "data" / "places.json", encoding="utf-8"))
    places = {k: v for k, v in places_raw.items() if not k.startswith("_")}
    houses_raw = json.load(open(ROOT / "data" / "houses.json", encoding="utf-8"))
    houses = {k: v for k, v in houses_raw.items() if not k.startswith("_")}
    geo_idx = load_geo_location_index(ROOT)

    system_prompt = (ROOT / "pipeline" / "EXTRACTION_OPT.md").read_text(encoding="utf-8")
    out_dir = ROOT / ns.out_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    fb_dir = ROOT / "data" / "extractions"

    if ns.chapters:
        wanted = set(ns.chapters)
        targets = [c for c in chapters if c["id"] in wanted]
    else:
        targets = [c for c in chapters if c["book"] == ns.book]

    if ns.limit > 0:
        targets = targets[: ns.limit]

    bench_rows = []
    tot_in = tot_cached = tot_out = 0
    tot_cost = 0.0
    processed = skipped = failed = 0

    for cur in targets:
        cid = cur["id"]
        out_file = out_dir / f"{cid}.json"
        if out_file.exists() and not ns.dry_run:
            skipped += 1
            continue

        prev_chapters = [c for c in chapters if c["global_index"] < cur["global_index"]]
        prev_exts = []
        missing_prev = []
        for pc in prev_chapters:
            pf = out_dir / f"{pc['id']}.json"
            if not pf.exists() and not ns.isolated:
                pfb = fb_dir / f"{pc['id']}.json"
                if pfb.exists():
                    pf = pfb
            if pf.exists():
                prev_exts.append(json.load(open(pf, encoding="utf-8")))
            else:
                missing_prev.append(pc["id"])

        if missing_prev and not ns.dry_run:
            print(f"[{cid}] bloqué : {len(missing_prev)} chapitre(s) précédent(s) manquant(s)")
            failed += 1
            break

        full_reg = build_full_registry(prev_exts, places)
        compact_reg, reg_stats = filter_registry(full_reg, cur["text"], cur["pov"], places, houses)
        sentences = split_sentences(cur["text"])
        numbered_text = format_numbered_text(sentences)
        user_prompt = build_user_prompt(cur, compact_reg, numbered_text)

        est_in_tok = round((len(system_prompt) + len(user_prompt)) / 3.8)
        if ns.dry_run:
            est_out_tok = 950
            c_usd = estimate_cost_usd(
                model,
                max(0, est_in_tok - round(len(system_prompt) / 3.8)),
                round(len(system_prompt) / 3.8),
                est_out_tok,
            )
            tot_in += est_in_tok
            tot_out += est_out_tok
            tot_cost += c_usd
            bench_rows.append({
                "id": cid,
                "mode": "dry-run",
                "segments": len(sentences),
                "est_input_tokens": est_in_tok,
                "est_output_tokens": est_out_tok,
                "reg_full_tokens": reg_stats["full_est_tokens"],
                "reg_compact_tokens": reg_stats["compact_est_tokens"],
                "est_cost_usd": round(c_usd, 6),
            })
            processed += 1
            continue

        t0 = time.perf_counter()
        retries = 0
        repair_errs = None
        ch_in = ch_cached = ch_out = 0
        final_obj = None
        all_errs = []
        warnings = []

        while retries <= ns.max_retries:
            up = build_user_prompt(cur, compact_reg, numbered_text, repair_errs)
            if provider == "gemini":
                raw_obj, usage = call_gemini(system_prompt, up, model, api_key)
            elif provider == "anthropic":
                raw_obj, usage = call_anthropic(system_prompt, up, model, api_key)
            else:
                raw_obj, usage = call_openai(system_prompt, up, model, api_key or "ollama", ns.base_url)

            ch_in += usage["input_tokens"]
            ch_cached += usage["cached_tokens"]
            ch_out += usage["output_tokens"]

            hydrated, ref_errs = hydrate_extraction(raw_obj, cur, sentences)
            val_errs, warnings = validate_extraction_obj(hydrated, cur, order_map, places)
            all_errs = ref_errs + val_errs
            final_obj = hydrated
            if not all_errs:
                break
            repair_errs = all_errs
            retries += 1

        elapsed_ms = round((time.perf_counter() - t0) * 1000)
        c_usd = estimate_cost_usd(model, ch_in, ch_cached, ch_out)
        tot_in += ch_in
        tot_cached += ch_cached
        tot_out += ch_out
        tot_cost += c_usd

        if all_errs:
            failed += 1
            print(f"[{cid}] ÉCHEC validation ({len(all_errs)} err, retries={retries}) : {all_errs[0]}")
        else:
            json.dump(final_obj, open(out_file, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
            sugg = suggest_place_maps(final_obj, places, ROOT, geo_idx)
            if sugg:
                opt_dir = ROOT / "work" / "opt"
                opt_dir.mkdir(parents=True, exist_ok=True)
                json.dump(sugg, open(opt_dir / f"{cid}.place_suggestions.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
            processed += 1
            print(
                f"[{cid}] OK ({elapsed_ms} ms, retries={retries}, warn={len(warnings)}) | "
                f"in={ch_in} cache={ch_cached} out={ch_out} tok | ~${c_usd:.4f}"
            )

        bench_rows.append({
            "id": cid,
            "provider": provider,
            "model": model,
            "elapsed_ms": elapsed_ms,
            "retries": retries,
            "errors": len(all_errs),
            "warnings": len(warnings),
            "input_tokens": ch_in,
            "cached_tokens": ch_cached,
            "output_tokens": ch_out,
            "cost_usd": round(c_usd, 6),
        })

    bench_path = ROOT / "work" / "opt_bench.json"
    bench_path.parent.mkdir(parents=True, exist_ok=True)
    json.dump(
        {
            "provider": provider,
            "model": model,
            "dry_run": ns.dry_run,
            "processed": processed,
            "skipped": skipped,
            "failed": failed,
            "totals": {
                "input_tokens": tot_in,
                "cached_tokens": tot_cached,
                "output_tokens": tot_out,
                "cost_usd": round(tot_cost, 4),
            },
            "chapters": bench_rows,
        },
        open(bench_path, "w", encoding="utf-8"),
        ensure_ascii=False,
        indent=1,
    )
    print(
        f"Terminé ({provider}/{model}, dry_run={ns.dry_run}) : "
        f"{processed} traité(s), {skipped} ignoré(s), {failed} échec(s) | "
        f"tokens in={tot_in} cache={tot_cached} out={tot_out} | ~${tot_cost:.4f} -> work/opt_bench.json"
    )


if __name__ == "__main__":
    run()
