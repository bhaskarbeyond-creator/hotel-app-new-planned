/**
 * AtithiOps V4 — GM25 Parameterized PostgreSQL Historical UTR Adapter (033k_ Bridge)
 * (Bridges W158 HistoricalUtrIndex <-> W160 033k_gm25_historical_utrs.sql
 *  · Strict $1..$n SQL · Zero Number/Float Money · ₹0 Worker Fee · 503 DB_UNCONFIGURED
 *  · 23505 -> DUPLICATE_UTR · FORCE RLS set_config('app.tenant_id', $1, true))
 */

import { scrubGm25Text } from './gm25PiiScrubberMiddleware';
import type {
  HistoricalUtrIndex,
  HistoricalUtrRecord,
  RecordUtrInput,
  UtrReserveOutcome,
} from './gm25SignedReceiptAndUtrGuard';

export const WORKER_FEE_PAISE_INVARIANT = 0n;

const UNSIGNED_INT_STRING_RE = /^(?:0|[1-9]\d*)$/;
const SAFE_TENANT_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;
const SAFE_RECORD_ID_RE = /^[A-Za-z0-9_-]{3,80}$/;
const SAFE_UTR_RE = /^[A-Za-z0-9_-]{4,64}$/;

export interface PgQueryResultRow {
  [column: string]: unknown;
}

export interface PgQueryResult<R = PgQueryResultRow> {
  rows: R[];
  rowCount: number | null;
}

export interface PgQueryableClient {
  query<R = PgQueryResultRow>(
    text: string,
    values?: readonly unknown[]
  ): Promise<PgQueryResult<R>>;
}

export interface PgPooledClient extends PgQueryableClient {
  release?: (err?: Error | boolean) => void;
}

export interface PgPoolLike extends PgQueryableClient {
  connect?: () => Promise<PgPooledClient>;
}

// ============================================================================
// Strictly Parameterized ($1..$n) SQL Constants — ZERO String Interpolation!
// ============================================================================

export const SQL_SET_TENANT_RLS_GUC = `
SELECT set_config('app.tenant_id', $1, true);
`.trim();

export const SQL_SELECT_033K_HISTORICAL_UTR = `
SELECT
  tenant_id,
  normalized_utr,
  settlement_id,
  settled_at,
  amount_paise::text AS amount_paise,
  worker_fee_paise::text AS worker_fee_paise,
  created_at
FROM public.gm25_historical_utrs
WHERE tenant_id = $1
  AND normalized_utr = $2
LIMIT 1;
`.trim();

export const SQL_INSERT_033K_HISTORICAL_UTR = `
INSERT INTO public.gm25_historical_utrs (
  tenant_id,
  normalized_utr,
  settlement_id,
  settled_at,
  amount_paise,
  worker_fee_paise
) VALUES ($1, $2, $3, $4, $5, $6)
ON CONFLICT (tenant_id, normalized_utr) DO NOTHING
RETURNING
  tenant_id,
  normalized_utr,
  settlement_id,
  settled_at,
  amount_paise::text AS amount_paise,
  worker_fee_paise::text AS worker_fee_paise,
  created_at;
`.trim();

export type Gm25PgUtrErrorStatus = 400 | 409 | 422 | 500 | 503;

export class Gm25PgHistoricalUtrError extends Error {
  public readonly status: Gm25PgUtrErrorStatus;
  public readonly code: string;

  constructor(status: Gm25PgUtrErrorStatus, code: string, message: string) {
    super(message);
    this.name = 'Gm25PgHistoricalUtrError';
    this.status = status;
    this.code = code;
  }
}

export type PaiseInput = bigint | string;

export interface Record033kUtrInput {
  readonly tenantId: string;
  readonly utrReference: string;
  readonly settlementId: string;
  readonly settledAtIso: string;
  readonly amountPaise: PaiseInput;
  readonly workerFeePaise?: PaiseInput;
}

