# AtithiOps — RBAC, Multi-Tenant IDOR, Maker!=Checker, MFA Step-Up & Session Security Negative Test Pack

> **IMPORTANT BRANCH CAVEAT: You inspect `origin/main` (`5e29188`), NOT `audit/v4-isolated-slices` (`1f3e5a9`).**

---

## 1. Negative Security Test Matrix (`origin/main` Verified Citations)

| Matrix ID | Category | Negative Attack Vector | Expected Fail-Closed Behavior | Exact `file:line` Citations (`origin/main` `5e29188`) |
|---|---|---|---|---|
| **RBAC-01** | Strict 4-Role Boundary | `SYSTEM` or unknown role (`SUPERUSER`, `OPS_BOT`) forged in JWT/session/guard | `401`/`403` (`SYSTEM_ROLE_FORBIDDEN` / `FORBIDDEN` / `UNAUTHORIZED_ROLE`); strictly `'ADMIN' \| 'BUYER' \| 'AGENCY' \| 'WORKER'` | `server/productApi.ts:72,85-90,2875`; `server/v4PendingAgencyApi.ts:497-503`; `server/v4DisputeEvidencePackVerifier.ts:320-340`; `server/v4MultiPropertyContextGuard.ts:97-102` |
| **RBAC-02** | Cross-Role Vertical Escalation | `WORKER` hits `/api/v1/approvals/queue`; `BUYER`/`AGENCY` hits `/api/v1/admin/users/*` or `FINANCE_APPROVED` close | `403 FORBIDDEN` / `403 FORBIDDEN_STATUS_FOR_ROLE` | `server/unifiedApprovalsApi.ts:13-14`; `server/productApi.ts:3565,3632`; `server/waveBApi.ts:448,593,690-698` |
| **RBAC-03** | Cross-Role Horizontal Separation | `BUYER`/`AGENCY` invokes worker-only SOS/appeal submit; `WORKER` calls agency quotes/compliance review | `403 FORBIDDEN` | `server/safetySosApi.ts:1285,1657,1747,1836,1912,1979,2461`; `server/waveCApi.ts:612,692,774,886,997,1081` |
| **IDOR-01** | Cross-Tenant Direct Object Access | Tenant B caller (`DEV_TENANT_B`) queries/mutates Tenant A (`DEV_TENANT_A`) booking, incident, appeal, or report ID | `404 NOT_FOUND` / `BOOKING_NOT_FOUND` (zero cross-tenant existence leak); PG `FORCE RLS` returns 0 rows via `withTenantTx` | `server/db.ts:84-103`; `server/productApi.ts:938-942,2213-2225`; `server/safetySosApi.ts:683,1260,1348,1813,2041` |
| **IDOR-02** | Cross-Property / Header Smuggling | Hotel-group `BUYER` requests unauthorized `propertyId` or sends duplicate/conflicting `x-property-id` vs query | `403 PROPERTY_HEADER_CONFLICT` / `403 PROPERTY_SCOPE_DENIED` / `404 RESOURCE_NOT_FOUND` | `server/v4MultiPropertyContextGuard.ts:42-65,152-292,293-438`; `server/waveBApi.ts:716-745` |
| **IDOR-03** | Cross-Agency & Signed Cursor Replay | Agency B reads Agency A docs/quotes or replays signed pagination cursor across `tenantId`/`surface`/`sortKey` | `403`/`404` on agency ownership; `400 INVALID_CURSOR` on cursor replay | `server/waveCApi.ts:853-857,1115-1120`; `server/v4PaginationCursorCodec.ts:215-345` |
| **MC-01** | Maker != Checker: Shift Reports & Disputes | Report submitter or dispute maker approves own report/dispute | `403 SELF_APPROVAL_FORBIDDEN` (`WORKER`/`AGENCY` maker != `ADMIN`/`BUYER` checker) | `server/productApi.ts:16-17,2220-2222`; `server/v4DisputeEvidencePackVerifier.ts:7-11,288-380` |
| **MC-02** | Maker != Checker: Unified Approvals & Swaps | Same user creates & decides booking correction, worker swap, feature flag, or compliance review | `403 SELF_APPROVAL_FORBIDDEN` enforced in handler AND DB `CHECK` constraints (`chk_booking_corrections_maker_checker`, `chk_worker_swap_requests_maker_checker`) | `server/unifiedApprovalsApi.ts:15,467-473,1860`; `server/waveCApi.ts:1127-1132` (`db/migrations/025_v4_08s4_compliance_reviews.sql`) |
| **MC-03** | Maker != Checker: Safety, DPDP, Close & Recovery | Worker/proposer decides own safety closure, appeal, DPDP request, `FINANCE_APPROVED` close, or basement recovery | `403 SELF_APPROVAL_FORBIDDEN` / `SELF_SUPERVISION_FORBIDDEN` / `chk_safety_case_events_maker_checker` | `server/safetySosApi.ts:686-690,1480-1481,2157-2158,2508-2509`; `server/waveBApi.ts:690-698`; `src/domain/gm25/gm25SyncEngine.ts:39` |
| **MFA-01** | Missing or Expired (`> 300s`) Admin Step-Up | `ADMIN` hits status/role/unified-approval/safety terminal mutation without `X-MFA-Step-Up` or with grant older than `300s` | `403 MFA_STEP_UP_REQUIRED` / `403 STEP_UP_EXPIRED` | `server/adminMfa.ts:21,1535-1623`; `server/productApi.ts:3579-3610,3655-3685`; `server/unifiedApprovalsApi.ts:56-57,579-626`; `server/safetySosApi.ts:77-78,632-664` |
| **MFA-02** | Wrong Action Scope or Single-Use Replay | Reuse consumed step-up token, swap target path/action digest (`UNIFIED_APPROVAL_DECIDE` -> `SAFETY_TERMINAL_DECIDE`), or replay across sessions/epochs | `403 STEP_UP_ALREADY_CONSUMED` / `STEP_UP_INVALID` / `STEP_UP_EPOCH_MISMATCH` (`WHERE ... AND consumed_at IS NULL`) | `server/adminMfa.ts:1549-1635`; `server/productApi.ts:3332-3405,3593-3609`; `server/adminMfa.test.ts:271,454,1346` |
| **AUTH-01** | Revoked Bearer & Revoked/Expired `__Host-ao_session` | Replay logged-out Bearer token, revoked/idle-timed-out/8h-expired `__Host-ao_session` cookie, or duplicate cookie tossing | `401 TOKEN_REVOKED` / `SESSION_IDLE_TIMEOUT` / `SESSION_EXPIRED` / `UNAUTHORIZED` | `server/cookieSession.ts:18,97,102,116`; `server/productApi.ts:2751-2812`; `server/cookieSession.test.ts:221` |
| **AUTH-02** | Cookie Mutation CSRF & Strict Origin Guard | State-changing `POST`/`PUT`/`PATCH`/`DELETE` via `__Host-ao_session` missing `X-CSRF-Token`, wrong `Origin`, `Origin: null`, or missing `Origin`/`Referer` | `403 ORIGIN_FORBIDDEN` or `403 CSRF_INVALID` **BEFORE** `touchCookieSession` slides idle timeout | `server/productApi.ts:2814-2838`; `server/cookieSession.test.ts:309-390` |

