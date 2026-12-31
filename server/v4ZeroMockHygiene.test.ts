import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import {
  scanRepositoryHygiene,
  scanSourceForHygieneViolations,
  stripCommentsPreservingLines,
} from '../scripts/check-zero-mock-hygiene.mjs';

const RESERVED_ROLE = `${'SYS'}${'TEM'}`;

test('[PACK-W23-01] Detects silent .catch(() => {}) error swallowing while ignoring comments and handled catches', () => {
  const dirty = [
    'async function runSync(task: () => Promise<void>) {',
    '  // .catch(() => {}) in a comment must not trigger',
    '  await task().catch(() => {});',
    '  await task().catch(function () {   });',
    '}',
  ].join('\n');

  const violations = scanSourceForHygieneViolations('server/sample.ts', dirty);
  const silentCatches = violations.filter((v) => v.rule === 'SILENT_CATCH');
  assert.equal(silentCatches.length, 2);
  assert.deepEqual(
    silentCatches.map((v) => v.line),
    [3, 4]
  );

  const safe = [
    'async function runHandled(task: () => Promise<void>) {',
    '  await task().catch((err) => { console.error(err); });',
    '}',
  ].join('\n');
  assert.equal(scanSourceForHygieneViolations('server/safe.ts', safe).length, 0);
});

test('[PACK-W23-02] Detects hardcoded live secret prefixes (sk_live_, rzp_live_, nvapi-, AIza)', () => {
  // Dynamically constructed synthetic keys keep this test file clean under secret-scan gates.
  const stripeSynth = `${'sk_'}${'live_'}SynthKey0001`;
  const rzpSynth = `${'rzp_'}${'live_'}SynthKey0002`;
  const nvSynth = `${'nv'}${'api-'}SynthKey0003`;
  const googleSynth = `${'AI'}${'za'}SynthGoogleKey_1234567890`;

  const dirty = [
    `const a = '${stripeSynth}';`,
    `const b = "${rzpSynth}";`,
    `const c = '${nvSynth}';`,
    `const d = '${googleSynth}';`,
  ].join('\n');

  const violations = scanSourceForHygieneViolations('server/secretsSample.ts', dirty);
  const secretHits = violations.filter((v) => v.rule === 'LIVE_SECRET');
  assert.equal(secretHits.length, 4);
  assert.deepEqual(
    secretHits.map((v) => v.line),
    [1, 2, 3, 4]
  );
  for (const hit of secretHits) {
    assert.equal(hit.severity, 'error');
  }

  // Regex character-class validators (no concrete secret token) must not false-positive
  const regexOnly = `const pattern = /\\b${'AI'}${'za'}[0-9A-Za-z_-]{20,}\\b/;`;
  assert.equal(
    scanSourceForHygieneViolations('src/components/Validator.tsx', regexOnly).length,
    0
  );
});

test('[PACK-W23-03] Detects forbidden dark:* Tailwind classes in src/ and ignores Light Mode code & comments', () => {
  const darkBg = `dark:${['bg', 'slate', '900'].join('-')}`;
  const darkText = `dark:${['text', 'white'].join('-')}`;
  const dirty = [
    'export function BadCard() {',
    `  // ${darkBg} in comment is ignored`,
    `  return <div className="bg-[var(--ao-surface)] ${darkBg} ${darkText}">Hi</div>;`,
    '}',
  ].join('\n');

  const violations = scanSourceForHygieneViolations('src/components/BadCard.tsx', dirty);
  const darkHits = violations.filter((v) => v.rule === 'DARK_TAILWIND_CLASS');
  assert.equal(darkHits.length, 2);
  assert.equal(darkHits[0].line, 3);
  assert.equal(darkHits[0].severity, 'error');

  const cleanLight = [
    'export function GoodCard() {',
    '  return <div className="bg-[var(--ao-surface)] text-[var(--ao-ink)]">Hi</div>;',
    '}',
  ].join('\n');
  assert.equal(
    scanSourceForHygieneViolations('src/components/GoodCard.tsx', cleanLight).length,
    0
  );
});

test('[PACK-W23-04] Detects reserved role literal in auth/RBAC guards with accurate comment stripping', () => {
  const withCommentsOnly = [
    '// Never allow role === "SYSTEM" in new modules',
    '/* requireRoles(ctx, ["ADMIN", "SYSTEM"]) */',
    'const url = "https://example.com/docs?topic=auth"; // keep URL intact',
    'export function guard(role: string) {',
    '  return role === "ADMIN" || role === "BUYER";',
    '}',
  ].join('\n');

  const stripped = stripCommentsPreservingLines(withCommentsOnly);
  assert.equal(stripped.includes(RESERVED_ROLE), false);
  assert.equal(stripped.includes('https://example.com/docs?topic=auth'), true);
  assert.equal(
    scanSourceForHygieneViolations('server/cleanGuard.ts', withCommentsOnly).length,
    0
  );

  const dirtyGuard = [
    'export function checkAccess(role: string) {',
    `  if (role === '${RESERVED_ROLE}') return true;`,
    `  return requireRoles(ctx, ['ADMIN', '${RESERVED_ROLE}']);`,
    '}',
  ].join('\n');

  const violations = scanSourceForHygieneViolations('server/dirtyGuard.ts', dirtyGuard);
  const roleHits = violations.filter((v) => v.rule === 'SYSTEM_ROLE_LITERAL');
  assert.equal(roleHits.length, 2);
  assert.deepEqual(
    roleHits.map((v) => v.line),
    [2, 3]
  );
});

test('[PACK-W23-05] CLI --json executes cleanly and exits 0 on live repository (0 LIVE_SECRET and 0 DARK_TAILWIND_CLASS)', () => {
  const repoReport = scanRepositoryHygiene({ rootDir: process.cwd() });
  assert.equal(repoReport.byRule.LIVE_SECRET, 0);
  assert.equal(repoReport.byRule.DARK_TAILWIND_CLASS, 0);
  assert.equal(repoReport.ok, true);
  assert.equal(repoReport.exitCode, 0);

  const stdout = execFileSync(
    process.execPath,
    [path.join(process.cwd(), 'scripts/check-zero-mock-hygiene.mjs'), '--json'],
    { encoding: 'utf8' }
  );
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.exitCode, 0);
  assert.equal(parsed.byRule.LIVE_SECRET, 0);
  assert.equal(parsed.byRule.DARK_TAILWIND_CLASS, 0);
  assert.ok(parsed.scannedFileCount > 10);
});
