// Bit Board on the web: a free virtual tabletop grid, 2D or 3D, kept in this browser. Two screens, as in the app: the
// board list and the open board. Nothing is fetched from anywhere: the art ships with the page, boards stay on the
// device, and Wi-Fi play connects two browsers directly.

import { h, dialog, confirmDialog, note, pickFiles, segmented } from "./ui/dom.js";
import { Art, GROUND_NAMES, FLOOR_COLOURS } from "./ui/art.js";
import { BoardCanvas, describeToken } from "./ui/canvas.js";
import { Session } from "./ui/session.js";
import { Tray } from "./ui/tray.js";
import { fillIcons, icon } from "./ui/icons.js";
import {
  backgroundDialog, diceDialog, importCharacterDialog, joinDialog, newBoardDialog, offerDialog, playersDialog, renameDialog, turnsDialog,
} from "./ui/dialogs.js";
import { askPersistent, collectGarbage, openStore, readPrefs, writePrefs } from "./store/db.js";
import {
  BACKGROUND_SIDE, TOKEN_IMAGE_SIDE, decodePicture, download, exportBundle, fileName, readBundle, reencode,
} from "./store/files.js";
import { decodeDoc, encodeDoc, isWebOnly, makeDoc, CodecError } from "./core/codec.js";
import { acting, referencedImages, referencedSprites, tokenById } from "./core/board.js";
import { DEFAULT_TABLE, cleanName, newId } from "./core/table.js";
import { movementLeft } from "./core/paths.js";
import { GROUNDS, APP_MAX_CELLS } from "./core/limits.js";
import { roll } from "./core/random.js";
import { decodeSprite } from "./core/sprite.js";
import { Guest, Host } from "./net/play.js";

const $ = (id) => document.getElementById(id);
/** Runs a change to the saved boards, and says so when the browser refuses it (its storage full, or turned off). */
async function saving(work, failed) {
  try { await work(); } catch (e) { console.error(e); note(failed); }
}
const STORAGE_FULL = "The browser's storage may be full. Save boards you want to keep to a file, or delete some.";
const WEB_ONLY_EXPORT = `Boards bigger than ${APP_MAX_CELLS} × ${APP_MAX_CELLS} open on this page only, not in the Bit Board app.`;
const HOW_TO = "Tap +, choose a token, then tap Add or tap squares to place as many as you like. Tap Close when done. "
  + "Drag a token to move it, or tap it and then tap where it should go. Shift-click or long-press tokens to move them as a group, or draw a box round them: tap the Select button bottom right, or hold Shift, and drag. "
  + "Scroll or drag the board to pan, and pinch or Ctrl-scroll to zoom. Q and E turn the board a quarter. On a 3D board, right-drag, hold Space and drag, or twist with two fingers to turn it. "
  + "With the board focused, the arrow keys move a cursor and Enter taps. Your boards are kept in this browser. Save to file in the ⋮ menu keeps a copy anywhere.";

const prefs = readPrefs();
if (!prefs.playerId) { prefs.playerId = newId(); writePrefs(prefs); }
let store;
let session = null;
let guest = null;
let players = null;
let canvas = null;
let tray = null;
let mySprites = [];
const guestAssets = await openStore("tab");
const art = new Art(null, () => { canvas?.invalidate(); tray?.paint(); });
const dice = {};

// ---- Start ----

// Boards are kept in this browser. Where it keeps nothing (some private windows) they last for this tab, and the page says so.
store = await openStore("browser");
art.useStore(store);
if (store.fellBack) note("This browser is not keeping data for this page, so boards last only while this tab is open. Save them to a file to keep a copy.");
else askPersistent();

canvas = new BoardCanvas($("bb-canvas"), $("bb-live"), art);
tray = new Tray($("bb-tray"), {
  session: () => session,
  art,
  photos: () => session ? [...referencedImages(session.board)].concat(session.recentPhotos ?? []).filter((v, i, a) => a.indexOf(v) === i) : [],
  mySprites: () => mySprites,
  upload: uploadPhoto,
  importCharacter,
  swapSide() {
    prefs.traySide = prefs.traySide === "left" ? "right" : "left";
    writePrefs(prefs);
    placeTray();
  },
});
canvas.onDrawn = placeCard;
fillIcons();
placeTray();
wireBoardControls();
await showList();
document.documentElement.classList.add("bb-ready");

// ---- The board list ----

