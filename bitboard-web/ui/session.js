// One open board: the document, its undo history, what is selected or being placed, the ground tool, and saving. Every
// change goes through edit(): alone or as host it is applied here (and sent on to guests); as a guest it is sent to
// the host, who applies it and sends it back. Ported from the behaviour of BitBoard's KeeperViewModel.

import { applyEdit, group } from "../core/edit.js";
import { History } from "../core/history.js";
import {
  MAX_GROUP, acting, footprintOf, formationMoves, nearestEmptyTo, nextFreeLabel, tokenById, topTokenAt, validArt, withChanges,
} from "../core/board.js";
import { MAX_GUEST_TOKENS, MAX_HEIGHT, capLabel, turned } from "../core/limits.js";
import { encodeDoc, makeDoc } from "../core/codec.js";
import { generate } from "../core/generator.js";
import { makeTable, withRight } from "../core/table.js";
import { reach } from "../core/paths.js";

const UNDO_LIMIT = 200;
const SAVE_DELAY_MS = 400;
/** The tray's Add puts a token near the top middle, where the tray never covers it. */
const ADD_ROW_DIVISOR = 4;
export const DEFAULT_STAMP = Object.freeze({ art: Object.freeze({ type: "shape", shape: "CIRCLE", color: 0xffd32f2f | 0 }), label: "" });

export class Session {
  /**
   * [doc] the board; [store] where it is saved (null for a guest, who keeps nothing unless they save a copy);
   * [assets] where its photos and characters are read from; [onChange] after every change; [onNote] for short messages.
   */
  constructor({ doc, store, assets, onChange, onNote }) {
    this.doc = doc;
    this.store = store;
    this.assets = assets;
    this.onChange = onChange;
    this.onNote = onNote;
    this.history = new History(doc.board);
    this.selection = [];
    this.placing = false;
    this.stamp = DEFAULT_STAMP;
    this.editing = null; // {id, stamp}
    this.ground = null; // RAISE | LOWER | BLOCK | HOLE | PAINT
    this.paint = "GRASS";
    this.role = "solo"; // solo | host | guest
    this.guestCanEdit = false;
    this.guestCanCopy = false;
    this.host = null; // the hosting link, when hosting
    this.link = null; // the guest link, when joined
    this.saveTimer = null;
    this.saveFailed = false;
  }

  get board() { return this.doc.board; }
  get isGuest() { return this.role === "guest"; }
  get canEdit() { return this.isGuest ? this.guestCanEdit : true; }
  get canUndo() { return !this.isGuest && this.history.canUndo; }
  get canRedo() { return !this.isGuest && this.history.canRedo; }
  get selected() { return this.selection.length ? tokenById(this.board, this.selection[0]) : null; }

  /** Where the selected token may still move, or null when nothing limits it. */
  get reach() {
    if (this.selection.length !== 1 || this.ground) return null;
    // Drawn every frame while panning: worked out once per board and token.
    const id = this.selection[0];
    if (this.reachFor?.board !== this.board || this.reachFor.id !== id) this.reachFor = { board: this.board, id, cells: reach(this.board, id) };
    return this.reachFor.cells;
  }
  get actingId() { return this.board.turns ? acting(this.board.turns) : null; }

  changed() { this.onChange(); }

  // ---- Changing the board ----

  /** Makes [e]: here, or by asking the host. */
  edit(e) {
    if (this.isGuest) {
      if (this.guestCanEdit) this.link?.request(e);
      return;
    }
    const next = applyEdit(this.board, e);
    if (next) this.commit(next, e, null);
  }

  /** A change made: recorded for undo, saved, sent on. [by] names a guest who made it. */
  commit(next, e, by) {
    this.history = this.history.push(next).trimmed(UNDO_LIMIT);
    this.#setBoard(next);
    this.host?.broadcastEdit(e, by);
  }

  /** A guest: the host's change arrived. Returns false when it does not fit this board, so a full copy is asked for. */
  receive(e) {
    const next = applyEdit(this.board, e);
    if (next) this.#setBoard(next);
    return next !== null;
  }

