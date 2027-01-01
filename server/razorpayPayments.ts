/**
 * AtithiOps V14.43.1 — Hardened Standalone Razorpay Standard Payments (`v1/orders`) Adapter
 *
 * Server-only module. Never import from frontend `src/` bundles.
 * - Env-only configuration (zero hardcoded secrets)
 * - Honest `isRazorpayPaymentsConfigured()` / `NOT_CONFIGURED` reporting (never fakes payment success)
 * - Ambiguous order-creation failures return `errorCode: 'AMBIGUOUS_OUTCOME'`, `outcome: 'UNKNOWN'`, `retryable: false`
 *   (reconcile by `receipt` before retrying to avoid duplicate orders)
 * - Full HTTP 2xx order identity check (`entity`, `order_` id, `amount`, `currency`, `receipt`, `status`)
 * - Strict `receipt` validation (no pre-trim, rejects whitespace/newlines/control chars, `1..40` chars)
 * - Strict `notes` validation (max 15 entries, max 256 chars per key/value) and `JSON.stringify` `try/catch`
 * - Bounded timeout (`100..60_000 ms`) raced against a hard deadline timer
 * - Allowlisted Razorpay error codes mapped to stable app-controlled messages (zero arbitrary response text echoed)
 * - Event-specific discriminated union webhook parser keeping `order` and `payment` amounts distinct
 * - Constant-time `crypto.timingSafeEqual` checkout & raw-body webhook HMAC-SHA256 verification (fail-closed)
 */

import crypto from 'node:crypto';

export const RAZORPAY_ORDERS_URL = 'https://api.razorpay.com/v1/orders';
export const DEFAULT_RAZORPAY_TIMEOUT_MS = 10_000;
export const MIN_RAZORPAY_TIMEOUT_MS = 100;
export const MAX_RAZORPAY_TIMEOUT_MS = 60_000;
export const MIN_ORDER_AMOUNT_PAISE = 100;
export const MAX_ORDER_AMOUNT_PAISE = 100_000_000;
export const MAX_RECEIPT_LENGTH = 40;
export const MAX_NOTES_ENTRIES = 15;
export const MAX_NOTE_STRING_LENGTH = 256;

const HEX64_REGEX = /^[0-9a-f]{64}$/i;
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const PROVIDER_ERROR_CODE_REGEX = /^[A-Za-z0-9_]{1,64}$/;
const VALID_ORDER_STATUSES = new Set(['created', 'attempted', 'paid'] as const);

export type RazorpayOrderStatus = 'created' | 'attempted' | 'paid';
export type RazorpayFailureOutcome = 'REJECTED' | 'UNKNOWN';
export type RazorpayPaymentsEnv = Readonly<Record<string, string | undefined>>;

/** P2-04: Stable app-controlled messages for known Razorpay error codes (never echoes arbitrary response text). */
const RAZORPAY_ERROR_ALLOWLIST: Readonly<Record<string, string>> = {
  BAD_REQUEST_ERROR: 'Razorpay rejected the order request parameters.',
  GATEWAY_ERROR: 'Payment gateway error while creating Razorpay order.',
  SERVER_ERROR: 'Razorpay server error; reconcile order by receipt before retrying.',
  UNAUTHORIZED: 'Razorpay API credentials were rejected.',
  AUTHENTICATION_ERROR: 'Razorpay API credentials were rejected.',
  FORBIDDEN: 'Razorpay API access is forbidden for this key.',
  NOT_FOUND: 'Razorpay API resource was not found.',
  RATE_LIMIT_ERROR: 'Razorpay API rate limit exceeded; retry after backoff.',
};

export interface RazorpayPaymentsConfig {
  readonly keyId: string;
  readonly keySecret: string;
  readonly webhookSecret: string;
}

export interface CreateRazorpayOrderInput {
  readonly amountPaise: number;
  readonly currency: string;
  readonly receipt: string;
  readonly notes?: Readonly<Record<string, string>>;
}

