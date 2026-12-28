"""Rendert die japanische Landschaft als neu beleuchtbare Ebenen.

Aufruf (Beispiel):
  blender -b --factory-startup --python blender/landscape.py -- \
      --season spring --layer bg --width 6144 --samples 160 --out .render/spring_bg

Ausgabe: eine Multilayer-EXR mit je einem entrauschten Pass pro Lichtgruppe
(sky, morning, noon, sunset, moon, lantern) sowie Alpha, dist, wind und water.
Die Laufzeit-Shader addieren diese Passes mit beliebigen Lichtfarben – dadurch
entstehen alle Tageszeiten und Wetterlagen physikalisch konsistent aus einem Rendering.
"""
import argparse
import math
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402
import numpy as np  # noqa: E402

import sv_architecture as arch  # noqa: E402
import sv_materials as mat  # noqa: E402
import sv_trees as tr  # noqa: E402
from sv_common import (Builder, collection, fbm, hide_source, load_gltf, rand_rot, reset_scene, ridged,  # noqa: E402
                       scatter, smoothstep)

ap = argparse.ArgumentParser()
ap.add_argument("--season", default="spring", choices=["spring", "summer", "autumn", "winter"])
ap.add_argument("--layer", default="bg", choices=["bg", "fg"])
ap.add_argument("--width", type=int, default=1024)
ap.add_argument("--samples", type=int, default=32)
ap.add_argument("--out", default="")
ap.add_argument("--crop", default="", help="x0,x1,y0,y1 (0..1) für Detailprüfungen")
ap.add_argument("--threads", type=int, default=0)
ap.add_argument("--save", default="")
A = ap.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])

# Bildausschnitt in Tangens-Koordinaten der Raumkamera (identisch mit src/scene/layout.ts)
TX, TY0, TY1 = 1.45, -0.26, 0.46
GROUND, WATER_Z = -2.6, -2.86
SEASON = A.season
WINTER = SEASON == "winter"
mat.WINTER = WINTER
T0 = time.time()


def log(*a):
    print(f"[{time.time() - T0:6.1f}s]", *a, flush=True)


scene = reset_scene()
rng = np.random.default_rng(42)
C_SRC = collection("sources")
C_BG = collection("bg")


# --- Gelände --------------------------------------------------------------------
PONDS = [(-5.4, 16.4, 6.6, 4.6), (4.7, 19.4, 3.2, 5.6), (0.4, 14.9, 4.6, 2.5)]


def pond(x, y):
    """<0 im Teich; weiche Vereinigung mehrerer Ellipsen mit unregelmässigem Ufer."""
    p = np.column_stack([x, y])
    w = (fbm(p * 0.55, 3, seed=21) - 0.5) * 0.55
    k = 5.0
    s = sum(np.exp(-k * (np.sqrt(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2) - 1)) for cx, cy, rx, ry in PONDS)
    return (-np.log(s) / k + w) * 2.6


def height(x, y):
    p = np.column_stack([x, y])
    z = GROUND + (fbm(p * 0.22, 3, seed=2) - 0.5) * 0.55 + (fbm(p * 1.3, 3, seed=6) - 0.5) * 0.10
    z += 1.3 * smoothstep(25, 35, y)
    s = np.abs(x) - 24 - (y - 20) * 0.35
    z += smoothstep(0, 26, s) * 6.0
    z += smoothstep(58, 150, y) * 11 * (0.55 + fbm(p * 0.02, 3, seed=8))
    d = pond(x, y)
    bank = np.where(d < 0, WATER_Z - 0.12 - 0.5 * smoothstep(0, -1.5, d) + 0.0, z)
    t = smoothstep(-0.12, 1.1, d)
    return bank * (1 - t) + z * t


PATH = np.array([[10.5, 9.0], [10.0, 13.0], [9.4, 17.0], [8.7, 20.6]])
PATH2 = np.array([[0.9, 18.5], [0.9, 21.3], [2.6, 25.0], [3.3, 30.0], [3.6, 34.6]])


def resample(P, step):
    t = np.linspace(0, 1, 200)
    n = len(P) - 1
    out = []
    for q in t:  # Catmull-Rom
        i = min(int(q * n), n - 1)
        f = q * n - i
        p0, p1, p2, p3 = P[max(i - 1, 0)], P[i], P[i + 1], P[min(i + 2, n)]
        out.append(0.5 * (2 * p1 + (p2 - p0) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f**2 + (3 * p1 - p0 - 3 * p2 + p3) * f**3))
    out = np.array(out)
    L = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(out, axis=0), axis=1))])
    s = np.arange(0, L[-1], step)
    return np.column_stack([np.interp(s, L, out[:, 0]), np.interp(s, L, out[:, 1])])


def path_dist(x, y):
    q = np.vstack([resample(PATH, 0.4), resample(PATH2, 0.4)])
    d = np.full(len(x), 1e9)
    for px, py in q:
        d = np.minimum(d, np.hypot(x - px, y - py))
    return d


def terrain_mesh(m_ground, m_gravel):
    b = Builder()
    # nahes Gelände fein, fernes grob
    for x0, x1, y0, y1, nx, ny in ((-34, 34, 6, 46, 620, 380), (-120, 120, 43, 170, 180, 114), (-120, -31, 6, 46, 93, 50), (31, 120, 6, 46, 93, 50)):
        X, Y = np.meshgrid(np.linspace(x0, x1, nx), np.linspace(y0, y1, ny), indexing="ij")
        Z = height(X.ravel(), Y.ravel())
        if ny != 380:  # grobe Teile reichen etwas tiefer unter das feine Gelände, sonst entstehen Schlitze
            Z = Z - 0.22 * ((np.abs(X.ravel()) < 34) & (Y.ravel() < 46))
        b.add(np.column_stack([X.ravel(), Y.ravel(), Z]), [], 0, smooth=True)
        n0 = b.n - nx * ny
        idx = np.arange(nx * ny).reshape(nx, ny)
        q = np.stack([idx[:-1, :-1], idx[1:, :-1], idx[1:, 1:], idx[:-1, 1:]], -1).reshape(-1, 4)
        c = (np.column_stack([X.ravel(), Y.ravel()])[q]).mean(1)
        is_path = path_dist(c[:, 0], c[:, 1]) < 0.85 + 0.35 * (fbm(c * 1.1, 2, seed=9) - 0.5) if ny == 380 else np.zeros(len(q), bool)
        b.f.extend(map(tuple, (q + n0).tolist()))
        b.m.extend(is_path.astype(int).tolist())
        b.smooth.extend([True] * len(q))
    return b.build("terrain", [m_ground, m_gravel], C_BG)


