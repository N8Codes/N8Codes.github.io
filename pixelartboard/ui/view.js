// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 N. W. Heard
// The zoomed pixel canvas (port of pixelartboard/ui/canvas.py and mouse.py, without rulers or the lasso).
// The canvas is display only: pixels are composited into a 1:1 offscreen canvas with putImageData and drawn
// scaled with smoothing off. Nothing is ever read back from a canvas into the document.

import * as selection from "../core/selection.js";
import * as transform from "../core/transform.js";
import { CANVAS_BG, composite, outline } from "./render.js";

export const ZOOMS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 36, 40];
const SCROLL_MARGIN = 24;
const C = { grid: "#55585e", grid5: "#c8aa50", select: "#ffe600", mark: "#ff3fd0", hover: "#ffffff", line: "#34373c",
  bg: "#17181a" };

export class View {
  constructor(app, root) {
    this.app = app;
    this.root = root;
    this.cv = root.querySelector("canvas");
    this.ctx = this.cv.getContext("2d");
    this.off = document.createElement("canvas"); // the image, composited 1:1 for the canvas view
    this.offPrev = document.createElement("canvas"); // and for the preview
    this.offKey = null; // what `off` shows: [image, background, data version]
    this.dirty = null; // [x0, y0, x1, y1] of `off` to recomposite, or "all"
    this.zoom = 20; this.ox = 40; this.oy = 40;
    this.showGrid = true; this.showMarks = true; this.showOriginal = false;
    this.bg = null; // null: checkerboard, else [r, g, b]
    this.hover = null;
    this.drag = null;
    this.pan = null;
    this.wheelAt = 0;
    this.frame = 0;
    this.outlineCache = null;
    this.bars = { x: root.querySelector("#hbar"), y: root.querySelector("#vbar") };
    this.bind();
    new ResizeObserver(() => this.request()).observe(root);
  }

