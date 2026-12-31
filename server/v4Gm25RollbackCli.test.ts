import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { buildGm25PilotSeedPlan } from '../scripts/gm25-seed-pilot.mjs';
import {
  APPEND_ONLY_LEDGER_TABLE,
  DEFAULT_ROLLBACK_SEED_TAG,
  Gm25RollbackCliError,
  SQL_DELETE_BANQUET_SHIFTS,
  SQL_DELETE_EVENT_LEDGER_CHAIN,
  SQL_DELETE_NO_SHOW_TRIGGERS,
  SQL_DELETE_ROLE_ACTORS,
  SQL_DELETE_TENANTS,
  SQL_DELETE_WORKER_ROSTER,
  buildGm25RollbackPlan,
  derivePilotTenantsForSeedTag,
  parseRollbackCliArgs,
  runGm25RollbackPilot,
  validatePilotTenantIds,
} from '../scripts/gm25-rollback-pilot.mjs';

function createRecordingFakePgClient(rowCountsByTable: Record<string, number> = {}) {
  const executed: Array<{ text: string; values?: readonly unknown[] }> = [];
  return {
    executed,
    async query(text: string, values: readonly unknown[] = []) {
      executed.push({ text, values });
      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') {
        return { rowCount: 0, rows: [] };
      }
      const match = /DELETE FROM\s+([a-z0-9_]+)/i.exec(text);
      const table = match?.[1] ?? 'unknown';
      return { rowCount: rowCountsByTable[table] ?? 2, rows: [] };
    },
  };
}

test('01. Dry-run is default and performs 0 DB deletes even when query client is injected', async () => {
  const fakeClient = createRecordingFakePgClient();
  const receipt = await runGm25RollbackPilot({
    tenantIds: ['pilot-alpha-01'],
    client: fakeClient,
    env: {},
  });

  assert.equal(receipt.mode, 'dry-run');
  assert.equal(receipt.dryRun, true);
  assert.equal(receipt.queryCount, 0);
  assert.equal(receipt.plannedQueryCount, 5);
  assert.equal(fakeClient.executed.length, 0);
  assert.match(receipt.planDigest, /^[0-9a-f]{64}$/);
});

test('02. Dry-run executes cleanly offline via Node CLI with zero DATABASE_URL', () => {
  const res = spawnSync(
    process.execPath,
    ['scripts/gm25-rollback-pilot.mjs', '--tenant', 'pilot-banquet-01'],
    {
      cwd: process.cwd(),
      env: { PATH: process.env.PATH ?? '' },
      encoding: 'utf8',
    }
  );

  assert.equal(res.status, 0);
  const receipt = JSON.parse(res.stdout);
  assert.equal(receipt.mode, 'dry-run');
  assert.deepEqual(receipt.tenantIds, ['pilot-banquet-01']);
  assert.equal(receipt.skippedAppendOnly, true);
  assert.equal(receipt.queryCount, 0);
  assert.match(receipt.planDigest, /^[0-9a-f]{64}$/);
});

test('03. Unconditional NODE_ENV=production refusal on --apply (even with --tenant valid & CLI exit != 0)', async () => {
  const fakeClient = createRecordingFakePgClient();
  await assert.rejects(
    () =>
      runGm25RollbackPilot({
        argv: ['--apply', '--tenant', 'pilot-alpha-01'],
        env: { NODE_ENV: 'production', DATABASE_URL: 'postgres://user:pass@host/db' },
        client: fakeClient,
      }),
    (err: unknown) => err instanceof Gm25RollbackCliError && err.code === 'PROD_ROLLBACK_FORBIDDEN'
  );
  assert.equal(fakeClient.executed.length, 0);

  // Even passing --allow-prod is rejected (no production override permitted!)
  const cliWithOverrideAttempt = spawnSync(
    process.execPath,
    ['scripts/gm25-rollback-pilot.mjs', '--apply', '--tenant', 'pilot-alpha-01', '--allow-prod'],
    {
      cwd: process.cwd(),
      env: { PATH: process.env.PATH ?? '', NODE_ENV: 'production' },
      encoding: 'utf8',
    }
  );
  assert.notEqual(cliWithOverrideAttempt.status, 0);

  const cliProd = spawnSync(
    process.execPath,
    ['scripts/gm25-rollback-pilot.mjs', '--apply', '--tenant', 'pilot-alpha-01'],
    {
      cwd: process.cwd(),
      env: { PATH: process.env.PATH ?? '', NODE_ENV: 'production' },
      encoding: 'utf8',
    }
  );
  assert.equal(cliProd.status, 1);
  assert.equal(JSON.parse(cliProd.stderr).error, 'PROD_ROLLBACK_FORBIDDEN');
});

