// Small DOM helpers: elements from data (text only, never HTML strings), modal dialogs, and short notes.

/** An element: h("button", {class: "x", onclick}, "text", child). Attributes starting "on" become listeners. */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

/** Replaces [el]'s children, skipping null and false as h() does (replaceChildren itself would write them as text). */
export function put(el, ...children) {
  el.replaceChildren(...children.flat().filter((c) => c != null && c !== false).map((c) => (c instanceof Node ? c : String(c))));
  return el;
}

let uid = 0;
export const nextId = (prefix) => `${prefix}-${++uid}`;

/**
 * A modal dialog. [body] is a node or a function (close) => node. [actions] are {label, primary, danger, onclick}:
 * an onclick returning false keeps the dialog open. Resolves with the label clicked, or null on Esc or Close.
 */
export function dialog({ title, body, actions = [{ label: "Close" }], wide = false, onClose }) {
  return new Promise((resolve) => {
    const titleId = nextId("dlg");
    const d = h("dialog", { class: wide ? "bb-dialog wide" : "bb-dialog", "aria-labelledby": titleId });
    let result = null;
    const close = (value = null) => { result = value; d.close(); };
    const content = typeof body === "function" ? body(close) : body;
    const row = h("div", { class: "bb-actions" }, actions.map((a) =>
      h("button", {
        type: "button", class: a.primary ? "primary" : a.danger ? "danger" : null,
        async onclick() {
          if (a.onclick && (await a.onclick()) === false) return;
          close(a.label);
        },
      }, a.label)));
    d.append(h("h2", { id: titleId }, title), h("div", { class: "bb-dialog-body" }, content), row);
    d.addEventListener("close", () => { onClose?.(); d.remove(); resolve(result); });
    document.body.append(d);
    d.showModal();
  });
}

/** Asks a yes-or-no question. Resolves true for [yes]. */
export async function confirmDialog(title, text, yes, danger = false) {
  return (await dialog({ title, body: h("p", {}, text), actions: [{ label: "Cancel" }, { label: yes, primary: !danger, danger }] })) === yes;
}

/** A labelled field: [control] with its label tied to it. */
export function field(label, control, hint = null) {
  if (!control.id) control.id = nextId("f");
  const hintEl = hint ? h("small", { id: nextId("hint") }, hint) : null;
  if (hintEl) control.setAttribute("aria-describedby", hintEl.id);
  return h("div", { class: "bb-field" }, h("label", { for: control.id }, label), control, hintEl);
}

/** A switch row: a checkbox styled as a switch, with its label and hint. */
export function toggle(label, checked, onchange, hint = null) {
  const input = h("input", { type: "checkbox", role: "switch", checked: !!checked, onchange: () => onchange(input.checked) });
  const id = nextId("sw");
  input.id = id;
  const hintEl = hint ? h("small", { id: nextId("hint") }, hint) : null;
  if (hintEl) input.setAttribute("aria-describedby", hintEl.id);
  return h("div", { class: "bb-switch" }, h("label", { for: id }, label), input, hintEl);
}

/** A row of choice buttons, one pressed. */
export function segmented(label, options, value, onpick) {
  const group = h("div", { class: "bb-seg", role: "group", "aria-label": label });
  const draw = (v) => {
    group.replaceChildren(...options.map((o) => h("button", {
      type: "button", "aria-pressed": String(o.value === v), class: o.value === v ? "on" : null,
      disabled: o.disabled, onclick() { draw(o.value); onpick(o.value); },
    }, o.label)));
  };
  draw(value);
  return h("div", { class: "bb-field" }, h("span", { class: "bb-label" }, label), group);
}

/** Shows [text] for a few seconds in the note strip, and reads it out. */
export function note(text) {
  const strip = document.getElementById("bb-note");
  if (!strip) return;
  const el = h("div", { class: "bb-note" }, text);
  strip.append(el);
  while (strip.children.length > 3) strip.firstChild.remove();
  setTimeout(() => el.remove(), 4500);
}

/** Picks files: resolves with the chosen files, or [] when the picker is dismissed. */
export function pickFiles(accept, multiple = false) {
  return new Promise((resolve) => {
    const input = h("input", { type: "file", accept, multiple, class: "visually-hidden" });
    input.addEventListener("change", () => { resolve([...input.files]); input.remove(); });
    input.addEventListener("cancel", () => { resolve([]); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

/** A one-line text input with a character limit counted in characters, not code units. */
export function textInput(value, max, attrs = {}) {
  const input = h("input", { type: "text", value, autocomplete: "off", spellcheck: false, ...attrs });
  input.addEventListener("input", () => {
    const chars = Array.from(input.value);
    if (chars.length > max) input.value = chars.slice(0, max).join("");
  });
  return input;
}
