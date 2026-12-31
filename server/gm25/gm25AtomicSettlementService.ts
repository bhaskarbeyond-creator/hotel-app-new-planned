/**
 * AtithiOps V4 — GM25 Atomic Settlement & Historical UTR Service
 *
 * Closes two-table UTR atomicity gaps & PostgreSQL 25P02 aborted-tx poisoning:
 *   - Runs webhook receipt (`public.gm25_tax_reconciliation_webhooks`), settlement ledger
 *     (`public.gm25_tax_reconciliations`), and historical UTR archive (`public.gm25_historical_utrs`)
 *     inside ONE shared atomic PostgreSQL transaction on a single checked-out client:
 *       BEGIN -> SELECT set_config('app.tenant_id', $1, true)
 *       -> SAVEPOINT -> INSERTs -> RELEASE SAVEPOINT -> COMMIT
 *   - Recovers cleanly from PG SQLSTATE 23505 (`unique_violation`) via
 *     `ROLLBACK TO SAVEPOINT` + `RELEASE SAVEPOINT` so the transaction never
 *     enters/stays in `25P02` aborted state when querying the duplicate UTR record.
 *   - Enforces FORCE RLS tenant binding, strict `worker_fee_paise = '0'`,
 *     exact BigInt / integer-decimal-string paise math, strictly parameterized `$1..$N`
 *     queries, optional EPFO verification digest hook, and guaranteed `client.release()`
 *     in `finally` (never `COMMIT` after a thrown error).
 */

import { createHash } from 'node:crypto';
import type { ParameterizedSqlQuery, QueryResult, SqlBindPrimitive } from './gm25PgStoreInterfaces';

export type SettlementProvider = 'RAZORPAY' | 'CASHFREE' | 'BANK_WEBHOOK';
export type TaxSupplyType = 'INTRA_STATE' | 'INTER_STATE';
export type SettlementReconciliationStatus =
  | 'PENDING_PROVIDER_CONFIRMATION'
  | 'SETTLED'
  | 'DISPUTED';

export type PaiseInput = bigint | string;

export interface AtomicPoolClient {
  query<TRow = Record<string, unknown>>(
    textOrQuery: string | ParameterizedSqlQuery,
    values?: ReadonlyArray<SqlBindPrimitive>
  ): Promise<QueryResult<TRow>>;
  release(err?: Error | boolean): void;
}

export interface AtomicQueryablePool {
  connect(): Promise<AtomicPoolClient>;
}

export interface OptionalEpfoDigestHook {
  verifyDigest(input: {
    readonly tenantId: string;
    readonly bookingId: string;
    readonly settlementId: string;
    readonly epfoVerificationDigest?: string;
  }): Promise<{ readonly verified: boolean; readonly digest?: string; readonly code?: string }>;
}

export interface Gm25AtomicSettlementInput {
  readonly tenantId: string;
  readonly bookingId: string;
  readonly settlementId: string;
  readonly webhookId: string;
  readonly provider: SettlementProvider;
  readonly eventType: string;
  readonly utrReference: string;
  readonly idempotencyKey: string;
  readonly taxSupplyType: TaxSupplyType;
  readonly baseAmountPaise: PaiseInput;
  readonly cgstPaise: PaiseInput;
  readonly sgstPaise: PaiseInput;
  readonly igstPaise: PaiseInput;
  readonly tdsPaise: PaiseInput;
  readonly netPayablePaise: PaiseInput;
  readonly workerFeePaise: PaiseInput;
  readonly payloadSha256: string;
  readonly receivedAtIso: string;
  readonly reconciliationStatus?: SettlementReconciliationStatus;
  readonly role?: 'app_runtime';
  readonly epfoVerificationDigest?: string;
}

export interface Gm25AtomicSettlementDependencies {
  readonly pool: AtomicQueryablePool;
  readonly epfoDigestHook?: OptionalEpfoDigestHook;
}

