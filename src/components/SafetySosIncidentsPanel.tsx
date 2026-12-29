/**
 * AtithiOps — Safety, SOS, Incidents, Worker Appeals & DPDP Control Workspace
 *
 * Security, Privacy & UI Contracts:
 *   - Cookie + CSRF authenticated via `credentials: 'include'` and `buildCookieRequestHeaders`.
 *   - Light Mode `--ao-*` CSS tokens ONLY (zero raw hexes, zero banned utility classes).
 *   - Strictly zero browser storage APIs; all state stays in React memory.
 *   - Zero 403s: `appeals` endpoint is never called for BUYER or AGENCY.
 *   - Immediate SOS acknowledgment executes immediately with zero MFA delay.
 *   - ADMIN terminal closures (incidents, appeals, DPDP completed/rejected) enforce
 *     Maker != Checker UI locks and 5-minute action-bound MFA step-up (`X-MFA-Step-Up`).
 *   - M3 k>=5 band-only zone supply density (`<5`, `5-9`, `10-14`, `15+`, `UNKNOWN`),
 *     zero raw PII/GPS, and Rs. 0 worker fee forever.
 */
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileWarning,
  KeyRound,
  Lock,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import * as z from 'zod/mini';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  validateMfaStepUpResponse,
  validateMfaVerifyResponse,
  type ClientBookingItem,
  type ClientSessionUser,
  type ClientUserRole,
} from '../domain/productApiClient';
import { useI18n, type SupportedLang } from '../i18n';
import { Button, StatusPill, SurfaceCard, type StatusPillTone } from '../ui';

export const SAFETY_STEP_UP_ACTION = 'SAFETY_TERMINAL_DECIDE' as const;
export const SAFETY_POLICY_VERSION = 'dpdp-2026.1' as const;

export const SAFETY_SECTIONS = ['summary', 'sos', 'incidents', 'appeals', 'dpdp'] as const;
export type SafetySection = (typeof SAFETY_SECTIONS)[number];

export const INCIDENT_CATEGORIES = [
  'INJURY',
  'PROPERTY',
  'HARASSMENT',
  'NO_SHOW_SAFETY',
  'OTHER',
] as const;
export type IncidentCategory = (typeof INCIDENT_CATEGORIES)[number];

export const APPEAL_KINDS = ['RATING', 'PUNCTUALITY', 'NO_SHOW_FLAG'] as const;
export type AppealKind = (typeof APPEAL_KINDS)[number];

export const APPEAL_DECISIONS = ['UPHELD', 'DISMISSED'] as const;
export type AppealDecision = (typeof APPEAL_DECISIONS)[number];

export const DPDP_REQUEST_KINDS = ['EXPORT', 'ERASURE'] as const;
export type DpdpRequestKind = (typeof DPDP_REQUEST_KINDS)[number];

export const DPDP_CONSENT_REQUEST_TYPES = ['CONSENT', 'WITHDRAW', 'EXPORT'] as const;
export type DpdpConsentRequestType = (typeof DPDP_CONSENT_REQUEST_TYPES)[number];

export const DPDP_DECISION_STATUSES = [
  'VERIFIED',
  'BLOCKED_LEGAL_HOLD',
  'BLOCKED_RETENTION',
  'COMPLETED',
  'REJECTED',
] as const;
export type DpdpDecisionStatus = (typeof DPDP_DECISION_STATUSES)[number];

export const SAFETY_ZONE_BANDS = ['<5', '5-9', '10-14', '15+', 'UNKNOWN'] as const;
export type SafetyZoneBand = (typeof SAFETY_ZONE_BANDS)[number];

const nonEmptyStr = z.string().check(z.minLength(1));
const safePosInt = z.number().check(z.int(), z.minimum(1));
const safeNonNegInt = z.number().check(z.int(), z.minimum(0));

export const safetyZoneSupplyBandSchema = z.object({
  zoneCode: nonEmptyStr,
  band: z.enum(SAFETY_ZONE_BANDS),
  suppressed: z.boolean(),
});

export const safetySummarySchema = z.object({
  role: z.enum(['ADMIN', 'BUYER', 'AGENCY', 'WORKER']),
  zeroWorkerFee: z.literal(true),
  exactGpsExposed: z.literal(false),
  rawPiiExposed: z.literal(false),
  minK: safePosInt,
  openIncidents: safeNonNegInt,
  underReviewIncidents: safeNonNegInt,
  closedIncidents: safeNonNegInt,
  totalSos: safeNonNegInt,
  ackedSos: safeNonNegInt,
  unackedSos: safeNonNegInt,
  openAppeals: safeNonNegInt,
  pendingDpdpRequests: safeNonNegInt,
  poshAcknowledged: z.nullable(z.boolean()),
  zoneSupplyBands: z.array(safetyZoneSupplyBandSchema),
});

export const safetySummaryResponseSchema = z.object({
  ok: z.literal(true),
  summary: safetySummarySchema,
});
export type ClientSafetySummary = z.infer<typeof safetySummarySchema>;

export const safetyIncidentItemSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  bookingId: z.nullable(nonEmptyStr),
  reporterUserId: z.nullable(nonEmptyStr),
  refMasked: nonEmptyStr,
  category: z.enum(INCIDENT_CATEGORIES),
  status: z.string(),
  summary: nonEmptyStr,
  rowVersion: safePosInt,
  pendingProposalEventId: z.nullable(nonEmptyStr),
  pendingProposerUserId: z.nullable(nonEmptyStr),
  lastEventKind: z.nullable(nonEmptyStr),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ClientSafetyIncidentItem = z.infer<typeof safetyIncidentItemSchema>;

export const safetyIncidentsListResponseSchema = z.object({
  ok: z.literal(true),
  items: z.array(safetyIncidentItemSchema),
  nextCursor: z.nullable(nonEmptyStr),
});

export const safetySosItemSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  workerUserId: z.nullable(nonEmptyStr),
  bookingId: z.nullable(nonEmptyStr),
  coarseZone: nonEmptyStr,
  status: nonEmptyStr,
  acknowledged: z.boolean(),
  ackCount: safeNonNegInt,
  ackedAt: z.nullable(z.string()),
  ackReason: z.nullable(z.string()),
  createdAt: z.string(),
});
export type ClientSafetySosItem = z.infer<typeof safetySosItemSchema>;

export const safetySosListResponseSchema = z.object({
  ok: z.literal(true),
  items: z.array(safetySosItemSchema),
  nextCursor: z.nullable(nonEmptyStr),
});

export const safetyAppealItemSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  workerUserId: nonEmptyStr,
  bookingId: z.nullable(nonEmptyStr),
  appealKind: z.enum(APPEAL_KINDS),
  status: nonEmptyStr,
  reason: nonEmptyStr,
  resolutionNote: z.nullable(z.string()),
  rowVersion: safePosInt,
  pendingProposalEventId: z.nullable(nonEmptyStr),
  pendingProposerUserId: z.nullable(nonEmptyStr),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ClientSafetyAppealItem = z.infer<typeof safetyAppealItemSchema>;

export const safetyAppealsListResponseSchema = z.object({
  ok: z.literal(true),
  items: z.array(safetyAppealItemSchema),
  nextCursor: z.nullable(nonEmptyStr),
});

export const dpdpConsentItemSchema = z.object({
  id: nonEmptyStr,
  userId: nonEmptyStr,
  purpose: nonEmptyStr,
  granted: z.boolean(),
  requestType: nonEmptyStr,
  locale: z.enum(['en', 'te', 'hi']),
  policyVersion: nonEmptyStr,
  createdAt: z.string(),
});
export type ClientDpdpConsentItem = z.infer<typeof dpdpConsentItemSchema>;

export const dpdpRequestItemSchema = z.object({
  id: nonEmptyStr,
  requesterUserId: nonEmptyStr,
  requestKind: z.enum(DPDP_REQUEST_KINDS),
  status: nonEmptyStr,
  legalHold: z.boolean(),
  statutoryRetentionUntil: z.nullable(z.string()),
  reasonNote: nonEmptyStr,
  rowVersion: safePosInt,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ClientDpdpRequestItem = z.infer<typeof dpdpRequestItemSchema>;

export const safetyDpdpResponseSchema = z.object({
  ok: z.literal(true),
  consents: z.array(dpdpConsentItemSchema),
  requests: z.array(dpdpRequestItemSchema),
  nextCursor: z.nullable(nonEmptyStr),
  zeroWorkerFee: z.literal(true),
});
export type ClientSafetyDpdpResponse = z.infer<typeof safetyDpdpResponseSchema>;

type ParseResult<T> = { ok: true; value: T } | { ok: false; reason: string };

function runZodParse<T>(
  schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } },
  payload: unknown,
  label: string
): ParseResult<T> {
  const res = schema.safeParse(payload);
  if (res.success) {
    return { ok: true, value: res.data };
  }
  return { ok: false, reason: `${label} failed schema validation.` };
}

export function validateSafetySummaryResponse(
  payload: unknown
): ParseResult<z.infer<typeof safetySummaryResponseSchema>> {
  return runZodParse(safetySummaryResponseSchema, payload, 'Safety summary response');
}

export function validateSafetyIncidentsResponse(
  payload: unknown
): ParseResult<z.infer<typeof safetyIncidentsListResponseSchema>> {
  return runZodParse(safetyIncidentsListResponseSchema, payload, 'Incidents list response');
}

export function validateSafetySosResponse(
  payload: unknown
): ParseResult<z.infer<typeof safetySosListResponseSchema>> {
  return runZodParse(safetySosListResponseSchema, payload, 'SOS list response');
}

export function validateSafetyAppealsResponse(
  payload: unknown
): ParseResult<z.infer<typeof safetyAppealsListResponseSchema>> {
  return runZodParse(safetyAppealsListResponseSchema, payload, 'Worker appeals response');
}

export function validateSafetyDpdpResponse(
  payload: unknown
): ParseResult<ClientSafetyDpdpResponse> {
  return runZodParse(safetyDpdpResponseSchema, payload, 'DPDP privacy response');
}

// ---------------------------------------------------------------------------
// Pure Helpers (Indic digit folding, PII/GPS guard, role & M3 band formatting)
// ---------------------------------------------------------------------------

const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F-\u009F]/;
const ZERO_WIDTH_FORMAT_REGEX = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const UNICODE_HYPHEN_REGEX = /[\u2010-\u2015\u2212]/g;
const TELUGU_DIGITS_REGEX = /[\u0C66-\u0C6F]/g;
const DEVANAGARI_DIGITS_REGEX = /[\u0966-\u096F]/g;
const EXACT_GPS_PAIR_REGEX = /-?\d{1,3}\.\d{3,}\s*[,/]\s*-?\d{1,3}\.\d{3,}/;
const EMAIL_OR_UPI_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+/i;
const WHATSAPP_LINK_REGEX = /\bwa\.me\/\d+/i;
const AADHAAR_REGEX = /\b\d{4}[\s.-]?\d{4}[\s.-]?\d{4}\b/;
const PAN_REGEX = /\b[A-Z]{5}\d{4}[A-Z]\b/;
const PHONE_REGEX = /(?:\+?91[\s.-]*)?[6-9](?:[\s.-]*\d){9}\b/;
const TOKEN_OR_SECRET_REGEX = /\b(?:password|passwd|otp|pin|secret|bearer|token)\s*[:=]/i;
const ISO_DATE_PREFIX_REGEX =
  /\b\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)?\b/g;
const DIGIT_SEPARATOR_RUN_REGEX = /\d[\d\s./-]{8,}\d/g;
const STRIPPED_SENSITIVE_DIGIT_RUN_REGEX = /^(?:\d{12,19}|(?:91)?[6-9]\d{9})$/;
export const MASKED_INCIDENT_REF_REGEX = /^[A-Z]{2,4}-[0-9A-F]{4,8}$/;
const ISO_DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function foldIndicDigits(input: string): string {
  return input
    .replace(TELUGU_DIGITS_REGEX, (ch) => String(ch.charCodeAt(0) - 0x0c66))
    .replace(DEVANAGARI_DIGITS_REGEX, (ch) => String(ch.charCodeAt(0) - 0x0966));
}

export type SafetyTextErrorCode =
  | 'CONTROL_CHARS'
  | 'LENGTH_OUT_OF_RANGE'
  | 'GPS_COORDS'
  | 'EMAIL_OR_HANDLE'
  | 'PHONE'
  | 'AADHAAR'
  | 'PAN'
  | 'TOKEN_SECRET';

