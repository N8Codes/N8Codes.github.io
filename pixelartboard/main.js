// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 N. W. Heard
// PixelArtBoard in the browser: wires the page to the core (port of pixelartboard/ui/app.py and editing.py).
// The only module that touches the page as a whole. Images are read and written with core/png.js, never through a
// canvas, so an untouched pixel downloads byte for byte as it was opened.

import { Document } from "./core/document.js";
import { PngError, decode, encode } from "./core/png.js";
import { ofColour, rect } from "./core/selection.js";
import { CLEAR, Image, parseHex, toHex } from "./core/image.js";
import { KEYMAP, WHILE_TYPING, actionFor, helpRows, label } from "./ui/keys.js";
import { Panel, TOOLS } from "./ui/panel.js";
import { View } from "./ui/view.js";
import { clearPins, loadPins, savePins } from "./ui/pins.js";
import { Logs } from "./ui/logs.js";
import { pngName } from "./ui/names.js";

const $ = (id) => document.getElementById(id);
const mac = /mac|iphone|ipad/i.test(navigator.userAgentData?.platform ?? navigator.platform ?? ""); // "macOS", "MacIntel"
const L = (t) => label(t, mac);
const hexText = (c) => (c[3] === 0 ? "empty" : "#" + toHex(c));
const PAINT_TOOLS = new Set(["pencil", "eraser", "fill"]);
const storage = (() => { try { return window.localStorage; } catch { return null; } })();

const app = {
  mac,
  docs: [],
  index: -1,
  get doc() { return this.docs[this.index] ?? null; },
  tool: "select",
  prevTool: "select",
  colour: [0, 0, 0, 255],
  prevColour: [255, 255, 255, 255],
  clip: null,
  pins: storage ? loadPins(storage) : [],
  spaceDown: false,
  newFill: CLEAR,
  newSize: [32, 32],
};
app.label = L;
app.panel = new Panel(app, L);
app.view = new View(app, $("view"));

// -- status bar -------------------------------------------------------------------------------------------------
let flashTimer = 0;
app.flash = (msg, kind = "now") => {
  const m = $("msg");
  m.textContent = msg;
  m.className = "msg " + (kind === "hint" ? "" : kind);
  clearTimeout(flashTimer);
  if (kind !== "hint") flashTimer = setTimeout(() => { m.className = "msg"; }, 5000);
};

app.updateStatus = () => {
  const doc = app.doc, v = app.view, img = v.shownImage();
  const h = v.hover;
  if (img && h && img.inside(h[0], h[1])) {
    const c = img.get(h[1] * img.width + h[0]);
    $("pos-xy").textContent = `${h[0]}, ${h[1]}`;
    $("pos-hex").textContent = hexText(c);
    $("pos-chip").hidden = false;
    $("pos-chip").style.background = c[3] ? `rgb(${c[0]} ${c[1]} ${c[2]})` : "transparent";
  } else {
    $("pos-xy").textContent = ""; $("pos-hex").textContent = ""; $("pos-chip").hidden = true;
  }
  const counts = $("counts");
  if (!doc) { counts.textContent = ""; return; }
  if (!doc.stroke) { // the net change is recounted after a stroke, not on every move of it
    const n = doc.net().size;
    counts.textContent = [`${v.zoom}x`, `${doc.image.width}×${doc.image.height}`, n ? `${n} changed px` : "no changes",
      ...(doc.dirty ? ["unsaved"] : [])].join("   ·   ");
    counts.classList.toggle("dirty", doc.dirty);
  }
};

function updateTitle() {
  const doc = app.doc, name = $("name");
  name.replaceChildren();
  $("empty").hidden = Boolean(doc);
  $("prev").disabled = $("next").disabled = app.docs.length < 2;
  if (!doc) { name.textContent = "PixelArtBoard"; document.title = "PixelArtBoard | N8Codes"; return; }
  name.append(doc.name + " ");
  if (app.docs.length > 1) {
    const s = document.createElement("small");
    s.textContent = `${app.index + 1} / ${app.docs.length} `;
    name.append(s);
  }
  if (doc.dirty) {
    const d = document.createElement("span");
    d.className = "dot"; d.textContent = "●"; d.title = "Unsaved changes";
    name.append(d);
  }
  document.title = `${doc.name}${doc.dirty ? " •" : ""} | PixelArtBoard`;
}

