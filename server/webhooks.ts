import crypto from 'node:crypto';
import { withTenantTx, STRICT_UUID_REGEX, type QueryablePool } from './db';
import { normalizeBankUtr } from '../src/domain/payoutOutbox';
import { sanitizeDiagnosticError } from './payoutWorker';
import { exactLegacyPaise } from './legacyMoney';

const HEX64_REGEX = /^[0-9a-f]{64}$/i;
const STRICT_PROVIDER_UTR_REGEX = /^(?=.*[A-Za-z0-9])[A-Za-z0-9_-]{6,128}$/;
const SUPPORTED_PAYOUT_EVENTS = new Set([
  'payout.processed',
  'payout.failed',
  'payout.reversed',
]);

export type RazorpayWebhookVerifyResult =
  | { status: 'VERIFIED'; verified: true }
  | { status: 'UNCONFIGURED'; verified: false; reason: 'WEBHOOK_SECRET_NOT_CONFIGURED' }
  | { status: 'INVALID'; verified: false; reason: string };

/**
 * Constant-time HMAC-SHA256 webhook signature verifier over raw bytes.
 * Fails closed with `'UNCONFIGURED'` when secret is missing/empty, and `'INVALID'`
 * on missing/malformed/mismatched signatures or empty payloads.
 */
export function verifyRazorpayWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  secret: string | undefined
): RazorpayWebhookVerifyResult {
  const cleanSecret = typeof secret === 'string' ? secret.trim() : '';
  if (!cleanSecret) {
    return {
      status: 'UNCONFIGURED',
      verified: false,
      reason: 'WEBHOOK_SECRET_NOT_CONFIGURED',
    };
  }
  const rawBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody ?? '', 'utf8');
  if (rawBuf.length === 0) {
    return {
      status: 'INVALID',
      verified: false,
      reason: 'EMPTY_WEBHOOK_BODY',
    };
  }
  const cleanSig = typeof signatureHeader === 'string' ? signatureHeader.trim() : '';
  if (!HEX64_REGEX.test(cleanSig)) {
    return {
      status: 'INVALID',
      verified: false,
      reason: 'MISSING_OR_MALFORMED_SIGNATURE_HEADER',
    };
  }

  const expectedBuf = crypto.createHmac('sha256', cleanSecret).update(rawBuf).digest();
  const providedBuf = Buffer.from(cleanSig, 'hex');
  if (expectedBuf.length !== providedBuf.length) {
    return {
      status: 'INVALID',
      verified: false,
      reason: 'SIGNATURE_LENGTH_MISMATCH',
    };
  }
  if (!crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return {
      status: 'INVALID',
      verified: false,
      reason: 'HMAC_SIGNATURE_MISMATCH',
    };
  }
  return { status: 'VERIFIED', verified: true };
}

export interface ProcessRazorpayWebhookInput {
  tenantId: string;
  eventId: string;
  eventType: string;
  rawBody: Buffer | string;
  payoutId?: string;
  providerUtr?: string;
  failureReason?: string;
  amountPaise?: number;
}

export type WebhookIgnoredReason =
  | 'UNSUPPORTED_EVENT_TYPE'
  | 'PAYOUT_NOT_FOUND'
  | 'AMOUNT_MISSING_OR_MISMATCH'
  | 'PARTIAL_REVERSAL_UNSUPPORTED'
  | 'REVERSAL_EXCEEDS_DISBURSED'
  | 'PAYOUT_NOT_SUCCEEDED';

export type ProcessRazorpayWebhookResult =
  | {
      accepted: true;
      status: 'DUPLICATE_IGNORED';
      eventId: string;
      eventType: string;
      payloadFingerprint: string;
      payoutReconciled: false;
    }
  | {
      accepted: false;
      status: 'PAYLOAD_FINGERPRINT_MISMATCH';
      eventId: string;
      eventType: string;
      payloadFingerprint: string;
      payoutReconciled: false;
    }
  | {
      accepted: true;
      status: 'IGNORED';
      eventId: string;
      eventType: string;
      payloadFingerprint: string;
      payoutReconciled: false;
      reason: WebhookIgnoredReason;
    }
  | {
      accepted: true;
      status: 'PROCESSED';
      eventId: string;
      eventType: string;
      payloadFingerprint: string;
      payoutReconciled: boolean;
    };

