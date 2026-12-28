import { describe, expect, it } from 'vitest';
import { DURATION, ON_DECK, ON_STAND, SETTLE_DROP, buildTimeline, pullSlot, restingRig, stackPose, type Pose, type SleeveRig } from '../src/changer/choreography';
import { ARM, DECK, RECORD, SLEEVE, STACK, armYawForProgress, armYawForRadius, stylusAt } from '../src/scene/layout';

type V = [number, number, number];
interface Slab {
  c: V;
  /** Halbachsen als Vektoren: Breite, Höhe, Dicke */
  axes: [V, V, V];
  round: boolean;
}

const add = (a: V, b: V, k = 1): V => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: V, b: V): V => add(a, b, -1);
const len = (a: V) => Math.sqrt(dot(a, a));

/** Drehung wie zur Laufzeit: Euler-Reihenfolge YXZ. */
function basis(p: Pose): [V, V, V] {
  const [cp, sp, cy, sy] = [Math.cos(p.pitch), Math.sin(p.pitch), Math.cos(p.yaw), Math.sin(p.yaw)];
  return [
    [cy, 0, -sy],
    [sy * sp, cp, cy * sp],
    [sy * cp, -sp, cy * cp],
  ];
}

function slab(p: Pose, half: number, thick: number, round: boolean): Slab {
  const b = basis(p);
  return { c: [p.x, p.y, p.z], axes: [0, 1, 2].map((i) => b[i]!.map((v) => v * (i < 2 ? half : thick / 2)) as V) as [V, V, V], round };
}

const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

interface Hull {
  verts: V[];
  normals: V[];
  edges: V[];
}

/** Konvexe Hülle: Quader oder 24-eckige Scheibe. */
function hull(s: Slab): Hull {
  const n = s.round ? 24 : 4;
  const ring = Array.from({ length: n }, (_, i): V => {
    const w = s.round ? (i / n) * 2 * Math.PI : 0;
    const [u, v] = s.round ? [Math.cos(w), Math.sin(w)] : [[1, -1, -1, 1][i]!, [1, 1, -1, -1][i]!];
    return add(add([0, 0, 0], s.axes[0], u), s.axes[1], v);
  });
  const verts = ring.flatMap((p) => [add(add(s.c, p), s.axes[2]), add(add(s.c, p), s.axes[2], -1)]);
  const edges = ring.slice(0, n / 2).map((p, i) => sub(ring[(i + 1) % n]!, p));
  return { verts, edges: [...edges, s.axes[2]], normals: [s.axes[2], ...edges.map((e) => cross(e, s.axes[2]))] };
}

/** Trennachsentest: kleinste Überlappung in Metern (≤ 0: getrennt). Exakt für konvexe Körper. */
function penetration(A: Slab, B: Slab): number {
  if (len(sub(A.c, B.c)) > len(add(A.axes[0], A.axes[1])) + len(add(B.axes[0], B.axes[1])) + 0.02) return -1;
  const [a, b] = [hull(A), hull(B)];
  let min = Infinity;
  const axes = [...a.normals, ...b.normals, ...a.edges.flatMap((e) => b.edges.map((g) => cross(e, g)))];
  for (const raw of axes) {
    const l = len(raw);
    if (l < 1e-9) continue;
    const n = raw.map((x) => x / l) as V;
    const pa = a.verts.map((p) => dot(p, n));
    const pb = b.verts.map((p) => dot(p, n));
    min = Math.min(min, Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb)));
    if (min <= 0) return min;
  }
  return min;
}

const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): Slab => ({
  c: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2],
  axes: [[(x1 - x0) / 2, 0, 0], [0, (y1 - y0) / 2, 0], [0, 0, (z1 - z0) / 2]],
  round: false,
});

/** Berührungen bis 0,2 mm gelten als Kontakt, alles darüber als Durchdringung. */
const collide = (a: Slab, b: Slab) => penetration(a, b) > 0.0002;

const plinth = box(DECK.x - DECK.width / 2, DECK.x + DECK.width / 2, 0.022, DECK.top, DECK.z - DECK.depth / 2, DECK.z + DECK.depth / 2);
const rec = (p: Pose) => slab(p, RECORD.radius, RECORD.thickness, true);
const slv = (p: SleeveRig) => slab(p, SLEEVE.size / 2, SLEEVE.thickness + p.open * SLEEVE.openBulge, false);
/** Tonarm als dünner Quader um das Rohr. */
function armBody(yaw: number, lift: number): Slab {
  const s = stylusAt(yaw);
  const [ax, az] = [DECK.x + ARM.x, DECK.z + ARM.z];
  const tip: V = [DECK.x + s.x, ARM.y + Math.sin(ARM.lift * lift) * ARM.reach, DECK.z + s.z];
  const base: V = [ax, ARM.y, az];
  const mid = tip.map((v, i) => (v + base[i]!) / 2) as V;
  const along = sub(tip, mid);
  const side: V = [along[2], 0, -along[0]];
  const k = 0.012 / len(side);
  return { c: mid, axes: [along, side.map((v) => v * k) as V, [0, 0.004, 0]], round: false };
}

