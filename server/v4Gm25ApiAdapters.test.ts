import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createSessionGenRef,
  generateCsprngIdempotencyKey,
  gm25RequestJson,
  parseDecimalBigIntPaise,
  serializeDecimalBigIntPaise,
  type FetchLike,
} from '../src/domain/gm25/gm25HttpCore.ts';
import {
  commitAgencyMidEventSwap,
  fetchAdminOpsApprovals,
  fetchBuyerGateCheckouts,
  fetchGovernanceSettings,
  fetchStandbyCallouts,
  submitAdminOpsDecision,
  submitBuyerQuickRebook,
  syncWorkerOfflineScan,
  updateGovernanceSettings,
} from '../src/domain/gm25/gm25OpsAdapter.ts';
import {
  fetchDirectBankPayoutTracker,
  fetchGstTdsInvoices,
  findForbiddenWalletLeak,
  submitSettlementCallbackReplay,
} from '../src/domain/gm25/gm25SettlementAdapter.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GM25_DOMAIN_DIR = path.resolve(__dirname, '../src/domain/gm25');

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function getHeader(init: RequestInit | undefined, name: string): string | undefined {
  const headers = init?.headers as Record<string, string> | undefined;
  return headers?.[name];
}

test('PACK-W128-01: static hygiene enforces zero Math.random, zero Number/parseFloat money casts, zero CSS, zero sinks', () => {
  const files = ['gm25HttpCore.ts', 'gm25OpsAdapter.ts', 'gm25SettlementAdapter.ts'];
  for (const name of files) {
    const src = fs.readFileSync(path.join(GM25_DOMAIN_DIR, name), 'utf8');
    assert.equal(/\bMath\.random\s*\(/.test(src), false, `${name} must never use Math.random`);
    assert.equal(/\bparseFloat\s*\(/.test(src), false, `${name} must never use parseFloat`);
    assert.equal(/\bNumber\s*\(/.test(src), false, `${name} must never use Number()`);
    assert.equal(/\.css['"]/.test(src), false, `${name} must have zero CSS imports`);
    assert.equal(/\bdark:/.test(src), false, `${name} must have zero dark-mode utilities`);
    assert.equal(src.includes(`${'dangerously'}${'SetInnerHTML'}`), false);
    assert.equal(src.includes(`${'pending'}${'Blueprints'}`), false);
  }
});

test('PACK-W128-02: all GET and mutating calls unconditionally pass credentials: include', async () => {
  const seenInits: RequestInit[] = [];
  const fetchImpl: FetchLike = async (_url, init) => {
    if (init) seenInits.push(init);
    return jsonResponse({ ok: true });
  };
  const sessionGenRef = createSessionGenRef(1);
  const validateResponse = (raw: unknown) => ({ ok: true as const, data: raw });

  await gm25RequestJson({
    method: 'GET',
    path: '/api/v1/final-ops/admin/ping',
    context: { sessionGenRef, fetchImpl },
    validateResponse,
  });
  await gm25RequestJson({
    method: 'POST',
    path: '/api/v1/final-ops/admin/ping',
    context: { sessionGenRef, fetchImpl, csrfToken: 'csrf_token_abc123' },
    body: { x: 1 },
    validateResponse,
  });

  assert.equal(seenInits.length, 2);
  assert.equal(seenInits[0].credentials, 'include');
  assert.equal(seenInits[1].credentials, 'include');
});

test('PACK-W128-03: all mutating methods (POST/PUT/PATCH/DELETE) require X-CSRF-Token and fail closed cleanly when absent', async () => {
  let fetchCalled = false;
  const fetchImpl: FetchLike = async () => {
    fetchCalled = true;
    return jsonResponse({ ok: true });
  };
  const sessionGenRef = createSessionGenRef(1);

  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
    const blocked = await gm25RequestJson({
      method,
      path: '/api/v1/governance-settings/current',
      context: { sessionGenRef, fetchImpl, csrfToken: '   ' },
      validateResponse: (raw) => ({ ok: true as const, data: raw }),
    });
    assert.equal(blocked.ok, false);
    if (!blocked.ok) {
      assert.equal(blocked.kind, 'FORBIDDEN');
      assert.equal(blocked.status, 403);
      assert.equal(blocked.code, 'CSRF_TOKEN_REQUIRED');
    }
  }
  assert.equal(fetchCalled, false);
});

test('PACK-W128-04: mutating requests attach unique CSPRNG Idempotency-Key and reject malformed custom keys', async () => {
  const k1 = generateCsprngIdempotencyKey();
  const k2 = generateCsprngIdempotencyKey();
  assert.match(k1, /^gm25_[0-9a-f-]+$/);
  assert.notEqual(k1, k2);

  const capturedKeys: string[] = [];
  const fetchImpl: FetchLike = async (_url, init) => {
    capturedKeys.push(getHeader(init, 'Idempotency-Key') ?? '');
    return jsonResponse({ ok: true });
  };
  const sessionGenRef = createSessionGenRef(1);

  const r1 = await gm25RequestJson({
    method: 'POST',
    path: '/api/v1/final-ops/admin/act',
    context: { sessionGenRef, fetchImpl, csrfToken: 'csrf_ok' },
    body: { a: 1 },
    validateResponse: (raw) => ({ ok: true as const, data: raw }),
  });
  const r2 = await gm25RequestJson({
    method: 'DELETE',
    path: '/api/v1/final-ops/admin/act/1',
    context: { sessionGenRef, fetchImpl, csrfToken: 'csrf_ok' },
    validateResponse: (raw) => ({ ok: true as const, data: raw }),
  });

  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(capturedKeys.length, 2);
  assert.match(capturedKeys[0], /^gm25_/);
  assert.notEqual(capturedKeys[0], capturedKeys[1]);

  const badKey = await gm25RequestJson({
    method: 'POST',
    path: '/api/v1/final-ops/admin/act',
    context: { sessionGenRef, fetchImpl, csrfToken: 'csrf_ok', idempotencyKey: 'short' },
    validateResponse: (raw) => ({ ok: true as const, data: raw }),
  });
  assert.equal(badKey.ok, false);
  if (!badKey.ok) assert.equal(badKey.code, 'INVALID_IDEMPOTENCY_KEY');
});

test('PACK-W128-05: sessionGenRef bumps mid-flight drop late responses deterministically', async () => {
  const sessionGenRef = createSessionGenRef(1);
  const fetchImpl: FetchLike = async () => {
    sessionGenRef.bump(); // simulate sign-out / tenant switch while request in-flight
    return jsonResponse({
      tenantId: 'ten_01',
      offlineQrTtlMinutes: 15,
      makerCheckerMandatory: true,
      updatedAt: '2026-04-12T10:00:00.000Z',
    });
  };

  const lateRes = await fetchGovernanceSettings({ sessionGenRef, fetchImpl });
  assert.equal(lateRes.ok, false);
  if (!lateRes.ok) {
    assert.equal(lateRes.kind, 'STALE_SESSION');
    assert.equal(lateRes.code, 'STALE_SESSION_DROPPED');
    assert.equal(lateRes.droppedStaleResponse, true);
  }
});

test('PACK-W128-06: parseDecimalBigIntPaise parses >MAX_SAFE_INTEGER cleanly and rejects floats/scientific notation/NaN', () => {
  const hugeStr = '900719925474099999123';
  const parsedHuge = parseDecimalBigIntPaise(hugeStr, 'amountPaise');
  assert.equal(parsedHuge.ok, true);
  if (parsedHuge.ok) {
    assert.equal(parsedHuge.value, 900_719_925_474_099_999_123n);
    assert.equal(serializeDecimalBigIntPaise(parsedHuge.value, 'amountPaise'), hugeStr);
  }

  for (const bad of [
    12000,
    12.5,
    '12.50',
    '1e6',
    'NaN',
    'Infinity',
    '-500',
    '007',
    ' 100 ',
    '',
    null,
  ]) {
    const res = parseDecimalBigIntPaise(bad, 'amountPaise');
    assert.equal(res.ok, false, `Should reject ${String(bad)}`);
  }
});

test('PACK-W128-07: typed error envelopes classify 401, 403, 409, 503 schema-hold, OFFLINE, and INVALID_RESPONSE', async () => {
  const sessionGenRef = createSessionGenRef(1);
  const validateResponse = (raw: unknown) =>
    typeof raw === 'object' && raw !== null && 'valid' in raw
      ? { ok: true as const, data: raw }
      : { ok: false as const, code: 'INVALID_RESPONSE', message: 'Missing valid flag' };

  const cases = [
    { status: 401, body: { code: 'SESSION_EXPIRED', message: 'Sign in required' }, kind: 'UNAUTHENTICATED' },
    { status: 403, body: { code: 'ROLE_FORBIDDEN', message: 'Not allowed' }, kind: 'FORBIDDEN' },
    { status: 409, body: { code: 'SEAT_VERSION_CONFLICT', message: 'Stale row' }, kind: 'CONFLICT' },
    { status: 503, body: { code: 'SCHEMA_HOLD_033', message: 'Migration pending' }, kind: 'SERVICE_UNAVAILABLE' },
  ] as const;

  for (const c of cases) {
    const res = await gm25RequestJson({
      method: 'GET',
      path: '/api/v1/final-ops/admin/approvals',
      context: { sessionGenRef, fetchImpl: async () => jsonResponse(c.body, c.status) },
      validateResponse,
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.kind, c.kind);
      assert.equal(res.status, c.status);
      assert.equal(res.code, c.body.code);
    }
  }

  // Network/Offline throw
  const offlineRes = await gm25RequestJson({
    method: 'GET',
    path: '/api/v1/final-ops/admin/approvals',
    context: {
      sessionGenRef,
      fetchImpl: async () => {
        throw new TypeError('Failed to fetch');
      },
    },
    validateResponse,
  });
  assert.equal(offlineRes.ok, false);
  if (!offlineRes.ok) {
    assert.equal(offlineRes.kind, 'OFFLINE');
    assert.equal(offlineRes.retryable, true);
  }

  // Malformed JSON / Schema mismatch
  const badJsonRes = await gm25RequestJson({
    method: 'GET',
    path: '/api/v1/final-ops/admin/approvals',
    context: {
      sessionGenRef,
      fetchImpl: async () => new Response('not-json', { status: 200 }),
    },
    validateResponse,
  });
  assert.equal(badJsonRes.ok, false);
  if (!badJsonRes.ok) {
    assert.equal(badJsonRes.kind, 'INVALID_RESPONSE');
    assert.equal(badJsonRes.code, 'INVALID_JSON');
  }
});

test('PACK-W128-08: gm25OpsAdapter hits all 6 /api/v1/* route families with strict BigInt parsing and invariant checks', async () => {
  const routesCalled: string[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    routesCalled.push(`${init?.method ?? 'GET'} ${url}`);
    if (url === '/api/v1/final-ops/admin/approvals') {
      return jsonResponse({
        items: [
          {
            approvalId: 'apr_01',
            actionType: 'MANUAL_OT_OVERRIDE',
            status: 'PENDING_CHECKER',
            makerId: 'sup_01',
            amountImpactPaise: '5000',
            createdAt: '2026-04-12T10:00:00.000Z',
          },
        ],
      });
    }
    if (url.endsWith('/decide')) {
      return jsonResponse({
        approvalId: 'apr_01',
        status: 'APPROVED',
        decidedBy: 'admin_02',
        decidedAt: '2026-04-12T10:05:00.000Z',
      });
    }
    if (url.includes('/gate-checkouts')) {
      return jsonResponse({
        items: [
          {
            checkoutId: 'chk_01',
            bookingId: 'bk_01',
            zoneCode: 'HALL_A',
            workerMaskedAlias: 'WKR-1042',
            status: 'VERIFIED',
            earnedWagePaise: '96000',
            workerFeePaise: '0',
          },
        ],
      });
    }
    if (url.endsWith('/quick-rebook')) {
      return jsonResponse({
        bookingId: 'bk_02',
        quoteId: 'q_01',
        grandTotalPayablePaise: '1180000',
        workerFeePaise: '0',
        createdAt: '2026-04-12T10:10:00.000Z',
      });
    }
    if (url.endsWith('/swap')) {
      return jsonResponse({
        swapId: 'swp_01',
        seatId: 'seat_01',
        newSeatVersion: 2,
        preservedEarnedWagePaise: '48000',
      });
    }
    if (url.endsWith('/offline-sync')) {
      return jsonResponse({
        receiptId: 'rcp_01',
        receiptCode: 'RCPT-8812',
        serverVerifiedAt: '2026-04-12T10:12:00.000Z',
        verificationSource: 'GATE_QR',
      });
    }
    if (url.startsWith('/api/v1/standby-callouts/')) {
      return jsonResponse({
        items: [
          {
            batchId: 'bat_01',
            bookingId: 'bk_01',
            zoneCode: 'BASEMENT_B2',
            status: 'OPEN',
            headcountNeeded: 2,
          },
        ],
      });
    }
    return jsonResponse({
      tenantId: 'ten_01',
      offlineQrTtlMinutes: 15,
      makerCheckerMandatory: true,
      updatedAt: '2026-04-12T10:15:00.000Z',
    });
  };

  const ctx = { sessionGenRef: createSessionGenRef(1), fetchImpl, csrfToken: 'csrf_token_999' };

  const adminList = await fetchAdminOpsApprovals(ctx);
  assert.equal(adminList.ok, true);
  if (adminList.ok) assert.equal(adminList.data[0].amountImpactPaise, 5000n);

  const adminDec = await submitAdminOpsDecision(ctx, {
    approvalId: 'apr_01',
    decision: 'APPROVE',
    reason: 'Verified attendance proof',
  });
  assert.equal(adminDec.ok, true);

  const buyerCheckouts = await fetchBuyerGateCheckouts(ctx, 'bk_01');
  assert.equal(buyerCheckouts.ok, true);
  if (buyerCheckouts.ok) assert.equal(buyerCheckouts.data[0].earnedWagePaise, 96_000n);

  const rebook = await submitBuyerQuickRebook(ctx, {
    sourceBookingId: 'bk_01',
    quoteId: 'q_01',
    headcount: 10,
    grandTotalPayablePaise: 1_180_000n,
    workerFeePaise: 0n,
  });
  assert.equal(rebook.ok, true);
  if (rebook.ok) assert.equal(rebook.data.grandTotalPayablePaise, 1_180_000n);

  const swap = await commitAgencyMidEventSwap(ctx, {
    seatId: 'seat_01',
    expectedSeatVersion: 1,
    incomingWorkerId: 'wrk_02',
    preservedEarnedWagePaise: 48_000n,
  });
  assert.equal(swap.ok, true);
  if (swap.ok) assert.equal(swap.data.preservedEarnedWagePaise, 48_000n);

  const workerSync = await syncWorkerOfflineScan(ctx, {
    shiftId: 'sh_01',
    purpose: 'CHECK_IN',
    zoneCode: 'HALL_A',
    qrToken: 'tok_01',
    capturedAtIso: '2026-04-12T09:05:00.000Z',
  });
  assert.equal(workerSync.ok, true);

  const standby = await fetchStandbyCallouts(ctx, 'bk_01');
  assert.equal(standby.ok, true);

  const gov = await updateGovernanceSettings(ctx, {
    emergencyMaintenanceMode: false,
    reason: 'Normal operations restored',
  });
  assert.equal(gov.ok, true);

  assert.equal(routesCalled.length, 8);
});

test('PACK-W128-09: governance adapter fails closed if server tries to weaken 15m offlineQrTtlMinutes', async () => {
  const ctx = {
    sessionGenRef: createSessionGenRef(1),
    fetchImpl: async () =>
      jsonResponse({
        tenantId: 'ten_01',
        offlineQrTtlMinutes: 30,
        makerCheckerMandatory: true,
        updatedAt: '2026-04-12T10:15:00.000Z',
      }),
  };
  const res = await fetchGovernanceSettings(ctx);
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.kind, 'INVALID_RESPONSE');
});

test('PACK-W128-10: fetchGstTdsInvoices parses >MAX_SAFE_INTEGER BigInt paise and rejects float strings', async () => {
  const hugeNet = '900719925474099999500';
  const okRes = await fetchGstTdsInvoices({
    sessionGenRef: createSessionGenRef(1),
    fetchImpl: async () =>
      jsonResponse({
        items: [
          {
            invoiceId: 'inv_01',
            settlementId: 'stl_01',
            payeeType: 'AGENCY_CONTRACTOR',
            supplyType: 'INTRA_STATE',
            disbursementRail: 'BANK_DBT_NEFT',
            taxableAmountPaise: '800000000000000000000',
            cgstPaise: '72000000000000000000',
            sgstPaise: '72000000000000000000',
            igstPaise: '0',
            totalGstPaise: '144000000000000000000',
            tdsDeductedPaise: '16000000000000000000',
            netPayablePaise: hugeNet,
            workerFeePaise: '0',
            issuedAt: '2026-04-12T10:00:00.000Z',
          },
        ],
      }),
  });
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.data[0].netPayablePaise, BigInt(hugeNet));
    assert.equal(okRes.data[0].workerFeePaise, 0n);
  }

  const floatRejected = await fetchGstTdsInvoices({
    sessionGenRef: createSessionGenRef(1),
    fetchImpl: async () =>
      jsonResponse({
        items: [
          {
            invoiceId: 'inv_02',
            settlementId: 'stl_02',
            payeeType: 'AGENCY_CONTRACTOR',
            supplyType: 'INTRA_STATE',
            disbursementRail: 'BANK_DBT_NEFT',
            taxableAmountPaise: '1000.50',
            cgstPaise: '90',
            sgstPaise: '90',
            igstPaise: '0',
            totalGstPaise: '180',
            tdsDeductedPaise: '20',
            netPayablePaise: '1160',
            workerFeePaise: '0',
            issuedAt: '2026-04-12T10:00:00.000Z',
          },
        ],
      }),
  });
  assert.equal(floatRejected.ok, false);
  if (!floatRejected.ok) assert.equal(floatRejected.kind, 'INVALID_RESPONSE');
});

test('PACK-W128-11: payout tracker rejects non-zero workerFeePaise with NON_ZERO_WORKER_FEE_REJECTED', async () => {
  const res = await fetchDirectBankPayoutTracker({
    sessionGenRef: createSessionGenRef(1),
    fetchImpl: async () =>
      jsonResponse({
        items: [
          {
            payoutId: 'pay_01',
            settlementId: 'stl_01',
            payeeType: 'WORKER_DIRECT_DBT',
            disbursementRail: 'BANK_DBT_IMPS',
            status: 'DISBURSED',
            utrReference: 'UTR123456',
            netAmountPaise: '96000',
            workerFeePaise: '100',
            updatedAt: '2026-04-12T10:00:00.000Z',
          },
        ],
      }),
  });
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.kind, 'INVALID_RESPONSE');
    assert.equal(res.code, 'NON_ZERO_WORKER_FEE_REJECTED');
  }
});

