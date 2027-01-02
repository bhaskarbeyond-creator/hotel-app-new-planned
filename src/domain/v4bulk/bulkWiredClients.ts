/**
 * AtithiOps V4 — Bulk WIRED Expansion (CPO Ruling #015, cohort E1–E6)
 * Strict Zod-validated read clients for six already-mounted production destinations.
 *
 * Pure TypeScript · Zero React · Zero CSS · Zero mock fallbacks.
 *
 * Every client below targets a route that is ALREADY mounted and DB-backed in `server/`:
 *
 *   E1 buyer.invoices.payment-status  GET /api/v1/pending/buyer/invoices/payment-status
 *                                     (server/v4PendingBuyerApi.ts — gst_invoices +
 *                                      gst_adjustment_notes + finance_shift_closes LATERALs)
 *   E2 agency.settlements.summary     GET /api/v1/pending/agency/settlements/summary
 *                                     (server/v4PendingAgencyApi.ts — gst_invoices, keyset pair)
 *   E3 worker.earnings.overtime       GET /api/v1/wave-c-bindings/worker/earnings/overtime
 *                                     (server/waveCE2eApi.ts `reads` — finance_worker_pay_terms)
 *   E4 worker.earnings.history        GET /api/v1/wave-c-bindings/worker/earnings/history
 *                                     (server/waveCBatch2Api.ts readBatch2Metric — cohort k-anon)
 *   E5 agency.settlements.holds       GET /api/v1/wave-c-bindings/agency/settlements/holds
 *                                     (server/waveCBatch3Api.ts batch3ReadTable —
 *                                      wave_c_agency_hold_versions latest-version projection)
 *   E6 buyer.disputes.sla-status      GET /api/v1/wave-c-bindings/buyer/disputes/sla-status
 *                                     (server/waveCE2eApi.ts `reads` — dispute_cases.sla_due_at)
 *
 * Non-negotiable invariants enforced HERE (not merely documented):
 *   1. `z.strictObject` everywhere — an unexpected key in a live response is a hard
 *      INVALID_RESPONSE failure, never a silently ignored extra field.
 *   2. Money crosses the wire ONLY as a canonical base-10 unsigned integer string and is
 *      narrowed to `bigint` paise via `parseDecimalBigIntPaise`. No float, no Number().
 *   3. Worker fee is structurally pinned to the literal '0'. A non-zero worker fee — or the
 *      presence of any wallet-custody key — fails closed. `₹0 worker fee` / `NO_WORKER_WALLET`.
 *   4. Timestamps must be RFC3339 and must round-trip (mirrors `isValidIsoUtcTimestamp`).
 *   5. There is no `previewData`, no seeded array, and no catch that returns a plausible
 *      object. A failed read returns a typed failure union; the UI renders honest
 *      empty / error / 503 states from it.
 */

import * as z from 'zod/mini';
import {
  gm25RequestJson,
  parseDecimalBigIntPaise,
  type Gm25AdapterRequestContext,
  type Gm25ApiResult,
} from '../gm25/gm25HttpCore';

// ---------------------------------------------------------------------------
// Shared strict primitives
// ---------------------------------------------------------------------------

/** Canonical unsigned base-10 integer string: no sign, no float, no leading zeros, no exponent. */
const DECIMAL_UINT_RE = /^(?:0|[1-9]\d*)$/;
/** v4 UUID — every server identifier is a UUID in atithi_product_v1. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_TS_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:Z|[+-]\d{2}:?\d{2})$/;
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** GSTIN-adjacent reference surface only: never a raw bank/UPI/Aadhaar-shaped string. */
const INVOICE_REF_RE = /^[A-Z0-9][A-Z0-9\/_-]{3,40}$/;
const FY_CODE_RE = /^\d{2}-\d{2}$/;
const SAC_CODE_RE = /^\d{6}$/;
const ID_REF_RE = /^[A-Za-z0-9][A-Za-z0-9_.:\/-]{2,128}$/;

