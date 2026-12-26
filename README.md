# N8Codes site (`N8Codes.github.io`)

The N8Codes website: games, apps and tabletop tools, each with its own
privacy policy. Served by GitHub Pages at `https://n8codes.github.io/`.

Everything listed follows the same rules: no ads, no tracking, no accounts.

## What is here

| Title | Pages |
|-------|-------|
| NutCracker (Android match-3) | `nutcracker.html`, `privacy-nutcracker.html`, `terms-nutcracker.html` |
| Wreckage of the Namtar (Android, in development) | `namtar.html`, `privacy-namtar.html`, `terms-namtar.html` |
| BitBoard (Android tabletop grid and board games) | `bitboard.html`, `privacy-bitboard.html` |
| DragonWatch (macOS) | links to its GitHub repo; `privacy-dragonwatch.html` |
| Noted (notes app) | links to its own site, which also holds its policy |
| PC builder and the Build a PC guide | `pc-builder.html`, `learn-pc*.html`, `privacy-pcbuilder.html` |
| PixelArtBoard (sprite editor, browser port of the desktop app) | `pixelartboard.html`, `privacy-pixelartboard.html` |
| Character sheets | `sheets.html`, `privacy-sheets.html` |
| Dungeon Lore (archive) | `ttrpg.html` |
| 3D prints (custom designed statues, tools, sewing buttons, fishing lures, storage) | `3d-prints.html` |

`index.html` is the home page and `privacy.html` lists every policy.

## Structure

| File / dir | Purpose |
|------------|---------|
| `styles.css`, `icon.png`, `images/` | Shared styles, favicon, per-title art. |
| `privacy-*.md`, `terms-*.md` | Markdown source of each policy or terms page. Keep each pair in sync. |
| `sheets/` | Character sheet code (ES modules, no libraries). |
| `pc/` | PC builder code, styles and pixel art. |
| `pixelartboard/` | PixelArtBoard code (ES modules, no libraries). GPL v3 or later, `pixelartboard/LICENSE.txt`; the rest of the site is not. |
| `_tools/` | Dev scripts, not published. `learn_pages.py` generates the `learn-pc*.html` pages and `pc/builder/content.js`; `prints_page.py` generates `3d-prints.html`; `pab_fixtures.py` writes PixelArtBoard's test fixtures from the desktop app; `art/` draws icons and textures. |
| `3d-prints.css`, `prints/`, `images/prints/` | The 3D prints page: its styles, the copy-email script, and a tile and a full-size picture per piece. |
| `_tests/` | Tests, not published. `_tests/fixtures/` is generated and not committed. |
| `noted.html`, `noted-about.html` | Staged Noted pages, not linked and not indexed. |
| `dungeonlore*`, `home.html`, `home.style.css`, `script.js`, `style.css` | The Dungeon Lore app loaded by `ttrpg.html` (GPL v2, `License.GPL2`; Copyright (C) 2019-2026 N. W. Heard). |
| `404.html` | Shown for any address that does not exist. |

## Rules

- A policy or terms URL never changes once its title ships. Edit the content
  in place.
- A policy states what the code does. Audit the title's manifest,
  dependencies and billing before writing or changing one.
- The main site has no JavaScript and loads nothing from other sites. The
  character sheets, the PC builder, PixelArtBoard and Dungeon Lore are the
  exceptions, and they load nothing third-party either. The 3D prints page
  loads one small script for its copy-email button.

## Develop

```sh
python3 -m http.server 8000          # preview; the sheets, builder and PixelArtBoard need a server
node --test '_tests/*.test.mjs'      # Node 22 or newer
python3 -I _tools/learn_pages.py .   # after editing the guide's content
python3 -I _tools/prints_page.py .  # after editing the 3D prints list or adding pictures
# PixelArtBoard's fixtures, from the desktop app (rerun when it changes; without them those tests skip):
~/Development/PixelArtBoard/.venv/bin/python -I _tools/pab_fixtures.py ~/Development/PixelArtBoard
```

## Deploy

Push to `master`. There is no build: GitHub Pages serves the files as they
are.
