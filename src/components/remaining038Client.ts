/**
 * AtithiOps V15.08 — Wave V4-09-EXT-038-ISOLATED: Strict API Client
 *
 * Zero dummy JSON fallbacks, zero silent error suppression,
 * strict `zod/mini` response validation, and cookie/CSRF header discipline.
 */

import * as z from 'zod/mini';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  validateMfaStepUpResponse,
  validateMfaVerifyResponse,
} from '../domain/productApiClient';

export const EXT038_STEP_UP_ACTION = 'EXT038_GOVERNANCE_DECIDE' as const;

const nonEmptyStr = z.string().check(z.minLength(1));
const safeInt = z.number().check(z.int(), z.minimum(0));

export const ext038RecordSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  ownerUserId: nonEmptyStr,
  actorUserId: nonEmptyStr,
  surfaceRole: z.enum(['ADMIN', 'BUYER', 'AGENCY', 'WORKER']),
  domainKey: nonEmptyStr,
  destinationId: nonEmptyStr,
  targetRef: nonEmptyStr,
  statusCode: nonEmptyStr,
  maskedTaxRef: z.nullable(z.string()),
  summaryText: nonEmptyStr,
  payloadSha256: nonEmptyStr,
  workerFeePaise: z.literal(0),
  settlementChannel: z.literal('DIRECT_BANK_DBT'),
  walletAllowed: z.literal(false),
  c2bProfitPaise: z.literal(0),
  createdAt: nonEmptyStr,
});

export type Ext038RecordItem = z.infer<typeof ext038RecordSchema>;

export const ext038RecordsListResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  workerFeePaise: z.literal(0),
  settlementChannel: z.literal('DIRECT_BANK_DBT'),
  walletAllowed: z.literal(false),
  c2bProfitPaise: z.literal(0),
  items: z.array(ext038RecordSchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});

export const ext038CreateRecordResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  item: ext038RecordSchema,
});

export const ext038ProposalSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  makerUserId: nonEmptyStr,
  makerRole: z.enum(['ADMIN', 'BUYER']),
  makerPropertyId: z.optional(z.nullable(nonEmptyStr)),
  domainKey: nonEmptyStr,
  destinationId: nonEmptyStr,
  actionCode: nonEmptyStr,
  targetRef: nonEmptyStr,
  amountPaise: nonEmptyStr,
  workerFeePaise: z.literal(0),
  settlementChannel: z.literal('DIRECT_BANK_DBT'),
  reason: nonEmptyStr,
  proposalSha256: nonEmptyStr,
  status: nonEmptyStr,
  checkerUserId: z.optional(z.nullable(nonEmptyStr)),
  mfaGrantId: z.optional(z.nullable(nonEmptyStr)),
  decidedAt: z.optional(z.nullable(nonEmptyStr)),
  createdAt: nonEmptyStr,
  canDecide: z.optional(z.boolean()),
  requiresMfaStepUp: z.optional(z.boolean()),
});

export type Ext038ProposalItem = z.infer<typeof ext038ProposalSchema>;

export const ext038ProposalsListResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  workerFeePaise: z.literal(0),
  items: z.array(ext038ProposalSchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});

export const ext038CreateProposalResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  proposal: ext038ProposalSchema,
});

export const ext038DecideProposalResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  decision: z.object({
    id: nonEmptyStr,
    proposalId: nonEmptyStr,
    makerUserId: nonEmptyStr,
    checkerUserId: nonEmptyStr,
    checkerRole: nonEmptyStr,
    decision: z.enum(['APPROVED', 'REJECTED']),
    mfaGrantId: z.nullable(nonEmptyStr),
    decisionSha256: nonEmptyStr,
    createdAt: nonEmptyStr,
  }),
});

export const ext038ExportResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  format: z.enum(['CSV', 'DRAFT_PDF']),
  mimeType: nonEmptyStr,
  artifactSha256: nonEmptyStr,
  contentBase64: nonEmptyStr,
  recordCount: safeInt,
  workerFeePaise: z.literal(0),
  watermarked: z.optional(z.boolean()),
});

