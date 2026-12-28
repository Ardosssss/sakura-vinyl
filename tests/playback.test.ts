import { describe, expect, it } from 'vitest';
import type { LibraryTrack, SpotifyPlayer } from '../src/platform/native';
import { sortLibrary, toTrack } from '../src/playback/local';
import { Queue } from '../src/playback/queue';
import { fromPlayer, pollDelay, toSpotifyTrack } from '../src/playback/spotify';
import { render, toWav, YO, type Piece } from '../src/playback/synth';
import { filterTracks } from '../src/ui/Library';

const ids = ['a', 'b', 'c', 'd'];

describe('Warteschlange', () => {
  it('läuft der Reihe nach und beginnt von vorne', () => {
    const q = new Queue(ids);
    expect([q.current, q.next(), q.next(), q.next(), q.next()]).toEqual(['a', 'b', 'c', 'd', 'a']);
    expect(q.previous()).toBe('d');
  });
  it('ohne Wiederholung endet nur das automatische Weiterschalten', () => {
    const q = new Queue(ids);
    q.repeat = 'off';
    q.select('d');
    expect(q.next(true)).toBeNull();
    expect(q.current).toBe('d');
    expect(q.next()).toBe('a');
  });
  it('„Titel wiederholen“ gilt nicht, wenn man selbst weiterschaltet', () => {
    const q = new Queue(ids);
    q.repeat = 'one';
    expect(q.next(true)).toBe('a');
    expect(q.next()).toBe('b');
  });
  it('Zufallswiedergabe spielt jeden Titel einmal und wiederholt an der Rundengrenze nicht', () => {
    let s = 3;
    const q = new Queue(ids, () => (s = (s * 48271) % 2147483647) / 2147483647);
    q.setShuffle(true);
    expect(q.current).toBe('a');
    let last: string | null = 'a';
    let round = ['a'];
    for (let i = 0; i < 400; i++) {
      const n = q.next(true);
      expect(n).not.toBe(last);
      last = n;
      round.push(n!);
      if (round.length === ids.length) {
        expect([...round].sort()).toEqual(ids);
        round = [];
      }
    }
  });
  it('behält den laufenden Titel, wenn sich die Liste ändert', () => {
    const q = new Queue(ids);
    q.select('c');
    q.replace(['x', 'c', 'y']);
    expect(q.current).toBe('c');
    expect(q.next()).toBe('y');
    q.replace(['n', 'm']);
    expect(q.current).toBe('n');
    q.replace([]);
    expect(q.current).toBeNull();
    expect(q.next()).toBeNull();
    expect(q.previous()).toBeNull();
  });
});

describe('Lokale Bibliothek', () => {
  const t = (p: Partial<LibraryTrack>): LibraryTrack => ({ id: p.title ?? '', path: '', title: '', artist: '', albumArtist: '', album: '', trackNo: 0, discNo: 0, duration: 1, year: null, cover: null, ...p }) as LibraryTrack;
  it('sortiert nach Interpret, Album, CD und Titelnummer', () => {
    const list = [t({ title: '10', artist: 'B', album: 'X', trackNo: 10 }), t({ title: '2', artist: 'B', album: 'X', trackNo: 2 }), t({ title: 'cd2', artist: 'B', album: 'X', discNo: 2, trackNo: 1 }), t({ title: 'ä', artist: 'Ä' }), t({ title: 'gast', artist: 'Z', albumArtist: 'B', album: 'X', trackNo: 3 })];
    expect(sortLibrary(list).map((x) => x.title)).toEqual(['ä', '2', 'gast', '10', 'cd2']);
  });
  it('Titel ohne Album lösen jeweils einen eigenen Wechsel aus', () => {
    expect(toTrack(t({ id: '1', title: 'x' })).albumId).toBe('1');
    const a = toTrack(t({ id: '1', artist: 'A', album: 'L' }));
    const b = toTrack(t({ id: '2', artist: 'Gast', albumArtist: 'A', album: 'L' }));
    expect(a.albumId).toBe(b.albumId);
  });
  it('Suche ignoriert Akzente und Wortreihenfolge', () => {
    const list = [toTrack(t({ id: '1', title: 'Frühling', artist: 'Café' })), toTrack(t({ id: '2', title: 'Winter', artist: 'Haus' }))];
    expect(filterTracks(list, 'cafe fruh').map((x) => x.id)).toEqual(['1']);
    expect(filterTracks(list, '  ')).toHaveLength(2);
    expect(filterTracks(list, 'nichts')).toHaveLength(0);
  });
});

