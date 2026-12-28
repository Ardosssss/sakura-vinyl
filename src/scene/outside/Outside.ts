/**
 * Alles jenseits der Scheibe: Landschaft, Himmel, Blätter, Regen, Vögel, Glühwürmchen.
 * Wird pro Bild in eine HDR-Textur gezeichnet, die das Fenster zeigt und in der sich
 * Tischplatte, Schallplatte und Metallteile spiegeln.
 */
import * as THREE from 'three';
import type { Season } from '../../state/settings';
import type { Env, RGB } from '../environment';
import { EYE, PLATE, glassHalf, type Frustum } from '../layout';
import { PlateCache, SKIES, initPlates, loadKtx, scaleOf, type Layer, type Pass } from '../plates';
import { BG_FRAG, BIRD_FRAG, BIRD_VERT, FG_FRAG, FLAKE_FRAG, FLAKE_VERT, GLOW_FRAG, GLOW_VERT, QUAD_VERT, RAIN_FRAG } from './shaders';

type U = Record<string, THREE.IUniform>;
const v3 = (c: RGB, k = 1) => new THREE.Vector3(c[0] * k, c[1] * k, c[2] * k);
const PASS_COLOR = { morning: 'cMorning', noon: 'cNoon', sunset: 'cSunset', moon: 'cMoon' } as const;
const PASS_TEX: Record<Pass, string> = { sky: 'tSky', morning: 'tMorning', noon: 'tNoon', sunset: 'tSunset', moon: 'tMoon', lantern: 'tLantern', data: 'tData' };

const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
black.needsUpdate = true;

/** Benötigte Lichtanteile für einen Zustand. */
export function passesFor(e: Env): Pass[] {
  const on = (c: RGB) => Math.max(...c) > 0.003;
  const out: Pass[] = ['sky', 'data'];
  for (const p of ['morning', 'noon', 'sunset', 'moon'] as const) if (on(e[p])) out.push(p);
  if (e.lantern > 0.002) out.push('lantern');
  return out;
}
const skiesFor = (e: Env) => SKIES.filter((s) => (s === 'morning' ? e.skyMorning : s === 'noon' ? e.skyNoon : s === 'sunset' ? e.skySunset : Math.max(e.skyOvercast, e.skyNight)) > 0.003);

const KIND: Record<Season, { kind: number; a: RGB; b: RGB; size: [number, number]; fall: number; count: number } | null> = {
  spring: { kind: 0, a: [0.93, 0.74, 0.79], b: [0.97, 0.88, 0.9], size: [0.013, 0.024], fall: 0.62, count: 1 },
  summer: { kind: 2, a: [0.1, 0.2, 0.035], b: [0.2, 0.28, 0.06], size: [0.022, 0.034], fall: 0.8, count: 0.05 },
  autumn: { kind: 1, a: [0.62, 0.07, 0.02], b: [0.7, 0.27, 0.035], size: [0.026, 0.044], fall: 0.85, count: 0.42 },
  winter: null,
};

/** Fallende Teilchen mit einfacher Physik: Endgeschwindigkeit, Pendeln, Böen, Eigendrehung. */
class Flakes {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private pos: THREE.InstancedBufferAttribute;
  private spin: THREE.InstancedBufferAttribute;
  /** je Teilchen: Phase, Pendelfrequenz, Fallfaktor, Drehgeschwindigkeit 1/2/3 */
  private aux: Float32Array;
  private active = 0;
  size: [number, number] = [0.011, 0.018];
  fall = 0.62;
  near = 2.4;
  far = 17;
  /** Über 1: mehr Teilchen in Fensternähe. */
  bias = 0.8;