/** The bounding box [x0, y0, x1, y1] (exclusive ends) of a diff's points, for an image `w` wide. */
function bbox(diff, w) {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (const p of diff.keys()) { const x = p % w, y = (p - x) / w; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : [x0, y0, x1 + 1, y1 + 1];
}

app.edited = (msg) => {
  const doc = app.doc, changed = doc?.changed;
  if (changed) { // redraw only what the change touched: a whole 4096x4096 image takes ~0.4 s to composite
    doc.changed = null;
    const box = bbox(changed, doc.image.width);
    if (box) app.view.invalidate(box);
  }
  app.view.request();
  app.panel.refreshPalette();
  if (msg) app.flash(msg);
  app.updateStatus();
  updateTitle();
};

app.applyRecords = (records, label) => {
  const doc = app.doc;
  if (doc && doc.applyRecords(records, label)) app.edited(`Applied ${records.length} edits (one undo step)`);
  else app.flash("Those edits change nothing on this image");
};

app.selectionChanged = () => {
  const doc = app.doc;
  if (!doc) return;
  const n = doc.selection.size;
  if (n === 1) {
    const [p] = doc.selection.points, w = doc.image.width;
    app.flash(`Selected ${p % w}, ${Math.floor(p / w)}  ${hexText(doc.image.get(p))}`, "hint");
  } else app.flash(n ? `${n} px selected` : "", "hint");
};

// -- tools and colours ------------------------------------------------------------------------------------------
app.setTool = (tool) => {
  // switching to a paint tool drops the selection: otherwise the swatch clicked to choose the paint colour would
  // fill the squares still selected. The select tools and the eyedropper keep it (pick, then Enter).
  if (tool === "picker" && app.tool !== "picker") app.prevTool = app.tool;
  if (PAINT_TOOLS.has(tool) && app.doc?.selection.size) run("select_none");
  app.tool = tool;
  app.panel.showTool(tool);
  const [, name, key] = TOOLS.find(([t]) => t === tool);
  app.flash(`${name}  (${key})`, "hint");
};
app.restoreTool = () => app.setTool(app.prevTool !== "picker" ? app.prevTool : "select");

const same4 = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
app.chooseColour = (c, apply = false) => {
  if (!same4(c, app.colour)) { app.prevColour = app.colour; app.colour = c; }
  app.panel.showColour();
  const doc = app.doc;
  if (apply && doc?.selection.size && doc.fillSelection(c)) app.edited(`${doc.selection.size} px to #${toHex(c)}`);
};

app.pickColour = (p) => {
  const doc = app.doc;
  if (!doc || !doc.image.inside(p[0], p[1])) return;
  const c = doc.image.get(p[1] * doc.image.width + p[0]);
  app.chooseColour(c);
  app.flash(`Picked ${c[3] === 0 ? "empty (transparent)" : "#" + toHex(c)}${doc.selection.size ? "  ·  Enter fills the selection" : ""}`);
};

app.swapColours = () => {
  [app.prevColour, app.colour] = [app.colour, app.prevColour];
  app.panel.showColour();
};

app.dropColour = (c, p) => {
  const doc = app.doc;
  if (!doc || !doc.image.inside(p[0], p[1])) return;
  app.chooseColour(c);
  const k = p[1] * doc.image.width + p[0];
  if (doc.selection.has(k)) { doc.fillSelection(c); app.edited(`${doc.selection.size} px to #${toHex(c)}`); }
  else { doc.fillPoints([k], c); app.edited(`${p[0]}, ${p[1]} to #${toHex(c)}`); }
};

app.selectColour = (c) => {
  const doc = app.doc;
  if (!doc) return;
  doc.selection.replace(ofColour(doc.image, c));
  app.view.request();
  app.selectionChanged();
};

function pinsChanged() {
  app.panel.refreshPalette();
  if (!storage || !savePins(storage, app.pins)) app.flash("This browser would not keep the pins: they last until the page closes", "warn");
}
app.pinColour = (c, at, from = null) => {
  const pins = app.pins;
  let h = toHex(c);
  if (from !== null && from < pins.length) h = pins.splice(from, 1)[0];
  else if (pins.includes(h)) pins.splice(pins.indexOf(h), 1);
  else if (pins.length >= 256) { app.flash("PINNED is full (256 colours): unpin one first", "warn"); return; }
  pins.splice(Math.min(at, pins.length), 0, h);
  pinsChanged();
};
app.unpin = (i) => { if (i >= 0 && i < app.pins.length) { app.pins.splice(i, 1); pinsChanged(); } };
app.clearPins = () => {
  if (!app.pins.length) return;
  if (!confirm(`Forget all ${app.pins.length} pinned colours? They are kept only in this browser.`)) return;
  app.pins = [];
  if (storage) clearPins(storage);
  app.panel.refreshPalette();
  app.flash("Pinned colours cleared");
};

// -- documents --------------------------------------------------------------------------------------------------
function show(i, fit = false) {
  const before = app.doc;
  before?.endStroke();
  app.index = i;
  app.view.drag = null;
  app.view.invalidate();
  if (fit || !before) requestAnimationFrame(() => app.view.fit());
  app.panel.refreshPalette();
  updateTitle();
  app.updateStatus();
}

function addDoc(doc) {
  app.docs.push(doc);
  show(app.docs.length - 1, true);
}

async function openFiles(files) {
  const pngs = [...files].filter((f) => /\.png$/i.test(f.name) || f.type === "image/png");
  let opened = 0;
  const failed = [];
  for (const f of pngs) {
    try {
      const d = decode(new Uint8Array(await f.arrayBuffer()));
      const doc = new Document(new Image(d.width, d.height, d.rgba), f.name, d.sourceFormat);
      doc.named = true; // it came from a file: Mod+S downloads under that name
      app.docs.push(doc);
      opened++;
    } catch (e) {
      failed.push(`${f.name}: ${e instanceof PngError ? e.message : e instanceof RangeError ? "too large for this browser"
        : "the browser could not read the file"}`);
    }
  }
  if (opened) show(app.docs.length - opened, true);
  const skipped = files.length - pngs.length;
  if (failed.length) app.flash(`${opened ? `Opened ${opened}. C` : "C"}ould not open ${failed.join(". ")}`, "warn");
  else if (opened) {
    const d = app.doc;
    app.flash(`Opened ${opened === 1 ? d.name : opened + " images"}${opened === 1 && d.sourceFormat !== "8-bit RGBA"
      ? `  ·  ${d.sourceFormat}: downloads as 8-bit RGBA, same pixels` : ""}${skipped ? `  ·  ${skipped} not PNG, skipped` : ""}`);
  } else if (skipped) app.flash("Only PNG files open here", "warn");
}

/** Mod+S: download under the image's name. A new image that was never downloaded asks for one first, as the desktop
 * app's Save does for an image with no file yet. */
async function download() {
  const doc = app.doc;
  if (!doc) return;
  if (!doc.named) return saveAsDialog();
  doc.endStroke();
  let bytes;
  try {
    bytes = await encode(doc.image.width, doc.image.height, doc.image.data);
  } catch {
    app.flash("This browser cannot write PNG files (it needs CompressionStream: Chrome 80, Firefox 113, Safari 16.4 or later). Nothing was downloaded.", "warn");
    return;
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = doc.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  doc.markSaved();
  doc.named = true;
  app.edited(`Downloaded ${doc.name}  ·  ${bytes.length.toLocaleString()} bytes`);
}

function saveAsDialog() {
  const doc = app.doc;
  if (!doc) return;
  const input = $("saveas-name"), info = $("saveas-info");
  input.value = doc.name;
  info.textContent = "The image takes this name. Where it is saved is up to your browser's download settings.";
  info.className = "info";
  $("saveas").showModal();
  input.select();
}
const saveAsOk = () => {
  const doc = app.doc, name = pngName($("saveas-name").value);
  if (!name) { $("saveas-info").textContent = "Type a name for the image"; $("saveas-info").className = "info warn"; return; }
  $("saveas").close();
  doc.name = name;
  doc.named = true;
  updateTitle();
  download();
};
$("saveas-ok").addEventListener("click", saveAsOk);
$("saveas-cancel").addEventListener("click", () => $("saveas").close());
$("saveas").addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); saveAsOk(); } });