const decimalPaise = () => z.string().check(z.refine((s) => DECIMAL_UINT_RE.test(s), { error: 'not canonical unsigned paise' }));
const uuidField = () => z.string().check(z.refine((s) => UUID_RE.test(s), { error: 'not a uuid' }));
const dateOnly = () => z.string().check(z.refine((s) => DATE_ONLY_RE.test(s), { error: 'not YYYY-MM-DD' }));
const idRef = () => z.string().check(z.refine((s) => ID_REF_RE.test(s), { error: 'not an id ref' }));

/**
 * `TIMESTAMPTZ::text` from Postgres is `YYYY-MM-DD HH:MM:SS[.fff]+ZZ` (space separator, no `T`);
 * client-side values are ISO. Accept both wire forms, but require a real calendar instant
 * that round-trips — a fabricated or truncated string must not parse.
 */
function isRoundTrippingTimestamp(value: string): boolean {
  const normalized = ISO_TS_RE.test(value)
    ? value
    : /^\d{4}-\d{2}-\d{2}[ ]\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})$/.test(value)
      ? `${value.slice(0, 10)}T${value.slice(11)}`
      : '';
  if (!normalized) return false;
  const ms = Date.parse(normalized);
  if (!Number.isFinite(ms)) return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(normalized);
  if (!m) return false;
  const d = new Date(ms);
  return (
    d.getUTCFullYear() === Number(m[1]) &&
    d.getUTCMonth() + 1 === Number(m[2]) &&
    d.getUTCDate() === Number(m[3]) &&
    d.getUTCHours() === Number(m[4]) &&
    d.getUTCMinutes() === Number(m[5]) &&
    d.getUTCSeconds() === Number(m[6])
  );
}

const timestampField = () =>
  z.string().check(z.refine(isRoundTrippingTimestamp, { error: 'not a round-tripping RFC3339 instant' }));

/** Keyset cursor: opaque server-issued string, bounded so a hostile payload cannot balloon memory. */
const cursorField = () => z.string().check(z.refine((s) => s.length >= 1 && s.length <= 2048, { error: 'bad cursor' }));
const nullableCursor = () => z.nullable(cursorField());
const smallLimit = () => z.number().check(z.int(), z.minimum(1), z.maximum(100));

/** Fail closed on any wallet-custody key anywhere in a payload (NO_WORKER_WALLET). */
const FORBIDDEN_WALLET_KEY_RE = /wallet|stored_?value|prepaid_?balance|balance_?avail/i;
function hasNoWalletCustodyKey(record: Record<string, unknown>): boolean {
  return Object.keys(record).every((key) => !FORBIDDEN_WALLET_KEY_RE.test(key));
}

/** Structural ₹0 worker-fee pin: the literal '0', never "0.00", never a number, never a negative. */
const zeroFeeLiteral = () => z.literal('0');



// ---------------------------------------------------------------------------
// Result plumbing
// ---------------------------------------------------------------------------

export type BulkWiredRoute =
  | 'buyer.invoices.payment-status'
  | 'agency.settlements.summary'
  | 'worker.earnings.overtime'
  | 'worker.earnings.history'
  | 'agency.settlements.holds'
  | 'buyer.disputes.sla-status';

/** Route is the single source of truth — the UI can never request an unwired path. */
export const BULK_WIRED_ROUTES: Readonly<Record<BulkWiredRoute, string>> = Object.freeze({
  'buyer.invoices.payment-status': '/api/v1/pending/buyer/invoices/payment-status',
  'agency.settlements.summary': '/api/v1/pending/agency/settlements/summary',
  'worker.earnings.overtime': '/api/v1/wave-c-bindings/worker/earnings/overtime',
  'worker.earnings.history': '/api/v1/wave-c-bindings/worker/earnings/history',
  'agency.settlements.holds': '/api/v1/wave-c-bindings/agency/settlements/holds',
  'buyer.disputes.sla-status': '/api/v1/wave-c-bindings/buyer/disputes/sla-status',
});

export const BULK_WIRED_SURFACE: Readonly<Record<BulkWiredRoute, 'BUYER' | 'AGENCY' | 'WORKER'>> = Object.freeze({
  'buyer.invoices.payment-status': 'BUYER',
  'agency.settlements.summary': 'AGENCY',
  'worker.earnings.overtime': 'WORKER',
  'worker.earnings.history': 'WORKER',
  'agency.settlements.holds': 'AGENCY',
  'buyer.disputes.sla-status': 'BUYER',
});

