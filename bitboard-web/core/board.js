// A Bit Board board: a square or hex grid with any number of tokens on it and no rules. Immutable by convention:
// every edit returns a new board. A cell is its index, row by row, for both shapes.
// Ported from BitBoard's core/keeper (KeeperBoard, Token, Footprint, Turns, Formation, Stamp).

import { Terrain } from "./terrain.js";
import {
  BUILT_IN_SPRITE_ID, CELL_SHAPES, DEFAULT_SPEED, FACINGS, ID_PATTERN, KINDS, MAX_CELLS, MAX_GUEST_TOKENS,
  MAX_LABEL_LENGTH, MAX_SPEED, MIN_CELLS, SKIN_TONES, TOKEN_SHAPES, capLabel, cutPoints, pointCount,
} from "./limits.js";

export const MAX_ORDER = 256;
export const MAX_ROUND = 9999;
export const MAX_SPENT = 9999;
/** A selected group moves, turns or goes in one edit of at most this many parts. */
export const MAX_GROUP = MAX_GUEST_TOKENS;

// ---- Footprints ----

const BIG = Object.freeze({ wide: 2, deep: 2 });
const LONG = Object.freeze({ wide: 1, deep: 2 });
export const SINGLE = Object.freeze({ wide: 1, deep: 1 });
/** Built-in characters bigger than one cell, by folder name. Everything else takes one cell. */
const BIG_SPRITES = new Map([["troll", BIG], ["ogre", BIG], ["oni", BIG], ["giant", BIG], ["bear", BIG], ["bear_prowl", BIG], ["wolf", LONG]]);

export function footprintOf(art) {
  return (art.type === "sprite" && !art.custom && BIG_SPRITES.get(art.sprite)) || SINGLE;
}
export const isSingle = (fp) => fp.wide === 1 && fp.deep === 1;
/** Rows and columns covered facing [facing]: a long body lies along the way it faces. */
export function span(fp, facing) {
  const across = facing !== "N" && facing !== "S";
  return across ? { rows: fp.wide, cols: fp.deep } : { rows: fp.deep, cols: fp.wide };
}

// ---- Art ----

/** Whether [art] is a well-formed token art, as the codec reads it. */
export function validArt(art) {
  if (!art || typeof art !== "object") return false;
  switch (art.type) {
    case "shape": return TOKEN_SHAPES.includes(art.shape) && Number.isInteger(art.color) && art.color >= -2147483648 && art.color <= 2147483647;
    case "image": return typeof art.imageId === "string" && ID_PATTERN.test(art.imageId);
    case "piece": return typeof art.set === "string" && art.set.length > 0 && art.set.length <= 48 &&
      typeof art.kind === "string" && art.kind.length > 0 && art.kind.length <= 48 && (art.side === "light" || art.side === "dark");
    case "sprite":
      if (typeof art.custom !== "boolean" || typeof art.sprite !== "string") return false;
      if (!(art.custom ? ID_PATTERN : BUILT_IN_SPRITE_ID).test(art.sprite)) return false;
      return Number.isInteger(art.skin) && art.skin >= 0 && art.skin <= SKIN_TONES && (art.skin === 0 || !art.custom);
    default: return false;
  }
}

export function sameArt(a, b) {
  if (a === b) return true;
  if (!a || !b || a.type !== b.type) return false;
  switch (a.type) {
    case "shape": return a.shape === b.shape && a.color === b.color;
    case "image": return a.imageId === b.imageId;
    case "piece": return a.set === b.set && a.kind === b.kind && a.side === b.side;
    case "sprite": return a.sprite === b.sprite && a.custom === b.custom && a.skin === b.skin;
    default: return false;
  }
}

// ---- Geometry ----

export const rowOf = (board, at) => Math.floor(at / board.cols);
export const colOf = (board, at) => at % board.cols;
export const isValid = (board, at) => Number.isInteger(at) && at >= 0 && at < board.rows * board.cols;

/** The cells a token of [fp] facing [facing] covers with its top-left on [anchor], those on the board only. */
export function cellsAt(board, anchor, fp, facing) {
  if (isSingle(fp)) return [anchor];
  const s = span(fp, facing);
  const r0 = rowOf(board, anchor), c0 = colOf(board, anchor);
  const out = [];
  for (let r = r0; r < r0 + s.rows; r++) for (let c = c0; c < c0 + s.cols; c++) {
    if (r >= 0 && r < board.rows && c >= 0 && c < board.cols) out.push(r * board.cols + c);
  }
  return out;
}

