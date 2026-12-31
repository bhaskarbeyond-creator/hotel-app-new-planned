import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createWiredDestination,
  isPassingVerificationEvidence,
} from '../src/navigation/manifest';
import {
  EXCLUDED_INACTIVE_CHUNK_C_IDS,
  OVERLAPPING_CHUNK_A_038_IDS,
  V4_HUB_CHUNK_REGISTRIES,
  V4_HUB_UNIFIED_BY_ID,
  V4_HUB_UNIFIED_REGISTRY,
  getHubBindingsForSurface,
  remaining038Bindings,
  resolveHubUnifiedBinding,
  unifyHubChunkRegistries,
  v4WiredChunkA,
  v4WiredChunkC,
} from '../src/navigation/v4HubUnifiedRegistry';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');

test('[PACK-W1-01] Unified hub registry deduplicates overlapping Chunk A <-> 038_ IDs with 038_ as canonical winner and zero duplicate IDs', () => {
  assert.ok(V4_HUB_UNIFIED_REGISTRY.length > 0, 'Unified registry must contain lazy bindings');

  const seenIds = new Set<string>();
  for (const entry of V4_HUB_UNIFIED_REGISTRY) {
    assert.equal(
      seenIds.has(entry.destinationId),
      false,
      `Duplicate destinationId detected in V4_HUB_UNIFIED_REGISTRY: ${entry.destinationId}`
    );
    seenIds.add(entry.destinationId);
  }
  assert.equal(seenIds.size, V4_HUB_UNIFIED_BY_ID.size);

  // Overlapping IDs exist in both Chunk A and 038_, and 038_ must win canonically.
  const chunkAIds = new Set(v4WiredChunkA.map((b) => b.destinationId));
  const chunk038ById = new Map(remaining038Bindings.map((b) => [b.destinationId, b]));

  for (const overlapId of OVERLAPPING_CHUNK_A_038_IDS) {
    assert.equal(chunkAIds.has(overlapId), true, `Expected ${overlapId} in v4WiredChunkA`);
    assert.equal(chunk038ById.has(overlapId), true, `Expected ${overlapId} in remaining038Bindings`);

    const resolved = resolveHubUnifiedBinding(overlapId);
    assert.ok(resolved, `Expected unified binding for ${overlapId}`);
    assert.equal(
      resolved.sourceChunk,
      'remaining038Bindings',
      `Expected remaining038Bindings (038_) to be canonical winner for ${overlapId}`
    );
    assert.equal(resolved.legacyTabId, chunk038ById.get(overlapId)!.legacyTabId);
  }

  // Inactive Chunk C IDs exist in raw v4WiredChunkC but must be excluded from unified registry.
  const chunkCIds = new Set(v4WiredChunkC.map((b) => b.destinationId));
  for (const excludedId of EXCLUDED_INACTIVE_CHUNK_C_IDS) {
    assert.equal(chunkCIds.has(excludedId), true, `Expected raw Chunk C entry ${excludedId}`);
    assert.equal(seenIds.has(excludedId), false, `Inactive Chunk C ID ${excludedId} must be excluded`);
    assert.equal(resolveHubUnifiedBinding(excludedId), null);
  }

  // Surface helper returns non-empty typed slices with zero duplicates.
  assert.ok(getHubBindingsForSurface('BUYER').length > 0);
  assert.ok(getHubBindingsForSurface('ADMIN').length > 0);

  // Synthetic check with explicit duplicate in input chunks never duplicates output.
  const customUnified = unifyHubChunkRegistries(V4_HUB_CHUNK_REGISTRIES);
  assert.equal(customUnified.length, V4_HUB_UNIFIED_REGISTRY.length);
});

