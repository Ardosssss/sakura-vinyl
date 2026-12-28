import { describe, expect, it } from 'vitest';
import { PHASES, initial, target, transition, type Disc, type Effect, type Event, type State } from '../src/changer/machine';

const d = (key: string): Disc => ({ key, title: key, artist: '', cover: null });
const req = (key: string): Event => ({ type: 'request', disc: d(key) });

function play(events: Event[], start: State = initial) {
  let state = start;
  const effects: Effect[] = [];
  for (const e of events) {
    const s = transition(state, e);
    state = s.state;
    effects.push(...s.effects);
  }
  return { state, effects };
}
const resting = (key: string): State => ({ type: 'resting', disc: d(key) });
const kinds = (e: Effect[]) => e.map((x) => x.type);

describe('Zustandsmaschine', () => {
  it('legt auf den leeren Teller ohne Stopp-Phase auf', () => {
    const { state, effects } = play([req('A')]);
    expect(state).toMatchObject({ type: 'changing', phase: 'select', from: null });
    expect(effects).toEqual([{ type: 'start', from: null, to: d('A'), hurry: false }]);
  });

  it('ignoriert denselben Titel', () => {
    expect(play([req('A')], resting('A'))).toEqual({ state: resting('A'), effects: [] });
  });

  it('tauscht das Ziel aus, solange die neue Hülle noch im Stapel liegt', () => {
    const { state, effects } = play([req('B'), { type: 'phase', phase: 'remove' }, req('C'), req('D')], resting('A'));
    expect(kinds(effects)).toEqual(['start', 'retarget', 'retarget']);
    expect(state).toMatchObject({ type: 'changing', to: { key: 'D' }, pending: null });
  });

  it('wechselt nach dem Ziehen der Hülle genau einmal weiter – zum letzten Titel', () => {
    const { state, effects } = play([req('B'), { type: 'phase', phase: 'select' }, req('C'), req('D'), req('E'), { type: 'finished' }], resting('A'));
    expect(effects).toEqual([
      { type: 'start', from: d('A'), to: d('B'), hurry: false },
      { type: 'hurry' },
      { type: 'start', from: d('B'), to: d('E'), hurry: true },
    ]);
    expect(state).toMatchObject({ type: 'changing', phase: 'stop', to: { key: 'E' } });
  });

  it('verwirft den Folgewechsel, wenn zum laufenden Titel zurückgeschaltet wird', () => {
    const { state, effects } = play([req('B'), { type: 'phase', phase: 'place' }, req('C'), req('B'), { type: 'finished' }], resting('A'));
    expect(state).toEqual(resting('B'));
    expect(kinds(effects)).toEqual(['start', 'hurry', 'relax']);
  });

  it('kennt keine Rückwärtsphasen', () => {
    const { state } = play([req('B'), { type: 'phase', phase: 'place' }, { type: 'phase', phase: 'remove' }], resting('A'));
    expect(state).toMatchObject({ phase: 'place' });
  });

  it('setzt sofort zurück (z. B. beim Moduswechsel)', () => {
    const { state, effects } = play([req('B'), { type: 'reset', disc: d('Z') }], resting('A'));
    expect(state).toEqual(resting('Z'));
    expect(effects.at(-1)).toEqual({ type: 'snap', disc: d('Z') });
  });

  it('endet bei zufälligen Ereignisfolgen immer beim zuletzt gewünschten Titel', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let run = 0; run < 400; run++) {
      let state: State = rnd(2) ? initial : resting('A');
      let wanted = target(state)?.key ?? null;
      let started = 0;
      let finished = 0;
      const apply = (e: Event) => {
        const s = transition(state, e);
        state = s.state;
        started += s.effects.filter((x) => x.type === 'start').length;
      };
      for (let i = 0; i < 40; i++) {
        const k = rnd(3);
        if (k === 0) {
          wanted = 'ABCDEF'[rnd(6)]!;
          apply(req(wanted));
        } else if (k === 1) apply({ type: 'phase', phase: PHASES[rnd(4)]! });
        else if (state.type === 'changing') {
          finished++;
          apply({ type: 'finished' });
        }
        expect(target(state)?.key ?? null).toBe(wanted);
      }
      while (state.type === 'changing') {
        finished++;
        apply({ type: 'finished' });
      }
      expect(target(state)?.key ?? null).toBe(wanted);
      expect(started).toBe(finished);
    }
  });
});
