import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NAVIGATION_MODULES_BY_SURFACE } from './manifest';
import { getMobileDockItems, getVisibleRailModules, validateMobileDockItems } from './selectors';
import { getWorkerMobileSheetModules } from './workerMobileSheet';

const shell = readFileSync('src/views/ProductShellView.tsx', 'utf8');
const rail = readFileSync('src/ui/AppShellRail.tsx', 'utf8');
const sheet = readFileSync('src/components/WorkerMobileNavigationSheet.tsx', 'utf8');

// Read the actual shell binding declarations, not a hand-maintained copy
// of expected destination IDs. Browser tests below this contract validate
// the actual selected destination at runtime.
const legacy = shell.slice(
  shell.indexOf("{ id: 'my-shift', label: 'My Shift'"),
  shell.indexOf('...offlineNavItem,', shell.indexOf("{ id: 'my-shift', label: 'My Shift'")),
);
const legacyIds = [...legacy.matchAll(/\{ id: '([^']+)'/g)].map((match) => match[1]);
const batchIds = [
  ...[...shell.matchAll(/\['(worker\.[^']+)', \{ role: 'WORKER', render:/g)].map((match) => match[1]),
  ...[...shell.matchAll(/\['(worker\.[^']+)', 'WORKER'\]/g)].map((match) => match[1]),
];
const railItems = [...legacyIds, ...batchIds].map((id) => ({ id }));
const visible = getVisibleRailModules('WORKER');
const expected = NAVIGATION_MODULES_BY_SURFACE.WORKER.flatMap((mod) => mod.destinations)
  .filter((dest) => dest.deliveryStatus === 'WIRED');

test('[WORKER-SHEET-01] every WIRED canonical destination has one selectable real shell binding', () => {
  assert.ok(legacyIds.length > 0 && batchIds.length > 0, 'non-vacuous shell binding extraction');
  const modules = getWorkerMobileSheetModules('WORKER', railItems);
  const rows = modules.flatMap((mod) => mod.destinations);
  assert.ok(expected.length > getMobileDockItems('WORKER').length);
  assert.deepEqual(modules.map((mod) => mod.id), visible.map((mod) => mod.id));
  assert.deepEqual(rows.map((dest) => dest.id), expected.map((dest) => dest.id));
  assert.equal(new Set(rows.map((dest) => dest.targetNavId)).size, rows.length);
  for (const dest of expected) {
    assert.equal(dest.capabilityStatus, 'API_READY');
    assert.equal(rows.find((row) => row.id === dest.id)?.targetNavId, dest.legacyTabId);
    if (dest.legacyTabId === dest.id) assert.ok(batchIds.includes(dest.id), dest.id);
    else assert.ok(legacyIds.includes(dest.legacyTabId!), dest.id);
  }
  assert.match(shell, /const railItems = \[\.\.\.legacyRailItems, /);
  assert.match(shell, /dest\.legacyTabId === dest\.id && BATCH\d+_MOUNTS\.get\(dest\.id\)\?\.role === user\.role/);
  assert.match(shell, /const effectiveNavId\s*=\s*user && railItems\.some/);
  assert.match(shell, /\{isWorkerStandalone && \(\s*<WorkerMobileNavigationSheet[\s\S]*?railItems=\{railItems\}[\s\S]*?onSelect=\{handleShellNavSelect\}/);
  assert.match(sheet, /onSelect\(dest\.targetNavId\)/);
});

test('[WORKER-SHEET-02] fail closed for other roles, missing/disabled routes and pending destinations', () => {
  for (const surface of ['ADMIN', 'BUYER', 'AGENCY', 'PUBLIC', null, undefined] as const) {
    assert.deepEqual(getWorkerMobileSheetModules(surface, railItems), []);
  }
  assert.deepEqual(getWorkerMobileSheetModules('WORKER', []), []);
  assert.deepEqual(getWorkerMobileSheetModules('WORKER', railItems.map((item) => ({ ...item, disabled: true }))), []);
  const injected = [{ id: 'admin.command.overview' }, { id: 'worker.earnings.status' }, { id: '__more__' }];
  assert.deepEqual(getWorkerMobileSheetModules('WORKER', injected), []);
  assert.match(shell, /const isWorkerStandalone = Boolean\(standalone && user\?\.role === 'WORKER'\)/);
  assert.match(sheet, /if \(surface !== 'WORKER' \|\| modules\.length === 0\) return null/);
});

test('[WORKER-SHEET-03] BP-03 still rejects overflow; four primary targets unchanged', () => {
  const dock = getMobileDockItems('WORKER');
  assert.deepEqual(dock.map((item) => item.targetNavId), ['my-shift', 'scan-qr', 'earnings', 'trust-kyc']);
  assert.ok(dock.every((item) => !item.isMore));
  assert.throws(() => validateMobileDockItems('WORKER', [{
    id: 'bad-more', surface: 'WORKER', label: 'More', targetNavId: '__more__', isMore: true, order: 5,
  }]), /WORKER mobile dock must not include overflow item/);
  assert.match(shell, /if \(id === '__more__'\) \{\s*if \(!hasOverflowDockItems\) return;/);
  assert.doesNotMatch(sheet, /role="dialog"|__more__|dark:/);
});

test('[WORKER-SHEET-04] disclosure contract, 44px minima and existing utility vocabulary only', () => {
  assert.match(sheet, /className="lg:hidden /);
  assert.match(sheet, /aria-expanded=\{expanded\}/);
  assert.match(sheet, /aria-controls=\{panelId\}/);
  assert.match(sheet, /id=\{panelId\}/);
  assert.match(sheet, /hidden=\{!expanded\}/);
  assert.match(sheet, /event\.key === 'Escape'/);
  assert.match(sheet, /triggerRef\.current\?\.focus\(\)/);
  const buttons = [...sheet.matchAll(/<button\b([\s\S]*?)\n\s*>/g)];
  assert.equal(buttons.length, 2);
  for (const [, attributes] of buttons) {
    assert.match(attributes, /aria-label=/);
    assert.match(attributes, /\bmin-h-11\b/);
    assert.match(attributes, /\bmin-w-11\b/);
  }
  // All utility literals used by this component must occur as full tokens
  // in the two existing shell source files. This is NOT a gzip measurement.
  const baseline = new Set((shell + '\n' + rail).split(/[\s"'\x60]+/));
  const staticClasses = [...sheet.matchAll(/className="([^"]+)"/g)].map((match) => match[1]);
  const dynamicClasses = [...sheet.matchAll(/className=\{\x60([^\x60]+)\x60\}/g)].flatMap((match) => {
    const prefix = match[1].split('${')[0];
    return [prefix, ...[...match[1].matchAll(/'([^']+)'/g)].map((part) => part[1])];
  });
  assert.equal(staticClasses.length, 6);
  assert.equal(dynamicClasses.length, 3);
  for (const token of [...staticClasses, ...dynamicClasses].flatMap((value) => value.trim().split(/\s+/))) {
    assert.ok(baseline.has(token), `new Tailwind utility: ${token}`);
  }
});

test('[WORKER-SHEET-05] the real component SSR renders no controls for other roles', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { WorkerMobileNavigationSheet } = await import('../components/WorkerMobileNavigationSheet');
  const props = {
    railItems, activeNavId: 'my-shift', label: 'Primary navigation', onSelect: () => {},
  };
  for (const surface of ['ADMIN', 'BUYER', 'AGENCY', 'PUBLIC'] as const) {
    assert.equal(renderToStaticMarkup(createElement(WorkerMobileNavigationSheet, { ...props, surface })), '');
  }
  const html = renderToStaticMarkup(createElement(WorkerMobileNavigationSheet, { ...props, surface: 'WORKER' }));
  assert.match(html, /data-testid="worker-mobile-sheet-toggle"/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /data-testid="worker-mobile-sheet" hidden=""/);
  assert.doesNotMatch(html, /data-testid="worker-mobile-destination-/);
});
