/**
 * AtithiOps V14.42.1 — Hardened Standalone WhatsApp Cloud API (Meta Graph v25.0) Adapter
 *
 * Server-only module. Never import from frontend `src/` bundles.
 * - Explicit mode separation: `DISABLED` (unconfigured) | `SANDBOX` (allowlist enforced) | `PRODUCTION` (opt-in flag required)
 * - Strict phone normalization preserving ASCII + Telugu (౦-౯) + Devanagari (०-९) digits while rejecting unsupported chars
 * - Ambiguous post-dispatch failures return `outcome: 'UNKNOWN'`, `errorCode: 'UNKNOWN_OUTCOME'`, `retryable: false`
 *   (operator/worker MUST reconcile delivery status before re-dispatch to prevent duplicate messages)
 * - Bounded timeout (`100..60_000 ms`) raced against a hard deadline timer
 * - Safe JSON payload serialization inside `try/catch` (`INVALID_PAYLOAD`)
 * - Allowlisted Meta Graph API error codes mapped to stable app-controlled messages (no arbitrary provider text echoed)
 * - Constant-time `crypto.timingSafeEqual` webhook challenge & raw-body HMAC-SHA256 verification (fail-closed)
 * - Strict webhook envelope validation preserving `wabaId` and `phoneNumberId` for multi-tenant routing
 */

import crypto from 'node:crypto';

export const DEFAULT_WHATSAPP_API_VERSION = 'v25.0';
export const DEFAULT_WHATSAPP_TIMEOUT_MS = 10_000;
export const MIN_WHATSAPP_TIMEOUT_MS = 100;
export const MAX_WHATSAPP_TIMEOUT_MS = 60_000;
export const DEFAULT_WHATSAPP_LANGUAGE_CODE = 'en_US';

const WHATSAPP_API_VERSION_REGEX = /^v\d+\.\d+$/;
const PHONE_NUMBER_ID_REGEX = /^\d{6,32}$/;
const TEMPLATE_NAME_REGEX = /^[a-z0-9_]{1,512}$/;
const SHA256_HEADER_REGEX = /^sha256=([0-9a-f]{64})$/i;
const VALID_DELIVERY_STATUSES = new Set(['sent', 'delivered', 'read', 'failed'] as const);
const PROVIDER_ERROR_CODE_REGEX = /^[A-Za-z0-9_]{1,32}$/;
const UNIX_TIMESTAMP_REGEX = /^[1-9]\d{0,15}$/;

const STRICT_E164_PATTERNS = [
  /^\+91([6-9]\d{9})$/,
  /^0091([6-9]\d{9})$/,
  /^91([6-9]\d{9})$/,
  /^0([6-9]\d{9})$/,
  /^([6-9]\d{9})$/,
] as const;

/** P2-04: Stable app-controlled messages for known Meta Graph API error codes (never echoes arbitrary response text). */
const META_ERROR_ALLOWLIST: Readonly<Record<string, string>> = {
  '100': 'Invalid template or message parameter.',
  '190': 'Meta access token is invalid or expired.',
  '200': 'Insufficient WhatsApp Business API permissions.',
  '368': 'WhatsApp Business account is temporarily blocked by policy.',
  '130429': 'WhatsApp API throughput rate limit exceeded.',
  '131000': 'WhatsApp platform encountered an internal error.',
  '131026': 'Message undeliverable to recipient.',
  '131030': 'Recipient phone number is not on the Meta test allowlist.',
  '131047': 'Outside the 24-hour customer service window; approved template required.',
  '131056': 'Pair rate limit exceeded for this recipient.',
  '132000': 'Template parameter count mismatch.',
  '132001': 'WhatsApp template does not exist or is not approved for this language.',
  '132012': 'Template parameter format mismatch.',
  '132015': 'WhatsApp template is paused.',
  '132016': 'WhatsApp template is disabled.',
};

export type WhatsAppEnv = Readonly<Record<string, string | undefined>>;
export type WhatsAppMode = 'DISABLED' | 'SANDBOX' | 'PRODUCTION';
export type WhatsAppFailureOutcome = 'REJECTED' | 'UNKNOWN';