export interface Gm25AtomicSettlementCommittedResult {
  readonly ok: true;
  readonly outcome: 'COMMITTED';
  readonly tenantId: string;
  readonly settlementId: string;
  readonly webhookId: string;
  readonly utrReference: string;
  readonly idempotencyKey: string;
  readonly baseAmountPaise: string;
  readonly cgstPaise: string;
  readonly sgstPaise: string;
  readonly igstPaise: string;
  readonly tdsPaise: string;
  readonly netPayablePaise: string;
  readonly workerFeePaise: '0';
  readonly epfoVerificationDigest: string | null;
  readonly receiptSha256: string;
}

export interface Gm25AtomicSettlementDuplicateResult {
  readonly ok: true;
  readonly outcome: 'DUPLICATE_UTR';
  readonly tenantId: string;
  readonly utrReference: string;
  readonly idempotencyKey: string;
  readonly existingWebhookId: string | null;
  readonly existingSettlementId: string | null;
  readonly existingHistoricalUtrPresent: boolean;
  readonly recoveredFrom23505: boolean;
  readonly workerFeePaise: '0';
}

export type Gm25AtomicSettlementResult =
  | Gm25AtomicSettlementCommittedResult
  | Gm25AtomicSettlementDuplicateResult;

export type Gm25AtomicSettlementErrorCode =
  | 'INVALID_TENANT_ID'
  | 'INVALID_INPUT'
  | 'INVALID_PAISE_AMOUNT'
  | 'WORKER_FEE_FORBIDDEN'
  | 'GST_TDS_MATH_MISMATCH'
  | 'INVALID_HASH'
  | 'INVALID_TIMESTAMP'
  | 'EPFO_DIGEST_REJECTED'
  | 'UNMASKED_PII_REJECTED'
  | 'DB_TRANSACTION_FAILED';

export class Gm25AtomicSettlementError extends Error {
  readonly code: Gm25AtomicSettlementErrorCode;
  readonly sqlState?: string;

  constructor(code: Gm25AtomicSettlementErrorCode, message: string, sqlState?: string) {
    super(message);
    this.name = 'Gm25AtomicSettlementError';
    this.code = code;
    this.sqlState = sqlState;
  }
}

const STRICT_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const UNSIGNED_DECIMAL_INT_REGEX = /^\d{1,20}$/;
const ISO_TS_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const RAW_12_DIGIT_REGEX = /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}\b|\b\d{12}\b/;
const RAW_PAN_REGEX = /\b[A-Z]{5}\d{4}[A-Z]\b/i;
const RAW_MOBILE_REGEX = /(?:\+91[-\s]?)?[6-9]\d{9}\b/;

const SAVEPOINT_NAME = 'sp_gm25_atomic_settlement';

function assertTenantUuid(value: unknown): string {
  if (typeof value !== 'string' || !STRICT_UUID_REGEX.test(value.trim())) {
    throw new Gm25AtomicSettlementError(
      'INVALID_TENANT_ID',
      'Mandatory tenantId must be a valid RFC-4122/9562 UUID before BEGIN'
    );
  }
  return value.trim().toLowerCase();
}

function assertNonEmptyText(value: unknown, fieldName: string, maxLen = 160): string {
  if (typeof value !== 'string') {
    throw new Gm25AtomicSettlementError('INVALID_INPUT', `${fieldName} must be a non-empty string`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLen) {
    throw new Gm25AtomicSettlementError(
      'INVALID_INPUT',
      `${fieldName} must be between 1 and ${maxLen} characters`
    );
  }
  if (trimmed.includes('\u0000')) {
    throw new Gm25AtomicSettlementError('INVALID_INPUT', `${fieldName} contains forbidden NUL byte`);
  }
  if (
    RAW_12_DIGIT_REGEX.test(trimmed) ||
    RAW_PAN_REGEX.test(trimmed) ||
    RAW_MOBILE_REGEX.test(trimmed)
  ) {
    throw new Gm25AtomicSettlementError(
      'UNMASKED_PII_REJECTED',
      `${fieldName} must not contain raw Aadhaar, PAN, or Indian mobile numbers`
    );
  }
  return trimmed;
}

function assertSha256Hex(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || !SHA256_HEX_REGEX.test(value.trim().toLowerCase())) {
    throw new Gm25AtomicSettlementError(
      'INVALID_HASH',
      `${fieldName} must be a 64-character lowercase SHA-256 hex digest`
    );
  }
  return value.trim().toLowerCase();
}

