"""Utilitaires partagés pour la pipeline d'extraction optimisée (sans spoiler).

Fonctionnalités :
- Normalisation et découpage déterministe d'un chapitre en segments verbatims [P001]..[PNNN]
  garantissant norm(segment) in norm(chapitre) et len(segment.split()) <= 25.
- Construction du registre cumulatif et pré-filtrage local ciblé par chapitre.
- Hydratation des références entières ("ref": 42 -> "quote": "...") et validation en mémoire.
- Suggestion automatique de correspondances géographiques pour les nouveaux lieux.
"""
import json
import re
import unicodedata
from pathlib import Path

GEO_REGIONS = {
    "nord", "conflans", "iles-de-fer", "dorne", "terres-orage", "val",
    "ouest", "terres-couronne", "bief", "nouveau-don", "don-brandon",
    "au-dela-du-mur", "essos", "royaume",
}
FACT_TYPES = {"trait", "relation", "événement", "statut", "rumeur"}
KIN_RELS = {"parent", "conjoint", "fiance", "fratrie"}
REQUIRED_FIELDS = [
    "id", "book", "chapter", "pov", "summary_short", "summary",
    "locations", "characters", "facts", "houses", "omens",
    "reader_inferences", "control",
]
QUOTE_SECTIONS = ("locations", "facts", "houses", "omens", "control", "identity_links", "kinship")

FR_STOPWORDS = {
    "les", "des", "une", "uns", "aux", "par", "pour", "avec", "sans", "dans",
    "sur", "sous", "chez", "vers", "entre", "apres", "avant", "depuis", "pendant",
    "qui", "que", "quoi", "dont", "est", "sont", "etait", "etaient", "sera",
    "etre", "avoir", "fait", "faire", "dit", "dire", "son", "ses", "mon", "mes",
    "ton", "tes", "nos", "vos", "leur", "leurs", "cet", "cette", "ces", "celui",
    "celle", "ceux", "elles", "ils", "nous", "vous", "lui", "eux", "mais", "donc",
    "car", "puis", "alors", "tout", "tous", "toute", "toutes", "autre", "autres",
    "meme", "memes", "plus", "moins", "tres", "bien", "mal", "pas", "non", "oui",
    "comme", "quand", "comment", "ici", "la", "ou", "lord", "lady", "ser", "mestre",
    "grand", "grande", "petit", "petite", "vieux", "vieille", "jeune", "roi",
    "reine", "prince", "princesse", "seigneur", "dame", "pere", "mere", "frere",
    "soeur", "fils", "fille", "homme", "femme", "hommes", "femmes", "maison",
    "chateau", "ville", "tour", "salle", "chambre", "cour", "porte", "route",
    "camp", "bois", "foret", "mer", "ile", "iles", "mont", "val", "nord", "sud",
    "ouest", "terres", "terre", "noir", "noire", "blanc", "blanche", "rouge",
    "gris", "grise", "bleu", "bleue", "vert", "verte", "haut", "bas", "neuf",
    "garde", "nuit", "jour", "eau", "fleuve", "riviere", "pont", "auberge",
    "bataille", "guerre", "mort", "morts", "vie", "sang", "main", "mains",
    "premier", "premiere", "deux", "trois", "quatre", "cinq", "six", "sept",
    "huit", "neuf", "dix", "cent", "mille", "chapitre", "prologue", "epilogue",
    "non", "nomme", "inconnu", "inconnue", "groupe", "soldats", "gardes",
}

ABBREV_RE = re.compile(
    r"(?:^|\s)(?:M|MM|Mme|Mmes|Mlle|Mlles|Dr|St|Ste|cf|etc|env|vol|chap|pp?)\.$"
)


def norm(s):
    """Normalisation exacte alignée sur pipeline/validate.py."""
    return re.sub(
        r"\s+",
        " ",
        unicodedata.normalize("NFKC", str(s or "")).replace("’", "'").replace("\u00a0", " "),
    ).strip()


def fold(s):
    """Normalisation sans accent en minuscules pour la recherche lexicale."""
    n = norm(s)
    return unicodedata.normalize("NFKD", n).encode("ascii", "ignore").decode("ascii").lower()


