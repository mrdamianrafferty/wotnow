/**
 * The apps, and where Go Daisy sends people — phase 6.
 *
 * One list, because there were two and they had already drifted: the footer
 * carried three siblings and the landing page carried its own App Store URL
 * with a different slug from the real one. A second list is a list that will be
 * wrong, and these appear on ~2,000 indexed spot pages.
 *
 * Go Daisy is the umbrella app, so it links out to every sibling. The
 * specialists link only to the one or two relevant to their audience, which is
 * why this file is Go Daisy's and not shared with them.
 *
 * @module lib/daisyFamily
 */

import { familyLink, type FamilyDestination, type VisitorDevice } from './familyLink';

/**
 * The App Store listing.
 *
 * The slug is Apple's own — `go-daisy-the-active-life-app`, not the shortened
 * `go-daisy` the landing page had. Apple resolves on the id and ignores the
 * slug, so the old one worked; it just was not the app's name.
 */
export const APP_STORE_URL =
  'https://apps.apple.com/gb/app/go-daisy-the-active-life-app/id6755695873';

export const APP_STORE_NAME = 'Go Daisy — The Active Life App';

/**
 * The Google Play listing — live since October 2026.
 *
 * The package id is the `godaisy` flavour's `applicationId` in
 * `android/app/build.gradle`. Play resolves on that alone, so there is no slug
 * to drift.
 */
export const PLAY_STORE_URL =
  'https://play.google.com/store/apps/details?id=io.godaisy.app';

/**
 * Where someone goes to write a review, for the "Rate Go Daisy" links inside
 * the app. These open the store's own review page, which is allowed; asking
 * with a prompt of our own is not (see lib/review/policy.ts).
 *
 * iOS: `action=write-review` opens the review sheet in the App Store app.
 * Android: the Play listing; Play has no write-review deep link, and the
 * listing is one tap from the stars.
 */
export const APP_STORE_REVIEW_URL = 'https://apps.apple.com/app/id6755695873?action=write-review';

export function reviewUrl(platform: 'ios' | 'android'): string {
  return platform === 'ios' ? APP_STORE_REVIEW_URL : PLAY_STORE_URL;
}

/**
 * Where the QR codes point, and why it is not the App Store directly.
 *
 * A QR is printed, screenshotted and shared; it outlives whatever it encodes.
 * Pointing it at `/app` means the destination can change — a different
 * territory, a landing page — without every code already in the world going
 * stale. It also lets the page route by platform, which a store URL cannot: an
 * Android phone scanning an App Store link gets an apology, and here it gets
 * Google Play. (That is the case this indirection was built for: the Play
 * listing arrived after the codes were printed, and none of them changed.)
 */
export const APP_LINK_PATH = '/app';

export interface FamilyApp {
  label: string;
  /** For the `cross_promo_click` event's `to_app`. */
  toApp: string;
  url: string;
  /** Which of the app's homes `url` is, for the event's `destination`. */
  destination: FamilyDestination;
  /** One line, in the app's own terms — not marketing. */
  blurb: string;
}

const utm = (url: string, placement: string) => {
  const join = url.includes('?') ? '&' : '?';
  return `${url}${join}utm_source=go_daisy&utm_medium=cross_promo&utm_content=${placement}`;
};

const APPS: ReadonlyArray<Omit<FamilyApp, 'url' | 'destination'> & { base: string }> = [
  { label: 'Grow Daisy',     toApp: 'grow_daisy',     base: 'https://grow.godaisy.io/grow', blurb: 'What to plant, and when' },
  { label: 'Grewp',          toApp: 'grewp',          base: 'https://grewp.org',            blurb: 'Local gardening groups' },
  { label: 'Findr',          toApp: 'findr',          base: 'https://fishfindr.eu',         blurb: 'Where the fish are' },
  { label: 'Rise Daisy',     toApp: 'rise_daisy',     base: 'https://www.risedaisy.com',    blurb: 'Rivers, and what is hatching' },
  { label: 'Fly Cast Coach', toApp: 'fly_cast_coach', base: 'https://flycastcoach.com',     blurb: 'Casting, coached' },
  { label: 'Wevva',          toApp: 'wevva',          base: 'https://wevva.godaisy.io',     blurb: 'Weather you can see' },
];

/**
 * The family, tagged for wherever they are being shown.
 *
 * `placement` lands in the UTM and in the analytics event, so a footer link and
 * a spot-page link are told apart — which is the only way to find out whether
 * the spot pages send anyone anywhere.
 *
 * `device` sends phones and tablets to their own store (see `familyLink`).
 */
export function daisyFamily(placement: string, device: VisitorDevice = 'computer'): FamilyApp[] {
  return APPS.map(({ base, ...rest }) => ({
    ...rest,
    ...familyLink(rest.toApp, utm(base, placement), device, 'go_daisy', placement),
  }));
}
