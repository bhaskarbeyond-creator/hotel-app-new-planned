import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import {
  scanAndRedactMessage,
  type LeakCode,
  type MessageRejectReason,
} from '../src/domain/commGuard';
import { normalizeBankUtr } from '../src/domain/payoutOutbox';
import { STRICT_UUID_REGEX } from './db';
import { exactNonNegativeLegacyPaise } from './legacyMoney';

export type SponsorTierCode = 'TRIAL_STANDARD' | 'PACK_10' | 'PACK_25';
export const TRIAL_SPONSOR_COST_PAISE = 77_500;
export const SPONSOR_PACK_10_PAISE = 449_000;
export const SPONSOR_PACK_25_PAISE = 1_047_500;
export const SPONSOR_TIER_PRICING_PAISE: Readonly<Record<SponsorTierCode, number>> = Object.freeze({
  TRIAL_STANDARD: TRIAL_SPONSOR_COST_PAISE,
  PACK_10: SPONSOR_PACK_10_PAISE,
  PACK_25: SPONSOR_PACK_25_PAISE,
});
export const APPROVED_SPONSOR_AMOUNTS_PAISE: ReadonlySet<number> = new Set<number>([
  TRIAL_SPONSOR_COST_PAISE,
  SPONSOR_PACK_10_PAISE,
  SPONSOR_PACK_25_PAISE,
]);
export const MIN_SPONSOR_RESERVATION_PAISE = TRIAL_SPONSOR_COST_PAISE;
export const ALLOWED_SPONSOR_MAX_PAISE = SPONSOR_PACK_25_PAISE;
export const MAX_PAYOUT_BATCH_LIMIT = 100;
export const DEFAULT_PAYOUT_LEASE_SECONDS = 300; // 5 minutes
export const MIN_PAYOUT_LEASE_SECONDS = 30;
export const MAX_PAYOUT_LEASE_SECONDS = 3_600;
const STRICT_PROVIDER_UTR_REGEX = /^(?=.*[A-Za-z0-9])[A-Za-z0-9_-]{6,128}$/;

export type PayoutChannel = 'UPI' | 'IMPS' | 'NEFT' | 'BANK_TRANSFER';
export type PayoutStatus =
  | 'PENDING'
  | 'DISPATCHING'
  | 'RETRY_WAIT'
  | 'SUCCEEDED'
  | 'DEAD_LETTER';

export interface QrTokenRedemptionInput {
  tenantId: string;
  jti: string;
  venueId: string;
  assignmentId: string;
  expiresAt: Date | string;
}

export interface QrTokenRedemptionRecord {
  tenantId: string;
  jti: string;
  venueId: string;
  assignmentId: string;
  expiresAt: Date;
  redeemedAt: Date;
}

export type RedeemQrTokenResult =
  | { redeemed: true; record: QrTokenRedemptionRecord }
  | { redeemed: false; reason: 'REPLAY_DETECTED' };

export interface PayoutOutboxRecord {
  tenantId: string;
  id: string;
  idempotencyKey: string;
  amountPaise: number;
  channel: PayoutChannel;
  status: PayoutStatus;
  attempts: number;
  maxAttempts: number;
  providerUtr: string | null;
  lastError: string | null;
  nextAttemptAt: Date;
  lastDispatchedAt: Date | null;
  settledAt: Date | null;
  createdAt: Date;
  claimOwner: string | null;
  claimGeneration: number;
  claimedAt: Date | null;
  leaseExpiresAt: Date | null;
}

export interface ClaimPayoutOptions {
  claimOwner?: string;
  leaseSeconds?: number;
}

export interface AppendShiftMessageInput {
  id?: string;
  tenantId: string;
  shiftId: string;
  senderRole: string;
  /** Verified server-derived actor subject (`auth.sub`) stored in dedicated `sender_id` column. */
  senderId?: string;
  rawBody: string;
}

export interface ShiftMessageRecord {
  id: string;
  tenantId: string;
  shiftId: string;
  senderRole: string;
  senderId: string | null;
  bodySanitized: string;
  leakBlocked: boolean;
  leakCodes: LeakCode[];
  createdAt: Date;
}

export interface ReserveSponsorBudgetInput {
  id?: string;
  tenantId: string;
  walletId: string;
  idempotencyKey: string;
  trialHotelRef: string;
  tierCode: SponsorTierCode;
  amountPaise: number;
}