export function validateSafetyTextClient(
  raw: string,
  minLen = 3,
  maxLen = 300
): { ok: true; text: string } | { ok: false; code: SafetyTextErrorCode; message: string } {
  if (typeof raw !== 'string') {
    return {
      ok: false,
      code: 'LENGTH_OUT_OF_RANGE',
      message: `Text must be ${minLen}-${maxLen} safe characters.`,
    };
  }
  if (CONTROL_CHARS_REGEX.test(raw)) {
    return {
      ok: false,
      code: 'CONTROL_CHARS',
      message: 'Text cannot contain control characters or line breaks.',
    };
  }
  const cleaned = raw.normalize('NFKC').replace(ZERO_WIDTH_FORMAT_REGEX, '').trim();
  if (cleaned.length < minLen || cleaned.length > maxLen) {
    return {
      ok: false,
      code: 'LENGTH_OUT_OF_RANGE',
      message: `Text must be ${minLen}-${maxLen} characters.`,
    };
  }
  const scanTarget = foldIndicDigits(cleaned).replace(UNICODE_HYPHEN_REGEX, '-');
  if (EXACT_GPS_PAIR_REGEX.test(scanTarget)) {
    return {
      ok: false,
      code: 'GPS_COORDS',
      message: 'Exact GPS latitude/longitude coordinates are not allowed.',
    };
  }
  if (EMAIL_OR_UPI_REGEX.test(scanTarget) || WHATSAPP_LINK_REGEX.test(scanTarget)) {
    return {
      ok: false,
      code: 'EMAIL_OR_HANDLE',
      message: 'Email addresses, UPI handles, or phone links are not allowed.',
    };
  }
  if (PAN_REGEX.test(scanTarget)) {
    return {
      ok: false,
      code: 'PAN',
      message: 'PAN identifiers are not allowed in free-text safety fields.',
    };
  }
  if (AADHAAR_REGEX.test(scanTarget)) {
    return {
      ok: false,
      code: 'AADHAAR',
      message: '12-digit Aadhaar numbers are not allowed.',
    };
  }
  if (PHONE_REGEX.test(scanTarget)) {
    return {
      ok: false,
      code: 'PHONE',
      message: 'Mobile or phone numbers are not allowed.',
    };
  }
  if (TOKEN_OR_SECRET_REGEX.test(scanTarget)) {
    return {
      ok: false,
      code: 'TOKEN_SECRET',
      message: 'OTPs, PINs, passwords, or tokens are not allowed.',
    };
  }
  const withoutDates = scanTarget.replace(ISO_DATE_PREFIX_REGEX, ' ');
  const digitRuns = withoutDates.match(DIGIT_SEPARATOR_RUN_REGEX);
  if (digitRuns) {
    for (const run of digitRuns) {
      const digitsOnly = run.replace(/[\s./-]+/g, '');
      if (STRIPPED_SENSITIVE_DIGIT_RUN_REGEX.test(digitsOnly)) {
        return {
          ok: false,
          code: 'PHONE',
          message: 'Phone numbers or 12-digit identifiers are not allowed.',
        };
      }
    }
  }
  return { ok: true, text: cleaned };
}

export function getSafetySectionsForRole(
  role: ClientUserRole | null | undefined
): readonly SafetySection[] {
  if (role === 'WORKER' || role === 'ADMIN') {
    return ['summary', 'sos', 'incidents', 'appeals', 'dpdp'];
  }
  if (role === 'BUYER' || role === 'AGENCY') {
    return ['summary', 'sos', 'incidents', 'dpdp'];
  }
  return ['summary'];
}

export function canUserAckSos(role: ClientUserRole | null | undefined): boolean {
  return role === 'ADMIN' || role === 'BUYER' || role === 'AGENCY';
}

export function isTerminalDpdpStatus(status: DpdpDecisionStatus): boolean {
  return status === 'COMPLETED' || status === 'REJECTED';
}

export function canAdminDecideCase(input: {
  role: ClientUserRole | null | undefined;
  currentUserId: string | null | undefined;
  makerUserId: string | null | undefined;
  status: string;
}): { allowed: boolean; reason: 'OK' | 'NOT_ADMIN' | 'ALREADY_CLOSED' | 'MAKER_CHECKER_LOCK' } {
  if (input.role !== 'ADMIN') {
    return { allowed: false, reason: 'NOT_ADMIN' };
  }
  const upper = input.status.toUpperCase();
  if (
    upper === 'CLOSED' ||
    upper === 'UPHELD' ||
    upper === 'DISMISSED' ||
    upper === 'COMPLETED' ||
    upper === 'REJECTED'
  ) {
    return { allowed: false, reason: 'ALREADY_CLOSED' };
  }
  const actor = (input.currentUserId ?? '').trim().toLowerCase();
  const maker = (input.makerUserId ?? '').trim().toLowerCase();
  if (actor && maker && actor === maker) {
    return { allowed: false, reason: 'MAKER_CHECKER_LOCK' };
  }
  return { allowed: true, reason: 'OK' };
}

export function formatSafetyZoneBand(item: {
  zoneCode: string;
  band: SafetyZoneBand;
  suppressed: boolean;
}): {
  zoneCode: string;
  label: string;
  tone: StatusPillTone;
  suppressionNote: string | null;
} {
  if (item.band === 'UNKNOWN' || item.suppressed) {
    return {
      zoneCode: item.zoneCode,
      label: item.band === 'UNKNOWN' ? 'UNKNOWN (k<5 / withheld)' : `${item.band} (k<5 band)`,
      tone: 'neutral',
      suppressionNote: 'M3 k>=5 suppressed — Unknown is not zero',
    };
  }
  return {
    zoneCode: item.zoneCode,
    label: `${item.band} band`,
    tone: 'petrol',
    suppressionNote: null,
  };
}

export type SafetySyncPhase = 'INITIAL' | 'LIVE' | 'STALE' | 'UNAVAILABLE';

export function deriveSafetyConnectionState(input: {
  authenticated: boolean;
  hasLive: boolean;
  loadError: boolean;
  staleError: boolean;
}): { phase: SafetySyncPhase; tone: StatusPillTone } {
  if (!input.authenticated) return { phase: 'UNAVAILABLE', tone: 'neutral' };
  if (input.loadError && !input.hasLive) return { phase: 'UNAVAILABLE', tone: 'danger' };
  if (input.staleError) return { phase: 'STALE', tone: 'warn' };
  if (input.hasLive) return { phase: 'LIVE', tone: 'success' };
  return { phase: 'INITIAL', tone: 'neutral' };
}

function makeSafetyIdemKey(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`.slice(0, 64);
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`.slice(0, 64);
}

function makeDefaultMaskedRef(): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()
      : Math.floor(0x100000 + Math.random() * 0x8fffff)
          .toString(16)
          .toUpperCase();
  return `INC-${raw}`;
}

function readSafetyServerError(
  payload: unknown,
  status: number
): { code: string; message: string } {
  if (payload && typeof payload === 'object') {
    const rec = payload as Record<string, unknown>;
    const code = typeof rec.code === 'string' && rec.code ? rec.code : `HTTP_${status}`;
    const err =
      typeof rec.error === 'string' && rec.error
        ? rec.error
        : typeof rec.message === 'string' && rec.message
          ? rec.message
          : `Request failed (${status})`;
    return { code, message: err };
  }
  return { code: `HTTP_${status}`, message: `Request failed (${status})` };
}

// ---------------------------------------------------------------------------
// EN / TE / HI Localized Copy
// ---------------------------------------------------------------------------

export interface SafetyPanelLocaleCopy {
  title: string;
  subtitle: string;
  zeroFeePill: string;
  noPiiPill: string;
  refreshBtn: string;
  syncInitial: string;
  syncLive: string;
  syncStale: string;
  syncUnavailable: string;
  tabs: Record<SafetySection, string>;
  sosTriggerTitle: string;
  sosZoneLabel: string;
  sosSubmitBtn: string;
  sosAckBtn: string;
  sosAckNotePlaceholder: string;
  sosImmediateBadge: string;
  incidentCreateTitle: string;
  incidentRefLabel: string;
  incidentCategoryLabel: string;
  incidentSummaryLabel: string;
  incidentSubmitBtn: string;
  proposeBtn: string;
  closeIncidentBtn: string;
  appealCreateTitle: string;
  appealKindLabel: string;
  appealReasonLabel: string;
  appealSubmitBtn: string;
  upholdBtn: string;
  dismissBtn: string;
  makerCheckerLockHint: string;
  dpdpConsentTitle: string;
  dpdpRequestTitle: string;
  dpdpSubmitConsentBtn: string;
  dpdpSubmitRequestBtn: string;
  dpdpDecideBtn: string;
  mfaPromptTitle: string;
  mfaPromptDesc: string;
  mfaVerifyAndCommitBtn: string;
  mfaCancelBtn: string;
}

