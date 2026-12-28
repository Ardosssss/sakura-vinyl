/** Fensterrahmen aus dunklem Holz. Passt sich der Bildbreite an; der Blick bleibt frei von Streben. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { EYE, PLATE, WINDOW_Z, glassHalf, type Frustum } from '../layout';

const D = EYE.z - WINDOW_Z;

export interface Opening {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Lichte Fensteröffnung für einen Bildausschnitt. */
export function opening(f: Frustum): Opening {
  const x = glassHalf(f) * D - 0.062;
  return { x0: -x, x1: x, y0: 0.05, y1: EYE.y + Math.min(f.top, PLATE.top - 0.006) * D - 0.058 };
}

/** Quader mit gebrochenen Kanten und Holzmaserung entlang der längsten Achse. */
function beam(w: number, h: number, d: number, x: number, y: number, z: number, angle = 0, bevel = 0.0018): THREE.BufferGeometry {
  const b = Math.min(bevel, w / 4, h / 4, d / 4);
  const g = new THREE.BoxGeometry(w, h, d, 3, 3, 3);
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const uv = g.getAttribute('uv');
  const long = w >= h && w >= d ? 0 : h >= d ? 1 : 2;
  const off = Math.abs(Math.sin(x * 12.9 + y * 78.2 + z * 37.7) * 43.7) % 1;
  const half = [w / 2, h / 2, d / 2];
  for (let i = 0; i < p.count; i++) {
    const v = [p.getX(i), p.getY(i), p.getZ(i)];
    const nn = [n.getX(i), n.getY(i), n.getZ(i)];
    // innere Schnittlinien an die Fase schieben
    const q = v.map((c, k) => (Math.abs(Math.abs(c) - half[k]!) < 1e-6 ? Math.sign(c) * (nn[k] !== 0 ? half[k]! : half[k]!) : Math.sign(c) * (half[k]! - b)));
    const edges = q.map((c, k) => nn[k] === 0 && Math.abs(Math.abs(c) - half[k]!) < 1e-6);
    const face = nn.findIndex((c) => c !== 0);
    if (edges.some(Boolean)) q[face] = Math.sign(nn[face]!) * (half[face]! - b);
    const m = nn.map((c, k) => c + (edges[k] ? Math.sign(q[k]!) : 0));
    const l = Math.hypot(...(m as [number, number, number]));
    p.setXYZ(i, q[0]!, q[1]!, q[2]!);
    n.setXYZ(i, m[0]! / l, m[1]! / l, m[2]! / l);
    const cross = [0, 1, 2].filter((k) => k !== long && k !== face)[0] ?? (long + 1) % 3;
    uv.setXY(i, (face === long ? v[(long + 1) % 3]! : v[long]!) * 0.9 + off * 3.1 + (long === 1 ? y : x) * 0.9, v[cross]! * 0.9 + off * 7.7);
  }
  if (angle) g.rotateZ(angle);
  g.translate(x, y, z);
  return g;
}

export function frameGeometry(o: Opening, f: Frustum): THREE.BufferGeometry {
  // Rand des sichtbaren Bildes in der Fensterebene
  const edge = f.right * D;
  const ceiling = EYE.y + f.top * D;
  const parts: THREE.BufferGeometry[] = [];
  const cx = (o.x0 + o.x1) / 2;
  const w = o.x1 - o.x0;
  const h = o.y1 - o.y0;
  const cy = (o.y0 + o.y1) / 2;
  const z = WINDOW_Z;
  const wide = Math.max(w, edge * 2) + 0.9;
  // Fensterbank, untere Schiene, Sturz und Pfosten
  parts.push(beam(wide, 0.074, 0.17, cx, -0.023, z + 0.02, 0, 0.003));
  parts.push(beam(wide, 0.04, 0.075, cx, 0.03, z, 0, 0.002));
  parts.push(beam(wide, 0.24, 0.12, cx, o.y1 + 0.12, z + 0.01, 0, 0.003));
  const side = edge - o.x1;
  for (const s of [-1, 1]) {
    if (side < 0.12) {
      parts.push(beam(0.32, h + 0.5, 0.11, s < 0 ? o.x0 - 0.16 : o.x1 + 0.16, cy, z, 0, 0.003));
      continue;
    }
    // Sehr breite Bilder: schmaler Pfosten, daneben eine Kōshi-Wand mit senkrechten Stäben
    const post = 0.085;
    parts.push(beam(post, h + 0.5, 0.11, s * (o.x1 + post / 2), cy, z, 0, 0.003));
    parts.push(beam(side + 0.4, h + 0.5, 0.02, s * (o.x1 + post + (side + 0.4) / 2), cy, z - 0.035));
    for (let x = o.x1 + post + 0.032; x < edge + 0.1; x += 0.046) parts.push(beam(0.017, h, 0.032, s * x, cy, z, 0, 0.0015));
    for (const v of [0.27, 0.73]) parts.push(beam(side + 0.4, 0.024, 0.02, s * (o.x1 + post + (side + 0.4) / 2), o.y0 + h * v, z + 0.004));
  }
  // Hochformat: über dem Sturz sitzt ein Gitterfeld (Ranma)
  const y0 = o.y1 + 0.24;
  if (ceiling > y0) {
    const up = ceiling - y0 + 0.1;
    parts.push(beam(wide, up, 0.02, cx, y0 + up / 2, z - 0.035));
    for (let x = 0.023; x < edge + 0.1; x += 0.046) for (const s of [-1, 1]) parts.push(beam(0.017, up, 0.032, s * x, y0 + up / 2, z, 0, 0.0015));
    for (let y = y0 + 0.3; y < ceiling; y += 0.42) parts.push(beam(wide, 0.024, 0.02, cx, y, z + 0.004));
  }
  // Innere Profilleiste, die das Glas hält
  const t = 0.011;
  parts.push(beam(w, t, 0.03, cx, o.y1 - t / 2, z), beam(w, t, 0.03, cx, o.y0 + t / 2, z));
  parts.push(beam(t, h, 0.03, o.x0 + t / 2, cy, z), beam(t, h, 0.03, o.x1 - t / 2, cy, z));

  // Kumiko in den oberen Ecken: feines Gitter, das treppenförmig zur Mitte hin ausläuft
  const cell = 0.036;
  const bar = 0.0036;
  const depth = 0.011;
  const steps = [5, 9, 14].map((n) => Math.min(n, Math.floor((w * 0.2) / cell)));
  for (const s of [-1, 1]) {
    const xe = s < 0 ? o.x0 + t : o.x1 - t;
    const top = o.y1 - t;
    // Reihe 0 hängt am Sturz und ist am längsten
    steps.toReversed().forEach((n, row) => {
      const y1 = top - row * cell;
      const len = n * cell;
      parts.push(beam(len + bar, bar, depth, xe - (s * len) / 2, y1 - cell, z));
      for (let i = 1; i <= n; i++) parts.push(beam(bar, cell, depth * 0.9, xe - s * i * cell, y1 - cell / 2, z));
    });
  }

  const g = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  return g;
}