# --- Kirschbäume und Ahorn --------------------------------------------------------
def make_cherry(name, seed, H, R, lean=0.0):
    r = np.random.default_rng(seed)
    fork = H * 0.24
    trunk = [np.array([lean * (t**1.5) + 0.10 * math.sin(3 * t + seed), 0.08 * math.cos(2.3 * t + seed), fork * t]) for t in np.linspace(0, 1, 9)]
    pts = tr.crown_points(r, 5200, "umbrella", (lean * 1.1, 0, H * 0.60), (R, R * 0.92, H * 0.42), {"lump": 1.6})
    P, par = tr.grow(seed, trunk, pts, step=0.17, influence=3.2, kill=0.36, iters=190, jitter=0.24, bias=(0, 0, 0.05))
    rad = tr.radii(P, par, tip=0.006, trunk_r=H * 0.034)
    b = Builder()
    tr.branch_mesh(b, P, par, rad, 0, knob=0.09)
    return P, par, rad, b


def seasonal_foliage(kind):
    """Liefert (Quellobjekte, Dichte, Streuradius, Skalierung) für die Jahreszeit."""
    f = mat.foliage
    if kind == "cherry":
        if SEASON == "spring":
            m = [f("blossom", ((0.90, 0.66, 0.71), (0.95, 0.83, 0.86), (0.86, 0.55, 0.62)), 0.42),
                 f("blossom_c", ((0.62, 0.22, 0.26), (0.70, 0.42, 0.30)), 0.2), f("bud", ((0.32, 0.20, 0.07), (0.36, 0.14, 0.08)), 0.3)]
            src = [tr.blossom_cluster(f"bl{i}", i, [m[0], m[1]], n=11, r=0.085, size=0.040) for i in range(4)]
            return src, 6, 0.10, 1.12
        if SEASON == "summer":
            m = f("cherry_leaf", ((0.055, 0.115, 0.018), (0.095, 0.165, 0.030), (0.040, 0.085, 0.018)), 0.42)
            return [tr.leaf_cluster(f"cl{i}", i, [m], n=15, r=0.17, L=0.10, W=0.024) for i in range(3)], 4, 0.12, 1.15
        if SEASON == "autumn":
            m = f("cherry_leaf_a", ((0.42, 0.125, 0.025), (0.50, 0.235, 0.035), (0.30, 0.060, 0.022)), 0.45)
            return [tr.leaf_cluster(f"cl{i}", i, [m], n=10, r=0.17, L=0.095, W=0.023) for i in range(3)], 3, 0.12, 1.1
        return [], 0, 0, 1
    cols = {"spring": ((0.17, 0.25, 0.035), (0.25, 0.32, 0.055), (0.12, 0.20, 0.03)),
            "summer": ((0.06, 0.13, 0.018), (0.10, 0.18, 0.03), (0.045, 0.10, 0.018)),
            "autumn": ((0.55, 0.045, 0.018), (0.60, 0.17, 0.025), (0.40, 0.022, 0.018))}.get(SEASON)
    if not cols:
        return [], 0, 0, 1
    m = f("maple_leaf_" + SEASON, cols, 0.5)
    return [tr.maple_spray(f"ms{i}", i, [m], n=18, r=0.21, size=0.075) for i in range(4)], 3, 0.12, 1.2


def place_tree(tree, foliage, positions, bark_m, name, coll, seed=0):
    P, par, rad, b = tree
    src, per, spread, scl = foliage
    base = b.build(name, [bark_m], C_SRC)
    hide_source(base)
    r = np.random.default_rng(seed)
    if src:
        fp, _ = tr.twig_points(P, par, rad, r, max_r=0.020, per=per, spread=spread, min_i=9)
    for k, (x, y, rot, s) in enumerate(positions):
        z = float(height(np.array([x]), np.array([y]))[0]) - 0.08
        o = bpy.data.objects.new(f"{name}_{k}", base.data)
        o.location, o.rotation_euler, o.scale = (x, y, z), (0, 0, rot), (s, s, s)
        coll.objects.link(o)
        if src:
            ca, sa = math.cos(rot), math.sin(rot)
            q = np.column_stack([fp[:, 0] * ca - fp[:, 1] * sa, fp[:, 0] * sa + fp[:, 1] * ca, fp[:, 2]]) * s + [x, y, z]
            flat = "maple" in name
            scatter(f"{name}_f{k}", src, q, rand_rot(r, len(q), 0.45 if flat else math.pi),
                    r.uniform(0.75, 1.2, len(q)) * scl, seed + k, coll)


