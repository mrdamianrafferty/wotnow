/**
 * @jest-environment node
 */
/**
 * Native push (APNs/FCM) from /api/grow/push/send and /api/godaisy/push/send
 * used to go to every device token, whatever the owner's notification
 * preferences or quiet hours said. These tests drive the real endpoints and
 * the real gate with a faked database, and check which device tokens the
 * APNs/FCM senders were handed.
 *
 * No real notification is sent: the senders are mocked.
 *
 * Quiet hours here are made independent of the clock: 0 -> 24 is always
 * quiet, and equal start and end is never quiet.
 */
import type { NextApiRequest, NextApiResponse } from 'next';
import { createMocks } from 'node-mocks-http';

process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role';
process.env.GROW_PUSH_API_SECRET = 'grow-secret';
process.env.GODAISY_PUSH_API_SECRET = 'godaisy-secret';

type Row = Record<string, unknown>;
const mockTables: Record<string, Row[]> = {};

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: null }, error: new Error('unused') }) },
    from: (table: string) => {
      let rows = [...(mockTables[table] ?? [])];
      const q: Record<string, unknown> = {};
      Object.assign(q, {
        select: () => q,
        or: () => q,
        eq: (col: string, value: unknown) => {
          rows = rows.filter((r) => r[col] === value);
          return q;
        },
        in: (col: string, values: unknown[]) => {
          rows = rows.filter((r) => values.includes(r[col]));
          return q;
        },
        then: (resolve: (v: unknown) => void) => resolve({ data: rows, error: null }),
      });
      return q;
    },
  }),
}));
jest.mock('@/lib/utils/rate-limiter', () => ({
  checkRateLimit: jest.fn(async () => undefined),
  RateLimitError: class extends Error {},
}));
jest.mock('@/lib/grow/notifications', () => ({
  sendPushNotification: jest.fn(async () => ({ sent: 0, failed: 0, errors: [] })),
  sendBulkNotification: jest.fn(async () => ({ totalUsers: 0, sent: 0, failed: 0 })),
}));
jest.mock('@/lib/godaisy/notifications', () => ({
  sendGoDaisyPushNotification: jest.fn(async () => ({ sent: 0, failed: 0, errors: [] })),
  sendGoDaisyBulkNotification: jest.fn(async () => ({ totalUsers: 0, sent: 0, failed: 0 })),
}));

const mockGrowApns = jest.fn(async (_token: string, _payload: unknown) => true);
const mockGoDaisyApns = jest.fn(async (_token: string, _payload: unknown) => true);
const mockFcm = jest.fn(async (_token: string, _payload: unknown) => true);
jest.mock('@/lib/grow/apnsClient', () => ({
  sendGrowApnsPushNotification: (token: string, payload: unknown) => mockGrowApns(token, payload),
}));
jest.mock('@/lib/godaisy/apnsClient', () => ({
  sendGoDaisyApnsPushNotification: (token: string, payload: unknown) => mockGoDaisyApns(token, payload),
}));
jest.mock('@/lib/notifications/fcmClient', () => ({
  sendFcmPushNotification: (token: string, payload: unknown) => mockFcm(token, payload),
}));

type Handler = (req: NextApiRequest, res: NextApiResponse) => Promise<unknown>;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const grow = require('@/pages/api/grow/push/send').default as Handler;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const godaisy = require('@/pages/api/godaisy/push/send').default as Handler;

const PAYLOAD = { title: 'Frost tonight', body: 'Cover the dahlias' };
const NEVER_QUIET = { quiet_start_hour: 8, quiet_end_hour: 8, timezone: 'Europe/Dublin' };
const ALWAYS_QUIET = { quiet_start_hour: 0, quiet_end_hour: 24, timezone: 'Europe/Dublin' };

async function send(handler: Handler, secret: string, body: unknown) {
  const { req, res } = createMocks({ method: 'POST', headers: { 'x-push-api-secret': secret }, body: body as Record<string, unknown> });
  await handler(req as unknown as NextApiRequest, res as unknown as NextApiResponse);
  return res;
}