test('04. Non-pilot tenant IDs (UUID, empty, wildcard *, %, customer org, SQL injection) are rejected fail-closed', async () => {
  const rejectedInputs: unknown[][] = [
    [],
    [''],
    ['   '],
    ['*'],
    ['%'],
    ['pilot-*'],
    ['pilot_%'],
    ['550e8400-e29b-41d4-a716-446655440000'],
    ['tenant_prod_taj_mumbai'],
    ['org_live_customer_001'],
    [`pilot-ok'; DROP TABLE gm25_tenants; --`],
    ['pilot-space bad'],
  ];

  for (const tenantIds of rejectedInputs) {
    assert.throws(
      () => validatePilotTenantIds(tenantIds),
      (err: unknown) => err instanceof Gm25RollbackCliError && err.code === 'NON_PILOT_TENANT_REFUSED'
    );

    const fakeClient = createRecordingFakePgClient();
    await assert.rejects(
      () =>
        runGm25RollbackPilot({
          apply: true,
          tenantIds,
          env: { NODE_ENV: 'test' },
          client: fakeClient,
        }),
      (err: unknown) => err instanceof Gm25RollbackCliError && err.code === 'NON_PILOT_TENANT_REFUSED'
    );
    assert.equal(fakeClient.executed.length, 0);
  }
});

test('05. Derived synthetic fixture tenants align 1:1 with W152 seed runner for matching seedTag', () => {
  const seedPlan = buildGm25PilotSeedPlan({ seed: DEFAULT_ROLLBACK_SEED_TAG });
  const seedTenantIds = seedPlan.tenants.map((t) => t.tenantId);
  const derivedTenants = derivePilotTenantsForSeedTag(DEFAULT_ROLLBACK_SEED_TAG);

  assert.deepEqual(derivedTenants, seedTenantIds);
  const rollbackPlan = buildGm25RollbackPlan({ seedTag: DEFAULT_ROLLBACK_SEED_TAG });
  assert.deepEqual(rollbackPlan.tenantIds, seedTenantIds);
});

test('06. FK-child-first DELETE order deletes child tables before parent gm25_tenants', async () => {
  const fakeClient = createRecordingFakePgClient({
    gm25_no_show_triggers: 5,
    gm25_shift_roster_workers: 56,
    gm25_banquet_shifts: 1,
    gm25_role_actors: 8,
    gm25_tenants: 2,
  });

  const receipt = await runGm25RollbackPilot({
    apply: true,
    tenantIds: ['pilot-alpha-01', 'pilot_beta_02'],
    env: { NODE_ENV: 'development' },
    client: fakeClient,
  });

  assert.equal(receipt.mode, 'apply');
  assert.equal(receipt.queryCount, 5);
  assert.deepEqual(receipt.tablesPlanned, [
    'gm25_no_show_triggers',
    'gm25_shift_roster_workers',
    'gm25_banquet_shifts',
    'gm25_role_actors',
    'gm25_tenants',
  ]);
  assert.deepEqual(receipt.deletedCounts, {
    gm25_no_show_triggers: 5,
    gm25_shift_roster_workers: 56,
    gm25_banquet_shifts: 1,
    gm25_role_actors: 8,
    gm25_tenants: 2,
  });

  assert.equal(fakeClient.executed[0].text, 'BEGIN');
  assert.equal(fakeClient.executed[1].text, SQL_DELETE_NO_SHOW_TRIGGERS);
  assert.equal(fakeClient.executed[2].text, SQL_DELETE_WORKER_ROSTER);
  assert.equal(fakeClient.executed[3].text, SQL_DELETE_BANQUET_SHIFTS);
  assert.equal(fakeClient.executed[4].text, SQL_DELETE_ROLE_ACTORS);
  assert.equal(fakeClient.executed[5].text, SQL_DELETE_TENANTS);
  assert.equal(fakeClient.executed[6].text, 'COMMIT');
});