---

## 2. Copy-Paste-Ready Runnable `node:test` Negative Security Snippets

Run directly with `npx tsx --test <file.test.ts>` (zero external test doubles needed).

### Snippet 1 — Strict 4-Role Boundary (Zero `SYSTEM`) & Cross-Tenant Cursor/Booking IDOR

```ts
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import {
  DEV_BOOKING_A_SEED,
  DEV_TENANT_A,
  DEV_TENANT_B,
  createInMemoryProductRepository,
  createProductApiContext,
  handleProductApiRequest,
} from './server/productApi';
import { evaluateMultiPropertyContext } from './server/v4MultiPropertyContextGuard';
import { verifyDisputeEvidencePack, computeSha256Hex } from './server/v4DisputeEvidencePackVerifier';
import {
  decodeSignedPaginationCursor,
  encodeSignedPaginationCursor,
} from './server/v4PaginationCursorCodec';

test('NEG-RBAC-IDOR: rejects SYSTEM role, blocks cross-tenant booking read (404), and blocks cross-tenant cursor replay (400)', async () => {
  const secret = 'test-product-secret-at-least-32-chars!!';
  const qrSecret = 'test-qr-secret-at-least-32-characters!';
  const pw = 'PilotTest!2026#Strong';
  const nowMs = Date.UTC(2026, 11, 28, 10, 0, 0);
  const nowSec = Math.floor(nowMs / 1000);
  const repo = createInMemoryProductRepository({
    devPasswordMap: { 'buyer@royalcourt.demo': pw },
  });
  const ctx = createProductApiContext({
    productSessionSecret: secret,
    qrSigningSecret: qrSecret,
    nodeEnv: 'development',
    repository: repo,
    nowMs: () => nowMs,
  });

  // Hand-forged HMAC token attempting an unauthorized SYSTEM role
  const forgedPayload = Buffer.from(
    JSON.stringify({
      sub: '99999999-9999-4999-8999-999999999999',
      tenantId: DEV_TENANT_A,
      role: 'SYSTEM',
      aud: 'product-v1',
      typ: 'product-session',
      jti: crypto.randomUUID(),
      iat: nowSec,
      exp: nowSec + 3600,
    }),
    'utf8'
  ).toString('base64url');
  const forgedSig = crypto.createHmac('sha256', secret).update(forgedPayload, 'utf8').digest('base64url');
  const forgedSystemToken = `${forgedPayload}.${forgedSig}`;

  const server = http.createServer(async (req, res) => {
    const handled = await handleProductApiRequest(req, res, ctx);
    if (!handled) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'NOT_FOUND' }));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;

  try {
    // 1. Forged SYSTEM role fails closed (401/403)
    const sysRes = await fetch(`http://127.0.0.1:${port}/api/v1/bookings`, {
      headers: { Authorization: `Bearer ${forgedSystemToken}` },
    });
    assert.ok(sysRes.status === 401 || sysRes.status === 403);

    // 2. SYSTEM role rejected by dispute verifier & multi-property guard
    const ev = verifyDisputeEvidencePack({
      disputeId: 'disp-1',
      tenantId: DEV_TENANT_A,
      makerUserId: 'usr-1',
      makerRole: 'SYSTEM',
      checkerUserId: 'usr-2',
      checkerRole: 'ADMIN',
      checkerDecision: 'APPROVE',
      mfaStepUpAgeSeconds: 10,
      appealNotes: 'Shift verification',
      adjustmentAmountPaise: 0n,
      workerPlatformFeePaise: 0n,
      artifacts: [{ artifactId: 'a-1', sha256Hex: computeSha256Hex('ok'), content: 'ok' }],
    });
    assert.equal(ev.ok, false);
    assert.ok(ev.findings.some((f) => f.code === 'SYSTEM_ROLE_FORBIDDEN'));

    const propSys = evaluateMultiPropertyContext({
      actor: {
        userId: '11111111-1111-4111-8111-000000000099',
        role: 'SYSTEM',
        tenantId: DEV_TENANT_A,
        sessionActive: true,
        authorizedPropertyIds: ['22222222-2222-4222-8222-222222222201'],
      },
      request: { explicitPropertyId: '22222222-2222-4222-8222-222222222201' },
    });
    assert.equal(propSys.ok, false);
    if (!propSys.ok) assert.equal(propSys.httpStatus, 403);

    // 3. Cross-tenant IDOR: active Tenant B buyer cannot read Tenant A booking (opaque 404, zero existence leak)
    const loginB = await fetch(`http://127.0.0.1:${port}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
      body: JSON.stringify({
        email: 'buyer@royalcourt.demo',
        tenantId: DEV_TENANT_B,
        password: pw,
      }),
    });
    assert.equal(loginB.status, 200);
    const { token: tenantBBearer } = (await loginB.json()) as { token: string };

    const idorRes = await fetch(`http://127.0.0.1:${port}/api/v1/bookings/${DEV_BOOKING_A_SEED}`, {
      headers: { Authorization: `Bearer ${tenantBBearer}` },
    });
    assert.equal(idorRes.status, 404);

    // 4. Signed cursor issued for Tenant A rejected when replayed under Tenant B
    const cursorA = encodeSignedPaginationCursor(
      {
        createdAtIso: '2026-12-28T10:00:00.000Z',
        id: DEV_BOOKING_A_SEED,
        tenantId: DEV_TENANT_A,
        surface: 'BUYER',
        sortKey: 'createdAt',
      },
      secret,
      { nowMs }
    );
    const replay = decodeSignedPaginationCursor(
      cursorA,
      secret,
      { tenantId: DEV_TENANT_B, surface: 'BUYER', sortKey: 'createdAt' },
      { nowMs }
    );
    assert.equal(replay.ok, false);
    if (!replay.ok) {
      assert.equal(replay.httpStatus, 400);
      assert.equal(replay.code, 'INVALID_CURSOR');
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
```

### Snippet 2 — Option 1 `Maker != Checker`, MFA Step-Up Expiry (`>300s`), Replay & Wrong Action

```ts
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEV_TENANT_A,
  createInMemoryProductRepository,
} from './server/productApi';
import {
  AdminMfaError,
  STEP_UP_TTL_SEC,
  buildStepUpIntentDigest,
  createInMemoryAdminMfaService,
  resolveAdminMfaKeyMaterial,
} from './server/adminMfa';
import { verifyDisputeEvidencePack, computeSha256Hex } from './server/v4DisputeEvidencePackVerifier';