export interface SponsorBudgetReservationRecord {
  tenantId: string;
  id: string;
  walletId: string;
  idempotencyKey: string;
  trialHotelRef: string;
  amountPaise: number;
  createdAt: Date;
}

export type ReserveSponsorBudgetResult =
  | { reserved: true; reservation: SponsorBudgetReservationRecord }
  | { reserved: false; reason: 'REPLAY_MATCHED'; reservation: SponsorBudgetReservationRecord }
  | { reserved: false; reason: 'TRIAL_ALREADY_REDEEMED' }
  | { reserved: false; reason: 'IDEMPOTENCY_CONFLICT'; existing: SponsorBudgetReservationRecord };

export class ShiftMessageValidationError extends Error {
  readonly code: MessageRejectReason;
  constructor(code: MessageRejectReason) {
    super(`Shift message rejected: ${code}`);
    this.name = 'ShiftMessageValidationError';
    this.code = code;
  }
}

function assertUuid(value: unknown, label: string): string {
  if (typeof value !== 'string' || !STRICT_UUID_REGEX.test(value)) {
    throw new Error(`INVALID_${label}`);
  }
  return value;
}

function assertBoundedText(value: unknown, label: string, maxLen: number): string {
  if (typeof value !== 'string') {
    throw new Error(`INVALID_${label}`);
  }
  if (value.includes('\u0000')) {
    throw new Error(`INVALID_${label}`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || value.length > maxLen) {
    throw new Error(`INVALID_${label}`);
  }
  return value;
}

/**
 * Atomically records a single-use QR token redemption in `atithi_v14.qr_token_redemptions`.
 * P1-01: Uses bare `ON CONFLICT DO NOTHING` so conflicts on either `(tenant_id, jti)` or the
 * global `uq_qr_redemptions_jti (jti)` index NEVER abort the enclosing PostgreSQL transaction.
 */
export async function redeemQrTokenAtomic(
  client: PoolClient,
  input: QrTokenRedemptionInput
): Promise<RedeemQrTokenResult> {
  const tenantId = assertUuid(input.tenantId, 'TENANT_ID');
  const jti = assertBoundedText(input.jti, 'JTI', 128);
  const venueId = assertBoundedText(input.venueId, 'VENUE_ID', 128);
  const assignmentId = assertBoundedText(input.assignmentId, 'ASSIGNMENT_ID', 128);
  const expiresAt =
    input.expiresAt instanceof Date ? input.expiresAt : new Date(input.expiresAt);
  if (Number.isNaN(expiresAt.getTime())) {
    throw new Error('INVALID_EXPIRES_AT');
  }

  const res = await client.query<{
    tenant_id: string;
    jti: string;
    venue_id: string;
    assignment_id: string;
    expires_at: Date;
    redeemed_at: Date;
  }>(
    `INSERT INTO atithi_v14.qr_token_redemptions (
       tenant_id, jti, venue_id, assignment_id, expires_at
     )
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT DO NOTHING
     RETURNING tenant_id, jti, venue_id, assignment_id, expires_at, redeemed_at`,
    [tenantId, jti, venueId, assignmentId, expiresAt.toISOString()]
  );

  if (res.rowCount === 0 || res.rows.length === 0) {
    return { redeemed: false, reason: 'REPLAY_DETECTED' };
  }

  const row = res.rows[0];
  return {
    redeemed: true,
    record: {
      tenantId: row.tenant_id,
      jti: row.jti,
      venueId: row.venue_id,
      assignmentId: row.assignment_id,
      expiresAt: new Date(row.expires_at),
      redeemedAt: new Date(row.redeemed_at),
    },
  };
}

function sanitizeClaimOwner(raw?: string): string {
  if (!raw || typeof raw !== 'string') return 'system';
  const cleaned = raw.trim();
  if (!cleaned || cleaned.length > 64 || !/^[A-Za-z0-9_.:@-]+$/.test(cleaned)) {
    throw new Error('INVALID_CLAIM_OWNER');
  }
  return cleaned;
}

function normalizeLeaseSeconds(raw?: number): number {
  if (raw === undefined) return DEFAULT_PAYOUT_LEASE_SECONDS;
  if (!Number.isInteger(raw) || raw < MIN_PAYOUT_LEASE_SECONDS || raw > MAX_PAYOUT_LEASE_SECONDS) {
    throw new Error('INVALID_LEASE_SECONDS');
  }
  return raw;
}

type PayoutRow = {
  tenant_id: string;
  id: string;
  idempotency_key: string;
  amount_paise: string | number;
  channel: PayoutChannel;
  status: PayoutStatus;
  attempts: number;
  max_attempts: number;
  provider_utr: string | null;
  last_error: string | null;
  next_attempt_at: Date;
  last_dispatched_at: Date | null;
  settled_at: Date | null;
  claim_owner: string | null;
  claim_generation: number;
  lease_expires_at: Date | null;
  created_at: Date;
};

function mapPayoutRow(row: PayoutRow): PayoutOutboxRecord {
  const claimedAt = row.last_dispatched_at ? new Date(row.last_dispatched_at) : null;
  const leaseExpiresAt = row.lease_expires_at ? new Date(row.lease_expires_at) : null;
  return {
    tenantId: row.tenant_id,
    id: row.id,
    idempotencyKey: row.idempotency_key,
    amountPaise: exactNonNegativeLegacyPaise(row.amount_paise),
    channel: row.channel,
    status: row.status,
    attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts),
    providerUtr: row.provider_utr,
    lastError: row.last_error,
    nextAttemptAt: new Date(row.next_attempt_at),
    lastDispatchedAt: claimedAt,
    settledAt: row.settled_at ? new Date(row.settled_at) : null,
    createdAt: new Date(row.created_at),
    claimOwner: row.claim_owner,
    claimGeneration: Number(row.claim_generation ?? 0),
    claimedAt,
    leaseExpiresAt,
  };
}

