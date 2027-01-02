import { withTenantTx, STRICT_UUID_REGEX, type QueryablePool } from './db';
import {
  MAX_PAYOUT_BATCH_LIMIT,
  DEFAULT_PAYOUT_LEASE_SECONDS,
  claimNextPayoutBatch,
  completePayoutClaim,
  reclaimExpiredPayoutClaims,
  type PayoutOutboxRecord,
} from './pgRepositories';

export type PayoutJob = PayoutOutboxRecord;

export type PayoutDispatchOutcome =
  | { status: 'SUCCEEDED'; providerUtr: string }
  | { status: 'RETRYABLE_FAILURE'; error: string }
  | { status: 'PERMANENT_FAILURE'; error: string }
  | { status: 'AMBIGUOUS_OUTCOME'; error: string }
  | { status: 'NOT_DISPATCHED'; error: string };

export const PRE_DISPATCH_REJECTION_CODES = new Set([
  'PROVIDER_NOT_CONFIGURED',
  'PROVIDER_DISPATCH_DISABLED',
  'LIVE_RAZORPAYX_NOT_ENABLED_IN_SANDBOX',
]);

export class PayoutPreDispatchError extends Error {
  readonly code: 'PROVIDER_NOT_CONFIGURED' | 'PROVIDER_DISPATCH_DISABLED' | string;

  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = 'PayoutPreDispatchError';
    this.code = code;
  }
}

function isProvenPreDispatchError(err: unknown): boolean {
  if (err instanceof PayoutPreDispatchError) return true;
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const codeVal = String((err as { code?: unknown }).code ?? '').trim();
    if (PRE_DISPATCH_REJECTION_CODES.has(codeVal)) return true;
  }
  if (err instanceof Error) {
    const msg = err.message.trim();
    return PRE_DISPATCH_REJECTION_CODES.has(msg);
  }
  return false;
}

export type PayoutLookupOutcome =
  | 'NOT_FOUND'
  | { status: 'SUCCEEDED'; providerUtr: string }
  | { status: 'FAILED'; error: string }
  | { status: 'PENDING' };

const PENDING_RECONCILIATION_MARKER = '[PROVIDER_PENDING_RECONCILIATION]';

export interface PayoutProviderAdapter {
  readonly name: string;
  /**
   * V14.26.3 P0-01: Must be explicitly set to `true` only when the provider guarantees
   * strict idempotency on `job.idempotencyKey`. Defaults to `false` (fail closed:
   * ambiguous/reclaimed `NOT_FOUND` lookups quarantine instead of redispatching).
   */
  readonly supportsProviderIdempotency?: boolean;
  isConfigured(): boolean;
  /** V14.26.3 P2-06: Mandatory explicit gate (no fallback to `isConfigured()`). */
  isDispatchEnabled(): boolean;
  dispatchPayout(job: PayoutJob, signal?: AbortSignal): Promise<PayoutDispatchOutcome>;
  lookupPayoutStatus?(providerIdempotencyKey: string, signal?: AbortSignal): Promise<PayoutLookupOutcome>;
}

export interface RazorpayXAdapterConfig {
  keyId?: string;
  keySecret?: string;
  accountNumber?: string;
}

/**
 * Fail-closed RazorpayX sandbox adapter.
 * Never fabricates UTRs or fakes payout success when credentials are unset or in sandbox mode.
 * `isDispatchEnabled()` strictly returns `false` until live RazorpayX egress is enabled.
 */
export class RazorpayXSandboxAdapter implements PayoutProviderAdapter {
  readonly name = 'RAZORPAYX_SANDBOX';
  readonly supportsProviderIdempotency = false;
  private readonly keyId: string;
  private readonly keySecret: string;
  private readonly accountNumber: string;

  constructor(config?: RazorpayXAdapterConfig) {
    this.keyId = (config?.keyId ?? process.env.RAZORPAYX_KEY_ID ?? '').trim();
    this.keySecret = (config?.keySecret ?? process.env.RAZORPAYX_KEY_SECRET ?? '').trim();
    this.accountNumber = (config?.accountNumber ?? process.env.RAZORPAYX_ACCOUNT_NUMBER ?? '').trim();
  }

  isConfigured(): boolean {
    return Boolean(this.keyId && this.keySecret && this.accountNumber);
  }

  isDispatchEnabled(): boolean {
    // P2-05 / P2-06: Sandbox adapter never enables live external dispatch.
    return false;
  }

  async dispatchPayout(_job: PayoutJob, _signal?: AbortSignal): Promise<PayoutDispatchOutcome> {
    if (!this.isConfigured()) {
      throw new PayoutPreDispatchError('PROVIDER_NOT_CONFIGURED');
    }
    // Live RazorpayX HTTP egress requires explicit external gateway enablement.
    throw new PayoutPreDispatchError(
      'PROVIDER_DISPATCH_DISABLED',
      'LIVE_RAZORPAYX_NOT_ENABLED_IN_SANDBOX'
    );
  }
}

