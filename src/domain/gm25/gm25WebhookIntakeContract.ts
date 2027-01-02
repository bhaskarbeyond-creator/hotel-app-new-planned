/**
 * AtithiOps V4 — GM25 Webhook Intake & Replay-Safe Settlement Contract
 * (Pure TypeScript · Node crypto.timingSafeEqual · Zero Float Money Math · ₹0 Worker Fee · Zero Wallet)
 *
 * Security & Domain Invariants:
 *   1. Cryptographic HMAC-SHA256 verification uses `crypto.timingSafeEqual` with explicit
 *      length-mismatch fail-closed rejection before buffer comparison (never throws `RangeError`).
 *   2. Strict replay-window guard (`serverNowMs +/- maxSkewMs`) rejects stale or future-skewed timestamps.
 *   3. `utr_reference` + `idempotency_key` deduplication guarantees idempotent replay on identical
 *      payloads and fails closed (`409 CONFLICT`) on any conflicting payload mutation.
 *   4. Honest state machine defaults to `'PENDING PROVIDER CONFIRMATION'` until a cryptographically
 *      signed provider settlement/failure event advances it.
 *   5. Strictly enforces `workerFeePaise === 0n` forever and blocks any wallet / stored-value fields.
 */

import crypto from 'node:crypto';

export const DEFAULT_WEBHOOK_MAX_SKEW_MS = 5 * 60 * 1000; // 5 minutes
export const WORKER_FEE_PAISE_INVARIANT = 0n;
export const HONEST_INITIAL_WEBHOOK_STATE = 'PENDING PROVIDER CONFIRMATION' as const;

export type WebhookConfirmationState =
  | 'PENDING PROVIDER CONFIRMATION'
  | 'CONFIRMED_SETTLED'
  | 'FAILED_REVERSED';

export type SignedProviderEventType =
  | 'PROVIDER_ACK_QUEUED'
  | 'PROVIDER_SETTLED'
  | 'PROVIDER_FAILED';

export type DirectBankDbtRail =
  | 'BANK_DBT_IMPS'
  | 'BANK_DBT_NEFT'
  | 'BANK_DBT_RTGS'
  | 'BANK_DBT_UPI_BANK';

const ALLOWED_DBT_RAILS = new Set<DirectBankDbtRail>([
  'BANK_DBT_IMPS',
  'BANK_DBT_NEFT',
  'BANK_DBT_RTGS',
  'BANK_DBT_UPI_BANK',
]);

const FORBIDDEN_WALLET_KEYS = new Set([
  'walletid',
  'wallet_id',
  'workerwalletid',
  'worker_wallet_id',
  'walletbalancepaise',
  'wallet_balance_paise',
  'storedvaluebalance',
  'stored_value_balance',
  'storedvalueid',
  'stored_value_id',
  'prepaidwallet',
  'prepaid_wallet',
  'escrowwalletid',
  'escrow_wallet_id',
]);

const FORBIDDEN_WALLET_RAIL_RE = /WALLET|STORED_VALUE|PREPAID|ESCROW_WALLET/i;
const DECIMAL_UINT_RE = /^(?:0|[1-9]\d*)$/;
const SHA256_HEX_RE = /^[0-9a-fA-F]{64}$/;
const SAFE_UTR_RE = /^[A-Za-z0-9_-]{6,64}$/;
const SAFE_IDEM_KEY_RE = /^[A-Za-z0-9_-]{16,128}$/;
const SAFE_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;

export interface HmacVerifyResult {
  ok: true;
  digestHex: string;
}

export interface HmacVerifyFailure {
  ok: false;
  code:
    | 'SECRET_MISSING'
    | 'SIGNATURE_MISSING'
    | 'SIGNATURE_LENGTH_MISMATCH'
    | 'SIGNATURE_INVALID_FORMAT'
    | 'SIGNATURE_INVALID';
  message: string;
}

export type HmacVerificationOutcome = HmacVerifyResult | HmacVerifyFailure;

export interface ReplayWindowResult {
  ok: true;
  skewMs: number;
}

