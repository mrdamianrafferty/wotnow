/**
 * Service-worker registration noise, kept out of Sentry.
 *
 * next-pwa registers the service worker for us (`register: true`) and its
 * injected script has no `.catch()`, so every client that cannot register one
 * reports an unhandled rejection. In the 30 days to 2026-12-28 that was 82% of
 * the Go Daisy project's events, and almost none of it was a person: one issue
 * (GODAISY-NEXTJS-3R) had 221 events spread evenly over Chrome 130 to 154, and
 * some carried an iPhone Safari user agent with Chrome's wording of the error.
 *
 * This is deliberately a short list of exact signatures, not a blanket
 * `/ServiceWorker/` pattern. Only failures that say nothing about our code are
 * dropped:
 *
 *  1. Chromium's "An unknown error occurred when fetching the script." That
 *     wording is used only when the request for sw.js failed below HTTP: the
 *     client was offline, dropped the connection, or blocks the request. No
 *     response from us was involved.
 *  2. Googlebot's renderer, which stubs `serviceWorker.register` to reject with
 *     the bare message "Rejected" (GODAISY-NEXTJS-9). Findr filters the same.
 *  3. workbox reading `registration.waiting` when `register()` resolved with
 *     nothing (GODAISY-NEXTJS-V). A real browser resolves with a registration
 *     or rejects; only a stubbed `register` resolves undefined.
 *  4. Any registration failure from a client that declares itself automated
 *     (`navigator.webdriver`, or a headless or crawler user agent).
 *
 * Everything that would mean sw.js itself is broken for people still reports:
 * a bad HTTP status (403, 404, 500), "script evaluation failed", an unsupported
 * MIME type, a redirect, a SecurityError, and Safari's and Firefox's own
 * wordings of any failure.
 *
 * It lives in its own module, apart from the Sentry init, so the client init
 * only gains one import and one call.
 */

type Frame = { function?: string | null };
type ExceptionValue = {
  type?: string | null;
  value?: string | null;
  mechanism?: { type?: string | null } | null;
  stacktrace?: { frames?: Frame[] | null } | null;
};
export type SwNoiseEvent = { exception?: { values?: ExceptionValue[] | null } | null };
export type SwNoiseHint = { originalException?: unknown } | undefined;
export type SwNoiseClient = { webdriver?: boolean; userAgent?: string };

const REGISTRATION_FAILED = /Failed to register a ServiceWorker/;
const SCRIPT_FETCH_FAILED_BELOW_HTTP = /Failed to register a ServiceWorker.*An unknown error occurred when fetching the script\.?$/;
const WAITING_ON_NO_REGISTRATION = /^Cannot read properties of undefined \(reading 'waiting'\)$/;
const REGISTER_CALL = /ServiceWorkerContainer|serviceWorker\.register/;
const AUTOMATED_USER_AGENT = /HeadlessChrome|Googlebot|bingbot|Lighthouse|PhantomJS|Playwright|Puppeteer|\b(?:bot|crawler|spider)\b/i;

function currentClient(): SwNoiseClient {
  if (typeof navigator === 'undefined') return {};
  return { webdriver: navigator.webdriver === true, userAgent: navigator.userAgent };
}

function isAutomated(client: SwNoiseClient): boolean {
  return client.webdriver === true || AUTOMATED_USER_AGENT.test(client.userAgent ?? '');
}

/** True when the event is one of the service-worker registration signatures above. */
export function isServiceWorkerRegistrationNoise(
  event: SwNoiseEvent,
  hint?: SwNoiseHint,
  client: SwNoiseClient = currentClient(),
): boolean {
  const values = event.exception?.values ?? [];
  const original = hint?.originalException;
  const originalStack = original instanceof Error ? (original.stack ?? '') : '';

  return values.some((exception) => {
    const message = exception.value ?? '';

    if (SCRIPT_FETCH_FAILED_BELOW_HTTP.test(message)) return true;

    if (REGISTRATION_FAILED.test(message) && isAutomated(client)) return true;

    if (message === 'Rejected') {
      const frames = exception.stacktrace?.frames ?? [];
      return REGISTER_CALL.test(originalStack) || frames.some((f) => REGISTER_CALL.test(f.function ?? ''));
    }

    if (WAITING_ON_NO_REGISTRATION.test(message)) {
      return exception.type === 'TypeError' && (exception.mechanism?.type ?? '').includes('onunhandledrejection');
    }

    return false;
  });
}
