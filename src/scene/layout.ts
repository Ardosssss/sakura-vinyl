/**
 * Räumliche Grundordnung der Szene. Einheiten: Meter, Y nach oben, Tischplatte bei y = 0,
 * Blick in Richtung −Z. Die Kamera blickt exakt waagrecht; der Bildausschnitt wird wie bei
 * einem Architekturobjektiv über eine Shift-Projektion gewählt, damit Senkrechten senkrecht bleiben.
 */
export const EYE = { x: 0, y: 0.5, z: 1.16 } as const;

/** Bildgrenzen in Tangens-Koordinaten (Abstand 1 vor der Kamera). */
export const VIEW = { bottom: -0.565, top: 0.415 } as const;

/** Ausschnitt der vorgerenderten Landschaft – identisch mit TX/TY0/TY1 in blender/landscape.py. */
export const PLATE = { x: 1.45, bottom: -0.26, top: 0.46, depthScale: 260 } as const;

/** Fensterebene und Tischhinterkante. */
export const WINDOW_Z = -1.02;
export const TABLE = { back: -0.94, front: 0.62, halfWidth: 3.6 } as const;

export const RECORD = { radius: 0.1505, thickness: 0.0022, labelRadius: 0.05 } as const;
export const SLEEVE = { size: 0.315, thickness: 0.0042, openBulge: 0.016 } as const;

/** Plattenspieler: Ursprung in der Mitte der Zarge auf Tischhöhe (Masse wie in blender/props.py). */
export const DECK = {
  x: 0,
  z: -0.12,
  width: 0.46,
  depth: 0.36,
  top: 0.108,
  spindleX: -0.055,
  spindleZ: 0,
  platterTop: 0.1345,
  spindleTop: 0.147,
} as const;

/** Tonarm relativ zum Plattenspieler. Winkel in Radiant; 0 = Ruhelage (parallel zu +Z). */
export const ARM = {
  x: 0.158,
  y: 0.1555,
  z: -0.098,
  /** Abstand Drehpunkt–Nadel, waagrecht. */
  reach: 0.2425,
  /** Winkel des gehobenen Arms. */
  lift: 0.075,
} as const;

/** Albumständer links: Auflagepunkt der Hüllenunterkante und Neigung nach hinten. */
export const STAND = { x: -0.5, z: -0.16, shelfY: 0.0318, shelfZ: 0.0285, lean: 0.14 } as const;

/** Plattenstapel rechts, Hüllen liegen flach. */
export const STACK = { x: 0.52, z: -0.13, base: 0.0005, visible: 6, yaw: -0.07 } as const;

export const LAMP = { x: 0.93, z: -0.4 } as const;
export const CUP = { x: 0.315, z: 0.17 } as const;
export const BONSAI = { x: -0.93, z: -0.42 } as const;

/** Tonarmwinkel, bei dem die Nadel im Abstand r von der Tellermitte steht (Kosinussatz). */
export function armYawForRadius(r: number): number {
  const dx = DECK.spindleX - ARM.x;
  const dz = DECK.spindleZ - ARM.z;
  const d = Math.hypot(dx, dz);
  const toSpindle = Math.atan2(-dx, dz);
  const c = (d * d + ARM.reach * ARM.reach - r * r) / (2 * d * ARM.reach);
  return toSpindle - Math.acos(Math.min(1, Math.max(-1, c)));
}

/** Nadelposition (relativ zum Plattenspieler) für einen Armwinkel. */
export function stylusAt(yaw: number): { x: number; z: number } {
  return { x: ARM.x - Math.sin(yaw) * ARM.reach, z: ARM.z + Math.cos(yaw) * ARM.reach };
}

export const GROOVE = { outer: 0.1452, inner: 0.0605 } as const;

/** Armwinkel während der Wiedergabe: wandert mit dem Fortschritt (0..1) nach innen. */
export function armYawForProgress(p: number): number {
  const t = Math.min(1, Math.max(0, p));
  return armYawForRadius(GROOVE.outer + (GROOVE.inner - GROOVE.outer) * t);
}

export interface Frustum {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Weiter aussen gibt es keine Landschaft mehr. Bei sehr breiten Bildern stehen dort Gitterwände aus Holz. */
export const GLASS_HALF = 1.42;

/** Halbe Breite der Glasfläche in Tangens-Koordinaten. */
export function glassHalf(f: Frustum): number {
  return Math.min(f.right, GLASS_HALF);
}

/**
 * Bildausschnitt für ein Seitenverhältnis. Bis 21:9 bleibt die Höhe konstant und das Bild wird
 * breiter; darüber wird leicht herangefahren. Tempeldach und Teeschale bleiben auch bei 32:9 im Bild.
 * Bei schmalen Formaten (3:2, 4:3, hochkant) wird so weit geöffnet, dass die Hauptobjekte im Bild bleiben.
 */
export function frustum(aspect: number): Frustum {
  const h = VIEW.top - VIEW.bottom;
  const minHalf = 0.75;
  const maxHalf = 1.62;
  let k = aspect > 2.42 ? (2.42 / aspect) ** 0.2 : 1;
  let half = (h * k * aspect) / 2;
  if (half > maxHalf) {
    k *= maxHalf / half;
    half = maxHalf;
  }
  if (half < minHalf) {
    const extra = (h * minHalf) / half - h;
    // Tiefer als die Tischvorderkante gibt es nichts zu sehen; der Rest geht nach oben (Hochformat)
    const bottom = Math.max(-0.9, VIEW.bottom - extra * 0.6);
    return { left: -minHalf, right: minHalf, bottom, top: bottom + h + extra };
  }
  const c = -0.085; // Fixpunkt beim Heranfahren: Tischkante und Tempel bleiben im Bild
  return { left: -half, right: half, bottom: c + (VIEW.bottom - c) * k, top: c + (VIEW.top - c) * k };
}

/** Bildhöhe (0 = unten, 1 = oben), auf der die Tischhinterkante liegt. */
export function tableLine(f: Frustum): number {
  return (-EYE.y / (EYE.z - TABLE.back) - f.bottom) / (f.top - f.bottom);
}

/** Weltpunkt → normierte Bildkoordinaten (0..1, Ursprung oben links). */
export function toScreen(f: Frustum, x: number, y: number, z: number): { x: number; y: number } {
  const d = EYE.z - z;
  return { x: ((x - EYE.x) / d - f.left) / (f.right - f.left), y: 1 - ((y - EYE.y) / d - f.bottom) / (f.top - f.bottom) };
}
