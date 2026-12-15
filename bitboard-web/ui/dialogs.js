// The page's dialogs, worded and ordered as the app's: New board, Rename, Dice, Turns, Background, Players (host and
// invite), Join, Import a character, and a guest's character offered to the host.

import { confirmDialog, dialog, field, h, note, pickFiles, put, segmented, textInput, toggle } from "./dom.js";
import { BACKDROPS, DEFAULT_BACKDROP, FLOOR_COLOURS, SPRITES, css, rgbaToArgb, argbToRgba } from "./art.js";
import { describeToken } from "./canvas.js";
import { BLOCK_SIDES, DEFAULT_BLOCK_SIDE, PRESETS, matchImage } from "../core/sizes.js";
import { APP_MAX_CELLS, MAX_CELLS, MAX_HEIGHT, MAX_SPEED, MIN_CELLS, DEFAULT_CLIMB, cellsToFill } from "../core/limits.js";
import { makeBoard, tokenById } from "../core/board.js";
import { MAX_DICE, STANDARD_SIDES, roll } from "../core/random.js";
import { MAX_TOKEN_CAP, cleanName } from "../core/table.js";
import { LAYOUTS, MIRROR, PROBLEM_TEXT, assemble, cut, encodeSprite, framesOf, layoutsFor } from "../core/sprite.js";
import { BACKGROUND_SIDE, cleanSpriteName, decodePicture, reencode } from "../store/files.js";

const WEB_ONLY_NOTE = `Boards bigger than ${APP_MAX_CELLS} × ${APP_MAX_CELLS} open on this page only, not in the Bit Board app.`;
const SHAPE_NAMES = { "1:1": "Square", "4:3": "Landscape", "3:2": "Landscape", "16:9": "Widescreen", "3:4": "Portrait", "9:16": "Portrait" };
const PICTURE_TYPES = "image/png,image/jpeg,image/webp,image/gif";

