// The board on screen: one canvas that draws the open board as 2D or 3D, and turns pointer, touch, wheel and keyboard
// input into taps, drags, group picks, pan, zoom and (in 3D) turning. Redraws only when something changed.

import { FlatView } from "./flat.js";
import { BlockView } from "./blocks.js";
import { cellsOf, tokenById, tokensAt } from "../core/board.js";
import { GROUND_NAMES, SHAPE_NAMES, builtInSprite, pieceName } from "./art.js";

const SLOP = 6;
const LONG_PRESS_MS = 500;
const TWIST_START_DEG = 15;
const SETTLE_MS = 200;
const MIN_SCALE = 0.5;

export class BoardCanvas {
  constructor(canvas, live, art, onMoved) {
    this.canvas = canvas;
    this.live = live; // an aria-live element for what the keyboard cursor is on
    this.art = art;
    this.onMoved = onMoved ?? (() => {});
    this.ctx = canvas.getContext("2d");
    this.session = null;
    this.views = new Map(); // doc id -> view state, this device's own
    this.cache = { redraw: () => this.invalidate() };
    this.pointers = new Map();
    this.gesture = null;
    this.dragging = null;
    this.cursor = null;
    this.frame = 0;
    this.renderer = null;
    this.tones = new WeakMap();
    new ResizeObserver(() => this.#resize()).observe(canvas);
    this.#listen();
  }

  open(session) {
    this.session = session;
    if (!this.views.has(session.doc.id)) this.views.set(session.doc.id, { turns: 0, spin: 0, scale: 1, panX: 0, panY: 0 });
    this.cursor = null;
    clearTimeout(this.cache.settle);
    this.cache = { redraw: () => this.invalidate() };
    this.invalidate();
  }

  get view() { return this.views.get(this.session.doc.id); }
  get blocks() { return this.session.board.kind === "BLOCKS"; }

  invalidate() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.#draw(); });
  }

  fit() { Object.assign(this.view, { scale: 1, panX: 0, panY: 0 }); this.invalidate(); }
  zoomBy(k, px = this.w / 2, py = this.h / 2) {
    const v = this.view, b = this.session.board;
    const max = Math.max(8, Math.max(b.rows, b.cols) / 3);
    const next = Math.min(max, Math.max(MIN_SCALE, v.scale * k)), z = next / v.scale;
    v.panX = px - this.w / 2 - (px - v.panX - this.w / 2) * z;
    v.panY = py - this.h / 2 - (py - v.panY - this.h / 2) * z;
    v.scale = next;
    this.invalidate();
  }