export interface WhatsAppConfig {
  readonly accessToken: string;
  readonly phoneNumberId: string;
  readonly wabaId: string;
  readonly apiVersion: string;
  readonly webhookVerifyToken: string;
  readonly appSecret: string;
  readonly sandbox: boolean;
  readonly productionEnabled: boolean;
  readonly sandboxAllowlist: readonly string[];
  readonly mode: WhatsAppMode;
}

export interface SendTemplateMessageInput {
  readonly to: string;
  readonly templateName: string;
  readonly languageCode?: string;
  readonly components?: ReadonlyArray<Record<string, unknown>>;
}

export interface WhatsAppClientDeps {
  readonly env?: WhatsAppEnv;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

export type SendTemplateMessageResult =
  | {
      readonly ok: true;
      readonly messageId: string;
      readonly recipient: string;
      readonly sandbox: boolean;
    }
  | {
      readonly ok: false;
      readonly errorCode: string;
      readonly errorMessage: string;
      readonly outcome: WhatsAppFailureOutcome;
      readonly retryable: boolean;
    };

export interface MetaWebhookChallengeInput {
  readonly mode: string | undefined;
  readonly verifyToken: string | undefined;
  readonly challenge: string | undefined;
}

export type MetaWebhookChallengeResult =
  | { readonly ok: true; readonly challenge: string }
  | { readonly ok: false; readonly reason: string };

export type MetaWebhookSignatureResult =
  | { readonly ok: true; readonly verified: true }
  | { readonly ok: false; readonly verified: false; readonly reason: string };

export type WhatsAppDeliveryStatusValue = 'sent' | 'delivered' | 'read' | 'failed';

export interface ParsedWhatsAppStatus {
  readonly id: string;
  readonly recipientId: string;
  readonly status: WhatsAppDeliveryStatusValue;
  readonly timestamp: string | null;
  readonly wabaId?: string;
  readonly phoneNumberId?: string;
  readonly errorCode?: string;
  readonly errorTitle?: string;
}

export interface ParsedWhatsAppMessage {
  readonly id: string;
  readonly from: string;
  readonly type: string;
  readonly timestamp: string | null;
  readonly wabaId?: string;
  readonly phoneNumberId?: string;
  readonly textBody?: string;
}

export interface ParsedWhatsAppWebhookPayload {
  readonly statuses: ParsedWhatsAppStatus[];
  readonly messages: ParsedWhatsAppMessage[];
}

function parseSandboxFlag(raw: string | undefined): boolean {
  if (typeof raw !== 'string') return true;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  return true;
}

function parseProductionEnabledFlag(raw: string | undefined): boolean {
  return typeof raw === 'string' && raw.trim().toLowerCase() === 'true';
}

function parseSandboxAllowlist(raw: string | undefined): readonly string[] {
  if (typeof raw !== 'string' || raw.trim().length === 0) return [];
  const entries = raw.split(',');
  const normalizedSet = new Set<string>();
  for (const item of entries) {
    const clean = normalizeWhatsAppRecipient(item);
    if (clean) normalizedSet.add(clean);
  }
  return Array.from(normalizedSet);
}

/** Reads WhatsApp Cloud API configuration strictly from environment variables. */
export function loadWhatsAppConfig(env: WhatsAppEnv = process.env): WhatsAppConfig {
  const accessToken = typeof env.WHATSAPP_ACCESS_TOKEN === 'string' ? env.WHATSAPP_ACCESS_TOKEN.trim() : '';
  const phoneNumberId =
    typeof env.WHATSAPP_PHONE_NUMBER_ID === 'string' ? env.WHATSAPP_PHONE_NUMBER_ID.trim() : '';
  const wabaId = typeof env.WHATSAPP_WABA_ID === 'string' ? env.WHATSAPP_WABA_ID.trim() : '';
  const rawApiVersion =
    typeof env.WHATSAPP_API_VERSION === 'string' ? env.WHATSAPP_API_VERSION.trim() : '';
  const apiVersion = rawApiVersion.length > 0 ? rawApiVersion : DEFAULT_WHATSAPP_API_VERSION;
  const webhookVerifyToken =
    typeof env.WHATSAPP_WEBHOOK_VERIFY_TOKEN === 'string' ? env.WHATSAPP_WEBHOOK_VERIFY_TOKEN.trim() : '';
  const appSecret = typeof env.WHATSAPP_APP_SECRET === 'string' ? env.WHATSAPP_APP_SECRET.trim() : '';
  const sandbox = parseSandboxFlag(env.WHATSAPP_SANDBOX_MODE);
  const productionEnabled = parseProductionEnabledFlag(env.WHATSAPP_PRODUCTION_ENABLED);
  const sandboxAllowlist = parseSandboxAllowlist(env.WHATSAPP_SANDBOX_ALLOWLIST);

  const hasValidCredentials =
    accessToken.length > 0 &&
    PHONE_NUMBER_ID_REGEX.test(phoneNumberId) &&
    WHATSAPP_API_VERSION_REGEX.test(apiVersion);

  const mode: WhatsAppMode = !hasValidCredentials
    ? 'DISABLED'
    : sandbox
      ? 'SANDBOX'
      : 'PRODUCTION';

  return {
    accessToken,
    phoneNumberId,
    wabaId,
    apiVersion,
    webhookVerifyToken,
    appSecret,
    sandbox,
    productionEnabled,
    sandboxAllowlist,
    mode,
  };
}

/** Honest configuration check — returns true only when required outbound credentials are valid. */
export function isWhatsAppConfigured(env: WhatsAppEnv = process.env): boolean {
  return loadWhatsAppConfig(env).mode !== 'DISABLED';
}

/**
 * P1-02: Strict Indian E.164 recipient normalization (`91XXXXXXXXXX`).
 * Accepts ONLY ASCII digits, Telugu digits (`౦-౯`), Devanagari digits (`०-९`),
 * optional leading `+`, spaces, `-`, `(`, and `)`. Any unsupported character
 * (letters, punctuation like `.`, `/`, `_`, `,`, `;`, emoji, control chars) or
 * misplaced `+` / unbalanced parentheses is rejected immediately instead of
 * being silently stripped.
 */
export function normalizeWhatsAppRecipient(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  // P2-01: Reject control chars and non-space Unicode whitespace (e.g. \t, \r, \n, \u00A0) on original raw input BEFORE trim().
  if (/[\u0000-\u001F\u007F\uFEFF]|(?! )\p{White_Space}/u.test(raw)) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let compact = '';
  let plusCount = 0;
  let parenDepth = 0;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    const code = ch.codePointAt(0) ?? 0;

    if (code >= 0x30 && code <= 0x39) {
      compact += ch;
    } else if (code >= 0x0c66 && code <= 0x0c6f) {
      compact += String(code - 0x0c66);
    } else if (code >= 0x0966 && code <= 0x096f) {
      compact += String(code - 0x0966);
    } else if (ch === '+') {
      plusCount += 1;
      if (i !== 0 || plusCount > 1) return null;
      compact += '+';
    } else if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      parenDepth -= 1;
      if (parenDepth < 0) return null;
    } else if (ch === ' ' || ch === '-') {
      continue;
    } else {
      return null;
    }
  }

  if (parenDepth !== 0) return null;

  for (const pattern of STRICT_E164_PATTERNS) {
    const match = pattern.exec(compact);
    if (match) return `91${match[1]}`;
  }
  return null;
}

