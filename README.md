# NEKO OPS

Jeu d'infiltration en vue de dessus : un chat opérateur des forces spéciales s'infiltre
dans dix installations militaires, récupère un document confidentiel et ressort sans se
faire capturer. Implémentation web (HTML5 / Canvas 2D, sans dépendance ni build), jouable
au clavier, à la manette et au tactile.

**Jouer :** ouvrez la page GitHub Pages du dépôt (onglet *Actions* → workflow
*Deploy to GitHub Pages* pour l'URL), ou en local :

```bash
npm start          # sert le dossier sur http://localhost:8080
```

## Contrôles

| PC | Action |
|---|---|
| `ZQSD` / `WASD` / flèches | Déplacement 8 directions |
| `Maj` | Sprint (bruit maximal) |
| `C` / `X` / `Espace` | Accroupi / allongé / debout |
| `E` | Action contextuelle : ramasser, assommer, frapper un mur, casier |
| Clic droit maintenu (ou `F`) | Viser la grenade IEM — relâcher pour lancer |
| `R` / `Échap` | Reprendre au checkpoint / pause |

Manette : stick gauche déplacement, `L3`/`LB` sprint, `A` posture, `B` debout, `X` action,
`RT` + stick droit visée IEM.

Tactile : joystick virtuel à gauche ; à droite sprint, posture, action contextuelle et IEM
(maintenir, glisser pour viser, relâcher pour lancer).

## Systèmes implémentés

- **Trois postures** — debout 100 % / accroupi 60 % / allongé 30 %, avec effets sur la
  vitesse, le rayon de bruit des pas et les possibilités de dissimulation et de
  franchissement (conduits, herbes hautes).
- **Vision** — cônes rendus en permanence, occultés par la géométrie selon la hauteur de la
  cible (une caisse basse ne masque que l'accroupi et l'allongé). Jauge de suspicion en deux
  temps : `?` puis `!`. Vitesse de remplissage modulée par la distance, la posture, le
  couvert et l'éclairage.
- **Ouïe** — chaque pas, sprint, coup au mur, assommage et impact d'IEM propage une onde
  circulaire ; les gardes se déplacent vers la source puis reprennent leur patrouille.
- **Traces au sol** — empreintes dans la neige et la boue, avec estompement progressif.
  Un garde qui les croise les remonte dans le sens du déplacement : outil de danger comme
  de diversion. Ramper laisse une trace différente.
- **Quatre états d'alerte** — patrouille, suspicion, alerte (convergence sur la dernière
  position connue), recherche (fouille des cachettes) puis retour à une patrouille durcie.
  La capture n'a lieu qu'au contact pendant l'alerte ; le niveau reprend au checkpoint.
- **Assommage par l'arrière**, définitif sur les premiers niveaux puis temporaire ; un corps
  découvert déclenche une phase de recherche.
- **Grenades IEM** — 3 par niveau, visée en arc, neutralisent caméras, portails et
  projecteurs 10 secondes dans leur rayon, et font du bruit à l'impact.
- **Checkpoints** à l'entrée et après la récupération du document.
- **HUD minimal** : état d'alerte, objectif courant, stock d'IEM, posture. Pas de mini-radar,
  pour valoriser l'observation.
- **Audio procédural** (WebAudio) : pas différenciés par surface, jingle de suspicion,
  sirène d'alerte, musique dynamique en trois couches pilotée par l'état d'alerte.

## Les 10 niveaux

| # | Environnement | Nouveauté |
|---|---|---|
| 1 | Camp d'entraînement | Tutoriel : postures, cônes, 2 sentinelles fixes |
| 2 | Entrepôt | Patrouilles en ligne, assommage, coups au mur |
| 3 | Base sous la neige | Empreintes, patrouilles en boucle |
| 4 | Complexe électronique | Caméras, portail, grenades IEM |
| 5 | Village boueux de nuit | Boue, zones d'ombre, patrouilles irrégulières |
| 6 | Base à étages | Labyrinthe, conduits (allongé obligatoire), binômes |
| 7 | Port militaire | Grandes zones ouvertes, projecteurs mobiles |
| 8 | Centre de communication | Forte densité de caméras, 4 portails pour 3 IEM |
| 9 | Forteresse enneigée | Neige + caméras + binômes, deux sorties |
| 10 | Quartier général | Toutes les mécaniques, exfiltration sous alerte durcie |

## Structure

```
index.html          page et HUD
styles.css          interface (responsive, safe-areas mobiles)
src/core/           moteur : entrées unifiées, audio procédural, utilitaires
src/game/           tuiles, grille (collisions, ligne de vue, A*), joueur, gardes,
                    dispositifs, monde, rendu, niveaux, machine à états
tools/              validateur de cartes (largeurs, accessibilité, placements)
```

## Vérifier les niveaux

```bash
npm test                       # valide les 10 cartes
node tools/validate-levels.mjs --print 6   # affiche une carte annotée
```

Le validateur contrôle la largeur des lignes, la fermeture des bordures, l'unicité des
marqueurs, l'accessibilité du document et des sorties depuis le départ (conduits et
portails compris), le placement des gardes, caméras, projecteurs et portails, et signale
les départs trop exposés.
