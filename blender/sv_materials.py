"""Cycles-Materialien der Landschaft inkl. Schnee-Überzug und Daten-AOVs."""
import bpy

from sv_common import tex_path

WINTER = False


class Mat:
    """Dünner Wrapper, damit Materialgraphen lesbar bleiben."""

    def __init__(self, name):
        self.m = bpy.data.materials.new(name)
        self.m.use_nodes = True
        self.nt = self.m.node_tree
        self.nt.nodes.clear()
        self.out = self.n("ShaderNodeOutputMaterial")
        self._coord = None

    def n(self, t, **kw):
        node = self.nt.nodes.new(t)
        for k, v in kw.items():
            setattr(node, k, v)
        return node

    def l(self, a, b):
        self.nt.links.new(a, b)

    def set(self, sock, v):
        if hasattr(v, "is_output"):
            self.l(v, sock)
        elif isinstance(v, (tuple, list)) and len(v) == 3 and sock.type == "RGBA":
            sock.default_value = (*v, 1)
        else:
            sock.default_value = v

    def coord(self, kind="Object"):
        if self._coord is None:
            self._coord = self.n("ShaderNodeTexCoord")
        return self._coord.outputs[kind]

    def mapping(self, vec, scale, rot=(0, 0, 0), loc=(0, 0, 0)):
        mp = self.n("ShaderNodeMapping")
        self.l(vec, mp.inputs["Vector"])
        mp.inputs["Scale"].default_value = scale if isinstance(scale, tuple) else (scale,) * 3
        mp.inputs["Rotation"].default_value = rot
        mp.inputs["Location"].default_value = loc
        return mp.outputs[0]

    def img(self, asset, m, vec, box=True, srgb=True):
        p = tex_path(asset, m)
        t = self.n("ShaderNodeTexImage")
        t.image = bpy.data.images.load(p, check_existing=True)
        t.image.colorspace_settings.name = "sRGB" if srgb else "Non-Color"
        if box:
            t.projection = "BOX"
            t.projection_blend = 0.25
        self.l(vec, t.inputs["Vector"])
        return t.outputs["Color"]

    def noise(self, vec, scale, detail=6.0, rough=0.55):
        t = self.n("ShaderNodeTexNoise")
        if vec is not None:
            self.l(vec, t.inputs["Vector"])
        t.inputs["Scale"].default_value = scale
        t.inputs["Detail"].default_value = detail
        t.inputs["Roughness"].default_value = rough
        return t.outputs["Fac"] if "Fac" in t.outputs else t.outputs[0]

    def ramp(self, fac, lo, hi):
        r = self.n("ShaderNodeMapRange", clamp=True, interpolation_type="SMOOTHSTEP")
        self.l(fac, r.inputs["Value"])
        r.inputs["From Min"].default_value = lo
        r.inputs["From Max"].default_value = hi
        return r.outputs["Result"]

    def mix(self, fac, a, b, mode="MIX"):
        x = self.n("ShaderNodeMix", data_type="RGBA", blend_type=mode)
        self.set(x.inputs[0], fac)
        self.set(x.inputs[6], a)
        self.set(x.inputs[7], b)
        return x.outputs[2]

    def math(self, op, a, b=0.0):
        x = self.n("ShaderNodeMath", operation=op)
        self.set(x.inputs[0], a)
        self.set(x.inputs[1], b)
        return x.outputs[0]

    def random(self):
        return self.n("ShaderNodeObjectInfo").outputs["Random"]

    def up(self):
        """Welt-Normalen-Z: 1 = nach oben gerichtete Fläche."""
        g = self.n("ShaderNodeNewGeometry")
        s = self.n("ShaderNodeSeparateXYZ")
        self.l(g.outputs["Normal"], s.inputs[0])
        return s.outputs[2]

    def bump(self, h, strength=0.4, dist=0.02, normal=None):
        b = self.n("ShaderNodeBump")
        self.l(h, b.inputs["Height"])
        b.inputs["Strength"].default_value = strength
        b.inputs["Distance"].default_value = dist
        if normal is not None:
            self.l(normal, b.inputs["Normal"])
        return b.outputs[0]

    def pbr(self, color, rough=0.6, normal=None, metal=0.0, spec=0.5, coat=0.0, emis=None, emis_s=0.0):
        p = self.n("ShaderNodeBsdfPrincipled")
        self.set(p.inputs["Base Color"], color)
        self.set(p.inputs["Roughness"], rough)
        self.set(p.inputs["Metallic"], metal)
        self.set(p.inputs["Specular IOR Level"], spec)
        if coat:
            p.inputs["Coat Weight"].default_value = coat
        if normal is not None:
            self.l(normal, p.inputs["Normal"])
        if emis is not None:
            self.set(p.inputs["Emission Color"], emis)
            self.set(p.inputs["Emission Strength"], emis_s)
        return p.outputs[0]

    def leaf(self, color, trans=0.45, gloss=0.04):
        """Dünnes Blatt/Blütenblatt: Streuung auf beiden Seiten."""
        d, t, g = self.n("ShaderNodeBsdfDiffuse"), self.n("ShaderNodeBsdfTranslucent"), self.n("ShaderNodeBsdfGlossy")
        self.set(d.inputs["Color"], color)
        self.set(t.inputs["Color"], color)
        g.inputs["Roughness"].default_value = 0.45
        m1, m2 = self.n("ShaderNodeMixShader"), self.n("ShaderNodeMixShader")
        m1.inputs[0].default_value = trans
        self.l(d.outputs[0], m1.inputs[1])
        self.l(t.outputs[0], m1.inputs[2])
        m2.inputs[0].default_value = gloss
        self.l(m1.outputs[0], m2.inputs[1])
        self.l(g.outputs[0], m2.inputs[2])
        return m2.outputs[0]

    def done(self, shader, snow=0.0, wind=0.0, water=0.0):
        """snow: Schneeneigung 0..1; wind/water landen als Daten-AOV im Rendering."""
        if WINTER and snow > 0:
            nz = self.n("ShaderNodeTexCoord")
            fac = self.math("ADD", self.up(), self.math("MULTIPLY", self.math("SUBTRACT", self.noise(nz.outputs["Object"], 2.2), 0.5), 0.55))
            fac = self.ramp(fac, 0.86 - 0.62 * snow, 1.0 - 0.52 * snow)
            sb = self.bump(self.noise(nz.outputs["Object"], 9.0), 0.25, 0.03)
            sn = self.pbr((0.86, 0.89, 0.93), 0.62, sb, spec=0.3)
            mx = self.n("ShaderNodeMixShader")
            self.l(fac, mx.inputs[0])
            self.l(shader, mx.inputs[1])
            self.l(sn, mx.inputs[2])
            shader = mx.outputs[0]
        self.l(shader, self.out.inputs["Surface"])
        self.m["wind"], self.m["water"] = wind, water
        return self.m


