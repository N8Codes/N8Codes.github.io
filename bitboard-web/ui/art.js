// The art: built-in characters, piece sets, table scenes and ground tiles (BitBoard's own PixelLab art, under art/),
// with the registries that name them, skin tones, and the player's own photos and characters. Pictures load on demand;
// [onLoad] is called as each arrives so the board can draw it.
// Registries ported from BitBoard's ui/keeper/Sprites.kt, SkinTones.kt, ui/theme/PieceSet.kt and Backdrop.kt.

import { decodeSprite } from "../core/sprite.js";

const ROOT = new URL("../art/", import.meta.url);

export const SPRITE_GROUPS = Object.freeze(["Humans", "Japan", "Goblins", "Undead", "Giants", "Beasts"]);
const SMALL = 0.5, TINY = 1 / 3, BIG = 1.5, HUGE = 1.7, PROWL = 1.4, WOLF = 1.2;
const sp = (id, name, group, size = 1, o = {}) => Object.freeze({ id, name, group, size, steady: !!o.steady, skin: !!o.skin });
/** The built-in characters, in the tray's order. Ids are folder names and save identifiers. */
export const SPRITES = Object.freeze([
  sp("english_king", "King", "Humans", 1, { skin: true }),
  sp("english_queen", "Queen", "Humans", 1, { skin: true }),
  sp("english_knight_m", "Knight", "Humans"),
  sp("english_knight_f", "Knight (woman)", "Humans", 1, { skin: true }),
  sp("english_archer_m", "Archer", "Humans", 1, { skin: true }),
  sp("english_archer_f", "Archer (woman)", "Humans", 1, { skin: true }),
  sp("samurai", "Samurai", "Japan", 1, { skin: true }),
  sp("ronin", "Ronin", "Japan", 1, { skin: true }),
  sp("ninja", "Ninja", "Japan", 1, { skin: true }),
  sp("jp_archer", "Japanese archer", "Japan", 1, { skin: true }),
  sp("emperor", "Emperor", "Japan", 1, { skin: true }),
  sp("empress", "Empress", "Japan", 1, { skin: true }),
  sp("jp_bandit", "Bandit", "Japan", 1, { skin: true }),
  sp("goblin_warrior", "Goblin", "Goblins", SMALL),
  sp("goblin_archer", "Goblin archer", "Goblins", SMALL),
  sp("goblin_shaman", "Goblin shaman", "Goblins", SMALL),
  sp("skeleton_warrior", "Skeleton", "Undead"),
  sp("skeleton_archer", "Skeleton archer", "Undead"),
  sp("zombie", "Zombie", "Undead"),
  sp("troll", "Troll", "Giants", BIG),
  sp("ogre", "Ogre", "Giants", BIG),
  sp("oni", "Oni", "Giants", BIG),
  sp("giant", "Giant", "Giants", HUGE),
  sp("giant_rat", "Giant rat", "Beasts", TINY),
  sp("wolf", "Wolf", "Beasts", WOLF, { steady: true }),
  sp("bear", "Bear", "Beasts", BIG),
  sp("bear_prowl", "Bear on all fours", "Beasts", PROWL, { steady: true }),
]);
const SPRITE_BY_ID = new Map(SPRITES.map((s) => [s.id, s]));
export const builtInSprite = (id) => SPRITE_BY_ID.get(id) ?? null;
export const spriteSize = (art) => (!art.custom && SPRITE_BY_ID.get(art.sprite)?.size) || 1;
export const hasSkin = (art) => !art.custom && !!SPRITE_BY_ID.get(art.sprite)?.skin;