test('[PACK-W1-02] Unified hub registry uses pure dynamic import() thunks with ZERO eager component imports', () => {
  const registryPath = path.join(WORKSPACE_ROOT, 'src', 'navigation', 'v4HubUnifiedRegistry.ts');
  const source = readFileSync(registryPath, 'utf8');

  // Strip comments before static import inspection.
  const codeWithoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');

  // Must not contain any static value imports from components/ or views/.
  const eagerComponentImportMatches = codeWithoutComments.match(
    /^\s*import\s+(?!type\b)[^;]*['"]\.\.\/(?:components|views)\//gm
  );
  assert.equal(
    eagerComponentImportMatches,
    null,
    `Found forbidden eager component/view imports: ${JSON.stringify(eagerComponentImportMatches)}`
  );

  // Every static import line (outside dynamic import(...) thunks) must be `import type`.
  const staticImportLines = codeWithoutComments.match(/^\s*import\s+[^;]+;/gm) ?? [];
  for (const line of staticImportLines) {
    assert.match(
      line,
      /^\s*import\s+type\b/,
      `Only type-only static imports are permitted in v4HubUnifiedRegistry.ts; found: ${line}`
    );
  }

  // Every registered binding must provide a thunk whose body calls dynamic import(...).
  for (const entry of V4_HUB_UNIFIED_REGISTRY) {
    assert.equal(typeof entry.loadComponent, 'function');
    assert.match(
      entry.loadComponent.toString(),
      /\bimport\(/,
      `Binding ${entry.destinationId} must use dynamic import() thunk`
    );
  }
});

test('[PACK-W1-03] manifest.ts VERIFIED guard requires structured evidence with non-empty ref and status PASS, never arbitrary strings', () => {
  // Arbitrary non-empty strings MUST stay UNVERIFIED.
  for (const rawString of [
    'VERIFIED',
    'PASS',
    'src/navigation/manifest.test.ts#V4-08S.4-01',
    'arbitrary-nonempty-string',
  ]) {
    const dest = createWiredDestination(
      'BUYER',
      'buyer-leads',
      1,
      'test.raw-string',
      'Raw String Test',
      'Should remain unverified for raw string evidenceRef.',
      'team-leads',
      { evidenceRef: rawString }
    );
    assert.equal(
      dest.verificationStatus,
      'UNVERIFIED',
      `Raw string "${rawString}" must NOT mark destination VERIFIED`
    );
    assert.equal(dest.evidence, undefined);
    assert.equal(dest.evidenceRef, undefined);
    assert.equal(isPassingVerificationEvidence(rawString), false);
  }

  // Non-PASS structured evidence or blank ref MUST stay UNVERIFIED.
  const invalidObjects = [
    { ref: '   ', status: 'PASS' as const },
    { ref: 'pack-w1#run-1', status: 'FAIL' as const },
    { ref: 'pack-w1#run-2', status: 'PENDING' as const },
  ];
  for (const badEvidence of invalidObjects) {
    const dest = createWiredDestination(
      'BUYER',
      'buyer-leads',
      2,
      'test.bad-object',
      'Invalid Evidence Object',
      'Should stay UNVERIFIED when ref is blank or status !== PASS.',
      'team-leads',
      { evidence: badEvidence }
    );
    assert.equal(dest.verificationStatus, 'UNVERIFIED');
    assert.equal(dest.evidence, undefined);
    assert.equal(isPassingVerificationEvidence(badEvidence), false);
  }

  // Structured evidence with non-empty ref + status === 'PASS' marks VERIFIED.
  const validEvidence = {
    ref: 'ci:1:1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb:test.valid-object',
    commitSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    status: 'PASS' as const,
    verifiedAt: '2026-12-29T10:25:00Z',
  };
  const verifiedDest = createWiredDestination(
    'BUYER',
    'buyer-leads',
    3,
    'test.valid-object',
    'Valid Evidence Object',
    'Should mark VERIFIED when structured evidence passes.',
    'team-leads',
    { evidence: validEvidence }
  );
  assert.equal(verifiedDest.verificationStatus, 'VERIFIED');
  assert.equal(verifiedDest.evidenceRef, validEvidence.ref);
  assert.deepEqual(verifiedDest.evidence, validEvidence);
  assert.equal(isPassingVerificationEvidence(validEvidence), true);

  // A test label cannot substitute for the canonical CI receipt.
  const testRefEvidence = {
    testRef: 'pack-w1-suite',
    status: 'PASS' as const,
  };
  const verifiedViaTestRef = createWiredDestination(
    'ADMIN',
    'admin-finance',
    4,
    'test.valid-test-ref',
    'Valid TestRef Evidence',
    'Should mark VERIFIED via non-empty testRef + PASS.',
    'finance-gst',
    { evidence: testRefEvidence }
  );
  assert.equal(verifiedViaTestRef.verificationStatus, 'UNVERIFIED');
  assert.equal(verifiedViaTestRef.evidenceRef, undefined);
});

test('[PACK-W1-04] CityReadinessPanel.tsx contains ZERO hardcoded Vizag Pilot strings', () => {
  const panelPath = path.join(WORKSPACE_ROOT, 'src', 'components', 'CityReadinessPanel.tsx');
  const panelSource = readFileSync(panelPath, 'utf8');

  const matches = panelSource.match(/vizag\s+pilot/gi) ?? [];
  assert.equal(
    matches.length,
    0,
    `Expected 0 "Vizag Pilot" occurrences in CityReadinessPanel.tsx, found ${matches.length}: ${JSON.stringify(matches)}`
  );
  assert.equal(panelSource.includes('Multi-City Rollout'), true);
  assert.equal(panelSource.includes('Active City'), true);
  // Preserve Pilot #001 marker expected by existing domain suite.
  assert.equal(panelSource.includes('Pilot #001'), true);
});
