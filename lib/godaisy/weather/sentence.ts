/**
 * The weather sentence — the weather-first product's answer to "what is today?".
 *
 * PROTOTYPE. It lives beside The Call (`lib/godaisy/call/verdict.ts`) and keeps
 * the same discipline, but it does a different job:
 *
 *   The Call says what to DO:       "Friday is a good day to be up on the hill."
 *   This says what the DAY IS:      "Dry until 3pm, then rain."
 *
 * A description can be late or a little off and nobody was told to go out in it.
 * A recommendation that is wrong is a broken promise. That asymmetry is the whole
 * reason the weather-first app can be less cautious about being wrong and more
 * cautious about being *clever*.
 *
 * THE RULES (each one is enforced by a test, not by good intentions):
 *
 *   1. DESCRIBE, NEVER ADVISE. No imperatives, no "best", "good", "perfect",
 *      "avoid", "go". The reader decides what the weather means for them.
 *   2. PRECISION FOLLOWS CONFIDENCE. Nobody hedges ("might", "could") — hedge words
 *      are how forecasts become unreadable. Instead the sentence gets *coarser*
 *      the further ahead it looks: today and tomorrow name the hour, two to three
 *      days out name the part of the day, four or more name only wet or dry.
 *   3. NO DATA, NO SENTENCE. Fewer than 14 of the 17 waking hours and `null` comes
 *      back; the screen shows the numbers and says nothing clever. A confident
 *      sentence over a hole in the data is the worst thing this module could do.
 *   4. TEMPLATES, NOT FREE TEXT. Every sentence is built from a small, fixed
 *      vocabulary so a week of output can be read and tuned (see
 *      `scripts/print-weather-sentences.ts`), and so a locale is authored once
 *      instead of translated per output.
 *   5. ONE CLAUSE, ENDING IN A FULL STOP. At most two sentences of detail.
 *      No emoji, no exclamation marks, no questions.
 *
 * Spanish is authored here, not machine-translated, but it has NOT yet had a native
 * read. Treat every `es` string as a draft until someone from Spain has been
 * through it.
 *
 * Pure: no fetching, no clock, no React. Input is `DayInput`; the adapter from a
 * real endpoint is the caller's job (the print script has one for Open-Meteo).
 *
 * @module lib/godaisy/weather/sentence
 */

import { localeOf } from '@/lib/godaisy/i18n';

export type WeatherLang = 'en' | 'es';

/** One hour of one day, in the units the app uses (not the endpoint's). */
export interface HourPoint {
  /** Local hour of the day, 0–23. */
  hour: number;
  tempC: number;
  /** Sustained wind, km/h. */
  windKmh: number;
  gustKmh?: number;
  /** Precipitation in the hour, mm (snow as water equivalent). */
  precipMM: number;
  /** WMO code: 45/48 fog, 71–77 and 85/86 snow, 95+ thunder. */
  weatherCode?: number;
  cloudPct?: number;
  /** Kilometres. */
  visibilityKm?: number;
}

export interface DayInput {
  hours: HourPoint[];
  /** Whole days ahead of today. 0 = today. Sets how precise the sentence is allowed to be. */
  lead: number;
}

export type Tone = 'settled' | 'changeable' | 'wet' | 'rough' | 'severe';

export interface DayFacts {
  hiC: number;
  loC: number;
  wetHours: number;
  totalMM: number;
  peakMM: number;
  peakHour: number | null;
  spells: Array<[number, number]>;
  precip: 'rain' | 'snow';
  thunder: boolean;
  force: number;
  forceHour: number;
  gustKmh: number;
  cloudPct: number | null;
  /** Hours the WEATHER CODE says fog. Only this may headline a day. */
  fogHours: number;
  fogEnd: number | null;
  /** Hours the model's visibility is under 1 km but the code does not say fog. Detail line only, and only for today and tomorrow. */
  poorVisHours: number;
  poorVisEnd: number | null;
}

