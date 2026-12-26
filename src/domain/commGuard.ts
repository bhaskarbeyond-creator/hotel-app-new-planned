/**
 * AtithiOps V14.19 — Strict In-App Communication & Contact-Leak DLP Guard
 *
 * Pure, deterministic, fail-closed DLP scrubber and masked-relay window policy:
 *   - Normalizes Unicode NFKC, strips zero-width/directional/BOM/soft-hyphen chars
 *     (U+200B–U+200F, U+202A–U+202E, U+2060–U+2069, U+FEFF, U+00AD), and maps
 *     Indic/Arabic-Indic digits to ASCII 0-9.
 *   - Rejects empty/whitespace/control-only messages and enforces a strict 2,000
 *     Unicode code-point ceiling matching PostgreSQL char_length.
 *   - Redacts 10-digit Indian mobile numbers (+91/0091/91/0, spaced/dotted/dashed/Indic),
 *     UPI handles (incl. Indic digits), internationalized emails, and off-app links.
 *   - Enforces T-2h..T+2h masked-relay window with non-negative epoch & positive duration.
 *   - Flags circumvention risk (>= 3 attempts -> HOLD_REVIEW) without ever touching earned wages.
 */

export type LeakCode =
  | 'PHONE_NUMBER_LEAK'
  | 'UPI_HANDLE_LEAK'
  | 'EMAIL_LEAK'
  | 'OFF_APP_LINK_LEAK';

export type MessageRejectReason = 'EMPTY_MESSAGE' | 'MESSAGE_TOO_LONG';

export const MAX_MESSAGE_CODE_POINTS = 2000;

export interface MessageScanResult {
  ok: boolean;
  reason?: MessageRejectReason;
  codePointLength: number;
  sanitizedText: string;
  leakBlocked: boolean;
  leakCodes: LeakCode[];
}

