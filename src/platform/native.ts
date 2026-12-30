/**
 * Typisierte Brücke zum Rust-Teil. Im Browser (npm run dev ohne Tauri) stehen die nativen
 * Funktionen nicht zur Verfügung; die Szene und der Demo-Modus laufen dort trotzdem.
 */
import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export const native = isTauri();
/** Läuft die App unter Linux (WebKitGTK)? Im Browser ohne Tauri immer false. */
export const linux = native && isLinux(globalThis.navigator?.userAgent ?? '');
export function isLinux(userAgent: string): boolean {
  return /Linux/.test(userAgent) && !/Android/.test(userAgent);
}

export interface NativeError {
  code: string;
  message: string;
}
export function toError(e: unknown): NativeError {
  if (e && typeof e === 'object' && 'code' in e) return e as NativeError;
  return { code: 'unknown', message: e instanceof Error ? e.message : String(e) };
}

export interface MonitorInfo {
  id: string;
  width: number;
  height: number;
  x: number;
  y: number;
  scale: number;
  primary: boolean;
}
export interface Hardware {
  gpus: { name: string; dedicatedMb: number }[];
  cpuThreads: number;
  memoryMb: number;
}
export interface Power {
  onBattery: boolean;
  batterySaver: boolean;
  percent: number | null;
}
export interface LibraryTrack {
  id: string;
  path: string;
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  trackNo: number;
  discNo: number;
  year: number;
  duration: number;
  cover: string | null;
}
export interface MediaState {
  app: string;
  title: string;
  artist: string;
  album: string;
  playing: boolean;
  position: number;
  duration: number;
  cover: string | null;
}
export interface SpotifyItem {
  id: string | null;
  uri: string;
  title: string;
  url: string | null;
  durationMs: number;
  kind: string;
  artists: { name: string; url: string | null }[];
  album: string | null;
  albumUrl: string | null;
  image: string | null;
}
export interface SpotifyDevice {
  id: string | null;
  name: string;
  type: string;
  active: boolean;
  restricted: boolean;
  volume: number | null;
  supportsVolume: boolean | null;
}
export interface SpotifyPlayer {
  isPlaying: boolean;
  progressMs: number | null;
  shuffle: boolean;
  repeat: 'off' | 'track' | 'context';
  device: SpotifyDevice | null;
  disallows: Record<string, boolean> | null;
  item: SpotifyItem | null;
}
export interface SpotifyStatus {
  connected: boolean;
  clientId: string | null;
  expiresAt: number | null;
  redirectUri: string;
}
export type SpotifyCommand =
  | { type: 'play' | 'pause' | 'next' | 'previous' }
  | { type: 'seek'; ms: number }
  | { type: 'volume'; percent: number }
  | { type: 'shuffle'; on: boolean }
  | { type: 'repeat'; mode: 'off' | 'track' | 'context' }
  | { type: 'transfer'; deviceId: string };

export type WindowMode = 'window' | 'fullscreen' | 'wallpaper';

export const api = {
  loadSettings: () => invoke<unknown>('settings_load'),
  saveSettings: (value: unknown) => invoke<void>('settings_save', { value }),
  monitors: () => invoke<MonitorInfo[]>('window_monitors'),
  applyWindow: (mode: WindowMode, monitor: string | null) => invoke<void>('window_apply', { mode, monitor }),
  ready: (hidden: boolean) => invoke<void>('window_ready', { hidden }),
  behavior: (closeToTray: boolean) => invoke<void>('window_behavior', { closeToTray }),
  quit: () => invoke<void>('app_quit'),
  trayLanguage: (language: string) => invoke<void>('tray_language', { language }),
  hardware: () => invoke<Hardware>('system_hardware'),
  power: () => invoke<Power>('system_power'),
  scan: (folders: string[]) => invoke<LibraryTrack[]>('library_scan', { folders }),
  mediaState: () => invoke<MediaState | null>('media_state'),
  mediaCommand: (action: 'toggle' | 'next' | 'previous') => invoke<boolean>('media_command', { action }),
  spotify: {
    status: () => invoke<SpotifyStatus>('spotify_status'),
    connect: (clientId: string) => invoke<void>('spotify_connect', { clientId }),
    cancel: () => invoke<void>('spotify_cancel'),
    disconnect: () => invoke<void>('spotify_disconnect'),
    player: () => invoke<SpotifyPlayer | null>('spotify_player'),
    queue: () => invoke<SpotifyItem[]>('spotify_queue'),
    devices: () => invoke<SpotifyDevice[]>('spotify_devices'),
    command: (command: SpotifyCommand) => invoke<void>('spotify_command', { command }),
  },
};

export const fileUrl = (path: string) => (native ? convertFileSrc(path) : path);

export function onNative<T>(event: string, handler: (payload: T) => void): () => void {
  if (!native) return () => {};
  const off = listen<T>(event, (e) => handler(e.payload));
  return () => void off.then((f) => f());
}

export async function openExternal(url: string): Promise<void> {
  // Nur Spotify-Adressen, passend zur Freigabe in src-tauri/capabilities/main.json
  if (!/^https:\/\/(open|developer)\.spotify\.com\//.test(url)) return;
  if (native) await (await import('@tauri-apps/plugin-opener')).openUrl(url);
  else window.open(url, '_blank', 'noopener');
}

export async function pickFolder(): Promise<string | null> {
  if (!native) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ directory: true, multiple: false });
  return typeof r === 'string' ? r : null;
}

export async function setAutostart(on: boolean): Promise<void> {
  if (!native) return;
  const a = await import('@tauri-apps/plugin-autostart');
  if ((await a.isEnabled()) !== on) await (on ? a.enable() : a.disable());
}
