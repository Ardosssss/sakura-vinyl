"""Baumgenerator (Space Colonization) sowie Blüten-, Blatt-, Bambus- und Nadelbaum-Bausteine."""
import hashlib
import json
import math
import os

import numpy as np
from mathutils import kdtree

from sv_common import CACHE, Builder, fbm


# --- Skelett --------------------------------------------------------------------
def crown_points(rng, n, kind, c, r, params):
    """Zufällige Anziehungspunkte im Kronenvolumen."""
    out = []
    while len(out) < n:
        p = rng.uniform(-1, 1, (n * 2, 3))
        d = np.linalg.norm(p, axis=1)
        ok = d < 1
        if kind == "umbrella":  # breite, flache Kirschkrone mit hohlem Inneren
            ok &= (p[:, 2] > -0.35 - 0.25 * (p[:, 0] ** 2 + p[:, 1] ** 2)) & (d > 0.42)
        elif kind == "layers":  # waagrechte Etagen (Ahorn)
            h = (p[:, 2] + 1) / 2 * params.get("layers", 5)
            ok &= np.abs(h - np.round(h)) < 0.17
        q = p[ok] * np.asarray(r) + np.asarray(c)
        q += (np.column_stack([fbm(q * 0.6, 2, seed=s) for s in (3, 4, 5)]) - 0.5) * params.get("lump", 1.2)
        out.extend(q.tolist())
    return np.asarray(out[:n])


def grow(seed, trunk, attractors, step=0.2, influence=2.2, kill=0.42, iters=170, jitter=0.18, bias=(0, 0, 0)):
    """Space-Colonization. trunk: vorgegebener Pfad. Liefert (Knoten, Elternindex)."""
    key = hashlib.md5(json.dumps([seed, np.round(trunk, 3).tolist(), np.round(attractors[::37], 3).tolist(),
                                  len(attractors), step, influence, kill, iters, jitter, list(bias)]).encode()).hexdigest()[:16]
    path = os.path.join(CACHE, f"tree_{key}.npz")
    if os.path.exists(path):
        z = np.load(path)
        return z["p"], z["par"]
    rng = np.random.default_rng(seed)
    P = [np.asarray(p, dtype=float) for p in trunk]
    par = [-1] + list(range(len(trunk) - 1))
    A = attractors.copy()
    alive = np.ones(len(A), bool)
    near_i = np.full(len(A), -1)
    near_d = np.full(len(A), 1e9)

    def update(start):
        """Nächste Knoten nur gegen neu hinzugekommene Knoten prüfen."""
        new = P[start:]
        kd = kdtree.KDTree(len(new))
        for i, p in enumerate(new):
            kd.insert(p, i)
        kd.balance()
        for a in np.nonzero(alive)[0]:
            _, i, d = kd.find(A[a])
            if d < near_d[a]:
                near_d[a], near_i[a] = d, start + i

    update(0)
    children = {}
    for _ in range(iters):
        alive &= near_d > kill
        sel = np.nonzero(alive & (near_d < influence))[0]
        if len(sel) == 0:
            sel = np.nonzero(alive)[0]
            if len(sel) == 0:
                break
            sel = sel[np.argsort(near_d[sel])[:6]]
        N = np.asarray(P)
        dirs = A[sel] - N[near_i[sel]]
        dirs /= np.maximum(np.linalg.norm(dirs, axis=1, keepdims=True), 1e-9)
        acc = np.zeros((len(P), 3))
        np.add.at(acc, near_i[sel], dirs)
        start = len(P)
        for i in np.unique(near_i[sel]):
            d = acc[i]
            L = np.linalg.norm(d)
            if L < 1e-6 or children.get(int(i), 0) >= 3:
                continue
            d = d / L + rng.normal(0, jitter, 3) + np.asarray(bias)
            d /= np.linalg.norm(d)
            if par[i] >= 0:
                t = P[i] - P[par[i]]
                t /= max(np.linalg.norm(t), 1e-9)
                if children.get(int(i), 0) > 0 and np.dot(t, d) > 0.93:
                    continue
                d = d + t * 0.35
                d /= np.linalg.norm(d)
            P.append(P[i] + d * step)
            par.append(int(i))
            children[int(i)] = children.get(int(i), 0) + 1
        if len(P) == start:
            break
        update(start)
    P, par = np.asarray(P), np.asarray(par)
    np.savez(path, p=P, par=par)
    return P, par


