/**
 * Exact Integer-Paise INR & Asia/Kolkata IST Multi-Locale Formatting Utilities.
 *
 * Strict accounting & safety invariants:
 *   - ZERO floating-point division — uses exact BigInt arithmetic only.
 *   - Explicitly rejects `NaN`, `Infinity`, non-integer floats, and unsafe numbers > `MAX_SAFE_INTEGER`.
 *   - Always formats timestamps in `Asia/Kolkata` (`en-IN`, `te-IN`, `hi-IN`).
 *   - Enforces the permanent `₹0` worker-fee invariant via `assertZeroWorkerFee`.
 *   - ZERO React/DOM imports, zero CSS utilities, zero non-app role refs.
 */

export type PanIndiaTimeLocale = 'en' | 'te' | 'hi' | 'en-IN' | 'te-IN' | 'hi-IN';

export const ZERO_WORKER_FEE_PAISE = 0n;
export const ZERO_WORKER_FEE_LABEL = '₹0';
export const ZERO_WORKER_FEE_INR = '₹0.00';

const LOCALE_TO_BCP47: Readonly<Record<PanIndiaTimeLocale, 'en-IN' | 'te-IN' | 'hi-IN'>> = {
  en: 'en-IN',
  'en-IN': 'en-IN',
  te: 'te-IN',
  'te-IN': 'te-IN',
  hi: 'hi-IN',
  'hi-IN': 'hi-IN',
};

/**
 * Validates and converts `bigint | number` paise into exact `bigint` paise.
 * Rejects `NaN`, `Infinity`, `-Infinity`, fractional floats, and unsafe JS integers.
 */
export function toExactBigIntPaise(paise: bigint | number): bigint {
  if (typeof paise === 'bigint') {
    return paise;
  }
  if (typeof paise !== 'number') {
    throw new TypeError(`Expected bigint or number for paise amount, received ${typeof paise}`);
  }
  if (!Number.isFinite(paise)) {
    throw new RangeError(`Non-finite paise amount is forbidden: ${String(paise)}`);
  }
  if (!Number.isInteger(paise)) {
    throw new RangeError(`Fractional float paise amount is forbidden: ${String(paise)}`);
  }
  if (!Number.isSafeInteger(paise)) {
    throw new RangeError(
      `Unsafe JS integer paise amount exceeds MAX_SAFE_INTEGER; pass bigint instead: ${String(paise)}`
    );
  }
  return BigInt(paise);
}

/**
 * Groups non-negative integer rupee digits using the Indian numbering system (`##,##,###`).
 */
function groupIndianDigits(digits: string): string {
  if (digits.length <= 3) {
    return digits;
  }
  const lastThree = digits.slice(-3);
  const leading = digits.slice(0, -3);
  const groupedLeading = leading.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${groupedLeading},${lastThree}`;
}

/**
 * Formats integer paise into exact Indian Rupee notation (`₹15,000.50`) using
 * pure BigInt integer quotient/remainder math (`0` floating-point rounding).
 */
export function formatPaiseToInr(paise: bigint | number): string {
  const exact = toExactBigIntPaise(paise);
  const isNegative = exact < 0n;
  const absPaise = isNegative ? -exact : exact;

  const wholeRupees = absPaise / 100n;
  const remPaise = absPaise % 100n;

  const formattedRupees = groupIndianDigits(wholeRupees.toString());
  const formattedPaise = remPaise.toString().padStart(2, '0');
  return `${isNegative ? '-' : ''}₹${formattedRupees}.${formattedPaise}`;
}

/**
 * Enforces the permanent ₹0 worker-fee invariant (`worker_fee_paise === 0n`).
 */
export function assertZeroWorkerFee(workerFeePaise: bigint | number): 0n {
  const exact = toExactBigIntPaise(workerFeePaise);
  if (exact !== ZERO_WORKER_FEE_PAISE) {
    throw new RangeError(
      `ZERO_WORKER_FEE_INVARIANT_VIOLATED: worker fee must remain 0 paise, received ${exact.toString()}`
    );
  }
  return ZERO_WORKER_FEE_PAISE;
}

/**
 * Formats an ISO-8601 timestamp strictly in `Asia/Kolkata` (IST) across `en-IN`, `te-IN`, or `hi-IN`.
 */
export function formatIstTimestamp(
  isoString: string,
  locale: PanIndiaTimeLocale = 'en-IN'
): string {
  if (typeof isoString !== 'string' || isoString.trim().length === 0) {
    throw new RangeError('INVALID_ISO_TIMESTAMP: expected non-empty ISO-8601 string');
  }
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) {
    throw new RangeError(`INVALID_ISO_TIMESTAMP: "${isoString}"`);
  }
  const resolvedLocale = LOCALE_TO_BCP47[locale];
  if (!resolvedLocale) {
    throw new RangeError(`UNSUPPORTED_IST_LOCALE: "${String(locale)}"`);
  }

  return new Intl.DateTimeFormat(resolvedLocale, {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZoneName: 'short',
  }).format(parsed);
}
