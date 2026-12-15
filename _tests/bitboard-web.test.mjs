// Tests for Bit Board on the web (bitboard-web/core). Run from the repo root:  node --test '_tests/*.test.mjs'
// Cases are ported from the Android app's own tests (BitBoard core/src/test/.../keeper), with its expected values, so the
// port gives the app's answers.
import test from "node:test";
import assert from "node:assert/strict";

const B = await import("../bitboard-web/core/board.js");
const { applyEdit, refusalFrom, Refusal } = await import("../bitboard-web/core/edit.js");
const { moveCost, movementLeft, reach } = await import("../bitboard-web/core/paths.js");
const C = await import("../bitboard-web/core/codec.js");
const { Terrain } = await import("../bitboard-web/core/terrain.js");
const T = await import("../bitboard-web/core/table.js");
const S = await import("../bitboard-web/core/sprite.js");
const { generate } = await import("../bitboard-web/core/generator.js");
const { roll, seeded } = await import("../bitboard-web/core/random.js");
const { History } = await import("../bitboard-web/core/history.js");
const Z = await import("../bitboard-web/core/sizes.js");
const { capLabel, turned } = await import("../bitboard-web/core/limits.js");

const knight = { type: "sprite", sprite: "english_knight_m", custom: false, skin: 0 };
const disc = { type: "shape", shape: "CIRCLE", color: -1 };
const at = (b, r, c) => r * b.cols + c;
const table = (o = {}) => T.makeTable(o);
const allowed = (e, owner, b, t) => refusalFrom(e, owner, b, t) === null;

/** A 6 by 6 3D board with tokens 1 (ann's), 2 (bo's) and 3 (the GM's) along the top row. */
function board() {
  const b = B.makeBoard({ rows: 6, cols: 6, kind: "BLOCKS" });
  return B.place(B.place(B.place(b, knight, "A", 0, "S", "ann"), knight, "B", 2, "S", "bo"), disc, "G", 4);
}

test("labels number on, cut to fit and never split an emoji", () => {
  assert.equal(B.nextFreeLabel("Orc", []), "Orc");
  assert.equal(B.nextFreeLabel("Orc", ["Elf", "Orc2"]), "Orc");
  assert.equal(B.nextFreeLabel("Orc", ["Orc"]), "Orc2");
  assert.equal(B.nextFreeLabel("Orc", ["Orc", "Orc5", "Elf9"]), "Orc6");
  assert.equal(B.nextFreeLabel("P1", ["P1", "P12"]), "P13");
  assert.equal(B.nextFreeLabel("1", ["1", "12"]), "13");
  assert.equal(B.nextFreeLabel("", ["", ""]), "");
  assert.equal(B.nextFreeLabel("Skeleton", ["Skeleton"]), "Skeleto2");
  assert.equal(B.nextFreeLabel("Skeleton", ["Skeleton", "Skeleto9", "Skelet10"]), "Skelet11");
  const dragon = "🐉";
  assert.equal(B.nextFreeLabel(dragon.repeat(8), [dragon.repeat(8)]), dragon.repeat(7) + "2");
  assert.equal(capLabel("123456789"), "12345678");
});

test("facings turn a quarter at a time and come home after four", () => {
  assert.equal(turned("S", 1), "W");
  assert.equal(turned("NE", 4), "NE");
  assert.equal(turned("N", -1), "W");
});

test("turns go through the order and start a new round after the last", () => {
  const b = applyEdit(board(), { t: "turns", order: [2, 1, 3] });
  const seq = [b.turns];
  let cur = b;
  for (let i = 0; i < 3; i++) { cur = applyEdit(cur, { t: "next" }); seq.push(cur.turns); }
  assert.deepEqual(seq.map(B.acting), [2, 1, 3, 2]);
  assert.deepEqual(seq.map((t) => t.round), [1, 1, 1, 2]);
  assert.equal(applyEdit(board(), { t: "next" }), null);
  assert.equal(applyEdit(b, { t: "turns", order: null }).turns, null);
});

