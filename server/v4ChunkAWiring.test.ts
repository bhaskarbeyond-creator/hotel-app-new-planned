/**
 * AtithiOps V15.05 — Tests for PACK-A5-HUB-REGISTRY-AND-037B1 (`src/navigation/v4WiredChunkA.ts`)
 *
 * Verifies:
 *   (a) ZERO eager imports of panel components or React runtime inside Chunk A; every present
 *       lazy loader maps to an existing `src/components/*.tsx` module via `() => import(...)`.
 *   (b) ZERO duplicate destination IDs inside Chunk A or across the 21 excluded winners.
 *   (c) ZERO overlap with the 11 (036_), 3 (Base), and 7 (038_) excluded winner IDs, and
 *       exact partition of all 49 `V4_FINAL_BATCH1_DESTINATIONS` (`28 wired + 21 excluded`).
 *   (d) Honest `WIRED_UNVERIFIED` / `UNVERIFIED` status flags only (NEVER `VERIFIED`), plus
 *       explicit `ABSENT_IN_WORKSPACE` flagging for `034_` panels not present locally.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  V4_034_GOVERNANCE_PANELS,
  V4_BATCH1_ALL_LAZY_PANELS,
  V4_CHUNK_A_034_ASSIGNMENTS,
  V4_CHUNK_A_ASSIGNMENTS,
  V4_CHUNK_A_BY_DESTINATION_ID,
  V4_CHUNK_A_COUNTS,
  V4_CHUNK_A_DEDUP_BATCH1_ASSIGNMENTS,
  V4_CHUNK_A_EXCLUDED_036_IDS,
  V4_CHUNK_A_EXCLUDED_038_IDS,
  V4_CHUNK_A_EXCLUDED_BASE_IDS,
  V4_CHUNK_A_EXCLUDED_WINNERS,
  V4_CHUNK_A_LAZY_PANELS,
  V4_CHUNK_A_SERVER_ROUTE_MOUNTS,
  getV4ChunkAAssignment,
  getV4ChunkALazyLoader,
} from '../src/navigation/v4WiredChunkA';
import { V4_FINAL_BATCH1_DESTINATIONS } from '../src/navigation/v4FinalBatch1';
import { NAVIGATION_MANIFEST } from '../src/navigation/manifest';
import { V4_ADMIN_OPS_PREFIX } from './v4FinalAdminOpsApi';
import { V4_BUYER_OPS_PREFIX } from './v4FinalBuyerOpsApi';

const ROOT = process.cwd();
const readRepoFile = (relPath: string): string => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('[CHUNK-A-01] ZERO eager panel or React runtime imports; every active lazy loader targets a real component file', () => {
  const src = readRepoFile('src/navigation/v4WiredChunkA.ts');

  // Zero eager value imports from react or ../components/
  assert.equal(
    /^\s*import\s+(?!type\b).*['"]react['"]/m.test(src),
    false,
    'v4WiredChunkA.ts must have zero runtime React imports'
  );
  assert.equal(
    /^\s*import\s+(?!type\b).*['"][^'"]*components\//m.test(src),
    false,
    'v4WiredChunkA.ts must have zero eager component imports'
  );

  // Entry/shell files must NOT eagerly import v4WiredChunkA
  for (const rel of ['src/App.tsx', 'src/views/LandingPage.tsx', 'src/views/ProductShellView.tsx']) {
    const fileSrc = readRepoFile(rel);
    assert.equal(
      fileSrc.includes('v4WiredChunkA'),
      false,
      `${rel} must remain isolated from v4WiredChunkA under PACK-A5 hard scope`
    );
  }

  // Every lazy thunk uses dynamic import(...) and points to a real .tsx file on disk
  for (const [panelKey, loader] of Object.entries(V4_CHUNK_A_LAZY_PANELS)) {
    const fnStr = loader.toString();
    assert.match(
      fnStr,
      new RegExp(`import\\(['"]\\.\\.\\/components\\/${panelKey}['"]\\)`),
      `${panelKey} must use lazy () => import('../components/${panelKey}')`
    );
    const componentFile = path.join(ROOT, 'src', 'components', `${panelKey}.tsx`);
    assert.equal(fs.existsSync(componentFile), true, `Missing panel component on disk: ${componentFile}`);
  }

  for (const [panelKey, loader] of Object.entries(V4_BATCH1_ALL_LAZY_PANELS)) {
    assert.equal(typeof loader, 'function', `${panelKey} loader must be a function`);
    const componentFile = path.join(ROOT, 'src', 'components', `${panelKey}.tsx`);
    assert.equal(fs.existsSync(componentFile), true, `Missing Batch1 panel component on disk: ${componentFile}`);
  }

  assert.equal(typeof getV4ChunkALazyLoader('V4AdminCommandPanel'), 'function');
});

test('[CHUNK-A-02] ZERO duplicate destination IDs inside Chunk A and exact 33-assignment / 21-winner tally', () => {
  assert.equal(V4_CHUNK_A_EXCLUDED_036_IDS.length, 11);
  assert.equal(V4_CHUNK_A_EXCLUDED_BASE_IDS.length, 3);
  assert.equal(V4_CHUNK_A_EXCLUDED_038_IDS.length, 7);
  assert.equal(V4_CHUNK_A_EXCLUDED_WINNERS.length, 21);

  assert.equal(V4_CHUNK_A_DEDUP_BATCH1_ASSIGNMENTS.length, 28);
  assert.equal(V4_CHUNK_A_034_ASSIGNMENTS.length, 5);
  assert.equal(V4_CHUNK_A_ASSIGNMENTS.length, 33);

  assert.deepEqual(V4_CHUNK_A_COUNTS, {
    excluded036: 11,
    excludedBase: 3,
    excluded038: 7,
    excludedTotal: 21,
    dedupBatch1: 28,
    governance034Scaffolds: 5,
    totalChunkA: 33,
    verifiedCount: 0,
  });

  const seenChunkIds = new Set<string>();
  for (const entry of V4_CHUNK_A_ASSIGNMENTS) {
    assert.equal(seenChunkIds.has(entry.destinationId), false, `Duplicate Chunk A ID: ${entry.destinationId}`);
    seenChunkIds.add(entry.destinationId);
    assert.equal(V4_CHUNK_A_BY_DESTINATION_ID[entry.destinationId], entry);
    assert.equal(getV4ChunkAAssignment(entry.destinationId), entry);
  }
  assert.equal(seenChunkIds.size, 33);

  const seenExcluded = new Set<string>();
  for (const w of V4_CHUNK_A_EXCLUDED_WINNERS) {
    assert.equal(seenExcluded.has(w.id), false, `Duplicate excluded winner ID: ${w.id}`);
    seenExcluded.add(w.id);
  }
  assert.equal(seenExcluded.size, 21);

  // Every Chunk A destinationId exists in the master 288-destination manifest
  const manifestIds = new Set(NAVIGATION_MANIFEST.flatMap((m) => m.destinations.map((d) => d.id)));
  for (const id of seenChunkIds) {
    assert.equal(manifestIds.has(id), true, `Chunk A ID missing from master manifest: ${id}`);
  }
});

test('[CHUNK-A-03] ZERO overlap between Chunk A and the 11 (036_) / 3 (Base) / 7 (038_) excluded winner IDs', () => {
  const excludedSet = new Set<string>([
    ...V4_CHUNK_A_EXCLUDED_036_IDS,
    ...V4_CHUNK_A_EXCLUDED_BASE_IDS,
    ...V4_CHUNK_A_EXCLUDED_038_IDS,
  ]);
  assert.equal(excludedSet.size, 21);

  for (const entry of V4_CHUNK_A_ASSIGNMENTS) {
    assert.equal(
      excludedSet.has(entry.destinationId),
      false,
      `Chunk A destination overlaps excluded winner table: ${entry.destinationId}`
    );
  }

  // Exact partition of all 49 Batch-1 destinations: 28 wired in Chunk A + 21 excluded winners = 49
  const batch1Ids = new Set(V4_FINAL_BATCH1_DESTINATIONS.map((d) => d.id));
  const chunkBatch1Ids = new Set(V4_CHUNK_A_DEDUP_BATCH1_ASSIGNMENTS.map((d) => d.destinationId));
  assert.equal(batch1Ids.size, 49);
  for (const id of batch1Ids) {
    const inChunk = chunkBatch1Ids.has(id);
    const inExcluded = excludedSet.has(id);
    assert.notEqual(inChunk, inExcluded, `Batch-1 ID ${id} must belong to exactly one of Chunk A or Excluded Winners`);
  }
});

test('[CHUNK-A-04] Honest WIRED_UNVERIFIED status flags only (never VERIFIED) and accurate 034_ absent workspace disclosure', () => {
  for (const entry of V4_CHUNK_A_ASSIGNMENTS) {
    assert.equal(entry.wiringStatus, 'WIRED_UNVERIFIED', `${entry.destinationId} must use WIRED_UNVERIFIED`);
    assert.equal(
      entry.verificationStatus,
      'UNVERIFIED',
      `${entry.destinationId} must stay honestly UNVERIFIED (never VERIFIED)`
    );
    assert.equal(entry.handlerMount.mountedInServerIndex, false);
    if (entry.ownerSlice === '037_batch1') {
      assert.equal(entry.panelPresence, 'PRESENT_LAZY');
      if (entry.surface === 'ADMIN') {
        assert.equal(entry.handlerMount.routePrefix, V4_ADMIN_OPS_PREFIX);
        assert.equal(entry.handlerMount.handlerSymbol, 'handleV4FinalAdminOpsRequest');
      } else {
        assert.equal(entry.handlerMount.routePrefix, V4_BUYER_OPS_PREFIX);
        assert.equal(entry.handlerMount.handlerSymbol, 'handleV4FinalBuyerOpsRequest');
      }
    } else {
      assert.equal(entry.ownerSlice, '034_governance');
      assert.equal(entry.panelPresence, 'ABSENT_IN_WORKSPACE');
      assert.equal(entry.handlerMount.handlerSymbol, 'PENDING_034_HANDLER');
    }
  }

  for (const panelKey of [
    'GovernanceEvidencePanel',
    'AccessGovernancePanel',
    'IntegrationHealthPanel',
    'PlatformSettingsPanel',
  ] as const) {
    const desc = V4_034_GOVERNANCE_PANELS[panelKey];
    assert.equal(desc.panelPresence, 'ABSENT_IN_WORKSPACE');
    assert.equal(desc.wiringStatus, 'WIRED_UNVERIFIED');
    assert.equal(desc.verificationStatus, 'UNVERIFIED');
    assert.equal(
      typeof desc.componentPath === 'string' && desc.componentPath.endsWith('.tsx'),
      true,
      `034_ panel must declare a valid .tsx path: ${desc.componentPath}`
    );
  }

  assert.equal(V4_CHUNK_A_SERVER_ROUTE_MOUNTS.length, 7);
});
