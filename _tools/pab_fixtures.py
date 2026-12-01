"""Golden fixtures for the web PixelArtBoard, written by the real Python app.

    <PixelArtBoard>/.venv/bin/python -I _tools/pab_fixtures.py <path-to-PixelArtBoard>

Writes _tests/fixtures/pixelartboard/{png,editlog,ops}.json. Every input the desktop app's own tests feed to the
PNG decoder and the edit-log functions is captured (by wrapping those functions while the tests run), then
re-run unwrapped to get Python's answer. Extra edge cases and scripted editing sessions are added on top. The JS
port must match every one exactly. Regenerate whenever the desktop app changes. Not published (_tools/).
"""
from __future__ import annotations

import base64
import contextlib
import datetime
import hashlib
import io
import json
import random
import struct
import sys
import unittest
import zlib
from pathlib import Path

if len(sys.argv) != 2:
    sys.exit(__doc__)
SRC = Path(sys.argv[1]).expanduser().resolve()
sys.path.insert(0, str(SRC))
OUT = Path(__file__).resolve().parent.parent / "_tests" / "fixtures" / "pixelartboard"

from pixelartboard import editlog, png  # noqa: E402
from pixelartboard.document import Document  # noqa: E402
from pixelartboard.image import CLEAR, Image  # noqa: E402

MAX_TEXT = 3_000  # longer captured inputs are skipped (the fuzz tests make some huge ones)
MAX_PNG = 8 * 1024
CAP = 400  # captured inputs kept per function: a seeded sample of all of them, so the fixtures stay small

# -- capture ---------------------------------------------------------------------------------------------------
captured: dict[str, dict] = {}


def wrap(module, name, keyfn):
    real = getattr(module, name)

    def spy(*args, **kwargs):
        try:
            k = keyfn(*args, **kwargs)
        except Exception:  # an input we can't serialise: skip it, never break the test
            k = None
        if k is not None:
            captured.setdefault(name, {}).setdefault(json.dumps(k, sort_keys=True), k)
        return real(*args, **kwargs)
    setattr(module, name, spy)
    return real


def text_key(text, key=None, *_a, **_k):
    if not isinstance(text, str) or len(text) > MAX_TEXT:
        return None
    return {"text": text, "key": key}


def rec_out(r):
    out = dict(r)
    if "rgba" in out:
        out["rgba"] = list(out["rgba"])
    if isinstance(out.get("fill"), tuple):
        out["fill"] = list(out["fill"])
    return out


def net_out(net):
    return [[x, y, list(c)] for (x, y), c in net.items()]


REAL = {}
for name in ("parse", "parse_pixel_edits"):
    REAL[name] = wrap(editlog, name, text_key)
for name in ("parse_text", "parse_json", "parse_frames", "is_pixel_edits", "json_file"):
    REAL[name] = wrap(editlog, name, lambda text, *a, **k: text_key(text))
REAL["dir_key"] = wrap(editlog, "dir_key", lambda f: {"filename": f} if isinstance(f, str) else None)
REAL["to_text"] = wrap(editlog, "to_text", lambda recs, filename="", when=None: {
    "records": [rec_out(r) for r in recs], "filename": filename,
    "when": list((when or datetime.datetime(2026, 1, 2, 3, 4)).timetuple()[:5])})
REAL["to_json"] = wrap(editlog, "to_json", lambda net, filename="": {"net": net_out(net), "filename": filename})
REAL["to_pixel_edits"] = wrap(editlog, "to_pixel_edits", lambda net, key: {"net": net_out(net), "key": key})
REAL["decode"] = wrap(png, "decode", lambda data: {"b64": base64.b64encode(bytes(data)).decode()}
                      if len(data) <= MAX_PNG else None)

MODULES = ["tests.test_png", "tests.test_editlog", "tests.test_strokes_and_parsing", "tests.test_input_accounting",
           "tests.test_robustness", "tests.test_core"]
suite = unittest.defaultTestLoader.loadTestsFromNames(MODULES)
with contextlib.redirect_stderr(io.StringIO()):
    run = unittest.TextTestRunner(stream=io.StringIO(), verbosity=0).run(suite)
print(f"desktop tests run while capturing: {run.testsRun}, failures {len(run.failures)}, errors {len(run.errors)}")
for name, real in REAL.items():
    setattr(editlog if name != "decode" else png, name, real)