describe('Spotify', () => {
  const player = (p: Partial<SpotifyPlayer> = {}): SpotifyPlayer =>
    ({
      isPlaying: true,
      progressMs: 61_500,
      shuffle: true,
      repeat: 'track',
      disallows: { skipping_prev: true },
      device: { id: 'd', name: 'PC', type: 'Computer', active: true, restricted: false, volume: 40, supportsVolume: true },
      item: { uri: 'spotify:track:1', title: 'T', artists: [{ name: 'A' }, { name: 'B' }], album: 'L', albumUrl: 'https://open.spotify.com/album/1', url: 'https://open.spotify.com/track/1', image: 'https://i.scdn.co/image/1', durationMs: 200_000 },
      ...p,
    }) as SpotifyPlayer;
  it('übernimmt Angaben, Links und erlaubte Aktionen', () => {
    const s = fromPlayer(player(), 5);
    expect(s).toMatchObject({ playing: true, position: 61.5, at: 5, shuffle: true, repeat: 'one', volume: 0.4 });
    expect(s.track).toMatchObject({ artist: 'A, B', duration: 200, links: { track: 'https://open.spotify.com/track/1' } });
    expect(s.can).toMatchObject({ previous: false, next: true, volume: true, seek: true });
  });
  it('gesperrte Geräte und fehlende Wiedergabe lassen nichts zu', () => {
    const locked = fromPlayer(player({ device: { ...player().device!, restricted: true } }));
    expect(Object.values(locked.can!).some(Boolean)).toBe(false);
    expect(fromPlayer(null)).toMatchObject({ track: null, playing: false });
  });
  it('Titel ohne Album bekommt trotzdem eine Kennung', () => {
    expect(toSpotifyTrack({ ...player().item!, album: null, albumUrl: null } as never).albumId).toBe('spotify:track:1');
  });
  it('fragt selten ab, im Hintergrund noch seltener', () => {
    expect(pollDelay({ playing: true, remaining: 100, hidden: false })).toBe(5000);
    expect(pollDelay({ playing: true, remaining: 1.3, hidden: false })).toBe(2000);
    expect(pollDelay({ playing: true, remaining: 0, hidden: false })).toBe(1000);
    expect(pollDelay({ playing: false, remaining: 0, hidden: false })).toBe(10_000);
    expect(pollDelay({ playing: true, remaining: 0, hidden: true })).toBe(30_000);
  });
});

describe('Demomusik', () => {
  it('erzeugt gültige, nicht übersteuerte Audiodaten', async () => {
    const piece: Piece = { seconds: 20, scale: YO, root: 220, bpm: 66, soft: 0.5, seed: 3 };
    const wav = new DataView(toWav(render(piece, 8000), 8000));
    const text = (o: number) => String.fromCharCode(wav.getUint8(o), wav.getUint8(o + 1), wav.getUint8(o + 2), wav.getUint8(o + 3));
    expect([text(0), text(8), text(36)]).toEqual(['RIFF', 'WAVE', 'data']);
    expect(wav.getUint32(40, true)).toBe(wav.byteLength - 44);
    let peak = 0;
    for (let o = 44; o < wav.byteLength; o += 2) peak = Math.max(peak, Math.abs(wav.getInt16(o, true)));
    expect(peak).toBeGreaterThan(2000);
    expect(peak).toBeLessThan(32767);
  });
});
