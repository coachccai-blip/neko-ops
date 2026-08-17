// Grille du niveau : collisions, ligne de vue, A* pour les gardes.
import { TILE, T, TILES, CHAR_TO_TILE, blocksSight } from './tiles.js';

export class Grid {
  constructor(rows) {
    this.h = rows.length;
    this.w = Math.max(...rows.map(r => r.length));
    this.tiles = new Uint8Array(this.w * this.h);
    this.gateOpen = new Uint8Array(this.w * this.h); // portails neutralisés par l'IEM
    this.markers = { spawn: null, doc: null, exits: [], lockers: [] };

    for (let y = 0; y < this.h; y++) {
      const row = rows[y];
      for (let x = 0; x < this.w; x++) {
        const ch = x < row.length ? row[x] : '#';
        const t = CHAR_TO_TILE[ch] !== undefined ? CHAR_TO_TILE[ch] : T.FLOOR;
        this.tiles[y * this.w + x] = t;
        if (ch === 'S') this.markers.spawn = this.center(x, y);
        else if (ch === 'D') this.markers.doc = this.center(x, y);
        else if (ch === 'E') this.markers.exits.push(this.center(x, y));
        else if (ch === 'L') this.markers.lockers.push(this.center(x, y));
      }
    }
    this.pxW = this.w * TILE;
    this.pxH = this.h * TILE;
  }

  center(tx, ty) { return { x: tx * TILE + TILE / 2, y: ty * TILE + TILE / 2 }; }
  inBounds(tx, ty) { return tx >= 0 && ty >= 0 && tx < this.w && ty < this.h; }
  at(tx, ty) { return this.inBounds(tx, ty) ? this.tiles[ty * this.w + tx] : T.WALL; }
  atPx(x, y) { return this.at(Math.floor(x / TILE), Math.floor(y / TILE)); }
  tileInfo(tx, ty) { return TILES[this.at(tx, ty)]; }
  infoPx(x, y) { return TILES[this.atPx(x, y)]; }

  isGateOpen(tx, ty) { return this.inBounds(tx, ty) && this.gateOpen[ty * this.w + tx] === 1; }
  setGateOpen(tx, ty, open) { if (this.inBounds(tx, ty)) this.gateOpen[ty * this.w + tx] = open ? 1 : 0; }

  /** Le point est-il franchissable pour une entité de hauteur donnée ? */
  walkable(tx, ty, height = 2) {
    const t = this.at(tx, ty);
    // Perché, on ne circule que sur les sommets de caisses.
    if (height === 3) return t === T.HIGH;
    if (t === T.GATE) return this.isGateOpen(tx, ty);
    const info = TILES[t];
    if (info.proneOnly) return height === 0;
    return !info.solid;
  }

  /** Y a-t-il une caisse escaladable au contact d'un point ? */
  climbTargetNear(x, y, reach) {
    const cx = Math.floor(x / TILE), cy = Math.floor(y / TILE);
    let best = null, bd = reach * reach;
    for (let ty = cy - 1; ty <= cy + 1; ty++) {
      for (let tx = cx - 1; tx <= cx + 1; tx++) {
        if (!TILES[this.at(tx, ty)].climbable) continue;
        const c = this.center(tx, ty);
        const d = (c.x - x) ** 2 + (c.y - y) ** 2;
        if (d < bd) { bd = d; best = c; }
      }
    }
    return best;
  }

  walkablePx(x, y, height = 2) { return this.walkable(Math.floor(x / TILE), Math.floor(y / TILE), height); }