sampler = random.Random(1130)
for name, bucket in captured.items():
    keys = sorted(bucket)
    if len(keys) > CAP:
        captured[name] = {k: bucket[k] for k in sampler.sample(keys, CAP)}

# -- extra edit-log inputs (corners the desktop tests don't reach) -------------------------------------------
EXTRA_TEXTS = [
    "", "\n", "\r\n", "35, 49 to #000000\r\n59, 58 remove\r", "1, 1 to #ff0000\x0b2, 2 remove\x1c3, 3 remove\x85",
    "1,\u20022 to #ff0000", "\u00a01, 2 remove", "\ufeff1, 2 remove", "\u0661\u0662, \u0663 to #00ff00",
    "\U0001D7CF, \U0001D7D0 remove", "1, 2 MOVE EAST ONE", "1, 2 move ſouth one", "1, 2 move \u212aelvin",
    "EDITS\u00e9 1, 2", "EDITS pistol/s 2", "PICK 3,4", "PICK", "EDITS_x", "- 1, 2 remove", "-1, 2 remove",
    "• 1, 2 to #abc", "* * *", "---", "1, 2 to #abcdef.", "1, 2 = abcdef80", "1,2 to 3,4 move north one, fill #123456",
    "0,0 to 255,255 remove", "0,0 to 256,256 remove", "1234567890, 1 remove", "1, 2 move e one, fill from behind",
    "1, 2 move left, leave empty", "1, 2 move up one , empty", "# comment\n1, 1 remove\nnonsense",
    "PIXEL_EDITS = {'s': {(1, 2): '000000', (3, 4): None}}",
    "PIXEL_EDITS = {'\\N{BULLET}': {(1, 2): '000000'}}", "PIXEL_EDITS = {'a\\x41': {(1, 2): 'ff0000'}}",
    "PIXEL_EDITS = {'\\101\\8\\q': {(1, 2): 'ff0000'}}", "PIXEL_EDITS = {'a\rb': {(1, 2): 'ff0000'}}",
    "PIXEL_EDITS = {'\\U0001F600': {(1, 2): 'ff0000'}, '\\u00e9': {(1, 1): None}}",
    "PIXEL_EDITS = {'x': {(1, 2): '000000' '00'}}", "PIXEL_EDITS = {'s': {(1, 2): '000000'}, 's': {(1, 1): None}}",
    "PIXEL_EDITS = {'s': {(1, 2): '000000', (1, 2): 'ffffff'}}", "PIXEL_EDITS = {'s': {(1, 2): '000000'",
    "PIXEL_EDITS = {'a': {(1, 2): '000000'}, 'b': {(1, 1): None}}", "{(1, 2): '000000', (3, 4): None}",
    "(1, 2): 'ff0000'  # (3, 4): None\n(5, 6): \"00ff00\"", "PIXEL_EDITS = {1: {(1, 2): '000000'}}",
    "PIXEL_EDITS = {'a': {'b': {(1, 2): '000000'}}}", "PIXEL_EDITS = {'s': {(1, 2): (255, 0, 0)}}",
    "{\"edits\": [{\"x\": 1, \"y\": 2, \"rgba\": \"ff0000ff\"}]}", "{\"file\": \"a.png\"}",
    "{\"edits\": [{\"x\": 1.0, \"y\": \"2\", \"rgba\": null}, {\"x\": 1.5, \"y\": 2, \"rgba\": null}]}",
    "{\"edits\": [{\"x\": true, \"y\": 2, \"rgba\": null}, {\"x\": NaN, \"y\": 2, \"rgba\": null}, 7, \"s\", []]}",
    "{\"edits\": [{\"x\": 1e300, \"y\": -0.0, \"rgba\": null}, {\"x\": \" 1_0 \", \"y\": \"\\u0663\", \"rgba\": \"abc\"}]}",
    "{\"edits\": [{\"x\": 12345678901234567890, \"y\": 1, \"rgba\": null}, {\"x\": 1, \"y\": 2, \"rgba\": 255}]}",
    "{\"edits\": [{\"x\": 1, \"y\": 2, \"rgba\": \"\u00e9\", \"z\": [1.0, 1e16, 1e-5, 0.1, -Infinity, {\"k\": \"\\ud800\"}]}]}",
    "{\"edits\": {\"x\": 1}}", "[{\"x\": 1, \"y\": 1, \"rgba\": null}]", "[1, 2,]", "{\"edits\": [] } trailing",
    "{\"a\": 1, \"a\": 2, \"edits\": []}", "{\"edits\": [{\"x\": 01, \"y\": 1, \"rgba\": null}]}",
    "[" * 9998 + "]" * 9998, "[" * 9999 + "]" * 9999, "{\"edits\": " + "[" * 9997 + "]" * 9997 + "}",
    "{\"edits\": [" + "1" * 4301 + "]}", "{\"edits\": [" + "1" * 4300 + "]}",
]
EXTRA_NAMES = ["south-east_3.png", "southwest_1.png", "walk/north/2.png", "hero_s.png", "beast_n.png", "news.png",
               "western_town/idle.png", "a\\b\\east.png", ".hidden", "..png", "a.b.c", "", "/", "dir/.png",
               "SOUTH_EAST.PNG", "south1east.png", "x/y/z/w.png", "\u0130stanbul_e.png", "north_\u0663.png"]

