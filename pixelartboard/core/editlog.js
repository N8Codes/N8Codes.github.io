// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 N. W. Heard
// Port of pixelartboard/editlog.py (batch frames are left out). Edit log export and import:
// Text     35, 49 to #000000 / 59, 58 remove / 33, 45 move east one[, leave empty | , fill #hex | , fill from behind]
//          A range "35,49 to 35,53 move east one" covers the rectangle between the two points.
// JSON     {"file": "south_3.png", "edits": [{"x": 35, "y": 49, "rgba": "000000ff"}, {"x": 59, "y": 58, "rgba": null}]}
// Python   PIXEL_EDITS = {'s': {(35, 49): '000000', (59, 58): None}}
//          (one frame per key; with several, the open image takes the frame its file name maps to via dirKey)
// The regexes are Python's, with \s, \d, \b and . spelled out as Python reads them in a str pattern.

import { CLEAR, PY_WS, parseHex, pyStrip, toHex } from "./image.js";
import { DIRS } from "./ops.js";
import {
  PyFloat, PyValueError, asciiDigits, jsonDumps, jsonLoads, jsonString, literalString, pyInt, pyRepr, splitlines,
} from "./py.js";

const S = `[${PY_WS}]`;
const W = "[\\p{L}\\p{N}_]"; // Python's \w
const NUM = "(\\p{Nd}{1,9})"; // no sprite is wider; a longer number is a bad line
const HEX = "#?([0-9a-fA-F]{8}|[0-9a-fA-F]{6})";
const DIR_WORDS = { north: "north", n: "north", up: "north", south: "south", s: "south", down: "south", east: "east",
  e: "east", right: "east", west: "west", w: "west", left: "west" };
const LINE = new RegExp(`^${S}*${NUM}${S}*,${S}*${NUM}(?:${S}+to${S}+${NUM}${S}*,${S}*${NUM})?${S}+`
  + `(?:(?:to|=)${S}+${HEX}|(remove|clear|delete)`
  + `|move${S}+([a-zA-Z]+)(?:${S}+one)?`
  + `(?:${S}*,${S}*(?:fill${S}+${HEX}|(leave empty|empty)|(fill from behind)))?)${S}*\\.?${S}*$`, "iu");
const PAIR_SRC = `\\(${S}*${NUM}${S}*,${S}*${NUM}${S}*\\)${S}*:${S}*(?:'([^'\\n]*)'|"([^"\\n]*)"|(None))`;
const KEY = String.raw`('(?:[^'\\\n]|\\[^\n])+'|"(?:[^"\\\n]|\\[^\n])+")` + `${S}*:${S}*`;
const STR = String.raw`'(?:[^'\\\n]|\\[^\n])*'|"(?:[^"\\\n]|\\[^\n])*"`;
const re = (src, flags = "") => new RegExp(src, "u" + flags);
const PAIR = re(PAIR_SRC), PAIR_G = re(PAIR_SRC, "g"), PAIR_Y = re(PAIR_SRC, "y");
const FRAME_HEAD_G = re(KEY + "\\{", "g");
const STR_G = re(STR, "g");
const BODY_Y = re(`(?:[^{}'"]|${STR})*\\}`, "y");
const HEAD_G = re(`PIXEL_EDITS${S}*(?::[^=\\n]*)?=|${KEY}(?=\\{)`, "g");
const PY_KEY_G = re(`\\(${S}*${NUM}${S}*,${S}*${NUM}${S}*\\)${S}*:`, "g");
const NEXT_STRING_Y = re(`${S}*['"]`, "y");
export const MAX_RANGE = 256 * 256; // pixels one range line may cover
const BULLET = re(`^[-*•]+${S}+`); // a bullet is followed by a space; "-1" or "--3" is a number, a bad line
// "EDITS pistol/s 2", "PICK": a header word and no coordinate pair; "---", "* * *", "-": a rule or an empty bullet
const HEADER = re(`^(?:(?:EDITS|PICK)(?!${W})(?![^\\n]*\\p{Nd}${S}*,${S}*\\p{Nd})[^\\n]*|[-*•_=${PY_WS}]+)$`);
const LONG = { south: "s", north: "n", east: "e", west: "w" };
const JOINED = { southeast: "se", southwest: "sw", northeast: "ne", northwest: "nw" };
const SHORT = ["se", "sw", "ne", "nw", "s", "n", "e", "w"];

