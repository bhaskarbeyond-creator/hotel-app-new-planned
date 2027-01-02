import { scrubGm25Text } from './gm25PiiScrubberMiddleware';
/**
 * AtithiOps V4 — GM25 Live PostgreSQL Repositories & Strictly Parameterized ($1..$n) SQL Builders
 * (Zero String Interpolation · Fail-Closed 503 DB_UNCONFIGURED · Strict BigInt Paise · ₹0 Worker Fee · Mandatory Tenant Scoping)
 *
 * Security & Accounting Invariants:
 *   1. All SQL statements are static constants using `$1..$n` positional placeholders ONLY — ZERO string interpolation.
 *   2. Missing/null DB pool or client fails closed immediately with HTTP 503 `DB_UNCONFIGURED` (zero fake in-memory fallback).
 *   3. Money fields (`*Paise` / `*_paise`) convert strictly between `bigint` and canonical base-10 integer strings
 *      (`/^(?:0|[1-9]\d*)$/`) — NEVER calls `Number()` or `parseFloat()`.
 *   4. Settlement and ledger writes fail closed with `422 NON_ZERO_WORKER_FEE_FORBIDDEN` if `workerFeePaise !== 0n`
 *      or if wallet/stored-value rails appear.
 *   5. Optimistic CAS version mismatches, ledger sequence races, and unique payload conflicts (`23505` / `40001`)
 *      map deterministically to HTTP 409 `CONFLICT`.
 *   6. All tenant-owned reads and writes validate and bind `tenant_id` explicitly in every SQL statement.
 */

import crypto from 'node:crypto';
import type {
  MaskedPublicIntakeProjection,
  PanIndiaCityCode,
  PublicContactSupportIntakeInput,
  PublicHotelsDemoIntakeInput,
  SupportDeskChannel,
} from '../../src/domain/gm25/gm25PublicIntakeContract';
import {
  GENESIS_LEDGER_PREV_HASH,
  LEDGER_WORKER_FEE_PAISE_INVARIANT,
  appendLedgerEvent,
  computeLedgerEntryHash,
  computeLedgerPayloadHash,
  verifyEventLedgerChain,
  verifyPaiseConservation,
  type Gm25LedgerEntry,
  type Gm25LedgerEventInput,
  type Gm25LedgerStage,
  type LedgerPaiseBreakdown,
  type LedgerVerificationResult,
} from '../../src/domain/gm25/gm25EventLedgerContract';
import {
  HONEST_INITIAL_WEBHOOK_STATE,
  WORKER_FEE_PAISE_INVARIANT,
  resolveWebhookTransition,
  normalizeCanonicalUtr,
  computeWebhookPayloadHash,
  type DirectBankDbtRail,
  type NormalizedWebhookPayoutEnvelope,
  type WebhookConfirmationState,
} from '../../src/domain/gm25/gm25WebhookIntakeContract';
import type {
  Gm25PublicIntakeRepository as IGm25PublicIntakeRepository,
  PublicDemoPersistedResult,
  PublicSupportPersistedResult,
} from './gm25PublicIntakeRoutes';
import type {
  Gm25WebhookSettlementRepository as IGm25WebhookSettlementRepository,
  WebhookSettlementPersistenceInput,
} from './gm25WebhookRoutes';

// ============================================================================
// Database Client Abstractions & Deterministic Error Types
// ============================================================================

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
  release(err?: Error | boolean): void;
}

export interface PgPoolLike extends PgQueryableClient {
  connect?: () => Promise<PgPooledClient>;
}

export interface ParameterizedSqlQuery {
  readonly text: string;
  readonly values: readonly unknown[];
}

export type Gm25PgErrorStatus = 400 | 403 | 409 | 422 | 500 | 503;

export class Gm25PgRepositoryError extends Error {
  readonly status: Gm25PgErrorStatus;
  readonly code: string;
  override readonly cause?: unknown;

  constructor(
    status: Gm25PgErrorStatus,
    code: string,
    message: string,
    cause?: unknown
  ) {
    super(message);
    this.name = 'Gm25PgRepositoryError';
    this.status = status;
    this.code = code;
    if (cause !== undefined) {
      this.cause = cause;
    }
  }
}

export function isGm25PgRepositoryError(err: unknown): err is Gm25PgRepositoryError {
  return err instanceof Gm25PgRepositoryError;
}

// ============================================================================
// Strict Validators & BigInt Paise Serialization Helpers (Zero Number/Float!)
// ============================================================================

const DECIMAL_UINT_RE = /^(?:0|[1-9]\d*)$/;
const TENANT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;
const SAFE_ENTITY_ID_RE = /^[A-Za-z0-9_.:-]{3,128}$/;
const FORBIDDEN_WILDCARD_TENANTS = new Set(['all', 'global', 'wildcard', 'any', 'system_all']);
const FORBIDDEN_WALLET_RAIL_RE = /WALLET|STORED_VALUE|PREPAID|ESCROW_WALLET/i;

export function assertPgClientConfigured(
  client: PgPoolLike | PgQueryableClient | null | undefined
): PgPoolLike {
  if (!client || typeof client.query !== 'function') {
    throw new Gm25PgRepositoryError(
      503,
      'DB_UNCONFIGURED',
      'PostgreSQL pool/client is unconfigured; zero fake persistence performed.'
    );
  }
  return client as PgPoolLike;
}

export function validateTenantId(tenantId: unknown): string {
  if (typeof tenantId !== 'string') {
    throw new Gm25PgRepositoryError(
      400,
      'INVALID_TENANT_ID',
      'tenant_id is required and must be a non-empty string.'
    );
  }
  const trimmed = tenantId.trim();
  if (
    !TENANT_ID_RE.test(trimmed) ||
    FORBIDDEN_WILDCARD_TENANTS.has(trimmed.toLowerCase())
  ) {
    throw new Gm25PgRepositoryError(
      400,
      'INVALID_TENANT_ID',
      'tenant_id must match safe tenant identifier format (3..64 chars).'
    );
  }
  return trimmed;
}

export function validateSafeEntityId(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || !SAFE_ENTITY_ID_RE.test(value.trim())) {
    throw new Gm25PgRepositoryError(
      400,
      'INVALID_IDENTIFIER',
      `${fieldName} must match safe identifier format.`
    );
  }
  return value.trim();
}

/**
 * Strictly parses a non-negative integer paise value into `bigint`.
 * NEVER uses `Number()` or `parseFloat()`. Rejects floats, negative values,
 * scientific notation, and JS `number` types to guarantee zero IEEE-754 precision loss.
 */