function assertIsoTimestamp(value: unknown, fieldName: string): string {
  if (typeof value !== 'string') {
    throw new Gm25AtomicSettlementError('INVALID_TIMESTAMP', `${fieldName} must be an ISO-8601 string`);
  }
  const trimmed = value.trim();
  if (!ISO_TS_REGEX.test(trimmed) || !globalThis.Number.isFinite(Date.parse(trimmed))) {
    throw new Gm25AtomicSettlementError(
      'INVALID_TIMESTAMP',
      `${fieldName} must be a valid ISO-8601 timestamp with timezone`
    );
  }
  return trimmed;
}

/**
 * Parses an exact unsigned integer paise value from `bigint` or decimal-integer string only.
 * Rejects JS Number, floats, negative numbers, and scientific notation fail-closed.
 */
export function parseUnsignedPaiseBigInt(value: unknown, fieldName: string): bigint {
  if (typeof value === 'bigint') {
    if (value < 0n) {
      throw new Gm25AtomicSettlementError(
        'INVALID_PAISE_AMOUNT',
        `${fieldName} cannot be negative`
      );
    }
    return value;
  }
  if (typeof value === 'string') {
    if (!UNSIGNED_DECIMAL_INT_REGEX.test(value)) {
      throw new Gm25AtomicSettlementError(
        'INVALID_PAISE_AMOUNT',
        `${fieldName} must be an exact non-negative decimal integer string (no spaces, floats, or exponents)`
      );
    }
    return BigInt(value);
  }
  throw new Gm25AtomicSettlementError(
    'INVALID_PAISE_AMOUNT',
    `${fieldName} must be a bigint or decimal integer string (JS Number rejected)`
  );
}

function assertZeroWorkerFee(value: unknown): '0' {
  let fee: bigint;
  try {
    fee = parseUnsignedPaiseBigInt(value, 'workerFeePaise');
  } catch {
    throw new Gm25AtomicSettlementError(
      'WORKER_FEE_FORBIDDEN',
      'Zero worker fee invariant violated: workerFeePaise must strictly equal 0n or "0"'
    );
  }
  if (fee !== 0n) {
    throw new Gm25AtomicSettlementError(
      'WORKER_FEE_FORBIDDEN',
      'Zero worker fee invariant violated: workerFeePaise must strictly equal 0n or "0"'
    );
  }
  return '0';
}

function assertParameterizedPlaceholders(text: string, values: ReadonlyArray<SqlBindPrimitive>): void {
  const matches = Array.from(text.matchAll(/\$(\d+)/g)).map((m) => parseInt(m[1], 10));
  const unique = Array.from(new Set(matches)).sort((a, b) => a - b);
  if (unique.length !== values.length) {
    throw new Gm25AtomicSettlementError(
      'INVALID_INPUT',
      `SQL placeholder count (${unique.length}) does not match bind values (${values.length})`
    );
  }
  for (let i = 0; i < unique.length; i += 1) {
    if (unique[i] !== i + 1) {
      throw new Gm25AtomicSettlementError(
        'INVALID_INPUT',
        `Non-contiguous SQL placeholder $${unique[i]} at index ${i}`
      );
    }
  }
}

function buildQuery(text: string, values: ReadonlyArray<SqlBindPrimitive>): ParameterizedSqlQuery {
  const trimmed = text.trim();
  assertParameterizedPlaceholders(trimmed, values);
  return Object.freeze({
    text: trimmed,
    values: Object.freeze([...values]),
  });
}

function extractPgSqlState(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const record = err as Record<string, unknown>;
  if (typeof record.code === 'string' && /^[0-9A-Z]{5}$/i.test(record.code)) {
    return record.code.toUpperCase();
  }
  return undefined;
}

