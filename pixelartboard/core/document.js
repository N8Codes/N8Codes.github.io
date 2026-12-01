// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 N. W. Heard
// Port of pixelartboard/document.py (canvas resize and replace colour are left out). One open image: pixels, the
// original, selection, unlimited undo/redo and the edit log. Every change is an Entry on the undo stack.
// Every edit first finishes a pencil or eraser stroke still open (Python's @_ends_stroke): otherwise the edit goes
// on the stack before the stroke that came before it, and undoing both restores the wrong pixels.

import { CLEAR, Image, cmpColour } from "./image.js";
import * as ops from "./ops.js";
import * as transform from "./transform.js";
import { Selection, line } from "./selection.js";

let nextId = 1;
const pack = (c) => ((c[0] << 24) | (c[1] << 16) | (c[2] << 8) | c[3]) >>> 0;
const unpack = (k) => [k >>> 24, (k >>> 16) & 255, (k >>> 8) & 255, k & 255];

export class Document {
  constructor(image, name = "", sourceFormat = "8-bit RGBA") {
    this.image = image;
    this.original = image.copy();
    this.name = name;
    this.sourceFormat = sourceFormat;
    this.selection = new Selection();
    this.undoStack = [];
    this.redoStack = [];
    this.savedId = 0;
    this.stroke = null;
    this.lastPaint = null; // where the last pencil/eraser stroke ended (Shift-click draws a line)
    this.counts = new Map();
    this.version = 0; // goes up on every pixel change
    this.netCache = null;
    this.changed = null; // the diff of the last change (push, undo or redo), so the page redraws only that part
    this.recount();
  }

  /** A canvas filled with `fill` (transparent by default). */
  static blank(width, height, fill = CLEAR, name = "") {
    if (!(Number.isInteger(width) && Number.isInteger(height) && width >= 1 && width <= 4096 && height >= 1
        && height <= 4096)) throw new RangeError("size must be 1 to 4096 pixels on each side");
    const data = new Uint8Array(width * height * 4), c = fill[3] === 0 ? CLEAR : fill;
    for (let i = 0; i < data.length; i += 4) data.set(c, i);
    return new Document(new Image(width, height, data), name);
  }

  get dirty() { return (this.undoStack.length ? this.undoStack.at(-1).id : 0) !== this.savedId; }
  markSaved() { this.savedId = this.undoStack.length ? this.undoStack.at(-1).id : 0; }

  /** The edit log: every op in order, superseded colour changes dropped. */
  records() { return ops.compact(this.undoStack.flatMap((e) => e.records)); }

  /** Every pixel that differs from the original: Map<point, colour>. Cached until the next change. */
  net() {
    if (!this.netCache || this.netCache[0] !== this.version) this.netCache = [this.version, this.image.diffFrom(this.original)];
    return new Map(this.netCache[1]);
  }

  // -- palette counts, kept current by every change instead of rescanning the image --------------------------
  recount() {
    this.version++;
    this.counts = new Map(this.image.colourCounts().map(([c, n]) => [pack(c), n]));
  }

  count(diff, forward = true) {
    this.version++;
    const cnt = this.counts;
    for (const [before, after] of diff.values()) {
      const [o, n] = forward ? [before, after] : [after, before];
      if (o[3]) {
        const k = pack(o), v = (cnt.get(k) || 0) - 1;
        if (v <= 0) cnt.delete(k); else cnt.set(k, v);
      }
      if (n[3]) { const k = pack(n); cnt.set(k, (cnt.get(k) || 0) + 1); }
    }
  }

  /** Visible colours, most used first (ties by colour): [[rgba, count], ...]. */
  colourCounts() {
    return [...this.counts].map(([k, n]) => [unpack(k), n]).sort((a, b) => b[1] - a[1] || cmpColour(a[0], b[0]));
  }

  // -- history ---------------------------------------------------------------------------------------------
  push(label, diff, records, selBefore, counted = false) {
    if (!diff.size) return false;
    if (!counted) this.count(diff);
    this.changed = diff;
    this.undoStack.push({ id: nextId++, label, diff, records, selBefore, selAfter: this.selection.snapshot() });
    this.redoStack.length = 0;
    return true;
  }

  undo() {
    this.endStroke();
    const e = this.undoStack.pop();
    if (!e) return null;
    ops.apply(this.image, e.diff, false);
    this.count(e.diff, false);
    this.changed = e.diff;
    this.selection.restore(e.selBefore);
    this.redoStack.push(e);
    return e;
  }

  redo() {
    this.endStroke();
    const e = this.redoStack.pop();
    if (!e) return null;
    ops.apply(this.image, e.diff, true);
    this.count(e.diff);
    this.changed = e.diff;
    this.selection.restore(e.selAfter);
    this.undoStack.push(e);
    return e;
  }

