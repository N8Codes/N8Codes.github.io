// The 3D board: every cell a block at its height, square or hex, with the floor's colour, picture or painted ground on
// top, and the tokens standing on them, far to near. Turned a quarter at a time with a part turn while twisting.
// Ported from BitBoard's tactics-engine IsoProjection and the app's BlockCamera and BlockBoardCanvas.

import { cellsOf, footprintOf, isSingle, span } from "../core/board.js";
import { FACINGS } from "../core/limits.js";
import { css, builtInSprite, spriteSize } from "./art.js";
import { NEON, SELECTION, drawCharacter, drawFlatToken } from "./draw.js";

const SQRT3 = Math.sqrt(3);
const ROW_STEP = SQRT3 / 2;
const SLACK = 1e-3;
const SQUARE = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
const HEX = [[0, -1 / SQRT3], [0.5, -0.5 / SQRT3], [0.5, 0.5 / SQRT3], [0, 1 / SQRT3], [-0.5, 0.5 / SQRT3], [-0.5, -0.5 / SQRT3]];
const LEFT_SHADE = 0.72, RIGHT_SHADE = 0.52, SHADE_STEPS = 64;
const FIGURE_HEIGHT = 1, FEET_IN_CELL = 0.06, TOKEN_SIZE = 0.55;
const HOLE_DEPTH = 2, HOLE_WALL_LIGHT = 0.5;
/** The largest kept picture of the level ground, in device pixels (about 33 MB at its biggest). Past it, paint direct. */
const MAX_GROUND_PX = 4096, MAX_GROUND_AREA = 1 << 23;
/** How long a zoom rests before the stretched ground picture is painted sharp again. */
const ZOOM_SETTLE_MS = 150;
export const DEFAULT_FLOOR = 0xff5e8c4a | 0;
const STONE = [0x6b, 0x6b, 0x70];
const GRID_LINE = "rgba(0,0,0,0.25)";
const HOLE_DARK = "#050505";
const REACH_FILL = "rgba(60,140,255,0.33)", REACH_EDGE = "rgba(60,140,255,0.6)";
const BASE_FILL = "rgba(0,0,0,0.35)", BASE_EDGE = "rgba(127,233,255,0.8)";
const ACTING_FILL = "rgba(127,233,255,0.35)";
const BLOCKED_MARK = "rgba(26,26,26,0.8)";

/** The engine's isometric projection, turned [turns] quarters plus a part turn [spin], about the field's centre. */
class Iso {
  constructor(tileW, originX, originY, heightStep, turns, fieldW, fieldD, spin = 0) {
    Object.assign(this, { tileW, originX, originY, heightStep, turns, fieldW, fieldD, spin });
    this.cx = ((turns % 2 === 0 ? fieldW : fieldD) - 1) / 2;
    this.cy = ((turns % 2 === 0 ? fieldD : fieldW) - 1) / 2;
    this.cos = Math.cos((spin * Math.PI) / 2);
    this.sin = Math.sin((spin * Math.PI) / 2);
  }
  bx(x, y) { switch (this.turns) { case 1: return this.fieldD - 1 - y; case 2: return this.fieldW - 1 - x; case 3: return y; default: return x; } }
  by(x, y) { switch (this.turns) { case 1: return x; case 2: return this.fieldD - 1 - y; case 3: return this.fieldW - 1 - x; default: return y; } }
  /** View coordinates of world (x, y). */
  v(x, y) {
    const bx = this.bx(x, y), by = this.by(x, y);
    if (this.spin === 0) return [bx, by];
    const dx = bx - this.cx, dy = by - this.cy;
    return [this.cx + dx * this.cos - dy * this.sin, this.cy + dx * this.sin + dy * this.cos];
  }
  depth(x, y) { const [vx, vy] = this.v(x, y); return vx + vy; }
  at(x, y, h) {
    const [vx, vy] = this.v(x, y);
    return { x: this.originX + ((vx - vy) * this.tileW) / 2, y: this.originY + ((vx + vy) * this.tileW) / 4 - h * this.heightStep };
  }
  spun(spin) { return new Iso(this.tileW, this.originX, this.originY, this.heightStep, this.turns, this.fieldW, this.fieldD, spin); }

