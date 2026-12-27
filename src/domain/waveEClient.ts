/**
 * AtithiOps V14.55 — Pure browser client for Wave E Commercial, GST Ledger,
 * Non-Cash Credits, Approved Ad Slots & Referrals (`/api/v1/commercial/*`).
 * Zero Node / DB / server imports. All 2xx payloads fail closed through `zod/mini`.
 */

import * as z from 'zod/mini';
import { pilotOpsFetch, type PilotOpsResult } from './pilotOpsClient';
import {
  buildKeysetQueryString,
  makeKeysetPageSchema,
  type KeysetPage,
  type KeysetQueryParams,
} from './waveCClient';

export const COMMERCIAL_LIVE_BADGE = 'LIVE PG16';
export const COMMERCIAL_OFFLINE_BADGE = 'PREVIEW / OFFLINE — sign in for live PG16';

export const APPROVED_AD_SLOT_TYPES = [
  'SPONSORED_URGENT_SHIFT',
  'PREFERRED_AGENCY',
  'B2B_PARTNER_CARD',
] as const;
export type ApprovedAdSlotType = (typeof APPROVED_AD_SLOT_TYPES)[number];

const nonEmptyStr = z.string().check(z.minLength(1));
const nonNegInt = z.number().check(z.int(), z.minimum(0));
const posInt = z.number().check(z.int(), z.minimum(1));
const isoDateStr = z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/));
const fyCodeStr = z.string().check(z.regex(/^[0-9]{2}-[0-9]{2}$/));
const sacCodeStr = z.string().check(z.regex(/^[0-9]{6}$/));
const rule46SerialStr = z.string().check(z.minLength(1), z.maxLength(16));
const sha256HexStr = z.string().check(z.regex(/^[0-9a-f]{64}$/));
const attributionCodeStr = z.string().check(z.regex(/^[A-Z0-9-]{4,32}$/));

export const gstInvoiceSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  bookingId: z.nullable(z.string()),
  orgUserId: nonEmptyStr,
  fyCode: fyCodeStr,
  invoiceNumber: rule46SerialStr,
  taxablePaise: nonNegInt,
  gstPaise: nonNegInt,
  totalPaise: nonNegInt,
  gstRateBps: z.optional(z.nullable(z.number().check(z.int(), z.minimum(0), z.maximum(2800)))),
  sacCode: sacCodeStr,
  issueDate: isoDateStr,
  createdAt: nonEmptyStr,
});
export type GstInvoiceRecord = z.infer<typeof gstInvoiceSchema>;

export const gstAdjustmentNoteSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  invoiceId: nonEmptyStr,
  noteKind: z.enum(['CN', 'DN']),
  fyCode: fyCodeStr,
  noteNumber: rule46SerialStr,
  amountPaise: posInt,
  reason: nonEmptyStr,
  issueDate: isoDateStr,
  createdAt: nonEmptyStr,
});
export type GstAdjustmentNoteRecord = z.infer<typeof gstAdjustmentNoteSchema>;

export const serviceCreditEntrySchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  orgUserId: nonEmptyStr,
  entryKind: z.enum(['GRANT', 'CONSUME', 'EXPIRE']),
  deltaPaise: z.number().check(
    z.int(),
    z.refine((v) => v !== 0)
  ),
  referenceNote: nonEmptyStr,
  idempotencyKey: nonEmptyStr,
  payloadSha256: sha256HexStr,
  createdAt: nonEmptyStr,
});
export type ServiceCreditEntryRecord = z.infer<typeof serviceCreditEntrySchema>;

export const serviceCreditMutationSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  orgUserId: nonEmptyStr,
  entryKind: z.enum(['GRANT', 'CONSUME', 'EXPIRE']),
  deltaPaise: z.number().check(
    z.int(),
    z.refine((v) => v !== 0)
  ),
  referenceNote: nonEmptyStr,
  idempotencyKey: nonEmptyStr,
  payloadSha256: sha256HexStr,
  createdAt: nonEmptyStr,
  replayed: z.boolean(),
  balanceAfterPaise: z.optional(nonNegInt),
});
export type ServiceCreditMutationRecord = z.infer<typeof serviceCreditMutationSchema>;

export const serviceCreditBalanceSchema = z.object({
  source: z.literal('PG16_LIVE'),
  mode: z.literal('CLOSED_SYSTEM_NON_CASH'),
  orgUserId: nonEmptyStr,
  balancePaise: nonNegInt,
  nonTransferable: z.literal(true),
  nonWithdrawable: z.literal(true),
});
export type ServiceCreditBalance = z.infer<typeof serviceCreditBalanceSchema>;

export const approvedAdSlotSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  slotType: z.enum(APPROVED_AD_SLOT_TYPES),
  sponsorUserId: z.optional(z.nullable(z.string())),
  title: nonEmptyStr,
  active: z.boolean(),
  startsAt: nonEmptyStr,
  endsAt: nonEmptyStr,
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});
export type ApprovedAdSlotRecord = z.infer<typeof approvedAdSlotSchema>;

