// Machine à états du jeu, HUD et boucle principale.
import { Input, initInput, updateInput, aimFromPointer } from '../core/input.js';
import { Audio } from '../core/audio.js';
import { storage, clamp, fmtTime } from '../core/util.js';
import { World, ALERT } from './world.js';
import { Renderer } from './render.js';
import { LEVELS, LEVEL_COUNT } from './levels.js';
import { POSTURE, POSTURE_DATA } from './player.js';
import { STATE } from './guard.js';
import { TILE } from './tiles.js';

const SCREENS = ['title', 'levels', 'howto', 'brief', 'pause', 'caught', 'win', 'end'];
const SAVE_KEY = 'nekoops.progress.v2';

/** Défis optionnels : ils donnent une raison de rejouer un niveau déjà réussi. */
const CHALLENGES = [
  { id: 'ghost', label: 'Fantôme — jamais repéré', test: st => st.detections === 0 },
  { id: 'pacifist', label: 'Sans les mains — aucun assommage', test: st => st.knockouts === 0 },
  { id: 'fast', label: st => `Éclair — sous ${Math.round(st.par / 60)} min`, test: st => st.time <= st.par },
  { id: 'intel', label: 'Dossier secondaire récupéré', test: st => !!st.hasIntel, needs: st => st.hasIntelObjective },
];

const levelPar = lv => 150 + (lv.guards?.length || 3) * 22;

const ALERT_LABEL = {
  [ALERT.CALM]: ['INFILTRATION', 'state-calm'],
  [ALERT.SUSPECT]: ['SUSPICION', 'state-suspect'],
  [ALERT.ALERT]: ['ALERTE', 'state-alert'],
  [ALERT.SEARCH]: ['RECHERCHE', 'state-search'],
};

export class Game {
  constructor() {
    this.canvas = document.getElementById('game');
    this.renderer = new Renderer(this.canvas);
    initInput(this.canvas);

    this.el = {
      overlay: document.getElementById('overlay'),
      hud: document.getElementById('hud'),
      touch: document.getElementById('touch'),
      alertBadge: document.getElementById('alertBadge'),
      alertText: document.getElementById('alertText'),
      objective: document.getElementById('objective'),
      levelTag: document.getElementById('levelTag'),
      empCount: document.getElementById('empCount'),
      empStat: document.getElementById('empStat'),
      intelStat: document.getElementById('intelStat'),
      postureIco: document.getElementById('postureIco'),
      postureText: document.getElementById('postureText'),
      toast: document.getElementById('toast'),
      tutorial: document.getElementById('tutorial'),
      tActionIco: document.getElementById('tActionIco'),
      tPostureIco: document.getElementById('tPostureIco'),
      tEmpCount: document.getElementById('tEmpCount'),
      levelGrid: document.getElementById('levelGrid'),
    };

    this.progress = storage.get(SAVE_KEY, { unlocked: 1, ranks: {}, medals: {} });
    if (!this.progress.medals) this.progress.medals = {};
    this.state = 'title';
    this.world = null;
    this.selectedLevel = 0;
    this.lastAim = { dx: 1, dy: 0, power: 1 };
    this.toastTimer = 0;

    this.bindMenus();
    this.showScreen('title');
    this.buildLevelGrid();
    this.updateBestTag();

    this.last = performance.now();
    requestAnimationFrame(this.frame.bind(this));
  }

