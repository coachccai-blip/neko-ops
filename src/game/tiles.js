// Définition des tuiles. La grille ASCII des niveaux est traduite ici.
//
// Hauteurs pour l'occultation : 0 = allongé, 1 = accroupi, 2 = debout,
// 3 = perché sur une caisse (le chat grimpe, personne d'autre).
// `blocksSightUpTo` = hauteur maximale de cible que la tuile masque.
//   -1 : ne masque jamais (sol)   0 : masque une cible allongée
//    1 : masque allongé + accroupi (caisse basse, muret)
//    2 : masque jusqu'à debout (caisse haute — on voit par-dessus une fois perché)
//    3 : masque tout (mur, portail fermé, casier)

export const TILE = 34; // taille d'une tuile en pixels monde
export const HEIGHT = { PRONE: 0, CROUCH: 1, STAND: 2, PERCHED: 3 };

export const T = {
  FLOOR: 0, WALL: 1, HIGH: 2, LOW: 3, DUCT: 4, GRASS: 5,
  SHADOW: 6, SNOW: 7, MUD: 8, METAL: 9, GATE: 10, LOCKER: 11, EXIT: 12, WOOD: 13,
};

export const CHAR_TO_TILE = {
  '.': T.FLOOR, ' ': T.FLOOR,
  '#': T.WALL,
  'H': T.HIGH,
  'c': T.LOW,
  'v': T.DUCT,
  'g': T.GRASS,
  's': T.SHADOW,
  'n': T.SNOW,
  'm': T.MUD,
  'M': T.METAL,
  'w': T.WOOD,
  'G': T.GATE,
  'L': T.LOCKER,
  'E': T.EXIT,
  // Marqueurs remplacés par du sol au chargement
  'S': T.FLOOR, 'D': T.FLOOR,
};

const def = (o) => Object.assign({
  solid: false,         // bloque le déplacement quelle que soit la posture
  proneOnly: false,     // franchissable uniquement allongé
  blocksSightUpTo: -1,
  surface: 'concrete',  // son des pas
  tracks: false,        // enregistre des empreintes
  conceal: 0,           // réduction de détection (0..1) quand on est dessus
  light: 0,             // luminosité ambiante additionnelle
  climbable: false,     // le chat peut se hisser dessus
}, o);

export const TILES = {
  [T.FLOOR]: def({ surface: 'concrete' }),
  [T.WALL]: def({ solid: true, blocksSightUpTo: 3 }),
  [T.HIGH]: def({ solid: true, blocksSightUpTo: 2, surface: 'wood', climbable: true }),
  [T.LOW]: def({ solid: true, blocksSightUpTo: 1 }),
  [T.DUCT]: def({ proneOnly: true, blocksSightUpTo: 1, surface: 'metal' }),
  [T.GRASS]: def({ surface: 'grass', conceal: 0.55 }),
  [T.SHADOW]: def({ surface: 'concrete', conceal: 0.45, light: -0.4 }),
  [T.SNOW]: def({ surface: 'snow', tracks: true }),
  [T.MUD]: def({ surface: 'mud', tracks: true }),
  [T.METAL]: def({ surface: 'metal' }),
  [T.WOOD]: def({ surface: 'wood' }),
  [T.GATE]: def({ solid: true, blocksSightUpTo: 3, surface: 'metal' }), // désactivable à l'IEM
  [T.LOCKER]: def({ solid: true, blocksSightUpTo: 3, surface: 'metal' }),
  [T.EXIT]: def({ surface: 'concrete' }),
};

/** La tuile bloque-t-elle la vue vers une cible de hauteur donnée ? */
export function blocksSight(tile, targetHeight, gateOpen) {
  if (tile === T.GATE && gateOpen) return false;
  return TILES[tile].blocksSightUpTo >= targetHeight;
}
