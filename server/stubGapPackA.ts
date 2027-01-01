/**
 * AtithiOps — Stub-gap pack A: pure, dependency-free domain engine.
 *
 * Covers three destinations that previously persisted nothing or only listed inbound status:
 *   A. admin.command.sla-timers         — dispatch / check-in SLA windows, escalation & breach state machine
 *   B. admin.reports.scheduled-exports  — export job lifecycle, deterministic CSV, SHA-256 checksum
 *   C. admin.adapters.webhooks          — HMAC-SHA256 signing, exponential backoff, dead-letter decisions
 *
 * Everything here is a pure function of its inputs (clock is passed in as epoch ms), so the same
 * inputs always yield the same windows, transitions, CSV bytes and signatures. The DB-backed runners
 * live in stubGapPackAApi.ts and call these functions.
 *
 * Delivery-time SSRF enforcement (audit finding P0-4): `preflightWebhookEgressTarget` and
 * `vetWebhookRedirectHop` wrap the wave-c egress guard (`waveCWebhookEgressGuard.ts`) so every
 * outbound webhook fetch — and every redirect hop — is resolved and vetted BEFORE the request is
 * issued. A private, loopback, link-local, metadata, NAT64/6to4-embedded or Teredo target fails
 * closed: the sender is never called.
 */
import crypto from 'node:crypto';
import {
  assessWaveCWebhookRedirect,
  assessWaveCWebhookTarget,
  type WaveCWebhookEgressOptions,
  type WaveCWebhookDnsEntry,
} from './waveCWebhookEgressGuard';

// ── A. SLA timers ───────────────────────────────────────────────────────────

export const SLA_TIMER_KINDS = ['DISPATCH', 'CHECK_IN'] as const;
export type SlaTimerKind = (typeof SLA_TIMER_KINDS)[number];

export const SLA_STATES = ['PENDING', 'ESCALATED', 'BREACHED', 'SATISFIED'] as const;
export type SlaState = (typeof SLA_STATES)[number];

const MINUTE_MS = 60_000;

/**
 * DISPATCH: must be dispatched before start. Escalate 180 min before start; breach 120 min before start.
 * CHECK_IN: escalate 15 min before start; breach 15 min after start (no check-in by then).
 */
export function computeSlaWindow(
  kind: SlaTimerKind,
  startsAtMs: number
): { escalateAtMs: number; breachAtMs: number } {
  if (!Number.isFinite(startsAtMs)) throw new RangeError('INVALID_STARTS_AT');
  if (kind === 'DISPATCH') {
    return {
      escalateAtMs: startsAtMs - 180 * MINUTE_MS,
      breachAtMs: startsAtMs - 120 * MINUTE_MS,
    };
  }
  if (kind === 'CHECK_IN') {
    return {
      escalateAtMs: startsAtMs - 15 * MINUTE_MS,
      breachAtMs: startsAtMs + 15 * MINUTE_MS,
    };
  }
  throw new RangeError('INVALID_TIMER_KIND');
}

const SLA_ALLOWED: Readonly<Record<SlaState, readonly SlaState[]>> = {
  PENDING: ['ESCALATED', 'BREACHED', 'SATISFIED'],
  ESCALATED: ['BREACHED', 'SATISFIED'],
  BREACHED: [],
  SATISFIED: [],
};

export function canSlaTransition(from: SlaState, to: SlaState): boolean {
  return SLA_ALLOWED[from].includes(to);
}

export function slaReasonCode(to: Exclude<SlaState, 'PENDING'>): string {
  if (to === 'ESCALATED') return 'ESCALATION_THRESHOLD_REACHED';
  if (to === 'BREACHED') return 'BREACH_DETECTED';
  return 'MANUAL_SATISFIED';
}

/**
 * Ordered automatic transitions due at `nowMs`. Escalation is always emitted before breach, so a timer
 * that is first evaluated after its breach point is recorded as PENDING→ESCALATED→BREACHED (both logged).
 */