const clampInt = (v, lo, hi, d) => { const n = Number.parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

/** Reads a picked picture as a board background or floor: decoded, scaled down to 4096 px, re-encoded. */
async function pickPicture() {
  const [file] = await pickFiles(PICTURE_TYPES);
  if (!file) return null;
  let bitmap;
  try { bitmap = await decodePicture(file); } catch (e) { note(`That image could not be used: ${e.message}.`); return null; }
  const { blob, width, height } = await reencode(bitmap, BACKGROUND_SIDE);
  const reduced = Math.max(bitmap.width, bitmap.height) > BACKGROUND_SIDE ? Math.max(bitmap.width, bitmap.height) : null;
  bitmap.close();
  return { blob, width, height, reduced };
}

/**
 * New board. [area] is the board area's size in CSS px, for Fit screen. Resolves with
 * {name, board, appearance, picture: Blob|null} or null.
 */
/** The scene a new 3D board stands on (owner, 2026-12-14): the clouds, not the 2D default table. */
export const BLOCKS_BACKDROP = "clouds";

export function newBoardDialog(area) {
  const st = { kind: "FLAT", cells: "SQUARE", size: "fit", side: DEFAULT_BLOCK_SIDE, floor: null, picture: null, cols: 24, rows: 18,
    backdrop: DEFAULT_BACKDROP, custom: false };
  const name = textInput("", 40, { placeholder: "New board" });
  const sizeArea = h("div");
  const pictureArea = h("div");
  const warn = h("p", { class: "bb-hint", role: "status" });
  const fit = cellsToFill(area.width, area.height);

  const size = () => {
    if (st.kind === "BLOCKS") {
      if (st.size === "custom") return { cols: st.cols, rows: st.rows };
      if (st.picture && st.size === "match") return matchImage(st.picture.width, st.picture.height);
      return { cols: st.side, rows: st.side };
    }
    if (st.size === "fit") return fit;
    if (st.size === "match" && st.picture) return matchImage(st.picture.width, st.picture.height);
    if (st.size === "custom") return { cols: st.cols, rows: st.rows };
    const p = PRESETS.find((x) => x.id === st.size);
    return p ? { cols: p.cols, rows: p.rows } : fit;
  };

  const drawSize = () => {
    const sel = h("select", { onchange: () => { st.size = sel.value; drawSize(); } });
    const opt = (value, text) => h("option", { value, selected: st.size === value }, text);
    if (st.kind === "BLOCKS") {
      if (!["custom", "match"].includes(st.size) && !st.size.startsWith("side:")) st.size = `side:${st.side}`;
      sel.append(...BLOCK_SIDES.map((n) => opt(`side:${n}`, `${n} × ${n} blocks${n > APP_MAX_CELLS ? " · this page only" : ""}`)));
      if (st.picture) sel.append(opt("match", "Match image"));
      sel.append(opt("custom", "Custom size"));
      sel.onchange = () => { st.size = sel.value; if (sel.value.startsWith("side:")) st.side = Number(sel.value.slice(5)); drawSize(); };
    } else {
      if (st.size.startsWith("side:")) st.size = "fit";
      sel.append(opt("fit", `Fit screen · ${fit.cols} × ${fit.rows} squares`));
      if (st.picture) sel.append(opt("match", "Match image"));
      const groups = new Map();
      for (const p of PRESETS) {
        const key = SHAPE_NAMES[p.ratio] ?? p.ratio;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(p);
      }
      for (const [g, list] of groups) {
        sel.append(h("optgroup", { label: g }, list.map((p) => opt(p.id, `${p.ratio}${p.name ? ` ${p.name}` : ""} · ${p.cols} × ${p.rows} squares${p.webOnly ? " · this page only" : ""}`))));
      }
      sel.append(opt("custom", "Custom size"));
    }
    const parts = [field("Board size", sel)];
    if (st.size === "custom") {
      const w = h("input", { type: "number", min: MIN_CELLS, max: MAX_CELLS, value: st.cols, inputmode: "numeric" });
      const hh = h("input", { type: "number", min: MIN_CELLS, max: MAX_CELLS, value: st.rows, inputmode: "numeric" });
      const upd = () => { st.cols = clampInt(w.value, MIN_CELLS, MAX_CELLS, st.cols); st.rows = clampInt(hh.value, MIN_CELLS, MAX_CELLS, st.rows); check(); };
      w.addEventListener("change", upd);
      hh.addEventListener("change", upd);
      parts.push(h("div", { class: "bb-pair" }, field("Width", w), field("Height", hh)),
        h("small", { class: "bb-hint" }, `Width × height in ${st.kind === "BLOCKS" ? "blocks" : "squares"}, from ${MIN_CELLS} up to ${MAX_CELLS}.`));
    }
    sizeArea.replaceChildren(...parts);
    check();
  };

  const check = () => {
    const s = size();
    warn.textContent = s.cols > APP_MAX_CELLS || s.rows > APP_MAX_CELLS ? WEB_ONLY_NOTE : "";
  };

  const unmatch = () => { if (st.size === "match") st.size = st.kind === "BLOCKS" ? `side:${st.side}` : "fit"; };
  // A 2D board's Background, as the app's New board has it: Custom image first, then the scenes, with a picture of the
  // one chosen. A 3D board has its floor here instead and starts on the clouds; its scene is changed from its menu.
  const drawBackground = () => {
    const sel = h("select", { onchange: () => {
      st.custom = sel.value === "custom";
      if (!st.custom) { st.backdrop = sel.value; st.picture = null; unmatch(); }
      drawPicture(); drawSize();
    } }, h("option", { value: "custom", selected: st.custom }, "Custom image"),
    BACKDROPS.map((b) => h("option", { value: b.id, selected: !st.custom && st.backdrop === b.id }, b.name)));
    const preview = st.custom ? null : st.backdrop === "black" ? h("span", { class: "bb-table-pic bb-new-scene is-black", "aria-hidden": "true" })
      : h("img", { class: "bb-table-pic bb-new-scene", src: new URL(`../art/scenes/${st.backdrop}.png`, import.meta.url).href, alt: "", decoding: "async" });
    return [field("Background", sel), preview];
  };

  const drawPicture = () => {
    if (st.kind === "FLAT" && !st.custom) { pictureArea.replaceChildren(...drawBackground().filter(Boolean)); return; }
    const label = st.kind === "BLOCKS" ? "Floor image" : "Background image";
    const kept = st.picture ? h("small", { class: "bb-hint" },
      `Kept at ${st.picture.width} × ${st.picture.height} px.${st.picture.reduced ? ` Reduced from ${st.picture.reduced} px on its long side.` : ""}`) : null;
    const buttons = h("div", { class: "bb-row" },
      h("button", { type: "button", onclick: async () => { const p = await pickPicture(); if (p) { st.picture = p; st.size = "match"; drawPicture(); drawSize(); } } },
        st.picture ? "Change image" : "Upload image"),
      st.picture ? h("button", { type: "button", onclick: () => { st.picture = null; unmatch(); drawPicture(); drawSize(); } },
        st.kind === "BLOCKS" ? "Remove floor image" : "Remove background image") : null);
    const floors = st.kind === "BLOCKS" && !st.picture ? segmented("Floor", FLOOR_COLOURS.map((f) => ({ value: f.argb, label: f.name })), st.floor ?? FLOOR_COLOURS[0].argb,
      (v) => { st.floor = v === FLOOR_COLOURS[0].argb ? null : v; }) : null;
    const background = st.kind === "FLAT" ? drawBackground() : [];
    pictureArea.replaceChildren(...[...background, floors, h("div", { class: "bb-field" }, h("span", { class: "bb-label" }, label), buttons, kept)].filter(Boolean));
  };

  const cellsRow = h("div");
  const drawCells = () => {
    cellsRow.replaceChildren(st.kind === "BLOCKS" ? segmented("Grid", [{ value: "SQUARE", label: "Square" }, { value: "HEX", label: "Hex" }], st.cells, (v) => { st.cells = v; }) : "");
  };
  const kind = segmented("Board", [{ value: "FLAT", label: "2D" }, { value: "BLOCKS", label: "3D" }], st.kind, (v) => {
    st.kind = v;
    if (v === "FLAT") { st.cells = "SQUARE"; if (st.picture) st.custom = true; }
    drawCells(); drawSize(); drawPicture();
  });
  drawCells(); drawSize(); drawPicture();

  return dialog({
    title: "New board",
    wide: true,
    body: h("div", { class: "bb-form" }, field("Name", name), kind, cellsRow, sizeArea, pictureArea, warn,
      h("p", { class: "bb-info" }, "Boards are saved in this browser. Use Save to file now and then so you never lose one.")),
    actions: [{ label: "Cancel" }, { label: "Create", primary: true }],
  }).then((r) => {
    if (r !== "Create") return null;
    const { cols, rows } = size();
    const board = makeBoard({ rows, cols, kind: st.kind, cells: st.kind === "BLOCKS" ? st.cells : "SQUARE" });
    return {
      name: cleanName(name.value) ?? "Board",
      board,
      appearance: st.kind === "BLOCKS" ? { floor: st.floor, backdrop: BLOCKS_BACKDROP }
        : { floor: null, backdrop: st.backdrop === DEFAULT_BACKDROP ? null : st.backdrop },
      picture: st.kind === "BLOCKS" || st.custom ? st.picture?.blob ?? null : null,
    };
  });
}

export async function renameDialog(current) {
  const input = textInput(current, 40);
  const r = await dialog({ title: "Rename", body: field("Name", input), actions: [{ label: "Cancel" }, { label: "Rename", primary: true }] });
  return r === "Rename" ? cleanName(input.value) : null;
}

// ---- Dice, as the app's PolyDice draws them ----

/** Each die's colour, so a d8 and a d20 read apart at a glance. */
const DIE_COLOURS = { 4: "#ff4d4d", 6: "#ff9a3d", 8: "#ffe066", 10: "#3dff8a", 12: "#7fe9ff", 20: "#b06bff" };
const dieColour = (sides) => DIE_COLOURS[sides] ?? "#ff5fc8";
const DICE_ROLL_MS = 3000;
const DICE_TUMBLE_FRAME_MS = 70;

/** A die's outline in a 100 by 100 box: triangle d4, square d6, diamond d8, kite d10, pentagon d12, hexagon d20, decagon d100. */
function dieOutline(sides) {
  const polygon = (n) => {
    const pts = [];
    for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (2 * Math.PI * i) / n; pts.push(`${(50 + 47 * Math.cos(a)).toFixed(1)} ${(50 + 47 * Math.sin(a)).toFixed(1)}`); }
    return `M${pts.join("L")}Z`;
  };
  switch (sides) {
    case 4: return "M50 4L97 90H3Z";
    case 6: return "M24 10H76A14 14 0 0 1 90 24V76A14 14 0 0 1 76 90H24A14 14 0 0 1 10 76V24A14 14 0 0 1 24 10Z";
    case 8: return polygon(4);
    case 10: return "M50 3L95 45L50 97L5 45Z";
    case 12: return polygon(5);
    case 20: return polygon(6);
    default: return polygon(10);
  }
}

