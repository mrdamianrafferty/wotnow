/**
 * Made-up responses from all eight apps, in the slightly different shapes
 * they really send, for previewing /admin/apps (`?sample=1`, development
 * only) and for the tests. They go through the same readers as live data.
 *
 * Shaped like a real week (late October 2026), so every attention rule has
 * something to say: Go Daisy's errors rising on one GA4 user, Findr's Sentry
 * not connected, Singapore traffic with no Singapore downloads, no Android
 * rows anywhere.
 */

import { utcDay } from '@/lib/store-stats/summary';
import { summariseStoreListing, type ListingInput } from '@/lib/store-stats/listing-summary';
import { dashboardUrl } from './app-links';
import { FAMILY_APPS, LISTING_NO_REQUEST, familyTotals, readAppSummary, type AppSnapshot, type FamilyAppId, type FamilySummary, pctDelta, type Part, type PlayInstalls, type PlayListing, type PlayPart, type PlayRelease, type PlayReviews, withPlayDownloads, type TopIssuePart, type VercelCountry, type VercelPart, withAppleLifetime } from './family';

/** A WeekMetric with these weekly totals, spread over 14 days. */
function week(value: number, previous: number) {
  const spread = (total: number) => Array.from({ length: 7 }, (_, i) => Math.floor(total / 7) + (i < total % 7 ? 1 : 0));
  const daily = [...spread(previous), ...spread(value)];
  return { value, previous, delta: previous ? Math.round(((value - previous) / previous) * 100) : null, daily };
}

function platform(value: number, previous: number) {
  const w = week(value, previous);
  return {
    week: w.value,
    previousWeek: w.previous,
    delta: w.delta,
    sparkline: w.daily.map((downloads, i) => ({ date: `d${i}`, downloads })),
    total30d: Math.round(((value + previous) / 14) * 30),
  };
}

function downloads(ios: [number, number], countries30d: { country: string; downloads: number }[]) {
  return { state: 'ok', data: { ios: platform(...ios), android: platform(0, 0), hasData: true, latestDate: '2026-10-26', countries30d } };
}

function audience(now: Date, countries: [string | null, string, number][], devices: [number, number, number]) {
  return {
    state: 'ok',
    data: {
      window: { from: utcDay(now, 7), to: utcDay(now, 1) },
      countries: countries.map(([code, name, activeUsers]) => ({ code, name, activeUsers })),
      devices: [
        { category: 'desktop', activeUsers: devices[0] },
        { category: 'mobile', activeUsers: devices[1] },
        { category: 'tablet', activeUsers: devices[2] },
      ].filter((d) => d.activeUsers > 0),
      demographics: {
        available: false,
        age: [],
        gender: [],
        note: 'GA4 returned no age or gender rows: Google signals is off or the property is under its privacy thresholds.',
      },
    },
  };
}

const health = (value: number, previous: number, crashFreeRate: number | null) => ({
  state: 'ok',
  data: { errors: week(value, previous), crashFreeRate, topIssues: [{ id: 'a' }, { id: 'b' }] },
});

/**
 * A storeListing section as the apps send it: `views` and `downloads` per
 * day this window and the one before (split across `countries` by weight),
 * or, with `waiting`, the not-configured state every app is in until
 * Apple's first report instance lands (expected around 30 Oct 2026).
 */
function listing(now: Date, waiting: boolean, [views, downloads]: [number, number], [prevViews, prevDownloads]: [number, number], countries: [string, number][]) {
  if (waiting) return { state: 'not_configured', missing: [], hint: 'Apple credentials are set but no Analytics Reports instance has been synced yet.' };
  const weight = countries.reduce((a, [, w]) => a + w, 0);
  const rows: ListingInput[] = [];
  // Fractional daily rates carried forward, so 0.3 downloads a day still adds up to about 8 in 28 days
  const carry = new Map<string, [number, number]>();
  for (let back = 58; back >= 3; back--) {
    const [v, d] = back <= 30 ? [views, downloads] : [prevViews, prevDownloads];
    const wobble = 0.75 + ((back * 7) % 6) / 10;
    for (const [country, w] of countries) {
      const [cv, cd] = carry.get(country) ?? [0, 0];
      const nv = cv + v * wobble * (w / weight);
      const nd = cd + d * wobble * (w / weight);
      const pageViews = Math.floor(nv);
      const pageDownloads = Math.min(pageViews, Math.floor(nd));
      carry.set(country, [nv - pageViews, nd - pageDownloads]);
      rows.push({
        stat_date: utcDay(now, back),
        country,
        impressions: pageViews * 9,
        product_page_views: pageViews,
        first_time_downloads: pageDownloads + (back % 4 === 0 ? 1 : 0),
        product_page_downloads: pageDownloads,
      });
    }
  }
  return { state: 'ok', data: summariseStoreListing(rows, now) };
}