export interface ReplayWindowFailure {
  ok: false;
  code: 'TIMESTAMP_INVALID' | 'TIMESTAMP_STALE' | 'TIMESTAMP_FUTURE_SKEW';
  message: string;
}

export type ReplayWindowOutcome = ReplayWindowResult | ReplayWindowFailure;

export interface RawWebhookPayoutEnvelope {
  provider: string;
  eventId: string;
  eventType: SignedProviderEventType;
  settlementId: string;
  payeeId: string;
  utr_reference: string;
  idempotency_key: string;
  disbursementRail: string;
  amountPaise: string;
  workerFeePaise: string;
  eventTimestampMs: number;
  providerReason?: string;
  [extraKey: string]: unknown;
}

export interface NormalizedWebhookPayoutEnvelope {
  provider: string;
  eventId: string;
  eventType: SignedProviderEventType;
  settlementId: string;
  payeeId: string;
  utr_reference: string;
  idempotency_key: string;
  disbursementRail: DirectBankDbtRail;
  amountPaise: bigint;
  workerFeePaise: 0n;
  eventTimestampMs: number;
  providerReason?: string;
  payloadHash: string;
}

export interface WebhookIdempotencyRecord {
  idempotency_key: string;
  utr_reference: string;
  payloadHash: string;
  state: WebhookConfirmationState;
  lastEventId: string;
  updatedAtMs: number;
}

export type WebhookIntakeOutcome =
  | {
      ok: true;
      status: 200 | 202;
      disposition: 'ACCEPTED_NEW' | 'IDEMPOTENT_REPLAY';
      state: WebhookConfirmationState;
      envelope: NormalizedWebhookPayoutEnvelope;
      record: WebhookIdempotencyRecord;
    }
  | {
      ok: false;
      kind: 'UNAUTHORIZED' | 'UNPROCESSABLE' | 'CONFLICT';
      status: 400 | 401 | 409 | 422;
      code: string;
      message: string;
    };

/**
 * Generates lowercase hex HMAC-SHA256 digest over raw canonical payload bytes.
 */
export function signWebhookPayloadHmacSha256(rawBody: string, secret: string): string {
  if (typeof secret !== 'string' || secret.length < 16) {
    throw new RangeError('Webhook HMAC secret must be at least 16 characters.');
  }
  return crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

/**
 * Fail-closed HMAC-SHA256 signature verification using `crypto.timingSafeEqual`.
 * Explicitly guards against length mismatches and non-hex strings without throwing `RangeError`.
 */
export function verifyWebhookHmacSha256(params: {
  rawBody: string | Buffer;
  signatureHeader: string | null | undefined;
  secret: string | null | undefined;
}): HmacVerificationOutcome {
  const { rawBody, signatureHeader, secret } = params;
  if (typeof secret !== 'string' || secret.length < 16) {
    return {
      ok: false,
      code: 'SECRET_MISSING',
      message: 'Webhook HMAC verification failed: signing secret is missing or too short.',
    };
  }
  if (typeof signatureHeader !== 'string' || signatureHeader.trim().length === 0) {
    return {
      ok: false,
      code: 'SIGNATURE_MISSING',
      message: 'Webhook HMAC verification failed: missing signature header.',
    };
  }

  let candidate = signatureHeader.trim();
  if (candidate.toLowerCase().startsWith('sha256=')) {
    candidate = candidate.slice('sha256='.length).trim();
  }

  const expectedHex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');

  if (candidate.length !== expectedHex.length) {
    return {
      ok: false,
      code: 'SIGNATURE_LENGTH_MISMATCH',
      message: `Webhook HMAC signature length mismatch (${candidate.length} vs ${expectedHex.length} hex chars).`,
    };
  }

  if (!SHA256_HEX_RE.test(candidate)) {
    return {
      ok: false,
      code: 'SIGNATURE_INVALID_FORMAT',
      message: 'Webhook HMAC signature contains non-hex characters.',
    };
  }

  const providedBuf = Buffer.from(candidate.toLowerCase(), 'hex');
  if (providedBuf.length !== expectedBuf.length) {
    return {
      ok: false,
      code: 'SIGNATURE_LENGTH_MISMATCH',
      message: 'Webhook HMAC decoded buffer byte length mismatch.',
    };
  }

  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return {
      ok: false,
      code: 'SIGNATURE_INVALID',
      message: 'Webhook HMAC-SHA256 signature verification failed.',
    };
  }

  return { ok: true, digestHex: expectedHex };
}