/** Redacts access tokens, secrets, Bearer headers, and control chars from error strings. */
export function sanitizeWhatsAppError(
  rawMessage: string,
  secrets: readonly string[] = []
): string {
  let clean = typeof rawMessage === 'string' ? rawMessage : 'Unknown WhatsApp API error';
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
    .replace(/\bBearer\s+[^\s"']+/gi, 'Bearer [REDACTED]')
    .replace(/\baccess_token=[^&\s"']+/gi, 'access_token=[REDACTED]')
    .replace(/\bEAA[A-Za-z0-9_-]{8,}/g, '[REDACTED_TOKEN]')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) return 'WhatsApp API request failed';
  return clean.length > 300 ? `${clean.slice(0, 297)}...` : clean;
}

function extractPrimitiveErrorCode(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const str = String(raw);
    return PROVIDER_ERROR_CODE_REGEX.test(str) ? str : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return PROVIDER_ERROR_CODE_REGEX.test(trimmed) ? trimmed : null;
  }
  return null;
}

function lookupMetaErrorMessage(code: string | null): string | undefined {
  if (!code || !Object.hasOwn(META_ERROR_ALLOWLIST, code)) return undefined;
  return META_ERROR_ALLOWLIST[code];
}

function parseStrictUnixTimestamp(raw: unknown): string | null | undefined {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw > 0 ? String(raw) : undefined;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!UNIX_TIMESTAMP_REGEX.test(trimmed)) return undefined;
    const num = Number(trimmed);
    return Number.isSafeInteger(num) && num > 0 ? trimmed : undefined;
  }
  return undefined;
}

