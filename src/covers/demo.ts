/**
 * Eigene Cover, vollständig per Canvas gezeichnet (MIT, keine fremden Vorlagen).
 * `neutralCover` ist der Ersatz für Titel ohne Cover.
 */
import type { DemoAlbum } from '../playback/demo';

const S = 1024;
const KANJI = '"Yu Mincho","Yu Gothic","MS Mincho",serif';
type Ctx = CanvasRenderingContext2D;

function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function gradient(c: Ctx, stops: [number, string][], x0 = 0, y0 = 0, x1 = 0, y1 = S): void {
  const g = c.createLinearGradient(x0, y0, x1, y1);
  for (const [o, col] of stops) g.addColorStop(o, col);
  c.fillStyle = g;
  c.fillRect(0, 0, S, S);
}

function disc(c: Ctx, x: number, y: number, r: number, fill: string): void {
  c.fillStyle = fill;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}

/** Druckkorn und Papierfaser wie bei einem Siebdruck. */
function grain(c: Ctx, seed: number, amount: number): void {
  const r = rng(seed);
  const img = c.getImageData(0, 0, S, S);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() + r() - 1) * amount;
    d[i]! += n;
    d[i + 1]! += n;
    d[i + 2]! += n;
  }
  c.putImageData(img, 0, 0);
}

function petal(c: Ctx, x: number, y: number, r: number, rot: number, squash: number, fill: string): void {
  c.save();
  c.translate(x, y);
  c.rotate(rot);
  c.scale(1, squash);
  c.fillStyle = fill;
  c.beginPath();
  c.moveTo(0, r);
  c.bezierCurveTo(-r * 0.95, r * 0.35, -r * 0.7, -r * 0.75, -r * 0.16, -r);
  c.lineTo(0, -r * 0.8);
  c.lineTo(r * 0.16, -r);
  c.bezierCurveTo(r * 0.7, -r * 0.75, r * 0.95, r * 0.35, 0, r);
  c.fill();
  c.restore();
}

function blossom(c: Ctx, x: number, y: number, r: number, rot: number, fill: string, core: string): void {
  for (let i = 0; i < 5; i++) {
    const a = rot + (i * Math.PI * 2) / 5;
    petal(c, x + Math.sin(a) * r * 0.62, y - Math.cos(a) * r * 0.62, r * 0.6, a, 1, fill);
  }
  disc(c, x, y, r * 0.13, core);
  c.strokeStyle = core;
  c.lineWidth = Math.max(1, r * 0.022);
  for (let i = 0; i < 10; i++) {
    const a = rot + 0.3 + (i * Math.PI * 2) / 10;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + Math.sin(a) * r * 0.42, y - Math.cos(a) * r * 0.42);
    c.stroke();
  }
}

function branch(c: Ctx, r: () => number, x: number, y: number, a: number, len: number, w: number, color: string, tips: [number, number][]): void {
  if (len < 26) {
    tips.push([x, y]);
    return;
  }
  const n = 5;
  c.strokeStyle = color;
  c.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    a += (r() - 0.5) * 0.34;
    const nx = x + (Math.cos(a) * len) / n;
    const ny = y + (Math.sin(a) * len) / n;
    c.lineWidth = w * (1 - (i / n) * 0.34);
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(nx, ny);
    c.stroke();
    [x, y] = [nx, ny];
    if (i === 2 && r() < 0.85) branch(c, r, x, y, a + (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.5), len * 0.55, w * 0.5, color, tips);
  }
  branch(c, r, x, y, a + (r() - 0.5) * 0.4, len * 0.74, w * 0.64, color, tips);
}

function ridge(c: Ctx, seed: number, base: number, amp: number, fill: string | CanvasGradient): void {
  const r = rng(seed);
  const ph = Array.from({ length: 7 }, () => r() * 7);
  c.fillStyle = fill;
  c.beginPath();
  c.moveTo(0, S);
  for (let x = 0; x <= S; x += 4) {
    let y = 0;
    ph.forEach((p, i) => (y += Math.abs(Math.sin((x / S) * (1.6 + i * 1.7) + p)) / (1 + i * 1.15)));
    c.lineTo(x, base - y * amp);
  }
  c.lineTo(S, S);
  c.fill();
}