test("turns keep only tokens on the board, and a removed token leaves the order", () => {
  assert.deepEqual([...applyEdit(board(), { t: "turns", order: [1, 99, 3, 1] }).turns.order], [1, 3]);
  assert.equal(applyEdit(board(), { t: "turns", order: [99] }), null);
  const b = applyEdit(board(), { t: "turns", order: [1, 2] });
  const after = applyEdit(b, { t: "remove", id: 1 });
  assert.equal(B.acting(after.turns), 2);
  assert.equal(applyEdit(after, { t: "remove", id: 2 }).turns, null);
  const wrapped = applyEdit(applyEdit(b, { t: "next" }), { t: "remove", id: 2 }).turns;
  assert.equal(B.acting(wrapped), 1);
  assert.equal(wrapped.round, 2);
});

test("a move costs its path, round blocked cells and over climbs too high", () => {
  const b = board();
  assert.equal(moveCost(b, 1, at(b, 3, 0)), 3);
  assert.equal(moveCost(b, 1, at(b, 2, 2)), 3);
  let walled = b;
  for (let r = 0; r <= 4; r++) walled = B.shape(walled, at(b, r, 1), 0, true);
  assert.ok(moveCost(walled, 1, at(b, 0, 2)) > moveCost(b, 1, at(b, 0, 2)));
  assert.equal(moveCost(B.shape(walled, at(b, 5, 1), 0, true), 1, at(b, 0, 2)), null);
  const cliff = B.shape(B.withChanges(b, { climbLimit: 2 }), at(b, 1, 0), 3, false);
  assert.equal(moveCost(cliff, 1, at(b, 1, 0)), null);
  assert.equal(moveCost(B.withChanges(cliff, { climbLimit: null }), 1, at(b, 1, 0)), 1);
});

test("the acting token's moves are charged to its turn, and Next clears the charge", () => {
  const b = applyEdit(board(), { t: "turns", order: [1, 2] });
  const moved = applyEdit(b, { t: "move", id: 1, to: at(b, 2, 0) });
  assert.equal(moved.turns.spent, 2);
  assert.equal(applyEdit(moved, { t: "next" }).turns.spent, 0);
  assert.equal(applyEdit(b, { t: "move", id: 3, to: at(b, 4, 4) }).turns.spent, 0);
});

test("with the speed rule a player cannot move further than the token has left", () => {
  const tb = table({ guestsCanEdit: true });
  const b = applyEdit(applyEdit(board(), { t: "speed", id: 1, speed: 3 }), { t: "speedRule", on: true });
  assert.equal(movementLeft(b, 1), 3);
  assert.ok(allowed({ t: "move", id: 1, to: at(b, 3, 0) }, "ann", b, tb));
  assert.equal(refusalFrom({ t: "move", id: 1, to: at(b, 4, 0) }, "ann", b, tb), Refusal.TOO_FAR);
  const turn = applyEdit(applyEdit(b, { t: "turns", order: [1] }), { t: "move", id: 1, to: at(b, 2, 0) });
  assert.equal(movementLeft(turn, 1), 1);
  assert.ok(!allowed({ t: "move", id: 1, to: at(b, 4, 0) }, "ann", turn, tb));
  assert.equal(movementLeft(board(), 1), null);
  assert.ok(allowed({ t: "move", id: 1, to: at(b, 5, 5) }, "ann", board(), tb));
  let boxed = b;
  for (let r = 0; r <= 5; r++) boxed = B.shape(boxed, at(b, r, 1), 0, true);
  assert.ok(!allowed({ t: "move", id: 1, to: at(b, 0, 2) }, "ann", boxed, tb));
});

