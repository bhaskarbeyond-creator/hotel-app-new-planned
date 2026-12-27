/**
 * AtithiOps V14.68 — Pure browser client for Wave Q Day-One Operations API
 * (`/api/v1/day-one/*`: atomic shift swaps, notifications bell, mutual ratings,
 * and ADMIN-only Tally-compatible CSV invoice export for `I3`).
 *
 * Zero Node / DB / server imports. All 2xx payloads fail closed through `zod/mini`.
 */

import * as z from 'zod/mini';
import { pilotOpsFetch, type PilotOpsResult } from './pilotOpsClient';
import { buildKeysetQueryString, type KeysetQueryParams } from './waveCClient';

export const DAY_ONE_LIVE_BADGE = 'LIVE PG16';
export const DAY_ONE_OFFLINE_BADGE = 'PREVIEW / OFFLINE — sign in for live PG16';

const nonEmptyStr = z.string().check(z.minLength(1));
const nonNegInt = z.number().check(z.int(), z.minimum(0));

export const notificationKindSchema = z.enum(['SHIFT_ALERT', 'OUTBOX', 'DPDP_REQUEST']);
export type NotificationKind = z.infer<typeof notificationKindSchema>;

export const notificationSeveritySchema = z.enum(['HIGH', 'MEDIUM', 'INFO']);

export const shiftSwapItemSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  bookingId: nonEmptyStr,
  releasedAssignmentId: nonEmptyStr,
  replacementAssignmentId: nonEmptyStr,
  initiatedByUserId: nonEmptyStr,
  reason: nonEmptyStr,
  createdAt: nonEmptyStr,
});
export type ShiftSwapItem = z.infer<typeof shiftSwapItemSchema>;

export const shiftSwapListResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  items: z.array(shiftSwapItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type ShiftSwapListResponse = z.infer<typeof shiftSwapListResponseSchema>;

export const createShiftSwapResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  releasedAssignmentId: nonEmptyStr,
  replacementAssignmentId: nonEmptyStr,
  swap: shiftSwapItemSchema,
});
export type CreateShiftSwapResponse = z.infer<typeof createShiftSwapResponseSchema>;

export const notificationItemSchema = z.object({
  itemKind: notificationKindSchema,
  itemId: nonEmptyStr,
  title: nonEmptyStr,
  status: nonEmptyStr,
  severity: notificationSeveritySchema,
  read: z.boolean(),
  readAt: z.nullable(z.string()),
  createdAt: nonEmptyStr,
});
export type NotificationItem = z.infer<typeof notificationItemSchema>;

export const notificationsResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  items: z.array(notificationItemSchema),
  unreadCount: nonNegInt,
});
export type NotificationsResponse = z.infer<typeof notificationsResponseSchema>;

export const markNotificationReadResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  itemKind: notificationKindSchema,
  itemId: nonEmptyStr,
  read: z.literal(true),
});

export const shiftRatingItemSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  bookingId: nonEmptyStr,
  raterUserId: nonEmptyStr,
  rateeUserId: nonEmptyStr,
  score: z.number().check(z.int(), z.minimum(1), z.maximum(5)),
  note: z.nullable(z.string()),
  createdAt: nonEmptyStr,
});
export type ShiftRatingItem = z.infer<typeof shiftRatingItemSchema>;

export const shiftRatingListResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  items: z.array(shiftRatingItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type ShiftRatingListResponse = z.infer<typeof shiftRatingListResponseSchema>;

export const createShiftRatingResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  item: shiftRatingItemSchema,
});

export const accountingExportRowSchema = z.object({
  docKind: z.enum(['INV', 'CN', 'DN']),
  fyCode: nonEmptyStr,
  invoiceNumber: nonEmptyStr,
  issueDate: nonEmptyStr,
  sacCode: nonEmptyStr,
  gstRateBps: nonNegInt,
  taxablePaise: nonNegInt,
  gstPaise: nonNegInt,
  totalPaise: nonNegInt,
  referenceInvoiceNumber: z.nullable(z.string()),
  reason: z.nullable(z.string()),
});
export type AccountingExportRow = z.infer<typeof accountingExportRowSchema>;

export const accountingExportResponseSchema = z.object({
  source: z.literal('PG16_LIVE'),
  note: nonEmptyStr,
  workerFeePaise: z.literal(0),
  rowCount: nonNegInt,
  rows: z.array(accountingExportRowSchema),
});
export type AccountingExportResponse = z.infer<typeof accountingExportResponseSchema>;

export async function fetchShiftSwaps(
  authToken: string,
  params: KeysetQueryParams = {}
): Promise<PilotOpsResult<ShiftSwapListResponse>> {
  const qs = buildKeysetQueryString(params);
  return pilotOpsFetch(`/api/v1/day-one/swaps${qs}`, shiftSwapListResponseSchema, {
    authToken,
  });
}

export async function createShiftSwap(
  authToken: string,
  input: {
    releasedAssignmentId: string;
    replacementWorkerUserId: string;
    reason: string;
  }
): Promise<PilotOpsResult<CreateShiftSwapResponse>> {
  return pilotOpsFetch('/api/v1/day-one/swaps', createShiftSwapResponseSchema, {
    method: 'POST',
    authToken,
    body: input,
  });
}

export async function fetchNotifications(
  authToken: string,
  params: { kind?: 'ALL' | NotificationKind; unreadOnly?: boolean; limit?: number } = {}
): Promise<PilotOpsResult<NotificationsResponse>> {
  const search = new URLSearchParams();
  if (params.kind && params.kind !== 'ALL') search.set('kind', params.kind);
  if (params.unreadOnly) search.set('unreadOnly', 'true');
  if (params.limit) search.set('limit', String(params.limit));
  const qs = search.toString();
  return pilotOpsFetch(
    `/api/v1/day-one/notifications${qs ? `?${qs}` : ''}`,
    notificationsResponseSchema,
    { authToken }
  );
}

export async function markNotificationRead(
  authToken: string,
  input: { itemKind: NotificationKind; itemId: string }
): Promise<PilotOpsResult<z.infer<typeof markNotificationReadResponseSchema>>> {
  return pilotOpsFetch(
    '/api/v1/day-one/notifications/read',
    markNotificationReadResponseSchema,
    {
      method: 'POST',
      authToken,
      body: input,
    }
  );
}

export async function fetchShiftRatings(
  authToken: string,
  params: KeysetQueryParams = {}
): Promise<PilotOpsResult<ShiftRatingListResponse>> {
  const qs = buildKeysetQueryString(params);
  return pilotOpsFetch(`/api/v1/day-one/ratings${qs}`, shiftRatingListResponseSchema, {
    authToken,
  });
}

export async function createShiftRating(
  authToken: string,
  input: {
    bookingId: string;
    rateeUserId: string;
    score: number;
    note?: string;
  }
): Promise<PilotOpsResult<z.infer<typeof createShiftRatingResponseSchema>>> {
  return pilotOpsFetch('/api/v1/day-one/ratings', createShiftRatingResponseSchema, {
    method: 'POST',
    authToken,
    body: input,
  });
}

export async function fetchAccountingExportInvoices(
  authToken: string,
  params: { fyCode?: string } = {}
): Promise<PilotOpsResult<AccountingExportResponse>> {
  const qs = params.fyCode?.trim()
    ? `?fyCode=${encodeURIComponent(params.fyCode.trim())}`
    : '';
  return pilotOpsFetch(
    `/api/v1/day-one/accounting-export/invoices${qs}`,
    accountingExportResponseSchema,
    { authToken }
  );
}
