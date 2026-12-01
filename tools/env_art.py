"""Build the Goblin Tunnels environment art (sky, surface props, cells, break stages, fx,
logo) from the source sheets in art/environment/src/. Uses tools/sprite_tools.py.

    python3 -I tools/env_art.py            # rebuild everything into web/assets/ + art/
    python3 -I tools/env_art.py --preview  # also write art/environment/_preview_*.png + _mock.png

Source sheets (copies of the original uploads):
    mockup_reference.png  full mine mock-up (sky source)
    sheet_breaks.png      grass pieces, bushes, rocks, sky panel, plain tiles, 5 break stages, fx
    sheet_tiles.png       grass strip, plants, 7x6 tile grid, debris, sparkles, streaks
    logo_source.png       GOBLIN DIG logo
"""
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sprite_tools as st  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "art", "environment", "src")
MASTER = os.path.join(ROOT, "art", "environment")
WEB = os.path.join(ROOT, "web", "assets")

ZONES = ("topsoil", "stone", "deep")
CELL = 200        # output cell canvas
TILE_W = 188      # covered tile / break stage-1 tile width inside the 200 canvas

# sheet_tiles grid edges (7 cols x 6 rows, 2 rows per zone) and the 6 picks per zone
TILE_XS = [14, 180, 344, 506, 668, 828, 993, 1158]
TILE_YS = [140, 289, 437, 582, 726, 864, 1006]
PICKS = {
    "topsoil": [(0, 0), (0, 3), (0, 5), (1, 0), (1, 2), (1, 6)],
    "stone": [(2, 0), (2, 2), (2, 4), (3, 1), (3, 3), (3, 5)],
    "deep": [(4, 1), (4, 3), (4, 5), (5, 0), (5, 4), (5, 6)],
}
# sheet_breaks: break stage rows and the x boundaries between the 5 stages
BREAK_ROWS = {"topsoil": (170, 354), "stone": (354, 535), "deep": (535, 718)}
BREAK_X = [880, 1050, 1213, 1375, 1546, 1765]

# single sprites: (sheet, box) -- boxes from `sprite_tools.py components`
SPRITES = {
    "surface/bush_1": ("sheet_breaks", (984, 4, 1184, 160)),
    "surface/bush_2": ("sheet_tiles", (896, 8, 1056, 120)),
    "surface/bush_3": ("sheet_tiles", (1072, 8, 1256, 128)),
    "surface/rock_1": ("sheet_breaks", (1492, 60, 1644, 156)),
    "surface/rock_2": ("sheet_breaks", (1656, 92, 1744, 156)),
    "fx/debris_topsoil": ("sheet_tiles", (1180, 144, 1272, 240)),
    "fx/debris_stone": ("sheet_tiles", (1176, 368, 1260, 448)),
    "fx/debris_deep": ("sheet_tiles", (1180, 580, 1272, 656)),
}
FX_GLOW = {  # soft sprites: keep a wide rim so the glow survives
    "fx/dust_1": ("sheet_breaks", (1796, 180, 1912, 268), 64, 6),
    "fx/dust_2": ("sheet_breaks", (1940, 176, 2068, 268), 64, 6),
    "fx/dust_3": ("sheet_breaks", (2084, 208, 2156, 260), 64, 6),
    "fx/sparkle_1": ("sheet_tiles", (1212, 792, 1316, 880), 128, 14),
    "fx/sparkle_2": ("sheet_tiles", (1336, 792, 1408, 864), 128, 14),
    "fx/streak": ("sheet_tiles", (1196, 884, 1380, 972), 128, 14),
}


def load(name):
    return Image.open(os.path.join(SRC, name + ".png")).convert("RGBA")


def save(img, rel, root=WEB):
    path = os.path.join(root, rel + ".png")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path, optimize=True)
    return path


def fit(img, size, max_side=None):
    """Trimmed sprite shrunk (never enlarged) to fit `max_side`."""
    img = st.trim(img)
    if max_side and max(img.size) > max_side:
        img = img.copy()
        img.thumbnail((max_side, max_side), Image.LANCZOS)
    return img