test('07. All DELETE SQL templates are strictly parameterized ($1) with ZERO string interpolation', () => {
  const templates = [
    SQL_DELETE_EVENT_LEDGER_CHAIN,
    SQL_DELETE_NO_SHOW_TRIGGERS,
    SQL_DELETE_WORKER_ROSTER,
    SQL_DELETE_BANQUET_SHIFTS,
    SQL_DELETE_ROLE_ACTORS,
    SQL_DELETE_TENANTS,
  ];

  for (const sql of templates) {
    assert.match(sql, /^DELETE FROM\s+[a-z0-9_]+\s+WHERE tenant_id = ANY\(\$1::text\[\]\);$/i);
    assert.ok(!sql.includes('${'));
  }

  const plan = buildGm25RollbackPlan({ tenantIds: ['pilot-alpha-99'], allowAuditTeardown: true });
  for (const q of plan.queries) {
    assert.deepEqual(q.values, [['pilot-alpha-99']]);
  }
});

test('08. gm25_event_ledger_chain is skipped by default with skippedAppendOnly: true', async () => {
  const fakeClient = createRecordingFakePgClient();
  const receipt = await runGm25RollbackPilot({
    apply: true,
    tenantIds: ['pilot-alpha-01'],
    env: { NODE_ENV: 'test' },
    client: fakeClient,
  });

  assert.equal(receipt.skippedAppendOnly, true);
  assert.ok(!receipt.tablesPlanned.includes(APPEND_ONLY_LEDGER_TABLE));
  assert.equal(receipt.skippedTables.length, 1);
  assert.deepEqual(receipt.skippedTables[0], {
    table: APPEND_ONLY_LEDGER_TABLE,
    reason: 'APPEND_ONLY_LEDGER_PROTECTED',
    skippedAppendOnly: true,
  });
  for (const call of fakeClient.executed) {
    assert.ok(!call.text.includes(APPEND_ONLY_LEDGER_TABLE));
  }
});

test('09. --allow-audit-teardown explicitly includes gm25_event_ledger_chain first in FK order', async () => {
  const fakeClient = createRecordingFakePgClient({
    gm25_event_ledger_chain: 6,
    gm25_no_show_triggers: 5,
    gm25_shift_roster_workers: 56,
    gm25_banquet_shifts: 1,
    gm25_role_actors: 8,
    gm25_tenants: 2,
  });

  const receipt = await runGm25RollbackPilot({
    argv: ['--apply', '--allow-audit-teardown', '--tenant', 'pilot-alpha-01'],
    env: { NODE_ENV: 'test' },
    client: fakeClient,
  });

  assert.equal(receipt.skippedAppendOnly, false);
  assert.deepEqual(receipt.skippedTables, []);
  assert.equal(receipt.queryCount, 6);
  assert.equal(receipt.tablesPlanned[0], APPEND_ONLY_LEDGER_TABLE);
  assert.equal(receipt.tablesPlanned[receipt.tablesPlanned.length - 1], 'gm25_tenants');
  assert.equal(receipt.deletedCounts.gm25_event_ledger_chain, 6);
  assert.equal(fakeClient.executed[1].text, SQL_DELETE_EVENT_LEDGER_CHAIN);
});

test('10. Deterministic SHA-256 planDigest repeatability for identical inputs and sensitivity to flag changes', async () => {
  const r1 = await runGm25RollbackPilot({
    seedTag: 'pilot-seed-batch-01',
    tenantIds: ['pilot-alpha-01'],
  });
  const r2 = await runGm25RollbackPilot({
    seedTag: 'pilot-seed-batch-01',
    tenantIds: ['pilot-alpha-01'],
  });
  const rAudit = await runGm25RollbackPilot({
    seedTag: 'pilot-seed-batch-01',
    tenantIds: ['pilot-alpha-01'],
    allowAuditTeardown: true,
  });
  const rApply = await runGm25RollbackPilot({
    apply: true,
    seedTag: 'pilot-seed-batch-01',
    tenantIds: ['pilot-alpha-01'],
    env: { NODE_ENV: 'test' },
    client: createRecordingFakePgClient(),
  });

  assert.equal(r1.planDigest, r2.planDigest);
  assert.equal(r1.planDigest, rApply.planDigest);
  assert.notEqual(r1.planDigest, rAudit.planDigest);
});

