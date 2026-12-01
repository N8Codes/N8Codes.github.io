// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 N. W. Heard
// The few Python built-ins the edit log's parser leans on, reproduced so a paste reads exactly as the desktop app
// reads it: str.splitlines, repr(str), int(str), ast.literal_eval of one string literal, and json.loads/dumps
// (which accept NaN and Infinity, keep ints exact and objects in order, and escape non-ASCII on output).

import { PY_WS } from "./image.js";

export class PyValueError extends Error {}

/** str.splitlines(): every Unicode line boundary, no empty last line for a trailing break. */
export function splitlines(s) {
  if (s === "") return [];
  const parts = s.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
  if (parts.at(-1) === "") parts.pop();
  return parts;
}

const NONPRINT = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Zs}]/u;
const hex = (n, w) => n.toString(16).padStart(w, "0");

/** repr(str), or "None" for null. */
export function pyRepr(s) {
  if (s === null || s === undefined) return "None";
  const q = s.includes("'") && !s.includes('"') ? '"' : "'";
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (ch === q || ch === "\\") out += "\\" + ch;
    else if (ch === "\t") out += "\\t";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (c < 0x20 || c === 0x7f) out += "\\x" + hex(c, 2);
    else if (c < 0x7f || !NONPRINT.test(ch)) out += ch; // printable, as str.isprintable() says
    else if (c <= 0xff) out += "\\x" + hex(c, 2);
    else if (c <= 0xffff) out += "\\u" + hex(c, 4);
    else out += "\\U" + hex(c, 8);
  }
  return q + out + q;
}

const IS_ND = /^\p{Nd}$/u;
/** The value of one Unicode decimal digit (Nd digits come in runs of whole 0-9 sets). */
function digitValue(ch) {
  const cp = ch.codePointAt(0);
  let k = 0;
  while (IS_ND.test(String.fromCodePoint(cp - k - 1))) k++;
  return k % 10;
}
/** A string of Unicode decimal digits as an ASCII digit string. */
export const asciiDigits = (s) => [...s].map((ch) => (ch >= "0" && ch <= "9" ? ch : String(digitValue(ch)))).join("");

const INT_RE = new RegExp(`^[${PY_WS}]*([+-]?)(\\p{Nd}+(?:_\\p{Nd}+)*)[${PY_WS}]*$`, "u");
/** int(str) in base 10, as a BigInt. Throws PyValueError where Python raises ValueError. */
export function pyInt(s) {
  const m = INT_RE.exec(s);
  if (!m) throw new PyValueError("invalid literal for int()");
  const digits = asciiDigits(m[2].replaceAll("_", ""));
  if (digits.length > 4300) throw new PyValueError("Exceeds the limit (4300 digits) for integer string conversion");
  const v = BigInt(digits);
  return m[1] === "-" ? -v : v;
}

/** ast.literal_eval of one quoted string literal (as the frame-name regex finds it), or null where Python raises
 * SyntaxError or ValueError. \N{name} escapes are refused: a browser has no Unicode name table. */
export function literalString(quoted) {
  if (quoted.includes("\0")) return null; // "source code string cannot contain null bytes"
  if (/[\ud800-\udfff]/.test(quoted.replace(/[\ud800-\udbff][\udc00-\udfff]/g, ""))) return null; // can't encode
  const q = quoted[0];
  const body = quoted.slice(1, -1).replace(/\r\n?/g, "\n"); // the tokenizer reads \r and \r\n as a newline
  let out = "";
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "\n") return null; // unterminated string literal
    if (ch === q) return null;
    if (ch !== "\\") { out += ch; continue; }
    const e = body[++i];
    if (e === undefined) return null;
    const simple = { "\n": "", "\\": "\\", "'": "'", '"': '"', a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t",
      v: "\v" }[e];
    if (simple !== undefined) { out += simple; continue; }
    if (e >= "0" && e <= "7") {
      let j = i, v = 0;
      while (j < body.length && j < i + 3 && body[j] >= "0" && body[j] <= "7") v = v * 8 + Number(body[j++]);
      out += String.fromCodePoint(v);
      i = j - 1;
      continue;
    }
    const width = { x: 2, u: 4, U: 8 }[e];
    if (width) {
      const h = body.slice(i + 1, i + 1 + width);
      if (h.length !== width || !/^[0-9a-fA-F]+$/.test(h)) return null;
      const v = parseInt(h, 16);
      if (v > 0x10ffff) return null;
      out += e === "U" || v > 0xffff ? String.fromCodePoint(v) : String.fromCharCode(v);
      i += width;
      continue;
    }
    if (e === "N") return null;
    out += "\\" + e; // an unknown escape is kept as written (a warning in Python)
  }
  return out;
}

// -- json ---------------------------------------------------------------------------------------------------
/** A JSON float, kept apart from an int so it prints back as Python prints it (1.0, not 1). */
export class PyFloat {
  constructor(v) { this.v = v; }
}

/** The nesting Python's json.loads reaches before RecursionError (measured on Python 3.13). */
export const JSON_MAX_DEPTH = 9998;

/** json.loads. Objects become Maps (first position, last value), ints BigInts, floats PyFloat. Throws
 * PyValueError where Python raises ValueError or RecursionError. */