export interface RazorpayPaymentsDeps {
  readonly env?: RazorpayPaymentsEnv;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

export type CreateRazorpayOrderResult =
  | {
      readonly ok: true;
      readonly orderId: string;
      readonly receipt: string;
      readonly amountPaise: number;
      readonly currency: 'INR';
      readonly status: RazorpayOrderStatus;
    }
  | {
      readonly ok: false;
      readonly errorCode: string;
      readonly errorMessage: string;
      readonly outcome: RazorpayFailureOutcome;
      readonly retryable: boolean;
    };

export interface VerifyRazorpayPaymentSignatureInput {
  readonly orderId: string | undefined;
  readonly paymentId: string | undefined;
  readonly signature: string | undefined;
}

export type RazorpaySignatureVerifyResult =
  | { readonly ok: true; readonly verified: true }
  | { readonly ok: false; readonly verified: false; readonly reason: string };

/** P1-03: Event-specific discriminated union keeping order vs payment amounts strictly separate. */
export type ParsedRazorpayPaymentWebhook =
  | {
      readonly event: 'payment.captured' | 'payment.failed' | 'payment.authorized';
      readonly createdAt: number;
      readonly accountId?: string;
      readonly paymentId: string;
      readonly orderId?: string;
      readonly amountPaise: number;
      readonly currency: string;
      readonly status: string;
      readonly errorCode?: string;
      readonly errorDescription?: string;
    }
  | {
      readonly event: 'order.paid';
      readonly createdAt: number;
      readonly accountId?: string;
      readonly orderId: string;
      readonly orderAmountPaise: number;
      readonly orderAmountPaidPaise: number;
      readonly orderCurrency: string;
      readonly orderStatus: string;
      readonly orderReceipt?: string;
      readonly paymentId?: string;
      readonly paymentAmountPaise?: number;
      readonly paymentCurrency?: string;
      readonly paymentStatus?: string;
    };

/** Reads Razorpay Standard Payments configuration strictly from environment variables. */
export function loadRazorpayPaymentsConfig(
  env: RazorpayPaymentsEnv = process.env
): RazorpayPaymentsConfig {
  const keyId = typeof env.RAZORPAY_KEY_ID === 'string' ? env.RAZORPAY_KEY_ID.trim() : '';
  const keySecret = typeof env.RAZORPAY_KEY_SECRET === 'string' ? env.RAZORPAY_KEY_SECRET.trim() : '';
  const webhookSecret =
    typeof env.RAZORPAY_PAYMENTS_WEBHOOK_SECRET === 'string'
      ? env.RAZORPAY_PAYMENTS_WEBHOOK_SECRET.trim()
      : '';

  return { keyId, keySecret, webhookSecret };
}

/** Honest configuration check — returns true only when outbound order credentials are present. */
export function isRazorpayPaymentsConfigured(env: RazorpayPaymentsEnv = process.env): boolean {
  const cfg = loadRazorpayPaymentsConfig(env);
  return (
    cfg.keyId.length > 0 &&
    cfg.keySecret.length > 0 &&
    !/\s/.test(cfg.keyId) &&
    !/\s/.test(cfg.keySecret)
  );
}

/** Redacts `keySecret`, `keyId`, Basic Auth headers, and control chars from error strings. */
export function sanitizeRazorpayError(
  rawMessage: string,
  secrets: readonly string[] = []
): string {
  let clean = typeof rawMessage === 'string' ? rawMessage : 'Unknown Razorpay API error';
  clean = clean.replace(/[\u0000-\u001F\u007F]/g, ' ');

  for (const secret of secrets) {
    if (typeof secret !== 'string') continue;
    const trimmed = secret.trim();
    if (!trimmed) continue;
    clean = clean.split(trimmed).join('[REDACTED]');
    const encoded = encodeURIComponent(trimmed);
    if (encoded !== trimmed) {
      clean = clean.split(encoded).join('[REDACTED]');
    }
  }

  clean = clean
    .replace(/\bBasic\s+[A-Za-z0-9+/=]+/gi, 'Basic [REDACTED]')
    .replace(/\brzp_(?:live|test)_[A-Za-z0-9]+/gi, '[REDACTED_KEY]')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) return 'Razorpay API request failed';
  return clean.length > 300 ? `${clean.slice(0, 297)}...` : clean;
}