  /* ----------------------------- Menus ----------------------------- */
  bindMenus() {
    const on = (id, fn) => document.getElementById(id).addEventListener('click', () => { Audio.resume(); Audio.ui(); fn(); });

    on('btnPlay', () => { this.selectedLevel = Math.min(this.progress.unlocked - 1, LEVEL_COUNT - 1); this.showBrief(); });
    on('btnLevels', () => { this.buildLevelGrid(); this.showScreen('levels'); });
    on('btnHowto', () => this.showScreen('howto'));
    on('btnStart', () => this.startLevel(this.selectedLevel));
    on('btnResume', () => this.resume());
    on('btnRestart', () => this.startLevel(this.world.levelIndex));
    on('btnRestart2', () => this.startLevel(this.world.levelIndex));
    on('btnRetry', () => this.retryCheckpoint());
    on('btnReplay', () => this.startLevel(this.world.levelIndex));
    on('btnNext', () => {
      const next = this.world.levelIndex + 1;
      if (next >= LEVEL_COUNT) { this.showEnd(); return; }
      this.selectedLevel = next; this.showBrief();
    });
    on('btnQuit', () => this.toTitle());
    on('btnQuit2', () => this.toTitle());
    on('btnQuit3', () => this.toTitle());
    on('btnEndMenu', () => this.toTitle());
    on('btnSound', () => {
      const enabled = Audio.toggle();
      document.getElementById('btnSound').textContent = `SON : ${enabled ? 'ON' : 'OFF'}`;
    });
    for (const b of document.querySelectorAll('[data-back]')) {
      b.addEventListener('click', () => { Audio.ui(); this.state === 'brief' ? this.showScreen('levels') : this.showScreen('title'); });
    }
  }

  showScreen(name) {
    this.state = name;
    for (const s of SCREENS) document.getElementById('scr-' + s)?.classList.add('hidden');
    if (name === 'play') {
      this.el.overlay.classList.add('hidden');
      this.el.hud.classList.remove('hidden');
      this.el.touch.classList.remove('hidden');
    } else {
      this.el.overlay.classList.remove('hidden');
      document.getElementById('scr-' + name)?.classList.remove('hidden');
      this.el.hud.classList.add('hidden');
      this.el.touch.classList.add('hidden');
    }
  }

  toTitle() { this.world = null; this.buildLevelGrid(); this.updateBestTag(); this.showScreen('title'); }

  buildLevelGrid() {
    const grid = this.el.levelGrid;
    grid.innerHTML = '';
    LEVELS.forEach((lv, i) => {
      const unlocked = i < this.progress.unlocked;
      const b = document.createElement('button');
      b.className = 'lvl' + (unlocked ? '' : ' locked');
      const rank = this.progress.ranks[i];
      const medals = this.progress.medals[i] || {};
      const got = Object.values(medals).filter(Boolean).length;
      const total = CHALLENGES.filter(c => !c.needs || c.needs({ hasIntelObjective: !!lv.intel })).length;
      b.innerHTML = `<div class="n">${String(i + 1).padStart(2, '0')}</div><div class="nm">${lv.name}</div>` +
        (rank ? `<div class="rk">${rank}</div><div class="md">${got}/${total} ✦</div>` : unlocked ? '' : '<div class="done">🔒</div>');
      if (unlocked) b.addEventListener('click', () => { Audio.resume(); Audio.ui(); this.selectedLevel = i; this.showBrief(); });
      grid.appendChild(b);
    });
  }

  updateBestTag() {
    const done = Object.keys(this.progress.ranks).length;
    document.getElementById('bestTag').textContent = done ? `${done}/${LEVEL_COUNT} niveaux réussis` : 'Nouvelle partie';
  }

  showBrief() {
    const lv = LEVELS[this.selectedLevel];
    document.getElementById('briefNum').textContent = String(this.selectedLevel + 1).padStart(2, '0');
    document.getElementById('briefName').textContent = lv.name;
    document.getElementById('briefText').textContent = lv.brief;
    document.getElementById('briefObjectives').innerHTML = lv.objectives.map(o => `<li>${o}</li>`).join('');

    const done = this.progress.medals[this.selectedLevel] || {};
    const st = { par: levelPar(lv), hasIntelObjective: !!lv.intel };
    document.getElementById('briefChallenges').innerHTML = CHALLENGES
      .filter(c => !c.needs || c.needs(st))
      .map(c => {
        const label = typeof c.label === 'function' ? c.label(st) : c.label;
        return `<li class="${done[c.id] ? 'done' : ''}"><span class="mk">${done[c.id] ? '✔' : '○'}</span>${label}</li>`;
      }).join('');
    this.showScreen('brief');
  }

