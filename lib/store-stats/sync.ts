/**
 * Pull the last N days from both stores into store_stats_daily.
 *
 * Re-syncing a day overwrites it, so the daily 4-day rolling window also picks
 * up the stores' late corrections and any day a previous run skipped.
 *
 * Alongside the downloads, App Store listing impressions, product-page views
 * and first-time downloads go into app_store_listing_daily (apple-analytics.ts),
 * for listing conversion. That table is shared with Rise Daisy and Findr (Rise
 * Daisy's migration 20261028133937 created it), keyed by the same app_id.
 *
 * Apple's finance reports (what the account was actually paid, per fiscal
 * period) are pulled by finance-sync.ts. They cover the whole vendor account,
 * not one app, and never change the other jobs' results.
 *
 * Go Daisy's project also gathers Grow Daisy's and Wevva's downloads, under
 * their own app_id (app-identity.ts): neither has a sync of its own.
 */

import { getSupabaseServerClient } from '@/lib/supabase/serverClient';
import { createAppleToken, fetchAppleDay, getAppleConfig } from './apple';
import { fetchListingForApp, NoReportRequestError, type ListingRow } from './apple-analytics';
import { FINANCE_PERIODS, syncFinance, type FinanceResult } from './finance-sync';
import { fetchGoogleMonths, getGoogleConfig } from './google';
import { storeStatsAppId, type StoreStatRow } from './types';
import { GATHERED_GA, gatheredEnv, type GatheredAppId } from '@/lib/admin-dashboard/app-identity';

export interface PlatformResult {
  configured: boolean;
  rows: number;
  /** Days that kept failing and were left for the next run */
  skipped?: string[];
  error?: string;
}

type Env = Record<string, string | undefined>;

export interface AppSyncResult {
  ios: PlatformResult;
  android: PlatformResult;
  /** App Store listing views and downloads (Analytics Reports), iOS only */
  listing: PlatformResult;
}

export interface SyncResult extends AppSyncResult {
  from: string;
  to: string;
  /** The other apps' stores, gathered by Go Daisy's project only */
  gathered?: Record<GatheredAppId, AppSyncResult>;
  /** App Store finance reports, vendor-wide; its problems are reported here but never fail the sync */
  finance: FinanceResult;
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The last `days` complete UTC days, oldest first. Today's report isn't out yet. */
export function dateRange(days: number, now = new Date()): string[] {
  const out: string[] = [];
  for (let i = days; i >= 1; i--) {
    out.push(new Date(now.getTime() - i * 86_400_000).toISOString().slice(0, 10));
  }
  return out;
}

/**
 * Play's install reports run about 5 days behind: the file fetched on 28 Oct
 * 2026 ended at 23 Oct, and the one fetched on 28 Dec ended at 23 Dec. The
 * cron's 4-day window therefore never reached the newest day Play had
 * published, and every daily run stored no Android rows and reported success.
 * Android always looks back at least this far.
 */
export const ANDROID_LOOKBACK_DAYS = 14;

export function androidDateRange(days: number, now = new Date()): string[] {
  return dateRange(Math.max(days, ANDROID_LOOKBACK_DAYS), now);
}

/**
 * The report rows inside the window. Rows in the reports but none in the
 * window means the window has fallen behind Play's lag again: an error, since
 * stored that is indistinguishable from "no installs".
 */
export function androidRowsInWindow(reportRows: StoreStatRow[], dates: string[]): { rows: StoreStatRow[]; error?: string } {
  const first = dates[0];
  const last = dates[dates.length - 1];
  const rows = reportRows.filter((r) => r.stat_date >= first && r.stat_date <= last);
  if (rows.length === 0 && reportRows.length > 0) {
    const newest = reportRows.reduce((latest, r) => (r.stat_date > latest ? r.stat_date : latest), '');
    return { rows, error: `Play reports end at ${newest}, outside the sync window ${first}..${last}` };
  }
  return { rows };
}

async function upsert(rows: StoreStatRow[], appId: string): Promise<void> {
  if (rows.length === 0) return;
  // store_stats_daily is granted to service_role only, so this needs SUPABASE_SERVICE_ROLE_KEY
  const db = getSupabaseServerClient();
  const syncedAt = new Date().toISOString();
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500).map((r) => ({ ...r, app_id: appId, synced_at: syncedAt }));
    const { error } = await db.from('store_stats_daily').upsert(chunk, { onConflict: 'app_id,stat_date,platform,country' });
    if (error) throw new Error(error.message);
  }
}

// Each Apple call takes seconds: a 60-day backfill needs a few at a time to fit 300 s.
const IOS_CONCURRENCY = 4;

