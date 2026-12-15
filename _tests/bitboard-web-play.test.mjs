// Wi-Fi play for Bit Board on the web (bitboard-web/net), over an in-memory link instead of WebRTC: the host decides,
// guests ask, and every device ends with the same board. Run from the repo root:  node --test '_tests/*.test.mjs'
import test from "node:test";
import assert from "node:assert/strict";

const B = await import("../bitboard-web/core/board.js");
const C = await import("../bitboard-web/core/codec.js");
const { REFUSAL_TEXT } = await import("../bitboard-web/core/edit.js");
const { Session } = await import("../bitboard-web/ui/session.js");
const { Host, Guest } = await import("../bitboard-web/net/play.js");
const { packCode, unpackCode, CodeError } = await import("../bitboard-web/net/rtc.js");
const { openStore } = await import("../bitboard-web/store/db.js");

const disc = { type: "shape", shape: "CIRCLE", color: -1 };

/** Two ends of a link: what one sends, the other receives as fresh JSON, a turn later. */
function pair(log = []) {
  const end = () => ({ closed: false, onMessage() {}, onClose() {} });
  const a = end(), b = end();
  const wire = (from, to) => {
    from.send = (m) => { if (!from.closed) { const copy = JSON.parse(JSON.stringify(m)); log.push(copy); setImmediate(() => !to.closed && to.onMessage(copy)); } return Promise.resolve(); };
    from.close = () => { if (from.closed) return; from.closed = to.closed = true; from.onClose(); to.onClose(); };
  };
  wire(a, b); wire(b, a);
  return [a, b];
}

async function until(cond, what) {
  for (let i = 0; i < 400; i++) { if (cond()) return; await new Promise((r) => setTimeout(r, 2)); }
  assert.fail(`timed out waiting for ${what}`);
}

async function table({ guestsCanEdit = true } = {}) {
  const notes = { host: [], guest: [] };
  let board = B.makeBoard({ rows: 8, cols: 8 });
  board = B.place(board, disc, "G", 0);
  const doc = C.makeDoc({ id: "board-1", name: "Test", board });
  const hostSession = new Session({ doc, store: null, assets: await openStore("tab"), onChange() {}, onNote: (t) => notes.host.push(t) });
  const host = new Host(hostSession, "GM", { note: (t) => notes.host.push(t), changed() {}, rolled() {}, offer: async () => false });
  hostSession.setTable({ guestsCanEdit });
  const sent = [];
  const [hostEnd, guestEnd] = pair(sent);
  const prefs = { playerId: "player-ann-0001", name: "Ann" };
  const assets = await openStore("tab");
  const guest = new Guest(prefs, assets, { forget() {} }, {
    welcome: (d) => new Session({ doc: d, store: null, assets, onChange() {}, onNote: (t) => notes.guest.push(t) }),
    note: (t) => notes.guest.push(t), changed() {}, rolled() {}, offered() {}, failed() {}, ended() {},
  });
  host.adopt(hostEnd);
  guest.attach(guestEnd);
  await until(() => guest.session && host.guests.size === 1, "the welcome");
  return { host, hostSession, guest, notes, sent, prefs, synced: () => B.boardsEqual(hostSession.board, guest.session.board) };
}

test("a guest who joins gets the host's board and the right to edit", async () => {
  const t = await table();
  assert.ok(t.synced());
  assert.equal(t.guest.session.role, "guest");
  assert.equal(t.guest.session.guestCanEdit, true);
  assert.equal(t.hostSession.doc.table.players[0].name, "Ann");
  t.host.stop();
});

test("a guest's token is placed by the host, marked as theirs, and every board matches", async () => {
  const t = await table();
  t.guest.session.edit({ t: "place", art: disc, label: "A", location: 10, facing: "S", owner: null });
  await until(() => t.hostSession.board.tokens.length === 2 && t.guest.session.board.tokens.length === 2, "the place");
  assert.ok(t.synced());
  const mine = t.hostSession.board.tokens.find((x) => x.label === "A");
  assert.equal(mine.owner, t.guest.tag);
  // The host moves it, then takes the move back: both reach the guest.
  t.hostSession.edit({ t: "move", id: mine.id, to: 20 });
  await until(() => B.tokenById(t.guest.session.board, mine.id).location === 20, "the move");
  t.hostSession.undo();
  await until(() => B.tokenById(t.guest.session.board, mine.id).location === 10, "the undo");
  assert.ok(t.synced());
  t.host.stop();
});

