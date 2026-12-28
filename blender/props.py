"""Modelliert alle Innenraum-Objekte und exportiert public/models/props.glb.

Koordinaten wie zur Laufzeit (Y oben, Blick nach -Z); Umrechnung nach Blender: (x, -z, y).
Alle beweglichen Teile sind eigene Knoten mit korrektem Drehpunkt:
  platter, record, armYaw > armPitch, knobSpeed, btnStart, btnStop, led, lampShade …
Die Umgebungsverdeckung wird mit Cycles in Vertexfarben gebacken.
"""
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

import sv_trees as tr  # noqa: E402
from sv_common import ROOT, Builder, reset_scene  # noqa: E402

OUT = os.path.join(ROOT, "public", "models")
os.makedirs(OUT, exist_ok=True)
scene = reset_scene()
rng = np.random.default_rng(9)

MATS = {}


def M(name, color=(0.5, 0.5, 0.5), rough=0.5, metal=0.0):
    if name not in MATS:
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        p = m.node_tree.nodes["Principled BSDF"]
        p.inputs["Base Color"].default_value = (*color, 1)
        p.inputs["Roughness"].default_value = rough
        p.inputs["Metallic"].default_value = metal
        MATS[name] = m
    return MATS[name]


def v(x, y, z):
    """Laufzeit-Koordinaten -> Blender"""
    return (x, -z, y)


def empty(name, pos, parent=None):
    o = bpy.data.objects.new(name, None)
    scene.collection.objects.link(o)
    o.location = pos
    if parent:
        o.parent = parent
    return o


def finish(o, name, parent=None, bevel=0.0, seg=3, loc=None, ao=True, angle=35):
    o.name = name
    if loc is not None:
        o.location = loc
    if parent:
        o.parent = parent
    if bevel:
        b = o.modifiers.new("bevel", "BEVEL")
        b.width, b.segments, b.limit_method, b.angle_limit = bevel, seg, "ANGLE", math.radians(30)
        b.harden_normals = False
    bpy.context.view_layer.objects.active = o
    for ob in bpy.context.selected_objects:
        ob.select_set(False)
    o.select_set(True)
    if bevel:
        bpy.ops.object.modifier_apply(modifier="bevel")
    bpy.ops.object.shade_auto_smooth(angle=math.radians(angle)) if hasattr(bpy.ops.object, "shade_auto_smooth") else bpy.ops.object.shade_smooth_by_angle(angle=math.radians(angle))
    for md in list(o.modifiers):
        bpy.ops.object.modifier_apply(modifier=md.name)
    o["ao"] = ao
    return o


def box_uv(o, scale=1.0, grain="x", offset=(0, 0)):
    """Metrische UVs (1 UV = 1 m / scale); Maserung entlang der angegebenen Laufzeit-Achse."""
    me = o.data
    uv = me.uv_layers.get("UVMap") or me.uv_layers.new(name="UVMap")
    ax = {"x": 0, "z": 1, "y": 2}[grain]
    for p in me.polygons:
        n = np.abs(np.array(p.normal))
        drop = int(np.argmax(n))
        axes = [i for i in (0, 1, 2) if i != drop]
        if ax in axes:
            u, w = ax, [i for i in axes if i != ax][0]
        else:
            u, w = axes
        for li in p.loop_indices:
            c = me.vertices[me.loops[li].vertex_index].co
            uv.data[li].uv = (c[u] * scale + offset[0] + 0.37 * drop, c[w] * scale + offset[1] + 0.21 * drop)


def rounded_rect(w, d, r, n=6):
    pts = []
    for cx, cy, a0 in ((w / 2 - r, d / 2 - r, 0), (-w / 2 + r, d / 2 - r, 90), (-w / 2 + r, -d / 2 + r, 180), (w / 2 - r, -d / 2 + r, 270)):
        for i in range(n + 1):
            a = math.radians(a0 + 90 * i / n)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def prism(b, outline, z0, z1, mat=0, inset_top=0.0):
    P = np.asarray(outline)
    n = len(P)
    c = P.mean(0)
    T = c + (P - c) * (1 - inset_top)
    V = np.vstack([np.column_stack([P, np.full(n, z0)]), np.column_stack([T, np.full(n, z1)])])
    b.add(V, [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)] + [tuple(range(n - 1, -1, -1)), tuple(range(n, 2 * n))], mat)


