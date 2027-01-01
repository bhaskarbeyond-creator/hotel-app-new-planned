/**
 * AtithiOps V4 — Zero-Dependency Pan-India Direct-DBT Bank & UPI Validation and Masking Guard
 *
 * Enforces strict Pan-India worker payout safety:
 *   1. Strict IFSC (`^[A-Z]{4}0[A-Z0-9]{6}$`), bank account number (`9..18` ASCII digits,
 *      rejecting all-zero & trivial sequences), and UPI VPA (`^[a-z0-9._-]{2,64}@[a-z]{2,32}$`,
 *      rejecting uppercase/spaces/injection).
 *   2. Rejects any worker wallet payout mode (`WALLET` forbidden — only `DIRECT_DBT_BANK`
 *      or `DIRECT_DBT_UPI` allowed).
 *   3. Provides deterministic non-reversible display masking (`****1234`, `a***@upi`) and
 *      guarantees zero raw bank account / IFSC / UPI VPA leakage in errors or logs.
 */

export type DirectDbtPayoutMode = 'DIRECT_DBT_BANK' | 'DIRECT_DBT_UPI';

export type BankUpiErrorCode =
  | 'INVALID_INPUT'
  | 'MISSING_REQUIRED_FIELD'
  | 'INVALID_PAYOUT_MODE'
  | 'WALLET_PAYOUT_FORBIDDEN'
  | 'INVALID_IFSC'
  | 'INVALID_BANK_ACCOUNT'
  | 'TRIVIAL_BANK_ACCOUNT'
  | 'INVALID_UPI_VPA';

export interface BankUpiValidationFailure {
  readonly ok: false;
  readonly code: BankUpiErrorCode;
  readonly field: string;
  readonly message: string;
}

export interface BankUpiValidationSuccess<T> {
  readonly ok: true;
  readonly value: T;
}

export type BankUpiValidationResult<T> =
  | BankUpiValidationSuccess<T>
  | BankUpiValidationFailure;

export interface ValidatedBankAccountSummary {
  readonly masked: string;
  readonly last4: string;
  readonly digitLength: number;
}

export interface ValidatedUpiVpaSummary {
  readonly masked: string;
  readonly handle: string;
}

export interface ValidatedDirectDbtBeneficiary {
  readonly payoutMode: DirectDbtPayoutMode;
  readonly maskedTarget: string;
  readonly ifsc?: string;
  readonly accountLast4?: string;
  readonly upiHandle?: string;
}

export interface DirectDbtBeneficiaryInput {
  readonly payoutMode: unknown;
  readonly ifsc?: unknown;
  readonly accountNumber?: unknown;
  readonly upiVpa?: unknown;
}

export const ALLOWED_DIRECT_DBT_MODES: ReadonlySet<string> = new Set([
  'DIRECT_DBT_BANK',
  'DIRECT_DBT_UPI',
]);

export const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const BANK_ACCOUNT_REGEX = /^[0-9]{9,18}$/;
export const UPI_VPA_REGEX = /^[a-z0-9._-]{2,64}@[a-z]{2,32}$/;

const CONTROL_OR_BIDI_RE = /[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069\u200B-\u200F]/;

export class BankUpiGuardError extends Error {
  readonly code: BankUpiErrorCode;
  readonly field: string;

  constructor(code: BankUpiErrorCode, field: string, message: string) {
    // Error message is intentionally parameterized without raw bank/UPI inputs.
    super(message);
    this.name = 'BankUpiGuardError';
    this.code = code;
    this.field = field;
  }
}

function fail(
  code: BankUpiErrorCode,
  field: string,
  message: string
): BankUpiValidationFailure {
  return { ok: false, code, field, message };
}

/**
 * Rejects all-zero, single-digit repeats, short alternating 2-digit patterns,
 * and full-length consecutive ascending/descending mod-10 digit sequences.
 */
export function isTrivialBankAccountSequence(digits: string): boolean {
  if (!BANK_ACCOUNT_REGEX.test(digits)) return true;

  // All identical digits (e.g. 000000000, 1111111111, 999999999999)
  if (/^([0-9])\1+$/.test(digits)) {
    return true;
  }

  // Exact repeating 2-digit cycle across whole number (e.g. 1212121212, 010101010)
  const pair = digits.slice(0, 2);
  let pairRepeat = true;
  for (let i = 0; i < digits.length; i += 1) {
    if (digits[i] !== pair[i % 2]) {
      pairRepeat = false;
      break;
    }
  }
  if (pairRepeat) return true;

  // Consecutive ascending or descending mod-10 across entire account number
  let allAsc = true;
  let allDesc = true;
  for (let i = 1; i < digits.length; i += 1) {
    const prev = digits.charCodeAt(i - 1) - 48;
    const curr = digits.charCodeAt(i) - 48;
    if ((curr - prev + 10) % 10 !== 1) allAsc = false;
    if ((prev - curr + 10) % 10 !== 1) allDesc = false;
  }
  return allAsc || allDesc;
}

