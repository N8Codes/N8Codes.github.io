// Play over Wi-Fi: the host keeps the board and decides; guests ask. Every message from the other side is untrusted:
// it is size-capped by the link, rate-limited, decoded field by field, and a guest's edit is checked against their
// rights and the table's rules exactly as the app's host checks it. Player ids never leave the host: guests see only
// names and the one-way owner tags on tokens.
//
// Guest -> host: hello {player, name} | edit {n, edit} | roll {count, sides} | offer {name, data} | sync | bye
// Host -> guest: welcome {doc, rev, tag, canEdit, canCopy, host, mine} | edit {rev, edit, by} | sync {rev, doc}
//                image {id, type, data} | sprite {id, name, data} | rights {canEdit, canCopy} | roll {by, count, sides, values, yours}
//                refused {n, reason} | note {text} | offered {accepted, id} | bye {reason}

import { CodecError, decodeEdit, docFromJson, docToJson, encodeEdit, makeDoc } from "../core/codec.js";
import { REFUSAL_TEXT, Refusal, applyEdit, refusalFrom } from "../core/edit.js";
import { DEFAULT_TABLE, canEdit, cleanName, joined, makeTable, ownerTag } from "../core/table.js";
import { referencedImages, referencedSprites } from "../core/board.js";
import { ID_PATTERN } from "../core/limits.js";
import { MAX_DICE, roll as rollDice } from "../core/random.js";
import { decodeSprite } from "../core/sprite.js";
import { cleanSpriteName, decodePicture, fromBase64, toBase64 } from "../store/files.js";
import { RateLimit, answerInvite, createInvite } from "./rtc.js";

const PROTOCOL = 1;
const MAX_GUESTS = 16;
const HELLO_MS = 15000;
const MAX_ASSET_BYTES_PER_GUEST = 96 * 1024 * 1024;
const MAX_OFFERS_PER_GUEST = 20;
/** How long a guest's dice wait for the host's roll. */
const ROLL_ANSWER_MS = 8000;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** The board as guests see it: the table's rules, but no player ids. */
function guestDoc(doc) {
  const j = docToJson(makeDoc({ ...doc, table: makeTable({ ...doc.table, players: [], guestsCanEdit: false, guestsCanCopy: false }) }));
  return j;
}

function editAssets(e) {
  const images = new Set(), sprites = new Set();
  const add = (art) => {
    if (art?.type === "image") images.add(art.imageId);
    if (art?.type === "sprite" && art.custom) sprites.add(art.sprite);
  };
  if (e.t === "place" || e.t === "change") add(e.art);
  return { images, sprites };
}

export class Host {
  /** [ui]: note(text), changed(), offer(name, set) -> Promise<boolean>, rolled(by, roll). */
  constructor(session, hostName, ui) {
    this.session = session;
    this.hostName = hostName;
    this.ui = ui;
    this.guests = new Map(); // playerId -> guest
    this.banned = new Set();
    this.pending = new Set();
    this.rev = 0;
    this.outbox = Promise.resolve();
    session.host = this;
    session.role = "host";
  }