  /** A guest: the host's whole board arrived. */
  replace(doc) {
    this.doc = doc;
    this.history = new History(doc.board);
    this.#tidy();
    this.changed();
  }

  #setBoard(board) {
    this.doc = makeDoc({ ...this.doc, board, updatedAt: Date.now() });
    this.#tidy();
    this.scheduleSave();
    this.changed();
  }

  /** Drops selections and edits of tokens that are gone. */
  #tidy() {
    this.selection = this.selection.filter((id) => tokenById(this.board, id));
    if (this.editing && !tokenById(this.board, this.editing.id)) this.editing = null;
    if (this.ground && this.board.kind !== "BLOCKS") this.ground = null;
  }

  /** Changes that are not part of undo: the name, the look, the table. Guests see the name and the look, not the table. */
  setDoc(changes, send = true) {
    this.doc = makeDoc({ ...this.doc, ...changes, updatedAt: Date.now() });
    this.scheduleSave();
    if (send) this.host?.broadcastDoc();
    this.changed();
  }

  undo() { this.#step(this.history.undo()); }
  redo() { this.#step(this.history.redo()); }
  #step(h) {
    if (!h || this.isGuest) return;
    this.history = h;
    this.doc = makeDoc({ ...this.doc, board: h.present, updatedAt: Date.now() });
    this.#tidy();
    this.scheduleSave();
    this.host?.broadcastDoc();
    this.changed();
  }

  // ---- Saving ----

  scheduleSave() {
    if (!this.store) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), SAVE_DELAY_MS);
  }

  async save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (!this.store) return;
    try {
      await this.store.put("docs", this.doc.id, encodeDoc(this.doc));
      if (this.saveFailed) { this.saveFailed = false; this.onNote("Saved again."); }
    } catch {
      if (!this.saveFailed) this.onNote("Could not save the board. The browser's storage may be full. Save it to a file to keep a copy.");
      this.saveFailed = true;
    }
  }

  flush() { if (this.saveTimer) this.save(); }

  // ---- Selecting and moving ----

  select(id) {
    this.selection = id == null ? [] : [id];
    if (this.editing && this.editing.id !== id) this.editing = null;
    this.changed();
  }

  /** A box drawn round tokens: those [ids] become the group, in that order, up to MAX_GROUP. None clears it. */
  selectGroup(ids) {
    if (!this.canEdit || this.editing || this.placing || this.ground) return;
    this.selection = [...new Set(ids)].filter((id) => tokenById(this.board, id)).slice(0, MAX_GROUP);
    this.changed();
  }

  /** A long-press or Shift-click: with nothing selected it selects; otherwise the token joins or leaves the group. */
  groupToggle(at) {
    if (!this.canEdit || this.editing || this.placing || this.ground) return;
    const t = topTokenAt(this.board, at);
    if (!t) return;
    const s = this.selection;
    if (s.includes(t.id)) this.selection = s.filter((x) => x !== t.id);
    else if (s.length < MAX_GROUP) this.selection = [...s, t.id];
    this.changed();
  }

  /**
   * A tap on cell [at]. Shaping, it shapes; placing, it puts the stamp down. With a group selected, the group moves so
   * its first token lands there. With one token selected, a tap elsewhere moves it and on its own cell lets it go.
   * With nothing selected, a tap on a token selects it and on an empty cell does nothing.
   */
  tap(at) {
    if (!this.canEdit) {
      // A guest who may not edit still picks a token to see where it may go.
      const t = topTokenAt(this.board, at);
      this.select(t && t.id !== this.selection[0] ? t.id : null);
      return;
    }
    if (this.editing) return;
    if (this.ground) { if (!this.isGuest && this.board.kind === "BLOCKS") this.#shape(at); return; }
    if (this.placing) { this.#stampAt(at); return; }
    const picked = this.selection;
    if (picked.length >= 2) {
      const leader = tokenById(this.board, picked[0]);
      if (!leader || leader.location === at) { this.select(null); return; }
      const g = group(formationMoves(this.board, picked, at));
      if (g) this.edit(g);
      return;
    }
    const sel = this.selected;
    if (sel) {
      if (sel.location !== at) this.edit({ t: "move", id: sel.id, to: at });
      this.select(null);
      return;
    }
    const top = topTokenAt(this.board, at);
    if (top) this.select(top.id);
  }

  /** A token dragged to [to]. */
  drag(id, to) {
    if (!this.canEdit || this.ground) return;
    const t = tokenById(this.board, id);
    if (!t) return;
    if (this.selection.length >= 2 && this.selection.includes(id)) {
      const ids = [id, ...this.selection.filter((x) => x !== id)];
      const g = group(formationMoves(this.board, ids, to));
      if (g) this.edit(g);
      return;
    }
    if (t.location !== to) this.edit({ t: "move", id, to });
  }

  /** Turns [id] a quarter clockwise, or back. */
  turnToken(id, clockwise = true) {
    const t = tokenById(this.board, id);
    if (t && this.canEdit) this.edit({ t: "turn", id, facing: turned(t.facing, clockwise ? 1 : -1) });
  }

  /** Turns every selected character a quarter, in one Undo. Shapes and pieces have no facing to show. */
  turnSelection(clockwise = true) {
    if (!this.canEdit) return;
    const parts = this.selection.map((id) => tokenById(this.board, id)).filter((t) => t?.art.type === "sprite")
      .map((t) => ({ t: "turn", id: t.id, facing: turned(t.facing, clockwise ? 1 : -1) }));
    if (parts.length) this.edit(parts.length === 1 ? parts[0] : group(parts));
  }

  removeSelection() {
    if (!this.canEdit) return;
    const parts = this.selection.filter((id) => tokenById(this.board, id)).map((id) => ({ t: "remove", id }));
    if (parts.length) this.edit(parts.length === 1 ? parts[0] : group(parts));
    this.select(null);
  }

  // ---- Placing ----

  beginAdd() {
    if (!this.canEdit) return;
    Object.assign(this, { selection: [], placing: true, editing: null, ground: null });
    this.changed();
  }
  endAdd() { this.placing = false; this.changed(); }

  setStamp(stamp) {
    if (this.isGuest && stamp.art.type === "image") return;
    if (!validArt(stamp.art)) return;
    this.stamp = Object.freeze({ art: stamp.art, label: capLabel(stamp.label ?? "") });
    this.changed();
  }

  /** The tray's Add: the stamp on the free cell nearest the top middle, spreading out from there. */
  addStamp() {
    if (!this.canEdit || !this.placing) return;
    const b = this.board;
    const row = Math.floor(b.rows / ADD_ROW_DIVISOR), col = Math.floor(b.cols / 2);
    this.#stampAt(nearestEmptyTo(b, row, col) ?? row * b.cols + col);
  }

  #stampAt(at) {
    if (this.isGuest && this.board.tokens.length >= MAX_GUEST_TOKENS) {
      this.onNote(`This board holds ${MAX_GUEST_TOKENS} tokens, the most players can add to. The host can still add more.`);
      return;
    }
    this.edit({ t: "place", art: this.stamp.art, label: nextFreeLabel(this.stamp.label, this.board.tokens.map((t) => t.label)), location: at, facing: "S", owner: null });
  }

  // ---- Editing a token ----

  beginEdit(id) {
    const t = tokenById(this.board, id);
    if (!t || !this.canEdit) return;
    Object.assign(this, { selection: [id], placing: false, ground: null, editing: { id, stamp: { art: t.art, label: t.label } } });
    this.changed();
  }
  setEditStamp(stamp) {
    if (!this.editing || (this.isGuest && stamp.art.type === "image") || !validArt(stamp.art)) return;
    this.editing = { ...this.editing, stamp: { art: stamp.art, label: capLabel(stamp.label ?? "") } };
    this.changed();
  }
  saveEdit() {
    const e = this.editing;
    if (!e) return;
    const t = tokenById(this.board, e.id);
    this.editing = null;
    if (t) this.edit({ t: "change", id: e.id, art: e.stamp.art, label: e.stamp.label });
    this.changed();
  }
  endEdit() { this.editing = null; this.changed(); }

  // ---- Ground ----

  setGround(tool) {
    if (tool && (this.isGuest || this.board.kind !== "BLOCKS")) return;
    this.ground = tool;
    if (tool) Object.assign(this, { selection: [], placing: false, editing: null });
    this.changed();
  }
  setPaint(g) { this.setGround("PAINT"); if (this.ground === "PAINT") { this.paint = g; this.changed(); } }
  fillGround(g) { if (this.isGuest || this.board.kind !== "BLOCKS") return; this.setPaint(g); this.edit({ t: "fill", ground: g }); }
  generate() { if (!this.isGuest && this.board.kind === "BLOCKS") this.edit({ t: "terrain", terrain: generate(this.board.rows, this.board.cols) }); }

  /**
   * A drag with the ground tool: each cell it crosses is shaped once (so Raise lifts a cell one step, not once per
   * pointer move), and the whole stroke is one Undo step. [stroke] holds the cells changed so far, for the renderer.
   */
  beginStroke() {
    if (!this.ground || this.isGuest || this.board.kind !== "BLOCKS") return false;
    this.stroke = { from: this.history, crossed: new Set(), cells: new Set() };
    return true;
  }
  strokeAt(at) {
    const k = this.stroke;
    if (!k || at === null || k.crossed.has(at)) return;
    k.crossed.add(at);
    const before = this.board;
    this.#shape(at);
    if (this.board !== before) k.cells.add(at);
  }
  endStroke() {
    const k = this.stroke;
    if (!k) return;
    this.stroke = null;
    // The stroke's edits were pushed one by one: fold them into one step, from the board before the stroke.
    if (this.history !== k.from) this.history = k.from.push(this.history.present).trimmed(UNDO_LIMIT);
    this.changed();
  }

  #shape(at) {
    const t = this.board.terrain, tool = this.ground;
    if (tool === "PAINT") {
      if (t.ground(at) !== this.paint && !t.isHole(at)) this.edit({ t: "ground", location: at, ground: this.paint });
      return;
    }
    const h = t.height(at), blocked = t.isBlocked(at);
    if (t.isHole(at)) {
      if (tool === "RAISE" || tool === "HOLE") this.edit({ t: "cell", location: at, height: 0, blocked: false, hole: false });
      else if (tool === "BLOCK") this.edit({ t: "cell", location: at, height: 0, blocked: true, hole: false });
      return;
    }
    if (tool === "HOLE") { this.edit({ t: "cell", location: at, height: 0, blocked: false, hole: true }); return; }
    const height = tool === "RAISE" ? Math.min(MAX_HEIGHT, h + 1) : tool === "LOWER" ? Math.max(0, h - 1) : h;
    const block = tool === "BLOCK" ? !blocked : blocked;
    if (height !== h || block !== blocked) this.edit({ t: "cell", location: at, height, blocked: block, hole: false });
  }

  // ---- Turns and rules (the host's) ----

  setTurns(order) { if (!this.isGuest) this.edit({ t: "turns", order }); }
  nextTurn() { if (!this.isGuest) this.edit({ t: "next" }); }
  setSpeedRule(on) { if (!this.isGuest) this.edit({ t: "speedRule", on }); }
  setClimb(limit) { if (!this.isGuest) this.edit({ t: "climb", limit }); }
  setSpeed(id, speed) { if (!this.isGuest) this.edit({ t: "speed", id, speed }); }

  // ---- The table (the host's) ----

  setTable(changes) {
    if (this.isGuest) return;
    this.setDoc({ table: makeTable({ ...this.doc.table, ...changes }) }, false);
    this.host?.rightsChanged();
  }
  setPlayerCanEdit(id, edit) {
    if (this.isGuest) return;
    this.setDoc({ table: withRight(this.doc.table, id, edit) }, false);
    this.host?.rightsChanged();
  }

  /** The footprint the stamp or edit would take, for previews. */
  stampFootprint() { return footprintOf((this.editing?.stamp ?? this.stamp).art); }
}

/** A new board document. */
export function newDoc({ id, name, board }) {
  return makeDoc({ id, name, board, updatedAt: Date.now() });
}

export { withChanges };
