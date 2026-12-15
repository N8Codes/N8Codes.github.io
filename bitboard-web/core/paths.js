// Movement costs: the tactics engine's path search (Battlefield.paths with SquareGrid.EIGHT_ALTERNATING and HexGrid)
// and Bit Board's speed and climb rules over it. Ported from BitBoard's tactics-engine grid module and core/keeper/Turns.kt.

import { MAX_HEIGHT } from "./limits.js";
import { acting, cellsAt, fit, footprintOf, isSingle, isValid, span, tokenById } from "./board.js";

const SQUARE_STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const SQUARE_DIAGONALS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const HEX_EVEN = [[1, 0], [-1, 0], [0, -1], [-1, -1], [0, 1], [-1, 1]];
const HEX_ODD = [[1, 0], [-1, 0], [1, -1], [0, -1], [1, 1], [0, 1]];

/** The ground as a body of [fp] facing [facing] sees it, by anchor cell: closed where any cell it covers is, as high as the highest. */
export function fieldFor(board, fp, facing) {
  const { rows, cols, terrain } = board;
  const heights = new Int32Array(rows * cols);
  const closed = new Uint8Array(rows * cols);
  if (isSingle(fp)) {
    for (let i = 0; i < rows * cols; i++) { heights[i] = terrain.height(i); closed[i] = terrain.isClosed(i) ? 1 : 0; }
    return { width: cols, depth: rows, heights, closed };
  }
  const s = span(fp, facing);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const i = r * cols + c;
    if (r + s.rows > rows || c + s.cols > cols) { closed[i] = 1; continue; }
    let h = 0;
    for (const cell of cellsAt(board, i, fp, facing)) {
      if (terrain.isClosed(cell)) closed[i] = 1;
      h = Math.max(h, terrain.height(cell));
    }
    heights[i] = h;
  }
  return { width: cols, depth: rows, heights, closed };
}

/**
 * Cheapest cost from [from] to every tile reachable within [maxCost], stepping at most [maxStep] up or down. On square
 * cells diagonals cost 1 then 2 alternately and may not cut a closed or too-high corner. A Map of tile index to cost.
 */
export function paths(field, from, maxCost, maxStep, hex) {
  const { width, depth, heights, closed } = field;
  const n = width * depth;
  const walkable = (x, y) => x >= 0 && x < width && y >= 0 && y < depth && !closed[y * width + x];
  // A node is a tile plus whether an odd number of diagonals led there: that decides what the next diagonal costs.
  const cost = new Int32Array(n * 2).fill(-1);
  const diagonals = new Int32Array(n * 2);
  const buckets = [];
  const push = (node, c) => { while (buckets.length <= c) buckets.push([]); buckets[c].push(node); };
  const start = from * 2;
  cost[start] = 0;
  push(start, 0);
  for (let c = 0; c < buckets.length; c++) {
    const bucket = buckets[c];
    for (let k = 0; k < bucket.length; k++) {
      const node = bucket[k];
      if (cost[node] !== c) continue;
      const tile = node >> 1;
      const x = tile % width, y = (tile - x) / width;
      const h = heights[tile];
      const d = diagonals[node];
      const visit = (nx, ny, diagonal) => {
        if (!walkable(nx, ny) || Math.abs(heights[ny * width + nx] - h) > maxStep) return;
        if (diagonal) {
          if (!walkable(nx, y) || Math.abs(heights[y * width + nx] - h) > maxStep) return;
          if (!walkable(x, ny) || Math.abs(heights[ny * width + x] - h) > maxStep) return;
        }
        const next = c + (diagonal && d % 2 === 1 ? 2 : 1);
        if (next > maxCost) return;
        const nd = diagonal ? d + 1 : d;
        const m = (ny * width + nx) * 2 + (nd % 2);
        if (cost[m] < 0 || next < cost[m]) { cost[m] = next; diagonals[m] = nd; push(m, next); }
      };
      if (hex) {
        for (const [dx, dy] of (y & 1) === 0 ? HEX_EVEN : HEX_ODD) visit(x + dx, y + dy, false);
      } else {
        for (const [dx, dy] of SQUARE_STEPS) visit(x + dx, y + dy, false);
        for (const [dx, dy] of SQUARE_DIAGONALS) visit(x + dx, y + dy, true);
      }
    }
  }
  const out = new Map();
  for (let t = 0; t < n; t++) {
    const a = cost[t * 2], b = cost[t * 2 + 1];
    const best = a < 0 ? b : b < 0 ? a : Math.min(a, b);
    if (best >= 0) out.set(t, best);
  }
  return out;
}

const climbOf = (board, climb) => climb ?? board.climbLimit ?? MAX_HEIGHT;

/**
 * What it costs [id] to move to [to]: blocked cells and holes are walls, a step climbs at most the climb limit, and a
 * big token moves as a whole. Other tokens do not block. Null when there is no way there costing at most [limit].
 */
export function moveCost(board, id, to, limit = board.rows * board.cols * 2, climb = null) {
  const t = tokenById(board, id);
  if (!t || !isValid(board, to)) return null;
  const fp = footprintOf(t.art);
  const land = fit(board, to, fp, t.facing);
  if (t.location === land) return 0;
  return paths(fieldFor(board, fp, t.facing), t.location, limit, climbOf(board, climb), board.cells === "HEX").get(land) ?? null;
}

/** How far [id] may still move with the speed rule on, or null when the rule is off. */
export function movementLeft(board, id) {
  if (!board.speedRule) return null;
  const t = tokenById(board, id);
  if (!t) return null;
  const spent = board.turns && acting(board.turns) === id ? board.turns.spent : 0;
  return Math.max(0, t.speed - spent);
}

/**
 * Every cell a move of [id] to would be allowed now, within what it has left: a cell whose landing is in reach. Null
 * when nothing limits the move: the speed rule is off, or turns are on and it is another token's turn.
 */
export function reach(board, id) {
  const t = tokenById(board, id);
  if (!t) return null;
  const left = movementLeft(board, id);
  if (left === null) return null;
  if (board.turns && acting(board.turns) !== id) return null;
  const fp = footprintOf(t.art);
  const found = paths(fieldFor(board, fp, t.facing), t.location, left, climbOf(board, null), board.cells === "HEX");
  if (isSingle(fp)) return new Set(found.keys());
  const out = new Set();
  for (let at = 0; at < board.rows * board.cols; at++) if (found.has(fit(board, at, fp, t.facing))) out.add(at);
  return out;
}