/** Raw bodies, keyed by app, as each endpoint returns them. `listingWaiting` puts every storeListing in its pre-report state. */
export function sampleFamilyBodies(now = new Date(), { listingWaiting = false }: { listingWaiting?: boolean } = {}): Record<FamilyAppId, unknown> {
  const generatedAt = now.toISOString();
  const ls = (cur: [number, number], prev: [number, number], countries: [string, number][]) => listing(now, listingWaiting, cur, prev, countries);
  return {
    godaisy: {
      app: 'go_daisy',
      generatedAt,
      storeDownloads: downloads(
        [0, 2],
        [
          { country: 'DE', downloads: 1 },
          { country: 'BR', downloads: 1 },
        ],
      ),
      storeListing: ls([2, 0.3], [2, 0.4], [['GB', 3], ['DE', 1]]),
      revenue: {
        state: 'ok',
        data: { source: 'revenuecat', currency: 'GBP', mrr: 0, revenue28d: 0, activeSubscriptions: 0, activeTrials: 0, newCustomers28d: 0 },
      },
      analytics: { state: 'ok', data: { activeUsers: week(1, 2), newUsers: week(1, 1), pageViews: week(3, 5) } },
      platformHealth: { state: 'ok', data: { errors: week(3539, 1843), crashFreeRate: null, topIssues: [{ id: 'a' }] } },
      audience: audience(now, [['US', 'United States', 1]], [1, 0, 0]),
    },
    risedaisy: {
      app: 'rise_daisy',
      generatedAt,
      storeDownloads: downloads(
        [2, 8],
        [
          { country: 'US', downloads: 6 },
          { country: 'FR', downloads: 5 },
          { country: 'GB', downloads: 5 },
          { country: 'CA', downloads: 4 },
          { country: 'CL', downloads: 2 },
          { country: 'DE', downloads: 2 },
          { country: 'BE', downloads: 1 },
        ],
      ),
      storeListing: ls([24, 3], [30, 3.2], [['GB', 4], ['US', 3], ['FR', 2], ['IE', 1]]),
      revenue: {
        state: 'ok',
        data: { source: 'revenuecat', currency: 'GBP', mrr: 7, revenue28d: 5, activeSubscriptions: 3, activeTrials: 0, newCustomers28d: 40 },
      },
      analytics: { state: 'ok', data: { activeUsers: week(1049, 1566), newUsers: week(900, 1300), pageViews: week(1529, 2210) } },
      platformHealth: health(1908, 1631, 100),
      audience: audience(
        now,
        [
          ['SG', 'Singapore', 663],
          ['GB', 'United Kingdom', 109],
          ['US', 'United States', 85],
          ['CA', 'Canada', 41],
          ['CN', 'China', 30],
          ['ES', 'Spain', 22],
          ['NL', 'Netherlands', 12],
          ['IE', 'Ireland', 9],
          [null, '(not set)', 6],
        ],
        [757, 282, 10],
      ),
      webRevenue: { state: 'ok', data: { activeSubscriptions: 1 } },
    },
    growdaisy: {
      app: 'grow_daisy',
      generatedAt,
      storeDownloads: downloads(
        [4, 3],
        [
          { country: 'GB', downloads: 9 },
          { country: 'IE', downloads: 3 },
          { country: 'FR', downloads: 1 },
        ],
      ),
      storeListing: ls([9, 1.6], [8, 1.1], [['GB', 5], ['IE', 2], ['FR', 1]]),
      revenue: {
        state: 'ok',
        data: { source: 'revenuecat', currency: 'GBP', mrr: 12.5, revenue28d: 18.97, activeSubscriptions: 4, activeTrials: 1, newCustomers28d: 20 },
      },
      analytics: { state: 'ok', data: { activeUsers: week(212, 240), pageViews: week(980, 1100) } },
      platformHealth: { state: 'not_configured', missing: [], hint: 'Grow Daisy has no error tracking of its own' },
      audience: audience(
        now,
        [
          ['GB', 'United Kingdom', 150],
          ['IE', 'Ireland', 31],
          ['FR', 'France', 12],
          ['US', 'United States', 9],
        ],
        [70, 136, 6],
      ),
      webRevenue: {
        state: 'ok',
        data: { activeSubscriptions: 2, trialing: 0, cancellingAtPeriodEnd: 0, new28d: 1, mrrByCurrency: [{ currency: 'GBP', mrr: 6.99, subscriptions: 2 }] },
      },
    },
    hungerford: {
      app: 'hungerford',
      generatedAt,
      storeDownloads: {
        state: 'ok',
        data: {
          ios: platform(2, 1),
          android: { available: false, reason: 'No Android app' },
          configured: { ios: true },
          hasData: true,
          latestDate: '2026-10-26',
          countries30d: [{ country: 'GB', downloads: 6 }],
        },
      },
      storeListing: ls([3, 1.1], [3, 1], [['GB', 1]]),
      revenue: { state: 'ok', data: { source: 'none', note: 'Private club app: no revenue.' } },
      analytics: { state: 'ok', data: { activeUsers: week(48, 41), pageViews: week(410, 380) } },
      platformHealth: { state: 'ok', data: { errors: week(12, 9), crashFreeRate: null, topIssues: [] } },
      audience: audience(
        now,
        [
          ['GB', 'United Kingdom', 46],
          ['IE', 'Ireland', 2],
        ],
        [20, 27, 1],
      ),
      club: {
        members: { total: 212, byStatus: [{ status: 'full', count: 180 }] },
        week: { from: '2026-10-20', to: '2026-10-26' },
        catchEntries7d: 37,
        fishLogged7d: 52,
        trips7d: 41,
        blankTrips7d: 9,
      },
    },
    findr: {
      app: 'findr',
      generatedAt,
      storeDownloads: downloads(
        [3, 0],
        [
          { country: 'FR', downloads: 3 },
          { country: 'GB', downloads: 2 },
          { country: 'BR', downloads: 1 },
        ],
      ),
      storeListing: ls([6, 0.5], [4, 0.4], [['FR', 2], ['GB', 1]]),
      revenue: {
        state: 'ok',
        data: { source: 'revenuecat', currency: 'EUR', mrr: 0, revenue28d: 0, activeSubscriptions: 0, activeTrials: 0, newCustomers28d: 2 },
      },
      analytics: { state: 'ok', data: { activeUsers: week(34, 30), pageViews: week(95, 80) } },
      platformHealth: { state: 'error', message: 'Sentry 404: project “findr” not found' },
      audience: audience(
        now,
        [
          ['SG', 'Singapore', 19],
          ['GB', 'United Kingdom', 4],
          ['DE', 'Germany', 3],
          ['CN', 'China', 2],
        ],
        [25, 8, 1],
      ),
    },
    flycast: {
      app: { id: 'fly_cast', name: 'Fly Cast' },
      generatedAt,
      storeDownloads: {
        state: 'ok',
        data: {
          ios: platform(1, 2),
          android: platform(0, 0),
          hasData: true,
          latestDate: '2026-10-26',
          configured: { ios: true, android: true },
          countries30d: [
            { country: 'US', downloads: 2 },
            { country: 'CL', downloads: 1 },
            { country: 'HU', downloads: 1 },
          ],
        },
      },
      storeListing: ls([4, 0.4], [5, 0.3], [['US', 2], ['GB', 1]]),
      revenue: {
        state: 'ok',
        data: { source: 'revenuecat', currency: 'GBP', mrr: 0, revenue28d: 0, activeSubscriptions: 0, activeTrials: 0, newCustomers28d: 3, activeUsers28d: 66 },
      },
      analytics: { state: 'ok', data: { activeUsers: week(59, 64), pageViews: week(62, 70) } },
      platformHealth: { state: 'ok', data: { errors: week(0, 0), crashFreeRate: null, topIssues: [] } },
      audience: audience(
        now,
        [
          ['SG', 'Singapore', 42],
          ['GB', 'United Kingdom', 8],
          ['CN', 'China', 2],
          ['ES', 'Spain', 2],
          ['CA', 'Canada', 2],
        ],
        [40, 17, 2],
      ),
      alerts: [],
    },
    grewp: {
      app: 'grewp',
      generatedAt,
      storeDownloads: downloads([1, 1], [{ country: 'ES', downloads: 1 }]),
      storeListing: ls([5, 0.5], [4, 0.5], [['ES', 3], ['US', 1]]),
      revenue: {
        state: 'ok',
        data: { source: 'stripe', currency: 'EUR', mrr: 207, revenue28d: null, activeSubscriptions: 3, activeTrials: null, newCustomers28d: null },
      },
      analytics: { state: 'ok', data: { activeUsers: week(542, 88), pageViews: week(1566, 300), sessions: week(700, 120) } },
      platformHealth: health(679, 659, 99.89),
      audience: audience(
        now,
        [
          ['ES', 'Spain', 371],
          ['US', 'United States', 92],
          ['GB', 'United Kingdom', 17],
          ['CA', 'Canada', 9],
          ['NL', 'Netherlands', 7],
          ['IE', 'Ireland', 6],
        ],
        [168, 368, 6],
      ),
    },
    // Gathered by gathered.ts rather than sent: no revenue, no error tracking, and no App Store report request yet
    wevva: {
      app: 'wevva',
      generatedAt,
      storeDownloads: downloads([6, 0], [{ country: 'GB', downloads: 4 }, { country: 'ES', downloads: 2 }]),
      storeListing: { state: 'not_configured', missing: [], hint: LISTING_NO_REQUEST },
      revenue: { state: 'ok', data: { source: 'none' } },
      analytics: { state: 'ok', data: { activeUsers: week(24, 9), pageViews: week(140, 30) } },
      platformHealth: { state: 'not_configured', missing: [], hint: 'Wevva has no error tracking' },
      audience: audience(now, [['GB', 'United Kingdom', 14], ['ES', 'Spain', 10]], [6, 18, 0]),
    },
  };
}

