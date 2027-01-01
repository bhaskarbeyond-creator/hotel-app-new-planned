import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import crypto from 'node:crypto';
import {
  createInMemoryIdempotencyReceiptStore,
  createProductSessionVerifier,
  executeMaintenanceIdempotentWrite,
  writeGuardResult,
} from './maintenanceIdempotencyGuard';
import {
  createInMemoryProductRepository,
  createProductApiContext,
  hashPassword,
  hashToken,
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  signProductSessionToken,
} from './productApi';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const ACTOR_A1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const ACTOR_A2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const ACTOR_B1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const TEST_PRODUCT_SECRET = 'test-maint-idem-product-secret-32chars!';
const TEST_SESSION_SECRET = 'test-maint-idem-engine-secret-32chars!!';

test('Case 1 & 2: Completed Idempotency-Key replays return original 200/201 receipt with replayed: true EVEN during active maintenance', async () => {
  const store = createInMemoryIdempotencyReceiptStore();
  let maintenanceActive = false;
  let executions = 0;

  const sessionOk = () => ({
    ok: true as const,
    principal: { userId: ACTOR_A1, tenantId: TENANT_A, role: 'BUYER' },
  });

  // 1a. Initial write returning 201 Created
  const created = await executeMaintenanceIdempotentWrite({
    verifySession: sessionOk,
    store,
    maintenance: () => ({ active: maintenanceActive, retryAfterSeconds: 180 }),
    operation: 'POST:/api/v1/bookings',
    method: 'POST',
    idempotencyKey: 'key-create-201',
    payload: { title: 'Grand Gala', headcount: 25, meta: { b: 2, a: 1 } },
    handler: async () => {
      executions += 1;
      return {
        status: 201,
        body: { ok: true, id: 'bk-001', headcount: 25 },
      };
    },
  });

  assert.equal(created.status, 201);
  assert.equal(created.replayed, false);
  assert.equal(created.burnedKey, true);
  assert.equal(created.body.id, 'bk-001');
  assert.equal(created.body.replayed, false);
  assert.equal(executions, 1);

  // 1b. Second initial write returning 200 OK
  const updated = await executeMaintenanceIdempotentWrite({
    verifySession: sessionOk,
    store,
    maintenance: () => ({ active: maintenanceActive, retryAfterSeconds: 180 }),
    operation: 'POST:/api/v1/bookings/ack',
    method: 'POST',
    idempotencyKey: 'key-ack-200',
    payload: { ack: true },
    handler: async () => {
      executions += 1;
      return {
        status: 200,
        body: { ok: true, receiptNo: 'ACK-900' },
      };
    },
  });

  assert.equal(updated.status, 200);
  assert.equal(updated.replayed, false);
  assert.equal(executions, 2);

  // Flip maintenance ACTIVE!
  maintenanceActive = true;

  // Replay 201 with differently-ordered JSON object keys -> canonical hash matches -> original 201 + replayed: true
  const replay201 = await executeMaintenanceIdempotentWrite({
    verifySession: sessionOk,
    store,
    maintenance: () => ({ active: maintenanceActive, retryAfterSeconds: 180 }),
    operation: 'POST:/api/v1/bookings',
    method: 'POST',
    idempotencyKey: 'key-create-201',
    payload: { headcount: 25, meta: { a: 1, b: 2 }, title: 'Grand Gala' },
    handler: async () => {
      executions += 1;
      throw new Error('Handler must NOT run on replay during maintenance');
    },
  });

  assert.equal(replay201.status, 201);
  assert.equal(replay201.replayed, true);
  assert.equal(replay201.headers['X-Idempotency-Replayed'], 'true');
  assert.equal(replay201.body.id, 'bk-001');
  assert.equal(replay201.body.replayed, true);
  assert.equal(executions, 2);

  // Replay 200 during active maintenance -> original 200 + replayed: true
  const replay200 = await executeMaintenanceIdempotentWrite({
    verifySession: sessionOk,
    store,
    maintenance: () => ({ active: maintenanceActive, retryAfterSeconds: 180 }),
    operation: 'POST:/api/v1/bookings/ack',
    method: 'POST',
    idempotencyKey: 'key-ack-200',
    payload: { ack: true },
    handler: async () => {
      executions += 1;
      throw new Error('Handler must NOT run on 200 replay during maintenance');
    },
  });

  assert.equal(replay200.status, 200);
  assert.equal(replay200.replayed, true);
  assert.equal(replay200.body.receiptNo, 'ACK-900');
  assert.equal(replay200.body.replayed, true);
  assert.equal(executions, 2);
});

