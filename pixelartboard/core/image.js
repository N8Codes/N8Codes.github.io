// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 N. W. Heard
// Port of pixelartboard/image.py. RGBA pixel buffer and colour helpers. Colours are [r, g, b, a] arrays; any
// a == 0 counts as transparent. A point is the integer y * width + x.

export const CLEAR = Object.freeze([0, 0, 0, 0]);

/** Equal colours; every fully transparent pixel is the same 'colour'. */
export function same(a, b) {
  return (a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3]) || (a[3] === 0 && b[3] === 0);
}

const h2 = (v) => v.toString(16).padStart(2, "0");

/** 'rrggbb' for opaque colours, 'rrggbbaa' otherwise (no '#'). */
export function toHex(c) {
  const s = h2(c[0]) + h2(c[1]) + h2(c[2]);
  return c[3] === 255 ? s : s + h2(c[3]);
}

// Python's str.isspace() set, which is also what `\s` matches in a Python str pattern (JS differs: it has
// and lacks \x1c-\x1f and \x85).
export const PY_WS = "\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const STRIP = new RegExp(`^[${PY_WS}]+|[${PY_WS}]+$`, "g");
/** Python's str.strip(). */
export const pyStrip = (s) => s.replace(STRIP, "");

/** Accept '#rgb', 'rgb', 'rrggbb' or 'rrggbbaa' (with or without '#'). null when it is not a colour. */
export function parseHex(text) {
  let t = pyStrip(text).replace(/^#+/, "").toLowerCase();
  if (t.length === 3) t = [...t].map((ch) => ch + ch).join("");
  if ((t.length !== 6 && t.length !== 8) || !/^[0-9a-f]+$/.test(t)) return null;
  const v = [];
  for (let i = 0; i < t.length; i += 2) v.push(parseInt(t.slice(i, i + 2), 16));
  return [v[0], v[1], v[2], v.length === 4 ? v[3] : 255];
}

/** Python tuple order for colours (used to break ties in colour counts). */
export function cmpColour(a, b) {
  for (let i = 0; i < 4; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

export class Image {
  constructor(width, height, data = null) {
    this.width = width;
    this.height = height;
    this.data = data ? Uint8Array.from(data) : new Uint8Array(width * height * 4);
    if (this.data.length !== width * height * 4) throw new Error("pixel buffer does not match width x height x 4");
  }

  inside(x, y) { return x >= 0 && x < this.width && y >= 0 && y < this.height; }

  /** The colour at point p (y * width + x). */
  get(p) {
    const i = p * 4, d = this.data;
    return [d[i], d[i + 1], d[i + 2], d[i + 3]];
  }

  set(p, c) {
    this.data.set(c[3] === 0 ? CLEAR : c, p * 4);
  }

  copy() { return new Image(this.width, this.height, this.data); }

  equals(o) {
    if (this.width !== o.width || this.height !== o.height) return false;
    const a = this.data, b = o.data;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  /** Visible colours, most used first (ties broken by colour so the order is stable): [[rgba, count], ...]. */
  colourCounts() {
    const d = this.data, cnt = new Map();
    for (let i = 0; i < d.length; i += 4) {
      if (!d[i + 3]) continue;
      const k = ((d[i] << 24) | (d[i + 1] << 16) | (d[i + 2] << 8) | d[i + 3]) >>> 0;
      cnt.set(k, (cnt.get(k) || 0) + 1);
    }
    return sortCounts([...cnt].map(([k, n]) => [[k >>> 24, (k >>> 16) & 255, (k >>> 8) & 255, k & 255], n]));
  }

  /** Net per-pixel change from `original`: Map<point, new colour>. Transparent pixels compare equal. */
  diffFrom(original) {
    const out = new Map(), a = original.data, b = this.data;
    for (let i = 0; i < b.length; i += 4) {
      if ((a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3])
          && !(a[i + 3] === 0 && b[i + 3] === 0)) out.set(i / 4, [b[i], b[i + 1], b[i + 2], b[i + 3]]);
    }
    return out;
  }
}

export function sortCounts(items) {
  return items.sort((x, y) => y[1] - x[1] || cmpColour(x[0], y[0]));
}
