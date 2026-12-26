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
  | { status: 'PERMANENT_FAILURE'; error: string };

export interface PayoutProviderAdapter {
  readonly name: string;
  dispatchPayout(job: PayoutJob): Promise<PayoutDispatchOutcome>;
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

  async dispatchPayout(_job: PayoutJob): Promise<PayoutDispatchOutcome> {
    if (!this.keyId || !this.keySecret || !this.accountNumber) {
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
}

export interface PayoutDispatchCycleSummary {
  reclaimedCount: number;
  deadLetteredCount: number;
  deadLetteredIds: string[];
  claimedCount: number;
  succeededIds: string[];
  retryWaitIds: string[];
  failedPermanentIds: string[];
  staleRejectedIds: string[];
}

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

/**
 * Runs a single durable, fenced payout dispatch cycle for `tenantId`:
 *   1. Reclaims expired `DISPATCHING` leases (moving exhausted rows to `DEAD_LETTER`).
 *   2. Claims due `PENDING` / `RETRY_WAIT` jobs with `FOR UPDATE SKIP LOCKED`.
 *   3. Invokes `adapter.dispatchPayout(job)` OUTSIDE any PostgreSQL transaction.
 *   4. Commits fenced state transitions (`SUCCEEDED`, `RETRY_WAIT`, or `DEAD_LETTER`)
 *      requiring matching `(claim_generation, claim_owner)` and an unexpired lease.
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
  if (
    !Number.isInteger(baseBackoffSeconds) ||
    baseBackoffSeconds < 1 ||
    !Number.isInteger(maxBackoffSeconds) ||
    maxBackoffSeconds < baseBackoffSeconds
  ) {
    throw new Error('INVALID_BACKOFF_CONFIG');
  }

  const normalizedTenantId = tenantId.toLowerCase();
  const shouldReclaim = opts?.reclaimExpired !== false;

  // Step 1: Reclaim expired leases in its own short transaction
  let reclaimedJobs: PayoutJob[] = [];
  let deadLetteredIds: string[] = [];
  if (shouldReclaim) {
    const recovery = await withTenantTx(pool, { tenantId: normalizedTenantId }, (client) =>
      reclaimExpiredPayoutClaims(client, batchLimit, { claimOwner: cleanWorkerId, leaseSeconds })
    );
    reclaimedJobs = recovery.reclaimed;
    deadLetteredIds = recovery.deadLetteredIds;
  }

  // Step 2: Claim fresh batch in its own short transaction (released before network I/O)
  const claimedJobs = await withTenantTx(pool, { tenantId: normalizedTenantId }, (client) =>
    claimNextPayoutBatch(client, batchLimit, { claimOwner: cleanWorkerId, leaseSeconds })
  );

  const jobsToDispatch: PayoutJob[] = [...reclaimedJobs, ...claimedJobs];
  const succeededIds: string[] = [];
  const retryWaitIds: string[] = [];
  const failedPermanentIds: string[] = [];
  const staleRejectedIds: string[] = [];

  // Step 3 & Step 4: Dispatch outside DB locks, then commit fenced result in fresh transaction
  for (const job of jobsToDispatch) {
    let outcome: PayoutDispatchOutcome;
    try {
      outcome = await adapter.dispatchPayout(job);
    } catch (err) {
      outcome = {
        status: 'RETRYABLE_FAILURE',
        error: sanitizeDiagnosticError(err instanceof Error ? err.message : 'ADAPTER_ERROR'),
      };
    }

    if (outcome.status === 'SUCCEEDED') {
      try {
        const result = await withTenantTx(pool, { tenantId: normalizedTenantId }, (client) =>
          completePayoutClaim(client, job.id, job.claimGeneration, cleanWorkerId, outcome.providerUtr)
        );
        if (result.completed) {
          succeededIds.push(job.id);
        } else {
          staleRejectedIds.push(job.id);
        }
      } catch (err) {
        if (err instanceof Error && err.message === 'INVALID_PROVIDER_UTR') {
          const updated = await withTenantTx(pool, { tenantId: normalizedTenantId }, async (client) => {
            const delaySeconds = Math.min(
              maxBackoffSeconds,
              baseBackoffSeconds * Math.pow(2, Math.max(0, job.attempts - 1))
            );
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
              [normalizedTenantId, job.id, job.claimGeneration, cleanWorkerId, 'INVALID_PROVIDER_UTR', delaySeconds]
            );
            return (res.rowCount ?? 0) > 0;
          });
          if (updated) {
            retryWaitIds.push(job.id);
          } else {
            staleRejectedIds.push(job.id);
          }
        } else {
          throw err;
        }
      }
      continue;
    }

    const diag = sanitizeDiagnosticError(outcome.error);
    if (outcome.status === 'RETRYABLE_FAILURE' && job.attempts < job.maxAttempts) {
      const delaySeconds = Math.min(
        maxBackoffSeconds,
        baseBackoffSeconds * Math.pow(2, Math.max(0, job.attempts - 1))
      );
      const updated = await withTenantTx(pool, { tenantId: normalizedTenantId }, async (client) => {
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
          [normalizedTenantId, job.id, job.claimGeneration, cleanWorkerId, diag, delaySeconds]
        );
        return (res.rowCount ?? 0) > 0;
      });
      if (updated) {
        retryWaitIds.push(job.id);
      } else {
        staleRejectedIds.push(job.id);
      }
      continue;
    }

    // PERMANENT_FAILURE or exhausted RETRYABLE_FAILURE -> fenced DEAD_LETTER transition
    const deadUpdated = await withTenantTx(pool, { tenantId: normalizedTenantId }, async (client) => {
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
        [normalizedTenantId, job.id, job.claimGeneration, cleanWorkerId, diag]
      );
      return (res.rowCount ?? 0) > 0;
    });
    if (deadUpdated) {
      failedPermanentIds.push(job.id);
    } else {
      staleRejectedIds.push(job.id);
    }
  }

  return {
    reclaimedCount: reclaimedJobs.length,
    deadLetteredCount: deadLetteredIds.length,
    deadLetteredIds,
    claimedCount: claimedJobs.length,
    succeededIds,
    retryWaitIds,
    failedPermanentIds,
    staleRejectedIds,
  };
}
