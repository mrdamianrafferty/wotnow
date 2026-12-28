/**
 * Asking for a rating from inside the Go Daisy app, by the system's own sheet.
 *
 * Both native apps load the live site (`server.url`), so this code ships with
 * the website; the native half is the `@capacitor-community/in-app-review`
 * plugin, which arrives with the next App Store / Play build. Until a build
 * that has it is installed, `requestReview` finds no plugin and quietly does
 * nothing: no error, no fallback prompt of our own (see lib/review/policy.ts
 * for why there is none), and no state spent, so the first ask still happens
 * once the plugin is there.
 *
 * Counts are kept per install in @capacitor/preferences, not localStorage,
 * which the web view may evict.
 */

import { Capacitor } from '@capacitor/core';
import { track } from '@/lib/analytics/track';
import { parseState, recordAsk, recordSession, shouldAsk, type ReviewState } from './policy';

const KEY = 'gd.review.v1';
const PLUGIN = 'InAppReview';

/*
 * Never return (or await) the Preferences plugin itself from an async function.
 * A Capacitor plugin is a proxy that answers every property, `then` included,
 * so a promise resolved with it treats it as a thenable and calls
 * `Preferences.then()`. Capacitor rejects that call ("Preferences.then() is not
 * implemented on ios") and never settles the promise, so the `await` hangs and
 * the counters below never ran in the native apps (Sentry GODAISY-NEXTJS-39 and
 * its Android twin 3B). These two helpers keep the plugin inside one function
 * and hand back plain values only.
 */
async function readStored(): Promise<string | null> {
  const { Preferences } = await import('@capacitor/preferences');
  const { value } = await Preferences.get({ key: KEY });
  return value;
}

async function writeStored(value: string): Promise<void> {
  const { Preferences } = await import('@capacitor/preferences');
  await Preferences.set({ key: KEY, value });
}

async function load(now: number): Promise<ReviewState> {
  return parseState(await readStored(), now);
}

async function save(state: ReviewState): Promise<void> {
  await writeStored(JSON.stringify(state));
}

const isNativeApp = () => typeof window !== 'undefined' && Capacitor.isNativePlatform();

let counted = false;

/** Call once per launch of the app. Safe to call on every page: it counts a launch once. */
export async function recordReviewSession(now = Date.now()): Promise<void> {
  if (!isNativeApp() || counted) return;
  counted = true;
  try {
    await save(recordSession(await load(now), now));
  } catch {
    // A counter that cannot be kept is a rating that is never asked for, which is fine
  }
}

/**
 * Call after something that went well for the person (they sent a call out,
 * saved a plan). Asks only if the policy allows it and this build has the
 * native plugin. Returns whether a request was made.
 */
export async function noteHappyMoment(moment: string, now = Date.now()): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    const state = await load(now);
    if (!shouldAsk(state, now)) return false;
    if (!Capacitor.isPluginAvailable(PLUGIN)) return false;

    const { InAppReview } = await import('@capacitor-community/in-app-review');
    // Saved first: if the sheet throws half way, the next launch must not ask again straight away
    await save(recordAsk(state, now));
    track('review_requested', { moment, platform: Capacitor.getPlatform() });
    await InAppReview.requestReview();
    return true;
  } catch {
    return false;
  }
}

/** Test seam: forget that this launch was counted. */
export function resetReviewSessionForTests(): void {
  counted = false;
}