/**
 * Strict replay-window guard enforcing `serverNowMs - maxSkewMs <= eventTimestampMs <= serverNowMs + maxSkewMs`.
 */
export function validateWebhookReplayWindow(params: {
  eventTimestampMs: number;
  serverNowMs: number;
  maxSkewMs?: number;
}): ReplayWindowOutcome {
  const maxSkewMs = params.maxSkewMs ?? DEFAULT_WEBHOOK_MAX_SKEW_MS;
  if (
    !Number.isFinite(params.eventTimestampMs) ||
    !Number.isFinite(params.serverNowMs) ||
    !Number.isFinite(maxSkewMs) ||
    params.eventTimestampMs <= 0 ||
    params.serverNowMs <= 0 ||
    maxSkewMs <= 0
  ) {
    return {
      ok: false,
      code: 'TIMESTAMP_INVALID',
      message: 'Webhook eventTimestampMs / serverNowMs must be positive finite epoch milliseconds.',
    };
  }

  const deltaMs = params.serverNowMs - params.eventTimestampMs;
  if (deltaMs > maxSkewMs) {
    return {
      ok: false,
      code: 'TIMESTAMP_STALE',
      message: `Webhook timestamp is stale by ${deltaMs}ms (max allowed lag ${maxSkewMs}ms).`,
    };
  }
  if (deltaMs < -maxSkewMs) {
    return {
      ok: false,
      code: 'TIMESTAMP_FUTURE_SKEW',
      message: `Webhook timestamp is ${Math.abs(deltaMs)}ms in the future (max skew ${maxSkewMs}ms).`,
    };
  }

  return { ok: true, skewMs: Math.abs(deltaMs) };
}

function findForbiddenWalletKey(value: unknown, depth = 0): string | null {
  if (depth > 6 || typeof value !== 'object' || value === null) {
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findForbiddenWalletKey(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_WALLET_KEYS.has(key.toLowerCase())) {
      return key;
    }
    const hit = findForbiddenWalletKey(nested, depth + 1);
    if (hit) return hit;
  }
  return null;
}

function parseStrictBigIntPaise(raw: unknown, fieldName: string): bigint | null {
  if (typeof raw !== 'string' || !DECIMAL_UINT_RE.test(raw)) {
    return null;
  }
  return BigInt(raw);
}

export function createPendingSettlementState(): WebhookConfirmationState {
  return HONEST_INITIAL_WEBHOOK_STATE;
}

export function resolveWebhookTransition(params: {
  currentState: WebhookConfirmationState;
  eventType: SignedProviderEventType;
  signatureVerified: boolean;
}):
  | { ok: true; nextState: WebhookConfirmationState }
  | { ok: false; code: string; message: string } {
  const { currentState, eventType, signatureVerified } = params;
  if (!signatureVerified) {
    return {
      ok: false,
      code: 'UNSIGNED_TRANSITION_BLOCKED',
      message: 'Settlement state remains PENDING PROVIDER CONFIRMATION until a signed provider event is verified.',
    };
  }

  if (eventType === 'PROVIDER_ACK_QUEUED') {
    if (currentState !== 'PENDING PROVIDER CONFIRMATION') {
      return {
        ok: false,
        code: 'STATE_TRANSITION_CONFLICT',
        message: `Cannot revert terminal state ${currentState} back to ${HONEST_INITIAL_WEBHOOK_STATE}.`,
      };
    }
    return { ok: true, nextState: 'PENDING PROVIDER CONFIRMATION' };
  }

  if (eventType === 'PROVIDER_SETTLED') {
    if (currentState === 'FAILED_REVERSED') {
      return {
        ok: false,
        code: 'STATE_TRANSITION_CONFLICT',
        message: 'Cannot mark FAILED_REVERSED payout as CONFIRMED_SETTLED.',
      };
    }
    return { ok: true, nextState: 'CONFIRMED_SETTLED' };
  }

  if (eventType === 'PROVIDER_FAILED') {
    if (currentState === 'CONFIRMED_SETTLED') {
      return {
        ok: false,
        code: 'STATE_TRANSITION_CONFLICT',
        message: 'Cannot mark CONFIRMED_SETTLED payout as FAILED_REVERSED without a new adjustment.',
      };
    }
    return { ok: true, nextState: 'FAILED_REVERSED' };
  }

  return {
    ok: false,
    code: 'UNSUPPORTED_PROVIDER_EVENT',
    message: `Unsupported provider eventType '${String(eventType)}'.`,
  };
}

