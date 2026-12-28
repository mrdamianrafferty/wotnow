/**
 * Personal-data scrubbing for everything Sentry sends, shared by the browser,
 * Node and edge inits (handoff finding A1).
 *
 * Pure functions with no SDK import at runtime, so the same module loads in all
 * three runtimes and can be unit tested with plain event fixtures.
 *
 * What goes:  emails, JWTs and bearer tokens, cookies, request headers outside a
 *             short allowlist, Supabase / Stripe / RevenueCat keys and
 *             identifiers, token-carrying query parameters, bodies of
 *             auth / billing / webhook requests, IP addresses, user fields other
 *             than the id.
 * What stays: exception types, messages (with the above masked), stack traces,
 *             the Supabase user uuid, route paths, coordinates rounded to one
 *             decimal place (about 11 km).
 *
 * No regex here uses lookbehind: Safari before 16.4 fails to parse it, which
 * would take the whole browser init down.
 */

export const REDACTED = '[redacted]';

type Json = unknown;
type Rec = Record<string, unknown>;

const MAX_DEPTH = 8;

/** Keys whose value is always replaced, whatever it holds. */
const SECRET_KEY =
  /pass(word|wd)?$|secret|token|authori[sz]ation|cookie|api[-_]?key|^key$|jwt|signature|credential|^otp$|session[-_]?id|^sid$/i;

/** Keys that hold directly identifying personal data. */
const PERSONAL_KEY =
  /e[-_]?mail|phone|^(full|first|last|display|user)[-_]?name$|^username$|^(street|postal)?[-_]?address$|post[-_]?code|^zip$|^ip$|ip[-_]?address|forwarded[-_]for|^x-real-ip$|date[-_]?of[-_]?birth|^dob$/i;

/** Keys that hold a coordinate; numeric values are rounded, not removed. */
const COORD_KEY = /^(lat|lon|lng|long|latitude|longitude)$/i;
const COORD_CONTAINER_KEY = /^(coords?|coordinates|position|location|latlng|lnglat|center|centre)$/i;

/** Request headers worth keeping for debugging; everything else is dropped. */
const HEADER_ALLOWLIST = new Set([
  'accept',
  'accept-encoding',
  'accept-language',
  'cache-control',
  'content-length',
  'content-type',
  'host',
  'origin',
  'referer',
  'sec-ch-ua',
  'sec-ch-ua-mobile',
  'sec-ch-ua-platform',
  'sec-fetch-dest',
  'sec-fetch-mode',
  'sec-fetch-site',
  'user-agent',
  'x-matched-path',
  'x-vercel-id',
]);

/** Requests whose body is dropped outright rather than scrubbed field by field. */
const SENSITIVE_ROUTE =
  /\/api\/(auth|stripe|revenuecat|account|user|vouchers|plans|sharing)(\/|\?|$)|webhook|billing|checkout|\/auth\/|\/login|\/signup|\/reset-password|supabase\.co\/auth\/|api\.stripe\.com|api\.revenuecat\.com/i;

const EMAIL = /[A-Z0-9._%+-]+(@|%40)[A-Z0-9-]+(\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi;
const JWT = /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}(\.[A-Za-z0-9_-]*)?/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const STRIPE_SECRET = /\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]{8,}|\bwhsec_[A-Za-z0-9]{8,}/g;
const STRIPE_ID =
  /\b(cus|sub|pi|pm|ch|in|cs|seti|evt|si|acct|card|src|re|txn|ii|il|py|mandate|cuss|bps|ba)_(test_|live_)?[A-Za-z0-9]{14,}\b/g;