function closeDoc() {
  const doc = app.doc;
  if (!doc) return;
  if (doc.dirty && !confirm(`${doc.name} has changes that were not downloaded. Close it anyway?`)) return;
  app.docs.splice(app.index, 1);
  show(Math.min(app.index, app.docs.length - 1));
  app.flash(`Closed ${doc.name}`);
}

function newImageDialog() {
  const dlg = $("new"), info = $("new-info");
  let name = "untitled.png", k = 2;
  while (app.docs.some((d) => d.name === name)) name = `untitled-${k++}.png`;
  $("new-name").value = name;
  [$("new-w").value, $("new-h").value] = app.newSize;
  info.textContent = "1 to 4096 pixels"; info.className = "info";
  showFill();
  dlg.showModal();
  $("new-name").select();
}
function showFill() {
  const c = app.newFill, b = $("new-colour");
  $("new-clear").classList.toggle("on", c[3] === 0);
  b.classList.toggle("on", c[3] !== 0);
  b.textContent = c[3] === 0 ? "Colour…" : "#" + toHex(c);
}
$("new-clear").addEventListener("click", () => { app.newFill = CLEAR; showFill(); });
$("new-colour").addEventListener("click", () => {
  const p = $("new-picker");
  p.value = "#" + (app.newFill[3] ? toHex(app.newFill).slice(0, 6) : "ffffff");
  try { p.showPicker(); } catch { p.click(); }
});
$("new-picker").addEventListener("change", (e) => { app.newFill = [...parseHex(e.target.value).slice(0, 3), 255]; showFill(); });
$("new-cancel").addEventListener("click", () => $("new").close());
const newOk = () => {
  const info = $("new-info"), w = Number($("new-w").value), h = Number($("new-h").value);
  if (!Number.isInteger(w) || !Number.isInteger(h)) { info.textContent = "Whole numbers, please"; info.className = "info warn"; return; }
  if (w < 1 || w > 4096 || h < 1 || h > 4096) { info.textContent = "Each side must be 1 to 4096 pixels"; info.className = "info warn"; return; }
  const name = pngName($("new-name").value);
  if (!name) { info.textContent = "Type a name for the image"; info.className = "info warn"; return; }
  app.newSize = [w, h];
  $("new").close();
  const doc = Document.blank(w, h, app.newFill, name);
  doc.named = $("new-name").value.trim() !== "" && !/^untitled(-\d+)?\.png$/i.test(name); // typed a name of their own
  addDoc(doc);
  app.flash(`New ${w}×${h} image  ·  ${L("Mod+S")} downloads it${doc.named ? "" : " (it asks for a name first)"}`);
};
$("new-ok").addEventListener("click", newOk);
$("new").addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); newOk(); } });

