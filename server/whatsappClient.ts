/**
 * AtithiOps V14.42 — Standalone WhatsApp Cloud API (Meta Graph v25.0) Adapter
 *
 * Server-only module. Never import from frontend `src/` bundles.
 * - Reads configuration exclusively from env vars (zero hardcoded secrets)
 * - Honest `isWhatsAppConfigured()` / `NOT_CONFIGURED` reporting (never fakes delivery)
 * - Native `fetch` with strict 10s `AbortController` timeout
 * - Strict error & token sanitization so credentials never leak into logs or responses
 * - Constant-time `crypto.timingSafeEqual` webhook challenge & raw-body HMAC-SHA256 verification
 * - Fail-closed on missing/malformed secrets, signatures, or headers
 */

import crypto from 'node:crypto';

export const DEFAULT_WHATSAPP_API_VERSION = 'v25.0';
export const DEFAULT_WHATSAPP_TIMEOUT_MS = 10_000;
export const DEFAULT_WHATSAPP_LANGUAGE_CODE = 'en_US';

const WHATSAPP_API_VERSION_REGEX = /^v\d+\.\d+$/;
const PHONE_NUMBER_ID_REGEX = /^\d{6,32}$/;
const TEMPLATE_NAME_REGEX = /^[a-z0-9_]{1,512}$/;
const SHA256_HEADER_REGEX = /^sha256=([0-9a-f]{64})$/i;
const VALID_DELIVERY_STATUSES = new Set(['sent', 'delivered', 'read', 'failed'] as const);

export type WhatsAppEnv = Readonly<Record<string, string | undefined>>;

export interface WhatsAppConfig {
  readonly accessToken: string;
  readonly phoneNumberId: string;
  readonly wabaId: string;
  readonly apiVersion: string;
  readonly webhookVerifyToken: string;
  readonly appSecret: string;
  readonly sandbox: boolean;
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
  readonly errorCode?: string;
  readonly errorTitle?: string;
}

export interface ParsedWhatsAppMessage {
  readonly id: string;
  readonly from: string;
  readonly type: string;
  readonly timestamp: string | null;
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

  return {
    accessToken,
    phoneNumberId,
    wabaId,
    apiVersion,
    webhookVerifyToken,
    appSecret,
    sandbox,
  };
}

/** Honest configuration check — returns true only when required outbound credentials are valid. */
export function isWhatsAppConfigured(env: WhatsAppEnv = process.env): boolean {
  const cfg = loadWhatsAppConfig(env);
  return (
    cfg.accessToken.length > 0 &&
    PHONE_NUMBER_ID_REGEX.test(cfg.phoneNumberId) &&
    WHATSAPP_API_VERSION_REGEX.test(cfg.apiVersion)
  );
}

/** Converts ASCII, Telugu (U+0C66..U+0C6F), and Devanagari (U+0966..U+096F) digits to ASCII. */
function toAsciiDigits(input: string): string {
  let out = '';
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x30 && code <= 0x39) {
      out += ch;
    } else if (code >= 0x0c66 && code <= 0x0c6f) {
      out += String(code - 0x0c66);
    } else if (code >= 0x0966 && code <= 0x096f) {
      out += String(code - 0x0966);
    }
  }
  return out;
}

/**
 * Normalizes Indian mobile numbers into Meta Cloud API E.164 digit format (`91XXXXXXXXXX`).
 * Handles `+91`, `0091`, `91`, leading `0`, spaces, dashes, parentheses, and Telugu/Devanagari digits.
 */
export function normalizeWhatsAppRecipient(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed) || /[a-zA-Z]/.test(trimmed)) {
    return null;
  }

  const digits = toAsciiDigits(trimmed);
  let tenDigit: string | null = null;

  if (digits.length === 10) {
    tenDigit = digits;
  } else if (digits.length === 11 && digits.startsWith('0')) {
    tenDigit = digits.slice(1);
  } else if (digits.length === 12 && digits.startsWith('91')) {
    tenDigit = digits.slice(2);
  } else if (digits.length === 14 && digits.startsWith('0091')) {
    tenDigit = digits.slice(4);
  }

  if (!tenDigit || !/^[6-9]\d{9}$/.test(tenDigit)) {
    return null;
  }
  return `91${tenDigit}`;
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

/**
 * Sends a WhatsApp Cloud API template message via Meta Graph API (`v25.0` by default).
 * Fails honestly with `NOT_CONFIGURED` when env credentials are missing.
 */
