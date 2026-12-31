/**
 * AtithiOps V4 — Buyer Quick-Rebook & Side-by-Side Agency Quote Comparison Contract
 * (Competitor SWOT #6 · Pure TypeScript · Zero Float Money Math · Zero CSS)
 *
 * Non-Negotiable Invariants:
 *   1. All monetary amounts are strictly `bigint` paise (zero IEEE-754 `number` arithmetic).
 *   2. `workerFeePaise === 0n` ALWAYS — any non-zero worker fee fails closed.
 *   3. `headcount` is strictly a safe integer in `[1, 500]`.
 *   4. Deterministic total-order tie-breaking across agency quotes.
 *   5. Cryptographically random idempotency keys via `crypto.getRandomValues` (never non-CSPRNG RNG).
 *   6. Coarse zone codes only with zero raw PII (phone, Aadhaar, PAN, email, OTP) or raw GPS coordinates.
 */

export const MIN_REBOOK_HEADCOUNT = 1 as const;
export const MAX_REBOOK_HEADCOUNT = 500 as const;
export const DEFAULT_GST_RATE_BPS = 1800n;
export const MAX_GST_RATE_BPS = 2800n;
export const WORKER_FEE_PAISE_INVARIANT = 0n;

const ID_TOKEN_RE = /^[A-Za-z0-9_-]{3,64}$/;
const COARSE_ZONE_CODE_RE = /^[A-Z0-9_-]{2,24}$/;
const IDEMPOTENCY_KEY_RE = /^rebook_[0-9a-f]{32,64}$/;

const PHONE_RE = /(?:\+91[\s-]*)?[6-9]\d{9}\b/;
const AADHAAR_RE = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/;
const PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/i;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const OTP_RE = /\b(?:otp|passcode|pin)\s*[:=-]?\s*\d{4,8}\b/i;
const EXACT_GPS_PAIR_RE = /-?\d{1,3}\.\d{3,}\s*[,\s/]\s*-?\d{1,3}\.\d{3,}/;
const LAT_LNG_KEYWORD_RE = /\b(?:lat|latitude|lng|lon|longitude)\s*[:=]?\s*-?\d{1,3}\.\d{2,}/i;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

export class BuyerRebookValidationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'BuyerRebookValidationError';
    this.code = code;
  }
}

export type QuoteStatus = 'ACTIVE' | 'EXPIRED' | 'WITHDRAWN';
export type QuoteComparisonSortKey = 'TOTAL_PAYABLE_ASC' | 'RELIABILITY_DESC' | 'FILL_RATE_DESC';

export interface AgencyQuoteInput {
  quoteId: string;
  agencyId: string;
  agencyDisplayName: string;
  roleTitle: string;
  zoneCode: string;
  headcount: number;
  baseShiftWagePaise: bigint;
  agencyMarkupPaise: bigint;
  platformBuyerFeePaise: bigint;
  workerFeePaise: bigint;
  gstRateBps?: bigint;
  isInterState?: boolean;
  fillRateBps: number;
  reliabilityScoreBps: number;
  verifiedFulfilledShifts: number;
  quotedAtIso: string;
  expiresAtIso: string;
  status: QuoteStatus;
}

export interface BigIntQuoteMonetaryBreakdown {
  headcount: number;
  perWorkerBaseWagePaise: bigint;
  perWorkerAgencyMarkupPaise: bigint;
  perWorkerPlatformBuyerFeePaise: bigint;
  perWorkerAllInBeforeGstPaise: bigint;
  workerFeePaise: 0n;
  taxableSubtotalPaise: bigint;
  gstRateBps: bigint;
  isInterState: boolean;
  totalGstPaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  igstPaise: bigint;
  grandTotalPayablePaise: bigint;
}