test("the reach is every cell a move is allowed onto, and only while something limits it", () => {
  const tb = table({ guestsCanEdit: true });
  const b = applyEdit(applyEdit(board(), { t: "speed", id: 1, speed: 2 }), { t: "speedRule", on: true });
  const r = reach(b, 1);
  for (let i = 0; i < 36; i++) {
    const ok = i === B.tokenById(b, 1).location || allowed({ t: "move", id: 1, to: i }, "ann", b, tb);
    assert.equal(r.has(i), ok, `cell ${i}`);
  }
  assert.ok(r.has(at(b, 2, 0)));
  assert.ok(!r.has(at(b, 3, 0)));
  const walled = B.shape(B.shape(b, at(b, 1, 0), 0, true), at(b, 1, 1), 0, true);
  assert.ok(!reach(walled, 1).has(at(b, 1, 0)));
  const cliff = B.shape(B.withChanges(b, { climbLimit: 1 }), at(b, 0, 1), 3, false);
  assert.ok(!reach(cliff, 1).has(at(b, 0, 1)));
  const big = B.place(b, { type: "sprite", sprite: "troll", custom: false, skin: 0 }, "T", at(b, 2, 2), "S", "ann");
  const trollId = big.tokens.at(-1).id;
  const slow = applyEdit(big, { t: "speed", id: trollId, speed: 1 });
  const troll = B.tokenById(slow, trollId);
  const bigReach = reach(slow, trollId);
  for (let i = 0; i < 36; i++) {
    const ok = B.fit(slow, i, B.footprintOf(troll.art), troll.facing) === troll.location || allowed({ t: "move", id: trollId, to: i }, "ann", slow, tb);
    assert.equal(bigReach.has(i), ok, `troll cell ${i}`);
  }
  assert.equal(reach(board(), 1), null);
  assert.equal(reach(applyEdit(b, { t: "turns", order: [2, 1] }), 1), null);
});

test("players: own tokens only, a cap, closed cells, turns and GM tools", () => {
  const b = board();
  const own = table({ guestsCanEdit: true, ownTokensOnly: true, tokenCap: 1 });
  assert.equal(refusalFrom({ t: "move", id: 2, to: 30 }, "ann", b, own), Refusal.NOT_YOURS);
  assert.equal(refusalFrom({ t: "place", art: disc, label: "", location: 20, facing: "S" }, "ann", b, own), Refusal.CAP);
  const walled = B.shape(b, 30, 0, true);
  assert.equal(refusalFrom({ t: "move", id: 1, to: 30 }, "ann", walled, table()), Refusal.BLOCKED);
  assert.equal(refusalFrom({ t: "fill", ground: "SAND" }, "ann", b, table()), Refusal.NOT_ALLOWED);
  assert.equal(refusalFrom({ t: "place", art: { type: "image", imageId: "x" }, label: "", location: 9, facing: "S" }, "ann", b, table()), Refusal.NOT_ALLOWED);
  const turns = applyEdit(b, { t: "turns", order: [2, 1] });
  assert.equal(refusalFrom({ t: "move", id: 1, to: 30 }, "ann", turns, table()), Refusal.NOT_ITS_TURN);
});

test("a big token fits on the board, and a group moves together keeping its shape", () => {
  const b = B.makeBoard({ rows: 5, cols: 5 });
  const troll = B.place(b, { type: "sprite", sprite: "troll", custom: false, skin: 0 }, "", 24);
  assert.equal(troll.tokens[0].location, at(b, 3, 3));
  assert.deepEqual(B.cellsOf(troll, troll.tokens[0]).sort((x, y) => x - y), [18, 19, 23, 24]);
  const two = B.place(B.place(b, disc, "", 0), disc, "", 1);
  const moves = B.formationMoves(two, [1, 2], 6);
  assert.deepEqual(moves, [{ t: "move", id: 1, to: 6 }, { t: "move", id: 2, to: 7 }]);
  assert.deepEqual(B.formationMoves(two, [1, 2], 4), [{ t: "move", id: 1, to: 4 }]);
});

test("the codec writes the app's schema 1 for a plain board and reads it back", () => {
  const b = B.place(B.makeBoard({ rows: 3, cols: 4 }), disc, "A", 5);
  const doc = C.makeDoc({ id: "abc-1", name: "Map", board: b, updatedAt: 7 });
  const text = C.encodeDoc(doc);
  assert.equal(text, '{"schema":1,"id":"abc-1","name":"Map","updatedAt":7,"rows":3,"cols":4,"nextId":2,"tokens":[{"id":1,"row":1,"col":1,"label":"A","art":{"type":"shape","shape":"CIRCLE","color":-1}}]}');
  const back = C.decodeDoc(text);
  assert.ok(B.boardsEqual(back.board, b));
  assert.equal(C.encodeDoc(back), text);
});

