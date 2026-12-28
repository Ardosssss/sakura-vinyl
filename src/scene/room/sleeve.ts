/** Kartonhülle als echte Geometrie: zwei Deckel mit Dicke, rechts offen, leicht aufbiegbar. */
import * as THREE from 'three';
import { neutralCover } from '../../covers/demo';
import type { Pose } from '../../changer/choreography';
import { SLEEVE } from '../layout';
import { makeLit } from './light';

const S = SLEEVE.size;
const H = SLEEVE.thickness / 2;
const PANEL = 0.0006;
const CORNER = 0.0022;

let shared: THREE.BufferGeometry | null = null;

/** Gruppen: 0 = Vorderseite (Cover), 1 = Rückseite, 2 = Kanten und Innenseiten. */
export function sleeveGeometry(): THREE.BufferGeometry {
  if (shared) return shared;
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const side: number[] = [];
  const index: [number[], number[], number[]] = [[], [], []];
  const n = 18;

  const grid = (z: number, sgn: number, normal: number, group: 0 | 1 | 2) => {
    const base = pos.length / 3;
    for (let j = 0; j <= n; j++)
      for (let i = 0; i <= n; i++) {
        const u = i / n;
        const v = j / n;
        pos.push((u - 0.5) * S, (v - 0.5) * S, z);
        nor.push(0, 0, normal);
        uv.push(group === 1 ? 1 - u : u, v);
        side.push(sgn);
      }
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const a = base + j * (n + 1) + i;
        const q = normal > 0 ? [a, a + 1, a + n + 2, a, a + n + 2, a + n + 1] : [a, a + n + 2, a + 1, a, a + n + 1, a + n + 2];
        index[group].push(...q);
      }
  };
  grid(H, 1, 1, 0);
  grid(-H, -1, -1, 1);
  grid(H - PANEL, 1, -1, 2);
  grid(-H + PANEL, -1, 1, 2);

  // Geschlossene Kanten: oben, links (Rücken), unten – mit gerundeten Ecken
  const half = S / 2;
  const path: [number, number, number, number][] = [];
  const seg = 10;
  for (let i = 0; i <= seg; i++) path.push([half - (i / seg) * (S - CORNER), half, 0, 1]);
  for (let i = 1; i <= 4; i++) {
    const a = Math.PI / 2 + (i / 4) * (Math.PI / 2);
    path.push([-half + CORNER + Math.cos(a) * CORNER, half - CORNER + Math.sin(a) * CORNER, Math.cos(a), Math.sin(a)]);
  }
  for (let i = 1; i <= seg; i++) path.push([-half, half - CORNER - (i / seg) * (S - 2 * CORNER), -1, 0]);
  for (let i = 1; i <= 4; i++) {
    const a = Math.PI + (i / 4) * (Math.PI / 2);
    path.push([-half + CORNER + Math.cos(a) * CORNER, -half + CORNER + Math.sin(a) * CORNER, Math.cos(a), Math.sin(a)]);
  }
  for (let i = 1; i <= seg; i++) path.push([-half + CORNER + (i / seg) * (S - CORNER), -half, 0, -1]);
  // leicht gerundeter Querschnitt der Kante
  const prof: [number, number][] = [[-1, 0], [-0.72, 0.9], [0.72, 0.9], [1, 0]];
  const base = pos.length / 3;
  path.forEach(([x, y, nx, ny], k) => {
    for (const [z, out] of prof) {
      pos.push(x + nx * out * 0.0003, y + ny * out * 0.0003, z * H);
      const l = Math.hypot(1, z * 0.8);
      nor.push(nx / l, ny / l, (z * 0.8) / l);
      uv.push(k / path.length, z * 0.5 + 0.5);
      side.push(z);
    }
  });
  for (let k = 0; k < path.length - 1; k++)
    for (let j = 0; j < 3; j++) {
      const a = base + k * 4 + j;
      index[2].push(a, a + 5, a + 1, a, a + 4, a + 5);
    }
  // Lippen an der Öffnung. Sie sind schmaler als ein Bildpunkt und nehmen deshalb Farbe und Licht des Deckels an,
  // sonst blitzen sie als Punktreihe auf
  for (const sgn of [1, -1]) {
    const b = pos.length / 3;
    for (let j = 0; j <= n; j++)
      for (const z of [H, H - PANEL]) {
        pos.push(half, (j / n - 0.5) * S, sgn * z);
        nor.push(0.3, 0, sgn * 0.954);
        uv.push(1, j / n);
        side.push(sgn);
      }
    for (let j = 0; j < n; j++) {
      const a = b + j * 2;
      index[0].push(...(sgn > 0 ? [a, a + 1, a + 2, a + 1, a + 3, a + 2] : [a, a + 2, a + 1, a + 1, a + 2, a + 3]));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
  g.setIndex(index.flat());
  let o = 0;
  index.forEach((ix, i) => {
    g.addGroup(o, ix.length, i);
    o += ix.length;
  });
  return (shared = g);
}

const OPEN_VERT = /* glsl */ `
attribute float aSide; uniform float uOpen;
float svBulge(vec2 p){ float x=clamp(p.x/${S.toFixed(4)}+.5,0.,1.); float y=2.*p.y/${S.toFixed(4)}; return ${SLEEVE.openBulge.toFixed(4)}*uOpen*pow(x,1.7)*(1.-y*y); }
// Geschlossen liegen die Deckel an der Öffnung aufeinander, erst beim Öffnen entsteht ein Spalt
float svPinch(vec2 p){ return ${(H - PANEL).toFixed(5)}*max(0.,1.-uOpen*4.)*smoothstep(.96,1.,p.x/${S.toFixed(4)}+.5); }
`;

function openable(extra?: (s: { vertexShader: string; fragmentShader: string }) => void) {
  return (s: { vertexShader: string; fragmentShader: string }) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${OPEN_VERT}`)
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        if(uOpen>.001){ float e=.004; vec2 g=vec2(svBulge(position.xy+vec2(e,0.))-svBulge(position.xy-vec2(e,0.)),svBulge(position.xy+vec2(0.,e))-svBulge(position.xy-vec2(0.,e)))/(2.*e); if(abs(normal.z)>.9) objectNormal=normalize(objectNormal-vec3(g*sign(aSide*normal.z),0.)); }`,
      )
      .replace('#include <begin_vertex>', `#include <begin_vertex>\ntransformed.z+=aSide*(svBulge(position.xy)-svPinch(position.xy));`);
    extra?.(s);
  };
}