export interface ComputedAgencyQuote {
  quoteId: string;
  agencyId: string;
  agencyDisplayName: string;
  roleTitle: string;
  zoneCode: string;
  status: QuoteStatus;
  eligibleForRebook: boolean;
  ineligibleReason: string | null;
  fillRateBps: number;
  reliabilityScoreBps: number;
  verifiedFulfilledShifts: number;
  quotedAtIso: string;
  expiresAtIso: string;
  breakdown: BigIntQuoteMonetaryBreakdown;
  perWorkerFormattedInr: string;
  grandTotalFormattedInr: string;
}

export interface QuoteComparisonMatrix {
  sortKey: QuoteComparisonSortKey;
  headcount: number | null;
  recommendedQuoteId: string | null;
  quotes: ComputedAgencyQuote[];
}

export interface QuickRebookBuildInput {
  sourceBookingId: string;
  buyerVenueId: string;
  selectedQuote: AgencyQuoteInput;
  shiftStartIso: string;
  shiftEndIso: string;
  referenceNowIso?: string | null;
  shiftNotes?: string;
  idempotencyKey?: string;
}

export interface WireSerializableQuoteTotals {
  headcount: number;
  perWorkerBaseWagePaise: string;
  perWorkerAgencyMarkupPaise: string;
  perWorkerPlatformBuyerFeePaise: string;
  workerFeePaise: '0';
  taxableSubtotalPaise: string;
  gstRateBps: string;
  totalGstPaise: string;
  cgstPaise: string;
  sgstPaise: string;
  igstPaise: string;
  grandTotalPayablePaise: string;
}

export interface QuickRebookRequestPayload {
  idempotencyKey: string;
  sourceBookingId: string;
  buyerVenueId: string;
  selectedQuoteId: string;
  agencyId: string;
  zoneCode: string;
  roleTitle: string;
  headcount: number;
  shiftStartIso: string;
  shiftEndIso: string;
  shiftNotes: string;
  breakdown: BigIntQuoteMonetaryBreakdown;
  wireTotals: WireSerializableQuoteTotals;
}

/**
 * Rejects raw PII (Indian mobile, 12-digit Aadhaar, PAN, email, OTP) and raw GPS coordinates.
 */
export function containsForbiddenPiiOrGps(raw: string): boolean {
  if (!raw) return false;
  return (
    CONTROL_CHAR_RE.test(raw) ||
    PHONE_RE.test(raw) ||
    AADHAAR_RE.test(raw) ||
    PAN_RE.test(raw) ||
    EMAIL_RE.test(raw) ||
    OTP_RE.test(raw) ||
    EXACT_GPS_PAIR_RE.test(raw) ||
    LAT_LNG_KEYWORD_RE.test(raw)
  );
}

function assertCleanTextField(value: string, fieldName: string, minLen = 2, maxLen = 160): string {
  if (typeof value !== 'string') {
    throw new BuyerRebookValidationError('INVALID_TEXT', `${fieldName} must be a string.`);
  }
  const trimmed = value.trim();
  if (trimmed.length < minLen || trimmed.length > maxLen) {
    throw new BuyerRebookValidationError(
      'INVALID_TEXT_LENGTH',
      `${fieldName} must be between ${minLen} and ${maxLen} characters.`
    );
  }
  if (containsForbiddenPiiOrGps(trimmed)) {
    throw new BuyerRebookValidationError(
      'PII_OR_GPS_FORBIDDEN',
      `${fieldName} must not contain raw phone numbers, Aadhaar/PAN, email, OTP codes, or GPS coordinates.`
    );
  }
  return trimmed;
}

function assertIdentifier(value: string, fieldName: string): string {
  if (typeof value !== 'string') {
    throw new BuyerRebookValidationError('INVALID_IDENTIFIER', `${fieldName} must be a string.`);
  }
  const trimmed = value.trim();
  if (!ID_TOKEN_RE.test(trimmed)) {
    throw new BuyerRebookValidationError(
      'INVALID_IDENTIFIER',
      `${fieldName} must match 3..64 safe identifier characters.`
    );
  }
  return trimmed;
}

