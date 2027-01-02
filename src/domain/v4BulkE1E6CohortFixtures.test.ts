/**
 * [V4-B14F] CPO Ruling #018 — wire-fixture conformance for the bulk +6 cohort (E1–E6).
 *
 * `e2e/v4BulkE1E6RealWiring.spec.ts` cannot be executed on a machine without a Playwright-installed
 * Chromium, and a browser run that fails because a *fixture* violated a schema proves nothing about the
 * product. This suite closes that gap in a layer that always runs: every payload the browser suite serves is
 * pushed through the shipped client functions (`fetchBuyerInvoicePaymentStatus`, …) with only the transport
 * swapped (`Gm25AdapterRequestContext.fetchImpl`). Schema acceptance, HTTP-status→failure-kind mapping,
 * cursor plumbing and paise fidelity are therefore verified against the real production code paths here,
 * so the browser suite's red/green signal is about rendering, never about fixture shape.
 *
 * Scope honesty: this is not browser proof and not data proof. It does not touch a database, so it cannot
 * and does not upgrade `verificationStatus` — the six destinations stay UNVERIFIED until the live browser +
 * PG16 acceptance run lands (`scripts/check-verification-evidence.mjs`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COHORT,
  BIG_PAISE,
  FLOAT_COLLAPSE,
  PAGE_TWO,
  refusalBody,
  type CohortEntry,
} from '../../e2e/fixtures/v4BulkE1E6Payloads.ts';
import {
  BULK_WIRED_ROUTES,
  formatInrFromPaise,
  toBigIntPaise,
  type BulkWiredRoute,
} from './v4bulk/bulkWiredClients.ts';
import { createSessionGenRef, type Gm25AdapterRequestContext } from './gm25/gm25HttpCore.ts';

/**
 * `Gm25ApiResult` is a discriminated union; `node:assert` does not narrow it. Reading the failure fields
 * through this view keeps the assertions on the same object the client returned, without a type cast that
 * could hide a shape change.
 */
type ResultView = {
  readonly ok: boolean;
  readonly kind?: string;
  readonly status?: number;
  readonly message?: string;
  readonly code?: string;
  readonly droppedStaleResponse?: boolean;
  readonly data?: unknown;
};
const view = (result: unknown): ResultView => result as ResultView;
const dataOf = <T>(result: unknown): T => (result as { data: T }).data;

type Recorded = { url: string; method: string; headers: Record<string, string> };

/**
 * Transport-only stub. It answers with whatever fixture the test supplies and records the request the
 * client produced; it holds no product data and no default response, so a path the client was never asked
 * to fetch is a hard failure rather than a silent success.
 */
function harness(
  responder: (callIndex: number, recorded: Recorded) => { status: number; body: unknown },
  gen = createSessionGenRef()
) {
  const calls: Array<{ url: string; method: string; headers: Record<string, string> }> = [];
  const context: Gm25AdapterRequestContext = {
    sessionGenRef: gen,
    baseUrl: 'http://127.0.0.1:4173',
    fetchImpl: (async (input: string, init?: RequestInit) => {
      const record: Recorded = {
        url: String(input),
        method: String(init?.method ?? 'GET'),
        headers: { ...((init?.headers ?? {}) as Record<string, string>) },
      };
      calls.push(record);
      const { status, body } = responder(calls.length - 1, record);
      return {
        ok: status >= 200 && status < 300,
        status,
        text: async () => JSON.stringify(body),
      };
    }) as Gm25AdapterRequestContext['fetchImpl'],
  };
  return { context, calls, gen };
}

function firstPath(call: Recorded): string {
  return new URL(call.url).pathname;
}

function searchOf(call: Recorded): string {
  return new URL(call.url).search;
}

const moneyEntries = COHORT.filter((entry) => entry.moneyStrings.length > 0);

