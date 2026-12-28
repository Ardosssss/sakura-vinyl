"""Tempel, Pagode, BogenbrÃ¼cke und Steinlaternen â€“ vollstÃ¤ndig prozedural modelliert."""
import math

import numpy as np

from sv_common import Builder

# Materialindizes der GebÃ¤ude
WOOD, PLASTER, TILE, PAPER, STONE, GOLD, WOOD2 = range(7)


def roof(b, W, D, eave_z, rise, skirt=None, lift=0.55, pitch=0.27, tile_amp=0.055, thick=0.16, curve=1.55,
         hole=None, c=(0, 0)):
    """Geschwungenes Kawara-Dach.

    W, D: GrundflÃ¤che inkl. DachÃ¼berstand. skirt: Tiefe des umlaufenden Walmteils bei
    Irimoya-DÃ¤chern (None = Zelt-/Walmdach). hole=(w,d): obere Ã–ffnung eines Pultdachkranzes.
    """
    run = D / 2 if hole is None else (D - hole[1]) / 2
    run_x = run if hole is None else (W - hole[0]) / 2

    def height(t):  # konkaves Profil: flach an der Traufe, steil am First
        return eave_z + rise * (0.42 * t + 0.58 * t**curve)

    def corner(s, t):  # Ecken schwingen nach oben
        return lift * np.abs(s) ** 5 * (1 - t) ** 2

    def tiles(u):  # Rundziegel (Marugawara) und Rinnen dazwischen
        f = (u / pitch) % 1.0
        r = np.abs(f - 0.5) * 2
        return tile_amp * np.where(r < 0.52, np.sqrt(np.maximum(0, 1 - (r / 0.52) ** 2)), -0.10 * np.sin((r - 0.52) / 0.48 * math.pi))

    def face(width, depth_run, top_half, axis, sign):
        """DachflÃ¤che; axis 0: vorne/hinten, 1: Seiten."""
        nu = int(width / pitch * 7)
        courses = max(4, int(math.hypot(depth_run, rise) / 0.24))
        u = np.linspace(-width / 2, width / 2, nu)
        t = np.repeat(np.linspace(0, 1, courses + 1), 2)[1:-1]
        t[1::2] -= 0.0012
        step = np.tile([0.0, 0.028], courses)[: len(t)]
        U, T = np.meshgrid(u, t, indexing="ij")
        lim = width / 2 + (top_half - width / 2) * T  # Grat begrenzt die Breite
        Uc = np.clip(U, -lim, lim)
        z = height(T) + corner(Uc / np.maximum(lim, 1e-6), T) + tiles(Uc) + (0.028 - step)[None, :] * (tile_amp / 0.055)
        off = -(sign) * (-1) * 0  # nur zur Lesbarkeit: Versatz erfolgt unten
        dist = (D / 2 if axis == 0 else W / 2) - T * depth_run + off
        if axis == 0:
            V = np.stack([Uc * sign * -1, np.full_like(Uc, 0) + dist * sign, z], -1)
        else:
            V = np.stack([dist * sign, Uc * sign, z], -1)
        V[..., 0] += c[0]
        V[..., 1] += c[1]
        b.grid(V, TILE, smooth=False)
        # Traufkante und Dachuntersicht
        s = np.linspace(-1, 1, 41)
        ez = eave_z + lift * np.abs(s) ** 5
        for k, (d0, d1, z0, z1, m) in enumerate(((0.0, 0.0, 0.02, -thick, TILE), (0.0, 0.02, -thick, -thick, WOOD))):
            half = width / 2
            depth0 = (D / 2 if axis == 0 else W / 2)
            A = np.stack([s * half, np.full(41, depth0 - d0), ez + z0], -1)
            B = np.stack([s * half, np.full(41, depth0 - d1), ez + z1], -1)
            Q = np.stack([A, B], 1)
            if axis == 0:
                Q = np.stack([Q[..., 0] * -sign, Q[..., 1] * sign, Q[..., 2]], -1)
            else:
                Q = np.stack([Q[..., 1] * sign, Q[..., 0] * sign, Q[..., 2]], -1)
            Q[..., 0] += c[0]
            Q[..., 1] += c[1]
            b.grid(Q, m, smooth=False)

    if skirt is None:
        top_x = max(W / 2 - run, 0) if hole is None else hole[0] / 2
        top_y = 0 if hole is None else hole[1] / 2
        for sg in (1, -1):
            face(W, run, top_x, 0, sg)
            face(D, run_x if hole is not None else run, top_y, 1, sg)
        ridge_half = top_x
        hips = [(W / 2, D / 2, 0.0, top_x, top_y, 1.0)]
    else:
        # Irimoya: umlaufender Walm bis skirt, darÃ¼ber Satteldach mit Giebel
        ts = skirt / run
        xg = W / 2 - skirt
        for sg in (1, -1):
            # Vorder-/RÃ¼ckseite: Breite lÃ¤uft bis zum Walm zu, danach konstant
            nu = int(W / pitch * 7)
            courses = int(math.hypot(run, rise) / 0.24)
            u = np.linspace(-W / 2, W / 2, nu)
            t = np.repeat(np.linspace(0, 1, courses + 1), 2)[1:-1]
            t[1::2] -= 0.0012
            step = np.tile([0.0, 0.028], courses)[: len(t)]
            U, T = np.meshgrid(u, t, indexing="ij")
            over = 0.55  # DachÃ¼berstand am Giebel
            lim = np.where(T < ts, W / 2 - T * run, xg + over * np.clip((T - ts) / 0.04, 0, 1))
            Uc = np.clip(U, -lim, lim)
            z = height(T) + corner(Uc / lim, T) + tiles(Uc) + (0.028 - step)[None, :] * (tile_amp / 0.055)
            V = np.stack([Uc * -sg + c[0], (D / 2 - T * run) * sg + c[1], z], -1)
            b.grid(V, TILE, smooth=False)
            # Seitlicher Walm
            nv = int(D / pitch * 7)
            uu = np.linspace(-D / 2, D / 2, nv)
            cs = max(3, int(courses * ts))
            tt = np.repeat(np.linspace(0, ts, cs + 1), 2)[1:-1]
            tt[1::2] -= 0.0012
            st = np.tile([0.0, 0.028], cs)[: len(tt)]
            U, T = np.meshgrid(uu, tt, indexing="ij")
            lim = D / 2 - T * run
            Uc = np.clip(U, -lim, lim)
            z = height(T) + corner(Uc / lim, T) + tiles(Uc) + (0.028 - st)[None, :] * (tile_amp / 0.055)
            b.grid(np.stack([(W / 2 - T * run) * sg + c[0], Uc * sg + c[1], z], -1), TILE, smooth=False)
            # Giebeldreieck mit Gitter und Ortgang (Hafu)
            yy = np.linspace(-(D / 2 - skirt), D / 2 - skirt, 41)
            top = height(1 - np.abs(yy) / (D / 2) * (D / 2) / run) - 0.10
            G = np.stack([np.stack([np.full(41, xg * sg), yy, np.full(41, height(ts) - 0.05)], -1),
                          np.stack([np.full(41, xg * sg), yy, np.maximum(top, height(ts) - 0.05)], -1)], 1)
            G[..., 0] += c[0]
            G[..., 1] += c[1]
            b.grid(G, WOOD2, smooth=False)
            for k in range(1, 40, 3):
                hh = max(top[k] - height(ts), 0.02)
                b.box((xg * sg + 0.04 * sg + c[0], yy[k] + c[1], height(ts) + hh / 2), (0.06, 0.09, hh), WOOD)
            for side in (1, -1):
                q = np.linspace(0, 1, 16)
                yb = side * (D / 2 - skirt * 0.9) * (1 - q)
                zb = height(1 - np.abs(yb) / run) + 0.02
                P = np.column_stack([np.full(16, (xg + over + 0.02) * sg) + c[0], yb + c[1], zb])
                _sweep(b, P, 0.10, 0.34, WOOD)
                _sweep(b, P + [0, 0, 0.16], 0.24, 0.16, TILE)
            b.box(((xg + over + 0.09) * sg + c[0], c[1], height(1.0) - 0.42), (0.07, 0.42, 0.60), GOLD, taper=0.4)
            # Traufe
            s = np.linspace(-1, 1, 61)
            ez = eave_z + lift * np.abs(s) ** 5
            for width, dep, ax in ((W, D / 2, 0), (D, W / 2, 1)):
                A = np.stack([s * width / 2, np.full(61, dep), ez + 0.03], -1)
                B = np.stack([s * width / 2, np.full(61, dep - 0.03), ez - thick], -1)
                Q = np.stack([A, B], 1)
                Q = np.stack([Q[..., 0] * -sg + c[0], Q[..., 1] * sg + c[1], Q[..., 2]], -1) if ax == 0 else \
                    np.stack([Q[..., 1] * sg + c[0], Q[..., 0] * sg + c[1], Q[..., 2]], -1)
                b.grid(Q, TILE, smooth=False)
        ridge_half = xg + over * 0.92
        hips = [(W / 2, D / 2, 0.0, xg, D / 2 - skirt, ts)]
        # absteigende Grate auf der DachflÃ¤che
        for sx in (1, -1):
            for sy in (1, -1):
                q = np.linspace(ts * 0.98, 0.97, 14)
                P = np.column_stack([np.full(14, sx * xg * 0.985) + c[0], sy * (D / 2 - q * run) + c[1], height(q) + 0.13])
                _sweep(b, P, 0.24, 0.26, TILE)
                _onigawara(b, P[0] + [0, sy * 0.1, 0.05], 0.36)

    # Gratlinien
    for (x0, y0, t0, x1, y1, t1) in hips:
        for sx in (1, -1):
            for sy in (1, -1):
                q = np.linspace(0, 1, 26)
                T = t0 + (t1 - t0) * q
                z = height(T) + lift * (1 - T) ** 2 + 0.10
                P = np.column_stack([sx * (x0 + (x1 - x0) * q) + c[0], sy * (y0 + (y1 - y0) * q) + c[1], z])
                _sweep(b, P[1:], 0.24, 0.24, TILE)
                _onigawara(b, P[1] + [0, 0, 0.06], 0.34)

    # Dachuntersicht mit doppelter Sparrenlage
    for sg in (1, -1):
        for width, dep, ax in ((W, D / 2, 0), (D, W / 2, 1)):
            n = int(width / 0.30)
            inner = 2.1
            for i in range(n):
                s = -1 + 2 * (i + 0.5) / n
                u = s * width / 2
                zc = eave_z + lift * abs(s) ** 5
                L = min(inner, max(width / 2 - abs(u), 0.12) + 0.35)
                slope = 0.30
                for (l0, zo, h) in ((0.06, -thick - 0.04, 0.085), (0.75, -thick - 0.12, 0.10)):
                    if L <= l0 + 0.1:
                        continue
                    ln = L - l0
                    ym = dep - l0 - ln / 2
                    ang = math.atan(slope)
                    zz = zc + zo + (l0 + ln / 2) * slope - lift * abs(s) ** 5 * (l0 + ln / 2) / inner * 0.8
                    ca, sa = math.cos(ang), math.sin(ang)
                    if ax == 0:
                        R = np.array([[1, 0, 0], [0, ca, sa * sg], [0, -sa * sg, ca]])
                        b.box((u * -sg + c[0], ym * sg + c[1], zz), (0.085, ln, h), WOOD, tilt=R)
                    else:
                        R = np.array([[ca, 0, sa * sg], [0, 1, 0], [-sa * sg, 0, ca]])
                        b.box((ym * sg + c[0], u * sg + c[1], zz), (ln, 0.085, h), WOOD, tilt=R)
            # Verschalung
            s = np.linspace(-1, 1, 61)
            ez = eave_z + lift * np.abs(s) ** 5 - thick
            io = np.minimum(inner, 1e9)
            A = np.stack([s * width / 2, np.full(61, dep - 0.02), ez], -1)
            B = np.stack([s * (width / 2 - io), np.full(61, dep - io), np.full(61, eave_z - thick + io * 0.30)], -1)
            Q = np.stack([A, B], 1)
            Q = np.stack([Q[..., 0] * -sg + c[0], Q[..., 1] * sg + c[1], Q[..., 2]], -1) if ax == 0 else \
                np.stack([Q[..., 1] * sg + c[0], Q[..., 0] * sg + c[1], Q[..., 2]], -1)
            b.grid(Q, WOOD2, smooth=False, flip=True)

    # First
    if hole is None and ridge_half > 0.3:
        x = np.linspace(-ridge_half, ridge_half, 24)
        zr = height(1.0) + 0.18 * (np.abs(x) / ridge_half) ** 3
        P = np.column_stack([x + c[0], np.full(24, c[1]), zr + 0.16])
        _sweep(b, P, 0.42, 0.50, TILE)
        _sweep(b, P + [0, 0, 0.33], 0.30, 0.18, TILE, round_top=True)
        for sx in (1, -1):
            _onigawara(b, np.array([sx * (ridge_half + 0.05) + c[0], c[1], height(1.0) + 0.55]), 0.8, along_x=True)
    return height(1.0)


