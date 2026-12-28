import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackInfo } from '../src/playback/types';

vi.mock('../src/covers/demo', () => ({ neutralCover: () => 'neutral', demoCover: () => 'demo' }));

const { decorativeChange, director, linkChanger } = await import('../src/changer/link');
const { usePlayer } = await import('../src/state/player');
const { DEFAULTS, sanitize, useSettings } = await import('../src/state/settings');
const { useUi } = await import('../src/state/ui');

const MIN = 60_000;
const song = (id: string): TrackInfo => ({ id, title: id, artist: 'A', album: 'L', albumId: `album:${id}`, cover: `https://i.scdn.co/image/${id}`, duration: 200 });
let stop = () => {};
let request: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers();
  useSettings.setState({ ...DEFAULTS });
  useUi.setState({ visible: true });
  usePlayer.setState({ source: 'spotify', track: song('1'), playing: true, position: 0, at: 0 });
  request = vi.spyOn(director, 'request').mockImplementation(() => {});
  stop = linkChanger();
});
afterEach(() => {
  stop();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Plattenwechsel im Spotify-Modus', () => {
  it('Titelwechsel, Pause und Spulen lösen nichts aus', () => {
    for (let i = 2; i < 30; i++) usePlayer.setState({ track: song(String(i)), playing: i % 3 > 0, position: i * 7 });
    expect(request).not.toHaveBeenCalled();
  });

  it('wechselt nach der Uhr, unbeeinflusst von Titeln, mit neutraler Hülle', () => {
    vi.advanceTimersByTime(12 * MIN);
    usePlayer.setState({ track: song('2'), playing: false });
    vi.advanceTimersByTime(8 * MIN - 1);
    expect(request).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]![0]).toMatchObject({ title: '', artist: '', cover: 'neutral' });
    vi.advanceTimersByTime(20 * MIN);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('der Knopf wechselt sofort und lässt die neue Platte die volle Zeit liegen', () => {
    vi.advanceTimersByTime(19 * MIN);
    decorativeChange();
    expect(request).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(19 * MIN);
    expect(request).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(MIN);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('ruht bei «Aus», ohne Animation, bei verborgenem Fenster und in anderen Betriebsarten', () => {
    useSettings.getState().set({ spotifyChange: 'off' });
    vi.advanceTimersByTime(90 * MIN);
    useSettings.getState().set({ spotifyChange: '10', changer: 'off' });
    vi.advanceTimersByTime(90 * MIN);
    useSettings.getState().set({ changer: 'normal' });
    useUi.setState({ visible: false });
    vi.advanceTimersByTime(90 * MIN);
    useUi.setState({ visible: true });
    usePlayer.setState({ source: 'demo', track: null });
    vi.advanceTimersByTime(90 * MIN);
    expect(request).not.toHaveBeenCalled();
  });

  it('unbekannte Werte fallen auf den Standard zurück', () => {
    expect(sanitize({ spotifyChange: '40' }).spotifyChange).toBe('40');
    expect(sanitize({ spotifyChange: '7' }).spotifyChange).toBe('20');
  });
});