// Audio 100 % procédural (WebAudio) : aucun asset externe à charger.
// Le son est une mécanique : pas différenciés par surface, jingle de suspicion,
// sirène d'alerte, et musique dynamique en trois couches (calme / tension / urgence).
import { clamp } from './util.js';

let ctx = null, master = null, musicGain = null, sfxGain = null;
let enabled = true, started = false;
const layers = {};

export const Audio = {
  get enabled() { return enabled; },

  init() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { enabled = false; return; }
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = 0.85; master.connect(ctx.destination);
    musicGain = ctx.createGain(); musicGain.gain.value = 0.5; musicGain.connect(master);
    sfxGain = ctx.createGain(); sfxGain.gain.value = 0.9; sfxGain.connect(master);
  },

  resume() {
    this.init();
    if (ctx && ctx.state === 'suspended') ctx.resume();
    if (ctx && !started) { started = true; buildMusic(); }
  },

  toggle() {
    enabled = !enabled;
    if (master) master.gain.value = enabled ? 0.85 : 0;
    return enabled;
  },

  /** Intensité musicale 0 = calme, 1 = suspicion, 2 = alerte. */
  setTension(level, dt) {
    if (!ctx || !started) return;
    const t = ctx.currentTime;
    const set = (g, v) => g && g.gain.setTargetAtTime(v, t, 0.55);
    set(layers.calm, level >= 2 ? 0.16 : 0.34);
    set(layers.tension, level >= 1 ? 0.30 : 0.0);
    set(layers.urgency, level >= 2 ? 0.30 : 0.0);
    if (layers.pulseRate) layers.pulseRate.value = level >= 2 ? 3.4 : level >= 1 ? 1.7 : 0.85;
  },

  /* ------------------------- Effets ------------------------- */
  step(surface, loud) {
    if (!ready()) return;
    const vol = clamp(loud, 0.05, 1) * 0.28;
    switch (surface) {
      case 'snow': noiseBurst(0.09, 900, vol * 0.55, 'lowpass'); break;
      case 'mud': noiseBurst(0.11, 500, vol * 0.7, 'lowpass'); break;
      case 'metal': noiseBurst(0.05, 3200, vol * 0.9, 'bandpass'); tone(420, 0.05, vol * 0.25, 'square'); break;
      case 'grass': noiseBurst(0.08, 2400, vol * 0.5, 'highpass'); break;
      default: noiseBurst(0.045, 1500, vol * 0.6, 'bandpass');
    }
  },

  knock() { if (!ready()) return; tone(120, 0.16, 0.5, 'sine', 60); noiseBurst(0.12, 340, 0.32, 'lowpass'); },
  pebbleThrow() { if (!ready()) return; noiseBurst(0.07, 2600, 0.1, 'highpass'); },
  pebbleLand(surface) {
    if (!ready()) return;
    if (surface === 'metal') { tone(1400, 0.1, 0.2, 'square', 700); noiseBurst(0.14, 3000, 0.16, 'bandpass'); }
    else if (surface === 'snow' || surface === 'mud') noiseBurst(0.1, 500, 0.16, 'lowpass');
    else { tone(700, 0.07, 0.16, 'triangle', 380); noiseBurst(0.09, 1600, 0.14, 'bandpass'); }
  },
  climb() { if (!ready()) return; noiseBurst(0.22, 800, 0.14, 'bandpass'); },
  land() { if (!ready()) return; tone(150, 0.12, 0.2, 'sine', 70); noiseBurst(0.1, 600, 0.14, 'lowpass'); },
  drag() { if (!ready()) return; noiseBurst(0.3, 420, 0.1, 'lowpass'); },
  pickup() { if (!ready()) return; tone(660, 0.09, 0.24); setTimeout(() => tone(990, 0.16, 0.22), 90); },
  knockout() { if (!ready()) return; noiseBurst(0.16, 220, 0.42, 'lowpass'); tone(90, 0.2, 0.3, 'sine', 45); },
  empThrow() { if (!ready()) return; noiseBurst(0.09, 1800, 0.18, 'bandpass'); },
  empBurst() {
    if (!ready()) return;
    tone(1600, 0.35, 0.3, 'sawtooth', 90);
    noiseBurst(0.4, 2600, 0.3, 'bandpass');
  },
  suspicion() { if (!ready()) return; tone(880, 0.1, 0.22, 'triangle'); setTimeout(() => tone(1174, 0.12, 0.18, 'triangle'), 95); },

  // Lanceur de filet : montée en charge, tir, sifflement, impact.
  netAim() { if (!ready()) return; tone(300, 0.5, 0.12, 'sawtooth', 900); },
  netLaunch() {
    if (!ready()) return;
    tone(180, 0.12, 0.34, 'square', 70);
    noiseBurst(0.5, 2200, 0.2, 'bandpass');
  },
  netMiss() { if (!ready()) return; noiseBurst(0.18, 900, 0.16, 'lowpass'); },
  netHit() {
    if (!ready()) return;
    noiseBurst(0.5, 700, 0.4, 'lowpass');
    tone(140, 0.5, 0.34, 'square', 50);
  },
  alarm() {
    if (!ready()) return;
    for (let i = 0; i < 3; i++) setTimeout(() => { tone(740, 0.28, 0.24, 'square', 980); }, i * 300);
  },
  calmDown() { if (!ready()) return; tone(520, 0.2, 0.14, 'sine', 380); },
  caught() { if (!ready()) return; tone(220, 0.7, 0.35, 'sawtooth', 60); noiseBurst(0.6, 400, 0.25, 'lowpass'); },
  win() {
    if (!ready()) return;
    [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.3, 0.2, 'triangle'), i * 130));
  },
  ui() { if (!ready()) return; tone(600, 0.05, 0.1, 'square'); },
  gate() { if (!ready()) return; tone(300, 0.18, 0.16, 'square', 160); },
};