/** Canonical bank UTR identity. Retain the ASCII token contract after trimming/case folding. */
export function normalizeCanonicalUtr(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const canonical = trimmed.toUpperCase();
  return SAFE_UTR_RE.test(canonical) && SAFE_UTR_RE.test(trimmed) ? canonical : null;
}

/** Stable canonical fingerprint; the optional stored spelling supports legacy immutable receipts. */
export function computeWebhookPayloadHash(
  envelope: Omit<NormalizedWebhookPayoutEnvelope, 'payloadHash'>,
  utrReference = envelope.utr_reference
): string {
  return crypto.createHash('sha256').update(JSON.stringify({
    provider: envelope.provider,
    eventType: envelope.eventType,
    settlementId: envelope.settlementId,
    payeeId: envelope.payeeId,
    utr_reference: utrReference,
    idempotency_key: envelope.idempotency_key,
    disbursementRail: envelope.disbursementRail,
    amountPaise: envelope.amountPaise.toString(10),
    workerFeePaise: envelope.workerFeePaise.toString(10),
    providerReason: envelope.providerReason ?? '',
  }), 'utf8').digest('hex');
}

/**
 * Validates and normalizes a raw payout webhook payload with BigInt paise precision,
 * ₹0 worker fee enforcement, zero-wallet invariant, and canonical SHA-256 hash.
 */