function helpDialog() {
  const t = $("help-table");
  if (!t.rows.length) {
    for (const [group, rows] of helpRows(mac)) {
      const hr = t.insertRow(), th = document.createElement("th");
      th.colSpan = 2; th.textContent = group.toUpperCase(); hr.append(th);
      for (const [k, text] of rows) { const r = t.insertRow(); r.insertCell().textContent = k; r.insertCell().textContent = text; }
    }
    // the licence notice, as the desktop app's Help ends with it (GPL v3 section 0, "Appropriate Legal Notices")
    const hr = t.insertRow(), th = document.createElement("th");
    th.colSpan = 2; th.textContent = "ABOUT"; hr.append(th);
    const r = t.insertRow(), c = r.insertCell();
    c.colSpan = 2;
    c.className = "about";
    const a = document.createElement("a");
    a.href = "pixelartboard/LICENSE.txt";
    a.textContent = "pixelartboard/LICENSE.txt";
    const src = document.createElement("a");
    src.href = "https://github.com/N8Codes/PixelArtBoard";
    src.textContent = "github.com/N8Codes/PixelArtBoard";
    c.append("PixelArtBoard (web)  Copyright (C) 2026 N. W. Heard. Free software under the GNU GPL v3 or later. "
      + "It comes with ABSOLUTELY NO WARRANTY. See ", a, ". Source and desktop app: ", src, ".");
  }
  $("help").showModal();
}

// -- actions (one per key-table entry) --------------------------------------------------------------------------
const move = (dir) => (e) => {
  const doc = app.doc;
  if (!doc?.selection.size) return;
  const empty = Boolean(e?.altKey);
  doc.moveSelection(dir, empty);
  app.edited(`Moved ${dir} one${empty ? ", left empty" : ", filled from behind"}`);
};
const flip = (horizontal) => () => {
  const doc = app.doc;
  if (!doc) return;
  const whole = !doc.selection.size;
  if (doc.flip(horizontal)) app.edited(`Flipped ${whole ? "the image" : "the selection"} ${horizontal ? "horizontally" : "vertically"}`);
};
const toggle = (key, msg) => () => {
  const v = app.view;
  v[key] = key === "bg" ? (v.bg ? null : [43, 45, 49]) : !v[key];
  v.request();
  syncTicks();
  app.flash(msg(v[key]), "hint");
};
function syncTicks() {
  const v = app.view;
  $("tick-grid").classList.toggle("off", !v.showGrid);
  $("tick-bg").classList.toggle("off", Boolean(v.bg));
  $("tick-marks").classList.toggle("off", !v.showMarks);
}