/**
 * Sends a WhatsApp Cloud API template message via Meta Graph API (`v25.0` by default).
 *
 * Mode & outcome contract:
 * - `DISABLED` (unconfigured) => `NOT_CONFIGURED` (`outcome: 'REJECTED'`, `retryable: false`)
 * - `SANDBOX` (default) => enforces `WHATSAPP_SANDBOX_ALLOWLIST`; blocks unlisted numbers with `SANDBOX_RECIPIENT_BLOCKED`
 * - `PRODUCTION` (`WHATSAPP_SANDBOX_MODE=false`) => requires explicit `WHATSAPP_PRODUCTION_ENABLED=true`
 * - Network/timeout/abort/ambiguous 5xx/missing messageId => `errorCode: 'UNKNOWN_OUTCOME'`, `outcome: 'UNKNOWN'`, `retryable: false`
 *   **Reconciliation is required before re-dispatch** to avoid duplicate WhatsApp messages.
 * - `HTTP 400/401/403/404` => `outcome: 'REJECTED'`, `retryable: false`
 * - `HTTP 429` (explicit pre-acceptance throttle) => `outcome: 'REJECTED'`, `retryable: true`
 * - `HTTP 503` and other `5xx` (non-idempotent POST per RFC 9110) => `UNKNOWN_OUTCOME`, `outcome: 'UNKNOWN'`, `retryable: false`
 */