# ------------------------------------------------------------------ Plattenspieler
DECK = dict(x=0.0, z=-0.12, w=0.46, d=0.36, top=0.108, sx=-0.055, sz=0.0, platter=0.1345, spindle=0.147, ax=0.158, az=-0.098, ay=0.1555, L=0.2425)


def turntable():
    root = empty("deck", v(DECK["x"], 0, DECK["z"]))
    w, d, top = DECK["w"], DECK["d"], DECK["top"]
    # Zarge: Nussbaum mit Gehrungsfuge und zurückgesetztem Sockel
    b = Builder()
    prism(b, rounded_rect(w, d, 0.012), 0.030, top - 0.006)
    o = finish(b.build("p", [M("walnut")]), "plinth", root, 0.0022, 4)
    box_uv(o, 1.0, "x")
    b = Builder()
    prism(b, rounded_rect(w - 0.022, d - 0.022, 0.010), 0.022, 0.0302)
    finish(b.build("p", [M("black", (0.012, 0.012, 0.013), 0.55)]), "plinthBase", root)
    # Deckplatte aus gebürstetem Aluminium mit feiner Schattenfuge
    b = Builder()
    prism(b, rounded_rect(w - 0.010, d - 0.010, 0.009), top - 0.0065, top)
    o = finish(b.build("p", [M("aluTop", (0.62, 0.60, 0.57), 0.34, 1.0)]), "topPlate", root, 0.0011, 3)
    box_uv(o, 1.0, "x")
    # Gummifüsse mit Metallring
    b = Builder()
    for fx in (-1, 1):
        for fz in (-1, 1):
            c = (fx * (w / 2 - 0.052), fz * (d / 2 - 0.052), 0)
            b.lathe([(0.021, 0.0), (0.0225, 0.0015), (0.0225, 0.008), (0.0195, 0.011), (0.0195, 0.014)], c, 28, 0)
            b.lathe([(0.0225, 0.0141), (0.0235, 0.015), (0.0235, 0.021), (0.0225, 0.022)], c, 32, 1)
    finish(b.build("p", [M("rubber", (0.02, 0.02, 0.02), 0.82), M("chrome", (0.80, 0.80, 0.80), 0.12, 1.0)]), "feet", root)

    # Plattenteller: Aluminiumring mit Stroboskoppunkten, Gummimatte mit Ringen
    pl = empty("platter", v(DECK["sx"], 0, DECK["sz"]), root)
    b = Builder()
    z0, z1 = top + 0.0035, DECK["platter"] - 0.0035
    b.lathe([(0.128, z0), (0.1505, z0), (0.1522, z0 + 0.0012), (0.1522, z1 - 0.0016), (0.1508, z1), (0.1455, z1), (0.1450, z1 - 0.0012), (0.004, z1 - 0.0012)], seg=180, cap=False)
    o = finish(b.build("p", [M("aluPlatter", (0.74, 0.73, 0.71), 0.26, 1.0)]), "platterBody", pl, angle=25)
    b = Builder()
    for row, (n, zz, s) in enumerate(((132, z0 + 0.0048, 0.0021), (120, z0 + 0.0092, 0.0021), (108, z0 + 0.0136, 0.0021))):
        for i in range(n):
            a = 2 * math.pi * i / n
            b.box((0.1523 * math.cos(a), 0.1523 * math.sin(a), zz), (0.0009, 0.0034, s), 0, rot=a)
    finish(b.build("p", [M("strobe", (0.045, 0.045, 0.045), 0.6)]), "platterDots", pl)
    prof = [(0.1445, z1 - 0.0012), (0.1445, z1 + 0.0028)]
    for r in np.arange(0.1405, 0.055, -0.0072):  # erhabene Ringe der Gummimatte
        prof += [(r + 0.0026, DECK["platter"] - 0.0002), (r - 0.0012, DECK["platter"] - 0.0002), (r - 0.0020, DECK["platter"] - 0.0013), (r - 0.0036, DECK["platter"] - 0.0013)]
    prof += [(0.0545, DECK["platter"] - 0.0002), (0.0535, DECK["platter"] - 0.0020), (0.0045, DECK["platter"] - 0.0020)]
    b = Builder().lathe(prof, seg=160, cap=False)
    finish(b.build("p", [M("rubber")]), "mat", pl, angle=30)
    b = Builder()
    s = DECK["spindle"]
    b.lathe([(0.0060, DECK["platter"] - 0.0022), (0.0060, DECK["platter"] - 0.0008), (0.00355, DECK["platter"]), (0.00355, s - 0.003), (0.0026, s - 0.0008), (0.0008, s)], seg=28)
    finish(b.build("p", [M("chrome")]), "spindle", pl)

    # Tonarmbasis
    ax, az, ay = DECK["ax"], DECK["az"], DECK["ay"]
    b = Builder()
    c = (ax, -az, 0)
    b.lathe([(0.0375, top), (0.0375, top + 0.0045), (0.0362, top + 0.006), (0.031, top + 0.006), (0.0305, top + 0.0052), (0.026, top + 0.0052)], c, 72, 0)
    b.lathe([(0.0212, top + 0.004), (0.0212, top + 0.019), (0.0200, top + 0.0205), (0.0090, top + 0.0208), (0.0090, top + 0.026)], c, 56, 1)
    # Höhenverstellring mit Rändelung
    for i in range(64):
        a = 2 * math.pi * i / 64
        b.box((c[0] + 0.0216 * math.cos(a), c[1] + 0.0216 * math.sin(a), top + 0.010), (0.0012, 0.0011, 0.007), 1, rot=a)
    finish(b.build("p", [M("aluDark", (0.30, 0.29, 0.28), 0.32, 1.0), M("alu", (0.78, 0.77, 0.75), 0.22, 1.0)]), "armBase", root)
    # Armablage und Lifthebel
    b = Builder()
    rx, rz = ax, az + 0.128
    b.lathe([(0.0085, top), (0.0085, top + 0.002), (0.0036, top + 0.004), (0.0036, ay - 0.0105)], (rx, -rz, 0), 20, 0)
    b.box((rx, -rz, ay - 0.0095), (0.019, 0.0085, 0.0040), 1)
    b.box((rx + 0.0082, -rz, ay - 0.0035), (0.0026, 0.0085, 0.012), 1)
    b.box((rx - 0.0082, -rz, ay - 0.0060), (0.0026, 0.0085, 0.007), 1)
    b.lathe([(0.0068, top), (0.0068, top + 0.011), (0.0058, top + 0.0125)], (ax + 0.032, -(az + 0.047), 0), 24, 0)
    b.tube(np.array([[ax + 0.032, -(az + 0.047), top + 0.010], [ax + 0.041, -(az + 0.062), top + 0.0165], [ax + 0.044, -(az + 0.074), top + 0.0185]]), [0.0014, 0.0014, 0.0014], 10, 0)
    b.lathe([(0.0001, -0.0033), (0.0030, -0.0016), (0.0034, 0), (0.0030, 0.0016), (0.0001, 0.0033)], (ax + 0.044, -(az + 0.076), top + 0.0187), 14, 2)
    finish(b.build("p", [M("chrome"), M("black"), M("rubber")]), "armRest", root, 0.0004, 2)

    # Tonarm: armYaw dreht um die Hochachse, armPitch hebt um das Lager
    yaw = empty("armYaw", v(ax, ay, az), root)
    b = Builder()
    b.lathe([(0.0088, -0.024), (0.0088, -0.013), (0.0125, -0.0115), (0.0125, -0.0085), (0.0060, -0.0080)], seg=36)
    for sx in (-1, 1):  # Kardanbügel
        b.box((sx * 0.0148, 0, -0.0005), (0.0034, 0.0150, 0.0210), 0)
        # Lagerschrauben, waagrecht nach aussen
        b.tube(np.array([[sx * 0.0163, 0, 0.0005], [sx * 0.0191, 0, 0.0005], [sx * 0.0199, 0, 0.0005]]), [0.0044, 0.0044, 0.0030], 18, 1)
    b.box((0, 0, -0.0100), (0.0330, 0.0150, 0.0034), 0)
    finish(b.build("p", [M("alu"), M("chrome")]), "armYoke", yaw, 0.0006, 2)
    pitch = empty("armPitch", (0, 0, 0), yaw)
    L = DECK["L"]
    # S-förmiges Tonarmrohr, zeigt in Ruhe nach +Z (Blender: -Y)
    t = np.linspace(0, 1, 60)
    head = L - 0.03453
    path = np.column_stack([0.0115 * np.sin(np.clip((t - 0.12) / 0.80, 0, 1) * 2 * math.pi) * (0.55 + 0.45 * t), -t * head, -0.00195 * t])
    b = Builder()
    b.tube(path, np.interp(t, [0, 0.06, 0.08, 0.93, 0.94, 1], [0.0062, 0.0062, 0.0047, 0.0047, 0.0058, 0.0058]), 26, 0)
    b.box((0, 0.002, 0), (0.0190, 0.0190, 0.0125), 1)
    b.tube(np.array([[0, 0.010, 0], [0, 0.030, 0], [0, 0.064, 0]]), [0.0048, 0.0046, 0.0046], 22, 0)
    b.tube(np.array([[0, 0.0315, 0], [0, 0.0325, 0], [0, 0.0370, 0], [0, 0.0375, 0]]), [0.0125, 0.0136, 0.0136, 0.0128], 48, 2)
    b.tube(np.array([[0, 0.0385, 0], [0, 0.0395, 0], [0, 0.0590, 0], [0, 0.0605, 0]]), [0.0130, 0.0144, 0.0144, 0.0128], 48, 1)
    for i in range(48):
        a = 2 * math.pi * i / 48
        b.box((0.0144 * math.cos(a), 0.0490, 0.0144 * math.sin(a)), (0.0009, 0.0150, 0.0009), 1, tilt=np.array([[math.cos(a), 0, -math.sin(a)], [0, 1, 0], [math.sin(a), 0, math.cos(a)]]))
    finish(b.build("p", [M("chrome"), M("aluDark"), M("black")]), "armTube", pitch, angle=40)
    # Headshell, Tonabnehmer, Nadel – um 23° gekröpft wie bei echten S-Armen
    hs = empty("headshell", (path[-1][0], path[-1][1], path[-1][2]), pitch)
    hs.rotation_euler = (0, 0, math.radians(-21))
    b = Builder()
    out = np.array([(-0.0060, 0.002), (0.0060, 0.002), (0.0092, -0.010), (0.0092, -0.034), (0.0066, -0.039), (-0.0066, -0.039), (-0.0092, -0.034), (-0.0092, -0.010)])
    prism(b, out[::-1], 0.0012, 0.0034, 0)
    b.box((0, -0.0225, -0.0045), (0.0150, 0.0250, 0.0112), 1)
    b.box((0, -0.0225, -0.0108), (0.0130, 0.0200, 0.0020), 2)
    b.tube(np.array([[0, -0.0270, -0.0105], [0, -0.0345, -0.0138], [0, -0.0368, -0.0147]]), [0.0007, 0.0005, 0.0004], 8, 0)
    b.lathe([(0.0001, -0.0172), (0.0005, -0.0158), (0.0007, -0.0142)], (0, -0.0366, 0), 8, 0)
    for sx in (-1, 1):
        b.lathe([(0.0016, 0.0034), (0.0016, 0.0048), (0.0007, 0.0052)], (sx * 0.0055, -0.0200, 0), 14, 0)
    b.tube(np.array([[0.0092, -0.030, 0.0024], [0.0150, -0.033, 0.0032], [0.0205, -0.034, 0.0060]]), [0.0012, 0.0011, 0.0009], 8, 0)
    for k, sx in enumerate((-0.0045, -0.0015, 0.0015, 0.0045)):
        b.tube(np.array([[sx, 0.002, 0.0004], [sx * 1.2, -0.004, -0.0012], [sx, -0.0100, -0.0030]]), 0.00045, 6, 3 + (k % 2))
    finish(b.build("p", [M("chrome"), M("cart", (0.10, 0.018, 0.016), 0.28), M("black"), M("wireR", (0.55, 0.05, 0.04), 0.5), M("wireG", (0.05, 0.25, 0.10), 0.5)]), "cartridge", hs, 0.0005, 2)
    # Abstand Drehpunkt–Nadel für die Laufzeit-Kinematik
    stylus = Matrix.Translation(hs.location) @ hs.rotation_euler.to_matrix().to_4x4() @ Vector((0, -0.0366, -0.0172))

    # Bedienelemente vorne
    zf = d / 2 - 0.036
    for name, x in (("btnStart", -0.196), ("btnStop", -0.158)):
        b = Builder()
        prism(b, rounded_rect(0.031, 0.021, 0.003), top - 0.002, top + 0.0045, 0, 0.03)
        b2 = finish(b.build("p", [M("alu")]), name, None, 0.0009, 3)
        b2.parent, b2.location = root, (0, 0, 0)
        b2.data.transform(Matrix.Translation((x, -zf, 0)))
        b = Builder()
        prism(b, rounded_rect(0.0345, 0.0245, 0.004), top + 0.0001, top + 0.0010)
        b2 = finish(b.build("p", [M("black")]), name + "Frame", root)
        b2.data.transform(Matrix.Translation((x, -zf, 0)))
    kn = empty("knobSpeed", v(0.112, top, zf - 0.004), root)
    b = Builder()
    b.lathe([(0.0155, 0.0005), (0.0155, 0.0105), (0.0147, 0.0118), (0.0110, 0.0121), (0.0106, 0.0115), (0.0001, 0.0115)], seg=64)
    for i in range(48):
        a = 2 * math.pi * i / 48
        b.box((0.0156 * math.cos(a), 0.0156 * math.sin(a), 0.0055), (0.0010, 0.0010, 0.0090), 0, rot=a)
    b.box((0, -0.0088, 0.0118), (0.0012, 0.0062, 0.0006), 1)
    finish(b.build("p", [M("aluDark"), M("ivory", (0.80, 0.74, 0.62), 0.5)]), "knobBody", kn)
    b = Builder()  # Skalenstriche 33 / 45
    for a, l in ((-38, 0.005), (0, 0.003), (38, 0.005)):
        q = math.radians(a)
        b.box((0.112 + 0.0215 * math.sin(q), -(zf - 0.004) - 0.0215 * math.cos(q), top + 0.0002), (0.0010, l, 0.0004), 0, rot=q)
    for i in range(7):  # Tonhöhenregler
        b.box((0.196, -0.055 - 0.0125 * i, top + 0.0002), (0.010 if i == 3 else 0.006, 0.0007, 0.0004), 0)
    finish(b.build("p", [M("black")]), "scale", root)
    b = Builder()
    b.box((0.181, -0.0925, top + 0.0003), (0.0060, 0.086, 0.0008), 1)
    b.box((0.181, -0.0925, top + 0.0045), (0.0170, 0.0110, 0.0085), 0, taper=0.88)
    b.box((0.181, -0.0925, top + 0.0088), (0.0135, 0.0010, 0.0006), 1)
    finish(b.build("p", [M("alu"), M("black")]), "pitch", root, 0.0006, 2)
    b = Builder()
    b.lathe([(0.0052, top), (0.0052, top + 0.0014), (0.0040, top + 0.0020)], (-0.112, -zf, 0), 28, 0)
    finish(b.build("p", [M("chrome")]), "ledRing", root)
    b = Builder()
    b.lathe([(0.0036, top + 0.0010), (0.0034, top + 0.0022), (0.0022, top + 0.0030), (0.0001, top + 0.0033)], (-0.112, -zf, 0), 24, 0)
    finish(b.build("p", [M("led", (0.9, 0.35, 0.1), 0.3)]), "led", root, ao=False)
    # kleine Plakette
    b = Builder()
    b.box((0, -d / 2 - 0.0006, 0.062), (0.060, 0.0014, 0.011), 0)
    finish(b.build("p", [M("brass", (0.66, 0.46, 0.20), 0.32, 1.0)]), "badge", root, 0.0004, 2)
    return stylus


