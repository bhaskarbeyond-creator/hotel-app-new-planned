import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_PILOT_SEED,
  Gm25SeedCliError,
  PILOT_ASSIGNED_WORKERS,
  PILOT_NO_SHOW_TRIGGERS,
  PILOT_ROLE_COUNT,
  PILOT_STANDBY_WORKERS,
  PILOT_TENANT_COUNT,
  PILOT_WORKER_FEE_PAISE,
  SQL_INSERT_BOOKING_SHIFT,
  SQL_INSERT_NO_SHOW_TRIGGER,
  SQL_INSERT_ROLE_ACTOR,
  SQL_INSERT_TENANT,
  SQL_INSERT_WORKER_ROSTER,
  buildGm25PilotSeedPlan,
  parseSeedCliArgs,
  runGm25SeedPilot,
} from '../scripts/gm25-seed-pilot.mjs';

function createStatefulFakePgClient() {
  const executed: Array<{ text: string; values?: readonly unknown[] }> = [];
  const insertedIds = new Set<string>();

  return {
    executed,
    insertedIds,
    async query(text: string, values: readonly unknown[] = []) {
      executed.push({ text, values });
      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') {
        return { rowCount: 0, rows: [] };
      }
      const primaryKey = String(values[0] ?? '');
      const tableMatch = /INSERT INTO\s+([a-z0-9_]+)/i.exec(text);
      const bucketKey = `${tableMatch?.[1] ?? 'tbl'}:${primaryKey}`;
      if (insertedIds.has(bucketKey)) {
        return { rowCount: 0, rows: [] }; // ON CONFLICT DO NOTHING simulation
      }
      insertedIds.add(bucketKey);
      return { rowCount: 1, rows: [] };
    },
  };
}

test('01. Dry-run is default and performs 0 DB writes even when fake client is injected', async () => {
  const fakeClient = createStatefulFakePgClient();
  const receipt = await runGm25SeedPilot({
    client: fakeClient,
    env: {},
  });

  assert.equal(receipt.mode, 'dry-run');
  assert.equal(receipt.dryRun, true);
  assert.equal(receipt.executedQueryCount, 0);
  assert.equal(receipt.rowsInserted, 0);
  assert.equal(fakeClient.executed.length, 0);
  assert.ok(receipt.parameterizedQueryCount > 0);
  assert.match(receipt.planDigest, /^[0-9a-f]{64}$/);
});

test('02. Dry-run works completely offline with unset DATABASE_URL via direct Node CLI execution', () => {
  const res = spawnSync(process.execPath, ['scripts/gm25-seed-pilot.mjs'], {
    cwd: process.cwd(),
    env: { PATH: process.env.PATH ?? '' },
    encoding: 'utf8',
  });

  assert.equal(res.status, 0);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.mode, 'dry-run');
  assert.equal(parsed.tenantCount, 2);
  assert.equal(parsed.roleCount, 4);
  assert.equal(parsed.assignedWorkers, 50);
  assert.equal(parsed.standbyWorkers, 6);
  assert.equal(parsed.totalWorkers, 56);
  assert.equal(parsed.noShowTriggers, 5);
  assert.equal(parsed.workerFeePaise, '0');
  assert.equal(parsed.executedQueryCount, 0);
  assert.match(parsed.planDigest, /^[0-9a-f]{64}$/);
});

test('03. Production refusal guard blocks NODE_ENV=production with --apply when --allow-prod is omitted', async () => {
  const fakeClient = createStatefulFakePgClient();
  await assert.rejects(
    () =>
      runGm25SeedPilot({
        argv: ['--apply'],
        env: { NODE_ENV: 'production', DATABASE_URL: 'postgres://user:pass@host/db' },
        client: fakeClient,
      }),
    (err: unknown) => err instanceof Gm25SeedCliError && err.code === 'PROD_APPLY_REFUSED'
  );
  assert.equal(fakeClient.executed.length, 0);

  // Also verify CLI exits non-zero cleanly
  const cliRes = spawnSync(process.execPath, ['scripts/gm25-seed-pilot.mjs', '--apply'], {
    cwd: process.cwd(),
    env: { PATH: process.env.PATH ?? '', NODE_ENV: 'production' },
    encoding: 'utf8',
  });
  assert.equal(cliRes.status, 1);
  const errBody = JSON.parse(cliRes.stderr);
  assert.equal(errBody.error, 'PROD_APPLY_REFUSED');
});