export interface BulkWiredListParams {
  readonly limit?: number;
  readonly cursor?: string | null;
}

/**
 * Structural view of a `zod/mini` schema's `safeParse` contract. Declared locally because
 * `zod/mini` intentionally does not re-export a `ZodType` alias.
 */
interface StrictSchema<Output> {
  safeParse(data: unknown): { success: true; data: Output } | { success: false; error?: unknown };
}

type Validator<T> = (raw: unknown) =>
  | { ok: true; data: T }
  | { ok: false; code: string; message: string };

/**
 * Every one of the six mounted routes answers `{ ok: true, data: ... }`.
 * Anything else — including a bare array, `ok:false`, or a 200 with a mutated envelope —
 * is INVALID_RESPONSE. There is no fallback value.
 */
function envelopeValidator<T>(dataSchema: StrictSchema<T>, label: string): Validator<T> {
  const reject = (message: string) => ({ ok: false as const, code: 'INVALID_RESPONSE', message });
  return (raw: unknown) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return reject(`${label}: non-object envelope`);
    const envelope = raw as Record<string, unknown>;
    if (!hasNoWalletCustodyKey(envelope)) return reject(`${label}: wallet custody key rejected`);
    if (envelope.ok !== true) return reject(`${label}: envelope not ok`);
    const parsed = dataSchema.safeParse(envelope.data);
    return parsed.success ? { ok: true, data: parsed.data } : reject(`${label}: ${firstIssue(parsed.error)}`);
  };
}

function firstIssue(error: unknown): string {
  if (!error || typeof error !== 'object') return 'schema violation';
  const issues = (error as { issues?: unknown }).issues;
  if (!Array.isArray(issues) || issues.length === 0) return 'schema violation';
  const first = issues[0] as { path?: unknown[]; message?: string };
  const path = Array.isArray(first.path) ? first.path.join('.') : '';
  return path ? `${path}: ${first.message ?? 'invalid'}` : first.message ?? 'schema violation';
}

function buildPath(route: BulkWiredRoute, params?: BulkWiredListParams): string {
  const base = BULK_WIRED_ROUTES[route];
  const query = new URLSearchParams();
  if (typeof params?.limit === 'number') query.set('limit', String(params.limit));
  if (params?.cursor) query.set('cursor', params.cursor);
  const qs = query.toString();
  return qs ? `${base}?${qs}` : base;
}

function request<T>(route: BulkWiredRoute, context: Gm25AdapterRequestContext, validate: Validator<T>, params?: BulkWiredListParams) {
  return gm25RequestJson<T>({ method: 'GET', path: buildPath(route, params), context, validateResponse: validate });
}

// ---------------------------------------------------------------------------
// E1 — buyer.invoices.payment-status
// ---------------------------------------------------------------------------

/**
 * `paymentStatus` is pinned to 'UNKNOWN' by the server on purpose ("Finance close is not bank
 * settlement evidence"). The client refuses any other value rather than inventing a settled state.
 */
export const buyerInvoicePaymentStatusRowSchema = z.strictObject({
  invoiceId: uuidField(),
  bookingId: z.nullable(uuidField()),
  propertyId: z.nullable(uuidField()),
  invoiceNumber: z.string().check(z.refine((s) => INVOICE_REF_RE.test(s), { error: 'bad invoice reference' })),
  fyCode: z.string().check(z.refine((s) => FY_CODE_RE.test(s), { error: 'bad FY code' })),
  sacCode: z.string().check(z.refine((s) => SAC_CODE_RE.test(s), { error: 'bad SAC code' })),
  taxable_paise: decimalPaise(),
  gst_paise: decimalPaise(),
  total_paise: decimalPaise(),
  credit_note_paise: decimalPaise(),
  debit_note_paise: decimalPaise(),
  issueDate: timestampField(),
  paymentStatus: z.literal('UNKNOWN'),
  closeStatus: z.nullable(z.string().check(z.refine((s) => /^[A-Z][A-Z0-9_]{1,32}$/.test(s), { error: 'bad close status' }))),
  createdAt: timestampField(),
});
export type BuyerInvoicePaymentStatusRow = z.infer<typeof buyerInvoicePaymentStatusRowSchema>;