# ------------------------------------------------------------------ Schallplatte
def record():
    b = Builder()
    R, h = 0.1505, 0.0022
    prof = [(0.0036, 0.0), (0.0500, 0.0), (0.0505, 0.00035), (0.1465, 0.00035), (0.1490, 0.0), (0.1502, 0.0004), (R, h / 2), (0.1502, h - 0.0004), (0.1490, h), (0.1465, h - 0.00035),
            (0.0505, h - 0.00035), (0.0500, h), (0.0036, h), (0.0036, 0.0)]
    b.lathe(prof, seg=200, cap=False)
    o = b.build("record", [M("vinyl", (0.012, 0.012, 0.013), 0.22)])
    # UV: Radius in v, Winkel in u – für Rillen-Shader und Etikett
    me = o.data
    uv = me.uv_layers.new(name="UVMap")
    for l in me.loops:
        c = me.vertices[l.vertex_index].co
        uv.data[l.index].uv = (0.5 + c.x / 0.2, 0.5 + c.y / 0.2)
    finish(o, "record", None, ao=False, angle=20)


# ------------------------------------------------------------------ Albumständer
def stand():
    """Schlanker Holzständer: zwei gebogene Wangen, Auflage und Rückstrebe."""
    root = empty("stand", (0, 0, 0))
    b = Builder()
    lean = 0.14
    for sx in (-0.092, 0.092):
        prof = []  # Seitenprofil in (z nach vorne, y)
        outer = [(0.052, 0.0), (0.056, 0.012), (0.050, 0.030), (0.034, 0.0315), (0.022, 0.030), (0.0145, 0.036), (-0.004, 0.150), (-0.016, 0.232), (-0.026, 0.236), (-0.034, 0.228),
                 (-0.030, 0.150), (-0.042, 0.070), (-0.088, 0.020), (-0.100, 0.006), (-0.096, 0.0), (-0.070, 0.0), (-0.052, 0.020), (-0.020, 0.024), (0.010, 0.016), (0.024, 0.0)]
        for i in range(len(outer)):  # Catmull-Rom-Glättung
            p0, p1, p2, p3 = (np.array(outer[(i + k) % len(outer)]) for k in (-1, 0, 1, 2))
            for f in np.linspace(0, 1, 5)[:-1]:
                prof.append(0.5 * (2 * p1 + (p2 - p0) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f**2 + (3 * p1 - p0 - 3 * p2 + p3) * f**3))
        P = np.array(prof)
        n, th = len(P), 0.016
        V = np.vstack([np.column_stack([np.full(n, sx - th / 2), -P[:, 0], P[:, 1]]), np.column_stack([np.full(n, sx + th / 2), -P[:, 0], P[:, 1]])])
        b.add(V, [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)] + [tuple(range(n - 1, -1, -1)), tuple(range(n, 2 * n))], 0)
    b.box((0, 0.016, 0.150), (0.170, 0.010, 0.020), 0)
    b.box((0, 0.060, 0.040), (0.170, 0.014, 0.018), 0)
    b.box((0, -0.0335, 0.0245), (0.236, 0.036, 0.0145), 0)  # Auflage
    b.box((0, -0.0545, 0.0350), (0.236, 0.0065, 0.0190), 0)  # vordere Lippe
    o = finish(b.build("p", [M("standWood")]), "standBody", root, 0.0016, 3, angle=40)
    box_uv(o, 1.0, "x")


