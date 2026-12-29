import { describe, expect, it } from 'vitest';
import { isLinux } from '../src/platform/native';
import { powerCap } from '../src/platform/shell';
import { approach, autoWeights, dominant, environment, oneHot } from '../src/scene/environment';
import { opening } from '../src/scene/room/frame';
import { ARM, DECK, EYE, GROOVE, PLATE, SLEEVE, STACK, STAND, WINDOW_Z, armYawForProgress, frustum, glassHalf, stylusAt, tableLine, toScreen } from '../src/scene/layout';
import { PROFILES, Resolution, detect } from '../src/scene/quality';
import { DEFAULTS, SEASONS, TIMES, WEATHERS, sanitize, type TimeOfDay } from '../src/state/settings';
import { effectiveQuality } from '../src/state/ui';
import { DICTIONARIES, LINUX_TEXTS, clock, errorText, translator } from '../src/ui/i18n';

const RATIOS = { '4:3': 4 / 3, '3:2': 1.5, '16:10': 1.6, '16:9': 16 / 9, '21:9': 64 / 27, '32:9': 32 / 9 };

describe('Bildausschnitt', () => {
  it.each(Object.entries(RATIOS))('%s: Verhältnis stimmt, Landschaft reicht bis zum Rand, Hauptobjekte sind im Bild', (_, aspect) => {
    const f = frustum(aspect);
    expect((f.right - f.left) / (f.top - f.bottom)).toBeCloseTo(aspect, 3);
    expect(f.left).toBeCloseTo(-f.right, 6);
    expect(glassHalf(f)).toBeLessThanOrEqual(PLATE.x);
    expect(glassHalf(f) / f.right).toBeGreaterThan(0.87);
    // Tempelfirst (Tangens 0,345) bleibt unter dem Sturz sichtbar
    expect(f.top).toBeGreaterThan(0.365);
    const objects = [
      [STAND.x - SLEEVE.size / 2, 0.03, STAND.z],
      [STAND.x, 0.03 + SLEEVE.size, STAND.z],
      [DECK.x - DECK.width / 2, 0, DECK.z + DECK.depth / 2],
      [DECK.x + DECK.width / 2, 0, DECK.z + DECK.depth / 2],
      [STACK.x + SLEEVE.size / 2, 0, STACK.z + SLEEVE.size / 2],
    ] as const;
    for (const [x, y, z] of objects) {
      const p = toScreen(f, x, y, z);
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(1);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(1);
    }
  });
  it.each([9 / 16, 1, 1.125, 4 / 3, 16 / 9, 32 / 9])('Seitenverhältnis %f: hinter dem Glas liegt überall Landschaft', (aspect) => {
    const o = opening(frustum(aspect));
    const d = EYE.z - WINDOW_Z;
    expect((o.y1 - EYE.y) / d).toBeLessThan(PLATE.top);
    expect((o.y0 - EYE.y) / d).toBeGreaterThan(PLATE.bottom);
    expect(o.x1 / d).toBeLessThan(PLATE.x);
  });
  it('bei 16:9 bis 32:9 nimmt das Fenster rund zwei Drittel der Höhe ein', () => {
    for (const a of [RATIOS['16:9'], RATIOS['21:9'], RATIOS['32:9']]) {
      const table = tableLine(frustum(a));
      expect(table).toBeGreaterThan(0.29);
      expect(table).toBeLessThan(0.38);
    }
  });
});

describe('Tonarm', () => {
  it('Nadel wandert von der äusseren zur inneren Rille', () => {
    const radius = (p: number) => {
      const s = stylusAt(armYawForProgress(p));
      return Math.hypot(s.x - DECK.spindleX, s.z - DECK.spindleZ);
    };
    expect(radius(0)).toBeCloseTo(GROOVE.outer, 5);
    expect(radius(1)).toBeCloseTo(GROOVE.inner, 5);
    expect(radius(0.5)).toBeLessThan(radius(0.25));
    expect(ARM.y).toBeGreaterThan(DECK.platterTop);
  });
});

