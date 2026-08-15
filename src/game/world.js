// Le monde : instancie un niveau et arbitre tous les systèmes
// (bruit, traces, lumière, états d'alerte, actions contextuelles, IEM).
import { clamp, dist, dist2, angleDiff, TAU } from '../core/util.js';
import { Audio } from '../core/audio.js';
import { Grid } from './grid.js';
import { TILE, T, TILES } from './tiles.js';
import { Player, POSTURE } from './player.js';
import { Guard, STATE, NET } from './guard.js';
import { Camera, Projector, Gate, EmpGrenade } from './devices.js';
import { LEVELS } from './levels.js';

export const ALERT = { CALM: 'calm', SUSPECT: 'suspect', ALERT: 'alert', SEARCH: 'search' };

const ALERT_DURATION = 11;      // secondes de convergence après détection confirmée
const SEARCH_DURATION = 15;     // fouille active des cachettes
const EMP_DISABLE = 10;         // durée de neutralisation des appareils
const EMP_RADIUS = 3.4 * TILE;
const EMP_RANGE = 6.2 * TILE;
const FOOTPRINT_LIFE = 26;
const CATCH_DIST = 17;
const NET_SPEED = 330;          // px/s — assez lent pour être esquivé en se déplaçant
const NET_CATCH_RADIUS = 15;
const NET_GLOBAL_GAP = 1.1;     // délai minimal entre deux tirs, tous gardes confondus

export class World {
  constructor(levelIndex, checkpoint = null, hooks = {}) {
    const lv = LEVELS[levelIndex];
    this.levelIndex = levelIndex;
    this.level = lv;
    this.hooks = hooks;
    this.grid = new Grid(lv.map);
    this.time = 0;
    this.ambient = lv.ambient ?? 1;

    const spawn = this.grid.markers.spawn || { x: TILE * 2, y: TILE * 2 };
    this.player = new Player(spawn.x, spawn.y);
    this.player.emp = lv.emp ?? 3;

    this.docPos = this.grid.markers.doc;
    this.exits = this.grid.markers.exits;
    this.docTaken = false;

    this.guards = (lv.guards || []).map((g, i) => new Guard(g, i, levelIndex));
    this.devices = [];
    this.cameras = (lv.cameras || []).map((c, i) => new Camera(c, i));
    this.projectors = (lv.projectors || []).map((p, i) => new Projector(p, i));
    this.gates = (lv.gates || []).map((g, i) => new Gate(g, i, this.grid));
    this.devices = [...this.cameras, ...this.projectors, ...this.gates];

    this.noises = [];        // ondes sonores affichées
    this.footprints = [];
    this.footprintSeq = 0;
    this.grenades = [];
    this.nets = [];
    this.lastNetAt = -99;
    this.fx = [];

    this.alertState = ALERT.CALM;
    this.alertTimer = 0;
    this.lastKnownPos = null;
    this.playerVisibleToSomeone = false;
    this.playerCaught = false;
    this.won = false;
    this.hardened = false;
    this.hudDirty = true;
    this.shake = 0;

    this.stats = { time: 0, detections: 0, knockouts: 0, empUsed: 0, noiseMade: 0 };
    this.checkpoint = checkpoint || this.makeCheckpoint();
    if (checkpoint) this.applyCheckpoint(checkpoint);
    this.hintsFired = new Set();
  }

  /* ------------------------- Points de contrôle ------------------------- */
  makeCheckpoint() {
    return {
      x: this.player.x, y: this.player.y,
      emp: this.player.emp,
      hasDoc: this.player.hasDoc,
      docTaken: this.docTaken,
      stats: { ...this.stats },
      label: this.player.hasDoc ? 'après récupération du document' : "à l'entrée",
    };
  }

  applyCheckpoint(cp) {
    this.player.x = cp.x; this.player.y = cp.y;
    this.player.emp = cp.emp;
    this.player.hasDoc = cp.hasDoc;
    this.docTaken = cp.docTaken;
    this.stats = { ...cp.stats };
    this.checkpoint = cp;
  }

  saveCheckpoint() {
    this.checkpoint = this.makeCheckpoint();
    this.toast('Point de contrôle enregistré.');
  }

