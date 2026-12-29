/**
 * Führt Aussenwelt, Raum und Nachbearbeitung zusammen und bestimmt, wann und wie fein gezeichnet
 * wird. Kennt keine Musikquelle; vom Plattenwechsler liest sie nur Positionen.
 */
import * as THREE from 'three';
import { director } from '../changer/link';
import { usePlayer } from '../state/player';
import { useSettings, type Quality, type Settings } from '../state/settings';
import { approach, environment, weightsFor, type Env } from './environment';
import { ON_STAND } from '../changer/choreography';
import { EYE, SLEEVE, frustum, tableLine, type Frustum } from './layout';
import { Outside } from './outside/Outside';
import { Post } from './post';
import { GpuTimer, PROFILES, Resolution } from './quality';
import { Room } from './room/Room';

export interface Stats {
  fps: number;
  gpu: number | null;
  cpu: number;
  scale: number;
  width: number;
  height: number;
  calls: number;
}

export class Stage {
  readonly outside: Outside;
  readonly room: Room;
  readonly post: Post;
  readonly stats: Stats = { fps: 0, gpu: null, cpu: 0, scale: 1, width: 0, height: 0, calls: 0 };
  view: Frustum = frustum(16 / 9);
  /** Aktueller Lichtzustand und Ziel. */
  env: Env;
  private goal: Env;
  private ready = false;
  private quality: Quality = 'balanced';
  private res = new Resolution(PROFILES.balanced);
  private timer: GpuTimer;
  private size = { w: 0, h: 0, dpr: 1 };
  private t = Math.random() * 400;
  private clouds = Math.random() * 300;
  private gust = 0.4;
  private drops = 0;
  private envKey = '';
  private ticket = 0;
  private trimAt = 0;
  private last = 0;
  private frames = 0;
  private bursts = 0;
  private since = 0;
  /** Für Prüfaufnahmen: feste Auflösung statt dynamischer. */
  fixedScale: number | null = null;
  /** Für reproduzierbare Aufnahmen: feste Uhrzeit. */
  clock: () => Date = () => new Date();

  constructor(private gl: THREE.WebGLRenderer) {
    gl.toneMapping = THREE.NoToneMapping;
    gl.outputColorSpace = THREE.SRGBColorSpace;
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = THREE.PCFShadowMap;
    gl.info.autoReset = false;
    this.outside = new Outside(gl);
    this.room = new Room(gl, this.outside);
    this.post = new Post(gl, this.room.scene, this.room.camera);
    this.timer = new GpuTimer(gl.getContext() as WebGL2RenderingContext);
    const s = useSettings.getState();
    this.env = this.goal = this.compute(s);
    this.room.lampLevel = this.lampTarget(s, this.env);
  }

  async load(): Promise<void> {
    const s = useSettings.getState();
    this.goal = this.compute(s);
    this.env = structuredClone(this.goal);
    await Promise.all([this.room.load(), this.outside.prepare(s.season, this.goal)]);
    this.envKey = this.key(s);
    await this.warmUp();
    // Erstes Bild noch hinter dem Vorhang zeichnen
    if (this.size.w) this.render(0, performance.now());
    this.ready = true;
  }

  /** Übersetzt alle Shader vorab und parallel, damit weder der Start noch ein Lichtwechsel stockt. */
  private async warmUp(): Promise<void> {
    const { gl } = this;
    gl.setRenderTarget(this.outside.target);
    const a = gl.compileAsync(this.outside.scene, this.outside.camera);
    gl.setRenderTarget(this.post.composer.inputBuffer);
    const b = gl.compileAsync(this.room.scene, this.room.camera);
    gl.setRenderTarget(null);
    await Promise.all([a, b]);
  }

  private compute(s: Settings): Env {
    return environment(weightsFor(s.time, this.clock()), s.weather, s.season, s.effects);
  }
  private key(s: Settings): string {
    const minute = s.time === 'auto' ? Math.floor(this.clock().getTime() / 60_000) : 0;
    return [s.season, s.time, s.weather, minute, JSON.stringify(s.effects)].join();
  }
  private lampTarget(s: Settings, e: Env): number {
    return s.lamp === 'on' ? 1 : s.lamp === 'off' ? 0 : e.lampAuto;
  }

