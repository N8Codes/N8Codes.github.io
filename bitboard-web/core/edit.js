// One change to a board, and whether a player may make it. On a shared board a guest sends one as a request; the host
// checks it, applies it and sends it on, so every device makes the same change to the same board.
// Ported from BitBoard's core/keeper/KeeperEdit.kt.
//
// Edits are plain objects:
//   {t:"place", art, label, location, facing, owner}   {t:"move", id, to}   {t:"remove", id}
//   {t:"change", id, art|null, label|null}             {t:"turn", id, facing}
//   {t:"cell", location, height, blocked, hole}        {t:"ground", location, ground}   {t:"fill", ground}
//   {t:"terrain", terrain}                              {t:"turns", order|null}          {t:"next"}
//   {t:"speedRule", on}   {t:"speed", id, speed}         {t:"climb", limit|null}
//   {t:"group", edits}    moves, turns and removals only, 1..MAX_GROUP of them

import { MAX_GUEST_TOKENS, MAX_HEIGHT, capLabel } from "./limits.js";
import {
  MAX_GROUP, MAX_ORDER, MAX_SPENT, acting, boardsEqual, cellsAt, editToken, fill, fit, footprintOf, isValid, landing, makeTurns,
  move, nextTurn, paint, place, remove, setSpeed, shape, tokenById, turn, turnsReordered, validSpeed, withChanges, withTerrain,
} from "./board.js";
import { moveCost, movementLeft } from "./paths.js";

/** Why a player's edit is refused: the reason they are told. */
export const Refusal = Object.freeze({
  NOT_ALLOWED: "NOT_ALLOWED", CAP: "CAP", NOT_YOURS: "NOT_YOURS", NOT_ITS_TURN: "NOT_ITS_TURN",
  TOO_FAR: "TOO_FAR", BLOCKED: "BLOCKED", TOO_HIGH: "TOO_HIGH",
});

export const REFUSAL_TEXT = Object.freeze({
  NOT_ALLOWED: "Only the host can do that.",
  CAP: "You have placed all the tokens you may.",
  NOT_YOURS: "That token is someone else's.",
  NOT_ITS_TURN: "It is not that token's turn.",
  TOO_FAR: "That is further than the token has left to move.",
  BLOCKED: "Nothing can stand there.",
  TOO_HIGH: "That needs a climb higher than the limit.",
});

const GROUPABLE = new Set(["move", "turn", "remove"]);

/** [board] with [edit] made, or null when it does not apply: a cell off the board, a token that is gone, or no change. */
export function applyEdit(board, edit) {
  const next = applyRaw(board, edit);
  return next && !boardsEqual(next, board) ? next : null;
}

function applyRaw(board, e) {
  const blocks = board.kind === "BLOCKS";
  switch (e.t) {
    case "place": return isValid(board, e.location) ? place(board, e.art, capLabel(e.label), e.location, e.facing ?? "S", e.owner ?? null) : null;
    case "move": {
      const t = tokenById(board, e.id);
      if (!isValid(board, e.to) || !t || t.location === landing(board, e.id, e.to)) return null;
      return moved(board, e);
    }
    case "remove": return tokenById(board, e.id) ? remove(board, e.id) : null;
    case "change": return tokenById(board, e.id) ? editToken(board, e.id, e.art ?? null, e.label == null ? null : capLabel(e.label)) : null;
    case "turn": return tokenById(board, e.id) ? turn(board, e.id, e.facing) : null;
    case "cell": return blocks && isValid(board, e.location) ? shape(board, e.location, e.height, e.blocked, e.hole) : null;
    case "ground": return blocks && isValid(board, e.location) ? paint(board, e.location, e.ground) : null;
    case "fill": return blocks ? fill(board, e.ground) : null;
    case "terrain": return blocks && e.terrain.rows === board.rows && e.terrain.cols === board.cols ? withTerrain(board, e.terrain) : null;
    case "turns": {
      if (e.order == null) return withChanges(board, { turns: null });
      const ids = [...new Set(e.order.filter((id) => tokenById(board, id)))];
      if (ids.length === 0 || ids.length > MAX_ORDER) return null;
      return withChanges(board, { turns: board.turns ? turnsReordered(board.turns, ids) : makeTurns(ids) });
    }
    case "next": return board.turns ? withChanges(board, { turns: nextTurn(board.turns) }) : null;
    case "speedRule": return withChanges(board, { speedRule: e.on });
    case "climb": return blocks && (e.limit == null || (e.limit >= 0 && e.limit <= MAX_HEIGHT)) ? withChanges(board, { climbLimit: e.limit ?? null }) : null;
    case "speed": return tokenById(board, e.id) && validSpeed(e.speed) ? setSpeed(board, e.id, e.speed) : null;
    case "group": return e.edits.reduce((b, part) => applyEdit(b, part) ?? b, board);
    default: return null;
  }
}

