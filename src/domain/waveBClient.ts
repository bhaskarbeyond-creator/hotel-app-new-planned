/**
 * AtithiOps V14.52 — Pure browser client for Wave B Pilot Ops endpoints:
 *   - GET  /api/v1/pilot-ops/command-centre/summary  (ADMIN only)
 *   - GET  /api/v1/pilot-ops/shift-closes            (BUYER | AGENCY | ADMIN)
 *   - POST /api/v1/pilot-ops/shift-closes            (BUYER | AGENCY | ADMIN)
 *
 * Zero Node / DB / server imports. All 2xx payloads fail closed through `zod/mini`.
 */

import * as z from 'zod/mini';
import { pilotOpsFetch, type PilotOpsResult } from './pilotOpsClient';

export const ADMIN_PREVIEW_BADGE_LABEL = 'PREVIEW / OFFLINE — sign in as Admin';
export const WAVE_B_LIVE_BADGE_LABEL = 'LIVE PG16';

export type ShiftCloseStatus = 'SUBMITTED' | 'FINANCE_APPROVED' | 'DISPUTED';
export type ShiftCloseActorRole = 'BUYER' | 'AGENCY' | 'ADMIN';

const nonNegativeInt = z.number().check(z.int(), z.minimum(0));
const nonEmptyStr = z.string().check(z.minLength(1));
const PAN_PATTERN_REGEX = /\b[A-Za-z]{5}[0-9]{4}[A-Za-z]\b/;
const TEN_PLUS_DIGITS_SEP_REGEX = /(?:[0-9०-९][\s.-]*){10,}/;

export function containsRawPiiInNotes(raw: string): boolean {
  if (!raw) return false;
  return PAN_PATTERN_REGEX.test(raw) || TEN_PLUS_DIGITS_SEP_REGEX.test(raw);
}

export const commandCentreSummarySchema = z.object({
  source: z.literal('PG16_LIVE'),
  generatedAt: nonEmptyStr,
  istDate: z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/)),
  bookings: z.object({
    total: nonNegativeInt,
    open: nonNegativeInt,
    allocated: nonNegativeInt,
    inProgress: nonNegativeInt,
    reconciling: nonNegativeInt,
    closed: nonNegativeInt,
    cancelled: nonNegativeInt,
  }),
  shiftAlerts: z.object({
    total: nonNegativeInt,
    open: nonNegativeInt,
    acknowledged: nonNegativeInt,
    resolved: nonNegativeInt,
    sosOpen: nonNegativeInt,
  }),
  workerKyc: z.object({
    total: nonNegativeInt,
    pending: nonNegativeInt,
    verified: nonNegativeInt,
    expiringSoon: nonNegativeInt,
    expired: nonNegativeInt,
    rejected: nonNegativeInt,
  }),
  standbyPool: z.object({
    total: nonNegativeInt,
    ready: nonNegativeInt,
    assigned: nonNegativeInt,
    unavailable: nonNegativeInt,
  }),
  dpdpConsents: z.object({
    total: nonNegativeInt,
    consents: nonNegativeInt,
    withdrawals: nonNegativeInt,
    exports: nonNegativeInt,
  }),
  financeShiftCloses: z.object({
    total: nonNegativeInt,
    submitted: nonNegativeInt,
    financeApproved: nonNegativeInt,
    disputed: nonNegativeInt,
  }),
});

export type CommandCentreSummary = z.infer<typeof commandCentreSummarySchema>;

export const financeShiftCloseRecordSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  bookingId: nonEmptyStr,
  closedByUserId: nonEmptyStr,
  actorRole: z.enum(['BUYER', 'AGENCY', 'ADMIN']),
  approvedHeadcount: z.number().check(z.int(), z.minimum(0), z.maximum(10_000)),
  status: z.enum(['SUBMITTED', 'FINANCE_APPROVED', 'DISPUTED']),
  notes: z.nullable(z.string()),
  createdAt: nonEmptyStr,
});

export type FinanceShiftCloseRecord = z.infer<typeof financeShiftCloseRecordSchema>;

export const financeShiftCloseListSchema = z.array(financeShiftCloseRecordSchema);

export function fetchCommandCentreSummary(
  authToken?: string | null,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<CommandCentreSummary>> {
  return pilotOpsFetch<CommandCentreSummary>(
    '/api/v1/pilot-ops/command-centre/summary',
    commandCentreSummarySchema,
    { authToken, fetchImpl }
  );
}

export function listFinanceShiftCloses(
  authToken?: string | null,
  bookingId?: string | null,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<FinanceShiftCloseRecord[]>> {
  const qs = bookingId ? `?bookingId=${encodeURIComponent(bookingId)}` : '';
  return pilotOpsFetch<FinanceShiftCloseRecord[]>(
    `/api/v1/pilot-ops/shift-closes${qs}`,
    financeShiftCloseListSchema,
    { authToken, fetchImpl }
  );
}

export function createFinanceShiftClose(
  body: {
    bookingId: string;
    approvedHeadcount: number;
    status: ShiftCloseStatus;
    notes?: string | null;
  },
  authToken?: string | null,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<FinanceShiftCloseRecord>> {
  return pilotOpsFetch<FinanceShiftCloseRecord>(
    '/api/v1/pilot-ops/shift-closes',
    financeShiftCloseRecordSchema,
    {
      method: 'POST',
      authToken,
      body,
      fetchImpl,
    }
  );
}