/**
 * Validates worker payout mode; fails closed on `WALLET` or any non-Direct-DBT mode.
 */
export function validateDirectDbtPayoutMode(
  rawMode: unknown
): BankUpiValidationResult<DirectDbtPayoutMode> {
  if (typeof rawMode !== 'string') {
    return fail('MISSING_REQUIRED_FIELD', 'payoutMode', 'payoutMode is required as a string');
  }
  if (CONTROL_OR_BIDI_RE.test(rawMode) || /\s/.test(rawMode)) {
    return fail(
      'INVALID_PAYOUT_MODE',
      'payoutMode',
      'payoutMode must not contain whitespace or control characters'
    );
  }
  const upper = rawMode.toUpperCase();
  if (upper.includes('WALLET')) {
    return fail(
      'WALLET_PAYOUT_FORBIDDEN',
      'payoutMode',
      'Worker WALLET payout mode is strictly forbidden; only DIRECT_DBT_BANK or DIRECT_DBT_UPI is allowed'
    );
  }
  if (!ALLOWED_DIRECT_DBT_MODES.has(rawMode)) {
    return fail(
      'INVALID_PAYOUT_MODE',
      'payoutMode',
      'payoutMode must be either DIRECT_DBT_BANK or DIRECT_DBT_UPI'
    );
  }
  return { ok: true, value: rawMode as DirectDbtPayoutMode };
}

/**
 * Strictly validates an Indian IFSC (`^[A-Z]{4}0[A-Z0-9]{6}$`).
 * Never includes the raw IFSC input in failure messages.
 */
export function validateIfsc(rawIfsc: unknown): BankUpiValidationResult<string> {
  if (typeof rawIfsc !== 'string' || rawIfsc.length === 0) {
    return fail('MISSING_REQUIRED_FIELD', 'ifsc', 'IFSC code is required');
  }
  if (CONTROL_OR_BIDI_RE.test(rawIfsc) || !IFSC_REGEX.test(rawIfsc)) {
    return fail(
      'INVALID_IFSC',
      'ifsc',
      'IFSC code must match strict 11-character Indian IFSC format (4 uppercase letters, 0, 6 uppercase alphanumerics)'
    );
  }
  return { ok: true, value: rawIfsc };
}

/**
 * Strictly validates an Indian bank account number (`9..18` ASCII digits, non-trivial).
 * Returns masked display summary (`****1234`) rather than echoing raw account digits.
 */
export function validateBankAccountNumber(
  rawAccount: unknown
): BankUpiValidationResult<ValidatedBankAccountSummary> {
  if (typeof rawAccount !== 'string' || rawAccount.length === 0) {
    return fail('MISSING_REQUIRED_FIELD', 'accountNumber', 'Bank account number is required');
  }
  if (CONTROL_OR_BIDI_RE.test(rawAccount) || !BANK_ACCOUNT_REGEX.test(rawAccount)) {
    return fail(
      'INVALID_BANK_ACCOUNT',
      'accountNumber',
      'Bank account number must be 9 to 18 ASCII digits with no spaces or symbols'
    );
  }
  if (isTrivialBankAccountSequence(rawAccount)) {
    return fail(
      'TRIVIAL_BANK_ACCOUNT',
      'accountNumber',
      'Bank account number failed trivial or all-zero sequence rejection check'
    );
  }
  const last4 = rawAccount.slice(-4);
  return {
    ok: true,
    value: {
      masked: `****${last4}`,
      last4,
      digitLength: rawAccount.length,
    },
  };
}

/**
 * Strictly validates an Indian UPI VPA (`^[a-z0-9._-]{2,64}@[a-z]{2,32}$`).
 * Rejects uppercase, spaces, control characters, and SQL/HTML/script injection syntax.
 * Returns masked display summary (`a***@upi`) rather than echoing raw VPA.
 */
export function validateUpiVpa(
  rawVpa: unknown
): BankUpiValidationResult<ValidatedUpiVpaSummary> {
  if (typeof rawVpa !== 'string' || rawVpa.length === 0) {
    return fail('MISSING_REQUIRED_FIELD', 'upiVpa', 'UPI VPA is required');
  }
  if (
    CONTROL_OR_BIDI_RE.test(rawVpa) ||
    /[A-Z\s]/.test(rawVpa) ||
    !UPI_VPA_REGEX.test(rawVpa)
  ) {
    return fail(
      'INVALID_UPI_VPA',
      'upiVpa',
      'UPI VPA must match strict lowercase format without spaces or special injection characters'
    );
  }
  const atIdx = rawVpa.indexOf('@');
  const local = rawVpa.slice(0, atIdx);
  const handle = rawVpa.slice(atIdx + 1);
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) {
    return fail(
      'INVALID_UPI_VPA',
      'upiVpa',
      'UPI VPA local part must not start/end with dots or contain consecutive dots'
    );
  }
  return {
    ok: true,
    value: {
      masked: `${local[0]}***@${handle}`,
      handle,
    },
  };
}

