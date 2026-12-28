/**
 * The one place that decides whether a push may go out, for every channel.
 *
 * Web push (lib/grow/notifications.ts, lib/godaisy/notifications.ts) and native
 * push (APNs/FCM, sent from the push/send endpoints and the weather cron) all
 * ask this module. Before it existed the two web senders each had a private
 * copy of these checks and the native senders had none, so the channel that
 * lights a lock screen ignored category switches and quiet hours.
 *
 * What it checks, in order:
 *   1. `push_enabled === false`    -> blocked. Neither preferences table has
 *      this column today, so the check does nothing until one is added; it is
 *      here so a global switch cannot be added without being honoured.
 *   2. the category's own switch is `false` -> blocked.
 *   3. the local hour is inside the quiet window -> blocked (dropped, not
 *      deferred: there is no queue, and that is what web push already did).
 *
 * A person with NO preferences row is allowed, with no quiet hours. That is the
 * behaviour the web sender has always had, and it is kept so that people who
 * only use the native app (who usually have no row) keep getting alerts.
 */

import type { NotificationType } from '../grow/notifications';
import type { GoDaisyNotificationType } from '../godaisy/notifications';

export type PushGateReason =
  | 'push_disabled'
  | 'category_disabled'
  | 'quiet_hours'
  | 'preferences_unavailable';

export type PushGateDecision =
  | { allowed: true }
  | { allowed: false; reason: PushGateReason };

export interface PushPreferenceRow {
  user_id?: string;
  quiet_start_hour?: number | null;
  quiet_end_hour?: number | null;
  timezone?: string | null;
  [column: string]: unknown;
}

/** Same defaults as the column defaults on both preferences tables. */
export const DEFAULT_QUIET_START_HOUR = 22;
export const DEFAULT_QUIET_END_HOUR = 7;
export const DEFAULT_TIMEZONE = 'Europe/Dublin';

/**
 * The wall-clock hour (0-23) in a time zone at an instant, or null when the
 * zone name is not one the runtime knows.
 *
 * Reading the hour through Intl is what makes daylight saving correct: the
 * window is compared with the hour the person's clock shows, whatever the UTC
 * offset is that day. `hourCycle: 'h23'` matters: with `hour12: false` some
 * runtimes print midnight as "24", which falls outside a 0-6 window.
 */
export function localHour(timeZone: string, now: Date): number | null {
  try {
    const hour = parseInt(
      new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone }).format(now),
      10
    );
    return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : null;
  } catch {
    return null;
  }
}

/**
 * Is `now` inside the person's quiet window?
 *
 * Start is inclusive and end exclusive, in whole local hours. A window whose
 * start is later than its end crosses midnight (22 -> 7). Equal start and end
 * means no quiet hours. A missing zone falls back to Europe/Dublin; a zone
 * name the runtime rejects does not block the send. All of this is what the
 * web senders already did.
 */
export function isInQuietHours(prefs: PushPreferenceRow, now: Date = new Date()): boolean {
  const start = prefs.quiet_start_hour ?? DEFAULT_QUIET_START_HOUR;
  const end = prefs.quiet_end_hour ?? DEFAULT_QUIET_END_HOUR;
  const hour = localHour(prefs.timezone || DEFAULT_TIMEZONE, now);
  if (hour === null) return false;

  return start > end ? hour >= start || hour < end : hour >= start && hour < end;
}

export interface EvaluatePushGateInput {
  /** The person's preferences row, or null/undefined when they have none. */
  prefs: PushPreferenceRow | null | undefined;
  /** The column holding this category's switch, e.g. `frost_alerts`. */
  categoryKey: string;
  /** Off only for a message sent at an hour the person chose (the daily call). */
  respectQuietHours?: boolean;
  now?: Date;
}

