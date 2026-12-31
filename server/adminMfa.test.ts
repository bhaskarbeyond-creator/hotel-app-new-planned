import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import {
  MFA_LOCKOUT_SEC,
  MFA_MAX_FAILED_ATTEMPTS,
  MFA_RESET_PATH,
  RECOVERY_CODE_COUNT,
  STEP_UP_TTL_SEC,
  AdminMfaError,
  base32Decode,
  buildStepUpIntentDigest,
  computeStepUpBodyDigest,
  createInMemoryAdminMfaService,
  createPgAdminMfaService,
  decryptMfaSeed,
  encryptMfaSeed,
  generateHotpCode,
  generateTotpCode,
  hashOpaqueToken,
  resolveAdminMfaKeyMaterial,
} from './adminMfa';
import type { QueryablePool } from './db';
import { SESSION_COOKIE_NAME } from './cookieSession';
import {
  createInMemoryProductRepository,
  createProductApiContext,
  handleProductApiRequest,
} from './productApi';
import { handleWaveCRequest } from './waveCApi';
import { handleWaveIRequest } from './waveIApi';
import { handleWaveURequest } from './waveUApi';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const ADMIN_A = 'aaaaaaaa-0001-4111-8111-111111111101';
const ADMIN_B = 'bbbbbbbb-0001-4111-8111-111111111102';
const SESSION_A = hashOpaqueToken('raw-session-token-a');
const SESSION_B = hashOpaqueToken('raw-session-token-b');

function makeKeyMaterial() {
  return resolveAdminMfaKeyMaterial({
    encKey: crypto.randomBytes(32).toString('hex'),
    nodeEnv: 'production',
  });
}

test('[V4-08A.3-00] RFC-6238 SHA-1 vectors, key resolution fail-closed in production, and AES-256-GCM AAD binding', () => {
  // RFC 6238 Appendix B test seed ("12345678901234567890") — truncated to 6 digits
  const rfcSeed = Buffer.from('12345678901234567890', 'ascii');
  assert.equal(generateHotpCode(rfcSeed, Math.floor(59 / 30), 6), '287082');
  assert.equal(generateHotpCode(rfcSeed, Math.floor(1111111109 / 30), 6), '081804');
  assert.equal(generateHotpCode(rfcSeed, Math.floor(1234567890 / 30), 6), '005924');
  assert.equal(generateHotpCode(rfcSeed, Math.floor(2000000000 / 30), 6), '279037');

  // Production MUST fail closed without ADMIN_MFA_ENC_KEY even if PRODUCT_SESSION_SECRET is set
  assert.throws(
    () =>
      resolveAdminMfaKeyMaterial({
        encKey: '',
        productSessionSecret: crypto.randomBytes(32).toString('hex'),
        nodeEnv: 'production',
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'ADMIN_MFA_KEY_REQUIRED'
  );

  // Invalid length key rejected
  assert.throws(
    () => resolveAdminMfaKeyMaterial({ encKey: 'deadbeef', nodeEnv: 'production' }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'ADMIN_MFA_KEY_INVALID'
  );

  // Non-production deterministic derivation from PRODUCT_SESSION_SECRET works
  const devSecret = crypto.randomBytes(32).toString('hex');
  const dev1 = resolveAdminMfaKeyMaterial({ encKey: '', productSessionSecret: devSecret, nodeEnv: 'development' });
  const dev2 = resolveAdminMfaKeyMaterial({ encKey: '', productSessionSecret: devSecret, nodeEnv: 'development' });
  assert.deepEqual(dev1.encKey, dev2.encKey);
  assert.notDeepEqual(dev1.encKey, dev1.digestKey, 'encKey and digestKey must be domain-separated');

  // AES-256-GCM uses random 96-bit nonces and enforces tenant+user+keyVersion AAD
  const seed = crypto.randomBytes(20);
  const ct1 = encryptMfaSeed(seed, { tenantId: TENANT_A, userId: ADMIN_A, keyMaterial: dev1 });
  const ct2 = encryptMfaSeed(seed, { tenantId: TENANT_A, userId: ADMIN_A, keyMaterial: dev1 });
  assert.notDeepEqual(ct1, ct2, 'Each encryption must use a fresh random 96-bit nonce');
  assert.deepEqual(
    decryptMfaSeed(ct1, { tenantId: TENANT_A, userId: ADMIN_A, keyVersion: 1, keyMaterial: dev1 }),
    seed
  );
  assert.throws(() =>
    decryptMfaSeed(ct1, { tenantId: TENANT_B, userId: ADMIN_A, keyVersion: 1, keyMaterial: dev1 })
  );
  assert.throws(() =>
    decryptMfaSeed(ct1, { tenantId: TENANT_A, userId: ADMIN_B, keyVersion: 1, keyMaterial: dev1 })
  );
});

test('[MFA-N01] TOTP strictly rejects same-step and older-step replays within the ±1 window', async () => {
  const keyMaterial = makeKeyMaterial();
  const svc = createInMemoryAdminMfaService({ keyMaterial });
  const t0 = Date.UTC(2026, 11, 28, 12, 0, 0);

  const enrolled = await svc.beginEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    issuer: 'AtithiOps',
    accountLabel: 'admin@atithiops.demo',
    nowMs: t0,
  });
  const seed = base32Decode(enrolled.secretBase32);
  const enrollCode = generateTotpCode(seed, t0);
  await svc.confirmEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    enrollmentToken: enrolled.enrollmentToken,
    code: enrollCode,
    sessionDigest: SESSION_A,
    sessionExpiresAt: new Date(t0 + 8 * 3600_000).toISOString(),
    nowMs: t0,
  });

  // Exact replay of enrollment code in the same 30s step MUST fail
  await assert.rejects(
    () => svc.verifyTotp({ tenantId: TENANT_A, userId: ADMIN_A, code: enrollCode, nowMs: t0 + 10_000 }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'MFA_CODE_REPLAY'
  );

  // Advance +30s: accept next step
  const t1 = t0 + 30_000;
  const code1 = generateTotpCode(seed, t1);
  const ok1 = await svc.verifyTotp({ tenantId: TENANT_A, userId: ADMIN_A, code: code1, nowMs: t1 });
  assert.equal(ok1.matchedStep, Math.floor(t1 / 30_000));

  // Exact replay of code1 fails
  await assert.rejects(
    () => svc.verifyTotp({ tenantId: TENANT_A, userId: ADMIN_A, code: code1, nowMs: t1 + 5_000 }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'MFA_CODE_REPLAY'
  );

  // Advance +30s to t2: submitting code1 (valid in -1 window, but step <= lastStep) MUST still fail as replay
  const t2 = t0 + 60_000;
  await assert.rejects(
    () => svc.verifyTotp({ tenantId: TENANT_A, userId: ADMIN_A, code: code1, nowMs: t2 }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'MFA_CODE_REPLAY'
  );

  // Submitting current code2 succeeds
  const code2 = generateTotpCode(seed, t2);
  const ok2 = await svc.verifyTotp({ tenantId: TENANT_A, userId: ADMIN_A, code: code2, nowMs: t2 });
  assert.equal(ok2.matchedStep, Math.floor(t2 / 30_000));
});

test('[MFA-N02] Concurrent recovery code redemption permits strictly single use', async () => {
  const keyMaterial = makeKeyMaterial();
  const svc = createInMemoryAdminMfaService({ keyMaterial });
  const t0 = Date.UTC(2026, 11, 28, 12, 0, 0);

  const enrolled = await svc.beginEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    issuer: 'AtithiOps',
    accountLabel: 'admin@atithiops.demo',
    nowMs: t0,
  });
  const seed = base32Decode(enrolled.secretBase32);
  const confirmed = await svc.confirmEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    enrollmentToken: enrolled.enrollmentToken,
    code: generateTotpCode(seed, t0),
    nowMs: t0,
  });

  assert.equal(confirmed.recoveryCodes.length, RECOVERY_CODE_COUNT);
  const codeToRedeem = confirmed.recoveryCodes[0];
  // 128-bit entropy = 32 hex chars when hyphens stripped
  assert.match(codeToRedeem.replace(/-/g, ''), /^[0-9a-f]{32}$/);

  const results = await Promise.allSettled([
    svc.redeemRecoveryCode({ tenantId: TENANT_A, userId: ADMIN_A, rawCode: codeToRedeem, nowMs: t0 + 1000 }),
    svc.redeemRecoveryCode({ tenantId: TENANT_A, userId: ADMIN_A, rawCode: codeToRedeem, nowMs: t0 + 1000 }),
    svc.redeemRecoveryCode({ tenantId: TENANT_A, userId: ADMIN_A, rawCode: codeToRedeem, nowMs: t0 + 1000 }),
  ]);

  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1, 'Exactly one concurrent redemption may succeed');
  assert.equal(rejected.length, 2);
  for (const r of rejected) {
    assert.ok(r.reason instanceof AdminMfaError && r.reason.code === 'RECOVERY_CODE_INVALID');
  }
  assert.equal((fulfilled[0] as PromiseFulfilledResult<{ remainingCodes: number }>).value.remainingCodes, 9);

  // Another user/tenant cannot redeem ADMIN_A's unused recovery code
  await assert.rejects(
    () => svc.redeemRecoveryCode({ tenantId: TENANT_B, userId: ADMIN_A, rawCode: confirmed.recoveryCodes[1], nowMs: t0 + 2000 }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'MFA_NOT_ENROLLED'
  );
});