/** The top-left for a token of [fp] facing [facing] put on [at], moved up and left only as far as it must to stay on. */
export function fit(board, at, fp, facing) {
  if (isSingle(fp)) return at;
  const s = span(fp, facing);
  const r = Math.max(0, Math.min(rowOf(board, at), board.rows - s.rows));
  const c = Math.max(0, Math.min(colOf(board, at), board.cols - s.cols));
  return r * board.cols + c;
}

export const cellsOf = (board, token) => cellsAt(board, token.location, footprintOf(token.art), token.facing);

// ---- Turn order ----

export function makeTurns(order, current = 0, round = 1, spent = 0) {
  if (!(order.length > 0 && order.length <= MAX_ORDER)) throw new RangeError("an empty order is turns off");
  if (!(current >= 0 && current < order.length)) throw new RangeError("current turn");
  if (!(round >= 1 && round <= MAX_ROUND)) throw new RangeError("round");
  if (!(spent >= 0 && spent <= MAX_SPENT)) throw new RangeError("spent");
  return Object.freeze({ order: Object.freeze(order.slice()), current, round, spent });
}
export const acting = (t) => t.order[t.current];

/** The next token's turn, a new round after the last. */
export function nextTurn(t) {
  return t.current + 1 < t.order.length
    ? makeTurns(t.order, t.current + 1, t.round, 0)
    : makeTurns(t.order, 0, Math.min(MAX_ROUND, t.round + 1), 0);
}

/** The order without [id], the turn passing on when it was that token's; null when nobody is left. */
export function turnsWithout(t, id) {
  const i = t.order.indexOf(id);
  if (i < 0) return t;
  const left = t.order.filter((x) => x !== id);
  if (left.length === 0) return null;
  if (i < t.current) return makeTurns(left, t.current - 1, t.round, t.spent);
  if (i === t.current) {
    return t.current < left.length ? makeTurns(left, t.current, t.round, 0) : makeTurns(left, 0, Math.min(MAX_ROUND, t.round + 1), 0);
  }
  return makeTurns(left, t.current, t.round, t.spent);
}

/** The same fight in a new [ids] order: the round and acting token kept, or the turn passed on as removal would. */
export function turnsReordered(t, ids) {
  const at = ids.indexOf(acting(t));
  if (at >= 0) return makeTurns(ids, at, t.round, t.spent);
  const next = t.order.slice(t.current + 1).find((x) => ids.includes(x));
  return next !== undefined ? makeTurns(ids, ids.indexOf(next), t.round) : makeTurns(ids, 0, Math.min(MAX_ROUND, t.round + 1));
}

// ---- Tokens ----

export function makeToken({ id, art, label = "", location, facing = "S", owner = null, speed = DEFAULT_SPEED }) {
  return Object.freeze({ id, art: Object.freeze({ ...art }), label, location, facing, owner, speed });
}

// ---- The board ----

/** A validated board. Throws RangeError on anything the app's KeeperBoard refuses. */
export function makeBoard({
  rows, cols, tokens = [], nextId = 1, kind = "FLAT", cells = "SQUARE", terrain = null, turns = null, speedRule = false, climbLimit = null,
}) {
  if (!(Number.isInteger(rows) && Number.isInteger(cols) && rows >= MIN_CELLS && cols >= MIN_CELLS && rows <= MAX_CELLS && cols <= MAX_CELLS)) {
    throw new RangeError(`bad board size ${rows}x${cols}`);
  }
  if (!KINDS.includes(kind) || !CELL_SHAPES.includes(cells)) throw new RangeError("bad kind or cells");
  if (!(Number.isInteger(nextId) && nextId >= 1)) throw new RangeError("nextId must be at least 1");
  if (cells === "HEX" && kind !== "BLOCKS") throw new RangeError("hex boards are 3D");
  const t = terrain ?? Terrain.flat(rows, cols);
  if (t.rows !== rows || t.cols !== cols) throw new RangeError("terrain must match the board");
  if (kind === "FLAT" && !t.isPlain) throw new RangeError("a flat board has no terrain");
  const ids = new Set();
  for (const tok of tokens) {
    if (!(tok.location >= 0 && tok.location < rows * cols)) throw new RangeError(`token ${tok.id} is off the board`);
    if (ids.has(tok.id)) throw new RangeError("token ids must be unique");
    ids.add(tok.id);
  }
  if (turns && !(new Set(turns.order).size === turns.order.length && turns.order.every((id) => ids.has(id)))) {
    throw new RangeError("turns name tokens on the board, once each");
  }
  return Object.freeze({ rows, cols, tokens: Object.freeze(tokens.slice()), nextId, kind, cells, terrain: t, turns, speedRule, climbLimit });
}

const copy = (board, changes) => makeBoard({ ...board, ...changes });