/**
 * Atomically claims up to `limit` due payout rows using `FOR UPDATE SKIP LOCKED`,
 * recording `claim_owner`, incrementing `claim_generation`, and setting `lease_expires_at`
 * WITHOUT overwriting diagnostic `last_error`.
 */
export async function claimNextPayoutBatch(
  client: PoolClient,
  limit: number,
  options?: ClaimPayoutOptions
): Promise<PayoutOutboxRecord[]> {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAYOUT_BATCH_LIMIT) {
    throw new Error('INVALID_BATCH_LIMIT');
  }
  const claimOwner = sanitizeClaimOwner(options?.claimOwner);
  const leaseSeconds = normalizeLeaseSeconds(options?.leaseSeconds);

  const res = await client.query<PayoutRow>(
    `WITH next_rows AS (
       SELECT tenant_id, id
       FROM atithi_v14.payout_outbox
       WHERE status IN ('PENDING', 'RETRY_WAIT')
         AND next_attempt_at <= now()
         AND attempts < max_attempts
       ORDER BY next_attempt_at ASC, created_at ASC, id ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE atithi_v14.payout_outbox AS p
     SET status = 'DISPATCHING',
         attempts = p.attempts + 1,
         claim_owner = $3,
         claim_generation = p.claim_generation + 1,
         last_dispatched_at = GREATEST(now(), p.created_at),
         lease_expires_at = now() + ($2 * interval '1 second'),
         next_attempt_at = now() + ($2 * interval '1 second')
     FROM next_rows
     WHERE p.tenant_id = next_rows.tenant_id
       AND p.id = next_rows.id
     RETURNING
       p.tenant_id, p.id, p.idempotency_key, p.amount_paise, p.channel,
       p.status, p.attempts, p.max_attempts, p.provider_utr, p.last_error,
       p.next_attempt_at, p.last_dispatched_at, p.settled_at,
       p.claim_owner, p.claim_generation, p.lease_expires_at, p.created_at`,
    [limit, leaseSeconds, claimOwner]
  );

  return res.rows.map(mapPayoutRow);
}

export interface ReclaimPayoutResult {
  reclaimed: PayoutOutboxRecord[];
  deadLettered: PayoutOutboxRecord[];
  reclaimedCount: number;
  deadLetteredCount: number;
  deadLetteredIds: string[];
}

export type CompletePayoutClaimResult =
  | { completed: true }
  | { completed: false; reason: 'LEASE_EXPIRED_OR_STALE' };

/**
 * P1-02 / P2-01 / P2-04: Reclaims expired `DISPATCHING` payout leases (`lease_expires_at < now()`).
 * Rows with `attempts >= max_attempts` transition cleanly to `DEAD_LETTER` and are returned
 * separately in `deadLettered` / `deadLetteredCount` / `deadLetteredIds`.
 */
