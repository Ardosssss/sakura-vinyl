/** Lädt KTX2-Bilder (Landschaftsanteile, Himmel, Holztexturen) und gibt sie wieder frei. */
import * as THREE from 'three';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import type { Season } from '../state/settings';

export const PASSES = ['sky', 'morning', 'noon', 'sunset', 'moon', 'lantern', 'data'] as const;
export type Pass = (typeof PASSES)[number];
export type Layer = 'bg' | 'fg';
export const SKIES = ['morning', 'noon', 'sunset', 'overcast'] as const;

let loader: KTX2Loader | null = null;
let scales: Record<string, number> = {};
let ready: Promise<void> | null = null;

export function initPlates(gl: THREE.WebGLRenderer): Promise<void> {
  ready ??= (async () => {
    loader = new KTX2Loader().detectSupport(gl).setWorkerLimit(3);
    scales = await (await fetch(`${import.meta.env.BASE_URL}plates/index.json`)).json();
  })();
  return ready;
}

export async function loadKtx(name: string, o: { srgb?: boolean; repeat?: boolean; anisotropy?: number } = {}): Promise<THREE.Texture> {
  await ready;
  const t = await loader!.loadAsync(`${import.meta.env.BASE_URL}plates/${name}.ktx2`);
  t.colorSpace = o.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = o.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = o.anisotropy ?? 1;
  t.needsUpdate = true;
  // Nach dem Hochladen liegt das Bild im Grafikspeicher. Ohne diese Zeilen bliebe eine zweite Kopie im Arbeitsspeicher.
  t.onUpdate = () => {
    t.onUpdate = null;
    for (const m of t.mipmaps as { data: ArrayBufferView | null }[]) m.data = null;
  };
  return t;
}

export const scaleOf = (name: string): number => scales[name] ?? 1;

export interface PlateSet {
  season: Season;
  layer: Layer;
  tex: Partial<Record<Pass, THREE.Texture>>;
}

/** Lädt nur die Lichtanteile, die gerade gebraucht werden; weitere kommen bei Bedarf dazu. */
export class PlateCache {
  readonly set: PlateSet;
  private pending = new Map<Pass, Promise<void>>();
  private dead = false;

  constructor(season: Season, layer: Layer) {
    this.set = { season, layer, tex: {} };
  }

  need(passes: readonly Pass[]): Promise<void[]> {
    return Promise.all(
      passes.map((p) => {
        let job = this.pending.get(p);
        if (!job) {
          job = loadKtx(`${this.set.season}_${this.set.layer}_${p}`).then((t) => {
            if (this.dead) t.dispose();
            else this.set.tex[p] = t;
          });
          job.catch(() => this.pending.delete(p));
          this.pending.set(p, job);
        }
        return job;
      }),
    );
  }

  scale(p: Pass): number {
    return scaleOf(`${this.set.season}_${this.set.layer}_${p}`);
  }

  /** Nicht mehr benötigte Lichtanteile aus dem Grafikspeicher entfernen. */
  keep(passes: readonly Pass[]): void {
    for (const p of Object.keys(this.set.tex) as Pass[])
      if (!passes.includes(p)) {
        this.set.tex[p]!.dispose();
        delete this.set.tex[p];
        this.pending.delete(p);
      }
  }

  dispose(): void {
    this.dead = true;
    this.keep([]);
  }
}
