/** Response-side defence for legacy free text, not a replacement for write-side PII validation. */
export function pendingSafeText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  // Unicode decimal digit blocks are contiguous sets of ten; handle scripts
  // and compatibility forms before ASCII PII, OTP and location checks.
  const scan = value.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\p{Nd}/gu, digit => {
      const code = digit.codePointAt(0)!;
      let first = code;
      for (let offset = 0; offset < 100 && first > 0 && /\p{Nd}/u.test(String.fromCodePoint(first - 1)); offset++) first--;
      return String((code - first) % 10);
    });
  if (/[\p{Cc}\p{Cf}]/u.test(value) ||
      /[A-Z]{5}[0-9]{4}[A-Z]/i.test(scan) ||
      /(?:\p{Nd}[\s.-]*){10,}/u.test(scan) ||
      /[\w.+-]+@[\w.-]+/u.test(scan) ||
      /(?:^|[^\d.])[+-]?\d{1,3}\.\d{2,}\s*[,/; ]\s*[+-]?\d{1,3}\.\d{2,}/u.test(scan) ||
      /\b(?:lat(?:itude)?|lng|lon(?:gitude)?|gps|geo)\s*[:=]\s*[+-]?\d/i.test(scan) ||
      /\d\s*°/u.test(scan) ||
      /(?:\b[NSEW]\s*[+-]?\d{1,3}\.\d{2,}|[+-]?\d{1,3}\.\d{2,}\s*[NSEW]\b)/i.test(scan) ||
      /\b(?:bearer|token|secret|password|otp|pin|api[-_ ]?key)\s*(?:[:=]\s*|\s+)[A-Za-z0-9_./+=-]{4,}/i.test(scan) ||
      /[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/.test(scan) ||
      /[A-Za-z0-9_+/=-]{32,}/.test(scan) ||
      /(?:^|[^\p{Nd}])(?:\p{Nd}[ -]?){4,}(?=$|[^\p{Nd}])/u.test(scan)) {
    return null;
  }
  return value;
}

/** Accept only known structured invoice serials, not arbitrary legacy free text. */
export function pendingInvoiceReference(value: unknown): string | null {
  return typeof value === 'string' && /^(?:AO[0-9]{4}INV[0-9]{6}|INV-[0-9]{2}-[0-9]{2}-[0-9]{4})$/.test(value)
    ? value : null;
}

/** Canonical support reference or narrow legacy fallback reference, never arbitrary text. */
export function pendingTicketReference(value: unknown): string | null {
  return typeof value === 'string' && /^(?:WKSUP-[A-F0-9]{8}|WKSUP-FALLBACK-[0-9]{1,2})$/.test(value)
    ? value : null;
}

export function pendingMaskedAccount(value: unknown): string | null {
  return typeof value === 'string' && /^\*{4}[A-Za-z0-9]{4}$/.test(value) ? value : null;
}

export function isPendingDbUnavailable(error: unknown): boolean {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  return typeof code === 'string' &&
    (/^08[A-Z0-9]{3}$/.test(code) || /^(57P0[123]|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE|ENETUNREACH|ENOTFOUND)$/.test(code));
}
