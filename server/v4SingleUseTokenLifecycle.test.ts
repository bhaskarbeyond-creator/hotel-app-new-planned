import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  InMemorySingleUseTokenStore,
  SingleUseTokenService,
  TokenLifecycleValidationError,
} from './v4SingleUseTokenLifecycle.ts';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

test('[SUT-01] Stores ONLY SHA-256 hash at rest (zero plaintext token anywhere in store)', async () => {
  const store = new InMemorySingleUseTokenStore();
  const svc = new SingleUseTokenService({ store, nowMs: () => 1_000_000 });

  const issued = await svc.issue({
    tenantId: TENANT_A,
    purpose: 'INVITATION',
    targetAction: 'ACCEPT_ORG_INVITE',
    targetId: 'invite-hotel-901',
    issuedToActorId: 'usr-supervisor-01',
    ttlMs: 600_000,
  });

  assert.equal(issued.plaintextToken.startsWith('ao_sut_'), true);
  const rows = store.snapshotRecordsForAudit();
  assert.equal(rows.length, 1);

  const stored = rows[0];
  assert.equal(stored.tokenId, issued.tokenId);
  assert.equal(/^[a-f0-9]{64}$/.test(stored.tokenHashHex), true);

  const serializedStore = JSON.stringify(rows);
  assert.equal(serializedStore.includes(issued.plaintextToken), false);
  const secretPart = issued.plaintextToken.split('.')[1];
  assert.equal(serializedStore.includes(secretPart), false);
});

test('[SUT-02] Concurrent 5-way consume race: strictly 1 succeeds (200), 4 fail (409 TOKEN_ALREADY_USED)', async () => {
  const store = new InMemorySingleUseTokenStore();
  const svc = new SingleUseTokenService({ store, nowMs: () => 2_000_000 });

  const issued = await svc.issue({
    tenantId: TENANT_A,
    purpose: 'MFA_STEP_UP',
    targetAction: 'APPROVE_SETTLEMENT_BATCH',
    targetId: 'batch-2026-12-31',
    ttlMs: 300_000,
  });

  const outcomes = await Promise.all(
    Array.from({ length: 5 }, (_, idx) =>
      svc.consume({
        tenantId: TENANT_A,
        token: issued.plaintextToken,
        expectedPurpose: 'MFA_STEP_UP',
        expectedTargetAction: 'APPROVE_SETTLEMENT_BATCH',
        expectedTargetId: 'batch-2026-12-31',
        actorId: `checker-${idx + 1}`,
      })
    )
  );

  const successes = outcomes.filter((o) => o.ok);
  const replays = outcomes.filter((o) => !o.ok);

  assert.equal(successes.length, 1);
  assert.equal(successes[0].statusCode, 200);
  assert.equal(replays.length, 4);
  for (const r of replays) {
    assert.equal(r.statusCode, 409);
    assert.equal(r.code, 'TOKEN_ALREADY_USED');
  }
});

test('[SUT-03] Enforces strict expiry (410 TOKEN_EXPIRED)', async () => {
  let now = 5_000_000;
  const store = new InMemorySingleUseTokenStore();
  const svc = new SingleUseTokenService({ store, nowMs: () => now });

  const issued = await svc.issue({
    tenantId: TENANT_A,
    purpose: 'PASSWORD_RESET',
    targetAction: 'RESET_PASSWORD',
    targetId: 'usr-882',
    ttlMs: 60_000,
  });

  // Advance clock right to expiry boundary
  now += 60_000;
  const res = await svc.consume({
    tenantId: TENANT_A,
    token: issued.plaintextToken,
    expectedPurpose: 'PASSWORD_RESET',
    expectedTargetAction: 'RESET_PASSWORD',
    expectedTargetId: 'usr-882',
  });

  assert.equal(res.ok, false);
  if (res.ok) return;
  assert.equal(res.statusCode, 410);
  assert.equal(res.code, 'TOKEN_EXPIRED');
});

