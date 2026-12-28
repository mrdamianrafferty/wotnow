/**
 * @jest-environment node
 */
/**
 * The shared push gate: category switches, quiet hours in the person's own
 * time zone, and what happens with no preferences row.
 */
import {
  evaluatePushGate,
  isInQuietHours,
  loadPushGate,
  localHour,
  type PushPreferenceRow,
} from '@/lib/notifications/pushGate';

const at = (iso: string) => new Date(iso);

/** A row as the tables create it: every switch on, quiet 22 -> 7, Dublin. */
const row = (over: PushPreferenceRow = {}): PushPreferenceRow => ({
  user_id: 'u1',
  frost_alerts: true,
  quiet_start_hour: 22,
  quiet_end_hour: 7,
  timezone: 'Europe/Dublin',
  ...over,
});

const MIDDAY = at('2026-01-15T12:00:00Z');

describe('evaluatePushGate', () => {
  it('allows someone with no preferences row, even at 3am', () => {
    expect(evaluatePushGate({ prefs: null, categoryKey: 'frost_alerts', now: at('2026-01-15T03:00:00Z') })).toEqual({ allowed: true });
    expect(evaluatePushGate({ prefs: undefined, categoryKey: 'frost_alerts', now: MIDDAY })).toEqual({ allowed: true });
  });

  it('blocks a category the person switched off', () => {
    expect(evaluatePushGate({ prefs: row({ frost_alerts: false }), categoryKey: 'frost_alerts', now: MIDDAY }))
      .toEqual({ allowed: false, reason: 'category_disabled' });
  });

  it('leaves other categories alone when one is off', () => {
    expect(evaluatePushGate({ prefs: row({ frost_alerts: false, weather_threats: true }), categoryKey: 'weather_threats', now: MIDDAY }))
      .toEqual({ allowed: true });
  });

  it('treats a null or absent switch as on', () => {
    expect(evaluatePushGate({ prefs: row({ frost_alerts: null }), categoryKey: 'frost_alerts', now: MIDDAY })).toEqual({ allowed: true });
    expect(evaluatePushGate({ prefs: row(), categoryKey: 'local_signal_alerts', now: MIDDAY })).toEqual({ allowed: true });
  });

  it('blocks everything when push is disabled as a whole', () => {
    expect(evaluatePushGate({ prefs: row({ push_enabled: false }), categoryKey: 'frost_alerts', now: MIDDAY }))
      .toEqual({ allowed: false, reason: 'push_disabled' });
  });

  it('blocks inside quiet hours and allows outside them', () => {
    // Dublin is on UTC in January.
    expect(evaluatePushGate({ prefs: row(), categoryKey: 'frost_alerts', now: at('2026-01-15T23:30:00Z') }))
      .toEqual({ allowed: false, reason: 'quiet_hours' });
    expect(evaluatePushGate({ prefs: row(), categoryKey: 'frost_alerts', now: at('2026-01-15T21:59:00Z') })).toEqual({ allowed: true });
  });

  it('skips quiet hours when asked to, but still honours the switch', () => {
    const night = at('2026-01-15T03:00:00Z');
    expect(evaluatePushGate({ prefs: row({ call_enabled: true }), categoryKey: 'call_enabled', respectQuietHours: false, now: night }))
      .toEqual({ allowed: true });
    expect(evaluatePushGate({ prefs: row({ call_enabled: false }), categoryKey: 'call_enabled', respectQuietHours: false, now: night }))
      .toEqual({ allowed: false, reason: 'category_disabled' });
  });
});