export function evaluatePushGate(input: EvaluatePushGateInput): PushGateDecision {
  const { prefs, categoryKey, respectQuietHours = true, now = new Date() } = input;

  if (!prefs) return { allowed: true };
  if (prefs.push_enabled === false) return { allowed: false, reason: 'push_disabled' };
  // `!== false`, so a null or absent switch counts as on, as it always has.
  if (prefs[categoryKey] === false) return { allowed: false, reason: 'category_disabled' };
  if (respectQuietHours && isInQuietHours(prefs, now)) return { allowed: false, reason: 'quiet_hours' };

  return { allowed: true };
}

// =============================================================================
// PER-PRODUCT CONFIGURATION
// =============================================================================

/**
 * Which preference governs which notification type. `Record<Type, string>`, so
 * adding a type without saying which switch governs it is a compile error.
 */
export const GROW_CATEGORY_KEYS: Record<NotificationType, string> = {
  frost_alert: 'frost_alerts',
  weather_threat: 'weather_threats',
  extreme_weather: 'extreme_weather',
  watering_reminder: 'watering_reminders',
  task_reminder: 'task_reminders',
  plant_health: 'plant_health_alerts',
  harvest_reminder: 'harvest_reminders',
  local_pest: 'local_pest_alerts',
  local_signal: 'local_signal_alerts',
};

export const GODAISY_CATEGORY_KEYS: Record<GoDaisyNotificationType, string> = {
  weather_alert: 'weather_alerts',
  extreme_weather: 'extreme_weather',
  activity_recommendation: 'activity_recommendations',
  astronomy_alert: 'astronomy_alerts',
  tide_alert: 'tide_alerts',
  // The daily call's own switch, set from /account rather than the category toggles.
  daily_call: 'call_enabled',
};

export const PUSH_GATE_PRODUCTS = {
  grow: { table: 'grow_notification_preferences', categoryKeys: GROW_CATEGORY_KEYS as Record<string, string> },
  godaisy: { table: 'godaisy_notification_preferences', categoryKeys: GODAISY_CATEGORY_KEYS as Record<string, string> },
} as const;

export type PushGateProduct = keyof typeof PUSH_GATE_PRODUCTS;

// =============================================================================
// LOADING PREFERENCES FOR A SET OF PEOPLE
// =============================================================================

/** The little of supabase-js this needs, so tests can pass a plain object. */
export interface PushGateClient {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from(table: string): any;
}

export interface LoadPushGateOptions {
  product: PushGateProduct;
  userIds: string[];
  notificationType: string;
  respectQuietHours?: boolean;
  now?: Date;
}

const CHUNK = 200;

/**
 * Read the preferences for `userIds` once and return a function that answers
 * for each of them. Used by the native senders, which hold a list of device
 * tokens and need a decision per owner.
 *
 * If the preferences cannot be read at all, everyone is refused: a send that
 * cannot check a person's switches should not ring their phone.
 */
export async function loadPushGate(
  supabase: PushGateClient,
  options: LoadPushGateOptions
): Promise<(userId: string) => PushGateDecision> {
  const { product, notificationType, respectQuietHours = true, now = new Date() } = options;
  const { table, categoryKeys } = PUSH_GATE_PRODUCTS[product];
  const categoryKey = categoryKeys[notificationType];
  const userIds = [...new Set(options.userIds)];

  if (!categoryKey) {
    console.error(`[PushGate] Unknown ${product} notification type "${notificationType}"; refusing to send`);
    return () => ({ allowed: false, reason: 'preferences_unavailable' });
  }

  const rows = new Map<string, PushPreferenceRow>();
  for (let i = 0; i < userIds.length; i += CHUNK) {
    const { data, error } = await supabase
      .from(table)
      .select('*')
      .in('user_id', userIds.slice(i, i + CHUNK));

    if (error) {
      console.error(`[PushGate] Could not read ${table}; refusing to send:`, error.message ?? error);
      return () => ({ allowed: false, reason: 'preferences_unavailable' });
    }
    for (const row of (data ?? []) as PushPreferenceRow[]) {
      if (row.user_id) rows.set(row.user_id, row);
    }
  }

  return (userId: string) =>
    evaluatePushGate({ prefs: rows.get(userId), categoryKey, respectQuietHours, now });
}
