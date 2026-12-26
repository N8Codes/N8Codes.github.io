# Generates the 3D prints page (3d-prints.html) as plain static HTML.
# Edit the content here, then run from the repo root:  python3 -I _tools/prints_page.py .
# Never hand-edit the generated page: the next run overwrites it.
# Not published (Jekyll skips _ folders); not a build step: the output is committed.
#
# Pictures live in images/prints/ as NAME.jpg (tile) and NAME-full.jpg (popup, 1200 px
# at most). The page reads their sizes from the files, so add both before running.
import html
import os
import struct
import sys

REPO = sys.argv[1]
PICS = "images/prints"
MAIL = "n8codesandcreates@gmail.com"
# Bump when 3d-prints.css or prints/copy.js changes, so browsers fetch the new file.
ASSET_V = "20261226a"
E = html.escape
MAT = {"pla": "PLA", "petg": "PETG"}
GENERAL = {
    "pla": "PLA is the stiffest and sharpest in detail. For indoor use: it softens at 55&nbsp;&deg;C and breaks down in sunlight.",
    "petg": "PETG bends before it breaks and holds to 68&nbsp;&deg;C. Fine outdoors. Less crisp on small detail.",
}
SOURCE = "Temperature from the Prusament data sheet. Other brands differ."

# Featured cards: (name, title, alt, what it is, material, why that material).
STATUES_TOP = [
    ("dragon", "European dragon", "a seated dragon on a rock", "Seated dragon on a rock. 155 mm tall.", "pla", "Holds scales and teeth sharp."),
    ("unicorn", "Rearing unicorn", "a rearing unicorn on a grass base", "Unicorn rearing on its hind legs. 161 mm tall.", "pla", "Stiff, so thin legs stay true."),
    ("knight", "Longsword knight", "an armored knight with a longsword", "Armored knight with a longsword. 174 mm tall.", "pla", "Stiff, so the long blade stays straight."),
    ("yule-father", "Yule Father", "a robed winter gift-bringer with a staff and sack", "Robed gift-bringer with staff and sack. 164 mm tall.", "pla", "Keeps fur and beard detail."),
]
# Small tiles: (name, title, alt).
STATUES_MORE = [
    ("shield-knight", "Shield knight", "an armored knight with a shield and a raised sword"),
    ("ares", "Ares", "Ares with a spear and round shield"),
    ("athena", "Athena", "Athena with a spear, shield and owl"),
    ("barbarian-victory", "Barbarian victory", "a barbarian raising an axe over a fallen knight"),
    ("outlaw-archer", "Outlaw archer", "an archer at full draw"),
    ("resting-ronin", "Resting ronin", "a seated ronin in a straw hat resting on his sword"),
    ("cthulhu-bust", "Cthulhu bust", "a winged, tentacled bust"),
    ("ossuary-keep", "Ossuary keep", "a gothic keep on a mound of bones"),
    ("lich", "Lich", "a crowned lich with a staff and book"),
    ("vampire-lord", "Vampire lord", "a vampire lord in a long coat"),
    ("skeleton-warrior", "Skeleton warrior", "a skeleton warrior"),
    ("skeleton-archer", "Skeleton archer", "a skeleton archer"),
    ("skeleton-mage", "Skeleton mage", "a skeleton mage"),
    ("krampus", "Krampus", "a crouching Krampus"),
]
TOOLS = [
    ("clamp", "Screw clamp", "a small C-clamp with a printed screw", "C-clamp that opens to 80 mm. Four printed parts, no metal or glue.", "petg", "Gives under load where PLA cracks."),
    ("mallet", "Mallet", "a joiner's mallet with a wedged handle", "Joiner's mallet. The handle wedges into the head, no glue or screws.", "petg", "Takes a blow without breaking."),
    ("protractor", "Protractor", "a half-circle protractor marked 0 to 180 degrees", "Half circle, 0 to 180 degrees, a tick every degree. 100 mm wide.", "pla", "Stays flat and prints the sharpest markings."),
    ("rulers", "Rulers", "a 9 inch ruler and a 4 inch ruler, each marked in inches and centimeters", "9 inch and 4 inch, marked in inches and centimeters.", "pla", "Stays flat and prints the sharpest markings."),
]
CASES = [
    ("slide-button-box", "Slide button box", "a button box with its lid open flat and the top tray slid back", "Display case for 36 buttons in two layers. The lid opens flat and the top tray slides back.", "pla", "Screw hinges and a sliding tray, so little has to flex."),
    ("button-case", "Button case", "an open hinged case with rows of button pockets", "Folding display case for 36 buttons.", "petg", "The hinge arms and latch flex on every use."),
]
LURES = [
    ("lure", "Jerkbait", "a jerkbait lure body with a diving lip and three hook eyes", "Sinking lure body with a diving lip, printed hook eyes and a pocket for weight.", "petg", "Tough and fine in sun. Printed solid so no water gets in."),
]
STORAGE = [
    ("wall-board", "Wall board", "a wall board of joined tiles with hooks and drawers", "Tool board that grows tile by tile, with hooks, rails and a pull-out box.", "petg", "Hooks and locks flex without snapping."),
    ("vault-case", "Vault case", "a closed rugged case with a front latch", "Rugged lockable case. Four printed parts and M3 screws, no glue.", "petg", "Survives drops, and the latch bends instead of breaking."),
    ("phone-stand", "Torii phone stand", "a phone stand shaped like a red torii gate on stone steps", "Japanese Torii gate that holds a phone, with a passage for the charging cable.", "pla", "Crisp detail for a desk. Keep it out of a hot car."),
]
# Shown first, in this order: plain and filigree side by side for three leaves.
BUTTONS_TOP = [
    ("maple-leaf", "Maple leaf"), ("filigree-maple-leaf", "Filigree maple leaf"),
    ("leaf", "Leaf"), ("filigree-leaf", "Filigree leaf"),
    ("wavy-leaf", "Wavy leaf"), ("filigree-wavy-leaf", "Filigree wavy leaf"),
    ("oak-leaf", "Oak leaf"), ("aspen-leaf", "Aspen leaf"),
    ("walnut-leaf", "Walnut leaf"), ("dogwood-leaf", "Dogwood leaf"),
]
BUTTONS_MORE = [
    ("bunny", "Bunny"), ("christmas-tree", "Christmas tree"), ("clover", "Clover"),
    ("filigree-bunny", "Filigree bunny"), ("filigree-christmas-tree", "Filigree Christmas tree"),
    ("filigree-clover", "Filigree clover"), ("filigree-gear", "Filigree gear"),
    ("filigree-heart", "Filigree heart"), ("filigree-jack-o-lantern", "Filigree jack-o'-lantern"),
    ("filigree-medallion", "Filigree medallion"), ("filigree-rose", "Filigree rose"),
    ("filigree-s-curve-leaf", "Filigree S-curve leaf"), ("filigree-shield", "Filigree shield"),
    ("filigree-snowflake", "Filigree snowflake"), ("filigree-snowman", "Filigree snowman"),
    ("fir-sprig", "Fir sprig"), ("gear", "Gear"), ("heart", "Heart"),
    ("jack-o-lantern", "Jack-o'-lantern"), ("rose", "Rose"), ("s-curve-leaf", "S-curve leaf"),
    ("shield", "Shield"), ("snowman", "Snowman"),
]
# Titles that keep their capital inside a sentence.
PROPER = {"European dragon", "Yule Father", "Torii phone stand"}


