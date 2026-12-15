// Imported characters: cutting a picked picture into facings, checking it is pixel art, and the BBS1 byte format the
// app stores and sends them in. Raw pixels, never an image file, so no image decoder ever reads bytes another device
// chose. Ported from BitBoard's core/keeper/SpritePixels.kt and SpriteCodec.kt.
//
// A frame is {width, height, argb: Uint32Array} with every fully clear pixel stored as 0. ARGB is unsigned here.

export const MIN_SIDE = 8;
export const MAX_SIDE = 128;
export const MAX_COLOURS = 256;
export const ORDER = Object.freeze(["S", "E", "N", "W", "SE", "NE", "NW", "SW"]);
export const LAYOUTS = Object.freeze({ ONE: [1, 1], ROW: [4, 1], COLUMN: [1, 4], GRID: [2, 2] });
/** In assemble, west as east flipped. */
export const MIRROR = -1;

const MAGIC = [0x42, 0x42, 0x53, 0x31]; // "BBS1"
const HEADER = 9;
export const MAX_BYTES = HEADER + MAX_COLOURS * 4 + 8 * MAX_SIDE * MAX_SIDE;

export function frame(width, height, argb) {
  if (width < MIN_SIDE || width > MAX_SIDE || height < MIN_SIDE || height > MAX_SIDE) throw new RangeError("frame size");
  if (argb.length !== width * height) throw new RangeError("pixel count");
  const px = new Uint32Array(argb.length);
  for (let i = 0; i < px.length; i++) px[i] = argb[i] >>> 24 === 0 ? 0 : argb[i] >>> 0;
  return Object.freeze({ width, height, argb: px });
}

export function mirrored(f) {
  const out = new Uint32Array(f.argb.length);
  for (let i = 0; i < out.length; i++) out[i] = f.argb[Math.floor(i / f.width) * f.width + (f.width - 1 - (i % f.width))];
  return frame(f.width, f.height, out);
}

/** Every colour [frames] use, in the order first met. */
export function palette(frames) {
  const seen = new Set();
  for (const f of frames) for (const c of f.argb) seen.add(c);
  return [...seen];
}

const problemFor = (w, h) => w > MAX_SIDE || h > MAX_SIDE ? "TOO_LARGE" : w < MIN_SIDE || h < MIN_SIDE ? "TOO_SMALL" : null;

export const PROBLEM_TEXT = Object.freeze({
  TOO_LARGE: `Each frame must be at most ${MAX_SIDE} pixels a side.`,
  TOO_SMALL: `Each frame must be at least ${MIN_SIDE} pixels a side.`,
  MIXED_SIZES: "The four pictures must all be the same size.",
  TOO_MANY_COLOURS: `More than ${MAX_COLOURS} colours: that looks like a photo, not pixel art.`,
});

function colourCheck(frames) {
  return palette(frames).length > MAX_COLOURS ? { problem: "TOO_MANY_COLOURS" } : { frames };
}

/** A [width] by [height] sheet cut into frames laid out as [layout] (a LAYOUTS entry), in reading order. */
export function cut(width, height, argb, layout) {
  const [across, down] = layout;
  const w = Math.floor(width / across), h = Math.floor(height / down);
  const p = problemFor(w, h);
  if (p) return { problem: p };
  const frames = [];
  for (let fy = 0; fy < down; fy++) for (let fx = 0; fx < across; fx++) {
    const px = new Uint32Array(w * h);
    for (let i = 0; i < px.length; i++) px[i] = argb[(fy * h + Math.floor(i / w)) * width + fx * w + (i % w)];
    frames.push(frame(w, h, px));
  }
  return colourCheck(frames);
}

/** The layout names a picture cuts into evenly with frames of an allowed size, the nearest-square frames first. */
export function layoutsFor(width, height) {
  return Object.entries(LAYOUTS)
    .filter(([, [a, d]]) => width % a === 0 && height % d === 0 && !problemFor(width / a, height / d))
    .sort(([, [a1, d1]], [, [a2, d2]]) => {
      const r = (a, d) => { const w = width / a, h = height / d; return Math.max(w, h) / Math.min(w, h); };
      return r(a1, d1) - r(a2, d2);
    })
    .map(([name]) => name);
}

/** Separate pictures as frames, in the order picked: [{width, height, argb}]. */
export function framesOf(pictures) {
  const first = pictures[0];
  if (pictures.some((p) => p.width !== first.width || p.height !== first.height)) return { problem: "MIXED_SIZES" };
  const p = problemFor(first.width, first.height);
  if (p) return { problem: p };
  return colourCheck(pictures.map((x) => frame(x.width, x.height, x.argb)));
}

/** A set of four facings: for each, the index of the frame it shows, or MIRROR for a west made by flipping east. */
export function assemble(frames, south, east, north, west) {
  const e = frames[east];
  return makeSet({ S: frames[south], E: e, N: frames[north], W: west === MIRROR ? mirrored(e) : frames[west] });
}

export function makeSet(frames) {
  const keys = Object.keys(frames);
  const four = keys.length === 4 && ["S", "E", "N", "W"].every((k) => k in frames);
  const eight = keys.length === 8 && ORDER.every((k) => k in frames);
  if (!four && !eight) throw new RangeError("four or eight facings");
  const list = Object.values(frames);
  if (!list.every((f) => f.width === list[0].width && f.height === list[0].height)) throw new RangeError("one size");
  if (palette(list).length > MAX_COLOURS) throw new RangeError("too many colours");
  return Object.freeze({ frames: Object.freeze({ ...frames }), width: list[0].width, height: list[0].height });
}

export function encodeSprite(set) {
  const order = ORDER.filter((f) => f in set.frames);
  const pal = palette(order.map((f) => set.frames[f]));
  const index = new Map(pal.map((c, i) => [c, i]));
  const px = set.width * set.height;
  const out = new Uint8Array(HEADER + pal.length * 4 + order.length * px);
  out.set(MAGIC);
  out[4] = order.length; out[5] = set.width; out[6] = set.height; out[7] = pal.length >> 8; out[8] = pal.length & 0xff;
  let p = HEADER;
  for (const c of pal) { out[p++] = c >>> 24; out[p++] = (c >>> 16) & 0xff; out[p++] = (c >>> 8) & 0xff; out[p++] = c & 0xff; }
  for (const f of order) for (const c of set.frames[f].argb) out[p++] = index.get(c);
  return out;
}

/** A sprite set from BBS1 bytes, or null for anything else. Every field is checked before anything is allocated. */
export function decodeSprite(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < HEADER || bytes.length > MAX_BYTES) return null;
  for (let i = 0; i < 4; i++) if (bytes[i] !== MAGIC[i]) return null;
  const count = bytes[4], w = bytes[5], h = bytes[6], colours = (bytes[7] << 8) | bytes[8];
  if (count !== 4 && count !== 8) return null;
  if (w < MIN_SIDE || w > MAX_SIDE || h < MIN_SIDE || h > MAX_SIDE) return null;
  if (colours < 1 || colours > MAX_COLOURS) return null;
  if (bytes.length !== HEADER + colours * 4 + count * w * h) return null;
  let p = HEADER;
  const pal = new Uint32Array(colours);
  for (let i = 0; i < colours; i++, p += 4) pal[i] = ((bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3]) >>> 0;
  const frames = {};
  for (const facing of ORDER.slice(0, count)) {
    const argb = new Uint32Array(w * h);
    for (let i = 0; i < argb.length; i++) {
      const k = bytes[p++];
      if (k >= colours) return null;
      argb[i] = pal[k];
    }
    frames[facing] = frame(w, h, argb);
  }
  return makeSet(frames);
}