  constructor(readonly max: number) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1.05, -1.05, 0, 1.05, -1.05, 0, 1.05, 1.05, 0, -1.05, 1.05, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.pos = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.spin = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aPos', this.pos);
    g.setAttribute('aSpin', this.spin);
    g.instanceCount = 0;
    this.aux = new Float32Array(max * 6);
    const m = new THREE.ShaderMaterial({
      vertexShader: FLAKE_VERT,
      fragmentShader: FLAKE_FRAG,
      side: THREE.DoubleSide,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: { uKind: { value: 0 }, uAmbient: { value: new THREE.Vector3() }, uSun: { value: new THREE.Vector3() }, uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uTintA: { value: new THREE.Vector3() }, uTintB: { value: new THREE.Vector3() }, uOpacity: { value: 1 }, uPx: { value: 0.001 } } satisfies U,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
  }

  setCount(n: number, f: Frustum): void {
    n = Math.min(this.max, Math.round(n));
    for (let i = this.active; i < n; i++) this.spawn(i, f, true);
    this.active = n;
    this.mesh.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
  }
  respawnAll(f: Frustum): void {
    for (let i = 0; i < this.active; i++) this.spawn(i, f, true);
  }

  private spawn(i: number, f: Frustum, anywhere: boolean): void {
    const R = Math.random;
    const d = this.near + (this.far - this.near) * R() ** this.bias;
    const p = this.pos.array;
    const s = this.spin.array;
    const span = (f.right - f.left) * 0.5 * d + 1;
    const top = EYE.y + 0.5 * d;
    p[i * 4] = (R() * 2 - 1) * span;
    p[i * 4 + 1] = anywhere ? top - R() * 0.85 * d : top + R() * 0.5;
    p[i * 4 + 2] = EYE.z - d;
    p[i * 4 + 3] = this.size[0] + (this.size[1] - this.size[0]) * R();
    s[i * 4] = R() * 6.28;
    s[i * 4 + 1] = R() * 6.28;
    s[i * 4 + 2] = R() * 6.28;
    s[i * 4 + 3] = R();
    const a = this.aux;
    a[i * 6] = R() * 6.28;
    a[i * 6 + 1] = 1.1 + R() * 1.7;
    a[i * 6 + 2] = 0.72 + R() * 0.56;
    a[i * 6 + 3] = (R() - 0.5) * 4.4;
    a[i * 6 + 4] = (R() - 0.5) * 3.4;
    a[i * 6 + 5] = (R() - 0.5) * 2.6;
  }

  step(dt: number, t: number, wind: number, f: Frustum): void {
    const p = this.pos.array;
    const s = this.spin.array;
    const a = this.aux;
    for (let i = 0; i < this.active; i++) {
      const j = i * 4;
      const k = i * 6;
      const z = p[j + 2]!;
      const d = EYE.z - z;
      const sway = Math.sin(t * a[k + 1]! + a[k]!);
      // Böen laufen räumlich versetzt durch die Szene
      const gust = wind * (0.7 + 0.5 * Math.sin(t * 0.31 + p[j]! * 0.22 + z * 0.13) + 0.35 * Math.sin(t * 0.83 - p[j]! * 0.4 + a[k]!));
      p[j]! += (gust + sway * 0.34) * dt;
      p[j + 1]! -= this.fall * a[k + 2]! * (1 - 0.32 * Math.abs(sway)) * dt - Math.max(0, gust - 1) * 0.12 * dt;
      p[j + 2]! += Math.cos(t * a[k + 1]! * 0.7 + a[k]!) * 0.16 * dt;
      s[j]! += a[k + 3]! * (0.55 + 0.45 * sway) * dt;
      s[j + 1]! += a[k + 4]! * dt;
      s[j + 2]! += a[k + 5]! * dt;
      const bottom = Math.max(EYE.y - 2.65, EYE.y - 0.32 * d);
      const span = (f.right - f.left) * 0.5 * d + 1.2;
      if (p[j + 1]! < bottom) this.spawn(i, f, false);
      else if (p[j]! > span) p[j]! -= span * 2 - 0.2;
      else if (p[j]! < -span) p[j]! += span * 2 - 0.2;
    }
    this.pos.needsUpdate = this.spin.needsUpdate = true;
  }
}

export class Outside {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera();
  target = Outside.makeTarget(4, 4);
  previous: THREE.WebGLRenderTarget | null = null;
  /** Überblendung vom vorherigen Bild (1 → 0) nach einem Wechsel der Jahreszeit. */
  mix = 0;
  region = new THREE.Vector4(-1, PLATE.bottom, 1, PLATE.top);
  season: Season | null = null;
  petals = 220;
  snowMax = 1500;
  private bg: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private fg: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private rain: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private flakes = new Flakes(720);
  private snow = new Flakes(3200);
  private flies: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private birds: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private caches: Partial<Record<Layer, PlateCache>> = {};
  private skies = new Map<string, THREE.Texture>();
  private skyJobs = new Map<string, Promise<void>>();
  private shared: U;
  private frustum: Frustum = { left: -1, right: 1, top: 0.46, bottom: -0.26 };
  private flock = { next: 14 + Math.random() * 30, t: -1, dur: 1, n: 0, dir: 1, y: 0, d: 80 };
  private gen = 0;

