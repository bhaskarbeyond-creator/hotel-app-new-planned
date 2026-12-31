import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { isPassingVerificationEvidence, NAVIGATION_MANIFEST } from '../src/navigation/manifest';

const root = fileURLToPath(new URL('../', import.meta.url));
test('CLI validates actual manifest; no false VERIFIED claims', () => {
  const result = execFileSync(process.execPath, ['scripts/check-verification-evidence.mjs'], { cwd: root, encoding: 'utf8' });
  const destinations = NAVIGATION_MANIFEST.flatMap(m => [...m.destinations]);
  assert.match(result, new RegExp(`${destinations.length} destinations checked, ${destinations.filter(d => d.verificationStatus === 'VERIFIED').length} VERIFIED`));
});

test('strict CI receipt is destination and SHA bound; reject impossible date, zero run and weak aliases', () => {
  const id = 'buyer.test.receipt';
  const sha = 'a'.repeat(40);
  const good = { status: 'PASS', ref: `ci:1:2:${sha}:${'b'.repeat(64)}:${id}`, commitSha: sha, verifiedAt: '2026-12-31T00:00:00Z' };
  assert.equal(isPassingVerificationEvidence(good, id), true);
  assert.equal(isPassingVerificationEvidence(good, 'buyer.test.other'), false);
  for (const altered of [
    { ...good, commitSha: 'c'.repeat(40) },
    { ...good, verifiedAt: '2026-02-30T00:00:00Z' },
    { ...good, ref: ' ' + good.ref },
    { ...good, verifiedAt: good.verifiedAt + ' ' },
    { ...good, ref: good.ref.replace('ci:1:', 'ci:0:') },
    { status: 'PASS', testRef: 'self-asserted' },
  ]) assert.equal(isPassingVerificationEvidence(altered, id), false);
});
