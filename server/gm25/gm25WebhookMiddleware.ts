/**
 * AtithiOps V4 — GM25 Fail-Closed Webhook Middleware
 * (Node HTTP + Pure Handler Contract · Zero Hardcoded Secrets · Timing-Safe HMAC · Replay + 409 Conflict Guard)
 *
 * Security Invariants:
 *   1. Reads webhook signing secret ONLY from injected env or `process.env` — NEVER uses a hardcoded fallback.
 *      Returns deterministic HTTP 503 `{ error: 'WEBHOOK_SECRET_UNCONFIGURED' }` when missing or empty.
 *   2. Verifies HMAC-SHA256 using `crypto.timingSafeEqual` with explicit format + byte-length guards
 *      before comparison (mismatched lengths fail closed with 401 without throwing `RangeError`).
 *   3. Validates strict replay-window timestamp bounds (`serverNowMs +/- maxSkewMs`).
 *   4. Enforces `utr_reference` + `idempotency_key` deduplication, failing closed with `409 CONFLICT`
 *      if the same key or UTR arrives with a mutated payload.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  DEFAULT_WEBHOOK_MAX_SKEW_MS,
  WebhookIntakeProcessor,
  verifyWebhookHmacSha256,
  type WebhookConfirmationState,
  type WebhookIntakeOutcome,
} from '../../src/domain/gm25/gm25WebhookIntakeContract';

export const WEBHOOK_SECRET_UNCONFIGURED_CODE = 'WEBHOOK_SECRET_UNCONFIGURED' as const;

export interface Gm25WebhookMiddlewareEnv {
  GM25_WEBHOOK_SECRET?: string;
  [key: string]: string | undefined;
}

export interface Gm25WebhookMiddlewareOptions {
  env?: Gm25WebhookMiddlewareEnv;
  secretEnvKey?: string;
  maxSkewMs?: number;
  nowMs?: () => number;
  processor?: WebhookIntakeProcessor;
  signatureHeaderName?: string;
  currentStateResolver?: (settlementId: string) => WebhookConfirmationState | undefined;
}

export type Gm25WebhookMiddlewareResult =
  | {
      ok: true;
      status: 200 | 202;
      body: {
        ok: true;
        disposition: 'ACCEPTED_NEW' | 'IDEMPOTENT_REPLAY';
        state: WebhookConfirmationState;
        settlementId: string;
        utr_reference: string;
        idempotency_key: string;
      };
      outcome: Extract<WebhookIntakeOutcome, { ok: true }>;
    }
  | {
      ok: false;
      status: 400 | 401 | 409 | 422 | 503;
      body: {
        error: string;
        code?: string;
        message: string;
      };
    };

export function resolveWebhookSecretFromEnv(
  env?: Gm25WebhookMiddlewareEnv,
  secretEnvKey = 'GM25_WEBHOOK_SECRET'
): string | null {
  const source = env ?? process.env;
  const raw = source?.[secretEnvKey];
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readHeaderValue(
  headers: Record<string, string | string[] | undefined>,
  headerName: string
): string | undefined {
  const target = headerName.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      if (Array.isArray(v)) return v[0];
      return v;
    }
  }
  return undefined;
}

/**
 * Pure request-level executor for GM25 webhook intake verification.
 */
