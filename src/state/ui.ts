import { create } from 'zustand';
import type { Quality } from './settings';

export type Panel = 'environment' | 'settings' | 'music' | 'album';

interface UiStore {
  panel: Panel | null;
  /** Steuerleiste sichtbar; endet nach drei Sekunden ohne Eingabe. */
  awake: boolean;
  /** Vorübergehende Meldung (Fehlercode). */
  error: string | null;
  /** Automatisch ermittelte Stufe und Obergrenze im Akkubetrieb. */
  detected: Quality;
  cap: Quality | null;
  visible: boolean;
  /** Browser-Vollbild, nur ausserhalb der Windows-App von Bedeutung. */
  domFullscreen: boolean;
}

export const useUi = create<UiStore>()(() => ({
  panel: null,
  awake: false,
  error: null,
  detected: 'balanced',
  cap: null,
  visible: true,
  domFullscreen: false,
}));

const ORDER: Quality[] = ['eco', 'balanced', 'high', 'ultra'];
export function effectiveQuality(choice: Quality | 'auto', detected: Quality, cap: Quality | null): Quality {
  const q = choice === 'auto' ? detected : choice;
  return cap && ORDER.indexOf(cap) < ORDER.indexOf(q) ? cap : q;
}

export const togglePanel = (p: Panel) => useUi.setState((s) => ({ panel: s.panel === p ? null : p, awake: true }));
export const closePanel = () => useUi.setState({ panel: null });

let errorTimer: ReturnType<typeof setTimeout> | undefined;
export function showError(code: string): void {
  clearTimeout(errorTimer);
  useUi.setState({ error: code });
  errorTimer = setTimeout(() => useUi.setState({ error: null }), 7000);
}