def add_data_aovs():
    """Hängt an jedes Material AOVs für Tiefe, Wind- und Wassermaske (kantengeglättet)."""
    for m in bpy.data.materials:
        if not m.use_nodes or not m.node_tree:
            continue
        nt = m.node_tree
        cam = nt.nodes.new("ShaderNodeCameraData")
        for name in ("dist", "wind", "water"):
            a = nt.nodes.new("ShaderNodeOutputAOV")
            a.aov_name = name
            if name == "dist":
                nt.links.new(cam.outputs["View Distance"], a.inputs["Value"])
                # 1-exp(-d/260): hohe Auflösung in der Nähe, stabile Ferne
                mul = nt.nodes.new("ShaderNodeMath")
                mul.operation = "MULTIPLY"
                mul.inputs[1].default_value = -1 / 260
                ex = nt.nodes.new("ShaderNodeMath")
                ex.operation = "EXPONENT"
                sub = nt.nodes.new("ShaderNodeMath")
                sub.operation = "SUBTRACT"
                sub.inputs[0].default_value = 1
                nt.links.new(cam.outputs["View Distance"], mul.inputs[0])
                nt.links.new(mul.outputs[0], ex.inputs[0])
                nt.links.new(ex.outputs[0], sub.inputs[1])
                nt.links.new(sub.outputs[0], a.inputs["Value"])
            else:
                a.inputs["Value"].default_value = float(m.get(name, 0.0))


