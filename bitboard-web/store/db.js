// Where boards, photos and imported characters are kept: IndexedDB in this browser, or memory when the browser keeps
// no data for the page (and for a Wi-Fi guest's copy of the host's board). Both stores have the same shape, so the
// rest of the page never asks which one it has.
//   docs:    id -> the board's JSON text (the app's save format)
//   images:  id -> Blob (photos and background pictures, already downscaled and re-encoded)
//   sprites: id -> {name, bytes: Uint8Array} (BBS1)
// A small preferences record (the player's name and id, the tray's side) lives in localStorage.

const DB_NAME = "n8codes-bitboard";
const DB_VERSION = 1;
const STORES = ["docs", "images", "sprites"];
export const PREFS_KEY = "n8codes-bitboard/prefs";

function request(r) {
  return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}

class IdbStore {
  constructor(db) { this.db = db; this.kind = "browser"; }

  static async open() {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => { for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); };
    return new IdbStore(await request(r));
  }

  async #tx(store, mode, fn) {
    const tx = this.db.transaction(store, mode);
    const result = await request(fn(tx.objectStore(store)));
    if (mode === "readwrite") await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
    return result;
  }

  get(store, id) { return this.#tx(store, "readonly", (s) => s.get(id)); }
  put(store, id, value) { return this.#tx(store, "readwrite", (s) => s.put(value, id)); }
  delete(store, id) { return this.#tx(store, "readwrite", (s) => s.delete(id)); }
  keys(store) { return this.#tx(store, "readonly", (s) => s.getAllKeys()); }
  async entries(store) {
    const [keys, values] = await Promise.all([this.keys(store), this.#tx(store, "readonly", (s) => s.getAll())]);
    return keys.map((k, i) => [k, values[i]]);
  }
  async clear() { for (const s of STORES) await this.#tx(s, "readwrite", (x) => x.clear()); }
}

class MemoryStore {
  constructor() { this.kind = "tab"; this.maps = Object.fromEntries(STORES.map((s) => [s, new Map()])); }
  async get(store, id) { return this.maps[store].get(id); }
  async put(store, id, value) { this.maps[store].set(id, value); }
  async delete(store, id) { this.maps[store].delete(id); }
  async keys(store) { return [...this.maps[store].keys()]; }
  async entries(store) { return [...this.maps[store].entries()]; }
  async clear() { for (const m of Object.values(this.maps)) m.clear(); }
}

export function readPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}");
    return {
      name: typeof p.name === "string" ? p.name.slice(0, 64) : "",
      playerId: typeof p.playerId === "string" && /^[A-Za-z0-9-]{1,64}$/.test(p.playerId) ? p.playerId : null,
      traySide: p.traySide === "left" ? "left" : "right",
    };
  } catch {
    return { name: "", playerId: null, traySide: "right" };
  }
}

export function writePrefs(prefs) {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* storage off: the page still works for this visit */ }
}

/** The store [kind] names; falls back to memory when IndexedDB is unavailable (private windows in some browsers). */
export async function openStore(kind) {
  if (kind === "tab") return new MemoryStore();
  try { return await IdbStore.open(); } catch { return Object.assign(new MemoryStore(), { fellBack: true }); }
}

/** Removes every photo and character no board in [store] uses any more. */
export async function collectGarbage(store, keepSprites = true) {
  const usedImages = new Set();
  const usedSprites = new Set();
  for (const [, text] of await store.entries("docs")) {
    try {
      const o = JSON.parse(text);
      if (o.appearance?.background) usedImages.add(o.appearance.background);
      for (const t of o.tokens ?? []) {
        if (t.art?.type === "image") usedImages.add(t.art.imageId);
        if (t.art?.type === "sprite" && t.art.custom) usedSprites.add(t.art.sprite);
      }
    } catch { /* a damaged record keeps nothing alive */ }
  }
  for (const id of await store.keys("images")) if (!usedImages.has(id)) await store.delete("images", id);
  if (!keepSprites) for (const id of await store.keys("sprites")) if (!usedSprites.has(id)) await store.delete("sprites", id);
}

/** Asks the browser to keep this site's storage under pressure. Best effort: some browsers ask the user, some decide alone. */
export async function askPersistent() {
  try { return await navigator.storage?.persist?.(); } catch { return false; }
}