test('PACK-W128-12: zero-wallet invariant rejects walletBalance, workerWallet, and WALLET disbursement rails', async () => {
  assert.equal(findForbiddenWalletLeak({ items: [{ disbursementRail: 'BANK_DBT_IMPS' }] }), null);
  assert.notEqual(
    findForbiddenWalletLeak({ items: [{ nested: { walletBalancePaise: '5000' } }] }),
    null
  );

  const walletBalanceLeak = await fetchDirectBankPayoutTracker({
    sessionGenRef: createSessionGenRef(1),
    fetchImpl: async () =>
      jsonResponse({
        items: [
          {
            payoutId: 'pay_01',
            settlementId: 'stl_01',
            payeeType: 'WORKER_DIRECT_DBT',
            disbursementRail: 'BANK_DBT_IMPS',
            status: 'DISBURSED',
            utrReference: 'UTR123456',
            netAmountPaise: '96000',
            workerFeePaise: '0',
            walletBalancePaise: '0',
            updatedAt: '2026-04-12T10:00:00.000Z',
          },
        ],
      }),
  });
  assert.equal(walletBalanceLeak.ok, false);
  if (!walletBalanceLeak.ok) assert.equal(walletBalanceLeak.code, 'WALLET_FIELD_FORBIDDEN');
});

