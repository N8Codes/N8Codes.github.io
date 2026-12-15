// The save format for a board document: BitBoard's KeeperCodec, schema 1 to 3, field for field, so a board up to 64 by
// 64 reads the same in the app. Also the edits sent between devices. Everything read is untrusted: every field is
// checked, a damaged token is dropped, and damaged terrain fails the load. See KeeperCodec.kt for the schema history.

import { Terrain } from "./terrain.js";
import {
  APP_MAX_CELLS, BUILT_IN_SPRITE_ID, CELL_SHAPES, DEFAULT_SPEED, FACINGS, GROUNDS, ID_PATTERN, KINDS, MAX_CELLS, MAX_HEIGHT, MAX_SPEED,
  MAX_TOKEN_ID, MIN_CELLS, SKIN_TONES, TOKEN_SHAPES, capLabel,
} from "./limits.js";
import { MAX_GROUP, MAX_ORDER, MAX_ROUND, MAX_SPENT, makeBoard, makeToken, makeTurns, validArt } from "./board.js";
import { DEFAULT_TABLE, DEFAULT_TOKEN_CAP, MAX_PLAYERS, MAX_TOKEN_CAP, cleanName, isDefaultTable, makeTable } from "./table.js";
import { isGroupable } from "./edit.js";

export const SCHEMA = 3;
const SCHEMA_3D = 2;
const SCHEMA_2D = 1;

export class CodecError extends Error {}

// ---- Strict readers ----

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
function int(o, key) {
  const v = o[key];
  if (!Number.isSafeInteger(v)) throw new CodecError(`expected a whole number at '${key}'`);
  return v;
}
function str(o, key) {
  const v = o[key];
  if (typeof v !== "string") throw new CodecError(`expected a string at '${key}'`);
  return v;
}
const strOrNull = (o, key) => typeof o[key] === "string" ? o[key] : null;
const boolOr = (o, key, d) => typeof o[key] === "boolean" ? o[key] : d;
function arr(o, key) {
  const v = o[key];
  if (!Array.isArray(v)) throw new CodecError(`expected an array at '${key}'`);
  return v;
}
function enumOr(o, key, names, d) {
  if (o[key] === undefined) return d;
  if (typeof o[key] !== "string") throw new CodecError(`expected a string at '${key}'`);
  if (!names.includes(o[key])) throw new CodecError(`unknown ${key} '${o[key]}'`);
  return o[key];
}

/** Parses [text] as JSON, refusing anything that is not an object. */
export function parseObject(text) {
  let v;
  try { v = JSON.parse(text); } catch { throw new CodecError("not JSON"); }
  if (!isObj(v)) throw new CodecError("root is not an object");
  return v;
}

// ---- Art ----

export function encodeArt(art) {
  switch (art.type) {
    case "shape": return { type: "shape", shape: art.shape, color: art.color };
    case "image": return { type: "image", imageId: art.imageId };
    case "piece": return { type: "piece", set: art.set, kind: art.kind, side: art.side };
    case "sprite": {
      const o = { type: "sprite", sprite: art.sprite, custom: art.custom };
      if (art.skin) o.skin = art.skin;
      return o;
    }
    default: throw new CodecError("unknown art");
  }
}