# --- konkrete Materialien -----------------------------------------------------
def stone(name="stone", moss=0.6, scale=0.8, tint=(1, 1, 1)):
    M = Mat(name)
    v = M.mapping(M.coord(), scale)
    c = M.mix(1.0, M.img("granular_concrete", "diff", v), tint, "MULTIPLY")
    big = M.noise(M.coord(), 1.6)
    c = M.mix(M.ramp(big, 0.3, 0.75), c, (0.12, 0.115, 0.105), "MULTIPLY") if False else M.mix(0.35, c, M.mix(big, (0.10, 0.10, 0.09), (0.42, 0.40, 0.37)))
    mossc = M.mix(M.noise(M.coord(), 14.0), (0.035, 0.06, 0.012), (0.12, 0.16, 0.035))
    mf = M.ramp(M.math("ADD", M.up(), M.math("MULTIPLY", M.math("SUBTRACT", M.noise(M.coord(), 3.1), 0.5), 1.5)), 1.15 - moss, 1.5 - moss)
    c = M.mix(mf, c, mossc)
    n = M.bump(M.noise(M.coord(), 38.0, 8), 0.5, 0.012)
    return M.done(M.pbr(c, 0.86, n, spec=0.25), snow=0.9)


def wood(name, tint=(0.10, 0.065, 0.042), var=0.5, scale=0.9, rough=0.62, snow=0.6, rot=(0, 0, 0)):
    M = Mat(name)
    v = M.mapping(M.coord(), scale, rot)
    g = M.img("weathered_planks", "diff", v)
    c = M.mix(var, tint, M.mix(1.0, g, tuple(min(1, t * 5) for t in tint), "MULTIPLY"))
    n = M.bump(M.noise(M.mapping(M.coord(), (3, 3, 26)), 6.0, 5), 0.25, 0.006)
    return M.done(M.pbr(c, rough, n, spec=0.35), snow=snow)


def plaster(name="plaster"):
    M = Mat(name)
    c = M.mix(0.4, (0.66, 0.62, 0.55), M.mix(1.0, M.img("white_plaster_02", "diff", M.mapping(M.coord(), 0.4)), (1.25, 1.2, 1.1), "MULTIPLY"))
    return M.done(M.pbr(c, 0.85, spec=0.2))


def roof_tile(name="rooftile"):
    M = Mat(name)
    n1 = M.noise(M.coord(), 0.9)
    n2 = M.noise(M.coord(), 7.0)
    c = M.mix(n2, (0.045, 0.052, 0.060), (0.125, 0.135, 0.145))
    c = M.mix(M.ramp(n1, 0.55, 0.8), c, (0.085, 0.090, 0.050))
    return M.done(M.pbr(c, 0.48, M.bump(M.noise(M.coord(), 24.0), 0.2, 0.01), spec=0.5), snow=1.0)


def paper_glow(name="shoji", strength=5.0):
    """Papierfenster; leuchtet nur in der Lichtgruppe „lantern“."""
    M = Mat(name)
    c = (0.72, 0.66, 0.55)
    return M.done(M.pbr(c, 0.8, spec=0.1, emis=(1.0, 0.50, 0.17), emis_s=strength))


def bark(name, asset, tint=(1, 1, 1), scale=0.9, moss=0.35):
    M = Mat(name)
    v = M.mapping(M.coord(), scale)
    c = M.mix(1.0, M.img(asset, "diff", v), tint, "MULTIPLY")
    mossc = M.mix(M.noise(M.coord(), 18.0), (0.05, 0.075, 0.02), (0.14, 0.17, 0.05))
    c = M.mix(M.math("MULTIPLY", M.ramp(M.noise(M.coord(), 1.7), 0.52, 0.72), moss), c, mossc)
    h = M.img(asset, "disp", v, srgb=False) if tex_path(asset, "disp") else M.noise(M.coord(), 14.0)
    return M.done(M.pbr(c, 0.9, M.bump(h, 0.8, 0.03), spec=0.15), snow=0.75)