test('PACK-W128-13: submitSettlementCallbackReplay attaches replay-guard + UTR headers and fails closed on non-zero workerFeePaise', async () => {
  let fetchCalled = false;
  let capturedHeaders: Record<string, string> = {};
  const ctx = {
    sessionGenRef: createSessionGenRef(1),
    csrfToken: 'csrf_cb_01',
    fetchImpl: async (_url: string, init?: RequestInit) => {
      fetchCalled = true;
      capturedHeaders = (init?.headers as Record<string, string>) ?? {};
      return jsonResponse({
        outcome: 'ACCEPTED_FIRST_EXECUTION',
        payoutDispatched: true,
        settlementId: 'stl_01',
        utrReference: 'UTR2026041201',
        workerFeePaise: '0',
      });
    },
  };

  // Pre-flight fail closed on non-zero worker fee without invoking fetch
  const blocked = await submitSettlementCallbackReplay(ctx, {
    providerEventId: 'evt_01',
    utrReference: 'UTR2026041201',
    settlementId: 'stl_01',
    payeeType: 'WORKER_DIRECT_DBT',
    disbursementRail: 'BANK_DBT_NEFT',
    netPayablePaise: 96_000n,
    tdsDeductedPaise: 0n,
    workerFeePaise: 50n,
    status: 'SETTLED',
  });
  assert.equal(blocked.ok, false);
  assert.equal(fetchCalled, false);
  if (!blocked.ok) assert.equal(blocked.code, 'NON_ZERO_WORKER_FEE_REJECTED');

  const ok = await submitSettlementCallbackReplay(ctx, {
    providerEventId: 'evt_01',
    utrReference: 'UTR2026041201',
    settlementId: 'stl_01',
    payeeType: 'WORKER_DIRECT_DBT',
    disbursementRail: 'BANK_DBT_NEFT',
    netPayablePaise: 96_000n,
    tdsDeductedPaise: 0n,
    workerFeePaise: 0n,
    status: 'SETTLED',
  });
  assert.equal(ok.ok, true);
  assert.equal(capturedHeaders['X-CSRF-Token'], 'csrf_cb_01');
  assert.equal(capturedHeaders['X-Callback-Replay-Guard'], 'strict');
  assert.equal(capturedHeaders['X-UTR-Reference'], 'UTR2026041201');
  assert.match(capturedHeaders['Idempotency-Key'], /^gm25_/);
});