/** Skin tones, Very light to Very dark, each a ramp of six shades dark to light (SkinTones.kt). */
export const SKIN_NAMES = Object.freeze(["As drawn", "Very light", "Light", "Medium-light", "Medium", "Olive", "Medium-dark", "Dark", "Very dark"]);
const RAMPS = [
  [0x9f837a, 0xbe9d90, 0xdcbaaa, 0xf5d3c2, 0xffecda, 0xffefde],
  [0x8e6b5d, 0xad8370, 0xcb9f88, 0xe4b89e, 0xf7d1b6, 0xffead1],
  [0x7a5342, 0x9a6a53, 0xb78669, 0xcf9e7e, 0xe3b795, 0xf4d0b0],
  [0x653d2b, 0x84533a, 0xa16e4e, 0xb88662, 0xcb9e79, 0xdcb693],
  [0x462e17, 0x624324, 0x7e5d37, 0x95734a, 0xaa8a60, 0xbca17a],
  [0x371605, 0x532a17, 0x6f432a, 0x86593c, 0x987051, 0xa8876a],
  [0x31150a, 0x462317, 0x593525, 0x694532, 0x7b5b46, 0x8c715c],
  [0x270b00, 0x2f1101, 0x412215, 0x513222, 0x624635, 0x735b4a],
];
export const skinSwatch = (tone) => tone >= 1 && tone <= RAMPS.length ? `#${RAMPS[tone - 1][3].toString(16).padStart(6, "0")}` : null;

/**
 * Game pieces (chess, checkers, go stones) are not offered on the web, which has no games. A board from the app that
 * holds some still opens, each piece a plain light or dark disc.
 */
export const pieceName = (kind) => kind === "crowned" ? "king checker" : kind;

/** What is drawn behind a board: a PixelLab table scene, or plain black. Ids are save identifiers. */
export const BACKDROPS = Object.freeze([
  ["walnut", "Walnut table"], ["oak", "Light oak"], ["black", "Black"], ["clouds", "Clouds"], ["space", "Deep space"],
  ["temple", "Psychedelic temple"], ["graveyard", "Haunted graveyard"], ["harvest", "Harvest farm"], ["tourney", "Tourney field"],
  ["garden", "Mountain garden"], ["alpine", "Alpine valley"], ["dunes", "Desert dunes"], ["reef", "Coral reef"],
  ["valley", "Green valley"], ["blight", "Blighted field"], ["hangar", "Starship hangar"], ["jungle", "Jungle clearing"],
  ["camp", "Field camp"], ["colosseum", "Arena floor"],
].map(([id, name]) => Object.freeze({ id, name })));
export const DEFAULT_BACKDROP = "walnut";
const SCENES = new Set(BACKDROPS.map((b) => b.id).filter((id) => id !== "black"));

export const GROUND_NAMES = Object.freeze({ GRASS: "Grass", STONE: "Stone", DIRT: "Dirt", SAND: "Sand", WATER: "Water", SNOW: "Snow", LAVA: "Lava" });
/** A 3D board's floor colours, packed ARGB. Grass is the default. */
export const FLOOR_COLOURS = Object.freeze([
  ["Grass", 0xff5e8c4a | 0], ["Earth", 0xff8a6a48 | 0], ["Sand", 0xffd8c08a | 0], ["Stone", 0xff8c8c90 | 0], ["Snow", 0xffe8eef2 | 0],
].map(([name, argb]) => Object.freeze({ name, argb })));
/** Token colours, packed ARGB (KeeperDialogs.TokenPalette). */
export const TOKEN_PALETTE = Object.freeze([
  0xffd32f2f, 0xff1976d2, 0xff388e3c, 0xfffbc02d, 0xff7b1fa2, 0xfff57c00, 0xff0097a7, 0xff5d4037, 0xff212121, 0xfffafafa,
].map((c) => c | 0));
export const SHAPE_NAMES = Object.freeze({ CIRCLE: "Circle", SQUARE: "Square", DIAMOND: "Diamond", TRIANGLE: "Triangle" });

/** A packed ARGB colour as CSS. */
export function css(argb) {
  const a = (argb >>> 24) / 255;
  return `rgba(${(argb >>> 16) & 255},${(argb >>> 8) & 255},${argb & 255},${a.toFixed(3)})`;
}
export const luminance = (argb) => (0.2126 * ((argb >>> 16) & 255) + 0.7152 * ((argb >>> 8) & 255) + 0.0722 * (argb & 255)) / 255;