def foliage(name, cols, trans=0.45, wind=1.0, snow=0.0, clump=0.35, scale=0.9):
    """Laub/Blüten: Farbe variiert je Instanz und über grossräumiges Rauschen."""
    M = Mat(name)
    c = M.mix(M.random(), cols[0], cols[1])
    if len(cols) > 2:
        g = M.n("ShaderNodeNewGeometry")
        c = M.mix(M.math("MULTIPLY", M.ramp(M.noise(g.outputs["Position"], scale, 3), 0.42, 0.68), 1.0 if clump is None else clump * 2), c, cols[2])
    return M.done(M.leaf(c, trans), snow=snow, wind=wind)


def ground(season):
    M = Mat("ground")
    g = M.n("ShaderNodeNewGeometry").outputs["Position"]
    v = M.mapping(g, 0.32)
    tex = M.img("forrest_ground_01", "diff", v)
    n1, n2, n3 = M.noise(g, 0.55), M.noise(g, 7.5, 8), M.noise(g, 0.13)
    base = {
        "spring": ((0.030, 0.052, 0.011), (0.074, 0.102, 0.024)),
        "summer": ((0.024, 0.050, 0.010), (0.060, 0.096, 0.020)),
        "autumn": ((0.050, 0.055, 0.014), (0.115, 0.100, 0.030)),
        "winter": ((0.060, 0.070, 0.030), (0.120, 0.115, 0.060)),
    }[season]
    fine = M.noise(g, 42.0, 6, 0.65)
    c = M.mix(M.math("ADD", M.math("MULTIPLY", M.ramp(n2, 0.25, 0.78), 0.55), M.math("MULTIPLY", M.ramp(fine, 0.3, 0.7), 0.45)), base[0], base[1])
    c = M.mix(0.42, c, M.mix(1.0, tex, (0.46, 0.55, 0.30), "MULTIPLY"))
    c = M.mix(M.math("MULTIPLY", M.ramp(n1, 0.52, 0.78), 0.45), c, (0.075, 0.060, 0.035))
    c = M.mix(M.math("MULTIPLY", M.ramp(n3, 0.5, 0.7), 0.35), c, base[1])
    n = M.bump(M.math("ADD", n2, M.math("MULTIPLY", fine, 0.5)), 0.7, 0.05)
    return M.done(M.pbr(c, 0.95, n, spec=0.1), snow=1.0)


def gravel():
    M = Mat("gravel")
    g = M.n("ShaderNodeNewGeometry").outputs["Position"]
    c = M.mix(1.0, M.img("gravel_floor_02", "diff", M.mapping(g, 0.55)), (0.95, 0.92, 0.86), "MULTIPLY")
    return M.done(M.pbr(c, 0.92, M.bump(M.noise(g, 48.0, 4), 0.7, 0.02), spec=0.2), snow=0.95)


def water():
    M = Mat("water")
    g = M.n("ShaderNodeNewGeometry").outputs["Position"]
    v = M.mapping(g, (1.0, 2.2, 1.0))
    h = M.math("ADD", M.noise(v, 1.1, 3), M.math("MULTIPLY", M.noise(v, 5.0, 2), 0.18))
    p = M.pbr((0.010, 0.020, 0.014), 0.03, M.bump(h, 0.10, 0.05), spec=0.55)
    return M.done(p, water=1.0)


def mountain(name, c0, c1, season):
    M = Mat(name)
    g = M.n("ShaderNodeNewGeometry").outputs["Position"]
    n1, n2 = M.noise(g, 0.012, 8, 0.62), M.noise(g, 0.075, 10, 0.72)
    c = M.mix(M.ramp(n1, 0.35, 0.68), c0, c1)
    c = M.mix(M.ramp(n2, 0.35, 0.65), M.mix(1.0, c, (0.35, 0.38, 0.40), "MULTIPLY"), c)
    return M.done(M.pbr(c, 0.95, M.bump(n2, 1.0, 9.0), spec=0.0), snow=0.62)
