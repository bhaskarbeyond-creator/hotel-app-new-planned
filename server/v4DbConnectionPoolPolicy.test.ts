import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  isAllowedTenantGuc,
  parseAndRedactPgDsn,
  scanSqlForPoolingBleed,
  validateDbPoolPolicy,
} from './v4DbConnectionPoolPolicy';

const MODULE_PATH = path.resolve(import.meta.dirname, 'v4DbConnectionPoolPolicy.ts');

function syntheticRuntimePass(): string {
  return crypto.randomBytes(12).toString('hex');
}

function makeProdPoolConfig(overrides: Partial<Parameters<typeof validateDbPoolPolicy>[0]> = {}) {
  return {
    env: 'production',
    max: 40,
    min: 5,
    statementTimeoutMs: 10_000,
    lockTimeoutMs: 2_500,
    idleInTransactionTimeoutMs: 15_000,
    sslMode: 'verify-full',
    pgBouncerTransactionMode: true,
    allowPreparedStatements: false,
    ...overrides,
  };
}

test('[V4-PGP-01] Passes compliant production PG16 + PgBouncer config and enforces zero key-in-obj usage', () => {
  const src = fs.readFileSync(MODULE_PATH, 'utf8');
  const codeLines = src
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join('\n')
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""');
  assert.equal(/\bin\s+[A-Za-z_$]/.test(codeLines), false);

  const res = validateDbPoolPolicy(makeProdPoolConfig({ sslMode: 'verify-ca' }));
  assert.equal(res.valid, true);
  assert.equal(res.violations.length, 0);
  assert.match(res.configReceiptSha256, /^[0-9a-f]{64}$/);
});

test('[V4-PGP-02] Rejects weak sslMode values (require/prefer/disable) in production', () => {
  for (const weakSsl of ['require', 'prefer', 'disable']) {
    const res = validateDbPoolPolicy(makeProdPoolConfig({ sslMode: weakSsl }));
    assert.equal(res.valid, false);
    assert.ok(res.violations.some((v) => v.code === 'WEAK_PRODUCTION_TLS'));
  }
});

test('[V4-PGP-03] Rejects excessive pool bounds, inverted min>max, out-of-range timeouts, and non-boolean flags', () => {
  const badBounds = validateDbPoolPolicy(
    makeProdPoolConfig({
      max: 120,
      min: 10,
      statementTimeoutMs: 60_000,
      lockTimeoutMs: 200,
      idleInTransactionTimeoutMs: 90_000,
    })
  );
  assert.equal(badBounds.valid, false);
  const codes = new Set(badBounds.violations.map((v) => v.code));
  assert.equal(codes.has('POOL_SIZE_OUT_OF_RANGE'), true);
  assert.equal(codes.has('TIMEOUT_OUT_OF_RANGE'), true);

  const badTypes = validateDbPoolPolicy(
    makeProdPoolConfig({
      pgBouncerTransactionMode: 'true' as unknown as boolean,
      allowPreparedStatements: 0 as unknown as boolean,
    })
  );
  assert.equal(badTypes.valid, false);
  assert.ok(badTypes.violations.some((v) => v.code === 'INVALID_BOOLEAN_FLAG'));
});

test('[V4-PGP-04] Rejects unsafe session-scoped SET app.tenant_id/role/user_id and set_config(..., false)', () => {
  const unsafeSql = `
    BEGIN;
    SET app.tenant_id = 'tenant-hyd-01';
    SET SESSION app.role = 'BUYER';
    SELECT set_config('app.user_id', 'usr-01', false);
    COMMIT;
  `;
  const scan = scanSqlForPoolingBleed(unsafeSql);
  assert.equal(scan.safe, false);
  assert.ok(scan.violations.some((v) => v.code === 'UNSAFE_SESSION_GUC_SET'));
  assert.ok(scan.violations.some((v) => v.code === 'UNSAFE_SESSION_SET_CONFIG'));
});

test('[V4-PGP-05] Allows safe transaction-scoped SET LOCAL app.* and set_config(..., true)', () => {
  const safeSql = `
    BEGIN;
    -- SET app.tenant_id = 'ignored-comment';
    SET LOCAL app.tenant_id = 'tenant-hyd-01';
    SET LOCAL app.role = 'AGENCY';
    SELECT set_config('app.user_id', 'usr-01', true);
    SELECT pg_advisory_xact_lock(42);
    COMMIT;
  `;
  const scan = scanSqlForPoolingBleed(safeSql);
  assert.equal(scan.safe, true);
  assert.equal(scan.violations.length, 0);
});

test('[V4-PGP-06] Flags session pg_advisory_lock and LISTEN/NOTIFY while allowing pg_advisory_xact_lock', () => {
  const badLock = scanSqlForPoolingBleed('SELECT pg_advisory_lock(999); LISTEN payroll_events;');
  assert.equal(badLock.safe, false);
  const codes = new Set(badLock.violations.map((v) => v.code));
  assert.equal(codes.has('UNSAFE_SESSION_ADVISORY_LOCK'), true);
  assert.equal(codes.has('UNSAFE_LISTEN_NOTIFY'), true);

  const xactLock = scanSqlForPoolingBleed('SELECT pg_try_advisory_xact_lock(999);');
  assert.equal(xactLock.safe, true);
});