def _sweep(b, P, w, h, mat, round_top=False):
    """Rechteckprofil entlang eines Pfads, immer senkrecht ausgerichtet."""
    P = np.asarray(P, dtype=float)
    T = np.gradient(P, axis=0)
    S = np.column_stack([-T[:, 1], T[:, 0], np.zeros(len(P))])
    S /= np.maximum(np.linalg.norm(S, axis=1, keepdims=True), 1e-9)
    if round_top:
        a = np.linspace(0, math.pi, 7)
        prof = [(math.cos(q) * w / 2, math.sin(q) * h) for q in a]
    else:
        prof = [(w / 2, -h / 2), (w / 2, h * 0.32), (w * 0.28, h / 2), (-w * 0.28, h / 2), (-w / 2, h * 0.32), (-w / 2, -h / 2)]
    V = np.stack([P + S * u + np.array([0, 0, 1.0]) * v for u, v in prof], 1)
    b.grid(V, mat, smooth=False)
    k = len(prof)
    b.add(V[0], [tuple(range(k))], mat)
    b.add(V[-1], [tuple(range(k - 1, -1, -1))], mat)


def _onigawara(b, p, s, along_x=False):
    """Firstziegel: stilisierte, abgestufte Endplatte."""
    d = (0.22 * s, 0.9 * s, 0.75 * s) if along_x else (0.6 * s, 0.6 * s, 0.6 * s)
    b.box(p, d, TILE, taper=0.72)
    b.box(np.asarray(p) + [0, 0, d[2] * 0.62], (d[0] * 0.8, d[1] * 0.42, d[2] * 0.5), TILE, taper=0.35)