# -- PNG cases -------------------------------------------------------------------------------------------------


def chunk(t, body):
    return struct.pack(">I", len(body)) + t + body + struct.pack(">I", zlib.crc32(t + body) & 0xFFFFFFFF)


def mk(width, height, ctype, depth, raw, extra=b"", ihdr=None, z=None, interlace=0):
    ihdr = ihdr or struct.pack(">IIBBBBB", width, height, depth, ctype, 0, 0, interlace)
    return png.SIGNATURE + chunk(b"IHDR", ihdr) + extra + chunk(b"IDAT", z if z is not None else zlib.compress(raw)) \
        + chunk(b"IEND", b"")


rng = random.Random(20261130)
png_cases = []
rgba4 = bytes(rng.randrange(256) for _ in range(4 * 4 * 4))
raw4 = b"".join(b"\0" + rgba4[y * 16:(y + 1) * 16] for y in range(4))
good = zlib.compress(raw4)
for label, z in [
    ("stored blocks", zlib.compress(raw4, 0)),
    ("fixed huffman", (lambda c: c.compress(raw4) + c.flush())(zlib.compressobj(9, zlib.DEFLATED, 15, 9, zlib.Z_FIXED))),
    ("truncated stream", good[:-6]), ("no adler", good[:-4]), ("bad adler", good[:-1] + bytes([good[-1] ^ 1])),
    ("junk after stream", good + b"junkjunk"), ("bad header", b"\x78\x00" + good[2:]), ("dictionary flag", b"\x78\xbb" + good[2:]),
    ("window 256", b"\x08\x1d" + good[2:]), ("empty", b""), ("one byte", good[:1]),
    ("short by a row", zlib.compress(raw4[:-17])), ("long by a row", zlib.compress(raw4 + raw4[:17])),
    ("block type 3", b"\x78\x9c\x07"), ("bad stored length", b"\x78\x9c\x01\x05\x00\x00\x00"),
]:
    png_cases.append({"label": label, "b64": base64.b64encode(mk(4, 4, 6, 8, raw4, z=z)).decode()})
for _ in range(300):  # random junk deflate bodies behind a valid zlib header, to compare the two inflaters
    body = bytes(rng.randrange(256) for _ in range(rng.randrange(1, 40)))
    png_cases.append({"label": "junk deflate", "b64": base64.b64encode(mk(2, 2, 6, 8, b"", z=b"\x78\x9c" + body)).decode()})
for _ in range(200):  # one flipped bit in a real image
    data = bytearray(mk(4, 4, 6, 8, raw4))
    i = rng.randrange(len(data))
    data[i] ^= 1 << rng.randrange(8)
    png_cases.append({"label": "bit flip", "b64": base64.b64encode(bytes(data)).decode()})
for w, h in [(0, 1), (16385, 1), (4097, 4097), (4096, 4096)]:
    png_cases.append({"label": f"header {w}x{h}", "b64": base64.b64encode(mk(w, h, 6, 8, b"", z=zlib.compress(b"\0" * 64))).decode()})
png_cases.append({"label": "bomb", "b64": base64.b64encode(mk(1000, 1000, 6, 8, b"", z=zlib.compress(b"\0" * 20_000_000))).decode()})
png_cases.append({"label": "interlaced", "b64": base64.b64encode(mk(1, 1, 6, 8, b"\0\0\0\0\0", interlace=1)).decode()})
png_cases.append({"label": "16-bit", "b64": base64.b64encode(mk(1, 1, 6, 16, b"\0" * 9)).decode()})
for v in captured.get("decode", {}).values():
    png_cases.append({"label": "from desktop tests", "b64": v["b64"]})