// Directional & invisible formatting controls (C-01 / C-08)
const INVISIBLE_CONTROL_CLASS = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u00AD]/g;
const UNICODE_DASH_CLASS = /[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g;
const INDIC_DIGIT_RANGE_SOURCE =
  '0-9\\u0660-\\u0669\\u06F0-\\u06F9\\u0966-\\u096F\\u09E6-\\u09EF\\u0A66-\\u0A6F\\u0AE6-\\u0AEF\\u0B66-\\u0B6F\\u0BE6-\\u0BEF\\u0C66-\\u0C6F\\u0CE6-\\u0CEF\\u0D66-\\u0D6F';
const ALL_DIGITS_CLASS = `[${INDIC_DIGIT_RANGE_SOURCE}]`;
const ZERO_DIGIT_CLASS = '[0\\u0660\\u06F0\\u0966\\u09E6\\u0A66\\u0AE6\\u0B66\\u0BE6\\u0C66\\u0CE6\\u0D66]';
const NINE_DIGIT_CLASS = '[9\\u0669\\u06F9\\u096F\\u09EF\\u0A6F\\u0AEF\\u0B6F\\u0BEF\\u0C6F\\u0CEF\\u0D6F]';
const ONE_DIGIT_CLASS = '[1\\u0661\\u06F1\\u0967\\u09E7\\u0A67\\u0AE7\\u0B67\\u0BE7\\u0C67\\u0CE7\\u0D67]';
const MOBILE_LEAD_DIGIT_CLASS =
  '[6-9\\u0666-\\u0669\\u06F6-\\u06F9\\u096C-\\u096F\\u09EC-\\u09EF\\u0A6C-\\u0A6F\\u0AEC-\\u0AEF\\u0B6C-\\u0B6F\\u0BEC-\\u0BEF\\u0C6C-\\u0C6F\\u0CEC-\\u0CEF\\u0D6C-\\u0D6F]';
const DIGIT_SEP = '(?:[\\s.\\-·•_\\u00A0\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2069\\uFEFF\\u00AD]*?)';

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

// Normalize helper for canonical detection checks (reuses fraudGuard.ts normalization approach)
export function normalizeTextForLeakScan(input: string): string {
  return input
    .normalize('NFKC')
    .replace(INVISIBLE_CONTROL_CLASS, '')
    .replace(UNICODE_DASH_CLASS, '-')
    .replace(
      /[\u0660-\u0669\u06F0-\u06F9\u0966-\u096F\u09E6-\u09EF\u0A66-\u0A6F\u0AE6-\u0AEF\u0B66-\u0B6F\u0BE6-\u0BEF\u0C66-\u0C6F\u0CE6-\u0CEF\u0D66-\u0D6F]/g,
      mapIndicDigit
    );
}

// 1. Off-app links & chat platform redirect keywords with strict left domain boundaries
// Prevents false positives inside unrelated words (e.g. "mywa.me" or "fast.menu").
const OFF_APP_LINK_REGEX =
  /(?:https?:\/\/(?:www\.)?|\b(?:www\.)?|\b)(?:wa\.me|whatsapp\.com|t\.me|telegram\.me|signal\.me)(?:[\/?#][^\s<>"')\]]*)?(?=$|[\s.,;:!?)>\]"'])|\b(?:whatsapp|telegram)\b/gi;

// 2. Known Indian UPI handle providers (must run BEFORE generic email regex).
// Accepts ASCII & Indic/Arabic-Indic digits in local-part.
const UPI_HANDLE_REGEX = new RegExp(
  `[a-zA-Z0-9${INDIC_DIGIT_RANGE_SOURCE}._-]{2,64}@(?:upi|ybl|okaxis|okhdfcbank|oksbi|okicici|paytm|ibl|axl)\\b`,
  'gi'
);

// 3. Standard + internationalized email addresses (Unicode letters, combining marks/matras & digits)
const EMAIL_REGEX =
  /[\p{L}\p{M}\p{N}._%+-]+@[\p{L}\p{M}\p{N}.-]+\.[\p{L}\p{M}]{2,}/giu;

// 4. 10-digit Indian mobile numbers (optional +91 / 0091 / 91 / 0 prefix, ASCII or Indic digits, spaced/dotted/dashed)
// Uses digit-boundary lookarounds so longer non-phone IDs (e.g. 16-digit bank refs) are not partially mangled.
const INDIAN_MOBILE_REGEX = new RegExp(
  `(?<!${ALL_DIGITS_CLASS})(?:(?:\\+|${ZERO_DIGIT_CLASS}${DIGIT_SEP}${ZERO_DIGIT_CLASS})${DIGIT_SEP}${NINE_DIGIT_CLASS}${DIGIT_SEP}${ONE_DIGIT_CLASS}${DIGIT_SEP}|${NINE_DIGIT_CLASS}${DIGIT_SEP}${ONE_DIGIT_CLASS}${DIGIT_SEP}|${ZERO_DIGIT_CLASS}${DIGIT_SEP})?${MOBILE_LEAD_DIGIT_CLASS}(?:${DIGIT_SEP}${ALL_DIGITS_CLASS}){9}(?!${ALL_DIGITS_CLASS})`,
  'g'
);

/** Counts Unicode code points (matches PostgreSQL char_length). */
function countUnicodeCodePoints(value: string): number {
  return Array.from(value).length;
}

/** Scans and redacts contact details or off-app redirects from in-app shift messages. */
export function scanAndRedactMessage(rawText: string): MessageScanResult {
  if (typeof rawText !== 'string') {
    throw new RangeError('rawText must be a string');
  }

  // Pre-clean NFKC + zero-width/directional/BOM/soft-hyphen + Unicode dashes
  const preCleaned = rawText
    .normalize('NFKC')
    .replace(INVISIBLE_CONTROL_CLASS, '')
    .replace(UNICODE_DASH_CLASS, '-');

  if (!preCleaned.trim()) {
    return {
      ok: false,
      reason: 'EMPTY_MESSAGE',
      codePointLength: 0,
      sanitizedText: '',
      leakBlocked: false,
      leakCodes: [],
    };
  }

  const codePointLength = countUnicodeCodePoints(preCleaned);
  if (codePointLength > MAX_MESSAGE_CODE_POINTS) {
    return {
      ok: false,
      reason: 'MESSAGE_TOO_LONG',
      codePointLength,
      sanitizedText: '',
      leakBlocked: false,
      leakCodes: [],
    };
  }

  const leakCodes = new Set<LeakCode>();
  let sanitized = preCleaned;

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
      digitsOnly.length === 14 && digitsOnly.startsWith('0091')
        ? digitsOnly.slice(4)
        : digitsOnly.length === 12 && digitsOnly.startsWith('91')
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
    ok: true,
    codePointLength,
    sanitizedText: sanitized,
    leakBlocked: leakCodes.size > 0,
    leakCodes: Array.from(leakCodes),
  };
}

export type ContactChannelPolicy = 'MASKED_RELAY_ALLOWED' | 'STRICT_IN_APP_ONLY';

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

/**
 * Enforces T-2h before shift start through T+2h after shift end masked-relay window.
 * Rejects negative epoch timestamps and zero/negative-duration shifts (C-08).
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
    nowMs < 0 ||
    shiftStartMs < 0 ||
    shiftEndMs < 0 ||
    shiftEndMs <= shiftStartMs
  ) {
    throw new RangeError(
      'nowMs, shiftStartMs, and shiftEndMs must be non-negative safe integers with shiftEndMs > shiftStartMs'
    );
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