test("the codec ignores unknown fields, drops bad tokens, fixes a bad counter and refuses a newer schema", () => {
  const extra = C.decodeDoc('{"schema":1,"id":"x","name":"n","updatedAt":1,"rows":3,"cols":3,"nextId":2,"future":true,"tokens":[{"id":1,"row":1,"col":1,"label":"A","extra":[1,2],"art":{"type":"shape","shape":"SQUARE","color":-1,"glow":true}}]}');
  assert.equal(extra.board.tokens.length, 1);
  const bad = C.decodeDoc('{"schema":1,"id":"x","name":"n","updatedAt":1,"rows":2,"cols":2,"nextId":1,"tokens":[{"id":7,"row":0,"col":0,"label":"","art":{"type":"shape","shape":"CIRCLE","color":0}},{"id":8,"row":5,"col":0,"label":"","art":{"type":"shape","shape":"CIRCLE","color":0}},{"id":9,"row":1,"col":1,"art":{"type":"mystery"}}]}');
  assert.equal(bad.board.tokens.length, 1);
  assert.equal(bad.board.nextId, 8);
  const man = C.decodeDoc('{"schema":1,"id":"x","name":"n","updatedAt":1,"rows":2,"cols":2,"nextId":2,"tokens":[{"id":1,"row":0,"col":0,"art":{"type":"piece","set":"pixel","kind":"man","side":"dark"}}]}');
  assert.equal(man.board.tokens[0].art.kind, "checker");
  assert.throws(() => C.decodeDoc('{"schema":4,"id":"x","name":"n","updatedAt":1,"rows":2,"cols":2,"nextId":1,"tokens":[]}'), C.CodecError);
  assert.throws(() => C.decodeDoc('{"schema":1,"id":"../x","name":"n","updatedAt":1,"rows":2,"cols":2,"nextId":1,"tokens":[]}'), C.CodecError);
  assert.throws(() => C.decodeDoc('{"schema":1,"id":"x","name":"n","updatedAt":1,"rows":2000,"cols":2,"nextId":1,"tokens":[]}'), C.CodecError);
});

test("a 3D board round-trips with heights, blocks, holes, grounds, turns and table", () => {
  let b = B.makeBoard({ rows: 4, cols: 5, kind: "BLOCKS", cells: "HEX" });
  b = B.shape(b, 3, 2, false);
  b = B.shape(b, 7, 0, true);
  b = B.shape(b, 9, 0, false, true);
  b = B.paint(b, 0, "STONE");
  b = B.place(b, knight, "K", 12, "E", "0123456789abcdef0123456789abcdef");
  b = applyEdit(applyEdit(applyEdit(b, { t: "turns", order: [1] }), { t: "speedRule", on: true }), { t: "climb", limit: 2 });
  const tb = T.withRight(T.joined(table({ ownTokensOnly: true, tokenCap: 7 }), "p-1", "Sam"), "p-1", true);
  const doc = C.makeDoc({ id: "d", name: "Hex", board: b, updatedAt: 1, appearance: { floor: -10066330, backdrop: "space" }, table: tb });
  const json = C.docToJson(doc);
  assert.equal(json.schema, 3);
  assert.deepEqual(json.blocked, [[1, 2]]);
  assert.deepEqual(json.holes, [9]);
  assert.deepEqual(json.grounds, { STONE: [0] });
  const back = C.decodeDoc(JSON.stringify(json));
  assert.ok(B.boardsEqual(back.board, b));
  assert.equal(back.table.tokenCap, 7);
  assert.equal(T.canEdit(back.table, "p-1"), true);
  assert.equal(back.appearance.backdrop, "space");
  assert.throws(() => C.decodeDoc(JSON.stringify({ ...json, holes: [3] })), C.CodecError);
});