export function parseStrictPaiseBigInt(raw: unknown, fieldName: string): bigint {
  if (typeof raw === 'bigint') {
    if (raw < 0n || raw > 9223372036854775807n) {
      throw new Gm25PgRepositoryError(
        422,
        'INVALID_PAISE_AMOUNT',
        `${fieldName} must be non-negative PostgreSQL BIGINT paise.`
      );
    }
    return raw;
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!DECIMAL_UINT_RE.test(trimmed)) {
      throw new Gm25PgRepositoryError(
        422,
        'INVALID_PAISE_AMOUNT',
        `${fieldName} must be a canonical base-10 integer decimal string (floats/negatives forbidden).`
      );
    }
    return parseStrictPaiseBigInt(BigInt(trimmed), fieldName);
  }

  throw new Gm25PgRepositoryError(
    422,
    'INVALID_PAISE_AMOUNT',
    `${fieldName} must be passed as bigint or canonical decimal string (JS number forbidden).`
  );
}

/**
 * Serializes a `bigint` paise amount into a canonical base-10 string for SQL `$1..$n` bindings.
 */
export function formatStrictPaiseString(value: unknown, fieldName: string): string {
  return parseStrictPaiseBigInt(value, fieldName).toString(10);
}

function getPgErrorCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

function mapPgConflictOrThrow(err: unknown, contextMessage: string): never {
  if (err instanceof Gm25PgRepositoryError) {
    throw err;
  }
  const pgCode = getPgErrorCode(err);
  if (pgCode === '23505' || pgCode === '40001') {
    throw new Gm25PgRepositoryError(409, 'CONFLICT', contextMessage, err);
  }
  throw err;
}

async function withOptionalTransaction<T>(
  pool: PgPoolLike,
  tenantId: string | null,
  setTenantRlsContext: boolean,
  fn: (tx: PgQueryableClient) => Promise<T>
): Promise<T> {
  if (typeof pool.connect !== 'function') {
    if (setTenantRlsContext) {
      throw new Gm25PgRepositoryError(503, 'DB_TRANSACTION_REQUIRED', 'A dedicated pooled transaction is required for RLS.');
    }
    return fn(pool);
  }

  const client = await pool.connect();
  let releaseErr: Error | undefined;
  try {
    await client.query(GM25_SQL_LITERALS.BEGIN_TX);
    if (setTenantRlsContext) {
      await client.query(GM25_SQL_LITERALS.SET_TENANT_RLS, [tenantId ?? '']);
    }
    const result = await fn(client);
    await client.query(GM25_SQL_LITERALS.COMMIT_TX);
    return result;
  } catch (err) {
    try {
      await client.query(GM25_SQL_LITERALS.ROLLBACK_TX);
    } catch (rbErr) {
      releaseErr = rbErr instanceof Error ? rbErr : new Error('ROLLBACK_FAILED');
    }
    throw err;
  } finally {
    client.release(releaseErr);
  }
}

// ============================================================================
// Parameterized ($1..$n) SQL Query Builders — ZERO String Interpolation
// ============================================================================

export const GM25_SQL_LITERALS = Object.freeze({
  BEGIN_TX: 'BEGIN',
  COMMIT_TX: 'COMMIT',
  ROLLBACK_TX: 'ROLLBACK',
  SET_TENANT_RLS: "SELECT set_config('app.tenant_id', $1, true)",
  LOCK_WEBHOOK_IDENTITY: 'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',

  INSERT_DEMO_REQUEST: `
    INSERT INTO public.gm25_public_demo_requests (
      reference_id,
      tenant_id,
      destination,
      venue_name,
      city,
      corridor,
      contact_email_masked,
      shift_focus,
      estimated_headcount,
      rate_limit_bucket_key,
      created_at_ms
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
  `.trim(),

  LIST_DEMO_REQUESTS_BY_TENANT: `
    SELECT
      reference_id,
      tenant_id,
      destination,
      venue_name,
      city,
      corridor,
      contact_email_masked,
      shift_focus,
      estimated_headcount,
      rate_limit_bucket_key,
      created_at_ms
    FROM public.gm25_public_demo_requests
    WHERE tenant_id = $1
    ORDER BY created_at_ms DESC
    LIMIT $2
  `.trim(),

  GET_DEMO_REQUEST_BY_REFERENCE: `
    SELECT
      reference_id,
      tenant_id,
      destination,
      venue_name,
      city,
      corridor,
      contact_email_masked,
      shift_focus,
      estimated_headcount,
      rate_limit_bucket_key,
      created_at_ms
    FROM public.gm25_public_demo_requests
    WHERE tenant_id = $1
      AND reference_id = $2
    LIMIT 1
  `.trim(),

  INSERT_SUPPORT_TICKET: `
    INSERT INTO public.gm25_public_support_tickets (
      reference_id,
      tenant_id,
      destination,
      channel,
      city,
      corridor,
      subject,
      message,
      reporter_email_masked,
      rate_limit_bucket_key,
      created_at_ms
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
  `.trim(),

  GET_SUPPORT_TICKET_BY_REFERENCE: `
    SELECT
      reference_id,
      tenant_id,
      destination,
      channel,
      city,
      corridor,
      subject,
      message,
      reporter_email_masked,
      rate_limit_bucket_key,
      created_at_ms
    FROM public.gm25_public_support_tickets
    WHERE tenant_id = $1
      AND reference_id = $2
    LIMIT 1
  `.trim(),

  SELECT_WEBHOOK_DEDUPE: `
    SELECT
      ledger_event_id,
      tenant_id,
      settlement_id,
      idempotency_key,
      utr_reference,
      payload_hash,
      state,
      last_event_id,
      amount_paise,
      worker_fee_paise,
      updated_at_ms
    FROM public.gm25_settlement_webhooks
    WHERE tenant_id = $1
      AND (idempotency_key = $2 OR upper(btrim(utr_reference) COLLATE "C") = $3)
    LIMIT 2
  `.trim(),

  SELECT_SETTLEMENT_CURRENT: `
    SELECT
      tenant_id,
      settlement_id,
      payee_id,
      disbursement_rail,
      amount_paise,
      worker_fee_paise,
      utr_reference,
      state,
      version,
      updated_at_ms
    FROM public.gm25_settlements
    WHERE tenant_id = $1
      AND settlement_id = $2
    LIMIT 1
  `.trim(),

  INSERT_SETTLEMENT_INITIAL: `
    INSERT INTO public.gm25_settlements (
      tenant_id,
      settlement_id,
      payee_id,
      disbursement_rail,
      amount_paise,
      worker_fee_paise,
      utr_reference,
      state,
      version,
      updated_at_ms
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9)
    ON CONFLICT (tenant_id, settlement_id) DO NOTHING
    RETURNING settlement_id, state, version
  `.trim(),

  UPDATE_SETTLEMENT_CAS: `
    UPDATE public.gm25_settlements
    SET
      state = $1,
      utr_reference = $2,
      disbursement_rail = $3,
      amount_paise = $4,
      worker_fee_paise = $5,
      version = version + 1,
      updated_at_ms = $6
    WHERE tenant_id = $7
      AND settlement_id = $8
      AND version = $9
    RETURNING settlement_id, state, version
  `.trim(),

  INSERT_WEBHOOK_RECORD: `
    INSERT INTO public.gm25_settlement_webhooks (
      ledger_event_id,
      tenant_id,
      provider,
      event_id,
      event_type,
      settlement_id,
      payee_id,
      utr_reference,
      idempotency_key,
      disbursement_rail,
      amount_paise,
      worker_fee_paise,
      payload_hash,
      state,
      last_event_id,
      provider_reason,
      event_timestamp_ms,
      updated_at_ms
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
    ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
    RETURNING ledger_event_id
  `.trim(),

  SELECT_LEDGER_HEAD: `
    SELECT
      seq,
      entry_hash
    FROM public.gm25_event_ledger
    WHERE tenant_id = $1
      AND booking_id = $2
    ORDER BY seq DESC
    LIMIT 1
  `.trim(),

  INSERT_LEDGER_ENTRY: `
    INSERT INTO public.gm25_event_ledger (
      tenant_id,
      seq,
      event_id,
      booking_id,
      stage,
      occurred_at_iso,
      actor_id,
      metadata_json,
      worker_wage_paise,
      agency_commission_paise,
      platform_fee_paise,
      worker_fee_paise,
      gross_taxable_paise,
      gst_paise,
      gross_with_gst_paise,
      tds_paise,
      net_payable_paise,
      payload_hash,
      prev_hash,
      entry_hash
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
    RETURNING
      tenant_id,
      seq,
      event_id,
      booking_id,
      stage,
      occurred_at_iso,
      actor_id,
      metadata_json,
      worker_wage_paise,
      agency_commission_paise,
      platform_fee_paise,
      worker_fee_paise,
      gross_taxable_paise,
      gst_paise,
      gross_with_gst_paise,
      tds_paise,
      net_payable_paise,
      payload_hash,
      prev_hash,
      entry_hash
  `.trim(),

  SELECT_LEDGER_CHAIN_BY_BOOKING: `
    SELECT
      tenant_id,
      seq,
      event_id,
      booking_id,
      stage,
      occurred_at_iso,
      actor_id,
      metadata_json,
      worker_wage_paise,
      agency_commission_paise,
      platform_fee_paise,
      worker_fee_paise,
      gross_taxable_paise,
      gst_paise,
      gross_with_gst_paise,
      tds_paise,
      net_payable_paise,
      payload_hash,
      prev_hash,
      entry_hash
    FROM public.gm25_event_ledger
    WHERE tenant_id = $1
      AND booking_id = $2
    ORDER BY seq ASC
  `.trim(),
});