const int = (digits) => Number(asciiDigits(digits));
/** An integer as Python prints it (a coordinate from a JSON float can be past 2^53). */
const fmt = (n) => (Number.isSafeInteger(n) ? String(n) : BigInt(n).toString());
const blank = (m) => m.replace(/[^\n]/g, " ");
const stripChars = (s, chars) => s.replace(new RegExp(`^[${chars}]+|[${chars}]+$`, "g"), "");

// -- export ------------------------------------------------------------------------------------------------
const rgbaText = (c) => (c[3] === 0 ? "remove" : "to #" + toHex(c));

export function recordLine(r) {
  if (r.op === "set") return `${fmt(r.x)}, ${fmt(r.y)} ${rgbaText(r.rgba)}`;
  const f = r.fill ?? null;
  const tail = f === null ? "" : f === "empty" ? ", leave empty" : ", fill #" + toHex(f);
  return `${fmt(r.x)}, ${fmt(r.y)} move ${r.dir} one${tail}`;
}

const pad = (n) => String(n).padStart(2, "0");
export function toText(records, filename = "", when = new Date()) {
  const stamp = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())} ${pad(when.getHours())}:`
    + pad(when.getMinutes());
  const head = `# PixelArtBoard export ${filename} ${stamp}`.split("  ").join(" ");
  return [head, ...records.map(recordLine)].join("\n") + "\n";
}

const sortedNet = (net) => [...net].sort((a, b) => a[0] - b[0]);

/** json.dumps(..., indent=1) of the net change. net: Map<point, colour> for an image `width` wide. */
export function toJson(net, width, filename = "") {
  const edits = sortedNet(net).map(([p, c]) => {
    const x = p % width, v = c[3] === 0 ? "null" : jsonString(c.map((b) => b.toString(16).padStart(2, "0")).join(""));
    return `  {\n   "x": ${x},\n   "y": ${(p - x) / width},\n   "rgba": ${v}\n  }`;
  });
  return `{\n "file": ${jsonString(filename)},\n "edits": ${edits.length ? `[\n${edits.join(",\n")}\n ]` : "[]"}\n}\n`;
}

/** os.path.splitext on one path part. */
function splitext(p) {
  const sep = p.lastIndexOf("/"), dot = p.lastIndexOf(".");
  if (dot > sep) for (let i = sep + 1; i < dot; i++) if (p[i] !== ".") return [p.slice(0, dot), p.slice(dot)];
  return [p, ""];
}

/** 's', 'ne', ... from a frame name like 'south-east_3.png', 'southwest_1.png', 'walk/north/2.png' or 'hero_s.png';
 * else the file stem. Only whole words count, and only the frame's own folder and name are read. */
export function dirKey(filename) {
  const parts = filename.replaceAll("\\", "/").split("/").slice(-2);
  parts[parts.length - 1] = splitext(parts.at(-1))[0];
  const words = parts.join("/").toLowerCase().match(/[a-z]+|\p{Nd}+/gu) ?? [];
  for (const w of words) if (Object.hasOwn(JOINED, w)) return JOINED[w];
  for (let i = 0; i + 1 < words.length; i++) {
    const [a, b] = [words[i], words[i + 1]];
    if ((a === "south" || a === "north") && (b === "east" || b === "west")) return LONG[a] + LONG[b];
  }
  for (const w of words) if (Object.hasOwn(LONG, w)) return LONG[w];
  for (const s of SHORT) if (words.includes(s)) return s;
  return splitext(filename.slice(filename.lastIndexOf("/") + 1))[0] || "frame";
}

export function toPixelEdits(net, width, key) {
  const pairs = sortedNet(net).map(([p, c]) => {
    const x = p % width;
    return `(${x}, ${(p - x) / width}): ` + (c[3] === 0 ? "None" : pyRepr(toHex(c)));
  });
  const lines = [];
  let cur = "";
  for (const p of pairs) {
    if (cur && cur.length + p.length + 2 > 110) { lines.push(cur + ","); cur = ""; }
    cur = (cur ? cur + ", " : "") + p;
  }
  if (cur) lines.push(cur);
  if (!lines.length) return `PIXEL_EDITS = {\n    ${pyRepr(key)}: {},\n}\n`;
  return `PIXEL_EDITS = {\n    ${pyRepr(key)}: {\n${lines.map((l) => "          " + l).join("\n")}},\n}\n`;
}

