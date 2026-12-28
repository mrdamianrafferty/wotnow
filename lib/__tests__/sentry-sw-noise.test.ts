import { isServiceWorkerRegistrationNoise, type SwNoiseClient, type SwNoiseEvent } from '../sentry-sw-noise';

const person: SwNoiseClient = {
  webdriver: false,
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
};
const UNHANDLED = 'auto.browser.global_handlers.onunhandledrejection';
const REGISTER = "Failed to register a ServiceWorker for scope ('https://godaisy.io/') with script ('https://godaisy.io/sw.js'): ";

const event = (type: string, value: string, extra: Record<string, unknown> = {}): SwNoiseEvent => ({
  exception: { values: [{ type, value, mechanism: { type: UNHANDLED }, ...extra }] },
});

describe('service-worker registration noise', () => {
  it('drops the request for sw.js failing below HTTP (GODAISY-NEXTJS-3R)', () => {
    const e = event('TypeError', `${REGISTER}An unknown error occurred when fetching the script.`);
    expect(isServiceWorkerRegistrationNoise(e, undefined, person)).toBe(true);
  });

  it("drops Googlebot's stubbed register, by stack or by frame (GODAISY-NEXTJS-9)", () => {
    const byFrame = event('Error', 'Rejected', {
      stacktrace: { frames: [{ function: 's' }, { function: 'wrsParams.serviceWorkers.navigator.serviceWorker.register' }] },
    });
    expect(isServiceWorkerRegistrationNoise(byFrame, undefined, person)).toBe(true);

    const original = new Error('Rejected');
    original.stack = 'Error: Rejected\n    at ServiceWorkerContainer.register (<anonymous>)';
    expect(isServiceWorkerRegistrationNoise(event('Error', 'Rejected'), { originalException: original }, person)).toBe(true);
  });

  it('drops workbox reading .waiting when register() resolved with nothing (GODAISY-NEXTJS-V)', () => {
    const e = event('TypeError', "Cannot read properties of undefined (reading 'waiting')");
    expect(isServiceWorkerRegistrationNoise(e, undefined, person)).toBe(true);
  });

  it('drops any registration failure from a client that says it is automated', () => {
    const forbidden = event('TypeError', `${REGISTER}A bad HTTP response code (403) was received when fetching the script.`);
    expect(isServiceWorkerRegistrationNoise(forbidden, undefined, { webdriver: true, userAgent: person.userAgent })).toBe(true);
    expect(
      isServiceWorkerRegistrationNoise(forbidden, undefined, {
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
      }),
    ).toBe(true);
    expect(
      isServiceWorkerRegistrationNoise(forbidden, undefined, {
        userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      }),
    ).toBe(true);
  });
});

describe('real service-worker failures still report for people', () => {
  it.each([
    ['a 403 for sw.js (GODAISY-NEXTJS-3V)', 'TypeError', `${REGISTER}A bad HTTP response code (403) was received when fetching the script.`],
    ['a 404 for sw.js', 'TypeError', `${REGISTER}A bad HTTP response code (404) was received when fetching the script.`],
    ['a 500 for sw.js', 'TypeError', `${REGISTER}A bad HTTP response code (500) was received when fetching the script.`],
    ['a script that throws', 'TypeError', `${REGISTER}ServiceWorker script evaluation failed`],
    ['a wrong MIME type', 'SecurityError', `${REGISTER}The script has an unsupported MIME type ('text/html').`],
    ['a redirect', 'SecurityError', `${REGISTER}The script resource is behind a redirect, which is disallowed.`],
    ["Safari's wording", 'TypeError', 'Script https://godaisy.io/sw.js load failed'],
    ["Firefox's wording", 'TypeError', 'ServiceWorker script at https://godaisy.io/sw.js for scope https://godaisy.io/ encountered an error during installation.'],
    ['a failed precache (GODAISY-NEXTJS-T)', 'TypeError', "Failed to execute 'add' on 'Cache': Request failed"],
  ])('%s', (_name, type, value) => {
    expect(isServiceWorkerRegistrationNoise(event(type, value), undefined, person)).toBe(false);
  });

  it('keeps an unrelated "Rejected" that did not come from serviceWorker.register', () => {
    const original = new Error('Rejected');
    original.stack = 'Error: Rejected\n    at submitPayment (app.js:1:1)';
    const e = event('Error', 'Rejected', { stacktrace: { frames: [{ function: 'submitPayment' }] } });
    expect(isServiceWorkerRegistrationNoise(e, { originalException: original }, person)).toBe(false);
  });

  it("keeps a handled or differently worded 'waiting' error from our own code", () => {
    const handled = event('TypeError', "Cannot read properties of undefined (reading 'waiting')", { mechanism: { type: 'generic' } });
    expect(isServiceWorkerRegistrationNoise(handled, undefined, person)).toBe(false);
    const other = event('TypeError', "Cannot read properties of undefined (reading 'waitingRoom')");
    expect(isServiceWorkerRegistrationNoise(other, undefined, person)).toBe(false);
  });

  it('keeps unrelated errors from automated clients, and events with no exception', () => {
    const bot = { webdriver: true };
    expect(isServiceWorkerRegistrationNoise(event('TypeError', 'x is not a function'), undefined, bot)).toBe(false);
    expect(isServiceWorkerRegistrationNoise({}, undefined, bot)).toBe(false);
    expect(isServiceWorkerRegistrationNoise({ exception: { values: null } }, undefined, person)).toBe(false);
  });

  it('reads the client from navigator when none is passed', () => {
    const forbidden = event('TypeError', `${REGISTER}A bad HTTP response code (403) was received when fetching the script.`);
    expect(isServiceWorkerRegistrationNoise(forbidden)).toBe(false);
  });
});