async function showList() {
  $("bb-board").hidden = true;
  $("bb-list").hidden = false;
  document.body.classList.remove("bb-playing");
  document.title = "Bit Board: a free virtual tabletop | N8Codes";
  const docs = [];
  for (const [, text] of await store.entries("docs")) {
    try { docs.push(decodeDoc(text)); } catch { /* a damaged record is left out of the list */ }
  }
  docs.sort((a, b) => b.updatedAt - a.updatedAt);
  const list = $("bb-boards");
  const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
  list.replaceChildren(...docs.map((doc) => {
    const b = doc.board;
    // Just 2D or 3D (owner, 2026-12-14): the grid's shape is a choice in New board, not part of a board's label.
    const kind = b.kind === "BLOCKS" ? "3D" : "2D";
    const count = b.tokens.length === 1 ? "1 token" : `${b.tokens.length} tokens`;
    // One row per board: the row opens it, and its ⋮ holds the rest.
    const more = h("button", { type: "button", class: "bb-icon-btn", "aria-label": `More for ${doc.name}`, title: "More",
      "aria-haspopup": "menu", onclick: () => rowMenu(more, doc) }, icon("more"));
    return h("li", { class: "bb-board-item" },
      h("button", { type: "button", class: "bb-open", onclick: () => openDoc(doc) },
        h("span", { class: `bb-kind${b.kind === "BLOCKS" ? " is-3d" : ""}`, "aria-hidden": "true" }, kind),
        h("span", { class: "bb-open-text" }, h("strong", {}, doc.name),
          h("small", {}, `${b.cols} × ${b.rows} · ${count} · ${when.format(doc.updatedAt)}`))),
      more);
  }));
  $("bb-empty").hidden = docs.length > 0;
  $("bb-export-all").disabled = docs.length === 0;
  mySprites = await spritesIn(store);
}

async function spritesIn(s) {
  return (await s.entries("sprites")).map(([id, v]) => ({ id, name: v.name }));
}

$("bb-new").addEventListener("click", async () => {
  // Fit screen fills what a board gets: the window under the site header.
  const top = document.querySelector(".bb-head")?.getBoundingClientRect().bottom ?? 0;
  const made = await newBoardDialog({ width: window.innerWidth, height: Math.max(320, window.innerHeight - top) });
  if (!made) return;
  const picture = made.picture ? newId() : null;
  const doc = makeDoc({ id: newId(), name: made.name, board: made.board, appearance: { ...made.appearance, background: picture }, table: DEFAULT_TABLE });
  let saved = false;
  await saving(async () => {
    if (picture) await store.put("images", picture, made.picture);
    await store.put("docs", doc.id, encodeDoc(doc));
    saved = true;
  }, `Could not save the new board. ${STORAGE_FULL}`);
  if (saved) openDoc(doc);
});

$("bb-import").addEventListener("click", async () => {
  const [file] = await pickFiles(".json,application/json");
  if (!file) return;
  let bundle;
  try { bundle = await readBundle(file); } catch (e) { note(e instanceof CodecError ? `That file could not be opened: ${e.message}.` : "That file could not be opened."); return; }
  let n = 0, opened = null;
  await saving(async () => {
    const taken = new Set(await store.keys("docs"));
    for (const [id, blob] of bundle.images) if (!(await store.get("images", id))) await store.put("images", id, blob);
    for (const [id, s] of bundle.sprites) if (!(await store.get("sprites", id))) await store.put("sprites", id, s);
    for (const doc of bundle.docs) {
      const id = taken.has(doc.id) ? newId() : doc.id;
      await store.put("docs", id, encodeDoc(makeDoc({ ...doc, id })));
      opened = id;
      n++;
    }
  }, `Could not add every board. ${STORAGE_FULL}`);
  if (n) note(`Added ${n === 1 ? "1 board" : `${n} boards`}.${bundle.skipped ? ` ${bundle.skipped} could not be read.` : ""}`);
  // One board opens straight away: Open file is how a saved session is picked up again.
  if (n === 1 && opened) { const text = await store.get("docs", opened); if (text) openDoc(decodeDoc(text)); return; }
  showList();
});

$("bb-export-all").addEventListener("click", async () => {
  const docs = [];
  for (const [, text] of await store.entries("docs")) { try { docs.push(decodeDoc(text)); } catch { /* skipped */ } }
  if (docs.length) exportDocs(docs, "Bit Board boards");
});

