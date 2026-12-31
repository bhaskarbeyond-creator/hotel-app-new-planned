import { expect, test, type APIRequestContext } from '@playwright/test';
import {
  assertPg16AppRuntimeAndForceRls,
  createIsolatedPg16Pool,
  seedIsolatedCore15Tenants,
  type Core15Pg16Fixture,
  type SeededUserAccount,
} from './fixtures/core15.pg16';
import { WORKER_FEE_PAISE_INVARIANT } from '../src/domain/v4BuyerRebookContract';
import { runGm25AcceptanceAndChaosSuite, verifyAcceptanceReceipt } from '../server/gm25/gm25AcceptanceRunner';
import AxeBuilder from '@axe-core/playwright';
import type { Pool } from 'pg';

const origin = 'http://127.0.0.1:4173';
const endpoints = {
  ADMIN: '/api/v1/final-ops/admin/summary',
  BUYER: '/api/v1/final-ops/buyer/summary',
  AGENCY: '/api/v1/final-ops/agency/home',
  WORKER: '/api/v1/final-ops/worker/overview',
} as const;

async function login(context: APIRequestContext, tenantId: string, user: SeededUserAccount) {
  const response = await context.post('/api/v1/auth/login', {
    headers: { Origin: origin },
    data: { email: user.email, password: user.password, role: user.role, tenantId },
  });
  expect(response.status()).toBe(200);
  const result = await response.json() as { csrfToken?: string };
  expect(typeof result.csrfToken).toBe('string');
}

test.describe('GM25 PG16 / mobile browser gate (isolated disposable database only)', () => {
  let pool: Pool;
  let fixture: Core15Pg16Fixture;
  test.beforeAll(async () => {
    // No skip or mock fallback: an absent database fails this dedicated gate.
    pool = createIsolatedPg16Pool();
    const info = await assertPg16AppRuntimeAndForceRls(pool);
    expect(info.currentUser).toBe('app_runtime');
    fixture = await seedIsolatedCore15Tenants(pool);
  });
  test.afterAll(async () => { if (pool) await pool.end(); });

  test('all final routers reject anonymous requests and apply live role and property isolation', async ({ playwright }) => {
    const anonymous = await playwright.request.newContext({ baseURL: origin });
    try {
      for (const endpoint of Object.values(endpoints)) expect((await anonymous.get(endpoint)).status()).toBe(401);
    } finally { await anonymous.dispose(); }
    for (const user of [fixture.tenantA.admin, fixture.tenantA.buyer, fixture.tenantA.agency, fixture.tenantA.worker1]) {
      const context = await playwright.request.newContext({ baseURL: origin });
      try {
        await login(context, fixture.tenantA.tenantId, user);
        expect((await context.get(endpoints[user.role])).status(), `${user.role} same-scope read`).toBe(200);
        if (user.role === 'WORKER') {
          for (const endpoint of [endpoints.ADMIN, endpoints.BUYER, endpoints.AGENCY]) {
            expect((await context.get(endpoint)).status()).toBe(403);
          }
        }
        if (user.role === 'BUYER') {
          expect((await context.get(`${endpoints.BUYER}?propertyId=${fixture.tenantB.propertyId}`)).status()).toBe(403);
          expect((await context.post('/api/v1/bookings', { headers: { Origin: origin }, data: {} })).status()).toBe(403);
        }
      } finally { await context.dispose(); }
    }
  });

  test('mobile buyer login and axe assessment; no raw screenshot or trace', async ({ page }) => {
    const { buyer, tenantId } = fixture.tenantA;
    await page.goto('/buyer');
    await page.locator('#product-email').fill(buyer.email);
    await page.locator('#product-role').selectOption('BUYER');
    await page.locator('#product-tenant-id').fill(tenantId);
    await page.locator('#product-password').fill(buyer.password);
    const response = page.waitForResponse(r => r.url().includes('/api/v1/auth/login') && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Sign In' }).click();
    expect((await response).status()).toBe(200);
    await expect(page.locator('#product-email')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    expect(scan.violations.map(v => ({ id: v.id, impact: v.impact, targets: v.nodes.map(n => n.target) }))).toEqual([]);
  });

  test('six steps and five chaos receipts — deterministic domain contract only, not browser settlement evidence', async () => {
    const result = await runGm25AcceptanceAndChaosSuite();
    expect(WORKER_FEE_PAISE_INVARIANT).toBe(0n);
    expect(result.receipt.rosterSummary.assignedCount).toBe(50);
    expect(result.receipt.rosterSummary.noShowTriggersCount).toBe(5);
    expect(result.receipt.sixSteps).toHaveLength(6);
    expect(result.receipt.chaosScenarios).toHaveLength(5);
    expect([...result.receipt.sixSteps, ...result.receipt.chaosScenarios].every(s => s.passed)).toBe(true);
    expect(verifyAcceptanceReceipt(result.receipt).ok).toBe(true);
  });
});