export const tokenById = (board, id) => board.tokens.find((t) => t.id === id) ?? null;

/** Tokens standing on [at], bottom of the stack first: a big token on any of the cells it covers. */
export function tokensAt(board, at) {
  return board.tokens.filter((t) => t.location === at || (!isSingle(footprintOf(t.art)) && cellsOf(board, t).includes(at)));
}
export const topTokenAt = (board, at) => tokensAt(board, at).at(-1) ?? null;

export function place(board, art, label, location, facing = "S", owner = null) {
  if (!isValid(board, location)) throw new RangeError(`location ${location} is off the board`);
  const at = fit(board, location, footprintOf(art), facing);
  const token = makeToken({ id: board.nextId, art, label, location: at, facing, owner });
  return copy(board, { tokens: [...board.tokens, token], nextId: board.nextId + 1 });
}

/** Where [id]'s top-left lands if moved to [to], or null for an unknown id. */
export function landing(board, id, to) {
  const t = tokenById(board, id);
  return t ? fit(board, to, footprintOf(t.art), t.facing) : null;
}

/** [id] moved to [to], on top of any stack there. Unknown ids leave the board as it was. */
export function move(board, id, to) {
  if (!isValid(board, to)) throw new RangeError(`location ${to} is off the board`);
  const t = tokenById(board, id);
  if (!t) return board;
  const moved = makeToken({ ...t, location: fit(board, to, footprintOf(t.art), t.facing) });
  return copy(board, { tokens: [...board.tokens.filter((x) => x !== t), moved] });
}

/** [id] turned to face [facing]. A long body turned across the board stays on it. */
export function turn(board, id, facing) {
  if (!tokenById(board, id)) return board;
  return copy(board, {
    tokens: board.tokens.map((t) => t.id === id ? makeToken({ ...t, facing, location: fit(board, t.location, footprintOf(t.art), facing) }) : t),
  });
}

export function remove(board, id) {
  const t = tokenById(board, id);
  if (!t) return board;
  return copy(board, { tokens: board.tokens.filter((x) => x !== t), turns: board.turns && turnsWithout(board.turns, id) });
}

/** New art and/or label; null keeps the current one. */
export function editToken(board, id, art = null, label = null) {
  const t = tokenById(board, id);
  if (!t) return board;
  const a = art ?? t.art;
  const updated = makeToken({ ...t, art: a, label: label ?? t.label, location: fit(board, t.location, footprintOf(a), t.facing) });
  return copy(board, { tokens: board.tokens.map((x) => x.id === id ? updated : x) });
}

export function setSpeed(board, id, speed) {
  return copy(board, { tokens: board.tokens.map((t) => t.id === id ? makeToken({ ...t, speed }) : t) });
}

function needBlocks(board) { if (board.kind !== "BLOCKS") throw new RangeError("only a 3D board has terrain"); }
export function shape(board, at, height, blocked, hole = false) { needBlocks(board); return copy(board, { terrain: board.terrain.with(at, height, blocked, hole) }); }
export function paint(board, at, ground) { needBlocks(board); return copy(board, { terrain: board.terrain.withGround(at, ground) }); }
export function fill(board, ground) { needBlocks(board); return copy(board, { terrain: board.terrain.withAllGround(ground) }); }
export function withTerrain(board, terrain) {
  needBlocks(board);
  if (terrain.rows !== board.rows || terrain.cols !== board.cols) throw new RangeError("terrain does not fit the board");
  return copy(board, { terrain });
}
export const withChanges = copy;

/**
 * The empty cell nearest (row, col), spreading outward: the cell itself, then right, left, up and down of it, then the
 * next ring out. A blocked cell or a hole is never empty. Null when every cell is taken.
 */
export function nearestEmptyTo(board, row, col) {
  const taken = new Set();
  for (const t of board.tokens) for (const c of cellsOf(board, t)) taken.add(c);
  let best = null, bestKey = null;
  for (let r = 0; r < board.rows; r++) for (let c = 0; c < board.cols; c++) {
    const at = r * board.cols + c;
    if (taken.has(at) || board.terrain.isClosed(at)) continue;
    const dr = r - row, dc = c - col;
    const side = dr === 0 && dc > 0 ? 0 : dr === 0 && dc < 0 ? 1 : dc === 0 && dr < 0 ? 2 : dc === 0 && dr > 0 ? 3 : 4;
    const key = [dr * dr + dc * dc, side, at];
    if (!bestKey || key[0] < bestKey[0] || (key[0] === bestKey[0] && (key[1] < bestKey[1] || (key[1] === bestKey[1] && key[2] < bestKey[2])))) {
      best = at; bestKey = key;
    }
  }
  return best;
}

