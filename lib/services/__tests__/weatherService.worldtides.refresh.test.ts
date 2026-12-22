// lib/services/__tests__/weatherService.worldtides.refresh.test.ts

/**
 * fetchWorldTides fetch-ahead mode (options.refreshDays).
 * Ported from godaisy-core PR #197. The existing worldtides suite never exercises the
 * cache, so the cache-hit path, which is the part that saves credits, is covered here.
 */

import { fetchWorldTides } from '../weatherService';

global.fetch = jest.fn();

jest.mock('../../monitoring/weatherMetrics', () => ({
  monitoredFetch: jest.fn(async (_p: string, _e: string, url: string, options?: RequestInit) => global.fetch(url, options)),
  weatherMetrics: { start: jest.fn(() => ({ success: jest.fn(), failure: jest.fn() })) },
}));

type Call = [string, ...unknown[]];
const calls: Call[] = [];
let cachedRow: unknown = null;
let upserted: Array<Record<string, unknown>> = [];

jest.mock('../../supabase/serverClient', () => ({
  getSupabaseServerClient: () => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'gte', 'order', 'limit']) {
      q[m] = (...a: unknown[]) => { calls.push([m, ...a]); return q; };
    }
    q.maybeSingle = async () => ({ data: cachedRow, error: null });
    q.upsert = async (row: Record<string, unknown>) => { upserted.push(row); return { error: null }; };
    return { from: () => q };
  },
}));

const DAY = 86400;
const nowSec = () => Math.floor(Date.now() / 1000);
const ext = (offsetSec: number, type: 'High' | 'Low') => ({
  dt: nowSec() + offsetSec, date: new Date((nowSec() + offsetSec) * 1000).toISOString(), height: 3, type,
});

describe('fetchWorldTides refreshDays', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    calls.length = 0; upserted = []; cachedRow = null;
    process.env.WORLDTIDES_API_KEY = 'test-worldtides-key';
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true, status: 200,
      json: async () => ({ status: 200, extremes: [ext(3600, 'High'), ext(DAY, 'Low')], datum: 'CD' }),
    });
  });
  afterEach(() => { delete process.env.WORLDTIDES_API_KEY; });

  it('default mode is unchanged: same-day row, 7 days, 24h life', async () => {
    await fetchWorldTides(50, -5, 7);
    expect(calls).toContainEqual(['eq', 'days', 7]);
    expect(calls.some(c => c[0] === 'eq' && c[1] === 'start_date')).toBe(true);
    expect(calls.some(c => c[0] === 'gte' && c[1] === 'start_date')).toBe(false);
    const url = new URL((global.fetch as jest.Mock).mock.calls[0][0] as string);
    expect(url.searchParams.get('length')).toBe(String(7 * DAY));
    expect(upserted[0].days).toBe(7);
    const life = new Date(upserted[0].expires_at as string).getTime() - Date.now();
    expect(life).toBeGreaterThan(23.9 * 3600 * 1000);
    expect(life).toBeLessThan(24.1 * 3600 * 1000);
  });

  it('fetch-ahead mode buys 14 days once and keeps the row for 7 days', async () => {
    await fetchWorldTides(50, -5, 7, { refreshDays: 7 });
    expect(calls).toContainEqual(['eq', 'days', 14]);
    expect(calls.some(c => c[0] === 'gte' && c[1] === 'start_date')).toBe(true);
    expect(calls.some(c => c[0] === 'eq' && c[1] === 'start_date')).toBe(false);
    const url = new URL((global.fetch as jest.Mock).mock.calls[0][0] as string);
    expect(url.searchParams.get('length')).toBe(String(14 * DAY));
    expect(upserted[0].days).toBe(14);
    const life = new Date(upserted[0].expires_at as string).getTime() - Date.now();
    expect(life).toBeGreaterThan(6.9 * DAY * 1000);
    expect(life).toBeLessThan(7.1 * DAY * 1000);
  });

  it('serves a cached row without calling WorldTides and drops extremes already past', async () => {
    cachedRow = {
      extremes: [ext(-2 * DAY, 'High'), ext(-3600, 'Low'), ext(3600, 'High'), ext(5 * DAY, 'Low')],
      datum: 'CD',
      expires_at: new Date(Date.now() + 3 * DAY * 1000).toISOString(),
    };
    const out = await fetchWorldTides(50, -5, 7, { refreshDays: 7 });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(upserted).toHaveLength(0);
    expect(out?.extremes).toHaveLength(2);
    expect(out?.extremes.every(e => e.dt >= nowSec())).toBe(true);
  });

  it('ignores a negative or fractional refreshDays', async () => {
    await fetchWorldTides(50, -5, 7, { refreshDays: -3 });
    expect(calls).toContainEqual(['eq', 'days', 7]);
  });
});