def build_bg():
    log("Materialien")
    bark_c = mat.bark("bark_sakura", "sakura_bark", (0.55, 0.47, 0.43), 0.7)
    bark_m = mat.bark("bark_maple", "trident_maple_bark", (0.75, 0.70, 0.62), 0.8)
    m_stone = mat.stone("lanternstone", 0.55)
    m_base = mat.stone("basestone", 0.12, 0.35)
    m_wood = mat.wood("templewood", (0.105, 0.058, 0.034))
    m_wood2 = mat.wood("templewood2", (0.070, 0.042, 0.028))
    m_plaster, m_tile = mat.plaster(), mat.roof_tile()
    G = mat.Mat("gold")
    m_gold = G.done(G.pbr((0.62, 0.42, 0.14), 0.38, metal=1.0), snow=0.4)
    m_paper = mat.paper_glow("shoji", 3.2)
    m_paper_l = mat.paper_glow("lanternpaper", 16.0)
    m_paper_p = mat.paper_glow("pagodapaper", 2.6)
    m_verm = mat.wood("vermilion", (0.330, 0.045, 0.022), var=0.28, rough=0.45, snow=0.85)
    m_plank = mat.wood("plank", (0.210, 0.145, 0.095), var=0.6, snow=1.0)

    log("Gelände")
    terrain_mesh(mat.ground(SEASON), mat.gravel())
    b = Builder()
    b.add([[-14, 9, WATER_Z], [12, 9, WATER_Z], [12, 27, WATER_Z], [-14, 27, WATER_Z]], [(0, 1, 2, 3)])
    b.build("water", [mat.water()], C_BG)

    log("Architektur")
    mats = [m_wood, m_plaster, m_tile, m_paper, m_base, m_gold, m_wood2]
    zt = float(height(np.array([4.6]), np.array([42.0]))[0]) - 0.12
    t = arch.temple(mats, C_BG, (4.8, 43.0, zt), math.radians(-13), WINTER)
    t.lightgroup = ""
    zp = float(height(np.array([-20.0]), np.array([76.0]))[0]) + 3.2
    arch.pagoda([m_verm, m_plaster, m_tile, m_paper_p, m_base, m_gold, m_wood2], C_BG, (-20.5, 76, zp), math.radians(20), WINTER)
    zb = WATER_Z + 0.48
    arch.bridge([m_verm, m_plank, m_gold], C_BG, (4.6, 19.5, zb), math.radians(15))
    LAN = [("y", -2.6, 11.6, 0.3, 0.95), ("k", 9.0, 14.6, 0.2, 1.0), ("k", -11.6, 20.3, 0.9, 1.05), ("k", 0.7, 25.6, 0.5, 1.05),
           ("k", 5.4, 26.4, 0.1, 1.05), ("k", 1.4, 32.2, 0.4, 1.1), ("k", 6.6, 32.8, 0.7, 1.1), ("y", 14.5, 19.5, 0.5, 1.2)]
    lights = []
    for i, (kind, x, y, r, s) in enumerate(LAN):
        z = float(height(np.array([x]), np.array([y]))[0]) - 0.04
        (arch.lantern_kasuga if kind == "k" else arch.lantern_yukimi)([m_stone, m_paper_l], C_BG, (x, y, z), r, s)
        lights.append((x, y, z + (1.42 if kind == "k" else 0.6) * s, 26))
    # Laternenlicht und warmes Licht aus dem Tempel
    ca, sa = math.cos(math.radians(-13)), math.sin(math.radians(-13))
    for (lx, ly, lz, e) in [(0, -6.6, 3.7, 120), (-5, -6.4, 3.7, 80), (5, -6.4, 3.7, 80), (0, -8.8, 1.6, 90), (-6.5, -8.6, 1.0, 70), (6.5, -8.6, 1.0, 70),
                            (0, -5.2, 8.6, 60), (-4, -5.2, 8.6, 45), (4, -5.2, 8.6, 45)]:
        lights.append((4.8 + lx * ca - ly * sa, 43 + lx * sa + ly * ca, zt + lz, e))
    for k in range(4):
        lights.append((-20.5 + 2.5, 76 - 5.5, zp + 3.4 + 4.3 * k, 160))
    for i, (x, y, z, e) in enumerate(lights):
        L = bpy.data.lights.new(f"lantern{i}", "POINT")
        L.energy, L.color, L.shadow_soft_size = e, (1.0, 0.52, 0.20), 0.16 if i < 8 else 0.4
        o = bpy.data.objects.new(L.name, L)
        o.location, o.lightgroup = (x, y, z), "lantern"
        C_BG.objects.link(o)

    log("Steine")
    rocks = load_gltf("rock_moss_set_01") + load_gltf("rock_moss_set_02")
    rock_m = mat.stone("rock", 0.62, 1.4)
    for o in rocks:
        o.data.materials.clear()
        o.data.materials.append(rock_m)
        o.data.polygons.foreach_set("material_index", np.zeros(len(o.data.polygons), dtype=np.int32))
        o.data.transform(__import__("mathutils").Matrix.Scale(1 / o["size"], 4))
    r = np.random.default_rng(7)
    q = np.column_stack([r.uniform(-14, 10, 60000), r.uniform(10.5, 27, 60000)])
    d = pond(q[:, 0], q[:, 1])
    q = q[(np.abs(d - 0.12) < 0.16)]
    keep, sz = [], []
    for p in q:  # Poisson-artige Auswahl entlang des Ufers
        s = r.choice([0.24, 0.38, 0.58, 0.95], p=[0.46, 0.32, 0.15, 0.07])
        if p[1] < 14.5:
            s = min(s, 0.42)
        if np.hypot(p[0] - 4.6, p[1] - 19.5) < 5.0 and abs((p[1] - 19.5) - 0.27 * (p[0] - 4.6)) < 1.3:
            continue
        if all((k[0] - p[0]) ** 2 + (k[1] - p[1]) ** 2 > ((s + t) * 0.40) ** 2 for k, t in zip(keep, sz)):
            keep.append(p)
            sz.append(s)
        if len(keep) > 230:
            break
    keep, sz = np.array(keep), np.array(sz)
    extra = np.array([[-8.2, 21.8, 1.5], [-7.2, 22.2, 1.0], [11.4, 21.6, 1.35], [12.3, 21.0, 0.8], [-12.6, 15.8, 1.2], [2.0, 27.6, 0.8], [7.0, 24.9, 1.0], [15.6, 13.6, 1.0], [-14.6, 12.7, 0.9], [-19.2, 15.2, 1.25], [17.6, 16.1, 0.8], [-5.0, 14.6, 0.75], [-4.2, 15.1, 0.4]])
    keep, sz = np.vstack([keep, extra[:, :2]]), np.concatenate([sz, extra[:, 2]])
    pos = np.column_stack([keep, height(keep[:, 0], keep[:, 1]) - sz * 0.14])
    pos[-2:, 2] = WATER_Z - 0.12
    rot = np.column_stack([r.uniform(-1.9, -1.2, len(pos)), r.uniform(-0.4, 0.4, len(pos)), r.uniform(0, 6.28, len(pos))])
    scatter("rocks", rocks, pos, rot, sz * r.uniform(0.9, 1.25, len(sz)), 3, C_BG)

    log("Trittsteine")
    slab_src = []
    for k in range(4):
        rr = np.random.default_rng(50 + k)
        a = np.arange(11) / 11 * 6.283
        rad = 0.40 * (1 + rr.normal(0, 0.10, 11))
        bb = Builder()
        bb.lathe([(1, 0)], seg=3) if False else None
        ring = np.column_stack([rad * np.cos(a) * 1.15, rad * np.sin(a) * 0.86, np.zeros(11)])
        V = np.vstack([ring * [1.02, 1.02, 1], ring + [0, 0, 0.07], ring * [0.94, 0.94, 1] + [0, 0, 0.095]])
        F = [(j, (j + 1) % 11, 11 + (j + 1) % 11, 11 + j) for j in range(11)] + [(11 + j, 11 + (j + 1) % 11, 22 + (j + 1) % 11, 22 + j) for j in range(11)]
        bb.add(V, F + [tuple(range(22, 33))], 0)
        slab_src.append(hide_source(bb.build(f"slab{k}", [m_base], C_SRC)))
    sp = np.vstack([resample(PATH, 0.95), resample(PATH2, 0.95)])
    sp += r.normal(0, 0.07, sp.shape)
    scatter("slabs", slab_src, np.column_stack([sp, height(sp[:, 0], sp[:, 1]) - 0.012]),
            np.column_stack([np.zeros((len(sp), 2)), r.uniform(0, 6.28, len(sp))]), r.uniform(0.95, 1.25, len(sp)), 1, C_BG)

    log("Kirschbäume")
    cherry = seasonal_foliage("cherry")
    maple = seasonal_foliage("maple")
    for s in cherry[0] + maple[0]:
        hide_source(s)
    c1 = make_cherry("c1", 11, 8.2, 5.3, 0.9)
    c2 = make_cherry("c2", 23, 7.4, 4.8, -0.7)
    place_tree(c1, cherry, [(-10.3, 21.5, 0.3, 1.0), (16.2, 27.5, 2.5, 1.05), (-9.0, 40.0, 4.0, 1.0), (-25.5, 34, 1.2, 1.1), (33.5, 38, 5.0, 1.15)], bark_c, "cherry_a", C_BG, 1)
    place_tree(c2, cherry, [(-17.5, 28.0, 1.0, 1.05), (20.5, 41.0, 0.6, 1.1), (-15.5, 47.0, 3.0, 1.05), (12.9, 35.5, 2.1, 0.72), (-31.0, 26.0, 4.4, 1.0)], bark_c, "cherry_b", C_BG, 2)
    log("Ahorn")
    rr = np.random.default_rng(77)
    pts = tr.crown_points(rr, 3000, "layers", (0.2, 0, 2.45), (2.2, 2.0, 1.55), {"layers": 5, "lump": 0.5})
    trunk = [np.array([0.12 * math.sin(4 * t), 0.1 * math.sin(3 * t + 1), 0.95 * t]) for t in np.linspace(0, 1, 7)]
    P, par = tr.grow(77, trunk, pts, step=0.11, influence=2.0, kill=0.23, iters=150, jitter=0.22)
    rad = tr.radii(P, par, tip=0.0045, trunk_r=0.10)
    b = Builder()
    tr.branch_mesh(b, P, par, rad)
    place_tree((P, par, rad, b), maple, [(11.9, 19.2, 0.4, 1.0), (-3.4, 24.4, 2.2, 1.15), (-15.2, 16.6, 1.0, 1.05), (22.0, 23.5, 3.3, 1.2), (-6.4, 33.5, 5.0, 1.5)], bark_m, "maple", C_BG, 5)

    log("Bambus")
    bam_c = {"spring": ((0.13, 0.20, 0.035), (0.20, 0.26, 0.05)), "summer": ((0.08, 0.16, 0.022), (0.13, 0.21, 0.035)),
             "autumn": ((0.13, 0.17, 0.035), (0.21, 0.22, 0.05)), "winter": ((0.10, 0.14, 0.04), (0.16, 0.18, 0.06))}[SEASON]
    CM = mat.Mat("culm")
    m_culm = CM.done(CM.pbr(CM.mix(CM.random(), (0.14, 0.22, 0.045), (0.27, 0.30, 0.09)), 0.38, spec=0.5), wind=0.35)
    m_bl = mat.foliage("bamboo_leaf", bam_c, 0.45, snow=0.35)
    bam = [hide_source(tr.bamboo(f"bam{i}", 100 + i, [m_culm, m_bl], h=9.5 + i * 0.9)) for i in range(5)]
    bp = np.vstack([np.column_stack([r.uniform(19.5, 34, 230), r.uniform(29.5, 40, 230)]), np.column_stack([r.uniform(24, 40, 120), r.uniform(20, 29, 120)]),
                    np.column_stack([r.uniform(-44, -25, 210), r.uniform(29, 42, 210)]), np.column_stack([r.uniform(-36, -25, 70), r.uniform(18, 26, 70)])])
    scatter("bamboo", bam, np.column_stack([bp, height(bp[:, 0], bp[:, 1]) - 0.1]),
            np.column_stack([np.zeros((len(bp), 2)), r.uniform(0, 6.28, len(bp))]), r.uniform(0.85, 1.15, len(bp)), 4, C_BG)

    log("Gehölze")
    bush_c = {"spring": ((0.060, 0.115, 0.018), (0.095, 0.160, 0.028)), "summer": ((0.040, 0.090, 0.014), (0.070, 0.130, 0.022)),
              "autumn": ((0.075, 0.095, 0.018), (0.130, 0.120, 0.025)), "winter": ((0.040, 0.060, 0.020), (0.065, 0.085, 0.030))}[SEASON]
    m_bush = mat.foliage("bushleaf", bush_c, 0.3, wind=0.15, snow=0.75)
    bush_leaf = [hide_source(tr.leaf_cluster(f"bush{i}", 200 + i, [m_bush], n=12, r=0.055, L=0.030, W=0.009)) for i in range(3)]
    core = mat.Mat("bushcore")
    m_core = core.done(core.pbr((0.018, 0.028, 0.008), 1.0, spec=0.0))
    bushes = [(-2.9, 21.3, 0.95), (-1.8, 22.3, 0.7), (10.9, 16.7, 0.75), (13.0, 23.4, 1.15), (11.6, 24.3, 0.85), (-13.6, 19.0, 0.9), (-7.4, 24.3, 1.2), (-9.2, 25.4, 0.95),
              (8.4, 28.2, 0.9), (9.6, 29.4, 1.2), (0.0, 28.4, 1.0), (-1.4, 29.6, 1.3), (-2.4, 34.5, 1.2), (12.0, 33.0, 1.3), (15.6, 22.0, 0.8), (-16.4, 22.6, 1.2), (18.0, 24.5, 1.1), (-19.0, 19.0, 1.0),
              (8.0, 11.9, 0.55), (12.4, 13.4, 0.8), (-6.6, 12.1, 0.55), (-10.8, 12.6, 0.8), (-21, 24, 1.3), (23.5, 27, 1.3), (-12.4, 34.0, 1.2), (14.6, 38.0, 1.4),
              (-15.8, 13.6, 0.95), (-17.4, 14.8, 0.7), (-13.2, 11.6, 0.6), (-20.5, 16.4, 1.1), (-23.0, 19.5, 1.25), (14.8, 14.6, 0.95), (16.2, 15.8, 0.7), (18.6, 17.4, 1.15), (12.6, 11.2, 0.5), (21.0, 20.6, 1.2), (-9.4, 11.4, 0.45)]
    bpos, brot, bc = [], [], Builder()
    for x, y, s in bushes:
        n = int(1500 * s * s)
        d = r.normal(0, 1, (n, 3))
        d /= np.linalg.norm(d, axis=1, keepdims=True)
        d[:, 2] = np.abs(d[:, 2])
        lump = 1 + 0.10 * (fbm(d * 2.2 + x, 2, seed=3) - 0.5)
        z = float(height(np.array([x]), np.array([y]))[0])
        bpos.append(d * lump[:, None] * [s, s, s * 0.72] + [x, y, z])
        brot.append(rand_rot(r, n))
        bc.lathe([(s * 0.93 * math.cos(t), s * 0.66 * math.sin(t)) for t in np.linspace(0, 1.5, 7)], (x, y, z), 18, 0)
    bc.build("bushcores", [m_core], C_BG)
    bpos = np.vstack(bpos)
    scatter("bushes", bush_leaf, bpos, np.vstack(brot), r.uniform(0.9, 1.4, len(bpos)), 6, C_BG)

    log("Gras und Farn")
    gm = mat.foliage("grass", {"spring": ((0.052, 0.104, 0.016), (0.098, 0.150, 0.028)), "summer": ((0.040, 0.092, 0.013), (0.074, 0.132, 0.021)),
                               "autumn": ((0.110, 0.125, 0.025), (0.200, 0.170, 0.045)), "winter": ((0.110, 0.105, 0.045), (0.170, 0.145, 0.075))}[SEASON], 0.35, wind=0.3, snow=0.5)
    tufts = [hide_source(tr.grass_tuft(f"tuft{i}", 300 + i, [gm])) for i in range(4)]
    gp = np.column_stack([r.uniform(-30, 30, 330000), 8.5 + 41.5 * r.random(330000)])
    w = np.maximum(np.exp(-(gp[:, 1] - 9) / 13), 0.13) * (0.35 + 0.9 * smoothstep(0.42, 0.62, fbm(gp * 0.5, 3, seed=31)))
    gp = gp[(r.random(len(gp)) < w) & (np.abs(gp[:, 0]) < gp[:, 1] * 1.55)]
    gp = gp[(pond(gp[:, 0], gp[:, 1]) > 0.25)]
    gp = gp[path_dist(gp[:, 0], gp[:, 1]) > 0.8]
    if WINTER:
        gp = gp[::9]
    scatter("grass", tufts, np.column_stack([gp, height(gp[:, 0], gp[:, 1]) - 0.004]),
            np.column_stack([r.normal(0, 0.1, (len(gp), 2)), r.uniform(0, 6.28, len(gp))]), r.uniform(0.7, 1.35, len(gp)) * (1 + 0.8 * smoothstep(24, 46, gp[:, 1])), 8, C_BG)
    ferns = load_gltf("fern_02")
    for o in ferns:
        for ms in o.data.materials:
            ms["wind"] = 0.4
    fp = np.array([[-9.0, 22.6], [-11.4, 22.4], [-3.9, 23.2], [12.6, 18.2], [11.0, 18.0], [-13.0, 17.2], [-14.6, 18.2], [15.0, 25.6], [13.6, 20.6], [9.7, 23.4], [-6.2, 21.2], [7.6, 23.6], [-16.6, 13.8], [-13.9, 13.4], [15.6, 14.8], [17.3, 16.9], [-21.6, 18.0]])
    if not WINTER:
        scatter("ferns", ferns, np.column_stack([fp, height(fp[:, 0], fp[:, 1])]), np.column_stack([np.zeros((len(fp), 2)), r.uniform(0, 6.28, len(fp))]), r.uniform(0.9, 1.5, len(fp)), 2, C_BG)
    if SEASON in ("spring", "autumn"):  # heruntergefallene Blütenblätter bzw. Blätter
        pb = Builder()
        if SEASON == "spring":
            pb.grid(tr._petal(0.018, 0.008, cup=0.1, nu=2, nv=2), 0)
            pm = bpy.data.materials["blossom"]
        else:
            tr.maple_leaf(pb, np.zeros(3), [0, 0, 1], 0.07, np.random.default_rng(1))
            pm = bpy.data.materials["maple_leaf_autumn"]
        ps = hide_source(pb.build("fallen", [pm], C_SRC))
        cc = np.array([[-10.3, 21.5, 5.6], [16.2, 27.5, 5.6], [-17.5, 28, 5], [12.9, 35.5, 4.5], [11.9, 19.2, 2.8], [-3.4, 24.4, 3], [0, 14, 9]])
        n = 42000 if SEASON == "spring" else 16000
        i = r.integers(0, len(cc), n)
        a, q = r.uniform(0, 6.28, n), np.abs(r.normal(0, 0.62, n))
        fx = np.column_stack([cc[i, 0] + np.cos(a) * q * cc[i, 2], cc[i, 1] + np.sin(a) * q * cc[i, 2]])
        fz = np.maximum(height(fx[:, 0], fx[:, 1]) + 0.012, WATER_Z + 0.004)
        on_w = fz < WATER_Z + 0.02
        ok = ~on_w | (r.random(n) < 0.35 * smoothstep(0.5, 0.62, fbm(fx * 0.9, 3, seed=41)) * 2)
        scatter("fallen", [ps], np.column_stack([fx, fz])[ok], np.column_stack([r.normal(0, 0.25, (n, 2)), r.uniform(0, 6.28, n)])[ok], r.uniform(0.9, 1.6, n)[ok], 9, C_BG)

    log("Wald und Berge")
    m_need = mat.foliage("needles", {"spring": ((0.028, 0.055, 0.016), (0.050, 0.085, 0.024)), "summer": ((0.024, 0.052, 0.014), (0.042, 0.078, 0.020)),
                                     "autumn": ((0.032, 0.052, 0.016), (0.055, 0.075, 0.022)), "winter": ((0.026, 0.044, 0.020), (0.042, 0.062, 0.028))}[SEASON], 0.15, wind=0.25, snow=0.55, clump=0.0)
    far_c = {"spring": ((0.10, 0.16, 0.035), (0.19, 0.24, 0.06)), "summer": ((0.040, 0.085, 0.018), (0.075, 0.130, 0.028)),
             "autumn": ((0.42, 0.10, 0.025), (0.48, 0.26, 0.04)), "winter": ((0.10, 0.085, 0.070), (0.14, 0.12, 0.10))}[SEASON]
    m_far = mat.foliage("farleaf", far_c, 0.3, wind=0.2, snow=0.6, clump=0.0)
    ced = [hide_source(tr.cedar(f"ced{i}", 400 + i, [bark_m, m_need], h=15 + 2 * i)) for i in range(3)]
    puff = [hide_source(tr.puff_tree(f"puff{i}", 420 + i, [bark_m, m_far])) for i in range(3)]
    if SEASON == "spring":  # wilde Bergkirschen
        puff += [hide_source(tr.puff_tree(f"yama{i}", 430 + i, [bark_c, bpy.data.materials["blossom"]], h=8)) for i in range(2)]
    # Unterholz: Strauchgruppen schliessen den Mittelgrund hinter den Bäumen
    under = [hide_source(tr.puff_tree(f"under{i}", 440 + i, [bark_m, m_bush], h=8)) for i in range(3)]
    n = 2400
    ux, uy = r.uniform(-70, 70, n), 34 + 40 * r.random(n) ** 0.8
    lump = fbm(np.column_stack([ux, uy]) * 0.13, 3, seed=51)
    ok = (lump > 0.44 - 0.12 * smoothstep(46, 62, uy)) & ~((np.abs(ux - 4.8) < 17.5) & (uy < 60)) & ~((np.abs(ux + 20.5) < 8) & (uy > 66))
    ok &= ~((np.abs(ux + 8.5) < 5.5) & (uy < 43))  # offene Lichtung neben dem Tempel
    ux, uy = ux[ok], uy[ok]
    k = len(ux)
    scatter("under", under, np.column_stack([ux, uy, height(ux, uy) - 0.5]), np.column_stack([np.zeros((k, 2)), r.uniform(0, 6.28, k)]),
            r.uniform(0.18, 0.34, k) * (1 + 0.6 * smoothstep(48, 74, uy)), 12, C_BG)
    n = 5200
    fy = 68 + 147 * r.random(n) ** 1.45
    fx = r.uniform(-1.6, 1.6, n) * fy
    ok = ~((np.abs(fx + 20.5) < 11) & (fy < 88))
    fx, fy = fx[ok], fy[ok]
    is_c = r.random(len(fx)) < 0.55 + 0.35 * (fbm(np.column_stack([fx, fy]) * 0.03, 2, seed=12) - 0.5)
    fz = height(fx, fy) - 0.4 + smoothstep(120, 260, fy) * 20
    for nm, src, sel, lo, hi in (("cedars", ced, is_c, 0.50, 0.92), ("puffs", puff, ~is_c, 0.75, 1.25)):
        k = int(sel.sum())
        scatter(nm, src, np.column_stack([fx, fy, fz])[sel], np.column_stack([np.zeros((k, 2)), r.uniform(0, 6.28, k)]), r.uniform(lo, hi, k), 11, C_BG)
    mc = {"spring": ((0.055, 0.085, 0.030), (0.110, 0.125, 0.050)), "summer": ((0.035, 0.075, 0.022), (0.065, 0.105, 0.032)),
          "autumn": ((0.200, 0.090, 0.030), (0.120, 0.105, 0.035)), "winter": ((0.070, 0.075, 0.070), (0.12, 0.12, 0.11))}[SEASON]
    for i, (dist, depth, top, seed, nx, ny) in enumerate(((215, 170, 62, 3, 420, 90), (470, 330, 185, 5, 460, 110), (1080, 720, 500, 9, 520, 130), (2400, 900, 1150, 14, 520, 90))):
        X, Y = np.meshgrid(np.linspace(-1.75, 1.75, nx), np.linspace(0, 1, ny), indexing="ij")
        yy = dist + Y * depth
        xx = X * yy
        p = np.column_stack([xx.ravel(), yy.ravel()]) / dist
        env = np.sin(np.clip(Y.ravel() * 1.15, 0, 1) * math.pi / 2) ** 1.3
        sil = 0.42 + 0.95 * fbm(np.column_stack([X.ravel() * 2.1 + seed * 3.1, np.full(X.size, seed)]), 4, seed=seed)
        # Talöffnung hinter dem Tempel, damit Himmel und Silhouetten lesbar bleiben
        sil *= 1 - 0.30 * np.exp(-(((X.ravel() + 0.22) / 0.42) ** 2))
        zz = GROUND + env * top * sil * (0.55 + 0.62 * ridged(p * 3.2, 6, seed=seed)) + env * top * 0.05 * (fbm(p * 60, 3, seed=1) - 0.5)
        bb = Builder()
        bb.grid(np.stack([xx, yy, zz.reshape(xx.shape)], -1), 0, True)
        bb.build(f"mountain{i}", [mat.mountain(f"mountain{i}", mc[0], mc[1], SEASON)], C_BG)
    log("Szene fertig")