  static fit(fieldW, fieldD, maxHeight, width, height, turns, margin = 0.03) {
    const shownW = turns % 2 === 0 ? fieldW : fieldD, shownD = turns % 2 === 0 ? fieldD : fieldW;
    const spanXY = fieldW + fieldD;
    const raise = maxHeight + 1;
    const w = Math.min((width * (1 - 2 * margin)) / (spanXY / 2), (height * (1 - 2 * margin)) / (spanXY / 4 + raise / 4));
    const step = w / 4;
    const originX = width / 2 + ((shownD - shownW) * w) / 4;
    const originY = (height - (spanXY * w) / 4) / 2 + w / 4 + (raise * step) / 2;
    return new Iso(w, originX, originY, step, turns, fieldW, fieldD);
  }
}

export class Camera {
  constructor(iso, board, offX, offY) {
    this.iso = iso;
    this.rows = board.rows;
    this.cols = board.cols;
    this.hex = board.cells === "HEX";
    this.offX = offX;
    this.offY = offY;
    this.corners = this.hex ? HEX : SQUARE;
  }
  get tileW() { return this.iso.tileW; }
  get heightStep() { return this.iso.heightStep; }

  /** A camera that fits [board] in [width] by [height] on side [turns], with room for blocks [raised] high. */
  static fit(board, width, height, turns, raised) {
    const hex = board.cells === "HEX";
    const spanX = board.cols - 1 + (hex && board.rows > 1 ? 0.5 : 0);
    const spanY = hex ? (board.rows - 1) * ROW_STEP : board.rows - 1;
    const fieldW = Math.ceil(spanX) + 1, fieldD = Math.ceil(spanY) + 1;
    const iso = Iso.fit(fieldW, fieldD, raised, width, height, turns);
    return new Camera(iso, board, (fieldW - 1) / 2 - spanX / 2, (fieldD - 1) / 2 - spanY / 2);
  }

  spun(spin) { return new Camera(this.iso.spun(spin), { rows: this.rows, cols: this.cols, cells: this.hex ? "HEX" : "SQUARE" }, this.offX, this.offY); }

  /** Moved by (dx, dy) and scaled by [zoom] about screen point (px, py). */
  panZoom(dx, dy, zoom, px, py) {
    const i = this.iso, w = i.tileW * zoom;
    const iso = new Iso(w, px + (i.originX - px) * zoom + dx, py + (i.originY - py) * zoom + dy, w / 4, i.turns, i.fieldW, i.fieldD, i.spin);
    return new Camera(iso, { rows: this.rows, cols: this.cols, cells: this.hex ? "HEX" : "SQUARE" }, this.offX, this.offY);
  }

  wx(r, c) { return c + (this.hex && r % 2 === 1 ? 0.5 : 0) + this.offX; }
  wy(r) { return (this.hex ? r * ROW_STEP : r) + this.offY; }
  centre(at, h) { const r = Math.floor(at / this.cols); return this.iso.at(this.wx(r, at % this.cols), this.wy(r), h); }
  top(at, h) {
    const r = Math.floor(at / this.cols), x = this.wx(r, at % this.cols), y = this.wy(r);
    return this.corners.map(([dx, dy]) => this.iso.at(x + dx, y + dy, h));
  }
  depth(at) { const r = Math.floor(at / this.cols); return this.iso.depth(this.wx(r, at % this.cols), this.wy(r)); }
  facingSides(at) {
    const r = Math.floor(at / this.cols), x = this.wx(r, at % this.cols), y = this.wy(r);
    const near = this.iso.depth(x, y), c = this.corners, out = [];
    for (let i = 0; i < c.length; i++) {
      const j = (i + 1) % c.length;
      if (this.iso.depth(x + (c[i][0] + c[j][0]) / 2, y + (c[i][1] + c[j][1]) / 2) > near + SLACK) out.push(i);
    }
    return out;
  }
  /** The cell across side [i] of [at], or null on the board's outside. */
  across(at, i) {
    const c = this.corners, j = (i + 1) % c.length;
    const row = Math.floor(at / this.cols);
    const nx = this.wx(row, at % this.cols) - this.offX + c[i][0] + c[j][0];
    const ny = this.wy(row) - this.offY + c[i][1] + c[j][1];
    const r = Math.round(this.hex ? ny / ROW_STEP : ny);
    const col = Math.round(nx - (this.hex && r % 2 !== 0 ? 0.5 : 0));
    return r < 0 || r >= this.rows || col < 0 || col >= this.cols ? null : r * this.cols + col;
  }
  plane(x, y, h) { return this.iso.at(x + this.offX, y + this.offY, h); }
  get bounds() {
    return this.hex
      ? [-0.5, -1 / SQRT3, this.cols - 0.5 + (this.rows > 1 ? 0.5 : 0), (this.rows - 1) * ROW_STEP + 1 / SQRT3]
      : [-0.5, -0.5, this.cols - 0.5, this.rows - 0.5];
  }
  /** Painter's order: far cells first, ties broken the same way on every side. */
  drawOrder() {
    const n = this.rows * this.cols;
    const keys = new Array(n);
    for (let at = 0; at < n; at++) keys[at] = [Math.round(this.depth(at) * 1024), Math.round(this.centre(at, 0).x * 1024), at];
    keys.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    return keys.map((k) => k[2]);
  }
  /** The cell whose block shows at (x, y): its top, or a side it shows, the nearest first. */
  hit(x, y, heightOf, order) {
    for (let k = order.length - 1; k >= 0; k--) {
      const at = order[k];
      const h = heightOf(at);
      const top = this.top(at, h);
      if (inside(x, y, top)) return at;
      if (h > 0) {
        const ground = this.top(at, 0);
        for (const i of this.facingSides(at)) {
          const j = (i + 1) % top.length;
          if (inside(x, y, [top[i], top[j], ground[j], ground[i]])) return at;
        }
      }
    }
    return null;
  }
}