export function jsonLoads(s) {
  let i = 0;
  const fail = (why) => { throw new PyValueError(why); };
  const ws = () => { while (i < s.length && (s[i] === " " || s[i] === "\t" || s[i] === "\n" || s[i] === "\r")) i++; };
  const str = () => { // s[i] is the opening quote
    let out = "";
    i++;
    for (;;) {
      if (i >= s.length) fail("Unterminated string");
      const ch = s[i++];
      if (ch === '"') return out;
      if (ch < " ") fail("Invalid control character");
      if (ch !== "\\") { out += ch; continue; }
      const e = s[i++];
      const simple = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" }[e];
      if (simple !== undefined) { out += simple; continue; }
      if (e !== "u") fail("Invalid \\escape");
      const h = s.slice(i, i + 4);
      if (!/^[0-9a-fA-F]{4}$/.test(h)) fail("Invalid \\uXXXX escape");
      out += String.fromCharCode(parseInt(h, 16));
      i += 4;
    }
  };
  const NUM = /-?(?:0|[1-9][0-9]*)(\.[0-9]+)?([eE][-+]?[0-9]+)?/y;
  const scalar = () => {
    const rest = (w) => s.startsWith(w, i);
    if (s[i] === '"') return str();
    for (const [w, v] of [["null", null], ["true", true], ["false", false], ["NaN", new PyFloat(NaN)],
      ["Infinity", new PyFloat(Infinity)], ["-Infinity", new PyFloat(-Infinity)]]) {
      if (rest(w)) { i += w.length; return v; }
    }
    NUM.lastIndex = i;
    const m = NUM.exec(s);
    if (!m) fail("Expecting value");
    i += m[0].length;
    if (m[1] || m[2]) return new PyFloat(Number(m[0]));
    if (m[0].replace("-", "").length > 4300) fail("Exceeds the limit (4300 digits)");
    return BigInt(m[0]);
  };
  // iterative, so a deeply nested paste can't overflow the JS stack before Python's own limit
  const stack = [];
  let value;
  ws();
  for (;;) {
    if (s[i] === "{" || s[i] === "[") {
      if (stack.length >= JSON_MAX_DEPTH) fail("maximum recursion depth exceeded");
      const obj = s[i] === "{";
      i++;
      ws();
      if (s[i] === (obj ? "}" : "]")) { i++; value = obj ? new Map() : []; }
      else if (obj) {
        if (s[i] !== '"') fail("Expecting property name enclosed in double quotes");
        const key = str();
        ws();
        if (s[i++] !== ":") fail("Expecting ':' delimiter");
        ws();
        stack.push({ v: new Map(), key });
        continue;
      } else {
        stack.push({ v: [] });
        continue;
      }
    } else value = scalar();
    // a value is complete: put it in its container and close what closes
    for (;;) {
      const top = stack.at(-1);
      if (!top) {
        ws();
        if (i !== s.length) fail("Extra data");
        return value;
      }
      if (top.v instanceof Map) top.v.set(top.key, value); else top.v.push(value);
      ws();
      const close = top.v instanceof Map ? "}" : "]";
      if (s[i] === close) { i++; stack.pop(); value = top.v; continue; }
      if (s[i] !== ",") fail("Expecting ',' delimiter");
      i++;
      ws();
      if (top.v instanceof Map) {
        if (s[i] !== '"') fail("Expecting property name enclosed in double quotes");
        top.key = str();
        ws();
        if (s[i++] !== ":") fail("Expecting ':' delimiter");
        ws();
      }
      break;
    }
  }
}

/** repr(float) as json.dumps writes it. */
function floatRepr(x) {
  if (Number.isNaN(x)) return "NaN";
  if (x === Infinity) return "Infinity";
  if (x === -Infinity) return "-Infinity";
  if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
  const [mant, exp] = Math.abs(x).toExponential().split("e");
  const digits = mant.replace(".", ""), decpt = Number(exp) + 1, sign = x < 0 ? "-" : "";
  if (decpt > -4 && decpt <= 16) {
    if (decpt <= 0) return sign + "0." + "0".repeat(-decpt) + digits;
    if (decpt >= digits.length) return sign + digits + "0".repeat(decpt - digits.length) + ".0";
    return sign + digits.slice(0, decpt) + "." + digits.slice(decpt);
  }
  const e = decpt - 1;
  return sign + digits[0] + (digits.length > 1 ? "." + digits.slice(1) : "") + "e" + (e < 0 ? "-" : "+")
    + String(Math.abs(e)).padStart(2, "0");
}

/** A JSON string with ensure_ascii, as Python writes it. */
export function jsonString(s) {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i], c = s.charCodeAt(i);
    const simple = { '"': '\\"', "\\": "\\\\", "\n": "\\n", "\r": "\\r", "\t": "\\t", "\b": "\\b", "\f": "\\f" }[ch];
    if (simple) out += simple;
    else if (c < 0x20 || c >= 0x7f) out += "\\u" + hex(c, 4);
    else out += ch;
  }
  return out + '"';
}

/** json.dumps(v) with the default separators, for a value jsonLoads returned. Iterative, like jsonLoads. */
export function jsonDumps(v) {
  let out = "";
  const todo = [v];
  while (todo.length) {
    const x = todo.pop();
    if (x && x.raw !== undefined) { out += x.raw; continue; }
    if (x === null) out += "null";
    else if (x === true) out += "true";
    else if (x === false) out += "false";
    else if (typeof x === "bigint") out += x.toString();
    else if (typeof x === "number") out += Number.isInteger(x) ? String(x) : floatRepr(x);
    else if (x instanceof PyFloat) out += floatRepr(x.v);
    else if (typeof x === "string") out += jsonString(x);
    else if (Array.isArray(x)) {
      out += "[";
      todo.push({ raw: "]" });
      for (let k = x.length - 1; k >= 0; k--) { todo.push(x[k]); if (k) todo.push({ raw: ", " }); }
    } else if (x instanceof Map) {
      out += "{";
      todo.push({ raw: "}" });
      const items = [...x].reverse();
      items.forEach(([k, val], j) => {
        todo.push(val, { raw: jsonString(k) + ": " });
        if (j < items.length - 1) todo.push({ raw: ", " });
      });
    }
  }
  return out;
}
