// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 N. W. Heard
// Pinned colours: the one piece of data the page keeps, in this browser's local storage under KEY, as a JSON list of
// 'rrggbb[aa]' strings. Read back as untrusted: at most MAX, each through parseHex, anything else dropped. Nothing
// else is stored, no cookies, and images and edit logs are never stored.

import { parseHex, toHex } from "../core/image.js";

export const KEY = "n8codes-pixelartboard/pins";
export const MAX = 256;

/** The stored pins as hex strings ('rrggbb' or 'rrggbbaa'), or [] when there are none or they don't read. */
export function loadPins(storage) {
  let list;
  try { list = JSON.parse(storage.getItem(KEY) ?? "[]"); } catch { return []; }
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const v of list.slice(0, MAX)) {
    const c = typeof v === "string" && v.length <= 9 ? parseHex(v) : null;
    if (c && !out.includes(toHex(c))) out.push(toHex(c));
  }
  return out;
}

/** Returns false when the browser refuses (storage off or full): the pins still work until the page closes. */
export function savePins(storage, pins) {
  try { storage.setItem(KEY, JSON.stringify(pins.slice(0, MAX))); return true; } catch { return false; }
}

export function clearPins(storage) {
  try { storage.removeItem(KEY); return true; } catch { return false; }
}
