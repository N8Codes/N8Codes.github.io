// Random ground for a 3D board: rolling hills, water in the low ground with sand at its shore, grass and dirt on the
// slopes, stone and then snow on the heights. Nothing blocked and no holes: those are the GM's to place.
// Ported from BitBoard's core/keeper/TerrainGenerator.kt.

import { Terrain } from "./terrain.js";
import { MAX_CELLS, MIN_CELLS } from "./limits.js";
import { seeded } from "./random.js";

/** Tallest generated hill, below the block limit so the GM can still raise a peak. */
export const MAX_GENERATED_HEIGHT = 6;
const WATER = 0.22;

/** A [rows] by [cols] landscape from [random] ({nextDouble}). */
export function generate(rows, cols, random = seeded()) {
  if (rows < MIN_CELLS || rows > MAX_CELLS || cols < MIN_CELLS || cols > MAX_CELLS) throw new RangeError(`board ${rows}x${cols} out of range`);
  const n = rows * cols;
  const big = Math.max(rows, cols);
  const shape = normalized(add(noise(rows, cols, big / 3, random), noise(rows, cols, big / 8, random), 0.35));
  const patches = noise(rows, cols, big / 6, random);
  // A board too small to have a low point (every value the same) is all land.
  const sea = shape.every((v) => v === shape[0]) ? -1 : quantile(shape, WATER);
  const heights = new Array(n).fill(0);
  const grounds = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const v = shape[i];
    if (v <= sea) { grounds[i] = "WATER"; continue; }
    // Land rises from one block at the shore, gently at first, steeply near the peaks.
    const t = Math.min(1, Math.max(0, (v - sea) / (1 - sea)));
    heights[i] = 1 + Math.min(MAX_GENERATED_HEIGHT - 1, Math.floor(t ** 1.4 * MAX_GENERATED_HEIGHT));
    grounds[i] = t >= 0.86 ? "SNOW" : t >= 0.62 ? "STONE" : patches[i] > 0.66 ? "DIRT" : "GRASS";
  }
  // Sand where land meets water.
  for (let i = 0; i < n; i++) {
    if (grounds[i] !== "GRASS" && grounds[i] !== "DIRT") continue;
    const r = Math.floor(i / cols), c = i % cols;
    const near = [r > 0 && i - cols, r < rows - 1 && i + cols, c > 0 && i - 1, c < cols - 1 && i + 1];
    if (near.some((j) => j !== false && grounds[j] === "WATER")) grounds[i] = "SAND";
  }
  return Terrain.of(rows, cols, heights, [], grounds);
}

/** Smooth value noise, 0 to 1, with features about [scale] cells apart. */
function noise(rows, cols, scale, random) {
  const s = Math.max(1.5, scale);
  const lr = Math.floor(rows / s) + 2, lc = Math.floor(cols / s) + 2;
  const lattice = Float64Array.from({ length: lr * lc }, () => random.nextDouble());
  const dr = random.nextDouble(), dc = random.nextDouble();
  const at = (r, c) => lattice[Math.min(r, lr - 1) * lc + Math.min(c, lc - 1)];
  const out = new Float64Array(rows * cols);
  for (let i = 0; i < out.length; i++) {
    const y = Math.floor(i / cols) / s + dr, x = (i % cols) / s + dc;
    const y0 = Math.floor(y), x0 = Math.floor(x);
    const fy = smooth(y - y0), fx = smooth(x - x0);
    const top = at(y0, x0) + (at(y0, x0 + 1) - at(y0, x0)) * fx;
    const bottom = at(y0 + 1, x0) + (at(y0 + 1, x0 + 1) - at(y0 + 1, x0)) * fx;
    out[i] = top + (bottom - top) * fy;
  }
  return out;
}

const smooth = (t) => t * t * (3 - 2 * t);
const add = (a, b, w) => a.map((v, i) => v + b[i] * w);
function normalized(v) {
  let lo = Infinity, hi = -Infinity;
  for (const x of v) { if (x < lo) lo = x; if (x > hi) hi = x; }
  const span = hi - lo;
  return span <= 0 ? v.map(() => 0.5) : v.map((x) => (x - lo) / span);
}
function quantile(v, share) {
  const sorted = Float64Array.from(v).sort();
  return sorted[Math.floor((sorted.length - 1) * share)];
}