/** A die showing [text]: its outline in its colour, brighter when [lit]. */
function die(sides, text, lit, tag = "span", attrs = {}) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "bb-die-shape");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", dieOutline(sides));
  path.setAttribute("fill", dieColour(sides));
  path.setAttribute("fill-opacity", lit ? "0.45" : "0.18");
  path.setAttribute("stroke", dieColour(sides));
  path.setAttribute("stroke-width", lit ? "5" : "3");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return h(tag, { ...attrs, class: `bb-die d${sides}${attrs.class ? ` ${attrs.class}` : ""}` }, svg, h("span", {}, text));
}

/**
 * Dice: pick a kind and how many, then Roll dice. The dice tumble for a moment, as in the app, then show the roll and
 * its total. [onRoll](count, sides) rolls and shares the roll with the table; [remember] keeps the choice and last roll.
 */
export function diceDialog(onRoll, remember) {
  let sides = remember.sides ?? 6, count = remember.count ?? 1, rolling = false;
  const kinds = h("div", { class: "bb-dice-kinds", role: "radiogroup", "aria-label": "Die" });
  const shown = h("output", { "aria-live": "polite" });
  const minus = h("button", { type: "button", "aria-label": "One die fewer", onclick: () => { count--; draw(); } }, "−");
  const plus = h("button", { type: "button", "aria-label": "One die more", onclick: () => { count++; draw(); } }, "+");
  const result = h("div", { class: "bb-dice-result", "aria-live": "polite" });
  const quick = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const draw = () => {
    kinds.replaceChildren(...STANDARD_SIDES.map((s) => die(s, `d${s}`, s === sides, "button", {
      type: "button", role: "radio", "aria-checked": String(s === sides), "aria-label": `d${s}`, disabled: rolling,
      onclick: () => { sides = s; draw(); },
    })));
    shown.textContent = `${count}d${sides}`;
    minus.disabled = rolling || count <= 1;
    plus.disabled = rolling || count >= MAX_DICE;
  };
  const showRoll = (r, tumbling) => {
    // Read out once the dice land, not every tumbling frame.
    result.setAttribute("aria-busy", String(tumbling));
    // replaceChildren writes a null as the text "null", so only real nodes go in.
    put(result,
      tumbling ? h("p", { class: "bb-dice-status" }, "Rolling…") : null,
      h("div", { class: "bb-dice-faces" }, r.values.map((v) => die(r.sides, String(v), !tumbling))),
      !tumbling && r.count > 1 ? h("p", { class: "bb-dice-total" }, `Total ${r.total}`) : null,
    );
    if (!tumbling) result.querySelector(".bb-dice-total")?.style.setProperty("color", dieColour(r.sides));
  };
  draw();
  if (remember.last) showRoll(remember.last, false);

  return dialog({
    title: "Dice",
    body: h("div", { class: "bb-dice" }, kinds, h("div", { class: "bb-dice-count" }, minus, shown, plus), result),
    actions: [{ label: "Close" }, {
      label: "Roll dice", primary: true, onclick() {
        if (rolling) return false;
        Object.assign(remember, { count, sides });
        // A guest's dice are rolled by the host, so the roll can come a moment later: the dice tumble until it does.
        let r = null, settled = false;
        const asked = onRoll(count, sides);
        Promise.resolve(asked === undefined ? roll(count, sides) : asked).then((v) => { r = v; }, () => {}).finally(() => { settled = true; });
        rolling = true;
        draw();
        const end = performance.now() + (quick ? 0 : DICE_ROLL_MS);
        const tumble = () => {
          if (!result.isConnected) return;
          if (!settled || performance.now() < end) {
            if (quick) put(result, h("p", { class: "bb-dice-status" }, "Rolling…"));
            else showRoll({ count, sides, values: Array.from({ length: count }, () => 1 + Math.floor(Math.random() * sides)) }, true);
            setTimeout(tumble, DICE_TUMBLE_FRAME_MS);
            return;
          }
          rolling = false;
          draw();
          if (r) { remember.last = r; showRoll(r, false); return; }
          result.setAttribute("aria-busy", "false");
          put(result, h("p", { class: "bb-dice-status" }, "No answer from the host. Try again."));
        };
        tumble();
        return false;
      },
    }],
  });
}

