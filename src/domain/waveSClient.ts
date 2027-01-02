/**
 * AtithiOps V14.70 — Pure browser client for Wave S Final Six Operational Screens API
 * (`/api/wave-s/*`: W-06 DBT payout tracker, C10 sandbox roster blasts,
 * M2 city-gated bidding discovery, M3 k-anonymized supply density,
 * L2 DPDP export manifest & erasure dry-run, I2 read-only Razorpay sandbox connector).
 *
 * Zero Node / DB / server imports. All 2xx payloads fail closed through `zod/mini`.
 * ₹0 worker fee forever; ZERO worker wallets; ZERO raw PII/GPS/secrets.
 */

import * as z from 'zod/mini';
import { pilotOpsFetch, type PilotOpsResult } from './pilotOpsClient';
import { buildKeysetQueryString, type KeysetQueryParams } from './waveCClient';

export const FINAL_SIX_LIVE_BADGE = 'LIVE PG16';
export const FINAL_SIX_OFFLINE_BADGE = 'PREVIEW / OFFLINE — sign in for live PG16';

const nonEmptyStr = z.string().check(z.minLength(1));
const nonNegInt = z.number().check(z.int(), z.minimum(0));

export const payoutTrackerItemSchema = z.object({
  id: nonEmptyStr,
  workerId: nonEmptyStr,
  shiftCloseId: z.nullable(z.string()),
  bankAccountMasked: nonEmptyStr,
  upiHandleMasked: z.nullable(z.string()),
  grossAmountPaise: nonNegInt,
  bonusPaise: z.optional(nonNegInt),
  workerFeePaise: z.literal(0),
  status: z.enum(['SCHEDULED_SANDBOX', 'PROCESSING', 'PAID', 'FAILED']),
  utrMasked: z.nullable(z.string()),
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});
export type PayoutTrackerItem = z.infer<typeof payoutTrackerItemSchema>;