def _split_long_clause(clause, max_words):
    """Découpe un segment > max_words en préservant une sous-chaîne exacte de clause."""
    words = clause.split()
    if len(words) <= max_words:
        return [clause] if clause else []

    # 1. Tenter d'abord sur ponctuation interne (, ; : — –)
    subparts = re.split(r"(?<=[;:—–,])\s+", clause)
    if len(subparts) > 1:
        merged = []
        buf = ""
        for sp in subparts:
            sp = sp.strip()
            if not sp:
                continue
            cand = f"{buf} {sp}".strip() if buf else sp
            if len(cand.split()) <= max_words:
                buf = cand
            else:
                if buf:
                    merged.append(buf)
                if len(sp.split()) <= max_words:
                    buf = sp
                else:
                    merged.extend(_split_by_words(sp, max_words))
                    buf = ""
        if buf:
            merged.append(buf)
        return merged

    return _split_by_words(clause, max_words)


def _split_by_words(text, max_words):
    words = text.split()
    return [" ".join(words[i:i + max_words]) for i in range(0, len(words), max_words)]


def split_sentences(text, max_words=24):
    """Découpe un chapitre en segments verbatims numérotés 1..N.

    Garantit pour chaque segment seg :
      - norm(seg) in norm(text)
      - 1 <= len(seg.split()) <= max_words (<= 25)
    """
    segments = []
    for raw_para in str(text or "").splitlines():
        p = norm(raw_para)
        if not p:
            continue
        # Découpage aux fins de phrases sans couper les abréviations usuelles
        raw_parts = []
        start = 0
        for m in re.finditer(r'[.!?…]+(?:[»"\'\)]+)?\s+', p):
            end_punct = m.end() - len(m.group(0)) + len(m.group(0).rstrip())
            prefix = p[start:end_punct]
            if ABBREV_RE.search(prefix):
                continue
            seg = p[start:end_punct].strip()
            if seg:
                raw_parts.append(seg)
            start = m.end()
        tail = p[start:].strip()
        if tail:
            raw_parts.append(tail)

        for part in raw_parts:
            for sub in _split_long_clause(part, max_words):
                sub = sub.strip()
                if sub:
                    segments.append(sub)
    return segments


def format_numbered_text(sentences):
    """Formate les segments sous forme [P001] ..."""
    width = max(3, len(str(len(sentences))))
    return "\n".join(f"[P{i:0{width}d}] {s}" for i, s in enumerate(sentences, 1))


def build_full_registry(prev_extractions, places_dict=None):
    """Reconstruit le registre cumulatif strictement à partir des extractions antérieures."""
    places_dict = places_dict or {}
    characters = {}
    houses = set()
    places = {}
    regions_control = {}
    last_by_pov = {}

    for e in prev_extractions:
        cid = e["id"]
        pov_key = fold(e.get("pov", ""))
        ch_chars = []
        for ch in e.get("characters", []):
            r = characters.setdefault(
                ch["id"],
                {"names": [], "first": cid, "last_role": "", "last_ch": cid},
            )
            if ch.get("name") and ch["name"] not in r["names"]:
                r["names"].append(ch["name"])
            r["last_role"] = ch.get("role", "")
            r["last_ch"] = cid
            if ch.get("present") or (ch.get("role", "").startswith("POV")):
                ch_chars.append(ch["id"])

        for l in e.get("identity_links", []):
            if l.get("from") in characters:
                characters[l["from"]]["now_known_as"] = l.get("to")

        for h in e.get("houses", []):
            if h.get("id"):
                houses.add(h["id"])
        for k in e.get("control", []):
            if k.get("house"):
                houses.add(k["house"])
            if k.get("region"):
                regions_control[k["region"]] = {
                    "house": k["house"],
                    "holder": k.get("holder"),
                    "since": cid,
                }

        ch_places = []
        for loc in e.get("locations", []):
            pid = loc.get("place_id")
            if not pid:
                continue
            p_entry = places.setdefault(
                pid,
                {
                    "name": places_dict.get(pid, {}).get("name") or loc.get("name") or pid,
                    "names": [],
                    "kind": places_dict.get(pid, {}).get("kind"),
                    "region": places_dict.get(pid, {}).get("region"),
                    "parent": places_dict.get(pid, {}).get("parent"),
                },
            )
            if loc.get("name") and loc["name"] not in p_entry["names"]:
                p_entry["names"].append(loc["name"])
            if loc.get("role") in ("principal", "destination"):
                ch_places.append(pid)

        mv = e.get("movement") or {}
        for mk in ("from", "to"):
            pid = mv.get(mk)
            if pid and pid not in places:
                places[pid] = {
                    "name": places_dict.get(pid, {}).get("name") or pid,
                    "names": [],
                    "kind": places_dict.get(pid, {}).get("kind"),
                    "region": places_dict.get(pid, {}).get("region"),
                    "parent": places_dict.get(pid, {}).get("parent"),
                }

        if pov_key:
            last_by_pov[pov_key] = {
                "chapter": cid,
                "characters": ch_chars,
                "places": ch_places,
            }

    return {
        "characters": characters,
        "houses": sorted(houses),
        "places": places,
        "regions_control": regions_control,
        "last_by_pov": last_by_pov,
    }


