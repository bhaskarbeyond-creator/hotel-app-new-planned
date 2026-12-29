import { readFileSync } from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import { en } from '../src/i18n/en';
import { hi } from '../src/i18n/hi';
import { te } from '../src/i18n/te';
import { createInMemoryProductRepository } from './productApi';
import {
  createWaveXAliasRouter,
  handleWaveXWithV1Alias,
  rewriteWaveXAliasUrl,
  type WaveXHandler,
} from './v4HubWaveXAlias';
import { handleWaveXRequest, type WaveXApiContext } from './waveXApi';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');

function createTestWaveXContext(): WaveXApiContext {
  return {
    pool: null,
    productApiCtx: {
      productSessionSecret: 'pack-w4-wave-x-alias-secret-0123456789',
      qrSigningSecret: 'pack-w4-qr-secret-0123456789',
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

async function withAliasServer(
  handler: WaveXHandler | undefined,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const ctx = createTestWaveXContext();
  const route = createWaveXAliasRouter(handler);
  const server = http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const handled = await route(req, res, ctx);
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

test('[PACK-W4-01] /api/v1/wave-x/* delegates to waveXApi and preserves legacy /api/wave-x/* prefix', async () => {
  // Rewrite verification
  assert.deepEqual(rewriteWaveXAliasUrl('/api/v1/wave-x/opt-in?workerId=w1'), {
    matched: true,
    isV1Alias: true,
    rewrittenUrl: '/api/wave-x/opt-in?workerId=w1',
  });
  assert.deepEqual(rewriteWaveXAliasUrl('/api/wave-x/team-leads?bookingId=b1'), {
    matched: true,
    isV1Alias: false,
    rewrittenUrl: '/api/wave-x/team-leads?bookingId=b1',
  });
  assert.equal(rewriteWaveXAliasUrl('/api/v1/bookings').matched, false);

  // Delegation with spy + real handleWaveXRequest
  const delegatedUrls: string[] = [];
  const spyAndRealHandler: WaveXHandler = async (req, res, ctx) => {
    delegatedUrls.push(req.url ?? '');
    return handleWaveXRequest(req, res, ctx);
  };

  await withAliasServer(spyAndRealHandler, async (baseUrl) => {
    // 1. New v1 alias path delegates to handleWaveXRequest (which enforces 401 without auth)
    const v1Res = await fetch(`${baseUrl}/api/v1/wave-x/opt-in?workerId=11111111-1111-4111-8111-111111111111`);
    assert.equal(v1Res.status, 401);

    // 2. Legacy /api/wave-x/* path continues to delegate identically
    const legacyRes = await fetch(`${baseUrl}/api/wave-x/team-leads?bookingId=22222222-2222-4222-8222-222222222222`);
    assert.equal(legacyRes.status, 401);

    // 3. Unrelated route passes through (404)
    const unrelatedRes = await fetch(`${baseUrl}/api/v1/bookings`);
    assert.equal(unrelatedRes.status, 404);
  });

  assert.deepEqual(delegatedUrls, [
    '/api/wave-x/opt-in?workerId=11111111-1111-4111-8111-111111111111',
    '/api/wave-x/team-leads?bookingId=22222222-2222-4222-8222-222222222222',
  ]);
});

test('[PACK-W4-02] Missing waveXApi handler fails closed with 503 SLICE_NOT_MOUNTED and preserves original req.url on delegation', async () => {
  await withAliasServer(undefined, async (baseUrl) => {
    for (const targetPath of ['/api/v1/wave-x/opt-in', '/api/wave-x/team-leads']) {
      const res = await fetch(`${baseUrl}${targetPath}`);
      assert.equal(res.status, 503);
      const body = (await res.json()) as {
        ok: boolean;
        error: string;
        code: string;
        slice: string;
      };
      assert.equal(body.ok, false);
      assert.equal(body.error, 'SLICE_NOT_MOUNTED');
      assert.equal(body.code, 'SLICE_NOT_MOUNTED');
      assert.equal(body.slice, 'waveXApi');
    }
  });

  // Verify req.url restoration after handleWaveXWithV1Alias completes
  const fakeReq = { url: '/api/v1/wave-x/payout-bonus?dryRun=true' } as IncomingMessage;
  const fakeRes = {} as ServerResponse;
  let innerObservedUrl = '';
  const handled = await handleWaveXWithV1Alias(
    fakeReq,
    fakeRes,
    createTestWaveXContext(),
    async (req) => {
      innerObservedUrl = req.url ?? '';
      return true;
    }
  );
  assert.equal(handled, true);
  assert.equal(innerObservedUrl, '/api/wave-x/payout-bonus?dryRun=true');
  assert.equal(fakeReq.url, '/api/v1/wave-x/payout-bonus?dryRun=true');
});

test('[PACK-W4-03] EN/TE/HI i18n bundles contain zero Vizag-only positioning copy and v4HubWaveXAlias has zero SYSTEM role references', () => {
  const enSrc = readFileSync(path.join(WORKSPACE_ROOT, 'src', 'i18n', 'en.ts'), 'utf8');
  const teSrc = readFileSync(path.join(WORKSPACE_ROOT, 'src', 'i18n', 'te.ts'), 'utf8');
  const hiSrc = readFileSync(path.join(WORKSPACE_ROOT, 'src', 'i18n', 'hi.ts'), 'utf8');

  for (const [lang, src, dict] of [
    ['en', enSrc, en],
    ['te', teSrc, te],
    ['hi', hiSrc, hi],
  ] as const) {
    assert.equal(
      /vizag|visakhapatnam|వైజాగ్|విశాఖ|वाइज़ैग|विशाखापत्तनम/i.test(src),
      false,
      `Expected zero Vizag-only positioning copy in src/i18n/${lang}.ts`
    );
    assert.equal(
      /vizag\s+pilot/i.test(dict['city.subtitle']),
      false,
      `Expected pan-India city.subtitle in ${lang}`
    );
    assert.ok(dict['city.subtitle'].length > 10);
  }

  const aliasSrc = readFileSync(path.join(WORKSPACE_ROOT, 'server', 'v4HubWaveXAlias.ts'), 'utf8');
  assert.equal(/\bSYSTEM\b/.test(aliasSrc), false, 'Zero SYSTEM role references allowed');
});
