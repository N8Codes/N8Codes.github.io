// The placing tray, docked at the side of the board (under it on a phone) while adding or editing a token, as in the
// app's PlaceTray: a row of group tabs (each with a picture of its group) for what the grid shows, what Add puts down with its colour, the label with the skin
// tones under it, the grid, then Close and Add (Save while editing). The board stays live beside it.

import { h, nextId, textInput } from "./dom.js";
import { icon } from "./icons.js";
import {
  SHAPE_NAMES, SKIN_NAMES, SPRITES, SPRITE_GROUPS, TOKEN_PALETTE, css, pieceName, skinSwatch,
} from "./art.js";
import { drawFitted, drawFlatToken } from "./draw.js";
import { MAX_LABEL_LENGTH, TOKEN_SHAPES, capLabel, pointCount } from "../core/limits.js";

const TILE = 56;
const PALETTE_NAMES = ["Red", "Blue", "Green", "Yellow", "Purple", "Orange", "Teal", "Brown", "Black", "White"];

/** The tray's groups in two sections; a 3D board lists 3D art first. The app's game piece sets are left out. */
function sections(threeD, custom, mine) {
  const art3d = { label: "3D art", groups: [...(mine ? [{ id: "mine", name: "My characters" }] : []), ...SPRITE_GROUPS.map((g) => ({ id: `chars:${g}`, name: g }))] };
  const art2d = { label: "2D art", groups: [...(custom ? [{ id: "custom", name: "Custom" }] : []), { id: "shapes", name: "Shapes" }] };
  return threeD ? [art3d, art2d] : [art2d, art3d];
}

/** A tab's name, short enough for its narrow tab. */
const shortName = (name) => ({ "My characters": "Mine" })[name] ?? name;

function groupOf(art) {
  if (art.type === "shape" || art.type === "piece") return "shapes";
  if (art.type === "image") return "custom";
  return art.custom ? "mine" : `chars:${SPRITES.find((s) => s.id === art.sprite)?.group ?? "Humans"}`;
}

export function describeArt(art, label = "") {
  let what;
  if (art.type === "shape") what = `${PALETTE_NAMES[TOKEN_PALETTE.indexOf(art.color)] ?? "Coloured"} ${SHAPE_NAMES[art.shape].toLowerCase()}`;
  else if (art.type === "piece") what = `${art.side === "light" ? "Light" : "Dark"} ${pieceName(art.kind)}`;
  else if (art.type === "image") what = "Photo";
  else {
    const s = SPRITES.find((x) => x.id === art.sprite);
    what = art.custom ? "Character" : s?.name ?? "Character";
    if (s?.skin && art.skin > 0) what += `, ${SKIN_NAMES[art.skin].toLowerCase()} skin`;
  }
  return label ? `${what} ${label}` : what;
}

export class Tray {
  /**
   * [host] gives: session(), art, photos() -> [ids], mySprites() -> [{id, name}], upload(), importCharacter(), and
   * swapSide() to dock the tray at the board's other side.
   */
  constructor(root, host) {
    this.root = root;
    this.host = host;
    this.group = null;
    this.color = TOKEN_PALETTE[0];
    this.skin = 0;
    this.tiles = [];
  }

  get s() { return this.host.session(); }
  get editing() { return !!this.s.editing; }
  get stamp() { return this.s.editing?.stamp ?? this.s.stamp; }
  setStamp(stamp) { if (this.editing) this.s.setEditStamp(stamp); else this.s.setStamp(stamp); }

