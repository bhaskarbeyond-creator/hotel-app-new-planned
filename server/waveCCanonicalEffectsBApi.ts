/**
 * Wave C — canonical effects B: thin, fail-closed HTTP wrapper.
 *
 *   POST /api/v1/admin/canonical-b/decisions    (ADMIN principal,   workflows `admin.*`)
 *   POST /api/v1/agency/canonical-b/decisions   (AGENCY principal,  workflows `agency.*`)
 *
 * Security contract (every rule fails closed, and nothing trusted comes from the body):
 *   - Identity (tenant, user, role, session digest) comes only from the authenticated product session.
 *   - Route scope must match both the principal role and the workflow prefix (mismatch -> 403 / 404).
 *   - Idempotency-Key header is mandatory (422) and the engine validates its shape.
 *   - A single-use, action-bound MFA step-up token is consumed INSIDE the same transaction as the
 *     effect. If any guard fails the transaction rolls back and the grant is not burned.
 *   - A retry with an already-journaled Idempotency-Key replays without consuming a new grant.
 *   - Engine / DB failures are mapped to stable codes (23502 -> 422, 23505 -> 409, 42501 -> 503, ...).
 *
 * Handler logic only. Does not modify waveCCanonicalEffectsA.ts or any migration.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AdminMfaError, buildStepUpIntentDigest, hashOpaqueToken, type AdminMfaQueryClient } from './adminMfa';
import { withTenantTx, type QueryablePool } from './db';
import {
  authenticateProductRequest,
  getOrInitAdminMfaService,
  headerValue,
  type ProductApiContext,
} from './productApi';
import {
  applyCanonicalEffectB,
  CanonicalEffectsBError,
  mapCanonicalEffectBDbError,
  type CanonicalEffectBRequest,
  type CanonicalEffectBReceipt,
  type CanonicalEffectsBWorkflow,
} from './waveCCanonicalEffectsB';

const ADMIN_PREFIX = '/api/v1/admin/canonical-b/';
const AGENCY_PREFIX = '/api/v1/agency/canonical-b/';
const DECISIONS_PATH = 'decisions';
/** Same step-up action the canonical review flow issues grants for (A's WAVE_C_STEP_UP_ACTION). */
const STEP_UP_ACTION = 'WAVE_C_CANONICAL_DECIDE';
const MAX_BODY_BYTES = 16 * 1024;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Scope = 'ADMIN' | 'AGENCY';

export interface WaveCCanonicalEffectsBPrincipal {
  userId: string;
  tenantId: string;
  role: 'ADMIN' | 'AGENCY' | 'BUYER' | 'WORKER';
  sessionDigest: string;
}

export interface WaveCCanonicalEffectsBDeps {
  authenticate: (req: IncomingMessage, ctx: ProductApiContext) => Promise<
    { ok: true; principal: WaveCCanonicalEffectsBPrincipal } | { ok: false; status: number; error: string; reason?: string }
  >;
  /** Runs `fn` inside a tenant-scoped app_runtime transaction (production: withTenantTx). */
  withTenant: <T>(pool: QueryablePool, tenantId: string, fn: (client: import('pg').PoolClient) => Promise<T>) => Promise<T>;
  /**
   * True when THIS actor already journaled this Idempotency-Key in this tenant (replay path).
   * Scoped to the original checker, so a different session can never use the replay shortcut.
   */
  hasJournaledKey: (client: import('pg').PoolClient, input: { tenantId: string; actorId: string; idempotencyKey: string }) => Promise<boolean>;
  consumeStepUp: (input: {
    ctx: ProductApiContext;
    client: import('pg').PoolClient;
    principal: WaveCCanonicalEffectsBPrincipal;
    intentDigest: string;
    stepUpToken: string;
  }) => Promise<void>;
  applyEffect: (client: import('pg').PoolClient, req: CanonicalEffectBRequest) => Promise<CanonicalEffectBReceipt>;
}

export interface WaveCCanonicalEffectsBApiContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
  /** Test seam; production leaves this unset. */
  deps?: Partial<WaveCCanonicalEffectsBDeps>;
}

