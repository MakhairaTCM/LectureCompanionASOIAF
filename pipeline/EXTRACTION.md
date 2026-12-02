# Consigne d'extraction d'un chapitre

Tu produis `data/extractions/<ID>.json` pour un seul chapitre, à partir de deux fichiers :

- `work/<ID>.txt` : le texte du chapitre (édition française) ;
- `work/registry.json` : ce que les extractions **précédentes** ont établi (identifiants des personnages, noms déjà vus, maisons, lieux, régions tenues).

## Règle absolue : rien d'autre que le texte

Tu connais peut-être la saga. **Fais comme si tu ne la connaissais pas.** Le compagnon sert à un lecteur qui ne doit rien apprendre de la suite.

- Chaque fait, lieu, maison, présage et contrôle de région s'appuie sur une **citation exacte** du chapitre (copiée mot pour mot, 25 mots maximum). Le script de validation rejette toute citation introuvable.
- N'écris jamais un nom, un lien de parenté, une identité, un titre ou une interprétation que le texte de ce chapitre ou le registre n'établit pas. Un personnage non nommé reste « le déserteur », « la sœur de Catelyn », etc.
- Les identifiants (`id`) se construisent **uniquement** à partir des noms donnés dans le texte (`mormont`, pas un prénom que le texte n'a pas encore donné). Réutilise l'id du registre quand le texte désigne clairement le même personnage.
- Si le texte établit qu'un personnage déjà connu sous un id est en fait un autre (nom révélé, déguisement levé), ajoute un `identity_links` avec la citation qui l'établit. Jamais avant.
- Une interprétation symbolique, une théorie de lecteur ou un sens caché ne va pas dans `facts`. Ce que le lecteur peut déduire en recoupant des indices déjà donnés va dans `reader_inferences` (masqué par défaut dans le site), avec les chapitres sources, tous antérieurs ou égaux au chapitre courant.
- Ce que croit un personnage sans que le texte le confirme est une `rumeur`, attribuée : « Selon Robb, … ».
- Prophéties, rêves, visions, présages : dans `omens`, jamais dans `facts`.

## Schéma

```json
{
  "id": "B1C03", "book": 1, "chapter": 3, "pov": "Daenerys", "pov_label": "Daenerys",
  "summary_short": "2 phrases maximum, ce qu'il faut retenir.",
  "summary": "Un paragraphe de 6 à 10 phrases, au présent, sans citation, sans rien annoncer de la suite.",
  "locations": [
    {"place_id": "slug-du-lieu", "name": "Nom tel que dans le texte", "role": "principal|destination|mentionné|souvenir",
     "precision": "exacte|zone", "note": "optionnel", "quote": "…"}
  ],
  "movement": {"character": "id du POV", "from": "place_id", "to": "place_id", "note": "…"} ou null,
  "characters": [
    {"id": "slug", "name": "nom tel qu'employé ici", "present": true, "role": "POV | rôle dans ce chapitre", "kind": "groupe (optionnel)"}
  ],
  "facts": [
    {"subject": "id de characters", "type": "trait|relation|événement|statut|rumeur", "text": "phrase autonome", "quote": "…"}
  ],
  "houses": [ {"id": "slug", "fact": "…", "quote": "…", "seat": "place_id (seulement si la citation l'établit)"} ],
  "control": [ {"region": "voir liste", "house": "slug", "holder": "id", "text": "…", "quote": "…"} ],
  "omens": [ {"text": "…", "quote": "…"} ],
  "reader_inferences": [ {"text": "…", "subjects": ["id"], "evidence": ["B1C00", "B1C01"], "note": "…"} ],
  "identity_links": [ {"from": "ancien id", "to": "id", "text": "…", "quote": "…"} ],
  "kinship": [ {"a": "id", "rel": "parent|conjoint|fiance|fratrie", "b": "id", "note": "bâtard|demi|veuf|…", "rumeur": true, "text": "…", "quote": "…"} ]
}
```

- `kinship` : liens de parenté que le texte établit (parent = a est le père ou la mère de b). Rien de déduit d'ailleurs ; un lien affirmé sans confirmation a `"rumeur": true`. Les arbres généalogiques du site en sont construits, chapitre par chapitre.
- Le personnage POV a `"role": "POV, …"`.
- `facts` couvre tous les personnages présents qui reçoivent une information nouvelle (âge, apparence, titre, relation, ce qu'ils font, ce qui leur arrive). Pas de redite d'un fait déjà établi, sauf s'il change.
- `control.region` : `royaume` (qui règne), `nord`, `conflans`, `iles-de-fer`, `dorne`, `terres-orage`, `val`, `ouest`, `terres-couronne`, `bief`, `nouveau-don`, `don-brandon`, `au-dela-du-mur`, `essos`. N'ajoute une entrée que si le texte dit explicitement qui tient ou gouverne la région, ou qu'elle change de mains.
- `movement` : seulement si le POV se déplace dans le chapitre.

## Nouveaux lieux

Pour chaque `place_id` absent de `data/places.json`, ajoute une entrée :
- si le lieu existe dans `data/raw/got_locations.geojson` (noms anglais), `"map": "<nom anglais>"` ;
- sinon `"lonlat": [lon, lat]` approximatif (même repère que le geojson) et, si le texte reste vague, `"r"` en degrés pour une zone.
Pour un lieu situé à l'intérieur d'un château ou d'une ville déjà connu (salle, tour, quartier, cour…), donne plutôt `"parent": "<place_id du château ou de la ville>"` : il sera dessiné sur son parent.
Donne `"region"` (id de la liste ci-dessus) et `"kind"` (chateau, ville, zone, ile…). Le nom affiché reste le nom français du texte.

## Après l'écriture

```
python pipeline/validate.py data/extractions/<ID>.json
```
Corrige jusqu'à 0 erreur. N'affiche jamais le texte du chapitre dans le terminal.

## Exemple

Voir `data/extractions/B1C01.json` (Bran I) : déserteur non nommé, déduction du lecteur séparée, présages à part, contrôle du Nord appuyé sur une citation.
