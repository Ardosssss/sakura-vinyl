import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, type LibraryTrack, type SpotifyPlayer } from '../src/platform/native';
import { LocalSource, mimeType, sortLibrary, toTrack } from '../src/playback/local';
import { Queue } from '../src/playback/queue';
import { fromPlayer, pollDelay, toSpotifyTrack } from '../src/playback/spotify';
import { render, toWav, YO, type Piece } from '../src/playback/synth';
import type { Snapshot } from '../src/playback/types';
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

describe('Eigene Musik über blob:-Adressen (Linux)', () => {
  class FakeAudio extends EventTarget {
    src = '';
    paused = true;
    currentTime = 0;
    duration = Number.NaN;
    readyState = 4;
    volume = 1;
    preload = '';
    played: string[] = [];
    play() {
      this.paused = false;
      this.played.push(this.src);
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
    load() {}
    removeAttribute() {
      this.src = '';
    }
  }

  /** Drei Titel; jede Anfrage wartet, bis der Test sie beantwortet. */
  async function setup(viaBlob = true) {
    const audio = new FakeAudio();
    // «new Audio()» liefert dieses eine Element
    vi.stubGlobal('Audio', function () {
      return audio;
    });
    const requests: { url: string; answer: (status?: number) => void }[] = [];
    vi.stubGlobal('fetch', (url: string) => new Promise<Response>((done) => requests.push({ url, answer: (status = 200) => done(new Response('x', { status })) })));
    const made: Blob[] = [];
    const revoked: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => `blob:${made.push(b as Blob)}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => void revoked.push(u));
    vi.spyOn(api, 'scan').mockResolvedValue(['a.mp3', 'b.flac', 'c.m4a'].map((path, i) => ({ id: String(i + 1), path, title: path, artist: '', albumArtist: '', album: '', trackNo: i, discNo: 0, year: 0, duration: 1, cover: null })));
    const source = new LocalSource(['/musik'], () => {}, () => {}, viaBlob);
    let state: Partial<Snapshot> = {};
    source.start((s) => (state = { ...state, ...s }));
    await settle();
    return { source, audio, requests, made, revoked, state: () => state };
  }
  const settle = () => new Promise((done) => setTimeout(done, 10));

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('setzt den Medientyp nach der Endung', async () => {
    expect([mimeType('/a/B.MP3'), mimeType('x.opus'), mimeType('x.m4a'), mimeType('x')]).toEqual(['audio/mpeg', 'audio/ogg', 'audio/mp4', '']);
    const { source, audio, requests, made } = await setup();
    void source.play('2');
    requests[0]!.answer();
    await settle();
    expect(made[0]!.type).toBe('audio/flac');
    expect(audio.src).toBe('blob:1');
  });

  it('gibt alte Adressen frei', async () => {
    const { source, requests, revoked } = await setup();
    for (const id of ['1', '2', '3']) {
      void source.play(id);
      requests.at(-1)!.answer();
      await settle();
    }
    expect(revoked).toEqual(['blob:1', 'blob:2']);
    source.stop();
    expect(revoked).toEqual(['blob:1', 'blob:2', 'blob:3']);
  });

  it('beim schnellen Umschalten gewinnt der letzte Titel', async () => {
    const { source, audio, requests, made } = await setup();
    void source.play('1');
    void source.play('2');
    requests[1]!.answer();
    requests[0]!.answer();
    await settle();
    expect(made).toHaveLength(1);
    expect(audio.played).toEqual(['blob:1']);
    expect(audio.src).toBe('blob:1');
  });

  it('Pause und Weiter während des Ladens spielen nicht den vorigen Titel', async () => {
    const { source, audio, requests, state } = await setup();
    void source.play('1');
    requests[0]!.answer();
    await settle();
    void source.play('2');
    await source.toggle();
    await source.toggle();
    expect(audio.played).toEqual(['blob:1']);
    expect(state()).toMatchObject({ playing: true, loading: true, position: 0 });
    requests[1]!.answer();
    await settle();
    expect(audio.played).toEqual(['blob:1', 'blob:2']);
  });

  it('überspringt eine unlesbare Datei', async () => {
    const { source, audio, requests } = await setup();
    void source.play('1');
    requests[0]!.answer(404);
    await settle();
    expect(requests.map((r) => r.url)).toEqual(['a.mp3', 'b.flac']);
    requests[1]!.answer();
    await settle();
    expect(audio.played).toEqual(['blob:1']);
  });

  it('spielt unter Windows direkt von der Datei', async () => {
    const { source, audio, requests } = await setup(false);
    await source.play('1');
    await settle();
    expect(audio.src).toBe('a.mp3');
    expect(requests).toHaveLength(0);
  });
});