/** Runde Ecken der Deckel und feine Kartonstruktur; das Bild selbst bleibt unverändert. */
const board = (paper: boolean) => (s: { fragmentShader: string }) => {
  s.fragmentShader = s.fragmentShader
    .replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      { vec2 c=abs(vSvUv-.5)*${S.toFixed(4)}-(${(S / 2 - CORNER).toFixed(5)}); if(c.x>0.&&c.y>0.&&length(c)>${CORNER.toFixed(5)}) discard; }
      ${paper ? 'diffuseColor.rgb*=.93+.12*vnoise(vSvUv*vec2(230.,170.));' : ''}`,
    )
    .replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
      { vec2 q=vSvUv*620.; float fade=1.-smoothstep(.25,.9,length(fwidth(q))); if(fade>.01){ float h=vnoise(q); vec2 g=vec2(vnoise(q+vec2(.6,0.))-h,vnoise(q+vec2(0.,.6))-h); normal=normalize(normal+(dFdx(vViewPosition)*0.)+vec3(g*.045*fade,0.)); } }`,
    )
    .replace('#include <common>', '#include <common>\nvarying vec2 vSvUv;');
};
const passUv = (s: { vertexShader: string }) => {
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vSvUv;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSvUv=uv;');
};

/** Innenseiten liegen im Dunkeln und hellen sich erst auf, wenn sich die Hülle öffnet. */
const inside = (s: { vertexShader: string; fragmentShader: string }) => {
  s.vertexShader = s.vertexShader
    .replace('#include <common>', '#include <common>\nvarying float vSvIn;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSvIn=abs(normal.z)>.9?mix(.15,.45,uOpen):1.;');
  s.fragmentShader = s.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vSvIn;')
    .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb*=vSvIn;');
};

let back: THREE.MeshStandardMaterial | null = null;
let edge: THREE.MeshStandardMaterial | null = null;
const closed = { value: 0 };