test('[MFA-N03] Five consecutive failures trigger durable 15-minute lockout across service restarts', async () => {
  const keyMaterial = makeKeyMaterial();
  const svc1 = createInMemoryAdminMfaService({ keyMaterial });
  const t0 = Date.UTC(2026, 11, 28, 12, 0, 0);

  const enrolled = await svc1.beginEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    issuer: 'AtithiOps',
    accountLabel: 'admin@atithiops.demo',
    nowMs: t0,
  });
  const seed = base32Decode(enrolled.secretBase32);
  const confirmed = await svc1.confirmEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    enrollmentToken: enrolled.enrollmentToken,
    code: generateTotpCode(seed, t0),
    nowMs: t0,
  });

  // First 4 bad codes fail with MFA_CODE_INVALID (not yet locked)
  for (let i = 1; i < MFA_MAX_FAILED_ATTEMPTS; i += 1) {
    await assert.rejects(
      () => svc1.verifyTotp({ tenantId: TENANT_A, userId: ADMIN_A, code: '000000', nowMs: t0 + 30_000 }),
      (err: unknown) => err instanceof AdminMfaError && err.code === 'MFA_CODE_INVALID'
    );
  }

  // 5th bad code triggers 15-min lockout (423 MFA_LOCKED)
  const lockStart = t0 + 30_000;
  await assert.rejects(
    () => svc1.verifyTotp({ tenantId: TENANT_A, userId: ADMIN_A, code: '000000', nowMs: lockStart }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'MFA_LOCKED' && err.status === 423
  );

  // Rehydrate fresh instance from exported durable snapshot (simulates server restart)
  const svc2 = createInMemoryAdminMfaService({
    keyMaterial,
    initialSnapshot: svc1.exportSnapshot(),
  });

  // Valid TOTP AND valid recovery code are both blocked during lockout
  const validDuringLock = generateTotpCode(seed, lockStart + 60_000);
  await assert.rejects(
    () => svc2.verifyTotp({ tenantId: TENANT_A, userId: ADMIN_A, code: validDuringLock, nowMs: lockStart + 60_000 }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'MFA_LOCKED'
  );
  await assert.rejects(
    () => svc2.redeemRecoveryCode({ tenantId: TENANT_A, userId: ADMIN_A, rawCode: confirmed.recoveryCodes[0], nowMs: lockStart + 60_000 }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'MFA_LOCKED'
  );

  // Immediately after 15-minute lockout expires, valid TOTP succeeds and resets counter
  const afterLock = lockStart + MFA_LOCKOUT_SEC * 1000;
  const ok = await svc2.verifyTotp({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    code: generateTotpCode(seed, afterLock),
    nowMs: afterLock,
  });
  assert.ok(ok.verifiedAt);
  const snapAfter = svc2.exportSnapshot().mfa[0];
  assert.equal(snapAfter.failedAttempts, 0);
  assert.equal(snapAfter.lockedUntil, null);
});

test('[MFA-N04] Step-up grant rejects expired (+300s), wrong-intent, cross-session, cross-tenant, cross-user, and replayed tokens', async () => {
  const keyMaterial = makeKeyMaterial();
  const svc = createInMemoryAdminMfaService({ keyMaterial });
  const t0 = Date.UTC(2026, 11, 28, 12, 0, 0);

  const enrolled = await svc.beginEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    issuer: 'AtithiOps',
    accountLabel: 'admin@atithiops.demo',
    nowMs: t0,
  });
  const seed = base32Decode(enrolled.secretBase32);
  await svc.confirmEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    enrollmentToken: enrolled.enrollmentToken,
    code: generateTotpCode(seed, t0),
    sessionDigest: SESSION_A,
    sessionExpiresAt: new Date(t0 + 8 * 3600_000).toISOString(),
    nowMs: t0,
  });

  const intentPromote = buildStepUpIntentDigest({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    action: 'UPDATE_USER_ROLE',
    method: 'POST',
    path: '/api/v1/admin/users/target-1/role',
    targetId: 'target-1',
    body: {},
  });
  const intentOther = buildStepUpIntentDigest({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    action: 'UPDATE_USER_ROLE',
    method: 'POST',
    path: '/api/v1/admin/users/target-2/role',
    targetId: 'target-2',
    body: {},
  });

  const grant1 = await svc.issueActionStepUp({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    sessionDigest: SESSION_A,
    intentDigest: intentPromote,
    nowMs: t0,
  });

  // Wrong intent rejected
  await assert.rejects(
    () =>
      svc.consumeActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_A,
        sessionDigest: SESSION_A,
        intentDigest: intentOther,
        stepUpToken: grant1.stepUpToken,
        nowMs: t0 + 1000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'STEP_UP_INTENT_MISMATCH'
  );

  // Cross-session without MFA session state fails closed with STEP_UP_INVALID
  await assert.rejects(
    () =>
      svc.consumeActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_A,
        sessionDigest: SESSION_B,
        intentDigest: intentPromote,
        stepUpToken: grant1.stepUpToken,
        nowMs: t0 + 1000,
      }),
    (err: unknown) =>
      err instanceof AdminMfaError &&
      err.code === 'STEP_UP_INVALID' &&
      err.status === 403 &&
      err.message === 'MFA session state missing'
  );

  // Even with a valid verified SESSION_B for ADMIN_A, grant1 bound to SESSION_A rejects with STEP_UP_SESSION_MISMATCH
  await svc.verifyTotp({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    code: generateTotpCode(seed, t0 + 30_000),
    sessionDigest: SESSION_B,
    sessionExpiresAt: new Date(t0 + 8 * 3600_000).toISOString(),
    nowMs: t0 + 30_000,
  });
  await assert.rejects(
    () =>
      svc.consumeActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_A,
        sessionDigest: SESSION_B,
        intentDigest: intentPromote,
        stepUpToken: grant1.stepUpToken,
        nowMs: t0 + 31_000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'STEP_UP_SESSION_MISMATCH'
  );

  // Cross-tenant / cross-user rejected (P1-4 checks mfaRec.enabledAt before grant lookup, failing closed with MFA_NOT_ENROLLED)
  await assert.rejects(
    () =>
      svc.consumeActionStepUp({
        tenantId: TENANT_B,
        userId: ADMIN_A,
        sessionDigest: SESSION_A,
        intentDigest: intentPromote,
        stepUpToken: grant1.stepUpToken,
        nowMs: t0 + 1000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'MFA_NOT_ENROLLED' && err.status === 403
  );
  await assert.rejects(
    () =>
      svc.consumeActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_B,
        sessionDigest: SESSION_A,
        intentDigest: intentPromote,
        stepUpToken: grant1.stepUpToken,
        nowMs: t0 + 1000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'MFA_NOT_ENROLLED' && err.status === 403
  );

  // Even when ADMIN_B is actively enrolled in TENANT_A, ADMIN_A's grant MUST still reject with STEP_UP_INVALID
  const enrolledB = await svc.beginEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_B,
    issuer: 'AtithiOps',
    accountLabel: 'admin-b@atithiops.demo',
    nowMs: t0,
  });
  await svc.confirmEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_B,
    enrollmentToken: enrolledB.enrollmentToken,
    code: generateTotpCode(base32Decode(enrolledB.secretBase32), t0),
    nowMs: t0,
  });
  await assert.rejects(
    () =>
      svc.consumeActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_B,
        sessionDigest: SESSION_A,
        intentDigest: intentPromote,
        stepUpToken: grant1.stepUpToken,
        nowMs: t0 + 1000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'STEP_UP_INVALID' && err.status === 403
  );

  // Valid single consumption succeeds
  const consumed = await svc.consumeActionStepUp({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    sessionDigest: SESSION_A,
    intentDigest: intentPromote,
    stepUpToken: grant1.stepUpToken,
    nowMs: t0 + 5_000,
  });
  assert.ok(consumed.consumedAt);

  // Replay rejected
  await assert.rejects(
    () =>
      svc.consumeActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_A,
        sessionDigest: SESSION_A,
        intentDigest: intentPromote,
        stepUpToken: grant1.stepUpToken,
        nowMs: t0 + 6_000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'STEP_UP_ALREADY_CONSUMED'
  );

  // Expired (+300s) rejected
  const grant2 = await svc.issueActionStepUp({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    sessionDigest: SESSION_A,
    intentDigest: intentPromote,
    nowMs: t0,
  });
  await assert.rejects(
    () =>
      svc.consumeActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_A,
        sessionDigest: SESSION_A,
        intentDigest: intentPromote,
        stepUpToken: grant2.stepUpToken,
        nowMs: t0 + STEP_UP_TTL_SEC * 1000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'STEP_UP_EXPIRED'
  );
});