function assertCoarseZoneCode(zoneCode: string): string {
  if (typeof zoneCode !== 'string') {
    throw new BuyerRebookValidationError('INVALID_ZONE_CODE', 'zoneCode must be a string.');
  }
  const normalized = zoneCode.trim().toUpperCase();
  if (!COARSE_ZONE_CODE_RE.test(normalized) || containsForbiddenPiiOrGps(normalized)) {
    throw new BuyerRebookValidationError(
      'INVALID_ZONE_CODE',
      'zoneCode must be a coarse 2..24 alphanumeric/hyphen zone identifier without PII or GPS.'
    );
  }
  return normalized;
}

function assertBigIntPaise(value: unknown, fieldName: string, allowZero: boolean): bigint {
  if (typeof value !== 'bigint') {
    throw new BuyerRebookValidationError(
      'FLOAT_OR_NON_BIGINT_FORBIDDEN',
      `${fieldName} must be strictly bigint paise (numbers/floats rejected).`
    );
  }
  if (value < 0n || (!allowZero && value === 0n)) {
    throw new BuyerRebookValidationError(
      'INVALID_PAISE_AMOUNT',
      `${fieldName} must be ${allowZero ? 'non-negative' : 'strictly positive'} bigint paise.`
    );
  }
  return value;
}

function assertSafeBps(value: number, fieldName: string): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > 10_000) {
    throw new BuyerRebookValidationError(
      'INVALID_BPS',
      `${fieldName} must be an integer in 0..10000 basis points.`
    );
  }
  return value;
}

export function assertValidHeadcount(headcount: number): number {
  if (
    typeof headcount !== 'number' ||
    !Number.isSafeInteger(headcount) ||
    headcount < MIN_REBOOK_HEADCOUNT ||
    headcount > MAX_REBOOK_HEADCOUNT
  ) {
    throw new BuyerRebookValidationError(
      'INVALID_HEADCOUNT',
      `headcount must be an integer between ${MIN_REBOOK_HEADCOUNT} and ${MAX_REBOOK_HEADCOUNT}.`
    );
  }
  return headcount;
}

/**
 * Computes exact basis-points percentage in pure BigInt arithmetic using half-up rounding.
 */
export function computeBigIntBpsHalfUp(amountPaise: bigint, bps: bigint): bigint {
  if (typeof amountPaise !== 'bigint' || amountPaise < 0n) {
    throw new BuyerRebookValidationError('INVALID_PAISE_AMOUNT', 'amountPaise must be >= 0n.');
  }
  if (typeof bps !== 'bigint' || bps < 0n || bps > MAX_GST_RATE_BPS) {
    throw new BuyerRebookValidationError(
      'INVALID_GST_BPS',
      `GST rate must be bigint basis points in 0n..${MAX_GST_RATE_BPS}n.`
    );
  }
  return (amountPaise * bps + 5000n) / 10_000n;
}

/**
 * Formats pure BigInt paise cleanly in `₹X,XX,XXX.XX` without ever casting to JS `number`.
 */
export function formatBigIntPaiseInr(paise: bigint): string {
  if (typeof paise !== 'bigint') {
    throw new BuyerRebookValidationError('FLOAT_OR_NON_BIGINT_FORBIDDEN', 'paise must be bigint.');
  }
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  const wholeRupees = abs / 100n;
  const remPaise = abs % 100n;

  const digits = wholeRupees.toString(10);
  let formattedWhole: string;
  if (digits.length <= 3) {
    formattedWhole = digits;
  } else {
    const last3 = digits.slice(-3);
    const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    formattedWhole = `${rest},${last3}`;
  }
  const paddedPaise = remPaise.toString(10).padStart(2, '0');
  return `${negative ? '-' : ''}₹${formattedWhole}.${paddedPaise}`;
}

/**
 * Computes full quote breakdown in pure BigInt paise and enforces `workerFeePaise === 0n`.
 */