export async function sendTemplateMessage(
  input: SendTemplateMessageInput,
  deps: WhatsAppClientDeps = {}
): Promise<SendTemplateMessageResult> {
  const env = deps.env ?? process.env;
  const config = loadWhatsAppConfig(env);

  if (config.mode === 'DISABLED') {
    return {
      ok: false,
      errorCode: 'NOT_CONFIGURED',
      errorMessage: 'WhatsApp Cloud API credentials are not configured.',
      outcome: 'REJECTED',
      retryable: false,
    };
  }

  // P1-01: Explicit production opt-in guard
  if (config.mode === 'PRODUCTION' && !config.productionEnabled) {
    return {
      ok: false,
      errorCode: 'PRODUCTION_NOT_ENABLED',
      errorMessage: 'Production WhatsApp sending requires WHATSAPP_PRODUCTION_ENABLED=true.',
      outcome: 'REJECTED',
      retryable: false,
    };
  }

  // P2-01: Strict timeout boundary check (100..60_000 ms) prevents TimeoutOverflowWarning
  const timeoutMs = deps.timeoutMs ?? DEFAULT_WHATSAPP_TIMEOUT_MS;
  if (
    typeof timeoutMs !== 'number' ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < MIN_WHATSAPP_TIMEOUT_MS ||
    timeoutMs > MAX_WHATSAPP_TIMEOUT_MS
  ) {
    return {
      ok: false,
      errorCode: 'INVALID_TIMEOUT',
      errorMessage: `timeoutMs must be an integer between ${MIN_WHATSAPP_TIMEOUT_MS} and ${MAX_WHATSAPP_TIMEOUT_MS}.`,
      outcome: 'REJECTED',
      retryable: false,
    };
  }

  const recipient = normalizeWhatsAppRecipient(input.to);
  if (!recipient) {
    return {
      ok: false,
      errorCode: 'INVALID_RECIPIENT',
      errorMessage: 'Recipient must be a valid Indian E.164 mobile number (91XXXXXXXXXX).',
      outcome: 'REJECTED',
      retryable: false,
    };
  }

  // P1-01: Real sandbox isolation — reject any recipient not explicitly on WHATSAPP_SANDBOX_ALLOWLIST
  if (config.mode === 'SANDBOX' && !config.sandboxAllowlist.includes(recipient)) {
    return {
      ok: false,
      errorCode: 'SANDBOX_RECIPIENT_BLOCKED',
      errorMessage: 'Recipient is not on WHATSAPP_SANDBOX_ALLOWLIST.',
      outcome: 'REJECTED',
      retryable: false,
    };
  }

  const templateName = typeof input.templateName === 'string' ? input.templateName.trim() : '';
  if (!TEMPLATE_NAME_REGEX.test(templateName)) {
    return {
      ok: false,
      errorCode: 'INVALID_TEMPLATE_NAME',
      errorMessage: 'Template name must contain only lowercase letters, digits, and underscores.',
      outcome: 'REJECTED',
      retryable: false,
    };
  }

  const languageCode =
    typeof input.languageCode === 'string' && input.languageCode.trim().length > 0
      ? input.languageCode.trim()
      : DEFAULT_WHATSAPP_LANGUAGE_CODE;

  const url = `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`;
  const templatePayload: Record<string, unknown> = {
    name: templateName,
    language: { code: languageCode },
  };
  if (Array.isArray(input.components) && input.components.length > 0) {
    templatePayload.components = input.components;
  }

  // P2-02: Serialize payload inside try/catch so circular/BigInt payloads fail cleanly
  let body: string;
  try {
    body = JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: recipient,
      type: 'template',
      template: templatePayload,
    });
  } catch {
    return {
      ok: false,
      errorCode: 'INVALID_PAYLOAD',
      errorMessage: 'Template payload could not be serialized to JSON.',
      outcome: 'REJECTED',
      retryable: false,
    };
  }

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
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        'Content-Type': 'application/json',
      },
      body,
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
    console.warn(`[whatsapp-client] late dispatch rejection after deadline name=${safeName}`);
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
      const providerCode = extractPrimitiveErrorCode(errObj?.code);
      const allowlistedMessage = lookupMetaErrorMessage(providerCode);

      // R-P1-01: Only HTTP 429 is retryable pre-acceptance; generic HTTP 503 is ambiguous on non-idempotent POST (RFC 9110).
      if (response.status === 429) {
        return {
          ok: false,
          errorCode: providerCode ?? 'HTTP_429',
          errorMessage:
            allowlistedMessage ??
            'WhatsApp API rate limit exceeded; safe to retry after backoff.',
          outcome: 'REJECTED',
          retryable: true,
        };
      }

      if (response.status >= 400 && response.status < 500) {
        return {
          ok: false,
          errorCode: providerCode ?? `HTTP_${response.status}`,
          errorMessage: allowlistedMessage ?? 'WhatsApp API rejected the request.',
          outcome: 'REJECTED',
          retryable: false,
        };
      }

      // Ambiguous 5xx after dispatch: outcome unknown — reconciliation required before re-dispatch
      return {
        ok: false,
        errorCode: 'UNKNOWN_OUTCOME',
        errorMessage:
          allowlistedMessage ??
          'Ambiguous WhatsApp API error after dispatch; reconcile delivery status before re-dispatch.',
        outcome: 'UNKNOWN',
        retryable: false,
      };
    }

    const messages =
      parsedBody && typeof parsedBody === 'object' && 'messages' in parsedBody
        ? (parsedBody as { messages?: unknown }).messages
        : undefined;
    const firstMsg = Array.isArray(messages) ? messages[0] : undefined;
    const messageId =
      firstMsg && typeof firstMsg === 'object' && 'id' in firstMsg && typeof firstMsg.id === 'string'
        ? firstMsg.id.trim()
        : '';

    if (!messageId) {
      return {
        ok: false,
        errorCode: 'UNKNOWN_OUTCOME',
        errorMessage:
          'Meta Graph API response omitted message ID; reconcile delivery status before re-dispatch.',
        outcome: 'UNKNOWN',
        retryable: false,
      };
    }

    return {
      ok: true,
      messageId,
      recipient,
      sandbox: config.sandbox,
    };
  } catch (err) {
    const isAbort =
      (err instanceof Error && err.name === 'AbortError') ||
      (typeof err === 'object' && err !== null && 'name' in err && err.name === 'AbortError');

    // P1-03: Never auto-retry ambiguous post-dispatch network/timeout/abort failures
    return {
      ok: false,
      errorCode: 'UNKNOWN_OUTCOME',
      errorMessage: isAbort
        ? `WhatsApp API request timed out after ${timeoutMs}ms; reconcile delivery status before re-dispatch.`
        : 'Network error after WhatsApp request dispatch; reconcile delivery status before re-dispatch.',
      outcome: 'UNKNOWN',
      retryable: false,
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

/**
 * Verifies Meta webhook subscription challenge (`hub.mode`, `hub.verify_token`, `hub.challenge`).
 * Fails closed unless `mode === 'subscribe'` and constant-time token comparison passes.
 */
export function verifyMetaWebhookChallenge(
  input: MetaWebhookChallengeInput,
  expectedToken: string | undefined
): MetaWebhookChallengeResult {
  const cleanExpected = typeof expectedToken === 'string' ? expectedToken.trim() : '';
  if (!cleanExpected) {
    return { ok: false, reason: 'VERIFY_TOKEN_NOT_CONFIGURED' };
  }
  if (input.mode !== 'subscribe') {
    return { ok: false, reason: 'INVALID_HUB_MODE' };
  }
  if (typeof input.verifyToken !== 'string' || input.verifyToken.length === 0) {
    return { ok: false, reason: 'MISSING_VERIFY_TOKEN' };
  }
  if (!constantTimeStringEqual(input.verifyToken, cleanExpected)) {
    return { ok: false, reason: 'VERIFY_TOKEN_MISMATCH' };
  }
  if (typeof input.challenge !== 'string' || input.challenge.length === 0) {
    return { ok: false, reason: 'MISSING_CHALLENGE' };
  }
  return { ok: true, challenge: input.challenge };
}

/**
 * Constant-time HMAC-SHA256 webhook signature verifier over raw request bytes (`X-Hub-Signature-256`).
 * Expects `sha256=<64 hex chars>`. Fails closed on missing/malformed secret, header, or empty body.
 */
export function verifyMetaWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  appSecret: string | undefined
): MetaWebhookSignatureResult {
  const cleanSecret = typeof appSecret === 'string' ? appSecret.trim() : '';
  if (!cleanSecret) {
    return { ok: false, verified: false, reason: 'APP_SECRET_NOT_CONFIGURED' };
  }
  const rawBuf = Buffer.isBuffer(rawBody)
    ? rawBody
    : typeof rawBody === 'string'
      ? Buffer.from(rawBody, 'utf8')
      : Buffer.alloc(0);
  if (rawBuf.length === 0) {
    return { ok: false, verified: false, reason: 'EMPTY_WEBHOOK_BODY' };
  }
  const cleanHeader = typeof signatureHeader === 'string' ? signatureHeader.trim() : '';
  const match = SHA256_HEADER_REGEX.exec(cleanHeader);
  if (!match) {
    return { ok: false, verified: false, reason: 'MISSING_OR_MALFORMED_SIGNATURE_HEADER' };
  }

  const expectedBuf = crypto.createHmac('sha256', cleanSecret).update(rawBuf).digest();
  const providedBuf = Buffer.from(match[1], 'hex');
  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return { ok: false, verified: false, reason: 'HMAC_SIGNATURE_MISMATCH' };
  }
  return { ok: true, verified: true };
}