/** Turns: who takes turns and in what order, the speed and climb limits. The host's. */
export function turnsDialog(session) {
  const body = h("div", { class: "bb-form" });
  const draw = () => {
    const b = session.board;
    const order = b.turns?.order ?? [];
    const rows = order.map((id, i) => {
      const t = tokenById(b, id);
      const name = describeToken(t);
      const speed = h("input", { type: "number", min: 0, max: MAX_SPEED, value: t.speed, "aria-label": `Speed of ${name}`, class: "bb-num",
        onchange: () => { session.setSpeed(id, clampInt(speed.value, 0, MAX_SPEED, t.speed)); draw(); } });
      const swap = (j) => { const o = order.slice(); [o[i], o[j]] = [o[j], o[i]]; session.setTurns(o); draw(); };
      return h("li", { class: i === b.turns.current ? "on" : null },
        h("span", { class: "bb-grow" }, name),
        b.speedRule ? speed : null,
        h("button", { type: "button", disabled: i === 0, "aria-label": `Move ${name} earlier`, onclick: () => swap(i - 1) }, "↑"),
        h("button", { type: "button", disabled: i === order.length - 1, "aria-label": `Move ${name} later`, onclick: () => swap(i + 1) }, "↓"),
        h("button", { type: "button", "aria-label": `Remove ${name} from the turns`, onclick: () => { const o = order.filter((x) => x !== id); session.setTurns(o.length ? o : null); draw(); } }, "✕"));
    });
    const out = b.tokens.filter((t) => !order.includes(t.id));
    const addSel = h("select", { "aria-label": "Add a token to the turns" }, h("option", { value: "" }, "Add a token…"),
      out.map((t) => h("option", { value: t.id }, describeToken(t))));
    addSel.addEventListener("change", () => { if (addSel.value) { session.setTurns([...order, Number(addSel.value)]); draw(); } });
    const climbOn = b.climbLimit != null;
    const climb = h("input", { type: "number", min: 0, max: MAX_HEIGHT, value: b.climbLimit ?? DEFAULT_CLIMB, class: "bb-num",
      onchange: () => { session.setClimb(clampInt(climb.value, 0, MAX_HEIGHT, DEFAULT_CLIMB)); draw(); } });
    put(body,
      toggle("Take turns", !!b.turns, (on) => { session.setTurns(on ? b.tokens.map((t) => t.id).slice(0, 256) : null); draw(); }, "Players move and rotate a token only on its turn."),
      b.turns ? h("div", { class: "bb-field" }, h("span", { class: "bb-label" }, `Round ${b.turns.round} – ${describeToken(tokenById(b, order[b.turns.current]))}`),
        h("ol", { class: "bb-items" }, rows), out.length ? addSel : null,
        h("button", { type: "button", class: "primary", onclick: () => { session.nextTurn(); draw(); } }, "Next")) : null,
      toggle("Speed limit", b.speedRule, (on) => { session.setSpeedRule(on); draw(); }, "A token moves at most its speed in squares each turn, or each move without turns."),
      b.kind === "BLOCKS" ? toggle("Climb limit", climbOn, (on) => { session.setClimb(on ? DEFAULT_CLIMB : null); draw(); }, "Players step a token up or down at most this many blocks at a time.") : null,
      b.kind === "BLOCKS" && climbOn ? field("Blocks", climb) : null,
    );
  };
  draw();
  return dialog({ title: "Turns", body, wide: true });
}