def jpeg_size(path):
    """(width, height) from a JPEG's frame header."""
    with open(path, "rb") as fh:
        data = fh.read()
    if data[:2] != b"\xff\xd8":
        raise ValueError(f"not a JPEG: {path}")
    i = 2
    while i + 9 < len(data):
        if data[i] != 0xFF:
            raise ValueError(f"bad JPEG marker in {path}")
        marker = data[i + 1]
        if marker == 0xFF:
            i += 1
            continue
        length = struct.unpack(">H", data[i + 2:i + 4])[0]
        if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
            height, width = struct.unpack(">HH", data[i + 5:i + 9])
            return width, height
        i += 2 + length
    raise ValueError(f"no size found in {path}")


def figure(name, title, alt, body="", lazy=True):
    tw, th = jpeg_size(os.path.join(REPO, PICS, name + ".jpg"))
    fw, fh = jpeg_size(os.path.join(REPO, PICS, name + "-full.jpg"))
    lz = ' loading="lazy"' if lazy else ""
    return f'''                    <figure class="print">
                        <button class="zoom" type="button" popovertarget="v-{name}" aria-label="View {E(title)} full size"><img src="{PICS}/{name}.jpg" alt="Render of {E(alt)}" width="{tw}" height="{th}"{lz}></button>
                        <figcaption><h3>{E(title)}</h3>{body}</figcaption>
                        <div class="viewer" id="v-{name}" popover><button type="button" popovertarget="v-{name}" popovertargetaction="hide" aria-label="Close"><img src="{PICS}/{name}-full.jpg" alt="Render of {E(alt)}, full size" width="{fw}" height="{fh}" loading="lazy"></button></div>
                    </figure>
'''