  setQuality(q: Quality): void {
    this.quality = q;
    const p = PROFILES[q];
    this.res.profile(p);
    if (!this.timer.available) this.res.unmeasured();
    this.post.profile(p, this.gl);
    this.outside.petals = p.petals;
    this.outside.snowMax = p.snow;
    this.room.setShadowSize(p.shadow);
    this.applySize();
  }

  resize(w: number, h: number, dpr: number): void {
    if (this.size.w && (w !== this.size.w || h !== this.size.h || dpr !== this.size.dpr)) this.res.recheck(performance.now() + 1500);
    this.size = { w, h, dpr };
    this.applySize();
    this.layoutListeners.forEach((fn) => fn());
  }

  private layoutListeners = new Set<() => void>();
  /** Meldet jede neue Bildgrösse, nachdem der Ausschnitt berechnet ist. */
  onLayout(fn: () => void): () => void {
    this.layoutListeners.add(fn);
    return () => this.layoutListeners.delete(fn);
  }

  private applySize(): void {
    const { w, h, dpr } = this.size;
    if (!w || !h) return;
    const scale = this.fixedScale ?? this.res.scale;
    const ratio = dpr * scale;
    this.gl.setPixelRatio(ratio);
    this.gl.setSize(w, h, false);
    this.post.composer.setSize(w, h, false);
    this.view = frustum(w / h);
    const pw = Math.floor(w * ratio);
    const ph = Math.floor(h * ratio);
    this.outside.resize(this.view, pw, ph);
    this.room.resize(this.view);
    const geo = this.post.grade.uniforms.get('uBeamGeo')!.value as THREE.Vector4;
    geo.x = tableLine(this.view);
    Object.assign(this.stats, { scale, width: pw, height: ph });
  }

  /** Wird bei jedem Bildschirmtakt aufgerufen; zeichnet nur so oft, wie die Stufe vorsieht. */
  tick(now: number): void {
    if (!this.ready || document.hidden) {
      this.last = now;
      return;
    }
    const step = 1000 / PROFILES[this.quality].fps;
    const since = now - this.last;
    if (this.fixedScale === null && this.timer.available && this.res.poll(now)) {
      // Stossmessung: in jedem Takt zwei Bilder, bis die Grafikeinheit voll taktet
      this.last = now;
      this.render(Math.min(0.1, since / 1000), now);
      this.render(0, now);
      if (++this.bursts > 150) this.res.finish(now + 5 * 60_000);
      return;
    }
    this.bursts = 0;
    if (since < step - 2.5) return;
    // Rest mitnehmen, damit der Takt im Mittel stimmt
    this.last = since > step * 4 ? now : now - Math.min(since - step, step * 0.5);
    this.render(Math.min(0.1, since / 1000), now);
    if (this.fixedScale === null && this.res.push(since, now)) this.applySize();
  }