# ------------------------------------------------------------------ Tischlampe (Andon)
def lamp():
    root = empty("lamp", (0, 0, 0))
    W, H = 0.150, 0.300
    b = Builder()
    prism(b, rounded_rect(W + 0.030, W + 0.030, 0.006), 0.0, 0.020)
    for sx in (-1, 1):
        for sy in (-1, 1):
            b.box((sx * W / 2, sy * W / 2, H / 2 + 0.018), (0.0105, 0.0105, H), 0)
    for z, t in ((0.030, 0.009), (H + 0.010, 0.011), (0.112, 0.0045), (0.205, 0.0045)):
        for s in (-1, 1):
            b.box((0, s * W / 2, z), (W, 0.0065 if t < 0.006 else 0.010, t), 0)
            b.box((s * W / 2, 0, z), (0.0065 if t < 0.006 else 0.010, W, t), 0)
    for k in (-1, 1):
        for s in (-1, 1):
            b.box((k * W / 6, s * W / 2, H / 2 + 0.018), (0.0045, 0.0065, H - 0.02), 0)
            b.box((s * W / 2, k * W / 6, H / 2 + 0.018), (0.0065, 0.0045, H - 0.02), 0)
    prism(b, rounded_rect(W + 0.022, W + 0.022, 0.004), H + 0.018, H + 0.0255)
    b.box((0, 0, H + 0.0300), (0.060, 0.060, 0.009), 0, taper=0.9)
    o = finish(b.build("p", [M("darkWood")]), "lampFrame", root, 0.0012, 3)
    box_uv(o, 1.0, "y")
    b = Builder()
    q = W / 2 - 0.0035
    n = 14
    for a in range(4):  # leicht gewölbtes Washi-Papier
        u, z = np.meshgrid(np.linspace(-q, q, n), np.linspace(0.028, H + 0.012, n * 2), indexing="ij")
        dd = q + 0.0008 * np.sin(u * 90 + a) * np.sin(z * 60)
        ca, sa = math.cos(a * math.pi / 2), math.sin(a * math.pi / 2)
        V = np.stack([u * ca + dd * sa, u * sa - dd * ca, z], -1)
        U = np.stack([(u / q + 1) / 2, z / H], -1)
        b.grid(V, 0, True, uvs=U)
    finish(b.build("p", [M("washi", (0.86, 0.79, 0.66), 0.85)]), "lampShade", root, ao=False)


