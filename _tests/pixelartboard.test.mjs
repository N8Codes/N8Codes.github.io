// Tests for the web PixelArtBoard (pixelartboard/). Run from the repo root:  node --test '_tests/*.test.mjs'
// The fixtures in fixtures/pixelartboard/ are written by the real Python app, and the JS port must give exactly the
// desktop app's answer for every one. They are not committed (git-ignored): build them, and rebuild them whenever
// the desktop app changes, with
//   ~/Development/PixelArtBoard/.venv/bin/python -I _tools/pab_fixtures.py ~/Development/PixelArtBoard
// Without them the fixture tests are skipped (with that message) and the others still run.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const png = await import("../pixelartboard/core/png.js");
const editlog = await import("../pixelartboard/core/editlog.js");
const { Document } = await import("../pixelartboard/core/document.js");
const { Image, CLEAR } = await import("../pixelartboard/core/image.js");
const { rect } = await import("../pixelartboard/core/selection.js");

const FIX = new URL("./fixtures/pixelartboard/", import.meta.url);
const FIXTURES = ["png", "editlog", "ops", "render"];
const HAVE = FIXTURES.every((n) => existsSync(new URL(n + ".json", FIX)));
const load = (name) => (HAVE ? JSON.parse(readFileSync(new URL(name + ".json", FIX), "utf8")) : null);
const PNG = load("png"), LOG = load("editlog"), OPS = load("ops"), RENDER = load("render");
const SKIP = "no fixtures: run _tools/pab_fixtures.py (see the top of this file)";
/** A test that needs the fixtures: skipped, saying why, when they haven't been built. */
const fixtureTest = (name, fn) => test(name, HAVE ? {} : { skip: SKIP }, fn);
const b64 = (s) => new Uint8Array(Buffer.from(s, "base64"));
const hexOf = (u8) => Buffer.from(u8).toString("hex");

/** UTF-8 with lone surrogates encoded as themselves (Python's "surrogatepass"), for the digests. */
function utf8sp(s) {
  const out = [];
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Buffer.from(out);
}
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
const hx = (c) => c.map((v) => v.toString(16).padStart(2, "0")).join("");
const canon = (r) => (r.op === "set" ? `set ${r.x} ${r.y} ${hx(r.rgba)}`
  : `move ${r.x} ${r.y} ${r.dir} ${r.fill === null ? "-" : typeof r.fill === "string" ? r.fill : hx(r.fill)}`);
const recOut = (r) => (r.op === "set" ? { op: "set", x: r.x, y: r.y, rgba: [...r.rgba] }
  : { op: "move", x: r.x, y: r.y, dir: r.dir, fill: Array.isArray(r.fill) ? [...r.fill] : r.fill });
const recsOut = (recs) => (recs.length <= 50 ? recs.map(recOut)
  : { count: recs.length, sha256: sha(Buffer.from(recs.map(canon).join("\n"))) });
const badOut = (bad) => bad.map(([n, t]) => [n, t.length <= 300 ? t : { len: t.length, sha256: sha(utf8sp(t)) }]);
const recIn = (r) => ({ ...r, fill: r.op === "move" ? r.fill ?? null : undefined });

function parsed(fn) {
  try {
    const [recs, bad] = fn();
    return { records: recsOut(recs), bad: badOut(bad) };
  } catch (e) {
    if (e.constructor.name === "PyValueError") return { error: true };
    throw e;
  }
}

// ---------- PNG: every fixture decodes (or is refused) exactly as Python does ----------
fixtureTest("PNG decode matches the Python decoder on every fixture", () => {
  const diffs = [];
  for (const c of PNG) {
    let got;
    try {
      const d = png.decode(b64(c.b64));
      const rgba = d.rgba.length <= 4096 ? Buffer.from(d.rgba).toString("base64") : { sha256: sha(d.rgba) };
      got = { width: d.width, height: d.height, format: d.sourceFormat, rgba };
    } catch (e) {
      if (!(e instanceof png.PngError)) throw e;
      got = { error: e.message };
    }
    const want = c.error !== undefined ? { error: c.error } : { width: c.width, height: c.height, format: c.format, rgba: c.rgba };
    // zlib's own wording isn't reproducible; "corrupt image data: <reason>" must still be what is said
    if (want.error?.startsWith("corrupt image data: ") && got.error?.startsWith("corrupt image data: ")) continue;
    try { assert.deepEqual(got, want); } catch { diffs.push({ label: c.label, got, want }); }
  }
  assert.deepEqual(diffs.slice(0, 5), [], `${diffs.length} of ${PNG.length} differ`);
});

