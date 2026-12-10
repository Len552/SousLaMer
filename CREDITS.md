# Crédits et licences

## Éléments créés pour ce projet
Tout le visuel est généré par le code de ce dépôt. Le site ne contient aucune photo, aucune vidéo, aucune image et aucun son extérieurs.
- **Océan, ciel, titre flottant, rayons de lumière** : shader original (`js/shaders.js`).
- **Poisson-clown, anémone, hippocampe, branche de gorgone, raie manta, méduse, billet, éléments bioluminescents, particules** : géométries et matières procédurales originales (`js/species.js`).
- **Pictogrammes d’interface** : dessinés à la main en SVG pour ce projet (`index.html`), aucune bibliothèque d’icônes tierce.
- **Titre « PLANÈTE OCÉAN » et billet** : composés en Inter.
- **Logotype et favicon** : dessin original du projet (cercle et vagues, `assets/favicon.svg`), animation de remplissage en SVG/CSS.
- **Ambiance sonore** : composition originale générée en direct par le navigateur (Web Audio, `js/sound.js`) : nappes aux harmonies aléatoires, notes cristallines en échos, courants, houle, grondement, bourdon grave qui descend d'écran en écran, bruitages propres à chaque écran (crépitement du récif, herbier, battements d'ailes, scintillement, sonar), bulles jouées en même temps que celles du pointeur et petits motifs au survol des animaux. Aucun fichier audio, aucun morceau ni échantillon extérieur.

## Bibliothèque
three.js (r170), © 2010-2024 three.js authors, licence MIT. Copie locale dans `vendor/three.custom.min.js` : seules les parties utilisées par le site (moteur, post-production, BufferGeometryUtils), regroupées et minifiées avec esbuild.

## Typographie
Inter, de Rasmus Andersson et The Inter Project Authors, sous licence SIL Open Font License 1.1 (`assets/fonts/OFL.txt`). La police est hébergée avec le site, depuis le paquet `@fontsource/inter`, réduite aux caractères latins et français utilisés (sous-ensemble créé avec fontTools, autorisé par la licence OFL).

## Ce que le site ne reprend pas
Le site ne reprend aucun élément de l'Atelier des Lumières ni de Culturespaces : ni logo, ni typographie, ni image, ni texte d'infos pratiques, ni lien.