def radii(P, par, tip=0.006, exp=2.35, trunk_r=None):
    """Astdicken nach dem Pipe-Modell."""
    acc = np.zeros(len(P))
    r = np.zeros(len(P))
    for i in range(len(P) - 1, -1, -1):
        r[i] = max(acc[i], tip**exp) ** (1 / exp)
        if par[i] >= 0:
            acc[par[i]] += r[i] ** exp
    if trunk_r:
        k = math.log(trunk_r / tip) / math.log(r[0] / tip)
        r = tip * (r / tip) ** k
    return r


def branch_mesh(b, P, par, r, mat=0, min_r=0.0, knob=0.10, flare=1.5):
    """Wandelt das Skelett in durchgehende, sich verjüngende Schläuche um."""
    kids = [[] for _ in P]
    for i, p in enumerate(par):
        if p >= 0:
            kids[p].append(i)
    rng = np.random.default_rng(5)
    stack = [(0, -1)]
    while stack:
        i, parent = stack.pop()
        path, rad = ([P[parent]], [r[i]]) if parent >= 0 else ([], [])
        j = i
        while True:
            path.append(P[j])
            rad.append(r[j])
            ks = sorted(kids[j], key=lambda k: -r[k])
            if not ks:
                break
            stack.extend((k, j) for k in ks[1:])
            j = ks[0]
        if len(path) < 2 or max(rad) < min_r:
            continue
        rad = np.asarray(rad)
        if parent < 0:  # Wurzelanlauf
            rad = rad * (1 + (flare - 1) * np.exp(-np.arange(len(rad)) * 0.9))
        rad = rad * (1 + rng.normal(0, knob, len(rad)))
        R = rad.max()
        path = np.asarray(path)
        if len(path) == 2:
            path = np.array([path[0], path.mean(0), path[1]])
            rad = np.array([rad[0], rad.mean(), rad[1]])
        b.tube(path, rad, 14 if R > 0.1 else 8 if R > 0.03 else 5 if R > 0.012 else 3, mat, cap=False)


def twig_points(P, par, r, rng, max_r=0.03, per=4, spread=0.09, min_i=0):
    """Ansatzpunkte für Blüten/Blätter entlang dünner Zweige."""
    idx = np.nonzero((r < max_r) & (par >= 0))[0]
    idx = idx[idx >= min_i]
    i = np.repeat(idx, per)
    t = rng.random(len(i))[:, None]
    p = P[i] * t + P[par[i]] * (1 - t)
    d = rng.normal(0, 1, (len(i), 3))
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    return p + d * (rng.random(len(i)) ** 0.6 * spread)[:, None], P[i] - P[par[i]]


# --- Blüten und Blätter ----------------------------------------------------------
def _petal(L, W, notch=0.12, cup=0.25, nu=3, nv=4):
    """Kirschblütenblatt mit Kerbe; liegt in +X, gewölbt nach +Z."""
    v = np.linspace(0, 1, nv + 1)
    u = np.linspace(-1, 1, nu + 1)
    w = W * np.sin(np.clip(v, 0, 1) ** 0.75 * math.pi * 0.86 + 0.12)
    V = np.zeros((nu + 1, nv + 1, 3))
    for a, uu in enumerate(u):
        x = v * L * (1 - notch * (1 - abs(uu)) * v**6)
        V[a, :, 0] = x
        V[a, :, 1] = uu * w
        V[a, :, 2] = cup * L * (v**1.6) * 0.8 + 0.25 * W * uu * uu
    return V


