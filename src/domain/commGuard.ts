/**
 * AtithiOps V14.22.3 — Strict In-App Communication & Contact-Leak DLP Guard
 *
 * Pure, deterministic, fail-closed DLP scrubber and masked-relay window policy:
 *   - Rejects NUL bytes (\u0000) and unpaired UTF-16 surrogates; strips all Unicode format,
 *     variation-selector, and control chars (except \t, \n, \r) plus U+034F, U+115F, U+1160,
 *     U+2800, U+3164; normalizes NFKC; and maps Indic digits.
 *   - Rejects empty/invisible-only messages and enforces a strict 2,000 Unicode
 *     code-point ceiling on BOTH input and final sanitizedText (matching PG char_length).
 *   - Redacts 10-digit Indian mobile numbers (+91/0091/91/0, spaced/dotted/dashed/Indic),
 *     UPI handles (incl. Indic digits & bank handles), IDN emails, and spaced off-app links.
 *   - Enforces T-2h..T+2h masked-relay window with non-negative epoch & positive duration.
 *   - Flags circumvention risk (>= 3 attempts -> HOLD_REVIEW) without ever touching earned wages.
 */

export type LeakCode =
  | 'PHONE_NUMBER_LEAK'
  | 'UPI_HANDLE_LEAK'
  | 'EMAIL_LEAK'
  | 'OFF_APP_LINK_LEAK';

export type MessageRejectReason =
  | 'NULL_BYTE_FORBIDDEN'
  | 'INVALID_UNICODE_SURROGATE'
  | 'EMPTY_MESSAGE'
  | 'MESSAGE_TOO_LONG'
  | 'SANITIZED_MESSAGE_TOO_LONG';

export const MAX_MESSAGE_CODE_POINTS = 2000;

export interface MessageScanResult {
  ok: boolean;
  reason?: MessageRejectReason;
  codePointLength: number;
  sanitizedText: string;
  leakBlocked: boolean;
  leakCodes: LeakCode[];
}

// Format, variation-selector, control (preserving \t, \n, \r) & invisible fillers (C-01 / V14.21.2)
const INVISIBLE_CONTROL_CLASS =
  /\p{Cf}|\p{Variation_Selector}|(?!\t|\n|\r)\p{Cc}|[\u034F\u115F\u1160\u2800\u3164]/gu;
const UNPAIRED_SURROGATE_REGEX =
  /(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])/;
