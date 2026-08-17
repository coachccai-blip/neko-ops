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
| Clic gauche maintenu (ou `G`) | Viser un caillou — relâcher pour lancer |
| Clic droit maintenu (ou `F`) | Viser la grenade IEM — relâcher pour lancer |
| `Tab` / `V` maintenu | Repérage : la caméra recule |
| `R` / `Échap` | Reprendre au checkpoint / pause |

Manette : stick gauche déplacement, `L3` sprint, `A` posture, `B` debout, `X` action,
`RT` + stick droit visée IEM, `LT` caillou, `LB` maintenu repérage.

Tactile : joystick virtuel à gauche ; à droite repérage (👁), caillou, posture, action
contextuelle et IEM (maintenir, glisser pour viser, relâcher pour lancer). Le sprint
s'obtient en poussant le joystick à fond. Le bouton posture fait défiler
debout → accroupi → allongé → debout à chaque appui, et son icône affiche la posture en cours.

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
  Un garde qui en croise une **remonte réellement la piste, empreinte après empreinte**,
  dans le sens du déplacement, jusqu'à son extrémité ; les empreintes déjà lues virent à
  l'ambre à l'écran. Couper sa trace sur un sol dur brise la piste — et une piste posée
  exprès mène le garde où l'on veut. Ramper laisse une trace plus large qu'il examine
  plus longtemps.
- **Cinq états d'alerte** — patrouille, suspicion, **pistage**, alerte (convergence sur la
  dernière position connue), recherche (fouille des cachettes) puis retour à une patrouille
  durcie.
- **Filets** — en alerte, les gardes tirent des filets lestés jusqu'à 11 tuiles. Le tir est
  bref mais télégraphié : 0,42 s de mise en joue (ligne rouge + réticule qui se resserre),
  puis le filet part à 560 px/s vers la position visée au moment du tir — moins de 0,4 s de
  vol sur 7 tuiles, et 1,9 à 3 s de rechargement. Il faut donc être **déjà en mouvement** :
  l'esquive latérale fonctionne en sprint, debout et accroupi, plus à plat ventre en terrain
  découvert. Sinon : mur plein pour bloquer le filet, ou IEM pour enrayer le lanceur 10 s.
  Pris au filet, la mission est perdue — on recommence au checkpoint ou au début du niveau.
- Capture au contact pendant l'alerte, ou au filet ; le niveau reprend au checkpoint.
- **Assommage par l'arrière**, définitif sur les premiers niveaux puis temporaire ; un corps
  découvert déclenche une phase de recherche — sauf si vous l'avez **traîné** jusqu'aux hautes
  herbes, à l'ombre, dans un conduit ou un casier. Traîner divise votre vitesse par deux.
- **Caillou** — lancer illimité (0,9 s de délai), visée en arc : il fait du bruit là où il
  tombe. C'est le seul outil qui choisit où les gardes vont regarder.
- **Perchoir** — le chat se hisse sur les caisses hautes (hauteur 3 dans le système
  d'occultation) : il voit par-dessus ce qui masque tout le monde, mais sa silhouette se
  détache et il est repéré 40 % plus vite. Marcher vers le vide fait sauter au sol, avec le
  bruit que ça implique.
- **Exfiltration en second acte** — prendre le document déclenche l'arrivée de renforts par
  l'entrée du niveau (1 à 3 selon la progression), durcit toutes les patrouilles et, à partir
  du niveau 3, lance une fouille immédiate. Le retour n'est jamais l'aller.
- **Repérage** — maintenir la touche recule la caméra et allonge l'anticipation : la phase
  « observer et planifier » devient jouable sans mini-radar.
- **Objectif secondaire** — un dossier facultatif est caché en zone défendue dans chaque
  niveau ; il vaut une grenade IEM de plus et un défi validé.
- **Défis par niveau** — fantôme (jamais repéré), sans les mains (aucun assommage), éclair
  (sous le temps par) et dossier secondaire, affichés au briefing et validés à l'arrivée.
- **Retours** — ralenti de 0,34 s et à-coup de zoom au moment de la détection ; flèches en
  bord d'écran vers les gardes hors-champ qui vous cherchent (et eux seuls : ce n'est pas
  un radar).
- **Grenades IEM** — 3 par niveau, visée en arc, neutralisent caméras, portails,
  projecteurs et lanceurs de filet 10 secondes dans leur rayon, et font du bruit à l'impact.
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
