/**
 * AtithiOps V4 — Transactional Outbound Webhook Outbox & SSRF-Safe Delivery Guard
 *
 * Security & Reliability Guarantees:
 *   - Strict delivery state machine (`PENDING -> IN_FLIGHT -> DELIVERED | RETRY_SCHEDULED | DEAD_LETTER`)
 *     with `maxAttempts` enforcement and terminal immutability
 *   - Strict HTTPS-only SSRF firewall blocking `http:`, credentials-in-URL, control chars,
 *     `localhost`, `.local`/`.internal`, `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`,
 *     `192.168.0.0/16`, `169.254.0.0/16`, `0.0.0.0/8`, `[::1]`, `fc00::/7`, `fe80::/10`,
 *     and IPv4-mapped IPv6 equivalents
 *   - Timestamped HMAC-SHA256 signing (`t=<unix>,v1=<hex>`) & `timingSafeEqual` verification
 *     with configurable replay window (`300s` default)
 *   - Pure deterministic exponential backoff (no PRNG calls, explicit deterministic `jitterMs`)
 *   - Strict 4-role allowlist (`ADMIN|BUYER|AGENCY|WORKER` — zero `SYSTEM`/`OPERATOR`)
 *   - Secret & credential scrubbing across all returned logs and error strings
 *
 * Uses Node built-ins only (`node:crypto`). Zero third-party dependencies.
 */

import crypto from 'node:crypto';

export const ALLOWED_FOUR_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type AllowedWebhookRole = (typeof ALLOWED_FOUR_ROLES)[number];

export const WEBHOOK_DELIVERY_STATES = [
  'PENDING',
  'IN_FLIGHT',
  'DELIVERED',
  'RETRY_SCHEDULED',
  'DEAD_LETTER',
] as const;
export type WebhookDeliveryState = (typeof WEBHOOK_DELIVERY_STATES)[number];

export type WebhookErrorCode =
  | 'INVALID_INPUT'
  | 'FORBIDDEN_ROLE'
  | 'SSRF_BLOCKED_DESTINATION'
  | 'INVALID_STATE_TRANSITION'
  | 'MAX_ATTEMPTS_EXCEEDED'
  | 'SIGNATURE_EXPIRED'
  | 'SIGNATURE_INVALID';

export interface OutboxEntry {
  deliveryId: string;
  tenantId: string;
  subscriberRole: AllowedWebhookRole;
  destinationUrl: string;
  eventType: string;
  payloadJson: string;
  status: WebhookDeliveryState;
  attemptCount: number;
  maxAttempts: number;
  nextAttemptAtMs: number;
  lastHttpStatus: number | null;
  lastErrorRedacted: string | null;
  deliveredAtMs: number | null;
}

export interface CreateOutboxEntryInput {
  deliveryId: string;
  tenantId: string;
  subscriberRole: string;
  destinationUrl: string;
  eventType: string;
  payloadJson: string;
  nowMs: number;
  maxAttempts?: number;
}

export interface BackoffOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterMs?: number;
}

export interface DeliveryOutcomeInput {
  nowMs: number;
  succeeded: boolean;
  httpStatus?: number | null;
  rawErrorDetail?: string | null;
  signingSecret?: string | null;
  backoff?: BackoffOptions;
}

export interface SignatureVerifyOptions {
  nowSec: number;
  toleranceSec?: number;
}

export interface SafeDeliveryLog {
  deliveryId: string;
  tenantId: string;
  status: WebhookDeliveryState;
  attemptCount: number;
  httpStatus: number | null;
  destinationHost: string;
  errorRedacted: string | null;
}

export const DEFAULT_MAX_DELIVERY_ATTEMPTS = 5 as const;
export const DEFAULT_REPLAY_TOLERANCE_SEC = 300 as const;
export const DEFAULT_BASE_BACKOFF_MS = 1000 as const;
export const DEFAULT_MAX_BACKOFF_MS = 60_000 as const;

const ALLOWED_TRANSITIONS: Readonly<Record<WebhookDeliveryState, readonly WebhookDeliveryState[]>> = {
  PENDING: ['IN_FLIGHT'],
  IN_FLIGHT: ['DELIVERED', 'RETRY_SCHEDULED', 'DEAD_LETTER'],
  RETRY_SCHEDULED: ['IN_FLIGHT', 'DEAD_LETTER'],
  DELIVERED: [],
  DEAD_LETTER: [],
};