# --- Vordergrundzweige unmittelbar vor dem Fenster ----------------------------------
def build_fg():
    bark_c = mat.bark("bark_sakura", "sakura_bark", (0.42, 0.34, 0.31), 2.2, moss=0.25)
    r = np.random.default_rng(3)
    D = 4.6  # Abstand der Zweige zur Kamera
    specs = [  # Wurzel und Führungslinien in Tangens-Koordinaten (x, z, Tiefe)
        ([(-1.62, 0.62, 4.9), (-1.2, 0.505, 4.7), (-0.86, 0.455, 4.5), (-0.55, 0.415, 4.45)], (0.34, 0.075), 1500),
        ([(-1.5, 0.60, 5.4), (-1.28, 0.42, 5.2), (-1.12, 0.33, 5.0)], (0.20, 0.085), 700),
        ([(1.62, 0.66, 5.1), (1.25, 0.52, 4.9), (0.92, 0.47, 4.7), (0.72, 0.445, 4.6)], (0.28, 0.06), 1100),
        ([(1.5, 0.58, 5.6), (1.33, 0.43, 5.4)], (0.17, 0.075), 500),
    ]
    hi = SEASON == "spring"
    if SEASON == "spring":
        # Nahaufnahme: helle Blätter, dunklere Mitte, gelbe Staubbeutel, Stiele und Knospenblätter
        M = mat.Mat("petal_hi")
        m0 = M.done(M.leaf(M.mix(M.random(), (0.93, 0.74, 0.79), (0.96, 0.87, 0.90)), 0.40), wind=1.0)
        m1 = mat.foliage("petal_center", ((0.72, 0.30, 0.38), (0.75, 0.42, 0.46)), 0.3)
        m2 = mat.foliage("anther", ((0.72, 0.48, 0.10), (0.80, 0.58, 0.18)), 0.2)
        m3 = mat.foliage("pedicel", ((0.20, 0.20, 0.05), (0.30, 0.16, 0.07)), 0.3)
        src = [tr.blossom_cluster(f"hb{i}", 500 + i, [m0, m1, m2, m3], n=8, r=0.044, size=0.036, hi=True, leaves=1 if i % 2 else 0) for i in range(6)]
        per, spread, scl = 2, 0.035, 1.0
    elif SEASON == "summer":
        m = mat.foliage("cherry_leaf_hi", ((0.055, 0.125, 0.018), (0.110, 0.185, 0.032)), 0.45)
        src = [tr.leaf_cluster(f"hl{i}", 520 + i, [m], n=7, r=0.055, L=0.085, W=0.019) for i in range(5)]
        per, spread, scl = 2, 0.03, 1.0
    elif SEASON == "autumn":
        m = mat.foliage("maple_hi", ((0.62, 0.050, 0.018), (0.66, 0.200, 0.028), (0.45, 0.025, 0.02)), 0.5)
        src = [tr.maple_spray(f"hm{i}", 540 + i, [m], n=6, r=0.085, size=0.068) for i in range(5)]
        per, spread, scl = 1.4, 0.03, 1.0
    else:
        src, per, spread, scl = [], 0, 0, 1
    b = Builder()
    for o in src:
        hide_source(o)
    fp = []
    for k, (guide, (sx, sz), n) in enumerate(specs):
        G = np.array([[x * d, d, z * d] for x, z, d in guide])
        t = np.linspace(0, len(G) - 1, 30)
        i = np.minimum(t.astype(int), len(G) - 2)
        f = (t - i)[:, None]
        trunk = G[i] * (1 - f) + G[i + 1] * f
        trunk += (np.column_stack([fbm(np.column_stack([t * 2.3, np.full(30, s + k * 7.0)]), 3, seed=s) for s in (1, 2, 3)]) - 0.5) * 0.22 * (t / t.max())[:, None]
        q = r.integers(6, 30, n)
        pts = trunk[q] + np.column_stack([r.normal(0, sx * D * 0.42, n), r.normal(0, 0.42, n), r.normal(-0.10, sz * D * 0.95, n)])
        P, par = tr.grow(600 + k, trunk.tolist(), pts, step=0.045, influence=0.75, kill=0.10, iters=120, jitter=0.26, bias=(0, 0, -0.05))
        rad = tr.radii(P, par, tip=0.0021, trunk_r=0.040 - 0.006 * k)
        tr.branch_mesh(b, P, par, rad, 0, knob=0.13, flare=1.0)
        if src:
            idx = r.permutation(np.arange(len(P)))
            p, _ = tr.twig_points(P, par, rad, r, max_r=0.0052, per=max(1, int(math.ceil(per))), spread=spread, min_i=30)
            fp.append(p[r.random(len(p)) < per / math.ceil(per) * 0.55])
    b.build("fgbranch", [bark_c], C_BG)
    if src:
        fp = np.vstack(fp)
        scatter("fgflowers", src, fp, rand_rot(r, len(fp), 0.5 if SEASON == "autumn" else math.pi), r.uniform(0.85, 1.2, len(fp)) * scl, 5, C_BG)
        log("Blüten im Vordergrund:", len(fp))