describe('Tageszeit und Wetter', () => {
  const at = (month: number, h: number) => dominant(autoWeights(new Date(2026, month, 21, h)));
  it('folgt der Uhr', () => {
    expect([at(5, 3), at(5, 7), at(5, 13), at(5, 21), at(5, 23)]).toEqual(['night', 'morning', 'noon', 'sunset', 'night']);
    expect([at(11, 7), at(11, 12), at(11, 16), at(11, 20)]).toEqual(['night', 'noon', 'sunset', 'night']);
  });
  it('Gewichte ergeben immer 1 und springen nie', () => {
    for (const month of [0, 3, 5, 8, 11]) {
      let prev = autoWeights(new Date(2026, month, 10, 0, 0));
      for (let m = 1; m < 1440; m++) {
        const w = autoWeights(new Date(2026, month, 10, 0, m));
        expect(w.morning + w.noon + w.sunset + w.night).toBeCloseTo(1, 6);
        for (const k of Object.keys(w) as TimeOfDay[]) expect(Math.abs(w[k] - prev[k])).toBeLessThan(0.05);
        prev = w;
      }
    }
  });
  it('jede Kombination liefert endliche, nicht negative Werte', () => {
    for (const s of SEASONS)
      for (const w of WEATHERS)
        for (const t of TIMES) {
          const e = environment(t === 'auto' ? autoWeights(new Date(2026, 3, 1, 18)) : oneHot(t), w, s, DEFAULTS.effects);
          for (const [k, v] of Object.entries(e)) {
            const list = Array.isArray(v) ? v : [v as number];
            expect(list.every(Number.isFinite), k).toBe(true);
            if (k !== 'keyDir') expect(Math.min(...list), `${k} ${s} ${w} ${t}`).toBeGreaterThanOrEqual(0);
          }
        }
  });
  it('abgeschaltete Effekte bleiben aus', () => {
    const off = Object.fromEntries(Object.keys(DEFAULTS.effects).map((k) => [k, false])) as typeof DEFAULTS.effects;
    const e = environment(oneHot('night'), 'heavyRain', 'summer', off);
    expect([e.rain, e.snow, e.wind, e.mist, e.fireflies]).toEqual([0, 0, 0, 0, 0]);
    expect(environment(oneHot('night'), 'sunny', 'summer', DEFAULTS.effects).fireflies).toBe(1);
    expect(environment(oneHot('night'), 'sunny', 'winter', DEFAULTS.effects).fireflies).toBe(0);
  });
  it('Überblendung kommt an und meldet dann Ruhe', () => {
    const cur = environment(oneHot('morning'), 'fog', 'spring', DEFAULTS.effects);
    const to = environment(oneHot('night'), 'sunny', 'spring', DEFAULTS.effects);
    let n = 0;
    while (approach(cur, to, 1 / 30, 1.15)) expect(++n).toBeLessThan(600);
    expect(cur).toEqual(to);
  });
});

