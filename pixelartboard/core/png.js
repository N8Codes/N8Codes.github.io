// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 N. W. Heard
// Port of pixelartboard/png.py. Decodes non-interlaced PNGs: greyscale, RGB, palette (with tRNS), grey+alpha and
// RGBA at bit depth 8 (palette and greyscale also at 1, 2 and 4). Always returns 8-bit RGBA. Writes 8-bit RGBA.
// 16-bit and interlaced files are refused with PngError rather than guessed at, and so are images over
// MAX_PIXELS. Pixels never pass through a canvas: a canvas premultiplies alpha and colour-manages the image.

import { inflate, InflateError } from "./inflate.js";

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
export const MAX_SIDE = 16384;
export const MAX_PIXELS = 4096 * 4096;
const COLOUR_NAMES = { 0: "greyscale", 2: "RGB", 3: "palette", 4: "greyscale+alpha", 6: "RGBA" };

/** The file is not a PNG this module can read. */
export class PngError extends Error {}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes, crc = 0) {
  let c = ~crc >>> 0;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

const u32 = (d, i) => ((d[i] << 24) | (d[i + 1] << 16) | (d[i + 2] << 8) | d[i + 3]) >>> 0;

/** Python's repr() of a bytes object, for the "truncated b'IDAT' chunk" message. */
function bytesRepr(b) {
  const s = String.fromCharCode(...b);
  const q = s.includes("'") && !s.includes('"') ? '"' : "'";
  let out = "";
  for (const ch of s) {
    const c = ch.charCodeAt(0);
    if (ch === q || ch === "\\") out += "\\" + ch;
    else if (ch === "\t") out += "\\t";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (c < 32 || c >= 127) out += "\\x" + c.toString(16).padStart(2, "0");
    else out += ch;
  }
  return "b" + q + out + q;
}

function* chunks(data) {
  for (let i = 0; i < 8; i++) if (data[i] !== SIGNATURE[i]) throw new PngError("not a PNG file (bad signature)");
  let pos = 8;
  while (pos + 8 <= data.length) {
    const length = u32(data, pos);
    const ctype = data.subarray(pos + 4, pos + 8);
    const body = data.subarray(pos + 8, Math.min(data.length, pos + 8 + length));
    const crcBytes = data.subarray(Math.min(data.length, pos + 8 + length), Math.min(data.length, pos + 12 + length));
    if (body.length !== length || crcBytes.length !== 4) throw new PngError(`truncated ${bytesRepr(ctype)} chunk`);
    if (crc32(body, crc32(ctype)) !== u32(crcBytes, 0)) {
      throw new PngError(`bad CRC in ${String.fromCharCode(...ctype)} chunk`);
    }
    const name = String.fromCharCode(...ctype);
    yield [name, body];
    if (name === "IEND") return;
    pos += 12 + length;
  }
  throw new PngError("missing IEND chunk");
}

function paeth(a, b, c) {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function unfilter(raw, height, stride, bpp) {
  const out = new Uint8Array(height * stride);
  let prev = new Uint8Array(stride), pos = 0;
  for (let y = 0; y < height; y++) {
    if (pos + 1 + stride > raw.length) throw new PngError("image data is truncated");
    const ftype = raw[pos];
    const row = out.subarray(y * stride, (y + 1) * stride);
    row.set(raw.subarray(pos + 1, pos + 1 + stride));
    pos += 1 + stride;
    if (ftype === 1) {
      for (let i = bpp; i < stride; i++) row[i] = (row[i] + row[i - bpp]) & 255;
    } else if (ftype === 2) {
      for (let i = 0; i < stride; i++) row[i] = (row[i] + prev[i]) & 255;
    } else if (ftype === 3) {
      for (let i = 0; i < stride; i++) row[i] = (row[i] + (((i >= bpp ? row[i - bpp] : 0) + prev[i]) >> 1)) & 255;
    } else if (ftype === 4) {
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? row[i - bpp] : 0, c = i >= bpp ? prev[i - bpp] : 0;
        row[i] = (row[i] + paeth(a, prev[i], c)) & 255;
      }
    } else if (ftype !== 0) {
      throw new PngError(`unknown filter type ${ftype} on row ${y}`);
    }
    prev = row;
  }
  return out;
}

/** Decode PNG bytes (Uint8Array) to { width, height, rgba, colourType, bitDepth, sourceFormat }. */
export function decode(data) {
  let ihdr = null, palette = new Uint8Array(0), trns = null;
  const idat = [];
  for (const [ctype, body] of chunks(data)) {
    if (ctype === "IHDR") {
      if (body.length !== 13) throw new PngError("bad IHDR");
      ihdr = [u32(body, 0), u32(body, 4), body[8], body[9], body[10], body[11], body[12]];
    } else if (ctype === "PLTE") palette = body;
    else if (ctype === "tRNS") trns = body;
    else if (ctype === "IDAT") idat.push(body);
  }
  if (ihdr === null) throw new PngError("missing IHDR");
  const [width, height, depth, ct, comp, filt, interlace] = ihdr;
  if (!(ct in CHANNELS)) throw new PngError(`unknown colour type ${ct}`);
  if (interlace) throw new PngError("interlaced PNGs are not supported; re-save it without interlacing");
  if (depth === 16) throw new PngError("16-bit PNGs are not supported; re-save it as 8-bit");
  const allowed = ct === 0 || ct === 3 ? [1, 2, 4, 8] : [8];
  if (!allowed.includes(depth) || comp || filt) throw new PngError(`unsupported PNG (${depth}-bit ${COLOUR_NAMES[ct]})`);
  if (width === 0 || height === 0) {
    throw new PngError(`the header says the image is ${width}x${height}, which has no pixels`);
  }
  if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) {
    throw new PngError(`image too large to edit here (${width}x${height}; the limit is ${Math.floor(MAX_PIXELS / 1e6)} `
      + "megapixels)");
  }
  const channels = CHANNELS[ct];
  const stride = Math.floor((width * channels * depth + 7) / 8);
  const bpp = Math.max(1, Math.floor(channels * depth / 8));
  let all = idat.length === 1 ? idat[0] : new Uint8Array(idat.reduce((n, b) => n + b.length, 0));
  if (idat.length !== 1) { let o = 0; for (const b of idat) { all.set(b, o); o += b.length; } }
  let raw;
  try {
    raw = inflate(all, height * (stride + 1)); // never more than the header says (decompression bombs)
  } catch (e) {
    if (e instanceof InflateError) throw new PngError(`corrupt image data: ${e.message}`);
    throw e;
  }
  const px = unfilter(raw, height, stride, bpp);
  const n = width * height, rgba = new Uint8Array(n * 4);
  if (ct === 6) {
    rgba.set(px);
  } else if (ct === 2) {
    const key = trns && trns.length === 6 ? [(trns[0] << 8) | trns[1], (trns[2] << 8) | trns[3], (trns[4] << 8) | trns[5]]
      : null;
    for (let i = 0; i < n; i++) {
      const r = px[3 * i], g = px[3 * i + 1], b = px[3 * i + 2];
      rgba[4 * i] = r; rgba[4 * i + 1] = g; rgba[4 * i + 2] = b;
      rgba[4 * i + 3] = key && r === key[0] && g === key[1] && b === key[2] ? 0 : 255;
    }
  } else if (ct === 4) {
    for (let i = 0; i < n; i++) {
      rgba[4 * i] = rgba[4 * i + 1] = rgba[4 * i + 2] = px[2 * i];
      rgba[4 * i + 3] = px[2 * i + 1];
    }
  } else {
    let tbl;
    if (ct === 3) {
      if (!palette.length || palette.length % 3) throw new PngError("palette PNG without a valid PLTE chunk");
      tbl = [];
      for (let i = 0; i < palette.length / 3; i++) {
        tbl.push([palette[3 * i], palette[3 * i + 1], palette[3 * i + 2], trns && i < trns.length ? trns[i] : 255]);
      }
    } else {
      const scale = Math.floor(255 / ((1 << depth) - 1));
      const key = trns && trns.length === 2 ? (trns[0] << 8) | trns[1] : null;
      tbl = [];
      for (let v = 0; v < 1 << depth; v++) tbl.push([v * scale, v * scale, v * scale, v === key ? 0 : 255]);
    }
    const per = 8 / depth, mask = (1 << depth) - 1;
    let o = 0;
    for (let y = 0; y < height; y++) {
      const row = px.subarray(y * stride, (y + 1) * stride);
      for (let x = 0; x < width; x++) {
        const v = depth === 8 ? row[x] : (row[Math.floor(x / per)] >> (8 - depth * ((x % per) + 1))) & mask;
        if (v >= tbl.length) throw new PngError(`palette index ${v} out of range`);
        rgba.set(tbl[v], o);
        o += 4;
      }
    }
  }
  return { width, height, rgba, colourType: ct, bitDepth: depth, sourceFormat: `${depth}-bit ${COLOUR_NAMES[ct]}` };
}

function chunk(type, body) {
  const out = new Uint8Array(12 + body.length), dv = new DataView(out.buffer);
  dv.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  dv.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
  return out;
}

/** 8-bit RGBA PNG with unfiltered rows (smaller and faster for flat-colour pixel art). Async: it uses the
 * built-in CompressionStream. Returns a Uint8Array. */
export async function encode(width, height, rgba) {
  if (rgba.length !== width * height * 4) throw new Error("pixel buffer does not match width x height x 4");
  const stride = width * 4, raw = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const z = new Uint8Array(await new Response(new Blob([raw]).stream()
    .pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const parts = [Uint8Array.from(SIGNATURE), chunk("IHDR", ihdr), chunk("IDAT", z), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