# --- Kamera, Licht, Ausgabe -----------------------------------------------------------
def setup():
    cam = bpy.data.cameras.new("cam")
    co = bpy.data.objects.new("cam", cam)
    scene.collection.objects.link(co)
    co.rotation_euler = (math.pi / 2, 0, 0)
    cam.sensor_fit = "HORIZONTAL"
    cam.sensor_width = 36
    cam.lens = 36 / (2 * TX)
    cam.shift_y = ((TY0 + TY1) / 2) / (2 * TX)
    cam.clip_end = 6000
    scene.camera = co
    R = scene.render
    R.resolution_x, R.resolution_y = A.width, int(round(A.width * (TY1 - TY0) / (2 * TX) / 4) * 4)
    R.resolution_percentage = 100
    R.film_transparent = True
    R.use_persistent_data = False
    if A.crop:
        x0, x1, y0, y1 = map(float, A.crop.split(","))
        R.use_border, R.use_crop_to_border = True, True
        R.border_min_x, R.border_max_x, R.border_min_y, R.border_max_y = x0, x1, y0, y1
    if A.threads:
        R.threads_mode, R.threads = "FIXED", A.threads
    cy = scene.cycles
    cy.samples = A.samples
    cy.use_adaptive_sampling = False
    cy.max_bounces, cy.diffuse_bounces, cy.glossy_bounces = 6, 3, 2
    cy.transmission_bounces, cy.transparent_max_bounces = 3, 6
    cy.sample_clamp_indirect = 4.0
    cy.sample_clamp_direct = 12.0
    cy.caustics_reflective = cy.caustics_refractive = False
    cy.use_denoising = False
    cy.pixel_filter_type = "BLACKMAN_HARRIS"
    cy.filter_width = 1.35

    vl = scene.view_layers[0]
    vl.cycles.denoising_store_passes = True
    groups = ["sky", "morning", "noon", "sunset", "moon", "lantern"]
    for g in groups:
        vl.lightgroups.add(name=g)
    for a in ("dist", "wind", "water"):
        v = vl.aovs.add()
        v.name, v.type = a, "VALUE"

    w = bpy.data.worlds.new("w")
    scene.world = w
    w.use_nodes = True
    nt = w.node_tree
    bg = nt.nodes.get("Background") or nt.nodes.new("ShaderNodeBackground")
    # neutrales Himmelslicht: Zenit etwas dunkler als Horizont, Boden dunkel
    tc, sep, rm = nt.nodes.new("ShaderNodeTexCoord"), nt.nodes.new("ShaderNodeSeparateXYZ"), nt.nodes.new("ShaderNodeValToRGB")
    nt.links.new(tc.outputs["Generated"], sep.inputs[0])
    nt.links.new(sep.outputs[2], rm.inputs[0])
    e = rm.color_ramp.elements
    e[0].position, e[0].color = 0.0, (0.95, 0.95, 0.95, 1)
    e[1].position, e[1].color = 0.75, (0.72, 0.72, 0.72, 1)
    nt.links.new(rm.outputs[0], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = 1.0
    w.lightgroup = "sky"

    def sun(name, az, el, soft):
        """az: Grad von der Blickrichtung (0 = Gegenlicht von vorne, + = rechts)."""
        L = bpy.data.lights.new(name, "SUN")
        L.energy, L.angle = math.pi, math.radians(soft)
        o = bpy.data.objects.new(name, L)
        a, h = math.radians(az), math.radians(el)
        d = np.array([math.sin(a) * math.cos(h), math.cos(a) * math.cos(h), math.sin(h)])
        from mathutils import Vector
        o.rotation_euler = Vector(d).to_track_quat("Z", "Y").to_euler()
        o.lightgroup = name
        scene.collection.objects.link(o)

    sun("morning", 72, 17, 2.0)
    sun("noon", -128, 56, 1.0)
    sun("sunset", -62, 11, 1.6)
    sun("moon", 38, 42, 1.2)

    mat.add_data_aovs()
    for m in bpy.data.materials:  # selbstleuchtende Papierfenster gehören zur Laternengruppe
        if m.name.startswith(("shoji", "lanternpaper", "pagodapaper")):
            for o in bpy.data.objects:
                if o.type == "MESH" and any(s.material == m for s in o.material_slots):
                    o.lightgroup = "lantern"

    # Compositor: jeden Lichtpass einzeln entrauschen
    ng = bpy.data.node_groups.new("comp", "CompositorNodeTree")
    scene.compositing_node_group = ng
    rl = ng.nodes.new("CompositorNodeRLayers")
    fo = ng.nodes.new("CompositorNodeOutputFile")
    out = os.path.abspath(A.out or os.path.join(".render", f"{SEASON}_{A.layer}"))
    os.makedirs(os.path.dirname(out), exist_ok=True)
    fo.directory, fo.file_name = os.path.dirname(out), os.path.basename(out)
    fo.format.media_type = "MULTI_LAYER_IMAGE" if hasattr(fo.format, "media_type") else fo.format.file_format
    fo.format.file_format = "OPEN_EXR_MULTILAYER"
    fo.format.color_depth = "16"
    fo.format.exr_codec = "ZIP"
    fo.file_output_items.clear()
    outs = {o.name: o for o in rl.outputs}
    for g in groups:
        src = outs.get("Combined_" + g) or outs.get("Combined " + g)
        dn = ng.nodes.new("CompositorNodeDenoise")
        ng.links.new(src, dn.inputs["Image"])
        ng.links.new(outs["Denoising Albedo"], dn.inputs["Albedo"])
        ng.links.new(outs["Denoising Normal"], dn.inputs["Normal"])
        dn.inputs["HDR"].default_value = True
        fo.file_output_items.new("RGBA", g)
        ng.links.new(dn.outputs[0], fo.inputs[g])
    for s in ("dist", "wind", "water"):
        fo.file_output_items.new("FLOAT", s)
        ng.links.new(outs[s], fo.inputs[s])
    fo.file_output_items.new("FLOAT", "alpha")
    ng.links.new(outs["Alpha"], fo.inputs["alpha"])
    scene.render.use_compositing = True


(build_bg if A.layer == "bg" else build_fg)()
setup()
if A.save:
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(A.save))
log(f"Rendern: {scene.render.resolution_x}x{scene.render.resolution_y} @ {A.samples}")
bpy.ops.render.render(write_still=False)
log("fertig")