describe('Grafikstufen', () => {
  const hw = (dedicatedMb: number, name = 'NVIDIA GeForce RTX 4060', cpuThreads = 16, memoryMb = 32_000) => ({ gpus: [{ name, dedicatedMb }], cpuThreads, memoryMb }) as never;
  it('stuft die Hardware ein', () => {
    expect(detect(hw(128, 'Intel(R) Iris(R) Xe Graphics'), 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)')).toBe('balanced');
    expect(detect(hw(8000), 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Direct3D11)')).toBe('high');
    expect(detect(hw(8000), 'ANGLE (Intel, Intel(R) UHD Graphics)')).toBe('balanced');
    expect(detect(hw(8000, 'x', 4), 'ANGLE (NVIDIA)')).toBe('eco');
    expect(detect(null, 'Google SwiftShader')).toBe('eco');
    expect(detect(hw(0), 'llvmpipe (LLVM 20.1, 256 bits)')).toBe('eco');
    expect(detect(hw(0), 'WebKit WebGL')).toBe('balanced');
  });
  it('Akkubetrieb begrenzt, erhöht aber nie', () => {
    expect(powerCap({ onBattery: true, batterySaver: false, percent: 80 }, true)).toBe('balanced');
    expect(powerCap({ onBattery: true, batterySaver: false, percent: 20 }, true)).toBe('eco');
    expect(powerCap({ onBattery: true, batterySaver: true, percent: 90 }, true)).toBe('eco');
    expect(powerCap({ onBattery: true, batterySaver: true, percent: 5 }, false)).toBeNull();
    expect(powerCap({ onBattery: false, batterySaver: false, percent: 100 }, true)).toBeNull();
    expect(effectiveQuality('ultra', 'balanced', 'eco')).toBe('eco');
    expect(effectiveQuality('eco', 'high', 'balanced')).toBe('eco');
    expect(effectiveQuality('auto', 'high', null)).toBe('high');
  });
  /** Grafikeinheit, die bei wenig Arbeit heruntertaktet: Zeit pro Bild im Normalbetrieb und bei vollem Takt. */
  const run = (cost: number, seconds: number, r = new Resolution(PROFILES.balanced), from = 0, load = 1) => {
    const changes: number[] = [];
    const { fps } = PROFILES.balanced;
    for (let i = 0; i < seconds * fps; i++) {
      const now = from + (i * 1000) / fps;
      const full = cost * r.scale ** 2 * load * (0.95 + (0.1 * ((i * 7919) % 100)) / 100);
      if (r.poll(now) ? r.calibrate(full, now) : r.push(Math.max(full, 1000 / fps), now)) changes.push(now);
    }
    return { r, changes };
  };
  it('dynamische Auflösung trifft das Budget, obwohl die Grafikeinheit heruntertaktet', () => {
    for (const cost of [4, 20, 45]) {
      const { r, changes } = run(cost, 600);
      const { budget, scale } = PROFILES.balanced;
      const ideal = Math.min(scale[1], Math.max(scale[0], Math.sqrt(budget / cost)));
      expect(Math.abs(r.scale - ideal), `Kosten ${cost}`).toBeLessThan(0.05);
      expect(changes.filter((t) => t > 10_000), `Kosten ${cost}`).toHaveLength(0);
    }
  });
  it('dynamische Auflösung weicht bei Überlast aus und erholt sich', () => {
    const { r } = run(20, 60);
    const before = r.scale;
    run(20, 30, r, 60_000, 6);
    expect(r.scale).toBeLessThan(before * 0.9);
    run(20, 400, r, 90_000);
    expect(Math.abs(r.scale - before)).toBeLessThan(0.04);
  });
  it('ohne Zeitmessung beginnen nur die Stufen für eigene Grafikkarten voll und geben bei Rucklern nach', () => {
    const high = new Resolution(PROFILES.high);
    high.unmeasured();
    expect(high.burst).toBe(false);
    expect(high.scale).toBe(PROFILES.high.scale[1]);
    for (let i = 0; i < 400; i++) high.push(40, i * 40);
    expect(high.scale).toBeLessThan(PROFILES.high.scale[1]);
    const balanced = new Resolution(PROFILES.balanced);
    balanced.unmeasured();
    expect(balanced.scale).toBeLessThan(PROFILES.balanced.scale[1]);
  });

  it('dynamische Auflösung gibt den Stoss auf, wenn keine Messwerte kommen', () => {
    const r = new Resolution(PROFILES.eco);
    expect(r.poll(0)).toBe(true);
    r.finish(1000);
    expect(r.poll(500)).toBe(false);
    expect(r.poll(1000)).toBe(true);
  });
});

describe('Einstellungen', () => {
  it('verwirft Unbekanntes und Ungültiges', () => {
    const s = sanitize({ season: 'monsoon', weather: 'fog', volume: 7, folders: ['a', 3, 'a'], effects: { petals: false, x: true }, lamp: 1, monitor: 5, evil: 'x', autostart: 'ja' });
    expect(s).toEqual({ ...DEFAULTS, weather: 'fog', volume: 1, folders: ['a'], effects: { ...DEFAULTS.effects, petals: false } });
  });
  it('kommt mit jeder Eingabe zurecht und verändert die Vorgaben nicht', () => {
    const before = structuredClone(DEFAULTS);
    for (const raw of [null, undefined, 3, 'x', [], { effects: null }, { folders: 'x' }, { volume: Number.NaN }]) expect(sanitize(raw)).toEqual(before);
    sanitize({ effects: { petals: false } });
    expect(DEFAULTS).toEqual(before);
  });
  it('übersteht Speichern und Laden', () => {
    const s = sanitize({ ...DEFAULTS, source: 'local', monitor: 'DISPLAY2', time: 'night', windowMode: 'wallpaper', volume: 0.25 });
    expect(sanitize(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
});

describe('Texte', () => {
  it('Deutsch und Englisch haben dieselben Schlüssel und Platzhalter', () => {
    const { de, en } = DICTIONARIES;
    expect(Object.keys(en).sort()).toEqual(Object.keys(de).sort());
    const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const k of Object.keys(de) as (keyof typeof de)[]) {
      expect(de[k].trim(), k).not.toBe('');
      expect(holes(en[k]), k).toEqual(holes(de[k]));
      expect(de[k], k).not.toContain('ß');
    }
  });
  it('unbekannte Fehler bekommen eine allgemeine Meldung', () => {
    const t = translator('de');
    expect(errorText(t, 'port')).toContain('43897');
    expect(errorText(t, 'xyz')).toBe(errorText(t, undefined));
  });
  it('Linux bekommt eigene Texte ohne Windows-Begriffe', () => {
    expect(Object.keys(LINUX_TEXTS.en).sort()).toEqual(Object.keys(LINUX_TEXTS.de).sort());
    for (const lang of ['de', 'en'] as const) {
      const linux = translator(lang, true);
      for (const key of Object.keys(DICTIONARIES[lang]) as (keyof typeof DICTIONARIES.de)[]) {
        expect(linux(key, {}), key).not.toMatch(/Windows|ß/);
      }
    }
    expect(translator('de', false)('autostart')).toBe('Mit Windows starten');
    expect(translator('de', true)('autostart')).toBe('Beim Anmelden starten');
    expect(isLinux('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15')).toBe(true);
    expect(isLinux('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe(false);
    expect(isLinux('Mozilla/5.0 (Linux; Android 14)')).toBe(false);
  });
  it('Zeitangaben', () => {
    expect([clock(0), clock(65.9), clock(3725), clock(Number.NaN), clock(-3)]).toEqual(['0:00', '1:05', '1:02:05', '0:00', '0:00']);
  });
});