function mapleLeaf(c: Ctx, x: number, y: number, r: number, rot: number, fill: string, vein: string): void {
  c.save();
  c.translate(x, y);
  c.rotate(rot);
  c.fillStyle = fill;
  const lobes = [
    [-2.35, 0.46], [-1.55, 0.76], [-0.78, 0.94], [0, 1.06], [0.78, 0.94], [1.55, 0.76], [2.35, 0.46],
  ] as const;
  c.beginPath();
  lobes.forEach(([a, l], i) => {
    const px = (t: number, w: number) => [Math.sin(a) * r * l * t + Math.cos(a) * w * r, -Math.cos(a) * r * l * t + Math.sin(a) * w * r] as const;
    if (i === 0) c.moveTo(...px(0.2, -0.05));
    c.quadraticCurveTo(...px(0.34, -0.12), ...px(0.62, -0.105));
    c.lineTo(...px(0.6, -0.075));
    c.quadraticCurveTo(...px(0.86, -0.05), ...px(1, 0));
    c.quadraticCurveTo(...px(0.86, 0.05), ...px(0.6, 0.075));
    c.lineTo(...px(0.62, 0.105));
    c.quadraticCurveTo(...px(0.34, 0.12), ...px(0.22, 0.05));
  });
  c.closePath();
  c.fill();
  c.strokeStyle = vein;
  c.lineWidth = Math.max(1, r * 0.012);
  for (const [a, l] of lobes) {
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(Math.sin(a) * r * l * 0.86, -Math.cos(a) * r * l * 0.86);
    c.stroke();
  }
  c.lineWidth = r * 0.028;
  c.strokeStyle = fill;
  c.beginPath();
  c.moveTo(0, 0);
  c.quadraticCurveTo(r * 0.05, r * 0.3, r * 0.02, r * 0.62);
  c.stroke();
  c.restore();
}

function vertical(c: Ctx, text: string, x: number, y: number, size: number, color: string): void {
  c.fillStyle = color;
  c.font = `500 ${size}px ${KANJI}`;
  c.textAlign = 'center';
  c.textBaseline = 'top';
  [...text].forEach((ch, i) => c.fillText(ch, x, y + i * size * 1.14));
}

function caption(c: Ctx, text: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'left', spacing = 6): void {
  c.fillStyle = color;
  c.font = `400 ${size}px Arial, sans-serif`;
  c.letterSpacing = `${spacing}px`;
  c.textAlign = align;
  c.textBaseline = 'alphabetic';
  c.fillText(text, x, y);
  c.letterSpacing = '0px';
}