export interface DaySentence {
  /** One clause, ends in a full stop. */
  headline: string;
  /** At most two sentences. */
  detail: string;
  tone: Tone;
  /** Which rules fired, so a week of output can be read and tuned. */
  rules: string[];
  facts: DayFacts;
}

/* ── Thresholds. A first guess, meant to be tuned by reading output. ───── */

/** Waking day, local hours, inclusive. */
export const WAKING: readonly [number, number] = [6, 22];
/** An hour is wet at or above this many mm. */
export const WET_MM = 0.2;
/** Fewer valid waking hours than this and there is no sentence. */
export const MIN_HOURS = 14;
/** Lower bound of each Beaufort force 1–12, km/h. Same table as `drawn.ts`. */
const BEAUFORT_KMH = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118];
export const windForce = (kmh: number): number => BEAUFORT_KMH.filter((t) => kmh >= t).length;

/** How precise a sentence may be, by how far ahead it looks. */
export type Precision = 'hour' | 'part' | 'day';
export const precisionFor = (lead: number): Precision => (lead <= 1 ? 'hour' : lead <= 3 ? 'part' : 'day');

/* ── Words ─────────────────────────────────────────────────────────────── */

type Precip = 'rain' | 'snow';
type Intensity = 0 | 1 | 2 | 3;

