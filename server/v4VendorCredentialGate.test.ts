import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_EXTERNAL_VENDOR_PROVIDERS,
  ExternalVendorProvider,
  auditAllVendorCredentialGates,
  buildVendorGateHttpError,
  evaluateVendorCredentialGate,
  guardSyntheticReferenceGeneration,
  isPlaceholderCredential,
  redactSensitiveGateOutput,
} from './v4VendorCredentialGate';

function makeValidProdEnv(): Record<string, string> {
  return {
    NODE_ENV: 'production',
    // RazorpayX
    RAZORPAYX_KEY_ID: ['rzp', 'live', '9876543210abcdef'].join('_'),
    RAZORPAYX_KEY_SECRET: 'rzpx_prod_secret_9876543210xy',
    RAZORPAYX_ACCOUNT_NUMBER: '2323230041928374',
    RAZORPAY_WEBHOOK_SECRET: 'whsec_prod_razorpay_987654321',
    // EPFO / ESIC
    EPFO_ESTABLISHMENT_ID: 'APVSP0012345000',
    EPFO_API_CLIENT_ID: 'epfo_live_client_vizag_01',
    EPFO_API_CLIENT_SECRET: 'epfo_prod_secret_abc123456',
    ESIC_EMPLOYER_CODE: '52000123450000999',
    EPFO_WEBHOOK_SECRET: 'epfo_whsec_prod_abc123456',
    // WhatsApp + SMS OTP
    WHATSAPP_ACCESS_TOKEN: 'EAAG_prod_whatsapp_token_99887766',
    WHATSAPP_PHONE_NUMBER_ID: '104938271654321',
    SMS_OTP_API_KEY: 'sms_live_key_998877665544',
    WHATSAPP_APP_SECRET: 'wa_app_prod_secret_99887766',
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'wa_verify_prod_token_998877',
    WHATSAPP_PRODUCTION_ENABLED: 'true',
    // eKYC
    EKYC_PROVIDER_API_KEY: 'ekyc_live_key_1122334455',
    EKYC_PROVIDER_API_SECRET: 'ekyc_prod_secret_1122334455',
    EKYC_AGENCY_CODE: 'ATITHI_KYC_VIZAG',
    EKYC_WEBHOOK_SECRET: 'ekyc_whsec_prod_1122334455',
    // GST / Tally
    GSTN_GSP_CLIENT_ID: 'gsp_live_atithi_client_01',
    GSTN_GSP_CLIENT_SECRET: 'gsp_prod_secret_4455667788',
    GSTN_TAXPAYER_GSTIN: '37AABCA1234B1Z5',
    TALLY_CONNECTOR_TOKEN: 'tally_live_connector_4455667788',
    GSTN_WEBHOOK_SECRET: 'gstn_whsec_prod_4455667788',
  };
}

test('1. Empty env fails closed with 503 PROVIDER_UNCONFIGURED across all 5 providers', () => {
  assert.deepEqual(ALL_EXTERNAL_VENDOR_PROVIDERS, [
    'RAZORPAYX_PAYOUT',
    'EPFO_ESIC_FILING',
    'WHATSAPP_SMS_OTP',
    'EKYC_VERIFICATION',
    'GST_TALLY_SYNC',
  ]);

  for (const provider of ALL_EXTERNAL_VENDOR_PROVIDERS) {
    const res = evaluateVendorCredentialGate(provider, { NODE_ENV: 'production' });
    assert.equal(res.ok, false);
    assert.equal(res.status, 503);
    assert.equal(res.code, 'PROVIDER_UNCONFIGURED');
    assert.equal(res.allowRealExecution, false);
    assert.equal(res.allowSyntheticReference, false);
    assert.ok(res.missingKeys.length >= 4);
  }
});

test('2. Placeholder and short trivial credentials fail closed as PROVIDER_UNCONFIGURED', () => {
  assert.equal(isPlaceholderCredential('changeme'), true);
  assert.equal(isPlaceholderCredential('YOUR_API_KEY_HERE'), true);
  assert.equal(isPlaceholderCredential('<replace_with_secret>'), true);
  assert.equal(isPlaceholderCredential('short', { isSecret: true }), true);

  const env = makeValidProdEnv();
  env.RAZORPAYX_KEY_SECRET = 'changeme';
  env.EKYC_PROVIDER_API_SECRET = '<your_secret>';
  env.TALLY_CONNECTOR_TOKEN = '1234';

  const rzp = evaluateVendorCredentialGate('RAZORPAYX_PAYOUT', env);
  assert.equal(rzp.ok, false);
  if (!rzp.ok) {
    assert.equal(rzp.code, 'PROVIDER_UNCONFIGURED');
    assert.deepEqual(rzp.placeholderKeys, ['RAZORPAYX_KEY_SECRET']);
  }

  const kyc = evaluateVendorCredentialGate('EKYC_VERIFICATION', env);
  assert.equal(kyc.ok, false);
  if (!kyc.ok) {
    assert.deepEqual(kyc.placeholderKeys, ['EKYC_PROVIDER_API_SECRET']);
  }

  const gst = evaluateVendorCredentialGate('GST_TALLY_SYNC', env);
  assert.equal(gst.ok, false);
  if (!gst.ok) {
    assert.deepEqual(gst.placeholderKeys, ['TALLY_CONNECTOR_TOKEN']);
  }
});

