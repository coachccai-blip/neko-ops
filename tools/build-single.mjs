// Assemble le jeu en un seul fichier HTML autonome (aucune requête réseau).
// Utile pour jouer hors ligne, partager le jeu ou l'héberger n'importe où.
//   node tools/build-single.mjs [sortie.html]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2] || resolve(root, 'neko-ops.html');

// Ordre de dépendances (les modules n'ont pas de collision de noms au niveau racine).
const MODULES = [
  'src/core/util.js',
  'src/core/audio.js',
  'src/core/input.js',
  'src/game/tiles.js',
  'src/game/grid.js',
  'src/game/player.js',
  'src/game/guard.js',
  'src/game/devices.js',
  'src/game/levels.js',
  'src/game/world.js',
  'src/game/render.js',
  'src/game/game.js',
  'src/main.js',
];

const strip = (src) => src
  .replace(/^\s*import\s[^;]*?;\s*$/gm, '')          // retire les imports
  .replace(/^export\s+(const|let|function|class|async)/gm, '$1')
  .replace(/^export\s*\{[^}]*\}\s*;?\s*$/gm, '');

const js = MODULES.map(m => {
  const code = strip(readFileSync(resolve(root, m), 'utf8')).trim();
  return `/* ===== ${m} ===== */\n${code}`;
}).join('\n\n');

const html = readFileSync(resolve(root, 'index.html'), 'utf8');
const css = readFileSync(resolve(root, 'styles.css'), 'utf8');
const body = html.match(/<body>([\s\S]*?)<script/)[1].trim();
const head = html.match(/<head>([\s\S]*?)<\/head>/)[1]
  .replace(/<link rel="stylesheet"[^>]*>/, '')
  .trim();

// --fragment : sans <html>/<head>/<body>, pour un hôte qui fournit déjà le squelette.
const fragment = process.argv.includes('--fragment');

const doc = fragment ? `<title>NEKO OPS</title>
<style>
${css}
</style>
${body}
<script>
(function(){
'use strict';
${js}
})();
</script>
` : `<!DOCTYPE html>
<html lang="fr">
<head>
${head}
<style>
${css}
</style>
</head>
<body>
${body}
<script>
(function(){
'use strict';
${js}
})();
</script>
</body>
</html>
`;

writeFileSync(out, doc);
console.log(`${out} — ${(doc.length / 1024).toFixed(0)} Ko`);
