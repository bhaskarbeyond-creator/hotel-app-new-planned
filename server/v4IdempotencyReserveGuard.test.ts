import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  IDEMPOTENT_REPLAYED_HEADER,
  type PgPoolLike,
  type PgPooledClient,
  createInMemoryIdempotencyStore,
  createPgIdempotencyStore,
  executeWithIdempotencyGuard,
  handleHttpIdempotency,
} from './v4IdempotencyReserveGuard';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const ACTOR_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACTOR_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

test('01. 5-way concurrent race executes handler strictly once; 4 competitors fail closed with 409 IDEMPOTENCY_IN_FLIGHT', async () => {
  const store = createInMemoryIdempotencyStore();
  let executionCount = 0;
  let releaseBarrier!: () => void;
  const barrier = new Promise<void>((resolve) => {
    releaseBarrier = resolve;
  });

  const input = {
    tenantId: TENANT_A,
    actorId: ACTOR_1,
    method: 'POST',
    path: '/api/v1/payouts/disburse',
    idempotencyKey: 'idem-race-5way-001',
    body: { payoutBatchId: 'batch-01', amountPaise: '250000' },
  };

  // Trigger 5 concurrent requests before the first finishes execution
  const promises = Array.from({ length: 5 }, () =>
    executeWithIdempotencyGuard({ store }, input, async () => {
      executionCount += 1;
      await barrier;
      return {
        status: 201,
        body: { ok: true, batchId: 'batch-01', run: executionCount },
      };
    })
  );

  // Allow microtasks to settle while handler #1 is blocked at barrier
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(executionCount, 1);

  releaseBarrier();
  const outcomes = await Promise.all(promises);

  assert.equal(executionCount, 1);
  const winners = outcomes.filter((o) => o.ok === true);
  const inFlightConflicts = outcomes.filter((o) => o.ok === false);

  assert.equal(winners.length, 1);
  assert.equal(inFlightConflicts.length, 4);

  assert.equal(winners[0].status, 201);
  assert.equal(winners[0].replayed, false);
  assert.equal(winners[0].headers[IDEMPOTENT_REPLAYED_HEADER], undefined);

  for (const loser of inFlightConflicts) {
    assert.equal(loser.status, 409);
    assert.equal(loser.code, 'IDEMPOTENCY_IN_FLIGHT');
    assert.equal(loser.retryable, true);
  }
});

test('02. Completed request serves memoized 200/201 replay with Idempotent-Replayed: true and equivalent key-ordered JSON', async () => {
  const store = createInMemoryIdempotencyStore();
  let executions = 0;

  const first = await executeWithIdempotencyGuard(
    { store },
    {
      tenantId: TENANT_A,
      actorId: ACTOR_1,
      method: 'POST',
      path: '/api/v1/bookings',
      idempotencyKey: 'idem-replay-002',
      body: { shiftDate: '2026-12-31', headcount: 12 },
    },
    async () => {
      executions += 1;
      return {
        status: 201,
        headers: { 'X-Resource-Id': 'bk_001' },
        body: { ok: true, bookingId: 'bk_001', nested: { count: 12 } },
      };
    }
  );

  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.status, 201);
  assert.equal(first.replayed, false);
  assert.equal(first.headers[IDEMPOTENT_REPLAYED_HEADER], undefined);

  // Mutating returned body must NOT corrupt memoized copy
  (first.body as { nested: { count: number } }).nested.count = 999;

  // Replay with reordered JSON keys -> identical canonical SHA-256 hash
  const replay = await executeWithIdempotencyGuard(
    { store },
    {
      tenantId: TENANT_A,
      actorId: ACTOR_1,
      method: 'POST',
      path: '/api/v1/bookings',
      idempotencyKey: 'idem-replay-002',
      body: { headcount: 12, shiftDate: '2026-12-31' },
    },
    async () => {
      executions += 1;
      return { status: 200, body: { shouldNeverExecute: true } };
    }
  );

  assert.equal(executions, 1);
  assert.equal(replay.ok, true);
  if (!replay.ok) return;
  assert.equal(replay.status, 201);
  assert.equal(replay.replayed, true);
  assert.equal(replay.headers[IDEMPOTENT_REPLAYED_HEADER], 'true');
  assert.equal(replay.headers['X-Resource-Id'], 'bk_001');
  assert.deepEqual(replay.body, { ok: true, bookingId: 'bk_001', nested: { count: 12 } });
});

