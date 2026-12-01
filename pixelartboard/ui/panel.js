// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 N. W. Heard
// The right-hand panel (port of pixelartboard/ui/panels.py Controls and SidePanel): tools, current colour, undo
// and redo, the previews (game size and 1x) and the palette (image colours, then PINNED).

import { parseHex, toHex } from "../core/image.js";

export const TOOLS = [["select", "Select", "V"], ["magic", "Magic", "W"], ["pencil", "Pencil", "B"],
  ["eraser", "Eraser", "E"], ["fill", "Fill", "G"], ["picker", "Pick", "I"]];
// How each tool works lives in its button's tooltip; the status bar keeps its space for messages.
const TOOL_TIPS = {
  select: "Click one, Shift-click a range, Mod+click toggles, drag a rectangle. Drag inside the selection to move it (Alt copies)",
  magic: "Connected pixels of one colour. Alt+click: that colour everywhere. Shift adds",
  pencil: "Click or drag to paint. Shift+click: line from the last point. Alt+click picks",
  eraser: "Click or drag to make pixels transparent. Shift+click draws a line",
  fill: "Fill the connected colour. Alt+click: that colour everywhere",
  picker: "Click a pixel to take its colour",
};
const SCALES = [2, 3, 4, 6, 8];
const css = (c) => `rgb(${c[0]} ${c[1]} ${c[2]} / ${c[3] / 255})`;