interface Pack {
  clock(h: number): string;
  part(h: number): string;
  inPart(h: number): string;
  join(items: string[]): string;
  noun(p: Precip, i: Intensity): string;
  showers(p: Precip): string;
  dry: string;
  mostlyDry: string;
  sky: [string, string, string, string];
  temp: { freezing: string; cold: string; cool: string; mild: string; warm: string; hot: string; veryHot: string };
  windAdj(force: number): string | null;
  /* headline events */
  dryUntil(w: string, noun: string): string;
  wetThenDry(noun: string, w: string): string;
  spell(noun: string, a: string, b: string): string;
  spellPart(noun: string, h: number): string;
  wetFrom(noun: string, w: string): string;
  allDay(noun: string): string;
  coming(showers: string): string;
  wetDay: string;
  poorVisUntil(w: string): string;
  poorVisAllDay: string;
  some(noun: string): string;
  foggyAllDay: string;
  thundery: string;
  thunderBetween(a: string, b: string): string;
  thunderPart(h: number): string;
  gale(force: number): string;
  galeAnd(force: number, noun: string): string;
  suffixWind(adj: string): string;
  /* detail */
  range(hi: number, lo: number): string;
  total(mm: number): string;
  heaviestAt(w: string): string;
  heaviestIn(h: number): string;
  spotAt(w: string): string;
  spotIn(h: number): string;
  fogUntil(w: string): string;
  fogIn(h: number): string;
  windPeak(force: number, w: string | null, land: string, gust: string): string;
  windPeakPart(force: number, h: number, land: string, gust: string): string;
  windPeakDay(force: number, land: string, gust: string): string;
  gusting(kmh: number): string;
  lightWinds: string;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const norm = (h: number) => ((Math.round(h) % 24) + 24) % 24;

const EN: Pack = {
  clock: (h) => {
    const x = norm(h);
    if (x === 0) return 'midnight';
    if (x === 12) return 'noon';
    return `${x % 12}${x < 12 ? 'am' : 'pm'}`;
  },
  part: (h) => (norm(h) < 12 ? 'the morning' : norm(h) < 18 ? 'the afternoon' : 'the evening'),
  inPart: (h) => `in ${EN.part(h)}`,
  join: (l) => (l.length <= 1 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`),
  noun: (p, i) =>
    p === 'snow'
      ? (['light snow', 'snow', 'heavy snow', 'heavy snow'] as const)[i]
      : (['light rain', 'rain', 'heavy rain', 'very heavy rain'] as const)[i],
  showers: (p) => (p === 'snow' ? 'snow showers' : 'showers'),
  dry: 'dry',
  mostlyDry: 'mostly dry',
  sky: ['sunny', 'bright', 'cloudy', 'grey'],
  temp: { freezing: 'freezing', cold: 'cold', cool: 'cool', mild: 'mild', warm: 'warm', hot: 'hot', veryHot: 'very hot' },
  windAdj: (f) => (f === 4 ? 'breezy' : f === 5 ? 'windy' : f >= 6 ? 'very windy' : null),
  dryUntil: (w, noun) => `Dry until ${w}, then ${noun}.`,
  wetThenDry: (noun, w) => `${cap(noun)} until ${w}, then dry.`,
  spell: (noun, a, b) => `${cap(noun)} between ${a} and ${b}.`,
  spellPart: (noun, h) => `${cap(noun)} ${EN.inPart(h)}.`,
  wetFrom: (noun, w) => `${cap(noun)} from ${w}.`,
  allDay: (noun) => `${cap(noun)} all day.`,
  coming: (s) => `${cap(s)} coming and going.`,
  wetDay: 'A wet day.',
  poorVisUntil: (w) => `Poor visibility until ${w}.`,
  poorVisAllDay: 'Poor visibility all day.',
  some: (noun) => `Some ${noun}.`,
  foggyAllDay: 'Foggy all day.',
  thundery: 'A thundery day.',
  thunderBetween: (a, b) => `Thunderstorms between ${a} and ${b}.`,
  thunderPart: (h) => `Thunderstorms ${EN.inPart(h)}.`,
  gale: (f) => (f >= 12 ? 'Hurricane-force wind.' : f >= 10 ? 'Storm-force wind.' : 'Gale-force wind.'),
  galeAnd: (f, n) => `${EN.gale(f).slice(0, -1)} and ${n}.`,
  suffixWind: (adj) => `, and ${adj}`,
  range: (hi, lo) => `High ${hi}°C, low ${lo}°C.`,
  total: (mm) => (mm < 1 ? 'Under 1 mm in all' : `About ${Math.round(mm)} mm in all`),
  heaviestAt: (w) => `, heaviest around ${w}.`,
  heaviestIn: (h) => `, heaviest ${EN.inPart(h)}.`,
  spotAt: (w) => `A spot of rain around ${w}.`,
  spotIn: (h) => `A spot of rain ${EN.inPart(h)}.`,
  fogUntil: (w) => `Fog until ${w}.`,
  fogIn: (h) => `Fog ${EN.inPart(h)}.`,
  windPeak: (f, w, land, gust) => `At its windiest, force ${f}${w ? ` around ${w}` : ''}: ${land}${gust}.`,
  windPeakPart: (f, h, land, gust) => `At its windiest, force ${f} ${EN.inPart(h)}: ${land}${gust}.`,
  windPeakDay: (f, land, gust) => `Up to force ${f}: ${land}${gust}.`,
  gusting: (k) => `, gusting to ${k} km/h`,
  lightWinds: 'Light winds.',
};

const ES: Pack = {
  clock: (h) => {
    const x = norm(h);
    return `${x === 1 ? 'la' : 'las'} ${x}:00`;
  },
  part: (h) => (norm(h) < 12 ? 'la mañana' : norm(h) < 20 ? 'la tarde' : 'la noche'),
  inPart: (h) => `por ${ES.part(h)}`,
  join: (l) => (l.length <= 1 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} y ${l[l.length - 1]}`),
  noun: (p, i) =>
    p === 'snow'
      ? (['nevada débil', 'nieve', 'nevada fuerte', 'nevada fuerte'] as const)[i]
      : (['lluvia débil', 'lluvia', 'lluvia fuerte', 'lluvia muy fuerte'] as const)[i],
  showers: (p) => (p === 'snow' ? 'nevadas' : 'chubascos'),
  dry: 'seco',
  mostlyDry: 'casi seco',
  sky: ['soleado', 'poco nuboso', 'nuboso', 'cubierto'],
  temp: { freezing: 'helador', cold: 'frío', cool: 'fresco', mild: 'templado', warm: 'cálido', hot: 'caluroso', veryHot: 'muy caluroso' },
  windAdj: (f) => (f === 4 ? 'con algo de viento' : f === 5 ? 'ventoso' : f >= 6 ? 'muy ventoso' : null),
  dryUntil: (w, noun) => `Seco hasta ${w}, luego ${noun}.`,
  wetThenDry: (noun, w) => `${cap(noun)} hasta ${w}, luego seco.`,
  spell: (noun, a, b) => `${cap(noun)} entre ${a} y ${b}.`,
  spellPart: (noun, h) => `${cap(noun)} ${ES.inPart(h)}.`,
  wetFrom: (noun, w) => `${cap(noun)} desde ${w}.`,
  allDay: (noun) => `${cap(noun)} todo el día.`,
  coming: (s) => `${cap(s)} que van y vienen.`,
  wetDay: 'Un día de lluvia.',
  poorVisUntil: (w) => `Poca visibilidad hasta ${w}.`,
  poorVisAllDay: 'Poca visibilidad todo el día.',
  some: (noun) => `Algo de ${noun}.`,
  foggyAllDay: 'Niebla todo el día.',
  thundery: 'Un día de tormentas.',
  thunderBetween: (a, b) => `Tormentas entre ${a} y ${b}.`,
  thunderPart: (h) => `Tormentas ${ES.inPart(h)}.`,
  gale: (f) => (f >= 12 ? 'Viento de huracán.' : f >= 10 ? 'Viento de temporal duro.' : 'Viento de temporal.'),
  galeAnd: (f, n) => `${ES.gale(f).slice(0, -1)} y ${n}.`,
  suffixWind: (adj) => `, y ${adj}`,
  range: (hi, lo) => `Máxima de ${hi} °C, mínima de ${lo} °C.`,
  total: (mm) => (mm < 1 ? 'Menos de 1 mm en total' : `Unos ${Math.round(mm)} mm en total`),
  heaviestAt: (w) => `, con más intensidad sobre ${w}.`,
  heaviestIn: (h) => `, con más intensidad ${ES.inPart(h)}.`,
  spotAt: (w) => `Algo de lluvia sobre ${w}.`,
  spotIn: (h) => `Algo de lluvia ${ES.inPart(h)}.`,
  fogUntil: (w) => `Niebla hasta ${w}.`,
  fogIn: (h) => `Niebla ${ES.inPart(h)}.`,
  windPeak: (f, w, land, gust) => `En su punto álgido, fuerza ${f}${w ? ` hacia ${w}` : ''}: ${land}${gust}.`,
  windPeakPart: (f, h, land, gust) => `En su punto álgido, fuerza ${f} ${ES.inPart(h)}: ${land}${gust}.`,
  windPeakDay: (f, land, gust) => `Hasta fuerza ${f}: ${land}${gust}.`,
  gusting: (k) => `, con rachas de ${k} km/h`,
  lightWinds: 'Viento flojo.',
};

const PACKS: Record<WeatherLang, Pack> = { en: EN, es: ES };

/* ── Reading the day ───────────────────────────────────────────────────── */

const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);
const FOG_CODES = new Set([45, 48]);
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

