/**
 * PACK-W87 — FINANCE_CONTROL_DECIDE MFA step-up issuance (P0 Principal Architect).
 *
 * financeControlsApi.ts (POST /api/v1/finance-controls/proposals/:id/decide) requires a 5-minute,
 * action-bound X-MFA-Step-Up grant with action FINANCE_CONTROL_DECIDE. productApi.ts must therefore
 * issue that grant for ADMIN only, bound to the proposal route, and reject everything else.
 *
 * Tests:
 *   [W87-STATIC-01] allowlist + target branch are present; BUYER allowlist is NOT widened.
 *   [W87-HTTP-01]   ADMIN with cookie session + CSRF + Origin gets a step-up grant (200) for the exact route.
 *   [W87-HTTP-02]   Missing CSRF, wrong role, wrong method/path, mismatched targetId and unknown
 *                   actions are rejected fail-closed (no grant issued).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  base32Decode,
  generateTotpCode,
  resolveAdminMfaKeyMaterial,
  createInMemoryAdminMfaService,
} from './adminMfa';
import { buildNewCookieSession, SESSION_COOKIE_NAME } from './cookieSession';
import { FINANCE_CONTROL_STEP_UP_ACTION } from './financeControlsApi';
import {
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  createInMemoryProductRepository,
  createProductApiContext,
  handleProductApiRequest,
  hashToken,
  signProductSessionToken,
  type ProductApiContext,
  type ProductRole,
} from './productApi';

const TENANT_A = '11111111-aaaa-4bbb-8ccc-00000000a001';
const ADMIN_A = 'aaaaaaaa-aaaa-4bbb-8ccc-00000000a001';
const BUYER_A = 'bbbbbbbb-aaaa-4bbb-8ccc-00000000b001';
const WORKER_A = 'cccccccc-aaaa-4bbb-8ccc-00000000c001';
const PROPOSAL_ID = '9a9a9a9a-aaaa-4bbb-8ccc-00000000d001';
const OTHER_PROPOSAL_ID = '9b9b9b9b-aaaa-4bbb-8ccc-00000000d002';
const TEST_PRODUCT_SECRET = 'w87-finance-mfa-product-secret-0123456789abcdef';
const TEST_ADMIN_MFA_ENC_KEY = 'e'.repeat(64);
const FIXED_NOW_MS = Date.parse('2026-12-31T06:00:00.000Z');
const DECIDE_PATH = `/api/v1/finance-controls/proposals/${PROPOSAL_ID}/decide`;
const DECIDE_BODY = { decision: 'APPROVE', reason: 'Checker approval after review' };

const apiSourcePath = path.resolve(process.cwd(), 'server/productApi.ts');
const financeSourcePath = path.resolve(process.cwd(), 'server/financeControlsApi.ts');

// ---------------------------------------------------------------------------
// [W87-STATIC-01] Source-level guards (always run)
// ---------------------------------------------------------------------------

test('[W87-STATIC-01] FINANCE_CONTROL_DECIDE is ADMIN-allowlisted with a route-bound target branch and is NOT buyer-allowlisted', () => {
  const src = fs.readFileSync(apiSourcePath, 'utf8');
  const adminStart = src.indexOf('const ADMIN_ALLOWED_STEP_UP_ACTIONS = new Set([');
  const adminEnd = src.indexOf(']);', adminStart);
  assert.ok(adminStart > 0 && adminEnd > adminStart, 'ADMIN allowlist must exist');
  const adminBlock = src.slice(adminStart, adminEnd);
  assert.ok(adminBlock.includes("'FINANCE_CONTROL_DECIDE'"), 'FINANCE_CONTROL_DECIDE missing from ADMIN allowlist');
  // Existing ADMIN entries must still be present (no weakening).
  for (const existing of [
    'MFA_RESET',
    'ADMIN_USER_STATUS',
    'ADMIN_USER_ROLE',
    'SAFETY_TERMINAL_DECIDE',
    'UNIFIED_APPROVAL_DECIDE',
    'BOOKING_STATUS_UPDATE',
    'BOOKING_CANCEL',
    'BOOKING_CLOSE',
    'BOOKING_DISPUTE_OPEN',
    'ASSIGNMENT_GATE_TOKEN',
  ]) {
    assert.ok(adminBlock.includes(`'${existing}'`), `ADMIN allowlist lost ${existing}`);
  }

  const buyerStart = src.indexOf('const BUYER_ALLOWED_STEP_UP_ACTIONS = new Set([');
  const buyerEnd = src.indexOf(']);', buyerStart);
  assert.ok(!src.slice(buyerStart, buyerEnd).includes('FINANCE_CONTROL_DECIDE'), 'BUYER allowlist must not include FINANCE_CONTROL_DECIDE');

  const branchIdx = src.indexOf("if (action === 'FINANCE_CONTROL_DECIDE')");
  assert.ok(branchIdx > 0, 'FINANCE_CONTROL_DECIDE target branch missing');
  const branch = src.slice(branchIdx, branchIdx + 900);
  assert.ok(branch.includes('/^\\/api\\/v1\\/finance-controls\\/proposals\\/([^/]+)\\/decide$/i'));
  assert.ok(branch.includes("targetMethod !== 'POST'"));
  assert.ok(branch.includes('requireMatchedUuidTarget'));

  // The action constant used by the consumer must match the issuer allowlist exactly.
  assert.equal(FINANCE_CONTROL_STEP_UP_ACTION, 'FINANCE_CONTROL_DECIDE');
  const finSrc = fs.readFileSync(financeSourcePath, 'utf8');
  assert.ok(finSrc.includes("export const FINANCE_CONTROL_STEP_UP_ACTION = 'FINANCE_CONTROL_DECIDE' as const;"));
});

// ---------------------------------------------------------------------------
// [W87-HTTP] Live issuance through POST /api/v1/auth/mfa/step-up (in-memory, no DB required)
// ---------------------------------------------------------------------------

interface Harness {
  baseUrl: string;
  origin: string;
  adminCookie: string;
  adminCsrf: string;
  adminBearer: string;
  buyerBearer: string;
  workerBearer: string;
  close(): Promise<void>;
}

async function startHarness(): Promise<Harness> {
  const keyMaterial = resolveAdminMfaKeyMaterial({
    encKey: TEST_ADMIN_MFA_ENC_KEY,
    productSessionSecret: TEST_PRODUCT_SECRET,
    nodeEnv: 'test',
  });
  const mfaService = createInMemoryAdminMfaService({ keyMaterial });

  const users: Array<{ id: string; role: ProductRole; email: string; name: string }> = [
    { id: ADMIN_A, role: 'ADMIN', email: 'admin@w87.test', name: 'Admin W87' },
    { id: BUYER_A, role: 'BUYER', email: 'buyer@w87.test', name: 'Buyer W87' },
    { id: WORKER_A, role: 'WORKER', email: 'worker@w87.test', name: 'Worker W87' },
  ];
  const repo = createInMemoryProductRepository({
    seedUsers: users.map((u) => ({
      tenantId: TENANT_A,
      id: u.id,
      email: u.email,
      role: u.role,
      displayName: u.name,
      propertyId: null,
      passwordHash: 'test-only-unused-hash',
    })),
  });

  const bearerFor = new Map<string, string>();
  for (const u of users) {
    const jti = crypto.randomUUID();
    const token = signProductSessionToken(
      {
        sub: u.id,
        tenantId: TENANT_A,
        role: u.role,
        aud: PRODUCT_TOKEN_AUDIENCE,
        typ: PRODUCT_TOKEN_TYPE,
        jti,
        iat: Math.floor(FIXED_NOW_MS / 1000) - 60,
        exp: Math.floor(FIXED_NOW_MS / 1000) + 3600,
      },
      TEST_PRODUCT_SECRET
    );
    await repo.createSession({
      tenantId: TENANT_A,
      jti,
      userId: u.id,
      tokenHash: hashToken(token),
      audience: PRODUCT_TOKEN_AUDIENCE,
      expiresAt: new Date(FIXED_NOW_MS + 3600_000).toISOString(),
      revokedAt: null,
      createdAt: new Date(FIXED_NOW_MS).toISOString(),
    });
    bearerFor.set(u.id, token);
  }

  const cookie = buildNewCookieSession({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    role: 'ADMIN',
    secret: TEST_PRODUCT_SECRET,
    nowMs: FIXED_NOW_MS,
  });
  await repo.createCookieSession(cookie.record);

  const ctx: ProductApiContext = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    repository: repo,
    nowMs: () => FIXED_NOW_MS,
  });
  ctx.adminMfaEncKey = TEST_ADMIN_MFA_ENC_KEY;
  ctx.adminMfaService = mfaService;
  ctx.enforceAdminMfaStepUp = true;

  const server = http.createServer(async (req, res) => {
    try {
      const handled = await handleProductApiRequest(req, res, ctx);
      if (!handled && !res.writableEnded) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'NOT_FOUND' }));
      }
    } catch (err) {
      if (!res.writableEnded) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'TEST_HARNESS_ERROR', error: String(err) }));
      }
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  ctx.allowedOrigins = new Set([baseUrl]);

  // Enroll and confirm ADMIN MFA bound to the cookie session (required for issuance).
  const enrolled = await mfaService.beginEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    issuer: 'AtithiOps',
    accountLabel: 'admin@w87.test',
    sessionDigest: cookie.record.sessionDigest,
    nowMs: FIXED_NOW_MS,
  });
  await mfaService.confirmEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    sessionDigest: cookie.record.sessionDigest,
    sessionExpiresAt: new Date(FIXED_NOW_MS + 3600_000).toISOString(),
    enrollmentToken: enrolled.enrollmentToken,
    code: generateTotpCode(base32Decode(enrolled.secretBase32), FIXED_NOW_MS),
    nowMs: FIXED_NOW_MS,
  });

  return {
    baseUrl,
    origin: baseUrl,
    adminCookie: `${SESSION_COOKIE_NAME}=${cookie.rawToken}`,
    adminCsrf: cookie.csrfToken,
    adminBearer: bearerFor.get(ADMIN_A)!,
    buyerBearer: bearerFor.get(BUYER_A)!,
    workerBearer: bearerFor.get(WORKER_A)!,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

interface JsonRes {
  status: number;
  json: Record<string, unknown>;
}

async function postStepUp(
  h: Harness,
  headers: Record<string, string>,
  payload: Record<string, unknown>
): Promise<JsonRes> {
  const res = await fetch(`${h.baseUrl}/api/v1/auth/mfa/step-up`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  return { status: res.status, json: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
}

function adminCookieHeaders(h: Harness): Record<string, string> {
  return { Cookie: h.adminCookie, Origin: h.origin, 'X-CSRF-Token': h.adminCsrf };
}

function decideGrantPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    action: FINANCE_CONTROL_STEP_UP_ACTION,
    method: 'POST',
    path: DECIDE_PATH,
    targetId: PROPOSAL_ID,
    body: DECIDE_BODY,
    ...overrides,
  };
}

test('[W87-HTTP-01] ADMIN cookie+CSRF+Origin receives a FINANCE_CONTROL_DECIDE step-up grant for the exact decide route', async () => {
  const h = await startHarness();
  try {
    const res = await postStepUp(h, adminCookieHeaders(h), decideGrantPayload());
    assert.equal(res.status, 200, `expected grant, got ${JSON.stringify(res.json)}`);
    assert.equal(typeof res.json.stepUpToken, 'string');
    assert.ok(String(res.json.stepUpToken).length > 20);
  } finally {
    await h.close();
  }
});

test('[W87-HTTP-02] FINANCE_CONTROL_DECIDE issuance fails closed for wrong role, CSRF, route, target, and unknown actions', async () => {
  const h = await startHarness();
  try {
    // Missing CSRF on a cookie session is rejected before any grant is minted.
    const noCsrf = await postStepUp(
      h,
      { Cookie: h.adminCookie, Origin: h.origin },
      decideGrantPayload()
    );
    assert.equal(noCsrf.status, 403);
    assert.equal(noCsrf.json.error, 'CSRF_INVALID');
    assert.equal(noCsrf.json.stepUpToken, undefined);

    // BUYER may not obtain the finance decide grant (role/action allowlist).
    const buyer = await postStepUp(
      h,
      { Authorization: `Bearer ${h.buyerBearer}` },
      decideGrantPayload()
    );
    assert.equal(buyer.status, 403);
    assert.equal(buyer.json.error, 'STEP_UP_ACTION_FORBIDDEN');
    assert.equal(buyer.json.stepUpToken, undefined);

    // WORKER is not a permitted step-up role at all.
    const worker = await postStepUp(
      h,
      { Authorization: `Bearer ${h.workerBearer}` },
      decideGrantPayload()
    );
    assert.equal(worker.status, 403);
    assert.equal(worker.json.stepUpToken, undefined);

    // Wrong HTTP method on the decide route.
    const wrongMethod = await postStepUp(
      h,
      adminCookieHeaders(h),
      decideGrantPayload({ method: 'PATCH' })
    );
    assert.equal(wrongMethod.status, 403);
    assert.equal(wrongMethod.json.error, 'STEP_UP_TARGET_FORBIDDEN');

    // Wrong route: a different finance-controls endpoint must not be grantable under this action.
    const wrongRoute = await postStepUp(
      h,
      adminCookieHeaders(h),
      decideGrantPayload({ path: '/api/v1/finance-controls/periods/advance' })
    );
    assert.equal(wrongRoute.status, 403);
    assert.equal(wrongRoute.json.error, 'STEP_UP_TARGET_FORBIDDEN');

    // targetId must match the proposal in the route.
    const wrongTarget = await postStepUp(
      h,
      adminCookieHeaders(h),
      decideGrantPayload({ targetId: OTHER_PROPOSAL_ID })
    );
    assert.equal(wrongTarget.status, 403);
    assert.equal(wrongTarget.json.error, 'STEP_UP_TARGET_FORBIDDEN');

    // Unknown finance action names stay unauthorized.
    const unknown = await postStepUp(
      h,
      adminCookieHeaders(h),
      decideGrantPayload({ action: 'FINANCE_CONTROL_WITHDRAW' })
    );
    assert.equal(unknown.status, 403);
    assert.equal(unknown.json.error, 'STEP_UP_ACTION_FORBIDDEN');

    // Control: the authorized ADMIN request still succeeds after all the rejections.
    const ok = await postStepUp(h, adminCookieHeaders(h), decideGrantPayload());
    assert.equal(ok.status, 200, `control grant failed: ${JSON.stringify(ok.json)}`);
  } finally {
    await h.close();
  }
});