def _extract_match_keys(raw_names, slug=""):
    """Extrait les phrases exactes et jetons propres candidats pour le filtrage lexical."""
    phrases = set()
    tokens = set()
    for n in raw_names:
        if not n:
            continue
        fn = re.sub(r"[^a-z0-9]+", " ", fold(n)).strip()
        if len(fn) >= 4 and fn not in FR_STOPWORDS:
            phrases.add(fn)
        for orig_tok in re.findall(r"[A-Za-zÀ-ÖØ-öø-ÿ'’-]+", str(n)):
            for part in re.split(r"['’-]", orig_tok):
                if not part:
                    continue
                ft = fold(part)
                if ft in FR_STOPWORDS:
                    continue
                # Jetons avec majuscule (noms propres courts type Jon, Ned, Pyp, Sam, Nan)
                if part[0].isupper() and len(ft) >= 3:
                    tokens.add(ft)
                elif len(ft) >= 5:
                    tokens.add(ft)
    if slug:
        for st in slug.split("-"):
            ft = fold(st)
            if len(ft) >= 4 and ft not in FR_STOPWORDS and not re.match(r"^b\d+c\d+$", ft):
                tokens.add(ft)
    return phrases, tokens


def _text_matches(phrases, tokens, padded_text, text_words):
    for t in tokens:
        if t in text_words:
            return True
    for ph in phrases:
        if f" {ph} " in padded_text:
            return True
    return False


def filter_registry(full_reg, chapter_text, pov, places_dict=None, houses_dict=None):
    """Filtre le registre complet sur les entités réellement pertinentes pour ce chapitre."""
    places_dict = places_dict or {}
    houses_dict = houses_dict or {}

    folded = fold(chapter_text)
    padded_text = f" {re.sub(r'[^a-z0-9]+', ' ', folded).strip()} "
    text_words = set(padded_text.split())
    pov_key = fold(pov)
    pov_ctx = full_reg.get("last_by_pov", {}).get(pov_key, {})
    pov_recent_chars = set(pov_ctx.get("characters", []))
    pov_recent_places = set(pov_ctx.get("places", []))

    # 1. Personnages
    filtered_chars = {}
    all_chars = full_reg.get("characters", {})
    for cid, info in all_chars.items():
        phrases, tokens = _extract_match_keys(info.get("names", []), cid)
        matched = (
            cid in pov_recent_chars
            or (pov_key and pov_key in tokens)
            or _text_matches(phrases, tokens, padded_text, text_words)
        )
        if matched:
            compact_entry = {
                "names": info.get("names", [])[:4],
                "last_role": info.get("last_role", ""),
            }
            if "now_known_as" in info:
                compact_entry["now_known_as"] = info["now_known_as"]
            filtered_chars[cid] = compact_entry

    # Suivre les cibles de now_known_as si la source a matché
    for info in list(filtered_chars.values()):
        tgt = info.get("now_known_as")
        if tgt and tgt in all_chars and tgt not in filtered_chars:
            t_info = all_chars[tgt]
            filtered_chars[tgt] = {
                "names": t_info.get("names", [])[:4],
                "last_role": t_info.get("last_role", ""),
            }

    # 2. Lieux
    filtered_places = {}
    all_places = full_reg.get("places", {})
    for pid, pinfo in all_places.items():
        p_meta = places_dict.get(pid, {})
        names = list(dict.fromkeys([pinfo.get("name", ""), *pinfo.get("names", []), p_meta.get("name", "")]))
        phrases, tokens = _extract_match_keys(names, pid)
        if pid in pov_recent_places or _text_matches(phrases, tokens, padded_text, text_words):
            entry = {"name": pinfo.get("name") or pid}
            if pinfo.get("region"):
                entry["region"] = pinfo["region"]
            if pinfo.get("parent"):
                entry["parent"] = pinfo["parent"]
            filtered_places[pid] = entry

    # Inclure aussi le parent direct d'un lieu retenu pour aider à l'ancrage
    for entry in list(filtered_places.values()):
        par = entry.get("parent")
        if par and par in all_places and par not in filtered_places:
            pinfo = all_places[par]
            filtered_places[par] = {"name": pinfo.get("name") or par}

    # 3. Maisons
    filtered_houses = set()
    ctrl_houses = {v.get("house") for v in full_reg.get("regions_control", {}).values() if v.get("house")}
    for hid in full_reg.get("houses", []):
        hname = houses_dict.get(hid, {}).get("name", "")
        phrases, tokens = _extract_match_keys([hname, hid.replace("-", " ")], hid)
        if hid in ctrl_houses or _text_matches(phrases, tokens, padded_text, text_words):
            filtered_houses.add(hid)

    compact = {
        "characters": filtered_chars,
        "places": filtered_places,
        "houses": sorted(filtered_houses),
        "regions_control": full_reg.get("regions_control", {}),
    }
    if pov_ctx.get("places"):
        compact["pov_last_places"] = pov_ctx["places"]

    full_json_chars = len(json.dumps({
        "characters": all_chars,
        "houses": full_reg.get("houses", []),
        "places": sorted(all_places.keys()),
        "regions_control": full_reg.get("regions_control", {}),
    }, ensure_ascii=False, indent=1))
    compact_json_chars = len(json.dumps(compact, ensure_ascii=False, separators=(",", ":")))

    stats = {
        "full_chars_count": len(all_chars),
        "compact_chars_count": len(filtered_chars),
        "full_places_count": len(all_places),
        "compact_places_count": len(filtered_places),
        "full_houses_count": len(full_reg.get("houses", [])),
        "compact_houses_count": len(filtered_houses),
        "full_registry_bytes": full_json_chars,
        "compact_registry_bytes": compact_json_chars,
        "full_est_tokens": round(full_json_chars / 3.8),
        "compact_est_tokens": round(compact_json_chars / 3.8),
    }
    return compact, stats


