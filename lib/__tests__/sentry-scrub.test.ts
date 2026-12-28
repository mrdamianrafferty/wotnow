import {
  REDACTED,
  isSensitiveRoute,
  scrubBreadcrumb,
  scrubEvent,
  scrubHeaders,
  scrubReplayEvent,
  scrubString,
  scrubValue,
  scrubbingOptions,
} from '../sentry-scrub';

const UUID = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
// Shaped like real values, but made up.
const JWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIzZjJiOGMxZSIsInJvbGUiOiJhdXRoZW50aWNhdGVkIn0.c2lnbmF0dXJlLXBhcnQtaGVyZQ';
const STRIPE_SECRET = ['sk', 'live', '51Hx9aBcDeFgHiJkLmNoPqRsT'].join('_');
const STRIPE_WEBHOOK_SECRET = ['whsec', 'AbCdEfGhIjKlMnOpQrStUvWx'].join('_');
const RC_KEY = ['appl', 'AbCdEfGhIjKlMnOpQrStUvWxYz'].join('_');

describe('scrubString', () => {
  it('masks emails, plain and URL-encoded', () => {
    expect(scrubString('No profile for jane.doe+garden@example.co.uk')).toBe('No profile for [email]');
    expect(scrubString('/reset?next=%2F&user=jane%40example.com')).toBe('/reset?next=%2F&user=[email]');
  });

  it('masks JWTs and bearer tokens', () => {
    expect(scrubString(`invalid JWT: ${JWT}`)).toBe('invalid JWT: [jwt]');
    expect(scrubString('Authorization: Bearer abc123def456ghi789')).toBe(`Authorization: Bearer ${REDACTED}`);
  });

  it('masks Stripe, RevenueCat and Supabase keys and identifiers', () => {
    expect(scrubString(`key ${STRIPE_SECRET} rejected`)).toBe('key [stripe-key] rejected');
    expect(scrubString(`bad secret ${STRIPE_WEBHOOK_SECRET}`)).toBe('bad secret [stripe-key]');
    expect(scrubString('No such customer: cus_QwErTyUiOpAsDf')).toBe(`No such customer: cus_${REDACTED}`);
    expect(scrubString('https://api.stripe.com/v1/subscriptions/sub_1PabcDEfghIJklMNopQRstuv')).toBe(
      `https://api.stripe.com/v1/subscriptions/sub_${REDACTED}`
    );
    expect(scrubString('checkout cs_test_a1B2c3D4e5F6g7H8i9J0k1L2 expired')).toBe(`checkout cs_${REDACTED} expired`);
    expect(scrubString(`RevenueCat ${RC_KEY}`)).toBe('RevenueCat [revenuecat-key]');
    expect(scrubString('user $RCAnonymousID:0a1b2c3d4e5f60718293a4b5c6d7e8f9')).toBe('user [revenuecat-id]');
    expect(scrubString('sb_secret_AbCdEfGh1234567890_xyz')).toBe('[supabase-key]');
  });

  it('redacts token-carrying query and fragment parameters', () => {
    expect(scrubString('https://godaisy.io/auth/callback?code=4/0AbCd-EfGh&state=xyz')).toBe(
      `https://godaisy.io/auth/callback?code=${REDACTED}&state=xyz`
    );
    expect(scrubString('/auth/confirm#access_token=abc.def&refresh_token=r3fr3sh&type=recovery')).toBe(
      `/auth/confirm#access_token=${REDACTED}&refresh_token=${REDACTED}&type=recovery`
    );
    expect(scrubString('https://maps.googleapis.com/maps/api/geocode/json?address=x&key=AIzaSyFake')).toBe(
      `https://maps.googleapis.com/maps/api/geocode/json?address=x&key=${REDACTED}`
    );
  });

  it('rounds coordinates to one decimal place', () => {
    expect(scrubString('/api/weather?lat=51.50735&lon=-0.12776&units=metric')).toBe(
      '/api/weather?lat=51.5&lon=-0.1&units=metric'
    );
    expect(scrubString('geocode failed for 51.50735,-0.12776')).toBe('geocode failed for 51.5,-0.1');
    expect(scrubString('/api/tides/43.36230/-8.41150')).toBe('/api/tides/43.4/-8.4');
  });

  it('leaves ordinary error text, uuids and route paths alone', () => {
    const plain = `TypeError: Cannot read properties of undefined (reading 'map') at /grow/species/[slug] for ${UUID}`;
    expect(scrubString(plain)).toBe(plain);
    expect(scrubString('Request failed with status 502 after 1.25s')).toBe('Request failed with status 502 after 1.25s');
    expect(scrubString('sub_category and price_list are missing')).toBe('sub_category and price_list are missing');
  });
});