const ALLOWED_ROLE_SET = new Set<string>(ALLOWED_FOUR_ROLES);
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;
const IDENT_RE = /^[A-Za-z0-9._:-]{3,96}$/;
const EVENT_TYPE_RE = /^[a-z][a-z0-9._-]{2,63}$/;
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export class WebhookDeliveryGuardError extends Error {
  readonly code: WebhookErrorCode;

  constructor(code: WebhookErrorCode, message: string) {
    super(scrubWebhookSecrets(message));
    this.name = 'WebhookDeliveryGuardError';
    this.code = code;
  }
}

/**
 * Redacts signing secrets, Bearer/Authorization headers, webhook signatures, and
 * embedded URL credentials from any returned diagnostic or log string.
 */
export function scrubWebhookSecrets(raw: string, explicitSecrets: readonly (string | null | undefined)[] = []): string {
  let out = String(raw ?? '');
  for (const sec of explicitSecrets) {
    if (typeof sec === 'string' && sec.trim().length >= 6) {
      out = out.split(sec).join('[REDACTED_SECRET]');
    }
  }
  return out
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{4,}/gi, '$1[REDACTED]')
    .replace(/\b(authorization|x-webhook-secret|x-signature|v1)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/(https?:\/\/)([^/\s:@]+):([^/\s@]+)@/gi, '$1[REDACTED]:[REDACTED]@')
    .replace(CONTROL_CHAR_RE, ' ')
    .trim();
}

function isBlockedIpv4Tuple(a: number, b: number, c: number, d: number): string | null {
  if ([a, b, c, d].some((oct) => !Number.isInteger(oct) || oct < 0 || oct > 255)) {
    return 'Malformed IPv4 octet';
  }
  if (a === 127) return 'Blocked IPv4 loopback (127.0.0.0/8)';
  if (a === 10) return 'Blocked RFC1918 private network (10.0.0.0/8)';
  if (a === 172 && b >= 16 && b <= 31) return 'Blocked RFC1918 private network (172.16.0.0/12)';
  if (a === 192 && b === 168) return 'Blocked RFC1918 private network (192.168.0.0/16)';
  if (a === 169 && b === 254) return 'Blocked link-local / cloud metadata range (169.254.0.0/16)';
  if (a === 0) return 'Blocked unspecified network (0.0.0.0/8)';
  if (a === 100 && b >= 64 && b <= 127) return 'Blocked CGNAT shared address space (100.64.0.0/10)';
  return null;
}

function normalizeHostForSsrf(rawHostname: string): string {
  const lower = rawHostname.trim().toLowerCase();
  return lower.startsWith('[') && lower.endsWith(']') ? lower.slice(1, -1) : lower;
}

function checkBlockedIpv6(host: string): string | null {
  // NAT64 well-known prefix 64:ff9b::/96 can carry any IPv4 target (loopback, RFC1918, metadata).
  if (host.startsWith('64:ff9b:')) {
    return 'Blocked NAT64 well-known prefix (64:ff9b::/96)';
  }
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') {
    return 'Blocked IPv6 loopback ([::1])';
  }
  if (host === '::' || host === '0:0:0:0:0:0:0:0') {
    return 'Blocked IPv6 unspecified ([::])';
  }
  // Unique Local Addresses fc00::/7 (`fc..` and `fd..`)
  if (/^(?:fc|fd)[0-9a-f]{2}:/i.test(host)) {
    return 'Blocked IPv6 unique local range (fc00::/7)';
  }
  // Link-local fe80::/10 (`fe8x`, `fe9x`, `feax`, `febx`)
  if (/^fe[89ab][0-9a-f]:/i.test(host)) {
    return 'Blocked IPv6 link-local range (fe80::/10)';
  }
  // IPv4-mapped IPv6 in dotted form (`::ffff:127.0.0.1`) or URL-normalized hex (`::ffff:7f00:1`)
  if (host.startsWith('::ffff:')) {
    const tail = host.slice(7);
    const dotted = IPV4_RE.exec(tail);
    if (dotted) {
      return isBlockedIpv4Tuple(
        Number.parseInt(dotted[1], 10),
        Number.parseInt(dotted[2], 10),
        Number.parseInt(dotted[3], 10),
        Number.parseInt(dotted[4], 10)
      );
    }
    const hexPair = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
    if (hexPair) {
      const hi = Number.parseInt(hexPair[1], 16);
      const lo = Number.parseInt(hexPair[2], 16);
      return isBlockedIpv4Tuple((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff);
    }
  }
  return null;
}