export interface Settled033kUtrRow {
  readonly tenantId: string;
  readonly normalizedUtr: string;
  readonly settlementId: string;
  readonly settledAtIso: string;
  readonly amountPaise: string;
  readonly workerFeePaise: '0';
  readonly createdAtIso: string;
}

export type Settled033kReserveOutcome =
  | {
      readonly ok: true;
      readonly disposition: 'RECORDED';
      readonly record: Settled033kUtrRow;
    }
  | {
      readonly ok: false;
      readonly status: 409;
      readonly code: 'DUPLICATE_UTR';
      readonly existingRecord: Settled033kUtrRow | null;
      readonly message: string;
    };

/**
 * Strictly parses non-negative BigInt paise from `bigint` or canonical integer string.
 * Rejects JS `number`, floats, negative numbers, NaN, and scientific notation fail-closed.
 */
export function parseStrictNonNegativePaise(value: unknown, fieldName: string): bigint {
  if (typeof value === 'bigint') {
    if (value < 0n) {
      throw new Gm25PgHistoricalUtrError(
        422,
        'NEGATIVE_PAISE_FORBIDDEN',
        `Field "${fieldName}" must be >= 0 paise.`
      );
    }
    if (value > 9223372036854775807n) throw new Gm25PgHistoricalUtrError(422, 'INVALID_PAISE_VALUE', 'Paise outside PostgreSQL BIGINT range.');
    return value;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!UNSIGNED_INT_STRING_RE.test(trimmed)) {
      throw new Gm25PgHistoricalUtrError(
        422,
        'INVALID_PAISE_VALUE',
        `Field "${fieldName}" must be a non-negative integer string or bigint.`
      );
    }
    return parseStrictNonNegativePaise(BigInt(trimmed), fieldName);
  }

  throw new Gm25PgHistoricalUtrError(
    422,
    'INVALID_PAISE_VALUE',
    `Field "${fieldName}" must be bigint or base-10 integer string (JS number/float forbidden).`
  );
}

/**
 * Enforces the immutable `workerFeePaise === 0n` / `'0'` invariant before any SQL executes.
 */
export function assertZeroWorkerFeePaise(workerFeePaise: unknown): '0' {
  if (workerFeePaise === undefined || workerFeePaise === null) {
    return '0';
  }
  const parsed = parseStrictNonNegativePaise(workerFeePaise, 'workerFeePaise');
  if (parsed !== WORKER_FEE_PAISE_INVARIANT) {
    throw new Gm25PgHistoricalUtrError(
      422,
      'NON_ZERO_WORKER_FEE_FORBIDDEN',
      'workerFeePaise must remain strictly 0 paise forever.'
    );
  }
  return '0';
}

export function normalizeStrictTenantId(rawTenantId: unknown): string {
  if (typeof rawTenantId !== 'string') {
    throw new Gm25PgHistoricalUtrError(400, 'INVALID_TENANT_ID', 'tenantId must be a string.');
  }
  const trimmed = scrubGm25Text(rawTenantId).trim();
  if (!SAFE_TENANT_ID_RE.test(trimmed)) {
    throw new Gm25PgHistoricalUtrError(
      400,
      'INVALID_TENANT_ID',
      'tenantId is empty or contains invalid characters.'
    );
  }
  return trimmed;
}

export function normalizeStrictUtr(rawUtr: unknown): string {
  if (typeof rawUtr !== 'string') {
    throw new Gm25PgHistoricalUtrError(
      400,
      'INVALID_UTR_REFERENCE',
      'utrReference must be a string.'
    );
  }
  const trimmed = scrubGm25Text(rawUtr).trim();
  if (trimmed.length === 0 || !SAFE_UTR_RE.test(trimmed)) {
    throw new Gm25PgHistoricalUtrError(
      400,
      'INVALID_UTR_REFERENCE',
      'utrReference is empty or contains invalid characters.'
    );
  }
  return trimmed.toUpperCase();
}