test('[MFA-N05] Zero plaintext seed, recovery code, or raw step-up token leaks in stored records or error messages', async () => {
  const keyMaterial = makeKeyMaterial();
  const svc = createInMemoryAdminMfaService({ keyMaterial });
  const t0 = Date.UTC(2026, 11, 28, 12, 0, 0);

  const enrolled = await svc.beginEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    issuer: 'AtithiOps',
    accountLabel: 'admin@atithiops.demo',
    nowMs: t0,
  });
  const seed = base32Decode(enrolled.secretBase32);
  const confirmed = await svc.confirmEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    enrollmentToken: enrolled.enrollmentToken,
    code: generateTotpCode(seed, t0),
    sessionDigest: SESSION_A,
    sessionExpiresAt: new Date(t0 + 8 * 3600_000).toISOString(),
    nowMs: t0,
  });
  const intent = buildStepUpIntentDigest({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    action: 'REVOKE_ALL_SESSIONS',
    method: 'POST',
    path: '/api/v1/admin/users/target-1/sessions/revoke',
    targetId: 'target-1',
    body: {},
  });
  const grant = await svc.issueActionStepUp({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    sessionDigest: SESSION_A,
    intentDigest: intent,
    nowMs: t0,
  });

  const snapshot = svc.exportSnapshot();
  const serialized = JSON.stringify({
    ...snapshot,
    mfa: snapshot.mfa.map((r) => ({ ...r, encryptedSeed: r.encryptedSeed.toString('hex') })),
  });

  assert.equal(serialized.includes(enrolled.secretBase32), false, 'Base32 seed must never be persisted');
  assert.equal(serialized.includes(seed.toString('hex')), false, 'Raw hex seed must never be persisted');
  assert.equal(serialized.includes(enrolled.enrollmentToken), false, 'Raw enrollment token must never be persisted');
  assert.equal(serialized.includes(grant.stepUpToken), false, 'Raw step-up token must never be persisted');
  for (const code of confirmed.recoveryCodes) {
    assert.equal(serialized.includes(code), false, 'Formatted recovery code must never be persisted');
    assert.equal(serialized.includes(code.replace(/-/g, '')), false, 'Unformatted recovery code must never be persisted');
  }
  for (const rc of snapshot.recoveryCodes) {
    assert.match(rc.codeDigest, /^[0-9a-f]{64}$/);
  }
  for (const su of snapshot.stepUpGrants) {
    assert.match(su.tokenDigest, /^[0-9a-f]{64}$/);
    assert.match(su.intentDigest, /^[0-9a-f]{64}$/);
  }

  // Migration 024 + CI double-application static contract checks
  const root = process.cwd();
  const mig024 = fs.readFileSync(path.join(root, 'db/migrations/024_v4_08a3_mfa_step_up.sql'), 'utf8');
  for (const table of ['admin_mfa', 'admin_mfa_recovery_codes', 'admin_mfa_sessions', 'admin_step_up_grants']) {
    assert.ok(mig024.includes(`CREATE TABLE IF NOT EXISTS atithi_product_v1.${table}`));
    assert.ok(mig024.includes(`ALTER TABLE atithi_product_v1.${table} ENABLE ROW LEVEL SECURITY;`));
    assert.ok(mig024.includes(`ALTER TABLE atithi_product_v1.${table} FORCE ROW LEVEL SECURITY;`));
  }
  assert.ok(mig024.includes('REFERENCES atithi_product_v1.users (tenant_id, id)'));
  assert.ok(mig024.includes('REFERENCES atithi_product_v1.cookie_sessions (tenant_id, session_digest)'));
  assert.ok(mig024.includes("interval '5 minutes'"));
  assert.ok(mig024.includes('REVOKE DELETE, TRUNCATE ON'));

  const ciYml = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
  const mig024Runs = ciYml.match(/db\/migrations\/024_v4_08a3_mfa_step_up\.sql/g) ?? [];
  assert.equal(mig024Runs.length, 4, 'Migration 024 must appear twice in BOTH CI migration blocks (4 total)');
});

