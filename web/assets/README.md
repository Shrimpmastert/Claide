# Art and sound slots

Drop files here with these exact names. Anything missing falls back to the built-in
placeholder drawing (or silence), so you can add art one piece at a time and
reload to see it. Images are scaled to fit their slot and keep their aspect ratio.
Use PNG (or WebP renamed to the same path) with transparency for anything that
sits on top of the board.

The board is drawn at 600×760 logical pixels and rendered at up to 2× for retina
screens. The sizes below are 2× and give sharp results.

## Images

| File | Size (px) | What it is |
|---|---|---|
| `coins/coin_<N>x.png` | 256×256 | **Filled.** The 11 treasure coins, N = 1, 5, 10, 20, 25, 50, 100, 250, 500, 1000, 10000 (value × bet in the name). Bronze 1–10, silver 20–100, gold 250+. These replace the old coin/ring/gem/crown/hoard symbols. Made with `tools/coin_tiers.py`; masters in `art/coins/` |
| `symbols/mystery.png` | 200×200 | Mystery Ore "?" block. Also shown faintly through covered dirt |
| `symbols/boulder.png` | 200×200 | Boulder (costs 2 dig power) |
| `symbols/rock.png` | 200×200 | Blank: rock |
| `symbols/bones.png` | 200×200 | Blank: bones |
| `symbols/dirt.png` | 200×200 | Blank: dirt |
| `goblins/goblin.png` | 480×480 | **Filled.** Full-body goblin miner swinging a pickaxe to the right, centred on a square transparent canvas (~4% margin). Dig power number is drawn on top of the helmet. Master: `art/goblin/goblin_full.png` |
| `goblins/goblin_left.png` | 480×480 | **Filled.** Mirror image of `goblin.png`, used while the goblin travels left (without it `goblin.png` is flipped) |
| `goblins/goblin_2.png` … `goblin_5.png` | 480×480 | Optional bigger merged goblins (2–5). Without them `goblin.png` is scaled up |
| `surface/map.png` | 200×160 | Mine Map scatter |
| `surface/map_golden.png` | 200×160 | Golden Mine Map. Only shown when it triggers or upgrades the bonus |
| `backgrounds/sky_base.png` | 1200×220 | **Filled.** Opaque strip above the mine, base game: sky, clouds, mountains, bushes and rocks; the bottom ~24px is the grass edge that meets the mine |
| `backgrounds/sky_free.png` | 1200×220 | **Filled.** Same scene as purple dusk/night with stars (free digs) |
| `backgrounds/sky_super.png` | 1200×220 | **Filled.** Same scene as golden sunset (Super Free Digs) |
| `surface/grass.png` | 1200×60 | **Filled.** Horizontally tileable grass strip; bottom edge is the soil line |
| `surface/bush_1.png` … `bush_3.png`, `rock_1.png`, `rock_2.png` | trimmed, ≤160 tall | **Filled.** Surface props (bush_3 is a bush with rocks) |
| `backgrounds/zone_topsoil.png` | 1200×400 | Rock band behind layers 1–2 |
| `backgrounds/zone_stone.png` | 1200×400 | Rock band behind layers 3–4 |
| `backgrounds/zone_deep.png` | 1200×400 | Rock band behind layers 5–6 |
| `cells/<zone>_1.png` … `_6.png` | 200×200 | **Filled.** Covered tile variants per zone (`topsoil`, `stone`, `deep`), tile 188px wide centred on a transparent square, dark outline kept |
| `cells/break_<zone>_1.png` … `_5.png` | 200×200 | **Filled.** Break stages per zone: light cracks, heavy cracks, crumbling, rubble pile, scattered rubble. Same centre and scale as the covered tile (stages 4–5 shrunk up to ~16% so the rubble fits) |
| `fx/dust_1.png` … `dust_3.png` | ~128 wide | **Filled.** Dust puffs |
| `fx/debris_topsoil.png`, `debris_stone.png`, `debris_deep.png` | ~64 | **Filled.** One chunk per zone |
| `fx/sparkle_1.png`, `sparkle_2.png` | 96×96 | **Filled.** Purple glowing star |
| `fx/streak.png` | 200×101 | **Filled.** Purple glowing streak |
| `cells/cell_covered.png` | 200×168 | Cell that hasn't been dug (semi-transparent lets the zone show through) |
| `cells/cell_open.png` | 200×168 | Dug-out cell behind a revealed symbol |
| `ui/logo.png` | 960×675 | **Filled.** "GOBLIN DIG" logo, trimmed, transparent. Master `art/logo/logo_full.png` |
| `ui/favicon.png` | 64×64 | **Filled.** Browser tab icon: goblin head + helmet (512px master `art/goblin/favicon_512.png`) |
| `ui/page_bg.jpg` | 1920×1080 | Optional page background behind the game |

Layout of the board, in logical pixels: the sky strip is 600×110, each layer is a
120×100 cell (5 tunnels × 6 layers), and cell art is drawn 104×84 inside it.

## Sounds (optional, MP3)

`sounds/drop.mp3`, `dig.mp3`, `collect.mp3`, `boulder.mp3`, `merge.mp3`,
`mystery.mp3`, `map.mp3`, `trigger.mp3`, `super.mp3`, `win.mp3`, `bigwin.mp3`,
`music_base.mp3` (loops), `music_free.mp3` (loops).

To rename or add a slot, edit `web/src/assets.js`.

## Masters and tools

Full-size masters live in `art/` (not shipped). `tools/sprite_tools.py` regenerates the
game-sized goblin (`square`, add `--bottom` to stand it on the bottom margin), the favicon
(`crop`), slices parts sheets (`parts`) and builds light/dark/checker preview sheets
(`preview`). `art/goblin/parts/` holds the separated goblin body parts (head, helmet,
hood, eyes, brows, mouths, arms, torso, belt, pants, legs, boots, pickaxe handle and
head) for future rigged animation; they are not used by the game yet. See
`art/goblin/parts/_sheet.png`.

`tools/env_art.py` rebuilds all environment art (sky, surface, cells, break stages, fx,
logo) from the source sheets in `art/environment/src/`; `--preview` also writes
`art/environment/_preview_*.png` and the game-size board mock `art/environment/_mock.png`.
Full-size slices live in `art/environment/tiles/`, `breaks/` and `sprites/`.
`sprite_tools.py components` / `grid` find and slice sprites on new sheets.