function inside(x, y, poly) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const cross = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
    if (Math.abs(cross) < 1e-6) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s; else if (s !== sign) return false;
  }
  return true;
}

/**
 * Adds a closed outline to [path]. Closed with a line back to its first corner, not closePath: in Chrome each
 * closePath on a Path2D costs more the more outlines it already holds, so a 128 × 128 board (16,384 cells in one
 * path) took about two seconds a frame. A fill closes every outline anyway.
 */
function poly(path, points) {
  path.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) path.lineTo(points[i].x, points[i].y);
  path.lineTo(points[0].x, points[0].y);
}

/** A side's shade in SHADE_STEPS: lit from the left, so sides in one line share one shade. */
function sideShade(leftward, tileW) {
  const f = Math.min(1, Math.max(-1, leftward / (tileW / 4)));
  return Math.round((RIGHT_SHADE + ((LEFT_SHADE - RIGHT_SHADE) * (f + 1)) / 2) * SHADE_STEPS);
}
const rgb = (argb) => [(argb >>> 16) & 255, (argb >>> 8) & 255, argb & 255];
const shadeCss = ([r, g, b], k) => `rgb(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)})`;

/** The frame a token shows on side [side]: its facing turned with the board, a long body always side-on. */
export function shownFacing(token, side) {
  const turned = FACINGS[(FACINGS.indexOf(token.facing) + 2 * side) % 8];
  const fp = footprintOf(token.art);
  if (fp.wide === fp.deep) return turned;
  const i = FACINGS.indexOf(turned);
  const straight = i % 2 === 1 ? FACINGS[(i + 1) % 8] : turned;
  return straight === "N" ? "E" : straight === "S" ? "W" : straight;
}

/** The 3D view of one board, for one frame's camera. */
export class BlockView {
  /** [view] holds turns, spin, scale, panX, panY; [cache] keeps the fitted camera and order between frames. */
  constructor(board, view, cache, w, h, headroom) {
    this.board = board;
    this.view = view;
    const fitKey = `${board.rows}x${board.cols}${board.cells}:${headroom}:${w}x${h}:${view.turns}`;
    if (cache.fitKey !== fitKey) { cache.fitted = Camera.fit(board, w, h, view.turns, headroom); cache.fitKey = fitKey; }
    this.cam = cache.fitted.spun(view.spin).panZoom(view.panX, view.panY, view.scale, w / 2, h / 2);
    const orderKey = `${board.rows}x${board.cols}${board.cells}:${view.turns}:${view.spin}`;
    if (cache.orderKey !== orderKey) { cache.order = this.cam.drawOrder(); cache.orderKey = orderKey; }
    this.order = cache.order;
    this.cache = cache;
    this.w = w;
    this.h = h;
    this.side = (((Math.round(view.turns + view.spin)) % 4) + 4) % 4;
  }

  heightOf = (at) => this.board.terrain.height(at);
  cellAt(x, y) { return this.cam.hit(x, y, this.heightOf, this.order); }
  centreOf(at) { return this.cam.centre(at, this.board.terrain.height(at)); }

  /** Where [token] stands: its cell's top centre, or for a big one the middle of its cells, on the highest. */
  standPoint(token) {
    const b = this.board;
    if (isSingle(footprintOf(token.art))) return this.cam.centre(token.location, b.terrain.height(token.location));
    const cells = cellsOf(b, token);
    const h = Math.max(...cells.map((c) => b.terrain.height(c)));
    const pts = cells.map((c) => this.cam.centre(c, h));
    return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  }