test("edits decode strictly and round-trip", () => {
  const edits = [
    { t: "place", art: knight, label: "Orc", location: 5, facing: "E", owner: null },
    { t: "move", id: 3, to: 9 }, { t: "remove", id: 2 }, { t: "turn", id: 1, facing: "N" },
    { t: "change", id: 1, art: null, label: "X" }, { t: "cell", location: 4, height: 3, blocked: false, hole: false },
    { t: "ground", location: 4, ground: "LAVA" }, { t: "fill", ground: "SNOW" }, { t: "turns", order: [1, 2] }, { t: "next" },
    { t: "speedRule", on: true }, { t: "speed", id: 1, speed: 9 }, { t: "climb", limit: null },
    { t: "group", edits: [{ t: "move", id: 1, to: 2 }, { t: "remove", id: 3 }] },
  ];
  for (const e of edits) assert.deepEqual(C.decodeEdit(JSON.parse(JSON.stringify(C.encodeEdit(e)))), e);
  const terrain = generate(6, 7, seeded([1, 2, 3, 4]));
  const back = C.decodeEdit(JSON.parse(JSON.stringify(C.encodeEdit({ t: "terrain", terrain }))));
  assert.ok(back.terrain.equals(terrain));
  for (const bad of [{ t: "move", id: -1, to: 2 }, { t: "group", edits: [{ t: "fill", ground: "SAND" }] }, { t: "cell", location: 1, height: 99, blocked: false, hole: false }, { t: "eval" }, null, []]) {
    assert.throws(() => C.decodeEdit(bad), C.CodecError);
  }
});

test("generated terrain has hills, water at the bottom and nothing blocked", () => {
  const t = generate(32, 32, seeded([9, 8, 7, 6]));
  assert.equal(t.blockedCells().length, 0);
  assert.ok(t.maxHeight <= 6 && t.maxHeight >= 1);
  const water = Array.from({ length: 1024 }, (_, i) => t.ground(i)).filter((g) => g === "WATER").length;
  assert.ok(water > 150 && water < 300, `water ${water}`);
  for (let i = 0; i < 1024; i++) if (t.ground(i) === "WATER") assert.equal(t.height(i), 0);
});

test("dice stay in range, and history undoes and redoes", () => {
  for (let i = 0; i < 200; i++) for (const v of roll(3, 6).values) assert.ok(v >= 1 && v <= 6);
  assert.deepEqual(roll(2, 20, () => 19).values, [20, 20]);
  assert.throws(() => roll(21, 6));
  let h = new History(1).push(2).push(3);
  h = h.undo();
  assert.equal(h.present, 2);
  assert.equal(h.redo().present, 3);
  assert.equal(h.push(9).canRedo, false);
  assert.equal(new History(0).push(1).push(2).push(3).trimmed(1).past.length, 1);
});

test("sprites cut, check and survive the BBS1 codec; a hostile buffer is refused", () => {
  const w = 16, h = 8;
  const px = new Uint32Array(w * h).map((_, i) => (i % 3 === 0 ? 0 : 0xff000000 | (i % 4) * 40));
  // Nearest-square frames first; a single frame wins a tie.
  assert.deepEqual(S.layoutsFor(64, 16), ["ROW", "ONE", "GRID"]);
  assert.deepEqual(S.layoutsFor(400, 100), ["ROW"]);
  const cut = S.cut(32, 32, new Uint32Array(1024).fill(0xff112233), S.LAYOUTS.GRID);
  assert.equal(cut.frames.length, 4);
  const f = S.frame(w, h, px);
  const set = S.assemble([f, f, f, f], 0, 1, 2, S.MIRROR);
  const bytes = S.encodeSprite(set);
  const back = S.decodeSprite(bytes);
  assert.deepEqual(Array.from(back.frames.W.argb), Array.from(S.mirrored(f).argb));
  const broken = bytes.slice();
  broken[bytes.length - 1] = 250;
  assert.equal(S.decodeSprite(broken), null);
  assert.equal(S.decodeSprite(bytes.slice(0, 20)), null);
  assert.equal(S.cut(8, 8, new Uint32Array(64), S.LAYOUTS.ROW).problem, "TOO_SMALL");
  const rainbow = new Uint32Array(32 * 32).map((_, i) => 0xff000000 | i);
  assert.equal(S.cut(32, 32, rainbow, S.LAYOUTS.ONE).problem, "TOO_MANY_COLOURS");
});