def _columns(b, xs, ys, z0, z1, r, mat=WOOD):
    for x in xs:
        for y in ys:
            b.lathe([(r * 1.35, z0), (r * 1.35, z0 + 0.10), (r, z0 + 0.12), (r, z1 - 0.12), (r * 0.9, z1)], (x, y, 0), 14, mat)
            b.lathe([(r * 1.9, z0 - 0.06), (r * 1.6, z0 + 0.03)], (x, y, 0), 14, STONE)


def _bracket(b, x, y, z, s=1.0, nx=0, ny=-1):
    """Konsolengruppe (TokyÅ) unter der Traufe."""
    for lvl, (w, out) in enumerate(((0.55, 0.0), (0.95, 0.22), (1.35, 0.46))):
        zz = z + lvl * 0.23 * s
        ox, oy = nx * out * s, ny * out * s
        lx, ly = (w * s, 0.15 * s) if ny else (0.15 * s, w * s)
        b.box((x + ox, y + oy, zz + 0.05 * s), (lx, ly, 0.11 * s), WOOD, taper=1.0)
        for k in (-1, 0, 1):
            dx, dy = (k * w * s * 0.42, 0) if ny else (0, k * w * s * 0.42)
            b.box((x + ox + dx, y + oy + dy, zz + 0.155 * s), (0.19 * s, 0.19 * s, 0.10 * s), WOOD, taper=1.3)
        if lvl:
            b.box((x + ox / 2, y + oy / 2, zz - 0.03 * s), (0.13 * s + abs(ox), 0.13 * s + abs(oy), 0.12 * s), WOOD)


