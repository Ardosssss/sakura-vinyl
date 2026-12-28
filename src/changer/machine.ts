/**
 * Zustandsmaschine des Schallplattenwechslers. Reine Logik ohne Three.js, GSAP oder Zeitgeber.
 *
 * Grundregel: Es gewinnt immer der zuletzt gewählte Titel. Solange die neue Hülle noch nicht aus
 * dem Stapel gezogen ist, wird das Ziel des laufenden Wechsels einfach ausgetauscht. Danach läuft
 * der Wechsel beschleunigt zu Ende und genau ein weiterer Wechsel zum letzten Ziel folgt.
 * Zwischenziele werden übersprungen. Die Musik wartet nie auf diese Maschine.
 */
export interface Disc {
  /** Eindeutig je auszulösendem Wechsel (Titel oder Album, je nach Einstellung). */
  key: string;
  title: string;
  artist: string;
  cover: string | null;
}

export type Phase = 'stop' | 'remove' | 'select' | 'place';
export const PHASES: readonly Phase[] = ['stop', 'remove', 'select', 'place'];

export type State =
  | { type: 'empty' }
  | { type: 'resting'; disc: Disc }
  | { type: 'changing'; phase: Phase; from: Disc | null; to: Disc; pending: Disc | null };

export type Event =
  | { type: 'request'; disc: Disc }
  | { type: 'phase'; phase: Phase }
  | { type: 'finished' }
  | { type: 'reset'; disc: Disc | null };

export type Effect =
  | { type: 'start'; from: Disc | null; to: Disc; hurry: boolean }
  | { type: 'retarget'; to: Disc }
  | { type: 'hurry' }
  | { type: 'relax' }
  | { type: 'snap'; disc: Disc | null };

export interface Step {
  state: State;
  effects: Effect[];
}

export const initial: State = { type: 'empty' };

/** Ab hier ist die neue Hülle sichtbar unterwegs und darf nicht mehr ausgetauscht werden. */
const committed = (p: Phase) => p === 'select' || p === 'place';

export function transition(state: State, event: Event): Step {
  const stay: Step = { state, effects: [] };
  switch (event.type) {
    case 'reset':
      return {
        state: event.disc ? { type: 'resting', disc: event.disc } : { type: 'empty' },
        effects: [{ type: 'snap', disc: event.disc }],
      };

    case 'request': {
      const { disc } = event;
      if (state.type !== 'changing') {
        if (state.type === 'resting' && state.disc.key === disc.key) return stay;
        const from = state.type === 'resting' ? state.disc : null;
        return {
          state: { type: 'changing', phase: from ? 'stop' : 'select', from, to: disc, pending: null },
          effects: [{ type: 'start', from, to: disc, hurry: false }],
        };
      }
      if (!committed(state.phase)) {
        if (state.to.key === disc.key) return stay;
        return { state: { ...state, to: disc }, effects: [{ type: 'retarget', to: disc }] };
      }
      if (state.to.key === disc.key) {
        // Zurück zum Titel, der gerade aufgelegt wird: kein weiterer Wechsel nötig.
        return state.pending ? { state: { ...state, pending: null }, effects: [{ type: 'relax' }] } : stay;
      }
      if (state.pending?.key === disc.key) return stay;
      return { state: { ...state, pending: disc }, effects: state.pending ? [] : [{ type: 'hurry' }] };
    }

    case 'phase': {
      if (state.type !== 'changing') return stay;
      // Phasen laufen nur vorwärts; verspätete Meldungen werden ignoriert.
      if (PHASES.indexOf(event.phase) <= PHASES.indexOf(state.phase)) return stay;
      return { state: { ...state, phase: event.phase }, effects: [] };
    }

    case 'finished': {
      if (state.type !== 'changing') return stay;
      if (!state.pending) return { state: { type: 'resting', disc: state.to }, effects: [] };
      return {
        state: { type: 'changing', phase: 'stop', from: state.to, to: state.pending, pending: null },
        effects: [{ type: 'start', from: state.to, to: state.pending, hurry: true }],
      };
    }
  }
}

/** Platte, die sich der Benutzer zuletzt gewünscht hat. */
export function target(state: State): Disc | null {
  if (state.type === 'empty') return null;
  return state.type === 'resting' ? state.disc : (state.pending ?? state.to);
}
