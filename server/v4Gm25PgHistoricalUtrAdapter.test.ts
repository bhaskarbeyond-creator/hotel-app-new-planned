import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  Gm25PgHistoricalUtrAdapter,
  Gm25PgHistoricalUtrError,
  SQL_INSERT_033K_HISTORICAL_UTR,
  SQL_SELECT_033K_HISTORICAL_UTR,
  SQL_SET_TENANT_RLS_GUC,
  type PgPoolLike,
  type PgQueryResult,
  type PgQueryResultRow,
} from './gm25/gm25PgHistoricalUtrAdapter';
import type { HistoricalUtrIndex } from './gm25/gm25SignedReceiptAndUtrGuard';

interface FakeQueryLog {
  text: string;
  values?: readonly unknown[];
}

function createFakePgPool(options: { simulateRlsViolationOnMissingGuc?: boolean } = {}) {
  const queries: FakeQueryLog[] = [];
  const rowsByKey = new Map<string, Record<string, string>>();
  let releasedCount = 0;

  async function executeQuery<R = PgQueryResultRow>(
    text: string,
    values: readonly unknown[] = [],
    txState: { activeTenantGuc: string | null }
  ): Promise<PgQueryResult<R>> {
    queries.push({ text, values });

    if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') {
      if (text === 'COMMIT' || text === 'ROLLBACK') {
        txState.activeTenantGuc = null;
      }
      return { rows: [] as R[], rowCount: 0 };
    }

    if (text === SQL_SET_TENANT_RLS_GUC) {
      txState.activeTenantGuc = String(values[0] ?? '');
      return { rows: [] as R[], rowCount: 1 };
    }

    const tenantId = String(values[0] ?? '');
    if (options.simulateRlsViolationOnMissingGuc && txState.activeTenantGuc !== tenantId) {
      const rlsErr = new Error('new row violates row-level security policy for table "gm25_historical_utrs"') as Error & {
        code?: string;
      };
      rlsErr.code = '42501';
      throw rlsErr;
    }

    const normalizedUtr = String(values[1] ?? '');
    const key = `${tenantId}|${normalizedUtr}`;

    if (text === SQL_INSERT_033K_HISTORICAL_UTR) {
      if (rowsByKey.has(key)) {
        const pgErr = new Error('duplicate key value violates unique constraint "uq_gm25_historical_utrs_tenant_utr"') as Error & {
          code?: string;
          constraint?: string;
        };
        pgErr.code = '23505';
        pgErr.constraint = 'uq_gm25_historical_utrs_tenant_utr';
        throw pgErr;
      }
      const inserted = {
        tenant_id: tenantId,
        normalized_utr: normalizedUtr,
        settlement_id: String(values[2] ?? ''),
        settled_at: String(values[3] ?? ''),
        amount_paise: String(values[4] ?? '0'),
        worker_fee_paise: String(values[5] ?? '0'),
        created_at: '2026-12-31T12:00:05.000Z',
      };
      rowsByKey.set(key, inserted);
      return { rows: [inserted as unknown as R], rowCount: 1 };
    }

    if (text === SQL_SELECT_033K_HISTORICAL_UTR) {
      const found = rowsByKey.get(key);
      return {
        rows: found ? ([found as unknown as R]) : ([] as R[]),
        rowCount: found ? 1 : 0,
      };
    }

    throw new Error(`Unexpected SQL in test: ${text}`);
  }

  const rootTxState = { activeTenantGuc: null as string | null };
  const pool: PgPoolLike & { queries: FakeQueryLog[]; releasedCount: () => number } = {
    queries,
    releasedCount: () => releasedCount,
    async query<R = PgQueryResultRow>(text: string, values: readonly unknown[] = []) {
      return executeQuery<R>(text, values, rootTxState);
    },
    async connect() {
      const connTxState = { activeTenantGuc: null as string | null };
      return {
        async query<R = PgQueryResultRow>(text: string, values: readonly unknown[] = []) {
          return executeQuery<R>(text, values, connTxState);
        },
        release() {
          releasedCount += 1;
        },
      };
    },
  };

  return pool;
}