def _wall_bays(b, xs, y, z0, z1, kinds, facing=-1, axis=0):
    """Wandfelder zwischen SÃ¤ulen: d=TÃ¼r, s=Shoji, r=Gitterfenster, p=Putz."""

    def bx(u, v, z, su, sv, sz, m):
        b.box((u, v, z) if axis == 0 else (v, u, z), (su, sv, sz) if axis == 0 else (sv, su, sz), m)

    H = z1 - z0
    for i, kind in enumerate(kinds):
        a, c = xs[i] + 0.16, xs[i + 1] - 0.16
        w, m = c - a, (a + c) / 2
        bx(m, y, z0 + 0.10, w, 0.16, 0.20, WOOD)
        bx(m, y, z1 - 0.42, w, 0.16, 0.16, WOOD)
        bx(m, y - facing * 0.02, z1 - 0.17, w, 0.06, 0.34, PLASTER)
        zb, zt = z0 + 0.20, z1 - 0.50
        h = zt - zb
        if kind == "p":
            bx(m, y - facing * 0.02, (zb + zt) / 2, w, 0.06, h, PLASTER)
            bx(m, y, zb + h * 0.5, w, 0.10, 0.12, WOOD)
        elif kind == "s":
            bx(m, y - facing * 0.03, (zb + zt) / 2, w, 0.03, h, PAPER)
            for k in range(1, 9):
                bx(a + w * k / 9, y, (zb + zt) / 2, 0.026 if k not in (3, 6) else 0.09, 0.05, h, WOOD)
            for k in range(1, 9):
                bx(m, y, zb + h * k / 9, w, 0.04, 0.026, WOOD)
            bx(m, y + facing * 0.01, zb + h * 0.11, w, 0.05, h * 0.22, WOOD2)
        elif kind == "r":
            bx(m, y - facing * 0.02, (zb + zt) / 2, w, 0.06, h, PLASTER)
            ww = w * 0.72
            bx(m, y - facing * 0.005, zb + h * 0.56, ww, 0.05, h * 0.56, PAPER)
            for k in range(13):
                bx(m - ww / 2 + ww * k / 12, y + facing * 0.03, zb + h * 0.56, 0.055, 0.07, h * 0.56, WOOD)
            for q in (0.27, 0.85):
                bx(m, y + facing * 0.04, zb + h * q, ww + 0.16, 0.10, 0.10, WOOD)
        elif kind == "d":
            for sd in (-1, 1):
                dm, dw = m + sd * w / 4, w / 2 - 0.03
                bx(dm, y - facing * 0.03, (zb + zt) / 2, dw, 0.05, h, WOOD2)
                bx(dm, y - facing * 0.012, zb + h * 0.70, dw * 0.84, 0.03, h * 0.46, PAPER)
                for k in range(8):
                    bx(dm - dw * 0.42 + dw * 0.84 * k / 7, y + facing * 0.012, zb + h * 0.70, 0.024, 0.03, h * 0.46, WOOD)
                for k in range(7):
                    bx(dm, y + facing * 0.012, zb + h * (0.48 + 0.44 * k / 6), dw * 0.84, 0.03, 0.022, WOOD)
                for q in (0.02, 0.24, 0.45, 0.95):
                    bx(dm, y + facing * 0.02, zb + h * q, dw, 0.05, 0.10, WOOD)
                bx(m + sd * 0.06, y + facing * 0.04, zb + h * 0.38, 0.05, 0.03, 0.16, GOLD)


