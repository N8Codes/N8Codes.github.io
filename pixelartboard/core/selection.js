// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 N. W. Heard
// Port of pixelartboard/selection.py (the lasso is left out). A selection is a Set of points (y * width + x)
// plus the anchor [x, y] for Shift-click ranges; the anchor may lie off the image after a move, as in Python.

import { same } from "./image.js";

/** Every pixel in the rectangle with corners a and b ([x, y], inclusive), clipped to the image. */
export function rect(a, b, width, height) {
  const x0 = Math.max(Math.min(a[0], b[0]), 0), x1 = Math.min(Math.max(a[0], b[0]), width - 1);
  const y0 = Math.max(Math.min(a[1], b[1]), 0), y1 = Math.min(Math.max(a[1], b[1]), height - 1);
  const out = new Set();
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.add(y * width + x);
  return out;
}

/** Connected pixels (4-neighbour) of exactly the start pixel's colour. start is [x, y]. */
export function flood(img, start) {
  const [sx, sy] = start, w = img.width, h = img.height;
  if (!img.inside(sx, sy)) return new Set();
  const target = img.get(sy * w + sx), seen = new Set([sy * w + sx]), stack = [sy * w + sx];
  while (stack.length) {
    const p = stack.pop(), x = p % w, y = (p - x) / w;
    for (const [qx, qy] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      const q = qy * w + qx;
      if (qx >= 0 && qx < w && qy >= 0 && qy < h && !seen.has(q) && same(img.get(q), target)) {
        seen.add(q);
        stack.push(q);
      }
    }
  }
  return seen;
}

export function ofColour(img, colour) {
  const out = new Set(), n = img.width * img.height;
  for (let p = 0; p < n; p++) if (same(img.get(p), colour)) out.add(p);
  return out;
}

export function colourEverywhere(img, start) {
  if (!img.inside(start[0], start[1])) return new Set();
  return ofColour(img, img.get(start[1] * img.width + start[0]));
}

/** Bresenham line from a to b ([x, y]) inclusive, as [x, y] pairs (pencil drags fill the gaps between events). */
export function line(a, b) {
  let [x0, y0] = a;
  const [x1, y1] = b;
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  const pts = [];
  for (;;) {
    pts.push([x0, y0]);
    if (x0 === x1 && y0 === y1) return pts;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}

export class Selection {
  constructor() {
    this.points = new Set();
    this.anchor = null;
  }

  get size() { return this.points.size; }
  has(p) { return this.points.has(p); }
  snapshot() { return [new Set(this.points), this.anchor]; }
  restore(snap) { this.points = new Set(snap[0]); this.anchor = snap[1]; }

  /** p is [x, y]; width is needed to make the point key. */
  click(p, width) { this.points = new Set([p[1] * width + p[0]]); this.anchor = p; }

  /** Range: the rectangle from the anchor to p is added (no anchor yet: acts as a click). */
  shiftClick(p, width, height) {
    if (this.anchor === null) return this.click(p, width);
    for (const q of rect(this.anchor, p, width, height)) this.points.add(q);
  }

  toggle(p, width) {
    const k = p[1] * width + p[0];
    if (this.points.has(k)) this.points.delete(k); else this.points.add(k);
    this.anchor = p;
  }

  replace(pts, anchor = null) { this.points = new Set(pts); this.anchor = anchor; }
  add(pts) { for (const p of pts) this.points.add(p); }
  subtract(pts) { for (const p of pts) this.points.delete(p); }
  clear() { this.points = new Set(); this.anchor = null; }
}
