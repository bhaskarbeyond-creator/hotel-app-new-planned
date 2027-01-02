/**
 * Real shell SSR + source-wiring contract; not a viewport/interaction or PG16 test.
 * The companion 375px Playwright assertions in v4Batch1WiredMount.spec.ts measure
 * the actual open drawer, focus and control geometry in Chromium.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProductShellView, type ProductShellViewProps } from '../views/ProductShellView';
import { I18nProvider } from '../i18n';
import { COOKIE_SESSION_MARKER, type ClientSessionUser } from '../domain/productApiClient';
import { MobileBottomDock } from '../ui/MobileBottomDock';
import { NAVIGATION_MODULES_BY_SURFACE } from './manifest';
import { getMobileDockItems, getVisibleRailModules, validateMobileDockItems } from './selectors';
import { getWorkerMobileSheetModules } from './workerMobileSheet';

const roles = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
const shell = readFileSync('src/views/ProductShellView.tsx', 'utf8');
const dockSource = readFileSync('src/ui/MobileBottomDock.tsx', 'utf8');

function attr(tag: string, key: string) {
  return new RegExp(`\\b${key}="([^"]*)"`).exec(tag)?.[1];
}

function navButtons(html: string, label: string) {
  const nav = new RegExp(`<nav aria-label="${label}"[^>]*>([\\s\\S]*?)<\\/nav>`).exec(html);
  assert.ok(nav, `missing real nav: ${label}`);
  return [...nav[1].matchAll(/<button\b[^>]*>/g)].map((match) => match[0]);
}

function renderShell(role: ClientSessionUser['role']) {
  const user: ClientSessionUser = {
    role, sub: 'synthetic-nav-user', tenantId: 'synthetic-nav-tenant',
    displayName: 'Navigation contract', propertyId: role === 'BUYER' ? 'synthetic-property' : null,
  };
  return renderToStaticMarkup(React.createElement(I18nProvider, {
    initialLang: 'en',
    children: React.createElement<ProductShellViewProps>(ProductShellView, {
      standalone: true, authToken: COOKIE_SESSION_MARKER, authUser: user,
    }),
  }));
}

for (const role of roles) {
  test(`[MOBILE-ALL-${role}] real shell binds every WIRED destination exactly once; role dock remains explicit`, () => {
    const html = renderShell(role);
    const rail = navButtons(html, 'Live workspace navigation').filter((tag) => attr(tag, 'data-nav-id'));
    const dock = navButtons(html, 'Mobile live workspace navigation');
    const railIds = rail.map((tag) => attr(tag, 'data-nav-id')!);
    const dockIds = dock.map((tag) => attr(tag, 'data-nav-id')!);
    const wired = NAVIGATION_MODULES_BY_SURFACE[role].flatMap((mod) => mod.destinations)
      .filter((dest) => dest.deliveryStatus === 'WIRED');
    assert.ok(wired.length > 4, 'non-vacuous manifest cohort');
    assert.deepEqual(getVisibleRailModules(role).flatMap((mod) => mod.destinations).map((dest) => dest.id),
      wired.map((dest) => dest.id));
    assert.equal(new Set(railIds).size, railIds.length, 'no duplicate shell targets');
    const targets = wired.map((dest) => {
      assert.equal(dest.capabilityStatus, 'API_READY', dest.id);
      assert.ok(dest.legacyTabId, `missing shell binding: ${dest.id}`);
      return dest.legacyTabId;
    });
    assert.equal(new Set(targets).size, targets.length, 'no two WIRED rows silently share one target');
    for (const id of targets) {
      const row = rail.find((tag) => attr(tag, 'data-nav-id') === id);
      assert.ok(row, `missing rendered shell target: ${role}/${id}`);
      assert.doesNotMatch(row, /\bdisabled(?:=|\s|>)/);
      assert.ok(attr(row, 'aria-label'), `unnamed rail target: ${id}`);
    }
    // Only ADMIN's pre-existing roadmap is allowed outside the live manifest.
    assert.deepEqual(railIds.filter((id) => !targets.includes(id)), role === 'ADMIN' ? ['roadmap-browser'] : []);
    const specs = getMobileDockItems(role);
    const primary = specs.filter((item) => !item.isMore);
    assert.equal(primary.length, 4);
    for (const item of primary) {
      assert.equal(item.surface, role);
      assert.equal(wired.find((dest) => dest.id === item.destinationId)?.legacyTabId, item.targetNavId);
      assert.ok(targets.includes(item.targetNavId));
    }
    assert.deepEqual(dockIds, [...primary.map((item) => item.targetNavId), role === 'WORKER' ? '__signout__' : '__more__']);
    assert.equal(dock.length, 5);
    for (const tag of dock) {
      assert.match(tag, /\bmin-h-11\b/);
      assert.match(tag, /\bmin-w-11\b/);
      assert.ok(attr(tag, 'aria-label'), 'dock accessible name');
      assert.doesNotMatch(tag, /\bdisabled(?:=|\s|>)/);
    }
    // The actual shell uses the complement of primaries for its overflow (source
    // wiring pinned below). WORKER uses the separate role-gated sheet instead.
    const overflow = targets.filter((id) => !dockIds.includes(id));
    assert.equal(overflow.length, wired.length - 4);
    if (role === 'WORKER') {
      assert.equal(specs.some((item) => item.isMore), false);
      assert.deepEqual(getWorkerMobileSheetModules(role, railIds.map((id) => ({ id })))
        .flatMap((mod) => mod.destinations).map((dest) => dest.targetNavId), targets);
      assert.match(html, /data-testid="worker-mobile-sheet-toggle"/);
      assert.ok(dock.every((tag) => attr(tag, 'aria-expanded') === undefined));
    } else {
      assert.equal(specs.filter((item) => item.isMore).length, 1);
      const more = dock.find((tag) => attr(tag, 'data-nav-id') === '__more__')!;
      assert.equal(attr(more, 'aria-label'), 'More');
      assert.equal(attr(more, 'aria-expanded'), 'false');
      const controls = attr(more, 'aria-controls');
      assert.ok(controls);
      assert.ok(html.includes(`id="${controls}"`), 'controlled container must exist while closed');
      assert.equal(attr(more, 'aria-current'), undefined);
      assert.doesNotMatch(html, /data-testid="worker-mobile-sheet-toggle"/);
      assert.deepEqual(getWorkerMobileSheetModules(role, railIds.map((id) => ({ id }))), []);
    }
    assert.doesNotMatch(html, /role="dialog" aria-label="More workspace sections"/, 'drawer starts closed');
  });
}

test('[MOBILE-ALL-05] shell uses actual rail complement, guarded More and same selection path below 1024px', () => {
  assert.match(shell, /const explicitDockSpec = standalone && user \? getMobileDockItems\(user\.role\) : \[\]/);
  assert.match(shell, /const railItemById = new Map\(railItems\.map/);
  assert.match(shell, /const matched = railItemById\.get\(spec\.targetNavId\)/);
  assert.match(shell, /const dockPrimaryIdSet = new Set\(dockPrimaryItems\.map\(\(item\) => item\.id\)\)/);
  assert.match(shell, /const dockOverflowItems = railItems\.filter\(\(item\) => !dockPrimaryIdSet\.has\(item\.id\)\)/);
  assert.match(shell, /explicitHasMore && dockOverflowItems\.length > 0/);
  assert.match(shell, /if \(id === '__more__'\) \{\s*if \(!hasOverflowDockItems\) return;/);
  assert.match(shell, /setActiveNavId\(id\)/);
  assert.match(shell, /const effectiveNavId\s*=\s*user && railItems\.some\(\(item\) => item\.id === activeNavId\)/);
  assert.match(shell, /hidden lg:flex sticky top-0/);
  assert.match(shell, /lg:hidden sticky bottom-0/);
  assert.match(shell, /moreDrawerOpen && hasOverflowDockItems && \(/);
  assert.match(shell, /dockOverflowItems\.map\(\(item\) => \{[\s\S]*?data-nav-id=\{item\.id\}[\s\S]*?disabled=\{item\.disabled\}[\s\S]*?aria-label=\{item\.label\}[\s\S]*?handleShellNavSelect\(item\.id\)/);
  assert.match(shell, /<MobileBottomDock\s+items=\{dockItems\}[\s\S]*?onSelect=\{handleShellNavSelect\}/);
  assert.throws(() => validateMobileDockItems('WORKER', [{
    id: 'forbidden-more', surface: 'WORKER', label: 'More', targetNavId: '__more__', isMore: true, order: 5,
  }]), /WORKER mobile dock must not include overflow item/);
});

test('[MOBILE-ALL-06] non-modal drawer focus contract, Escape, 44px minima and close paths', () => {
  const drawer = shell.slice(shell.indexOf('className="lg:hidden sticky bottom-0'),
    shell.indexOf('<MobileBottomDock', shell.indexOf('className="lg:hidden sticky bottom-0')));
  assert.ok(drawer.length > 0);
  assert.match(drawer, /event\.key === 'Escape'[\s\S]*?event\.preventDefault\(\)[\s\S]*?event\.stopPropagation\(\)[\s\S]*?closeMoreDrawer\(\)/);
  assert.match(drawer, /id=\{moreDrawerId\}/);
  assert.match(drawer, /role="dialog"\s+aria-label=\{t\('shell\.more\.ariaLabel'\)\}/);
  assert.doesNotMatch(drawer, /aria-modal="true"/, 'non-modal drawer must not claim background is inert');
  assert.match(drawer, /ref=\{moreCloseRef\}\s+onClick=\{closeMoreDrawer\}/);
  assert.match(drawer, /closeMoreDrawer\(\);\s*handleShellNavSelect\(item\.id\)/);
  assert.match(drawer, /setSelectedPendingDest\(dest\);\s*closeMoreDrawer\(\)/);
  assert.match(shell, /closeMoreDrawer = \(\) => \{\s*setMoreDrawerOpen\(false\);\s*moreTriggerRef\.current\?\.focus\(\)/);
  assert.match(shell, /if \(moreDrawerOpen && hasOverflowDockItems\) moreCloseRef\.current\?\.focus\(\)/);
  assert.match(shell, /if \(moreDrawerOpen\) closeMoreDrawer\(\);\s*else setMoreDrawerOpen\(true\)/);
  assert.match(shell, /window\.matchMedia\('\(min-width: 1024px\)'\)/);
  assert.match(shell, /ariaExpanded: moreDrawerOpen,\s*ariaControls: moreDrawerId,\s*buttonRef: moreTriggerRef/);
  assert.match(dockSource, /ref=\{item\.buttonRef\}/);
  const classes = [...drawer.matchAll(/<(?:button|summary)\b[\s\S]*?className=(?:\{`([^`]+)`\}|"([^"]+)")/g)];
  assert.equal(classes.length, 4, 'close, live row, native details summary, pending row');
  for (const match of classes) {
    const value = match[1] ?? match[2];
    assert.match(value, /\bmin-h-11\b/);
    assert.match(value, /\bmin-w-11\b/);
  }
  assert.doesNotMatch(drawer + dockSource, /dark:/);
});

test('[MOBILE-ALL-07] real expanded dock disclosure keeps stable name and badge description, not page state', () => {
  const html = renderToStaticMarkup(React.createElement(MobileBottomDock, {
    activeId: '__more__', onSelect: () => {},
    items: [{ id: '__more__', label: 'More', icon: null, badgeCount: 7, ariaExpanded: true, ariaControls: 'more-panel' }],
  }));
  const [more] = navButtons(html, 'Mobile bottom navigation');
  assert.equal(attr(more, 'aria-label'), 'More');
  assert.equal(attr(more, 'aria-expanded'), 'true');
  assert.equal(attr(more, 'aria-controls'), 'more-panel');
  assert.equal(attr(more, 'aria-current'), undefined);
  const desc = attr(more, 'aria-describedby');
  assert.ok(desc);
  assert.ok(html.includes(`</button><span id="${desc}" class="sr-only">Badge: 7</span>`));
  assert.match(html, /aria-hidden="true"[\s\S]*?>7<\/span>/);
});