  static makeTarget(w: number, h: number): THREE.WebGLRenderTarget {
    return new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
  }

  constructor(private gl: THREE.WebGLRenderer) {
    void initPlates(gl);
    const quad = new THREE.PlaneGeometry(2, 2);
    const col = () => ({ value: new THREE.Vector3() });
    const num = (v = 0) => ({ value: v });
    this.shared = {
      uRegion: { value: this.region }, uPlate: { value: new THREE.Vector4(PLATE.x, PLATE.bottom, PLATE.top, PLATE.depthScale) },
      cFog: col(), uFog: num(1), uMist: num(), uTime: num(), uWind: num(1), uGust: num(0.4), uExposure: num(1), uSat: num(1), uWet: num(), cLantern: num(),
      wSky: { value: new THREE.Vector4() }, kSky: { value: new THREE.Vector4(1, 1, 1, 1) }, uNight: num(), uSkyGain: num(1), uSkyLow: col(), uSkyHigh: col(), uStars: num(), uClouds: num(1), uCloudTime: num(), uRain: num(),
      sMorning: { value: black }, sNoon: { value: black }, sSunset: { value: black }, sOvercast: { value: black },
    };
    const plate = (frag: string, extra: Partial<THREE.ShaderMaterialParameters>) => {
      const own: U = {};
      for (const k of ['cSky', 'cMorning', 'cNoon', 'cSunset', 'cMoon']) own[k] = col();
      for (const k of Object.values(PASS_TEX)) own[k] = { value: black };
      own.cLantern = num();
      const m = new THREE.Mesh(quad, new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: frag, uniforms: { ...this.shared, ...own }, depthTest: false, depthWrite: false, ...extra }));
      m.frustumCulled = false;
      return m;
    };
    this.bg = plate(BG_FRAG, {});
    this.fg = plate(FG_FRAG, { transparent: true });
    this.rain = new THREE.Mesh(quad, new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: RAIN_FRAG, transparent: true, depthTest: false, depthWrite: false, uniforms: { uRegion: this.shared.uRegion!, uTime: this.shared.uTime!, uRain: this.shared.uRain!, uSlant: num(0.05), uColor: col() } }));
    this.rain.frustumCulled = false;

    const inst = (base: number[], index: number[], n: number, attrs: Record<string, number>) => {
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(base), 3));
      g.setIndex(index);
      for (const [k, s] of Object.entries(attrs)) g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(n * s), s).setUsage(THREE.DynamicDrawUsage));
      g.instanceCount = 0;
      return g;
    };
    this.flies = new THREE.Mesh(
      inst([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], [0, 1, 2, 0, 2, 3], 26, { aPos: 4 }),
      new THREE.ShaderMaterial({ vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG, blending: THREE.AdditiveBlending, transparent: true, depthTest: false, depthWrite: false, uniforms: { uPx: num(0.001) } }),
    );
    // Vogelsilhouette: Rumpf und zwei zweigeteilte Schwingen
    this.birds = new THREE.Mesh(
      inst(
        [-0.13, 0, 0, 0, 0.05, 0, 0.2, 0.015, 0, 0, -0.045, 0, -0.03, 0.03, 0, -0.5, 0.13, 0, -0.5, 0.02, 0, -1, 0.02, 0, 0.03, 0.03, 0, 0.5, 0.13, 0, 0.5, 0.02, 0, 1, 0.02, 0, -0.02, -0.03, 0, 0.04, -0.03, 0],
        [0, 3, 1, 1, 3, 2, 4, 5, 12, 5, 6, 12, 5, 7, 6, 8, 13, 9, 9, 13, 10, 9, 10, 11],
        6,
        { aPos: 4, aFlap: 2 },
      ),
      new THREE.ShaderMaterial({ vertexShader: BIRD_VERT, fragmentShader: BIRD_FRAG, side: THREE.DoubleSide, transparent: true, depthTest: false, depthWrite: false, uniforms: { uColor: col() } }),
    );
    this.flakes.bias = 1.45;
    this.snow.fall = 0.95;
    this.snow.size = [0.013, 0.036];
    this.snow.near = 1.7;
    this.snow.far = 22;
    [this.bg, this.birds, this.flies, this.snow.mesh, this.fg, this.flakes.mesh, this.rain].forEach((m, i) => {
      m.frustumCulled = false;
      m.renderOrder = i;
      this.scene.add(m);
    });
    this.camera.position.set(EYE.x, EYE.y, EYE.z);
    this.camera.updateMatrixWorld();
  }

  /** Lädt alles für den Zielzustand. Erst danach darf die Szene dorthin überblenden. */
  async prepare(season: Season, e: Env): Promise<void> {
    await initPlates(this.gl);
    const gen = ++this.gen;
    const passes = passesFor(e);
    const layers: Layer[] = ['bg', 'fg'];
    const next = season === this.season ? this.caches : { bg: new PlateCache(season, 'bg'), fg: new PlateCache(season, 'fg') };
    const lost = () => {
      if (gen === this.gen || next === this.caches) return false;
      layers.forEach((l) => next[l]?.dispose());
      return true;
    };
    try {
      await Promise.all([...layers.map((l) => next[l]!.need(passes)), ...skiesFor(e).map((s) => this.needSky(s))]);
    } catch (err) {
      if (next !== this.caches) layers.forEach((l) => next[l]?.dispose());
      throw err;
    }
    if (lost()) return;
    if (next !== this.caches) {
      const old = this.caches;
      if (this.season) this.capture();
      this.caches = next;
      this.season = season;
      layers.forEach((l) => old[l]?.dispose());
      const k = KIND[season];
      const u = this.flakes.mesh.material.uniforms;
      if (k) {
        u.uKind!.value = k.kind;
        u.uTintA!.value = v3(k.a);
        u.uTintB!.value = v3(k.b);
        this.flakes.size = k.size;
        this.flakes.fall = k.fall;
        this.flakes.respawnAll(this.frustum);
      }
    }
  }

  /** Nach dem Überblenden: nicht mehr sichtbare Anteile freigeben. */
  trim(e: Env): void {
    const passes = passesFor(e);
    this.caches.bg?.keep(passes);
    this.caches.fg?.keep(passes);
    const s = skiesFor(e) as string[];
    for (const [k, t] of this.skies)
      if (!s.includes(k)) {
        t.dispose();
        this.skies.delete(k);
        this.skyJobs.delete(k);
      }
  }

  private needSky(s: string): Promise<void> {
    let j = this.skyJobs.get(s);
    if (!j) {
      j = loadKtx('sky_' + s, { repeat: false }).then((t) => void this.skies.set(s, t));
      j.catch(() => this.skyJobs.delete(s));
      this.skyJobs.set(s, j);
    }
    return j;
  }

  /** Hält das aktuelle Bild fest, um weich in die neue Jahreszeit überzublenden. */
  private capture(): void {
    this.previous?.dispose();
    this.previous = this.target;
    this.target = Outside.makeTarget(this.previous.width, this.previous.height);
    this.mix = 1;
  }

  resize(f: Frustum, width: number, height: number): void {
    const half = glassHalf(f);
    this.frustum = { left: -half, right: half, bottom: PLATE.bottom, top: PLATE.top };
    this.region.set(-half, PLATE.bottom, half, PLATE.top);
    const w = Math.max(16, Math.round((width * half) / f.right));
    const h = Math.max(16, Math.round((height * (PLATE.top - PLATE.bottom)) / (f.top - f.bottom)));
    if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h);
    const n = 0.1;
    this.camera.projectionMatrix.makePerspective(-half * n, half * n, PLATE.top * n, PLATE.bottom * n, n, 400);
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    const px = (half * 2) / w;
    for (const m of [this.flakes.mesh, this.snow.mesh, this.flies]) m.material.uniforms.uPx!.value = px;
  }

  update(dt: number, t: number, e: Env, gust: number, cloudTime: number, fx: { petals: boolean; birds: boolean; clouds: boolean }): void {
    const s = this.shared;
    s.uTime!.value = t % 7200;
    s.uGust!.value = gust;
    s.uWind!.value = Math.min(1, e.wind * 2.2);
    s.uClouds!.value = fx.clouds ? 1 : 0;
    s.uCloudTime!.value = cloudTime % 11000;
    s.uExposure!.value = e.exposure;
    s.uSat!.value = e.saturation;
    s.uWet!.value = e.wet;
    s.uFog!.value = e.fog;
    s.uMist!.value = e.mist;
    s.uRain!.value = e.rain;
    s.uNight!.value = e.skyNight;
    s.uStars!.value = e.stars;
    s.uSkyGain!.value = e.skyGain;
    (s.cFog!.value as THREE.Vector3).set(...e.fogColor);
    (s.uSkyLow!.value as THREE.Vector3).set(...e.skyLow);
    (s.uSkyHigh!.value as THREE.Vector3).set(...e.skyHigh);
    const sky = (k: string) => this.skies.get(k);
    (s.wSky!.value as THREE.Vector4).set(sky('morning') ? e.skyMorning : 0, sky('noon') ? e.skyNoon : 0, sky('sunset') ? e.skySunset : 0, sky('overcast') ? e.skyOvercast : 0);
    (s.kSky!.value as THREE.Vector4).set(scaleOf('sky_morning'), scaleOf('sky_noon'), scaleOf('sky_sunset'), scaleOf('sky_overcast'));
    s.sMorning!.value = sky('morning') ?? black;
    s.sNoon!.value = sky('noon') ?? black;
    s.sSunset!.value = sky('sunset') ?? black;
    s.sOvercast!.value = sky('overcast') ?? black;

    for (const [layer, mesh] of [['bg', this.bg], ['fg', this.fg]] as const) {
      const cache = this.caches[layer];
      const u = mesh.material.uniforms;
      mesh.visible = !!cache?.set.tex.sky;
      if (!cache) continue;
      const has = (p: Pass) => {
        const tex = cache.set.tex[p];
        u[PASS_TEX[p]]!.value = tex ?? black;
        return tex ? cache.scale(p) : 0;
      };
      has('data');
      (u.cSky!.value as THREE.Vector3).set(...e.skyLight).multiplyScalar(has('sky'));
      for (const p of ['morning', 'noon', 'sunset', 'moon'] as const) (u[PASS_COLOR[p]]!.value as THREE.Vector3).set(...e[p]).multiplyScalar(has(p));
      u.cLantern!.value = e.lantern * has('lantern');
    }

    // Lichtstimmung für alles, was fällt
    const ex = e.exposure;
    const sun = new THREE.Vector3(e.morning[0] + e.noon[0] + e.sunset[0] + e.moon[0], e.morning[1] + e.noon[1] + e.sunset[1] + e.moon[1], e.morning[2] + e.noon[2] + e.sunset[2] + e.moon[2]);
    const dir = new THREE.Vector3(...e.keyDir).normalize();
    for (const f of [this.flakes, this.snow]) {
      const u = f.mesh.material.uniforms;
      (u.uAmbient!.value as THREE.Vector3).set(...e.skyLight).multiplyScalar(ex);
      (u.uSun!.value as THREE.Vector3).copy(sun).multiplyScalar(ex * 0.8);
      (u.uSunDir!.value as THREE.Vector3).copy(dir);
    }
    const kind = this.season ? KIND[this.season] : null;
    this.flakes.setCount(kind && fx.petals ? this.petals * kind.count * (0.55 + 0.75 * gust) : 0, this.frustum);
    this.flakes.step(dt, t, 0.3 + e.wind * (0.5 + 1.5 * gust), this.frustum);
    this.snow.setCount(e.snow * this.snowMax, this.frustum);
    (this.snow.mesh.material.uniforms.uKind!).value = 3;
    if (e.snow > 0) this.snow.step(dt, t, e.wind * (0.4 + 1.1 * gust), this.frustum);
    this.rain.visible = e.rain > 0.01;
    this.rain.material.uniforms.uSlant!.value = 0.03 + e.wind * 0.10;
    (this.rain.material.uniforms.uColor!.value as THREE.Vector3).set(...e.fogColor).multiplyScalar(ex * 1.25).addScalar(0.012);

    this.stepFlies(t, e.fireflies);
    this.stepBirds(dt, t, e, fx.birds);
    if (this.mix > 0) {
      this.mix = Math.max(0, this.mix - dt / 1.8);
      if (this.mix === 0) {
        this.previous?.dispose();
        this.previous = null;
      }
    }
  }

  private stepFlies(t: number, amount: number): void {
    const g = this.flies.geometry;
    const n = Math.round(26 * Math.min(1, amount));
    g.instanceCount = n;
    this.flies.visible = n > 0;
    if (!n) return;
    const p = g.getAttribute('aPos') as THREE.InstancedBufferAttribute;
    for (let i = 0; i < n; i++) {
      const a = i * 12.9898;
      const d = 7 + ((i * 7.31) % 12);
      const cx = (((i * 0.618) % 1) * 2 - 1) * d * 0.75;
      const x = cx + Math.sin(t * 0.19 + a) * 0.9 + Math.sin(t * 0.47 + a * 1.7) * 0.4;
      const y = EYE.y - 2.1 + 0.5 * Math.sin(t * 0.23 + a * 2.1) + 0.3 * Math.sin(t * 0.61 + a);
      const pulse = Math.max(0, Math.sin(t * (0.55 + (i % 5) * 0.08) + a * 3));
      p.setXYZW(i, x, y + 0.25, EYE.z - d + Math.cos(t * 0.17 + a) * 0.8, pulse * pulse * amount);
    }
    p.needsUpdate = true;
  }

  private stepBirds(dt: number, t: number, e: Env, on: boolean): void {
    const f = this.flock;
    const g = this.birds.geometry;
    if (f.t < 0) {
      this.birds.visible = false;
      // Vögel fliegen nur gelegentlich und nicht bei Nacht oder starkem Regen
      if (on && e.skyNight < 0.5 && e.rain < 0.6 && (f.next -= dt) <= 0) {
        f.t = 0;
        f.n = 1 + Math.floor(Math.random() * 5);
        f.dir = Math.random() < 0.5 ? -1 : 1;
        f.d = 55 + Math.random() * 60;
        f.y = 0.2 + Math.random() * 0.17;
        f.dur = ((this.frustum.right - this.frustum.left + 0.2) * f.d) / 10.5;
      }
      return;
    }
    f.t += dt;
    const p = g.getAttribute('aPos') as THREE.InstancedBufferAttribute;
    const w = g.getAttribute('aFlap') as THREE.InstancedBufferAttribute;
    g.instanceCount = f.n;
    this.birds.visible = true;
    const half = ((this.frustum.right - this.frustum.left) / 2 + 0.1) * f.d;
    for (let i = 0; i < f.n; i++) {
      const lag = i * 2.6 + Math.sin(i * 5.1) * 1.2;
      const x = f.dir * (-half + f.t * 10.5 - lag);
      const y = EYE.y + f.y * f.d + Math.sin(i * 3.3) * 1.5 + Math.sin(t * 0.7 + i) * 0.7;
      // Schlagen und Gleiten wechseln sich ab
      const glide = Math.max(0, Math.sin(t * 0.9 + i * 2.2)) > 0.72 ? 0.25 : 1;
      p.setXYZW(i, x, y, EYE.z - f.d - (i % 2) * 2, 0.62);
      w.setXY(i, glide === 1 ? t * 15 + i * 1.9 : 0.35, f.dir);
    }
    p.needsUpdate = w.needsUpdate = true;
    (this.birds.material.uniforms.uColor!.value as THREE.Vector3).set(...e.fogColor).multiplyScalar(0.16 * e.exposure);
    if (f.t > f.dur + f.n * 0.4) {
      f.t = -1;
      f.next = 35 + Math.random() * 110;
    }
  }

  render(): void {
    const { gl } = this;
    const old = gl.getRenderTarget();
    gl.setRenderTarget(this.target);
    gl.render(this.scene, this.camera);
    gl.setRenderTarget(old);
  }

  dispose(): void {
    this.gen++;
    this.caches.bg?.dispose();
    this.caches.fg?.dispose();
    this.skies.forEach((t) => t.dispose());
    this.target.dispose();
    this.previous?.dispose();
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
  }
}