export async function reclaimExpiredPayoutClaims(
  client: PoolClient,
  limit: number,
  options?: ClaimPayoutOptions
): Promise<ReclaimPayoutResult> {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAYOUT_BATCH_LIMIT) {
    throw new Error('INVALID_BATCH_LIMIT');
  }
  const claimOwner = sanitizeClaimOwner(options?.claimOwner);
  const leaseSeconds = normalizeLeaseSeconds(options?.leaseSeconds);

  // 1. Transition exhausted expired DISPATCHING rows cleanly to DEAD_LETTER (preserving prior last_error)
  const deadRes = await client.query<PayoutRow>(
    `WITH exhausted_rows AS (
       SELECT tenant_id, id
       FROM atithi_v14.payout_outbox
       WHERE status = 'DISPATCHING'
         AND COALESCE(lease_expires_at, next_attempt_at) < now()
         AND attempts >= max_attempts
       ORDER BY COALESCE(lease_expires_at, next_attempt_at) ASC, created_at ASC, id ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE atithi_v14.payout_outbox AS p
     SET status = 'DEAD_LETTER',
         lease_expires_at = NULL,
         claim_owner = NULL,
         claim_generation = p.claim_generation + 1,
         last_error = CASE
           WHEN p.last_error IS NULL OR btrim(p.last_error) = '' THEN 'LEASE_EXPIRED_MAX_ATTEMPTS'
           WHEN position('LEASE_EXPIRED_MAX_ATTEMPTS' in p.last_error) > 0 THEN p.last_error
           ELSE p.last_error || ' | LEASE_EXPIRED_MAX_ATTEMPTS'
         END
     FROM exhausted_rows
     WHERE p.tenant_id = exhausted_rows.tenant_id
       AND p.id = exhausted_rows.id
     RETURNING
       p.tenant_id, p.id, p.idempotency_key, p.amount_paise, p.channel,
       p.status, p.attempts, p.max_attempts, p.provider_utr, p.last_error,
       p.next_attempt_at, p.last_dispatched_at, p.settled_at,
       p.claim_owner, p.claim_generation, p.lease_expires_at, p.created_at`,
    [limit]
  );

  // 2. Reclaim remaining expired DISPATCHING rows that still have retry attempts available
  const reclaimedRes = await client.query<PayoutRow>(
    `WITH expired_rows AS (
       SELECT tenant_id, id
       FROM atithi_v14.payout_outbox
       WHERE status = 'DISPATCHING'
         AND COALESCE(lease_expires_at, next_attempt_at) < now()
         AND attempts < max_attempts
       ORDER BY COALESCE(lease_expires_at, next_attempt_at) ASC, created_at ASC, id ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE atithi_v14.payout_outbox AS p
     SET status = 'DISPATCHING',
         attempts = p.attempts + 1,
         claim_owner = $3,
         claim_generation = p.claim_generation + 1,
         last_dispatched_at = GREATEST(now(), p.created_at),
         lease_expires_at = now() + ($2 * interval '1 second'),
         next_attempt_at = now() + ($2 * interval '1 second')
     FROM expired_rows
     WHERE p.tenant_id = expired_rows.tenant_id
       AND p.id = expired_rows.id
     RETURNING
       p.tenant_id, p.id, p.idempotency_key, p.amount_paise, p.channel,
       p.status, p.attempts, p.max_attempts, p.provider_utr, p.last_error,
       p.next_attempt_at, p.last_dispatched_at, p.settled_at,
       p.claim_owner, p.claim_generation, p.lease_expires_at, p.created_at`,
    [limit, leaseSeconds, claimOwner]
  );

  const reclaimed = reclaimedRes.rows.map(mapPayoutRow);
  const deadLettered = deadRes.rows.map(mapPayoutRow);
  return {
    reclaimed,
    deadLettered,
    reclaimedCount: reclaimed.length,
    deadLetteredCount: deadLettered.length,
    deadLetteredIds: deadLettered.map((r) => r.id),
  };
}

/**
 * P1-02 / P2-04: Completes a `DISPATCHING` payout ONLY when:
 *   1. `providerUtr` is a genuine, non-empty alphanumeric UTR (NO synthetic fallback!),
 *   2. `claim_generation` and `claim_owner` match, AND
 *   3. `lease_expires_at` is unexpired (`IS NOT NULL AND lease_expires_at > NOW()`).
 */
