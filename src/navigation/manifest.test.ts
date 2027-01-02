import './workerMobileSheet.test';
import './mobileReachabilityAllRoles.test';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createWiredDestination,
  NAVIGATION_MANIFEST,
  NAVIGATION_MODULES_BY_SURFACE,
  extractVerificationEvidenceRef,
  isPassingVerificationEvidence,
  type ManifestDestination,
  type VerificationEvidence,
} from './manifest';
import {
  getCommandPaletteDestinations,
  getManifestCounts,
  getMobileDockItems,
  getPendingDestinations,
  getVisibleRailModules,
  validateMobileDockItems,
} from './selectors';
import {
  LEGACY_TAB_BINDINGS,
  resolveDestinationIdToLegacyTab,
  resolveLegacyTabToDestinationId,
} from './legacyBindings';
import { GM25_CATALOG } from './gm25Catalog';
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
        assert.equal(dest.verificationStatus, 'UNVERIFIED');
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
  assert.ok(getVisibleRailModules('ADMIN').length >= 11);
  assert.ok(getVisibleRailModules('BUYER').length >= 7);
  assert.ok(getVisibleRailModules('AGENCY').length >= 6);
  // worker-account (language/profile/notifications wired by Batch 8) becomes visible: 7 -> 8
  assert.equal(getVisibleRailModules('WORKER').length, 8);
});