test('PACK-W128-14: submitSettlementCallbackReplay rejects wallet rail pre-flight without sending network request', async () => {
  let called = false;
  const res = await submitSettlementCallbackReplay(
    {
      sessionGenRef: createSessionGenRef(1),
      csrfToken: 'csrf_ok',
      fetchImpl: async () => {
        called = true;
        return jsonResponse({});
      },
    },
    {
      providerEventId: 'evt_02',
      utrReference: 'UTR2026041202',
      settlementId: 'stl_02',
      payeeType: 'WORKER_DIRECT_DBT',
      disbursementRail: 'WALLET' as unknown as 'BANK_DBT_NEFT',
      netPayablePaise: 50_000n,
      tdsDeductedPaise: 0n,
      workerFeePaise: 0n,
      status: 'SETTLED',
    }
  );
  assert.equal(called, false);
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.code, 'WALLET_FIELD_FORBIDDEN');
});

test('PACK-W128-15: buyer adapter rejects non-zero workerFeePaise in gate checkout payload', async () => {
  const res = await fetchBuyerGateCheckouts(
    {
      sessionGenRef: createSessionGenRef(1),
      fetchImpl: async () =>
        jsonResponse({
          items: [
            {
              checkoutId: 'chk_09',
              bookingId: 'bk_01',
              zoneCode: 'HALL_B',
              workerMaskedAlias: 'WKR-9901',
              status: 'VERIFIED',
              earnedWagePaise: '80000',
              workerFeePaise: '25',
            },
          ],
        }),
    },
    'bk_01'
  );
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.kind, 'INVALID_RESPONSE');
    assert.equal(res.code, 'NON_ZERO_WORKER_FEE_REJECTED');
  }
});

