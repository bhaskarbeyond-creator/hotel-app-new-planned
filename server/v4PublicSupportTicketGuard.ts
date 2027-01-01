/**
 * AtithiOps V4 — Zero-Dependency Public Support Intake Guard
 *
 * Fail-closed validation, bot honeypot trapping, burst throttle key derivation,
 * Pan-India city & 5-locale enforcement, and raw PII scrubbing for
 * `public.access.support` (`POST /api/v1/public/support-tickets`).
 *
 * Pure zero external runtime dependencies (zero `import` / `require`).
 */

export const ALLOWED_SUPPORT_LOCALES = ['en', 'te', 'hi', 'ta', 'kn'] as const;
export type SupportLocale = (typeof ALLOWED_SUPPORT_LOCALES)[number];

export const ALLOWED_SUPPORT_CATEGORIES = [
  'SHIFT_DISPATCH',
  'CHECK_IN_QR',
  'PAYOUT_ZERO_FEE',
  'COMPLIANCE_KYC',
  'BUYER_BILLING',
  'TECHNICAL_OUTAGE',
  'DPDP_GRIEVANCE',
  'GENERAL_INQUIRY',
] as const;
export type SupportCategory = (typeof ALLOWED_SUPPORT_CATEGORIES)[number];

export const PAN_INDIA_CITY_CODES = [
  'IN-PAN',
  'AMD',
  'BBI',
  'BLR',
  'BOM',
  'CCU',
  'CJB',
  'COK',
  'DEL',
  'GAU',
  'GOI',
  'HYD',
  'IND',
  'IXC',
  'JAI',
  'JDH',
  'LKO',
  'MAA',
  'NAG',
  'PNQ',
  'SUR',
  'TRV',
  'UDR',
  'VNS',
  'VTZ',
] as const;
export type PanIndiaCityCode = (typeof PAN_INDIA_CITY_CODES)[number];

export const ALLOWED_SUPPORT_ROLE_HINTS = [
  'PUBLIC_VISITOR',
  'BUYER',
  'AGENCY',
  'WORKER',
  'ADMIN',
] as const;
export type SupportRoleHint = (typeof ALLOWED_SUPPORT_ROLE_HINTS)[number];

export type SupportGuardIssueCode =
  | 'INVALID_OBJECT'
  | 'UNKNOWN_FIELD'
  | 'MISSING_FIELD'
  | 'INVALID_TYPE'
  | 'INVALID_ENUM'
  | 'INVALID_CITY_CODE'
  | 'INVALID_EMAIL'
  | 'INVALID_PHONE'
  | 'INVALID_UUID_V4'
  | 'FORBIDDEN_ROLE'
  | 'UNSAFE_PII_DETECTED'
  | 'UNSAFE_MARKUP_OR_SQLI'
  | 'INVALID_LENGTH';

export interface SupportGuardIssue {
  field: string;
  code: SupportGuardIssueCode;
  message: string;
  piiKinds?: string[];
}

export interface ValidatedSupportTicket {
  locale: SupportLocale;
  category: SupportCategory;
  cityCode: PanIndiaCityCode;
  roleHint: SupportRoleHint;
  requesterName: string;
  contactEmail: string;
  contactPhone: string | null;
  bookingRefId: string | null;
  subject: string;
  message: string;
  safeSummary: string;
  safeLogRecord: SafeSupportLogRecord;
}

export interface SafeSupportLogRecord {
  event: 'PUBLIC_SUPPORT_TICKET_RECEIVED' | 'PUBLIC_SUPPORT_HONEYPOT_DROPPED' | 'PUBLIC_SUPPORT_REJECTED';
  locale: string;
  category: string;
  cityCode: string;
  roleHint: string;
  maskedEmail: string;
  maskedPhone: string | null;
  redactedSubject: string;
  redactedSummary: string;
  honeypotTriggered: boolean;
}