  showEnd() {
    const ranks = Object.values(this.progress.ranks);
    document.getElementById('endStats').innerHTML =
      `<div><b>${ranks.length}</b> niveaux terminés</div>` +
      `<div>Rangs obtenus : <b>${ranks.join(' · ') || '—'}</b></div>`;
    this.showScreen('end');
  }

  /* ---------------------------- Partie ---------------------------- */
  startLevel(index, checkpoint = null) {
    Audio.resume();
    this.world = new World(index, checkpoint, {
      onToast: t => this.toast(t),
      onHint: t => this.hint(t),
      onCaught: (reason) => this.onCaught(reason),
      onDetected: () => { this.renderer.punch = 1; },
      onWin: stats => this.onWin(stats),
    });
    this.hintShown = null;
    this.el.tutorial.classList.add('hidden');
    this.el.levelTag.textContent = `${String(index + 1).padStart(2, '0')} · ${LEVELS[index].name}`;
    this.showScreen('play');
    this.syncHud(true);
    if (!checkpoint) this.world.fireHint('start');
  }

  retryCheckpoint() {
    const cp = this.world.checkpoint;
    this.startLevel(this.world.levelIndex, cp);
    this.toast(`Reprise ${cp.label}.`);
  }

  pause() {
    if (this.state !== 'play') return;
    const w = this.world;
    document.getElementById('pauseInfo').innerHTML =
      `<div>${LEVELS[w.levelIndex].name}</div>` +
      `<div>Temps : <b>${fmtTime(w.stats.time)}</b> · Détections : <b>${w.stats.detections}</b></div>` +
      `<div>IEM utilisées : <b>${w.stats.empUsed}</b> · Assommages : <b>${w.stats.knockouts}</b></div>`;
    document.getElementById('btnSound').textContent = `SON : ${Audio.enabled ? 'ON' : 'OFF'}`;
    this.showScreen('pause');
  }

  resume() { if (this.world) this.showScreen('play'); }

  onCaught(reason) {
    const w = this.world;
    const cause = reason === 'net'
      ? 'Un filet vous a immobilisé : la mission est perdue.'
      : `Un garde vous a rattrapé au contact après ${w.stats.detections} détection(s).`;
    document.getElementById('caughtReason').textContent =
      `${cause} Vous devez recommencer — au dernier point de contrôle (${w.checkpoint.label}) ou depuis le début du niveau.`;
    document.getElementById('caughtTitle').textContent = reason === 'net' ? 'PRIS AU FILET' : 'CAPTURÉ';
    // Si le joueur a déjà relancé une partie entre-temps, l'écran ne doit pas s'imposer.
    setTimeout(() => { if (this.world === w && w.playerCaught) this.showScreen('caught'); }, 800);
  }

  onWin(stats) {
    const idx = this.world.levelIndex;
    const lv = LEVELS[idx];
    const st = { ...stats, par: levelPar(lv) };
    const earned = {};
    for (const c of CHALLENGES) {
      if (c.needs && !c.needs(st)) continue;
      earned[c.id] = c.test(st);
    }
    const saved = this.progress.medals[idx] || {};
    for (const k of Object.keys(earned)) saved[k] = saved[k] || earned[k];
    this.progress.medals[idx] = saved;

    document.getElementById('winChallenges').innerHTML = CHALLENGES
      .filter(c => !c.needs || c.needs(st))
      .map(c => {
        const label = typeof c.label === 'function' ? c.label(st) : c.label;
        return `<li class="${earned[c.id] ? 'done' : ''}"><span class="mk">${earned[c.id] ? '✔' : '✕'}</span>${label}</li>`;
      }).join('');

    const rank = computeRank(stats, lv);
    const prev = this.progress.ranks[idx];
    if (!prev || RANK_ORDER.indexOf(rank) < RANK_ORDER.indexOf(prev)) this.progress.ranks[idx] = rank;
    this.progress.unlocked = Math.max(this.progress.unlocked, Math.min(idx + 2, LEVEL_COUNT));
    storage.set(SAVE_KEY, this.progress);

    document.getElementById('winStats').innerHTML =
      `<div>Temps : <b>${fmtTime(stats.time)}</b></div>` +
      `<div>Détections : <b>${stats.detections}</b> · Assommages : <b>${stats.knockouts}</b></div>` +
      `<div>IEM utilisées : <b>${stats.empUsed}</b></div>` +
      (stats.pebbles ? `<div>Cailloux lancés : <b>${stats.pebbles}</b> · Corps dissimulés : <b>${stats.bodiesHidden}</b></div>` : '') +
      (stats.detections === 0 ? '<div style="color:#3fbf7f">Infiltration parfaite : jamais repéré.</div>' : '');
    document.getElementById('winRank').textContent = rank;
    document.getElementById('btnNext').textContent = idx + 1 >= LEVEL_COUNT ? 'FIN DE CAMPAGNE' : 'NIVEAU SUIVANT';
    const w = this.world;
    setTimeout(() => { if (this.world === w && w.won) this.showScreen('win'); }, 600);
  }

