// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 N. W. Heard
// The edit log windows (port of export_log and import_log in pixelartboard/ui/dialogs.py; "Apply to frames" is
// left out). Export shows the log as Text, JSON or PIXEL_EDITS, to copy or download. Import reads a pasted or
// loaded log, lists every line it cannot use before anything happens, and applies the rest as one undo step.
// The box starts empty: nothing is read from the clipboard unless you paste it yourself.

import * as editlog from "../core/editlog.js";

const $ = (id) => document.getElementById(id);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const stem = (name) => name.replace(/\.[^.]*$/, "") || "image";
const basename = (p) => p.replace(/\\/g, "/").split("/").pop();

export class Logs {
  constructor(app) {
    this.app = app;
    this.format = "text";
    this.records = [];
    this.leftOut = 0;
    const formats = $("log-formats");
    for (const [key, label] of [["text", "Text"], ["json", "JSON patch"], ["py", "PIXEL_EDITS"]]) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.dataset.format = key;
      b.addEventListener("click", () => this.showFormat(key));
      formats.append(b);
    }
    $("log-copy").addEventListener("click", () => this.copy());
    $("log-download").addEventListener("click", () => this.download());
    $("import-text").addEventListener("input", () => this.check());
    $("import-load").addEventListener("click", () => $("import-file").click());
    $("import-file").addEventListener("change", (e) => this.load(e));
    $("import-apply").addEventListener("click", () => this.apply());
    for (const id of ["export-close", "import-cancel"]) {
      $(id).addEventListener("click", () => $(id).closest("dialog").close());
    }
  }

  // -- export ---------------------------------------------------------------------------------------------------
  open() {
    const doc = this.app.doc;
    if (!doc) return;
    doc.endStroke();
    const n = doc.net().size;
    $("export-info").textContent = `${plural(n, "pixel")} changed since open. Text keeps your moves as moves. `
      + "JSON and PIXEL_EDITS hold the net result.";
    $("export-info").className = "info";
    this.showFormat(this.format);
    $("export").showModal();
  }

  build(fmt) {
    const doc = this.app.doc, w = doc.image.width;
    if (fmt === "json") return [editlog.toJson(doc.net(), w, doc.name), ".json", "application/json"];
    if (fmt === "py") return [editlog.toPixelEdits(doc.net(), w, editlog.dirKey(doc.name)), ".py", "text/x-python"];
    return [editlog.toText(doc.records(), doc.name), ".txt", "text/plain"];
  }

  showFormat(fmt) {
    this.format = fmt;
    for (const b of $("log-formats").children) {
      b.classList.toggle("on", b.dataset.format === fmt);
      b.setAttribute("aria-pressed", String(b.dataset.format === fmt));
    }
    $("export-text").value = this.build(fmt)[0];
  }

  async copy() {
    const box = $("export-text"), info = $("export-info");
    try {
      await navigator.clipboard.writeText(box.value);
      info.textContent = "Copied. Paste it into a chat, an issue or a build script.";
      info.className = "info";
    } catch {
      box.focus();
      box.select();
      info.textContent = `This browser would not copy it: the text is selected, so ${this.app.label("Mod+C")} copies it.`;
      info.className = "info warn";
    }
  }

  download() {
    const [text, ext, type] = this.build(this.format);
    const name = stem(this.app.doc.name) + "_edits" + ext;
    const url = URL.createObjectURL(new Blob([text], { type: type + ";charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    $("export-info").textContent = "Downloaded " + name;
    $("export-info").className = "info";
  }

  // -- import ---------------------------------------------------------------------------------------------------
  openImport() {
    const doc = this.app.doc;
    if (!doc) return;
    doc.endStroke();
    $("import-text").value = "";
    this.check();
    $("import").showModal();
    $("import-text").focus();
  }

  /** Read the box: what will be applied, and every line that will not (listed, never dropped quietly). */
  check() {
    const doc = this.app.doc, text = $("import-text").value, name = doc.name, key = editlog.dirKey(name);
    const [recs, bad] = editlog.parse(text, key);
    const w = doc.image.width, h = doc.image.height;
    const oob = editlog.outOfBounds(recs, w, h);
    this.records = recs.filter((r) => r.x >= 0 && r.x < w && r.y >= 0 && r.y < h);
    this.leftOut = bad.length + oob.length;
    let msg = `${plural(this.records.length, "edit")} ready.`;
    let warn = Boolean(bad.length || oob.length);
    const frames = editlog.isPixelEdits(text) ? editlog.parseFrames(text)[0] : new Map();
    if (frames.size > 1 && recs.length) msg += `  Frame '${key}' of ${frames.size}, picked by this image's name.`;
    if (bad.length) msg += `  ${plural(bad.length, "line")} not understood (listed below).`;
    if (oob.length) msg += `  ${oob.length} outside the ${w}x${h} image, skipped (listed below).`;
    const madeFor = editlog.jsonFile(text);
    if (madeFor && basename(madeFor) !== name) { msg += `  This log was made for ${madeFor}, not ${name}.`; warn = true; }
    if (!text.trim()) msg = "Paste lines like  35, 49 to #000000  ·  59, 58 remove  ·  33, 45 move east one  (or a JSON patch or PIXEL_EDITS dict), or load a file.";
    const info = $("import-info");
    info.textContent = msg;
    info.className = "info" + (warn ? " warn" : "");
    const list = $("import-bad");
    list.replaceChildren();
    const item = (label, text) => {
      const li = document.createElement("li");
      const b = document.createElement("b");
      b.textContent = label;
      li.append(b, " ", text);
      list.append(li);
    };
    for (const [n, line] of bad) item(n ? `line ${n}` : "note", line.trim());
    for (const r of oob) item("outside", editlog.recordLine(r));
    list.hidden = !list.childElementCount;
    $("import-apply").disabled = !this.records.length;
  }

  async load(e) {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer());
    } catch (err) {
      $("import-info").textContent = `Cannot read ${f.name}: ${err instanceof TypeError ? "not a UTF-8 text file" : "the browser could not read it"}`;
      $("import-info").className = "info warn";
      return;
    }
    $("import-text").value = text;
    this.check();
  }

  /** Lines that were not understood or fall outside the image are never left out without a yes. */
  apply() {
    this.check();
    const n = this.leftOut, count = this.records.length;
    if (!count) return;
    if (n && !confirm(`${plural(n, "line")} cannot be applied (listed in the window: not understood, or outside the image). `
      + `Apply the ${count} readable edits without them?`)) return;
    $("import").close();
    this.app.applyRecords(this.records, `import ${count} edits`);
    if (n) this.app.flash(`Applied ${count} edits. ${n} lines left out.`, "warn");
  }
}
