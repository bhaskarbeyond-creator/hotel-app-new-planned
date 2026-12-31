/**
 * AtithiOps V14.61 — Pure browser client for Wave J Read-Only Finance Reconciliation &
 * Ledger Reporting (`/api/v1/finance-reports/*`).
 *
 * Zero Node / DB / server imports. All 2xx payloads fail closed through `zod/mini`.
 */

import * as z from 'zod/mini';
import { pilotOpsFetch, type PilotOpsResult } from './pilotOpsClient';
import { buildKeysetQueryString, type KeysetQueryParams } from './waveCClient';

export const FINANCE_LIVE_BADGE = 'LIVE PG16';
export const FINANCE_OFFLINE_BADGE = 'PREVIEW / OFFLINE — sign in as ADMIN for live PG16';

const nonEmptyStr = z.string().check(z.minLength(1));
const safeInt = z.number().check(z.int());
const nonNegInt = z.number().check(z.int(), z.minimum(0));

export const trialBalanceSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  invoices: z.object({
    count: nonNegInt,
    taxablePaise: nonNegInt,
    gstPaise: nonNegInt,
    totalPaise: nonNegInt,
  }),
  adjustmentNotes: z.object({
    creditNotesCount: nonNegInt,
    debitNotesCount: nonNegInt,
    creditNotesPaise: nonNegInt,
    debitNotesPaise: nonNegInt,
  }),
  serviceCredits: z.object({
    grantPaise: safeInt,
    consumePaise: safeInt,
    expirePaise: safeInt,
    netSignedPaise: safeInt,
  }),
  disputes: z.object({
    count: nonNegInt,
    claimedPaise: nonNegInt,
    workerFeeDeductionPaise: z.literal(0),
  }),
  gstTotalCheckPaise: nonNegInt,
  balanced: z.boolean(),
  balancedNote: nonEmptyStr,
  workerFeeZeroInvariant: z.boolean(),
});
export type TrialBalanceReport = z.infer<typeof trialBalanceSchema>;

export const deferredScheduleItemSchema = z.object({
  fyCode: nonEmptyStr,
  issueMonth: nonEmptyStr,
  invoiceCount: nonNegInt,
  taxablePaise: nonNegInt,
  gstPaise: nonNegInt,
  totalPaise: nonNegInt,
});
export type DeferredScheduleItem = z.infer<typeof deferredScheduleItemSchema>;

export const deferredScheduleSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  openBookingsCount: nonNegInt,
  items: z.array(deferredScheduleItemSchema),
});
export type DeferredScheduleReport = z.infer<typeof deferredScheduleSchema>;

export const taxBreakdownItemSchema = z.object({
  sacCode: nonEmptyStr,
  gstRateBps: z.nullable(nonNegInt),
  rateBucket: nonEmptyStr,
  invoiceCount: nonNegInt,
  taxablePaise: nonNegInt,
  gstPaise: nonNegInt,
});
export type TaxBreakdownItem = z.infer<typeof taxBreakdownItemSchema>;

export const taxBreakdownSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  disclaimer: nonEmptyStr,
  items: z.array(taxBreakdownItemSchema),
});
export type TaxBreakdownReport = z.infer<typeof taxBreakdownSchema>;

export const deadLetterNotifItemSchema = z.object({
  id: nonEmptyStr,
  templateKey: nonEmptyStr,
  purpose: nonEmptyStr,
  locale: nonEmptyStr,
  status: nonEmptyStr,
  attempts: nonNegInt,
  maxAttempts: nonNegInt,
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});
export type DeadLetterNotifItem = z.infer<typeof deadLetterNotifItemSchema>;

export const deadLetterPayoutItemSchema = z.object({
  id: nonEmptyStr,
  idempotencyKey: nonEmptyStr,
  amountPaise: nonNegInt,
  channel: nonEmptyStr,
  attempts: nonNegInt,
  maxAttempts: nonNegInt,
  lastError: z.nullable(z.string()),
  createdAt: nonEmptyStr,
});
export type DeadLetterPayoutItem = z.infer<typeof deadLetterPayoutItemSchema>;