  /* ------------------------------ HUD ------------------------------ */
  toast(text) {
    this.el.toast.innerHTML = text;
    this.el.toast.classList.add('show');
    this.toastTimer = 3.2;
  }

  hint(text) {
    this.el.tutorial.innerHTML = text;
    this.el.tutorial.classList.remove('hidden');
    this.hintTimer = 8;
  }

  syncHud(force) {
    const w = this.world;
    if (!w) return;
    let [label, cls] = ALERT_LABEL[w.alertState];
    if (w.anyTracking && w.alertState === ALERT.SUSPECT) label = 'PISTAGE';
    if (this.lastAlertCls !== cls || this.lastAlertLabel !== label) {
      this.el.alertBadge.className = 'badge ' + cls;
      this.el.alertText.textContent = label;
      this.lastAlertCls = cls;
      this.lastAlertLabel = label;
    }
    const obj = w.player.hasDoc
      ? "Objectif : exfiltration — les renforts sont là"
      : 'Objectif : récupérer le document';
    if (this.lastObj !== obj) { this.el.objective.textContent = obj; this.lastObj = obj; }

    if (force) {
      this.el.intelStat.classList.toggle('hidden', !w.intelPos);
    }
    if (force || this.lastIntel !== w.hasIntel) {
      this.el.intelStat.classList.toggle('got', w.hasIntel);
      this.lastIntel = w.hasIntel;
    }
    if (force || this.lastEmp !== w.player.emp) {
      this.el.empCount.textContent = w.player.emp;
      this.el.tEmpCount.textContent = w.player.emp;
      this.el.empStat.classList.toggle('empty', w.player.emp === 0);
      this.lastEmp = w.player.emp;
    }
    if (force || this.lastPosture !== w.player.posture) {
      const d = POSTURE_DATA[w.player.posture];
      this.el.postureIco.textContent = d.icon;
      this.el.postureText.textContent = d.name;
      // Le bouton tactile montre la posture actuelle : appuyer dessus fait défiler
      // debout → accroupi → allongé → debout.
      this.el.tPostureIco.textContent = d.icon;
      this.lastPosture = w.player.posture;
    }
    const act = w.contextAction();
    const ico = act ? ({
      pickup: '📄', knockout: '💤', knock: '✊', hide: '🚪', unhide: '🚪',
      climb: '🧗', drag: '🧲', drop: '👋', intel: '📁',
    })[act.type] || '✋' : '✋';
    if (this.lastActIco !== ico) { this.el.tActionIco.textContent = ico; this.lastActIco = ico; }
  }

  /* ----------------------------- Boucle ----------------------------- */
  frame(now) {
    let dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    updateInput();

    if (this.state === 'play' && this.world) {
      this.handleGameInput(dt);
      this.renderer.scouting = Input.scout && !this.world.playerCaught;
      dt *= this.world.timeScale(dt);      // ralenti bref au moment de la détection
      this.world.update(dt, Input);
      this.renderer.update(dt, this.world);
      this.contextualHints();
      this.syncHud(false);
    } else if (this.world && (this.state === 'caught' || this.state === 'win')) {
      this.world.update(dt, { move: { x: 0, y: 0 }, sprint: false });
      this.renderer.update(dt, this.world);
    }

    if (this.world) this.renderer.draw(this.world, this.aimState);

    // Minuteries d'affichage
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.el.toast.classList.remove('show');
    }
    if (this.hintTimer > 0) {
      this.hintTimer -= dt;
      if (this.hintTimer <= 0) this.el.tutorial.classList.add('hidden');
    }

