/**
 * Tageszeit, Wetter und Jahreszeit als reine Zahlen. Die Landschaft liegt je Jahreszeit als
 * getrennte Lichtanteile vor (Himmel, vier Sonnen-/Mondstände, Laternen); hier entsteht daraus
 * die Mischung. Alle Werte werden zur Laufzeit weich überblendet.
 */
import type { Settings, TimeOfDay, Weather } from '../state/settings';

export type RGB = [number, number, number];
export const TIMES_OF_DAY = ['morning', 'noon', 'sunset', 'night'] as const satisfies readonly TimeOfDay[];
export type Weights = Record<TimeOfDay, number>;

/** Alles, was die Szene pro Bild braucht. Nur Zahlen und RGB-Tripel, damit sich zwei Zustände mischen lassen. */
export interface Env {
  /** Anteile der gerenderten Sonnenstände, jeweils mit Lichtfarbe multipliziert. */
  morning: RGB;
  noon: RGB;
  sunset: RGB;
  moon: RGB;
  skyLight: RGB;
  lantern: number;
  /** Anteile der Himmelsbilder. */
  skyMorning: number;
  skyNoon: number;
  skySunset: number;
  skyOvercast: number;
  skyNight: number;
  skyGain: number;
  /** Färbung des Himmels am Horizont und im Zenit. */
  skyLow: RGB;
  skyHigh: RGB;
  fogColor: RGB;
  fog: number;
  /** Bodennebel in Schwaden */
  mist: number;
  exposure: number;
  /** Lichtstrahlen und Staub im Raum */
  beam: number;
  /** Hauptlicht im Raum (durch das Fenster): Richtung zur Lichtquelle, Farbe, Schattenweichheit. */
  keyDir: RGB;
  key: RGB;
  keySoft: number;
  /** Lichtflecken durch die Zweige: 0 = gleichmässig, 1 = deutlich. */
  dapple: number;
  /** Flächiges Fensterlicht (Faktor auf die gemessene Landschaftshelligkeit) und Raumgrundlicht. */
  window: number;
  room: RGB;
  lampAuto: number;
  rain: number;
  snow: number;
  wind: number;
  wet: number;
  fireflies: number;
  stars: number;
  /** Sättigung der Landschaft (Regen und Nebel wirken etwas grauer). */
  saturation: number;
}

type Look = Omit<Env, 'dapple' | 'rain' | 'snow' | 'wind' | 'wet' | 'saturation' | 'skyOvercast'>;

const zero: RGB = [0, 0, 0];
const LOOKS: Record<TimeOfDay, Look> = {
  morning: {
    morning: [4.1, 2.75, 1.75], noon: zero, sunset: zero, moon: zero, skyLight: [0.84, 0.84, 0.98], lantern: 0.05,
    skyMorning: 1, skyNoon: 0, skySunset: 0, skyNight: 0, skyGain: 1, skyLow: [1.22, 1.0, 0.84], skyHigh: [1, 0.98, 1.02],
    fogColor: [1.05, 0.88, 0.76], fog: 1.5, mist: 0.62, exposure: 1, beam: 0.5,
    keyDir: [0.86, 0.42, -0.62], key: [4.4, 3.0, 1.95], keySoft: 0.45, window: 2.6, room: [0.23, 0.195, 0.165], lampAuto: 0, fireflies: 0, stars: 0,
  },
  noon: {
    morning: zero, noon: [3.3, 3.1, 2.75], sunset: zero, moon: zero, skyLight: [0.86, 0.95, 1.1], lantern: 0,
    skyMorning: 0, skyNoon: 1, skySunset: 0, skyNight: 0, skyGain: 0.95, skyLow: [1, 1, 1], skyHigh: [0.97, 1, 1.04],
    fogColor: [0.66, 0.77, 0.92], fog: 0.75, mist: 0.06, exposure: 1, beam: 0.12,
    keyDir: [-0.35, 1.05, -0.8], key: [2.1, 2.05, 1.95], keySoft: 1, window: 2.9, room: [0.34, 0.315, 0.285], lampAuto: 0, fireflies: 0, stars: 0,
  },
  sunset: {
    morning: zero, noon: zero, sunset: [9.5, 4.9, 2.0], moon: zero, skyLight: [1.18, 0.95, 0.92], lantern: 0.4,
    skyMorning: 0, skyNoon: 0, skySunset: 1, skyNight: 0, skyGain: 0.85, skyLow: [1.75, 0.92, 0.44], skyHigh: [1.12, 0.9, 0.86],
    fogColor: [1.0, 0.63, 0.4], fog: 0.75, mist: 0.12, exposure: 1, beam: 0.42,
    keyDir: [-0.9, 0.31, -0.62], key: [7.2, 3.5, 1.45], keySoft: 0.3, window: 2.6, room: [0.17, 0.125, 0.095], lampAuto: 0.55, fireflies: 0.15, stars: 0,
  },
  night: {
    morning: zero, noon: zero, sunset: zero, moon: [0.5, 0.62, 0.85], skyLight: [0.12, 0.155, 0.24], lantern: 1.0,
    skyMorning: 0, skyNoon: 0, skySunset: 0, skyNight: 1, skyGain: 1, skyLow: [1.25, 1.2, 1.1], skyHigh: [1, 1, 1],
    fogColor: [0.06, 0.082, 0.13], fog: 1, mist: 0.35, exposure: 1.35, beam: 0,
    keyDir: [0.5, 0.75, -0.8], key: [0.3, 0.38, 0.55], keySoft: 0.7, window: 2.6, room: [0.034, 0.031, 0.032], lampAuto: 1, fireflies: 1, stars: 1,
  },
};

