"""The PixelArtBoard home-card icon: the 36x36 PixelLab mage (pab_icon_mage.png) standing in a 36x36 PixelLab stone
room (pab_icon_room.png), both beside this script, with a soft shadow at his feet. Scaled 4x (whole pixels) to
144x144 and shown at 72 CSS px on the card. Both images are the owner's picks of 2026-11-30, rolled with
create_image_pro_flash at 36x36:

- the mage, transparent background, seed 1 of 4: "Pixel art icon of a friendly old wizard painting, upper body,
  three-quarter view facing right. Big wide-brimmed pointed blue wizard hat with a gold band, blue robe, long grey
  and white beard. One hand holds a paintbrush with bright paint on its tip, the other holds an open spellbook whose
  pages are a painting with colourful strokes. No staff, no wand. Centred, filling the frame, clean dark outline,
  readable at small size."
- the room, with background, seed 1 of 3, style image = the mage (outline and shading only): "Pixel art background,
  an empty stone dungeon room seen from the front. The back wall is grey stone bricks, all the same size, in even
  rows from the top down to the floor, with patches of green moss on some stones. A grey flagstone floor fills the
  bottom third, seen slightly from above, mossy between the stones. Soft light from the top left, darker at the
  edges. No characters, no furniture, no doors, nothing in the middle."

    python3 -I _tools/art/pab_icon.py images/pixelartboard.png
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import png  # noqa: E402  (the standard-library reader/writer next to this script)

SCALE = 4
CANVAS = (0x17, 0x18, 0x1a)  # the editor's canvas, behind any see-through pixel of the room


def main(out):
    w, h, mage = png.read(os.path.join(HERE, "pab_icon_mage.png"))
    rw, rh, room = png.read(os.path.join(HERE, "pab_icon_room.png"))
    assert (w, h) == (rw, rh) == (36, 36), (w, h, rw, rh)

    def blend(top, back):
        a = top[3]
        return tuple((c * a + b * (255 - a)) // 255 for c, b in zip(top[:3], back))

    bg = [[blend(room[y][x], CANVAS) for x in range(w)] for y in range(h)]
    for y in range(32, 36):  # the shadow he casts on the floor: a soft oval round his feet (rows 31 to 33)
        for x in range(w):
            e = ((x - 16) / 9.5) ** 2 + ((y - 33.5) / 1.8) ** 2
            if e < 1:
                bg[y][x] = tuple(int(c * (0.45 + 0.4 * e)) for c in bg[y][x])
    art = [[blend(mage[y][x], bg[y][x]) + (255,) for x in range(w)] for y in range(h)]
    size = w * SCALE
    big = [[art[y // SCALE][x // SCALE] for x in range(size)] for y in range(size)]
    png.write(out, size, size, big)
    print("icon", size, "x", size, "->", out)


if __name__ == "__main__":
    main(sys.argv[1])
