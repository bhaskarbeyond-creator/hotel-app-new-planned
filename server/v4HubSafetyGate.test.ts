import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NAVIGATION_MANIFEST,
  createWiredDestination,
  type ManifestDestination,
} from '../src/navigation/manifest';
import {
  computeHubCoverageAudit,
  hasValidStructuredVerificationEvidence,
} from './v4HubCoverageAudit';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');

const HUB_WIRING_FILES = [
  'src/navigation/manifest.ts',
  'src/navigation/v4HubUnifiedRegistry.ts',
  'src/views/ProductShellView.tsx',
  'src/components/CityReadinessPanel.tsx',
  'server/v4HubMountHelper.ts',
  'server/v4HubWaveXAlias.ts',
  'server/v4HubCoverageAudit.ts',
] as const;

const HUB_UI_FILES = [
  'src/navigation/manifest.ts',
  'src/navigation/v4HubUnifiedRegistry.ts',
  'src/views/ProductShellView.tsx',
  'src/components/CityReadinessPanel.tsx',
] as const;

function walkFiles(dir: string, exts: Set<string>, excludeTests = false): string[] {
  const results: string[] = [];
  if (!existsSync(dir)) return results;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, exts, excludeTests));
    } else if (entry.isFile()) {
      if (!exts.has(path.extname(entry.name))) continue;
      if (excludeTests && /\.test\.[cm]?[jt]sx?$/.test(entry.name)) continue;
      results.push(full);
    }
  }
  return results.sort();
}