def place(img, scale, canvas=CELL, offset=(0, 0)):
    """Scale `img` and paste its centre at the canvas centre + offset."""
    w, h = max(1, round(img.width * scale)), max(1, round(img.height * scale))
    t = img.resize((w, h), Image.LANCZOS)
    c = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    c.alpha_composite(t, (round((canvas - w) / 2 + offset[0]), round((canvas - h) / 2 + offset[1])))
    return c


# ---------------------------------------------------------------- cells
def build_cells(written):
    sheet = load("sheet_tiles")
    tiles = st.grid(sheet, TILE_XS, TILE_YS)
    for (r, c), t in tiles.items():
        save(t, f"tiles/r{r}c{c}", MASTER)
    for z in ZONES:
        for i, rc in enumerate(PICKS[z], 1):
            t = tiles[rc]
            written.append(save(place(t, TILE_W / t.width), f"cells/{z}_{i}"))


def build_breaks(written):
    sheet = load("sheet_breaks")
    a = np.array(sheet)
    for z in ZONES:
        y0, y1 = BREAK_ROWS[z]
        band = a[y0:y1, BREAK_X[0]:BREAK_X[-1]]
        lab, n = st.label(band[..., 3] >= 128)
        sizes = np.bincount(lab.ravel())
        ys, xs = np.indices(lab.shape)
        stages = [[] for _ in range(5)]
        for i in range(1, n + 1):
            if sizes[i] < 40:            # halo specks
                continue
            cx = xs[lab == i].mean() + BREAK_X[0]
            k = max(j for j in range(5) if cx >= BREAK_X[j])
            stages[k].append(i)
        imgs, boxes = [], []
        for k in range(5):
            m = st.dilate(np.isin(lab, stages[k]), 2)
            rgba = band.copy()
            rgba[..., 3] = np.where(m, rgba[..., 3], 0)
            im = st.clean_edges(Image.fromarray(rgba, "RGBA"))
            bb = im.getchannel("A").point(lambda v: 255 if v > 8 else 0).getbbox()
            imgs.append(im)
            boxes.append(bb)
            save(im.crop(bb), f"breaks/{z}_{k + 1}", MASTER)
        # anchor: every frame is centred on its own x, but all share stage 1's centre y and
        # stage 1's scale, so the tile stays put; rubble that would overflow is shrunk.
        b1 = boxes[0]
        scale = TILE_W / (b1[2] - b1[0])
        cy = (b1[1] + b1[3]) / 2
        for k in range(5):
            bb = boxes[k]
            cx = (bb[0] + bb[2]) / 2
            half_w = (bb[2] - bb[0]) / 2
            half_h = max(cy - bb[1], bb[3] - cy)
            s = min(scale, (CELL / 2 - 2) / half_w, (CELL / 2 - 2) / half_h)
            crop = imgs[k].crop((round(cx - half_w), round(cy - half_h), round(cx + half_w), round(cy + half_h)))
            written.append(save(place(crop, s), f"cells/break_{z}_{k + 1}"))
            if s < scale - 1e-6:
                print(f"  break_{z}_{k + 1}: rubble shrunk to {s / scale:.0%} of tile scale to fit")


# ---------------------------------------------------------------- sprites + fx
def build_sprites(written):
    sheets = {n: load(n) for n in ("sheet_breaks", "sheet_tiles")}
    for rel, (sh, box) in SPRITES.items():
        im = st.clean_edges(st.blob(sheets[sh], box, soft=1), floor=64, erode=0)
        side = 64 if rel.startswith("fx/") else 160
        im = fit(im, None, side if rel.startswith("fx/") else None)
        if im.height > side:
            im = fit(im, None, side)
        save(st.trim(st.blob(sheets[sh], box)), "sprites/" + rel.split("/")[1], MASTER)
        written.append(save(im, rel))
    for rel, (sh, box, solid, soft) in FX_GLOW.items():
        raw = st.blob(sheets[sh], box, solid=solid, soft=soft, pad=soft + 4)
        save(st.trim(raw), "sprites/" + rel.split("/")[1], MASTER)
        im = st.clean_edges(raw, floor=10, erode=0)
        im = st.trim(im, thresh=4)
        if rel.startswith("fx/sparkle"):
            im = place(im, 88 / max(im.size), canvas=96)
        elif rel.startswith("fx/dust"):
            im = fit(im, None, 128)
        written.append(save(im, rel))


