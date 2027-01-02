/**
 * Exact decimal scaling without floating-point multiplication.
 *
 * `rupees * 100` on a binary double can land a hair off an integer (1.005 * 100 = 100.49999999999999),
 * and it never rounds. `shiftDecimalRounded(x, places)` returns round-half-up(x * 10^places) computed
 * from the shortest round-trip decimal string of `x` with BigInt arithmetic, so it is exact for every
 * finite double and always yields a safe integer.
 *
 * Non-finite input returns NaN (same as the previous `Math.round(NaN)` behaviour) so callers that guard
 * with `Number.isFinite` keep working.
 */
export function shiftDecimalRounded(value: number, places: number): number {
  if (!Number.isFinite(value) || !Number.isInteger(places) || places < 0 || places > 12) return Number.NaN;
  if (value === 0) return 0;
  const negative = value < 0;
  const [mantissa, expText] = Math.abs(value).toExponential().split('e');
  const digits = BigInt(mantissa.replace('.', ''));
  // value = digits * 10^shift
  const shift = Number(expText) - (mantissa.replace('.', '').length - 1) + places;
  let scaled: bigint;
  if (shift >= 0) {
    scaled = digits * 10n ** BigInt(shift);
  } else {
    const divisor = 10n ** BigInt(-shift);
    scaled = digits / divisor;
    if ((digits % divisor) * 2n >= divisor) scaled += 1n;
  }
  const out = Number(scaled);
  if (!Number.isSafeInteger(out)) return Number.NaN;
  return negative ? -out : out;
}

/** Rupees (number) to integer paise, exact and half-up. `INR(1.005) === 101`, `INR(250) === 25000`. */
export function rupeesToPaiseRounded(rupees: number): number {
  return shiftDecimalRounded(rupees, 2);
}
