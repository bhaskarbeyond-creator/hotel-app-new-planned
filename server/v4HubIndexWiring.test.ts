import { readFileSync } from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import { createInMemoryProductRepository } from './productApi';
import type { HubSliceContext } from './v4HubMountHelper';
import {
  createUnifiedHubDispatcher,
  type UnifiedHubDispatcherOptions,
} from './v4HubIndexWiring';
import { handleWaveXRequest } from './waveXApi';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');

function createDummyCtx(): HubSliceContext {
  return {
    pool: null,
    productApiCtx: {
      productSessionSecret: 'pack-w7-index-wiring-test-secret-0123456789',
      qrSigningSecret: 'pack-w7-qr-secret-0123456789',
      nodeEnv: 'test',
      repository: createInMemoryProductRepository({ seedUsers: [] }),
      rateLimitState: new Map(),
      rateLimitMaxEntries: 100,
      globalLoginRateLimitMax: 100,
      globalLoginTimestamps: [],
      allowedOrigins: new Set<string>(),
      nowMs: () => Date.now(),
    },
    txRole: 'app_runtime',
  };
}

async function withUnifiedHubServer(
  options: UnifiedHubDispatcherOptions,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const ctx = createDummyCtx();
  const dispatcher = createUnifiedHubDispatcher(options);
  const server = http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const handled = await dispatcher(req, res, ctx);
    if (!handled && !res.writableEnded) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: false, error: 'NOT_FOUND' }));
    }
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test('[PACK-W7-01] Mounted waveX (v1 + legacy) and all 3 slice routers delegate cleanly with exact req/url preservation', async () => {
  const baseSeenPaths: string[] = [];
  const sliceCalls: Array<{ slice: string; method: string; url: string }> = [];

  await withUnifiedHubServer(
    {
      baseHandler: async (req, res) => {
        baseSeenPaths.push(req.url ?? '');
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: true, delegatedTo: 'baseHandler', url: req.url }));
        return true;
      },
      waveXHandler: handleWaveXRequest,
      financeControlsHandler: async (req, res) => {
        sliceCalls.push({ slice: 'financeControls', method: req.method ?? '', url: req.url ?? '' });
        res.statusCode = 202;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: true, slice: 'financeControls', url: req.url }));
        return true;
      },
      reportsExportsHandler: async (req, res) => {
        sliceCalls.push({ slice: 'reportsExports', method: req.method ?? '', url: req.url ?? '' });
        res.statusCode = 201;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: true, slice: 'reportsExports', url: req.url }));
        return true;
      },
      remainingOps038Handler: async (req, res) => {
        sliceCalls.push({ slice: 'remainingOps038', method: req.method ?? '', url: req.url ?? '' });
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: true, slice: 'remainingOps038', url: req.url }));
        return true;
      },
    },
    async (baseUrl) => {
      // 1a. Wave X v1 alias fails closed at real waveXApi auth boundary (401 without session)
      const v1WaveX = await fetch(`${baseUrl}/api/v1/wave-x/opt-in?bookingId=bk-1`);
      assert.equal(v1WaveX.status, 401);

      // 1b. Legacy /api/wave-x/* also delegates cleanly through waveXHandler (401 without session)
      const legacyWaveX = await fetch(`${baseUrl}/api/wave-x/opt-in?bookingId=bk-1`);
      assert.equal(legacyWaveX.status, 401);

      // 2. /api/v1/finance-controls/* delegates to financeControlsHandler
      const fcRes = await fetch(`${baseUrl}/api/v1/finance-controls/locks?month=2026-06`, {
        method: 'POST',
      });
      assert.equal(fcRes.status, 202);
      const fcJson = (await fcRes.json()) as { ok: boolean; slice: string; url: string };
      assert.equal(fcJson.slice, 'financeControls');
      assert.equal(fcJson.url, '/api/v1/finance-controls/locks?month=2026-06');

      // 3. /api/v1/reports-exports/* delegates to reportsExportsHandler
      const reRes = await fetch(`${baseUrl}/api/v1/reports-exports/jobs`, {
        method: 'POST',
      });
      assert.equal(reRes.status, 201);
      const reJson = (await reRes.json()) as { ok: boolean; slice: string; url: string };
      assert.equal(reJson.slice, 'reportsExports');

      // 4. /api/v1/ext-038/* delegates to remainingOps038Handler
      const extRes = await fetch(`${baseUrl}/api/v1/ext-038/checklists`);
      assert.equal(extRes.status, 200);
      const extJson = (await extRes.json()) as { ok: boolean; slice: string; url: string };
      assert.equal(extJson.slice, 'remainingOps038');

      // Slice routes never leaked into baseHandler
      assert.deepEqual(baseSeenPaths, []);
      assert.equal(sliceCalls.length, 3);

      // 5. Other routes delegate untouched to baseHandler
      const bookingRes = await fetch(`${baseUrl}/api/v1/bookings?limit=10`);
      assert.equal(bookingRes.status, 200);
      const bookingJson = (await bookingRes.json()) as {
        ok: boolean;
        delegatedTo: string;
        url: string;
      };
      assert.equal(bookingJson.delegatedTo, 'baseHandler');
      assert.equal(bookingJson.url, '/api/v1/bookings?limit=10');
      assert.deepEqual(baseSeenPaths, ['/api/v1/bookings?limit=10']);
    }
  );
});