fixtureTest("PNG decode then encode then decode gives the same RGBA (fixtures, and PAB_SPRITES when set)", async () => {
  const inputs = PNG.filter((c) => c.error === undefined).map((c) => b64(c.b64));
  const dir = process.env.PAB_SPRITES;
  if (dir && existsSync(dir)) {
    const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(join(d, e.name))
      : e.name.toLowerCase().endsWith(".png") ? [join(d, e.name)] : []);
    for (const f of walk(dir)) inputs.push(new Uint8Array(readFileSync(f)));
  }
  let n = 0;
  for (const data of inputs) {
    let a;
    try { a = png.decode(data); } catch (e) { if (e instanceof png.PngError) continue; throw e; }
    const b = png.decode(await png.encode(a.width, a.height, a.rgba));
    assert.equal(hexOf(b.rgba), hexOf(a.rgba));
    assert.equal(b.sourceFormat, "8-bit RGBA");
    n++;
  }
  assert.ok(n >= 25, `only ${n} images round-tripped`);
});

// ---------- edit log ----------
// The one known difference: Python reads a frame name's \N{NAME} escape from its Unicode name table; a browser has
// none, so the web page reports the dict as unreadable (and takes nothing) instead of guessing.
const KNOWN = (text) => text.includes("\\N{");

fixtureTest("edit-log import matches Python on every fixture (parse, each format, frames, detection)", () => {
  const diffs = [];
  for (const c of LOG.parse.filter((c) => !KNOWN(c.text))) {
    const got = {
      parse: parsed(() => editlog.parse(c.text, c.key)),
      parse_text: parsed(() => editlog.parseText(c.text)),
      parse_json: parsed(() => editlog.parseJson(c.text)),
      parse_pixel_edits: parsed(() => editlog.parsePixelEdits(c.text, c.key)),
      is_pixel_edits: editlog.isPixelEdits(c.text),
      json_file: editlog.jsonFile(c.text),
    };
    const [frames, bad] = editlog.parseFrames(c.text);
    got.parse_frames = { frames: [...frames].map(([k, v]) => [k, recsOut(v)]), bad: badOut(bad) };
    for (const k of Object.keys(got)) {
      try { assert.deepEqual(got[k], c[k]); } catch { diffs.push({ fn: k, text: c.text.slice(0, 200), key: c.key, got: got[k], want: c[k] }); }
    }
  }
  assert.deepEqual(diffs.slice(0, 3), [], `${diffs.length} differences over ${LOG.parse.length} inputs`);
});

fixtureTest("a \\N{NAME} frame name is refused, never guessed (the one known difference from Python)", () => {
  const known = LOG.parse.filter((c) => KNOWN(c.text));
  assert.ok(known.length > 0);
  for (const c of known) {
    const [recs, bad] = editlog.parse(c.text, c.key);
    assert.deepEqual(recs, []);
    assert.equal(bad[0][0], 0);
  }
});

fixtureTest("dirKey matches Python", () => {
  for (const c of LOG.dir_key) assert.equal(editlog.dirKey(c.filename), c.key, c.filename);
});

fixtureTest("edit-log export (text, JSON, PIXEL_EDITS) matches Python byte for byte", () => {
  for (const c of LOG.export) {
    if (c.fn === "to_text") {
      const [y, mo, d, h, mi] = c.when;
      assert.equal(editlog.toText(c.records.map(recIn), c.filename, new Date(y, mo - 1, d, h, mi)), c.out);
      continue;
    }
    const width = Math.max(1, ...c.net.map(([x]) => x + 1));
    const net = new Map(c.net.map(([x, y, rgba]) => [y * width + x, rgba]));
    const out = c.fn === "to_json" ? editlog.toJson(net, width, c.filename) : editlog.toPixelEdits(net, width, c.key);
    assert.equal(out, c.out, c.fn);
  }
});

test("an exported log imports back to the same edits, in every format", () => {
  const net = new Map([[0, [0, 0, 0, 255]], [5, [1, 2, 3, 128]], [7, CLEAR]]);
  const width = 4;
  const back = (text) => new Map(editlog.parse(text, "s")[0].map((r) => [r.y * width + r.x, r.rgba]));
  assert.deepEqual(back(editlog.toJson(net, width, "a.png")), net);
  assert.deepEqual(back(editlog.toPixelEdits(net, width, "s")), net);
  const recs = [...net].map(([p, c]) => ({ op: "set", x: p % width, y: Math.floor(p / width), rgba: c }));
  assert.deepEqual(back(editlog.toText(recs, "a.png")), net);
});

