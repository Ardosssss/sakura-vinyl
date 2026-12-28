/**
 * Erzeugt die Demo-Musik vollständig selbst: gezupfte Saiten (Karplus-Strong) in
 * japanischen Tonleitern, weiche Flächen und Raumhall. Keine Samples, keine Fremdrechte.
 */
export interface Piece {
  seed: number;
  /** Grundton in Hz */
  root: number;
  scale: readonly number[];
  bpm: number;
  seconds: number;
  /** 0 = trocken/hell … 1 = weich/dunkel */
  soft: number;
}

export const MIYAKO = [0, 1, 5, 7, 8] as const;
export const HIRAJOSHI = [0, 2, 3, 7, 8] as const;
export const YO = [0, 2, 5, 7, 9] as const;

const RATE = 32000;

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** Rendert ein Stück als Stereo-Signal. */
export function render(p: Piece, rate = RATE): [Float32Array, Float32Array] {
  const n = Math.floor(p.seconds * rate);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const rand = rng(p.seed);
  const beat = 60 / p.bpm;
  const freq = (deg: number) => {
    const o = Math.floor(deg / 5);
    return p.root * 2 ** (o + p.scale[deg - o * 5]! / 12);
  };

  const pluck = (t: number, f: number, gain: number, pan: number, decay: number) => {
    const start = Math.floor(t * rate);
    const period = rate / f;
    const size = Math.max(2, Math.floor(period));
    const frac = period - size;
    const buf = new Float32Array(size + 1);
    let lp = 0;
    const bright = 0.75 - p.soft * 0.45;
    for (let i = 0; i <= size; i++) {
      lp += (rand() * 2 - 1 - lp) * bright;
      buf[i] = lp;
    }
    const len = Math.min(n - start, Math.floor(decay * rate));
    const damp = 0.9992 - 0.0011 * p.soft - 0.00025 * (f / 440);
    const [gl, gr] = [gain * Math.cos((pan * Math.PI) / 2), gain * Math.sin((pan * Math.PI) / 2)];
    const half = damp * 0.5;
    const release = len - 0.25 * rate;
    let k = 0;
    let prev = 0;
    let a = buf[0]!;
    for (let i = 0; i < len; i++) {
      const next = k === size ? 0 : k + 1;
      const b = buf[next]!;
      const v = a + (b - a) * frac;
      buf[k] = (v + prev) * half;
      prev = v;
      k = next;
      a = b;
      const env = i < 40 ? i / 40 : i > release ? (len - i) / (0.25 * rate) : 1;
      L[start + i]! += v * gl * env;
      R[start + i]! += v * gr * env;
    }
  };

  const pad = (t: number, f: number, dur: number, gain: number) => {
    const start = Math.floor(t * rate);
    const len = Math.min(n - start, Math.floor(dur * rate));
    const ph = rand() * 6.28;
    // Vier Teiltöne als drehende Zeiger (statt Math.sin je Abtastwert), Hüllkurve blockweise
    const parts = [[1, 0.6, ph], [1.0031, 0.4, ph + 1.9], [2.003, 0.35, 0], [3.01, 0.12, 0]].map(([m, amp, p0]) => {
      const w = (2 * Math.PI * f * m!) / rate;
      return { c: Math.cos(w), s: Math.sin(w), x: amp! * Math.cos(p0!), y: amp! * Math.sin(p0!) };
    });
    const block = 64;
    const level = (i: number) => Math.sin(Math.PI * Math.min(1, i / len)) ** 1.4 * gain;
    for (let i = 0; i < len; i += block) {
      const x = i / len;
      const end = Math.min(len, i + block);
      let e = level(i);
      const de = (level(end) - e) / (end - i);
      const gl = 0.8 + 0.2 * Math.sin(x * 7);
      const gr = 0.8 + 0.2 * Math.cos(x * 6);
      for (let j = i; j < end; j++) {
        let v = 0;
        for (let q = 0; q < 4; q++) {
          const o = parts[q]!;
          const nx = o.x * o.c - o.y * o.s;
          o.y = o.x * o.s + o.y * o.c;
          o.x = nx;
          v += o.y;
        }
        v *= e;
        e += de;
        L[start + j]! += v * gl;
        R[start + j]! += v * gr;
      }
    }
  };

  // Phrasen aus einem Motiv, das variiert wiederkehrt; Pausen gehören dazu (Ma)
  const motif = Array.from({ length: 8 }, () => Math.floor(rand() * 5) - 2);
  const bars = Math.floor((p.seconds - 6) / (beat * 4));
  let deg = 7;
  for (let bar = 0; bar < bars; bar++) {
    const t0 = 0.6 + bar * beat * 4;
    const section = Math.floor(bar / 4) % 4;
    if (bar % 2 === 0) pad(t0, freq([0, 3, 2, 0][section]!) * 0.5, beat * 9, 0.035 + 0.02 * p.soft);
    pluck(t0, freq([0, 3, 2, 0][section]! - 5), 0.34, 0.42, 5.5);
    if (rand() < 0.55) pluck(t0 + beat * 2, freq([2, 5, 4, 3][section]! - 5), 0.22, 0.55, 4.5);
    if (section === 3 && bar % 4 === 3) continue;
    for (let i = 0; i < 8; i++) {
      const strong = i % 4 === 0;
      if (rand() > (strong ? 0.86 : 0.46)) continue;
      deg = Math.min(14, Math.max(3, deg + motif[(i + bar) % 8]! + (deg > 11 ? -1 : deg < 6 ? 1 : 0)));
      const t = t0 + i * beat * 0.5 + (rand() - 0.5) * 0.022;
      const g = (strong ? 0.3 : 0.2) * (0.75 + rand() * 0.4);
      pluck(t, freq(deg), g, 0.35 + rand() * 0.4, 3.6);
      if (rand() < 0.1) for (let k = 1; k < 4; k++) pluck(t + k * 0.075, freq(deg + k), g * (0.7 - k * 0.12), 0.6, 2.6);
    }
  }

  reverb(L, R, rate, 0.34 + 0.14 * p.soft);
  let peak = 1e-6;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]!), Math.abs(R[i]!));
  const g = 0.82 / peak;
  for (let i = 0; i < n; i++) {
    const fade = Math.min(1, i / (0.2 * rate), (n - i) / (3.5 * rate));
    // leises Rauschen und vereinzeltes Knistern der Nadel
    const r = rand();
    const c = r < 0.00006 ? (rand() - 0.5) * 0.05 : (r - 0.5) * 0.0022;
    L[i] = L[i]! * g * fade + c;
    R[i] = R[i]! * g * fade + c * 0.8;
  }
  return [L, R];
}

