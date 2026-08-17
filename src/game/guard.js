// Garde : machine à états (patrouille, suspicion, pistage, alerte, recherche).
import { clamp, dist, dist2, wrapAngle, angleDiff, approachAngle, rng } from '../core/util.js';
import { TILE } from './tiles.js';
import { Audio } from '../core/audio.js';

export const STATE = {
  PATROL: 'patrol', SUSPICIOUS: 'suspicious', TRACKING: 'tracking',
  ALERT: 'alert', SEARCH: 'search', DOWN: 'down',
};

const DEG = Math.PI / 180;

/* ------------------------- Lanceur de filet -------------------------
 * En alerte, les gardes tirent des filets lestés à longue portée. Le tir est
 * télégraphié (le garde s'immobilise et met en joue) pour rester lisible et
 * esquivable : le filet part vers la position visée au moment du tir. */
export const NET = {
  RANGE: 11.5 * TILE,
  MIN_RANGE: 2.2 * TILE,
  AIM_TIME: 0.42,       // mise en joue : assez pour prévenir, assez court pour presser
  COOLDOWN: [1.9, 3.0], // rechargement par garde
  SPEED: 560,           // px/s en vol
};

export class Guard {
  constructor(cfg, id, level) {
    this.id = id;
    this.path = (cfg.p || []).map(p => ({ x: p[0] * TILE + TILE / 2, y: p[1] * TILE + TILE / 2 }));
    this.wpIndex = Math.min(cfg.start || 0, Math.max(0, this.path.length - 1));
    const start = this.path[this.wpIndex] || { x: TILE * 2, y: TILE * 2 };
    this.x = start.x; this.y = start.y;
    this.angle = (cfg.dir ?? -90) * DEG;
    this.fov = (cfg.fov ?? 78) * DEG;
    this.range = (cfg.range ?? 8.5) * TILE;
    this.speed = cfg.speed ?? 58;
    this.waitTime = cfg.wait ?? 1.6;
    this.scan = cfg.scan ?? 55;           // amplitude de balayage du regard à l'arrêt (degrés)
    this.static = this.path.length <= 1;
    this.pingpong = !!cfg.pingpong;   // aller-retour au lieu d'une boucle fermée
    this.radius = 10;
    this.state = STATE.PATROL;
    this.suspicion = 0;
    this.timer = 0;
    this.waitT = 0;
    this.poi = null;                       // point d'intérêt en cours
    this.route = null;
    this.routeIndex = 0;
    this.repathT = 0;
    this.dirSign = 1;
    this.downTimer = 0;
    this.rand = rng(1337 + id * 7919 + level * 104729);
    this.scanPhase = this.rand() * 6.28;
    this.scanBase = null;              // axe figé du balayage sur place
    this.hardened = false;
    this.alertMemory = 0;
    this.exclaimT = 0;
    this.lastFootprintT = -99;
    this.searchSpots = null;
    this.homeAngle = this.angle;
    this.wokeAt = 0;
    // Pistage des empreintes
    this.trailSeq = -1;
    this.trailPoint = null;
    this.examineT = 0;
    this.trailSteps = 0;
    // Lanceur de filet
    this.netCd = 1.2;
    this.netAim = 0;
    this.netHold = false;
    this.netJam = 0;
  }

  get height() { return this.state === STATE.DOWN ? 0 : 2; }
  get isDown() { return this.state === STATE.DOWN; }

  knockOut(permanent, duration) {
    this.state = STATE.DOWN;
    this.suspicion = 0;
    this.route = null;
    this.downTimer = permanent ? Infinity : duration;
    this.discovered = false;
    this.hiddenBody = false;
    this.dragged = false;
    this.netAim = 0;
    this.netHold = false;
    this.trailPoint = null;
  }

  /* ----------------------------- Boucle ----------------------------- */
  update(dt, world) {
    this.exclaimT = Math.max(0, this.exclaimT - dt);

    if (this.state === STATE.DOWN) {
      this.downTimer -= dt;
      if (this.downTimer <= 0) {
        this.state = STATE.SUSPICIOUS;
        this.poi = { x: this.x, y: this.y };
        this.timer = 3;
        this.suspicion = 0.5;
        world.toast('Un garde reprend connaissance.');
        Audio.suspicion();
      }
      return;
    }

    this.perceive(dt, world);
    if (this.netJam > 0) this.netJam -= dt;
    if (this.state === STATE.ALERT) this.tryNet(dt, world);
    else { this.netAim = 0; this.netHold = false; }

    switch (this.state) {
      case STATE.PATROL: this.doPatrol(dt, world); break;
      case STATE.SUSPICIOUS: this.doSuspicious(dt, world); break;
      case STATE.TRACKING: this.doTracking(dt, world); break;
      case STATE.ALERT: this.doAlert(dt, world); break;
      case STATE.SEARCH: this.doSearch(dt, world); break;
    }
  }

