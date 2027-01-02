import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import { NAVIGATION_MANIFEST } from '../src/navigation/manifest';
import { V4_HUB_UNIFIED_BY_ID } from '../src/navigation/v4HubUnifiedRegistry';
import {
  ALLOWED_HUB_SURFACES,
  V4_HUB_REGISTRY_MANIFEST_INDEX,
  getHubDestinationStatus,
  getHubIndexSummary,
} from '../src/navigation/v4HubRegistryManifestIndex';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');

test('[PACK-W8-01] Hub manifest index covers all 288 destinations with zero orphans and zero duplicates', () => {
  const index = V4_HUB_REGISTRY_MANIFEST_INDEX;
  const manifestIds = NAVIGATION_MANIFEST.flatMap((mod) =>
    mod.destinations.map((dest) => dest.id)
  );
  const indexKeys = Object.keys(index);

  assert.equal(indexKeys.length, 288);
  assert.equal(manifestIds.length, 288);
  assert.equal(new Set(manifestIds).size, 288);
  assert.equal(new Set(indexKeys).size, 288);

  for (const id of manifestIds) {
    const entry = getHubDestinationStatus(id);
    assert.ok(entry, `Missing index entry for manifest destination ${id}`);
    assert.equal(entry.id, id);
  }

  for (const unifiedId of V4_HUB_UNIFIED_BY_ID.keys()) {
    const entry = getHubDestinationStatus(unifiedId);
    assert.ok(entry, `Orphan unified registry ID ${unifiedId} not in manifest index`);
  }

  assert.equal(getHubDestinationStatus('nonexistent.destination.id'), null);
});

test('[PACK-W8-02] Every role is one of ADMIN/BUYER/AGENCY/WORKER/PUBLIC and getHubIndexSummary reconciles dynamically', () => {
  const allowedSet = new Set<string>(ALLOWED_HUB_SURFACES);
  assert.deepEqual(ALLOWED_HUB_SURFACES, ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC']);

  for (const entry of Object.values(V4_HUB_REGISTRY_MANIFEST_INDEX)) {
    assert.equal(
      allowedSet.has(entry.surface),
      true,
      `Disallowed surface/role "${entry.surface}" found on destination ${entry.id}`
    );
    assert.notEqual(entry.surface, 'SYSTEM');
  }

  const summary = getHubIndexSummary();
  assert.equal(summary.total, Object.keys(V4_HUB_REGISTRY_MANIFEST_INDEX).length);
  assert.equal(
    summary.WIRED_LIVE +
      summary.LAZY_REGISTRY_BOUND +
      summary.EXTERNAL_GATED_503 +
      summary.PENDING_SLICE_MOUNT,
    summary.total
  );
  assert.deepEqual(summary.orphanUnifiedIds, []);

  let surfaceSum = 0;
  for (const surface of ALLOWED_HUB_SURFACES) {
    const b = summary.bySurface[surface];
    assert.equal(
      b.WIRED_LIVE + b.LAZY_REGISTRY_BOUND + b.EXTERNAL_GATED_503 + b.PENDING_SLICE_MOUNT,
      b.total
    );
    surfaceSum += b.total;
  }
  assert.equal(surfaceSum, summary.total);

  // Spot-check deterministic category lookup across live categories
  const liveWired = getHubDestinationStatus('admin.command.overview');
  assert.equal(liveWired?.category, 'WIRED_LIVE');

  const briefingNotes = getHubDestinationStatus('buyer.leads.briefing-notes');
  assert.equal(briefingNotes?.category, 'WIRED_LIVE');

  const lazyBound = getHubDestinationStatus('buyer.agencies.scorecards');
  assert.equal(lazyBound?.category, 'LAZY_REGISTRY_BOUND');
  assert.equal(lazyBound?.unifiedChunkSource, 'remaining038Bindings');

  const cityBoard = getHubDestinationStatus('admin.command.city-board');
  assert.equal(cityBoard?.category, 'WIRED_LIVE');

  const pendingSlice = getHubDestinationStatus('admin.governance.rbac-matrix');
  assert.equal(pendingSlice?.category, 'PENDING_SLICE_MOUNT');
});

test('[PACK-W8-03] v4HubRegistryManifestIndex.ts has zero eager component imports, zero dark:*, and zero SYSTEM role references', () => {
  const indexPath = path.join(
    WORKSPACE_ROOT,
    'src',
    'navigation',
    'v4HubRegistryManifestIndex.ts'
  );
  const src = readFileSync(indexPath, 'utf8');

  const eagerImportRe =
    /^\s*import\s+(?!type\b)[^;]*['"][^'"]*(?:components\/|Panel|Blueprint|SignOffPad)['"]/gm;
  assert.equal(
    src.match(eagerImportRe),
    null,
    'v4HubRegistryManifestIndex.ts must have zero eager component imports'
  );

  const reactImportRe = /^\s*import\s+(?!type\b)[^;]*['"]react(?:\/|['"])/gm;
  assert.equal(
    src.match(reactImportRe),
    null,
    'v4HubRegistryManifestIndex.ts must have zero runtime React imports'
  );

  const darkClassMatches = src.match(/(?:^|[\s"'`])dark:[a-zA-Z0-9_[\]#/.-]+/g) ?? [];
  assert.equal(darkClassMatches.length, 0);

  const systemMatches = src.match(/\bSYSTEM\b/g) ?? [];
  assert.equal(systemMatches.length, 0);
});