/** A move, with what it cost charged to the acting token's turn. A move with no way there spends the whole speed. */
function moved(board, e) {
  const after = move(board, e.id, e.to);
  const t = board.turns;
  if (!t || acting(t) !== e.id) return after;
  const speed = tokenById(board, e.id).speed;
  const cost = moveCost(board, e.id, e.to, speed) ?? speed;
  return withChanges(after, { turns: makeTurns(t.order, t.current, t.round, Math.min(MAX_SPENT, t.spent + cost)) });
}

const isGuestArt = (art) => art.type === "shape" || art.type === "piece" || (art.type === "sprite" && !art.custom);

/** Whether a guest may ask for [e] at all, edit right aside: no photos, no terrain, no GM tools, no endless tokens. */
export function allowedFromGuest(board, e) {
  switch (e.t) {
    case "place": return isGuestArt(e.art) && board.tokens.length < MAX_GUEST_TOKENS;
    case "change": return e.art == null || isGuestArt(e.art);
    case "move": case "remove": case "turn": case "group": return true;
    default: return false;
  }
}

/**
 * Why the player whose tokens are marked [owner] may not make [e], or null when they may (edit right aside). [table]
 * holds the own-tokens rule and cap; [mySprites] are the player's own characters, approved by the host.
 */
export function refusalFrom(e, owner, board, table, mySprites = new Set()) {
  if (e.t === "group") {
    let b = board;
    for (const part of e.edits) {
      const r = refusalFrom(part, owner, b, table, mySprites);
      if (r) return r;
      b = applyEdit(b, part) ?? b;
    }
    return null;
  }
  const art = e.t === "place" || e.t === "change" ? e.art : null;
  const ownSprite = art?.type === "sprite" && art.custom && mySprites.has(art.sprite);
  const basic = ownSprite && e.t === "place" ? board.tokens.length < MAX_GUEST_TOKENS : ownSprite ? true : allowedFromGuest(board, e);
  if (!basic) return Refusal.NOT_ALLOWED;
  const target = ["move", "turn", "remove", "change"].includes(e.t) ? e.id : null;
  if (table.ownTokensOnly) {
    if (e.t === "place" && board.tokens.filter((t) => t.owner === owner).length >= table.tokenCap) return Refusal.CAP;
    if (target !== null && tokenById(board, target)?.owner !== owner) return Refusal.NOT_YOURS;
  }
  // Nothing stands on a closed cell, a big token on none of its cells. The host may still put one there by hand.
  const cells = (at, fp, facing) => cellsAt(board, fit(board, at, fp, facing), fp, facing);
  const tok = target !== null ? tokenById(board, target) : null;
  let onto = null;
  if (e.t === "place") onto = cells(e.location, footprintOf(e.art), e.facing ?? "S");
  else if (e.t === "move" && tok) onto = cells(e.to, footprintOf(tok.art), tok.facing);
  else if (e.t === "turn" && tok) onto = cells(tok.location, footprintOf(tok.art), e.facing);
  else if (e.t === "change" && tok) onto = cells(tok.location, footprintOf(e.art ?? tok.art), tok.facing);
  if (onto && onto.some((c) => board.terrain.isClosed(c))) return Refusal.BLOCKED;
  if (board.turns && (e.t === "move" || e.t === "turn") && acting(board.turns) !== target) return Refusal.NOT_ITS_TURN;
  if (e.t === "move") {
    if (board.climbLimit != null && moveCost(board, e.id, e.to) === null && moveCost(board, e.id, e.to, undefined, MAX_HEIGHT) !== null) {
      return Refusal.TOO_HIGH;
    }
    const left = movementLeft(board, e.id);
    if (left !== null && moveCost(board, e.id, e.to, left) === null) return Refusal.TOO_FAR;
  }
  return null;
}

/** A group edit of [parts], or null when there is nothing to group. */
export function group(parts) {
  if (parts.length === 0) return null;
  if (parts.length > MAX_GROUP || !parts.every((p) => GROUPABLE.has(p.t))) throw new RangeError("a group holds 1 to MAX_GROUP moves, turns and removals");
  return { t: "group", edits: parts };
}
export const isGroupable = (e) => GROUPABLE.has(e.t);