describe('isInQuietHours', () => {
  it('handles a window that crosses midnight (22 -> 7)', () => {
    const p = row();
    expect(isInQuietHours(p, at('2026-01-15T21:59:00Z'))).toBe(false);
    expect(isInQuietHours(p, at('2026-01-15T22:00:00Z'))).toBe(true); // start is inclusive
    expect(isInQuietHours(p, at('2026-01-16T00:00:00Z'))).toBe(true); // midnight itself
    expect(isInQuietHours(p, at('2026-01-16T03:00:00Z'))).toBe(true);
    expect(isInQuietHours(p, at('2026-01-16T06:59:00Z'))).toBe(true);
    expect(isInQuietHours(p, at('2026-01-16T07:00:00Z'))).toBe(false); // end is exclusive
  });

  it('handles a window inside one day (13 -> 15) and one starting at midnight (0 -> 6)', () => {
    const nap = row({ quiet_start_hour: 13, quiet_end_hour: 15 });
    expect(isInQuietHours(nap, at('2026-01-15T12:59:00Z'))).toBe(false);
    expect(isInQuietHours(nap, at('2026-01-15T14:00:00Z'))).toBe(true);
    expect(isInQuietHours(nap, at('2026-01-15T15:00:00Z'))).toBe(false);

    const small = row({ quiet_start_hour: 0, quiet_end_hour: 6 });
    expect(isInQuietHours(small, at('2026-01-15T00:10:00Z'))).toBe(true);
    expect(isInQuietHours(small, at('2026-01-15T23:50:00Z'))).toBe(false);
  });

  it('treats equal start and end as no quiet hours', () => {
    expect(isInQuietHours(row({ quiet_start_hour: 8, quiet_end_hour: 8 }), at('2026-01-15T08:30:00Z'))).toBe(false);
  });

  it("uses the person's own time zone, not the server's", () => {
    // 12:00 UTC is 23:00 in Sydney (January, UTC+11) and 07:00 in New York.
    const noon = at('2026-01-15T12:00:00Z');
    expect(isInQuietHours(row({ timezone: 'Australia/Sydney' }), noon)).toBe(true);
    expect(isInQuietHours(row({ timezone: 'America/New_York' }), noon)).toBe(false);
    expect(isInQuietHours(row({ timezone: 'Europe/Dublin' }), noon)).toBe(false);
  });

  it('follows the clock across daylight saving (same UTC instant, different answer)', () => {
    const p = row();
    // 06:30 UTC: 06:30 in Dublin in winter (quiet), 07:30 in summer (not quiet).
    expect(isInQuietHours(p, at('2026-01-15T06:30:00Z'))).toBe(true);
    expect(isInQuietHours(p, at('2026-07-15T06:30:00Z'))).toBe(false);
    // 21:30 UTC: 21:30 in winter (not quiet), 22:30 in summer (quiet).
    expect(isInQuietHours(p, at('2026-01-15T21:30:00Z'))).toBe(false);
    expect(isInQuietHours(p, at('2026-07-15T21:30:00Z'))).toBe(true);
  });

  it('is right on the nights the clocks change', () => {
    const p = row();
    // Spring forward, 29 March 2026: 01:00 -> 02:00 local at 01:00 UTC.
    expect(localHour('Europe/Dublin', at('2026-03-29T00:59:00Z'))).toBe(0);
    expect(localHour('Europe/Dublin', at('2026-03-29T01:00:00Z'))).toBe(2);
    expect(isInQuietHours(p, at('2026-03-29T05:59:00Z'))).toBe(true); // 06:59 local
    expect(isInQuietHours(p, at('2026-03-29T06:00:00Z'))).toBe(false); // 07:00 local
    expect(isInQuietHours(p, at('2026-03-28T22:00:00Z'))).toBe(true); // 22:00 local, still winter time

    // Fall back, 25 October 2026: 02:00 -> 01:00 local at 01:00 UTC; 01:xx happens twice.
    expect(localHour('Europe/Dublin', at('2026-10-25T00:30:00Z'))).toBe(1);
    expect(localHour('Europe/Dublin', at('2026-10-25T01:30:00Z'))).toBe(1);
    expect(isInQuietHours(p, at('2026-10-25T06:59:00Z'))).toBe(true); // 06:59 local
    expect(isInQuietHours(p, at('2026-10-25T07:00:00Z'))).toBe(false); // 07:00 local
    expect(isInQuietHours(p, at('2026-10-24T21:00:00Z'))).toBe(true); // 22:00 local, still summer time
  });

  it('falls back to Europe/Dublin when the time zone is missing', () => {
    const night = at('2026-01-15T23:00:00Z');
    const day = at('2026-01-15T12:00:00Z');
    for (const timezone of [null, undefined, '']) {
      expect(isInQuietHours(row({ timezone }), night)).toBe(true);
      expect(isInQuietHours(row({ timezone }), day)).toBe(false);
    }
  });

  it('falls back to 22 -> 7 when the hours are missing', () => {
    const p = row({ quiet_start_hour: null, quiet_end_hour: null });
    expect(isInQuietHours(p, at('2026-01-15T23:00:00Z'))).toBe(true);
    expect(isInQuietHours(p, at('2026-01-15T12:00:00Z'))).toBe(false);
  });

  it('does not block on a time zone name the runtime rejects', () => {
    expect(localHour('Not/AZone', MIDDAY)).toBeNull();
    expect(isInQuietHours(row({ timezone: 'Not/AZone' }), at('2026-01-15T23:00:00Z'))).toBe(false);
  });
});