test('03. Payload SHA-256 mismatch returns 409 IDEMPOTENCY_CONFLICT for both completed and in-flight entries', async () => {
  const store = createInMemoryIdempotencyStore();

  // Case A: completed payload mismatch
  await executeWithIdempotencyGuard(
    { store },
    {
      tenantId: TENANT_A,
      actorId: ACTOR_1,
      method: 'POST',
      path: '/api/v1/settlements',
      idempotencyKey: 'idem-mismatch-003',
      body: { amountPaise: '10000' },
    },
    async () => ({ status: 200, body: { settled: true } })
  );

  const mismatchCompleted = await executeWithIdempotencyGuard(
    { store },
    {
      tenantId: TENANT_A,
      actorId: ACTOR_1,
      method: 'POST',
      path: '/api/v1/settlements',
      idempotencyKey: 'idem-mismatch-003',
      body: { amountPaise: '99999' },
    },
    async () => {
      assert.fail('Handler must not execute on payload mismatch');
    }
  );
  assert.equal(mismatchCompleted.ok, false);
  if (!mismatchCompleted.ok) {
    assert.equal(mismatchCompleted.status, 409);
    assert.equal(mismatchCompleted.code, 'IDEMPOTENCY_CONFLICT');
    assert.equal(mismatchCompleted.retryable, false);
  }

  // Case B: concurrent in-flight payload mismatch
  let releaseFlight!: () => void;
  const flightLock = new Promise<void>((r) => {
    releaseFlight = r;
  });
  const firstFlight = executeWithIdempotencyGuard(
    { store },
    {
      tenantId: TENANT_A,
      actorId: ACTOR_1,
      method: 'POST',
      path: '/api/v1/settlements',
      idempotencyKey: 'idem-inflight-mismatch-003',
      body: { amountPaise: '50000' },
    },
    async () => {
      await flightLock;
      return { status: 200, body: { ok: true } };
    }
  );
  await Promise.resolve();

  const secondMismatch = await executeWithIdempotencyGuard(
    { store },
    {
      tenantId: TENANT_A,
      actorId: ACTOR_1,
      method: 'POST',
      path: '/api/v1/settlements',
      idempotencyKey: 'idem-inflight-mismatch-003',
      body: { amountPaise: '75000' },
    },
    async () => {
      assert.fail('Handler must not execute');
    }
  );
  assert.equal(secondMismatch.ok, false);
  if (!secondMismatch.ok) {
    assert.equal(secondMismatch.status, 409);
    assert.equal(secondMismatch.code, 'IDEMPOTENCY_CONFLICT');
  }
  releaseFlight();
  await firstFlight;
});