    // Pause accessible depuis toutes les vues de jeu
    if (Input.take('pause')) {
      Audio.resume();
      if (this.state === 'play') this.pause();
      else if (this.state === 'pause') this.resume();
    }

    requestAnimationFrame(this.frame.bind(this));
  }

  handleGameInput(dt) {
    const w = this.world, p = w.player;

    if (Input.take('crouch')) p.setPosture(p.posture === POSTURE.CROUCH ? POSTURE.STAND : POSTURE.CROUCH, w);
    if (Input.take('prone')) p.setPosture(p.posture === POSTURE.PRONE ? POSTURE.STAND : POSTURE.PRONE, w);
    if (Input.take('stand')) p.setPosture(POSTURE.STAND, w);
    if (Input.take('cyclePosture')) p.cyclePosture(w);
    if (Input.take('action')) w.doAction();
    if (Input.take('restart')) { this.retryCheckpoint(); return; }

    p.sprint = Input.sprint;

    // Visée d'un lancer (caillou ou IEM)
    const kind = Input.aimKind;
    const canAim = kind === 'pebble' ? w.pebbleCd <= 0 : p.emp > 0;
    if (Input.aim.active && canAim) {
      let aim;
      if (Input.usingTouch || Input._padAim) aim = { dx: Input.aim.dx, dy: Input.aim.dy, power: Input.aim.power };
      else {
        const s = this.renderer.worldToScreen(p.x, p.y);
        aim = aimFromPointer(s.x, s.y);
      }
      this.lastAim = aim;
      this.lastAimKind = kind;
      this.aimState = { active: true, kind, ...aim };
    } else {
      this.aimState = { active: false };
    }
    if (Input.take('throw')) {
      const a = this.lastAim;
      if (a) {
        if (this.lastAimKind === 'pebble') w.throwPebble(a.dx, a.dy, a.power);
        else w.throwEmp(a.dx, a.dy, a.power);
      }
    }
  }

  /** Indices contextuels : ils n'apparaissent qu'une fois, au bon moment. */
  contextualHints() {
    const w = this.world;
    if (Input.scout) w.fireHint('scout');
    const act0 = w.contextAction();
    if (act0 && act0.type === 'climb') w.fireHint('climbNear');
    if (w.maxSuspicion() > 0.3) w.fireHint('seen');
    const act = w.contextAction();
    if (act && act.type === 'knockout') w.fireHint('nearGuardBack');
    if (w.guards.some(g => g.reason === 'traces')) w.fireHint('trackSpotted');
    for (const g of w.gates) {
      const d = Math.hypot(g.x - w.player.x, g.y - w.player.y);
      if (d < TILE * 3) { w.fireHint('nearGate'); break; }
    }
    if (w.guards.filter(g => !g.isDown && Math.hypot(g.x - w.player.x, g.y - w.player.y) < TILE * 7).length >= 2) {
      w.fireHint('pair');
    }
  }
}

const RANK_ORDER = ['S', 'A', 'B', 'C'];

/** Rang : discrétion d'abord, rapidité ensuite (hors périmètre V1 du brief, offert en bonus). */
function computeRank(stats, level) {
  const par = 150 + (level.guards?.length || 3) * 22;
  let score = 100;
  score -= stats.detections * 28;
  score -= stats.knockouts * 6;
  score -= Math.max(0, stats.time - par) * 0.12;
  score -= stats.empUsed * 3;
  if (stats.hasIntel) score += 6;
  if (score >= 92) return 'S';
  if (score >= 74) return 'A';
  if (score >= 52) return 'B';
  return 'C';
}
