// Entrées unifiées : clavier, souris, manette et tactile produisent le même état.
import { clamp } from './util.js';

export const Input = {
  move: { x: 0, y: 0 },          // vecteur de déplacement normalisé
  sprint: false,
  aim: { active: false, dx: 1, dy: 0, power: 1 }, // visée IEM
  // impulsions consommables (une seule lecture)
  pressed: { action: false, stand: false, crouch: false, prone: false, cyclePosture: false, pause: false, restart: false, throw: false },
  pointer: { x: 0, y: 0, inCanvas: false },
  usingTouch: false,
  _keys: new Set(),
  _canvas: null,
  _touchThrowRequested: false,
};

const KEYMAP = {
  up: ['KeyW', 'KeyZ', 'ArrowUp'],
  down: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'KeyQ', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
};

function consume(name) { const v = Input.pressed[name]; Input.pressed[name] = false; return v; }
Input.take = consume;

export function initInput(canvas) {
  Input._canvas = canvas;

  addEventListener('keydown', e => {
    if (e.repeat) { if (!e.ctrlKey && !e.metaKey) e.preventDefault(); return; }
    Input._keys.add(e.code);
    Input.usingTouch = false;
    switch (e.code) {
      case 'KeyE': case 'Enter': Input.pressed.action = true; break;
      case 'KeyC': Input.pressed.crouch = true; break;
      case 'KeyX': Input.pressed.prone = true; break;
      case 'Space': Input.pressed.stand = true; break;
      case 'Escape': case 'KeyP': Input.pressed.pause = true; break;
      case 'KeyR': Input.pressed.restart = true; break;
    }
    if (!e.ctrlKey && !e.metaKey && e.code !== 'F5' && e.code !== 'F12') e.preventDefault();
  });

  addEventListener('keyup', e => {
    Input._keys.delete(e.code);
    if (e.code === 'KeyF' && Input.aim.active && !Input.usingTouch) Input.pressed.throw = true;
  });

  addEventListener('blur', () => { Input._keys.clear(); Input.aim.active = false; });

  // --- Souris : position pour la visée, clic droit = viser/lancer l'IEM ---
  canvas.addEventListener('mousemove', e => {
    const r = canvas.getBoundingClientRect();
    Input.pointer.x = e.clientX - r.left;
    Input.pointer.y = e.clientY - r.top;
    Input.pointer.inCanvas = true;
    Input.usingTouch = false;
  });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('mousedown', e => { if (e.button === 2) { Input._mouseAim = true; e.preventDefault(); } });
  addEventListener('mouseup', e => {
    if (e.button === 2 && Input._mouseAim) { Input._mouseAim = false; if (Input.aim.active) Input.pressed.throw = true; }
  });

  initTouch();
}

/* ------------------------------ Tactile ------------------------------ */
function initTouch() {
  const zone = document.getElementById('stickZone');
  const base = document.getElementById('stickBase');
  const knob = document.getElementById('stickKnob');
  const RADIUS = 58;
  let stickId = null, ox = 0, oy = 0;

  const startStick = (id, x, y) => {
    stickId = id; ox = x; oy = y;
    base.style.left = x + 'px'; base.style.top = y + 'px';
    base.classList.add('on'); knob.style.transform = 'translate(0,0)';
    Input.usingTouch = true;
  };
  const moveStick = (x, y) => {
    let dx = x - ox, dy = y - oy;
    const len = Math.hypot(dx, dy);
    if (len > RADIUS) { dx = dx / len * RADIUS; dy = dy / len * RADIUS; }
    knob.style.transform = `translate(${dx}px,${dy}px)`;
    const n = Math.hypot(dx, dy) / RADIUS;
    if (n < 0.16) { Input.move.x = 0; Input.move.y = 0; }
    else { const l = Math.hypot(dx, dy) || 1; Input.move.x = dx / l * Math.min(1, n / 0.85); Input.move.y = dy / l * Math.min(1, n / 0.85); }
    Input.sprint = Input._sprintLatch || n > 0.94;
  };
  const endStick = () => { stickId = null; base.classList.remove('on'); Input.move.x = 0; Input.move.y = 0; Input.sprint = Input._sprintLatch; };

  zone.addEventListener('touchstart', e => {
    for (const t of e.changedTouches) if (stickId === null) startStick(t.identifier, t.clientX, t.clientY);
    e.preventDefault();
  }, { passive: false });
  zone.addEventListener('touchmove', e => {
    for (const t of e.changedTouches) if (t.identifier === stickId) moveStick(t.clientX, t.clientY);
    e.preventDefault();
  }, { passive: false });
  const stop = e => { for (const t of e.changedTouches) if (t.identifier === stickId) endStick(); };
  zone.addEventListener('touchend', stop);
  zone.addEventListener('touchcancel', stop);
  // Souris sur la zone tactile (utile pour tester en desktop avec l'émulateur)
  zone.addEventListener('mousedown', e => { startStick('m', e.clientX, e.clientY); });
  addEventListener('mousemove', e => { if (stickId === 'm') moveStick(e.clientX, e.clientY); });
  addEventListener('mouseup', () => { if (stickId === 'm') endStick(); });

  // --- Boutons ---
  const tap = (id, fn) => {
    const el = document.getElementById(id);
    const handler = e => { Input.usingTouch = true; fn(); e.preventDefault(); };
    el.addEventListener('touchstart', handler, { passive: false });
    el.addEventListener('mousedown', handler);
  };
  tap('tAction', () => { Input.pressed.action = true; });
  tap('tPosture', () => { Input.pressed.cyclePosture = true; });

  const sprintBtn = document.getElementById('tSprint');
  const toggleSprint = e => {
    Input._sprintLatch = !Input._sprintLatch;
    Input.sprint = Input._sprintLatch;
    sprintBtn.classList.toggle('on', Input._sprintLatch);
    e.preventDefault();
  };
  sprintBtn.addEventListener('touchstart', toggleSprint, { passive: false });
  sprintBtn.addEventListener('mousedown', toggleSprint);

  // IEM : maintenir le bouton, glisser pour viser, relâcher pour lancer.
  const empBtn = document.getElementById('tEmp');
  let empId = null, ex = 0, ey = 0;
  const empStart = (id, x, y) => {
    empId = id; ex = x; ey = y;
    Input.usingTouch = true;
    Input._touchAimHold = true;
    Input.aim.dx = 0; Input.aim.dy = -1; Input.aim.power = 0.55;
  };
  const empMove = (x, y) => {
    const dx = x - ex, dy = y - ey, len = Math.hypot(dx, dy);
    if (len > 12) { Input.aim.dx = dx / len; Input.aim.dy = dy / len; Input.aim.power = Math.min(1, len / 96); }
  };
  const empEnd = () => { empId = null; Input._touchAimHold = false; Input._touchThrowRequested = true; };
  empBtn.addEventListener('touchstart', e => { const t = e.changedTouches[0]; empStart(t.identifier, t.clientX, t.clientY); e.preventDefault(); }, { passive: false });
  empBtn.addEventListener('touchmove', e => { for (const t of e.changedTouches) if (t.identifier === empId) empMove(t.clientX, t.clientY); e.preventDefault(); }, { passive: false });
  const empStop = e => { for (const t of e.changedTouches) if (t.identifier === empId) empEnd(); };
  empBtn.addEventListener('touchend', empStop);
  empBtn.addEventListener('touchcancel', empStop);
  empBtn.addEventListener('mousedown', e => { empStart('m', e.clientX, e.clientY); e.preventDefault(); });
  addEventListener('mousemove', e => { if (empId === 'm') empMove(e.clientX, e.clientY); });
  addEventListener('mouseup', () => { if (empId === 'm') empEnd(); });

  document.getElementById('btnPause').addEventListener('click', () => { Input.pressed.pause = true; });
}

