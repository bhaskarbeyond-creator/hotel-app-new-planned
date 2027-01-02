import { featureText } from '../i18n/featureLocales';
import { useFeatureText } from '../i18n/useFeatureText';
/**
 * AtithiOps — Wave V4-08E.3 (2/2): Standby Pool, Atomic Replacements & Quote Builder Panel
 *
 * Security, Privacy & UI Invariants:
 *   - Light Mode `--ao-*` CSS tokens ONLY (zero raw hexes, zero dark classes, zero banned utilities).
 *   - Zero browser storage APIs: all state stays strictly in React memory.
 *   - Uses `AbortController`, `credentials: 'include'`, `buildCookieRequestHeaders` (`X-CSRF-Token`),
 *     and mandatory `Idempotency-Key` header on quote submissions.
 *   - Honest loading, empty, stale, and error states (`role="status"` / `aria-live="polite"` / `role="alert"`).
 *   - Non-negotiable invariant: ₹0 worker fee forever · No worker wallet · Direct bank DBT.
 *   - Enforces Maker != Checker before worker consent/reject and exposes all 8 live API endpoints.
 */
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Clock,
  FileText,
  RefreshCw,
  Users,
  XCircle,
} from 'lucide-react';
import * as z from 'zod/mini';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  type ClientBookingDetail,
  type ClientBookingItem,
  type ClientSessionUser,
  type ClientUserRole,
  type ClientWorkerOption,
} from '../domain/productApiClient';
import { useFeatureCopy } from '../i18n/useFeatureText';
import { useI18n, type SupportedLang, type UiLocale } from '../i18n';
import {
  Button,
  StatusPill,
  SurfaceCard,
  ZeroFeeTrustShield,
  type StatusPillTone,
} from '../ui';

export type StandbyPanelInitialTab = 'swaps' | 'standby' | 'quotes';

export type SwapRequestStatus =
  | 'REQUESTED'
  | 'OFFERED'
  | 'CONSENTED'
  | 'APPLIED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'EXPIRED';

export const SWAP_REQUEST_STATUSES: readonly SwapRequestStatus[] = [
  'REQUESTED',
  'OFFERED',
  'CONSENTED',
  'APPLIED',
  'REJECTED',
  'CANCELLED',
  'EXPIRED',
];

export const SWAP_STATUS_TONE: Readonly<Record<SwapRequestStatus, StatusPillTone>> = {
  REQUESTED: 'warn',
  OFFERED: 'petrol',
  CONSENTED: 'success',
  APPLIED: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
  EXPIRED: 'neutral',
};

const nonEmptyStr = z.string().check(z.minLength(1));
const safePosInt = z.number().check(z.int(), z.minimum(1));
const safeNonNegInt = z.number().check(z.int(), z.minimum(0));

export const swapRequestItemSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  bookingId: nonEmptyStr,
  originalAssignmentId: nonEmptyStr,
  standbyClaimId: z.nullable(nonEmptyStr),
  replacementWorkerId: nonEmptyStr,
  replacementAssignmentId: z.nullable(nonEmptyStr),
  requestedByUserId: nonEmptyStr,
  decidedByUserId: z.nullable(nonEmptyStr),
  consentedAt: z.nullable(z.string()),
  reason: nonEmptyStr,
  status: z.enum([
    'REQUESTED',
    'OFFERED',
    'CONSENTED',
    'APPLIED',
    'REJECTED',
    'CANCELLED',
    'EXPIRED',
  ]),
  expectedBookingVersion: safePosInt,
  expectedAssignmentVersion: safePosInt,
  rowVersion: safePosInt,
  expiresAt: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  workerFeePaise: z.literal(0),
  replacementWorkerUserId: z.optional(z.nullable(z.string())),
  replacementWorkerName: z.optional(z.nullable(z.string())),
  bookingTitle: z.optional(z.nullable(z.string())),
  roleCode: z.optional(z.nullable(z.string())),
  startsAt: z.optional(z.nullable(z.string())),
  endsAt: z.optional(z.nullable(z.string())),
  seatNo: z.optional(z.nullable(safePosInt)),
  venueLabel: z.optional(z.nullable(z.string())),
  zoneCode: z.optional(z.nullable(z.string())),
  canConsent: z.optional(z.boolean()),
});
export type ClientSwapRequestItem = z.infer<typeof swapRequestItemSchema>;

export const swapRequestsListResponseSchema = z.object({
  ok: z.literal(true),
  items: z.array(swapRequestItemSchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});
export type ClientSwapRequestsListResponse = z.infer<typeof swapRequestsListResponseSchema>;

export const swapRequestSingleResponseSchema = z.object({
  ok: z.literal(true),
  item: swapRequestItemSchema,
});
export type ClientSwapRequestSingleResponse = z.infer<typeof swapRequestSingleResponseSchema>;

export const swapApplyResponseSchema = z.object({
  ok: z.literal(true),
  item: swapRequestItemSchema,
  replacementAssignment: z.object({
    id: nonEmptyStr,
    tenantId: nonEmptyStr,
    bookingId: nonEmptyStr,
    seatNo: safePosInt,
    workerId: nonEmptyStr,
    status: nonEmptyStr,
    replacesId: z.nullable(nonEmptyStr),
    rowVersion: safePosInt,
    workerFeePaise: z.literal(0),
    createdAt: z.string(),
  }),
  bookingRowVersion: safePosInt,
  expiredQrGrantsCount: safeNonNegInt,
});
export type ClientSwapApplyResponse = z.infer<typeof swapApplyResponseSchema>;

export const shiftQuoteItemSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  bookingId: nonEmptyStr,
  agencyUserId: nonEmptyStr,
  quotedRatePaise: safePosInt,
  headcount: safePosInt,
  status: nonEmptyStr,
  validUntil: z.nullable(z.string()),
  notes: z.nullable(z.string()),
  rowVersion: safePosInt,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ClientShiftQuoteItem = z.infer<typeof shiftQuoteItemSchema>;

export const quoteSubmitResponseSchema = z.object({
  ok: z.literal(true),
  item: shiftQuoteItemSchema,
  idempotentReplay: z.optional(z.boolean()),
});
export type ClientQuoteSubmitResponse = z.infer<typeof quoteSubmitResponseSchema>;

type ZodParseResult<T> = { ok: true; value: T } | { ok: false; reason: string };

function runZod<T>(
  schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } },
  payload: unknown,
  label: string
): ZodParseResult<T> {
  const res = schema.safeParse(payload);
  if (res.success) {
    return { ok: true, value: res.data };
  }
  return { ok: false, reason: `${label} failed schema validation.` };
}

export function validateSwapRequestsListResponse(
  payload: unknown
): ZodParseResult<ClientSwapRequestsListResponse> {
  return runZod(swapRequestsListResponseSchema, payload, 'Swap requests list');
}

export function validateSwapRequestSingleResponse(
  payload: unknown
): ZodParseResult<ClientSwapRequestSingleResponse> {
  return runZod(swapRequestSingleResponseSchema, payload, 'Swap request record');
}

export function validateSwapApplyResponse(
  payload: unknown
): ZodParseResult<ClientSwapApplyResponse> {
  return runZod(swapApplyResponseSchema, payload, 'Swap apply result');
}

export function validateQuoteSubmitResponse(
  payload: unknown
): ZodParseResult<ClientQuoteSubmitResponse> {
  return runZod(quoteSubmitResponseSchema, payload, 'Shift quote response');
}

export function buildSwapRequestsQuery(params: {
  bookingId?: string | null;
  status?: SwapRequestStatus | 'ALL' | null;
  cursor?: string | null;
  limit?: number;
}): string {
  const sp = new URLSearchParams();
  if (params.bookingId && params.bookingId.trim()) {
    sp.set('bookingId', params.bookingId.trim());
  }
  if (params.status && params.status !== 'ALL') {
    sp.set('status', params.status);
  }
  if (params.cursor && params.cursor.trim()) {
    sp.set('cursor', params.cursor.trim());
  }
  if (typeof params.limit === 'number' && Number.isInteger(params.limit) && params.limit > 0) {
    sp.set('limit', String(Math.min(100, params.limit)));
  }
  return sp.toString();
}

export type WorkerDecisionReasonCode =
  | 'OK'
  | 'WRONG_ROLE'
  | 'BAD_STATUS'
  | 'MAKER_CHECKER_REQUIRED'
  | 'CONSENT_EXPIRED'
  | 'NOT_INCOMING_WORKER';

export function canWorkerDecideSwap(
  swap: Pick<
    ClientSwapRequestItem,
    'status' | 'requestedByUserId' | 'expiresAt' | 'replacementWorkerUserId' | 'canConsent'
  >,
  user: Pick<ClientSessionUser, 'sub' | 'role'> | null | undefined,
  nowMs: number = Date.now()
): { allowed: boolean; reasonCode: WorkerDecisionReasonCode } {
  if (!user || user.role !== 'WORKER') {
    return { allowed: false, reasonCode: 'WRONG_ROLE' };
  }
  if (swap.status !== 'REQUESTED' && swap.status !== 'OFFERED') {
    return { allowed: false, reasonCode: 'BAD_STATUS' };
  }
  const actorId = user.sub.trim().toLowerCase();
  if (!actorId || swap.requestedByUserId.trim().toLowerCase() === actorId) {
    return { allowed: false, reasonCode: 'MAKER_CHECKER_REQUIRED' };
  }
  const expiresMs = Date.parse(swap.expiresAt);
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    return { allowed: false, reasonCode: 'CONSENT_EXPIRED' };
  }
  if (swap.canConsent === false) {
    return { allowed: false, reasonCode: 'NOT_INCOMING_WORKER' };
  }
  const incomingUserId = swap.replacementWorkerUserId?.trim().toLowerCase() ?? null;
  if (incomingUserId) {
    if (incomingUserId !== actorId) {
      return { allowed: false, reasonCode: 'NOT_INCOMING_WORKER' };
    }
  } else if (swap.canConsent !== true) {
    return { allowed: false, reasonCode: 'NOT_INCOMING_WORKER' };
  }
  return { allowed: true, reasonCode: 'OK' };
}

export function canOperatorApplySwap(
  swap: Pick<ClientSwapRequestItem, 'status'>,
  role: ClientUserRole | null | undefined
): boolean {
  return (role === 'AGENCY' || role === 'ADMIN') && swap.status === 'CONSENTED';
}

export function canOperatorCancelSwap(
  swap: Pick<ClientSwapRequestItem, 'status'>,
  role: ClientUserRole | null | undefined
): boolean {
  if (role !== 'AGENCY' && role !== 'ADMIN') return false;
  return swap.status === 'REQUESTED' || swap.status === 'OFFERED' || swap.status === 'CONSENTED';
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/;
const INVISIBLE_FORMAT_PATTERN = /[\p{Cf}\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/gu;
const DECIMAL_ZERO_BASES = [
  0x0030, // ASCII 0-9
  0x0660, // Arabic-Indic
  0x06f0, // Extended Arabic-Indic
  0x07c0, // NKo
  0x0966, // Devanagari
  0x09e6, // Bengali
  0x0a66, // Gurmukhi
  0x0ae6, // Gujarati
  0x0b66, // Oriya
  0x0be6, // Tamil
  0x0c66, // Telugu (U+0C66..U+0C6F)
  0x0ce6, // Kannada
  0x0d66, // Malayalam
  0x0de6, // Sinhala Lith
  0x0e50, // Thai
  0x0ed0, // Lao
  0x0f20, // Tibetan
  0x1040, // Myanmar
  0x17e0, // Khmer
  0x1810, // Mongolian
  0xff10, // Fullwidth
] as const;

export function normalizeClientPiiInput(raw: string): string {
  const nfkc = raw.normalize('NFKC').replace(INVISIBLE_FORMAT_PATTERN, '');
  let out = '';
  for (const ch of nfkc) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    let mapped = ch;
    for (const base of DECIMAL_ZERO_BASES) {
      if (cp >= base && cp <= base + 9) {
        mapped = String(cp - base);
        break;
      }
    }
    out += mapped;
  }
  return out;
}

const CLIENT_PII_PATTERN =
  /(?:(?:\+?91[\s.-]?)?[6-9](?:[\s.-]*\d){9}|(?:[0-9][\s.-]*){10,}|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|[a-z0-9._-]{2,}@(?:upi|ybl|okaxis|okhdfcbank|oksbi|okicici|paytm|ibl|axl)\b|(?:https?:\/\/)?(?:wa\.me|t\.me|chat\.whatsapp\.com)\/\S+|[A-Z]{5}\d{4}[A-Z]|-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,})/i;

export function containsClientPii(raw: string): boolean {
  if (!raw) return false;
  const normalized = normalizeClientPiiInput(raw);
  return CLIENT_PII_PATTERN.test(normalized);
}

export function isSafeSwapReason(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 5 || trimmed.length > 250) return false;
  if (CONTROL_CHAR_PATTERN.test(trimmed)) return false;
  if (containsClientPii(trimmed)) return false;
  return true;
}

export function evaluateQuoteSubmitPrecheck(input: {
  bookingId: string;
  agencyUserId: string;
  role: ClientUserRole | null | undefined;
  quotedRatePaise: number;
  headcount: number;
  idempotencyKey: string;
  notes: string;
}): { ok: true } | { ok: false; code: string } {
  if (input.role !== 'AGENCY' && input.role !== 'ADMIN') {
    return { ok: false, code: 'FORBIDDEN' };
  }
  if (!UUID_PATTERN.test(input.bookingId.trim())) {
    return { ok: false, code: 'BOOKING_ID_REQUIRED' };
  }
  if (input.role === 'ADMIN' && !UUID_PATTERN.test(input.agencyUserId.trim())) {
    return { ok: false, code: 'AGENCY_REQUIRED' };
  }
  const key = input.idempotencyKey.trim();
  if (!key || key.length > 128 || CONTROL_CHAR_PATTERN.test(key)) {
    return { ok: false, code: 'IDEMPOTENCY_KEY_REQUIRED' };
  }
  if (
    !Number.isInteger(input.quotedRatePaise) ||
    input.quotedRatePaise < 1 ||
    input.quotedRatePaise > 1_000_000_000
  ) {
    return { ok: false, code: 'INVALID_RATE' };
  }
  if (!Number.isInteger(input.headcount) || input.headcount < 1 || input.headcount > 500) {
    return { ok: false, code: 'INVALID_HEADCOUNT' };
  }
  const notesTrimmed = input.notes.trim();
  if (notesTrimmed.length > 300 || CONTROL_CHAR_PATTERN.test(notesTrimmed)) {
    return { ok: false, code: 'INVALID_NOTES' };
  }
  if (notesTrimmed && containsClientPii(notesTrimmed)) {
    return { ok: false, code: 'NOTES_CONTAIN_PII' };
  }
  return { ok: true };
}

export interface ClientCsprngCrypto {
  randomUUID?: () => string;
  getRandomValues?: (array: Uint8Array<ArrayBuffer>) => ArrayBufferView;
}