def png_expect(b64):
    try:
        d = png.decode(base64.b64decode(b64))
    except png.PngError as e:
        return {"error": str(e)}
    rgba = bytes(d.rgba)
    return {"width": d.width, "height": d.height, "format": d.source_format,
            "rgba": base64.b64encode(rgba).decode() if len(rgba) <= 4096 else {"sha256": hashlib.sha256(rgba).hexdigest()}}


for c in png_cases:
    c.update(png_expect(c["b64"]))

# -- edit-log expectations -------------------------------------------------------------------------------------


def canon(r):
    """One line per record, the same in the JS test: long lists are compared by count and digest."""
    if r["op"] == "set":
        return f"set {r['x']} {r['y']} " + "".join(f"{v:02x}" for v in r["rgba"])
    f = r.get("fill")
    return f"move {r['x']} {r['y']} {r['dir']} " + ("-" if f is None else f if isinstance(f, str)
                                                     else "".join(f"{v:02x}" for v in f))


def recs_out(recs):
    if len(recs) <= 50:
        return [rec_out(r) for r in recs]
    return {"count": len(recs), "sha256": hashlib.sha256("\n".join(canon(r) for r in recs).encode()).hexdigest()}


def bad_out(bad):
    return [[n, t if len(t) <= 300 else {"len": len(t), "sha256": hashlib.sha256(t.encode("utf-8", "surrogatepass")).hexdigest()}]
            for n, t in bad]


def parsed(fn, *args):
    try:
        recs, bad = fn(*args)
    except (ValueError, RecursionError):
        return {"error": True}
    return {"records": recs_out(recs), "bad": bad_out(bad)}


def frames_out(text):
    frames, bad = editlog.parse_frames(text)
    return {"frames": [[k, recs_out(v)] for k, v in frames.items()], "bad": bad_out(bad)}


texts = {json.dumps(v, sort_keys=True): v for name in ("parse", "parse_text", "parse_json", "parse_frames",
                                                         "parse_pixel_edits", "is_pixel_edits", "json_file")
         for v in captured.get(name, {}).values()}
for t in EXTRA_TEXTS:
    for key in ((None, "s", "a") if len(t) < 1000 else (None,)):
        texts[json.dumps({"text": t, "key": key}, sort_keys=True)] = {"text": t, "key": key}
log_cases = []
for v in texts.values():
    t, key = v["text"], v["key"]
    if key is not None and not isinstance(key, str):
        continue
    c = {"text": t, "key": key, "parse": parsed(editlog.parse, t, key), "parse_text": parsed(editlog.parse_text, t),
         "parse_json": parsed(editlog.parse_json, t), "is_pixel_edits": editlog.is_pixel_edits(t),
         "json_file": editlog.json_file(t), "parse_pixel_edits": parsed(editlog.parse_pixel_edits, t, key)}
    c["parse_frames"] = frames_out(t)
    log_cases.append(c)

names = {v["filename"] for v in captured.get("dir_key", {}).values()} | set(EXTRA_NAMES)
dir_cases = [{"filename": f, "key": editlog.dir_key(f)} for f in sorted(names)]


def net_in(net):
    return {(x, y): tuple(c) for x, y, c in net}


def rec_in(r):
    r = dict(r)
    if "rgba" in r:
        r["rgba"] = tuple(r["rgba"])
    if isinstance(r.get("fill"), list):
        r["fill"] = tuple(r["fill"])
    return r


export_cases = []
for v in captured.get("to_text", {}).values():
    out = editlog.to_text([rec_in(r) for r in v["records"]], v["filename"], datetime.datetime(*v["when"]))
    export_cases.append({"fn": "to_text", **v, "out": out})
for v in captured.get("to_json", {}).values():
    export_cases.append({"fn": "to_json", **v, "out": editlog.to_json(net_in(v["net"]), v["filename"])})
for v in captured.get("to_pixel_edits", {}).values():
    export_cases.append({"fn": "to_pixel_edits", **v, "out": editlog.to_pixel_edits(net_in(v["net"]), v["key"])})