export async function completePayoutClaim(
  client: PoolClient,
  id: string,
  expectedGeneration: number,
  owner: string,
  providerUtr: string
): Promise<CompletePayoutClaimResult> {
  const payoutId = assertUuid(id, 'PAYOUT_ID').toLowerCase();
  if (!Number.isInteger(expectedGeneration) || expectedGeneration < 1) {
    throw new Error('INVALID_CLAIM_GENERATION');
  }
  const claimOwner = sanitizeClaimOwner(owner);

  if (typeof providerUtr !== 'string' || /[\u0000-\u001F\u007F\u0085]/.test(providerUtr)) {
    throw new Error('INVALID_PROVIDER_UTR');
  }
  const normalizedUtr = normalizeBankUtr(providerUtr);
  if (!STRICT_PROVIDER_UTR_REGEX.test(normalizedUtr)) {
    throw new Error('INVALID_PROVIDER_UTR');
  }

  const res = await client.query<{ id: string }>(
    `UPDATE atithi_v14.payout_outbox
     SET status = 'SUCCEEDED',
         settled_at = GREATEST(now(), COALESCE(last_dispatched_at, created_at), created_at),
         lease_expires_at = NULL,
         provider_utr = $4
     WHERE id = $1::uuid
       AND status = 'DISPATCHING'
       AND claim_generation = $2
       AND claim_owner = $3
       AND lease_expires_at IS NOT NULL
       AND lease_expires_at > NOW()
     RETURNING id`,
    [payoutId, expectedGeneration, claimOwner, normalizedUtr]
  );

  if ((res.rowCount ?? 0) === 0) {
    return { completed: false, reason: 'LEASE_EXPIRED_OR_STALE' };
  }
  return { completed: true };
}

export type ResourceAuthResult =
  | { ok: true }
  | { ok: false; status: 403 | 404; error: 'SHIFT_NOT_FOUND' | 'SHIFT_FORBIDDEN' | 'WALLET_NOT_FOUND' | 'WALLET_FORBIDDEN' };

/**
 * P1-02: Verifies that `shiftId` exists in the caller's tenant (`bookings`) AND that non-ADMIN
 * callers are assigned (`assignments.worker_code`) or actively delegated (`property_delegations.actor_id`).
 */
export async function verifyShiftAccess(
  client: PoolClient,
  input: {
    tenantId: string;
    shiftId: string;
    actorSub: string;
    role: 'BUYER' | 'AGENCY' | 'WORKER' | 'ADMIN';
  }
): Promise<ResourceAuthResult> {
  const tenantId = assertUuid(input.tenantId, 'TENANT_ID').toLowerCase();
  const shiftId = assertBoundedText(input.shiftId, 'SHIFT_ID', 128);
  if (!STRICT_UUID_REGEX.test(shiftId)) {
    return { ok: false, status: 404, error: 'SHIFT_NOT_FOUND' };
  }

  const bookingRes = await client.query<{ property_id: string }>(
    `SELECT property_id
     FROM atithi_v14.bookings
     WHERE tenant_id = $1 AND id = $2::uuid`,
    [tenantId, shiftId.toLowerCase()]
  );
  if (bookingRes.rows.length === 0) {
    return { ok: false, status: 404, error: 'SHIFT_NOT_FOUND' };
  }

  if (input.role === 'ADMIN') {
    return { ok: true };
  }

  if (input.role === 'WORKER') {
    const asgRes = await client.query<{ ok: number }>(
      `SELECT 1 AS ok
       FROM atithi_v14.assignments
       WHERE tenant_id = $1
         AND booking_id = $2::uuid
         AND worker_code = $3
         AND status = 'ACTIVE'
       LIMIT 1`,
      [tenantId, shiftId.toLowerCase(), input.actorSub]
    );
    return asgRes.rows.length > 0
      ? { ok: true }
      : { ok: false, status: 403, error: 'SHIFT_FORBIDDEN' };
  }

  if (input.role === 'BUYER' || input.role === 'AGENCY') {
    if (!STRICT_UUID_REGEX.test(input.actorSub)) {
      return { ok: false, status: 403, error: 'SHIFT_FORBIDDEN' };
    }
    const delRes = await client.query<{ ok: number }>(
      `SELECT 1 AS ok
       FROM atithi_v14.property_delegations
       WHERE tenant_id = $1
         AND property_id = $2::uuid
         AND actor_id = $3::uuid
         AND revoked_at IS NULL
       LIMIT 1`,
      [tenantId, bookingRes.rows[0].property_id, input.actorSub.toLowerCase()]
    );
    return delRes.rows.length > 0
      ? { ok: true }
      : { ok: false, status: 403, error: 'SHIFT_FORBIDDEN' };
  }

  return { ok: false, status: 403, error: 'SHIFT_FORBIDDEN' };
}

