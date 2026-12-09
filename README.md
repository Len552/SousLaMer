# Planète Océan — site immersif (V3, entièrement 3D)

Le site raconte une descente au scroll, de la surface vers les profondeurs. Il ne contient aucune vidéo ni image : tout est modélisé et animé en code avec three.js.

- **Écran 1 et plongée** : le même que dans la première version (mer, horizon, titre flottant avec son reflet, passage sous la surface, regard vers la fenêtre de Snell), sans logo.
- **Cinq écrans minimalistes**, chacun avec un seul élément 3D et un texte :
  1. un poisson-clown dans une anémone rose ;
  2. un hippocampe enroulé sur une branche de gorgone ;
  3. une raie manta ;
  4. une méduse bioluminescente ;
  5. un billet qui entre par la droite en ondulant, puis se balance derrière le titre.
- **Même mécanique sur chaque écran** : l'animal entre, se fige en lévitation en chevauchant légèrement le texte, puis sort au scroll. Le texte, l'animal, le décor et les particules avancent à des vitesses différentes, ce qui crée la parallaxe.
- **La lumière baisse avec la profondeur.** À mesure qu'on descend, la bioluminescence prend le relais.
- **Survol** : les animaux réagissent au pointeur. Au survol, le billet s’illumine ; un clic sur le billet mène aux infos pratiques.
- **Le menu est volontairement inactif** ; seul son effet de verre liquide est visible.
- **Si la machine peine, la résolution s'adapte automatiquement.**

Pour voir le site, il suffit de servir le dossier avec n'importe quel hébergement statique (GitHub Pages, par exemple).

Pour ouvrir le site directement à une position de scroll donnée, ajouter `?s=` à l'adresse, avec une valeur en hauteurs d'écran. Par exemple, `?s=1.9` ouvre le poisson-clown et `?s=8.7` la méduse.

Les sources et licences sont détaillées dans `CREDITS.md`.
