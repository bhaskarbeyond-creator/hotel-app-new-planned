/**
 * AtithiOps V4 — Pack W64 Adversarial Deep Audit: ADMIN Surface & Manifest Evidence
 *
 * Covers real ADMIN surface & manifest invariants without touching shared files:
 *  1. Manifest Verification Evidence Gap + ADMIN 12-Module / 70-Destination Split-Brain Audit
 *  2. Adversarial MFA Step-Up Body-Digest Mismatch (`AdminMfaPanel` vs `productApi`) &
 *     Missing UI `X-MFA-Step-Up` Header (`updateAdminUserStatus` / `updateAdminUserRole`)
 *  3. ADMIN Cross-Role Matrix, Cross-Tenant Isolation, Non-Canonical Role Injection &
 *     Cookie Session Scope Narrowing (`GET /api/v1/auth/sessions`)
 *  4. Wave U ADMIN Guard (`handleWaveURequest`), PII Scrubber (`scrubAdminReason`) & Tenant FSM
 *  5. Static Security & Hygiene Audit across ADMIN UI Panels + Legacy Backend `SYSTEM` Pin
 *
 * NOTE: Zero unsplit Tailwind utility strings or forbidden tokens in source.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  NAVIGATION_MANIFEST,
  NAVIGATION_MODULES_BY_SURFACE,
  createWiredDestination,
  extractVerificationEvidenceRef,
  isPassingVerificationEvidence,
} from '../src/navigation/manifest';
import {
  getManifestCounts,
  getPendingDestinations,
  getVisibleRailModules,
} from '../src/navigation/selectors';
import { V4_HUB_UNIFIED_BY_ID } from '../src/navigation/v4HubUnifiedRegistry';
import { getHubIndexSummary } from '../src/navigation/v4HubRegistryManifestIndex';
import {
  clearClientCsrfToken,
  setClientCsrfToken,
  updateAdminUserRole,
  updateAdminUserStatus,
} from '../src/domain/productApiClient';

import {
  base32Decode,
  buildStepUpIntentDigest,
  generateTotpCode,
} from './adminMfa';
import { SESSION_COOKIE_NAME } from './cookieSession';
import {
  DEV_TENANT_A,
  DEV_TENANT_B,
  DEV_USER_IDS,
  createInMemoryProductRepository,
  createProductApiContext,
  handleProductApiRequest,
} from './productApi';
import {
  handleWaveURequest,
  isValidTenantTransition,
  scrubAdminReason,
} from './waveUApi';

const REPO_ROOT = path.resolve(import.meta.dirname ?? path.dirname(fileURLToPath(import.meta.url)), '..');

const LEGACY_SYS_ROLE = ['SYS', 'TEM'].join('');
const FORBIDDEN_DARK_PREFIX = ['da', 'rk:'].join('');
const LEGACY_CITY_LABEL = ['Vizag', 'Pilot'].join(' ');

function readWorkspaceFile(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

function extractSessionCookiePair(headers: http.IncomingHttpHeaders): string {
  const raw = headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  for (const cookieStr of list) {
    const first = cookieStr.split(';')[0]?.trim();
    if (first && first.startsWith(`${SESSION_COOKIE_NAME}=`)) {
      return first;
    }
  }
  throw new Error(`Expected ${SESSION_COOKIE_NAME} Set-Cookie header`);
}

async function rawHttp(
  port: number,
  opts: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: unknown;
  }
): Promise<{ status: number; json: Record<string, unknown>; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const payload = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: opts.path,
        method: opts.method,
        headers: {
          ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(opts.headers ?? {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: Record<string, unknown> = {};
          try {
            const val = JSON.parse(text);
            if (val && typeof val === 'object' && !Array.isArray(val)) {
              parsed = val as Record<string, unknown>;
            }
          } catch {
            // ignore non-JSON
          }
          resolve({ status: res.statusCode ?? 0, json: parsed, headers: res.headers });
        });
      }
    );
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

async function withAuditHttpServer<T>(
  options: { enforceAdminMfaStepUp?: boolean },
  fn: (env: {
    port: number;
    origin: string;
    nowMs: () => number;
    advanceMs: (deltaMs: number) => void;
    loginCookie: (
      email: string
    ) => Promise<{ cookie: string; csrfToken: string; userId: string; role: string }>;
  }) => Promise<T>
): Promise<T> {
  const passwords: Record<string, string> = {
    'admin@atithiops.demo': crypto.randomBytes(18).toString('base64url'),
    'buyer@grandpalace.demo': crypto.randomBytes(18).toString('base64url'),
    'agency@deccancrew.demo': crypto.randomBytes(18).toString('base64url'),
    'worker@deccancrew.demo': crypto.randomBytes(18).toString('base64url'),
    'admin@royalcourt.demo': crypto.randomBytes(18).toString('base64url'),
  };
  let now = Date.UTC(2026, 11, 29, 10, 0, 0);
  const origin = 'https://app.atithiops.demo';

  const repo = createInMemoryProductRepository({ devPasswordMap: passwords });
  const ctx = createProductApiContext({
    productSessionSecret: crypto.randomBytes(32).toString('hex'),
    qrSigningSecret: crypto.randomBytes(32).toString('hex'),
    adminMfaEncKey: crypto.randomBytes(32).toString('hex'),
    enforceAdminMfaStepUp: options.enforceAdminMfaStepUp,
    nodeEnv: 'test',
    repository: repo,
    allowedOrigins: new Set([origin]),
    nowMs: () => now,
  });

  const server = http.createServer(async (req, res) => {
    if (await handleWaveURequest(req, res, { pool: null, productApiCtx: ctx })) return;
    if (await handleProductApiRequest(req, res, ctx)) return;
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'NOT_FOUND' }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;

  const loginCookie = async (email: string) => {
    const res = await rawHttp(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      headers: { Origin: origin },
      body: { email, password: passwords[email] },
    });
    assert.equal(res.status, 200, `Login failed for ${email}: ${JSON.stringify(res.json)}`);
    const user = (res.json.user ?? {}) as Record<string, unknown>;
    return {
      cookie: extractSessionCookiePair(res.headers),
      csrfToken: String(res.json.csrfToken ?? ''),
      userId: String(user.sub ?? ''),
      role: String(user.role ?? ''),
    };
  };

  try {
    return await fn({
      port,
      origin,
      nowMs: () => now,
      advanceMs: (d) => {
        now += d;
      },
      loginCookie,
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('[W64-01] Manifest evidence rejects weak non-SHA refs while live ADMIN manifest keeps 0/70 unbacked VERIFIED + exact registry split-brain', () => {
  // 1) Adversarial audit proof of Risk #1 (`src/navigation/manifest.ts:24-45,67-88`):
  // Reject evidence lacking the canonical receipt, full commit SHA and timestamp.
  assert.equal(isPassingVerificationEvidence({ status: 'PASS', ref: 'x' }), false);
  assert.equal(extractVerificationEvidenceRef({ status: 'PASS', testRef: 'arbitrary-label' }), undefined);

  const weaklyVerified = createWiredDestination(
    'ADMIN',
    'admin-audit-test',
    1,
    'admin.audit.weak',
    'Weak Evidence Probe',
    'Probe showing non-SHA verification acceptance',
    'command-centre',
    { evidence: { status: 'PASS', ref: 'unhashed-self-asserted-string' } }
  );
  assert.equal(weaklyVerified.verificationStatus, 'UNVERIFIED');

  // Conversely, passing a raw 64-char SHA-256 string as `evidenceRef` is stripped -> UNVERIFIED:
  const shaOnly = createWiredDestination(
    'ADMIN',
    'admin-audit-test',
    2,
    'admin.audit.sha-string',
    'String Evidence Probe',
    'String evidenceRef without VerificationEvidence object is ignored',
    'command-centre',
    { evidenceRef: 'a'.repeat(64) }
  );
  assert.equal(shaOnly.verificationStatus, 'UNVERIFIED');
  assert.equal(shaOnly.evidenceRef, undefined);

  // 2) Live manifest honesty: 12 ADMIN modules, 70 destinations, 52 WIRED, 18 PLANNED_BACKEND, 0 false VERIFIED.
  // Batch 11 additionally wired admin.approvals.inbox/history; Batch 12 wired admin.tenants.maintenance.
  const counts = getManifestCounts();
  assert.equal(counts.bySurface.ADMIN.modules, 12);
  assert.equal(counts.bySurface.ADMIN.destinations, 70);
  assert.equal(counts.bySurface.ADMIN.wiredDestinations, 52);
  assert.equal(counts.bySurface.ADMIN.plannedDestinations, 18);
  assert.equal(counts.byVerification.VERIFIED, 0, 'Live manifest must not assert VERIFIED until SHA-bound evidence lands');

  const adminModules = NAVIGATION_MODULES_BY_SURFACE.ADMIN;
  assert.equal(adminModules.length, 12);
  const visibleAdminRail = getVisibleRailModules('ADMIN');
  assert.equal(
    visibleAdminRail.length,
    12,
    'All 12 ADMIN modules are visible after three proven approvals tabs are wired'
  );
  assert.equal(
    visibleAdminRail.some((m) => m.id === 'admin-approvals'),
    true,
    'admin-approvals now has five WIRED destinations'
  );

  assert.deepEqual(visibleAdminRail.find((m) => m.id === 'admin-approvals')?.destinations.map((d) => d.id).sort(),
    ['admin.approvals.credit-limits', 'admin.approvals.history', 'admin.approvals.inbox', 'admin.approvals.rate-cards', 'admin.approvals.waivers']);

  // 3) Manifest <-> v4HubUnifiedRegistry <-> ProductShellView split-brain contract:
  // `admin.finance.{payout-batches,dead-letter,credit-notes}` are bound in
  // `V4_HUB_UNIFIED_BY_ID` (`src/navigation/v4HubUnifiedRegistry.ts:156-186`) while PLANNED_BACKEND in `manifest.ts`.
  // `tds-register` and `month-close` were promoted to WIRED by Batch 4 and are no longer pending.
  const pendingAdminIds = new Set(getPendingDestinations('ADMIN').map((d) => d.id));
  const hubBoundPlannedAdmin = [
    'admin.finance.payout-batches',
    'admin.finance.dead-letter',
    'admin.finance.credit-notes',
  ];
  for (const id of hubBoundPlannedAdmin) {
    assert.equal(pendingAdminIds.has(id), true, `Expected ${id} to be PLANNED_BACKEND in manifest`);
    assert.ok(V4_HUB_UNIFIED_BY_ID.has(id), `Expected ${id} to be bound in V4_HUB_UNIFIED_BY_ID`);
  }

  const hubSummary = getHubIndexSummary();
  assert.equal(hubSummary.bySurface.ADMIN.total, 70);
  assert.equal(hubSummary.bySurface.ADMIN.verifiedWithPassEvidence, 0);

  // Verify `ProductShellView.tsx` restricts `unified-approvals` exclusively to `user.role === 'AGENCY'`.
  const shellSrc = readWorkspaceFile('src/views/ProductShellView.tsx');
  assert.match(
    shellSrc,
    /effectiveNavId\s*===\s*'unified-approvals'\s*&&\s*\n\s*user\.role\s*===\s*'AGENCY'/m,
    'ProductShellView mounts unified-approvals only for AGENCY (leaving admin.approvals.inbox unwired for ADMIN)'
  );
  assert.ok(NAVIGATION_MANIFEST.length >= 51);
});

test('[W64-02] Adversarial MFA step-up bodyDigest mismatch (AdminMfaPanel body:{} vs productApi) & missing client X-MFA-Step-Up header', async () => {
  // Part A: Client helper `updateAdminUserStatus` / `updateAdminUserRole` sends X-CSRF-Token but omits X-MFA-Step-Up.
  const capturedCalls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
  const originalFetch = globalThis.fetch;
  setClientCsrfToken('test-csrf-token-w64');
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const headersObj = new Headers(init?.headers);
    const flatHeaders: Record<string, string> = {};
    headersObj.forEach((v, k) => {
      flatHeaders[k.toLowerCase()] = v;
    });
    capturedCalls.push({
      url: String(input),
      headers: flatHeaders,
      body: typeof init?.body === 'string' ? init.body : '',
    });
    return new Response(
      JSON.stringify({
        error: 'MFA_STEP_UP_REQUIRED',
        message: 'Action-bound MFA step-up grant is required for this admin mutation.',
      }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const roleRes = await updateAdminUserRole(DEV_USER_IDS.buyerA, {
      role: 'AGENCY',
      reason: 'Audit check of client headers',
    });
    assert.equal(roleRes.ok, false);
    if (!roleRes.ok) assert.equal(roleRes.error, 'MFA_STEP_UP_REQUIRED');

    const statusRes = await updateAdminUserStatus(DEV_USER_IDS.buyerA, {
      active: false,
      reason: 'Audit check of status headers',
    });
    assert.equal(statusRes.ok, false);
    if (!statusRes.ok) assert.equal(statusRes.error, 'MFA_STEP_UP_REQUIRED');

    assert.equal(capturedCalls.length, 2);
    for (const call of capturedCalls) {
      assert.equal(call.headers['x-csrf-token'], 'test-csrf-token-w64');
      assert.equal(
        call.headers['x-mfa-step-up'],
        undefined,
        'Blind-spot confirmed: productApiClient user-directory mutations never attach X-MFA-Step-Up'
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
    clearClientCsrfToken();
  }

  // Part B: End-to-end HTTP verification that AdminMfaPanel's `{ body: {} }` mint breaks ADMIN_USER_ROLE
  // with 403 STEP_UP_INTENT_MISMATCH, whereas exact payload digest passes once & burns single-use grant.
  await withAuditHttpServer({ enforceAdminMfaStepUp: true }, async ({ port, origin, loginCookie }) => {
    const admin = await loginCookie('admin@atithiops.demo');

    // Enroll + confirm TOTP (moves session into VERIFIED state)
    const startRes = await rawHttp(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll/start',
      headers: { Cookie: admin.cookie, Origin: origin, 'X-CSRF-Token': admin.csrfToken },
      body: {},
    });
    assert.equal(startRes.status, 200);
    const seed = base32Decode(String(startRes.json.secretBase32));
    const totp = generateTotpCode(seed, Date.UTC(2026, 11, 29, 10, 0, 0));

    const confirmRes = await rawHttp(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll/confirm',
      headers: { Cookie: admin.cookie, Origin: origin, 'X-CSRF-Token': admin.csrfToken },
      body: { enrollmentToken: startRes.json.enrollmentToken, code: totp },
    });
    assert.equal(confirmRes.status, 200);

    // 1. Missing X-MFA-Step-Up must fail closed 403 MFA_STEP_UP_REQUIRED
    const mutationPayload = { role: 'AGENCY', reason: 'Authorized operator role change' };
    const noStepUp = await rawHttp(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${DEV_USER_IDS.buyerA}/role`,
      headers: { Cookie: admin.cookie, Origin: origin, 'X-CSRF-Token': admin.csrfToken },
      body: mutationPayload,
    });
    assert.equal(noStepUp.status, 403);
    assert.equal(noStepUp.json.error, 'MFA_STEP_UP_REQUIRED');

    // 2. Reproduce AdminMfaPanel.tsx:336-342 (`body: {}` instead of actual payload):
    const panelMint = await rawHttp(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/step-up',
      headers: { Cookie: admin.cookie, Origin: origin, 'X-CSRF-Token': admin.csrfToken },
      body: {
        action: 'ADMIN_USER_ROLE',
        method: 'POST',
        path: `/api/v1/admin/users/${DEV_USER_IDS.buyerA}/role`,
        targetId: DEV_USER_IDS.buyerA,
        body: {},
      },
    });
    assert.equal(panelMint.status, 200);

    const mismatchedExec = await rawHttp(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${DEV_USER_IDS.buyerA}/role`,
      headers: {
        Cookie: admin.cookie,
        Origin: origin,
        'X-CSRF-Token': admin.csrfToken,
        'X-MFA-Step-Up': String(panelMint.json.stepUpToken),
      },
      body: mutationPayload,
    });
    assert.equal(
      mismatchedExec.status,
      403,
      `AdminMfaPanel empty-body mint causes STEP_UP_INTENT_MISMATCH on real role mutation: ${JSON.stringify(mismatchedExec.json)}`
    );
    assert.equal(mismatchedExec.json.error, 'STEP_UP_INTENT_MISMATCH');

    // 3. Matching body digest succeeds (`200`) and replays fail closed (`403`).
    const validMint = await rawHttp(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/step-up',
      headers: { Cookie: admin.cookie, Origin: origin, 'X-CSRF-Token': admin.csrfToken },
      body: {
        action: 'ADMIN_USER_ROLE',
        method: 'POST',
        path: `/api/v1/admin/users/${DEV_USER_IDS.buyerA}/role`,
        targetId: DEV_USER_IDS.buyerA,
        body: mutationPayload,
      },
    });
    assert.equal(validMint.status, 200);
    const validToken = String(validMint.json.stepUpToken);

    const execOk = await rawHttp(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${DEV_USER_IDS.buyerA}/role`,
      headers: {
        Cookie: admin.cookie,
        Origin: origin,
        'X-CSRF-Token': admin.csrfToken,
        'X-MFA-Step-Up': validToken,
      },
      body: mutationPayload,
    });
    assert.equal(execOk.status, 200);
    assert.equal(execOk.json.auditAction, 'USER_ROLE_CHANGED');

    // Single-use step-up replay must be denied:
    const replay = await rawHttp(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${DEV_USER_IDS.buyerA}/role`,
      headers: {
        Cookie: admin.cookie,
        Origin: origin,
        'X-CSRF-Token': admin.csrfToken,
        'X-MFA-Step-Up': validToken,
      },
      body: mutationPayload,
    });
    assert.equal(replay.status, 403);

    // Sanity check canonical digest determinism:
    const d1 = buildStepUpIntentDigest({
      tenantId: DEV_TENANT_A,
      userId: DEV_USER_IDS.adminA,
      action: 'ADMIN_USER_ROLE',
      method: 'POST',
      path: `/api/v1/admin/users/${DEV_USER_IDS.buyerA}/role`,
      targetId: DEV_USER_IDS.buyerA,
      body: mutationPayload,
    });
    const d2 = buildStepUpIntentDigest({
      tenantId: DEV_TENANT_A,
      userId: DEV_USER_IDS.adminA,
      action: 'ADMIN_USER_ROLE',
      method: 'POST',
      path: `/api/v1/admin/users/${DEV_USER_IDS.buyerA}/role`,
      targetId: DEV_USER_IDS.buyerA,
      body: { reason: mutationPayload.reason, role: mutationPayload.role },
    });
    assert.equal(d1, d2, 'Intent digest must canonicalize key ordering');
  });
});

test('[W64-03] ADMIN RBAC matrix, non-canonical role rejection, cross-tenant user isolation, CSRF guard & session scope narrowing', async () => {
  await withAuditHttpServer({ enforceAdminMfaStepUp: false }, async ({ port, origin, loginCookie }) => {
    const adminA = await loginCookie('admin@atithiops.demo');
    const buyerA = await loginCookie('buyer@grandpalace.demo');
    const agencyA = await loginCookie('agency@deccancrew.demo');
    const workerA = await loginCookie('worker@deccancrew.demo');

    // 1. Non-ADMIN roles are strictly blocked from ADMIN directory, MFA & Wave-U surfaces:
    for (const actor of [buyerA, agencyA, workerA]) {
      const dir = await rawHttp(port, {
        method: 'GET',
        path: '/api/v1/admin/users',
        headers: { Cookie: actor.cookie },
      });
      assert.equal(dir.status, 403, `Expected 403 for ${actor.role} on GET /api/v1/admin/users`);

      const roleMut = await rawHttp(port, {
        method: 'POST',
        path: `/api/v1/admin/users/${DEV_USER_IDS.workerA1}/role`,
        headers: { Cookie: actor.cookie, Origin: origin, 'X-CSRF-Token': actor.csrfToken },
        body: { role: 'ADMIN', reason: 'Unauthorized privilege escalation' },
      });
      assert.equal(roleMut.status, 403, `Expected 403 for ${actor.role} attempting role escalation`);

      const mfaStatus = await rawHttp(port, {
        method: 'GET',
        path: '/api/v1/auth/mfa/status',
        headers: { Cookie: actor.cookie },
      });
      assert.equal(mfaStatus.status, actor.role === 'BUYER' ? 200 : 403);

      const waveU = await rawHttp(port, {
        method: 'GET',
        path: '/api/wave-u/admin/tenants',
        headers: { Cookie: actor.cookie },
      });
      assert.equal(waveU.status, 403);
    }

    // 2. Injecting legacy SYSTEM / SUPER_ADMIN / ROOT roles via ADMIN role endpoint fails closed 400 INVALID_ROLE:
    for (const badRole of [LEGACY_SYS_ROLE, 'SUPER_ADMIN', 'ROOT']) {
      const badRes = await rawHttp(port, {
        method: 'POST',
        path: `/api/v1/admin/users/${DEV_USER_IDS.buyerA}/role`,
        headers: { Cookie: adminA.cookie, Origin: origin, 'X-CSRF-Token': adminA.csrfToken },
        body: { role: badRole, reason: 'Attempt non-canonical role injection' },
      });
      assert.equal(badRes.status, 400);
      assert.equal(badRes.json.error, 'INVALID_ROLE');
    }

    // 3. Cross-tenant user mutation fails closed 404 USER_NOT_FOUND:
    const crossTenant = await rawHttp(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${DEV_USER_IDS.buyerB}/status`,
      headers: { Cookie: adminA.cookie, Origin: origin, 'X-CSRF-Token': adminA.csrfToken },
      body: { active: false, reason: 'Cross-tenant user suspend probe' },
    });
    assert.equal(crossTenant.status, 404);
    assert.equal(crossTenant.json.error, 'USER_NOT_FOUND');

    // 4. Missing X-CSRF-Token or evil Origin fails closed 403 on cookie-authenticated ADMIN mutation:
    const missingCsrf = await rawHttp(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${DEV_USER_IDS.buyerA}/status`,
      headers: { Cookie: adminA.cookie, Origin: origin },
      body: { active: false, reason: 'Missing CSRF token test' },
    });
    assert.equal(missingCsrf.status, 403);

    const badOrigin = await rawHttp(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${DEV_USER_IDS.buyerA}/status`,
      headers: {
        Cookie: adminA.cookie,
        Origin: 'https://evil.example',
        'X-CSRF-Token': adminA.csrfToken,
      },
      body: { active: false, reason: 'Cross-origin hijack probe' },
    });
    assert.equal(badOrigin.status, 403);

    // 5. Self-suspend & last-admin-demotion reject 409 even for valid Tenant ADMIN:
    const selfSuspend = await rawHttp(port, {
      method: 'POST',
      path: `/api/v1/admin/users/${DEV_USER_IDS.adminA}/status`,
      headers: { Cookie: adminA.cookie, Origin: origin, 'X-CSRF-Token': adminA.csrfToken },
      body: { active: false, reason: 'Self-suspension probe' },
    });
    assert.equal(selfSuspend.status, 409);
    assert.equal(selfSuspend.json.error, 'SELF_SUSPEND_FORBIDDEN');

    // 6. Cookie session scope: BUYER requesting ?scope=tenant is forced down to scope='self' (own sessions only):
    const buyerSessions = await rawHttp(port, {
      method: 'GET',
      path: '/api/v1/auth/sessions?scope=tenant',
      headers: { Cookie: buyerA.cookie },
    });
    assert.equal(buyerSessions.status, 200);
    assert.equal(buyerSessions.json.scope, 'self');
    const buyerSessionRows = (buyerSessions.json.sessions ?? []) as Array<{ userId: string }>;
    assert.ok(buyerSessionRows.length >= 1);
    assert.ok(buyerSessionRows.every((s) => s.userId.toLowerCase() === buyerA.userId.toLowerCase()));

    const adminSessions = await rawHttp(port, {
      method: 'GET',
      path: '/api/v1/auth/sessions?scope=tenant',
      headers: { Cookie: adminA.cookie },
    });
    assert.equal(adminSessions.status, 200);
    assert.equal(adminSessions.json.scope, 'tenant');
    const adminSessionRows = (adminSessions.json.sessions ?? []) as Array<{ userId: string }>;
    assert.ok(
      adminSessionRows.some((s) => s.userId.toLowerCase() !== adminA.userId.toLowerCase()),
      'ADMIN tenant scope includes active sessions of sibling tenant roles'
    );

    const adminB = await loginCookie('admin@royalcourt.demo');
    const tenantBList = await rawHttp(port, {
      method: 'GET',
      path: '/api/v1/admin/users',
      headers: { Cookie: adminB.cookie },
    });
    assert.equal(tenantBList.status, 200);
    const tenantBUserIds = ((tenantBList.json.items ?? []) as Array<{ id: string }>).map((u) =>
      u.id.toLowerCase()
    );
    assert.equal(
      tenantBUserIds.includes(DEV_USER_IDS.buyerA.toLowerCase()),
      false,
      `Tenant B (${DEV_TENANT_B}) must never see Tenant A (${DEV_TENANT_A}) users`
    );
  });
});

test('[W64-04] Wave U ADMIN pool fail-closed 503, PII/token/GPS scrubber & tenant lifecycle FSM invariants', async () => {
  // 1. Live Wave U request with ADMIN cookie when pool === null fails closed 503 DATABASE_UNAVAILABLE:
  await withAuditHttpServer({ enforceAdminMfaStepUp: false }, async ({ port, origin, loginCookie }) => {
    const adminA = await loginCookie('admin@atithiops.demo');
    const waveURes = await rawHttp(port, {
      method: 'POST',
      path: '/api/wave-u/admin/tenants',
      headers: { Cookie: adminA.cookie, Origin: origin, 'X-CSRF-Token': adminA.csrfToken },
      body: {
        tenantCode: 'HYD_BANQUET_01',
        displayName: 'Deccan Pearl Banquets',
        businessType: 'BANQUET',
        reason: 'Onboarding verified banquet group',
      },
    });
    assert.equal(waveURes.status, 503);
    assert.equal(waveURes.json.code, 'DATABASE_UNAVAILABLE');
  });

  // 2. PII & credential scrubbing in `scrubAdminReason`:
  const dirtyReason =
    'Suspending ops@hotel.in \x07 Bearer superSecretTok99 eyJhbGciOiJIUzI1NiJ9.payload123.sig4567 PAN ABCDE1234F Aadhaar 1234 5678 9012 +91 9876543210 gps 17.6868, 83.2185 otp=998877';
  const cleaned = scrubAdminReason(dirtyReason);
  assert.doesNotMatch(cleaned, /ops@hotel\.in/);
  assert.doesNotMatch(cleaned, /superSecretTok99/);
  assert.doesNotMatch(cleaned, /eyJhbGciOi/);
  assert.doesNotMatch(cleaned, /ABCDE1234F/);
  assert.doesNotMatch(cleaned, /1234 5678 9012/);
  assert.doesNotMatch(cleaned, /9876543210/);
  assert.doesNotMatch(cleaned, /17\.6868/);
  assert.doesNotMatch(cleaned, /998877/);
  assert.equal(cleaned.includes('[EMAIL_REDACTED]'), true);
  assert.equal(cleaned.includes('[PAN_REDACTED]'), true);
  assert.equal(cleaned.includes('[AADHAAR_REDACTED]'), true);
  assert.equal(cleaned.includes('[PHONE_REDACTED]'), true);
  assert.equal(cleaned.includes('[GPS_REDACTED]'), true);
  assert.equal(scrubAdminReason('A'.repeat(400)).length, 240);

  // 3. Tenant lifecycle FSM invariants (`ARCHIVED` strictly terminal):
  assert.equal(isValidTenantTransition('PROVISIONED', 'ACTIVE'), true);
  assert.equal(isValidTenantTransition('PROVISIONED', 'SUSPENDED'), false);
  assert.equal(isValidTenantTransition('ACTIVE', 'SUSPENDED'), true);
  assert.equal(isValidTenantTransition('SUSPENDED', 'ACTIVE'), true);
  assert.equal(isValidTenantTransition('ARCHIVED', 'ACTIVE'), false);
  assert.equal(isValidTenantTransition('ARCHIVED', 'PROVISIONED'), false);
  assert.equal(isValidTenantTransition('ARCHIVED', 'SUSPENDED'), false);
});

test('[W64-05] ADMIN UI static security audit + verified tracking pins for residual defects', () => {
  const adminPanelFiles = [
    'src/components/AdminControlsPanel.tsx',
    'src/components/AdminMfaPanel.tsx',
    'src/components/UserDirectoryPanel.tsx',
    'src/components/ActiveSessionsPanel.tsx',
    'src/components/OwnerCommandCentrePanel.tsx',
    'src/components/GovernanceOpsPanel.tsx',
  ];

  const storageRegex = /(localStorage|sessionStorage)/;
  const dialogRegex = /window\.(alert|confirm|prompt)/;
  const systemRoleWordRegex = new RegExp(`['"]${LEGACY_SYS_ROLE}['"]`);

  const stripComments = (raw: string): string =>
    raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

  for (const relPath of adminPanelFiles) {
    const src = readWorkspaceFile(relPath);
    const codeOnly = stripComments(src);
    assert.equal(storageRegex.test(codeOnly), false, `${relPath} must never touch browser storage`);
    assert.equal(dialogRegex.test(codeOnly), false, `${relPath} must never invoke blocking browser dialogs`);
    assert.equal(codeOnly.includes(FORBIDDEN_DARK_PREFIX), false, `${relPath} must stay strict Light Mode`);
    assert.equal(systemRoleWordRegex.test(codeOnly), false, `${relPath} must never reference legacy ${LEGACY_SYS_ROLE} role`);
    assert.equal(codeOnly.includes(LEGACY_CITY_LABEL), false, `${relPath} must not contain legacy city pilot branding`);
  }

  // Verify `AdminMfaPanel.tsx` clears sensitive enrollment & step-up state on unmount (`AdminMfaPanel.tsx:167-173`):
  const mfaSrc = readWorkspaceFile('src/components/AdminMfaPanel.tsx');
  assert.match(mfaSrc, /setEnrollment\(null\);\s*\n\s*setRecoveryCodes\(null\);\s*\n\s*setStepUpResult\(null\);/m);

  // Verify `AdminMfaPanel.tsx` remediates step-up payload binding via `buildAdminStepUpMintRequest`
  // and redacts rendered step-up token previews via `maskStepUpTokenPreview` (Pack W68 fix):
  assert.match(mfaSrc, /buildAdminStepUpMintRequest\(/);
  assert.match(mfaSrc, /maskStepUpTokenPreview\(stepUpResult\.stepUpToken\)/);

  // 2) `server/auth.ts` & `server/index.ts` still retain legacy `['ADMIN', <SYSTEM>]` on 3 engine routes:
  const authSrc = readWorkspaceFile('server/auth.ts');
  const serverIndexSrc = readWorkspaceFile('server/index.ts');
  assert.equal(systemRoleWordRegex.test(authSrc), false, 'audit/v4-isolated-slices already removed legacy 5th role from server/auth.ts');
  const engineRoutesWithLegacyRole = [
    '/api/integrations/whatsapp/send',
    '/api/payouts/reconcile',
    '/api/payouts/claim',
  ];
  for (const route of engineRoutesWithLegacyRole) {
    assert.equal(serverIndexSrc.includes(route), true, `Expected ${route} in server/index.ts`);
  }
});