test('3. Missing webhook secret alone still blocks provider with 503 PROVIDER_UNCONFIGURED', () => {
  const env = makeValidProdEnv();
  delete env.RAZORPAY_WEBHOOK_SECRET;
  delete env.WHATSAPP_APP_SECRET;

  const rzp = evaluateVendorCredentialGate('RAZORPAYX_PAYOUT', env);
  assert.equal(rzp.ok, false);
  if (!rzp.ok) {
    assert.equal(rzp.code, 'PROVIDER_UNCONFIGURED');
    assert.deepEqual(rzp.missingKeys, ['RAZORPAY_WEBHOOK_SECRET']);
  }

  const wa = evaluateVendorCredentialGate('WHATSAPP_SMS_OTP', env);
  assert.equal(wa.ok, false);
  if (!wa.ok) {
    assert.deepEqual(wa.missingKeys, ['WHATSAPP_APP_SECRET']);
  }
});

test('4. Sandbox keys and sandbox flags are rejected in NODE_ENV=production with SANDBOX_KEY_IN_PROD', () => {
  const rzpEnv = makeValidProdEnv();
  rzpEnv.RAZORPAYX_KEY_ID = 'rzp_test_1234567890abcd';
  const rzp = evaluateVendorCredentialGate('RAZORPAYX_PAYOUT', rzpEnv);
  assert.equal(rzp.ok, false);
  if (!rzp.ok) {
    assert.equal(rzp.status, 503);
    assert.equal(rzp.code, 'SANDBOX_KEY_IN_PROD');
    assert.ok(rzp.flaggedKeys.includes('RAZORPAYX_KEY_ID'));
  }

  const epfoEnv = makeValidProdEnv();
  epfoEnv.EPFO_SANDBOX_MODE = 'true';
  const epfo = evaluateVendorCredentialGate('EPFO_ESIC_FILING', epfoEnv);
  assert.equal(epfo.ok, false);
  if (!epfo.ok) {
    assert.equal(epfo.code, 'SANDBOX_KEY_IN_PROD');
    assert.deepEqual(epfo.flaggedKeys, ['EPFO_SANDBOX_MODE']);
  }

  const waEnv = makeValidProdEnv();
  waEnv.WHATSAPP_SANDBOX_MODE = 'true';
  const wa = evaluateVendorCredentialGate('WHATSAPP_SMS_OTP', waEnv);
  assert.equal(wa.ok, false);
  if (!wa.ok) {
    assert.equal(wa.code, 'SANDBOX_KEY_IN_PROD');
  }

  const kycEnv = makeValidProdEnv();
  kycEnv.EKYC_PROVIDER_API_KEY = 'ekyc_test_key_99887766';
  const kyc = evaluateVendorCredentialGate('EKYC_VERIFICATION', kycEnv);
  assert.equal(kyc.ok, false);
  if (!kyc.ok) {
    assert.equal(kyc.code, 'SANDBOX_KEY_IN_PROD');
  }

  const gstEnv = makeValidProdEnv();
  gstEnv.GSTN_SANDBOX_MODE = '1';
  const gst = evaluateVendorCredentialGate('GST_TALLY_SYNC', gstEnv);
  assert.equal(gst.ok, false);
  if (!gst.ok) {
    assert.equal(gst.code, 'SANDBOX_KEY_IN_PROD');
  }
});

test('5. Fake UTR, TRRN, and GST_IRN generation is strictly blocked when unconfigured or synthetic', () => {
  const unconfiguredUtr = guardSyntheticReferenceGeneration({
    provider: 'RAZORPAYX_PAYOUT',
    referenceKind: 'UTR',
    env: { NODE_ENV: 'development' },
    isSyntheticFallback: true,
  });
  assert.equal(unconfiguredUtr.ok, false);
  assert.equal(unconfiguredUtr.status, 503);
  assert.equal(unconfiguredUtr.code, 'PROVIDER_UNCONFIGURED');

  const unconfiguredTrrn = guardSyntheticReferenceGeneration({
    provider: 'EPFO_ESIC_FILING',
    referenceKind: 'TRRN',
    env: { NODE_ENV: 'production' },
    isSyntheticFallback: true,
  });
  assert.equal(unconfiguredTrrn.ok, false);
  assert.equal(unconfiguredTrrn.code, 'PROVIDER_UNCONFIGURED');

  // Even when credentials ARE valid, synthetic UTR/TRRN fabrication is blocked.
  const prodEnv = makeValidProdEnv();
  const fakeUtrInProd = guardSyntheticReferenceGeneration({
    provider: 'RAZORPAYX_PAYOUT',
    referenceKind: 'UTR',
    env: prodEnv,
    isSyntheticFallback: true,
  });
  assert.equal(fakeUtrInProd.ok, false);
  assert.equal(fakeUtrInProd.code, 'FAKE_REFERENCE_BLOCKED');

  // Genuine upstream provider receipt recording is allowed when configured.
  const realUtr = guardSyntheticReferenceGeneration({
    provider: 'RAZORPAYX_PAYOUT',
    referenceKind: 'UTR',
    env: prodEnv,
    isSyntheticFallback: false,
  });
  assert.equal(realUtr.ok, true);
});