/** Background: the scene behind this board. */
/** The table behind the board: a picture of each, tap one to use it on this board. */
export function backgroundDialog(session) {
  let current = session.doc.appearance.backdrop ?? DEFAULT_BACKDROP;
  const list = h("div", { class: "bb-tables", role: "radiogroup", "aria-label": "Background" });
  const draw = () => list.replaceChildren(...BACKDROPS.map((b) => h("button", {
    type: "button", role: "radio", "aria-checked": String(b.id === current), class: b.id === current ? "bb-table on" : "bb-table",
    onclick: () => {
      current = b.id;
      session.setDoc({ appearance: { ...session.doc.appearance, backdrop: b.id === DEFAULT_BACKDROP ? null : b.id } });
      draw();
    },
  }, b.id === "black" ? h("span", { class: "bb-table-pic is-black", "aria-hidden": "true" })
    : h("img", { class: "bb-table-pic", src: new URL(`../art/scenes/${b.id}.png`, import.meta.url).href, alt: "", loading: "lazy", decoding: "async" }),
  h("span", {}, b.name))));
  draw();
  return dialog({ title: "Background", wide: true, body: h("div", {}, h("p", { class: "bb-hint" }, "Changes the background behind this board. Other boards keep their own."), list) });
}

/** A code shown to copy, with a Copy button. */
function codeBox(code, label) {
  const area = h("textarea", { readonly: true, rows: 4, class: "bb-code", "aria-label": label }, code);
  const copy = h("button", { type: "button", async onclick() {
    try { await navigator.clipboard.writeText(code); copy.textContent = "Copied"; } catch { area.select(); copy.textContent = "Select and copy it"; }
  } }, "Copy");
  return h("div", { class: "bb-field" }, h("span", { class: "bb-label" }, label), area, copy);
}