describe('scrubValue', () => {
  it('redacts by key, rounds coordinates, scrubs nested strings', () => {
    const input = {
      userId: UUID,
      email: 'jane@example.com',
      profile: { display_name: 'Jane Doe', phone: '+44 7700 900123', plan: 'bloom' },
      access_token: JWT,
      apiKey: 'abc',
      location: { latitude: 51.50735, longitude: -0.12776, name: 'London' },
      coords: [51.50735, -0.12776],
      lat: '43.36230',
      detail: { message: 'webhook for jane@example.com', attempts: 3, code: 'PGRST116' },
      empty: null,
    };
    expect(scrubValue(input)).toEqual({
      userId: UUID,
      email: REDACTED,
      profile: { display_name: REDACTED, phone: REDACTED, plan: 'bloom' },
      access_token: REDACTED,
      apiKey: REDACTED,
      location: { latitude: 51.5, longitude: -0.1, name: 'London' },
      coords: [51.5, -0.1],
      lat: 43.4,
      detail: { message: 'webhook for [email]', attempts: 3, code: 'PGRST116' },
      empty: null,
    });
    expect(input.email).toBe('jane@example.com');
  });

  it('survives circular and very deep structures', () => {
    const circular: Record<string, unknown> = { a: 1 };
    circular.self = circular;
    expect(scrubValue(circular)).toEqual({ a: 1, self: '[circular]' });

    let deep: Record<string, unknown> = { email: 'x@example.com' };
    for (let i = 0; i < 20; i++) deep = { child: deep };
    expect(JSON.stringify(scrubValue(deep))).not.toContain('x@example.com');
  });
});

describe('scrubHeaders', () => {
  it('keeps the allowlist only', () => {
    expect(
      scrubHeaders({
        'User-Agent': 'Mozilla/5.0',
        Authorization: `Bearer ${JWT}`,
        Cookie: 'sb-access-token=abc',
        'x-forwarded-for': '203.0.113.7',
        'x-vercel-ip-latitude': '51.5074',
        'x-vercel-ip-city': 'London',
        'stripe-signature': 't=1,v1=abc',
        apikey: JWT,
        referer: 'https://godaisy.io/weather?lat=51.50735&lon=-0.12776',
        'content-type': 'application/json',
      })
    ).toEqual({
      'User-Agent': 'Mozilla/5.0',
      referer: 'https://godaisy.io/weather?lat=51.5&lon=-0.1',
      'content-type': 'application/json',
    });
  });
});