# ---------------------------------------------------------------- grass strip
def build_grass(written):
    sheet = load("sheet_tiles")
    strip = st.clean_edges(st.blob(sheet, (12, 8, 420, 132)))
    strip = st.trim(strip)
    a = np.array(strip)
    # middle section without the rounded ends
    mid = a[:, 60:strip.width - 60]
    # soil line: first row below the grass where (almost) no green is left
    rgb = mid[..., :3].astype(int)
    green = (rgb[..., 1] > rgb[..., 0] + 20) & (mid[..., 3] > 128)
    frac = green.mean(1)
    top = int(np.argmax(frac > 0.3))
    soil = top + int(np.argmax(frac[top:] < 0.02)) + 4
    mid = mid[:soil]
    # make it wrap: cross-fade the last `xf` columns into the first ones
    xf = 48
    w = mid.shape[1] - xf
    t = np.linspace(0, 1, xf)[None, :, None]
    body = mid[:, :w].astype(np.float32)
    tail = mid[:, w:].astype(np.float32)
    body[:, :xf] = tail * (1 - t) + body[:, :xf] * t
    tile = Image.fromarray(body.clip(0, 255).astype(np.uint8), "RGBA")
    scale = 60 / tile.height
    tw = round(tile.width * scale)
    # 1200 must be a whole number of tiles so the strip itself tiles seamlessly
    n = max(1, round(1200 / tw))
    tile = tile.resize((1200 // n, 60), Image.LANCZOS)
    out = Image.new("RGBA", (1200, 60), (0, 0, 0, 0))
    for i in range(n):
        out.alpha_composite(tile, (i * tile.width, 0))
    written.append(save(out, "surface/grass"))


# ---------------------------------------------------------------- skies
def build_sky(written):
    mock = Image.open(os.path.join(SRC, "mockup_reference.png")).convert("RGB")
    crop = mock.crop((0, 4, 1024, 250))                  # clouds ... grass blade tips over soil
    save(crop.convert("RGBA"), "sky_mockup_crop", MASTER)
    target_w = round(1200 * crop.height / 220)           # width at source scale
    wide = st.seam_widen(crop, target_w - crop.width, rounds=4)
    save(wide.convert("RGBA"), "sky_base_master", MASTER)
    base = wide.resize((1200, 220), Image.LANCZOS)
    written.append(save(base.convert("RGBA"), "backgrounds/sky_base"))
    for name, fn in (("sky_free", night), ("sky_super", sunset)):
        written.append(save(fn(base).convert("RGBA"), "backgrounds/" + name))


def sky_mask(rgb):
    """Soft mask of sky / cloud / distant mountain pixels (blue family) above the grass."""
    f = rgb.astype(np.float32) / 255
    r, g, b = f[..., 0], f[..., 1], f[..., 2]
    blue = np.clip((b - np.maximum(r, g * 0.9)) * 6, 0, 1)
    cloud = np.clip((np.minimum(np.minimum(r, g), b) - 0.62) * 6, 0, 1) * np.clip((b - r - 0.03) * 25, 0, 1)
    m = np.maximum(blue, cloud)
    m[int(rgb.shape[0] * 0.86):] = 0                      # grass band
    return np.array(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1))) / 255


def grade(rgb, stops):
    """Map luminance through colour stops [(lum, (r, g, b)), ...]."""
    L = (rgb.astype(np.float32) / 255) @ np.array([0.3, 0.55, 0.15], np.float32)
    xs = [s[0] for s in stops]
    out = np.stack([np.interp(L, xs, [s[1][c] for s in stops]) for c in range(3)], -1)
    return out


def recolour(img, sky_stops, ground_mul, ground_add, vgrad):
    rgb = np.array(img.convert("RGB"))
    m = sky_mask(rgb)[..., None]
    sky = grade(rgb, sky_stops)
    H = rgb.shape[0]
    v = np.linspace(0, 1, H)[:, None, None]
    k = vgrad[1] * (1 - v)                                # blend toward a tint at the top
    sky = sky * (1 - k) + np.array(vgrad[0], np.float32) * k
    ground = rgb.astype(np.float32) * np.array(ground_mul) + np.array(ground_add)
    out = sky * m + ground * (1 - m)
    return out.clip(0, 255).astype(np.uint8), m[..., 0]