const buyerInvoicePaymentStatusDataSchema = z.strictObject({
  screenKey: z.literal('buyer.invoices.payment-status'),
  limit: smallLimit(),
  hasMore: z.boolean(),
  nextCursor: nullableCursor(),
  items: z.array(buyerInvoicePaymentStatusRowSchema).check(z.refine((rows) => rows.length <= 100, { error: 'oversized page' })),
});
const buyerInvoicePaymentStatusEnvelope = buyerInvoicePaymentStatusDataSchema.check(
  z.refine((row) => hasNoWalletCustodyKey(row as unknown as Record<string, unknown>), { error: 'wallet custody key rejected' })
);

export function fetchBuyerInvoicePaymentStatus(
  context: Gm25AdapterRequestContext,
  params?: BulkWiredListParams
): Promise<Gm25ApiResult<z.infer<typeof buyerInvoicePaymentStatusEnvelope>>> {
  return request(
    'buyer.invoices.payment-status',
    context,
    envelopeValidator(buyerInvoicePaymentStatusEnvelope, 'buyer.invoices.payment-status'),
    params
  );
}

// ---------------------------------------------------------------------------
// E2 — agency.settlements.summary
// ---------------------------------------------------------------------------

export const agencySettlementSummaryRowSchema = z.strictObject({
  id: uuidField(),
  tenantId: uuidField(),
  bookingId: z.nullable(uuidField()),
  orgUserId: uuidField(),
  fyCode: z.string().check(z.refine((s) => FY_CODE_RE.test(s), { error: 'bad FY code' })),
  invoiceNumber: z.string().check(z.refine((s) => INVOICE_REF_RE.test(s), { error: 'bad invoice reference' })),
  taxablePaise: decimalPaise(),
  gstPaise: decimalPaise(),
  totalPaise: decimalPaise(),
  // ₹0 worker fee, pinned structurally.
  workerFeePaise: zeroFeeLiteral(),
  sacCode: z.string().check(z.refine((s) => SAC_CODE_RE.test(s), { error: 'bad SAC code' })),
  issueDate: timestampField(),
  createdAt: timestampField(),
});
export type AgencySettlementSummaryRow = z.infer<typeof agencySettlementSummaryRowSchema>;

export const agencySettlementSummaryEnvelopeSchema = z.strictObject({
  destinationId: z.literal('agency.settlements.summary'),
  currency: z.literal('INR'),
  workerFeePaise: zeroFeeLiteral(),
  summary: z.strictObject({
    batchCount: z.number().check(z.int(), z.minimum(0), z.maximum(100)),
    taxablePaiseTotal: decimalPaise(),
    gstPaiseTotal: decimalPaise(),
    grossPaiseTotal: decimalPaise(),
    workerFeePaiseTotal: zeroFeeLiteral(),
  }),
  items: z.array(agencySettlementSummaryRowSchema).check(z.refine((rows) => rows.length <= 100, { error: 'oversized page' })),
  hasMore: z.boolean(),
  nextCursor: nullableCursor(),
}).check(
  z.refine((data) => hasNoWalletCustodyKey(data as unknown as Record<string, unknown>), {
    error: 'wallet custody key rejected',
  })
);
export type AgencySettlementSummaryEnvelope = z.infer<typeof agencySettlementSummaryEnvelopeSchema>;

export function fetchAgencySettlementsSummary(
  context: Gm25AdapterRequestContext,
  params?: BulkWiredListParams
): Promise<Gm25ApiResult<AgencySettlementSummaryEnvelope>> {
  return request(
    'agency.settlements.summary',
    context,
    envelopeValidator(agencySettlementSummaryEnvelopeSchema, 'agency.settlements.summary'),
    params
  );
}

// ---------------------------------------------------------------------------
// E3 / E5 / E6 — wave-c-bindings `table` shell: { items, nextCursor }
// ---------------------------------------------------------------------------

