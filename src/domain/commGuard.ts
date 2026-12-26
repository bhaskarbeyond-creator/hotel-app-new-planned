/**
 * AtithiOps V14.18 — Strict In-App Communication & Contact-Leak DLP Guard
 *
 * Pure, deterministic, fail-closed DLP scrubber and masked-relay window policy:
 *   - Normalizes Unicode NFKC, strips zero-width/BOM/soft-hyphen chars, and maps
 *     Indic/Arabic-Indic digits (Devanagari, Bengali, Gurmukhi, Gujarati, Odia,
 *     Tamil, Telugu, Kannada, Malayalam, Arabic-Indic) to ASCII 0-9.
 *   - Redacts 10-digit Indian mobile numbers, UPI handles, emails, and off-app links.
 *   - Enforces T-2h..T+2h masked-relay window (no raw phone exposure).
 *   - Flags circumvention risk (>= 3 attempts -> HOLD_REVIEW) without ever touching earned wages.
 */

export type LeakCode =
  | 'PHONE_NUMBER_LEAK'
  | 'UPI_HANDLE_LEAK'
  | 'EMAIL_LEAK'
  | 'OFF_APP_LINK_LEAK';

export interface MessageScanResult {
  sanitizedText: string;
  leakBlocked: boolean;
  leakCodes: LeakCode[];
}