for key in ["s", "hero's", 'a"b', "a'b\"c", "\u00e9\t\n\x7f\u2028\U0001F600\ud800", "\\"]:
    net = {(1, 0): (1, 2, 3, 128), (0, 0): (0, 0, 0, 0), (2, 1): (255, 255, 255, 255)}
    export_cases.append({"fn": "to_pixel_edits", "net": net_out(net), "key": key,
                         "out": editlog.to_pixel_edits(net, key)})
    export_cases.append({"fn": "to_json", "net": net_out(net), "filename": key, "out": editlog.to_json(net, key)})
    export_cases.append({"fn": "to_text", "records": [{"op": "set", "x": 1, "y": 2, "rgba": [1, 2, 3, 0]}],
                         "filename": key, "when": [2026, 11, 30, 9, 5],
                         "out": editlog.to_text([{"op": "set", "x": 1, "y": 2, "rgba": CLEAR}], key,
                                                datetime.datetime(2026, 11, 30, 9, 5))})
big = {(x, y): (x * 9 % 256, y * 7 % 256, 3, 255) for x in range(30) for y in range(4)}
export_cases.append({"fn": "to_pixel_edits", "net": net_out(big), "key": "n", "out": editlog.to_pixel_edits(big, "n")})

# -- ops sessions ----------------------------------------------------------------------------------------------
COLOURS = [(0, 0, 0, 255), (0x16, 0x1d, 0x36, 255), (0xde, 0x99, 0x77, 255), CLEAR, (1, 2, 3, 128), (9, 9, 9, 0)]


def random_image(r, w, h):
    img = Image(w, h)
    for i in range(w * h):  # hidden colours under alpha 0 included: undo must bring them back byte for byte
        c = r.choice(COLOURS[:3] + [(r.randrange(256), r.randrange(256), r.randrange(256), 0), CLEAR])
        img.data[4 * i:4 * i + 4] = bytes(c)
    return img


def random_op(r, w, h):
    pt = lambda: [r.randrange(-1, w + 1), r.randrange(-1, h + 1)]  # noqa: E731 - off-image points too
    inside = lambda: [r.randrange(w), r.randrange(h)]  # noqa: E731
    col = lambda: list(r.choice(COLOURS))  # noqa: E731
    k = r.randrange(17)
    if k == 0:
        return {"op": "select", "a": inside(), "b": inside(), "mode": r.choice(["click", "shift", "toggle"])}
    if k == 1:
        return {"op": "fill_selection", "c": col()}
    if k == 2:
        return {"op": "move_selection", "dir": r.choice(["north", "south", "east", "west"]), "empty": r.random() < 0.3}
    if k == 3:
        return {"op": "stroke", "c": col(), "pts": [pt() for _ in range(r.randrange(1, 5))], "from_last": r.random() < 0.3}
    if k in (4, 5):
        return {"op": "undo"}
    if k == 6:
        return {"op": "redo"}
    if k == 7:
        return {"op": "copy_paste", "at": r.choice([None, pt()])}
    if k == 8:
        return {"op": "shift_selection", "dx": r.randrange(-2, 3), "dy": r.randrange(-2, 3), "keep": r.random() < 0.5}
    if k == 9:
        return {"op": "flip", "h": r.random() < 0.5}
    if k == 10:
        return {"op": "bucket", "p": pt(), "c": col(), "everywhere": r.random() < 0.3}
    if k == 11:
        return {"op": "cut"}
    if k == 12:
        return {"op": "remove_selection"}
    if k == 13:
        return {"op": "select_rect", "a": pt(), "b": pt()}
    if k == 14:
        recs = []
        for _ in range(r.randrange(1, 6)):
            if r.random() < 0.5:
                recs.append({"op": "set", "x": r.randrange(-1, w + 1), "y": r.randrange(-1, h + 1), "rgba": col()})
            else:
                fill = r.choice([None, "empty", col()])
                recs.append({"op": "move", "x": r.randrange(w), "y": r.randrange(h),
                             "dir": r.choice(["north", "south", "east", "west"]), "fill": fill})
        return {"op": "apply_records", "records": recs}
    if k == 15:
        return {"op": "fill_points", "pts": [inside() for _ in range(r.randrange(1, 4))], "c": col()}
    return {"op": "mark_saved"}


