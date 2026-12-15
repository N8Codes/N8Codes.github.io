// The ground of a 3D board: a height, a blocked flag, a ground and a hole flag per cell. Immutable by
// convention: every change returns a new terrain and never touches the arrays of the old one.
// Ported from BitBoard's core/keeper/Terrain.kt.

import { GROUNDS, MAX_HEIGHT } from "./limits.js";

const BLOCKED = 1;
const HOLE = 2;

export class Terrain {
  /**
   * [heights] 0..MAX_HEIGHT, [grounds] each ground's index + 1 (0 unpainted), [flags] BLOCKED and HOLE bits,
   * all rows * cols, row by row. Throws on a value out of range or a hole with a height or a block.
   */
  constructor(rows, cols, heights, grounds, flags) {
    const n = rows * cols;
    if (heights.length !== n || grounds.length !== n || flags.length !== n) throw new RangeError("terrain must have rows * cols entries");
    for (let i = 0; i < n; i++) {
      if (heights[i] > MAX_HEIGHT) throw new RangeError(`a height is 0 to ${MAX_HEIGHT}`);
      if (grounds[i] > GROUNDS.length) throw new RangeError("unknown ground");
      if (flags[i] > 2) throw new RangeError("a cell is open, blocked or a hole");
      if (flags[i] === HOLE && heights[i] !== 0) throw new RangeError("a hole has no height and is not blocked");
    }
    this.rows = rows;
    this.cols = cols;
    this.heights = heights;
    this.grounds = grounds;
    this.flags = flags;
    Object.freeze(this);
  }

  static flat(rows, cols) {
    const n = rows * cols;
    return new Terrain(rows, cols, new Uint8Array(n), new Uint8Array(n), new Uint8Array(n));
  }

  /**
   * From plain lists: [heights] numbers, [blocked] and [holes] cell indexes, [grounds] a ground name or null per cell
   * (or null for none painted).
   */
  static of(rows, cols, heights, blocked = [], grounds = null, holes = []) {
    const n = rows * cols;
    const h = Uint8Array.from(heights);
    const g = new Uint8Array(n);
    const f = new Uint8Array(n);
    if (heights.length !== n) throw new RangeError("heights must have rows * cols entries");
    for (const i of blocked) { if (!(i >= 0 && i < n)) throw new RangeError("a blocked cell is off the board"); f[i] = BLOCKED; }
    for (const i of holes) {
      if (!(i >= 0 && i < n)) throw new RangeError("a hole is off the board");
      if (f[i] === BLOCKED || h[i] !== 0) throw new RangeError("a hole has no height and is not blocked");
      f[i] = HOLE;
    }
    if (grounds) {
      if (grounds.length !== n) throw new RangeError("grounds must have rows * cols entries");
      grounds.forEach((name, i) => { g[i] = name == null ? 0 : GROUNDS.indexOf(name) + 1; });
    }
    for (const v of heights) if (!Number.isInteger(v) || v < 0 || v > MAX_HEIGHT) throw new RangeError(`a height is 0 to ${MAX_HEIGHT}`);
    return new Terrain(rows, cols, h, g, f);
  }

  height(i) { return this.heights[i]; }
  isBlocked(i) { return this.flags[i] === BLOCKED; }
  isHole(i) { return this.flags[i] === HOLE; }
  /** Blocked or a hole: nothing may stand on it or walk through it. */
  isClosed(i) { return (this.flags[i] ?? 0) !== 0; }
  /** The ground name [i] is painted, or null. */
  ground(i) { const g = this.grounds[i]; return g === 0 ? null : GROUNDS[g - 1]; }

  get maxHeight() { let m = 0; for (const h of this.heights) if (h > m) m = h; return m; }
  /** No height, nothing blocked and no holes. */
  get isFlat() { return this.heights.every((h) => h === 0) && this.flags.every((f) => f === 0); }
  get isUnpainted() { return this.grounds.every((g) => g === 0); }
  get hasHoles() { return this.flags.some((f) => f === HOLE); }
  /** Flat and unpainted: nothing to save. */
  get isPlain() { return this.isFlat && this.isUnpainted; }

  /** Cell indexes that are blocked, in order. */
  blockedCells() { const out = []; this.flags.forEach((f, i) => { if (f === BLOCKED) out.push(i); }); return out; }
  holeCells() { const out = []; this.flags.forEach((f, i) => { if (f === HOLE) out.push(i); }); return out; }

  /** [i] set to [height] (kept within 0..MAX_HEIGHT) and [blocked], or made a hole when [hole]. */
  with(i, height, blocked, hole = false) {
    this.#check(i);
    const h = this.heights.slice();
    const f = this.flags.slice();
    h[i] = hole ? 0 : Math.min(MAX_HEIGHT, Math.max(0, height | 0));
    f[i] = hole ? HOLE : blocked ? BLOCKED : 0;
    return new Terrain(this.rows, this.cols, h, this.grounds, f);
  }

  /** [i] made of [ground], its height and flags kept. */
  withGround(i, ground) {
    this.#check(i);
    const g = this.grounds.slice();
    g[i] = GROUNDS.indexOf(ground) + 1;
    return new Terrain(this.rows, this.cols, this.heights, g, this.flags);
  }

  /** Every cell made of [ground]. */
  withAllGround(ground) {
    return new Terrain(this.rows, this.cols, this.heights, new Uint8Array(this.rows * this.cols).fill(GROUNDS.indexOf(ground) + 1), this.flags);
  }

  equals(o) {
    return o instanceof Terrain && o.rows === this.rows && o.cols === this.cols &&
      same(o.heights, this.heights) && same(o.grounds, this.grounds) && same(o.flags, this.flags);
  }

  #check(i) {
    if (!(Number.isInteger(i) && i >= 0 && i < this.rows * this.cols)) throw new RangeError(`location ${i} is off the board`);
  }
}

function same(a, b) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