def flower(b, c, axis, size, rng, hi=False, mats=(0, 1)):
    """Einzelne fünfblättrige Blüte mit Blickrichtung axis."""
    z = np.asarray(axis, dtype=float)
    z /= np.linalg.norm(z)
    x = np.cross(z, [0.3, 0.5, 0.8])
    x /= np.linalg.norm(x)
    M = np.column_stack([x, np.cross(z, x), z])
    cup = rng.uniform(0.12, 0.6)
    ph = rng.uniform(0, 6.28)
    for k in range(5):
        a = ph + k * 2 * math.pi / 5 + rng.normal(0, 0.06)
        V = _petal(size * 0.5 * rng.uniform(0.92, 1.05), size * 0.23, cup=cup + rng.normal(0, 0.05), nu=4 if hi else 2, nv=6 if hi else 3)
        ca, sa = math.cos(a), math.sin(a)
        R = np.array([[ca, -sa, 0], [sa, ca, 0], [0, 0, 1]])
        b.grid((V @ R.T) @ M.T + c, mats[0], True)
    # Blütenmitte
    s = size * 0.055
    b.add(np.array([[s, 0, 0], [-s * 0.5, s * 0.87, 0], [-s * 0.5, -s * 0.87, 0], [0, 0, s * 1.6]]) @ M.T + c,
          [(0, 1, 3), (1, 2, 3), (2, 0, 3)], mats[1])
    if hi:
        for _ in range(16):
            d = np.array([rng.normal(0, 0.35), rng.normal(0, 0.35), 1.0])
            d /= np.linalg.norm(d)
            tip = d * size * rng.uniform(0.17, 0.26)
            w = size * 0.006
            q = size * 0.017
            b.add(np.array([[w, 0, 0], [-w, 0, 0], tip + [w, 0, 0], tip + [-w, 0, 0]]) @ M.T + c, [(0, 1, 3, 2)], mats[1])
            b.add(np.array([[q, 0, 0], [0, q, 0], [-q, 0, 0], [0, -q, 0], [0, 0, q], [0, 0, -q]]) @ M.T + (tip @ M.T) + c,
                  [(0, 1, 4), (1, 2, 4), (2, 3, 4), (3, 0, 4), (1, 0, 5), (2, 1, 5), (3, 2, 5), (0, 3, 5)], mats[2] if len(mats) > 2 else mats[1])


def blossom_cluster(name, seed, mats, n=9, r=0.07, size=0.036, hi=False, leaves=0):
    rng = np.random.default_rng(seed)
    b = Builder()
    for i in range(n):
        z = 1 - 2 * (i + 0.5) / n
        a = i * 2.39996 + rng.uniform(-0.4, 0.4)
        d = np.array([math.sqrt(1 - z * z) * math.cos(a), math.sqrt(1 - z * z) * math.sin(a), z]) + rng.normal(0, 0.2, 3)
        d /= np.linalg.norm(d)
        c = d * r * rng.uniform(0.6, 1.05)
        flower(b, c, d + rng.normal(0, 0.25, 3), size * rng.uniform(0.88, 1.12), rng, hi)
        if hi:
            b.tube(np.array([[0, 0, 0], c * 0.55 + rng.normal(0, 0.003, 3), c * 0.98]), 0.0007, 4, 3, cap=False)
    for _ in range(leaves):
        d = rng.normal(0, 1, 3)
        d /= np.linalg.norm(d)
        leaf_blade(b, d * r * 0.4, d + [0, 0, 0.3], 0.045, 0.011, rng, 3 if hi else 1)
    return b.build(name, mats)


def leaf_blade(b, base, direction, L, W, rng, mat=0, droop=0.25, seg=4):
    """Lanzettliches Blatt."""
    d = np.asarray(direction, dtype=float)
    d /= np.linalg.norm(d)
    side = np.cross(d, [0, 0, 1.0]) + rng.normal(0, 0.25, 3)
    side -= d * np.dot(side, d)
    side /= max(np.linalg.norm(side), 1e-6)
    up = np.cross(side, d)
    t = np.linspace(0, 1, seg + 1)
    w = W * np.sin(np.clip(t * 0.94 + 0.06, 0, 1) ** 0.8 * math.pi)
    mid = base + d * (t * L)[:, None] - np.array([0, 0, 1.0]) * (droop * L * t**2)[:, None]
    V = np.stack([mid - side * w[:, None] + up * (w * 0.35)[:, None], mid, mid + side * w[:, None] + up * (w * 0.35)[:, None]])
    b.grid(V, mat, True)