const WIFI_HINT = "Both devices must be on the same Wi-Fi network. Nothing goes through a server: the codes hold what the two browsers need to find each other on the network.";

/** Players: the table's rules, who is here, and inviting another player. The host's. [start] begins hosting. */
export function playersDialog(session, ensureHost) {
  const body = h("div", { class: "bb-form" });
  let invite = null;
  const draw = () => {
    const t = session.doc.table, host = session.host;
    const here = host ? host.players : [];
    const people = here.map((p) => {
      const can = t.players.find((x) => x.id === p.id)?.canEdit ?? t.guestsCanEdit;
      return h("li", {}, h("span", { class: "bb-grow" }, p.name),
        toggle(`${p.name} can edit`, can, (on) => session.setPlayerCanEdit(p.id, on)),
        h("button", { type: "button", "aria-label": `Remove ${p.name}`, async onclick() {
          if (await confirmDialog(`Remove ${p.name}?`, "They leave the board now and cannot join again until you stop hosting.", "Remove", true)) { host.remove(p.id); draw(); }
        } }, "Remove"));
    });
    const cap = h("input", { type: "number", min: 0, max: MAX_TOKEN_CAP, value: t.tokenCap, class: "bb-num",
      onchange: () => session.setTable({ tokenCap: clampInt(cap.value, 0, MAX_TOKEN_CAP, t.tokenCap) }) });
    const inviteArea = h("div", { class: "bb-invite" });
    if (invite) {
      const reply = h("textarea", { rows: 3, class: "bb-code", placeholder: "BB1-…", "aria-label": "Reply code" });
      const status = h("p", { class: "bb-hint", role: "status" });
      inviteArea.append(
        codeBox(invite.code, "1. Give this invite code to the player"),
        h("div", { class: "bb-field" }, h("label", {}, "2. Paste the player's reply code", reply)),
        h("div", { class: "bb-row" },
          h("button", { type: "button", onclick: () => { invite.cancel(); invite = null; draw(); } }, "Cancel"),
          h("button", { type: "button", class: "primary", async onclick() {
            status.textContent = "Connecting…";
            try { await invite.accept(reply.value); invite = null; draw(); } catch (e) { status.textContent = e.message; }
          } }, "Connect")),
        status);
    } else {
      inviteArea.append(h("button", { type: "button", class: "primary", async onclick() {
        try { const hst = ensureHost(); invite = await hst.invite(); draw(); } catch (e) { note(e.message); }
      } }, "Invite a player"));
    }
    put(body,
      h("p", { class: "bb-hint" }, WIFI_HINT),
      toggle("Guests can edit", t.guestsCanEdit, (on) => { session.setTable({ guestsCanEdit: on }); draw(); }, "Each player's own switch overrides this one."),
      toggle("Players can save a copy", t.guestsCanCopy, (on) => session.setTable({ guestsCanCopy: on }), "A copy is the board and its photos, kept in the player's own browser."),
      toggle("Players move only their own tokens", t.ownTokensOnly, (on) => { session.setTable({ ownTokensOnly: on }); draw(); }, "Each player can move, rotate or change only the tokens they put on the board."),
      t.ownTokensOnly ? field("Tokens each", cap) : null,
      h("div", { class: "bb-field" }, h("span", { class: "bb-label" }, `At the table (${here.length})`),
        here.length ? h("ul", { class: "bb-items" }, people) : h("p", { class: "bb-hint" }, "No one has joined yet. Invite a player, then they open this page and tap Join.")),
      inviteArea,
    );
  };
  draw();
  const refresh = () => { if (body.isConnected && !invite) draw(); };
  return { done: dialog({ title: session.host ? "Players" : "Host this board", body, wide: true, onClose: () => invite?.cancel() }), refresh };
}