test('01. Missing/null pool or client fails closed with explicit 503 DB_UNCONFIGURED (zero fake fallback)', async () => {
  const adapter = new Gm25PgHistoricalUtrAdapter(null);

  await assert.rejects(
    () => adapter.hasSettledUtr('ten_alpha_01', 'UTR_AXIS_001'),
    (err: unknown) =>
      err instanceof Gm25PgHistoricalUtrError &&
      err.status === 503 &&
      err.code === 'DB_UNCONFIGURED'
  );

  await assert.rejects(
    () =>
      adapter.recordSettledUtr({
        tenantId: 'ten_alpha_01',
        utrReference: 'UTR_AXIS_001',
        settlementId: 'stl_01',
        settledAtIso: '2026-12-31T12:00:00.000Z',
        amountPaise: 116_000n,
      }),
    (err: unknown) =>
      err instanceof Gm25PgHistoricalUtrError &&
      err.status === 503 &&
      err.code === 'DB_UNCONFIGURED'
  );
});

test('02. All SQL statements are strictly parameterized ($1..$n matches values.length) with zero interpolation', async () => {
  const pool = createFakePgPool();
  const adapter = new Gm25PgHistoricalUtrAdapter(pool, { bindTenantRlsOnWrite: true });

  await adapter.recordSettledUtr({
    tenantId: 'ten_alpha_01',
    utrReference: 'UTR_PARAM_100',
    settlementId: 'stl_param_01',
    settledAtIso: '2026-12-31T12:00:00.000Z',
    amountPaise: 250_000n,
    workerFeePaise: 0n,
  });

  await adapter.getSettledUtr('ten_alpha_01', 'UTR_PARAM_100');

  assert.ok(pool.queries.length >= 4);
  for (const call of pool.queries) {
    assert.ok(!call.text.includes('${'));
    if (call.text === 'BEGIN' || call.text === 'COMMIT' || call.text === 'ROLLBACK') {
      continue;
    }
    const placeholders = [...call.text.matchAll(/\$(\d+)/g)].map((m) => Number(m[1]));
    const uniqueMax = Math.max(...placeholders);
    assert.equal(uniqueMax, call.values?.length ?? 0);
  }
});

test('03. UTR normalization (trim + uppercase) applies consistently before both INSERT and SELECT', async () => {
  const pool = createFakePgPool();
  const adapter = new Gm25PgHistoricalUtrAdapter(pool);

  const inserted = await adapter.recordSettledUtr({
    tenantId: 'ten_alpha_01',
    utrReference: '  utr_case_norm_99  ',
    settlementId: 'stl_norm_01',
    settledAtIso: '2026-12-31T12:00:00.000Z',
    amountPaise: '500000',
  });

  assert.equal(inserted.ok, true);
  if (inserted.ok) {
    assert.equal(inserted.record.normalizedUtr, 'UTR_CASE_NORM_99');
  }

  const found = await adapter.getSettledUtr('ten_alpha_01', '\tUtr_Case_Norm_99 ');
  assert.ok(found);
  assert.equal(found.normalizedUtr, 'UTR_CASE_NORM_99');
  assert.equal(pool.queries[0].values?.[1], 'UTR_CASE_NORM_99');
  assert.equal(pool.queries[1].values?.[1], 'UTR_CASE_NORM_99');
});

test('04. PostgreSQL 23505 unique violation maps deterministically to 409 DUPLICATE_UTR conflict', async () => {
  const pool = createFakePgPool();
  const adapter = new Gm25PgHistoricalUtrAdapter(pool);

  const first = await adapter.recordSettledUtr({
    tenantId: 'ten_alpha_01',
    utrReference: 'utr_replay_500',
    settlementId: 'stl_first_01',
    settledAtIso: '2026-12-30T10:00:00.000Z',
    amountPaise: 116_000n,
  });
  assert.equal(first.ok, true);

  const duplicate = await adapter.recordSettledUtr({
    tenantId: 'ten_alpha_01',
    utrReference: '  UTR_REPLAY_500 ',
    settlementId: 'stl_second_02',
    settledAtIso: '2026-12-31T10:00:00.000Z',
    amountPaise: 116_000n,
  });

  assert.equal(duplicate.ok, false);
  if (!duplicate.ok) {
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.code, 'DUPLICATE_UTR');
    assert.equal(duplicate.existingRecord?.settlementId, 'stl_first_01');
  }
});