export const payoutTrackerListSchema = z.object({
  source: z.literal('PG16_LIVE'),
  liveSettlementEnabled: z.literal(false),
  workerFeePaise: z.literal(0),
  items: z.array(payoutTrackerItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type PayoutTrackerList = z.infer<typeof payoutTrackerListSchema>;

export const blastRecipientSchema = z.object({
  id: nonEmptyStr,
  workerAlias: nonEmptyStr,
  workerId: z.nullable(z.string()),
  deliveryStatus: z.enum(['QUEUED_SANDBOX', 'SENT', 'DELIVERED', 'FAILED']),
  responseStatus: z.enum(['PENDING', 'CONFIRMED', 'DECLINED']),
  respondedAt: z.nullable(z.string()),
  createdAt: nonEmptyStr,
});
export type BlastRecipient = z.infer<typeof blastRecipientSchema>;

export const rosterBlastItemSchema = z.object({
  id: nonEmptyStr,
  agencyId: nonEmptyStr,
  shiftRequestId: z.nullable(z.string()),
  templateCode: nonEmptyStr,
  status: z.enum(['QUEUED_SANDBOX', 'PARTIAL', 'COMPLETED', 'CANCELLED']),
  totalRecipients: nonNegInt,
  confirmedCount: nonNegInt,
  declinedCount: nonNegInt,
  createdBy: nonEmptyStr,
  createdAt: nonEmptyStr,
  recipients: z.array(blastRecipientSchema),
});
export type RosterBlastItem = z.infer<typeof rosterBlastItemSchema>;

export const rosterBlastListSchema = z.object({
  source: z.literal('PG16_LIVE'),
  liveDispatchEnabled: z.literal(false),
  items: z.array(rosterBlastListItemShape()),
  nextCursor: z.nullable(z.string()),
});
function rosterBlastListItemShape() {
  return rosterBlastItemSchema;
}
export type RosterBlastList = z.infer<typeof rosterBlastListSchema>;

export const createRosterBlastResponseSchema = z.object({
  id: nonEmptyStr,
  agencyId: nonEmptyStr,
  shiftRequestId: z.nullable(z.string()),
  templateCode: nonEmptyStr,
  status: z.enum(['QUEUED_SANDBOX', 'PARTIAL', 'COMPLETED', 'CANCELLED']),
  totalRecipients: nonNegInt,
  confirmedCount: nonNegInt,
  declinedCount: nonNegInt,
  createdBy: nonEmptyStr,
  createdAt: nonEmptyStr,
  liveDispatchEnabled: z.literal(false),
  recipients: z.array(blastRecipientSchema),
});
export type CreateRosterBlastResponse = z.infer<typeof createRosterBlastResponseSchema>;

export const respondRosterBlastResponseSchema = z.object({
  blast: z.object({
    id: nonEmptyStr,
    status: z.enum(['QUEUED_SANDBOX', 'PARTIAL', 'COMPLETED', 'CANCELLED']),
    totalRecipients: nonNegInt,
    confirmedCount: nonNegInt,
    declinedCount: nonNegInt,
  }),
  recipient: z.object({
    id: nonEmptyStr,
    workerAlias: nonEmptyStr,
    workerId: z.nullable(z.string()),
    deliveryStatus: z.enum(['QUEUED_SANDBOX', 'SENT', 'DELIVERED', 'FAILED']),
    responseStatus: z.enum(['PENDING', 'CONFIRMED', 'DECLINED']),
    respondedAt: z.nullable(z.string()),
  }),
});
export type RespondRosterBlastResponse = z.infer<typeof respondRosterBlastResponseSchema>;

export const biddingDiscoveryListingSchema = z.object({
  id: nonEmptyStr,
  slotType: nonEmptyStr,
  title: nonEmptyStr,
  active: z.boolean(),
  startsAt: nonEmptyStr,
  endsAt: nonEmptyStr,
});

export const biddingDiscoverySchema = z.object({
  source: z.literal('PG16_LIVE'),
  cityCode: nonEmptyStr,
  cityName: z.nullable(z.string()),
  cityLive: z.boolean(),
  pilotTier: nonEmptyStr,
  reason: z.nullable(z.literal('CITY_NOT_LIVE')),
  listings: z.array(biddingDiscoveryListingSchema),
});
export type BiddingDiscoveryPayload = z.infer<typeof biddingDiscoverySchema>;

export const supplyDensityBandSchema = z.enum(['<5', '5-9', '10-14', '15+']);
export type SupplyDensityBand = z.infer<typeof supplyDensityBandSchema>;

export const supplyDensityBucketSchema = z.object({
  cityCode: nonEmptyStr,
  zoneCode: nonEmptyStr,
  activeVenueCount: nonNegInt,
  band: supplyDensityBandSchema,
  suppressed: z.boolean(),
});

export const supplyDensitySchema = z.object({
  source: z.literal('PG16_LIVE'),
  minK: z.number().check(z.int(), z.minimum(5)),
  exactGpsExposed: z.literal(false),
  cityFilter: z.nullable(z.string()),
  buckets: z.array(supplyDensityBucketSchema),
});
export type SupplyDensityPayload = z.infer<typeof supplyDensitySchema>;

export const dpdpExportBundleSchema = z.object({
  source: z.literal('PG16_LIVE'),
  requestId: nonEmptyStr,
  requesterUserId: nonEmptyStr,
  requestKind: z.enum(['EXPORT', 'ERASURE']),
  status: nonEmptyStr,
  legalHold: z.boolean(),
  statutoryRetentionUntil: z.nullable(z.string()),
  reasonNote: nonEmptyStr,
  automatedExportPending: z.literal(true),
  manifestSha256: nonEmptyStr,
  exportedAtUtc: nonEmptyStr,
  collections: z.array(
    z.object({
      table: nonEmptyStr,
      recordCount: nonNegInt,
      scrubbed: z.literal(true),
    })
  ),
});
export type DpdpExportBundle = z.infer<typeof dpdpExportBundleSchema>;

export const dpdpErasureDryRunSchema = z.object({
  source: z.literal('PG16_LIVE'),
  requestId: nonEmptyStr,
  requestKind: z.enum(['EXPORT', 'ERASURE']),
  status: nonEmptyStr,
  legalHold: z.boolean(),
  statutoryRetentionUntil: z.nullable(z.string()),
  verdict: z.enum(['LEGAL_HOLD_ACTIVE', 'STATUTORY_RETENTION_ACTIVE', 'ELIGIBLE_FOR_REVIEW']),
  dryRunOnly: z.literal(true),
  automatedErasureEnabled: z.literal(false),
  evaluatedAtUtc: nonEmptyStr,
});
export type DpdpErasureDryRun = z.infer<typeof dpdpErasureDryRunSchema>;

export const razorpaySandboxStatusSchema = z.object({
  source: z.literal('ENV_FLAGS_ONLY'),
  mode: z.literal('SANDBOX_READ_ONLY'),
  liveSettlementEnabled: z.literal(false),
  razorpayKeyIdConfigured: z.boolean(),
  razorpayKeySecretConfigured: z.boolean(),
  razorpayWebhookSecretConfigured: z.boolean(),
  razorpayPaymentsWebhookSecretConfigured: z.boolean(),
  razorpayXKeyIdConfigured: z.boolean(),
  razorpayXKeySecretConfigured: z.boolean(),
  razorpayXAccountConfigured: z.boolean(),
  whatsappTokenConfigured: z.boolean(),
  whatsappWebhookVerifyConfigured: z.boolean(),
  whatsappAppSecretConfigured: z.boolean(),
  checkedAtUtc: nonEmptyStr,
});
export type RazorpaySandboxStatus = z.infer<typeof razorpaySandboxStatusSchema>;

export const webhookEventItemSchema = z.object({
  id: nonEmptyStr,
  provider: z.enum(['RAZORPAY', 'RAZORPAYX', 'META_WA']),
  eventType: nonEmptyStr,
  signatureVerified: z.boolean(),
  httpStatus: nonNegInt,
  payloadSha256: nonEmptyStr,
  receivedAt: nonEmptyStr,
});

export const webhookEventListSchema = z.object({
  source: z.literal('PG16_LIVE'),
  rawPayloadsStored: z.literal(false),
  items: z.array(webhookEventItemSchema),
  nextCursor: z.nullable(z.string()),
});
export type WebhookEventList = z.infer<typeof webhookEventListSchema>;

export function fetchWorkerPayoutTracker(
  authToken?: string | null,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<PayoutTrackerList>> {
  const qs = buildKeysetQueryString(params);
  return pilotOpsFetch(`/api/wave-s/worker/payout-tracker${qs}`, payoutTrackerListSchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchRosterBlasts(
  authToken?: string | null,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<RosterBlastList>> {
  const qs = buildKeysetQueryString(params);
  return pilotOpsFetch(`/api/wave-s/agency/roster-blasts${qs}`, rosterBlastListSchema, {
    authToken,
    fetchImpl,
  });
}

export function createRosterBlast(
  authToken: string | null | undefined,
  input: {
    templateCode: string;
    shiftRequestId?: string | null;
    recipients: Array<{ workerAlias: string; workerId?: string | null }>;
  },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<CreateRosterBlastResponse>> {
  return pilotOpsFetch('/api/wave-s/agency/roster-blasts', createRosterBlastResponseSchema, {
    method: 'POST',
    authToken,
    body: input,
    fetchImpl,
  });
}

export function respondRosterBlast(
  authToken: string | null | undefined,
  blastId: string,
  input: { recipientId: string; response: 'CONFIRMED' | 'DECLINED' },
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<RespondRosterBlastResponse>> {
  return pilotOpsFetch(
    `/api/wave-s/agency/roster-blasts/${encodeURIComponent(blastId)}/respond`,
    respondRosterBlastResponseSchema,
    { method: 'POST', authToken, body: input, fetchImpl }
  );
}

export function fetchBiddingDiscovery(
  authToken?: string | null,
  cityCode = 'VIZ',
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<BiddingDiscoveryPayload>> {
  const qs = `?cityCode=${encodeURIComponent(cityCode.trim().toUpperCase() || 'VIZ')}`;
  return pilotOpsFetch(`/api/wave-s/marketplace/bidding-discovery${qs}`, biddingDiscoverySchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchSupplyDensity(
  authToken?: string | null,
  cityCode?: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<SupplyDensityPayload>> {
  const clean = cityCode?.trim().toUpperCase();
  const qs = clean ? `?cityCode=${encodeURIComponent(clean)}` : '';
  return pilotOpsFetch(`/api/wave-s/marketplace/supply-density${qs}`, supplyDensitySchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchDpdpExportBundle(
  authToken: string | null | undefined,
  requestId: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<DpdpExportBundle>> {
  return pilotOpsFetch(
    `/api/wave-s/dpdp/requests/${encodeURIComponent(requestId.trim())}/export-bundle`,
    dpdpExportBundleSchema,
    { authToken, fetchImpl }
  );
}

export function runDpdpErasureDryRun(
  authToken: string | null | undefined,
  requestId: string,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<DpdpErasureDryRun>> {
  return pilotOpsFetch(
    `/api/wave-s/dpdp/requests/${encodeURIComponent(requestId.trim())}/erasure-dry-run`,
    dpdpErasureDryRunSchema,
    { method: 'POST', authToken, body: {}, fetchImpl }
  );
}

export function fetchRazorpaySandboxStatus(
  authToken?: string | null,
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<RazorpaySandboxStatus>> {
  return pilotOpsFetch('/api/wave-s/integrations/razorpay-sandbox', razorpaySandboxStatusSchema, {
    authToken,
    fetchImpl,
  });
}

export function fetchConnectorWebhookEvents(
  authToken?: string | null,
  params: KeysetQueryParams = {},
  fetchImpl?: typeof fetch
): Promise<PilotOpsResult<WebhookEventList>> {
  const qs = buildKeysetQueryString(params);
  return pilotOpsFetch(`/api/wave-s/integrations/webhook-events${qs}`, webhookEventListSchema, {
    authToken,
    fetchImpl,
  });
}

// --- worker.earnings.status: the real `/api/v1/pending/worker/earnings/status` binding ------------------
//
// Mirrors server/v4PendingWorkerApi.ts exactly (verified against its generic result shape): the envelope is
// `{ ok: true, data }` (unwrapped by pilotOpsFetch), the money fields are UNSIGNED DECIMAL STRINGS because
// paise is BigInt end to end (`9007199254740993` must survive a Number round-trip untouched), and the
// invariants are literals, not heuristics: `worker_fee_paise: '0'`, `walletModel: 'NO_WORKER_WALLET'`,
// `settlementRail: 'DIRECT_BANK_DBT'`. A response that disagrees with any of them is INVALID_RESPONSE_SCHEMA
// - the client never re-labels, coerces, or substitutes fixture data. 401/403/503 come back as
// `{ ok: false }` from pilotOpsFetch and the panel renders no numbers for them.
export const WORKER_EARNINGS_STATUS_PATH = '/api/v1/pending/worker/earnings/status';

const decimalPaiseString = z.string().check(z.regex(/^(?:0|[1-9]\d*)$/), z.maxLength(40));

export const workerEarningsStatusItemSchema = z.object({
  shiftCloseId: z.nullable(nonEmptyStr),
  bankAccountMasked: nonEmptyStr,
  upiHandleMasked: z.nullable(nonEmptyStr),
  grossAmountPaise: decimalPaiseString,
  bonusPaise: decimalPaiseString,
  worker_fee_paise: z.literal('0'),
  netPayoutPaise: decimalPaiseString,
  status: nonEmptyStr,
  utrMasked: z.nullable(nonEmptyStr),
  createdAt: nonEmptyStr,
  updatedAt: nonEmptyStr,
});
export type WorkerEarningsStatusItem = z.infer<typeof workerEarningsStatusItemSchema>;

export const workerEarningsStatusListSchema = z.object({
  destinationId: z.literal('worker.earnings.status'),
  workerUserId: nonEmptyStr,
  worker_fee_paise: z.literal('0'),
  walletModel: z.literal('NO_WORKER_WALLET'),
  settlementRail: z.literal('DIRECT_BANK_DBT'),
  items: z.array(workerEarningsStatusItemSchema),
  nextCursor: z.nullable(nonEmptyStr),
  limit: nonNegInt,
  defaultLimit: nonNegInt,
  maxLimit: nonNegInt,
});
export type WorkerEarningsStatusList = z.infer<typeof workerEarningsStatusListSchema>;

/** BigInt paise totals - never Number addition, so > 2^53 paise stays exact. */
export function sumWorkerEarningsStatusPaise(list: WorkerEarningsStatusList | null): {
  grossPaise: string;
  bonusPaise: string;
  workerFeePaise: string;
  netPayoutPaise: string;
} {
  let gross = 0n;
  let bonus = 0n;
  for (const item of list?.items ?? []) {
    gross += BigInt(item.grossAmountPaise);
    bonus += BigInt(item.bonusPaise);
    if (BigInt(item.worker_fee_paise) !== 0n) {
      throw new Error('WORKER_FEE_INVARIANT_VIOLATION');
    }
  }
  return {
    grossPaise: gross.toString(10),
    bonusPaise: bonus.toString(10),
    workerFeePaise: '0',
    netPayoutPaise: (gross + bonus).toString(10),
  };
}

export async function fetchWorkerEarningsStatus(
  authToken: string | null,
  params: { limit?: number; cursor?: string | null } = {}
): Promise<PilotOpsResult<WorkerEarningsStatusList>> {
  // buildKeysetQueryString already emits the leading '?' and clamps limit to the shared 100-row ceiling.
  const path = `${WORKER_EARNINGS_STATUS_PATH}${buildKeysetQueryString({
    limit: params.limit,
    cursor: params.cursor ?? null,
  } as KeysetQueryParams)}`;
  return pilotOpsFetch<WorkerEarningsStatusList>(path, workerEarningsStatusListSchema, { authToken });
}
