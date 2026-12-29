import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NAVIGATION_MANIFEST, NAVIGATION_MODULES_BY_SURFACE } from './manifest';
import {
  getCommandPaletteDestinations,
  getManifestCounts,
  getMobileDockItems,
  getVisibleRailModules,
} from './selectors';
import {
  LEGACY_TAB_BINDINGS,
  resolveDestinationIdToLegacyTab,
  resolveLegacyTabToDestinationId,
} from './legacyBindings';
import type { AppSurface } from './types';

test('[V4-08C.1-01] Shared manifest encodes exact 51 modules / 288 destinations across 5 surfaces with unique IDs', () => {
  const counts = getManifestCounts();

  assert.equal(counts.totalModules, 51);
  assert.equal(counts.totalDestinations, 288);

  assert.equal(counts.bySurface.ADMIN.modules, 12);
  assert.equal(counts.bySurface.ADMIN.destinations, 70);

  assert.equal(counts.bySurface.BUYER.modules, 12);
  assert.equal(counts.bySurface.BUYER.destinations, 68);

  assert.equal(counts.bySurface.AGENCY.modules, 12);
  assert.equal(counts.bySurface.AGENCY.destinations, 69);

  assert.equal(counts.bySurface.WORKER.modules, 8);
  assert.equal(counts.bySurface.WORKER.destinations, 48);

  assert.equal(counts.bySurface.PUBLIC.modules, 7);
  assert.equal(counts.bySurface.PUBLIC.destinations, 33);

  const moduleIds = new Set<string>();
  const destIds = new Set<string>();
  for (const mod of NAVIGATION_MANIFEST) {
    assert.equal(moduleIds.has(mod.id), false, `Duplicate module id: ${mod.id}`);
    moduleIds.add(mod.id);
    assert.ok(mod.destinations.length > 0, `Module ${mod.id} must have destinations`);
    for (const dest of mod.destinations) {
      assert.equal(destIds.has(dest.id), false, `Duplicate destination id: ${dest.id}`);
      destIds.add(dest.id);
      assert.equal(dest.moduleId, mod.id);
      assert.equal(dest.surface, mod.surface);
    }
  }
  assert.equal(moduleIds.size, 51);
  assert.equal(destIds.size, 288);
});

test('[V4-08C.1-02] Zero forbidden role/product strings and zero React imports inside pure src/navigation modules', () => {
  const navDir = path.resolve(process.cwd(), 'src/navigation');
  const pureFiles = ['types.ts', 'manifest.ts', 'selectors.ts', 'legacyBindings.ts'];

  for (const file of pureFiles) {
    const src = fs.readFileSync(path.join(navDir, file), 'utf8');
    assert.equal(/\bFOUNDER\b/i.test(src), false, `${file} must not reference FOUNDER role`);
    assert.equal(/\bC2B\b/i.test(src), false, `${file} must not reference C2B add-ons`);
    assert.equal(/from\s+['"]react['"]/.test(src), false, `${file} must stay pure TypeScript without React imports`);
    const bannedUtilityRe = new RegExp(`\\b(?:${['bg', 'white'].join('-')}|${['text', 'white'].join('-')})\\b`);
    assert.equal(bannedUtilityRe.test(src), false, `${file} must not contain banned utility class literals`);
  }
});

test('[V4-08C.1-03] getVisibleRailModules and getCommandPaletteDestinations never leak PLANNED_BACKEND or DEFERRED entries', () => {
  const surfaces: AppSurface[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];
  for (const surface of surfaces) {
    const rail = getVisibleRailModules(surface);
    for (const mod of rail) {
      assert.ok(mod.destinations.length > 0);
      for (const dest of mod.destinations) {
        assert.equal(dest.capabilityStatus, 'API_READY');
        assert.equal(dest.deliveryStatus, 'WIRED');
        assert.equal(dest.verificationStatus, 'VERIFIED');
      }
    }

    const palette = getCommandPaletteDestinations(surface);
    for (const dest of palette) {
      assert.equal(dest.capabilityStatus, 'API_READY');
      assert.equal(dest.deliveryStatus, 'WIRED');
    }
  }

  // PUBLIC surface currently has 0 wired live portal destinations
  assert.equal(getVisibleRailModules('PUBLIC').length, 0);
  // All 4 authenticated roles have live wired destinations
  assert.ok(getVisibleRailModules('ADMIN').length >= 12);
  assert.ok(getVisibleRailModules('BUYER').length >= 8);
  assert.ok(getVisibleRailModules('AGENCY').length >= 8);
  assert.equal(getVisibleRailModules('WORKER').length, 4);
});

test('[V4-08C.1-04] Explicit role-specific mobile docks map strictly to live wired destinations', () => {
  const adminDock = getMobileDockItems('ADMIN');
  assert.deepEqual(
    adminDock.map((d) => d.targetNavId),
    ['command-centre', 'bookings', 'approvals', 'finance-gst', '__more__']
  );

  const buyerDock = getMobileDockItems('BUYER');
  assert.deepEqual(
    buyerDock.map((d) => d.targetNavId),
    ['hotel-command', 'bookings', 'detail', 'ot-corrections', '__more__']
  );

  const agencyDock = getMobileDockItems('AGENCY');
  assert.deepEqual(
    agencyDock.map((d) => d.targetNavId),
    ['agency-command', 'bookings', 'csv-import', 'detail', '__more__']
  );

  const workerDock = getMobileDockItems('WORKER');
  assert.deepEqual(
    workerDock.map((d) => d.targetNavId),
    ['my-shift', 'scan-qr', 'earnings', 'trust-kyc']
  );

  for (const surface of ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const) {
    const surfaceDests = new Map(
      NAVIGATION_MODULES_BY_SURFACE[surface]
        .flatMap((m) => m.destinations)
        .map((d) => [d.id, d])
    );
    for (const dockItem of getMobileDockItems(surface)) {
      if (dockItem.isMore) continue;
      assert.ok(dockItem.destinationId, `${dockItem.id} must link to a canonical destinationId`);
      const target = surfaceDests.get(dockItem.destinationId);
      assert.ok(target, `${dockItem.destinationId} must exist in ${surface} manifest`);
      assert.equal(target.capabilityStatus, 'API_READY');
      assert.equal(target.deliveryStatus, 'WIRED');
      assert.equal(target.legacyTabId, dockItem.targetNavId);
    }
  }
});

test('[V4-08C.1-05] Legacy tab bindings round-trip cleanly for live ProductShellView panels', () => {
  assert.ok(LEGACY_TAB_BINDINGS.length >= 25);

  const adminUsersDest = resolveLegacyTabToDestinationId('ADMIN', 'user-directory');
  assert.equal(adminUsersDest, 'admin.access.users');
  assert.equal(resolveDestinationIdToLegacyTab('admin.access.users'), 'user-directory');

  assert.equal(resolveLegacyTabToDestinationId('BUYER', 'ot-corrections'), 'buyer.approvals.ot');
  assert.equal(resolveLegacyTabToDestinationId('AGENCY', 'csv-import'), 'agency.crew.csv-import');
  assert.equal(resolveLegacyTabToDestinationId('WORKER', 'scan-qr'), 'worker.scan.gate');
  assert.equal(resolveLegacyTabToDestinationId('PUBLIC', 'nonexistent'), null);
});
