/** Qualitätsstufen, automatische Einstufung der Hardware und dynamische Auflösung. */
import type { Hardware } from '../platform/native';
import type { Quality } from '../state/settings';

export interface Profile {
  fps: number;
  /** Auflösung relativ zu den Gerätepixeln. */
  scale: [min: number, max: number];
  /** Angestrebte Grafikzeit pro Bild in ms bei vollem Takt. Bewusst weit unter dem Bildbudget: Andere Programme behalten Luft. */
  budget: number;
  msaa: number;
  shadow: number;
  petals: number;
  snow: number;
  nearBlur: boolean;
}

export const PROFILES: Record<Quality, Profile> = {
  eco: { fps: 15, scale: [0.4, 0.7], budget: 11, msaa: 0, shadow: 1024, petals: 130, snow: 900, nearBlur: false },
  balanced: { fps: 30, scale: [0.5, 1], budget: 10, msaa: 2, shadow: 1536, petals: 260, snow: 1900, nearBlur: true },
  high: { fps: 60, scale: [0.6, 1], budget: 9, msaa: 4, shadow: 2048, petals: 360, snow: 2500, nearBlur: true },
  ultra: { fps: 60, scale: [0.9, 1.25], budget: 13, msaa: 4, shadow: 3072, petals: 520, snow: 3200, nearBlur: true },
};

const INTEGRATED = /intel|uhd|iris|radeon\(?(tm)?\)? graphics|vega \d+ graphics|microsoft basic|adreno|swiftshader/i;

/** Automatische Einstufung. `renderer` ist die WebGL-Angabe, falls keine nativen Daten vorliegen. */
export function detect(hw: Hardware | null, renderer: string): Quality {
  const best = hw?.gpus.reduce((a, b) => (b.dedicatedMb > a.dedicatedMb ? b : a), { name: '', dedicatedMb: 0 });
  // Massgeblich ist die Grafikeinheit, auf der das Fenster tatsächlich läuft
  const onIntegrated = INTEGRATED.test(renderer) && !/arc/i.test(renderer);
  if (hw && (hw.cpuThreads <= 4 || hw.memoryMb < 7000)) return 'eco';
  if (/swiftshader|basic render|llvmpipe|softpipe/i.test(renderer)) return 'eco'; // Zeichnen ohne Grafikkarte
  if (onIntegrated) return 'balanced';
  const mb = best?.dedicatedMb ?? 0;
  if (mb >= 5500) return 'high';
  // Eine Karte mit 0 MB ist integrierte Grafik (so meldet sie Linux) und kein Grund für «eco»
  if (mb >= 1800 || !hw || (mb === 0 && hw.gpus.length > 0)) return 'balanced';
  return 'eco';
}

/**
 * Bestimmt die Auflösung aus der Grafikzeit.
 *
 * Bei wenigen Bildern pro Sekunde senkt die Grafikeinheit ihren Takt. Die Zeit pro Bild sagt dann
 * nichts über die Reserven aus: Sie bleibt auch bei halber Auflösung gleich. Deshalb misst ein
 * kurzer Stoss von etwa einer Drittelsekunde bei vollem Takt, was ein Bild wirklich kostet, und
 * legt die Auflösung fest. Dazwischen wird nur eingegriffen, wenn Bilder ausfallen, zum Beispiel
 * weil ein anderes Programm die Grafikeinheit braucht.
 */
export class Resolution {
  scale: number;
  /** Läuft gerade eine Stossmessung? */
  burst = true;
  private samples: number[] = [];
  private skip = RAMP;
  private rounds = 0;
  private due = 0;
  private strained = 0;
  private fresh = true;

  constructor(private p: Profile) {
    this.scale = Math.sqrt(p.scale[0] * p.scale[1]);
  }

  profile(p: Profile): void {
    this.p = p;
    this.scale = this.clamp(this.scale);
    this.begin();
  }

