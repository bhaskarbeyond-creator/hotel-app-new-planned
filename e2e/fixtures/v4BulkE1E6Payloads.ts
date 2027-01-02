/**
 * [V4-B14P] Wire fixtures for the bulk +6 cohort (E1–E6), shared by the browser suite
 * (`e2e/v4BulkE1E6RealWiring.spec.ts`) and the Node conformance suite
 * (`src/domain/v4BulkE1E6CohortFixtures.test.ts`).
 *
 * Why the fixtures live outside the spec: the browser suite cannot be executed everywhere (it needs a
 * Playwright-installed Chromium), but every payload below CAN be validated against the shipped strict
 * response contracts in Node. The conformance suite drives the real `fetch*` functions through
 * `Gm25AdapterRequestContext.fetchImpl`, so a fixture that the browser would reject is caught by
 * `npm`-level CI instead of silently turning a browser assertion red for the wrong reason.
 *
 * These are wire fixtures, not product data: nothing here is seeded into a panel, and no panel falls back
 * to them — every one is delivered by `page.route` interception (browser) or `fetchImpl` (Node), so an
 * absent response stays an error state rather than becoming placeholder content.
 *
 * Money values are chosen adversarially: 9007199254740993 paise is 2^53 + 1, the smallest integer that an
 * IEEE-754 double cannot represent at that magnitude, so any `Number` round-trip in the client or the
 * presentation layer is observable (see `FLOAT_COLLAPSE`).
 */
import {
  BULK_WIRED_ROUTES,
  fetchAgencySettlementsHolds,
  fetchAgencySettlementsSummary,
  fetchBuyerDisputesSlaStatus,
  fetchBuyerInvoicePaymentStatus,
  fetchWorkerEarningsHistory,
  fetchWorkerEarningsOvertime,
  type BulkWiredRoute,
} from '../../src/domain/v4bulk/bulkWiredClients.ts';
import type { Gm25AdapterRequestContext, Gm25ApiResult } from '../../src/domain/gm25/gm25HttpCore.ts';
import type { BulkWiredCopyKey } from '../../src/i18n/bulkWiredCopy.ts';

export type CohortRole = 'BUYER' | 'AGENCY' | 'WORKER';

export type CohortEntry = {
  readonly id: BulkWiredRoute;
  readonly route: string;
  readonly role: CohortRole;
  readonly titleKey: BulkWiredCopyKey;
  readonly kind: 'page' | 'metric';
  /** Page-one payload the shipped client must accept. */
  readonly live: unknown;
  /** Conforming payload with zero records. */
  readonly empty: unknown;
  /** Syntactically JSON-shaped but contract-violating payload. */
  readonly hostile: unknown;
  /** Paise strings that must appear digit-for-digit once rendered. */
  readonly moneyStrings: readonly string[];
  /** Record references that must never appear in a refusal or empty render. */
  readonly recordMarkers: readonly string[];
  readonly fetcher: (context: Gm25AdapterRequestContext, params?: { limit?: number; cursor?: string | null }) =>
    Promise<Gm25ApiResult<unknown>>;
};

/** 2^53 + 1: the smallest integer above the double-precision window at this magnitude. */
export const BIG_PAISE = '9007199254740993';
/** What `Number('9007199254740993')` collapses to — its presence anywhere proves float arithmetic. */
export const FLOAT_COLLAPSE = '9007199254740992';
export const GST_PAISE = '163636363636363';
export const TS = '2026-12-15T09:30:00.000Z';
const UUID_A = 'a1b2c3d4-0000-4000-8000-0000000000e1';
const UUID_B = 'b1b2c3d4-0000-4000-8000-0000000000e2';
const UUID_C = 'c1b2c3d4-0000-4000-8000-0000000000e3';
const E1_PAGE_ONE_CURSOR = 'cur_b14_e1_2';
const E5_PAGE_ONE_CURSOR = 'cur_b14_e5_2';

