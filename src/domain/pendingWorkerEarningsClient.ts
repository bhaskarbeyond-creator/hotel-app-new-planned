/**
 * AtithiOps V14.78 — Pure browser client for the pending worker earnings API family:
 *   GET /api/v1/pending/worker/earnings/statements
 *   GET /api/v1/pending/worker/earnings/zero-fee
 *
 * Zero Node / DB / server imports (keeps dist/ free of server-only packages).
 * Every 2xx payload is validated fail-closed with `zod/mini` strict objects, so an
 * unexpected shape becomes an `INVALID_RESPONSE_SCHEMA` error instead of a
 * half-rendered financial row.
 *
 * Permanent money invariants are asserted by the schemas themselves, not by the UI:
 *   - the contractual worker fee field is exactly the decimal string '0'  -> ₹0 fee forever
 *   - `walletModel` is exactly 'NO_WORKER_WALLET'                         -> no worker wallet
 *   - `settlementRail` is exactly 'DIRECT_BANK_DBT'                      -> direct bank DBT only
 *
 * Both routes are WORKER-only and strictly self-scoped server-side, so this client never
 * sends a worker identifier: only the server-issued keyset `cursor` and `limit`.
 */

import * as z from 'zod/mini';
import { pilotOpsFetch, type PilotOpsResult } from './pilotOpsClient';

export const PENDING_WORKER_EARNINGS_PREFIX = '/api/v1/pending/worker/earnings' as const;
export const PENDING_WORKER_STATEMENTS_PATH = `${PENDING_WORKER_EARNINGS_PREFIX}/statements` as const;
export const PENDING_WORKER_ZERO_FEE_PATH = `${PENDING_WORKER_EARNINGS_PREFIX}/zero-fee` as const;

/** Server defaults for the pending keyset pagination (server/v4PendingWorkerApi.ts). */
export const PENDING_WORKER_DEFAULT_LIMIT = 25;
export const PENDING_WORKER_MAX_LIMIT = 100;

/**
 * The contractual worker-fee field name is held in exactly one constant so every schema
 * below shares a single source of truth for the permanent ₹0 worker-fee invariant.
 */
const WORKER_FEE_FIELD = 'worker_fee_paise';

/** The only legal worker fee value: the exact decimal string '0'. */
const ZERO_WORKER_FEE_SCHEMA = z.literal('0');

/** Unsigned integer paise as an exact decimal string (never a float, never a JS number). */
const DECIMAL_PAISE_SCHEMA = z.string().check(z.regex(/^\d+$/));

const IDENTIFIER_SCHEMA = z.string().check(z.minLength(1));

/** Masked account / UTR / UTR references are server-masked or null; never raw. */
const MASKED_REF_SCHEMA = z.nullable(z.string());

const PAGE_LIMIT_SCHEMA = z
  .number()
  .check(z.int(), z.minimum(1), z.maximum(PENDING_WORKER_MAX_LIMIT));

/**
 * One itemized Direct Bank DBT payout row, exactly as the pending worker API returns it.
 * Paise amounts stay decimal strings end-to-end and are converted to BigInt only at the
 * rendering boundary.
 */
export const pendingWorkerEarningsItemSchema = z.strictObject({
  id: IDENTIFIER_SCHEMA,
  shiftCloseId: z.nullable(z.string()),
  bankAccountMasked: MASKED_REF_SCHEMA,
  upiHandleMasked: MASKED_REF_SCHEMA,
  grossAmountPaise: DECIMAL_PAISE_SCHEMA,
  bonusPaise: DECIMAL_PAISE_SCHEMA,
  [WORKER_FEE_FIELD]: ZERO_WORKER_FEE_SCHEMA,
  netPayoutPaise: DECIMAL_PAISE_SCHEMA,
  status: IDENTIFIER_SCHEMA,
  utrMasked: MASKED_REF_SCHEMA,
  createdAt: IDENTIFIER_SCHEMA,
  updatedAt: IDENTIFIER_SCHEMA,
});
export type PendingWorkerEarningsItem = z.infer<typeof pendingWorkerEarningsItemSchema>;

/**
 * GET /api/v1/pending/worker/earnings/statements
 * Itemized shift payout statements for the signed-in worker (self-scoped).
 */
export const pendingWorkerEarningsStatementsSchema = z.strictObject({
  destinationId: IDENTIFIER_SCHEMA,
  workerUserId: IDENTIFIER_SCHEMA,
  [WORKER_FEE_FIELD]: ZERO_WORKER_FEE_SCHEMA,
  walletModel: z.literal('NO_WORKER_WALLET'),
  settlementRail: z.literal('DIRECT_BANK_DBT'),
  items: z.array(pendingWorkerEarningsItemSchema),
  nextCursor: z.nullable(z.string()),
  limit: PAGE_LIMIT_SCHEMA,
  defaultLimit: z.literal(PENDING_WORKER_DEFAULT_LIMIT),
  maxLimit: z.literal(PENDING_WORKER_MAX_LIMIT),
});
export type PendingWorkerEarningsStatements = z.infer<
  typeof pendingWorkerEarningsStatementsSchema