test('11. --apply without injected client and without DATABASE_URL fails closed with DATABASE_URL_UNCONFIGURED', async () => {
  await assert.rejects(
    () =>
      runGm25RollbackPilot({
        apply: true,
        tenantIds: ['pilot-alpha-01'],
        env: { NODE_ENV: 'development' },
      }),
    (err: unknown) => err instanceof Gm25RollbackCliError && err.code === 'DATABASE_URL_UNCONFIGURED'
  );
});

test('12. Mid-transaction DELETE error rolls back cleanly via ROLLBACK', async () => {
  const ops: string[] = [];
  let deleteCalls = 0;
  const brokenClient = {
    async query(sql: string) {
      ops.push(sql);
      if (sql.startsWith('DELETE')) {
        deleteCalls += 1;
        if (deleteCalls === 3) {
          throw new Error('simulated lock timeout');
        }
      }
      return { rowCount: 1 };
    },
  };

  await assert.rejects(
    () =>
      runGm25RollbackPilot({
        apply: true,
        tenantIds: ['pilot-alpha-01'],
        env: { NODE_ENV: 'test' },
        client: brokenClient,
      }),
    /simulated lock timeout/
  );
  assert.equal(ops[0], 'BEGIN');
  assert.equal(ops[ops.length - 1], 'ROLLBACK');
});

test('13. Unsafe seedTag values (wildcard, whitespace, empty, SQL injection) reject fail-closed', async () => {
  for (const seedTag of ['', '*', '%', "pilot'; DROP TABLE gm25_tenants;--", 'bad seed tag']) {
    await assert.rejects(
      () => runGm25RollbackPilot({ seedTag, tenantIds: ['pilot-alpha-01'] }),
      (err: unknown) => err instanceof Gm25RollbackCliError && err.code === 'INVALID_PILOT_SEED_TAG'
    );
  }
});

test('14. Unknown CLI flags and malformed --tenant= arguments fail closed', () => {
  assert.throws(
    () => parseRollbackCliArgs(['--nuke-all']),
    (err: unknown) => err instanceof Gm25RollbackCliError && err.code === 'INVALID_CLI_ARGS'
  );
  assert.throws(
    () => parseRollbackCliArgs(['--seed-tag']),
    (err: unknown) => err instanceof Gm25RollbackCliError && err.code === 'INVALID_CLI_ARGS'
  );
  assert.throws(
    () => parseRollbackCliArgs(['--tenant']),
    (err: unknown) => err instanceof Gm25RollbackCliError && err.code === 'NON_PILOT_TENANT_REFUSED'
  );
});

test('15. Zero hardcoded secrets, DB URLs, passwords, or raw PII in script source or emitted receipt', async () => {
  const source = fs.readFileSync(
    path.resolve(process.cwd(), 'scripts/gm25-rollback-pilot.mjs'),
    'utf8'
  );
  assert.doesNotMatch(source, /postgres(?:ql)?:\/\//i);
  assert.doesNotMatch(source, /whsec_|rzp_live_|sk_live_|AIza[0-9A-Za-z_-]{20,}/);
  // Uses only stdlib top-level imports (node:crypto, node:path, node:url)
  const staticImports = [...source.matchAll(/^import\s+.+\s+from\s+['"]([^'"]+)['"]/gm)].map(
    (m) => m[1]
  );
  for (const mod of staticImports) {
    assert.ok(mod.startsWith('node:'), `Expected stdlib import, got: ${mod}`);
  }

  const receipt = await runGm25RollbackPilot({ seedTag: DEFAULT_ROLLBACK_SEED_TAG });
  const serialized = JSON.stringify(receipt);
  assert.doesNotMatch(serialized, /(?<![A-Za-z0-9-])\d{4}(?:[\s-]\d{4}[\s-]\d{4}|\d{8})(?![A-Za-z0-9-])/);
  assert.doesNotMatch(serialized, /\b[A-Za-z]{5}[0-9]{4}[A-Za-z]\b/);
  assert.doesNotMatch(serialized, /(?<![A-Za-z0-9])(?:\+?91[\s-]*)?[6-9]\d{4}[\s-]?\d{5}(?![A-Za-z0-9])/);
});
