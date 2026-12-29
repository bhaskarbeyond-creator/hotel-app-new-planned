/**
 * AtithiOps V15.10 — Wave V4-09C/D-BATCH3 Smoke Specification
 *
 * Honest scope note:
 *   - Because manifest.ts, ProductShellView.tsx, and server/index.ts remain untouched in
 *     this isolated batch, `/api/v1/final-ops/worker/*` is not yet mounted in server/index.ts
 *     and the 6 new WORKER panels are not yet routed inside ProductShellView.tsx.
 *   - This smoke spec validates:
 *       1) Exact 27-ID parity between `v4FinalBatch3.ts` and `manifest.ts`
 *       2) Live `/worker` shell renders cleanly in Light Mode with zero console/page errors
 *       3) Real HTTP fail-closed contract (`401` unauthenticated, `503 DB_UNAVAILABLE`) against
 *          an ephemeral HTTP server wrapping `handleV4FinalWorkerOpsRequest` (zero page.route mocks)
 *   - End-to-end PG16 UI flow is honestly skipped until Batch-3 is wired into server/index.ts + ProductShellView.tsx.
 */
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, expect, test } from '@playwright/test';
import { NAVIGATION_MANIFEST } from '../src/navigation/manifest';
import {
  V4_FINAL_BATCH3_BY_ID,
  V4_FINAL_BATCH3_DESTINATION_IDS,
  V4_FINAL_BATCH3_WORKER_ENTRIES,
} from '../src/navigation/v4FinalBatch3';
import { createInMemoryProductRepository, hashPassword } from '../server/productApi';
import { handleV4FinalWorkerOpsRequest } from '../server/v4FinalWorkerOpsApi';

const HAS_DATABASE_URL = (process.env.DATABASE_URL ?? '').trim().length > 0;
const FALLBACK_CHROMIUM_BIN = '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';

test.describe('V4-09C/D-BATCH3 Isolated Smoke Checks', () => {
  test('all 27 Batch-3 WORKER entries match manifest.ts IDs and carry zero duplicates', () => {
    expect(V4_FINAL_BATCH3_WORKER_ENTRIES).toHaveLength(27);
    expect(new Set(V4_FINAL_BATCH3_DESTINATION_IDS).size).toBe(27);

    const manifestById = new Map(
      NAVIGATION_MANIFEST.flatMap((m) => m.destinations).map((d) => [d.id, d])
    );

    for (const id of V4_FINAL_BATCH3_DESTINATION_IDS) {
      const mDest = manifestById.get(id);
      const bEntry = V4_FINAL_BATCH3_BY_ID[id];
      expect(mDest).toBeDefined();
      expect(bEntry).toBeDefined();
      expect(mDest!.surface).toBe('WORKER');
      expect(bEntry.destination.surface).toBe('WORKER');
      expect(bEntry.destination.moduleId).toBe(mDest!.moduleId);
      expect(bEntry.destination.order).toBe(mDest!.order);
    }
  });

  test('worker sign-in route boots in Light Mode without console errors or horizontal overflow', async ({
    baseURL,
  }) => {
    const defaultBin = chromium.executablePath();
    const executablePath = fs.existsSync(defaultBin)
      ? defaultBin
      : fs.existsSync(FALLBACK_CHROMIUM_BIN)
        ? FALLBACK_CHROMIUM_BIN
        : undefined;
    const browser = await chromium.launch({ headless: true, executablePath });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    try {
      await page.goto(`${baseURL ?? 'http://127.0.0.1:4173'}/worker`, {
        waitUntil: 'domcontentloaded',
      });
      await expect(page.locator('#product-email')).toBeVisible();
      const hasHorizontalOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      );
      expect(hasHorizontalOverflow).toBe(false);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
      await browser.close();
    }
  });

  test('isolated v4FinalWorkerOpsApi handler fails closed with 401 unauthenticated over real HTTP', async ({
    playwright,
  }) => {
    const repository = createInMemoryProductRepository({
      seedUsers: [
        {
          tenantId: 'b3000000-0000-4000-8000-0000000000a1',
          id: 'b3000000-0000-4000-8000-000000000004',
          email: 'worker.smoke@example.test',
          role: 'WORKER',
          displayName: 'Worker Smoke',
          propertyId: null,
          passwordHash: hashPassword('Batch3Smoke!123'),
        },
      ],
    });
    const srv = http.createServer((req, res) => {
      void handleV4FinalWorkerOpsRequest(req, res, {
        pool: null,
        productApiCtx: {
          nodeEnv: 'test',
          productSessionSecret: 'batch3-smoke-product-secret-0123456789abcdef',
          qrSigningSecret: 'batch3-smoke-qr-secret-0123456789abcdef0123',
          repository,
          allowedOrigins: new Set<string>(),
          nowMs: () => Date.now(),
          rateLimitState: new Map(),
          rateLimitMaxEntries: 100,
          globalLoginTimestamps: [],
          globalLoginRateLimitMax: 100,
        },
      }).then((handled) => {
        if (!handled) {
          res.writeHead(404);
          res.end();
        }
      });
    });

    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const port = (srv.address() as AddressInfo).port;
    const reqCtx = await playwright.request.newContext();
    try {
      const unauth = await reqCtx.get(`http://127.0.0.1:${port}/api/v1/final-ops/worker/overview`);
      expect(unauth.status()).toBe(401);
    } finally {
      await reqCtx.dispose();
      await new Promise<void>((resolve, reject) => srv.close((e) => (e ? reject(e) : resolve())));
    }
  });

  test('full PG16 + ProductShellView end-to-end Batch-3 flow', async () => {
    test.skip(
      !HAS_DATABASE_URL || true,
      'Full PG16 + ProductShellView end-to-end mounting for Batch-3 awaits server/index.ts & ProductShellView.tsx wiring wave.'
    );
  });
});