export function buildInsertDemoRequestSql(params: {
  referenceId: string;
  tenantId: string | null;
  input: PublicHotelsDemoIntakeInput;
  projection: MaskedPublicIntakeProjection;
  createdAtMs: number;
}): ParameterizedSqlQuery {
  return {
    text: GM25_SQL_LITERALS.INSERT_DEMO_REQUEST,
    values: [
      params.referenceId,
      params.tenantId,
      params.projection.destination,
      scrubGm25Text(params.input.venueName),
      params.input.city,
      params.projection.corridor,
      params.projection.contactEmailMasked,
      scrubGm25Text(params.input.shiftFocus),
      params.input.estimatedHeadcount ?? null,
      params.projection.rateLimitBucketKey,
      params.createdAtMs,
    ],
  };
}

export function buildInsertSupportTicketSql(params: {
  referenceId: string;
  tenantId: string | null;
  input: PublicContactSupportIntakeInput;
  projection: MaskedPublicIntakeProjection;
  createdAtMs: number;
}): ParameterizedSqlQuery {
  return {
    text: GM25_SQL_LITERALS.INSERT_SUPPORT_TICKET,
    values: [
      params.referenceId,
      params.tenantId,
      params.projection.destination,
      params.input.channel,
      params.input.city,
      params.projection.corridor,
      scrubGm25Text(params.input.subject),
      scrubGm25Text(params.input.message),
      params.projection.contactEmailMasked,
      params.projection.rateLimitBucketKey,
      params.createdAtMs,
    ],
  };
}

// ============================================================================
// 1. Concrete PG Repository: Public Intake (`demo-requests` & `support-tickets`)
// ============================================================================

export interface Gm25DemoRequestRecord {
  referenceId: string;
  tenantId: string | null;
  destination: 'public.hotels.demo';
  venueName: string;
  city: PanIndiaCityCode;
  corridor: string;
  contactEmailMasked: string | null;
  shiftFocus: string;
  estimatedHeadcount: number | null;
  rateLimitBucketKey: string;
  createdAtMs: number;
}

export interface Gm25SupportTicketRecord {
  referenceId: string;
  tenantId: string | null;
  destination: 'public.contact.support';
  channel: SupportDeskChannel;
  city: PanIndiaCityCode;
  corridor: string;
  subject: string;
  message: string;
  reporterEmailMasked: string | null;
  rateLimitBucketKey: string;
  createdAtMs: number;
}

export interface Gm25PublicIntakePgOptions {
  tenantId?: string | null;
  nowMs?: () => number;
  generateId?: (prefix: string) => string;
  setTenantRlsContext?: boolean;
}

function defaultIdGenerator(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
}

export class Gm25PublicIntakeRepository implements IGm25PublicIntakeRepository {
  private readonly pool: PgPoolLike | PgQueryableClient | null | undefined;
  private readonly defaultTenantId: string | null;
  private readonly nowMs: () => number;
  private readonly generateId: (prefix: string) => string;
  private readonly setTenantRlsContext: boolean;

  constructor(
    pool: PgPoolLike | PgQueryableClient | null | undefined,
    options: Gm25PublicIntakePgOptions = {}
  ) {
    this.pool = pool;
    this.defaultTenantId =
      options.tenantId !== undefined && options.tenantId !== null
        ? validateTenantId(options.tenantId)
        : null;
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.generateId = options.generateId ?? defaultIdGenerator;
    this.setTenantRlsContext = options.setTenantRlsContext ?? false;
  }

