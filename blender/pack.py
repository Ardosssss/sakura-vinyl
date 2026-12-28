"""Bereitet Renderbilder, Himmel und Texturen für die KTX2-Kodierung vor (scripts/encode-plates.mjs).

  blender -b --factory-startup --python blender/pack.py -- sky textures spring:.render/spring_bg:.render/spring_fg

Ausgabe: .render/pack/<name>.rgba (8 Bit, oben links zuerst) und <name>.json mit Breite, Höhe und Skala.
Lichtanteile werden als (Wert / Skala)^(1/2.2) gespeichert; der Shader rechnet zurück.
"""
import glob
import json
import os
import sys

import numpy as np
import OpenImageIO as oiio

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
OUT = os.path.join(ROOT, ".render", "pack")
SRC = os.path.join(ROOT, ".assets-src")
os.makedirs(OUT, exist_ok=True)
GAMMA = 2.2
rng = np.random.default_rng(5)


def save(name, rgb, alpha=None, scale=1.0, **meta):
    h, w = rgb.shape[:2]
    a = np.ones((h, w)) if alpha is None else alpha
    px = np.concatenate([rgb, a[..., None]], -1)
    # Dithering gegen Farbstufen in weichen Verläufen
    px = np.clip(px * 255 + rng.random((h, w, 1)), 0, 255.99).astype(np.uint8)
    px.tofile(os.path.join(OUT, name + ".rgba"))
    with open(os.path.join(OUT, name + ".json"), "w") as f:
        json.dump({"width": w, "height": h, "scale": round(float(scale), 5), **meta}, f)
    print("PACK", name, w, h, "Skala", round(float(scale), 3), flush=True)


def encode(v, scale):
    return np.clip(v / scale, 0, 1) ** (1 / GAMMA)


def read_exr(base):
    f = sorted(glob.glob(base + "*.exr"))[-1]
    inp = oiio.ImageInput.open(f)
    out, i = {}, 0
    while inp.seek_subimage(i, 0):
        sp = inp.spec()
        px = np.asarray(inp.read_image(i, 0, 0, sp.nchannels, "half")).reshape(sp.height, sp.width, sp.nchannels)
        for c, n in enumerate(sp.channelnames):
            out[n] = px[..., c]
        i += 1
    inp.close()
    return out


OVERLAP = 32  # wie in scripts/render-tiles.ps1


def read_plate(base):
    """Liest ein Renderbild; in Streifen gerenderte Bilder (_t0, _t1 ...) werden überblendet zusammengesetzt."""
    n = len(glob.glob(base + "_t[0-9].exr"))
    if not n:
        return read_exr(base)
    tiles = [read_exr(f"{base}_t{i}") for i in range(n)]
    widths = [next(iter(t.values())).shape[1] for t in tiles]
    inner = round((sum(widths) - 2 * OVERLAP * (n - 1)) / n)
    out = {}
    for name in list(tiles[0]):
        h = tiles[0][name].shape[0]
        acc = np.zeros((h, inner * n), np.float32)
        weight = np.zeros(inner * n, np.float32)
        for i, t in enumerate(tiles):
            px = t.pop(name).astype(np.float32)
            x0 = max(0, i * inner - OVERLAP)
            w = min(px.shape[1], inner * n - x0)
            ramp = np.ones(w, np.float32)
            edge = (np.arange(2 * OVERLAP) + 0.5) / (2 * OVERLAP)
            if i > 0:
                ramp[: 2 * OVERLAP] = edge
            if i < n - 1:
                ramp[(i + 1) * inner - OVERLAP - x0 :] = edge[::-1][: w - ((i + 1) * inner - OVERLAP - x0)]
            acc[:, x0 : x0 + w] += px[:, :w] * ramp
            weight[x0 : x0 + w] += ramp
        out[name] = acc / np.maximum(weight, 1e-6)
    print("STREIFEN", os.path.basename(base), widths, "->", inner * n, flush=True)
    return out


def layer(ch, n):
    keys = [k for k in ch if n + "." in k or k.startswith(n + ".") or k == n]
    if len(keys) >= 3:
        return np.stack([next(ch[k] for k in keys if k.endswith("." + c)) for c in "RGB"], -1).astype(np.float32)
    return ch[keys[0]].astype(np.float32)


def spread(rgb, a, n=6):
    """Zieht Farben über den Kantenrand hinaus, damit Kompression und Mipmaps keine dunklen Säume erzeugen."""
    un = rgb / np.maximum(a, 1e-3)[..., None] * (a > 0.02)[..., None]
    w = (a > 0.02).astype(np.float32)
    acc = un.copy()
    for _ in range(n):
        s = np.zeros_like(acc)
        k = np.zeros_like(w)
        for ax, d in ((0, 1), (0, -1), (1, 1), (1, -1)):
            s += np.roll(acc * w[..., None], d, ax)
            k += np.roll(w, d, ax)
        hole = (w == 0) & (k > 0)
        acc[hole] = (s / np.maximum(k, 1)[..., None])[hole]
        w = np.where(hole, 1, w)
    return acc