test('[V4-08C.1-04] Explicit role-specific mobile docks map strictly to live wired destinations', () => {
  const adminDock = getMobileDockItems('ADMIN');
  assert.deepEqual(
    adminDock.map((d) => d.targetNavId),
    ['command-centre', 'bookings', 'detail', 'finance-gst', '__more__']
  );

  const buyerDock = getMobileDockItems('BUYER');
  assert.deepEqual(
    buyerDock.map((d) => d.targetNavId),
    ['hotel-command', 'bookings', 'detail', 'ot-corrections', '__more__']
  );

  const agencyDock = getMobileDockItems('AGENCY');
  assert.deepEqual(
    agencyDock.map((d) => d.targetNavId),
    ['agency-command', 'bookings', 'team-leads', 'detail', '__more__']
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
  assert.equal(resolveLegacyTabToDestinationId('AGENCY', 'team-leads'), 'agency.leads.overview');
  assert.equal(resolveLegacyTabToDestinationId('AGENCY', 'csv-import'), null);
  assert.equal(resolveLegacyTabToDestinationId('WORKER', 'scan-qr'), 'worker.scan.gate');
  assert.equal(resolveLegacyTabToDestinationId('PUBLIC', 'nonexistent'), null);
});

test('[V4-08C.2-01] CommandPalette is manifest-driven across roles with zero dead links or duplicate ADMIN actions', () => {
  const root = process.cwd();
  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');
  const paletteSrc = fs.readFileSync(path.join(root, 'src/ui/CommandPalette.tsx'), 'utf8');

  assert.ok(shellSrc.includes('getCommandPaletteDestinations(user.role)'));
  assert.ok(shellSrc.includes('railItemById.has(dest.legacyTabId)'));
  assert.equal(shellSrc.includes("id: 'action-user-directory'"), false);
  assert.ok(shellSrc.includes("user.role !== 'ADMIN'"));

  // CommandPalette preserves dialog semantics, focus trap, Escape restore, and zero browser storage
  assert.ok(paletteSrc.includes('role="dialog"'));
  assert.ok(paletteSrc.includes('aria-modal="true"'));
  assert.ok(paletteSrc.includes("e.key === 'Escape'"));
  assert.ok(paletteSrc.includes("e.key === 'Tab'"));
  assert.ok(paletteSrc.includes('previousFocusRef.current?.focus()'));
  assert.ok(paletteSrc.includes('scrollIntoView'));
  assert.equal(/localStorage|sessionStorage/.test(paletteSrc), false);

  // Every command-palette destination for all 4 roles is strictly API_READY + WIRED (honestly UNVERIFIED)
  for (const surface of ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const) {
    const items = getCommandPaletteDestinations(surface);
    assert.ok(items.length > 0, `${surface} must expose live command palette destinations`);
    for (const dest of items) {
      assert.equal(dest.capabilityStatus, 'API_READY');
      assert.equal(dest.deliveryStatus, 'WIRED');
      assert.equal(dest.verificationStatus, 'UNVERIFIED');
      assert.ok(dest.legacyTabId, `${dest.id} must resolve to a live tab id`);
    }
  }
});

test('[V4-08C.2-02] UserDirectoryPanel right-side Account Inspector drawer meets accessibility and safety invariants', () => {
  const root = process.cwd();
  const src = fs.readFileSync(path.join(root, 'src/components/UserDirectoryPanel.tsx'), 'utf8');
  const guardsSrc = fs.readFileSync(path.join(root, 'src/domain/v4AdminGuards.ts'), 'utf8');

  assert.ok(src.includes('data-testid="user-inspector-drawer"'));
  assert.ok(src.includes('role="dialog"'));
  assert.ok(src.includes('aria-modal="true"'));
  assert.ok(src.includes("e.key === 'Escape'"));
  assert.ok(src.includes("e.key === 'Tab'"));
  assert.ok(src.includes('restoreInspectorFocus'));
  assert.ok(src.includes('data-testid="inspector-action-status"'));
  assert.ok(src.includes('data-testid="inspector-action-role"'));
  assert.ok(src.includes('data-testid="inspector-action-sessions"'));
  assert.ok(
    src.includes('REASON_SENSITIVE_DATA_REJECTED') ||
      (src.includes('validateAdminMutationReason') && guardsSrc.includes('REASON_SENSITIVE_DATA_REJECTED'))
  );
  assert.ok(src.includes('authUser?.sub'));
  assert.ok(src.includes('credentials: \'include\''));
  assert.equal(/window\.confirm|localStorage|sessionStorage|passwordHash/.test(src), false);
  const bannedUtilityRe = new RegExp(`\\b(?:${['bg', 'white'].join('-')}|${['text', 'white'].join('-')})\\b`);
  assert.equal(bannedUtilityRe.test(src), false);
});

test('[V4-08C.2-03] OwnerCommandCentrePanel wires all 6 exception-to-record destinations strictly behind onSelectSection', () => {
  const root = process.cwd();
  const src = fs.readFileSync(path.join(root, 'src/components/OwnerCommandCentrePanel.tsx'), 'utf8');
  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');

  for (const target of [
    'disputes-trust',
    'live-muster',
    'finance-gst',
    'reports',
    'user-directory',
    'active-sessions',
  ]) {
    assert.ok(src.includes(`sectionId: '${target}'`), `Missing record link target: ${target}`);
    assert.ok(shellSrc.includes(`id: '${target}'`), `Target ${target} must exist as live ADMIN nav id`);
  }

  // Bookings KPI card points to canonical bookings view
  assert.ok(src.includes("id: 'bookings',\n      sectionId: 'bookings',"));
  // Record links only render when onSelectSection is supplied
  assert.ok(src.includes('{onSelectSection && (\n          <nav'));
  assert.ok(shellSrc.includes('onSelectSection={handleShellNavSelect}'));
  assert.equal(/localStorage|sessionStorage|window\.confirm/.test(src), false);
  const bannedUtilityRe = new RegExp(`\\b(?:${['bg', 'white'].join('-')}|${['text', 'white'].join('-')})\\b`);
  assert.equal(bannedUtilityRe.test(src), false);
});

test('[V4-08P.1-01] Every OwnerCommandCentrePanel recordLinks sectionId maps to a live API_READY + WIRED ADMIN manifest destination', () => {
  const root = process.cwd();
  const src = fs.readFileSync(path.join(root, 'src/components/OwnerCommandCentrePanel.tsx'), 'utf8');
  const blockMatch = src.match(/const\s+recordLinks\s*=\s*\[([\s\S]*?)\n\s*\];/);
  assert.ok(blockMatch, 'Expected recordLinks array in OwnerCommandCentrePanel.tsx');

  const sectionIds = [...blockMatch[1].matchAll(/sectionId:\s*'([^']+)'/g)].map((m) => m[1]);
  assert.ok(sectionIds.length > 0, 'recordLinks must contain at least one sectionId');

  const liveAdminTabs = new Set(
    NAVIGATION_MODULES_BY_SURFACE.ADMIN.flatMap((mod) => mod.destinations)
      .filter((d) => d.capabilityStatus === 'API_READY' && d.deliveryStatus === 'WIRED' && d.legacyTabId)
      .map((d) => d.legacyTabId as string)
  );

  for (const sectionId of sectionIds) {
    assert.ok(
      liveAdminTabs.has(sectionId),
      `recordLinks sectionId '${sectionId}' must map to an API_READY + WIRED ADMIN destination in src/navigation/manifest.ts`
    );
  }
});

test('[V4-08C.3a-01] BUYER rail and Event Context Bar quick jumps derive strictly from API_READY + WIRED manifest destinations', () => {
  const root = process.cwd();
  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');

  assert.ok(shellSrc.includes("getVisibleRailModules('BUYER')"));
  assert.ok(shellSrc.includes("resolveLegacyTabToDestinationId('BUYER', tabId)"));
  assert.ok(shellSrc.includes('data-testid="buyer-event-context-bar"'));
  assert.ok(shellSrc.includes('data-testid="buyer-event-context-empty"'));
  assert.ok(shellSrc.includes('Select an event'));

  const liveBuyerTabs = new Set(
    getVisibleRailModules('BUYER')
      .flatMap((mod) => mod.destinations)
      .filter(
        (d) =>
          d.capabilityStatus === 'API_READY' &&
          d.deliveryStatus === 'WIRED' &&
          d.verificationStatus === 'UNVERIFIED' &&
          d.legacyTabId
      )
      .map((d) => d.legacyTabId as string)
  );

  for (const tabId of ['detail', 'ot-corrections', 'invoices-gst', 'disputes']) {
    assert.ok(liveBuyerTabs.has(tabId), `BUYER quick jump '${tabId}' must be API_READY + WIRED`);
    const destId = resolveLegacyTabToDestinationId('BUYER', tabId);
    assert.ok(destId, `BUYER quick jump '${tabId}' must resolve via legacyBindings`);
  }
});

test('[V4-08C.4a-01] AGENCY rail derives strictly from API_READY + WIRED manifest destinations and preserves 51/288 totals', () => {
  const root = process.cwd();
  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');

  assert.ok(shellSrc.includes("getVisibleRailModules('AGENCY')"));

  const liveAgencyTabs = new Set(
    getVisibleRailModules('AGENCY')
      .flatMap((mod) => mod.destinations)
      .filter(
        (d) =>
          d.capabilityStatus === 'API_READY' &&
          d.deliveryStatus === 'WIRED' &&
          d.verificationStatus === 'UNVERIFIED' &&
          d.legacyTabId
      )
      .map((d) => d.legacyTabId as string)
  );

  const expectedAgencyTabs = [
    'agency-command',
    'agency-sla',
    'agency.reliability.metrics',
    'agency.reliability.variance',
    'bookings',
    'schedule-calendar',
    'quote-builder',
    'unified-approvals',
    'detail',
    'standby-replacements',
    'no-show-desk',
    'team-leads',
    'captain-assignments',
    'safety-incidents',
    'captain-performance',
    'compliance-vault',
    'onboarding',
    'disputes',
    'hotel-feedback',
    'standing-tier',
    'standby-pool',
    'rapid-callouts',
    'confirmation-queue',
    'standby-zones',
    'standby-history',
    'agency.disputes.appeals',
    'agency.disputes.evidence',
    'agency.disputes.history',
    'agency.disputes.sla',
    'agency.disputes.splits',
    'agency.onboarding.service-cities',
    'agency.settings.notifications',
    'agency.settings.profile',
    'agency.settings.team',
    'agency.settings.templates',
    'agency.settings.sessions',
    'agency.home.check-in-live',
    'agency.home.handover',
    'agency.home.notifications',
    'agency.home.urgent-fill',
    'agency.crew.attendance-log',
    'agency.crew.availability',
    'agency.crew.directory',
    'agency.crew.skills',
    'agency.crew.training',
    'agency.dispatch.board',
    'agency.dispatch.reports',
    'agency.dispatch.transport',
    'agency.jobs.history',
    'agency.jobs.open-bids',
    'agency.leads.checklists',
    'agency.leads.communications',
    'agency.onboarding.agreements',
    'agency.onboarding.kyb',
    'agency.settings.privacy',
    'agency.vault.audits',
    'agency.vault.gst',
    'agency.settlements.tds',
    'agency.settlements.exports',
    'agency.crew.csv-import',
  ];
  assert.equal(liveAgencyTabs.size, expectedAgencyTabs.length);
  for (const tabId of expectedAgencyTabs) {
    assert.ok(liveAgencyTabs.has(tabId), `AGENCY rail tab '${tabId}' must be API_READY + WIRED`);
    assert.ok(resolveLegacyTabToDestinationId('AGENCY', tabId), `AGENCY tab '${tabId}' must resolve via legacyBindings`);
  }

  const counts = getManifestCounts();
  assert.equal(counts.totalModules, 51);
  assert.equal(counts.totalDestinations, 288);
});

test('[V4-08S.4-01] Honest manifest verification: wired() defaults to UNVERIFIED without SHA-bound evidence and every live destination remains 0 VERIFIED', () => {
  const withoutRef = createWiredDestination(
    'ADMIN',
    'admin-command',
    1,
    'test.no-evidence',
    'Unverified Item',
    'No evidence reference supplied.',
    'command-centre'
  );
  assert.equal(withoutRef.verificationStatus, 'UNVERIFIED');
  assert.equal(withoutRef.evidenceRef, undefined);

  const blankRef = createWiredDestination(
    'ADMIN',
    'admin-command',
    2,
    'test.blank-evidence',
    'Blank Ref Item',
    'Whitespace-only evidence reference supplied.',
    'command-centre',
    { evidenceRef: '   ' }
  );
  assert.equal(blankRef.verificationStatus, 'UNVERIFIED');
  assert.equal(blankRef.evidenceRef, undefined);

  const bareStringRef = createWiredDestination(
    'ADMIN',
    'admin-command',
    3,
    'test.bare-string-evidence',
    'Bare String Item',
    'Bare string evidenceRef without structured SHA-bound evidence must fail closed.',
    'command-centre',
    { evidenceRef: 'src/navigation/manifest.test.ts#V4-08S.4-01' }
  );
  assert.equal(bareStringRef.verificationStatus, 'UNVERIFIED');
  assert.equal(bareStringRef.evidenceRef, undefined);
  assert.equal(bareStringRef.evidence, undefined);

  const validDigest = 'a'.repeat(64);
  const withShaEvidence = createWiredDestination(
    'ADMIN',
    'admin-command',
    4,
    'test.with-evidence',
    'Verified Item',
    'Strict SHA-bound evidence reference supplied.',
    'command-centre',
    {
      evidence: {
        status: 'PASS',
        ref: `ci:123:1:${'a'.repeat(40)}:${validDigest}:test.with-evidence`,
        commitSha: 'a'.repeat(40),
        verifiedAt: '2026-12-30T19:28:56Z',
      },
    }
  );
  assert.equal(withShaEvidence.verificationStatus, 'VERIFIED');
  assert.equal(withShaEvidence.evidenceRef, `ci:123:1:${'a'.repeat(40)}:${validDigest}:test.with-evidence`);

  let verifiedCount = 0;
  for (const mod of NAVIGATION_MANIFEST) {
    for (const rawDest of mod.destinations) {
      const dest = rawDest as ManifestDestination;
      if (dest.verificationStatus === 'VERIFIED') {
        verifiedCount += 1;
        assert.equal(
          isPassingVerificationEvidence(dest.evidence, dest.id),
          true,
          `VERIFIED destination ${dest.id} must declare valid SHA-bound VerificationEvidence`
        );
      }
    }
  }
  assert.equal(verifiedCount, 0, 'Expected 0 VERIFIED manifest destinations until live PG16 + Playwright evidence is recorded');
});

test('[W71-CTL09-01] Verification requires CI run/attempt, full SHA, digest, exact destination, PASS and UTC timestamp', () => {
  const commitSha = 'a'.repeat(40);
  const digest = 'b'.repeat(64);
  const destination = 'test.ctl09.destination';
  const ref = `ci:123:2:${commitSha}:${digest}:${destination}`;
  const evidence: VerificationEvidence = { ref, commitSha, status: 'PASS', verifiedAt: '2026-12-30T19:28:56Z' };
  const create = (candidate: unknown, id = destination) => createWiredDestination(
    'ADMIN', 'admin-command', 1, id, 'Test', 'Evidence contract', 'command-centre',
    { evidence: candidate as VerificationEvidence }
  );
  assert.equal(isPassingVerificationEvidence(evidence, destination), true);
  assert.equal(extractVerificationEvidenceRef(evidence), ref);
  assert.equal(create(evidence).verificationStatus, 'VERIFIED');
  assert.equal(create(evidence, 'test.other.destination').verificationStatus, 'UNVERIFIED');
  for (const candidate of [
    null, undefined, 'PASS', ref, [ref],
    { ...evidence, ref: digest }, { ...evidence, ref: `sha256:${digest}` },
    { ...evidence, ref: `ci:0:2:${commitSha}:${digest}:${destination}` },
    { ...evidence, ref: `ci:123:0:${commitSha}:${digest}:${destination}` },
    { ...evidence, ref: `ci:123:2:${commitSha.slice(0, 7)}:${digest}:${destination}` },
    { ...evidence, ref: `ci:123:2:${commitSha}:${digest.slice(1)}:${destination}` },
    { ...evidence, commitSha: commitSha.slice(0, 7) },
    { ...evidence, commitSha: 'c'.repeat(40) },
    { ...evidence, status: 'FAIL' }, { ...evidence, status: 'PENDING' },
    { ...evidence, verifiedAt: undefined }, { ...evidence, verifiedAt: '2026-02-30T19:28:56Z' },
    { ...evidence, verifiedAt: '2026-12-30T19:28:56+05:30' },
  ]) {
    assert.equal(isPassingVerificationEvidence(candidate, destination), false);
    assert.equal(create(candidate).verificationStatus, 'UNVERIFIED');
  }
});

test('[V4-08E.1-01] Wave V4-08E.1 (2/2): 4-role Schedule Calendar destinations stay honestly UNVERIFIED while preserving 51/288 counts and lazy ProductShellView wiring', () => {
  const counts = getManifestCounts();
  assert.equal(counts.totalModules, 51);
  assert.equal(counts.totalDestinations, 288);

  const expectedTargets: Array<{ surface: AppSurface; destId: string }> = [
    { surface: 'ADMIN', destId: 'admin.bookings.bulk-calendar' },
    { surface: 'BUYER', destId: 'buyer.bookings.calendar' },
    { surface: 'AGENCY', destId: 'agency.jobs.confirmed' },
    { surface: 'WORKER', destId: 'worker.schedule.upcoming' },
  ];

  for (const { surface, destId } of expectedTargets) {
    const dest = NAVIGATION_MODULES_BY_SURFACE[surface]
      .flatMap((m) => m.destinations)
      .find((d) => d.id === destId);
    assert.ok(dest, `Missing calendar destination ${destId} on ${surface}`);
    assert.equal(dest.capabilityStatus, 'API_READY');
    assert.equal(dest.deliveryStatus, 'WIRED');
    assert.equal(dest.verificationStatus, 'UNVERIFIED');
    assert.equal(dest.legacyTabId, 'schedule-calendar');
    assert.equal(resolveLegacyTabToDestinationId(surface, 'schedule-calendar'), destId);
    assert.equal(resolveDestinationIdToLegacyTab(destId), 'schedule-calendar');
  }

  const root = process.cwd();
  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');
  assert.ok(shellSrc.includes("import('../components/ScheduleCalendarPanel')"));
  assert.ok(shellSrc.includes("effectiveNavId === 'schedule-calendar'"));
  assert.ok(shellSrc.includes('<LazyScheduleCalendarPanel'));
  assert.equal(
    (shellSrc.match(/id:\s*'schedule-calendar'/g) ?? []).length >= 4,
    true,
    'ProductShellView must expose schedule-calendar nav entries for ADMIN, BUYER, AGENCY, and WORKER'
  );
});

test('[V4-08E.2-01] Wave V4-08E.2 (2/2): Live Muster & Shortfall destinations stay honestly UNVERIFIED while preserving 51/288 totals and lazy ProductShellView wiring', () => {
  const counts = getManifestCounts();
  assert.equal(counts.totalModules, 51);
  assert.equal(counts.totalDestinations, 288);

  const expectedTargets: Array<{ surface: AppSurface; destId: string }> = [
    { surface: 'ADMIN', destId: 'admin.bookings.shortfall-alerts' },
    { surface: 'BUYER', destId: 'buyer.gate.live-muster' },
  ];

  for (const { surface, destId } of expectedTargets) {
    const dest = NAVIGATION_MODULES_BY_SURFACE[surface]
      .flatMap((m) => m.destinations)
      .find((d) => d.id === destId);
    assert.ok(dest, `Missing live muster destination ${destId} on ${surface}`);
    assert.equal(dest.capabilityStatus, 'API_READY');
    assert.equal(dest.deliveryStatus, 'WIRED');
    assert.equal(dest.verificationStatus, 'UNVERIFIED');
    assert.equal(dest.legacyTabId, 'live-muster');
    assert.equal(resolveLegacyTabToDestinationId(surface, 'live-muster'), destId);
    assert.equal(resolveDestinationIdToLegacyTab(destId), 'live-muster');
  }

  const root = process.cwd();
  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');
  assert.ok(shellSrc.includes("import('../components/BuyerMusterPanel')"));
  assert.ok(shellSrc.includes("effectiveNavId === 'live-muster'"));
  assert.ok(shellSrc.includes('<LazyBuyerMusterPanel'));
  assert.ok(shellSrc.includes('detail?.booking.id ?? selectedId ?? bookings[0]?.id ?? null'));
});

test('[V4-08E.3-01] Wave V4-08E.3 (2/2): 4 active Standby, Swap & Quote destinations stay honestly UNVERIFIED while 2 demoted destinations stay NOT_AVAILABLE', () => {
  const counts = getManifestCounts();
  assert.equal(counts.totalModules, 51);
  assert.equal(counts.totalDestinations, 288);

  const expectedTargets: Array<{ surface: AppSurface; destId: string; legacyTabId: string }> = [
    { surface: 'ADMIN', destId: 'admin.bookings.no-show-queue', legacyTabId: 'standby-replacements' },
    { surface: 'BUYER', destId: 'buyer.gate.replacements', legacyTabId: 'standby-replacements' },
    { surface: 'AGENCY', destId: 'agency.dispatch.replacements', legacyTabId: 'standby-replacements' },
    { surface: 'AGENCY', destId: 'agency.jobs.quotes', legacyTabId: 'quote-builder' },
  ];

  for (const { surface, destId, legacyTabId } of expectedTargets) {
    const dest = NAVIGATION_MODULES_BY_SURFACE[surface]
      .flatMap((m) => m.destinations)
      .find((d) => d.id === destId);
    assert.ok(dest, `Missing standby/quote destination ${destId} on ${surface}`);
    assert.equal(dest.capabilityStatus, 'API_READY');
    assert.equal(dest.deliveryStatus, 'WIRED');
    assert.equal(dest.verificationStatus, 'UNVERIFIED');
    assert.equal(dest.legacyTabId, legacyTabId);
    assert.equal(resolveLegacyTabToDestinationId(surface, legacyTabId), destId);
    assert.equal(resolveDestinationIdToLegacyTab(destId), legacyTabId);
  }

  const workerOffersDest = NAVIGATION_MODULES_BY_SURFACE.WORKER
    .flatMap((m) => m.destinations)
    .find((d) => d.id === 'worker.schedule.offers');
  assert.ok(workerOffersDest);
  assert.equal(workerOffersDest.capabilityStatus, 'API_READY');
  assert.equal(workerOffersDest.deliveryStatus, 'WIRED');
  assert.equal(workerOffersDest.verificationStatus, 'UNVERIFIED');
  assert.equal(workerOffersDest.legacyTabId, 'worker.schedule.offers');
  assert.equal(resolveLegacyTabToDestinationId('WORKER', 'worker.schedule.offers'), 'worker.schedule.offers');
  assert.equal(resolveLegacyTabToDestinationId('AGENCY', 'standby-pool'), 'agency.standby.pool');
  assert.equal(resolveLegacyTabToDestinationId('WORKER', 'standby-replacements'), null);

  const root = process.cwd();
  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');
  assert.ok(shellSrc.includes("import('../components/StandbyReplacementsPanel')"));
  assert.ok(shellSrc.includes("effectiveNavId === 'standby-replacements'"));
  assert.ok(shellSrc.includes("effectiveNavId === 'quote-builder'"));
  assert.ok(shellSrc.includes('<LazyStandbyReplacementsPanel'));
  assert.equal(
    (shellSrc.match(/id:\s*'standby-replacements'/g) ?? []).length,
    3,
    'ProductShellView must expose standby-replacements nav entries for ADMIN, BUYER, and AGENCY only'
  );
  assert.ok(shellSrc.includes("id: 'quote-builder'"));
  assert.ok(shellSrc.includes("'standby-pool':"));
});

test('[V4-08NAV.1-01] Wave V4-08NAV.1: 127/127 pending blueprint & localized customer copy parity with zero wired leakage and 0 VERIFIED', async () => {
  const { PENDING_BLUEPRINTS } = await import('../../engineering/blueprints/pendingBlueprints');
  const {
    PENDING_PUBLIC_BY_ID,
    PENDING_PUBLIC_DICTIONARY,
    resolvePendingPublicCopy,
  } = await import('./pendingPublicCopy');

  const allDests = NAVIGATION_MANIFEST.flatMap((m) => m.destinations);
  const nonWired = allDests.filter((d) => d.deliveryStatus !== 'WIRED');
  const wired = allDestinationsCount(allDests);

  assert.equal(allDests.length, 288);
  assert.equal(wired.length, 204);
  assert.equal(nonWired.length, 84);
  assert.equal(allDests.filter((d) => d.verificationStatus === 'VERIFIED').length, 0);
  assert.equal(Object.keys(PENDING_BLUEPRINTS).length, 84); // 86 before Batch 14
  assert.equal(Object.keys(PENDING_PUBLIC_BY_ID).length, 84); // 86 before Batch 14

  for (const dest of nonWired) {
    const bp = PENDING_BLUEPRINTS[dest.id as keyof typeof PENDING_BLUEPRINTS];
    assert.ok(bp, `Missing internal blueprint for ${dest.id}`);
    assert.equal('role' in bp, false);
    assert.equal('deliveryStatus' in bp, false);
    assert.equal('verificationStatus' in bp, false);
    assert.ok(bp.acceptanceTestIds.length > 0);
    assert.equal(dest.legacyTabId, undefined);
    assert.equal((dest as ManifestDestination).evidenceRef, undefined);
    assert.equal(dest.verificationStatus, 'UNVERIFIED');

    const pub = PENDING_PUBLIC_BY_ID[dest.id];
    assert.ok(pub, `Missing public copy mapping for ${dest.id}`);
    for (const lang of ['en', 'te', 'hi'] as const) {
      assert.ok(PENDING_PUBLIC_DICTIONARY[lang][pub.titleKey], `Missing ${lang} titleKey ${pub.titleKey}`);
      assert.ok(PENDING_PUBLIC_DICTIONARY[lang][pub.descriptionKey], `Missing ${lang} descriptionKey ${pub.descriptionKey}`);
      const resolved = resolvePendingPublicCopy(dest, lang);
      assert.ok(resolved.explanation.length > 10);
      assert.ok(resolved.backToOverviewLabel.length > 2);
    }
  }

  for (const dest of wired) {
    assert.equal(dest.id in PENDING_BLUEPRINTS, false, `WIRED destination ${dest.id} must not be in PENDING_BLUEPRINTS`);
    assert.equal(dest.id in PENDING_PUBLIC_BY_ID, false, `WIRED destination ${dest.id} must not be in PENDING_PUBLIC_BY_ID`);
  }
});

test('[V4-08NAV.1-02] Runtime WORKER mobile dock validation and surface pending selectors', () => {
  assert.equal(getPendingDestinations().length, 84); // 86 before Batch 14 (2 worker earnings promoted); 88 before Batch 13
  assert.equal(getPendingDestinations('ADMIN').length, 18); // 19 before Batch 12 (admin.tenants.maintenance WIRED); 21 before Batch 11
  assert.equal(getPendingDestinations('BUYER').length, 10); // 11 before Batch 12 (buyer.settings.integrations WIRED)
  assert.equal(getPendingDestinations('AGENCY').length, 9); // 10 before Batch 12 (agency.crew.csv-import WIRED) // 15 before Batch 4 (agency.settlements.{tds,exports}); 13 before Batch 7; 11 before Batch 9
  assert.equal(getPendingDestinations('WORKER').length, 14); // 16 before Batch 14 (worker.earnings.{statements,zero-fee} WIRED); 19 before Batch 11
  assert.equal(getPendingDestinations('PUBLIC').length, 33);

  const workerDock = getMobileDockItems('WORKER');
  assert.equal(workerDock.length, 4);
  assert.equal(workerDock.some((item) => item.isMore), false);

  assert.throws(() =>
    validateMobileDockItems('WORKER', [
      { id: 'bad-more', surface: 'WORKER', label: 'More', targetNavId: '__more__', isMore: true, order: 5 },
    ])
  );
  assert.throws(() =>
    validateMobileDockItems('BUYER', [
      {
        id: 'bad-not-available',
        surface: 'BUYER',
        label: 'Monthly Billing Summary',
        targetNavId: 'fy-schedule',
        destinationId: 'buyer.invoices.fy-schedule',
        order: 5,
      },
    ])
  );
  assert.throws(() =>
    validateMobileDockItems('ADMIN', [
      {
        id: 'bad-demoted-approvals',
        surface: 'ADMIN',
        label: 'Payout Releases',
        targetNavId: 'approvals',
        destinationId: 'admin.approvals.payout-releases', // still planned; admin.approvals.inbox is WIRED since Batch 11
        order: 3,
      },
    ])
  );
});

test('[V4-08NAV.1-03] PendingDestinationBlueprint & ProductShellView enforce Light Mode purity, SW ignores, and lazy split', () => {
  const root = process.cwd();
  const componentSrc = fs.readFileSync(path.join(root, 'src/components/PendingDestinationBlueprint.tsx'), 'utf8');
  const publicCopySrc = fs.readFileSync(path.join(root, 'src/navigation/pendingPublicCopy.ts'), 'utf8');
  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');
  const viteSrc = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8');

  assert.equal(/from\s+['"]react['"]/.test(publicCopySrc), false);
  assert.equal(/engineering\/blueprints|pendingBlueprints/.test(componentSrc), false);
  assert.equal(/engineering\/blueprints|pendingBlueprints/.test(shellSrc), false);
  assert.equal(/#[0-9A-Fa-f]{6}/.test(componentSrc), false);
  assert.equal(/\b(?:bg-white|text-white|dark:|localStorage|sessionStorage)\b/.test(componentSrc), false);
  assert.ok(componentSrc.includes('useI18n()'));
  assert.ok(componentSrc.includes('data-testid="pending-back-to-overview"'));

  assert.ok(shellSrc.includes("import('../components/PendingDestinationBlueprint')"));
  assert.equal(shellSrc.includes('pendingPublicCopy'), false, 'ProductShellView must not statically import pendingPublicCopy');
  assert.ok(shellSrc.includes("id: 'roadmap-browser'"));
  assert.ok(shellSrc.includes('data-testid="rail-coming-soon-btn"'));
  assert.ok(shellSrc.includes('data-testid="more-coming-soon-section"'));
  assert.ok(shellSrc.includes('data-testid="worker-account-help-roadmap"'));

  assert.ok(viteSrc.includes('**/PendingDestinationBlueprint-*.js'));
  assert.ok(viteSrc.includes('**/pendingPublicCopy-*.js'));
});

function allDestinationsCount(allDests: readonly ManifestDestination[]) {
  return allDests.filter((d) => d.deliveryStatus === 'WIRED');
}

test('[V4-08F.1-01] Wave V4-08F.1 (2/2): legacy Unified Approvals stays scoped to AGENCY; two separately proven Buyer approval tabs are wired', () => {
  const counts = getManifestCounts();
  assert.equal(counts.totalModules, 51);
  assert.equal(counts.totalDestinations, 288);

  const agencyAmendments = NAVIGATION_MODULES_BY_SURFACE.AGENCY.flatMap((m) => m.destinations).find(
    (d) => d.id === 'agency.jobs.amendments'
  );
  assert.ok(agencyAmendments);
  assert.equal(agencyAmendments.capabilityStatus, 'API_READY');
  assert.equal(agencyAmendments.deliveryStatus, 'WIRED');
  assert.equal(agencyAmendments.verificationStatus, 'UNVERIFIED');
  assert.equal(agencyAmendments.legacyTabId, 'unified-approvals');
  assert.equal(resolveLegacyTabToDestinationId('AGENCY', 'unified-approvals'), 'agency.jobs.amendments');
  assert.equal(resolveDestinationIdToLegacyTab('agency.jobs.amendments'), 'unified-approvals');

  const adminHistory = NAVIGATION_MODULES_BY_SURFACE.ADMIN.flatMap((m) => m.destinations).find((d) => d.id === 'admin.approvals.history');
  assert.ok(adminHistory);
  assert.equal(adminHistory.capabilityStatus, 'API_READY');
  assert.equal(adminHistory.deliveryStatus, 'WIRED');
  assert.equal(adminHistory.legacyTabId, 'admin.approvals.history');
  for (const [surface, destId] of [
    ['BUYER', 'buyer.approvals.pending-reports'],
    ['BUYER', 'buyer.approvals.history'],
  ] as const) {
    const dest = NAVIGATION_MODULES_BY_SURFACE[surface]
      .flatMap((m) => m.destinations)
      .find((d) => d.id === destId);
    assert.ok(dest);
    assert.equal(dest.capabilityStatus, surface === 'BUYER' ? 'API_READY' : 'PLANNED_BACKEND');
    assert.equal(dest.deliveryStatus, surface === 'BUYER' ? 'WIRED' : 'NOT_AVAILABLE');
    assert.equal(dest.verificationStatus, 'UNVERIFIED');
    assert.equal(dest.legacyTabId, surface === 'BUYER' ? destId : undefined);
  }

  assert.equal(resolveLegacyTabToDestinationId('ADMIN', 'unified-approvals'), null);
  assert.equal(resolveLegacyTabToDestinationId('BUYER', 'unified-approvals'), null);
  assert.equal(resolveLegacyTabToDestinationId('BUYER', 'approval-history'), null);
  assert.equal(resolveLegacyTabToDestinationId('WORKER', 'unified-approvals'), null);
  assert.equal(resolveLegacyTabToDestinationId('WORKER', 'approval-history'), null);

  const root = process.cwd();
  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');
  assert.ok(shellSrc.includes("import('../components/UnifiedApprovalsPanel')"));
  assert.ok(shellSrc.includes('<LazyUnifiedApprovalsPanel'));
  assert.ok(shellSrc.includes("user.role === 'AGENCY'"));
  assert.equal(
    (shellSrc.match(/id:\s*'unified-approvals'/g) ?? []).length,
    1,
    'ProductShellView must expose unified-approvals nav entry only for AGENCY after V4-08BRUTAL demotions'
  );
  assert.equal(
    (shellSrc.match(/id:\s*'approval-history'/g) ?? []).length,
    0,
    'ProductShellView must not expose demoted approval-history nav entry'
  );
});

test('[V4-08H.1-01] Wave V4-08H.1 (2/2): 11 Safety, SOS, Appeals & DPDP destinations remain wired (153/288 total wired, 0 VERIFIED) with WORKER dock & role isolation intact', () => {
  const counts = getManifestCounts();
  assert.equal(counts.totalModules, 51);
  assert.equal(counts.totalDestinations, 288);

  const expectedTargets: Array<{ surface: AppSurface; destId: string; legacyTabId: string }> = [
    { surface: 'ADMIN', destId: 'admin.command.incidents', legacyTabId: 'safety-incidents' },
    { surface: 'ADMIN', destId: 'admin.disputes.worker-appeals', legacyTabId: 'worker-appeals' },
    { surface: 'ADMIN', destId: 'admin.compliance.dsar-queue', legacyTabId: 'dpdp-privacy' },
    { surface: 'BUYER', destId: 'buyer.leads.incidents', legacyTabId: 'safety-incidents' },
    { surface: 'BUYER', destId: 'buyer.compliance.incidents', legacyTabId: 'safety-sos' },
    { surface: 'BUYER', destId: 'buyer.compliance.dpdp', legacyTabId: 'dpdp-privacy' },
    { surface: 'AGENCY', destId: 'agency.leads.escalations', legacyTabId: 'safety-incidents' },
    { surface: 'WORKER', destId: 'worker.trust.consent', legacyTabId: 'dpdp-privacy' },
    { surface: 'WORKER', destId: 'worker.appeals.submit', legacyTabId: 'worker-appeals' },
    { surface: 'WORKER', destId: 'worker.appeals.open', legacyTabId: 'worker-appeals-open' },
    { surface: 'WORKER', destId: 'worker.safety.report', legacyTabId: 'safety-incidents' },
  ];

  for (const { surface, destId, legacyTabId } of expectedTargets) {
    const dest = NAVIGATION_MODULES_BY_SURFACE[surface]
      .flatMap((m) => m.destinations)
      .find((d) => d.id === destId);
    assert.ok(dest, `Missing promoted safety destination ${destId} on ${surface}`);
    assert.equal(dest.capabilityStatus, 'API_READY');
    assert.equal(dest.deliveryStatus, 'WIRED');
    assert.equal(dest.verificationStatus, 'UNVERIFIED');
    assert.equal(dest.legacyTabId, legacyTabId);
    assert.equal(resolveLegacyTabToDestinationId(surface, legacyTabId), destId);
    assert.equal(resolveDestinationIdToLegacyTab(destId), legacyTabId);
  }

  // BUYER and AGENCY must never see the WORKER appeal tab; AGENCY has its own scoped response rail.
  const agencyAppeals = NAVIGATION_MODULES_BY_SURFACE.AGENCY.flatMap((m) => m.destinations).find(
    (d) => d.id === 'agency.disputes.appeals'
  );
  assert.ok(agencyAppeals);
  assert.equal(agencyAppeals.deliveryStatus, 'WIRED');
  assert.equal(agencyAppeals.legacyTabId, 'agency.disputes.appeals');
  assert.equal(agencyAppeals.verificationStatus, 'UNVERIFIED');
  assert.equal(resolveLegacyTabToDestinationId('BUYER', 'worker-appeals'), null);
  assert.equal(resolveLegacyTabToDestinationId('AGENCY', 'worker-appeals'), null);

  // WORKER mobile bottom dock remains strictly 4 primary items with zero overflow/More
  const workerDock = getMobileDockItems('WORKER');
  assert.equal(workerDock.length, 4);
  assert.equal(workerDock.some((item) => item.isMore), false);

  const root = process.cwd();
  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');
  assert.ok(shellSrc.includes("import('../components/SafetySosIncidentsPanel')"));
  assert.ok(shellSrc.includes('<LazySafetySosIncidentsPanel'));
  assert.ok(shellSrc.includes("id: 'safety-incidents'"));
  assert.ok(shellSrc.includes("id: 'safety-sos'"));
  assert.ok(shellSrc.includes("id: 'dpdp-privacy'"));
  assert.equal(
    (shellSrc.match(/id:\s*'worker-appeals'/g) ?? []).length,
    2,
    'ProductShellView must expose worker-appeals nav entry only for ADMIN and WORKER'
  );
});

test('[V4-08H.2-01] Wave V4-08H.2: +17 Team Reliability & Standby Callout destinations wired (153/288 total wired, 0 VERIFIED) with Light Mode purity', () => {
  const counts = getManifestCounts();
  assert.equal(counts.totalModules, 51);
  assert.equal(counts.totalDestinations, 288);

  const promotedTargets: Array<{ surface: AppSurface; destId: string; legacyTabId: string }> = [
    { surface: 'ADMIN', destId: 'admin.team-leads.roster', legacyTabId: 'captain-roster' },
    { surface: 'ADMIN', destId: 'admin.team-leads.ratings', legacyTabId: 'captain-reliability' },
    { surface: 'ADMIN', destId: 'admin.team-leads.coverage', legacyTabId: 'zone-coverage' },
    { surface: 'BUYER', destId: 'buyer.leads.preferred', legacyTabId: 'preferred-captains' },
    { surface: 'BUYER', destId: 'buyer.leads.feedback', legacyTabId: 'captain-feedback' },
    { surface: 'BUYER', destId: 'buyer.agencies.directory', legacyTabId: 'approved-agencies' },
    { surface: 'AGENCY', destId: 'agency.home.sla-health', legacyTabId: 'agency-sla' },
    { surface: 'AGENCY', destId: 'agency.dispatch.no-show', legacyTabId: 'no-show-desk' },
    { surface: 'AGENCY', destId: 'agency.leads.assignments', legacyTabId: 'captain-assignments' },
    { surface: 'AGENCY', destId: 'agency.leads.performance', legacyTabId: 'captain-performance' },
    { surface: 'AGENCY', destId: 'agency.reliability.hotels', legacyTabId: 'hotel-feedback' },
    { surface: 'AGENCY', destId: 'agency.reliability.tier', legacyTabId: 'standing-tier' },
    { surface: 'AGENCY', destId: 'agency.standby.pool', legacyTabId: 'standby-pool' },
    { surface: 'AGENCY', destId: 'agency.standby.callouts', legacyTabId: 'rapid-callouts' },
    { surface: 'AGENCY', destId: 'agency.standby.confirmations', legacyTabId: 'confirmation-queue' },
    { surface: 'AGENCY', destId: 'agency.standby.zones', legacyTabId: 'standby-zones' },
    { surface: 'AGENCY', destId: 'agency.standby.history', legacyTabId: 'standby-history' },
  ];

  for (const { surface, destId, legacyTabId } of promotedTargets) {
    const dest = NAVIGATION_MODULES_BY_SURFACE[surface]
      .flatMap((m) => m.destinations)
      .find((d) => d.id === destId);
    assert.ok(dest, `Missing promoted V4-08H.2 destination ${destId} on ${surface}`);
    assert.equal(dest.capabilityStatus, 'API_READY');
    assert.equal(dest.deliveryStatus, 'WIRED');
    assert.equal(dest.verificationStatus, 'UNVERIFIED');
    assert.equal((dest as ManifestDestination).evidenceRef, undefined);
    assert.equal(dest.legacyTabId, legacyTabId);
    assert.equal(resolveLegacyTabToDestinationId(surface, legacyTabId), destId);
    assert.equal(resolveDestinationIdToLegacyTab(destId), legacyTabId);
  }

  assert.equal(resolveLegacyTabToDestinationId('WORKER', 'standby-pool'), null);
  assert.equal(resolveLegacyTabToDestinationId('WORKER', 'captain-roster'), null);
  assert.equal(resolveLegacyTabToDestinationId('BUYER', 'standby-pool'), null);

  const workerDock = getMobileDockItems('WORKER');
  assert.equal(workerDock.length, 4);
  assert.equal(workerDock.some((item) => item.isMore), false);

  const root = process.cwd();
  const shellSrc = fs.readFileSync(path.join(root, 'src/views/ProductShellView.tsx'), 'utf8');
  assert.ok(shellSrc.includes("import('../components/TeamReliabilityPanel')"));
  assert.ok(shellSrc.includes("import('../components/StandbyCalloutsPanel')"));
  assert.ok(shellSrc.includes('<LazyTeamReliabilityPanel'));
  assert.ok(shellSrc.includes('<LazyStandbyCalloutsPanel'));

  for (const panelFile of [
    'src/components/TeamReliabilityPanel.tsx',
    'src/components/StandbyCalloutsPanel.tsx',
  ]) {
    const src = fs.readFileSync(path.join(root, panelFile), 'utf8');
    assert.equal(/#[0-9A-Fa-f]{6}/.test(src), false, `${panelFile} must not embed raw 6-digit hex colors`);
    assert.equal(
      /\b(?:bg-white|text-white|dark:|localStorage|sessionStorage)\b/.test(src),
      false,
      `${panelFile} must stay strictly Light Mode & zero browser storage`
    );
    assert.ok(src.includes('useI18n()'), `${panelFile} must localize via useI18n()`);
  }
});

/**
 * GM25_CATALOG rows whose payload is the in-repo static copy served by server/v4PendingPublicApi.ts
 * (PUBLIC_CATALOG_SLUGS -> typed constants, catalogVersion 'v4-public-1', zero SQL). Catalog membership is
 * not an integration signal: these are delivered today as static copy, so they are STATIC_LOCAL and must
 * never be counted WIRED + API_READY while the payload stays a static copy. public.access.support is NOT
 * in this set - it is backed by POST /api/v1/public/support-tickets.
 */
const GM25_STATIC_COPY_IDS = new Set([
  'public.overview.home',
  'public.overview.cities',
  'public.overview.zero-fee',
  'public.hotels.overview',
  'public.hotels.demo',
  'public.agencies.overview',
  'public.security.architecture',
  'public.security.audit',
  'public.pricing.overview',
]);
test('GM25 35 canonical destinations: promoted cohort wired through Batch 8, never falsely verified', () => {
  assert.equal(GM25_CATALOG.length, 35);
  assert.equal(new Set(GM25_CATALOG.map((entry) => entry.id)).size, 35);
  const dests = NAVIGATION_MANIFEST.flatMap((module) => module.destinations);
  const promoted = new Set(['worker.earnings.statements', 'worker.earnings.zero-fee', 'buyer.compliance.records', 'buyer.compliance.muster-archive', 'worker.scan.offline-queue', 'worker.scan.receipts', 'worker.scan.history', 'worker.scan.fallback', 'buyer.approvals.pending-reports', 'buyer.home.shift-feed', 'buyer.home.today-shifts', 'agency.dispatch.board', 'agency.dispatch.reports', 'agency.dispatch.transport', 'buyer.gate.checkouts', 'buyer.gate.supervisor-pad', 'admin.approvals.inbox', 'worker.schedule.offers']);
  assert.equal(GM25_CATALOG.filter((entry) => promoted.has(entry.id)).length, 18);
  for (const entry of GM25_CATALOG) {
    const dest = dests.find((item) => item.id === entry.id);
    assert.ok(dest, entry.id);
    assert.equal(dest.surface, entry.surface);
    assert.equal(
      dest.deliveryStatus,
      promoted.has(entry.id) ? 'WIRED' : GM25_STATIC_COPY_IDS.has(entry.id) ? 'STATIC_LOCAL' : 'INTEGRATION_PENDING'
    );
    if (promoted.has(entry.id)) assert.equal(dest.legacyTabId, entry.id);
    assert.equal(dest.verificationStatus, 'UNVERIFIED');
  }
  const counts = getManifestCounts();
  assert.equal(counts.byDelivery.WIRED, 204);
  assert.equal(counts.byDelivery.INTEGRATION_PENDING, 8);
  assert.equal(counts.byDelivery.NOT_AVAILABLE, 43);
  assert.equal(counts.byDelivery.STATIC_LOCAL, 33); // 26 before Batch 13 (worker.trust.conduct, worker.appeals.rights promoted)
});


test('Batch 1: exactly 32 role-scoped lazy rail mounts with exact initial destination and no false VERIFIED', () => {
  const candidates = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'engineering/blueprints/batch1-candidates.json'), 'utf8')).candidates as Array<{
    destinationId: string; surface: AppSurface; panel: string; panelFile: string;
  }>;
  const shell = fs.readFileSync(path.join(process.cwd(), 'src/views/ProductShellView.tsx'), 'utf8');
  const mountBlock = shell.split('const BATCH1_MOUNTS = ')[1].split(']);')[0];
  const rows = [...mountBlock.matchAll(/\['([^']+)', \{ role: '([^']+)', render: .*?<Lazy(\w+) (.*?) \/> \}\],/g)];
  assert.equal(candidates.length, 32);
  assert.equal(rows.length, 32);
  assert.equal(new Set(rows.map((row) => row[1])).size, 32);
  const roles = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'] as const;
  assert.deepEqual(roles.map((role) => rows.filter((row) => row[2] === role).length), [7, 12, 10, 3, 0]);
  const directDestinationPanels = new Set(['V4AdminDisputeDeskPanel', 'V4BuyerSettingsOpsPanel', 'V4BuyerVenueOpsPanel']);
  for (const candidate of candidates) {
    const { destinationId: id, surface, panel, panelFile } = candidate;
    const row = rows.find((r) => r[1] === id);
    assert.ok(row, id);
    assert.equal(row[2], surface);
    assert.equal(row[3], panel);
    assert.ok(shell.includes(`lazy(() => import('../components/${panel}'))`));
    assert.ok(fs.existsSync(path.join(process.cwd(), panelFile)));
    if (directDestinationPanels.has(panel)) {
      assert.ok(row[4].includes(`activeDestinationId="${id}"`), id);
      assert.ok(row[4].includes('user={user}'), id);
      assert.ok(row[4].includes('onSessionExpired={onSessionExpired}'), id);
      if (surface === 'BUYER') assert.ok(row[4].includes('propertyId={user.propertyId ?? null}'), id);
    } else {
      const initialTab = panel === 'V4AgencySettingsOpsPanel' && id.startsWith('agency.disputes.')
        ? id.slice('agency.'.length)
        : id.split('.').at(-1);
      assert.ok(row[4].includes(`initialTab="${initialTab}"`), id);
      assert.ok(row[4].includes('authUser={user}'), id);
      assert.ok(row[4].includes('authToken={token}'), id);
      assert.ok(row[4].includes('onCurrentSessionRevoked={onCurrentSessionRevoked}'), id);
    }
    const dest = NAVIGATION_MODULES_BY_SURFACE[surface].flatMap((mod) => mod.destinations).find((d) => d.id === id);
    assert.ok(dest, id);
    assert.equal(dest.deliveryStatus, 'WIRED', id);
    assert.equal(dest.capabilityStatus, 'API_READY', id);
    assert.equal(dest.verificationStatus, 'UNVERIFIED', id);
    assert.equal(dest.legacyTabId, id);
    assert.equal((dest as ManifestDestination).evidenceRef, undefined);
    for (const role of roles) {
      assert.equal(getVisibleRailModules(role).flatMap((m) => m.destinations).some((d) => d.id === id), role === surface, id);
      assert.equal(getCommandPaletteDestinations(role).some((d) => d.id === id), role === surface, id);
      assert.equal(resolveLegacyTabToDestinationId(role, id), role === surface ? id : null, id);
    }
  }
  assert.ok(shell.includes('dest.legacyTabId === dest.id && BATCH1_MOUNTS.get(dest.id)?.role === user.role'));
  assert.ok(shell.includes('batch1Mount && batch1Mount.role === user.role'));
  assert.ok(shell.includes('batch1RailItems.some((item) => item.id === effectiveNavId)'));
  assert.ok(shell.includes('hideErrorDetail'));
  assert.ok(shell.includes('data-testid="batch1-live-destination"'));
  assert.ok(shell.includes('standalone && batch1RailItems.length > 0'));
});

test('Batch 2: exactly 14 role-scoped lazy rail mounts with exact initial destination and no false VERIFIED', () => {
  const candidates = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'engineering/blueprints/batch2-candidates.json'), 'utf8')).candidates as Array<{
    destinationId: string; surface: AppSurface; panel: string; panelFile: string;
  }>;
  const shell = fs.readFileSync(path.join(process.cwd(), 'src/views/ProductShellView.tsx'), 'utf8');
  const mountBlock = shell.split('const BATCH2_MOUNTS = ')[1].split(']);')[0];
  const rows = [...mountBlock.matchAll(/\['([^']+)', \{ role: '([^']+)', render: .*?<Lazy(\w+) (.*?) \/> \}\],/g)];
  assert.equal(candidates.length, 14);
  assert.equal(rows.length, 14);
  assert.equal(new Set(rows.map((row) => row[1])).size, 14);
  const roles = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'] as const;
  assert.deepEqual(roles.map((role) => rows.filter((row) => row[2] === role).length), [4, 6, 4, 0, 0]);
  const directDestinationPanels = new Set(['V4AdminCommandPanel', 'V4BuyerHomeOpsPanel']);
  for (const candidate of candidates) {
    const { destinationId: id, surface, panel, panelFile } = candidate;
    const row = rows.find((r) => r[1] === id);
    assert.ok(row, id);
    assert.equal(row[2], surface);
    assert.equal(row[3], panel);
    if (panel === 'V4BuyerHomeOpsPanel') assert.ok(row[4].includes('allowedTabs={BATCH2_BUYER_HOME_TABS}'), id);
    if (panel === 'V4ExtBuyerApprovalsPanel') assert.ok(row[4].includes('allowedTabs={BATCH2_BUYER_APPROVAL_TABS}'), id);
    assert.ok(shell.includes(`lazy(() => import('../components/${panel}'))`));
    assert.ok(fs.existsSync(path.join(process.cwd(), panelFile)));
    if (directDestinationPanels.has(panel)) {
      assert.ok(row[4].includes(`activeDestinationId="${id}"`), id);
      assert.ok(row[4].includes('user={user}'), id);
      assert.ok(row[4].includes('onSessionExpired={onSessionExpired}'), id);
      if (surface === 'BUYER') assert.ok(row[4].includes('propertyId={user.propertyId ?? null}'), id);
    } else {
      const initialTab = id.split('.').at(-1);
      assert.ok(row[4].includes(`initialTab="${initialTab}"`), id);
      assert.ok(row[4].includes('authUser={user}'), id);
      assert.ok(row[4].includes('authToken={token}'), id);
      assert.ok(row[4].includes('onCurrentSessionRevoked={onCurrentSessionRevoked}'), id);
    }
    const dest = NAVIGATION_MODULES_BY_SURFACE[surface].flatMap((mod) => mod.destinations).find((d) => d.id === id);
    assert.ok(dest, id);
    assert.equal(dest.deliveryStatus, 'WIRED', id);
    assert.equal(dest.capabilityStatus, 'API_READY', id);
    assert.equal(dest.verificationStatus, 'UNVERIFIED', id);
    assert.equal(dest.legacyTabId, id);
    assert.equal((dest as ManifestDestination).evidenceRef, undefined);
    for (const role of roles) {
      assert.equal(getVisibleRailModules(role).flatMap((m) => m.destinations).some((d) => d.id === id), role === surface, id);
      assert.equal(getCommandPaletteDestinations(role).some((d) => d.id === id), role === surface, id);
      assert.equal(resolveLegacyTabToDestinationId(role, id), role === surface ? id : null, id);
    }
  }
  assert.ok(shell.includes('dest.legacyTabId === dest.id && BATCH2_MOUNTS.get(dest.id)?.role === user.role'));
  assert.ok(shell.includes('batch2Mount && batch2Mount.role === user.role'));
  assert.ok(shell.includes('batch2RailItems.some((item) => item.id === effectiveNavId)'));
  assert.ok(shell.includes('hideErrorDetail'));
  assert.ok(shell.includes('data-testid="batch2-live-destination"'));
  const batch3Candidates = JSON.parse(fs.readFileSync('engineering/blueprints/batch3-candidates.json', 'utf8')).candidates as typeof candidates;
  const combined = [...candidates, ...batch3Candidates];
  const homeTabs = shell.split('const BATCH2_BUYER_HOME_TABS = [')[1].split('] as const')[0];
  const approvalTabs = shell.split('const BATCH2_BUYER_APPROVAL_TABS = [')[1].split('] as const')[0];
  assert.deepEqual([...homeTabs.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort(), combined.filter((c) => c.panel === 'V4BuyerHomeOpsPanel').map((c) => c.destinationId).sort());
  assert.deepEqual([...approvalTabs.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort(), combined.filter((c) => c.panel === 'V4ExtBuyerApprovalsPanel').map((c) => c.destinationId.split('.').at(-1)).sort());
  assert.ok(fs.readFileSync('src/components/V4BuyerHomeOpsPanel.tsx', 'utf8').includes('allowedTabs.map((dest)'));
  assert.ok(fs.readFileSync('src/components/V4ExtBuyerApprovalsPanel.tsx', 'utf8').includes('DEST_ENTRIES.filter((entry) => !allowedTabs || allowedTabs.includes('));
  for (const id of ['buyer.home.quick-rebook', 'buyer.approvals.early-release', 'buyer.approvals.break-rules', 'buyer.approvals.headcount-edits']) {
    assert.equal(getVisibleRailModules('BUYER').flatMap((m) => m.destinations).some((d) => d.id === id), true, id);
  }
  assert.ok(shell.includes('...batch1RailItems, ...batch2RailItems'));
  assert.ok(shell.includes('[&_button]:min-h-11 [&_button]:min-w-11'));
  assert.ok(shell.includes('overflow-x-auto [overflow-wrap:anywhere]'));
  const proof = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'engineering/blueprints/batch2-proof-results.json'), 'utf8'));
  assert.equal(proof.pass, 14);
  assert.equal(proof.fail, 0);
  assert.equal(proof.vacuousIsolation, 0);
  assert.equal(proof.failedReadback, 0);
  assert.deepEqual(proof.results.map((r: {destinationId: string}) => r.destinationId).sort(), candidates.map((r) => r.destinationId).sort());
  for (const result of proof.results) {
    assert.equal(result.verdict, 'PASS');
    assert.equal(result.markerFoundA, true);
    assert.equal(result.markerFoundB, true);
  }
});