test('[PACK-W7-02] Unmounted slice routers fail closed with 503 SLICE_NOT_MOUNTED and never hit baseHandler or mock 200', async () => {
  const baseSeenPaths: string[] = [];

  await withUnifiedHubServer(
    {
      baseHandler: async (req, res) => {
        baseSeenPaths.push(req.url ?? '');
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: true, delegatedTo: 'baseHandler' }));
        return true;
      },
      // All 4 optional handlers omitted intentionally
    },
    async (baseUrl) => {
      const routes: Array<{ path: string; expectedSlice: string }> = [
        { path: '/api/v1/wave-x/opt-in', expectedSlice: 'waveXApi' },
        { path: '/api/wave-x/opt-in', expectedSlice: 'waveXApi' },
        { path: '/api/v1/finance-controls/summary', expectedSlice: 'financeControlsApi' },
        { path: '/api/v1/reports-exports/jobs', expectedSlice: 'v4ReportsExportsApi' },
        { path: '/api/v1/ext-038/overview', expectedSlice: 'remainingOps038Api' },
      ];

      for (const item of routes) {
        const res = await fetch(`${baseUrl}${item.path}`);
        assert.equal(
          res.status,
          503,
          `Route ${item.path} must fail closed with 503 SLICE_NOT_MOUNTED, got ${res.status}`
        );
        assert.equal(res.headers.get('cache-control'), 'no-store');
        assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
        const body = (await res.json()) as {
          ok: boolean;
          error: string;
          code: string;
          slice: string;
        };
        assert.equal(body.ok, false);
        assert.equal(body.error, 'SLICE_NOT_MOUNTED');
        assert.equal(body.code, 'SLICE_NOT_MOUNTED');
        assert.equal(body.slice, item.expectedSlice);
      }

      // Unmounted optional slices must NEVER fall through to baseHandler
      assert.deepEqual(baseSeenPaths, []);

      // Unrelated route still delegates cleanly to baseHandler
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      assert.deepEqual(baseSeenPaths, ['/api/health']);
    }
  );
});

test('[PACK-W7-03] server/v4HubIndexWiring.ts preserves prefix boundaries and contains ZERO SYSTEM role references', async () => {
  const srcPath = path.join(WORKSPACE_ROOT, 'server', 'v4HubIndexWiring.ts');
  const src = readFileSync(srcPath, 'utf8');

  const systemMatches = src.match(/\bSYSTEM\b/g) ?? [];
  assert.equal(
    systemMatches.length,
    0,
    `Expected ZERO SYSTEM role references in server/v4HubIndexWiring.ts, found ${systemMatches.length}`
  );

  // Verify near-miss prefixes delegate to baseHandler instead of triggering slice 503
  const baseSeenPaths: string[] = [];
  await withUnifiedHubServer(
    {
      baseHandler: async (req, res) => {
        baseSeenPaths.push(req.url ?? '');
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: true }));
        return true;
      },
    },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/v1/finance-reports/summary`);
      assert.equal(res.status, 200);
      assert.deepEqual(baseSeenPaths, ['/api/v1/finance-reports/summary']);
    }
  );
});
