import { readFileSync } from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import { createInMemoryProductRepository } from './productApi';
import {
  HUB_SLICE_KEYS,
  createV4HubMountDispatcher,
  type HubSliceContext,
  type HubSliceHandlers,
} from './v4HubMountHelper';
import { handleWaveERequest } from './waveEApi';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');

function createDummyCtx(): HubSliceContext {
  return {
    pool: null,
    productApiCtx: {
      productSessionSecret: 'pack-w3-mount-helper-test-secret-0123456789',
      qrSigningSecret: 'pack-w3-qr-secret-0123456789',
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

async function withDispatcherServer(
  handlers: HubSliceHandlers,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const dispatcher = createV4HubMountDispatcher(handlers);
  const ctx = createDummyCtx();
  const server = http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const handled = await dispatcher.dispatch(req, res, ctx);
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

test('[PACK-W3-01] Mounted optional slice handler delegates cleanly with exact req, res, and status', async () => {
  let observedMethod = '';
  let observedUrl = '';
  let observedHeader = '';

  const dispatcherHandlers: HubSliceHandlers = {
    waveEApi: handleWaveERequest,
    financeControlsApi: async (req, res) => {
      observedMethod = req.method ?? '';
      observedUrl = req.url ?? '';
      observedHeader = String(req.headers['x-pack-w3-trace'] ?? '');
      res.statusCode = 202;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('X-Slice-Delegated', 'financeControlsApi');
      res.end(
        JSON.stringify({
          ok: true,
          delegated: 'financeControlsApi',
          method: observedMethod,
          path: observedUrl,
        })
      );
      return true;
    },
  };

  await withDispatcherServer(dispatcherHandlers, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/v1/finance-controls/ledger-lock?period=2026-06`, {
      method: 'POST',
      headers: {
        'X-Pack-W3-Trace': 'trace-w3-123',
      },
    });
    assert.equal(res.status, 202);
    assert.equal(res.headers.get('x-slice-delegated'), 'financeControlsApi');
    const body = (await res.json()) as {
      ok: boolean;
      delegated: string;
      method: string;
      path: string;
    };
    assert.equal(body.ok, true);
    assert.equal(body.delegated, 'financeControlsApi');
    assert.equal(observedMethod, 'POST');
    assert.equal(observedUrl, '/api/v1/finance-controls/ledger-lock?period=2026-06');
    assert.equal(observedHeader, 'trace-w3-123');

    // Live mounted slice handler (waveEApi) enforces real auth/fail-closed behavior when delegated.
    const commercialRes = await fetch(`${baseUrl}/api/v1/commercial/proposals`);
    assert.equal(commercialRes.status, 401);
  });
});

test('[PACK-W3-02] Missing optional slice handlers fail closed with 503 SLICE_NOT_MOUNTED and never return mock 200', async () => {
  const dispatcher = createV4HubMountDispatcher({
    waveBApi: async () => false,
  });
  const audit = dispatcher.audit();
  assert.deepEqual(audit.mounted, ['waveBApi']);
  assert.equal(audit.missing.length, HUB_SLICE_KEYS.length - 1);

  await withDispatcherServer({}, async (baseUrl) => {
    const unmountedRoutes: Array<{ path: string; slice: string }> = [
      { path: '/api/v1/finance-controls/summary', slice: 'financeControlsApi' },
      { path: '/api/v1/reports/exports/jobs', slice: 'v4ReportsExportsApi' },
      { path: '/api/v1/ops/038/pending', slice: 'remainingOps038Api' },
      { path: '/api/v1/pilot-ops/summary', slice: 'waveBApi' },
      { path: '/api/v1/wave-x/opt-in', slice: 'waveXApi' },
      { path: '/api/v1/commercial/proposals', slice: 'waveEApi' },
      { path: '/api/v1/day-one/checklist', slice: 'waveQApi' },
      { path: '/api/v1/venues/coverage', slice: 'attendanceCoverageApi' },
      { path: '/api/v1/safety/incidents', slice: 'safetySosApi' },
    ];

    for (const item of unmountedRoutes) {
      const res = await fetch(`${baseUrl}${item.path}`);
      assert.equal(
        res.status,
        503,
        `Unmounted route ${item.path} (${item.slice}) must fail closed with 503, got ${res.status}`
      );
      const json = (await res.json()) as {
        ok: boolean;
        error: string;
        code: string;
        slice: string;
      };
      assert.equal(json.ok, false);
      assert.equal(json.error, 'SLICE_NOT_MOUNTED');
      assert.equal(json.code, 'SLICE_NOT_MOUNTED');
      assert.equal(json.slice, item.slice);
    }

    // Unrelated route passes through (returns false -> 404).
    const otherRes = await fetch(`${baseUrl}/api/v1/bookings`);
    assert.equal(otherRes.status, 404);
  });
});

test('[PACK-W3-03] server/v4HubMountHelper.ts contains ZERO SYSTEM role references', () => {
  const helperPath = path.join(WORKSPACE_ROOT, 'server', 'v4HubMountHelper.ts');
  const source = readFileSync(helperPath, 'utf8');

  const systemRoleMatches = source.match(/\bSYSTEM\b/g) ?? [];
  assert.equal(
    systemRoleMatches.length,
    0,
    `Expected ZERO SYSTEM role references in server/v4HubMountHelper.ts, found ${systemRoleMatches.length}`
  );
});