def plates(season, bg, fg):
    for tag, base in (("bg", bg), ("fg", fg)):
        if not base:
            continue
        ch = read_plate(os.path.join(ROOT, base))
        a = np.clip(layer(ch, "alpha"), 0, 1)
        for g in ("sky", "morning", "noon", "sunset", "moon", "lantern"):
            v = np.maximum(layer(ch, g), 0)
            if tag == "fg":
                v = spread(v, a)  # Vordergrund mit getrennter Deckung (nicht vormultipliziert)
            p = np.percentile(v[a > 0.5], 99.85) if (a > 0.5).any() else 1
            s = max(p, 1e-3) * (1.35 if g != "lantern" else 2.2)
            half = g in ("moon", "lantern")
            if half:
                h2, w2 = v.shape[0] // 2 * 2, v.shape[1] // 2 * 2
                v = v[:h2, :w2].reshape(h2 // 2, 2, w2 // 2, 2, 3).mean((1, 3))
            save(f"{season}_{tag}_{g}", encode(v, s), a if g == "sky" else None, s, kind="color")
        d = np.clip(layer(ch, "dist") / np.maximum(a, 1e-3), 0, 1)
        d = np.where(a < 0.02, 1, d)
        wind = np.clip(layer(ch, "wind") / np.maximum(a, 1e-3), 0, 1) * (a > 0.02)
        water = np.clip(layer(ch, "water") / np.maximum(a, 1e-3), 0, 1) * (a > 0.02)
        save(f"{season}_{tag}_data", np.stack([d, wind, water], -1), None, 1, kind="data")


# Himmel: Bildmitte als Azimut der HDRI, sodass die Sonne zur Lichtrichtung der Landschaft passt
SKIES = {
    "morning": ("belfast_sunset_puresky", 37.8 - 64),
    "noon": ("kloofendal_38d_partly_cloudy_puresky", 164),
    "sunset": ("kloppenheim_06_puresky", 38.5 + 60),
    "overcast": ("kloofendal_overcast_puresky", 150),
}
SKY_AZ, SKY_EL0, SKY_EL1 = 67.5, -3.0, 30.75


def skies():
    for name, (f, az) in SKIES.items():
        im = oiio.ImageBuf(os.path.join(SRC, "hdris", f + ".hdr")).get_pixels(oiio.FLOAT)[..., :3]
        H, W = im.shape[:2]
        w, h = 3072, 768
        cols = ((az - SKY_AZ + (np.arange(w) + 0.5) / w * 2 * SKY_AZ + 180) % 360) / 360 * W
        rows = (90 - (SKY_EL1 - (np.arange(h) + 0.5) / h * (SKY_EL1 - SKY_EL0))) / 180 * H
        c0, r0 = np.floor(cols - 0.5).astype(int), np.floor(rows - 0.5).astype(int)
        fc, fr = (cols - 0.5 - c0)[None, :, None], (rows - 0.5 - r0)[:, None, None]
        s = lambda r, c: im[np.clip(r, 0, H - 1)][:, c % W]  # noqa: E731
        v = (s(r0, c0) * (1 - fc) + s(r0, c0 + 1) * fc) * (1 - fr) + (s(r0 + 1, c0) * (1 - fc) + s(r0 + 1, c0 + 1) * fc) * fr
        lum = v @ np.array([0.2126, 0.7152, 0.0722])
        v = v / np.percentile(lum, 60) * 0.72  # einheitliche Grundhelligkeit
        scale = min(6.0, float(np.percentile(v, 99.9)) * 1.1)
        save("sky_" + name, encode(v, scale), None, scale, kind="color")


def srgb2lin(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def lin2srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.maximum(c, 1e-7) ** (1 / 2.4) - 0.055)


def tex(asset, m, size, rot=False):
    b = oiio.ImageBuf(os.path.join(SRC, "textures", asset, m + ".jpg"))
    if b.spec().width != size[0] or b.spec().height != size[0]:
        b = oiio.ImageBufAlgo.resize(b, "lanczos3", 0, oiio.ROI(0, size[0], 0, size[0], 0, 1, 0, b.nchannels))
    p = b.get_pixels(oiio.FLOAT)
    if p.shape[2] == 1:
        p = np.repeat(p, 3, 2)
    return p[: size[1], :, :3]


def textures():
    """Farbe leicht vereinheitlicht (Tonwert je Holz), Normalen und Rauheit in einem Bild (RG = Normale, B = Rauheit)."""
    jobs = {  # Asset, Grösse, Zielfarbe (linear), Kontrast
        "table": ("walnut_veneer_02", (4096, 2560), (0.150, 0.074, 0.036), 1.25),
        "plinth": ("black_walnut_veneer_02", (2048, 1024), (0.072, 0.031, 0.0145), 1.35),
        "wood": ("lacquered_cherry_wood", (2048, 2048), (0.042, 0.0215, 0.0115), 1.0),
    }
    for name, (asset, size, target, contrast) in jobs.items():
        c = srgb2lin(tex(asset, "diff", size))
        m = c.mean((0, 1))
        c = (c / m) ** contrast * np.array(target)
        ao = tex(asset, "ao", size)[..., :1]
        save(f"tex_{name}_color", lin2srgb(c * (0.35 + 0.65 * ao)), None, 1, kind="srgb")
        half = (size[0] // 2, size[1] // 2)
        n, r = tex(asset, "nor", half), tex(asset, "rough", half)
        save(f"tex_{name}_nr", np.stack([n[..., 0], n[..., 1], r[..., 0]], -1), None, 1, kind="data")


for job in sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []:
    if job == "sky":
        skies()
    elif job == "textures":
        textures()
    else:
        plates(*(job.split(":") + [""])[:3])
