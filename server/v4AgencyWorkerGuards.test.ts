/**
 * AtithiOps V4 — PACK-W65 Adversarial Guard & UI Hardening Verification Tests
 *
 * Verifies fixes for PACK-W63 Top Risks across:
 *   - src/domain/v4AgencyWorkerGuards.ts
 *   - src/components/V4AgencyReportsPanel.tsx
 *   - src/components/V4WorkerAccountOpsPanel.tsx
 *   - src/components/V4WorkerTrustOpsPanel.tsx
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ALLOWED_FOUR_ROLES,
  PAN_INDIA_CITY_CODES,
  WORKER_FEE_PAISE,
  WORKER_SETTLEMENT_RAIL,
  WORKER_WALLET_MODEL,
  assertZeroWorkerFeePayload,
  buildSafeAuthHeaders,
  classifyAgencyWorkerApiFailure,
  deriveDeterministicTicketRef,
  deriveStableMutationKey,
  downloadAuthorizedCsvReport,
  normalizePanIndiaCityCode,
  validateSafeWorkerFreeText,
} from '../src/domain/v4AgencyWorkerGuards';

const ROOT = process.cwd();

test('[W65-GUARD-01] downloadAuthorizedCsvReport replaces unauthenticated <a href> download: sends Bearer auth, rejects 401/403/409/503/JSON/network drop cleanly, and revokes Blob URLs', async () => {
  const revoked: string[] = [];
  const triggered: Array<{ url: string; fileName: string }> = [];

  // 1. Failing path: 409 DIGEST_MISMATCH never triggers browser navigation/download
  const res409 = await downloadAuthorizedCsvReport({
    url: '/api/v1/reports-exports/download?jobId=abc',
    headers: { Authorization: 'Bearer tok-w65' },
    fallbackFileName: 'agency.csv',
    fetchFn: async () =>
      new Response(JSON.stringify({ code: 'DIGEST_MISMATCH', error: 'Tampered digest' }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      }),
    createObjectUrlFn: () => 'blob:should-not-create',
    revokeObjectUrlFn: (u) => revoked.push(u),
    triggerDownloadFn: (url, fileName) => triggered.push({ url, fileName }),
  });
  assert.equal(res409.ok, false);
  if (!res409.ok) {
    assert.equal(res409.status, 409);
    assert.equal(res409.code, 'DIGEST_MISMATCH');
    assert.match(res409.error, /integrity verification failed/i);
  }
  assert.equal(triggered.length, 0);

  // 2. Failing path: network drop never rejects unhandled
  const resNet = await downloadAuthorizedCsvReport({
    url: '/api/v1/reports-exports/download?jobId=abc',
    headers: { Authorization: 'Bearer tok-w65' },
    fallbackFileName: 'agency.csv',
    fetchFn: async () => {
      throw new Error('ECONNRESET');
    },
    createObjectUrlFn: () => 'blob:should-not-create',
    revokeObjectUrlFn: (u) => revoked.push(u),
    triggerDownloadFn: (url, fileName) => triggered.push({ url, fileName }),
  });
  assert.equal(resNet.ok, false);
  if (!resNet.ok) {
    assert.equal(resNet.code, 'NETWORK_ERROR');
  }

  // 3. Failing path: 200 OK with application/json is rejected (prevents saving error JSON as CSV)
  const resJson200 = await downloadAuthorizedCsvReport({
    url: '/api/v1/reports-exports/download?jobId=abc',
    headers: { Authorization: 'Bearer tok-w65' },
    fallbackFileName: 'agency.csv',
    fetchFn: async () =>
      new Response(JSON.stringify({ ok: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      }),
    createObjectUrlFn: () => 'blob:should-not-create',
    revokeObjectUrlFn: (u) => revoked.push(u),
    triggerDownloadFn: (url, fileName) => triggered.push({ url, fileName }),
  });
  assert.equal(resJson200.ok, false);
  if (!resJson200.ok) {
    assert.equal(resJson200.code, 'INVALID_CONTENT_TYPE');
  }

  // 4. Passing path: 200 text/csv forwards Authorization header, sanitizes filename, triggers & revokes Blob
  let seenAuthHeader: string | null = null;
  let seenCredentials: RequestCredentials | undefined;
  const resOk = await downloadAuthorizedCsvReport({
    url: '/api/v1/reports-exports/download?jobId=abc',
    headers: { Authorization: 'Bearer tok-w65' },
    fallbackFileName: 'fallback.csv',
    fetchFn: async (_input, init) => {
      const hdrs = new Headers(init?.headers);
      seenAuthHeader = hdrs.get('Authorization');
      seenCredentials = init?.credentials;
      return new Response('reportKey,surface\r\nagency.reliability.metrics,AGENCY\r\n', {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="../RPT-EXP-01.csv"',
        },
      });
    },
    createObjectUrlFn: () => 'blob:mock-1',
    revokeObjectUrlFn: (u) => revoked.push(u),
    triggerDownloadFn: (url, fileName) => triggered.push({ url, fileName }),
  });
  assert.equal(resOk.ok, true);
  assert.equal(seenAuthHeader, 'Bearer tok-w65');
  assert.equal(seenCredentials, 'include');
  assert.equal(triggered.length, 1);
  assert.equal(triggered[0].fileName, '.._RPT-EXP-01.csv');
  assert.deepEqual(revoked, ['blob:mock-1']);
});

test('[W65-GUARD-02] Deterministic retry-safe idempotency keys & ticket references remain stable across retries and change when payload or attemptSequence changes', () => {
  const retryA = deriveStableMutationKey('agency-exp', ['agency.reliability.metrics', 30], 1);
  const retryB = deriveStableMutationKey('agency-exp', ['agency.reliability.metrics', 30], 1);
  assert.equal(retryA, retryB);
  assert.match(retryA, /^[A-Za-z0-9._:-]{1,128}$/);

  const changedWindow = deriveStableMutationKey('agency-exp', ['agency.reliability.metrics', 90], 1);
  const nextAttempt = deriveStableMutationKey('agency-exp', ['agency.reliability.metrics', 30], 2);
  assert.notEqual(retryA, changedWindow);
  assert.notEqual(retryA, nextAttempt);

  const ref1 = deriveDeterministicTicketRef('TRUST_ESCALATION', 'Gate verification check', 1);
  const ref2 = deriveDeterministicTicketRef('TRUST_ESCALATION', 'Gate verification check', 1);
  const ref3 = deriveDeterministicTicketRef('TRUST_ESCALATION', 'Gate verification check', 2);
  assert.equal(ref1, ref2);
  assert.notEqual(ref1, ref3);
  assert.match(ref1, /^WKSUP-[A-Z0-9-]{4,32}$/);
});

test('[W65-GUARD-03] Pre-submit free-text guard blocks raw phones (ASCII/Hindi/Telugu), Aadhaar (spaced/zero-width), PAN, emails, exact GPS, and live tokens before POST', () => {
  const syntheticLivePrefix = `${'sk_'}${'live_'}SecretToken1234`;
  const blockedInputs = [
    'Call +91 98765 43210 after shift',
    'Phone ०९८७६५४३२१० for payout',
    'Mobile ౯౮౭౬౫౪౩౨౧౦',
    'Aadhaar 2345 6789 0123 attached',
    'Zero width 2345\u200B6789\u200B0123 card',
    'PAN ABCDE1234F verification',
    'Reach me at worker.name@example.com',
    'Venue coordinates 17.385044, 78.486671 gate 2',
    `Token ${syntheticLivePrefix}`,
    'Too',
    'Line\u0007bell control char',
  ];

  for (const sample of blockedInputs) {
    const res = validateSafeWorkerFreeText(sample, { minLen: 5, maxLen: 280 });
    assert.equal(res.ok, false, `Expected guard to block: ${JSON.stringify(sample)}`);
  }

  const validSamples = [
    'Need shift reporting gate clarification for Banquet Hall B.',
    'బ్యాంక్వెట్ హాల్ గేట్ వద్ద రిపోర్టింగ్ సమయం స్పష్టత కావాలి.',
    'बैंक्वेट हॉल गेट पर रिपोर्टिंग समय की पुष्टि चाहिए।',
  ];
  for (const sample of validSamples) {
    const res = validateSafeWorkerFreeText(sample, { minLen: 3, maxLen: 280 });
    assert.equal(res.ok, true, `Expected guard to accept clean pan-India text: ${sample}`);
  }
});

test('[W65-GUARD-04] Zero worker fee, zero wallet, strict 4-role, safe auth headers, pan-India city validation, and SQL/HTML error scrubbing', () => {
  assert.equal(WORKER_FEE_PAISE, 0);
  assert.equal(WORKER_WALLET_MODEL, 'NO_WORKER_WALLET');
  assert.equal(WORKER_SETTLEMENT_RAIL, 'DIRECT_BANK_DBT');
  assert.deepEqual([...ALLOWED_FOUR_ROLES], ['ADMIN', 'BUYER', 'AGENCY', 'WORKER']);

  assert.doesNotThrow(() => assertZeroWorkerFeePayload({ feePaise: 0, safeSummary: 'ok' }, 'WORKER'));
  assert.throws(() => assertZeroWorkerFeePayload({ feePaise: 100 }, 'WORKER'), /WORKER_FEE_VIOLATION/);
  assert.throws(() => assertZeroWorkerFeePayload({ walletBalancePaise: 500 }, 'WORKER'), /FORBIDDEN_WORKER_WALLET/);
  assert.throws(() => assertZeroWorkerFeePayload({ feePaise: 0 }, 'SYSTEM'), /FORBIDDEN_ROLE/);

  // Auth header builder never leaks sentinel 'cookie-session' as Bearer token
  const captureBuilder = (opts: { method: 'GET' | 'POST'; hasJsonBody: boolean; extraHeaders?: Record<string, string> }) =>
    opts.extraHeaders ?? {};
  assert.deepEqual(buildSafeAuthHeaders('GET', 'cookie-session', captureBuilder), {});
  assert.deepEqual(buildSafeAuthHeaders('POST', 'real-jwt-abc', captureBuilder), {
    Authorization: 'Bearer real-jwt-abc',
  });

  // Pan-India cities accepted, malformed city rejected
  assert.ok(PAN_INDIA_CITY_CODES.length >= 15);
  const blr = normalizePanIndiaCityCode('blr', 'HYD');
  assert.equal(blr.ok, true);
  if (blr.ok) {
    assert.equal(blr.cityCode, 'BLR');
    assert.equal(blr.knownHub, true);
  }
  const badCity = normalizePanIndiaCityCode('HYD;DROP', 'HYD');
  assert.equal(badCity.ok, false);

  // SQL/HTML leakage never reaches UI
  const scrubbedSql = classifyAgencyWorkerApiFailure(
    500,
    { error: 'SELECT * FROM atithi_product_v1.users WHERE pg_roles failed' },
    'DB offline',
    'Load failed'
  );
  assert.equal(scrubbedSql, 'Load failed (500)');
});

test('[W65-GUARD-05] Hardened UI panels remove raw CSV <a href> bypass, Date.now() idempotency keys, missing catch blocks, dark:, Vizag Pilot, and SYSTEM role', () => {
  const hardenedPanels = [
    'src/components/V4AgencyReportsPanel.tsx',
    'src/components/V4WorkerAccountOpsPanel.tsx',
    'src/components/V4WorkerTrustOpsPanel.tsx',
  ] as const;

  for (const relPath of hardenedPanels) {
    const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8');

    // Light Mode + Pan-India + 4 Roles + Zero catch swallows + Zero dead onClick
    assert.equal(/(^|[\s"'`])dark:[a-z0-9_-]+/i.test(src), false, `dark: class in ${relPath}`);
    assert.equal(/vizag\s+pilot/i.test(src), false, `Vizag Pilot string in ${relPath}`);
    assert.equal(/['"]SYSTEM['"]/.test(src), false, `SYSTEM role literal in ${relPath}`);
    assert.equal(/\.catch\(\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)/.test(src), false, `silent .catch(() => {}) in ${relPath}`);
    assert.equal(/onClick=\{\s*\(\s*\)\s*=>\s*\{\s*\}\s*\}/.test(src), false, `dead onClick in ${relPath}`);

    // Fixed W63 defects MUST NOT regress:
    assert.equal(/idempotencyKey\s*:\s*[^,\n]*Date\.now\(\)/.test(src), false, `Date.now() idempotencyKey regression in ${relPath}`);
    assert.equal(/<a\s+[^>]*href=[^>]*\/api\/v1\/reports-exports\/download/.test(src), false, `unauthenticated CSV <a href> regression in ${relPath}`);
    assert.equal(/\}\s*finally\s*\{/.test(src) && !/\}\s*catch\b/.test(src), false, `try/finally missing catch block in ${relPath}`);
    assert.match(src, /v4AgencyWorkerGuards/, `Expected v4AgencyWorkerGuards wiring in ${relPath}`);
  }
});