// ---------- editing sessions ----------
function runOp(doc, op) {
  const w = doc.image.width, h = doc.image.height;
  switch (op.op) {
    case "select":
      if (op.mode === "click") doc.selection.click(op.a, w);
      else if (op.mode === "toggle") doc.selection.toggle(op.a, w);
      else doc.selection.shiftClick(op.b, w, h);
      break;
    case "select_rect": doc.selection.replace(rect(op.a, op.b, w, h)); break;
    case "fill_selection": doc.fillSelection(op.c); break;
    case "remove_selection": doc.removeSelection(); break;
    case "move_selection": doc.moveSelection(op.dir, op.empty); break;
    case "stroke":
      doc.beginStroke(op.c, op.from_last);
      for (const p of op.pts) doc.strokeTo(p);
      doc.endStroke();
      break;
    case "undo": doc.undo(); break;
    case "redo": doc.redo(); break;
    case "copy_paste": { const clip = doc.copySelection(); if (clip) doc.paste(clip, op.at); break; }
    case "shift_selection": doc.shiftSelection(op.dx, op.dy, op.keep); break;
    case "flip": doc.flip(op.h); break;
    case "bucket": doc.bucket(op.p, op.c, op.everywhere); break;
    case "cut": doc.cutSelection(); break;
    case "apply_records": doc.applyRecords(op.records.map(recIn)); break;
    case "fill_points": doc.fillPoints(op.pts.map(([x, y]) => y * w + x), op.c); break;
    case "mark_saved": doc.markSaved(); break;
    default: throw new Error("unknown op " + op.op);
  }
}

const state = (doc) => ({
  rgba: hexOf(doc.image.data), dirty: doc.dirty, selection: [...doc.selection.points].sort((a, b) => a - b),
  anchor: doc.selection.anchor ? [...doc.selection.anchor] : null, records: doc.records().map(recOut),
  net: [...doc.net()].sort((a, b) => a[0] - b[0]).map(([p, c]) => [p, [...c]]),
  counts: doc.colourCounts().map(([c, n]) => [[...c], n]), undo: doc.undoStack.length, redo: doc.redoStack.length,
});

fixtureTest("scripted editing sessions match Python after every step", () => {
  for (const [i, s] of OPS.entries()) {
    const doc = new Document(new Image(s.width, s.height, Buffer.from(s.rgba, "hex")));
    for (const [j, step] of s.steps.entries()) {
      runOp(doc, step.op);
      assert.deepEqual(state(doc), step.after, `session ${i} step ${j} (${step.op.op})`);
    }
  }
});

fixtureTest("undoing everything restores the exact original bytes, hidden colours under alpha 0 included", () => {
  for (const s of OPS) {
    const original = Buffer.from(s.rgba, "hex");
    const doc = new Document(new Image(s.width, s.height, original));
    for (const step of s.steps) runOp(doc, step.op);
    while (doc.redo()); // a session can end with undone steps waiting: the top is past them
    const top = hexOf(doc.image.data);
    while (doc.undo());
    assert.equal(hexOf(doc.image.data), original.toString("hex"));
    while (doc.redo());
    assert.equal(hexOf(doc.image.data), top);
  }
});

fixtureTest("every change says which pixels it touched (the page redraws only those)", () => {
  for (const s of OPS) {
    const doc = new Document(new Image(s.width, s.height, Buffer.from(s.rgba, "hex")));
    for (const step of s.steps) {
      const before = Uint8Array.from(doc.image.data);
      doc.changed = null;
      runOp(doc, step.op);
      const touched = doc.changed ? new Set(doc.changed.keys()) : new Set();
      for (let p = 0; p < s.width * s.height; p++) {
        const differs = [0, 1, 2, 3].some((k) => before[p * 4 + k] !== doc.image.data[p * 4 + k]);
        if (differs) assert.ok(touched.has(p), `${step.op.op} changed pixel ${p} without reporting it`);
      }
    }
  }
});

// ---------- hostile input ----------
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

