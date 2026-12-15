// The 2D board: a top-down grid over the table scene, an optional map under it, and the tokens on their cells. Pan,
// zoom and a quarter-turn view are this device's own. Hit testing maps a screen point back to a board cell.

import { ViewTurn } from "../core/sizes.js";
import { cellsOf, footprintOf, isSingle, span } from "../core/board.js";
import { FLAT_FEET, FLAT_FIGURE, NEON, SELECTION, drawCharacter, drawFlatToken } from "./draw.js";
import { builtInSprite, spriteSize } from "./art.js";

const MARGIN = 0.015;
const TOKEN_FILL = 0.8;
const REACH_FILL = "rgba(60,140,255,0.33)";
const REACH_EDGE = "rgba(60,140,255,0.6)";
const ACTING_FILL = "rgba(127,233,255,0.35)";

export class FlatView {
  constructor(board, view) {
    this.board = board;
    this.vt = new ViewTurn(board.rows, board.cols, view.turns);
    this.shown = this.vt.view(board);
    this.view = view;
  }

  /** The board's rectangle on a [w] by [h] canvas. */
  layout(w, h) {
    const { viewRows: rows, viewCols: cols } = this.vt;
    const base = Math.min((w * (1 - 2 * MARGIN)) / cols, (h * (1 - 2 * MARGIN)) / rows);
    const cell = base * this.view.scale;
    const ox = w / 2 + (w / 2 - (cols * base) / 2 - w / 2) * this.view.scale + this.view.panX;
    const oy = h / 2 + (h / 2 - (rows * base) / 2 - h / 2) * this.view.scale + this.view.panY;
    this.geo = { cell, ox, oy, w, h };
    return this.geo;
  }

  /** The board cell under (x, y), or null off the board. */
  cellAt(x, y) {
    const { cell, ox, oy } = this.geo;
    const c = Math.floor((x - ox) / cell), r = Math.floor((y - oy) / cell);
    if (r < 0 || c < 0 || r >= this.vt.viewRows || c >= this.vt.viewCols) return null;
    return this.vt.fromView(r * this.vt.viewCols + c);
  }

  /** The screen centre of board cell [at]. */
  centreOf(at) {
    const v = this.vt.toView(at);
    const { cell, ox, oy } = this.geo;
    return { x: ox + ((v % this.vt.viewCols) + 0.5) * cell, y: oy + (Math.floor(v / this.vt.viewCols) + 0.5) * cell };
  }

  /** The board's rectangle on screen, for keeping it in view. */
  screenBox() {
    const { cell, ox, oy } = this.geo;
    return { x0: ox, y0: oy, x1: ox + this.vt.viewCols * cell, y1: oy + this.vt.viewRows * cell };
  }

  /** Where [token] shows on screen: its middle across, and the top and bottom of what is drawn. */
  boxOf(token) {
    const t = this.shown.tokens.find((s) => s.id === token.id);
    if (!t) return null;
    const { cell, ox, oy } = this.geo, cols = this.vt.viewCols;
    const s = span(footprintOf(t.art), t.facing);
    const x = ox + ((t.location % cols) + s.cols / 2) * cell;
    const cy = oy + (Math.floor(t.location / cols) + s.rows / 2) * cell;
    const size = cell * TOKEN_FILL;
    if (t.art.type !== "sprite") return { x, top: cy - size / 2, bottom: cy + size / 2 };
    const feet = cy + size * FLAT_FEET * (isSingle(footprintOf(t.art)) ? 1 : s.rows);
    return { x, top: feet - size * FLAT_FIGURE * spriteSize(t.art), bottom: feet };
  }

  /** The token drawn under (x, y): the top of the stack on that cell. */
  tokenAt(x, y) {
    const at = this.cellAt(x, y);
    if (at === null) return null;
    const here = this.board.tokens.filter((t) => cellsOf(this.board, t).includes(at));
    return here.at(-1) ?? null;
  }

  /** Where a dragged token lands when let go at (x, y), its top-left [grab] cells up and left of the pointer, in view cells. */
  dropAnchor(token, x, y, grab) {
    const { cell, ox, oy } = this.geo;
    const vr = Math.floor((y - oy) / cell) - grab.r, vc = Math.floor((x - ox) / cell) - grab.c;
    const fp = footprintOf(token.art);
    const vf = this.shown.tokens.find((t) => t.id === token.id)?.facing ?? token.facing;
    const s = span(fp, vf);
    const r = Math.max(0, Math.min(this.vt.viewRows - s.rows, vr)), c = Math.max(0, Math.min(this.vt.viewCols - s.cols, vc));
    if (Math.floor((y - oy) / cell) < 0 || Math.floor((x - ox) / cell) < 0 || Math.floor((y - oy) / cell) >= this.vt.viewRows || Math.floor((x - ox) / cell) >= this.vt.viewCols) return null;
    return this.vt.anchorFromView(r * this.vt.viewCols + c, fp, vf);
  }

  /** How many view cells the pointer at (x, y) sits below and right of [token]'s top-left. */
  grabOf(token, x, y) {
    const t = this.shown.tokens.find((s) => s.id === token.id);
    const { cell, ox, oy } = this.geo;
    const r = Math.floor((y - oy) / cell), c = Math.floor((x - ox) / cell);
    const vr = Math.floor(t.location / this.vt.viewCols), vc = t.location % this.vt.viewCols;
    return { r: Math.max(0, r - vr), c: Math.max(0, c - vc) };
  }