export function computeQuoteBreakdownPaise(input: AgencyQuoteInput): BigIntQuoteMonetaryBreakdown {
  const headcount = assertValidHeadcount(input.headcount);
  const baseWage = assertBigIntPaise(input.baseShiftWagePaise, 'baseShiftWagePaise', false);
  const markup = assertBigIntPaise(input.agencyMarkupPaise, 'agencyMarkupPaise', true);
  const buyerFee = assertBigIntPaise(input.platformBuyerFeePaise, 'platformBuyerFeePaise', true);
  const workerFee = assertBigIntPaise(input.workerFeePaise, 'workerFeePaise', true);

  if (workerFee !== WORKER_FEE_PAISE_INVARIANT) {
    throw new BuyerRebookValidationError(
      'ZERO_WORKER_FEE_VIOLATION',
      'workerFeePaise must equal 0n forever.'
    );
  }

  const gstRateBps = input.gstRateBps === undefined ? DEFAULT_GST_RATE_BPS : input.gstRateBps;
  if (typeof gstRateBps !== 'bigint' || gstRateBps < 0n || gstRateBps > MAX_GST_RATE_BPS) {
    throw new BuyerRebookValidationError(
      'INVALID_GST_BPS',
      `gstRateBps must be bigint in 0n..${MAX_GST_RATE_BPS}n.`
    );
  }

  const perWorkerAllInBeforeGstPaise = baseWage + markup + buyerFee;
  const taxableSubtotalPaise = perWorkerAllInBeforeGstPaise * BigInt(headcount);
  const totalGstPaise = computeBigIntBpsHalfUp(taxableSubtotalPaise, gstRateBps);

  const isInterState = Boolean(input.isInterState);
  const cgstPaise = isInterState ? 0n : totalGstPaise / 2n;
  const sgstPaise = isInterState ? 0n : totalGstPaise - cgstPaise;
  const igstPaise = isInterState ? totalGstPaise : 0n;
  const grandTotalPayablePaise = taxableSubtotalPaise + totalGstPaise;

  return {
    headcount,
    perWorkerBaseWagePaise: baseWage,
    perWorkerAgencyMarkupPaise: markup,
    perWorkerPlatformBuyerFeePaise: buyerFee,
    perWorkerAllInBeforeGstPaise,
    workerFeePaise: 0n,
    taxableSubtotalPaise,
    gstRateBps,
    isInterState,
    totalGstPaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    grandTotalPayablePaise,
  };
}

function parseIsoOrThrow(iso: string, fieldName: string): number {
  if (typeof iso !== 'string' || !iso.trim()) {
    throw new BuyerRebookValidationError('INVALID_TIMESTAMP', `${fieldName} is required.`);
  }
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    throw new BuyerRebookValidationError('INVALID_TIMESTAMP', `${fieldName} must be valid ISO-8601.`);
  }
  return ms;
}