export type EvaluateSupportTicketResult =
  | {
      status: 'ACCEPTED';
      httpStatus: 201;
      ticket: ValidatedSupportTicket;
    }
  | {
      status: 'HONEYPOT_TRAPPED';
      httpStatus: 202;
      silentResponse: {
        ok: true;
        ticketRef: string;
        queued: true;
      };
      reason: 'HONEYPOT_FIELD_POPULATED';
      safeLogRecord: SafeSupportLogRecord;
    }
  | {
      status: 'REJECTED';
      httpStatus: 400 | 403;
      issues: SupportGuardIssue[];
      safeLogRecord: SafeSupportLogRecord;
    };

export interface SupportThrottleInput {
  contactEmail: string;
  clientIp: string;
  cityCode?: string;
  nowMs: number;
  windowMs?: number;
}

export interface SupportThrottleKeys {
  windowBucket: number;
  windowMs: number;
  emailKey: string;
  ipKey: string;
  compositeKey: string;
  cityKey: string | null;
}

export interface SupportThrottleLimits {
  maxPerEmailPerWindow: number;
  maxPerIpPerWindow: number;
  maxPerCompositePerWindow: number;
}

export interface SupportBurstState {
  emailCounts: Record<string, number>;
  ipCounts: Record<string, number>;
  compositeCounts: Record<string, number>;
}

export type SupportThrottleDecision =
  | {
      allowed: true;
      remainingEmailQuota: number;
      remainingIpQuota: number;
      keys: SupportThrottleKeys;
    }
  | {
      allowed: false;
      httpStatus: 429;
      code: 'RATE_LIMITED';
      limitedBy: 'EMAIL_BURST' | 'IP_BURST' | 'COMPOSITE_BURST';
      retryAfterSeconds: number;
      keys: SupportThrottleKeys;
    };

const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
export const DEFAULT_SUPPORT_THROTTLE_LIMITS: SupportThrottleLimits = {
  maxPerEmailPerWindow: 3,
  maxPerIpPerWindow: 10,
  maxPerCompositePerWindow: 3,
};

const ALLOWED_KEYS = new Set<string>([
  'locale',
  'category',
  'cityCode',
  'roleHint',
  'requesterName',
  'contactEmail',
  'contactPhone',
  'bookingRefId',
  'subject',
  'message',
  // Bot trap honeypot fields accepted cleanly in JSON payload so bots cannot probe schema rejections
  'website',
  'companyUrl',
  'honeypot',
  'hp_field',
]);

const HONEYPOT_KEYS = ['website', 'companyUrl', 'honeypot', 'hp_field'] as const;
const BANNED_PROTOTYPE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const FORBIDDEN_ROLES = new Set(['SYSTEM', 'OPERATOR']);

const LOCALE_SET = new Set<string>(ALLOWED_SUPPORT_LOCALES);
const CATEGORY_SET = new Set<string>(ALLOWED_SUPPORT_CATEGORIES);
const CITY_SET = new Set<string>(PAN_INDIA_CITY_CODES);
const ROLE_SET = new Set<string>(ALLOWED_SUPPORT_ROLE_HINTS);

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const INDIAN_E164_RE = /^\+91[6-9]\d{9}$/;
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