/** A board row's menu, under its ⋮ button: Save to file, Rename, Delete. */
function rowMenu(button, doc) {
  const menu = $("bb-row-menu");
  const item = (label, act, danger = false) => h("button", { type: "button", class: danger ? "danger" : null,
    onclick: () => { menu.hidePopover(); act(); } }, label);
  menu.replaceChildren(
    item("Save to file", () => exportDocs([doc])),
    item("Rename", async () => {
      const name = await renameDialog(doc.name);
      if (!name) return;
      await saving(() => store.put("docs", doc.id, encodeDoc(makeDoc({ ...doc, name, updatedAt: Date.now() }))), `Could not rename the board. ${STORAGE_FULL}`);
      showList();
    }),
    item("Delete", async () => {
      if (!(await confirmDialog("Delete board", `Delete “${doc.name}”? This cannot be undone.`, "Delete", true))) return;
      await saving(async () => { await store.delete("docs", doc.id); await collectGarbage(store); }, "Could not delete the board. Try again.");
      showList();
    }, true),
  );
  menu.showPopover();
  const r = button.getBoundingClientRect();
  menu.style.top = `${Math.round(Math.min(r.bottom + 4, innerHeight - menu.offsetHeight - 8))}px`;
  menu.style.right = `${Math.round(Math.max(8, innerWidth - r.right))}px`;
  menu.querySelector("button")?.focus();
}

async function exportDocs(docs, name = docs[0].name) {
  download(await exportBundle(store, docs), fileName(name));
  if (docs.some((d) => isWebOnly(d.board))) note(WEB_ONLY_EXPORT);
}

$("bb-join").addEventListener("click", () => {
  joinDialog(prefs, async (name, code) => {
    prefs.name = name;
    writePrefs(prefs);
    guest?.leave();
    await guestAssets.clear();
    guest = new Guest(prefs, guestAssets, art, guestUi());
    return guest.answer(code);
  });
});

// ---- The open board ----

function openDoc(doc, { asGuest = false } = {}) {
  session = new Session({
    doc,
    store: asGuest ? null : store,
    assets: asGuest ? guestAssets : store,
    onChange: render,
    onNote: note,
  });
  art.useStore(asGuest ? guestAssets : store);
  $("bb-list").hidden = true;
  $("bb-board").hidden = false;
  document.body.classList.add("bb-playing");
  canvas.open(session);
  if (!asGuest) spritesIn(store).then((s) => { mySprites = s; });
  render();
  $("bb-canvas").focus({ preventScroll: true });
  return session;
}

async function closeBoard() {
  if (session?.host) {
    if (!(await confirmDialog("Stop hosting", "Players leave the board when you close it.", "Stop hosting", true))) return;
    session.host.stop();
  }
  if (guest) { guest.leave(); guest = null; art.useStore(store); }
  session?.flush();
  session = null;
  showList();
}

function render() {
  const s = session;
  if (!s) return;
  const b = s.board;
  document.title = `${s.doc.name} · Bit Board | N8Codes`;
  $("bb-title").textContent = s.doc.name;
  $("bb-status").textContent = status();
  $("bb-turns").hidden = s.isGuest;
  $("bb-undo").hidden = s.isGuest;
  $("bb-redo").hidden = s.isGuest;
  $("bb-undo").disabled = !s.canUndo;
  $("bb-redo").disabled = !s.canRedo;
  $("bb-add").disabled = !s.canEdit;
  // Select a group: on for one box, and off whenever a box could not be drawn.
  const select = $("bb-select"), canBox = s.canEdit && !s.placing && !s.editing && !s.ground;
  if (!canBox) canvas.boxMode = false;
  select.hidden = !s.canEdit;
  select.disabled = !canBox;
  select.classList.toggle("on", !!canvas.boxMode);
  select.setAttribute("aria-pressed", String(!!canvas.boxMode));
  // The selected token's card: what it is, and what can be done to it. Placed over it after each frame (placeCard).
  const sel = s.selection.map((id) => tokenById(b, id)).filter(Boolean);
  const card = $("bb-card");
  card.hidden = sel.length === 0 || s.placing || !!s.editing || !!s.ground;
  if (!card.hidden) {
    $("bb-card-name").textContent = sel.length === 1 ? describeToken(sel[0]) + movesLeft(sel[0]) : `${sel.length} selected`;
    $("bb-rotate").hidden = !s.canEdit || !sel.some((t) => t.art.type === "sprite");
    $("bb-edit").hidden = !s.canEdit || sel.length !== 1;
    $("bb-delete").hidden = !s.canEdit;
  }
  // The turn chip.
  const chip = $("bb-turn");
  chip.hidden = !b.turns;
  if (b.turns) {
    const t = tokenById(b, acting(b.turns));
    $("bb-turn-text").textContent = `Round ${b.turns.round} – ${t ? describeToken(t) : ""}${t ? movesLeft(t) : ""}`;
    $("bb-next").hidden = s.isGuest;
  }
  // Terrain tools.
  const ground = $("bb-ground");
  ground.hidden = !s.ground;
  if (s.ground) {
    for (const btn of ground.querySelectorAll("[data-tool]")) {
      const on = btn.dataset.tool === s.ground;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", String(on));
    }
    $("bb-paint").value = s.paint;
  }
  tray.render();
  canvas.invalidate();
  players?.refresh();
}