  isConfigured(): boolean {
    return Boolean(this.pool && typeof this.pool.query === 'function');
  }

  async saveDemoRequest(
    input: PublicHotelsDemoIntakeInput,
    projection: MaskedPublicIntakeProjection,
    tenantIdOverride?: string
  ): Promise<PublicDemoPersistedResult> {
    const client = assertPgClientConfigured(this.pool);
    const tenantId =
      tenantIdOverride !== undefined
        ? validateTenantId(tenantIdOverride)
        : this.defaultTenantId;

    const referenceId = this.generateId('demo');
    const query = buildInsertDemoRequestSql({
      referenceId,
      tenantId,
      input,
      projection,
      createdAtMs: this.nowMs(),
    });

    try {
      const res = await withOptionalTransaction(
        client,
        tenantId,
        this.setTenantRlsContext,
        (tx) => tx.query<{ reference_id: string }>(query.text, query.values)
      );
      if (res.rowCount !== 1) {
        throw new Gm25PgRepositoryError(
          500,
          'INSERT_RETURNED_EMPTY',
          'Database insert for demo request did not persist exactly one row.'
        );
      }
      return { referenceId };
    } catch (err) {
      mapPgConflictOrThrow(err, 'Demo request reference conflict.');
    }
  }

  async saveSupportTicket(
    input: PublicContactSupportIntakeInput,
    projection: MaskedPublicIntakeProjection,
    tenantIdOverride?: string
  ): Promise<PublicSupportPersistedResult> {
    const client = assertPgClientConfigured(this.pool);
    const tenantId =
      tenantIdOverride !== undefined
        ? validateTenantId(tenantIdOverride)
        : this.defaultTenantId;

    const referenceId = this.generateId('sup');
    const query = buildInsertSupportTicketSql({
      referenceId,
      tenantId,
      input,
      projection,
      createdAtMs: this.nowMs(),
    });

    try {
      const res = await withOptionalTransaction(
        client,
        tenantId,
        this.setTenantRlsContext,
        (tx) => tx.query<{ reference_id: string }>(query.text, query.values)
      );
      if (res.rowCount !== 1) {
        throw new Gm25PgRepositoryError(
          500,
          'INSERT_RETURNED_EMPTY',
          'Database insert for support ticket did not persist exactly one row.'
        );
      }
      return { referenceId };
    } catch (err) {
      mapPgConflictOrThrow(err, 'Support ticket reference conflict.');
    }
  }

  async listDemoRequestsByTenant(params: {
    tenantId: string;
    limit?: number;
  }): Promise<Gm25DemoRequestRecord[]> {
    const client = assertPgClientConfigured(this.pool);
    const tenantId = validateTenantId(params.tenantId);
    const limit =
      typeof params.limit === 'number' && Number.isInteger(params.limit)
        ? Math.max(1, Math.min(200, params.limit))
        : 50;

    const res = await withOptionalTransaction(client, tenantId, this.setTenantRlsContext, (tx) => tx.query<{
      reference_id: string;
      tenant_id: string | null;
      destination: 'public.hotels.demo';
      venue_name: string;
      city: PanIndiaCityCode;
      corridor: string;
      contact_email_masked: string | null;
      shift_focus: string;
      estimated_headcount: number | null;
      rate_limit_bucket_key: string;
      created_at_ms: number | string;
    }>(GM25_SQL_LITERALS.LIST_DEMO_REQUESTS_BY_TENANT, [tenantId, limit]));

    return res.rows.map((row) => ({
      referenceId: String(row.reference_id),
      tenantId: row.tenant_id === null ? null : String(row.tenant_id),
      destination: 'public.hotels.demo',
      venueName: String(row.venue_name),
      city: row.city,
      corridor: String(row.corridor),
      contactEmailMasked:
        row.contact_email_masked === null ? null : String(row.contact_email_masked),
      shiftFocus: String(row.shift_focus),
      estimatedHeadcount:
        row.estimated_headcount === null || row.estimated_headcount === undefined
          ? null
          : Number(row.estimated_headcount),
      rateLimitBucketKey: String(row.rate_limit_bucket_key),
      createdAtMs: Number(row.created_at_ms),
    }));
  }

  async getDemoRequestByReference(params: {
    tenantId: string;
    referenceId: string;
  }): Promise<Gm25DemoRequestRecord | null> {
    const client = assertPgClientConfigured(this.pool);
    const tenantId = validateTenantId(params.tenantId);
    const referenceId = validateSafeEntityId(params.referenceId, 'referenceId');

    const res = await withOptionalTransaction(client, tenantId, this.setTenantRlsContext, (tx) => tx.query<{
      reference_id: string;
      tenant_id: string | null;
      destination: 'public.hotels.demo';
      venue_name: string;
      city: PanIndiaCityCode;
      corridor: string;
      contact_email_masked: string | null;
      shift_focus: string;
      estimated_headcount: number | null;
      rate_limit_bucket_key: string;
      created_at_ms: number | string;
    }>(GM25_SQL_LITERALS.GET_DEMO_REQUEST_BY_REFERENCE, [tenantId, referenceId]));

    const row = res.rows[0];
    if (!row) return null;

    return {
      referenceId: String(row.reference_id),
      tenantId: row.tenant_id === null ? null : String(row.tenant_id),
      destination: 'public.hotels.demo',
      venueName: String(row.venue_name),
      city: row.city,
      corridor: String(row.corridor),
      contactEmailMasked:
        row.contact_email_masked === null ? null : String(row.contact_email_masked),
      shiftFocus: String(row.shift_focus),
      estimatedHeadcount:
        row.estimated_headcount === null || row.estimated_headcount === undefined
          ? null
          : Number(row.estimated_headcount),
      rateLimitBucketKey: String(row.rate_limit_bucket_key),
      createdAtMs: Number(row.created_at_ms),
    };
  }

