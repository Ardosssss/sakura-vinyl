import { create } from 'zustand';
import { DemoSource } from '../playback/demo';
import { LocalSource, SystemMediaSource, type Notice } from '../playback/local';
import { SpotifySource } from '../playback/spotify';
import { EMPTY, positionNow, type PlaybackSource, type RepeatMode, type Snapshot, type TrackInfo } from '../playback/types';
import { api, native } from '../platform/native';
import { useSettings, type Settings } from './settings';

interface PlayerStore extends Snapshot {
  source: Settings['source'];
  tracks: TrackInfo[];
  notice: Notice;
  spotifyConnected: boolean;
}

export const usePlayer = create<PlayerStore>()(() => ({ ...EMPTY, source: 'demo', tracks: [], notice: { kind: 'idle' }, spotifyConnected: false }));

let source: PlaybackSource | null = null;
let sourceKey = '';

const notice = (n: Notice) => {
  const cur = usePlayer.getState().notice;
  if (cur.kind !== n.kind || cur.code !== n.code || cur.count !== n.count) usePlayer.setState({ notice: n });
};

function activate(s: Settings): void {
  const key = s.source === 'local' ? (s.systemMedia ? 'local:media' : 'local:files') : s.source;
  if (key === sourceKey) return;
  sourceKey = key;
  source?.stop();
  usePlayer.setState({ ...EMPTY, source: s.source, tracks: [], notice: { kind: 'idle' } });
  const next: PlaybackSource =
    key === 'demo'
      ? new DemoSource()
      : key === 'local:files'
        ? new LocalSource(s.folders, notice, () => usePlayer.setState({ tracks: next.list?.() ?? [] }))
        : key === 'local:media'
          ? new SystemMediaSource(notice)
          : new SpotifySource(notice, () => usePlayer.setState({ spotifyConnected: false }));
  source = next;
  // Meldungen einer bereits abgelösten Quelle werden verworfen
  const notify = (p: Partial<Snapshot>) => {
    if (source === next) usePlayer.setState(p);
  };
  if (s.source === 'spotify' && !usePlayer.getState().spotifyConnected) return; // wartet auf die Anmeldung
  void next.start(notify);
  void next.volume(s.source === 'spotify' ? usePlayer.getState().volume : s.volume);
  usePlayer.setState({ tracks: next.list?.() ?? [] });
}

export const player = {
  toggle: () => void source?.toggle(),
  next: () => void source?.next(),
  previous: () => void source?.previous(),
  seek: (s: number) => void source?.seek(s),
  shuffle: (on: boolean) => void source?.shuffle(on),
  repeat: (m: RepeatMode) => void source?.repeat(m),
  play: (id: string) => void source?.play?.(id),
  volume(v: number) {
    if (source?.kind !== 'spotify') useSettings.getState().set({ volume: v });
    void source?.volume(v);
  },
  transfer: (id: string) => void (source instanceof SpotifySource && source.transfer(id)),
  rescan() {
    if (source instanceof LocalSource) void source.scan(useSettings.getState().folders);
  },
  progress(): number {
    const s = usePlayer.getState();
    return s.track?.duration ? positionNow(s) / s.track.duration : 0;
  },
};

/** Nach An- oder Abmeldung bei Spotify. */
export function setSpotifyConnected(on: boolean): void {
  if (usePlayer.getState().spotifyConnected === on) return;
  usePlayer.setState({ spotifyConnected: on });
  if (useSettings.getState().source === 'spotify') {
    sourceKey = '';
    activate(useSettings.getState());
  }
}

export async function initPlayer(): Promise<void> {
  if (native) {
    const st = await api.spotify.status().catch(() => null);
    usePlayer.setState({ spotifyConnected: !!st?.connected });
  }
  activate(useSettings.getState());
  useSettings.subscribe((s, prev) => {
    activate(s);
    if (s.folders !== prev.folders && source instanceof LocalSource) void source.scan(s.folders);
  });
  mediaKeys();
}

/** Medientasten und Mediensteuerung des Systems für die eigene Wiedergabe (nicht für Spotify). */
function mediaKeys(): void {
  const ms = navigator.mediaSession;
  if (!ms) return;
  const own = () => source instanceof DemoSource || source instanceof LocalSource;
  ms.setActionHandler('play', () => own() && player.toggle());
  ms.setActionHandler('pause', () => own() && player.toggle());
  ms.setActionHandler('nexttrack', () => own() && player.next());
  ms.setActionHandler('previoustrack', () => own() && player.previous());
  let id: string | undefined;
  usePlayer.subscribe((s) => {
    if (s.track?.id === id) return;
    id = s.track?.id;
    ms.metadata = own() && s.track ? new MediaMetadata({ title: s.track.title, artist: s.track.artist, album: s.track.album }) : null;
  });
}
