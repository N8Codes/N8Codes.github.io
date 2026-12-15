// Who has joined a shared board and who may edit it, kept with the board on the host's device so a returning guest gets
// their rights back. Ported from BitBoard's core/keeper/KeeperTable.kt, LinkMessage.cleanName and Token.ownerTag.

export const MAX_PLAYERS = 32;
export const DEFAULT_TOKEN_CAP = 4;
export const MAX_TOKEN_CAP = 99;
export const MAX_NAME = 24;

export function makeTable({ guestsCanEdit = false, guestsCanCopy = false, players = [], ownTokensOnly = false, tokenCap = DEFAULT_TOKEN_CAP } = {}) {
  if (!(Number.isInteger(tokenCap) && tokenCap >= 0 && tokenCap <= MAX_TOKEN_CAP)) throw new RangeError("token cap");
  return Object.freeze({ guestsCanEdit, guestsCanCopy, players: Object.freeze(players.map((p) => Object.freeze({ ...p }))), ownTokensOnly, tokenCap });
}

export const DEFAULT_TABLE = makeTable();

export const isDefaultTable = (t) => !t.guestsCanEdit && !t.guestsCanCopy && t.players.length === 0 && !t.ownTokensOnly && t.tokenCap === DEFAULT_TOKEN_CAP;
export const playerById = (t, id) => t.players.find((p) => p.id === id) ?? null;
/** Whether [id] may edit: their own setting, or the table's. */
export const canEdit = (t, id) => playerById(t, id)?.canEdit ?? t.guestsCanEdit;

/** [id] as having just joined as [name]: added, or renamed and moved to the end, keeping their rights. */
export function joined(t, id, name) {
  const kept = playerById(t, id);
  const updated = kept ? { ...kept, name } : { id, name, canEdit: null };
  return makeTable({ ...t, players: [...t.players.filter((p) => p.id !== id), updated].slice(-MAX_PLAYERS) });
}

/** Sets whether [id] may edit. A choice matching the table's switch is stored as no choice, so they follow it. */
export function withRight(t, id, edit) {
  const own = edit === t.guestsCanEdit ? null : edit;
  return makeTable({ ...t, players: t.players.map((p) => p.id === id ? { ...p, canEdit: own } : p) });
}

/** A name as shown to others: no control characters, trimmed, at most MAX_NAME code points. Null when nothing is left. */
export function cleanName(name) {
  if (typeof name !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const kept = name.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
  if (kept === "") return null;
  const points = Array.from(kept);
  return points.length <= MAX_NAME ? kept : points.slice(0, MAX_NAME).join("").trim();
}

/**
 * A token owner's tag: the first 16 bytes of SHA-256 of "bitboard-owner:<boardId>:<playerId>", as hex. Nobody can read a
 * player's id back from the board to join as them, and the same player has a different tag on every board.
 */
export async function ownerTag(boardId, playerId) {
  const bytes = new TextEncoder().encode(`bitboard-owner:${boardId}:${playerId}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest.subarray(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A new random id, UUID-shaped, safe as a key. */
export const newId = () => crypto.randomUUID();
