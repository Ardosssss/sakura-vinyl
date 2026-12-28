/**
 * Einzige Verbindung zwischen Wiedergabe und Plattenwechsler. Die Wiedergabe weiss davon nichts,
 * und der Wechsler kann die Musik weder anhalten noch verzögern.
 */
import { neutralCover } from '../covers/demo';
import type { TrackInfo } from '../playback/types';
import { player, usePlayer } from '../state/player';
import { useSettings, type Settings } from '../state/settings';
import { useUi } from '../state/ui';
import { Director } from './director';
import type { Disc } from './machine';

export const director = new Director();

export function discFor(t: TrackInfo, on: Settings['changeOn']): Disc {
  return { key: on === 'album' ? t.albumId : t.id, title: t.title, artist: t.artist, cover: t.cover };
}

/** Im Spotify-Modus liegt immer dieselbe neutrale Platte auf; das Cover zeigt die Oberfläche unverändert an. */
export const SPOTIFY_DISC: Disc = { key: 'spotify', title: '', artist: '', cover: null };

/** Füllt den Stapel mit den Covern der nächsten Titel, soweit die Quelle eine Liste hat. */
function dressStack(tracks: TrackInfo[], current: string | null): void {
  const covers = [...new Set(tracks.map((t) => t.cover).filter((c): c is string => !!c && c !== current))];
  director.stack.forEach((s, i) => (s.cover = covers.length ? covers[i % covers.length]! : null));
}

let minutes = 0;
let clock: ReturnType<typeof setInterval> | undefined;

/**
 * Wechsel im Spotify-Modus nach der Uhr. Der Zeitgeber kennt weder Titel noch Wiedergabe und
 * wird von ihnen nie neu gestartet, damit nichts zur Musik synchron läuft (docs/SPOTIFY.md).
 */
function pace(every: number, restart = false): void {
  if (every === minutes && !restart) return;
  minutes = every;
  clearInterval(clock);
  clock = every ? setInterval(() => useUi.getState().visible && changeNeutral(), every * 60_000) : undefined;
}

function changeNeutral(): void {
  director.request({ ...SPOTIFY_DISC, key: `spotify:${performance.now()}`, cover: neutralCover() });
}

export function linkChanger(): () => void {
  let source = '';
  let track = '';
  let changeOn = useSettings.getState().changeOn;
  let dressed = 0;

  const sync = () => {
    const s = usePlayer.getState();
    const st = useSettings.getState();
    director.setMode(st.changer);

    if (s.source === 'spotify') {
      if (source !== 'spotify') {
        source = 'spotify';
        track = '';
        dressStack([], null);
        director.progress = () => 0.35;
        director.snap(SPOTIFY_DISC);
      }
      director.setPlaying(st.spotifySpin); // dekorativ, unabhängig von der Wiedergabe
      pace(st.changer === 'off' ? 0 : Number(st.spotifyChange) || 0);
      return;
    }
    pace(0);

    if (source !== s.source) {
      source = s.source;
      track = '';
      dressed = 0;
      director.progress = player.progress;
      director.snap(null);
    }
    if (s.tracks.length !== dressed && !director.changing) {
      dressed = s.tracks.length;
      dressStack(s.tracks, s.track?.cover ?? null);
    }
    if (s.track) {
      const disc = discFor(s.track, st.changeOn);
      if (changeOn !== st.changeOn) {
        changeOn = st.changeOn;
        track = disc.key;
        director.relabel(disc);
      } else if (track !== disc.key) {
        // Beim ersten Titel liegt die Platte bereits auf
        if (!track) director.snap(disc);
        else director.request(disc);
        track = disc.key;
      }
    } else if (track) {
      track = '';
      director.snap(null);
    }
    director.setPlaying(s.playing);
  };

  sync();
  let last = usePlayer.getState();
  const a = usePlayer.subscribe((s) => {
    const jump = s.track && last.track?.id === s.track.id && s.playing && last.playing ? Math.abs(s.position - (last.position + (s.at - last.at) / 1000)) : 0;
    const sameDisc = s.track && last.track && s.track.id !== last.track.id && s.track.albumId === last.track.albumId && changeOn === 'album';
    last = s;
    sync();
    // Spulen oder nächster Titel derselben Platte: nur die Nadel versetzen
    if (source !== 'spotify' && (jump > 4 || sameDisc)) director.recue();
  });
  const b = useSettings.subscribe(sync);
  return () => (a(), b(), pace(0));
}

/** Wechsel von Hand auslösen (Spotify-Modus: rein dekorativ, Demo: Vorführung). */
export function decorativeChange(): void {
  if (usePlayer.getState().source === 'spotify') {
    changeNeutral();
    pace(minutes, true); // Die eben aufgelegte Platte liegt wieder die volle Zeit
  } else player.next();
}
