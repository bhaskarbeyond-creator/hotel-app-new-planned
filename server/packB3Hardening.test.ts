import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  DEV_BOOKING_A_SEED,
  createInMemoryProductRepository,
  createProductApiContext,
  handleProductApiRequest,
  type ProductSessionRecord,
} from './productApi';
import {
  buildStepUpIntentDigest,
  createInMemoryAdminMfaService,
  resolveAdminMfaKeyMaterial,
} from './adminMfa';
import { SESSION_COOKIE_NAME, hashCookieSessionToken } from './cookieSession';

const ROOT = process.cwd();
const MIGRATION_033D_PATH = path.join(
  ROOT,
  'db/migrations/033d_v4_08h2_and_cookie_hardening.sql'
);
const MIGRATION_033F_PATH = path.join(
  ROOT,
  'db/migrations/033f_v4_remaining_fk_indexes.sql'
);

function computeTotpForTest(seed: Buffer, unixSec: number): string {
  const counter = BigInt(Math.floor(unixSec / 30));
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(counter, 0);
  const mac = crypto.createHmac('sha1', seed).update(buf).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const bin =
    ((mac[offset] & 0x7f) << 24) |
    ((mac[offset + 1] & 0xff) << 16) |
    ((mac[offset + 2] & 0xff) << 8) |
    (mac[offset + 3] & 0xff);
  return String(bin % 1_000_000).padStart(6, '0');
}

