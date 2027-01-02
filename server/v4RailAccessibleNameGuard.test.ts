/**
 * [V4-RAN] Rail accessible-name guard — the root cause behind CI #596 `postgres16` Step 17.
 *
 * `e2e/verify-core15.pg16.spec.ts:204` timed out with
 *   waiting for locator('aside[aria-label="Live workspace navigation"]')
 *             .getByRole('button', { name: 'Bookings', exact: true })
 * immediately after `signInViaUi(page, '/agency', ...)`. The AGENCY rail item was NOT missing, duplicated,
 * collapsed behind a group, renamed by a manifest edit, or detached: `getVisibleRailModules('AGENCY')` yields
 * exactly one row with `legacyTabId === 'bookings'` (`agency.jobs.list`, label 'Bookings', group 'Dispatch'), and
 * rail groups default to expanded (`collapsedGroups` starts as `{}`). The real defect lived in
 * `src/ui/AppShellRail.tsx`: the count badge was a plain descendant `<span>{badgeText}</span>` inside the button,
 * and a button takes its accessible name from its contents — so once live data made `badgeCount > 0` the name
 * became "Bookings 5" and the exact-name lookup resolved to zero elements. That is precisely why only the pg16
 * job caught it: the frontend-only `e2e` job has no `/api`, so `bookingsTotal` stays 0, `showCount` is false and
 * no badge renders. `ProductShellView.tsx` sets `badgeCount: bookingsTotal` for ADMIN (`:2312`), AGENCY
 * (`:2364`), BUYER (`:2414`) and the dock (`:2446`), so every populated surface was exposed.
 *
 * `src/ui/MobileBottomDock.tsx` already had this right — its badge sits under an `aria-hidden` icon wrapper — and
 * that is asserted here too so the mobile path cannot drift into the same defect.
 *
 * These tests render the real components with `react-dom/server` and assert on the emitted markup: the accessible
 * name is author-supplied and data-independent, the digits never reach it, and the count remains available to
 * assistive technology through `aria-describedby` on a sibling node (a descendant would be folded into the name).
 * Nothing here relaxes the spec: `verify-core15.pg16.spec.ts` keeps `exact: true`, because a name that changes
 * with the data is the product bug, not a test problem.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppShellRail, type AppShellRailItem } from '../src/ui/AppShellRail.tsx';
import { MobileBottomDock, type MobileBottomDockItem } from '../src/ui/MobileBottomDock.tsx';

const ICON = React.createElement('svg', { 'data-icon': 'clipboard' });

function railMarkup(items: AppShellRailItem[], activeId: string, collapsed = false): string {
  return renderToStaticMarkup(
    React.createElement(AppShellRail, {
      items,
      activeId,
      onSelect: () => {},
      ariaLabel: 'Live workspace navigation',
      collapsible: true,
      roleLabel: 'AGENCY Workspace',
      ...(collapsed ? { defaultCollapsed: true } : {}),
    } as React.ComponentProps<typeof AppShellRail>)
  );
}

function dockMarkup(items: MobileBottomDockItem[], activeId: string): string {
  return renderToStaticMarkup(
    React.createElement(MobileBottomDock, {
      items,
      activeId,
      onSelect: () => {},
      ariaLabel: 'Mobile workspace navigation',
    } as React.ComponentProps<typeof MobileBottomDock>)
  );
}

/** Every `<button ...>` opening tag, in document order. */
function buttonTags(html: string): string[] {
  return [...html.matchAll(/<button\b[^>]*>/g)].map((m) => m[0]);
}

/**
 * `renderToStaticMarkup` escapes entities and a browser unescapes them before accname runs, so the helpers must
 * too - otherwise 'Roster & QR Gate' arrives as 'Roster &amp; QR Gate' and looks like a missing item.
 */
function unescapeHtml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&');
}

/** The attribute value, or undefined. */
function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return m ? unescapeHtml(m[1]) : undefined;
}

/** The whole element (open tag through its matching close tag) for the first button whose open tag is `tag`. */
function elementOf(html: string, tag: string): string {
  const start = html.indexOf(tag);
  assert.notEqual(start, -1, 'element must exist in the rendered markup');
  // Buttons here never nest, so the first `</button>` after the open tag closes it.
  const end = html.indexOf('</button>', start);
  assert.notEqual(end, -1, 'button must be closed');
  return html.slice(start, end + '</button>'.length);
}