  /** Builds the tray afresh: on opening, on a group change, and when the photos or characters on offer change. */
  render() {
    const s = this.s;
    const open = s.placing || !!s.editing;
    this.root.hidden = !open;
    if (!open) { this.root.replaceChildren(); return; }
    const custom = !s.isGuest;
    const mine = this.host.mySprites().length > 0 || !s.isGuest || s.guestCanEdit;
    const secs = sections(s.board.kind === "BLOCKS", custom, mine);
    const all = secs.flatMap((x) => x.groups.map((g) => g.id));
    if (!this.group || !all.includes(this.group)) this.group = all.includes(groupOf(this.stamp.art)) ? groupOf(this.stamp.art) : all[0];

    // What the grid shows: one tab per group, each with a picture of what is in it (a group's first character).
    this.groupIcons = [];
    const tabs = secs.flatMap((sec) => sec.groups).map((g) => {
      const on = g.id === this.group;
      const look = this.#groupLook(g.id);
      const pic = look ? h("canvas", { width: 48, height: 48, "aria-hidden": "true" }) : icon(g.id === "custom" ? "photo" : "person");
      if (look) this.groupIcons.push({ canvas: pic, art: look });
      return h("button", { type: "button", role: "radio", class: on ? "bb-group on" : "bb-group", "aria-checked": String(on), title: g.name,
        onclick: () => { this.group = g.id; this.render(); } }, pic, h("span", {}, shortName(g.name)));
    });
    const select = h("div", { class: "bb-groups", role: "radiogroup", "aria-label": "Show" }, tabs);

    const label = textInput(this.stamp.label, MAX_LABEL_LENGTH, { "aria-label": "Label", placeholder: "Label", class: "bb-label-input" });
    const count = h("span", { class: "bb-count", "aria-hidden": "true" }, `${pointCount(this.stamp.label)}/${MAX_LABEL_LENGTH}`);
    label.addEventListener("input", () => {
      this.setStamp({ art: this.stamp.art, label: capLabel(label.value) });
      count.textContent = `${pointCount(label.value)}/${MAX_LABEL_LENGTH}`;
    });
    label.addEventListener("keydown", (e) => { if (e.key === "Enter") label.blur(); });

    const option = this.#option();
    const skinRow = this.group.startsWith("chars:") && SPRITES.some((x) => x.skin && `chars:${x.group}` === this.group) ? this.#skinRow() : null;

    this.grid = h("div", { class: "bb-grid", role: "listbox", "aria-label": secs.flatMap((x) => x.groups).find((g) => g.id === this.group)?.name ?? "Tokens" });
    this.#fillGrid();

    const close = h("button", { type: "button", onclick: () => (this.editing ? s.endEdit() : s.endAdd()) }, "Close");
    const add = h("button", { type: "button", class: "primary", onclick: () => (this.editing ? s.saveEdit() : s.addStamp()) }, this.editing ? "Save" : "Add");
    const title = this.editing ? "Edit token" : "Add pieces";
    this.root.setAttribute("aria-label", title);
    const swap = h("button", { type: "button", class: "bb-icon-btn bb-tray-swap", "aria-label": "Move this panel to the other side", title: "Other side",
      onclick: () => this.host.swapSide() }, icon("swap"));
    this.root.replaceChildren(
      h("div", { class: "bb-tray-head" }, h("h2", {}, title), swap),
      select,
      h("div", { class: "bb-tray-label" }, option, h("div", { class: "bb-label-wrap" }, label, count), skinRow),
      this.grid,
      h("div", { class: "bb-tray-actions" }, close, add),
    );
  }

