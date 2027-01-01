import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';

import {
  EXTERNAL_PROVIDER_RAIL_KEYS,
  EXTERNAL_PROVIDER_SPECS,
  ExternalProviderGateError,
  assertExternalProviderReady,
  classifyProviderEnvValue,
  evaluateAllExternalProviders,
  evaluateExternalProviderRail,
  requireExternalProviderHttpGate,
  type ExternalProviderRailKey,
} from './v4ExternalProviderGate';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');

function buildValidFormatEnv(): Record<string, string> {
  return {
    RAZORPAYX_KEY_ID: ['rzp', 'live', '98KxQwErTy123456'].join('_'),
    RAZORPAYX_KEY_SECRET: ['rzp', 'live', 'secret_can_77a8b9c0d1e2'].join('_'),
    RAZORPAYX_ACCOUNT_NUMBER: '2323230000123456',

    EPFO_TRRN_API_KEY: 'epfo_trrn_key_a1b2c3d4e5f6',
    EPFO_ESTABLISHMENT_CODE: 'MHBAN0012345000',
    ESIC_EMPLOYER_CODE: '31000123450001001',

    SMS_PROVIDER_API_KEY: 'dlt_sms_key_k9m8n7p6q5r4',
    SMS_SENDER_ID: 'ATITHI',
    WHATSAPP_ACCESS_TOKEN: 'EAAGm0PX4ZCpsBA_valid_token_987654',
    WHATSAPP_PHONE_NUMBER_ID: '104958672345678',
    WHATSAPP_APP_SECRET: 'wa_app_sec_z9y8x7w6v5u4',
    OTP_HMAC_SECRET: 'otp_hmac_sec_4f3e2d1c0b9a8f7e',

    EKYC_PROVIDER_API_KEY: 'ekyc_api_key_q1w2e3r4t5y6',
    EKYC_PROVIDER_SECRET: 'ekyc_sec_val_a1s2d3f4g5h6',
    SERVER_KYC_PEPPER: 'kyc_pepper_9a8b7c6d5e4f3a2b',

    GST_FILING_API_KEY: 'gst_irp_key_l1k2j3h4g5f6',
    GST_FILING_CLIENT_ID: 'atithi_gst_client_01',
    GST_FILING_CLIENT_SECRET: 'gst_client_sec_m9n8b7v6c5x4',
  };
}

test('[PROVIDER-GATE-01] Missing or blank env vars fail closed 503 PROVIDER_UNAVAILABLE with ready: false across all 5 rails', () => {
  assert.deepEqual(EXTERNAL_PROVIDER_RAIL_KEYS, [
    'RAZORPAYX_DBT',
    'EPFO_ESIC_TRRN',
    'SMS_WHATSAPP_OTP',
    'EKYC',
    'GST_TALLY',
  ]);

  const emptyEnv: Record<string, string | undefined> = {};
  const whitespaceEnv: Record<string, string> = {};
  for (const rail of EXTERNAL_PROVIDER_RAIL_KEYS) {
    for (const rule of EXTERNAL_PROVIDER_SPECS[rail].rules) {
      whitespaceEnv[rule.envVar] = '   ';
    }
  }

  for (const env of [emptyEnv, whitespaceEnv]) {
    for (const rail of EXTERNAL_PROVIDER_RAIL_KEYS) {
      const res = evaluateExternalProviderRail(rail, env);
      assert.equal(res.ok, false);
      assert.equal(res.status, 503);
      assert.equal(res.error, 'PROVIDER_UNAVAILABLE');
      assert.equal(res.ready, false);
      assert.equal(res.formatValid, false);
      assert.equal(res.connectivityVerified, false);
      assert.equal(res.readinessScope, 'FORMAT_CHECK_ONLY');
      assert.deepEqual(
        res.missingEnv,
        EXTERNAL_PROVIDER_SPECS[rail].rules.map((r) => r.envVar)
      );

      assert.throws(
        () => assertExternalProviderReady(rail, env),
        (err: unknown) => {
          assert.ok(err instanceof ExternalProviderGateError);
          assert.equal(err.status, 503);
          assert.equal(err.code, 'PROVIDER_UNAVAILABLE');
          assert.equal(err.ready, false);
          return true;
        }
      );
    }

    const summary = evaluateAllExternalProviders(env);
    assert.equal(summary.ok, false);
    assert.equal(summary.status, 503);
    assert.equal(summary.error, 'PROVIDER_UNAVAILABLE');
    assert.equal(summary.ready, false);
    assert.equal(summary.readyCount, 0);
    assert.equal(summary.totalCount, 5);
    assert.deepEqual(summary.blockedRails, EXTERNAL_PROVIDER_RAIL_KEYS);
  }
});