/**
 * Validates that an outbound webhook destination URL uses strict HTTPS without
 * embedded credentials, control characters, loopback, private, link-local, or
 * cloud metadata SSRF targets.
 */
export function validateWebhookDestinationUrl(
  rawUrl: string
): { ok: true; normalizedUrl: string; hostname: string } | { ok: false; code: 'SSRF_BLOCKED_DESTINATION'; reason: string } {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0 || CONTROL_CHAR_RE.test(rawUrl)) {
    return { ok: false, code: 'SSRF_BLOCKED_DESTINATION', reason: 'Malformed or empty webhook destination URL' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch (err) {
    return {
      ok: false,
      code: 'SSRF_BLOCKED_DESTINATION',
      reason: `Unparseable URL (${err instanceof Error ? err.message : 'invalid'})`,
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      code: 'SSRF_BLOCKED_DESTINATION',
      reason: `Only https: destinations are allowed (rejected "${parsed.protocol}")`,
    };
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return {
      ok: false,
      code: 'SSRF_BLOCKED_DESTINATION',
      reason: 'Embedded credentials in webhook destination URL are forbidden',
    };
  }

  const host = normalizeHostForSsrf(parsed.hostname);
  if (!host) {
    return { ok: false, code: 'SSRF_BLOCKED_DESTINATION', reason: 'Missing destination hostname' };
  }
  // `localhost.` and `metadata.internal.` are the same FQDNs; check the dotless form too.
  const bareHost = host.replace(/\.+$/, '');
  if (
    bareHost === 'localhost' ||
    bareHost.endsWith('.localhost') ||
    bareHost.endsWith('.local') ||
    bareHost.endsWith('.internal')
  ) {
    return {
      ok: false,
      code: 'SSRF_BLOCKED_DESTINATION',
      reason: `Blocked local/internal destination hostname "${host}"`,
    };
  }

  const ipv4Match = IPV4_RE.exec(host);
  if (ipv4Match) {
    const blocked = isBlockedIpv4Tuple(
      Number.parseInt(ipv4Match[1], 10),
      Number.parseInt(ipv4Match[2], 10),
      Number.parseInt(ipv4Match[3], 10),
      Number.parseInt(ipv4Match[4], 10)
    );
    if (blocked) {
      return { ok: false, code: 'SSRF_BLOCKED_DESTINATION', reason: blocked };
    }
  }

  if (host.includes(':')) {
    const blocked6 = checkBlockedIpv6(host);
    if (blocked6) {
      return { ok: false, code: 'SSRF_BLOCKED_DESTINATION', reason: blocked6 };
    }
  }

  return { ok: true, normalizedUrl: parsed.toString(), hostname: host };
}

/**
 * Pure deterministic exponential backoff calculator (zero PRNG calls).
 */
export function computeRetryBackoffMs(attemptNumber: number, options: BackoffOptions = {}): number {
  if (!Number.isInteger(attemptNumber) || attemptNumber < 1) {
    throw new RangeError('attemptNumber must be an integer >= 1');
  }
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_BACKOFF_MS;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_BACKOFF_MS;
  const jitterMs = options.jitterMs ?? 0;

  if (!Number.isFinite(baseDelayMs) || baseDelayMs <= 0 || !Number.isFinite(maxDelayMs) || maxDelayMs < baseDelayMs) {
    throw new RangeError('Invalid baseDelayMs / maxDelayMs backoff configuration');
  }
  if (!Number.isFinite(jitterMs) || jitterMs < 0) {
    throw new RangeError('jitterMs must be a non-negative finite number');
  }

  const expDelay = Math.min(maxDelayMs, baseDelayMs * 2 ** (attemptNumber - 1));
  return Math.min(maxDelayMs, expDelay + jitterMs);
}

/**
 * Builds timestamped HMAC-SHA256 header (`t=<unix>,v1=<hex>`).
 */
export function buildWebhookSignatureHeader(
  rawBody: string,
  signingSecret: string,
  timestampSec: number
): string {
  if (typeof signingSecret !== 'string' || signingSecret.length < 16) {
    throw new WebhookDeliveryGuardError('INVALID_INPUT', 'signingSecret must be at least 16 characters');
  }
  if (!Number.isInteger(timestampSec) || timestampSec <= 0) {
    throw new WebhookDeliveryGuardError('INVALID_INPUT', 'timestampSec must be a positive Unix second integer');
  }
  const digest = crypto
    .createHmac('sha256', signingSecret)
    .update(`${timestampSec}.${rawBody}`, 'utf8')
    .digest('hex');
  return `t=${timestampSec},v1=${digest}`;
}

/**
 * Verifies a `t=<unix>,v1=<hex>` signature header using `crypto.timingSafeEqual`
 * and strict replay-window tolerance (`300s` default).
 */
export function verifyWebhookSignatureHeader(
  rawBody: string,
  headerValue: string,
  signingSecret: string,
  options: SignatureVerifyOptions
): { ok: true; timestampSec: number } | { ok: false; code: 'SIGNATURE_INVALID' | 'SIGNATURE_EXPIRED'; reason: string } {
  const toleranceSec = options.toleranceSec ?? DEFAULT_REPLAY_TOLERANCE_SEC;
  if (!Number.isFinite(options.nowSec) || !Number.isFinite(toleranceSec) || toleranceSec < 0) {
    return { ok: false, code: 'SIGNATURE_INVALID', reason: 'Invalid replay window configuration' };
  }
  if (typeof headerValue !== 'string' || typeof signingSecret !== 'string' || signingSecret.length < 16) {
    return { ok: false, code: 'SIGNATURE_INVALID', reason: 'Malformed signature header or signing secret' };
  }

  let parsedTimestamp: number | null = null;
  let providedSigHex: string | null = null;
  for (const part of headerValue.split(',')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k === 't' && /^\d+$/.test(v)) parsedTimestamp = Number.parseInt(v, 10);
    if (k === 'v1' && /^[0-9a-f]{64}$/i.test(v)) providedSigHex = v.toLowerCase();
  }

  if (parsedTimestamp === null || providedSigHex === null) {
    return { ok: false, code: 'SIGNATURE_INVALID', reason: 'Missing valid t= or v1= SHA-256 signature components' };
  }

  if (Math.abs(options.nowSec - parsedTimestamp) > toleranceSec) {
    return {
      ok: false,
      code: 'SIGNATURE_EXPIRED',
      reason: `Signature timestamp outside ${toleranceSec}s replay window`,
    };
  }

  const expectedHex = crypto
    .createHmac('sha256', signingSecret)
    .update(`${parsedTimestamp}.${rawBody}`, 'utf8')
    .digest('hex');

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const providedBuf = Buffer.from(providedSigHex, 'hex');
  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return { ok: false, code: 'SIGNATURE_INVALID', reason: 'HMAC-SHA256 digest verification failed' };
  }

  return { ok: true, timestampSec: parsedTimestamp };
}