test('[V4-PGP-07] Protects env, sslMode, and tenant GUC lookups from Object.prototype keys via Object.hasOwn', () => {
  for (const protoKey of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.equal(isAllowedTenantGuc(protoKey), false);
    const res = validateDbPoolPolicy(
      makeProdPoolConfig({
        env: protoKey,
        sslMode: protoKey,
      })
    );
    assert.equal(res.valid, false);
    assert.ok(res.violations.some((v) => v.code === 'INVALID_ENV'));
    assert.ok(res.violations.some((v) => v.code === 'INVALID_SSL_MODE'));
  }

  const badGucScan = scanSqlForPoolingBleed("SET LOCAL app.custom_evil = '1';");
  assert.equal(badGucScan.safe, false);
  assert.ok(badGucScan.violations.some((v) => v.code === 'UNKNOWN_TENANT_GUC'));
});

test('[V4-PGP-08] Never echoes DSN passwords or credentials on parse errors or valid targets', () => {
  const secretPass = syntheticRuntimePass();

  const malformedDsn = `postgres://atithi_app:${secretPass}@invalid host:badport/atithiops`;
  const parsedBad = parseAndRedactPgDsn(malformedDsn);
  assert.equal(parsedBad.ok, false);
  if (!parsedBad.ok) {
    assert.equal(parsedBad.reason.includes(secretPass), false);
  }

  const dsnCheck = validateDbPoolPolicy(
    makeProdPoolConfig({
      dsn: `postgresql://atithi_app:${secretPass}@db.internal.example.in:6432/atithiops_prod?sslmode=disable`,
    })
  );
  const serialized = JSON.stringify(dsnCheck);
  assert.equal(dsnCheck.valid, false);
  assert.equal(serialized.includes(secretPass), false);
  assert.equal(serialized.includes('atithi_app'), false);
  assert.equal(dsnCheck.redactedTarget, 'postgresql://db.internal.example.in:6432/atithiops_prod');
});

test('[V4-PGP-09] Permits relaxed sslMode only when env === development', () => {
  const devResult = validateDbPoolPolicy(
    makeProdPoolConfig({
      env: 'development',
      sslMode: 'prefer',
    })
  );
  assert.equal(devResult.valid, true);

  const stagingWeak = validateDbPoolPolicy(
    makeProdPoolConfig({
      env: 'staging',
      sslMode: 'prefer',
    })
  );
  assert.equal(stagingWeak.valid, false);
  assert.ok(stagingWeak.violations.some((v) => v.code === 'WEAK_PRODUCTION_TLS'));
});

test('[V4-PGP-10] Emits deterministic SHA-256 config receipt hash excluding secrets', () => {
  const passA = syntheticRuntimePass();
  const passB = syntheticRuntimePass();

  const r1 = validateDbPoolPolicy(
    makeProdPoolConfig({
      dsn: `postgresql://userA:${passA}@pg.example.in:6432/atithi?sslmode=verify-full`,
    })
  );
  const r2 = validateDbPoolPolicy(
    makeProdPoolConfig({
      dsn: `postgresql://userB:${passB}@pg.example.in:6432/atithi?sslmode=verify-full`,
    })
  );
  const r3 = validateDbPoolPolicy(
    makeProdPoolConfig({
      dsn: `postgresql://userA:${passA}@pg.example.in:6432/atithi?sslmode=verify-full`,
      max: 50,
    })
  );

  assert.match(r1.configReceiptSha256, /^[0-9a-f]{64}$/);
  assert.equal(r1.configReceiptSha256, r2.configReceiptSha256);
  assert.notEqual(r1.configReceiptSha256, r3.configReceiptSha256);
});

// ── R-tests: AI Studio audit (dd17e4a) ──
test('R1 DSN-shaped sslMode or env value is never echoed in violations (P1 secret leak)', () => {
  const a = validateDbPoolPolicy(makeProdPoolConfig({ sslMode: 'postgres://app:S3CRET@db.example/x' as never }));
  assert.ok(!JSON.stringify(a.violations).includes('S3CRET'), JSON.stringify(a.violations));
  const b = validateDbPoolPolicy(makeProdPoolConfig({ env: 'prod password=S3CRET' as never }));
  assert.ok(!JSON.stringify(b.violations).includes('S3CRET'), JSON.stringify(b.violations));
});

test('R2 unknown tenant GUC name is not echoed raw in bleed findings (P2)', () => {
  const res = scanSqlForPoolingBleed("SELECT set_config('app.x_S3CRET', 'v', true)");
  assert.equal(res.safe, false);
  assert.ok(!JSON.stringify(res).includes('S3CRET'), JSON.stringify(res));
});
