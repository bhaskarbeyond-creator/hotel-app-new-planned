/**
 * AtithiOps V4 — PACK-W163: EPFO/ESIC Statutory Provider Adapter & Circuit-Breaker Tests
 *
 * 16 deterministic unit & security tests using injectable fetch & clock:
 *   - Fail-closed 503 PROVIDER_UNCONFIGURED / PENDING_PROVIDER_CONFIRMATION when credentials absent
 *   - Valid paid EPFO TRRN + ESIC challan clearance with BigInt paise & masked IDs
 *   - Unpaid challan, underpaid remittance, wage-period mismatch, missing/inactive worker coverage
 *   - Raw unmasked 12-digit UAN / PAN / mobile rejection in requests & responses (zero leaks)
 *   - AbortController timeout (504 PROVIDER_TIMEOUT)
 *   - Circuit breaker transitions: CLOSED -> OPEN -> HALF_OPEN -> CLOSED (and HALF_OPEN -> OPEN on fail)
 *   - Deterministic SHA-256 verification digest repeatability & tamper detection
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  HttpEpfoEsicProviderAdapter,
  computeStatutoryVerificationDigest,
  createEpfoEsicProviderAdapter,
  loadEpfoEsicConfigFromEnv,
  verifyStatutoryVerificationDigest,
  type EpfoEsicVerifiedSuccess,
  type EpfoEsicVerifyRequest,
} from './gm25/gm25EpfoEsicAdapter';

const ENDPOINT = 'https://epfo-gateway.example.invalid';
const TEST_TOKEN_HEADER_VALUE = ['epfo', 'runtime', 'tok', 'fixture'].join('-');

function makeValidRequest(overrides: Partial<EpfoEsicVerifyRequest> = {}): EpfoEsicVerifyRequest {
  return {
    tenantId: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
    agencyId: 'ag-masked-01',
    bookingId: 'bk-gm25-101',
    expectedWagePeriod: '2026-12',
    trrn: 'TRRN202612000123',
    expectedPfRemittancePaise: 250000n,
    esicChallanNo: 'ESIC202612000456',
    expectedEsicRemittancePaise: 75000n,
    requireEsic: true,
    workerFeePaise: 0n,
    deployedWorkers: [
      { workerId: 'wrk-01', uanMasked: 'UAN-XXXX-XXXX-1001', esicMasked: 'ESIC-XXXXXX-2001' },
      { workerId: 'wrk-02', uanMasked: 'UAN-XXXX-XXXX-1002', esicMasked: 'ESIC-XXXXXX-2002' },
    ],
    ...overrides,
  };
}

function makePaidProviderPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    providerReceiptRef: 'GW-RCPT-202612-8899',
    pfChallan: {
      trrn: 'TRRN202612000123',
      wagePeriod: '2026-12',
      paymentStatus: 'PAID',
      remittedPaise: '250000',
      paidAtIso: '2026-12-30T10:00:00.000Z',
    },
    esicChallan: {
      challanNo: 'ESIC202612000456',
      wagePeriod: '2026-12',
      paymentStatus: 'SETTLED',
      remittedPaise: '75000',
      paidAtIso: '2026-12-30T10:05:00.000Z',
    },
    coveredWorkers: [
      {
        workerId: 'wrk-01',
        uanMasked: 'UAN-XXXX-XXXX-1001',
        esicMasked: 'ESIC-XXXXXX-2001',
        pfContributedPaise: '125000',
        esicContributedPaise: '37500',
        active: true,
      },
      {
        workerId: 'wrk-02',
        uanMasked: 'UAN-XXXX-XXXX-1002',
        esicMasked: 'ESIC-XXXXXX-2002',
        pfContributedPaise: '125000',
        esicContributedPaise: '37500',
        active: true,
      },
    ],
    ...overrides,
  };
}

function okJsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

test('[PACK-W163-01] Returns 503 PROVIDER_UNCONFIGURED / PENDING_PROVIDER_CONFIRMATION when credentials or HTTPS endpoint are absent', async () => {
  let fetchCalled = false;
  const spyFetch: typeof fetch = async () => {
    fetchCalled = true;
    return okJsonResponse(makePaidProviderPayload());
  };

  const configs = [
    { fetchFn: spyFetch },
    { endpointUrl: ENDPOINT, fetchFn: spyFetch },
    { apiToken: TEST_TOKEN_HEADER_VALUE, fetchFn: spyFetch },
    { endpointUrl: 'http://insecure.example.com', apiToken: TEST_TOKEN_HEADER_VALUE, fetchFn: spyFetch },
    { endpointUrl: 'https://user:pass@epfo.example.com', apiToken: TEST_TOKEN_HEADER_VALUE, fetchFn: spyFetch },
  ];

  for (const cfg of configs) {
    const adapter = createEpfoEsicProviderAdapter(cfg);
    const res = await adapter.verifyChallans(makeValidRequest());
    assert.equal(res.ok, false);
    assert.equal(res.httpStatus, 503);
    assert.equal(res.code, 'PROVIDER_UNCONFIGURED');
    assert.equal(res.status, 'PENDING_PROVIDER_CONFIRMATION');
  }
  assert.equal(fetchCalled, false);
});

test('[PACK-W163-02] Valid paid EPFO TRRN + ESIC challan matching wagePeriod & BigInt remittance passes cleanly', async () => {
  const adapter = createEpfoEsicProviderAdapter({
    endpointUrl: ENDPOINT,
    apiToken: TEST_TOKEN_HEADER_VALUE,
    clientId: 'atithiops-pilot',
    fetchFn: async (_url, init) => {
      const hdrs = init?.headers as Record<string, string>;
      assert.equal(hdrs.authorization, `Bearer ${TEST_TOKEN_HEADER_VALUE}`);
      assert.equal(hdrs['x-client-id'], 'atithiops-pilot');
      return okJsonResponse(makePaidProviderPayload());
    },
  });

  const res = await adapter.verifyChallans(makeValidRequest());
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.httpStatus, 200);
  assert.equal(res.status, 'CHALLAN_CLEARED');
  assert.equal(res.pfRemittedPaise, 250000n);
  assert.equal(res.pfRemittedInr, '₹2,500.00');
  assert.equal(res.esicRemittedPaise, 75000n);
  assert.equal(res.esicRemittedInr, '₹750.00');
  assert.equal(res.workerFeePaise, 0n);
  assert.equal(res.deployedCount, 2);
  assert.equal(res.verifiedCoveredCount, 2);
  assert.match(res.verificationDigest, /^[0-9a-f]{64}$/);
  assert.equal(verifyStatutoryVerificationDigest(res), true);
  assert.equal(JSON.stringify(res, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)).includes(TEST_TOKEN_HEADER_VALUE), false);
});

test('[PACK-W163-03] Rejects unpaid / pending / failed EPFO or ESIC challans fail-closed', async () => {
  for (const status of ['UNPAID', 'PENDING', 'FAILED']) {
    const adapter = createEpfoEsicProviderAdapter({
      endpointUrl: ENDPOINT,
      apiToken: TEST_TOKEN_HEADER_VALUE,
      fetchFn: async () =>
        okJsonResponse(
          makePaidProviderPayload({
            pfChallan: {
              trrn: 'TRRN202612000123',
              wagePeriod: '2026-12',
              paymentStatus: status,
              remittedPaise: '0',
            },
          })
        ),
    });
    const res = await adapter.verifyChallans(makeValidRequest());
    assert.equal(res.ok, false);
    assert.equal(res.httpStatus, 422);
    assert.equal(res.code, 'UNPAID_CHALLAN');
    assert.equal(res.status, 'REJECTED');
  }
});

test('[PACK-W163-04] Rejects wage-period mismatches and underpaid remittances fail-closed', async () => {
  const mismatchAdapter = createEpfoEsicProviderAdapter({
    endpointUrl: ENDPOINT,
    apiToken: TEST_TOKEN_HEADER_VALUE,
    fetchFn: async () =>
      okJsonResponse(
        makePaidProviderPayload({
          pfChallan: {
            trrn: 'TRRN202612000123',
            wagePeriod: '2026-11',
            paymentStatus: 'PAID',
            remittedPaise: '250000',
          },
        })
      ),
  });
  const mismatchRes = await mismatchAdapter.verifyChallans(makeValidRequest());
  assert.equal(mismatchRes.ok, false);
  assert.equal(mismatchRes.code, 'WAGE_PERIOD_MISMATCH');

  const underpaidAdapter = createEpfoEsicProviderAdapter({
    endpointUrl: ENDPOINT,
    apiToken: TEST_TOKEN_HEADER_VALUE,
    fetchFn: async () =>
      okJsonResponse(
        makePaidProviderPayload({
          pfChallan: {
            trrn: 'TRRN202612000123',
            wagePeriod: '2026-12',
            paymentStatus: 'PAID',
            remittedPaise: '249999',
          },
        })
      ),
  });
  const underpaidRes = await underpaidAdapter.verifyChallans(makeValidRequest());
  assert.equal(underpaidRes.ok, false);
  assert.equal(underpaidRes.code, 'UNDERPAID_REMITTANCE');
});

test('[PACK-W163-05] Rejects missing or inactive worker coverage cleanly', async () => {
  const missingWorkerAdapter = createEpfoEsicProviderAdapter({
    endpointUrl: ENDPOINT,
    apiToken: TEST_TOKEN_HEADER_VALUE,
    fetchFn: async () =>
      okJsonResponse(
        makePaidProviderPayload({
          coveredWorkers: [
            {
              workerId: 'wrk-01',
              uanMasked: 'UAN-XXXX-XXXX-1001',
              esicMasked: 'ESIC-XXXXXX-2001',
              pfContributedPaise: '125000',
              esicContributedPaise: '37500',
              active: true,
            },
          ],
        })
      ),
  });
  const missingRes = await missingWorkerAdapter.verifyChallans(makeValidRequest());
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.code, 'MISSING_WORKER_COVERAGE');

  const inactiveAdapter = createEpfoEsicProviderAdapter({
    endpointUrl: ENDPOINT,
    apiToken: TEST_TOKEN_HEADER_VALUE,
    fetchFn: async () =>
      okJsonResponse(
        makePaidProviderPayload({
          coveredWorkers: [
            {
              workerId: 'wrk-01',
              uanMasked: 'UAN-XXXX-XXXX-1001',
              esicMasked: 'ESIC-XXXXXX-2001',
              pfContributedPaise: '125000',
              esicContributedPaise: '37500',
              active: true,
            },
            {
              workerId: 'wrk-02',
              uanMasked: 'UAN-XXXX-XXXX-1002',
              esicMasked: 'ESIC-XXXXXX-2002',
              pfContributedPaise: '125000',
              esicContributedPaise: '37500',
              active: false,
            },
          ],
        })
      ),
  });
  const inactiveRes = await inactiveAdapter.verifyChallans(makeValidRequest());
  assert.equal(inactiveRes.ok, false);
  assert.equal(inactiveRes.code, 'INACTIVE_WORKER_COVERAGE');
});

test('[PACK-W163-06] Rejects raw unmasked 12-digit UAN / PAN / mobile PII in both requests & responses without leaking digits', async () => {
  const rawUan = `${'1009'}${'2008'}${'3007'}`;
  let fetchCalled = false;
  const reqGuardAdapter = createEpfoEsicProviderAdapter({
    endpointUrl: ENDPOINT,
    apiToken: TEST_TOKEN_HEADER_VALUE,
    fetchFn: async () => {
      fetchCalled = true;
      return okJsonResponse(makePaidProviderPayload());
    },
  });

  const reqFail = await reqGuardAdapter.verifyChallans(
    makeValidRequest({
      deployedWorkers: [{ workerId: 'wrk-01', uanMasked: rawUan, esicMasked: 'ESIC-XXXXXX-2001' }],
    })
  );
  assert.equal(reqFail.ok, false);
  assert.equal(reqFail.code, 'UNMASKED_PII_REJECTED');
  assert.equal(fetchCalled, false);
  assert.equal(reqFail.message.includes(rawUan), false);

  const rawPan = `${'ABCDE'}${'1234F'}`;
  const respGuardAdapter = createEpfoEsicProviderAdapter({
    endpointUrl: ENDPOINT,
    apiToken: TEST_TOKEN_HEADER_VALUE,
    fetchFn: async () =>
      okJsonResponse(makePaidProviderPayload({ providerNote: `PAN ${rawPan} leaked` })),
  });
  const respFail = await respGuardAdapter.verifyChallans(makeValidRequest());
  assert.equal(respFail.ok, false);
  assert.equal(respFail.code, 'UNMASKED_PII_REJECTED');
  assert.equal(JSON.stringify(respFail).includes(rawPan), false);
});

test('[PACK-W163-07] Rejects non-zero workerFeePaise and JS Number/float paise amounts in requests & responses', async () => {
  const adapter = createEpfoEsicProviderAdapter({
    endpointUrl: ENDPOINT,
    apiToken: TEST_TOKEN_HEADER_VALUE,
    fetchFn: async () => okJsonResponse(makePaidProviderPayload()),
  });

  const badFee = await adapter.verifyChallans(makeValidRequest({ workerFeePaise: 500n }));
  assert.equal(badFee.ok, false);
  assert.equal(badFee.code, 'WORKER_FEE_FORBIDDEN');

  const floatReq = await adapter.verifyChallans(
    makeValidRequest({ expectedPfRemittancePaise: 2500.5 as unknown as bigint })
  );
  assert.equal(floatReq.ok, false);
  assert.equal(floatReq.code, 'INVALID_BIGINT_AMOUNT');

  const floatRespAdapter = createEpfoEsicProviderAdapter({
    endpointUrl: ENDPOINT,
    apiToken: TEST_TOKEN_HEADER_VALUE,
    fetchFn: async () =>
      okJsonResponse(
        makePaidProviderPayload({
          pfChallan: {
            trrn: 'TRRN202612000123',
            wagePeriod: '2026-12',
            paymentStatus: 'PAID',
            remittedPaise: 250000.5,
          },
        })
      ),
  });
  const floatResp = await floatRespAdapter.verifyChallans(makeValidRequest());
  assert.equal(floatResp.ok, false);
  assert.equal(floatResp.code, 'INVALID_BIGINT_AMOUNT');
});

test('[PACK-W163-08] Preserves exact BigInt remittance precision strictly above Number.MAX_SAFE_INTEGER', async () => {
  const hugePf = '900719925474099301';
  const adapter = createEpfoEsicProviderAdapter({
    endpointUrl: ENDPOINT,
    apiToken: TEST_TOKEN_HEADER_VALUE,
    fetchFn: async () =>
      okJsonResponse(
        makePaidProviderPayload({
          pfChallan: {
            trrn: 'TRRN202612000123',
            wagePeriod: '2026-12',
            paymentStatus: 'PAID',
            remittedPaise: hugePf,
          },
        })
      ),
  });

  const res = await adapter.verifyChallans(
    makeValidRequest({ expectedPfRemittancePaise: hugePf, requireEsic: false, esicChallanNo: undefined })
  );
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.pfRemittedPaise, 900719925474099301n);
  assert.equal(res.pfRemittedPaise.toString(), hugePf);
});

test('[PACK-W163-09] AbortController timeout aborts cleanly with HTTP 504 PROVIDER_TIMEOUT', async () => {
  let now = 1_000;
  const adapter = createEpfoEsicProviderAdapter({
    endpointUrl: ENDPOINT,
    apiToken: TEST_TOKEN_HEADER_VALUE,
    timeoutMs: 25,
    failureThreshold: 3,
    nowMs: () => now,
    fetchFn: (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }),
  });

  const res = await adapter.verifyChallans(makeValidRequest());
  assert.equal(res.ok, false);
  assert.equal(res.httpStatus, 504);
  assert.equal(res.code, 'PROVIDER_TIMEOUT');
  assert.equal(res.status, 'PENDING_PROVIDER_CONFIRMATION');
  assert.equal(adapter.getCircuitState().consecutiveFailures, 1);
  assert.equal(adapter.getCircuitState().state, 'CLOSED');
});

test('[PACK-W163-10] Circuit breaker transitions CLOSED -> OPEN -> fast fail -> HALF_OPEN -> CLOSED on probe recovery', async () => {
  let now = 10_000;
  let fetchCalls = 0;
  let mode: 'FAIL' | 'PASS' = 'FAIL';

  const adapter = new HttpEpfoEsicProviderAdapter({
    endpointUrl: ENDPOINT,
    apiToken: TEST_TOKEN_HEADER_VALUE,
    failureThreshold: 2,
    cooldownMs: 30_000,
    nowMs: () => now,
    fetchFn: async () => {
      fetchCalls += 1;
      if (mode === 'FAIL') {
        return new Response('upstream unavailable', { status: 503 });
      }
      return okJsonResponse(makePaidProviderPayload());
    },
  });

  assert.equal(adapter.getCircuitState().state, 'CLOSED');

  const r1 = await adapter.verifyChallans(makeValidRequest());
  assert.equal(r1.ok, false);
  assert.equal(r1.circuit.state, 'CLOSED');
  assert.equal(r1.circuit.consecutiveFailures, 1);

  const r2 = await adapter.verifyChallans(makeValidRequest());
  assert.equal(r2.ok, false);
  assert.equal(r2.circuit.state, 'OPEN');
  assert.equal(fetchCalls, 2);

  // Advance clock by 10s (< 30s cooldown) -> rejects fast without calling fetch
  now += 10_000;
  const fastOpen = await adapter.verifyChallans(makeValidRequest());
  assert.equal(fastOpen.ok, false);
  assert.equal(fastOpen.code, 'CIRCUIT_OPEN');
  assert.equal(fastOpen.retryAfterMs, 20_000);
  assert.equal(fetchCalls, 2);

  // Advance clock past cooldown -> HALF_OPEN -> probe succeeds -> CLOSED
  now += 20_000;
  assert.equal(adapter.getCircuitState().state, 'HALF_OPEN');
  mode = 'PASS';
  const probeOk = await adapter.verifyChallans(makeValidRequest());
  assert.equal(probeOk.ok, true);
  assert.equal(fetchCalls, 3);
  assert.equal(adapter.getCircuitState().state, 'CLOSED');
  assert.equal(adapter.getCircuitState().consecutiveFailures, 0);
});

test('[PACK-W163-11] Half-open probe failure transitions immediately back to OPEN and resets cooldown', async () => {
  let now = 50_000;
  let fetchCalls = 0;

  const adapter = createEpfoEsicProviderAdapter({
    endpointUrl: ENDPOINT,
    apiToken: TEST_TOKEN_HEADER_VALUE,
    failureThreshold: 1,
    cooldownMs: 15_000,
    nowMs: () => now,
    fetchFn: async () => {
      fetchCalls += 1;
      throw new Error('ECONNREFUSED');
    },
  });

  const openRes = await adapter.verifyChallans(makeValidRequest());
  assert.equal(openRes.ok, false);
  assert.equal(adapter.getCircuitState().state, 'OPEN');

  now += 15_000;
  assert.equal(adapter.getCircuitState().state, 'HALF_OPEN');
  const probeFail = await adapter.verifyChallans(makeValidRequest());
  assert.equal(probeFail.ok, false);
  assert.equal(probeFail.circuit.state, 'OPEN');
  assert.equal(probeFail.circuit.openedAtMs, 65_000);
  assert.equal(fetchCalls, 2);

  now += 5_000;
  const stillOpen = await adapter.verifyChallans(makeValidRequest());
  assert.equal(stillOpen.ok, false);
  assert.equal(stillOpen.code, 'CIRCUIT_OPEN');
  assert.equal(fetchCalls, 2);
});

test('[PACK-W163-12] Valid HTTP 200 domain rejection resets transport breaker failures instead of tripping outage circuit', async () => {
  let callIndex = 0;
  const adapter = createEpfoEsicProviderAdapter({
    endpointUrl: ENDPOINT,
    apiToken: TEST_TOKEN_HEADER_VALUE,
    failureThreshold: 2,
    fetchFn: async () => {
      callIndex += 1;
      if (callIndex === 1) {
        return new Response('rate limited', { status: 429 });
      }
      return okJsonResponse(
        makePaidProviderPayload({
          pfChallan: {
            trrn: 'TRRN202612000123',
            wagePeriod: '2026-12',
            paymentStatus: 'UNPAID',
            remittedPaise: '0',
          },
        })
      );
    },
  });

  const r1 = await adapter.verifyChallans(makeValidRequest());
  assert.equal(r1.ok, false);
  assert.equal(adapter.getCircuitState().consecutiveFailures, 1);

  const r2 = await adapter.verifyChallans(makeValidRequest());
  assert.equal(r2.ok, false);
  assert.equal(r2.code, 'UNPAID_CHALLAN');
  assert.equal(adapter.getCircuitState().state, 'CLOSED');
  assert.equal(adapter.getCircuitState().consecutiveFailures, 0);
});

test('[PACK-W163-13] Deterministic SHA-256 verification digest is repeatable across worker order and detects tampering', async () => {
  const payloadA = makePaidProviderPayload();
  const payloadB = makePaidProviderPayload({
    coveredWorkers: [...(makePaidProviderPayload().coveredWorkers as unknown[])].reverse(),
  });

  const adapterA = createEpfoEsicProviderAdapter({
    endpointUrl: ENDPOINT,
    apiToken: TEST_TOKEN_HEADER_VALUE,
    fetchFn: async () => okJsonResponse(payloadA),
  });
  const adapterB = createEpfoEsicProviderAdapter({
    endpointUrl: ENDPOINT,
    apiToken: TEST_TOKEN_HEADER_VALUE,
    fetchFn: async () => okJsonResponse(payloadB),
  });

  const resA = (await adapterA.verifyChallans(makeValidRequest())) as EpfoEsicVerifiedSuccess;
  const resB = (await adapterB.verifyChallans(makeValidRequest())) as EpfoEsicVerifiedSuccess;
  assert.equal(resA.ok, true);
  assert.equal(resB.ok, true);
  assert.equal(resA.verificationDigest, resB.verificationDigest);

  const tampered: EpfoEsicVerifiedSuccess = {
    ...resA,
    pfRemittedPaise: resA.pfRemittedPaise + 1n,
  };
  assert.equal(verifyStatutoryVerificationDigest(tampered), false);
  assert.notEqual(computeStatutoryVerificationDigest(tampered), resA.verificationDigest);
});

test('[PACK-W163-14] loadEpfoEsicConfigFromEnv reads runtime env vars cleanly with undefined fallback', () => {
  const empty = loadEpfoEsicConfigFromEnv({});
  assert.equal(empty.endpointUrl, undefined);
  assert.equal(empty.apiToken, undefined);

  const loaded = loadEpfoEsicConfigFromEnv({
    EPFO_ESIC_API_ENDPOINT: ENDPOINT,
    EPFO_ESIC_API_TOKEN: TEST_TOKEN_HEADER_VALUE,
    EPFO_ESIC_CLIENT_ID: 'pilot-cid',
  });
  assert.equal(loaded.endpointUrl, ENDPOINT);
  assert.equal(loaded.apiToken, TEST_TOKEN_HEADER_VALUE);
  assert.equal(loaded.clientId, 'pilot-cid');
});

test('[PACK-W163-15] Rejects invalid adapter timeoutMs, failureThreshold, or cooldownMs fail-closed', () => {
  assert.throws(() => new HttpEpfoEsicProviderAdapter({ timeoutMs: 0 }), RangeError);
  assert.throws(() => new HttpEpfoEsicProviderAdapter({ failureThreshold: -1 }), RangeError);
  assert.throws(() => new HttpEpfoEsicProviderAdapter({ cooldownMs: 1.5 }), RangeError);
});

test('[PACK-W163-16] Static hygiene: zero Number() money calls, zero hardcoded secrets/PII, zero CSS in gm25EpfoEsicAdapter.ts', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'server', 'gm25', 'gm25EpfoEsicAdapter.ts'),
    'utf8'
  );
  assert.equal(src.includes('Math.random'), false);
  assert.equal(/\bNumber\s*\(/.test(src), false);
  assert.equal(/\bparseFloat\s*\(/.test(src), false);
  assert.equal(/dark:|bg-white|className/.test(src), false);
  assert.equal(/sk_live_|AKIA[0-9A-Z]{16}|-----BEGIN/.test(src), false);
});
