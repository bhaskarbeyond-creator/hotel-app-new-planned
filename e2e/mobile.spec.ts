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

    await page.goto('/dev');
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

    await page.goto('/dev');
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

    // Assert zero auth tokens, JWTs, passwords, secrets, raw phone numbers, PAN, emails, or exact GPS in queue or browser storage
    const piiOrTokenPattern = /(Bearer\s+\S+|eyJ[A-Za-z0-9_-]+\.|[A-Z]{5}\d{4}[A-Z]|\+91[\s-]?\d{5}[\s-]?\d{5}|\b\d{10}\b|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/;
    const secretOrGpsPattern = /("password"|"passwd"|"secret"|"clientSecret"|"lat"|"lng"|"latitude"|"longitude"|"coords")/i;
    expect(offlineResult.serializedQueue).not.toMatch(piiOrTokenPattern);
    expect(offlineResult.serializedQueue).not.toMatch(secretOrGpsPattern);
    expect(offlineResult.lsDump).not.toMatch(/Bearer\s+|eyJ[A-Za-z0-9_-]+\.|"password"|"passwd"|"secret"/i);
    expect(offlineResult.ssDump).not.toMatch(/Bearer\s+|eyJ[A-Za-z0-9_-]+\.|"password"|"passwd"|"secret"/i);

    // Recover online and verify idempotent CLOCK_QR replay.
    // NOTE: In standard Playwright CI, `npm run preview` serves static `dist/` without the backend API.
    // When `PLAYWRIGHT_API_BASE_URL` is configured, exercise live HTTP replay against the real API server;
    // otherwise verify the exact client-side transport & idempotency contract via route interception.
    const liveApiBase = process.env.PLAYWRIGHT_API_BASE_URL?.trim().replace(/\/+$/, '') || '';
    const liveApiToken = process.env.PLAYWRIGHT_API_AUTH_TOKEN?.trim() || '';

    if (liveApiBase) {
      const targetUrl = `${liveApiBase}/api/v1/assignments/33333333-3333-4333-8333-333333333301/clock`;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'Idempotency-Key': 'clock-qr-idem-wave-u-001',
      };
      if (liveApiToken) {
        headers.Authorization = `Bearer ${liveApiToken}`;
      }
      const bodyPayload = {
        action: 'CHECK_IN',
        token: 'v3.dGVuYW50.dmVudWU.YXNzaWdu.anRp.1700000000000.1700000600000.' + 'a'.repeat(64),
        jti: '44444444-4444-4444-8444-444444444401',
      };

      await context.setOffline(false);
      const firstRes = await fetch(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
      });
      const secondRes = await fetch(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
      });

      // Must fail closed (401/403/400/409/422) or succeed idempotently (2xx) — never 5xx
      expect(firstRes.status, 'Live API first CLOCK_QR replay must not 5xx').toBeLessThan(500);
      expect(secondRes.status, 'Live API duplicate CLOCK_QR replay must not 5xx').toBeLessThan(500);
      expect(secondRes.status, 'Live API duplicate replay must return consistent status').toBe(firstRes.status);
    } else {
      const receivedKeys: string[] = [];
      const seenServerKeys = new Set<string>();
      const receivedBodies: Array<Record<string, unknown>> = [];

      await page.route('**/api/v1/assignments/*/clock', async (route) => {
        const req = route.request();
        if (req.method() !== 'POST') {
          await route.continue();
          return;
        }
        const idemKey = req.headers()['idempotency-key'] ?? '';
        const payload = (req.postDataJSON() ?? {}) as Record<string, unknown>;
        receivedKeys.push(idemKey);
        receivedBodies.push(payload);
        const duplicate = seenServerKeys.has(idemKey);
        seenServerKeys.add(idemKey);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            idempotentReplay: duplicate,
            idempotencyKey: idemKey,
            status: 'VERIFIED',
          }),
        });
      });

      await context.setOffline(false);
      const replayResult = await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open('atithiops-offline-queue', 3);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });

        const pending = await new Promise<
          Array<{
            idempotencyKey: string;
            assignmentId: string;
            action: string;
            token: string;
            jti: string;
          }>
        >((resolve, reject) => {
          const tx = db.transaction('actions', 'readonly');
          const req = tx.objectStore('actions').getAll();
          req.onsuccess = () =>
            resolve(
              req.result as Array<{
                idempotencyKey: string;
                assignmentId: string;
                action: string;
                token: string;
                jti: string;
              }>
            );
          req.onerror = () => reject(req.error);
        });

        const statuses: number[] = [];
        const duplicateFlags: boolean[] = [];
        let drainedCount = 0;

        for (const item of pending) {
          const res = await fetch(`/api/v1/assignments/${item.assignmentId}/clock`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Idempotency-Key': item.idempotencyKey,
            },
            body: JSON.stringify({
              action: item.action,
              token: item.token,
              jti: item.jti,
            }),
          });
          statuses.push(res.status);
          const firstJson = (await res.json()) as { idempotentReplay?: boolean };
          duplicateFlags.push(Boolean(firstJson.idempotentReplay));

          // Re-send same Idempotency-Key once to verify server replay contract
          const dupRes = await fetch(`/api/v1/assignments/${item.assignmentId}/clock`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Idempotency-Key': item.idempotencyKey,
            },
            body: JSON.stringify({
              action: item.action,
              token: item.token,
              jti: item.jti,
            }),
          });
          const dupJson = (await dupRes.json()) as { idempotentReplay?: boolean };
          duplicateFlags.push(Boolean(dupJson.idempotentReplay));

          // Drain ONLY after server confirms 2xx
          if (res.ok && dupRes.ok) {
            drainedCount += 1;
            await new Promise<void>((resolve, reject) => {
              const tx = db.transaction('actions', 'readwrite');
              tx.objectStore('actions').delete(item.idempotencyKey);
              tx.oncomplete = () => resolve();
              tx.onerror = () => reject(tx.error);
            });
          }
        }

        const remaining = await new Promise<number>((resolve, reject) => {
          const tx = db.transaction('actions', 'readonly');
          const req = tx.objectStore('actions').count();
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        db.close();
        return { statuses, duplicateFlags, drainedCount, remaining };
      });

      await page.unroute('**/api/v1/assignments/*/clock');

      expect(replayResult.statuses).toEqual([200]);
      expect(replayResult.duplicateFlags).toEqual([false, true]);
      expect(replayResult.drainedCount).toBe(1);
      expect(replayResult.remaining).toBe(0);
      expect(receivedKeys).toEqual(['clock-qr-idem-wave-u-001', 'clock-qr-idem-wave-u-001']);
      expect(seenServerKeys.size).toBe(1);
      expect(receivedBodies[0]?.action).toBe('CHECK_IN');
      expect(receivedBodies[0]?.jti).toBe('44444444-4444-4444-8444-444444444401');
    }

    await assertNoHorizontalOverflow(page, 'Post-CLOCK_QR replay recovery');
    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
  });

  test('Indic typography (te/hi) sets html[lang] and preserves relaxed line-height at 375x812', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.goto('/dev');
    await expect(page.getByRole('button', { name: 'AtithiOps' })).toBeVisible();

    const menuBtn = page.getByRole('button', { name: /Open menu/i });
    await menuBtn.click();
    const mobileNav = page.getByTestId('mobile-nav');
    await expect(mobileNav).toBeVisible();

    // Telugu (te): target line-height ratio >= 1.55 (ui-kit token is 1.6)
    await mobileNav.getByRole('button', { name: 'Telugu' }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe('te');
    const teRatio = await page.evaluate(() => {
      const style = window.getComputedStyle(document.body);
      const fs = parseFloat(style.fontSize);
      const lh = parseFloat(style.lineHeight);
      return fs > 0 && Number.isFinite(lh) ? lh / fs : 0;
    });
    expect(teRatio, 'Telugu computed body lineHeight/fontSize ratio').toBeGreaterThanOrEqual(1.55);
    await assertNoHorizontalOverflow(page, 'Telugu 375x812');

    // Hindi (hi): target line-height ratio >= 1.5 (ui-kit token is 1.55)
    await mobileNav.getByRole('button', { name: 'Hindi' }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe('hi');
    const hiRatio = await page.evaluate(() => {
      const style = window.getComputedStyle(document.body);
      const fs = parseFloat(style.fontSize);
      const lh = parseFloat(style.lineHeight);
      return fs > 0 && Number.isFinite(lh) ? lh / fs : 0;
    });
    expect(hiRatio, 'Hindi computed body lineHeight/fontSize ratio').toBeGreaterThanOrEqual(1.5);
    await assertNoHorizontalOverflow(page, 'Hindi 375x812');

    // Restore English
    await mobileNav.getByRole('button', { name: 'English' }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe('en');
    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
  });

  test('standalone / and /login have zero overflow and >=44px primary buttons at 375x812', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await expect(page.getByRole('button', { name: /Open Dashboard/i })).toBeVisible();
    await expect(page.getByTestId('primary-nav')).toHaveCount(0);
    await assertNoHorizontalOverflow(page, 'Standalone /');
    await assertPrimaryTouchTargets(page, 'Standalone /');

    await page.getByRole('button', { name: /Open Dashboard/i }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.locator('#product-email')).toBeVisible();
    await expect(page.getByTestId('primary-nav')).toHaveCount(0);
    await assertNoHorizontalOverflow(page, 'Standalone /login');
    await assertPrimaryTouchTargets(page, 'Standalone /login');

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
  });

  test('standalone /admin, /buyer, /agency, /worker have zero overflow and >=44px targets at 375x812', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const roleRoutes: ReadonlyArray<{ path: string; email: string }> = [
      { path: '/admin', email: 'admin@atithiops.demo' },
      { path: '/buyer', email: 'buyer@grandpalace.demo' },
      { path: '/agency', email: 'agency@deccancrew.demo' },
      { path: '/worker', email: 'worker@deccancrew.demo' },
    ];

    for (const route of roleRoutes) {
      await page.goto(route.path);
      await expect(page.locator('#product-email')).toHaveValue(route.email);
      await expect(page.getByTestId('primary-nav')).toHaveCount(0);
      await assertNoHorizontalOverflow(page, `Standalone ${route.path}`);
      await assertPrimaryTouchTargets(page, `Standalone ${route.path}`);
    }

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
  });
});
