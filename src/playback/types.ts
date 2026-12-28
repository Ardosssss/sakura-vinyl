import type { Source } from '../state/settings';

export interface TrackInfo {
  id: string;
  title: string;
  artist: string;
  album: string;
  /** Kennung des Albums; gleiche Kennung = gleiche Schallplatte. */
  albumId: string;
  duration: number;
  cover: string | null;
  year?: number;
  /** Nur Spotify: offizielle Verweise. */
  links?: { track: string | null; album: string | null };
}

export interface Capabilities {
  seek: boolean;
  volume: boolean;
  shuffle: boolean;
  repeat: boolean;
  next: boolean;
  previous: boolean;
}

export type RepeatMode = 'off' | 'all' | 'one';

export interface Snapshot {
  track: TrackInfo | null;
  playing: boolean;
  /** Wiedergabe ist gewünscht, der Titel wird aber noch geladen oder erzeugt. */
  loading?: boolean;
  position: number;
  /** performance.now() zum Zeitpunkt von `position`; dazwischen wird interpoliert. */
  at: number;
  shuffle: boolean;
  repeat: RepeatMode;
  volume: number;
  can: Capabilities;
}

/**
 * Eine Wiedergabequelle. Quellen kennen weder die 3D-Szene noch den Plattenwechsler;
 * sie melden nur ihren Zustand.
 */
export interface PlaybackSource {
  readonly kind: Source;
  start(notify: (s: Partial<Snapshot>) => void): void | Promise<void>;
  stop(): void;
  toggle(): void | Promise<void>;
  next(): void | Promise<void>;
  previous(): void | Promise<void>;
  seek(seconds: number): void | Promise<void>;
  volume(v: number): void | Promise<void>;
  shuffle(on: boolean): void | Promise<void>;
  repeat(mode: RepeatMode): void | Promise<void>;
  /** Titelliste zum Auswählen (Demo und lokale Bibliothek). */
  list?(): TrackInfo[];
  play?(id: string): void | Promise<void>;
}

export const NO_CAPABILITIES: Capabilities = { seek: false, volume: false, shuffle: false, repeat: false, next: false, previous: false };
export const ALL_CAPABILITIES: Capabilities = { seek: true, volume: true, shuffle: true, repeat: true, next: true, previous: true };

export const EMPTY: Snapshot = {
  track: null,
  playing: false,
  loading: false,
  position: 0,
  at: 0,
  shuffle: false,
  repeat: 'off',
  volume: 0.6,
  can: NO_CAPABILITIES,
};

/** Aktuelle Position mit Interpolation seit der letzten Meldung. */
export function positionNow(s: Snapshot, now = performance.now()): number {
  const p = s.playing ? s.position + (now - s.at) / 1000 : s.position;
  return s.track ? Math.min(Math.max(0, p), s.track.duration || Infinity) : 0;
}