const inWaking = (h: HourPoint) => h.hour >= WAKING[0] && h.hour <= WAKING[1];

/** Wet hours closer together than this many hours are one spell. */
const SPELL_GAP = 2;

export function analyse(input: DayInput): DayFacts | null {
  const valid = input.hours.filter(
    (h) => finite(h.hour) && finite(h.tempC) && finite(h.windKmh) && finite(h.precipMM),
  );
  const waking = valid.filter(inWaking);
  if (waking.length < MIN_HOURS) return null;

  const hiC = Math.round(Math.max(...waking.map((h) => h.tempC)));
  const loC = Math.round(Math.min(...valid.map((h) => h.tempC)));

  const wet = waking.filter((h) => h.precipMM >= WET_MM).sort((a, b) => a.hour - b.hour);
  const spells: Array<[number, number]> = [];
  for (const h of wet) {
    const last = spells[spells.length - 1];
    if (last && h.hour - last[1] <= SPELL_GAP) last[1] = h.hour;
    else spells.push([h.hour, h.hour]);
  }
  const totalMM = waking.reduce((s, h) => s + h.precipMM, 0);
  const peak = wet.reduce<HourPoint | null>((m, h) => (!m || h.precipMM > m.precipMM ? h : m), null);

  const snowWet = wet.filter((h) => h.weatherCode !== undefined && SNOW_CODES.has(h.weatherCode)).length;
  const precip: Precip = wet.length > 0 && snowWet * 2 > wet.length ? 'snow' : 'rain';
  const thunder = valid.some((h) => (h.weatherCode ?? 0) >= 95);

  const windPeak = waking.reduce((m, h) => (h.windKmh > m.windKmh ? h : m), waking[0]);
  const gustKmh = Math.round(Math.max(...waking.map((h) => h.gustKmh ?? h.windKmh)));

  const clouds = waking.map((h) => h.cloudPct).filter(finite);
  const cloudPct = clouds.length >= 10 ? clouds.reduce((s, c) => s + c, 0) / clouds.length : null;

  /*
   * Fog and poor visibility are different claims. Tromsø in December had model visibility of 220–600 m
   * for five days running with the weather code saying plain overcast, and "Foggy all day" five days in
   * a row off a visibility field alone is exactly the confident-and-possibly-wrong sentence this module
   * exists to avoid. So only the code may headline a fog; visibility alone gets a modest detail line.
   */
  const isFog = (h: HourPoint) => h.weatherCode !== undefined && FOG_CODES.has(h.weatherCode);
  const fogWaking = valid.filter(inWaking).filter(isFog);
  const visWaking = valid.filter(inWaking).filter((h) => !isFog(h) && finite(h.visibilityKm) && h.visibilityKm < 1);

  return {
    hiC,
    loC,
    wetHours: wet.length,
    totalMM,
    peakMM: peak?.precipMM ?? 0,
    peakHour: peak?.hour ?? null,
    spells,
    precip,
    thunder,
    force: windForce(windPeak.windKmh),
    forceHour: windPeak.hour,
    gustKmh,
    cloudPct,
    fogHours: fogWaking.length,
    fogEnd: fogWaking.length ? Math.max(...fogWaking.map((h) => h.hour)) + 1 : null,
    poorVisHours: visWaking.length,
    poorVisEnd: visWaking.length ? Math.max(...visWaking.map((h) => h.hour)) + 1 : null,
  };
}

