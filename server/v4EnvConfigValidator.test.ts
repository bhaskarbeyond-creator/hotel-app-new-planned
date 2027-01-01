import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EnvConfigValidationError,
  assertStartupEnvConfig,
  validateEnvConfig,
} from './v4EnvConfigValidator';

const SECRET_SESSION = 's3ss_atithi_prod_key_9Q7mKx2Lp8Vn4Rz6Wt1Yb5Hc';
const SECRET_COOKIE = 'c00k_atithi_prod_key_3F8jNm6Pq2Xs9Dv4Lw7Zc1Gh';
const SECRET_HMAC = 'hmac_atithi_prod_key_5T2rBv8Kp4Mn7Qx1Jy6Wd9Fs';
const SECRET_CSRF = 'csrf_atithi_prod_key_7K4xLp9Qw2Zm6Rt8Vy3Nb5Dj';
const DB_PASSWORD = 'PgPr0d_UltraSecret_Pass_2026_9xKmLp!';
const RAIL_RZPX_SECRET = 'rzpx_live_top_secret_value_for_leak_test_998877';
const RAIL_EPFO_SECRET = 'epfo_esic_top_secret_value_for_leak_test_665544';
const RAIL_SMS_KEY = 'sms_otp_top_secret_value_for_leak_test_332211';
const RAIL_EKYC_SECRET = 'digilocker_top_secret_value_for_leak_test_112233';
const RAIL_GST_KEY = 'gst_tally_top_secret_value_for_leak_test_445566';

function makeValidProdEnv(
  overrides: Record<string, string | undefined> = {}
): Record<string, string | undefined> {
  return {
    NODE_ENV: 'production',
    SESSION_SECRET: SECRET_SESSION,
    PRODUCT_SESSION_SECRET: SECRET_COOKIE,
    OTP_HMAC_SECRET: SECRET_HMAC,
    CSRF_SECRET: SECRET_CSRF,
    DATABASE_URL: `postgresql://atithi_app:${encodeURIComponent(DB_PASSWORD)}@pg-prod.internal:5432/atithiops_v4?sslmode=verify-full`,
    ALLOWED_ORIGINS: 'https://app.atithiops.in,https://admin.atithiops.in',
    ...overrides,
  };
}

function collectAllStrings(report: unknown): string {
  return JSON.stringify(report);
}

test('01. Valid production config passes with all 4 distinct secrets, TLS DB, exact HTTPS origins, and 5 disabled optional rails', () => {
  const report = assertStartupEnvConfig(makeValidProdEnv());
  assert.equal(report.valid, true);
  assert.equal(report.mode, 'production');
  assert.equal(report.errors.length, 0);
  assert.equal(report.secrets.length, 4);
  assert.equal(
    report.secrets.every((s) => s.valid && s.meetsMinBytes),
    true
  );
  assert.equal(report.database.valid, true);
  assert.equal(report.database.sslSatisfied, true);
  assert.deepEqual(report.allowedOrigins.origins, [
    'https://app.atithiops.in',
    'https://admin.atithiops.in',
  ]);
  assert.equal(report.externalRails.length, 5);
  assert.deepEqual(
    report.externalRails.map((r) => r.railId),
    ['RAZORPAYX', 'EPFO_ESIC', 'SMS_OTP', 'EKYC', 'GST_TALLY']
  );
  assert.equal(
    report.externalRails.every((r) => r.status === 'DISABLED_UNCONFIGURED' && !r.enabled),
    true
  );
});

test('02. Valid development config passes with localhost HTTP origins and local non-SSL Postgres', () => {
  const devReport = assertStartupEnvConfig({
    NODE_ENV: 'development',
    DATABASE_URL: 'postgres://postgres:localdevpass99@localhost:5432/atithi_dev',
    ALLOWED_ORIGINS: 'http://localhost:3000,http://127.0.0.1:5173',
  });

  assert.equal(devReport.valid, true);
  assert.equal(devReport.mode, 'development');
  assert.equal(devReport.errors.length, 0);
  assert.equal(devReport.database.valid, true);
  assert.deepEqual(devReport.allowedOrigins.origins, [
    'http://localhost:3000',
    'http://127.0.0.1:5173',
  ]);
});

test('03. Missing, short (<32 bytes), low-entropy, or placeholder secrets fail closed in production', () => {
  const missingCsrf = validateEnvConfig(makeValidProdEnv({ CSRF_SECRET: undefined }));
  assert.equal(missingCsrf.valid, false);
  assert.equal(
    missingCsrf.errors.some((e) => e.code === 'SECRET_MISSING' && e.key === 'CSRF_SECRET'),
    true
  );

  const shortSecretValue = 'too_short_31_bytes_secret_12345';
  assert.equal(Buffer.byteLength(shortSecretValue, 'utf8'), 31);
  const shortSession = validateEnvConfig(makeValidProdEnv({ SESSION_SECRET: shortSecretValue }));
  assert.equal(shortSession.valid, false);
  assert.equal(
    shortSession.errors.some((e) => e.code === 'SECRET_TOO_SHORT' && e.key === 'SESSION_SECRET'),
    true
  );

  const placeholderCookie = validateEnvConfig(
    makeValidProdEnv({ PRODUCT_SESSION_SECRET: 'changeme-replace-with-32-byte-secret' })
  );
  assert.equal(placeholderCookie.valid, false);
  assert.equal(
    placeholderCookie.errors.some(
      (e) => e.code === 'SECRET_PLACEHOLDER' && e.key === 'PRODUCT_SESSION_SECRET'
    ),
    true
  );

  const lowEntropyHmac = validateEnvConfig(
    makeValidProdEnv({ OTP_HMAC_SECRET: 'x'.repeat(40) })
  );
  assert.equal(lowEntropyHmac.valid, false);
  assert.equal(
    lowEntropyHmac.errors.some(
      (e) => e.code === 'SECRET_LOW_ENTROPY' && e.key === 'OTP_HMAC_SECRET'
    ),
    true
  );
});

