// Le chat opérateur : postures, déplacement, bruit de pas, empreintes.
import { clamp, lerp, approachAngle, wrapAngle } from '../core/util.js';
import { TILE, T, HEIGHT } from './tiles.js';
import { Audio } from '../core/audio.js';

export const POSTURE = { STAND: 2, CROUCH: 1, PRONE: 0 };

export const POSTURE_DATA = {
  [POSTURE.STAND]: { name: 'DEBOUT', icon: '🧍', speed: 1.0, noise: 1.0, radius: 9.5, detect: 1.0 },
  [POSTURE.CROUCH]: { name: 'ACCROUPI', icon: '🧎', speed: 0.6, noise: 0.42, radius: 8.5, detect: 0.62 },
  [POSTURE.PRONE]: { name: 'ALLONGÉ', icon: '🐈', speed: 0.3, noise: 0.12, radius: 7.5, detect: 0.34 },
};

const BASE_SPEED = 122;     // px/s debout en marche
const SPRINT_MULT = 1.62;
const CLIMB_TIME = 0.42;    // durée du hissage sur une caisse

export class Player {
  constructor(x, y) {
    this.x = x; this.y = y;
    this.vx = 0; this.vy = 0;
    this.angle = -Math.PI / 2;
    this.posture = POSTURE.STAND;
    this.postureBlend = 2;     // interpolation visuelle
    this.sprint = false;
    this.emp = 3;
    this.hasDoc = false;
    this.stepPhase = 0;
    this.tailPhase = 0;
    this.stress = 0;           // 0..1, anime la queue et les oreilles
    this.hiding = false;       // caché dans un casier
    this.hideSpot = null;
    this.lastStepAt = 0;
    this.moveSpeed = 0;
    this.footTimer = 0;
    this.footSide = 1;
    this.aimHeat = 0;
    this.elevated = false;     // perché sur une caisse
    this.climbT = 0;           // animation de hissage
    this.climbFrom = null;
    this.climbTo = null;
    this.dragging = null;      // garde inconscient traîné
  }

  get height() { return this.elevated ? HEIGHT.PERCHED : this.posture; }
  get radius() { return POSTURE_DATA[this.posture].radius; }
  get data() { return POSTURE_DATA[this.posture]; }

  setPosture(p, world) {
    if (p === this.posture) return;
    if (this.elevated) { world.toast('Impossible de changer de posture sur une caisse.'); return; }
    if (this.dragging) { world.toast('Lâchez le corps d\'abord.'); return; }
    // Impossible de se relever dans un conduit
    if (p > POSTURE.PRONE) {
      const tile = world.grid.atPx(this.x, this.y);
      if (tile === T.DUCT) { world.toast("Impossible de se redresser dans le conduit."); return; }
      // ni dans un espace trop étroit
      if (!world.grid.walkablePx(this.x, this.y, p)) return;
    }
    this.posture = p;
    world.hudDirty = true;
  }

  cyclePosture(world) {
    const next = this.posture === POSTURE.STAND ? POSTURE.CROUCH
      : this.posture === POSTURE.CROUCH ? POSTURE.PRONE : POSTURE.STAND;
    this.setPosture(next, world);
  }

  update(dt, input, world) {
    // Hissage en cours : le chat n'est pas contrôlable pendant l'ascension
    if (this.climbT > 0) {
      this.climbT -= dt;
      const k = clamp(1 - this.climbT / CLIMB_TIME, 0, 1);
      this.x = lerp(this.climbFrom.x, this.climbTo.x, k);
      this.y = lerp(this.climbFrom.y, this.climbTo.y, k);
      this.moveSpeed = 0;
      if (this.climbT <= 0) { this.elevated = true; this.climbT = 0; }
      return;
    }
    if (this.elevated || this.dragging) this.posture = POSTURE.STAND;
    this.postureBlend = lerp(this.postureBlend, this.posture, 1 - Math.pow(0.001, dt));
    this.tailPhase += dt * (1.4 + this.stress * 4);
    this.stress = Math.max(0, this.stress - dt * 0.35);

    if (this.hiding) { this.vx = this.vy = 0; this.moveSpeed = 0; return; }

    const d = this.data;
    let mx = input.move.x, my = input.move.y;
    const mag = Math.hypot(mx, my);
    const sprinting = this.sprint && this.posture === POSTURE.STAND && mag > 0.6;

    let speed = BASE_SPEED * d.speed * (sprinting ? SPRINT_MULT : 1);
    if (this.dragging) speed *= 0.5;          // un corps, ça pèse
    if (this.elevated) speed *= 0.75;         // en équilibre sur les caisses
    // Les surfaces molles freinent un peu
    const surf = world.grid.infoPx(this.x, this.y).surface;
    if (surf === 'mud') speed *= 0.82;
    else if (surf === 'snow') speed *= 0.9;

    if (mag > 0.01) {
      const nx = mx / Math.max(mag, 1), ny = my / Math.max(mag, 1);
      this.vx = nx * speed * Math.min(1, mag);
      this.vy = ny * speed * Math.min(1, mag);
      const target = Math.atan2(this.vy, this.vx);
      this.angle = approachAngle(this.angle, target, dt * 13);
    } else {
      this.vx *= Math.pow(0.0001, dt); this.vy *= Math.pow(0.0001, dt);
    }

    // Depuis le sommet d'une caisse, se diriger vers le sol fait sauter en bas.
    // La sonde doit dépasser le rayon du chat, sinon la collision le colle au bord
    // de la caisse et il ne descend jamais.
    if (this.elevated && (this.vx || this.vy)) {
      const len = Math.hypot(this.vx, this.vy) || 1;
      const ahead = this.radius + 6;
      const nx = this.x + (this.vx / len) * ahead;
      const ny = this.y + (this.vy / len) * ahead;
      if (world.grid.atPx(nx, ny) !== T.HIGH && world.grid.walkablePx(nx, ny, POSTURE.STAND)) {
        this.elevated = false;
        this.x = nx; this.y = ny;          // on atterrit devant la caisse
        world.onDescend(this);
      }
    }

    // Déplacement avec collisions séparées par axe (glisse le long des murs)
    const h = this.height;
    const r = this.radius;
    const stepX = this.vx * dt, stepY = this.vy * dt;
    if (stepX) {
      const nx = this.x + stepX;
      const res = world.grid.resolve(nx, this.y, r, h);
      this.x = res.x; this.y = res.y;
    }
    if (stepY) {
      const ny = this.y + stepY;
      const res = world.grid.resolve(this.x, ny, r, h);
      this.x = res.x; this.y = res.y;
    }
    this.x = clamp(this.x, r, world.grid.pxW - r);
    this.y = clamp(this.y, r, world.grid.pxH - r);

    this.moveSpeed = Math.hypot(this.vx, this.vy);
    this.sprintingNow = sprinting;

    // Un conduit force la position allongée
    if (world.grid.atPx(this.x, this.y) === T.DUCT && this.posture !== POSTURE.PRONE) {
      this.posture = POSTURE.PRONE; world.hudDirty = true;
    }

    this.emitSteps(dt, world, sprinting);
  }