const STEPS = 360;
const N = STACK.visible;
const PULL = pullSlot(N);
const landed = stackPose(N - 1, N);
function run(hasOld: boolean, visit: (t: number, rig: ReturnType<typeof restingRig>, phase: string) => void) {
  const rig = restingRig(hasOld);
  let phase = 'start';
  const tl = buildTimeline(rig, { hasOld, onPhase: (p) => (phase = p) });
  for (let i = 0; i <= STEPS; i++) {
    tl.time((tl.duration() * i) / STEPS);
    visit((tl.duration() * i) / STEPS, rig, phase);
  }
  return { rig, tl };
}

describe('Tonarm-Geometrie', () => {
  it('trifft mit der Nadel exakt den gewünschten Rillenradius', () => {
    for (const r of [0.0605, 0.09, 0.12, 0.1452]) {
      const s = stylusAt(armYawForRadius(r));
      expect(Math.hypot(s.x - DECK.spindleX, s.z - DECK.spindleZ)).toBeCloseTo(r, 6);
    }
  });
  it('steht in Ruhelage neben der Platte und wandert beim Spielen nach innen', () => {
    const s = stylusAt(0);
    expect(Math.hypot(s.x - DECK.spindleX, s.z - DECK.spindleZ)).toBeGreaterThan(RECORD.radius + 0.02);
    expect(armYawForProgress(1)).toBeGreaterThan(armYawForProgress(0));
    expect(armYawForProgress(0)).toBeGreaterThan(0.2);
  });
});

describe('Durchdringungstest (Selbstkontrolle)', () => {
  const at = (p: Partial<Pose>) => slab({ x: 0, y: 0.5, z: 0, pitch: 0, yaw: 0, ...p }, 0.15, 0.003, true);
  it('erkennt gekreuzte dünne Scheiben und trennt knapp verfehlte', () => {
    expect(collide(at({}), at({ pitch: Math.PI / 2, y: 0.513 }))).toBe(true);
    expect(collide(at({}), at({ yaw: 1.2, x: 0.017, y: 0.41 }))).toBe(true);
    expect(collide(at({}), at({ z: 0.0035 }))).toBe(false);
    expect(collide(at({}), at({ pitch: Math.PI / 2, y: 0.655 }))).toBe(false);
  });
});