export function slaAutomaticTransitions(
  state: SlaState,
  escalateAtMs: number,
  breachAtMs: number,
  nowMs: number
): Array<'ESCALATED' | 'BREACHED'> {
  const out: Array<'ESCALATED' | 'BREACHED'> = [];
  let current: SlaState = state;
  if (current === 'PENDING' && nowMs >= escalateAtMs) {
    out.push('ESCALATED');
    current = 'ESCALATED';
  }
  if (current === 'ESCALATED' && nowMs >= breachAtMs) {
    out.push('BREACHED');
  }
  return out;
}

// ── B. Scheduled exports ────────────────────────────────────────────────────

export const EXPORT_REPORT_KINDS = ['BOOKINGS_CSV'] as const;
export const EXPORT_CADENCES = ['DAILY', 'WEEKLY'] as const;
export type ExportCadence = (typeof EXPORT_CADENCES)[number];

export const EXPORT_CADENCE_MS: Readonly<Record<ExportCadence, number>> = {
  DAILY: 86_400_000,
  WEEKLY: 7 * 86_400_000,
};
export const EXPORT_MAX_PERIOD_MS = 31 * 86_400_000;
export const EXPORT_DEFAULT_MAX_ROWS = 5_000;
export const EXPORT_LEASE_MS = 5 * MINUTE_MS;
export const EXPORT_MAX_ATTEMPTS_DEFAULT = 3;

export const BOOKINGS_CSV_HEADER = [
  'booking_id',
  'status',
  'role_code',
  'headcount',
  'starts_at',
  'ends_at',
] as const;

export interface BookingExportRow {
  id: string;
  status: string;
  roleCode: string;
  headcount: number;
  startsAt: Date;
  endsAt: Date;
}