/** Token art, or null when unreadable: a token with unknown art is dropped, never the board. */
export function decodeArt(o) {
  if (!isObj(o)) return null;
  switch (o.type) {
    case "shape": {
      if (!TOKEN_SHAPES.includes(o.shape) || !Number.isInteger(o.color) || o.color < -2147483648 || o.color > 4294967295) return null;
      return { type: "shape", shape: o.shape, color: o.color | 0 };
    }
    case "image": return typeof o.imageId === "string" && ID_PATTERN.test(o.imageId) ? { type: "image", imageId: o.imageId } : null;
    case "sprite": {
      if (typeof o.sprite !== "string" || typeof o.custom !== "boolean") return null;
      if (!(o.custom ? ID_PATTERN : BUILT_IN_SPRITE_ID).test(o.sprite)) return null;
      // A tone out of range, or on a custom character, is as drawn.
      const skin = !o.custom && Number.isInteger(o.skin) && o.skin >= 1 && o.skin <= SKIN_TONES ? o.skin : 0;
      return { type: "sprite", sprite: o.sprite, custom: o.custom, skin };
    }
    case "piece": {
      if (typeof o.set !== "string" || o.set.trim() === "" || o.set.length > 48) return null;
      if (typeof o.kind !== "string" || o.kind.trim() === "" || o.kind.length > 48) return null;
      if (o.side !== "light" && o.side !== "dark") return null;
      // Boards saved before the checkers piece was renamed call it "man".
      return { type: "piece", set: o.set, kind: o.kind === "man" ? "checker" : o.kind, side: o.side };
    }
    default: return null;
  }
}

// ---- Terrain ----

/** [terrain]'s "heights", "blocked", "holes" and "grounds" into [fields], each only when it has something to say. */
export function encodeTerrain(terrain, fields) {
  const cols = terrain.cols;
  if (!terrain.isFlat) {
    fields.heights = Array.from(terrain.heights);
    fields.blocked = terrain.blockedCells().map((i) => [Math.floor(i / cols), i % cols]);
    const holes = terrain.holeCells();
    if (holes.length) fields.holes = holes;
  }
  if (!terrain.isUnpainted) {
    const g = {};
    for (const name of GROUNDS) {
      const cells = [];
      for (let i = 0; i < terrain.grounds.length; i++) if (terrain.ground(i) === name) cells.push(i);
      if (cells.length) g[name] = cells;
    }
    fields.grounds = g;
  }
}

export function decodeTerrain(root, rows, cols) {
  const n = rows * cols;
  const grounds = decodeGrounds(root, n);
  if (root.heights === undefined) {
    if (root.blocked !== undefined) throw new CodecError("blocked without heights");
    if (root.holes !== undefined) throw new CodecError("holes without heights");
    return grounds ? Terrain.of(rows, cols, new Array(n).fill(0), [], grounds) : Terrain.flat(rows, cols);
  }
  const heights = arr(root, "heights");
  if (heights.length !== n) throw new CodecError("heights must have rows * cols entries");
  for (const h of heights) if (!Number.isInteger(h) || h < 0 || h > MAX_HEIGHT) throw new CodecError(`height ${h} out of range`);
  const blocked = (root.blocked === undefined ? [] : arr(root, "blocked")).map((cell) => {
    if (!Array.isArray(cell) || cell.length !== 2 || !cell.every(Number.isInteger)) throw new CodecError("bad blocked cell");
    const [r, c] = cell;
    if (r < 0 || r >= rows || c < 0 || c >= cols) throw new CodecError("blocked cell off the board");
    return r * cols + c;
  });
  const holes = (root.holes === undefined ? [] : arr(root, "holes")).map((i) => {
    if (!Number.isInteger(i)) throw new CodecError("bad hole");
    if (i < 0 || i >= n) throw new CodecError("hole off the board");
    return i;
  });
  const blockedSet = new Set(blocked);
  if (holes.some((i) => heights[i] !== 0 || blockedSet.has(i))) throw new CodecError("a hole has a height or is blocked");
  return Terrain.of(rows, cols, heights, [...blockedSet], grounds, [...new Set(holes)]);
}

function decodeGrounds(root, n) {
  if (root.grounds === undefined) return null;
  if (!isObj(root.grounds)) throw new CodecError("expected object at 'grounds'");
  const out = new Array(n).fill(null);
  for (const [name, cells] of Object.entries(root.grounds)) {
    if (!GROUNDS.includes(name)) throw new CodecError(`unknown ground ${name}`);
    if (!Array.isArray(cells)) throw new CodecError(`expected array at '${name}'`);
    for (const i of cells) {
      if (!Number.isInteger(i)) throw new CodecError("bad ground cell");
      if (i < 0 || i >= n) throw new CodecError("ground cell off the board");
      out[i] = name;
    }
  }
  return out;
}

