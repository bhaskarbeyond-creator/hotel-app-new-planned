/**
 * Focused contract + status tests for the pending worker earnings browser client.
 *
 * Run with: npx tsx --test src/domain/pendingWorkerEarningsClient.test.ts
 *
 * Scope:
 *   - the two pending worker earnings routes are the only endpoints these panels call
 *   - only the confirmed keyset parameters (`cursor`, `limit`) are ever sent
 *   - 200 / 401 / 403 / 503 outcomes are classified honestly
 *   - the ₹0 worker fee, no-worker-wallet and direct-DBT-only invariants fail closed
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PENDING_WORKER_MAX_LIMIT,
  PENDING_WORKER_STATEMENTS_PATH,
  PENDING_WORKER_ZERO_FEE_PATH,
  buildPendingWorkerEarningsQueryString,
  fetchPendingWorkerEarningsStatements,
  fetchPendingWorkerEarningsZeroFee,
  pendingWorkerEarningsItemSchema,
  pendingWorkerEarningsStatementsSchema,
  pendingWorkerEarningsZeroFeeSchema,
} from './pendingWorkerEarningsClient';
import { COOKIE_SESSION_MARKER } from './productApiClient';

interface CapturedCall {
  url: string;
  init: RequestInit | undefined;
}

function makeFetch(
  responder: (url: string) => { status: number; body: unknown }
): { fetchImpl: typeof fetch; calls: CapturedCall[] } {
  const calls: CapturedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    calls.push({ url, init });
    const { status, body } = responder(url);
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function okEnvelope(data: unknown): { status: number; body: unknown } {
  return { status: 200, body: { ok: true, data } };
}

function errorEnvelope(status: number, code: string, error: string) {
  return { status, body: { ok: false, code, error } };
}

const STATEMENTS_ITEM = {
  id: 'tracker-1',
  shiftCloseId: 'shift-close-1',
  bankAccountMasked: '****4321',
  upiHandleMasked: null,
  grossAmountPaise: '125000',
  bonusPaise: '25000',
  worker_fee_paise: '0',
  netPayoutPaise: '150000',
  status: 'PROCESSING',
  utrMasked: null,
  createdAt: '2026-12-27T10:00:00.000Z',
  updatedAt: '2026-12-27T10:05:00.000Z',
};

const STATEMENTS_ENVELOPE = {
  destinationId: 'worker.earnings.statements',
  workerUserId: 'worker-1',
  worker_fee_paise: '0',
  walletModel: 'NO_WORKER_WALLET',
  settlementRail: 'DIRECT_BANK_DBT',
  items: [STATEMENTS_ITEM],
  nextCursor: 'eyJ0cyI6IjIwMjYtMTItMjdUMTA6MDA6MDAuMDAwWiIsImlkIjoidHJhY2tlci0xIn0',
  limit: 25,
  defaultLimit: 25,
  maxLimit: 100,
};

const ZERO_FEE_ENVELOPE = {
  destinationId: 'worker.earnings.zero-fee',
  workerUserId: 'worker-1',
  worker_fee_paise: '0',
  zeroFeeForever: true,
  directDbtOnly: true,
  walletModel: 'NO_WORKER_WALLET',
  settlementRail: 'DIRECT_BANK_DBT',
  totalsScope: 'PAGE',
  totals: {
    grossAmountPaise: '125000',
    bonusPaise: '25000',
    worker_fee_paise: '0',
    netPayoutPaise: '150000',
  },
  items: [STATEMENTS_ITEM],
  nextCursor: null,
  limit: 25,
  defaultLimit: 25,
  maxLimit: 100,
};

test('[PENDING-EARN-01] Statements route: a 200 response is LIVE, schema-validated, and calls only the pending path', async () => {
  const { fetchImpl, calls } = makeFetch(() => okEnvelope(STATEMENTS_ENVELOPE));

  const res = await fetchPendingWorkerEarningsStatements(COOKIE_SESSION_MARKER, {}, fetchImpl);

  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.mode, 'LIVE');
  assert.equal(res.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${PENDING_WORKER_STATEMENTS_PATH}?limit=25`);
  assert.equal(calls[0].init?.credentials, 'include');
  assert.equal(res.data.items.length, 1);
  assert.equal(res.data.items[0].worker_fee_paise, '0');
  assert.equal(res.data.walletModel, 'NO_WORKER_WALLET');
  assert.equal(res.data.settlementRail, 'DIRECT_BANK_DBT');
  assert.equal(res.data.nextCursor, STATEMENTS_ENVELOPE.nextCursor);
});

test('[PENDING-EARN-02] Zero-fee route: the ₹0 fee, no-wallet and direct-DBT-only contract is proven by the response', async () => {
  const { fetchImpl, calls } = makeFetch(() => okEnvelope(ZERO_FEE_ENVELOPE));

  const res = await fetchPendingWorkerEarningsZeroFee(COOKIE_SESSION_MARKER, {}, fetchImpl);

  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.mode, 'LIVE');
  assert.equal(calls[0].url, `${PENDING_WORKER_ZERO_FEE_PATH}?limit=25`);
  assert.equal(res.data.zeroFeeForever, true);
  assert.equal(res.data.directDbtOnly, true);
  assert.equal(res.data.walletModel, 'NO_WORKER_WALLET');
  assert.equal(res.data.settlementRail, 'DIRECT_BANK_DBT');
  assert.equal(res.data.totalsScope, 'PAGE');
  assert.equal(res.data.totals.worker_fee_paise, '0');
  assert.equal(res.data.totals.netPayoutPaise, '150000');
});

test('[PENDING-EARN-03] Zero-value page: an empty statements/zero-fee page is a valid, honest, zero-totals contract', async () => {
  const emptyStatements = {
    ...STATEMENTS_ENVELOPE,
    items: [],
    nextCursor: null,
  };
  const emptyZeroFee = {
    ...ZERO_FEE_ENVELOPE,
    items: [],
    nextCursor: null,
    totals: {
      grossAmountPaise: '0',
      bonusPaise: '0',
      worker_fee_paise: '0',
      netPayoutPaise: '0',
    },
  };

  const statements = await fetchPendingWorkerEarningsStatements(
    COOKIE_SESSION_MARKER,
    {},
    makeFetch(() => okEnvelope(emptyStatements)).fetchImpl
  );
  assert.equal(statements.ok, true);
  if (statements.ok) {
    assert.deepEqual(statements.data.items, []);
    assert.equal(statements.data.nextCursor, null);
    assert.equal(statements.data.worker_fee_paise, '0');
  }

  const zeroFee = await fetchPendingWorkerEarningsZeroFee(
    COOKIE_SESSION_MARKER,
    {},
    makeFetch(() => okEnvelope(emptyZeroFee)).fetchImpl
  );
  assert.equal(zeroFee.ok, true);
  if (zeroFee.ok) {
    assert.deepEqual(zeroFee.data.items, []);
    assert.equal(zeroFee.data.totals.grossAmountPaise, '0');
    assert.equal(zeroFee.data.totals.bonusPaise, '0');
    assert.equal(zeroFee.data.totals.netPayoutPaise, '0');
    assert.equal(zeroFee.data.totals.worker_fee_paise, '0');
  }
});

test('[PENDING-EARN-04] HTTP status mapping: 401 and 503 are OFFLINE, 403 is a fail-closed ERROR', async () => {
  const unauthorized = await fetchPendingWorkerEarningsStatements(
    COOKIE_SESSION_MARKER,
    {},
    makeFetch(() => errorEnvelope(401, 'UNAUTHENTICATED', 'Authentication required')).fetchImpl
  );
  assert.equal(unauthorized.ok, false);
  if (!unauthorized.ok) {
    assert.equal(unauthorized.mode, 'OFFLINE');
    assert.equal(unauthorized.status, 401);
    assert.equal(unauthorized.code, 'UNAUTHENTICATED');
  }

  const forbidden = await fetchPendingWorkerEarningsZeroFee(
    COOKIE_SESSION_MARKER,
    {},
    makeFetch(() =>
      errorEnvelope(403, 'FORBIDDEN', 'Pending worker endpoints are strictly restricted')
    ).fetchImpl
  );
  assert.equal(forbidden.ok, false);
  if (!forbidden.ok) {
    assert.equal(forbidden.mode, 'ERROR');
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.code, 'FORBIDDEN');
  }

  const unavailable = await fetchPendingWorkerEarningsStatements(
    COOKIE_SESSION_MARKER,
    {},
    makeFetch(() => errorEnvelope(503, 'DB_UNAVAILABLE', 'Database unavailable')).fetchImpl
  );
  assert.equal(unavailable.ok, false);
  if (!unavailable.ok) {
    assert.equal(unavailable.mode, 'OFFLINE');
    assert.equal(unavailable.status, 503);
  }
});

test('[PENDING-EARN-05] Strict schemas fail closed on fee, wallet, rail, key and paise drift', () => {
  assert.equal(
    pendingWorkerEarningsStatementsSchema.safeParse({
      ...STATEMENTS_ENVELOPE,
      worker_fee_paise: '5',
    }).success,
    false,
    'A nonzero contractual worker fee must be rejected'
  );
  assert.equal(
    pendingWorkerEarningsStatementsSchema.safeParse({
      ...STATEMENTS_ENVELOPE,
      items: [{ ...STATEMENTS_ITEM, worker_fee_paise: '5' }],
    }).success,
    false,
    'A nonzero worker fee on a row must be rejected'
  );
  assert.equal(
    pendingWorkerEarningsZeroFeeSchema.safeParse({
      ...ZERO_FEE_ENVELOPE,
      totals: { ...ZERO_FEE_ENVELOPE.totals, worker_fee_paise: '100' },
    }).success,
    false,
    'A nonzero fee in the zero-fee totals must be rejected'
  );
  assert.equal(
    pendingWorkerEarningsStatementsSchema.safeParse({
      ...STATEMENTS_ENVELOPE,
      walletModel: 'WORKER_WALLET',
    }).success,
    false,
    'A worker wallet model must be rejected'
  );
  assert.equal(
    pendingWorkerEarningsZeroFeeSchema.safeParse({
      ...ZERO_FEE_ENVELOPE,
      settlementRail: 'WORKER_WALLET',
    }).success,
    false,
    'A non-direct-DBT settlement rail must be rejected'
  );
  assert.equal(
    pendingWorkerEarningsStatementsSchema.safeParse({
      ...STATEMENTS_ENVELOPE,
      zeroFeeForever: true,
    }).success,
    false,
    'Unknown envelope keys must be rejected'
  );
  assert.equal(
    pendingWorkerEarningsItemSchema.safeParse({
      ...STATEMENTS_ITEM,
      grossAmountPaise: '12.5',
    }).success,
    false,
    'A fractional paise amount must be rejected'
  );
  assert.equal(
    pendingWorkerEarningsItemSchema.safeParse({
      ...STATEMENTS_ITEM,
      grossAmountPaise: 125000,
    }).success,
    false,
    'A numeric paise amount must be rejected — paise travel as decimal strings'
  );
  assert.equal(
    pendingWorkerEarningsStatementsSchema.safeParse({ ...STATEMENTS_ENVELOPE, limit: 0 }).success,
    false,
    'An out-of-range page limit must be rejected'
  );
  assert.equal(
    pendingWorkerEarningsStatementsSchema.safeParse({
      ...STATEMENTS_ENVELOPE,
      defaultLimit: 50,
    }).success,
    false,
    'A drifted server default limit must be rejected'
  );
});

test('[PENDING-EARN-06] Paise stay exact decimal strings and convert to BigInt without precision loss', () => {
  const huge = '9007199254740993';
  const parsed = pendingWorkerEarningsItemSchema.safeParse({
    ...STATEMENTS_ITEM,
    grossAmountPaise: huge,
    netPayoutPaise: huge,
  });
  assert.equal(parsed.success, true);
  if (!parsed.success) return;
  assert.equal(parsed.data.grossAmountPaise, huge);
  assert.equal(BigInt(parsed.data.grossAmountPaise), 9007199254740993n);
  // This amount sits beyond the 2^53-1 safe-integer ceiling, so a float round-trip could
  // not hold it exactly — the decimal string must survive to the BigInt boundary intact.
  assert.equal(9007199254740993n > BigInt(Number.MAX_SAFE_INTEGER), true);
  assert.equal(parsed.data.worker_fee_paise, '0');
  assert.equal(BigInt(parsed.data.worker_fee_paise), 0n);
});

test('[PENDING-EARN-07] Pagination sends only the confirmed keyset parameters and never a worker identifier', async () => {
  const { fetchImpl, calls } = makeFetch(() => okEnvelope(STATEMENTS_ENVELOPE));

  await fetchPendingWorkerEarningsStatements(
    COOKIE_SESSION_MARKER,
    { limit: 50, cursor: STATEMENTS_ENVELOPE.nextCursor },
    fetchImpl
  );

  assert.equal(calls.length, 1);
  const parsed = new URL(calls[0].url, 'http://127.0.0.1');
  assert.equal(parsed.pathname, PENDING_WORKER_STATEMENTS_PATH);
  assert.equal(parsed.searchParams.get('limit'), '50');
  assert.equal(parsed.searchParams.get('cursor'), STATEMENTS_ENVELOPE.nextCursor);
  for (const forbidden of ['workerId', 'workerUserId', 'userId', 'tenantId', 'sort', 'dir', 'status']) {
    assert.equal(
      parsed.searchParams.has(forbidden),
      false,
      `The pending worker earnings routes must never send '${forbidden}'`
    );
  }
});

test('[PENDING-EARN-08] The query builder defaults to 25, clamps to 100 and drops a blank cursor', () => {
  assert.equal(buildPendingWorkerEarningsQueryString(), '?limit=25');
  assert.equal(buildPendingWorkerEarningsQueryString({}), '?limit=25');
  assert.equal(buildPendingWorkerEarningsQueryString({ limit: 500 }), `?limit=${PENDING_WORKER_MAX_LIMIT}`);
  assert.equal(buildPendingWorkerEarningsQueryString({ limit: 0 }), '?limit=1');
  assert.equal(buildPendingWorkerEarningsQueryString({ cursor: '   ' }), '?limit=25');
  assert.equal(
    buildPendingWorkerEarningsQueryString({ limit: 10, cursor: 'abc' }),
    '?limit=10&cursor=abc'
  );
});