fixtureTest("1,500 hostile edit logs and PNG files never throw anything but PngError, and never hang", () => {
  const r = rng(1130), pick = (a) => a[Math.floor(r() * a.length)];
  const seeds = LOG.parse.map((c) => c.text).filter((t) => t.length < 2000);
  const pngs = PNG.map((c) => b64(c.b64));
  const junk = () => String.fromCharCode(...Array.from({ length: Math.floor(r() * 40) }, () => Math.floor(r() * 0x3000)));
  for (let i = 0; i < 1500; i++) {
    let text = pick(seeds);
    const cut = Math.floor(r() * (text.length + 1));
    text = [() => text.slice(0, cut), () => text.slice(0, cut) + junk() + text.slice(cut), () => text + "9".repeat(Math.floor(r() * 30)),
      () => text.replaceAll(",", pick(["", ",,", ", 99999999999,", "{"])), () => junk()][Math.floor(r() * 5)]();
    let t0 = Date.now();
    editlog.parse(text, pick([null, "s", "n"]));
    editlog.parseText(text);
    assert.ok(Date.now() - t0 < 2000, "edit log took over 2 s: " + JSON.stringify(text.slice(0, 80)));
    const data = Uint8Array.from(pick(pngs));
    for (let k = Math.floor(r() * 4); k >= 0; k--) data[Math.floor(r() * data.length)] = Math.floor(r() * 256);
    const cutp = r() < 0.3 ? data.subarray(0, Math.floor(r() * data.length)) : data;
    t0 = Date.now();
    try { png.decode(cutp); } catch (e) { if (!(e instanceof png.PngError)) throw e; }
    assert.ok(Date.now() - t0 < 2000, "PNG took over 2 s");
  }
});

// ---------- the page: rendering, keys, pins (pure parts of pixelartboard/ui/) ----------
const { composite, outline } = await import("../pixelartboard/ui/render.js");
const keys = await import("../pixelartboard/ui/keys.js");
const { pngName } = await import("../pixelartboard/ui/names.js");
const pins = await import("../pixelartboard/ui/pins.js");

fixtureTest("the canvas and preview composite exactly as the desktop app's renderer", () => {
  for (const c of RENDER.composite) {
    const img = new Image(c.width, c.height, Buffer.from(c.rgba, "hex"));
    const rgba = composite(img, c.box, c.bg);
    const rgb = [];
    for (let i = 0; i < rgba.length; i += 4) { rgb.push(rgba[i], rgba[i + 1], rgba[i + 2]); assert.equal(rgba[i + 3], 255); }
    assert.equal(Buffer.from(rgb).toString("hex"), c.rgb);
  }
});

fixtureTest("selection outlines match the desktop app's", () => {
  const key = (s) => s.join(",");
  for (const c of RENDER.outline) {
    const got = outline(c.points, c.width).map(key).sort(), want = c.segments.map(key).sort();
    assert.deepEqual(got, want);
  }
});

test("Help lists every key in the key table, and every key reaches its action", () => {
  for (const mac of [true, false]) {
    const shown = keys.helpRows(mac).flatMap(([, rows]) => rows.map(([k]) => k));
    for (const [, , label] of keys.KEYMAP) if (label) assert.ok(shown.includes(keys.label(label, mac)), label);
  }
  const ev = (key, o = {}) => ({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...o });
  const cases = [
    [ev("s", { metaKey: true }), true, "save"], [ev("s", { ctrlKey: true }), false, "save"], [ev("s", { metaKey: true }), false, null],
    [ev("Z", { metaKey: true, shiftKey: true }), true, "redo"], [ev("y", { ctrlKey: true }), false, "redo"], [ev("y", { ctrlKey: true }), true, null],
    [ev("V", { shiftKey: true }), true, "flip_v"], [ev("v"), true, "tool_select"], [ev("#", { shiftKey: true }), true, "focus_hex"],
    [ev("?", { shiftKey: true }), false, "help"], [ev("ArrowUp", { altKey: true }), true, "move_north"], [ev("[", {}), true, "prev_image"],
    [ev("N", { shiftKey: true }), true, "new_image"], [ev("n"), true, null], [ev("=", { metaKey: true }), true, "zoom_in"],
    [ev("S", { metaKey: true, shiftKey: true }), true, "save_as"], [ev("S", { ctrlKey: true, shiftKey: true }), false, "save_as"],
  ];
  for (const [e, mac, want] of cases) assert.equal(keys.actionFor(e, mac), want, JSON.stringify([e, mac]));
  // no two actions share a combo
  const seen = new Map();
  for (const [action, combos] of keys.KEYMAP) for (const c of combos) { assert.ok(!seen.has(c) || seen.get(c) === action, c); seen.set(c, action); }
});