  render(dt: number, now: number): void {
    const c0 = performance.now();
    const s = useSettings.getState();
    this.t += dt;
    this.clouds += dt;
    // Böen: langsames, unregelmässiges An- und Abschwellen
    const g = 0.5 + 0.28 * Math.sin(this.t * 0.11) + 0.2 * Math.sin(this.t * 0.043 + 2) + 0.16 * Math.sin(this.t * 0.27 + 1);
    this.gust += (Math.min(1, Math.max(0.05, g)) - this.gust) * Math.min(1, dt * 0.8);

    const key = this.key(s);
    if (key !== this.envKey) this.retarget(s, key);
    const moving = approach(this.env, this.goal, dt, 1.15);
    if (!moving && this.trimAt && now > this.trimAt) {
      this.trimAt = 0;
      this.outside.trim(this.goal);
    }
    this.room.lampLevel += (this.lampTarget(s, this.goal) - this.room.lampLevel) * Math.min(1, dt * 5);
    // Scheibe trocknet langsam und wird schneller nass
    const wet = s.effects.rainOnGlass ? this.goal.rain : 0;
    this.drops += (wet - this.drops) * Math.min(1, dt * (wet > this.drops ? 0.5 : 0.22));
    if (Math.abs(this.drops) < 0.004 && wet === 0) this.drops = 0;

    director.tick(dt);
    const p = usePlayer.getState();
    const spinning = p.source === 'spotify' ? s.spotifySpin : p.playing;
    this.outside.update(dt, this.t, this.env, this.gust, this.clouds, s.effects);
    this.room.update(dt, this.t, this.env, director, spinning, this.drops);

    const grade = this.post.grade;
    grade.set('uTime', this.t % 1000);
    grade.set('uBeam', s.effects.dust ? this.env.beam : 0);
    const bc = grade.uniforms.get('uBeamColor')!.value as THREE.Vector3;
    const [kr, kg, kb] = this.env.key;
    const km = Math.max(kr, kg, kb, 1e-3);
    bc.set(kr / km, kg / km, kb / km);
    const geo = grade.uniforms.get('uBeamGeo')!.value as THREE.Vector4;
    const [dx, dy] = this.env.keyDir;
    const dl = Math.hypot(dx, dy) || 1;
    geo.y = dx / dl;
    geo.z = dy / dl;

    this.gl.info.reset();
    this.timer.begin();
    this.outside.render();
    this.post.composer.render(dt);
    this.timer.end();
    this.stats.calls = this.gl.info.render.calls;

    const cpu = performance.now() - c0;
    this.stats.cpu += (cpu - this.stats.cpu) * 0.1;
    const ms = this.timer.poll();
    if (ms !== null) this.stats.gpu = this.stats.gpu === null ? ms : this.stats.gpu + (ms - this.stats.gpu) * 0.1;
    if (ms !== null && this.fixedScale === null && this.res.burst && this.res.calibrate(ms, now)) this.applySize();
    this.frames++;
    if (now - this.since > 1000) {
      this.stats.fps = (this.frames * 1000) / (now - this.since);
      this.frames = 0;
      this.since = now;
    }
  }

  private retarget(s: Settings, key: string): void {
    this.envKey = key;
    const goal = this.compute(s);
    const ticket = ++this.ticket;
    void this.outside
      .prepare(s.season, goal)
      .then(() => {
        if (ticket !== this.ticket) return;
        this.goal = goal;
        this.trimAt = performance.now() + 9000;
      })
      .catch((e: unknown) => console.error('Landschaft konnte nicht geladen werden', e));
  }

  /** Für Prüfaufnahmen: Zustand sofort herstellen. */
  async settle(scale: number | null = null): Promise<void> {
    if (scale !== this.fixedScale) {
      this.fixedScale = scale;
      this.applySize();
    }
    const s = useSettings.getState();
    const goal = this.compute(s);
    this.envKey = this.key(s); // damit der laufende Takt nicht gleichzeitig überblendet
    await this.outside.prepare(s.season, goal);
    this.ticket++;
    this.goal = goal;
    this.env = structuredClone(goal);
    if (this.outside.mix > 0) this.outside.mix = 1e-6;
    this.drops = s.effects.rainOnGlass ? goal.rain : 0;
    this.room.lampLevel = this.lampTarget(s, goal);
  }

  /** Name der Grafikeinheit laut WebGL. */
  get renderer(): string {
    const gl = this.gl.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  }

  get lampOn(): boolean {
    return this.lampTarget(useSettings.getState(), this.goal) > 0.3;
  }

  /** Quadrat in CSS-Pixeln, das die Hülle auf dem Ständer genau überdeckt. */
  sleeveRect(): { x: number; y: number; size: number } {
    const { w, h } = this.size;
    const s = SLEEVE.size / 2;
    const cos = Math.cos(ON_STAND.pitch);
    const sin = Math.sin(ON_STAND.pitch);
    const pts = [[-s, -s], [s, -s], [-s, s], [s, s]].map(([x, y]) => this.project(ON_STAND.x + x!, ON_STAND.y + y! * cos, ON_STAND.z + y! * sin));
    const xs = pts.map((p) => p.x * w);
    const ys = pts.map((p) => p.y * h);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const size = Math.ceil(Math.max(x1 - x0, y1 - y0)) + 2;
    return { x: Math.round((x0 + x1 - size) / 2), y: Math.round(y1 - size + 1), size };
  }

  /** Bildschirmposition eines Raumpunkts (0..1). */
  project(x: number, y: number, z: number): { x: number; y: number } {
    const f = this.view;
    const d = EYE.z - z;
    return { x: ((x - EYE.x) / d - f.left) / (f.right - f.left), y: 1 - ((y - EYE.y) / d - f.bottom) / (f.top - f.bottom) };
  }
}