test('[PROVIDER-GATE-02] Placeholder and malformed keys fail closed 503 and NEVER leak env values or secrets in payloads', () => {
  const placeholderInputs = [
    'placeholder',
    'changeme',
    'CHANGE_ME',
    'YOUR_KEY_HERE',
    '<RAZORPAYX_KEY_SECRET>',
    '${OTP_HMAC_SECRET}',
    '{{WHATSAPP_ACCESS_TOKEN}}',
    'dummy_secret_value',
    'mock_api_key',
    'test_key_123456',
    'sandbox_key_123456',
    'demo_secret_123456',
    ['rzp', 'live', 'placeholder_1234'].join('_'),
    'rzp_test_98KxQwErTy123456',
    'aaaaaaaaaaaa',
    '000000000000',
  ];

  for (const val of placeholderInputs) {
    assert.notEqual(
      classifyProviderEnvValue(val, /^rzp_live_[A-Za-z0-9_-]{8,}$/),
      'FORMAT_VALID',
      `Placeholder/non-live token "${val}" must never pass live credential check`
    );
  }

  // Test partial configuration with high-sensitivity canary secrets + one placeholder/malformed var:
  // Error response MUST fail closed 503 and NEVER leak either the canary secrets or the bad value.
  for (const rail of EXTERNAL_PROVIDER_RAIL_KEYS) {
    const partialEnv = buildValidFormatEnv();
    const firstVar = EXTERNAL_PROVIDER_SPECS[rail].rules[0].envVar;
    partialEnv[firstVar] = 'placeholder_secret_CANARY_DO_NOT_ECHO';

    const result = evaluateExternalProviderRail(rail, partialEnv);
    assert.equal(result.ok, false);
    assert.equal(result.status, 503);
    assert.equal(result.error, 'PROVIDER_UNAVAILABLE');
    assert.equal(result.ready, false);
    assert.deepEqual(result.placeholderEnv, [firstVar]);

    const serialized = JSON.stringify(result);
    for (const [envName, envVal] of Object.entries(partialEnv)) {
      assert.equal(
        serialized.includes(envVal),
        false,
        `503 payload for ${rail} leaked value of ${envName}`
      );
    }
  }

  // Specific format rejections (non-placeholder string in wrong format fails closed 503)
  const formatMismatchCases: ReadonlyArray<readonly [ExternalProviderRailKey, string, string]> = [
    ['RAZORPAYX_DBT', 'RAZORPAYX_KEY_ID', 'not_a_live_rzp_key'],
    ['RAZORPAYX_DBT', 'RAZORPAYX_ACCOUNT_NUMBER', 'ACCT-XYZ-999'],
    ['EPFO_ESIC_TRRN', 'EPFO_ESTABLISHMENT_CODE', 'bad'],
    ['EPFO_ESIC_TRRN', 'ESIC_EMPLOYER_CODE', 'ESIC_NON_NUMERIC'],
    ['SMS_WHATSAPP_OTP', 'SMS_SENDER_ID', 'TOO_LONG_SENDER_ID_VALUE'],
    ['SMS_WHATSAPP_OTP', 'WHATSAPP_PHONE_NUMBER_ID', 'not-numeric-phone-id'],
    ['EKYC', 'SERVER_KYC_PEPPER', 'short'],
    ['GST_TALLY', 'GST_FILING_CLIENT_ID', 'bad id'],
  ];

  for (const [rail, envVar, badVal] of formatMismatchCases) {
    const env = buildValidFormatEnv();
    env[envVar] = badVal;
    const res = evaluateExternalProviderRail(rail, env);
    assert.equal(res.status, 503, `${rail}.${envVar} must fail closed 503 on malformed value`);
    assert.equal(res.error, 'PROVIDER_UNAVAILABLE');
    assert.equal(res.ready, false);
    assert.equal(res.invalidFormatEnv.includes(envVar), true);
    const serialized = JSON.stringify(res);
    assert.equal(serialized.includes(badVal), false, 'Malformed env value must not be echoed');
    for (const secretVal of Object.values(env)) {
      assert.equal(serialized.includes(secretVal), false, 'No sibling secret may leak');
    }
  }
});