const ART: Record<string, (c: Ctx, a: DemoAlbum) => void> = {
  hanafubuki(c, a) {
    gradient(c, [[0, '#f6e6e2'], [0.62, '#f0cfd0'], [1, '#e2a9b1']]);
    disc(c, 640, 420, 270, '#fbf4ec');
    const r = rng(77);
    const tips: [number, number][] = [];
    branch(c, r, -20, 300, -0.12, 330, 34, '#3a2a2c', tips);
    branch(c, r, -20, 110, 0.28, 240, 20, '#3a2a2c', tips);
    for (const [x, y] of tips) for (let i = 0; i < 4; i++) blossom(c, x + (r() - 0.5) * 74, y + (r() - 0.5) * 74, 24 + r() * 20, r() * 6, ['#f4b9c4', '#fbdfe3', '#ec9fb0'][Math.floor(r() * 3)]!, '#b8566c');
    for (let i = 0; i < 90; i++) {
      const t = r();
      petal(c, t * 1100, 420 + t * 260 + (r() - 0.4) * 560, 7 + r() * 13, r() * 6.3, 0.35 + r() * 0.6, ['#f7c9d1', '#fff1f0', '#dd8c9e'][Math.floor(r() * 3)]!);
    }
    vertical(c, a.kanji, 928, 84, 78, '#4a2a30');
    caption(c, a.title.toUpperCase(), 72, 944, 25, '#5b333a');
    grain(c, 5, 9);
  },
  mizunooto(c, a) {
    gradient(c, [[0, '#0f3a40'], [1, '#0a2529']], 0, 0, S, S);
    c.save();
    for (const [x, y, n, k] of [[372, 604, 22, 1], [760, 330, 11, 0.8]] as const) {
      for (let i = 1; i <= n; i++) {
        c.strokeStyle = `rgba(232,222,196,${(0.95 - (i / n) * 0.82) * k})`;
        c.lineWidth = 6.5 * (1 - i / (n + 4));
        c.beginPath();
        c.ellipse(x, y, i * i * 1.15 + i * 9, (i * i * 1.15 + i * 9) * 0.42, 0, 0, Math.PI * 2);
        c.stroke();
      }
      disc(c, x, y, 7, '#e8dec4');
    }
    c.restore();
    vertical(c, a.kanji, 116, 84, 78, '#e8dec4');
    caption(c, a.title.toUpperCase(), 952, 944, 25, '#cfc6ad', 'right');
    grain(c, 6, 8);
  },
  tsukiakari(c, a) {
    gradient(c, [[0, '#101a33'], [0.6, '#22345a'], [1, '#4c6085']]);
    const r = rng(12);
    for (let i = 0; i < 150; i++) disc(c, r() * S, r() * 520, 0.6 + r() * 1.5, `rgba(240,236,220,${0.2 + r() * 0.6})`);
    const g = c.createRadialGradient(610, 352, 150, 610, 352, 470);
    g.addColorStop(0, 'rgba(246,238,210,0.42)');
    g.addColorStop(1, 'rgba(246,238,210,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, S, S);
    disc(c, 610, 352, 168, '#f3ebd0');
    for (let i = 0; i < 14; i++) disc(c, 610 + (r() - 0.5) * 190, 352 + (r() - 0.5) * 190, 9 + r() * 26, 'rgba(190,180,150,0.12)');
    [['#3a4c74', 760, 96], ['#26365a', 850, 104], ['#141f3a', 950, 98]].forEach(([col, y, h], i) => ridge(c, 30 + i, y as number, h as number, col as string));
    const m = c.createLinearGradient(0, 640, 0, 830);
    m.addColorStop(0, 'rgba(190,204,226,0)');
    m.addColorStop(0.5, 'rgba(190,204,226,0.26)');
    m.addColorStop(1, 'rgba(190,204,226,0)');
    c.fillStyle = m;
    c.fillRect(0, 640, S, 190);
    vertical(c, a.kanji, 112, 78, 70, '#f3ebd0');
    caption(c, a.title.toUpperCase(), 952, 962, 25, '#d6d3c4', 'right');
    grain(c, 7, 8);
  },
  takenokaze(c, a) {
    gradient(c, [[0, '#f0ecdb'], [1, '#dfe0c4']]);
    const r = rng(52);
    for (const [n, w, col] of [[13, 30, 'rgba(120,150,96,0.32)'], [8, 48, 'rgba(74,112,62,0.62)'], [4, 66, '#2f5133']] as const)
      for (let i = 0; i < n; i++) {
        const x = ((i + 0.2 + r() * 0.6) / n) * S;
        const tilt = (r() - 0.35) * 46;
        let y = S + r() * 80;
        c.fillStyle = col;
        while (y > -60) {
          const h = 130 + r() * 90;
          const k = (y - h / 2) / S;
          c.save();
          c.translate(x + tilt * (1 - k), y);
          c.rotate(-tilt / S);
          c.fillRect(-w / 2, -h + 9, w, h - 9);
          c.fillRect(-w / 2 - 3, -h + 9, w + 6, 6);
          c.restore();
          y -= h;
        }
      }
    for (let i = 0; i < 110; i++) {
      c.save();
      c.translate(r() * S, r() * 640);
      c.rotate(0.35 + (r() - 0.5) * 0.9);
      c.fillStyle = ['#3f6b3d', '#6d8f4f', '#2f5133'][Math.floor(r() * 3)]!;
      c.beginPath();
      const l = 46 + r() * 52;
      c.moveTo(0, 0);
      c.quadraticCurveTo(l * 0.35, -8, l, 0);
      c.quadraticCurveTo(l * 0.35, 9, 0, 0);
      c.fill();
      c.restore();
    }
    c.fillStyle = '#f0ecdb';
    c.fillRect(806, 0, 150, S);
    vertical(c, a.kanji, 881, 96, 88, '#26402a');
    caption(c, a.title.toUpperCase(), 881, 944, 17, '#26402a', 'center', 2);
    grain(c, 8, 8);
  },
  momiji(c, a) {
    gradient(c, [[0, '#ecdcbb'], [1, '#e2c697']]);
    disc(c, 420, 590, 300, '#c4472b');
    const r = rng(90);
    for (const [x, y, s, a2, col] of [[250, 250, 150, -0.5, '#a42f1d'], [690, 470, 235, 0.42, '#7d1f16'], [470, 800, 170, 2.6, '#dd8a2c'], [860, 830, 130, 1.4, '#b83a20']] as const) mapleLeaf(c, x, y, s, a2, col, 'rgba(236,220,187,0.55)');
    for (let i = 0; i < 9; i++) mapleLeaf(c, r() * S, r() * S, 26 + r() * 30, r() * 6, ['#a42f1d', '#dd8a2c', '#7d1f16'][i % 3]!, 'rgba(236,220,187,0.4)');
    vertical(c, a.kanji, 926, 82, 92, '#4b1710');
    caption(c, a.title.toUpperCase(), 72, 90, 25, '#5a2015');
    grain(c, 9, 10);
  },
  yukige(c, a) {
    gradient(c, [[0, '#dfe5e6'], [0.7, '#c4d1d6'], [1, '#a9bcc4']]);
    disc(c, 716, 268, 62, '#bf4636');
    ridge(c, 61, 700, 170, '#a3b6bf');
    ridge(c, 64, 800, 128, '#f3f5f3');
    ridge(c, 67, 900, 96, '#7c949f');
    ridge(c, 70, 985, 82, '#fbfbf8');
    const r = rng(3);
    for (let i = 0; i < 240; i++) disc(c, r() * S, r() * S, 1 + r() * 4.2, `rgba(255,255,255,${0.35 + r() * 0.6})`);
    vertical(c, a.kanji, 122, 84, 74, '#3b4e58');
    caption(c, a.title.toUpperCase(), 952, 962, 25, '#4a5f69', 'right');
    grain(c, 10, 8);
  },
};

const cache = new Map<string, string>();

function draw(key: string, fn: (c: Ctx) => void): string {
  const hit = cache.get(key);
  if (hit) return hit;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  fn(c);
  const url = canvas.toDataURL('image/jpeg', 0.93);
  cache.set(key, url);
  return url;
}

export const demoCover = (a: DemoAlbum): string => draw(a.id, (c) => ART[a.id]!(c, a));

/** Neutrales Sakura-Vinyl-Cover: Leinen, geprägte Blüte, ruhige Typografie. */
export const neutralCover = (): string =>
  draw('neutral', (c) => {
    gradient(c, [[0, '#e9e1d2'], [1, '#d9cdb8']], 0, 0, S, S);
    c.globalAlpha = 0.05;
    for (let i = 0; i < S; i += 4) {
      c.fillStyle = i % 8 ? '#fff' : '#5a4a36';
      c.fillRect(i, 0, 1.4, S);
      c.fillRect(0, i, S, 1.4);
    }
    c.globalAlpha = 1;
    blossom(c, 512, 446, 158, 0, '#cf9b9f', '#8a4a50');
    c.strokeStyle = 'rgba(96,72,52,0.55)';
    c.lineWidth = 2.5;
    c.beginPath();
    c.arc(512, 446, 232, 0, Math.PI * 2);
    c.stroke();
    caption(c, 'SAKURA VINYL', 518, 800, 38, '#5d4634', 'center', 13);
    grain(c, 4, 9);
  });

/** Schallplattenetikett (eigene Gestaltung, unabhängig vom Album). */
export function labelCanvas(): HTMLCanvasElement {
  const n = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = n;
  const c = canvas.getContext('2d')!;
  const g = c.createRadialGradient(n / 2, n / 2, 20, n / 2, n / 2, n / 2);
  g.addColorStop(0, '#efe4d2');
  g.addColorStop(1, '#e3d2ba');
  c.fillStyle = g;
  c.fillRect(0, 0, n, n);
  c.strokeStyle = '#a7625f';
  c.lineWidth = 3;
  for (const r of [238, 82]) {
    c.beginPath();
    c.arc(n / 2, n / 2, r, 0, Math.PI * 2);
    c.stroke();
  }
  blossom(c, n / 2, 108, 44, 0, '#d08a93', '#8a4a50');
  caption(c, 'SAKURA VINYL', n / 2 + 2, 366, 25, '#5d3b33', 'center', 5);
  caption(c, '33⅓ RPM   ·   STEREO', n / 2 + 1, 400, 14, '#7c5a4d', 'center', 2);
  caption(c, 'SEITE A', 92, 262, 14, '#7c5a4d', 'center', 2);
  caption(c, 'SV 001', 420, 262, 14, '#7c5a4d', 'center', 2);
  return canvas;
}