// ---- Appearance and table ----

export const DEFAULT_APPEARANCE = Object.freeze({ skin: null, backdrop: null, background: null, floor: null });
const isDefaultAppearance = (a) => a.skin == null && a.backdrop == null && a.background == null && a.floor == null;

function decodeAppearance(v) {
  if (!isObj(v)) return DEFAULT_APPEARANCE;
  const s = (key) => { const x = strOrNull(v, key); return x && x.trim() !== "" && x.length <= 64 ? x : null; };
  const bg = strOrNull(v, "background");
  return Object.freeze({
    skin: s("skin"),
    backdrop: s("backdrop"),
    // An unsafe id could never name a stored image, so it is dropped rather than kept.
    background: bg && ID_PATTERN.test(bg) ? bg : null,
    floor: Number.isInteger(v.floor) && v.floor >= -2147483648 && v.floor <= 2147483647 ? v.floor : null,
  });
}

function encodeTable(t) {
  const o = {
    guestsCanEdit: t.guestsCanEdit,
    guestsCanCopy: t.guestsCanCopy,
    players: t.players.map((p) => { const x = { id: p.id, name: p.name }; if (p.canEdit != null) x.canEdit = p.canEdit; return x; }),
  };
  if (t.ownTokensOnly) o.ownTokensOnly = true;
  if (t.tokenCap !== DEFAULT_TOKEN_CAP) o.tokenCap = t.tokenCap;
  return o;
}

/** A damaged table reads as no table: nobody but the host may edit, the safe side. */
function decodeTable(v) {
  if (!isObj(v)) return DEFAULT_TABLE;
  const seen = new Set();
  const players = [];
  for (const p of Array.isArray(v.players) ? v.players : []) {
    if (!isObj(p) || typeof p.id !== "string" || !ID_PATTERN.test(p.id) || seen.has(p.id)) continue;
    const name = cleanName(p.name);
    if (!name) continue;
    seen.add(p.id);
    players.push({ id: p.id, name, canEdit: typeof p.canEdit === "boolean" ? p.canEdit : null });
  }
  const cap = Number.isInteger(v.tokenCap) ? Math.min(MAX_TOKEN_CAP, Math.max(0, v.tokenCap)) : DEFAULT_TOKEN_CAP;
  return makeTable({
    guestsCanEdit: boolOr(v, "guestsCanEdit", false),
    guestsCanCopy: boolOr(v, "guestsCanCopy", false),
    players: players.slice(-MAX_PLAYERS),
    ownTokensOnly: boolOr(v, "ownTokensOnly", false),
    tokenCap: cap,
  });
}

// ---- Turns ----

/** Turn order as saved, keeping only tokens on the board. A damaged order reads as turns off, never an error. */
function decodeTurns(v, tokens) {
  if (!isObj(v)) return null;
  const ids = new Set(tokens.map((t) => t.id));
  const saved = (Array.isArray(v.order) ? v.order : []).slice(0, MAX_ORDER).filter(Number.isSafeInteger);
  const order = [...new Set(saved.filter((id) => ids.has(id)))];
  if (order.length === 0) return null;
  const at = Math.min(saved.length, Math.max(0, Number.isSafeInteger(v.current) ? v.current : 0));
  const acting = saved.slice(at).find((id) => order.includes(id));
  const current = acting === undefined ? 0 : order.indexOf(acting);
  const clamp = (x, lo, hi, d) => Number.isSafeInteger(x) ? Math.min(hi, Math.max(lo, x)) : d;
  return makeTurns(order, current, clamp(v.round, 1, MAX_ROUND, 1), clamp(v.spent, 0, MAX_SPENT, 0));
}

// ---- Document ----