async function syncIos(dates: string[], env: Env): Promise<PlatformResult> {
  try {
    const config = getAppleConfig(env);
    if (!config) return { configured: false, rows: 0 };
    const token = createAppleToken(config);
    const rows: StoreStatRow[] = [];
    const failed: { date: string; message: string }[] = [];

    let next = 0;
    const worker = async () => {
      while (next < dates.length) {
        const date = dates[next++];
        try {
          rows.push(...(await fetchAppleDay(config, date, token)));
        } catch (err) {
          failed.push({ date, message: message(err) });
        }
      }
    };
    await Promise.all(Array.from({ length: IOS_CONCURRENCY }, worker));

    await upsert(rows, storeStatsAppId(env));
    const skipped = failed.map((f) => f.date).sort();
    // Only an error when every day failed; a few skipped days are retried tomorrow
    if (failed.length === dates.length) {
      return { configured: true, rows: 0, skipped, error: failed[0].message };
    }
    return { configured: true, rows: rows.length, ...(skipped.length > 0 && { skipped }) };
  } catch (err) {
    return { configured: true, rows: 0, error: message(err) };
  }
}

/**
 * Each date Apple returns is its full current set for that date, so the
 * stored date is replaced, not upserted into: a country that drops out of
 * Apple's newer set must not linger from an older one.
 */
async function replaceListingDates(rows: ListingRow[], appId: string): Promise<void> {
  if (rows.length === 0) return;
  // Granted to service_role only, like store_stats_daily
  const db = getSupabaseServerClient();
  const dates = [...new Set(rows.map((r) => r.stat_date))];
  const { error: delError } = await db.from('app_store_listing_daily').delete().eq('app_id', appId).in('stat_date', dates);
  if (delError) throw new Error(delError.message);
  const syncedAt = new Date().toISOString();
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500).map((r) => ({ ...r, app_id: appId, synced_at: syncedAt }));
    const { error } = await db.from('app_store_listing_daily').insert(chunk);
    if (error) throw new Error(error.message);
  }
}

/**
 * Listing views and downloads from the Analytics Reports API, for instances
 * Apple processed in the last `days` days. Apple publishes the first
 * instances a day or two after a report request is created (Go Daisy's and
 * Grow Daisy's were created 2026-10-28), so until then this stores nothing
 * and is not an error.
 */
async function syncListing(days: number, env: Env): Promise<PlatformResult> {
  try {
    const config = getAppleConfig(env);
    if (!config) return { configured: false, rows: 0 };
    const { rows } = await fetchListingForApp(config.appId, dateRange(days)[0], createAppleToken(config));
    await replaceListingDates(rows, storeStatsAppId(env));
    return { configured: true, rows: rows.length };
  } catch (err) {
    // Nothing to read until someone makes the request, so not a failure of this run
    if (err instanceof NoReportRequestError) return { configured: false, rows: 0 };
    return { configured: true, rows: 0, error: message(err) };
  }
}

async function syncAndroid(dates: string[], env: Env): Promise<PlatformResult> {
  try {
    const config = getGoogleConfig(env);
    if (!config) return { configured: false, rows: 0 };
    const androidDates = androidDateRange(dates.length);
    const months = [...new Set(androidDates.map((d) => d.slice(0, 7).replace('-', '')))];
    const { rows, error } = androidRowsInWindow(await fetchGoogleMonths(config, months), androidDates);
    await upsert(rows, storeStatsAppId(env));
    return { configured: true, rows: rows.length, ...(error && { error }) };
  } catch (err) {
    return { configured: true, rows: 0, error: message(err) };
  }
}

async function syncApp(days: number, env: Env): Promise<AppSyncResult> {
  const dates = dateRange(days);
  const [ios, android, listing] = await Promise.all([syncIos(dates, env), syncAndroid(dates, env), syncListing(days, env)]);
  return { ios, android, listing };
}

/** Gathered apps are read at least this far back, so their recent weeks fill in without a backfill by hand. */
export const GATHERED_MIN_DAYS = 14;

export async function syncStoreStats(days: number, financePeriods = FINANCE_PERIODS, env: Env = process.env): Promise<SyncResult> {
  const dates = dateRange(days);
  const [own, finance] = await Promise.all([syncApp(days, env), syncFinance(financePeriods)]);
  let gathered: SyncResult['gathered'];
  if (storeStatsAppId(env) === 'go_daisy') {
    // One app after another, not side by side: they all ask Apple for the same days' reports
    const results: [string, AppSyncResult][] = [];
    for (const id of Object.keys(GATHERED_GA) as GatheredAppId[]) results.push([id, await syncApp(Math.max(days, GATHERED_MIN_DAYS), gatheredEnv(id, env))]);
    gathered = Object.fromEntries(results) as Record<GatheredAppId, AppSyncResult>;
  }
  return { from: dates[0], to: dates[dates.length - 1], ...own, finance, ...(gathered && { gathered }) };
}