describe('loadPushGate', () => {
  function client(result: { data: unknown; error: unknown }) {
    const calls: { table?: string; ids?: string[] } = {};
    return {
      calls,
      from(table: string) {
        calls.table = table;
        return {
          select: () => ({
            in: async (_col: string, ids: string[]) => {
              calls.ids = ids;
              return result;
            },
          }),
        };
      },
    };
  }

  const night = at('2026-01-15T23:30:00Z');

  it('answers per person: no row, quiet hours, opted out, fine', async () => {
    const c = client({
      data: [
        row({ user_id: 'quiet' }),
        row({ user_id: 'optout', frost_alerts: false, timezone: 'America/New_York' }),
        row({ user_id: 'awake', timezone: 'America/New_York' }),
      ],
      error: null,
    });
    const gate = await loadPushGate(c, {
      product: 'grow',
      userIds: ['quiet', 'optout', 'awake', 'norow', 'quiet'],
      notificationType: 'frost_alert',
      now: night,
    });

    expect(c.calls.table).toBe('grow_notification_preferences');
    expect(c.calls.ids).toEqual(['quiet', 'optout', 'awake', 'norow']);
    expect(gate('quiet')).toEqual({ allowed: false, reason: 'quiet_hours' });
    expect(gate('optout')).toEqual({ allowed: false, reason: 'category_disabled' });
    expect(gate('awake')).toEqual({ allowed: true });
    expect(gate('norow')).toEqual({ allowed: true });
  });

  it('reads the Go Daisy table and switch for a Go Daisy type', async () => {
    const c = client({ data: [row({ user_id: 'u', tide_alerts: false })], error: null });
    const gate = await loadPushGate(c, { product: 'godaisy', userIds: ['u'], notificationType: 'tide_alert', now: MIDDAY });
    expect(c.calls.table).toBe('godaisy_notification_preferences');
    expect(gate('u')).toEqual({ allowed: false, reason: 'category_disabled' });
  });

  it('refuses everyone when preferences cannot be read', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const gate = await loadPushGate(client({ data: null, error: { message: 'permission denied' } }), {
      product: 'grow',
      userIds: ['u'],
      notificationType: 'frost_alert',
      now: MIDDAY,
    });
    expect(gate('u')).toEqual({ allowed: false, reason: 'preferences_unavailable' });
    spy.mockRestore();
  });

  it('refuses a notification type it has no switch for', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const gate = await loadPushGate(client({ data: [], error: null }), {
      product: 'grow',
      userIds: ['u'],
      notificationType: 'made_up',
      now: MIDDAY,
    });
    expect(gate('u')).toEqual({ allowed: false, reason: 'preferences_unavailable' });
    spy.mockRestore();
  });
});