export function buildInsertSettlementWebhookSql(params: {
  readonly tenantId: string;
  readonly webhookId: string;
  readonly settlementId: string;
  readonly provider: SettlementProvider;
  readonly eventType: string;
  readonly utrReference: string;
  readonly idempotencyKey: string;
  readonly amountPaise: string;
  readonly workerFeePaise: '0';
  readonly payloadSha256: string;
  readonly receivedAtIso: string;
}): ParameterizedSqlQuery {
  return buildQuery(
    `
INSERT INTO public.gm25_tax_reconciliation_webhooks (
  tenant_id,
  webhook_id,
  settlement_id,
  provider,
  event_type,
  utr_reference,
  idempotency_key,
  amount_paise,
  worker_fee_paise,
  payload_sha256,
  status,
  received_at
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8::BIGINT, $9::BIGINT, $10, 'PROCESSED', $11::TIMESTAMPTZ)
RETURNING webhook_id, utr_reference, idempotency_key;
    `,
    [
      params.tenantId,
      params.webhookId,
      params.settlementId,
      params.provider,
      params.eventType,
      params.utrReference,
      params.idempotencyKey,
      params.amountPaise,
      params.workerFeePaise,
      params.payloadSha256,
      params.receivedAtIso,
    ]
  );
}

export function buildInsertSettlementSql(params: {
  readonly tenantId: string;
  readonly settlementId: string;
  readonly bookingId: string;
  readonly webhookId: string;
  readonly utrReference: string;
  readonly idempotencyKey: string;
  readonly taxSupplyType: TaxSupplyType;
  readonly baseAmountPaise: string;
  readonly cgstPaise: string;
  readonly sgstPaise: string;
  readonly igstPaise: string;
  readonly tdsPaise: string;
  readonly netPayablePaise: string;
  readonly workerFeePaise: '0';
  readonly reconciliationStatus: SettlementReconciliationStatus;
  readonly epfoVerificationDigest: string | null;
  readonly settledAtIso: string;
}): ParameterizedSqlQuery {
  return buildQuery(
    `
INSERT INTO public.gm25_tax_reconciliations (
  tenant_id,
  settlement_id,
  booking_id,
  webhook_id,
  utr_reference,
  idempotency_key,
  tax_supply_type,
  base_amount_paise,
  cgst_paise,
  sgst_paise,
  igst_paise,
  tds_paise,
  net_payable_paise,
  worker_fee_paise,
  reconciliation_status,
  epfo_verification_digest,
  settled_at
)
VALUES (
  $1, $2, $3, $4, $5, $6, $7,
  $8::BIGINT, $9::BIGINT, $10::BIGINT, $11::BIGINT, $12::BIGINT, $13::BIGINT, $14::BIGINT,
  $15, $16, $17::TIMESTAMPTZ
)
RETURNING settlement_id, utr_reference;
    `,
    [
      params.tenantId,
      params.settlementId,
      params.bookingId,
      params.webhookId,
      params.utrReference,
      params.idempotencyKey,
      params.taxSupplyType,
      params.baseAmountPaise,
      params.cgstPaise,
      params.sgstPaise,
      params.igstPaise,
      params.tdsPaise,
      params.netPayablePaise,
      params.workerFeePaise,
      params.reconciliationStatus,
      params.epfoVerificationDigest,
      params.settledAtIso,
    ]
  );
}

export function buildInsertHistoricalUtrSql(params: {
  readonly tenantId: string;
  readonly utrReference: string;
  readonly settlementId: string;
  readonly webhookId: string;
  readonly provider: SettlementProvider;
  readonly netPayablePaise: string;
  readonly workerFeePaise: '0';
  readonly recordedAtIso: string;
}): ParameterizedSqlQuery {
  return buildQuery(
    `
INSERT INTO public.gm25_historical_utrs (
  tenant_id,
  normalized_utr,
  settlement_id,
  amount_paise,
  worker_fee_paise,
  settled_at
)
VALUES ($1, $2, $3, $4::BIGINT, $5::BIGINT, $6::TIMESTAMPTZ)
RETURNING tenant_id, normalized_utr AS utr_reference, settlement_id;
    `,
    [
      params.tenantId,
      params.utrReference,
      params.settlementId,
      params.netPayablePaise,
      params.workerFeePaise,
      params.recordedAtIso,
    ]
  );
}