  /* --------------------------- Perception --------------------------- */
  perceive(dt, world) {
    const p = world.player;
    const seen = !world.playerCaught && this.canSee(p.x, p.y, p.height, world) && !p.isFullyHidden(world);

    if (seen) {
      const d = dist(this.x, this.y, p.x, p.y);
      const proximity = clamp(1.25 - d / this.range, 0.15, 1.25);
      const conceal = p.concealment(world);
      const stateMul = this.state === STATE.ALERT || this.state === STATE.SEARCH ? 2.3 : 1;
      const rate = 1.5 * proximity * conceal * stateMul;
      const before = this.suspicion;
      this.suspicion = clamp(this.suspicion + rate * dt, 0, 1.0001);
      p.stress = Math.min(1, p.stress + rate * dt * 0.8);
      this.lastSeenPoint = { x: p.x, y: p.y };

      if (before < 0.28 && this.suspicion >= 0.28) {
        Audio.suspicion();
        if (this.state === STATE.PATROL) { this.state = STATE.SUSPICIOUS; this.timer = 2.4; }
      }
      if (this.state === STATE.SUSPICIOUS || this.state === STATE.PATROL) {
        // Le garde se fige et fixe la direction suspecte
        this.poi = { x: p.x, y: p.y };
        this.route = null;
        this.faceTowards(p.x, p.y, dt, 6);
        this.timer = Math.max(this.timer, 2.2);
      }
      if (this.suspicion >= 1) {
        this.suspicion = 1;
        this.exclaimT = 1.1;
        world.raiseAlert(p.x, p.y, this);
      }
      return;
    }

    // Décroissance hors du champ de vision
    const decay = this.state === STATE.ALERT ? 0.15 : this.state === STATE.SEARCH ? 0.25 : 0.42;
    this.suspicion = Math.max(0, this.suspicion - decay * dt);

    // Découverte d'un corps (un corps caché ou en cours de déplacement ne compte pas)
    for (const g of world.guards) {
      if (g === this || !g.isDown || g.discovered || g.hiddenBody) continue;
      if (this.canSee(g.x, g.y, 0, world) && dist2(this.x, this.y, g.x, g.y) < (this.range * 0.75) ** 2) {
        g.discovered = true;
        world.toast('Un corps a été découvert !');
        Audio.alarm();
        world.raiseSearch(g.x, g.y, 'corps découvert');
      }
    }

    // Anomalie : dispositif électronique neutralisé dans le champ de vision
    for (const dev of world.devices) {
      if (!dev.disabled || dev.noticed) continue;
      if (dist2(this.x, this.y, dev.x, dev.y) < (this.range * 0.8) ** 2 && this.canSee(dev.x, dev.y, 2, world)) {
        dev.noticed = true;
        this.investigate(dev.x, dev.y, world, 'anomalie');
      }
    }

    // Traces de pas au sol : le garde remonte réellement la piste, empreinte
    // après empreinte, dans le sens du déplacement.
    if (this.state !== STATE.ALERT && this.state !== STATE.TRACKING && world.time - this.lastFootprintT > 4) {
      const fp = world.nearestFreshFootprint(this.x, this.y, TILE * 2.1);
      if (fp && this.canSee(fp.x, fp.y, 0, world)) {
        this.lastFootprintT = world.time;
        this.startTracking(fp, world);
      }
    }
  }

  /* ------------------------- Pistage des traces ------------------------- */
  startTracking(fp, world) {
    if (this.state === STATE.ALERT) return;
    this.state = STATE.TRACKING;
    this.trailSeq = fp.seq;
    this.trailPoint = { x: fp.x, y: fp.y };
    this.trailSteps = 0;
    this.route = null;
    // Une trace de reptation est plus large : le garde s'arrête plus longtemps dessus.
    this.examineT = fp.prone ? 1.2 : 0.6;
    this.suspicion = Math.max(this.suspicion, 0.3);
    this.reason = 'traces';
    fp.tracked = true;
    world.onTrailPickedUp(this, fp);
  }