/**
 * Persists verified Razorpay webhook event idempotently in `atithi_v14.webhook_events`
 * and reconciles matching `payout_outbox` / `payout_reversals` rows atomically inside the same tenant transaction.
 * Duplicate `eventId` deliveries with matching fingerprint return `DUPLICATE_IGNORED`;
 * duplicate `eventId` deliveries with mismatched fingerprint return `PAYLOAD_FINGERPRINT_MISMATCH`.
 */
export async function processRazorpayWebhookEvent(
  pool: QueryablePool,
  input: ProcessRazorpayWebhookInput
): Promise<ProcessRazorpayWebhookResult> {
  if (typeof input.tenantId !== 'string' || !STRICT_UUID_REGEX.test(input.tenantId)) {
    throw new Error('INVALID_TENANT_ID');
  }
  const tenantId = input.tenantId.toLowerCase();
  const rawBuf = Buffer.isBuffer(input.rawBody) ? input.rawBody : Buffer.from(input.rawBody, 'utf8');
  const payloadFingerprint = crypto.createHash('sha256').update(rawBuf).digest('hex');

  const eventId = typeof input.eventId === 'string' && input.eventId.trim()
    ? input.eventId.trim()
    : `fp_${payloadFingerprint}`;
  if (eventId.length > 128 || eventId.includes('\u0000')) {
    throw new Error('INVALID_EVENT_ID');
  }
  const eventType = typeof input.eventType === 'string' ? input.eventType.trim() : '';
  if (!eventType || eventType.length > 128 || eventType.includes('\u0000')) {
    throw new Error('INVALID_EVENT_TYPE');
  }
  if (input.amountPaise !== undefined) {
    if (typeof input.amountPaise !== 'number' || !Number.isSafeInteger(input.amountPaise) || input.amountPaise < 0) {
      throw new Error('INVALID_AMOUNT_PAISE');
    }
  }

  return withTenantTx(pool, { tenantId }, async (client) => {
    // Insert as RECEIVED first so guard_webhook_event_transition allows RECEIVED -> PROCESSED | FAILED | IGNORED
    const insertRes = await client.query<{ provider_event_id: string }>(
      `INSERT INTO atithi_v14.webhook_events (
         tenant_id, provider, provider_event_id, payload_fingerprint, signature_verified, status
       )
       VALUES ($1, 'RAZORPAY', $2, $3, true, 'RECEIVED')
       ON CONFLICT (tenant_id, provider, provider_event_id) DO NOTHING
       RETURNING provider_event_id`,
      [tenantId, eventId, payloadFingerprint]
    );

    if ((insertRes.rowCount ?? 0) === 0 || insertRes.rows.length === 0) {
      // P1-02: Compare stored payload fingerprint on duplicate eventId
      const existingRes = await client.query<{ payload_fingerprint: string }>(
        `SELECT payload_fingerprint
         FROM atithi_v14.webhook_events
         WHERE tenant_id = $1 AND provider = 'RAZORPAY' AND provider_event_id = $2`,
        [tenantId, eventId]
      );
      const storedFp = existingRes.rows[0]?.payload_fingerprint ?? '';
      if (storedFp !== payloadFingerprint) {
        return {
          accepted: false as const,
          status: 'PAYLOAD_FINGERPRINT_MISMATCH' as const,
          eventId,
          eventType,
          payloadFingerprint,
          payoutReconciled: false,
        };
      }
      return {
        accepted: true as const,
        status: 'DUPLICATE_IGNORED' as const,
        eventId,
        eventType,
        payloadFingerprint,
        payoutReconciled: false,
      };
    }

    const markIgnored = async (reason: WebhookIgnoredReason) => {
      await client.query(
        `UPDATE atithi_v14.webhook_events
         SET status = 'IGNORED', processed_at = now()
         WHERE tenant_id = $1 AND provider = 'RAZORPAY' AND provider_event_id = $2`,
        [tenantId, eventId]
      );
      return {
        accepted: true as const,
        status: 'IGNORED' as const,
        eventId,
        eventType,
        payloadFingerprint,
        payoutReconciled: false as const,
        reason,
      };
    };

    let payoutReconciled = false;
    const isPayoutEvent = eventType.startsWith('payout.');

    if (isPayoutEvent) {
      // P1-04 (V14.26.4): Explicitly whitelist supported payout.* events; all others are recorded as IGNORED (never PROCESSED).
      if (!SUPPORTED_PAYOUT_EVENTS.has(eventType)) {
        return await markIgnored('UNSUPPORTED_EVENT_TYPE');
      }

      // P1-04: Any supported payout.* event missing a valid UUID payoutId is recorded as IGNORED (never PROCESSED).
      if (typeof input.payoutId !== 'string' || !STRICT_UUID_REGEX.test(input.payoutId)) {
        return await markIgnored('PAYOUT_NOT_FOUND');
      }
      const payoutId = input.payoutId.toLowerCase();

      // P1-05 (V14.26.3): Row-level FOR UPDATE lock serializes concurrent reversals against the payout cap.
      const payoutRes = await client.query<{ status: string; amount_paise: string }>(
        `SELECT status, amount_paise::text AS amount_paise
         FROM atithi_v14.payout_outbox
         WHERE tenant_id = $1 AND id = $2::uuid
         FOR UPDATE`,
        [tenantId, payoutId]
      );
      const payoutRow = payoutRes.rows[0];
      // Money contract: no raw Number() cast on a stored paise expression. exactLegacyPaise is the
      // sanctioned integer parse (string/number/bigint -> exactly representable number, RangeError
      // otherwise). Corrupt or out-of-range stored paise therefore lands in the SAME
      // PAYOUT_NOT_FOUND ignore path that Number() used to reach via NaN - behaviour is unchanged.
      let dbAmountPaise = NaN;
      if (payoutRow) {
        try {
          dbAmountPaise = exactLegacyPaise(payoutRow.amount_paise);
        } catch {
          dbAmountPaise = NaN;
        }
      }

      if (!payoutRow || !Number.isSafeInteger(dbAmountPaise) || dbAmountPaise <= 0) {
        return await markIgnored('PAYOUT_NOT_FOUND');
      }

      // P1-04 (V14.26.3): Common mandatory positive safe-integer amountPaise check BEFORE branching on payout.*
      const hasPositiveSafeAmount =
        typeof input.amountPaise === 'number' &&
        Number.isSafeInteger(input.amountPaise) &&
        input.amountPaise > 0;

      if (eventType === 'payout.processed' || eventType === 'payout.failed' || eventType === 'payout.reversed') {
        const amountValid =
          eventType === 'payout.reversed'
            ? hasPositiveSafeAmount && (input.amountPaise as number) <= dbAmountPaise
            : hasPositiveSafeAmount && input.amountPaise === dbAmountPaise;
        if (!amountValid) {
          return await markIgnored('AMOUNT_MISSING_OR_MISMATCH');
        }
      }

      if (eventType === 'payout.processed') {
        if (typeof input.providerUtr !== 'string' || /[\u0000-\u001F\u007F\u0085]/.test(input.providerUtr)) {
          throw new Error('INVALID_PROVIDER_UTR');
        }
        const normalizedUtr = normalizeBankUtr(input.providerUtr);
        if (!STRICT_PROVIDER_UTR_REGEX.test(normalizedUtr)) {
          throw new Error('INVALID_PROVIDER_UTR');
        }

        // Idempotently settle non-terminal payout rows to SUCCEEDED without mutating terminal rows
        const settleRes = await client.query<{ id: string }>(
          `UPDATE atithi_v14.payout_outbox
           SET status = 'SUCCEEDED',
               provider_utr = $3,
               last_dispatched_at = GREATEST(COALESCE(last_dispatched_at, created_at), created_at),
               settled_at = GREATEST(now(), COALESCE(last_dispatched_at, created_at), created_at),
               lease_expires_at = NULL,
               claim_owner = NULL
           WHERE tenant_id = $1
             AND id = $2::uuid
             AND status NOT IN ('SUCCEEDED', 'DEAD_LETTER')
           RETURNING id`,
          [tenantId, payoutId, normalizedUtr]
        );
        payoutReconciled = (settleRes.rowCount ?? 0) > 0;
      } else if (eventType === 'payout.failed') {
        const diag = sanitizeDiagnosticError(
          `PAYOUT.FAILED: ${input.failureReason ?? 'PROVIDER_REPORTED_FAILURE'}`
        );
        const noteRes = await client.query<{ id: string }>(
          `UPDATE atithi_v14.payout_outbox
           SET last_error = CASE
             WHEN last_error IS NULL OR btrim(last_error) = '' THEN $3
             ELSE left(last_error || ' | ' || $3, 2000)
           END
           WHERE tenant_id = $1
             AND id = $2::uuid
           RETURNING id`,
          [tenantId, payoutId, diag]
        );
        payoutReconciled = (noteRes.rowCount ?? 0) > 0;
      } else if (eventType === 'payout.reversed') {
        // P1-05 (V14.26.3): Cannot reverse an unsettled payout; cumulative reversals cannot exceed disbursed amount.
        if (payoutRow.status !== 'SUCCEEDED') {
          return await markIgnored('PAYOUT_NOT_SUCCEEDED');
        }

        const reversalAmountPaise = input.amountPaise as number;
        const existingRevRes = await client.query<{ existing_sum: string }>(
          `SELECT COALESCE(SUM(amount_paise), 0)::text AS existing_sum
           FROM atithi_v14.payout_reversals
           WHERE tenant_id = $1 AND payout_id = $2::uuid`,
          [tenantId, payoutId]
        );
        const existingSumBigInt = BigInt(existingRevRes.rows[0]?.existing_sum ?? '0');
        // P1-05 (V14.26.4): Full-reversal-only policy — reject any second reversal when existingReversedSum > 0
        // and reject partial reversals (amountPaise !== payout.amount_paise).
        if (existingSumBigInt > 0n || existingSumBigInt + BigInt(reversalAmountPaise) > BigInt(dbAmountPaise)) {
          return await markIgnored('REVERSAL_EXCEEDS_DISBURSED');
        }
        if (reversalAmountPaise !== dbAmountPaise) {
          return await markIgnored('PARTIAL_REVERSAL_UNSUPPORTED');
        }

        // P1-05: Append durably to dedicated payout_reversals table (never depends on truncatable last_error!)
        const reason = sanitizeDiagnosticError(input.failureReason ?? 'PROVIDER_REVERSAL');
        const revInsert = await client.query<{ id: string }>(
          `INSERT INTO atithi_v14.payout_reversals (
             tenant_id, id, payout_id, provider_event_id, amount_paise, reason
           )
           VALUES ($1, $2::uuid, $3::uuid, $4, $5, $6)
           ON CONFLICT (tenant_id, provider_event_id) DO NOTHING
           RETURNING id`,
          [tenantId, crypto.randomUUID(), payoutId, eventId, reversalAmountPaise, reason]
        );
        payoutReconciled = (revInsert.rowCount ?? 0) > 0;

        // Best-effort operator visibility note on last_error (not used for financial calculation)
        await client.query(
          `UPDATE atithi_v14.payout_outbox
           SET last_error = CASE
             WHEN last_error IS NULL OR btrim(last_error) = '' THEN $3
             ELSE left(last_error || ' | ' || $3, 2000)
           END
           WHERE tenant_id = $1
             AND id = $2::uuid`,
          [tenantId, payoutId, `PAYOUT.REVERSED: ${reason}`]
        );
      }
    }

    await client.query(
      `UPDATE atithi_v14.webhook_events
       SET status = 'PROCESSED', processed_at = now()
       WHERE tenant_id = $1 AND provider = 'RAZORPAY' AND provider_event_id = $2`,
      [tenantId, eventId]
    );
    return {
      accepted: true as const,
      status: 'PROCESSED' as const,
      eventId,
      eventType,
      payloadFingerprint,
      payoutReconciled,
    };
  });
}
