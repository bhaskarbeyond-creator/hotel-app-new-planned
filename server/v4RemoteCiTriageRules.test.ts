import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { classifyRemoteCiFailure } from './v4RemoteCiTriageRules';

const MODULE_PATH = path.resolve(import.meta.dirname, 'v4RemoteCiTriageRules.ts');

test('[V4-CIT-01] Enforces zero key-in-obj usage and classifies TSC_ERROR and OPENAPI_DRIFT cleanly', () => {
  const src = fs.readFileSync(MODULE_PATH, 'utf8');
  const codeLines = src
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join('\n')
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""');
  assert.equal(/\bin\s+[A-Za-z_$]/.test(codeLines), false);

  const report = classifyRemoteCiFailure({
    jobName: 'verify',
    rawLog: [
      'Running npx tsc --noEmit',
      "server/routes.ts(42,10): error TS2345: Argument of type 'string' is not assignable.",
      'OPENAPI_DRIFT detected on /api/v1/public/catalog',
    ].join('\n'),
  });

  assert.equal(report.status, 'FAILED');
  assert.equal(report.overallSeverity, 'P1');
  const codes = report.findings.map((f) => f.code);
  assert.deepEqual(codes, ['OPENAPI_DRIFT', 'TSC_ERROR']);
  assert.equal(report.findings[1].reproCommand, 'npx tsc --noEmit');
});

test('[V4-CIT-02] Classifies PostgreSQL 16 migration order and RLS policy errors as P0', () => {
  const report = classifyRemoteCiFailure({
    jobName: 'postgres16',
    rawLog: [
      'psql: error: relation "audit_events_y2027m01" does not exist',
      'ERROR: new row violates row-level security policy for table "staff_rosters"',
    ].join('\n'),
  });

  assert.equal(report.status, 'FAILED');
  assert.equal(report.overallSeverity, 'P0');
  assert.deepEqual(
    report.findings.map((f) => f.code),
    ['PG16_MIGRATION_ORDER', 'PG16_RLS_POLICY']
  );
  assert.ok(report.findings.every((f) => f.severity === 'P0'));
});

test('[V4-CIT-03] Classifies Playwright timeout, a11y violations, and Windows ESM path errors', () => {
  const e2eReport = classifyRemoteCiFailure({
    jobName: 'e2e',
    rawLog: [
      "Error [ERR_UNSUPPORTED_ESM_URL_SCHEME]: Only URLs with a scheme in: file, data, and node are supported by the default ESM loader. Received protocol 'c:'",
      'Error: locator.click: Timeout 30000ms exceeded waiting for locator("[data-testid=submit]")',
      'FAIL: axe-core violation found (2 WCAG 2.1 AA violation(s))',
    ].join('\n'),
  });

  assert.equal(e2eReport.status, 'FAILED');
  assert.deepEqual(
    e2eReport.findings.map((f) => f.code),
    ['PLAYWRIGHT_A11Y_VIOLATION', 'PLAYWRIGHT_TIMEOUT', 'WINDOWS_ESM_PATH']
  );
});

test('[V4-CIT-04] Classifies SECRET_SCAN_HIT, ENV_MISSING_KEY, and NODE_HEAP_OOM as P0', () => {
  const report = classifyRemoteCiFailure({
    jobName: 'verify',
    rawLog: [
      'SECRETS & SINKS GATE: FAIL (1 finding)',
      'Missing required env DATABASE_URL during boot verification',
      'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory',
    ].join('\n'),
  });

  assert.equal(report.overallSeverity, 'P0');
  assert.deepEqual(
    report.findings.map((f) => f.code),
    ['ENV_MISSING_KEY', 'NODE_HEAP_OOM', 'SECRET_SCAN_HIT']
  );
});