/**
 * P1-01: Authorizes non-ADMIN BUYER callers strictly against `sponsor_budget_wallets.owner_user_id`.
 * Never parses free-text wallet labels; fails closed with 403 if owner_user_id is NULL or mismatched.
 */
export async function verifySponsorWalletAccess(
  client: PoolClient,
  input: {
    tenantId: string;
    walletId: string;
    actorSub: string;
    role: 'BUYER' | 'AGENCY' | 'WORKER' | 'ADMIN';
  }
): Promise<ResourceAuthResult> {
  const tenantId = assertUuid(input.tenantId, 'TENANT_ID').toLowerCase();
  const walletId = assertUuid(input.walletId, 'WALLET_ID').toLowerCase();

  const res = await client.query<{ id: string; owner_user_id: string | null }>(
    `SELECT id, owner_user_id
     FROM atithi_v14.sponsor_budget_wallets
     WHERE tenant_id = $1 AND id = $2::uuid`,
    [tenantId, walletId]
  );
  if (res.rows.length === 0) {
    return { ok: false, status: 404, error: 'WALLET_NOT_FOUND' };
  }

  if (input.role === 'ADMIN') {
    return { ok: true };
  }

  if (input.role !== 'BUYER') {
    return { ok: false, status: 403, error: 'WALLET_FORBIDDEN' };
  }

  const ownerUserId = typeof res.rows[0].owner_user_id === 'string' ? res.rows[0].owner_user_id.trim() : '';
  const actorSub = typeof input.actorSub === 'string' ? input.actorSub.trim() : '';
  if (!ownerUserId || !actorSub || ownerUserId !== actorSub) {
    return { ok: false, status: 403, error: 'WALLET_FORBIDDEN' };
  }
  return { ok: true };
}

/**
 * Runs server-side DLP redaction (`scanAndRedactMessage`) BEFORE appending a row to
 * `atithi_v14.shift_messages`. Raw unredacted contact info is never stored.
 */
export async function appendShiftMessage(
  client: PoolClient,
  input: AppendShiftMessageInput
): Promise<ShiftMessageRecord> {
  const id = input.id !== undefined ? assertUuid(input.id, 'MESSAGE_ID') : crypto.randomUUID();
  const tenantId = assertUuid(input.tenantId, 'TENANT_ID').toLowerCase();
  const shiftId = assertBoundedText(input.shiftId, 'SHIFT_ID', 128).trim().toLowerCase();
  const senderRole = assertBoundedText(input.senderRole, 'SENDER_ROLE', 64).trim();
  if (senderRole.includes(':')) {
    throw new Error('INVALID_SENDER_ROLE');
  }
  const senderId =
    input.senderId !== undefined ? assertBoundedText(input.senderId.trim(), 'SENDER_ID', 128) : null;

  if (typeof input.rawBody !== 'string') {
    throw new ShiftMessageValidationError('EMPTY_MESSAGE');
  }
  const scan = scanAndRedactMessage(input.rawBody);
  if (!scan.ok) {
    throw new ShiftMessageValidationError(scan.reason ?? 'EMPTY_MESSAGE');
  }

  const res = await client.query<{
    id: string;
    tenant_id: string;
    shift_id: string;
    sender_role: string;
    sender_id: string | null;
    body_sanitized: string;
    leak_blocked: boolean;
    leak_codes: LeakCode[];
    created_at: Date;
  }>(
    `INSERT INTO atithi_v14.shift_messages (
       id, tenant_id, shift_id, sender_role, sender_id, body_sanitized, leak_blocked, leak_codes
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text[])
     RETURNING id, tenant_id, shift_id, sender_role, sender_id, body_sanitized, leak_blocked, leak_codes, created_at`,
    [
      id,
      tenantId,
      shiftId,
      senderRole,
      senderId,
      scan.sanitizedText,
      scan.leakBlocked,
      scan.leakCodes,
    ]
  );

  const row = res.rows[0];
  return {
    id: row.id,
    tenantId: row.tenant_id,
    shiftId: row.shift_id,
    senderRole: row.sender_role,
    senderId: row.sender_id,
    bodySanitized: row.body_sanitized,
    leakBlocked: row.leak_blocked,
    leakCodes: row.leak_codes,
    createdAt: new Date(row.created_at),
  };
}