function vercel(now: Date, visitors: [number, number], pageviews: [number, number], countries: [string, string, number, number][]): Part<VercelPart> {
  const trend = (v: [number, number]) => ({ value: v[0], previous: v[1], delta: v[1] ? Math.round(((v[0] - v[1]) / v[1]) * 100) : null, daily: [] });
  return {
    state: 'ok',
    data: {
      window: { from: utcDay(now, 7), to: utcDay(now, 1) },
      visitors: trend(visitors),
      pageviews: trend(pageviews),
      countries: countries.map(([code, name, v, p]): VercelCountry => ({ code, name, visitors: v, pageviews: p })),
      visitors28d: Math.round(((visitors[0] + visitors[1]) / 2) * 3.6),
    },
  };
}

/** App openings as [this week, the week before, devices this week] per platform. */
function withOpenings(part: Part<VercelPart>, ios: [number, number, number], android: [number, number, number]): Part<VercelPart> {
  const one = ([value, previous, devices]: [number, number, number]) => ({ opens: { value, previous, delta: pctDelta(value, previous), daily: [] }, devices });
  return part.state === 'ok' ? { state: 'ok', data: { ...part.data, openings: { ios: one(ios), android: one(android) } } } : part;
}

/**
 * Vercel Web Analytics for the week of 21–27 Oct 2026, as the owner compared
 * it with GA4: Go Daisy's GA4 was blocked by its CSP (89 vs 1), Fly Cast's
 * Vercel script was not wired (3 vs 23), Grewp's US made 5,468 views from 125
 * visitors. Grow Daisy has no entry, so one card shows without them.
 */
