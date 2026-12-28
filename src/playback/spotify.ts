import { api, toError, type SpotifyCommand, type SpotifyItem, type SpotifyPlayer } from '../platform/native';
import type { Notice } from './local';
import { NO_CAPABILITIES, type PlaybackSource, type RepeatMode, type Snapshot, type TrackInfo } from './types';

/**
 * Fernbedienung und Anzeige für die offizielle Spotify-Web-API. Die Musik spielt immer Spotify selbst.
 * Diese Datei kennt weder Szene noch Plattenwechsler: Im Spotify-Modus löst ein Titelwechsel
 * bewusst keine Animation aus (Developer Policy III.6, siehe docs/SPOTIFY.md).
 */
export function toSpotifyTrack(i: SpotifyItem): TrackInfo {
  return {
    id: i.uri,
    title: i.title,
    artist: i.artists.map((a) => a.name).join(', '),
    album: i.album ?? '',
    albumId: i.albumUrl ?? i.uri,
    duration: i.durationMs / 1000,
    cover: i.image,
    links: { track: i.url, album: i.albumUrl },
  };
}

const REPEAT = { off: 'off', track: 'one', context: 'all' } as const;

export function fromPlayer(p: SpotifyPlayer | null, now = performance.now()): Partial<Snapshot> {
  if (!p?.item) return { track: null, playing: false, position: 0, at: now, can: NO_CAPABILITIES };
  const no = p.disallows ?? {};
  const open = !p.device?.restricted;
  return {
    track: toSpotifyTrack(p.item),
    playing: p.isPlaying,
    position: (p.progressMs ?? 0) / 1000,
    at: now,
    shuffle: p.shuffle,
    repeat: REPEAT[p.repeat] ?? 'off',
    ...(p.device?.volume == null ? {} : { volume: p.device.volume / 100 }),
    can: {
      seek: open && !no.seeking,
      volume: open && p.device?.supportsVolume !== false && p.device?.volume != null,
      shuffle: open && !no.toggling_shuffle,
      repeat: open && !no.toggling_repeat_context,
      next: open && !no.skipping_next,
      previous: open && !no.skipping_prev,
    },
  };
}

/**
 * Abstand bis zur nächsten Abfrage in ms. Selten genug für die API-Grenzen, aber
 * rechtzeitig zum Titelende; im Hintergrund und in Pause deutlich seltener.
 */
export function pollDelay(s: { playing: boolean; remaining: number; hidden: boolean }): number {
  if (s.hidden) return 30_000;
  if (!s.playing) return 10_000;
  return Math.min(5_000, Math.max(1_000, s.remaining * 1000 + 700));
}

export class SpotifySource implements PlaybackSource {
  readonly kind = 'spotify' as const;
  private notify: (s: Partial<Snapshot>) => void = () => {};
  private timer: ReturnType<typeof setTimeout> | undefined;
  private live = false;
  private last: SpotifyPlayer | null = null;
  private volumeTimer: ReturnType<typeof setTimeout> | undefined;
  private wake = () => !document.hidden && this.schedule(200);

  constructor(
    private notice: (n: Notice) => void,
    private onDisconnected: () => void,
  ) {}

  start(notify: (s: Partial<Snapshot>) => void): void {
    this.notify = notify;
    this.live = true;
    document.addEventListener('visibilitychange', this.wake);
    void this.poll();
  }

  stop(): void {
    this.live = false;
    clearTimeout(this.timer);
    clearTimeout(this.volumeTimer);
    document.removeEventListener('visibilitychange', this.wake);
  }

  toggle = () => this.command({ type: this.last?.isPlaying ? 'pause' : 'play' }, () => (this.last ? { ...this.last, isPlaying: !this.last.isPlaying } : null));
  next = () => this.command({ type: 'next' });
  previous = () => this.command({ type: 'previous' });
  seek = (s: number) => this.command({ type: 'seek', ms: Math.round(s * 1000) }, () => this.last && { ...this.last, progressMs: s * 1000 });
  shuffle = (on: boolean) => this.command({ type: 'shuffle', on }, () => this.last && { ...this.last, shuffle: on });
  repeat(mode: RepeatMode): Promise<void> {
    const m = mode === 'one' ? 'track' : mode === 'all' ? 'context' : 'off';
    return this.command({ type: 'repeat', mode: m }, () => this.last && { ...this.last, repeat: m });
  }
  transfer = (deviceId: string) => this.command({ type: 'transfer', deviceId });

  volume(v: number): void {
    // Schieberegler: nur den letzten Wert senden
    this.notify({ volume: v });
    clearTimeout(this.volumeTimer);
    this.volumeTimer = setTimeout(() => void this.command({ type: 'volume', percent: Math.round(v * 100) }), 300);
  }

  private async command(c: SpotifyCommand, optimistic?: () => SpotifyPlayer | null): Promise<void> {
    try {
      await api.spotify.command(c);
      const guess = optimistic?.();
      if (guess && this.live) {
        this.last = guess;
        this.notify(fromPlayer(guess));
      }
      this.notice({ kind: 'idle' });
      this.schedule(600);
    } catch (e) {
      this.fail(e);
    }
  }

  private schedule(ms: number): void {
    clearTimeout(this.timer);
    if (this.live) this.timer = setTimeout(() => void this.poll(), ms);
  }

  private async poll(): Promise<void> {
    try {
      const p = await api.spotify.player();
      if (!this.live) return;
      this.last = p;
      this.notify(fromPlayer(p));
      this.notice({ kind: 'idle' });
      const remaining = p?.item ? (p.item.durationMs - (p.progressMs ?? 0)) / 1000 : 0;
      this.schedule(pollDelay({ playing: !!p?.isPlaying, remaining, hidden: document.hidden }));
    } catch (e) {
      this.fail(e);
    }
  }

  private fail(e: unknown): void {
    if (!this.live) return;
    const err = toError(e);
    this.notice({ kind: 'error', code: err.code });
    if (err.code === 'reauth' || err.code === 'disconnected') {
      this.last = null;
      this.notify(fromPlayer(null));
      this.onDisconnected();
      return; // keine weiteren Abfragen ohne Anmeldung
    }
    const wait = err.code === 'rate_limited' || err.code === 'quota' ? Number(err.message) || 60 : 15;
    this.schedule(wait * 1000);
  }
}