test('05. Cross-tenant isolation: same normalized UTR on Tenant A and Tenant B succeeds independently', async () => {
  const pool = createFakePgPool();
  const adapter = new Gm25PgHistoricalUtrAdapter(pool);

  const resA = await adapter.recordSettledUtr({
    tenantId: 'ten_alpha_01',
    utrReference: 'UTR_SHARED_TENANT_01',
    settlementId: 'stl_a_1',
    settledAtIso: '2026-12-31T08:00:00.000Z',
    amountPaise: 100_000n,
  });
  const resB = await adapter.recordSettledUtr({
    tenantId: 'ten_beta_02',
    utrReference: 'utr_shared_tenant_01',
    settlementId: 'stl_b_1',
    settledAtIso: '2026-12-31T09:00:00.000Z',
    amountPaise: 200_000n,
  });

  assert.equal(resA.ok, true);
  assert.equal(resB.ok, true);
  const rowA = await adapter.getSettledUtr('ten_alpha_01', 'UTR_SHARED_TENANT_01');
  const rowB = await adapter.getSettledUtr('ten_beta_02', 'UTR_SHARED_TENANT_01');
  assert.equal(rowA?.settlementId, 'stl_a_1');
  assert.equal(rowB?.settlementId, 'stl_b_1');
});

test('06. worker_fee_paise === "0" enforced fail-closed BEFORE issuing any SQL', async () => {
  const pool = createFakePgPool();
  const adapter = new Gm25PgHistoricalUtrAdapter(pool);

  for (const badFee of [1n, '1', 100n, '50']) {
    await assert.rejects(
      () =>
        adapter.recordSettledUtr({
          tenantId: 'ten_alpha_01',
          utrReference: 'UTR_FEE_GUARD_01',
          settlementId: 'stl_fee_01',
          settledAtIso: '2026-12-31T10:00:00.000Z',
          amountPaise: 100_000n,
          workerFeePaise: badFee,
        }),
      (err: unknown) =>
        err instanceof Gm25PgHistoricalUtrError &&
        err.status === 422 &&
        err.code === 'NON_ZERO_WORKER_FEE_FORBIDDEN'
    );
  }
  assert.equal(pool.queries.length, 0);
});

test('07. Strict BigInt / decimal-string paise preserves > Number.MAX_SAFE_INTEGER and rejects floats/negatives/NaN', async () => {
  const pool = createFakePgPool();
  const adapter = new Gm25PgHistoricalUtrAdapter(pool);
  const hugeAmount = '104483511354995601'; // > Number.MAX_SAFE_INTEGER

  const okRes = await adapter.recordSettledUtr({
    tenantId: 'ten_alpha_01',
    utrReference: 'UTR_WHALE_001',
    settlementId: 'stl_whale_01',
    settledAtIso: '2026-12-31T12:00:00.000Z',
    amountPaise: hugeAmount,
  });
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.record.amountPaise, hugeAmount);
    assert.equal(okRes.record.workerFeePaise, '0');
  }

  for (const badAmount of [
    -1n,
    '-5',
    12.5,
    '12.50',
    Number.NaN,
    Number.POSITIVE_INFINITY,
    1000,
    '1e5',
  ]) {
    await assert.rejects(
      () =>
        adapter.recordSettledUtr({
          tenantId: 'ten_alpha_01',
          utrReference: 'UTR_BAD_AMT',
          settlementId: 'stl_bad_amt',
          settledAtIso: '2026-12-31T12:00:00.000Z',
          amountPaise: badAmount as string,
        }),
      Gm25PgHistoricalUtrError
    );
  }
  // Only the first valid write hit DB
  assert.equal(pool.queries.length, 1);
});