test('04. Strict scoping isolates tenant, actor, method, and path without cross-leakage', async () => {
  const store = createInMemoryIdempotencyStore();
  let runs = 0;

  const base = {
    tenantId: TENANT_A,
    actorId: ACTOR_1,
    method: 'POST',
    path: '/api/v1/shifts',
    idempotencyKey: 'shared-idem-key-004',
    body: { shift: 'evening' },
  };

  const resTenantA = await executeWithIdempotencyGuard({ store }, base, async () => {
    runs += 1;
    return { status: 201, body: { tenant: 'A', run: runs } };
  });
  const resTenantB = await executeWithIdempotencyGuard(
    { store },
    { ...base, tenantId: TENANT_B },
    async () => {
      runs += 1;
      return { status: 201, body: { tenant: 'B', run: runs } };
    }
  );
  const resActor2 = await executeWithIdempotencyGuard(
    { store },
    { ...base, actorId: ACTOR_2 },
    async () => {
      runs += 1;
      return { status: 201, body: { actor: 2, run: runs } };
    }
  );
  const resPatch = await executeWithIdempotencyGuard(
    { store },
    { ...base, method: 'PATCH' },
    async () => {
      runs += 1;
      return { status: 200, body: { method: 'PATCH', run: runs } };
    }
  );
  const resOtherPath = await executeWithIdempotencyGuard(
    { store },
    { ...base, path: '/api/v1/shifts/cancel' },
    async () => {
      runs += 1;
      return { status: 200, body: { path: 'cancel', run: runs } };
    }
  );

  assert.equal(runs, 5);
  assert.equal(resTenantA.ok && !resTenantA.replayed && (resTenantA.body as { tenant: string }).tenant === 'A', true);
  assert.equal(resTenantB.ok && !resTenantB.replayed && (resTenantB.body as { tenant: string }).tenant === 'B', true);
  assert.equal(resActor2.ok && !resActor2.replayed && (resActor2.body as { actor: number }).actor === 2, true);
  assert.equal(resPatch.ok && !resPatch.replayed && (resPatch.body as { method: string }).method === 'PATCH', true);
  assert.equal(resOtherPath.ok && !resOtherPath.replayed && (resOtherPath.body as { path: string }).path === 'cancel', true);
});

test('05. Rolls back IN_FLIGHT reservation on handler throw or stale lease expiration so retry executes cleanly', async () => {
  const store = createInMemoryIdempotencyStore();
  let attempt = 0;

  await assert.rejects(
    executeWithIdempotencyGuard(
      { store },
      {
        tenantId: TENANT_A,
        actorId: ACTOR_1,
        method: 'POST',
        path: '/api/v1/invoices',
        idempotencyKey: 'idem-throw-retry-005',
        body: { invoiceNo: 'INV-100' },
      },
      async () => {
        attempt += 1;
        throw new Error('TRANSIENT_DOWNSTREAM_TIMEOUT');
      }
    ),
    /TRANSIENT_DOWNSTREAM_TIMEOUT/
  );

  const retrySuccess = await executeWithIdempotencyGuard(
    { store },
    {
      tenantId: TENANT_A,
      actorId: ACTOR_1,
      method: 'POST',
      path: '/api/v1/invoices',
      idempotencyKey: 'idem-throw-retry-005',
      body: { invoiceNo: 'INV-100' },
    },
    async () => {
      attempt += 1;
      return { status: 201, body: { ok: true, attempt } };
    }
  );

  assert.equal(attempt, 2);
  assert.equal(retrySuccess.ok, true);
  if (retrySuccess.ok) {
    assert.equal(retrySuccess.replayed, false);
    assert.deepEqual(retrySuccess.body, { ok: true, attempt: 2 });
  }

  // Verify stale lease expiration permits atomic takeover
  let clockMs = 1_000_000;
  let releaseStuck!: () => void;
  const stuck = new Promise<void>((r) => {
    releaseStuck = r;
  });
  const hungRequest = executeWithIdempotencyGuard(
    { store, now: () => clockMs },
    {
      tenantId: TENANT_A,
      actorId: ACTOR_1,
      method: 'POST',
      path: '/api/v1/invoices',
      idempotencyKey: 'idem-stale-lease-005',
      leaseMs: 5_000,
      body: { invoiceNo: 'INV-200' },
    },
    async () => {
      await stuck;
      return { status: 200, body: { staleWinner: true } };
    }
  );
  await Promise.resolve();

  clockMs += 10_000; // advance past 5,000ms lease
  const recovered = await executeWithIdempotencyGuard(
    { store, now: () => clockMs },
    {
      tenantId: TENANT_A,
      actorId: ACTOR_1,
      method: 'POST',
      path: '/api/v1/invoices',
      idempotencyKey: 'idem-stale-lease-005',
      leaseMs: 5_000,
      body: { invoiceNo: 'INV-200' },
    },
    async () => ({ status: 201, body: { recovered: true } })
  );
  assert.equal(recovered.ok, true);
  if (recovered.ok) {
    assert.equal(recovered.status, 201);
    assert.deepEqual(recovered.body, { recovered: true });
  }
  releaseStuck();
  await hungRequest;
});