  #option() {
    if (this.group === "shapes") {
      const pick = h("div", { class: "bb-colours", role: "radiogroup", "aria-label": "Colour" }, TOKEN_PALETTE.map((c, i) => {
        const b = h("button", { type: "button", role: "radio", "aria-checked": String(c === this.color), "aria-label": PALETTE_NAMES[i], class: "bb-swatch",
          onclick: () => { this.color = c; if (this.stamp.art.type === "shape") this.setStamp({ art: { ...this.stamp.art, color: c }, label: this.stamp.label }); this.render(); } });
        b.style.background = css(c);
        return b;
      }));
      const custom = h("input", { type: "color", "aria-label": "Custom colour", value: `#${(this.color & 0xffffff).toString(16).padStart(6, "0")}` });
      custom.addEventListener("change", () => {
        this.color = (0xff000000 | parseInt(custom.value.slice(1), 16)) | 0;
        if (this.stamp.art.type === "shape") this.setStamp({ art: { ...this.stamp.art, color: this.color }, label: this.stamp.label });
        this.render();
      });
      return h("div", { class: "bb-tray-option" }, pick, custom);
    }
    return h("div", { class: "bb-tray-option" });
  }

  #skinRow() {
    return h("div", { class: "bb-skins", role: "radiogroup", "aria-label": "Skin" }, SKIN_NAMES.map((name, tone) => {
      const b = h("button", { type: "button", role: "radio", "aria-checked": String(tone === this.skin), "aria-label": name, title: name, class: "bb-skin",
        onclick: () => {
          this.skin = tone;
          const a = this.stamp.art;
          if (a.type === "sprite" && !a.custom && SPRITES.find((x) => x.id === a.sprite)?.skin) this.setStamp({ art: { ...a, skin: tone }, label: this.stamp.label });
          this.render();
        } });
      if (tone === 0) b.classList.add("as-drawn"); else b.style.background = skinSwatch(tone);
      return b;
    }));
  }

  /** The art a group's tab shows, or null for an icon (photos, and My characters before there are any). */
  #groupLook(g) {
    if (g === "shapes") return { type: "shape", shape: TOKEN_SHAPES[0], color: this.color };
    if (g === "custom") return null;
    if (g === "mine") { const x = this.host.mySprites()[0]; return x ? { type: "sprite", sprite: x.id, custom: true, skin: 0 } : null; }
    const x = SPRITES.find((s) => s.group === g.slice(6));
    return x ? { type: "sprite", sprite: x.id, custom: false, skin: 0 } : null;
  }

  #choices() {
    const g = this.group;
    if (g === "shapes") return TOKEN_SHAPES.map((shape) => ({ art: { type: "shape", shape, color: this.color } }));
    if (g === "custom") return [{ action: "upload", text: "Upload a photo" }, ...this.host.photos().map((imageId) => ({ art: { type: "image", imageId } }))];
    if (g === "mine") return [{ action: "import", text: "Import a character" }, ...this.host.mySprites().map((x) => ({ art: { type: "sprite", sprite: x.id, custom: true, skin: 0 }, name: x.name }))];
    const group = g.slice(6);
    return SPRITES.filter((x) => x.group === group).map((x) => ({ art: { type: "sprite", sprite: x.id, custom: false, skin: x.skin ? this.skin : 0 } }));
  }

  #fillGrid() {
    const stamp = this.stamp;
    this.tiles = [];
    const tiles = this.#choices().map((c) => {
      if (c.action) {
        return h("button", { type: "button", class: "bb-tile bb-tile-action", onclick: () => (c.action === "upload" ? this.host.upload() : this.host.importCharacter()) },
          h("span", { "aria-hidden": "true" }, "+"), h("span", { class: "visually-hidden" }, c.text));
      }
      const selected = sameLook(c.art, stamp.art);
      const canvas = h("canvas", { width: TILE * 2, height: TILE * 2, "aria-hidden": "true" });
      const b = h("button", { type: "button", role: "option", class: selected ? "bb-tile on" : "bb-tile", "aria-selected": String(selected),
        "aria-label": c.name ?? describeArt(c.art), title: c.name ?? describeArt(c.art),
        onclick: () => { this.setStamp({ art: c.art, label: this.stamp.label }); this.#fillGrid(); } }, canvas);
      this.tiles.push({ canvas, art: c.art });
      return b;
    });
    this.grid.replaceChildren(...tiles);
    this.paint();
  }

  /** Draws the tiles' pictures: again whenever art finishes loading. */
  paint() {
    if (this.root.hidden) return;
    for (const { canvas, art } of [...this.tiles, ...(this.groupIcons ?? [])]) {
      const ctx = canvas.getContext("2d");
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const c = canvas.width / 2;
      if (art.type === "sprite") drawFitted(ctx, art, "S", c, c, canvas.width * 0.86, this.host.art);
      else drawFlatToken(ctx, art, "", c, c, canvas.width * 0.8, 2, this.host.art);
    }
  }
}

function sameLook(a, b) {
  if (a.type !== b.type) return false;
  switch (a.type) {
    case "shape": return a.shape === b.shape && a.color === b.color;
    case "piece": return a.set === b.set && a.kind === b.kind && a.side === b.side;
    case "image": return a.imageId === b.imageId;
    default: return a.sprite === b.sprite && a.custom === b.custom;
  }
}

export { nextId };
