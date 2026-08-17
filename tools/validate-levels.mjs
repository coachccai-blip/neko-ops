// Vérifie les cartes : largeur des lignes, marqueurs, accessibilité, placement des entités.
// Usage : node tools/validate-levels.mjs [--print N]
import { LEVELS } from '../src/game/levels.js';

const SOLID = new Set(['#', 'H', 'c', 'L']);
const PASS_PRONE = new Set(['v']);
let errors = 0, warnings = 0;

const err = (m) => { console.error('  ✗ ' + m); errors++; };
const warn = (m) => { console.warn('  ! ' + m); warnings++; };

LEVELS.forEach((lv, i) => {
  console.log(`\n[${String(i + 1).padStart(2, '0')}] ${lv.name}`);
  const rows = lv.map;
  const W = Math.max(...rows.map(r => r.length));
  const H = rows.length;

  rows.forEach((r, y) => {
    if (r.length !== W) err(`ligne ${y} : ${r.length} caractères au lieu de ${W}`);
  });

  const at = (x, y) => (y >= 0 && y < H && x >= 0 && x < rows[y].length) ? rows[y][x] : '#';
  const find = ch => { const out = []; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (at(x, y) === ch) out.push([x, y]); return out; };

  const spawn = find('S'), doc = find('D'), exits = find('E');
  if (spawn.length !== 1) err(`départ S : ${spawn.length} trouvé(s)`);
  if (doc.length !== 1) err(`document D : ${doc.length} trouvé(s)`);
  if (!exits.length) err('aucune sortie E');

  // bordure fermée
  for (let x = 0; x < W; x++) { if (at(x, 0) !== '#' || at(x, H - 1) !== '#') err(`bordure ouverte en x=${x}`); }
  for (let y = 0; y < H; y++) { if (at(0, y) !== '#' || at(W - 1, y) !== '#') err(`bordure ouverte en y=${y}`); }

  // accessibilité (le joueur peut ramper dans les conduits et ouvrir les portails à l'IEM)
  const canPass = (ch) => {
    if (ch === 'G') return (lv.emp || 0) > 0;
    if (PASS_PRONE.has(ch)) return true;
    return !SOLID.has(ch);
  };
  const flood = (sx, sy) => {
    const seen = new Set([sy * W + sx]);
    const q = [[sx, sy]];
    while (q.length) {
      const [x, y] = q.pop();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy, k = ny * W + nx;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H || seen.has(k)) continue;
        if (!canPass(at(nx, ny))) continue;
        seen.add(k); q.push([nx, ny]);
      }
    }
    return seen;
  };
  if (spawn.length === 1) {
    const reach = flood(spawn[0][0], spawn[0][1]);
    if (doc.length && !reach.has(doc[0][1] * W + doc[0][0])) err('document inaccessible depuis le départ');
    if (lv.intel && !reach.has(lv.intel[1] * W + lv.intel[0])) err('dossier secondaire inaccessible depuis le départ');
    const reachableExits = exits.filter(([x, y]) => reach.has(y * W + x));
    if (!reachableExits.length) err('aucune sortie accessible depuis le départ');
    else if (reachableExits.length < exits.length) warn(`${exits.length - reachableExits.length} tuile(s) de sortie isolée(s)`);
    // surface jouable
    const total = reach.size;
    if (total < 120) warn(`zone jouable réduite (${total} tuiles)`);
    console.log(`  · ${W}×${H}, ${total} tuiles accessibles, ${exits.length} tuile(s) de sortie`);
  }

  // entités
  const checkTile = (x, y, label, allowSolid = false) => {
    const ch = at(x, y);
    if (x < 0 || y < 0 || x >= W || y >= H) { err(`${label} hors carte (${x},${y})`); return; }
    if (!allowSolid && SOLID.has(ch)) err(`${label} dans un obstacle '${ch}' en (${x},${y})`);
  };
  (lv.guards || []).forEach((g, gi) => {
    (g.p || []).forEach(([x, y], pi) => checkTile(x, y, `garde ${gi} point ${pi}`));
    if (!g.p || !g.p.length) err(`garde ${gi} sans position`);
  });
  // Le départ doit laisser au joueur le temps d'observer
  if (spawn.length === 1) {
    const [sxT, syT] = spawn[0];
    (lv.guards || []).forEach((g, gi) => {
      const si = Math.min(g.start || 0, g.p.length - 1);
      const [gx, gy] = g.p[si];
      const d = Math.hypot(gx - sxT, gy - syT);
      if (d < 6) warn(`garde ${gi} démarre à ${d.toFixed(1)} tuiles du départ`);
      // Le départ est-il déjà dans son cône ?
      const nxt = g.p[(si + 1) % g.p.length];
      const facing = g.p.length > 1
        ? Math.atan2(nxt[1] - gy, nxt[0] - gx)
        : (g.dir ?? -90) * Math.PI / 180;
      const toSpawn = Math.atan2(syT - gy, sxT - gx);
      let diff = Math.abs(((toSpawn - facing + Math.PI) % (2 * Math.PI)) - Math.PI);
      const half = ((g.fov ?? 78) / 2 + (g.scan ?? 0)) * Math.PI / 180;
      if (d < (g.range ?? 8.5) && diff < half) warn(`garde ${gi} regarde vers le départ (${d.toFixed(1)} tuiles)`);
    });
    (lv.cameras || []).forEach((c, ci) => {
      const d = Math.hypot(c.x - sxT, c.y - syT);
      if (d < (c.range ?? 7)) warn(`caméra ${ci} couvre potentiellement le départ (${d.toFixed(1)} tuiles)`);
    });
  }

  if (lv.intel) checkTile(lv.intel[0], lv.intel[1], 'dossier secondaire');
  (lv.cameras || []).forEach((c, ci) => checkTile(c.x, c.y, `caméra ${ci}`, true));
  (lv.projectors || []).forEach((p, pi) => (p.path || []).forEach(([x, y], k) => checkTile(x, y, `projecteur ${pi} point ${k}`)));
  (lv.gates || []).forEach((g, gi) => (g.tiles || []).forEach(([x, y]) => {
    if (at(x, y) !== 'G') err(`portail ${gi} : la tuile (${x},${y}) est '${at(x, y)}' et non 'G'`);
  }));
  // Tous les 'G' de la carte doivent être déclarés
  find('G').forEach(([x, y]) => {
    const declared = (lv.gates || []).some(g => g.tiles.some(([tx, ty]) => tx === x && ty === y));
    if (!declared) err(`tuile portail (${x},${y}) non déclarée dans "gates"`);
  });
});

const arg = process.argv.indexOf('--print');
if (arg > -1) {
  const n = parseInt(process.argv[arg + 1], 10) - 1;
  console.log('\n' + LEVELS[n].map.map((r, y) => String(y).padStart(2, ' ') + ' ' + r).join('\n'));
  console.log('   ' + Array.from({ length: LEVELS[n].map[0].length }, (_, i) => i % 10).join(''));
}

console.log(`\n${errors} erreur(s), ${warnings} avertissement(s)`);
process.exit(errors ? 1 : 0);