export const COHORT: readonly CohortEntry[] = [
  {
    id: 'buyer.invoices.payment-status',
    route: BULK_WIRED_ROUTES['buyer.invoices.payment-status'],
    role: 'BUYER',
    titleKey: 'buyerInvoices.title',
    kind: 'page',
    moneyStrings: [BIG_PAISE, GST_PAISE],
    recordMarkers: ['B14/INV/0001'],
    fetcher: fetchBuyerInvoicePaymentStatus,
    live: {
      ok: true,
      data: {
        screenKey: 'buyer.invoices.payment-status',
        limit: 25,
        hasMore: true,
        nextCursor: E1_PAGE_ONE_CURSOR,
        items: [
          {
            invoiceId: UUID_A,
            bookingId: UUID_B,
            propertyId: null,
            invoiceNumber: 'B14/INV/0001',
            fyCode: '25-26',
            sacCode: '998311',
            taxable_paise: BIG_PAISE,
            gst_paise: GST_PAISE,
            total_paise: BIG_PAISE,
            credit_note_paise: '0',
            debit_note_paise: '0',
            issueDate: TS,
            paymentStatus: 'UNKNOWN',
            closeStatus: 'PENDING',
            createdAt: TS,
          },
        ],
      },
    },
    empty: {
      ok: true,
      data: { screenKey: 'buyer.invoices.payment-status', limit: 25, hasMore: false, nextCursor: null, items: [] },
    },
    hostile: { ok: true, data: { screenKey: 'buyer.invoices.payment-status', limit: 25, hasMore: false, nextCursor: null, items: 'not-an-array' } },
  },
  {
    id: 'agency.settlements.summary',
    route: BULK_WIRED_ROUTES['agency.settlements.summary'],
    role: 'AGENCY',
    titleKey: 'agencySummary.title',
    kind: 'page',
    moneyStrings: [BIG_PAISE, GST_PAISE],
    recordMarkers: ['AG/B14/0001'],
    fetcher: fetchAgencySettlementsSummary,
    live: {
      ok: true,
      data: {
        destinationId: 'agency.settlements.summary',
        currency: 'INR',
        workerFeePaise: '0',
        summary: {
          batchCount: 3,
          taxablePaiseTotal: BIG_PAISE,
          gstPaiseTotal: GST_PAISE,
          grossPaiseTotal: BIG_PAISE,
          workerFeePaiseTotal: '0',
        },
        items: [
          {
            id: UUID_A,
            tenantId: UUID_B,
            bookingId: null,
            orgUserId: UUID_C,
            fyCode: '25-26',
            invoiceNumber: 'AG/B14/0001',
            taxablePaise: BIG_PAISE,
            gstPaise: GST_PAISE,
            totalPaise: BIG_PAISE,
            workerFeePaise: '0',
            sacCode: '998501',
            issueDate: TS,
            createdAt: TS,
          },
        ],
        hasMore: false,
        nextCursor: null,
      },
    },
    empty: {
      ok: true,
      data: {
        destinationId: 'agency.settlements.summary',
        currency: 'INR',
        workerFeePaise: '0',
        summary: { batchCount: 0, taxablePaiseTotal: '0', gstPaiseTotal: '0', grossPaiseTotal: '0', workerFeePaiseTotal: '0' },
        items: [],
        hasMore: false,
        nextCursor: null,
      },
    },
    // The ₹0 worker fee is structural, so a non-zero fee is a contract violation, not a value to render.
    hostile: {
      ok: true,
      data: {
        ...({
          destinationId: 'agency.settlements.summary',
          currency: 'INR',
          workerFeePaise: '0',
          summary: { batchCount: 1, taxablePaiseTotal: BIG_PAISE, gstPaiseTotal: GST_PAISE, grossPaiseTotal: BIG_PAISE, workerFeePaiseTotal: '0' },
          items: [
            {
              id: UUID_A,
              tenantId: UUID_B,
              bookingId: null,
              orgUserId: UUID_C,
              fyCode: '25-26',
              invoiceNumber: 'AG/B14/0001',
              taxablePaise: BIG_PAISE,
              gstPaise: GST_PAISE,
              totalPaise: BIG_PAISE,
              workerFeePaise: '0',
              sacCode: '998501',
              issueDate: TS,
              createdAt: TS,
            },
          ],
          hasMore: false,
          nextCursor: null,
        }),
        workerFeePaise: '10',
      },
    },
  },
  {
    id: 'worker.earnings.overtime',
    route: BULK_WIRED_ROUTES['worker.earnings.overtime'],
    role: 'WORKER',
    titleKey: 'workerOvertime.title',
    kind: 'page',
    moneyStrings: [BIG_PAISE],
    recordMarkers: ['rec_b14_ot_1'],
    fetcher: fetchWorkerEarningsOvertime,
    live: {
      ok: true,
      data: { items: [{ recordRef: 'rec_b14_ot_1', overtime_status: 'APPROVED', updatedAt: TS, amount_paise: BIG_PAISE }], nextCursor: null },
    },
    empty: { ok: true, data: { items: [], nextCursor: null } },
    hostile: { ok: true, data: { items: 'not-an-array', nextCursor: null } },
  },
  {
    id: 'worker.earnings.history',
    route: BULK_WIRED_ROUTES['worker.earnings.history'],
    role: 'WORKER',
    titleKey: 'workerHistory.title',
    kind: 'metric',
    moneyStrings: [],
    recordMarkers: [],
    fetcher: fetchWorkerEarningsHistory,
    live: {
      ok: true,
      data: { band: 'INR_10K_100K', asOf: TS, buckets: [{ label: 'Q3', band: '20+' }, { label: 'Q4', band: 'SUPPRESSED' }] },
    },
    // E4 has no empty page: k-anonymity suppression IS its empty state, and it must never look like money.
    empty: { ok: true, data: { band: 'UNKNOWN', asOf: TS } },
    hostile: { ok: true, data: { band: 'MAGIC_NUMBER', asOf: TS } },
  },
  {
    id: 'agency.settlements.holds',
    route: BULK_WIRED_ROUTES['agency.settlements.holds'],
    role: 'AGENCY',
    titleKey: 'agencyHold.title',
    kind: 'page',
    moneyStrings: [BIG_PAISE],
    recordMarkers: ['rec_b14_hold_1'],
    fetcher: fetchAgencySettlementsHolds,
    live: {
      ok: true,
      data: {
        items: [
          { recordRef: 'rec_b14_hold_1', holds_status: 'HELD', updatedAt: TS, amount_paise: BIG_PAISE, version: 4, invoiceRef: 'AG/B14/0001' },
        ],
        nextCursor: E5_PAGE_ONE_CURSOR,
      },
    },
    empty: { ok: true, data: { items: [], nextCursor: null } },
    hostile: { ok: true, data: { items: 'not-an-array', nextCursor: null } },
  },
  {
    id: 'buyer.disputes.sla-status',
    route: BULK_WIRED_ROUTES['buyer.disputes.sla-status'],
    role: 'BUYER',
    titleKey: 'buyerDisputes.title',
    kind: 'page',
    moneyStrings: [],
    recordMarkers: ['rec_b14_sla_1'],
    fetcher: fetchBuyerDisputesSlaStatus,
    live: {
      ok: true,
      data: { items: [{ recordRef: 'rec_b14_sla_1', sla_status_status: 'OVERDUE', updatedAt: TS }], nextCursor: null },
    },
    empty: { ok: true, data: { items: [], nextCursor: null } },
    hostile: { ok: true, data: { items: 'not-an-array', nextCursor: null } },
  },
];

