import { gsap } from 'gsap';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ON_DECK, ON_STAND } from '../src/changer/choreography';
import { Director, type ChangerMode } from '../src/changer/director';
import type { Disc } from '../src/changer/machine';

const disc = (key: string): Disc => ({ key, title: key, artist: '', cover: `cover:${key}` });

/** Reproduzierbarer Zufall. */
function random(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 48271) % 2147483647) / 2147483647;
}

let now = 0;
const advance = (dt: number) => gsap.updateRoot((now += dt));
let director: Director;

beforeEach(() => {
  // Zeit von Hand weiterdrehen statt auf die Uhr zu warten
  gsap.ticker.remove(gsap.updateRoot);
  now = Math.max(now, gsap.globalTimeline.time()) + 1;
  gsap.updateRoot(now);
  director = new Director();
});
afterEach(() => director.dispose());

function finish(): void {
  for (let i = 0; i < 2000 && director.changing; i++) advance(1 / 60);
  for (let i = 0; i < 240; i++) advance(1 / 60);
}

function expectAtRest(key: string): void {
  expect(director.changing).toBe(false);
  expect(director.state).toMatchObject({ type: 'resting', disc: { key } });
  expect(director.oldDisc?.key).toBe(key);
  expect(director.newDisc).toBeNull();
  expect(director.timeline).toBeNull();
  expect(director.rig.oldRecord).toMatchObject(ON_DECK);
  expect(director.rig.oldSleeve).toMatchObject(ON_STAND);
}

describe('Plattenwechsel mit Zeitleiste', () => {
  it('ein Wechsel dauert 4 bis 6 Sekunden, im Schnellmodus 1.5 bis 2', () => {
    const modes: { mode: ChangerMode; min: number; max: number }[] = [
      { mode: 'normal', min: 4, max: 6 },
      { mode: 'fast', min: 1.5, max: 2.02 },
    ];
    for (const { mode, min, max } of modes) {
      director.setMode(mode);
      director.snap(disc('a'));
      director.request(disc('b'));
      const t = now;
      while (director.changing) advance(1 / 120);
      expect(now - t).toBeGreaterThanOrEqual(min);
      expect(now - t).toBeLessThanOrEqual(max);
    }
  });

  it('endet auch dann richtig, wenn kurz vor Schluss weitergeschaltet wird', () => {
    for (let ms = 5600; ms > 0; ms -= 40) {
      director.snap(disc('a'));
      director.setPlaying(true);
      director.request(disc('b'));
      for (let t = 0; t < ms; t += 20) advance(0.02);
      director.request(disc('c'));
      finish();
      expectAtRest('c');
    }
  });

  it('nach wildem Überspringen mit Rucklern liegt immer der letzte Titel auf', () => {
    const r = random(7);
    for (let round = 0; round < 150; round++) {
      director.setMode(r() < 0.3 ? 'fast' : 'normal');
      director.snap(disc('start'));
      let last = 'start';
      for (let i = 0; i < 12; i++) {
        director.setPlaying(r() < 0.7);
        director.request(disc((last = `t${Math.floor(r() * 6)}`)));
        for (let k = Math.floor(r() * 30); k > 0; k--) advance(r() < 0.03 ? r() * 3 : 0.005 + r() * 0.05);
      }
      finish();
      expectAtRest(last);
      expect(director.stack).toHaveLength(new Director().stack.length);
    }
  });

  it('spielt nach dem Wechsel: Teller dreht, Nadel liegt auf; pausiert: Arm oben, Teller steht', () => {
    director.snap(disc('a'));
    director.setPlaying(true);
    director.request(disc('b'));
    finish();
    expect(director.rig.speed).toBeCloseTo(1, 2);
    expect(director.rig.armLift).toBeCloseTo(0, 2);
    director.setPlaying(false);
    for (let i = 0; i < 300; i++) advance(1 / 60);
    expect(director.rig.speed).toBeCloseTo(0, 2);
    expect(director.rig.armLift).toBeCloseTo(1, 2);
  });

  it('ausgeschaltet: sofort und ohne Zeitleiste', () => {
    director.setMode('off');
    director.snap(disc('a'));
    director.request(disc('b'));
    expectAtRest('b');
  });
});