export type Ext038ExportResult = z.infer<typeof ext038ExportResponseSchema>;

export interface Ext038ApiFailure {
  ok: false;
  status: number;
  code: string;
  message: string;
}

export type Ext038ApiOutcome<T> = { ok: true; data: T } | Ext038ApiFailure;

async function parseJsonSafe(res: Response): Promise<unknown> {
  const rawText = await res.text();
  if (!rawText.trim()) return null;
  try {
    return JSON.parse(rawText) as unknown;
  } catch {
    return null;
  }
}

function extractApiError(payload: unknown, status: number): { code: string; message: string } {
  if (payload && typeof payload === 'object') {
    const rec = payload as Record<string, unknown>;
    return {
      code: typeof rec.code === 'string' && rec.code ? rec.code : `HTTP_${status}`,
      message:
        typeof rec.error === 'string' && rec.error
          ? rec.error
          : `Request failed with HTTP ${status}`,
    };
  }
  return { code: `HTTP_${status}`, message: `Request failed with HTTP ${status}` };
}

async function requestExt038<T>(opts: {
  url: string;
  method: 'GET' | 'POST';
  authToken?: string | null;
  body?: unknown;
  extraHeaders?: Record<string, string>;
  schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false } };
  signal?: AbortSignal;
  onSessionRevoked?: (notice: { status: number; code: string; message: string }) => void;
}): Promise<Ext038ApiOutcome<T>> {
  const headers = buildCookieRequestHeaders({
    method: opts.method,
    includeCsrf: opts.method === 'POST',
    hasJsonBody: opts.body !== undefined,
    extraHeaders: {
      ...(opts.authToken ? { Authorization: `Bearer ${opts.authToken}` } : {}),
      ...(opts.extraHeaders ?? {}),
    },
  });

  try {
    const res = await fetch(opts.url, {
      method: opts.method,
      credentials: 'same-origin',
      headers,
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
      signal: opts.signal,
    });
    const payload = await parseJsonSafe(res);
    if (!res.ok) {
      const err = extractApiError(payload, res.status);
      if (shouldClearSessionForAuthError(res.status, err.code)) {
        opts.onSessionRevoked?.({
          status: res.status,
          code: err.code,
          message: formatReauthBannerMessage(err.code),
        });
      }
      return { ok: false, status: res.status, code: err.code, message: err.message };
    }
    const parsed = opts.schema.safeParse(payload);
    if (!parsed.success) {
      return {
        ok: false,
        status: res.status,
        code: 'INVALID_RESPONSE',
        message: 'Server returned unexpected EXT-038 response shape',
      };
    }
    return { ok: true, data: parsed.data };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, status: 0, code: 'ABORTED', message: 'Request cancelled' };
    }
    return {
      ok: false,
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'Unable to reach EXT-038 API',
    };
  }
}

export async function fetchExt038Records(opts: {
  domainKey: string;
  destinationId?: string;
  cursor?: string | null;
  limit?: number;
  authToken?: string | null;
  signal?: AbortSignal;
  onSessionRevoked?: (notice: { status: number; code: string; message: string }) => void;
}) {
  const qs = new URLSearchParams({
    domainKey: opts.domainKey,
    limit: String(opts.limit ?? 25),
  });
  if (opts.destinationId) qs.set('destinationId', opts.destinationId);
  if (opts.cursor) qs.set('cursor', opts.cursor);
  return requestExt038({
    url: `/api/v1/ext-038/records?${qs.toString()}`,
    method: 'GET',
    authToken: opts.authToken,
    schema: ext038RecordsListResponseSchema,
    signal: opts.signal,
    onSessionRevoked: opts.onSessionRevoked,
  });
}