export function evaluateGm25WebhookRequest(
  params: {
    rawBody: string | Buffer;
    headers: Record<string, string | string[] | undefined>;
  },
  options: Gm25WebhookMiddlewareOptions = {}
): Gm25WebhookMiddlewareResult {
  const secretKey = options.secretEnvKey ?? 'GM25_WEBHOOK_SECRET';
  const secret = resolveWebhookSecretFromEnv(options.env, secretKey);
  if (!secret) {
    return {
      ok: false,
      status: 503,
      body: {
        error: WEBHOOK_SECRET_UNCONFIGURED_CODE,
        message: `Webhook processing disabled: ${secretKey} is not configured.`,
      },
    };
  }

  const sigHeaderName = options.signatureHeaderName ?? 'x-gm25-signature';
  const signatureHeader = readHeaderValue(params.headers, sigHeaderName);

  // Explicit pre-check guarantees secret length or malformed signatures fail closed cleanly
  const hmacPrecheck = verifyWebhookHmacSha256({
    rawBody: params.rawBody,
    signatureHeader,
    secret,
  });
  if (!hmacPrecheck.ok) {
    if (hmacPrecheck.code === 'SECRET_MISSING') {
      return {
        ok: false,
        status: 503,
        body: {
          error: WEBHOOK_SECRET_UNCONFIGURED_CODE,
          message: 'Webhook processing disabled: signing secret does not meet minimum entropy length.',
        },
      };
    }
    return {
      ok: false,
      status: 401,
      body: {
        error: hmacPrecheck.code,
        message: hmacPrecheck.message,
      },
    };
  }

  // Decode only after authenticating the exact bytes; reject malformed UTF-8 rather than
  // replacing invalid bytes before signature verification or JSON parsing.
  let rawText: string;
  try {
    rawText = Buffer.isBuffer(params.rawBody)
      ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(params.rawBody)
      : params.rawBody;
  } catch {
    return { ok: false, status: 400, body: { error: 'INVALID_JSON', message: 'Invalid webhook JSON.' } };
  }
  if (rawText.trim().length === 0) {
    return { ok: false, status: 400, body: { error: 'EMPTY_WEBHOOK_BODY', message: 'Webhook request body must not be empty.' } };
  }

  const processor = options.processor ?? new WebhookIntakeProcessor();
  const serverNowMs = options.nowMs ? options.nowMs() : Date.now();
  const maxSkewMs = options.maxSkewMs ?? DEFAULT_WEBHOOK_MAX_SKEW_MS;

  let currentState: WebhookConfirmationState | undefined;
  if (options.currentStateResolver) {
    try {
      const parsed = JSON.parse(rawText) as { settlementId?: unknown };
      if (typeof parsed?.settlementId === 'string') {
        currentState = options.currentStateResolver(parsed.settlementId);
      }
    } catch (err) {
      // Handled deterministically by processor; log only a sanitized error code
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      console.error('[gm25Webhook] settlement-state parse failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(code) ? code : 'UNKNOWN'));
    }
  }

  const outcome = processor.processSignedWebhook({
    rawBody: params.rawBody,
    signatureHeader,
    secret,
    serverNowMs,
    maxSkewMs,
    currentState,
  });

  if (!outcome.ok) {
    const errorCode = outcome.kind === 'CONFLICT' && !['DUPLICATE_UTR', 'PAYLOAD_FINGERPRINT_MISMATCH'].includes(outcome.code)
      ? 'CONFLICT' : outcome.code;
    return {
      ok: false,
      status: outcome.status,
      body: {
        error: errorCode,
        code: outcome.code,
        message: outcome.message,
      },
    };
  }

  return {
    ok: true,
    status: outcome.status,
    body: {
      ok: true,
      disposition: outcome.disposition,
      state: outcome.state,
      settlementId: outcome.envelope.settlementId,
      utr_reference: outcome.envelope.utr_reference,
      idempotency_key: outcome.envelope.idempotency_key,
    },
    outcome,
  };
}

/**
 * Node HTTP middleware adapter verifying signed GM25 webhooks fail-closed.
 */
export function createGm25WebhookMiddleware(options: Gm25WebhookMiddlewareOptions = {}) {
  const sharedProcessor = options.processor ?? new WebhookIntakeProcessor();
  const resolvedOptions: Gm25WebhookMiddlewareOptions = {
    ...options,
    processor: sharedProcessor,
  };

  return async function gm25WebhookMiddleware(
    req: IncomingMessage & { rawBody?: string | Buffer },
    res: ServerResponse,
    onVerified?: (verified: Extract<Gm25WebhookMiddlewareResult, { ok: true }>) => Promise<void> | void
  ): Promise<Gm25WebhookMiddlewareResult> {
    let rawBody: string | Buffer;
    if (req.rawBody !== undefined) {
      rawBody = req.rawBody;
    } else {
      const chunks: Buffer[] = [];
      let total = 0;
      const maxBytes = 256 * 1024;
      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.length;
        if (total > maxBytes) {
          const tooLarge: Gm25WebhookMiddlewareResult = {
            ok: false,
            status: 400,
            body: {
              error: 'PAYLOAD_TOO_LARGE',
              message: 'Webhook body exceeds 256 KB limit.',
            },
          };
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(tooLarge.body));
          return tooLarge;
        }
        chunks.push(buf);
      }
      rawBody = Buffer.concat(chunks);
    }

    const result = evaluateGm25WebhookRequest(
      { rawBody, headers: req.headers },
      resolvedOptions
    );

    if (!result.ok) {
      res.writeHead(result.status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(result.body));
      return result;
    }

    if (onVerified) {
      await onVerified(result);
    }
    if (!res.headersSent) {
      res.writeHead(result.status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(result.body));
    }
    return result;
  };
}