/**
 * Explicit, locale-independent Unicode whitespace class (no `\s`):
 * ASCII `\t\n\v\f\r ` (`U+0009–U+000D`, `U+0020`), `U+0085`, `U+00A0`, `U+1680`,
 * `U+2000–U+200A` (incl. `U+2007` Figure Space), `U+2028–U+2029`, `U+202F` (Narrow NBSP),
 * `U+205F`, `U+3000`, and `U+FEFF` (BOM).
 */
export const TRIAL_HOTEL_REF_WS_CLASS =
  '\\u0009-\\u000D \\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028-\\u2029\\u202F\\u205F\\u3000\\uFEFF';
const TRIAL_HOTEL_REF_WS_RUN_REGEX = new RegExp(`[${TRIAL_HOTEL_REF_WS_CLASS}]+`, 'g');
const SQL_TRIAL_HOTEL_REF_WS_CLASS = TRIAL_HOTEL_REF_WS_CLASS.replace(/\\/g, '\\\\');
export const SQL_CANONICAL_TRIAL_REF = `UPPER(btrim(regexp_replace(trial_hotel_ref, E'[${SQL_TRIAL_HOTEL_REF_WS_CLASS}]+', ' ', 'g')))`;

/**
 * Canonicalizes `trialHotelRef` identically to PostgreSQL `SQL_CANONICAL_TRIAL_REF`
 * using the exact same explicit, locale-independent Unicode whitespace class.
 */
export function canonicalizeTrialHotelRef(raw: string): string {
  return raw.replace(TRIAL_HOTEL_REF_WS_RUN_REGEX, ' ').trim().toUpperCase();
}

/**
 * Inserts an idempotent sponsor budget reservation into `atithi_v14.sponsor_budget_reservations`.
 * Never writes directly to `sponsor_budget_wallets`: the SECURITY DEFINER AFTER INSERT trigger
 * (`reserve_sponsor_budget_atomic`) atomically debits `reserved_paise` only when a new row is inserted.
 */
