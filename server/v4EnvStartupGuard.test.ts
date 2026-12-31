import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MIN_SESSION_SECRET_LENGTH,
  assertProdEnvStartupOrThrow,
  validateProdEnvStartup,
} from './v4EnvStartupGuard';

const STRONG_SECRET = 'K9mPq2xR7vL4nW8zB3cF6jH1tY5dG0aS_prodKey99';
const SAFE_RUNTIME_DSN = 'postgresql://app_runtime:S3ntinel_Runtime_Pass_99@db.internal:5432/atithi_v14';

test('[PACK-W45-01] Valid least-privilege production environment passes cleanly', () => {
  const res = validateProdEnvStartup({
    NODE_ENV: 'production',
    DATABASE_URL: SAFE_RUNTIME_DSN,
    SESSION_SECRET: STRONG_SECRET,
    DEBUG: 'false',
    DEV_WORKBENCH: '0',
  });

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.nodeEnv, 'production');
    assert.equal(res.checkedInvariants.length, 4);
  }
  assert.doesNotThrow(() =>
    assertProdEnvStartupOrThrow({
      NODE_ENV: 'production',
      DATABASE_URL: SAFE_RUNTIME_DSN,
      SESSION_SECRET: STRONG_SECRET,
    })
  );
});

test('[PACK-W45-02] Fails closed without DATABASE_URL and refuses postgres/superuser DSN without leaking credentials', () => {
  const missingDsn = validateProdEnvStartup({
    NODE_ENV: 'production',
    SESSION_SECRET: STRONG_SECRET,
  });
  assert.equal(missingDsn.ok, false);
  if (!missingDsn.ok) {
    assert.equal(missingDsn.error, 'PROD_STARTUP_INVARIANT_FAILED');
    assert.ok(missingDsn.violations.some((v) => v.code === 'DATABASE_URL_MISSING'));
  }

  const secretPgPass = 'S3NT1N3L_PG_SUP3RUS3R_P4SSW0RD';
  for (const superUser of ['postgres', 'rdsadmin', 'cloudsqlsuperuser', 'root']) {
    const superDsn = `postgresql://${superUser}:${secretPgPass}@prod-db.internal:5432/atithi_v14`;
    const res = validateProdEnvStartup({
      NODE_ENV: 'production',
      DATABASE_URL: superDsn,
      SESSION_SECRET: STRONG_SECRET,
    });
    assert.equal(res.ok, false, `Expected superuser ${superUser} DSN to fail closed`);
    if (!res.ok) {
      assert.ok(res.violations.some((v) => v.code === 'SUPERUSER_DSN_FORBIDDEN'));
      const serialized = JSON.stringify(res);
      assert.equal(serialized.includes(secretPgPass), false, 'Must never leak DB password');
      assert.equal(serialized.includes('prod-db.internal'), false, 'Must never leak DB host');
    }
  }
});

test('[PACK-W45-03] Refuses missing, weak (<32-char or low-entropy), and placeholder SESSION_SECRET without leaking value', () => {
  assert.equal(MIN_SESSION_SECRET_LENGTH, 32);

  const weakShort = 'S3NT1N3L_SHORT_KEY_123';
  const weakRes = validateProdEnvStartup({
    NODE_ENV: 'production',
    DATABASE_URL: SAFE_RUNTIME_DSN,
    SESSION_SECRET: weakShort,
  });
  assert.equal(weakRes.ok, false);
  if (!weakRes.ok) {
    assert.ok(weakRes.violations.some((v) => v.code === 'WEAK_SESSION_SECRET'));
    assert.equal(JSON.stringify(weakRes).includes(weakShort), false);
  }

  const repeatedLowEntropy = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
  const lowEntropyRes = validateProdEnvStartup({
    NODE_ENV: 'production',
    DATABASE_URL: SAFE_RUNTIME_DSN,
    SESSION_SECRET: repeatedLowEntropy,
  });
  assert.equal(lowEntropyRes.ok, false);
  if (!lowEntropyRes.ok) {
    assert.ok(lowEntropyRes.violations.some((v) => v.code === 'WEAK_SESSION_SECRET'));
    assert.equal(JSON.stringify(lowEntropyRes).includes(repeatedLowEntropy), false);
  }

  const placeholderSecret = 'changeme_S3NT1N3L_super_long_placeholder_key';
  const placeholderRes = validateProdEnvStartup({
    NODE_ENV: 'production',
    DATABASE_URL: SAFE_RUNTIME_DSN,
    SESSION_SECRET: placeholderSecret,
  });
  assert.equal(placeholderRes.ok, false);
  if (!placeholderRes.ok) {
    assert.ok(placeholderRes.violations.some((v) => v.code === 'PLACEHOLDER_SESSION_SECRET'));
    assert.equal(JSON.stringify(placeholderRes).includes('S3NT1N3L'), false);
  }
});

test('[PACK-W45-04] Refuses DEBUG and DEV_WORKBENCH flags in NODE_ENV=production and ensures zero secret leak on throw', () => {
  const debugRes = validateProdEnvStartup({
    NODE_ENV: 'production',
    DATABASE_URL: SAFE_RUNTIME_DSN,
    SESSION_SECRET: STRONG_SECRET,
    DEBUG: 'atithi:*',
    DEV_WORKBENCH: 'true',
    VITE_DEV_WORKBENCH: '1',
  });
  assert.equal(debugRes.ok, false);
  if (!debugRes.ok) {
    assert.ok(debugRes.violations.some((v) => v.code === 'DEBUG_FLAG_FORBIDDEN_IN_PROD'));
    assert.ok(
      debugRes.violations.some(
        (v) => v.code === 'DEV_WORKBENCH_FORBIDDEN_IN_PROD' && v.envKey === 'DEV_WORKBENCH'
      )
    );
    assert.ok(
      debugRes.violations.some(
        (v) => v.code === 'DEV_WORKBENCH_FORBIDDEN_IN_PROD' && v.envKey === 'VITE_DEV_WORKBENCH'
      )
    );
  }

  const sentinelPass = 'S3NT1N3L_THROW_P4SS_99';
  const sentinelSecret = 'S3NT1N3L_THROW_SECRET';
  assert.throws(
    () =>
      assertProdEnvStartupOrThrow({
        NODE_ENV: 'production',
        DATABASE_URL: `postgresql://postgres:${sentinelPass}@db:5432/atithi`,
        SESSION_SECRET: sentinelSecret,
        DEBUG: '1',
      }),
    (err: Error) => {
      assert.equal(err.name, 'PROD_STARTUP_INVARIANT_FAILED');
      assert.equal(err.message.includes(sentinelPass), false);
      assert.equal(err.message.includes(sentinelSecret), false);
      assert.ok(err.message.includes('SUPERUSER_DSN_FORBIDDEN'));
      assert.ok(err.message.includes('WEAK_SESSION_SECRET'));
      assert.ok(err.message.includes('DEBUG_FLAG_FORBIDDEN_IN_PROD'));
      return true;
    }
  );
});

test('[PACK-W45-05] Standalone env guard contains zero reserved service-role tokens', () => {
  const implSrc = fs.readFileSync(
    path.join(process.cwd(), 'server/v4EnvStartupGuard.ts'),
    'utf8'
  );
  const testSrc = fs.readFileSync(
    path.join(process.cwd(), 'server/v4EnvStartupGuard.test.ts'),
    'utf8'
  );
  const banned = `${'SYS'}${'TEM'}`;
  assert.equal(implSrc.includes(banned), false);
  assert.equal(testSrc.includes(banned), false);
});