/** A new document. */
export function makeDoc({ id, name, board, updatedAt = Date.now(), appearance = DEFAULT_APPEARANCE, table = DEFAULT_TABLE }) {
  if (typeof id !== "string" || !ID_PATTERN.test(id)) throw new CodecError(`id must be a safe key, was '${id}'`);
  return Object.freeze({ id, name, board, updatedAt, appearance: Object.freeze({ ...DEFAULT_APPEARANCE, ...appearance }), table });
}

function usesSchema2(doc) {
  const b = doc.board;
  return b.kind !== "FLAT" || b.cells !== "SQUARE" || !b.terrain.isFlat || doc.appearance.floor != null || b.turns != null ||
    b.speedRule || b.climbLimit != null || doc.table.ownTokensOnly || doc.table.tokenCap !== DEFAULT_TOKEN_CAP ||
    b.tokens.some((t) => t.facing !== "S" || t.owner != null || t.art.type === "sprite" || t.speed !== DEFAULT_SPEED);
}

/** The document as the app's JSON object, keys in the app's order. */
export function docToJson(doc) {
  const b = doc.board;
  const schema = !b.terrain.isUnpainted || b.terrain.hasHoles ? SCHEMA : usesSchema2(doc) ? SCHEMA_3D : SCHEMA_2D;
  const o = { schema, id: doc.id, name: doc.name, updatedAt: doc.updatedAt, rows: b.rows, cols: b.cols, nextId: b.nextId };
  if (b.kind !== "FLAT") o.kind = b.kind;
  if (b.cells !== "SQUARE") o.cells = b.cells;
  encodeTerrain(b.terrain, o);
  if (b.turns) o.turns = { order: [...b.turns.order], current: b.turns.current, round: b.turns.round, spent: b.turns.spent };
  if (b.speedRule) o.speedRule = true;
  if (b.climbLimit != null) o.climb = b.climbLimit;
  const a = doc.appearance;
  if (!isDefaultAppearance(a)) {
    const ap = {};
    if (a.skin != null) ap.skin = a.skin;
    if (a.backdrop != null) ap.backdrop = a.backdrop;
    if (a.background != null) ap.background = a.background;
    if (a.floor != null) ap.floor = a.floor;
    o.appearance = ap;
  }
  if (!isDefaultTable(doc.table)) o.table = encodeTable(doc.table);
  o.tokens = b.tokens.map((t) => {
    const x = { id: t.id, row: Math.floor(t.location / b.cols), col: t.location % b.cols, label: t.label, art: encodeArt(t.art) };
    if (t.facing !== "S") x.facing = t.facing;
    if (t.owner != null) x.owner = t.owner;
    if (t.speed !== DEFAULT_SPEED) x.speed = t.speed;
    return x;
  });
  return o;
}

export const encodeDoc = (doc) => JSON.stringify(docToJson(doc));

