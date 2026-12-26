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
  | { status: 'AMBIGUOUS_OUTCOME'; error: string };

export type PayoutLookupOutcome =
  | 'NOT_FOUND'
  | { status: 'SUCCEEDED'; providerUtr: string }
  | { status: 'FAILED'; error: string }
  | { status: 'PENDING' };

export interface PayoutProviderAdapter {
  readonly name: string;
  isConfigured(): boolean;
  dispatchPayout(job: PayoutJob): Promise<PayoutDispatchOutcome>;
  lookupPayoutStatus?(providerIdempotencyKey: string): Promise<PayoutLookupOutcome>;
}

export interface RazorpayXAdapterConfig {
  keyId?: string;
  keySecret?: string;
  accountNumber?: string;
}

/**
 * Fail-closed RazorpayX sandbox adapter.
 * Never fabricates UTRs or fakes payout success when credentials are unset or in sandbox mode.
 */
export class RazorpayXSandboxAdapter implements PayoutProviderAdapter {
  readonly name = 'RAZORPAYX_SANDBOX';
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

  async dispatchPayout(_job: PayoutJob): Promise<PayoutDispatchOutcome> {
    if (!this.isConfigured()) {
      throw new Error('PROVIDER_NOT_CONFIGURED');
    }
    // Live RazorpayX HTTP egress requires explicit Stage 4C external gateway enablement.
    throw new Error('LIVE_RAZORPAYX_NOT_ENABLED_IN_SANDBOX');
  }
}

export interface PayoutDispatchCycleOptions {
  batchLimit?: number;
  leaseSeconds?: number;
  reclaimExpired?: boolean;
  baseBackoffSeconds?: number;
  maxBackoffSeconds?: number;
  dispatchTimeoutMs?: number;
}

export interface PayoutDispatchCycleSummary {
  skippedReason?: 'PROVIDER_NOT_CONFIGURED';
  reclaimedCount: number;
  deadLetteredCount: number;
  deadLetteredIds: string[];
  claimedCount: number;
  succeededIds: string[];
  retryWaitIds: string[];
  failedPermanentIds: string[];
  ambiguousQuarantinedIds: string[];
  staleRejectedIds: string[];
}