export function sampleVercel(now = new Date()): Partial<Record<FamilyAppId, Part<VercelPart>>> {
  return {
    godaisy: vercel(now, [89, 70], [210, 160], [['GB', 'United Kingdom', 52, 120], ['US', 'United States', 21, 50], ['DE', 'Germany', 9, 24]]),
    risedaisy: vercel(now, [626, 590], [2100, 1900], [['GB', 'United Kingdom', 300, 1100], ['ES', 'Spain', 180, 600], ['US', 'United States', 70, 210]]),
    hungerford: vercel(now, [48, 40], [140, 120], [['GB', 'United Kingdom', 44, 130]]),
    findr: vercel(now, [31, 25], [90, 70], [['GB', 'United Kingdom', 19, 55], ['IE', 'Ireland', 6, 20]]),
    flycast: vercel(now, [3, 2], [6, 4], [['GB', 'United Kingdom', 3, 6]]),
    wevva: withOpenings(vercel(now, [38, 21], [66, 40], [['GB', 'United Kingdom', 20, 34], ['ES', 'Spain', 12, 22]]), [120, 60, 31], [190, 90, 36]),
    grewp: vercel(now, [1035, 880], [7400, 3100], [['US', 'United States', 125, 5468], ['GB', 'United Kingdom', 410, 900], ['IN', 'India', 160, 420]]),
  };
}