const REVENUECAT_KEY = /\b(appl|goog|amzn|strp|rcb|sk)_[A-Za-z0-9]{16,}\b/g;
const REVENUECAT_ANON = /\$RCAnonymousID:[A-Za-z0-9]+/g;
const SUPABASE_KEY = /\bsb_(publishable|secret)_[A-Za-z0-9_-]{8,}|\bsbp_[A-Za-z0-9]{8,}/g;
const SECRET_PARAM =
  /(^|[?&#;\s"'])(access_token|refresh_token|id_token|provider_token|token_hash|token|code|apikey|api_key|key|secret|client_secret|password|signature|sig|otp|session_id|email|phone)=([^&\s#"']*)/gi;
const COORD_PARAM = /(^|[?&#;\s"'])(lat|lon|lng|latitude|longitude)=(-?\d{1,3}\.\d+)/gi;
/** Two precise decimals side by side ("51.50735,-0.12776", "/51.50735/-0.12776"). */
const COORD_PAIR = /(-?\d{1,3}\.\d{3,})(\s*(?:,|\/|%2C)\s*)(-?\d{1,3}\.\d{3,})/gi;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Mask personal data inside a free-text string or URL, leaving the rest readable. */
export function scrubString(input: string): string {
  if (!input) return input;
  return input
    .replace(SECRET_PARAM, (_m, lead: string, name: string) => `${lead}${name}=${REDACTED}`)
    .replace(JWT, '[jwt]')
    .replace(BEARER, (_m, scheme: string) => `${scheme} ${REDACTED}`)
    .replace(STRIPE_SECRET, '[stripe-key]')
    .replace(SUPABASE_KEY, '[supabase-key]')
    .replace(REVENUECAT_ANON, '[revenuecat-id]')
    .replace(STRIPE_ID, (_m, prefix: string) => `${prefix}_${REDACTED}`)
    .replace(REVENUECAT_KEY, '[revenuecat-key]')
    .replace(EMAIL, '[email]')
    .replace(COORD_PARAM, (_m, lead: string, name: string, value: string) => `${lead}${name}=${round1(Number(value))}`)
    .replace(COORD_PAIR, (m, a: string, sep: string, b: string) => {
      const lat = Number(a);
      const lon = Number(b);
      if (Math.abs(lat) > 180 || Math.abs(lon) > 180) return m;
      return `${round1(lat)}${sep}${round1(lon)}`;
    });
}

function isPlainObject(value: unknown): value is Rec {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function scrubInner(value: Json, depth: number, seen: WeakSet<object>, inCoords: boolean): Json {
  if (typeof value === 'string') return scrubString(value);
  if (typeof value === 'number') return inCoords && !Number.isInteger(value) ? round1(value) : value;
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[circular]';
  if (depth >= MAX_DEPTH) return '[truncated]';
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => scrubInner(item, depth + 1, seen, inCoords));
  }
  if (!isPlainObject(value)) {
    // Errors, Dates, DOM nodes and the like: keep only a scrubbed description.
    return scrubString(String(value));
  }

  const out: Rec = {};
  for (const [key, item] of Object.entries(value)) {
    if (SECRET_KEY.test(key) || PERSONAL_KEY.test(key)) {
      out[key] = item === undefined || item === null || item === '' ? item : REDACTED;
    } else if (COORD_KEY.test(key)) {
      const n = typeof item === 'string' && item.trim() !== '' ? Number(item) : item;
      out[key] = typeof n === 'number' && Number.isFinite(n) ? round1(n) : scrubInner(item, depth + 1, seen, true);
    } else {
      out[key] = scrubInner(item, depth + 1, seen, inCoords || COORD_CONTAINER_KEY.test(key));
    }
  }
  return out;
}

/**
 * Deep-scrub any JSON-like value: secret and personal keys are replaced,
 * coordinates rounded, every string passed through {@link scrubString}.
 * Returns a copy; the input is not mutated.
 */
export function scrubValue<T>(value: T): T {
  return scrubInner(value, 0, new WeakSet(), false) as T;
}

/** Keep allowlisted request headers only, with their values scrubbed. */
export function scrubHeaders(headers: unknown): Record<string, string> | undefined {
  if (!isPlainObject(headers)) return undefined;
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!HEADER_ALLOWLIST.has(name.toLowerCase())) continue;
    out[name] = scrubString(Array.isArray(value) ? value.join(', ') : String(value));
  }
  return out;
}

export function isSensitiveRoute(url: string | undefined): boolean {
  return !!url && SENSITIVE_ROUTE.test(url);
}

/** One parsed query parameter. `code` is an OAuth code here, though as a body key it is usually an error code. */
function scrubQueryParam(name: string, value: unknown): unknown {
  if (/^code$/i.test(name) && value) return REDACTED;
  return scrubValue({ [name]: value })[name];
}

function scrubQueryString(query: unknown): unknown {
  if (typeof query === 'string') return scrubString(query);
  if (Array.isArray(query)) {
    return query.map((pair) => (Array.isArray(pair) && pair.length >= 2 ? [pair[0], scrubQueryParam(String(pair[0]), pair[1])] : pair));
  }
  if (isPlainObject(query)) {
    return Object.fromEntries(Object.entries(query).map(([name, value]) => [name, scrubQueryParam(name, value)]));
  }
  return scrubValue(query);
}

function scrubRequest(request: Rec): Rec {
  const out: Rec = { ...request };
  const url = typeof request.url === 'string' ? request.url : undefined;

  delete out.cookies;
  delete out.env;
  if (url) out.url = scrubString(url);
  if ('headers' in request) out.headers = scrubHeaders(request.headers);
  if ('query_string' in request) out.query_string = scrubQueryString(request.query_string);
  if (request.data !== undefined && request.data !== null) {
    if (isSensitiveRoute(url)) {
      out.data = REDACTED;
    } else if (typeof request.data === 'string') {
      out.data = scrubBodyString(request.data);
    } else {
      out.data = scrubValue(request.data);
    }
  }
  return out;
}

/** A string body is usually JSON: scrub it by key where it parses, by pattern where it does not. */
function scrubBodyString(body: string): string {
  const trimmed = body.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.stringify(scrubValue(JSON.parse(trimmed)));
    } catch {
      // Truncated or not JSON after all: fall through to pattern scrubbing.
    }
  }
  return scrubString(body);
}

/** Only a stable, non-identifying id survives; an id that is itself an email does not. */
function scrubUser(user: Rec): Rec {
  const id = user.id;
  if (typeof id === 'number') return { id };
  if (typeof id === 'string' && id && scrubString(id) === id) return { id };
  return {};
}