describe('scrubEvent', () => {
  /** What the Node SDK builds for an error thrown inside the Stripe webhook route. */
  const serverErrorEvent = () => ({
    event_id: 'a'.repeat(32),
    level: 'error',
    platform: 'node',
    environment: 'production',
    transaction: 'POST /api/stripe/webhook',
    exception: {
      values: [
        {
          type: 'StripeInvalidRequestError',
          value: 'No such subscription: sub_1PabcDEfghIJklMNopQRstuv for jane@example.com',
          mechanism: { type: 'auto.function.nextjs', handled: false },
          stacktrace: {
            frames: [
              {
                filename: 'pages/api/stripe/webhook.ts',
                function: 'handler',
                lineno: 88,
                colno: 11,
                in_app: true,
                vars: { customerEmail: 'jane@example.com', token: 'abc' },
              },
            ],
          },
        },
      ],
    },
    request: {
      method: 'POST',
      url: 'https://godaisy.io/api/stripe/webhook',
      cookies: { 'sb-access-token': JWT },
      headers: {
        'user-agent': 'Stripe/1.0 (+https://stripe.com/docs/webhooks)',
        'stripe-signature': 't=1726650000,v1=5257a869e7ecebeda32affa62cdca3fa51cad7e77a0e56ff536d0ce8e108d8bd',
        'x-forwarded-for': '54.187.174.169',
        'content-type': 'application/json',
      },
      data: '{"type":"customer.subscription.updated","data":{"object":{"customer":"cus_QwErTyUiOpAsDf","customer_email":"jane@example.com"}}}',
    },
    user: { id: UUID, email: 'jane@example.com', username: 'jane', ip_address: '203.0.113.7', geo: { city: 'London' } },
    contexts: { runtime: { name: 'node', version: 'v24.1.0' }, geo: { city: 'London' } },
    extra: { userId: UUID, subjectId: 'sub_1PabcDEfghIJklMNopQRstuv', detail: { email: 'jane@example.com' } },
    tags: { app: 'godaisy' },
    breadcrumbs: [
      {
        category: 'console',
        level: 'error',
        message: `[stripe-webhook] update failed {"userId":"${UUID}","email":"jane@example.com"}`,
        data: { arguments: ['[stripe-webhook] update failed', { userId: UUID, email: 'jane@example.com' }], logger: 'console' },
      },
      {
        category: 'http',
        type: 'http',
        data: {
          url: `https://abc.supabase.co/rest/v1/profiles?id=eq.${UUID}&apikey=${JWT}`,
          'http.method': 'PATCH',
          status_code: 500,
        },
      },
    ],
  });

  it('scrubs a server error event and keeps it debuggable', () => {
    const out = scrubEvent(serverErrorEvent());
    const json = JSON.stringify(out);

    for (const leaked of ['jane@example.com', 'jane', JWT, 'cus_QwErTyUiOpAsDf', 'sub_1PabcDEfghIJklMNopQRstuv', '203.0.113.7', '54.187.174.169', '5257a869', 'London']) {
      expect(json).not.toContain(leaked);
    }

    // Still useful: type, readable message, full frame, route, user uuid.
    expect(out.exception.values[0].type).toBe('StripeInvalidRequestError');
    expect(out.exception.values[0].value).toBe(`No such subscription: sub_${REDACTED} for [email]`);
    expect(out.exception.values[0].stacktrace.frames[0]).toMatchObject({
      filename: 'pages/api/stripe/webhook.ts',
      function: 'handler',
      lineno: 88,
    });
    expect(out.transaction).toBe('POST /api/stripe/webhook');
    expect(out.user).toEqual({ id: UUID });
    expect(out.request.url).toBe('https://godaisy.io/api/stripe/webhook');
    expect(out.request.data).toBe(REDACTED);
    expect(out.request).not.toHaveProperty('cookies');
    expect(out.request.headers).toEqual({
      'user-agent': 'Stripe/1.0 (+https://stripe.com/docs/webhooks)',
      'content-type': 'application/json',
    });
    expect(out.extra.userId).toBe(UUID);
    expect(out.tags).toEqual({ app: 'godaisy' });
    expect(out.contexts).toEqual({ runtime: { name: 'node', version: 'v24.1.0' } });
    expect(out.breadcrumbs[1].data.url).toBe(`https://abc.supabase.co/rest/v1/profiles?id=eq.${UUID}&apikey=${REDACTED}`);
  });

  it('does not mutate the event it is given', () => {
    const event = serverErrorEvent();
    const before = JSON.stringify(event);
    scrubEvent(event);
    expect(JSON.stringify(event)).toBe(before);
  });

  it('scrubs a non-sensitive request body field by field instead of dropping it', () => {
    const out = scrubEvent({
      request: {
        url: 'https://godaisy.io/api/grow/garden?lat=51.50735&lon=-0.12776',
        query_string: 'lat=51.50735&lon=-0.12776',
        data: '{"plantId":42,"notes":"ask jane@example.com","latitude":51.50735}',
      },
    });
    expect(out.request.url).toBe('https://godaisy.io/api/grow/garden?lat=51.5&lon=-0.1');
    expect(out.request.query_string).toBe('lat=51.5&lon=-0.1');
    expect(JSON.parse(out.request.data)).toEqual({ plantId: 42, notes: 'ask [email]', latitude: 51.5 });
  });

  it('handles query strings given as an object or as pairs', () => {
    expect(scrubEvent({ request: { query_string: { lat: '51.50735', token: 'abc', code: '4/0AbCd' } } }).request.query_string).toEqual({
      lat: 51.5,
      token: REDACTED,
      code: REDACTED,
    });
    expect(scrubEvent({ request: { query_string: [['lon', '-0.12776'], ['q', 'x']] } }).request.query_string).toEqual([
      ['lon', -0.1],
      ['q', 'x'],
    ]);
  });

  it('drops a user id that is itself an email', () => {
    expect(scrubEvent({ user: { id: 'jane@example.com' } }).user).toEqual({});
  });

  it('scrubs a browser transaction: name, span descriptions and span data', () => {
    const out = scrubEvent({
      type: 'transaction',
      transaction: '/weather',
      contexts: { trace: { op: 'pageload', trace_id: 'b'.repeat(32), data: { 'url.full': 'https://godaisy.io/weather?lat=51.50735&lon=-0.12776' } } },
      request: { url: 'https://godaisy.io/weather?lat=51.50735&lon=-0.12776', headers: { 'User-Agent': 'Mozilla/5.0' } },
      spans: [
        {
          op: 'http.client',
          description: 'GET https://godaisy.io/api/weather?lat=51.50735&lon=-0.12776',
          data: {
            'http.url': 'https://godaisy.io/api/weather?lat=51.50735&lon=-0.12776',
            'http.query': '?lat=51.50735&lon=-0.12776',
            'http.response.status_code': 200,
          },
          span_id: 'c'.repeat(16),
        },
        {
          op: 'http.client',
          description: `GET https://abc.supabase.co/auth/v1/user?access_token=${JWT}`,
          data: { 'http.request.header.authorization': `Bearer ${JWT}` },
        },
      ],
    });
    const json = JSON.stringify(out);
    expect(json).not.toContain('51.50735');
    expect(json).not.toContain('0.12776');
    expect(json).not.toContain(JWT);
    expect(out.spans[0].description).toBe('GET https://godaisy.io/api/weather?lat=51.5&lon=-0.1');
    expect(out.spans[0].data['http.response.status_code']).toBe(200);
    expect(out.spans[0].span_id).toBe('c'.repeat(16));
    expect(out.contexts.trace.trace_id).toBe('b'.repeat(32));
    expect(out.contexts.trace.op).toBe('pageload');
  });

  it('falls back to type and stack only if scrubbing throws', () => {
    const hostile = {
      event_id: 'd'.repeat(32),
      level: 'error',
      exception: { values: [{ type: 'Error', value: 'jane@example.com', stacktrace: { frames: [{ function: 'f' }] } }] },
      get extra(): unknown {
        throw new Error('boom');
      },
    };
    const out = scrubEvent(hostile) as unknown as Record<string, unknown>;
    expect(JSON.stringify(out)).not.toContain('jane@example.com');
    expect(out.tags).toEqual({ scrub_failed: 'true' });
    expect(out.exception).toEqual({ values: [{ type: 'Error', value: '[scrub failed]', stacktrace: { frames: [{ function: 'f' }] } }] });
  });
});