function ready() { return enabled && ctx && ctx.state === 'running'; }

function tone(freq, dur, vol, type = 'sine', endFreq = null) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, ctx.currentTime);
  if (endFreq) o.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), ctx.currentTime + dur);
  g.gain.setValueAtTime(0, ctx.currentTime);
  g.gain.linearRampToValueAtTime(vol, ctx.currentTime + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
  o.connect(g); g.connect(sfxGain); o.start(); o.stop(ctx.currentTime + dur + 0.02);
}

let noiseBuf = null;
function getNoise() {
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 1.2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}

function noiseBurst(dur, freq, vol, filterType = 'lowpass') {
  const src = ctx.createBufferSource(); src.buffer = getNoise();
  src.loop = true;
  const f = ctx.createBiquadFilter(); f.type = filterType; f.frequency.value = freq; f.Q.value = 1.1;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
  src.connect(f); f.connect(g); g.connect(sfxGain);
  src.start(); src.stop(ctx.currentTime + dur + 0.02);
}

/* --------------------- Musique en trois couches --------------------- */
function buildMusic() {
  // Couche 1 : nappe grave continue (infiltration calme)
  const calm = ctx.createGain(); calm.gain.value = 0.34; calm.connect(musicGain);
  layers.calm = calm;
  [55, 82.5, 110].forEach((f, i) => {
    const o = ctx.createOscillator(); o.type = i === 2 ? 'triangle' : 'sine';
    o.frequency.value = f;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.05 + i * 0.03;
    const lg = ctx.createGain(); lg.gain.value = 0.6;
    lfo.connect(lg); lg.connect(o.frequency);
    const g = ctx.createGain(); g.gain.value = 0.12 / (i + 1);
    o.connect(g); g.connect(calm); o.start(); lfo.start();
  });

  // Couche 2 : arpège tendu filtré (suspicion)
  const tension = ctx.createGain(); tension.gain.value = 0; tension.connect(musicGain);
  layers.tension = tension;
  const arp = ctx.createOscillator(); arp.type = 'square'; arp.frequency.value = 220;
  const arpFilter = ctx.createBiquadFilter(); arpFilter.type = 'lowpass'; arpFilter.frequency.value = 700; arpFilter.Q.value = 6;
  const arpGain = ctx.createGain(); arpGain.gain.value = 0;
  arp.connect(arpFilter); arpFilter.connect(arpGain); arpGain.connect(tension); arp.start();
  // Pulsation qui ouvre le gain — la vitesse suit la tension
  const pulse = ctx.createOscillator(); pulse.type = 'sawtooth'; pulse.frequency.value = 0.85;
  const pulseGain = ctx.createGain(); pulseGain.gain.value = 0.16;
  pulse.connect(pulseGain); pulseGain.connect(arpGain.gain); pulse.start();
  layers.pulseRate = pulse.frequency;
  // Notes de l'arpège
  const notes = [220, 261.6, 293.7, 220, 196, 261.6];
  let ni = 0;
  setInterval(() => {
    if (!ctx || ctx.state !== 'running') return;
    arp.frequency.setTargetAtTime(notes[ni++ % notes.length], ctx.currentTime, 0.02);
  }, 640);

  // Couche 3 : percussion d'urgence (alerte)
  const urgency = ctx.createGain(); urgency.gain.value = 0; urgency.connect(musicGain);
  layers.urgency = urgency;
  const heart = ctx.createOscillator(); heart.type = 'sine'; heart.frequency.value = 62;
  const hGain = ctx.createGain(); hGain.gain.value = 0;
  heart.connect(hGain); hGain.connect(urgency); heart.start();
  const beat = ctx.createOscillator(); beat.type = 'square'; beat.frequency.value = 2.2;
  const bg = ctx.createGain(); bg.gain.value = 0.5;
  beat.connect(bg); bg.connect(hGain.gain); beat.start();
}