def _railing(b, W, D, z, h=0.62, gap=0.0):
    """Umlaufendes GelÃ¤nder (KÅran); gap = Ã–ffnung vorne."""
    for sg in (1, -1):
        for ax, L, dep in ((0, W, D / 2), (1, D, W / 2)):
            segs = [(-L / 2 - 0.2, L / 2 + 0.2)]
            if ax == 0 and sg == -1 and gap:
                segs = [(-L / 2 - 0.2, -gap / 2), (gap / 2, L / 2 + 0.2)]
            for s0, s1 in segs:
                for zz, t in ((h, 0.085), (h * 0.62, 0.05), (h * 0.12, 0.07)):
                    c = ((s0 + s1) / 2, dep * sg, z + zz)
                    b.box(c if ax == 0 else (c[1], c[0], c[2]), (s1 - s0, t, t) if ax == 0 else (t, s1 - s0, t), WOOD)
                n = max(2, int((s1 - s0) / 1.15))
                for i in range(n + 1):
                    u = s0 + 0.2 + (s1 - s0 - 0.4) * i / n
                    p = (u, dep * sg, z + h * 0.54) if ax == 0 else (dep * sg, u, z + h * 0.54)
                    b.box(p, (0.10, 0.10, h * 1.12), WOOD)
                    if i in (0, n):
                        b.lathe([(0.07, 0), (0.10, 0.05), (0.09, 0.12), (0.02, 0.20)], (p[0], p[1], z + h * 1.10), 10, GOLD)