test('08. Empty, whitespace, wildcard, or SQL-injection tenantId / UTR rejects fail-closed before DB', async () => {
  const pool = createFakePgPool();
  const adapter = new Gm25PgHistoricalUtrAdapter(pool);

  for (const badTenant of ['', '   ', 'ab', 'ten*', "ten'; DROP TABLE gm25_historical_utrs;--"]) {
    await assert.rejects(
      () => adapter.hasSettledUtr(badTenant, 'UTR_VALID_01'),
      (err: unknown) => err instanceof Gm25PgHistoricalUtrError && err.code === 'INVALID_TENANT_ID'
    );
  }

  for (const badUtr of ['', '   ', 'ab', 'UTR WITH SPACE', 'UTR%', "UTR'; DELETE FROM x;--"]) {
    await assert.rejects(
      () => adapter.hasSettledUtr('ten_alpha_01', badUtr),
      (err: unknown) => err instanceof Gm25PgHistoricalUtrError && err.code === 'INVALID_UTR_REFERENCE'
    );
  }

  assert.equal(pool.queries.length, 0);
});

test('09. FORCE RLS helper binds SELECT set_config(\'app.tenant_id\', $1, true) inside transaction and releases connection', async () => {
  const pool = createFakePgPool({ simulateRlsViolationOnMissingGuc: true });
  const adapter = new Gm25PgHistoricalUtrAdapter(pool);

  // Direct query without binding RLS GUC fails simulated PostgreSQL 42501 RLS policy
  await assert.rejects(
    () =>
      adapter.recordSettledUtr({
        tenantId: 'ten_alpha_01',
        utrReference: 'UTR_NO_GUC',
        settlementId: 'stl_no_guc',
        settledAtIso: '2026-12-31T12:00:00.000Z',
        amountPaise: 10_000n,
      }),
    (err: unknown) => (err as { code?: string }).code === '42501'
  );

  // Inside withTenantRlsTransaction, set_config('app.tenant_id', $1, true) binds cleanly before INSERT
  const rlsOutcome = await adapter.withTenantRlsTransaction('ten_alpha_01', (txClient) =>
    adapter.recordSettledUtr(
      {
        tenantId: 'ten_alpha_01',
        utrReference: 'UTR_WITH_GUC_01',
        settlementId: 'stl_with_guc',
        settledAtIso: '2026-12-31T12:00:00.000Z',
        amountPaise: 95_000n,
      },
      txClient
    )
  );

  assert.equal(rlsOutcome.ok, true);
  assert.equal(pool.releasedCount(), 1);
  const gucCall = pool.queries.find((q) => q.text === SQL_SET_TENANT_RLS_GUC);
  assert.ok(gucCall);
  assert.deepEqual(gucCall.values, ['ten_alpha_01']);
});

test('10. withTenantRlsTransaction rolls back cleanly and releases connection on mid-transaction failure', async () => {
  const pool = createFakePgPool({ simulateRlsViolationOnMissingGuc: true });
  const adapter = new Gm25PgHistoricalUtrAdapter(pool);

  await assert.rejects(
    () =>
      adapter.withTenantRlsTransaction('ten_alpha_01', async () => {
        throw new Error('forced tx error');
      }),
    /forced tx error/
  );

  assert.equal(pool.releasedCount(), 1);
  assert.equal(pool.queries[pool.queries.length - 1].text, 'ROLLBACK');
});

test('11. bindTenantRlsOnWrite auto-wraps writes in FORCE RLS transaction cleanly', async () => {
  const pool = createFakePgPool({ simulateRlsViolationOnMissingGuc: true });
  const adapter = new Gm25PgHistoricalUtrAdapter(pool, { bindTenantRlsOnWrite: true });

  const res = await adapter.recordSettledUtr({
    tenantId: 'ten_alpha_01',
    utrReference: 'UTR_AUTO_RLS_01',
    settlementId: 'stl_auto_01',
    settledAtIso: '2026-12-31T14:00:00.000Z',
    amountPaise: 50_000n,
  });

  assert.equal(res.ok, true);
  assert.equal(pool.releasedCount(), 1);
  assert.equal(pool.queries[0].text, 'BEGIN');
  assert.equal(pool.queries[1].text, SQL_SET_TENANT_RLS_GUC);
  assert.equal(pool.queries[2].text, SQL_INSERT_033K_HISTORICAL_UTR);
  assert.equal(pool.queries[3].text, 'COMMIT');
});