/** Throws CodecError when [root] is not a readable document of schema SCHEMA or older. */
export function docFromJson(root) {
  if (!isObj(root)) throw new CodecError("root is not an object");
  const schema = int(root, "schema");
  if (schema < 1) throw new CodecError(`bad schema ${schema}`);
  if (schema > SCHEMA) throw new CodecError(`schema ${schema} is newer than this page reads (${SCHEMA})`);
  const rows = int(root, "rows");
  const cols = int(root, "cols");
  if (rows < MIN_CELLS || rows > MAX_CELLS || cols < MIN_CELLS || cols > MAX_CELLS) throw new CodecError(`bad board size ${rows}x${cols}`);
  const kind = enumOr(root, "kind", KINDS, "FLAT");
  const cells = enumOr(root, "cells", CELL_SHAPES, "SQUARE");
  if (cells === "HEX" && kind !== "BLOCKS") throw new CodecError("hex boards are 3D");
  const terrain = decodeTerrain(root, rows, cols);
  if (kind === "FLAT" && !terrain.isPlain) throw new CodecError("a flat board has no terrain");
  let nextId = int(root, "nextId");
  const seen = new Set();
  const tokens = [];
  for (const item of arr(root, "tokens")) {
    const t = decodeToken(item, rows, cols);
    if (t && !seen.has(t.id)) { seen.add(t.id); tokens.push(t); }
  }
  const maxId = tokens.reduce((m, t) => Math.max(m, t.id), 0);
  // A hand-edited or corrupt counter must never let an id be reused, nor run past the ceiling.
  if (nextId <= maxId || nextId > MAX_TOKEN_ID) nextId = maxId + 1;
  const climb = kind === "BLOCKS" && Number.isInteger(root.climb) && root.climb >= 0 && root.climb <= MAX_HEIGHT ? root.climb : null;
  try {
    const board = makeBoard({
      rows, cols, tokens, nextId, kind, cells, terrain, turns: decodeTurns(root.turns, tokens), speedRule: root.speedRule === true, climbLimit: climb,
    });
    return makeDoc({
      id: str(root, "id"), name: str(root, "name"), board, updatedAt: int(root, "updatedAt"),
      appearance: decodeAppearance(root.appearance), table: decodeTable(root.table),
    });
  } catch (e) {
    if (e instanceof CodecError) throw e;
    throw new CodecError(e.message || "invalid board");
  }
}

export const decodeDoc = (text) => docFromJson(parseObject(text));

function decodeToken(v, rows, cols) {
  if (!isObj(v)) return null;
  const art = decodeArt(v.art);
  if (!art) return null;
  const { row, col, id } = v;
  if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || row >= rows || col < 0 || col >= cols) return null;
  // An id at the ceiling would leave no id for the next token placed.
  if (!Number.isSafeInteger(id) || id < 0 || id >= MAX_TOKEN_ID) return null;
  return makeToken({
    id,
    art,
    label: capLabel(typeof v.label === "string" ? v.label : ""),
    location: row * cols + col,
    // An unknown facing faces the viewer, and an unsafe owner id is nobody's: the host's.
    facing: FACINGS.includes(v.facing) ? v.facing : "S",
    owner: typeof v.owner === "string" && ID_PATTERN.test(v.owner) ? v.owner : null,
    speed: Number.isInteger(v.speed) && v.speed >= 0 && v.speed <= MAX_SPEED ? v.speed : DEFAULT_SPEED,
  });
}

/** A web-only board: bigger than the app reads. */
export const isWebOnly = (board) => board.rows > APP_MAX_CELLS || board.cols > APP_MAX_CELLS;

// ---- Edits between devices ----

export function encodeEdit(e) {
  switch (e.t) {
    case "place": {
      const o = { t: "place", art: encodeArt(e.art), label: e.label, location: e.location, facing: e.facing ?? "S" };
      if (e.owner != null) o.owner = e.owner;
      return o;
    }
    case "change": return { t: "change", id: e.id, art: e.art ? encodeArt(e.art) : null, label: e.label ?? null };
    case "terrain": {
      const o = { t: "terrain", rows: e.terrain.rows, cols: e.terrain.cols };
      encodeTerrain(e.terrain, o);
      return o;
    }
    case "turns": return { t: "turns", order: e.order ? [...e.order] : null };
    case "group": return { t: "group", edits: e.edits.map(encodeEdit) };
    default: return { ...e };
  }
}

const loc = (v) => Number.isInteger(v) && v >= 0 && v < MAX_CELLS * MAX_CELLS;
// As the app's LinkMessage: token ids start at 1, piece names are plain words, labels lose control characters.
const tokenId = (v) => Number.isSafeInteger(v) && v >= 1 && v < MAX_TOKEN_ID;
const PIECE_NAME = /^[a-z0-9_-]{1,32}$/;
const sentArt = (art) => art && validArt(art) && (art.type !== "piece" || (PIECE_NAME.test(art.set) && PIECE_NAME.test(art.kind)));
// eslint-disable-next-line no-control-regex
const sentLabel = (label) => capLabel(label.replace(/[\u0000-\u001f\u007f-\u009f]/g, ""));