function validateNotes(notes: unknown): { ok: true; value: Record<string, string> } | { ok: false; message: string } {
  if (!notes || typeof notes !== 'object' || Array.isArray(notes)) {
    return { ok: false, message: 'notes must be a plain object with string keys and values.' };
  }
  const proto = Object.getPrototypeOf(notes);
  if (proto !== Object.prototype && proto !== null) {
    return { ok: false, message: 'notes must be a plain object with string keys and values.' };
  }
  const entries = Object.entries(notes as Record<string, unknown>);
  if (entries.length > MAX_NOTES_ENTRIES) {
    return { ok: false, message: `notes supports at most ${MAX_NOTES_ENTRIES} entries.` };
  }
  const cleanNotes: Record<string, string> = {};
  for (const [key, value] of entries) {
    if (!key || key.length > MAX_NOTE_STRING_LENGTH || CONTROL_CHARS_REGEX.test(key)) {
      return { ok: false, message: `note keys must be 1..${MAX_NOTE_STRING_LENGTH} chars without control characters.` };
    }
    if (typeof value !== 'string' || value.length > MAX_NOTE_STRING_LENGTH || CONTROL_CHARS_REGEX.test(value)) {
      return { ok: false, message: `note values must be strings up to ${MAX_NOTE_STRING_LENGTH} chars without control characters.` };
    }
    cleanNotes[key] = value;
  }
  return { ok: true, value: cleanNotes };
}

function extractAllowlistedErrorCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!PROVIDER_ERROR_CODE_REGEX.test(trimmed)) return null;
  return Object.hasOwn(RAZORPAY_ERROR_ALLOWLIST, trimmed) ? trimmed : null;
}

function lookupRazorpayErrorMessage(code: string | null): string | undefined {
  if (!code || !Object.hasOwn(RAZORPAY_ERROR_ALLOWLIST, code)) return undefined;
  return RAZORPAY_ERROR_ALLOWLIST[code];
}

/** Safely serializes a Razorpay order payload, classifying circular/BigInt/non-string failures as INVALID_PAYLOAD. */
export function serializeRazorpayOrderPayload(
  payload: unknown
): { readonly ok: true; readonly body: string } | { readonly ok: false; readonly errorCode: 'INVALID_PAYLOAD'; readonly errorMessage: string; readonly outcome: 'REJECTED'; readonly retryable: false } {
  try {
    const body = JSON.stringify(payload);
    if (typeof body !== 'string') {
      return {
        ok: false,
        errorCode: 'INVALID_PAYLOAD',
        errorMessage: 'Order payload could not be serialized to JSON.',
        outcome: 'REJECTED',
        retryable: false,
      };
    }
    return { ok: true, body };
  } catch {
    return {
      ok: false,
      errorCode: 'INVALID_PAYLOAD',
      errorMessage: 'Order payload could not be serialized to JSON.',
      outcome: 'REJECTED',
      retryable: false,
    };
  }
}

/**
 * Creates a Razorpay Standard Payments order via `POST /v1/orders`.
 *
 * Outcome contract:
 * - Pre-dispatch validation failures => `outcome: 'REJECTED'`, `retryable: false`
 * - `HTTP 400/401/403/404` (confirmed client rejection) => `outcome: 'REJECTED'`, `retryable: false`
 * - `HTTP 429` (explicit pre-acceptance throttle) => `outcome: 'REJECTED'`, `retryable: true`
 * - Network error, timeout, abort, `HTTP 500/502/503/504`, or malformed/mismatched `2xx` body
 *   => `errorCode: 'AMBIGUOUS_OUTCOME'`, `outcome: 'UNKNOWN'`, `retryable: false`.
 *   **Reconcile by `receipt` before retrying** to avoid duplicate Razorpay orders.
 */