  /** Runs [job] after every earlier send, so guests get messages in the order the board changed. */
  #queue(job) {
    this.outbox = this.outbox.then(job).catch((e) => { if (!(e instanceof CodecError)) console.error(e); });
    return this.outbox;
  }

  get players() { return [...this.guests.values()].map((g) => ({ id: g.playerId, name: g.name })); }

  /** A new invite: its code, and accept(reply) to finish it. */
  async invite() {
    if (this.guests.size + this.pending.size >= MAX_GUESTS) throw new Error(`Up to ${MAX_GUESTS} players can join one board.`);
    const inv = await createInvite();
    this.pending.add(inv);
    return {
      code: inv.code,
      accept: async (reply) => {
        const link = await inv.accept(reply);
        this.pending.delete(inv);
        this.adopt(link);
      },
      cancel: () => { this.pending.delete(inv); inv.close(); },
    };
  }

  /** Takes an open link to a would-be player: it must say hello within HELLO_MS. Any link with send, close, onMessage, onClose. */
  adopt(link) {
    const timer = setTimeout(() => link.close(), HELLO_MS);
    const limit = new RateLimit(30, 120);
    let guest = null;
    // One hello a link: the tag below is awaited, so without this a burst of hellos would each join as a new player.
    let greeted = false;
    link.onClose = () => { clearTimeout(timer); if (guest && this.guests.get(guest.playerId) === guest) this.#left(guest); };
    link.onMessage = async (m) => {
      if (!limit.take()) return;
      if (!guest) {
        if (greeted || m.k !== "hello" || m.v !== PROTOCOL || typeof m.player !== "string" || !ID_PATTERN.test(m.player)) { link.close(); return; }
        greeted = true;
        const name = cleanName(m.name) ?? "Player";
        if (this.banned.has(m.player)) { link.send({ k: "bye", reason: "removed" }); setTimeout(() => link.close(), 500); return; }
        clearTimeout(timer);
        const tag = await ownerTag(this.session.doc.id, m.player);
        // The link may have closed while the tag was made: nobody joins over a closed link.
        if (link.closed) return;
        this.guests.get(m.player)?.link.close();
        guest = { link, playerId: m.player, name, tag, sentImages: new Set(), sentSprites: new Set(), sentBytes: 0, mySprites: new Set(), offers: 0 };
        this.guests.set(m.player, guest);
        this.session.setDoc({ table: joined(this.session.doc.table, m.player, name) }, false);
        await this.#queue(() => this.#welcome(guest));
        this.#note(`${name} joined`, guest);
        this.ui.changed();
        return;
      }
      try { await this.#handle(guest, m); } catch (e) { if (!(e instanceof CodecError)) throw e; link.close(); }
    };
  }

  async #welcome(g) {
    const doc = this.session.doc;
    await this.#sendAssets(g, this.#docAssets(doc));
    g.link.send({
      k: "welcome", v: PROTOCOL, doc: guestDoc(doc), rev: this.rev, tag: g.tag, host: this.hostName,
      canEdit: canEdit(doc.table, g.playerId), canCopy: doc.table.guestsCanCopy, mine: [...g.mySprites],
    });
  }

  #docAssets(doc) {
    const images = referencedImages(doc.board);
    if (doc.appearance.background) images.add(doc.appearance.background);
    return { images, sprites: referencedSprites(doc.board) };
  }

  async #sendAssets(g, { images, sprites }) {
    const store = this.session.assets;
    for (const id of images) {
      if (g.sentImages.has(id)) continue;
      const blob = await store.get("images", id);
      if (!blob || g.sentBytes + blob.size > MAX_ASSET_BYTES_PER_GUEST) continue;
      g.sentImages.add(id);
      g.sentBytes += blob.size;
      g.link.send({ k: "image", id, type: blob.type, data: toBase64(new Uint8Array(await blob.arrayBuffer())) });
    }
    for (const id of sprites) {
      if (g.sentSprites.has(id)) continue;
      const rec = await store.get("sprites", id);
      if (!rec) continue;
      g.sentSprites.add(id);
      g.link.send({ k: "sprite", id, name: rec.name, data: toBase64(rec.bytes) });
    }
  }

  async #handle(g, m) {
    const s = this.session;
    switch (m.k) {
      case "edit": {
        const n = Number.isSafeInteger(m.n) ? m.n : 0;
        const e = decodeEdit(m.edit);
        const table = s.doc.table;
        if (!canEdit(table, g.playerId)) { g.link.send({ k: "refused", n, reason: Refusal.NOT_ALLOWED }); return; }
        const mine = e.t === "place" ? { ...e, owner: g.tag } : e;
        const why = refusalFrom(mine, g.tag, s.board, table, g.mySprites);
        if (why) { g.link.send({ k: "refused", n, reason: why }); return; }
        const next = applyEdit(s.board, mine);
        if (next) s.commit(next, mine, g.name);
        return;
      }
      case "roll": {
        // The host rolls a guest's dice, as the app's host does, so no player can choose their own numbers.
        const { count, sides } = m;
        if (!Number.isInteger(count) || count < 1 || count > MAX_DICE || !Number.isInteger(sides) || sides < 2 || sides > 1000) return;
        const r = rollDice(count, sides);
        this.ui.rolled(g.name, r);
        const others = [...this.guests.values()].filter((o) => o !== g);
        this.#queue(() => {
          g.link.send({ k: "roll", by: g.name, count, sides, values: r.values, yours: true });
          for (const o of others) o.link.send({ k: "roll", by: g.name, count, sides, values: r.values });
        });
        return;
      }
      case "offer": {
        if (g.offers >= MAX_OFFERS_PER_GUEST || typeof m.data !== "string" || m.data.length > 300_000) return;
        g.offers++;
        const bytes = fromBase64(m.data);
        const set = decodeSprite(bytes);
        if (!set) return;
        const name = cleanSpriteName(m.name);
        const accepted = await this.ui.offer(g.name, name, set);
        if (!accepted || !this.guests.has(g.playerId)) { g.link.send({ k: "offered", accepted: false }); return; }
        const id = crypto.randomUUID();
        await s.assets.put("sprites", id, { name, bytes });
        g.mySprites.add(id);
        g.sentSprites.add(id);
        g.link.send({ k: "offered", accepted: true, id, name });
        return;
      }
      case "sync": {
        // A whole board is costly to send: at most one a second per guest.
        const now = performance.now();
        if (now - (g.lastSync ?? -Infinity) < 1000) return;
        g.lastSync = now;
        this.#queue(() => this.#sync(g));
        return;
      }
      case "bye": g.link.close(); return;
      default: // Unknown messages from a newer page are ignored.
    }
  }

  #left(g) {
    this.guests.delete(g.playerId);
    this.#note(`${g.name} left`, null);
    this.ui.changed();
  }

  #note(text, except) {
    this.ui.note(text);
    for (const g of this.guests.values()) if (g !== except) g.link.send({ k: "note", text });
  }

  broadcastEdit(e, by) {
    const rev = ++this.rev, msg = { k: "edit", rev, edit: encodeEdit(e), by: by ?? this.hostName };
    const assets = editAssets(e), guests = [...this.guests.values()];
    this.#queue(async () => {
      for (const g of guests) {
        await this.#sendAssets(g, assets);
        g.link.send(msg);
      }
    });
  }

  broadcastDoc() {
    const rev = ++this.rev, doc = this.session.doc, guests = [...this.guests.values()];
    this.#queue(async () => { for (const g of guests) await this.#sync(g, rev, doc); });
  }

  /** The whole board to one guest: after a missed message, or to everyone after Undo, Redo or a look change. */
  async #sync(g, rev = this.rev, doc = this.session.doc) {
    await this.#sendAssets(g, this.#docAssets(doc));
    g.link.send({ k: "sync", rev, doc: guestDoc(doc) });
  }

  rightsChanged() {
    const t = this.session.doc.table, guests = [...this.guests.values()];
    this.#queue(() => { for (const g of guests) g.link.send({ k: "rights", canEdit: canEdit(t, g.playerId), canCopy: t.guestsCanCopy }); });
  }

  rolled(r) {
    const guests = [...this.guests.values()];
    this.#queue(() => { for (const g of guests) g.link.send({ k: "roll", by: this.hostName, count: r.count, sides: r.sides, values: r.values }); });
  }

  /** [playerId] leaves now and cannot join again until hosting stops. */
  remove(playerId) {
    const g = this.guests.get(playerId);
    this.banned.add(playerId);
    if (g) { g.link.send({ k: "bye", reason: "removed" }); setTimeout(() => g.link.close(), 300); }
  }

  stop() {
    for (const inv of this.pending) inv.close();
    for (const g of this.guests.values()) { g.link.send({ k: "bye", reason: "stopped" }); setTimeout(() => g.link.close(), 300); }
    this.guests.clear();
    this.pending.clear();
    this.session.host = null;
    this.session.role = "solo";
  }
}

