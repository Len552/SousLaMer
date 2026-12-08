# Planète Océan — site immersif (V2)

Le site raconte une descente au scroll en 7 écrans, de la surface jusqu'aux rochers des profondeurs. Il n'utilise ni 3D ni bibliothèque : tout tient dans un seul canvas WebGL2 (`js/main.js` et `js/shaders.js`).

- Les vidéos sont légères (environ 4 Mo pour l'ensemble). Elles sont encodées en niveaux de gris et recolorées en direct dans la palette : #010310, #081675, #0021FF, #86ACFF, #FF00F6, #B2FF00.
- Seules les vidéos de l'écran en cours sont lues ; les autres sont mises en pause.
- Si la machine peine, la résolution s'adapte automatiquement.
- Le menu est volontairement inactif. Son verre liquide est rendu dans le shader final.
- Les textes des écrans sont rendus dans la scène, et une copie reste dans le HTML pour l'accessibilité.

Pour voir le site, il suffit de servir le dossier avec n'importe quel hébergement statique (GitHub Pages, par exemple).

Pour ouvrir le site directement à une position de scroll donnée, ajouter `?s=` à l'adresse, avec une valeur entre 0 et 10 : par exemple `?s=4.7`.

Les sources et licences sont détaillées dans `CREDITS.md`.