/** Met Office hourly bands: light under 0.5 mm, moderate to 4, heavy to 8, then very heavy. */
const intensityOf = (peakMM: number): Intensity => (peakMM < 0.5 ? 0 : peakMM < 4 ? 1 : peakMM < 8 ? 2 : 3);

type TempBand = keyof Pack['temp'];
/**
 * Tune by reading. Judged on the day's high, in absolute degrees, which is a UK habit: 23°C is "hot" in
 * Manchester and a pleasant December afternoon in Dubai. "Warm for the time of year" needs climatology.
 */
export const tempBand = (hiC: number): TempBand =>
  hiC < 0 ? 'freezing' : hiC < 6 ? 'cold' : hiC < 11 ? 'cool' : hiC < 17 ? 'mild' : hiC < 25 ? 'warm' : hiC < 32 ? 'hot' : 'veryHot';

/* ── The sentence ──────────────────────────────────────────────────────── */

export function daySentence(input: DayInput, lang: WeatherLang = 'en'): DaySentence | null {
  const f = analyse(input);
  if (!f) return null;

  const P = PACKS[lang];
  const prec = precisionFor(input.lead);
  const rules: string[] = [`precision:${prec}`];
  const land = localeOf(lang).beaufortLand;

  const intensity = intensityOf(f.peakMM);
  const noun = P.noun(f.precip, intensity);
  const when = (h: number) => (prec === 'hour' ? P.clock(h) : P.part(h));

  /* What is the rain doing? */
  type Pattern = 'dry' | 'mostlyDry' | 'allDay' | 'showers' | 'dryThenWet' | 'wetThenDry' | 'spell';
  let pattern: Pattern;
  let onset = 0;
  let end = 0;
  const spells = f.spells;
  if (f.wetHours === 0) pattern = 'dry';
  else if (f.totalMM < 1 && f.wetHours <= 2) pattern = 'mostlyDry';
  else if (f.wetHours >= 11) pattern = 'allDay';
  else if (spells.length >= 2) pattern = 'showers';
  else {
    const [a, b] = spells[0];
    onset = a;
    end = b + 1;
    if (b >= 20 && a >= 9) pattern = 'dryThenWet';
    else if (a <= 8 && b <= 19 && b + 3 <= WAKING[1]) pattern = 'wetThenDry';
    else if (a <= 8 && b >= 20) pattern = 'allDay';
    else pattern = 'spell';
  }
  rules.push(`rain:${pattern}`);
  const isWet = pattern !== 'dry' && pattern !== 'mostlyDry';

  /* Wind and temperature */
  const windAdj = P.windAdj(f.force);
  const band = tempBand(f.hiC);
  const extremeTemp = band === 'freezing' || band === 'veryHot';
  rules.push(`wind:F${f.force}`, `temp:${band}`);

  let headline: string;
  let tone: Tone;

  if (f.thunder) {
    rules.push('form:thunder');
    tone = 'severe';
    if (prec === 'day') headline = P.thundery;
    else {
      const hrs = input.hours.filter((h) => (h.weatherCode ?? 0) >= 95).map((h) => h.hour).sort((x, y) => x - y);
      const a = hrs[0];
      const b = hrs[hrs.length - 1] + 1;
      headline = prec === 'hour' && b - a >= 2 ? P.thunderBetween(P.clock(a), P.clock(b)) : P.thunderPart(Math.round((a + b) / 2));
    }
  } else if (f.force >= 8) {
    rules.push('form:gale');
    tone = 'severe';
    headline = f.wetHours >= 3 ? P.galeAnd(f.force, noun) : P.gale(f.force);
  } else if (f.fogHours >= 8 && input.lead <= 1) {
    /* Fog is a today-and-tomorrow forecast. Three days out it is a model guess, so it does not headline. */
    rules.push('form:fog');
    tone = 'changeable';
    headline = P.foggyAllDay;
  } else if (!isWet) {
    /* Adjective form: "Dry, sunny and warm." Three adjectives at most, by priority. */
    rules.push('form:adjective');
    const adjs: string[] = [pattern === 'dry' ? P.dry : P.mostlyDry];
    if (extremeTemp) adjs.push(P.temp[band]);
    if (windAdj) adjs.push(windAdj);
    if (f.cloudPct !== null) {
      const c = f.cloudPct;
      adjs.push(P.sky[c < 20 ? 0 : c < 45 ? 1 : c < 80 ? 2 : 3]);
    }
    if (!extremeTemp) adjs.push(P.temp[band]);
    headline = `${cap(P.join(adjs.slice(0, 3)))}.`;
    tone = pattern === 'mostlyDry' || f.force >= 6 ? 'changeable' : 'settled';
    if (f.force >= 6) tone = 'rough';
  } else {
    /* Event form: "Dry until 3pm, then rain." */
    rules.push('form:event');
    let base: string;
    if (prec === 'day') {
      base = f.wetHours >= 11 || f.totalMM >= 8 ? P.wetDay : P.some(noun);
      rules.push('event:day');
    } else if (pattern === 'allDay') base = P.allDay(noun);
    else if (pattern === 'showers') base = P.coming(P.showers(f.precip));
    else if (pattern === 'dryThenWet') {
      base = prec === 'part' && onset < 12 ? P.wetFrom(noun, when(onset)) : P.dryUntil(when(onset), noun);
    } else if (pattern === 'wetThenDry') {
      base = prec === 'part' && end < 12 ? P.spellPart(noun, onset) : P.wetThenDry(noun, when(end));
    } else {
      const [a, b] = spells[0];
      base = prec === 'hour' && b + 1 - a >= 2 ? P.spell(noun, P.clock(a), P.clock(b + 1)) : P.spellPart(noun, Math.round((a + b) / 2));
    }
    /* Only wind earns a suffix. Temperature is always in the detail line, and "rain, and freezing" reads like a verdict. */
    const suffix = f.force >= 5 && windAdj ? P.suffixWind(windAdj) : '';
    headline = suffix ? `${base.slice(0, -1)}${suffix}.` : base;
    tone = f.force >= 6 || intensity >= 2 || f.precip === 'snow' ? 'rough' : pattern === 'allDay' || f.wetHours >= 9 ? 'wet' : 'changeable';
  }

  /* Detail: temperatures, then the single most useful second fact. */
  const sentences: string[] = [P.range(f.hiC, f.loC)];
  const fogLine =
    f.fogHours > 0 && f.fogHours < 8 && f.fogEnd !== null && input.lead <= 1
      ? prec === 'hour'
        ? P.fogUntil(P.clock(f.fogEnd))
        : P.fogIn(Math.max(6, f.fogEnd - 1))
      : null;

  /* Visibility alone is a weak forecast: today and tomorrow only, and in plain words. */
  const visLine =
    f.poorVisHours > 0 && input.lead <= 1 && f.poorVisEnd !== null
      ? f.poorVisHours >= 8 ? P.poorVisAllDay : P.poorVisUntil(P.clock(f.poorVisEnd))
      : null;

  const gust = f.gustKmh >= 50 && prec === 'hour' ? P.gusting(f.gustKmh) : '';
  const windLine = () => {
    if (f.force <= 2) return P.lightWinds;
    if (prec === 'hour') return P.windPeak(f.force, P.clock(f.forceHour), land[f.force], gust);
    if (prec === 'part') return P.windPeakPart(f.force, f.forceHour, land[f.force], gust);
    return P.windPeakDay(f.force, land[f.force], gust);
  };

  if (isWet && f.precip === 'rain' && f.totalMM >= 1 && prec !== 'day') {
    const peakH = f.peakHour;
    /* "Heaviest in the afternoon" says nothing on a day that is wet from end to end. */
    const skipPeak = peakH === null || (pattern === 'allDay' && prec === 'part');
    const tail = skipPeak ? '.' : prec === 'hour' ? P.heaviestAt(P.clock(peakH)) : P.heaviestIn(peakH);
    sentences.push(`${P.total(f.totalMM)}${tail}`);
    rules.push('detail:rain');
  } else if (isWet && f.precip === 'rain' && f.totalMM >= 1) {
    sentences.push(`${P.total(f.totalMM)}.`);
    rules.push('detail:rain');
  } else if (pattern === 'mostlyDry' && f.peakHour !== null && prec !== 'day') {
    sentences.push(prec === 'hour' ? P.spotAt(P.clock(f.peakHour)) : P.spotIn(f.peakHour));
    rules.push('detail:spot');
  } else if (fogLine) {
    sentences.push(fogLine);
    rules.push('detail:fog');
  } else if (visLine) {
    sentences.push(visLine);
    rules.push('detail:visibility');
  } else {
    sentences.push(windLine());
    rules.push('detail:wind');
  }

  return { headline, detail: sentences.join(' '), tone, rules, facts: f };
}
