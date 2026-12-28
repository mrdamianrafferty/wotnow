/**
 * Wevva and Grow Daisy on /admin/apps: they have no metrics endpoint, so Go
 * Daisy's project gathers their figures, and must never mix them with its own.
 */

import { render, within } from '@testing-library/react';
import { FamilyDashboard } from '@/components/admin/FamilyDashboard';
import { deriveAttention } from '../attention';
import { gatheredEnv, metricsApp } from '../app-identity';
import { FAMILY_APPS, familyTotals, listingWaiting, type AppSnapshot } from '../family';
import { fetchAppSnapshot } from '../family-fetch';
import { sampleFamilySummary } from '../family-sample';
import { fetchVercelPart } from '../vercel-analytics';
import { fetchAppleDay, getAppleConfig } from '@/lib/store-stats/apple';
import { fetchListingForApp, NoReportRequestError } from '@/lib/store-stats/apple-analytics';
import { fetchGoogleMonths } from '@/lib/store-stats/google';
import { GATHERED_MIN_DAYS, syncStoreStats } from '@/lib/store-stats/sync';

const mockEq = jest.fn();
const mockUpsert = jest.fn();
jest.mock('@/lib/supabase/serverClient', () => ({
  getSupabaseServerClient: () => ({
    from: (table: string) => {
      const q = {
        select: () => q,
        gte: () => q,
        eq: (_: string, id: string) => {
          mockEq(table, id);
          return q;
        },
        limit: async () => ({ data: [], error: null }),
        upsert: async (rows: unknown[]) => {
          mockUpsert(table, rows);
          return { error: null };
        },
      };
      return q;
    },
  }),
}));
jest.mock('@/lib/google/service-account-token', () => ({
  decodeServiceAccountKey: () => ({ clientEmail: 'sa@x', privateKey: 'k' }),
  getServiceAccountToken: async () => 'token',
}));
jest.mock('@/lib/store-stats/apple', () => ({ ...jest.requireActual('@/lib/store-stats/apple'), createAppleToken: () => 't', fetchAppleDay: jest.fn() }));
jest.mock('@/lib/store-stats/google', () => ({ ...jest.requireActual('@/lib/store-stats/google'), fetchGoogleMonths: jest.fn() }));
jest.mock('@/lib/store-stats/apple-analytics', () => ({ ...jest.requireActual('@/lib/store-stats/apple-analytics'), fetchListingForApp: jest.fn() }));
jest.mock('@/lib/store-stats/finance-sync', () => ({ FINANCE_PERIODS: 4, syncFinance: async () => ({ configured: false }) }));

const wevva = FAMILY_APPS.find((a) => a.id === 'wevva')!;
const now = new Date('2026-12-28T09:00:00Z');
const APPLE = { APP_STORE_CONNECT_KEY_ID: 'k', APP_STORE_CONNECT_ISSUER_ID: 'i', APP_STORE_CONNECT_PRIVATE_KEY: 'BEGIN PRIVATE KEY', APP_STORE_VENDOR_NUMBER: 'v' };

beforeEach(() => jest.clearAllMocks());

it('asks the shared accounts for Wevva even where Go Daisy’s own ids are set', () => {
  const env = gatheredEnv('wevva', { ...APPLE, APP_STORE_APP_ID: '6755695873', GOOGLE_PLAY_PACKAGE_NAME: 'io.godaisy.app', GA_PROPERTY_ID: '1' });
  expect(metricsApp(env).playPackage).toBe('io.godaisy.wevva');
  expect(getAppleConfig(env)?.appId).toBe('6850790105');
  expect(env).toMatchObject({ GOOGLE_PLAY_PACKAGE_NAME: undefined, GA_PROPERTY_ID: '571375322' });
});

describe('its snapshot', () => {
  const realFetch = global.fetch;
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  beforeEach(() => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 's';
  });
  afterEach(() => {
    global.fetch = realFetch;
    if (service === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = service;
  });

  it('is gathered here, from Wevva’s rows and GA4 property, and says who needs access', async () => {
    const ga4 = jest.fn(async (_url: string) => ({ ok: false, status: 403, text: async () => '' }));
    global.fetch = ga4 as unknown as typeof fetch;
    const s = await fetchAppSnapshot(wevva, { ...APPLE, GOOGLE_ANALYTICS_CREDENTIALS: 'x' }, jest.fn());
    expect(s.status).toBe('ok');
    expect(mockEq.mock.calls).toEqual(expect.arrayContaining([['store_stats_daily', 'wevva'], ['app_store_listing_daily', 'wevva']]));
    expect(mockEq.mock.calls.every(([, id]) => id === 'wevva')).toBe(true);
    expect(ga4.mock.calls.every(([url]) => url.includes('/properties/571375322:'))).toBe(true);
    expect(s.analytics).toMatchObject({ state: 'not_configured', note: expect.stringContaining('Viewer on the Wevva GA4 property') });
    expect(s.revenue).toMatchObject({ state: 'ok', data: { source: 'none' } });
  });

  it('does the same for Grow Daisy, with its own revenue, and asks its old address nothing', async () => {
    const asked: string[] = [];
    global.fetch = jest.fn(async (url: string) => {
      asked.push(decodeURIComponent(String(url)));
      return { ok: false, status: 403, text: async () => '', clone: () => ({ text: async () => '' }) };
    }) as unknown as typeof fetch;
    const sibling = jest.fn();
    const grow = FAMILY_APPS.find((a) => a.id === 'growdaisy')!;
    const s = await fetchAppSnapshot(grow, { ...APPLE, GOOGLE_ANALYTICS_CREDENTIALS: 'x', REVENUECAT_METRICS_API_KEY: 'k', REVENUECAT_APP_ID: 'app7b23f455ba', METRICS_GROWDAISY_URL: 'https://x.test', METRICS_GROWDAISY_TOKEN: 't' }, sibling);
    expect(s.status).toBe('ok');
    expect(sibling).not.toHaveBeenCalled();
    expect(mockEq.mock.calls.every(([, id]) => id === 'grow_daisy')).toBe(true);
    expect(asked.filter((u) => u.includes('analyticsdata')).every((u) => u.includes('/properties/544093194:'))).toBe(true);
    const charts = asked.filter((u) => u.includes('revenuecat'));
    expect(charts.length).toBeGreaterThan(0);
    expect(charts.every((u) => u.includes('appb6332dd627'))).toBe(true);
  });
});

