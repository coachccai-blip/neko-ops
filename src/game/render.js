// Rendu 2D : sol, obstacles, cônes de vision, entités, effets.
// Style « animation japonaise militaire » : palette contrastée, silhouettes lisibles
// en vue de dessus, cônes translucides toujours visibles (brief §3 et §11).
import { clamp, lerp, TAU, easeOutCubic } from '../core/util.js';
import { TILE, T } from './tiles.js';
import { POSTURE } from './player.js';
import { STATE, NET } from './guard.js';
import { ALERT } from './world.js';

const PALETTES = {
  day: { floor: '#5c6552', floor2: '#59624f', wall: '#39402f', wallTop: '#4e573f', sky: '#2b3126' },
  indoor: { floor: '#454f5a', floor2: '#424c57', wall: '#2b323b', wallTop: '#3c454f', sky: '#1b2027' },
  snow: { floor: '#ccd9e3', floor2: '#c6d4de', wall: '#5a6572', wallTop: '#72808f', sky: '#8fa2b3' },
  night: { floor: '#2e3742', floor2: '#2c343f', wall: '#1d232b', wallTop: '#2a323c', sky: '#141920' },
};

const TILE_COLORS = {
  [T.SNOW]: ['#d7e3ec', '#d2dee8'],
  [T.MUD]: ['#4a3f33', '#473c30'],
  [T.METAL]: ['#4d5661', '#4a535e'],
  [T.WOOD]: ['#5c4a35', '#584631'],
  [T.GRASS]: ['#3d5c37', '#3a5834'],
  [T.SHADOW]: ['#1d232b', '#1b2128'],
  [T.EXIT]: ['#2f6b4a', '#2c6647'],
};