export function buildLookupExistingUtrSql(params: {
  readonly tenantId: string;
  readonly utrReference: string;
  readonly idempotencyKey: string;
}): ParameterizedSqlQuery {
  return buildQuery(
    `
SELECT
  w.webhook_id,
  s.settlement_id,
  (h.normalized_utr IS NOT NULL) AS historical_utr_present
FROM public.gm25_historical_utrs AS h
LEFT JOIN public.gm25_tax_reconciliations AS s
  ON s.tenant_id::text = h.tenant_id AND s.utr_reference = h.normalized_utr
LEFT JOIN public.gm25_tax_reconciliation_webhooks AS w
  ON w.tenant_id::text = h.tenant_id AND (w.utr_reference = h.normalized_utr OR w.idempotency_key = $3)
WHERE h.tenant_id = $1
  AND h.normalized_utr = $2
LIMIT 1;
    `,
    [params.tenantId, params.utrReference, params.idempotencyKey]
  );
}

export function buildLookupExistingWebhookOrSettlementSql(params: {
  readonly tenantId: string;
  readonly utrReference: string;
  readonly idempotencyKey: string;
}): ParameterizedSqlQuery {
  return buildQuery(
    `
SELECT
  w.webhook_id,
  s.settlement_id
FROM public.gm25_tax_reconciliation_webhooks AS w
LEFT JOIN public.gm25_tax_reconciliations AS s
  ON s.tenant_id = w.tenant_id AND s.utr_reference = w.utr_reference
WHERE w.tenant_id = $1
  AND (w.utr_reference = $2 OR w.idempotency_key = $3)
LIMIT 1;
    `,
    [params.tenantId, params.utrReference, params.idempotencyKey]
  );
}

/**
 * Atomically executes webhook settlement (`public.gm25_tax_reconciliation_webhooks` + `public.gm25_tax_reconciliations`)
 * and historical UTR archive insert (`public.gm25_historical_utrs`) in ONE PostgreSQL transaction
 * using `set_config('app.tenant_id', $1, true)` + `SAVEPOINT` / `ROLLBACK TO SAVEPOINT` on `23505`.
 */
