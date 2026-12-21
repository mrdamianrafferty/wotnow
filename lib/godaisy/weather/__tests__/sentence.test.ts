/**
 * The weather sentence has to keep five promises (see the module header).
 * These tests are those promises, written down so they can fail.
 */
import { analyse, daySentence, precisionFor, windForce, type DayInput, type HourPoint, type WeatherLang } from '../sentence';
import { beaufort } from '@/lib/godaisy/conditions/drawn';

/** A full waking day, 0–23, every hour the same unless overridden. */
function day(over: Partial<HourPoint> | ((h: number) => Partial<HourPoint>) = {}, lead = 0): DayInput {
  const hours: HourPoint[] = [];
  for (let hour = 0; hour < 24; hour++) {
    const o = typeof over === 'function' ? over(hour) : over;
    hours.push({ hour, tempC: 12, windKmh: 8, precipMM: 0, cloudPct: 10, ...o });
  }
  return { hours, lead };
}

const text = (s: ReturnType<typeof daySentence>) => `${s?.headline} ${s?.detail}`;

describe('weather sentence', () => {
  describe('rule 3: no data, no sentence', () => {
    it('returns null when too few waking hours exist', () => {
      const d = day();
      d.hours = d.hours.filter((h) => h.hour < 14);
      expect(daySentence(d)).toBeNull();
    });

    it('ignores hours with non-finite readings instead of guessing', () => {
      const d = day((h) => (h >= 8 && h <= 16 ? { tempC: NaN } : {}));
      expect(daySentence(d)).toBeNull();
    });

    it('returns a sentence at exactly the minimum', () => {
      const d = day();
      d.hours = d.hours.filter((h) => h.hour >= 6 && h.hour <= 19);
      expect(daySentence(d)).not.toBeNull();
    });
  });

  describe('the shape of a day', () => {
    it('dry, sunny, warm', () => {
      const s = daySentence(day({ tempC: 19, cloudPct: 8 }))!;
      expect(s.headline).toBe('Dry, sunny and warm.');
      expect(s.detail).toBe('High 19°C, low 19°C. Light winds.');
      expect(s.tone).toBe('settled');
    });

    it('dry until the rain arrives', () => {
      const s = daySentence(day((h) => (h >= 15 ? { precipMM: 1.5 } : {})))!;
      expect(s.headline).toBe('Dry until 3pm, then rain.');
      expect(s.detail).toContain('mm in all');
    });

    it('wet then clearing', () => {
      const s = daySentence(day((h) => (h >= 6 && h <= 11 ? { precipMM: 1.2 } : {})))!;
      expect(s.headline).toBe('Rain until noon, then dry.');
    });

    it('a single spell in the middle of the day', () => {
      const s = daySentence(day((h) => (h >= 13 && h <= 15 ? { precipMM: 2 } : {})))!;
      expect(s.headline).toBe('Rain between 1pm and 4pm.');
    });

    it('showers coming and going', () => {
      const s = daySentence(day((h) => ([8, 9, 13, 14, 18, 19].includes(h) ? { precipMM: 0.8 } : {})))!;
      expect(s.headline).toBe('Showers coming and going.');
    });

    it('rain all day', () => {
      const s = daySentence(day({ precipMM: 0.6 }))!;
      expect(s.headline).toBe('Rain all day.');
    });

    it('a spot of rain stays an adjective, with the spot in the detail', () => {
      const s = daySentence(day((h) => (h === 16 ? { precipMM: 0.4 } : {}), 0))!;
      expect(s.headline.startsWith('Mostly dry')).toBe(true);
      expect(s.detail).toContain('A spot of rain around 4pm.');
    });

    it('headlines fog only when the weather code says fog', () => {
      const foggy = daySentence(day({ weatherCode: 45, visibilityKm: 0.2 }))!;
      expect(foggy.headline).toBe('Foggy all day.');
    });

    it('does not headline fog more than a day ahead', () => {
      const s = daySentence(day({ weatherCode: 45, visibilityKm: 0.2 }, 3))!;
      expect(`${s.headline} ${s.detail}`).not.toMatch(/fog/i);
    });

    it('never headlines fog off a visibility reading alone, and says so plainly', () => {
      const s = daySentence(day({ visibilityKm: 0.3, cloudPct: 100 }))!;
      expect(s.headline).not.toMatch(/fog/i);
      expect(s.detail).toContain('Poor visibility all day.');
    });

    it('does not mention visibility at all beyond tomorrow', () => {
      const s = daySentence(day({ visibilityKm: 0.3, cloudPct: 100 }, 3))!;
      expect(`${s.headline} ${s.detail}`).not.toMatch(/visibility/i);
    });

    it('says snow when the wet hours are snow', () => {
      const s = daySentence(day({ precipMM: 0.8, weatherCode: 73, tempC: -2 }))!;
      expect(s.headline.toLowerCase()).toContain('snow');
      expect(s.tone).toBe('rough');
    });

    it('thunder wins over everything else', () => {
      const s = daySentence(day((h) => (h >= 14 && h <= 17 ? { precipMM: 3, weatherCode: 95 } : {})))!;
      expect(s.headline).toBe('Thunderstorms between 2pm and 6pm.');
      expect(s.tone).toBe('severe');
    });

    it('gale-force wind names the force and the day', () => {
      const s = daySentence(day((h) => ({ windKmh: h === 14 ? 80 : 30 })))!;
      expect(s.headline).toBe('Gale-force wind.');
      expect(s.tone).toBe('severe');
    });

    it('wind is a suffix on a wet day, not a second headline', () => {
      const s = daySentence(day((h) => ({ precipMM: 0.6, windKmh: h === 14 ? 33 : 20 })))!;
      expect(s.headline).toBe('Rain all day, and windy.');
    });

    it('reuses the app\'s own Beaufort wording', () => {
      const s = daySentence(day((h) => ({ windKmh: h === 13 ? 16 : 8 })))!;
      expect(s.detail).toContain('At its windiest, force 3 around 1pm: leaves and twigs move.');
    });
  });

  describe('rule 2: precision follows confidence', () => {
    const rainFrom3 = (lead: number) => daySentence(day((h) => (h >= 15 ? { precipMM: 1.5 } : {}), lead))!;

    it('names the hour today and tomorrow', () => {
      expect(precisionFor(0)).toBe('hour');
      expect(precisionFor(1)).toBe('hour');
      expect(rainFrom3(1).headline).toBe('Dry until 3pm, then rain.');
    });

    it('names only the part of the day two to three days out', () => {
      expect(precisionFor(2)).toBe('part');
      expect(rainFrom3(3).headline).toBe('Dry until the afternoon, then rain.');
      expect(rainFrom3(3).headline).not.toMatch(/\d(am|pm)/);
    });

    it('names only wet or dry four or more days out', () => {
      expect(precisionFor(4)).toBe('day');
      const s = daySentence(day((h) => (h >= 15 ? { precipMM: 0.6 } : {}), 5))!;
      expect(s.headline).toBe('Some rain.');
      expect(rainFrom3(5).headline).toBe('A wet day.');
      expect(`${s.headline} ${s.detail}`).not.toMatch(/\d(am|pm)/);
      expect(s.detail).not.toContain('heaviest');
    });

    it('never names an hour in a far-off wind line', () => {
      const s = daySentence(day((h) => ({ windKmh: h === 13 ? 30 : 8 }), 5))!;
      expect(s.detail).toContain('Up to force 5');
      expect(s.detail).not.toContain('1pm');
    });
  });

  describe('rule 1 and 5: describe never advise; one clause; plain punctuation', () => {
    /** Words that turn a description into advice or a verdict. */
    const ADVICE = /\b(go|should|best|good|bad|great|perfect|ideal|nice|lovely|enjoy|avoid|stay|sit out|must|worth|take an umbrella|bring|wear|cancel)\b/i;
    const ADVICE_ES = /\b(ve|vete|debes|mejor|bueno|buena|malo|mala|perfecto|ideal|disfruta|evita|quédate|lleva|ponte|cancela)\b/i;

    /** A grid wide enough to hit every branch: rain shapes × wind × temperature × cloud × lead. */
    function grid(): DayInput[] {
      const rains: Array<(h: number) => number> = [
        () => 0, (h) => (h === 16 ? 0.4 : 0), (h) => (h >= 15 ? 1.5 : 0), (h) => (h <= 11 ? 1.2 : 0),
        (h) => (h >= 13 && h <= 15 ? 2 : 0), (h) => ([8, 9, 13, 14, 18, 19].includes(h) ? 0.8 : 0), () => 0.6,
        (h) => (h >= 7 ? 5 : 0), () => 9,
      ];
      const winds = [3, 14, 24, 35, 45, 58, 70, 95, 125];
      const temps = [-6, 2, 8, 13, 19, 26, 34];
      const clouds = [0, 30, 60, 95];
      const codes: Array<number | undefined> = [undefined, 73, 95, 45];
      const out: DayInput[] = [];
      for (const r of rains) for (const w of winds) for (const t of temps) for (const c of clouds) for (const code of codes) for (const lead of [0, 2, 5]) {
        out.push(day((h) => ({ precipMM: r(h), windKmh: h === 13 ? w : Math.min(w, 10), tempC: t, cloudPct: c, weatherCode: code, visibilityKm: code === 45 ? 0.4 : 10 }), lead));
      }
      return out;
    }

    const langs: WeatherLang[] = ['en', 'es'];
    it.each(langs)('every sentence in the grid is clean (%s)', (lang) => {
      const all = grid();
      expect(all.length).toBeGreaterThan(5000);
      for (const d of all) {
        const s = daySentence(d, lang);
        expect(s).not.toBeNull();
        const { headline, detail } = s!;
        // One clause, one full stop.
        expect(headline.endsWith('.')).toBe(true);
        expect(headline.slice(0, -1)).not.toMatch(/[.!?]/);
        // At most two sentences of detail.
        expect(detail.split(/\.\s+/).length).toBeLessThanOrEqual(2);
        // Plain punctuation, no emoji, no unfilled template.
        expect(headline + detail).not.toMatch(/[!?]|undefined|NaN|\{|\}|null/);
        expect(headline + detail).not.toMatch(/\p{Extended_Pictographic}/u);
        // No advice.
        expect(headline + detail).not.toMatch(lang === 'en' ? ADVICE : ADVICE_ES);
        // Capitalised.
        expect(headline[0]).toBe(headline[0].toUpperCase());
      }
    });
  });

  describe('Spanish', () => {
    it('says the same things in Spanish', () => {
      expect(daySentence(day({ tempC: 19, cloudPct: 8 }), 'es')!.headline).toBe('Seco, soleado y cálido.');
      expect(daySentence(day((h) => (h >= 15 ? { precipMM: 1.5 } : {})), 'es')!.headline).toBe('Seco hasta las 15:00, luego lluvia.');
      expect(daySentence(day((h) => (h >= 15 ? { precipMM: 1.5 } : {}), 3), 'es')!.headline).toBe('Seco hasta la tarde, luego lluvia.');
      expect(daySentence(day({ precipMM: 0.6 }), 'es')!.headline).toBe('Lluvia todo el día.');
    });

    it('uses the app\'s own Spanish Beaufort wording', () => {
      const s = daySentence(day((h) => ({ windKmh: h === 13 ? 16 : 8 })), 'es')!;
      expect(s.detail).toContain('se mueven hojas y ramitas');
    });
  });

  describe('plumbing', () => {
    it('keeps its Beaufort table in step with the conditions page', () => {
      for (let k = 0; k <= 140; k++) expect(windForce(k)).toBe(beaufort(k));
    });

    it('reports the facts it based the sentence on', () => {
      const f = analyse(day((h) => (h >= 15 ? { precipMM: 1.5, tempC: 14 } : { tempC: 14 })))!;
      expect(f.spells).toEqual([[15, 22]]);
      expect(f.wetHours).toBe(8);
    });
  });
});