test("sizes match images and the 2D view turns both ways", () => {
  assert.deepEqual(Z.matchImage(3840, 2160), { cols: 64, rows: 36 });
  assert.deepEqual(Z.matchImage(1920, 1080), { cols: 32, rows: 18 });
  assert.deepEqual(Z.matchImage(7680, 4320), { cols: 128, rows: 72 });
  assert.equal(Z.closestRatio(1000, 300), null);
  const v = new Z.ViewTurn(3, 5, 1);
  for (let i = 0; i < 15; i++) assert.equal(v.fromView(v.toView(i)), i);
  assert.equal(v.viewRows, 5);
});

test("owner tags are stable, 32 hex characters, and differ by board; names are cleaned", async () => {
  const a = await T.ownerTag("b1", "p-1");
  assert.equal(a, await T.ownerTag("b1", "p-1"));
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.notEqual(a, await T.ownerTag("b2", "p-1"));
  assert.equal(T.cleanName("  Sam\u0007  "), "Sam");
  assert.equal(T.cleanName("\n"), null);
  assert.equal(Array.from(T.cleanName("x".repeat(40))).length, 24);
});

test("an edit from another device is refused or cleaned as the app's LinkMessage does", () => {
  const bad = (o) => assert.throws(() => C.decodeEdit(o), C.CodecError, JSON.stringify(o));
  const place = (art, label = "A") => ({ t: "place", art, label, location: 3, facing: "S" });
  bad(place({ type: "piece", set: "../x", kind: "king", side: "light" }));
  bad(place({ type: "piece", set: "pixel", kind: "A B", side: "dark" }));
  bad({ t: "remove", id: 0 });
  bad({ t: "turns", order: [] });
  bad({ t: "change", id: 1, art: null, label: null });
  bad({ t: "group", edits: [{ t: "move", id: 1, to: 2 }, { t: "fill", ground: "GRASS" }] });
  assert.equal(C.decodeEdit(place(disc, "a\u0000b\u001bc")).label, "abc");
  assert.equal(C.decodeEdit(place({ type: "piece", set: "pixel", kind: "king", side: "light" })).art.kind, "king");
});