const FACING_FILE = { S: "south", E: "east", N: "north", W: "west" };
const STRAIGHT = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
/** A diagonal draws as the next straight facing clockwise. */
export const straightOf = (f) => { const i = STRAIGHT.indexOf(f); return STRAIGHT[i % 2 === 1 ? (i + 1) % 8 : i]; };

/**
 * Where a figure stands in its frame: the box of the pixels it shows and the middle of its feet (its lowest tenth), so
 * a frame's empty margin never makes one figure larger than another.
 */
export function figureMetrics(data, width, height) {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3] === 0) continue;
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    if (y > bottom) bottom = y;
  }
  if (right < 0) return null;
  const feetFrom = bottom - Math.max(1, Math.floor((bottom - top + 1) / 10)) + 1;
  let fl = width, fr = -1;
  for (let y = feetFrom; y <= bottom; y++) for (let x = left; x <= right; x++) {
    if (data[(y * width + x) * 4 + 3] === 0) continue;
    if (x < fl) fl = x;
    if (x > fr) fr = x;
  }
  return { left, top, width: right + 1 - left, height: bottom + 1 - top, feetMid: (fl + fr + 1) / 2 };
}

function pixelsOf(image) {
  const c = new OffscreenCanvas(image.width, image.height);
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, image.width, image.height);
}

function canvasOf(imageData) {
  const c = new OffscreenCanvas(imageData.width, imageData.height);
  c.getContext("2d").putImageData(imageData, 0, 0);
  return c;
}

/** A frame ready to draw: the picture and its figure box. */
function framed(image, data) {
  return { image, metrics: figureMetrics(data.data, data.width, data.height) };
}

export class Art {
  constructor(store, onLoad) {
    this.store = store;
    this.onLoad = onLoad;
    this.files = new Map(); // path -> ImageBitmap | null (failed) ; pending in this.loading
    this.loading = new Set();
    this.frames = new Map(); // key -> framed | null
    this.photos = new Map(); // imageId -> ImageBitmap | null
    this.customs = new Map(); // spriteId -> {frames: {facing: framed}} | null
    this.warmed = new Set(); // sprite/skin keys whose four facings have been asked for
  }

  /**
   * Asks for all four facings of a built-in character on the board at once (and its skin masks), so the first turn of
   * it or of the board never shows a grey disc while that facing's picture is still on its way.
   */
  warm(art) {
    if (art.custom || !SPRITE_BY_ID.has(art.sprite)) return;
    const skin = art.skin > 0 && hasSkin(art);
    const key = `${art.sprite}/${skin ? 1 : 0}`;
    if (this.warmed.has(key)) return;
    this.warmed.add(key);
    for (const name of Object.values(FACING_FILE)) {
      this.file(`sprites/${art.sprite}/${name}.png`);
      if (skin) this.file(`skin/${art.sprite}/${name}.png`);
    }
  }

  /** The picture at [path] under art/, or undefined while it loads, or null when it failed. */
  file(path) {
    if (this.files.has(path)) return this.files.get(path);
    if (!this.loading.has(path)) {
      this.loading.add(path);
      const img = new Image();
      img.decoding = "async";
      img.onload = async () => {
        try { this.files.set(path, await createImageBitmap(img)); } catch { this.files.set(path, null); }
        this.loading.delete(path);
        this.onLoad();
      };
      img.onerror = () => { this.files.set(path, null); this.loading.delete(path); this.onLoad(); };
      img.src = new URL(path, ROOT).href;
    }
    return undefined;
  }

  scene(backdrop) { return SCENES.has(backdrop) ? this.file(`scenes/${backdrop}.png`) : null; }
  groundTop(ground) { return this.file(`terrain/${ground.toLowerCase()}/top.png`); }
  groundSide(ground) { return this.file(`terrain/${ground.toLowerCase()}/side.png`); }

