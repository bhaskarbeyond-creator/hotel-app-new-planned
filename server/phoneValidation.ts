/**
 * AtithiOps V14.45 — Authoritative Indian Mobile Validation (`libphonenumber-js/max`)
 *
 * Server-only module. Never import from frontend `src/` bundles.
 * - Rejects prohibited ASCII/Unicode control chars and non-space Unicode whitespace before parsing
 * - Uses full `libphonenumber-js/max` metadata to enforce strict `IN` `MOBILE` classification
 *   (rejects landlines, short numbers, toll-free, invalid prefixes, and unsupported characters)
 */

import { parsePhoneNumberFromString } from 'libphonenumber-js/max';

const PROHIBITED_WHITESPACE_OR_CONTROL = /[\u0000-\u001F\u007F\uFEFF]|(?! )\p{White_Space}/u;
const ALLOWED_PHONE_CHARS = /^[0-9+\-() ]+$/;

export type IndianMobileFailureReason =
  | 'INVALID_TYPE'
  | 'EMPTY'
  | 'PROHIBITED_WHITESPACE_OR_CONTROL'
  | 'UNSUPPORTED_CHARACTERS'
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

/**
 * Validates and normalizes an Indian mobile number using `libphonenumber-js/max`.
 * Rejects control characters, NBSP/Unicode whitespace, letters, landlines, and invalid numbers.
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

  if (!ALLOWED_PHONE_CHARS.test(trimmed)) {
    return { ok: false, reason: 'UNSUPPORTED_CHARACTERS' };
  }

  const plusCount = (trimmed.match(/\+/g) ?? []).length;
  if (plusCount > 1 || (plusCount === 1 && !trimmed.startsWith('+'))) {
    return { ok: false, reason: 'UNSUPPORTED_CHARACTERS' };
  }

  const parsed = parsePhoneNumberFromString(trimmed, 'IN');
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