test('[V4-08A.3-P0-1+P1-1] Active MFA re-enrollment requires MFA_RESET step-up and preserves active seed/enabledAt until confirmed', async () => {
  const keyMaterial = makeKeyMaterial();
  const svc = createInMemoryAdminMfaService({ keyMaterial });
  const t0 = Date.UTC(2026, 11, 28, 12, 0, 0);

  // Initial enrollment
  const e1 = await svc.beginEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    issuer: 'AtithiOps',
    accountLabel: 'admin@atithiops.demo',
    nowMs: t0,
  });
  const seed1 = base32Decode(e1.secretBase32);
  await svc.confirmEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    enrollmentToken: e1.enrollmentToken,
    code: generateTotpCode(seed1, t0),
    sessionDigest: SESSION_A,
    sessionExpiresAt: new Date(t0 + 8 * 3600_000).toISOString(),
    nowMs: t0,
  });

  const beforeSnap = svc.exportSnapshot().mfa[0];
  assert.ok(beforeSnap.enabledAt);
  assert.equal(beforeSnap.epoch, 1);

  // P0-1: Attempting beginEnrollment on active MFA without step-up MUST throw MFA_STEP_UP_REQUIRED
  await assert.rejects(
    () =>
      svc.beginEnrollment({
        tenantId: TENANT_A,
        userId: ADMIN_A,
        issuer: 'AtithiOps',
        accountLabel: 'admin@atithiops.demo',
        nowMs: t0 + 30_000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'MFA_STEP_UP_REQUIRED' && err.status === 403
  );

  // P0-1: Wrong-intent step-up grant MUST be rejected
  const wrongIntent = buildStepUpIntentDigest({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    action: 'UPDATE_USER_ROLE',
    method: 'POST',
    path: '/api/v1/admin/users/target-1/role',
    targetId: 'target-1',
    body: { role: 'BUYER' },
  });
  const wrongGrant = await svc.issueActionStepUp({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    sessionDigest: SESSION_A,
    intentDigest: wrongIntent,
    nowMs: t0 + 30_000,
  });
  await assert.rejects(
    () =>
      svc.beginEnrollment({
        tenantId: TENANT_A,
        userId: ADMIN_A,
        issuer: 'AtithiOps',
        accountLabel: 'admin@atithiops.demo',
        sessionDigest: SESSION_A,
        stepUpToken: wrongGrant.stepUpToken,
        nowMs: t0 + 31_000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'STEP_UP_INTENT_MISMATCH'
  );

  // Valid MFA_RESET step-up grant allows pending re-enrollment
  const resetIntent = buildStepUpIntentDigest({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    action: 'MFA_RESET',
    method: 'POST',
    path: MFA_RESET_PATH,
    targetId: ADMIN_A,
    body: {},
  });
  const resetGrant = await svc.issueActionStepUp({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    sessionDigest: SESSION_A,
    intentDigest: resetIntent,
    nowMs: t0 + 30_000,
  });
  const e2 = await svc.beginEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    issuer: 'AtithiOps',
    accountLabel: 'admin@atithiops.demo',
    sessionDigest: SESSION_A,
    stepUpToken: resetGrant.stepUpToken,
    nowMs: t0 + 31_000,
  });
  assert.equal(e2.epoch, 2);

  // Replay of consumed MFA_RESET grant MUST fail
  await assert.rejects(
    () =>
      svc.beginEnrollment({
        tenantId: TENANT_A,
        userId: ADMIN_A,
        issuer: 'AtithiOps',
        accountLabel: 'admin@atithiops.demo',
        sessionDigest: SESSION_A,
        stepUpToken: resetGrant.stepUpToken,
        nowMs: t0 + 32_000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'STEP_UP_ALREADY_CONSUMED'
  );

  // P1-1: Active enabledAt, epoch, and encryptedSeed MUST remain completely untouched while e2 is pending!
  const duringSnap = svc.exportSnapshot().mfa[0];
  assert.equal(duringSnap.enabledAt, beforeSnap.enabledAt);
  assert.equal(duringSnap.epoch, 1);
  assert.deepEqual(duringSnap.encryptedSeed, beforeSnap.encryptedSeed);

  // Original TOTP seed1 still works while pending re-enrollment is unconfirmed
  const tVerify = t0 + 60_000;
  const stillWorks = await svc.verifyTotp({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    code: generateTotpCode(seed1, tVerify),
    nowMs: tVerify,
  });
  assert.equal(stillWorks.epoch, 1);

  // Confirming e2 atomically rotates to epoch 2 and new seed2
  const seed2 = base32Decode(e2.secretBase32);
  const confirmed2 = await svc.confirmEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    enrollmentToken: e2.enrollmentToken,
    code: generateTotpCode(seed2, tVerify),
    sessionDigest: SESSION_A,
    sessionExpiresAt: new Date(tVerify + 8 * 3600_000).toISOString(),
    nowMs: tVerify,
  });
  assert.equal(confirmed2.epoch, 2);
  const afterSnap = svc.exportSnapshot().mfa[0];
  assert.equal(afterSnap.epoch, 2);
  assert.notDeepEqual(afterSnap.encryptedSeed, beforeSnap.encryptedSeed);
});

test('[V4-08A.3-P1-2] Invalid, NaN, past, or equal sessionExpiresAt fails closed across enrollment, verifyTotp, and recovery', async () => {
  const keyMaterial = makeKeyMaterial();
  const svc = createInMemoryAdminMfaService({ keyMaterial });
  const t0 = Date.UTC(2026, 11, 28, 12, 0, 0);

  const e = await svc.beginEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    issuer: 'AtithiOps',
    accountLabel: 'admin@atithiops.demo',
    nowMs: t0,
  });
  const seed = base32Decode(e.secretBase32);
  const badExpiries = ['', 'not-a-date', new Date(t0 - 1000).toISOString(), new Date(t0).toISOString()];

  for (const badExpiry of badExpiries) {
    await assert.rejects(
      () =>
        svc.confirmEnrollment({
          tenantId: TENANT_A,
          userId: ADMIN_A,
          enrollmentToken: e.enrollmentToken,
          code: generateTotpCode(seed, t0),
          sessionDigest: SESSION_A,
          sessionExpiresAt: badExpiry,
          nowMs: t0,
        }),
      (err: unknown) => err instanceof AdminMfaError && err.code === 'INVALID_SESSION_EXPIRY' && err.status === 400
    );
  }

  // Confirm cleanly with valid future timestamp
  const confirmed = await svc.confirmEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    enrollmentToken: e.enrollmentToken,
    code: generateTotpCode(seed, t0),
    sessionDigest: SESSION_A,
    sessionExpiresAt: new Date(t0 + 3600_000).toISOString(),
    nowMs: t0,
  });

  // verifyTotp and redeemRecoveryCode both reject NaN/past sessionExpiresAt
  await assert.rejects(
    () =>
      svc.verifyTotp({
        tenantId: TENANT_A,
        userId: ADMIN_A,
        code: generateTotpCode(seed, t0 + 30_000),
        sessionDigest: SESSION_B,
        sessionExpiresAt: 'invalid-iso-date',
        nowMs: t0 + 30_000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'INVALID_SESSION_EXPIRY'
  );
  await assert.rejects(
    () =>
      svc.redeemRecoveryCode({
        tenantId: TENANT_A,
        userId: ADMIN_A,
        rawCode: confirmed.recoveryCodes[0],
        sessionDigest: SESSION_B,
        sessionExpiresAt: new Date(t0).toISOString(),
        nowMs: t0 + 30_000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'INVALID_SESSION_EXPIRY'
  );
});

test('[V4-08A.3-P1-3] Step-up intentDigest binds canonical SHA-256 bodyDigest to prevent role/reason replay', async () => {
  const keyMaterial = makeKeyMaterial();
  const svc = createInMemoryAdminMfaService({ keyMaterial });
  const t0 = Date.UTC(2026, 11, 28, 12, 0, 0);

  const e = await svc.beginEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    issuer: 'AtithiOps',
    accountLabel: 'admin@atithiops.demo',
    nowMs: t0,
  });
  await svc.confirmEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    enrollmentToken: e.enrollmentToken,
    code: generateTotpCode(base32Decode(e.secretBase32), t0),
    sessionDigest: SESSION_A,
    sessionExpiresAt: new Date(t0 + 8 * 3600_000).toISOString(),
    nowMs: t0,
  });

  // Key ordering is canonicalized
  const buyerIntent = buildStepUpIntentDigest({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    action: 'UPDATE_USER_ROLE',
    method: 'POST',
    path: '/api/v1/admin/users/target-1/role',
    targetId: 'target-1',
    body: { role: 'BUYER', reason: 'Downgrade requested' },
  });
  const buyerIntentReordered = buildStepUpIntentDigest({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    action: 'UPDATE_USER_ROLE',
    method: 'POST',
    path: '/api/v1/admin/users/target-1/role',
    targetId: 'target-1',
    bodyDigest: computeStepUpBodyDigest({ reason: 'Downgrade requested', role: 'BUYER' }),
  });
  assert.equal(buyerIntent, buyerIntentReordered);

  const adminIntent = buildStepUpIntentDigest({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    action: 'UPDATE_USER_ROLE',
    method: 'POST',
    path: '/api/v1/admin/users/target-1/role',
    targetId: 'target-1',
    body: { role: 'ADMIN', reason: 'Downgrade requested' },
  });
  const diffReasonIntent = buildStepUpIntentDigest({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    action: 'UPDATE_USER_ROLE',
    method: 'POST',
    path: '/api/v1/admin/users/target-1/role',
    targetId: 'target-1',
    body: { role: 'BUYER', reason: 'Tampered reason' },
  });
  assert.notEqual(buyerIntent, adminIntent);
  assert.notEqual(buyerIntent, diffReasonIntent);

  const grant = await svc.issueActionStepUp({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    sessionDigest: SESSION_A,
    intentDigest: buyerIntent,
    nowMs: t0,
  });

  // Grant for role=BUYER CANNOT replay for role=ADMIN or tampered reason
  await assert.rejects(
    () =>
      svc.consumeActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_A,
        sessionDigest: SESSION_A,
        intentDigest: adminIntent,
        stepUpToken: grant.stepUpToken,
        nowMs: t0 + 1000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'STEP_UP_INTENT_MISMATCH'
  );
  await assert.rejects(
    () =>
      svc.consumeActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_A,
        sessionDigest: SESSION_A,
        intentDigest: diffReasonIntent,
        stepUpToken: grant.stepUpToken,
        nowMs: t0 + 1000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'STEP_UP_INTENT_MISMATCH'
  );
});