export class Guest {
  /**
   * [ui]: welcome(doc) -> Session (makes the guest's session), note(text), changed(), rolled(by, roll), ended(reason),
   * offered(accepted, id, name). [assets] is a memory store for what the host sends.
   */
  constructor(prefs, assets, art, ui) {
    this.prefs = prefs;
    this.assets = assets;
    this.art = art;
    this.ui = ui;
    this.session = null;
    this.rev = 0;
    this.n = 0;
    this.limit = new RateLimit(400, 4000);
    this.hostName = "The host";
    this.ended = false;
  }

  /** Answers the host's [invite]: returns the reply code, and opens the link in the background. */
  async answer(invite) {
    const a = await answerInvite(invite);
    this.pending = a;
    a.opened.then((link) => this.attach(link), (e) => this.ui.failed(e.message));
    return a.code;
  }

  /** Starts talking to the host over an open link. */
  attach(link) {
    this.link = link;
    link.onClose = () => { if (!this.ended) { this.ended = true; this.ui.ended("lost"); } };
    link.onMessage = (m) => {
      if (!this.limit.take()) return;
      this.#handle(m).catch((e) => { if (e instanceof CodecError) { link.close(); } else throw e; });
    };
    link.send({ k: "hello", v: PROTOCOL, player: this.prefs.playerId, name: this.prefs.name || "Player" });
  }