export const SAFETY_PANEL_COPY: Record<SupportedLang, SafetyPanelLocaleCopy> = {
  en: {
    title: 'Safety, SOS & Privacy Console',
    subtitle:
      'Immediate SOS alerts, masked incident log, zero-fee worker fairness appeals, and DPDP 2023 consent/erasure controls.',
    zeroFeePill: '₹0 worker fee · Direct DBT',
    noPiiPill: 'Zero GPS / Zero raw PII',
    refreshBtn: 'Refresh Safety Data',
    syncInitial: 'INITIAL · Syncing safety records',
    syncLive: 'LIVE',
    syncStale: 'STALE · Showing previous snapshot',
    syncUnavailable: 'UNAVAILABLE',
    tabs: {
      summary: 'Overview & Zones',
      sos: 'SOS Alerts',
      incidents: 'Incidents',
      appeals: 'Fairness Appeals',
      dpdp: 'DPDP Privacy',
    },
    sosTriggerTitle: 'Trigger Urgent Worker SOS',
    sosZoneLabel: 'Coarse Venue Zone (no exact GPS)',
    sosSubmitBtn: 'Send Urgent SOS',
    sosAckBtn: 'Acknowledge SOS Now',
    sosAckNotePlaceholder: 'Responder action note (3–300 safe chars)',
    sosImmediateBadge: 'Immediate · No MFA Wait',
    incidentCreateTitle: 'Log Safety Incident',
    incidentRefLabel: 'Masked Reference (e.g. INC-A1B2C3)',
    incidentCategoryLabel: 'Category',
    incidentSummaryLabel: 'Safe Summary (3–300 chars, zero PII/GPS)',
    incidentSubmitBtn: 'Report Incident',
    proposeBtn: 'Propose Review',
    closeIncidentBtn: 'Commit Close (5-min MFA)',
    appealCreateTitle: 'Submit ₹0 Worker Fairness Appeal',
    appealKindLabel: 'Appeal Type',
    appealReasonLabel: 'Safe Appeal Reason (5–300 chars, zero PII/GPS)',
    appealSubmitBtn: 'Submit Fairness Appeal',
    upholdBtn: 'Uphold Appeal (MFA)',
    dismissBtn: 'Dismiss Appeal (MFA)',
    makerCheckerLockHint:
      'Maker != Checker rule: You submitted this proposal/request and cannot decide it.',
    dpdpConsentTitle: 'Record or Withdraw DPDP Consent',
    dpdpRequestTitle: 'Submit DPDP Data Export / Erasure Request',
    dpdpSubmitConsentBtn: 'Save Consent Entry',
    dpdpSubmitRequestBtn: 'Submit Privacy Request',
    dpdpDecideBtn: 'Record DPDP Decision',
    mfaPromptTitle: '5-Minute MFA Step-Up Verification',
    mfaPromptDesc:
      'Terminal safety closures, appeal rulings, and DPDP COMPLETED/REJECTED outcomes require single-use MFA step-up.',
    mfaVerifyAndCommitBtn: 'Verify & Commit Decision',
    mfaCancelBtn: 'Cancel',
  },
  te: {
    title: 'భద్రత, SOS & గోప్యతా కన్సోల్',
    subtitle:
      'తక్షణ SOS హెచ్చరికలు, మాస్క్ చేసిన ఘటనల లాగ్, ₹0 రుసుము వర్కర్ అప్పీళ్లు మరియు DPDP గోప్యతా నియంత్రణలు.',
    zeroFeePill: '₹0 వర్కర్ ఫీజు · డైరెక్ట్ DBT',
    noPiiPill: 'GPS లేదు / వ్యక్తిగత ID లేదు',
    refreshBtn: 'డేటా రిఫ్రెష్',
    syncInitial: 'INITIAL · డేటా లోడ్ అవుతోంది',
    syncLive: 'LIVE',
    syncStale: 'STALE · పాత స్నాప్‌షాట్',
    syncUnavailable: 'UNAVAILABLE',
    tabs: {
      summary: 'సారాంశం & జోన్లు',
      sos: 'SOS హెచ్చరికలు',
      incidents: 'ఘటనలు',
      appeals: 'వర్కర్ అప్పీళ్లు',
      dpdp: 'DPDP గోప్యత',
    },
    sosTriggerTitle: 'అత్యవసర వర్కర్ SOS పంపండి',
    sosZoneLabel: 'వేదిక జోన్ పేరు (GPS అక్షాంశాలు వద్దు)',
    sosSubmitBtn: 'SOS పంపండి',
    sosAckBtn: 'SOS తక్షణమే ధృవీకరించండి',
    sosAckNotePlaceholder: 'స్పందన నోట్ (3–300 అక్షరాలు)',
    sosImmediateBadge: 'తక్షణం · MFA అవసరం లేదు',
    incidentCreateTitle: 'భద్రతా ఘటన నమోదు',
    incidentRefLabel: 'మాస్క్ రిఫరెన్స్ (ఉదా. INC-A1B2C3)',
    incidentCategoryLabel: 'వర్గం',
    incidentSummaryLabel: 'వివరణ (3–300 అక్షరాలు, PII/GPS లేకుండా)',
    incidentSubmitBtn: 'ఘటన నమోదు చేయి',
    proposeBtn: 'సమీక్ష ప్రతిపాదించు',
    closeIncidentBtn: 'మూసివేత ఖరారు (5-నిమి MFA)',
    appealCreateTitle: '₹0 వర్కర్ న్యాయ అప్పీల్',
    appealKindLabel: 'అప్పీల్ రకం',
    appealReasonLabel: 'కారణం (5–300 అక్షరాలు, PII/GPS లేకుండా)',
    appealSubmitBtn: 'అప్పీల్ సమర్పించు',
    upholdBtn: 'అప్పీల్ ఆమోదించు (MFA)',
    dismissBtn: 'అప్పీల్ తిరస్కరించు (MFA)',
    makerCheckerLockHint:
      'Maker != Checker నియమం: మీ ప్రతిపాదనను మీరే తుది నిర్ణయం చేయలేరు.',
    dpdpConsentTitle: 'DPDP సమ్మతి నమోదు / ఉపసంహరణ',
    dpdpRequestTitle: 'డేటా ఎగుమతి / తొలగింపు అభ్యర్థన',
    dpdpSubmitConsentBtn: 'సమ్మతి సేవ్ చేయి',
    dpdpSubmitRequestBtn: 'గోప్యతా అభ్యర్థన పంపు',
    dpdpDecideBtn: 'DPDP నిర్ణయం నమోదు',
    mfaPromptTitle: '5-నిమిషాల MFA స్టెప్-అప్ ధృవీకరణ',
    mfaPromptDesc:
      'తుది మూసివేతలు, అప్పీల్ తీర్పులు మరియు DPDP COMPLETED/REJECTED కోసం MFA తప్పనిసరి.',
    mfaVerifyAndCommitBtn: 'ధృవీకరించి నమోదు చేయి',
    mfaCancelBtn: 'రద్దు',
  },
  hi: {
    title: 'सुरक्षा, SOS और गोपनीयता कंसोल',
    subtitle:
      'तत्काल SOS अलर्ट, मास्क्ड घटना लॉग, ₹0 शुल्क वर्कर अपील और DPDP 2023 सहमति/इरेज़र नियंत्रण।',
    zeroFeePill: '₹0 वर्कर शुल्क · डायरेक्ट DBT',
    noPiiPill: 'कोई GPS / कच्चा PII नहीं',
    refreshBtn: 'सुरक्षा डेटा रीफ़्रेश करें',
    syncInitial: 'INITIAL · डेटा सिंक हो रहा है',
    syncLive: 'LIVE',
    syncStale: 'STALE · पिछला स्नैपशॉट',
    syncUnavailable: 'UNAVAILABLE',
    tabs: {
      summary: 'सारांश व ज़ोन',
      sos: 'SOS अलर्ट',
      incidents: 'घटनाएँ',
      appeals: 'वर्कर अपील',
      dpdp: 'DPDP गोपनीयता',
    },
    sosTriggerTitle: 'तत्काल वर्कर SOS भेजें',
    sosZoneLabel: 'स्थूल वेन्यू ज़ोन (सटीक GPS नहीं)',
    sosSubmitBtn: 'SOS भेजें',
    sosAckBtn: 'तुरंत SOS स्वीकार करें',
    sosAckNotePlaceholder: 'रिस्पॉन्डर टिप्पणी (3–300 सुरक्षित अक्षर)',
    sosImmediateBadge: 'तत्काल · बिना MFA प्रतीक्षा',
    incidentCreateTitle: 'सुरक्षा घटना दर्ज करें',
    incidentRefLabel: 'मास्क्ड संदर्भ (उदा. INC-A1B2C3)',
    incidentCategoryLabel: 'श्रेणी',
    incidentSummaryLabel: 'सुरक्षित सारांश (3–300 अक्षर, PII/GPS नहीं)',
    incidentSubmitBtn: 'घटना दर्ज करें',
    proposeBtn: 'समीक्षा प्रस्तावित करें',
    closeIncidentBtn: 'समापन पक्का करें (5-मि MFA)',
    appealCreateTitle: '₹0 वर्कर निष्पक्षता अपील',
    appealKindLabel: 'अपील प्रकार',
    appealReasonLabel: 'अपील कारण (5–300 अक्षर, PII/GPS नहीं)',
    appealSubmitBtn: 'अपील जमा करें',
    upholdBtn: 'अपील स्वीकारें (MFA)',
    dismissBtn: 'अपील खारिज करें (MFA)',
    makerCheckerLockHint:
      'Maker != Checker नियम: आप अपने स्वयं के प्रस्ताव पर अंतिम निर्णय नहीं ले सकते।',
    dpdpConsentTitle: 'DPDP सहमति दर्ज या वापस लें',
    dpdpRequestTitle: 'डेटा निर्यात / विलोपन अनुरोध',
    dpdpSubmitConsentBtn: 'सहमति सहेजें',
    dpdpSubmitRequestBtn: 'गोपनीयता अनुरोध भेजें',
    dpdpDecideBtn: 'DPDP निर्णय दर्ज करें',
    mfaPromptTitle: '5-मिनट MFA स्टेप-अप सत्यापन',
    mfaPromptDesc:
      'अंतिम समापन, अपील निर्णय और DPDP COMPLETED/REJECTED के लिए सिंगल-यूज़ MFA आवश्यक है।',
    mfaVerifyAndCommitBtn: 'सत्यापित कर निर्णय सहेजें',
    mfaCancelBtn: 'रद्द करें',
  },
};

