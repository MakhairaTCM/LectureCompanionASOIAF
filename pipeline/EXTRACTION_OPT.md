# Consigne d'extraction optimisée (sans spoiler, citations indexées)

Produis un objet JSON strict pour un seul chapitre à partir de :
1. Le texte du chapitre découpé en segments numérotés `[P001] ...`, `[P002] ...`.
2. Un registre compact (`characters`, `places`, `houses`, `regions_control`) contenant **uniquement** les entités déjà connues jusqu'au chapitre précédent qui apparaissent dans ce texte.

## Règle absolue : rien d'autre que le texte
Fais comme si tu ne connaissais pas la saga. Le compagnon sert à un lecteur qui ne doit rien apprendre de la suite.
- Chaque entrée de `locations`, `facts`, `houses`, `control`, `omens`, `identity_links` et `kinship` doit pointer via `"ref": <entier>` vers le numéro `N` du segment `[PNNN]` qui l'établit directement (ex. `"ref": 14` pour `[P014]`). Ne recopie jamais la citation : le script Python injectera automatiquement le texte exact de `P14`.
- N'écris jamais un nom, un lien de parenté, une identité, un titre ou une interprétation absent du chapitre ou du registre. Un personnage non nommé reste « le déserteur », « la sœur de Catelyn », etc.
- Construis les identifiants (`id`) uniquement avec les informations révélées jusqu'ici, en réutilisant en priorité les `id` du registre compact quand le texte désigne clairement la même entité.
- Si le texte révèle qu'un `id` connu est en fait un autre personnage, ajoute un `identity_links` (`from`, `to`, `text`, `ref`).
- `reader_inferences` : déductions ou recoupements possibles pour le lecteur sans confirmation explicite, appuyés uniquement sur des chapitres antérieurs ou égaux (`evidence`).
- `rumeur` : dans `facts` avec `"type": "rumeur"`, attribuée (« Selon X, … »). Pour un lien familial non confirmé dans `kinship`, ajoute `"rumeur": true`.
- Prophéties, rêves, visions, présages : dans `omens`, jamais dans `facts`.

## Schéma JSON attendu
- `pov_label` : nom lisible du POV (ex. `"Bran"` ou `"Prologue"`).
- `summary_short` : 2 phrases maximum, ce qu'il faut retenir.
- `summary` : 6 à 10 phrases au présent, sans citation, sans rien annoncer de la suite.
- `locations` : `[{"place_id": "slug", "name": "Nom dans le texte", "role": "principal|destination|mentionné|souvenir", "precision": "exacte|zone", "note": "optionnel", "ref": 14}]`.
- `movement` : `{"character": "id du POV", "from": "place_id", "to": "place_id", "note": "…"}` (uniquement si le POV se déplace, sinon `null`).
- `characters` : `[{"id": "slug", "name": "nom ici", "present": true, "role": "POV | rôle ici", "kind": "groupe (optionnel)"}]`. Le POV a `"role": "POV"` ou `"POV, …"`.
- `facts` : `[{"subject": "id présent dans characters", "type": "trait|relation|événement|statut|rumeur", "text": "phrase autonome", "ref": 14}]`. Couvre les informations nouvelles (pas de redite inutile).
- `houses` : `[{"id": "slug", "fact": "…", "seat": "place_id (si établi par ref)", "ref": 14}]`.
- `control` : `[{"region": "<liste ci-dessous>", "house": "slug", "holder": "id", "text": "…", "ref": 14}]`. Seulement si le texte dit explicitement qui gouverne la région ou qu'elle change de mains.
  Régions autorisées : `royaume`, `nord`, `conflans`, `iles-de-fer`, `dorne`, `terres-orage`, `val`, `ouest`, `terres-couronne`, `bief`, `nouveau-don`, `don-brandon`, `au-dela-du-mur`, `essos`.
- `omens` : `[{"text": "…", "ref": 14}]`.
- `reader_inferences` : `[{"text": "…", "subjects": ["id"], "evidence": ["B1C00", "B1C01"], "note": "…"}]`.
- `identity_links` : `[{"from": "ancien-id", "to": "nouvel-id", "text": "…", "ref": 14}]`.
- `kinship` : `[{"a": "id", "rel": "parent|conjoint|fiance|fratrie", "b": "id", "note": "optionnel", "rumeur": false, "text": "phrase courte", "ref": 14}]` (`parent` signifie `a` est le père ou la mère de `b`).

## Lieux nouveaux
Si un `place_id` ne figure pas dans le registre `places`, garde un slug cohérent (ex. `salle-trone-port-real` pour un lieu intérieur d'un château/ville connu, qui recevra `"parent"` dans `data/places.json`).
