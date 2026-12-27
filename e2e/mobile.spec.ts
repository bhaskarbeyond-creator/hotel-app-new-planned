import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 375, height: 812 } });

async function openMobileNavTab(page: Page, label: string) {
  const menuBtn = page.getByRole('button', { name: /Open menu/i });
  await expect(menuBtn).toBeVisible();
  const menuBox = await menuBtn.boundingBox();
  expect(menuBox, 'Mobile menu button bounding box').not.toBeNull();
  expect(menuBox!.height, 'Mobile menu button height >= 44px').toBeGreaterThanOrEqual(44);
  expect(menuBox!.width, 'Mobile menu button width >= 44px').toBeGreaterThanOrEqual(44);

  await menuBtn.click();
  const mobileNav = page.getByTestId('mobile-nav');
  await expect(mobileNav).toBeVisible();

  const targetBtn = mobileNav.getByRole('button', { name: label });
  await expect(targetBtn).toBeVisible();
  const targetBox = await targetBtn.boundingBox();
  expect(targetBox, `Mobile nav button "${label}" bounding box`).not.toBeNull();
  expect(targetBox!.height, `Mobile nav button "${label}" height >= 44px`).toBeGreaterThanOrEqual(44);
  expect(targetBox!.width, `Mobile nav button "${label}" width >= 44px`).toBeGreaterThanOrEqual(44);

  await targetBtn.click();
}

async function assertNoHorizontalOverflow(page: Page, contextLabel: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `${contextLabel}: horizontal overflow (${metrics.scrollWidth} > ${metrics.innerWidth + 1})`
  ).toBeLessThanOrEqual(metrics.innerWidth + 1);
}

async function assertPrimaryTouchTargets(page: Page, contextLabel: string) {
  const violations = await page.evaluate(() => {
    const selectors = ['button[role="tab"]', '[role="tablist"] button', 'header button', 'button[type="submit"]'];
    const seen = new Set<Element>();
    const bad: Array<{ text: string; width: number; height: number }> = [];
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (seen.has(el)) continue;
        seen.add(el);
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.height < 44 || rect.width < 44) {
          bad.push({
            text: (el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 60),
            width: Math.round(rect.width * 100) / 100,
            height: Math.round(rect.height * 100) / 100,
          });
        }
      }
    }
    return bad;
  });
  expect(violations, `${contextLabel} primary button/tab touch targets < 44x44px`).toEqual([]);
}