/**
 * Wave C table rows are already narrowed server-side by `parseRow(contract.fields, row)`, which
 * drops unknown keys. `z.strictObject` is therefore the correct client-side contract: it asserts
 * the contract's exact field set rather than tolerating drift.
 *
 * The mounted table handler pages at `LIMIT 26` and returns at most 25 rows, so an
 * oversized page is treated as a contract violation rather than accepted.
 */
const tableNextCursor = z.nullable(idRef());
const tablePageSize = z.refine((rows: unknown) => Array.isArray(rows) && rows.length <= 25, {
  error: 'oversized page (max 25)',
});

/** `amount_paise` is optional on the wire: the contract marks it `paise` only for overtime. */
const optionalDecimalPaise = () => z.optional(decimalPaise());
const versionField = () => z.optional(z.number().check(z.int(), z.minimum(1), z.maximum(1_000_000)));
const statusToken = () => z.string().check(z.refine((s) => /^[A-Z][A-Z0-9_]{1,40}$/.test(s), { error: 'bad status token' }));

export const workerOvertimeRowSchema = z.strictObject({
  recordRef: idRef(),
  overtime_status: statusToken(),
  updatedAt: timestampField(),
  amount_paise: optionalDecimalPaise(),
});
export type WorkerOvertimeRow = z.infer<typeof workerOvertimeRowSchema>;

export const agencySettlementHoldRowSchema = z.strictObject({
  recordRef: idRef(),
  holds_status: statusToken(),
  updatedAt: timestampField(),
  amount_paise: optionalDecimalPaise(),
  version: versionField(),
  invoiceRef: z.optional(idRef()),
});
export type AgencySettlementHoldRow = z.infer<typeof agencySettlementHoldRowSchema>;

export const buyerDisputeSlaRowSchema = z.strictObject({
  recordRef: idRef(),
  sla_status_status: z.enum(['WITHIN_SLA', 'OVERDUE', 'CLOSED']),
  updatedAt: timestampField(),
});
export type BuyerDisputeSlaRow = z.infer<typeof buyerDisputeSlaRowSchema>;

export const workerOvertimePageSchema = z.strictObject({
  items: z.array(workerOvertimeRowSchema).check(tablePageSize),
  nextCursor: tableNextCursor,
});
export const agencySettlementHoldsPageSchema = z.strictObject({
  items: z.array(agencySettlementHoldRowSchema).check(tablePageSize),
  nextCursor: tableNextCursor,
});
export const buyerDisputeSlaPageSchema = z.strictObject({
  items: z.array(buyerDisputeSlaRowSchema).check(tablePageSize),
  nextCursor: tableNextCursor,
});

export type WorkerOvertimePage = z.infer<typeof workerOvertimePageSchema>;
export type AgencySettlementHoldsPage = z.infer<typeof agencySettlementHoldsPageSchema>;
export type BuyerDisputeSlaPage = z.infer<typeof buyerDisputeSlaPageSchema>;

export function fetchWorkerEarningsOvertime(
  context: Gm25AdapterRequestContext,
  params?: BulkWiredListParams
): Promise<Gm25ApiResult<WorkerOvertimePage>> {
  return request(
    'worker.earnings.overtime',
    context,
    envelopeValidator(workerOvertimePageSchema, 'worker.earnings.overtime'),
    params
  );
}

export function fetchAgencySettlementsHolds(
  context: Gm25AdapterRequestContext,
  params?: BulkWiredListParams
): Promise<Gm25ApiResult<AgencySettlementHoldsPage>> {
  return request(
    'agency.settlements.holds',
    context,
    envelopeValidator(agencySettlementHoldsPageSchema, 'agency.settlements.holds'),
    params
  );
}

export function fetchBuyerDisputesSlaStatus(
  context: Gm25AdapterRequestContext,
  params?: BulkWiredListParams
): Promise<Gm25ApiResult<BuyerDisputeSlaPage>> {
  return request(
    'buyer.disputes.sla-status',
    context,
    envelopeValidator(buyerDisputeSlaPageSchema, 'buyer.disputes.sla-status'),
    params
  );
}