/**
 * P2-03: Strict typed extractor for Meta WhatsApp webhook payloads (`statuses` & `messages`).
 * - Validates top-level `object === 'whatsapp_business_account'` and `entry` array
 * - Preserves originating `wabaId` (`entry.id`) and `phoneNumberId` (`value.metadata.phone_number_id`)
 * - Validates unix timestamp values (positive finite integers)
 * - Ensures error-code fields are primitive `number | string`
 * Never throws on malformed payloads.
 */
export function parseWhatsAppWebhookPayload(body: unknown): ParsedWhatsAppWebhookPayload {
  const statuses: ParsedWhatsAppStatus[] = [];
  const messages: ParsedWhatsAppMessage[] = [];

  if (!body || typeof body !== 'object') {
    return { statuses, messages };
  }
  const root = body as Record<string, unknown>;
  if (root.object !== 'whatsapp_business_account' || !Array.isArray(root.entry)) {
    return { statuses, messages };
  }

  for (const entry of root.entry) {
    if (!entry || typeof entry !== 'object') continue;
    const entryObj = entry as Record<string, unknown>;
    const wabaId =
      typeof entryObj.id === 'string' && entryObj.id.trim().length > 0
        ? entryObj.id.trim()
        : undefined;
    // R-P2-02: Skip unroutable entries missing wabaId.
    if (!wabaId) continue;
    const changes = entryObj.changes;
    if (!Array.isArray(changes)) continue;

    for (const change of changes) {
      if (!change || typeof change !== 'object') continue;
      const changeObj = change as Record<string, unknown>;
      if (changeObj.field !== 'messages') continue;
      const value = changeObj.value;
      if (!value || typeof value !== 'object') continue;
      const valueObj = value as Record<string, unknown>;

      const metadata =
        valueObj.metadata && typeof valueObj.metadata === 'object'
          ? (valueObj.metadata as Record<string, unknown>)
          : undefined;
      const phoneNumberId =
        typeof metadata?.phone_number_id === 'string' && metadata.phone_number_id.trim().length > 0
          ? metadata.phone_number_id.trim()
          : undefined;
      // R-P2-02: Skip unroutable changes missing phoneNumberId.
      if (!phoneNumberId) continue;

      const rawStatuses = valueObj.statuses;
      if (Array.isArray(rawStatuses)) {
        for (const item of rawStatuses) {
          if (!item || typeof item !== 'object') continue;
          const s = item as Record<string, unknown>;
          const id = typeof s.id === 'string' ? s.id.trim() : '';
          const recipientId = typeof s.recipient_id === 'string' ? s.recipient_id.trim() : '';
          const status = typeof s.status === 'string' ? s.status.trim().toLowerCase() : '';
          const timestamp = parseStrictUnixTimestamp(s.timestamp);
          if (
            !id ||
            !recipientId ||
            timestamp === undefined ||
            !VALID_DELIVERY_STATUSES.has(status as WhatsAppDeliveryStatusValue)
          ) {
            continue;
          }

          const firstErr =
            Array.isArray(s.errors) && s.errors[0] && typeof s.errors[0] === 'object'
              ? (s.errors[0] as Record<string, unknown>)
              : undefined;
          const errorCode = firstErr ? extractPrimitiveErrorCode(firstErr.code) : null;
          // R-P2-03: Never echo arbitrary provider errorTitle text for unknown error codes.
          const errorTitle =
            errorCode !== null
              ? lookupMetaErrorMessage(errorCode) ?? 'WhatsApp delivery error reported by provider.'
              : undefined;

          statuses.push({
            id,
            recipientId,
            status: status as WhatsAppDeliveryStatusValue,
            timestamp,
            ...(wabaId !== undefined ? { wabaId } : {}),
            ...(phoneNumberId !== undefined ? { phoneNumberId } : {}),
            ...(errorCode !== null ? { errorCode } : {}),
            ...(errorTitle !== undefined ? { errorTitle } : {}),
          });
        }
      }

      const rawMessages = valueObj.messages;
      if (Array.isArray(rawMessages)) {
        for (const item of rawMessages) {
          if (!item || typeof item !== 'object') continue;
          const m = item as Record<string, unknown>;
          const id = typeof m.id === 'string' ? m.id.trim() : '';
          const from = typeof m.from === 'string' ? m.from.trim() : '';
          const type = typeof m.type === 'string' ? m.type.trim() : '';
          const timestamp = parseStrictUnixTimestamp(m.timestamp);
          if (!id || !from || !type || timestamp === undefined) continue;
          const textBody =
            m.text && typeof m.text === 'object' && typeof (m.text as { body?: unknown }).body === 'string'
              ? (m.text as { body: string }).body
              : undefined;

          messages.push({
            id,
            from,
            type,
            timestamp,
            ...(wabaId !== undefined ? { wabaId } : {}),
            ...(phoneNumberId !== undefined ? { phoneNumberId } : {}),
            ...(textBody !== undefined ? { textBody } : {}),
          });
        }
      }
    }
  }

  return { statuses, messages };
}