test('[V4-08A.3-P1-4] consumeActionStepUp rejects grants after epoch rotation, lockout, or disabled MFA', async () => {
  const keyMaterial = makeKeyMaterial();
  const svc = createInMemoryAdminMfaService({ keyMaterial });
  const t0 = Date.UTC(2026, 11, 28, 12, 0, 0);

  const e1 = await svc.beginEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    issuer: 'AtithiOps',
    accountLabel: 'admin@atithiops.demo',
    nowMs: t0,
  });
  await svc.confirmEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    enrollmentToken: e1.enrollmentToken,
    code: generateTotpCode(base32Decode(e1.secretBase32), t0),
    sessionDigest: SESSION_A,
    sessionExpiresAt: new Date(t0 + 8 * 3600_000).toISOString(),
    nowMs: t0,
  });

  const actionIntent = buildStepUpIntentDigest({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    action: 'UPDATE_USER_ROLE',
    method: 'POST',
    path: '/api/v1/admin/users/target-1/role',
    targetId: 'target-1',
    body: { role: 'AGENCY' },
  });
  const grantEp1 = await svc.issueActionStepUp({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    sessionDigest: SESSION_A,
    intentDigest: actionIntent,
    nowMs: t0,
  });

  // Simulate lockout on snapshot: consumeActionStepUp MUST fail closed with MFA_LOCKED
  const snapLocked = svc.exportSnapshot();
  snapLocked.mfa[0].lockedUntil = new Date(t0 + 600_000).toISOString();
  const svcLocked = createInMemoryAdminMfaService({ keyMaterial, initialSnapshot: snapLocked });
  await assert.rejects(
    () =>
      svcLocked.consumeActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_A,
        sessionDigest: SESSION_A,
        intentDigest: actionIntent,
        stepUpToken: grantEp1.stepUpToken,
        nowMs: t0 + 1000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'MFA_LOCKED'
  );

  // Simulate corrupted/unparseable lockedUntil: MUST fail closed (never treat NaN as unlocked)
  const snapBadLock = svc.exportSnapshot();
  snapBadLock.mfa[0].lockedUntil = 'corrupt-timestamp';
  const svcBadLock = createInMemoryAdminMfaService({ keyMaterial, initialSnapshot: snapBadLock });
  await assert.rejects(
    () =>
      svcBadLock.consumeActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_A,
        sessionDigest: SESSION_A,
        intentDigest: actionIntent,
        stepUpToken: grantEp1.stepUpToken,
        nowMs: t0 + 1000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'MFA_LOCKED'
  );

  // Simulate MFA disabled: MUST fail closed with MFA_NOT_ENROLLED
  const snapDisabled = svc.exportSnapshot();
  snapDisabled.mfa[0].enabledAt = null;
  const svcDisabled = createInMemoryAdminMfaService({ keyMaterial, initialSnapshot: snapDisabled });
  await assert.rejects(
    () =>
      svcDisabled.consumeActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_A,
        sessionDigest: SESSION_A,
        intentDigest: actionIntent,
        stepUpToken: grantEp1.stepUpToken,
        nowMs: t0 + 1000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'MFA_NOT_ENROLLED'
  );

  // Simulate epoch mismatch (grant.epoch=1 while mfa.epoch=2 and session.epoch=2)
  const snapRotated = svc.exportSnapshot();
  snapRotated.mfa[0].epoch = 2;
  snapRotated.mfaSessions[0].epoch = 2;
  const svcRotated = createInMemoryAdminMfaService({ keyMaterial, initialSnapshot: snapRotated });
  await assert.rejects(
    () =>
      svcRotated.consumeActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_A,
        sessionDigest: SESSION_A,
        intentDigest: actionIntent,
        stepUpToken: grantEp1.stepUpToken,
        nowMs: t0 + 1000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'STEP_UP_EPOCH_MISMATCH'
  );
});

test('[V4-08A.3-P1-6] resolveAdminMfaKeyMaterial fails closed when NODE_ENV is unset or non-dev/test', () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevEncKey = process.env.ADMIN_MFA_ENC_KEY;
  try {
    delete process.env.NODE_ENV;
    delete process.env.ADMIN_MFA_ENC_KEY;
    const dummySecret = crypto.randomBytes(32).toString('hex');

    // Unset NODE_ENV MUST fail closed
    assert.throws(
      () => resolveAdminMfaKeyMaterial({ encKey: '', productSessionSecret: dummySecret }),
      (err: unknown) => err instanceof AdminMfaError && err.code === 'ADMIN_MFA_KEY_REQUIRED'
    );
    // Empty/staging NODE_ENV MUST fail closed
    for (const envVal of ['', 'staging', 'production', 'DEV']) {
      assert.throws(
        () => resolveAdminMfaKeyMaterial({ encKey: '', productSessionSecret: dummySecret, nodeEnv: envVal }),
        (err: unknown) => err instanceof AdminMfaError && err.code === 'ADMIN_MFA_KEY_REQUIRED'
      );
    }
    // Explicit 'development' and 'test' allow derivation fallback
    assert.ok(resolveAdminMfaKeyMaterial({ encKey: '', productSessionSecret: dummySecret, nodeEnv: 'development' }));
    assert.ok(resolveAdminMfaKeyMaterial({ encKey: '', productSessionSecret: dummySecret, nodeEnv: 'test' }));
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevEncKey === undefined) delete process.env.ADMIN_MFA_ENC_KEY;
    else process.env.ADMIN_MFA_ENC_KEY = prevEncKey;
  }
});

test('[V4-08A.3-P2-2] RECOVERY MFA sessions are restricted strictly to MFA_RESET re-enrollment', async () => {
  const keyMaterial = makeKeyMaterial();
  const svc = createInMemoryAdminMfaService({ keyMaterial });
  const t0 = Date.UTC(2026, 11, 28, 12, 0, 0);

  const e1 = await svc.beginEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    issuer: 'AtithiOps',
    accountLabel: 'admin@atithiops.demo',
    nowMs: t0,
  });
  const confirmed = await svc.confirmEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    enrollmentToken: e1.enrollmentToken,
    code: generateTotpCode(base32Decode(e1.secretBase32), t0),
    nowMs: t0,
  });

  // Redeem recovery code -> creates RECOVERY session
  await svc.redeemRecoveryCode({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    rawCode: confirmed.recoveryCodes[0],
    sessionDigest: SESSION_A,
    sessionExpiresAt: new Date(t0 + 3600_000).toISOString(),
    nowMs: t0 + 1000,
  });

  // Normal privileged action step-up MUST be denied with RECOVERY_RESTRICTED
  const normalIntent = buildStepUpIntentDigest({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    action: 'UPDATE_USER_ROLE',
    method: 'POST',
    path: '/api/v1/admin/users/target-1/role',
    targetId: 'target-1',
    body: { role: 'ADMIN' },
  });
  await assert.rejects(
    () =>
      svc.issueActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_A,
        sessionDigest: SESSION_A,
        intentDigest: normalIntent,
        nowMs: t0 + 2000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'RECOVERY_RESTRICTED' && err.status === 403
  );
  // Even passing allowRecovery: true cannot bypass the MFA_RESET intent check
  await assert.rejects(
    () =>
      svc.issueActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_A,
        sessionDigest: SESSION_A,
        intentDigest: normalIntent,
        allowRecovery: true,
        nowMs: t0 + 2000,
      }),
    (err: unknown) => err instanceof AdminMfaError && err.code === 'RECOVERY_RESTRICTED'
  );

  // MFA_RESET step-up IS permitted from RECOVERY session and lets the admin re-enroll cleanly
  const resetIntent = buildStepUpIntentDigest({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    action: 'MFA_RESET',
    method: 'POST',
    path: MFA_RESET_PATH,
    targetId: ADMIN_A,
    body: {},
  });
  const resetGrant = await svc.issueActionStepUp({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    sessionDigest: SESSION_A,
    intentDigest: resetIntent,
    allowRecovery: true,
    nowMs: t0 + 2000,
  });
  const e2 = await svc.beginEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    issuer: 'AtithiOps',
    accountLabel: 'admin@atithiops.demo',
    sessionDigest: SESSION_A,
    stepUpToken: resetGrant.stepUpToken,
    nowMs: t0 + 3000,
  });
  assert.equal(e2.epoch, 2);
});

