# Compagnon de lecture du Trône de fer

Projet perso. Dépôt public, site publié sur GitHub Pages (non référencé) : https://makhairatcm.github.io/LectureCompanionASOIAF/
Site statique (`site/`) alimenté par des extractions JSON par chapitre (`data/extractions/`). Tout push sur `main` qui touche `site/` redéploie le site.

## Règles du projet

- **Aucun spoiler.** Le propriétaire est en cours de lecture. N'affiche jamais dans le terminal le texte d'un chapitre, ni un résumé, une fiche ou un fait d'un chapitre, sauf s'il le demande pour un chapitre précis. Les logs donnent des comptes (chapitres, erreurs), pas du contenu.
- N'utilise jamais ta connaissance de la saga, ni pour extraire, ni pour corriger, ni pour nommer des identifiants. Seuls le texte du chapitre et `work/registry.json` comptent. Voir `pipeline/EXTRACTION.md`.
- Ne committe jamais `books/`, `data/chapters.json` ni `work/` (texte des livres). Ils sont dans `.gitignore`. Le dépôt est public : vérifie `git status` avant chaque commit.
- Demande avant toute action git structurelle (nouvelle branche, rebase, push forcé).
- Teste sur un ou deux chapitres avant tout traitement en masse.

## Extraire les chapitres

Boucle, un chapitre à la fois, dans l'ordre :

1. `python pipeline/prepare.py next` donne l'id suivant (ou `TERMINE`).
2. `python pipeline/prepare.py <ID>` écrit `work/<ID>.txt` et `work/registry.json`.
3. Lis ces deux fichiers et `pipeline/EXTRACTION.md`, écris `data/extractions/<ID>.json`, complète `data/places.json` si besoin.
4. `python pipeline/validate.py data/extractions/<ID>.json` jusqu'à 0 erreur.
5. Tous les 10 chapitres : `python pipeline/build_site_data.py`, puis un commit `extraction <premier>-<dernier>`.

Si un chapitre échoue trois fois à la validation, note son id dans `work/a_revoir.txt` et passe au suivant **seulement** s'il n'est pas nécessaire au registre (sinon arrête-toi et signale-le).

## Commandes

- `python pipeline/split_epubs.py` : EPUB de `books/` → `data/chapters.json`
- `python pipeline/build_geo.py` : géographie → `site/data/geo.json` (à relancer seulement si la carte change)
- `python pipeline/build_site_data.py` : extractions → `site/data/companion.json`
- `python -m http.server -d site 8000` : site sur http://localhost:8000