def info(key, label):
    return f'<button class="info" type="button" popovertarget="info-{key}" aria-label="About {label}">i</button>'


TIPS = []


def card(name, title, alt, what, mat, why, lazy=True):
    shown = title if title in PROPER else title[0].lower() + title[1:]
    TIPS.append(f'''    <div class="tip" id="m-{name}" popover>
        <h3>{MAT[mat]} for the {E(shown)}</h3>
        <p>{E(why)}</p>
        <p>{GENERAL[mat]}</p>
        <p>{SOURCE}</p>
    </div>
''')
    badge = f'<button class="info" type="button" popovertarget="m-{name}" aria-label="Why {MAT[mat]} for the {E(shown)}">i</button>'
    body = f'<p class="what">{E(what)}</p><p class="suggest"><span class="mat">{MAT[mat]}</span>{badge}</p>'
    return figure(name, title, alt, body, lazy)


def button(slug, title):
    return figure("button-" + slug, title, f"the {title[0].lower() + title[1:] if not title.startswith('S-') else title} sewing button")


def build():
    n_statues = len(STATUES_TOP) + len(STATUES_MORE)
    n_buttons = len(BUTTONS_TOP) + len(BUTTONS_MORE)
    statues_top = "".join(card(*x, lazy=False) for x in STATUES_TOP)
    statues_more = "".join(figure(*x) for x in STATUES_MORE)
    tools = "".join(card(*x) for x in TOOLS)
    buttons_top = "".join(button(*x) for x in BUTTONS_TOP)
    buttons_more = "".join(button(*x) for x in BUTTONS_MORE)
    cases = "".join(card(*x) for x in CASES)
    lures = "".join(card(*x) for x in LURES)
    storage = "".join(card(*x) for x in STORAGE)
    title = "3D prints: custom statues, tools, buttons, lures and storage | N8Codes"
    desc = "Custom designed 3D prints by N8Codes: statues, tools, sewing buttons, fishing lures and storage, each with a suggested material."
    return f'''<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{title}</title>
    <meta name="description" content="{desc}">
    <link rel="icon" type="image/png" href="icon.png">
    <link rel="apple-touch-icon" href="icon.png">
    <meta name="theme-color" content="#15803d">
    <link rel="canonical" href="https://n8codes.github.io/3d-prints.html">
    <meta property="og:type" content="website">
    <meta property="og:site_name" content="N8Codes">
    <meta property="og:title" content="{title}">
    <meta property="og:description" content="{desc}">
    <meta property="og:url" content="https://n8codes.github.io/3d-prints.html">
    <meta property="og:image" content="https://n8codes.github.io/{PICS}/dragon-full.jpg">
    <link rel="stylesheet" href="styles.css">
    <link rel="stylesheet" href="3d-prints.css?v={ASSET_V}">
    <script src="prints/copy.js?v={ASSET_V}" defer></script>
</head>
<body>
    <header class="container">
        <nav class="nav">
            <a class="brand" href="index.html">N8Codes</a>
            <div class="links">
                <a href="#statues">Statues</a>
                <a href="#tools">Tools</a>
                <a href="#buttons">Sewing buttons</a>
                <a href="#lures">Fishing lures</a>
                <a href="#storage">Storage</a>
            </div>
        </nav>
    </header>

    <main>
        <div class="container">
            <section class="hero">
                <h1>3D prints</h1>
                <p class="tagline">Custom designed statues, tools, sewing buttons, fishing lures and storage.</p>
                <div class="downloads">
                    <a class="btn" href="mailto:{MAIL}">Email a request</a>
                    <span class="email-chip">
                        <span class="email" id="email-text">{MAIL}</span>
                        <button class="copy" id="copy-email" type="button" data-email="{MAIL}" aria-label="Copy email address" title="Copy email address" hidden>
                            <svg class="i-copy" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>
                            <svg class="i-done" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>
                        </button>
                        <span class="copy-status" id="copy-status" role="status"></span>
                    </span>
                </div>
                <p class="note-line">For requests, questions and pricing.</p>
                <p class="note-line">Pictures are renders of the print files. Select one to see it full size.</p>
            </section>
        </div>

        <section class="alt print-section" id="statues">
            <div class="container">
                <h2>Statues</h2>
                <p class="section-intro">{n_statues} display pieces, all suggested in PLA{info("pla", "PLA")}. Shapes start in the Meshy AI generator, then are made printable by hand.</p>
                <div class="prints tall">
{statues_top}                </div>
                <details class="more">
                    <summary>{len(STATUES_MORE)} more statues</summary>
                    <div class="prints small tall">
{statues_more}                    </div>
                </details>
            </div>
        </section>

        <section class="print-section" id="tools">
            <div class="container">
                <h2>Tools</h2>
                <p class="section-intro">Light-duty hand tools for the workbench.</p>
                <div class="prints">
{tools}                </div>
            </div>
        </section>

        <section class="alt print-section" id="buttons">
            <div class="container">
                <h2>Sewing buttons</h2>
                <p class="section-intro">{n_buttons} designs, plain and filigree, in PLA or PETG{info("buttons", "button materials")}.</p>
                <div class="prints small">
{buttons_top}                </div>
                <details class="more">
                    <summary>{len(BUTTONS_MORE)} more buttons</summary>
                    <div class="prints small">
{buttons_more}                    </div>
                </details>
                <div class="prints cases">
{cases}                </div>
            </div>
        </section>

        <section class="print-section" id="lures">
            <div class="container">
                <h2>Fishing lures</h2>
                <p class="section-intro">Lure bodies with printed hook eyes.</p>
                <div class="prints">
{lures}                </div>
            </div>
        </section>

        <section class="alt print-section" id="storage">
            <div class="container">
                <h2>Storage</h2>
                <p class="section-intro">Cases, wall storage and stands.</p>
                <div class="prints">
{storage}                </div>
            </div>
        </section>
    </main>

{"".join(TIPS)}    <div class="tip" id="info-pla" popover>
        <h3>PLA</h3>
        <p>{GENERAL["pla"]}</p>
        <p>{SOURCE}</p>
    </div>
    <div class="tip" id="info-buttons" popover>
        <h3>PLA or PETG</h3>
        <p><strong>PLA:</strong> sharpest detail, best for filigree. For clothes washed cool and air dried.</p>
        <p><strong>PETG:</strong> for a warm wash or a dryer. Holds to 68&nbsp;&deg;C and bends instead of snapping.</p>
        <p>{SOURCE}</p>
    </div>

    <footer>
        <div class="container">
            <span>&copy; 2026 N. W. Heard. All rights reserved.</span>
            <a href="index.html">Home</a>
            <a href="privacy.html">Privacy Policy</a>
        </div>
    </footer>
</body>
</html>
'''


def main():
    page = build()
    with open(os.path.join(REPO, "3d-prints.html"), "w", encoding="utf-8") as fh:
        fh.write(page)
    print(f"3d-prints.html: {page.count('<figure')} pictures")


if __name__ == "__main__":
    main()
