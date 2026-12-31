/** Legacy JSON endpoints retain numbers only when the integer is exactly representable. */
export function exactLegacyPaise(value: unknown): number {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new RangeError('LEGACY_PAISE_OUT_OF_RANGE');
    return value === 0 ? 0 : value; // normalize -0 -> 0
  }
  if (typeof value !== 'bigint' && (typeof value !== 'string' || !/^-?\d+$/.test(value))) {
    throw new RangeError('LEGACY_PAISE_INVALID');
  }
  const n = BigInt(value);
  if (n > BigInt(Number.MAX_SAFE_INTEGER) || n < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError('LEGACY_PAISE_OUT_OF_RANGE');
  }
  return n === 0n ? 0 : Number(n); // "-0" -> 0
}

/**
 * For paise columns whose DB CHECK forbids negatives (gross/bonus/claimed/
 * quoted/fee/stipend-style amounts). A negative stored value is corrupt data
 * for those callers and must fail typed instead of flowing into money math.
 * Signed columns (e.g. credit-ledger delta) must keep using exactLegacyPaise.
 */
export function exactNonNegativeLegacyPaise(value: unknown): number {
  const n = exactLegacyPaise(value);
  if (n < 0) throw new RangeError('LEGACY_PAISE_NEGATIVE');
  return n;
}

/** Legacy stored values are untrusted, including values in a column named "masked". */
export function safeMaskedPaymentId(value: unknown): string | null {
  return typeof value === 'string' && /^\*{4}[A-Za-z0-9]{4}$/.test(value) ? value : null;
}