def night(img):
    out, m = recolour(
        img,
        sky_stops=[(0.0, (12, 6, 30)), (0.3, (34, 16, 70)), (0.5, (66, 34, 120)),
                   (0.7, (120, 80, 170)), (0.85, (180, 150, 215)), (1.0, (225, 210, 245))],
        ground_mul=(0.55, 0.5, 0.78), ground_add=(10, 0, 22), vgrad=((90, 60, 160), 0.35))
    im = Image.fromarray(out)
    rng = np.random.default_rng(7)
    d = ImageDraw.Draw(im)
    H, W = out.shape[:2]
    L = out.mean(2)
    for _ in range(320):
        x, y = int(rng.integers(0, W)), int(rng.integers(0, int(H * 0.6)))
        if m[y, x] < 0.95 or L[y, x] > 90:               # only on dark open sky
            continue
        b = int(rng.integers(150, 256))
        if rng.random() < 0.12:                          # a few 4-point twinkles
            d.line([(x - 3, y), (x + 3, y)], fill=(b, b, 255))
            d.line([(x, y - 3), (x, y + 3)], fill=(b, b, 255))
        d.point((x, y), fill=(b, b, 255))
    return im


def sunset(img):
    out, _ = recolour(
        img,
        sky_stops=[(0.0, (90, 30, 20)), (0.3, (200, 80, 40)), (0.5, (240, 140, 50)),
                   (0.7, (255, 190, 90)), (0.85, (255, 225, 150)), (1.0, (255, 245, 210))],
        ground_mul=(1.08, 0.92, 0.62), ground_add=(14, 4, 0), vgrad=((255, 120, 60), 0.25))
    return Image.fromarray(out)


# ---------------------------------------------------------------- logo
def build_logo(written):
    im = st.trim(Image.open(os.path.join(SRC, "logo_source.png")).convert("RGBA"))
    im = st.clean_edges(im, floor=16, erode=0)
    path = os.path.join(ROOT, "art", "logo", "logo_full.png")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.save(path, optimize=True)
    small = im.copy()
    small.thumbnail((960, 960), Image.LANCZOS)
    written.append(save(small, "ui/logo"))


# ---------------------------------------------------------------- previews
def build_mock():
    """sky strip + 5x6 board of 240x200 cells (2x game size), cell art in 208x168."""
    sky = Image.open(os.path.join(WEB, "backgrounds", "sky_base.png")).convert("RGBA")
    board = Image.new("RGBA", (1200, 220 + 6 * 200), (28, 20, 18, 255))
    board.alpha_composite(sky, (0, 0))
    rng = np.random.default_rng(3)
    for row in range(6):
        z = ZONES[row // 2]
        for col in range(5):
            if row == 1 and col == 2:
                name = f"break_{z}_2"
            elif row == 3 and col == 1:
                name = f"break_{z}_4"
            elif row == 5 and col == 3:
                name = f"break_{z}_5"
            else:
                name = f"{z}_{int(rng.integers(1, 7))}"
            t = Image.open(os.path.join(WEB, "cells", name + ".png")).convert("RGBA")
            t.thumbnail((208, 168), Image.LANCZOS)
            x = col * 240 + (240 - t.width) // 2
            y = 220 + row * 200 + (200 - t.height) // 2
            board.alpha_composite(t, (x, y))
    board.convert("RGB").save(os.path.join(MASTER, "_mock.png"))


def main(argv):
    written = []
    build_cells(written)
    build_breaks(written)
    build_sprites(written)
    build_grass(written)
    build_sky(written)
    build_logo(written)
    for p in written:
        im = Image.open(p)
        print(f"{os.path.relpath(p, ROOT)} {im.width}x{im.height}")
    if "--preview" in argv:
        groups = {
            "sky": [p for p in written if "backgrounds/" in p or "grass" in p or "ui/" in p],
            "surface": [p for p in written if "surface/" in p and "grass" not in p],
            "cells": [p for p in written if "cells/" in p and "break" not in p],
            "breaks": [p for p in written if "cells/break" in p],
            "fx": [p for p in written if "/fx/" in p],
        }
        for g, paths in groups.items():
            st.preview(paths, cell=200 if g in ("cells", "breaks") else 300).save(
                os.path.join(MASTER, f"_preview_{g}.png"))
        build_mock()


if __name__ == "__main__":
    main(sys.argv[1:])