export interface PayoutDispatchCycleOptions {
  batchLimit?: number;
  leaseSeconds?: number;
  reclaimExpired?: boolean;
  baseBackoffSeconds?: number;
  maxBackoffSeconds?: number;
  dispatchTimeoutMs?: number;
  lookupTimeoutMs?: number;
}

export interface PayoutDispatchCycleSummary {
  skippedReason?: 'PROVIDER_NOT_CONFIGURED' | 'PROVIDER_DISPATCH_DISABLED';
  reclaimedCount: number;
  deadLetteredCount: number;
  deadLetteredIds: string[];
  claimedCount: number;
  succeededIds: string[];
  retryWaitIds: string[];
  failedPermanentIds: string[];
  pendingReconciliationIds: string[];
  ambiguousQuarantinedIds: string[];
  notDispatchedIds: string[];
  staleRejectedIds: string[];
  /** [CPO #008 P2] Jobs whose iteration threw an unexpected error and were recovered in-cycle. */
  unexpectedJobFailureIds: string[];
  /** Jobs whose failure could not even be recorded: the lease is left to expire and must be alerted on. */
  unrecoverableJobIds: string[];
}

export const SUBMISSION_UNKNOWN_MARKER = '[SUBMISSION_UNKNOWN_QUARANTINED]';

/**
 * The reason a provider-CONFIRMED payout is parked in PENDING_RECONCILIATION when the SUCCEEDED write hits
 * the duplicate-UTR guard. Exported so GET /api/payouts/reconcile counts exactly this reason (its SQL LIKE
 * parameter must not drift from the string the worker writes) and so tests can pin both sides.
 * NB: the call site below keeps the literal inline on purpose - server/v4PayoutPendingReconciliationSlaRunbook.test.ts
 * pins the runbook row against that literal, and a test must not be weakened to accommodate a refactor.
 */
export const DUPLICATE_PROVIDER_UTR_PENDING_RECONCILIATION_REASON = 'DUPLICATE_PROVIDER_UTR_PENDING_RECONCILIATION';
const LEASE_SAFETY_BUFFER_MS = 5_000;
const DEFAULT_DISPATCH_TIMEOUT_MS = 5_000;
const DEFAULT_LOOKUP_TIMEOUT_MS = 5_000;