export async function sendTemplateMessage(
  input: SendTemplateMessageInput,
  deps: WhatsAppClientDeps = {}
): Promise<SendTemplateMessageResult> {
  const env = deps.env ?? process.env;
  const config = loadWhatsAppConfig(env);
  const secrets = [config.accessToken, config.appSecret, config.webhookVerifyToken];

  if (!isWhatsAppConfigured(env)) {
    return {
      ok: false,
      errorCode: 'NOT_CONFIGURED',
      errorMessage: 'WhatsApp Cloud API credentials are not configured.',
      retryable: false,
    };
  }

  const recipient = normalizeWhatsAppRecipient(input.to);
  if (!recipient) {
    return {
      ok: false,
      errorCode: 'INVALID_RECIPIENT',
      errorMessage: 'Recipient must be a valid Indian E.164 mobile number (91XXXXXXXXXX).',
      retryable: false,
    };
  }

  const templateName = typeof input.templateName === 'string' ? input.templateName.trim() : '';
  if (!TEMPLATE_NAME_REGEX.test(templateName)) {
    return {
      ok: false,
      errorCode: 'INVALID_TEMPLATE_NAME',
      errorMessage: 'Template name must contain only lowercase letters, digits, and underscores.',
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

  const body = JSON.stringify({
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: recipient,
    type: 'template',
    template: templatePayload,
  });

  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const timeoutMs =
    typeof deps.timeoutMs === 'number' && Number.isSafeInteger(deps.timeoutMs) && deps.timeoutMs > 0
      ? deps.timeoutMs
      : DEFAULT_WHATSAPP_TIMEOUT_MS;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        'Content-Type': 'application/json',
      },
      body,
      signal: controller.signal,
    });

    let parsedBody: unknown = null;
    const rawText = await response.text();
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
      const rawCode = errObj?.code !== undefined ? String(errObj.code) : `HTTP_${response.status}`;
      const rawMsg =
        typeof errObj?.message === 'string' && errObj.message.trim().length > 0
          ? errObj.message
          : rawText || `Meta Graph API returned HTTP ${response.status}`;

      return {
        ok: false,
        errorCode: sanitizeWhatsAppError(rawCode, secrets).slice(0, 64),
        errorMessage: sanitizeWhatsAppError(rawMsg, secrets),
        retryable: response.status === 429 || response.status >= 500,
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
        errorCode: 'MISSING_MESSAGE_ID',
        errorMessage: 'Meta Graph API response did not include a message ID.',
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
    const rawMsg = err instanceof Error ? err.message : String(err);

    return {
      ok: false,
      errorCode: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
      errorMessage: isAbort
        ? `WhatsApp API request timed out after ${timeoutMs}ms.`
        : sanitizeWhatsAppError(rawMsg, secrets),
      retryable: true,
    };
  } finally {
    clearTimeout(timer);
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
 * Safe typed extractor for Meta WhatsApp webhook payloads (`statuses` & `messages`).
 * Never throws on malformed, partial, or unexpected payloads.
 */
export function parseWhatsAppWebhookPayload(body: unknown): ParsedWhatsAppWebhookPayload {
  const statuses: ParsedWhatsAppStatus[] = [];
  const messages: ParsedWhatsAppMessage[] = [];

  if (!body || typeof body !== 'object') {
    return { statuses, messages };
  }
  const entries = (body as { entry?: unknown }).entry;
  if (!Array.isArray(entries)) {
    return { statuses, messages };
  }

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const changes = (entry as { changes?: unknown }).changes;
    if (!Array.isArray(changes)) continue;

    for (const change of changes) {
      if (!change || typeof change !== 'object') continue;
      const field = (change as { field?: unknown }).field;
      if (field !== undefined && field !== 'messages') continue;
      const value = (change as { value?: unknown }).value;
      if (!value || typeof value !== 'object') continue;

      const rawStatuses = (value as { statuses?: unknown }).statuses;
      if (Array.isArray(rawStatuses)) {
        for (const item of rawStatuses) {
          if (!item || typeof item !== 'object') continue;
          const s = item as Record<string, unknown>;
          const id = typeof s.id === 'string' ? s.id.trim() : '';
          const recipientId = typeof s.recipient_id === 'string' ? s.recipient_id.trim() : '';
          const status = typeof s.status === 'string' ? s.status.trim().toLowerCase() : '';
          if (!id || !recipientId || !VALID_DELIVERY_STATUSES.has(status as WhatsAppDeliveryStatusValue)) {
            continue;
          }
          const timestamp =
            typeof s.timestamp === 'string' || typeof s.timestamp === 'number'
              ? String(s.timestamp)
              : null;

          const firstErr = Array.isArray(s.errors) && s.errors[0] && typeof s.errors[0] === 'object'
            ? (s.errors[0] as Record<string, unknown>)
            : undefined;
          const parsed: ParsedWhatsAppStatus = {
            id,
            recipientId,
            status: status as WhatsAppDeliveryStatusValue,
            timestamp,
            ...(firstErr?.code !== undefined ? { errorCode: String(firstErr.code) } : {}),
            ...(typeof firstErr?.title === 'string' ? { errorTitle: firstErr.title } : {}),
          };
          statuses.push(parsed);
        }
      }

      const rawMessages = (value as { messages?: unknown }).messages;
      if (Array.isArray(rawMessages)) {
        for (const item of rawMessages) {
          if (!item || typeof item !== 'object') continue;
          const m = item as Record<string, unknown>;
          const id = typeof m.id === 'string' ? m.id.trim() : '';
          const from = typeof m.from === 'string' ? m.from.trim() : '';
          const type = typeof m.type === 'string' ? m.type.trim() : '';
          if (!id || !from || !type) continue;
          const timestamp =
            typeof m.timestamp === 'string' || typeof m.timestamp === 'number'
              ? String(m.timestamp)
              : null;
          const textBody =
            m.text && typeof m.text === 'object' && typeof (m.text as { body?: unknown }).body === 'string'
              ? (m.text as { body: string }).body
              : undefined;

          messages.push({
            id,
            from,
            type,
            timestamp,
            ...(textBody !== undefined ? { textBody } : {}),
          });
        }
      }
    }
  }

  return { statuses, messages };
}