/**
 * Creates a validated `PENDING` outbox entry fail-closed.
 */
export function createOutboxEntry(input: CreateOutboxEntryInput): OutboxEntry {
  if (!IDENT_RE.test(input.deliveryId) || !IDENT_RE.test(input.tenantId)) {
    throw new WebhookDeliveryGuardError('INVALID_INPUT', 'deliveryId and tenantId must be valid identifiers');
  }
  const roleUpper = typeof input.subscriberRole === 'string' ? input.subscriberRole.trim().toUpperCase() : '';
  if (!ALLOWED_ROLE_SET.has(roleUpper)) {
    throw new WebhookDeliveryGuardError(
      'FORBIDDEN_ROLE',
      `Role "${roleUpper}" forbidden; only ADMIN|BUYER|AGENCY|WORKER permitted`
    );
  }
  if (!EVENT_TYPE_RE.test(input.eventType)) {
    throw new WebhookDeliveryGuardError('INVALID_INPUT', 'Invalid webhook eventType format');
  }
  if (!Number.isFinite(input.nowMs) || input.nowMs < 0) {
    throw new WebhookDeliveryGuardError('INVALID_INPUT', 'nowMs must be non-negative finite ms');
  }

  const maxAttempts = input.maxAttempts ?? DEFAULT_MAX_DELIVERY_ATTEMPTS;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 20) {
    throw new WebhookDeliveryGuardError('INVALID_INPUT', 'maxAttempts must be within 1..20');
  }

  const urlCheck = validateWebhookDestinationUrl(input.destinationUrl);
  if (!urlCheck.ok) {
    throw new WebhookDeliveryGuardError('SSRF_BLOCKED_DESTINATION', urlCheck.reason);
  }

  return {
    deliveryId: input.deliveryId,
    tenantId: input.tenantId,
    subscriberRole: roleUpper as AllowedWebhookRole,
    destinationUrl: urlCheck.normalizedUrl,
    eventType: input.eventType,
    payloadJson: input.payloadJson,
    status: 'PENDING',
    attemptCount: 0,
    maxAttempts,
    nextAttemptAtMs: input.nowMs,
    lastHttpStatus: null,
    lastErrorRedacted: null,
    deliveredAtMs: null,
  };
}

