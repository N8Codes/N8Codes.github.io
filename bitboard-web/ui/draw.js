// Drawing one token, as the app's BoardCanvas draws it: a coloured shape, a photo, or a pixel character
// standing on its cell. Pixel art is drawn unsmoothed so it stays crisp at any zoom.

import { css, luminance, spriteSize } from "./art.js";

export const SELECTION = "#ffc107";
export const NEON = "#7fe9ff";
const OUTLINE = "#1b1b1b";
const MISSING = "#9e9e9e";
const PILL = "rgba(0,0,0,0.7)";
const LABEL_FRACTION = 0.55;
/** A character on a 2D board, in token sizes: 1.5 tokens tall, its feet 0.5625 of a token below the centre. */
export const FLAT_FIGURE = 1.5;
export const FLAT_FEET = 0.5625;

export function drawLabel(ctx, text, cx, cy, tokenSize, color, pill) {
  const n = Math.min(3, Math.max(1, Array.from(text).length));
  const px = Math.max(6, (tokenSize * LABEL_FRACTION) / n);
  ctx.font = `bold ${px}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const w = ctx.measureText(text).width;
  if (pill) {
    const h = px * 1.25, pad = h * 0.15;
    ctx.fillStyle = pill;
    ctx.beginPath();
    ctx.roundRect(cx - w / 2 - pad, cy - h / 2, w + pad * 2, h, h / 2);
    ctx.fill();
  }
  ctx.fillStyle = color;
  ctx.fillText(text, cx, cy + px * 0.05);
}

function shapePath(ctx, shape, cx, cy, half) {
  ctx.beginPath();
  switch (shape) {
    case "SQUARE": ctx.rect(cx - half, cy - half, half * 2, half * 2); break;
    case "DIAMOND": ctx.moveTo(cx, cy - half); ctx.lineTo(cx + half, cy); ctx.lineTo(cx, cy + half); ctx.lineTo(cx - half, cy); ctx.closePath(); break;
    case "TRIANGLE": ctx.moveTo(cx, cy - half); ctx.lineTo(cx + half, cy + half); ctx.lineTo(cx - half, cy + half); ctx.closePath(); break;
    default: ctx.arc(cx, cy, half, 0, Math.PI * 2);
  }
}

function drawCrown(ctx, cx, cy, size, color) {
  const w = size * 0.5, h = size * 0.3, l = cx - w / 2, t = cy - h / 2;
  ctx.beginPath();
  ctx.moveTo(l, t + h); ctx.lineTo(l, t + h * 0.35); ctx.lineTo(l + w * 0.25, t + h * 0.7); ctx.lineTo(l + w * 0.5, t);
  ctx.lineTo(l + w * 0.75, t + h * 0.7); ctx.lineTo(l + w, t + h * 0.35); ctx.lineTo(l + w, t + h); ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

/** A token that is not a character, centred on (cx, cy), [size] across. */
export function drawFlatToken(ctx, art, label, cx, cy, size, outline, images) {
  const half = size / 2;
  ctx.lineWidth = outline;
  switch (art.type) {
    case "shape": {
      shapePath(ctx, art.shape, cx, cy, half);
      ctx.fillStyle = css(art.color);
      ctx.fill();
      ctx.strokeStyle = OUTLINE;
      ctx.stroke();
      if (label) drawLabel(ctx, label, cx, cy, size, luminance(art.color) > 0.5 ? "#000" : "#fff", null);
      return;
    }
    case "piece": {
      // Only from a board made in the app: the web has no game pieces, so it draws a plain disc of the piece's side.
      ctx.beginPath();
      ctx.arc(cx, cy, half, 0, Math.PI * 2);
      ctx.fillStyle = art.side === "light" ? "#f1e6c8" : "#3a3330";
      ctx.fill();
      ctx.strokeStyle = OUTLINE;
      ctx.stroke();
      if (art.kind === "crowned") drawCrown(ctx, cx, cy, size, art.side === "light" ? "#3a3330" : "#f1e6c8");
      if (label) drawLabel(ctx, label, cx, cy + half * 0.7, size, "#fff", PILL);
      return;
    }
    case "image": {
      const img = images.photo(art.imageId);
      const x = Math.round(cx - half), y = Math.round(cy - half), s = Math.max(1, Math.round(size));
      if (img) {
        ctx.imageSmoothingEnabled = true;
        // Cropped to a square from its middle, as the app keeps photos square.
        const side = Math.min(img.width, img.height);
        ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, x, y, s, s);
        ctx.imageSmoothingEnabled = false;
      } else {
        ctx.fillStyle = MISSING;
        ctx.fillRect(x, y, s, s);
      }
      ctx.strokeStyle = OUTLINE;
      ctx.strokeRect(x, y, s, s);
      if (label) drawLabel(ctx, label, cx, cy + half * 0.7, size, "#fff", PILL);
      return;
    }
    default:
  }
}

/**
 * A character [height] tall from its feet to its head, scaled by its size class, the middle of its feet on (fx, fy).
 * An animal on all fours keeps its south view's scale in every facing, so it is lower from the side.
 */
export function drawCharacter(ctx, art, facing, label, fx, fy, height, images, steady) {
  const h = height * spriteSize(art);
  images.warm?.(art);
  const f = images.frame(art, facing);
  const m = f?.metrics;
  if (f && m) {
    const south = steady ? images.frame(art, "S")?.metrics : null;
    const scale = h / (south ?? m).height;
    const shown = m.height * scale;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(f.image, m.left, m.top, m.width, m.height,
      Math.round(fx - (m.feetMid - m.left) * scale), Math.round(fy - shown), Math.max(1, Math.round(m.width * scale)), Math.max(1, Math.round(shown)));
  } else {
    ctx.beginPath();
    ctx.arc(fx, fy - h * 0.3, h * 0.3, 0, Math.PI * 2);
    ctx.fillStyle = f === undefined ? "rgba(158,158,158,0.4)" : MISSING;
    ctx.fill();
  }
  if (label) drawLabel(ctx, label, fx, fy - h * 0.12, h * 0.66, "#fff", PILL);
}

/** A character fitted whole into a [side] box at (cx, cy), for pickers and previews. */
export function drawFitted(ctx, art, facing, cx, cy, side, images) {
  const f = images.frame(art, facing);
  const m = f?.metrics;
  if (!f || !m) return false;
  const k = side / Math.max(m.width, m.height);
  const w = Math.max(1, Math.round(m.width * k)), h = Math.max(1, Math.round(m.height * k));
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(f.image, m.left, m.top, m.width, m.height, Math.round(cx - w / 2), Math.round(cy - h / 2), w, h);
  return true;
}