export function validateAndNormalizeWebhookEnvelope(
  raw: RawWebhookPayoutEnvelope
):
  | { ok: true; envelope: NormalizedWebhookPayoutEnvelope }
  | { ok: false; status: 400 | 422; code: string; message: string } {
  const forbiddenWalletField = findForbiddenWalletKey(raw);
  if (forbiddenWalletField) {
    return {
      ok: false,
      status: 422,
      code: 'ZERO_WALLET_INVARIANT_VIOLATION',
      message: `Forbidden wallet/stored-value field '${forbiddenWalletField}' rejected: direct bank DBT only.`,
    };
  }

  if (
    typeof raw.disbursementRail !== 'string' ||
    FORBIDDEN_WALLET_RAIL_RE.test(raw.disbursementRail) ||
    !ALLOWED_DBT_RAILS.has(raw.disbursementRail as DirectBankDbtRail)
  ) {
    return {
      ok: false,
      status: 422,
      code: 'ZERO_WALLET_INVARIANT_VIOLATION',
      message: `Unsupported or wallet disbursementRail '${String(raw.disbursementRail)}': direct bank DBT only.`,
    };
  }

  if (typeof raw.provider !== 'string' || raw.provider.trim().length < 2) {
    return { ok: false, status: 400, code: 'INVALID_PROVIDER', message: 'provider is required.' };
  }
  if (typeof raw.eventId !== 'string' || !SAFE_ID_RE.test(raw.eventId)) {
    return { ok: false, status: 400, code: 'INVALID_EVENT_ID', message: 'eventId has invalid format.' };
  }
  if (typeof raw.settlementId !== 'string' || !SAFE_ID_RE.test(raw.settlementId)) {
    return { ok: false, status: 400, code: 'INVALID_SETTLEMENT_ID', message: 'settlementId has invalid format.' };
  }
  if (typeof raw.payeeId !== 'string' || !SAFE_ID_RE.test(raw.payeeId)) {
    return { ok: false, status: 400, code: 'INVALID_PAYEE_ID', message: 'payeeId has invalid format.' };
  }
  const utrReference = normalizeCanonicalUtr(raw.utr_reference);
  if (utrReference === null) {
    return { ok: false, status: 400, code: 'INVALID_UTR_REFERENCE', message: 'utr_reference must match 6..64 safe token characters.' };
  }
  if (typeof raw.idempotency_key !== 'string' || !SAFE_IDEM_KEY_RE.test(raw.idempotency_key)) {
    return { ok: false, status: 400, code: 'INVALID_IDEMPOTENCY_KEY', message: 'idempotency_key must match 16..128 safe token characters.' };
  }

  const amountPaise = parseStrictBigIntPaise(raw.amountPaise, 'amountPaise');
  if (amountPaise === null || amountPaise <= 0n) {
    return {
      ok: false,
      status: 422,
      code: 'INVALID_AMOUNT_PAISE',
      message: 'amountPaise must be a canonical positive integer decimal string.',
    };
  }

  const workerFeePaise = parseStrictBigIntPaise(raw.workerFeePaise, 'workerFeePaise');
  if (workerFeePaise === null) {
    return {
      ok: false,
      status: 422,
      code: 'INVALID_WORKER_FEE_FORMAT',
      message: 'workerFeePaise must be canonical base-10 integer string "0".',
    };
  }
  if (workerFeePaise !== WORKER_FEE_PAISE_INVARIANT) {
    return {
      ok: false,
      status: 422,
      code: 'NON_ZERO_WORKER_FEE_FORBIDDEN',
      message: `₹0 worker fee invariant violated: received ${workerFeePaise.toString(10)} paise.`,
    };
  }

  const envelope: Omit<NormalizedWebhookPayoutEnvelope, 'payloadHash'> = {
    provider: raw.provider.trim().toUpperCase(),
    eventId: raw.eventId,
    eventType: raw.eventType,
    settlementId: raw.settlementId,
    payeeId: raw.payeeId,
    utr_reference: utrReference,
    idempotency_key: raw.idempotency_key,
    disbursementRail: raw.disbursementRail as DirectBankDbtRail,
    amountPaise,
    workerFeePaise: 0n,
    eventTimestampMs: raw.eventTimestampMs,
    ...(typeof raw.providerReason === 'string' && raw.providerReason.trim()
      ? { providerReason: raw.providerReason.trim() } : {}),
  };
  return { ok: true, envelope: { ...envelope, payloadHash: computeWebhookPayloadHash(envelope) } };
}

/**
 * Stateful in-memory / repository contract for processing signed webhooks with
 * HMAC verification, replay bounds, utr_reference + idempotency_key conflict rejection,
 * honest PENDING PROVIDER CONFIRMATION default, and zero-wallet/₹0-worker-fee enforcement.
 */
export class WebhookIntakeProcessor {
  private readonly byIdempotencyKey = new Map<string, WebhookIdempotencyRecord>();
  private readonly byUtrReference = new Map<string, WebhookIdempotencyRecord>();
  private readonly initialState: WebhookConfirmationState = HONEST_INITIAL_WEBHOOK_STATE;