  // -- coordinates -----------------------------------------------------------------------------------------
  local(e) { const r = this.cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  pixelAt(sx, sy) { return [Math.floor((sx - this.ox) / this.zoom), Math.floor((sy - this.oy) / this.zoom)]; }
  size() { return [this.root.clientWidth, this.root.clientHeight]; }
  shownImage() { const d = this.app.doc; return d ? (this.showOriginal ? d.original : d.image) : null; }

  // -- view changes ----------------------------------------------------------------------------------------
  setZoom(z, sx, sy) {
    z = Math.max(ZOOMS[0], Math.min(ZOOMS.at(-1), z));
    if (sx === undefined) { const [w, h] = this.size(); sx = w / 2; sy = h / 2; }
    const px = (sx - this.ox) / this.zoom, py = (sy - this.oy) / this.zoom;
    this.zoom = z;
    this.ox = Math.round(sx - px * z); this.oy = Math.round(sy - py * z);
    this.request();
    this.app.updateStatus();
  }

  stepZoom(step, sx, sy) {
    let i = 0;
    ZOOMS.forEach((q, k) => { if (Math.abs(q - this.zoom) < Math.abs(ZOOMS[i] - this.zoom)) i = k; });
    this.setZoom(ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + step))], sx, sy);
  }

  fit() {
    const img = this.shownImage();
    if (!img) return;
    const [w, h] = this.size(), cw = Math.max(50, w), ch = Math.max(50, h);
    const fits = ZOOMS.filter((q) => img.width * q <= cw - 24 && img.height * q <= ch - 24);
    this.zoom = fits.length ? fits.at(-1) : 1;
    this.ox = Math.floor((cw - img.width * this.zoom) / 2);
    this.oy = Math.floor((ch - img.height * this.zoom) / 2);
    this.request();
    this.app.updateStatus();
  }

  /** The image changed: everywhere (no box), or only inside box [x0, y0, x1, y1] (exclusive ends). */
  invalidate(box = null) {
    if (!box || this.dirty === "all") this.dirty = "all";
    else if (!this.dirty) this.dirty = box.slice();
    else {
      const d = this.dirty;
      this.dirty = [Math.min(d[0], box[0]), Math.min(d[1], box[1]), Math.max(d[2], box[2]), Math.max(d[3], box[3])];
    }
    this.request();
  }

  request() {
    if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
  }

  // -- drawing ---------------------------------------------------------------------------------------------
  /** The 1:1 composited images to draw, [canvas view, preview]: kept up to date in `off` and `offPrev`, or made
   * once for a drag-move preview. The preview sits on a solid background (the canvas colour, or the solid
   * background when that is on), as the desktop app draws it; the canvas view on the checkerboard or solid. */
  source(img) {
    const prevBg = this.bg ?? CANVAS_BG;
    if (!this.offKey || this.offKey[0] !== img || this.offKey[1] !== this.bg) this.dirty = "all";
    if (this.dirty) {
      const box = this.dirty === "all" ? null : this.dirty;
      this.paint(this.off, img, box, this.bg);
      this.paint(this.offPrev, img, box, prevBg);
    }
    this.offKey = [img, this.bg];
    this.dirty = null;
    const [dx, dy] = this.dragOffset();
    if (!dx && !dy) return [this.off, this.offPrev];
    // a drag-move in progress: the pixels follow the mouse. Only the squares the selection leaves and lands on
    // change, so those are composited from what the move would do (on a copy) over the image already drawn.
    const sel = this.app.doc.selection.points, d = this.drag;
    if (d.cache?.dx === dx && d.cache?.dy === dy) return d.cache.out;
    const w = img.width;
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (const p of sel) { const x = p % w, y = (p - x) / w; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const box = [Math.max(0, Math.min(x0, x0 + dx)), Math.max(0, Math.min(y0, y0 + dy)),
      Math.min(img.width, Math.max(x1, x1 + dx) + 1), Math.min(img.height, Math.max(y1, y1 + dy) + 1)];
    const copy = img.copy();
    transform.shift(copy, sel, dx, dy, d.keep);
    const out = [[this.off, this.bg], [this.offPrev, prevBg]].map(([base, bg]) => {
      const c = document.createElement("canvas");
      c.width = base.width; c.height = base.height;
      c.getContext("2d").drawImage(base, 0, 0);
      return this.paint(c, copy, box, bg);
    });
    d.cache = { dx, dy, out };
    return out;
  }

  paint(canvas, img, box, bg) {
    const ctx = canvas.getContext("2d");
    if (!box) {
      if (canvas.width !== img.width || canvas.height !== img.height) { canvas.width = img.width; canvas.height = img.height; }
      box = [0, 0, img.width, img.height];
    }
    const [x0, y0] = box, x1 = Math.min(box[2], img.width), y1 = Math.min(box[3], img.height);
    if (x1 <= x0 || y1 <= y0) return canvas;
    const data = composite(img, [x0, y0, x1, y1], bg);
    ctx.putImageData(new ImageData(data, x1 - x0, y1 - y0), x0, y0);
    return canvas;
  }

  draw() {
    const dpr = window.devicePixelRatio || 1, [cw, ch] = this.size();
    const W = Math.round(cw * dpr), H = Math.round(ch * dpr);
    if (this.cv.width !== W || this.cv.height !== H) { this.cv.width = W; this.cv.height = H; }
    const g = this.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = C.bg;
    g.fillRect(0, 0, W, H);
    const img = this.shownImage(), doc = this.app.doc;
    if (!img) { this.syncBars(); this.app.panel.drawPreview(null); return; }
    const z = this.zoom, Z = z * dpr, OX = Math.round(this.ox * dpr), OY = Math.round(this.oy * dpr);
    const x0 = Math.max(0, Math.floor(-this.ox / z)), y0 = Math.max(0, Math.floor(-this.oy / z));
    const x1 = Math.min(img.width, Math.ceil((cw - this.ox) / z)), y1 = Math.min(img.height, Math.ceil((ch - this.oy) / z));
    const [src, prevSrc] = this.source(img);
    const X = (x) => OX + Math.round(x * Z), Y = (y) => OY + Math.round(y * Z);
    if (x1 > x0 && y1 > y0) {
      g.imageSmoothingEnabled = false;
      g.drawImage(src, x0, y0, x1 - x0, y1 - y0, X(x0), Y(y0), X(x1) - X(x0), Y(y1) - Y(y0));
    }
    const lw = Math.max(1, Math.round(dpr));
    if (this.showGrid && z >= 4 && x1 > x0 && y1 > y0) {
      for (const five of [false, true]) {
        g.strokeStyle = five ? C.grid5 : C.grid; g.lineWidth = lw;
        g.beginPath();
        for (let x = x0; x <= x1; x++) if ((x % 5 === 0) === five) { g.moveTo(X(x) + lw / 2, Y(y0)); g.lineTo(X(x) + lw / 2, Y(y1)); }
        for (let y = y0; y <= y1; y++) if ((y % 5 === 0) === five) { g.moveTo(X(x0), Y(y) + lw / 2); g.lineTo(X(x1), Y(y) + lw / 2); }
        g.stroke();
      }
    } else {
      g.strokeStyle = C.line; g.lineWidth = lw;
      g.strokeRect(OX - lw / 2, OY - lw / 2, img.width * Z + lw, img.height * Z + lw);
    }
    if (this.showMarks && !this.showOriginal && z >= 6) {
      const a = doc.image.data, b = doc.original.data, w = img.width, t = Math.max(3, Math.floor(z / 4)) * dpr;
      g.fillStyle = C.mark;
      g.beginPath();
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * w + x) * 4;
          if ((a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) && (a[i + 3] || b[i + 3])) {
            const sx = X(x) + dpr, sy = Y(y) + dpr;
            g.moveTo(sx, sy); g.lineTo(sx + t, sy); g.lineTo(sx, sy + t); g.closePath();
          }
        }
      }
      g.fill();
    }
    if (doc.selection.size) {
      const [mx, my] = this.dragOffset(), sel = doc.selection.points, w = doc.image.width;
      const c = this.outlineCache;
      const segs = c && c.ref === sel && c.size === sel.size && c.dx === mx && c.dy === my && c.w === w ? c.segs
        : outline(sel, w, mx, my);
      this.outlineCache = { ref: sel, size: sel.size, dx: mx, dy: my, w, segs };
      for (const [colour, width] of [["#000000", 3 * lw], [C.select, lw]]) {
        g.strokeStyle = colour; g.lineWidth = width;
        g.beginPath();
        for (const [a, b, c2, d] of segs) { g.moveTo(X(a), Y(b)); g.lineTo(X(c2), Y(d)); }
        g.stroke();
      }
    }
    if (this.hover && img.inside(this.hover[0], this.hover[1]) && z >= 4 && !this.pan) {
      g.strokeStyle = C.hover; g.lineWidth = lw;
      g.strokeRect(X(this.hover[0]) + lw / 2, Y(this.hover[1]) + lw / 2, Z - lw, Z - lw);
    }
    if (this.drag?.kind === "rect" && this.drag.moved) {
      const [sx, sy] = this.drag.start, [cx, cy] = this.drag.cur;
      g.strokeStyle = C.select; g.lineWidth = 2 * lw; g.setLineDash([4 * dpr, 3 * dpr]);
      g.strokeRect(X(Math.min(sx, cx)), Y(Math.min(sy, cy)), (Math.abs(cx - sx) + 1) * Z, (Math.abs(cy - sy) + 1) * Z);
      g.setLineDash([]);
    }
    this.syncBars();
    this.app.panel.drawPreview(prevSrc);
  }

  // -- scroll bars (only while the zoomed image is bigger than its area) -------------------------------------
  extent(axis) {
    const img = this.shownImage(), [cw, ch] = this.size();
    const size = (img ? (axis === "x" ? img.width : img.height) : 0) * this.zoom;
    return [size + 2 * SCROLL_MARGIN, SCROLL_MARGIN - (axis === "x" ? this.ox : this.oy), axis === "x" ? cw : ch];
  }

  syncBars() {
    for (const axis of ["x", "y"]) {
      const bar = this.bars[axis], [size, at, view] = this.extent(axis);
      const show = this.shownImage() && size - 2 * SCROLL_MARGIN > view;
      bar.hidden = !show;
      if (!show) continue;
      const track = axis === "x" ? bar.clientWidth : bar.clientHeight;
      const len = Math.max(20, (view / size) * track), pos = Math.max(0, Math.min(track - len, (at / size) * track));
      const th = bar.firstElementChild;
      if (axis === "x") { th.style.left = pos + "px"; th.style.width = len + "px"; }
      else { th.style.top = pos + "px"; th.style.height = len + "px"; }
    }
  }

  // -- input -----------------------------------------------------------------------------------------------
  bind() {
    const cv = this.cv;
    cv.addEventListener("pointerdown", (e) => this.down(e));
    cv.addEventListener("pointermove", (e) => this.move(e));
    cv.addEventListener("pointerup", (e) => this.up(e));
    cv.addEventListener("pointercancel", (e) => this.up(e));
    cv.addEventListener("pointerleave", () => { this.hover = null; this.request(); this.app.updateStatus(); });
    cv.addEventListener("contextmenu", (e) => e.preventDefault());
    cv.addEventListener("wheel", (e) => this.wheel(e), { passive: false });
    for (const axis of ["x", "y"]) {
      const bar = this.bars[axis], th = bar.firstElementChild;
      th.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        th.setPointerCapture(e.pointerId);
        const start = axis === "x" ? e.clientX : e.clientY, o0 = axis === "x" ? this.ox : this.oy;
        const moveBar = (ev) => {
          const [size, , ] = this.extent(axis), track = axis === "x" ? bar.clientWidth : bar.clientHeight;
          const d = ((axis === "x" ? ev.clientX : ev.clientY) - start) * (size / track);
          if (axis === "x") this.ox = Math.round(o0 - d); else this.oy = Math.round(o0 - d);
          this.request();
        };
        const end = () => { th.removeEventListener("pointermove", moveBar); th.removeEventListener("pointerup", end); };
        th.addEventListener("pointermove", moveBar);
        th.addEventListener("pointerup", end);
      });
    }
  }

  mods(e) { return [e.shiftKey, this.app.mac ? e.metaKey : e.ctrlKey, e.altKey]; }

  down(e) {
    const app = this.app, doc = app.doc;
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    this.cv.setPointerCapture(e.pointerId);
    if (e.button === 1 || (e.button === 0 && app.spaceDown)) { e.preventDefault(); return this.panStart(e); }
    if (!doc) return;
    const [sx, sy] = this.local(e), p = this.pixelAt(sx, sy), img = doc.image;
    if (e.button === 2 || (app.mac && e.ctrlKey && e.button === 0)) { app.pickColour(p); return; } // Ctrl+click: right-click on a Mac
    if (e.button !== 0) return;
    const [shift, primary, alt] = this.mods(e), tool = app.tool;
    if (tool === "pencil" || tool === "eraser") {
      if (alt && tool === "pencil") return app.pickColour(p);
      const colour = tool === "pencil" ? app.colour : [0, 0, 0, 0];
      doc.beginStroke(colour, shift && doc.lastPaint !== null); // Shift-click: a straight line from the last stroke
      this.drag = { kind: "stroke" };
      this.strokeTo(p, img);
    } else if (tool === "fill") {
      if (doc.bucket(p, app.colour, alt)) app.edited("Filled" + (alt ? " that colour everywhere" : ""));
    } else if (tool === "picker") {
      app.pickColour(p);
      app.restoreTool();
    } else if (tool === "magic") {
      if (!img.inside(p[0], p[1])) return;
      const pts = alt ? selection.colourEverywhere(img, p) : selection.flood(img, p);
      this.combine(pts, shift, primary, p);
    } else if (img.inside(p[0], p[1]) && doc.selection.has(p[1] * img.width + p[0]) && !(shift || primary)) {
      // Select tool inside the selection: drag moves the pixels (Alt duplicates); a plain click still selects
      this.drag = { kind: "shift", start: p, dx: 0, dy: 0, keep: alt };
    } else {
      this.drag = { kind: "rect", start: p, cur: p, moved: false, shift, primary };
    }
  }

  strokeTo(p, img) {
    const changed = this.app.doc.strokeTo(p);
    if (!changed.length) return;
    const w = img.width;
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (const q of changed) { const x = q % w, y = (q - x) / w; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    this.invalidate([x0, y0, x1 + 1, y1 + 1]);
  }

  combine(pts, shift, primary, anchor = null) {
    const sel = this.app.doc.selection;
    if (shift) sel.add(pts);
    else if (primary) {
      if ([...pts].every((p) => sel.has(p))) sel.subtract(pts); else sel.add(pts);
    } else sel.replace(pts, anchor);
    this.request();
    this.app.selectionChanged();
  }

  move(e) {
    if (this.pan) return this.panMove(e);
    const [sx, sy] = this.local(e), p = this.pixelAt(sx, sy), doc = this.app.doc;
    if (!this.hover || p[0] !== this.hover[0] || p[1] !== this.hover[1]) {
      this.hover = p;
      this.request();
      this.app.updateStatus();
    }
    const img = doc?.image;
    this.root.classList.toggle("over-sel", Boolean(img && this.app.tool === "select" && img.inside(p[0], p[1])
      && doc.selection.has(p[1] * img.width + p[0])));
    const d = this.drag;
    if (!d) return;
    if (d.kind === "stroke") {
      // every coalesced point, so a fast stroke doesn't skip pixels (they also join with lines)
      const events = e.getCoalescedEvents?.() ?? [];
      for (const ev of events.length ? events : [e]) {
        const [x, y] = this.local(ev);
        this.strokeTo(this.pixelAt(x, y), img);
      }
    } else if (d.kind === "shift") {
      const dx = p[0] - d.start[0], dy = p[1] - d.start[1];
      if (dx !== d.dx || dy !== d.dy) { d.dx = dx; d.dy = dy; this.request(); }
    } else if (d.kind === "rect") {
      if (p[0] !== d.start[0] || p[1] !== d.start[1]) d.moved = true;
      d.cur = p;
      this.request();
    }
  }

  up(e) {
    if (this.pan && !this.drag) return this.panEnd(e);
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    const app = this.app, doc = app.doc, img = doc.image, w = img.width;
    if (d.kind === "stroke") {
      doc.endStroke();
      app.edited();
    } else if (d.kind === "shift") {
      if (d.dx === 0 && d.dy === 0) { // no drag: an ordinary click selects that one pixel
        doc.selection.click(d.start, w);
        this.request();
        app.selectionChanged();
      } else {
        doc.shiftSelection(d.dx, d.dy, d.keep);
        const sgn = (n) => (n >= 0 ? "+" : "") + n;
        app.edited(`${d.keep ? "Duplicated" : "Moved"} ${doc.selection.size} px by ${sgn(d.dx)}, ${sgn(d.dy)}`);
      }
    } else if (d.kind === "rect") {
      const sel = doc.selection;
      if (!d.moved) {
        const p = d.start;
        if (!img.inside(p[0], p[1])) { if (!(d.shift || d.primary)) sel.clear(); }
        else if (d.shift) sel.shiftClick(p, w, img.height);
        else if (d.primary) sel.toggle(p, w);
        else sel.click(p, w);
        this.request();
        app.selectionChanged();
      } else {
        const pts = selection.rect(d.start, d.cur, w, img.height);
        if (d.primary) { sel.subtract(pts); this.request(); app.selectionChanged(); }
        else this.combine(pts, d.shift, false, d.start);
      }
    }
    this.request();
  }

  dragOffset() { const d = this.drag; return d && d.kind === "shift" ? [d.dx, d.dy] : [0, 0]; }

  panStart(e) {
    this.pan = [e.clientX, e.clientY, this.ox, this.oy];
    this.root.classList.add("panning");
  }

  panMove(e) {
    const [x, y, ox, oy] = this.pan;
    this.ox = ox + e.clientX - x; this.oy = oy + e.clientY - y;
    this.request();
  }

  panEnd() { this.pan = null; this.root.classList.remove("panning"); }

  /** Wheel: a mouse wheel notch zooms one step about the cursor, as on the desktop. A trackpad pans with two
   * fingers; a pinch (which browsers send as Ctrl+wheel) and Ctrl+wheel zoom. Shift+wheel pans across. */
  wheel(e) {
    e.preventDefault();
    const [sx, sy] = this.local(e), unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    const dx = e.deltaX * unit, dy = e.deltaY * unit;
    const zoom = () => {
      const now = performance.now();
      if (dy === 0 || now - this.wheelAt < 70) return; // one step per notch; a burst of small deltas is one step
      this.wheelAt = now;
      this.stepZoom(dy < 0 ? 1 : -1, sx, sy);
    };
    if (e.ctrlKey) return zoom();
    if (e.shiftKey) { this.ox -= dy || dx; return this.request(); }
    // a mouse notch: line mode (Firefox), or whole multiples of 120 in the legacy wheelDelta (Chrome, Safari)
    const wd = e.wheelDeltaY;
    if (e.deltaMode !== 0 || (dx === 0 && wd && wd % 120 === 0)) return zoom();
    this.ox -= dx; this.oy -= dy;
    this.request();
  }
}
