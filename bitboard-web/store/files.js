// Export and import: a board file carries one or more boards in the app's save format with the photos and imported
// characters they use, so it opens the same on another device. Everything in an imported file is untrusted: sizes are
// capped, every board goes through the codec's checks, every picture must decode, every character must be valid BBS1.
// Also turns a picked picture into a stored one: downscaled and re-encoded, which drops its metadata (such as location).

import { CodecError, docFromJson, docToJson } from "../core/codec.js";
import { decodeSprite } from "../core/sprite.js";
import { ID_PATTERN } from "../core/limits.js";
import { referencedImages, referencedSprites } from "../core/board.js";

export const FORMAT = "bitboard-web";
export const FORMAT_VERSION = 1;
export const MAX_IMPORT_BYTES = 128 * 1024 * 1024;
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_IMAGE_SIDE = 8192;
const MAX_BOARDS = 500;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

/** Longest side kept for a token photo, and for a board's background or floor picture. */
export const TOKEN_IMAGE_SIDE = 512;
export const BACKGROUND_SIDE = 4096;

// ---- Base64 ----

export function toBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(text) {
  if (typeof text !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw new CodecError("bad base64");
  // The pattern still lets through a length atob refuses (such as five characters), with an error of its own.
  let s;
  try { s = atob(text); } catch { throw new CodecError("bad base64"); }
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// ---- Pictures ----

/** Decodes [blob] as a picture, refusing anything that is not one or is too big. */
export async function decodePicture(blob) {
  if (!IMAGE_TYPES.has(blob.type) || blob.size > MAX_IMAGE_BYTES) throw new CodecError("not a PNG, JPEG, WebP or GIF picture under 16 MB");
  let bitmap;
  try { bitmap = await createImageBitmap(blob); } catch { throw new CodecError("the picture would not open"); }
  if (bitmap.width < 1 || bitmap.height < 1 || bitmap.width > MAX_IMAGE_SIDE * 2 || bitmap.height > MAX_IMAGE_SIDE * 2) {
    bitmap.close();
    throw new CodecError("the picture is too large");
  }
  return bitmap;
}

/** [bitmap] scaled to at most [side] on its long side and encoded afresh: WebP where the browser can, else PNG. */
export async function reencode(bitmap, side) {
  const k = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * k)), h = Math.max(1, Math.round(bitmap.height * k));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, w, h);
  let blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.9 });
  if (blob.type !== "image/webp") blob = await canvas.convertToBlob({ type: "image/png" });
  return { blob, width: w, height: h };
}

// ---- Bundles ----

/** One file for [docs] and everything they use from [store]. */
export async function exportBundle(store, docs) {
  const images = {};
  const sprites = {};
  for (const doc of docs) {
    const ids = referencedImages(doc.board);
    if (doc.appearance.background) ids.add(doc.appearance.background);
    for (const id of ids) {
      if (images[id]) continue;
      const blob = await store.get("images", id);
      if (blob) images[id] = { type: blob.type, data: toBase64(new Uint8Array(await blob.arrayBuffer())) };
    }
    for (const id of referencedSprites(doc.board)) {
      if (sprites[id]) continue;
      const s = await store.get("sprites", id);
      if (s) sprites[id] = { name: s.name, data: toBase64(s.bytes) };
    }
  }
  const body = { format: FORMAT, version: FORMAT_VERSION, exported: new Date().toISOString(), boards: docs.map(docToJson), images, sprites };
  return new Blob([JSON.stringify(body)], { type: "application/json" });
}

/**
 * Reads a board file: a bundle this page wrote, or one board in the app's save format. Returns
 * {docs, images: Map id->Blob, sprites: Map id->{name, bytes}, skipped} after checking everything. Throws CodecError.
 */
export async function readBundle(file) {
  if (file.size > MAX_IMPORT_BYTES) throw new CodecError("the file is larger than 128 MB");
  let root;
  try { root = JSON.parse(await file.text()); } catch { throw new CodecError("the file is not a board file"); }
  if (root === null || typeof root !== "object" || Array.isArray(root)) throw new CodecError("the file is not a board file");
  const boards = root.format === FORMAT ? root.boards : root.schema !== undefined ? [root] : null;
  if (!Array.isArray(boards)) throw new CodecError("the file is not a board file");
  if (root.format === FORMAT && !(Number.isInteger(root.version) && root.version <= FORMAT_VERSION)) {
    throw new CodecError("the file was written by a newer version of this page");
  }
  if (boards.length > MAX_BOARDS) throw new CodecError(`more than ${MAX_BOARDS} boards in one file`);
  const docs = [];
  let skipped = 0;
  for (const b of boards) {
    try { docs.push(docFromJson(b)); } catch (e) { if (e instanceof CodecError) skipped++; else throw e; }
  }
  const images = new Map();
  const sprites = new Map();
  const imgIn = root.format === FORMAT && root.images && typeof root.images === "object" ? root.images : {};
  const sprIn = root.format === FORMAT && root.sprites && typeof root.sprites === "object" ? root.sprites : {};
  for (const [id, v] of Object.entries(imgIn)) {
    if (!ID_PATTERN.test(id) || !v || typeof v.type !== "string") continue;
    try {
      const blob = new Blob([fromBase64(v.data)], { type: v.type });
      (await decodePicture(blob)).close();
      images.set(id, blob);
    } catch { /* a bad picture is left out: its tokens show the missing-picture tile */ }
  }
  for (const [id, v] of Object.entries(sprIn)) {
    if (!ID_PATTERN.test(id) || !v) continue;
    try {
      const bytes = fromBase64(v.data);
      if (decodeSprite(bytes)) sprites.set(id, { name: cleanSpriteName(v.name), bytes });
    } catch { /* left out */ }
  }
  if (docs.length === 0) throw new CodecError(skipped ? "no board in the file could be read" : "the file holds no boards");
  return { docs, images, sprites, skipped };
}

export function cleanSpriteName(name) {
  // eslint-disable-next-line no-control-regex
  const s = typeof name === "string" ? name.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim() : "";
  return Array.from(s || "Character").slice(0, 32).join("");
}

/** Starts a download of [blob] as [name]. */
export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** A file name from a board's name: no path or reserved characters. */
export function fileName(name, ext = ".bitboard.json") {
  // eslint-disable-next-line no-control-regex
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim().slice(0, 80) || "board";
  return base + ext;
}