/** An edit sent by another device, every field checked. Throws CodecError on anything malformed. */
export function decodeEdit(o, depth = 0) {
  if (!isObj(o)) throw new CodecError("edit is not an object");
  const need = (ok, what) => { if (!ok) throw new CodecError(`bad ${what} in ${o.t} edit`); };
  switch (o.t) {
    case "place": {
      const art = decodeArt(o.art);
      need(sentArt(art), "art");
      need(typeof o.label === "string" && o.label.length <= 64, "label");
      need(loc(o.location), "location");
      need(FACINGS.includes(o.facing), "facing");
      need(o.owner === undefined || (typeof o.owner === "string" && ID_PATTERN.test(o.owner)), "owner");
      return { t: "place", art, label: sentLabel(o.label), location: o.location, facing: o.facing, owner: o.owner ?? null };
    }
    case "move": need(tokenId(o.id) && loc(o.to), "move"); return { t: "move", id: o.id, to: o.to };
    case "remove": need(tokenId(o.id), "id"); return { t: "remove", id: o.id };
    case "turn": need(tokenId(o.id) && FACINGS.includes(o.facing), "turn"); return { t: "turn", id: o.id, facing: o.facing };
    case "change": {
      need(tokenId(o.id), "id");
      const art = o.art === null ? null : decodeArt(o.art);
      need(o.art === null || sentArt(art), "art");
      need(o.label === null || (typeof o.label === "string" && o.label.length <= 64), "label");
      need(o.art !== null || o.label !== null, "change");
      return { t: "change", id: o.id, art, label: o.label === null ? null : sentLabel(o.label) };
    }
    case "cell":
      need(loc(o.location) && Number.isInteger(o.height) && o.height >= 0 && o.height <= MAX_HEIGHT &&
        typeof o.blocked === "boolean" && typeof o.hole === "boolean", "cell");
      return { t: "cell", location: o.location, height: o.height, blocked: o.blocked, hole: o.hole };
    case "ground": need(loc(o.location) && GROUNDS.includes(o.ground), "ground"); return { t: "ground", location: o.location, ground: o.ground };
    case "fill": need(GROUNDS.includes(o.ground), "ground"); return { t: "fill", ground: o.ground };
    case "terrain": {
      need(Number.isInteger(o.rows) && Number.isInteger(o.cols) && o.rows >= MIN_CELLS && o.rows <= MAX_CELLS && o.cols >= MIN_CELLS && o.cols <= MAX_CELLS, "size");
      return { t: "terrain", terrain: decodeTerrain(o, o.rows, o.cols) };
    }
    case "turns":
      need(o.order === null || (Array.isArray(o.order) && o.order.length >= 1 && o.order.length <= MAX_ORDER && o.order.every(tokenId)), "order");
      return { t: "turns", order: o.order === null ? null : [...o.order] };
    case "next": return { t: "next" };
    case "speedRule": need(typeof o.on === "boolean", "on"); return { t: "speedRule", on: o.on };
    case "speed": need(tokenId(o.id) && Number.isInteger(o.speed) && o.speed >= 0 && o.speed <= MAX_SPEED, "speed"); return { t: "speed", id: o.id, speed: o.speed };
    case "climb":
      need(o.limit === null || (Number.isInteger(o.limit) && o.limit >= 0 && o.limit <= MAX_HEIGHT), "limit");
      return { t: "climb", limit: o.limit };
    case "group": {
      need(depth === 0 && Array.isArray(o.edits) && o.edits.length >= 1 && o.edits.length <= MAX_GROUP, "group");
      // Only moves, turns and removals group: checked before any part is decoded, as the app does.
      need(o.edits.every((p) => isObj(p) && isGroupable(p)), "group part");
      return { t: "group", edits: o.edits.map((p) => decodeEdit(p, 1)) };
    }
    default: throw new CodecError("unknown edit");
  }
}