export const SUBMISSION_UNKNOWN_MARKER = '[SUBMISSION_UNKNOWN_QUARANTINED]';
const MIN_LEASE_SAFETY_MARGIN_MS = 5_000;
const DEFAULT_DISPATCH_TIMEOUT_MS = 10_000;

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
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      adapter.dispatchPayout(job),
      new Promise<PayoutDispatchOutcome>((resolve) => {
        timer = setTimeout(() => {
          resolve({ status: 'AMBIGUOUS_OUTCOME', error: `DISPATCH_TIMEOUT_${timeoutMs}MS` });
        }, timeoutMs);
      }),
    ]);
  } catch (err) {
    // P0-01: Any thrown error / abort / network fault MUST be treated as AMBIGUOUS_OUTCOME (never blind retry).
    return {
      status: 'AMBIGUOUS_OUTCOME',
      error: sanitizeDiagnosticError(err instanceof Error ? err.message : 'ADAPTER_ERROR'),
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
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
 *   0. Verifies `adapter.isConfigured()` BEFORE claiming any rows (zero burned attempts).
 *   1. Reclaims expired `DISPATCHING` leases (moving exhausted rows to `DEAD_LETTER`).
 *   2. Claims due `PENDING` / `RETRY_WAIT` jobs with `FOR UPDATE SKIP LOCKED`.
 *   3. Checks lease safety margin, then invokes `adapter.dispatchPayout(job)` OUTSIDE any PG tx
 *      with a bounded timeout; thrown errors/timeouts become `AMBIGUOUS_OUTCOME`.
 *   4. Resolves ambiguous outcomes via `lookupPayoutStatus(job.idempotencyKey)` when available;
 *      otherwise quarantines rows as `DEAD_LETTER` with `[SUBMISSION_UNKNOWN_QUARANTINED]`.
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

  // P2-02: Never claim rows or burn attempts when provider credentials are unconfigured.
  if (!adapter.isConfigured()) {
    return {
      skippedReason: 'PROVIDER_NOT_CONFIGURED',
      reclaimedCount: 0,
      deadLetteredCount: 0,
      deadLetteredIds: [],
      claimedCount: 0,
      succeededIds: [],
      retryWaitIds: [],
      failedPermanentIds: [],
      ambiguousQuarantinedIds: [],
      staleRejectedIds: [],
    };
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

  // Step 2: Claim fresh batch in its own short transaction (released before network I/O)
  const claimedJobs = await withTenantTx(pool, { tenantId: normalizedTenantId }, (client) =>
    claimNextPayoutBatch(client, batchLimit, { claimOwner: cleanWorkerId, leaseSeconds })
  );

  const jobsToDispatch: PayoutJob[] = [...reclaimedJobs, ...claimedJobs];
  const succeededIds: string[] = [];
  const retryWaitIds: string[] = [];
  const failedPermanentIds: string[] = [];
  const ambiguousQuarantinedIds: string[] = [];
  const staleRejectedIds: string[] = [];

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
      if (err instanceof Error && err.message === 'INVALID_PROVIDER_UTR') {
        // P2-01: Respect maxAttempts on INVALID_PROVIDER_UTR so rows never retry infinitely
        if (job.attempts < job.maxAttempts) {
          const updated = await transitionToRetryWait(
            pool,
            normalizedTenantId,
            job,
            cleanWorkerId,
            'INVALID_PROVIDER_UTR',
            baseBackoffSeconds,
            maxBackoffSeconds
          );
          if (updated) {
            retryWaitIds.push(job.id);
          } else {
            staleRejectedIds.push(job.id);
          }
        } else {
          const deadUpdated = await transitionToDeadLetter(
            pool,
            normalizedTenantId,
            job,
            cleanWorkerId,
            'INVALID_PROVIDER_UTR_MAX_ATTEMPTS'
          );
          if (deadUpdated) {
            failedPermanentIds.push(job.id);
            allDeadLetteredIds.add(job.id);
          } else {
            staleRejectedIds.push(job.id);
          }
        }
      } else {
        throw err;
      }
    }
  };

  // Step 3 & Step 4: Dispatch outside DB locks, then commit fenced result in fresh transaction
  for (const job of jobsToDispatch) {
    // P1-06: Skip dispatch if lease is expired or within 5s safety margin
    if (!job.leaseExpiresAt || job.leaseExpiresAt.getTime() <= Date.now() + MIN_LEASE_SAFETY_MARGIN_MS) {
      staleRejectedIds.push(job.id);
      continue;
    }

    let outcome = await dispatchWithTimeout(adapter, job, dispatchTimeoutMs);

    // P0-01: Resolve AMBIGUOUS_OUTCOME via lookupPayoutStatus or quarantine to DEAD_LETTER (never blind retry!)
    if (outcome.status === 'AMBIGUOUS_OUTCOME') {
      const initialDiag = sanitizeDiagnosticError(outcome.error);
      if (typeof adapter.lookupPayoutStatus === 'function') {
        let lookup: PayoutLookupOutcome | 'LOOKUP_ERROR';
        try {
          lookup = await adapter.lookupPayoutStatus(job.idempotencyKey);
        } catch {
          lookup = 'LOOKUP_ERROR';
        }
        if (lookup === 'NOT_FOUND') {
          outcome = { status: 'RETRYABLE_FAILURE', error: `CONFIRMED_NOT_FOUND_AFTER_${initialDiag}` };
        } else if (lookup === 'LOOKUP_ERROR' || lookup.status === 'PENDING') {
          const lookupLabel = lookup === 'LOOKUP_ERROR' ? 'LOOKUP_ERROR' : 'PENDING';
          const quarantineDiag = sanitizeDiagnosticError(
            `${SUBMISSION_UNKNOWN_MARKER} ${initialDiag} (lookup=${lookupLabel})`
          );
          const deadUpdated = await transitionToDeadLetter(
            pool,
            normalizedTenantId,
            job,
            cleanWorkerId,
            quarantineDiag
          );
          if (deadUpdated) {
            ambiguousQuarantinedIds.push(job.id);
            allDeadLetteredIds.add(job.id);
          } else {
            staleRejectedIds.push(job.id);
          }
          continue;
        } else if (lookup.status === 'SUCCEEDED') {
          outcome = { status: 'SUCCEEDED', providerUtr: lookup.providerUtr };
        } else {
          outcome = { status: 'RETRYABLE_FAILURE', error: sanitizeDiagnosticError(lookup.error) };
        }
      } else {
        const quarantineDiag = sanitizeDiagnosticError(`${SUBMISSION_UNKNOWN_MARKER} ${initialDiag}`);
        const deadUpdated = await transitionToDeadLetter(
          pool,
          normalizedTenantId,
          job,
          cleanWorkerId,
          quarantineDiag
        );
        if (deadUpdated) {
          ambiguousQuarantinedIds.push(job.id);
          allDeadLetteredIds.add(job.id);
        } else {
          staleRejectedIds.push(job.id);
        }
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
    ambiguousQuarantinedIds,
    staleRejectedIds,
  };
}