const issue = (title: string, shortId: string, count: number, project: string, sharedWith: string | null = null): Part<TopIssuePart> => ({
  state: 'ok',
  data: { title, shortId, count, permalink: `https://go-daisy.sentry.io/issues/${shortId}/`, project, sharedWith },
});

/** Top unresolved Sentry issues as sentry-top.ts would attach them. */
export function sampleTopIssues(): Partial<Record<FamilyAppId, Part<TopIssuePart>>> {
  return {
    godaisy: issue("TypeError: Cannot read properties of undefined (reading 'hourly')", 'GODAISY-NEXTJS-4F', 2210, 'godaisy-nextjs'),
    growdaisy: { state: 'not_configured', missing: [], note: 'Grow Daisy has no Sentry project' },
    risedaisy: issue('ChunkLoadError: Loading chunk 812 failed', 'RISE-DAISY-2K', 640, 'rise-daisy'),
    hungerford: issue('ChunkLoadError: Loading chunk 812 failed', 'RISE-DAISY-2K', 640, 'rise-daisy', 'Rise Daisy'),
    findr: { state: 'not_configured', missing: ['SENTRY_ADMIN_TOKEN'], note: 'Sentry refused the token for findr-nextjs (403): it needs event:read on that project' },
    flycast: { state: 'not_configured', missing: [], note: 'No unresolved issues in 7 days' },
    wevva: { state: 'not_configured', missing: [], note: 'Wevva has no Sentry project' },
    grewp: issue('Error: Hydration failed because the server rendered HTML did not match', 'GREWP-NEXTJS-1A', 402, 'grewp-nextjs'),
  };
}