test('[PACK-W6-01] Static Light-Mode & Role gate across all 7 Hub Wiring files and src/ UI files', () => {
  const darkClassRe = /(?:^|[\s"'`])dark:[a-zA-Z0-9_[\]#/.-]+/g;
  const systemRoleRe = /\bSYSTEM\b/g;

  for (const relPath of HUB_WIRING_FILES) {
    const fullPath = path.join(WORKSPACE_ROOT, relPath);
    assert.equal(existsSync(fullPath), true, `Missing Hub wiring file: ${relPath}`);
    const content = readFileSync(fullPath, 'utf8');

    const systemHits = content.match(systemRoleRe) ?? [];
    assert.equal(
      systemHits.length,
      0,
      `Expected 0 non-app role references in ${relPath}, found ${systemHits.length}`
    );
  }

  for (const relPath of HUB_UI_FILES) {
    const content = readFileSync(path.join(WORKSPACE_ROOT, relPath), 'utf8');
    const darkHits = content.match(darkClassRe) ?? [];
    assert.equal(
      darkHits.length,
      0,
      `Expected 0 dark:* Tailwind classes in ${relPath}, found ${darkHits.length}`
    );
  }

  const allUiFiles = [
    path.join(WORKSPACE_ROOT, 'index.html'),
    ...walkFiles(path.join(WORKSPACE_ROOT, 'src'), new Set(['.ts', '.tsx', '.css']), true),
  ];
  for (const filePath of allUiFiles) {
    const content = readFileSync(filePath, 'utf8');
    const darkHits = content.match(darkClassRe) ?? [];
    const relPath = path.relative(WORKSPACE_ROOT, filePath).replaceAll(path.sep, '/');
    assert.equal(
      darkHits.length,
      0,
      `Expected 0 dark:* Tailwind classes in ${relPath}, found ${darkHits.length}`
    );
  }
});

test('[PACK-W6-02] Zero "Vizag Pilot" strings across src/ and zero eager component imports in Hub shell/registry', () => {
  const vizagPilotRe = /vizag\s+pilot/i;
  const allSrcFiles = walkFiles(path.join(WORKSPACE_ROOT, 'src'), new Set(['.ts', '.tsx', '.css', '.json']), false);
  for (const filePath of allSrcFiles) {
    const content = readFileSync(filePath, 'utf8');
    const relPath = path.relative(WORKSPACE_ROOT, filePath).replaceAll(path.sep, '/');
    assert.equal(
      vizagPilotRe.test(content),
      false,
      `Found prohibited hardcoded single-city pilot copy in ${relPath}`
    );
  }

  const registrySrc = readFileSync(
    path.join(WORKSPACE_ROOT, 'src', 'navigation', 'v4HubUnifiedRegistry.ts'),
    'utf8'
  );
  const shellSrc = readFileSync(
    path.join(WORKSPACE_ROOT, 'src', 'views', 'ProductShellView.tsx'),
    'utf8'
  );

  // Zero eager static *Panel / *Blueprint / *Pad imports in registry or shell
  const eagerComponentImportRe =
    /^\s*import\s+(?!type\b)[^;]*['"][^'"]*(?:Panel|Blueprint|SignOffPad)['"]/gm;
  assert.equal(
    registrySrc.match(eagerComponentImportRe),
    null,
    'v4HubUnifiedRegistry.ts must have 0 eager component imports'
  );
  assert.equal(
    shellSrc.match(eagerComponentImportRe),
    null,
    'ProductShellView.tsx must have 0 eager component imports'
  );

  // v4HubUnifiedRegistry.ts must have zero non-type static imports from ../components/
  const staticComponentModuleRe =
    /^\s*import\s+(?!type\b)[^;]*from\s+['"]\.\.\/components\/[^'"]+['"]/gm;
  assert.equal(
    registrySrc.match(staticComponentModuleRe),
    null,
    'v4HubUnifiedRegistry.ts must only load components via dynamic import() thunks'
  );
});

test('[PACK-W6-03] Structured VERIFIED evidence guard & print-hub-truth.mjs CLI parity', () => {
  const summary = computeHubCoverageAudit(NAVIGATION_MANIFEST);
  assert.deepEqual(
    summary.unverifiedClaims,
    [],
    `Found VERIFIED claims without structured evidence: ${summary.unverifiedClaims.join(', ')}`
  );

  for (const mod of NAVIGATION_MANIFEST) {
    for (const rawDest of mod.destinations) {
      const dest = rawDest as ManifestDestination;
      if (dest.verificationStatus === 'VERIFIED') {
        assert.equal(
          hasValidStructuredVerificationEvidence(dest),
          true,
          `Destination ${dest.id} claimed VERIFIED without structured { status: 'PASS', ref } evidence`
        );
      }
    }
  }

  // Verify createWiredDestination rejects arbitrary non-structured strings
  const forgedStringDest = createWiredDestination(
    'BUYER',
    'buyer-home',
    1,
    'buyer.test.forged',
    'Forged Test',
    'Must stay UNVERIFIED on arbitrary string.',
    'bookings',
    { evidenceRef: 'looks-good-to-me' }
  );
  assert.equal(forgedStringDest.verificationStatus, 'UNVERIFIED');

  const failingStatusDest = createWiredDestination(
    'BUYER',
    'buyer-home',
    2,
    'buyer.test.pending',
    'Pending Test',
    'Must stay UNVERIFIED unless status is PASS.',
    'bookings',
    { evidence: { status: 'PENDING', ref: 'run-123' } }
  );
  assert.equal(failingStatusDest.verificationStatus, 'UNVERIFIED');

  const validPassDest = createWiredDestination(
    'BUYER',
    'buyer-home',
    3,
    'buyer.test.pass',
    'Passing Test',
    'Verified only with PASS status + non-empty ref.',
    'bookings',
    { evidence: { status: 'PASS', ref: 'ci:1:1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb:buyer.test.pass', commitSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', verifiedAt: '2026-12-29T10:25:00Z' } }
  );
  assert.equal(validPassDest.verificationStatus, 'VERIFIED');
  assert.equal(hasValidStructuredVerificationEvidence(validPassDest), true);

  // Verify read-only CLI scripts/print-hub-truth.mjs prints valid JSON matching live audit
  const cliOut = execFileSync(process.execPath, ['scripts/print-hub-truth.mjs'], {
    cwd: WORKSPACE_ROOT,
    encoding: 'utf8',
  });
  const parsed = JSON.parse(cliOut) as {
    total: number;
    wired: number;
    verified: number;
    stub: number;
    unifiedLazyBound: number;
    byRole: Record<string, { total: number; wired: number; verified: number; stub: number; unifiedLazyBound: number }>;
    routerStatus: {
      totalSlices: number;
      mountedV1: number;
      legacyMountedOnly: number;
      missingFromServer: number;
      slices: Record<string, { status: string; filePresent: boolean; mountedV1: boolean }>;
    };
  };

  assert.equal(parsed.total, summary.total);
  assert.equal(parsed.wired, summary.wired);
  assert.equal(parsed.verified, summary.verified);
  assert.equal(parsed.stub, summary.stub);
  assert.equal(parsed.unifiedLazyBound, summary.unifiedLazyBound);
  assert.deepEqual(parsed.byRole, summary.byRole);
  assert.equal(parsed.routerStatus.totalSlices, 9);
  assert.equal(Object.keys(parsed.routerStatus.slices).length, 9);
});