export const COHORT_BY_ID: Readonly<Record<string, CohortEntry>> = Object.freeze(
  Object.fromEntries(COHORT.map((entry) => [entry.id, entry])) as Record<string, CohortEntry>
);

/** Page-two payload for the destinations whose page one advertises a keyset cursor. */
export const PAGE_TWO: Readonly<Record<string, { cursor: string; body: unknown }>> = Object.freeze({
  'buyer.invoices.payment-status': {
    cursor: E1_PAGE_ONE_CURSOR,
    body: {
      ok: true,
      data: {
        screenKey: 'buyer.invoices.payment-status',
        limit: 25,
        hasMore: false,
        nextCursor: null,
        items: [
          {
            invoiceId: UUID_C,
            bookingId: null,
            propertyId: null,
            invoiceNumber: 'B14/INV/0002',
            fyCode: '25-26',
            sacCode: '998311',
            taxable_paise: '100',
            gst_paise: '18',
            total_paise: '118',
            credit_note_paise: '0',
            debit_note_paise: '0',
            issueDate: TS,
            paymentStatus: 'UNKNOWN',
            closeStatus: 'APPROVED',
            createdAt: TS,
          },
        ],
      },
    },
  },
  'agency.settlements.holds': {
    cursor: E5_PAGE_ONE_CURSOR,
    body: {
      ok: true,
      data: { items: [{ recordRef: 'rec_b14_hold_2', holds_status: 'RELEASED', updatedAt: TS, amount_paise: '250', version: 5 }], nextCursor: null },
    },
  },
});

/** Fetch page two through the shipped client, so the cursor is a real request parameter. */
export function pageTwoFixture(id: BulkWiredRoute): { cursor: string; body: unknown } {
  const page = PAGE_TWO[id];
  if (!page) throw new Error(`${id}: no page-two fixture`);
  return page;
}

/** HTTP refusal bodies as the panel sees them (the client derives its copy from status, not from these). */
export function refusalBody(status: number): unknown {
  return { ok: false, error: { code: status === 403 ? 'FORBIDDEN' : status === 401 ? 'UNAUTHENTICATED' : 'DB_UNAVAILABLE' } };
}