/** Puts the card just above the selected token (the group's first), or below it when there is no room, inside the board. */
function placeCard() {
  const card = $("bb-card");
  if (card.hidden || !session) return;
  const box = canvas.boxOf(session.selection[0]);
  card.style.visibility = box ? "" : "hidden";
  if (!box) return;
  const stage = card.parentElement, gap = 8, edge = 8;
  // Never over the floating toolbars at the top.
  const bar = stage.querySelector(".bb-float-right");
  const top = bar.offsetTop + bar.offsetHeight + gap;
  const w = card.offsetWidth, hh = card.offsetHeight;
  const x = Math.min(stage.clientWidth - w - edge, Math.max(edge, box.x - w / 2));
  let y = box.top - hh - gap;
  if (y < top) y = Math.min(stage.clientHeight - hh - edge, box.bottom + gap);
  card.style.transform = `translate(${Math.round(x)}px, ${Math.round(Math.max(top, y))}px)`;
}

/** Docks the tray on the side the player chose. */
function placeTray() {
  $("bb-board").classList.toggle("tray-left", prefs.traySide === "left");
}

function movesLeft(t) {
  const left = session && movementLeft(session.board, t.id);
  return left == null ? "" : ` · ${left === 1 ? "1 move left" : `${left} moves left`}`;
}

function status() {
  const s = session;
  if (guest && s.isGuest) return `${guest.hostName}'s board · ${s.guestCanEdit ? "You can edit" : "View only"}`;
  if (s.host) {
    const n = s.host.guests.size;
    return n === 0 ? "Hosting · Waiting for players" : `Hosting · ${n === 1 ? "1 player" : `${n} players`}`;
  }
  return "";
}

function wireBoardControls() {
  $("bb-back").addEventListener("click", closeBoard);
  $("bb-select").addEventListener("click", () => { canvas.boxMode = !canvas.boxMode; render(); });
  $("bb-zoom-in").addEventListener("click", () => canvas.zoomBy(1.25));
  $("bb-zoom-out").addEventListener("click", () => canvas.zoomBy(0.8));
  $("bb-add").addEventListener("click", () => session?.beginAdd());
  $("bb-dice").addEventListener("click", () => diceDialog((n, sides) => rollShared(n, sides), dice));
  $("bb-turns").addEventListener("click", () => session && !session.isGuest && turnsDialog(session));
  $("bb-undo").addEventListener("click", () => session?.undo());
  $("bb-redo").addEventListener("click", () => session?.redo());
  $("bb-rotate").addEventListener("click", () => session?.turnSelection(true));
  $("bb-edit").addEventListener("click", () => session?.beginEdit(session.selection[0]));
  $("bb-delete").addEventListener("click", () => session?.removeSelection());
  $("bb-done").addEventListener("click", () => session?.select(null));
  $("bb-next").addEventListener("click", () => session?.nextTurn());
  for (const btn of document.querySelectorAll("#bb-ground [data-tool]")) btn.addEventListener("click", () => session?.setGround(btn.dataset.tool));
  const paint = $("bb-paint");
  paint.replaceChildren(...GROUNDS.map((g) => h("option", { value: g }, GROUND_NAMES[g])));
  paint.addEventListener("change", () => session?.setPaint(paint.value));
  $("bb-fill").addEventListener("click", () => session?.fillGround(paint.value));
  $("bb-generate").addEventListener("click", async () => {
    if (await confirmDialog("Generate", "Replace this board's ground with new hills, water and rock? Undo brings it back.", "Generate")) session?.generate();
  });
  $("bb-ground-done").addEventListener("click", () => session?.setGround(null));
  $("bb-menu").addEventListener("beforetoggle", (e) => { if (e.newState === "open") buildMenu(); });
  document.addEventListener("keydown", shortcuts);
  window.addEventListener("pagehide", () => session?.flush());
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") session?.flush(); });
}