function formatUuidV4FromBytes(bytes: Uint8Array): string {
  const copy = new Uint8Array(bytes);
  // RFC 4122 Section 4.4: version 4 (0100) and variant 1 (10xx) bits
  copy[6] = (copy[6] & 0x0f) | 0x40;
  copy[8] = (copy[8] & 0x3f) | 0x80;
  const hex = Array.from(copy, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function generateClientIdempotencyKey(
  prefix = 'quote',
  cryptoProvider: ClientCsprngCrypto | null =
    typeof globalThis !== 'undefined' && typeof globalThis.crypto !== 'undefined'
      ? (globalThis.crypto as ClientCsprngCrypto)
      : null
): string {
  if (cryptoProvider && typeof cryptoProvider.randomUUID === 'function') {
    return `${prefix}-${cryptoProvider.randomUUID()}`;
  }
  if (cryptoProvider && typeof cryptoProvider.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoProvider.getRandomValues(bytes);
    return `${prefix}-${formatUuidV4FromBytes(bytes)}`;
  }
  throw new Error(
    'CRYPTO_UNAVAILABLE: Cryptographic randomness (crypto.randomUUID or crypto.getRandomValues) is required for idempotency keys'
  );
}

export interface QuoteSubmissionPayloadSnapshot {
  mode: 'booking-scoped' | 'root';
  bookingId: string;
  agencyUserId: string;
  quotedRatePaise: number;
  headcount: number;
  validUntil: string;
  notes: string;
}

export type QuoteIntentPhase = 'IDLE' | 'SUBMITTING' | 'RETRY_LOCKED' | 'SUCCEEDED';

export interface QuoteIdempotencyState {
  key: string;
  phase: QuoteIntentPhase;
  lockedFingerprint: string | null;
}

export function serializeQuotePayloadSnapshot(snapshot: QuoteSubmissionPayloadSnapshot): string {
  return JSON.stringify({
    mode: snapshot.mode,
    bookingId: snapshot.bookingId.trim().toLowerCase(),
    agencyUserId: snapshot.agencyUserId.trim().toLowerCase(),
    quotedRatePaise: Math.trunc(snapshot.quotedRatePaise),
    headcount: Math.trunc(snapshot.headcount),
    validUntil: snapshot.validUntil.trim(),
    notes: snapshot.notes.trim(),
  });
}

export function createInitialQuoteIdempotencyState(
  initialKey: string = generateClientIdempotencyKey('quote')
): QuoteIdempotencyState {
  return {
    key: initialKey,
    phase: 'IDLE',
    lockedFingerprint: null,
  };
}

export function beginQuoteSubmitIntent(
  state: QuoteIdempotencyState,
  snapshot: QuoteSubmissionPayloadSnapshot
): QuoteIdempotencyState {
  const nextFp = serializeQuotePayloadSnapshot(snapshot);
  return {
    key: state.key,
    phase: 'SUBMITTING',
    lockedFingerprint: state.phase === 'RETRY_LOCKED' && state.lockedFingerprint ? state.lockedFingerprint : nextFp,
  };
}

export function completeQuoteSubmitIntent(
  state: QuoteIdempotencyState,
  outcome: 'SUCCESS' | 'ERROR'
): QuoteIdempotencyState {
  if (outcome === 'ERROR') {
    return {
      key: state.key,
      phase: 'RETRY_LOCKED',
      lockedFingerprint: state.lockedFingerprint,
    };
  }
  return {
    key: state.key,
    phase: 'SUCCEEDED',
    lockedFingerprint: state.lockedFingerprint,
  };
}

export function startNewQuoteIntent(
  state: QuoteIdempotencyState,
  nextKey: string = generateClientIdempotencyKey('quote')
): QuoteIdempotencyState {
  if (state.phase === 'SUBMITTING') {
    return state;
  }
  return {
    key: nextKey,
    phase: 'IDLE',
    lockedFingerprint: null,
  };
}

export function onQuotePayloadEdited(
  state: QuoteIdempotencyState,
  nextKey: string = generateClientIdempotencyKey('quote')
): QuoteIdempotencyState {
  // Never auto-rotate while submitting or locked for retry; rotate ONLY for a new request after success.
  if (state.phase === 'SUCCEEDED') {
    return {
      key: nextKey,
      phase: 'IDLE',
      lockedFingerprint: null,
    };
  }
  return state;
}

export type StandbyConnectionPhase = 'INITIAL' | 'LOADING' | 'UNAVAILABLE' | 'STALE' | 'LIVE';

export function deriveStandbyConnectionStatus(input: {
  authenticated: boolean;
  loading: boolean;
  hasSyncedLive: boolean;
  loadError: boolean;
  staleError: boolean;
}): { phase: StandbyConnectionPhase; tone: StatusPillTone } {
  if (!input.authenticated) {
    return { phase: 'INITIAL', tone: 'neutral' };
  }
  if (input.loading && !input.hasSyncedLive) {
    return { phase: 'LOADING', tone: 'neutral' };
  }
  if (input.loadError) {
    return { phase: 'UNAVAILABLE', tone: 'danger' };
  }
  if (input.staleError) {
    return { phase: 'STALE', tone: 'warn' };
  }
  if (input.hasSyncedLive) {
    return { phase: 'LIVE', tone: 'success' };
  }
  return { phase: 'INITIAL', tone: 'neutral' };
}

export type DraftFieldName =
  | 'propBookingId'
  | 'propAssignmentId'
  | 'propBookingVer'
  | 'propAsgVer'
  | 'quoteBookingId'
  | 'quoteHeadcount';

export interface StandbyDraftFields {
  propBookingId: string;
  propAssignmentId: string;
  propBookingVer: number;
  propAsgVer: number;
  quoteBookingId: string;
  quoteHeadcount: number;
}

export function mergeBookingContextIntoDraft(
  current: StandbyDraftFields,
  dirtyFields: ReadonlySet<DraftFieldName>,
  nextContext: {
    bookingId?: string | null;
    bookingRowVersion?: number | null;
    bookingHeadcount?: number | null;
    assignmentId?: string | null;
    assignmentRowVersion?: number | null;
    lockQuoteDraft?: boolean;
  }
): StandbyDraftFields {
  return {
    propBookingId:
      !dirtyFields.has('propBookingId') && nextContext.bookingId
        ? nextContext.bookingId
        : current.propBookingId,
    propBookingVer:
      !dirtyFields.has('propBookingVer') &&
      typeof nextContext.bookingRowVersion === 'number' &&
      nextContext.bookingRowVersion >= 1
        ? nextContext.bookingRowVersion
        : current.propBookingVer,
    propAssignmentId:
      !dirtyFields.has('propAssignmentId') && nextContext.assignmentId
        ? nextContext.assignmentId
        : current.propAssignmentId,
    propAsgVer:
      !dirtyFields.has('propAsgVer') &&
      typeof nextContext.assignmentRowVersion === 'number' &&
      nextContext.assignmentRowVersion >= 1
        ? nextContext.assignmentRowVersion
        : current.propAsgVer,
    quoteBookingId:
      !nextContext.lockQuoteDraft && !dirtyFields.has('quoteBookingId') && nextContext.bookingId
        ? nextContext.bookingId
        : current.quoteBookingId,
    quoteHeadcount:
      !nextContext.lockQuoteDraft &&
      !dirtyFields.has('quoteHeadcount') &&
      typeof nextContext.bookingHeadcount === 'number' &&
      Number.isFinite(nextContext.bookingHeadcount)
        ? Math.min(500, Math.max(1, Math.trunc(nextContext.bookingHeadcount)))
        : current.quoteHeadcount,
  };
}

export function shouldRenderScopedApplyResult<T extends { swapId: string }>(
  scopedResult: T | null,
  selectedSwapId: string | null
): scopedResult is T {
  return Boolean(scopedResult && selectedSwapId && scopedResult.swapId === selectedSwapId);
}

export const STANDBY_LOCALE_BY_LANG: Record<UiLocale, string> = {
  en: 'en-IN',
  te: 'te-IN',
  hi: 'hi-IN',
  ta: 'ta-IN',
  kn: 'kn-IN',
};

export function formatInrFromPaiseCompact(paise: number, lang: UiLocale = 'en'): string {
  const inr = Number.isFinite(paise) ? paise / 100 : 0;
  try {
    return new Intl.NumberFormat(STANDBY_LOCALE_BY_LANG[lang] ?? 'en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(inr);
  } catch {
    return `INR ${inr.toFixed(2)}`;
  }
}

export interface StandbyReplacementCopy {
  title: string;
  subtitle: string;
  trustBadge: string;
  trustSubtitle: string;
  statusInitial: string;
  statusLoading: string;
  statusLive: string;
  statusStale: string;
  statusUnavailable: string;
  refresh: string;
  tabSwaps: string;
  tabStandby: string;
  tabQuotes: string;
  filterAll: string;
  filterThisBookingOnly: string;
  loadMore: string;
  loadingMore: string;
  emptySwaps: string;
  emptySignIn: string;
  loadErrorPrefix: string;
  retry: string;
  staleBanner: string;
  inspectButton: string;
  inspectingTitle: string;
  closeInspector: string;
  refreshDetail: string;
  makerCheckerBlocked: string;
  notIncomingWorkerBlocked: string;
  consentExpiredBlocked: string;
  consentButton: string;
  rejectButton: string;
  applyButton: string;
  cancelButton: string;
  cancelReasonLabel: string;
  cancelReasonPlaceholder: string;
  applySuccessPrefix: string;
  consentSuccess: string;
  rejectSuccess: string;
  cancelSuccess: string;
  proposeTitle: string;
  proposeSubtitle: string;
  proposeSubmit: string;
  proposeSuccessPrefix: string;
  bookingLabel: string;
  assignmentLabel: string;
  workerLabel: string;
  standbyClaimLabel: string;
  standbyPoolLabel: string;
  reasonLabel: string;
  reasonPlaceholder: string;
  bookingVersionLabel: string;
  assignmentVersionLabel: string;
  expiresMinutesLabel: string;
  quoteTitle: string;
  quoteSubtitle: string;
  quoteRouteLabel: string;
  quoteRouteBooking: string;
  quoteRouteRoot: string;
  agencyUserLabel: string;
  ratePaiseLabel: string;
  headcountLabel: string;
  validUntilLabel: string;
  notesLabel: string;
  notesPlaceholder: string;
  idemKeyLabel: string;
  newIdemKeyButton: string;
  startFreshQuoteButton: string;
  quoteRetryLockedNotice: string;
  submitQuoteButton: string;
  quoteReplayNotice: string;
  quoteCreatedNotice: string;
  readOnlyRoleNotice: string;
  workerFeeTag: string;
}

export const STANDBY_REPLACEMENT_COPY: Record<SupportedLang, StandbyReplacementCopy> = {
  en: {
    title: 'Standby Pool, Atomic Swaps & Quotes',
    subtitle: 'Two-party replacement workflow with strict lock order, QR invalidation, and idempotent shift quotes.',
    trustBadge: '₹0 worker fee forever · No worker wallet · Direct bank DBT',
    trustSubtitle: 'Direct Bank Transfer (DBT) architectural commitment — original seat preserved with ₹0 worker fee (pilot sandbox; live bank payout rails disabled).',
    statusInitial: 'Awaiting sync',
    statusLoading: 'Loading…',
    statusLive: 'Live',
    statusStale: 'Stale snapshot',
    statusUnavailable: 'Data unavailable',
    refresh: 'Refresh',
    tabSwaps: 'Swap Queue',
    tabStandby: 'Standby & Propose Swap',
    tabQuotes: 'Quote Builder',
    filterAll: 'All statuses',
    filterThisBookingOnly: 'Selected booking only',
    loadMore: 'Load More Swaps',
    loadingMore: 'Loading more…',
    emptySwaps: 'No swap requests found for this scope.',
    emptySignIn: 'Sign in with an active session to load swap requests and quotes.',
    loadErrorPrefix: 'Data unavailable',
    retry: 'Retry',
    staleBanner: 'Background refresh failed — showing previously verified swap records.',
    inspectButton: 'Inspect',
    inspectingTitle: 'Shift Swap Summary & Consent',
    closeInspector: 'Close',
    refreshDetail: 'Reload Detail',
    makerCheckerBlocked: 'Maker != Checker: requester cannot consent to or reject their own swap request.',
    notIncomingWorkerBlocked: 'Only the named incoming replacement worker may accept or decline this swap offer.',
    consentExpiredBlocked: 'This swap offer consent window has expired.',
    consentButton: 'Consent to Swap',
    rejectButton: 'Decline Swap',
    applyButton: 'Apply Replacement Atomically',
    cancelButton: 'Cancel Swap Request',
    cancelReasonLabel: 'Cancellation reason (5–250 chars)',
    cancelReasonPlaceholder: 'e.g. Original worker confirmed attendance at gate',
    applySuccessPrefix: 'Replacement applied cleanly',
    consentSuccess: 'Worker consent recorded.',
    rejectSuccess: 'Swap offer declined.',
    cancelSuccess: 'Swap request cancelled.',
    proposeTitle: 'Propose Standby Replacement',
    proposeSubtitle: 'Sends POST /api/v1/swap-requests. Incoming worker must consent before atomic apply.',
    proposeSubmit: 'Send Replacement Offer',
    proposeSuccessPrefix: 'Swap offer created',
    bookingLabel: 'Booking',
    assignmentLabel: 'Original Assignment',
    workerLabel: 'Replacement Worker',
    standbyClaimLabel: 'Standby Claim (optional)',
    standbyPoolLabel: 'Standby Pool (optional)',
    reasonLabel: 'Operational reason (5–250 chars, no phone/PAN/GPS)',
    reasonPlaceholder: 'e.g. Confirmed replacement needed prior to gate briefing',
    bookingVersionLabel: 'Booking Row Version',
    assignmentVersionLabel: 'Assignment Row Version',
    expiresMinutesLabel: 'Consent Window (minutes)',
    quoteTitle: 'Hardened Shift Quote Builder',
    quoteSubtitle: 'Requires an Idempotency-Key. Retrying with the same key replays safely; changing payload returns 409 conflict.',
    quoteRouteLabel: 'Endpoint Mode',
    quoteRouteBooking: 'Booking-scoped (/bookings/:id/quotes)',
    quoteRouteRoot: 'Root quotes (/quotes)',
    agencyUserLabel: 'Agency User',
    ratePaiseLabel: 'Quoted Rate (paise)',
    headcountLabel: 'Committed Headcount (1–500)',
    validUntilLabel: 'Valid Until (ISO timestamp, optional)',
    notesLabel: 'Notes (optional, max 300 chars, zero raw PII)',
    notesPlaceholder: 'e.g. Includes certified banquet stewards & 1 team lead',
    idemKeyLabel: 'Mandatory Idempotency-Key',
    newIdemKeyButton: 'New Key',
    startFreshQuoteButton: 'New Quote Request',
    quoteRetryLockedNotice: 'Key & payload locked for safe idempotent retry. Submit again to retry identically, or start a new quote request.',
    submitQuoteButton: 'Submit Shift Quote',
    quoteReplayNotice: 'Idempotent replay confirmed (200 OK) — duplicate quote prevented.',
    quoteCreatedNotice: 'Shift quote submitted (201 Created).',
    readOnlyRoleNotice: 'Read-only visibility for your role. Swap proposals and quote submissions are restricted to Agency and Admin.',
    workerFeeTag: '₹0 worker fee',
  },
  te: {
    title: 'స్టాండ్‌బై పూల్, అటామిక్ మార్పులు & కోట్‌లు',
    subtitle: 'రెండు-పక్షాల అనుమతితో కూడిన సిబ్బంది మార్పు మరియు ఇడెంపోటెంట్ షిఫ్ట్ కోట్‌లు.',
    trustBadge: '₹0 worker fee forever · No worker wallet · Direct bank DBT',
    trustSubtitle: 'నేరుగా బ్యాంక్ DBT ఆర్కిటెక్చర్ నిబద్ధత — అసలు సీటు మరియు రూ. 0 కార్మికుల రుసుము సంరక్షించబడతాయి (పైలట్ శాండ్‌బాక్స్; లైవ్ బ్యాంక్ చెల్లింపు రైళ్లు నిలిపివేయబడ్డాయి).',
    statusInitial: 'సింక్ కోసం వేచి ఉంది',
    statusLoading: 'లోడ్ అవుతోంది…',
    statusLive: 'లైవ్',
    statusStale: 'పాత స్నాప్‌షాట్',
    statusUnavailable: 'డేటా అందుబాటులో లేదు',
    refresh: 'రిఫ్రెష్',
    tabSwaps: 'మార్పుల క్యూ',
    tabStandby: 'స్టాండ్‌బై & మార్పు ప్రతిపాదన',
    tabQuotes: 'కోట్ బిల్డర్',
    filterAll: 'అన్ని స్థితులు',
    filterThisBookingOnly: 'ఎంచుకున్న బుకింగ్ మాత్రమే',
    loadMore: 'మరిన్ని లోడ్ చేయండి',
    loadingMore: 'మరిన్ని లోడ్ అవుతున్నాయి…',
    emptySwaps: 'ఈ పరిధిలో మార్పు అభ్యర్థనలు లేవు.',
    emptySignIn: 'మార్పు అభ్యర్థనలు మరియు కోట్‌లను లోడ్ చేయడానికి సైన్ ఇన్ చేయండి.',
    loadErrorPrefix: 'డేటా అందుబాటులో లేదు',
    retry: 'మళ్లీ ప్రయత్నించండి',
    staleBanner: 'తాజా రిఫ్రెష్ విఫలమైంది — మునుపటి ధృవీకరించిన రికార్డులు చూపబడుతున్నాయి.',
    inspectButton: 'పరిశీలించు',
    inspectingTitle: 'షిఫ్ట్ మార్పు వివరాలు & సమ్మతి',
    closeInspector: 'మూసివేయి',
    refreshDetail: 'వివరాలు రిఫ్రెష్',
    makerCheckerBlocked: 'మేకర్ != చెకర్: అభ్యర్థించిన వారే స్వయంగా అనుమతి ఇవ్వలేరు.',
    notIncomingWorkerBlocked: 'పేర్కొన్న ప్రత్యామ్నాయ కార్మికులు మాత్రమే ఈ మార్పు ఆఫర్‌పై నిర్ణయం తీసుకోగలరు.',
    consentExpiredBlocked: 'ఈ మార్పు ఆఫర్ అనుమతి గడువు ముగిసింది.',
    consentButton: 'మార్పుకు అంగీకరించు',
    rejectButton: 'తిరస్కరించు',
    applyButton: 'మార్పును అమలు చేయి',
    cancelButton: 'రద్దు చేయి',
    cancelReasonLabel: 'రద్దు కారణం (5–250 అక్షరాలు)',
    cancelReasonPlaceholder: 'ఉదా: అసలు కార్మికుడు హాజరు నిర్ధారించారు',
    applySuccessPrefix: 'మార్పు విజయవంతంగా అమలైంది',
    consentSuccess: 'కార్మికుని అనుమతి నమోదైంది.',
    rejectSuccess: 'మార్పు ఆఫర్ తిరస్కరించబడింది.',
    cancelSuccess: 'మార్పు అభ్యర్థన రద్దు చేయబడింది.',
    proposeTitle: 'స్టాండ్‌బై మార్పును ప్రతిపాదించండి',
    proposeSubtitle: 'కొత్త కార్మికుడు అంగీకరించిన తర్వాతే అటామిక్ అమలు సాధ్యమవుతుంది.',
    proposeSubmit: 'మార్పు ఆఫర్ పంపండి',
    proposeSuccessPrefix: 'మార్పు ఆఫర్ సృష్టించబడింది',
    bookingLabel: 'బుకింగ్',
    assignmentLabel: 'అసలు అసైన్‌మెంట్',
    workerLabel: 'ప్రత్యామ్నాయ కార్మికుడి',
    standbyClaimLabel: 'స్టాండ్‌బై క్లెయిమ్ (ఐచ్ఛికం)',
    standbyPoolLabel: 'స్టాండ్‌బై పూల్ (ఐచ్ఛికం)',
    reasonLabel: 'కారణం (5–250 అక్షరాలు, ఫోన్/PAN/GPS వద్దు)',
    reasonPlaceholder: 'ఉదా: గేట్ బ్రీఫింగ్‌కు ముందు ధృవీకరించిన ప్రత్యామ్నాయం అవసరం',
    bookingVersionLabel: 'బుకింగ్ వెర్షన్',
    assignmentVersionLabel: 'అసైన్‌మెంట్ వెర్షన్',
    expiresMinutesLabel: 'అనుమతి గడువు (నిమిషాలు)',
    quoteTitle: 'షిఫ్ట్ కోట్ బిల్డర్',
    quoteSubtitle: 'Idempotency-Key తప్పనిసరి. ఒకే కీతో మళ్లీ పంపితే సేఫ్ రీప్లే వస్తుంది.',
    quoteRouteLabel: 'ఎండ్‌పాయింట్ మోడ్',
    quoteRouteBooking: 'బుకింగ్-ఆధారిత (/bookings/:id/quotes)',
    quoteRouteRoot: 'రూట్ కోట్‌లు (/quotes)',
    agencyUserLabel: 'ఏజెన్సీ యూజర్',
    ratePaiseLabel: 'కోట్ రేటు (పైసలలో)',
    headcountLabel: 'సిబ్బంది సంఖ్య (1–500)',
    validUntilLabel: 'చెల్లుబాటు తేదీ (ISO, ఐచ్ఛికం)',
    notesLabel: 'గమనికలు (ఐచ్ఛికం, గరిష్టంగా 300 అక్షరాలు)',
    notesPlaceholder: 'ఉదా: ధృవీకరించిన బాంక్వెట్ స్టీవార్డ్లు',
    idemKeyLabel: 'తప్పనిసరి Idempotency-Key',
    newIdemKeyButton: 'కొత్త కీ',
    startFreshQuoteButton: 'కొత్త కోట్ అభ్యర్థన',
    quoteRetryLockedNotice: 'సురక్షిత మళ్లీ ప్రయత్నం కోసం కీ మరియు వివరాలు లాక్ చేయబడ్డాయి.',
    submitQuoteButton: 'కోట్ సమర్పించు',
    quoteReplayNotice: 'ఇడెంపోటెంట్ రీప్లే నిర్ధారించబడింది (200 OK).',
    quoteCreatedNotice: 'షిఫ్ట్ కోట్ సమర్పించబడింది (201 Created).',
    readOnlyRoleNotice: 'మీ పాత్రకు చదవడానికి మాత్రమే అనుమతి ఉంది.',
    workerFeeTag: '₹0 worker fee',
  },
  hi: {
    title: 'स्टैंडबाय पूल, एटॉमिक बदलाव और कोट',
    subtitle: 'दो-तरफा सहमति वाला प्रतिस्थापन प्रवाह, QR निष्क्रियता और सुरक्षित शिफ्ट कोट।',
    trustBadge: '₹0 worker fee forever · No worker wallet · Direct bank DBT',
    trustSubtitle: 'सीधा बैंक DBT आर्किटेक्चर संकल्प — मूल सीट और ₹0 कामगार शुल्क सुरक्षित (पायलट सैंडबॉक्स; लाइव बैंक भुगतान रेल निष्क्रिय)।',
    statusInitial: 'सिंक की प्रतीक्षा',
    statusLoading: 'लोड हो रहा है…',
    statusLive: 'लाइव',
    statusStale: 'पुराना स्नैपशॉट',
    statusUnavailable: 'डेटा उपलब्ध नहीं है',
    refresh: 'रीफ्रेश',
    tabSwaps: 'स्वैप कतार',
    tabStandby: 'स्टैंडबाय व प्रस्ताव',
    tabQuotes: 'कोट बिल्डर',
    filterAll: 'सभी स्थितियां',
    filterThisBookingOnly: 'केवल चयनित बुकिंग',
    loadMore: 'और स्वैप लोड करें',
    loadingMore: 'और लोड हो रहा है…',
    emptySwaps: 'इस दायरे में कोई स्वैप अनुरोध नहीं मिला।',
    emptySignIn: 'स्वैप अनुरोध और कोट देखने के लिए सक्रिय सत्र से साइन इन करें।',
    loadErrorPrefix: 'डेटा उपलब्ध नहीं है',
    retry: 'पुनः प्रयास करें',
    staleBanner: 'पृष्ठभूमि रीफ्रेश विफल — पिछला सत्यापित स्नैपशॉट दिखाया जा रहा है।',
    inspectButton: 'जांचें',
    inspectingTitle: 'शिफ्ट स्वैप सारांश व सहमति',
    closeInspector: 'बंद करें',
    refreshDetail: 'विवरण रीलोड',
    makerCheckerBlocked: 'मेकर != चेकर: अनुरोधकर्ता स्वयं अपने स्वैप की सहमति या अस्वीकृति नहीं दे सकता।',
    notIncomingWorkerBlocked: 'केवल नामित प्रतिस्थापन कर्मचारी ही इस स्वैप प्रस्ताव को स्वीकार या अस्वीकार कर सकता है।',
    consentExpiredBlocked: 'इस स्वैप प्रस्ताव की सहमति अवधि समाप्त हो चुकी है।',
    consentButton: 'स्वैप स्वीकार करें',
    rejectButton: 'स्वैप अस्वीकार करें',
    applyButton: 'प्रतिस्थापन लागू करें',
    cancelButton: 'अनुरोध रद्द करें',
    cancelReasonLabel: 'रद्द करने का कारण (5–250 अक्षर)',
    cancelReasonPlaceholder: 'उदा: मूल कर्मचारी ने गेट पर उपस्थिति की पुष्टि की',
    applySuccessPrefix: 'प्रतिस्थापन सफलतापूर्वक लागू',
    consentSuccess: 'कर्मचारी सहमति दर्ज हो गई।',
    rejectSuccess: 'स्वैप प्रस्ताव अस्वीकार किया गया।',
    cancelSuccess: 'स्वैप अनुरोध रद्द किया गया।',
    proposeTitle: 'स्टैंडबाय प्रतिस्थापन प्रस्तावित करें',
    proposeSubtitle: 'नए कर्मचारी की सहमति के बाद ही एटॉमिक बदलाव लागू किया जा सकता है।',
    proposeSubmit: 'प्रतिस्थापन प्रस्ताव भेजें',
    proposeSuccessPrefix: 'स्वैप प्रस्ताव बनाया गया',
    bookingLabel: 'बुकिंग',
    assignmentLabel: 'मूल असाइनमेंट',
    workerLabel: 'प्रतिस्थापन कर्मचारी',
    standbyClaimLabel: 'स्टैंडबाय क्लेम (वैकल्पिक)',
    standbyPoolLabel: 'स्टैंडबाय पूल (वैकल्पिक)',
    reasonLabel: 'परिचालन कारण (5–250 अक्षर, फोन/PAN/GPS नहीं)',
    reasonPlaceholder: 'उदा: गेट ब्रीफिंग से पहले सत्यापित प्रतिस्थापन आवश्यक',
    bookingVersionLabel: 'बुकिंग पंक्ति संस्करण',
    assignmentVersionLabel: 'असाइनमेंट पंक्ति संस्करण',
    expiresMinutesLabel: 'सहमति अवधि (मिनट)',
    quoteTitle: 'हार्डेन्ड शिफ्ट कोट बिल्डर',
    quoteSubtitle: 'Idempotency-Key अनिवार्य है। एक ही कुंजी से पुनः भेजने पर सुरक्षित रीप्ले मिलता है।',
    quoteRouteLabel: 'एंडपॉइंट मोड',
    quoteRouteBooking: 'बुकिंग-आधारित (/bookings/:id/quotes)',
    quoteRouteRoot: 'रूट कोट (/quotes)',
    agencyUserLabel: 'एजेंसी उपयोगकर्ता',
    ratePaiseLabel: 'कोट दर (पैसे में)',
    headcountLabel: 'कर्मचारी संख्या (1–500)',
    validUntilLabel: 'वैधता समय (ISO, वैकल्पिक)',
    notesLabel: 'टिप्पणी (वैकल्पिक, अधिकतम 300 अक्षर)',
    notesPlaceholder: 'उदा: प्रमाणित बैंक्वेट स्टीवर्ड और 1 टीम लीड',
    idemKeyLabel: 'अनिवार्य Idempotency-Key',
    newIdemKeyButton: 'नई कुंजी',
    startFreshQuoteButton: 'नया कोट अनुरोध',
    quoteRetryLockedNotice: 'सुरक्षित पुनः प्रयास के लिए कुंजी और विवरण लॉक हैं।',
    submitQuoteButton: 'शिफ्ट कोट जमा करें',
    quoteReplayNotice: 'इडेम्पोटेंट रीप्ले पुष्टि (200 OK) — दोहरा कोट रोका गया।',
    quoteCreatedNotice: 'शिफ्ट कोट दर्ज किया गया (201 Created)।',
    readOnlyRoleNotice: 'आपकी भूमिका के लिए केवल पढ़ने की अनुमति है।',
    workerFeeTag: '₹0 worker fee',
  },
};

export interface StandbyReplacementsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  bookingId?: string | null;
  bookings?: readonly ClientBookingItem[];
  detail?: ClientBookingDetail | null;
  availableWorkers?: readonly ClientWorkerOption[];
  initialTab?: StandbyPanelInitialTab;
  onBookingUpdated?: (bookingId: string) => void;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

function readServerError(payload: unknown, status: number): { code: string; message: string } {
  const obj = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const code =
    typeof obj.code === 'string' && obj.code.trim()
      ? obj.code.trim()
      : typeof obj.error === 'string' && obj.error.trim()
        ? obj.error.trim()
        : `HTTP_${status}`;
  const msg =
    typeof obj.message === 'string' && obj.message.trim()
      ? obj.message.trim()
      : typeof obj.error === 'string' && obj.error.trim() && obj.error.trim() !== code
        ? obj.error.trim()
        : typeof obj.reason === 'string' && obj.reason.trim()
          ? obj.reason.trim()
          : '';
  return { code, message: msg || `Request failed (${code})` };
}

function formatIsoTime(iso: string | null | undefined, lang: UiLocale): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  try {
    return new Intl.DateTimeFormat(STANDBY_LOCALE_BY_LANG[lang] ?? 'en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Kolkata',
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

/**
 * Compact day stamp for a picker option. A date keeps two same-titled bookings
 * distinguishable without exposing a raw identifier.
 */
function formatOptionDay(iso: string | null | undefined, locale: UiLocale): string {
  const ms = Date.parse(iso ?? '');
  if (!Number.isFinite(ms)) return '—';
  try {
    return new Intl.DateTimeFormat(STANDBY_LOCALE_BY_LANG[locale] ?? 'en-IN', {
      day: '2-digit',
      month: 'short',
    }).format(new Date(ms));
  } catch {
    return String(iso).slice(0, 10);
  }
}

export function formatSwapInspectorSummary(
  swap: Pick<
    ClientSwapRequestItem,
    | 'bookingId'
    | 'bookingTitle'
    | 'roleCode'
    | 'startsAt'
    | 'endsAt'
    | 'seatNo'
    | 'venueLabel'
    | 'zoneCode'
    | 'expiresAt'
    | 'replacementWorkerName'
    | 'reason'
    | 'workerFeePaise'
  >,
  lang: UiLocale = 'en'
): {
  roleAndShiftLabel: string;
  shiftTimingLabel: string;
  venueLabel: string;
  compensationLabel: string;
  expiresLabel: string;
} {
  const rolePrefix = swap.roleCode?.trim() || featureText(lang, "standbyReplacement.defaultShiftRole", "Hospitality Shift");
  const titleText = swap.bookingTitle?.trim() || featureText(lang, "standbyReplacement.defaultBookingTitle", "Scheduled Hospitality Booking");
  const seatPart = swap.seatNo ? ' · ' + featureText(lang, "standbyReplacement.seatBadgePrefix", "Seat #{seatNo}", { seatNo: swap.seatNo }) : '';
  const shiftTimingLabel =
    swap.startsAt && swap.endsAt
      ? `${formatIsoTime(swap.startsAt, lang)} – ${formatIsoTime(swap.endsAt, lang)} IST`
      : featureText(lang, "standbyReplacement.shiftScheduleFallback", "Shift schedule synced from booking");
  const venueMain = swap.venueLabel?.trim() || featureText(lang, "standbyReplacement.defaultVenueLabel", "Assigned hospitality property");
  const zonePart = swap.zoneCode?.trim() ? ' · ' + featureText(lang, "standbyReplacement.zonePrefix", "Zone {zoneCode}", { zoneCode: swap.zoneCode.trim() }) : '';
  return {
    roleAndShiftLabel: `${rolePrefix} — ${titleText}${seatPart}`,
    shiftTimingLabel,
    venueLabel: `${venueMain}${zonePart}`,
    compensationLabel: featureText(lang, "standbyReplacement.compensationGuarantee", "₹{workerFee} worker fee forever · No worker wallet · Direct bank DBT", { workerFee: swap.workerFeePaise }),
    expiresLabel: `${formatIsoTime(swap.expiresAt, lang)} IST`,
  };
}

export function StandbyReplacementsPanel({
  authToken,
  authUser,
  bookingId,
  bookings = [],
  detail = null,
  availableWorkers = [],
  initialTab = 'swaps',
  onBookingUpdated,
  onCurrentSessionRevoked,
}: StandbyReplacementsPanelProps) {
  const ft = useFeatureText();
  const { lang, locale } = useI18n();
  const copy = useFeatureCopy('standbyReplacement', STANDBY_REPLACEMENT_COPY[lang] ?? STANDBY_REPLACEMENT_COPY.en);

  const baseId = useId();
  const titleId = `${baseId}-title`;

  const canMutate = authUser?.role === 'AGENCY' || authUser?.role === 'ADMIN';
  const [activeTab, setActiveTab] = useState<StandbyPanelInitialTab>(initialTab);
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Queue state (GET /api/v1/swap-requests)
  const [items, setItems] = useState<ClientSwapRequestItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [asOf, setAsOf] = useState<string | null>(null);
  const [hasSyncedLive, setHasSyncedLive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<{ code: string; message: string } | null>(null);
  const [staleError, setStaleError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<SwapRequestStatus | 'ALL'>('ALL');
  const [filterBySelectedBooking, setFilterBySelectedBooking] = useState(false);

  // Selected detail inspector (GET /api/v1/swap-requests/:id)
  const [selectedSwapId, setSelectedSwapId] = useState<string | null>(null);
  const [detailSwap, setDetailSwap] = useState<ClientSwapRequestItem | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [actionBusy, setActionBusy] = useState<
    null | 'consent' | 'reject' | 'apply' | 'cancel' | 'propose' | 'quote'
  >(null);
  const [actionError, setActionError] = useState<{ code: string; message: string } | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [lastApplyResult, setLastApplyResult] = useState<{
    swapId: string;
    response: ClientSwapApplyResponse;
  } | null>(null);

  // Propose Swap form (POST /api/v1/swap-requests)
  // Never pre-pick a booking the operator did not choose: `bookings[0]` used to
  // look like a deliberate selection in the reference field.
  const defaultBookingId = detail?.booking.id ?? bookingId ?? '';
  const defaultAssignment = useMemo(
    () =>
      detail?.assignments.find(
        (a) => (a.status === 'OFFERED' || a.status === 'ACCEPTED') && !a.checkedInAt && !a.checkedOutAt
      ) ?? null,
    [detail]
  );

  const [propBookingId, setPropBookingId] = useState(defaultBookingId);
  const [propAssignmentId, setPropAssignmentId] = useState(defaultAssignment?.id ?? '');
  // The roster worker stays unselected until the operator picks one, so a filled
  // field can never be mistaken for a choice they made.
  const [propWorkerId, setPropWorkerId] = useState('');
  const [propClaimId, setPropClaimId] = useState('');
  const [propPoolId, setPropPoolId] = useState('');
  const [propReason, setPropReason] = useState('');
  const [propBookingVer, setPropBookingVer] = useState(detail?.booking.rowVersion ?? 1);
  const [propAsgVer, setPropAsgVer] = useState(defaultAssignment?.rowVersion ?? 1);
  const [propExpiresMin, setPropExpiresMin] = useState(120);

  // Quote Builder form (POST /api/v1/quotes & POST /api/v1/bookings/:id/quotes)
  const [quoteMode, setQuoteMode] = useState<'booking-scoped' | 'root'>('booking-scoped');
  const [quoteBookingId, setQuoteBookingId] = useState(defaultBookingId);
  const [quoteAgencyId, setQuoteAgencyId] = useState(
    authUser?.role === 'AGENCY' ? authUser.sub : ''
  );
  const [quoteRatePaise, setQuoteRatePaise] = useState(90000);
  const [quoteHeadcount, setQuoteHeadcount] = useState(detail?.booking.headcount ?? 4);
  const [quoteValidUntil, setQuoteValidUntil] = useState('');
  const [quoteNotes, setQuoteNotes] = useState('');
  const [quoteIdemState, setQuoteIdemState] = useState<QuoteIdempotencyState>(() =>
    createInitialQuoteIdempotencyState()
  );
  const quoteIdemKey = quoteIdemState.key;
  const isQuoteLocked = quoteIdemState.phase === 'SUBMITTING' || quoteIdemState.phase === 'RETRY_LOCKED';
  const [lastQuoteResult, setLastQuoteResult] = useState<ClientQuoteSubmitResponse | null>(null);

  const dirtyDraftFieldsRef = useRef<Set<DraftFieldName>>(new Set());
  const markDraftDirty = useCallback((field: DraftFieldName) => {
    dirtyDraftFieldsRef.current.add(field);
  }, []);

  useEffect(() => {
    if (!detail?.booking && !defaultAssignment && !defaultBookingId) return;
    const synced = mergeBookingContextIntoDraft(
      {
        propBookingId,
        propAssignmentId,
        propBookingVer,
        propAsgVer,
        quoteBookingId,
        quoteHeadcount,
      },
      dirtyDraftFieldsRef.current,
      {
        bookingId: detail?.booking.id ?? (defaultBookingId || null),
        bookingRowVersion: detail?.booking.rowVersion ?? null,
        bookingHeadcount: detail?.booking.headcount ?? null,
        assignmentId: defaultAssignment?.id ?? null,
        assignmentRowVersion: defaultAssignment?.rowVersion ?? null,
        lockQuoteDraft: quoteIdemState.phase !== 'IDLE',
      }
    );
    if (synced.propBookingId !== propBookingId) setPropBookingId(synced.propBookingId);
    if (synced.propBookingVer !== propBookingVer) setPropBookingVer(synced.propBookingVer);
    if (synced.propAssignmentId !== propAssignmentId) setPropAssignmentId(synced.propAssignmentId);
    if (synced.propAsgVer !== propAsgVer) setPropAsgVer(synced.propAsgVer);
    if (synced.quoteBookingId !== quoteBookingId) setQuoteBookingId(synced.quoteBookingId);
    if (synced.quoteHeadcount !== quoteHeadcount) setQuoteHeadcount(synced.quoteHeadcount);
  }, [
    detail,
    defaultAssignment,
    defaultBookingId,
    quoteIdemState.phase,
    propBookingId,
    propBookingVer,
    propAssignmentId,
    propAsgVer,
    quoteBookingId,
    quoteHeadcount,
  ]);

  useEffect(() => {
    if (authUser?.role === 'AGENCY' && quoteIdemState.phase === 'IDLE') {
      setQuoteAgencyId(authUser.sub);
    }
  }, [authUser, quoteIdemState.phase]);

  const listAbortRef = useRef<AbortController | null>(null);
  const listGenRef = useRef(0);
  const detailAbortRef = useRef<AbortController | null>(null);
  const detailGenRef = useRef(0);
  const mutationAbortRef = useRef<AbortController | null>(null);
  const mutationGenRef = useRef(0);
  const itemsLengthRef = useRef(0);
  const selectedSwapIdRef = useRef<string | null>(null);
  itemsLengthRef.current = items.length;
  selectedSwapIdRef.current = selectedSwapId;

  useEffect(() => {
    return () => {
      listAbortRef.current?.abort();
      detailAbortRef.current?.abort();
      mutationAbortRef.current?.abort();
    };
  }, []);

  // Reset transient in-memory state immediately when session/user identity changes
  useEffect(() => {
    listAbortRef.current?.abort();
    detailAbortRef.current?.abort();
    mutationAbortRef.current?.abort();
    listGenRef.current += 1;
    detailGenRef.current += 1;
    mutationGenRef.current += 1;
    setItems([]);
    setNextCursor(null);
    setAsOf(null);
    setHasSyncedLive(false);
    setLoadError(null);
    setStaleError(null);
    setSelectedSwapId(null);
    setDetailSwap(null);
    setLastApplyResult(null);
    setActionError(null);
    setActionNotice(null);
    setActionBusy(null);
    setLastQuoteResult(null);
    setQuoteIdemState(createInitialQuoteIdempotencyState());
  }, [authToken, authUser?.sub]);

  const handleAuthRevokedCheck = useCallback(
    (status: number, code: string): boolean => {
      if (shouldClearSessionForAuthError(status, code)) {
        onCurrentSessionRevoked?.({
          status,
          code,
          message: formatReauthBannerMessage(code),
        });
        return true;
      }
      return false;
    },
    [onCurrentSessionRevoked]
  );

  const loadSwaps = useCallback(
    async (opts?: { cursor?: string | null; append?: boolean }) => {
      if (!authToken || !authUser) {
        setItems([]);
        setNextCursor(null);
        setHasSyncedLive(false);
        return;
      }
      listAbortRef.current?.abort();
      const controller = new AbortController();
      listAbortRef.current = controller;
      listGenRef.current += 1;
      const gen = listGenRef.current;

      const isAppend = Boolean(opts?.append && opts?.cursor);
      if (isAppend) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setLoadError(null);
      }

      try {
        const query = buildSwapRequestsQuery({
          bookingId: filterBySelectedBooking && defaultBookingId ? defaultBookingId : null,
          status: statusFilter,
          cursor: opts?.cursor ?? null,
          limit: 50,
        });
        const res = await fetch(`/api/v1/swap-requests${query ? `?${query}` : ''}`, {
          method: 'GET',
          credentials: 'include',
          headers: buildCookieRequestHeaders({ method: 'GET' }),
          signal: controller.signal,
        });
        if (controller.signal.aborted || gen !== listGenRef.current) return;

        const payload: unknown = await res.json().catch(() => null);
        if (controller.signal.aborted || gen !== listGenRef.current) return;

        if (!res.ok) {
          const err = readServerError(payload, res.status);
          if (handleAuthRevokedCheck(res.status, err.code)) return;
          if (!isAppend && itemsLengthRef.current > 0) {
            setStaleError(`${err.code}: ${err.message}`);
          } else {
            if (!isAppend) {
              setItems([]);
              setNextCursor(null);
            }
            setLoadError(err);
          }
          return;
        }

        const validated = validateSwapRequestsListResponse(payload);
        if (!validated.ok) {
          if (!isAppend && itemsLengthRef.current > 0) {
            setStaleError(validated.reason);
          } else {
            setLoadError({ code: 'INVALID_RESPONSE_SCHEMA', message: validated.reason });
          }
          return;
        }

        setHasSyncedLive(true);
        setStaleError(null);
        setLoadError(null);
        setAsOf(validated.value.asOf);
        setNextCursor(validated.value.nextCursor);
        setItems((prev) =>
          isAppend ? [...prev, ...validated.value.items] : validated.value.items
        );
      } catch (err) {
        if (controller.signal.aborted || gen !== listGenRef.current) return;
        const msg = err instanceof Error ? err.message : ft("standbyReplacement.networkError", "Network error");
        if (itemsLengthRef.current > 0) {
          setStaleError(msg);
        } else {
          setLoadError({ code: 'NETWORK_ERROR', message: msg });
        }
      } finally {
        if (!controller.signal.aborted && gen === listGenRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [
      authToken,
      authUser,
      filterBySelectedBooking,
      defaultBookingId,
      statusFilter,
      handleAuthRevokedCheck,
      ft,
    ]
  );

  useEffect(() => {
    void loadSwaps();
  }, [authToken, authUser?.sub, statusFilter, filterBySelectedBooking, defaultBookingId, loadSwaps]);

  const inspectSwap = useCallback(
    async (swapId: string) => {
      setSelectedSwapId(swapId);
      setActionError(null);
      setActionNotice(null);
      setLastApplyResult((prev) => (prev && prev.swapId === swapId ? prev : null));
      detailAbortRef.current?.abort();
      const controller = new AbortController();
      detailAbortRef.current = controller;
      detailGenRef.current += 1;
      const gen = detailGenRef.current;
      setDetailLoading(true);
      try {
        const res = await fetch(`/api/v1/swap-requests/${encodeURIComponent(swapId)}`, {
          method: 'GET',
          credentials: 'include',
          headers: buildCookieRequestHeaders({ method: 'GET' }),
          signal: controller.signal,
        });
        if (controller.signal.aborted || gen !== detailGenRef.current) return;
        const payload: unknown = await res.json().catch(() => null);
        if (controller.signal.aborted || gen !== detailGenRef.current) return;
        if (!res.ok) {
          const err = readServerError(payload, res.status);
          if (handleAuthRevokedCheck(res.status, err.code)) return;
          setActionError(err);
          return;
        }
        const validated = validateSwapRequestSingleResponse(payload);
        if (!validated.ok) {
          setActionError({ code: 'INVALID_RESPONSE_SCHEMA', message: validated.reason });
          return;
        }
        setDetailSwap(validated.value.item);
      } catch (err) {
        if (controller.signal.aborted || gen !== detailGenRef.current) return;
        setActionError({
          code: 'NETWORK_ERROR',
          message: err instanceof Error ? err.message : ft("standbyReplacement.unableToLoadDetailError", "Unable to load swap detail"),
        });
      } finally {
        if (!controller.signal.aborted && gen === detailGenRef.current) setDetailLoading(false);
      }
    },
    [handleAuthRevokedCheck, ft]
  );

  const selectedSwap = useMemo(() => {
    if (!selectedSwapId) return null;
    if (detailSwap && detailSwap.id === selectedSwapId) return detailSwap;
    return items.find((it) => it.id === selectedSwapId) ?? null;
  }, [selectedSwapId, detailSwap, items]);

  const handleWorkerDecision = async (decision: 'CONSENT' | 'REJECT') => {
    if (!selectedSwap || !authUser) return;
    const gate = canWorkerDecideSwap(selectedSwap, authUser);
    if (!gate.allowed) {
      setActionError({
        code: gate.reasonCode,
        message:
          gate.reasonCode === 'MAKER_CHECKER_REQUIRED'
            ? copy.makerCheckerBlocked
            : gate.reasonCode === 'CONSENT_EXPIRED'
              ? copy.consentExpiredBlocked
              : copy.notIncomingWorkerBlocked,
      });
      return;
    }

    const targetSwapId = selectedSwap.id;
    mutationAbortRef.current?.abort();
    const controller = new AbortController();
    mutationAbortRef.current = controller;
    mutationGenRef.current += 1;
    const gen = mutationGenRef.current;
    setActionBusy(decision === 'CONSENT' ? 'consent' : 'reject');
    setActionError(null);
    setActionNotice(null);

    try {
      const res = await fetch(
        `/api/v1/swap-requests/${encodeURIComponent(targetSwapId)}/consent`,
        {
          method: 'POST',
          credentials: 'include',
          headers: buildCookieRequestHeaders({ method: 'POST', hasJsonBody: true }),
          signal: controller.signal,
          body: JSON.stringify({
            decision,
            expectedRowVersion: selectedSwap.rowVersion,
          }),
        }
      );
      if (controller.signal.aborted || gen !== mutationGenRef.current) return;
      const payload: unknown = await res.json().catch(() => null);
      if (controller.signal.aborted || gen !== mutationGenRef.current) return;
      if (!res.ok) {
        const err = readServerError(payload, res.status);
        if (handleAuthRevokedCheck(res.status, err.code)) return;
        setActionError(err);
        return;
      }
      const validated = validateSwapRequestSingleResponse(payload);
      if (!validated.ok) {
        setActionError({ code: 'INVALID_RESPONSE_SCHEMA', message: validated.reason });
        return;
      }
      if (selectedSwapIdRef.current === targetSwapId) {
        setDetailSwap(validated.value.item);
      }
      setActionNotice(decision === 'CONSENT' ? copy.consentSuccess : copy.rejectSuccess);
      void loadSwaps();
    } catch (err) {
      if (!controller.signal.aborted && gen === mutationGenRef.current) {
        setActionError({
          code: 'NETWORK_ERROR',
          message: err instanceof Error ? err.message : ft("standbyReplacement.unableToSubmitDecisionError", "Unable to submit swap decision"),
        });
      }
    } finally {
      if (!controller.signal.aborted && gen === mutationGenRef.current) setActionBusy(null);
    }
  };

  const handleApplySwap = async () => {
    if (!selectedSwap || !authUser || !canOperatorApplySwap(selectedSwap, authUser.role)) return;
    const targetSwapId = selectedSwap.id;
    mutationAbortRef.current?.abort();
    const controller = new AbortController();
    mutationAbortRef.current = controller;
    mutationGenRef.current += 1;
    const gen = mutationGenRef.current;
    setActionBusy('apply');
    setActionError(null);
    setActionNotice(null);
    setLastApplyResult(null);

    try {
      const res = await fetch(
        `/api/v1/swap-requests/${encodeURIComponent(targetSwapId)}/apply`,
        {
          method: 'POST',
          credentials: 'include',
          headers: buildCookieRequestHeaders({ method: 'POST', hasJsonBody: true }),
          signal: controller.signal,
          body: JSON.stringify({
            expectedRowVersion: selectedSwap.rowVersion,
            expectedBookingVersion: selectedSwap.expectedBookingVersion,
            expectedAssignmentVersion: selectedSwap.expectedAssignmentVersion,
          }),
        }
      );
      if (controller.signal.aborted || gen !== mutationGenRef.current) return;
      const payload: unknown = await res.json().catch(() => null);
      if (controller.signal.aborted || gen !== mutationGenRef.current) return;
      if (!res.ok) {
        const err = readServerError(payload, res.status);
        if (handleAuthRevokedCheck(res.status, err.code)) return;
        setActionError(err);
        return;
      }
      const validated = validateSwapApplyResponse(payload);
      if (!validated.ok) {
        setActionError({ code: 'INVALID_RESPONSE_SCHEMA', message: validated.reason });
        return;
      }
      if (selectedSwapIdRef.current === targetSwapId) {
        setDetailSwap(validated.value.item);
        setLastApplyResult({ swapId: targetSwapId, response: validated.value });
      }
      setActionNotice(
        `${copy.applySuccessPrefix}: Seat #${validated.value.replacementAssignment.seatNo} · expired QR grants: ${validated.value.expiredQrGrantsCount} · booking v${validated.value.bookingRowVersion}`
      );
      onBookingUpdated?.(validated.value.item.bookingId);
      void loadSwaps();
    } catch (err) {
      if (!controller.signal.aborted && gen === mutationGenRef.current) {
        setActionError({
          code: 'NETWORK_ERROR',
          message: err instanceof Error ? err.message : ft("standbyReplacement.unableToApplySwapError", "Unable to apply swap replacement"),
        });
      }
    } finally {
      if (!controller.signal.aborted && gen === mutationGenRef.current) setActionBusy(null);
    }
  };

  const handleCancelSwap = async () => {
    if (!selectedSwap || !authUser || !canOperatorCancelSwap(selectedSwap, authUser.role)) return;
    const trimmedReason = cancelReason.trim();
    if (trimmedReason && !isSafeSwapReason(trimmedReason)) {
      setActionError({
        code: 'INVALID_REASON',
        message: ft("standbyReplacement.invalidCancelReasonError", "Cancellation reason must be 5–250 safe characters without phone, PAN, Aadhaar, or GPS."),
      });
      return;
    }

    const targetSwapId = selectedSwap.id;
    mutationAbortRef.current?.abort();
    const controller = new AbortController();
    mutationAbortRef.current = controller;
    mutationGenRef.current += 1;
    const gen = mutationGenRef.current;
    setActionBusy('cancel');
    setActionError(null);
    setActionNotice(null);

    try {
      const res = await fetch(
        `/api/v1/swap-requests/${encodeURIComponent(targetSwapId)}/cancel`,
        {
          method: 'POST',
          credentials: 'include',
          headers: buildCookieRequestHeaders({ method: 'POST', hasJsonBody: true }),
          signal: controller.signal,
          body: JSON.stringify({
            expectedRowVersion: selectedSwap.rowVersion,
            ...(trimmedReason ? { reason: trimmedReason } : {}),
          }),
        }
      );
      if (controller.signal.aborted || gen !== mutationGenRef.current) return;
      const payload: unknown = await res.json().catch(() => null);
      if (controller.signal.aborted || gen !== mutationGenRef.current) return;
      if (!res.ok) {
        const err = readServerError(payload, res.status);
        if (handleAuthRevokedCheck(res.status, err.code)) return;
        setActionError(err);
        return;
      }
      const validated = validateSwapRequestSingleResponse(payload);
      if (!validated.ok) {
        setActionError({ code: 'INVALID_RESPONSE_SCHEMA', message: validated.reason });
        return;
      }
      if (selectedSwapIdRef.current === targetSwapId) {
        setDetailSwap(validated.value.item);
      }
      setCancelReason('');
      setActionNotice(copy.cancelSuccess);
      void loadSwaps();
    } catch (err) {
      if (!controller.signal.aborted && gen === mutationGenRef.current) {
        setActionError({
          code: 'NETWORK_ERROR',
          message: err instanceof Error ? err.message : ft("standbyReplacement.unableToCancelSwapError", "Unable to cancel swap request"),
        });
      }
    } finally {
      if (!controller.signal.aborted && gen === mutationGenRef.current) setActionBusy(null);
    }
  };

  const handleProposeSwap = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canMutate) return;
    setActionError(null);
    setActionNotice(null);

    if (!UUID_PATTERN.test(propBookingId.trim()) || !UUID_PATTERN.test(propAssignmentId.trim())) {
      setActionError({
        code: 'VALIDATION_FAILED',
        message: ft("standbyReplacement.bookingAndAssignmentRequiredError", "Valid booking UUID and original assignment UUID are required."),
      });
      return;
    }
    const repW = propWorkerId.trim();
    const clId = propClaimId.trim();
    const plId = propPoolId.trim();
    if (!repW && !clId && !plId) {
      setActionError({
        code: 'REPLACEMENT_WORKER_REQUIRED',
        message: ft("standbyReplacement.replacementIdentifierRequiredError", "Provide replacement worker UUID, standby claim UUID, or standby pool UUID."),
      });
      return;
    }
    if ((repW && !UUID_PATTERN.test(repW)) || (clId && !UUID_PATTERN.test(clId)) || (plId && !UUID_PATTERN.test(plId))) {
      setActionError({
        code: 'INVALID_ID',
        message: ft("standbyReplacement.invalidReplacementUuidError", "Replacement worker, standby claim, and standby pool IDs must be valid UUIDs when provided."),
      });
      return;
    }
    if (!isSafeSwapReason(propReason)) {
      setActionError({
        code: 'INVALID_REASON',
        message: ft("standbyReplacement.invalidProposeReasonError", "Reason must be 5–250 safe characters without phone, email, PAN, Aadhaar, UPI, or GPS."),
      });
      return;
    }

    mutationAbortRef.current?.abort();
    const controller = new AbortController();
    mutationAbortRef.current = controller;
    mutationGenRef.current += 1;
    const gen = mutationGenRef.current;
    setActionBusy('propose');

    try {
      const res = await fetch('/api/v1/swap-requests', {
        method: 'POST',
        credentials: 'include',
        headers: buildCookieRequestHeaders({ method: 'POST', hasJsonBody: true }),
        signal: controller.signal,
        body: JSON.stringify({
          bookingId: propBookingId.trim(),
          originalAssignmentId: propAssignmentId.trim(),
          ...(repW ? { replacementWorkerId: repW } : {}),
          ...(clId ? { standbyClaimId: clId } : {}),
          ...(plId ? { standbyPoolId: plId } : {}),
          reason: propReason.trim(),
          expectedBookingVersion: Math.max(1, Math.trunc(propBookingVer)),
          expectedAssignmentVersion: Math.max(1, Math.trunc(propAsgVer)),
          expiresInMinutes: Math.min(4320, Math.max(5, Math.trunc(propExpiresMin))),
        }),
      });
      if (controller.signal.aborted || gen !== mutationGenRef.current) return;
      const payload: unknown = await res.json().catch(() => null);
      if (controller.signal.aborted || gen !== mutationGenRef.current) return;
      if (!res.ok) {
        const err = readServerError(payload, res.status);
        if (handleAuthRevokedCheck(res.status, err.code)) return;
        setActionError(err);
        return;
      }
      const validated = validateSwapRequestSingleResponse(payload);
      if (!validated.ok) {
        setActionError({ code: 'INVALID_RESPONSE_SCHEMA', message: validated.reason });
        return;
      }
      setDetailSwap(validated.value.item);
      setSelectedSwapId(validated.value.item.id);
      setLastApplyResult(null);
      setPropReason('');
      setActionNotice(`${copy.proposeSuccessPrefix}: ${validated.value.item.id.slice(0, 8)} (${validated.value.item.status})`);
      setActiveTab('swaps');
      void loadSwaps();
    } catch (err) {
      if (!controller.signal.aborted && gen === mutationGenRef.current) {
        setActionError({
          code: 'NETWORK_ERROR',
          message: err instanceof Error ? err.message : ft("standbyReplacement.unableToProposeSwapError", "Unable to propose replacement swap"),
        });
      }
    } finally {
      if (!controller.signal.aborted && gen === mutationGenRef.current) setActionBusy(null);
    }
  };

  const applyQuoteFieldEdit = useCallback((updater: () => void, draftField?: DraftFieldName) => {
    if (draftField) markDraftDirty(draftField);
    setQuoteIdemState((prev) => {
      if (prev.phase === 'SUBMITTING' || prev.phase === 'RETRY_LOCKED') {
        return prev;
      }
      updater();
      return onQuotePayloadEdited(prev);
    });
  }, [markDraftDirty]);

  const handleSubmitQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionNotice(null);

    const check = evaluateQuoteSubmitPrecheck({
      bookingId: quoteBookingId,
      agencyUserId: quoteAgencyId,
      role: authUser?.role,
      quotedRatePaise: quoteRatePaise,
      headcount: quoteHeadcount,
      idempotencyKey: quoteIdemKey,
      notes: quoteNotes,
    });
    if (!check.ok) {
      setActionError({
        code: check.code,
        message: `Quote validation failed (${check.code}). Check booking UUID, rate, headcount (1–500), Idempotency-Key, and PII-free notes.`,
      });
      return;
    }

    const frozenIntent = beginQuoteSubmitIntent(quoteIdemState, {
      mode: quoteMode,
      bookingId: quoteBookingId,
      agencyUserId: authUser?.role === 'ADMIN' ? quoteAgencyId : (authUser?.sub ?? ''),
      quotedRatePaise: quoteRatePaise,
      headcount: quoteHeadcount,
      validUntil: quoteValidUntil,
      notes: quoteNotes,
    });
    setQuoteIdemState(frozenIntent);
    setLastQuoteResult(null);

    mutationAbortRef.current?.abort();
    const controller = new AbortController();
    mutationAbortRef.current = controller;
    mutationGenRef.current += 1;
    const gen = mutationGenRef.current;
    setActionBusy('quote');

    const cleanBookingId = quoteBookingId.trim();
    const url =
      quoteMode === 'booking-scoped'
        ? `/api/v1/bookings/${encodeURIComponent(cleanBookingId)}/quotes`
        : '/api/v1/quotes';

    try {
      const res = await fetch(url, {
        method: 'POST',
        credentials: 'include',
        headers: buildCookieRequestHeaders({
          method: 'POST',
          hasJsonBody: true,
          extraHeaders: { 'Idempotency-Key': frozenIntent.key.trim() },
        }),
        signal: controller.signal,
        body: JSON.stringify({
          ...(quoteMode === 'root' ? { bookingId: cleanBookingId } : {}),
          ...(authUser?.role === 'ADMIN' ? { agencyUserId: quoteAgencyId.trim() } : {}),
          quotedRatePaise: Math.trunc(quoteRatePaise),
          headcount: Math.trunc(quoteHeadcount),
          ...(quoteValidUntil.trim() ? { validUntil: quoteValidUntil.trim() } : {}),
          ...(quoteNotes.trim() ? { notes: quoteNotes.trim() } : {}),
        }),
      });
      if (controller.signal.aborted || gen !== mutationGenRef.current) return;
      const payload: unknown = await res.json().catch(() => null);
      if (controller.signal.aborted || gen !== mutationGenRef.current) return;
      if (!res.ok) {
        const err = readServerError(payload, res.status);
        if (handleAuthRevokedCheck(res.status, err.code)) return;
        setQuoteIdemState((prev) => completeQuoteSubmitIntent(prev, 'ERROR'));
        setActionError(err);
        return;
      }
      const validated = validateQuoteSubmitResponse(payload);
      if (!validated.ok) {
        setQuoteIdemState((prev) => completeQuoteSubmitIntent(prev, 'ERROR'));
        setActionError({ code: 'INVALID_RESPONSE_SCHEMA', message: validated.reason });
        return;
      }
      setQuoteIdemState((prev) => completeQuoteSubmitIntent(prev, 'SUCCESS'));
      setLastQuoteResult(validated.value);
      setActionNotice(
        validated.value.idempotentReplay ? copy.quoteReplayNotice : copy.quoteCreatedNotice
      );
    } catch (err) {
      if (!controller.signal.aborted && gen === mutationGenRef.current) {
        setQuoteIdemState((prev) => completeQuoteSubmitIntent(prev, 'ERROR'));
        setActionError({
          code: 'NETWORK_ERROR',
          message: err instanceof Error ? err.message : ft("standbyReplacement.unableToSubmitQuoteError", "Unable to submit shift quote"),
        });
      }
    } finally {
      if (!controller.signal.aborted && gen === mutationGenRef.current) setActionBusy(null);
    }
  };

  const connStatus = deriveStandbyConnectionStatus({
    authenticated: Boolean(authToken && authUser),
    loading,
    hasSyncedLive,
    loadError: Boolean(loadError),
    staleError: Boolean(staleError),
  });
  const statusTone = connStatus.tone;
  const statusText =
    connStatus.phase === 'LOADING'
      ? copy.statusLoading
      : connStatus.phase === 'UNAVAILABLE'
        ? copy.statusUnavailable
        : connStatus.phase === 'STALE'
          ? copy.statusStale
          : connStatus.phase === 'LIVE'
            ? copy.statusLive
            : copy.statusInitial;

  return (
    <section
      aria-labelledby={titleId}
      data-testid="standby-replacements-panel"
      className="space-y-4 min-w-0"
    >
      {/* Header + Zero-Fee Direct Bank DBT Trust Shield */}
      <SurfaceCard elevation={1} padding="md" className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id={titleId} className="text-lg font-bold text-[var(--ao-ink)]">
                {copy.title}
              </h2>
              <StatusPill tone={statusTone} label={statusText} mono />
              {authUser && (
                <span className="text-xs font-mono text-[var(--ao-muted)]">
                  {authUser.role}
                  {asOf ? ` · ${formatIsoTime(asOf, locale)} IST` : ''}
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--ao-muted)]">{copy.subtitle}</p>
          </div>
          <Button
            variant="secondary"
            onClick={() => void loadSwaps()}
            loading={loading}
            leftIcon={<RefreshCw className="h-4 w-4" />}
            className="w-full sm:w-auto shrink-0 whitespace-nowrap"
          >
            {copy.refresh}
          </Button>
        </div>

        <div
          data-testid="standby-zero-fee-banner"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-[var(--ao-radius-md)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)]"
        >
          <div className="space-y-1 min-w-0">
            <ZeroFeeTrustShield label={copy.trustBadge} compact />
            <p className="text-[11px] text-[var(--ao-ink-soft)]">{copy.trustSubtitle}</p>
          </div>
        </div>

        {/* Sub-view segmented tabs */}
        <div
          role="tablist"
          aria-label={ft("standbyReplacement.tablistAriaLabel", "Standby and Quote sections")}
          className="flex flex-wrap items-center gap-2 pt-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'swaps'}
            onClick={() => setActiveTab('swaps')}
            className={`min-h-11 px-4 py-2 text-xs font-semibold rounded-[var(--ao-radius-md)] border transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
              activeTab === 'swaps'
                ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                : 'bg-[var(--ao-surface)] text-[var(--ao-ink)] border-[var(--ao-border-strong)] hover:bg-[var(--ao-hover-tint)]'
            }`}
          >
            <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{copy.tabSwaps}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'standby'}
            onClick={() => setActiveTab('standby')}
            className={`min-h-11 px-4 py-2 text-xs font-semibold rounded-[var(--ao-radius-md)] border transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
              activeTab === 'standby'
                ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                : 'bg-[var(--ao-surface)] text-[var(--ao-ink)] border-[var(--ao-border-strong)] hover:bg-[var(--ao-hover-tint)]'
            }`}
          >
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{copy.tabStandby}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'quotes'}
            onClick={() => setActiveTab('quotes')}
            className={`min-h-11 px-4 py-2 text-xs font-semibold rounded-[var(--ao-radius-md)] border transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
              activeTab === 'quotes'
                ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                : 'bg-[var(--ao-surface)] text-[var(--ao-ink)] border-[var(--ao-border-strong)] hover:bg-[var(--ao-hover-tint)]'
            }`}
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{copy.tabQuotes}</span>
          </button>
        </div>
      </SurfaceCard>

      {/* Global mutation status / error banners */}
      {actionNotice && (
        <div
          role="status"
          aria-live="polite"
          data-testid="standby-action-notice"
          className="flex items-start gap-2 p-3 rounded-[var(--ao-radius-md)] bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] text-xs text-[var(--ao-success-fg)]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span className="min-w-0 break-words">{actionNotice}</span>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          data-testid="standby-action-error"
          className="flex items-start gap-2 p-3 rounded-[var(--ao-radius-md)] bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-xs text-[var(--ao-danger-fg)]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="min-w-0 space-y-0.5">
            <p className="font-mono font-semibold">{actionError.code}</p>
            <p className="break-words">{actionError.message}</p>
          </div>
        </div>
      )}

      {/* TAB 1: Swap Requests Queue & Inspector */}
      {activeTab === 'swaps' && (
        <div className="space-y-4 min-w-0">
          <SurfaceCard elevation={1} padding="md" className="space-y-3">
            {/* Filters */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={ft("standbyReplacement.statusFilterAriaLabel", "Filter swap status")}>
                {(['ALL', ...SWAP_REQUEST_STATUSES] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`min-h-11 px-3 py-1.5 text-xs font-mono font-semibold rounded-[var(--ao-radius-md)] border transition-colors whitespace-nowrap shrink-0 ${
                      statusFilter === st
                        ? 'bg-[var(--ao-ink)] text-[var(--ao-inverse)] border-[var(--ao-ink)]'
                        : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-strong)] hover:bg-[var(--ao-hover-tint)]'
                    }`}
                  >
                    {st === 'ALL' ? copy.filterAll : st}
                  </button>
                ))}
              </div>

              {defaultBookingId && (
                <button
                  type="button"
                  onClick={() => setFilterBySelectedBooking((prev) => !prev)}
                  className={`min-h-11 px-3 py-1.5 text-xs font-semibold rounded-[var(--ao-radius-md)] border transition-colors whitespace-nowrap shrink-0 ${
                    filterBySelectedBooking
                      ? 'bg-[var(--ao-petrol-tint)] text-[var(--ao-petrol)] border-[var(--ao-petrol-border)]'
                      : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-strong)]'
                  }`}
                >
                  {copy.filterThisBookingOnly} ({defaultBookingId.slice(0, 8)})
                </button>
              )}
            </div>

            {staleError && (
              <div
                role="status"
                aria-live="polite"
                className="p-3 rounded-[var(--ao-radius-md)] bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-xs text-[var(--ao-warn-fg)]"
              >
                {copy.staleBanner} ({staleError})
              </div>
            )}

            {!authToken || !authUser ? (
              <div
                role="status"
                aria-live="polite"
                className="p-4 rounded-[var(--ao-radius-md)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] text-xs text-[var(--ao-muted)]"
              >
                {copy.emptySignIn}
              </div>
            ) : loading && items.length === 0 ? (
              <div
                role="status"
                aria-live="polite"
                data-testid="standby-swaps-loading"
                className="space-y-2 py-2"
              >
                <p className="text-xs font-medium text-[var(--ao-muted)]">{copy.statusLoading}</p>
                <div className="h-11 rounded-[var(--ao-radius-md)] bg-[var(--ao-tonal-soft)] animate-pulse" />
                <div className="h-11 rounded-[var(--ao-radius-md)] bg-[var(--ao-tonal-soft)] animate-pulse" />
              </div>
            ) : loadError ? (
              <div
                role="alert"
                data-testid="standby-swaps-error"
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-[var(--ao-radius-md)] bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-xs text-[var(--ao-danger-fg)]"
              >
                <span className="min-w-0 break-words">
                  {copy.loadErrorPrefix} — {loadError.code}: {loadError.message}
                </span>
                <Button variant="secondary" onClick={() => void loadSwaps()} className="shrink-0">
                  {copy.retry}
                </Button>
              </div>
            ) : items.length === 0 ? (
              <div
                role="status"
                aria-live="polite"
                data-testid="standby-swaps-empty"
                className="p-4 rounded-[var(--ao-radius-md)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] text-xs text-[var(--ao-muted)]"
              >
                {copy.emptySwaps}
              </div>
            ) : (
              <div role="region" aria-label={copy.tabSwaps} tabIndex={0} className="ao-focus min-w-0 overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-md)]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] text-[var(--ao-ink-soft)]">
                      <th className="py-2.5 px-3 font-semibold">{ft("standbyReplacement.colRoleAndVenue", "Shift Role & Venue")}</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">{ft("standbyReplacement.colShiftWindow", "Shift Window (IST)")}</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">{ft("standbyReplacement.colStatus", "Status")}</th>
                      <th className="py-2.5 px-3 font-semibold">{ft("standbyReplacement.colReasonAndFee", "Reason & Fee Guarantee")}</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">{ft("standbyReplacement.colExpires", "Expires (IST)")}</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">{ft("standbyReplacement.colAction", "Action")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((row) => {
                      const rowSummary = formatSwapInspectorSummary(row, locale);
                      return (
                        <tr
                          key={row.id}
                          className={`border-b border-[var(--ao-border)] last:border-b-0 ${
                            selectedSwapId === row.id ? 'bg-[var(--ao-petrol-tint)]' : 'hover:bg-[var(--ao-tonal-soft)]'
                          }`}
                        >
                          <td className="py-2.5 px-3 min-w-44">
                            <p className="font-semibold text-[var(--ao-ink)]">
                              {rowSummary.roleAndShiftLabel}
                            </p>
                            <p className="text-[11px] text-[var(--ao-muted)] mt-0.5">
                              {rowSummary.venueLabel}
                            </p>
                          </td>
                          <td className="py-2.5 px-3 font-mono ao-tabular whitespace-nowrap text-[var(--ao-ink-soft)]">
                            {rowSummary.shiftTimingLabel}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <StatusPill tone={SWAP_STATUS_TONE[row.status]} label={row.status} mono />
                          </td>
                          <td className="py-2.5 px-3 min-w-44">
                            <p className="font-medium text-[var(--ao-ink)] break-words">{row.reason}</p>
                            <p className="text-[11px] font-medium text-[var(--ao-muted)] mt-0.5">
                              {copy.workerFeeTag} · Direct bank DBT
                              {row.replacementWorkerName ? ` · Incoming: ${row.replacementWorkerName}` : ''}
                            </p>
                          </td>
                          <td className="py-2.5 px-3 font-mono ao-tabular whitespace-nowrap text-[var(--ao-muted)]">
                            {rowSummary.expiresLabel}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <Button
                              variant={selectedSwapId === row.id ? 'primary' : 'secondary'}
                              onClick={() => void inspectSwap(row.id)}
                            >
                              {copy.inspectButton}
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {nextCursor && (
              <div className="pt-2">
                <Button
                  variant="secondary"
                  fullWidth
                  loading={loadingMore}
                  onClick={() => void loadSwaps({ cursor: nextCursor, append: true })}
                >
                  {loadingMore ? copy.loadingMore : copy.loadMore}
                </Button>
              </div>
            )}
          </SurfaceCard>

          {/* Selected Swap Inspector + Informed Worker Consent + Agency/Admin Apply/Cancel */}
          {selectedSwap && (() => {
            const summary = formatSwapInspectorSummary(selectedSwap, locale);
            return (
            <SurfaceCard
              elevation={1}
              padding="md"
              data-testid="standby-swap-inspector"
              className="space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-[var(--ao-border)]">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-[var(--ao-ink)]">{copy.inspectingTitle}</h3>
                    <StatusPill
                      tone={SWAP_STATUS_TONE[selectedSwap.status]}
                      label={selectedSwap.status}
                      mono
                    />
                  </div>
                  <p className="text-xs font-medium text-[var(--ao-ink-soft)]">
                    {summary.roleAndShiftLabel} · {summary.venueLabel}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    loading={detailLoading}
                    onClick={() => void inspectSwap(selectedSwap.id)}
                  >
                    {copy.refreshDetail}
                  </Button>
                  <Button
                    variant="tertiary"
                    onClick={() => {
                      setSelectedSwapId(null);
                      setDetailSwap(null);
                      setLastApplyResult(null);
                    }}
                  >
                    {copy.closeInspector}
                  </Button>
                </div>
              </div>

              <div
                data-testid="swap-informed-consent-summary"
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs p-3 rounded-[var(--ao-radius-md)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)]"
              >
                <div className="space-y-0.5">
                  <p className="text-[11px] text-[var(--ao-muted)]">{ft("standbyReplacement.inspectorRoleTimingHeading", "Role & Shift Timing (IST)")}</p>
                  <p className="font-semibold text-[var(--ao-ink)]">{summary.roleAndShiftLabel}</p>
                  <p className="font-mono ao-tabular text-[var(--ao-ink-soft)]">
                    {summary.shiftTimingLabel}
                  </p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-[11px] text-[var(--ao-muted)]">{ft("standbyReplacement.inspectorVenueReasonHeading", "Venue & Operational Reason")}</p>
                  <p className="font-semibold text-[var(--ao-ink)]">{summary.venueLabel}</p>
                  <p className="text-[var(--ao-ink-soft)] break-words">
                    {selectedSwap.reason}
                  </p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-[11px] text-[var(--ao-muted)]">{ft("standbyReplacement.inspectorFeeConsentHeading", "Fee Guarantee & Consent Window")}</p>
                  <p className="font-semibold text-[var(--ao-ink)]">{summary.compensationLabel}</p>
                  <p className="font-mono ao-tabular text-[var(--ao-ink-soft)]">{ft("standbyReplacement.offerExpiresPrefix", "Offer expires: {expires}", { expires: String(summary.expiresLabel) })}</p>
                </div>
              </div>

              <details className="rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 py-2 text-[11px]">
                <summary className="cursor-pointer font-semibold text-[var(--ao-ink-soft)]">{ft("standbyReplacement.technicalAuditSummary", "Technical audit IDs & optimistic versions")}</summary>
                <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 font-mono text-[var(--ao-muted)] break-all">
                  <div>
                    Swap {selectedSwap.id} · v{selectedSwap.rowVersion} · workerFeePaise={selectedSwap.workerFeePaise}
                  </div>
                  <div>
                    Booking {selectedSwap.bookingId} (v{selectedSwap.expectedBookingVersion}) · Orig Asg {selectedSwap.originalAssignmentId} (v{selectedSwap.expectedAssignmentVersion})
                  </div>
                  <div>
                    Worker {selectedSwap.replacementWorkerId} · New Asg {selectedSwap.replacementAssignmentId ?? ft("standbyReplacement.pendingApplyLabel", "Pending apply")} · Requested by {selectedSwap.requestedByUserId} · Decided by {selectedSwap.decidedByUserId ?? ft("standbyReplacement.awaitingDecisionLabel", "Awaiting decision")}
                  </div>
                </div>
              </details>

              {/* WORKER consent/reject actions */}
              {authUser?.role === 'WORKER' &&
                (selectedSwap.status === 'REQUESTED' || selectedSwap.status === 'OFFERED') && (() => {
                  const decisionGate = canWorkerDecideSwap(selectedSwap, authUser);
                  if (!decisionGate.allowed) {
                    const blockedMessage =
                      decisionGate.reasonCode === 'MAKER_CHECKER_REQUIRED'
                        ? copy.makerCheckerBlocked
                        : decisionGate.reasonCode === 'CONSENT_EXPIRED'
                          ? copy.consentExpiredBlocked
                          : copy.notIncomingWorkerBlocked;
                    return (
                      <div className="pt-2 border-t border-[var(--ao-border)]">
                        <div
                          role="alert"
                          data-testid={
                            decisionGate.reasonCode === 'MAKER_CHECKER_REQUIRED'
                              ? 'swap-maker-checker-alert'
                              : 'swap-consent-blocked-alert'
                          }
                          className="p-3 rounded-[var(--ao-radius-md)] bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-xs text-[var(--ao-danger-fg)]"
                        >
                          {blockedMessage}
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div className="space-y-3 pt-2 border-t border-[var(--ao-border)]">
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="primary"
                          disabled={actionBusy !== null}
                          loading={actionBusy === 'consent'}
                          onClick={() => void handleWorkerDecision('CONSENT')}
                          leftIcon={<CheckCircle2 className="h-4 w-4" />}
                        >
                          {copy.consentButton}
                        </Button>
                        <Button
                          variant="danger"
                          disabled={actionBusy !== null}
                          loading={actionBusy === 'reject'}
                          onClick={() => void handleWorkerDecision('REJECT')}
                          leftIcon={<XCircle className="h-4 w-4" />}
                        >
                          {copy.rejectButton}
                        </Button>
                      </div>
                    </div>
                  );
                })()}

              {/* AGENCY / ADMIN atomic apply & cancel actions */}
              {canMutate && (
                <div className="space-y-3 pt-2 border-t border-[var(--ao-border)]">
                  {canOperatorApplySwap(selectedSwap, authUser?.role) && (
                    <div className="flex flex-wrap items-center gap-3">
                      <Button
                        variant="primary"
                        disabled={actionBusy !== null}
                        loading={actionBusy === 'apply'}
                        onClick={() => void handleApplySwap()}
                      >
                        {copy.applyButton}
                      </Button>
                      <span className="text-[11px] text-[var(--ao-muted)] flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />{ft("standbyReplacement.atomicQrExpiryHint", "Expires pending unconsumed QR grants atomically")}</span>
                    </div>
                  )}

                  {canOperatorCancelSwap(selectedSwap, authUser?.role) && (
                    <div className="flex flex-col sm:flex-row sm:items-end gap-2">
                      <div className="flex-1 space-y-1 min-w-0">
                        <label
                          htmlFor={`${baseId}-cancel-reason`}
                          className="block text-[11px] font-medium text-[var(--ao-ink-soft)]"
                        >
                          {copy.cancelReasonLabel}
                        </label>
                        <input
                          id={`${baseId}-cancel-reason`}
                          type="text"
                          value={cancelReason}
                          onChange={(e) => setCancelReason(e.target.value)}
                          placeholder={copy.cancelReasonPlaceholder}
                          className="w-full min-h-11 px-3 text-xs border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                        />
                      </div>
                      <Button
                        variant="secondary"
                        disabled={actionBusy !== null}
                        loading={actionBusy === 'cancel'}
                        onClick={() => void handleCancelSwap()}
                        className="w-full sm:w-auto shrink-0"
                      >
                        {copy.cancelButton}
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {shouldRenderScopedApplyResult(lastApplyResult, selectedSwap.id) && (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="swap-apply-summary"
                  className="p-3 rounded-[var(--ao-radius-md)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] text-xs font-mono ao-tabular text-[var(--ao-ink)] space-y-1"
                >
                  <p>
                    Applied Seat #{lastApplyResult.response.replacementAssignment.seatNo} · New Assignment:{' '}
                    {lastApplyResult.response.replacementAssignment.id}
                  </p>
                  <p>
                    expiredQrGrantsCount={lastApplyResult.response.expiredQrGrantsCount} · bookingRowVersion=
                    {lastApplyResult.response.bookingRowVersion} · workerFeePaise=
                    {lastApplyResult.response.replacementAssignment.workerFeePaise}
                  </p>
                </div>
              )}
            </SurfaceCard>
            );
          })()}
        </div>
      )}

      {/* TAB 2: Standby & Propose Swap */}
      {activeTab === 'standby' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-4">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-[var(--ao-ink)]">{copy.proposeTitle}</h3>
            <p className="text-xs text-[var(--ao-muted)]">{copy.proposeSubtitle}</p>
          </div>

          {!canMutate ? (
            <div
              role="status"
              aria-live="polite"
              className="p-4 rounded-[var(--ao-radius-md)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] text-xs text-[var(--ao-muted)]"
            >
              {copy.readOnlyRoleNotice}
            </div>
          ) : (
            <form onSubmit={handleProposeSwap} className="space-y-3" data-testid="standby-propose-form">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1 min-w-0">
                  <span className="block text-[11px] font-medium text-[var(--ao-ink-soft)]">
                    {copy.bookingLabel}
                  </span>
                  {bookings.length > 0 && (
                    <select
                      aria-label={ft("standbyReplacement.quickSelectBookingAriaLabel", "Quick select booking")}
                      value={propBookingId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        markDraftDirty('propBookingId');
                        markDraftDirty('propBookingVer');
                        setPropBookingId(nextId);
                        const match = bookings.find((b) => b.id === nextId);
                        if (match) setPropBookingVer(match.rowVersion);
                      }}
                      className="w-full min-h-11 px-2.5 text-xs border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                    >
                      <option value="">{ft("standbyReplacement.quickFillBookingOption", "Quick-fill from loaded bookings…")}</option>
                      {propBookingId && !bookings.some((b) => b.id === propBookingId) && (
                        <option value={propBookingId}>
                          {ft("standbyReplacement.currentReferenceOption", "Current reference (not in the loaded list)")}
                        </option>
                      )}
                      {bookings.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.title} · {b.roleCode} · {formatOptionDay(b.startsAt, locale)} (v{b.rowVersion})
                        </option>
                      ))}
                    </select>
                  )}
                  <label
                    htmlFor={`${baseId}-prop-booking`}
                    className="block text-[10px] font-medium text-[var(--ao-muted)]"
                  >
                    {ft("standbyReplacement.referenceIdLabel", "Reference ID")}
                  </label>
                  <input
                    id={`${baseId}-prop-booking`}
                    type="text"
                    required
                    value={propBookingId}
                    onChange={(e) => {
                      markDraftDirty('propBookingId');
                      setPropBookingId(e.target.value);
                    }}
                    placeholder={ft("standbyReplacement.bookingUuidPlaceholder", "Booking UUID")}
                    aria-label={`${copy.bookingLabel} — ${ft("standbyReplacement.referenceIdLabel", "Reference ID")}`}
                    className="w-full min-h-11 px-3 text-xs font-mono border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  />
                  <p className="text-[10px] leading-snug text-[var(--ao-muted)]">
                    {bookings.length > 0
                      ? ft("standbyReplacement.pickFromListHint", "Choose a record by name from the list above; the reference ID fills in automatically. Paste a UUID only when the record is not listed.")
                      : ft("standbyReplacement.noRecordsLoadedHint", "No records are loaded for this field yet. Paste a valid UUID, or leave it blank when the field is optional.")}
                  </p>
                </div>

                <div className="space-y-1 min-w-0">
                  <span className="block text-[11px] font-medium text-[var(--ao-ink-soft)]">
                    {copy.assignmentLabel}
                  </span>
                  {detail && detail.assignments.length > 0 && (
                    <select
                      aria-label={ft("standbyReplacement.quickSelectAssignmentAriaLabel", "Quick select assignment")}
                      value={propAssignmentId}
                      onChange={(e) => {
                        const nextAsgId = e.target.value;
                        markDraftDirty('propAssignmentId');
                        markDraftDirty('propAsgVer');
                        setPropAssignmentId(nextAsgId);
                        const match = detail.assignments.find((a) => a.id === nextAsgId);
                        if (match) setPropAsgVer(match.rowVersion);
                      }}
                      className="w-full min-h-11 px-2.5 text-xs border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                    >
                      <option value="">{ft("standbyReplacement.quickFillAssignmentOption", "Quick-fill from selected booking seats…")}</option>
                      {propAssignmentId && !detail.assignments.some((a) => a.id === propAssignmentId) && (
                        <option value={propAssignmentId}>
                          {ft("standbyReplacement.currentReferenceOption", "Current reference (not in the loaded list)")}
                        </option>
                      )}
                      {detail.assignments
                        .filter((a) => a.status === 'OFFERED' || a.status === 'ACCEPTED')
                        .map((a) => (
                          <option key={a.id} value={a.id}>{ft("standbyReplacement.seatOptionLabel", "Seat #{seatNo} · {workerName} (v{rowVersion})", { seatNo: String(a.seatNo), workerName: String(a.workerName), rowVersion: String(a.rowVersion) })}</option>
                        ))}
                    </select>
                  )}
                  <label
                    htmlFor={`${baseId}-prop-asg`}
                    className="block text-[10px] font-medium text-[var(--ao-muted)]"
                  >
                    {ft("standbyReplacement.referenceIdLabel", "Reference ID")}
                  </label>
                  <input
                    id={`${baseId}-prop-asg`}
                    type="text"
                    required
                    value={propAssignmentId}
                    onChange={(e) => {
                      markDraftDirty('propAssignmentId');
                      setPropAssignmentId(e.target.value);
                    }}
                    placeholder={ft("standbyReplacement.originalAssignmentPlaceholder", "Original assignment UUID")}
                    aria-label={`${copy.assignmentLabel} — ${ft("standbyReplacement.referenceIdLabel", "Reference ID")}`}
                    className="w-full min-h-11 px-3 text-xs font-mono border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  />
                  <p className="text-[10px] leading-snug text-[var(--ao-muted)]">
                    {detail && detail.assignments.length > 0
                      ? ft("standbyReplacement.pickFromListHint", "Choose a record by name from the list above; the reference ID fills in automatically. Paste a UUID only when the record is not listed.")
                      : ft("standbyReplacement.noRecordsLoadedHint", "No records are loaded for this field yet. Paste a valid UUID, or leave it blank when the field is optional.")}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="space-y-1 min-w-0">
                  <span className="block text-[11px] font-medium text-[var(--ao-ink-soft)]">
                    {copy.workerLabel}
                  </span>
                  {availableWorkers.length > 0 && (
                    <select
                      aria-label={ft("standbyReplacement.quickSelectWorkerAriaLabel", "Quick select replacement worker")}
                      value={propWorkerId}
                      onChange={(e) => setPropWorkerId(e.target.value)}
                      className="w-full min-h-11 px-2.5 text-xs border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                    >
                      <option value="">{ft("standbyReplacement.selectRosterWorkerOption", "Select roster worker…")}</option>
                      {propWorkerId && !availableWorkers.some((w) => w.id === propWorkerId) && (
                        <option value={propWorkerId}>
                          {ft("standbyReplacement.currentReferenceOption", "Current reference (not in the loaded list)")}
                        </option>
                      )}
                      {availableWorkers.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.displayName}
                        </option>
                      ))}
                    </select>
                  )}
                  <label
                    htmlFor={`${baseId}-prop-worker`}
                    className="block text-[10px] font-medium text-[var(--ao-muted)]"
                  >
                    {ft("standbyReplacement.referenceIdLabel", "Reference ID")}
                  </label>
                  <input
                    id={`${baseId}-prop-worker`}
                    type="text"
                    value={propWorkerId}
                    onChange={(e) => setPropWorkerId(e.target.value)}
                    placeholder={ft("standbyReplacement.workerUuidPlaceholder", "Worker UUID")}
                    aria-label={`${copy.workerLabel} — ${ft("standbyReplacement.referenceIdLabel", "Reference ID")}`}
                    className="w-full min-h-11 px-3 text-xs font-mono border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  />
                  <p className="text-[10px] leading-snug text-[var(--ao-muted)]">
                    {availableWorkers.length > 0
                      ? ft("standbyReplacement.pickFromListHint", "Choose a record by name from the list above; the reference ID fills in automatically. Paste a UUID only when the record is not listed.")
                      : ft("standbyReplacement.noRecordsLoadedHint", "No records are loaded for this field yet. Paste a valid UUID, or leave it blank when the field is optional.")}
                  </p>
                </div>

                <div className="space-y-1 min-w-0">
                  <span className="block text-[11px] font-medium text-[var(--ao-ink-soft)]">
                    {copy.standbyClaimLabel}
                  </span>
                  <label
                    htmlFor={`${baseId}-prop-claim`}
                    className="block text-[10px] font-medium text-[var(--ao-muted)]"
                  >
                    {ft("standbyReplacement.referenceIdLabel", "Reference ID")}
                  </label>
                  <input
                    id={`${baseId}-prop-claim`}
                    type="text"
                    value={propClaimId}
                    onChange={(e) => setPropClaimId(e.target.value)}
                    placeholder={ft("standbyReplacement.emptyOptionalPlaceholder", "Optional — leave blank")}
                    aria-label={`${copy.standbyClaimLabel} — ${ft("standbyReplacement.referenceIdLabel", "Reference ID")}`}
                    className="w-full min-h-11 px-3 text-xs font-mono border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  />
                  <p className="text-[10px] leading-snug text-[var(--ao-muted)]">
                    {ft("standbyReplacement.noRecordsLoadedHint", "No records are loaded for this field yet. Paste a valid UUID, or leave it blank when the field is optional.")}
                  </p>
                </div>

                <div className="space-y-1 min-w-0">
                  <span className="block text-[11px] font-medium text-[var(--ao-ink-soft)]">
                    {copy.standbyPoolLabel}
                  </span>
                  <label
                    htmlFor={`${baseId}-prop-pool`}
                    className="block text-[10px] font-medium text-[var(--ao-muted)]"
                  >
                    {ft("standbyReplacement.referenceIdLabel", "Reference ID")}
                  </label>
                  <input
                    id={`${baseId}-prop-pool`}
                    type="text"
                    value={propPoolId}
                    onChange={(e) => setPropPoolId(e.target.value)}
                    placeholder={ft("standbyReplacement.emptyOptionalPlaceholder", "Optional — leave blank")}
                    aria-label={`${copy.standbyPoolLabel} — ${ft("standbyReplacement.referenceIdLabel", "Reference ID")}`}
                    className="w-full min-h-11 px-3 text-xs font-mono border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  />
                  <p className="text-[10px] leading-snug text-[var(--ao-muted)]">
                    {ft("standbyReplacement.noRecordsLoadedHint", "No records are loaded for this field yet. Paste a valid UUID, or leave it blank when the field is optional.")}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label
                    htmlFor={`${baseId}-prop-bver`}
                    className="block text-[11px] font-medium text-[var(--ao-ink-soft)]"
                  >
                    {copy.bookingVersionLabel}
                  </label>
                  <input
                    id={`${baseId}-prop-bver`}
                    type="number"
                    min={1}
                    required
                    value={propBookingVer}
                    onChange={(e) => {
                      markDraftDirty('propBookingVer');
                      setPropBookingVer(Number(e.target.value));
                    }}
                    className="w-full min-h-11 px-3 text-xs font-mono ao-tabular border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor={`${baseId}-prop-aver`}
                    className="block text-[11px] font-medium text-[var(--ao-ink-soft)]"
                  >
                    {copy.assignmentVersionLabel}
                  </label>
                  <input
                    id={`${baseId}-prop-aver`}
                    type="number"
                    min={1}
                    required
                    value={propAsgVer}
                    onChange={(e) => {
                      markDraftDirty('propAsgVer');
                      setPropAsgVer(Number(e.target.value));
                    }}
                    className="w-full min-h-11 px-3 text-xs font-mono ao-tabular border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor={`${baseId}-prop-ttl`}
                    className="block text-[11px] font-medium text-[var(--ao-ink-soft)]"
                  >
                    {copy.expiresMinutesLabel}
                  </label>
                  <input
                    id={`${baseId}-prop-ttl`}
                    type="number"
                    min={5}
                    max={4320}
                    required
                    value={propExpiresMin}
                    onChange={(e) => setPropExpiresMin(Number(e.target.value))}
                    className="w-full min-h-11 px-3 text-xs font-mono ao-tabular border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor={`${baseId}-prop-reason`}
                  className="block text-[11px] font-medium text-[var(--ao-ink-soft)]"
                >
                  {copy.reasonLabel}
                </label>
                <input
                  id={`${baseId}-prop-reason`}
                  type="text"
                  required
                  minLength={5}
                  maxLength={250}
                  value={propReason}
                  onChange={(e) => setPropReason(e.target.value)}
                  placeholder={copy.reasonPlaceholder}
                  className="w-full min-h-11 px-3 text-xs border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                />
              </div>

              <Button
                type="submit"
                variant="primary"
                disabled={actionBusy !== null}
                loading={actionBusy === 'propose'}
              >
                {copy.proposeSubmit}
              </Button>
            </form>
          )}
        </SurfaceCard>
      )}

      {/* TAB 3: Hardened Quote Builder */}
      {activeTab === 'quotes' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-4">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-[var(--ao-ink)]">{copy.quoteTitle}</h3>
            <p className="text-xs text-[var(--ao-muted)]">{copy.quoteSubtitle}</p>
          </div>

          {!canMutate ? (
            <div
              role="status"
              aria-live="polite"
              className="p-4 rounded-[var(--ao-radius-md)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] text-xs text-[var(--ao-muted)]"
            >
              {copy.readOnlyRoleNotice}
            </div>
          ) : (
            <form onSubmit={handleSubmitQuote} className="space-y-3" data-testid="standby-quote-form">
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label={copy.quoteRouteLabel}>
                <button
                  type="button"
                  disabled={isQuoteLocked}
                  onClick={() => applyQuoteFieldEdit(() => setQuoteMode('booking-scoped'))}
                  className={`min-h-11 px-3 py-1.5 text-xs font-semibold rounded-[var(--ao-radius-md)] border transition-colors whitespace-nowrap disabled:opacity-60 ${
                    quoteMode === 'booking-scoped'
                      ? 'bg-[var(--ao-petrol-tint)] text-[var(--ao-petrol)] border-[var(--ao-petrol-border)]'
                      : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-strong)]'
                  }`}
                >
                  {copy.quoteRouteBooking}
                </button>
                <button
                  type="button"
                  disabled={isQuoteLocked}
                  onClick={() => applyQuoteFieldEdit(() => setQuoteMode('root'))}
                  className={`min-h-11 px-3 py-1.5 text-xs font-semibold rounded-[var(--ao-radius-md)] border transition-colors whitespace-nowrap disabled:opacity-60 ${
                    quoteMode === 'root'
                      ? 'bg-[var(--ao-petrol-tint)] text-[var(--ao-petrol)] border-[var(--ao-petrol-border)]'
                      : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-strong)]'
                  }`}
                >
                  {copy.quoteRouteRoot}
                </button>
              </div>

              {quoteIdemState.phase === 'RETRY_LOCKED' && (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="quote-retry-locked-notice"
                  className="p-3 rounded-[var(--ao-radius-md)] bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-xs text-[var(--ao-warn-fg)]"
                >
                  {copy.quoteRetryLockedNotice}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1 min-w-0">
                  <span className="block text-[11px] font-medium text-[var(--ao-ink-soft)]">
                    {copy.bookingLabel}
                  </span>
                  {bookings.length > 0 && (
                    <select
                      aria-label={ft("standbyReplacement.quickSelectBookingAriaLabel", "Quick select booking")}
                      value={quoteBookingId}
                      disabled={isQuoteLocked}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        const match = bookings.find((b) => b.id === nextId);
                        applyQuoteFieldEdit(() => {
                          setQuoteBookingId(nextId);
                          if (match) setQuoteHeadcount(Math.min(500, Math.max(1, match.headcount)));
                        }, 'quoteBookingId');
                      }}
                      className="w-full min-h-11 px-2.5 text-xs border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)] disabled:opacity-70"
                    >
                      <option value="">{ft("standbyReplacement.quickFillBookingOption", "Quick-fill from loaded bookings…")}</option>
                      {quoteBookingId && !bookings.some((b) => b.id === quoteBookingId) && (
                        <option value={quoteBookingId}>
                          {ft("standbyReplacement.currentReferenceOption", "Current reference (not in the loaded list)")}
                        </option>
                      )}
                      {bookings.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.title} · {b.roleCode} · {formatOptionDay(b.startsAt, locale)} (v{b.rowVersion})
                        </option>
                      ))}
                    </select>
                  )}
                  <label
                    htmlFor={`${baseId}-quote-booking`}
                    className="block text-[10px] font-medium text-[var(--ao-muted)]"
                  >
                    {ft("standbyReplacement.referenceIdLabel", "Reference ID")}
                  </label>
                  <input
                    id={`${baseId}-quote-booking`}
                    type="text"
                    required
                    disabled={isQuoteLocked}
                    value={quoteBookingId}
                    onChange={(e) => applyQuoteFieldEdit(() => setQuoteBookingId(e.target.value), 'quoteBookingId')}
                    placeholder={ft("standbyReplacement.bookingUuidPlaceholder", "Booking UUID")}
                    aria-label={`${copy.bookingLabel} — ${ft("standbyReplacement.referenceIdLabel", "Reference ID")}`}
                    className="w-full min-h-11 px-3 text-xs font-mono border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)] disabled:opacity-70"
                  />
                  <p className="text-[10px] leading-snug text-[var(--ao-muted)]">
                    {bookings.length > 0
                      ? ft("standbyReplacement.pickFromListHint", "Choose a record by name from the list above; the reference ID fills in automatically. Paste a UUID only when the record is not listed.")
                      : ft("standbyReplacement.noRecordsLoadedHint", "No records are loaded for this field yet. Paste a valid UUID, or leave it blank when the field is optional.")}
                  </p>
                </div>

                {authUser?.role === 'ADMIN' && (
                  <div className="space-y-1 min-w-0">
                    <span className="block text-[11px] font-medium text-[var(--ao-ink-soft)]">
                      {copy.agencyUserLabel}
                    </span>
                    <label
                      htmlFor={`${baseId}-quote-agency`}
                      className="block text-[10px] font-medium text-[var(--ao-muted)]"
                    >
                      {ft("standbyReplacement.referenceIdLabel", "Reference ID")}
                    </label>
                    <input
                      id={`${baseId}-quote-agency`}
                      type="text"
                      required
                      disabled={isQuoteLocked}
                      value={quoteAgencyId}
                      onChange={(e) => applyQuoteFieldEdit(() => setQuoteAgencyId(e.target.value))}
                      placeholder={ft("standbyReplacement.targetAgencyPlaceholder", "Target Agency user UUID")}
                      aria-label={`${copy.agencyUserLabel} — ${ft("standbyReplacement.referenceIdLabel", "Reference ID")}`}
                      className="w-full min-h-11 px-3 text-xs font-mono border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)] disabled:opacity-70"
                    />
                    <p className="text-[10px] leading-snug text-[var(--ao-muted)]">
                      {ft("standbyReplacement.noRecordsLoadedHint", "No records are loaded for this field yet. Paste a valid UUID, or leave it blank when the field is optional.")}
                    </p>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label
                    htmlFor={`${baseId}-quote-rate`}
                    className="block text-[11px] font-medium text-[var(--ao-ink-soft)]"
                  >
                    {copy.ratePaiseLabel} · {formatInrFromPaiseCompact(quoteRatePaise, locale)}
                  </label>
                  <input
                    id={`${baseId}-quote-rate`}
                    type="number"
                    min={1}
                    max={1_000_000_000}
                    required
                    disabled={isQuoteLocked}
                    value={quoteRatePaise}
                    onChange={(e) => applyQuoteFieldEdit(() => setQuoteRatePaise(Number(e.target.value)))}
                    className="w-full min-h-11 px-3 text-xs font-mono ao-tabular border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)] disabled:opacity-70"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor={`${baseId}-quote-hc`}
                    className="block text-[11px] font-medium text-[var(--ao-ink-soft)]"
                  >
                    {copy.headcountLabel}
                  </label>
                  <input
                    id={`${baseId}-quote-hc`}
                    type="number"
                    min={1}
                    max={500}
                    required
                    disabled={isQuoteLocked}
                    value={quoteHeadcount}
                    onChange={(e) => applyQuoteFieldEdit(() => setQuoteHeadcount(Number(e.target.value)), 'quoteHeadcount')}
                    className="w-full min-h-11 px-3 text-xs font-mono ao-tabular border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)] disabled:opacity-70"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor={`${baseId}-quote-valid`}
                    className="block text-[11px] font-medium text-[var(--ao-ink-soft)]"
                  >
                    {copy.validUntilLabel}
                  </label>
                  <input
                    id={`${baseId}-quote-valid`}
                    type="text"
                    disabled={isQuoteLocked}
                    value={quoteValidUntil}
                    onChange={(e) => applyQuoteFieldEdit(() => setQuoteValidUntil(e.target.value))}
                    placeholder="2026-12-30T18:00:00.000Z"
                    className="w-full min-h-11 px-3 text-xs font-mono border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)] disabled:opacity-70"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1 min-w-0">
                  <label
                    htmlFor={`${baseId}-quote-notes`}
                    className="block text-[11px] font-medium text-[var(--ao-ink-soft)]"
                  >
                    {copy.notesLabel}
                  </label>
                  <input
                    id={`${baseId}-quote-notes`}
                    type="text"
                    maxLength={300}
                    disabled={isQuoteLocked}
                    value={quoteNotes}
                    onChange={(e) => applyQuoteFieldEdit(() => setQuoteNotes(e.target.value))}
                    placeholder={copy.notesPlaceholder}
                    className="w-full min-h-11 px-3 text-xs border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)] disabled:opacity-70"
                  />
                </div>

                <div className="space-y-1 min-w-0">
                  <label
                    htmlFor={`${baseId}-quote-idem`}
                    className="block text-[11px] font-medium text-[var(--ao-ink-soft)]"
                  >
                    {copy.idemKeyLabel}
                  </label>
                  <div className="flex gap-2">
                    <input
                      id={`${baseId}-quote-idem`}
                      type="text"
                      required
                      maxLength={128}
                      readOnly={quoteIdemState.phase !== 'IDLE'}
                      value={quoteIdemKey}
                      onChange={(e) => {
                        const val = e.target.value;
                        setQuoteIdemState((prev) =>
                          prev.phase === 'IDLE' ? { ...prev, key: val } : prev
                        );
                      }}
                      className="flex-1 min-w-0 min-h-11 px-3 text-xs font-mono border border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)] read-only:opacity-75"
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={isQuoteLocked}
                      onClick={() =>
                        setQuoteIdemState((prev) =>
                          isQuoteLocked ? prev : startNewQuoteIntent(prev)
                        )
                      }
                      className="shrink-0"
                    >
                      {copy.newIdemKeyButton}
                    </Button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="submit"
                  variant="primary"
                  disabled={actionBusy !== null}
                  loading={actionBusy === 'quote'}
                >
                  {quoteIdemState.phase === 'RETRY_LOCKED' ? copy.retry : copy.submitQuoteButton}
                </Button>
                {(quoteIdemState.phase === 'RETRY_LOCKED' || quoteIdemState.phase === 'SUCCEEDED') && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={actionBusy !== null}
                    onClick={() => {
                      setActionError(null);
                      setLastQuoteResult(null);
                      setQuoteIdemState((prev) => startNewQuoteIntent(prev));
                    }}
                  >
                    {copy.startFreshQuoteButton}
                  </Button>
                )}
              </div>
            </form>
          )}

          {lastQuoteResult && (
            <div
              role="status"
              aria-live="polite"
              data-testid="standby-quote-result"
              className="p-3 rounded-[var(--ao-radius-md)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] text-xs font-mono ao-tabular text-[var(--ao-ink)] space-y-1"
            >
              <p>
                Quote {lastQuoteResult.item.id} · Status: {lastQuoteResult.item.status} · Rate:{' '}
                {formatInrFromPaiseCompact(lastQuoteResult.item.quotedRatePaise, locale)} · Headcount:{' '}
                {lastQuoteResult.item.headcount}
              </p>
              <p>
                Booking: {lastQuoteResult.item.bookingId} · idempotentReplay=
                {String(Boolean(lastQuoteResult.idempotentReplay))}
              </p>
            </div>
          )}
        </SurfaceCard>
      )}
    </section>
  );
}

export default StandbyReplacementsPanel;
