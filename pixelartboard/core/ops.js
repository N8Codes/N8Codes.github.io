// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 N. W. Heard
// Port of pixelartboard/ops.py. Edit operations. Each returns a Diff (Map<point, [before, after]>) that is
// already applied, plus log records, one per pixel:
//   {op: "set", x: 35, y: 49, rgba: [0, 0, 0, 255]}          "35, 49 to #000000"  (alpha 0: "remove")
//   {op: "move", x: 33, y: 45, dir: "east", fill: null}      "33, 45 move east one"
// fill is null (the square fills from the pixel behind it), "empty", or a colour.

import { CLEAR, same } from "./image.js";

export const DIRS = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };

/** Forward writes each pixel's new colour as the edit did. Backward (undo) puts back the exact bytes that were
 * there, a hidden colour under a fully transparent pixel included. */
export function apply(img, diff, forward = true) {
  if (forward) {
    for (const [p, [, after]] of diff) img.set(p, after);
    return;
  }
  for (const [p, [before]] of diff) img.data.set(before, p * 4);
}

/** first then second as one diff (keeps first's 'before', second's 'after', drops no-ops). */
export function merge(first, second) {
  const out = new Map(first);
  for (const [p, [b, a]] of second) out.set(p, out.has(p) ? [out.get(p)[0], a] : [b, a]);
  for (const [p, [b, a]] of out) if (same(b, a)) out.delete(p);
  return out;
}

/** Set every point (inside the image) to colour (CLEAR removes). Unchanged pixels are skipped. */
export function paint(img, pts, colour) {
  const diff = new Map(), recs = [], w = img.width;
  for (const p of [...new Set(pts)].sort((a, b) => a - b)) {
    const before = img.get(p);
    if (same(before, colour)) continue;
    diff.set(p, [before, colour]);
    img.set(p, colour);
    const x = p % w;
    recs.push({ op: "set", x, y: (p - x) / w, rgba: colour });
  }
  return [diff, recs];
}

/** Move the pixels one square as a group. Vacated squares take the pixel behind (fill null), stay transparent
 * ("empty") or take a given colour. Returns [diff, records, the moved selection]. */
export function move(img, pts, direction, fill = null) {
  const [dx, dy] = DIRS[direction], w = img.width;
  const src = [...new Set(pts)].map((p) => [p % w, Math.floor(p / w)]);
  const old = img.copy();
  const shifted = new Set(src.map(([x, y]) => `${x + dx},${y + dy}`));
  const after = new Map();
  for (const [x, y] of src) if (img.inside(x + dx, y + dy)) after.set((y + dy) * w + x + dx, old.get(y * w + x));
  for (const [x, y] of src) {
    if (shifted.has(`${x},${y}`)) continue;
    if (fill === null) after.set(y * w + x, old.inside(x - dx, y - dy) ? old.get((y - dy) * w + x - dx) : CLEAR);
    else if (typeof fill === "string") after.set(y * w + x, CLEAR);
    else after.set(y * w + x, fill);
  }
  const diff = new Map();
  for (const [p, c] of after) {
    const before = old.get(p);
    if (!same(before, c)) { diff.set(p, [before, c]); img.set(p, c); }
  }
  // leading edge first, so replaying the lines one pixel at a time gives the same result as the group move
  const recs = src.slice().sort((a, b) => -(a[0] * dx + a[1] * dy) + (b[0] * dx + b[1] * dy) || a[1] - b[1] || a[0] - b[0])
    .map(([x, y]) => ({ op: "move", x, y, dir: direction, fill }));
  const moved = new Set();
  for (const [x, y] of src) if (img.inside(x + dx, y + dy)) moved.add((y + dy) * w + x + dx);
  return [diff, recs, moved];
}

/** Apply records in order (the edit log's meaning) and return the net diff. Records off the image do nothing. */
export function replay(img, records) {
  let total = new Map();
  for (const r of records) {
    if (!img.inside(r.x, r.y)) continue;
    const p = r.y * img.width + r.x;
    const d = r.op === "set" ? paint(img, [p], r.rgba)[0] : move(img, [p], r.dir, r.fill ?? null)[0];
    total = merge(total, d);
  }
  return total;
}

/** Drop a 'set' that a later 'set' on the same pixel overrides, when no move lies between them. */
export function compact(records) {
  const out = [];
  let segment = new Map();
  for (const r of records) {
    if (r.op === "move") { segment = new Map(); out.push(r); continue; }
    const k = `${r.x},${r.y}`;
    if (segment.has(k)) out[segment.get(k)] = null;
    segment.set(k, out.length);
    out.push(r);
  }
  return out.filter((r) => r !== null);
}