/** Join: the player's name and the host's invite code, then the reply code to give back. [start](name, invite) -> reply. */
export function joinDialog(prefs, start) {
  const name = textInput(prefs.name, 24, { placeholder: "Your name" });
  const code = h("textarea", { rows: 3, class: "bb-code", placeholder: "BB1-…" });
  const out = h("div");
  const status = h("p", { class: "bb-hint", role: "status" });
  return dialog({
    title: "Join",
    wide: true,
    body: h("div", { class: "bb-form" }, h("p", { class: "bb-hint" }, WIFI_HINT), field("Name", name), field("1. Paste the host's invite code", code), out, status),
    actions: [{ label: "Close" }, {
      label: "Make reply code", primary: true, async onclick() {
        status.textContent = "Working…";
        try {
          const reply = await start(cleanName(name.value) ?? "Player", code.value);
          out.replaceChildren(codeBox(reply, "2. Give this reply code to the host"));
          status.textContent = "Waiting for the host to connect…";
        } catch (e) { status.textContent = e.message; }
        return false;
      },
    }],
  });
}

// ---- Characters ----

async function pixelsOf(file) {
  const bitmap = await decodePicture(file);
  const c = new OffscreenCanvas(bitmap.width, bitmap.height);
  const x = c.getContext("2d", { willReadFrequently: true });
  x.drawImage(bitmap, 0, 0);
  const data = x.getImageData(0, 0, bitmap.width, bitmap.height);
  bitmap.close();
  return { width: data.width, height: data.height, argb: rgbaToArgb(data.data) };
}

function frameCanvas(f, side = 96) {
  const c = h("canvas", { width: f.width, height: f.height, class: "bb-frame", "aria-hidden": "true" });
  c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(argbToRgba(f.argb)), f.width, f.height), 0, 0);
  const k = side / Math.max(f.width, f.height);
  c.style.width = `${Math.round(f.width * k)}px`;
  c.style.height = `${Math.round(f.height * k)}px`;
  return c;
}

/**
 * Import a character: one sheet (one picture, a row or column of 4, or 2 by 2) or four pictures, each facing chosen.
 * Resolves with {name, bytes} (BBS1) or null.
 */
