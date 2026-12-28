/**
 * Wevva's and Grow Daisy's figures for /admin/apps, gathered here instead of
 * asked for, because neither has a metrics-summary endpoint to call. Everything
 * the dashboard needs is on accounts Go Daisy's project can already read:
 *
 *   downloads       store_stats_daily, by app_id, filled by Go Daisy's
 *                   store-stats cron (lib/store-stats/sync.ts)
 *   store listing   app_store_listing_daily, where Apple has a report request
 *   revenue         Grow Daisy: RevenueCat and Stripe. Wevva is free, so "none"
 *   GA4             each app's own property, with the service account a Viewer
 *   the rest        Vercel, Google Play and Search Console are added for every
 *                   app by family-fetch.ts
 *
 * Wevva is a static site and two phone apps in its own repo. GA4 only counts
 * people who said yes in Wevva; openings (vercel-analytics.ts) count all.
 *
 * Grow Daisy (grow.godaisy.io) is served by this codebase. It used to be asked
 * on the growdaisy Vercel project, which now builds from another repo and
 * answers 404, so METRICS_GROWDAISY_URL and _TOKEN are no longer read.
 */

import { gatheredEnv, metricsApp, type GatheredAppId } from './app-identity';
import { LISTING_NO_REQUEST } from './family';
import { fetchAudienceSummary, fetchGa4Summary } from './ga4';
import { fetchStoreDownloads, fetchStoreListing } from './metrics';
import { fetchRevenueSummary } from './revenuecat';
import { fetchStripeWebSummary } from './stripe-web';

/** The same body a sibling app's metrics-summary would send, for readAppSummary. */
export async function getGatheredSummary(id: GatheredAppId, env: Record<string, string | undefined> = process.env) {
  const own = gatheredEnv(id, env);
  const app = metricsApp(own);
  const now = new Date();
  const [storeDownloads, storeListing, revenue, webRevenue, analytics, audience] = await Promise.all([
    fetchStoreDownloads(now, id),
    fetchStoreListing(now, id),
    app.revenuecatAppId ? fetchRevenueSummary(own) : { state: 'ok', data: { source: 'none' } },
    fetchStripeWebSummary(own),
    fetchGa4Summary(own),
    fetchAudienceSummary(own),
  ]);
  const noRequest = id === 'wevva' && storeListing.state === 'not_configured' && storeListing.missing.length === 0;
  return {
    app: id,
    generatedAt: now.toISOString(),
    storeDownloads,
    storeListing: noRequest ? { ...storeListing, hint: LISTING_NO_REQUEST } : storeListing,
    revenue,
    analytics,
    platformHealth: { state: 'not_configured', missing: [], hint: `${app.name} has no error tracking of its own` },
    audience,
    ...(webRevenue ? { webRevenue } : {}),
  };
}