  doTracking(dt, world) {
    if (!this.trailPoint) { this.backToPatrol(world); return; }

    const arrived = dist2(this.x, this.y, this.trailPoint.x, this.trailPoint.y) < (TILE * 0.62) ** 2;
    if (!arrived) {
      this.scanBase = null;
      this.moveTowards(this.trailPoint.x, this.trailPoint.y, dt, world, this.speed * 1.15);
      return;
    }

    // Le garde lit la trace avant d'enchaîner sur la suivante
    if (this.examineT > 0) {
      this.examineT -= dt;
      this.scanInPlace(dt, 0.5, 2, 3);
      return;
    }

    const next = world.nextFootprint(this.trailSeq, this.trailPoint.x, this.trailPoint.y, TILE * 3.4);
    if (next) {
      next.tracked = true;
      this.trailSeq = next.seq;
      this.trailPoint = { x: next.x, y: next.y };
      this.examineT = next.prone ? 0.35 : 0;
      this.trailSteps++;
      this.route = null;
      // Plus il remonte la piste, plus il est attentif.
      this.suspicion = Math.min(0.75, this.suspicion + 0.02);
      return;
    }

    // Fin de piste : la trace s'arrête ici, le garde fouille les environs.
    this.state = STATE.SUSPICIOUS;
    this.poi = { x: this.trailPoint.x, y: this.trailPoint.y };
    this.timer = 3.4;
    this.trailPoint = null;
    this.route = null;
    world.onTrailLost(this);
  }

  /* --------------------------- Lanceur de filet --------------------------- */
  tryNet(dt, world) {
    if (this.netJam > 0) { this.netAim = 0; this.netHold = false; return; }
    const p = world.player;

    if (this.netAim > 0) {
      this.netAim -= dt;
      this.netHold = true;                       // immobile pendant la mise en joue
      this.faceTowards(p.x, p.y, dt, 6);
      if (this.netAim <= 0) {
        this.netHold = false;
        if (this.hasNetShot(world) && world.canFireNet()) {
          world.fireNet(this, p.x, p.y);
          this.netCd = NET.COOLDOWN[0] + this.rand() * (NET.COOLDOWN[1] - NET.COOLDOWN[0]);
        } else {
          this.netCd = 1.1;                      // la cible s'est mise à couvert
        }
      }
      return;
    }

    this.netCd -= dt;
    if (this.netCd > 0) return;
    if (!this.hasNetShot(world) || !world.canFireNet()) return;
    this.netAim = NET.AIM_TIME;
    this.netHold = true;
    Audio.netAim();
  }

  hasNetShot(world) {
    const p = world.player;
    if (world.playerCaught || p.isFullyHidden(world)) return false;
    const d2 = dist2(this.x, this.y, p.x, p.y);
    if (d2 > NET.RANGE * NET.RANGE || d2 < NET.MIN_RANGE * NET.MIN_RANGE) return false;
    return world.grid.lineOfSight(this.x, this.y, p.x, p.y, p.height);
  }

  canSee(tx, ty, targetHeight, world) {
    const d2 = dist2(this.x, this.y, tx, ty);
    if (d2 > this.range * this.range) return false;
    const a = Math.atan2(ty - this.y, tx - this.x);
    let half = this.fov / 2;
    // Vision périphérique très courte : on ne se fait pas surprendre collé au garde
    if (d2 < (TILE * 1.15) ** 2) half = Math.max(half, 100 * DEG);
    if (angleDiff(a, this.angle) > half) return false;
    return world.grid.lineOfSight(this.x, this.y, tx, ty, targetHeight);
  }

  /** Réaction à un bruit émis dans le monde. */
  hear(x, y, radius, world) {
    if (this.state === STATE.DOWN) return;
    const d = dist(this.x, this.y, x, y);
    if (d > radius) return;
    if (this.state === STATE.ALERT) return;         // déjà en chasse
    const strength = 1 - d / radius;
    if (strength < 0.12) return;
    this.investigate(x, y, world, 'bruit');
  }