test('[V4-B14F-01] every page-one fixture is accepted by the shipped strict client, on the frozen route', async () => {
  assert.equal(COHORT.length, 6, 'the cohort must be exactly E1–E6');
  for (const entry of COHORT) {
    const h = harness(() => ({ status: 200, body: entry.live }));
    const result = await entry.fetcher(h.context, { limit: 25, cursor: null });
    assert.equal(
      view(result).ok,
      true,
      `${entry.id}: page-one fixture rejected by its own contract: ${(result as { message?: string }).message ?? ''}`
    );
    assert.equal(h.calls.length, 1, `${entry.id}: expected exactly one request`);
    assert.equal(firstPath(h.calls[0]), entry.route, `${entry.id}: requested a path other than the client's frozen route`);
    assert.equal(firstPath(h.calls[0]), BULK_WIRED_ROUTES[entry.id as BulkWiredRoute], `${entry.id}: route drift`);
    assert.match(firstPath(h.calls[0]), /^\/api\/v1\//, `${entry.id}: must be a product API v1 path`);
    assert.equal(h.calls[0].method, 'GET', `${entry.id}: a read destination must not mutate`);
    if (entry.kind === 'page') {
      assert.ok(searchOf(h.calls[0]).includes('limit=25'), `${entry.id}: page must be bounded (limit=25), got "${searchOf(h.calls[0])}"`);
    } else {
      assert.equal(searchOf(h.calls[0]), '', `${entry.id}: the metric destination takes no paging parameters`);
    }
  }
});

test('[V4-B14F-02] paise above 2^53 survive the client intact, and the worker fee is exactly zero', async () => {
  for (const entry of moneyEntries) {
    const h = harness(() => ({ status: 200, body: entry.live }));
    const result = await entry.fetcher(h.context, { limit: 25, cursor: null });
    assert.equal(result.ok, true, `${entry.id}: fixture rejected`);
    const serialized = JSON.stringify((result as { data: unknown }).data);
    for (const paise of entry.moneyStrings) {
      assert.ok(serialized.includes(paise), `${entry.id}: ${paise} lost inside the validated payload`);
    }
    assert.ok(!serialized.includes(FLOAT_COLLAPSE), `${entry.id}: ${FLOAT_COLLAPSE} proves a Number round-trip`);
    // And the presentation helper must agree, digit for digit.
    for (const paise of entry.moneyStrings) {
      const parsed = toBigIntPaise(paise, 'taxable_paise');
      assert.equal(parsed.ok, true, `${entry.id}: ${paise} rejected by toBigIntPaise`);
      const rendered = formatInrFromPaise((parsed as { paise: bigint }).paise, 'en');
      assert.equal(rendered.replace(/\D+/g, ''), paise, `${entry.id}: ${paise} rendered as "${rendered}"`);
      assert.ok(rendered.startsWith('₹'), `${entry.id}: amounts must render in rupees, got "${rendered}"`);
      assert.ok(!/NaN|Infinity|E\+/.test(rendered), `${entry.id}: float artefact in "${rendered}"`);
    }
  }
  // Structural ₹0: what the panels print for the worker fee, and what they must never accept as zero.
  const zero = toBigIntPaise('0', 'workerFeePaise');
  assert.equal(zero.ok, true, "the fee literal '0' must parse");
  assert.equal(formatInrFromPaise((zero as { paise: bigint }).paise, 'en'), '₹0.00', '₹0 must render as ₹0.00');
  for (const notZero of ['0.00', '-0', '00', '1e2', '', 'null', 'NaN', 'Infinity']) {
    assert.equal(toBigIntPaise(notZero, 'workerFeePaise').ok, false, `worker-fee literal "${notZero}" must not parse`);
  }
  for (const nonzeroFee of ['1', '10', '100', BIG_PAISE]) {
    const parsed = toBigIntPaise(nonzeroFee, 'workerFeePaise');
    assert.equal(parsed.ok, true, `"${nonzeroFee}" is a well-formed paise string`);
    assert.notEqual((parsed as { paise: bigint }).paise, 0n, `${nonzeroFee} paise must never present as ₹0`);
  }
});

test('[V4-B14F-03] empty conforming payloads validate with zero records and no fabricated rows', async () => {
  for (const entry of COHORT) {
    const h = harness(() => ({ status: 200, body: entry.empty }));
    const result = await entry.fetcher(h.context, { limit: 25, cursor: null });
    assert.equal(result.ok, true, `${entry.id}: empty fixture rejected: ${(result as { message?: string }).message ?? ''}`);
    const data = (result as { data: { items?: unknown[]; nextCursor?: string | null; band?: string } }).data;
    if (entry.kind === 'metric') {
      assert.equal(data.band, 'UNKNOWN', `${entry.id}: the suppressed band must stay suppressed, not become money`);
      continue;
    }
    assert.ok(Array.isArray(data.items), `${entry.id}: items must be an array`);
    assert.equal(data.items.length, 0, `${entry.id}: an empty page must have no items`);
    assert.equal(data.nextCursor ?? null, null, `${entry.id}: an empty page must not advertise a cursor`);
  }
});

test('[V4-B14F-04] non-conforming 200 envelopes are rejected, never partially rendered', async () => {
  for (const entry of COHORT) {
    const h = harness(() => ({ status: 200, body: entry.hostile }));
    const result = await entry.fetcher(h.context, { limit: 25, cursor: null });
    assert.equal(result.ok, false, `${entry.id}: a contract violation was accepted as success`);
    assert.equal(view(result).kind, 'INVALID_RESPONSE', `${entry.id}: expected INVALID_RESPONSE, got ${view(result).kind}`);
    const serialized = JSON.stringify(result);
    for (const marker of entry.recordMarkers) {
      assert.ok(!serialized.includes(marker), `${entry.id}: ${marker} leaked through a rejected envelope`);
    }
  }

  // Adversarial additions, one per invariant the cohort claims to hold.
  const fee = COHORT.find((entry) => entry.id === 'agency.settlements.summary') as CohortEntry;
  const feeH = harness(() => ({ status: 200, body: fee.hostile }));
  const feeResult = await fee.fetcher(feeH.context, { limit: 25, cursor: null });
  assert.equal(feeResult.ok, false, 'a non-zero worker fee must never validate — ₹0 is structural');

  const invoices = COHORT.find((entry) => entry.id === 'buyer.invoices.payment-status') as CohortEntry;
  const walletBody = JSON.parse(JSON.stringify(invoices.live)) as {
    data: { items: Array<Record<string, unknown>> };
  };
  walletBody.data.items[0].walletBalancePaise = BIG_PAISE;
  const walletH = harness(() => ({ status: 200, body: walletBody }));
  const walletResult = await invoices.fetcher(walletH.context, { limit: 25, cursor: null });
  assert.equal(walletResult.ok, false, 'NO_WORKER_WALLET: a custody-bearing key must fail the envelope contract');

  const settlementLied = JSON.parse(JSON.stringify(invoices.live)) as { data: { items: Array<Record<string, unknown>> } };
  settlementLied.data.items[0].paymentStatus = 'PAID';
  const liedH = harness(() => ({ status: 200, body: settlementLied }));
  const liedResult = await invoices.fetcher(liedH.context, { limit: 25, cursor: null });
  assert.equal(liedResult.ok, false, 'a finance close is not bank settlement evidence: paymentStatus must stay UNKNOWN');

  const banded = COHORT.find((entry) => entry.id === 'worker.earnings.history') as CohortEntry;
  for (const rawCount of [{ count: 3 }, { band: '3' }, { band: 3 }, { exactPaise: '12345' }]) {
    const body = { ok: true, data: { band: 'INR_10K_100K', asOf: '2026-12-15T09:30:00.000Z', ...rawCount } };
    const h = harness(() => ({ status: 200, body }));
    const result = await banded.fetcher(h.context);
    assert.equal(result.ok, false, `k-anonymity: a raw count/raw band payload must be rejected (${JSON.stringify(rawCount)})`);
  }
});

test('[V4-B14F-05] HTTP refusals map to the failure kinds the panels phrase their copy from', async () => {
  const expected = [
    { status: 401, kind: 'UNAUTHENTICATED' },
    { status: 403, kind: 'FORBIDDEN' },
    { status: 503, kind: 'SERVICE_UNAVAILABLE' },
  ] as const;
  for (const entry of COHORT) {
    for (const { status, kind } of expected) {
      const h = harness(() => ({ status, body: refusalBody(status) }));
      const result = await entry.fetcher(h.context, { limit: 25, cursor: null });
      assert.equal(result.ok, false, `${entry.id}: HTTP ${status} reported success`);
      assert.equal(view(result).status, status, `${entry.id}: status lost in translation`);
      assert.equal(view(result).kind, kind, `${entry.id}: HTTP ${status} must map to ${kind}, got ${view(result).kind}`);
      assert.doesNotMatch(JSON.stringify(result), /9007199|rec_b14|B14\/INV/, `${entry.id}: a refusal carried record data`);
    }
  }
});

test('[V4-B14F-06] keyset continuation sends the server-issued cursor, and stale pages cannot overwrite', async () => {
  const ids = Object.keys(PAGE_TWO);
  assert.ok(ids.length >= 1, 'at least one destination must exercise cursor continuation');
  for (const id of ids) {
    const entry = COHORT.find((candidate) => candidate.id === id) as CohortEntry;
    const pageTwo = PAGE_TWO[id];
    let responseIndex = 0;
    const h = harness(() => {
      const body = responseIndex === 0 ? entry.live : pageTwo.body;
      responseIndex++;
      return { status: 200, body };
    });
    const first = await entry.fetcher(h.context, { limit: 25, cursor: null });
    assert.equal(first.ok, true, `${id}: page one rejected`);
    const issued = (first as { data: { nextCursor?: string | null } }).data.nextCursor;
    assert.equal(issued, pageTwo.cursor, `${id}: page one must advertise the page-two cursor`);

    const second = await entry.fetcher(h.context, { limit: 25, cursor: issued });
    assert.equal(second.ok, true, `${id}: page two rejected`);
    assert.equal(h.calls.length, 2, `${id}: expected two requests`);
    assert.ok(searchOf(h.calls[1]).includes(`cursor=${pageTwo.cursor}`), `${id}: the append request must carry the cursor, got "${searchOf(h.calls[1])}"`);
    assert.ok(searchOf(h.calls[1]).includes('limit=25'), `${id}: the append request must stay bounded`);
    const twoItems = (second as { data: { items: unknown[] } }).data.items;
    assert.equal(twoItems.length, 1, `${id}: page two must return its own single row`);
    assert.notDeepEqual(twoItems[0], (first as { data: { items: unknown[] } }).data.items[0], `${id}: page two repeated page one`);

    // A superseded session generation must drop the late response instead of painting over current data.
    const stale = harness(() => ({ status: 200, body: entry.live }));
    const inflight = entry.fetcher(stale.context, { limit: 25, cursor: null });
    stale.gen.bump();
    const staleResult = await inflight;
    assert.equal(staleResult.ok, false, `${id}: a response from a superseded session must not be treated as live data`);
    assert.equal(view(staleResult).droppedStaleResponse, true, `${id}: stale-drop must be explicit, not silent`);
  }
});

test('[V4-B14F-07] non-vacuity: the transport is really exercised, and an unregistered path is not a success', async () => {
  const entry = COHORT[0];
  const h = harness(() => ({ status: 404, body: { ok: false, error: { code: 'NOT_FOUND' } } }));
  const result = await entry.fetcher(h.context, { limit: 25, cursor: null });
  assert.equal(result.ok, false, 'a 404 must never read as live data');
  assert.equal(h.calls.length, 1, 'the harness recorded no request — the assertion above would be vacuous');
  assert.equal(firstPath(h.calls[0]), entry.route);
  const offline = harness(() => {
    throw new Error('synthetic network failure');
  });
  const offlineResult = await entry.fetcher(offline.context, { limit: 25, cursor: null });
  assert.equal(offlineResult.ok, false, 'a network failure must surface as a failure');
  assert.equal(view(offlineResult).kind, 'OFFLINE', `expected OFFLINE, got ${view(offlineResult).kind}`);
});