test('[V4-08A.3-1.6] consumeActionStepUp fails closed on missing MFA session state and buildStepUpIntentDigest mandates bodyDigest on mutating methods', async () => {
  // 1. Mutating methods MUST supply body or bodyDigest; GET defaults to SHA-256 of {}
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    assert.throws(
      () =>
        buildStepUpIntentDigest({
          tenantId: TENANT_A,
          userId: ADMIN_A,
          action: 'UPDATE_USER_ROLE',
          method,
          path: '/api/v1/admin/users/target-1/role',
          targetId: 'target-1',
        }),
      (err: unknown) => err instanceof Error && err.message === 'MISSING_BODY_DIGEST',
      `${method} without body/bodyDigest must throw MISSING_BODY_DIGEST`
    );
  }
  const getDefault = buildStepUpIntentDigest({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    action: 'READ_AUDIT_EXPORT',
    method: 'get',
    path: '/api/v1/admin/audit',
  });
  const getExplicitEmpty = buildStepUpIntentDigest({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    action: 'READ_AUDIT_EXPORT',
    method: 'GET',
    path: '/api/v1/admin/audit',
    bodyDigest: computeStepUpBodyDigest({}),
  });
  assert.equal(getDefault, getExplicitEmpty, 'GET without bodyDigest must default to SHA-256 of {}');

  // 2. consumeActionStepUp MUST fail closed with 403 STEP_UP_INVALID when mfaSession record is missing
  const keyMaterial = makeKeyMaterial();
  const svc = createInMemoryAdminMfaService({ keyMaterial });
  const t0 = Date.UTC(2026, 11, 28, 12, 0, 0);

  const e1 = await svc.beginEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    issuer: 'AtithiOps',
    accountLabel: 'admin@atithiops.demo',
    nowMs: t0,
  });
  await svc.confirmEnrollment({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    enrollmentToken: e1.enrollmentToken,
    code: generateTotpCode(base32Decode(e1.secretBase32), t0),
    sessionDigest: SESSION_A,
    sessionExpiresAt: new Date(t0 + 8 * 3600_000).toISOString(),
    nowMs: t0,
  });

  const actionIntent = buildStepUpIntentDigest({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    action: 'UPDATE_USER_ROLE',
    method: 'POST',
    path: '/api/v1/admin/users/target-1/role',
    targetId: 'target-1',
    body: { role: 'AGENCY' },
  });
  const grant = await svc.issueActionStepUp({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    sessionDigest: SESSION_A,
    intentDigest: actionIntent,
    nowMs: t0,
  });

  const snapMissingSession = svc.exportSnapshot();
  snapMissingSession.mfaSessions = [];
  const svcMissingSession = createInMemoryAdminMfaService({
    keyMaterial,
    initialSnapshot: snapMissingSession,
  });
  await assert.rejects(
    () =>
      svcMissingSession.consumeActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_A,
        sessionDigest: SESSION_A,
        intentDigest: actionIntent,
        stepUpToken: grant.stepUpToken,
        nowMs: t0 + 1000,
      }),
    (err: unknown) =>
      err instanceof AdminMfaError &&
      err.code === 'STEP_UP_INVALID' &&
      err.status === 403 &&
      err.message === 'MFA session state missing'
  );
});

interface WaveTestHttpResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  json: Record<string, unknown>;
}