test('04. Reused secrets across session/cookie/HMAC/CSRF or extra signing keys fail closed with zero secret leakage', () => {
  const reused = validateEnvConfig(
    makeValidProdEnv({
      CSRF_SECRET: SECRET_SESSION,
      ADMIN_MFA_ENC_KEY: SECRET_HMAC,
    })
  );
  assert.equal(reused.valid, false);
  const reuseErrors = reused.errors.filter((e) => e.code === 'SECRET_REUSED');
  assert.equal(reuseErrors.length, 2);

  assert.throws(
    () =>
      assertStartupEnvConfig(
        makeValidProdEnv({
          PRODUCT_SESSION_SECRET: SECRET_SESSION,
        })
      ),
    (err: unknown) => {
      assert.equal(err instanceof EnvConfigValidationError, true);
      const text = err instanceof Error ? err.message : '';
      assert.equal(text.includes(SECRET_SESSION), false);
      assert.equal(text.includes('SECRET_REUSED'), true);
      return true;
    }
  );

  const serialized = collectAllStrings(reused);
  for (const secret of [SECRET_SESSION, SECRET_COOKIE, SECRET_HMAC, SECRET_CSRF, DB_PASSWORD]) {
    assert.equal(serialized.includes(secret), false);
  }
});

test('05. Production rejects missing SSL, sslmode=disable/prefer, and placeholder DB password', () => {
  const noSsl = validateEnvConfig(
    makeValidProdEnv({
      DATABASE_URL: `postgresql://atithi_app:${encodeURIComponent(DB_PASSWORD)}@pg-prod.internal:5432/atithiops_v4`,
    })
  );
  assert.equal(noSsl.valid, false);
  assert.equal(
    noSsl.errors.some((e) => e.code === 'DATABASE_SSL_REQUIRED'),
    true
  );

  const disabledSsl = validateEnvConfig(
    makeValidProdEnv({
      DATABASE_URL: `postgresql://atithi_app:${encodeURIComponent(DB_PASSWORD)}@pg-prod.internal:5432/atithiops_v4?sslmode=disable`,
      PGSSLMODE: 'require',
    })
  );
  assert.equal(disabledSsl.valid, false);
  assert.equal(
    disabledSsl.errors.some((e) => e.code === 'DATABASE_SSL_INSECURE'),
    true
  );

  const pgSslEnvAccepted = validateEnvConfig(
    makeValidProdEnv({
      DATABASE_URL: `postgresql://atithi_app:${encodeURIComponent(DB_PASSWORD)}@pg-prod.internal:5432/atithiops_v4`,
      PGSSLMODE: 'require',
    })
  );
  assert.equal(pgSslEnvAccepted.valid, true);
  assert.equal(pgSslEnvAccepted.database.sslSatisfied, true);

  const badDbPass = validateEnvConfig(
    makeValidProdEnv({
      DATABASE_URL: 'postgresql://atithi_app:changeme@pg-prod.internal:5432/atithiops_v4?sslmode=require',
    })
  );
  assert.equal(badDbPass.valid, false);
  assert.equal(
    badDbPass.errors.some((e) => e.code === 'DATABASE_PASSWORD_PLACEHOLDER'),
    true
  );
  assert.equal(collectAllStrings(badDbPass).includes('changeme@pg-prod'), false);
});

test('06. Production rejects HTTP origins, wildcards, paths/trailing slashes, and invalid URLs in ALLOWED_ORIGINS', () => {
  const httpOrigin = validateEnvConfig(
    makeValidProdEnv({
      ALLOWED_ORIGINS: 'http://app.atithiops.in',
    })
  );
  assert.equal(httpOrigin.valid, false);
  assert.equal(
    httpOrigin.errors.some((e) => e.code === 'ALLOWED_ORIGINS_HTTP_FORBIDDEN'),
    true
  );

  const wildcardOrigin = validateEnvConfig(
    makeValidProdEnv({
      ALLOWED_ORIGINS: 'https://*.atithiops.in,*',
    })
  );
  assert.equal(wildcardOrigin.valid, false);
  assert.equal(
    wildcardOrigin.errors.some((e) => e.code === 'ALLOWED_ORIGINS_WILDCARD_FORBIDDEN'),
    true
  );

  const pathOrigin = validateEnvConfig(
    makeValidProdEnv({
      ALLOWED_ORIGINS: 'https://app.atithiops.in/',
    })
  );
  assert.equal(pathOrigin.valid, false);
  assert.equal(
    pathOrigin.errors.some((e) => e.code === 'ALLOWED_ORIGINS_NOT_EXACT_ORIGIN'),
    true
  );
});