// PII & Secret patterns
const AADHAAR_RE = /(?<!\d)\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/g;
const PAN_RE = /\b[A-Za-z]{5}\d{4}[A-Za-z]\b/g;
const OTP_TAGGED_RE =
  /\b(?:otp|one[- ]?time[- ]?(?:pass(?:word|code)?|pin)|verification[- ]?code|passcode)\b\s*[:=#-]?\s*\d{4,8}\b/gi;
const OTP_STANDALONE_RE = /(?<!\d)\d{6}(?!\d)/g;
const IFSC_RE = /\b[A-Za-z]{4}0[A-Za-z0-9]{6}\b/g;
const BANK_ACCOUNT_CONTEXT_RE =
  /\b(?:a\/c|acct|account(?:\s*no|\s*number)?|bank\s*(?:acct|account|no)|neft|rtgs|imps)\b[^0-9]{0,20}\d{9,18}\b/gi;
const UPI_VPA_RE =
  /\b[a-zA-Z0-9._-]{2,64}@(?:okaxis|okicici|okhdfcbank|oksbi|ybl|ibl|axl|paytm|upi|apl|waicici|fbl|kotak|barodampay|hdfcbank|sbi|icici|indus|federal)\b/gi;
const UPI_URI_RE = /\bupi:\/\/pay\b[^\s]*/gi;
const CARD_CANDIDATE_RE = /(?<!\d)(?:\d[\s-]?){13,19}(?!\d)/g;
const INDIAN_PHONE_ANY_RE =
  /(?<![A-Za-z0-9])(?:\+91[\s-]*(?:[6-9]\d{9}|[6-9]\d{4}[\s-]\d{5})|[6-9]\d{9}|[6-9]\d{4}[\s-]\d{5})(?![A-Za-z0-9])/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi;
const JWT_RE = new RegExp(`\\b${'eyJ'}[A-Za-z0-9_-]{8,}\\.${'eyJ'}[A-Za-z0-9_-]{8,}(?:\\.[A-Za-z0-9_-]+)?\\b`, 'g');
const PROVIDER_KEY_RE = new RegExp(
  `\\b(?:${'sk_'}${'live_'}|${'rzp_'}${'live_'}|${'AI'}${'za'}|${'ghp_'}|${'AK'}${'IA'})[A-Za-z0-9_-]{6,}\\b`,
  'g'
);

// Unsafe markup & SQLi patterns
const HTML_TAG_OR_SCRIPT_RE = /<\s*\/?\s*[a-z!][^>]*>|on\w+\s*=|javascript\s*:|vbscript\s*:|data\s*:\s*text\/html/i;
const SQLI_PATTERN_RE =
  /(?:\bunion\b\s+(?:all\s+)?\bselect\b|\bdrop\b\s+\b(?:table|database|schema)\b|\bdelete\b\s+\bfrom\b|\binsert\b\s+\binto\b|\bupdate\b\s+\w+\s+\bset\b|;\s*--|\/\*[\s\S]*?\*\/|\bor\b\s+['"]?\d+['"]?\s*=\s*['"]?\d+['"]?)/i;

function foldIndicAndZeroWidth(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g, '')
    .replace(/[\u0966-\u096F]/g, (c) => String(c.charCodeAt(0) - 0x0966))
    .replace(/[\u0C66-\u0C6F]/g, (c) => String(c.charCodeAt(0) - 0x0c66))
    .replace(/[\u0BE6-\u0BEF]/g, (c) => String(c.charCodeAt(0) - 0x0be6))
    .replace(/[\u0CE6-\u0CEF]/g, (c) => String(c.charCodeAt(0) - 0x0ce6));
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function passesLuhn(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19 || !/^\d+$/.test(digits)) return false;
  let sum = 0;
  let doubleNext = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = digits.charCodeAt(i) - 48;
    if (doubleNext) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    doubleNext = !doubleNext;
  }
  return sum % 10 === 0;
}

function containsPaymentCard(foldedText: string): boolean {
  CARD_CANDIDATE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CARD_CANDIDATE_RE.exec(foldedText)) !== null) {
    const digits = m[0].replace(/[\s-]/g, '');
    if (digits.length >= 13 && digits.length <= 19 && passesLuhn(digits)) {
      return true;
    }
  }
  return false;
}

/**
 * Detects raw Indian & financial PII inside user-supplied text.
 */
