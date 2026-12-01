// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 N. W. Heard
// One table: key -> action -> help text (port of pixelartboard/ui/keys.py). The key handler and the Help dialog
// both read it, so Help always lists every key. Pure, no DOM.
//
// A combo is "Mod+Shift+Alt+key": Mod is Cmd on macOS and Ctrl elsewhere. Keys a browser keeps for itself
// (Mod+N, Mod+W, Mod+T, Mod+Q) are not used: New is Shift+N, and closing the tab goes through the unsaved guard.
// Letter keys match their Shift state exactly; symbol keys (# ? = - [ ]) match whatever Shift it takes to type them.

export const KEYMAP = [
  // [action, combos, label shown in Help, help text, group]
  ["tool_select", ["v"], "V", "Select: click, Shift-click a range, Mod+click toggles, drag a rectangle. Drag inside the selection to move it (Alt copies)", "Tools"],
  ["tool_magic", ["w"], "W", "Magic select: connected pixels of one colour (Alt: that colour everywhere, Shift adds)", "Tools"],
  ["tool_pencil", ["b"], "B", "Pencil. Shift-click draws a straight line from the last point, Alt-click picks", "Tools"],
  ["tool_eraser", ["e"], "E", "Eraser", "Tools"],
  ["tool_fill", ["g"], "G", "Fill (bucket): connected colour. Alt-click fills that colour everywhere", "Tools"],
  ["tool_picker", ["i"], "I", "Eyedropper (returns to the last tool)", "Tools"],
  ["select_all", ["Mod+a"], "Mod+A", "Select all", "Selection"],
  ["select_none", ["Mod+d", "Escape"], "Mod+D  /  Esc", "Select none", "Selection"],
  ["fill", ["Enter", "f"], "Enter  /  F", "Fill the selection with the current colour", "Edit"],
  ["remove", ["Delete", "Backspace"], "Delete  /  Backspace", "Remove the selection (transparent)", "Edit"],
  ["move_north", ["ArrowUp"], "Arrows", "Move the selection 1 px. Old squares fill from behind", "Edit"],
  ["move_south", ["ArrowDown"], "", "", "Edit"],
  ["move_west", ["ArrowLeft"], "", "", "Edit"],
  ["move_east", ["ArrowRight"], "", "", "Edit"],
  ["noop", [], "Alt+Arrows", "Move 1 px, leave the old squares transparent", "Edit"],
  ["copy", ["Mod+c"], "Mod+C", "Copy the selection", "Edit"],
  ["cut", ["Mod+x"], "Mod+X", "Cut the selection (leaves it transparent)", "Edit"],
  ["paste", ["Mod+v"], "Mod+V", "Paste at the place it was copied from, in any open image (selected, ready to move)", "Edit"],
  ["flip_h", ["Shift+h"], "Shift+H", "Flip the selection (or the whole image) horizontally", "Edit"],
  ["flip_v", ["Shift+v"], "Shift+V", "Flip the selection (or the whole image) vertically", "Edit"],
  ["swap_colours", ["x"], "X", "Swap current and previous colour", "Edit"],
  ["focus_hex", ["#"], "#", "Type a hex colour", "Edit"],
  ["undo", ["Mod+z"], "Mod+Z", "Undo (no limit)", "Edit"],
  ["redo", ["Mod+Shift+z", "Ctrl+y"], "Shift+Mod+Z", "Redo", "Edit"],
  ["orig_down", ["o"], "hold O", "Show the original while held", "View"],
  ["zoom_in", ["Mod+=", "="], "Mod+=  /  =", "Zoom in", "View"],
  ["zoom_out", ["Mod+-", "-"], "Mod+−  /  −", "Zoom out", "View"],
  ["zoom_fit", ["Mod+0", "0"], "Mod+0  /  0", "Fit to window", "View"],
  ["toggle_grid", ["Mod+'"], "Mod+'", "Grid on/off", "View"],
  ["toggle_marks", ["m"], "M", "Edit marks on/off (pink corner on every changed pixel, at 6x and above)", "View"],
  ["toggle_bg", ["k"], "K", "Background: checkerboard / solid colour", "View"],
  ["noop", [], "Space+drag, middle-drag", "Pan", "View"],
  ["noop", [], "Wheel", "Zoom about the cursor. Shift+wheel pans across. A trackpad pans, and a pinch or Ctrl+wheel zooms", "View"],
  ["new_image", ["Shift+n"], "Shift+N", "New image (choose the size and fill)", "File"],
  ["open", ["Mod+o"], "Mod+O", "Open PNG files (several at once, or drop them on the page)", "File"],
  ["save", ["Mod+s"], "Mod+S", "Download the image as PNG, under its own name (a new image asks for one first)", "File"],
  ["save_as", ["Mod+Shift+s"], "Shift+Mod+S", "Download as: choose the image's name, then download it", "File"],
  ["export_log", ["Mod+e"], "Mod+E", "Export the edit log (text, JSON, PIXEL_EDITS)", "File"],
  ["import_log", ["Mod+i"], "Mod+I", "Import an edit log and apply it (one undo step)", "File"],
  ["prev_image", ["[", "PageUp"], "[  /  Page Up", "Previous open image (keeps zoom and scroll)", "File"],
  ["next_image", ["]", "PageDown"], "]  /  Page Down", "Next open image", "File"],
  ["help", ["F1", "?"], "F1  /  ?", "This help", "File"],
];