  /** Turns the view a quarter clockwise (or back): a 3D board animates, a 2D one turns at once. */
  turnView(dir = 1) {
    const v = this.view;
    if (!this.blocks) { v.turns = (v.turns + dir + 4) % 4; this.cursor = null; this.invalidate(); return; }
    if (this.settling) return;
    this.settling = true;
    const from = v.spin, to = from + dir, start = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - start) / SETTLE_MS);
      v.spin = from + (to - from) * (1 - (1 - k) ** 2);
      if (k < 1) { this.invalidate(); requestAnimationFrame(step); return; }
      this.#rest();
      this.settling = false;
      this.invalidate();
    };
    requestAnimationFrame(step);
  }

  #rest() {
    const v = this.view, whole = Math.round(v.spin);
    v.turns = (((v.turns + whole) % 4) + 4) % 4;
    v.spin -= whole;
  }

  #resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.w = r.width;
    this.h = r.height;
    const pw = Math.max(1, Math.round(r.width * dpr)), ph = Math.max(1, Math.round(r.height * dpr));
    this.dpr = dpr;
    // Setting a canvas's size wipes it, so it is set only on a real change and drawn again at once, before the browser
    // paints: waiting for the next frame showed one black frame each time the tray opened or closed.
    if (this.canvas.width === pw && this.canvas.height === ph) { this.invalidate(); return; }
    this.canvas.width = pw;
    this.canvas.height = ph;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.#draw();
  }

  #renderer() {
    const s = this.session;
    if (this.blocks) {
      // While the ground is shaped the fit holds still, so the board never moves under the pointer between taps.
      const tallest = s.board.terrain.maxHeight;
      if (!s.ground || this.heldTallest === undefined) this.heldTallest = tallest;
      const r = new BlockView(s.board, this.view, this.cache, this.w, this.h, s.ground ? this.heldTallest : tallest);
      this.renderer = r;
      return r;
    }
    const r = new FlatView(s.board, this.view);
    r.layout(this.w, this.h);
    this.renderer = r;
    return r;
  }

  #draw() {
    const s = this.session;
    if (!s || !this.w) return;
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
    const a = s.doc.appearance;
    const scene = this.art.scene(a.backdrop ?? "walnut");
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, this.w, this.h);
    let r = this.#renderer();
    if (this.#keepInView(r)) r = this.#renderer();
    // The table moves with the board: drawn after the view is settled, panned and zoomed as the board is.
    if (scene) this.#drawTable(ctx, scene);
    const picture = a.background ? this.art.photo(a.background) : null;
    r.draw(ctx, {
      selection: s.selection,
      reach: s.reach,
      actingId: s.actingId,
      dragging: this.dragging,
      cursor: this.cursor,
      lightLines: scene ? this.#tone(scene) : true,
      background: this.blocks ? null : picture,
      backgroundLight: picture ? this.#tone(picture) : false,
      floorImage: this.blocks ? picture : null,
      floorColor: a.floor,
      floorAverage: this.blocks && picture ? this.#average(picture) : null,
      stroked: s.stroke?.cells ?? null,
    }, this.art);
    if (this.box) {
      const b = this.box;
      ctx.fillStyle = "rgba(127,233,255,0.12)";
      ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
      ctx.strokeStyle = "#7fe9ff";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(b.x0 + 0.5, b.y0 + 0.5, b.x1 - b.x0, b.y1 - b.y0);
      ctx.setLineDash([]);
    }
    this.onDrawn?.();
  }

  #drawTable(ctx, scene) {
    // A 3D board stands in front of its scene, far off: the soft fill over the whole window, still while the board
    // pans, zooms and turns. A 2D board lies on its scene, which moves with it.
    if (this.blocks) { ctx.drawImage(tableFill(scene, this.w, this.h), 0, 0, this.w, this.h); return; }
    const v = this.view;
    drawCover(ctx, scene, this.w, this.h, v.scale, v.panX, v.panY);
  }

  /**
   * Pans back so at least half the board (or half the screen, when the board is bigger) stays on screen: scrolling or
   * dragging can never lose the board off the edge. True when it moved the view.
   */
  #keepInView(r) {
    const b = r.screenBox(), v = this.view;
    const keepX = Math.min(b.x1 - b.x0, this.w) / 2, keepY = Math.min(b.y1 - b.y0, this.h) / 2;
    const dx = b.x1 < keepX ? keepX - b.x1 : b.x0 > this.w - keepX ? this.w - keepX - b.x0 : 0;
    const dy = b.y1 < keepY ? keepY - b.y1 : b.y0 > this.h - keepY ? this.h - keepY - b.y0 : 0;
    if (!dx && !dy) return false;
    v.panX += dx;
    v.panY += dy;
    return true;
  }

  /** Where token [id] shows on the canvas, in CSS px, or null when it is not drawn (or being dragged). */
  boxOf(id) {
    const t = this.session && tokenById(this.session.board, id);
    if (!t || !this.renderer || this.dragging) return null;
    return this.renderer.boxOf(t);
  }

  /** Whether lines over [img] should be light: its mean brightness from a 16 by 16 sample. */
  #tone(img) {
    if (this.tones.has(img)) return this.tones.get(img).light;
    const avg = this.#average(img);
    return avg ? (0.2126 * avg[0] + 0.7152 * avg[1] + 0.0722 * avg[2]) / 255 < 0.45 : false;
  }
  #average(img) {
    if (this.tones.has(img)) return this.tones.get(img).avg;
    const c = new OffscreenCanvas(16, 16), x = c.getContext("2d", { willReadFrequently: true });
    x.drawImage(img, 0, 0, 16, 16);
    const d = x.getImageData(0, 0, 16, 16).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    const avg = [r / 256, g / 256, b / 256];
    this.tones.set(img, { avg, light: (0.2126 * avg[0] + 0.7152 * avg[1] + 0.0722 * avg[2]) / 255 < 0.45 });
    return avg;
  }

  // ---- Input ----

  #point(e) { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }

  #listen() {
    const c = this.canvas;
    c.addEventListener("contextmenu", (e) => e.preventDefault());
    c.addEventListener("pointerdown", (e) => this.#down(e));
    c.addEventListener("pointermove", (e) => this.#move(e));
    c.addEventListener("pointerup", (e) => this.#up(e, false));
    c.addEventListener("pointercancel", (e) => this.#up(e, true));
    c.addEventListener("wheel", (e) => this.#wheel(e), { passive: false });
    c.addEventListener("keydown", (e) => this.#key(e));
    c.addEventListener("blur", () => { if (this.cursor != null) { this.cursor = null; this.invalidate(); } });
    // Holding Space makes a drag turn a 3D board, as a right-drag does: for a trackpad, which has no easy right-drag.
    // Not while the keyboard cursor shows (Space taps there), and not when Space is pressed on a button or a field.
    const turning = (on) => { this.spaceHeld = on; c.classList.toggle("turning", on); };
    window.addEventListener("keydown", (e) => {
      if (e.key !== " " || (e.target !== c && e.target !== document.body)) return;
      if (!this.session || !this.blocks || this.cursor != null || c.offsetParent === null) return;
      e.preventDefault();
      if (!e.repeat) turning(true);
    });
    window.addEventListener("keyup", (e) => { if (e.key === " " && this.spaceHeld) turning(false); });
    window.addEventListener("blur", () => { if (this.spaceHeld) turning(false); });
  }

  #down(e) {
    if (!this.session || !this.renderer) return;
    this.canvas.setPointerCapture(e.pointerId);
    const p = this.#point(e);
    this.pointers.set(e.pointerId, p);
    clearTimeout(this.longTimer);
    if (this.pointers.size === 2) {
      // A second finger: nothing moves; the fingers pan, zoom and turn. A ground stroke ends where it got to.
      this.dragging = null;
      this.box = null;
      this.session.endStroke();
      this.gesture = { kind: "pinch", ...this.#pair(), twisting: false, rotation: 0, spinFrom: this.view.spin };
      this.invalidate();
      return;
    }
    if (this.pointers.size > 2) return;
    const s = this.session;
    const button = e.pointerType === "mouse" ? e.button : 0;
    const twist = this.blocks && (button === 2 || (button === 0 && this.spaceHeld));
    // Shift and a drag draw a box: every token in it becomes the group. Shift and a click still adds one (see #up).
    // The Select button (boxMode) does the same for one drag, for a finger, which has no Shift.
    const box = !twist && button === 0 && (e.shiftKey || this.boxMode) && s.canEdit && !s.ground && !s.editing && !s.placing;
    const tok = !twist && !box && button === 0 && s.canEdit && !s.ground && !s.editing ? this.renderer.tokenAt(p.x, p.y) : null;
    this.gesture = {
      // With a ground tool, a drag shapes the cells it crosses; two fingers or the wheel still pan.
      kind: twist ? "twist" : box ? "box" : button === 0 ? (s.ground && this.blocks ? "paint" : "press") : "pan",
      start: p, last: p, moved: false, token: tok, long: false, mods: e.shiftKey || e.ctrlKey || e.metaKey || box, spinFrom: this.view.spin,
      grab: tok && !this.blocks ? this.renderer.grabOf(tok, p.x, p.y) : null,
    };
    if (e.pointerType !== "mouse") {
      this.longTimer = setTimeout(() => {
        const g = this.gesture;
        if (!g || g.moved || g.kind !== "press") return;
        g.long = true;
        const at = this.#tapCell(g.start.x, g.start.y, true);
        if (at !== null) this.session.groupToggle(at);
      }, LONG_PRESS_MS);
    }
  }

  #pair() {
    const [a, b] = [...this.pointers.values()];
    return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, dist: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x) };
  }

  #move(e) {
    if (!this.pointers.has(e.pointerId)) return;
    const p = this.#point(e);
    this.pointers.set(e.pointerId, p);
    const g = this.gesture;
    if (!g) return;
    if (g.kind === "pinch" && this.pointers.size >= 2) {
      const now = this.#pair();
      this.view.panX += now.cx - g.cx;
      this.view.panY += now.cy - g.cy;
      if (g.dist > 0 && now.dist > 0) this.zoomBy(now.dist / g.dist, now.cx, now.cy);
      let d = now.angle - g.angle;
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      g.rotation += (d * 180) / Math.PI;
      if (this.blocks) {
        if (!g.twisting && Math.abs(g.rotation) > TWIST_START_DEG) g.twisting = true;
        if (g.twisting) this.view.spin = g.spinFrom + (Math.sign(g.rotation) * (Math.abs(g.rotation) - TWIST_START_DEG)) / 90;
      }
      Object.assign(g, now);
      this.invalidate();
      return;
    }
    if (!g.moved && Math.hypot(p.x - g.start.x, p.y - g.start.y) <= SLOP) return;
    if (!g.moved) { g.moved = true; clearTimeout(this.longTimer); }
    if (g.long) return;
    if (g.kind === "paint") {
      if (!g.stroking) {
        g.stroking = this.session.beginStroke();
        if (g.stroking) this.session.strokeAt(this.renderer.cellAt(g.start.x, g.start.y));
        g.last = g.start;
      }
      if (g.stroking) this.#strokeAlong(g.last, p);
      g.last = p;
      this.invalidate();
      return;
    }
    if (g.kind === "press" && g.token) {
      this.dragging = { id: g.token.id, x: p.x, y: p.y };
    } else if (g.kind === "box") {
      this.box = { x0: Math.min(g.start.x, p.x), y0: Math.min(g.start.y, p.y), x1: Math.max(g.start.x, p.x), y1: Math.max(g.start.y, p.y) };
    } else if (g.kind === "twist") {
      // The near side of the board follows the pointer: a positive spin swings the near side left, so a drag right is a negative one.
      this.view.spin = g.spinFrom - (p.x - g.start.x) / 240;
    } else {
      this.view.panX += p.x - g.last.x;
      this.view.panY += p.y - g.last.y;
    }
    g.last = p;
    this.invalidate();
  }

  #up(e, cancelled) {
    this.pointers.delete(e.pointerId);
    clearTimeout(this.longTimer);
    const g = this.gesture;
    if (!g) return;
    if (g.kind === "pinch") {
      if (this.pointers.size === 0) { if (g.twisting) this.#rest(); this.gesture = null; this.invalidate(); }
      return;
    }
    this.gesture = null;
    if (g.kind === "twist") { this.#rest(); this.invalidate(); return; }
    if (g.kind === "box") {
      const b = this.box;
      this.box = null;
      // A box that was never dragged out is a Shift-click, handled below as one.
      if (!g.moved) g.kind = "press";
      else {
        // The Select button is for one box: it lets go here, so the next drag pans again.
        this.boxMode = false;
        if (!cancelled && b) this.session.selectGroup(this.#tokensIn(b)); else this.session.changed();
        this.invalidate();
        return;
      }
    }
    if (g.stroking) { this.session.endStroke(); this.invalidate(); return; }
    const drag = this.dragging;
    this.dragging = null;
    if (cancelled || g.long) { this.invalidate(); return; }
    if (drag) {
      const tok = tokenById(this.session.board, drag.id);
      const to = tok && (this.blocks ? this.renderer.dropAnchor(tok, drag.x, drag.y) : this.renderer.dropAnchor(tok, drag.x, drag.y, g.grab));
      if (to != null) this.session.drag(drag.id, to);
      this.invalidate();
      return;
    }
    if (g.moved || (g.kind !== "press" && g.kind !== "paint")) { this.invalidate(); return; }
    const at = this.#tapCell(g.start.x, g.start.y, g.mods);
    if (at === null) return;
    if (g.mods) this.session.groupToggle(at); else this.session.tap(at);
  }

  /** The tokens whose middle, as drawn, lies in the screen box [b]: left to right, then top to bottom. */
  #tokensIn(b) {
    const found = [];
    for (const t of this.session.board.tokens) {
      const at = this.renderer.boxOf(t);
      if (!at) continue;
      const y = (at.top + at.bottom) / 2;
      if (at.x >= b.x0 && at.x <= b.x1 && y >= b.y0 && y <= b.y1) found.push({ id: t.id, x: at.x, y });
    }
    return found.sort((p, q) => p.y - q.y || p.x - q.x).map((f) => f.id);
  }

  /**
   * The cell a tap at (x, y) means. In 3D a figure stands up over the cells behind it, so a tap on its body is its own
   * cell; with a token selected only that figure counts that way (to let it go), and any other tap is where it goes.
   */
  #tapCell(x, y, picking) {
    const r = this.renderer, s = this.session;
    const cell = r.cellAt(x, y);
    if (!this.blocks || s.ground) return cell;
    const fig = r.tokenAt(x, y);
    if (fig && (picking || s.selection.length === 0 || s.selection[0] === fig.id)) return fig.location;
    return cell;
  }

  /** Shapes every cell under the line from [a] to [b], in steps small enough that a quick drag skips none. */
  #strokeAlong(a, b) {
    const step = Math.max(2, this.renderer.cam.tileW / 4);
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let i = 1; i <= n; i++) {
      const x = a.x + ((b.x - a.x) * i) / n, y = a.y + ((b.y - a.y) * i) / n;
      this.session.strokeAt(this.renderer.cellAt(x, y));
    }
  }

  #wheel(e) {
    if (!this.session) return;
    e.preventDefault();
    const p = this.#point(e);
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.h : 1;
    if (e.ctrlKey || e.metaKey) { this.zoomBy(Math.exp((-e.deltaY * unit) / 300), p.x, p.y); return; }
    const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
    const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
    this.view.panX -= dx * unit;
    this.view.panY -= dy * unit;
    this.invalidate();
  }

  // ---- Keyboard ----

  #key(e) {
    const s = this.session;
    if (!s) return;
    const b = s.board;
    const move = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (move && !e.altKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      let r = 0, c = 0;
      if (this.cursor != null) { r = Math.floor(this.cursor / b.cols); c = this.cursor % b.cols; }
      else { const sel = s.selected; if (sel) { r = Math.floor(sel.location / b.cols); c = sel.location % b.cols; } }
      if (this.cursor != null) {
        const [dr, dc] = this.#viewDirection(move);
        r = Math.min(b.rows - 1, Math.max(0, r + dr));
        c = Math.min(b.cols - 1, Math.max(0, c + dc));
      }
      this.cursor = r * b.cols + c;
      this.#announce(describeCell(b, this.cursor));
      this.invalidate();
      return;
    }
    if ((e.key === "Enter" || e.key === " ") && this.cursor != null) {
      e.preventDefault();
      if (e.shiftKey) s.groupToggle(this.cursor); else s.tap(this.cursor);
      this.#announce(describeCell(s.board, this.cursor));
      return;
    }
    if (e.key === "+" || e.key === "=") { this.zoomBy(1.25); e.preventDefault(); }
    else if (e.key === "-" || e.key === "_") { this.zoomBy(0.8); e.preventDefault(); }
    else if (e.key === "0") { this.fit(); e.preventDefault(); }
  }

  /** An arrow key as a step on the board, as the board is turned on screen. */
  #viewDirection([dr, dc]) {
    const v = this.view;
    const turns = this.blocks ? Math.round(v.turns + v.spin) : v.turns;
    let d = [dr, dc];
    for (let i = 0; i < ((turns % 4) + 4) % 4; i++) d = [-d[1], d[0]];
    return d;
  }

  #announce(text) { this.live.textContent = text; }
}