  /**
   * The level ground: the board's edge, then every level cell's top and grid line. A pan only slides it, so it is
   * painted once into a hidden canvas and that picture is drawn at the board's place each frame. It is painted again
   * when the terrain, floor, zoom or turn changes, or while ground pictures are still loading. A board too big for one
   * canvas at this zoom is painted straight onto the screen, only the cells in view.
   */
  #ground(ctx, scene, art, f) {
    const v = this.view, box = this.screenBox(), pad = this.cam.tileW * 2 + 8 * this.cam.heightStep;
    const x0 = box.x0 - pad, y0 = box.y0 - pad, bw = box.x1 - box.x0 + 2 * pad, bh = box.y1 - box.y0 + 2 * pad;
    const dpr = ctx.getTransform().a || 1, pw = Math.ceil(bw * dpr), ph = Math.ceil(bh * dpr);
    if (pw > MAX_GROUND_PX || ph > MAX_GROUND_PX || pw * ph > MAX_GROUND_AREA) {
      this.#paintGround(ctx, scene, art, f, true);
      return;
    }
    const base = [this.cache.fitKey, v.spin, dpr, scene.floorColor, scene.floorAverage].map(String).join("|");
    const key = `${base}|${v.scale}`;
    const kept = this.cache.ground;
    // The terrain is immutable state: a new object means changed ground, so it is compared by identity.
    const sameGround = kept && kept.complete && kept.base === base && kept.terrain === this.board.terrain && kept.floorImage === scene.floorImage;
    const same = sameGround && kept.key === key;
    // During a ground stroke the picture is kept, and the cells the stroke changed are drawn over it (see draw), so a
    // drag over a big board does not repaint every cell at each one it crosses. It is painted fresh once the stroke ends.
    this.patching = !same && scene.stroked != null && kept?.complete && kept.base === base && kept.key === key && kept.floorImage === scene.floorImage;
    // While a zoom is under way the kept picture is stretched to follow it, then painted sharp once the zoom rests.
    const now = performance.now();
    if (this.cache.lastScale !== v.scale) { this.cache.lastScale = v.scale; this.cache.zoomAt = now; }
    if (!same && !this.patching && sameGround && now - this.cache.zoomAt < ZOOM_SETTLE_MS) {
      const k = v.scale / kept.scale, cx = this.w / 2, cy = this.h / 2;
      const x = cx + (kept.x0 - kept.panX - cx) * k + v.panX, y = cy + (kept.y0 - kept.panY - cy) * k + v.panY;
      ctx.drawImage(kept.canvas, x, y, (kept.canvas.width / dpr) * k, (kept.canvas.height / dpr) * k);
      clearTimeout(this.cache.settle);
      this.cache.settle = setTimeout(() => this.cache.redraw?.(), ZOOM_SETTLE_MS);
      return;
    }
    if (!same && !this.patching) {
      const canvas = kept?.canvas ?? document.createElement("canvas");
      canvas.width = pw;
      canvas.height = ph;
      const g = canvas.getContext("2d");
      g.setTransform(dpr, 0, 0, dpr, -x0 * dpr, -y0 * dpr);
      g.imageSmoothingEnabled = false;
      const complete = this.#paintGround(g, scene, art, f, false);
      this.cache.ground = { key, base, complete, scale: v.scale, x0, y0, panX: v.panX, panY: v.panY,
        terrain: this.board.terrain, floorImage: scene.floorImage, canvas, dx: x0 - v.panX, dy: y0 - v.panY };
    }
    const c = this.cache.ground;
    // Whole device pixels, so the picture stays as sharp as a direct paint.
    const x = Math.round((c.dx + v.panX) * dpr) / dpr, y = Math.round((c.dy + v.panY) * dpr) / dpr;
    const smooth = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(c.canvas, x, y, c.canvas.width / dpr, c.canvas.height / dpr);
    ctx.imageSmoothingEnabled = smooth;
  }

  /** Paints the level ground onto [ctx]; [cull] skips cells off screen. False while a ground picture is still loading. */
  #paintGround(ctx, scene, art, { stroke, top, sideBase, shown, tex, raised, onEdge }, cull) {
    const cam = this.cam, b = this.board, t = b.terrain, n = b.rows * b.cols;
    const margin = cam.tileW * 2 + 8 * cam.heightStep;
    const inView = (at) => { if (!cull) return true; const p = cam.centre(at, 0); return p.x > -margin && p.x < this.w + margin && p.y > -margin && p.y < this.h + margin; };
    let complete = true;
    const used = new Set();

    // The board's edge: holes at the edge as dark notches, then one slab under the level cells.
    const notch = new Path2D();
    for (let at = 0; at < n; at++) if (t.isHole(at) && onEdge(at) && inView(at)) this.#sides(at, 0, true, null, (k, a, c, add) => add(notch));
    ctx.fillStyle = HOLE_DARK;
    ctx.fill(notch);
    const rim = new Map();
    for (let at = 0; at < n; at++) {
      if (raised(at) || t.isHole(at) || !onEdge(at) || !inView(at)) continue;
      const g = shown(at), side = tex(g, "side");
      if (g) used.add(g);
      this.#sides(at, 0, true, null, (k, a, c, add) => {
        if (side && tex(g, "top")) { const p = new Path2D(); add(p); this.#texture(ctx, p, side, a, c, { x: a.x, y: a.y + 4 * cam.heightStep }, k); }
        else { let p = rim.get(k); if (!p) rim.set(k, (p = new Path2D())); add(p); }
      });
    }
    for (const [k, p] of rim) { ctx.fillStyle = shadeCss(sideBase, k / SHADE_STEPS); ctx.fill(p); }

    // Level tops: the plain floor as one shape, each tiled ground as another, then every grid line.
    const floor = new Path2D(), lines = new Path2D(), tiled = new Map();
    for (let at = 0; at < n; at++) {
      if (raised(at) || t.isHole(at) || !inView(at)) continue;
      const g = shown(at), corners = cam.top(at, 0);
      if (g) used.add(g);
      if (tex(g, "top")) { let p = tiled.get(g); if (!p) tiled.set(g, (p = new Path2D())); poly(p, corners); } else poly(floor, corners);
      poly(lines, corners);
    }
    if (scene.floorImage) { ctx.save(); ctx.clip(floor); this.#planeImage(ctx, scene.floorImage, 0); ctx.restore(); }
    else { ctx.fillStyle = top; ctx.fill(floor); }
    for (const [g, p] of tiled) this.#groundTop(ctx, p, art.groundTop(g), 0);
    ctx.strokeStyle = GRID_LINE;
    ctx.lineWidth = stroke;
    ctx.stroke(lines);
    for (const g of used) if (art.groundTop(g) === undefined || art.groundSide(g) === undefined) complete = false;
    return complete;
  }

  /** The board's floor on screen, as the box around its four corners, for keeping it in view. */
  screenBox() {
    const [x0, y0, x1, y1] = this.cam.bounds;
    const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => this.cam.plane(x, y, 0));
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  }

  /** Where [token] shows on screen: its middle across, and the top and bottom of what is drawn. */
  boxOf(token) {
    const c = this.standPoint(token), tw = this.cam.tileW;
    if (token.art.type === "sprite") {
      const feet = c.y + tw * FEET_IN_CELL;
      return { x: c.x, top: feet - tw * FIGURE_HEIGHT * spriteSize(token.art), bottom: feet + tw * 0.2 };
    }
    const s = tw * TOKEN_SIZE, mid = c.y - s * 0.3;
    return { x: c.x, top: mid - s / 2, bottom: mid + s / 2 };
  }

  /** The tokens drawn with each cell: a one-cell token with its own cell, a big one with whichever of its cells is drawn last. */
  standing() {
    const b = this.board, out = new Map();
    const add = (at, t) => { let l = out.get(at); if (!l) out.set(at, (l = [])); l.push(t); };
    let rank = null;
    for (const t of b.tokens) {
      if (isSingle(footprintOf(t.art))) { add(t.location, t); continue; }
      if (!rank) { rank = new Int32Array(b.rows * b.cols); this.order.forEach((at, i) => { rank[at] = i; }); }
      add(cellsOf(b, t).reduce((best, c) => rank[c] > rank[best] ? c : best), t);
    }
    return out;
  }

  /** The nearest token drawn under (x, y), or null. */
  tokenAt(x, y) {
    if (this.board.tokens.length === 0) return null;
    const by = this.standing(), tw = this.cam.tileW;
    let found = null;
    for (let k = this.order.length - 1; k >= 0 && !found; k--) {
      const here = by.get(this.order[k]);
      if (!here) continue;
      for (let i = here.length - 1; i >= 0; i--) {
        const t = here[i], c = this.standPoint(t);
        const reach = tw * 0.35 * footprintOf(t.art).deep;
        let hit;
        if (t.art.type === "sprite") {
          const feet = c.y + tw * FEET_IN_CELL;
          hit = x >= c.x - reach && x <= c.x + reach && y >= feet - tw * FIGURE_HEIGHT * spriteSize(t.art) && y <= feet;
        } else {
          const s = tw * TOKEN_SIZE, lift = s * 0.3;
          hit = x >= c.x - s / 2 && x <= c.x + s / 2 && y >= c.y - lift - s / 2 && y <= c.y - lift + s / 2;
        }
        if (hit) { found = t; break; }
      }
    }
    if (!found) return null;
    // A block nearer the camera than the figure covers it.
    const cell = this.cellAt(x, y);
    return cell === null || this.cam.depth(found.location) >= this.cam.depth(cell) - SLACK || cellsOf(this.board, found).includes(cell) ? found : null;
  }

  /** Where a big [token] let go over (x, y) goes: of the places that cover the cell there, the one it stands nearest. */
  dropAnchor(token, x, y) {
    const cell = this.cellAt(x, y);
    if (cell === null) return null;
    const fp = footprintOf(token.art);
    if (isSingle(fp)) return cell;
    const s = span(fp, token.facing), b = this.board;
    const r = Math.floor(cell / b.cols), c = cell % b.cols;
    let best = cell, nearest = Infinity;
    for (let dr = 0; dr < s.rows; dr++) for (let dc = 0; dc < s.cols; dc++) {
      const ar = r - dr, ac = c - dc;
      if (ar < 0 || ac < 0 || ar + s.rows > b.rows || ac + s.cols > b.cols) continue;
      const anchor = ar * b.cols + ac;
      const p = this.standPoint({ ...token, location: anchor });
      const d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < nearest) { nearest = d; best = anchor; }
    }
    return best;
  }

  draw(ctx, scene, art) {
    const cam = this.cam, b = this.board, t = b.terrain, tw = cam.tileW;
    const stroke = Math.min(2, Math.max(0.75, tw * 0.02));
    const floorArgb = scene.floorColor ?? DEFAULT_FLOOR;
    const top = css(floorArgb | 0xff000000);
    const sideBase = scene.floorAverage ?? rgb(floorArgb);
    const ownFloor = scene.floorImage != null || scene.floorColor != null;
    const shown = (at) => t.ground(at) ?? (ownFloor ? null : "GRASS");
    const tex = (g, part) => { const img = g && (part === "top" ? art.groundTop(g) : art.groundSide(g)); return img || null; };
    const raised = (at) => t.height(at) > 0 || t.isBlocked(at);
    const onEdge = (at) => { const r = Math.floor(at / b.cols), c = at % b.cols; return r === 0 || c === 0 || r === b.rows - 1 || c === b.cols - 1; };
    this.#ground(ctx, scene, art, { stroke, top, sideBase, shown, tex, raised, onEdge });

    const byCell = this.standing();
    const based = new Set();
    for (const tok of b.tokens) if (!isSingle(footprintOf(tok.art)) && tok.id !== scene.dragging?.id) for (const c of cellsOf(b, tok)) based.add(c);
    const reach = scene.reach ?? new Set();
    const sideMargin = tw * 3, aboveMargin = tw * 6 + 8 * cam.heightStep, belowMargin = tw * 2 + 2 * cam.heightStep;
    for (const at of this.order) {
      const foot = cam.centre(at, 0);
      if (foot.x < -sideMargin || foot.x > this.w + sideMargin || foot.y < -belowMargin || foot.y - aboveMargin > this.h) continue;
      const h = t.height(at);
      if (raised(at)) {
        const blocked = t.isBlocked(at), g = shown(at);
        const side = !blocked && tex(g, "side"), topTex = !blocked && tex(g, "top");
        this.#sides(at, h, false, b, (k, a, c, add) => {
          const p = new Path2D(); add(p);
          if (side && topTex) this.#texture(ctx, p, side, a, c, { x: a.x, y: a.y + 4 * cam.heightStep }, k);
          else { ctx.fillStyle = shadeCss(blocked ? STONE : sideBase, k / SHADE_STEPS); ctx.fill(p); }
        });
        const corners = cam.top(at, h), p = new Path2D();
        poly(p, corners);
        if (blocked) { ctx.fillStyle = "rgb(107,107,112)"; ctx.fill(p); }
        else if (topTex) this.#groundTop(ctx, p, topTex, h);
        else if (scene.floorImage) { ctx.save(); ctx.clip(p); this.#planeImage(ctx, scene.floorImage, h); ctx.restore(); }
        else { ctx.fillStyle = top; ctx.fill(p); }
        ctx.strokeStyle = GRID_LINE; ctx.lineWidth = stroke; ctx.stroke(p);
        if (blocked) this.#blockedMark(ctx, corners, stroke);
      }
      if (this.patching && scene.stroked.has(at) && !raised(at) && !t.isHole(at)) {
        const p = new Path2D(), g = shown(at), topTex = tex(g, "top");
        poly(p, cam.top(at, 0));
        if (topTex) this.#groundTop(ctx, p, topTex, 0);
        else if (scene.floorImage) { ctx.save(); ctx.clip(p); this.#planeImage(ctx, scene.floorImage, 0); ctx.restore(); }
        else { ctx.fillStyle = top; ctx.fill(p); }
        ctx.strokeStyle = GRID_LINE; ctx.lineWidth = stroke; ctx.stroke(p);
      }
      if (t.isHole(at)) this.#hole(ctx, at, sideBase, stroke);
      const cellTop = () => { const p = new Path2D(); poly(p, cam.top(at, h)); return p; };
      if (reach.has(at)) { const p = cellTop(); ctx.fillStyle = REACH_FILL; ctx.fill(p); ctx.strokeStyle = REACH_EDGE; ctx.lineWidth = stroke; ctx.stroke(p); }
      if (based.has(at)) { const p = cellTop(); ctx.fillStyle = BASE_FILL; ctx.fill(p); ctx.strokeStyle = BASE_EDGE; ctx.lineWidth = stroke; ctx.stroke(p); }
      if (at === scene.cursor) { const p = cellTop(); ctx.setLineDash([4, 3]); ctx.strokeStyle = NEON; ctx.lineWidth = 2; ctx.stroke(p); ctx.setLineDash([]); }
      const here = byCell.get(at);
      if (!here) continue;
      for (const tok of here) {
        const acting = tok.id === scene.actingId, chosen = scene.selection.includes(tok.id);
        if (!acting && !chosen) continue;
        for (const c of cellsOf(b, tok)) {
          const p = new Path2D();
          poly(p, cam.top(c, t.height(c)));
          if (acting) { ctx.fillStyle = ACTING_FILL; ctx.fill(p); ctx.strokeStyle = NEON; ctx.lineWidth = stroke * 3; ctx.stroke(p); }
          if (chosen) { ctx.strokeStyle = SELECTION; ctx.lineWidth = stroke * 3; ctx.stroke(p); }
        }
      }
      for (const tok of here) {
        if (tok.id === scene.dragging?.id) continue;
        const c = this.standPoint(tok);
        this.#standing(ctx, tok, c.x, c.y, stroke, art);
      }
    }
    // The dragged token last, over everything, its feet on the pointer.
    const d = scene.dragging && b.tokens.find((x) => x.id === scene.dragging.id);
    if (d) {
      const at = this.cellAt(scene.dragging.x, scene.dragging.y);
      if (at !== null) { const p = new Path2D(); poly(p, cam.top(at, t.height(at))); ctx.strokeStyle = SELECTION; ctx.lineWidth = stroke * 3; ctx.stroke(p); }
      this.#standing(ctx, d, scene.dragging.x, scene.dragging.y, stroke, art);
    }
  }

  #standing(ctx, tok, x, y, stroke, art) {
    const tw = this.cam.tileW;
    const shownTok = { ...tok, facing: shownFacing(tok, this.side) };
    if (tok.art.type === "sprite") {
      const steady = !tok.art.custom && builtInSprite(tok.art.sprite)?.steady;
      drawCharacter(ctx, tok.art, shownTok.facing, tok.label, x, y + tw * FEET_IN_CELL, tw * FIGURE_HEIGHT, art, steady);
    } else {
      const s = tw * TOKEN_SIZE;
      drawFlatToken(ctx, tok.art, tok.label, x, y - s * 0.3, s, stroke, art);
    }
  }

  /**
   * Each facing side of [at]'s block from its top at [h] down to one step below the floor on the board's outside, or
   * inside it to the top of the nearer cell across (left out when that is as tall). [each] gets the shade in steps, the
   * ends of the side's top edge, and a way to add the side to a path.
   */
  #sides(at, h, outerOnly, board, each) {
    const cam = this.cam, sides = cam.facingSides(at);
    if (!sides.length) return;
    const upper = cam.top(at, h), centre = cam.centre(at, h);
    for (const i of sides) {
      const across = cam.across(at, i);
      if (outerOnly && across !== null) continue;
      const stop = across === null ? -1 : !board || board.terrain.isHole(across) ? 0 : board.terrain.height(across);
      if (stop >= h) continue;
      const lower = cam.top(at, stop), j = (i + 1) % upper.length;
      each(sideShade(centre.x - (upper[i].x + upper[j].x) / 2, cam.tileW), upper[i], upper[j], (p) => {
        // No closePath: these go into shared paths that are only filled (see poly).
        p.moveTo(upper[i].x, upper[i].y); p.lineTo(upper[j].x, upper[j].y); p.lineTo(lower[j].x, lower[j].y); p.lineTo(lower[i].x, lower[i].y);
      });
    }
  }

  /** [path] filled with [img] tiled from [o], one tile running to [ex] and down to [ey], darkened to [k] steps. */
  #texture(ctx, path, img, o, ex, ey, k = SHADE_STEPS) {
    const size = img.width;
    const pattern = ctx.createPattern(img, "repeat");
    pattern.setTransform(new DOMMatrix([(ex.x - o.x) / size, (ex.y - o.y) / size, (ey.x - o.x) / size, (ey.y - o.y) / size, o.x, o.y]));
    ctx.fillStyle = pattern;
    ctx.fill(path);
    if (k < SHADE_STEPS) { ctx.fillStyle = `rgba(0,0,0,${(1 - k / SHADE_STEPS).toFixed(3)})`; ctx.fill(path); }
  }

  #groundTop(ctx, path, img, h) {
    const [l, t] = this.cam.bounds;
    this.#texture(ctx, path, img, this.cam.plane(l, t, h), this.cam.plane(l + 1, t, h), this.cam.plane(l, t + 1, h));
  }

  /** [img] stretched across the whole board's plane at height [h], to be clipped to the cells it shows on. */
  #planeImage(ctx, img, h) {
    const cam = this.cam, [l, t, r, b] = cam.bounds;
    const o = cam.plane(l, t, h), ex = cam.plane(l + 1, t, h), ey = cam.plane(l, t + 1, h);
    const sx = (r - l) / img.width, sy = (b - t) / img.height;
    ctx.save();
    ctx.transform((ex.x - o.x) * sx, (ex.y - o.y) * sx, (ey.x - o.x) * sy, (ey.y - o.y) * sy, o.x, o.y);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, 0, 0);
    ctx.restore();
  }

  #blockedMark(ctx, top, stroke) {
    const half = top.length / 2;
    ctx.strokeStyle = BLOCKED_MARK;
    ctx.lineWidth = stroke * 2;
    ctx.beginPath();
    for (let i = 0; i < half; i++) {
      const a = top[i], b = top[i + half];
      ctx.moveTo(a.x + (b.x - a.x) * 0.25, a.y + (b.y - a.y) * 0.25);
      ctx.lineTo(b.x + (a.x - b.x) * 0.25, b.y + (a.y - b.y) * 0.25);
    }
    ctx.stroke();
  }

  /** A hole: its opening dark, and inside it the far walls of the cells round it going down into the dark. */
  #hole(ctx, at, wall, stroke) {
    const cam = this.cam, rim = cam.top(at, 0), deep = cam.top(at, -HOLE_DEPTH), centre = cam.centre(at, 0);
    const near = new Set(cam.facingSides(at));
    const opening = new Path2D();
    poly(opening, rim);
    ctx.save();
    ctx.clip(opening);
    ctx.fillStyle = HOLE_DARK;
    ctx.fill(opening);
    for (let i = 0; i < rim.length; i++) {
      if (near.has(i)) continue;
      const other = cam.across(at, i);
      if (other === null || this.board.terrain.isHole(other)) continue;
      const j = (i + 1) % rim.length, p = new Path2D();
      p.moveTo(rim[i].x, rim[i].y); p.lineTo(rim[j].x, rim[j].y); p.lineTo(deep[j].x, deep[j].y); p.lineTo(deep[i].x, deep[i].y); p.closePath();
      ctx.fillStyle = shadeCss(wall, (sideShade((rim[i].x + rim[j].x) / 2 - centre.x, cam.tileW) / SHADE_STEPS) * HOLE_WALL_LIGHT);
      ctx.fill(p);
    }
    ctx.restore();
    ctx.strokeStyle = GRID_LINE;
    ctx.lineWidth = stroke;
    ctx.stroke(opening);
  }
}
