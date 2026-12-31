/**
 * AtithiOps V4 — GM25 Public Intake Contract (`public.hotels.demo` & `public.contact.support`)
 * (Strict Zod/Mini Schemas · Pan-India City Enum · Honeypot Guard · PII-Safe Rate-Limit Keys · CSRF Policy)
 *
 * Security & Privacy Invariants:
 *   1. Strict `zod/mini` object schemas reject unknown keys, raw Aadhaar/PAN/mobile leaks, and malformed inputs.
 *   2. Explicit CSRF requirement metadata (`X-CSRF-Token`) documented and enforceable at the intake gateway.
 *   3. Pan-India city enum spans North, West, South, East, and Multi-City deployments (NO single-city lock).
 *   4. Deterministic rate-limit bucket key builder hashes normalized IP + email with domain separation,
 *      guaranteeing zero raw PII inside cache/rate-limit keys.
 *   5. Non-empty honeypot fields fail closed cleanly before persistence.
 *   6. Masked PII projection (`o***@g***.in`, `******3210`) prevents raw contact exposure in logs or responses.
 */

import crypto from 'node:crypto';
import * as z from 'zod/mini';

export const PAN_INDIA_CITY_META = {
  DELHI_NCR: { label: 'Delhi NCR', stateCode: '07', corridor: 'NORTH' },
  JAIPUR: { label: 'Jaipur', stateCode: '08', corridor: 'NORTH' },
  CHANDIGARH: { label: 'Chandigarh', stateCode: '04', corridor: 'NORTH' },
  LUCKNOW: { label: 'Lucknow', stateCode: '09', corridor: 'NORTH' },
  MUMBAI: { label: 'Mumbai', stateCode: '27', corridor: 'WEST' },
  PUNE: { label: 'Pune', stateCode: '27', corridor: 'WEST' },
  AHMEDABAD: { label: 'Ahmedabad', stateCode: '24', corridor: 'WEST' },
  GOA: { label: 'Goa', stateCode: '30', corridor: 'WEST' },
  BENGALURU: { label: 'Bengaluru', stateCode: '29', corridor: 'SOUTH' },
  HYDERABAD: { label: 'Hyderabad', stateCode: '36', corridor: 'SOUTH' },
  CHENNAI: { label: 'Chennai', stateCode: '33', corridor: 'SOUTH' },
  KOCHI: { label: 'Kochi', stateCode: '32', corridor: 'SOUTH' },
  VISAKHAPATNAM: { label: 'Visakhapatnam', stateCode: '37', corridor: 'SOUTH' },
  KOLKATA: { label: 'Kolkata', stateCode: '19', corridor: 'EAST' },
  BHUBANESWAR: { label: 'Bhubaneswar', stateCode: '21', corridor: 'EAST' },
  GUWAHATI: { label: 'Guwahati', stateCode: '18', corridor: 'EAST' },
  MULTI_CITY_PAN_INDIA: { label: 'Multi-City Pan-India Group', stateCode: '99', corridor: 'MULTI_REGION' },
} as const;

export type PanIndiaCityCode = keyof typeof PAN_INDIA_CITY_META;

export const PAN_INDIA_CITY_CODES = Object.keys(PAN_INDIA_CITY_META) as [
  PanIndiaCityCode,
  ...PanIndiaCityCode[],
];

export const SUPPORT_DESK_CHANNELS = [
  'VENUE_ENTERPRISE_DESK',
  'AGENCY_PARTNER_DESK',
  'WORKER_ZERO_FEE_HELPLINE',
  'DPDP_PRIVACY_GRIEVANCE',
] as const;

export type SupportDeskChannel = (typeof SUPPORT_DESK_CHANNELS)[number];

export interface PublicIntakeSecurityPolicy {
  readonly destination: 'public.hotels.demo' | 'public.contact.support';
  readonly method: 'POST';
  readonly requiresCsrf: true;
  readonly csrfHeaderName: 'X-CSRF-Token';
  readonly requiresOriginMatch: true;
  readonly panIndiaEnabled: true;
  readonly singleCityLocked: false;
  readonly maxBodyBytes: number;
  readonly rateLimitWindowMs: number;
  readonly maxRequestsPerWindow: number;
}

export const PUBLIC_DEMO_INTAKE_POLICY: PublicIntakeSecurityPolicy = Object.freeze({
  destination: 'public.hotels.demo',
  method: 'POST',
  requiresCsrf: true,
  csrfHeaderName: 'X-CSRF-Token',
  requiresOriginMatch: true,
  panIndiaEnabled: true,
  singleCityLocked: false,
  maxBodyBytes: 8192,
  rateLimitWindowMs: 15 * 60 * 1000,
  maxRequestsPerWindow: 5,
});

