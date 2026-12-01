// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 N. W. Heard
// Port of pixelartboard/transform.py (canvas size is left out). Whole-selection edits: copy/paste, drag-move,
// flip, bucket fill. Each applies itself and returns [diff, records, new selection]; its log records are plain
// per-pixel "set" lines, so every export format replays it exactly.

import { CLEAR, same } from "./image.js";
import { colourEverywhere, flood } from "./selection.js";

/** Copied pixels, remembered with the position they came from, so a paste in another image lands in the same
 * place. pixels: [[dx, dy, rgba], ...] offsets from origin [x, y]. */
export class Clip {
  constructor(pixels, origin) { this.pixels = pixels; this.origin = origin; }
  get size() { return this.pixels.length; }
}

/** after: [[x, y, rgba], ...]; points off the image are skipped. */
function write(img, after) {
  const diff = new Map(), w = img.width;
  for (const [x, y, c] of after) {
    if (!img.inside(x, y)) continue;
    const p = y * w + x, before = img.get(p);
    if (!same(before, c)) { diff.set(p, [before, c]); img.set(p, c); }
  }
  return diff;
}

export function setRecords(diff, width) {
  return [...diff].sort((a, b) => a[0] - b[0]).map(([p, [, a]]) => {
    const x = p % width;
    return { op: "set", x, y: (p - x) / width, rgba: a };
  });
}

function bbox(xy) {
  if (!xy.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of xy) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0, y0, x1, y1];
}

const toXY = (pts, w) => [...new Set(pts)].map((p) => [p % w, Math.floor(p / w)]);

/** The selected pixels, transparent ones included (a paste reproduces the holes too). */
export function copy(img, pts) {
  const xy = toXY(pts, img.width), box = bbox(xy);
  if (box === null) return null;
  const [ox, oy] = box;
  return new Clip(xy.map(([x, y]) => [x - ox, y - oy, img.get(y * img.width + x)]), [ox, oy]);
}

/** Last-wins keyed list, as a Python dict built by assignment: later writes to the same square replace earlier. */
function keyed() {
  const m = new Map();
  return { put: (x, y, c) => m.set(`${x},${y}`, [x, y, c]), list: () => [...m.values()] };
}

/** Write the clip with its top-left at `at` (default: where it was copied from). Clipped to the image. */
export function paste(img, clip, at = null) {
  const [ox, oy] = at ?? clip.origin, w = img.width;
  const placed = clip.pixels.map(([dx, dy, c]) => [ox + dx, oy + dy, c]);
  const diff = write(img, placed);
  return [diff, setRecords(diff, w), new Set(placed.filter(([x, y]) => img.inside(x, y)).map(([x, y]) => y * w + x))];
}

/** Drag-move the selected pixels by (dx, dy). The squares left behind become transparent, or stay as they were
 * with keep (a duplicate). Pixels moved off the image are dropped. */
export function shift(img, pts, dx, dy, keep = false) {
  const w = img.width, src = toXY(pts, w).map(([x, y]) => [x, y, img.get(y * w + x)]);
  const after = keyed();
  if (!keep) for (const [x, y] of src) after.put(x, y, CLEAR);
  for (const [x, y, c] of src) after.put(x + dx, y + dy, c);
  const diff = write(img, after.list());
  const sel = new Set();
  for (const [x, y] of src) if (img.inside(x + dx, y + dy)) sel.add((y + dy) * w + x + dx);
  return [diff, setRecords(diff, w), sel];
}

/** Mirror the selected pixels inside their bounding box (an empty selection means the whole image). */
export function flip(img, pts, horizontal) {
  const w = img.width;
  let xy = toXY(pts, w);
  if (!xy.length) for (let y = 0; y < img.height; y++) for (let x = 0; x < w; x++) xy.push([x, y]);
  const [x0, y0, x1, y1] = bbox(xy);
  const mirror = horizontal ? ([x, y]) => [x0 + x1 - x, y] : ([x, y]) => [x, y0 + y1 - y];
  const after = keyed();
  for (const [x, y] of xy) after.put(x, y, CLEAR);
  for (const q of xy) { const [mx, my] = mirror(q); after.put(mx, my, img.get(q[1] * w + q[0])); }
  const diff = write(img, after.list());
  return [diff, setRecords(diff, w), new Set(xy.map((q) => { const [mx, my] = mirror(q); return my * w + mx; }))];
}

/** Fill the connected same-colour region at p ([x, y]), or that colour everywhere. */
export function bucket(img, p, colour, everywhere = false) {
  if (!img.inside(p[0], p[1])) return [new Map(), []];
  const w = img.width, region = everywhere ? colourEverywhere(img, p) : flood(img, p);
  const diff = write(img, [...region].map((q) => [q % w, Math.floor(q / w), colour]));
  return [diff, setRecords(diff, w)];
}
