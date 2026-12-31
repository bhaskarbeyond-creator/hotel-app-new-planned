/**
 * AtithiOps V4 — Pack W68 Hardened ADMIN MFA Step-Up & Control Guards Contract Tests
 *
 * Proves failing -> passing security & usability guarantees across:
 *   1. Pure client domain guards (`v4AdminGuards.ts`): 4-role enum lock, PII/token/GPS scrubbing in
 *      audit reasons, UUID/cross-tenant/self-lockout protection.
 *   2. Action- & body-bound step-up payload builder + token preview masking (`AdminMfaPanel` fix).
 *   3. End-to-end live HTTP step-up orchestration (`executeAdminUserMutationWithStepUp` against real
 *      `handleProductApiRequest` + `createInMemoryProductRepository` with `enforceAdminMfaStepUp: true`):
 *        - Unenrolled ADMIN fails closed (`needsMfaEnrollment: true`)
 *        - Enrolled-but-unverified ADMIN fails closed (`needsTotpVerify: true`), then succeeds with 6-digit TOTP
 *        - Already-verified ADMIN seamlessly auto-mints body-bound step-up on `403 MFA_STEP_UP_REQUIRED`
 *        - Self-lockout / cross-tenant / dirty-reason mutations blocked preflight with 0 network calls
 *   4. Static security & hygiene checks across W68-modified files (zero browser storage, zero dark prefix,
 *      zero 5th role, zero legacy city pilot strings, CSRF on Cookie mutations).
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
  ADMIN_CONTROL_PLACEHOLDERS,
  CANONICAL_ADMIN_ROLES,
  assertCanonicalAdminRole,
  buildAdminStepUpMintRequest,
  canAccessAdminControlTab,
  checkAdminUserTargetGuard,
  executeAdminUserMutationWithStepUp,
  formatAdminStepUpErrorMessage,
  isValidAdminUuid,
  maskStepUpTokenPreview,
  validateAdminMutationReason,
} from '../src/domain/v4AdminGuards';
import {
  clearClientCsrfToken,
  setClientCsrfToken,
} from '../src/domain/productApiClient';

import { base32Decode, generateTotpCode } from './adminMfa';
import { SESSION_COOKIE_NAME } from './cookieSession';
import {
  DEV_TENANT_A,
  DEV_TENANT_B,
  DEV_USER_IDS,
  createInMemoryProductRepository,
  createProductApiContext,
  handleProductApiRequest,
} from './productApi';

const REPO_ROOT = path.resolve(
  import.meta.dirname ?? path.dirname(fileURLToPath(import.meta.url)),
  '..'
);

const LEGACY_SYS_ROLE = ['SYS', 'TEM'].join('');
const FORBIDDEN_DARK_PREFIX = ['da', 'rk:'].join('');
const LEGACY_CITY_LABEL = ['Vizag', 'Pilot'].join(' ');
const LEGACY_HOTEL_CODE = ['GRAND', 'VIZAG'].join('_');

function readWorkspaceFile(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

function stripComments(raw: string): string {
  return raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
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

function createCookieJarFetch(opts: {
  origin: string;
  cookieRef: { value: string };
  onRequest?: (info: { method: string; url: string; headers: Record<string, string> }) => void;
}): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const headersObj = new Headers(init?.headers);
    if (!headersObj.has('Origin')) {
      headersObj.set('Origin', opts.origin);
    }
    if (opts.cookieRef.value && !headersObj.has('Cookie')) {
      headersObj.set('Cookie', opts.cookieRef.value);
    }
    const flatHeaders: Record<string, string> = {};
    headersObj.forEach((v, k) => {
      flatHeaders[k.toLowerCase()] = v;
    });
    opts.onRequest?.({ method, url, headers: flatHeaders });

    const nativeRes = await fetch(url, {
      ...init,
      headers: headersObj,
    });
    const setCookie = nativeRes.headers.get('set-cookie');
    if (setCookie) {
      const pair = setCookie.split(';')[0]?.trim();
      if (pair && pair.startsWith(`${SESSION_COOKIE_NAME}=`)) {
        opts.cookieRef.value = pair;
      }
    }
    return nativeRes;
  }) as typeof fetch;
}

async function withAdminGuardHttpServer<T>(
  options: { enforceAdminMfaStepUp?: boolean },
  fn: (env: {
    baseUrl: string;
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
    'admin@royalcourt.demo': crypto.randomBytes(18).toString('base64url'),
  };
  let now = Date.UTC(2026, 11, 30, 12, 0, 0);
  const origin = 'https://app.atithiops.demo';

  const repo = createInMemoryProductRepository({ devPasswordMap: passwords });
  const ctx = createProductApiContext({
    productSessionSecret: crypto.randomBytes(32).toString('hex'),
    qrSigningSecret: crypto.randomBytes(32).toString('hex'),
    adminMfaEncKey: crypto.randomBytes(32).toString('hex'),
    enforceAdminMfaStepUp: options.enforceAdminMfaStepUp ?? true,
    nodeEnv: 'test',
    repository: repo,
    allowedOrigins: new Set([origin]),
    nowMs: () => now,
  });

  const server = http.createServer(async (req, res) => {
    if (await handleProductApiRequest(req, res, ctx)) return;
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'NOT_FOUND' }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  const loginCookie = async (email: string) => {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
      },
      body: JSON.stringify({ email, password: passwords[email] }),
    });
    const json = (await res.json()) as Record<string, unknown>;
    assert.equal(res.status, 200, `Expected login 200 for ${email}, got ${res.status}`);
    const setCookieHeader = res.headers.get('set-cookie');
    const rawHeaders: http.IncomingHttpHeaders = {
      'set-cookie': setCookieHeader ? [setCookieHeader] : undefined,
    };
    const user = (json.user ?? {}) as Record<string, unknown>;
    return {
      cookie: extractSessionCookiePair(rawHeaders),
      csrfToken: String(json.csrfToken ?? ''),
      userId: String(user.sub ?? ''),
      role: String(user.role ?? ''),
    };
  };

  try {
    return await fn({
      baseUrl,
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

test('[W68-01] Pure ADMIN guards enforce 4 roles, clean reasons, UUID validation & tenant/self isolation', () => {
  assert.deepEqual(CANONICAL_ADMIN_ROLES, ['BUYER', 'AGENCY', 'WORKER', 'ADMIN']);
  assert.equal(CANONICAL_ADMIN_ROLES.includes(LEGACY_SYS_ROLE as never), false);

  assert.equal(assertCanonicalAdminRole(' admin '), 'ADMIN');
  assert.equal(assertCanonicalAdminRole('worker'), 'WORKER');
  assert.throws(() => assertCanonicalAdminRole(LEGACY_SYS_ROLE), /INVALID_ROLE/);
  assert.throws(() => assertCanonicalAdminRole('SUPER_ADMIN'), /INVALID_ROLE/);
  assert.throws(() => assertCanonicalAdminRole(null), /INVALID_ROLE/);

  assert.equal(isValidAdminUuid(DEV_USER_IDS.buyerA), true);
  assert.equal(isValidAdminUuid('not-a-uuid'), false);
  assert.equal(isValidAdminUuid('../etc/passwd'), false);

  // Cookie-session ADMIN gate relies strictly on ADMIN role (not bearer token string)
  assert.equal(
    canAccessAdminControlTab({
      sub: DEV_USER_IDS.adminA,
      role: 'ADMIN',
      tenantId: DEV_TENANT_A,
      propertyId: null,
      displayName: 'Platform Admin',
    }),
    true
  );
  for (const role of ['BUYER', 'AGENCY', 'WORKER'] as const) {
    assert.equal(
      canAccessAdminControlTab({
        sub: DEV_USER_IDS.buyerA,
        role,
        tenantId: DEV_TENANT_A,
        propertyId: null,
        displayName: 'Non-admin user',
      }),
      false
    );
  }
  assert.equal(canAccessAdminControlTab(null), false);

  // Reason validation blocks PII, secrets, GPS & short/control inputs
  assert.equal(validateAdminMutationReason('abc').ok, false);
  assert.equal(validateAdminMutationReason('a'.repeat(501)).ok, false);
  assert.equal(validateAdminMutationReason('Suspending \x07 bad char').ok, false);
  assert.equal(validateAdminMutationReason('Suspending PAN ABCDE1234F').ok, false);
  assert.equal(validateAdminMutationReason('Aadhaar 1234 5678 9012 audit').ok, false);
  assert.equal(validateAdminMutationReason('Token Bearer superSecret99').ok, false);
  assert.equal(
    validateAdminMutationReason('JWT eyJhbGciOiJIUzI1NiJ9.payload123.sig4567').ok,
    false
  );
  assert.equal(validateAdminMutationReason('Check otp=445566 manually').ok, false);
  assert.equal(validateAdminMutationReason('Gate 17.6868, 83.2185 alert').ok, false);

  const goodReason = validateAdminMutationReason('  Quarterly access review approved for Jaipur Hotel  ');
  assert.deepEqual(goodReason, {
    ok: true,
    reason: 'Quarterly access review approved for Jaipur Hotel',
  });

  // Target safety guards: self-lockout, cross-tenant & unchanged role
  assert.deepEqual(
    checkAdminUserTargetGuard({
      actorUserId: DEV_USER_IDS.adminA,
      actorTenantId: DEV_TENANT_A,
      targetUserId: DEV_USER_IDS.adminA,
      targetTenantId: DEV_TENANT_A,
      mode: 'status',
    }),
    {
      ok: false,
      code: 'SELF_SUSPEND_FORBIDDEN',
      message: 'Action blocked: you cannot suspend or reactivate your own account.',
    }
  );
  assert.deepEqual(
    checkAdminUserTargetGuard({
      actorUserId: DEV_USER_IDS.adminA,
      actorTenantId: DEV_TENANT_A,
      targetUserId: DEV_USER_IDS.adminA,
      targetTenantId: DEV_TENANT_A,
      mode: 'role',
      currentRole: 'ADMIN',
      nextRole: 'BUYER',
    }),
    {
      ok: false,
      code: 'SELF_ROLE_CHANGE_FORBIDDEN',
      message: 'Action blocked: you cannot change your own role.',
    }
  );
  const crossTenantRes = checkAdminUserTargetGuard({
    actorUserId: DEV_USER_IDS.adminA,
    actorTenantId: DEV_TENANT_A,
    targetUserId: DEV_USER_IDS.buyerB,
    targetTenantId: DEV_TENANT_B,
    mode: 'role',
    currentRole: 'BUYER',
    nextRole: 'AGENCY',
  });
  assert.equal(crossTenantRes.ok, false);
  if (!crossTenantRes.ok) {
    assert.equal(crossTenantRes.code, 'CROSS_TENANT_FORBIDDEN');
  }

  const unchangedRoleRes = checkAdminUserTargetGuard({
    actorUserId: DEV_USER_IDS.adminA,
    actorTenantId: DEV_TENANT_A,
    targetUserId: DEV_USER_IDS.buyerA,
    targetTenantId: DEV_TENANT_A,
    mode: 'role',
    currentRole: 'AGENCY',
    nextRole: 'AGENCY',
  });
  assert.equal(unchangedRoleRes.ok, false);
  if (!unchangedRoleRes.ok) {
    assert.equal(unchangedRoleRes.code, 'ROLE_UNCHANGED');
  }
  assert.equal(
    checkAdminUserTargetGuard({
      actorUserId: DEV_USER_IDS.adminA,
      actorTenantId: DEV_TENANT_A,
      targetUserId: DEV_USER_IDS.buyerA,
      targetTenantId: DEV_TENANT_A,
      mode: 'role',
      currentRole: 'BUYER',
      nextRole: 'AGENCY',
    }).ok,
    true
  );
});

test('[W68-02] Step-up mint builder emits exact body-bound payloads & maskStepUpTokenPreview redacts full secrets', () => {
  const resetReq = buildAdminStepUpMintRequest({
    action: 'MFA_RESET',
    actorUserId: DEV_USER_IDS.adminA,
  });
  assert.equal(resetReq.ok, true);
  if (resetReq.ok) {
    assert.deepEqual(resetReq.payload, {
      action: 'MFA_RESET',
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll',
      targetId: DEV_USER_IDS.adminA,
      body: {},
    });
  }

  const statusReq = buildAdminStepUpMintRequest({
    action: 'ADMIN_USER_STATUS',
    targetUserId: DEV_USER_IDS.buyerA.toUpperCase(),
    active: false,
    reason: '  Temporary compliance hold requested  ',
  });
  assert.equal(statusReq.ok, true);
  if (statusReq.ok) {
    assert.deepEqual(statusReq.payload, {
      action: 'ADMIN_USER_STATUS',
      method: 'POST',
      path: `/api/v1/admin/users/${DEV_USER_IDS.buyerA}/status`,
      targetId: DEV_USER_IDS.buyerA,
      body: { active: false, reason: 'Temporary compliance hold requested' },
    });
  }

  const roleReq = buildAdminStepUpMintRequest({
    action: 'ADMIN_USER_ROLE',
    targetUserId: DEV_USER_IDS.buyerA,
    role: 'AGENCY',
    reason: 'Promoted to regional agency coordinator',
  });
  assert.equal(roleReq.ok, true);
  if (roleReq.ok) {
    assert.deepEqual(roleReq.payload, {
      action: 'ADMIN_USER_ROLE',
      method: 'POST',
      path: `/api/v1/admin/users/${DEV_USER_IDS.buyerA}/role`,
      targetId: DEV_USER_IDS.buyerA,
      body: { role: 'AGENCY', reason: 'Promoted to regional agency coordinator' },
    });
  }

  // Fails closed on bad target UUID, PII reason, or invalid role
  assert.equal(
    buildAdminStepUpMintRequest({
      action: 'ADMIN_USER_ROLE',
      targetUserId: 'bad-id',
      role: 'AGENCY',
      reason: 'Valid length audit reason',
    }).ok,
    false
  );
  assert.equal(
    buildAdminStepUpMintRequest({
      action: 'ADMIN_USER_STATUS',
      targetUserId: DEV_USER_IDS.buyerA,
      active: false,
      reason: 'Suspending PAN ABCDE1234F',
    }).ok,
    false
  );
  assert.equal(
    buildAdminStepUpMintRequest({
      action: 'ADMIN_USER_ROLE',
      targetUserId: DEV_USER_IDS.buyerA,
      role: LEGACY_SYS_ROLE as never,
      reason: 'Valid length audit reason',
    }).ok,
    false
  );

  // Token preview never reveals prefix/full bearer characters
  assert.equal(maskStepUpTokenPreview(''), '[REDACTED]');
  assert.equal(maskStepUpTokenPreview('shorttok'), '[REDACTED]');
  const secretStepUp = 'su_v1_secretPrefix1234567890_TAIL';
  const masked = maskStepUpTokenPreview(secretStepUp);
  assert.equal(masked, 'su_••••TAIL');
  assert.equal(masked.includes('secretPrefix'), false);
  assert.equal(
    formatAdminStepUpErrorMessage('MFA_STEP_UP_REQUIRED').includes('MFA confirmation'),
    true
  );
});

test('[W68-03] End-to-end live HTTP step-up orchestration enforces enrollment, prompts TOTP when pending, and auto-mints when verified', async () => {
  await withAdminGuardHttpServer({ enforceAdminMfaStepUp: true }, async (env) => {
    const adminLogin = await env.loginCookie('admin@atithiops.demo');
    const buyerLogin = await env.loginCookie('buyer@grandpalace.demo');
    const cookieRef = { value: adminLogin.cookie };
    const seenRequests: Array<{ method: string; url: string; hasStepUp: boolean; hasCsrf: boolean }> = [];

    const jarFetch = createCookieJarFetch({
      origin: env.origin,
      cookieRef,
      onRequest: ({ method, url, headers }) => {
        seenRequests.push({
          method,
          url,
          hasStepUp: Boolean(headers['x-mfa-step-up']),
          hasCsrf: Boolean(headers['x-csrf-token']),
        });
      },
    });

    setClientCsrfToken(adminLogin.csrfToken);
    try {
      // 0) Preflight self-lockout / cross-tenant / PII checks fire ZERO HTTP calls
      const beforePreflight = seenRequests.length;
      const selfAttempt = await executeAdminUserMutationWithStepUp(
        {
          mode: 'status',
          actorUserId: adminLogin.userId,
          actorTenantId: DEV_TENANT_A,
          targetUserId: adminLogin.userId,
          active: false,
          reason: 'Should fail preflight locally',
        },
        { fetchImpl: jarFetch, baseUrl: env.baseUrl }
      );
      assert.equal(selfAttempt.ok, false);
      if (!selfAttempt.ok) assert.equal(selfAttempt.error, 'SELF_SUSPEND_FORBIDDEN');
      assert.equal(seenRequests.length, beforePreflight);

      // 1) Unenrolled ADMIN fails closed (must prompt MFA enrollment)
      const unenrolled = await executeAdminUserMutationWithStepUp(
        {
          mode: 'role',
          actorUserId: adminLogin.userId,
          actorTenantId: DEV_TENANT_A,
          targetUserId: buyerLogin.userId,
          currentRole: 'BUYER',
          role: 'AGENCY',
          reason: 'Testing unenrolled admin block',
        },
        { fetchImpl: jarFetch, baseUrl: env.baseUrl }
      );
      assert.equal(unenrolled.ok, false);
      if (!unenrolled.ok) {
        assert.equal(unenrolled.needsMfaEnrollment, true);
        assert.equal(
          unenrolled.error === 'MFA_NOT_ENROLLED' || unenrolled.error === 'MFA_ENROLLMENT_REQUIRED',
          true
        );
      }

      // 2) Enroll admin MFA in current session (confirmed session becomes VERIFIED), then open a
      //    fresh login cookie session where sessionState === PENDING to verify TOTP prompt path!
      const startRes = await fetch(`${env.baseUrl}/api/v1/auth/mfa/enroll/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: env.origin,
          Cookie: adminLogin.cookie,
          'X-CSRF-Token': adminLogin.csrfToken,
        },
        body: JSON.stringify({}),
      });
      assert.equal(startRes.status, 200);
      const startJson = (await startRes.json()) as { enrollmentToken: string; secretBase32: string };
      const seed = base32Decode(startJson.secretBase32);

      const enrollCode = generateTotpCode(seed, env.nowMs());
      const confirmRes = await fetch(`${env.baseUrl}/api/v1/auth/mfa/enroll/confirm`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: env.origin,
          Cookie: adminLogin.cookie,
          'X-CSRF-Token': adminLogin.csrfToken,
        },
        body: JSON.stringify({ enrollmentToken: startJson.enrollmentToken, code: enrollCode }),
      });
      assert.equal(confirmRes.status, 200);

      // Fresh cookie session -> MFA enrolled, session state PENDING
      env.advanceMs(35_000);
      const freshSession = await env.loginCookie('admin@atithiops.demo');
      cookieRef.value = freshSession.cookie;
      setClientCsrfToken(freshSession.csrfToken);

      // 2a) Without 6-digit TOTP, auto-step-up hits MFA_CHALLENGE_REQUIRED -> signals TOTP input
      const pendingAttempt = await executeAdminUserMutationWithStepUp(
        {
          mode: 'role',
          actorUserId: freshSession.userId,
          actorTenantId: DEV_TENANT_A,
          targetUserId: buyerLogin.userId,
          currentRole: 'BUYER',
          role: 'AGENCY',
          reason: 'Promote buyer after regional onboarding check',
        },
        { fetchImpl: jarFetch, baseUrl: env.baseUrl }
      );
      assert.equal(pendingAttempt.ok, false);
      if (!pendingAttempt.ok) {
        assert.equal(pendingAttempt.needsMfaEnrollment, false);
        assert.equal(pendingAttempt.needsStepUpPrompt, true);
        assert.equal(pendingAttempt.needsTotpVerify, true);
      }

      // 2b) Providing real 6-digit TOTP verifies -> mints body-bound step-up -> succeeds `200`
      const verifyTotp = generateTotpCode(seed, env.nowMs());
      const verifiedRoleUpdate = await executeAdminUserMutationWithStepUp(
        {
          mode: 'role',
          actorUserId: freshSession.userId,
          actorTenantId: DEV_TENANT_A,
          targetUserId: buyerLogin.userId,
          currentRole: 'BUYER',
          role: 'AGENCY',
          reason: 'Promote buyer after regional onboarding check',
          totpCode: verifyTotp,
        },
        { fetchImpl: jarFetch, baseUrl: env.baseUrl }
      );
      assert.equal(verifiedRoleUpdate.ok, true);
      if (verifiedRoleUpdate.ok) {
        assert.equal(verifiedRoleUpdate.usedStepUp, true);
        assert.equal(verifiedRoleUpdate.data.user.role, 'AGENCY');
        assert.equal(verifiedRoleUpdate.data.auditAction, 'USER_ROLE_CHANGED');
        assert.ok(
          verifiedRoleUpdate.data.revokedCookieSessions >= 1,
          'Role change must revoke target user active cookie sessions'
        );
      }

      // Target re-authenticates with updated role so step 3 also proves suspension revokes sessions
      const refreshedBuyer = await env.loginCookie('buyer@grandpalace.demo');
      assert.equal(refreshedBuyer.role, 'AGENCY');

      // 3) Because session is now VERIFIED, subsequent status suspend without passing totpCode
      //    auto-mints an exact `{ active: false, reason }` step-up grant on 403 and succeeds `200`!
      const statusSuspend = await executeAdminUserMutationWithStepUp(
        {
          mode: 'status',
          actorUserId: freshSession.userId,
          actorTenantId: DEV_TENANT_A,
          targetUserId: buyerLogin.userId,
          active: false,
          reason: 'Contract pause verified by compliance desk',
        },
        { fetchImpl: jarFetch, baseUrl: env.baseUrl }
      );
      assert.equal(statusSuspend.ok, true);
      if (statusSuspend.ok) {
        assert.equal(statusSuspend.usedStepUp, true);
        assert.equal(statusSuspend.data.user.active, false);
        assert.equal(statusSuspend.data.auditAction, 'USER_SUSPENDED');
        assert.ok(
          statusSuspend.data.revokedCookieSessions >= 1,
          'Suspended target cookie must be revoked'
        );
      }

      // Suspended buyer's previously valid cookie must now be rejected (401/403)
      const revokedMeRes = await fetch(`${env.baseUrl}/api/v1/auth/me`, {
        method: 'GET',
        headers: {
          Cookie: refreshedBuyer.cookie,
          Origin: env.origin,
        },
      });
      assert.equal(revokedMeRes.ok, false);

      // All mutated requests carried X-CSRF-Token and final retry carried X-MFA-Step-Up
      const stepUpPosts = seenRequests.filter(
        (r) => r.url.endsWith('/status') && r.hasStepUp && r.hasCsrf
      );
      assert.equal(stepUpPosts.length >= 1, true);
    } finally {
      clearClientCsrfToken();
    }
  });
});

test('[W68-04] W68 UI modules obey Light Mode, 4-role discipline, pan-India placeholders, CSRF & zero leaks', () => {
  const w68Files = [
    'src/domain/v4AdminGuards.ts',
    'src/domain/productApiClient.ts',
    'src/components/AdminMfaPanel.tsx',
    'src/components/UserDirectoryPanel.tsx',
    'src/components/AdminControlsPanel.tsx',
  ];

  const storageRegex = /(localStorage|sessionStorage)/;
  const dialogRegex = /window\.(alert|confirm|prompt)/;
  const systemRoleRegex = new RegExp(`['"]${LEGACY_SYS_ROLE}['"]`);

  for (const relPath of w68Files) {
    const raw = readWorkspaceFile(relPath);
    const codeOnly = stripComments(raw);
    assert.equal(storageRegex.test(codeOnly), false, `${relPath} must not use browser storage`);
    assert.equal(dialogRegex.test(codeOnly), false, `${relPath} must not call blocking dialogs`);
    assert.equal(codeOnly.includes(FORBIDDEN_DARK_PREFIX), false, `${relPath} must not use dark classes`);
    assert.equal(systemRoleRegex.test(codeOnly), false, `${relPath} must not reference legacy ${LEGACY_SYS_ROLE} role`);
    assert.equal(codeOnly.includes(LEGACY_CITY_LABEL), false, `${relPath} must stay pan-India`);
    assert.equal(codeOnly.includes(LEGACY_HOTEL_CODE), false, `${relPath} must not hardcode legacy regional demo venue`);
  }

  // AdminMfaPanel uses action-bound builder & masked preview in DOM <code>
  const mfaPanelSrc = readWorkspaceFile('src/components/AdminMfaPanel.tsx');
  assert.match(mfaPanelSrc, /buildAdminStepUpMintRequest\(/);
  assert.match(mfaPanelSrc, /maskStepUpTokenPreview\(stepUpResult\.stepUpToken\)/);
  assert.doesNotMatch(
    mfaPanelSrc,
    /<code[^>]*>\s*\{stepUpResult\.stepUpToken\}\s*<\/code>/,
    'AdminMfaPanel must never render raw stepUpToken inside <code> markup'
  );

  // UserDirectoryPanel uses shared orchestrator & renders inline TOTP input when prompted
  const userDirSrc = readWorkspaceFile('src/components/UserDirectoryPanel.tsx');
  assert.match(userDirSrc, /executeAdminUserMutationWithStepUp\(/);
  assert.match(userDirSrc, /user-status-totp-/);
  assert.match(userDirSrc, /user-role-totp-/);

  // AdminControlsPanel gates purely on ADMIN authUser role (cookie sessions supported) + CSRF
  const controlsSrc = readWorkspaceFile('src/components/AdminControlsPanel.tsx');
  assert.match(controlsSrc, /canAccessAdminControlTab\(authUser\)/);
  assert.match(controlsSrc, /includeCsrf:\s*method\.toUpperCase\(\)\s*!==\s*'GET'/);
  assert.doesNotMatch(controlsSrc, /!authToken/);
  assert.equal(controlsSrc.includes(ADMIN_CONTROL_PLACEHOLDERS.tenantCode), false);
  assert.match(controlsSrc, /ADMIN_CONTROL_PLACEHOLDERS\./);
});
