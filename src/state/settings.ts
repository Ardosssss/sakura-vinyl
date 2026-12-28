import { create } from 'zustand';
import { api, native, type WindowMode } from '../platform/native';

export const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const;
export const TIMES = ['auto', 'morning', 'noon', 'sunset', 'night'] as const;
export const WEATHERS = ['sunny', 'cloudy', 'lightRain', 'heavyRain', 'fog', 'snow'] as const;
export const QUALITIES = ['auto', 'eco', 'balanced', 'high', 'ultra'] as const;
export const SOURCES = ['demo', 'local', 'spotify'] as const;
export const DECOR_EVERY = ['off', '10', '20', '40'] as const;

export type Season = (typeof SEASONS)[number];
export type TimeChoice = (typeof TIMES)[number];
export type TimeOfDay = Exclude<TimeChoice, 'auto'>;
export type Weather = (typeof WEATHERS)[number];
export type QualityChoice = (typeof QUALITIES)[number];
export type Quality = Exclude<QualityChoice, 'auto'>;
export type Source = (typeof SOURCES)[number];
export type Language = 'de' | 'en';

export interface Settings {
  version: 1;
  language: Language;
  source: Source;
  season: Season;
  time: TimeChoice;
  weather: Weather;
  /** Einzelne Naturanimationen und Wettereffekte. */
  effects: {
    petals: boolean;
    rainOnGlass: boolean;
    precipitation: boolean;
    fog: boolean;
    clouds: boolean;
    birds: boolean;
    fireflies: boolean;
    dust: boolean;
    wind: boolean;
  };
  lamp: 'auto' | 'on' | 'off';
  quality: QualityChoice;
  /** Plattenwechsel: volle Animation (5,4 s), schnell (1,8 s) oder aus. */
  changer: 'normal' | 'fast' | 'off';
  /** Wann gewechselt wird: bei jedem Titel oder nur bei neuem Album. */
  changeOn: 'track' | 'album';
  /** Dekoratives Drehen im Spotify-Modus, unabhängig von der Wiedergabe. */
  spotifySpin: boolean;
  /** Dekorativer Plattenwechsel im Spotify-Modus nach der Uhr, in Minuten. 20 entspricht etwa einer Plattenseite. */
  spotifyChange: (typeof DECOR_EVERY)[number];
  /** Windows-Mediensteuerung lokaler Player im lokalen Modus verwenden. */
  systemMedia: boolean;
  volume: number;
  folders: string[];
  windowMode: WindowMode;
  monitor: string | null;
  autostart: boolean;
  closeToTray: boolean;
  startHidden: boolean;
  batterySaver: boolean;
  /** Der Hinweis zur Bedienung wurde bestätigt. */
  hintSeen: boolean;
}

export const DEFAULTS: Settings = {
  version: 1,
  language: 'de',
  source: 'demo',
  season: 'spring',
  time: 'auto',
  weather: 'sunny',
  effects: { petals: true, rainOnGlass: true, precipitation: true, fog: true, clouds: true, birds: true, fireflies: true, dust: true, wind: true },
  lamp: 'auto',
  quality: 'auto',
  changer: 'normal',
  changeOn: 'track',
  spotifySpin: true,
  spotifyChange: '20',
  systemMedia: false,
  volume: 0.6,
  folders: [],
  windowMode: 'window',
  monitor: null,
  autostart: false,
  closeToTray: true,
  startHidden: false,
  batterySaver: true,
  hintSeen: false,
};

const OPTIONS: Partial<Record<keyof Settings, readonly string[]>> = {
  language: ['de', 'en'],
  source: SOURCES,
  season: SEASONS,
  time: TIMES,
  weather: WEATHERS,
  quality: QUALITIES,
  lamp: ['auto', 'on', 'off'],
  changer: ['normal', 'fast', 'off'],
  changeOn: ['track', 'album'],
  spotifyChange: DECOR_EVERY,
  windowMode: ['window', 'fullscreen', 'wallpaper'],
};

/** Übernimmt nur bekannte Felder mit gültigen Werten; alles andere fällt auf Standard zurück. */
export function sanitize(raw: unknown): Settings {
  const out = structuredClone(DEFAULTS);
  if (!raw || typeof raw !== 'object') return out;
  const src = raw as Record<string, unknown>;
  for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    const v = src[key];
    const d = DEFAULTS[key];
    if (v === undefined || key === 'version') continue;
    const allowed = OPTIONS[key];
    if (allowed) {
      if (typeof v === 'string' && allowed.includes(v)) Object.assign(out, { [key]: v });
    } else if (key === 'folders') {
      if (Array.isArray(v)) out.folders = [...new Set(v.filter((f): f is string => typeof f === 'string'))];
    } else if (key === 'effects') {
      for (const e of Object.keys(DEFAULTS.effects) as (keyof Settings['effects'])[]) {
        const on = (v as Record<string, unknown> | null)?.[e];
        if (typeof on === 'boolean') out.effects[e] = on;
      }
    } else if (key === 'monitor') {
      if (v === null || typeof v === 'string') out.monitor = v;
    } else if (key === 'volume') {
      if (typeof v === 'number' && Number.isFinite(v)) out.volume = Math.min(1, Math.max(0, v));
    } else if (typeof v === typeof d) {
      Object.assign(out, { [key]: v });
    }
  }
  return out;
}

const STORAGE = 'sakura-vinyl.settings';

interface Store extends Settings {
  loaded: boolean;
  set: (patch: Partial<Settings>) => void;
  effect: (key: keyof Settings['effects'], on: boolean) => void;
}

export const useSettings = create<Store>()((set) => ({
  ...DEFAULTS,
  loaded: false,
  set: (patch) => set(patch),
  effect: (key, on) => set((s) => ({ effects: { ...s.effects, [key]: on } })),
}));

export const snapshot = (): Settings => sanitize(useSettings.getState());

/** Lädt die Einstellungen und speichert jede spätere Änderung gebündelt nach 400 ms. */
export async function initSettings(): Promise<void> {
  let raw: unknown = null;
  try {
    raw = native ? await api.loadSettings() : JSON.parse(localStorage.getItem(STORAGE) ?? 'null');
  } catch (e) {
    console.warn('Einstellungen konnten nicht gelesen werden', e);
  }
  const s = sanitize(raw);
  if (!raw && !navigator.language.toLowerCase().startsWith('de')) s.language = 'en';
  useSettings.setState({ ...s, loaded: true });

  let last = JSON.stringify(s);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    clearTimeout(timer);
    const next = snapshot();
    const text = JSON.stringify(next);
    if (text === last) return;
    last = text;
    if (native) api.saveSettings(next).catch((e: unknown) => console.warn('Einstellungen nicht gespeichert', e));
    else localStorage.setItem(STORAGE, text);
  };
  useSettings.subscribe(() => {
    clearTimeout(timer);
    timer = setTimeout(flush, 400);
  });
  addEventListener('beforeunload', flush);
  document.addEventListener('visibilitychange', () => document.hidden && flush());
}