const sentTokens = (...mocks: jest.Mock[]) => mocks.flatMap((m) => m.mock.calls.map((c) => c[0] as string)).sort();

beforeEach(() => {
  jest.clearAllMocks();
  for (const key of Object.keys(mockTables)) delete mockTables[key];
});

describe('/api/grow/push/send native broadcast', () => {
  beforeEach(() => {
    mockTables.user_push_tokens = [
      { user_id: 'norow', token: 'tok-norow', platform: 'ios', bundle_id: 'io.growdaisy.app' },
      { user_id: 'awake', token: 'tok-awake', platform: 'android', bundle_id: 'io.growdaisy.app' },
      { user_id: 'optout', token: 'tok-optout', platform: 'ios', bundle_id: 'io.growdaisy.app' },
      { user_id: 'asleep', token: 'tok-asleep-ios', platform: 'ios', bundle_id: 'io.growdaisy.app' },
      { user_id: 'asleep', token: 'tok-asleep-android', platform: 'android', bundle_id: 'io.growdaisy.app' },
    ];
    mockTables.grow_notification_preferences = [
      { user_id: 'awake', frost_alerts: true, ...NEVER_QUIET },
      { user_id: 'optout', frost_alerts: false, ...NEVER_QUIET },
      { user_id: 'asleep', frost_alerts: true, ...ALWAYS_QUIET },
    ];
  });

  it('skips people who switched the category off or are in quiet hours, and keeps app-only people with no row', async () => {
    const res = await send(grow, 'grow-secret', { broadcast: true, notificationType: 'frost_alert', payload: PAYLOAD });

    expect(res._getStatusCode()).toBe(200);
    expect(sentTokens(mockGrowApns, mockFcm)).toEqual(['tok-awake', 'tok-norow']);
    expect(res._getJSONData().channels.native).toEqual({ totalUsers: 2, sent: 2, failed: 0 });
  });

  it('judges each category by its own switch', async () => {
    await send(grow, 'grow-secret', { broadcast: true, notificationType: 'watering_reminder', payload: PAYLOAD });
    // `optout` only switched frost alerts off; `asleep` is still in quiet hours.
    expect(sentTokens(mockGrowApns, mockFcm)).toEqual(['tok-awake', 'tok-norow', 'tok-optout']);
  });
});

describe.each([
  ['grow', () => grow, 'grow-secret', 'io.growdaisy.app', 'grow_notification_preferences', 'frost_alert', 'frost_alerts', mockGrowApns],
  ['godaisy', () => godaisy, 'godaisy-secret', 'io.godaisy.app', 'godaisy_notification_preferences', 'weather_alert', 'weather_alerts', mockGoDaisyApns],
] as const)('/api/%s/push/send native send to one person', (_name, handlerOf, secret, bundle, prefsTable, type, column, apns) => {
  beforeEach(() => {
    mockTables.user_push_tokens = [{ user_id: 'u1', token: 'tok-u1', platform: 'ios', bundle_id: bundle }];
  });

  const sendToU1 = () => send(handlerOf(), secret, { userId: 'u1', notificationType: type, payload: PAYLOAD });

  it('sends when the person has no preferences row', async () => {
    await sendToU1();
    expect(apns).toHaveBeenCalledTimes(1);
  });

  it('sends when the category is on and it is not quiet hours', async () => {
    mockTables[prefsTable] = [{ user_id: 'u1', [column]: true, ...NEVER_QUIET }];
    await sendToU1();
    expect(apns).toHaveBeenCalledTimes(1);
  });

  it('does not send when the category is off', async () => {
    mockTables[prefsTable] = [{ user_id: 'u1', [column]: false, ...NEVER_QUIET }];
    const res = await sendToU1();
    expect(apns).not.toHaveBeenCalled();
    expect(res._getJSONData().errors).toContain('Native push not sent: category_disabled');
  });

  it('does not send in quiet hours', async () => {
    mockTables[prefsTable] = [{ user_id: 'u1', [column]: true, ...ALWAYS_QUIET }];
    const res = await sendToU1();
    expect(apns).not.toHaveBeenCalled();
    expect(res._getJSONData().errors).toContain('Native push not sent: quiet_hours');
  });
});