def maple_leaf(b, c, normal, size, rng, mat=0):
    """Siebenlappiges Ahornblatt."""
    z = np.asarray(normal, dtype=float)
    z /= np.linalg.norm(z)
    x = np.cross(z, rng.normal(0, 1, 3))
    x /= np.linalg.norm(x)
    M = np.column_stack([x, np.cross(z, x), z])
    ang = np.radians([-128, -82, -40, 0, 40, 82, 128])
    ln = np.array([0.42, 0.74, 0.95, 1.0, 0.95, 0.74, 0.42])
    pts = [[-0.12, 0, 0]]
    for i, (a, l) in enumerate(zip(ang, ln)):
        if i:
            am = (a + ang[i - 1]) / 2
            pts.append([0.30 * math.cos(am), 0.30 * math.sin(am), 0.02])
        for da, k in ((-0.13, 0.62), (0, 1.0), (0.13, 0.62)):
            pts.append([l * k * math.cos(a + da), l * k * math.sin(a + da), -0.16 * l * k * k])
    V = np.array(pts) * size * 0.5
    b.add(np.vstack([V, [[0, 0, 0.02 * size]]]) @ M.T + c,
          [(len(V), i, (i + 1) % len(V)) for i in range(len(V))], mat)


def maple_spray(name, seed, mats, n=16, r=0.2, size=0.065):
    """Waagrechter Laubfächer – typisch für Fächerahorn."""
    rng = np.random.default_rng(seed)
    b = Builder()
    for _ in range(n):
        a, q = rng.uniform(0, 6.283), math.sqrt(rng.random()) * r
        maple_leaf(b, np.array([q * math.cos(a), q * math.sin(a), rng.normal(0, 0.03) - q * 0.25]),
                   [rng.normal(0, 0.4), rng.normal(0, 0.4), 1], size * rng.uniform(0.75, 1.2), rng)
    return b.build(name, mats)


def leaf_cluster(name, seed, mats, n=14, r=0.13, L=0.075, W=0.017):
    rng = np.random.default_rng(seed)
    b = Builder()
    for _ in range(n):
        d = rng.normal(0, 1, 3)
        d /= np.linalg.norm(d)
        leaf_blade(b, d * r * rng.uniform(0.1, 0.8), d + [0, 0, 0.15], L * rng.uniform(0.7, 1.2), W, rng, droop=0.5)
    return b.build(name, mats)


# --- Bambus ----------------------------------------------------------------------
def bamboo(name, seed, mats, h=11.0):
    """mats = [Halm, Laub]"""
    rng = np.random.default_rng(seed)
    b = Builder()
    n = 30
    t = np.linspace(0, 1, n * 3 + 1)
    lean, a = rng.uniform(0.6, 1.9), rng.uniform(0, 6.28)
    path = np.column_stack([lean * t**2.4 * math.cos(a), lean * t**2.4 * math.sin(a), h * t - lean * 0.35 * t**4])
    rad = 0.045 * (1 - t) ** 0.55 + 0.004
    rad[::3] *= 1.16  # Knoten
    b.tube(path, rad, 9, 0, cap=False)
    for k in range(int(n * 0.30), n):
        base = path[k * 3]
        for _ in range(rng.integers(2, 5)):
            az, L = rng.uniform(0, 6.28), rng.uniform(0.6, 1.7) * (1.15 - 0.55 * k / n)
            d = np.array([math.cos(az), math.sin(az), 0.75])
            s = np.linspace(0, 1, 6)[:, None]
            bp = base + d * s * L - np.array([0, 0, 1.0]) * (s**2) * L * 0.75
            b.tube(bp, np.linspace(0.006, 0.0015, 6), 3, 0, cap=False)
            for _ in range(int(58 * L)):
                q = rng.uniform(0.2, 1)
                i = min(int(q * 5), 4)
                p = bp[i] + (bp[i + 1] - bp[i]) * (q * 5 - i)
                dd = d * 0.6 + rng.normal(0, 0.55, 3) + [0, 0, -0.55]
                leaf_blade(b, p, dd, rng.uniform(0.09, 0.17), 0.009, rng, 1, droop=0.35, seg=2)
    return b.build(name, mats)