export const MOUSE_HELP = [
  ["Click", "Select one pixel (Select tool)"],
  ["Shift+click", "Select the range from the last click"],
  ["Mod+click", "Toggle one pixel"],
  ["Drag", "Rectangle. Shift adds, Mod subtracts"],
  ["Magic: click", "Connected pixels of that colour"],
  ["Magic: Alt+click", "That colour everywhere"],
  ["Right-click canvas", "Pick the colour under the cursor"],
  ["Pencil: Alt+click", "Pick the colour under the cursor"],
  ["Click swatch", "Make it current and fill the selection"],
  ["Drag swatch", "Drop on a pixel or the selection to paint it, or on PINNED to pin or reorder"],
  ["Right-click swatch", "Image colour: select it everywhere. Pinned: unpin"],
  ["Click current colour", "Colour picker"],
];

/** Actions that still work while typing in a box (they never type a character). */
export const WHILE_TYPING = new Set(["save", "save_as", "open", "help"]);
const SYMBOLS = new Set(["#", "?", "=", "-", "[", "]", "'", "0"]);

function parse(combo) {
  const parts = combo.split("+"), key = parts.pop();
  const has = (m) => parts.includes(m);
  return { key: key.length === 1 ? key.toLowerCase() : key, mod: has("Mod"), ctrl: has("Ctrl"), alt: has("Alt"),
    shift: SYMBOLS.has(key) || key.length > 1 ? (has("Shift") ? true : null) : has("Shift") };
}

const COMBOS = KEYMAP.filter(([a]) => a !== "noop").flatMap(([action, combos]) => combos.map((c) => [action, parse(c)]));

/** The action a keydown means, or null. Arrows match with or without Alt (Alt changes how they move). */
export function actionFor(e, mac) {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const mod = mac ? e.metaKey : e.ctrlKey, other = mac ? e.ctrlKey : e.metaKey;
  for (const [action, c] of COMBOS) {
    if (c.key !== key) continue;
    if (c.ctrl) { if (mac || !e.ctrlKey || e.metaKey || e.altKey) continue; } // Ctrl+Y redo, Windows/Linux only
    else if (c.mod !== mod || other) continue;
    if (c.shift !== null && c.shift !== e.shiftKey) continue;
    if (!key.startsWith("Arrow") && c.alt !== e.altKey) continue;
    return action;
  }
  return null;
}

/** "Mod+Shift+Z" as this platform writes it. */
export function label(text, mac) {
  return mac ? text.replaceAll("Shift+Mod+", "⇧⌘").replaceAll("Mod+", "⌘").replaceAll("Shift+", "⇧").replaceAll("Alt+", "⌥")
    .replaceAll("Alt", "⌥").replaceAll("Mod", "⌘")
    : text.replaceAll("Mod+", "Ctrl+").replaceAll("Mod", "Ctrl");
}

/** Help rows, grouped: [[group, [[keys, text], ...]], ...], every key of KEYMAP and the mouse gestures. */
export function helpRows(mac) {
  const groups = new Map();
  for (const [, , keys, text, group] of KEYMAP) {
    if (!keys) continue;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push([label(keys, mac), label(text, mac)]);
  }
  groups.set("Mouse", MOUSE_HELP.map(([k, t]) => [label(k, mac), label(t, mac)]));
  return [...groups];
}