def temple(mats, coll, loc, rot, winter=False):
    """Zweigeschossige Haupthalle mit Irimoya-Dach."""
    b = Builder()
    amp = 0.028 if winter else 0.055
    W, D = 15.0, 10.0
    # Steinsockel mit Treppe
    b.box((0, 0, 0.45), (W + 4.2, D + 4.2, 0.9), STONE)
    b.box((0, 0, 0.95), (W + 4.5, D + 4.5, 0.14), STONE)
    for i in range(6):
        b.box((0, -(D / 2 + 2.25) - 0.36 * i - 0.18, 0.92 - 0.075 - 0.153 * i), (4.6, 0.38, 0.153), STONE)
    for sx in (1, -1):
        b.box((sx * 2.5, -(D / 2 + 3.2), 0.52), (0.36, 2.4, 0.5), STONE, tilt=np.array([[1, 0, 0], [0, 0.94, 0.34], [0, -0.34, 0.94]]).T)
    z0 = 1.02
    # Erdgeschoss
    xs = np.array([-7.2, -4.6, -1.9, 1.9, 4.6, 7.2])
    ys = np.array([-4.7, -1.6, 1.6, 4.7])
    _columns(b, xs, [ys[0], ys[-1]], z0, z0 + 3.5, 0.20)
    _columns(b, [xs[0], xs[-1]], ys[1:-1], z0, z0 + 3.5, 0.20)
    _wall_bays(b, xs, ys[0] + 0.02, z0, z0 + 3.5, "rsdsr", -1)
    _wall_bays(b, xs, ys[-1] - 0.02, z0, z0 + 3.5, "ppppp", 1)
    _wall_bays(b, ys, xs[-1] - 0.02, z0, z0 + 3.5, "rpr", 1, axis=1)
    _wall_bays(b, ys, xs[0] + 0.02, z0, z0 + 3.5, "rpr", -1, axis=1)
    for q, t in ((3.42, 0.24), (3.62, 0.18)):
        for sg in (1, -1):
            b.box((0, sg * 4.7, z0 + q), (15.0, t, 0.17), WOOD)
            b.box((sg * 7.2, 0, z0 + q), (t, 9.8, 0.17), WOOD)
    for x in np.concatenate([xs, (xs[1:] + xs[:-1]) / 2]):
        _bracket(b, x, -4.75, z0 + 3.72, 0.92)
        _bracket(b, x, 4.75, z0 + 3.72, 0.92, ny=1)
    for y in np.concatenate([ys, (ys[1:] + ys[:-1]) / 2]):
        for sx in (1, -1):
            _bracket(b, sx * 7.25, y, z0 + 3.72, 0.92, nx=sx, ny=0)
    # unterer Dachkranz
    roof(b, W + 5.6, D + 5.4, z0 + 4.35, 1.95, lift=0.75, tile_amp=amp, hole=(12.4, 7.6))
    # Obergeschoss
    z1 = z0 + 6.05
    b.box((0, 0, z1 + 0.05), (13.6, 8.8, 0.22), WOOD)
    b.box((0, 0, z1 - 0.35), (12.7, 7.9, 0.7), WOOD2)
    _railing(b, 13.2, 8.4, z1 + 0.16)
    xu = np.array([-5.6, -3.4, -1.3, 1.3, 3.4, 5.6])
    yu = np.array([-3.2, 0.0, 3.2])
    _columns(b, xu, [yu[0], yu[-1]], z1 + 0.15, z1 + 2.55, 0.17)
    _columns(b, [xu[0], xu[-1]], [0], z1 + 0.15, z1 + 2.55, 0.17)
    _wall_bays(b, xu, yu[0] + 0.02, z1 + 0.15, z1 + 2.55, "rsdsr", -1)
    _wall_bays(b, xu, yu[-1] - 0.02, z1 + 0.15, z1 + 2.55, "ppppp", 1)
    _wall_bays(b, yu, xu[-1] - 0.02, z1 + 0.15, z1 + 2.55, "rr", 1, axis=1)
    _wall_bays(b, yu, xu[0] + 0.02, z1 + 0.15, z1 + 2.55, "rr", -1, axis=1)
    for sg in (1, -1):
        b.box((0, sg * 3.2, z1 + 2.62), (11.7, 0.22, 0.17), WOOD)
        b.box((sg * 5.6, 0, z1 + 2.62), (0.22, 6.8, 0.17), WOOD)
    for x in np.concatenate([xu, (xu[1:] + xu[:-1]) / 2]):
        _bracket(b, x, -3.25, z1 + 2.76, 0.95)
        _bracket(b, x, 3.25, z1 + 2.76, 0.95, ny=1)
    for y in (-3.2, -1.6, 0, 1.6, 3.2):
        for sx in (1, -1):
            _bracket(b, sx * 5.65, y, z1 + 2.76, 0.95, nx=sx, ny=0)
    roof(b, 18.2, 13.2, z1 + 3.42, 4.5, skirt=2.9, lift=0.95, tile_amp=amp, curve=1.7)
    return b.build("temple", mats, coll, loc, (0, 0, rot))