test('Case 3: Conflicting payload hashes return 409 IDEMPOTENCY_CONFLICT (both normally and during maintenance)', async () => {
  const store = createInMemoryIdempotencyReceiptStore();
  let maintenanceActive = false;
  const sessionOk = () => ({
    ok: true as const,
    principal: { userId: ACTOR_A1, tenantId: TENANT_A, role: 'ADMIN' },
  });

  const first = await executeMaintenanceIdempotentWrite({
    verifySession: sessionOk,
    store,
    maintenance: () => ({ active: maintenanceActive }),
    operation: 'POST:/api/v1/quotes',
    method: 'POST',
    idempotencyKey: 'key-conflict-1',
    payload: { headcount: 10, ratePaise: 120_000 },
    handler: async () => ({ status: 201, body: { ok: true, quoteId: 'q-100' } }),
  });
  assert.equal(first.status, 201);

  // Normal window conflict -> 409 IDEMPOTENCY_CONFLICT
  const conflictNormal = await executeMaintenanceIdempotentWrite({
    verifySession: sessionOk,
    store,
    maintenance: () => ({ active: maintenanceActive }),
    operation: 'POST:/api/v1/quotes',
    method: 'POST',
    idempotencyKey: 'key-conflict-1',
    payload: { headcount: 11, ratePaise: 120_000 },
    handler: async () => {
      throw new Error('Handler must NOT run on conflict');
    },
  });
  assert.equal(conflictNormal.status, 409);
  assert.equal(conflictNormal.body.code, 'IDEMPOTENCY_CONFLICT');
  assert.equal(conflictNormal.replayed, false);

  // Maintenance window conflict -> STILL 409 IDEMPOTENCY_CONFLICT (not 503!)
  maintenanceActive = true;
  const conflictMaint = await executeMaintenanceIdempotentWrite({
    verifySession: sessionOk,
    store,
    maintenance: () => ({ active: maintenanceActive, retryAfterSeconds: 240 }),
    operation: 'POST:/api/v1/quotes',
    method: 'POST',
    idempotencyKey: 'key-conflict-1',
    payload: { headcount: 12, ratePaise: 120_000 },
    handler: async () => {
      throw new Error('Handler must NOT run on maintenance conflict');
    },
  });
  assert.equal(conflictMaint.status, 409);
  assert.equal(conflictMaint.body.code, 'IDEMPOTENCY_CONFLICT');

  // Original receipt remains intact for authentic replay
  const cleanReplay = await executeMaintenanceIdempotentWrite({
    verifySession: sessionOk,
    store,
    maintenance: () => ({ active: maintenanceActive }),
    operation: 'POST:/api/v1/quotes',
    method: 'POST',
    idempotencyKey: 'key-conflict-1',
    payload: { headcount: 10, ratePaise: 120_000 },
    handler: async () => {
      throw new Error('Handler must NOT run on clean replay');
    },
  });
  assert.equal(cleanReplay.status, 201);
  assert.equal(cleanReplay.replayed, true);
  assert.equal(cleanReplay.body.quoteId, 'q-100');
});

