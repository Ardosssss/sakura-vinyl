/**
 * Choreografie des Schallplattenwechsels als GSAP-Zeitleiste über einfache Zahlenobjekte.
 * Three.js ist hier nicht beteiligt, daher lässt sich jede Millisekunde im Test auf
 * Durchdringungen und Sprünge prüfen (tests/choreography.test.ts).
 */
import { gsap } from 'gsap';
import { ARM, DECK, RECORD, SLEEVE, STACK, STAND, armYawForProgress } from '../scene/layout';
import type { Phase } from './machine';

/** Lage eines Körpers. pitch −90° = waagrecht (Vorderseite oben), 0 = aufrecht zum Betrachter. */
export interface Pose {
  x: number;
  y: number;
  z: number;
  pitch: number;
  yaw: number;
}

export interface SleeveRig extends Pose {
  /** 0 geschlossen … 1 leicht geöffnet */
  open: number;
}

export interface Rig {
  oldRecord: Pose;
  newRecord: Pose;
  oldSleeve: SleeveRig;
  newSleeve: SleeveRig;
  /** Absenken der oberen Hüllen, nachdem darunter eine herausgezogen wurde (0..1). */
  settle: number;
  armYaw: number;
  armLift: number;
  /** Drehzahl relativ zu 33⅓ U/min. */
  speed: number;
}

const FLAT = -Math.PI / 2;
const { size, thickness } = SLEEVE;

export const ON_DECK: Pose = {
  x: DECK.x + DECK.spindleX,
  y: DECK.platterTop + RECORD.thickness / 2,
  z: DECK.z + DECK.spindleZ,
  pitch: FLAT,
  yaw: 0,
};

const lean = STAND.lean;
export const ON_STAND: SleeveRig = {
  x: STAND.x,
  y: STAND.shelfY + (size / 2) * Math.cos(lean) + (thickness / 2) * Math.sin(lean),
  z: STAND.z + STAND.shelfZ - (size / 2) * Math.sin(lean) + (thickness / 2) * Math.cos(lean),
  pitch: -lean,
  yaw: 0,
  open: 0,
};

/** Leichte Unordnung der gestapelten Hüllen. Jede Hülle behält ihre Lage, auch wenn sie im Stapel nachrutscht. */
const JITTER = [0, 0.031, -0.024, 0.052, -0.041, 0.018, -0.009, 0.036];
export const JITTERS = JITTER.length;
const STEP = thickness + 0.0003;
export function stackPose(slot: number, jitter = slot): SleeveRig {
  const j = JITTER[jitter % JITTERS]!;
  return {
    x: STACK.x + j * 0.11,
    y: STACK.base + thickness * 0.5 + slot * STEP,
    z: STACK.z - j * 0.08,
    pitch: FLAT,
    yaw: STACK.yaw + j,
    open: 0,
  };
}

/** Aus einem Stapel mit n Hüllen wird die zweitoberste gezogen (bei n = 1 die einzige). */
export const pullSlot = (n: number) => Math.max(0, n - 2);
/** So weit sinken die oberen Hüllen nach, wenn darunter eine fehlt. */
export const SETTLE_DROP = STEP;

export const PRESENT: SleeveRig = { x: -0.17, y: 0.365, z: 0.27, pitch: 0, yaw: 0, open: 0 };
const RECEIVE: SleeveRig = { x: -0.5, y: 0.345, z: -0.02, pitch: 0, yaw: 0, open: 1 };
/** Seitlicher Weg, bis die Platte ganz ausserhalb der Hülle ist. */
const OUTSIDE = size / 2 + RECORD.radius + 0.012;

export const DURATION = { normal: 5.4, fast: 1.8 } as const;

export function restingRig(withRecord: boolean): Rig {
  return {
    oldRecord: { ...ON_DECK },
    newRecord: { ...ON_DECK },
    oldSleeve: { ...ON_STAND },
    newSleeve: stackPose(pullSlot(STACK.visible)),
    settle: 0,
    armYaw: withRecord ? armYawForProgress(0) : 0,
    armLift: withRecord ? 0 : 1,
    speed: withRecord ? 1 : 0,
  };
}

