// Point d'entrée : instancie le jeu et prépare l'audio au premier geste utilisateur.
import { Game } from './game/game.js';
import { Audio } from './core/audio.js';

const start = () => {
  const game = new Game();
  window.NEKO = game; // pratique pour déboguer depuis la console

  const wake = () => Audio.resume();
  addEventListener('pointerdown', wake, { once: true });
  addEventListener('keydown', wake, { once: true });
  addEventListener('touchstart', wake, { once: true });
};

if (document.readyState === 'loading') addEventListener('DOMContentLoaded', start);
else start();

// Empêche le zoom par double tap et le défilement élastique sur mobile.
document.addEventListener('gesturestart', e => e.preventDefault());
document.addEventListener('touchmove', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