export class Sleeve {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial[]>;
  private front: THREE.MeshStandardMaterial;
  private open: THREE.IUniform;
  private url: string | null | undefined;

  /** `movable`: eigene Öffnung; gestapelte Hüllen teilen sich Rücken und Kante. */
  constructor(movable: boolean) {
    this.open = movable ? { value: 0 } : closed;
    const both = (extra: (s: { fragmentShader: string }) => void) =>
      openable((s) => {
        passUv(s);
        extra(s);
      });
    const mk = (p: THREE.MeshStandardMaterialParameters, paper: boolean, key: string) =>
      makeLit(new THREE.MeshStandardMaterial(p), { uniforms: { uOpen: this.open }, patch: both(board(paper)), key, ...(paper ? {} : { fill: 1.5 }) });
    this.front = mk({ roughness: 0.4, color: 0xffffff }, false, 'cover');
    const mkBack = () => mk({ roughness: 0.55, color: 0xcfc4b2 }, true, 'back');
    const mkEdge = () =>
      makeLit(new THREE.MeshStandardMaterial({ roughness: 0.85, color: 0xb7a88f, side: THREE.DoubleSide }), { uniforms: { uOpen: this.open }, patch: openable(inside), key: 'edge' });
    const b = movable ? mkBack() : (back ??= mkBack());
    const e = movable ? mkEdge() : (edge ??= mkEdge());
    this.mesh = new THREE.Mesh(sleeveGeometry(), [this.front, b, e]);
    this.mesh.rotation.order = 'YXZ';
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    void this.setCover(null);
  }

  place(p: Pose, open = 0): void {
    this.mesh.position.set(p.x, p.y, p.z);
    this.mesh.rotation.set(p.pitch, p.yaw, 0);
    this.open.value = open;
  }

  async setCover(url: string | null): Promise<void> {
    if (url === this.url) return;
    this.url = url;
    const pending = coverTexture(url);
    // Bereits geladene Bilder sofort setzen, sonst blitzt beim Rollentausch das alte Cover auf
    const t = resolved.get(url ?? neutralCover()) ?? (await pending);
    if (this.url !== url) return;
    const had = this.front.map;
    this.front.map = t;
    if (!had) this.front.needsUpdate = true;
  }
}

// --- Cover-Texturen --------------------------------------------------------------
const cache = new Map<string, Promise<THREE.Texture>>();
const resolved = new Map<string, THREE.Texture>();
const LIMIT = 16;
let maxAnisotropy = 8;
export const setCoverAnisotropy = (n: number) => (maxAnisotropy = n);

/** Lädt ein Cover quadratisch und ohne Beschnitt; bei Fehlern erscheint das neutrale Cover. */
export function coverTexture(url: string | null): Promise<THREE.Texture> {
  const key = url ?? neutralCover();
  let hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  hit = load(key).catch(() => (url ? coverTexture(null) : new THREE.Texture()));
  void hit.then((t) => cache.get(key) === hit && resolved.set(key, t));
  cache.set(key, hit);
  for (const [k, t] of cache) {
    if (cache.size <= LIMIT) break;
    if (k === neutralCover()) continue;
    cache.delete(k);
    resolved.delete(k);
    // erst freigeben, wenn keine Hülle die Textur mehr zeigt
    setTimeout(() => void t.then((x) => !cache.has(k) && x.dispose()), 20_000);
  }
  return hit;
}

async function load(url: string): Promise<THREE.Texture> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  await img.decode();
  const { naturalWidth: w, naturalHeight: h } = img;
  const n = Math.min(1024, Math.max(256, w, h));
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  const k = n / Math.max(w, h);
  if (w !== h) {
    // Nicht quadratisch: ganz zeigen, Rand in der mittleren Bildfarbe
    g.drawImage(img, 0, 0, 1, 1);
    const [r, gr, b] = g.getImageData(0, 0, 1, 1).data;
    g.fillStyle = `rgb(${r},${gr},${b})`;
    g.fillRect(0, 0, n, n);
  }
  g.drawImage(img, (n - w * k) / 2, (n - h * k) / 2, w * k, h * k);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAnisotropy;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
