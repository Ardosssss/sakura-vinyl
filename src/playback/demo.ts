import { demoCover } from '../covers/demo';
import { AudioSource } from './audio';
import { HIRAJOSHI, MIYAKO, YO, type Piece } from './synth';
import type { TrackInfo } from './types';

export interface DemoAlbum {
  id: string;
  title: string;
  kanji: string;
  year: number;
  tracks: { title: string; piece: Piece }[];
}

const piece = (seed: number, root: number, scale: Piece['scale'], bpm: number, seconds: number, soft: number): Piece => ({ seed, root, scale, bpm, seconds, soft });

/** Eigens für Sakura Vinyl entstandene Alben: Musik und Gestaltung werden vollständig im Programm erzeugt. */
export const DEMO_ALBUMS: readonly DemoAlbum[] = [
  {
    id: 'hanafubuki',
    title: 'Hanafubuki',
    kanji: '花吹雪',
    year: 2026,
    tracks: [
      { title: 'Blütensturm', piece: piece(1101, 146.83, YO, 66, 96, 0.35) },
      { title: 'Unter den Zweigen', piece: piece(1102, 130.81, YO, 58, 104, 0.5) },
    ],
  },
  {
    id: 'mizunooto',
    title: 'Mizu no Oto',
    kanji: '水の音',
    year: 2026,
    tracks: [
      { title: 'Ringe im Teich', piece: piece(2201, 164.81, HIRAJOSHI, 60, 98, 0.6) },
      { title: 'Der alte Steg', piece: piece(2202, 146.83, MIYAKO, 54, 106, 0.55) },
    ],
  },
  {
    id: 'tsukiakari',
    title: 'Tsukiakari',
    kanji: '月明かり',
    year: 2026,
    tracks: [
      { title: 'Mondlicht', piece: piece(3301, 123.47, MIYAKO, 50, 110, 0.85) },
      { title: 'Laternenweg', piece: piece(3302, 138.59, HIRAJOSHI, 56, 100, 0.75) },
    ],
  },
  {
    id: 'takenokaze',
    title: 'Take no Kaze',
    kanji: '竹の風',
    year: 2026,
    tracks: [
      { title: 'Wind im Bambus', piece: piece(4401, 174.61, YO, 72, 92, 0.3) },
      { title: 'Grünes Licht', piece: piece(4402, 155.56, YO, 64, 98, 0.4) },
    ],
  },
  {
    id: 'momiji',
    title: 'Momiji',
    kanji: '紅葉',
    year: 2026,
    tracks: [
      { title: 'Ahornrot', piece: piece(5501, 138.59, HIRAJOSHI, 62, 100, 0.45) },
      { title: 'Letzte Sonne', piece: piece(5502, 116.54, MIYAKO, 54, 108, 0.65) },
    ],
  },
  {
    id: 'yukige',
    title: 'Yukige',
    kanji: '雪解け',
    year: 2026,
    tracks: [
      { title: 'Schneeschmelze', piece: piece(6601, 155.56, YO, 56, 104, 0.7) },
      { title: 'Stiller Garten', piece: piece(6602, 130.81, HIRAJOSHI, 48, 112, 0.8) },
    ],
  },
];

export const DEMO_ARTIST = 'Sakura Vinyl Ensemble';

export class DemoSource extends AudioSource {
  readonly kind = 'demo' as const;
  private pieces = new Map<string, Piece>();
  private worker: Worker | null = null;
  /** Fertige Stücke, jüngstes zuletzt; mehr als drei werden nicht im Speicher gehalten. */
  private urls = new Map<string, Promise<string>>();
  private waiting = new Map<string, (url: string) => void>();

  override start(notify: Parameters<AudioSource['start']>[0]): void {
    const list: TrackInfo[] = [];
    // Abwechslung: zuerst je ein Titel jedes Albums, dann die zweiten Titel
    for (let i = 0; i < 2; i++)
      for (const a of DEMO_ALBUMS) {
        const t = a.tracks[i]!;
        const id = `demo:${a.id}:${i}`;
        this.pieces.set(id, t.piece);
        list.push({ id, title: t.title, artist: DEMO_ARTIST, album: a.title, albumId: `demo:${a.id}`, duration: t.piece.seconds, cover: demoCover(a), year: a.year });
      }
    super.start(notify);
    this.setTracks(list);
    void this.resolve(list[0]!.id); // erster Titel ist beim ersten Klick bereit
  }

  override stop(): void {
    super.stop();
    this.worker?.terminate();
    this.worker = null;
    this.waiting.clear();
    for (const u of this.urls.values()) void u.then((url) => URL.revokeObjectURL(url));
    this.urls.clear();
  }

  protected override onLoaded(id: string): void {
    // Folgetitel vorbereiten, damit der Übergang ohne Pause klingt
    const ids = [...this.tracks.keys()];
    void this.resolve(ids[(ids.indexOf(id) + 1) % ids.length]!);
  }

  protected resolve(id: string): Promise<string> {
    const hit = this.urls.get(id);
    if (hit) {
      this.urls.delete(id);
      this.urls.set(id, hit);
      return hit;
    }
    if (!this.worker) {
      this.worker = new Worker(new URL('./synth.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<{ id: string; wav: ArrayBuffer }>) => {
        this.waiting.get(e.data.id)?.(URL.createObjectURL(new Blob([e.data.wav], { type: 'audio/wav' })));
        this.waiting.delete(e.data.id);
      };
    }
    const p = new Promise<string>((done) => this.waiting.set(id, done));
    this.worker.postMessage({ id, piece: this.pieces.get(id) });
    this.urls.set(id, p);
    for (const [old, u] of this.urls) {
      if (this.urls.size <= 3) break;
      if (old === this.queue.current) continue;
      this.urls.delete(old);
      void u.then((url) => URL.revokeObjectURL(url));
    }
    return p;
  }
}
