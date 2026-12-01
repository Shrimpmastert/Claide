"""Slice the multiplier sheet, recolour each number to its coin's metal, stamp onto the coin."""
import sys
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps

sheet_p, silver_p, gold_p, bronze_p, out = sys.argv[1:6]
sheet = Image.open(sheet_p).convert("RGBA")
A = sheet.getchannel("A").point(lambda v: 255 if v > 40 else 0)

# ---------- 1. slice the sheet into separate numbers ----------
def runs(profile, min_gap):
    """Return [start, end) spans where profile > 0, merging gaps shorter than min_gap."""
    spans, start, gap = [], None, 0
    for i, v in enumerate(profile + [0] * (min_gap + 1)):
        if v:
            if start is None: start = i
            gap = 0; end = i + 1
        elif start is not None:
            gap += 1
            if gap > min_gap: spans.append((start, end)); start = None
    return spans

W, H = sheet.size
rows_prof = [sum(1 for x in range(0, W, 2) if A.getpixel((x, y))) for y in range(H)]
rows = runs([1 if v > 3 else 0 for v in rows_prof], 6)
pieces = []
for y0, y1 in rows:
    band = A.crop((0, y0, W, y1))
    cols_prof = [1 if any(band.getpixel((x, y)) for y in range(0, y1 - y0, 2)) else 0 for x in range(W)]
    for x0, x1 in runs(cols_prof, 25):       # letters within a number are closer than 25px
        if x1 - x0 < 40: continue
        piece = sheet.crop((x0, y0, x1, y1))
        piece = piece.crop(piece.getchannel("A").point(lambda v: 255 if v > 20 else 0).getbbox())
        pieces.append(piece)
labels = ["1x", "5x", "10x", "20x", "25x", "50x", "100x", "250x", "500x", "1000x", "10000x"]
assert len(pieces) == len(labels), f"found {len(pieces)} pieces"

# ---------- 2. coins ----------
def cut_white(im):
    """Bronze coin has a white background: flood-fill it out from the corners."""
    im = im.convert("RGB")
    mask = Image.new("L", im.size, 255)
    w, h = im.size
    tmp = im.copy()
    for c in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]:
        ImageDraw.floodfill(tmp, c, (255, 0, 255), thresh=40)
    r, g, b = tmp.split()
    bg = ImageChops.multiply(ImageChops.multiply(r.point(lambda v: 255 if v == 255 else 0),
                                                b.point(lambda v: 255 if v == 255 else 0)),
                             g.point(lambda v: 255 if v == 0 else 0))
    alpha = ImageOps.invert(bg).filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(1.2))
    im = im.convert("RGBA"); im.putalpha(alpha)
    return im

coins = {"silver": Image.open(silver_p).convert("RGBA"),
         "gold": Image.open(gold_p).convert("RGBA"),
         "bronze": cut_white(Image.open(bronze_p))}

# ---------- 3. gradient-map filter built from each coin's own face ----------
def metal_lut(coin):
    """Luminance -> RGB ramp in the coin's own metal, with gold-text-like contrast:
    dark tinted outline, the coin's mid tone, and a bright near-white highlight."""
    w, h = coin.size
    px = [coin.getpixel((x, y)) for y in range(int(h * .12), int(h * .88), 6) for x in range(int(w * .12), int(w * .88), 6)]
    px = [p[:3] for p in px if p[3] > 250]
    px.sort(key=lambda p: .299 * p[0] + .587 * p[1] + .114 * p[2])
    n = len(px)
    pick = lambda q: px[int(q * (n - 1))]
    mid, hi = pick(0.55), pick(0.98)
    dark = tuple(int(c * 0.22) for c in pick(0.05))            # outline: same hue, nearly black
    light = tuple(int(c + (255 - c) * 0.45) for c in hi)        # highlight: lifted toward white
    stops = [(0, dark), (70, tuple(int(c * 0.45) for c in mid)), (150, mid), (215, hi), (255, light)]
    lut = []
    for i in range(256):
        for (i0, c0), (i1, c1) in zip(stops, stops[1:]):
            if i0 <= i <= i1:
                k = (i - i0) / (i1 - i0)
                lut.append(tuple(int(c0[j] + (c1[j] - c0[j]) * k) for j in range(3)))
                break
    return lut

def recolour(piece, lut):
    lum = ImageOps.autocontrast(piece.convert("L"), cutoff=1)
    rgb = Image.merge("RGB", [lum.point([lut[i][c] for i in range(256)]) for c in range(3)])
    out = rgb.convert("RGBA"); out.putalpha(piece.getchannel("A"))
    return out

luts = {k: metal_lut(v) for k, v in coins.items()}
tier = {"1x": "bronze", "5x": "bronze", "10x": "bronze",
        "20x": "silver", "25x": "silver", "50x": "silver", "100x": "silver",
        "250x": "gold", "500x": "gold", "1000x": "gold", "10000x": "gold"}

# ---------- 4. stamp ----------
def stamp(coin, text):
    c = coin.copy()
    w, h = c.size
    maxw, maxh = int(w * 0.70), int(h * 0.42)
    k = min(maxw / text.width, maxh / text.height)
    t = text.resize((int(text.width * k), int(text.height * k)), Image.LANCZOS)
    x, y = (w - t.width) // 2, (h - t.height) // 2
    shadow = Image.new("RGBA", t.size, (0, 0, 0, 0))
    shadow.putalpha(t.getchannel("A").point(lambda v: int(v * .55)).filter(ImageFilter.GaussianBlur(10)))
    c.alpha_composite(shadow, (x + 8, y + 12))
    c.alpha_composite(t, (x, y))
    return c

results = []
for lab, piece in zip(labels, pieces):
    metal = tier[lab]
    text = piece if metal == "gold" else recolour(piece, luts[metal])   # gold text is already gold
    text.save(f"{out}/text_{lab}_{metal}.png")
    coin = stamp(coins[metal], text)
    coin.save(f"{out}/coin_{lab}.png")
    results.append(coin)

t = 260
sheet_out = Image.new("RGB", (t * 6 + 40, t * 2 + 40), (23, 17, 12))
for i, im in enumerate(results):
    small = im.resize((t - 12, t - 12), Image.LANCZOS)
    sheet_out.paste(small, (20 + (i % 6) * t, 20 + (i // 6) * t), small)
sheet_out.save(f"{out}/preview.png")
print("ok", [p.size for p in pieces])