test('Case 4: Brand-new writes during maintenance return 503 MAINTENANCE_ACTIVE with Retry-After and do NOT burn the key', async () => {
  const store = createInMemoryIdempotencyReceiptStore();
  let maintenanceActive = true;
  let handlerRuns = 0;

  const sessionOk = () => ({
    ok: true as const,
    principal: { userId: ACTOR_A1, tenantId: TENANT_A, role: 'BUYER' },
  });

  // 4a. Brand-new keyed write during maintenance -> 503 + Retry-After + handler NOT executed
  const blocked = await executeMaintenanceIdempotentWrite({
    verifySession: sessionOk,
    store,
    maintenance: () => ({ active: maintenanceActive, retryAfterSeconds: 420 }),
    operation: 'POST:/api/v1/bookings',
    method: 'POST',
    idempotencyKey: 'brand-new-key-during-maint',
    payload: { title: 'Banquet Shift' },
    handler: async () => {
      handlerRuns += 1;
      return { status: 201, body: { ok: true, id: 'bk-new' } };
    },
  });

  assert.equal(blocked.status, 503);
  assert.equal(blocked.body.code, 'MAINTENANCE_ACTIVE');
  assert.equal(blocked.headers['Retry-After'], '420');
  assert.equal(blocked.replayed, false);
  assert.equal(blocked.burnedKey, false);
  assert.equal(handlerRuns, 0);
  assert.equal(store.size(), 0);

  // 4b. Unkeyed write during maintenance -> also 503 MAINTENANCE_ACTIVE + Retry-After
  const blockedNoKey = await executeMaintenanceIdempotentWrite({
    verifySession: sessionOk,
    store,
    maintenance: () => ({ active: true, retryAfterSeconds: 90 }),
    operation: 'POST:/api/v1/bookings',
    method: 'POST',
    idempotencyKey: undefined,
    payload: { title: 'Banquet Shift' },
    handler: async () => {
      handlerRuns += 1;
      return { status: 201, body: { ok: true } };
    },
  });
  assert.equal(blockedNoKey.status, 503);
  assert.equal(blockedNoKey.body.code, 'MAINTENANCE_ACTIVE');
  assert.equal(blockedNoKey.headers['Retry-After'], '90');
  assert.equal(handlerRuns, 0);

  // 4c. Fail-closed if maintenance provider throws
  const blockedProviderErr = await executeMaintenanceIdempotentWrite({
    verifySession: sessionOk,
    store,
    maintenance: async () => {
      throw new Error('maintenance config DB unreachable');
    },
    operation: 'POST:/api/v1/bookings',
    method: 'POST',
    idempotencyKey: 'brand-new-key-provider-err',
    payload: { title: 'Banquet Shift' },
    handler: async () => {
      handlerRuns += 1;
      return { status: 201, body: { ok: true } };
    },
  });
  assert.equal(blockedProviderErr.status, 503);
  assert.equal(blockedProviderErr.body.code, 'MAINTENANCE_ACTIVE');
  assert.equal(blockedProviderErr.headers['Retry-After'], '300');
  assert.equal(handlerRuns, 0);

  // 4d. Maintenance ends -> retrying SAME key succeeds cleanly (key was NOT burned!)
  maintenanceActive = false;
  const retriedAfterMaint = await executeMaintenanceIdempotentWrite({
    verifySession: sessionOk,
    store,
    maintenance: () => ({ active: maintenanceActive, retryAfterSeconds: 420 }),
    operation: 'POST:/api/v1/bookings',
    method: 'POST',
    idempotencyKey: 'brand-new-key-during-maint',
    payload: { title: 'Banquet Shift' },
    handler: async () => {
      handlerRuns += 1;
      return { status: 201, body: { ok: true, id: 'bk-new' } };
    },
  });

  assert.equal(retriedAfterMaint.status, 201);
  assert.equal(retriedAfterMaint.replayed, false);
  assert.equal(retriedAfterMaint.burnedKey, true);
  assert.equal(retriedAfterMaint.body.id, 'bk-new');
  assert.equal(handlerRuns, 1);
});