export const referralAttributionSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  referrerUserId: nonEmptyStr,
  referredUserId: nonEmptyStr,
  attributionCode: attributionCodeStr,
  createdAt: nonEmptyStr,
});
export type ReferralAttributionRecord = z.infer<typeof referralAttributionSchema>;

export const gstInvoicePageSchema = makeKeysetPageSchema(gstInvoiceSchema);
export const gstAdjustmentNotePageSchema = makeKeysetPageSchema(gstAdjustmentNoteSchema);
export const serviceCreditPageSchema = makeKeysetPageSchema(serviceCreditEntrySchema);
export const approvedAdSlotPageSchema = makeKeysetPageSchema(approvedAdSlotSchema);
export const referralPageSchema = makeKeysetPageSchema(referralAttributionSchema);

export function fetchGstInvoices(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<GstInvoiceRecord>>> {
  return pilotOpsFetch(
    `/api/v1/commercial/invoices${buildKeysetQueryString(params)}`,
    gstInvoicePageSchema,
    { authToken, fetchImpl }
  );
}

export function issueGstInvoice(
  authToken: string,
  payload: {
    orgUserId: string;
    bookingId?: string | null;
    taxablePaise: number;
    gstPaise: number;
    gstRateBps?: number;
    sacCode: string;
    issueDate: string;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<GstInvoiceRecord>> {
  return pilotOpsFetch('/api/v1/commercial/invoices', gstInvoiceSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function fetchGstAdjustmentNotes(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<GstAdjustmentNoteRecord>>> {
  return pilotOpsFetch(
    `/api/v1/commercial/adjustment-notes${buildKeysetQueryString(params)}`,
    gstAdjustmentNotePageSchema,
    { authToken, fetchImpl }
  );
}

export function issueGstAdjustmentNote(
  authToken: string,
  payload: {
    invoiceId: string;
    noteKind: 'CN' | 'DN';
    amountPaise: number;
    reason: string;
    issueDate: string;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<GstAdjustmentNoteRecord>> {
  return pilotOpsFetch('/api/v1/commercial/adjustment-notes', gstAdjustmentNoteSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function fetchServiceCredits(
  authToken: string,
  params: KeysetQueryParams & { orgUserId?: string } = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<ServiceCreditEntryRecord>>> {
  const base = buildKeysetQueryString(params);
  const suffix = params.orgUserId
    ? `${base ? `${base}&` : '?'}orgUserId=${encodeURIComponent(params.orgUserId)}`
    : base;
  return pilotOpsFetch(`/api/v1/commercial/credits${suffix}`, serviceCreditPageSchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchServiceCreditBalance(
  authToken: string,
  orgUserId?: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<ServiceCreditBalance>> {
  const qs = orgUserId ? `?orgUserId=${encodeURIComponent(orgUserId)}` : '';
  return pilotOpsFetch(`/api/v1/commercial/credits/balance${qs}`, serviceCreditBalanceSchema, {
    authToken,
    fetchImpl,
  });
}

export function postServiceCreditEntry(
  authToken: string,
  payload: {
    orgUserId?: string;
    entryKind: 'GRANT' | 'CONSUME' | 'EXPIRE';
    deltaPaise: number;
    referenceNote: string;
    idempotencyKey: string;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<ServiceCreditMutationRecord>> {
  return pilotOpsFetch('/api/v1/commercial/credits', serviceCreditMutationSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function fetchApprovedAdSlots(
  authToken: string,
  params: KeysetQueryParams & { activeOnly?: boolean } = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<ApprovedAdSlotRecord>>> {
  const base = buildKeysetQueryString(params);
  const suffix = params.activeOnly
    ? `${base ? `${base}&` : '?'}activeOnly=true`
    : base;
  return pilotOpsFetch(`/api/v1/commercial/ad-slots${suffix}`, approvedAdSlotPageSchema, {
    authToken,
    fetchImpl,
  });
}

export function createApprovedAdSlot(
  authToken: string,
  payload: {
    slotType: ApprovedAdSlotType;
    sponsorUserId: string;
    title: string;
    active?: boolean;
    startsAt: string;
    endsAt: string;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<ApprovedAdSlotRecord>> {
  return pilotOpsFetch('/api/v1/commercial/ad-slots', approvedAdSlotSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}

export function fetchReferrals(
  authToken: string,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<KeysetPage<ReferralAttributionRecord>>> {
  return pilotOpsFetch(
    `/api/v1/commercial/referrals${buildKeysetQueryString(params)}`,
    referralPageSchema,
    { authToken, fetchImpl }
  );
}

export function createReferral(
  authToken: string,
  payload: {
    referrerUserId: string;
    referredUserId: string;
    attributionCode: string;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<ReferralAttributionRecord>> {
  return pilotOpsFetch('/api/v1/commercial/referrals', referralAttributionSchema, {
    method: 'POST',
    authToken,
    body: payload,
    fetchImpl,
  });
}
