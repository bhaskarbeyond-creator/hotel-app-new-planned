/**
 * Strict parser for a paise amount typed into a form field.
 *
 * `Number.parseInt` silently truncates money input: "12.7" -> 12, "1,500" -> 1, "12abc" -> 12.
 * This parser accepts ONLY an optional surrounding whitespace plus a run of ASCII digits that is a
 * safe integer. Anything else returns `null` (fail-closed) so a mistyped amount is never posted.
 */
export function parseStrictPaiseInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) ? n : null;
}
