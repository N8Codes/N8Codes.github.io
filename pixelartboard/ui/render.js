// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 N. W. Heard
// Port of pixelartboard/render.py (display only: what is drawn never feeds the document). Pure, no DOM.

export const CHECKER = [[0x3a, 0x3d, 0x42], [0x4a, 0x4e, 0x54]];
export const CANVAS_BG = [0x17, 0x18, 0x1a];

/** Opaque RGBA (for ImageData) of img's box [x0, y0, x1, y1], blended over `bg` ([r, g, b]) or, when bg is null, a
 * checker of one square per sprite pixel. Same arithmetic as composite_ppm: (rgb * a + back * (255 - a)) // 255.
 * Pixels with alpha 0 show only the background: their hidden colour is never drawn. */
export function composite(img, box, bg = null, out = null) {
  const [x0, y0, x1, y1] = box, w = x1 - x0, h = y1 - y0, d = img.data, iw = img.width;
  const o = out ?? new Uint8ClampedArray(w * h * 4);
  let k = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++, k += 4) {
      const i = (y * iw + x) * 4, a = d[i + 3];
      const back = bg ?? CHECKER[(x + y) & 1];
      if (a === 255) { o[k] = d[i]; o[k + 1] = d[i + 1]; o[k + 2] = d[i + 2]; }
      else if (a === 0) { o[k] = back[0]; o[k + 1] = back[1]; o[k + 2] = back[2]; }
      else for (let c = 0; c < 3; c++) o[k + c] = Math.floor((d[i + c] * a + back[c] * (255 - a)) / 255);
      o[k + 3] = 255;
    }
  }
  return o;
}

/** Boundary of a set of points (y * width + x) as merged segments [x0, y0, x1, y1] in pixel-corner coordinates.
 * dx, dy shift every point (a drag-move in progress). */
export function outline(points, width, dx = 0, dy = 0) {
  const pts = new Set(), has = (x, y) => pts.has(`${x},${y}`);
  const xy = [...points].map((p) => [p % width + dx, Math.floor(p / width) + dy]);
  for (const [x, y] of xy) pts.add(`${x},${y}`);
  const horiz = new Map(), vert = new Map(), push = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
  for (const [x, y] of xy) {
    if (!has(x, y - 1)) push(horiz, y, x);
    if (!has(x, y + 1)) push(horiz, y + 1, x);
    if (!has(x - 1, y)) push(vert, x, y);
    if (!has(x + 1, y)) push(vert, x + 1, y);
  }
  const segs = [];
  for (const [y, xs] of horiz) for (const [a, b] of runs(xs)) segs.push([a, y, b + 1, y]);
  for (const [x, ys] of vert) for (const [a, b] of runs(ys)) segs.push([x, a, x, b + 1]);
  return segs;
}

function* runs(vals) {
  const v = [...new Set(vals)].sort((a, b) => a - b);
  let start = v[0], prev = v[0];
  for (const n of v.slice(1)) {
    if (n !== prev + 1) { yield [start, prev]; start = n; }
    prev = n;
  }
  yield [start, prev];
}