/** Spreadsheet formula injection guard: prefix cells that begin with a formula trigger character. */
export function neutralizeCsvCell(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export function csvEscapeCell(value: string | number): string {
  const text = typeof value === 'number' ? String(value) : neutralizeCsvCell(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Deterministic CSV: fixed header, LF line endings, ISO-8601 UTC timestamps, caller-supplied row order
 * (the DB query orders by starts_at, id). Same rows ⇒ identical bytes ⇒ identical SHA-256.
 */
export function buildBookingsCsv(rows: readonly BookingExportRow[]): {
  csv: string;
  sha256: string;
  rowCount: number;
} {
  const lines: string[] = [BOOKINGS_CSV_HEADER.join(',')];
  for (const row of rows) {
    lines.push(
      [
        csvEscapeCell(row.id),
        csvEscapeCell(row.status),
        csvEscapeCell(row.roleCode),
        csvEscapeCell(row.headcount),
        csvEscapeCell(row.startsAt.toISOString()),
        csvEscapeCell(row.endsAt.toISOString()),
      ].join(',')
    );
  }
  const csv = `${lines.join('\n')}\n`;
  return { csv, sha256: sha256Hex(csv), rowCount: rows.length };
}

/** Exponential retry for export jobs: 60s, 120s, 240s … capped at 15 min. attempt is 1-based. */
export function exportRetryBackoffMs(attempt: number): number {
  const n = Math.max(1, Math.floor(attempt));
  return Math.min(15 * MINUTE_MS, 60_000 * 2 ** (n - 1));
}

export function exportPeriodValid(startMs: number, endMs: number, nowMs: number): string | null {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return 'INVALID_PERIOD';
  if (endMs <= startMs) return 'INVALID_PERIOD';
  if (endMs - startMs > EXPORT_MAX_PERIOD_MS) return 'PERIOD_TOO_LONG';
  if (endMs > nowMs) return 'PERIOD_IN_FUTURE';
  return null;
}

// ── C. Outbound webhooks ────────────────────────────────────────────────────

export const WEBHOOK_MAX_ATTEMPTS_DEFAULT = 6;
export const WEBHOOK_BACKOFF_CAP_SECONDS = 3_600;
export const WEBHOOK_SIGNATURE_TOLERANCE_SECONDS = 300;
export const WEBHOOK_SEND_TIMEOUT_MS = 5_000;

/** attempt is 1-based: 30s, 60s, 120s, 240s, 480s, 960s … capped at 3600s. */
export function webhookBackoffSeconds(attempt: number): number {
  const n = Math.max(1, Math.floor(attempt));
  return Math.min(WEBHOOK_BACKOFF_CAP_SECONDS, 30 * 2 ** (n - 1));
}

export type WebhookAttemptDecision =
  | { outcome: 'DELIVERED' }
  | { outcome: 'RETRY_SCHEDULED'; backoffSeconds: number }
  | { outcome: 'DEAD_LETTERED' };

/** Decide what happens after attempt `attempts` (already incremented) completed with `ok`. */
export function decideWebhookAttempt(input: {
  attempts: number;
  maxAttempts: number;
  ok: boolean;
}): WebhookAttemptDecision {
  if (input.ok) return { outcome: 'DELIVERED' };
  if (input.attempts >= input.maxAttempts) return { outcome: 'DEAD_LETTERED' };
  return {
    outcome: 'RETRY_SCHEDULED',
    backoffSeconds: webhookBackoffSeconds(input.attempts),
  };
}

/** Canonical JSON: object keys sorted recursively, no insignificant whitespace, integers only. */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new RangeError('NON_INTEGER_NUMBER');
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  throw new RangeError('UNSUPPORTED_JSON_VALUE');
}

/** Header value `t=<unix seconds>,v1=<hex HMAC-SHA256 over "<t>.<body>">`. */
export function signWebhookBody(input: { secret: string; timestampSec: number; body: string }): string {
  const t = Math.floor(input.timestampSec);
  const mac = crypto
    .createHmac('sha256', input.secret)
    .update(`${t}.${input.body}`, 'utf8')
    .digest('hex');
  return `t=${t},v1=${mac}`;
}

export function verifyWebhookSignature(input: {
  secret: string;
  header: string;
  body: string;
  nowSec: number;
  toleranceSec?: number;
}): boolean {
  const match = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(input.header);
  if (!match) return false;
  const t = Number(match[1]);
  const tolerance = input.toleranceSec ?? WEBHOOK_SIGNATURE_TOLERANCE_SECONDS;
  if (Math.abs(input.nowSec - t) > tolerance) return false;
  const expected = Buffer.from(
    crypto.createHmac('sha256', input.secret).update(`${t}.${input.body}`, 'utf8').digest('hex'),
    'hex'
  );
  const provided = Buffer.from(match[2], 'hex');
  return expected.length === provided.length && crypto.timingSafeEqual(expected, provided);
}

const PRIVATE_IPV4: ReadonlyArray<(a: number[]) => boolean> = [
  ([a]) => a === 0 || a === 10 || a === 127,
  ([a, b]) => a === 169 && b === 254,
  ([a, b]) => a === 172 && b >= 16 && b <= 31,
  ([a, b]) => a === 192 && b === 168,
  ([a, b]) => a === 100 && b >= 64 && b <= 127,
  ([a]) => a >= 224,
];

/**
 * SSRF guard for outbound targets: https only, no credentials, no IP literals in private/loopback/
 * link-local/CGNAT/multicast ranges, no localhost-style names, default port 443 or 8443 only.
 * DNS rebinding is out of scope for this pure check and is enforced by the egress allowlist.
 */
export function assertSafeWebhookTargetUrl(
  raw: string
): { ok: true; url: string } | { ok: false; code: 'INVALID_TARGET_URL' } {
  if (typeof raw !== 'string' || raw.length < 12 || raw.length > 512) return { ok: false, code: 'INVALID_TARGET_URL' };
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, code: 'INVALID_TARGET_URL' };
  }
  if (parsed.protocol !== 'https:') return { ok: false, code: 'INVALID_TARGET_URL' };
  if (parsed.username || parsed.password) return { ok: false, code: 'INVALID_TARGET_URL' };
  if (parsed.port && parsed.port !== '443' && parsed.port !== '8443') return { ok: false, code: 'INVALID_TARGET_URL' };
  const host = parsed.hostname.toLowerCase();
  if (!host || host.includes(':') || host.startsWith('[')) return { ok: false, code: 'INVALID_TARGET_URL' };
  if (host === 'localhost' || /\.(localhost|local|internal|localdomain)$/.test(host)) {
    return { ok: false, code: 'INVALID_TARGET_URL' };
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const octets = host.split('.').map((x) => Number(x));
    if (octets.some((x) => x < 0 || x > 255) || PRIVATE_IPV4.some((test) => test(octets))) {
      return { ok: false, code: 'INVALID_TARGET_URL' };
    }
  }
  if (!host.includes('.') && !/^\d/.test(host)) return { ok: false, code: 'INVALID_TARGET_URL' };
  return { ok: true, url: parsed.toString() };
}