# ------------------------------------------------------------------ Teetasse, Untersetzer, Bonsai
def cup():
    root = empty("cup", (0, 0, 0))
    b = Builder()
    b.lathe([(0.046, 0.0), (0.050, 0.0015), (0.0505, 0.006), (0.048, 0.0085), (0.0005, 0.0080)], seg=64)
    o = finish(b.build("p", [M("standWood")]), "coaster", root, angle=30)
    box_uv(o, 1.0, "x")
    b = Builder()
    a = np.arange(96) / 96 * 2 * math.pi
    prof = [(0.0190, 0.0085), (0.0205, 0.0090), (0.0205, 0.0125), (0.0225, 0.0140), (0.0300, 0.0190), (0.0345, 0.0280), (0.0362, 0.0420), (0.0368, 0.0600), (0.0366, 0.0720), (0.0355, 0.0735), (0.0343, 0.0722),
            (0.0341, 0.0600), (0.0335, 0.0420), (0.0315, 0.0290), (0.0250, 0.0200), (0.0005, 0.0180)]
    rings = []
    for k, (r, z) in enumerate(prof):  # handgedreht: minimale Unregelmässigkeit
        rr = r * (1 + 0.006 * np.sin(a * 3 + 0.7) + 0.004 * np.sin(a * 7 + z * 90) + 0.004 * math.sin(k * 2.1))
        rings.append(np.column_stack([rr * np.cos(a), rr * np.sin(a), np.full(96, z)]))
    f = [(i * 96 + j, i * 96 + (j + 1) % 96, (i + 1) * 96 + (j + 1) % 96, (i + 1) * 96 + j) for i in range(len(prof) - 1) for j in range(96)]
    b.add(np.concatenate(rings), f, 0, smooth=True)
    finish(b.build("p", [M("ceramic", (0.23, 0.27, 0.25), 0.24)]), "cupBody", root, angle=50)
    b = Builder()
    b.lathe([(0.0342, 0.0612), (0.0336, 0.0608), (0.0002, 0.0608)], seg=64, cap=False)
    finish(b.build("p", [M("tea", (0.16, 0.15, 0.02), 0.05)]), "tea", root, ao=False)


