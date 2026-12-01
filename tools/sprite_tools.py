"""Sprite helpers for Goblin Tunnels art (Pillow + numpy only).

    python3 -I tools/sprite_tools.py square IN OUT SIZE [--margin 0.04] [--bottom] [--mirror OUT_LEFT]
        Trim to alpha bbox, pad to a centred square with margin, resize, optional mirrored copy.
        --bottom sits the sprite on the bottom margin instead of centring it vertically.
    python3 -I tools/sprite_tools.py crop IN OUT SIZE x0,y0,x1,y1 [--erase x0,y0,x1,y1 ...]
        Crop a box (in source pixels), pad to square, resize (e.g. favicon from a head).
        --erase boxes (source pixels) are made transparent first (e.g. a pickaxe in the way).
    python3 -I tools/sprite_tools.py parts SHEET OUTDIR [name@x,y ...]
        Slice a parts sheet by alpha connected components, strip the faint glow halo,
        merge small fragments into the nearest big part, drop specks, name each part by
        the nearest name@x,y hint, and write a labelled contact sheet OUTDIR/_sheet.png.
    python3 -I tools/sprite_tools.py preview OUT IMG [IMG ...]
        Show each image on light, dark and checker backgrounds in one sheet.
    python3 -I tools/sprite_tools.py components SHEET OUT_PNG
        Print the bounding box of every sprite on a transparent sheet and save a numbered
        box overlay (find the coordinates to slice with).
    python3 -I tools/sprite_tools.py grid SHEET OUTDIR x0,x1,x2,... y0,y1,y2,...
        Slice a tile grid (column / row edges in sheet pixels): each cell keeps its largest
        alpha component (neighbour bleed and specks dropped), halo cleaned, trimmed.
        Writes OUTDIR/r<row>c<col>.png and a labelled OUTDIR/_sheet.png.
"""
import sys
from collections import deque
import numpy as np
from PIL import Image, ImageDraw, ImageFilter


def decontaminate(im, alpha_min=250):
    """Give semi-transparent edge pixels the colour of their nearest opaque neighbours
    (removes dark/light fringes from colour that was premultiplied against a background)."""
    a = np.array(im.convert("RGBA")).astype(np.float32)
    rgb, A = a[..., :3], a[..., 3]
    solid = (A >= alpha_min).astype(np.float32)
    acc, wsum = rgb * solid[..., None], solid.copy()
    fill_rgb, filled = rgb.copy(), solid > 0
    for _ in range(4):  # grow the opaque colour outward a few px
        pad = np.pad(acc, ((1, 1), (1, 1), (0, 0)))
        padw = np.pad(wsum, 1)
        s = sum(pad[1 + dy:pad.shape[0] - 1 + dy, 1 + dx:pad.shape[1] - 1 + dx]
                for dy in (-1, 0, 1) for dx in (-1, 0, 1))
        w = sum(padw[1 + dy:padw.shape[0] - 1 + dy, 1 + dx:padw.shape[1] - 1 + dx]
                for dy in (-1, 0, 1) for dx in (-1, 0, 1))
        new = (~filled) & (w > 0)
        fill_rgb[new] = s[new] / w[new][:, None]
        filled |= new
        acc, wsum = np.where(filled[..., None], fill_rgb, 0), filled.astype(np.float32)
    edge = (A > 0) & (A < alpha_min) & filled
    rgb[edge] = fill_rgb[edge]
    out = np.dstack([rgb, A]).clip(0, 255).astype(np.uint8)
    return Image.fromarray(out, "RGBA")


def trim(im, thresh=8):
    box = im.getchannel("A").point(lambda v: 255 if v > thresh else 0).getbbox()
    return im.crop(box)