  async getSupportTicketByReference(params: {
    tenantId: string;
    referenceId: string;
  }): Promise<Gm25SupportTicketRecord | null> {
    const client = assertPgClientConfigured(this.pool);
    const tenantId = validateTenantId(params.tenantId);
    const referenceId = validateSafeEntityId(params.referenceId, 'referenceId');

    const res = await withOptionalTransaction(client, tenantId, this.setTenantRlsContext, (tx) => tx.query<{
      reference_id: string;
      tenant_id: string | null;
      destination: 'public.contact.support';
      channel: SupportDeskChannel;
      city: PanIndiaCityCode;
      corridor: string;
      subject: string;
      message: string;
      reporter_email_masked: string | null;
      rate_limit_bucket_key: string;
      created_at_ms: number | string;
    }>(GM25_SQL_LITERALS.GET_SUPPORT_TICKET_BY_REFERENCE, [tenantId, referenceId]));

    const row = res.rows[0];
    if (!row) return null;

    return {
      referenceId: String(row.reference_id),
      tenantId: row.tenant_id === null ? null : String(row.tenant_id),
      destination: 'public.contact.support',
      channel: row.channel,
      city: row.city,
      corridor: String(row.corridor),
      subject: String(row.subject),
      message: String(row.message),
      reporterEmailMasked:
        row.reporter_email_masked === null ? null : String(row.reporter_email_masked),
      rateLimitBucketKey: String(row.rate_limit_bucket_key),
      createdAtMs: Number(row.created_at_ms),
    };
  }
}

// ============================================================================
// 2. Concrete PG Repository: Settlement Webhook & CAS State Persistence
// ============================================================================

export interface TenantWebhookPersistenceInput extends WebhookSettlementPersistenceInput {
  tenantId?: string;
}

export interface Gm25SettlementRecord {
  tenantId: string;
  settlementId: string;
  payeeId: string;
  disbursementRail: DirectBankDbtRail;
  amountPaise: bigint;
  workerFeePaise: 0n;
  utrReference: string;
  state: WebhookConfirmationState;
  version: number;
  updatedAtMs: number;
}

export interface Gm25WebhookRecordResult {
  ledgerEventId: string;
  disposition: 'ACCEPTED_NEW' | 'IDEMPOTENT_REPLAY';
  state: WebhookConfirmationState;
  version: number;
}

export interface Gm25WebhookSettlementPgOptions {
  tenantId?: string;
  setTenantRlsContext?: boolean;
  generateId?: (prefix: string) => string;
}

function assertSettlementMoneyAndRailInvariants(envelope: NormalizedWebhookPayoutEnvelope): {
  amountPaiseStr: string;
  workerFeePaiseStr: '0';
} {
  const amountPaise = parseStrictPaiseBigInt(envelope.amountPaise, 'amountPaise');
  if (amountPaise <= 0n) {
    throw new Gm25PgRepositoryError(
      422,
      'INVALID_PAISE_AMOUNT',
      'amountPaise must be strictly positive bigint paise.'
    );
  }

  const workerFeePaise = parseStrictPaiseBigInt(envelope.workerFeePaise, 'workerFeePaise');
  if (workerFeePaise !== WORKER_FEE_PAISE_INVARIANT) {
    throw new Gm25PgRepositoryError(
      422,
      'NON_ZERO_WORKER_FEE_FORBIDDEN',
      `₹0 worker fee invariant violated: received ${workerFeePaise.toString(10)} paise.`
    );
  }

  if (FORBIDDEN_WALLET_RAIL_RE.test(envelope.disbursementRail) || !['BANK_DBT_IMPS','BANK_DBT_NEFT','BANK_DBT_RTGS','BANK_DBT_UPI_BANK'].includes(envelope.disbursementRail)) {
    throw new Gm25PgRepositoryError(
      422,
      'ZERO_WALLET_INVARIANT_VIOLATION',
      `Wallet/stored-value rail '${envelope.disbursementRail}' forbidden; direct bank DBT only.`
    );
  }

  return {
    amountPaiseStr: amountPaise.toString(10),
    workerFeePaiseStr: '0',
  };
}

export class Gm25WebhookSettlementRepository implements IGm25WebhookSettlementRepository {
  private readonly pool: PgPoolLike | PgQueryableClient | null | undefined;
  private readonly defaultTenantId?: string;
  private readonly setTenantRlsContext: boolean;
  private readonly generateId: (prefix: string) => string;

  constructor(
    pool: PgPoolLike | PgQueryableClient | null | undefined,
    options: Gm25WebhookSettlementPgOptions = {}
  ) {
    this.pool = pool;
    if (options.tenantId !== undefined) {
      this.defaultTenantId = validateTenantId(options.tenantId);
    }
    this.setTenantRlsContext = options.setTenantRlsContext ?? false;
    this.generateId = options.generateId ?? defaultIdGenerator;
  }

  isConfigured(): boolean {
    return Boolean(this.pool && typeof this.pool.query === 'function');
  }

  private resolveTenantId(override?: string): string {
    return validateTenantId(override ?? this.defaultTenantId);
  }

  async getSettlementById(params: {
    tenantId: string;
    settlementId: string;
  }): Promise<Gm25SettlementRecord | null> {
    const client = assertPgClientConfigured(this.pool);
    const tenantId = validateTenantId(params.tenantId);
    const settlementId = validateSafeEntityId(params.settlementId, 'settlementId');

    const res = await withOptionalTransaction(client, tenantId, this.setTenantRlsContext, (tx) => tx.query<{
      tenant_id: string;
      settlement_id: string;
      payee_id: string;
      disbursement_rail: DirectBankDbtRail;
      amount_paise: string | bigint;
      worker_fee_paise: string | bigint;
      utr_reference: string;
      state: WebhookConfirmationState;
      version: number | string;
      updated_at_ms: number | string;
    }>(GM25_SQL_LITERALS.SELECT_SETTLEMENT_CURRENT, [tenantId, settlementId]));

    const row = res.rows[0];
    if (!row) return null;

    const amountPaise = parseStrictPaiseBigInt(row.amount_paise, 'amount_paise');
    const workerFeePaise = parseStrictPaiseBigInt(row.worker_fee_paise, 'worker_fee_paise');
    if (workerFeePaise !== WORKER_FEE_PAISE_INVARIANT) {
      throw new Gm25PgRepositoryError(
        422,
        'NON_ZERO_WORKER_FEE_FORBIDDEN',
        'Stored settlement row violated ₹0 worker fee invariant.'
      );
    }

    return {
      tenantId: String(row.tenant_id),
      settlementId: String(row.settlement_id),
      payeeId: String(row.payee_id),
      disbursementRail: row.disbursement_rail,
      amountPaise,
      workerFeePaise: 0n,
      utrReference: String(row.utr_reference),
      state: row.state,
      version: Number(row.version),
      updatedAtMs: Number(row.updated_at_ms),
    };
  }