test('PACK-W128-16: sessionGenRef bumps mid-body-read drop response and resolveCsrfToken callback supplies CSRF token', async () => {
  const sessionGenRef = createSessionGenRef(1);
  const res = await fetchGovernanceSettings({
    sessionGenRef,
    fetchImpl: async () =>
      ({
        ok: true,
        status: 200,
        async text() {
          sessionGenRef.bump();
          return JSON.stringify({
            tenantId: 'ten_01',
            offlineQrTtlMinutes: 15,
            makerCheckerMandatory: true,
            updatedAt: '2026-04-12T10:00:00.000Z',
          });
        },
      }) as Response,
  });
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.kind, 'STALE_SESSION');
    assert.equal(res.droppedStaleResponse, true);
  }

  let sentCsrf = '';
  const dynamicCtx = {
    sessionGenRef: createSessionGenRef(1),
    resolveCsrfToken: () => 'dynamic_csrf_token_01',
    fetchImpl: async (_url: string, init?: RequestInit) => {
      sentCsrf = getHeader(init, 'X-CSRF-Token') ?? '';
      return jsonResponse({
        tenantId: 'ten_01',
        offlineQrTtlMinutes: 15,
        makerCheckerMandatory: true,
        updatedAt: '2026-04-12T10:00:00.000Z',
      });
    },
  };
  const okUpdate = await updateGovernanceSettings(dynamicCtx, {
    emergencyMaintenanceMode: true,
    reason: 'Planned maintenance window',
  });
  assert.equal(okUpdate.ok, true);
  assert.equal(sentCsrf, 'dynamic_csrf_token_01');
});



