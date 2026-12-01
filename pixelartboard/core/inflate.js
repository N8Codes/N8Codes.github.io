// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 N. W. Heard
// zlib inflate that stops where Python's zlib.decompressobj().decompress(data, limit) stops, so the browser opens
// exactly the PNGs the desktop app opens. The built-in DecompressionStream can't: it throws away its output on
// a truncated stream or junk after the end, where zlib just returns what it decoded. Like zlib it:
//   - returns at most `limit` bytes, stopping at the first byte that wouldn't fit (an error after it is never seen);
//   - returns what it has, without an error, when the input runs out (the PNG decoder reports the short rows);
//   - ignores anything after the stream and its checksum;
//   - refuses what zlib refuses: bad header, preset dictionary, bad block type, stored length mismatch,
//     over-subscribed or incomplete code sets, bad repeat, missing end-of-block code, invalid codes, distances
//     before the start, and a wrong Adler-32 when the stream ends below the limit.

export class InflateError extends Error {}

const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163,
  195, 227, 258];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049,
  3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CLORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

class OutOfInput extends Error {}
class Full extends Error {}

/** Canonical Huffman table from code lengths, checked as zlib's inflate_table checks it. */
function table(lens, kind) {
  const count = new Uint16Array(16);
  for (const l of lens) count[l]++;
  let max = 15;
  while (max >= 1 && count[max] === 0) max--;
  if (max === 0) {
    // no codes: zlib makes a table that is invalid if used; only distances may be empty
    if (kind !== "dist") throw new InflateError(kind === "code" ? "invalid code lengths set" : "invalid literal/lengths set");
    return { count, symbol: new Uint16Array(0), max: 1 }; // zlib: one bit, then an invalid code
  }
  let left = 1;
  for (let len = 1; len <= 15; len++) {
    left = (left << 1) - count[len];
    if (left < 0) throw new InflateError(kind === "code" ? "invalid code lengths set"
      : kind === "dist" ? "invalid distances set" : "invalid literal/lengths set");
  }
  if (left > 0 && (kind === "code" || max !== 1)) {
    throw new InflateError(kind === "code" ? "invalid code lengths set"
      : kind === "dist" ? "invalid distances set" : "invalid literal/lengths set");
  }
  const offs = new Uint16Array(16);
  for (let len = 1; len < 15; len++) offs[len + 1] = offs[len] + count[len];
  const symbol = new Uint16Array(lens.length);
  for (let s = 0; s < lens.length; s++) if (lens[s]) symbol[offs[lens[s]]++] = s;
  return { count, symbol, max };
}

/** Inflate a zlib stream. Returns a Uint8Array of at most `limit` bytes. */
export function inflate(src, limit) {
  const out = new Uint8Array(limit);
  let n = 0, pos = 0, bitbuf = 0, bitcnt = 0;

  const bits = (need) => {
    while (bitcnt < need) {
      if (pos >= src.length) throw new OutOfInput();
      bitbuf |= src[pos++] << bitcnt;
      bitcnt += 8;
    }
    const v = bitbuf & ((1 << need) - 1);
    bitbuf >>>= need;
    bitcnt -= need;
    return v;
  };
  const decode = (t, kind) => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len <= t.max; len++) { // past the longest code: an unused (invalid) code, as in zlib
      code |= bits(1);
      const c = t.count[len];
      if (code - c < first) return t.symbol[index + (code - first)];
      index += c;
      first = (first + c) << 1;
      code <<= 1;
    }
    throw new InflateError(kind === "dist" ? "invalid distance code" : "invalid literal/length code");
  };
  // like zlib, stop only when a byte has to be written and there is no room: everything that needs no output
  // space (the next code, an end-of-block, the next block header, the Adler-32) is still read and checked
  const put = (b) => {
    if (n === limit) throw new Full();
    out[n++] = b;
  };

  try {
    const cmf = bits(8), flg = bits(8);
    if (((cmf << 8) | flg) % 31) throw new InflateError("incorrect header check");
    if ((cmf & 15) !== 8) throw new InflateError("unknown compression method");
    if ((cmf >> 4) > 7) throw new InflateError("invalid window size");
    if (flg & 32) throw new InflateError("need dictionary");
    let last = 0;
    while (!last) {
      last = bits(1);
      const type = bits(2);
      if (type === 0) {
        bitbuf = 0; bitcnt = 0; // to a byte boundary
        const len = bits(16), nlen = bits(16);
        if (len !== (~nlen & 0xffff)) throw new InflateError("invalid stored block lengths");
        for (let i = 0; i < len; i++) put(bits(8));
        continue;
      }
      if (type === 3) throw new InflateError("invalid block type");
      let lit, dist;
      if (type === 1) {
        const l = new Uint8Array(288);
        l.fill(8, 0, 144); l.fill(9, 144, 256); l.fill(7, 256, 280); l.fill(8, 280, 288);
        lit = table(l, "lit");
        dist = table(new Uint8Array(32).fill(5), "fixed"); // 30 and 31 are invalid when used
      } else {
        const nlen = bits(5) + 257, ndist = bits(5) + 1, ncode = bits(4) + 4;
        if (nlen > 286 || ndist > 30) throw new InflateError("too many length or distance symbols");
        const cl = new Uint8Array(19);
        for (let i = 0; i < ncode; i++) cl[CLORDER[i]] = bits(3);
        const ct = table(cl, "code");
        const lens = new Uint8Array(nlen + ndist);
        for (let i = 0; i < nlen + ndist;) {
          const sym = decode(ct, "code");
          if (sym < 16) { lens[i++] = sym; continue; }
          let val = 0, rep;
          if (sym === 16) {
            if (i === 0) throw new InflateError("invalid bit length repeat");
            val = lens[i - 1];
            rep = 3 + bits(2);
          } else rep = sym === 17 ? 3 + bits(3) : 11 + bits(7);
          if (i + rep > nlen + ndist) throw new InflateError("invalid bit length repeat");
          while (rep--) lens[i++] = val;
        }
        if (lens[256] === 0) throw new InflateError("invalid code -- missing end-of-block");
        lit = table(lens.subarray(0, nlen), "lit");
        dist = table(lens.subarray(nlen), "dist");
      }
      for (;;) {
        const sym = decode(lit, "lit");
        if (sym < 256) { put(sym); continue; }
        if (sym === 256) break;
        if (sym > 285) throw new InflateError("invalid literal/length code");
        const len = LBASE[sym - 257] + bits(LEXT[sym - 257]);
        const ds = decode(dist, "dist");
        if (ds > 29) throw new InflateError("invalid distance code");
        const d = DBASE[ds] + bits(DEXT[ds]);
        if (d > n) throw new InflateError("invalid distance too far back");
        for (let i = 0; i < len; i++) put(out[n - d]);
      }
    }
    // the stream ended below the limit: zlib checks the Adler-32 that follows, when it is all there
    bitbuf = 0; bitcnt = 0;
    const want = ((bits(8) << 24) | (bits(8) << 16) | (bits(8) << 8) | bits(8)) >>> 0;
    let a = 1, b = 0;
    for (let i = 0; i < n; i++) { a = (a + out[i]) % 65521; b = (b + a) % 65521; }
    if ((((b << 16) | a) >>> 0) !== want) throw new InflateError("incorrect data check");
  } catch (e) {
    if (!(e instanceof OutOfInput || e instanceof Full)) throw e;
  }
  return out.subarray(0, n);
}