test("every icon the page and its scripts name is drawn", async () => {
  const { readFile, readdir } = await import("node:fs/promises");
  const root = new URL("../", import.meta.url);
  const icons = await readFile(new URL("bitboard-web/ui/icons.js", root), "utf8");
  const defined = new Set([...icons.slice(icons.indexOf("const ICONS"), icons.indexOf("};")).matchAll(/^\s+([a-z]+): \{/gm)].map((m) => m[1]));
  const used = new Set([...(await readFile(new URL("bitboard-web.html", root), "utf8")).matchAll(/data-icon="([a-z]+)"/g)].map((m) => m[1]));
  for (const dir of ["bitboard-web/", "bitboard-web/ui/"]) {
    for (const f of (await readdir(new URL(dir, root))).filter((n) => n.endsWith(".js"))) {
      for (const m of (await readFile(new URL(dir + f, root), "utf8")).matchAll(/\bicon\("([a-z]+)"\)/g)) used.add(m[1]);
    }
  }
  assert.ok(used.size > 10);
  for (const name of used) assert.ok(defined.has(name), `icon "${name}" is used but not drawn`);
});

test("a place off the board is not called blocked, and a history trimmed to nothing keeps no undo", () => {
  const b = B.makeBoard({ rows: 10, cols: 10, kind: "BLOCKS" });
  assert.equal(refusalFrom({ t: "place", art: disc, label: "", location: 5000, facing: "S" }, "ann", b, table({ guestsCanEdit: true })), null);
  assert.equal(applyEdit(b, { t: "place", art: disc, label: "", location: 5000, facing: "S", owner: null }), null);
  assert.deepEqual(new History(3, [1, 2]).trimmed(0).past, []);
  assert.deepEqual(new History(3, [1, 2]).trimmed(1).past, [2]);
});

test("every character has a picture for every facing, and every skin mask matches its picture", async () => {
  const { readFile, readdir } = await import("node:fs/promises");
  const { SPRITES, straightOf } = await import("../bitboard-web/ui/art.js");
  const { FACINGS } = await import("../bitboard-web/core/limits.js");
  const art = new URL("../bitboard-web/art/", import.meta.url);
  const FILE = { N: "north", E: "east", S: "south", W: "west" };
  // A PNG's size is in its first chunk: width and height at bytes 16 and 20.
  const sizeOf = async (path) => {
    const b = await readFile(new URL(path, art));
    assert.equal(b.subarray(1, 4).toString("latin1"), "PNG", path);
    return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
  };
  assert.deepEqual((await readdir(new URL("sprites/", art))).filter((n) => !n.startsWith(".")).sort(), SPRITES.map((s) => s.id).sort());
  assert.deepEqual((await readdir(new URL("skin/", art))).filter((n) => !n.startsWith(".")).sort(), SPRITES.filter((s) => s.skin).map((s) => s.id).sort());
  for (const s of SPRITES) {
    const sizes = new Set();
    for (const f of FACINGS) {
      // All eight facings land on one of the four pictures: a diagonal on the next straight one clockwise.
      const file = FILE[straightOf(f)];
      assert.ok(file, `${s.id} facing ${f}`);
      const size = await sizeOf(`sprites/${s.id}/${file}.png`);
      sizes.add(size);
      if (s.skin) assert.equal(await sizeOf(`skin/${s.id}/${file}.png`), size, `${s.id} ${file} skin mask`);
    }
    assert.equal(sizes.size, 1, `${s.id}: every facing is the same size`);
  }
  assert.deepEqual(FACINGS.map(straightOf), ["N", "E", "E", "S", "S", "W", "W", "N"]);
});

test("on a 3D board a figure turns with the board from every side, and a wolf is always side-on the way it runs", async () => {
  // Ported from the app's ShownFacingTest.
  const { Camera, shownFacing } = await import("../bitboard-web/ui/blocks.js");
  const sprite = (id) => ({ type: "sprite", sprite: id, custom: false, skin: 0 });
  for (let turns = 0; turns < 4; turns++) {
    for (const facing of ["N", "E", "S", "W"]) {
      const b = B.place(B.makeBoard({ rows: 9, cols: 9, kind: "BLOCKS" }), sprite("wolf"), "", 4 * 9 + 4, facing);
      const wolf = b.tokens[0];
      const cam = Camera.fit(b, 1000, 1000, turns, 0);
      const cells = B.cellsOf(b, wolf);
      assert.equal(cells.length, 2);
      const [tail, head] = facing === "N" || facing === "W" ? [...cells].reverse() : cells;
      const goesRight = cam.centre(head, 0).x > cam.centre(tail, 0).x;
      assert.equal(shownFacing(wolf, turns), goesRight ? "E" : "W", `turn ${turns} facing ${facing}`);
    }
    let b = B.makeBoard({ rows: 9, cols: 9, kind: "BLOCKS" });
    b = B.place(B.place(b, sprite("zombie"), "", 10, "N"), sprite("troll"), "", 50, "S");
    for (const t of b.tokens) assert.equal(shownFacing(t, turns), turned(t.facing, turns), `${t.art.sprite} turn ${turns}`);
  }
});

test("base64 that only looks right is refused with the reader's own error", async () => {
  const { fromBase64 } = await import("../bitboard-web/store/files.js");
  for (const bad of ["AAAAA", "AA=A", "A", "QQ=", "@@@@", 7]) assert.throws(() => fromBase64(bad), C.CodecError, String(bad));
  assert.deepEqual([...fromBase64("QQ==")], [65]);
});
