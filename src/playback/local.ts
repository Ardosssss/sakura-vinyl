import { api, fileUrl, linux, onNative, toError, type LibraryTrack, type MediaState } from '../platform/native';
import { AudioSource } from './audio';
import { NO_CAPABILITIES, type PlaybackSource, type Snapshot, type TrackInfo } from './types';

/** Leise Rückmeldungen der Quellen an die Oberfläche. */
export type Notice = { kind: 'idle' | 'busy' | 'error'; code?: string; count?: number };

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function toTrack(t: LibraryTrack, url: (p: string) => string = fileUrl): TrackInfo {
  const artist = t.artist || t.albumArtist;
  return {
    id: t.id,
    title: t.title,
    artist,
    album: t.album,
    albumId: t.album ? `${t.albumArtist || artist}\u0000${t.album}` : t.id,
    duration: t.duration,
    cover: t.cover ? url(t.cover) : null,
    ...(t.year ? { year: t.year } : {}),
  };
}

export function sortLibrary(list: LibraryTrack[]): LibraryTrack[] {
  return [...list].sort(
    (a, b) =>
      collator.compare(a.albumArtist || a.artist, b.albumArtist || b.artist) ||
      collator.compare(a.album, b.album) ||
      a.discNo - b.discNo ||
      a.trackNo - b.trackNo ||
      collator.compare(a.title, b.title),
  );
}

const MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
};

/** Medientyp nach der Dateiendung; das asset:-Protokoll liefert ihn nicht immer passend. */
export const mimeType = (path: string): string => MIME[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] ?? '';

/** Eigene Musikdateien aus den gewählten Ordnern. */
export class LocalSource extends AudioSource {
  readonly kind = 'local' as const;
  private paths = new Map<string, string>();
  private off: (() => void) | null = null;
  private run = 0;
  /** blob:-Adressen der geladenen Dateien (nur Linux), die jüngste zuletzt. */
  private blobs: string[] = [];
  private fetching: AbortController | null = null;

  constructor(
    private folders: string[],
    private notice: (n: Notice) => void,
    private onLibrary: () => void,
    private viaBlob = linux,
  ) {
    super();
  }

  override start(notify: Parameters<AudioSource['start']>[0]): void {
    super.start(notify);
    this.off = onNative<number>('library-progress', (count) => this.notice({ kind: 'busy', count }));
    void this.scan(this.folders);
  }

  override stop(): void {
    this.run++;
    this.off?.();
    this.fetching?.abort();
    super.stop();
    this.release(0);
  }

  async scan(folders: string[]): Promise<void> {
    this.folders = folders;
    const run = ++this.run;
    if (!folders.length) {
      this.paths.clear();
      this.setTracks([]);
      this.notice({ kind: 'idle' });
      this.onLibrary();
      return;
    }
    this.notice({ kind: 'busy', count: 0 });
    try {
      const found = sortLibrary(await api.scan(folders));
      if (run !== this.run) return;
      this.paths = new Map(found.map((t) => [t.id, t.path]));
      this.setTracks(found.map((t) => toTrack(t)));
      this.notice({ kind: 'idle', count: found.length });
    } catch (e) {
      if (run === this.run) this.notice({ kind: 'error', code: toError(e).code });
    }
    this.onLibrary();
  }

  protected resolve(id: string): Promise<string> {
    const p = this.paths.get(id);
    if (!p) return Promise.reject(new Error('missing'));
    return this.viaBlob ? this.read(p) : Promise.resolve(fileUrl(p));
  }

  /** Die neue Datei hängt am Audio-Element, die früheren werden nicht mehr gebraucht. */
  protected override onLoaded(): void {
    this.release(1);
  }

  /**
   * Der Medienspieler von WebKitGTK (GStreamer) kann nicht aus dem asset:-Protokoll lesen.
   * Die Datei wird deshalb ganz geholt und als blob:-Adresse übergeben.
   */
  private async read(path: string): Promise<string> {
    this.fetching?.abort(); // überholte Titel nicht zu Ende lesen
    const { signal } = (this.fetching = new AbortController());
    const res = await fetch(fileUrl(path), { signal });
    if (!res.ok) throw new Error(`Datei nicht lesbar (${res.status})`);
    const data = await res.blob();
    signal.throwIfAborted();
    const url = URL.createObjectURL(new Blob([data], { type: mimeType(path) }));
    this.blobs.push(url);
    return url;
  }

  private release(keep: number): void {
    for (const url of this.blobs.splice(0, this.blobs.length - keep)) URL.revokeObjectURL(url);
  }
}

/** Zeigt, was ein lokaler Player gerade abspielt, und steuert ihn über die Mediensteuerung des Systems (Windows, unter Linux MPRIS2). */
export class SystemMediaSource implements PlaybackSource {
  readonly kind = 'local' as const;
  private notify: (s: Partial<Snapshot>) => void = () => {};
  private timer: ReturnType<typeof setTimeout> | undefined;
  private live = false;

  constructor(private notice: (n: Notice) => void) {}

  start(notify: (s: Partial<Snapshot>) => void): void {
    this.notify = notify;
    this.live = true;
    void this.poll();
  }
  stop(): void {
    this.live = false;
    clearTimeout(this.timer);
  }
  toggle = () => this.command('toggle');
  next = () => this.command('next');
  previous = () => this.command('previous');
  seek(): void {}
  volume(): void {}
  shuffle(): void {}
  repeat(): void {}

  private async command(a: 'toggle' | 'next' | 'previous'): Promise<void> {
    await api.mediaCommand(a).catch(() => false);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.poll(), 250);
  }

  private async poll(): Promise<void> {
    clearTimeout(this.timer);
    try {
      const m = await api.mediaState();
      if (!this.live) return;
      this.notify(fromMedia(m));
      this.notice({ kind: 'idle' });
    } catch (e) {
      if (!this.live) return;
      this.notice({ kind: 'error', code: toError(e).code });
    }
    this.timer = setTimeout(() => void this.poll(), document.hidden ? 5000 : 1200);
  }
}

export function fromMedia(m: MediaState | null): Partial<Snapshot> {
  const at = performance.now();
  if (!m) return { track: null, playing: false, position: 0, at, can: NO_CAPABILITIES };
  const id = `media:${m.app}\u0000${m.artist}\u0000${m.album}\u0000${m.title}`;
  return {
    track: {
      id,
      title: m.title,
      artist: m.artist,
      album: m.album,
      albumId: m.album ? `media:${m.artist}\u0000${m.album}` : id,
      duration: m.duration,
      cover: m.cover ? fileUrl(m.cover) : null,
    },
    playing: m.playing,
    position: m.position,
    at,
    can: { ...NO_CAPABILITIES, next: true, previous: true },
  };
}