export const PUBLIC_SUPPORT_INTAKE_POLICY: PublicIntakeSecurityPolicy = Object.freeze({
  destination: 'public.contact.support',
  method: 'POST',
  requiresCsrf: true,
  csrfHeaderName: 'X-CSRF-Token',
  requiresOriginMatch: true,
  panIndiaEnabled: true,
  singleCityLocked: false,
  maxBodyBytes: 8192,
  rateLimitWindowMs: 15 * 60 * 1000,
  maxRequestsPerWindow: 8,
});

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{2,120}\.[^\s@]{2,24}$/;
const RAW_AADHAAR_RE = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/;
const RAW_PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/i;
const RAW_IN_MOBILE_RE = /(?:\+91[\s-]*)?[6-9]\d{9}\b/;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

function hasForbiddenRawPiiText(value: string): boolean {
  return (
    RAW_AADHAAR_RE.test(value) ||
    RAW_PAN_RE.test(value) ||
    RAW_IN_MOBILE_RE.test(value) ||
    CONTROL_CHAR_RE.test(value)
  );
}

const cleanSafeText = (minLen: number, maxLen: number) =>
  z.string().check(
    z.trim(),
    z.minLength(minLen),
    z.maxLength(maxLen),
    z.refine((val) => !hasForbiddenRawPiiText(val), {
      message: 'Free-text field must not contain raw Aadhaar, PAN, mobile numbers, or control characters.',
    })
  );

export const publicHotelsDemoIntakeSchema = z.strictObject({
  venueName: cleanSafeText(3, 120),
  city: z.enum(PAN_INDIA_CITY_CODES),
  contactEmail: z.string().check(
    z.trim(),
    z.toLowerCase(),
    z.minLength(5),
    z.maxLength(160),
    z.regex(EMAIL_RE)
  ),
  shiftFocus: cleanSafeText(4, 240),
  estimatedHeadcount: z.optional(z.number().check(z.int(), z.minimum(1), z.maximum(500))),
  website_url_trap: z.optional(z.string().check(z.maxLength(200))),
});

export type PublicHotelsDemoIntakeInput = z.infer<typeof publicHotelsDemoIntakeSchema>;

export const publicContactSupportIntakeSchema = z.strictObject({
  channel: z.enum(SUPPORT_DESK_CHANNELS),
  city: z.enum(PAN_INDIA_CITY_CODES),
  subject: cleanSafeText(4, 120),
  message: cleanSafeText(10, 1000),
  reporterEmail: z.optional(
    z.string().check(
      z.trim(),
      z.toLowerCase(),
      z.minLength(5),
      z.maxLength(160),
      z.regex(EMAIL_RE)
    )
  ),
  website_url_trap: z.optional(z.string().check(z.maxLength(200))),
});

export type PublicContactSupportIntakeInput = z.infer<typeof publicContactSupportIntakeSchema>;

export interface MaskedPublicIntakeProjection {
  destination: 'public.hotels.demo' | 'public.contact.support';
  city: PanIndiaCityCode;
  corridor: string;
  contactEmailMasked: string | null;
  requiresCsrf: true;
  rateLimitBucketKey: string;
}

export type PublicIntakeValidationResult<T> =
  | {
      ok: true;
      data: T;
      policy: PublicIntakeSecurityPolicy;
      maskedLogProjection: MaskedPublicIntakeProjection;
    }
  | {
      ok: false;
      status: 400 | 403 | 422;
      code:
        | 'CSRF_TOKEN_REQUIRED'
        | 'BOT_HONEYPOT_TRIGGERED'
        | 'VALIDATION_FAILED';
      message: string;
      issues?: string[];
    };

/**
 * Checks whether a spam honeypot field (`website_url_trap`) was populated.
 */
export function isHoneypotTriggered(honeypotValue: unknown): boolean {
  return typeof honeypotValue === 'string' && honeypotValue.trim().length > 0;
}

/**
 * Masks email addresses strictly before logging or operator echo (`ops@hotel.in` -> `o***@h***.in`).
 */
export function maskEmailAddress(rawEmail: string): string {
  const trimmed = rawEmail.trim().toLowerCase();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0 || atIdx >= trimmed.length - 1) {
    return '***@***';
  }
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  const dotIdx = domain.lastIndexOf('.');
  const maskedLocal = `${local.slice(0, 1)}***`;
  if (dotIdx <= 0) {
    return `${maskedLocal}@${domain.slice(0, 1)}***`;
  }
  const domainRoot = domain.slice(0, dotIdx);
  const tld = domain.slice(dotIdx);
  return `${maskedLocal}@${domainRoot.slice(0, 1)}***${tld}`;
}

/**
 * Masks phone strings cleanly (`+91 9876543210` -> `******3210`).
 */
export function maskPhoneNumber(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length < 4) {
    return '******';
  }
  return `******${digits.slice(-4)}`;
}

/**
 * Builds a deterministic, PII-free rate-limit bucket key (`rl:gm25:<destination>:<bucket>:<hash>`).
 * Raw IP address and raw email are HMAC/SHA-256 hashed so no PII ever sits in cache keys or metrics.
 */