export async function executeAtomicSettlement(
  deps: Gm25AtomicSettlementDependencies,
  input: Gm25AtomicSettlementInput
): Promise<Gm25AtomicSettlementResult> {
  if (!deps || !deps.pool || typeof deps.pool.connect !== 'function') {
    throw new Gm25AtomicSettlementError('INVALID_INPUT', 'Injectable PostgreSQL pool with connect() is required');
  }
  if (!input || typeof input !== 'object') {
    throw new Gm25AtomicSettlementError('INVALID_INPUT', 'Settlement input payload is required');
  }

  // Validate everything strictly BEFORE acquiring a pool client or starting BEGIN
  const tenantId = assertTenantUuid(input.tenantId);
  const bookingId = assertNonEmptyText(input.bookingId, 'bookingId', 128);
  const settlementId = assertNonEmptyText(input.settlementId, 'settlementId', 128);
  const webhookId = assertNonEmptyText(input.webhookId, 'webhookId', 128);
  const provider =
    input.provider === 'RAZORPAY' ||
    input.provider === 'CASHFREE' ||
    input.provider === 'BANK_WEBHOOK'
      ? input.provider
      : null;
  if (!provider) {
    throw new Gm25AtomicSettlementError('INVALID_INPUT', 'Invalid settlement provider');
  }
  const eventType = assertNonEmptyText(input.eventType, 'eventType', 64);
  const utrReference = assertNonEmptyText(input.utrReference, 'utrReference', 128);
  const idempotencyKey = assertNonEmptyText(input.idempotencyKey, 'idempotencyKey', 128);
  const taxSupplyType =
    input.taxSupplyType === 'INTRA_STATE' || input.taxSupplyType === 'INTER_STATE'
      ? input.taxSupplyType
      : null;
  if (!taxSupplyType) {
    throw new Gm25AtomicSettlementError('INVALID_INPUT', 'taxSupplyType must be INTRA_STATE or INTER_STATE');
  }

  const workerFeePaise = assertZeroWorkerFee(input.workerFeePaise);
  const base = parseUnsignedPaiseBigInt(input.baseAmountPaise, 'baseAmountPaise');
  const cgst = parseUnsignedPaiseBigInt(input.cgstPaise, 'cgstPaise');
  const sgst = parseUnsignedPaiseBigInt(input.sgstPaise, 'sgstPaise');
  const igst = parseUnsignedPaiseBigInt(input.igstPaise, 'igstPaise');
  const tds = parseUnsignedPaiseBigInt(input.tdsPaise, 'tdsPaise');
  const net = parseUnsignedPaiseBigInt(input.netPayablePaise, 'netPayablePaise');

  if (taxSupplyType === 'INTRA_STATE' && igst !== 0n) {
    throw new Gm25AtomicSettlementError(
      'GST_TDS_MATH_MISMATCH',
      'INTRA_STATE supply must have igstPaise === 0n'
    );
  }
  if (taxSupplyType === 'INTER_STATE' && (cgst !== 0n || sgst !== 0n)) {
    throw new Gm25AtomicSettlementError(
      'GST_TDS_MATH_MISMATCH',
      'INTER_STATE supply must have cgstPaise === 0n and sgstPaise === 0n'
    );
  }
  const expectedNet = base + cgst + sgst + igst - tds;
  if (net !== expectedNet) {
    throw new Gm25AtomicSettlementError(
      'GST_TDS_MATH_MISMATCH',
      `netPayablePaise (${net}) does not equal base+gst-tds (${expectedNet})`
    );
  }

  const payloadSha256 = assertSha256Hex(input.payloadSha256, 'payloadSha256');
  const receivedAtIso = assertIsoTimestamp(input.receivedAtIso, 'receivedAtIso');
  const reconciliationStatus: SettlementReconciliationStatus =
    input.reconciliationStatus ?? 'PENDING_PROVIDER_CONFIRMATION';
  if (
    reconciliationStatus !== 'PENDING_PROVIDER_CONFIRMATION' &&
    reconciliationStatus !== 'SETTLED' &&
    reconciliationStatus !== 'DISPUTED'
  ) {
    throw new Gm25AtomicSettlementError('INVALID_INPUT', 'Invalid reconciliationStatus');
  }

  let epfoDigest: string | null = null;
  if (input.epfoVerificationDigest !== undefined) {
    epfoDigest = assertSha256Hex(input.epfoVerificationDigest, 'epfoVerificationDigest');
  }
  if (deps.epfoDigestHook) {
    const hookRes = await deps.epfoDigestHook.verifyDigest({
      tenantId,
      bookingId,
      settlementId,
      epfoVerificationDigest: epfoDigest ?? undefined,
    });
    if (!hookRes.verified) {
      throw new Gm25AtomicSettlementError(
        'EPFO_DIGEST_REJECTED',
        'EPFO/ESIC statutory digest hook rejected settlement commit'
      );
    }
    if (hookRes.digest !== undefined) {
      epfoDigest = assertSha256Hex(hookRes.digest, 'epfoDigestHook.digest');
    }
  }

  const webhookQuery = buildInsertSettlementWebhookSql({
    tenantId,
    webhookId,
    settlementId,
    provider,
    eventType,
    utrReference,
    idempotencyKey,
    amountPaise: net.toString(),
    workerFeePaise,
    payloadSha256,
    receivedAtIso,
  });

  const settlementQuery = buildInsertSettlementSql({
    tenantId,
    settlementId,
    bookingId,
    webhookId,
    utrReference,
    idempotencyKey,
    taxSupplyType,
    baseAmountPaise: base.toString(),
    cgstPaise: cgst.toString(),
    sgstPaise: sgst.toString(),
    igstPaise: igst.toString(),
    tdsPaise: tds.toString(),
    netPayablePaise: net.toString(),
    workerFeePaise,
    reconciliationStatus,
    epfoVerificationDigest: epfoDigest,
    settledAtIso: receivedAtIso,
  });

  const historicalUtrQuery = buildInsertHistoricalUtrSql({
    tenantId,
    utrReference,
    settlementId,
    webhookId,
    provider,
    netPayablePaise: net.toString(),
    workerFeePaise,
    recordedAtIso: receivedAtIso,
  });

  const client = await deps.pool.connect();
  let txOpen = false;
  let releaseErr: Error | undefined;

  try {
    await client.query('BEGIN');
    txOpen = true;

    if (input.role === 'app_runtime') {
      await client.query('SET LOCAL ROLE app_runtime');
    }
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);

    await client.query(`SAVEPOINT ${SAVEPOINT_NAME}`);

    let hit23505 = false;
    try {
      await client.query(webhookQuery.text, webhookQuery.values);
      await client.query(settlementQuery.text, settlementQuery.values);
      await client.query(historicalUtrQuery.text, historicalUtrQuery.values);
      await client.query(`RELEASE SAVEPOINT ${SAVEPOINT_NAME}`);
    } catch (insertErr) {
      const sqlState = extractPgSqlState(insertErr);
      if (sqlState !== '23505') {
        throw insertErr;
      }
      hit23505 = true;
      await client.query(`ROLLBACK TO SAVEPOINT ${SAVEPOINT_NAME}`);
      await client.query(`RELEASE SAVEPOINT ${SAVEPOINT_NAME}`);
    }

    if (hit23505) {
      // Tx is clean & un-poisoned (no 25P02); query duplicate record under same FORCE RLS tenant binding
      const histLookup = buildLookupExistingUtrSql({
        tenantId,
        utrReference,
        idempotencyKey,
      });
      const histRes = await client.query<{
        webhook_id?: string | null;
        settlement_id?: string | null;
        historical_utr_present?: boolean;
      }>(histLookup.text, histLookup.values);

      let existingWebhookId: string | null = histRes.rows[0]?.webhook_id ?? null;
      let existingSettlementId: string | null = histRes.rows[0]?.settlement_id ?? null;
      const existingHistoricalUtrPresent = Boolean(histRes.rows[0]?.historical_utr_present);

      if (!existingWebhookId && !existingSettlementId) {
        const wsLookup = buildLookupExistingWebhookOrSettlementSql({
          tenantId,
          utrReference,
          idempotencyKey,
        });
        const wsRes = await client.query<{
          webhook_id?: string | null;
          settlement_id?: string | null;
        }>(wsLookup.text, wsLookup.values);
        existingWebhookId = wsRes.rows[0]?.webhook_id ?? null;
        existingSettlementId = wsRes.rows[0]?.settlement_id ?? null;
      }

      await client.query('COMMIT');
      txOpen = false;

      return Object.freeze({
        ok: true,
        outcome: 'DUPLICATE_UTR',
        tenantId,
        utrReference,
        idempotencyKey,
        existingWebhookId,
        existingSettlementId,
        existingHistoricalUtrPresent,
        recoveredFrom23505: true,
        workerFeePaise,
      });
    }

    await client.query('COMMIT');
    txOpen = false;

    const receiptSha256 = createHash('sha256')
      .update(
        JSON.stringify({
          tenantId,
          settlementId,
          webhookId,
          utrReference,
          idempotencyKey,
          baseAmountPaise: base.toString(),
          cgstPaise: cgst.toString(),
          sgstPaise: sgst.toString(),
          igstPaise: igst.toString(),
          tdsPaise: tds.toString(),
          netPayablePaise: net.toString(),
          workerFeePaise,
          epfoVerificationDigest: epfoDigest,
        }),
        'utf8'
      )
      .digest('hex');

    return Object.freeze({
      ok: true,
      outcome: 'COMMITTED',
      tenantId,
      settlementId,
      webhookId,
      utrReference,
      idempotencyKey,
      baseAmountPaise: base.toString(),
      cgstPaise: cgst.toString(),
      sgstPaise: sgst.toString(),
      igstPaise: igst.toString(),
      tdsPaise: tds.toString(),
      netPayablePaise: net.toString(),
      workerFeePaise,
      epfoVerificationDigest: epfoDigest,
      receiptSha256,
    });
  } catch (err) {
    if (txOpen) {
      try {
        await client.query('ROLLBACK');
      } catch (rbErr) {
        releaseErr = rbErr instanceof Error ? rbErr : new Error('ROLLBACK_FAILED');
      }
    }
    if (err instanceof Gm25AtomicSettlementError) {
      throw err;
    }
    const sqlState = extractPgSqlState(err);
    throw new Gm25AtomicSettlementError(
      'DB_TRANSACTION_FAILED',
      `Atomic settlement transaction rolled back${sqlState ? ` (SQLSTATE ${sqlState})` : ''}`,
      sqlState
    );
  } finally {
    client.release(releaseErr);
  }
}