const ZERO_WIDTH_CLASS = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g;
const UNICODE_DASH_CLASS = /[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g;

/** Maps all common Indic + Arabic-Indic digit characters to ASCII 0-9. */
function mapIndicDigit(ch: string): string {
  const code = ch.charCodeAt(0);
  if (code >= 0x0660 && code <= 0x0669) return String(code - 0x0660); // Arabic-Indic
  if (code >= 0x06f0 && code <= 0x06f9) return String(code - 0x06f0); // Extended Arabic-Indic
  if (code >= 0x0966 && code <= 0x096f) return String(code - 0x0966); // Devanagari
  if (code >= 0x09e6 && code <= 0x09ef) return String(code - 0x09e6); // Bengali
  if (code >= 0x0a66 && code <= 0x0a6f) return String(code - 0x0a66); // Gurmukhi
  if (code >= 0x0ae6 && code <= 0x0aef) return String(code - 0x0ae6); // Gujarati
  if (code >= 0x0b66 && code <= 0x0b6f) return String(code - 0x0b66); // Odia
  if (code >= 0x0be6 && code <= 0x0bef) return String(code - 0x0be6); // Tamil
  if (code >= 0x0c66 && code <= 0x0c6f) return String(code - 0x0c66); // Telugu
  if (code >= 0x0ce6 && code <= 0x0cef) return String(code - 0x0ce6); // Kannada
  if (code >= 0x0d66 && code <= 0x0d6f) return String(code - 0x0d66); // Malayalam
  return ch;
}

const ALL_DIGITS_CLASS = '[0-9\\u0660-\\u0669\\u06F0-\\u06F9\\u0966-\\u096F\\u09E6-\\u09EF\\u0A66-\\u0A6F\\u0AE6-\\u0AEF\\u0B66-\\u0B6F\\u0BE6-\\u0BEF\\u0C66-\\u0C6F\\u0CE6-\\u0CEF\\u0D66-\\u0D6F]';
const DIGIT_SEP = '(?:[\\s.\\-·•_\\u00A0\\u200B-\\u200F\\u2060\\uFEFF]*?)';

// Normalize helper for canonical detection checks (reuses fraudGuard.ts normalization approach)
export function normalizeTextForLeakScan(input: string): string {
  return input
    .normalize('NFKC')
    .replace(ZERO_WIDTH_CLASS, '')
    .replace(UNICODE_DASH_CLASS, '-')
    .replace(/[\u0660-\u0669\u06F0-\u06F9\u0966-\u096F\u09E6-\u09EF\u0A66-\u0A6F\u0AE6-\u0AEF\u0B66-\u0B6F\u0BE6-\u0BEF\u0C66-\u0C6F\u0CE6-\u0CEF\u0D66-\u0D6F]/g, mapIndicDigit);
}

// 1. Off-app links & chat platform redirect keywords
const OFF_APP_LINK_REGEX =
  /(?:https?:\/\/)?(?:www\.)?(?:wa\.me|whatsapp\.com|t\.me|telegram\.me|signal\.me)(?:\/[^\s]*)?|\b(?:whatsapp|telegram)\b/gi;

// 2. Known Indian UPI handle providers (must be checked BEFORE generic email regex)
const UPI_HANDLE_REGEX =
  /[a-zA-Z0-9._-]{2,64}@(?:upi|ybl|okaxis|okhdfcbank|oksbi|okicici|paytm|ibl|axl)\b/gi;

// 3. Standard email addresses
const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/gi;

// 4. 10-digit Indian mobile numbers (optional +91/91/0 prefix, ASCII or Indic digits, spaced/dotted/dashed)
const INDIAN_MOBILE_REGEX = new RegExp(
  `(?:(?:\\+|00)?${DIGIT_SEP}(?:9|९|৯|૯|୯|௯|౯|೯|൯|٩|۹)${DIGIT_SEP}(?:1|१|১|૧|୧|௧|౧|೧|൧|١|۱)${DIGIT_SEP}|(?:0|०|০|૦|୦|௦|౦|೦|൦|٠|۰)${DIGIT_SEP})?(?:[6-9\\u0666-\\u0669\\u06F6-\\u06F9\\u096C-\\u096F\\u09EC-\\u09EF\\u0A6C-\\u0A6F\\u0AEC-\\u0AEF\\u0B6C-\\u0B6F\\u0BEC-\\u0BEF\\u0C6C-\\u0C6F\\u0CEC-\\u0CEF\\u0D6C-\\u0D6F])(?:${DIGIT_SEP}${ALL_DIGITS_CLASS}){9}`,
  'g'
);

/** Scans and redacts contact details or off-app redirects from in-app shift messages. */
export function scanAndRedactMessage(rawText: string): MessageScanResult {
  if (typeof rawText !== 'string') {
    throw new RangeError('rawText must be a string');
  }

  const leakCodes = new Set<LeakCode>();
  // Pre-clean NFKC + zero-width/BOM + Unicode dashes so split/obfuscated handles & phones cannot evade regex
  let sanitized = rawText
    .normalize('NFKC')
    .replace(ZERO_WIDTH_CLASS, '')
    .replace(UNICODE_DASH_CLASS, '-');

  sanitized = sanitized.replace(OFF_APP_LINK_REGEX, () => {
    leakCodes.add('OFF_APP_LINK_LEAK');
    return '[REDACTED_LINK]';
  });

  sanitized = sanitized.replace(UPI_HANDLE_REGEX, () => {
    leakCodes.add('UPI_HANDLE_LEAK');
    return '[REDACTED_UPI]';
  });

  sanitized = sanitized.replace(EMAIL_REGEX, () => {
    leakCodes.add('EMAIL_LEAK');
    return '[REDACTED_EMAIL]';
  });

  sanitized = sanitized.replace(INDIAN_MOBILE_REGEX, (match) => {
    const digitsOnly = normalizeTextForLeakScan(match).replace(/[^0-9]/g, '');
    const core10 =
      digitsOnly.length === 12 && digitsOnly.startsWith('91')
        ? digitsOnly.slice(2)
        : digitsOnly.length === 11 && digitsOnly.startsWith('0')
          ? digitsOnly.slice(1)
          : digitsOnly;
    if (core10.length === 10 && /^[6-9][0-9]{9}$/.test(core10)) {
      leakCodes.add('PHONE_NUMBER_LEAK');
      return '[REDACTED_PHONE]';
    }
    return match;
  });

  return {
    sanitizedText: sanitized,
    leakBlocked: leakCodes.size > 0,
    leakCodes: Array.from(leakCodes),
  };
}

export type ContactChannelPolicy = 'MASKED_RELAY_ALLOWED' | 'STRICT_IN_APP_ONLY';

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

/**
 * Enforces T-2h before shift start through T+2h after shift end masked-relay window.
 * Never exposes raw phone numbers outside or inside the window.
 */
export function evaluateContactChannelPolicy(params: {
  nowMs: number;
  shiftStartMs: number;
  shiftEndMs: number;
}): ContactChannelPolicy {
  const { nowMs, shiftStartMs, shiftEndMs } = params;
  if (
    !Number.isSafeInteger(nowMs) ||
    !Number.isSafeInteger(shiftStartMs) ||
    !Number.isSafeInteger(shiftEndMs) ||
    shiftEndMs < shiftStartMs
  ) {
    throw new RangeError('nowMs, shiftStartMs, and shiftEndMs must be valid safe integers with shiftEndMs >= shiftStartMs');
  }
  const windowOpenMs = shiftStartMs - TWO_HOURS_MS;
  const windowCloseMs = shiftEndMs + TWO_HOURS_MS;
  return nowMs >= windowOpenMs && nowMs <= windowCloseMs ? 'MASKED_RELAY_ALLOWED' : 'STRICT_IN_APP_ONLY';
}

export interface CircumventionRiskResult {
  decision: 'ALLOW_WARN' | 'HOLD_REVIEW';
  affectsWorkerWage: false;
  workerSoftwareFeePaise: 0;
}

/** Evaluates repeated contact-leak attempts without ever penalizing earned worker wages. */
export function evaluateCircumventionRisk(params: { leakAttemptCount: number }): CircumventionRiskResult {
  const count = params?.leakAttemptCount;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
    throw new RangeError('leakAttemptCount must be a non-negative safe integer');
  }
  return {
    decision: count >= 3 ? 'HOLD_REVIEW' : 'ALLOW_WARN',
    affectsWorkerWage: false,
    workerSoftwareFeePaise: 0,
  };
}