async function waveHttpRequest(
  port: number,
  options: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: unknown;
  }
): Promise<WaveTestHttpResponse> {
  const payload = options.body !== undefined ? JSON.stringify(options.body) : '';
  const headers: Record<string, string> = {
    Host: `127.0.0.1:${port}`,
    ...(options.body !== undefined
      ? {
          'Content-Type': 'application/json',
          'Content-Length': String(Buffer.byteLength(payload)),
        }
      : {}),
    ...(options.headers ?? {}),
  };

  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method: options.method,
        path: options.path,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, unknown> = {};
          try {
            json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
          } catch {
            json = {};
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

function extractSessionCookiePair(headers: http.IncomingHttpHeaders): string {
  const raw = headers['set-cookie'];
  const list = !raw ? [] : Array.isArray(raw) ? raw : [raw];
  const found = list.find((item) => item.startsWith(`${SESSION_COOKIE_NAME}=`));
  assert.ok(found, `Expected ${SESSION_COOKIE_NAME} Set-Cookie header`);
  return found.split(';')[0] ?? '';
}

async function withWaveMfaTestServer(
  options: { enforceAdminMfaStepUp: boolean; nodeEnv?: string },
  fn: (env: {
    port: number;
    origin: string;
    passwords: Record<string, string>;
    getNowMs: () => number;
    advanceMs: (delta: number) => void;
    loginCookie: (email: string) => Promise<{ cookie: string; csrfToken: string; token: string; userId: string }>;
  }) => Promise<void>
) {
  const passwords: Record<string, string> = {
    'admin@atithiops.demo': crypto.randomBytes(18).toString('base64url'),
    'buyer@grandpalace.demo': crypto.randomBytes(18).toString('base64url'),
  };
  let nowMs = Date.UTC(2026, 11, 28, 12, 0, 0);
  const productSessionSecret = crypto.randomBytes(32).toString('hex');
  const qrSigningSecret = crypto.randomBytes(32).toString('hex');
  const adminMfaEncKey = crypto.randomBytes(32).toString('hex');
  const repo = createInMemoryProductRepository({ devPasswordMap: passwords });

  let origin = '';
  const ctx = createProductApiContext({
    productSessionSecret,
    qrSigningSecret,
    adminMfaEncKey,
    enforceAdminMfaStepUp: options.enforceAdminMfaStepUp,
    nodeEnv: options.nodeEnv ?? 'test',
    repository: repo,
    allowedOrigins: new Set(['https://app.atithiops.demo']),
    nowMs: () => nowMs,
  });
  origin = 'https://app.atithiops.demo';

  const server = http.createServer(async (req, res) => {
    if (await handleWaveURequest(req, res, { pool: null, productApiCtx: ctx })) return;
    if (await handleWaveCRequest(req, res, { pool: null, productApiCtx: ctx })) return;
    if (await handleWaveIRequest(req, res, { pool: null, productApiCtx: ctx })) return;
    if (await handleProductApiRequest(req, res, ctx)) return;
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'NOT_FOUND' }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;

  const loginCookie = async (email: string) => {
    const res = await waveHttpRequest(port, {
      method: 'POST',
      path: '/api/v1/auth/login',
      headers: { Origin: origin },
      body: { email, password: passwords[email] },
    });
    assert.equal(res.status, 200, `Cookie login failed for ${email}: ${JSON.stringify(res.json)}`);
    const user = (res.json.user ?? {}) as Record<string, unknown>;
    return {
      cookie: extractSessionCookiePair(res.headers),
      csrfToken: String(res.json.csrfToken ?? ''),
      token: String(res.json.token ?? ''),
      userId: String(user.sub ?? user.id ?? ''),
    };
  };

  try {
    await fn({
      port,
      origin,
      passwords,
      getNowMs: () => nowMs,
      advanceMs: (delta) => {
        nowMs += delta;
      },
      loginCookie,
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('[V4-08A.3b-01] Live ADMIN MFA HTTP routes enforce role, CSRF/Origin, step-up binding, recovery, and toggle', async () => {
  await withWaveMfaTestServer({ enforceAdminMfaStepUp: true }, async (env) => {
    const buyer = await env.loginCookie('buyer@grandpalace.demo');
    const admin = await env.loginCookie('admin@atithiops.demo');

    // BUYER is an allowed MFA caller (productApi ensureRole ['ADMIN','BUYER'], 794e1be BUYER MFA allowlist)
    const buyerStatus = await waveHttpRequest(env.port, {
      method: 'GET',
      path: '/api/v1/auth/mfa/status',
      headers: { Cookie: buyer.cookie },
    });
    assert.equal(buyerStatus.status, 200);
    assert.equal(buyerStatus.json.enrolled, false);

    // Cookie mutation from BUYER without CSRF is still refused
    const buyerNoCsrf = await waveHttpRequest(env.port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll/start',
      headers: { Cookie: buyer.cookie, Origin: env.origin },
      body: {},
    });
    assert.equal(buyerNoCsrf.status, 403);
    assert.equal(buyerNoCsrf.json.error, 'CSRF_INVALID');

    // Cookie mutations require CSRF + valid Origin
    const noCsrf = await waveHttpRequest(env.port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll/start',
      headers: { Cookie: admin.cookie, Origin: env.origin },
      body: {},
    });
    assert.equal(noCsrf.status, 403);
    assert.equal(noCsrf.json.error, 'CSRF_INVALID');

    const badOrigin = await waveHttpRequest(env.port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll/start',
      headers: {
        Cookie: admin.cookie,
        Origin: 'https://evil.example',
        'X-CSRF-Token': admin.csrfToken,
      },
      body: {},
    });
    assert.equal(badOrigin.status, 403);
    assert.equal(badOrigin.json.error, 'ORIGIN_FORBIDDEN');

    const adminCookieHeaders = {
      Cookie: admin.cookie,
      Origin: env.origin,
      'X-CSRF-Token': admin.csrfToken,
    };

    // Initial status: not enrolled, stepUpEnforced=true
    const status0 = await waveHttpRequest(env.port, {
      method: 'GET',
      path: '/api/v1/auth/mfa/status',
      headers: { Cookie: admin.cookie },
    });
    assert.equal(status0.status, 200);
    assert.equal(status0.json.enrolled, false);
    assert.equal(status0.json.stepUpEnforced, true);
    assert.equal(status0.json.sessionState, null);

    // Start + confirm enrollment
    const started = await waveHttpRequest(env.port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll/start',
      headers: adminCookieHeaders,
      body: {},
    });
    assert.equal(started.status, 200);
    const enrollmentToken = String(started.json.enrollmentToken ?? '');
    const secretBase32 = String(started.json.secretBase32 ?? '');
    assert.ok(enrollmentToken && secretBase32);
    assert.match(String(started.json.provisioningUri ?? ''), /^otpauth:\/\/totp\//);

    const seed = base32Decode(secretBase32);
    const confirmed = await waveHttpRequest(env.port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll/confirm',
      headers: adminCookieHeaders,
      body: {
        enrollmentToken,
        code: generateTotpCode(seed, env.getNowMs()),
      },
    });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.json.enrolled, true);
    assert.equal(confirmed.json.sessionState, 'VERIFIED');
    const recoveryCodes = confirmed.json.recoveryCodes as string[];
    assert.equal(recoveryCodes.length, RECOVERY_CODE_COUNT);

    // Verify next TOTP step
    env.advanceMs(30_000);
    const verified = await waveHttpRequest(env.port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/verify',
      headers: adminCookieHeaders,
      body: { code: generateTotpCode(seed, env.getNowMs()) },
    });
    assert.equal(verified.status, 200);
    assert.equal(verified.json.verified, true);
    assert.equal(verified.json.sessionState, 'VERIFIED');

    // Step-up enforcement on POST /api/v1/admin/users/:userId/status
    const statusPath = `/api/v1/admin/users/${buyer.userId}/status`;
    const statusBody = { active: false, reason: 'Suspicious login review' };

    const missingStepUp = await waveHttpRequest(env.port, {
      method: 'POST',
      path: statusPath,
      headers: adminCookieHeaders,
      body: statusBody,
    });
    assert.equal(missingStepUp.status, 403);
    assert.equal(missingStepUp.json.error, 'MFA_STEP_UP_REQUIRED');

    const stepUpRes = await waveHttpRequest(env.port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/step-up',
      headers: adminCookieHeaders,
      body: {
        action: 'ADMIN_USER_STATUS',
        method: 'POST',
        path: statusPath,
        targetId: buyer.userId.toLowerCase(),
        body: statusBody,
      },
    });
    assert.equal(stepUpRes.status, 200);
    const stepUpToken = String(stepUpRes.json.stepUpToken ?? '');
    assert.ok(stepUpToken);

    // Body mismatch MUST fail closed without consuming the valid grant
    const wrongBodyRes = await waveHttpRequest(env.port, {
      method: 'POST',
      path: statusPath,
      headers: { ...adminCookieHeaders, 'X-MFA-Step-Up': stepUpToken },
      body: { active: true, reason: 'Tampered payload' },
    });
    assert.equal(wrongBodyRes.status, 403);
    assert.equal(wrongBodyRes.json.error, 'STEP_UP_INTENT_MISMATCH');

    // Exact bound body succeeds (200)
    const okRes = await waveHttpRequest(env.port, {
      method: 'POST',
      path: statusPath,
      headers: { ...adminCookieHeaders, 'X-MFA-Step-Up': stepUpToken },
      body: statusBody,
    });
    assert.equal(okRes.status, 200);

    // Replaying consumed grant fails closed
    const replayRes = await waveHttpRequest(env.port, {
      method: 'POST',
      path: statusPath,
      headers: { ...adminCookieHeaders, 'X-MFA-Step-Up': stepUpToken },
      body: statusBody,
    });
    assert.equal(replayRes.status, 403);
    assert.equal(replayRes.json.error, 'STEP_UP_ALREADY_CONSUMED');

    // Recovery flow allows ONLY MFA_RESET step-up
    const recoverRes = await waveHttpRequest(env.port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/recover',
      headers: adminCookieHeaders,
      body: { recoveryCode: recoveryCodes[0] },
    });
    assert.equal(recoverRes.status, 200);
    assert.equal(recoverRes.json.sessionState, 'RECOVERY');
    assert.equal(recoverRes.json.remainingCodes, RECOVERY_CODE_COUNT - 1);

    const blockedStepUp = await waveHttpRequest(env.port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/step-up',
      headers: adminCookieHeaders,
      body: {
        action: 'ADMIN_USER_STATUS',
        method: 'POST',
        path: statusPath,
        targetId: buyer.userId.toLowerCase(),
        body: statusBody,
      },
    });
    assert.equal(blockedStepUp.status, 403);
    assert.equal(blockedStepUp.json.error, 'RECOVERY_RESTRICTED');

    const resetGrant = await waveHttpRequest(env.port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/step-up',
      headers: adminCookieHeaders,
      body: { action: 'MFA_RESET' },
    });
    assert.equal(resetGrant.status, 200);
    const reenroll = await waveHttpRequest(env.port, {
      method: 'POST',
      path: '/api/v1/auth/mfa/enroll/start',
      headers: {
        ...adminCookieHeaders,
        'X-MFA-Step-Up': String(resetGrant.json.stepUpToken ?? ''),
      },
      body: {},
    });
    assert.equal(reenroll.status, 200);
    assert.ok(reenroll.json.enrollmentToken);

    // Bearer-compat in test mode works on GET /api/v1/auth/mfa/status
    const bearerStatus = await waveHttpRequest(env.port, {
      method: 'GET',
      path: '/api/v1/auth/mfa/status',
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    assert.equal(bearerStatus.status, 200);
    assert.equal(bearerStatus.json.authMethod, 'bearer');
    assert.equal(bearerStatus.json.enrolled, true);
  });

  // With ENFORCE_ADMIN_MFA_STEP_UP=false, existing non-MFA ADMIN flows remain green
  await withWaveMfaTestServer({ enforceAdminMfaStepUp: false }, async (env) => {
    const buyer = await env.loginCookie('buyer@grandpalace.demo');
    const admin = await env.loginCookie('admin@atithiops.demo');
    const res = await waveHttpRequest(env.port, {
      method: 'POST',
      path: `/api/v1/admin/users/${buyer.userId}/status`,
      headers: {
        Cookie: admin.cookie,
        Origin: env.origin,
        'X-CSRF-Token': admin.csrfToken,
      },
      body: { active: false, reason: 'Standard non-MFA test flow' },
    });
    assert.equal(res.status, 200);
  });
});