function normalizeSettlementId(rawSettlementId: unknown): string {
  if (typeof rawSettlementId !== 'string') {
    throw new Gm25PgHistoricalUtrError(
      400,
      'INVALID_SETTLEMENT_ID',
      'settlementId must be a string.'
    );
  }
  const trimmed = scrubGm25Text(rawSettlementId).trim();
  if (!SAFE_RECORD_ID_RE.test(trimmed)) {
    throw new Gm25PgHistoricalUtrError(
      400,
      'INVALID_SETTLEMENT_ID',
      'settlementId is empty or malformed.'
    );
  }
  return trimmed;
}

function normalizeIsoTimestamp(raw: unknown, fieldName: string): string {
  if (raw instanceof Date) {
    return raw.toISOString();
  }
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new Gm25PgHistoricalUtrError(
      400,
      'INVALID_TIMESTAMP',
      `${fieldName} must be a valid ISO-8601 timestamp string.`
    );
  }
  const parsed = Date.parse(raw.trim());
  if (Number.isNaN(parsed)) {
    throw new Gm25PgHistoricalUtrError(
      400,
      'INVALID_TIMESTAMP',
      `${fieldName} could not be parsed as an ISO-8601 timestamp.`
    );
  }
  return new Date(parsed).toISOString();
}

function extractPgErrorCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) {
    return undefined;
  }
  const rec = err as { code?: unknown; cause?: unknown };
  if (typeof rec.code === 'string') {
    return rec.code;
  }
  if (typeof rec.cause === 'object' && rec.cause !== null) {
    const innerCode = (rec.cause as { code?: unknown }).code;
    if (typeof innerCode === 'string') {
      return innerCode;
    }
  }
  return undefined;
}

interface Raw033kRow {
  tenant_id: string;
  normalized_utr: string;
  settlement_id: string;
  settled_at: string | Date;
  amount_paise: string | bigint;
  worker_fee_paise: string | bigint;
  created_at?: string | Date;
}

function mapRawRowTo033k(row: Raw033kRow): Settled033kUtrRow {
  const amount = parseStrictNonNegativePaise(row.amount_paise, 'amount_paise');
  assertZeroWorkerFeePaise(row.worker_fee_paise);
  const settledAtIso = normalizeIsoTimestamp(row.settled_at, 'settled_at');
  const createdAtIso =
    row.created_at !== undefined
      ? normalizeIsoTimestamp(row.created_at, 'created_at')
      : settledAtIso;

  return Object.freeze({
    tenantId: String(row.tenant_id),
    normalizedUtr: String(row.normalized_utr).toUpperCase(),
    settlementId: String(row.settlement_id),
    settledAtIso,
    amountPaise: amount.toString(10),
    workerFeePaise: '0',
    createdAtIso,
  });
}

function toW158HistoricalRecord(row: Settled033kUtrRow): HistoricalUtrRecord {
  return Object.freeze({
    tenantId: row.tenantId,
    normalizedUtr: row.normalizedUtr,
    settlementId: row.settlementId,
    businessDate: row.settledAtIso.slice(0, 10),
    recordedAtIso: row.createdAtIso,
  });
}

export interface Gm25PgHistoricalUtrAdapterOptions {
  readonly bindTenantRlsOnWrite?: boolean;
}

/**
 * Production PG16 adapter mapping `033k_gm25_historical_utrs.sql` and implementing
 * W158's `HistoricalUtrIndex` interface fail-closed.
 */
export class Gm25PgHistoricalUtrAdapter implements HistoricalUtrIndex {
  private readonly pool: PgPoolLike | null;
  private readonly bindTenantRlsOnWrite: boolean;

  constructor(
    pool: PgPoolLike | null | undefined,
    options: Gm25PgHistoricalUtrAdapterOptions = {}
  ) {
    this.pool = pool ?? null;
    this.bindTenantRlsOnWrite = options.bindTenantRlsOnWrite ?? false;
  }

  private requirePool(): PgPoolLike {
    if (!this.pool) {
      throw new Gm25PgHistoricalUtrError(
        503,
        'DB_UNCONFIGURED',
        'PostgreSQL pool/client is unconfigured for gm25_historical_utrs.'
      );
    }
    return this.pool;
  }