interface WeatherLook {
  /** Resthelligkeit der direkten Sonne, Grauanteil des Himmels, Nebel. */
  sun: number;
  gray: number;
  sky: number;
  fog: number;
  mist: number;
  rain: number;
  snow: number;
  wind: number;
  saturation: number;
}
const WEATHER: Record<Weather, WeatherLook> = {
  sunny: { sun: 1, gray: 0, sky: 1, fog: 1, mist: 1, rain: 0, snow: 0, wind: 0.45, saturation: 1 },
  cloudy: { sun: 0.13, gray: 0.92, sky: 1.18, fog: 1.35, mist: 1, rain: 0, snow: 0, wind: 0.6, saturation: 0.93 },
  lightRain: { sun: 0.04, gray: 1, sky: 0.98, fog: 2.3, mist: 1.3, rain: 0.42, snow: 0, wind: 0.5, saturation: 0.88 },
  heavyRain: { sun: 0, gray: 1, sky: 0.68, fog: 4.2, mist: 1.6, rain: 1, snow: 0, wind: 0.95, saturation: 0.8 },
  fog: { sun: 0.05, gray: 1, sky: 0.88, fog: 9.5, mist: 2.6, rain: 0, snow: 0, wind: 0.18, saturation: 0.82 },
  snow: { sun: 0.05, gray: 1, sky: 1.06, fog: 3.2, mist: 1, rain: 0, snow: 1, wind: 0.35, saturation: 0.88 },
};

/** Laub schluckt im Sommer viel Licht, Schnee wirft es zurück: Direktes und diffuses Licht je Jahreszeit. */
const SEASON_LIGHT: Record<Settings['season'], { sun: number; sky: number; noon?: number }> = {
  spring: { sun: 1, sky: 1 },
  summer: { sun: 1.22, sky: 1.35 },
  autumn: { sun: 1.05, sky: 1.08 },
  // Steile Mittagssonne auf Schnee: ohne Dämpfung verlieren Dächer und Garten ihre Zeichnung
  winter: { sun: 0.6, sky: 0.78, noon: 0.3 },
};

const luma = (c: RGB) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
const mix3 = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scale3 = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];

/** Gewichtete Mischung beliebiger Zustände. */
export function blend<T extends object>(items: readonly (readonly [T, number])[]): T {
  const out: Record<string, number | RGB> = {};
  const first = items[0]![0];
  for (const k of Object.keys(first) as (keyof T & string)[]) {
    if (Array.isArray(first[k])) {
      const v: RGB = [0, 0, 0];
      for (const [e, w] of items) for (let i = 0; i < 3; i++) v[i]! += (e[k] as RGB)[i]! * w;
      out[k] = v;
    } else {
      let v = 0;
      for (const [e, w] of items) v += (e[k] as number) * w;
      out[k] = v;
    }
  }
  return out as T;
}

/** Sonnenauf- und -untergang (Ortszeit) für Mitteleuropa, grob aus dem Tag des Jahres. */
export function daylight(d: Date): { rise: number; set: number } {
  const day = (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 0)) / 864e5;
  const s = -Math.cos(((day + 10) / 365.25) * Math.PI * 2); // −1 Wintersonnenwende, +1 Sommer
  return { rise: 6.85 - 1.3 * s, set: 19 + 2.3 * s };
}

const ramp = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Weiche Übergänge zwischen den vier Tageszeiten nach lokaler Uhrzeit. */
export function autoWeights(d: Date): Weights {
  const h = d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
  const { rise, set } = daylight(d);
  const day = ramp(rise - 0.7, rise + 0.2, h) * (1 - ramp(set + 0.1, set + 0.9, h));
  const morning = day * (1 - ramp(rise + 1.8, rise + 3.2, h));
  const sunset = day * ramp(set - 2.1, set - 0.9, h);
  return { morning, sunset, noon: Math.max(0, day - morning - sunset), night: 1 - day };
}

export const oneHot = (t: TimeOfDay): Weights => ({ morning: 0, noon: 0, sunset: 0, night: 0, [t]: 1 });

export function weightsFor(time: Settings['time'], now: Date): Weights {
  return time === 'auto' ? autoWeights(now) : oneHot(time);
}