  investigate(x, y, world, reason) {
    if (this.state === STATE.ALERT) return;
    const already = this.poi && dist2(this.poi.x, this.poi.y, x, y) < (TILE * 1.5) ** 2;
    if (this.state === STATE.TRACKING) this.trailPoint = null;   // un bruit prime sur la piste
    this.state = this.state === STATE.SEARCH ? STATE.SEARCH : STATE.SUSPICIOUS;
    this.poi = { x, y };
    this.timer = 3.6;
    this.route = null;
    this.suspicion = Math.max(this.suspicion, 0.3);
    if (!already) { this.reason = reason; Audio.suspicion(); }
  }

  /* ---------------------------- États ---------------------------- */
  doPatrol(dt, world) {
    if (this.static || this.path.length < 2) {
      this.idleScan(dt);
      return;
    }
    const target = this.path[this.wpIndex];
    if (this.waitT > 0) {
      this.waitT -= dt;
      this.idleScan(dt);
      return;
    }
    if (this.moveTowards(target.x, target.y, dt, world, this.speed * (this.hardened ? 1.15 : 1))) {
      this.waitT = this.waitTime * (this.hardened ? 0.6 : 1);
      this.homeAngle = this.angle;
      this.advanceWaypoint();
    }
  }

  advanceWaypoint() {
    if (this.loop === 'pingpong' || this.pingpong) {
      this.wpIndex += this.dirSign;
      if (this.wpIndex >= this.path.length) { this.wpIndex = this.path.length - 2; this.dirSign = -1; }
      else if (this.wpIndex < 0) { this.wpIndex = 1; this.dirSign = 1; }
    } else {
      this.wpIndex = (this.wpIndex + 1) % this.path.length;
    }
  }

  idleScan(dt) {
    this.scanPhase += dt * (this.hardened ? 1.15 : 0.72);
    const sweep = Math.sin(this.scanPhase) * this.scan * DEG;
    this.angle = approachAngle(this.angle, wrapAngle(this.homeAngle + sweep), dt * 2.2);
  }

  /**
   * Balayage du regard sur place. L'axe de balayage est figé au premier appel :
   * osciller autour de l'angle courant intégrerait la rotation et ferait tourner
   * le garde indéfiniment sur lui-même.
   */
  scanInPlace(dt, amplitude, speed, turnRate = 3.2) {
    if (this.scanBase == null) this.scanBase = this.angle;
    this.scanPhase += dt * speed;
    const target = wrapAngle(this.scanBase + Math.sin(this.scanPhase) * amplitude);
    this.angle = approachAngle(this.angle, target, dt * turnRate);
  }

  doSuspicious(dt, world) {
    this.timer -= dt;
    if (!this.poi) { this.backToPatrol(world); return; }
    const arrived = dist2(this.x, this.y, this.poi.x, this.poi.y) < (TILE * 0.9) ** 2;
    if (!arrived && this.timer > 0.6) {
      this.scanBase = null;
      this.moveTowards(this.poi.x, this.poi.y, dt, world, this.speed * 1.25);
    } else {
      // Inspection sur place : balayage plus large et plus rapide, autour d'un axe fixe
      this.scanInPlace(dt, 1.15, 2.4, 3.4);
      this.timer -= dt * 0.8;
      if (this.timer <= -1.6) this.backToPatrol(world);
    }
    if (this.timer <= -3) this.backToPatrol(world);
  }

  doAlert(dt, world) {
    const lkp = world.lastKnownPos;
    if (!lkp) { this.state = STATE.SEARCH; this.timer = 6; return; }
    if (this.netHold) return;                    // en joue : le garde ne bouge plus
    const target = this.lastSeenPoint && world.playerVisibleToSomeone ? this.lastSeenPoint : lkp;
    const arrived = dist2(this.x, this.y, target.x, target.y) < (TILE * 0.8) ** 2;
    if (!arrived) {
      this.scanBase = null;
      this.moveTowards(target.x, target.y, dt, world, this.speed * 1.7);
    } else {
      this.scanInPlace(dt, 1.35, 3.2, 4);
    }
  }