test('[SUT-04] Enforces strict intent binding (403 TOKEN_INTENT_MISMATCH) without burning token on wrong action/target', async () => {
  const store = new InMemorySingleUseTokenStore();
  const svc = new SingleUseTokenService({ store, nowMs: () => 3_000_000 });

  const issued = await svc.issue({
    tenantId: TENANT_A,
    purpose: 'MFA_STEP_UP',
    targetAction: 'APPROVE_SETTLEMENT_BATCH',
    targetId: 'batch-001',
    ttlMs: 300_000,
  });

  // Wrong targetId
  const wrongTarget = await svc.consume({
    tenantId: TENANT_A,
    token: issued.plaintextToken,
    expectedPurpose: 'MFA_STEP_UP',
    expectedTargetAction: 'APPROVE_SETTLEMENT_BATCH',
    expectedTargetId: 'batch-999',
  });
  assert.equal(wrongTarget.ok, false);
  if (!wrongTarget.ok) {
    assert.equal(wrongTarget.statusCode, 403);
    assert.equal(wrongTarget.code, 'TOKEN_INTENT_MISMATCH');
  }

  // Wrong targetAction
  const wrongAction = await svc.consume({
    tenantId: TENANT_A,
    token: issued.plaintextToken,
    expectedPurpose: 'MFA_STEP_UP',
    expectedTargetAction: 'DELETE_TENANT',
    expectedTargetId: 'batch-001',
  });
  assert.equal(wrongAction.ok, false);
  if (!wrongAction.ok) {
    assert.equal(wrongAction.statusCode, 403);
    assert.equal(wrongAction.code, 'TOKEN_INTENT_MISMATCH');
  }

  // Wrong purpose
  const wrongPurpose = await svc.consume({
    tenantId: TENANT_A,
    token: issued.plaintextToken,
    expectedPurpose: 'PASSWORD_RESET',
    expectedTargetAction: 'APPROVE_SETTLEMENT_BATCH',
    expectedTargetId: 'batch-001',
  });
  assert.equal(wrongPurpose.ok, false);
  if (!wrongPurpose.ok) {
    assert.equal(wrongPurpose.statusCode, 403);
    assert.equal(wrongPurpose.code, 'TOKEN_INTENT_MISMATCH');
  }

  // Original intended action still succeeds once
  const valid = await svc.consume({
    tenantId: TENANT_A,
    token: issued.plaintextToken,
    expectedPurpose: 'MFA_STEP_UP',
    expectedTargetAction: 'APPROVE_SETTLEMENT_BATCH',
    expectedTargetId: 'batch-001',
  });
  assert.equal(valid.ok, true);
});

test('[SUT-05] Cross-tenant isolation (404 TOKEN_NOT_FOUND) & tampered secret rejection (401 TOKEN_INVALID)', async () => {
  const store = new InMemorySingleUseTokenStore();
  const svc = new SingleUseTokenService({ store, nowMs: () => 4_000_000 });

  const issued = await svc.issue({
    tenantId: TENANT_A,
    purpose: 'INVITATION',
    targetAction: 'ACCEPT_ORG_INVITE',
    targetId: 'invite-11',
    ttlMs: 300_000,
  });

  // Cross-tenant attempt returns 404 (zero cross-tenant existence leakage)
  const crossTenant = await svc.consume({
    tenantId: TENANT_B,
    token: issued.plaintextToken,
    expectedPurpose: 'INVITATION',
    expectedTargetAction: 'ACCEPT_ORG_INVITE',
    expectedTargetId: 'invite-11',
  });
  assert.equal(crossTenant.ok, false);
  if (!crossTenant.ok) {
    assert.equal(crossTenant.statusCode, 404);
    assert.equal(crossTenant.code, 'TOKEN_NOT_FOUND');
  }

  // Tamper 1 character in the secret segment
  const [prefixAndId, sec] = issued.plaintextToken.split('.');
  const flippedChar = sec[0] === 'A' ? 'B' : 'A';
  const tamperedToken = `${prefixAndId}.${flippedChar}${sec.slice(1)}`;

  const tampered = await svc.consume({
    tenantId: TENANT_A,
    token: tamperedToken,
    expectedPurpose: 'INVITATION',
    expectedTargetAction: 'ACCEPT_ORG_INVITE',
    expectedTargetId: 'invite-11',
  });
  assert.equal(tampered.ok, false);
  if (!tampered.ok) {
    assert.equal(tampered.statusCode, 401);
    assert.equal(tampered.code, 'TOKEN_INVALID');
  }

  // Malformed string rejected cleanly
  const malformed = await svc.consume({
    tenantId: TENANT_A,
    token: 'not-a-valid-token',
    expectedTargetAction: 'ACCEPT_ORG_INVITE',
    expectedTargetId: 'invite-11',
  });
  assert.equal(malformed.ok, false);
  if (!malformed.ok) {
    assert.equal(malformed.statusCode, 401);
    assert.equal(malformed.code, 'TOKEN_INVALID');
  }
});

test('[SUT-06] Fail-closed issuance validation & static security hygiene gate', async () => {
  const store = new InMemorySingleUseTokenStore();
  const svc = new SingleUseTokenService({ store, nowMs: () => 1000 });

  await assert.rejects(
    () =>
      svc.issue({
        tenantId: TENANT_A,
        purpose: 'INVITATION',
        targetAction: 'INVITE',
        targetId: 'x',
        ttlMs: 0,
      }),
    (err: unknown) =>
      err instanceof TokenLifecycleValidationError && err.code === 'INVALID_TTL'
  );

  const src = fs.readFileSync(
    path.join(process.cwd(), 'server', 'v4SingleUseTokenLifecycle.ts'),
    'utf8'
  );
  assert.equal(src.includes('crypto.timingSafeEqual'), true);
  assert.equal(src.includes("createHash('sha256')"), true);
  assert.equal(src.includes('Math.random'), false);
  assert.equal(/dark:|bg-white|className/.test(src), false);
});