function compareBigIntAsc(a: bigint, b: bigint): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function compareAscii(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Evaluates and sorts agency quotes side-by-side with deterministic total-order tie-breaking.
 * Enforces homogeneous headcount comparison so quotes cannot mislead buyers across mixed sizes.
 */
export function compareAgencyQuotes(
  quotesInput: readonly AgencyQuoteInput[],
  options: {
    sortKey?: QuoteComparisonSortKey;
    referenceNowIso?: string | null;
  } = {}
): QuoteComparisonMatrix {
  const sortKey: QuoteComparisonSortKey = options.sortKey ?? 'TOTAL_PAYABLE_ASC';
  if (
    sortKey !== 'TOTAL_PAYABLE_ASC' &&
    sortKey !== 'RELIABILITY_DESC' &&
    sortKey !== 'FILL_RATE_DESC'
  ) {
    throw new BuyerRebookValidationError('INVALID_SORT_KEY', `Unsupported sortKey: ${String(sortKey)}`);
  }

  if (!Array.isArray(quotesInput)) {
    throw new BuyerRebookValidationError('INVALID_QUOTES_ARRAY', 'quotes must be an array.');
  }

  const refNowMs =
    options.referenceNowIso && options.referenceNowIso.trim().length > 0
      ? parseIsoOrThrow(options.referenceNowIso, 'referenceNowIso')
      : null;

  if (quotesInput.length === 0) {
    return { sortKey, headcount: null, recommendedQuoteId: null, quotes: [] };
  }

  const seenQuoteIds = new Set<string>();
  let expectedHeadcount: number | null = null;

  const computed: ComputedAgencyQuote[] = quotesInput.map((raw) => {
    const quoteId = assertIdentifier(raw.quoteId, 'quoteId');
    if (seenQuoteIds.has(quoteId)) {
      throw new BuyerRebookValidationError('DUPLICATE_QUOTE_ID', `Duplicate quoteId: ${quoteId}`);
    }
    seenQuoteIds.add(quoteId);

    const agencyId = assertIdentifier(raw.agencyId, 'agencyId');
    const agencyDisplayName = assertCleanTextField(raw.agencyDisplayName, 'agencyDisplayName', 2, 80);
    const roleTitle = assertCleanTextField(raw.roleTitle, 'roleTitle', 2, 64);
    const zoneCode = assertCoarseZoneCode(raw.zoneCode);
    const fillRateBps = assertSafeBps(raw.fillRateBps, 'fillRateBps');
    const reliabilityScoreBps = assertSafeBps(raw.reliabilityScoreBps, 'reliabilityScoreBps');

    if (
      !Number.isSafeInteger(raw.verifiedFulfilledShifts) ||
      raw.verifiedFulfilledShifts < 0
    ) {
      throw new BuyerRebookValidationError(
        'INVALID_SHIFT_COUNT',
        'verifiedFulfilledShifts must be a non-negative integer.'
      );
    }

    const quotedMs = parseIsoOrThrow(raw.quotedAtIso, 'quotedAtIso');
    const expiresMs = parseIsoOrThrow(raw.expiresAtIso, 'expiresAtIso');
    if (expiresMs <= quotedMs) {
      throw new BuyerRebookValidationError(
        'INVALID_QUOTE_WINDOW',
        'expiresAtIso must be strictly after quotedAtIso.'
      );
    }

    const breakdown = computeQuoteBreakdownPaise(raw);
    if (expectedHeadcount === null) {
      expectedHeadcount = breakdown.headcount;
    } else if (breakdown.headcount !== expectedHeadcount) {
      throw new BuyerRebookValidationError(
        'MIXED_HEADCOUNT_COMPARISON',
        `All compared quotes must share the same headcount (${expectedHeadcount} vs ${breakdown.headcount}).`
      );
    }

    let eligibleForRebook = raw.status === 'ACTIVE';
    let ineligibleReason: string | null = null;
    if (raw.status !== 'ACTIVE') {
      ineligibleReason = `Quote status is ${raw.status}.`;
    } else if (refNowMs !== null && refNowMs >= expiresMs) {
      eligibleForRebook = false;
      ineligibleReason = 'Quote validity window has expired.';
    }

    return {
      quoteId,
      agencyId,
      agencyDisplayName,
      roleTitle,
      zoneCode,
      status: raw.status,
      eligibleForRebook,
      ineligibleReason,
      fillRateBps,
      reliabilityScoreBps,
      verifiedFulfilledShifts: raw.verifiedFulfilledShifts,
      quotedAtIso: raw.quotedAtIso,
      expiresAtIso: raw.expiresAtIso,
      breakdown,
      perWorkerFormattedInr: formatBigIntPaiseInr(breakdown.perWorkerAllInBeforeGstPaise),
      grandTotalFormattedInr: formatBigIntPaiseInr(breakdown.grandTotalPayablePaise),
    };
  });

  const sorted = [...computed].sort((a, b) => {
    // 1. Eligible quotes always rank before expired/withdrawn quotes
    if (a.eligibleForRebook !== b.eligibleForRebook) {
      return a.eligibleForRebook ? -1 : 1;
    }

    // 2. Primary objective
    if (sortKey === 'TOTAL_PAYABLE_ASC') {
      const priceCmp = compareBigIntAsc(
        a.breakdown.grandTotalPayablePaise,
        b.breakdown.grandTotalPayablePaise
      );
      if (priceCmp !== 0) return priceCmp;
      if (a.reliabilityScoreBps !== b.reliabilityScoreBps) {
        return b.reliabilityScoreBps - a.reliabilityScoreBps;
      }
      if (a.fillRateBps !== b.fillRateBps) {
        return b.fillRateBps - a.fillRateBps;
      }
    } else if (sortKey === 'RELIABILITY_DESC') {
      if (a.reliabilityScoreBps !== b.reliabilityScoreBps) {
        return b.reliabilityScoreBps - a.reliabilityScoreBps;
      }
      const priceCmp = compareBigIntAsc(
        a.breakdown.grandTotalPayablePaise,
        b.breakdown.grandTotalPayablePaise
      );
      if (priceCmp !== 0) return priceCmp;
      if (a.fillRateBps !== b.fillRateBps) {
        return b.fillRateBps - a.fillRateBps;
      }
    } else {
      if (a.fillRateBps !== b.fillRateBps) {
        return b.fillRateBps - a.fillRateBps;
      }
      if (a.reliabilityScoreBps !== b.reliabilityScoreBps) {
        return b.reliabilityScoreBps - a.reliabilityScoreBps;
      }
      const priceCmp = compareBigIntAsc(
        a.breakdown.grandTotalPayablePaise,
        b.breakdown.grandTotalPayablePaise
      );
      if (priceCmp !== 0) return priceCmp;
    }

    // 3. Deterministic tie-breakers
    if (a.verifiedFulfilledShifts !== b.verifiedFulfilledShifts) {
      return b.verifiedFulfilledShifts - a.verifiedFulfilledShifts;
    }
    const agencyCmp = compareAscii(a.agencyId, b.agencyId);
    if (agencyCmp !== 0) return agencyCmp;
    return compareAscii(a.quoteId, b.quoteId);
  });

  const recommended = sorted.find((q) => q.eligibleForRebook) ?? null;

  return {
    sortKey,
    headcount: expectedHeadcount,
    recommendedQuoteId: recommended ? recommended.quoteId : null,
    quotes: sorted,
  };
}

/**
 * Generates a 128+ bit CSPRNG idempotency key (`rebook_<hex>`) for double-submit protection.
 * Fails closed if Web Crypto CSPRNG is absent.
 */
export function generateRebookIdempotencyKey(byteLength = 16): string {
  if (!Number.isSafeInteger(byteLength) || byteLength < 16 || byteLength > 32) {
    throw new BuyerRebookValidationError(
      'INVALID_KEY_ENTROPY',
      'byteLength must be an integer between 16 and 32 bytes.'
    );
  }
  const webCrypto = globalThis.crypto;
  if (!webCrypto || typeof webCrypto.getRandomValues !== 'function') {
    throw new BuyerRebookValidationError(
      'CSPRNG_UNAVAILABLE',
      'crypto.getRandomValues is required for quick-rebook idempotency keys.'
    );
  }
  const bytes = new Uint8Array(byteLength);
  webCrypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return `rebook_${hex}`;
}

/**
 * Serializes BigInt paise totals as exact base-10 strings so wire JSON never loses precision.
 */
export function serializePaiseTotalsForWire(
  breakdown: BigIntQuoteMonetaryBreakdown
): WireSerializableQuoteTotals {
  if (breakdown.workerFeePaise !== 0n) {
    throw new BuyerRebookValidationError(
      'ZERO_WORKER_FEE_VIOLATION',
      'workerFeePaise must equal 0n.'
    );
  }
  return {
    headcount: breakdown.headcount,
    perWorkerBaseWagePaise: breakdown.perWorkerBaseWagePaise.toString(10),
    perWorkerAgencyMarkupPaise: breakdown.perWorkerAgencyMarkupPaise.toString(10),
    perWorkerPlatformBuyerFeePaise: breakdown.perWorkerPlatformBuyerFeePaise.toString(10),
    workerFeePaise: '0',
    taxableSubtotalPaise: breakdown.taxableSubtotalPaise.toString(10),
    gstRateBps: breakdown.gstRateBps.toString(10),
    totalGstPaise: breakdown.totalGstPaise.toString(10),
    cgstPaise: breakdown.cgstPaise.toString(10),
    sgstPaise: breakdown.sgstPaise.toString(10),
    igstPaise: breakdown.igstPaise.toString(10),
    grandTotalPayablePaise: breakdown.grandTotalPayablePaise.toString(10),
  };
}

/**
 * Validates and assembles a quick-rebook request payload from a selected active quote.
 */
export function buildQuickRebookRequest(input: QuickRebookBuildInput): QuickRebookRequestPayload {
  const sourceBookingId = assertIdentifier(input.sourceBookingId, 'sourceBookingId');
  const buyerVenueId = assertIdentifier(input.buyerVenueId, 'buyerVenueId');
  const quoteId = assertIdentifier(input.selectedQuote.quoteId, 'selectedQuote.quoteId');
  const agencyId = assertIdentifier(input.selectedQuote.agencyId, 'selectedQuote.agencyId');
  const roleTitle = assertCleanTextField(input.selectedQuote.roleTitle, 'roleTitle', 2, 64);
  const zoneCode = assertCoarseZoneCode(input.selectedQuote.zoneCode);

  if (input.selectedQuote.status !== 'ACTIVE') {
    throw new BuyerRebookValidationError(
      'QUOTE_NOT_ACTIVE',
      `Cannot rebook from a ${input.selectedQuote.status} quote.`
    );
  }

  const quotedMs = parseIsoOrThrow(input.selectedQuote.quotedAtIso, 'selectedQuote.quotedAtIso');
  const expiresMs = parseIsoOrThrow(input.selectedQuote.expiresAtIso, 'selectedQuote.expiresAtIso');
  if (expiresMs <= quotedMs) {
    throw new BuyerRebookValidationError(
      'INVALID_QUOTE_WINDOW',
      'selectedQuote.expiresAtIso must be after quotedAtIso.'
    );
  }

  if (input.referenceNowIso && input.referenceNowIso.trim().length > 0) {
    const refNowMs = parseIsoOrThrow(input.referenceNowIso, 'referenceNowIso');
    if (refNowMs >= expiresMs) {
      throw new BuyerRebookValidationError(
        'QUOTE_EXPIRED',
        'Selected quote has expired; request a fresh agency quote before rebooking.'
      );
    }
  }

  const startMs = parseIsoOrThrow(input.shiftStartIso, 'shiftStartIso');
  const endMs = parseIsoOrThrow(input.shiftEndIso, 'shiftEndIso');
  if (endMs <= startMs) {
    throw new BuyerRebookValidationError(
      'INVALID_SHIFT_WINDOW',
      'shiftEndIso must be strictly after shiftStartIso.'
    );
  }

  const shiftNotes =
    input.shiftNotes !== undefined && input.shiftNotes.trim().length > 0
      ? assertCleanTextField(input.shiftNotes, 'shiftNotes', 1, 240)
      : '';

  const idempotencyKey =
    input.idempotencyKey !== undefined
      ? input.idempotencyKey.trim()
      : generateRebookIdempotencyKey();

  if (!IDEMPOTENCY_KEY_RE.test(idempotencyKey)) {
    throw new BuyerRebookValidationError(
      'INVALID_IDEMPOTENCY_KEY',
      'idempotencyKey must be formatted as rebook_<32..64 lowercase hex chars>.'
    );
  }

  const breakdown = computeQuoteBreakdownPaise(input.selectedQuote);
  const wireTotals = serializePaiseTotalsForWire(breakdown);

  return {
    idempotencyKey,
    sourceBookingId,
    buyerVenueId,
    selectedQuoteId: quoteId,
    agencyId,
    zoneCode,
    roleTitle,
    headcount: breakdown.headcount,
    shiftStartIso: input.shiftStartIso,
    shiftEndIso: input.shiftEndIso,
    shiftNotes,
    breakdown,
    wireTotals,
  };
}