const ACTIONS = {
  tool_select: () => app.setTool("select"), tool_magic: () => app.setTool("magic"),
  tool_pencil: () => app.setTool("pencil"), tool_eraser: () => app.setTool("eraser"),
  tool_fill: () => app.setTool("fill"), tool_picker: () => app.setTool("picker"),
  select_all: () => {
    const doc = app.doc;
    if (!doc) return;
    const { width: w, height: h } = doc.image;
    doc.selection.replace(rect([0, 0], [w - 1, h - 1], w, h));
    app.view.request();
    app.selectionChanged();
  },
  select_none: () => { const doc = app.doc; if (!doc) return; doc.selection.clear(); app.view.request(); app.selectionChanged(); },
  fill: () => { const d = app.doc; if (d?.selection.size && d.fillSelection(app.colour)) app.edited(`${d.selection.size} px to #${toHex(app.colour)}`); },
  remove: () => { const d = app.doc; if (d?.selection.size && d.removeSelection()) app.edited(`Removed ${d.selection.size} px`); },
  move_north: move("north"), move_south: move("south"), move_west: move("west"), move_east: move("east"),
  copy: () => {
    const clip = app.doc?.selection.size ? app.doc.copySelection() : null;
    if (clip) { app.clip = clip; app.flash(`Copied ${clip.size} px  ·  ${L("Mod+V")} pastes at the same place, in any open image`); }
  },
  cut: () => {
    const clip = app.doc?.selection.size ? app.doc.cutSelection() : null;
    if (clip) { app.clip = clip; app.edited(`Cut ${clip.size} px`); }
  },
  paste: () => {
    const doc = app.doc;
    if (!doc || !app.clip) return;
    doc.paste(app.clip);
    app.edited(`Pasted ${doc.selection.size} px  ·  drag it or use the arrows to place it`);
  },
  flip_h: flip(true), flip_v: flip(false),
  swap_colours: () => app.swapColours(),
  focus_hex: () => { const h = $("hex"); h.focus(); h.select(); },
  undo: () => { if (app.doc?.undo()) app.edited("Undo"); },
  redo: () => { if (app.doc?.redo()) app.edited("Redo"); },
  orig_down: () => {
    const v = app.view;
    if (v.showOriginal || !app.doc) return;
    v.showOriginal = true; v.invalidate(); app.updateStatus();
    app.flash("Showing the original (release O)", "hint");
  },
  zoom_in: () => app.view.stepZoom(1), zoom_out: () => app.view.stepZoom(-1), zoom_fit: () => app.view.fit(),
  toggle_grid: toggle("showGrid", (on) => `Grid ${on ? "on" : "off"}`),
  toggle_marks: toggle("showMarks", (on) => `Edit marks ${on ? "on (at 6x and above)" : "off"}`),
  toggle_bg: toggle("bg", (bg) => (bg ? "Solid background" : "Checkerboard background")),
  new_image: newImageDialog,
  open: () => $("files").click(),
  save: download,
  save_as: saveAsDialog,
  close: closeDoc,
  prev_image: () => { if (app.docs.length > 1) show((app.index + app.docs.length - 1) % app.docs.length); },
  next_image: () => { if (app.docs.length > 1) show((app.index + 1) % app.docs.length); },
  help: helpDialog,
  export_log: () => app.logs.open(),
  import_log: () => app.logs.openImport(),
};
app.logs = new Logs(app);
for (const [action] of KEYMAP) if (action !== "noop" && !ACTIONS[action]) throw new Error("no action for " + action);
function run(action, e) { ACTIONS[action](e); }
app.run = run;