export function buildPublicIntakeRateLimitKey(params: {
  destination: 'public.hotels.demo' | 'public.contact.support';
  clientIp: string;
  contactEmail?: string | null;
  windowBucketEpoch: number;
  bucketSalt?: string;
}): string {
  const normalizedIp = params.clientIp.trim().toLowerCase() || 'unknown-ip';
  const normalizedEmail = (params.contactEmail ?? '').trim().toLowerCase();
  const bucket = Math.max(0, Math.floor(params.windowBucketEpoch));
  const salt = params.bucketSalt ?? 'atithiops-gm25-public-rl-v1';

  const digest = crypto
    .createHmac('sha256', salt)
    .update(`${params.destination}|${bucket}|${normalizedIp}|${normalizedEmail}`, 'utf8')
    .digest('hex')
    .slice(0, 24);

  return `rl:gm25:${params.destination}:${bucket}:${digest}`;
}

export function validatePublicHotelsDemoIntake(params: {
  payload: unknown;
  csrfToken: string | null | undefined;
  clientIp: string;
  nowMs: number;
  bucketSalt?: string;
}): PublicIntakeValidationResult<PublicHotelsDemoIntakeInput> {
  if (typeof params.csrfToken !== 'string' || params.csrfToken.trim().length < 16) {
    return {
      ok: false,
      status: 403,
      code: 'CSRF_TOKEN_REQUIRED',
      message: 'Valid X-CSRF-Token header is required for public.hotels.demo intake.',
    };
  }

  const parsed = publicHotelsDemoIntakeSchema.safeParse(params.payload);
  if (!parsed.success) {
    return {
      ok: false,
      status: 422,
      code: 'VALIDATION_FAILED',
      message: 'Demo intake payload failed strict schema validation.',
      issues: parsed.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
    };
  }

  if (isHoneypotTriggered(parsed.data.website_url_trap)) {
    return {
      ok: false,
      status: 400,
      code: 'BOT_HONEYPOT_TRIGGERED',
      message: 'Automated spam trap rejected submission.',
    };
  }

  const windowBucket = Math.floor(params.nowMs / PUBLIC_DEMO_INTAKE_POLICY.rateLimitWindowMs);
  const meta = PAN_INDIA_CITY_META[parsed.data.city];

  return {
    ok: true,
    data: parsed.data,
    policy: PUBLIC_DEMO_INTAKE_POLICY,
    maskedLogProjection: {
      destination: 'public.hotels.demo',
      city: parsed.data.city,
      corridor: meta.corridor,
      contactEmailMasked: maskEmailAddress(parsed.data.contactEmail),
      requiresCsrf: true,
      rateLimitBucketKey: buildPublicIntakeRateLimitKey({
        destination: 'public.hotels.demo',
        clientIp: params.clientIp,
        contactEmail: parsed.data.contactEmail,
        windowBucketEpoch: windowBucket,
        bucketSalt: params.bucketSalt,
      }),
    },
  };
}

export function validatePublicContactSupportIntake(params: {
  payload: unknown;
  csrfToken: string | null | undefined;
  clientIp: string;
  nowMs: number;
  bucketSalt?: string;
}): PublicIntakeValidationResult<PublicContactSupportIntakeInput> {
  if (typeof params.csrfToken !== 'string' || params.csrfToken.trim().length < 16) {
    return {
      ok: false,
      status: 403,
      code: 'CSRF_TOKEN_REQUIRED',
      message: 'Valid X-CSRF-Token header is required for public.contact.support intake.',
    };
  }

  const parsed = publicContactSupportIntakeSchema.safeParse(params.payload);
  if (!parsed.success) {
    return {
      ok: false,
      status: 422,
      code: 'VALIDATION_FAILED',
      message: 'Support intake payload failed strict schema validation.',
      issues: parsed.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
    };
  }

  if (isHoneypotTriggered(parsed.data.website_url_trap)) {
    return {
      ok: false,
      status: 400,
      code: 'BOT_HONEYPOT_TRIGGERED',
      message: 'Automated spam trap rejected submission.',
    };
  }

  const windowBucket = Math.floor(params.nowMs / PUBLIC_SUPPORT_INTAKE_POLICY.rateLimitWindowMs);
  const meta = PAN_INDIA_CITY_META[parsed.data.city];

  return {
    ok: true,
    data: parsed.data,
    policy: PUBLIC_SUPPORT_INTAKE_POLICY,
    maskedLogProjection: {
      destination: 'public.contact.support',
      city: parsed.data.city,
      corridor: meta.corridor,
      contactEmailMasked: parsed.data.reporterEmail
        ? maskEmailAddress(parsed.data.reporterEmail)
        : null,
      requiresCsrf: true,
      rateLimitBucketKey: buildPublicIntakeRateLimitKey({
        destination: 'public.contact.support',
        clientIp: params.clientIp,
        contactEmail: parsed.data.reporterEmail ?? null,
        windowBucketEpoch: windowBucket,
        bucketSalt: params.bucketSalt,
      }),
    },
  };
}