def bonsai():
    root = empty("bonsai", (0, 0, 0))
    b = Builder()  # flache Schale auf vier Füssen
    P = rounded_rect(0.250, 0.170, 0.030, 8)
    n = len(P)
    A = np.asarray(P)
    rows = [(0.88, 0.012), (0.93, 0.020), (0.975, 0.040), (0.985, 0.048), (1.03, 0.049), (1.03, 0.055), (0.945, 0.055), (0.930, 0.045)]
    V = np.vstack([np.column_stack([A * s, np.full(n, z)]) for s, z in rows])
    b.add(V, [(i * n + j, i * n + (j + 1) % n, (i + 1) * n + (j + 1) % n, (i + 1) * n + j) for i in range(len(rows) - 1) for j in range(n)] + [tuple(range(n - 1, -1, -1))], 0)
    for sx in (-1, 1):
        for sy in (-1, 1):
            b.box((sx * 0.088, sy * 0.054, 0.006), (0.034, 0.022, 0.0125), 0, taper=1.15)
    finish(b.build("p", [M("glaze", (0.045, 0.085, 0.105), 0.30)]), "pot", root, 0.0012, 2, angle=40)
    b = Builder()
    X, Y = np.meshgrid(np.linspace(-0.116, 0.116, 50), np.linspace(-0.077, 0.077, 34), indexing="ij")
    from sv_common import fbm
    Z = 0.047 + 0.016 * np.exp(-((X + 0.02) ** 2 + Y**2) / 0.004) + 0.007 * (fbm(np.column_stack([X.ravel() * 40, Y.ravel() * 40]), 3, seed=4) - 0.4).reshape(X.shape)
    b.grid(np.stack([X, Y, Z], -1), 0, True)
    finish(b.build("p", [M("moss", (0.075, 0.115, 0.022), 0.95)]), "soil", root)
    # Kiefer mit geschwungenem Stamm (Moyogi) und Wolkenpolstern
    t = np.linspace(0, 1, 22)
    trunk = np.column_stack([-0.02 + 0.050 * np.sin(t * 5.0) * (0.35 + t * 0.7), 0.014 * np.sin(t * 4 + 1), 0.052 + 0.235 * t])
    pads = [(-0.095, 0.012, 0.150, 0.062, 0.022), (0.088, -0.020, 0.175, 0.066, 0.022), (-0.062, -0.030, 0.222, 0.052, 0.020), (0.048, 0.028, 0.245, 0.050, 0.019), (-0.012, 0.0, 0.302, 0.054, 0.026)]
    pts = []
    for (x, y, z, r, h) in pads:
        q = rng.normal(0, 1, (260, 3))
        q /= np.linalg.norm(q, axis=1, keepdims=True)
        q *= rng.random((260, 1)) ** (1 / 3)
        pts.append(q * [r, r * 0.82, h * 0.8] + [x, y, z])
    pts = np.vstack(pts)
    P, par = tr.grow(31, trunk.tolist(), pts, step=0.0085, influence=0.10, kill=0.013, iters=140, jitter=0.25, bias=(0, 0, 0.03))
    rad = tr.radii(P, par, tip=0.0006, trunk_r=0.0125)
    b = Builder()
    tr.branch_mesh(b, P, par, rad, 0, knob=0.10, flare=1.9)
    o = finish(b.build("p", [M("barkSmall", (0.16, 0.10, 0.07), 0.9)]), "bonsaiTrunk", root, angle=60)
    box_uv(o, 4.0, "y")
    b = Builder()
    tips, _ = tr.twig_points(P, par, rad, rng, max_r=0.0013, per=2, spread=0.004, min_i=24)
    for p in tips[rng.random(len(tips)) < 0.62]:
        for _ in range(13):
            d = rng.normal(0, 0.62, 3) + [0, 0, 0.95]
            d /= np.linalg.norm(d)
            L = rng.uniform(0.0085, 0.0145)
            s = np.cross(d, rng.normal(0, 1, 3))
            s = s / np.linalg.norm(s) * 0.00055
            b.add(np.array([p - s, p + s, p + d * L]), [(0, 1, 2)], 0)
    o = b.build("bonsaiNeedles", [M("needles", (0.045, 0.105, 0.030), 0.6)])
    o.parent = root
    o["ao"] = False