test('GM25 one-shot: unsafe headers/paths, malformed JSON and remote tainted errors fail closed', async () => {
  const ref = createSessionGenRef();
  let fetched = 0;
  const context = { sessionGenRef: ref, csrfToken: 'synthetic-fixture', fetchImpl: async () => {
    fetched++; return jsonResponse({ code: 'RATE_LIMITED', message: 'Private upstream metadata' }, 429);
  } };
  const validateResponse = (raw: unknown) => ({ ok: true as const, data: raw });
  const unsafe = await gm25RequestJson({ method: 'GET', path: '//untrusted.invalid/api', context, validateResponse });
  assert.equal(unsafe.ok, false);
  const headers = await gm25RequestJson({ method: 'POST', path: '/api/v1/test', context, extraHeaders: { Authorization: 'invalid' }, validateResponse });
  assert.equal(headers.ok, false);
  const bad = await gm25RequestJson({ method: 'POST', path: '/api/v1/test', context, body: { amount: 2n }, validateResponse });
  assert.equal(bad.ok, false);
  assert.equal(fetched, 0);
  const limited = await gm25RequestJson({ method: 'GET', path: '/api/v1/test', context, validateResponse });
  assert.equal(limited.ok, false);
  if (!limited.ok) { assert.equal(limited.status, 429); assert.equal(limited.retryable, true);
    assert.equal(limited.message.includes('Private upstream metadata'), false); }
});