export class Panel {
  constructor(app, label) {
    this.app = app;
    this.$ = (id) => document.getElementById(id);
    this.scale = 4; // the game-size preview starts at 4x
    const tools = this.$("tools");
    this.toolButtons = {};
    for (const [key, name, k] of TOOLS) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = name;
      b.title = label(`${TOOL_TIPS[key]}  (${k})`);
      b.addEventListener("click", () => app.setTool(key));
      tools.append(b);
      this.toolButtons[key] = b;
    }
    this.$("well-cur").addEventListener("click", () => {
      const p = this.$("picker");
      p.value = "#" + toHex(app.colour).slice(0, 6);
      if (p.showPicker) { try { p.showPicker(); return; } catch { /* falls through */ } }
      p.click();
    });
    this.$("picker").addEventListener("change", (e) => app.chooseColour([...parseHex(e.target.value).slice(0, 3), 255], true));
    this.$("well-prev").addEventListener("click", () => app.swapColours());
    const hex = this.$("hex");
    hex.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const c = parseHex(hex.value);
        if (!c) { hex.classList.add("bad"); app.flash("Not a colour: use #rrggbb or #rrggbbaa", "warn"); return; }
        app.chooseColour(c, true);
        hex.blur();
      } else if (e.key === "Escape") { this.showColour(); hex.blur(); }
    });
    hex.addEventListener("input", () => hex.classList.remove("bad"));
    hex.addEventListener("blur", () => { hex.classList.remove("bad"); this.showColour(); });
    this.$("undo").title = label("Undo  (Mod+Z)");
    this.$("redo").title = label("Redo  (Shift+Mod+Z)");
    this.$("undo").addEventListener("click", () => app.run("undo"));
    this.$("redo").addEventListener("click", () => app.run("redo"));
    this.$("scale").addEventListener("click", () => {
      this.scale = SCALES[(SCALES.indexOf(this.scale) + 1) % SCALES.length];
      app.view.request();
    });
    this.$("clear-pins").addEventListener("click", () => app.clearPins());
    this.swatchDrag();
  }

  showTool(tool) {
    for (const [k, b] of Object.entries(this.toolButtons)) {
      b.classList.toggle("on", k === tool);
      b.setAttribute("aria-pressed", String(k === tool));
    }
  }

  showColour() {
    const a = this.app;
    for (const [id, c] of [["well-cur", a.colour], ["well-prev", a.prevColour]]) {
      const el = this.$(id);
      el.style.background = css(c);
      el.classList.toggle("clear-mark", id === "well-cur" && c[3] < 255);
    }
    if (document.activeElement !== this.$("hex")) this.$("hex").value = "#" + toHex(a.colour);
    this.refreshPalette();
  }

  // -- preview: the image at the chosen scale (or the largest that fits the panel), and at 1x -----------------
  drawPreview(src) {
    const big = this.$("p-big"), one = this.$("p-one"), box = this.$("preview"), img = this.app.view.shownImage();
    if (!src || !img) {
      for (const c of [big, one]) { c.width = 0; c.height = 0; }
      this.$("scale").textContent = `${this.scale}x`;
      return;
    }
    const room = box.clientWidth - 16;
    const s = Math.max(1, Math.min(this.scale, Math.floor(room / Math.max(1, img.width))));
    this.$("scale").textContent = s < this.scale ? `${s}x (of ${this.scale}x: fits)` : `${s}x`;
    const put = (c, k) => {
      const w = Math.min(img.width * k, room), h = img.height * k;
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; c.style.width = w + "px"; c.style.height = h + "px"; }
      const g = c.getContext("2d");
      g.imageSmoothingEnabled = false;
      g.drawImage(src, 0, 0, img.width * k, h);
    };
    put(big, s);
    put(one, 1);
    big.hidden = s === 1; // at 1x the big copy would be the same picture twice
  }

  // -- palette ------------------------------------------------------------------------------------------------
  refreshPalette() {
    const a = this.app;
    const counts = a.doc ? a.doc.colourCounts() : [];
    this.fill(this.$("image-colours"), counts.map(([c, n]) => [c, `#${toHex(c)}  ·  ${n} px  (right-click: select it everywhere)`]), false);
    this.fill(this.$("pinned"), a.pins.map((h) => [parseHex(h), `#${h}  (right-click: unpin, drag to reorder)`]), true);
  }

  fill(box, items, pinned) {
    box.replaceChildren();
    const cur = this.app.colour;
    items.forEach(([c, tip], i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sw" + (c[3] < 255 ? " clearish" : "");
      const f = document.createElement("span");
      f.className = "fillc";
      f.style.background = css(c);
      b.append(f);
      b.title = tip;
      b.setAttribute("aria-label", tip);
      b.dataset.hex = toHex(c);
      b.dataset.index = i;
      b.dataset.where = pinned ? "pinned" : "image";
      if (toHex(c) === toHex(cur)) { b.classList.add("on"); b.setAttribute("aria-current", "true"); }
      box.append(b);
    });
    if (pinned) {
      const add = document.createElement("span");
      add.className = "sw add";
      add.textContent = "+";
      add.title = "Drag a swatch here to pin it";
      add.dataset.where = "pinned";
      add.dataset.index = items.length;
      box.append(add);
    }
  }

  /** Click: make it current (and fill the selection). Right-click: select it everywhere, or unpin. Drag: drop on a
   * pixel or the selection to paint it, or on PINNED to pin or reorder. */
  swatchDrag() {
    const side = this.$("side");
    let press = null, ghost = null, mark = null;
    const clearMark = () => { mark?.classList.remove("insert"); mark = null; };
    side.addEventListener("contextmenu", (e) => {
      const sw = e.target.closest(".sw[data-hex]");
      if (!sw) return;
      e.preventDefault();
      if (sw.dataset.where === "pinned") this.app.unpin(Number(sw.dataset.index));
      else this.app.selectColour(parseHex(sw.dataset.hex));
    });
    side.addEventListener("click", (e) => { // Enter or Space on a focused swatch (a pointer click is handled on release)
      const sw = e.target.closest(".sw[data-hex]");
      if (sw && e.detail === 0) this.app.chooseColour(parseHex(sw.dataset.hex), true);
    });
    side.addEventListener("pointerdown", (e) => {
      const sw = e.target.closest(".sw[data-hex]");
      if (!sw || e.button !== 0 || (this.app.mac && e.ctrlKey)) return;
      press = { sw, x: e.clientX, y: e.clientY, colour: parseHex(sw.dataset.hex), moved: false, id: e.pointerId };
    });
    window.addEventListener("pointermove", (e) => {
      if (!press || e.pointerId !== press.id) return;
      if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5) return;
      if (!press.moved) {
        press.moved = true;
        ghost = document.createElement("div");
        ghost.className = "drag-ghost";
        ghost.style.background = css(press.colour);
        document.body.append(ghost);
      }
      ghost.style.left = e.clientX + "px";
      ghost.style.top = e.clientY + "px";
      clearMark();
      const t = document.elementFromPoint(e.clientX, e.clientY)?.closest("#pinned .sw");
      if (t) { mark = t; mark.classList.add("insert"); }
    });
    const end = (e) => {
      if (!press || e.pointerId !== press.id) return;
      const p = press;
      press = null;
      ghost?.remove();
      ghost = null;
      clearMark();
      if (!p.moved) { this.app.chooseColour(p.colour, true); return; }
      if (e.type === "pointercancel") return;
      const under = document.elementFromPoint(e.clientX, e.clientY);
      const pin = under?.closest("#pinned");
      if (pin) {
        const at = under.closest(".sw");
        const index = at ? Number(at.dataset.index) : this.app.pins.length;
        this.app.pinColour(p.colour, index, p.sw.dataset.where === "pinned" ? Number(p.sw.dataset.index) : null);
      } else if (under?.closest("#canvas")) {
        const v = this.app.view, r = v.cv.getBoundingClientRect();
        this.app.dropColour(p.colour, v.pixelAt(e.clientX - r.left, e.clientY - r.top));
      }
    };
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }
}