describe('scrubBreadcrumb', () => {
  it('scrubs navigation, fetch and console breadcrumbs', () => {
    expect(
      scrubBreadcrumb({ category: 'navigation', data: { from: '/weather?lat=51.50735&lon=-0.12776', to: '/auth/callback?code=abc123' } }).data
    ).toEqual({ from: '/weather?lat=51.5&lon=-0.1', to: `/auth/callback?code=${REDACTED}` });

    expect(scrubBreadcrumb({ category: 'fetch', data: { url: '/api/geocode?q=jane%40example.com', status_code: 200 } }).data).toEqual({
      url: '/api/geocode?q=[email]',
      status_code: 200,
    });

    const consoleCrumb = scrubBreadcrumb({
      category: 'console',
      message: 'position {"latitude":51.50735}',
      data: { arguments: ['position', { latitude: 51.50735, longitude: -0.12776, accuracy: 12 }] },
    });
    expect(consoleCrumb.data.arguments[1]).toEqual({ latitude: 51.5, longitude: -0.1, accuracy: 12 });
  });
});

describe('scrubReplayEvent', () => {
  it('scrubs replay breadcrumb and network frames, leaves DOM snapshots to replay masking', () => {
    const frame = {
      type: 5,
      timestamp: 1,
      data: {
        tag: 'performanceSpan',
        payload: { op: 'resource.fetch', description: 'https://godaisy.io/api/weather?lat=51.50735&lon=-0.12776', data: { statusCode: 200 } },
      },
    };
    expect(scrubReplayEvent(frame).data.payload.description).toBe('https://godaisy.io/api/weather?lat=51.5&lon=-0.1');

    const snapshot = { type: 2, timestamp: 1, data: { node: { id: 1 } } };
    expect(scrubReplayEvent(snapshot)).toBe(snapshot);
  });
});

describe('isSensitiveRoute', () => {
  it.each([
    'https://godaisy.io/api/stripe/webhook',
    'https://godaisy.io/api/revenuecat/webhook',
    'https://godaisy.io/api/auth/google-token-exchange',
    'https://godaisy.io/api/vouchers/redeem',
    'https://abc.supabase.co/auth/v1/token?grant_type=password',
  ])('%s is sensitive', (url) => expect(isSensitiveRoute(url)).toBe(true));

  it.each(['https://godaisy.io/api/weather', 'https://godaisy.io/api/grow/garden', undefined])('%s is not', (url) =>
    expect(isSensitiveRoute(url)).toBe(false)
  );
});

describe('scrubbingOptions', () => {
  it('turns default PII off and wires all three hooks', () => {
    expect(scrubbingOptions.sendDefaultPii).toBe(false);
    expect(scrubbingOptions.beforeSend({ message: 'jane@example.com' })).toEqual({ message: '[email]' });
    expect(scrubbingOptions.beforeSendTransaction({ transaction: 'GET /x?token=abc' })).toEqual({ transaction: `GET /x?token=${REDACTED}` });
    expect(scrubbingOptions.beforeBreadcrumb({ message: 'jane@example.com' })).toEqual({ message: '[email]' });
  });
});