/** The ⋮ menu, in the app's order, built for what this player may do now. */
function buildMenu() {
  const s = session;
  if (!s) return;
  const blocks = s.board.kind === "BLOCKS";
  const item = (label, act, show = true) => show ? h("button", { type: "button", onclick: () => { $("bb-menu").hidePopover(); act(); } }, label) : null;
  const hasPicture = !!s.doc.appearance.background;
  $("bb-menu").replaceChildren(...[
    // Named as the app names it (Host over Bluetooth there). Once hosting, the same dialog lists who is at the table.
    item(s.host ? "Players" : "Host over Wi-Fi (beta)", openPlayers, !s.isGuest),
    item("Stop hosting", stopHosting, !!s.host),
    item("Save a copy", saveCopy, s.isGuest && s.guestCanCopy),
    // "Background" as the app names it: the scene around the board. A picture under a 2D board is "Background image".
    item("Background", () => backgroundDialog(s)),
    item(blocks ? "Floor" : "", () => floorDialog(), blocks && !s.isGuest && !hasPicture),
    item(blocks ? "Floor image" : "Background image", () => setPicture(), !s.isGuest),
    item(blocks ? "Remove floor image" : "Remove background image", () => s.setDoc({ appearance: { ...s.doc.appearance, background: null } }), !s.isGuest && hasPicture),
    item("Terrain", () => s.setGround("RAISE"), blocks && !s.isGuest),
    item("Rename", async () => { const n = await renameDialog(s.doc.name); if (n) s.setDoc({ name: n }); }, !s.isGuest),
    item("Save to file", () => exportDocs([s.doc]), !s.isGuest),
    h("hr"),
    item("Rotate board", () => canvas.turnView(1)),
    item("Fit board to screen", () => canvas.fit()),
    item("How to play", () => dialog({ title: "How to play", body: h("p", {}, HOW_TO) })),
  ].filter(Boolean));
}

function rollShared(n, sides) {
  const r = guest && session?.isGuest ? guest.roll(n, sides) : roll(n, sides);
  if (session?.host) session.host.rolled(r);
  return r;
}

async function floorDialog() {
  const s = session;
  await dialog({
    title: "Floor",
    body: segmented("Floor", FLOOR_COLOURS.map((f) => ({ value: f.argb, label: f.name })), s.doc.appearance.floor ?? FLOOR_COLOURS[0].argb,
      (v) => s.setDoc({ appearance: { ...s.doc.appearance, floor: v === FLOOR_COLOURS[0].argb ? null : v } })),
  });
}

async function setPicture() {
  const [file] = await pickFiles("image/png,image/jpeg,image/webp,image/gif");
  if (!file || !session) return;
  try {
    const bitmap = await decodePicture(file);
    const { blob } = await reencode(bitmap, BACKGROUND_SIDE);
    bitmap.close();
    const id = newId();
    await store.put("images", id, blob);
    session.setDoc({ appearance: { ...session.doc.appearance, background: id } });
  } catch (e) { note(`That image could not be used${e instanceof CodecError ? `: ${e.message}` : ""}.`); }
}

async function uploadPhoto() {
  const s = session;
  if (!s || s.isGuest) return;
  const [file] = await pickFiles("image/png,image/jpeg,image/webp,image/gif");
  if (!file) return;
  try {
    const bitmap = await decodePicture(file);
    const { blob } = await reencode(bitmap, TOKEN_IMAGE_SIDE);
    bitmap.close();
    const id = newId();
    await store.put("images", id, blob);
    s.recentPhotos = [...(s.recentPhotos ?? []), id];
    const art = { type: "image", imageId: id };
    if (s.editing) s.setEditStamp({ art, label: s.editing.stamp.label }); else s.setStamp({ art, label: s.stamp.label });
  } catch (e) { note(`That image could not be used${e instanceof CodecError ? `: ${e.message}` : ""}.`); }
}

async function importCharacter() {
  const made = await importCharacterDialog();
  if (!made || !session) return;
  if (session.isGuest) {
    guest.offer(made.name, made.bytes);
    note("Sent to the host.");
    return;
  }
  const id = newId();
  let saved = false;
  await saving(async () => { await store.put("sprites", id, made); saved = true; }, `Could not keep the character. ${STORAGE_FULL}`);
  if (!saved) return;
  mySprites = await spritesIn(store);
  const art = { type: "sprite", sprite: id, custom: true, skin: 0 };
  if (session.editing) session.setEditStamp({ art, label: session.editing.stamp.label }); else session.setStamp({ art, label: session.stamp.label });
}

