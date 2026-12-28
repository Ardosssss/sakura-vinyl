/** Innenraum: Tisch, Plattenspieler, Hüllen, Lampe, Fensterrahmen und Scheibe. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ON_DECK, SETTLE_DROP, pullSlot, stackPose, type Pose } from '../../changer/choreography';
import type { Director, StackItem } from '../../changer/director';
import type { Env } from '../environment';
import { ARM, BONSAI, CUP, DECK, EYE, LAMP, RECORD, SLEEVE, STACK, STAND, WINDOW_Z, type Frustum } from '../layout';
import type { Outside } from '../outside/Outside';
import { GLASS_FRAG, GLASS_VERT } from '../outside/shaders';
import { frameGeometry, opening } from './frame';
import { lit, roomEnvironment } from './light';
import { badgeText, loadWoods, propMaterials, vinyl, washiGlow } from './materials';
import { TableShade, type Occluder } from './shade';
import { Sleeve, setCoverAnisotropy } from './sleeve';

export type Spot = 'lamp' | 'cover' | 'deck' | 'stack' | 'window';
const TURN = ((100 / 3) * Math.PI * 2) / 60;
const LAMP_Y = 0.165;

class Disc {
  readonly root = new THREE.Group();
  private turn = new THREE.Group();
  private center = { value: new THREE.Vector3() };
  spin = 0;

  constructor(geometry: THREE.BufferGeometry) {
    const mesh = new THREE.Mesh(geometry, vinyl(this.center));
    mesh.position.y = -RECORD.thickness / 2;
    mesh.castShadow = mesh.receiveShadow = true;
    const tilt = new THREE.Group();
    tilt.rotation.x = Math.PI / 2;
    this.turn.add(mesh);
    tilt.add(this.turn);
    this.root.add(tilt);
    this.root.rotation.order = 'YXZ';
  }
  place(p: Pose): void {
    this.root.position.set(p.x, p.y, p.z);
    this.root.rotation.set(p.pitch, p.yaw, 0);
    this.turn.rotation.y = -this.spin;
    this.center.value.copy(this.root.position);
  }
}

export class Room {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera();
  readonly spots: Partial<Record<Spot, THREE.Object3D>> = {};
  readonly key = new THREE.DirectionalLight(0xffffff, 1);
  readonly spot = new THREE.SpotLight(0xffbe7a, 0, 4, 1.18, 0.9, 2);
  readonly glow = new THREE.PointLight(0xffbe7a, 0, 5, 2);
  hover: Spot | null = null;
  lampLevel = 0;
  private hoverK: Record<Spot, number> = { lamp: 0, cover: 0, deck: 0, stack: 0, window: 0 };
  private nodes: Record<string, THREE.Object3D> = {};
  private led: THREE.MeshBasicMaterial | null = null;
  private frame: THREE.Mesh | null = null;
  private glass: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private blockers = new THREE.Group();
  private shade = new TableShade();
  private discs: [Disc, Disc] | null = null;
  private sleeves: [Sleeve, Sleeve] | null = null;
  private stack = new Map<StackItem, Sleeve>();
  private spare: Sleeve[] = [];
  private lastOld: object | null = null;
  private lastNew: object | null = null;
  private platter = 0;
  private press = { start: 0, stop: 0 };
  private wasPlaying = false;
  private ledK = 0;
  /** Schatten nur neu berechnen, wenn sich etwas bewegt. */
  private poseKey = '';
  private still = 0;

  constructor(
    private gl: THREE.WebGLRenderer,
    private outside: Outside,
  ) {
    this.camera.position.set(EYE.x, EYE.y, EYE.z);
    this.camera.updateMatrixWorld();
    this.scene.environment = roomEnvironment(gl);
    this.scene.background = new THREE.Color(0x020202);
    lit.uShade.value = this.shade.target.texture;
    lit.uLampPos.value.set(LAMP.x, LAMP_Y, LAMP.z, 0.072);

    this.key.castShadow = true;
    this.key.target.position.set(0, 0.1, -0.35);
    const c = this.key.shadow.camera;
    c.top = 1.25;
    c.bottom = -1.25;
    c.near = 0.2;
    c.far = 6;
    this.key.shadow.bias = -0.0006;
    // Gut ein Schattentexel, sonst flimmert die 4 mm dünne Hüllenkante
    this.key.shadow.normalBias = 0.0036;
    this.spot.position.set(LAMP.x, LAMP_Y + 0.05, LAMP.z);
    this.spot.target.position.set(LAMP.x - 1, -0.12, LAMP.z + 0.46);
    this.spot.castShadow = true;
    this.spot.shadow.camera.near = 0.125;
    this.spot.shadow.camera.far = 3.2;
    this.spot.shadow.bias = -0.0008;
    this.spot.shadow.normalBias = 0.001;
    this.glow.position.set(LAMP.x, LAMP_Y + 0.02, LAMP.z);
    this.scene.add(this.key, this.key.target, this.spot, this.spot.target, this.glow, this.blockers);

    this.glass = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShaderMaterial({
        vertexShader: GLASS_VERT,
        fragmentShader: GLASS_FRAG,
        uniforms: {
          uLand: { value: null }, uPrev: { value: null }, uPrevMix: { value: 0 }, uRegion: { value: outside.region }, uDrops: { value: 0 }, uFogged: { value: 0 }, uTime: { value: 0 },
          uReflect: { value: new THREE.Vector3() }, uEye: { value: new THREE.Vector3(EYE.x, EYE.y, EYE.z) }, uGlow: { value: new THREE.Vector4() }, uGlowColor: { value: new THREE.Vector3() },
        },
      }),
    );
    this.glass.position.z = WINDOW_Z - 0.004;
    this.scene.add(this.glass);
    this.spots.window = this.glass;
  }

  async load(): Promise<void> {
    const anisotropy = Math.min(8, this.gl.capabilities.getMaxAnisotropy());
    setCoverAnisotropy(anisotropy);
    const [gltf, woods] = await Promise.all([new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/props.glb`), loadWoods(anisotropy)]);
    const mats = propMaterials(woods);
    this.led = mats.led as THREE.MeshBasicMaterial;
    gltf.scene.traverse((o) => {
      this.nodes[o.name] ??= o;
      if (!(o instanceof THREE.Mesh)) return;
      const name = (o.material as THREE.Material).name;
      const m = mats[name];
      if (m) o.material = m;
      else if (name !== 'vinyl') console.warn('Unbekanntes Material', name);
      o.castShadow = !/^(table|led|tea|lampShade|scale|platterDots)/.test(o.name);
      o.receiveShadow = !/^(led|lampShade)/.test(o.name);
      // Grosse oder unbeteiligte Netze kosten beim Anpeilen mit der Maus nur Zeit
      if (/^(table|bonsai|cup|tea|tray)/i.test(o.name)) o.raycast = () => {};
    });
    const n = this.nodes;
    const record = n.record as THREE.Mesh;
    record.removeFromParent();
    this.discs = [new Disc(record.geometry), new Disc(record.geometry)];
    this.sleeves = [new Sleeve(true), new Sleeve(true)];
    n.deck!.add(badgeText());
    n.stand!.position.set(STAND.x, 0, STAND.z);
    n.lamp!.position.set(LAMP.x, 0, LAMP.z);
    n.lamp!.rotation.y = 0.35;
    n.cup!.position.set(CUP.x, 0, CUP.z);
    n.bonsai!.position.set(BONSAI.x, 0, BONSAI.z);
    n.bonsai!.rotation.y = 0.25;
    this.frame = new THREE.Mesh(new THREE.BufferGeometry(), woods.frame);
    this.frame.castShadow = this.frame.receiveShadow = true;
    this.frame.raycast = () => {};
    const cover = new THREE.Group();
    cover.add(n.stand!, this.sleeves[0].mesh, this.sleeves[1].mesh);
    const stack = new THREE.Group();
    stack.name = 'stack';
    this.spots.cover = cover;
    this.spots.stack = stack;
    this.spots.lamp = n.lamp!;
    this.spots.deck = n.deck!;
    this.scene.add(n.table!, n.deck!, n.lamp!, n.cup!, n.bonsai!, cover, stack, this.frame, this.discs[0].root, this.discs[1].root);
    this.resize(this.frustum);
  }

  /** Zu welchem bedienbaren Gegenstand ein getroffenes Netz gehört. */
  spotOf(o: THREE.Object3D): Spot | null {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) {
      if (this.discs?.some((d) => d.root === p)) return 'deck';
      for (const s of Object.keys(this.spots) as Spot[]) if (this.spots[s] === p) return s;
    }
    return null;
  }

  private frustum: Frustum = { left: -0.87, right: 0.87, top: 0.415, bottom: -0.565 };

  resize(f: Frustum): void {
    this.frustum = f;
    const n = 0.05;
    this.camera.projectionMatrix.makePerspective(f.left * n, f.right * n, f.top * n, f.bottom * n, n, 60);
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    this.camera.near = n;
    this.camera.far = 60;
    const o = opening(f);
    lit.uWin.value.set(o.x0, o.y0, o.x1, o.y1);
    lit.uRegion.value.copy(this.outside.region);
    this.glass.scale.set(o.x1 - o.x0, o.y1 - o.y0, 1);
    this.glass.position.x = (o.x0 + o.x1) / 2;
    this.glass.position.y = (o.y0 + o.y1) / 2;
    if (this.frame) {
      this.frame.geometry.dispose();
      this.frame.geometry = frameGeometry(o, f);
    }
    // Unsichtbare Wände: gerichtetes Licht gelangt nur durch die Fensteröffnung herein
    this.blockers.traverse((b) => b instanceof THREE.Mesh && b.geometry.dispose());
    this.blockers.clear();
    const mat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
    const wall = (x0: number, x1: number, y0: number, y1: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), mat);
      m.position.set((x0 + x1) / 2, (y0 + y1) / 2, WINDOW_Z);
      m.castShadow = true;
      m.raycast = () => {};
      this.blockers.add(m);
    };
    wall(-6, 6, o.y1, 5);
    wall(-6, o.x0, -1, o.y1);
    wall(o.x1, 6, -1, o.y1);
    // Der Schattenbereich muss den sichtbaren Tisch abdecken, sonst endet der Schatten des Sturzes mitten im Bild
    const c = this.key.shadow.camera;
    c.right = Math.max(1.75, f.right * 1.95);
    c.left = -c.right;
    c.top = Math.max(1.25, f.top * 2.1);
    c.updateProjectionMatrix();
    this.poseKey = '';
  }

  update(dt: number, t: number, e: Env, director: Director, playing: boolean, drops: number): void {
    lit.uLand.value = this.outside.target.texture;
    lit.uTime.value = t;
    lit.uWinGain.value = e.window;
    const ex = e.exposure;
    lit.uRoom.value.set(...e.room).multiplyScalar(ex * 1.6);
    lit.uRoom.value.x += 0.055 * this.lampLevel;
    lit.uRoom.value.y += 0.03 * this.lampLevel;
    lit.uRoom.value.z += 0.014 * this.lampLevel;

    const g = this.glass.material.uniforms;
    g.uLand!.value = this.outside.target.texture;
    g.uPrev!.value = this.outside.previous?.texture ?? null;
    g.uPrevMix!.value = this.outside.mix * this.outside.mix * (3 - 2 * this.outside.mix);
    g.uDrops!.value = drops;
    g.uFogged!.value = Math.min(1, drops * 0.55);
    g.uTime!.value = t % 7200;
    (g.uReflect!.value as THREE.Vector3).copy(lit.uRoom.value);
    // Spiegelbild der Lampe hinter der Scheibe
    const zi = 2 * WINDOW_Z - LAMP.z;
    const k = (EYE.z - WINDOW_Z) / (EYE.z - zi);
    (g.uGlow!.value as THREE.Vector4).set(EYE.x + (LAMP.x - EYE.x) * k, EYE.y + (LAMP_Y - EYE.y) * k, 0.072 * k * 1.15, this.lampLevel);
    (g.uGlowColor!.value as THREE.Vector3).set(3.2, 1.75, 0.8);

    this.light(e);
    this.discsAndSleeves(dt, director);
    this.deck(dt, director, playing);

    for (const s of Object.keys(this.hoverK) as Spot[]) this.hoverK[s] += ((this.hover === s ? 1 : 0) - this.hoverK[s]) * Math.min(1, dt * 9);
    this.shadows(director);
  }

  private light(e: Env): void {
    const d = new THREE.Vector3(...e.keyDir).normalize();
    this.key.position.copy(this.key.target.position).addScaledVector(d, 3.2);
    const m = Math.max(...e.key, 1e-4);
    this.key.color.setRGB(e.key[0] / m, e.key[1] / m, e.key[2] / m);
    this.key.intensity = m * e.exposure;
    this.key.shadow.radius = 1.2 + e.keySoft * 5.5;
    lit.uDapple.value.set(d.x, d.y, d.z, e.dapple);
    const L = this.lampLevel * (1 + 0.12 * this.hoverK.lamp);
    this.spot.intensity = 1.15 * L;
    this.glow.intensity = 0.34 * L;
    // Lichter bleiben immer angemeldet: Ändert sich ihre Anzahl, übersetzt three alle Materialien neu
    washiGlow.value.set(1.5, 1.02, 0.44).multiplyScalar(L);
    lit.uLampColor.value.set(2.4, 1.55, 0.7).multiplyScalar(L);
  }

  private discsAndSleeves(dt: number, director: Director): void {
    if (!this.discs || !this.sleeves) return;
    const { rig } = director;
    // Rollentausch: Die neue Platte wird zur aufliegenden – Objekte tauschen, damit nichts springt
    if (director.oldDisc !== this.lastOld && director.oldDisc && director.oldDisc === this.lastNew) {
      this.discs.reverse();
      this.sleeves.reverse();
      this.discs[1].spin = 0;
    }
    this.lastOld = director.oldDisc;
    this.lastNew = director.newDisc;

    const [od, nd] = this.discs;
    const [os, ns] = this.sleeves;
    const changing = director.changing;
    const phase = director.state.type === 'changing' ? director.state.phase : null;
    const turn = dt * TURN * rig.speed;
    this.platter = (this.platter + turn) % (Math.PI * 2);
    if (Math.abs(rig.oldRecord.y - ON_DECK.y) < 2e-4) od.spin = (od.spin + turn) % (Math.PI * 2);
    if (changing && Math.abs(rig.newRecord.y - ON_DECK.y) < 2e-4) nd.spin = (nd.spin + turn) % (Math.PI * 2);

    od.root.visible = !!director.oldDisc;
    nd.root.visible = changing && (phase === 'place' || rig.newSleeve.open > 0.01);
    od.place(rig.oldRecord);
    nd.place(rig.newRecord);

    os.mesh.visible = !!director.oldDisc;
    if (director.oldDisc) void os.setCover(director.oldDisc.cover);
    const h = changing ? 0 : this.hoverK.cover;
    os.place({ ...rig.oldSleeve, y: rig.oldSleeve.y + 0.003 * h, pitch: rig.oldSleeve.pitch + 0.035 * h }, rig.oldSleeve.open);
    ns.mesh.visible = changing;
    ns.place(rig.newSleeve, rig.newSleeve.open);
    if (director.newDisc) void ns.setCover(director.newDisc.cover);

    // Stapel
    const slot = pullSlot(director.stack.length);
    const group = this.spots.stack!;
    for (const [item, s] of this.stack)
      if (!director.stack.includes(item)) {
        this.stack.delete(item);
        s.mesh.visible = false;
        this.spare.push(s);
      }
    director.stack.forEach((item, i) => {
      let s = this.stack.get(item);
      if (!s) {
        s = this.spare.pop() ?? new Sleeve(false);
        if (!s.mesh.parent) group.add(s.mesh);
        this.stack.set(item, s);
      }
      void s.setCover(item.cover);
      const p = stackPose(i, item.jitter);
      const top = i === director.stack.length - 1 ? this.hoverK.stack * (changing ? 0 : 1) : 0;
      s.mesh.visible = !(changing && i === slot);
      s.place({ ...p, y: p.y - (changing && i > slot ? rig.settle * SETTLE_DROP : 0) + 0.004 * top, z: p.z + 0.012 * top, pitch: p.pitch + 0.03 * top });
    });
  }

  private deck(dt: number, director: Director, playing: boolean): void {
    const n = this.nodes;
    if (!n.platter) return;
    const { rig } = director;
    n.platter.rotation.y = -this.platter;
    // Die Nadel sitzt seitlich versetzt zum Rohr, daher der feste Winkelausgleich
    n.armYaw!.rotation.y = Math.asin(0.013116 / ARM.reach) - rig.armYaw;
    n.armPitch!.rotation.x = -ARM.lift * rig.armLift;
    if (playing !== this.wasPlaying) {
      this.press[playing ? 'start' : 'stop'] = 1;
      this.wasPlaying = playing;
    }
    for (const [k, node] of [['start', n.btnStart], ['stop', n.btnStop]] as const) {
      this.press[k] = Math.max(0, this.press[k] - dt * 2.6);
      node!.position.y = -0.0026 * Math.sin(Math.PI * Math.min(1, this.press[k])) + 0.0004 * this.hoverK.deck;
    }
    this.ledK += ((playing || director.changing ? 1 : 0.12) - this.ledK) * Math.min(1, dt * 6);
    this.led?.color.setRGB(4.2 * this.ledK, 1.35 * this.ledK, 0.28 * this.ledK);
  }

  /** Schattenkarten und Tischschatten nur bei Bewegung erneuern. */
  private shadows(director: Director): void {
    const { rig } = director;
    const p = this.key.position;
    const key = [rig.armYaw, rig.armLift, this.hoverK.cover, this.hoverK.stack, p.x, p.y, p.z, this.key.shadow.radius].map((v) => v.toFixed(3)).join() + (director.changing ? performance.now() : '') + (director.oldDisc ? 1 : 0) + (this.lampLevel > 0.004);
    this.still = key === this.poseKey ? this.still + 1 : 0;
    this.poseKey = key;
    this.gl.shadowMap.autoUpdate = false;
    if (this.still < 2) this.gl.shadowMap.needsUpdate = true;

    const flat = (q: Pose, r: number, round = false): Occluder => ({ c: [q.x, q.y, q.z], h: round ? [r, r, 0.0016] : [r, r, SLEEVE.thickness / 2], pitch: q.pitch, yaw: q.yaw, round });
    const items: Occluder[] = [
      { c: [DECK.x, 0.065, DECK.z], h: [DECK.width / 2, 0.043, DECK.depth / 2] },
      { c: [STACK.x, 0.0135, STACK.z], h: [0.158, 0.0135, 0.158], yaw: STACK.yaw },
      { c: [LAMP.x, 0.165, LAMP.z], h: [0.078, 0.162, 0.078], yaw: 0.35, pass: 0.15 },
      { c: [LAMP.x, 0.01, LAMP.z], h: [0.09, 0.0095, 0.09], yaw: 0.35 },
      { c: [CUP.x, 0.041, CUP.z], h: [0.032, 0.033, 0.032], yaw: 0.6 },
      { c: [CUP.x, 0.003, CUP.z], h: [0.045, 0.004, 0.045], round: true },
      { c: [BONSAI.x, 0.035, BONSAI.z], h: [0.122, 0.022, 0.082], yaw: 0.25 },
      { c: [BONSAI.x, 0.21, BONSAI.z], h: [0.14, 0.085, 0.085], pass: 0.4, round: true },
      { c: [STAND.x, 0.022, STAND.z - 0.01], h: [0.105, 0.012, 0.062] },
    ];
    if (director.oldDisc) items.push(flat(rig.oldSleeve, SLEEVE.size / 2), flat(rig.oldRecord, RECORD.radius, true));
    if (director.changing) items.push(flat(rig.newSleeve, SLEEVE.size / 2), flat(rig.newRecord, RECORD.radius, true));
    this.shade.update(this.gl, lit.uWin.value, items);
  }

  setShadowSize(n: number): void {
    for (const l of [this.key, this.spot]) {
      const s = l === this.key ? n : Math.round(n / 2);
      if (l.shadow.mapSize.x === s) continue;
      l.shadow.mapSize.set(s, s);
      l.shadow.map?.dispose();
      l.shadow.map = null;
    }
    this.poseKey = '';
  }
}