export function sanitizeDiagnosticError(raw: unknown, maxLen = 500): string {
  if (typeof raw !== 'string') return 'DISPATCH_FAILURE';
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'DISPATCH_FAILURE';
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function appendLastErrorSql(): string {
  return `CASE
    WHEN last_error IS NULL OR btrim(last_error) = '' THEN $5
    ELSE left(last_error || ' | ' || $5, 2000)
  END`;
}

async function dispatchWithTimeout(
  adapter: PayoutProviderAdapter,
  job: PayoutJob,
  timeoutMs: number
): Promise<PayoutDispatchOutcome> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      adapter.dispatchPayout(job, controller.signal),
      new Promise<PayoutDispatchOutcome>((resolve) => {
        timer = setTimeout(() => {
          controller.abort(new Error(`DISPATCH_TIMEOUT_${timeoutMs}MS`));
          resolve({ status: 'AMBIGUOUS_OUTCOME', error: `DISPATCH_TIMEOUT_${timeoutMs}MS` });
        }, timeoutMs);
      }),
    ]);
  } catch (err) {
    // Proven pre-dispatch rejections (provider unconfigured or dispatch disabled before any egress call)
    // must return NOT_DISPATCHED so the fenced claim is released without burning attempts or quarantining.
    if (isProvenPreDispatchError(err)) {
      const code =
        err instanceof PayoutPreDispatchError ? err.code : err instanceof Error ? err.message : 'PROVIDER_NOT_CONFIGURED';
      return {
        status: 'NOT_DISPATCHED',
        error: sanitizeDiagnosticError(code),
      };
    }
    // P0-01: Any post-dispatch / runtime / abort / network fault MUST be treated as AMBIGUOUS_OUTCOME (never blind retry).
    return {
      status: 'AMBIGUOUS_OUTCOME',
      error: sanitizeDiagnosticError(err instanceof Error ? err.message : 'ADAPTER_ERROR'),
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function lookupWithTimeout(
  adapter: PayoutProviderAdapter,
  idempotencyKey: string,
  timeoutMs: number
): Promise<PayoutLookupOutcome | 'LOOKUP_TIMEOUT' | 'LOOKUP_ERROR'> {
  if (typeof adapter.lookupPayoutStatus !== 'function') {
    return 'LOOKUP_ERROR';
  }
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      adapter.lookupPayoutStatus(idempotencyKey, controller.signal),
      new Promise<'LOOKUP_TIMEOUT'>((resolve) => {
        timer = setTimeout(() => {
          controller.abort(new Error(`LOOKUP_TIMEOUT_${timeoutMs}MS`));
          resolve('LOOKUP_TIMEOUT');
        }, timeoutMs);
      }),
    ]);
  } catch {
    return 'LOOKUP_ERROR';
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * V14.26.3 P1-06: Re-reads live `(claim_owner, claim_generation, lease_expires_at)` from DB
 * immediately before external dispatch, ensuring ownership & generation still match and
 * remaining lease covers `dispatchTimeoutMs + lookupTimeoutMs + 5_000`.
 */
async function verifyClaimOwnershipAndHeadroom(
  pool: QueryablePool,
  tenantId: string,
  job: PayoutJob,
  workerId: string,
  requiredRemainingMs: number
): Promise<boolean> {
  return withTenantTx(pool, { tenantId }, async (client) => {
    const res = await client.query<{
      claim_owner: string | null;
      claim_generation: number | string;
      lease_expires_at: Date | string | null;
      remaining_ms: string | null;
    }>(
      `SELECT claim_owner,
              claim_generation,
              lease_expires_at,
              (EXTRACT(EPOCH FROM (lease_expires_at - NOW())) * 1000)::bigint::text AS remaining_ms
       FROM atithi_v14.payout_outbox
       WHERE tenant_id = $1
         AND id = $2::uuid
         AND status = 'DISPATCHING'`,
      [tenantId, job.id]
    );
    const row = res.rows[0];
    if (!row) return false;
    if (row.claim_owner !== workerId) return false;
    if (Number(row.claim_generation) !== job.claimGeneration) return false;
    if (!row.lease_expires_at || row.remaining_ms === null) return false;
    const remainingMs = Number(row.remaining_ms);
    if (!Number.isFinite(remainingMs) || remainingMs < requiredRemainingMs) return false;
    return true;
  });
}

async function transitionToRetryWait(
  pool: QueryablePool,
  tenantId: string,
  job: PayoutJob,
  workerId: string,
  diag: string,
  baseBackoffSeconds: number,
  maxBackoffSeconds: number
): Promise<boolean> {
  const delaySeconds = Math.min(
    maxBackoffSeconds,
    baseBackoffSeconds * Math.pow(2, Math.max(0, job.attempts - 1))
  );
  return withTenantTx(pool, { tenantId }, async (client) => {
    const res = await client.query<{ id: string }>(
      `UPDATE atithi_v14.payout_outbox
       SET status = 'RETRY_WAIT',
           next_attempt_at = now() + ($6 * interval '1 second'),
           lease_expires_at = NULL,
           claim_owner = NULL,
           last_error = ${appendLastErrorSql()}
       WHERE tenant_id = $1
         AND id = $2::uuid
         AND status = 'DISPATCHING'
         AND claim_generation = $3
         AND claim_owner = $4
         AND lease_expires_at IS NOT NULL
         AND lease_expires_at > NOW()
       RETURNING id`,
      [tenantId, job.id, job.claimGeneration, workerId, diag, delaySeconds]
    );
    return (res.rowCount ?? 0) > 0;
  });
}

async function releaseClaimNotDispatched(
  pool: QueryablePool,
  tenantId: string,
  job: PayoutJob,
  workerId: string,
  diag: string
): Promise<boolean> {
  return withTenantTx(pool, { tenantId }, async (client) => {
    const res = await client.query<{ id: string }>(
      `UPDATE atithi_v14.payout_outbox
       SET status = CASE WHEN attempts <= 1 THEN 'PENDING' ELSE 'RETRY_WAIT' END,
           attempts = GREATEST(0, attempts - 1),
           next_attempt_at = now(),
           lease_expires_at = NULL,
           claim_owner = NULL,
           last_error = ${appendLastErrorSql()}
       WHERE tenant_id = $1
         AND id = $2::uuid
         AND status = 'DISPATCHING'
         AND claim_generation = $3
         AND claim_owner = $4
         AND lease_expires_at IS NOT NULL
         AND lease_expires_at > NOW()
       RETURNING id`,
      [tenantId, job.id, job.claimGeneration, workerId, diag]
    );
    return (res.rowCount ?? 0) > 0;
  });
}

async function transitionToPendingReconciliation(
  pool: QueryablePool,
  tenantId: string,
  job: PayoutJob,
  workerId: string,
  diag: string
): Promise<boolean> {
  return withTenantTx(pool, { tenantId }, async (client) => {
    const res = await client.query<{ id: string }>(
      `UPDATE atithi_v14.payout_outbox
       SET status = 'PENDING_RECONCILIATION',
           lease_expires_at = NULL,
           claim_owner = NULL,
           last_error = ${appendLastErrorSql()}
       WHERE tenant_id = $1
         AND id = $2::uuid
         AND status = 'DISPATCHING'
         AND claim_generation = $3
         AND claim_owner = $4
         AND lease_expires_at IS NOT NULL
         AND lease_expires_at > NOW()
       RETURNING id`,
      [tenantId, job.id, job.claimGeneration, workerId, diag]
    );
    return (res.rowCount ?? 0) > 0;
  });
}

async function transitionToDeadLetter(
  pool: QueryablePool,
  tenantId: string,
  job: PayoutJob,
  workerId: string,
  diag: string
): Promise<boolean> {
  return withTenantTx(pool, { tenantId }, async (client) => {
    const res = await client.query<{ id: string }>(
      `UPDATE atithi_v14.payout_outbox
       SET status = 'DEAD_LETTER',
           lease_expires_at = NULL,
           claim_owner = NULL,
           last_error = ${appendLastErrorSql()}
       WHERE tenant_id = $1
         AND id = $2::uuid
         AND status = 'DISPATCHING'
         AND claim_generation = $3
         AND claim_owner = $4
         AND lease_expires_at IS NOT NULL
         AND lease_expires_at > NOW()
       RETURNING id`,
      [tenantId, job.id, job.claimGeneration, workerId, diag]
    );
    return (res.rowCount ?? 0) > 0;
  });
}

/**
 * Runs a single durable, fenced payout dispatch cycle for `tenantId`:
 *   0. Verifies `adapter.isConfigured()` AND mandatory `adapter.isDispatchEnabled()` BEFORE claiming rows.
 *   1. Reclaims expired `DISPATCHING` leases (moving exhausted rows to `DEAD_LETTER`).
 *   2. Claims due `PENDING` / `RETRY_WAIT` jobs with `FOR UPDATE SKIP LOCKED`.
 *   3. Checks full-cycle lease headroom (`dispatchTimeoutMs + lookupTimeoutMs + 5_000`) and re-reads
 *      live `(claim_owner, claim_generation, lease_expires_at)` from DB right before external dispatch.
 *   4. For reclaimed jobs or `attempts > 1`, invokes bounded `lookupPayoutStatus(job.idempotencyKey, signal)`
 *      BEFORE calling `dispatchPayout`; on `NOT_FOUND`, quarantines unless `adapter.supportsProviderIdempotency === true`.
 *   5. Wraps `dispatchPayout` with cancelable `AbortController` timeout; invalid UTR or ambiguous
 *      unresolved outcomes quarantine immediately to `DEAD_LETTER` with `[SUBMISSION_UNKNOWN_QUARANTINED]`.
 */
export async function runPayoutDispatchCycle(
  pool: QueryablePool,
  tenantId: string,
  workerId: string,
  adapter: PayoutProviderAdapter,
  opts?: PayoutDispatchCycleOptions
): Promise<PayoutDispatchCycleSummary> {
  if (typeof tenantId !== 'string' || !STRICT_UUID_REGEX.test(tenantId)) {
    throw new Error('INVALID_TENANT_ID');
  }
  const cleanWorkerId = typeof workerId === 'string' ? workerId.trim() : '';
  if (!cleanWorkerId) {
    throw new Error('INVALID_CLAIM_OWNER');
  }
  const batchLimit = opts?.batchLimit ?? 20;
  if (!Number.isInteger(batchLimit) || batchLimit < 1 || batchLimit > MAX_PAYOUT_BATCH_LIMIT) {
    throw new Error('INVALID_BATCH_LIMIT');
  }
  const leaseSeconds = opts?.leaseSeconds ?? DEFAULT_PAYOUT_LEASE_SECONDS;
  const baseBackoffSeconds = opts?.baseBackoffSeconds ?? 30;
  const maxBackoffSeconds = opts?.maxBackoffSeconds ?? 3_600;
  const dispatchTimeoutMs = opts?.dispatchTimeoutMs ?? DEFAULT_DISPATCH_TIMEOUT_MS;
  const lookupTimeoutMs = opts?.lookupTimeoutMs ?? DEFAULT_LOOKUP_TIMEOUT_MS;
  if (
    !Number.isInteger(baseBackoffSeconds) ||
    baseBackoffSeconds < 1 ||
    !Number.isInteger(maxBackoffSeconds) ||
    maxBackoffSeconds < baseBackoffSeconds
  ) {
    throw new Error('INVALID_BACKOFF_CONFIG');
  }
  if (!Number.isInteger(dispatchTimeoutMs) || dispatchTimeoutMs < 1) {
    throw new Error('INVALID_DISPATCH_TIMEOUT');
  }
  if (!Number.isInteger(lookupTimeoutMs) || lookupTimeoutMs < 1) {
    throw new Error('INVALID_LOOKUP_TIMEOUT');
  }

  const requiredLeaseHeadroomMs = dispatchTimeoutMs + lookupTimeoutMs + LEASE_SAFETY_BUFFER_MS;
  const supportsIdempotency = adapter.supportsProviderIdempotency === true;

  const zeroSummary = (
    skippedReason: 'PROVIDER_NOT_CONFIGURED' | 'PROVIDER_DISPATCH_DISABLED'
  ): PayoutDispatchCycleSummary => ({
    skippedReason,
    reclaimedCount: 0,
    deadLetteredCount: 0,
    deadLetteredIds: [],
    claimedCount: 0,
    succeededIds: [],
    retryWaitIds: [],
    failedPermanentIds: [],
    pendingReconciliationIds: [],
    ambiguousQuarantinedIds: [],
    notDispatchedIds: [],
    staleRejectedIds: [],
    unexpectedJobFailureIds: [],
    unrecoverableJobIds: [],
  });

  // P2-02 / P2-06: Never claim rows or burn attempts when unconfigured or dispatch is explicitly disabled.
  if (!adapter.isConfigured()) {
    return zeroSummary('PROVIDER_NOT_CONFIGURED');
  }
  if (!adapter.isDispatchEnabled()) {
    return zeroSummary('PROVIDER_DISPATCH_DISABLED');
  }

  const normalizedTenantId = tenantId.toLowerCase();
  const shouldReclaim = opts?.reclaimExpired !== false;

  // Step 1: Reclaim expired leases in its own short transaction
  let reclaimedJobs: PayoutJob[] = [];
  const allDeadLetteredIds = new Set<string>();
  if (shouldReclaim) {
    const recovery = await withTenantTx(pool, { tenantId: normalizedTenantId }, (client) =>
      reclaimExpiredPayoutClaims(client, batchLimit, { claimOwner: cleanWorkerId, leaseSeconds })
    );
    reclaimedJobs = recovery.reclaimed;
    for (const id of recovery.deadLetteredIds) {
      allDeadLetteredIds.add(id);
    }
  }
  const reclaimedIdSet = new Set(reclaimedJobs.map((j) => j.id));

  // Step 2: Claim fresh batch in its own short transaction (released before network I/O)
  const claimedJobs = await withTenantTx(pool, { tenantId: normalizedTenantId }, (client) =>
    claimNextPayoutBatch(client, batchLimit, { claimOwner: cleanWorkerId, leaseSeconds })
  );

  const jobsToDispatch: PayoutJob[] = [...reclaimedJobs, ...claimedJobs];
  const succeededIds: string[] = [];
  const retryWaitIds: string[] = [];
  const failedPermanentIds: string[] = [];
  const pendingReconciliationIds: string[] = [];
  const ambiguousQuarantinedIds: string[] = [];
  const notDispatchedIds: string[] = [];
  const staleRejectedIds: string[] = [];
  const unexpectedJobFailureIds: string[] = [];
  const unrecoverableJobIds: string[] = [];

  // CPO P0-02: set the instant a provider-CONFIRMED outcome that must stay reconcilable is observed on the
  // current job (duplicate-UTR 23505 during the SUCCEEDED write, or a post-dispatch lookup=PENDING). From
  // then on the money may already have moved AND the row must remain webhook-settleable, so NO
  // failure-recovery path may take it to immutable DEAD_LETTER: atithi_v14.guard_payout_outbox_update
  // (db/migrations/001_atithi_v14.sql:689) freezes terminal rows except last_error, and
  // server/webhooks.ts:285 only settles `status NOT IN ('SUCCEEDED','DEAD_LETTER')`. RETRY_WAIT is equally
  // forbidden (second DBT risk), so recovery re-parks non-terminally or reports the job as unrecoverable.
  // Cycle scope because handleSucceeded() is declared before the per-job loop.
  let providerConfirmedOutcomePendingReason: string | null = null;

  const markPendingReconciliation = async (job: PayoutJob, reason: string): Promise<void> => {
    const diag = sanitizeDiagnosticError(`${PENDING_RECONCILIATION_MARKER} ${reason}`);
    const updated = await transitionToPendingReconciliation(pool, normalizedTenantId, job, cleanWorkerId, diag);
    if (updated) {
      pendingReconciliationIds.push(job.id);
    } else {
      staleRejectedIds.push(job.id);
    }
  };

  const quarantineJob = async (job: PayoutJob, reason: string): Promise<void> => {
    const quarantineDiag = sanitizeDiagnosticError(`${SUBMISSION_UNKNOWN_MARKER} ${reason}`);
    const deadUpdated = await transitionToDeadLetter(pool, normalizedTenantId, job, cleanWorkerId, quarantineDiag);
    if (deadUpdated) {
      ambiguousQuarantinedIds.push(job.id);
      allDeadLetteredIds.add(job.id);
    } else {
      staleRejectedIds.push(job.id);
    }
  };

  const handleSucceeded = async (job: PayoutJob, providerUtr: string): Promise<void> => {
    try {
      const result = await withTenantTx(pool, { tenantId: normalizedTenantId }, (client) =>
        completePayoutClaim(client, job.id, job.claimGeneration, cleanWorkerId, providerUtr)
      );
      if (result.completed) {
        succeededIds.push(job.id);
      } else {
        staleRejectedIds.push(job.id);
      }
    } catch (err) {
      const pgError = err as { code?: string; constraint?: string } | null;
      if (err instanceof Error && err.message === 'INVALID_PROVIDER_UTR') {
        // P0-01: Provider claimed SUCCEEDED with invalid UTR -> quarantine immediately (never RETRY_WAIT; money may have moved!)
        await quarantineJob(job, 'INVALID_PROVIDER_UTR_ON_SUCCEEDED');
      } else if (pgError?.code === '23505' && pgError.constraint === 'uq_payout_outbox_norm_utr') {
        // CPO #006 P1 (revised by the ChatGPT Researcher VETO -> CPO #010): the fenced SUCCEEDED
        // UPDATE can lose to the unique norm_utr index (db/migrations/001_atithi_v14.sql:646) when
        // the provider reports a UTR another payout already settled with. Rethrowing it left the row
        // leased in DISPATCHING, so every lease reclaim replayed the same permanently failing write.
        // It must therefore be taken out of the lease loop on the spot - but NOT by quarantining to
        // DEAD_LETTER: the provider has CONFIRMED this payout, and atithi_v14.guard_payout_outbox_update
        // (db/migrations/001_atithi_v14.sql:689) makes SUCCEEDED/DEAD_LETTER immutable, while the
        // settlement webhook only accepts `status NOT IN ('SUCCEEDED', 'DEAD_LETTER')`
        // (server/webhooks.ts:285) - so a DEAD_LETTER here permanently blocks the authoritative
        // payout.processed correction, the exact P0 funds defect 034e was written to remove.
        // Park it non-terminal instead: transitionToPendingReconciliation releases the lease
        // (lease_expires_at = NULL, claim_owner = NULL) so there is zero reclaim loop, it is never
        // re-claimed (claimNextPayoutBatch only takes status IN ('PENDING','RETRY_WAIT'),
        // server/pgRepositories.ts:303) so there is zero double-dispatch, and an authorized
        // reconciliation/webhook can still resolve it cleanly.
        providerConfirmedOutcomePendingReason = 'DUPLICATE_PROVIDER_UTR_PENDING_RECONCILIATION';
        await markPendingReconciliation(job, 'DUPLICATE_PROVIDER_UTR_PENDING_RECONCILIATION');
      } else {
        // Unrelated 23505s (and every other error) must still surface, never be swallowed here.
        throw err;
      }
    }
  };

  // Step 3 & Step 4: Dispatch outside DB locks, then commit fenced result in fresh transaction
  for (const job of jobsToDispatch) {
    // [CPO #008 P2] Per-job failure isolation (/u/0 finding).
    // Before this, any unexpected throw inside one iteration (a DB error from
    // verifyClaimOwnershipAndHeadroom / a transition write / a rethrown non-quarantined pg error,
    // or an adapter exception escaping dispatchWithTimeout) propagated out of the whole loop. The
    // cycle then rejected, its summary arrays were discarded, and EVERY job still claimed in this
    // batch stayed DISPATCHING with claim_owner set until leaseExpiresAt - a single bad row stalled
    // the entire tenant queue. Each job is now handled independently and the failure is surfaced
    // honestly in unexpectedJobFailureIds / unrecoverableJobIds (never swallowed).
    let providerCallAttempted = false;
    // CPO P0-02: per-job reset of the provider-confirmed-outcome reason (declared in cycle scope so the
    // handleSucceeded closure can raise it).
    providerConfirmedOutcomePendingReason = null;
    try {
      // P1-06: Fast in-memory full-cycle headroom check before lookup/dispatch
      const leaseRemainingMs = job.leaseExpiresAt ? job.leaseExpiresAt.getTime() - Date.now() : -1;
      if (leaseRemainingMs < requiredLeaseHeadroomMs) {
        staleRejectedIds.push(job.id);
        continue;
      }

      // P0-01: Lookup-before-redispatch on ANY reclaimed job or attempts > 1
      const requiresLookupBeforeDispatch = reclaimedIdSet.has(job.id) || job.attempts > 1;
      if (requiresLookupBeforeDispatch) {
        if (typeof adapter.lookupPayoutStatus !== 'function') {
          await quarantineJob(job, 'PRE_DISPATCH_LOOKUP_UNAVAILABLE');
          continue;
        }
        const preLookup = await lookupWithTimeout(adapter, job.idempotencyKey, lookupTimeoutMs);
        if (preLookup === 'NOT_FOUND') {
          // P0-01 (V14.26.3): Default-quarantine ambiguous NOT_FOUND unless adapter explicitly supports provider idempotency.
          if (!supportsIdempotency) {
            await quarantineJob(job, 'PRE_DISPATCH_LOOKUP_NOT_FOUND_NO_PROVIDER_IDEMPOTENCY');
            continue;
          }
        } else if (preLookup === 'LOOKUP_TIMEOUT' || preLookup === 'LOOKUP_ERROR') {
          await quarantineJob(job, `PRE_DISPATCH_LOOKUP_${preLookup}`);
          continue;
        } else if (preLookup.status === 'PENDING') {
          // Provider accepted the payout and reports processing/pending: keep non-terminal so real webhooks can settle it.
          await markPendingReconciliation(job, 'PRE_DISPATCH_LOOKUP_PENDING');
          continue;
        } else if (preLookup.status === 'SUCCEEDED') {
          // The provider already reported SUCCEEDED (money moved) - never treat a later failure as pre-dispatch.
          providerCallAttempted = true;
          await handleSucceeded(job, preLookup.providerUtr);
          continue;
        } else {
          const deadUpdated = await transitionToDeadLetter(
            pool,
            normalizedTenantId,
            job,
            cleanWorkerId,
            sanitizeDiagnosticError(`PRE_DISPATCH_LOOKUP_FAILED: ${preLookup.error}`)
          );
          if (deadUpdated) {
            failedPermanentIds.push(job.id);
            allDeadLetteredIds.add(job.id);
          } else {
            staleRejectedIds.push(job.id);
          }
          continue;
        }
      }

      // P1-06 (V14.26.3): Re-read live claim ownership, generation, and full-cycle lease headroom from DB right before dispatch
      const stillOwnedWithHeadroom = await verifyClaimOwnershipAndHeadroom(
        pool,
        normalizedTenantId,
        job,
        cleanWorkerId,
        requiredLeaseHeadroomMs
      );
      if (!stillOwnedWithHeadroom) {
        staleRejectedIds.push(job.id);
        continue;
      }

      // Money-safety marker: from this line on, a failure leaves the provider outcome
      // unknown, so the job must be quarantined rather than released for a blind retry.
      providerCallAttempted = true;
      let outcome = await dispatchWithTimeout(adapter, job, dispatchTimeoutMs);

      // Proven pre-dispatch rejection (e.g. PROVIDER_NOT_CONFIGURED / PROVIDER_DISPATCH_DISABLED):
      // Release fenced claim cleanly without burning attempts or quarantining to DEAD_LETTER.
      if (outcome.status === 'NOT_DISPATCHED') {
        const preDiag = sanitizeDiagnosticError(outcome.error);
        const released = await releaseClaimNotDispatched(
          pool,
          normalizedTenantId,
          job,
          cleanWorkerId,
          preDiag
        );
        if (released) {
          notDispatchedIds.push(job.id);
        } else {
          staleRejectedIds.push(job.id);
        }
        continue;
      }

      // P0-01: Resolve AMBIGUOUS_OUTCOME via bounded lookupPayoutStatus or quarantine to DEAD_LETTER (never blind retry!)
      if (outcome.status === 'AMBIGUOUS_OUTCOME') {
        const initialDiag = sanitizeDiagnosticError(outcome.error);
        if (typeof adapter.lookupPayoutStatus === 'function') {
          const lookup = await lookupWithTimeout(adapter, job.idempotencyKey, lookupTimeoutMs);
          if (lookup === 'NOT_FOUND') {
            if (!supportsIdempotency) {
              await quarantineJob(job, `${initialDiag} (lookup=NOT_FOUND_NO_PROVIDER_IDEMPOTENCY)`);
              continue;
            }
            outcome = { status: 'RETRYABLE_FAILURE', error: `CONFIRMED_NOT_FOUND_AFTER_${initialDiag}` };
          } else if (lookup === 'LOOKUP_TIMEOUT' || lookup === 'LOOKUP_ERROR') {
            await quarantineJob(job, `${initialDiag} (lookup=${lookup})`);
            continue;
          } else if (lookup.status === 'PENDING') {
            // Provider accepted the payout and reports processing/pending: keep non-terminal so real webhooks can settle it.
            providerConfirmedOutcomePendingReason = `${initialDiag} (lookup=PENDING)`;
            await markPendingReconciliation(job, `${initialDiag} (lookup=PENDING)`);
            continue;
          } else if (lookup.status === 'SUCCEEDED') {
            outcome = { status: 'SUCCEEDED', providerUtr: lookup.providerUtr };
          } else {
            const deadUpdated = await transitionToDeadLetter(
              pool,
              normalizedTenantId,
              job,
              cleanWorkerId,
              sanitizeDiagnosticError(lookup.error)
            );
            if (deadUpdated) {
              failedPermanentIds.push(job.id);
              allDeadLetteredIds.add(job.id);
            } else {
              staleRejectedIds.push(job.id);
            }
            continue;
          }
        } else {
          await quarantineJob(job, initialDiag);
          continue;
        }
      }

      if (outcome.status === 'SUCCEEDED') {
        await handleSucceeded(job, outcome.providerUtr);
        continue;
      }

      const diag = sanitizeDiagnosticError(outcome.error);
      if (outcome.status === 'RETRYABLE_FAILURE' && job.attempts < job.maxAttempts) {
        const updated = await transitionToRetryWait(
          pool,
          normalizedTenantId,
          job,
          cleanWorkerId,
          diag,
          baseBackoffSeconds,
          maxBackoffSeconds
        );
        if (updated) {
          retryWaitIds.push(job.id);
        } else {
          staleRejectedIds.push(job.id);
        }
        continue;
      }

      // PERMANENT_FAILURE or exhausted RETRYABLE_FAILURE -> fenced DEAD_LETTER transition
      const deadUpdated = await transitionToDeadLetter(pool, normalizedTenantId, job, cleanWorkerId, diag);
      if (deadUpdated) {
        failedPermanentIds.push(job.id);
        allDeadLetteredIds.add(job.id);
      } else {
        staleRejectedIds.push(job.id);
      }
    } catch (jobErr) {
      unexpectedJobFailureIds.push(job.id);
      const jobFailureMessage = jobErr instanceof Error ? jobErr.message : String(jobErr);
      const reason = sanitizeDiagnosticError(
        `UNEXPECTED_JOB_FAILURE_${providerCallAttempted ? 'AFTER' : 'BEFORE'}_PROVIDER_CALL ${jobFailureMessage}`
      );
      try {
        if (providerConfirmedOutcomePendingReason !== null) {
          // CPO P0-02 (ChatGPT Researcher veto of the DEAD_LETTER routing, applied to the recovery path):
          // markPendingReconciliation() itself threw, so the row is still DISPATCHING + leased and every
          // later failure-recovery attempt used to fall through to quarantineJob() -> immutable
          // DEAD_LETTER on a payout the provider already confirmed. Retry the NON-TERMINAL park instead:
          // transitionToPendingReconciliation is fenced on (tenant, id, claim_owner, claim_generation), so
          // a repeat can neither double-dispatch nor clobber a row someone else already settled, and
          // PENDING_RECONCILIATION is outside claimNextPayoutBatch's `status IN ('PENDING','RETRY_WAIT')`
          // so it is never re-claimed. If this write fails too, the inner catch leaves the lease in place
          // (never RETRY_WAIT, never released) and reports the id in unrecoverableJobIds.
          // The re-park reason keeps the original outcome name: GET /api/payouts/reconcile counts the
          // duplicate-UTR subset with `last_error LIKE '%DUPLICATE_PROVIDER_UTR_PENDING_RECONCILIATION%'`,
          // so dropping it here would hide a reconcilable payout from that counter too.
          await markPendingReconciliation(job, `${reason} (provider-confirmed: ${providerConfirmedOutcomePendingReason})`);
        } else if (providerCallAttempted) {
          // Provider may have been reached: outcome unknown -> DEAD_LETTER via the existing
          // quarantine path (never RETRY_WAIT, never released: double-DBT risk).
          await quarantineJob(job, reason);
        } else {
          // Proven nothing left this process: release the fenced claim cleanly so the job is
          // reclaimable on the next cycle without burning an attempt.
          const released = await releaseClaimNotDispatched(
            pool,
            normalizedTenantId,
            job,
            cleanWorkerId,
            reason
          );
          if (released) {
            notDispatchedIds.push(job.id);
          } else {
            staleRejectedIds.push(job.id);
          }
        }
      } catch {
        // The recovery write itself failed (storage is unhealthy): leave the lease in place so
        // lease expiry / reclaim can recover it, and report the id instead of hiding the job.
        unrecoverableJobIds.push(job.id);
      }
    }
  }

  const deadLetteredIds = Array.from(allDeadLetteredIds);
  return {
    reclaimedCount: reclaimedJobs.length,
    deadLetteredCount: deadLetteredIds.length,
    deadLetteredIds,
    claimedCount: claimedJobs.length,
    succeededIds,
    retryWaitIds,
    failedPermanentIds,
    pendingReconciliationIds,
    ambiguousQuarantinedIds,
    notDispatchedIds,
    staleRejectedIds,
    unexpectedJobFailureIds,
    unrecoverableJobIds,
  };
}