export async function reserveSponsorBudget(
  client: PoolClient,
  input: ReserveSponsorBudgetInput
): Promise<ReserveSponsorBudgetResult> {
  const id =
    input.id !== undefined ? assertUuid(input.id, 'RESERVATION_ID').toLowerCase() : crypto.randomUUID();
  const tenantId = assertUuid(input.tenantId, 'TENANT_ID').toLowerCase();
  const walletId = assertUuid(input.walletId, 'WALLET_ID').toLowerCase();
  const idempotencyKey = assertBoundedText(input.idempotencyKey, 'IDEMPOTENCY_KEY', 128);
  const trialHotelRef = canonicalizeTrialHotelRef(
    assertBoundedText(input.trialHotelRef, 'TRIAL_HOTEL_REF', 128)
  );

  if (
    typeof input.tierCode !== 'string' ||
    !Object.prototype.hasOwnProperty.call(SPONSOR_TIER_PRICING_PAISE, input.tierCode)
  ) {
    throw new Error('INVALID_TIER_CODE');
  }
  const tierPrice = SPONSOR_TIER_PRICING_PAISE[input.tierCode];
  if (input.tierCode === 'TRIAL_STANDARD' && trialHotelRef.length < 4) {
    throw new Error('INVALID_TRIAL_HOTEL_REF');
  }
  if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise !== tierPrice) {
    throw new Error('INVALID_TIER_AMOUNT');
  }

  const resolveExistingByKey = async (): Promise<
    | { reserved: false; reason: 'REPLAY_MATCHED'; reservation: SponsorBudgetReservationRecord }
    | { reserved: false; reason: 'IDEMPOTENCY_CONFLICT'; existing: SponsorBudgetReservationRecord }
    | null
  > => {
    const existingRes = await client.query<{
      tenant_id: string;
      id: string;
      wallet_id: string;
      idempotency_key: string;
      trial_hotel_ref: string;
      amount_paise: string | number;
      created_at: Date;
    }>(
      `SELECT tenant_id, id, wallet_id, idempotency_key, trial_hotel_ref, amount_paise, created_at
       FROM atithi_v14.sponsor_budget_reservations
       WHERE tenant_id = $1 AND idempotency_key = $2`,
      [tenantId, idempotencyKey]
    );
    if (existingRes.rows.length === 0) {
      return null;
    }
    const row = existingRes.rows[0];
    const existing: SponsorBudgetReservationRecord = {
      tenantId: row.tenant_id.toLowerCase(),
      id: row.id.toLowerCase(),
      walletId: row.wallet_id.toLowerCase(),
      idempotencyKey: row.idempotency_key,
      trialHotelRef: row.trial_hotel_ref,
      amountPaise: exactNonNegativeLegacyPaise(row.amount_paise),
      createdAt: new Date(row.created_at),
    };
    const refMatches = canonicalizeTrialHotelRef(existing.trialHotelRef) === trialHotelRef;
    const payloadMatches =
      existing.walletId.toLowerCase() === walletId.toLowerCase() &&
      existing.amountPaise === input.amountPaise &&
      refMatches;

    if (payloadMatches) {
      return { reserved: false, reason: 'REPLAY_MATCHED', reservation: existing };
    }
    return { reserved: false, reason: 'IDEMPOTENCY_CONFLICT', existing };
  };

  // Serialize concurrent TRIAL_STANDARD claims for the same (tenant_id, canonical trialHotelRef).
  if (input.tierCode === 'TRIAL_STANDARD') {
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended($1 || ':trial:' || $2, 0))`,
      [tenantId, trialHotelRef]
    );
  }

  // Step 1 (P1-01): Always resolve existing (tenant_id, idempotency_key) FIRST so legitimate
  // retries return REPLAY_MATCHED (or IDEMPOTENCY_CONFLICT) instead of TRIAL_ALREADY_REDEEMED.
  const preExisting = await resolveExistingByKey();
  if (preExisting !== null) {
    return preExisting;
  }

  // Step 2 (P1-01): Only for a brand-new idempotency_key on TRIAL_STANDARD, block duplicate trials
  // (matching TRIAL_STANDARD amount_paise only, NOT PACK_10 / PACK_25 purchases).
  if (input.tierCode === 'TRIAL_STANDARD') {
    const priorTrialRes = await client.query<{ id: string }>(
      `SELECT id
       FROM atithi_v14.sponsor_budget_reservations
       WHERE tenant_id = $1
         AND amount_paise = $3
         AND ${SQL_CANONICAL_TRIAL_REF} = $2
       LIMIT 1`,
      [tenantId, trialHotelRef, SPONSOR_TIER_PRICING_PAISE.TRIAL_STANDARD]
    );
    if (priorTrialRes.rows.length > 0) {
      return { reserved: false, reason: 'TRIAL_ALREADY_REDEEMED' };
    }
  }

  const res = await client.query<{
    tenant_id: string;
    id: string;
    wallet_id: string;
    idempotency_key: string;
    trial_hotel_ref: string;
    amount_paise: string | number;
    created_at: Date;
  }>(
    `INSERT INTO atithi_v14.sponsor_budget_reservations (
       tenant_id, id, wallet_id, idempotency_key, trial_hotel_ref, amount_paise
     )
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
     RETURNING tenant_id, id, wallet_id, idempotency_key, trial_hotel_ref, amount_paise, created_at`,
    [tenantId, id, walletId, idempotencyKey, trialHotelRef, input.amountPaise]
  );

  if (res.rowCount === 0 || res.rows.length === 0) {
    const raced = await resolveExistingByKey();
    if (raced === null) {
      throw new Error('RESERVATION_CONFLICT_NOT_FOUND');
    }
    return raced;
  }

  const row = res.rows[0];
  return {
    reserved: true,
    reservation: {
      tenantId: row.tenant_id,
      id: row.id,
      walletId: row.wallet_id,
      idempotencyKey: row.idempotency_key,
      trialHotelRef: row.trial_hotel_ref,
      amountPaise: exactNonNegativeLegacyPaise(row.amount_paise),
      createdAt: new Date(row.created_at),
    },
  };
}