  /**
   * Executes a unit of work inside a dedicated PostgreSQL transaction with
   * `SELECT set_config('app.tenant_id', $1, true)` bound for FORCE RLS compliance.
   */
  public async withTenantRlsTransaction<T>(
    tenantId: string,
    fn: (txClient: PgQueryableClient, normalizedTenantId: string) => Promise<T>
  ): Promise<T> {
    const cleanTenant = normalizeStrictTenantId(tenantId);
    const pool = this.requirePool();

    const pooled: PgPooledClient = pool.connect ? await pool.connect() : pool;
    let inTx = false;
    let failed = false;

    try {
      await pooled.query('BEGIN');
      inTx = true;
      await pooled.query(SQL_SET_TENANT_RLS_GUC, [cleanTenant]);
      const result = await fn(pooled, cleanTenant);
      await pooled.query('COMMIT');
      inTx = false;
      return result;
    } catch (err) {
      failed = true;
      if (inTx) {
        try {
          await pooled.query('ROLLBACK');
        } catch (rbErr) {
          const rbCode =
            typeof rbErr === 'object' && rbErr !== null && 'code' in rbErr
              ? String((rbErr as { code?: unknown }).code)
              : '';
          console.error('[gm25PgHistoricalUtr] rollback failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(rbCode) ? rbCode : 'UNKNOWN'));
        }
      }
      throw err;
    } finally {
      if (pool.connect && typeof pooled.release === 'function') {
        pooled.release(failed);
      }
    }
  }

  public async getSettledUtr(
    tenantId: string,
    utrReference: string,
    txClient?: PgQueryableClient
  ): Promise<Settled033kUtrRow | null> {
    const cleanTenant = normalizeStrictTenantId(tenantId);
    const normalizedUtr = normalizeStrictUtr(utrReference);
    if (!txClient && this.bindTenantRlsOnWrite) {
      return this.withTenantRlsTransaction(cleanTenant, client => this.getSettledUtr(cleanTenant, normalizedUtr, client));
    }
    const client = txClient ?? this.requirePool();

    const res = await client.query<Raw033kRow>(SQL_SELECT_033K_HISTORICAL_UTR, [
      cleanTenant,
      normalizedUtr,
    ]);
    const row = res.rows[0];
    return row ? mapRawRowTo033k(row) : null;
  }

  public async hasSettledUtr(
    tenantId: string,
    utrReference: string,
    txClient?: PgQueryableClient
  ): Promise<boolean> {
    return (await this.getSettledUtr(tenantId, utrReference, txClient)) !== null;
  }

  /**
   * Inserts a settled UTR strictly into 033k schema columns.
   * Maps PostgreSQL `23505` unique violation on `(tenant_id, normalized_utr)` deterministically
   * to `{ ok: false, status: 409, code: 'DUPLICATE_UTR' }`.
   */
  public async recordSettledUtr(
    input: Record033kUtrInput,
    txClient?: PgQueryableClient
  ): Promise<Settled033kReserveOutcome> {
    // 1. Validate & normalize ALL inputs fail-closed BEFORE checking/issuing any SQL
    const cleanTenant = normalizeStrictTenantId(input.tenantId);
    const normalizedUtr = normalizeStrictUtr(input.utrReference);
    const settlementId = normalizeSettlementId(input.settlementId);
    const settledAtIso = normalizeIsoTimestamp(input.settledAtIso, 'settledAtIso');
    const amount = parseStrictNonNegativePaise(input.amountPaise, 'amountPaise');
    const workerFee = assertZeroWorkerFeePaise(input.workerFeePaise);

    // 2. Ensure DB pool/client exists (503 DB_UNCONFIGURED if missing)
    const executeInsert = async (client: PgQueryableClient): Promise<Settled033kReserveOutcome> => {
      try {
        const res = await client.query<Raw033kRow>(SQL_INSERT_033K_HISTORICAL_UTR, [
          cleanTenant,
          normalizedUtr,
          settlementId,
          settledAtIso,
          amount.toString(10),
          workerFee,
        ]);

        const inserted = res.rows[0];
        if (!inserted) {
          const existingRecord = await this.getSettledUtr(cleanTenant, normalizedUtr, client);
          if (!existingRecord) throw new Gm25PgHistoricalUtrError(500, 'PG_INSERT_EMPTY_RESULT', 'Conflicting UTR row not visible.');
          return Object.freeze({ ok: false, status: 409, code: 'DUPLICATE_UTR', existingRecord,
            message: 'Duplicate UTR already recorded for tenant.' });

        }

        return Object.freeze({
          ok: true,
          disposition: 'RECORDED',
          record: mapRawRowTo033k(inserted),
        });
      } catch (err) {
        if (extractPgErrorCode(err) === '23505') {
          let existingRecord: Settled033kUtrRow | null = null;
          try {
            existingRecord = await this.getSettledUtr(cleanTenant, normalizedUtr, client);
          } catch {
            // If outer tx is aborted or lookup unavailable, preserve deterministic 409 DUPLICATE_UTR
            existingRecord = null;
          }

          return Object.freeze({
            ok: false,
            status: 409,
            code: 'DUPLICATE_UTR',
            existingRecord,
            message: `Duplicate UTR already recorded for tenant.`,
          });
        }
        throw err;
      }
    };

    if (txClient) {
      return executeInsert(txClient);
    }

    if (this.bindTenantRlsOnWrite) {
      return this.withTenantRlsTransaction(cleanTenant, (scopedClient) =>
        executeInsert(scopedClient)
      );
    }

    const pool = this.requirePool();
    return executeInsert(pool);
  }

  // ==========================================================================
  // W158 HistoricalUtrIndex Bridge Methods
  // ==========================================================================

  public async hasUtr(tenantId: string, utrReference: string): Promise<boolean> {
    return this.hasSettledUtr(tenantId, utrReference);
  }

  public async getUtr(
    tenantId: string,
    utrReference: string
  ): Promise<HistoricalUtrRecord | null> {
    const row = await this.getSettledUtr(tenantId, utrReference);
    return row ? toW158HistoricalRecord(row) : null;
  }

  public async recordUtr(
    input: RecordUtrInput & { amountPaise?: PaiseInput; workerFeePaise?: PaiseInput }
  ): Promise<UtrReserveOutcome> {
    const cleanBusinessDate = String(input.businessDate ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanBusinessDate)) {
      throw new Gm25PgHistoricalUtrError(
        400,
        'INVALID_BUSINESS_DATE',
        'businessDate must be formatted as YYYY-MM-DD.'
      );
    }

    const settledAtIso = input.recordedAtIso ?? `${cleanBusinessDate}T00:00:00.000Z`;
    const amountPaise = input.amountPaise ?? '0';

    const outcome = await this.recordSettledUtr({
      tenantId: input.tenantId,
      utrReference: input.utrReference,
      settlementId: input.settlementId,
      settledAtIso,
      amountPaise,
      workerFeePaise: input.workerFeePaise,
    });

    if (outcome.ok) {
      return Object.freeze({
        ok: true,
        disposition: 'RECORDED',
        record: toW158HistoricalRecord(outcome.record),
      });
    }

    const fallbackExisting: HistoricalUtrRecord = outcome.existingRecord
      ? toW158HistoricalRecord(outcome.existingRecord)
      : Object.freeze({
          tenantId: normalizeStrictTenantId(input.tenantId),
          normalizedUtr: normalizeStrictUtr(input.utrReference),
          settlementId: 'EXISTING_CONFLICT',
          businessDate: cleanBusinessDate,
          recordedAtIso: settledAtIso,
        });

    return Object.freeze({
      ok: false,
      status: 409,
      code: 'DUPLICATE_UTR',
      existingRecord: fallbackExisting,
      message: outcome.message,
    });
  }
}
