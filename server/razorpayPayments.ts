/**
 * AtithiOps V14.43 — Standalone Razorpay Standard Payments (`v1/orders`) Adapter
 *
 * Server-only module. Never import from frontend `src/` bundles.
 * - Reads configuration exclusively from env vars (zero hardcoded secrets)
 * - Honest `isRazorpayPaymentsConfigured()` / `NOT_CONFIGURED` reporting (never fakes payment success)
 * - Strict order bounds: `100 <= amountPaise <= 100_000_000`, `currency === 'INR'`, `receipt <= 40` chars
 * - Native `fetch` with strict 10s `AbortController` timeout
 * - Sanitizes `keySecret`, `keyId`, and Basic Auth headers from all error outputs
 * - Constant-time `crypto.timingSafeEqual` payment & raw-body webhook HMAC-SHA256 verification (fail-closed)
 * - Safe typed webhook payload extractor for `payment.captured`, `payment.failed`, `payment.authorized`, `order.paid`
 */

import crypto from 'node:crypto';

export const RAZORPAY_ORDERS_URL = 'https://api.razorpay.com/v1/orders';
export const DEFAULT_RAZORPAY_TIMEOUT_MS = 10_000;
export const MIN_ORDER_AMOUNT_PAISE = 100;
export const MAX_ORDER_AMOUNT_PAISE = 100_000_000;
export const MAX_RECEIPT_LENGTH = 40;

const HEX64_REGEX = /^[0-9a-f]{64}$/i;
const SUPPORTED_WEBHOOK_EVENTS = new Set([
  'payment.captured',
  'payment.failed',
  'payment.authorized',
  'order.paid',
] as const);