# ------------------------------------------------------------------ Tischplatte und Fensterteile
def table():
    b = Builder()
    b.box((0, 0, -0.025), (7.2, 1.56, 0.050), 0)
    o = finish(b.build("p", [M("tableWood")]), "table", None, 0.004, 3, loc=v(0, 0, -0.16), ao=False)
    box_uv(o, 1.0, "x")


stylus = turntable()
record()
stand()
lamp()
cup()
bonsai()
table()
bpy.context.view_layer.update()
meta = {"stylus": {"x": stylus.x, "y": stylus.z, "z": -stylus.y}}
print("STYLUS", meta, "Reichweite", math.hypot(stylus.x, stylus.y))

# --- Umgebungsverdeckung in Vertexfarben (jede Baugruppe für sich, auf einer Tischfläche) ---
scene.cycles.samples = 48
scene.render.threads_mode, scene.render.threads = "FIXED", 12
floor = Builder().box((0, 0, -0.03), (3, 3, 0.06)).build("floor", [M("black")])
groups = {}
for o in [o for o in scene.objects if o.type == "MESH" and o.name not in ("floor", "table", "record")]:
    r = o
    while r.parent:
        r = r.parent
    groups.setdefault(r.name, []).append(o)
w = bpy.data.worlds.new("w")
scene.world = w
w.light_settings.distance = 0.25
for g, objs in groups.items():
    for o in scene.objects:
        o.hide_render = not (o in objs or o.name == "floor")
    for o in objs:
        me = o.data
        ca = me.color_attributes.new(name="Col", type="BYTE_COLOR", domain="POINT")
        me.color_attributes.active_color = ca
        me.color_attributes.render_color_index = 0
        if not o.get("ao", True):
            ca.data.foreach_set("color", np.ones(len(me.vertices) * 4, dtype=np.float32))
            continue
        for ob in bpy.context.selected_objects:
            ob.select_set(False)
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.bake(type="AO", target="VERTEX_COLORS")
    print("AO", g, len(objs), flush=True)
bpy.data.objects.remove(floor)
for o in scene.objects:
    o.hide_render = False

bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, "props.glb"), export_format="GLB", export_yup=True, export_apply=False, export_materials="EXPORT",
                          export_image_format="NONE", export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_animations=False, export_cameras=False, export_lights=False)
with open(os.path.join(OUT, "props.json"), "w") as fh:
    json.dump(meta, fh)
print("EXPORT", os.path.getsize(os.path.join(OUT, "props.glb")) // 1024, "KB", sum(len(o.data.polygons) for o in scene.objects if o.type == "MESH"), "Polygone")
