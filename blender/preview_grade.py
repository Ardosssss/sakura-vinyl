"""Schnelle Vorschau: kombiniert die Light-Group-EXR wie der Laufzeit-Shader.

  blender -b --python blender/preview_grade.py -- <exr-basis> <ziel.png> [morning|noon|sunset|night]
"""
import glob
import sys

import numpy as np
import OpenImageIO as oiio

src, dst, tod = (sys.argv[sys.argv.index("--") + 1:] + ["noon"])[:3]


def read(base):
    f = sorted(glob.glob(base + "*.exr"))[-1]
    inp = oiio.ImageInput.open(f)
    out = {}
    i = 0
    while inp.seek_subimage(i, 0):
        sp = inp.spec()
        px = np.asarray(inp.read_image(i, 0, 0, sp.nchannels, "float")).reshape(sp.height, sp.width, sp.nchannels)
        for c, n in enumerate(sp.channelnames):
            out[n] = px[..., c]
        i += 1
    inp.close()
    return out


ch = read(src)


def layer(n):
    keys = [k for k in ch if n + "." in k or k.startswith(n + ".") or k == n]
    if len(keys) >= 3:
        get = lambda c: next(ch[k] for k in keys if k.endswith("." + c))  # noqa: E731
        return np.stack([get("R"), get("G"), get("B")], -1)
    return ch[keys[0]]


LOOK = {  # Himmelslicht, Sonnenpass, Sonnenfarbe, Laternen, Nebelfarbe, Nebeldichte, Belichtung
    "noon": ((0.62, 0.72, 0.90), "noon", (2.6, 2.45, 2.2), 0.0, (0.62, 0.74, 0.90), 1.0, 0.72),
    "morning": ((0.55, 0.60, 0.78), "morning", (2.6, 1.75, 1.15), 0.05, (0.95, 0.80, 0.72), 1.6, 0.85),
    "sunset": ((0.42, 0.40, 0.55), "sunset", (3.6, 1.65, 0.62), 0.25, (0.95, 0.55, 0.34), 1.2, 0.85),
    "night": ((0.030, 0.045, 0.085), "moon", (0.10, 0.14, 0.22), 1.0, (0.035, 0.055, 0.10), 1.0, 1.6),
}
sky, sname, sun, lan, fogc, fogd, ev = LOOK[tod]
a = layer("alpha")[..., None]
c = layer("sky") * sky + layer(sname) * sun + layer("lantern") * lan
d = np.clip(layer("dist")[..., None] / np.maximum(a, 1e-3), 0, 0.9999)
dist = -260 * np.log(1 - d)
f = 1 - np.exp(-np.maximum(dist - 25, 0) / 900 * fogd)
c = c * (1 - f) + np.array(fogc) * f * a
h = c.shape[0]
yy = np.linspace(0, 1, h)[:, None, None]
top = np.array(fogc) * np.array([0.42, 0.62, 0.95]) if tod == "noon" else np.array(fogc) * np.array([0.45, 0.5, 0.75])
skyc = top * (1 - yy) + np.array(fogc) * 1.15 * yy
c = c + skyc * (1 - a)
c = c * ev
c = np.clip((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0, 1)  # ACES-Näherung nur für die Vorschau
c = np.where(c <= 0.0031308, c * 12.92, 1.055 * np.maximum(c, 1e-6) ** (1 / 2.4) - 0.055)
img = (np.clip(c, 0, 1) * 255 + 0.5).astype(np.uint8)
o = oiio.ImageOutput.create(dst)
o.open(dst, oiio.ImageSpec(img.shape[1], img.shape[0], 3, "uint8"))
o.write_image(img)
o.close()
print("OK", dst, img.shape, sorted(ch)[:6])