describe('Choreografie', () => {
  it('dauert im Normalmodus 4–6 Sekunden, im Schnellmodus 1,5–2 Sekunden', () => {
    expect(run(true, () => {}).tl.duration()).toBeCloseTo(DURATION.normal, 1);
    expect(DURATION.normal).toBeGreaterThanOrEqual(4);
    expect(DURATION.normal).toBeLessThanOrEqual(6);
    expect(DURATION.fast).toBeGreaterThanOrEqual(1.5);
    expect(DURATION.fast).toBeLessThanOrEqual(2);
  });

  it('durchläuft alle Phasen in Reihenfolge', () => {
    const seen: string[] = [];
    run(true, (_, __, p) => seen.at(-1) !== p && seen.push(p));
    expect(seen.filter((p) => p !== 'start')).toEqual(['stop', 'remove', 'select', 'place']);
  });

  it('endet mit exakt ausgerichteter Platte, Hülle auf dem Ständer und aufgesetzter Nadel', () => {
    for (const hasOld of [true, false]) {
      const { rig } = run(hasOld, () => {});
      for (const k of ['x', 'y', 'z', 'pitch', 'yaw'] as const) {
        expect(rig.newRecord[k]).toBeCloseTo(ON_DECK[k], 6);
        expect(rig.newSleeve[k]).toBeCloseTo(ON_STAND[k], 6);
        if (hasOld) expect(rig.oldSleeve[k]).toBeCloseTo(landed[k], 6);
      }
      expect([rig.speed, rig.armLift, rig.newSleeve.open, rig.settle]).toEqual([1, 0, 0, 1]);
      expect(rig.armYaw).toBeCloseTo(armYawForProgress(0), 6);
    }
  });

  it('lässt die alte Hülle auf dem Stapel aufliegen, nicht schweben', () => {
    const { rig } = run(true, () => {});
    const below = stackPose(N - 1).y - rig.settle * SETTLE_DROP;
    const gap = rig.oldSleeve.y - below - SLEEVE.thickness;
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThan(0.0005);
    expect(stackPose(0).y - SLEEVE.thickness / 2).toBeLessThan(0.001);
  });

  it('bewegt nichts sprunghaft', () => {
    let last: ReturnType<typeof restingRig> | null = null;
    run(true, (t, rig) => {
      if (last)
        for (const k of ['oldRecord', 'newRecord', 'oldSleeve', 'newSleeve'] as const) {
          const [a, b] = [last[k], rig[k]];
          expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z), `${k} bei ${t.toFixed(2)}s`).toBeLessThan(0.033);
          expect(Math.abs(a.pitch - b.pitch), `${k} Drehung bei ${t.toFixed(2)}s`).toBeLessThan(0.09);
        }
      last = {
        ...rig,
        oldRecord: { ...rig.oldRecord },
        newRecord: { ...rig.newRecord },
        oldSleeve: { ...rig.oldSleeve },
        newSleeve: { ...rig.newSleeve },
      };
    });
  });

  it('lässt keine Körper einander durchdringen', () => {
    const hits = new Set<string>();
    const pull = stackPose(PULL);
    run(true, (t, r) => {
      const hit = (n: string, a: Slab, b: Slab) => collide(a, b) && hits.add(`${n} @ ${t.toFixed(2)}`);
      const [oR, nR, oS, nS] = [rec(r.oldRecord), rec(r.newRecord), slv(r.oldSleeve), slv(r.newSleeve)];
      const arm = armBody(r.armYaw, r.armLift);
      const oldIn = r.oldRecord.x - r.oldSleeve.x < SLEEVE.size / 2 + RECORD.radius - 0.002 && t > 1.3;
      const newIn = r.newRecord.x - r.newSleeve.x < SLEEVE.size / 2 + RECORD.radius - 0.002 && t < 3.9;
      // Tisch
      for (const [n, s] of [['alte Platte', oR], ['neue Platte', nR], ['alte Hülle', oS], ['neue Hülle', nS]] as const)
        if (hull(s).verts.some((p) => p[1] < 0)) hits.add(`${n}–Tisch @ ${t.toFixed(2)}`);
      hit('alte Platte–Zarge', oR, plinth);
      hit('neue Platte–Zarge', nR, plinth);
      hit('alte Hülle–Zarge', oS, plinth);
      hit('neue Hülle–Zarge', nS, plinth);
      // Arm liegt nur auf der Platte, wenn er abgesenkt ist
      if (r.armLift > 0.5) {
        hit('Arm–alte Platte', arm, oR);
        if (!newIn) hit('Arm–neue Platte', arm, nR);
        hit('Arm–alte Hülle', arm, oS);
        hit('Arm–neue Hülle', arm, nS);
      }
      hit('Hülle–Hülle', oS, nS);
      if (!oldIn) hit('alte Platte–alte Hülle', oR, oS);
      if (!newIn) hit('neue Platte–neue Hülle', nR, nS);
      if (!newIn) hit('Platte–Platte', oR, nR);
      if (!newIn) hit('neue Platte–alte Hülle', nR, oS);
      // ruhender Stapel (ohne die gezogene Hülle); obere Hüllen sinken um eine Hüllendicke
      for (let s = 0; s < STACK.visible; s++) {
        if (s === PULL) continue;
        const p = stackPose(s);
        if (s > PULL) p.y -= r.settle * SETTLE_DROP;
        const body = slab(p, SLEEVE.size / 2, SLEEVE.thickness * 0.9, false);
        hit(`alte Hülle–Stapel ${s}`, slab(r.oldSleeve, SLEEVE.size / 2, SLEEVE.thickness * 0.9, false), body);
        const moved = Math.abs(r.newSleeve.z - pull.z) > 1e-4;
        if (moved) hit(`neue Hülle–Stapel ${s}`, slab(r.newSleeve, SLEEVE.size / 2, SLEEVE.thickness * 0.9, false), body);
      }
    });
    expect([...hits]).toEqual([]);
  });

  it('schiebt die Platte nur durch die Öffnung (rechte Seite) der Hülle', () => {
    run(true, (t, r) => {
      const d = r.oldRecord.x - r.oldSleeve.x;
      const overlap = Math.abs(d) < SLEEVE.size / 2 + RECORD.radius && t > 1.36 && t < 1.85;
      if (overlap) {
        expect(d).toBeGreaterThanOrEqual(-1e-6);
        expect(Math.abs(r.oldRecord.y - r.oldSleeve.y)).toBeLessThan(1e-3);
        expect(Math.abs(r.oldRecord.z - r.oldSleeve.z)).toBeLessThan(1e-3);
        if (d > 0.01) expect(r.oldSleeve.open).toBeGreaterThan(0.9);
      }
    });
  });
});
