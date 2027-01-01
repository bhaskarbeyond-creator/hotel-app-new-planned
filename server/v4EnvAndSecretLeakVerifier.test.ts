import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  CORE_CRYPTO_SECRET_KEYS,
  REQUIRED_PRODUCTION_ENV_VARS,
  validateProductionRuntimeEnv,
  verifyEnvTemplate,
} from './v4EnvAndSecretLeakVerifier';

function buildSafeEnvTemplate(overrides: Record<string, string> = {}): string {
  const map = new Map<string, string>();
  for (const key of REQUIRED_PRODUCTION_ENV_VARS) {
    if (key === 'PAYMENT_PROVIDER') {
      map.set(key, 'UNCONFIGURED');
    } else if (key === 'APP_TIMEZONE') {
      map.set(key, 'Asia/Kolkata');
    } else if (key === 'WHATSAPP_SANDBOX_MODE') {
      map.set(key, 'true');
    } else if (key === 'WHATSAPP_PRODUCTION_ENABLED') {
      map.set(key, 'false');
    } else if (key === 'DATABASE_URL') {
      map.set(key, 'postgresql://app_runtime:<PASSWORD>@127.0.0.1:5432/atithi_ops?sslmode=require');
    } else {
      map.set(key, '');
    }
  }
  for (const [k, v] of Object.entries(overrides)) {
    map.set(k, v);
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('\n')
    .concat('\n');
}

function buildValidProdRuntimeEnv(
  overrides: Record<string, string | undefined> = {}
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {
    NODE_ENV: 'production',
    PORT: '4000',
    LOG_LEVEL: 'info',
    MAINTENANCE_MODE: 'false',
    APP_TIMEZONE: 'Asia/Kolkata',
    ALLOWED_ORIGINS: 'https://ops.atithi.example,https://portal.atithi.example',
    REQUIRE_DURABLE_WEBHOOK_STORE: 'true',
    ENFORCE_ADMIN_MFA_STEP_UP: 'true',
    PGHOST: 'db.internal.atithi.example',
    PGDATABASE: 'atithi_prod',
    PGUSER: 'app_runtime',
    PGSSLMODE: 'verify-full',
    DATABASE_URL: 'postgresql://app_runtime:prodStrongVaultToken987654@db.internal.atithi.example:5432/atithi_prod',
    PAYMENT_PROVIDER: 'UNCONFIGURED',
    PRODUCT_DEMO_PASSWORD_MAP: '',
  };

  CORE_CRYPTO_SECRET_KEYS.forEach((key, idx) => {
    env[key] = `AtithiProdSecretKey_${idx}_${'9aB7cD5eF3gH1jK8mN4pQ2rS6tU0vWxyz'}`;
  });

  for (const [k, v] of Object.entries(overrides)) {
    env[k] = v;
  }
  return env;
}

test('[V4-ENV-01] Complete env template with placeholders and PAYMENT_PROVIDER=UNCONFIGURED passes with zero findings', () => {
  const tpl = buildSafeEnvTemplate();
  const report = verifyEnvTemplate(tpl);
  assert.equal(report.ok, true, `Unexpected findings: ${JSON.stringify(report.findings)}`);
  assert.equal(report.declaredKeyCount, REQUIRED_PRODUCTION_ENV_VARS.length);
  assert.deepEqual(report.missingRequiredVars, []);
  assert.deepEqual(report.duplicateKeys, []);
  assert.equal(report.paymentProviderValue, 'UNCONFIGURED');
});

test('[V4-ENV-02] Workspace .env.example documents all 41 production keys with zero leaks and defaults PAYMENT_PROVIDER=UNCONFIGURED', () => {
  const diskEnv = fs.readFileSync(path.join(process.cwd(), '.env.example'), 'utf8');
  const rawReport = verifyEnvTemplate(diskEnv);
  assert.deepEqual(rawReport.missingRequiredVars, []);
  assert.deepEqual(rawReport.duplicateKeys, []);
  assert.equal(
    rawReport.findings.some((f) => f.code === 'LIVE_SECRET_LEAK' || f.code === 'PLAINTEXT_PASSWORD_IN_TEMPLATE'),
    false
  );
  // Workspace .env.example now defaults PAYMENT_PROVIDER=UNCONFIGURED, so the strict verifier must find no provider finding
  assert.equal(
    rawReport.findings.some((f) => f.code === 'PAYMENT_PROVIDER_NOT_UNCONFIGURED'),
    false,
    `Unexpected findings: ${JSON.stringify(rawReport.findings)}`
  );
  assert.equal(rawReport.paymentProviderValue, 'UNCONFIGURED');

  // When PAYMENT_PROVIDER=UNCONFIGURED is set, workspace template passes cleanly
  const normalized = diskEnv.replace(/^PAYMENT_PROVIDER=.*$/m, 'PAYMENT_PROVIDER=UNCONFIGURED');
  const passReport = verifyEnvTemplate(normalized);
  assert.equal(passReport.ok, true, `Unexpected findings: ${JSON.stringify(passReport.findings)}`);
});

test('[V4-ENV-03] Detects missing required production env variables fail-closed', () => {
  const tpl = buildSafeEnvTemplate().replace(/^ADMIN_MFA_ENC_KEY=.*\n/m, '');
  const report = verifyEnvTemplate(tpl);
  assert.equal(report.ok, false);
  assert.deepEqual(report.missingRequiredVars, ['ADMIN_MFA_ENC_KEY']);
  assert.ok(report.findings.some((f) => f.code === 'MISSING_REQUIRED_VAR' && f.key === 'ADMIN_MFA_ENC_KEY'));
});

test('[V4-ENV-04] Detects all forbidden live secret patterns (Stripe, Razorpay, Google, GitHub, whsec, AWS, JWT, PEM) including inside comments', () => {
  const leaks = [
    `SESSION_SECRET=${'sk_'}${'live_'}0123456789abcd`,
    `RAZORPAY_KEY_ID=${'rzp_'}${'live_'}0123456789abcd`,
    `WHATSAPP_ACCESS_TOKEN=${'AI'}${'za'}SyDummyKeyValue1234567890abcd`,
    `INTERNAL_API_TOKEN=${'ghp_'}0123456789abcdef`,
    `INTERNAL_API_TOKEN=${'github_'}${'pat_'}11ABCDEF0123456789_xyz`,
    `RAZORPAY_WEBHOOK_SECRET=${'wh'}${'sec_'}0123456789abcdef`,
    `SERVER_KYC_PEPPER=${'AK'}${'IA'}IOSFODNN7EXAMPLE`,
    `# pasted token: ${'eyJ'}hbGciOiJIUzI1NiJ9.${'eyJ'}zdWIiOiIxMjMifQ.sig987654`,
    `# -----${'BEGIN'} RSA ${'PRIVATE KEY'}-----`,
  ];

  for (const leak of leaks) {
    const tpl = `${buildSafeEnvTemplate()}\n${leak}\n`;
    const report = verifyEnvTemplate(tpl);
    assert.equal(report.ok, false, `Must reject secret leak: ${leak}`);
    assert.ok(
      report.findings.some((f) => f.code === 'LIVE_SECRET_LEAK'),
      `Expected LIVE_SECRET_LEAK for: ${leak}`
    );
  }
});

test('[V4-ENV-05] Enforces strict PAYMENT_PROVIDER=UNCONFIGURED default in env templates', () => {
  for (const badProvider of ['', 'RAZORPAY', 'RAZORPAY_LIVE', 'STRIPE', 'SANDBOX']) {
    const report = verifyEnvTemplate(buildSafeEnvTemplate({ PAYMENT_PROVIDER: badProvider }));
    assert.equal(report.ok, false, `Must reject PAYMENT_PROVIDER=${badProvider}`);
    assert.ok(
      report.findings.some((f) => f.code === 'PAYMENT_PROVIDER_NOT_UNCONFIGURED'),
      `Expected PAYMENT_PROVIDER_NOT_UNCONFIGURED for "${badProvider}"`
    );
  }
});

test('[V4-ENV-06] Rejects plaintext DB passwords, embedded DATABASE_URL passwords, and non-placeholder secrets', () => {
  const plainDbPass = verifyEnvTemplate(buildSafeEnvTemplate({ PGPASSWORD: 'my-real-db-password-123' }));
  assert.equal(plainDbPass.ok, false);
  assert.ok(plainDbPass.findings.some((f) => f.code === 'PLAINTEXT_PASSWORD_IN_TEMPLATE'));

  const urlLeak = verifyEnvTemplate(
    buildSafeEnvTemplate({ DATABASE_URL: 'postgresql://app_runtime:RealPass99@prod-db:5432/atithi' })
  );
  assert.equal(urlLeak.ok, false);
  assert.ok(urlLeak.findings.some((f) => f.code === 'DATABASE_URL_CREDENTIALS_LEAK'));

  const secretLeak = verifyEnvTemplate(
    buildSafeEnvTemplate({ PRODUCT_SESSION_SECRET: 'deadbeef0123456789deadbeef012345' })
  );
  assert.equal(secretLeak.ok, false);
  assert.ok(secretLeak.findings.some((f) => f.code === 'NON_EMPTY_SECRET_IN_TEMPLATE'));
});

test('[V4-ENV-07] Fails closed on duplicate keys, malformed syntax lines, and empty templates', () => {
  assert.equal(verifyEnvTemplate('').findings[0].code, 'EMPTY_TEMPLATE');
  assert.equal(verifyEnvTemplate('   \n# only comments\n').ok, false);

  const dup = verifyEnvTemplate(`${buildSafeEnvTemplate()}\nPORT=3000\n`);
  assert.equal(dup.ok, false);
  assert.deepEqual(dup.duplicateKeys, ['PORT']);
  assert.ok(dup.findings.some((f) => f.code === 'DUPLICATE_ENV_KEY'));

  const badLine = verifyEnvTemplate(`${buildSafeEnvTemplate()}\nNOT_A_VALID_ASSIGNMENT\n`);
  assert.equal(badLine.ok, false);
  assert.ok(badLine.findings.some((f) => f.code === 'INVALID_LINE_SYNTAX'));
});

test('[V4-ENV-08] validateProductionRuntimeEnv enforces strong distinct secrets, non-superuser DB + TLS, MFA/outbox/IST flags, and payment guardrails', () => {
  assert.equal(validateProductionRuntimeEnv(buildValidProdRuntimeEnv()).ok, true);

  // Weak or placeholder secret
  const weak = validateProductionRuntimeEnv(buildValidProdRuntimeEnv({ SESSION_SECRET: 'changeme' }));
  assert.equal(weak.ok, false);
  assert.ok(weak.findings.some((f) => f.code === 'WEAK_OR_MISSING_PROD_SECRET'));

  // Reused secret across keys
  const valid = buildValidProdRuntimeEnv();
  const reused = validateProductionRuntimeEnv(
    buildValidProdRuntimeEnv({ PRODUCT_SESSION_SECRET: valid.SESSION_SECRET })
  );
  assert.equal(reused.ok, false);
  assert.ok(reused.findings.some((f) => f.code === 'REUSED_CRYPTO_SECRET'));

  // Superuser DB & disabled SSL
  const badDb = validateProductionRuntimeEnv(
    buildValidProdRuntimeEnv({
      DATABASE_URL: 'postgresql://postgres:ci_test_password@db:5432/atithi',
      PGUSER: 'postgres',
      PGSSLMODE: 'disable',
    })
  );
  assert.equal(badDb.ok, false);
  assert.ok(badDb.findings.filter((f) => f.code === 'UNSAFE_PROD_DB_CONFIG').length >= 3);

  // Demo password map, wildcard origin, missing MFA/durable store, non-IST timezone
  const badFlags = validateProductionRuntimeEnv(
    buildValidProdRuntimeEnv({
      PRODUCT_DEMO_PASSWORD_MAP: '{"admin@demo":"demo123"}',
      ALLOWED_ORIGINS: '*',
      REQUIRE_DURABLE_WEBHOOK_STORE: 'false',
      ENFORCE_ADMIN_MFA_STEP_UP: 'false',
      APP_TIMEZONE: 'UTC',
    })
  );
  assert.equal(badFlags.ok, false);
  assert.ok(badFlags.findings.some((f) => f.code === 'DEMO_PASSWORDS_ENABLED_IN_PROD'));
  assert.ok(badFlags.findings.filter((f) => f.code === 'UNSAFE_PROD_SECURITY_FLAG').length >= 4);

  // Razorpay without keys fails closed
  const incompletePay = validateProductionRuntimeEnv(
    buildValidProdRuntimeEnv({ PAYMENT_PROVIDER: 'RAZORPAY' })
  );
  assert.equal(incompletePay.ok, false);
  assert.ok(incompletePay.findings.some((f) => f.code === 'UNSAFE_PAYMENT_PROVIDER_CONFIG'));
});

test('[V4-ENV-09] Enforces strict zero external runtime dependencies in v4EnvAndSecretLeakVerifier.ts', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'server', 'v4EnvAndSecretLeakVerifier.ts'),
    'utf8'
  );
  const codeWithoutComments = src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  assert.equal(/^\s*import\s+/m.test(codeWithoutComments), false, 'Must have zero runtime imports');
  assert.equal(/\brequire\s*\(/.test(codeWithoutComments), false, 'Must have zero require() calls');
});