/** [img] scaled to cover the canvas, at a whole-number scale where it can, so pixel-art scenes keep square pixels. */
/** The blurred, dimmed fill around a table scene: made once per scene and window size, then reused each frame. */
const tableFills = new WeakMap();
function tableFill(img, w, h) {
  const key = `${Math.round(w)}x${Math.round(h)}`, kept = tableFills.get(img);
  if (kept?.key === key) return kept.canvas;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  const c = canvas.getContext("2d");
  const cover = Math.max(w / img.width, h / img.height), bw = img.width * cover, bh = img.height * cover;
  c.filter = "blur(18px) brightness(0.55)";
  c.drawImage(img, (w - bw) / 2, (h - bh) / 2, bw, bh);
  // Browsers without canvas filters (Safari before 18) still get it dimmed.
  if (!("filter" in c)) { c.fillStyle = "rgba(0,0,0,0.45)"; c.fillRect(0, 0, w, h); }
  tableFills.set(img, { key, canvas });
  return canvas;
}

/**
 * A table scene, the app's portrait phone art, at the size it has with the board fitted: covering a tall window as
 * in the app, or filling the height of a wide one (whole-number scales keep the pixels crisp). Around it, wherever
 * it does not reach, lies its blurred, dimmed fill. [zoom] and the pan move the scene with the board.
 */