test('12. Drop-in W158 HistoricalUtrIndex bridge interface works seamlessly against 033k columns', async () => {
  const pool = createFakePgPool();
  const utrIndex: HistoricalUtrIndex = new Gm25PgHistoricalUtrAdapter(pool);

  const recRes = await utrIndex.recordUtr({
    tenantId: 'ten_alpha_01',
    utrReference: ' utr_w158_bridge_01 ',
    settlementId: 'stl_bridge_01',
    businessDate: '2026-12-30',
  });
  assert.equal(recRes.ok, true);
  if (recRes.ok) {
    assert.equal(recRes.record.normalizedUtr, 'UTR_W158_BRIDGE_01');
    assert.equal(recRes.record.businessDate, '2026-12-30');
  }

  assert.equal(await utrIndex.hasUtr('ten_alpha_01', 'UTR_W158_BRIDGE_01'), true);
  const loaded = await utrIndex.getUtr('ten_alpha_01', 'utr_w158_bridge_01');
  assert.equal(loaded?.settlementId, 'stl_bridge_01');

  const dupRes = await utrIndex.recordUtr({
    tenantId: 'ten_alpha_01',
    utrReference: 'UTR_W158_BRIDGE_01',
    settlementId: 'stl_bridge_dup',
    businessDate: '2026-12-31',
  });
  assert.equal(dupRes.ok, false);
  if (!dupRes.ok) {
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.code, 'DUPLICATE_UTR');
  }
});

test('13. Rejects invalid ISO timestamps and malformed settlementId fail-closed before DB', async () => {
  const pool = createFakePgPool();
  const adapter = new Gm25PgHistoricalUtrAdapter(pool);

  await assert.rejects(
    () =>
      adapter.recordSettledUtr({
        tenantId: 'ten_alpha_01',
        utrReference: 'UTR_TIME_ERR',
        settlementId: 'stl_time_01',
        settledAtIso: 'not-a-timestamp',
        amountPaise: 1000n,
      }),
    (err: unknown) => err instanceof Gm25PgHistoricalUtrError && err.code === 'INVALID_TIMESTAMP'
  );

  await assert.rejects(
    () =>
      adapter.recordSettledUtr({
        tenantId: 'ten_alpha_01',
        utrReference: 'UTR_STL_ERR',
        settlementId: 'bad id',
        settledAtIso: '2026-12-31T12:00:00.000Z',
        amountPaise: 1000n,
      }),
    (err: unknown) => err instanceof Gm25PgHistoricalUtrError && err.code === 'INVALID_SETTLEMENT_ID'
  );

  assert.equal(pool.queries.length, 0);
});

test('14. Rejects non-zero worker_fee_paise returned from corrupted DB row on read', async () => {
  const corruptedPool: PgPoolLike = {
    async query<R = PgQueryResultRow>() {
      return {
        rows: [
          {
            tenant_id: 'ten_alpha_01',
            normalized_utr: 'UTR_CORRUPT_01',
            settlement_id: 'stl_corrupt',
            settled_at: '2026-12-31T12:00:00.000Z',
            amount_paise: '50000',
            worker_fee_paise: '5',
          } as unknown as R,
        ],
        rowCount: 1,
      };
    },
  };

  const adapter = new Gm25PgHistoricalUtrAdapter(corruptedPool);
  await assert.rejects(
    () => adapter.getSettledUtr('ten_alpha_01', 'UTR_CORRUPT_01'),
    (err: unknown) =>
      err instanceof Gm25PgHistoricalUtrError && err.code === 'NON_ZERO_WORKER_FEE_FORBIDDEN'
  );
});

test('15. Zero JS Number() or parseFloat() calls exist anywhere in gm25PgHistoricalUtrAdapter.ts money paths', () => {
  const source = fs.readFileSync(
    path.resolve(process.cwd(), 'server/gm25/gm25PgHistoricalUtrAdapter.ts'),
    'utf8'
  );
  const codeLines = source
    .split('\n')
    .filter((line) => !line.trim().startsWith('*') && !line.trim().startsWith('//'))
    .join('\n');

  assert.doesNotMatch(codeLines, /\bNumber\s*\(/);
  assert.doesNotMatch(codeLines, /\bparseFloat\s*\(/);
  assert.match(codeLines, /amount_paise::text/);
  assert.match(codeLines, /worker_fee_paise::text/);
});