export type RazorpayPaymentsEnv = Readonly<Record<string, string | undefined>>;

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
      readonly amountPaise: number;
      readonly currency: 'INR';
      readonly status: string;
    }
  | {
      readonly ok: false;
      readonly errorCode: string;
      readonly errorMessage: string;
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

export type RazorpayPaymentWebhookEvent =
  | 'payment.captured'
  | 'payment.failed'
  | 'payment.authorized'
  | 'order.paid';

export interface ParsedRazorpayPaymentWebhook {
  readonly event: RazorpayPaymentWebhookEvent;
  readonly accountId?: string;
  readonly paymentId?: string;
  readonly orderId?: string;
  readonly amountPaise?: number;
  readonly currency?: string;
  readonly status?: string;
  readonly errorCode?: string;
  readonly errorDescription?: string;
}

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

/**
 * Creates a Razorpay Standard Payments order via `POST /v1/orders`.
 * Fails honestly with `NOT_CONFIGURED` when env credentials are missing.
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
  const secrets = [config.keySecret, config.keyId, config.webhookSecret, basicToken];

  if (!isRazorpayPaymentsConfigured(env)) {
    return {
      ok: false,
      errorCode: 'NOT_CONFIGURED',
      errorMessage: 'Razorpay Payments credentials are not configured.',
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
      retryable: false,
    };
  }

  if (input.currency !== 'INR') {
    return {
      ok: false,
      errorCode: 'INVALID_CURRENCY',
      errorMessage: 'Only INR currency is supported for Razorpay orders.',
      retryable: false,
    };
  }

  const receipt = typeof input.receipt === 'string' ? input.receipt.trim() : '';
  if (!receipt || receipt.length > MAX_RECEIPT_LENGTH || /[\u0000-\u001F\u007F]/.test(receipt)) {
    return {
      ok: false,
      errorCode: 'INVALID_RECEIPT',
      errorMessage: `receipt must be a non-empty string up to ${MAX_RECEIPT_LENGTH} characters.`,
      retryable: false,
    };
  }

  const payload: Record<string, unknown> = {
    amount: input.amountPaise,
    currency: 'INR',
    receipt,
  };
  if (input.notes && typeof input.notes === 'object') {
    payload.notes = input.notes;
  }

  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const timeoutMs =
    typeof deps.timeoutMs === 'number' && Number.isSafeInteger(deps.timeoutMs) && deps.timeoutMs > 0
      ? deps.timeoutMs
      : DEFAULT_RAZORPAY_TIMEOUT_MS;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(RAZORPAY_ORDERS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const rawText = await response.text();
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
      const rawCode =
        typeof errObj?.code === 'string' && errObj.code.trim().length > 0
          ? errObj.code
          : `HTTP_${response.status}`;
      const rawDesc =
        typeof errObj?.description === 'string' && errObj.description.trim().length > 0
          ? errObj.description
          : rawText || `Razorpay API returned HTTP ${response.status}`;

      return {
        ok: false,
        errorCode: sanitizeRazorpayError(rawCode, secrets).slice(0, 64),
        errorMessage: sanitizeRazorpayError(rawDesc, secrets),
        retryable: response.status === 429 || response.status >= 500,
      };
    }

    if (!parsedBody || typeof parsedBody !== 'object') {
      return {
        ok: false,
        errorCode: 'INVALID_RESPONSE',
        errorMessage: 'Razorpay API returned a non-JSON or empty order response.',
        retryable: false,
      };
    }

    const order = parsedBody as Record<string, unknown>;
    const orderId = typeof order.id === 'string' ? order.id.trim() : '';
    const amountPaise = order.amount;
    const currency = order.currency;
    const status = typeof order.status === 'string' ? order.status.trim() : '';

    if (
      !orderId ||
      typeof amountPaise !== 'number' ||
      !Number.isSafeInteger(amountPaise) ||
      amountPaise !== input.amountPaise ||
      currency !== 'INR' ||
      !status
    ) {
      return {
        ok: false,
        errorCode: 'INVALID_ORDER_RESPONSE',
        errorMessage: 'Razorpay order response did not match expected id, amount, currency, or status.',
        retryable: false,
      };
    }

    return {
      ok: true,
      orderId,
      amountPaise,
      currency: 'INR',
      status,
    };
  } catch (err) {
    const isAbort =
      (err instanceof Error && err.name === 'AbortError') ||
      (typeof err === 'object' && err !== null && 'name' in err && err.name === 'AbortError');
    const rawMsg = err instanceof Error ? err.message : String(err);

    return {
      ok: false,
      errorCode: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
      errorMessage: isAbort
        ? `Razorpay API request timed out after ${timeoutMs}ms.`
        : sanitizeRazorpayError(rawMsg, secrets),
      retryable: true,
    };
  } finally {
    clearTimeout(timer);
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

/**
 * Safe typed extractor for Razorpay Standard Payments webhook events:
 * `payment.captured`, `payment.failed`, `payment.authorized`, and `order.paid`.
 * Returns `null` on unsupported events or malformed payloads without throwing.
 */
export function parseRazorpayPaymentWebhook(body: unknown): ParsedRazorpayPaymentWebhook | null {
  if (!body || typeof body !== 'object') return null;
  const obj = body as Record<string, unknown>;
  const event = typeof obj.event === 'string' ? obj.event.trim() : '';
  if (!SUPPORTED_WEBHOOK_EVENTS.has(event as RazorpayPaymentWebhookEvent)) return null;

  const accountId =
    typeof obj.account_id === 'string' && obj.account_id.trim().length > 0
      ? obj.account_id.trim()
      : undefined;

  const payload =
    obj.payload && typeof obj.payload === 'object'
      ? (obj.payload as Record<string, unknown>)
      : undefined;
  const paymentEntity =
    payload?.payment &&
    typeof payload.payment === 'object' &&
    'entity' in payload.payment &&
    (payload.payment as { entity?: unknown }).entity &&
    typeof (payload.payment as { entity?: unknown }).entity === 'object'
      ? ((payload.payment as { entity: Record<string, unknown> }).entity)
      : undefined;
  const orderEntity =
    payload?.order &&
    typeof payload.order === 'object' &&
    'entity' in payload.order &&
    (payload.order as { entity?: unknown }).entity &&
    typeof (payload.order as { entity?: unknown }).entity === 'object'
      ? ((payload.order as { entity: Record<string, unknown> }).entity)
      : undefined;

  const primaryEntity = paymentEntity ?? orderEntity;
  const paymentId =
    typeof paymentEntity?.id === 'string' && paymentEntity.id.trim().length > 0
      ? paymentEntity.id.trim()
      : undefined;
  const orderId =
    typeof orderEntity?.id === 'string' && orderEntity.id.trim().length > 0
      ? orderEntity.id.trim()
      : typeof paymentEntity?.order_id === 'string' && paymentEntity.order_id.trim().length > 0
        ? paymentEntity.order_id.trim()
        : undefined;
  const rawAmount = primaryEntity?.amount;
  const amountPaise =
    typeof rawAmount === 'number' && Number.isSafeInteger(rawAmount) && rawAmount >= 0
      ? rawAmount
      : undefined;
  const currency =
    typeof primaryEntity?.currency === 'string' && primaryEntity.currency.trim().length > 0
      ? primaryEntity.currency.trim()
      : undefined;
  const status =
    typeof primaryEntity?.status === 'string' && primaryEntity.status.trim().length > 0
      ? primaryEntity.status.trim()
      : undefined;
  const errorCode =
    typeof paymentEntity?.error_code === 'string' && paymentEntity.error_code.trim().length > 0
      ? paymentEntity.error_code.trim()
      : undefined;
  const errorDescription =
    typeof paymentEntity?.error_description === 'string' && paymentEntity.error_description.trim().length > 0
      ? paymentEntity.error_description.trim()
      : undefined;

  return {
    event: event as RazorpayPaymentWebhookEvent,
    ...(accountId !== undefined ? { accountId } : {}),
    ...(paymentId !== undefined ? { paymentId } : {}),
    ...(orderId !== undefined ? { orderId } : {}),
    ...(amountPaise !== undefined ? { amountPaise } : {}),
    ...(currency !== undefined ? { currency } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(errorCode !== undefined ? { errorCode } : {}),
    ...(errorDescription !== undefined ? { errorDescription } : {}),
  };
}