  /* ------------------------------ Boucle ------------------------------ */
  update(dt, input) {
    if (this.playerCaught || this.won) { this.updateFx(dt); return; }
    this.time += dt;
    this.stats.time += dt;

    this.player.update(dt, input, this);

    for (const d of this.devices) d.update(dt, this);
    for (const g of this.guards) g.update(dt, this);

    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const g = this.grenades[i];
      g.update(dt, this);
      if (g.done) this.grenades.splice(i, 1);
    }

    this.updateNets(dt);
    if (this.playerCaught) return;
    this.updateAlert(dt);
    this.updateFootprints(dt);
    this.updateFx(dt);
    this.checkObjectives();
  }

  updateFx(dt) {
    for (let i = this.noises.length - 1; i >= 0; i--) {
      const n = this.noises[i];
      n.t += dt;
      if (n.t > n.life) this.noises.splice(i, 1);
    }
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.t += dt;
      if (f.t > f.life) this.fx.splice(i, 1);
    }
    this.shake = Math.max(0, this.shake - dt * 3.2);
  }

  updateFootprints(dt) {
    for (let i = this.footprints.length - 1; i >= 0; i--) {
      const f = this.footprints[i];
      f.age += dt;
      if (f.age > FOOTPRINT_LIFE) this.footprints.splice(i, 1);
    }
  }

  /* ------------------------------ Filets ------------------------------ */
  canFireNet() { return this.time - this.lastNetAt > NET_GLOBAL_GAP; }

  fireNet(guard, tx, ty) {
    const a = Math.atan2(ty - guard.y, tx - guard.x);
    const dx = Math.cos(a), dy = Math.sin(a);
    this.nets.push({
      x: guard.x + dx * 15, y: guard.y + dy * 15,
      dx, dy, dist: 0, max: NET.RANGE * 1.12, spin: 0, dead: false,
    });
    this.lastNetAt = this.time;
    Audio.netLaunch();
    this.emitNoise(guard.x, guard.y, 96, 'net', null);
    this.fireHint('net');
    if (!this._netAnnounced) {
      this._netAnnounced = true;
      this.toast('Ils tirent des filets ! Esquivez ou coupez la ligne de vue.');
    }
  }

  updateNets(dt) {
    if (!this.nets.length) return;
    const p = this.player;
    for (const n of this.nets) {
      n.spin += dt * 9;
      const total = NET_SPEED * dt;
      // sous-échantillonnage : un filet rapide ne doit pas traverser le chat
      const sub = Math.max(1, Math.ceil(total / 7));
      for (let s = 0; s < sub && !n.dead; s++) {
        n.x += n.dx * total / sub;
        n.y += n.dy * total / sub;
        n.dist += total / sub;
        if (this.grid.blocksProjectile(n.x, n.y)) {
          n.dead = true;
          this.fx.push({ type: 'netSplat', x: n.x, y: n.y, t: 0, life: 2.4 });
          Audio.netMiss();
          break;
        }
        if (!this.playerCaught && !p.isFullyHidden(this) &&
          dist2(n.x, n.y, p.x, p.y) < NET_CATCH_RADIUS * NET_CATCH_RADIUS) {
          n.dead = true;
          this.captureByNet(n);
          return;
        }
        if (n.dist >= n.max) {
          n.dead = true;
          this.fx.push({ type: 'netSplat', x: n.x, y: n.y, t: 0, life: 2.4 });
          break;
        }
      }
    }
    this.nets = this.nets.filter(n => !n.dead);
  }

  captureByNet(net) {
    this.playerCaught = true;
    this.caughtReason = 'net';
    this.fx.push({ type: 'netSplat', x: this.player.x, y: this.player.y, t: 0, life: 4 });
    Audio.netHit();
    this.shake = 1.4;
    this.hooks.onCaught?.('net');
  }

  /* --------------------------- États d'alerte --------------------------- */
  updateAlert(dt) {
    this.playerVisibleToSomeone = this.guards.some(g =>
      !g.isDown && g.suspicion > 0.9 && g.canSee(this.player.x, this.player.y, this.player.height, this)
      && !this.player.isFullyHidden(this));

    if (this.alertState === ALERT.ALERT) {
      if (this.playerVisibleToSomeone) {
        this.alertTimer = ALERT_DURATION;
        this.lastKnownPos = { x: this.player.x, y: this.player.y };
      } else {
        this.alertTimer -= dt;
        if (this.alertTimer <= 0) {
          this.alertState = ALERT.SEARCH;
          this.alertTimer = SEARCH_DURATION;
          for (const g of this.guards) if (!g.isDown) { g.state = STATE.SEARCH; g.searchSpots = null; g.timer = SEARCH_DURATION; }
          this.toast('Contact rompu. Les gardes fouillent le secteur.');
        }
      }
      // Capture au contact
      for (const g of this.guards) {
        if (g.isDown) continue;
        if (dist2(g.x, g.y, this.player.x, this.player.y) < CATCH_DIST * CATCH_DIST) {
          this.capture(g);
          return;
        }
      }
    } else if (this.alertState === ALERT.SEARCH) {
      this.alertTimer -= dt;
      if (this.alertTimer <= 0) {
        this.alertState = ALERT.CALM;
        this.hardened = true;
        for (const g of this.guards) if (!g.isDown) { g.backToPatrol(this); g.hardened = true; }
        this.toast('La fouille se relâche. Patrouilles durcies.');
        Audio.calmDown();
      }
      for (const g of this.guards) {
        if (g.isDown) continue;
        if (g.suspicion > 0.85 && dist2(g.x, g.y, this.player.x, this.player.y) < CATCH_DIST * CATCH_DIST) { this.capture(g); return; }
      }
    } else {
      // calme / suspicion : dérivé de l'état des gardes
      const anySuspect = this.guards.some(g => !g.isDown &&
        (g.state === STATE.SUSPICIOUS || g.state === STATE.TRACKING || g.suspicion > 0.15)) ||
        this.cameras.some(c => c.suspicion > 0.15);
      const next = anySuspect ? ALERT.SUSPECT : ALERT.CALM;
      if (next !== this.alertState) { this.alertState = next; this.hudDirty = true; }
    }
    this.anyTracking = this.guards.some(g => !g.isDown && g.state === STATE.TRACKING);

    const tension = this.alertState === ALERT.ALERT ? 2 : this.alertState === ALERT.SEARCH || this.alertState === ALERT.SUSPECT ? 1 : 0;
    Audio.setTension(tension);
  }

  raiseAlert(x, y, source) {
    this.lastKnownPos = { x, y };
    if (this.alertState !== ALERT.ALERT) {
      this.stats.detections++;
      this.toast('DÉTECTÉ ! Rompez le contact et cachez-vous.');
      Audio.alarm();
      this.shake = 1;
      this.fireHint('detected');
    }
    this.alertState = ALERT.ALERT;
    this.alertTimer = ALERT_DURATION;
    this.hudDirty = true;
    for (const g of this.guards) {
      if (g.isDown) continue;
      g.state = STATE.ALERT;
      g.route = null;
      g.searchSpots = null;
      g.suspicion = Math.max(g.suspicion, 0.6);
    }
  }

  raiseSearch(x, y, reason) {
    this.lastKnownPos = { x, y };
    if (this.alertState === ALERT.ALERT) return;
    this.alertState = ALERT.SEARCH;
    this.alertTimer = SEARCH_DURATION;
    this.hudDirty = true;
    for (const g of this.guards) {
      if (g.isDown) continue;
      g.state = STATE.SEARCH;
      g.searchSpots = null;
      g.timer = SEARCH_DURATION;
    }
  }

  capture(guard) {
    this.playerCaught = true;
    this.caughtBy = guard;
    this.caughtReason = 'contact';
    Audio.caught();
    this.shake = 1.4;
    this.hooks.onCaught?.('contact');
  }

  /* ------------------------------ Bruit ------------------------------ */
  emitNoise(x, y, radius, kind, source) {
    this.noises.push({ x, y, r: 0, max: radius, t: 0, life: 0.75, kind });
    if (kind !== 'step') this.stats.noiseMade++;
    for (const g of this.guards) g.hear(x, y, radius, this);
  }

  guardStepFx(guard) {
    const d = dist(guard.x, guard.y, this.player.x, this.player.y);
    if (d < 340) {
      const info = this.grid.infoPx(guard.x, guard.y);
      Audio.step(info.surface, 0.12 * (1 - d / 340));
    }
  }

  addFootprint(x, y, a, prone) {
    // `seq` croît avec le temps : suivre la piste = suivre les seq croissants,
    // c'est-à-dire aller dans le sens du déplacement du chat.
    this.footprints.push({ x, y, a, age: 0, prone, seq: this.footprintSeq++, tracked: false });
    if (this.footprints.length > 260) this.footprints.shift();
  }

  nearestFreshFootprint(x, y, radius) {
    let best = null, bd = radius * radius;
    for (const f of this.footprints) {
      if (f.age > FOOTPRINT_LIFE * 0.75) continue;
      const d = dist2(f.x, f.y, x, y);
      if (d < bd) { bd = d; best = f; }
    }
    return best;
  }

  /** Empreinte suivante de la piste : la plus ancienne parmi celles postérieures. */
  nextFootprint(seq, x, y, maxDist) {
    let best = null;
    const max2 = maxDist * maxDist;
    for (const f of this.footprints) {
      if (f.seq <= seq) continue;
      if (best && f.seq >= best.seq) continue;
      if (dist2(f.x, f.y, x, y) > max2) continue;
      best = f;
    }
    return best;
  }

  onTrailPickedUp(guard, fp) {
    Audio.suspicion();
    this.toast(fp.prone
      ? 'Un garde examine une trace de reptation.'
      : 'Un garde a trouvé vos empreintes et remonte la piste.');
    this.fireHint('trackSpotted');
  }

  onTrailLost(guard) {
    if (guard.trailSteps > 2) this.toast('La piste s\'arrête ici — le garde fouille les environs.');
  }

  /* ------------------------------ Lumière ------------------------------ */
  lightAt(x, y) {
    let l = this.ambient + this.grid.infoPx(x, y).light;
    for (const p of this.projectors) l += p.lightAt(x, y) * 0.9;
    return clamp(l, 0, 1.6);
  }

  /* ------------------------ Actions contextuelles ------------------------ */
  contextAction() {
    const p = this.player;
    if (p.hiding) return { type: 'unhide', label: 'Sortir', x: p.x, y: p.y };

    if (this.docPos && !p.hasDoc && dist2(p.x, p.y, this.docPos.x, this.docPos.y) < 30 * 30) {
      return { type: 'pickup', label: 'Ramasser', x: this.docPos.x, y: this.docPos.y };
    }

    // Assommage : garde proche, dans son dos, conscient
    let best = null, bd = 34 * 34;
    for (const g of this.guards) {
      if (g.isDown) continue;
      const d = dist2(g.x, g.y, p.x, p.y);
      if (d > bd) continue;
      const toPlayer = Math.atan2(p.y - g.y, p.x - g.x);
      if (angleDiff(toPlayer, g.angle) < 1.75) continue;   // il vous fait face : pas d'assommage
      if (!this.grid.lineOfSight(g.x, g.y, p.x, p.y, 2)) continue;
      bd = d; best = g;
    }
    if (best) return { type: 'knockout', label: 'Assommer', x: best.x, y: best.y, guard: best };

    // Casier
    for (const l of this.grid.markers.lockers) {
      if (dist2(l.x, l.y, p.x, p.y) < 34 * 34) return { type: 'hide', label: 'Se cacher', x: l.x, y: l.y, spot: l };
    }

    // Mur adjacent : frapper pour faire diversion
    const wall = this.adjacentWall();
    if (wall) return { type: 'knock', label: 'Frapper', x: wall.x, y: wall.y };
    return null;
  }

  adjacentWall() {
    const p = this.player;
    const r = p.radius + 9;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      const x = p.x + Math.cos(a) * r, y = p.y + Math.sin(a) * r;
      const t = this.grid.atPx(x, y);
      if (t === T.WALL || t === T.HIGH || t === T.GATE || t === T.LOCKER) {
        return { x, y, angle: a };
      }
    }
    return null;
  }

  doAction() {
    const act = this.contextAction();
    if (!act) return;
    const p = this.player;
    switch (act.type) {
      case 'pickup':
        p.hasDoc = true;
        this.docTaken = true;
        Audio.pickup();
        this.toast('Document confidentiel récupéré. Rejoignez la sortie.');
        this.fireHint('doc');
        this.saveCheckpoint();
        if (this.level.alertHardened) {
          this.hardened = true;
          for (const g of this.guards) { g.hardened = true; if (!g.isDown) g.speed *= 1.08; }
          this.raiseSearch(p.x, p.y, 'vol détecté');
        }
        this.hudDirty = true;
        break;
      case 'knockout': {
        const g = act.guard;
        g.knockOut(this.level.knockPermanent, this.level.knockDuration ?? 45);
        this.stats.knockouts++;
        Audio.knockout();
        this.emitNoise(g.x, g.y, 58, 'knockout', p);
        this.toast(this.level.knockPermanent ? 'Garde neutralisé.' : `Garde assommé (~${Math.round(this.level.knockDuration ?? 45)} s).`);
        break;
      }
      case 'knock':
        Audio.knock();
        this.emitNoise(act.x, act.y, 196, 'knock', p);
        this.fx.push({ type: 'knock', x: act.x, y: act.y, t: 0, life: 0.5 });
        break;
      case 'hide':
        p.hiding = true; p.hideSpot = act.spot;
        p.x = act.spot.x; p.y = act.spot.y;
        this.toast('Caché.');
        break;
      case 'unhide':
        p.hiding = false;
        break;
    }
  }

  /* ------------------------------- IEM ------------------------------- */
  throwEmp(dx, dy, power) {
    const p = this.player;
    if (p.emp <= 0) { this.toast('Plus de grenade IEM.'); return; }
    const range = EMP_RANGE * clamp(power, 0.25, 1);
    const clear = this.grid.rayCast(p.x, p.y, Math.atan2(dy, dx), range, 2);
    const d = Math.max(TILE * 0.6, clear);
    p.emp--;
    this.stats.empUsed++;
    this.hudDirty = true;
    Audio.empThrow();
    this.grenades.push(new EmpGrenade(p.x, p.y, p.x + dx * d, p.y + dy * d));
  }

  empBurst(x, y) {
    Audio.empBurst();
    this.fx.push({ type: 'emp', x, y, t: 0, life: 0.9, r: EMP_RADIUS });
    this.shake = 0.6;
    let hit = 0;
    for (const dev of this.devices) {
      if (dist2(dev.x, dev.y, x, y) < EMP_RADIUS * EMP_RADIUS) { dev.emp(EMP_DISABLE); hit++; }
      else if (dev.type === 'gate') {
        // un portail est large : on teste chacune de ses tuiles
        for (const [tx, ty] of dev.tiles) {
          const cx = (tx + 0.5) * TILE, cy = (ty + 0.5) * TILE;
          if (dist2(cx, cy, x, y) < EMP_RADIUS * EMP_RADIUS) { dev.emp(EMP_DISABLE); hit++; break; }
        }
      }
    }
    // Les lanceurs de filet sont électroniques : l'impulsion les enraye aussi.
    let jammed = 0;
    for (const g of this.guards) {
      if (g.isDown) continue;
      if (dist2(g.x, g.y, x, y) < EMP_RADIUS * EMP_RADIUS) {
        g.netJam = EMP_DISABLE;
        g.netAim = 0;
        g.netHold = false;
        jammed++;
      }
    }
    this.emitNoise(x, y, 128, 'emp', null);
    const parts = [];
    if (hit) parts.push(`${hit} dispositif(s)`);
    if (jammed) parts.push(`${jammed} lanceur(s) de filet`);
    this.toast(parts.length
      ? `IEM : ${parts.join(' et ')} neutralisé(s) ${EMP_DISABLE} s.`
      : 'IEM : aucun appareil dans le rayon.');
  }

  /* ---------------------------- Objectifs ---------------------------- */
  checkObjectives() {
    if (!this.player.hasDoc || this.won) return;
    for (const e of this.exits) {
      if (dist2(e.x, e.y, this.player.x, this.player.y) < (TILE * 0.8) ** 2) {
        this.won = true;
        Audio.win();
        this.hooks.onWin?.(this.stats);
        return;
      }
    }
  }

  /* ------------------------------ Divers ------------------------------ */
  toast(text) { this.hooks.onToast?.(text); }

  fireHint(key) {
    if (this.hintsFired.has(key)) return;
    const hint = (this.level.hints || []).find(h => h.at === key);
    if (!hint) return;
    this.hintsFired.add(key);
    this.hooks.onHint?.(hint.text);
  }

  /** Suspicion maximale actuelle, pour le HUD et les icônes. */
  maxSuspicion() {
    let m = 0;
    for (const g of this.guards) if (!g.isDown) m = Math.max(m, g.suspicion);
    for (const c of this.cameras) m = Math.max(m, c.suspicion);
    return m;
  }
}