def run_op(doc, op):
    w, h = doc.image.width, doc.image.height
    o = op["op"]
    if o == "select":
        a = tuple(op["a"])
        {"click": lambda: doc.selection.click(a), "toggle": lambda: doc.selection.toggle(a),
         "shift": lambda: doc.selection.shift_click(tuple(op["b"]), w, h)}[op["mode"]]()
    elif o == "select_rect":
        from pixelartboard.selection import rect
        doc.selection.replace(rect(tuple(op["a"]), tuple(op["b"]), w, h))
    elif o == "fill_selection":
        doc.fill_selection(tuple(op["c"]))
    elif o == "remove_selection":
        doc.remove_selection()
    elif o == "move_selection":
        doc.move_selection(op["dir"], op["empty"])
    elif o == "stroke":
        doc.begin_stroke(tuple(op["c"]), op["from_last"])
        for p in op["pts"]:
            doc.stroke_to(tuple(p))
        doc.end_stroke()
    elif o == "undo":
        doc.undo()
    elif o == "redo":
        doc.redo()
    elif o == "copy_paste":
        clip = doc.copy_selection()
        if clip:
            doc.paste(clip, tuple(op["at"]) if op["at"] else None)
    elif o == "shift_selection":
        doc.shift_selection(op["dx"], op["dy"], op["keep"])
    elif o == "flip":
        doc.flip(op["h"])
    elif o == "bucket":
        doc.bucket(tuple(op["p"]), tuple(op["c"]), op["everywhere"])
    elif o == "cut":
        doc.cut_selection()
    elif o == "apply_records":
        doc.apply_records([rec_in(r) for r in op["records"]])
    elif o == "fill_points":
        doc.fill_points([tuple(p) for p in op["pts"]], tuple(op["c"]))
    elif o == "mark_saved":
        doc.mark_saved()


def state(doc):
    return {"rgba": bytes(doc.image.data).hex(), "dirty": doc.dirty,
            "selection": sorted(y * doc.image.width + x for x, y in doc.selection.points),
            "anchor": list(doc.selection.anchor) if doc.selection.anchor else None,
            "records": [rec_out(r) for r in doc.records()],
            "net": sorted([y * doc.image.width + x, list(c)] for (x, y), c in doc.net().items()),
            "counts": [[list(c), n] for c, n in doc.colour_counts()],
            "undo": len(doc.undo_stack), "redo": len(doc.redo_stack)}


sessions = []
for seed in range(40):
    r = random.Random(seed)
    w, h = r.randrange(1, 8), r.randrange(1, 7)
    img = random_image(r, w, h)
    doc = Document(img.copy())
    steps = []
    for _ in range(30):
        op = random_op(r, w, h)
        run_op(doc, op)
        steps.append({"op": op, "after": state(doc)})
    sessions.append({"width": w, "height": h, "rgba": bytes(img.data).hex(), "steps": steps})

# -- render (display): compositing over the checkerboard or a solid colour, and selection outlines ---------------
from pixelartboard import render  # noqa: E402

render_cases = []
for seed in range(20):
    r = random.Random(1000 + seed)
    w, h = r.randrange(1, 9), r.randrange(1, 9)
    data = bytes(r.choice([0, 255, r.randrange(256)]) if i % 4 == 3 else r.randrange(256) for i in range(w * h * 4))
    img = Image(w, h, data)
    box = (r.randrange(w), r.randrange(h))
    box = box + (r.randrange(box[0] + 1, w + 1), r.randrange(box[1] + 1, h + 1))
    for bg in (None, (43, 45, 49), (0x17, 0x18, 0x1a)):
        ppm = render.composite_ppm(img, box, bg)
        rgb = ppm[ppm.index(b"255\n") + 4:]
        render_cases.append({"width": w, "height": h, "rgba": data.hex(), "box": list(box), "bg": list(bg) if bg else None,
                             "rgb": rgb.hex()})
outline_cases = []
for seed in range(30):
    r = random.Random(2000 + seed)
    w, h = r.randrange(1, 10), r.randrange(1, 10)
    pts = {(r.randrange(w), r.randrange(h)) for _ in range(r.randrange(1, w * h + 1))}
    outline_cases.append({"width": w, "points": sorted(y * w + x for x, y in pts),
                          "segments": sorted(list(s) for s in render.outline(pts))})

OUT.mkdir(parents=True, exist_ok=True)
for name, data in [("png", png_cases), ("editlog", {"parse": log_cases, "dir_key": dir_cases, "export": export_cases}),
                   ("ops", sessions), ("render", {"composite": render_cases, "outline": outline_cases})]:
    (OUT / f"{name}.json").write_text(json.dumps(data, ensure_ascii=True, separators=(",", ":")) + "\n")
print(f"png {len(png_cases)}, parse {len(log_cases)}, dir_key {len(dir_cases)}, export {len(export_cases)}, "
      f"sessions {len(sessions)} x 30 steps")