test('04. Production --apply WITH --allow-prod succeeds against injected client in a transaction', async () => {
  const fakeClient = createStatefulFakePgClient();
  const receipt = await runGm25SeedPilot({
    argv: ['--apply', '--allow-prod'],
    env: { NODE_ENV: 'production' },
    client: fakeClient,
  });

  assert.equal(receipt.mode, 'apply');
  assert.equal(receipt.dryRun, false);
  assert.equal(receipt.allowProd, true);
  assert.equal(receipt.executedQueryCount, receipt.parameterizedQueryCount);
  assert.equal(receipt.rowsInserted, receipt.parameterizedQueryCount);
  assert.equal(fakeClient.executed[0].text, 'BEGIN');
  assert.equal(fakeClient.executed[fakeClient.executed.length - 1].text, 'COMMIT');
});

test('05. --apply without client and without DATABASE_URL fails closed with DATABASE_URL_UNCONFIGURED', async () => {
  await assert.rejects(
    () =>
      runGm25SeedPilot({
        argv: ['--apply'],
        env: { NODE_ENV: 'development' },
      }),
    (err: unknown) => err instanceof Gm25SeedCliError && err.code === 'DATABASE_URL_UNCONFIGURED'
  );
});

test('06. Deterministic planDigest repeatability for identical seeds and distinct digests for distinct seeds', async () => {
  const dryA = await runGm25SeedPilot({ seed: DEFAULT_PILOT_SEED });
  const dryB = await runGm25SeedPilot({ seed: DEFAULT_PILOT_SEED });
  const applySame = await runGm25SeedPilot({
    apply: true,
    seed: DEFAULT_PILOT_SEED,
    env: { NODE_ENV: 'development' },
    client: createStatefulFakePgClient(),
  });
  const otherSeed = await runGm25SeedPilot({ seed: 'gm25-alt-seed-2027' });

  assert.equal(dryA.planDigest, dryB.planDigest);
  assert.equal(dryA.planDigest, applySame.planDigest);
  assert.notEqual(dryA.planDigest, otherSeed.planDigest);
});

test('07. Exact headcount and entity counts: 2 tenants, 4 roles, 50 assigned + 6 standby = 56, 5 no-shows', async () => {
  const plan = buildGm25PilotSeedPlan({ seed: DEFAULT_PILOT_SEED });
  const receipt = await runGm25SeedPilot({ seed: DEFAULT_PILOT_SEED });

  assert.equal(receipt.tenantCount, PILOT_TENANT_COUNT);
  assert.equal(receipt.roleCount, PILOT_ROLE_COUNT);
  assert.equal(receipt.assignedWorkers, PILOT_ASSIGNED_WORKERS);
  assert.equal(receipt.standbyWorkers, PILOT_STANDBY_WORKERS);
  assert.equal(receipt.noShowTriggers, PILOT_NO_SHOW_TRIGGERS);
  assert.equal(plan.tenants.length, 2);
  assert.equal(new Set(plan.roleActors.map((a) => a.roleCode)).size, 4);
  assert.equal(plan.workers.filter((w) => w.poolType === 'ASSIGNED').length, 50);
  assert.equal(plan.workers.filter((w) => w.poolType === 'ELIGIBLE_STANDBY').length, 6);
  assert.equal(plan.workers.length, 56);
  assert.equal(plan.noShowTriggers.length, 5);
  assert.equal(receipt.parameterizedQueryCount, 72); // 2 + 8 + 1 + 56 + 5
});