test('[PROVIDER-GATE-03] HTTP fail-closed gate emits HTTP 503 PROVIDER_UNAVAILABLE with no-store headers and zero secret leakage', async () => {
  const partialEnv = buildValidFormatEnv();
  partialEnv.RAZORPAYX_KEY_SECRET = 'changeme';
  partialEnv.EPFO_TRRN_API_KEY = 'placeholder_epfo_secret_99';
  partialEnv.OTP_HMAC_SECRET = '   ';
  partialEnv.SERVER_KYC_PEPPER = 'dummy_pepper_value';
  partialEnv.GST_FILING_CLIENT_SECRET = '<GST_SECRET>';

  const server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const rail = reqUrl.searchParams.get('rail') as ExternalProviderRailKey;
    const allowed = requireExternalProviderHttpGate(res, rail, partialEnv);
    if (!allowed) {
      return;
    }
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: true }));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;

  try {
    for (const rail of EXTERNAL_PROVIDER_RAIL_KEYS) {
      const response = await fetch(`http://127.0.0.1:${port}/gate?rail=${encodeURIComponent(rail)}`);
      assert.equal(response.status, 503);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');

      const raw = await response.text();
      const body = JSON.parse(raw) as {
        ok: boolean;
        status: number;
        error: string;
        ready: boolean;
        connectivityVerified: boolean;
        readinessScope: string;
        rail: string;
      };
      assert.equal(body.ok, false);
      assert.equal(body.status, 503);
      assert.equal(body.error, 'PROVIDER_UNAVAILABLE');
      assert.equal(body.ready, false);
      assert.equal(body.connectivityVerified, false);
      assert.equal(body.readinessScope, 'FORMAT_CHECK_ONLY');
      assert.equal(body.rail, rail);

      for (const secretVal of Object.values(partialEnv)) {
        const trimmed = secretVal.trim();
        if (trimmed.length > 0) {
          assert.equal(
            raw.includes(trimmed),
            false,
            `HTTP 503 response leaked env value for ${rail}`
          );
        }
      }
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

test('[PROVIDER-GATE-04] Valid-format non-placeholder credentials pass format check only without claiming remote connectivity', () => {
  const validEnv = buildValidFormatEnv();

  for (const rail of EXTERNAL_PROVIDER_RAIL_KEYS) {
    const res = evaluateExternalProviderRail(rail, validEnv);
    assert.equal(res.ok, true);
    assert.equal(res.status, 200);
    assert.equal(res.error, null);
    assert.equal(res.ready, true);
    assert.equal(res.formatValid, true);
    assert.equal(res.connectivityVerified, false);
    assert.equal(res.readinessScope, 'FORMAT_CHECK_ONLY');

    const asserted = assertExternalProviderReady(rail, validEnv);
    assert.equal(asserted.ready, true);
    assert.equal(asserted.readinessScope, 'FORMAT_CHECK_ONLY');
    assert.equal(asserted.connectivityVerified, false);
  }

  const allReady = evaluateAllExternalProviders(validEnv);
  assert.equal(allReady.ok, true);
  assert.equal(allReady.status, 200);
  assert.equal(allReady.error, null);
  assert.equal(allReady.ready, true);
  assert.equal(allReady.formatValid, true);
  assert.equal(allReady.connectivityVerified, false);
  assert.equal(allReady.readinessScope, 'FORMAT_CHECK_ONLY');
  assert.equal(allReady.readyCount, 5);
  assert.equal(allReady.totalCount, 5);
  assert.deepEqual(allReady.blockedRails, []);

  // Removing any single credential flips aggregate gate back to fail-closed 503 without leaking remaining secrets
  for (const envVar of Object.keys(validEnv)) {
    const missingOneEnv: Record<string, string> = { ...validEnv };
    delete missingOneEnv[envVar];

    const degraded = evaluateAllExternalProviders(missingOneEnv);
    assert.equal(degraded.ok, false);
    assert.equal(degraded.status, 503);
    assert.equal(degraded.error, 'PROVIDER_UNAVAILABLE');
    assert.equal(degraded.ready, false);
    assert.equal(degraded.readyCount, 4);
    assert.equal(degraded.blockedRails.length, 1);

    const serialized = JSON.stringify(degraded);
    for (const remainingSecret of Object.values(missingOneEnv)) {
      assert.equal(serialized.includes(remainingSecret), false);
    }
  }
});

test('[PROVIDER-GATE-05] server/v4ExternalProviderGate.ts contains ZERO SYSTEM role, ZERO dark:*, and ZERO Vizag Pilot copy', () => {
  const srcPath = path.join(WORKSPACE_ROOT, 'server', 'v4ExternalProviderGate.ts');
  const src = readFileSync(srcPath, 'utf8');

  assert.equal(/\bSYSTEM\b/.test(src), false);
  assert.equal(/(?:^|[\s"'`])dark:[a-zA-Z0-9_[\]#/.-]+/.test(src), false);
  assert.equal(/vizag\s+pilot/i.test(src), false);
});