  draw(ctx, scene, art) {
    const { cell, ox, oy, w, h } = this.geo;
    const rows = this.vt.viewRows, cols = this.vt.viewCols;
    const bw = cols * cell, bh = rows * cell;
    // The plain grid runs over the whole table, as the app's does.
    ruleLines(ctx, cell, ox, oy, w, h, scene.lightLines ? "rgba(208,208,208,0.22)" : "rgba(48,48,48,0.3)", 0, 0, w, h);
    if (scene.background) {
      const img = scene.background;
      const k = Math.max(bw / img.width, bh / img.height);
      ctx.save();
      ctx.beginPath();
      ctx.rect(ox, oy, bw, bh);
      ctx.clip();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(img, ox + (bw - img.width * k) / 2, oy + (bh - img.height * k) / 2, img.width * k, img.height * k);
      ctx.imageSmoothingEnabled = false;
      ruleLines(ctx, cell, ox, oy, w, h, scene.backgroundLight ? "rgba(208,208,208,0.3)" : "rgba(48,48,48,0.35)", ox, oy, bw, bh);
      ctx.restore();
    }
    ctx.strokeStyle = "rgba(127,233,255,0.35)";
    ctx.lineWidth = 1;
    ctx.strokeRect(Math.round(ox) + 0.5, Math.round(oy) + 0.5, Math.round(bw), Math.round(bh));

    const rect = (at) => { const v = this.vt.toView(at); return [ox + (v % cols) * cell, oy + Math.floor(v / cols) * cell]; };
    const stroke = Math.min(2, Math.max(0.75, cell * 0.02));
    if (scene.reach) for (const at of scene.reach) {
      const [x, y] = rect(at);
      ctx.fillStyle = REACH_FILL; ctx.fillRect(x, y, cell, cell);
      ctx.strokeStyle = REACH_EDGE; ctx.lineWidth = stroke; ctx.strokeRect(x, y, cell, cell);
    }
    const board = this.board;
    for (const t of board.tokens) {
      const acting = t.id === scene.actingId;
      const chosen = scene.selection.includes(t.id);
      if (!acting && !chosen) continue;
      for (const at of cellsOf(board, t)) {
        const [x, y] = rect(at);
        if (acting) { ctx.fillStyle = ACTING_FILL; ctx.fillRect(x, y, cell, cell); ctx.strokeStyle = NEON; ctx.lineWidth = stroke * 3; ctx.strokeRect(x, y, cell, cell); }
        if (chosen) { ctx.strokeStyle = SELECTION; ctx.lineWidth = stroke * 3; ctx.strokeRect(x + stroke, y + stroke, cell - stroke * 2, cell - stroke * 2); }
      }
    }

    // Tokens in rows from the far edge, so a figure lower down stands in front; a stack keeps its order.
    const shown = this.shown.tokens.map((t, i) => ({ t, i, foot: Math.floor(t.location / cols) + span(footprintOf(t.art), t.facing).rows }));
    shown.sort((a, b) => a.foot - b.foot || a.i - b.i);
    const size = cell * TOKEN_FILL;
    for (const { t } of shown) {
      if (t.id === scene.dragging?.id) continue;
      const s = span(footprintOf(t.art), t.facing);
      const cx = ox + ((t.location % cols) + s.cols / 2) * cell;
      const cy = oy + (Math.floor(t.location / cols) + s.rows / 2) * cell;
      // A big body's feet sit as low in its block of cells as a one-cell figure's do in its cell.
      this.#token(ctx, t, cx, cy, size, stroke, art, isSingle(footprintOf(t.art)) ? 1 : s.rows);
    }
    if (scene.cursor != null) {
      const [x, y] = rect(scene.cursor);
      ctx.setLineDash([4, 3]); ctx.strokeStyle = NEON; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, cell - 2, cell - 2); ctx.setLineDash([]);
    }
    const d = scene.dragging && this.shown.tokens.find((t) => t.id === scene.dragging.id);
    if (d) {
      const at = this.cellAt(scene.dragging.x, scene.dragging.y);
      if (at !== null) { const [x, y] = rect(at); ctx.strokeStyle = SELECTION; ctx.lineWidth = stroke * 3; ctx.strokeRect(x, y, cell, cell); }
      this.#token(ctx, d, scene.dragging.x, scene.dragging.y, size * 1.15, stroke, art, 1);
    }
  }

  #token(ctx, t, cx, cy, size, stroke, art, bigScale) {
    if (t.art.type === "sprite") {
      const steady = !t.art.custom && builtInSprite(t.art.sprite)?.steady;
      drawCharacter(ctx, t.art, t.facing, t.label, cx, cy + size * FLAT_FEET * bigScale, size * FLAT_FIGURE, art, steady);
    } else {
      drawFlatToken(ctx, t.art, t.label, cx, cy, size, stroke, art);
    }
  }
}

function ruleLines(ctx, cell, ox, oy, w, h, colour, cx, cy, cw, ch) {
  if (cell < 3) return;
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = Math.floor((cx - ox) / cell); ox + i * cell <= cx + cw; i++) {
    const x = Math.round(ox + i * cell) + 0.5;
    ctx.moveTo(x, cy); ctx.lineTo(x, cy + ch);
  }
  for (let j = Math.floor((cy - oy) / cell); oy + j * cell <= cy + ch; j++) {
    const y = Math.round(oy + j * cell) + 0.5;
    ctx.moveTo(cx, y); ctx.lineTo(cx + cw, y);
  }
  ctx.stroke();
}