test('08. workerFeePaise === "0" invariant holds on every seeded worker record and receipt', async () => {
  const plan = buildGm25PilotSeedPlan({ seed: DEFAULT_PILOT_SEED });
  for (const w of plan.workers) {
    assert.equal(w.workerFeePaise, PILOT_WORKER_FEE_PAISE);
    assert.equal(w.workerFeePaise, '0');
  }
  const receipt = await runGm25SeedPilot({ seed: DEFAULT_PILOT_SEED });
  assert.equal(receipt.workerFeePaise, '0');
});

test('09. All SQL templates are strictly parameterized ($1..$n) with ON CONFLICT DO NOTHING idempotency', () => {
  const sqlTemplates = [
    SQL_INSERT_TENANT,
    SQL_INSERT_ROLE_ACTOR,
    SQL_INSERT_BOOKING_SHIFT,
    SQL_INSERT_WORKER_ROSTER,
    SQL_INSERT_NO_SHOW_TRIGGER,
  ];

  for (const sql of sqlTemplates) {
    assert.match(sql, /\$1/);
    assert.match(sql, /ON CONFLICT\s*\([^)]+\)\s*DO NOTHING/i);
    assert.ok(!sql.includes('${'));
  }

  const plan = buildGm25PilotSeedPlan({ seed: DEFAULT_PILOT_SEED });
  for (const q of plan.queries) {
    const matches = [...q.text.matchAll(/\$(\d+)/g)].map((m) => Number(m[1]));
    assert.equal(matches.length, q.values.length);
    for (let idx = 0; idx < matches.length; idx += 1) {
      assert.equal(matches[idx], idx + 1);
    }
  }
});

test('10. Hostile SQL-injection string in --seed stays isolated inside bound $1..$n parameters', async () => {
  const maliciousSeed = `evil'; DROP TABLE gm25_tenants; --`;
  const fakeClient = createStatefulFakePgClient();
  const receipt = await runGm25SeedPilot({
    apply: true,
    seed: maliciousSeed,
    env: { NODE_ENV: 'test' },
    client: fakeClient,
  });

  assert.equal(receipt.executedQueryCount, 72);
  for (const call of fakeClient.executed) {
    assert.ok(!call.text.includes('DROP TABLE'));
    assert.ok(!call.text.includes(maliciousSeed));
  }
});

test('11. Repeating --apply twice against stateful fake DB inserts rows only once (ON CONFLICT DO NOTHING)', async () => {
  const fakeClient = createStatefulFakePgClient();

  const first = await runGm25SeedPilot({
    apply: true,
    env: { NODE_ENV: 'test' },
    client: fakeClient,
  });
  const second = await runGm25SeedPilot({
    apply: true,
    env: { NODE_ENV: 'test' },
    client: fakeClient,
  });

  assert.equal(first.rowsInserted, 72);
  assert.equal(second.executedQueryCount, 72);
  assert.equal(second.rowsInserted, 0);
});

test('12. Mid-transaction query error rolls back cleanly via ROLLBACK', async () => {
  const ops: string[] = [];
  let count = 0;
  const failingClient = {
    async query(sql: string) {
      ops.push(sql);
      if (sql.startsWith('INSERT')) {
        count += 1;
        if (count === 4) {
          throw new Error('simulated connection drop');
        }
      }
      return { rowCount: 1 };
    },
  };

  await assert.rejects(
    () =>
      runGm25SeedPilot({
        apply: true,
        env: { NODE_ENV: 'test' },
        client: failingClient,
      }),
    /simulated connection drop/
  );
  assert.equal(ops[0], 'BEGIN');
  assert.equal(ops[ops.length - 1], 'ROLLBACK');
});