function scrubException(exception: Rec): Rec {
  if (!Array.isArray(exception.values)) return exception;
  return {
    ...exception,
    values: exception.values.map((entry: Rec) => {
      const out: Rec = { ...entry };
      if (typeof entry.value === 'string') out.value = scrubString(entry.value);
      const stacktrace = entry.stacktrace as Rec | undefined;
      if (stacktrace && Array.isArray(stacktrace.frames)) {
        // Frames keep file, function and line; only captured local variables are scrubbed.
        out.stacktrace = {
          ...stacktrace,
          frames: stacktrace.frames.map((frame: Rec) => (frame.vars ? { ...frame, vars: scrubValue(frame.vars) } : frame)),
        };
      }
      if (isPlainObject(entry.mechanism) && entry.mechanism.data) {
        out.mechanism = { ...entry.mechanism, data: scrubValue(entry.mechanism.data) };
      }
      return out;
    }),
  };
}

function scrubSpan(span: Rec): Rec {
  const out: Rec = { ...span };
  if (typeof span.description === 'string') out.description = scrubString(span.description);
  if (span.data) out.data = scrubValue(span.data);
  return out;
}

/** Breadcrumbs: console arguments, fetch/xhr URLs, navigation targets. */
export function scrubBreadcrumb<B extends object>(breadcrumb: B): B {
  const source = breadcrumb as Rec;
  const out: Rec = { ...source };
  if (typeof source.message === 'string') out.message = scrubString(source.message);
  if (source.data) out.data = scrubValue(source.data);
  return out as B;
}

function scrubEventUnsafe(event: Rec): Rec {
  const out: Rec = { ...event };

  if (typeof event.message === 'string') out.message = scrubString(event.message);
  if (isPlainObject(event.logentry)) out.logentry = scrubValue(event.logentry);
  if (typeof event.transaction === 'string') out.transaction = scrubString(event.transaction);
  if (isPlainObject(event.exception)) out.exception = scrubException(event.exception);
  if (isPlainObject(event.request)) out.request = scrubRequest(event.request);
  if (isPlainObject(event.user)) out.user = scrubUser(event.user);
  if (Array.isArray(event.breadcrumbs)) out.breadcrumbs = event.breadcrumbs.map((b: Rec) => scrubBreadcrumb(b));
  if (event.extra) out.extra = scrubValue(event.extra);
  if (event.tags) out.tags = scrubValue(event.tags);
  if (isPlainObject(event.contexts)) {
    const { geo: _geo, ...contexts } = event.contexts;
    out.contexts = scrubValue(contexts);
  }
  if (Array.isArray(event.spans)) out.spans = event.spans.map((span: Rec) => scrubSpan(span));

  return out;
}

/**
 * Scrub a whole error or transaction event. Never throws: if scrubbing itself
 * fails, what is sent is the exception type and stack only, so an error is not
 * lost and nothing unscrubbed leaves.
 */
export function scrubEvent<E extends object>(event: E): E {
  try {
    return scrubEventUnsafe(event as Rec) as E;
  } catch {
    const source = event as Rec;
    const exception = source.exception as Rec | undefined;
    const values = Array.isArray(exception?.values) ? (exception.values as Rec[]) : [];
    return {
      event_id: source.event_id,
      timestamp: source.timestamp,
      start_timestamp: source.start_timestamp,
      type: source.type,
      level: source.level,
      platform: source.platform,
      environment: source.environment,
      release: source.release,
      tags: { scrub_failed: 'true' },
      ...(values.length
        ? { exception: { values: values.map((v) => ({ type: v.type, value: '[scrub failed]', stacktrace: v.stacktrace })) } }
        : { message: '[scrub failed]' }),
    } as unknown as E;
  }
}

/**
 * Session replay sends its own stream of breadcrumbs and network spans
 * (URLs with query strings, console output) that never pass through
 * `beforeSend`, so they are scrubbed here. DOM snapshots are left to replay's
 * own text/input masking.
 */
export function scrubReplayEvent<R extends object>(recordingEvent: R): R {
  try {
    const source = recordingEvent as Rec;
    // rrweb type 5 is a custom event: Sentry's breadcrumb / performanceSpan / options frames.
    if (source.type !== 5 || !isPlainObject(source.data)) return recordingEvent;
    return { ...source, data: { ...source.data, payload: scrubValue(source.data.payload) } } as R;
  } catch {
    return recordingEvent;
  }
}

/**
 * Options every `Sentry.init` spreads in. Structural types on purpose: the
 * browser, Node and edge SDKs each have their own event types and this fits all.
 */
export const scrubbingOptions = {
  sendDefaultPii: false,
  beforeSend: <E extends object>(event: E): E | null => scrubEvent(event),
  beforeSendTransaction: <E extends object>(event: E): E | null => scrubEvent(event),
  beforeBreadcrumb: <B extends object>(breadcrumb: B): B | null => scrubBreadcrumb(breadcrumb),
};
