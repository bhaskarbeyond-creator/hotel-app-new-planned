import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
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

test('[PACK-B3-02] BUYER MFA step-up verify/issue allowed with strict ownership, <=300s single-use grant, and ADMIN-only enroll/reset', async () => {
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

    // AGENCY/WORKER remain strictly forbidden on /verify and /step-up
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

    // BUYER remains forbidden on ADMIN-only enroll/status/recover & MFA_RESET step-up
    const buyerStatus = await httpJson(port, {
      method: 'GET',
      path: '/api/v1/auth/mfa/status',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${cookieRaw1}` },
    });
    assert.equal(buyerStatus.status, 403);
    assert.equal(buyerStatus.json.error, 'FORBIDDEN');

    const buyerEnroll = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll/start',
      headers: buyerHeaders1,
      body: {},
    });
    assert.equal(buyerEnroll.status, 403);
    assert.equal(buyerEnroll.json.error, 'FORBIDDEN');

    const buyerResetStepUp = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/step-up',
      headers: buyerHeaders1,
      body: { action: 'MFA_RESET' },
    });
    assert.equal(buyerResetStepUp.status, 403);
    assert.equal(buyerResetStepUp.json.error, 'FORBIDDEN');

    // Pre-enroll BUYER #1 in adminMfaService, then test live BUYER /verify and /step-up endpoints
    const sessionDigest1 = hashCookieSessionToken(cookieRaw1);
    const started = await adminMfaService.beginEnrollment({
      tenantId: user1.tenantId,
      userId: user1.sub,
      issuer: 'AtithiOps',
      accountLabel: 'buyer@grandpalace.demo',
      sessionDigest: sessionDigest1,
      nowMs: currentNowMs,
    });
    const seed1 = base32Decode(started.secretBase32);
    const enrollCode = computeTotpForTest(seed1, Math.floor(currentNowMs / 1000));
    await adminMfaService.confirmEnrollment({
      tenantId: user1.tenantId,
      userId: user1.sub,
      enrollmentToken: started.enrollmentToken,
      code: enrollCode,
      sessionDigest: sessionDigest1,
      sessionExpiresAt: new Date(currentNowMs + 60 * 60 * 1000).toISOString(),
      nowMs: currentNowMs,
    });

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

    // Issue BUYER step-up grant for a safety/approval action
    const targetPath = '/api/v1/safety/incidents/11111111-1111-4111-8111-111111111111/decide';
    const targetId = '11111111-1111-4111-8111-111111111111';
    const actionBody = {
      decision: 'APPROVE',
      expectedRowVersion: 1,
      reason: 'Verified safety sign-off',
    };
    const stepUpRes = await httpJson(port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/step-up',
      headers: buyerHeaders1,
      body: {
        action: 'SAFETY_SOS_DECIDE',
        method: 'POST',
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
      action: 'SAFETY_SOS_DECIDE',
      method: 'POST',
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

test('[PACK-B3-03] Migration 033d enforces standby CHECK/trigger, cookie_sessions role match trigger, idempotency, FORCE RLS, and deny_row_mutation()', () => {
  assert.equal(
    fs.existsSync(MIGRATION_033D_PATH),
    true,
    'Missing 033d_v4_08h2_and_cookie_hardening.sql'
  );
  const sql = fs.readFileSync(MIGRATION_033D_PATH, 'utf8');

  assert.match(sql, /^\s*BEGIN;/m);
  assert.match(sql, /^\s*COMMIT;\s*$/m);

  // Double-apply idempotency & to_regclass safety guards
  assert.match(sql, /to_regclass\('atithi_product_v1\.reliability_signal_events'\)\s+IS\s+NOT\s+NULL/i);
  assert.match(sql, /to_regclass\('atithi_product_v1\.standby_callout_events'\)\s+IS\s+NOT\s+NULL/i);
  assert.match(sql, /to_regclass\('atithi_product_v1\.cookie_sessions'\)\s+IS\s+NOT\s+NULL/i);
  assert.match(sql, /IF\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+pg_roles\s+WHERE\s+rolname\s*=\s*'app_runtime'\s*\)/i);
  assert.match(sql, /pg_constraint[\s\S]*chk_reliability_signal_events_standby_accepted_nonnegative/i);

  // Negative weight rejection on STANDBY_ACCEPTED
  assert.match(
    sql,
    /CHECK\s*\(\s*signal_code\s*<>\s*'STANDBY_ACCEPTED'\s+OR\s+weight_bps\s*>=\s*0\s*\)/i
  );

  // BEFORE INSERT trigger blocking OFFER_ACCEPTED after CLAIM_PROMOTED
  assert.match(sql, /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+atithi_product_v1\.guard_standby_callout_event_transition\(\)/i);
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

  // Preserve FORCE RLS, deny_row_mutation() incl. TRUNCATE, and app_runtime SELECT+INSERT ONLY on standby tables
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
    /GRANT\s+[^\n;]*(?:UPDATE|DELETE|TRUNCATE)[^\n;]*standby_callout/i.test(sql),
    false,
    'Must never grant UPDATE/DELETE/TRUNCATE on standby callout tables'
  );
});

test(
  '[PACK-B3-04] Live PG16 033d double-apply idempotency & runtime constraint/trigger verification',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const pg = await import('pg');
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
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
});