export async function createExt038Record(opts: {
  destinationId: string;
  targetRef: string;
  statusCode: string;
  maskedTaxRef?: string | null;
  summaryText: string;
  idempotencyKey: string;
  authToken?: string | null;
  onSessionRevoked?: (notice: { status: number; code: string; message: string }) => void;
}) {
  return requestExt038({
    url: '/api/v1/ext-038/records',
    method: 'POST',
    authToken: opts.authToken,
    body: {
      destinationId: opts.destinationId,
      targetRef: opts.targetRef,
      statusCode: opts.statusCode,
      ...(opts.maskedTaxRef ? { maskedTaxRef: opts.maskedTaxRef } : {}),
      summaryText: opts.summaryText,
      idempotencyKey: opts.idempotencyKey,
      workerFeePaise: 0,
      walletAllowed: false,
      c2bProfitPaise: 0,
    },
    schema: ext038CreateRecordResponseSchema,
    onSessionRevoked: opts.onSessionRevoked,
  });
}

export async function fetchExt038Proposals(opts: {
  domainKey: string;
  cursor?: string | null;
  limit?: number;
  authToken?: string | null;
  signal?: AbortSignal;
  onSessionRevoked?: (notice: { status: number; code: string; message: string }) => void;
}) {
  const qs = new URLSearchParams({
    domainKey: opts.domainKey,
    limit: String(opts.limit ?? 25),
  });
  if (opts.cursor) qs.set('cursor', opts.cursor);
  return requestExt038({
    url: `/api/v1/ext-038/proposals?${qs.toString()}`,
    method: 'GET',
    authToken: opts.authToken,
    schema: ext038ProposalsListResponseSchema,
    signal: opts.signal,
    onSessionRevoked: opts.onSessionRevoked,
  });
}

export async function createExt038Proposal(opts: {
  destinationId: string;
  actionCode: string;
  targetRef: string;
  amountPaise: string;
  reason: string;
  idempotencyKey: string;
  authToken?: string | null;
  onSessionRevoked?: (notice: { status: number; code: string; message: string }) => void;
}) {
  return requestExt038({
    url: '/api/v1/ext-038/proposals',
    method: 'POST',
    authToken: opts.authToken,
    body: {
      destinationId: opts.destinationId,
      actionCode: opts.actionCode,
      targetRef: opts.targetRef,
      amountPaise: opts.amountPaise,
      reason: opts.reason,
      idempotencyKey: opts.idempotencyKey,
      workerFeePaise: 0,
    },
    schema: ext038CreateProposalResponseSchema,
    onSessionRevoked: opts.onSessionRevoked,
  });
}

export async function decideExt038Proposal(opts: {
  proposalId: string;
  decision: 'APPROVED' | 'REJECTED';
  reason: string;
  mfaStepUpToken?: string | null;
  authToken?: string | null;
  onSessionRevoked?: (notice: { status: number; code: string; message: string }) => void;
}) {
  const token = opts.mfaStepUpToken?.trim();
  return requestExt038({
    url: `/api/v1/ext-038/proposals/${encodeURIComponent(opts.proposalId)}/decide`,
    method: 'POST',
    authToken: opts.authToken,
    extraHeaders: token ? { 'X-MFA-Step-Up': token } : undefined,
    body: {
      decision: opts.decision,
      reason: opts.reason,
    },
    schema: ext038DecideProposalResponseSchema,
    onSessionRevoked: opts.onSessionRevoked,
  });
}

export async function generateExt038Export(opts: {
  format: 'CSV' | 'DRAFT_PDF';
  domainKey: string;
  authToken?: string | null;
  onSessionRevoked?: (notice: { status: number; code: string; message: string }) => void;
}) {
  return requestExt038({
    url: '/api/v1/ext-038/exports',
    method: 'POST',
    authToken: opts.authToken,
    body: {
      format: opts.format,
      domainKey: opts.domainKey,
    },
    schema: ext038ExportResponseSchema,
    onSessionRevoked: opts.onSessionRevoked,
  });
}

