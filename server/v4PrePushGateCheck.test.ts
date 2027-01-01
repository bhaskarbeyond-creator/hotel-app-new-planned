import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  PROTECTED_FILES,
  runPrePushGateCheck,
  sha256FileHex,
  SYSTEM_ROLE_DENIAL_SITES,
} from './v4PrePushGateCheck';

function createTempRepo(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'atithi-prepush-test-'));
}

function writeRel(root: string, relPath: string, content: string): string {
  const full = path.join(root, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return full;
}

function seedCleanWorkspace(root: string): Record<string, string> {
  const lockPath = writeRel(root, 'package-lock.json', '{"name":"atithiops","lockfileVersion":3}\n');
  const lockSha = sha256FileHex(lockPath);
  const baselinePath = writeRel(
    root,
    'scripts/ui-rollout-baseline.json',
    JSON.stringify(
      {
        wave: 'V4-08F.1',
        lockfileSha256: lockSha,
        legacyTailwind: { bgWhite: 0, textSlate: 0, textGray: 0, total: 0 },
        touchTargetViolations: 0,
        bundle: { entryJsGzBytes: 28016 },
      },
      null,
      2,
    ),
  );
  const waveCPath = writeRel(root, 'src/domain/waveCClient.ts', 'export const WAVE_C_OK = true;\n');
  const tokensPath = writeRel(root, 'ui-kit/tokens/web.css', ':root { --ao-canvas: #F7F5F0; }\n');

  writeRel(
    root,
    'src/App.tsx',
    '// Light-mode only comment mentioning dark: safely\nexport const App = () => "<main className=\\"bg-[var(--ao-canvas)]\\">Ok</main>";\n',
  );
  writeRel(
    root,
    'server/api.ts',
    'export type ProductRole = "BUYER" | "AGENCY" | "WORKER" | "ADMIN";\nexport function boot(port: number) { console.log(`Listening on ${port}`); }\n',
  );

  return {
    'src/domain/waveCClient.ts': sha256FileHex(waveCPath),
    'package-lock.json': lockSha,
    'ui-kit/tokens/web.css': sha256FileHex(tokensPath),
    'scripts/ui-rollout-baseline.json': sha256FileHex(baselinePath),
  };
}

test('1. Passes cleanly on a valid Light-Mode workspace with intact protected-file hashes', (t) => {
  const tmp = createTempRepo();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const hashes = seedCleanWorkspace(tmp);

  const report = runPrePushGateCheck(tmp, { expectedSha256ByPath: hashes });
  assert.equal(report.ok, true, JSON.stringify(report.violations));
  assert.equal(report.protectedFiles.length, PROTECTED_FILES.length);
  assert.ok(report.protectedFiles.every((f) => f.exists && f.matchedExpected));
  assert.deepEqual(report.findingsCount, {
    darkModeClasses: 0,
    systemRoleLiterals: 0,
    systemRoleDenialSites: 0,
    consoleSecretLeaks: 0,
  });
});

test('2. Fails closed when any protected file is missing or tampered with', (t) => {
  const tmp = createTempRepo();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const hashes = seedCleanWorkspace(tmp);

  // Tamper ui-kit/tokens/web.css
  writeRel(tmp, 'ui-kit/tokens/web.css', ':root { --ao-canvas: #000000; }\n');
  const mismatch = runPrePushGateCheck(tmp, { expectedSha256ByPath: hashes });
  assert.equal(mismatch.ok, false);
  assert.ok(
    mismatch.violations.some(
      (v) => v.code === 'PROTECTED_FILE_HASH_MISMATCH' && v.file === 'ui-kit/tokens/web.css',
    ),
  );

  // Delete package-lock.json without opt-out
  fs.rmSync(path.join(tmp, 'package-lock.json'));
  const missingLock = runPrePushGateCheck(tmp, { expectedSha256ByPath: hashes });
  assert.equal(missingLock.ok, false);
  assert.ok(
    missingLock.violations.some(
      (v) => v.code === 'PROTECTED_FILE_MISSING' && v.file === 'package-lock.json',
    ),
  );
});

test('3. Rejects Tailwind dark: utility classes in src/ runtime code while ignoring JSDoc comments', (t) => {
  const tmp = createTempRepo();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const hashes = seedCleanWorkspace(tmp);

  writeRel(
    tmp,
    'src/BadCard.tsx',
    'export function BadCard() { return `<div class="bg-[var(--ao-surface)] dark:bg-slate-900">x</div>`; }\n',
  );

  const report = runPrePushGateCheck(tmp, { expectedSha256ByPath: hashes });
  assert.equal(report.ok, false);
  assert.equal(report.findingsCount.darkModeClasses, 1);
  assert.ok(
    report.violations.some(
      (v) => v.code === 'DARK_MODE_CLASS_FORBIDDEN' && v.file === 'src/BadCard.tsx',
    ),
  );
});

test('4. Rejects SYSTEM role literals in server/ and src/ production files while skipping test files', (t) => {
  const tmp = createTempRepo();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const hashes = seedCleanWorkspace(tmp);

  writeRel(tmp, 'server/badAuth.ts', "export const EXTRA_ROLES = ['ADMIN', 'SYSTEM'];\n");
  writeRel(tmp, 'src/badUiRole.ts', 'export const FALLBACK = "SYSTEM";\n');
  // Test files must not trigger prod false positives
  writeRel(tmp, 'server/badAuth.test.ts', "export const TEST_ONLY = 'SYSTEM';\n");

  const report = runPrePushGateCheck(tmp, { expectedSha256ByPath: hashes });
  assert.equal(report.ok, false);
  assert.equal(report.findingsCount.systemRoleLiterals, 2);
  assert.equal(
    report.violations.some((v) => v.file === 'server/badAuth.test.ts'),
    false,
  );
});

test('5. Rejects console.log calls leaking secrets, tokens, or credentials while allowing benign startup logs', (t) => {
  const tmp = createTempRepo();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const hashes = seedCleanWorkspace(tmp);

  writeRel(
    tmp,
    'server/leakyRoute.ts',
    'export function debugLogin(sessionSecret: string, userToken: string) { console.log({ sessionSecret, userToken }); }\n',
  );

  const report = runPrePushGateCheck(tmp, { expectedSha256ByPath: hashes });
  assert.equal(report.ok, false);
  assert.equal(report.findingsCount.consoleSecretLeaks, 1);
  assert.ok(
    report.violations.some(
      (v) => v.code === 'CONSOLE_SECRET_LEAK' && v.file === 'server/leakyRoute.ts',
    ),
  );
});

test('6. Rejects corrupted scripts/ui-rollout-baseline.json and non-existent workspace roots fail-closed', (t) => {
  const tmp = createTempRepo();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  seedCleanWorkspace(tmp);

  writeRel(tmp, 'scripts/ui-rollout-baseline.json', '{not-json');
  const badBaseline = runPrePushGateCheck(tmp, { allowMissingPackageLock: true });
  assert.equal(badBaseline.ok, false);
  assert.ok(badBaseline.violations.some((v) => v.code === 'INVALID_BASELINE_JSON'));

  const badRoot = runPrePushGateCheck(path.join(tmp, 'missing-subdir'));
  assert.equal(badRoot.ok, false);
  assert.equal(badRoot.violations[0]?.code, 'INVALID_WORKSPACE_ROOT');
});

test('7. Audits real workspace repository state honestly without masking absent lockfile or legacy auth SYSTEM roles', () => {
  // Real repo, NO escape hatches: package-lock.json is tracked, and no legacy SYSTEM allowlist is needed any more.
  // The only SYSTEM literals are the documented denial/rejection sites (see SYSTEM_ROLE_DENIAL_SITES).
  const repoReport = runPrePushGateCheck(process.cwd());

  assert.equal(repoReport.ok, true, JSON.stringify(repoReport.violations));
  assert.equal(repoReport.findingsCount.darkModeClasses, 0);
  assert.equal(repoReport.findingsCount.systemRoleLiterals, 0);
  assert.equal(repoReport.findingsCount.consoleSecretLeaks, 0);
  assert.equal(repoReport.findingsCount.systemRoleDenialSites, SYSTEM_ROLE_DENIAL_SITES.reduce((n, s) => n + s.count, 0));
  assert.ok(
    repoReport.protectedFiles.some((f) => f.path === 'package-lock.json' && f.exists),
    'package-lock.json must be present in the real repo',
  );
});

test('8. Verifies live ui-rollout-baseline.json stays under Light-Mode and <= 150 KB gz entry budget', () => {
  const raw = fs.readFileSync(path.join(process.cwd(), 'scripts/ui-rollout-baseline.json'), 'utf8');
  const baseline = JSON.parse(raw) as {
    legacyTailwind: { total: number };
    touchTargetViolations: number;
    bundle: { entryJsGzBytes: number; initialCssGzBytes: number };
  };

  assert.equal(baseline.legacyTailwind.total, 0);
  assert.equal(baseline.touchTargetViolations, 0);
  assert.ok(baseline.bundle.entryJsGzBytes <= 150 * 1024);
  assert.ok(baseline.bundle.initialCssGzBytes <= 32 * 1024);
});

test('9. SYSTEM scanner: a /* inside a string cannot hide later grants; exemptions are exact, not by shape', (t) => {
  const tmp = createTempRepo();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const hashes = seedCleanWorkspace(tmp);
  const token = 'SYS' + 'TEM';
  // A string containing '/*' must not open a block comment that blanks the grant below it.
  writeRel(tmp, 'server/hiddenGrant.ts', [
    "export const clientPath = 'src/domain/*Client.ts';",
    `export const ROLES = ['${token}', 'ADMIN'];`,
  ].join('\n') + '\n');
  // A new line that LOOKS like a denial but is not an exact listed site must still fail.
  writeRel(tmp, 'server/lookalike.ts', `if (role === '${token}' || !ok) { throw new Error('x'); }\n`);

  const report = runPrePushGateCheck(tmp, { expectedSha256ByPath: hashes, allowMissingPackageLock: true });
  assert.equal(report.ok, false);
  assert.ok(report.violations.some((v) => v.code === 'FORBIDDEN_SYSTEM_ROLE_LITERAL' && v.file === 'server/hiddenGrant.ts' && v.line === 2));
  assert.ok(report.violations.some((v) => v.code === 'FORBIDDEN_SYSTEM_ROLE_LITERAL' && v.file === 'server/lookalike.ts' && v.line === 1));
  assert.equal(report.findingsCount.systemRoleDenialSites, 0);
});