function assertTransitionAllowed(from: WebhookDeliveryState, to: WebhookDeliveryState): void {
  // Own-property guard: 'constructor', '__proto__', etc. must fail as a transition, not a TypeError.
  if (!Object.hasOwn(ALLOWED_TRANSITIONS, from) || !ALLOWED_TRANSITIONS[from].includes(to)) {
    throw new WebhookDeliveryGuardError(
      'INVALID_STATE_TRANSITION',
      `Illegal webhook outbox transition ${from} -> ${to}`
    );
  }
}

/**
 * Claims a `PENDING` or due `RETRY_SCHEDULED` outbox item into `IN_FLIGHT`.
 */
export function claimOutboxForDelivery(entry: OutboxEntry, nowMs: number): OutboxEntry {
  assertTransitionAllowed(entry.status, 'IN_FLIGHT');
  if (entry.attemptCount >= entry.maxAttempts) {
    throw new WebhookDeliveryGuardError('MAX_ATTEMPTS_EXCEEDED', 'Cannot claim entry that exhausted maxAttempts');
  }
  if (nowMs < entry.nextAttemptAtMs) {
    throw new WebhookDeliveryGuardError('INVALID_STATE_TRANSITION', 'Retry backoff window has not elapsed yet');
  }
  return {
    ...entry,
    status: 'IN_FLIGHT',
    attemptCount: entry.attemptCount + 1,
  };
}

/**
 * Completes an `IN_FLIGHT` delivery attempt into `DELIVERED`, `RETRY_SCHEDULED`, or `DEAD_LETTER`.
 */
export function recordDeliveryAttemptOutcome(
  entry: OutboxEntry,
  outcome: DeliveryOutcomeInput
): { entry: OutboxEntry; safeLog: SafeDeliveryLog } {
  if (entry.status !== 'IN_FLIGHT') {
    throw new WebhookDeliveryGuardError(
      'INVALID_STATE_TRANSITION',
      `Expected IN_FLIGHT state before recording outcome, got ${entry.status}`
    );
  }

  const parsedDest = new URL(entry.destinationUrl);
  const redactedError = outcome.rawErrorDetail
    ? scrubWebhookSecrets(outcome.rawErrorDetail, [outcome.signingSecret])
    : null;

  if (outcome.succeeded) {
    assertTransitionAllowed(entry.status, 'DELIVERED');
    const reportedStatus = outcome.httpStatus ?? null;
    if (reportedStatus !== null && (!Number.isInteger(reportedStatus) || reportedStatus < 200 || reportedStatus > 299)) {
      throw new WebhookDeliveryGuardError(
        'INVALID_INPUT',
        'A successful delivery must carry a 2xx HTTP status; non-2xx outcomes must be recorded as failures'
      );
    }
    const updated: OutboxEntry = {
      ...entry,
      status: 'DELIVERED',
      lastHttpStatus: reportedStatus,
      lastErrorRedacted: null,
      deliveredAtMs: outcome.nowMs,
    };
    return {
      entry: updated,
      safeLog: {
        deliveryId: updated.deliveryId,
        tenantId: updated.tenantId,
        status: updated.status,
        attemptCount: updated.attemptCount,
        httpStatus: updated.lastHttpStatus,
        destinationHost: parsedDest.hostname,
        errorRedacted: null,
      },
    };
  }

  const exhausted = entry.attemptCount >= entry.maxAttempts;
  const targetState: WebhookDeliveryState = exhausted ? 'DEAD_LETTER' : 'RETRY_SCHEDULED';
  assertTransitionAllowed(entry.status, targetState);

  const delayMs = exhausted ? 0 : computeRetryBackoffMs(entry.attemptCount, outcome.backoff);
  const updated: OutboxEntry = {
    ...entry,
    status: targetState,
    nextAttemptAtMs: exhausted ? entry.nextAttemptAtMs : outcome.nowMs + delayMs,
    lastHttpStatus: outcome.httpStatus ?? null,
    lastErrorRedacted: redactedError,
  };

  return {
    entry: updated,
    safeLog: {
      deliveryId: updated.deliveryId,
      tenantId: updated.tenantId,
      status: updated.status,
      attemptCount: updated.attemptCount,
      httpStatus: updated.lastHttpStatus,
      destinationHost: parsedDest.hostname,
      errorRedacted: redactedError,
    },
  };
}