/** Raumhall: vier Kammfilter und zwei Allpässe je Kanal. */
function reverb(L: Float32Array, R: Float32Array, rate: number, wet: number): void {
  [L, R].forEach((x, ch) => {
    const out = new Float32Array(x.length);
    for (const [ms, fb] of [[37.1, 0.83], [41.3, 0.815], [47.9, 0.79], [53.3, 0.77]] as const) {
      const d = Math.floor(((ms + ch * 1.3) / 1000) * rate);
      const buf = new Float32Array(d);
      let lp = 0;
      for (let i = 0, k = 0; i < x.length; i++, k = k + 1 === d ? 0 : k + 1) {
        const y = buf[k]!;
        lp += (y - lp) * 0.42;
        buf[k] = x[i]! + lp * fb;
        out[i]! += y * 0.25;
      }
    }
    for (const ms of [7.3, 2.9]) {
      const d = Math.floor((ms / 1000) * rate);
      const buf = new Float32Array(d);
      for (let i = 0, k = 0; i < x.length; i++, k = k + 1 === d ? 0 : k + 1) {
        const y = buf[k]!;
        const v = out[i]! + y * 0.6;
        buf[k] = v;
        out[i] = y - v * 0.6;
      }
    }
    for (let i = 0; i < x.length; i++) x[i] = x[i]! * (1 - wet * 0.4) + out[i]! * wet;
  });
}

/** 16-Bit-WAV für das Audio-Element. */
export function toWav([L, R]: [Float32Array, Float32Array], rate = RATE): ArrayBuffer {
  const buf = new ArrayBuffer(44 + L.length * 4);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + L.length * 4, true);
  str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, L.length * 4, true);
  const pcm = new Int16Array(buf, 44);
  for (let i = 0; i < L.length; i++) {
    pcm[i * 2] = Math.max(-1, Math.min(1, L[i]!)) * 32767;
    pcm[i * 2 + 1] = Math.max(-1, Math.min(1, R[i]!)) * 32767;
  }
  return buf;
}
