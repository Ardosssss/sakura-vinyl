import type { Source } from '../state/settings';
import { Queue } from './queue';
import { ALL_CAPABILITIES, type PlaybackSource, type RepeatMode, type Snapshot, type TrackInfo } from './types';

/** Gemeinsame Basis für Quellen, die selbst Audiodateien abspielen (Demo und lokale Bibliothek). */
export abstract class AudioSource implements PlaybackSource {
  abstract readonly kind: Source;
  protected readonly audio = new Audio();
  protected readonly queue = new Queue();
  protected tracks = new Map<string, TrackInfo>();
  protected notify: (s: Partial<Snapshot>) => void = () => {};
  /** Zählt Ladevorgänge; nur der jüngste darf die Wiedergabe beeinflussen. */
  private ticket = 0;
  private wanted = false;
  private failures = 0;
  /** Die Adresse des gewählten Titels wird noch beschafft; am Element hängt noch der vorige. */
  private pending = false;

  /** Adresse der Audiodatei; darf dauern (z. B. weil sie erst erzeugt wird). */
  protected abstract resolve(id: string): Promise<string>;
  protected onLoaded?(id: string): void;

  start(notify: (s: Partial<Snapshot>) => void): void {
    this.notify = notify;
    this.audio.preload = 'auto';
    const on = (e: string, f: () => void) => this.audio.addEventListener(e, f);
    on('playing', () => {
      this.failures = 0;
      this.report();
    });
    on('pause', () => this.report());
    on('seeked', () => this.report());
    on('durationchange', () => this.report());
    on('ended', () => this.advance(this.queue.next(true)));
    on('error', () => this.fail());
    this.report();
  }

  stop(): void {
    this.ticket++;
    this.wanted = false;
    this.pending = false;
    this.notify = () => {};
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
  }

  list(): TrackInfo[] {
    return [...this.tracks.values()];
  }

  async toggle(): Promise<void> {
    if (this.wanted) {
      this.wanted = false;
      this.audio.pause();
      this.report();
      return;
    }
    this.wanted = true;
    // Während des Ladens startet load() selbst; sonst liefe kurz der vorige Titel weiter
    if (this.pending) return this.report();
    if (this.audio.src) await this.resume();
    else await this.load();
  }

  play(id: string): Promise<void> | void {
    if (!this.queue.select(id)) return;
    this.wanted = true;
    return this.load();
  }

  next(): Promise<void> | void {
    return this.queue.next() ? this.load() : undefined;
  }

  previous(): Promise<void> | void {
    // Wie an jedem Player: zuerst zum Titelanfang, beim zweiten Druck zum vorigen Titel
    if (!this.pending && this.audio.currentTime > 4) return this.seek(0);
    return this.queue.previous() ? this.load() : undefined;
  }

  seek(s: number): void {
    if (Number.isFinite(this.audio.duration)) this.audio.currentTime = Math.min(Math.max(0, s), this.audio.duration - 0.05);
  }

  volume(v: number): void {
    this.audio.volume = v * v; // näher am Lautstärkeempfinden als eine lineare Skala
    this.notify({ volume: v });
  }

  shuffle(on: boolean): void {
    this.queue.setShuffle(on);
    this.report();
  }

  repeat(mode: RepeatMode): void {
    this.queue.repeat = mode;
    this.report();
  }

  protected setTracks(list: TrackInfo[]): void {
    const before = this.queue.current;
    this.tracks = new Map(list.map((t) => [t.id, t]));
    this.queue.replace(list.map((t) => t.id));
    if (this.queue.current !== before && (this.audio.src || this.pending)) {
      this.ticket++;
      this.pending = false;
      this.wanted = false;
      this.audio.pause();
      this.audio.removeAttribute('src');
    }
    this.report();
  }

  private advance(id: string | null): void {
    if (id) void this.load();
    else {
      this.wanted = false;
      this.report();
    }
  }

  private async load(): Promise<void> {
    const id = this.queue.current;
    if (!id) return;
    const ticket = ++this.ticket;
    this.pending = true;
    this.audio.pause();
    // Titel sofort melden: Anzeige und Plattenwechsel warten nicht auf das Laden
    this.notify({ ...this.base(), position: 0, at: performance.now(), playing: this.wanted, loading: this.wanted });
    try {
      const url = await this.resolve(id);
      if (ticket !== this.ticket) return;
      this.pending = false;
      this.audio.src = url;
      this.onLoaded?.(id);
      if (this.wanted) await this.resume();
    } catch (e) {
      if (ticket !== this.ticket || (e as DOMException)?.name === 'AbortError') return;
      this.pending = false;
      this.audio.removeAttribute('src'); // nie den vorigen Titel unter neuem Namen weiterspielen
      this.fail();
    }
  }

  private async resume(): Promise<void> {
    try {
      await this.audio.play();
    } catch (e) {
      const name = (e as DOMException)?.name;
      if (name === 'AbortError') return;
      this.wanted = false;
      this.report();
    }
  }

  /** Nicht abspielbare Datei überspringen, aber nie endlos durch die Liste laufen. */
  private fail(): void {
    if (!this.wanted || this.pending) return;
    const n = this.tracks.size;
    if (++this.failures >= Math.min(n, 5)) {
      this.failures = 0;
      this.wanted = false;
      this.report();
    } else this.advance(this.queue.next());
  }

  private base(): Partial<Snapshot> {
    const id = this.queue.current;
    const has = this.tracks.size > 0;
    return {
      track: (id && this.tracks.get(id)) || null,
      shuffle: this.queue.shuffle,
      repeat: this.queue.repeat,
      can: { ...ALL_CAPABILITIES, seek: has, next: has, previous: has },
    };
  }

  private report(): void {
    const t = this.pending ? 0 : this.audio.currentTime;
    const base = this.base();
    const d = this.audio.duration;
    // Tatsächliche Länge gewinnt gegen die Angabe aus der Datei
    if (base.track && !this.pending && this.audio.src && Number.isFinite(d) && Math.abs(d - base.track.duration) > 0.5) {
      base.track = { ...base.track, duration: d };
      this.tracks.set(base.track.id, base.track);
    }
    this.notify({ ...base, playing: this.wanted && (this.pending || !this.audio.paused), loading: this.wanted && (this.pending || this.audio.paused || this.audio.readyState < 3), position: t, at: performance.now() });
  }
}