  async recordSettlementWebhook(
    entry: TenantWebhookPersistenceInput
  ): Promise<Gm25WebhookRecordResult> {
    const client = assertPgClientConfigured(this.pool);
    const tenantId = this.resolveTenantId(entry.tenantId);
    const { receivedAtMs } = entry;
    // Defense in depth for callers outside the HTTP normalizer.
    const utrReference = normalizeCanonicalUtr(entry.envelope.utr_reference);
    if (utrReference === null) throw new Gm25PgRepositoryError(422, 'INVALID_UTR_REFERENCE', 'Invalid bank UTR.');
    const envelope = { ...entry.envelope, utr_reference: utrReference };
    const { amountPaiseStr, workerFeePaiseStr } = assertSettlementMoneyAndRailInvariants(envelope);
    envelope.payloadHash = computeWebhookPayloadHash(envelope);
    if (typeof client.connect !== 'function') {
      throw new Gm25PgRepositoryError(503, 'DB_TRANSACTION_REQUIRED', 'Settlement webhook requires a dedicated durable transaction.');
    }

    try {
      return await withOptionalTransaction(
        client,
        tenantId,
        this.setTenantRlsContext,
        async (tx) => {
          // Lock all intersecting identities in a stable order, across processes.
          // The transaction releases locks only on COMMIT/ROLLBACK; RLS stays in force.
          const identities = [
            `gm25:${tenantId}:key:${envelope.idempotency_key}`,
            `gm25:${tenantId}:utr:${envelope.utr_reference}`,
            `gm25:${tenantId}:settlement:${envelope.settlementId}`,
          ].sort();
          for (const identity of identities) await tx.query(GM25_SQL_LITERALS.LOCK_WEBHOOK_IDENTITY, [identity]);

          // 1. Check idempotency_key and canonical utr_reference within tenant scope
          const dedupeRes = await tx.query<{
            ledger_event_id: string;
            tenant_id: string;
            settlement_id: string;
            idempotency_key: string;
            utr_reference: string;
            payload_hash: string;
            state: WebhookConfirmationState;
            last_event_id: string;
            amount_paise: string | bigint;
            worker_fee_paise: string | bigint;
            updated_at_ms: number | string;
          }>(GM25_SQL_LITERALS.SELECT_WEBHOOK_DEDUPE, [
            tenantId,
            envelope.idempotency_key,
            envelope.utr_reference,
          ]);

          if (dedupeRes.rows.length > 0) {
            for (const existing of dedupeRes.rows) {
              const sameKey = existing.idempotency_key === envelope.idempotency_key;
              const sameUtr = normalizeCanonicalUtr(existing.utr_reference) === envelope.utr_reference;
              if (!sameKey) {
                throw new Gm25PgRepositoryError(409, 'DUPLICATE_UTR', 'Bank UTR already belongs to another webhook identity.');
              }
              // Historical lowercase receipts are immutable. Compare their original
              // spelling's digest as well, never a different amount/payee/state.
              const sameHash = existing.payload_hash === envelope.payloadHash ||
                (sameUtr && existing.payload_hash === computeWebhookPayloadHash(envelope, existing.utr_reference));
              if (!sameUtr || !sameHash) {
                throw new Gm25PgRepositoryError(409, 'PAYLOAD_FINGERPRINT_MISMATCH', 'Conflicting webhook identity or payload.');
              }
            }
            const matched = dedupeRes.rows[0];
            const current = (await tx.query<{state: WebhookConfirmationState; version: string | number}>(
              GM25_SQL_LITERALS.SELECT_SETTLEMENT_CURRENT, [tenantId, matched.settlement_id]
            )).rows[0];
            if (!current) throw new Gm25PgRepositoryError(500, 'SETTLEMENT_MISSING', 'Receipt has no durable settlement.');
            return {
              ledgerEventId: String(matched.ledger_event_id),
              disposition: 'IDEMPOTENT_REPLAY',
              state: current.state,
              version: Number(current.version),
            };
          }

          // 2. Fetch current settlement row (for optimistic CAS & state transition guard)
          const currentSettlementRes = await tx.query<{
            tenant_id: string;
            settlement_id: string;
            payee_id: string;
            disbursement_rail: string;
            amount_paise: string | bigint;
            state: WebhookConfirmationState;
            version: number | string;
          }>(GM25_SQL_LITERALS.SELECT_SETTLEMENT_CURRENT, [
            tenantId,
            envelope.settlementId,
          ]);

          const existingSettlement = currentSettlementRes.rows[0];
          if (existingSettlement && (existingSettlement.payee_id !== envelope.payeeId ||
            existingSettlement.disbursement_rail !== envelope.disbursementRail ||
            formatStrictPaiseString(existingSettlement.amount_paise, 'amount_paise') !== amountPaiseStr)) {
            throw new Gm25PgRepositoryError(409, 'CONFLICT', 'Settlement payee, bank rail and amount are immutable.');
          }
          const currentState: WebhookConfirmationState = existingSettlement
            ? existingSettlement.state
            : HONEST_INITIAL_WEBHOOK_STATE;

          const transition = resolveWebhookTransition({
            currentState,
            eventType: envelope.eventType,
            signatureVerified: true,
          });
          if (!transition.ok) {
            throw new Gm25PgRepositoryError(409, 'CONFLICT', transition.message);
          }

          const targetState = entry.nextState ?? transition.nextState;
          if (targetState !== transition.nextState) {
            throw new Gm25PgRepositoryError(
              409,
              'CONFLICT',
              `Requested nextState '${targetState}' conflicts with transition result '${transition.nextState}'.`
            );
          }

          let nextVersion = 1;
          if (!existingSettlement) {
            const insertSettlementRes = await tx.query<{
              settlement_id: string;
              state: WebhookConfirmationState;
              version: number | string;
            }>(GM25_SQL_LITERALS.INSERT_SETTLEMENT_INITIAL, [
              tenantId,
              envelope.settlementId,
              envelope.payeeId,
              envelope.disbursementRail,
              amountPaiseStr,
              workerFeePaiseStr,
              envelope.utr_reference,
              targetState,
              receivedAtMs,
            ]);
            if (insertSettlementRes.rows.length === 0) {
              throw new Gm25PgRepositoryError(
                409,
                'CONFLICT',
                `Concurrent settlement creation race for '${envelope.settlementId}'.`
              );
            }
            nextVersion = Number(insertSettlementRes.rows[0].version);
          } else {
            const expectedVersion = Number(existingSettlement.version);
            const casUpdateRes = await tx.query<{
              settlement_id: string;
              state: WebhookConfirmationState;
              version: number | string;
            }>(GM25_SQL_LITERALS.UPDATE_SETTLEMENT_CAS, [
              targetState,
              envelope.utr_reference,
              envelope.disbursementRail,
              amountPaiseStr,
              workerFeePaiseStr,
              receivedAtMs,
              tenantId,
              envelope.settlementId,
              expectedVersion,
            ]);
            if (casUpdateRes.rows.length === 0) {
              throw new Gm25PgRepositoryError(
                409,
                'CONFLICT',
                `Optimistic CAS version conflict updating settlement '${envelope.settlementId}' at version ${expectedVersion}.`
              );
            }
            nextVersion = Number(casUpdateRes.rows[0].version);
          }

          // 3. Insert immutable webhook delivery row
          const ledgerEventId = this.generateId('wh_evt');
          const insertWhRes = await tx.query<{ ledger_event_id: string }>(
            GM25_SQL_LITERALS.INSERT_WEBHOOK_RECORD,
            [
              ledgerEventId,
              tenantId,
              envelope.provider,
              envelope.eventId,
              envelope.eventType,
              envelope.settlementId,
              envelope.payeeId,
              envelope.utr_reference,
              envelope.idempotency_key,
              envelope.disbursementRail,
              amountPaiseStr,
              workerFeePaiseStr,
              envelope.payloadHash,
              targetState,
              envelope.eventId,
              envelope.providerReason === undefined ? null : scrubGm25Text(envelope.providerReason),
              envelope.eventTimestampMs,
              receivedAtMs,
            ]
          );

          const persistedId = insertWhRes.rows[0]?.ledger_event_id;
          // A concurrent writer outside the identity-lock protocol must not leave
          // a settlement change without its receipt. Roll back before retrying.
          if (!persistedId) throw new Gm25PgRepositoryError(409, 'CONFLICT', 'Concurrent webhook receipt; retry the delivery.');
          return {
            ledgerEventId: String(persistedId),
            disposition: 'ACCEPTED_NEW',
            state: targetState,
            version: nextVersion,
          };
        }
      );
    } catch (err) {
      const constraint = typeof err === 'object' && err !== null && 'constraint' in err ? err.constraint : undefined;
      if (getPgErrorCode(err) === '23505' && typeof constraint === 'string' && [
        'uq_gm25_wh_tenant_utr_norm',
        'uq_gm25_settlements_tenant_utr_norm',
        'gm25_settlement_webhooks_tenant_id_utr_reference_key',
        'gm25_settlements_tenant_id_utr_reference_key',
      ].includes(constraint)) {
        throw new Gm25PgRepositoryError(409, 'DUPLICATE_UTR', 'Bank UTR already exists for this tenant.', err);
      }
      mapPgConflictOrThrow(err, 'Settlement webhook conflict.');
    }
  }
}