  /** Evaluation is read-only; only a confirmed durable commit may publish a replay record. */
  processSignedWebhook(params: {
    rawBody: string | Buffer;
    signatureHeader: string | null | undefined;
    secret: string | null | undefined;
    serverNowMs: number;
    maxSkewMs?: number;
    currentState?: WebhookConfirmationState;
  }): WebhookIntakeOutcome {
    const hmacCheck = verifyWebhookHmacSha256({
      rawBody: params.rawBody,
      signatureHeader: params.signatureHeader,
      secret: params.secret,
    });
    if (!hmacCheck.ok) {
      return {
        ok: false,
        kind: 'UNAUTHORIZED',
        status: 401,
        code: hmacCheck.code,
        message: hmacCheck.message,
      };
    }

    let parsedRaw: RawWebhookPayoutEnvelope;
    try {
      const rawText = Buffer.isBuffer(params.rawBody)
        ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(params.rawBody)
        : params.rawBody;
      parsedRaw = JSON.parse(rawText) as RawWebhookPayoutEnvelope;
    } catch {
      return {
        ok: false,
        kind: 'UNPROCESSABLE',
        status: 400,
        code: 'INVALID_JSON',
        message: 'Webhook body is not valid JSON.',
      };
    }

    if (typeof parsedRaw !== 'object' || parsedRaw === null || Array.isArray(parsedRaw)) {
      return {
        ok: false,
        kind: 'UNPROCESSABLE',
        status: 400,
        code: 'INVALID_PAYLOAD_TYPE',
        message: 'Webhook JSON body must be an object.',
      };
    }

    const windowCheck = validateWebhookReplayWindow({
      eventTimestampMs: parsedRaw.eventTimestampMs,
      serverNowMs: params.serverNowMs,
      maxSkewMs: params.maxSkewMs,
    });
    if (!windowCheck.ok) {
      return {
        ok: false,
        kind: 'UNPROCESSABLE',
        status: 400,
        code: windowCheck.code,
        message: windowCheck.message,
      };
    }

    const normalized = validateAndNormalizeWebhookEnvelope(parsedRaw);
    if (!normalized.ok) {
      return {
        ok: false,
        kind: 'UNPROCESSABLE',
        status: normalized.status,
        code: normalized.code,
        message: normalized.message,
      };
    }

    const env = normalized.envelope;
    const priorByKey = this.byIdempotencyKey.get(env.idempotency_key);
    const priorByUtr = this.byUtrReference.get(env.utr_reference);

    if (priorByKey) {
      if (priorByKey.utr_reference !== env.utr_reference || priorByKey.payloadHash !== env.payloadHash) {
        return {
          ok: false,
          kind: 'CONFLICT',
          status: 409,
          code: 'PAYLOAD_FINGERPRINT_MISMATCH',
          message: 'Conflicting webhook payload for the existing idempotency key.',
        };
      }
      return {
        ok: true,
        status: 200,
        disposition: 'IDEMPOTENT_REPLAY',
        state: priorByKey.state,
        envelope: env,
        record: priorByKey,
      };
    }

    if (priorByUtr) {
      if (priorByUtr.idempotency_key !== env.idempotency_key || priorByUtr.payloadHash !== env.payloadHash) {
        return {
          ok: false,
          kind: 'CONFLICT',
          status: 409,
          code: 'DUPLICATE_UTR',
          message: 'Bank UTR is already bound to another webhook identity.',
        };
      }
      return {
        ok: true,
        status: 200,
        disposition: 'IDEMPOTENT_REPLAY',
        state: priorByUtr.state,
        envelope: env,
        record: priorByUtr,
      };
    }

    const startingState = params.currentState ?? this.initialState;
    const transition = resolveWebhookTransition({
      currentState: startingState,
      eventType: env.eventType,
      signatureVerified: true,
    });
    if (!transition.ok) {
      return {
        ok: false,
        kind: 'CONFLICT',
        status: 409,
        code: transition.code,
        message: transition.message,
      };
    }

    const record: WebhookIdempotencyRecord = {
      idempotency_key: env.idempotency_key,
      utr_reference: env.utr_reference,
      payloadHash: env.payloadHash,
      state: transition.nextState,
      lastEventId: env.eventId,
      updatedAtMs: params.serverNowMs,
    };

    return {
      ok: true,
      status: transition.nextState === HONEST_INITIAL_WEBHOOK_STATE ? 202 : 200,
      disposition: 'ACCEPTED_NEW',
      state: transition.nextState,
      envelope: env,
      record,
    };
  }

  /** Call only after the repository promise resolves following COMMIT. Never on a dry run or failed write. */
  recordCommittedWebhookReplay(
    outcome: Extract<WebhookIntakeOutcome, { ok: true }>,
    committedState: WebhookConfirmationState = outcome.state
  ): void {
    const record: WebhookIdempotencyRecord = { ...outcome.record, state: committedState };
    this.byIdempotencyKey.set(record.idempotency_key, record);
    this.byUtrReference.set(record.utr_reference, record);
  }
}