/**
 * Deterministic, non-reversible display masking for a valid bank account number (`****1234`).
 * Fails closed without echoing raw digits if input is invalid.
 */
export function maskBankAccountNumber(rawAccount: unknown): string {
  const checked = validateBankAccountNumber(rawAccount);
  if (!checked.ok) {
    throw new BankUpiGuardError(checked.code, checked.field, checked.message);
  }
  return checked.value.masked;
}

/**
 * Deterministic, non-reversible display masking for a valid UPI VPA (`a***@upi`).
 * Fails closed without echoing raw VPA if input is invalid.
 */
export function maskUpiVpa(rawVpa: unknown): string {
  const checked = validateUpiVpa(rawVpa);
  if (!checked.ok) {
    throw new BankUpiGuardError(checked.code, checked.field, checked.message);
  }
  return checked.value.masked;
}

/**
 * End-to-end beneficiary guard for Pan-India direct-DBT worker payouts.
 * Never returns raw account numbers or raw UPI VPAs on success or failure.
 */
export function validateDirectDbtBeneficiary(
  input: DirectDbtBeneficiaryInput
): BankUpiValidationResult<ValidatedDirectDbtBeneficiary> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return fail('INVALID_INPUT', 'beneficiary', 'Beneficiary payload must be an object');
  }

  const modeRes = validateDirectDbtPayoutMode(input.payoutMode);
  if (!modeRes.ok) return modeRes;

  if (modeRes.value === 'DIRECT_DBT_BANK') {
    const ifscRes = validateIfsc(input.ifsc);
    if (!ifscRes.ok) return ifscRes;

    const acctRes = validateBankAccountNumber(input.accountNumber);
    if (!acctRes.ok) return acctRes;

    return {
      ok: true,
      value: {
        payoutMode: 'DIRECT_DBT_BANK',
        ifsc: ifscRes.value,
        accountLast4: acctRes.value.last4,
        maskedTarget: acctRes.value.masked,
      },
    };
  }

  const vpaRes = validateUpiVpa(input.upiVpa);
  if (!vpaRes.ok) return vpaRes;

  return {
    ok: true,
    value: {
      payoutMode: 'DIRECT_DBT_UPI',
      upiHandle: vpaRes.value.handle,
      maskedTarget: vpaRes.value.masked,
    },
  };
}

/**
 * Redacts accidental raw 9..18 digit bank account numbers, UPI VPAs, and IFSC codes
 * from unstructured error messages or log strings.
 */
export function scrubBankUpiLogText(rawText: string): string {
  if (typeof rawText !== 'string') return '';
  let out = rawText;

  // Mask UPI-like addresses (preserve already-masked `x***@handle` safely)
  out = out.replace(/\b([a-zA-Z0-9._-]{2,64})@([a-zA-Z]{2,32})\b/g, (_m, local: string, handle: string) => {
    if (local.endsWith('***')) return `${local}@${handle.toLowerCase()}`;
    return `${local[0].toLowerCase()}***@${handle.toLowerCase()}`;
  });

  // Mask 9..18 digit bank account sequences -> ****<last4>
  out = out.replace(/(?<![0-9])[0-9]{9,18}(?![0-9])/g, (digits) => `****${digits.slice(-4)}`);

  // Mask IFSCs in log strings -> BANK0******
  out = out.replace(/\b([A-Z]{4}0)[A-Z0-9]{6}\b/g, (_m, prefix: string) => `${prefix}******`);

  return out;
}

const SENSITIVE_LOG_KEY_RE =
  /^(?:accountNumber|account_number|bankAccount|bank_account|upiVpa|upi_vpa|vpa|ifsc)$/i;

/**
 * Recursively scrubs sensitive bank/UPI fields inside structured log or error objects.
 */
export function sanitizeForBankUpiLogs(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[TRUNCATED]';
  if (typeof value === 'string') {
    return scrubBankUpiLogText(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForBankUpiLogs(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_LOG_KEY_RE.test(k)) {
        if (/account/i.test(k) && typeof v === 'string' && BANK_ACCOUNT_REGEX.test(v)) {
          out[k] = `****${v.slice(-4)}`;
        } else if (/vpa|upi/i.test(k) && typeof v === 'string' && UPI_VPA_REGEX.test(v)) {
          out[k] = `${v[0]}***@${v.slice(v.indexOf('@') + 1)}`;
        } else if (/ifsc/i.test(k) && typeof v === 'string' && IFSC_REGEX.test(v)) {
          out[k] = `${v.slice(0, 5)}******`;
        } else {
          out[k] = '[REDACTED]';
        }
      } else {
        out[k] = sanitizeForBankUpiLogs(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}