export const deadLetterReviewSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  note: nonEmptyStr,
  payoutOutboxAccessible: z.boolean(),
  items: z.array(deadLetterNotifItemSchema),
  payoutDeadLetters: z.array(deadLetterPayoutItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type DeadLetterReviewReport = z.infer<typeof deadLetterReviewSchema>;

export const cashflowReserveSchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  invoiceTotalPaise: nonNegInt,
  debitNotesPaise: nonNegInt,
  creditNotesPaise: nonNegInt,
  netBilledPaise: safeInt,
  outstandingCreditsLiabilityPaise: safeInt,
  openDisputeExposurePaise: nonNegInt,
  openDisputeExposureCount: nonNegInt,
  note: nonEmptyStr,
});
export type CashflowReserveReport = z.infer<typeof cashflowReserveSchema>;

export const eventProfitabilityItemSchema = z.object({
  bookingId: nonEmptyStr,
  title: nonEmptyStr,
  roleCode: nonEmptyStr,
  headcount: nonNegInt,
  bookingStatus: nonEmptyStr,
  invoicedPaise: nonNegInt,
  debitNotesPaise: nonNegInt,
  creditNotesPaise: nonNegInt,
  netBilledPaise: safeInt,
  disputeCount: nonNegInt,
  disputeClaimedPaise: nonNegInt,
  buyerRecoveryPaise: nonNegInt,
  agencyRecoveryPaise: nonNegInt,
  workerDeductionPaise: z.literal(0),
  latestCloseStatus: z.nullable(z.string()),
  latestApprovedHeadcount: z.nullable(nonNegInt),
  createdAt: nonEmptyStr,
});
export type EventProfitabilityItem = z.infer<typeof eventProfitabilityItemSchema>;

export const eventProfitabilitySchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  items: z.array(eventProfitabilityItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type EventProfitabilityReport = z.infer<typeof eventProfitabilitySchema>;

function formatExactInrFromPaiseBigInt(paise: number | bigint): string {
  const wholePaise =
    typeof paise === 'bigint'
      ? paise
      : Number.isFinite(paise)
        ? BigInt(Number.isInteger(paise) ? paise : Math.round(paise))
        : 0n;
  const sign = wholePaise < 0n ? '-' : '';
  const absPaise = wholePaise < 0n ? -wholePaise : wholePaise;
  const rupeesStr = (absPaise / 100n).toString();
  const remPaiseStr = (absPaise % 100n).toString().padStart(2, '0');
  const groupedRupees =
    rupeesStr.length <= 3
      ? rupeesStr
      : `${rupeesStr.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${rupeesStr.slice(-3)}`;
  return `${sign}₹${groupedRupees}.${remPaiseStr}`;
}

export function formatInrPaise(paise: number | bigint): string {
  return formatExactInrFromPaiseBigInt(paise);
}

export function fetchTrialBalance(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<TrialBalanceReport>> {
  return pilotOpsFetch('/api/v1/finance-reports/trial-balance', trialBalanceSchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchDeferredSchedule(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<DeferredScheduleReport>> {
  return pilotOpsFetch('/api/v1/finance-reports/deferred-schedule', deferredScheduleSchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchTaxBreakdown(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<TaxBreakdownReport>> {
  return pilotOpsFetch('/api/v1/finance-reports/tax-breakdown', taxBreakdownSchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchDeadLetterReview(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<DeadLetterReviewReport>> {
  const qs = buildKeysetQueryString({
    sort: params.sort,
    dir: params.dir,
    limit: params.limit,
    cursor: params.cursor,
  });
  return pilotOpsFetch(`/api/v1/finance-reports/dead-letter-review${qs}`, deadLetterReviewSchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchCashflowReserve(
  authToken: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<CashflowReserveReport>> {
  return pilotOpsFetch('/api/v1/finance-reports/cashflow-reserve', cashflowReserveSchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchEventProfitability(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<EventProfitabilityReport>> {
  const qs = buildKeysetQueryString({
    sort: params.sort,
    dir: params.dir,
    limit: params.limit,
    cursor: params.cursor,
  });
  return pilotOpsFetch(`/api/v1/finance-reports/event-profitability${qs}`, eventProfitabilitySchema, {
    authToken,
    fetchImpl,
  });
}