test('Batch 2: each real React panel renders the exact selected tab and no unpromoted sibling tabs (SSR only)', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { V4AdminCommandPanel } = await import('../components/V4AdminCommandPanel');
  const { V4BuyerHomeOpsPanel } = await import('../components/V4BuyerHomeOpsPanel');
  const { V4ExtBuyerApprovalsPanel } = await import('../components/V4ExtBuyerApprovalsPanel');
  const { V4AgencyHomeOpsPanel } = await import('../components/V4AgencyHomeOpsPanel');
  const candidates = JSON.parse(fs.readFileSync('engineering/blueprints/batch2-candidates.json', 'utf8')).candidates as Array<{
    destinationId: string; surface: 'ADMIN' | 'BUYER' | 'AGENCY'; panel: string;
  }>;
  const expectedLabels: Record<string, string> = {
    'admin.command.broadcasts': 'Broadcasts',
    'admin.command.city-board': 'City Pulse',
    'admin.command.handover': 'Shift Handover',
    'admin.command.sla-timers': 'SLA Watchlist',
    'agency.home.check-in-live': 'Live Arrival Pulse',
    'agency.home.handover': 'Desk Handover',
    'agency.home.notifications': 'Dispatch Feed',
    'agency.home.urgent-fill': 'Urgent Gaps',
    'buyer.approvals.history': 'Decision History',
    'buyer.approvals.pending-reports': 'Shift Reports',
    'buyer.home.alerts': 'Property Alerts',
    'buyer.home.contacts': 'Duty Contacts',
    'buyer.home.shift-feed': 'Activity Timeline',
    'buyer.home.today-shifts': 'Today’s Shifts',
    'buyer.home.quick-rebook': 'Quick Rebook',
    'buyer.approvals.break-rules': 'Break Rules',
    'buyer.approvals.early-release': 'Early Release',
    'buyer.approvals.headcount-edits': 'Headcount Edits',
  };
  assert.equal(candidates.length, 14);
  const combined = [...candidates, ...JSON.parse(fs.readFileSync('engineering/blueprints/batch3-candidates.json', 'utf8')).candidates as typeof candidates];
  for (const candidate of candidates) {
    const { destinationId: id, surface: role, panel } = candidate;
    const user = { sub: 'test-user', tenantId: 'test-tenant', role, displayName: 'Test user', propertyId: 'test-property' };
    const tab = id.split('.').at(-1);
    let markup: string;
    if (panel === 'V4AdminCommandPanel') {
      markup = renderToStaticMarkup(createElement(V4AdminCommandPanel, { user, activeDestinationId: id }));
    } else if (panel === 'V4BuyerHomeOpsPanel') {
      markup = renderToStaticMarkup(createElement(V4BuyerHomeOpsPanel, { user, activeDestinationId: id,
        allowedTabs: ['buyer.home.today-shifts', 'buyer.home.alerts', 'buyer.home.shift-feed', 'buyer.home.contacts', 'buyer.home.quick-rebook'] }));
    } else if (panel === 'V4ExtBuyerApprovalsPanel') {
      assert.ok(tab === 'history' || tab === 'pending-reports');
      markup = renderToStaticMarkup(createElement(V4ExtBuyerApprovalsPanel, { authUser: user, initialTab: tab,
        allowedTabs: ['pending-reports', 'history', 'break-rules', 'early-release', 'headcount-edits'] }));
    } else {
      assert.equal(panel, 'V4AgencyHomeOpsPanel');
      assert.ok(tab === 'urgent-fill' || tab === 'check-in-live' || tab === 'notifications' || tab === 'handover');
      markup = renderToStaticMarkup(createElement(V4AgencyHomeOpsPanel, { authUser: user, initialTab: tab }));
    }
    const tabs = [...markup.matchAll(/<button[^>]*role="tab"[^>]*>(.*?)<\/button>/gs)];
    const labels = tabs.map((match) => match[1].replace(/<[^>]*>/g, ''));
    const selected = tabs.filter((match) => match[0].includes('aria-selected="true"'));
    assert.equal(selected.length, 1, id);
    assert.equal(selected[0][1].replace(/<[^>]*>/g, ''), expectedLabels[id], id);
    assert.deepEqual(labels.sort(), combined.filter((c) => c.panel === panel).map((c) => expectedLabels[c.destinationId]).sort(), id);
  }
});