  async #handle(m) {
    switch (m.k) {
      case "welcome": {
        if (m.v !== PROTOCOL) throw new CodecError("protocol");
        const doc = docFromJson(m.doc);
        this.hostName = cleanName(m.host) ?? "The host";
        this.rev = Number.isSafeInteger(m.rev) ? m.rev : 0;
        this.session = this.ui.welcome(makeDoc({ ...doc, table: makeTable({ ...doc.table, players: [] }) }), this);
        this.session.role = "guest";
        this.session.link = this;
        this.tag = typeof m.tag === "string" && ID_PATTERN.test(m.tag) ? m.tag : null;
        this.mine = new Set((Array.isArray(m.mine) ? m.mine : []).filter((id) => typeof id === "string" && ID_PATTERN.test(id)));
        this.#rights(m);
        return;
      }
      case "image": {
        if (typeof m.id !== "string" || !ID_PATTERN.test(m.id) || typeof m.type !== "string") return;
        const blob = new Blob([fromBase64(m.data)], { type: m.type });
        try { (await decodePicture(blob)).close(); } catch { return; }
        await this.assets.put("images", m.id, blob);
        this.art.forget(m.id);
        this.ui.changed();
        return;
      }
      case "sprite": {
        if (typeof m.id !== "string" || !ID_PATTERN.test(m.id)) return;
        const bytes = fromBase64(m.data);
        if (!decodeSprite(bytes)) return;
        await this.assets.put("sprites", m.id, { name: cleanSpriteName(m.name), bytes });
        this.art.forget(m.id);
        this.ui.changed();
        return;
      }
      case "edit": {
        if (!this.session || this.waiting) return;
        if (m.rev !== this.rev + 1) { this.#resync(); return; }
        this.rev = m.rev;
        if (!this.session.receive(decodeEdit(m.edit))) this.#resync();
        return;
      }
      case "sync": {
        if (!this.session || !Number.isSafeInteger(m.rev)) return;
        this.rev = m.rev;
        this.waiting = false;
        const doc = docFromJson(m.doc);
        this.session.replace(makeDoc({ ...doc, table: makeTable({ ...doc.table, players: [] }) }));
        return;
      }
      case "rights": this.#rights(m); return;
      case "roll": {
        const { count, sides, values } = m;
        if (!Number.isInteger(count) || count < 1 || count > MAX_DICE || !Number.isInteger(sides) || !Array.isArray(values) || values.length !== count) return;
        if (!values.every((v) => Number.isInteger(v) && v >= 1 && v <= sides)) return;
        const r = { count, sides, values, total: values.reduce((a, b) => a + b, 0) };
        // This player's own roll, rolled by the host: it lands in their dice, or in a note if the dice gave up waiting.
        if (m.yours === true && this.pendingRoll) this.pendingRoll(r);
        else this.ui.rolled(m.yours === true ? "You" : cleanName(m.by) ?? "A player", r);
        return;
      }
      case "refused": if (Object.hasOwn(REFUSAL_TEXT, m.reason)) this.ui.note(REFUSAL_TEXT[m.reason]); return;
      case "note": { const t = typeof m.text === "string" ? cleanName(m.text.slice(0, 80)) : null; if (t) this.ui.note(t); return; }
      case "offered": {
        const ok = m.accepted === true && typeof m.id === "string" && ID_PATTERN.test(m.id) && this.offered;
        if (ok) {
          await this.assets.put("sprites", m.id, this.offered);
          this.mine.add(m.id);
        }
        this.offered = null;
        this.ui.offered(ok, ok ? m.id : null);
        return;
      }
      case "bye": this.ended = true; this.ui.ended(m.reason === "removed" ? "removed" : "stopped"); this.link.close(); return;
      default:
    }
  }

  #rights(m) {
    if (!this.session) return;
    const was = this.session.guestCanEdit;
    this.session.guestCanEdit = m.canEdit === true;
    this.session.guestCanCopy = m.canCopy === true;
    if (!this.session.guestCanEdit) { this.session.placing = false; this.session.editing = null; }
    if (was !== this.session.guestCanEdit && this.session.doc) this.ui.note(this.session.guestCanEdit ? "You can edit the board now." : "The board is view only now.");
    this.ui.changed();
  }

  /** Asks for the whole board when an edit does not follow on, and ignores edits until it comes. */
  #resync() {
    if (this.waiting) return;
    this.waiting = true;
    this.link?.send({ k: "sync" });
  }

  request(e) { this.link?.send({ k: "edit", n: ++this.n, edit: encodeEdit(e) }); }

  /** Asks the host to roll: the roll it sends back, or null when none comes within ROLL_ANSWER_MS. */
  roll(count, sides) {
    this.pendingRoll?.(null);
    if (!this.link || this.link.closed) return Promise.resolve(null);
    this.link.send({ k: "roll", count, sides });
    return new Promise((resolve) => {
      const done = (r) => { clearTimeout(timer); if (this.pendingRoll === done) this.pendingRoll = null; resolve(r); };
      const timer = setTimeout(() => done(null), ROLL_ANSWER_MS);
      this.pendingRoll = done;
    });
  }

  /** Offers one of the player's own characters to the host, who may accept it for the board. */
  offer(name, bytes) {
    this.offered = { name, bytes };
    this.link?.send({ k: "offer", name, data: toBase64(bytes) });
  }

  leave() { this.ended = true; this.link?.send({ k: "bye" }); setTimeout(() => this.link?.close(), 200); this.pending?.close?.(); }
}

export { DEFAULT_TABLE };