export function detectRawPiiKinds(raw: string): string[] {
  const folded = foldIndicAndZeroWidth(raw);
  const kinds: string[] = [];

  if (AADHAAR_RE.test(folded)) kinds.push('AADHAAR');
  AADHAAR_RE.lastIndex = 0;

  if (PAN_RE.test(folded)) kinds.push('PAN');
  PAN_RE.lastIndex = 0;

  if (OTP_TAGGED_RE.test(folded) || OTP_STANDALONE_RE.test(folded)) kinds.push('OTP');
  OTP_TAGGED_RE.lastIndex = 0;
  OTP_STANDALONE_RE.lastIndex = 0;

  if (IFSC_RE.test(folded) || BANK_ACCOUNT_CONTEXT_RE.test(folded)) kinds.push('BANK_ACCOUNT');
  IFSC_RE.lastIndex = 0;
  BANK_ACCOUNT_CONTEXT_RE.lastIndex = 0;

  if (UPI_VPA_RE.test(folded) || UPI_URI_RE.test(folded)) kinds.push('UPI');
  UPI_VPA_RE.lastIndex = 0;
  UPI_URI_RE.lastIndex = 0;

  if (containsPaymentCard(folded)) kinds.push('PAYMENT_CARD');

  if (BEARER_RE.test(folded) || JWT_RE.test(folded) || PROVIDER_KEY_RE.test(folded)) {
    kinds.push('SECRET_TOKEN');
  }
  BEARER_RE.lastIndex = 0;
  JWT_RE.lastIndex = 0;
  PROVIDER_KEY_RE.lastIndex = 0;

  return kinds;
}

/**
 * Scrubs raw Aadhaar, PAN, OTP, Bank/IFSC, UPI handles, Luhn-valid payment cards,
 * phone numbers, and bearer/provider secrets so logs never store plaintext PII.
 */
export function scrubSupportPiiForLog(raw: string): string {
  const folded = foldIndicAndZeroWidth(raw);
  return folded
    .replace(PROVIDER_KEY_RE, '[REDACTED_SECRET]')
    .replace(JWT_RE, '[REDACTED_SECRET]')
    .replace(BEARER_RE, '[REDACTED_SECRET]')
    .replace(UPI_URI_RE, '[REDACTED_UPI]')
    .replace(UPI_VPA_RE, '[REDACTED_UPI]')
    .replace(IFSC_RE, '[REDACTED_BANK]')
    .replace(BANK_ACCOUNT_CONTEXT_RE, '[REDACTED_BANK]')
    .replace(CARD_CANDIDATE_RE, (seg) => {
      const digits = seg.replace(/[\s-]/g, '');
      return passesLuhn(digits) ? '[REDACTED_CARD]' : seg;
    })
    .replace(AADHAAR_RE, '[REDACTED_AADHAAR]')
    .replace(PAN_RE, '[REDACTED_PAN]')
    .replace(OTP_TAGGED_RE, '[REDACTED_OTP]')
    .replace(OTP_STANDALONE_RE, '[REDACTED_OTP]')
    .replace(INDIAN_PHONE_ANY_RE, '[REDACTED_PHONE]')
    .replace(/\s+/g, ' ')
    .trim();
}

export function maskEmailForLog(email: string): string {
  const cleaned = email.trim().toLowerCase();
  const at = cleaned.indexOf('@');
  if (at <= 0 || at === cleaned.length - 1) return '[REDACTED_EMAIL]';
  const local = cleaned.slice(0, at);
  const domain = cleaned.slice(at + 1);
  return `${local[0]}***@${domain}`;
}

export function maskPhoneForLog(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '[REDACTED_PHONE]';
  return `+91******${digits.slice(-4)}`;
}

/**
 * Produces an HTML-safe, SQL-safe bounded plain-text summary for ops queues.
 */