test('Case 5: Expired, revoked, and unauthenticated sessions return 401 FIRST (even during maintenance & with valid completed key)', async () => {
  const store = createInMemoryIdempotencyReceiptStore();
  let maintenanceActive = false;

  // Seed a completed receipt for ACTOR_A1 in TENANT_A
  const seeded = await executeMaintenanceIdempotentWrite({
    verifySession: () => ({
      ok: true,
      principal: { userId: ACTOR_A1, tenantId: TENANT_A, role: 'BUYER' },
    }),
    store,
    maintenance: () => maintenanceActive,
    operation: 'POST:/api/v1/bookings',
    method: 'POST',
    idempotencyKey: 'seeded-key-for-auth-check',
    payload: { title: 'Gala Dinner' },
    handler: async () => ({ status: 201, body: { ok: true, secretId: 'bk-secret' } }),
  });
  assert.equal(seeded.status, 201);

  maintenanceActive = true;

  // Live HTTP test wiring real `authenticateProductRequest` + `createInMemoryProductRepository`
  const pwHash = hashPassword('GuardAuth#2027!');
  const repo = createInMemoryProductRepository({
    seedUsers: [
      {
        id: ACTOR_A1,
        tenantId: TENANT_A,
        role: 'BUYER',
        email: 'buyer@tenant-a.test',
        displayName: 'Buyer A1',
        propertyId: null,
        passwordHash: pwHash,
      },
    ],
  });

  const nowSec = Math.floor(Date.now() / 1000);
  const activeJti = crypto.randomUUID();
  const activeToken = signProductSessionToken(
    {
      typ: PRODUCT_TOKEN_TYPE,
      aud: PRODUCT_TOKEN_AUDIENCE,
      sub: ACTOR_A1,
      tenantId: TENANT_A,
      role: 'BUYER',
      jti: activeJti,
      iat: nowSec,
      exp: nowSec + 3600,
    },
    TEST_PRODUCT_SECRET
  );
  await repo.createSession({
    tenantId: TENANT_A,
    jti: activeJti,
    userId: ACTOR_A1,
    tokenHash: hashToken(activeToken),
    audience: PRODUCT_TOKEN_AUDIENCE,
    expiresAt: new Date((nowSec + 3600) * 1000).toISOString(),
    revokedAt: null,
    createdAt: new Date(nowSec * 1000).toISOString(),
  });

  const revokedJti = crypto.randomUUID();
  const revokedToken = signProductSessionToken(
    {
      typ: PRODUCT_TOKEN_TYPE,
      aud: PRODUCT_TOKEN_AUDIENCE,
      sub: ACTOR_A1,
      tenantId: TENANT_A,
      role: 'BUYER',
      jti: revokedJti,
      iat: nowSec,
      exp: nowSec + 3600,
    },
    TEST_PRODUCT_SECRET
  );
  await repo.createSession({
    tenantId: TENANT_A,
    jti: revokedJti,
    userId: ACTOR_A1,
    tokenHash: hashToken(revokedToken),
    audience: PRODUCT_TOKEN_AUDIENCE,
    expiresAt: new Date((nowSec + 3600) * 1000).toISOString(),
    revokedAt: new Date(nowSec * 1000).toISOString(),
    createdAt: new Date((nowSec - 60) * 1000).toISOString(),
  });

  const expiredToken = signProductSessionToken(
    {
      typ: PRODUCT_TOKEN_TYPE,
      aud: PRODUCT_TOKEN_AUDIENCE,
      sub: ACTOR_A1,
      tenantId: TENANT_A,
      role: 'BUYER',
      jti: crypto.randomUUID(),
      iat: nowSec - 7200,
      exp: nowSec - 60,
    },
    TEST_PRODUCT_SECRET
  );

  const productApiCtx = createProductApiContext({
    nodeEnv: 'test',
    repository: repo,
    productSessionSecret: TEST_PRODUCT_SECRET,
    engineSessionSecret: TEST_SESSION_SECRET,
  });
  const verifySession = createProductSessionVerifier(productApiCtx);

  const server = http.createServer(async (req, res) => {
    const rawKey = req.headers['idempotency-key'];
    const idempotencyKey = Array.isArray(rawKey) ? rawKey[0] : rawKey;
    const result = await executeMaintenanceIdempotentWrite({
      req,
      verifySession,
      store,
      maintenance: () => ({ active: maintenanceActive, retryAfterSeconds: 120 }),
      operation: 'POST:/api/v1/bookings',
      method: req.method ?? 'POST',
      idempotencyKey,
      payload: { title: 'Gala Dinner' },
      handler: async () => ({ status: 201, body: { ok: true, created: true } }),
    });
    writeGuardResult(res, result);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 5a. Missing auth during maintenance with completed Idempotency-Key -> 401 (NOT 201 and NOT 503!)
    const unauthRes = await fetch(`${baseUrl}/test`, {
      method: 'POST',
      headers: { 'Idempotency-Key': 'seeded-key-for-auth-check', 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Gala Dinner' }),
    });
    assert.equal(unauthRes.status, 401);

    // 5b. Expired session during maintenance with completed Idempotency-Key -> 401 FIRST
    const expiredRes = await fetch(`${baseUrl}/test`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${expiredToken}`,
        'Idempotency-Key': 'seeded-key-for-auth-check',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title: 'Gala Dinner' }),
    });
    assert.equal(expiredRes.status, 401);

    // 5c. Revoked session during maintenance with completed Idempotency-Key -> 401 FIRST
    const revokedRes = await fetch(`${baseUrl}/test`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${revokedToken}`,
        'Idempotency-Key': 'seeded-key-for-auth-check',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title: 'Gala Dinner' }),
    });
    assert.equal(revokedRes.status, 401);

    // 5d. Valid active session CAN replay the completed receipt EVEN during active maintenance -> 201 replayed: true
    const validRes = await fetch(`${baseUrl}/test`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${activeToken}`,
        'Idempotency-Key': 'seeded-key-for-auth-check',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title: 'Gala Dinner' }),
    });
    assert.equal(validRes.status, 201);
    const validJson = (await validRes.json()) as Record<string, unknown>;
    assert.equal(validJson.replayed, true);
    assert.equal(validJson.secretId, 'bk-secret');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Case 6: Cross-tenant and cross-actor Idempotency-Key isolation prevents receipt leakage & false 409', async () => {
  const store = createInMemoryIdempotencyReceiptStore();
  let maintenanceActive = false;
  let countA = 0;
  let countB = 0;
  let countA2 = 0;

  // Tenant A stores receipt under shared key
  const resA = await executeMaintenanceIdempotentWrite({
    verifySession: () => ({ ok: true, principal: { userId: ACTOR_A1, tenantId: TENANT_A, role: 'BUYER' } }),
    store,
    maintenance: () => maintenanceActive,
    operation: 'POST:/api/v1/bookings',
    method: 'POST',
    idempotencyKey: 'shared-client-key-001',
    payload: { venue: 'Grand Palace', headcount: 20 },
    handler: async () => {
      countA += 1;
      return { status: 201, body: { ok: true, tenantReceipt: 'SECRET-A' } };
    },
  });
  assert.equal(resA.status, 201);
  assert.equal(resA.body.tenantReceipt, 'SECRET-A');

  // Tenant B sends SAME key + DIFFERENT payload -> succeeds as fresh Tenant B write (NO 409, NO Tenant A leak!)
  const resB = await executeMaintenanceIdempotentWrite({
    verifySession: () => ({ ok: true, principal: { userId: ACTOR_B1, tenantId: TENANT_B, role: 'BUYER' } }),
    store,
    maintenance: () => maintenanceActive,
    operation: 'POST:/api/v1/bookings',
    method: 'POST',
    idempotencyKey: 'shared-client-key-001',
    payload: { venue: 'Ocean Bay', headcount: 99 },
    handler: async () => {
      countB += 1;
      return { status: 201, body: { ok: true, tenantReceipt: 'SECRET-B' } };
    },
  });
  assert.equal(resB.status, 201);
  assert.equal(resB.replayed, false);
  assert.equal(resB.body.tenantReceipt, 'SECRET-B');

  // Same tenant A, DIFFERENT actor (ACTOR_A2) during maintenance: does NOT replay ACTOR_A1's receipt -> 503 MAINTENANCE_ACTIVE
  maintenanceActive = true;
  const resA2Maint = await executeMaintenanceIdempotentWrite({
    verifySession: () => ({ ok: true, principal: { userId: ACTOR_A2, tenantId: TENANT_A, role: 'BUYER' } }),
    store,
    maintenance: () => ({ active: maintenanceActive, retryAfterSeconds: 60 }),
    operation: 'POST:/api/v1/bookings',
    method: 'POST',
    idempotencyKey: 'shared-client-key-001',
    payload: { venue: 'Grand Palace', headcount: 20 },
    handler: async () => {
      countA2 += 1;
      return { status: 201, body: { ok: true } };
    },
  });
  assert.equal(resA2Maint.status, 503);
  assert.equal(resA2Maint.body.code, 'MAINTENANCE_ACTIVE');
  assert.equal(countA, 1);
  assert.equal(countB, 1);
  assert.equal(countA2, 0);
});

test('Case 7: Concurrent replay race executes write handler strictly once & detects concurrent payload mismatch cleanly', async () => {
  const store = createInMemoryIdempotencyReceiptStore();
  let maintenanceActive = false;
  let handlerExecutions = 0;

  const sessionOk = () => ({
    ok: true as const,
    principal: { userId: ACTOR_A1, tenantId: TENANT_A, role: 'AGENCY' },
  });

  // 7a. 5 parallel identical requests racing on the same Idempotency-Key
  const parallelSame = await Promise.all(
    Array.from({ length: 5 }, (_, idx) =>
      executeMaintenanceIdempotentWrite({
        verifySession: sessionOk,
        store,
        maintenance: () => maintenanceActive,
        operation: 'POST:/api/v1/quotes',
        method: 'POST',
        idempotencyKey: 'concurrent-race-key-1',
        payload: { bookingId: 'b-1', headcount: 15 },
        handler: async () => {
          handlerExecutions += 1;
          await new Promise((r) => setTimeout(r, 25));
          return {
            status: 201,
            body: { ok: true, createdByCall: idx, quoteRef: 'QT-RACE-1' },
          };
        },
      })
    )
  );

  assert.equal(handlerExecutions, 1);
  const freshOnes = parallelSame.filter((r) => !r.replayed);
  const replayedOnes = parallelSame.filter((r) => r.replayed);
  assert.equal(freshOnes.length, 1);
  assert.equal(replayedOnes.length, 4);
  for (const r of parallelSame) {
    assert.equal(r.status, 201);
    assert.equal(r.body.quoteRef, 'QT-RACE-1');
  }

  // 7b. Parallel conflicting race: first succeeds (201), second with different payload fails closed (409)
  let conflictExecutions = 0;
  const [firstRacer, conflictingRacer] = await Promise.all([
    executeMaintenanceIdempotentWrite({
      verifySession: sessionOk,
      store,
      maintenance: () => maintenanceActive,
      operation: 'POST:/api/v1/quotes',
      method: 'POST',
      idempotencyKey: 'concurrent-conflict-race',
      payload: { headcount: 10 },
      handler: async () => {
        conflictExecutions += 1;
        await new Promise((r) => setTimeout(r, 25));
        return { status: 201, body: { ok: true, quoteRef: 'QT-WINNER' } };
      },
    }),
    executeMaintenanceIdempotentWrite({
      verifySession: sessionOk,
      store,
      maintenance: () => maintenanceActive,
      operation: 'POST:/api/v1/quotes',
      method: 'POST',
      idempotencyKey: 'concurrent-conflict-race',
      payload: { headcount: 99 },
      handler: async () => {
        conflictExecutions += 1;
        return { status: 201, body: { ok: true, quoteRef: 'QT-LOSER' } };
      },
    }),
  ]);

  assert.equal(conflictExecutions, 1);
  assert.equal(firstRacer.status, 201);
  assert.equal(conflictingRacer.status, 409);
  assert.equal(conflictingRacer.body.code, 'IDEMPOTENCY_CONFLICT');

  // 7c. Parallel replays during active maintenance window
  maintenanceActive = true;
  const maintReplays = await Promise.all(
    Array.from({ length: 4 }, () =>
      executeMaintenanceIdempotentWrite({
        verifySession: sessionOk,
        store,
        maintenance: () => ({ active: maintenanceActive, retryAfterSeconds: 300 }),
        operation: 'POST:/api/v1/quotes',
        method: 'POST',
        idempotencyKey: 'concurrent-race-key-1',
        payload: { bookingId: 'b-1', headcount: 15 },
        handler: async () => {
          throw new Error('Must never invoke handler during maintenance replay');
        },
      })
    )
  );
  for (const r of maintReplays) {
    assert.equal(r.status, 201);
    assert.equal(r.replayed, true);
    assert.equal(r.body.quoteRef, 'QT-RACE-1');
  }
});