export async function importCharacterDialog() {
  const files = await pickFiles("image/png,image/gif,image/webp", true);
  if (files.length === 0) return null;
  if (files.length !== 1 && files.length !== 4) { note("Pick one sheet or four pictures."); return null; }
  let pictures;
  try { pictures = await Promise.all(files.map(pixelsOf)); } catch (e) { note(`That image could not be used: ${e.message}.`); return null; }
  const name = textInput(cleanSpriteName(files[0].name.replace(/\.[a-z]+$/i, "")), 32);
  const state = { layout: null, faces: { S: 0, E: 1, N: 2, W: 3 } };
  const sheetArea = h("div");
  const facingArea = h("div");
  const problem = h("p", { class: "bb-error", role: "alert" });
  let frames = null;

  const layouts = files.length === 1 ? layoutsFor(pictures[0].width, pictures[0].height) : [];
  if (files.length === 1 && layouts.length === 0) { note("That picture cannot be cut into frames of 8 to 128 pixels a side."); return null; }
  state.layout = layouts[0] ?? null;

  const rebuild = () => {
    const r = files.length === 1 ? cut(pictures[0].width, pictures[0].height, pictures[0].argb, LAYOUTS[state.layout]) : framesOf(pictures);
    frames = r.frames ?? null;
    problem.textContent = r.problem ? PROBLEM_TEXT[r.problem] : "";
    if (frames) {
      const n = frames.length;
      state.faces = n === 1 ? { S: 0, E: 0, N: 0, W: 0 } : { S: 0, E: Math.min(1, n - 1), N: Math.min(2, n - 1), W: n >= 4 ? 3 : MIRROR };
    }
    drawFacings();
  };

  const drawFacings = () => {
    if (!frames) { facingArea.replaceChildren(); return; }
    const labels = { S: "Facing you", E: "Facing right", N: "Facing away", W: "Facing left" };
    facingArea.replaceChildren(h("div", { class: "bb-frames" }, frames.map((f, i) => h("figure", {}, frameCanvas(f), h("figcaption", {}, `Frame ${i + 1}`)))),
      ...Object.entries(labels).map(([k, text]) => {
        const sel = h("select", { onchange: () => { state.faces[k] = Number(sel.value); } },
          frames.map((_, i) => h("option", { value: i, selected: state.faces[k] === i }, `Frame ${i + 1}`)),
          k === "W" ? h("option", { value: MIRROR, selected: state.faces.W === MIRROR }, "East, mirrored") : null);
        return field(text, sel);
      }));
  };

  if (files.length === 1 && layouts.length > 1) {
    const names = { ONE: "One picture", ROW: "Row of 4", COLUMN: "Column of 4", GRID: "2 by 2" };
    sheetArea.append(segmented("Sheet", layouts.map((l) => ({ value: l, label: names[l] })), state.layout, (v) => { state.layout = v; rebuild(); }));
  }
  rebuild();

  let result = null;
  await dialog({
    title: "Import a character",
    wide: true,
    body: h("div", { class: "bb-form" }, field("Name", name), sheetArea, facingArea, problem,
      h("p", { class: "bb-hint" }, "Pixel art only, up to 256 colours and 128 pixels a side. Kept in this browser with your boards.")),
    actions: [{ label: "Cancel" }, {
      label: "Import", primary: true, onclick() {
        if (!frames) return false;
        const f = state.faces;
        try { result = { name: cleanSpriteName(name.value), bytes: encodeSprite(assemble(frames, f.S, f.E, f.N, f.W)) }; } catch { problem.textContent = PROBLEM_TEXT.MIXED_SIZES; return false; }
        return true;
      },
    }],
  });
  return result;
}

/** A guest's character, shown to the host to accept or decline. */
export async function offerDialog(from, name, set) {
  const facings = ["S", "E", "N", "W"].filter((f) => set.frames[f]);
  const r = await dialog({
    title: `Character from ${from}`,
    body: h("div", {}, h("p", {}, name), h("div", { class: "bb-frames" }, facings.map((f) => frameCanvas(set.frames[f], 72)))),
    actions: [{ label: "Decline" }, { label: "Accept", primary: true }],
  });
  return r === "Accept";
}

export { SPRITES, css };