// -- keys -------------------------------------------------------------------------------------------------------
const typing = (t) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
window.addEventListener("keydown", (e) => {
  if (document.querySelector("dialog[open]")) return; // a dialog has the keys
  const onButton = e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement;
  if (onButton && (e.key === " " || e.key === "Enter")) return; // the button's own click (keyboard users)
  if (e.key === " " && !typing(e.target)) {
    e.preventDefault();
    if (!app.spaceDown) { app.spaceDown = true; app.view.root.classList.add("panning"); }
    return;
  }
  const action = actionFor(e, mac);
  if (!action || (typing(e.target) && !WHILE_TYPING.has(action))) return;
  if (action === "orig_down" && e.repeat) { e.preventDefault(); return; }
  e.preventDefault();
  document.querySelectorAll(".pab-menu:popover-open").forEach((m) => m.hidePopover());
  run(action, e);
});
window.addEventListener("keyup", (e) => {
  if (e.key === " ") { app.spaceDown = false; if (!app.view.pan) app.view.root.classList.remove("panning"); }
  if (e.key.toLowerCase() === "o" && app.view.showOriginal) {
    app.view.showOriginal = false; app.view.invalidate(); app.updateStatus(); app.flash("", "hint");
  }
});
window.addEventListener("blur", () => {
  app.spaceDown = false;
  if (app.view.showOriginal) { app.view.showOriginal = false; app.view.invalidate(); }
});

// -- menus, buttons, files ----------------------------------------------------------------------------------------
document.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", () => {
  b.closest("[popover]")?.hidePopover();
  run(b.dataset.act);
}));
document.querySelectorAll("kbd[data-keys]").forEach((k) => { k.textContent = L(k.dataset.keys); });
// a button clicked with the mouse doesn't keep the focus, so Enter afterwards fills the selection (as on the
// desktop) instead of pressing that button again; keyboard focus is untouched
$("pab").addEventListener("pointerup", (e) => {
  const b = e.target.closest("button");
  if (b && !b.closest("dialog")) setTimeout(() => b.blur());
});
$("prev").addEventListener("click", () => run("prev_image"));
$("next").addEventListener("click", () => run("next_image"));
$("help-btn").addEventListener("click", () => run("help"));
$("prev").title = "Previous image  ([)";
$("next").title = "Next image  (])";

// menus open under their button (popovers sit in the top layer, so they are placed by hand)
for (const menu of document.querySelectorAll(".pab-menu")) {
  menu.addEventListener("beforetoggle", (e) => {
    if (e.newState !== "open") return;
    const btn = document.querySelector(`[popovertarget="${menu.id}"]`), r = btn.getBoundingClientRect();
    menu.style.top = r.bottom + 4 + "px";
    menu.style.left = Math.max(4, Math.min(r.left, window.innerWidth - 240)) + "px";
    if (menu.id === "docs-menu") fillDocsMenu(menu);
    if (menu.id === "view-menu") syncTicks();
  });
}
function fillDocsMenu(menu) {
  menu.replaceChildren();
  if (!app.docs.length) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = "Open PNGs…";
    b.addEventListener("click", () => { menu.hidePopover(); run("open"); });
    menu.append(b);
    return;
  }
  app.docs.forEach((d, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = `${d.name}${d.dirty ? "  ●" : ""}`;
    if (i === app.index) b.classList.add("cur");
    b.addEventListener("click", () => { menu.hidePopover(); show(i); });
    menu.append(b);
  });
}

$("files").addEventListener("change", (e) => { const f = [...e.target.files]; e.target.value = ""; openFiles(f); });
const view = $("view");
window.addEventListener("dragover", (e) => {
  if (![...(e.dataTransfer?.types ?? [])].includes("Files")) return;
  e.preventDefault();
  view.classList.add("drop-target");
});
window.addEventListener("dragleave", (e) => { if (!e.relatedTarget) view.classList.remove("drop-target"); });
window.addEventListener("drop", (e) => {
  if (![...(e.dataTransfer?.types ?? [])].includes("Files")) return;
  e.preventDefault();
  view.classList.remove("drop-target");
  openFiles([...e.dataTransfer.files]);
});

// the unsaved-changes guard: closing the tab or leaving the page while any open image has changes
window.addEventListener("beforeunload", (e) => {
  if (app.docs.some((d) => d.dirty || d.stroke)) { e.preventDefault(); e.returnValue = ""; }
});

app.panel.showTool(app.tool);
app.panel.showColour();
syncTicks();
updateTitle();
app.updateStatus();
app.view.request();