const UNICODE_DASH_CLASS = /[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g;
const INDIC_DIGIT_RANGE_SOURCE =
  '0-9\\u0660-\\u0669\\u06F0-\\u06F9\\u0966-\\u096F\\u09E6-\\u09EF\\u0A66-\\u0A6F\\u0AE6-\\u0AEF\\u0B66-\\u0B6F\\u0BE6-\\u0BEF\\u0C66-\\u0C6F\\u0CE6-\\u0CEF\\u0D66-\\u0D6F';
const ALL_DIGITS_CLASS = `[${INDIC_DIGIT_RANGE_SOURCE}]`;
const ZERO_DIGIT_CLASS = '[0\\u0660\\u06F0\\u0966\\u09E6\\u0A66\\u0AE6\\u0B66\\u0BE6\\u0C66\\u0CE6\\u0D66]';
const NINE_DIGIT_CLASS = '[9\\u0669\\u06F9\\u096F\\u09EF\\u0A6F\\u0AEF\\u0B6F\\u0BEF\\u0C6F\\u0CEF\\u0D6F]';
const ONE_DIGIT_CLASS = '[1\\u0661\\u06F1\\u0967\\u09E7\\u0A67\\u0AE7\\u0B67\\u0BE7\\u0C67\\u0CE7\\u0D67]';
const MOBILE_LEAD_DIGIT_CLASS =
  '[6-9\\u0666-\\u0669\\u06F6-\\u06F9\\u096C-\\u096F\\u09EC-\\u09EF\\u0A6C-\\u0A6F\\u0AEC-\\u0AEF\\u0B6C-\\u0B6F\\u0BEC-\\u0BEF\\u0C6C-\\u0C6F\\u0CEC-\\u0CEF\\u0D6C-\\u0D6F]';
const DIGIT_SEP =
  '(?:[\\s.\\-·•_\\u00A0\\u00AD\\u034F\\u061C\\u115F\\u1160\\u180E\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2069\\u3164\\uFE0F\\uFEFF]*?)';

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

// 1. Off-app links & chat platform redirect keywords (incl. spaced evasions like "whats app", "wa .me")
// Strict left word boundary prevents false positives inside unrelated words (e.g. "mywa.me").
const OFF_APP_LINK_REGEX =
  /(?:https?:\/\/(?:www\.)?|\b(?:www\.)?|\b)(?:wa\s*\.\s*me|whatsapp\s*\.\s*com|t\s*\.\s*me|telegram\s*\.\s*me|signal\s*\.\s*me)(?:[\/?#][^\s<>"')\]]*)?(?=$|[\s.,;:!?)>\]"'])|\b(?:whats\s*app|tele\s*gram)\b/gi;

// 2. Known Indian UPI handle providers (must run BEFORE generic email regex).
// Accepts ASCII & Indic/Arabic-Indic digits in local-part and bridges \s / \n / \t split evasions (L-12).
const UPI_PROVIDERS = [
  'upi',
  'ybl',
  'okaxis',
  'okhdfcbank',
  'oksbi',
  'okicici',
  'paytm',
  'ibl',
  'axl',
  'sbi',
  'axisbank',
  'icici',
  'hdfcbank',
  'airtel',
];
// Control whitespace only inside tokens (prevents gobbling adjacent words/phones like "98765 43210 pay raj@ybl").
const SPLIT_WS = '[\\r\\n\\t\\v\\f]{0,4}';
const SPLIT_UPI_PROVIDERS = UPI_PROVIDERS.map((p) => p.split('').join(SPLIT_WS)).join('|');
const UPI_LOCAL_CHAR = `[a-zA-Z0-9${INDIC_DIGIT_RANGE_SOURCE}._-]`;
const UPI_HANDLE_REGEX = new RegExp(
  `${UPI_LOCAL_CHAR}(?:${SPLIT_WS}${UPI_LOCAL_CHAR}){1,63}\\s{0,4}@\\s{0,4}(?:${SPLIT_UPI_PROVIDERS})\\b(?!\\s{0,4}\\.\\s{0,4}[\\p{L}\\p{M}])`,
  'giu'
);

// 3. Standard + internationalized email addresses (Unicode letters, combining marks/matras & digits)
// Keeps preceding lines (e.g. "Hi\nraj@example.com") and trailing lines (e.g. "raj@example.com\nNeed") intact,
// while catching split domain/suffix evasions like "raj@\nybl.com", "raj@example.\ncom", and "raj@example.c\nom" (L-20).
const EMAIL_REGEX =
  /[\p{L}\p{M}\p{N}._%+-]{1,64}\s{0,4}@\s{0,4}[\p{L}\p{M}\p{N}-](?:[\r\n\t\v\f]{0,4}[\p{L}\p{M}\p{N}-]){0,63}(?:\.[\p{L}\p{M}\p{N}-]{1,63}){0,6}\s{0,4}\.\s{0,4}(?:[\p{L}\p{M}]{2,24}|[\p{L}\p{M}][\r\n\t\v\f]{1,4}[\p{L}\p{M}]{1,23})/giu;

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

  if (rawText.includes('\u0000')) {
    return {
      ok: false,
      reason: 'NULL_BYTE_FORBIDDEN',
      codePointLength: 0,
      sanitizedText: '',
      leakBlocked: false,
      leakCodes: [],
    };
  }

  if (UNPAIRED_SURROGATE_REGEX.test(rawText)) {
    return {
      ok: false,
      reason: 'INVALID_UNICODE_SURROGATE',
      codePointLength: 0,
      sanitizedText: '',
      leakBlocked: false,
      leakCodes: [],
    };
  }

  // Pre-clean NFKC + invisible/directional/filler/BOM/soft-hyphen + Unicode dashes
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

  if (sanitized.includes('@')) {
    sanitized = sanitized.replace(UPI_HANDLE_REGEX, () => {
      leakCodes.add('UPI_HANDLE_LEAK');
      return '[REDACTED_UPI]';
    });

    if (sanitized.includes('@')) {
      sanitized = sanitized.replace(EMAIL_REGEX, () => {
        leakCodes.add('EMAIL_LEAK');
        return '[REDACTED_EMAIL]';
      });
    }
  }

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

  // V14.20 R-03: Enforce 2,000 Unicode code-point ceiling on FINAL sanitizedText
  // so redaction expansion can never violate PostgreSQL char_length(body_sanitized) <= 2000.
  const sanitizedCodePointLength = countUnicodeCodePoints(sanitized);
  if (sanitizedCodePointLength > MAX_MESSAGE_CODE_POINTS) {
    return {
      ok: false,
      reason: 'SANITIZED_MESSAGE_TOO_LONG',
      codePointLength: sanitizedCodePointLength,
      sanitizedText: '',
      leakBlocked: leakCodes.size > 0,
      leakCodes: Array.from(leakCodes),
    };
  }

  return {
    ok: true,
    codePointLength: sanitizedCodePointLength,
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