const MARGIN = 3 * TILE;   // marge de caméra tolérée au-delà des murs extérieurs

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.cam = { x: 0, y: 0, zoom: 1 };
    this.resize();
    addEventListener('resize', () => this.resize());
    if (window.visualViewport) visualViewport.addEventListener('resize', () => this.resize());
  }

  resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = this.canvas.clientWidth || innerWidth;
    const h = this.canvas.clientHeight || innerHeight;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.dpr = dpr;
    this.w = w; this.h = h;
  }

  /**
   * Zoom adapté : on vise un nombre de tuiles visibles sur la plus petite dimension
   * de l'écran, pour que la lecture des menaces reste identique du mobile au grand écran.
   * Légèrement plus serré en intérieur (couloirs), plus large en extérieur.
   */
  targetZoom(world) {
    // Repérage : on recule pour lire la scène, au prix de la précision.
    const tiles = (world.level.env === 'indoor' ? 16.5 : 18.5) * (this.scouting ? 1.55 : 1);
    const z = clamp(Math.min(this.w, this.h) / (TILE * tiles), 0.42, 1.4);
    // On ne descend pas sous le zoom qui remplit l'écran (une marge de quelques
    // tuiles hors carte est tolérée) : pas de grandes bandes vides en portrait.
    const m = 2 * MARGIN;
    const cover = Math.max(this.w / (world.grid.pxW + m), this.h / (world.grid.pxH + m));
    return Math.max(z, cover);
  }

  update(dt, world) {
    const p = world.player;
    // Caméra centrée, légèrement anticipative dans la direction du regard
    const lead = (this.scouting ? 150 : 46) * (p.moveSpeed > 8 || this.scouting ? 1 : 0.35);
    const tx = p.x + Math.cos(p.angle) * lead;
    const ty = p.y + Math.sin(p.angle) * lead;
    const k = 1 - Math.pow(0.0015, dt);
    this.cam.x = lerp(this.cam.x, tx, k);
    this.cam.y = lerp(this.cam.y, ty, k);
    this.punch = Math.max(0, (this.punch || 0) - dt * 2.6);
    const target = this.targetZoom(world) * (1 + this.punch * 0.1);
    this.cam.zoom = lerp(this.cam.zoom || 1, target, 1 - Math.pow(this.scouting ? 0.0005 : 0.02, dt));

    // Bornage sur la carte, avec une petite marge hors les murs
    const halfW = this.w / (2 * this.cam.zoom), halfH = this.h / (2 * this.cam.zoom);
    const gw = world.grid.pxW, gh = world.grid.pxH;
    this.cam.x = gw + 2 * MARGIN < halfW * 2 ? gw / 2 : clamp(this.cam.x, halfW - MARGIN, gw - halfW + MARGIN);
    this.cam.y = gh + 2 * MARGIN < halfH * 2 ? gh / 2 : clamp(this.cam.y, halfH - MARGIN, gh - halfH + MARGIN);
  }

  draw(world, aimState) {
    const ctx = this.ctx;
    const pal = PALETTES[world.level.env] || PALETTES.indoor;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.fillStyle = pal.sky;
    ctx.fillRect(0, 0, this.w, this.h);

    const shake = world.shake > 0 ? world.shake * 5 : 0;
    const sx = shake ? (Math.random() - 0.5) * shake : 0;
    const sy = shake ? (Math.random() - 0.5) * shake : 0;

    ctx.translate(this.w / 2 + sx, this.h / 2 + sy);
    ctx.scale(this.cam.zoom, this.cam.zoom);
    ctx.translate(-this.cam.x, -this.cam.y);

    const view = this.viewBounds();
    this.drawFloor(ctx, world, pal, view);
    this.drawFootprints(ctx, world);
    this.drawExit(ctx, world);
    this.drawLights(ctx, world);
    this.drawVisionCones(ctx, world);
    this.drawNoises(ctx, world);
    this.drawBlocks(ctx, world, pal, view);
    this.drawDocument(ctx, world);
    this.drawIntel(ctx, world);
    this.drawGrenades(ctx, world);
    this.drawPebbles(ctx, world);
    this.drawNetAiming(ctx, world);
    this.drawGuards(ctx, world);
    this.drawNets(ctx, world);
    this.drawPlayer(ctx, world);
    this.drawGrassOverlay(ctx, world, view);
    this.drawFx(ctx, world);
    this.drawIndicators(ctx, world);
    if (aimState && aimState.active) this.drawAim(ctx, world, aimState);

    ctx.restore();
    this.drawVignette(ctx, world);
    this.drawThreatArrows(ctx, world);
  }

  viewBounds() {
    const halfW = this.w / (2 * this.cam.zoom) + TILE, halfH = this.h / (2 * this.cam.zoom) + TILE;
    return {
      x0: Math.max(0, Math.floor((this.cam.x - halfW) / TILE)),
      x1: Math.ceil((this.cam.x + halfW) / TILE),
      y0: Math.max(0, Math.floor((this.cam.y - halfH) / TILE)),
      y1: Math.ceil((this.cam.y + halfH) / TILE),
    };
  }

  /* ------------------------------ Sol ------------------------------ */
  drawFloor(ctx, world, pal, view) {
    const g = world.grid;
    for (let y = view.y0; y <= Math.min(view.y1, g.h - 1); y++) {
      for (let x = view.x0; x <= Math.min(view.x1, g.w - 1); x++) {
        const t = g.at(x, y);
        if (t === T.WALL || t === T.HIGH || t === T.LOCKER) continue;
        const alt = ((x * 7 + y * 13) % 5) < 2;
        let c;
        if (TILE_COLORS[t]) c = TILE_COLORS[t][alt ? 1 : 0];
        else if (t === T.DUCT) c = alt ? '#343c45' : '#2f363e';
        else if (t === T.LOW) c = alt ? pal.floor2 : pal.floor;
        else if (t === T.GATE) c = alt ? pal.floor2 : pal.floor;
        else c = alt ? pal.floor2 : pal.floor;
        ctx.fillStyle = c;
        ctx.fillRect(x * TILE, y * TILE, TILE + 0.5, TILE + 0.5);

        if (t === T.DUCT) {
          ctx.strokeStyle = 'rgba(150,175,200,.22)';
          ctx.lineWidth = 1;
          ctx.strokeRect(x * TILE + 2.5, y * TILE + 2.5, TILE - 5, TILE - 5);
          ctx.beginPath();
          for (let i = 1; i < 4; i++) { ctx.moveTo(x * TILE + 3, y * TILE + i * TILE / 4); ctx.lineTo(x * TILE + TILE - 3, y * TILE + i * TILE / 4); }
          ctx.stroke();
        }
      }
    }
  }

  drawExit(ctx, world) {
    const pulse = 0.35 + 0.25 * Math.sin(world.time * 3);
    ctx.save();
    for (const e of world.exits) {
      ctx.fillStyle = world.player.hasDoc ? `rgba(63,191,127,${pulse})` : 'rgba(63,191,127,.13)';
      ctx.fillRect(e.x - TILE / 2, e.y - TILE / 2, TILE, TILE);
      ctx.strokeStyle = world.player.hasDoc ? 'rgba(120,255,190,.85)' : 'rgba(120,255,190,.28)';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(e.x - TILE / 2 + 1, e.y - TILE / 2 + 1, TILE - 2, TILE - 2);
    }
    ctx.restore();
  }

  drawFootprints(ctx, world) {
    for (const f of world.footprints) {
      const a = clamp(1 - f.age / 26, 0, 1) * 0.55;
      if (a <= 0.02) continue;
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(f.a);
      // Une empreinte déjà repérée par un garde vire à l'ambre : on voit la piste remontée.
      ctx.fillStyle = f.tracked ? `rgba(240,180,41,${Math.min(0.85, a + 0.25)})` : `rgba(28,34,42,${a})`;
      if (f.prone) ctx.fillRect(-7, -4.5, 14, 9);
      else { ctx.beginPath(); ctx.ellipse(0, 0, 4.2, 2.6, 0, 0, TAU); ctx.fill(); }
      ctx.restore();
    }
  }

  drawLights(ctx, world) {
    for (const p of world.projectors) {
      if (p.disabled > 0) continue;
      const grd = ctx.createRadialGradient(p.x, p.y, 4, p.x, p.y, p.radius);
      grd.addColorStop(0, 'rgba(255,244,200,.42)');
      grd.addColorStop(0.6, 'rgba(255,238,180,.18)');
      grd.addColorStop(1, 'rgba(255,238,180,0)');
      ctx.fillStyle = grd;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.radius, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(255,240,190,.35)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.radius, 0, TAU); ctx.stroke();
    }
  }

  /* --------------------------- Cônes de vision --------------------------- */
  drawVisionCones(ctx, world) {
    for (const g of world.guards) {
      if (g.isDown) continue;
      const color = g.state === STATE.ALERT ? [230, 70, 55]
        : g.state === STATE.SEARCH ? [255, 150, 70]
          : g.state === STATE.TRACKING ? [245, 165, 60]
            : g.suspicion > 0.25 ? [240, 180, 41] : [110, 170, 220];
      this.cone(ctx, world, g.x, g.y, g.angle, g.fov, g.range, color, 0.16);
    }
    for (const c of world.cameras) {
      if (c.disabled > 0) continue;
      const color = c.suspicion > 0.25 ? [240, 180, 41] : [180, 120, 220];
      this.cone(ctx, world, c.x, c.y, c.angle, c.arc, c.range, color, 0.15);
    }
  }

  cone(ctx, world, x, y, angle, fov, range, rgb, alpha) {
    const steps = 26;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let i = 0; i <= steps; i++) {
      const a = angle - fov / 2 + (fov * i) / steps;
      const d = world.grid.rayCast(x, y, a, range, 2);
      ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
    }
    ctx.closePath();
    const grd = ctx.createRadialGradient(x, y, 4, x, y, range);
    grd.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha * 2.1})`);
    grd.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
    ctx.fillStyle = grd;
    ctx.fill();
    ctx.strokeStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},.28)`;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  drawNoises(ctx, world) {
    for (const n of world.noises) {
      const k = n.t / n.life;
      const r = easeOutCubic(k) * n.max;
      const a = (1 - k) * (n.kind === 'step' ? 0.22 : 0.5);
      ctx.strokeStyle = n.kind === 'emp' ? `rgba(120,200,255,${a})` : `rgba(240,220,180,${a})`;
      ctx.lineWidth = n.kind === 'step' ? 1.3 : 2.2;
      ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, TAU); ctx.stroke();
    }
  }

  /* --------------------------- Murs et caisses --------------------------- */
  drawBlocks(ctx, world, pal, view) {
    const g = world.grid;
    for (let y = view.y0; y <= Math.min(view.y1, g.h - 1); y++) {
      for (let x = view.x0; x <= Math.min(view.x1, g.w - 1); x++) {
        const t = g.at(x, y);
        const px = x * TILE, py = y * TILE;
        if (t === T.WALL) {
          ctx.fillStyle = pal.wall;
          ctx.fillRect(px, py, TILE + 0.5, TILE + 0.5);
          ctx.fillStyle = pal.wallTop;
          ctx.fillRect(px, py, TILE + 0.5, 4);
          ctx.fillStyle = 'rgba(0,0,0,.22)';
          ctx.fillRect(px, py + TILE - 4, TILE + 0.5, 4);
        } else if (t === T.HIGH) {
          ctx.fillStyle = '#6b5a3c';
          ctx.fillRect(px + 1, py + 1, TILE - 2, TILE - 2);
          ctx.fillStyle = '#7d6a48';
          ctx.fillRect(px + 1, py + 1, TILE - 2, 5);
          ctx.strokeStyle = 'rgba(0,0,0,.4)'; ctx.lineWidth = 1.5;
          ctx.strokeRect(px + 1.5, py + 1.5, TILE - 3, TILE - 3);
          ctx.beginPath(); ctx.moveTo(px + 3, py + 3); ctx.lineTo(px + TILE - 3, py + TILE - 3); ctx.stroke();
        } else if (t === T.LOW) {
          // Muret / caisse basse : on la franchit du regard debout, elle couvre accroupi.
          ctx.fillStyle = 'rgba(0,0,0,.25)';
          ctx.fillRect(px + 4, py + 6, TILE - 8, TILE - 8);
          ctx.fillStyle = '#79858f';
          ctx.fillRect(px + 3, py + 3, TILE - 6, TILE - 8);
          ctx.fillStyle = '#8f9ba5';
          ctx.fillRect(px + 3, py + 3, TILE - 6, 5);
          ctx.strokeStyle = 'rgba(25,32,40,.6)'; ctx.lineWidth = 1.2;
          ctx.strokeRect(px + 3.5, py + 3.5, TILE - 7, TILE - 9);
          ctx.beginPath();
          ctx.moveTo(px + 5, py + TILE - 6); ctx.lineTo(px + TILE - 5, py + 6);
          ctx.stroke();
        } else if (t === T.LOCKER) {
          ctx.fillStyle = '#3f4a55';
          ctx.fillRect(px + 2, py + 2, TILE - 4, TILE - 4);
          ctx.strokeStyle = 'rgba(200,220,240,.35)';
          ctx.strokeRect(px + 5.5, py + 5.5, TILE - 11, TILE - 11);
        } else if (t === T.GATE) {
          const open = g.isGateOpen(x, y);
          if (open) {
            ctx.strokeStyle = 'rgba(90,220,160,.5)';
            ctx.lineWidth = 2;
            ctx.strokeRect(px + 2, py + 2, TILE - 4, TILE - 4);
          } else {
            ctx.fillStyle = '#2a3c4a';
            ctx.fillRect(px, py, TILE, TILE);
            ctx.strokeStyle = 'rgba(90,200,255,.75)';
            ctx.lineWidth = 2;
            for (let i = 0; i < 4; i++) {
              ctx.beginPath();
              ctx.moveTo(px + 4 + i * (TILE - 8) / 3, py + 3);
              ctx.lineTo(px + 4 + i * (TILE - 8) / 3, py + TILE - 3);
              ctx.stroke();
            }
            const pulse = 0.4 + 0.35 * Math.sin(world.time * 4 + x);
            ctx.fillStyle = `rgba(90,200,255,${pulse * 0.25})`;
            ctx.fillRect(px, py, TILE, TILE);
          }
        }
      }
    }
    // Caméras (dessinées au-dessus des murs sur lesquels elles sont fixées)
    for (const c of world.cameras) this.drawCamera(ctx, c, world);
    for (const p of world.projectors) this.drawProjector(ctx, p);
  }

  drawCamera(ctx, c, world) {
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.fillStyle = c.disabled > 0 ? '#4a4a52' : '#8794a2';
    ctx.beginPath(); ctx.arc(0, 0, 7, 0, TAU); ctx.fill();
    ctx.rotate(c.angle);
    ctx.fillStyle = c.disabled > 0 ? '#3a3a42' : '#5d6b7a';
    ctx.fillRect(0, -4, 13, 8);
    ctx.fillStyle = c.disabled > 0 ? '#666' : (c.suspicion > 0.2 ? '#f0b429' : '#e0503f');
    ctx.beginPath(); ctx.arc(12, 0, 3, 0, TAU); ctx.fill();
    ctx.restore();
    if (c.disabled > 0) this.sparks(ctx, c.x, c.y, world.time);
  }

  drawProjector(ctx, p) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.fillStyle = p.disabled > 0 ? '#4a4a52' : '#b8ae8a';
    ctx.beginPath(); ctx.arc(0, 0, 8, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.4)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, 8, 0, TAU); ctx.stroke();
    ctx.restore();
  }

  sparks(ctx, x, y, time) {
    ctx.save();
    ctx.strokeStyle = `rgba(120,220,255,${0.3 + 0.3 * Math.sin(time * 22)})`;
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 3; i++) {
      const a = time * 9 + i * 2.1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * 11, y + Math.sin(a) * 11);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawDocument(ctx, world) {
    if (world.player.hasDoc || !world.docPos) return;
    const d = world.docPos;
    const bob = Math.sin(world.time * 2.6) * 2;
    ctx.save();
    ctx.translate(d.x, d.y + bob);
    ctx.shadowColor = 'rgba(240,180,41,.8)'; ctx.shadowBlur = 14;
    ctx.fillStyle = '#f0e2c0';
    ctx.fillRect(-7, -9, 14, 18);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#c0392b'; ctx.fillRect(-7, -9, 14, 4);
    ctx.strokeStyle = '#8a7a55'; ctx.lineWidth = 1;
    for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(-4, -1 + i * 4); ctx.lineTo(4, -1 + i * 4); ctx.stroke(); }
    ctx.restore();
  }

  drawIntel(ctx, world) {
    if (!world.intelPos || world.hasIntel) return;
    const d = world.intelPos;
    const t = world.time * 2.2;
    ctx.save();
    ctx.translate(d.x, d.y + Math.sin(t) * 1.8);
    ctx.rotate(Math.sin(t * 0.5) * 0.12);
    ctx.shadowColor = 'rgba(120,200,255,.8)'; ctx.shadowBlur = 12;
    ctx.fillStyle = '#2f4a5e';
    ctx.fillRect(-8, -6, 16, 12);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#7fd8ff';
    ctx.fillRect(-8, -6, 16, 3);
    ctx.strokeStyle = '#9fe4ff'; ctx.lineWidth = 1;
    ctx.strokeRect(-7.5, -5.5, 15, 11);
    ctx.restore();
  }

  drawPebbles(ctx, world) {
    for (const p of world.pebbles) {
      ctx.fillStyle = 'rgba(0,0,0,.25)';
      ctx.beginPath(); ctx.ellipse(p.x, p.y, 3.5, 2, 0, 0, TAU); ctx.fill();
      ctx.save();
      ctx.translate(p.x, p.y - (p.arc || 0));
      ctx.rotate(p.spin);
      ctx.fillStyle = '#8b8378';
      ctx.beginPath(); ctx.ellipse(0, 0, 3.6, 3, 0, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(20,24,28,.6)'; ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }
  }

  drawGrenades(ctx, world) {
    for (const g of world.grenades) {
      ctx.save();
      ctx.translate(g.x, g.y - (g.arc || 0));
      ctx.rotate(g.spin);
      ctx.fillStyle = '#3d5a6b';
      ctx.fillRect(-4, -5, 8, 10);
      ctx.fillStyle = '#7fd8ff';
      ctx.fillRect(-4, -1.5, 8, 3);
      ctx.restore();
      ctx.fillStyle = 'rgba(0,0,0,.28)';
      ctx.beginPath(); ctx.ellipse(g.x, g.y, 5, 2.5, 0, 0, TAU); ctx.fill();
    }
  }

  /* ------------------------------ Filets ------------------------------ */

  /** Mise en joue : ligne de tir télégraphiée, pour que l'esquive reste possible. */
  drawNetAiming(ctx, world) {
    const p = world.player;
    for (const g of world.guards) {
      if (g.isDown || g.netAim <= 0) continue;
      const k = 1 - g.netAim / NET.AIM_TIME;         // 0 → 1 pendant la mise en joue
      const a = Math.atan2(p.y - g.y, p.x - g.x);
      const d = world.grid.rayCast(g.x, g.y, a, NET.RANGE, 2);
      ctx.save();
      ctx.setLineDash([9, 7]);
      ctx.lineDashOffset = -world.time * 30;
      ctx.strokeStyle = `rgba(255,90,70,${0.35 + k * 0.5})`;
      ctx.lineWidth = 1.6 + k * 1.4;
      ctx.beginPath();
      ctx.moveTo(g.x + Math.cos(a) * 14, g.y + Math.sin(a) * 14);
      ctx.lineTo(g.x + Math.cos(a) * d, g.y + Math.sin(a) * d);
      ctx.stroke();
      ctx.setLineDash([]);
      // réticule qui se resserre sur la cible
      const r = lerp(20, 9, k);
      ctx.strokeStyle = `rgba(255,110,80,${0.4 + k * 0.55})`;
      ctx.lineWidth = 2;
      for (let i = 0; i < 4; i++) {
        const s = i * Math.PI / 2 + Math.PI / 4;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, s - 0.4, s + 0.4);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  drawNets(ctx, world) {
    for (const n of world.nets) {
      ctx.save();
      ctx.translate(n.x, n.y);
      // ombre au sol
      ctx.fillStyle = 'rgba(0,0,0,.25)';
      ctx.beginPath(); ctx.ellipse(2, 3, 9, 5, 0, 0, TAU); ctx.fill();
      ctx.rotate(n.spin);
      // maille
      ctx.strokeStyle = 'rgba(15,20,26,.55)';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(0, 0, 11, 0, TAU); ctx.stroke();
      ctx.strokeStyle = 'rgba(240,248,255,.95)';
      ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.arc(0, 0, 11, 0, TAU); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-11, 0); ctx.lineTo(11, 0);
      ctx.moveTo(0, -11); ctx.lineTo(0, 11);
      ctx.moveTo(-7.8, -7.8); ctx.lineTo(7.8, 7.8);
      ctx.moveTo(-7.8, 7.8); ctx.lineTo(7.8, -7.8);
      ctx.stroke();
      // lests
      ctx.fillStyle = '#e6eef6';
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2 + Math.PI / 4;
        ctx.beginPath(); ctx.arc(Math.cos(a) * 11, Math.sin(a) * 11, 2.8, 0, TAU); ctx.fill();
      }
      ctx.restore();
      // traînée
      ctx.strokeStyle = 'rgba(220,235,250,.25)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(n.x - n.dx * 34, n.y - n.dy * 34);
      ctx.lineTo(n.x, n.y);
      ctx.stroke();
    }
  }

  /* ------------------------------ Gardes ------------------------------ */
  drawGuards(ctx, world) {
    for (const g of world.guards) {
      ctx.save();
      ctx.translate(g.x, g.y);
      if (g.isDown) {
        if (g.hiddenBody) ctx.globalAlpha = 0.4;
        ctx.fillStyle = 'rgba(0,0,0,.3)';
        ctx.beginPath(); ctx.ellipse(0, 3, 15, 9, g.angle, 0, TAU); ctx.fill();
        ctx.rotate(g.angle);
        ctx.fillStyle = '#5c6675';
        ctx.beginPath(); ctx.ellipse(0, 0, 14, 7, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = '#8b95a3';
        ctx.beginPath(); ctx.arc(-9, 0, 5.5, 0, TAU); ctx.fill();
        ctx.restore();
        // croix d'inconscience — l'œil barré signale un corps mis à l'abri
        ctx.fillStyle = 'rgba(255,255,255,.5)';
        ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(g.hiddenBody ? '🙈' : '×', g.x, g.y - 14);
        ctx.globalAlpha = 1;
        continue;
      }

      const bodyColor = g.state === STATE.ALERT ? '#8f382c'
        : (g.state === STATE.SEARCH || g.state === STATE.TRACKING) ? '#7a5324' : '#39434f';
      const ring = g.state === STATE.ALERT ? 'rgba(224,80,63,.85)'
        : g.state === STATE.SEARCH ? 'rgba(255,150,70,.75)'
          : g.state === STATE.TRACKING ? 'rgba(245,165,60,.8)'
            : g.suspicion > 0.25 ? 'rgba(240,180,41,.75)' : 'rgba(120,180,230,.55)';
      ctx.fillStyle = 'rgba(0,0,0,.35)';
      ctx.beginPath(); ctx.ellipse(2, 3, 13, 12, 0, 0, TAU); ctx.fill();
      ctx.strokeStyle = ring; ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.arc(0, 0, 15.5, 0, TAU); ctx.stroke();

      ctx.rotate(g.angle);
      // Corps
      ctx.fillStyle = bodyColor;
      ctx.beginPath(); ctx.ellipse(0, 0, 13, 11, 0, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(15,20,25,.6)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.ellipse(0, 0, 13, 11, 0, 0, TAU); ctx.stroke();
      // Gilet
      ctx.fillStyle = 'rgba(0,0,0,.3)';
      ctx.fillRect(-6, -8, 9, 16);
      // Casque
      ctx.fillStyle = g.hardened ? '#6d7a86' : '#5b6875';
      ctx.beginPath(); ctx.arc(1.5, 0, 7.6, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.16)';
      ctx.beginPath(); ctx.arc(3, -2.4, 3.4, 0, TAU); ctx.fill();
      // Repère de direction du regard
      ctx.fillStyle = 'rgba(255,255,255,.55)';
      ctx.beginPath(); ctx.moveTo(11, -3.4); ctx.lineTo(16.5, 0); ctx.lineTo(11, 3.4); ctx.closePath(); ctx.fill();
      // Arme
      ctx.strokeStyle = '#20262c'; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(4, 5); ctx.lineTo(17, 7); ctx.stroke();
      ctx.restore();
    }
  }

  /* ------------------------------ Joueur ------------------------------ */
  drawPlayer(ctx, world) {
    const p = world.player;
    // Lien visible vers le corps traîné
    if (p.dragging) {
      ctx.strokeStyle = 'rgba(220,200,170,.55)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.dragging.x, p.dragging.y); ctx.stroke();
      ctx.setLineDash([]);
    }
    if (p.hiding) {
      ctx.fillStyle = 'rgba(120,200,255,.5)';
      ctx.font = 'bold 10px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('CACHÉ', p.x, p.y - 18);
      return;
    }
    const blend = p.postureBlend;               // 0 allongé → 2 debout
    const len = lerp(17, 12.5, clamp(blend, 0, 2) / 2); // allongé = plus étiré
    const wid = lerp(8.5, 11, clamp(blend, 0, 2) / 2);
    const scale = lerp(0.88, 1, clamp(blend, 0, 2) / 2);

    ctx.save();
    ctx.translate(p.x, p.y);
    // Perché : l'ombre s'éloigne et la silhouette grossit — on lit la hauteur.
    const lift = p.elevated ? 5 : 0;
    ctx.fillStyle = p.elevated ? 'rgba(0,0,0,.45)' : 'rgba(0,0,0,.34)';
    ctx.beginPath(); ctx.ellipse(1.5 + lift, 2.5 + lift, len * 0.95, wid * 0.95, p.angle, 0, TAU); ctx.fill();
    if (p.climbT > 0 || p.elevated) {
      ctx.strokeStyle = 'rgba(200,230,255,.35)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(0, 0, len + 6, 0, TAU); ctx.stroke();
    }
    ctx.translate(-lift * 0.5, -lift * 0.5);
    ctx.rotate(p.angle);
    ctx.scale(scale * (p.elevated ? 1.12 : 1), scale * (p.elevated ? 1.12 : 1));

    // Queue (animée par le stress et la posture)
    const tail = Math.sin(p.tailPhase) * (0.35 + p.stress * 0.5);
    ctx.strokeStyle = '#d9b18c'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-len + 1, 0);
    ctx.quadraticCurveTo(-len - 8, tail * 9, -len - 13, tail * 16);
    ctx.stroke();

    // Corps
    ctx.fillStyle = '#e8c39e';
    ctx.beginPath(); ctx.ellipse(0, 0, len, wid, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(40,28,20,.5)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.ellipse(0, 0, len, wid, 0, 0, TAU); ctx.stroke();
    // Gilet tactique
    ctx.fillStyle = '#414b3c';
    ctx.beginPath(); ctx.ellipse(-1, 0, len * 0.62, wid * 0.86, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,.25)';
    ctx.fillRect(-len * 0.5, -wid * 0.5, 3, wid);

    // Tête
    const hx = len * 0.62;
    ctx.fillStyle = '#efcaa6';
    ctx.beginPath(); ctx.arc(hx, 0, wid * 0.78, 0, TAU); ctx.fill();
    // Oreilles
    ctx.fillStyle = '#e8c39e';
    ctx.beginPath();
    ctx.moveTo(hx - 1, -wid * 0.72); ctx.lineTo(hx + 2, -wid * 1.5); ctx.lineTo(hx + 5.5, -wid * 0.5); ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(hx - 1, wid * 0.72); ctx.lineTo(hx + 2, wid * 1.5); ctx.lineTo(hx + 5.5, wid * 0.5); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#c98d6b';
    ctx.beginPath();
    ctx.moveTo(hx + 0.6, -wid * 0.8); ctx.lineTo(hx + 2.4, -wid * 1.2); ctx.lineTo(hx + 4, -wid * 0.65); ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(hx + 0.6, wid * 0.8); ctx.lineTo(hx + 2.4, wid * 1.2); ctx.lineTo(hx + 4, wid * 0.65); ctx.closePath(); ctx.fill();
    // Bandana
    ctx.fillStyle = '#c0392b';
    ctx.fillRect(hx - 2.5, -wid * 0.8, 3.4, wid * 1.6);
    ctx.beginPath();
    ctx.moveTo(hx - 2.5, -wid * 0.2);
    ctx.lineTo(hx - 9, -wid * 0.9 + Math.sin(p.tailPhase * 1.6) * 2);
    ctx.lineTo(hx - 8, wid * 0.2);
    ctx.closePath(); ctx.fill();
    // Yeux
    ctx.fillStyle = '#1a2027';
    ctx.beginPath(); ctx.arc(hx + 3.5, -3, 1.5, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(hx + 3.5, 3, 1.5, 0, TAU); ctx.fill();
    ctx.restore();

    // Indicateur de posture au sol
    if (p.posture !== POSTURE.STAND) {
      ctx.fillStyle = 'rgba(200,230,255,.35)';
      ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(p.posture === POSTURE.PRONE ? '▬' : '▪', p.x, p.y + 22);
    }
  }

  /** Les herbes hautes passent au-dessus des entités : on s'y « enfonce ». */
  drawGrassOverlay(ctx, world, view) {
    const g = world.grid;
    for (let y = view.y0; y <= Math.min(view.y1, g.h - 1); y++) {
      for (let x = view.x0; x <= Math.min(view.x1, g.w - 1); x++) {
        if (g.at(x, y) !== T.GRASS) continue;
        const px = x * TILE, py = y * TILE;
        ctx.fillStyle = 'rgba(70,120,60,.55)';
        ctx.fillRect(px, py, TILE + 0.5, TILE + 0.5);
        ctx.strokeStyle = 'rgba(120,180,100,.5)';
        ctx.lineWidth = 1.4;
        const sway = Math.sin(world.time * 1.4 + x * 0.7 + y * 0.4) * 2;
        for (let i = 0; i < 4; i++) {
          const bx = px + 4 + i * 8, by = py + TILE - 2;
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.quadraticCurveTo(bx + sway, by - 12, bx + sway * 1.6, by - 20);
          ctx.stroke();
        }
      }
    }
  }

  drawFx(ctx, world) {
    for (const f of world.fx) {
      const k = f.t / f.life;
      if (f.type === 'emp') {
        ctx.strokeStyle = `rgba(130,220,255,${1 - k})`;
        ctx.lineWidth = 3 * (1 - k) + 1;
        ctx.beginPath(); ctx.arc(f.x, f.y, easeOutCubic(k) * f.r, 0, TAU); ctx.stroke();
        ctx.strokeStyle = `rgba(255,255,255,${(1 - k) * 0.7})`;
        for (let i = 0; i < 6; i++) {
          const a = i * 1.05 + k * 3;
          ctx.beginPath();
          ctx.moveTo(f.x, f.y);
          ctx.lineTo(f.x + Math.cos(a) * f.r * easeOutCubic(k) * 0.8, f.y + Math.sin(a) * f.r * easeOutCubic(k) * 0.8);
          ctx.stroke();
        }
      } else if (f.type === 'netSplat') {
        // filet retombé au sol, il s'estompe
        const a = (1 - k) * 0.55;
        ctx.strokeStyle = `rgba(225,235,245,${a})`;
        ctx.lineWidth = 1.4;
        const r = 15;
        ctx.beginPath(); ctx.ellipse(f.x, f.y, r, r * 0.72, 0, 0, TAU); ctx.stroke();
        ctx.beginPath();
        for (let i = -2; i <= 2; i++) {
          ctx.moveTo(f.x + i * 6, f.y - r * 0.62);
          ctx.lineTo(f.x + i * 6, f.y + r * 0.62);
          ctx.moveTo(f.x - r * 0.85, f.y + i * 4.4);
          ctx.lineTo(f.x + r * 0.85, f.y + i * 4.4);
        }
        ctx.stroke();
      } else if (f.type === 'knock') {
        ctx.strokeStyle = `rgba(255,220,150,${1 - k})`;
        ctx.lineWidth = 2;
        for (let i = 0; i < 3; i++) {
          ctx.beginPath();
          ctx.arc(f.x, f.y, 6 + i * 5 + k * 14, -0.9, 0.9);
          ctx.stroke();
        }
      }
    }
  }

  /* --------------------- Indicateurs ? / ! au-dessus des têtes -------------------- */
  drawIndicators(ctx, world) {
    ctx.textAlign = 'center';
    for (const g of world.guards) {
      if (g.isDown) continue;
      const above = g.y - 20;
      if (g.state === STATE.ALERT || g.exclaimT > 0) {
        const s = 1 + (g.exclaimT > 0 ? Math.sin(g.exclaimT * 14) * 0.15 : 0);
        ctx.save();
        ctx.translate(g.x, above); ctx.scale(s, s);
        ctx.fillStyle = '#e0503f';
        ctx.font = 'bold 22px sans-serif';
        ctx.fillText('!', 0, 0);
        ctx.restore();
      } else if (g.suspicion > 0.06) {
        // jauge de suspicion + point d'interrogation
        const w = 22, h = 3.4;
        ctx.fillStyle = 'rgba(0,0,0,.45)';
        ctx.fillRect(g.x - w / 2, above + 4, w, h);
        ctx.fillStyle = g.suspicion > 0.66 ? '#e0503f' : '#f0b429';
        ctx.fillRect(g.x - w / 2, above + 4, w * g.suspicion, h);
        if (g.suspicion > 0.25) {
          ctx.fillStyle = '#f0b429';
          ctx.font = 'bold 18px sans-serif';
          ctx.fillText('?', g.x, above);
        }
      }
    }
    for (const c of world.cameras) {
      if (c.disabled > 0 || c.suspicion <= 0.06) continue;
      const w = 20, h = 3;
      ctx.fillStyle = 'rgba(0,0,0,.45)';
      ctx.fillRect(c.x - w / 2, c.y - 18, w, h);
      ctx.fillStyle = c.suspicion > 0.66 ? '#e0503f' : '#f0b429';
      ctx.fillRect(c.x - w / 2, c.y - 18, w * c.suspicion, h);
    }
  }

  /* ------------------------- Visée de la grenade ------------------------- */
  drawAim(ctx, world, aim) {
    const p = world.player;
    const pebble = aim.kind === 'pebble';
    if (!pebble && p.emp <= 0) return;
    const col = pebble ? '190,180,150' : '130,220,255';
    const maxRange = (pebble ? 8.5 : 6.2) * TILE * clamp(aim.power, 0.25, 1);
    const a = Math.atan2(aim.dy, aim.dx);
    const d = Math.max(TILE * 0.6, world.grid.rayCast(p.x, p.y, a, maxRange, 2));
    const tx = p.x + Math.cos(a) * d, ty = p.y + Math.sin(a) * d;

    ctx.save();
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = `rgba(${col},.75)`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    // trajectoire en arc
    const steps = 18;
    for (let i = 0; i <= steps; i++) {
      const k = i / steps;
      const x = lerp(p.x, tx, k);
      const y = lerp(p.y, ty, k) - Math.sin(k * Math.PI) * 22;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = `rgba(${col},.9)`;
    ctx.beginPath(); ctx.arc(tx, ty, 6, 0, TAU); ctx.stroke();
    // Rayon d'effet : zone IEM ou portée du bruit du caillou
    const r = pebble ? 168 : 3.4 * TILE;
    ctx.fillStyle = `rgba(${col},.12)`;
    ctx.beginPath(); ctx.arc(tx, ty, r, 0, TAU); ctx.fill();
    ctx.strokeStyle = `rgba(${col},.32)`;
    ctx.beginPath(); ctx.arc(tx, ty, r, 0, TAU); ctx.stroke();
    ctx.restore();
  }

  /* ------------------------------ Vignette ------------------------------ */
  drawVignette(ctx, world) {
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    const night = world.level.env === 'night';
    if (night) {
      const grd = ctx.createRadialGradient(this.w / 2, this.h / 2, Math.min(this.w, this.h) * 0.22,
        this.w / 2, this.h / 2, Math.max(this.w, this.h) * 0.72);
      grd.addColorStop(0, 'rgba(5,8,14,0)');
      grd.addColorStop(1, 'rgba(3,5,10,.72)');
      ctx.fillStyle = grd;
      ctx.fillRect(0, 0, this.w, this.h);
    }
    if (world.alertState === ALERT.ALERT) {
      // Halo rouge sur les bords plutôt qu'un voile plein : la zone de jeu reste lisible.
      const pulse = 0.3 + 0.22 * Math.sin(world.time * 7);
      const grd = ctx.createRadialGradient(this.w / 2, this.h / 2, Math.min(this.w, this.h) * 0.3,
        this.w / 2, this.h / 2, Math.max(this.w, this.h) * 0.62);
      grd.addColorStop(0, 'rgba(200,40,30,0)');
      grd.addColorStop(1, `rgba(190,35,25,${pulse})`);
      ctx.fillStyle = grd;
      ctx.fillRect(0, 0, this.w, this.h);
    } else {
      const s = world.maxSuspicion();
      if (s > 0.15) {
        ctx.fillStyle = `rgba(240,180,41,${(s - 0.15) * 0.12})`;
        ctx.fillRect(0, 0, this.w, this.h);
      }
    }
    ctx.restore();
  }

  /**
   * Flèches en bord d'écran vers les gardes hors-champ qui vous soupçonnent.
   * Volontairement limitées à ceux qui vous cherchent : ce n'est pas un radar.
   */
  drawThreatArrows(ctx, world) {
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    const m = 26;
    for (const g of world.guards) {
      if (g.isDown) continue;
      const hot = g.state === STATE.ALERT || g.state === STATE.SEARCH ||
        g.state === STATE.TRACKING || g.suspicion > 0.3;
      if (!hot) continue;
      const s = this.worldToScreen(g.x, g.y);
      if (s.x > m && s.x < this.w - m && s.y > m && s.y < this.h - m) continue;

      const cx = this.w / 2, cy = this.h / 2;
      const a = Math.atan2(s.y - cy, s.x - cx);
      // projection sur le rectangle intérieur
      const hw = this.w / 2 - m, hh = this.h / 2 - m;
      const t = Math.min(hw / Math.abs(Math.cos(a) || 1e-6), hh / Math.abs(Math.sin(a) || 1e-6));
      const px = cx + Math.cos(a) * t, py = cy + Math.sin(a) * t;

      const color = g.state === STATE.ALERT ? 'rgba(224,80,63,.92)'
        : g.state === STATE.SEARCH ? 'rgba(255,150,70,.85)'
          : g.state === STATE.TRACKING ? 'rgba(245,165,60,.85)' : 'rgba(240,180,41,.8)';
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(a);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(11, 0); ctx.lineTo(-6, -7); ctx.lineTo(-3, 0); ctx.lineTo(-6, 7);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  worldToScreen(x, y) {
    return {
      x: (x - this.cam.x) * this.cam.zoom + this.w / 2,
      y: (y - this.cam.y) * this.cam.zoom + this.h / 2,
    };
  }
}