def _parse_ref(val):
    if isinstance(val, int) and not isinstance(val, bool):
        return val
    if isinstance(val, str):
        m = re.match(r"^[Pp]?0*(\d+)$", val.strip())
        if m:
            return int(m.group(1))
    if isinstance(val, list) and val:
        return _parse_ref(val[0])
    return None


def hydrate_extraction(raw_obj, chapter_meta, sentences):
    """Hydrate un JSON compact (utilisant 'ref') en extraction complète avec 'quote' exact."""
    data = dict(raw_obj) if isinstance(raw_obj, dict) else {}
    data["id"] = chapter_meta["id"]
    data["book"] = chapter_meta["book"]
    data["chapter"] = chapter_meta["chapter"]
    data["pov"] = chapter_meta["pov"]
    if not data.get("pov_label"):
        data["pov_label"] = chapter_meta["pov"]

    for list_key in ("locations", "characters", "facts", "houses", "control", "omens", "reader_inferences", "identity_links", "kinship"):
        if list_key not in data or data[list_key] is None:
            data[list_key] = []

    if "movement" not in data:
        data["movement"] = None

    ref_errors = []
    n_sents = len(sentences)

    for section in QUOTE_SECTIONS:
        cleaned = []
        for idx_item, item in enumerate(data.get(section, [])):
            if not isinstance(item, dict):
                continue
            obj = dict(item)
            ref_val = obj.pop("ref", obj.pop("quote_ref", None))
            if ref_val is not None:
                p_idx = _parse_ref(ref_val)
                if p_idx is None or p_idx < 1 or p_idx > n_sents:
                    ref_errors.append(f"{section}[{idx_item}]: ref invalide ({ref_val}, max={n_sents})")
                else:
                    obj["quote"] = sentences[p_idx - 1]
            cleaned.append(obj)
        data[section] = cleaned

    # Nettoyer les champs nuls/optionnels superflus pour correspondre au format canonique
    for loc in data["locations"]:
        if loc.get("note") in (None, ""):
            loc.pop("note", None)
    for c in data["characters"]:
        if c.get("kind") in (None, ""):
            c.pop("kind", None)
    for h in data["houses"]:
        if h.get("seat") in (None, ""):
            h.pop("seat", None)
    for k in data["kinship"]:
        if k.get("note") in (None, ""):
            k.pop("note", None)
        if not k.get("rumeur"):
            k.pop("rumeur", None)

    return data, ref_errors