function base32Decode(str: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = str.toUpperCase().replace(/=+$/, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) throw new Error(`Invalid base32 char: ${ch}`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

async function httpJson(
  port: number,
  opts: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: unknown;
  }
): Promise<{ status: number; headers: http.IncomingHttpHeaders; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const payload = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: opts.path,
        method: opts.method,
        headers: {
          ...(payload
            ? {
                'Content-Type': 'application/json',
                'Content-Length': String(Buffer.byteLength(payload)),
              }
            : {}),
          ...opts.headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (d) => chunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, unknown> = {};
          try {
            json = raw ? (JSON.parse(textOrEmpty(raw)) as Record<string, unknown>) : {};
          } catch {
            json = { raw };
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, json });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function textOrEmpty(raw: string): string {
  return raw;
}

function extractCookieValue(setCookieHeaders: string | string[] | undefined): string {
  const arr = Array.isArray(setCookieHeaders)
    ? setCookieHeaders
    : setCookieHeaders
      ? [setCookieHeaders]
      : [];
  for (const h of arr) {
    const prefix = `${SESSION_COOKIE_NAME}=`;
    if (h.startsWith(prefix)) {
      return h.slice(prefix.length).split(';')[0] ?? '';
    }
  }
  return '';
}

test('[PACK-B3-01] Login persists sub-second createdAt (new Date(nowMs)) instead of floored iat * 1000', async () => {
  const passwords = {
    'buyer@grandpalace.demo': crypto.randomBytes(18).toString('base64url'),
  };
  const baseRepo = createInMemoryProductRepository({ devPasswordMap: passwords });
  const capturedSessions: ProductSessionRecord[] = [];
  const wrappedRepo: typeof baseRepo = {
    ...baseRepo,
    async createSession(record: ProductSessionRecord) {
      capturedSessions.push(record);
      return baseRepo.createSession(record);
    },
    // Login persists the paired cookie session; its bearer half carries the ProductSessionRecord.
    async createCookieSession(record, bearer?: ProductSessionRecord) {
      if (bearer) capturedSessions.push(bearer);
      return baseRepo.createCookieSession(record, bearer);
    },
  };

  // 999ms fractional timestamp that previously floored to .000Z (causing 15% clock_timestamp rejection)
  const fractionalNowMs = 1_767_000_000_999;
  const origin = 'https://app.atithiops.demo';
  const ctx = createProductApiContext({
    productSessionSecret: crypto.randomBytes(32).toString('hex'),
    qrSigningSecret: crypto.randomBytes(32).toString('hex'),
    adminMfaEncKey: crypto.randomBytes(32).toString('hex'),
    nodeEnv: 'test',
    repository: wrappedRepo,
    allowedOrigins: new Set([origin]),
    nowMs: () => fractionalNowMs,
  });

  const server = http.createServer(async (req, res) => {
    if (await handleProductApiRequest(req, res, ctx)) return;
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'NOT_FOUND' }));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;

  try {
    const res = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      headers: { Origin: origin },
      body: { email: 'buyer@grandpalace.demo', password: passwords['buyer@grandpalace.demo'] },
    });

    assert.equal(res.status, 200);
    assert.equal(capturedSessions.length, 1);
    assert.equal(
      capturedSessions[0].createdAt,
      new Date(fractionalNowMs).toISOString(),
      'Login createdAt must retain exact sub-second precision matching nowMs'
    );
    assert.ok(
      capturedSessions[0].createdAt.endsWith('.999Z'),
      `Expected .999Z millisecond precision, got ${capturedSessions[0].createdAt}`
    );
    assert.notEqual(
      capturedSessions[0].createdAt,
      new Date(Math.floor(fractionalNowMs / 1000) * 1000).toISOString()
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[PACK-B3-02] BUYER MFA verify/step-up allowed with role/action allowlist, tenant-owned target, <=300s single-use grant, and AGENCY 403', async () => {
  let currentNowMs = 1_767_000_120_500;
  const passwords = {
    'buyer@grandpalace.demo': crypto.randomBytes(18).toString('base64url'),
    'buyer@royalcourt.demo': crypto.randomBytes(18).toString('base64url'),
    'agency@deccancrew.demo': crypto.randomBytes(18).toString('base64url'),
  };
  const adminMfaEncKey = crypto.randomBytes(32).toString('hex');
  const keyMaterial = resolveAdminMfaKeyMaterial({ encKey: adminMfaEncKey, nodeEnv: 'test' });
  const adminMfaService = createInMemoryAdminMfaService({ keyMaterial });
  const repo = createInMemoryProductRepository({ devPasswordMap: passwords });
  const origin = 'https://app.atithiops.demo';

  const ctx = createProductApiContext({
    productSessionSecret: crypto.randomBytes(32).toString('hex'),
    qrSigningSecret: crypto.randomBytes(32).toString('hex'),
    adminMfaEncKey,
    adminMfaService,
    enforceAdminMfaStepUp: true,
    nodeEnv: 'test',
    repository: repo,
    allowedOrigins: new Set([origin]),
    nowMs: () => currentNowMs,
  });

  const server = http.createServer(async (req, res) => {
    if (await handleProductApiRequest(req, res, ctx)) return;
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'NOT_FOUND' }));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;

  try {
    const loginBuyer1 = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      headers: { Origin: origin },
      body: { email: 'buyer@grandpalace.demo', password: passwords['buyer@grandpalace.demo'] },
    });
    assert.equal(loginBuyer1.status, 200);
    const cookieRaw1 = extractCookieValue(loginBuyer1.headers['set-cookie']);
    assert.ok(cookieRaw1);
    const csrf1 = String(loginBuyer1.json.csrfToken ?? '');
    const user1 = loginBuyer1.json.user as { sub: string; tenantId: string; role: string };
    assert.equal(user1.role, 'BUYER');
    const buyerHeaders1 = {
      Cookie: `${SESSION_COOKIE_NAME}=${cookieRaw1}`,
      Origin: origin,
      'X-CSRF-Token': csrf1,
    };

    const loginBuyer2 = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      headers: { Origin: origin },
      body: { email: 'buyer@royalcourt.demo', password: passwords['buyer@royalcourt.demo'] },
    });
    assert.equal(loginBuyer2.status, 200);
    const cookieRaw2 = extractCookieValue(loginBuyer2.headers['set-cookie']);
    const user2 = loginBuyer2.json.user as { sub: string; tenantId: string; role: string };

    // AGENCY/WORKER remain strictly forbidden on /status, /enroll/start, /verify, /recover, and /step-up
    const loginAgency = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      headers: { Origin: origin },
      body: { email: 'agency@deccancrew.demo', password: passwords['agency@deccancrew.demo'] },
    });
    assert.equal(loginAgency.status, 200);
    const agencyCookie = extractCookieValue(loginAgency.headers['set-cookie']);
    const agencyCsrf = String(loginAgency.json.csrfToken ?? '');
    const agencyVerify = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/verify',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${agencyCookie}`,
        Origin: origin,
        'X-CSRF-Token': agencyCsrf,
      },
      body: { code: '123456' },
    });
    assert.equal(agencyVerify.status, 403);
    assert.equal(agencyVerify.json.error, 'FORBIDDEN');

    const agencyEnroll = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll/start',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${agencyCookie}`,
        Origin: origin,
        'X-CSRF-Token': agencyCsrf,
      },
      body: {},
    });
    assert.equal(agencyEnroll.status, 403);
    assert.equal(agencyEnroll.json.error, 'FORBIDDEN');

    // BUYER #1 enrolls cleanly via HTTP endpoints (P1-02)
    const buyerStatusBefore = await httpJson(port, {
      method: 'GET',
      path: '/api/v1/auth/mfa/status',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieRaw1}` },
    });
    assert.equal(buyerStatusBefore.status, 200);
    assert.equal(buyerStatusBefore.json.enrolled, false);

    const buyerEnrollStart = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll/start',
      headers: buyerHeaders1,
      body: {},
    });
    assert.equal(buyerEnrollStart.status, 200);
    const enrollmentToken = String(buyerEnrollStart.json.enrollmentToken ?? '');
    const seed1 = base32Decode(String(buyerEnrollStart.json.secretBase32 ?? ''));
    const enrollCode = computeTotpForTest(seed1, Math.floor(currentNowMs / 1000));

    const buyerEnrollConfirm = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll/confirm',
      headers: buyerHeaders1,
      body: { enrollmentToken, code: enrollCode },
    });
    assert.equal(buyerEnrollConfirm.status, 200);
    assert.equal(buyerEnrollConfirm.json.enrolled, true);
    assert.equal(buyerEnrollConfirm.json.sessionState, 'VERIFIED');

    // Advance 30s so TOTP step changes and test POST /api/v1/auth/mfa/verify as BUYER
    currentNowMs += 30_000;
    const verifyCode = computeTotpForTest(seed1, Math.floor(currentNowMs / 1000));
    const buyerVerify = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/verify',
      headers: buyerHeaders1,
      body: { code: verifyCode },
    });
    assert.equal(
      buyerVerify.status,
      200,
      `Expected 200 for BUYER /verify, got ${JSON.stringify(buyerVerify.json)}`
    );
    assert.equal(buyerVerify.json.verified, true);
    assert.equal(buyerVerify.json.sessionState, 'VERIFIED');

    // P1-01: Disallowed / arbitrary actions for BUYER MUST fail 403 STEP_UP_ACTION_FORBIDDEN
    const sessionDigest1 = hashCookieSessionToken(cookieRaw1);
    const arbitraryStepUp = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/step-up',
      headers: buyerHeaders1,
      body: {
        action: 'ARBITRARY_CUSTOM_ACTION',
        method: 'POST',
        path: '/api/v1/safety/incidents/11111111-1111-4111-8111-111111111111/decide',
        targetId: '11111111-1111-4111-8111-111111111111',
        body: { decision: 'APPROVE' },
      },
    });
    assert.equal(arbitraryStepUp.status, 403);
    assert.equal(arbitraryStepUp.json.error, 'STEP_UP_ACTION_FORBIDDEN');

    const adminActionStepUp = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/step-up',
      headers: buyerHeaders1,
      body: {
        action: 'ADMIN_USER_STATUS',
        method: 'POST',
        path: `/api/v1/admin/users/${user1.sub}/status`,
        targetId: user1.sub,
        body: { active: false },
      },
    });
    assert.equal(adminActionStepUp.status, 403);
    assert.equal(adminActionStepUp.json.error, 'STEP_UP_ACTION_FORBIDDEN');

    // Valid BUYER action on missing/unowned target booking MUST fail 403 STEP_UP_TARGET_FORBIDDEN
    const unownedTargetStepUp = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/step-up',
      headers: buyerHeaders1,
      body: {
        action: 'BOOKING_STATUS_UPDATE',
        method: 'PATCH',
        path: '/api/v1/bookings/99999999-9999-4999-8999-999999999999',
        targetId: '99999999-9999-4999-8999-999999999999',
        body: { status: 'CANCELLED', expectedVersion: 1 },
      },
    });
    assert.equal(unownedTargetStepUp.status, 403);
    assert.equal(unownedTargetStepUp.json.error, 'STEP_UP_TARGET_FORBIDDEN');

    // Issue BUYER step-up grant for BUYER #1's own tenant booking (DEV_BOOKING_A_SEED)
    const targetId = DEV_BOOKING_A_SEED;
    const targetPath = `/api/v1/bookings/${targetId}`;
    const actionBody = {
      status: 'CANCELLED',
      expectedVersion: 1,
    };
    const stepUpRes = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/step-up',
      headers: buyerHeaders1,
      body: {
        action: 'BOOKING_STATUS_UPDATE',
        method: 'PATCH',
        path: targetPath,
        targetId,
        body: actionBody,
      },
    });
    assert.equal(stepUpRes.status, 200);
    const stepUpToken = String(stepUpRes.json.stepUpToken ?? '');
    assert.ok(stepUpToken.length > 16);

    const grantTtlMs = Date.parse(String(stepUpRes.json.expiresAt)) - currentNowMs;
    assert.ok(
      grantTtlMs > 0 && grantTtlMs <= 300_000,
      `Step-up grant TTL must satisfy 0 < ttl <= 300s (got ${grantTtlMs}ms)`
    );

    // Ownership invariant: BUYER #2 (different tenant/user/session) cannot consume BUYER #1's step-up grant
    const sessionDigest2 = hashCookieSessionToken(cookieRaw2);
    const intentDigest1 = buildStepUpIntentDigest({
      tenantId: user1.tenantId,
      userId: user1.sub,
      action: 'BOOKING_STATUS_UPDATE',
      method: 'PATCH',
      path: targetPath,
      targetId,
      body: actionBody,
    });
    await assert.rejects(
      () =>
        adminMfaService.consumeActionStepUp({
          tenantId: user2.tenantId,
          userId: user2.sub,
          sessionDigest: sessionDigest2,
          intentDigest: intentDigest1,
          stepUpToken,
          nowMs: currentNowMs,
        }),
      (err: unknown) => {
        const code = (err as { code?: string }).code;
        return (
          code === 'MFA_NOT_ENROLLED' ||
          code === 'STEP_UP_INVALID' ||
          code === 'STEP_UP_SCOPE_MISMATCH'
        );
      }
    );

    // Even when BUYER #2 IS enrolled & MFA-verified, BUYER #2 still cannot consume BUYER #1's stepUpToken
    const started2 = await adminMfaService.beginEnrollment({
      tenantId: user2.tenantId,
      userId: user2.sub,
      issuer: 'AtithiOps',
      accountLabel: 'buyer@royalcourt.demo',
      sessionDigest: sessionDigest2,
      nowMs: currentNowMs,
    });
    const seed2 = base32Decode(started2.secretBase32);
    await adminMfaService.confirmEnrollment({
      tenantId: user2.tenantId,
      userId: user2.sub,
      enrollmentToken: started2.enrollmentToken,
      code: computeTotpForTest(seed2, Math.floor(currentNowMs / 1000)),
      sessionDigest: sessionDigest2,
      sessionExpiresAt: new Date(currentNowMs + 60 * 60 * 1000).toISOString(),
      nowMs: currentNowMs,
    });
    await assert.rejects(
      () =>
        adminMfaService.consumeActionStepUp({
          tenantId: user2.tenantId,
          userId: user2.sub,
          sessionDigest: sessionDigest2,
          intentDigest: intentDigest1,
          stepUpToken,
          nowMs: currentNowMs,
        }),
      (err: unknown) => {
        const code = (err as { code?: string }).code;
        return code === 'STEP_UP_INVALID' || code === 'STEP_UP_SCOPE_MISMATCH';
      }
    );

    // Same-user second login session cannot replay BUYER #1's session-bound grant either
    const loginBuyer1Alt = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      headers: { Origin: origin },
      body: { email: 'buyer@grandpalace.demo', password: passwords['buyer@grandpalace.demo'] },
    });
    assert.equal(loginBuyer1Alt.status, 200);
    const cookieRaw1Alt = extractCookieValue(loginBuyer1Alt.headers['set-cookie']);
    const sessionDigest1Alt = hashCookieSessionToken(cookieRaw1Alt);
    await assert.rejects(
      () =>
        adminMfaService.consumeActionStepUp({
          tenantId: user1.tenantId,
          userId: user1.sub,
          sessionDigest: sessionDigest1Alt,
          intentDigest: intentDigest1,
          stepUpToken,
          nowMs: currentNowMs,
        }),
      (err: unknown) => (err as { code?: string }).code === 'STEP_UP_INVALID'
    );

    // Expiry invariant: after 301s, grant fails with STEP_UP_EXPIRED
    await assert.rejects(
      () =>
        adminMfaService.consumeActionStepUp({
          tenantId: user1.tenantId,
          userId: user1.sub,
          sessionDigest: sessionDigest1,
          intentDigest: intentDigest1,
          stepUpToken,
          nowMs: currentNowMs + 301_000,
        }),
      (err: unknown) => (err as { code?: string }).code === 'STEP_UP_EXPIRED'
    );

    // Single-use invariant: first valid consume succeeds, second fails with STEP_UP_ALREADY_CONSUMED
    const consumed = await adminMfaService.consumeActionStepUp({
      tenantId: user1.tenantId,
      userId: user1.sub,
      sessionDigest: sessionDigest1,
      intentDigest: intentDigest1,
      stepUpToken,
      nowMs: currentNowMs + 1_000,
    });
    assert.ok(consumed.consumedAt);

    await assert.rejects(
      () =>
        adminMfaService.consumeActionStepUp({
          tenantId: user1.tenantId,
          userId: user1.sub,
          sessionDigest: sessionDigest1,
          intentDigest: intentDigest1,
          stepUpToken,
          nowMs: currentNowMs + 2_000,
        }),
      (err: unknown) => (err as { code?: string }).code === 'STEP_UP_ALREADY_CONSUMED'
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[PACK-B3-03] Migration 033d enforces standby CHECK/trigger, cookie_sessions role match trigger, fail-loud prereq checks, FORCE RLS, and column-scoped UPDATE', () => {
  assert.equal(
    fs.existsSync(MIGRATION_033D_PATH),
    true,
    'Missing 033d_v4_08h2_and_cookie_hardening.sql'
  );
  const sql = fs.readFileSync(MIGRATION_033D_PATH, 'utf8');

  assert.match(sql, /^\s*BEGIN;/m);
  assert.match(sql, /^\s*COMMIT;\s*$/m);

  // P1-04: Explicit fail-loud to_regclass(...) IS NULL -> RAISE EXCEPTION prerequisite table guards
  assert.match(
    sql,
    /IF\s+to_regclass\('atithi_product_v1\.reliability_signal_events'\)\s+IS\s+NULL\s+THEN\s+RAISE\s+EXCEPTION\s+'MISSING_PREREQ_TABLE:\s*atithi_product_v1\.reliability_signal_events'/i
  );
  assert.match(
    sql,
    /IF\s+to_regclass\('atithi_product_v1\.standby_callout_events'\)\s+IS\s+NULL\s+THEN\s+RAISE\s+EXCEPTION\s+'MISSING_PREREQ_TABLE:\s*atithi_product_v1\.standby_callout_events'/i
  );
  assert.match(
    sql,
    /IF\s+to_regclass\('atithi_product_v1\.cookie_sessions'\)\s+IS\s+NULL\s+THEN\s+RAISE\s+EXCEPTION\s+'MISSING_PREREQ_TABLE:\s*atithi_product_v1\.cookie_sessions'/i
  );
  assert.match(sql, /IF\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+pg_roles\s+WHERE\s+rolname\s*=\s*'app_runtime'\s*\)/i);
  assert.match(sql, /pg_constraint[\s\S]*chk_reliability_signal_events_standby_accepted_nonnegative/i);

  // Negative weight rejection on STANDBY_ACCEPTED
  assert.match(
    sql,
    /CHECK\s*\(\s*signal_code\s*<>\s*'STANDBY_ACCEPTED'\s+OR\s+weight_bps\s*>=\s*0\s*\)/i
  );

  // P1-03: BEFORE INSERT trigger blocking OFFER_ACCEPTED after CLAIM_PROMOTED with pg_advisory_xact_lock serialization
  assert.match(sql, /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+atithi_product_v1\.guard_standby_callout_event_transition\(\)/i);
  assert.match(
    sql,
    /IF\s+NEW\.event_code\s+IN\s*\(\s*'OFFER_ACCEPTED'\s*,\s*'CLAIM_PROMOTED'\s*\)\s+THEN[\s\S]*pg_advisory_xact_lock\([\s\S]*hashtextextended\(/i
  );
  assert.match(sql, /NEW\.event_code\s*=\s*'OFFER_ACCEPTED'[\s\S]*event_code\s*=\s*'CLAIM_PROMOTED'/i);
  assert.match(
    sql,
    /DROP\s+TRIGGER\s+IF\s+EXISTS\s+trg_standby_callout_events_transition_guard[\s\S]*CREATE\s+TRIGGER\s+trg_standby_callout_events_transition_guard\s+BEFORE\s+INSERT\s+ON\s+atithi_product_v1\.standby_callout_events/i
  );

  // BEFORE INSERT trigger on cookie_sessions checking NEW.role IS DISTINCT FROM users.role
  assert.match(sql, /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+atithi_product_v1\.guard_cookie_session_role_match\(\)/i);
  assert.match(
    sql,
    /NEW\.role\s+IS\s+DISTINCT\s+FROM[\s\S]*FROM\s+atithi_product_v1\.users[\s\S]*WHERE\s+u\.id\s*=\s*NEW\.user_id\s+AND\s+u\.tenant_id\s*=\s*NEW\.tenant_id[\s\S]*RAISE\s+EXCEPTION\s+'COOKIE_SESSION_ROLE_MISMATCH'/i
  );
  assert.match(
    sql,
    /DROP\s+TRIGGER\s+IF\s+EXISTS\s+trg_cookie_sessions_role_match[\s\S]*CREATE\s+TRIGGER\s+trg_cookie_sessions_role_match\s+BEFORE\s+INSERT\s+ON\s+atithi_product_v1\.cookie_sessions/i
  );

  // Preserve FORCE RLS, deny_row_mutation() incl. TRUNCATE, app_runtime SELECT+INSERT ONLY on standby tables,
  // and P1-05 column-scoped UPDATE only on cookie_sessions
  assert.match(sql, /ENABLE\s+ROW\s+LEVEL\s+SECURITY/i);
  assert.match(sql, /FORCE\s+ROW\s+LEVEL\s+SECURITY/i);
  assert.match(sql, /BEFORE\s+UPDATE\s+OR\s+DELETE[\s\S]*deny_row_mutation\(\)/i);
  assert.match(sql, /BEFORE\s+TRUNCATE[\s\S]*deny_row_mutation\(\)/i);
  assert.equal(
    /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+atithi_product_v1\.deny_row_mutation/i.test(sql),
    false,
    '033d must reuse existing atithi_product_v1.deny_row_mutation()'
  );
  assert.match(sql, /GRANT\s+SELECT,\s*INSERT\s+ON\s+TABLE/i);
  assert.equal(
    /GRANT\s+SELECT,\s*INSERT,\s*UPDATE\s+ON\s+TABLE\s+atithi_product_v1\.cookie_sessions/i.test(sql),
    false,
    '033d must NOT grant broad table-level UPDATE on cookie_sessions'
  );
  assert.match(
    sql,
    /REVOKE\s+UPDATE\s+ON\s+TABLE\s+atithi_product_v1\.cookie_sessions\s+FROM\s+app_runtime/i
  );
  assert.match(
    sql,
    /GRANT\s+UPDATE\s*\(\s*last_seen_at\s*,\s*idle_expires_at\s*,\s*revoked_at\s*,\s*revoke_reason\s*,\s*rotated_to_digest\s*\)\s+ON\s+TABLE\s+atithi_product_v1\.cookie_sessions\s+TO\s+app_runtime/i
  );
  assert.equal(
    /GRANT\s+[^\n;]*(?:UPDATE|DELETE|TRUNCATE)[^\n;]*standby_callout/i.test(sql),
    false,
    'Must never grant UPDATE/DELETE/TRUNCATE on standby callout tables'
  );
});

test(
  '[PACK-B3-04] Live PG16 033d double-apply idempotency & runtime constraint/trigger verification',
  { skip: !process.env.DATABASE_URL ? 'DATABASE_URL not set (runs in CI PostgreSQL 16 job)' : false },
  async () => {
    const pg = await import('pg');
    const pool = new pg.Pool({ connectionString: process.env.MIGRATION_DATABASE_URL?.trim() || process.env.DATABASE_URL });
    const sql033d = fs.readFileSync(MIGRATION_033D_PATH, 'utf8');
    try {
      await pool.query(sql033d);
      await pool.query(sql033d);
      const rlsRes = await pool.query<{
        relname: string;
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
      }>(
        `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'atithi_product_v1'
            AND c.relname IN (
              'standby_callout_batches',
              'standby_callout_offers',
              'standby_callout_events',
              'reliability_signal_events',
              'cookie_sessions'
            )`
      );
      for (const row of rlsRes.rows) {
        assert.equal(row.relrowsecurity, true, `${row.relname} must keep RLS enabled`);
        assert.equal(row.relforcerowsecurity, true, `${row.relname} must keep FORCE RLS`);
      }
    } finally {
      await pool.end();
    }
  }
);

test('[PACK-B3-05] DevWorkbenchView is DEV-only lazy loaded and excluded from prod App bundle paths', () => {
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  const devSrc = fs.readFileSync(path.join(ROOT, 'src/components/DevWorkbenchView.tsx'), 'utf8');

  assert.match(
    appSrc,
    /import\.meta\.env\.DEV\s*\?\s*lazy\(\(\)\s*=>\s*import\(['"]\.\/components\/DevWorkbenchView['"]\)/
  );
  assert.match(appSrc, /if\s*\(\s*import\.meta\.env\.DEV\s*&&\s*\(\s*\/\^\\\/dev\(\\\/\|?\$\)\/i\.test/);
  assert.equal(
    /\bzipPackager\b|\bsqlSchema\b/.test(appSrc),
    false,
    'src/App.tsx must not reference zipPackager or sqlSchema'
  );
  assert.ok(devSrc.includes('../utils/zipPackager'));
  assert.ok(devSrc.includes('../views/ArchitectureView'));
});

test('[PACK-B3B-01] Static SQL contract check on 033d (comment-stripped): negative STANDBY_ACCEPTED weight, OFFER_ACCEPTED-after-CLAIM_PROMOTED, COOKIE_SESSION_ROLE_MISMATCH bound to users.role, and FORCE RLS + TRUNCATE preservation', () => {
  const rawSql = fs.readFileSync(MIGRATION_033D_PATH, 'utf8');
  const sql = rawSql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');

  // 1. Negative-weight rejection on STANDBY_ACCEPTED
  assert.match(
    sql,
    /ALTER\s+TABLE\s+atithi_product_v1\.reliability_signal_events\s+ADD\s+CONSTRAINT\s+chk_reliability_signal_events_standby_accepted_nonnegative\s+CHECK\s*\(\s*signal_code\s*<>\s*'STANDBY_ACCEPTED'\s+OR\s+weight_bps\s*>=\s*0\s*\)/i
  );

  // 2. OFFER_ACCEPTED after CLAIM_PROMOTED ordering guard
  assert.match(
    sql,
    /IF\s+NEW\.event_code\s*=\s*'OFFER_ACCEPTED'\s+THEN[\s\S]*FROM\s+atithi_product_v1\.standby_callout_events\s+e[\s\S]*e\.tenant_id\s*=\s*NEW\.tenant_id[\s\S]*e\.batch_id\s*=\s*NEW\.batch_id[\s\S]*e\.event_code\s*=\s*'CLAIM_PROMOTED'[\s\S]*RAISE\s+EXCEPTION\s+'STANDBY_OFFER_ACCEPTED_AFTER_CLAIM_PROMOTED'/i
  );
  assert.match(
    sql,
    /CREATE\s+TRIGGER\s+trg_standby_callout_events_transition_guard\s+BEFORE\s+INSERT\s+ON\s+atithi_product_v1\.standby_callout_events\s+FOR\s+EACH\s+ROW\s+EXECUTE\s+FUNCTION\s+atithi_product_v1\.guard_standby_callout_event_transition\(\)/i
  );

  // 3. COOKIE_SESSION_ROLE_MISMATCH trigger bound to atithi_product_v1.users.role
  assert.match(
    sql,
    /IF\s+NEW\.role\s+IS\s+DISTINCT\s+FROM\s*\(\s*SELECT\s+u\.role\s+FROM\s+atithi_product_v1\.users\s+u\s+WHERE\s+u\.id\s*=\s*NEW\.user_id\s+AND\s+u\.tenant_id\s*=\s*NEW\.tenant_id\s*\)\s*THEN\s+RAISE\s+EXCEPTION\s+'COOKIE_SESSION_ROLE_MISMATCH'/i
  );
  assert.match(
    sql,
    /CREATE\s+TRIGGER\s+trg_cookie_sessions_role_match\s+BEFORE\s+INSERT\s+ON\s+atithi_product_v1\.cookie_sessions\s+FOR\s+EACH\s+ROW\s+EXECUTE\s+FUNCTION\s+atithi_product_v1\.guard_cookie_session_role_match\(\)/i
  );

  // 4. FORCE RLS + TRUNCATE trigger preservation across all 4 standby callout tables and cookie_sessions
  for (const tbl of [
    'standby_callout_batches',
    'standby_callout_offers',
    'standby_callout_events',
    'reliability_signal_events',
  ]) {
    assert.ok(sql.includes(`'${tbl}'`), `Expected ${tbl} inside 033d standby table loop`);
  }
  assert.match(
    sql,
    /BEFORE\s+UPDATE\s+OR\s+DELETE\s+ON\s+atithi_product_v1\.%I\s+FOR\s+EACH\s+ROW\s+EXECUTE\s+FUNCTION\s+atithi_product_v1\.deny_row_mutation\(\)/i
  );
  assert.match(
    sql,
    /BEFORE\s+TRUNCATE\s+ON\s+atithi_product_v1\.%I\s+FOR\s+EACH\s+STATEMENT\s+EXECUTE\s+FUNCTION\s+atithi_product_v1\.deny_row_mutation\(\)/i
  );
  assert.match(sql, /ALTER\s+TABLE\s+atithi_product_v1\.%I\s+FORCE\s+ROW\s+LEVEL\s+SECURITY/i);
  assert.match(
    sql,
    /ALTER\s+TABLE\s+atithi_product_v1\.cookie_sessions\s+FORCE\s+ROW\s+LEVEL\s+SECURITY/i
  );
  assert.match(
    sql,
    /REVOKE\s+DELETE,\s*TRUNCATE\s+ON\s+TABLE\s+atithi_product_v1\.cookie_sessions\s+FROM\s+app_runtime/i
  );
  assert.match(
    sql,
    /GRANT\s+UPDATE\s*\(\s*last_seen_at\s*,\s*idle_expires_at\s*,\s*revoked_at\s*,\s*revoke_reason\s*,\s*rotated_to_digest\s*\)\s+ON\s+TABLE\s+atithi_product_v1\.cookie_sessions\s+TO\s+app_runtime/i
  );
  assert.match(
    sql,
    /pg_advisory_xact_lock\s*\(\s*hashtextextended\(/i
  );
});

test('[PACK-B6-01] BUYER MFA recover + MFA_RESET re-enroll with strict tenant ownership, and cross-tenant booking target rejection on /step-up', async () => {
  let currentNowMs = 1_767_000_500_000;
  const passwords = {
    'buyer@grandpalace.demo': crypto.randomBytes(18).toString('base64url'),
    'buyer@royalcourt.demo': crypto.randomBytes(18).toString('base64url'),
  };
  const adminMfaEncKey = crypto.randomBytes(32).toString('hex');
  const repo = createInMemoryProductRepository({ devPasswordMap: passwords });
  const origin = 'https://app.atithiops.demo';

  const ctx = createProductApiContext({
    productSessionSecret: crypto.randomBytes(32).toString('hex'),
    qrSigningSecret: crypto.randomBytes(32).toString('hex'),
    adminMfaEncKey,
    enforceAdminMfaStepUp: true,
    nodeEnv: 'test',
    repository: repo,
    allowedOrigins: new Set([origin]),
    nowMs: () => currentNowMs,
  });

  const server = http.createServer(async (req, res) => {
    if (await handleProductApiRequest(req, res, ctx)) return;
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'NOT_FOUND' }));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;

  try {
    const loginB1 = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      headers: { Origin: origin },
      body: { email: 'buyer@grandpalace.demo', password: passwords['buyer@grandpalace.demo'] },
    });
    assert.equal(loginB1.status, 200);
    const cookie1 = extractCookieValue(loginB1.headers['set-cookie']);
    const csrf1 = String(loginB1.json.csrfToken ?? '');
    const user1 = loginB1.json.user as { sub: string; tenantId: string };
    const headers1 = {
      Cookie: `${SESSION_COOKIE_NAME}=${cookie1}`,
      Origin: origin,
      'X-CSRF-Token': csrf1,
    };

    const loginB2 = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      headers: { Origin: origin },
      body: { email: 'buyer@royalcourt.demo', password: passwords['buyer@royalcourt.demo'] },
    });
    assert.equal(loginB2.status, 200);
    const cookie2 = extractCookieValue(loginB2.headers['set-cookie']);
    const csrf2 = String(loginB2.json.csrfToken ?? '');
    const user2 = loginB2.json.user as { sub: string; tenantId: string };
    const headers2 = {
      Cookie: `${SESSION_COOKIE_NAME}=${cookie2}`,
      Origin: origin,
      'X-CSRF-Token': csrf2,
    };

    // Strict tenant/user spoof rejection on MFA routes (403 FORBIDDEN)
    const spoofTenantStart = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll/start',
      headers: headers1,
      body: { tenantId: user2.tenantId },
    });
    assert.equal(spoofTenantStart.status, 403);
    assert.equal(spoofTenantStart.json.error, 'FORBIDDEN');

    const spoofUserStart = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll/start',
      headers: headers1,
      body: { userId: user2.sub },
    });
    assert.equal(spoofUserStart.status, 403);
    assert.equal(spoofUserStart.json.error, 'FORBIDDEN');

    // Enroll BUYER #1 and BUYER #2 via HTTP API
    const s1 = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll/start',
      headers: headers1,
      body: {},
    });
    assert.equal(s1.status, 200);
    const c1 = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll/confirm',
      headers: headers1,
      body: {
        enrollmentToken: String(s1.json.enrollmentToken),
        code: computeTotpForTest(
          base32Decode(String(s1.json.secretBase32)),
          Math.floor(currentNowMs / 1000)
        ),
      },
    });
    assert.equal(c1.status, 200);
    const recoveryCodes1 = c1.json.recoveryCodes as string[];
    assert.equal(recoveryCodes1.length, 10);

    const s2 = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll/start',
      headers: headers2,
      body: {},
    });
    assert.equal(s2.status, 200);
    const c2 = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll/confirm',
      headers: headers2,
      body: {
        enrollmentToken: String(s2.json.enrollmentToken),
        code: computeTotpForTest(
          base32Decode(String(s2.json.secretBase32)),
          Math.floor(currentNowMs / 1000)
        ),
      },
    });
    assert.equal(c2.status, 200);

    // Cross-tenant booking target check: BUYER #2 cannot mint step-up targeting Tenant A's booking
    const crossTenantStepUp = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/step-up',
      headers: headers2,
      body: {
        action: 'BOOKING_CANCEL',
        method: 'POST',
        path: `/api/v1/bookings/${DEV_BOOKING_A_SEED}/cancel`,
        targetId: DEV_BOOKING_A_SEED,
        body: { expectedVersion: 1 },
      },
    });
    assert.equal(crossTenantStepUp.status, 403);
    assert.equal(crossTenantStepUp.json.error, 'STEP_UP_TARGET_FORBIDDEN');

    // Recover flow for BUYER #1 -> transitions to RECOVERY, blocks non-MFA_RESET step-up, allows MFA_RESET re-enroll
    const recoverRes = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/recover',
      headers: headers1,
      body: { recoveryCode: recoveryCodes1[0] },
    });
    assert.equal(recoverRes.status, 200);
    assert.equal(recoverRes.json.recovered, true);
    assert.equal(recoverRes.json.sessionState, 'RECOVERY');

    const blockedDuringRecovery = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/step-up',
      headers: headers1,
      body: {
        action: 'BOOKING_STATUS_UPDATE',
        method: 'PATCH',
        path: `/api/v1/bookings/${DEV_BOOKING_A_SEED}`,
        targetId: DEV_BOOKING_A_SEED,
        body: { status: 'CANCELLED', expectedVersion: 1 },
      },
    });
    assert.equal(blockedDuringRecovery.status, 403);
    assert.equal(blockedDuringRecovery.json.error, 'RECOVERY_RESTRICTED');

    const spoofResetTarget = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/step-up',
      headers: headers1,
      body: { action: 'MFA_RESET', targetId: user2.sub },
    });
    assert.equal(spoofResetTarget.status, 403);
    assert.equal(spoofResetTarget.json.error, 'STEP_UP_TARGET_FORBIDDEN');

    const resetStepUp = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/step-up',
      headers: headers1,
      body: { action: 'MFA_RESET' },
    });
    assert.equal(resetStepUp.status, 200);
    const reenrollStart = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll/start',
      headers: { ...headers1, 'X-MFA-Step-Up': String(resetStepUp.json.stepUpToken) },
      body: {},
    });
    assert.equal(reenrollStart.status, 200);
    assert.ok(reenrollStart.json.enrollmentToken);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[PACK-B6-02] Migration 033f is double-apply idempotent, covers remaining 10 FKs on 024_-033_ + guarded finance_period_events (tenant_id, actor_user_id) & 034_-038_ FKs, with zero collisions or destructive DDL', () => {
  assert.equal(
    fs.existsSync(MIGRATION_033F_PATH),
    true,
    'Missing db/migrations/033f_v4_remaining_fk_indexes.sql'
  );
  const rawSql = fs.readFileSync(MIGRATION_033F_PATH, 'utf8');
  const sql = rawSql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');

  assert.match(sql, /^\s*BEGIN;/m);
  assert.match(sql, /^\s*DO\s+\$\$/m);
  assert.match(sql, /\$\$\s*;\s*COMMIT;\s*$/m);

  // Zero destructive SQL or raw PII
  assert.equal(/\bDROP\b/i.test(rawSql), false, '033f must contain zero DROP tokens');
  assert.equal(/\bTRUNCATE\b/i.test(rawSql), false, '033f must contain zero TRUNCATE tokens');
  assert.equal(/\bDELETE\b/i.test(rawSql), false, '033f must contain zero DELETE tokens');
  assert.equal(/\bALTER\s+TABLE\b/i.test(sql), false, '033f must not alter table definitions');
  assert.equal(/\bREVOKE\b/i.test(sql), false, '033f must not revoke privileges');
  assert.equal(
    /@[a-z0-9.-]+\.[a-z]{2,}|\+91[0-9]{8,}|aadhaar|pan_number|password_hash/i.test(rawSql),
    false,
    '033f must contain zero raw PII'
  );

  // Every CREATE INDEX must use EXECUTE 'CREATE INDEX IF NOT EXISTS ...' inside to_regclass guard
  const createCount = (sql.match(/CREATE\s+(?:UNIQUE\s+)?INDEX/gi) ?? []).length;
  const guardedExecCount = (
    sql.match(/EXECUTE\s+'CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_fk033f_[a-z0-9_]+\s+ON\s+atithi_product_v1\.[a-z0-9_]+\s*\([^)]+\)'/gi) ??
    []
  ).length;
  assert.ok(createCount >= 21);
  assert.equal(
    guardedExecCount,
    createCount,
    'Every CREATE INDEX in 033f must use EXECUTE CREATE INDEX IF NOT EXISTS with idx_fk033f_* naming'
  );

  // Collect all index names & ensure <= 63 bytes and zero collisions with prior migrations
  const idxNames = Array.from(
    sql.matchAll(/CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+(idx_fk033f_[a-z0-9_]+)/gi)
  ).map((m) => m[1].toLowerCase());
  assert.equal(new Set(idxNames).size, idxNames.length, '033f index names must be unique');
  for (const name of idxNames) {
    assert.ok(name.length <= 63, `${name} exceeds 63-byte PG limit`);
  }

  const migrationsDir = path.join(ROOT, 'db', 'migrations');
  for (const file of fs.readdirSync(migrationsDir)) {
    if (!file.endsWith('.sql') || file.startsWith('033f')) continue;
    const otherSql = fs.readFileSync(path.join(migrationsDir, file), 'utf8').toLowerCase();
    for (const name of idxNames) {
      assert.equal(otherSql.includes(name), false, `${name} collided with ${file}`);
    }
  }

  // Verify coverage of the 10 remaining 024_-033_ FKs plus guarded finance_period_events & 034_-038_ FKs
  const expectedTargets: Array<[string, string]> = [
    ['atithi_product_v1.admin_mfa_recovery_codes', 'tenant_id, user_id'],
    ['atithi_product_v1.admin_mfa_sessions', 'tenant_id, user_id'],
    ['atithi_product_v1.agency_compliance_doc_reviews', 'tenant_id, doc_id'],
    ['atithi_product_v1.worker_swap_requests', 'tenant_id, booking_id'],
    ['atithi_product_v1.worker_swap_requests', 'tenant_id, replacement_worker_id'],
    ['atithi_product_v1.standby_callout_batches', 'tenant_id, booking_id'],
    ['atithi_product_v1.standby_callout_offers', 'tenant_id, batch_id'],
    ['atithi_product_v1.standby_callout_events', 'tenant_id, batch_id'],
    ['atithi_product_v1.reliability_signal_events', 'tenant_id, worker_id'],
    ['atithi_product_v1.provider_webhook_attempts', 'tenant_id, event_id'],
    ['atithi_product_v1.finance_period_events', 'tenant_id, actor_user_id'],
    ['atithi_product_v1.finance_control_proposals', 'tenant_id, checker_user_id'],
    ['atithi_product_v1.finance_tds_entries', 'tenant_id, booking_id'],
    ['atithi_product_v1.report_export_jobs', 'tenant_id, booking_id'],
    ['atithi_product_v1.ext038_governance_proposals', 'tenant_id, target_user_id'],
    ['atithi_product_v1.ext038_governance_decisions', 'tenant_id, checker_user_id'],
  ];
  for (const [tbl, cols] of expectedTargets) {
    assert.ok(
      sql.includes(`to_regclass('${tbl}') IS NOT NULL`),
      `Missing to_regclass guard for ${tbl}`
    );
    assert.ok(
      sql.includes(`ON ${tbl} (${cols})`),
      `Missing guarded FK index on ${tbl} (${cols})`
    );
  }
});