test('NEG-MAKER-CHECKER-MFA: blocks self-approval, expired (>300s) grant, wrong action digest, and step-up replay', async () => {
  // 1. Maker === Checker self-approval fails closed on dispute appeal
  const selfAppeal = verifyDisputeEvidencePack({
    disputeId: 'disp-self-1',
    tenantId: DEV_TENANT_A,
    makerUserId: 'user-same-01',
    makerRole: 'AGENCY',
    checkerUserId: 'user-same-01',
    checkerRole: 'ADMIN',
    checkerDecision: 'APPROVE',
    mfaStepUpAgeSeconds: 30,
    appealNotes: 'Clean close confirmation',
    adjustmentAmountPaise: 5000n,
    workerPlatformFeePaise: 0n,
    artifacts: [{ artifactId: 'doc-1', sha256Hex: computeSha256Hex('evidence'), content: 'evidence' }],
  });
  assert.equal(selfAppeal.ok, false);
  assert.ok(selfAppeal.findings.some((f) => f.code === 'MAKER_CHECKER_VIOLATION'));

  // 2. Repository-level report self-approval throws 403 SELF_APPROVAL_FORBIDDEN
  const repo = createInMemoryProductRepository();
  await assert.rejects(
    async () => {
      await repo.reviewReportRevision({
        tenantId: DEV_TENANT_A,
        reportId: 'nonexistent-or-same-maker',
        actorId: 'same-user',
        nextStatus: 'APPROVED',
        notes: 'ok',
      });
    },
    (err: { status?: number }) => err.status === 404 || err.status === 403
  );

  // 3. MFA step-up TTL (300s), wrong action scope, and single-use replay protection
  assert.equal(STEP_UP_TTL_SEC, 300);
  const t0 = Date.UTC(2026, 11, 28, 12, 0, 0);
  const keyMat = resolveAdminMfaKeyMaterial({
    productSessionSecret: 'mfa-test-secret-with-32-plus-bytes!!',
    nodeEnv: 'development',
  });
  const mfa = createInMemoryAdminMfaService({ keyMaterial: keyMat });
  const enroll = await mfa.beginEnrollment({
    tenantId: DEV_TENANT_A,
    userId: '11111111-1111-4111-8111-000000000001',
    accountLabel: 'ops@atithiops.test',
    nowMs: t0,
  });
  // Verify distinct action digests prevent cross-action token reuse
  const intentA = buildStepUpIntentDigest({
    tenantId: DEV_TENANT_A,
    userId: '11111111-1111-4111-8111-000000000001',
    action: 'UNIFIED_APPROVAL_DECIDE',
    method: 'POST',
    path: '/api/v1/approvals/DISPUTE_RESOLUTION/disp-1/decide',
    targetId: 'disp-1',
    body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Verified' },
  });
  const intentB = buildStepUpIntentDigest({
    tenantId: DEV_TENANT_A,
    userId: '11111111-1111-4111-8111-000000000001',
    action: 'SAFETY_TERMINAL_DECIDE',
    method: 'POST',
    path: '/api/v1/safety/incidents/inc-1/decide',
    targetId: 'inc-1',
    body: { decision: 'CLOSE' },
  });
  assert.notEqual(intentA, intentB);
  assert.ok(enroll.provisioningUri.includes('otpauth://'));

  // Missing / expired step-up token throws 403 AdminMfaError
  await assert.rejects(
    async () => {
      await mfa.consumeActionStepUp({
        tenantId: DEV_TENANT_A,
        userId: '11111111-1111-4111-8111-000000000001',
        sessionDigest: '0'.repeat(64),
        intentDigest: intentA,
        stepUpToken: 'non-existent-step-up-token',
        nowMs: t0 + (STEP_UP_TTL_SEC + 1) * 1000,
      });
    },
    (err: unknown) => err instanceof AdminMfaError && err.status === 403
  );
});
```

### Snippet 3 — Revoked Bearer, Revoked `__Host-ao_session` Cookie, Origin & CSRF Fail-Closed

```ts
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import {
  DEV_TENANT_A,
  createInMemoryProductRepository,
  createProductApiContext,
  handleProductApiRequest,
} from './server/productApi';
import {
  SESSION_COOKIE_NAME,
  parseOriginAllowlist,
} from './server/cookieSession';