  // -- edits on the selection ------------------------------------------------------------------------------
  fillSelection(colour) {
    this.endStroke();
    const snap = this.selection.snapshot();
    const [diff, recs] = ops.paint(this.image, this.selection.points, colour);
    return this.push(colour[3] === 0 ? "remove" : "colour", diff, recs, snap);
  }

  removeSelection() { return this.fillSelection(CLEAR); }

  fillPoints(pts, colour, label = "colour") {
    this.endStroke();
    const snap = this.selection.snapshot();
    const [diff, recs] = ops.paint(this.image, pts, colour);
    return this.push(label, diff, recs, snap);
  }

  moveSelection(direction, leaveEmpty = false) {
    this.endStroke();
    if (!this.selection.size) return false;
    const snap = this.selection.snapshot();
    const [diff, recs, moved] = ops.move(this.image, this.selection.points, direction, leaveEmpty ? "empty" : null);
    let anchor = this.selection.anchor;
    if (anchor !== null) { const [dx, dy] = ops.DIRS[direction]; anchor = [anchor[0] + dx, anchor[1] + dy]; }
    this.selection.replace(moved, anchor);
    // nothing changed on screen (moving a flat colour into itself): the selection still moves
    return this.push("move " + direction, diff, recs, snap);
  }

  /** All or nothing: the records are replayed on a copy, so one that fails leaves the image untouched. */
  applyRecords(records, label = "import") {
    this.endStroke();
    const snap = this.selection.snapshot();
    const diff = ops.replay(this.image.copy(), records);
    ops.apply(this.image, diff);
    return this.push(label, diff, [...records], snap);
  }

  transformed(label, [diff, recs, sel]) {
    const snap = this.selection.snapshot();
    this.selection.replace(sel);
    return this.push(label, diff, recs, snap);
  }

  copySelection() { return transform.copy(this.image, this.selection.points); }

  cutSelection() {
    this.endStroke();
    const clip = this.copySelection();
    if (clip) this.removeSelection();
    return clip;
  }

  /** Paste and select what was pasted (even if it changed nothing, so it can be moved straight away). */
  paste(clip, at = null) {
    this.endStroke();
    const snap = this.selection.snapshot();
    const [diff, recs, sel] = transform.paste(this.image, clip, at);
    this.selection.replace(sel);
    return this.push("paste", diff, recs, snap);
  }

  shiftSelection(dx, dy, keep = false) {
    this.endStroke();
    if (!this.selection.size || (dx === 0 && dy === 0)) return false;
    const snap = this.selection.snapshot();
    const [diff, recs, sel] = transform.shift(this.image, this.selection.points, dx, dy, keep);
    this.selection.replace(sel);
    return this.push(keep ? "duplicate" : "move", diff, recs, snap);
  }

  flip(horizontal) {
    this.endStroke();
    const snap = this.selection.snapshot();
    const [diff, recs, sel] = transform.flip(this.image, this.selection.points, horizontal);
    this.selection.replace(sel);
    return this.push("flip " + (horizontal ? "horizontal" : "vertical"), diff, recs, snap);
  }

  bucket(p, colour, everywhere = false) {
    this.endStroke();
    const snap = this.selection.snapshot();
    const [diff, recs] = transform.bucket(this.image, p, colour, everywhere);
    return this.push("fill", diff, recs, snap);
  }

  // -- pencil / eraser strokes: one undo step per drag -------------------------------------------------------
  /** Start a stroke. fromLast: continue from where the previous stroke ended (Shift-click draws a line). */
  beginStroke(colour, fromLast = false) {
    this.endStroke();
    this.stroke = { colour, diff: new Map(), records: [], snap: this.selection.snapshot(),
      last: fromLast ? this.lastPaint : null };
  }

  /** Paint from the last stroke point to p ([x, y]). Points off the image are not painted. Returns the points
   * that changed. */
  strokeTo(p) {
    const s = this.stroke;
    if (!s) return [];
    const pts = s.last ? line(s.last, p) : [p];
    s.last = p;
    const img = this.image, onImage = pts.filter(([x, y]) => img.inside(x, y));
    if (onImage.length) this.lastPaint = onImage.at(-1); // a Shift-click line starts from the image, never outside it
    const [diff, recs] = ops.paint(img, onImage.map(([x, y]) => y * img.width + x), s.colour);
    this.count(diff);
    s.diff = ops.merge(s.diff, diff);
    s.records.push(...recs);
    return [...diff.keys()];
  }

  endStroke() {
    const s = this.stroke;
    this.stroke = null;
    if (!s) return false;
    return this.push(s.colour[3] === 0 ? "erase" : "pencil", s.diff, ops.compact(s.records), s.snap, true);
  }
}