// -- import ------------------------------------------------------------------------------------------------
/** Records in order, plus [line number, line] for every line that is not a comment/header and did not parse. */
export function parseText(text) {
  const records = [], bad = [];
  splitlines(text).forEach((raw, idx) => {
    const n = idx + 1, line = pyStrip(raw).replace(BULLET, ""); // "- 1, 2 remove": a bullet, never a minus
    if (!line || line.startsWith("#") || HEADER.test(line)) return;
    const m = LINE.exec(line);
    if (!m) { bad.push([n, raw]); return; }
    const x0 = int(m[1]), y0 = int(m[2]);
    let pts;
    if (m[3] !== undefined) {
      const x1 = int(m[3]), y1 = int(m[4]);
      if ((Math.abs(x1 - x0) + 1) * (Math.abs(y1 - y0) + 1) > MAX_RANGE) { bad.push([n, raw]); return; }
      pts = [];
      for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) {
        for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) pts.push([x, y]);
      }
    } else pts = [[x0, y0]];
    const [hexSet, removed, word, hexFill, empty] = [m[5], m[6], m[7], m[8], m[9]];
    if (hexSet !== undefined) {
      const c = parseHex(hexSet);
      for (const [x, y] of pts) records.push({ op: "set", x, y, rgba: c });
    } else if (removed !== undefined) {
      for (const [x, y] of pts) records.push({ op: "set", x, y, rgba: CLEAR });
    } else {
      const d = DIR_WORDS[word.toLowerCase()];
      if (!Object.hasOwn(DIR_WORDS, word.toLowerCase())) { bad.push([n, raw]); return; }
      const fill = hexFill !== undefined ? parseHex(hexFill) : empty !== undefined ? "empty" : null;
      const [dx, dy] = DIRS[d];
      pts.sort((a, b) => -(a[0] * dx + a[1] * dy) + (b[0] * dx + b[1] * dy) || a[1] - b[1] || a[0] - b[0]);
      for (const [x, y] of pts) records.push({ op: "move", x, y, dir: d, fill });
    }
  });
  return [records, bad];
}

/** A JSON coordinate: an integer (or a whole-number float or numeric string), never a bool or 2.9. */
function coord(v) {
  if (typeof v === "boolean") throw new PyValueError("bool");
  if (v instanceof PyFloat) {
    if (!Number.isInteger(v.v)) throw new PyValueError("not whole");
    return v.v + 0; // int(-0.0) is 0
  }
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "string") return Number(pyInt(v));
  throw new PyValueError("not a number");
}

/** Throws PyValueError when the text is not a JSON patch (so parse can try the other formats). */
export function parseJson(text) {
  const data = jsonLoads(text);
  if (data instanceof Map && !data.has("edits")) return [[], [[0, 'a JSON object with no "edits" list, so nothing was taken']]];
  const edits = data instanceof Map ? data.get("edits") : data;
  if (!Array.isArray(edits)) throw new PyValueError("no list of edits");
  const records = [], bad = [];
  edits.forEach((e, k) => {
    try {
      if (!(e instanceof Map) || !e.has("x")) throw new PyValueError("x");
      const x = coord(e.get("x"));
      if (!e.has("y")) throw new PyValueError("y");
      const y = coord(e.get("y"));
      if (!e.has("rgba")) throw new PyValueError("rgba"); // no "rgba" is a bad line, never a removal
      const v = e.get("rgba");
      const c = v === null ? CLEAR : typeof v === "string" ? parseHex(v) : null; // 255 is not '#225555'
      if (c === null) throw new PyValueError("rgba");
      records.push({ op: "set", x, y, rgba: c });
    } catch (err) {
      if (!(err instanceof PyValueError)) throw err;
      bad.push([k + 1, jsonDumps(e)]);
    }
  });
  return [records, bad];
}

/** The "file" a JSON patch says it was made for, if the text is one and names it. */
export function jsonFile(text) {
  let data;
  try { data = jsonLoads(text); } catch (e) { if (e instanceof PyValueError) return null; throw e; }
  const f = data instanceof Map ? data.get("file") : null;
  return typeof f === "string" && f ? f : null;
}

/** Every Python comment ('#' to the end of the line, outside quotes) blanked to spaces. */
function stripComments(text) {
  return text.split("\n").map((line) => {
    let quote = null, escaped = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quote) {
        quote = ch === quote && !escaped ? null : quote;
        escaped = ch === "\\" && !escaped;
      } else if (ch === "'" || ch === '"') quote = ch;
      else if (ch === "#") return line.slice(0, i) + " ".repeat(line.length - i);
    }
    return line;
  }).join("\n");
}