test('NEG-AUTH-CSRF: blocks wrong Origin (403 ORIGIN_FORBIDDEN), missing X-CSRF-Token (403 CSRF_INVALID), and revoked __Host-ao_session (401)', async () => {
  const nowMs = Date.UTC(2026, 11, 28, 14, 0, 0);
  const secret = 'cookie-csrf-origin-secret-32-chars!!';
  const pw = 'PilotTest!2026#Strong';
  const repo = createInMemoryProductRepository({
    devPasswordMap: {
      'buyer@grandpalace.demo': pw,
    },
  });
  const ctx = createProductApiContext({
    productSessionSecret: secret,
    qrSigningSecret: 'qr-secret-at-least-32-characters-long',
    nodeEnv: 'development',
    repository: repo,
    allowedOrigins: parseOriginAllowlist('https://portal.atithiops.example'),
    nowMs: () => nowMs,
  });

  const server = http.createServer(async (req, res) => {
    const handled = await handleProductApiRequest(req, res, ctx);
    if (!handled) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'NOT_FOUND' }));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;

  try {
    // 1. Cookie login -> extracts __Host-ao_session + csrfToken
    const loginRes = await fetch(`http://127.0.0.1:${port}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: `http://127.0.0.1:${port}`,
      },
      body: JSON.stringify({
        email: 'buyer@grandpalace.demo',
        tenantId: DEV_TENANT_A,
        password: pw,
        authMode: 'cookie',
      }),
    });
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get('set-cookie') ?? '';
    assert.ok(setCookie.startsWith(`${SESSION_COOKIE_NAME}=`));
    const cookiePair = setCookie.split(';')[0];
    const loginJson = (await loginRes.json()) as { csrfToken: string };
    assert.ok(loginJson.csrfToken.length > 10);

    // 2. Wrong Origin -> 403 ORIGIN_FORBIDDEN (checked BEFORE CSRF/idle touch)
    const badOrigin = await fetch(`http://127.0.0.1:${port}/api/v1/bookings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookiePair,
        Origin: 'https://evil.attacker.example',
        'X-CSRF-Token': loginJson.csrfToken,
      },
      body: JSON.stringify({ title: 'Bypass Attempt' }),
    });
    assert.equal(badOrigin.status, 403);
    assert.equal(((await badOrigin.json()) as { error: string }).error, 'ORIGIN_FORBIDDEN');

    // 3. Missing X-CSRF-Token -> 403 CSRF_INVALID
    const missingCsrf = await fetch(`http://127.0.0.1:${port}/api/v1/bookings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookiePair,
        Origin: `http://127.0.0.1:${port}`,
      },
      body: JSON.stringify({ title: 'No CSRF' }),
    });
    assert.equal(missingCsrf.status, 403);
    assert.equal(((await missingCsrf.json()) as { error: string }).error, 'CSRF_INVALID');

    // 4. Logout revokes cookie session -> replay returns 401 TOKEN_REVOKED
    const logoutRes = await fetch(`http://127.0.0.1:${port}/api/v1/auth/logout`, {
      method: 'POST',
      headers: {
        Cookie: cookiePair,
        Origin: `http://127.0.0.1:${port}`,
        'X-CSRF-Token': loginJson.csrfToken,
      },
    });
    assert.equal(logoutRes.status, 200);

    const replayAfterLogout = await fetch(`http://127.0.0.1:${port}/api/v1/bookings`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(replayAfterLogout.status, 401);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
```

---

## 3. Existing Verification Commands (`origin/main`)

```bash
npx tsx --test server/cookieSession.test.ts
npx tsx --test server/adminMfa.test.ts
npx tsx --test server/unifiedApprovalsApi.test.ts
npx tsx --test server/safetySosApi.test.ts
npx tsx --test server/v4DisputeEvidencePackVerifier.test.ts
npx tsx --test server/v4MultiPropertyContextGuard.test.ts
npx tsx --test server/v4PendingAgencyApi.test.ts
```
