/**
 * AtithiOps V14.46.1 — Hardened Indian Mobile Validation (`libphonenumber-js/max`)
 *
 * Server-only module. Never import from frontend `src/` bundles.
 * - Rejects prohibited ASCII/Unicode control chars and non-space Unicode whitespace before normalization
 * - Converts Telugu (`౦-౯`) and Devanagari (`०-९`) digits to ASCII digits (P2-05)
 * - Strict whole-input allowlist grammar rejecting nested/empty parens and malformed hyphens (A-09)
 * - Passes `{ defaultCountry: 'IN', extract: false }` and enforces strict `IN` `MOBILE` classification
 */

import { parsePhoneNumberFromString } from 'libphonenumber-js/max';

const PROHIBITED_WHITESPACE_OR_CONTROL = /[\u0000-\u001F\u007F\uFEFF]|(?! )\p{White_Space}/u;
const ALLOWED_PHONE_CHARS = /^[0-9+\-() ]+$/;
// Whole-input allowlist: optional `+` immediately before digits, single-level non-empty parens,
// and hyphens permitted only directly between digits (never leading/trailing/consecutive or touching parens/+).
const STRICT_WHOLE_PHONE_GRAMMAR =
  /^(?:\+\d+(?:-\d+)*|\d+(?:-\d+)*|\(\d+(?:(?: +|-)\d+)*\))(?: +(?:\d+(?:-\d+)*|\(\d+(?:(?: +|-)\d+)*\)))*$/;

export type IndianMobileFailureReason =
  | 'INVALID_TYPE'
  | 'EMPTY'
  | 'PROHIBITED_WHITESPACE_OR_CONTROL'
  | 'UNSUPPORTED_CHARACTERS'
  | 'UNBALANCED_PARENTHESES'
  | 'INVALID_FORMAT'
  | 'INVALID_NUMBER'
  | 'NOT_INDIAN_NUMBER'
  | 'NOT_MOBILE';

export type ParseIndianMobileResult =
  | {
      readonly ok: true;
      readonly e164: string;
      readonly digits: string;
      readonly national: string;
    }
  | {
      readonly ok: false;
      readonly reason: IndianMobileFailureReason;
    };

function convertIndicDigitsToAscii(input: string): string {
  let out = '';
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x0c66 && code <= 0x0c6f) {
      out += String(code - 0x0c66); // Telugu ౦-౯
    } else if (code >= 0x0966 && code <= 0x096f) {
      out += String(code - 0x0966); // Devanagari ०-९
    } else {
      out += ch;
    }
  }
  return out;
}

function hasBalancedParentheses(input: string): boolean {
  let depth = 0;
  for (const ch of input) {
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

/**
 * Validates and normalizes an Indian mobile number using `libphonenumber-js/max`.
 * Accepts ASCII, Telugu (`౦-౯`), and Devanagari (`०-९`) digits; rejects control chars,
 * NBSP/Unicode whitespace, letters, empty `()`, bad hyphen grammar, unbalanced parens,
 * trailing garbage, and landlines.
 */
export function parseIndianMobile(raw: unknown): ParseIndianMobileResult {
  if (typeof raw !== 'string') {
    return { ok: false, reason: 'INVALID_TYPE' };
  }

  if (PROHIBITED_WHITESPACE_OR_CONTROL.test(raw)) {
    return { ok: false, reason: 'PROHIBITED_WHITESPACE_OR_CONTROL' };
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: 'EMPTY' };
  }

  const asciiNormalized = convertIndicDigitsToAscii(trimmed);

  if (!ALLOWED_PHONE_CHARS.test(asciiNormalized)) {
    return { ok: false, reason: 'UNSUPPORTED_CHARACTERS' };
  }

  if (!hasBalancedParentheses(asciiNormalized)) {
    return { ok: false, reason: 'UNBALANCED_PARENTHESES' };
  }

  const plusCount = (asciiNormalized.match(/\+/g) ?? []).length;
  if (plusCount > 1 || (plusCount === 1 && !asciiNormalized.startsWith('+'))) {
    return { ok: false, reason: 'UNSUPPORTED_CHARACTERS' };
  }

  const parenGroupCount = (asciiNormalized.match(/\(/g) ?? []).length;
  if (parenGroupCount > 1 || !STRICT_WHOLE_PHONE_GRAMMAR.test(asciiNormalized)) {
    return { ok: false, reason: 'INVALID_FORMAT' };
  }

  const parsed = parsePhoneNumberFromString(asciiNormalized, {
    defaultCountry: 'IN',
    extract: false,
  });
  if (!parsed || !parsed.isValid()) {
    return { ok: false, reason: 'INVALID_NUMBER' };
  }

  if (parsed.country !== 'IN') {
    return { ok: false, reason: 'NOT_INDIAN_NUMBER' };
  }

  if (parsed.getType() !== 'MOBILE' || parsed.nationalNumber.length !== 10) {
    return { ok: false, reason: 'NOT_MOBILE' };
  }

  return {
    ok: true,
    e164: parsed.number,
    digits: `91${parsed.nationalNumber}`,
    national: parsed.nationalNumber,
  };
}