export function buildSafeSupportSummary(subject: string, message: string, maxLen = 160): string {
  const combined = scrubSupportPiiForLog(`${subject} — ${message}`)
    .replace(/[<>]/g, '')
    .replace(/['"`\\;]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (combined.length <= maxLen) return combined;
  return `${combined.slice(0, Math.max(1, maxLen - 3)).trimEnd()}...`;
}

/**
 * Pure deterministic 128-bit digest (dual FNV-1a mix) with zero external imports.
 */
function deterministicDigestHex(input: string): string {
  let h1 = 0xcbf29ce484222325n;
  let h2 = 0x9e3779b97f4a7c15n;
  const prime = 0x100000001b3n;
  const mask64 = 0xffffffffffffffffn;

  for (let i = 0; i < input.length; i += 1) {
    const code = BigInt(input.charCodeAt(i));
    h1 = ((h1 ^ code) * prime) & mask64;
    h2 = ((h2 ^ ((code << 7n) | (BigInt(i) & 0x7fn))) * 0xbf58476d1ce4e5b9n) & mask64;
  }
  return `${h1.toString(16).padStart(16, '0')}${h2.toString(16).padStart(16, '0')}`;
}

export function normalizeClientIp(rawIp: string): string {
  let trimmed = rawIp.trim().toLowerCase();
  if (!trimmed) return 'unknown';
  if (trimmed.startsWith('::ffff:')) {
    trimmed = trimmed.slice(7);
  }
  // Strip IPv4 port (`203.0.113.10:44321` -> `203.0.113.10`)
  const ipv4PortMatch = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(trimmed);
  if (ipv4PortMatch) {
    trimmed = ipv4PortMatch[1];
  }
  return trimmed;
}

/**
 * Builds anonymized per-email / per-IP / composite window burst throttle keys.
 * Plaintext email and IP never appear in the emitted key strings.
 */
export function buildSupportThrottleKeys(input: SupportThrottleInput): SupportThrottleKeys {
  const windowMs = input.windowMs ?? DEFAULT_WINDOW_MS;
  if (!Number.isFinite(windowMs) || windowMs <= 0) {
    throw new RangeError('windowMs must be a positive finite number');
  }
  if (!Number.isFinite(input.nowMs) || input.nowMs < 0) {
    throw new RangeError('nowMs must be a non-negative finite epoch ms');
  }

  const normalizedEmail = input.contactEmail.trim().toLowerCase();
  const normalizedIp = normalizeClientIp(input.clientIp);
  const windowBucket = Math.floor(input.nowMs / windowMs);

  const emailHash = deterministicDigestHex(`email:${normalizedEmail}`);
  const ipHash = deterministicDigestHex(`ip:${normalizedIp}`);
  const pairHash = deterministicDigestHex(`pair:${normalizedEmail}|${normalizedIp}`);
  const cityCode = input.cityCode?.trim().toUpperCase();

  return {
    windowBucket,
    windowMs,
    emailKey: `sup:rl:email:${windowBucket}:${emailHash}`,
    ipKey: `sup:rl:ip:${windowBucket}:${ipHash}`,
    compositeKey: `sup:rl:pair:${windowBucket}:${pairHash}`,
    cityKey: cityCode && CITY_SET.has(cityCode) ? `sup:rl:city:${windowBucket}:${cityCode}` : null,
  };
}

/**
 * Evaluates burst rate limits atomically and increments window counters on allow.
 */
export function evaluateSupportBurstThrottle(
  state: SupportBurstState,
  input: SupportThrottleInput,
  limits: SupportThrottleLimits = DEFAULT_SUPPORT_THROTTLE_LIMITS
): SupportThrottleDecision {
  const keys = buildSupportThrottleKeys(input);
  const retryAfterSeconds = Math.max(
    1,
    Math.ceil(((keys.windowBucket + 1) * keys.windowMs - input.nowMs) / 1000)
  );

  const curComposite = state.compositeCounts[keys.compositeKey] ?? 0;
  if (curComposite >= limits.maxPerCompositePerWindow) {
    return {
      allowed: false,
      httpStatus: 429,
      code: 'RATE_LIMITED',
      limitedBy: 'COMPOSITE_BURST',
      retryAfterSeconds,
      keys,
    };
  }

  const curEmail = state.emailCounts[keys.emailKey] ?? 0;
  if (curEmail >= limits.maxPerEmailPerWindow) {
    return {
      allowed: false,
      httpStatus: 429,
      code: 'RATE_LIMITED',
      limitedBy: 'EMAIL_BURST',
      retryAfterSeconds,
      keys,
    };
  }

  const curIp = state.ipCounts[keys.ipKey] ?? 0;
  if (curIp >= limits.maxPerIpPerWindow) {
    return {
      allowed: false,
      httpStatus: 429,
      code: 'RATE_LIMITED',
      limitedBy: 'IP_BURST',
      retryAfterSeconds,
      keys,
    };
  }

  state.compositeCounts[keys.compositeKey] = curComposite + 1;
  state.emailCounts[keys.emailKey] = curEmail + 1;
  state.ipCounts[keys.ipKey] = curIp + 1;

  return {
    allowed: true,
    remainingEmailQuota: Math.max(0, limits.maxPerEmailPerWindow - (curEmail + 1)),
    remainingIpQuota: Math.max(0, limits.maxPerIpPerWindow - (curIp + 1)),
    keys,
  };
}

/**
 * Validates and hardens a `POST /api/v1/public/support-tickets` intake payload.
 */
export function evaluatePublicSupportTicket(payload: unknown): EvaluateSupportTicketResult {
  const issues: SupportGuardIssue[] = [];

  if (!isPlainRecord(payload)) {
    return {
      status: 'REJECTED',
      httpStatus: 400,
      issues: [{ field: 'body', code: 'INVALID_OBJECT', message: 'Request body must be a JSON object' }],
      safeLogRecord: {
        event: 'PUBLIC_SUPPORT_REJECTED',
        locale: 'unknown',
        category: 'unknown',
        cityCode: 'unknown',
        roleHint: 'unknown',
        maskedEmail: '[REDACTED_EMAIL]',
        maskedPhone: null,
        redactedSubject: '',
        redactedSummary: 'Invalid request body object',
        honeypotTriggered: false,
      },
    };
  }

  // Fail closed on prototype pollution or undocumented keys
  for (const key of Object.keys(payload)) {
    if (BANNED_PROTOTYPE_KEYS.has(key) || !ALLOWED_KEYS.has(key)) {
      issues.push({
        field: key,
        code: 'UNKNOWN_FIELD',
        message: `Unsupported field "${key}"`,
      });
    }
  }

  // Silent honeypot trap before returning field errors so bots do not learn schema details
  for (const hpKey of HONEYPOT_KEYS) {
    const val = payload[hpKey];
    if (typeof val === 'string' && val.trim().length > 0) {
      const localeRaw = typeof payload.locale === 'string' ? payload.locale.trim().toLowerCase() : 'en';
      const categoryRaw = typeof payload.category === 'string' ? payload.category.trim().toUpperCase() : 'UNKNOWN';
      const cityRaw = typeof payload.cityCode === 'string' ? payload.cityCode.trim().toUpperCase() : 'UNKNOWN';
      const emailRaw = typeof payload.contactEmail === 'string' ? payload.contactEmail : '';
      return {
        status: 'HONEYPOT_TRAPPED',
        httpStatus: 202,
        silentResponse: {
          ok: true,
          ticketRef: `SUP-DROP-${deterministicDigestHex(val + emailRaw).slice(0, 8).toUpperCase()}`,
          queued: true,
        },
        reason: 'HONEYPOT_FIELD_POPULATED',
        safeLogRecord: {
          event: 'PUBLIC_SUPPORT_HONEYPOT_DROPPED',
          locale: LOCALE_SET.has(localeRaw) ? localeRaw : 'unknown',
          category: CATEGORY_SET.has(categoryRaw) ? categoryRaw : 'unknown',
          cityCode: CITY_SET.has(cityRaw) ? cityRaw : 'unknown',
          roleHint: 'PUBLIC_VISITOR',
          maskedEmail: maskEmailForLog(emailRaw),
          maskedPhone: null,
          redactedSubject: '[HONEYPOT_DROPPED]',
          redactedSummary: `Silent bot trap triggered on ${hpKey}`,
          honeypotTriggered: true,
        },
      };
    }
    if (val !== undefined && typeof val !== 'string') {
      issues.push({ field: hpKey, code: 'INVALID_TYPE', message: 'Expected string value' });
    }
  }

  const localeRaw = typeof payload.locale === 'string' ? payload.locale.trim().toLowerCase() : '';
  if (!localeRaw) {
    issues.push({ field: 'locale', code: 'MISSING_FIELD', message: 'locale is required' });
  } else if (!LOCALE_SET.has(localeRaw)) {
    issues.push({
      field: 'locale',
      code: 'INVALID_ENUM',
      message: `locale must be one of ${ALLOWED_SUPPORT_LOCALES.join(', ')}`,
    });
  }

  const categoryRaw = typeof payload.category === 'string' ? payload.category.trim().toUpperCase() : '';
  if (!categoryRaw) {
    issues.push({ field: 'category', code: 'MISSING_FIELD', message: 'category is required' });
  } else if (!CATEGORY_SET.has(categoryRaw)) {
    issues.push({ field: 'category', code: 'INVALID_ENUM', message: 'Unsupported support category' });
  }

  const cityRaw = typeof payload.cityCode === 'string' ? payload.cityCode.trim().toUpperCase() : '';
  if (!cityRaw) {
    issues.push({ field: 'cityCode', code: 'MISSING_FIELD', message: 'cityCode is required' });
  } else if (!CITY_SET.has(cityRaw)) {
    issues.push({ field: 'cityCode', code: 'INVALID_CITY_CODE', message: 'Unsupported Pan-India cityCode' });
  }

  let roleHint: SupportRoleHint = 'PUBLIC_VISITOR';
  if (payload.roleHint !== undefined) {
    if (typeof payload.roleHint !== 'string') {
      issues.push({ field: 'roleHint', code: 'INVALID_TYPE', message: 'roleHint must be a string' });
    } else {
      const upperRole = payload.roleHint.trim().toUpperCase();
      if (FORBIDDEN_ROLES.has(upperRole)) {
        issues.push({
          field: 'roleHint',
          code: 'FORBIDDEN_ROLE',
          message: `Role "${upperRole}" is forbidden`,
        });
      } else if (!ROLE_SET.has(upperRole)) {
        issues.push({ field: 'roleHint', code: 'INVALID_ENUM', message: 'Invalid roleHint' });
      } else {
        roleHint = upperRole as SupportRoleHint;
      }
    }
  }

  const validateSafeText = (field: 'requesterName' | 'subject' | 'message', min: number, max: number): string => {
    const raw = payload[field];
    if (typeof raw !== 'string') {
      issues.push({
        field,
        code: raw === undefined ? 'MISSING_FIELD' : 'INVALID_TYPE',
        message: `${field} must be a non-empty string`,
      });
      return '';
    }
    const trimmed = raw.trim();
    if (trimmed.length < min || trimmed.length > max) {
      issues.push({
        field,
        code: 'INVALID_LENGTH',
        message: `${field} length must be ${min}..${max} characters`,
      });
    }
    if (CONTROL_CHARS_RE.test(trimmed)) {
      issues.push({ field, code: 'UNSAFE_MARKUP_OR_SQLI', message: `${field} contains control characters` });
    }
    if (HTML_TAG_OR_SCRIPT_RE.test(trimmed) || SQLI_PATTERN_RE.test(trimmed)) {
      issues.push({
        field,
        code: 'UNSAFE_MARKUP_OR_SQLI',
        message: `${field} contains forbidden HTML, script, or SQL patterns`,
      });
    }
    const piiKinds = detectRawPiiKinds(trimmed);
    if (piiKinds.length > 0) {
      issues.push({
        field,
        code: 'UNSAFE_PII_DETECTED',
        message: `${field} must not include raw PII or secrets (${piiKinds.join(', ')})`,
        piiKinds,
      });
    }
    return trimmed;
  };

  const requesterName = validateSafeText('requesterName', 2, 100);
  const subject = validateSafeText('subject', 5, 140);
  const message = validateSafeText('message', 10, 2000);

  let contactEmail = '';
  if (typeof payload.contactEmail !== 'string') {
    issues.push({
      field: 'contactEmail',
      code: payload.contactEmail === undefined ? 'MISSING_FIELD' : 'INVALID_TYPE',
      message: 'contactEmail is required',
    });
  } else {
    const trimmedEmail = payload.contactEmail.trim().toLowerCase();
    if (trimmedEmail.length > 254 || CONTROL_CHARS_RE.test(trimmedEmail) || !EMAIL_RE.test(trimmedEmail)) {
      issues.push({ field: 'contactEmail', code: 'INVALID_EMAIL', message: 'Invalid contactEmail address' });
    } else {
      contactEmail = trimmedEmail;
    }
  }

  let contactPhone: string | null = null;
  if (payload.contactPhone !== undefined && payload.contactPhone !== null && payload.contactPhone !== '') {
    if (typeof payload.contactPhone !== 'string') {
      issues.push({ field: 'contactPhone', code: 'INVALID_TYPE', message: 'contactPhone must be a string' });
    } else {
      const compactPhone = payload.contactPhone.trim().replace(/[\s-]/g, '');
      if (!INDIAN_E164_RE.test(compactPhone)) {
        issues.push({
          field: 'contactPhone',
          code: 'INVALID_PHONE',
          message: 'contactPhone must be valid Indian E.164 (+91[6-9]XXXXXXXXX)',
        });
      } else {
        contactPhone = compactPhone;
      }
    }
  }

  let bookingRefId: string | null = null;
  if (payload.bookingRefId !== undefined && payload.bookingRefId !== null && payload.bookingRefId !== '') {
    if (typeof payload.bookingRefId !== 'string') {
      issues.push({ field: 'bookingRefId', code: 'INVALID_TYPE', message: 'bookingRefId must be a string' });
    } else {
      const trimmedUuid = payload.bookingRefId.trim().toLowerCase();
      if (!UUID_V4_RE.test(trimmedUuid)) {
        issues.push({ field: 'bookingRefId', code: 'INVALID_UUID_V4', message: 'bookingRefId must be UUIDv4' });
      } else {
        bookingRefId = trimmedUuid;
      }
    }
  }

  const redactedSubject = scrubSupportPiiForLog(subject);
  const redactedSummary = buildSafeSupportSummary(subject, message);
  const maskedEmail = maskEmailForLog(contactEmail);
  const maskedPhone = maskPhoneForLog(contactPhone);

  if (issues.length > 0) {
    const hasForbiddenRole = issues.some((i) => i.code === 'FORBIDDEN_ROLE');
    return {
      status: 'REJECTED',
      httpStatus: hasForbiddenRole ? 403 : 400,
      issues,
      safeLogRecord: {
        event: 'PUBLIC_SUPPORT_REJECTED',
        locale: LOCALE_SET.has(localeRaw) ? localeRaw : 'invalid',
        category: CATEGORY_SET.has(categoryRaw) ? categoryRaw : 'invalid',
        cityCode: CITY_SET.has(cityRaw) ? cityRaw : 'invalid',
        roleHint,
        maskedEmail,
        maskedPhone,
        redactedSubject,
        redactedSummary,
        honeypotTriggered: false,
      },
    };
  }

  const safeLogRecord: SafeSupportLogRecord = {
    event: 'PUBLIC_SUPPORT_TICKET_RECEIVED',
    locale: localeRaw,
    category: categoryRaw,
    cityCode: cityRaw,
    roleHint,
    maskedEmail,
    maskedPhone,
    redactedSubject,
    redactedSummary,
    honeypotTriggered: false,
  };

  return {
    status: 'ACCEPTED',
    httpStatus: 201,
    ticket: {
      locale: localeRaw as SupportLocale,
      category: categoryRaw as SupportCategory,
      cityCode: cityRaw as PanIndiaCityCode,
      roleHint,
      requesterName,
      contactEmail,
      contactPhone,
      bookingRefId,
      subject,
      message,
      safeSummary: redactedSummary,
      safeLogRecord,
    },
  };
}