export interface TimelineOptions {
  /** false: Der Teller ist leer, nur Auswählen und Auflegen. */
  hasOld: boolean;
  /** Hüllen im Stapel vor dem Wechsel sowie Lage der gezogenen und der ankommenden Hülle. */
  stack?: { count: number; pull: number; land: number };
  onPhase?: (p: Phase) => void;
  onComplete?: () => void;
  /** Armposition nach dem Aufsetzen, wird erst beim Absenken abgefragt. */
  cue?: () => number;
}

/** Baut die Zeitleiste; `rig` wird dabei auf die Ausgangslage gesetzt. */
export function buildTimeline(rig: Rig, o: TimelineOptions): gsap.core.Timeline {
  const tl = gsap.timeline({ paused: true, defaults: { ease: 'sine.inOut' }, onComplete: o.onComplete });
  const at = (t: number, target: object, dur: number, vars: gsap.TweenVars) => tl.to(target, { duration: dur, ...vars }, t);
  const phase = (t: number, p: Phase) => tl.call(() => o.onPhase?.(p), undefined, t);

  const { count, pull: pullJitter, land } = o.stack ?? { count: STACK.visible, pull: pullSlot(STACK.visible), land: STACK.visible };
  const pull = stackPose(pullSlot(count), pullJitter);
  Object.assign(rig.newSleeve, pull);
  rig.settle = 0;
  let T = 0;

  if (o.hasOld) {
    Object.assign(rig.oldRecord, ON_DECK);
    Object.assign(rig.oldSleeve, ON_STAND);

    // Phase 1 – Teller läuft aus, Arm hebt ab und kehrt in die Ruhelage zurück
    phase(0, 'stop');
    at(0, rig, 0.6, { speed: 0, ease: 'power1.out' });
    at(0, rig, 0.24, { armLift: 1, ease: 'sine.out' });
    at(0.2, rig, 0.5, { armYaw: 0, ease: 'power1.inOut' });

    // Phase 2 – Platte abheben, nach links tragen, in die geöffnete Hülle schieben
    phase(0.6, 'remove');
    at(0.6, rig.oldRecord, 0.75, { y: RECEIVE.y, ease: 'sine.inOut' });
    at(0.72, rig.oldRecord, 0.62, { pitch: 0, ease: 'sine.inOut' });
    at(0.74, rig.oldRecord, 0.62, { z: RECEIVE.z, ease: 'sine.inOut' });
    at(0.74, rig.oldRecord, 0.62, { x: RECEIVE.x + OUTSIDE, ease: 'sine.inOut' });
    at(0.4, rig.oldSleeve, 0.7, { y: RECEIVE.y, pitch: 0, ease: 'sine.inOut' });
    at(0.5, rig.oldSleeve, 0.6, { z: RECEIVE.z });
    at(0.85, rig.oldSleeve, 0.42, { open: 1 });
    at(1.36, rig.oldRecord, 0.46, { x: RECEIVE.x, ease: 'sine.inOut' });
    at(1.74, rig.oldSleeve, 0.24, { open: 0 });

    // Geschlossene Hülle im Bogen über den Plattenspieler auf den Stapel legen
    // (eine Hülle fehlt dann bereits, der Stapel ist um eine Dicke niedriger)
    const top = stackPose(count - 1, land);
    const s = rig.oldSleeve;
    at(1.86, s, 0.94, { x: top.x, ease: 'sine.inOut' });
    at(1.86, s, 0.46, { y: 0.46, ease: 'sine.out' });
    at(2.32, s, 0.52, { y: top.y, ease: 'sine.inOut' });
    at(1.9, s, 0.86, { z: top.z });
    at(1.98, s, 0.72, { pitch: FLAT, yaw: top.yaw, ease: 'sine.inOut' });
    // Die eingesteckte Platte bewegt sich mit der Hülle
    at(1.86, rig.oldRecord, 0.94, { x: top.x, ease: 'sine.inOut' });
    at(1.86, rig.oldRecord, 0.46, { y: 0.46, ease: 'sine.out' });
    at(2.32, rig.oldRecord, 0.52, { y: top.y, ease: 'sine.inOut' });
    at(1.9, rig.oldRecord, 0.86, { z: top.z });
    at(1.98, rig.oldRecord, 0.72, { pitch: FLAT, yaw: top.yaw, ease: 'sine.inOut' });
    T = 1.95;
  } else {
    rig.speed = 0;
    rig.armYaw = 0;
    rig.armLift = 1;
  }

  // Phase 3 – Neue Hülle aus dem Stapel ziehen, zeigen und öffnen
  const n = rig.newSleeve;
  phase(T, 'select');
  at(T, n, 0.56, { z: pull.z + size + 0.055, ease: 'sine.inOut' });
  at(T + 0.42, rig, 0.24, { settle: 1, ease: 'power2.in' });
  at(T + 0.46, n, 0.68, { y: PRESENT.y, ease: 'sine.inOut' });
  at(T + 0.52, n, 0.64, { x: PRESENT.x, ease: 'sine.inOut' });
  at(T + 0.5, n, 0.66, { pitch: 0, yaw: 0, ease: 'sine.inOut' });
  at(T + 0.56, n, 0.6, { z: PRESENT.z, ease: 'sine.inOut' });
  at(T + 1.34, n, 0.24, { open: 1 });

  // Die Platte steckt bis zum Herausgleiten unsichtbar in der Hülle
  const r = rig.newRecord;
  const inside: Pose = { x: PRESENT.x, y: PRESENT.y, z: PRESENT.z, pitch: 0, yaw: 0 };
  Object.assign(r, inside);
  const out = PRESENT.x + OUTSIDE;
  at(T + 1.46, r, 0.46, { x: out, ease: 'sine.inOut' });

  // Phase 4 – Platte waagrecht drehen, über dem Metallstift ausrichten, absenken
  const P = T + 1.86;
  const hover = DECK.spindleTop + 0.05;
  phase(P, 'place');
  at(P, r, 0.6, { pitch: FLAT, ease: 'sine.inOut' });
  at(P, r, 0.66, { y: hover, ease: 'sine.inOut' });
  at(P + 0.02, r, 0.66, { z: ON_DECK.z, ease: 'sine.inOut' });
  at(P + 0.02, r, 0.66, { x: ON_DECK.x, ease: 'sine.inOut' });
  at(P + 0.7, r, 0.36, { y: ON_DECK.y, ease: 'sine.inOut' });
  // Hülle schliesst sich und wandert auf den Ständer
  at(P + 0.04, n, 0.26, { open: 0 });
  at(P + 0.06, n, 0.74, { x: ON_STAND.x, ease: 'sine.inOut' });
  at(P + 0.1, n, 0.72, { z: ON_STAND.z + 0.045, ease: 'sine.inOut' });
  at(P + 0.1, n, 0.72, { y: ON_STAND.y + 0.03, pitch: ON_STAND.pitch, ease: 'sine.inOut' });
  at(P + 0.8, n, 0.28, { y: ON_STAND.y, z: ON_STAND.z, ease: 'sine.inOut' });
  // Teller läuft an, Arm schwenkt ein, Nadel senkt sich
  at(P + 1.02, rig, 0.55, { speed: 1, ease: 'power1.inOut' });
  at(P + 0.94, rig, 0.44, { armYaw: () => o.cue?.() ?? armYawForProgress(0), ease: 'sine.inOut' });
  at(P + 1.36, rig, 0.24, { armLift: 0, ease: 'sine.inOut' });
  return tl;
}

/** Hängt der Arm gehoben, zeigt die Nadel diesen Abstand über der Platte (Meter). */
export const NEEDLE_CLEARANCE = Math.sin(ARM.lift) * ARM.reach;