// ============================================================================
// 3. Concrete PG Repository: Append-Only SHA-256 Event Ledger
// ============================================================================

export interface Gm25EventLedgerPgOptions {
  setTenantRlsContext?: boolean;
}

export interface AppendTenantLedgerEntryParams {
  tenantId: string;
  input: Gm25LedgerEventInput;
  expectedHeadSeq?: number;
}

export type PersistedLedgerRow = {
  tenant_id: string;
  seq: number | string;
  event_id: string;
  booking_id: string;
  stage: Gm25LedgerStage;
  occurred_at_iso: string;
  actor_id: string;
  metadata_json: unknown;
  worker_wage_paise: string | bigint;
  agency_commission_paise: string | bigint;
  platform_fee_paise: string | bigint;
  worker_fee_paise: string | bigint;
  gross_taxable_paise: string | bigint;
  gst_paise: string | bigint;
  gross_with_gst_paise: string | bigint;
  tds_paise: string | bigint;
  net_payable_paise: string | bigint;
  payload_hash: string;
  prev_hash: string;
  entry_hash: string;
};

function parseLedgerMetadata(
  raw: unknown
): Readonly<Record<string, string | number | boolean | null>> {
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return Object.freeze({ ...(parsed as Record<string, string | number | boolean | null>) });
      }
    } catch {
      throw new Gm25PgRepositoryError(
        500,
        'CORRUPT_LEDGER_METADATA',
        'Stored ledger metadata_json is not valid JSON object.'
      );
    }
  }
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    return Object.freeze({ ...(raw as Record<string, string | number | boolean | null>) });
  }
  return Object.freeze({});
}

function mapLedgerRowToEntry(row: PersistedLedgerRow): Gm25LedgerEntry {
  const workerWagePaise = parseStrictPaiseBigInt(row.worker_wage_paise, 'worker_wage_paise');
  const agencyCommissionPaise = parseStrictPaiseBigInt(
    row.agency_commission_paise,
    'agency_commission_paise'
  );
  const platformFeePaise = parseStrictPaiseBigInt(row.platform_fee_paise, 'platform_fee_paise');
  const workerFeePaise = parseStrictPaiseBigInt(row.worker_fee_paise, 'worker_fee_paise');
  const grossTaxablePaise = parseStrictPaiseBigInt(
    row.gross_taxable_paise,
    'gross_taxable_paise'
  );
  const gstPaise = parseStrictPaiseBigInt(row.gst_paise, 'gst_paise');
  const grossWithGstPaise = parseStrictPaiseBigInt(
    row.gross_with_gst_paise,
    'gross_with_gst_paise'
  );
  const tdsPaise = parseStrictPaiseBigInt(row.tds_paise, 'tds_paise');
  const netPayablePaise = parseStrictPaiseBigInt(row.net_payable_paise, 'net_payable_paise');

  if (workerFeePaise !== LEDGER_WORKER_FEE_PAISE_INVARIANT) {
    throw new Gm25PgRepositoryError(
      422,
      'NON_ZERO_WORKER_FEE_FORBIDDEN',
      'Stored ledger row violated ₹0 worker fee invariant.'
    );
  }

  const financials: LedgerPaiseBreakdown = Object.freeze({
    workerWagePaise,
    agencyCommissionPaise,
    platformFeePaise,
    workerFeePaise,
    grossTaxablePaise,
    gstPaise,
    grossWithGstPaise,
    tdsPaise,
    netPayablePaise,
  });

  const seqNum = typeof row.seq === 'number' ? row.seq : Number.parseInt(String(row.seq), 10);

  return Object.freeze({
    seq: seqNum,
    eventId: String(row.event_id),
    bookingId: String(row.booking_id),
    stage: row.stage,
    occurredAtIso: String(row.occurred_at_iso),
    actorId: String(row.actor_id),
    metadata: parseLedgerMetadata(row.metadata_json),
    financials,
    payloadHash: String(row.payload_hash),
    prevHash: String(row.prev_hash),
    entryHash: String(row.entry_hash),
  });
}

export class Gm25EventLedgerRepository {
  private readonly pool: PgPoolLike | PgQueryableClient | null | undefined;
  private readonly setTenantRlsContext: boolean;