test('[V4-CIT-05] Redacts Bearer tokens, passwords, and PostgreSQL DSNs inside matched log excerpts', () => {
  const runtimePass = crypto.randomBytes(10).toString('hex');
  const runtimeBearer = crypto.randomBytes(16).toString('hex');
  const runtimeKey = ['sk', 'live', crypto.randomBytes(12).toString('hex')].join('_');

  const report = classifyRemoteCiFailure({
    jobName: 'postgres16',
    rawLog: `ERROR: Missing required env for postgres://atithi:${runtimePass}@db.internal:5432/v4 authorization=Bearer_${runtimeBearer} Bearer ${runtimeBearer} api_key=${runtimeKey}`,
  });

  assert.equal(report.findings.length, 1);
  const excerpt = report.findings[0].excerptRedacted;
  assert.equal(excerpt.includes(runtimePass), false);
  assert.equal(excerpt.includes(runtimeBearer), false);
  assert.equal(excerpt.includes(runtimeKey), false);
  assert.match(excerpt, /\[REDACTED/);
});

test('[V4-CIT-06] Ranks P0 failures strictly ahead of P1 regardless of log line appearance order', () => {
  const report = classifyRemoteCiFailure({
    jobName: 'verify',
    rawLog: [
      'server/a.ts(1,1): error TS1005: ";" expected.',
      'OPENAPI_DRIFT detected',
      'SECRETS & SINKS GATE: FAIL',
      'Missing required env SESSION_SALT',
    ].join('\n'),
  });

  assert.deepEqual(
    report.findings.map((f) => `${f.severity}:${f.code}`),
    ['P0:ENV_MISSING_KEY', 'P0:SECRET_SCAN_HIT', 'P1:OPENAPI_DRIFT', 'P1:TSC_ERROR']
  );
});

test('[V4-CIT-07] Passes clean logs cleanly with status CLEAN and zero findings', () => {
  const report = classifyRemoteCiFailure({
    jobName: 'e2e',
    rawLog: [
      'Running 24 Playwright tests using 2 workers',
      '  24 passed (18.4s)',
      'SILENT-SKIP GUARD PASS: skipped=0',
    ].join('\n'),
  });

  assert.equal(report.status, 'CLEAN');
  assert.equal(report.overallSeverity, 'NONE');
  assert.equal(report.findings.length, 0);
  assert.equal(report.truncated, false);
});

test('[V4-CIT-08] Bounds oversized logs cleanly with truncation flag while preserving tail failure detection', () => {
  const filler = `${'info compiling workspace chunk\n'.repeat(250)}`;
  const oversizedLog = `${filler}error TS2307: Cannot find module './missing'\n`;

  const report = classifyRemoteCiFailure({
    jobName: 'verify',
    rawLog: oversizedLog,
    maxLogChars: 1024,
  });

  assert.equal(report.truncated, true);
  assert.ok(report.scannedChars <= 1050);
  assert.equal(report.findings.some((f) => f.code === 'TSC_ERROR'), true);
});

test('[V4-CIT-09] Protects jobName lookup against Object.prototype keys via Object.hasOwn', () => {
  for (const protoJob of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    const report = classifyRemoteCiFailure({
      jobName: protoJob,
      rawLog: 'error TS2345: should not match invalid job',
    });
    assert.equal(report.validJob, false);
    assert.equal(report.status, 'INVALID_JOB');
    assert.equal(report.overallSeverity, 'P0');
    assert.equal(report.findings.length, 0);
  }
});

test('[V4-CIT-10] Falls back fail-closed to UNKNOWN on unrecognized failure and emits deterministic SHA-256 digest', () => {
  const unknownFail = classifyRemoteCiFailure({
    jobName: 'postgres16',
    rawLog: 'AssertionError: unexpected custom check exited\nProcess completed with exit code 1.',
  });
  assert.equal(unknownFail.status, 'FAILED');
  assert.equal(unknownFail.findings.length, 1);
  assert.equal(unknownFail.findings[0].code, 'UNKNOWN');

  const repeat = classifyRemoteCiFailure({
    jobName: 'postgres16',
    rawLog: 'AssertionError: unexpected custom check exited\nProcess completed with exit code 1.',
  });
  assert.match(unknownFail.triageDigestSha256, /^[0-9a-f]{64}$/);
  assert.equal(unknownFail.triageDigestSha256, repeat.triageDigestSha256);

  const different = classifyRemoteCiFailure({
    jobName: 'verify',
    rawLog: 'AssertionError: unexpected custom check exited\nProcess completed with exit code 1.',
  });
  assert.notEqual(unknownFail.triageDigestSha256, different.triageDigestSha256);
});

// ── R-tests: AI Studio audit (dd17e4a) ──
import { redactCiLogSecrets } from './v4RemoteCiTriageRules';

test('R1 Slack bot tokens are redacted from logs and excerpts (P1 secret leak)', () => {
  const out = redactCiLogSecrets('token xoxb-1234567890-abcdefghijkl end');
  assert.ok(!out.includes('xoxb-1234567890'), out);
  const rep = classifyRemoteCiFailure({
    jobName: 'verify',
    rawLog: 'npm ERR! code E401 Unauthorized xoxb-1234567890-abcdefghijkl',
  });
  assert.ok(!JSON.stringify(rep).includes('xoxb-1234567890'));
});

test('R2 JWTs are redacted from logs and excerpts (P1 secret leak)', () => {
  const synthJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxIn0', 'sigsigsig'].join('.');
  const out = redactCiLogSecrets(`jwt ${synthJwt} end`);
  assert.ok(!out.includes('eyJhbGciOiJIUzI1NiJ9'), out);
});
