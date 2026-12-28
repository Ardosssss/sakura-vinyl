"""Gemeinsame Hilfsfunktionen für alle Sakura-Vinyl-Blender-Skripte."""
import math
import os

import bpy
import numpy as np
from mathutils import noise as mnoise

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
ASSETS = os.path.join(ROOT, ".assets-src")
CACHE = os.path.join(ROOT, ".render", "cache")
os.makedirs(CACHE, exist_ok=True)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    return s


def smoothstep(a, b, x):
    t = np.clip((np.asarray(x, dtype=float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# --- schnelles, vektorisiertes Value-Noise (reproduzierbar) -------------------
_perm = np.random.default_rng(1234).permutation(65536)


def _hash(ix, iy, iz, seed):
    h = _perm[(ix + seed * 131) & 65535]
    h = _perm[(h + iy) & 65535]
    h = _perm[(h + iz) & 65535]
    return h / 65535.0


def vnoise(p, seed=0):
    """p: (N,2|3) -> (N,) in [0,1]"""
    p = np.asarray(p, dtype=float)
    if p.shape[1] == 2:
        p = np.column_stack([p, np.zeros(len(p))])
    i = np.floor(p).astype(np.int64)
    f = p - i
    u = f * f * f * (f * (f * 6 - 15) + 10)
    res = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (
                    (u[:, 0] if dx else 1 - u[:, 0])
                    * (u[:, 1] if dy else 1 - u[:, 1])
                    * (u[:, 2] if dz else 1 - u[:, 2])
                )
                res = res + w * _hash(i[:, 0] + dx, i[:, 1] + dy, i[:, 2] + dz, seed)
    return res


def fbm(p, octaves=5, lac=2.03, gain=0.5, seed=0):
    p = np.asarray(p, dtype=float)
    a, s, n = 1.0, 0.0, 0.0
    for o in range(octaves):
        s = s + a * vnoise(p * lac**o + o * 17.3, seed + o)
        n += a
        a *= gain
    return s / n


def ridged(p, octaves=6, lac=2.1, gain=0.5, seed=0):
    p = np.asarray(p, dtype=float)
    a, s, n = 1.0, 0.0, 0.0
    for o in range(octaves):
        s = s + a * (1 - np.abs(2 * vnoise(p * lac**o + o * 9.7, seed + o) - 1)) ** 2
        n += a
        a *= gain
    return s / n


# --- Mesh-Aufbau --------------------------------------------------------------
class Builder:
    """Sammelt Teilgeometrien und erzeugt daraus ein einziges Mesh."""

    def __init__(self):
        self.v, self.f, self.m, self.uv, self.n = [], [], [], [], 0
        self.smooth = []

    def add(self, verts, faces, mat=0, uvs=None, smooth=False):
        verts = np.asarray(verts, dtype=float).reshape(-1, 3)
        faces = [tuple(int(i) + self.n for i in f) for f in faces]
        self.v.append(verts)
        self.f.extend(faces)
        self.m.extend([mat] * len(faces))
        self.smooth.extend([smooth] * len(faces))
        self.uv.append(np.zeros((len(verts), 2)) if uvs is None else np.asarray(uvs, dtype=float))
        self.n += len(verts)
        return self

    def box(self, c, s, mat=0, rot=0.0, taper=1.0, tilt=None):
        """Quader mit Zentrum c und Kantenlängen s; taper skaliert die Oberseite."""
        x, y, z = s[0] / 2, s[1] / 2, s[2] / 2
        t = taper
        v = np.array(
            [
                [-x, -y, -z], [x, -y, -z], [x, y, -z], [-x, y, -z],
                [-x * t, -y * t, z], [x * t, -y * t, z], [x * t, y * t, z], [-x * t, y * t, z],
            ]
        )
        if tilt is not None:
            v = v @ np.asarray(tilt).T
        if rot:
            ca, sa = math.cos(rot), math.sin(rot)
            v = np.column_stack([v[:, 0] * ca - v[:, 1] * sa, v[:, 0] * sa + v[:, 1] * ca, v[:, 2]])
        self.add(v + np.asarray(c, dtype=float),
                 [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], mat)
        return self

    def lathe(self, profile, c=(0, 0, 0), seg=24, mat=0, smooth=True, cap=True, phase=0.0):
        """Rotationskörper; profile = [(r, z), ...] von unten nach oben."""
        a = np.arange(seg) / seg * 2 * math.pi + phase
        pr = np.asarray(profile, dtype=float)
        v = np.concatenate([np.column_stack([r * np.cos(a), r * np.sin(a), np.full(seg, z)]) for r, z in pr])
        f = []
        for i in range(len(pr) - 1):
            for j in range(seg):
                k = (j + 1) % seg
                f.append((i * seg + j, i * seg + k, (i + 1) * seg + k, (i + 1) * seg + j))
        if cap:
            f.append(tuple(range(seg - 1, -1, -1)))
            f.append(tuple((len(pr) - 1) * seg + j for j in range(seg)))
        self.add(v + np.asarray(c, dtype=float), f, mat, smooth=smooth)
        return self

    def tube(self, path, radii, seg=8, mat=0, cap=True, vscale=1.0, smooth=True):
        """Schlauch entlang eines Pfads mit verdrehungsarmem Rahmen."""
        P = np.asarray(path, dtype=float)
        n = len(P)
        R = np.broadcast_to(np.asarray(radii, dtype=float), (n,))
        T = np.gradient(P, axis=0) if n > 2 else np.repeat((P[-1] - P[0])[None], n, 0)
        T = T / np.maximum(np.linalg.norm(T, axis=1, keepdims=True), 1e-9)
        up = np.array([0, 0, 1.0]) if abs(T[0][2]) < 0.9 else np.array([1.0, 0, 0])
        N = np.cross(T[0], up)
        N /= np.linalg.norm(N)
        a = np.arange(seg) / seg * 2 * math.pi
        L = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
        vs, uv = [], []
        for i in range(n):
            N = N - T[i] * np.dot(N, T[i])
            N /= max(np.linalg.norm(N), 1e-9)
            B = np.cross(T[i], N)
            vs.append(P[i] + R[i] * (np.cos(a)[:, None] * N + np.sin(a)[:, None] * B))
            uv.append(np.column_stack([np.abs(np.arange(seg) / seg * 2 - 1), np.full(seg, L[i] * vscale)]))
        f = []
        for i in range(n - 1):
            for j in range(seg):
                k = (j + 1) % seg
                f.append((i * seg + j, i * seg + k, (i + 1) * seg + k, (i + 1) * seg + j))
        if cap:
            f.append(tuple(range(seg - 1, -1, -1)))
            f.append(tuple((n - 1) * seg + j for j in range(seg)))
        self.add(np.concatenate(vs), f, mat, np.concatenate(uv), smooth)
        return self

    def grid(self, V, mat=0, smooth=True, flip=False, uvs=None):
        """V: (nu, nv, 3)"""
        nu, nv = V.shape[:2]
        idx = np.arange(nu * nv).reshape(nu, nv)
        q = np.stack([idx[:-1, :-1], idx[1:, :-1], idx[1:, 1:], idx[:-1, 1:]], -1).reshape(-1, 4)
        if flip:
            q = q[:, ::-1]
        self.add(V.reshape(-1, 3), q.tolist(), mat, None if uvs is None else uvs.reshape(-1, 2), smooth)
        return self

    def build(self, name, mats, collection=None, loc=(0, 0, 0), rot=(0, 0, 0)):
        me = bpy.data.meshes.new(name)
        V = np.concatenate(self.v)
        me.from_pydata(V.tolist(), [], self.f)
        for m in mats:
            me.materials.append(m)
        me.polygons.foreach_set("material_index", np.asarray(self.m, dtype=np.int32))
        me.polygons.foreach_set("use_smooth", np.asarray(self.smooth, dtype=bool))
        uv = np.concatenate(self.uv)
        if np.any(uv):
            layer = me.uv_layers.new(name="UVMap")
            li = np.empty(len(me.loops), dtype=np.int32)
            me.loops.foreach_get("vertex_index", li)
            layer.data.foreach_set("uv", uv[li].astype(np.float32).ravel())
        me.update()
        ob = bpy.data.objects.new(name, me)
        ob.location = loc
        ob.rotation_euler = rot
        (collection or bpy.context.scene.collection).objects.link(ob)
        return ob


def collection(name):
    c = bpy.data.collections.get(name)
    if not c:
        c = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(c)
    return c


# --- Instanzierung über Geometry Nodes ----------------------------------------
def _scatter_group(source):
    ng = bpy.data.node_groups.new("scatter_" + source.name, "GeometryNodeTree")
    ng.interface.new_socket("Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
    ng.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    n, l = ng.nodes, ng.links
    gi, go = n.new("NodeGroupInput"), n.new("NodeGroupOutput")
    iop = n.new("GeometryNodeInstanceOnPoints")
    oi = n.new("GeometryNodeObjectInfo")
    oi.transform_space = "ORIGINAL"
    oi.inputs["Object"].default_value = source
    oi.inputs["As Instance"].default_value = True
    ra = n.new("GeometryNodeInputNamedAttribute")
    ra.data_type = "FLOAT_VECTOR"
    ra.inputs["Name"].default_value = "rot"
    sa = n.new("GeometryNodeInputNamedAttribute")
    sa.data_type = "FLOAT_VECTOR"
    sa.inputs["Name"].default_value = "scl"
    e2r = n.new("FunctionNodeEulerToRotation")
    l.new(gi.outputs[0], iop.inputs["Points"])
    l.new(oi.outputs["Geometry"], iop.inputs["Instance"])
    l.new(ra.outputs["Attribute"], e2r.inputs[0])
    l.new(e2r.outputs[0], iop.inputs["Rotation"])
    l.new(sa.outputs["Attribute"], iop.inputs["Scale"])
    l.new(iop.outputs[0], go.inputs[0])
    return ng


def scatter(name, sources, pos, rot, scl, seed=0, coll=None):
    """Verteilt sources zufällig auf pos. rot: Euler (N,3); scl: (N,) oder (N,3)."""
    pos = np.asarray(pos, dtype=np.float32).reshape(-1, 3)
    if len(pos) == 0:
        return []
    rot = np.asarray(rot, dtype=np.float32).reshape(-1, 3)
    scl = np.asarray(scl, dtype=np.float32)
    if scl.ndim == 1:
        scl = np.repeat(scl[:, None], 3, 1)
    pick = np.random.default_rng(seed).integers(0, len(sources), len(pos))
    out = []
    for i, src in enumerate(sources):
        sel = pick == i
        if not sel.any():
            continue
        me = bpy.data.meshes.new(f"{name}_{i}")
        me.vertices.add(int(sel.sum()))
        me.vertices.foreach_set("co", pos[sel].ravel())
        for an, arr in (("rot", rot), ("scl", scl)):
            at = me.attributes.new(an, "FLOAT_VECTOR", "POINT")
            at.data.foreach_set("vector", arr[sel].ravel())
        ob = bpy.data.objects.new(f"{name}_{i}", me)
        (coll or bpy.context.scene.collection).objects.link(ob)
        md = ob.modifiers.new("scatter", "NODES")
        md.node_group = _scatter_group(src)
        out.append(ob)
    return out


def hide_source(ob):
    """Quellobjekte liegen weit unter der Szene; sichtbar sind nur ihre Instanzen."""
    ob.location = (0, 0, -900)
    return ob


def rand_rot(rng, n, tilt=math.pi):
    return np.column_stack([rng.uniform(-tilt, tilt, n), rng.uniform(-tilt, tilt, n), rng.uniform(0, 2 * math.pi, n)])


# --- Quell-Assets -------------------------------------------------------------
def load_gltf(asset):
    """Lädt ein Poly-Haven-Modell und liefert die Mesh-Objekte (verlinkt, in Quellposition)."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(ASSETS, "models", asset, asset + ".gltf"))
    new = [o for o in bpy.data.objects if o not in before]
    meshes = []
    for o in new:
        if o.type == "MESH":
            mw = o.matrix_world.copy()
            o.parent = None
            o.data.transform(mw)
            o.matrix_world.identity()
            # Ursprung an die Unterkante setzen
            co = np.empty(len(o.data.vertices) * 3, dtype=np.float32)
            o.data.vertices.foreach_get("co", co)
            co = co.reshape(-1, 3)
            c = np.array([(co[:, 0].min() + co[:, 0].max()) / 2, (co[:, 1].min() + co[:, 1].max()) / 2, co[:, 2].min()])
            co -= c.astype(np.float32)
            o.data.vertices.foreach_set("co", co.ravel())
            o.data.update()
            o["size"] = float((co.max(0) - co.min(0)).max())
            o["height"] = float(co[:, 2].max())
            meshes.append(hide_source(o))
    for o in new:
        if o.type != "MESH":
            bpy.data.objects.remove(o)
    return meshes


def tex_path(asset, m):
    d = os.path.join(ASSETS, "textures", asset)
    for ext in ("jpg", "png"):
        p = os.path.join(d, f"{m}.{ext}")
        if os.path.exists(p):
            return p
    return None