test('Batch 3: exactly 35 role-scoped lazy rail mounts with exact initial destination and no false VERIFIED', () => {
  const candidates = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'engineering/blueprints/batch3-candidates.json'), 'utf8')).candidates as Array<{
    destinationId: string; surface: AppSurface; panel: string; panelFile: string;
  }>;
  const shell = fs.readFileSync(path.join(process.cwd(), 'src/views/ProductShellView.tsx'), 'utf8');
  const mountBlock = shell.split('const BATCH3_MOUNTS = ')[1].split(']);')[0];
  const rows = [...mountBlock.matchAll(/\['([^']+)', \{ role: '([^']+)', render: .*?<Lazy(\w+) (.*?) \/> \}\],/g)];
  assert.equal(candidates.length, 35);
  assert.equal(rows.length, 35);
  assert.equal(new Set(rows.map((row) => row[1])).size, 35);
  const roles = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'] as const;
  assert.deepEqual(roles.map((role) => rows.filter((row) => row[2] === role).length), [6, 12, 17, 0, 0]);
  const directDestinationPanels = new Set(['V4BuyerBookingOpsPanel', 'V4BuyerHomeOpsPanel']);
  for (const candidate of candidates) {
    const { destinationId: id, surface, panel, panelFile } = candidate;
    const row = rows.find((r) => r[1] === id);
    assert.ok(row, id);
    assert.equal(row[2], surface);
    assert.equal(row[3], panel);
    if (panel === 'V4BuyerHomeOpsPanel') assert.ok(row[4].includes('allowedTabs={BATCH2_BUYER_HOME_TABS}'), id);
    if (panel === 'V4ExtBuyerApprovalsPanel') assert.ok(row[4].includes('allowedTabs={BATCH2_BUYER_APPROVAL_TABS}'), id);
    if (panel === 'V4ExtAdminApprovalsPanel') assert.ok(row[4].includes('allowedTabs={BATCH3_ADMIN_APPROVAL_TABS}'), id);
    if (panel === 'V4ExtAdminCompliancePanel') assert.ok(row[4].includes('allowedTabs={BATCH3_ADMIN_COMPLIANCE_TABS}'), id);
    if (panel === 'V4ExtAgencyCompliancePanel') assert.ok(row[4].includes('allowedTabs={BATCH3_AGENCY_COMPLIANCE_TABS}'), id);
    if (panel === 'V4AgencyOnboardingOpsPanel') assert.ok(row[4].includes('allowedTabs={BATCH3_AGENCY_ONBOARDING_TABS}'), id);
    assert.ok(shell.includes(`lazy(() => import('../components/${panel}'))`));
    assert.ok(fs.existsSync(path.join(process.cwd(), panelFile)));
    if (directDestinationPanels.has(panel)) {
      assert.ok(row[4].includes(`activeDestinationId="${id}"`), id);
      assert.ok(row[4].includes('user={user}'), id);
      assert.ok(row[4].includes('onSessionExpired={onSessionExpired}'), id);
      if (surface === 'BUYER') assert.ok(row[4].includes('propertyId={user.propertyId ?? null}'), id);
    } else {
      const initialTab = id.split('.').at(-1);
      assert.ok(row[4].includes(`initialTab="${initialTab}"`), id);
      assert.ok(row[4].includes('authUser={user}'), id);
      assert.ok(row[4].includes('authToken={token}'), id);
      assert.ok(row[4].includes('onCurrentSessionRevoked={onCurrentSessionRevoked}'), id);
    }
    const dest = NAVIGATION_MODULES_BY_SURFACE[surface].flatMap((mod) => mod.destinations).find((d) => d.id === id);
    assert.ok(dest, id);
    assert.equal(dest.deliveryStatus, 'WIRED', id);
    assert.equal(dest.capabilityStatus, 'API_READY', id);
    assert.equal(dest.verificationStatus, 'UNVERIFIED', id);
    assert.equal(dest.legacyTabId, id);
    assert.equal((dest as ManifestDestination).evidenceRef, undefined);
    for (const role of roles) {
      assert.equal(getVisibleRailModules(role).flatMap((m) => m.destinations).some((d) => d.id === id), role === surface, id);
      assert.equal(getCommandPaletteDestinations(role).some((d) => d.id === id), role === surface, id);
      assert.equal(resolveLegacyTabToDestinationId(role, id), role === surface ? id : null, id);
    }
  }
  assert.ok(shell.includes('dest.legacyTabId === dest.id && BATCH3_MOUNTS.get(dest.id)?.role === user.role'));
  assert.ok(shell.includes('batch3Mount && batch3Mount.role === user.role'));
  assert.ok(shell.includes('batch3RailItems.some((item) => item.id === effectiveNavId)'));
  assert.ok(shell.includes('hideErrorDetail'));
  assert.ok(shell.includes('data-testid="batch3-live-destination"'));
  assert.ok(shell.includes('...batch1RailItems, ...batch2RailItems, ...batch3RailItems'));
  const batch3Block = shell.split('data-testid="batch3-live-destination"')[1].split('          )}')[0];
  assert.ok(batch3Block.includes('LazyDestinationErrorBoundary'));
  assert.ok(batch3Block.includes('Suspense fallback={<LoadingSkeleton'));
  assert.ok(batch3Block.includes('hideErrorDetail'));
  assert.ok(batch3Block.includes('batch3Mount.render'));
  for (const id of ['admin.approvals.payout-releases', 'admin.compliance.retention', 'admin.compliance.vendor-docs',
    'agency.onboarding.bank', 'agency.onboarding.go-live', 'agency.vault.licences', 'agency.vault.pf-esic', 'agency.vault.insurance']) {
    const dest = NAVIGATION_MANIFEST.flatMap((m) => m.destinations).find((d) => d.id === id);
    assert.ok(dest && dest.deliveryStatus !== 'WIRED', id);
  }
  // Preserve the dynamic Wave C deep-link for both pending and now-WIRED registry rows.
  assert.ok(shell.includes("import('../navigation/waveC/registry').then(({ getWaveCContract }) => {"));
  assert.ok(shell.includes('if (!contract || contract.surface !== user.role) return;'));
  assert.ok(shell.includes('setSelectedPendingDest(wiredDest);'));
  assert.ok(shell.includes("if (!cancelled) setApiError({ status: 0, code: 'WAVE_C_VIEW_LOAD_FAILED', message: t('shell.error.failedToLoad') });"));
  assert.ok(shell.includes("return <ErrorBanner message={t('shell.error.failedToLoad')} />;"));
  assert.ok(shell.includes('permitted = getWaveCContract(requested)?.surface === meRes.data.role;'));
  assert.ok(shell.includes('[&_button]:min-h-11 [&_button]:min-w-11'));
  assert.ok(shell.includes('overflow-x-auto [overflow-wrap:anywhere]'));
  const proof = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'engineering/blueprints/batch3-proof-results.json'), 'utf8'));
  assert.equal(proof.pass, 35);
  assert.equal(proof.fail, 0);
  assert.equal(proof.vacuousIsolation, 0);
  assert.equal(proof.failedReadback, 0);
  assert.deepEqual(proof.results.map((r: {destinationId: string}) => r.destinationId).sort(), candidates.map((r) => r.destinationId).sort());
  for (const result of proof.results) {
    assert.equal(result.verdict, 'PASS');
    assert.equal(result.markerFoundA, true);
    assert.equal(result.markerFoundB, true);
  }
});