it('counts app openings apart from visits to the site', async () => {
  const filters: (string | null)[] = [];
  const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
  const impl = (async (input: string) => {
    const url = new URL(input);
    const f = url.searchParams.get('filter');
    if (url.pathname.startsWith('/v9/')) return json({ id: 'prj_w' });
    filters.push(f);
    if (!url.pathname.endsWith('/count')) return json({ data: [] });
    const n = f?.startsWith("startswith(requestPath,'/app/ios'") ? 178 : f?.startsWith("startswith(requestPath,'/app/android'") ? 319 : 60;
    return json({ data: { visitors: 5, pageviews: n } });
  }) as unknown as typeof fetch;
  const part = await fetchVercelPart(wevva, { VERCEL_ANALYTICS_TOKEN: 't' }, impl, now);
  expect(part).toMatchObject({ state: 'ok', data: { pageviews: { value: 60 }, openings: { ios: { opens: { value: 178 }, devices: 5 }, android: { opens: { value: 319 } } } } });
  // Nothing is asked of the whole project, where the two would be mixed
  expect(filters.every((f) => f !== null)).toBe(true);
});

describe('the daily sync', () => {
  const env = { ...APPLE, GOOGLE_PLAY_REPORTS_CREDENTIALS: 'x', GOOGLE_PLAY_REPORTS_BUCKET: 'b' };
  const row = (platform: string) => ({ stat_date: '2026-12-25', platform, country: 'GB', downloads: 1, redownloads: 0, uninstalls: 0 });
  beforeEach(() => {
    (fetchAppleDay as jest.Mock).mockImplementation(async (c: { appId: string }) => [{ ...row('ios'), downloads: c.appId === '6850790105' ? 2 : 1 }]);
    (fetchGoogleMonths as jest.Mock).mockImplementation(async (c: { packageName: string }) => (c.packageName === 'io.godaisy.wevva' ? [row('android')] : []));
    (fetchListingForApp as jest.Mock).mockImplementation(async (id: string) => {
      if (id === '6850790105') throw new NoReportRequestError('none');
      return { rows: [] };
    });
  });

  it('stores each app’s rows under its own id, and a missing report request is not a failure', async () => {
    const r = await syncStoreStats(1, 4, env);
    const stored = mockUpsert.mock.calls.flatMap(([, rows]) => rows as { app_id: string; platform: string; downloads: number }[]);
    expect(stored.filter((x) => x.app_id === 'go_daisy').every((x) => x.platform === 'ios' && x.downloads === 1)).toBe(true);
    expect(stored.filter((x) => x.app_id === 'wevva' && x.platform === 'ios')).toHaveLength(GATHERED_MIN_DAYS);
    expect(stored.filter((x) => x.app_id === 'wevva' && x.platform === 'ios').every((x) => x.downloads === 2)).toBe(true);
    expect(r.gathered?.wevva.listing).toEqual({ configured: false, rows: 0 });
  });

  it('leaves the gathered apps to Go Daisy’s project', async () => {
    expect((await syncStoreStats(1, 4, { ...env, METRICS_APP_ID: 'grow_daisy' })).gathered).toBeUndefined();
  });
});

describe('on the page', () => {
  const summary = () => sampleFamilySummary(new Date('2026-10-28T09:00:00Z'), { withVercel: true, withPlay: true });

  it('shows its openings, and no error tracking or revenue as facts rather than gaps', () => {
    const data = summary();
    render(<FamilyDashboard data={data} />);
    const card = within(document.getElementById('app-wevva-card')!);
    expect(card.getByText('App openings, 7 days')).toBeInTheDocument();
    expect(card.getByText('190')).toBeInTheDocument();
    expect(card.getByText('No revenue — free app')).toBeInTheDocument();
    expect(card.getByText('not tracked')).toBeInTheDocument();
    expect(card.getByText(/one-off report request/)).toBeInTheDocument();
    expect(listingWaiting(data.apps.find((a) => a.id === 'wevva')!.storeListing)).toBe(false);
    expect(deriveAttention(data).filter((i) => i.apps.includes('wevva'))).toEqual([]);
  });

  it('counts people in the apps before calling Vercel’s script missing', () => {
    const data = summary();
    const edit = (a: AppSnapshot, openings: boolean): AppSnapshot => {
      if (a.id !== 'wevva' || a.vercel?.state !== 'ok' || a.analytics.state !== 'ok') return a;
      const users = { ...a.analytics.data.activeUsers!, value: 200 };
      return { ...a, analytics: { state: 'ok', data: { ...a.analytics.data, activeUsers: users } }, vercel: { state: 'ok', data: { ...a.vercel.data, openings: openings ? a.vercel.data.openings : undefined } } };
    };
    const rules = (openings: boolean) => {
      const apps = data.apps.map((a) => edit(a, openings));
      return deriveAttention({ ...data, apps, totals: familyTotals(apps) }).filter((i) => i.apps.includes('wevva')).map((i) => i.rule);
    };
    expect(rules(false)).toContain('analytics_disagree');
    expect(rules(true)).not.toContain('analytics_disagree');
  });
});
