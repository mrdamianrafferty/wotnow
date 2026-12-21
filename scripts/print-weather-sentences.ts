/**
 * Print a week of weather sentences for real places, next to the numbers they came from, and READ them.
 *
 * Same job as `print-calls.ts`: the sentences are the product, no unit test will tell you whether they
 * are any good, so the loop is run it, read it, tune `lib/godaisy/weather/sentence.ts`, run it again.
 *
 *   npx tsx scripts/print-weather-sentences.ts
 *   npx tsx scripts/print-weather-sentences.ts --place=Reykjavik --lang=es
 *   npx tsx scripts/print-weather-sentences.ts --days=3
 *
 * Uses the free Open-Meteo forecast endpoint directly (coordinates only, no key, no account data) so it
 * needs no env. The adapter below is the only place that knows Open-Meteo's field names and units.
 */
import { daySentence, type HourPoint, type WeatherLang } from '../lib/godaisy/weather/sentence';

const ARGS = process.argv.slice(2);
const flag = (n: string, d: string) => (ARGS.find((a) => a.startsWith(`--${n}=`)) || `--${n}=${d}`).split('=')[1];
const DAYS = Math.min(7, Number(flag('days', '7')));
const LANG = flag('lang', 'en') as WeatherLang;
const ONLY = flag('place', '').toLowerCase();

const PLACES: Array<[string, number, number]> = [
  ['Oviedo', 43.36, -5.85], ['Manchester', 53.48, -2.24], ['Edinburgh', 55.95, -3.19], ['Dublin', 53.35, -6.26],
  ['Reykjavik', 64.15, -21.94], ['Tromso', 69.65, 18.96], ['Seville', 37.39, -5.98], ['Dubai', 25.2, 55.27],
  ['Singapore', 1.35, 103.82], ['Sydney', -33.87, 151.21], ['Denver', 39.74, -104.99], ['Cape Town', -33.92, 18.42],
  ['Madrid', 40.42, -3.7], ['Bilbao', 43.26, -2.93],
];

interface OM {
  hourly: {
    time: string[]; temperature_2m: number[]; precipitation: number[]; wind_speed_10m: number[]; wind_gusts_10m: number[];
    cloud_cover: number[]; visibility: number[]; weather_code: number[];
  };
}

async function load(lat: number, lon: number): Promise<OM> {
  const q = new URLSearchParams({
    latitude: String(lat), longitude: String(lon), timezone: 'auto', forecast_days: '7',
    hourly: 'temperature_2m,precipitation,wind_speed_10m,wind_gusts_10m,cloud_cover,visibility,weather_code',
    wind_speed_unit: 'kmh',
  });
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`);
  if (!r.ok) throw new Error(`open-meteo ${r.status}`);
  return r.json() as Promise<OM>;
}

/** Open-Meteo hourly arrays → one `HourPoint[]` per local day. Times are local ("2026-12-21T14:00"). */
function byDay(d: OM): Array<{ date: string; hours: HourPoint[] }> {
  const days = new Map<string, HourPoint[]>();
  d.hourly.time.forEach((t, i) => {
    const date = t.slice(0, 10);
    const list = days.get(date) ?? [];
    list.push({
      hour: Number(t.slice(11, 13)),
      tempC: d.hourly.temperature_2m[i],
      windKmh: d.hourly.wind_speed_10m[i],
      gustKmh: d.hourly.wind_gusts_10m[i],
      precipMM: d.hourly.precipitation[i],
      weatherCode: d.hourly.weather_code[i],
      cloudPct: d.hourly.cloud_cover[i],
      visibilityKm: d.hourly.visibility[i] / 1000, // Open-Meteo gives metres
    });
    days.set(date, list);
  });
  return [...days].map(([date, hours]) => ({ date, hours }));
}

(async () => {
  let n = 0;
  for (const [name, lat, lon] of PLACES) {
    if (ONLY && !name.toLowerCase().includes(ONLY)) continue;
    const forecast = byDay(await load(lat, lon));
    console.log(`\n=== ${name} ===`);
    forecast.slice(0, DAYS).forEach(({ date, hours }, lead) => {
      const s = daySentence({ hours, lead }, LANG);
      if (!s) { console.log(`${date} +${lead}  (no sentence: thin data)`); return; }
      const f = s.facts;
      const nums = `hi ${f.hiC} lo ${f.loC} | ${f.totalMM.toFixed(1)}mm/${f.wetHours}h | F${f.force} | cloud ${f.cloudPct === null ? '-' : Math.round(f.cloudPct)}`;
      console.log(`${date} +${lead}  ${s.headline}  ${s.detail}`);
      console.log(`            [${s.tone}] ${nums}  {${s.rules.filter((r) => !r.startsWith('precision') && !r.startsWith('wind:') && !r.startsWith('temp:')).join(' ')}}`);
      n++;
    });
  }
  console.log(`\n${n} sentences`);
})();