def to_square(im, size, margin=0.04, bottom=False):
    w, h = im.size
    side = round(max(w, h) / (1 - 2 * margin))
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    y = side - h - round(side * margin) if bottom else (side - h) // 2
    canvas.paste(im, ((side - w) // 2, y))
    return canvas.resize((size, size), Image.LANCZOS)


def label(mask):
    """4-connected component labelling of a bool array. Returns (labels, count)."""
    H, W = mask.shape
    lab = np.zeros((H, W), np.int32)
    flat, lf, n = mask.ravel(), lab.ravel(), 0
    for start in np.flatnonzero(flat):
        if lf[start]:
            continue
        n += 1
        lf[start] = n
        q = deque([start])
        while q:
            p = q.popleft()
            y, x = divmod(p, W)
            for nb, ok in ((p - 1, x > 0), (p + 1, x < W - 1), (p - W, y > 0), (p + W, y < H - 1)):
                if ok and flat[nb] and not lf[nb]:
                    lf[nb] = n
                    q.append(nb)
    return lab, n


def dilate(mask, r):
    return np.array(Image.fromarray(mask.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(2 * r + 1))) > 0


def slice_parts(sheet, hints, solid=128, soft=2, min_part=3000, speck=40, pad=4):
    """Return [(name, image, bbox)]. `hints` = [(name, (x, y))] in sheet pixels."""
    a = np.array(sheet.convert("RGBA"))
    A = a[..., 3]
    lab, n = label(A >= solid)
    sizes = np.bincount(lab.ravel())
    big = [i for i in range(1, n + 1) if sizes[i] >= min_part]
    ys, xs = np.indices(lab.shape)
    cent = {i: (xs[lab == i].mean(), ys[lab == i].mean()) for i in big}
    # merge fragments into the nearest big part (by nearest pixel distance, cheap via dilation)
    owner = {i: i for i in big}
    big_masks = {i: lab == i for i in big}
    for i in range(1, n + 1):
        if i in owner or sizes[i] < speck:
            continue
        frag = lab == i
        for r in (2, 4, 8, 16, 32, 64):
            grown = dilate(frag, r)
            hit = [j for j in big if (grown & big_masks[j]).any()]
            if hit:
                owner[i] = max(hit, key=lambda j: (grown & big_masks[j]).sum())
                break
    out = []
    used = set()
    for i in big:
        m = np.isin(lab, [k for k, v in owner.items() if v == i])
        keep = dilate(m, soft)                      # 1-2 px soft edge around the outline
        alpha = np.where(keep, A, 0).astype(np.uint8)
        alpha[alpha < 24] = 0                       # faint glow
        rgba = a.copy()
        rgba[..., 3] = alpha
        y0, y1 = np.flatnonzero(alpha.any(1))[[0, -1]]
        x0, x1 = np.flatnonzero(alpha.any(0))[[0, -1]]
        box = (max(0, x0 - pad), max(0, y0 - pad), min(a.shape[1], x1 + 1 + pad), min(a.shape[0], y1 + 1 + pad))
        img = Image.fromarray(rgba, "RGBA").crop(box)
        cx, cy = cent[i]
        name = f"part_{len(out):02d}"
        if hints:
            cand = [(np.hypot(cx - hx, cy - hy), nm) for nm, (hx, hy) in hints if nm not in used]
            if cand:
                d, nm = min(cand)
                if box[0] <= next(h for k, h in hints if k == nm)[0] <= box[2] and \
                   box[1] <= next(h for k, h in hints if k == nm)[1] <= box[3]:
                    name = nm
                    used.add(nm)
        out.append((name, img, box))
    return out


def components(im, solid=128, scale=4, min_px=20):
    """Bounding boxes (x0, y0, x1, y1, area) of the alpha blobs on a sheet. Labels a
    `scale`-times downsampled mask so it stays fast on big sheets; boxes are approximate
    to `scale` px (pad a little when cropping)."""
    A = np.array(im.convert("RGBA"))[..., 3]
    H, W = A.shape[0] // scale * scale, A.shape[1] // scale * scale
    small = A[:H, :W].reshape(H // scale, scale, W // scale, scale).max((1, 3)) >= solid
    lab, n = label(small)
    out = []
    for i in range(1, n + 1):
        ys, xs = np.nonzero(lab == i)
        if len(ys) >= min_px:
            out.append((xs.min() * scale, ys.min() * scale, (xs.max() + 1) * scale,
                        (ys.max() + 1) * scale, len(ys) * scale * scale))
    return sorted(out, key=lambda b: (b[1] // 64, b[0]))


def clean_edges(im, floor=24, erode=1):
    """Strip background-removal halos: drop faint alpha, shave `erode` px off the alpha
    edge, then decontaminate the remaining edge colour."""
    a = np.array(im.convert("RGBA"))
    A = a[..., 3].copy()
    A[A < floor] = 0
    if erode:
        A = np.minimum(A, np.array(Image.fromarray(A).filter(ImageFilter.MinFilter(2 * erode + 1))))
    a[..., 3] = A
    return decontaminate(Image.fromarray(a, "RGBA"))


def blob(im, box, solid=128, soft=2, pad=6, keep="largest", min_px=40):
    """Cut one sprite out of a sheet: crop `box` (+pad) and keep only alpha components
    that belong to it (the largest, or all >= min_px with keep="all"), plus a `soft` px
    rim for anti-aliasing / glow. Neighbouring sprites inside the box are dropped."""
    x0, y0, x1, y1 = box[:4]
    W, H = im.size
    c = im.convert("RGBA").crop((max(0, x0 - pad), max(0, y0 - pad), min(W, x1 + pad), min(H, y1 + pad)))
    a = np.array(c)
    lab, n = label(a[..., 3] >= solid)
    if n == 0:
        return c
    sizes = np.bincount(lab.ravel())
    sizes[0] = 0
    ids = [int(sizes.argmax())] if keep == "largest" else [i for i in range(1, n + 1) if sizes[i] >= min_px]
    m = dilate(np.isin(lab, ids), soft) if soft else np.isin(lab, ids)
    a[..., 3] = np.where(m, a[..., 3], 0)
    return Image.fromarray(a, "RGBA")


def grid(im, xs, ys, **kw):
    """Slice a tile grid; xs / ys are the column / row edges. Returns {(row, col): image}."""
    out = {}
    for r in range(len(ys) - 1):
        for c in range(len(xs) - 1):
            t = blob(im, (xs[c], ys[r], xs[c + 1], ys[r + 1]), pad=0, **kw)
            out[(r, c)] = trim(clean_edges(t))
    return out


def seam_widen(img, extra, rounds=3, protect=None):
    """Make an opaque image `extra` px wider by seam insertion (stretches flat areas like
    sky and leaves busy detail alone). `protect` = optional bool mask of no-go pixels."""
    a = np.array(img.convert("RGB")).astype(np.float32)
    P = None if protect is None else protect.astype(np.float32) * 1e6
    for r in range(rounds):
        k = extra // rounds + (1 if r < extra % rounds else 0)
        H, W, _ = a.shape
        cur, idx = a.copy(), np.tile(np.arange(W), (H, 1))
        pc = None if P is None else P.copy()
        seams = []
        for _ in range(k):
            g = cur.mean(2)
            e = np.abs(np.diff(g, axis=1, append=g[:, -1:])) + np.abs(np.diff(g, axis=0, append=g[-1:]))
            e = e + np.abs(np.diff(g, axis=1, prepend=g[:, :1]))
            if pc is not None:
                e = e + pc
            h, w = e.shape
            M, back = e.copy(), np.zeros((h, w), np.int8)
            for y in range(1, h):
                prev = M[y - 1]
                l = np.concatenate(([np.inf], prev[:-1]))
                rr = np.concatenate((prev[1:], [np.inf]))
                st = np.vstack([l, prev, rr])
                ch = st.argmin(0)
                M[y] += st[ch, np.arange(w)]
                back[y] = ch - 1
            seam = np.empty(h, np.int64)
            seam[-1] = int(M[-1].argmin())
            for y in range(h - 1, 0, -1):
                seam[y - 1] = seam[y] + back[y, seam[y]]
            rows = np.arange(h)
            seams.append(idx[rows, seam])
            keep = np.ones((h, w), bool)
            keep[rows, seam] = False
            cur = cur[keep].reshape(h, w - 1, 3)
            idx = idx[keep].reshape(h, w - 1)
            if pc is not None:
                pc = pc[keep].reshape(h, w - 1)
        S = np.sort(np.array(seams).T, axis=1)            # (H, k) original columns per row
        new = np.empty((H, W + k, 3), np.float32)
        newP = None if P is None else np.empty((H, W + k), np.float32)
        for y in range(H):
            cols = S[y]
            nxt = np.minimum(cols + 1, W - 1)
            new[y] = np.insert(a[y], cols + 1, (a[y, cols] + a[y, nxt]) / 2, axis=0)
            if P is not None:
                newP[y] = np.insert(P[y], cols + 1, P[y, cols])
        a, P = new, newP
    return Image.fromarray(a.clip(0, 255).astype(np.uint8), "RGB")


def checker(size, s=16):
    im = Image.new("RGBA", size, (200, 200, 200, 255))
    d = ImageDraw.Draw(im)
    for y in range(0, size[1], s):
        for x in range((y // s % 2) * s, size[0], 2 * s):
            d.rectangle([x, y, x + s - 1, y + s - 1], fill=(150, 150, 150, 255))
    return im


def contact_sheet(items, cell=220, cols=6, bg=(60, 60, 70, 255)):
    rows = (len(items) + cols - 1) // cols
    sheet = Image.new("RGBA", (cols * cell, rows * (cell + 20)), bg)
    d = ImageDraw.Draw(sheet)
    for k, (name, img) in enumerate(items):
        x, y = k % cols * cell, k // cols * (cell + 20)
        t = img.copy()
        t.thumbnail((cell - 10, cell - 10), Image.LANCZOS)
        sheet.alpha_composite(t, (x + (cell - t.width) // 2, y + (cell - t.height) // 2))
        d.text((x + 6, y + cell + 3), f"{name} {img.width}x{img.height}", fill=(255, 255, 255, 255))
    return sheet


def preview(paths, cell=300):
    bgs = [(245, 245, 240, 255), (25, 20, 30, 255), None]
    sheet = Image.new("RGBA", (cell * 3, (cell + 20) * len(paths)), (90, 90, 90, 255))
    d = ImageDraw.Draw(sheet)
    for r, p in enumerate(paths):
        img = Image.open(p).convert("RGBA")
        for c, bg in enumerate(bgs):
            tile = checker((cell, cell)) if bg is None else Image.new("RGBA", (cell, cell), bg)
            t = img.copy()
            if max(t.size) < cell // 2:
                t = t.resize((t.width * 4, t.height * 4), Image.NEAREST)  # show tiny icons enlarged
            t.thumbnail((cell, cell), Image.LANCZOS)
            tile.alpha_composite(t, ((cell - t.width) // 2, (cell - t.height) // 2))
            sheet.paste(tile, (c * cell, r * (cell + 20)))
        d.text((4, r * (cell + 20) + cell + 3), f"{p} {img.width}x{img.height}", fill=(255, 255, 255, 255))
    return sheet


def main(argv):
    cmd = argv[0]
    if cmd == "square":
        src, dst, size = argv[1], argv[2], int(argv[3])
        margin = float(argv[argv.index("--margin") + 1]) if "--margin" in argv else 0.04
        im = to_square(decontaminate(trim(Image.open(src).convert("RGBA"))), size, margin,
                       bottom="--bottom" in argv)
        im.save(dst, optimize=True)
        if "--mirror" in argv:
            im.transpose(Image.FLIP_LEFT_RIGHT).save(argv[argv.index("--mirror") + 1], optimize=True)
    elif cmd == "crop":
        src, dst, size = argv[1], argv[2], int(argv[3])
        box = tuple(int(v) for v in argv[4].split(","))
        im = decontaminate(Image.open(src).convert("RGBA"))
        if "--erase" in argv:
            for spec in argv[argv.index("--erase") + 1:]:
                im.paste((0, 0, 0, 0), tuple(int(v) for v in spec.split(",")))
        im = im.crop(box)
        to_square(trim(im), size, 0.02).save(dst, optimize=True)
    elif cmd == "parts":
        import os
        sheet, outdir = Image.open(argv[1]), argv[2]
        hints = []
        for h in argv[3:]:
            nm, xy = h.split("@")
            hints.append((nm, tuple(float(v) for v in xy.split(","))))
        os.makedirs(outdir, exist_ok=True)
        parts = slice_parts(sheet, hints)
        for name, img, box in parts:
            img.save(os.path.join(outdir, name + ".png"), optimize=True)
            print(f"{name:16s} {img.width}x{img.height} at {box}")
        contact_sheet([(n, i) for n, i, _ in sorted(parts)]).save(os.path.join(outdir, "_sheet.png"))
    elif cmd == "components":
        im = Image.open(argv[1]).convert("RGBA")
        boxes = components(im)
        d = ImageDraw.Draw(im)
        for j, b in enumerate(boxes):
            print(j, *b)
            d.rectangle(b[:4], outline=(255, 255, 0, 255), width=2)
            d.text((b[0] + 3, b[1] + 3), str(j), fill=(255, 255, 255, 255))
        bg = Image.new("RGBA", im.size, (40, 40, 40, 255))
        bg.alpha_composite(im)
        bg.convert("RGB").save(argv[2])
    elif cmd == "grid":
        import os
        im, outdir = Image.open(argv[1]), argv[2]
        xs = [int(v) for v in argv[3].split(",")]
        ys = [int(v) for v in argv[4].split(",")]
        os.makedirs(outdir, exist_ok=True)
        cells = grid(im, xs, ys)
        for (r, c), t in sorted(cells.items()):
            t.save(os.path.join(outdir, f"r{r}c{c}.png"), optimize=True)
        contact_sheet([(f"r{r}c{c}", t) for (r, c), t in sorted(cells.items())],
                      cols=len(xs) - 1).save(os.path.join(outdir, "_sheet.png"))
    elif cmd == "preview":
        preview(argv[2:]).save(argv[1])
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