/** pos -> 1-based line number, by binary search. */
function lineFinder(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
  return (pos) => bisectRight(starts, pos);
}

function bisectRight(a, x) {
  let lo = 0, hi = a.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (x < a[mid]) hi = mid; else lo = mid + 1; }
  return lo;
}

function* finditer(rx, s, start = 0, end = s.length) {
  const sub = end === s.length ? s : s.slice(0, end);
  rx.lastIndex = start;
  for (let m; (m = rx.exec(sub));) {
    yield m;
    if (m[0] === "") rx.lastIndex++;
  }
}

function matchAt(rx, s, pos, end = s.length) {
  rx.lastIndex = pos;
  return rx.exec(end === s.length ? s : s.slice(0, end));
}

/** Every (x, y): value pair in clean[start:end] as [line, "x,y", record or null], plus bad lines. */
function pairs(clean, keysOnly, start, end, lines, lineOf) {
  const found = [], bad = [];
  for (const k of [...finditer(PY_KEY_G, keysOnly, start, end)]) {
    const m = matchAt(PAIR_Y, clean, k.index, end);
    const n = lineOf(k.index);
    if (!m) {
      bad.push([n, lines[n - 1]]);
      found.push([n, `${int(k[1])},${int(k[2])}`, null]);
      continue;
    }
    const v = m[3] !== undefined ? m[3] : m[4];
    const joined = v !== undefined && matchAt(NEXT_STRING_Y, clean, m.index + m[0].length) !== null;
    const c = joined ? null : v === undefined ? CLEAR : parseHex(v);
    const x = int(m[1]), y = int(m[2]);
    if (c === null) { bad.push([n, lines[n - 1]]); found.push([n, `${x},${y}`, null]); continue; }
    found.push([n, `${x},${y}`, { op: "set", x, y, rgba: c }]);
  }
  return [found, bad];
}

/** A frame's records as Python reads the dict: a pixel named twice keeps its last value only, and nothing is taken
 * for it when that last one is on a reported line. */
function lastWins(found, bad) {
  const last = new Map();
  for (const [n, xy, rec] of found) { last.delete(xy); last.set(xy, [n, rec]); }
  return [...last.values()].filter(([n, rec]) => rec !== null && !bad.has(n)).map(([, rec]) => rec);
}

const blankStrings = (clean) => clean.replace(STR_G, (m) => " ".repeat(m.length));
const withoutStrings = (clean) => clean.replace(STR_G, "");

function depths(blankText, positions) {
  const out = [];
  let depth = 0, at = 0;
  for (const pos of positions) {
    for (let i = at; i < pos; i++) depth += blankText[i] === "{" ? 1 : blankText[i] === "}" ? -1 : 0;
    out.push(depth);
    at = pos;
  }
  return out;
}

function bracesMatch(clean) {
  let depth = 0;
  for (const ch of withoutStrings(clean)) {
    depth += (ch === "{") - (ch === "}");
    if (depth < 0) return false;
  }
  return depth === 0;
}

function opensAFrame(clean, pos) {
  let i = pos - 1;
  while (i >= 0 && " \t\r\n".includes(clean[i])) i--;
  return i >= 0 && (clean[i] === "{" || clean[i] === ",");
}

const sortBad = (bad) => [...bad].sort((a, b) => a[0] - b[0]);
const leftover = (s) => stripChars(s, " \\t\\r,{}");

/** A PIXEL_EDITS dict, frame by frame: [Map<name, records>, bad lines]. See editlog.py parse_frames: every
 * character is accounted for, a line is used or listed (never both), and nothing is guessed. */