// ---- Hosting ----

function ensureHost() {
  if (session.host) return session.host;
  const host = new Host(session, prefs.name || "The host", {
    note,
    changed: render,
    rolled: (by, r) => note(rolledText(by, r)),
    offer: (from, name, set) => offerDialog(from, name, set).then(async (ok) => { if (ok) setTimeout(async () => { mySprites = await spritesIn(store); render(); }, 0); return ok; }),
  });
  render();
  return host;
}

function openPlayers() {
  players = playersDialog(session, ensureHost);
  players.done.then(() => { players = null; });
}

async function stopHosting() {
  if (!session?.host) return;
  if (await confirmDialog("Stop hosting", "Players leave the board now.", "Stop hosting", true)) { session.host.stop(); render(); }
}

function rolledText(by, r) {
  const what = `${r.count}d${r.sides}`;
  return r.count > 1 ? `${by} rolled ${what}: ${r.values.join(", ")}. Total ${r.total}.` : `${by} rolled ${what}: ${r.values[0]}.`;
}

// ---- Joining ----

function guestUi() {
  return {
    welcome(doc, g) {
      document.querySelector("dialog[open]")?.close();
      const s = openDoc(doc, { asGuest: true });
      mySprites = [];
      note(`Joined ${g.hostName}'s board.`);
      return s;
    },
    note,
    changed: () => { refreshGuestSprites(); render(); },
    rolled: (by, r) => note(rolledText(by, r)),
    offered: (ok) => { note(ok ? "The host accepted your character." : "The host declined your character."); refreshGuestSprites(); },
    failed: (text) => note(text),
    async ended(reason) {
      if (!session?.isGuest) return;
      const text = reason === "removed" ? "The host removed you from the board." : `${guest?.hostName ?? "The host"} stopped hosting, or the link dropped. The board stays on screen as it was. To join again, go back and tap Join.`;
      session.guestCanEdit = false;
      render();
      await dialog({ title: "Wi-Fi board ended", body: h("p", {}, text) });
    },
  };
}

async function refreshGuestSprites() {
  if (!guest) return;
  const out = [];
  for (const id of guest.mine ?? []) { const v = await guestAssets.get("sprites", id); if (v) out.push({ id, name: v.name }); }
  mySprites = out;
  tray.render();
}

async function saveCopy() {
  const s = session;
  if (!s?.isGuest || !s.guestCanCopy) return;
  const copy = makeDoc({ ...s.doc, id: newId(), name: cleanName(`${s.doc.name} (copy)`) ?? "Board (copy)", table: DEFAULT_TABLE, updatedAt: Date.now() });
  const images = referencedImages(s.board);
  if (s.doc.appearance.background) images.add(s.doc.appearance.background);
  await saving(async () => {
    for (const id of images) { const v = await guestAssets.get("images", id); if (v) await store.put("images", id, v); }
    for (const id of referencedSprites(s.board)) { const v = await guestAssets.get("sprites", id); if (v && decodeSprite(v.bytes)) await store.put("sprites", id, v); }
    await store.put("docs", copy.id, encodeDoc(copy));
    note("Saved a copy to your boards.");
  }, `Could not save a copy. ${STORAGE_FULL}`);
}

// ---- Keys ----

function shortcuts(e) {
  if (!session || $("bb-board").hidden || document.querySelector("dialog[open]")) return;
  const t = e.target;
  if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (mod && key === "z") { e.preventDefault(); if (e.shiftKey) session.redo(); else session.undo(); return; }
  if (mod && key === "y") { e.preventDefault(); session.redo(); return; }
  if (mod || e.altKey) return;
  if (e.key === "Delete" || e.key === "Backspace") { if (session.selection.length) { e.preventDefault(); session.removeSelection(); } return; }
  if (key === "r" && session.selection.length) { e.preventDefault(); session.turnSelection(!e.shiftKey); return; }
  if (key === "q") { canvas.turnView(-1); return; }
  if (key === "e") { canvas.turnView(1); return; }
  if (e.key === "Escape") {
    if (canvas.boxMode) { canvas.boxMode = false; render(); }
    else if (session.editing) session.endEdit();
    else if (session.placing) session.endAdd();
    else if (session.ground) session.setGround(null);
    else if (session.selection.length) session.select(null);
  }
}
