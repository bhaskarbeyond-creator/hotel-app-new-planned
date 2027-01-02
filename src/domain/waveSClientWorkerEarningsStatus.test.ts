/**
 * C4 — the real `/api/v1/pending/worker/earnings/status` client (`worker.earnings.status`).
 *
 * This binding previously did not exist on the browser side at all: the panel that is mounted for
 * worker.earnings.status only read the Wave-S payout tracker / summary routes. These tests pin the new
 * client against the server's actual contract (server/v4PendingWorkerApi.ts) and against the safety
 * properties the CPO asked for: strict Zod, BigInt decimal-string paise, literal ₹0 worker fee,
 * NO_WORKER_WALLET, DIRECT_BANK_DBT, NO mock fallback, and fail-closed 401/403/503.
 *
 * Falsification (each mutation re-run against this file):
 *   - delete the client export / point the path at another route        -> tests 1, 2 red
 *   - loosen the schema (literal '0' -> string, decimal regex -> number) -> test 3 red
 *   - return fixture data instead of { ok: false } on error statuses     -> test 4 red
 *   - use Number() in the totals helper                                  -> test 5 red
 *   - drop the panel's previewData: null / the wired loader              -> test 6 red
 *   - remove a locale key                                                -> test 7 red
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  WORKER_EARNINGS_STATUS_PATH,
  fetchWorkerEarningsStatus,
  sumWorkerEarningsStatusPaise,
  workerEarningsStatusListSchema,
  type WorkerEarningsStatusList,
} from './waveSClient';
import { shouldApplyResourceResponse } from '../hooks/usePilotOpsResource';
import { featureText, loadFeatureLocale } from '../i18n/featureLocales';

const ROOT = process.cwd();

function validPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    destinationId: 'worker.earnings.status',
    workerUserId: '22222222-2222-4222-8222-222222222222',
    worker_fee_paise: '0',
    walletModel: 'NO_WORKER_WALLET',
    settlementRail: 'DIRECT_BANK_DBT',
    items: [
      {
        shiftCloseId: null,
        bankAccountMasked: 'XXXX1234',
        upiHandleMasked: null,
        grossAmountPaise: '185000',
        bonusPaise: '0',
        worker_fee_paise: '0',
        netPayoutPaise: '185000',
        status: 'SCHEDULED_SANDBOX',
        utrMasked: null,
        createdAt: '2027-01-02T09:00:00.000Z',
        updatedAt: '2027-01-02T09:00:00.000Z',
      },
    ],
    nextCursor: null,
    limit: 25,
    defaultLimit: 25,
    maxLimit: 100,
    ...overrides,
  };
}

// pilotOpsFetch rejects any credential that is not a JWT-shaped bearer token or a cookie-session marker
// (usesBearer throws INVALID_AUTH_TOKEN) — so the tests must use a realistically shaped token.
const SESSION_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIyMjIyMjIyMiJ9';

function stubFetch(response: { status: number; body: unknown }, capture: { url?: string; headers?: Record<string, string>; credentials?: string; calls?: number } = {}) {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capture.calls = (capture.calls ?? 0) + 1;
    capture.url = String(input);
    capture.credentials = String(init?.credentials ?? '');
    capture.headers = (init?.headers ?? {}) as Record<string, string>;
    return new Response(JSON.stringify(response.body), {
      status: response.status,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  return { restore: () => { globalThis.fetch = original; }, capture };
}

test('[C4-1] the client binds the real pending route and mirrors the server invariants literally', async () => {
  assert.equal(WORKER_EARNINGS_STATUS_PATH, '/api/v1/pending/worker/earnings/status');

  const serverSrc = fs.readFileSync(path.join(ROOT, 'server', 'v4PendingWorkerApi.ts'), 'utf8');
  for (const literal of [
    "worker_fee_paise: '0' as const",
    "walletModel: 'NO_WORKER_WALLET' as const",
    "settlementRail: 'DIRECT_BANK_DBT' as const",
  ]) {
    assert.ok(serverSrc.includes(literal), `server must still emit ${literal}`);
  }
  const clientSrc = fs.readFileSync(path.join(ROOT, 'src', 'domain', 'waveSClient.ts'), 'utf8');
  assert.ok(clientSrc.includes("z.literal('worker.earnings.status')"), 'client pins the destinationId');
  assert.ok(clientSrc.includes("z.literal('0')"), 'client pins the ₹0 worker fee as a literal');
  assert.ok(clientSrc.includes("z.literal('NO_WORKER_WALLET')"));
  assert.ok(clientSrc.includes("z.literal('DIRECT_BANK_DBT')"));
  assert.ok(
    clientSrc.includes('z.regex(/^(?:0|[1-9]\\d*)$/)') || clientSrc.includes('z.regex(/^(?:0|[1-9]\\d*)$/)'),
    'paise must be validated as an unsigned decimal string, never a float or a Number'
  );
});

test('[C4-2] a valid live payload parses and is fetched from the bound path with the session credential', async () => {
  const { restore, capture } = stubFetch({ status: 200, body: { ok: true, data: validPayload() } });
  try {
    const res = await fetchWorkerEarningsStatus(SESSION_TOKEN, { limit: 25 });
    assert.equal(res.ok, true, res.ok ? '' : `mode=${res.mode} code=${res.code} error=${res.error}`);
    assert.equal(capture.url, `${WORKER_EARNINGS_STATUS_PATH}?limit=25`);
    assert.equal(
      (capture.url?.match(/\?/g) ?? []).length,
      1,
      'exactly one query separator — a doubled "?" would 404 against the real route'
    );
    assert.equal(capture.credentials, 'omit', 'a bearer credential is sent as a header, never as a cookie');
    const authHeader = Object.entries(capture.headers ?? {}).find(([k]) => k.toLowerCase() === 'authorization')?.[1] ?? '';
    assert.match(String(authHeader), /^Bearer eyJhbGci/, 'the session credential is sent as a Bearer header');

    // Keyset cursor passthrough + the shared clamp.
    const cur = stubFetch({ status: 200, body: { ok: true, data: validPayload({ items: [], nextCursor: null }) } });
    await fetchWorkerEarningsStatus(SESSION_TOKEN, { limit: 250, cursor: '2027-01-02T09:00:00.000Z|shift-close-9' });
    assert.equal(
      cur.capture.url,
      `${WORKER_EARNINGS_STATUS_PATH}?limit=100&cursor=${encodeURIComponent('2027-01-02T09:00:00.000Z|shift-close-9')}`
    );
    cur.restore();
    assert.ok(res.ok && res.mode === 'LIVE' && res.status === 200);
    assert.equal(res.data.items.length, 1);
    assert.equal(res.data.walletModel, 'NO_WORKER_WALLET');
  } finally {
    restore();
  }
});

test('[C4-3] strict schema: every invariant violation is INVALID_RESPONSE_SCHEMA with zero data surfaced', async () => {
  const badPayloads: Array<[string, Record<string, unknown>]> = [
    ['non-zero top-level worker fee', validPayload({ worker_fee_paise: '1' })],
    ['non-zero item worker fee', validPayload({ items: [itemWith({ worker_fee_paise: '1' })] })],
    ['float paise', validPayload({ items: [itemWith({ grossAmountPaise: '12.50' })] })],
    ['negative paise', validPayload({ items: [itemWith({ netPayoutPaise: '-5' })] })],
    ['Number-typed paise', validPayload({ items: [itemWith({ bonusPaise: 100 })] })],
    ['worker wallet model', validPayload({ walletModel: 'WORKER_WALLET' })],
    ['non-DBT settlement rail', validPayload({ settlementRail: 'UPI' })],
    ['foreign destinationId', validPayload({ destinationId: 'worker.earnings.history' })],
  ];

  for (const [label, body] of badPayloads) {
    const { restore } = stubFetch({ status: 200, body: { ok: true, data: body } });
    try {
      const res = await fetchWorkerEarningsStatus(SESSION_TOKEN);
      assert.equal(res.ok, false, `${label}: a payload that contradicts the invariant must never be accepted`);
      assert.ok(!('data' in res), `${label}: no data may be handed to the UI`);
    } finally {
      restore();
    }
  }

  // And directly on the schema, so the pin survives a client refactor.
  const parsed = workerEarningsStatusListSchema.safeParse(validPayload({ worker_fee_paise: '2' }));
  assert.equal(parsed.success, false);
});

test('[C4-4] fail-closed on 401/403/503/schema-invalid/network/token-rejected: never any data, never a mock', async () => {
  const cases: Array<{
    label: string;
    status: number;
    body: unknown;
    token?: string | null;
    throwOnFetch?: boolean;
    mode: 'OFFLINE' | 'ERROR';
    code: string;
  }> = [
    { label: '401', status: 401, body: { code: 'UNAUTHORIZED', error: 'Sign in required' }, mode: 'OFFLINE', code: 'UNAUTHORIZED' },
    { label: '403', status: 403, body: { code: 'FORBIDDEN', error: 'Denied' }, mode: 'ERROR', code: 'FORBIDDEN' },
    { label: '503', status: 503, body: { code: 'DB_UNAVAILABLE', error: 'Unavailable' }, mode: 'OFFLINE', code: 'DB_UNAVAILABLE' },
    { label: '200 but ok:false envelope', status: 200, body: { ok: false, data: validPayload() }, mode: 'ERROR', code: 'HTTP_200' },
    { label: '200 but wrong shape', status: 200, body: { ok: true, data: { nope: true } }, mode: 'ERROR', code: 'INVALID_RESPONSE_SCHEMA' },
  ];

  for (const c of cases) {
    const capture: { calls?: number } = {};
    const { restore } = stubFetch({ status: c.status, body: c.body }, capture);
    try {
      const res = await fetchWorkerEarningsStatus(SESSION_TOKEN);
      assert.equal(res.ok, false, `${c.label}: must not report success`);
      if (!res.ok) {
        assert.equal(res.mode, c.mode, `${c.label}: mode must reflect pilotOpsFetch's honest classification`);
        assert.equal(res.code, c.code, `${c.label}: code must be preserved`);
        assert.ok(c.status !== 200 || capture.calls === 1, `${c.label}: the route must actually have been called`);
      }
      assert.ok(!('data' in res), `${c.label}: no payload may reach the UI`);
    } finally {
      restore();
    }
  }

  // Network failure -> OFFLINE with status 0.
  const original = globalThis.fetch;
  globalThis.fetch = (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch;
  try {
    const res = await fetchWorkerEarningsStatus(SESSION_TOKEN);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.mode, 'OFFLINE');
      assert.equal(res.status, 0);
      assert.equal(res.code, 'NETWORK_ERROR');
    }
  } finally {
    globalThis.fetch = original;
  }

  // A malformed credential is rejected before any request is made (no silent fallback).
  const capture: { calls?: number } = {};
  const { restore } = stubFetch({ status: 200, body: { ok: true, data: validPayload() } }, capture);
  try {
    const res = await fetchWorkerEarningsStatus('not-a-session-token');
    assert.equal(res.ok, false);
    assert.equal(capture.calls ?? 0, 0, 'the request must not be attempted with a rejected credential');
    if (!res.ok) assert.equal(res.code, 'INVALID_AUTH_TOKEN');
  } finally {
    restore();
  }

  // Cookie-session mode (no bearer) still calls the real route and never fabricates data.
  const cookieCapture: { credentials?: string; calls?: number } = {};
  const { restore: restoreCookie } = stubFetch({ status: 503, body: { code: 'DB_UNAVAILABLE', error: 'x' } }, cookieCapture);
  try {
    const res = await fetchWorkerEarningsStatus(null);
    assert.equal(cookieCapture.credentials, 'include', 'cookie sessions must include credentials');
    assert.equal(cookieCapture.calls, 1);
    assert.equal(res.ok, false);
  } finally {
    restoreCookie();
  }
});

test('[C4-5] totals are exact BigInt decimal arithmetic, above 2^53 included, and never invented', () => {
  const huge = {
    ...validPayload(),
    items: [
      itemWith({ grossAmountPaise: '9007199254740993', bonusPaise: '2', netPayoutPaise: '9007199254740995' }),
      itemWith({ grossAmountPaise: '7', bonusPaise: '1', netPayoutPaise: '8' }),
    ],
  } as unknown as WorkerEarningsStatusList;

  const totals = sumWorkerEarningsStatusPaise(huge);
  assert.equal(totals.grossPaise, '9007199254741000');
  assert.equal(totals.bonusPaise, '3');
  assert.equal(totals.netPayoutPaise, '9007199254741003');
  assert.equal(totals.workerFeePaise, '0', 'the ₹0 worker fee is a constant, not a sum');
  // A Number-based implementation would silently lose these units.
  assert.notEqual(BigInt(totals.netPayoutPaise), BigInt(Math.round(Number(totals.netPayoutPaise))));

  // Defence in depth: the ₹0 fee invariant is asserted by the helper itself, not only by the schema, so a
  // payload that bypasses validation (or a future looser schema) still cannot produce silent fee totals.
  const tampered = {
    ...validPayload(),
    items: [itemWith({ worker_fee_paise: '50' })],
  } as unknown as WorkerEarningsStatusList;
  assert.throws(
    () => sumWorkerEarningsStatusPaise(tampered),
    /WORKER_FEE_INVARIANT_VIOLATION/,
    'a non-zero worker fee must throw, never be summed into payouts'
  );

  const empty = sumWorkerEarningsStatusPaise(null);
  assert.deepEqual(empty, { grossPaise: '0', bonusPaise: '0', workerFeePaise: '0', netPayoutPaise: '0' });
});

function itemWith(overrides: Record<string, string | number>): Record<string, unknown> {
  return {
    shiftCloseId: null,
    bankAccountMasked: 'XXXX1234',
    upiHandleMasked: null,
    grossAmountPaise: '185000',
    bonusPaise: '0',
    worker_fee_paise: '0',
    netPayoutPaise: '185000',
    status: 'PAID',
    utrMasked: null,
    createdAt: '2027-01-02T09:00:00.000Z',
    updatedAt: '2027-01-02T09:00:00.000Z',
    ...overrides,
  };
}

test('[C4-6] the mounted panel calls the real route, keeps previewData null, and exposes an honest live/offline marker', () => {
  const panel = fs.readFileSync(
    path.join(ROOT, 'src', 'components', 'gm25', 'payments', 'WorkerEarningsStatusPanel.tsx'),
    'utf8'
  );
  assert.ok(panel.includes('fetchWorkerEarningsStatus'), 'the panel must call the real client');
  assert.ok(panel.includes('workerEarningsStatusListSchema'), 'and validate it with the strict schema');
  const block = panel.slice(panel.indexOf('const earningsStatusRes = usePilotOpsResource'));
  assert.ok(block.slice(0, 700).includes('previewData: null'), 'zero mock fallback: no preview payload for this resource');
  assert.ok(panel.includes('data-testid="worker-earnings-status-source"'), 'a testable live/offline marker exists');
  assert.ok(panel.includes("data-live={earningsStatusLive ? 'true' : 'false'}"));
  assert.ok(
    panel.includes('earningsStatusLive && earningsStatusTotals'),
    'totals render only from a live response'
  );
  // i18n must be used, not hardcoded-only copy, for the newly added strings.
  assert.ok(panel.includes('useFeatureText'), 'the new copy goes through the locale layer');
});

test('[C4-7] all five locales carry the new strings, and the panel\'s inline English equals feature.en', async () => {
  // featureText reads a lazily-activated dictionary; the Indic packs are deliberately absent from the
  // English entry graph, so the packs must be loaded before they can resolve.
  for (const locale of ['te', 'hi', 'ta', 'kn'] as const) {
    await loadFeatureLocale(locale);
  }
  const keys = [
    'earnings.status.sourceLive',
    'earnings.status.sourceOffline',
    'earnings.status.totalsLabel',
    'earnings.status.rails',
  ];
  const panelPath = path.join(ROOT, 'src', 'components', 'gm25', 'payments', 'WorkerEarningsStatusPanel.tsx');
  const panel = fs.readFileSync(panelPath, 'utf8');
  const { featureEn } = await import('../i18n/feature.en');
  for (const key of keys) {
    // featureText('en') is served by the inline fallback (the Indic packs are lazily activated, English is
    // not), so a drift between the call site and feature.en changes what users see while tests stay green.
    const call = new RegExp(`ft\\(\n?\\s*'${key.replace('.', '\\.')}',\\s*\\n?\\s*'((?:[^'\\\\]|\\\\.)*)'`).exec(panel);
    assert.ok(call, `${panelPath} must call ft() with an explicit English fallback for ${key}`);
    assert.equal(call[1], featureEn[key as keyof typeof featureEn], `${key} inline English drift`);
  }

  const english = 'Live route: GET /api/v1/pending/worker/earnings/status';
  for (const locale of ['en', 'te', 'hi', 'ta', 'kn'] as const) {
    const file = fs.readFileSync(path.join(ROOT, 'src', 'i18n', `feature.${locale}.ts`), 'utf8');
    for (const key of keys) {
      assert.ok(file.includes(`"${key}"`), `${locale} must define ${key}`);
    }
    if (locale !== 'en') {
      const got = featureText(locale as never, 'earnings.status.sourceLive', english);
      assert.notEqual(got, english, `${locale} must not fall back to English for ${'earnings.status.sourceLive'}`);
      assert.ok(String(got).includes('/api/v1/pending/worker/earnings/status'));
    }
  }
});

test('[C4-8] stale-session responses are fenced out by the generation guard the panel relies on', () => {
  // The panel's resource is read through usePilotOpsResource, whose sessionGenRef bumps whenever the
  // auth token changes or clears. A response captured under an older generation must never be applied.
  assert.equal(shouldApplyResourceResponse(3, 2, 5, 5), false, 'signed-out / switched account');
  assert.equal(shouldApplyResourceResponse(3, 3, 6, 5), false, 'out-of-order response within a session');
  assert.equal(shouldApplyResourceResponse(3, 3, 5, 5), true, 'only the current generation applies');
});