def pagoda(mats, coll, loc, rot, winter=False, tiers=5):
    b = Builder()
    amp = 0.028 if winter else 0.055
    b.box((0, 0, 0.5), (9.6, 9.6, 1.0), STONE)
    z = 1.0
    for t in range(tiers):
        w = 6.0 - 0.55 * t
        h = 3.3 if t == 0 else 2.15
        xs = np.linspace(-w / 2, w / 2, 4)
        if t:
            b.box((0, 0, z + 0.02), (w + 1.7, w + 1.7, 0.18), WOOD)
            _railing(b, w + 1.45, w + 1.45, z + 0.1, 0.5)
        _columns(b, xs, [xs[0], xs[-1]], z, z + h, 0.16)
        _columns(b, [xs[0], xs[-1]], xs[1:-1], z, z + h, 0.16)
        for sg in (-1, 1):
            _wall_bays(b, xs, sg * w / 2, z, z + h, "rdr", sg)
            _wall_bays(b, xs, sg * w / 2, z, z + h, "rdr", sg, axis=1)
            for x in np.linspace(-w / 2, w / 2, 5):
                _bracket(b, x, sg * (w / 2 + 0.03), z + h + 0.02, 0.9, ny=sg)
                _bracket(b, sg * (w / 2 + 0.03), x, z + h + 0.02, 0.9, nx=sg, ny=0)
        R = w + 5.0
        last = t == tiers - 1
        roof(b, R, R, z + h + 0.72, 2.7 if last else 1.32, lift=0.62, tile_amp=amp,
             hole=None if last else (w - 0.7, w - 0.7), curve=1.6)
        z += h + (0.72 + 2.7 if last else 0.72 + 1.32) + 0.05
    # SÅrin (Spitze) mit neun Ringen
    b.box((0, 0, z + 0.2), (0.9, 0.9, 0.5), GOLD)
    b.lathe([(0.09, z), (0.08, z + 7.2), (0.02, z + 7.6)], seg=10, mat=GOLD)
    b.lathe([(0.55, z + 0.45), (0.50, z + 0.75), (0.15, z + 0.95)], seg=16, mat=GOLD)
    for i in range(9):
        r = 0.62 - 0.03 * i
        zz = z + 1.4 + i * 0.44
        b.lathe([(r * 0.55, zz), (r, zz), (r, zz + 0.10), (r * 0.55, zz + 0.10)], seg=18, mat=GOLD, cap=False)
    b.lathe([(0.02, z + 6.0), (0.22, z + 6.3), (0.05, z + 6.6), (0.16, z + 6.85), (0.01, z + 7.2)], seg=12, mat=GOLD)
    return b.build("pagoda", mats, coll, loc, (0, 0, rot))


def bridge(mats, coll, loc, rot, L=7.4, W=1.9, rise=1.15):
    """BogenbrÃ¼cke (Soribashi). mats = [Lackholz, Naturholz, Metall]"""
    b = Builder()

    def z(x):
        return rise * (1 - (2 * x / L) ** 2)

    n = 44
    for i in range(n):  # einzelne Bohlen
        x = -L / 2 + L * (i + 0.5) / n
        a = math.atan(-8 * rise * x / L**2)
        ca, sa = math.cos(a), math.sin(a)
        b.box((x, 0, z(x)), (L / n * 0.93, W, 0.06), 1, tilt=np.array([[ca, 0, -sa], [0, 1, 0], [sa, 0, ca]]))
    x = np.linspace(-L / 2 - 0.15, L / 2 + 0.15, 40)
    for sy in (1, -1):
        P = np.column_stack([x, np.full(40, sy * W * 0.42), z(x) - 0.17])
        _sweep(b, P, 0.17, 0.26, 0)
        yr = sy * (W / 2 + 0.03)
        posts = np.linspace(-L / 2 + 0.12, L / 2 - 0.12, 8)
        for i, px in enumerate(posts):
            big = i in (0, len(posts) - 1)
            h = 1.02 if big else 0.86
            r = 0.085 if big else 0.055
            b.lathe([(r, z(px) - 0.28), (r, z(px) + h)], (px, yr, 0), 12, 0)
            if big:  # Giboshi (Zwiebelknauf)
                q = z(px) + h
                b.lathe([(0.10, q), (0.105, q + 0.05), (0.075, q + 0.08), (0.105, q + 0.15), (0.085, q + 0.22), (0.012, q + 0.32)],
                        (px, yr, 0), 14, 2)
        for h, w, t in ((0.82, 0.095, 0.09), (0.50, 0.055, 0.075), (0.16, 0.055, 0.075)):
            _sweep(b, np.column_stack([x[1:-1], np.full(38, yr), z(x[1:-1]) + h]), w, t, 0)
    for px in (-L * 0.24, L * 0.24):  # Pfeiler im Wasser
        for sy in (1, -1):
            b.lathe([(0.10, -1.3), (0.10, z(px) - 0.15)], (px, sy * W * 0.36, 0), 12, 0)
        b.box((px, 0, z(px) - 0.42), (0.13, W * 0.98, 0.13), 0)
    return b.build("bridge", mats, coll, loc, (0, 0, rot))