test('13. Zero raw Aadhaar, PAN, Indian mobile, real GPS coordinates, or secrets in plan/receipt/SQL', async () => {
  const plan = buildGm25PilotSeedPlan({ seed: DEFAULT_PILOT_SEED });
  const receipt = await runGm25SeedPilot({ seed: DEFAULT_PILOT_SEED });
  const serialized = JSON.stringify({ plan, receipt });

  const aadhaarRe = /(?<![A-Za-z0-9-])\d{4}(?:[\s-]\d{4}[\s-]\d{4}|\d{8})(?![A-Za-z0-9-])/;
  const panRe = /\b[A-Za-z]{5}[0-9]{4}[A-Za-z]\b/;
  const indianMobileRe = /(?<![A-Za-z0-9])(?:\+?91[\s-]*)?[6-9]\d{4}[\s-]?\d{5}(?![A-Za-z0-9])/;
  const decimalGpsRe = /(?<![A-Za-z0-9.])-?(?:[1-8]?\d\.\d{3,8})\s*[\s,;]+\s*-?(?:1[0-7]\d|\d{1,2})\.\d{3,8}(?![A-Za-z0-9.])/;
  const dmsGpsRe = /\b\d{1,3}°\s*\d{1,2}['′]/;

  assert.doesNotMatch(serialized, aadhaarRe);
  assert.doesNotMatch(serialized, panRe);
  assert.doesNotMatch(serialized, indianMobileRe);
  assert.doesNotMatch(serialized, decimalGpsRe);
  assert.doesNotMatch(serialized, dmsGpsRe);
  assert.doesNotMatch(serialized, /postgres(?:ql)?:\/\/|whsec_|rzp_live_|sk_live_/i);
});

test('14. Script file on disk contains zero hardcoded DATABASE_URL/secret literals', () => {
  const source = fs.readFileSync(path.resolve(process.cwd(), 'scripts/gm25-seed-pilot.mjs'), 'utf8');
  assert.doesNotMatch(source, /postgres(?:ql)?:\/\//i);
  assert.doesNotMatch(source, /whsec_|rzp_live_|sk_live_|AIza[0-9A-Za-z_-]{20,}/);
  assert.match(source, /process\.env/);
  assert.match(source, /DATABASE_URL/);
});

test('15. Invalid or unknown CLI arguments fail closed with INVALID_CLI_ARGS', () => {
  assert.throws(
    () => parseSeedCliArgs(['--unknown-flag']),
    (err: unknown) => err instanceof Gm25SeedCliError && err.code === 'INVALID_CLI_ARGS'
  );
  assert.throws(
    () => parseSeedCliArgs(['--seed']),
    (err: unknown) => err instanceof Gm25SeedCliError && err.code === 'INVALID_CLI_ARGS'
  );
  assert.throws(
    () => parseSeedCliArgs(['--seed=']),
    (err: unknown) => err instanceof Gm25SeedCliError && err.code === 'INVALID_CLI_ARGS'
  );
});

test('16. No-show triggers map 1-to-1 to the first 5 assigned workers and distinct standby replacements', () => {
  const plan = buildGm25PilotSeedPlan({ seed: DEFAULT_PILOT_SEED });
  const assignedIds = new Set(
    plan.workers.filter((w) => w.poolType === 'ASSIGNED').map((w) => w.workerId)
  );
  const standbyIds = new Set(
    plan.workers.filter((w) => w.poolType === 'ELIGIBLE_STANDBY').map((w) => w.workerId)
  );

  const seenAssigned = new Set<string>();
  const seenStandby = new Set<string>();
  for (const trig of plan.noShowTriggers) {
    assert.ok(assignedIds.has(trig.assignedWorkerId));
    assert.ok(standbyIds.has(trig.standbyReplacementWorkerId));
    seenAssigned.add(trig.assignedWorkerId);
    seenStandby.add(trig.standbyReplacementWorkerId);
  }
  assert.equal(seenAssigned.size, 5);
  assert.equal(seenStandby.size, 5);
});