/* --------------------------- Mise à jour --------------------------- */
let padPrev = {};

export function updateInput() {
  // Clavier (prioritaire si utilisé)
  let kx = 0, ky = 0;
  const k = Input._keys;
  if (KEYMAP.left.some(c => k.has(c))) kx -= 1;
  if (KEYMAP.right.some(c => k.has(c))) kx += 1;
  if (KEYMAP.up.some(c => k.has(c))) ky -= 1;
  if (KEYMAP.down.some(c => k.has(c))) ky += 1;

  if (kx || ky) {
    const l = Math.hypot(kx, ky);
    Input.move.x = kx / l; Input.move.y = ky / l;
    Input.sprint = k.has('ShiftLeft') || k.has('ShiftRight');
    Input.usingTouch = false;
  } else if (!Input.usingTouch) {
    Input.move.x = 0; Input.move.y = 0; Input.sprint = false;
  }

  // Manette
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (const p of pads) {
    if (!p) continue;
    const ax = p.axes[0] ?? 0, ay = p.axes[1] ?? 0;
    if (Math.hypot(ax, ay) > 0.22) {
      Input.move.x = ax; Input.move.y = ay; Input.usingTouch = false;
      const l = Math.hypot(Input.move.x, Input.move.y);
      if (l > 1) { Input.move.x /= l; Input.move.y /= l; }
    }
    const btn = i => !!(p.buttons[i] && p.buttons[i].pressed);
    const edge = i => { const now = btn(i); const was = padPrev[i]; padPrev[i] = now; return now && !was; };
    if (btn(10) || btn(4)) Input.sprint = true;
    if (edge(0)) Input.pressed.cyclePosture = true;
    if (edge(1)) Input.pressed.stand = true;
    if (edge(2)) Input.pressed.action = true;
    if (edge(9)) Input.pressed.pause = true;
    // Gâchette droite = visée IEM au stick droit
    const rt = p.buttons[7] ? p.buttons[7].value : 0;
    const rx = p.axes[2] ?? 0, ry = p.axes[3] ?? 0;
    if (rt > 0.4) {
      Input._padAim = true;
      if (Math.hypot(rx, ry) > 0.3) { const l = Math.hypot(rx, ry); Input.aim.dx = rx / l; Input.aim.dy = ry / l; Input.aim.power = Math.min(1, Math.hypot(rx, ry)); }
    } else if (Input._padAim) { Input._padAim = false; Input.pressed.throw = true; }
  }

  if (Input._touchThrowRequested) { Input._touchThrowRequested = false; Input.pressed.throw = true; }

  // État de visée agrégé
  Input.aim.active = !!(Input._mouseAim || Input._keys.has('KeyF') || Input._touchAimHold || Input._padAim);
}

/** Direction de visée en coordonnées écran (utilisée par la caméra du jeu). */
export function aimFromPointer(screenX, screenY) {
  const dx = Input.pointer.x - screenX, dy = Input.pointer.y - screenY;
  const l = Math.hypot(dx, dy) || 1;
  return { dx: dx / l, dy: dy / l, power: clamp(l / 260, 0.18, 1) };
}
