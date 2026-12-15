// Grid, label and id limits for Bit Board boards, and the names that are save identifiers.
// Ported from BitBoard's core/keeper (KeeperLimits, Facing, BoardKind, CellShape, Ground, TokenShape).

export const MIN_CELLS = 2;
/** The browser's ceiling on rows or columns. */
export const MAX_CELLS = 128;
/** The Android app's ceiling. A board within it is read by the app; a bigger one is web only. */
export const APP_MAX_CELLS = 64;
/** Longest token label, in code points, so an emoji is one character. */
export const MAX_LABEL_LENGTH = 8;
/** Highest token id a board accepts: far below the largest safe integer, so the counter never overflows. */
export const MAX_TOKEN_ID = Math.floor(Number.MAX_SAFE_INTEGER / 2);
/** Most tokens a board may hold for a guest to place another. */
export const MAX_GUEST_TOKENS = 1000;
/** Cell size a new 2D board is laid out at when it fills the screen, in CSS px. */
export const FILL_CELL_PX = 44;

/** Ids are UUID-shaped so they are always safe as keys and file names. */
export const ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

/** Names are save-file identifiers; never rename one. Order matters: a quarter turn is two steps. */
export const FACINGS = Object.freeze(["N", "NE", "E", "SE", "S", "SW", "W", "NW"]);
export const KINDS = Object.freeze(["FLAT", "BLOCKS"]);
export const CELL_SHAPES = Object.freeze(["SQUARE", "HEX"]);
/** Looks only: no rule reads it. Order is the save order. */
export const GROUNDS = Object.freeze(["GRASS", "STONE", "DIRT", "SAND", "WATER", "SNOW", "LAVA"]);
export const TOKEN_SHAPES = Object.freeze(["CIRCLE", "SQUARE", "DIAMOND", "TRIANGLE"]);

/** The skin tones a built-in person can take, besides as drawn. */
export const SKIN_TONES = 8;
export const BUILT_IN_SPRITE_ID = /^[a-z0-9_]{1,48}$/;

/** Movement rules: speeds in squares, and how high a step may climb. */
export const DEFAULT_SPEED = 6;
export const MAX_SPEED = 99;
export const DEFAULT_CLIMB = 2;
/** Highest block. */
export const MAX_HEIGHT = 8;

/** [facing] turned a quarter clockwise [quarters] times. */
export function turned(facing, quarters) {
  const i = FACINGS.indexOf(facing);
  return FACINGS[(((i + 2 * quarters) % 8) + 8) % 8];
}

/** [text] cut to [n] code points; a surrogate pair is never split. */
export function cutPoints(text, n) {
  const points = Array.from(text);
  return points.length <= n ? text : points.slice(0, n).join("");
}

export function pointCount(text) {
  return Array.from(text).length;
}

/** [label] cut to MAX_LABEL_LENGTH code points. */
export function capLabel(label) {
  return cutPoints(label, MAX_LABEL_LENGTH);
}

/** Cells to cover a play area of [width] by [height] CSS px with cells about FILL_CELL_PX wide. */
export function cellsToFill(width, height) {
  const clamp = (v) => Math.min(MAX_CELLS, Math.max(MIN_CELLS, v));
  return { rows: clamp(Math.floor(height / FILL_CELL_PX)), cols: clamp(Math.floor(width / FILL_CELL_PX)) };
}
