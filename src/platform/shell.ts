/** Verbindet Einstellungen und Oberfläche mit Fenster, Infobereich, Autostart und Energiezustand. */
import { player } from '../state/player';
import { useSettings, type Quality, type Settings } from '../state/settings';
import { showError, useUi } from '../state/ui';
import { api, linux, native, onNative, setAutostart, toError, type Power } from './native';

/** Obergrenze der Grafikstufe im Akkubetrieb. */
export function powerCap(p: Power | null, enabled: boolean): Quality | null {
  if (!enabled || !p?.onBattery) return null;
  return p.batterySaver || (p.percent !== null && p.percent <= 25) ? 'eco' : 'balanced';
}

export function setFullscreen(on: boolean): void {
  if (native) useSettings.getState().set({ windowMode: on ? 'fullscreen' : 'window' });
  else if (on) void document.documentElement.requestFullscreen().catch(() => {});
  else if (document.fullscreenElement) void document.exitFullscreen();
}

export const isFullscreen = (mode: Settings['windowMode'], dom: boolean) => (native ? mode === 'fullscreen' : dom);

let applying: Promise<void> = Promise.resolve();
function applyWindow(s: Settings): Promise<void> {
  // Nacheinander ausführen, damit schnelle Umschaltungen sich nicht überholen
  applying = applying
    .then(() => api.applyWindow(s.windowMode, s.monitor))
    .catch((e: unknown) => {
      showError(toError(e).code);
      if (s.windowMode === 'wallpaper') useSettings.getState().set({ windowMode: 'window' });
    });
  return applying;
}

async function watchPower(): Promise<void> {
  const p = await api.power().catch(() => null);
  const cap = powerCap(p, useSettings.getState().batterySaver);
  if (cap !== useUi.getState().cap) useUi.setState({ cap });
}

export async function initShell(): Promise<void> {
  const settings = useSettings.getState();
  document.documentElement.lang = settings.language;
  useSettings.subscribe((s, p) => {
    if (s.language !== p.language) document.documentElement.lang = s.language;
  });
  document.addEventListener('fullscreenchange', () => useUi.setState({ domFullscreen: !!document.fullscreenElement }));
  if (!native) return;

  void api.behavior(settings.closeToTray);
  void api.trayLanguage(settings.language);
  void setAutostart(settings.autostart).catch(() => {});
  void watchPower();
  setInterval(() => void watchPower(), 45_000);
  if (settings.windowMode !== 'window') await applyWindow(settings);

  useSettings.subscribe((s, p) => {
    if (s.windowMode !== p.windowMode || s.monitor !== p.monitor) void applyWindow(s);
    if (s.closeToTray !== p.closeToTray) void api.behavior(s.closeToTray);
    if (s.language !== p.language) void api.trayLanguage(s.language);
    if (s.autostart !== p.autostart) void setAutostart(s.autostart).catch(() => showError('unknown'));
    if (s.batterySaver !== p.batterySaver) void watchPower();
  });

  onNative<boolean>('window-visible', (visible) => useUi.setState({ visible }));
  onNative<string>('tray', (id) => {
    const s = useSettings.getState();
    if (id === 'toggle') player.toggle();
    else if (id === 'next') player.next();
    else if (id === 'previous') player.previous();
    else if (id === 'show') {
      if (s.windowMode === 'wallpaper') s.set({ windowMode: 'window' });
    } else if (id === 'wallpaper') s.set({ windowMode: s.windowMode === 'wallpaper' ? 'window' : 'wallpaper' });
    else if (id === 'settings') {
      // Hinter den Desktop-Symbolen lässt sich nichts bedienen
      if (s.windowMode === 'wallpaper') s.set({ windowMode: 'window' });
      useUi.setState({ panel: 'settings', awake: true });
    }
  });

  // WebKitGTK zeichnet nichts, solange das Fenster verborgen ist: Das erste Bild käme nie
  if (linux) revealWindow();
}

let revealed = false;
/** Zeigt das Fenster nach dem ersten fertigen Bild, unter Linux schon vorher (siehe initShell). */
export function revealWindow(): void {
  if (revealed) return;
  revealed = true;
  if (native) void applying.then(() => api.ready(useSettings.getState().startHidden));
}
