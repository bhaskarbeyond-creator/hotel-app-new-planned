import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ciPath = path.join(process.cwd(), '.github', 'workflows', 'ci.yml');

test('[CI-HARDEN-01] root permissions, job timeouts, pinned postgres:16.16 image, v3Primitives run, silent-skip teeth, and zero passwords in steps', () => {
  const ciSrc = fs.readFileSync(ciPath, 'utf8');

  // 1. Root permissions: { contents: read } before jobs:
  const jobsIdx = ciSrc.indexOf('\njobs:\n');
  assert.ok(jobsIdx > 0, 'ci.yml must declare jobs:');
  const rootSection = ciSrc.slice(0, jobsIdx);
  assert.match(rootSection, /^permissions:\s*\n\s+contents:\s*read\b/m);

  // 2. Job slices & timeout-minutes (20 verify / 30 postgres16 / 20 e2e)
  const verifyIdx = ciSrc.indexOf('\n  verify:\n');
  const pgIdx = ciSrc.indexOf('\n  postgres16:\n');
  const e2eIdx = ciSrc.indexOf('\n  e2e:\n');
  assert.ok(verifyIdx > jobsIdx && pgIdx > verifyIdx && e2eIdx > pgIdx);

  const verifyBlock = ciSrc.slice(verifyIdx, pgIdx);
  const pgBlock = ciSrc.slice(pgIdx, e2eIdx);
  const e2eBlock = ciSrc.slice(e2eIdx);

  assert.match(verifyBlock, /^\s+timeout-minutes:\s*20$/m);
  assert.match(pgBlock, /^\s+timeout-minutes:\s*30$/m);
  assert.match(e2eBlock, /^\s+timeout-minutes:\s*20$/m);

  // 3. Pinned postgres:16.16 image tag (never floating postgres:16)
  assert.match(pgBlock, /^\s+image:\s*postgres:16\.16$/m);
  assert.equal(/image:\s*postgres:16\s*$/m.test(pgBlock), false);

  // 4. Explicit src/ui/v3Primitives.test.ts execution + silent-skip grep check in verify & postgres16
  assert.match(verifyBlock, /npx tsx --test src\/ui\/v3Primitives\.test\.ts/);
  assert.match(verifyBlock, /\^# \(skipped\|todo\) \[1-9\]/);
  assert.match(pgBlock, /\^# \(skipped\|todo\) \[1-9\]/);

  // 5. Zero hardcoded DB passwords inside postgres16 steps: (only inside env: blocks)
  const pgStepsIdx = pgBlock.indexOf('\n    steps:\n');
  assert.ok(pgStepsIdx > 0);
  const pgStepsSection = pgBlock.slice(pgStepsIdx);
  assert.equal(pgStepsSection.includes('ci_runtime_password'), false, 'ci_runtime_password must live in job env:, never steps:');
  assert.equal(pgStepsSection.includes('ci_test_password'), false, 'ci_test_password must never appear in steps:');
  assert.equal(/PASSWORD\s+'[^']+'/i.test(pgStepsSection), false, 'CREATE ROLE must read password via psql variable from env:');
  assert.match(pgStepsSection, /-v runtime_pw="\$\{PG_RUNTIME_PASSWORD\}"/);
  assert.match(pgBlock.slice(0, pgStepsIdx), /PG_RUNTIME_PASSWORD:\s*ci_runtime_password/);
  assert.match(pgBlock.slice(0, pgStepsIdx), /DATABASE_URL:\s*postgresql:\/\/app_runtime:/);
});