test("the host refuses a guest who may not edit, and says why", async () => {
  const t = await table({ guestsCanEdit: false });
  assert.equal(t.guest.session.guestCanEdit, false);
  t.guest.request({ t: "move", id: 1, to: 5 });
  await until(() => t.notes.guest.includes(REFUSAL_TEXT.NOT_ALLOWED), "the refusal");
  assert.equal(B.tokenById(t.hostSession.board, 1).location, 0);
  t.host.stop();
});

test("a guest that misses a change asks for the whole board and catches up", async () => {
  const t = await table();
  t.guest.rev -= 1; // as if a message was lost
  t.hostSession.edit({ t: "move", id: 1, to: 9 });
  await until(() => !t.guest.waiting && B.tokenById(t.guest.session.board, 1).location === 9, "the resync");
  assert.ok(t.sent.some((m) => m.k === "sync"));
  assert.ok(t.synced());
  t.host.stop();
});

test("player ids never reach a guest", async () => {
  const t = await table();
  t.guest.session.edit({ t: "place", art: disc, label: "A", location: 10, facing: "S", owner: null });
  await until(() => t.guest.session.board.tokens.length === 2, "the place");
  t.hostSession.undo();
  await until(() => t.sent.some((m) => m.k === "sync"), "a sync");
  const fromHost = JSON.stringify(t.sent.filter((m) => m.k !== "hello"));
  assert.ok(!fromHost.includes(t.prefs.playerId));
  t.host.stop();
});

test("codes round-trip, and a code of the wrong kind or a damaged one is refused", async () => {
  const sdp = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\n";
  const offer = await packCode("offer", sdp);
  assert.ok(offer.startsWith("BB1-"));
  assert.equal(await unpackCode("offer", ` ${offer.slice(0, 20)}\n${offer.slice(20)} `), sdp);
  await assert.rejects(unpackCode("answer", offer), CodeError);
  await assert.rejects(unpackCode("offer", "hello"), CodeError);
  await assert.rejects(unpackCode("offer", "BB1-!!!!"), CodeError);
  await assert.rejects(unpackCode("offer", "BB1-AAAAAAAA"), CodeError);
});

test("the host rolls a guest's dice, so a guest cannot choose the numbers, and the guest gets that roll", async () => {
  const t = await table();
  const heard = [];
  t.host.ui.rolled = (by, r) => heard.push({ by, ...r });
  // A guest's page that sends its own numbers is ignored on that point: the host rolls.
  for (let i = 0; i < 40; i++) {
    t.guest.link.send({ k: "roll", count: 3, sides: 6, values: [6, 6, 6] });
    await until(() => heard.length === i + 1, "the host's roll");
  }
  assert.ok(heard.some((r) => r.values.join() !== "6,6,6"), "the host rolled its own dice");
  assert.ok(heard.every((r) => r.by === "Ann" && r.values.length === 3 && r.values.every((v) => v >= 1 && v <= 6)));
  // The guest's dice get exactly the roll the host made and told everyone.
  const mine = await t.guest.roll(2, 20);
  assert.deepEqual(mine.values, heard.at(-1).values);
  assert.equal(mine.total, mine.values[0] + mine.values[1]);
  t.host.stop();
});

test("a box round tokens selects them as a group that moves together, and nothing while adding pieces", async () => {
  let board = B.makeBoard({ rows: 8, cols: 8 });
  for (const at of [0, 1, 2]) board = B.place(board, disc, "", at);
  const s = new Session({ doc: C.makeDoc({ id: "board-2", name: "Box", board }), store: null, assets: await openStore("tab"), onChange() {}, onNote() {} });
  const [a, b, c] = s.board.tokens.map((t) => t.id);
  s.selectGroup([b, c, c, 999]);
  assert.deepEqual(s.selection, [b, c]);
  s.tap(17);
  assert.deepEqual([a, b, c].map((id) => B.tokenById(s.board, id).location), [0, 17, 18]);
  s.selectGroup([]);
  assert.deepEqual(s.selection, []);
  s.beginAdd();
  s.selectGroup([a, b]);
  assert.deepEqual(s.selection, []);
});

test("a link joins one player: more hellos close it, and nobody is left joined or saved", async () => {
  const t = await table();
  const before = t.hostSession.doc.table.players.map((p) => p.id);
  const [hostEnd] = pair();
  t.host.adopt(hostEnd);
  for (let i = 0; i < 40; i++) hostEnd.onMessage({ k: "hello", v: 1, player: `ghost-${i}`, name: `G${i}` });
  await until(() => hostEnd.closed, "the link to close");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(t.host.guests.size, 1);
  assert.deepEqual(t.hostSession.doc.table.players.map((p) => p.id), before);
  t.host.stop();
});