test('Batch 3: all 35 real React panels render the exact selected tab, with only proven sibling tabs (SSR only)', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  type Candidate = { destinationId: string; surface: 'ADMIN' | 'BUYER' | 'AGENCY'; panel: string };
  const cohorts = [1, 2, 3].map((n) => JSON.parse(fs.readFileSync(`engineering/blueprints/batch${n}-candidates.json`, 'utf8')).candidates as Candidate[]);
  const candidates = cohorts[2];
  const allCandidates = cohorts.flat();
  const allowed: Record<string, readonly string[]> = {
    V4BuyerHomeOpsPanel: ['buyer.home.today-shifts', 'buyer.home.alerts', 'buyer.home.shift-feed', 'buyer.home.contacts', 'buyer.home.quick-rebook'],
    V4ExtBuyerApprovalsPanel: ['pending-reports', 'history', 'break-rules', 'early-release', 'headcount-edits'],
    V4ExtAdminApprovalsPanel: ['credit-limits', 'rate-cards', 'waivers'],
    V4ExtAdminCompliancePanel: ['certifications', 'grievance-log'],
    V4ExtAgencyCompliancePanel: ['gst', 'kyb'],
    V4AgencyOnboardingOpsPanel: ['agreements', 'service-cities', 'audits'],
  };
  const expectedLabels: Record<string, string> = {
    'admin.approvals.credit-limits': 'Credit Limits',
    'admin.approvals.rate-cards': 'Rate Cards',
    'admin.approvals.waivers': 'Fee Waivers',
    'admin.compliance.certifications': 'Certifications',
    'admin.compliance.grievance-log': 'Grievance Log',
    'admin.team-leads.briefings': 'Briefing Checklists',
    'admin.team-leads.escalations': 'Field Escalations',
    'agency.crew.attendance-log': 'Attendance History',
    'agency.crew.availability': 'Availability Grid',
    'agency.crew.directory': 'Crew Directory',
    'agency.crew.skills': 'Role Skill Tags',
    'agency.crew.training': 'Grooming &amp; Safety',
    'agency.dispatch.board': 'Dispatch Board',
    'agency.dispatch.reports': 'Submit Shift Report',
    'agency.dispatch.transport': 'Reporting Logistics',
    'agency.jobs.history': 'Completed Shifts',
    'agency.jobs.open-bids': 'Open Shift Bids',
    'agency.leads.checklists': 'Pre-Shift Checklists',
    'agency.leads.communications': 'Briefing Notices',
    'agency.onboarding.agreements': 'Platform Terms',
    'agency.onboarding.kyb': 'Business KYB',
    'agency.onboarding.service-cities': 'Operating Cities',
    'agency.vault.audits': 'Audit Findings',
    'agency.vault.gst': 'GST Compliance',
    'agency.settings.profile': 'Agency Profile',
    'agency.settings.team': 'Dispatcher Access',
    'agency.settings.notifications': 'Alert Rules',
    'agency.settings.templates': 'Roster Templates',
    'agency.settings.privacy': 'Data Handling',
    'agency.disputes.evidence': 'Evidence Submissions',
    'agency.disputes.sla': 'Response Timers',
    'agency.disputes.splits': 'Recovery Splits',
    'agency.disputes.history': 'Closed Case Log',
    'buyer.approvals.break-rules': 'Break Rules',
    'buyer.approvals.early-release': 'Early Release',
    'buyer.approvals.headcount-edits': 'Headcount Edits',
    'buyer.approvals.history': 'Decision History',
    'buyer.approvals.pending-reports': 'Shift Reports',
    'buyer.bookings.drafts': 'Saved Drafts',
    'buyer.bookings.quotes': 'Quote Comparison',
    'buyer.bookings.templates': 'Event Templates',
    'buyer.gate.checkouts': 'Checkout Queue',
    'buyer.gate.supervisor-pad': 'Supervisor Sign-Off',
    'buyer.gate.uniform-check': 'Grooming Check',
    'buyer.home.quick-rebook': 'Quick Rebook',
    'buyer.home.today-shifts': 'Today’s Shifts',
    'buyer.home.alerts': 'Property Alerts',
    'buyer.home.shift-feed': 'Activity Timeline',
    'buyer.home.contacts': 'Duty Contacts',
    'buyer.leads.briefing-notes': 'Briefing Notes',
    'buyer.agencies.agreements': 'Rate Agreements',
    'buyer.agencies.preferences': 'Routing Preferences',
    'buyer.agencies.restrictions': 'Blocklist &amp; Holds',
  };
  const shell = fs.readFileSync('src/views/ProductShellView.tsx', 'utf8');
  const constants: Record<string, string> = {
    V4BuyerHomeOpsPanel: 'BATCH2_BUYER_HOME_TABS',
    V4ExtBuyerApprovalsPanel: 'BATCH2_BUYER_APPROVAL_TABS',
    V4ExtAdminApprovalsPanel: 'BATCH3_ADMIN_APPROVAL_TABS',
    V4ExtAdminCompliancePanel: 'BATCH3_ADMIN_COMPLIANCE_TABS',
    V4ExtAgencyCompliancePanel: 'BATCH3_AGENCY_COMPLIANCE_TABS',
    V4AgencyOnboardingOpsPanel: 'BATCH3_AGENCY_ONBOARDING_TABS',
  };
  for (const [panel, constant] of Object.entries(constants)) {
    const block = shell.split(`const ${constant} = [`)[1].split('] as const')[0];
    assert.deepEqual([...block.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort(), [...allowed[panel]].sort(), constant);
  }
  assert.equal(candidates.length, 35);
  for (const candidate of candidates) {
    const { destinationId: id, surface: role, panel } = candidate;
    const user = { sub: 'test-user', tenantId: 'test-tenant', role, displayName: 'Test user', propertyId: 'test-property' };
    const { [panel]: Component } = await import(`../components/${panel}`);
    assert.equal(typeof Component, 'function', id);
    const props = panel === 'V4BuyerHomeOpsPanel' || panel === 'V4BuyerBookingOpsPanel'
      ? { user, activeDestinationId: id, propertyId: user.propertyId }
      : { authUser: user, initialTab: id.split('.').at(-1) };
    const markup = renderToStaticMarkup(createElement(Component, { ...props, ...(allowed[panel] ? { allowedTabs: allowed[panel] } : {}) }));
    const tabs = [...markup.matchAll(/<button[^>]*role="tab"[^>]*>(.*?)<\/button>/gs)];
    const labels = tabs.map((match) => match[1].replace(/<[^>]*>/g, ''));
    const selected = tabs.filter((match) => match[0].includes('aria-selected="true"'));
    assert.equal(selected.length, 1, id);
    assert.equal(selected[0][1].replace(/<[^>]*>/g, ''), expectedLabels[id], id);
    const expected = allCandidates.filter((c) => c.panel === panel).map((c) => expectedLabels[c.destinationId]);
    assert.ok(expected.every(Boolean), id);
    assert.deepEqual(labels.sort(), expected.sort(), id);
  }
});
