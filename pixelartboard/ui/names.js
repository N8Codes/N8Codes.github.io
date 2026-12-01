// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 N. W. Heard
// Image file names typed into New image and Download as. Pure, no DOM.

const MAX = 120;

/** The file name for `text`, or null when nothing usable is left: trimmed, without the characters file systems
 * refuse (/ \ : * ? " < > | and control characters), and ending in .png (added when missing). */
export function pngName(text) {
  const clean = String(text).replace(/[/\\:*?"<>|\u0000-\u001f\u007f]/g, "").trim();
  const ext = /\.png$/i.exec(clean)?.[0] ?? ".png"; // keep the case the user typed (.PNG stays .PNG)
  const stem = clean.slice(0, clean.length - (/\.png$/i.test(clean) ? 4 : 0)).replace(/^\.+/, "").trim();
  if (!stem) return null; // nothing but dots, spaces or the extension: no name
  return stem.slice(0, MAX - 4) + ext;
}
