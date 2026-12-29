import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  MFA_LOCKOUT_SEC,
  MFA_MAX_FAILED_ATTEMPTS,
  RECOVERY_CODE_COUNT,
  STEP_UP_TTL_SEC,
  AdminMfaError,
  base32Decode,
  buildStepUpIntentDigest,
  createInMemoryAdminMfaService,
  decryptMfaSeed,
  encryptMfaSeed,
  generateHotpCode,
  generateTotpCode,
  hashOpaqueToken,
  resolveAdminMfaKeyMaterial,
} from './adminMfa';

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
  });
  const intentOther = buildStepUpIntentDigest({
    tenantId: TENANT_A,
    userId: ADMIN_A,
    action: 'UPDATE_USER_ROLE',
    method: 'POST',
    path: '/api/v1/admin/users/target-2/role',
    targetId: 'target-2',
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

  // Cross-session rejected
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
    (err: unknown) => err instanceof AdminMfaError && err.code === 'STEP_UP_SESSION_MISMATCH'
  );

  // Cross-tenant / cross-user rejected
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
    (err: unknown) => err instanceof AdminMfaError && err.code === 'STEP_UP_INVALID'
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
    (err: unknown) => err instanceof AdminMfaError && err.code === 'STEP_UP_INVALID'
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
