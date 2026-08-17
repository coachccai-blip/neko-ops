// Dispositifs électroniques : caméras, projecteurs mobiles, portails.
// Tous héritent d'un état `disabled` piloté par les grenades IEM.
import { clamp, dist2, wrapAngle, angleDiff, lerp } from '../core/util.js';
import { TILE } from './tiles.js';
import { Audio } from '../core/audio.js';

class Device {
  constructor(cfg) {
    this.x = (cfg.x + 0.5) * TILE;
    this.y = (cfg.y + 0.5) * TILE;
    this.disabled = 0;      // secondes restantes de neutralisation
    this.noticed = false;   // un garde a-t-il déjà relevé l'anomalie
  }
  emp(duration) {
    if (this.disabled <= 0) this.onDisable?.();
    this.disabled = Math.max(this.disabled, duration);
    this.noticed = false;
  }
  tickDisable(dt) {
    if (this.disabled > 0) {
      this.disabled -= dt;
      if (this.disabled <= 0) { this.disabled = 0; this.noticed = false; this.onEnable?.(); }
    }
  }
}

/* ------------------------------ Caméra ------------------------------ */
export class Camera extends Device {
  constructor(cfg, id) {
    super(cfg);
    this.id = id;
    this.baseDir = (cfg.dir ?? 90) * Math.PI / 180;
    this.arc = (cfg.arc ?? 55) * Math.PI / 180;
    this.range = (cfg.range ?? 7) * TILE;
    this.sweep = (cfg.sweep ?? 45) * Math.PI / 180;
    this.period = cfg.period ?? 7;
    this.phase = cfg.phase ?? 0;
    this.angle = this.baseDir;
    this.suspicion = 0;
    this.type = 'camera';
  }

  update(dt, world) {
    this.tickDisable(dt);
    if (this.disabled > 0) { this.suspicion = Math.max(0, this.suspicion - dt); return; }
    this.phase += dt / this.period * Math.PI * 2;
    this.angle = wrapAngle(this.baseDir + Math.sin(this.phase) * this.sweep);

    const p = world.player;
    if (world.playerCaught || p.isFullyHidden(world)) { this.suspicion = Math.max(0, this.suspicion - dt); return; }
    const d2 = dist2(this.x, this.y, p.x, p.y);
    if (d2 > this.range * this.range) { this.suspicion = Math.max(0, this.suspicion - dt * 0.7); return; }
    const a = Math.atan2(p.y - this.y, p.x - this.x);
    if (angleDiff(a, this.angle) > this.arc / 2 || !world.grid.lineOfSight(this.x, this.y, p.x, p.y, p.height)) {
      this.suspicion = Math.max(0, this.suspicion - dt * 0.7);
      return;
    }
    const prox = clamp(1.2 - Math.sqrt(d2) / this.range, 0.2, 1.2);
    this.suspicion = clamp(this.suspicion + 1.35 * prox * p.concealment(world) * dt, 0, 1);
    p.stress = Math.min(1, p.stress + dt);
    if (this.suspicion >= 1) {
      world.toast('Caméra : détection confirmée !');
      world.raiseAlert(p.x, p.y, null);
      this.suspicion = 0.9;
    }
  }
}

/* --------------------------- Projecteur --------------------------- */
export class Projector extends Device {
  constructor(cfg, id) {
    super({ x: cfg.path[0][0], y: cfg.path[0][1] });
    this.id = id;
    this.path = cfg.path.map(p => ({ x: (p[0] + 0.5) * TILE, y: (p[1] + 0.5) * TILE }));
    this.radius = (cfg.radius ?? 2.6) * TILE;
    this.speed = cfg.speed ?? 46;
    this.idx = 0;
    this.dirSign = 1;
    this.type = 'projector';
  }

  update(dt, world) {
    this.tickDisable(dt);
    if (this.disabled > 0) return;
    const target = this.path[this.idx];
    const dx = target.x - this.x, dy = target.y - this.y;
    const d = Math.hypot(dx, dy);
    if (d < 4) {
      this.idx += this.dirSign;
      if (this.idx >= this.path.length) { this.idx = this.path.length - 2; this.dirSign = -1; }
      if (this.idx < 0) { this.idx = 1; this.dirSign = 1; }
      return;
    }
    this.x += dx / d * this.speed * dt;
    this.y += dy / d * this.speed * dt;
  }

  /** Contribution lumineuse en un point (0..1). */
  lightAt(x, y) {
    if (this.disabled > 0) return 0;
    const d2 = dist2(this.x, this.y, x, y);
    if (d2 > this.radius * this.radius) return 0;
    return 1 - Math.sqrt(d2) / this.radius;
  }
}

/* ----------------------------- Portail ----------------------------- */
export class Gate extends Device {
  constructor(cfg, id, grid) {
    super({ x: cfg.tiles[0][0], y: cfg.tiles[0][1] });
    this.id = id;
    this.tiles = cfg.tiles;
    this.grid = grid;
    this.type = 'gate';
    // centre visuel
    const cx = cfg.tiles.reduce((s, t) => s + t[0], 0) / cfg.tiles.length;
    const cy = cfg.tiles.reduce((s, t) => s + t[1], 0) / cfg.tiles.length;
    this.x = (cx + 0.5) * TILE; this.y = (cy + 0.5) * TILE;
  }
  onDisable() {
    for (const [tx, ty] of this.tiles) this.grid.setGateOpen(tx, ty, true);
    Audio.gate();
  }
  onEnable() {
    for (const [tx, ty] of this.tiles) this.grid.setGateOpen(tx, ty, false);
    Audio.gate();
  }
  update(dt) { this.tickDisable(dt); }
}

/* ----------------------------- Caillou -----------------------------
 * Diversion à distance : aucun effet sinon un point de bruit là où il tombe.
 * C'est le seul outil qui permet de choisir où les gardes vont regarder. */
export class Pebble {
  constructor(x, y, tx, ty) {
    this.x = x; this.y = y;
    this.sx = x; this.sy = y;
    this.tx = tx; this.ty = ty;
    this.t = 0;
    this.duration = Math.max(0.22, Math.hypot(tx - x, ty - y) / 620);
    this.done = false;
    this.spin = 0;
  }
  update(dt, world) {
    this.t += dt;
    this.spin += dt * 18;
    const k = Math.min(1, this.t / this.duration);
    this.x = lerp(this.sx, this.tx, k);
    this.y = lerp(this.sy, this.ty, k);
    this.arc = Math.sin(k * Math.PI) * 20;
    if (k >= 1 && !this.done) {
      this.done = true;
      world.pebbleLand(this.x, this.y);
    }
  }
}

/* --------------------------- Grenade IEM --------------------------- */
export class EmpGrenade {
  constructor(x, y, tx, ty) {
    this.x = x; this.y = y;
    this.sx = x; this.sy = y;
    this.tx = tx; this.ty = ty;
    this.t = 0;
    this.duration = Math.max(0.35, Math.hypot(tx - x, ty - y) / 420);
    this.done = false;
    this.spin = 0;
  }
  update(dt, world) {
    this.t += dt;
    this.spin += dt * 14;
    const k = Math.min(1, this.t / this.duration);
    this.x = lerp(this.sx, this.tx, k);
    this.y = lerp(this.sy, this.ty, k);
    this.arc = Math.sin(k * Math.PI) * 26;   // hauteur de la parabole (rendu)
    if (k >= 1 && !this.done) {
      this.done = true;
      world.empBurst(this.x, this.y);
    }
  }
}