test('07. Reports all 5 external rails (RazorpayX, EPFO/ESIC, SMS/OTP, eKYC, GST/Tally) accurately without leaking any secret values', () => {
  const withAllRails = validateEnvConfig(
    makeValidProdEnv({
      RAZORPAYX_KEY_ID: 'rzp_live_id_12345',
      RAZORPAYX_KEY_SECRET: RAIL_RZPX_SECRET,
      RAZORPAYX_ACCOUNT_NUMBER: '2323230041234567',
      PROVIDER_LEGAL_SIGNOFF_RAZORPAYX_DBT: 'true',

      EPFO_ESIC_CLIENT_ID: 'epfo_client_001',
      EPFO_ESIC_CLIENT_SECRET: RAIL_EPFO_SECRET,
      EPFO_ESTABLISHMENT_CODE: 'MHBAN1234567000',

      SMS_OTP_PROVIDER_KEY: RAIL_SMS_KEY,
      SMS_OTP_SENDER_ID: 'ATITHI',

      DIGILOCKER_CLIENT_ID: 'dl_client_99',
      DIGILOCKER_CLIENT_SECRET: RAIL_EKYC_SECRET,

      GST_TALLY_PROVIDER_KEY: RAIL_GST_KEY,
      GST_TALLY_GSTIN: '27AAACB2894G1Z5',
    })
  );

  assert.equal(withAllRails.valid, true);
  assert.equal(
    withAllRails.externalRails.every((r) => r.status === 'CONFIGURED' && r.enabled),
    true
  );
  const rzpx = withAllRails.externalRails.find((r) => r.railId === 'RAZORPAYX');
  assert.equal(rzpx?.legalSignOffPresent, true);

  // Partial rail fails closed in production, while serialized output NEVER contains secret strings
  const partialRail = validateEnvConfig(
    makeValidProdEnv({
      RAZORPAYX_KEY_ID: 'rzp_live_id_12345',
      RAZORPAYX_KEY_SECRET: RAIL_RZPX_SECRET,
      // Missing RAZORPAYX_ACCOUNT_NUMBER
      EPFO_ESIC_CLIENT_ID: 'epfo_client_001',
      EPFO_ESIC_CLIENT_SECRET: 'placeholder',
      SMS_OTP_PROVIDER_KEY: RAIL_SMS_KEY,
      SMS_OTP_SENDER_ID: 'ATITHI',
      DIGILOCKER_CLIENT_ID: 'dl_client_99',
      DIGILOCKER_CLIENT_SECRET: RAIL_EKYC_SECRET,
      GST_TALLY_PROVIDER_KEY: RAIL_GST_KEY,
      GST_TALLY_GSTIN: 'BAD_GSTIN',
    })
  );

  assert.equal(partialRail.valid, false);
  assert.equal(
    partialRail.externalRails.find((r) => r.railId === 'RAZORPAYX')?.status,
    'PARTIALLY_CONFIGURED'
  );
  assert.equal(
    partialRail.errors.some((e) => e.code === 'RAIL_PLACEHOLDER_SECRET' && e.key === 'EPFO_ESIC_CLIENT_SECRET'),
    true
  );
  assert.equal(
    partialRail.errors.some((e) => e.code === 'RAIL_INVALID_FORMAT' && e.key === 'GST_TALLY_GSTIN'),
    true
  );

  const fullSerialized = collectAllStrings(withAllRails) + collectAllStrings(partialRail);
  for (const secret of [
    SECRET_SESSION,
    SECRET_COOKIE,
    SECRET_HMAC,
    SECRET_CSRF,
    DB_PASSWORD,
    RAIL_RZPX_SECRET,
    RAIL_EPFO_SECRET,
    RAIL_SMS_KEY,
    RAIL_EKYC_SECRET,
    RAIL_GST_KEY,
  ]) {
    assert.equal(fullSerialized.includes(secret), false, 'Secret value leaked in report output');
  }
});

test('08. Rejects browser-exposed VITE_* secret keys and unrecognized NODE_ENV fail-closed', () => {
  const report = validateEnvConfig(
    makeValidProdEnv({
      NODE_ENV: 'production-typo',
      VITE_JWT_SECRET: 'exposed_secret_should_never_exist',
    })
  );
  assert.equal(report.valid, false);
  assert.equal(report.mode, 'production');
  assert.equal(
    report.errors.some((e) => e.code === 'INVALID_NODE_ENV'),
    true
  );
  assert.equal(
    report.errors.some((e) => e.code === 'VITE_SECRET_KEY_FORBIDDEN' && e.key === 'VITE_JWT_SECRET'),
    true
  );
  assert.equal(collectAllStrings(report).includes('exposed_secret_should_never_exist'), false);
});
