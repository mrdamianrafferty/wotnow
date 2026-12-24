import { render, screen } from '@testing-library/react';
import { TextEncoder } from 'util';

jest.mock('@/hooks/useIsNativeApp', () => ({ useIsNativeApp: () => false }));
jest.mock('@/lib/analytics/track', () => ({ track: jest.fn() }));

import Footer from '../footer';

const DEVICES = {
  iphone: { ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1', touch: 5 },
  ipad: { ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15', touch: 5 },
  android: { ua: 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Chrome/142.0.0.0 Mobile Safari/537.36', touch: 5 },
  mac: { ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15', touch: 0 },
  windows: { ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/142.0.0.0 Safari/537.36', touch: 10 },
};

function visitFrom(device: keyof typeof DEVICES) {
  Object.defineProperty(navigator, 'userAgent', { value: DEVICES[device].ua, configurable: true });
  Object.defineProperty(navigator, 'maxTouchPoints', { value: DEVICES[device].touch, configurable: true });
}

const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href') ?? '';

describe('the Daisy family links in the footer', () => {
  it.each(['iphone', 'ipad'] as const)('open the App Store on an %s', (device) => {
    visitFrom(device);
    render(<Footer />);
    expect(href('Rise Daisy')).toBe('https://apps.apple.com/app/id6761378447?ct=go_daisy_footer');
    expect(href('Grow Daisy')).toContain('id6756812661');
    // Not in the App Store yet
    expect(href('Wevva')).toContain('https://wevva.godaisy.io');
  });

  it('open Google Play on Android', () => {
    visitFrom('android');
    render(<Footer />);
    expect(href('Wevva')).toContain('https://play.google.com/store/apps/details?id=io.godaisy.wevva&referrer=');
    expect(href('Findr')).toContain('id=eu.fishfindr.app');
    // iPhone and iPad only
    expect(href('Grow Daisy')).toContain('https://grow.godaisy.io/grow');
  });

  it.each(['mac', 'windows'] as const)('open the websites on a computer (%s)', (device) => {
    visitFrom(device);
    render(<Footer />);
    expect(href('Rise Daisy')).toBe('https://www.risedaisy.com?utm_source=go_daisy&utm_medium=cross_promo&utm_content=footer');
    expect(href('Wevva')).toContain('https://wevva.godaisy.io');
  });

  it('are the websites in the server render, whatever the device', () => {
    visitFrom('iphone');
    // jsdom has no TextEncoder, and react-dom/server needs one to load
    Object.assign(globalThis, { TextEncoder });
    const { renderToString } = jest.requireActual<typeof import('react-dom/server')>('react-dom/server');
    const html = renderToString(<Footer />);
    expect(html).toContain('https://www.risedaisy.com');
    expect(html).not.toContain('id6761378447');
  });
});