export async function checkExt038ProviderGate(opts: {
  providerAction: 'PAYOUT_BATCH_EXECUTE' | 'RAZORPAYX_RELEASE' | 'BANK_PENNY_DROP' | 'KYB_VERIFY';
  targetRef: string;
  authToken?: string | null;
  onSessionRevoked?: (notice: { status: number; code: string; message: string }) => void;
}) {
  const fallbackSchema = z.object({ ok: z.literal(true) });
  return requestExt038({
    url: '/api/v1/ext-038/providers/execute',
    method: 'POST',
    authToken: opts.authToken,
    body: {
      providerAction: opts.providerAction,
      targetRef: opts.targetRef,
    },
    schema: fallbackSchema,
    onSessionRevoked: opts.onSessionRevoked,
  });
}

export async function obtainExt038MfaStepUp(opts: {
  proposalId: string;
  decision: 'APPROVED' | 'REJECTED';
  reason: string;
  totpCode?: string | null;
  authToken?: string | null;
  onSessionRevoked?: (notice: { status: number; code: string; message: string }) => void;
}): Promise<Ext038ApiOutcome<{ stepUpToken: string }>> {
  const authHeaders = opts.authToken ? { Authorization: `Bearer ${opts.authToken}` } : undefined;
  const cleanTotp = opts.totpCode?.trim();
  const decidePath = `/api/v1/ext-038/proposals/${encodeURIComponent(opts.proposalId)}/decide`;

  try {
    if (cleanTotp) {
      const verifyRes = await fetch('/api/v1/auth/mfa/verify', {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildCookieRequestHeaders({
          method: 'POST',
          includeCsrf: true,
          hasJsonBody: true,
          extraHeaders: authHeaders,
        }),
        body: JSON.stringify({ code: cleanTotp }),
      });
      const verifyJson = await parseJsonSafe(verifyRes);
      if (!verifyRes.ok) {
        const err = extractApiError(verifyJson, verifyRes.status);
        if (shouldClearSessionForAuthError(verifyRes.status, err.code)) {
          opts.onSessionRevoked?.({
            status: verifyRes.status,
            code: err.code,
            message: formatReauthBannerMessage(err.code),
          });
        }
        return { ok: false, status: verifyRes.status, code: err.code, message: err.message };
      }
      const verified = validateMfaVerifyResponse(verifyJson);
      if (!verified.ok) {
        return {
          ok: false,
          status: verifyRes.status,
          code: 'INVALID_MFA_VERIFY',
          message: verified.reason,
        };
      }
    }

    const stepUpRes = await fetch('/api/v1/auth/mfa/step-up', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildCookieRequestHeaders({
        method: 'POST',
        includeCsrf: true,
        hasJsonBody: true,
        extraHeaders: authHeaders,
      }),
      body: JSON.stringify({
        action: EXT038_STEP_UP_ACTION,
        method: 'POST',
        path: decidePath,
        targetId: opts.proposalId.toLowerCase(),
        body: {
          decision: opts.decision,
          reason: opts.reason,
        },
      }),
    });
    const stepUpJson = await parseJsonSafe(stepUpRes);
    if (!stepUpRes.ok) {
      const err = extractApiError(stepUpJson, stepUpRes.status);
      if (shouldClearSessionForAuthError(stepUpRes.status, err.code)) {
        opts.onSessionRevoked?.({
          status: stepUpRes.status,
          code: err.code,
          message: formatReauthBannerMessage(err.code),
        });
      }
      return { ok: false, status: stepUpRes.status, code: err.code, message: err.message };
    }
    const parsedGrant = validateMfaStepUpResponse(stepUpJson);
    if (!parsedGrant.ok) {
      return {
        ok: false,
        status: stepUpRes.status,
        code: 'INVALID_MFA_STEP_UP',
        message: parsedGrant.reason,
      };
    }
    return { ok: true, data: { stepUpToken: parsedGrant.value.stepUpToken } };
  } catch {
    return {
      ok: false,
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'Unable to reach MFA step-up service',
    };
  }
}