test('[V4-08A.3b-02] waveUApi, waveCApi, and waveIApi accept cookie sessions and enforce CSRF/Origin on cookie mutations', async () => {
  await withWaveMfaTestServer({ enforceAdminMfaStepUp: false }, async (env) => {
    const admin = await env.loginCookie('admin@atithiops.demo');
    const buyer = await env.loginCookie('buyer@grandpalace.demo');

    // Unauthenticated still fails 401 on all 3 wave routers
    const uUnauth = await waveHttpRequest(env.port, { method: 'GET', path: '/api/wave-u/admin/tenants' });
    assert.equal(uUnauth.status, 401);
    assert.equal(uUnauth.json.code, 'AUTH_REQUIRED');

    const cUnauth = await waveHttpRequest(env.port, { method: 'GET', path: '/api/v1/marketplace/quotes' });
    assert.equal(cUnauth.status, 401);
    assert.equal(cUnauth.json.code, 'UNAUTHORIZED');

    const iUnauth = await waveHttpRequest(env.port, { method: 'GET', path: '/api/v1/disputes/cases' });
    assert.equal(iUnauth.status, 401);
    assert.equal(iUnauth.json.code, 'UNAUTHORIZED');

    // Valid cookie sessions pass auth (reaching the pool guard 503 instead of 401)
    const uGet = await waveHttpRequest(env.port, {
      method: 'GET',
      path: '/api/wave-u/admin/tenants',
      headers: { Cookie: admin.cookie },
    });
    assert.equal(uGet.status, 503);
    assert.equal(uGet.json.code, 'DATABASE_UNAVAILABLE');

    const uBuyerForbidden = await waveHttpRequest(env.port, {
      method: 'GET',
      path: '/api/wave-u/admin/tenants',
      headers: { Cookie: buyer.cookie },
    });
    assert.equal(uBuyerForbidden.status, 403);
    assert.equal(uBuyerForbidden.json.code, 'FORBIDDEN');

    const cGet = await waveHttpRequest(env.port, {
      method: 'GET',
      path: '/api/v1/marketplace/quotes',
      headers: { Cookie: buyer.cookie },
    });
    assert.equal(cGet.status, 503);
    assert.equal(cGet.json.code, 'DB_UNAVAILABLE');

    const iGet = await waveHttpRequest(env.port, {
      method: 'GET',
      path: '/api/v1/disputes/cases',
      headers: { Cookie: buyer.cookie },
    });
    assert.equal(iGet.status, 503);
    assert.equal(iGet.json.code, 'DATABASE_UNAVAILABLE');

    // Cookie mutations missing X-CSRF-Token fail 403 CSRF_INVALID on all 3 routers
    const uNoCsrf = await waveHttpRequest(env.port, {
      method: 'POST',
      path: '/api/wave-u/admin/tenants',
      headers: { Cookie: admin.cookie, Origin: env.origin },
      body: {},
    });
    assert.equal(uNoCsrf.status, 403);
    assert.equal(uNoCsrf.json.code, 'CSRF_INVALID');

    const cNoCsrf = await waveHttpRequest(env.port, {
      method: 'POST',
      path: '/api/v1/marketplace/quotes',
      headers: { Cookie: buyer.cookie, Origin: env.origin },
      body: {},
    });
    assert.equal(cNoCsrf.status, 403);
    assert.equal(cNoCsrf.json.code, 'CSRF_INVALID');

    const iNoCsrf = await waveHttpRequest(env.port, {
      method: 'POST',
      path: '/api/v1/disputes/cases',
      headers: { Cookie: buyer.cookie, Origin: env.origin },
      body: {},
    });
    assert.equal(iNoCsrf.status, 403);
    assert.equal(iNoCsrf.json.code, 'CSRF_INVALID');

    // Cookie mutations with wrong Origin fail 403 ORIGIN_FORBIDDEN on all 3 routers
    const badOriginCases = [
      { path: '/api/wave-u/admin/tenants', session: admin },
      { path: '/api/v1/marketplace/quotes', session: buyer },
      { path: '/api/v1/disputes/cases', session: buyer },
    ];
    for (const tc of badOriginCases) {
      const res = await waveHttpRequest(env.port, {
        method: 'POST',
        path: tc.path,
        headers: {
          Cookie: tc.session.cookie,
          Origin: 'https://attacker.example',
          'X-CSRF-Token': tc.session.csrfToken,
        },
        body: {},
      });
      assert.equal(res.status, 403, `Expected 403 ORIGIN_FORBIDDEN on ${tc.path}`);
      assert.equal(res.json.code, 'ORIGIN_FORBIDDEN', `Expected ORIGIN_FORBIDDEN on ${tc.path}`);
    }
  });
});

test('[P1-02] PG consumeActionStepUp acquires all FOR UPDATE row locks before running SELECT clock_timestamp() AS server_now', async () => {
  const keyMaterial = makeKeyMaterial();
  const t0 = Date.UTC(2026, 11, 29, 8, 0, 0);
  const rawToken = 'p102-call-order-token';
  const tokenDigest = hashOpaqueToken(rawToken);
  const intentDigest = buildStepUpIntentDigest({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    action: 'SAFETY_TERMINAL_DECIDE',
    method: 'POST',
    path: '/api/v1/safety/incidents/inc-order/decide',
    targetId: 'inc-order',
    body: { decision: 'CLOSED', expectedRowVersion: 2 },
  });

  const calls: string[] = [];
  const txClient = {
    async query(sql: string) {
      if (/FOR UPDATE/i.test(sql)) {
        assert.equal(/clock_timestamp/i.test(sql), false, 'FOR UPDATE lock query must not embed clock_timestamp()');
      }
      if (/FROM atithi_product_v1\.admin_mfa\b/i.test(sql)) {
        calls.push('FOR_UPDATE_MFA');
        return {
          rows: [
            {
              tenant_id: TENANT_A,
              user_id: ADMIN_A,
              encrypted_seed: '00'.repeat(40),
              key_version: 1,
              enabled_at: new Date(t0 - 120_000).toISOString(),
              last_step: 1,
              failed_attempts: 0,
              locked_until: null,
              epoch: 1,
            },
          ],
          rowCount: 1,
        };
      }
      if (/FROM atithi_product_v1\.admin_mfa_sessions\b/i.test(sql)) {
        calls.push('FOR_UPDATE_SESSION');
        return {
          rows: [
            {
              tenant_id: TENANT_A,
              user_id: ADMIN_A,
              session_digest: SESSION_A,
              epoch: 1,
              state: 'VERIFIED',
              verified_at: new Date(t0 - 60_000).toISOString(),
              expires_at: new Date(t0 + 3_600_000).toISOString(),
            },
          ],
          rowCount: 1,
        };
      }
      if (/FROM atithi_product_v1\.admin_step_up_grants\b/i.test(sql)) {
        calls.push('FOR_UPDATE_GRANT');
        return {
          rows: [
            {
              id: 'g-order-1',
              tenant_id: TENANT_A,
              token_digest: tokenDigest,
              user_id: ADMIN_A,
              session_digest: SESSION_A,
              intent_digest: intentDigest,
              issued_at: new Date(t0).toISOString(),
              expires_at: new Date(t0 + 300_000).toISOString(),
              consumed_at: null,
            },
          ],
          rowCount: 1,
        };
      }
      if (/SELECT\s+clock_timestamp\(\)\s+AS\s+server_now/i.test(sql)) {
        calls.push('CLOCK_TIMESTAMP');
        return { rows: [{ server_now: new Date(t0 + 10_000).toISOString() }], rowCount: 1 };
      }
      if (/UPDATE atithi_product_v1\.admin_step_up_grants/i.test(sql)) {
        calls.push('UPDATE_CONSUME');
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  const pgMfa = createPgAdminMfaService({
    pool: {
      query: async () => ({ rows: [], rowCount: 0 }),
      connect: async () => ({ query: async () => ({ rows: [], rowCount: 0 }), release: () => undefined }),
    } as unknown as QueryablePool,
    keyMaterial,
  });

  const out = await pgMfa.consumeActionStepUp({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    sessionDigest: SESSION_A,
    intentDigest,
    stepUpToken: rawToken,
    nowMs: t0 + 10_000,
    txClient,
  });
  assert.equal(out.consumedAt, new Date(t0 + 10_000).toISOString());
  assert.deepEqual(calls, [
    'FOR_UPDATE_MFA',
    'FOR_UPDATE_SESSION',
    'FOR_UPDATE_GRANT',
    'CLOCK_TIMESTAMP',
    'UPDATE_CONSUME',
  ]);
});