def lantern_kasuga(mats, coll, loc, rot=0.0, s=1.0):
    """Hohe Steinlaterne. mats = [Stein, Lichtpapier]"""
    b = Builder()
    h6 = math.pi / 6
    b.lathe([(0.36, 0), (0.36, 0.10), (0.30, 0.13), (0.24, 0.22), (0.15, 0.26)], seg=6, smooth=False, phase=h6)
    b.lathe([(0.125, 0.24), (0.115, 0.55), (0.14, 0.60), (0.14, 0.65), (0.115, 0.70), (0.125, 1.02)], seg=18)
    b.lathe([(0.14, 1.0), (0.20, 1.08), (0.30, 1.14), (0.30, 1.22), (0.20, 1.25)], seg=6, smooth=False, phase=h6)
    for k in range(6):
        a = k * math.pi / 3 + h6
        b.box((0.165 * math.cos(a), 0.165 * math.sin(a), 1.40), (0.055, 0.055, 0.32), 0, rot=a)
    b.lathe([(0.148, 1.25), (0.148, 1.55)], seg=6, mat=1, smooth=False, phase=h6)
    b.lathe([(0.19, 1.53), (0.20, 1.58)], seg=6, smooth=False, phase=h6)
    n = 5
    prof = [(0.44 - 0.36 * (t / n) ** 0.72, 1.585 + 0.30 * (t / n) ** 1.6 + (0.03 if t == 0 else 0)) for t in range(n + 1)]
    b.lathe([(0.20, 1.575), (0.43, 1.60)] + prof, seg=6, smooth=False, phase=h6)
    b.lathe([(0.07, 1.86), (0.10, 1.92), (0.085, 1.99), (0.075, 2.02), (0.095, 2.08), (0.07, 2.17), (0.005, 2.25)], seg=14)
    ob = b.build("lantern", mats, coll, loc, (0, 0, rot))
    ob.scale = (s, s, s)
    return ob


def lantern_yukimi(mats, coll, loc, rot=0.0, s=1.0):
    """Schneelaterne (Yukimi-dÅrÅ) mit breitem Dach auf geschwungenen Beinen."""
    b = Builder()
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        P = np.array([[0.40, 0.0], [0.385, 0.14], [0.30, 0.30], [0.19, 0.39]])
        b.tube(np.column_stack([P[:, 0] * math.cos(a), P[:, 0] * math.sin(a), P[:, 1]]), [0.062, 0.055, 0.06, 0.075], 8)
    b.lathe([(0.24, 0.36), (0.33, 0.40), (0.33, 0.47), (0.22, 0.50)], seg=6, smooth=False)
    for k in range(6):
        a = k * math.pi / 3
        b.box((0.17 * math.cos(a), 0.17 * math.sin(a), 0.61), (0.05, 0.05, 0.24), 0, rot=a)
    b.lathe([(0.15, 0.50), (0.15, 0.72)], seg=6, mat=1, smooth=False)
    prof = [(0.60 - 0.50 * (t / 6) ** 0.8, 0.755 + 0.25 * (t / 6) ** 1.35) for t in range(7)]
    b.lathe([(0.20, 0.72), (0.585, 0.735)] + prof, seg=24)
    b.lathe([(0.07, 0.99), (0.095, 1.04), (0.07, 1.10), (0.09, 1.15), (0.005, 1.25)], seg=14)
    ob = b.build("lantern", mats, coll, loc, (0, 0, rot))
    ob.scale = (s, s, s)
    return ob
