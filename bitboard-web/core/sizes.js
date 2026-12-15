// Board sizes offered when a board is made, and the 2D view turned a quarter at a time.
// Ported from BitBoard's core/keeper/BoardSizes.kt and ViewTurn.kt, with sizes past the app's 64 for big screens.

import { APP_MAX_CELLS, MAX_CELLS, MIN_CELLS, turned } from "./limits.js";
import { cellsAt, footprintOf, isSingle, makeBoard, makeToken } from "./board.js";

function preset(id, rw, rh, cols, rows, iw, ih, name = null) {
  if (cols * rh !== rows * rw || iw * rows !== ih * cols) throw new RangeError(`preset ${id}`);
  return Object.freeze({ id, ratio: `${rw}:${rh}`, rw, rh, cols, rows, imageWidth: iw, imageHeight: ih, name, webOnly: cols > APP_MAX_CELLS || rows > APP_MAX_CELLS });
}

/** Smallest to largest within each shape; landscape shapes, then portrait. Width comes first, as for an image. */
export const PRESETS = Object.freeze([
  preset("square-18", 1, 1, 18, 18, 1080, 1080),
  preset("square-32", 1, 1, 32, 32, 2048, 2048),
  preset("square-64", 1, 1, 64, 64, 4096, 4096),
  preset("square-96", 1, 1, 96, 96, 5760, 5760),
  preset("square-128", 1, 1, 128, 128, 7680, 7680),
  preset("4x3-16", 4, 3, 16, 12, 1024, 768),
  preset("4x3-32", 4, 3, 32, 24, 2048, 1536),
  preset("3x2-30", 3, 2, 30, 20, 1800, 1200),
  preset("3x2-48", 3, 2, 48, 32, 3072, 2048),
  preset("16x9-32", 16, 9, 32, 18, 1920, 1080, "Full HD"),
  preset("16x9-48", 16, 9, 48, 27, 2560, 1440, "2K"),
  preset("16x9-64", 16, 9, 64, 36, 3840, 2160, "4K"),
  preset("16x9-128", 16, 9, 128, 72, 7680, 4320, "8K"),
  preset("3x4-24", 3, 4, 24, 32, 1536, 2048),
  preset("9x16-18", 9, 16, 18, 32, 1080, 1920),
]);

/** A 3D board's square sizes, in blocks a side, when no map picture is its floor. */
export const BLOCK_SIDES = Object.freeze([12, 16, 24, 32, 48, 64, 96, 128]);
export const DEFAULT_BLOCK_SIDE = 16;
const RATIO_TOLERANCE = 0.03;
const CELL_PX = 60;

/** The offered shape closest to an image of [width] by [height], as "16:9", or null when none is within 3%. */
export function closestRatio(width, height) {
  if (!(width > 0 && height > 0)) return null;
  const image = width / height;
  let best = null, bestD = Infinity;
  for (const p of PRESETS) {
    const d = Math.abs(Math.log(image * p.rh / p.rw));
    if (d < bestD) { bestD = d; best = p; }
  }
  return best && Math.abs(image * best.rh / best.rw - 1) <= RATIO_TOLERANCE ? best.ratio : null;
}

/** The grid {cols, rows} for a board whose background is an image of [width] by [height], so nothing is cropped. */
export function matchImage(width, height) {
  if (!(width > 0 && height > 0)) throw new RangeError("image size must be positive");
  const longest = Math.max(width, height);
  const ratio = closestRatio(width, height);
  if (ratio) {
    const nearest = PRESETS.filter((p) => p.ratio === ratio)
      .reduce((a, b) => Math.abs(Math.max(b.imageWidth, b.imageHeight) - longest) < Math.abs(Math.max(a.imageWidth, a.imageHeight) - longest) ? b : a);
    return { cols: nearest.cols, rows: nearest.rows };
  }
  const clamp = (v) => Math.min(MAX_CELLS, Math.max(MIN_CELLS, v));
  const long = clamp(Math.round(longest / CELL_PX));
  const short = clamp(Math.round(long * Math.min(width, height) / longest));
  return width >= height ? { cols: long, rows: short } : { cols: short, rows: long };
}

/** A 2D board seen turned clockwise [turns] quarters. Each device's own view: nothing here is saved or sent. */
export class ViewTurn {
  constructor(rows, cols, turns) {
    this.rows = rows;
    this.cols = cols;
    this.turns = ((turns % 4) + 4) % 4;
  }
  get viewRows() { return this.turns % 2 === 0 ? this.rows : this.cols; }
  get viewCols() { return this.turns % 2 === 0 ? this.cols : this.rows; }

  toView(at) {
    const r = Math.floor(at / this.cols), c = at % this.cols;
    const [vr, vc] = [[r, c], [c, this.rows - 1 - r], [this.rows - 1 - r, this.cols - 1 - c], [this.cols - 1 - c, r]][this.turns];
    return vr * this.viewCols + vc;
  }

  fromView(at) {
    const vr = Math.floor(at / this.viewCols), vc = at % this.viewCols;
    const [r, c] = [[vr, vc], [this.rows - 1 - vc, vr], [this.rows - 1 - vr, this.cols - 1 - vc], [vc, this.cols - 1 - vr]][this.turns];
    return r * this.cols + c;
  }

  /** [board] as this view draws it: the grid turned, every token moved and facing the way it now looks. */
  view(board) {
    if (this.turns === 0) return board;
    const tokens = board.tokens.map((t) => {
      const at = isSingle(footprintOf(t.art)) ? this.toView(t.location) : Math.min(...cellsAt(board, t.location, footprintOf(t.art), t.facing).map((c) => this.toView(c)));
      return makeToken({ ...t, location: at, facing: turned(t.facing, this.turns) });
    });
    return makeBoard({ rows: this.viewRows, cols: this.viewCols, tokens, nextId: board.nextId });
  }

  /** The board's top-left for a token whose top-left shows at view cell [at], facing [viewFacing] in the view. */
  anchorFromView(at, fp, viewFacing) {
    if (isSingle(fp)) return this.fromView(at);
    const viewBoard = { rows: this.viewRows, cols: this.viewCols };
    return Math.min(...cellsAt(viewBoard, at, fp, viewFacing).map((c) => this.fromView(c)));
  }
}