test("pins: stored as a JSON list of hex, read back as untrusted (at most 256, bad entries dropped)", () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  assert.deepEqual(pins.loadPins(storage), []);
  assert.ok(pins.savePins(storage, ["ff0000", "00000080"]));
  assert.equal(store.get(pins.KEY), '["ff0000","00000080"]');
  assert.deepEqual(pins.loadPins(storage), ["ff0000", "00000080"]);
  for (const bad of ["{", "null", '{"a":1}', '"ff0000"', "[1,2]", '["<b>", "zz", null, {}, "#ABC", "abc", "ff0000ff"]']) {
    store.set(pins.KEY, bad);
    const got = pins.loadPins(storage);
    assert.ok(Array.isArray(got) && got.every((h) => /^[0-9a-f]{6}([0-9a-f]{2})?$/.test(h)), bad);
  }
  store.set(pins.KEY, '["#ABC", "abc", "ff0000ff"]');
  assert.deepEqual(pins.loadPins(storage), ["aabbcc", "ff0000"]); // duplicates collapse; opaque is written short
  store.set(pins.KEY, JSON.stringify(Array.from({ length: 400 }, (_, i) => i.toString(16).padStart(6, "0"))));
  assert.equal(pins.loadPins(storage).length, 256);
  const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("full"); }, removeItem: () => { throw new Error("x"); } };
  assert.deepEqual(pins.loadPins(broken), []); // storage turned off: no pins, no crash
  assert.equal(pins.savePins(broken, ["ff0000"]), false);
  assert.ok(pins.clearPins(storage));
  assert.equal(store.has(pins.KEY), false);
});

test("the privacy policy's promises hold in the code: no network, no clipboard reading, only the pins stored", () => {
  const dir = new URL("../pixelartboard/", import.meta.url);
  const files = ["main.js", ...["core", "ui"].flatMap((d) => readdirSync(new URL(d + "/", dir)).map((f) => `${d}/${f}`))]
    .filter((f) => f.endsWith(".js"));
  const code = files.map((f) => [f, readFileSync(new URL(f, dir), "utf8")]);
  for (const [f, src] of code) {
    // the policy says nothing is sent anywhere, and the clipboard is only written when you press Copy
    assert.doesNotMatch(src, /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|import\s*\(|new\s+Worker|serviceWorker/, f);
    assert.doesNotMatch(src, /clipboard\.read|readText|addEventListener\(\s*["']paste["']/, f);
    // the one thing kept in the browser is the pin list, under the pins module's key; no cookies, no other storage
    assert.doesNotMatch(src, /sessionStorage|indexedDB|document\.cookie|caches\./, f);
    if (f !== "ui/pins.js") assert.doesNotMatch(src, /\.setItem\s*\(|\.removeItem\s*\(/, f);
  }
  const page = readFileSync(new URL("../pixelartboard.html", import.meta.url), "utf8");
  assert.match(page, /connect-src 'none'/); // the browser enforces "no network" too
  // nothing is loaded from elsewhere: every script, image and stylesheet or icon link is a same-site path
  const loaded = [...page.matchAll(/\ssrc="([^"]*)"/g)].map((m) => m[1])
    .concat([...page.matchAll(/<link\s[^>]*rel="(?:stylesheet|icon|apple-touch-icon|preload|modulepreload)"[^>]*>/g)]
      .map((m) => /href="([^"]*)"/.exec(m[0])[1]));
  assert.ok(loaded.length >= 4);
  for (const url of loaded) assert.doesNotMatch(url, /^(https?:|\/\/|data:)/, url);
  assert.equal(pins.KEY, "n8codes-pixelartboard/pins");
});

test("image names typed into New image and Download as: safe file names that end in .png", () => {
  const cases = [
    ["hero", "hero.png"], ["hero.png", "hero.png"], ["hero.PNG", "hero.PNG"], ["  south_3  ", "south_3.png"],
    ["walk/north/2.png", "walknorth2.png"], ["a\\b:c*d?e\"f<g>h|i.png", "abcdefghi.png"], ["tab\there", "tabhere.png"],
    ["..hidden", "hidden.png"], ["hero.gif", "hero.gif.png"], ["é sprite", "é sprite.png"],
    ["", null], ["   ", null], [".png", null], ["/", null], ["...", null],
  ];
  for (const [text, want] of cases) assert.equal(pngName(text), want, JSON.stringify(text));
  const long = pngName("x".repeat(500));
  assert.equal(long.length, 120);
  assert.ok(long.endsWith(".png"));
});
