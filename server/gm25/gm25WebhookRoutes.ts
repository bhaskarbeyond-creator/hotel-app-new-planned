/**
 * AtithiOps V4 — GM25 RazorpayX Settlement Webhook Route Handler
 *   - POST /api/v1/webhooks/razorpayx-settlement
 *
 * Security & Accounting Invariants:
 *   1. Reads webhook secret strictly from env (`RAZORPAYX_WEBHOOK_SECRET` or `GM25_WEBHOOK_SECRET`);
 *      returns fail-closed HTTP 503 `WEBHOOK_SECRET_UNCONFIGURED` when unset (zero fallback secrets).
 *   2. Verifies HMAC-SHA256 signature using `crypto.timingSafeEqual` (HTTP 401 on bad/missing/mismatched sig).
 *   3. Enforces replay-window bounds (400) and `utr_reference` / `idempotency_key` deduplication (409 CONFLICT on payload mutation).
 *   4. Enforces strict `workerFeePaise === 0n` (₹0 worker fee forever) & zero-wallet invariants (422 fail-closed).
 *   5. Honest state defaults to `'PENDING PROVIDER CONFIRMATION'` until a signed provider settlement/failure arrives.
 *   6. Zero fake DB writes: invokes injected repository ONLY on newly accepted verified transitions,
 *      and returns explicit 503 `DB_UNCONFIGURED` when `requireRepository` is enabled without a DB backing.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  HONEST_INITIAL_WEBHOOK_STATE,
  WORKER_FEE_PAISE_INVARIANT,
  WebhookIntakeProcessor,
  type NormalizedWebhookPayoutEnvelope,
  type WebhookConfirmationState,
} from '../../src/domain/gm25/gm25WebhookIntakeContract';
import {
  WEBHOOK_SECRET_UNCONFIGURED_CODE,
  evaluateGm25WebhookRequest,
  resolveWebhookSecretFromEnv,
  type Gm25WebhookMiddlewareEnv,
} from './gm25WebhookMiddleware';
import { createGm25PiiScrubberMiddleware } from './gm25PiiScrubberMiddleware';
import { isGm25PgRepositoryError } from './gm25PgRepositories';

export const GM25_RAZORPAYX_WEBHOOK_ROUTE = '/api/v1/webhooks/razorpayx-settlement' as const;
export const MAX_WEBHOOK_BODY_BYTES = 256 * 1024;

export interface WebhookSettlementPersistenceInput {
  envelope: NormalizedWebhookPayoutEnvelope;
  nextState: WebhookConfirmationState;
  receivedAtMs: number;
}

export interface Gm25WebhookSettlementRepository {
  recordSettlementWebhook(
    entry: WebhookSettlementPersistenceInput
  ): Promise<{
    ledgerEventId: string;
    disposition: 'ACCEPTED_NEW' | 'IDEMPOTENT_REPLAY';
    state: WebhookConfirmationState;
  }>;
}

export interface Gm25WebhookRoutesOptions {
  env?: Gm25WebhookMiddlewareEnv & { RAZORPAYX_WEBHOOK_SECRET?: string };
  signatureHeaderName?: string;
  maxSkewMs?: number;
  nowMs?: () => number;
  processor?: WebhookIntakeProcessor;
  repository?: Gm25WebhookSettlementRepository | null;
  requireRepository?: boolean;
  currentStateResolver?: (settlementId: string) => WebhookConfirmationState | undefined;
  onAuditLog?: (scrubbedSnapshot: Record<string, unknown>) => void;
}

function normalizePathname(url: string | undefined): string {
  if (!url) return '/';
  const qIdx = url.indexOf('?');
  return qIdx >= 0 ? url.slice(0, qIdx) : url;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

async function readRawWebhookBody(
  req: IncomingMessage & { rawBody?: string | Buffer }
): Promise<{ ok: true; rawBody: string | Buffer } | { ok: false; status: 400 | 413; code: string; message: string }> {
  if (req.rawBody !== undefined) {
    const byteLen = Buffer.isBuffer(req.rawBody)
      ? req.rawBody.length
      : Buffer.byteLength(req.rawBody, 'utf8');
    if (byteLen > MAX_WEBHOOK_BODY_BYTES) {
      return {
        ok: false,
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Webhook body exceeds 256 KB limit.',
      };
    }
    return { ok: true, rawBody: req.rawBody };
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_WEBHOOK_BODY_BYTES) {
      return {
        ok: false,
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Webhook body exceeds 256 KB limit.',
      };
    }
    chunks.push(buf);
  }
  return { ok: true, rawBody: Buffer.concat(chunks) };
}

function resolveRazorpayxSecretKey(env?: Gm25WebhookRoutesOptions['env']): {
  secretEnvKey: string;
  resolvedEnv: Gm25WebhookMiddlewareEnv;
} {
  const src = env ?? process.env;
  if (resolveWebhookSecretFromEnv(src, 'RAZORPAYX_WEBHOOK_SECRET')) {
    return { secretEnvKey: 'RAZORPAYX_WEBHOOK_SECRET', resolvedEnv: src };
  }
  return { secretEnvKey: 'GM25_WEBHOOK_SECRET', resolvedEnv: src };
}

export function createGm25WebhookRoutes(options: Gm25WebhookRoutesOptions = {}) {
  const nowMsFn = options.nowMs ?? (() => Date.now());
  // One runtime/repository tenant per route instance. This is an in-flight
  // reservation, NOT a committed replay map. Always released, including on failure.
  const processor = options.processor ?? new WebhookIntakeProcessor();
  const inFlight = new Map<string, Promise<void>>();
  const scrubber = createGm25PiiScrubberMiddleware({
    onAuditLog: options.onAuditLog,
  });

  async function handleRazorpayxSettlementWebhook(
    req: IncomingMessage & { rawBody?: string | Buffer },
    res: ServerResponse
  ): Promise<void> {
    if ((req.method ?? 'GET').toUpperCase() !== 'POST') {
      sendJson(res, 405, {
        error: 'METHOD_NOT_ALLOWED',
        message: 'Use POST for webhook intake.',
      });
      return;
    }

    const { secretEnvKey, resolvedEnv } = resolveRazorpayxSecretKey(options.env);
    if (!resolveWebhookSecretFromEnv(resolvedEnv, secretEnvKey)) {
      scrubber.sanitizeLogRecord({
        event: 'GM25_WEBHOOK_SECRET_MISSING',
        route: GM25_RAZORPAYX_WEBHOOK_ROUTE,
      });
      sendJson(res, 503, {
        error: WEBHOOK_SECRET_UNCONFIGURED_CODE,
        message: 'Webhook signing secret is not configured in environment.',
      });
      return;
    }

    const bodyRead = await readRawWebhookBody(req);
    if (!bodyRead.ok) {
      sendJson(res, bodyRead.status, {
        error: bodyRead.code,
        message: bodyRead.message,
      });
      return;
    }

    const evaluate = () => evaluateGm25WebhookRequest(
      {
        rawBody: bodyRead.rawBody,
        headers: req.headers,
      },
      {
        env: resolvedEnv,
        secretEnvKey,
        signatureHeaderName: options.signatureHeaderName ?? 'x-razorpayx-signature',
        maxSkewMs: options.maxSkewMs,
        nowMs: nowMsFn,
        processor,
        currentStateResolver: options.currentStateResolver,
      }
    );

    let evaluation = evaluate();
    // Serialize intersecting idempotency/UTR identities within this runtime.
    // Re-evaluate after the prior attempt settles (failed writes never poison the cache).
    while (evaluation.ok && evaluation.outcome.disposition === 'ACCEPTED_NEW') {
      const envelope = evaluation.outcome.envelope;
      const blockers = [
        inFlight.get(`key:${envelope.idempotency_key}`),
        inFlight.get(`utr:${envelope.utr_reference}`),
      ].filter((pending): pending is Promise<void> => pending !== undefined);
      if (blockers.length === 0) break;
      await Promise.all(blockers);
      evaluation = evaluate();
    }

    if (!evaluation.ok) {
      scrubber.sanitizeLogRecord({
        event: 'GM25_WEBHOOK_REJECTED',
        status: evaluation.status,
        error: evaluation.body.error,
        code: evaluation.body.code,
      });
      sendJson(res, evaluation.status, {
        ...evaluation.body,
        message: scrubber.sanitizeLogRecord(evaluation.body.message),
      });
      return;
    }

    // Explicit secondary runtime ₹0 worker fee guard before persistence
    if (evaluation.outcome.envelope.workerFeePaise !== WORKER_FEE_PAISE_INVARIANT) {
      sendJson(res, 422, {
        error: 'NON_ZERO_WORKER_FEE_FORBIDDEN',
        message: 'Worker fee must strictly remain 0n paise forever.',
      });
      return;
    }

    if (!options.repository) {
      if (options.requireRepository) {
        scrubber.sanitizeLogRecord({
          event: 'GM25_WEBHOOK_DB_UNCONFIGURED',
          settlementId: evaluation.outcome.envelope.settlementId,
        });
        sendJson(res, 503, {
          error: 'DB_UNCONFIGURED',
          message: 'Settlement persistence repository is unconfigured; zero fake DB writes performed.',
        });
        return;
      }

      scrubber.sanitizeLogRecord({
        event: 'GM25_WEBHOOK_VERIFIED_NO_DB_BOUND',
        settlementId: evaluation.outcome.envelope.settlementId,
        state: evaluation.outcome.state,
      });
      sendJson(res, evaluation.status, {
        ...evaluation.body,
        defaultInitialState: HONEST_INITIAL_WEBHOOK_STATE,
        persisted: false,
      });
      return;
    }

    // Replay delivery must NEVER write duplicate ledger/DB rows
    if (evaluation.outcome.disposition === 'IDEMPOTENT_REPLAY') {
      scrubber.sanitizeLogRecord({
        event: 'GM25_WEBHOOK_IDEMPOTENT_REPLAY',
        settlementId: evaluation.outcome.envelope.settlementId,
        utr_reference: evaluation.outcome.envelope.utr_reference,
        state: evaluation.outcome.state,
      });
      sendJson(res, 200, {
        ...evaluation.body,
        defaultInitialState: HONEST_INITIAL_WEBHOOK_STATE,
        persisted: false,
      });
      return;
    }

    const envelope = evaluation.outcome.envelope;
    const keys = [`key:${envelope.idempotency_key}`, `utr:${envelope.utr_reference}`];
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    for (const key of keys) inFlight.set(key, pending);
    try {
      const dbRes = await options.repository.recordSettlementWebhook({
        envelope,
        nextState: evaluation.outcome.state,
        receivedAtMs: nowMsFn(),
      });
      // The repository resolves only after COMMIT; authoritative DB replays (e.g.
      // restart/other instance) are also safe to cache, but are not new writes.
      processor.recordCommittedWebhookReplay(evaluation.outcome, dbRes.state);
      const replay = dbRes.disposition === 'IDEMPOTENT_REPLAY';
      scrubber.sanitizeLogRecord({
        event: replay ? 'GM25_WEBHOOK_IDEMPOTENT_REPLAY' : 'GM25_WEBHOOK_PERSISTED',
        state: dbRes.state,
      });
      sendJson(res, replay ? 200 : dbRes.state === HONEST_INITIAL_WEBHOOK_STATE ? 202 : 200, {
        ...evaluation.body,
        disposition: dbRes.disposition,
        state: dbRes.state,
        defaultInitialState: HONEST_INITIAL_WEBHOOK_STATE,
        persisted: !replay,
        ledgerEventId: dbRes.ledgerEventId,
      });
    } catch (err) {
      // Do not echo raw SQL errors, provider payload, identifiers or credentials.
      const conflict = isGm25PgRepositoryError(err) && err.status === 409;
      const code = conflict && ['DUPLICATE_UTR', 'PAYLOAD_FINGERPRINT_MISMATCH'].includes(err.code)
        ? err.code : conflict ? 'CONFLICT' : 'WEBHOOK_PERSISTENCE_FAILED';
      scrubber.sanitizeLogRecord({
        event: 'GM25_WEBHOOK_DB_ERROR', error: code,
      });
      sendJson(res, conflict ? 409 : 500, {
        error: code, code,
        message: conflict ? 'Webhook identity or settlement state conflicts with a committed record.' : 'Webhook persistence failed; retry the signed delivery.',
      });
    } finally {
      for (const key of keys) if (inFlight.get(key) === pending) inFlight.delete(key);
      release();
    }
  }

  async function handleRequest(
    req: IncomingMessage & { rawBody?: string | Buffer },
    res: ServerResponse
  ): Promise<boolean> {
    const pathname = normalizePathname(req.url);
    if (pathname === GM25_RAZORPAYX_WEBHOOK_ROUTE) {
      await handleRazorpayxSettlementWebhook(req, res);
      return true;
    }
    return false;
  }

  return {
    handleRazorpayxSettlementWebhook,
    handleRequest,
  };
}