const defaultDeps: WaveCCanonicalEffectsBDeps = {
  authenticate: async (req, ctx) => {
    const auth = await authenticateProductRequest(req, ctx);
    if (!auth.ok) {
      return { ok: false, status: auth.status === 403 ? 403 : 401, error: auth.error, reason: auth.reason };
    }
    const sessionDigest =
      auth.authMethod === 'cookie' && auth.cookieSession ? auth.cookieSession.sessionDigest : auth.tokenHash;
    return {
      ok: true,
      principal: {
        userId: auth.claims.sub.toLowerCase(),
        tenantId: auth.claims.tenantId.toLowerCase(),
        role: auth.claims.role,
        sessionDigest,
      },
    };
  },
  withTenant: (pool, tenantId, fn) => withTenantTx(pool, { tenantId, role: 'app_runtime' }, fn),
  hasJournaledKey: async (client, { tenantId, actorId, idempotencyKey }) => {
    const r = await client.query(
      `SELECT 1 FROM atithi_product_v1.wave_c_ceb_effect_journal
        WHERE tenant_id=$1::uuid AND actor_id=$2::uuid AND idempotency_key=$3 LIMIT 1`,
      [tenantId, actorId, idempotencyKey]
    );
    return (r.rowCount ?? 0) > 0;
  },
  consumeStepUp: async ({ ctx, client, principal, intentDigest, stepUpToken }) => {
    await getOrInitAdminMfaService(ctx).consumeActionStepUp({
      tenantId: principal.tenantId,
      userId: principal.userId,
      sessionDigest: principal.sessionDigest,
      intentDigest,
      stepUpToken,
      nowMs: ctx.nowMs(),
      txClient: client as unknown as AdminMfaQueryClient,
    });
  },
  applyEffect: (client, req) => applyCanonicalEffectB(client, req),
};

interface HttpError {
  status: number;
  code: string;
  error: string;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
    'Content-Length': body.length,
  });
  res.end(body);
}

function sendErr(res: ServerResponse, e: HttpError): void {
  sendJson(res, e.status, { ok: false, code: e.code, error: e.error });
}

/** Maps every engine / DB / MFA failure to a stable `{status, code}`. Unknown errors never leak detail. */
export function mapCanonicalEffectBHttpError(err: unknown): HttpError {
  if (err instanceof AdminMfaError) return { status: err.status, code: err.code, error: err.message };
  if (err instanceof CanonicalEffectsBError) return { status: err.status, code: err.code, error: err.code };
  const mapped = mapCanonicalEffectBDbError(err);
  if (mapped) return { status: mapped.status, code: mapped.code, error: mapped.code };
  return { status: 500, code: 'INTERNAL', error: 'Canonical effect could not be applied' };
}

async function readJsonBody(
  req: IncomingMessage
): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; err: HttpError }> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      req.resume();
      return { ok: false, err: { status: 413, code: 'PAYLOAD_TOO_LARGE', error: 'Request body exceeds maximum size' } };
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return { ok: false, err: { status: 400, code: 'INVALID_JSON', error: 'Request body is required' } };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, err: { status: 400, code: 'INVALID_JSON', error: 'Request body must be valid JSON' } };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, err: { status: 400, code: 'INVALID_JSON', error: 'Request body must be a JSON object' } };
  }
  const proto = Object.getPrototypeOf(parsed);
  if (proto !== Object.prototype && proto !== null) {
    return { ok: false, err: { status: 400, code: 'INVALID_JSON', error: 'Invalid JSON object prototype' } };
  }
  return { ok: true, value: parsed as Record<string, unknown> };
}

function routeScope(pathname: string): { scope: Scope; prefix: string } | null {
  if (pathname === `${ADMIN_PREFIX}${DECISIONS_PATH}`) return { scope: 'ADMIN', prefix: 'admin.' };
  if (pathname === `${AGENCY_PREFIX}${DECISIONS_PATH}`) return { scope: 'AGENCY', prefix: 'agency.' };
  return null;
}

/**
 * Returns true when the request belongs to this wrapper (and has been answered), false otherwise.
 */
export async function handleWaveCCanonicalEffectsBRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveCCanonicalEffectsBApiContext
): Promise<boolean> {
  const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
  if (!pathname.startsWith(ADMIN_PREFIX) && !pathname.startsWith(AGENCY_PREFIX)) return false;
  const route = routeScope(pathname);
  if (!route) {
    sendErr(res, { status: 404, code: 'NOT_FOUND', error: 'Canonical effect route not found' });
    return true;
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendErr(res, { status: 405, code: 'METHOD_NOT_ALLOWED', error: 'Only POST is supported' });
    return true;
  }

  const deps: WaveCCanonicalEffectsBDeps = { ...defaultDeps, ...(ctx.deps ?? {}) };

  // 1. Authentication: a verified product session is mandatory.
  if (!ctx.productApiCtx.productSessionSecret) {
    sendErr(res, { status: 401, code: 'UNAUTHORIZED', error: 'Verified product session required' });
    return true;
  }
  const auth = await deps.authenticate(req, ctx.productApiCtx);
  if (!auth.ok) {
    sendErr(res, { status: auth.status, code: auth.error, error: auth.reason ?? 'Verified product session required' });
    return true;
  }
  const principal = auth.principal;

  // 2. Scope: the principal's role must own this route. Never reveal other scopes' workflows.
  if (principal.role !== route.scope) {
    sendErr(res, { status: 403, code: 'FORBIDDEN', error: 'Role is not permitted on this canonical route' });
    return true;
  }

  // 3. Body: bounded JSON object. Identity is never read from the body.
  const body = await readJsonBody(req);
  if (!body.ok) {
    sendErr(res, body.err);
    return true;
  }
  const b = body.value;
  const workflowId = typeof b.workflowId === 'string' ? b.workflowId : '';
  if (!workflowId.startsWith(route.prefix)) {
    sendErr(res, { status: 404, code: 'NOT_FOUND', error: 'Canonical effect workflow not found' });
    return true;
  }
  const decisionId = typeof b.decisionId === 'string' ? b.decisionId : '';
  if (!UUID_REGEX.test(decisionId)) {
    sendErr(res, { status: 422, code: 'INVALID_REFERENCE', error: 'decisionId must be a UUID' });
    return true;
  }

  // 4. Idempotency-Key is mandatory; the engine validates its shape (gm25_<uuid|32hex>).
  const idempotencyKey = (headerValue(req, 'idempotency-key') ?? '').trim();
  if (!idempotencyKey) {
    sendErr(res, { status: 422, code: 'IDEMPOTENCY_KEY_REQUIRED', error: 'Idempotency-Key header is required' });
    return true;
  }

  // 5. Step-up token is mandatory for every canonical decision (fail closed before any DB work).
  const stepUpToken = (headerValue(req, 'x-mfa-step-up') ?? headerValue(req, 'x-step-up-token') ?? '').trim();
  if (!stepUpToken) {
    sendErr(res, {
      status: 403,
      code: 'MFA_STEP_UP_REQUIRED',
      error: 'A single-use, action-bound MFA step-up grant is required for this canonical decision',
    });
    return true;
  }

  if (!ctx.pool) {
    sendErr(res, { status: 503, code: 'DB_UNAVAILABLE', error: 'Database persistence unavailable' });
    return true;
  }

  const path = route.scope === 'ADMIN' ? `${ADMIN_PREFIX}${DECISIONS_PATH}` : `${AGENCY_PREFIX}${DECISIONS_PATH}`;
  const engineReq: Omit<CanonicalEffectBRequest, 'grantHash' | 'intentDigest'> = {
    tenantId: principal.tenantId,
    actorId: principal.userId,
    actorRole: principal.role as 'ADMIN' | 'AGENCY',
    workflowId: workflowId as CanonicalEffectsBWorkflow,
    decisionId,
    expectedVersion: b.expectedVersion as number,
    decision: b.decision as CanonicalEffectBRequest['decision'],
    reason: b.reason as string,
    idempotencyKey,
    ...(typeof b.requestedValue === 'string' ? { requestedValue: b.requestedValue } : {}),
  };

  try {
    const receipt = await deps.withTenant(ctx.pool, principal.tenantId, async (client) => {
      // A replay of an already-journaled key returns the prior receipt without a new grant.
      const replay = await deps.hasJournaledKey(client, {
        tenantId: principal.tenantId,
        actorId: principal.userId,
        idempotencyKey,
      });
      if (replay) {
        return applyEngine(deps, client, engineReq);
      }
      // Action-bound intent: tenant, user, action, method, path, decision target and exact body.
      const intentDigest = buildStepUpIntentDigest({
        tenantId: principal.tenantId,
        userId: principal.userId,
        action: STEP_UP_ACTION,
        method: 'POST',
        path,
        targetId: decisionId.toLowerCase(),
        body: b,
      });
      await deps.consumeStepUp({ ctx: ctx.productApiCtx, client, principal, intentDigest, stepUpToken });
      return applyEngine(deps, client, {
        ...engineReq,
        grantHash: hashOpaqueToken(stepUpToken),
        intentDigest,
      });
    });
    sendJson(res, 200, { ok: true, receipt });
  } catch (err) {
    sendErr(res, mapCanonicalEffectBHttpError(err));
  }
  return true;
}

function applyEngine(
  deps: WaveCCanonicalEffectsBDeps,
  client: import('pg').PoolClient,
  req: Omit<CanonicalEffectBRequest, 'grantHash' | 'intentDigest'> & { grantHash?: string; intentDigest?: string }
): Promise<CanonicalEffectBReceipt> {
  return deps.applyEffect(client, req as CanonicalEffectBRequest);
}