  constructor(
    pool: PgPoolLike | PgQueryableClient | null | undefined,
    options: Gm25EventLedgerPgOptions = {}
  ) {
    this.pool = pool;
    this.setTenantRlsContext = options.setTenantRlsContext ?? false;
  }

  isConfigured(): boolean {
    return Boolean(this.pool && typeof this.pool.query === 'function');
  }

  async appendEntry(params: AppendTenantLedgerEntryParams): Promise<Gm25LedgerEntry> {
    const client = assertPgClientConfigured(this.pool);
    const tenantId = validateTenantId(params.tenantId);
    const { input, expectedHeadSeq } = params;

    // Enforce ₹0 worker fee & BigInt paise conservation BEFORE touching PG
    const conservation = verifyPaiseConservation(input.financials);
    if (!conservation.ok) {
      throw new Gm25PgRepositoryError(
        422,
        conservation.code === 'NON_ZERO_WORKER_FEE'
          ? 'NON_ZERO_WORKER_FEE_FORBIDDEN'
          : conservation.code,
        conservation.message
      );
    }

    // Also run domain contract validation on IDs / ISO / stage via appendLedgerEvent
    try {
      appendLedgerEvent([], input);
    } catch (err) {
      throw new Gm25PgRepositoryError(
        422,
        'INVALID_LEDGER_INPUT',
        err instanceof Error ? err.message : 'Invalid ledger event input.',
        err
      );
    }

    try {
      return await withOptionalTransaction(
        client,
        tenantId,
        this.setTenantRlsContext,
        async (tx) => {
          const headRes = await tx.query<{ seq: number | string; entry_hash: string }>(
            GM25_SQL_LITERALS.SELECT_LEDGER_HEAD,
            [tenantId, input.bookingId]
          );

          const head = headRes.rows[0];
          const currentHeadSeq = head
            ? typeof head.seq === 'number'
              ? head.seq
              : Number.parseInt(String(head.seq), 10)
            : 0;

          if (expectedHeadSeq !== undefined && currentHeadSeq !== expectedHeadSeq) {
            throw new Gm25PgRepositoryError(
              409,
              'CONFLICT',
              `Optimistic CAS ledger head mismatch for booking '${input.bookingId}': expected seq ${expectedHeadSeq}, found ${currentHeadSeq}.`
            );
          }

          const seq = currentHeadSeq + 1;
          const prevHash = head ? String(head.entry_hash) : GENESIS_LEDGER_PREV_HASH;
          const metadataSnapshot = { ...input.metadata };
          const payloadHash = computeLedgerPayloadHash({
            eventId: input.eventId,
            bookingId: input.bookingId,
            stage: input.stage,
            occurredAtIso: input.occurredAtIso,
            actorId: input.actorId,
            metadata: metadataSnapshot,
            financials: input.financials,
          });
          const entryHash = computeLedgerEntryHash({
            seq,
            prevHash,
            stage: input.stage,
            eventId: input.eventId,
            bookingId: input.bookingId,
            occurredAtIso: input.occurredAtIso,
            payloadHash,
          });

          const insertRes = await tx.query<PersistedLedgerRow>(
            GM25_SQL_LITERALS.INSERT_LEDGER_ENTRY,
            [
              tenantId,
              seq,
              input.eventId,
              input.bookingId,
              input.stage,
              input.occurredAtIso,
              input.actorId,
              JSON.stringify(metadataSnapshot),
              formatStrictPaiseString(input.financials.workerWagePaise, 'workerWagePaise'),
              formatStrictPaiseString(
                input.financials.agencyCommissionPaise,
                'agencyCommissionPaise'
              ),
              formatStrictPaiseString(input.financials.platformFeePaise, 'platformFeePaise'),
              '0',
              formatStrictPaiseString(input.financials.grossTaxablePaise, 'grossTaxablePaise'),
              formatStrictPaiseString(input.financials.gstPaise, 'gstPaise'),
              formatStrictPaiseString(input.financials.grossWithGstPaise, 'grossWithGstPaise'),
              formatStrictPaiseString(input.financials.tdsPaise, 'tdsPaise'),
              formatStrictPaiseString(input.financials.netPayablePaise, 'netPayablePaise'),
              payloadHash,
              prevHash,
              entryHash,
            ]
          );

          const inserted = insertRes.rows[0];
          if (!inserted) {
            throw new Gm25PgRepositoryError(500, 'INSERT_RETURNED_EMPTY', 'Ledger entry not persisted.');
          }

          return mapLedgerRowToEntry(inserted);
        }
      );
    } catch (err) {
      mapPgConflictOrThrow(
        err,
        `Ledger append conflict for booking '${input.bookingId}' / eventId '${input.eventId}'.`
      );
    }
  }

  async getBookingLedgerChain(params: {
    tenantId: string;
    bookingId: string;
  }): Promise<Gm25LedgerEntry[]> {
    const client = assertPgClientConfigured(this.pool);
    const tenantId = validateTenantId(params.tenantId);
    const bookingId = validateSafeEntityId(params.bookingId, 'bookingId');

    const res = await withOptionalTransaction(client, tenantId, this.setTenantRlsContext, (tx) => tx.query<PersistedLedgerRow>(
      GM25_SQL_LITERALS.SELECT_LEDGER_CHAIN_BY_BOOKING,
      [tenantId, bookingId]
    ));

    if (res.rows.length === 0) {
      return [];
    }

    return res.rows.map(mapLedgerRowToEntry);
  }

  async verifyBookingLedger(params: {
    tenantId: string;
    bookingId: string;
  }): Promise<LedgerVerificationResult> {
    const chain = await this.getBookingLedgerChain(params);
    return verifyEventLedgerChain(chain);
  }
}

export function createGm25PgRepositories(
  pool: PgPoolLike | PgQueryableClient | null | undefined,
  options: {
    tenantId?: string;
    setTenantRlsContext?: boolean;
    nowMs?: () => number;
    generateId?: (prefix: string) => string;
  } = {}
) {
  return {
    publicIntake: new Gm25PublicIntakeRepository(pool, {
      tenantId: options.tenantId,
      nowMs: options.nowMs,
      generateId: options.generateId,
      setTenantRlsContext: options.setTenantRlsContext,
    }),
    webhookSettlement: new Gm25WebhookSettlementRepository(pool, {
      tenantId: options.tenantId,
      setTenantRlsContext: options.setTenantRlsContext,
      generateId: options.generateId,
    }),
    eventLedger: new Gm25EventLedgerRepository(pool, {
      setTenantRlsContext: options.setTenantRlsContext,
    }),
  };
}