  /**
   * Ohne Zeitabfragen der Grafikeinheit (WebKitGTK unter Linux) gibt es keine Messung, die nach oben korrigiert.
   * Die Stufen für eigene Grafikkarten beginnen deshalb voll und werden nur bei ausgefallenen Bildern kleiner.
   */
  unmeasured(): void {
    this.burst = false;
    if (this.p.fps >= 60) this.scale = this.p.scale[1];
  }

  /** Nächste Messung zu diesem Zeitpunkt. */
  recheck(at: number): void {
    this.due = at;
  }

  /** Beginnt die Messung, sobald sie fällig ist. */
  poll(now: number): boolean {
    if (!this.burst && now >= this.due) this.begin();
    return this.burst;
  }

  /** Grafikzeit eines Bildes während des Stosses; true, wenn sich die Auflösung geändert hat. */
  calibrate(ms: number, now: number): boolean {
    if (this.skip > 0) {
      this.skip--;
      return false;
    }
    this.samples.push(ms);
    if (this.samples.length < TAKE) return false;
    const typical = quantile(this.samples, 0.4);
    this.samples = [];
    // Kosten wachsen etwa mit der Pixelzahl
    const want = this.clamp(this.scale * Math.sqrt((this.p.budget * 0.95) / Math.max(0.2, typical)));
    const change = Math.abs(want / this.scale - 1);
    if (change > 0.12 && ++this.rounds < 3) this.skip = 4;
    else {
      // Die erste Messung fällt in den Programmstart und wird bald wiederholt
      this.finish(now + (this.fresh ? 15_000 : 20 * 60_000));
      this.fresh = false;
    }
    if (change < 0.03) return false;
    this.scale = want;
    return true;
  }

  /** Beendet den Stoss, auch ohne Ergebnis. */
  finish(next: number): void {
    this.burst = false;
    this.samples = [];
    this.due = next;
  }

  /** Abstand zum vorigen Bild im Normalbetrieb; true, wenn wegen ausgefallener Bilder verkleinert wurde. */
  push(since: number, now: number): boolean {
    if (since > 500) return false;
    this.samples.push(since);
    if (this.samples.length < Math.max(20, this.p.fps)) return false;
    const typical = quantile(this.samples, 0.7);
    this.samples = [];
    this.strained = typical > 1400 / this.p.fps ? this.strained + 1 : 0;
    if (this.strained < 2 || this.scale <= this.p.scale[0]) return false;
    this.strained = 0;
    this.scale = this.clamp(this.scale * 0.85);
    this.due = Math.min(this.due, now + 120_000);
    return true;
  }

  private begin(): void {
    this.burst = true;
    this.samples = [];
    this.skip = RAMP;
    this.rounds = 0;
    this.strained = 0;
  }
  private clamp(s: number): number {
    return Math.min(this.p.scale[1], Math.max(this.p.scale[0], s));
  }
}

/** Bilder, bis der volle Takt erreicht ist, und ausgewertete Bilder. */
const RAMP = 16;
const TAKE = 12;
const quantile = (a: number[], q: number) => a.sort((x, y) => x - y)[Math.floor(a.length * q)]!;
/** Misst die tatsächliche Grafikzeit, sofern der Browser Zeitabfragen unterstützt. */
export class GpuTimer {
  private ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private open: WebGLQuery[] = [];
  private active: WebGLQuery | null = null;
  constructor(private gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  }
  get available(): boolean {
    return !!this.ext;
  }
  begin(): void {
    if (!this.ext || this.active || this.open.length > 4) return;
    this.active = this.gl.createQuery();
    if (this.active) this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.active);
  }
  end(): void {
    if (!this.ext || !this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.open.push(this.active);
    this.active = null;
  }
  /** Fertige Messung in ms oder null. */
  poll(): number | null {
    const { gl, ext } = this;
    const q = this.open[0];
    if (!ext || !q || !gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) return null;
    this.open.shift();
    const bad = gl.getParameter(ext.GPU_DISJOINT_EXT) as boolean;
    const ns = gl.getQueryParameter(q, gl.QUERY_RESULT) as number;
    gl.deleteQuery(q);
    return bad ? null : ns / 1e6;
  }
}