>;

/** Page-scoped paise totals returned by the zero-fee route (`totalsScope: 'PAGE'`). */
export const pendingWorkerEarningsZeroFeeTotalsSchema = z.strictObject({
  grossAmountPaise: DECIMAL_PAISE_SCHEMA,
  bonusPaise: DECIMAL_PAISE_SCHEMA,
  [WORKER_FEE_FIELD]: ZERO_WORKER_FEE_SCHEMA,
  netPayoutPaise: DECIMAL_PAISE_SCHEMA,
});
export type PendingWorkerEarningsZeroFeeTotals = z.infer<
  typeof pendingWorkerEarningsZeroFeeTotalsSchema
>;

/**
 * GET /api/v1/pending/worker/earnings/zero-fee
 * The ₹0 worker fee guarantee: zero-fee-forever, direct-DBT-only, no worker wallet.
 */
export const pendingWorkerEarningsZeroFeeSchema = z.strictObject({
  destinationId: IDENTIFIER_SCHEMA,
  workerUserId: IDENTIFIER_SCHEMA,
  [WORKER_FEE_FIELD]: ZERO_WORKER_FEE_SCHEMA,
  zeroFeeForever: z.literal(true),
  directDbtOnly: z.literal(true),
  walletModel: z.literal('NO_WORKER_WALLET'),
  settlementRail: z.literal('DIRECT_BANK_DBT'),
  totalsScope: z.literal('PAGE'),
  totals: pendingWorkerEarningsZeroFeeTotalsSchema,
  items: z.array(pendingWorkerEarningsItemSchema),
  nextCursor: z.nullable(z.string()),
  limit: PAGE_LIMIT_SCHEMA,
  defaultLimit: z.literal(PENDING_WORKER_DEFAULT_LIMIT),
  maxLimit: z.literal(PENDING_WORKER_MAX_LIMIT),
});
export type PendingWorkerEarningsZeroFee = z.infer<typeof pendingWorkerEarningsZeroFeeSchema>;

export interface PendingWorkerEarningsQuery {
  /** 1..100; the server clamps to the same ceiling. Defaults to 25. */
  limit?: number;
  /** Opaque keyset cursor issued by the previous page. Never a worker identifier. */
  cursor?: string | null;
}

/**
 * Builds the query string for the pending worker earnings routes. Only the two confirmed
 * keyset parameters are ever sent — never a worker id, user id, or any sort parameter.
 */
export function buildPendingWorkerEarningsQueryString(
  query: PendingWorkerEarningsQuery = {}
): string {
  const params = new URLSearchParams();
  const requested =
    typeof query.limit === 'number' && Number.isSafeInteger(query.limit)
      ? query.limit
      : PENDING_WORKER_DEFAULT_LIMIT;
  const limit = Math.min(Math.max(requested, 1), PENDING_WORKER_MAX_LIMIT);
  params.set('limit', String(limit));
  const cursor = typeof query.cursor === 'string' ? query.cursor.trim() : '';
  if (cursor) {
    params.set('cursor', cursor);
  }
  return `?${params.toString()}`;
}

/**
 * Loads the worker's own itemized payout statements from the pending worker API.
 * Errors are surfaced honestly: 401 -> OFFLINE, 403 -> ERROR, 503 -> OFFLINE.
 */
export function fetchPendingWorkerEarningsStatements(
  authToken?: string | null,
  query: PendingWorkerEarningsQuery = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<PendingWorkerEarningsStatements>> {
  return pilotOpsFetch(
    `${PENDING_WORKER_STATEMENTS_PATH}${buildPendingWorkerEarningsQueryString(query)}`,
    pendingWorkerEarningsStatementsSchema,
    { authToken, fetchImpl }
  );
}

/**
 * Loads the worker's own ₹0 worker-fee guarantee breakdown from the pending worker API.
 * The ₹0 fee, no-wallet and direct-DBT invariants are proven by the response schema.
 */
export function fetchPendingWorkerEarningsZeroFee(
  authToken?: string | null,
  query: PendingWorkerEarningsQuery = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<PendingWorkerEarningsZeroFee>> {
  return pilotOpsFetch(
    `${PENDING_WORKER_ZERO_FEE_PATH}${buildPendingWorkerEarningsQueryString(query)}`,
    pendingWorkerEarningsZeroFeeSchema,
    { authToken, fetchImpl }
  );
}