// ---------------------------------------------------------------------------
// E4 — wave-c-bindings `metric` shell (k-anonymity banded, never raw counts)
// ---------------------------------------------------------------------------

/** Mirrors `metricBand` in src/domain/waveCBindingsClient.ts — the server cannot emit a band outside this set. */
export const metricBandSchema = z.enum([
  'UNKNOWN',
  'SUPPRESSED',
  '5-9',
  '10-19',
  '20+',
  'AVAILABLE',
  '0-24%',
  '25-49%',
  '50-74%',
  '75-100%',
  'INR_LT_10K',
  'INR_10K_100K',
  'INR_100K_1M',
  'INR_GE_1M',
]);
export type MetricBand = z.infer<typeof metricBandSchema>;

export const workerEarningsHistoryMetricSchema = z.strictObject({
  band: metricBandSchema,
  asOf: timestampField(),
  buckets: z.optional(
    z.array(
      z.strictObject({
        label: z.string().check(z.refine((s) => /^[A-Z0-9_-]{2,48}$/.test(s), { error: 'bad bucket label' })),
        band: metricBandSchema,
      })
    ).check(z.refine((b) => b.length <= 100, { error: 'oversized bucket set' }))
  ),
});
export type WorkerEarningsHistoryMetric = z.infer<typeof workerEarningsHistoryMetricSchema>;

export function fetchWorkerEarningsHistory(
  context: Gm25AdapterRequestContext
): Promise<Gm25ApiResult<WorkerEarningsHistoryMetric>> {
  return request(
    'worker.earnings.history',
    context,
    envelopeValidator(workerEarningsHistoryMetricSchema, 'worker.earnings.history')
  );
}

// ---------------------------------------------------------------------------
// BigInt paise helpers (presentation never mutates the wire value)
// ---------------------------------------------------------------------------

export interface PaiseParseFailure {
  readonly ok: false;
  readonly reason: string;
}
export interface PaiseParseSuccess {
  readonly ok: true;
  readonly paise: bigint;
}
export type PaiseParseResult = PaiseParseFailure | PaiseParseSuccess;

/** Strict decimal-string → bigint paise. Never `Number()`, never `parseFloat`. */
export function toBigIntPaise(raw: string, fieldName: string): PaiseParseResult {
  const parsed = parseDecimalBigIntPaise(raw, fieldName);
  if (!parsed.ok) return { ok: false, reason: parsed.error };
  return { ok: true, paise: parsed.value };
}

/**
 * ₹ rendering from bigint paise only. Indian digit grouping is applied to the whole-rupee part;
 * the two paise digits are always shown so a reader can never mistake ₹1,000 for ₹1,000.50.
 */
export function formatInrFromPaise(paise: bigint, locale: string): string {
  if (paise < 0n) return '—';
  const whole = paise / 100n;
  const fraction = (paise % 100n).toString().padStart(2, '0');
  const grouped = new Intl.NumberFormat(`${locale}-IN`, { maximumFractionDigits: 0, useGrouping: true }).format(whole);
  return `₹${grouped}.${fraction}`;
}

/** Summation in bigint so a large invoice page cannot silently lose precision. */
export function sumPaise(values: readonly bigint[]): bigint {
  return values.reduce((acc, value) => acc + value, 0n);
}

/**
 * Honest settlement read for the buyer invoice page: finance close status is NOT bank evidence,
 * so this never claims SETTLED. It only narrows what the server actually told us.
 */
export function describeBuyerInvoiceClearance(row: BuyerInvoicePaymentStatusRow): {
  readonly tone: 'neutral' | 'warning' | 'positive';
  readonly code: 'AWAITING_FINANCE_CLOSE' | 'FINANCE_CLOSED' | 'FINANCE_REJECTED';
} {
  if (row.closeStatus === 'APPROVED') return { tone: 'positive', code: 'FINANCE_CLOSED' };
  if (row.closeStatus === 'REJECTED') return { tone: 'warning', code: 'FINANCE_REJECTED' };
  return { tone: 'neutral', code: 'AWAITING_FINANCE_CLOSE' };
}