# --- Nadel- und Fernbäume ----------------------------------------------------------
def cedar(name, seed, mats, h=16.0, dense=1.0):
    """Japanische Zeder (Sugi): schmaler Kegel mit hängenden Zweigbüscheln. mats=[Rinde, Nadeln]"""
    rng = np.random.default_rng(seed)
    b = Builder()
    b.tube(np.array([[0, 0, 0], [0.05, 0, h * 0.5], [0, 0.03, h]]), [0.26 * h / 16, 0.16 * h / 16, 0.02], 7, 0)
    m = int(420 * dense)
    zz = np.sort(rng.random(m)) ** 0.85 * 0.86 + 0.13
    for z in zz:
        R = h * 0.17 * (1 - z) ** 0.72 * rng.uniform(0.7, 1.15) + 0.12
        a = rng.uniform(0, 6.28)
        d = np.array([math.cos(a), math.sin(a), 0.0])
        s = np.array([-d[1], d[0], 0.0])
        for q in np.arange(0.25, 1.05, 0.25):
            c = np.array([0, 0, z * h]) + d * R * q + np.array([0, 0, 0.18 * R * q - 0.42 * R * q * q])
            for _ in range(3):
                w = R * rng.uniform(0.16, 0.34)
                o = c + rng.normal(0, 0.10 * R + 0.02, 3)
                tilt = np.array([0, 0, rng.uniform(-0.9, -0.1)])
                p0, p1, p2 = o - s * w * 0.6, o + s * w * 0.6 + rng.normal(0, 0.05, 3), o + (d + tilt) * w * 1.7
                b.add(np.array([p0, p1, p2, o + (d * 0.6 + [0, 0, 0.35]) * w]), [(0, 1, 2), (0, 1, 3)], 1)
    return b.build(name, mats)


def puff_tree(name, seed, mats, h=9.0, leaf=0.20, n=5200):
    """Laubbaum für die Ferne: Kronenballen aus echten Blattflächen. mats=[Rinde, Laub]"""
    rng = np.random.default_rng(seed)
    b = Builder()
    b.tube(np.array([[0, 0, 0], [0.1, 0, h * 0.35], [0.0, 0.1, h * 0.6]]), [0.22, 0.15, 0.05], 6, 0)
    k = 11
    cc = np.column_stack([rng.normal(0, 0.24 * h, k), rng.normal(0, 0.24 * h, k), h * rng.uniform(0.45, 0.86, k)])
    rr = h * rng.uniform(0.13, 0.22, k)
    i = rng.integers(0, k, n)
    d = rng.normal(0, 1, (n, 3))
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    d[:, 2] = np.where(d[:, 2] < -0.4, -d[:, 2], d[:, 2])
    p = cc[i] + d * (rr[i] * rng.uniform(0.72, 1.06, n))[:, None]
    u = np.cross(d, rng.normal(0, 1, (n, 3)))
    u /= np.linalg.norm(u, axis=1, keepdims=True)
    w = np.cross(d, u) + d * rng.normal(0, 0.45, (n, 1))
    s = (leaf * rng.uniform(0.6, 1.3, n))[:, None]
    V = np.stack([p - u * s * 0.5, p + w * s * 0.6, p + u * s * 0.5, p - w * s * 0.6], 1).reshape(-1, 3)
    b.add(V, (np.arange(n * 4).reshape(-1, 4)).tolist(), 1)
    return b.build(name, mats)


def grass_tuft(name, seed, mats, n=26, h=0.07, r=0.05, w=0.0022):
    rng = np.random.default_rng(seed)
    b = Builder()
    for _ in range(n):
        a, q = rng.uniform(0, 6.28), rng.random() * r
        base = np.array([q * math.cos(a), q * math.sin(a), 0])
        d = np.array([math.cos(a) * 0.4, math.sin(a) * 0.4, 1.0]) + rng.normal(0, 0.18, 3)
        L = h * rng.uniform(0.5, 1.2)
        side = np.array([-math.sin(a), math.cos(a), 0]) * w
        mid, tip = base + d * L * 0.55, base + d * L + np.array([d[0], d[1], -0.35]) * L * 0.35
        b.add(np.array([base - side, base + side, mid + side * 0.8, mid - side * 0.8, tip]), [(0, 1, 2, 3), (3, 2, 4)], 0)
    return b.build(name, mats)