  /** Collision cercle/grille : renvoie la position corrigée. */
  resolve(x, y, radius, height) {
    let nx = x, ny = y;
    const minX = Math.floor((x - radius) / TILE), maxX = Math.floor((x + radius) / TILE);
    const minY = Math.floor((y - radius) / TILE), maxY = Math.floor((y + radius) / TILE);
    for (let ty = minY; ty <= maxY; ty++) {
      for (let tx = minX; tx <= maxX; tx++) {
        if (this.walkable(tx, ty, height)) continue;
        const left = tx * TILE, top = ty * TILE, right = left + TILE, bottom = top + TILE;
        const cx = Math.max(left, Math.min(nx, right));
        const cy = Math.max(top, Math.min(ny, bottom));
        const dx = nx - cx, dy = ny - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 < radius * radius) {
          const d = Math.sqrt(d2) || 0.0001;
          if (d2 === 0) { // centre dans le bloc : repousser par l'axe le plus court
            const ox = nx - (left + TILE / 2), oy = ny - (top + TILE / 2);
            if (Math.abs(ox) > Math.abs(oy)) nx += Math.sign(ox) * radius; else ny += Math.sign(oy) * radius;
          } else {
            nx += (dx / d) * (radius - d);
            ny += (dy / d) * (radius - d);
          }
        }
      }
    }
    return { x: nx, y: ny };
  }

  /**
   * Ligne de vue vers une cible de hauteur `targetHeight`.
   * Marche régulière : suffisamment précise à cette échelle et très rapide.
   */
  lineOfSight(x0, y0, x1, y1, targetHeight = 2) {
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 1) return true;
    const steps = Math.ceil(len / (TILE * 0.34));
    const sx = dx / steps, sy = dy / steps;
    let x = x0, y = y0;
    for (let i = 1; i < steps; i++) {
      x += sx; y += sy;
      const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
      const t = this.at(tx, ty);
      if (blocksSight(t, targetHeight, t === T.GATE && this.isGateOpen(tx, ty))) return false;
    }
    return true;
  }

  /**
   * Un projectile (filet) est arrêté par les obstacles pleine hauteur seulement :
   * il passe au-dessus des caisses basses et des conduits.
   */
  blocksProjectile(x, y) {
    const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
    const t = this.at(tx, ty);
    if (t === T.GATE) return !this.isGateOpen(tx, ty);
    return TILES[t].blocksSightUpTo >= 2;
  }

  /** Distance parcourable par un rayon avant occultation (pour dessiner les cônes). */
  rayCast(x0, y0, angle, maxDist, targetHeight = 2) {
    const step = TILE * 0.3;
    const cx = Math.cos(angle), cy = Math.sin(angle);
    let d = 0;
    while (d < maxDist) {
      d = Math.min(d + step, maxDist);
      const x = x0 + cx * d, y = y0 + cy * d;
      const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
      const t = this.at(tx, ty);
      if (blocksSight(t, targetHeight, t === T.GATE && this.isGateOpen(tx, ty))) return d - step * 0.5;
    }
    return maxDist;
  }

  /* ----------------------------- A* ----------------------------- */
  findPath(sx, sy, gx, gy, height = 2) {
    const start = { x: Math.floor(sx / TILE), y: Math.floor(sy / TILE) };
    let goal = { x: Math.floor(gx / TILE), y: Math.floor(gy / TILE) };
    if (!this.inBounds(goal.x, goal.y) || !this.walkable(goal.x, goal.y, height)) {
      const alt = this.nearestWalkable(goal.x, goal.y, height);
      if (!alt) return null;
      goal = alt;
    }
    if (start.x === goal.x && start.y === goal.y) return [{ x: gx, y: gy }];

    const W = this.w, size = W * this.h;
    const open = [start.y * W + start.x];
    const came = new Int32Array(size).fill(-1);
    const gScore = new Float32Array(size).fill(Infinity);
    const fScore = new Float32Array(size).fill(Infinity);
    const closed = new Uint8Array(size);
    const startIdx = start.y * W + start.x, goalIdx = goal.y * W + goal.x;
    gScore[startIdx] = 0;
    fScore[startIdx] = this._h(start.x, start.y, goal.x, goal.y);

    let guard = 0;
    while (open.length && guard++ < 9000) {
      // extraction du minimum (petites cartes : la recherche linéaire suffit)
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (fScore[open[i]] < fScore[open[bi]]) bi = i;
      const cur = open.splice(bi, 1)[0];
      if (cur === goalIdx) return this._rebuild(came, cur, gx, gy);
      closed[cur] = 1;
      const cxT = cur % W, cyT = (cur / W) | 0;

      for (let d = 0; d < 8; d++) {
        const ox = DIRS[d][0], oy = DIRS[d][1];
        const nx = cxT + ox, ny = cyT + oy;
        if (!this.inBounds(nx, ny)) continue;
        const ni = ny * W + nx;
        if (closed[ni] || !this.walkable(nx, ny, height)) continue;
        // pas de passage en diagonale entre deux blocs
        if (ox && oy && (!this.walkable(cxT + ox, cyT, height) || !this.walkable(cxT, cyT + oy, height))) continue;
        const cost = (ox && oy) ? 1.4142 : 1;
        const tentative = gScore[cur] + cost;
        if (tentative < gScore[ni]) {
          came[ni] = cur;
          gScore[ni] = tentative;
          fScore[ni] = tentative + this._h(nx, ny, goal.x, goal.y);
          if (!open.includes(ni)) open.push(ni);
        }
      }
    }
    return null;
  }

  _h(ax, ay, bx, by) {
    const dx = Math.abs(ax - bx), dy = Math.abs(ay - by);
    return (dx + dy) + (1.4142 - 2) * Math.min(dx, dy);
  }

  _rebuild(came, cur, gx, gy) {
    const path = [];
    while (cur !== -1) {
      const tx = cur % this.w, ty = (cur / this.w) | 0;
      path.push(this.center(tx, ty));
      cur = came[cur];
    }
    path.reverse();
    path.shift();               // la case de départ est déjà atteinte
    if (path.length) path[path.length - 1] = { x: gx, y: gy };
    return path;
  }

  nearestWalkable(tx, ty, height = 2, maxR = 8) {
    for (let r = 0; r <= maxR; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = tx + dx, y = ty + dy;
          if (this.inBounds(x, y) && this.walkable(x, y, height)) return { x, y };
        }
      }
    }
    return null;
  }

  /** Point franchissable le plus proche, en pixels. */
  snap(x, y, height = 2) {
    const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
    if (this.walkable(tx, ty, height)) return { x, y };
    const n = this.nearestWalkable(tx, ty, height);
    return n ? this.center(n.x, n.y) : { x, y };
  }

  /** Cachettes (herbes, ombres, conduits, casiers) autour d'un point — utilisé par la fouille. */
  hidingSpotsNear(x, y, radiusPx, limit = 6) {
    const out = [];
    const r = Math.ceil(radiusPx / TILE);
    const cx = Math.floor(x / TILE), cy = Math.floor(y / TILE);
    for (let ty = cy - r; ty <= cy + r; ty++) {
      for (let tx = cx - r; tx <= cx + r; tx++) {
        if (!this.inBounds(tx, ty)) continue;
        const t = this.at(tx, ty);
        if (t === T.GRASS || t === T.SHADOW || t === T.LOCKER || t === T.DUCT) {
          const c = this.center(tx, ty);
          out.push(c);
        }
      }
    }
    // échantillonnage régulier pour éviter que tous les gardes visent la même touffe
    if (out.length <= limit) return out;
    const picked = [];
    const stride = out.length / limit;
    for (let i = 0; i < limit; i++) picked.push(out[Math.floor(i * stride)]);
    return picked;
  }
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