/** Ids of the imported characters and images the board still uses. */
export function referencedSprites(board) {
  return new Set(board.tokens.filter((t) => t.art.type === "sprite" && t.art.custom).map((t) => t.art.sprite));
}
export function referencedImages(board) {
  return new Set(board.tokens.filter((t) => t.art.type === "image").map((t) => t.art.imageId));
}

function sameToken(a, b) {
  return a.id === b.id && a.label === b.label && a.location === b.location && a.facing === b.facing && a.owner === b.owner &&
    a.speed === b.speed && sameArt(a.art, b.art);
}
function sameTurns(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.current === b.current && a.round === b.round && a.spent === b.spent && a.order.length === b.order.length &&
    a.order.every((id, i) => id === b.order[i]);
}

/** Structural equality, as the app's data classes compare. */
export function boardsEqual(a, b) {
  if (a === b) return true;
  return a.rows === b.rows && a.cols === b.cols && a.nextId === b.nextId && a.kind === b.kind && a.cells === b.cells &&
    a.speedRule === b.speedRule && a.climbLimit === b.climbLimit && sameTurns(a.turns, b.turns) && a.terrain.equals(b.terrain) &&
    a.tokens.length === b.tokens.length && a.tokens.every((t, i) => sameToken(t, b.tokens[i]));
}

// ---- Formation: a selected group moves together ----

function axial(board, at) {
  const r = rowOf(board, at), c = colOf(board, at);
  return [board.cells === "HEX" ? c - (r - (r & 1)) / 2 : c, r];
}
function fromAxial(board, q, r) {
  const c = board.cells === "HEX" ? q + (r - (r & 1)) / 2 : q;
  return r >= 0 && r < board.rows && c >= 0 && c < board.cols ? r * board.cols + c : null;
}

/**
 * Moves that shift tokens [ids] together, keeping their shape, so the first lands on [leaderTo]. One that would
 * leave the board or cover a closed cell stays, as does one already there.
 */
export function formationMoves(board, ids, leaderTo) {
  const leader = ids.length ? tokenById(board, ids[0]) : null;
  if (!leader || !isValid(board, leaderTo)) return [];
  const [fq, fr] = axial(board, leader.location);
  const [tq, tr] = axial(board, leaderTo);
  const out = [];
  for (const id of [...new Set(ids)]) {
    const t = tokenById(board, id);
    if (!t) continue;
    const [q, r] = axial(board, t.location);
    const target = fromAxial(board, q + tq - fq, r + tr - fr);
    if (target === null || target === t.location) continue;
    const fp = footprintOf(t.art);
    if (fit(board, target, fp, t.facing) !== target) continue;
    if (cellsAt(board, target, fp, t.facing).some((c) => board.terrain.isClosed(c))) continue;
    out.push({ t: "move", id, to: target });
  }
  return out;
}

// ---- Stamp labels ----

/**
 * [base] when no label in [taken] is exactly it; otherwise [base] with the next number after the highest taken, the
 * plain one counting as 1, so "Orc" is followed by "Orc2". The number is fitted within MAX_LABEL_LENGTH by cutting the
 * base: after "Skeleto9" comes "Skelet10". An empty base is never numbered.
 */
export function nextFreeLabel(base, taken) {
  const capped = capLabel(base);
  if (capped === "" || !taken.includes(capped)) return capped;
  let highest = 1;
  for (const label of taken) {
    const n = numberAfter(capped, label);
    if (n !== null && n > highest) highest = n;
  }
  const digits = String(highest + 1);
  const room = Math.max(0, MAX_LABEL_LENGTH - digits.length);
  return capLabel(cutPoints(capped, room) + digits);
}

function numberAfter(base, label) {
  const digitsOnly = (s) => s.length > 0 && /^[0-9]+$/.test(s);
  if (label.startsWith(base)) {
    const rest = label.slice(base.length);
    return digitsOnly(rest) ? Number(rest) : null;
  }
  if (pointCount(label) !== MAX_LABEL_LENGTH) return null;
  const run = label.match(/[0-9]*$/)[0].length;
  for (let d = 1; d <= run; d++) {
    const prefix = label.slice(0, label.length - d);
    const pp = pointCount(prefix);
    if (prefix !== "" && pp < pointCount(base) && prefix === cutPoints(base, pp)) return Number(label.slice(label.length - d));
  }
  return null;
}

/** A speed is a whole number 0..MAX_SPEED. */
export const validSpeed = (s) => Number.isInteger(s) && s >= 0 && s <= MAX_SPEED;
export const validFacing = (f) => FACINGS.includes(f);