/**
 * Accessible name computed the way the accname algorithm (and Playwright) does: an author-supplied `aria-label`
 * wins outright; otherwise the name comes from the element's contents with tags stripped and whitespace
 * normalised.
 */
function accessibleName(html: string, tag: string): string {
  const label = attr(tag, 'aria-label');
  if (label !== undefined) return label;
  const inner = elementOf(html, tag)
    .replace(/^<button\b[^>]*>/, '')
    .replace(/<\/button>$/, '')
    // Accname step 2A: an aria-hidden subtree contributes nothing to the name. This is the rule that makes the
    // mobile dock correct today, and the reason the populated desktop rail needed an explicit aria-label.
    .replace(/<([a-z]+)\b[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/\1>/g, ' ');
  return unescapeHtml(inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).trim();
}

function findButtonByName(html: string, name: string): string | undefined {
  return buttonTags(html).find((tag) => accessibleName(html, tag) === name);
}

const POPULATED: AppShellRailItem[] = [
  { id: 'bookings', label: 'Bookings', group: 'Dispatch', icon: ICON, badgeCount: 5 },
  { id: 'detail', label: 'Roster & QR Gate', group: 'Dispatch', icon: ICON },
];
const EMPTY: AppShellRailItem[] = [
  { id: 'bookings', label: 'Bookings', group: 'Dispatch', icon: ICON, badgeCount: 0 },
  { id: 'detail', label: 'Roster & QR Gate', group: 'Dispatch', icon: ICON },
];

test('[V4-RAN-01] a badged rail item keeps an exact, data-independent accessible name', () => {
  const html = railMarkup(POPULATED, 'bookings');
  const tag = findButtonByName(html, 'Bookings');
  assert.ok(tag, 'the rail must expose a button named exactly "Bookings" while badgeCount is 5');
  assert.equal(attr(tag!, 'aria-label'), 'Bookings', 'the name must be author-supplied, not folded from contents');
  assert.equal(/Bookings 5/.test(html), false, 'the badge digits must never join the accessible name');
  const element = elementOf(html, tag!);
  const badgeSpan = /<span\b[^>]*>\s*5\s*<\/span>/.exec(element);
  assert.ok(badgeSpan, 'the badge must still be rendered for sighted users');
  assert.equal(attr(badgeSpan![0], 'aria-hidden'), 'true', 'the badge node must be aria-hidden');
});

test('[V4-RAN-02] the name is identical with and without data, which is what exact:true depends on', () => {
  const withData = railMarkup(POPULATED, 'bookings');
  const withoutData = railMarkup(EMPTY, 'bookings');
  const a = findButtonByName(withData, 'Bookings');
  const b = findButtonByName(withoutData, 'Bookings');
  assert.ok(a && b, 'both states must expose exactly one "Bookings" button');
  assert.equal(
    buttonTags(withData).filter((t) => accessibleName(withData, t) === 'Bookings').length,
    1,
    'a populated badge must not create a second, differently-named button for the same destination',
  );
  assert.equal(attr(a!, 'aria-label'), attr(b!, 'aria-label'), 'the accessible name must not depend on the count');
  // The count must also not leak into the name via aria-describedby expansion (describedby is a description,
  // not part of the name) - assert the name is still just the label.
  assert.equal(accessibleName(withData, a!), 'Bookings');
});

test('[V4-RAN-03] the count is still announced: aria-describedby points at a sibling, not a descendant', () => {
  const html = railMarkup(POPULATED, 'bookings');
  const tag = findButtonByName(html, 'Bookings')!;
  const describedBy = attr(tag, 'aria-describedby');
  assert.ok(describedBy, 'a badged item must expose its count to assistive technology');
  const description = new RegExp(`<span id="${describedBy}"[^>]*>([\\s\\S]*?)</span>`).exec(html);
  assert.ok(description, `the aria-describedby target '${describedBy}' must exist in the document`);
  assert.match(description![1], /5/, 'the description must carry the count');
  const openTagEnd = html.indexOf(tag) + tag.length;
  const closeTag = html.indexOf('</button>', openTagEnd);
  const descIndex = html.indexOf(`<span id="${describedBy}"`);
  assert.ok(descIndex > closeTag, 'the description must be a sibling AFTER the button; inside it, it would fold into the name');
  assert.ok(description![0].includes('sr-only'), 'the description must be visually hidden but announced');
  // Only badged items get a description; the plain item must not dangle a reference.
  const plain = findButtonByName(html, 'Roster & QR Gate');
  assert.ok(plain, 'the unbadged item must still render');
  assert.equal(attr(plain!, 'aria-describedby'), undefined, 'an item with no badge must not reference a missing node');
});

test('[V4-RAN-04] the collapsed (64px) rail keeps names, and the badge dot stays decorative', () => {
  const html = railMarkup(POPULATED, 'bookings', true);
  const tag = findButtonByName(html, 'Bookings');
  assert.ok(tag, 'the collapsed icon rail must still name the item "Bookings"');
  assert.equal(attr(tag!, 'aria-label'), 'Bookings');
  const element = elementOf(html, tag!);
  assert.equal(/>\s*5\s*</.test(element), false, 'collapsed mode shows a dot, never the digits');
  assert.equal((element.match(/aria-hidden="true"/g) ?? []).length >= 1, true, 'decorative collapsed nodes stay aria-hidden');
});

test('[V4-RAN-05] badgeLabel items keep a stable name too (not just numeric counts)', () => {
  const items: AppShellRailItem[] = [{ id: 'alerts', label: 'Alerts', group: 'Dispatch', icon: ICON, badgeLabel: 'NEW' }];
  const html = railMarkup(items, 'alerts');
  const tag = findButtonByName(html, 'Alerts');
  assert.ok(tag, 'a text-badged item must be findable by its label alone');
  const element = elementOf(html, tag!);
  assert.match(element, /NEW/);
  assert.equal(attr(tag, 'aria-label'), 'Alerts');
  assert.equal(/<span\b[^>]*>\s*NEW\s*<\/span>/.test(element) && element.includes('aria-hidden="true"'), true, 'the badgeLabel node must be aria-hidden');
});

test('[V4-RAN-06] wrapping items for the description did not break touch targets or rail structure', () => {
  const html = railMarkup(POPULATED, 'bookings');
  assert.match(html, /<aside aria-label="Live workspace navigation"/, 'the aside must carry the aria-label the specs query');
  assert.match(html, /<nav aria-label="Live workspace navigation"/, 'the nav must carry it too');
  const itemButtons = buttonTags(html).filter((t) => ['Bookings', 'Roster & QR Gate'].includes(attr(t, 'aria-label') ?? ''));
  assert.equal(itemButtons.length, 2, 'both destination buttons must render');
  for (const tag of itemButtons) {
    assert.ok(tag.includes('min-h-11'), `${attr(tag, 'aria-label')}: rail buttons must keep the 44px minimum height`);
  }
  assert.equal(
    buttonTags(html).filter((t) => (attr(t, 'aria-label') ?? '') === 'Bookings').length,
    1,
    'exactly one Bookings button: a fragment wrapper must not duplicate the item',
  );
  // Group headers exist and must not collide with destination names.
  assert.ok(findButtonByName(html, 'Dispatch'), 'the collapsible group header must still render');
});

test('[V4-RAN-07] MobileBottomDock keeps its count out of the accessible name (regression lock)', () => {
  const items: MobileBottomDockItem[] = [
    { id: 'bookings', label: 'Bookings', icon: ICON, badgeCount: 7 },
    { id: 'roster', label: 'QR Gate', icon: ICON },
  ];
  const html = dockMarkup(items, 'bookings');
  const tag = findButtonByName(html, 'Bookings');
  assert.ok(tag, 'the mobile dock must expose a button named exactly "Bookings" with a live count');
  const element = elementOf(html, tag!);
  assert.match(element, />7</, 'the count must remain visible');
  assert.ok(
    /aria-hidden="true"[^>]*>[\s\S]*>7</.test(element) || /<span[^>]*aria-hidden="true"/.test(element),
    'the count must live under the aria-hidden icon wrapper, never in the name',
  );
  assert.equal(/Bookings 7/.test(html), false, 'the dock name must not absorb the badge');
});

test('[V4-RAN-08] the shell still passes badgeCount for the live bookings total on every badged surface', () => {
  // The fix must not be achieved by deleting the badge: if the shell stopped passing the count, the a11y tests
  // above would all pass while the product lost the feature. Pin the four call sites by source text.
  const src = fs.readFileSync('src/views/ProductShellView.tsx', 'utf8');
  assert.equal((src.match(/badgeCount: bookingsTotal/g) ?? []).length, 4, 'four badgeCount: bookingsTotal call sites must remain');
  const rail = fs.readFileSync('src/ui/AppShellRail.tsx', 'utf8');
  assert.match(rail, /const showCount = typeof item\.badgeCount === 'number' && item\.badgeCount > 0;/, 'the badge must still be data-driven');
});