test('06. PG adapter executes parameterized INSERT ... ON CONFLICT DO NOTHING with RLS GUC and fails closed 503 when unconfigured', async () => {
  const unconfiguredStore = createPgIdempotencyStore(null);
  const unconfiguredRes = await executeWithIdempotencyGuard(
    { store: unconfiguredStore },
    {
      tenantId: TENANT_A,
      actorId: ACTOR_1,
      method: 'POST',
      path: '/api/v1/payouts',
      idempotencyKey: 'idem-pg-503',
      body: { a: 1 },
    },
    async () => ({ status: 200, body: { ok: true } })
  );
  assert.equal(unconfiguredRes.ok, false);
  if (!unconfiguredRes.ok) {
    assert.equal(unconfiguredRes.status, 503);
    assert.equal(unconfiguredRes.code, 'DB_UNCONFIGURED');
  }

  // Simulated PostgreSQL store recording executed parameterized queries
  const queries: Array<{ text: string; values: readonly unknown[] }> = [];
  const tableRows = new Map<string, Record<string, unknown>>();

  const fakePool: PgPoolLike = {
    async connect(): Promise<PgPooledClient> {
      return {
        query: (text, values = []) => fakePool.query(text, values),
        release: () => {},
      };
    },
    async query<R extends Record<string, unknown>>(
      text: string,
      values: readonly unknown[] = []
    ): Promise<{ rowCount: number | null; rows: R[] }> {
      queries.push({ text: text.trim(), values });
      const sql = text.trim();
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
        return { rowCount: 0, rows: [] };
      }
      if (sql.startsWith("SELECT set_config('app.tenant_id'")) {
        return { rowCount: 1, rows: [] };
      }
      if (sql.startsWith('DELETE FROM') && sql.includes('record_expires_at_ms <=')) {
        const key = `${values[0]}|${values[1]}|${values[2]}|${values[3]}|${values[4]}`;
        const row = tableRows.get(key);
        if (row && Number(row.record_expires_at_ms) <= Number(values[5])) {
          tableRows.delete(key);
          return { rowCount: 1, rows: [] };
        }
        return { rowCount: 0, rows: [] };
      }
      if (sql.startsWith('INSERT INTO') && sql.includes('ON CONFLICT')) {
        const key = `${values[0]}|${values[1]}|${values[2]}|${values[3]}|${values[4]}`;
        if (tableRows.has(key)) {
          return { rowCount: 0, rows: [] };
        }
        tableRows.set(key, {
          tenant_id: values[0],
          actor_id: values[1],
          method: values[2],
          path: values[3],
          idempotency_key: values[4],
          status: 'IN_FLIGHT',
          reservation_id: values[5],
          request_hash: values[6],
          lease_expires_at_ms: values[7],
          record_expires_at_ms: values[8],
          response_status: null,
          response_headers: null,
          response_body: null,
        });
        return {
          rowCount: 1,
          rows: [{ reservation_id: values[5] } as unknown as R],
        };
      }
      if (sql.startsWith('SELECT status, reservation_id')) {
        const key = `${values[0]}|${values[1]}|${values[2]}|${values[3]}|${values[4]}`;
        const row = tableRows.get(key);
        return { rowCount: row ? 1 : 0, rows: row ? [row as unknown as R] : [] };
      }
      if (sql.startsWith('UPDATE') && sql.includes("SET status = 'COMPLETED'")) {
        const key = `${values[0]}|${values[1]}|${values[2]}|${values[3]}|${values[4]}`;
        const row = tableRows.get(key);
        if (row && row.reservation_id === values[5] && row.status === 'IN_FLIGHT') {
          row.status = 'COMPLETED';
          row.response_status = values[6];
          row.response_headers = JSON.parse(String(values[7]));
          row.response_body = JSON.parse(String(values[8]));
          row.lease_expires_at_ms = values[9];
          row.record_expires_at_ms = values[9];
          return { rowCount: 1, rows: [] };
        }
        return { rowCount: 0, rows: [] };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };

  const pgStore = createPgIdempotencyStore(fakePool);
  const firstPg = await executeWithIdempotencyGuard(
    { store: pgStore },
    {
      tenantId: TENANT_A,
      actorId: ACTOR_1,
      method: 'POST',
      path: '/api/v1/ledger/commit',
      idempotencyKey: 'idem-pg-sql-006',
      body: { entry: 'cr_100' },
    },
    async () => ({ status: 201, body: { committed: true } })
  );
  assert.equal(firstPg.ok && firstPg.status === 201 && !firstPg.replayed, true);

  const replayPg = await executeWithIdempotencyGuard(
    { store: pgStore },
    {
      tenantId: TENANT_A,
      actorId: ACTOR_1,
      method: 'POST',
      path: '/api/v1/ledger/commit',
      idempotencyKey: 'idem-pg-sql-006',
      body: { entry: 'cr_100' },
    },
    async () => {
      assert.fail('Should replay without invoking handler');
    }
  );
  assert.equal(replayPg.ok && replayPg.status === 201 && replayPg.replayed === true, true);
  assert.equal(
    queries.some((q) => q.text.includes('ON CONFLICT (tenant_id, actor_id, method, path, idempotency_key) DO NOTHING')),
    true
  );
  assert.equal(
    queries.some((q) => q.text.includes("SELECT set_config('app.tenant_id', $1, true)")),
    true
  );
  assert.equal(
    queries.every((q) => !q.text.includes('idem-pg-sql-006')),
    true
  );
});

test('07. HTTP middleware wires Idempotency-Key header, 400 validation, Idempotent-Replayed: true, and 409 conflict over HTTP', async () => {
  const store = createInMemoryIdempotencyStore();
  let sideEffects = 0;

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      void handleHttpIdempotency(
        req,
        res,
        {
          deps: { store },
          tenantId: TENANT_A,
          actorId: ACTOR_1,
          path: req.url ?? '/api/v1/orders',
          body: rawBody,
        },
        async () => {
          sideEffects += 1;
          return {
            status: 201,
            body: { ok: true, orderId: 'ord_007', count: sideEffects },
          };
        }
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const addr = server.address() as { port: number };
    const url = `http://127.0.0.1:${addr.port}/api/v1/orders`;

    // 1. Missing Idempotency-Key fails closed 400
    const missingRes = await fetch(url, {
      method: 'POST',
      body: JSON.stringify({ qty: 5 }),
    });
    assert.equal(missingRes.status, 400);
    const missingJson = (await missingRes.json()) as { code: string };
    assert.equal(missingJson.code, 'IDEMPOTENCY_KEY_REQUIRED');

    // 2. First execution -> 201 without Idempotent-Replayed header
    const firstRes = await fetch(url, {
      method: 'POST',
      headers: { 'Idempotency-Key': 'http-idem-007' },
      body: JSON.stringify({ qty: 5 }),
    });
    assert.equal(firstRes.status, 201);
    assert.equal(firstRes.headers.get('idempotent-replayed'), null);
    assert.deepEqual(await firstRes.json(), { ok: true, orderId: 'ord_007', count: 1 });

    // 3. Matching replay -> 201 with Idempotent-Replayed: true
    const replayRes = await fetch(url, {
      method: 'POST',
      headers: { 'Idempotency-Key': 'http-idem-007' },
      body: JSON.stringify({ qty: 5 }),
    });
    assert.equal(replayRes.status, 201);
    assert.equal(replayRes.headers.get('idempotent-replayed'), 'true');
    assert.deepEqual(await replayRes.json(), { ok: true, orderId: 'ord_007', count: 1 });
    assert.equal(sideEffects, 1);

    // 4. Mismatched payload -> 409 IDEMPOTENCY_CONFLICT
    const conflictRes = await fetch(url, {
      method: 'POST',
      headers: { 'Idempotency-Key': 'http-idem-007' },
      body: JSON.stringify({ qty: 9 }),
    });
    assert.equal(conflictRes.status, 409);
    const conflictJson = (await conflictRes.json()) as { code: string };
    assert.equal(conflictJson.code, 'IDEMPOTENCY_CONFLICT');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