  doSearch(dt, world) {
    this.timer -= dt;
    if (!this.searchSpots || !this.searchSpots.length) {
      const anchor = world.lastKnownPos || { x: this.x, y: this.y };
      const spots = world.grid.hidingSpotsNear(anchor.x, anchor.y, TILE * 7, 8);
      if (!spots.length) {
        // Pas de cachette identifiée : quadrillage aléatoire autour du dernier point connu
        for (let i = 0; i < 4; i++) {
          const a = this.rand() * Math.PI * 2, r = TILE * (2 + this.rand() * 5);
          spots.push(world.grid.snap(anchor.x + Math.cos(a) * r, anchor.y + Math.sin(a) * r, 2));
        }
      }
      // chaque garde commence par une cachette différente
      const offset = this.id % spots.length;
      this.searchSpots = spots.slice(offset).concat(spots.slice(0, offset));
      this.searchIdx = 0;
    }
    const spot = this.searchSpots[this.searchIdx % this.searchSpots.length];
    if (this.moveTowards(spot.x, spot.y, dt, world, this.speed * 1.35)) {
      this.searchIdx++;
      this.route = null;
    }
    this.scanPhase += dt * 1.8;
  }

  backToPatrol(world) {
    this.state = STATE.PATROL;
    this.poi = null;
    this.route = null;
    this.searchSpots = null;
    this.trailPoint = null;
    this.netAim = 0;
    this.netHold = false;
    this.suspicion = Math.min(this.suspicion, 0.2);
    // reprendre le point de patrouille le plus proche
    if (this.path.length > 1) {
      let best = 0, bd = Infinity;
      this.path.forEach((p, i) => { const d = dist2(this.x, this.y, p.x, p.y); if (d < bd) { bd = d; best = i; } });
      this.wpIndex = best;
    }
  }

  /* --------------------------- Locomotion --------------------------- */
  moveTowards(tx, ty, dt, world, speed) {
    this.repathT -= dt;
    const needRoute = !this.route || this.routeIndex >= this.route.length ||
      !this.routeTarget || dist2(this.routeTarget.x, this.routeTarget.y, tx, ty) > (TILE * 1.2) ** 2 ||
      this.repathT <= 0;

    if (needRoute) {
      // Ligne droite si elle est dégagée : plus naturel et moins coûteux
      if (world.grid.lineOfSight(this.x, this.y, tx, ty, 2) && this.corridorClear(tx, ty, world)) {
        this.route = [{ x: tx, y: ty }];
      } else {
        this.route = world.grid.findPath(this.x, this.y, tx, ty, 2) || [{ x: tx, y: ty }];
      }
      this.routeIndex = 0;
      this.routeTarget = { x: tx, y: ty };
      this.repathT = 0.7 + this.rand() * 0.4;
    }

    const node = this.route[this.routeIndex];
    if (!node) return true;
    const dx = node.x - this.x, dy = node.y - this.y;
    const d = Math.hypot(dx, dy);
    if (d < 6) {
      this.routeIndex++;
      if (this.routeIndex >= this.route.length) {
        this.route = null;
        return dist2(this.x, this.y, tx, ty) < (TILE * 0.85) ** 2;
      }
      return false;
    }
    const vx = dx / d * speed, vy = dy / d * speed;
    const res = world.grid.resolve(this.x + vx * dt, this.y + vy * dt, this.radius, 2);
    this.x = res.x; this.y = res.y;
    this.angle = approachAngle(this.angle, Math.atan2(dy, dx), dt * 5.5);
    this.homeAngle = this.angle;
    this.scanBase = null;

    // Bruit de pas des gardes (utile au joueur pour les localiser hors champ)
    this.stepT = (this.stepT || 0) + dt * (speed / 55);
    if (this.stepT > 0.55) { this.stepT = 0; world.guardStepFx(this); }
    return false;
  }

  /** Vérifie qu'un déplacement en ligne droite ne racle pas un mur. */
  corridorClear(tx, ty, world) {
    const steps = Math.ceil(dist(this.x, this.y, tx, ty) / (TILE * 0.45));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = this.x + (tx - this.x) * t, y = this.y + (ty - this.y) * t;
      if (!world.grid.walkablePx(x - this.radius, y, 2) || !world.grid.walkablePx(x + this.radius, y, 2) ||
        !world.grid.walkablePx(x, y - this.radius, 2) || !world.grid.walkablePx(x, y + this.radius, 2)) return false;
    }
    return true;
  }

  faceTowards(x, y, dt, rate) {
    this.angle = approachAngle(this.angle, Math.atan2(y - this.y, x - this.x), dt * rate);
    this.homeAngle = this.angle;
  }
}