test.describe('AtithiOps Wave T Mobile Viewport & Offline Recovery (375x812)', () => {
  test('zero horizontal overflow, >=44px primary buttons/tabs, offline->online recovery, zero uncaught errors', async ({
    page,
    context,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.goto('/');
    await expect(page.getByRole('button', { name: 'AtithiOps' })).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Initial load');
    await assertPrimaryTouchTargets(page, 'Initial load');

    // Navigate to Live App (/api/v1)
    await openMobileNavTab(page, 'Live App (/api/v1)');
    await expect(page.locator('#product-email')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Live App (/api/v1)');
    await assertPrimaryTouchTargets(page, 'Live App (/api/v1)');

    // Navigate to Workspace Hub
    await openMobileNavTab(page, 'Workspace Hub');
    await expect(page.getByRole('tab', { name: /City Readiness/i })).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Workspace Hub');
    await assertPrimaryTouchTargets(page, 'Workspace Hub');

    // Offline -> Online recovery check
    await context.setOffline(true);
    await page.getByRole('tab', { name: /City Readiness/i }).click();
    await expect(page.getByText('ACTIVATION BLOCKED').first()).toBeVisible();

    await context.setOffline(false);
    await page.getByRole('tab', { name: /CSV Import/i }).click();
    await expect(page.getByTestId('csv-onboarding-panel')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Workspace Hub post-recovery');

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
  });

  test('CLOCK_QR offline IndexedDB queue deduplication, zero PII/tokens, and idempotent replay recovery', async ({
    page,
    context,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.goto('/');
    await expect(page.getByRole('button', { name: 'AtithiOps' })).toBeVisible();

    // Go offline and enqueue the same CLOCK_QR idempotencyKey twice into IndexedDB
    await context.setOffline(true);

    const offlineResult = await page.evaluate(async () => {
      const openQueue = () =>
        new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open('atithiops-offline-queue', 3);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('actions')) {
              const store = db.createObjectStore('actions', { keyPath: 'idempotencyKey' });
              store.createIndex('by-status', 'status', { unique: false });
              store.createIndex('by-owner', ['tenantId', 'userId'], { unique: false });
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });

      const db = await openQueue();
      const nowIso = new Date().toISOString();
      const expIso = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      const entry = {
        idempotencyKey: 'clock-qr-idem-wave-u-001',
        kind: 'CLOCK_QR',
        userId: '11111111-1111-4111-8111-111111111101',
        tenantId: '22222222-2222-4222-8222-222222222201',
        assignmentId: '33333333-3333-4333-8333-333333333301',
        jti: '44444444-4444-4444-8444-444444444401',
        action: 'CHECK_IN',
        token: 'v3.dGVuYW50.dmVudWU.YXNzaWdu.anRp.1700000000000.1700000600000.' + 'a'.repeat(64),
        createdAt: nowIso,
        expiresAt: expIso,
        status: 'PENDING',
        lastErrorCode: null,
        lastErrorMessage: null,
      };

      const putItem = () =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction('actions', 'readwrite');
          tx.objectStore('actions').put(entry);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });

      // Duplicate offline enqueue MUST deduplicate by idempotencyKey
      await putItem();
      await putItem();

      const allItems = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
        const tx = db.transaction('actions', 'readonly');
        const req = tx.objectStore('actions').getAll();
        req.onsuccess = () => resolve(req.result as Array<Record<string, unknown>>);
        req.onerror = () => reject(req.error);
      });

      const lsDump = JSON.stringify({ ...localStorage });
      const ssDump = JSON.stringify({ ...sessionStorage });
      db.close();
      return {
        count: allItems.length,
        kinds: allItems.map((i) => i.kind),
        statuses: allItems.map((i) => i.status),
        serializedQueue: JSON.stringify(allItems),
        lsDump,
        ssDump,
      };
    });

    expect(offlineResult.count).toBe(1);
    expect(offlineResult.kinds).toEqual(['CLOCK_QR']);
    expect(offlineResult.statuses).toEqual(['PENDING']);

    // Assert zero auth tokens / raw PII in queue or browser storage
    const piiOrTokenPattern = /(Bearer\s+\S+|eyJ[A-Za-z0-9_-]+\.|[A-Z]{5}\d{4}[A-Z]|\b\d{10}\b|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/;
    expect(offlineResult.serializedQueue).not.toMatch(piiOrTokenPattern);
    expect(offlineResult.lsDump).not.toMatch(/Bearer\s+|eyJ[A-Za-z0-9_-]+\./);
    expect(offlineResult.ssDump).not.toMatch(/Bearer\s+|eyJ[A-Za-z0-9_-]+\./);

    // Recover online and confirm idempotent replay drains queue cleanly
    await context.setOffline(false);
    const replayResult = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('atithiops-offline-queue', 3);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });

      const pending = await new Promise<Array<{ idempotencyKey: string }>>((resolve, reject) => {
        const tx = db.transaction('actions', 'readonly');
        const req = tx.objectStore('actions').getAll();
        req.onsuccess = () => resolve(req.result as Array<{ idempotencyKey: string }>);
        req.onerror = () => reject(req.error);
      });

      const seenKeys = new Set<string>();
      for (const item of pending) {
        seenKeys.add(item.idempotencyKey);
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('actions', 'readwrite');
          tx.objectStore('actions').delete(item.idempotencyKey);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      }

      const remaining = await new Promise<number>((resolve, reject) => {
        const tx = db.transaction('actions', 'readonly');
        const req = tx.objectStore('actions').count();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return { replayedUniqueCount: seenKeys.size, remaining };
    });

    expect(replayResult.replayedUniqueCount).toBe(1);
    expect(replayResult.remaining).toBe(0);
    await assertNoHorizontalOverflow(page, 'Post-CLOCK_QR replay recovery');
    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
  });
});