export async function createRazorpayOrder(
  input: CreateRazorpayOrderInput,
  deps: RazorpayPaymentsDeps = {}
): Promise<CreateRazorpayOrderResult> {
  const env = deps.env ?? process.env;
  const config = loadRazorpayPaymentsConfig(env);
  const basicToken =
    config.keyId && config.keySecret
      ? Buffer.from(`${config.keyId}:${config.keySecret}`, 'utf8').toString('base64')
      : '';

  if (!isRazorpayPaymentsConfigured(env)) {
    return {
      ok: false,
      errorCode: 'NOT_CONFIGURED',
      errorMessage: 'Razorpay Payments credentials are not configured.',
      outcome: 'REJECTED',
      retryable: false,
    };
  }

  // P2-03: Strict timeout bounds (100..60_000 ms) prevent TimeoutOverflowWarning
  const timeoutMs = deps.timeoutMs ?? DEFAULT_RAZORPAY_TIMEOUT_MS;
  if (
    typeof timeoutMs !== 'number' ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < MIN_RAZORPAY_TIMEOUT_MS ||
    timeoutMs > MAX_RAZORPAY_TIMEOUT_MS
  ) {
    return {
      ok: false,
      errorCode: 'INVALID_TIMEOUT',
      errorMessage: `timeoutMs must be an integer between ${MIN_RAZORPAY_TIMEOUT_MS} and ${MAX_RAZORPAY_TIMEOUT_MS}.`,
      outcome: 'REJECTED',
      retryable: false,
    };
  }

  if (
    typeof input.amountPaise !== 'number' ||
    !Number.isSafeInteger(input.amountPaise) ||
    input.amountPaise < MIN_ORDER_AMOUNT_PAISE ||
    input.amountPaise > MAX_ORDER_AMOUNT_PAISE
  ) {
    return {
      ok: false,
      errorCode: 'INVALID_AMOUNT',
      errorMessage: `amountPaise must be a safe integer between ${MIN_ORDER_AMOUNT_PAISE} and ${MAX_ORDER_AMOUNT_PAISE}.`,
      outcome: 'REJECTED',
      retryable: false,
    };
  }

  if (input.currency !== 'INR') {
    return {
      ok: false,
      errorCode: 'INVALID_CURRENCY',
      errorMessage: 'Only INR currency is supported for Razorpay orders.',
      outcome: 'REJECTED',
      retryable: false,
    };
  }

  // P2-01: Strict receipt validation — do NOT trim/strip newlines before checking
  const receipt = input.receipt;
  if (
    typeof receipt !== 'string' ||
    receipt.length < 1 ||
    receipt.length > MAX_RECEIPT_LENGTH ||
    receipt !== receipt.trim() ||
    CONTROL_CHARS_REGEX.test(receipt)
  ) {
    return {
      ok: false,
      errorCode: 'INVALID_RECEIPT',
      errorMessage: `receipt must be 1..${MAX_RECEIPT_LENGTH} chars with no leading/trailing whitespace or control characters.`,
      outcome: 'REJECTED',
      retryable: false,
    };
  }

  const payload: Record<string, unknown> = {
    amount: input.amountPaise,
    currency: 'INR',
    receipt,
  };

  // P2-02: Validate notes limits (max 15 entries, max 256 chars per key/value)
  if (input.notes !== undefined) {
    const validatedNotes = validateNotes(input.notes);
    if (!validatedNotes.ok) {
      return {
        ok: false,
        errorCode: 'INVALID_NOTES',
        errorMessage: validatedNotes.message,
        outcome: 'REJECTED',
        retryable: false,
      };
    }
    payload.notes = validatedNotes.value;
  }

  // P2-02: Classify JSON serialization failures as INVALID_PAYLOAD (not NETWORK_ERROR)
  const serialized = serializeRazorpayOrderPayload(payload);
  if (!serialized.ok) {
    return serialized;
  }
  const serializedBody = serialized.body;

  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  const deadlinePromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      const timeoutErr = new Error('DEADLINE_EXCEEDED');
      timeoutErr.name = 'AbortError';
      reject(timeoutErr);
    }, timeoutMs);
  });

  const dispatchPromise = (async () => {
    const response = await fetchImpl(RAZORPAY_ORDERS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicToken}`,
        'Content-Type': 'application/json',
      },
      body: serializedBody,
      signal: controller.signal,
    });
    const rawText = await response.text();
    return { response, rawText };
  })();

  // Prevent unhandled rejection if deadlinePromise wins before fetchPromise settles
  dispatchPromise.catch((lateErr: unknown) => {
    if (!timedOut) return;
    const rawName =
      typeof lateErr === 'object' && lateErr !== null && 'name' in lateErr
        ? (lateErr as { name?: unknown }).name
        : undefined;
    const safeName =
      typeof rawName === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(rawName)
        ? rawName
        : 'UNKNOWN_ERROR';
    console.warn(`[razorpay-payments] late dispatch rejection after deadline name=${safeName}`);
  });

  try {
    const { response, rawText } = await Promise.race([dispatchPromise, deadlinePromise]);

    let parsedBody: unknown = null;
    if (rawText.length > 0) {
      try {
        parsedBody = JSON.parse(rawText);
      } catch {
        parsedBody = null;
      }
    }

    if (!response.ok) {
      const errObj =
        parsedBody && typeof parsedBody === 'object' && 'error' in parsedBody
          ? (parsedBody as { error?: Record<string, unknown> }).error
          : undefined;
      const providerCode = extractAllowlistedErrorCode(errObj?.code);
      const allowlistedMessage = lookupRazorpayErrorMessage(providerCode);

      // P2-04: Never echo arbitrary non-JSON provider diagnostic text
      if (response.status === 429) {
        return {
          ok: false,
          errorCode: providerCode ?? 'RATE_LIMIT_ERROR',
          errorMessage: allowlistedMessage ?? RAZORPAY_ERROR_ALLOWLIST.RATE_LIMIT_ERROR,
          outcome: 'REJECTED',
          retryable: true,
        };
      }

      if (response.status >= 400 && response.status < 500) {
        return {
          ok: false,
          errorCode: providerCode ?? `HTTP_${response.status}`,
          errorMessage: allowlistedMessage ?? 'Razorpay API rejected the order request.',
          outcome: 'REJECTED',
          retryable: false,
        };
      }

      // P1-01: Ambiguous 5xx (500/502/503/504) — reconcile by receipt before retrying
      return {
        ok: false,
        errorCode: 'AMBIGUOUS_OUTCOME',
        errorMessage:
          allowlistedMessage ??
          'Ambiguous Razorpay API error; reconcile order by receipt before retrying.',
        outcome: 'UNKNOWN',
        retryable: false,
      };
    }

    // P1-02: Full order response identity validation on HTTP 2xx
    if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
      return {
        ok: false,
        errorCode: 'AMBIGUOUS_OUTCOME',
        errorMessage:
          'Razorpay returned an empty or malformed 2xx order response; reconcile by receipt before retrying.',
        outcome: 'UNKNOWN',
        retryable: false,
      };
    }

    const order = parsedBody as Record<string, unknown>;
    const entity = order.entity;
    const orderId = typeof order.id === 'string' ? order.id : '';
    const amountPaise = order.amount;
    const currency = order.currency;
    const orderReceipt = order.receipt;
    const status = typeof order.status === 'string' ? order.status : '';

    if (
      entity !== 'order' ||
      !orderId.startsWith('order_') ||
      orderId.length <= 'order_'.length ||
      orderId !== orderId.trim() ||
      typeof amountPaise !== 'number' ||
      !Number.isSafeInteger(amountPaise) ||
      amountPaise !== input.amountPaise ||
      currency !== input.currency ||
      orderReceipt !== input.receipt ||
      !VALID_ORDER_STATUSES.has(status as RazorpayOrderStatus)
    ) {
      return {
        ok: false,
        errorCode: 'AMBIGUOUS_OUTCOME',
        errorMessage:
          'Razorpay order response failed identity validation; reconcile by receipt before retrying.',
        outcome: 'UNKNOWN',
        retryable: false,
      };
    }

    return {
      ok: true,
      orderId,
      receipt: orderReceipt,
      amountPaise,
      currency: 'INR',
      status: status as RazorpayOrderStatus,
    };
  } catch (err) {
    const isAbort =
      (err instanceof Error && err.name === 'AbortError') ||
      (typeof err === 'object' && err !== null && 'name' in err && err.name === 'AbortError');

    // P1-01: Never auto-retry ambiguous post-dispatch network/timeout/abort failures
    return {
      ok: false,
      errorCode: 'AMBIGUOUS_OUTCOME',
      errorMessage: isAbort
        ? `Razorpay API request timed out after ${timeoutMs}ms; reconcile order by receipt before retrying.`
        : 'Network error after Razorpay order request dispatch; reconcile order by receipt before retrying.',
      outcome: 'UNKNOWN',
      retryable: false,
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Constant-time HMAC-SHA256 verification of Razorpay checkout payment signatures
 * over `${orderId}|${paymentId}`. Fails closed on missing/malformed inputs.
 */
export function verifyRazorpayPaymentSignature(
  input: VerifyRazorpayPaymentSignatureInput,
  keySecret: string | undefined
): RazorpaySignatureVerifyResult {
  const cleanSecret = typeof keySecret === 'string' ? keySecret.trim() : '';
  if (!cleanSecret) {
    return { ok: false, verified: false, reason: 'KEY_SECRET_NOT_CONFIGURED' };
  }

  const orderId = typeof input.orderId === 'string' ? input.orderId : '';
  const paymentId = typeof input.paymentId === 'string' ? input.paymentId : '';
  const signature = typeof input.signature === 'string' ? input.signature.trim() : '';

  if (!orderId || orderId !== orderId.trim() || /[|\u0000-\u001F\u007F]/.test(orderId)) {
    return { ok: false, verified: false, reason: 'INVALID_ORDER_ID' };
  }
  if (!paymentId || paymentId !== paymentId.trim() || /[|\u0000-\u001F\u007F]/.test(paymentId)) {
    return { ok: false, verified: false, reason: 'INVALID_PAYMENT_ID' };
  }
  if (!HEX64_REGEX.test(signature)) {
    return { ok: false, verified: false, reason: 'MISSING_OR_MALFORMED_SIGNATURE' };
  }

  const expectedBuf = crypto
    .createHmac('sha256', cleanSecret)
    .update(`${orderId}|${paymentId}`, 'utf8')
    .digest();
  const providedBuf = Buffer.from(signature, 'hex');
  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return { ok: false, verified: false, reason: 'HMAC_SIGNATURE_MISMATCH' };
  }
  return { ok: true, verified: true };
}

/**
 * Constant-time HMAC-SHA256 webhook signature verifier over raw bytes (`X-Razorpay-Signature`).
 * Fails closed when webhook secret, raw body, or signature header is missing/malformed.
 */
export function verifyRazorpayPaymentsWebhook(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  webhookSecret: string | undefined
): RazorpaySignatureVerifyResult {
  const cleanSecret = typeof webhookSecret === 'string' ? webhookSecret.trim() : '';
  if (!cleanSecret) {
    return { ok: false, verified: false, reason: 'WEBHOOK_SECRET_NOT_CONFIGURED' };
  }

  const rawBuf = Buffer.isBuffer(rawBody)
    ? rawBody
    : typeof rawBody === 'string'
      ? Buffer.from(rawBody, 'utf8')
      : Buffer.alloc(0);
  if (rawBuf.length === 0) {
    return { ok: false, verified: false, reason: 'EMPTY_WEBHOOK_BODY' };
  }

  const cleanSig = typeof signatureHeader === 'string' ? signatureHeader.trim() : '';
  if (!HEX64_REGEX.test(cleanSig)) {
    return { ok: false, verified: false, reason: 'MISSING_OR_MALFORMED_SIGNATURE_HEADER' };
  }

  const expectedBuf = crypto.createHmac('sha256', cleanSecret).update(rawBuf).digest();
  const providedBuf = Buffer.from(cleanSig, 'hex');
  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return { ok: false, verified: false, reason: 'HMAC_SIGNATURE_MISMATCH' };
  }
  return { ok: true, verified: true };
}

function asNonEmptyTrimmedString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asNonNegativeSafeInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function getNestedEntity(payload: Record<string, unknown>, key: string): Record<string, unknown> | undefined {
  const wrapper = payload[key];
  if (!wrapper || typeof wrapper !== 'object' || Array.isArray(wrapper)) return undefined;
  const entity = (wrapper as { entity?: unknown }).entity;
  if (!entity || typeof entity !== 'object' || Array.isArray(entity)) return undefined;
  return entity as Record<string, unknown>;
}

/**
 * P1-03: Event-specific validated webhook extractor returning a discriminated union.
 * - Requires non-empty `event`, positive finite integer `created_at`, and valid `account_id` (if provided)
 * - Keeps `order` amounts (`orderAmountPaise`, `orderAmountPaidPaise`) strictly distinct from `paymentAmountPaise`
 *   so installment orders (e.g., ₹500 order, ₹200 final payment) are never conflated
 * - Returns `null` on unsupported events or incomplete/corrupted payloads without throwing
 */
export function parseRazorpayPaymentWebhook(body: unknown): ParsedRazorpayPaymentWebhook | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const obj = body as Record<string, unknown>;
  const event = asNonEmptyTrimmedString(obj.event);
  if (!event) return null;

  const createdAt = obj.created_at;
  if (typeof createdAt !== 'number' || !Number.isSafeInteger(createdAt) || createdAt <= 0) {
    return null;
  }

  let accountId: string | undefined;
  if (obj.account_id !== undefined) {
    accountId = asNonEmptyTrimmedString(obj.account_id);
    if (!accountId) return null;
  }

  const payload = obj.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const payloadObj = payload as Record<string, unknown>;

  if (event === 'payment.captured' || event === 'payment.failed' || event === 'payment.authorized') {
    const paymentEntity = getNestedEntity(payloadObj, 'payment');
    if (!paymentEntity) return null;

    const paymentId = asNonEmptyTrimmedString(paymentEntity.id);
    const amountPaise = asNonNegativeSafeInt(paymentEntity.amount);
    const currency = asNonEmptyTrimmedString(paymentEntity.currency);
    const status = asNonEmptyTrimmedString(paymentEntity.status);
    if (!paymentId || !paymentId.startsWith('pay_') || amountPaise === undefined || currency !== 'INR' || !status) {
      return null;
    }

    const expectedStatus =
      event === 'payment.captured'
        ? 'captured'
        : event === 'payment.failed'
          ? 'failed'
          : 'authorized';
    if (status !== expectedStatus) return null;

    const orderId = asNonEmptyTrimmedString(paymentEntity.order_id);
    const errorCode = extractAllowlistedErrorCode(paymentEntity.error_code) ?? undefined;
    const errorDescription = lookupRazorpayErrorMessage(errorCode ?? null);

    return {
      event,
      createdAt,
      ...(accountId !== undefined ? { accountId } : {}),
      paymentId,
      ...(orderId !== undefined ? { orderId } : {}),
      amountPaise,
      currency,
      status,
      ...(errorCode !== undefined ? { errorCode } : {}),
      ...(errorDescription !== undefined ? { errorDescription } : {}),
    };
  }

  if (event === 'order.paid') {
    const orderEntity = getNestedEntity(payloadObj, 'order');
    if (!orderEntity) return null;

    const orderId = asNonEmptyTrimmedString(orderEntity.id);
    const orderAmountPaise = asNonNegativeSafeInt(orderEntity.amount);
    const orderAmountPaidPaise = asNonNegativeSafeInt(orderEntity.amount_paid);
    const orderCurrency = asNonEmptyTrimmedString(orderEntity.currency);
    const orderStatus = asNonEmptyTrimmedString(orderEntity.status);

    if (
      !orderId ||
      !orderId.startsWith('order_') ||
      orderAmountPaise === undefined ||
      orderAmountPaidPaise === undefined ||
      orderCurrency !== 'INR' ||
      !orderStatus ||
      orderStatus !== 'paid' ||
      orderAmountPaidPaise !== orderAmountPaise
    ) {
      return null;
    }

    const orderReceipt = asNonEmptyTrimmedString(orderEntity.receipt);
    const paymentEntity = getNestedEntity(payloadObj, 'payment');

    let paymentId: string | undefined;
    let paymentAmountPaise: number | undefined;
    let paymentCurrency: string | undefined;
    let paymentStatus: string | undefined;

    if (payloadObj.payment !== undefined) {
      if (!paymentEntity) return null;
      paymentId = asNonEmptyTrimmedString(paymentEntity.id);
      const paymentOrderId = asNonEmptyTrimmedString(paymentEntity.order_id);
      paymentAmountPaise = asNonNegativeSafeInt(paymentEntity.amount);
      paymentCurrency = asNonEmptyTrimmedString(paymentEntity.currency);
      paymentStatus = asNonEmptyTrimmedString(paymentEntity.status);
      if (
        !paymentId ||
        !paymentId.startsWith('pay_') ||
        paymentOrderId !== orderId ||
        paymentAmountPaise === undefined ||
        paymentAmountPaise > orderAmountPaise ||
        paymentCurrency !== orderCurrency ||
        paymentStatus !== 'captured'
      ) {
        return null;
      }
    }

    return {
      event: 'order.paid',
      createdAt,
      ...(accountId !== undefined ? { accountId } : {}),
      orderId,
      orderAmountPaise,
      orderAmountPaidPaise,
      orderCurrency,
      orderStatus,
      ...(orderReceipt !== undefined ? { orderReceipt } : {}),
      ...(paymentId !== undefined ? { paymentId } : {}),
      ...(paymentAmountPaise !== undefined ? { paymentAmountPaise } : {}),
      ...(paymentCurrency !== undefined ? { paymentCurrency } : {}),
      ...(paymentStatus !== undefined ? { paymentStatus } : {}),
    };
  }

  return null;
}
