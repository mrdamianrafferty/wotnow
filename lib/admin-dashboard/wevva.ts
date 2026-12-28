/**
 * Wevva's figures for /admin/apps, gathered here instead of asked for. Wevva
 * is a static site and two phone apps in its own repo (mrdamianrafferty/wevva),
 * with no database, cron or admin sign-in, so there is no metrics-summary
 * endpoint to call. Everything the dashboard needs is on accounts Go Daisy's
 * project can already read:
 *
 *   downloads       store_stats_daily, app_id 'wevva', filled by Go Daisy's
 *                   store-stats cron (lib/store-stats/sync.ts)
 *   store listing   app_store_listing_daily, once Apple has a report request
 *   GA4             property "Wevva", once the service account is a Viewer on it
 *   the rest        Vercel, Google Play and Search Console are added for every
 *                   app by family-fetch.ts
 *
 * The app is free, so revenue is "none", and it has no Sentry project. GA4 only
 * counts people who said yes in Wevva; openings (vercel-analytics.ts) count all.
 */

import { wevvaEnv } from './app-identity';
import { LISTING_NO_REQUEST } from './family';
import { fetchAudienceSummary, fetchGa4Summary } from './ga4';
import { fetchStoreDownloads, fetchStoreListing } from './metrics';

/** The same body a sibling app's metrics-summary would send, for readAppSummary. */
export async function getWevvaSummary(env: Record<string, string | undefined> = process.env) {
  const own = wevvaEnv(env);
  const now = new Date();
  const [storeDownloads, storeListing, analytics, audience] = await Promise.all([
    fetchStoreDownloads(now, 'wevva'),
    fetchStoreListing(now, 'wevva'),
    fetchGa4Summary(own),
    fetchAudienceSummary(own),
  ]);
  return {
    app: 'wevva',
    generatedAt: now.toISOString(),
    storeDownloads,
    storeListing: storeListing.state === 'not_configured' && storeListing.missing.length === 0 ? { ...storeListing, hint: LISTING_NO_REQUEST } : storeListing,
    revenue: { state: 'ok', data: { source: 'none' } },
    analytics,
    platformHealth: { state: 'not_configured', missing: [], hint: 'Wevva has no error tracking' },
    audience,
  };
}