  emitSteps(dt, world, sprinting) {
    if (this.moveSpeed < 6) { this.stepPhase = 0.75; return; }
    const cadence = this.posture === POSTURE.PRONE ? 2.0 : this.posture === POSTURE.CROUCH ? 2.6 : (sprinting ? 4.2 : 2.9);
    this.stepPhase += dt * cadence;
    if (this.stepPhase >= 1) {
      this.stepPhase -= 1;
      const info = world.grid.infoPx(this.x, this.y);
      const surfMul = info.surface === 'metal' ? 1.35 : info.surface === 'snow' ? 0.7
        : info.surface === 'mud' ? 0.78 : info.surface === 'grass' ? 0.95
          : info.surface === 'wood' ? 1.15 : 1;
      let radius = 116 * this.data.noise * surfMul * (sprinting ? 1.75 : 1);
      radius *= this.moveSpeed / (BASE_SPEED * this.data.speed * (sprinting ? SPRINT_MULT : 1)) || 1;
      if (radius > 12) world.emitNoise(this.x, this.y, radius, 'step', this);
      Audio.step(info.surface, this.data.noise * (sprinting ? 1.6 : 1));

      // Empreintes sur neige / boue
      if (info.tracks) {
        this.footSide *= -1;
        const perp = this.angle + Math.PI / 2;
        const off = this.posture === POSTURE.PRONE ? 0 : 4.5 * this.footSide;
        world.addFootprint(
          this.x + Math.cos(perp) * off,
          this.y + Math.sin(perp) * off,
          this.angle,
          this.posture === POSTURE.PRONE
        );
      }
    }
  }

  /** Facteur de discrétion appliqué au remplissage de la jauge de suspicion. */
  concealment(world) {
    const info = world.grid.infoPx(this.x, this.y);
    let visibility = this.data.detect;
    if (info.conceal > 0) {
      // L'herbe haute ne cache vraiment qu'à plat ventre.
      const efficiency = this.posture === POSTURE.PRONE ? 1 : this.posture === POSTURE.CROUCH ? 0.55 : 0.2;
      visibility *= (1 - info.conceal * efficiency);
    }
    if (this.sprintingNow) visibility *= 1.45;
    else if (this.moveSpeed < 4) visibility *= 0.75;   // immobile = plus discret
    if (this.elevated) visibility *= 1.4;              // en hauteur, on se détache
    if (this.dragging) visibility *= 1.2;
    const light = world.lightAt(this.x, this.y);
    visibility *= lerp(0.55, 1.55, clamp(light, 0, 1));
    return clamp(visibility, 0.02, 2.4);
  }

  /** Totalement invisible : allongé dans les hautes herbes, ou dans un casier. */
  isFullyHidden(world) {
    if (this.hiding) return true;
    if (this.elevated) return false;
    const t = world.grid.atPx(this.x, this.y);
    return t === T.GRASS && this.posture === POSTURE.PRONE;
  }

  /** Démarre le hissage sur une caisse voisine. */
  climbTo_(target) {
    this.climbFrom = { x: this.x, y: this.y };
    this.climbTo = { x: target.x, y: target.y };
    this.climbT = CLIMB_TIME;
    this.angle = Math.atan2(target.y - this.y, target.x - this.x);
  }
}
