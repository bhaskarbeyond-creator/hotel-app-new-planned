/**
 * AtithiOps V4 — VERIFIED destination coverage audit (fixtures + live manifest).
 *
 * Fail-before / pass-after: every mutation fixture below is rejected by `auditVerifiedCoverage`, and the
 * matching clean fixture passes. The live-manifest test asserts that the audit agrees with the real
 * `NAVIGATION_MANIFEST` (currently 0 VERIFIED, so zero findings and zero checks).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { NAVIGATION_MANIFEST } from './manifest';
import { auditVerifiedCoverage, type VerifiedCoverageIo } from './v4VerificationCoverageAudit';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const GOOD_TEST = 'src/navigation/fixtures/verified-ok.test.ts';
const GOOD_ID = 'admin.command.overview';

function io(files: Record<string, string>): VerifiedCoverageIo {
  return {
    fileExists: (p) => Object.prototype.hasOwnProperty.call(files, p),
    readText: (p) => files[p] ?? '',
  };
}

const goodFiles = {
  [GOOD_TEST]: `import assert from 'node:assert/strict';\n// covers admin.command.overview\nassert.equal(1, 1);\n`,
};

const verified = (testFile: unknown, id = GOOD_ID) => ({
  id,
  verificationStatus: 'VERIFIED',
  evidence: { testFile },
});

test('clean VERIFIED destination with an on-disk test that names it and asserts passes', () => {
  const r = auditVerifiedCoverage([verified(GOOD_TEST)], io(goodFiles));
  assert.equal(r.verifiedCount, 1);
  assert.deepEqual(r.findings, []);
});

test('mutation: VERIFIED without evidence.testFile is rejected (MISSING_TEST_FILE)', () => {
  const r = auditVerifiedCoverage([{ id: GOOD_ID, verificationStatus: 'VERIFIED', evidence: {} }], io(goodFiles));
  assert.deepEqual(r.findings.map((f) => f.code), ['MISSING_TEST_FILE']);
});

test('mutation: testFile that does not exist on disk is rejected (TEST_FILE_NOT_ON_DISK)', () => {
  const r = auditVerifiedCoverage([verified('src/navigation/ghost.test.ts')], io(goodFiles));
  assert.deepEqual(r.findings.map((f) => f.code), ['TEST_FILE_NOT_ON_DISK']);
});

test('mutation: path traversal / absolute / backslash testFile is rejected before any read (UNSAFE_TEST_PATH)', () => {
  for (const bad of ['../etc/passwd', '/etc/passwd', 'src\\x.test.ts', 'src//x.test.ts', 'C:/x.ts']) {
    const r = auditVerifiedCoverage([verified(bad)], io({ [bad]: `assert(${GOOD_ID})` }));
    assert.deepEqual(r.findings.map((f) => f.code), ['UNSAFE_TEST_PATH'], bad);
  }
});

test('mutation: a real test file that never names the destination is rejected (TEST_FILE_DOES_NOT_NAME_DESTINATION)', () => {
  const r = auditVerifiedCoverage([verified(GOOD_TEST, 'buyer.bookings.list')], io(goodFiles));
  assert.deepEqual(r.findings.map((f) => f.code), ['TEST_FILE_DOES_NOT_NAME_DESTINATION']);
});

test('mutation: an empty / assertion-free file that names the destination is rejected (TEST_FILE_HAS_NO_ASSERTIONS)', () => {
  const files = { [GOOD_TEST]: `// ${GOOD_ID} placeholder, no checks\n` };
  const r = auditVerifiedCoverage([verified(GOOD_TEST)], io(files));
  assert.deepEqual(r.findings.map((f) => f.code), ['TEST_FILE_HAS_NO_ASSERTIONS']);
});

test('non-VERIFIED destinations are ignored entirely (no claim, no obligation)', () => {
  const r = auditVerifiedCoverage(
    [{ id: 'x.y.z', verificationStatus: 'UNVERIFIED', evidence: undefined }],
    io({})
  );
  assert.equal(r.verifiedCount, 0);
  assert.deepEqual(r.findings, []);
});

test('live manifest: every VERIFIED destination has an on-disk test that names it and asserts', () => {
  const dests = NAVIGATION_MANIFEST.flatMap((mod) => mod.destinations);
  const realIo: VerifiedCoverageIo = {
    fileExists: (p) => {
      try {
        return fs.statSync(path.join(ROOT, p)).isFile();
      } catch {
        return false;
      }
    },
    readText: (p) => fs.readFileSync(path.join(ROOT, p), 'utf8'),
  };
  const r = auditVerifiedCoverage(dests, realIo);
  assert.deepEqual(r.findings, [], JSON.stringify(r.findings));
  assert.equal(r.verifiedCount, dests.filter((d) => d.verificationStatus === 'VERIFIED').length);
});