/** Vorherrschende Tageszeit, z. B. für Beschriftungen. */
export const dominant = (w: Weights): TimeOfDay => TIMES_OF_DAY.reduce((a, b) => (w[b] > w[a] ? b : a));

export function environment(w: Weights, weather: Weather, season: Settings['season'], fx: Settings['effects']): Env {
  const l = blend(TIMES_OF_DAY.map((t) => [LOOKS[t], w[t]] as const));
  const W = WEATHER[weather];
  const S = SEASON_LIGHT[season];
  const lum = Math.max(1e-3, luma(l.skyLight));
  // Wolken streuen das Sonnenlicht: der Himmel wird neutraler und trägt mehr Licht bei
  const sunLuma = luma([l.morning[0] + l.noon[0] + l.sunset[0] + l.moon[0], l.morning[1] + l.noon[1] + l.sunset[1] + l.moon[1], l.morning[2] + l.noon[2] + l.sunset[2] + l.moon[2]]);
  const diffuse = lum + sunLuma * 0.2 * (1 - W.sun);
  const day = 1 - w.night;
  const gray: RGB = [0.96, 1, 1.05];
  const skyLight = mix3(l.skyLight, scale3(mix3(gray, scale3(l.skyLight, 1 / lum), 0.35), diffuse), W.gray);
  const cloudFog = scale3(mix3(gray, scale3(l.fogColor, 1 / luma(l.fogColor)), 0.3), luma(l.fogColor) * (0.78 + 0.1 * W.sky));
  const overcast = W.gray * day;
  const summerNight = season === 'summer' ? 1 : season === 'spring' ? 0.35 : 0;
  const wind = fx.wind ? W.wind : 0;
  const rain = fx.precipitation ? W.rain : 0;
  return {
    ...l,
    morning: scale3(l.morning, W.sun * S.sun),
    noon: scale3(l.noon, W.sun * (S.noon ?? S.sun)),
    sunset: scale3(l.sunset, W.sun * S.sun),
    moon: scale3(l.moon, 0.35 + 0.65 * W.sun),
    skyLight: scale3(skyLight, W.sky * S.sky),
    skyMorning: l.skyMorning * (1 - overcast),
    skyNoon: l.skyNoon * (1 - overcast),
    skySunset: l.skySunset * (1 - overcast),
    skyOvercast: overcast,
    skyGain: l.skyGain * W.sky * (1 - overcast * (0.42 * w.morning + 0.55 * w.sunset)),
    fogColor: scale3(mix3(l.fogColor, cloudFog, W.gray), W.sky),
    fog: fx.fog ? l.fog * W.fog : 0.6,
    mist: fx.fog ? l.mist * W.mist : 0,
    exposure: l.exposure * (1 + 0.12 * W.gray),
    beam: l.beam * W.sun,
    keyDir: mix3(l.keyDir, [0, 1, -0.95], W.gray * 0.85),
    key: mix3(l.key, scale3(gray, Math.max(0.05, luma(l.key) * 0.42)), W.gray),
    keySoft: l.keySoft + (1 - l.keySoft) * W.gray,
    dapple: (1 - W.gray) * (season === 'winter' ? 0.4 : 0.85),
    room: scale3(mix3(l.room, scale3(gray, luma(l.room)), W.gray * 0.6), 0.85 + 0.15 * W.sky),
    lampAuto: Math.min(1, l.lampAuto + (weather === 'heavyRain' || weather === 'fog' ? 0.6 : 0) + (season === 'winter' ? 0.25 : 0)),
    rain,
    snow: fx.precipitation ? W.snow : 0,
    wind,
    wet: Math.min(1, W.rain * 1.6),
    fireflies: fx.fireflies && W.rain < 0.1 && W.snow === 0 ? l.fireflies * summerNight : 0,
    stars: l.stars * (1 - W.gray),
    // Im Mondlicht sieht das Auge kaum Farbe
    saturation: W.saturation * (1 - 0.32 * w.night),
  };
}

/** Nähert `cur` in-place an `to` an; tau in Sekunden. Liefert false, sobald nichts mehr zu tun ist. */
export function approach(cur: Env, to: Env, dt: number, tau: number): boolean {
  const k = 1 - Math.exp(-dt / tau);
  let moving = false;
  for (const key of Object.keys(to) as (keyof Env)[]) {
    const a = cur[key];
    const b = to[key];
    if (typeof b === 'number') {
      const d = b - (a as number);
      if (Math.abs(d) > 1e-4) moving = true;
      (cur as unknown as Record<string, number>)[key] = Math.abs(d) < 1e-4 ? b : (a as number) + d * k;
    } else
      for (let i = 0; i < 3; i++) {
        const d = b[i]! - (a as RGB)[i]!;
        if (Math.abs(d) > 1e-4) moving = true;
        (a as RGB)[i] = Math.abs(d) < 1e-4 ? b[i]! : (a as RGB)[i]! + d * k;
      }
  }
  return moving;
}
