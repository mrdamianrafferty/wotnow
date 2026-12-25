/**
 * Where a link to a sibling Daisy app goes, by the visitor's device: iPhone and
 * iPad to the App Store, Android to Google Play, computers to its website. An
 * app that is not in that device's store goes to its website too.
 *
 * Pages are rendered with the website link, so search engines and visitors
 * without JavaScript get that; the link changes once
 * the page knows the device.
 *
 * The same small module lives in Go Daisy, Rise Daisy, findr and Loop Lab.
 * When an app reaches a new store, add its id in all four.
 */

import { useEffect, useState } from 'react';

export type VisitorDevice = 'ios' | 'android' | 'computer';
export type FamilyDestination = 'app_store' | 'google_play' | 'website';

export interface FamilyStores {
  /** Numeric App Store id. Leave out until the listing is live. */
  iosId?: string;
  /** Google Play package name. Leave out until the listing is live. */
  androidId?: string;
}

/** Listings live on 2026-12-25, keyed by the analytics `to_app` name. */
export const FAMILY_STORES: Record<string, FamilyStores> = {
  grow_daisy: { iosId: '6756812661' },
  grewp: { iosId: '6756231693', androidId: 'org.grewp.app' },
  findr: { iosId: '6755045700', androidId: 'eu.fishfindr.app' },
  rise_daisy: { iosId: '6761378447', androidId: 'com.risedaisy.app' },
  fly_cast_coach: { iosId: '6785914297', androidId: 'com.flycastcoach.app' },
  wevva: { iosId: '6850790105', androidId: 'io.godaisy.wevva' },
};

/** Client-side only; 'computer' during server rendering. */
export function visitorDevice(): VisitorDevice {
  if (typeof navigator === 'undefined') return 'computer';
  const ua = navigator.userAgent || '';
  // iPadOS 13+ calls itself a Mac; only the touch points give it away.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'computer';
}

/**
 * The link for one device. `website` is the full website URL, already tagged.
 * Store links carry the same source and placement in each store's own way:
 * App Store campaign token (`ct`, 40 characters at most), Play `referrer`.
 */
export function familyLink(
  toApp: string,
  website: string,
  device: VisitorDevice,
  source: string,
  placement: string,
): { url: string; destination: FamilyDestination } {
  const stores = FAMILY_STORES[toApp] ?? {};
  if (device === 'ios' && stores.iosId) {
    const ct = encodeURIComponent(`${source}_${placement}`.slice(0, 40));
    return { url: `https://apps.apple.com/app/id${stores.iosId}?ct=${ct}`, destination: 'app_store' };
  }
  if (device === 'android' && stores.androidId) {
    const referrer = encodeURIComponent(`utm_source=${source}&utm_medium=cross_promo&utm_content=${placement}`);
    return {
      url: `https://play.google.com/store/apps/details?id=${stores.androidId}&referrer=${referrer}`,
      destination: 'google_play',
    };
  }
  return { url: website, destination: 'website' };
}

/** The visitor's device, settled after mount so server markup never differs. */
export function useVisitorDevice(): VisitorDevice {
  const [device, setDevice] = useState<VisitorDevice>('computer');
  useEffect(() => { setDevice(visitorDevice()); }, []);
  return device;
}