export function parseFrames(text) {
  const lines = text.split("\n"), clean = stripComments(text), lineOf = lineFinder(clean);
  const found = new Map(), bad = new Map();
  const heads = [...finditer(FRAME_HEAD_G, clean)];
  let readable = heads.every((h) => opensAFrame(clean, h.index) && literalString(h[1]) !== null);
  const keysOnly = blankStrings(clean);
  const ds = new Set(depths(keysOnly, heads.map((h) => h.index)));
  readable = readable && ds.size <= 1 && [...ds].every((d) => d === 0 || d === 1);
  if (!readable || [...withoutStrings(clean)].filter((c) => c === "{").length - heads.length > 1) {
    bad.set(0, "the frame names cannot be read (each must be a quoted name, like 's'), so nothing was taken");
    clean.replace(PAIR_G, blank).split("\n").forEach((left, i) => { if (leftover(left)) bad.set(i + 1, lines[i]); });
    return [new Map(), sortBad(bad)];
  }
  const spans = [], named = new Set(), twice = new Set();
  for (const h of heads) {
    const name = literalString(h[1]) || "", n = lineOf(h.index), end = h.index + h[0].length;
    if (named.has(name)) {
      twice.add(name);
      bad.set(n, lines[n - 1] + `   (frame ${pyRepr(name)} is named twice, so neither was taken)`);
    }
    named.add(name);
    const body = matchAt(BODY_Y, clean, end);
    if (!body) {
      if (!found.has(name)) found.set(name, []);
      bad.set(n, lines[n - 1] + "   (this frame cannot be read, so none of it was taken)");
      continue;
    }
    const bodyEnd = body.index + body[0].length;
    const [recs, b] = pairs(clean, keysOnly, end, bodyEnd, lines, lineOf);
    if (!found.has(name)) found.set(name, []);
    found.get(name).push(...recs);
    for (const [k, v] of b) bad.set(k, v);
    spans.push([end, bodyEnd]);
  }
  for (const name of twice) found.set(name, []);
  if (!heads.length) {
    const [recs, b] = pairs(clean, keysOnly, 0, clean.length, lines, lineOf);
    for (const [k, v] of b) bad.set(k, v);
    if (recs.length || b.length) found.set("", recs);
  } else {
    const starts = spans.map(([a]) => a);
    for (const p of finditer(PAIR_G, clean)) {
      const i = bisectRight(starts, p.index) - 1;
      if (i < 0 || p.index >= spans[i][1]) { const n = lineOf(p.index); bad.set(n, lines[n - 1]); }
    }
  }
  if (found.size || heads.length) {
    const rest = clean.replace(PAIR_G, blank).replace(HEAD_G, blank);
    rest.split("\n").forEach((left, i) => { if (leftover(left) && !bad.has(i + 1)) bad.set(i + 1, lines[i]); });
    if (!bracesMatch(clean)) bad.set(0, "the braces do not match: was the paste cut short?");
  }
  const frames = new Map([...found].map(([k, v]) => [k, lastWins(v, bad)]));
  return [frames, sortBad(bad)];
}

/** The records of one frame: the only one, or the one named `key` (the open image's dirKey). */
export function parsePixelEdits(text, key = null) {
  const [frames, bad] = parseFrames(text);
  if (frames.size === 1) return [[...frames.values()][0], bad];
  if (key !== null && frames.has(key)) return [frames.get(key), bad];
  if (frames.size) {
    const names = [...frames.keys()].map(pyRepr).join(", ");
    bad.push([0, `${frames.size} frames (${names}); none is ${pyRepr(key)}, so nothing was taken`]);
  }
  return [[], bad];
}

/** Every line that is not blank or a comment holds nothing but (x, y): value pairs and dict punctuation. */
function pairsOnly(s) {
  let found = false;
  for (const raw of splitlines(s)) {
    const line = pyStrip(raw);
    if (!line || line.startsWith("#")) continue;
    let n = 0;
    const rest = line.replace(PAIR_G, () => { n++; return ""; });
    if (stripChars(rest, " \\t,{}")) return false;
    found = found || n > 0;
  }
  return found;
}

export function isPixelEdits(text) {
  const s = pyStrip(text);
  return s.includes("PIXEL_EDITS") || (s.startsWith("{") && PAIR.test(s)) || pairsOnly(s);
}

/** Any of the three export formats, detected from the content. `key` picks the frame of a PIXEL_EDITS dict that
 * holds several. Text is the fallback, and lists every line it cannot read. */
export function parse(text, key = null) {
  const s = pyStrip(text);
  if (s.startsWith("{") || s.startsWith("[")) {
    try { return parseJson(s); } catch (e) { if (!(e instanceof PyValueError)) throw e; }
  }
  if (isPixelEdits(s)) {
    const [frames, bad] = parseFrames(text);
    if (frames.size || bad.length) return parsePixelEdits(text, key);
  }
  return parseText(text);
}

export function outOfBounds(records, width, height) {
  return records.filter((r) => !(r.x >= 0 && r.x < width && r.y >= 0 && r.y < height));
}