  /** A character's frame for [facing], with its figure box: undefined while loading, null when it has none. */
  frame(art, facing) {
    const straight = straightOf(facing);
    if (art.custom) {
      const set = this.#custom(art.sprite);
      if (!set) return set;
      return set.frames[facing] ?? set.frames[straight] ?? null;
    }
    const key = `${art.sprite}/${straight}/${art.skin}`;
    if (this.frames.has(key)) return this.frames.get(key);
    const base = this.file(`sprites/${art.sprite}/${FACING_FILE[straight]}.png`);
    if (base === undefined) return undefined;
    if (base === null) { this.frames.set(key, null); return null; }
    let data = pixelsOf(base);
    if (art.skin > 0 && hasSkin(art)) {
      const mask = this.file(`skin/${art.sprite}/${FACING_FILE[straight]}.png`);
      if (mask === undefined) return undefined;
      if (mask && mask.width === base.width && mask.height === base.height) data = recolour(data, pixelsOf(mask), art.skin);
    }
    const result = framed(art.skin > 0 ? canvasOf(data) : base, data);
    this.frames.set(key, result);
    return result;
  }

  #custom(id) {
    if (this.customs.has(id)) return this.customs.get(id);
    this.customs.set(id, undefined);
    this.store.get("sprites", id).then((rec) => {
      const set = rec && decodeSprite(rec.bytes);
      this.customs.set(id, set ? { frames: Object.fromEntries(Object.entries(set.frames).map(([f, fr]) => {
        const data = new ImageData(new Uint8ClampedArray(argbToRgba(fr.argb)), fr.width, fr.height);
        return [f, framed(canvasOf(data), data)];
      })) } : null);
      this.onLoad();
    }, () => { this.customs.set(id, null); this.onLoad(); });
    return undefined;
  }

  /** The player's photo [id]: undefined while loading, null when missing. */
  photo(id) {
    if (this.photos.has(id)) return this.photos.get(id);
    this.photos.set(id, undefined);
    this.store.get("images", id).then(async (blob) => {
      try { this.photos.set(id, blob ? await createImageBitmap(blob) : null); } catch { this.photos.set(id, null); }
      this.onLoad();
    }, () => { this.photos.set(id, null); this.onLoad(); });
    return undefined;
  }

  /** Reads photos and characters from [store] from now on: a guest's come from the host, not this browser. */
  useStore(store) {
    if (store === this.store) return;
    this.store = store;
    this.photos.clear();
    this.customs.clear();
  }

  /** Forget a photo or character so it is read again, after it was added or replaced. */
  forget(id) { this.photos.delete(id); this.customs.delete(id); }
}

/** [data] with the mask's pixels painted from tone [tone]'s ramp: the mask's red channel holds the level times 51. */
export function recolour(data, mask, tone) {
  const ramp = RAMPS[tone - 1];
  if (!ramp || mask.data.length !== data.data.length) return data;
  const out = new ImageData(new Uint8ClampedArray(data.data), data.width, data.height);
  const d = out.data, m = mask.data;
  for (let i = 0; i < d.length; i += 4) {
    if (m[i + 3] === 0 || d[i + 3] === 0) continue;
    const rgb = ramp[Math.min(5, Math.max(0, Math.floor((m[i] + 25) / 51)))];
    d[i] = rgb >>> 16; d[i + 1] = (rgb >>> 8) & 255; d[i + 2] = rgb & 255;
  }
  return out;
}

export function argbToRgba(argb) {
  const out = new Uint8Array(argb.length * 4);
  for (let i = 0; i < argb.length; i++) {
    const c = argb[i];
    out[i * 4] = (c >>> 16) & 255; out[i * 4 + 1] = (c >>> 8) & 255; out[i * 4 + 2] = c & 255; out[i * 4 + 3] = c >>> 24;
  }
  return out;
}

export function rgbaToArgb(rgba) {
  const out = new Uint32Array(rgba.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = ((rgba[i * 4 + 3] << 24) | (rgba[i * 4] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4 + 2]) >>> 0;
  return out;
}