test('6. Valid production credentials verify cleanly across all 5 providers', () => {
  const prodEnv = makeValidProdEnv();
  for (const provider of ALL_EXTERNAL_VENDOR_PROVIDERS) {
    const res = evaluateVendorCredentialGate(provider, prodEnv);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.status, 200);
      assert.equal(res.code, 'PROVIDER_READY');
      assert.equal(res.environmentMode, 'PRODUCTION');
      assert.equal(res.allowRealExecution, true);
      assert.equal(res.allowSyntheticReference, false);
    }
  }
});

test('7. Non-production environment permits valid sandbox keys while still blocking placeholders', () => {
  const stagingEnv = makeValidProdEnv();
  stagingEnv.NODE_ENV = 'staging';
  stagingEnv.RAZORPAYX_KEY_ID = 'rzp_test_staging_123456';
  stagingEnv.RAZORPAYX_SANDBOX_MODE = 'true';

  const res = evaluateVendorCredentialGate('RAZORPAYX_PAYOUT', stagingEnv);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.environmentMode, 'SANDBOX');
  }

  stagingEnv.RAZORPAYX_KEY_SECRET = 'dummy_secret';
  const bad = evaluateVendorCredentialGate('RAZORPAYX_PAYOUT', stagingEnv);
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'PROVIDER_UNCONFIGURED');
});

test('8. Zero secret leakage across gate results, HTTP 503 error envelopes, and redaction helper', () => {
  const prodEnv = makeValidProdEnv();
  const secrets = [
    prodEnv.RAZORPAYX_KEY_SECRET,
    prodEnv.RAZORPAY_WEBHOOK_SECRET,
    prodEnv.EPFO_API_CLIENT_SECRET,
    prodEnv.EPFO_WEBHOOK_SECRET,
    prodEnv.WHATSAPP_ACCESS_TOKEN,
    prodEnv.SMS_OTP_API_KEY,
    prodEnv.WHATSAPP_APP_SECRET,
    prodEnv.EKYC_PROVIDER_API_SECRET,
    prodEnv.GSTN_GSP_CLIENT_SECRET,
    prodEnv.TALLY_CONNECTOR_TOKEN,
  ];

  // Audit full summary with valid creds and also with sandbox-in-prod failure
  const okAudit = JSON.stringify(auditAllVendorCredentialGates(prodEnv));
  for (const s of secrets) {
    assert.equal(okAudit.includes(s), false, `Secret leaked in ready audit output`);
  }

  const sandboxFailEnv = { ...prodEnv, RAZORPAYX_KEY_ID: 'rzp_test_123456789' };
  const failRes = evaluateVendorCredentialGate('RAZORPAYX_PAYOUT', sandboxFailEnv);
  assert.equal(failRes.ok, false);
  if (!failRes.ok) {
    const httpErr = JSON.stringify(buildVendorGateHttpError(failRes));
    for (const s of secrets) {
      assert.equal(httpErr.includes(s), false, `Secret leaked in HTTP 503 error body`);
    }
    assert.equal(httpErr.includes('rzp_test_123456789'), false);
  }

  const accidentalLog = `Upstream failed with key=${prodEnv.EKYC_PROVIDER_API_SECRET}`;
  const scrubbed = redactSensitiveGateOutput(accidentalLog, prodEnv);
  assert.equal(scrubbed.includes(prodEnv.EKYC_PROVIDER_API_SECRET), false);
  assert.ok(scrubbed.includes('[REDACTED:EKYC_PROVIDER_API_SECRET]'));
});

test('9. auditAllVendorCredentialGates computes accurate readyCount and blockedCount', () => {
  const partialEnv = makeValidProdEnv();
  delete partialEnv.EPFO_WEBHOOK_SECRET;
  delete partialEnv.GSTN_GSP_CLIENT_SECRET;

  const summary = auditAllVendorCredentialGates(partialEnv);
  assert.equal(summary.nodeEnv, 'production');
  assert.equal(summary.allReady, false);
  assert.equal(summary.readyCount, 3);
  assert.equal(summary.blockedCount, 2);
  assert.equal(summary.providers.EPFO_ESIC_FILING.ok, false);
  assert.equal(summary.providers.GST_TALLY_SYNC.ok, false);
  assert.equal(summary.providers.RAZORPAYX_PAYOUT.ok, true);
});

test('10. Unknown provider throws fail-closed RangeError', () => {
  assert.throws(
    () => evaluateVendorCredentialGate('UNKNOWN_VENDOR' as ExternalVendorProvider, {}),
    RangeError
  );
});