/**
 * Delivery-time egress pre-flight (audit finding P0-4). Wraps `assessWaveCWebhookTarget`: resolves
 * the target DNS and refuses any private, loopback, link-local, metadata, NAT64/6to4-embedded or
 * Teredo address BEFORE a fetch is issued. The dispatcher MUST call this immediately before every
 * outbound request and dial one of the returned `pinned` addresses (DNS-rebinding defence).
 */
export type WebhookEgressPreflight =
  | { ok: true; url: string; pinned: WaveCWebhookDnsEntry[] }
  | { ok: false; code: string; error: string };

export async function preflightWebhookEgressTarget(
  rawUrl: string,
  options: WaveCWebhookEgressOptions = {}
): Promise<WebhookEgressPreflight> {
  const result = await assessWaveCWebhookTarget(rawUrl, options);
  if (!result.ok) return { ok: false, code: result.code, error: result.error };
  return { ok: true, url: result.url.toString(), pinned: result.pinned };
}

/**
 * Delivery-time redirect vetting (audit finding P0-4). Wraps `assessWaveCWebhookRedirect`: every
 * redirect hop is re-resolved and re-vetted; anything beyond the hard-capped hop count or pointing
 * at a private/loopback/Teredo address is refused.
 */
export async function vetWebhookRedirectHop(
  input: { location: string; hop: number; options?: WaveCWebhookEgressOptions }
): Promise<WebhookEgressPreflight> {
  const result = await assessWaveCWebhookRedirect(input);
  if (!result.ok) return { ok: false, code: result.code, error: result.error };
  return { ok: true, url: result.url.toString(), pinned: result.pinned };
}

/**
 * Sender wrapper that enforces the egress pre-flight: a target that fails vetting is refused with
 * `WEBHOOK_EGRESS_REJECTED` and the underlying sender is NEVER called — the fetch cannot happen.
 */
export function createEgressGuardedSender(
  sender: (input: {
    url: string;
    headers: Record<string, string>;
    body: string;
    timeoutMs: number;
  }) => Promise<{ ok: boolean; statusCode?: number; errorCode?: string }>,
  options: WaveCWebhookEgressOptions = {}
) {
  return async (input: {
    url: string;
    headers: Record<string, string>;
    body: string;
    timeoutMs: number;
  }): Promise<{ ok: boolean; statusCode?: number; errorCode?: string }> => {
    const preflight = await preflightWebhookEgressTarget(input.url, options);
    if (!preflight.ok) {
      return { ok: false, errorCode: 'WEBHOOK_EGRESS_REJECTED' };
    }
    return sender({ ...input, url: preflight.url });
  };
}

/**
 * External dispatch is a deliberate opt-in. Without it the platform must answer 503 PROVIDER_UNAVAILABLE
 * rather than pretend a delivery happened.
 */
export type WebhookDispatchGate =
  | { enabled: true; signingSecret: string; reason: 'ENABLED' }
  | { enabled: false; signingSecret: null; reason: 'OUTBOUND_DISPATCH_DISABLED' | 'SIGNING_SECRET_MISSING' };

export function webhookDispatchGate(env: (key: string) => string | undefined): WebhookDispatchGate {
  if ((env('WEBHOOK_OUTBOUND_DISPATCH') ?? '').trim() !== 'enabled') {
    return { enabled: false, signingSecret: null, reason: 'OUTBOUND_DISPATCH_DISABLED' };
  }
  const secret = (env('WEBHOOK_SIGNING_SECRET') ?? '').trim();
  if (secret.length < 32) {
    return { enabled: false, signingSecret: null, reason: 'SIGNING_SECRET_MISSING' };
  }
  return { enabled: true, signingSecret: secret, reason: 'ENABLED' };
}