def validate_extraction_obj(e, chapter_obj, order_map, places_dict):
    """Validation stricte en mémoire équivalente à pipeline/validate.py (sans spoiler dans les logs)."""
    cid = e.get("id", chapter_obj["id"])
    text = norm(chapter_obj["text"])
    cur_order = order_map[cid]
    errors = []
    warnings = []

    for k in REQUIRED_FIELDS:
        if k not in e:
            errors.append(f"champ manquant : {k}")

    ids = {c.get("id") for c in e.get("characters", []) if isinstance(c, dict) and c.get("id")}

    for k in ("locations", "facts", "houses", "omens", "control"):
        for idx_item, x in enumerate(e.get(k, [])):
            q = x.get("quote", "")
            if not q:
                errors.append(f"citation absente ({k}[{idx_item}])")
            elif norm(q) not in text:
                errors.append(f"citation introuvable dans le chapitre ({k}[{idx_item}])")
            elif len(q.split()) > 25:
                warnings.append(f"citation de plus de 25 mots ({k}[{idx_item}])")

    for idx_item, x in enumerate(e.get("facts", [])):
        if x.get("subject") not in ids:
            errors.append(f"sujet absent de characters (facts[{idx_item}])")
        if x.get("type") not in FACT_TYPES:
            errors.append(f"type de fait inconnu (facts[{idx_item}])")

    for idx_item, x in enumerate(e.get("control", [])):
        if x.get("region") not in GEO_REGIONS:
            errors.append(f"région inconnue (control[{idx_item}])")

    for l in e.get("locations", []):
        if l.get("place_id") not in places_dict:
            warnings.append(f"lieu sans coordonnées dans data/places.json : {l.get('place_id')}")

    mv = e.get("movement") or {}
    if isinstance(mv, dict):
        for k in ("from", "to"):
            if mv.get(k) and mv[k] not in places_dict:
                warnings.append(f"movement.{k} absent de data/places.json : {mv[k]}")

    for r in e.get("reader_inferences", []):
        for ev in r.get("evidence", []):
            if order_map.get(ev, 10**9) > cur_order:
                errors.append(f"déduction appuyée sur un chapitre futur : {ev}")

    for idx_item, l in enumerate(e.get("kinship", [])):
        if l.get("rel") not in KIN_RELS:
            errors.append(f"kinship.rel inconnue (kinship[{idx_item}])")
        if norm(l.get("quote", "")) not in text:
            errors.append(f"kinship sans citation du chapitre (kinship[{idx_item}])")

    for idx_item, l in enumerate(e.get("identity_links", [])):
        if norm(l.get("quote", "")) not in text:
            errors.append(f"identity_link sans citation du chapitre courant (identity_links[{idx_item}])")

    if not any(c.get("role", "").startswith("POV") for c in e.get("characters", [])) and chapter_obj.get("kind") == "pov":
        warnings.append("aucun personnage marqué POV")

    return errors, warnings


def load_geo_location_index(root):
    """Charge l'index des lieux anglais de got_locations.geojson et lands-of-ice-and-fire.topojson."""
    index = {}
    geo_path = Path(root) / "data" / "raw" / "got_locations.geojson"
    if geo_path.exists():
        data = json.load(open(geo_path, encoding="utf-8"))
        for feat in data.get("features", []):
            name = (feat.get("properties") or {}).get("name")
            if name:
                index[fold(name)] = {"map": name, "source": "got_locations"}

    topo_path = Path(root) / "data" / "raw" / "lands-of-ice-and-fire.topojson"
    if topo_path.exists():
        topo = json.load(open(topo_path, encoding="utf-8"))
        for g in topo.get("objects", {}).get("places", {}).get("geometries", []):
            name = (g.get("properties") or {}).get("name")
            if name and fold(name) not in index:
                index[fold(name)] = {"map": name, "source": "loiaf"}
    return index


def suggest_place_maps(extraction, places_dict, root, geo_index=None):
    """Propose des correspondances géographiques pour les place_id absents de places.json."""
    geo_index = geo_index if geo_index is not None else load_geo_location_index(root)
    suggestions = {}
    candidates = []
    for loc in extraction.get("locations", []):
        pid = loc.get("place_id")
        if pid and pid not in places_dict:
            candidates.append((pid, loc.get("name", pid)))
    mv = extraction.get("movement") or {}
    for k in ("from", "to"):
        pid = mv.get(k)
        if pid and pid not in places_dict:
            candidates.append((pid, pid.replace("-", " ")))

    for pid, label in candidates:
        if pid in suggestions:
            continue
        for cand_str in (label, pid.replace("-", " ")):
            fc = fold(cand_str)
            if fc in geo_index:
                suggestions[pid] = {
                    "name": label,
                    "map": geo_index[fc]["map"],
                    "source": geo_index[fc]["source"],
                }
                break
        if pid not in suggestions:
            suggestions[pid] = {"name": label, "map": None, "source": None}
    return suggestions