/** Google Play parts: one app of each kind the card and the attention rules distinguish. */
export function samplePlay(): Partial<Record<FamilyAppId, Part<PlayPart>>> {
  const none: PlayReviews = { count: 0, average: null, lowUnanswered: 0, recent: [] };
  /** Installs for the week and the week before, spread over the 14 days. */
  const installs = (value: number, previous: number, activeDevices: number, uninstalls7d: number): PlayInstalls => {
    const w = week(value, previous);
    return { downloads: w, downloads30d: value * 4 + previous, downloadsAllTime: { total: value * 14 + previous * 6 + 40, since: '2026-03-06' }, latestDate: '2026-10-25', activeDevices, uninstalls7d };
  };
  const listing = (visitors: number, acquisitions: number): PlayListing => ({
    days: 28,
    visitors,
    acquisitions,
    conversion: visitors ? Math.round((acquisitions / visitors) * 1000) / 10 : null,
    latestDate: '2026-10-25',
  });
  const ok = (
    rating: [number, number] | null,
    release: PlayRelease | null,
    reviews: PlayReviews = none,
    extra: { installs?: PlayInstalls; listing?: PlayListing } = {},
  ): Part<PlayPart> => ({
    state: 'ok',
    data: {
      packageName: 'sample',
      rating: rating ? { average: rating[0], previous: rating[1], date: '2026-10-27' } : null,
      release,
      reviews,
      installs: extra.installs ?? null,
      listing: extra.listing ?? null,
      notes: [],
    },
  });
  const findrReviews: PlayReviews = {
    count: 3,
    average: 2.7,
    lowUnanswered: 2,
    recent: [
      { stars: 1, text: 'Crashes every time I open the species list.', version: '1.0.9', date: '2026-10-26T18:00:00.000Z', replied: false },
      { stars: 2, text: 'Needs offline maps.', version: '1.0.9', date: '2026-10-25T09:00:00.000Z', replied: false },
      { stars: 5, text: 'Great app', version: '1.0.9', date: '2026-10-24T09:00:00.000Z', replied: true },
    ],
  };
  const rel = (status: PlayRelease['status'], name: string, userFraction: number | null = null): PlayRelease => ({ status, name, userFraction, versionCodes: ['1'] });
  return {
    godaisy: ok([4.6, 4.6], rel('completed', '1.4.2'), none, { installs: installs(9, 6, 41, 2), listing: listing(180, 14) }),
    growdaisy: ok([4.4, 4.5], rel('inProgress', '1.2.0', 0.2)),
    risedaisy: ok([4.8, 4.7], rel('completed', '1.8.3'), none, { installs: installs(14, 11, 63, 1), listing: listing(240, 31) }),
    findr: ok([3.6, 4.1], rel('completed', '2.1.0'), findrReviews, { installs: installs(5, 7, 22, 3), listing: listing(96, 6) }),
    flycast: ok(null, rel('draft', '1.0.3')),
    wevva: ok(null, rel('completed', '1.0.2'), none, { installs: installs(8, 0, 9, 0), listing: listing(60, 9) }),
    grewp: ok([4.9, 4.9], rel('halted', '0.9.1', 0.5)),
  };
}

/**
 * `withVercel` adds the Vercel figures (sampleVercel), `withTopIssues` the
 * Sentry top issues and `withPlay` the Google Play parts (samplePlay); all
 * off by default so the other tests' fixtures stay as they were.
 * `listingWaiting` shows the store listing as it is until Apple's first report lands.
 */
export function sampleFamilySummary(
  now = new Date(),
  {
    withVercel = false,
    withTopIssues = false,
    withPlay = false,
    listingWaiting = false,
  }: { withVercel?: boolean; withTopIssues?: boolean; withPlay?: boolean; listingWaiting?: boolean } = {},
): FamilySummary {
  const bodies = sampleFamilyBodies(now, { listingWaiting });
  const extra = withVercel ? sampleVercel(now) : {};
  const top = withTopIssues ? sampleTopIssues() : {};
  const play = withPlay ? samplePlay() : {};
  const apps = FAMILY_APPS.map((a) => {
    const snapshot: AppSnapshot = {
      ...readAppSummary(a, bodies[a.id]),
      dashboardUrl: dashboardUrl(a.id, a.envKey),
      ...(extra[a.id] ? { vercel: extra[a.id] } : {}),
      ...(top[a.id] ? { topIssue: top[a.id] } : {}),
      ...(play[a.id] ? { play: play[a.id] } : {}),
    };
    // As the live fetch does: Play's installs become the app's Android downloads
    const part = play[a.id];
    const installs = part?.state === 'ok' ? part.data.installs : null;
    const withInstalls = installs ? withPlayDownloads(snapshot, installs) : snapshot;
    // And the App Store's all-time count, from the vendor's sales reports
    const dl = withInstalls.downloads.state === 'ok' ? withInstalls.downloads.data : null;
    return dl && a.appleId ? withAppleLifetime(withInstalls, a, { [a.appleId]: (dl.ios?.value ?? dl.total.value) * 22 + 130 }) : withInstalls;
  });
  return { generatedAt: now.toISOString(), apps, totals: familyTotals(apps) };
}
