"""The PixelArtBoard home-card icon: a blue mage in a wide-brimmed hat, with a grey and white beard, painting in an
open spellbook with a brush (no staff). 24x24 pixels on the editor's dark canvas, scaled 6x (whole pixels) to 144x144.

    python3 -I _tools/art/pab_icon.py images/pixelartboard.png
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import png  # noqa: E402  (the standard-library writer next to this script)

COLOURS = {
    ".": (0x17, 0x18, 0x1a),  # the editor's canvas
    "K": (0x0c, 0x0e, 0x1c),  # outline
    "L": (0x6a, 0x8c, 0xf0), "H": (0x35, 0x58, 0xc8), "h": (0x22, 0x3a, 0x8e),  # hat: light, mid, shadow
    "Y": (0xe8, 0xc0, 0x4e),  # hat band
    "S": (0xec, 0xbc, 0x94), "s": (0xc4, 0x8c, 0x66), "e": (0x1a, 0x14, 0x14),  # skin, skin shadow, eye
    "W": (0xf2, 0xf3, 0xf5), "G": (0xb4, 0xb8, 0xc0), "g": (0x80, 0x85, 0x90),  # beard: white, grey, dark grey
    "R": (0x3c, 0x60, 0xd2), "r": (0x29, 0x41, 0x9a),  # robe, robe shadow
    "B": (0x7a, 0x3e, 0x2c), "P": (0xf1, 0xe7, 0xcc), "p": (0xc9, 0xba, 0x98),  # book cover, page, page shade
    "1": (0xe2, 0x4b, 0x4b), "2": (0xf4, 0xcb, 0x4c), "3": (0x4c, 0xb0, 0x5c), "4": (0xff, 0x3f, 0xd0),  # paint
    "n": (0x92, 0x5e, 0x36), "m": (0xbd, 0xc2, 0xcb),  # brush handle, ferrule
}
ART = [
    "..............KK........",
    ".............KLHK.......",
    "............KLHHK.......",
    "...........KLHHhK.......",
    "..........KLHHHhK.......",
    ".........KLHHHHhK.......",
    "........KYYYYYYYYK......",
    "....KKKKLHHHHHHHHhKKKK..",
    "..KKLLHHHHHHHHHHHHHhhhKK",
    "...KKhhhhhhhhhhhhhhhKK..",
    "........KsSSSSSsK.......",
    "........KSeSSSeSK.......",
    "........KWWSsSWWK.....4.",
    ".......KWWWWWWWWWK...4mK",
    "......KRGWWWWWWWGRK.KmK.",
    ".KKKKKKRRGWWWWWGRRKKnK..",
    "KBPPPPpPPKGWWWGKRRSnK...",
    "KBP1P2pP3PKGWGKRRSSK....",
    "KBP11PpP2P3KGKRRRRK.....",
    "KBPP4PpPP3PpKRRRRrK.....",
    "KBBBBBBBBBBBKRRRrrK.....",
    ".KKKKKKKKKKKRRRRrrK.....",
    "...........KRRRrrrK.....",
    "...........KKKKKKKK.....",
]
SCALE = 6


def main(out):
    assert len(ART) == 24 and all(len(r) == 24 for r in ART), [len(r) for r in ART]
    size = 24 * SCALE
    rows = [[(*COLOURS[ART[y // SCALE][x // SCALE]], 255) for x in range(size)] for y in range(size)]
    png.write(out, size, size, rows)
    print("icon", size, "x", size, "->", out)


if __name__ == "__main__":
    main(sys.argv[1])
