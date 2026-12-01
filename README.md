# Compagnon du Trône de fer

Carte interactive et compagnon de lecture de *A Song of Ice and Fire*, chapitre par chapitre, sans spoiler.

On choisit un livre et un chapitre. La carte montre ce qu'on sait **à ce moment-là** : régions colorées par la maison qui les tient (si le texte l'a dit), sièges des maisons connues, lieux déjà mentionnés, trajet du personnage POV. Le panneau donne le résumé du chapitre, les personnages avec ce qu'on sait d'eux jusqu'ici, les maisons, et la chronologie des événements.

- Présages et prophéties : affichés, désactivables dans *Options*.
- Déductions du lecteur : masquées par défaut, activables dans *Options*.
- Dernier chapitre lu : verrouille les chapitres suivants dans le sélecteur.

## Le site

En ligne : https://makhairatcm.github.io/LectureCompanionASOIAF/ (redéployé à chaque push sur `main` qui modifie `site/`).

En local :

```
python -m http.server -d site 8000
```
puis http://localhost:8000. L'adresse garde le chapitre : `#B3C28`.

## Structure

```
books/                 EPUB (non versionnés)
data/chapters.json     chapitres découpés, avec texte (non versionné)
data/extractions/      une extraction JSON par chapitre (versionné)
data/places.json       lieux → coordonnées
data/houses.json       couleurs des maisons
data/raw/              géographie source (CC BY-NC-SA 3.0)
pipeline/              scripts Python + consigne d'extraction
site/                  le site statique (index.html, app.js, style.css, data/)
```

## Remplir les 225 chapitres

Avec Claude Code dans ce dossier : « Traite les chapitres suivants en suivant CLAUDE.md ». Le détail est dans `CLAUDE.md` et `pipeline/EXTRACTION.md`. Chaque extraction est validée : toute citation doit exister mot pour mot dans le chapitre, aucune déduction ne peut s'appuyer sur un chapitre futur.

Dépendances : `pip install beautifulsoup4 lxml shapely scipy numpy`.

## Ajouter A Feast for Crows / A Dance with Dragons

Déposer l'intégrale 4 (ou 5) dans `books/`, vérifier le motif de fichier dans `pipeline/split_epubs.py`, relancer `split_epubs.py`, puis la boucle d'extraction reprend où elle s'était arrêtée.

## Crédits

Géographie : *A Song of Ice and Fire Speculative World Map*, par cadaei, theMountainGoat et Tear, licence CC BY-NC-SA 3.0, modifiée (projection, simplification, provinces générées). Univers et lieux © George R. R. Martin. Projet personnel non commercial.
