/** Legacy JSON endpoints retain numbers only when the integer is exactly representable. */
export function exactLegacyPaise(value: unknown): number {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new RangeError('LEGACY_PAISE_OUT_OF_RANGE');
    return value;
  }
  if (typeof value !== 'bigint' && (typeof value !== 'string' || !/^-?\d+$/.test(value))) {
    throw new RangeError('LEGACY_PAISE_INVALID');
  }
  const n = BigInt(value);
  if (n > BigInt(Number.MAX_SAFE_INTEGER) || n < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError('LEGACY_PAISE_OUT_OF_RANGE');
  }
  return Number(n);
}

/** Legacy stored values are untrusted, including values in a column named "masked". */
export function safeMaskedPaymentId(value: unknown): string | null {
  return typeof value === 'string' && /^\*{4}[A-Za-z0-9]{4}$/.test(value) ? value : null;
}
