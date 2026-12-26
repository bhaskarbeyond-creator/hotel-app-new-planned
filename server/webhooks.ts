import crypto from 'node:crypto';
import { withTenantTx, STRICT_UUID_REGEX, type QueryablePool } from './db';
import { normalizeBankUtr } from '../src/domain/payoutOutbox';
import { sanitizeDiagnosticError } from './payoutWorker';

const HEX64_REGEX = /^[0-9a-f]{64}$/i;
const STRICT_PROVIDER_UTR_REGEX = /^(?=.*[A-Za-z0-9])[A-Za-z0-9_-]{6,128}$/;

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
}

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
      accepted: true;
      status: 'PROCESSED';
      eventId: string;
      eventType: string;
      payloadFingerprint: string;
      payoutReconciled: boolean;
    };

/**
 * Persists verified Razorpay webhook event idempotently in `atithi_v14.webhook_events`
 * and reconciles matching `payout_outbox` rows atomically inside the same tenant transaction.
 * Duplicate `eventId` deliveries return `DUPLICATE_IGNORED` with zero side effects.
 */
export async function processRazorpayWebhookEvent(
  pool: QueryablePool,
  input: ProcessRazorpayWebhookInput
): Promise<ProcessRazorpayWebhookResult> {
  if (typeof input.tenantId !== 'string' || !STRICT_UUID_REGEX.test(input.tenantId)) {
    throw new Error('INVALID_TENANT_ID');
  }
  const tenantId = input.tenantId.toLowerCase();
  const eventId = typeof input.eventId === 'string' ? input.eventId.trim() : '';
  if (!eventId || eventId.length > 128 || eventId.includes('\u0000')) {
    throw new Error('INVALID_EVENT_ID');
  }
  const eventType = typeof input.eventType === 'string' ? input.eventType.trim() : '';
  if (!eventType || eventType.length > 128 || eventType.includes('\u0000')) {
    throw new Error('INVALID_EVENT_TYPE');
  }

  const rawBuf = Buffer.isBuffer(input.rawBody) ? input.rawBody : Buffer.from(input.rawBody, 'utf8');
  const payloadFingerprint = crypto.createHash('sha256').update(rawBuf).digest('hex');

  return withTenantTx(pool, { tenantId }, async (client) => {
    const insertRes = await client.query<{ provider_event_id: string }>(
      `INSERT INTO atithi_v14.webhook_events (
         tenant_id, provider, provider_event_id, payload_fingerprint, signature_verified, status, processed_at
       )
       VALUES ($1, 'RAZORPAY', $2, $3, true, 'PROCESSED', now())
       ON CONFLICT (tenant_id, provider, provider_event_id) DO NOTHING
       RETURNING provider_event_id`,
      [tenantId, eventId, payloadFingerprint]
    );

    if ((insertRes.rowCount ?? 0) === 0 || insertRes.rows.length === 0) {
      return {
        accepted: true as const,
        status: 'DUPLICATE_IGNORED' as const,
        eventId,
        eventType,
        payloadFingerprint,
        payoutReconciled: false,
      };
    }

    let payoutReconciled = false;
    if (input.payoutId !== undefined) {
      if (typeof input.payoutId !== 'string' || !STRICT_UUID_REGEX.test(input.payoutId)) {
        throw new Error('INVALID_PAYOUT_ID');
      }
      const payoutId = input.payoutId.toLowerCase();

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
      } else if (eventType === 'payout.failed' || eventType === 'payout.reversed') {
        const diag = sanitizeDiagnosticError(
          `${eventType.toUpperCase()}: ${input.failureReason ?? 'PROVIDER_REPORTED_FAILURE'}`
        );
        // Safe audit note append on last_error (allowed even on terminal rows by guard_payout_outbox_update)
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
      }
    }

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