export interface SafetySosIncidentsPanelProps {
  authToken?: string | null;
  authUser?: Pick<ClientSessionUser, 'sub' | 'tenantId' | 'role'> | null;
  bookings?: readonly ClientBookingItem[];
  selectedBookingId?: string | null;
  initialSection?: SafetySection;
  appealFilter?: 'ALL' | 'OPEN' | 'RESOLVED';
  onOpenMfaSettings?: () => void;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

type PendingMfaDecision =
  | {
      kind: 'INCIDENT_DECIDE';
      id: string;
      path: string;
      label: string;
      body: {
        decision: 'CLOSED';
        expectedRowVersion: number;
        proposalEventId: string;
        reason: string;
      };
    }
  | {
      kind: 'APPEAL_DECIDE';
      id: string;
      path: string;
      label: string;
      body: {
        decision: AppealDecision;
        expectedRowVersion: number;
        proposalEventId: string;
        reason: string;
      };
    }
  | {
      kind: 'DPDP_DECIDE';
      id: string;
      path: string;
      label: string;
      body: {
        expectedRowVersion: number;
        status: DpdpDecisionStatus;
        legalHold?: boolean;
        statutoryRetentionUntil?: string | null;
        summary: string;
      };
    };

export function SafetySosIncidentsPanel({
  authToken,
  authUser,
  bookings = [],
  selectedBookingId = null,
  initialSection = 'summary',
  appealFilter: initialAppealFilter = 'ALL',
  onOpenMfaSettings,
  onCurrentSessionRevoked,
}: SafetySosIncidentsPanelProps) {
  const { lang } = useI18n();
  const copy = SAFETY_PANEL_COPY[lang] ?? SAFETY_PANEL_COPY.en;

  const titleId = useId();
  const sosZoneId = useId();
  const sosBookingId = useId();
  const incRefId = useId();
  const incCatId = useId();
  const incBookId = useId();
  const incSummaryId = useId();
  const appealKindId = useId();
  const appealBookId = useId();
  const appealReasonId = useId();
  const dpdpPurposeId = useId();
  const dpdpConsentTypeId = useId();
  const dpdpReqKindId = useId();
  const dpdpReqReasonId = useId();
  const dpdpRetentionId = useId();
  const mfaTotpId = useId();
  const mfaManualTokenId = useId();

  const availableSections = useMemo(
    () => getSafetySectionsForRole(authUser?.role),
    [authUser?.role]
  );

  const [activeSection, setActiveSection] = useState<SafetySection>(() =>
    availableSections.includes(initialSection) ? initialSection : 'summary'
  );
  useEffect(() => {
    setActiveSection(availableSections.includes(initialSection) ? initialSection : 'summary');
  }, [initialSection, availableSections]);

  const [appealFilter, setAppealFilter] = useState<'ALL' | 'OPEN' | 'RESOLVED'>(initialAppealFilter);
  useEffect(() => {
    setAppealFilter(initialAppealFilter);
  }, [initialAppealFilter]);

  const [summary, setSummary] = useState<ClientSafetySummary | null>(null);
  const [incidents, setIncidents] = useState<ClientSafetyIncidentItem[]>([]);
  const [incidentsCursor, setIncidentsCursor] = useState<string | null>(null);
  const [sosEvents, setSosEvents] = useState<ClientSafetySosItem[]>([]);
  const [sosCursor, setSosCursor] = useState<string | null>(null);
  const [appeals, setAppeals] = useState<ClientSafetyAppealItem[]>([]);
  const [appealsCursor, setAppealsCursor] = useState<string | null>(null);
  const [consents, setConsents] = useState<ClientDpdpConsentItem[]>([]);
  const [dpdpRequests, setDpdpRequests] = useState<ClientDpdpRequestItem[]>([]);
  const [dpdpCursor, setDpdpCursor] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [hasLive, setHasLive] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [staleError, setStaleError] = useState<string | null>(null);
  const [actionStatus, setActionStatus] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Forms
  const [sosZoneInput, setSosZoneInput] = useState('Main Banquet Concourse');
  const [sosBookingInput, setSosBookingInput] = useState<string>(selectedBookingId ?? '');
  const [sosIdemKey, setSosIdemKey] = useState<string>(() => makeSafetyIdemKey('sos'));
  const [ackNotes, setAckNotes] = useState<Record<string, string>>({});

  const [incRefInput, setIncRefInput] = useState<string>(() => makeDefaultMaskedRef());
  const [incCatInput, setIncCatInput] = useState<IncidentCategory>('NO_SHOW_SAFETY');
  const [incBookingInput, setIncBookingInput] = useState<string>(selectedBookingId ?? '');
  const [incSummaryInput, setIncSummaryInput] = useState('');
  const [incIdemKey, setIncIdemKey] = useState<string>(() => makeSafetyIdemKey('inc'));
  const [incDraftReasons, setIncDraftReasons] = useState<Record<string, string>>({});

  const [appealKindInput, setAppealKindInput] = useState<AppealKind>('PUNCTUALITY');
  const [appealBookingInput, setAppealBookingInput] = useState<string>(selectedBookingId ?? '');
  const [appealReasonInput, setAppealReasonInput] = useState('');
  const [appealDraftReasons, setAppealDraftReasons] = useState<Record<string, string>>({});

  const [dpdpPurposeInput, setDpdpPurposeInput] = useState('SHIFT_ATTENDANCE_VERIFICATION');
  const [dpdpConsentTypeInput, setDpdpConsentTypeInput] =
    useState<DpdpConsentRequestType>('CONSENT');
  const [dpdpReqKindInput, setDpdpReqKindInput] = useState<DpdpRequestKind>('EXPORT');
  const [dpdpReqReasonInput, setDpdpReqReasonInput] = useState('');
  const [dpdpLegalHoldInput, setDpdpLegalHoldInput] = useState(false);
  const [dpdpRetentionInput, setDpdpRetentionInput] = useState('');
  const [dpdpDecisionDrafts, setDpdpDecisionDrafts] = useState<
    Record<
      string,
      {
        status: DpdpDecisionStatus;
        legalHold: boolean;
        statutoryRetentionUntil: string;
        summary: string;
      }
    >
  >({});

  // MFA step-up drawer state
  const [pendingMfa, setPendingMfa] = useState<PendingMfaDecision | null>(null);
  const [mfaTotpCode, setMfaTotpCode] = useState('');
  const [mfaManualToken, setMfaManualToken] = useState('');
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaError, setMfaError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);
  const hasLiveRef = useRef(false);
  hasLiveRef.current = hasLive;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (selectedBookingId) {
      setSosBookingInput((prev) => prev || selectedBookingId);
      setIncBookingInput((prev) => prev || selectedBookingId);
      setAppealBookingInput((prev) => prev || selectedBookingId);
    }
  }, [selectedBookingId]);

  const isAuthenticated = Boolean(
    authUser && (authToken || authToken === 'COOKIE_SESSION' || authUser.sub)
  );

  const checkSessionRevoked = useCallback(
    (status: number, code: string): boolean => {
      if (shouldClearSessionForAuthError(status, code)) {
        const message = formatReauthBannerMessage(code);
        onCurrentSessionRevoked?.({ status, code, message });
        return true;
      }
      return false;
    },
    [onCurrentSessionRevoked]
  );

  const loadAllSafetyData = useCallback(async () => {
    if (!authUser || !isAuthenticated) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;

    setLoading(true);
    setLoadError(null);
    setStaleError(null);

    try {
      const canFetchAppeals = authUser.role === 'WORKER' || authUser.role === 'ADMIN';
      const fetchJson = async (url: string) => {
        const res = await fetch(url, {
          method: 'GET',
          credentials: 'include',
          headers: buildCookieRequestHeaders({ method: 'GET' }),
          signal: controller.signal,
        });
        const json: unknown = await res.json().catch(() => null);
        return { res, json };
      };

      const requests = [
        fetchJson('/api/v1/safety/summary'),
        fetchJson('/api/v1/safety/sos?limit=25&sortBy=createdAt'),
        fetchJson('/api/v1/safety/incidents?limit=25&sortBy=createdAt'),
        fetchJson('/api/v1/safety/dpdp?limit=25&sortBy=createdAt'),
        ...(canFetchAppeals ? [fetchJson('/api/v1/safety/appeals?limit=25&sortBy=createdAt')] : []),
      ];

      const results = await Promise.all(requests);
      if (!mountedRef.current || controller.signal.aborted || seq !== seqRef.current) {
        return;
      }

      for (const r of results) {
        if (!r.res.ok) {
          const err = readSafetyServerError(r.json, r.res.status);
          if (checkSessionRevoked(r.res.status, err.code)) return;
          const msg = `${err.code}: ${err.message}`;
          if (hasLiveRef.current) {
            setStaleError(msg);
          } else {
            setLoadError(msg);
          }
          return;
        }
      }

      const sumParsed = validateSafetySummaryResponse(results[0].json);
      const sosParsed = validateSafetySosResponse(results[1].json);
      const incParsed = validateSafetyIncidentsResponse(results[2].json);
      const dpdpParsed = validateSafetyDpdpResponse(results[3].json);
      const apParsed = canFetchAppeals ? validateSafetyAppealsResponse(results[4].json) : null;

      if (
        !sumParsed.ok ||
        !sosParsed.ok ||
        !incParsed.ok ||
        !dpdpParsed.ok ||
        (canFetchAppeals && apParsed && !apParsed.ok)
      ) {
        const msg =
          (!sumParsed.ok && sumParsed.reason) ||
          (!sosParsed.ok && sosParsed.reason) ||
          (!incParsed.ok && incParsed.reason) ||
          (!dpdpParsed.ok && dpdpParsed.reason) ||
          (apParsed && !apParsed.ok ? apParsed.reason : 'Schema mismatch.');
        if (hasLiveRef.current) {
          setStaleError(msg);
        } else {
          setLoadError(msg);
        }
        return;
      }

      setSummary(sumParsed.value.summary);
      setSosEvents(sosParsed.value.items);
      setSosCursor(sosParsed.value.nextCursor);
      setIncidents(incParsed.value.items);
      setIncidentsCursor(incParsed.value.nextCursor);
      setConsents(dpdpParsed.value.consents);
      setDpdpRequests(dpdpParsed.value.requests);
      setDpdpCursor(dpdpParsed.value.nextCursor);
      if (apParsed && apParsed.ok) {
        setAppeals(apParsed.value.items);
        setAppealsCursor(apParsed.value.nextCursor);
      } else {
        setAppeals([]);
        setAppealsCursor(null);
      }
      setHasLive(true);
      setLoadError(null);
      setStaleError(null);
    } catch (err) {
      if (!mountedRef.current || controller.signal.aborted || seq !== seqRef.current) {
        return;
      }
      const msg = err instanceof Error ? err.message : 'Unable to reach safety endpoints.';
      if (hasLiveRef.current) {
        setStaleError(msg);
      } else {
        setLoadError(msg);
      }
    } finally {
      if (mountedRef.current && seq === seqRef.current) {
        setLoading(false);
      }
    }
  }, [authUser, isAuthenticated, checkSessionRevoked]);

  useEffect(() => {
    if (!authUser || !isAuthenticated) {
      setSummary(null);
      setSosEvents([]);
      setIncidents([]);
      setAppeals([]);
      setConsents([]);
      setDpdpRequests([]);
      setHasLive(false);
      return;
    }
    void loadAllSafetyData();
  }, [authUser, isAuthenticated, loadAllSafetyData]);

  const loadMoreResource = async (kind: 'sos' | 'incidents' | 'appeals' | 'dpdp') => {
    const cursor =
      kind === 'sos'
        ? sosCursor
        : kind === 'incidents'
          ? incidentsCursor
          : kind === 'appeals'
            ? appealsCursor
            : dpdpCursor;
    if (!cursor || (kind === 'appeals' && authUser?.role !== 'WORKER' && authUser?.role !== 'ADMIN')) {
      return;
    }
    setBusyKey(`more-${kind}`);
    setActionError(null);
    try {
      const res = await fetch(
        `/api/v1/safety/${kind}?limit=25&sortBy=createdAt&cursor=${encodeURIComponent(cursor)}`,
        {
          method: 'GET',
          credentials: 'include',
          headers: buildCookieRequestHeaders({ method: 'GET' }),
        }
      );
      if (!mountedRef.current) return;
      const json: unknown = await res.json().catch(() => null);
      if (!mountedRef.current) return;
      if (!res.ok) {
        const err = readSafetyServerError(json, res.status);
        if (checkSessionRevoked(res.status, err.code)) return;
        setActionError(`${err.code}: ${err.message}`);
        return;
      }
      if (kind === 'sos') {
        const p = validateSafetySosResponse(json);
        if (p.ok) {
          setSosEvents((prev) => [...prev, ...p.value.items]);
          setSosCursor(p.value.nextCursor);
        }
      } else if (kind === 'incidents') {
        const p = validateSafetyIncidentsResponse(json);
        if (p.ok) {
          setIncidents((prev) => [...prev, ...p.value.items]);
          setIncidentsCursor(p.value.nextCursor);
        }
      } else if (kind === 'appeals') {
        const p = validateSafetyAppealsResponse(json);
        if (p.ok) {
          setAppeals((prev) => [...prev, ...p.value.items]);
          setAppealsCursor(p.value.nextCursor);
        }
      } else {
        const p = validateSafetyDpdpResponse(json);
        if (p.ok) {
          setDpdpRequests((prev) => [...prev, ...p.value.requests]);
          setDpdpCursor(p.value.nextCursor);
        }
      }
    } catch (err) {
      if (mountedRef.current) {
        setActionError(err instanceof Error ? err.message : 'Failed loading additional records.');
      }
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  const postSafetyMutation = async (
    path: string,
    body: Record<string, unknown>,
    stepUpToken?: string | null
  ): Promise<
    | { ok: true; payload: Record<string, unknown> }
    | { ok: false; status: number; code: string; message: string }
  > => {
    const extraHeaders: Record<string, string> = {};
    if (stepUpToken && stepUpToken.trim()) {
      extraHeaders['X-MFA-Step-Up'] = stepUpToken.trim();
    }
    const res = await fetch(path, {
      method: 'POST',
      credentials: 'include',
      headers: buildCookieRequestHeaders({
        method: 'POST',
        includeCsrf: true,
        hasJsonBody: true,
        extraHeaders,
      }),
      body: JSON.stringify(body),
    });
    if (!mountedRef.current) {
      return { ok: false, status: 0, code: 'UNMOUNTED', message: 'Component unmounted' };
    }
    const json: unknown = await res.json().catch(() => null);
    if (!mountedRef.current) {
      return { ok: false, status: 0, code: 'UNMOUNTED', message: 'Component unmounted' };
    }
    if (!res.ok) {
      const err = readSafetyServerError(json, res.status);
      return { ok: false, status: res.status, ...err };
    }
    return { ok: true, payload: (json && typeof json === 'object' ? json : {}) as Record<string, unknown> };
  };

  // --- Worker Trigger SOS ---
  const handleTriggerSos = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionStatus(null);
    if (authUser?.role !== 'WORKER') {
      setActionError('FORBIDDEN: Only WORKER accounts can trigger worker SOS alerts.');
      return;
    }
    const check = validateSafetyTextClient(sosZoneInput, 2, 64);
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    setBusyKey('sos-create');
    try {
      const res = await postSafetyMutation('/api/v1/safety/sos', {
        ...(sosBookingInput ? { bookingId: sosBookingInput } : { bookingId: null }),
        coarseZone: check.text,
        idempotencyKey: sosIdemKey,
      });
      if (!mountedRef.current) return;
      if (!res.ok) {
        if (checkSessionRevoked(res.status, res.code)) return;
        setActionError(`${res.code}: ${res.message}`);
        return;
      }
      setSosIdemKey(makeSafetyIdemKey('sos'));
      setActionStatus('Urgent SOS alert recorded and dispatched to venue responders.');
      await loadAllSafetyData();
    } catch (err) {
      if (mountedRef.current) {
        setActionError(err instanceof Error ? err.message : 'Unable to send SOS.');
      }
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  // --- Immediate Responder SOS Ack (ZERO MFA!) ---
  const handleAckSos = async (sosId: string) => {
    setActionError(null);
    setActionStatus(null);
    if (!canUserAckSos(authUser?.role)) {
      setActionError('Workers cannot acknowledge their own SOS alerts.');
      return;
    }
    const rawNote = ackNotes[sosId] ?? 'Responder alerted and dispatched to venue gate.';
    const check = validateSafetyTextClient(rawNote, 3, 300);
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    setBusyKey(`sos-ack-${sosId}`);
    try {
      const res = await postSafetyMutation(`/api/v1/safety/sos/${encodeURIComponent(sosId)}/ack`, {
        reason: check.text,
      });
      if (!mountedRef.current) return;
      if (!res.ok) {
        if (checkSessionRevoked(res.status, res.code)) return;
        setActionError(`${res.code}: ${res.message}`);
        return;
      }
      setActionStatus('SOS acknowledged immediately (zero MFA wait).');
      await loadAllSafetyData();
    } catch (err) {
      if (mountedRef.current) {
        setActionError(err instanceof Error ? err.message : 'Unable to acknowledge SOS.');
      }
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  // --- Incident Create & Propose ---
  const handleCreateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionStatus(null);
    const trimmedRef = incRefInput.trim().toUpperCase();
    if (!MASKED_INCIDENT_REF_REGEX.test(trimmedRef)) {
      setActionError('Masked reference must match e.g. INC-A1B2C3 (2-4 letters, hyphen, 4-8 hex chars).');
      return;
    }
    const check = validateSafetyTextClient(incSummaryInput, 3, 300);
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    setBusyKey('inc-create');
    try {
      const res = await postSafetyMutation('/api/v1/safety/incidents', {
        ...(incBookingInput ? { bookingId: incBookingInput } : { bookingId: null }),
        refMasked: trimmedRef,
        category: incCatInput,
        summary: check.text,
        idempotencyKey: incIdemKey,
      });
      if (!mountedRef.current) return;
      if (!res.ok) {
        if (checkSessionRevoked(res.status, res.code)) return;
        setActionError(`${res.code}: ${res.message}`);
        return;
      }
      setIncRefInput(makeDefaultMaskedRef());
      setIncSummaryInput('');
      setIncIdemKey(makeSafetyIdemKey('inc'));
      setActionStatus(`Incident ${trimmedRef} reported.`);
      await loadAllSafetyData();
    } catch (err) {
      if (mountedRef.current) {
        setActionError(err instanceof Error ? err.message : 'Unable to report incident.');
      }
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  const handleProposeIncident = async (item: ClientSafetyIncidentItem) => {
    setActionError(null);
    setActionStatus(null);
    const check = validateSafetyTextClient(incDraftReasons[item.id] ?? '', 5, 300);
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    setBusyKey(`inc-propose-${item.id}`);
    try {
      const res = await postSafetyMutation(
        `/api/v1/safety/incidents/${encodeURIComponent(item.id)}/propose`,
        { expectedRowVersion: item.rowVersion, reason: check.text }
      );
      if (!mountedRef.current) return;
      if (!res.ok) {
        if (checkSessionRevoked(res.status, res.code)) return;
        setActionError(`${res.code}: ${res.message}`);
        return;
      }
      setActionStatus(`Proposal submitted for ${item.refMasked}; second admin required to close.`);
      await loadAllSafetyData();
    } catch (err) {
      if (mountedRef.current) {
        setActionError(err instanceof Error ? err.message : 'Unable to submit incident proposal.');
      }
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  // --- Worker Appeal Create & Propose ---
  const handleCreateAppeal = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionStatus(null);
    const check = validateSafetyTextClient(appealReasonInput, 5, 300);
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    setBusyKey('appeal-create');
    try {
      const res = await postSafetyMutation('/api/v1/safety/appeals', {
        ...(appealBookingInput ? { bookingId: appealBookingInput } : { bookingId: null }),
        appealKind: appealKindInput,
        reason: check.text,
      });
      if (!mountedRef.current) return;
      if (!res.ok) {
        if (checkSessionRevoked(res.status, res.code)) return;
        setActionError(`${res.code}: ${res.message}`);
        return;
      }
      setAppealReasonInput('');
      setActionStatus('Zero-fee fairness appeal submitted.');
      await loadAllSafetyData();
    } catch (err) {
      if (mountedRef.current) {
        setActionError(err instanceof Error ? err.message : 'Unable to submit appeal.');
      }
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  const handleProposeAppeal = async (item: ClientSafetyAppealItem) => {
    setActionError(null);
    setActionStatus(null);
    const check = validateSafetyTextClient(appealDraftReasons[item.id] ?? '', 5, 300);
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    setBusyKey(`appeal-propose-${item.id}`);
    try {
      const res = await postSafetyMutation(
        `/api/v1/safety/appeals/${encodeURIComponent(item.id)}/propose`,
        { expectedRowVersion: item.rowVersion, reason: check.text }
      );
      if (!mountedRef.current) return;
      if (!res.ok) {
        if (checkSessionRevoked(res.status, res.code)) return;
        setActionError(`${res.code}: ${res.message}`);
        return;
      }
      setActionStatus('Appeal review proposal logged; second admin required for ruling.');
      await loadAllSafetyData();
    } catch (err) {
      if (mountedRef.current) {
        setActionError(err instanceof Error ? err.message : 'Unable to submit appeal proposal.');
      }
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  // --- DPDP Consent & Request Create ---
  const handleSubmitDpdpConsent = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionStatus(null);
    const check = validateSafetyTextClient(dpdpPurposeInput, 2, 80);
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    setBusyKey('dpdp-consent');
    try {
      const granted = dpdpConsentTypeInput !== 'WITHDRAW';
      const res = await postSafetyMutation('/api/v1/safety/dpdp/consents', {
        purpose: check.text,
        granted,
        requestType: dpdpConsentTypeInput,
        locale: lang,
        policyVersion: SAFETY_POLICY_VERSION,
      });
      if (!mountedRef.current) return;
      if (!res.ok) {
        if (checkSessionRevoked(res.status, res.code)) return;
        setActionError(`${res.code}: ${res.message}`);
        return;
      }
      setActionStatus(`DPDP ${dpdpConsentTypeInput} consent entry recorded.`);
      await loadAllSafetyData();
    } catch (err) {
      if (mountedRef.current) {
        setActionError(err instanceof Error ? err.message : 'Unable to record consent.');
      }
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  const handleSubmitDpdpRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionStatus(null);
    const check = validateSafetyTextClient(dpdpReqReasonInput, 5, 250);
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    const trimmedRet = dpdpRetentionInput.trim();
    if (trimmedRet && !ISO_DATE_ONLY_REGEX.test(trimmedRet)) {
      setActionError('Retention date must be YYYY-MM-DD format.');
      return;
    }
    setBusyKey('dpdp-req-create');
    try {
      const res = await postSafetyMutation('/api/v1/safety/dpdp/requests', {
        requestKind: dpdpReqKindInput,
        reasonNote: check.text,
        legalHold: dpdpLegalHoldInput,
        statutoryRetentionUntil: trimmedRet || null,
      });
      if (!mountedRef.current) return;
      if (!res.ok) {
        if (checkSessionRevoked(res.status, res.code)) return;
        setActionError(`${res.code}: ${res.message}`);
        return;
      }
      setDpdpReqReasonInput('');
      setActionStatus(`DPDP ${dpdpReqKindInput} request queued.`);
      await loadAllSafetyData();
    } catch (err) {
      if (mountedRef.current) {
        setActionError(err instanceof Error ? err.message : 'Unable to submit DPDP request.');
      }
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  // --- Admin Terminal Decisions (Incident Close / Appeal Decide / DPDP Decide) ---
  const initiateIncidentClose = (item: ClientSafetyIncidentItem) => {
    setActionError(null);
    setMfaError(null);
    if (!item.pendingProposalEventId) {
      setActionError('Submit a closure proposal first before terminal close.');
      return;
    }
    const gate = canAdminDecideCase({
      role: authUser?.role,
      currentUserId: authUser?.sub,
      makerUserId: item.pendingProposerUserId,
      status: item.status,
    });
    if (!gate.allowed) {
      setActionError(
        gate.reason === 'MAKER_CHECKER_LOCK'
          ? copy.makerCheckerLockHint
          : 'This incident cannot be decided in its current state.'
      );
      return;
    }
    const check = validateSafetyTextClient(incDraftReasons[item.id] ?? '', 5, 300);
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    setPendingMfa({
      kind: 'INCIDENT_DECIDE',
      id: item.id,
      path: `/api/v1/safety/incidents/${encodeURIComponent(item.id)}/decide`,
      label: `Close Incident ${item.refMasked}`,
      body: {
        decision: 'CLOSED',
        expectedRowVersion: item.rowVersion,
        proposalEventId: item.pendingProposalEventId,
        reason: check.text,
      },
    });
  };

  const initiateAppealDecision = (item: ClientSafetyAppealItem, decision: AppealDecision) => {
    setActionError(null);
    setMfaError(null);
    if (!item.pendingProposalEventId) {
      setActionError('Submit a review proposal first before recording an appeal ruling.');
      return;
    }
    const gate = canAdminDecideCase({
      role: authUser?.role,
      currentUserId: authUser?.sub,
      makerUserId: item.pendingProposerUserId,
      status: item.status,
    });
    if (!gate.allowed) {
      setActionError(
        gate.reason === 'MAKER_CHECKER_LOCK'
          ? copy.makerCheckerLockHint
          : 'This appeal cannot be decided in its current state.'
      );
      return;
    }
    const check = validateSafetyTextClient(appealDraftReasons[item.id] ?? '', 5, 300);
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    setPendingMfa({
      kind: 'APPEAL_DECIDE',
      id: item.id,
      path: `/api/v1/safety/appeals/${encodeURIComponent(item.id)}/decide`,
      label: `${decision} ${item.appealKind} Appeal`,
      body: {
        decision,
        expectedRowVersion: item.rowVersion,
        proposalEventId: item.pendingProposalEventId,
        reason: check.text,
      },
    });
  };

  const initiateDpdpDecision = async (reqItem: ClientDpdpRequestItem) => {
    setActionError(null);
    setMfaError(null);
    const gate = canAdminDecideCase({
      role: authUser?.role,
      currentUserId: authUser?.sub,
      makerUserId: reqItem.requesterUserId,
      status: reqItem.status,
    });
    if (!gate.allowed) {
      setActionError(
        gate.reason === 'MAKER_CHECKER_LOCK'
          ? copy.makerCheckerLockHint
          : 'DPDP request is already closed or requires ADMIN role.'
      );
      return;
    }
    const draft = dpdpDecisionDrafts[reqItem.id] ?? {
      status: 'VERIFIED' as DpdpDecisionStatus,
      legalHold: reqItem.legalHold,
      statutoryRetentionUntil: reqItem.statutoryRetentionUntil ?? '',
      summary: '',
    };
    const check = validateSafetyTextClient(draft.summary, 5, 250);
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    const trimmedRet = draft.statutoryRetentionUntil.trim();
    if (trimmedRet && !ISO_DATE_ONLY_REGEX.test(trimmedRet)) {
      setActionError('Retention date must be YYYY-MM-DD format.');
      return;
    }
    const body = {
      expectedRowVersion: reqItem.rowVersion,
      status: draft.status,
      legalHold: draft.legalHold,
      statutoryRetentionUntil: trimmedRet || null,
      summary: check.text,
    };
    const path = `/api/v1/safety/dpdp/requests/${encodeURIComponent(reqItem.id)}/decide`;

    if (isTerminalDpdpStatus(draft.status)) {
      setPendingMfa({
        kind: 'DPDP_DECIDE',
        id: reqItem.id,
        path,
        label: `DPDP ${reqItem.requestKind} -> ${draft.status}`,
        body,
      });
      return;
    }

    setBusyKey(`dpdp-decide-${reqItem.id}`);
    try {
      const res = await postSafetyMutation(path, body, null);
      if (!mountedRef.current) return;
      if (!res.ok) {
        if (checkSessionRevoked(res.status, res.code)) return;
        setActionError(`${res.code}: ${res.message}`);
        return;
      }
      setActionStatus(`DPDP request updated to ${draft.status}.`);
      await loadAllSafetyData();
    } catch (err) {
      if (mountedRef.current) {
        setActionError(err instanceof Error ? err.message : 'Unable to record DPDP decision.');
      }
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  const handleConfirmMfaDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingMfa) return;
    setMfaBusy(true);
    setMfaError(null);
    setActionError(null);

    try {
      let stepUpToken = mfaManualToken.trim();
      if (!stepUpToken && mfaTotpCode.trim()) {
        const verifyRes = await fetch('/api/v1/auth/mfa/verify', {
          method: 'POST',
          credentials: 'include',
          headers: buildCookieRequestHeaders({
            method: 'POST',
            includeCsrf: true,
            hasJsonBody: true,
          }),
          body: JSON.stringify({ code: mfaTotpCode.trim() }),
        });
        if (!mountedRef.current) return;
        const verifyJson: unknown = await verifyRes.json().catch(() => null);
        if (!mountedRef.current) return;
        if (!verifyRes.ok) {
          const err = readSafetyServerError(verifyJson, verifyRes.status);
          if (checkSessionRevoked(verifyRes.status, err.code)) return;
          setMfaError(`${err.code}: ${err.message}`);
          return;
        }
        const verifiedParsed = validateMfaVerifyResponse(verifyJson);
        if (!verifiedParsed.ok) {
          setMfaError(verifiedParsed.reason);
          return;
        }
      }

      if (!stepUpToken) {
        const stepUpRes = await fetch('/api/v1/auth/mfa/step-up', {
          method: 'POST',
          credentials: 'include',
          headers: buildCookieRequestHeaders({
            method: 'POST',
            includeCsrf: true,
            hasJsonBody: true,
          }),
          body: JSON.stringify({
            action: SAFETY_STEP_UP_ACTION,
            method: 'POST',
            path: pendingMfa.path,
            targetId: pendingMfa.id.toLowerCase(),
            body: pendingMfa.body,
          }),
        });
        if (!mountedRef.current) return;
        const stepUpJson: unknown = await stepUpRes.json().catch(() => null);
        if (!mountedRef.current) return;
        if (!stepUpRes.ok) {
          const err = readSafetyServerError(stepUpJson, stepUpRes.status);
          if (checkSessionRevoked(stepUpRes.status, err.code)) return;
          if (err.code === 'MFA_NOT_ENROLLED') {
            const directRes = await postSafetyMutation(pendingMfa.path, pendingMfa.body, null);
            if (!mountedRef.current) return;
            if (directRes.ok) {
              setPendingMfa(null);
              setMfaTotpCode('');
              setMfaManualToken('');
              setActionStatus(`${pendingMfa.label} committed.`);
              await loadAllSafetyData();
              return;
            }
            if (checkSessionRevoked(directRes.status, directRes.code)) return;
            setMfaError(`${directRes.code}: ${directRes.message}`);
            return;
          }
          setMfaError(`${err.code}: ${err.message}`);
          return;
        }
        const parsedStepUp = validateMfaStepUpResponse(stepUpJson);
        if (!parsedStepUp.ok) {
          setMfaError(parsedStepUp.reason);
          return;
        }
        stepUpToken = parsedStepUp.value.stepUpToken;
      }

      const finalRes = await postSafetyMutation(pendingMfa.path, pendingMfa.body, stepUpToken);
      if (!mountedRef.current) return;
      if (!finalRes.ok) {
        if (checkSessionRevoked(finalRes.status, finalRes.code)) return;
        setMfaError(`${finalRes.code}: ${finalRes.message}`);
        return;
      }

      setPendingMfa(null);
      setMfaTotpCode('');
      setMfaManualToken('');
      setActionStatus(`${pendingMfa.label} verified with 5-min MFA step-up.`);
      await loadAllSafetyData();
    } catch (err) {
      if (mountedRef.current) {
        setMfaError(err instanceof Error ? err.message : 'Unable to commit MFA decision.');
      }
    } finally {
      if (mountedRef.current) setMfaBusy(false);
    }
  };

  const syncState = deriveSafetyConnectionState({
    authenticated: isAuthenticated,
    hasLive,
    loadError: Boolean(loadError),
    staleError: Boolean(staleError),
  });

  const filteredAppeals = useMemo(() => {
    if (appealFilter === 'OPEN') {
      return appeals.filter((a) => a.status === 'SUBMITTED' || a.status === 'UNDER_REVIEW');
    }
    if (appealFilter === 'RESOLVED') {
      return appeals.filter((a) => a.status === 'UPHELD' || a.status === 'DISMISSED');
    }
    return appeals;
  }, [appeals, appealFilter]);

  if (!authUser || !isAuthenticated) {
    return (
      <SurfaceCard elevation={1} padding="md" className="space-y-2" data-testid="safety-unauthenticated">
        <h2 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.title}</h2>
        <p className="text-xs text-[var(--ao-muted)]">
          Sign in with an active workspace session to access Safety, SOS, Appeals, and DPDP controls.
        </p>
      </SurfaceCard>
    );
  }

  return (
    <div className="space-y-5 min-w-0" data-testid="safety-sos-incidents-panel">
      {/* Header & Section Tabs */}
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 id={titleId} className="ao-editorial-h1 text-xl text-[var(--ao-ink)]">
                {copy.title}
              </h2>
              <StatusPill
                tone={syncState.tone}
                label={
                  syncState.phase === 'LIVE'
                    ? copy.syncLive
                    : syncState.phase === 'STALE'
                      ? copy.syncStale
                      : syncState.phase === 'UNAVAILABLE'
                        ? copy.syncUnavailable
                        : copy.syncInitial
                }
                mono
              />
              <StatusPill tone="success" label={copy.zeroFeePill} showDot={false} />
              <StatusPill tone="petrol" label={copy.noPiiPill} showDot={false} />
            </div>
            <p className="text-xs text-[var(--ao-muted)]">{copy.subtitle}</p>
          </div>
          <Button
            type="button"
            variant="secondary"
            disabled={loading}
            onClick={() => void loadAllSafetyData()}
            leftIcon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />}
            className="min-h-11 text-xs shrink-0"
            data-testid="safety-refresh-btn"
          >
            {copy.refreshBtn}
          </Button>
        </div>

        <div
          role="tablist"
          aria-label={copy.title}
          className="flex flex-wrap items-center gap-2 border-t border-[var(--ao-border)] pt-3"
        >
          {availableSections.map((section) => {
            const active = activeSection === section;
            const badge =
              section === 'sos' && summary && summary.unackedSos > 0
                ? ` (${summary.unackedSos})`
                : section === 'incidents' && summary && summary.openIncidents > 0
                  ? ` (${summary.openIncidents})`
                  : section === 'appeals' && summary && summary.openAppeals > 0
                    ? ` (${summary.openAppeals})`
                    : section === 'dpdp' && summary && summary.pendingDpdpRequests > 0
                      ? ` (${summary.pendingDpdpRequests})`
                      : '';
            return (
              <button
                key={section}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`safety-tab-${section}`}
                onClick={() => setActiveSection(section)}
                className={`ao-focus min-h-11 px-3.5 py-2 text-xs font-semibold rounded-[var(--ao-radius-md)] border transition-colors ${
                  active
                    ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                    : 'bg-[var(--ao-tonal-soft)] text-[var(--ao-ink-soft)] border-[var(--ao-border-strong)] hover:bg-[var(--ao-hover-tint)]'
                }`}
              >
                {copy.tabs[section]}
                {badge}
              </button>
            );
          })}
        </div>
      </SurfaceCard>

      {/* Honest Feedback Banners */}
      {loadError && (
        <div
          role="alert"
          data-testid="safety-load-error"
          className="rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-4 py-3 text-xs text-[var(--ao-danger-fg)] flex flex-wrap items-center justify-between gap-2"
        >
          <span>{loadError}</span>
          <Button type="button" variant="secondary" onClick={() => void loadAllSafetyData()} className="min-h-11 text-xs">
            Retry
          </Button>
        </div>
      )}

      {staleError && (
        <div
          role="status"
          aria-live="polite"
          data-testid="safety-stale-banner"
          className="rounded-[var(--ao-radius-md)] border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] px-4 py-2.5 text-xs text-[var(--ao-warn-fg)]"
        >
          {staleError}
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          data-testid="safety-action-error"
          className="rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-4 py-3 text-xs text-[var(--ao-danger-fg)]"
        >
          {actionError}
        </div>
      )}

      {actionStatus && (
        <div
          role="status"
          aria-live="polite"
          data-testid="safety-action-status"
          className="rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] px-4 py-3 text-xs text-[var(--ao-success-fg)]"
        >
          {actionStatus}
        </div>
      )}

      {/* Pending 5-min MFA Step-Up Drawer */}
      {pendingMfa && (
        <SurfaceCard
          elevation={2}
          padding="md"
          data-testid="safety-mfa-drawer"
          className="border-[var(--ao-brass-border)] bg-[var(--ao-brass-tint)] space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[var(--ao-brass)] shrink-0" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
                  {copy.mfaPromptTitle}: {pendingMfa.label}
                </h3>
              </div>
              <p className="text-xs text-[var(--ao-muted)]">{copy.mfaPromptDesc}</p>
            </div>
            {onOpenMfaSettings && (
              <Button
                type="button"
                variant="secondary"
                onClick={onOpenMfaSettings}
                className="min-h-11 text-xs"
              >
                Open MFA Settings
              </Button>
            )}
          </div>
          {mfaError && (
            <p role="alert" className="text-xs text-[var(--ao-danger-fg)] font-medium">
              {mfaError}
            </p>
          )}
          <form onSubmit={(e) => void handleConfirmMfaDecision(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor={mfaTotpId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                6-digit TOTP Code (optional if already verified)
              </label>
              <input
                id={mfaTotpId}
                type="text"
                inputMode="numeric"
                value={mfaTotpCode}
                onChange={(e) => setMfaTotpCode(e.target.value)}
                placeholder="123456"
                className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor={mfaManualTokenId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                Or paste existing X-MFA-Step-Up grant
              </label>
              <input
                id={mfaManualTokenId}
                type="password"
                value={mfaManualToken}
                onChange={(e) => setMfaManualToken(e.target.value)}
                placeholder="Optional existing step-up token"
                className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
              />
            </div>
            <div className="sm:col-span-2 flex flex-wrap items-center gap-2">
              <Button type="submit" variant="primary" disabled={mfaBusy} className="min-h-11 text-xs">
                {mfaBusy ? 'Verifying…' : copy.mfaVerifyAndCommitBtn}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={mfaBusy}
                onClick={() => {
                  setPendingMfa(null);
                  setMfaError(null);
                }}
                className="min-h-11 text-xs"
              >
                {copy.mfaCancelBtn}
              </Button>
            </div>
          </form>
        </SurfaceCard>
      )}

      {/* SECTION: OVERVIEW & M3 ZONE BANDS */}
      {activeSection === 'summary' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <SurfaceCard elevation={1} padding="sm" className="space-y-1">
              <p className="text-[11px] font-medium text-[var(--ao-muted)]">Unacked SOS Alerts</p>
              <p className="text-2xl font-bold ao-tabular text-[var(--ao-ink)]">
                {summary ? summary.unackedSos : '—'}
              </p>
              <p className="text-[11px] text-[var(--ao-muted)]">
                Total SOS: {summary ? summary.totalSos : '—'} · Acked: {summary ? summary.ackedSos : '—'}
              </p>
            </SurfaceCard>
            <SurfaceCard elevation={1} padding="sm" className="space-y-1">
              <p className="text-[11px] font-medium text-[var(--ao-muted)]">Open Incidents</p>
              <p className="text-2xl font-bold ao-tabular text-[var(--ao-ink)]">
                {summary ? summary.openIncidents : '—'}
              </p>
              <p className="text-[11px] text-[var(--ao-muted)]">
                Review: {summary ? summary.underReviewIncidents : '—'} · Closed: {summary ? summary.closedIncidents : '—'}
              </p>
            </SurfaceCard>
            <SurfaceCard elevation={1} padding="sm" className="space-y-1">
              <p className="text-[11px] font-medium text-[var(--ao-muted)]">Open Appeals</p>
              <p className="text-2xl font-bold ao-tabular text-[var(--ao-ink)]">
                {authUser.role === 'BUYER' || authUser.role === 'AGENCY'
                  ? 'N/A'
                  : summary
                    ? summary.openAppeals
                    : '—'}
              </p>
              <p className="text-[11px] text-[var(--ao-muted)]">
                {authUser.role === 'BUYER' || authUser.role === 'AGENCY'
                  ? 'Worker & Admin private fairness channel'
                  : '₹0 worker fee appeal queue'}
              </p>
            </SurfaceCard>
            <SurfaceCard elevation={1} padding="sm" className="space-y-1">
              <p className="text-[11px] font-medium text-[var(--ao-muted)]">Pending DPDP Requests</p>
              <p className="text-2xl font-bold ao-tabular text-[var(--ao-ink)]">
                {summary ? summary.pendingDpdpRequests : '—'}
              </p>
              <p className="text-[11px] text-[var(--ao-muted)]">
                {summary?.poshAcknowledged === true
                  ? 'POSH Charter: Acknowledged'
                  : summary?.poshAcknowledged === false
                    ? 'POSH Charter: Pending'
                    : 'Privacy & statutory compliance'}
              </p>
            </SurfaceCard>
          </div>

          {authUser.role !== 'WORKER' && (
            <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="safety-zone-bands-card">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
                    M3 k&gt;=5 Coarse Zone Supply Density
                  </h3>
                  <p className="text-xs text-[var(--ao-muted)]">
                    Strict coarse bands (&lt;5, 5-9, 10-14, 15+, UNKNOWN). Exact worker headcounts and GPS are never exposed; Unknown is not zero.
                  </p>
                </div>
                <StatusPill tone="petrol" label={`Min k = ${summary?.minK ?? 5}`} mono showDot={false} />
              </div>
              {!summary || summary.zoneSupplyBands.length === 0 ? (
                <p className="text-xs text-[var(--ao-muted)]">
                  No active venue geofence zones configured yet for this tenant.
                </p>
              ) : (
                <div className="overflow-x-auto min-w-0">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[var(--ao-border)] text-[var(--ao-muted)]">
                        <th className="py-2 pr-3 font-medium">Zone Code</th>
                        <th className="py-2 pr-3 font-medium">M3 Supply Band</th>
                        <th className="py-2 font-medium">Privacy Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--ao-border)]">
                      {summary.zoneSupplyBands.map((zb) => {
                        const fmt = formatSafetyZoneBand(zb);
                        return (
                          <tr key={zb.zoneCode}>
                            <td className="py-2 pr-3 font-mono font-semibold text-[var(--ao-ink)]">{fmt.zoneCode}</td>
                            <td className="py-2 pr-3">
                              <StatusPill tone={fmt.tone} label={fmt.label} mono showDot={false} />
                            </td>
                            <td className="py-2 text-[var(--ao-muted)]">
                              {fmt.suppressionNote ?? 'K-anonymity band verified'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </SurfaceCard>
          )}
        </div>
      )}

      {/* SECTION: SOS ALERTS */}
      {activeSection === 'sos' && (
        <div className="space-y-4">
          {authUser.role === 'WORKER' && (
            <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="worker-sos-form-card">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 text-[var(--ao-danger-fg)] shrink-0" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.sosTriggerTitle}</h3>
                </div>
                <StatusPill tone="danger" label="Immediate Dispatch" showDot={false} />
              </div>
              <form onSubmit={(e) => void handleTriggerSos(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor={sosZoneId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                    {copy.sosZoneLabel}
                  </label>
                  <input
                    id={sosZoneId}
                    type="text"
                    required
                    value={sosZoneInput}
                    onChange={(e) => setSosZoneInput(e.target.value)}
                    placeholder="e.g. North Banquet Gate"
                    className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor={sosBookingId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                    Shift Booking (optional)
                  </label>
                  <select
                    id={sosBookingId}
                    value={sosBookingInput}
                    onChange={(e) => setSosBookingInput(e.target.value)}
                    className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  >
                    <option value="">General Venue SOS</option>
                    {bookings.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title} ({b.status})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={busyKey === 'sos-create'}
                    className="min-h-11 text-xs"
                    data-testid="sos-trigger-submit"
                  >
                    {busyKey === 'sos-create' ? 'Sending SOS…' : copy.sosSubmitBtn}
                  </Button>
                </div>
              </form>
            </SurfaceCard>
          )}

          <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="sos-events-list">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Live SOS Alerts</h3>
              <StatusPill tone="success" label={copy.sosImmediateBadge} showDot={false} />
            </div>
            {sosEvents.length === 0 ? (
              <p className="text-xs text-[var(--ao-muted)]">No SOS alerts triggered in this scope.</p>
            ) : (
              <div className="space-y-3">
                {sosEvents.map((sos) => (
                  <div
                    key={sos.id}
                    className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="font-semibold text-[var(--ao-ink)]">Zone: {sos.coarseZone}</span>
                        <StatusPill
                          tone={sos.acknowledged ? 'success' : 'danger'}
                          label={sos.acknowledged ? `ACKED (${sos.ackCount})` : sos.status}
                          mono
                        />
                      </div>
                      <span className="font-mono text-[11px] text-[var(--ao-muted)]">
                        {sos.createdAt.slice(0, 19).replace('T', ' ')}
                      </span>
                    </div>
                    {sos.ackReason && (
                      <p className="text-[11px] text-[var(--ao-success-fg)]">
                        Latest Ack: {sos.ackReason}
                      </p>
                    )}
                    {canUserAckSos(authUser.role) && (
                      <div className="flex flex-col sm:flex-row gap-2 pt-1">
                        <input
                          type="text"
                          aria-label={`SOS acknowledgement note for ${sos.coarseZone}`}
                          value={ackNotes[sos.id] ?? ''}
                          onChange={(e) =>
                            setAckNotes((prev) => ({ ...prev, [sos.id]: e.target.value }))
                          }
                          placeholder={copy.sosAckNotePlaceholder}
                          className="ao-focus flex-1 min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                        />
                        <Button
                          type="button"
                          variant="primary"
                          disabled={busyKey === `sos-ack-${sos.id}`}
                          onClick={() => void handleAckSos(sos.id)}
                          data-testid={`sos-ack-btn-${sos.id}`}
                          className="min-h-11 text-xs shrink-0"
                        >
                          {busyKey === `sos-ack-${sos.id}` ? 'Acknowledging…' : copy.sosAckBtn}
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
                {sosCursor && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busyKey === 'more-sos'}
                    onClick={() => void loadMoreResource('sos')}
                    className="min-h-11 text-xs"
                  >
                    Load More SOS Alerts
                  </Button>
                )}
              </div>
            )}
          </SurfaceCard>
        </div>
      )}

      {/* SECTION: INCIDENTS */}
      {activeSection === 'incidents' && (
        <div className="space-y-4">
          <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="incident-create-card">
            <div className="flex items-center gap-2">
              <FileWarning className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.incidentCreateTitle}</h3>
            </div>
            <form onSubmit={(e) => void handleCreateIncident(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label htmlFor={incRefId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                  {copy.incidentRefLabel}
                </label>
                <input
                  id={incRefId}
                  type="text"
                  required
                  value={incRefInput}
                  onChange={(e) => setIncRefInput(e.target.value.toUpperCase())}
                  className="ao-focus w-full min-h-11 px-3 text-xs font-mono border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor={incCatId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                  {copy.incidentCategoryLabel}
                </label>
                <select
                  id={incCatId}
                  value={incCatInput}
                  onChange={(e) => setIncCatInput(e.target.value as IncidentCategory)}
                  className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                >
                  {INCIDENT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor={incBookId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                  Shift Booking (optional)
                </label>
                <select
                  id={incBookId}
                  value={incBookingInput}
                  onChange={(e) => setIncBookingInput(e.target.value)}
                  className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                >
                  <option value="">General Venue Incident</option>
                  {bookings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-3 space-y-1">
                <label htmlFor={incSummaryId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                  {copy.incidentSummaryLabel}
                </label>
                <input
                  id={incSummaryId}
                  type="text"
                  required
                  value={incSummaryInput}
                  onChange={(e) => setIncSummaryInput(e.target.value)}
                  placeholder="e.g. Service corridor floor spill cleared; zero injury reported."
                  className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                />
              </div>
              <div className="sm:col-span-3">
                <Button
                  type="submit"
                  variant="primary"
                  disabled={busyKey === 'inc-create'}
                  className="min-h-11 text-xs"
                  data-testid="incident-submit-btn"
                >
                  {busyKey === 'inc-create' ? 'Reporting…' : copy.incidentSubmitBtn}
                </Button>
              </div>
            </form>
          </SurfaceCard>

          <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="incident-list-card">
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Incident Register</h3>
            {incidents.length === 0 ? (
              <p className="text-xs text-[var(--ao-muted)]">No incidents recorded in this scope.</p>
            ) : (
              <div className="space-y-3">
                {incidents.map((inc) => {
                  const decisionGate = canAdminDecideCase({
                    role: authUser.role,
                    currentUserId: authUser.sub,
                    makerUserId: inc.pendingProposerUserId,
                    status: inc.status,
                  });
                  const tone: StatusPillTone =
                    inc.status === 'CLOSED'
                      ? 'success'
                      : inc.status === 'UNDER_REVIEW'
                        ? 'warn'
                        : 'danger';
                  return (
                    <div
                      key={inc.id}
                      className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-[var(--ao-ink)]">{inc.refMasked}</span>
                          <StatusPill tone="neutral" label={inc.category} mono showDot={false} />
                          <StatusPill tone={tone} label={inc.status} mono />
                          <span className="font-mono text-[11px] text-[var(--ao-muted)]">v{inc.rowVersion}</span>
                        </div>
                        <span className="font-mono text-[11px] text-[var(--ao-muted)]">
                          {inc.createdAt.slice(0, 10)}
                        </span>
                      </div>
                      <p className="text-[var(--ao-ink-soft)]">{inc.summary}</p>
                      {authUser.role === 'ADMIN' && inc.status !== 'CLOSED' && (
                        <div className="space-y-2 pt-2 border-t border-[var(--ao-border)]">
                          <input
                            type="text"
                            aria-label={`Review reason for ${inc.refMasked}`}
                            value={incDraftReasons[inc.id] ?? ''}
                            onChange={(e) =>
                              setIncDraftReasons((prev) => ({ ...prev, [inc.id]: e.target.value }))
                            }
                            placeholder="Review or closure reason (5–300 safe chars)"
                            className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                          />
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              type="button"
                              variant="secondary"
                              disabled={busyKey === `inc-propose-${inc.id}`}
                              onClick={() => void handleProposeIncident(inc)}
                              className="min-h-11 text-xs"
                            >
                              {copy.proposeBtn}
                            </Button>
                            {inc.pendingProposalEventId && (
                              <Button
                                type="button"
                                variant="primary"
                                disabled={!decisionGate.allowed}
                                title={
                                  decisionGate.reason === 'MAKER_CHECKER_LOCK'
                                    ? copy.makerCheckerLockHint
                                    : undefined
                                }
                                onClick={() => initiateIncidentClose(inc)}
                                className="min-h-11 text-xs"
                              >
                                {copy.closeIncidentBtn}
                              </Button>
                            )}
                            {inc.pendingProposalEventId && decisionGate.reason === 'MAKER_CHECKER_LOCK' && (
                              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ao-warn-fg)]">
                                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                                {copy.makerCheckerLockHint}
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                {incidentsCursor && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busyKey === 'more-incidents'}
                    onClick={() => void loadMoreResource('incidents')}
                    className="min-h-11 text-xs"
                  >
                    Load More Incidents
                  </Button>
                )}
              </div>
            )}
          </SurfaceCard>
        </div>
      )}

      {/* SECTION: WORKER APPEALS (WORKER & ADMIN ONLY — ZERO 403 FOR BUYER/AGENCY) */}
      {activeSection === 'appeals' && (authUser.role === 'WORKER' || authUser.role === 'ADMIN') && (
        <div className="space-y-4">
          {authUser.role === 'WORKER' && (
            <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="worker-appeal-form-card">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Scale className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.appealCreateTitle}</h3>
                </div>
                <StatusPill tone="success" label="₹0 Fee Forever" showDot={false} />
              </div>
              <form onSubmit={(e) => void handleCreateAppeal(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor={appealKindId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                    {copy.appealKindLabel}
                  </label>
                  <select
                    id={appealKindId}
                    value={appealKindInput}
                    onChange={(e) => setAppealKindInput(e.target.value as AppealKind)}
                    className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  >
                    {APPEAL_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor={appealBookId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                    Shift Booking (optional)
                  </label>
                  <select
                    id={appealBookId}
                    value={appealBookingInput}
                    onChange={(e) => setAppealBookingInput(e.target.value)}
                    className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  >
                    <option value="">General Shift Appeal</option>
                    {bookings.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label htmlFor={appealReasonId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                    {copy.appealReasonLabel}
                  </label>
                  <input
                    id={appealReasonId}
                    type="text"
                    required
                    value={appealReasonInput}
                    onChange={(e) => setAppealReasonInput(e.target.value)}
                    placeholder="e.g. Gate scan queued during lobby network drop; check-in verified by duty lead."
                    className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={busyKey === 'appeal-create'}
                    className="min-h-11 text-xs"
                    data-testid="appeal-submit-btn"
                  >
                    {busyKey === 'appeal-create' ? 'Submitting…' : copy.appealSubmitBtn}
                  </Button>
                </div>
              </form>
            </SurfaceCard>
          )}

          <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="worker-appeals-list">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Worker Fairness Appeals</h3>
              <div className="flex flex-wrap items-center gap-1.5">
                {(['ALL', 'OPEN', 'RESOLVED'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setAppealFilter(f)}
                    aria-pressed={appealFilter === f}
                    className={`ao-focus min-h-11 px-3 text-xs font-medium rounded-[var(--ao-radius-md)] border ${
                      appealFilter === f
                        ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                        : 'bg-[var(--ao-tonal-soft)] text-[var(--ao-ink-soft)] border-[var(--ao-border-strong)]'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            {filteredAppeals.length === 0 ? (
              <p className="text-xs text-[var(--ao-muted)]">No worker appeals match this filter.</p>
            ) : (
              <div className="space-y-3">
                {filteredAppeals.map((ap) => {
                  const decisionGate = canAdminDecideCase({
                    role: authUser.role,
                    currentUserId: authUser.sub,
                    makerUserId: ap.pendingProposerUserId,
                    status: ap.status,
                  });
                  const tone: StatusPillTone =
                    ap.status === 'UPHELD'
                      ? 'success'
                      : ap.status === 'DISMISSED'
                        ? 'neutral'
                        : ap.status === 'UNDER_REVIEW'
                          ? 'warn'
                          : 'petrol';
                  return (
                    <div
                      key={ap.id}
                      className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusPill tone="brass" label={ap.appealKind} mono showDot={false} />
                          <StatusPill tone={tone} label={ap.status} mono />
                          <span className="font-mono text-[11px] text-[var(--ao-muted)]">v{ap.rowVersion}</span>
                        </div>
                        <span className="font-mono text-[11px] text-[var(--ao-muted)]">
                          {ap.createdAt.slice(0, 10)}
                        </span>
                      </div>
                      <p className="text-[var(--ao-ink-soft)]">{ap.reason}</p>
                      {ap.resolutionNote && (
                        <p className="text-[11px] text-[var(--ao-petrol)]">Outcome: {ap.resolutionNote}</p>
                      )}
                      {authUser.role === 'ADMIN' &&
                        ap.status !== 'UPHELD' &&
                        ap.status !== 'DISMISSED' && (
                          <div className="space-y-2 pt-2 border-t border-[var(--ao-border)]">
                            <input
                              type="text"
                              aria-label={`Appeal decision reason for ${ap.id}`}
                              value={appealDraftReasons[ap.id] ?? ''}
                              onChange={(e) =>
                                setAppealDraftReasons((prev) => ({
                                  ...prev,
                                  [ap.id]: e.target.value,
                                }))
                              }
                              placeholder="Review or ruling note (5–300 safe chars)"
                              className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                            />
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                type="button"
                                variant="secondary"
                                disabled={busyKey === `appeal-propose-${ap.id}`}
                                onClick={() => void handleProposeAppeal(ap)}
                                className="min-h-11 text-xs"
                              >
                                {copy.proposeBtn}
                              </Button>
                              {ap.pendingProposalEventId && (
                                <>
                                  <Button
                                    type="button"
                                    variant="primary"
                                    disabled={!decisionGate.allowed}
                                    onClick={() => initiateAppealDecision(ap, 'UPHELD')}
                                    className="min-h-11 text-xs"
                                  >
                                    {copy.upholdBtn}
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    disabled={!decisionGate.allowed}
                                    onClick={() => initiateAppealDecision(ap, 'DISMISSED')}
                                    className="min-h-11 text-xs"
                                  >
                                    {copy.dismissBtn}
                                  </Button>
                                </>
                              )}
                              {ap.pendingProposalEventId &&
                                decisionGate.reason === 'MAKER_CHECKER_LOCK' && (
                                  <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ao-warn-fg)]">
                                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                                    {copy.makerCheckerLockHint}
                                  </span>
                                )}
                            </div>
                          </div>
                        )}
                    </div>
                  );
                })}
                {appealsCursor && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busyKey === 'more-appeals'}
                    onClick={() => void loadMoreResource('appeals')}
                    className="min-h-11 text-xs"
                  >
                    Load More Appeals
                  </Button>
                )}
              </div>
            )}
          </SurfaceCard>
        </div>
      )}

      {/* SECTION: DPDP PRIVACY & REQUESTS */}
      {activeSection === 'dpdp' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="dpdp-consent-card">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.dpdpConsentTitle}</h3>
              </div>
              <form onSubmit={(e) => void handleSubmitDpdpConsent(e)} className="space-y-3">
                <div className="space-y-1">
                  <label htmlFor={dpdpPurposeId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                    Processing Purpose
                  </label>
                  <input
                    id={dpdpPurposeId}
                    type="text"
                    required
                    value={dpdpPurposeInput}
                    onChange={(e) => setDpdpPurposeInput(e.target.value)}
                    className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor={dpdpConsentTypeId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                    Action Type ({SAFETY_POLICY_VERSION})
                  </label>
                  <select
                    id={dpdpConsentTypeId}
                    value={dpdpConsentTypeInput}
                    onChange={(e) => setDpdpConsentTypeInput(e.target.value as DpdpConsentRequestType)}
                    className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  >
                    <option value="CONSENT">CONSENT (Grant)</option>
                    <option value="WITHDRAW">WITHDRAW (Revoke)</option>
                    <option value="EXPORT">EXPORT (Consent Copy)</option>
                  </select>
                </div>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={busyKey === 'dpdp-consent'}
                  className="min-h-11 text-xs"
                  data-testid="dpdp-consent-submit"
                >
                  {busyKey === 'dpdp-consent' ? 'Saving…' : copy.dpdpSubmitConsentBtn}
                </Button>
              </form>
            </SurfaceCard>

            <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="dpdp-request-card">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.dpdpRequestTitle}</h3>
              </div>
              <form onSubmit={(e) => void handleSubmitDpdpRequest(e)} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor={dpdpReqKindId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                      Request Kind
                    </label>
                    <select
                      id={dpdpReqKindId}
                      value={dpdpReqKindInput}
                      onChange={(e) => setDpdpReqKindInput(e.target.value as DpdpRequestKind)}
                      className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                    >
                      <option value="EXPORT">DATA EXPORT</option>
                      <option value="ERASURE">ERASURE REQUEST</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label htmlFor={dpdpRetentionId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                      Statutory Retention Until (optional)
                    </label>
                    <input
                      id={dpdpRetentionId}
                      type="date"
                      value={dpdpRetentionInput}
                      onChange={(e) => setDpdpRetentionInput(e.target.value)}
                      className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <label htmlFor={dpdpReqReasonId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                    Reason Note (5–250 safe chars, zero PII/GPS)
                  </label>
                  <input
                    id={dpdpReqReasonId}
                    type="text"
                    required
                    value={dpdpReqReasonInput}
                    onChange={(e) => setDpdpReqReasonInput(e.target.value)}
                    placeholder="e.g. Requesting summary of stored shift consent logs."
                    className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  />
                </div>
                <label className="inline-flex items-center gap-2 min-h-11 text-xs text-[var(--ao-ink-soft)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={dpdpLegalHoldInput}
                    onChange={(e) => setDpdpLegalHoldInput(e.target.checked)}
                    className="h-4 w-4"
                  />
                  <span>Flag active statutory legal hold (blocks erasure completion)</span>
                </label>
                <div>
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={busyKey === 'dpdp-req-create'}
                    className="min-h-11 text-xs"
                    data-testid="dpdp-request-submit"
                  >
                    {busyKey === 'dpdp-req-create' ? 'Submitting…' : copy.dpdpSubmitRequestBtn}
                  </Button>
                </div>
              </form>
            </SurfaceCard>
          </div>

          <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="dpdp-history-card">
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
              Privacy Requests ({dpdpRequests.length}) &amp; Consents ({consents.length})
            </h3>
            {dpdpRequests.length === 0 ? (
              <p className="text-xs text-[var(--ao-muted)]">No DPDP export or erasure requests submitted yet.</p>
            ) : (
              <div className="space-y-3">
                {dpdpRequests.map((reqItem) => {
                  const decisionGate = canAdminDecideCase({
                    role: authUser.role,
                    currentUserId: authUser.sub,
                    makerUserId: reqItem.requesterUserId,
                    status: reqItem.status,
                  });
                  const draft = dpdpDecisionDrafts[reqItem.id] ?? {
                    status: 'VERIFIED' as DpdpDecisionStatus,
                    legalHold: reqItem.legalHold,
                    statutoryRetentionUntil: reqItem.statutoryRetentionUntil ?? '',
                    summary: '',
                  };
                  const tone: StatusPillTone =
                    reqItem.status === 'COMPLETED'
                      ? 'success'
                      : reqItem.status.startsWith('BLOCKED') || reqItem.status === 'REJECTED'
                        ? 'warn'
                        : 'petrol';
                  return (
                    <div
                      key={reqItem.id}
                      className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusPill tone="petrol" label={reqItem.requestKind} mono showDot={false} />
                          <StatusPill tone={tone} label={reqItem.status} mono />
                          {reqItem.legalHold && <StatusPill tone="warn" label="LEGAL HOLD" mono showDot={false} />}
                          {reqItem.statutoryRetentionUntil && (
                            <StatusPill
                              tone="neutral"
                              label={`Retain <= ${reqItem.statutoryRetentionUntil}`}
                              mono
                              showDot={false}
                            />
                          )}
                          <span className="font-mono text-[11px] text-[var(--ao-muted)]">v{reqItem.rowVersion}</span>
                        </div>
                        <span className="font-mono text-[11px] text-[var(--ao-muted)]">
                          {reqItem.createdAt.slice(0, 10)}
                        </span>
                      </div>
                      <p className="text-[var(--ao-ink-soft)]">{reqItem.reasonNote}</p>
                      {authUser.role === 'ADMIN' &&
                        reqItem.status !== 'COMPLETED' &&
                        reqItem.status !== 'REJECTED' && (
                          <div className="space-y-2 pt-2 border-t border-[var(--ao-border)]">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <select
                                aria-label={`Decision status for DPDP request ${reqItem.id}`}
                                value={draft.status}
                                onChange={(e) =>
                                  setDpdpDecisionDrafts((prev) => ({
                                    ...prev,
                                    [reqItem.id]: {
                                      ...draft,
                                      status: e.target.value as DpdpDecisionStatus,
                                    },
                                  }))
                                }
                                className="ao-focus min-h-11 px-2 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                              >
                                {DPDP_DECISION_STATUSES.map((st) => (
                                  <option key={st} value={st}>
                                    {st} {isTerminalDpdpStatus(st) ? '(MFA)' : ''}
                                  </option>
                                ))}
                              </select>
                              <input
                                type="date"
                                aria-label={`Statutory retention override for DPDP request ${reqItem.id}`}
                                value={draft.statutoryRetentionUntil}
                                onChange={(e) =>
                                  setDpdpDecisionDrafts((prev) => ({
                                    ...prev,
                                    [reqItem.id]: {
                                      ...draft,
                                      statutoryRetentionUntil: e.target.value,
                                    },
                                  }))
                                }
                                className="ao-focus min-h-11 px-2 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                              />
                              <label className="inline-flex items-center gap-2 min-h-11 px-2 text-xs text-[var(--ao-ink-soft)] cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={draft.legalHold}
                                  onChange={(e) =>
                                    setDpdpDecisionDrafts((prev) => ({
                                      ...prev,
                                      [reqItem.id]: {
                                        ...draft,
                                        legalHold: e.target.checked,
                                      },
                                    }))
                                  }
                                  className="h-4 w-4"
                                />
                                <span>Legal Hold</span>
                              </label>
                            </div>
                            <div className="flex flex-col sm:flex-row gap-2">
                              <input
                                type="text"
                                aria-label={`Decision summary for DPDP request ${reqItem.id}`}
                                value={draft.summary}
                                onChange={(e) =>
                                  setDpdpDecisionDrafts((prev) => ({
                                    ...prev,
                                    [reqItem.id]: { ...draft, summary: e.target.value },
                                  }))
                                }
                                placeholder="Decision audit note (5–250 safe chars)"
                                className="ao-focus flex-1 min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                              />
                              <Button
                                type="button"
                                variant="primary"
                                disabled={!decisionGate.allowed || busyKey === `dpdp-decide-${reqItem.id}`}
                                title={
                                  decisionGate.reason === 'MAKER_CHECKER_LOCK'
                                    ? copy.makerCheckerLockHint
                                    : undefined
                                }
                                onClick={() => void initiateDpdpDecision(reqItem)}
                                className="min-h-11 text-xs shrink-0"
                              >
                                {copy.dpdpDecideBtn}
                              </Button>
                            </div>
                            {decisionGate.reason === 'MAKER_CHECKER_LOCK' && (
                              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ao-warn-fg)]">
                                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                                {copy.makerCheckerLockHint}
                              </span>
                            )}
                          </div>
                        )}
                    </div>
                  );
                })}
                {dpdpCursor && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busyKey === 'more-dpdp'}
                    onClick={() => void loadMoreResource('dpdp')}
                    className="min-h-11 text-xs"
                  >
                    Load More DPDP Requests
                  </Button>
                )}
              </div>
            )}

            {consents.length > 0 && (
              <div className="pt-3 border-t border-[var(--ao-border)] overflow-x-auto min-w-0">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--ao-border)] text-[var(--ao-muted)]">
                      <th className="py-2 pr-3 font-medium">Purpose</th>
                      <th className="py-2 pr-3 font-medium">Type</th>
                      <th className="py-2 pr-3 font-medium">Locale</th>
                      <th className="py-2 font-medium">Policy</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--ao-border)]">
                    {consents.slice(0, 10).map((c) => (
                      <tr key={c.id}>
                        <td className="py-2 pr-3 font-medium text-[var(--ao-ink)]">{c.purpose}</td>
                        <td className="py-2 pr-3">
                          <StatusPill
                            tone={c.granted ? 'success' : 'warn'}
                            label={`${c.requestType} (${c.granted ? 'GRANTED' : 'WITHDRAWN'})`}
                            mono
                            showDot={false}
                          />
                        </td>
                        <td className="py-2 pr-3 font-mono">{c.locale}</td>
                        <td className="py-2 font-mono text-[var(--ao-muted)]">{c.policyVersion}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SurfaceCard>
        </div>
      )}

      {/* Non-intrusive POSH / DPDP reminder footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ao-muted)] px-1">
        <span className="inline-flex items-center gap-1">
          <CheckCircle2 className="h-3.5 w-3.5 text-[var(--ao-petrol)]" aria-hidden="true" />
          POSH Dignity Charter &amp; DPDP Act 2023 controls enforced server-side.
        </span>
        <span className="inline-flex items-center gap-1">
          <AlertTriangle className="h-3.5 w-3.5 text-[var(--ao-warn-fg)]" aria-hidden="true" />
          Zero raw Aadhaar, PAN, phone, or exact GPS permitted in text logs.
        </span>
      </div>
    </div>
  );
}

export default SafetySosIncidentsPanel;