function drawCover(ctx, img, w, h, zoom = 1, panX = 0, panY = 0) {
  const fill = h / img.height;
  const wide = img.width * fill < w * 0.9;
  const base = wide ? fill : Math.max(w / img.width, fill);
  const f = (base >= 1 ? Math.ceil(base) : base) * zoom;
  const dw = img.width * f, dh = img.height * f;
  const x = w / 2 + panX - dw / 2, y = h / 2 + panY - dh / 2;
  if (x > 0 || y > 0 || x + dw < w || y + dh < h) ctx.drawImage(tableFill(img, w, h), 0, 0, w, h);
  ctx.imageSmoothingEnabled = f < 1;
  ctx.drawImage(img, Math.round(x), Math.round(y), Math.round(dw), Math.round(dh));
  ctx.imageSmoothingEnabled = false;
}

/** A token as words: its label and what it is. */
export function describeToken(t) {
  const a = t.art;
  let what;
  if (a.type === "shape") what = `${SHAPE_NAMES[a.shape].toLowerCase()} token`;
  else if (a.type === "piece") what = `${a.side} ${pieceName(a.kind)}`;
  else if (a.type === "sprite") what = a.custom ? "character" : (builtInSprite(a.sprite)?.name ?? "character");
  else what = "photo token";
  return t.label ? `${t.label}, ${what}` : what;
}

/** A cell as words, for the keyboard cursor. */
export function describeCell(board, at) {
  const r = Math.floor(at / board.cols) + 1, c = (at % board.cols) + 1;
  const parts = [`Row ${r}, column ${c}`];
  if (board.kind === "BLOCKS") {
    const t = board.terrain;
    if (t.isHole(at)) parts.push("hole");
    else {
      if (t.height(at)) parts.push(`height ${t.height(at)}`);
      if (t.isBlocked(at)) parts.push("blocked");
      if (t.ground(at)) parts.push(GROUND_NAMES[t.ground(at)].toLowerCase());
    }
  }
  const here = tokensAt(board, at);
  parts.push(here.length ? here.map(describeToken).join("; ") : "empty");
  return parts.join(", ") + ".";
}

export { cellsOf };
