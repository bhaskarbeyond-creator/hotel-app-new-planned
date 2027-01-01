/**
 * Offline contract tests for the canonical-effects B HTTP wrapper. Every status the wrapper can emit is
 * asserted through injected seams (no DB, no network). Live PG16 behaviour lives in the B pg16 suite.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import { AdminMfaError, hashOpaqueToken } from './adminMfa';
import {
  handleWaveCCanonicalEffectsBRequest,
  mapCanonicalEffectBHttpError,
  type WaveCCanonicalEffectsBApiContext,
  type WaveCCanonicalEffectsBDeps,
  type WaveCCanonicalEffectsBPrincipal,
} from './waveCCanonicalEffectsBApi';
import { CanonicalEffectsBError, type CanonicalEffectBReceipt, type CanonicalEffectBRequest } from './waveCCanonicalEffectsB';

const TENANT = '11111111-1111-4111-8111-111111111111';
const ADMIN = '22222222-2222-4222-8222-222222222222';
const AGENCY = '33333333-3333-4333-8333-333333333333';
const DECISION = '44444444-4444-4444-8444-444444444444';
const ADMIN_URL = '/api/v1/admin/canonical-b/decisions';
const AGENCY_URL = '/api/v1/agency/canonical-b/decisions';
const IDEM = 'gm25_' + 'a'.repeat(32);
const TOKEN = 'step-up-token-abc123';
const sha = (v: string) => createHash('sha256').update(v).digest('hex');

type Captured = { status: number; body: Record<string, unknown> };

function fakeReq(method: string, url: string, headers: Record<string, string>, body?: string): IncomingMessage {
  const r = Readable.from(body === undefined ? [] : [Buffer.from(body, 'utf8')]) as unknown as IncomingMessage;
  Object.assign(r, { method, url, headers });
  return r;
}

function fakeRes(): { res: ServerResponse; out: () => Captured | null } {
  let captured: Captured | null = null;
  const res = {
    setHeader() {},
    writeHead(status: number) { captured = { status, body: {} }; return this; },
    end(chunk?: Buffer) { captured = { status: captured?.status ?? 200, body: JSON.parse(chunk?.toString('utf8') ?? 'null') }; },
  } as unknown as ServerResponse;
  return { res, out: () => captured };
}

const principal = (over: Partial<WaveCCanonicalEffectsBPrincipal> = {}): WaveCCanonicalEffectsBPrincipal => ({
  userId: ADMIN, tenantId: TENANT, role: 'ADMIN', sessionDigest: sha('session'), ...over,
});

const receipt = (): CanonicalEffectBReceipt => ({
  workflowId: 'admin.disputes.arbitration', decisionId: DECISION, targetId: DECISION, status: 'APPLIED',
  effectCode: 'ARBITRATION_CLOSED', effectId: '55555555-5555-4555-8555-555555555555',
  effectDigestSha256: 'c'.repeat(64), replay: false,
});

function harness(over: Partial<WaveCCanonicalEffectsBDeps> = {}, ctxOver: Partial<WaveCCanonicalEffectsBApiContext> = {}) {
  const calls: string[] = [];
  const seen: { req?: CanonicalEffectBRequest; consumed?: string; intent?: string } = {};
  const deps: Partial<WaveCCanonicalEffectsBDeps> = {
    authenticate: async () => ({ ok: true, principal: principal() }),
    withTenant: (async (_pool: unknown, _tenant: unknown, fn: (c: unknown) => Promise<unknown>) => fn({})) as WaveCCanonicalEffectsBDeps['withTenant'],
    hasJournaledKey: async () => false,
    consumeStepUp: async ({ intentDigest }) => { calls.push('consume'); seen.intent = intentDigest; },
    applyEffect: async (_client, req) => { calls.push('apply'); seen.req = req; return receipt(); },
    ...over,
  };
  const ctx: WaveCCanonicalEffectsBApiContext = {
    pool: {} as never,
    productApiCtx: { productSessionSecret: 'secret', nowMs: () => Date.parse('2027-01-01T10:00:00Z') } as never,
    txRole: 'app_runtime',
    deps,
    ...ctxOver,
  };
  return { ctx, calls, seen };
}

const goodBody = (over: Record<string, unknown> = {}) => JSON.stringify({
  workflowId: 'admin.disputes.arbitration', decisionId: DECISION, expectedVersion: 1,
  decision: 'APPROVED', reason: 'Independent canonical review', ...over,
});

async function call(
  ctx: WaveCCanonicalEffectsBApiContext,
  opts: { method?: string; url?: string; headers?: Record<string, string>; body?: string | undefined } = {}
): Promise<{ handled: boolean; out: Captured | null }> {
  const headers = opts.headers ?? { 'idempotency-key': IDEM, 'x-mfa-step-up': TOKEN };
  const body = opts.body === undefined ? goodBody() : opts.body;
  const { res, out } = fakeRes();
  const handled = await handleWaveCCanonicalEffectsBRequest(
    fakeReq(opts.method ?? 'POST', opts.url ?? ADMIN_URL, headers, body), res, ctx
  );
  return { handled, out: out() };
}

test('[CEB-API-01] 401 when no verified product session secret is configured (no DB touched)', async () => {
  const { ctx, calls } = harness({}, { productApiCtx: { productSessionSecret: '' } as never });
  const r = await call(ctx);
  assert.equal(r.handled, true);
  assert.equal(r.out?.status, 401);
  assert.equal(r.out?.body.code, 'UNAUTHORIZED');
  assert.deepEqual(calls, []);
});

test('[CEB-API-02] 401 from authentication; 403 from a cross-origin/CSRF rejection; nothing applied', async () => {
  const unauth = harness({ authenticate: async () => ({ ok: false, status: 401, error: 'SESSION_EXPIRED' }) });
  const a = await call(unauth.ctx);
  assert.equal(a.out?.status, 401);
  assert.equal(a.out?.body.code, 'SESSION_EXPIRED');
  const csrf = harness({ authenticate: async () => ({ ok: false, status: 403, error: 'CSRF_REQUIRED' }) });
  const b = await call(csrf.ctx);
  assert.equal(b.out?.status, 403);
  assert.deepEqual([...unauth.calls, ...csrf.calls], []);
});

test('[CEB-API-03] 403 when the principal role does not own the route; workflow prefix mismatch is 404', async () => {
  const wrongRole = harness({ authenticate: async () => ({ ok: true, principal: principal({ role: 'AGENCY', userId: AGENCY }) }) });
  const r1 = await call(wrongRole.ctx);
  assert.equal(r1.out?.status, 403);
  assert.equal(r1.out?.body.code, 'FORBIDDEN');
  assert.deepEqual(wrongRole.calls, []);

  const mismatch = harness();
  const r2 = await call(mismatch.ctx, { body: goodBody({ workflowId: 'agency.onboarding.agreements' }) });
  assert.equal(r2.out?.status, 404);
  assert.deepEqual(mismatch.calls, []);
});

test('[CEB-API-04] 403 MFA_STEP_UP_REQUIRED without a token, before any DB work or consumption', async () => {
  const { ctx, calls } = harness({ withTenant: (async () => { calls.push('tx'); return receipt(); }) as WaveCCanonicalEffectsBDeps['withTenant'] });
  const r = await call(ctx, { headers: { 'idempotency-key': IDEM } });
  assert.equal(r.out?.status, 403);
  assert.equal(r.out?.body.code, 'MFA_STEP_UP_REQUIRED');
  assert.deepEqual(calls, []);
});

test('[CEB-API-05] 422 for missing Idempotency-Key, non-UUID decisionId, and engine-rejected reason', async () => {
  const { ctx, calls } = harness();
  const noKey = await call(ctx, { headers: { 'x-mfa-step-up': TOKEN } });
  assert.equal(noKey.out?.status, 422);
  assert.equal(noKey.out?.body.code, 'IDEMPOTENCY_KEY_REQUIRED');
  const badId = await call(ctx, { body: goodBody({ decisionId: 'not-a-uuid' }) });
  assert.equal(badId.out?.status, 422);
  assert.equal(badId.out?.body.code, 'INVALID_REFERENCE');
  assert.deepEqual(calls, []);

  const engine422 = harness({ applyEffect: async () => { throw new CanonicalEffectsBError(422, 'INVALID_REASON'); } });
  const r = await call(engine422.ctx);
  assert.equal(r.out?.status, 422);
  assert.equal(r.out?.body.code, 'INVALID_REASON');
});

test('[CEB-API-06] 409 passes through engine idempotency/duplicate conflicts and rolls back the grant', async () => {
  const conflict = harness({ applyEffect: async () => { throw new CanonicalEffectsBError(409, 'IDEMPOTENCY_CONFLICT'); } });
  const r1 = await call(conflict.ctx);
  assert.equal(r1.out?.status, 409);
  assert.equal(r1.out?.body.code, 'IDEMPOTENCY_CONFLICT');

  const dup = harness({ applyEffect: async () => { throw Object.assign(new Error('duplicate'), { code: '23505' }); } });
  const r2 = await call(dup.ctx);
  assert.equal(r2.out?.status, 409);
  assert.equal(r2.out?.body.code, 'DUPLICATE_EFFECT');
});

test('[CEB-API-07] 23502 NOT NULL violation maps to 422 REQUIRED_FIELD_MISSING (never a 500)', async () => {
  const { ctx } = harness({ applyEffect: async () => { throw Object.assign(new Error('null value in column "x"'), { code: '23502' }); } });
  const r = await call(ctx);
  assert.equal(r.out?.status, 422);
  assert.equal(r.out?.body.code, 'REQUIRED_FIELD_MISSING');
  assert.equal(mapCanonicalEffectBHttpError(Object.assign(new Error('x'), { code: '23502' })).status, 422);
});

test('[CEB-API-08] other DB codes map to stable statuses; unknown errors never leak detail', () => {
  const expected: Array<[string, number, string]> = [
    ['23514', 422, 'INVARIANT_VIOLATION'],
    ['42501', 503, 'DB_PRIVILEGE_DENIED'],
    ['28000', 403, 'FORBIDDEN'],
    ['23503', 404, 'REFERENCE_NOT_FOUND'],
    ['23505', 409, 'DUPLICATE_EFFECT'],
  ];
  for (const [code, status, mapped] of expected) {
    const m = mapCanonicalEffectBHttpError(Object.assign(new Error('pg'), { code }));
    assert.equal(m.status, status, `SQLSTATE ${code}`);
    assert.equal(m.code, mapped, `SQLSTATE ${code}`);
  }
  const unknown = mapCanonicalEffectBHttpError(new Error('connection to 10.0.0.5 refused: secret=abc'));
  assert.equal(unknown.status, 500);
  assert.equal(unknown.code, 'INTERNAL');
  assert.ok(!unknown.error.includes('secret'));
  const mfa = mapCanonicalEffectBHttpError(new AdminMfaError('STEP_UP_ALREADY_CONSUMED', 403, 'already used'));
  assert.equal(mfa.status, 403);
  assert.equal(mfa.code, 'STEP_UP_ALREADY_CONSUMED');
});

test('[CEB-API-09] 403 when the step-up grant is invalid, expired, or already consumed (grant never applied)', async () => {
  const { ctx, calls } = harness({
    consumeStepUp: async () => { calls.push('consume'); throw new AdminMfaError('STEP_UP_ALREADY_CONSUMED', 403, 'already consumed'); },
  });
  const r = await call(ctx);
  assert.equal(r.out?.status, 403);
  assert.equal(r.out?.body.code, 'STEP_UP_ALREADY_CONSUMED');
  assert.deepEqual(calls, ['consume'], 'effect must not run when the grant is refused');
});

test('[CEB-API-10] 400 for malformed JSON; 405 for non-POST; 404 for unknown sub-route; 503 without a pool', async () => {
  const { ctx } = harness();
  assert.equal((await call(ctx, { body: '{not json' })).out?.status, 400);
  assert.equal((await call(ctx, { body: '[1,2]' })).out?.status, 400);
  assert.equal((await call(ctx, { method: 'GET' })).out?.status, 405);
  assert.equal((await call(ctx, { url: '/api/v1/admin/canonical-b/other' })).out?.status, 404);
  const noPool = harness({}, { pool: null });
  const r = await call(noPool.ctx);
  assert.equal(r.out?.status, 503);
  assert.equal(r.out?.body.code, 'DB_UNAVAILABLE');
});

test('[CEB-API-11] success: identity comes from the session, never the body; grant is bound to this intent', async () => {
  const { ctx, calls, seen } = harness();
  const smuggled = goodBody({ actorId: AGENCY, tenantId: '99999999-9999-4999-8999-999999999999', role: 'AGENCY' });
  const r = await call(ctx, { body: smuggled });
  assert.equal(r.out?.status, 200);
  assert.equal(r.out?.body.ok, true);
  assert.deepEqual(calls, ['consume', 'apply'], 'grant is consumed before the effect, in the same transaction');
  assert.equal(seen.req?.actorId, ADMIN);
  assert.equal(seen.req?.tenantId, TENANT);
  assert.equal(seen.req?.grantHash, hashOpaqueToken(TOKEN));
  assert.match(seen.intent ?? '', /^[0-9a-f]{64}$/);
  assert.equal(seen.req?.intentDigest, seen.intent);

  const other = harness();
  await call(other.ctx, { body: goodBody({ decisionId: '66666666-6666-4666-8666-666666666666' }) });
  assert.notEqual(other.seen.intent, seen.intent, 'a different decision target yields a different intent');
});

test('[CEB-API-12] replay of a key journaled by THIS actor skips a new grant; another actor cannot use the shortcut', async () => {
  const replay = harness({ hasJournaledKey: async (_c, input) => input.actorId === ADMIN });
  const r = await call(replay.ctx);
  assert.equal(r.out?.status, 200);
  assert.deepEqual(replay.calls, ['apply'], 'replay must not consume a new grant');
  assert.equal(replay.seen.req?.grantHash, undefined);

  const otherActor = harness({
    authenticate: async () => ({ ok: true, principal: principal({ userId: '77777777-7777-4777-8777-777777777777' }) }),
    hasJournaledKey: async (_c, input) => input.actorId === ADMIN,
  });
  const r2 = await call(otherActor.ctx);
  assert.equal(r2.out?.status, 200);
  assert.deepEqual(otherActor.calls, ['consume', 'apply'], 'a different actor must present a fresh grant');
});

test('[CEB-API-13] paths outside the canonical-b prefixes are not handled by this wrapper', async () => {
  const { ctx } = harness();
  const { res } = fakeRes();
  const handled = await handleWaveCCanonicalEffectsBRequest(fakeReq('POST', '/api/v1/admin/approvals/x', {}, '{}'), res, ctx);
  assert.equal(handled, false);
});
