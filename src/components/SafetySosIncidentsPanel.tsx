import { featureText } from '../i18n/featureLocales';
import { useFeatureText } from '../i18n/useFeatureText';
/**
 * AtithiOps — Safety, SOS, Incidents, Worker Appeals & DPDP Control Workspace
 *
 * Security, Privacy & UI Contracts:
 *   - Cookie + CSRF authenticated via `credentials: 'include'` and `buildCookieRequestHeaders`.
 *   - Light Mode `--ao-*` CSS tokens ONLY (zero raw hexes, zero banned utility classes).
 *   - Strictly zero browser storage APIs; all state stays in React memory and clears on principal change.
 *   - Zero 403s: `appeals` endpoint is never called for BUYER or AGENCY.
 *   - Immediate SOS acknowledgment executes immediately with zero MFA delay.
 *   - ADMIN terminal closures (incidents, appeals, DPDP completed/rejected) enforce
 *     Maker != Checker UI locks and 5-minute action-bound MFA step-up (`X-MFA-Step-Up`), failing closed if MFA is not enrolled.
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
  PhoneCall,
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
import { useFeatureCopy } from '../i18n/useFeatureText';
import { useI18n, type SupportedLang, type UiLocale } from '../i18n';
import { Button, StatusPill, SurfaceCard, type StatusPillTone } from '../ui';

export const SAFETY_STEP_UP_ACTION = 'SAFETY_TERMINAL_DECIDE' as const;
export const SAFETY_POLICY_VERSION = 'dpdp-2026.1' as const;
export const SAFETY_SOS_REQUEST_TIMEOUT_MS = 12_000 as const;
export const SAFETY_SYNC_STALE_TTL_MS = 60_000 as const;
export const SAFETY_EMERGENCY_PHONE_HREF = 'tel:112' as const;
export const SOS_HONEST_RECORDED_PENDING_MESSAGE =
  'SOS recorded — responder acknowledgement pending' as const;
export const SOS_DEFAULT_ACK_REASON = 'SOS acknowledged — responder review active.' as const;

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
const safeMinKInt = z.number().check(z.int(), z.minimum(5));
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
  minK: safeMinKInt,
  openIncidents: safeNonNegInt,
  underReviewIncidents: safeNonNegInt,
  closedIncidents: safeNonNegInt,
  totalSos: z.nullable(safeNonNegInt),
  ackedSos: z.nullable(safeNonNegInt),
  unackedSos: z.nullable(safeNonNegInt),
  sosSuppressed: z.optional(z.boolean()),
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

// Authoritative 2xx mutation response schemas (P1-08)
export const safetySosCreateResponseSchema = z.object({
  ok: z.literal(true),
  sos: safetySosItemSchema,
  replayed: z.optional(z.boolean()),
});

export const safetySosAckResponseSchema = z.object({
  ok: z.literal(true),
  ackEventId: nonEmptyStr,
  sosId: nonEmptyStr,
  acknowledged: z.literal(true),
  mfaRequired: z.boolean(),
  ackedAt: nonEmptyStr,
  ackReason: nonEmptyStr,
});

export const safetyIncidentCreateResponseSchema = z.object({
  ok: z.literal(true),
  incident: safetyIncidentItemSchema,
  replayed: z.optional(z.boolean()),
});

export const safetyIncidentProposeResponseSchema = z.object({
  ok: z.literal(true),
  proposalEventId: nonEmptyStr,
  proposerUserId: nonEmptyStr,
  incident: safetyIncidentItemSchema,
});

export const safetyIncidentDecideResponseSchema = z.object({
  ok: z.literal(true),
  decisionEventId: nonEmptyStr,
  mfaGrantId: z.nullable(nonEmptyStr),
  incident: safetyIncidentItemSchema,
});

export const safetyAppealCreateResponseSchema = z.object({
  ok: z.literal(true),
  appeal: safetyAppealItemSchema,
});

export const safetyAppealProposeResponseSchema = z.object({
  ok: z.literal(true),
  proposalEventId: nonEmptyStr,
  proposerUserId: nonEmptyStr,
  appeal: safetyAppealItemSchema,
});

export const safetyAppealDecideResponseSchema = z.object({
  ok: z.literal(true),
  decisionEventId: nonEmptyStr,
  mfaGrantId: z.nullable(nonEmptyStr),
  appeal: safetyAppealItemSchema,
});

export const safetyDpdpConsentCreateResponseSchema = z.object({
  ok: z.literal(true),
  consent: dpdpConsentItemSchema,
});

export const safetyDpdpRequestCreateResponseSchema = z.object({
  ok: z.literal(true),
  request: dpdpRequestItemSchema,
});

export const safetyDpdpRequestDecideResponseSchema = z.object({
  ok: z.literal(true),
  mfaGrantId: z.nullable(nonEmptyStr),
  request: dpdpRequestItemSchema,
});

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

export function validateSafetySosCreateResponse(
  payload: unknown
): ParseResult<z.infer<typeof safetySosCreateResponseSchema>> {
  return runZodParse(safetySosCreateResponseSchema, payload, 'SOS create response');
}

export function validateSafetySosAckResponse(
  payload: unknown
): ParseResult<z.infer<typeof safetySosAckResponseSchema>> {
  return runZodParse(safetySosAckResponseSchema, payload, 'SOS acknowledgement response');
}

export function validateSafetyIncidentCreateResponse(
  payload: unknown
): ParseResult<z.infer<typeof safetyIncidentCreateResponseSchema>> {
  return runZodParse(safetyIncidentCreateResponseSchema, payload, 'Incident create response');
}

export function validateSafetyIncidentProposeResponse(
  payload: unknown
): ParseResult<z.infer<typeof safetyIncidentProposeResponseSchema>> {
  return runZodParse(safetyIncidentProposeResponseSchema, payload, 'Incident proposal response');
}

export function validateSafetyIncidentDecideResponse(
  payload: unknown
): ParseResult<z.infer<typeof safetyIncidentDecideResponseSchema>> {
  return runZodParse(safetyIncidentDecideResponseSchema, payload, 'Incident decision response');
}

export function validateSafetyAppealCreateResponse(
  payload: unknown
): ParseResult<z.infer<typeof safetyAppealCreateResponseSchema>> {
  return runZodParse(safetyAppealCreateResponseSchema, payload, 'Appeal create response');
}

export function validateSafetyAppealProposeResponse(
  payload: unknown
): ParseResult<z.infer<typeof safetyAppealProposeResponseSchema>> {
  return runZodParse(safetyAppealProposeResponseSchema, payload, 'Appeal proposal response');
}

export function validateSafetyAppealDecideResponse(
  payload: unknown
): ParseResult<z.infer<typeof safetyAppealDecideResponseSchema>> {
  return runZodParse(safetyAppealDecideResponseSchema, payload, 'Appeal decision response');
}

export function validateSafetyDpdpConsentCreateResponse(
  payload: unknown
): ParseResult<z.infer<typeof safetyDpdpConsentCreateResponseSchema>> {
  return runZodParse(safetyDpdpConsentCreateResponseSchema, payload, 'DPDP consent response');
}

export function validateSafetyDpdpRequestCreateResponse(
  payload: unknown
): ParseResult<z.infer<typeof safetyDpdpRequestCreateResponseSchema>> {
  return runZodParse(safetyDpdpRequestCreateResponseSchema, payload, 'DPDP request response');
}

export function validateSafetyDpdpRequestDecideResponse(
  payload: unknown
): ParseResult<z.infer<typeof safetyDpdpRequestDecideResponseSchema>> {
  return runZodParse(safetyDpdpRequestDecideResponseSchema, payload, 'DPDP decision response');
}

// ---------------------------------------------------------------------------
// Pure Helpers (Indic digit folding, PII/GPS guard, role, delivery & M3)
// ---------------------------------------------------------------------------

const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F-\u009F]/;
const ZERO_WIDTH_FORMAT_REGEX = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const UNICODE_HYPHEN_REGEX = /[\u2010-\u2015\u2212]/g;
const TELUGU_DIGITS_REGEX = /[\u0C66-\u0C6F]/g;
const DEVANAGARI_DIGITS_REGEX = /[\u0966-\u096F]/g;
const EXACT_GPS_DECIMAL_PAIR_REGEX =
  /(?:^|[\s(,;])[+-]?\d{1,2}\.\d{2,}\s*(?:°\s*[NS])?\s*(?:[,;/]|\s+)\s*[+-]?\d{1,3}\.\d{2,}\s*(?:°\s*[EW])?(?=$|[\s).,;])/i;
const GPS_GEO_URI_REGEX = /\bgeo:\s*-?\d{1,3}(?:\.\d+)?\s*,\s*-?\d{1,3}(?:\.\d+)?/i;
const GPS_LABELED_COORD_REGEX =
  /\b(?:lat(?:itude)?|lng|lon(?:gitude)?)\s*[:=]\s*-?\d{1,3}(?:\.\d+)?/i;
const GPS_DMS_REGEX =
  /\b\d{1,3}\s*(?:°|deg)\s*\d{1,2}(?:\.\d+)?\s*['′]?(?:\s*\d{1,2}(?:\.\d+)?\s*["″]?)?\s*[NSEW]\b/i;
const GPS_COMPASS_DECIMAL_REGEX = /\b\d{1,3}\.\d{2,}\s*°?\s*[NSEW]\b/i;
const EMAIL_OR_UPI_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+/i;
const WHATSAPP_LINK_REGEX = /\bwa\.me\/\d+/i;
const AADHAAR_REGEX = /\b\d{4}[\s.-]?\d{4}[\s.-]?\d{4}\b/;
const PAN_REGEX = /\b[A-Z]{5}[\s.-]?\d{4}[\s.-]?[A-Z]\b/i;
const PAN_KEYWORD_SPACED_REGEX = /\bPAN\s*[:=#-]?\s*(?:[A-Z][\s.-]?){5}(?:\d[\s.-]?){4}[A-Z]\b/i;
const PHONE_REGEX = /(?:\+?91[\s.-]*)?[6-9](?:[\s.-]*\d){9}\b/;
const SECRET_KV_REGEX =
  /\b(?:api[_-]?key|access[_-]?key|secret(?:[_-]?key)?|auth[_-]?token|refresh[_-]?token|csrf[_-]?token|session(?:[_-]?(?:id|token|key))?|jwt|bearer|token|password|passwd|pwd|passcode|otp|pin)\s*[:=]/i;
const SECRET_BEARER_VALUE_REGEX = /\bbearer\s+[A-Z0-9._~+/=-]{6,}/i;
const SECRET_OTP_VALUE_REGEX = /\b(?:otp|pin|passcode)\s+(?:is\s+)?\d{4,8}\b/i;
const SECRET_KW_VALUE_REGEX =
  /\b(?:password|passwd|api[_-]?key|access[_-]?key|secret(?:[_-]?key)?|jwt|session[_-]?(?:id|token))\s+(?:is\s+)?(?=\S*\d)\S{6,}\b/i;
const SECRET_JWT_OR_KEY_PREFIX_REGEX =
  /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b|\b(?:ghp_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{20,}|sk_(?:live|test)_[0-9A-Za-z]{12,})\b/;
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
  maxLen = 300, locale: UiLocale = 'en'
): { ok: true; text: string } | { ok: false; code: SafetyTextErrorCode; message: string } {
  if (typeof raw !== 'string') {
    return {
      ok: false,
      code: 'LENGTH_OUT_OF_RANGE',
      message: featureText(locale, "safety.err.textSafeCharsRange", "Text must be {minLen}-{maxLen} safe characters.", { minLen, maxLen }),
    };
  }
  if (CONTROL_CHARS_REGEX.test(raw)) {
    return {
      ok: false,
      code: 'CONTROL_CHARS',
      message: featureText(locale, "safety.err.controlChars", "Text cannot contain control characters or line breaks."),
    };
  }
  const cleaned = raw.normalize('NFKC').replace(ZERO_WIDTH_FORMAT_REGEX, '').trim();
  if (cleaned.length < minLen || cleaned.length > maxLen) {
    return {
      ok: false,
      code: 'LENGTH_OUT_OF_RANGE',
      message: featureText(locale, "safety.err.textRange", "Text must be {minLen}-{maxLen} characters.", { minLen, maxLen }),
    };
  }
  const scanTarget = foldIndicDigits(cleaned).replace(UNICODE_HYPHEN_REGEX, '-');
  if (
    EXACT_GPS_DECIMAL_PAIR_REGEX.test(scanTarget) ||
    GPS_GEO_URI_REGEX.test(scanTarget) ||
    GPS_LABELED_COORD_REGEX.test(scanTarget) ||
    GPS_DMS_REGEX.test(scanTarget) ||
    GPS_COMPASS_DECIMAL_REGEX.test(scanTarget)
  ) {
    return {
      ok: false,
      code: 'GPS_COORDS',
      message: featureText(locale, "safety.err.gpsCoords", "Exact GPS latitude/longitude coordinates are not allowed."),
    };
  }
  if (EMAIL_OR_UPI_REGEX.test(scanTarget) || WHATSAPP_LINK_REGEX.test(scanTarget)) {
    return {
      ok: false,
      code: 'EMAIL_OR_HANDLE',
      message: featureText(locale, "safety.err.emailOrHandle", "Email addresses, UPI handles, or phone links are not allowed."),
    };
  }
  if (PAN_REGEX.test(scanTarget) || PAN_KEYWORD_SPACED_REGEX.test(scanTarget)) {
    return {
      ok: false,
      code: 'PAN',
      message: featureText(locale, "safety.err.pan", "PAN identifiers are not allowed in free-text safety fields."),
    };
  }
  if (AADHAAR_REGEX.test(scanTarget)) {
    return {
      ok: false,
      code: 'AADHAAR',
      message: featureText(locale, "safety.err.aadhaar", "12-digit Aadhaar numbers are not allowed."),
    };
  }
  if (PHONE_REGEX.test(scanTarget)) {
    return {
      ok: false,
      code: 'PHONE',
      message: featureText(locale, "safety.err.phone", "Mobile or phone numbers are not allowed."),
    };
  }
  if (
    SECRET_KV_REGEX.test(scanTarget) ||
    SECRET_BEARER_VALUE_REGEX.test(scanTarget) ||
    SECRET_OTP_VALUE_REGEX.test(scanTarget) ||
    SECRET_KW_VALUE_REGEX.test(scanTarget) ||
    SECRET_JWT_OR_KEY_PREFIX_REGEX.test(cleaned)
  ) {
    return {
      ok: false,
      code: 'TOKEN_SECRET',
      message: featureText(locale, "safety.err.tokenSecret", "OTPs, PINs, passwords, or tokens are not allowed."),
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
          message: featureText(locale, "safety.err.sensitiveDigits", "Phone numbers or 12-digit identifiers are not allowed."),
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

export function shouldAllowMfaFallbackBypass(_errorCode: string): boolean {
  return false;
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

export function canDisplaySafetyCohortMetrics(
  summary: ClientSafetySummary | null | undefined
): boolean {
  return Boolean(summary && summary.minK >= 5);
}

export function formatSafetyZoneBand(
  item: {
    zoneCode: string;
    band: SafetyZoneBand;
    suppressed: boolean;
  },
  summaryMinK = 5
): {
  zoneCode: string;
  label: string;
  tone: StatusPillTone;
  suppressionNote: string | null;
} {
  if (summaryMinK < 5 || item.band === 'UNKNOWN' || item.suppressed) {
    return {
      zoneCode: item.zoneCode,
      label:
        summaryMinK < 5 || item.band === 'UNKNOWN'
          ? 'UNKNOWN (k<5 / withheld)'
          : `${item.band} (k<5 band)`,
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

export type SafetySyncPhase = 'UNKNOWN' | 'VERIFYING' | 'VERIFIED' | 'STALE' | 'UNAVAILABLE';

export function deriveSafetyConnectionState(input: {
  authenticated: boolean;
  loading: boolean;
  hasAnySuccess: boolean;
  anyResourceError: boolean;
  allResourcesError: boolean;
  isStaleByAge: boolean;
}): { phase: SafetySyncPhase; tone: StatusPillTone } {
  if (!input.authenticated) return { phase: 'UNAVAILABLE', tone: 'neutral' };
  if (input.loading && !input.hasAnySuccess) return { phase: 'VERIFYING', tone: 'neutral' };
  if (input.allResourcesError && !input.hasAnySuccess) {
    return { phase: 'UNAVAILABLE', tone: 'danger' };
  }
  if (input.anyResourceError || input.isStaleByAge) return { phase: 'STALE', tone: 'warn' };
  if (input.hasAnySuccess) return { phase: 'VERIFIED', tone: 'success' };
  return { phase: 'UNKNOWN', tone: 'neutral' };
}

export type SosDeliveryOutcome =
  | 'IDLE'
  | 'SENDING'
  | 'RECORDED'
  | 'NOT_SENT'
  | 'DELIVERY_UNCONFIRMED';

export function classifySosFailureOutcome(input: {
  stage: 'VALIDATION' | 'ROLE_GUARD' | 'HTTP' | 'TIMEOUT' | 'NETWORK' | 'SCHEMA_2XX';
  httpStatus?: number;
}): 'NOT_SENT' | 'DELIVERY_UNCONFIRMED' {
  if (input.stage === 'VALIDATION' || input.stage === 'ROLE_GUARD') {
    return 'NOT_SENT';
  }
  if (input.stage === 'HTTP') {
    const status = input.httpStatus ?? 0;
    if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
      return 'NOT_SENT';
    }
    return 'DELIVERY_UNCONFIRMED';
  }
  return 'DELIVERY_UNCONFIRMED';
}

export type SafetyResourceStatus = 'idle' | 'loading' | 'loaded' | 'error' | 'restricted';

export function shouldShowEmptyResourceMessage(
  status: SafetyResourceStatus,
  itemCount: number
): boolean {
  return status === 'loaded' && itemCount === 0;
}

export function deriveInitialCoarseZone(
  bookings: readonly ClientBookingItem[],
  selectedBookingId: string | null | undefined
): string {
  if (!selectedBookingId) return '';
  const match = bookings.find((b) => b.id === selectedBookingId);
  if (!match || typeof match.title !== 'string') return '';
  const check = validateSafetyTextClient(match.title, 2, 64);
  return check.ok ? check.text : '';
}

export function resolveSosAckNote(
  rawNote: string | undefined, locale: UiLocale = 'en'
): { ok: true; text: string } | { ok: false; code: SafetyTextErrorCode; message: string } {
  const trimmed = (rawNote ?? '').trim();
  if (trimmed.length === 0) {
    return { ok: true, text: SOS_DEFAULT_ACK_REASON };
  }
  return validateSafetyTextClient(trimmed, 3, 300, locale);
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

function formatVerifiedTime(ms: number | null, lang: UiLocale): string {
  if (ms === null) return '—';
  const locale = `${lang}-IN`;
  try {
    return (
      new Intl.DateTimeFormat(locale, {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).format(new Date(ms)) + ' IST'
    );
  } catch {
    return new Date(ms).toISOString().slice(11, 19) + ' UTC';
  }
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
  unauthPrompt: string;
  zeroFeePill: string;
  noPiiPill: string;
  refreshBtn: string;
  retryBtn: string;
  lastVerifiedLabel: string;
  syncUnknown: string;
  syncVerifying: string;
  syncVerified: string;
  syncStale: string;
  syncUnavailable: string;
  resourceUnavailable: string;
  resourceLoading: string;
  tabs: Record<SafetySection, string>;
  kpiUnackedSos: string;
  kpiTotalSosPrefix: string;
  kpiAckedPrefix: string;
  kpiOpenIncidents: string;
  kpiReviewPrefix: string;
  kpiClosedPrefix: string;
  kpiOpenAppeals: string;
  kpiAppealsPrivateHint: string;
  kpiAppealsZeroFeeHint: string;
  kpiPendingDpdp: string;
  poshAcked: string;
  poshPending: string;
  privacyStatutoryHint: string;
  m3SectionTitle: string;
  m3SectionDesc: string;
  m3NoZones: string;
  m3ThresholdWithheld: string;
  m3ZoneCol: string;
  m3BandCol: string;
  m3StatusCol: string;
  m3BandVerified: string;
  sosTriggerTitle: string;
  sosPendingAckPill: string;
  sosRecordedPendingMsg: string;
  sosNotSentBanner: string;
  sosUnconfirmedBanner: string;
  sosCall112Btn: string;
  sosRetrySameKeyBtn: string;
  sosZoneLabel: string;
  sosZonePlaceholder: string;
  sosBookingLabel: string;
  sosGeneralBookingOption: string;
  sosSubmitBtn: string;
  sosSendingBtn: string;
  sosListTitle: string;
  sosEmptyScope: string;
  sosZonePrefix: string;
  sosLatestAckPrefix: string;
  sosAckBtn: string;
  sosAckingBtn: string;
  sosAckNotePlaceholder: string;
  sosAckSuccess: string;
  sosImmediateBadge: string;
  sosLoadMoreBtn: string;
  incidentCreateTitle: string;
  incidentRefLabel: string;
  incidentCategoryLabel: string;
  incidentGeneralOption: string;
  incidentSummaryLabel: string;
  incidentSummaryPlaceholder: string;
  incidentSubmitBtn: string;
  incidentSubmittingBtn: string;
  incidentRegisterTitle: string;
  incidentEmptyScope: string;
  incidentDraftPlaceholder: string;
  incidentLoadMoreBtn: string;
  proposeBtn: string;
  closeIncidentBtn: string;
  appealCreateTitle: string;
  appealZeroFeePill: string;
  appealKindLabel: string;
  appealGeneralOption: string;
  appealReasonLabel: string;
  appealReasonPlaceholder: string;
  appealSubmitBtn: string;
  appealSubmittingBtn: string;
  appealListTitle: string;
  appealFilterLabels: Record<'ALL' | 'OPEN' | 'RESOLVED', string>;
  appealEmptyFilter: string;
  appealOutcomePrefix: string;
  appealDraftPlaceholder: string;
  appealLoadMoreBtn: string;
  upholdBtn: string;
  dismissBtn: string;
  makerCheckerLockHint: string;
  dpdpConsentTitle: string;
  dpdpPurposeLabel: string;
  dpdpActionTypeLabel: string;
  dpdpConsentOptions: Record<DpdpConsentRequestType, string>;
  dpdpRequestTitle: string;
  dpdpReqKindLabel: string;
  dpdpKindOptions: Record<DpdpRequestKind, string>;
  dpdpRetentionLabel: string;
  dpdpReasonLabel: string;
  dpdpReasonPlaceholder: string;
  dpdpLegalHoldCheckLabel: string;
  dpdpHistoryTitlePrefix: string;
  dpdpConsentsWord: string;
  dpdpEmptyRequests: string;
  dpdpLegalHoldBadge: string;
  dpdpRetainPrefix: string;
  dpdpLegalHoldLabel: string;
  dpdpDecisionPlaceholder: string;
  dpdpLoadMoreBtn: string;
  dpdpPurposeCol: string;
  dpdpTypeCol: string;
  dpdpLocaleCol: string;
  dpdpPolicyCol: string;
  dpdpGrantedLabel: string;
  dpdpWithdrawnLabel: string;
  dpdpSubmitConsentBtn: string;
  dpdpSavingBtn: string;
  dpdpSubmitRequestBtn: string;
  dpdpSubmittingBtn: string;
  dpdpDecideBtn: string;
  mfaPromptTitle: string;
  mfaPromptDesc: string;
  mfaOpenSettingsBtn: string;
  mfaTotpLabel: string;
  mfaNotEnrolledFailClosed: string;
  mfaVerifyAndCommitBtn: string;
  mfaVerifyingBtn: string;
  mfaCancelBtn: string;
  footerPoshReminder: string;
  footerNoPiiReminder: string;
}

export const SAFETY_PANEL_COPY: Record<SupportedLang, SafetyPanelLocaleCopy> = {
  en: {
    title: 'Safety, SOS & Privacy Console',
    subtitle:
      'SOS alerts, masked incident log, zero-fee worker fairness appeals, and DPDP 2023 consent/erasure controls.',
    unauthPrompt:
      'Sign in with an active workspace session to access Safety, SOS, Appeals, and DPDP controls.',
    zeroFeePill: '₹0 worker fee · Direct DBT',
    noPiiPill: 'Zero GPS / Zero raw PII',
    refreshBtn: 'Refresh Safety Data',
    retryBtn: 'Retry',
    lastVerifiedLabel: 'Last verified',
    syncUnknown: 'UNVERIFIED · Fetch required',
    syncVerifying: 'SYNCING · Checking safety records',
    syncVerified: 'VERIFIED SNAPSHOT',
    syncStale: 'STALE · Refresh needed',
    syncUnavailable: 'UNAVAILABLE',
    resourceUnavailable:
      'Unavailable — could not verify records from server (Unknown is not zero).',
    resourceLoading: 'Checking server records…',
    tabs: {
      summary: 'Overview & Zones',
      sos: 'SOS Alerts',
      incidents: 'Incidents',
      appeals: 'Fairness Appeals',
      dpdp: 'DPDP Privacy',
    },
    kpiUnackedSos: 'Unacked SOS Alerts',
    kpiTotalSosPrefix: 'Total SOS',
    kpiAckedPrefix: 'Acked',
    kpiOpenIncidents: 'Open Incidents',
    kpiReviewPrefix: 'Review',
    kpiClosedPrefix: 'Closed',
    kpiOpenAppeals: 'Open Appeals',
    kpiAppealsPrivateHint: 'Worker & Admin private fairness channel',
    kpiAppealsZeroFeeHint: '₹0 worker fee appeal queue',
    kpiPendingDpdp: 'Pending DPDP Requests',
    poshAcked: 'POSH Charter: Acknowledged',
    poshPending: 'POSH Charter: Pending',
    privacyStatutoryHint: 'Privacy & statutory compliance',
    m3SectionTitle: 'M3 k>=5 Coarse Zone Supply Density',
    m3SectionDesc:
      'Strict coarse bands (<5, 5-9, 10-14, 15+, UNKNOWN). Exact worker headcounts and GPS are never exposed; Unknown is not zero.',
    m3NoZones: 'No active venue geofence zones configured yet for this tenant.',
    m3ThresholdWithheld:
      'M3 k>=5 privacy threshold not verified — zone metrics withheld (Unknown is not zero).',
    m3ZoneCol: 'Zone Code',
    m3BandCol: 'M3 Supply Band',
    m3StatusCol: 'Privacy Status',
    m3BandVerified: 'K-anonymity band verified',
    sosTriggerTitle: 'Trigger Urgent Worker SOS',
    sosPendingAckPill: 'Ack Pending Until Responder Confirms',
    sosRecordedPendingMsg: SOS_HONEST_RECORDED_PENDING_MESSAGE,
    sosNotSentBanner:
      'NOT SENT: Fix the details above or call emergency services (112) immediately.',
    sosUnconfirmedBanner:
      'DELIVERY UNCONFIRMED: Server confirmation was not verified. Retry with the exact same request key or call 112 immediately.',
    sosCall112Btn: 'Call 112 Emergency',
    sosRetrySameKeyBtn: 'Retry Same SOS Request',
    sosZoneLabel: 'Coarse Venue Zone (no exact GPS)',
    sosZonePlaceholder: 'Enter coarse zone (e.g. Banquet Entry / Kitchen Corridor)',
    sosBookingLabel: 'Shift Booking (optional)',
    sosGeneralBookingOption: 'General Venue SOS',
    sosSubmitBtn: 'Send Urgent SOS',
    sosSendingBtn: 'Sending SOS…',
    sosListTitle: 'Recorded SOS Alerts',
    sosEmptyScope: 'No SOS alerts recorded in this scope.',
    sosZonePrefix: 'Zone',
    sosLatestAckPrefix: 'Latest Ack',
    sosAckBtn: 'Acknowledge SOS Now',
    sosAckingBtn: 'Acknowledging…',
    sosAckNotePlaceholder: 'Optional responder note (leave blank to ack immediately, or 3–300 safe chars)',
    sosAckSuccess: 'SOS acknowledged immediately (zero MFA wait).',
    sosImmediateBadge: 'Immediate Ack · No MFA Wait',
    sosLoadMoreBtn: 'Load More SOS Alerts',
    incidentCreateTitle: 'Log Safety Incident',
    incidentRefLabel: 'Masked Reference (e.g. INC-A1B2C3)',
    incidentCategoryLabel: 'Category',
    incidentGeneralOption: 'General Venue Incident',
    incidentSummaryLabel: 'Safe Summary (3–300 chars, zero PII/GPS)',
    incidentSummaryPlaceholder: 'e.g. Service corridor floor spill cleared; zero injury reported.',
    incidentSubmitBtn: 'Report Incident',
    incidentSubmittingBtn: 'Reporting…',
    incidentRegisterTitle: 'Incident Register',
    incidentEmptyScope: 'No incidents recorded in this scope.',
    incidentDraftPlaceholder: 'Review or closure reason (5–300 safe chars)',
    incidentLoadMoreBtn: 'Load More Incidents',
    proposeBtn: 'Propose Review',
    closeIncidentBtn: 'Commit Close (5-min MFA)',
    appealCreateTitle: 'Submit ₹0 Worker Fairness Appeal',
    appealZeroFeePill: '₹0 Fee Forever',
    appealKindLabel: 'Appeal Type',
    appealGeneralOption: 'General Shift Appeal',
    appealReasonLabel: 'Safe Appeal Reason (5–300 chars, zero PII/GPS)',
    appealReasonPlaceholder: 'e.g. Gate scan queued during lobby network drop; check-in verified by duty lead.',
    appealSubmitBtn: 'Submit Fairness Appeal',
    appealSubmittingBtn: 'Submitting…',
    appealListTitle: 'Worker Fairness Appeals',
    appealFilterLabels: { ALL: 'ALL', OPEN: 'OPEN', RESOLVED: 'RESOLVED' },
    appealEmptyFilter: 'No worker appeals match this filter.',
    appealOutcomePrefix: 'Outcome',
    appealDraftPlaceholder: 'Review or ruling note (5–300 safe chars)',
    appealLoadMoreBtn: 'Load More Appeals',
    upholdBtn: 'Uphold Appeal (MFA)',
    dismissBtn: 'Dismiss Appeal (MFA)',
    makerCheckerLockHint:
      'Maker != Checker rule: You submitted this proposal/request and cannot decide it.',
    dpdpConsentTitle: 'Record or Withdraw DPDP Consent',
    dpdpPurposeLabel: 'Processing Purpose',
    dpdpActionTypeLabel: 'Action Type',
    dpdpConsentOptions: {
      CONSENT: 'CONSENT (Grant)',
      WITHDRAW: 'WITHDRAW (Revoke)',
      EXPORT: 'EXPORT (Consent Copy)',
    },
    dpdpRequestTitle: 'Submit DPDP Data Export / Erasure Request',
    dpdpReqKindLabel: 'Request Kind',
    dpdpKindOptions: { EXPORT: 'DATA EXPORT', ERASURE: 'ERASURE REQUEST' },
    dpdpRetentionLabel: 'Statutory Retention Until (optional)',
    dpdpReasonLabel: 'Reason Note (5–250 safe chars, zero PII/GPS)',
    dpdpReasonPlaceholder: 'e.g. Requesting summary of stored shift consent logs.',
    dpdpLegalHoldCheckLabel: 'Flag active statutory legal hold (blocks erasure completion)',
    dpdpHistoryTitlePrefix: 'Privacy Requests',
    dpdpConsentsWord: 'Consents',
    dpdpEmptyRequests: 'No DPDP export or erasure requests submitted yet.',
    dpdpLegalHoldBadge: 'LEGAL HOLD',
    dpdpRetainPrefix: 'Retain <=',
    dpdpLegalHoldLabel: 'Legal Hold',
    dpdpDecisionPlaceholder: 'Decision audit note (5–250 safe chars)',
    dpdpLoadMoreBtn: 'Load More DPDP Requests',
    dpdpPurposeCol: 'Purpose',
    dpdpTypeCol: 'Type',
    dpdpLocaleCol: 'Locale',
    dpdpPolicyCol: 'Policy',
    dpdpGrantedLabel: 'GRANTED',
    dpdpWithdrawnLabel: 'WITHDRAWN',
    dpdpSubmitConsentBtn: 'Save Consent Entry',
    dpdpSavingBtn: 'Saving…',
    dpdpSubmitRequestBtn: 'Submit Privacy Request',
    dpdpSubmittingBtn: 'Submitting…',
    dpdpDecideBtn: 'Record DPDP Decision',
    mfaPromptTitle: '5-Minute MFA Step-Up Verification',
    mfaPromptDesc:
      'Terminal safety closures, appeal rulings, and DPDP COMPLETED/REJECTED outcomes require enrolled TOTP MFA step-up.',
    mfaOpenSettingsBtn: 'Open MFA Settings',
    mfaTotpLabel: '6-digit TOTP Code (optional if already verified in session)',
    mfaNotEnrolledFailClosed:
      'MFA enrollment required: Terminal admin decisions cannot proceed without enrolled MFA step-up.',
    mfaVerifyAndCommitBtn: 'Verify & Commit Decision',
    mfaVerifyingBtn: 'Verifying…',
    mfaCancelBtn: 'Cancel',
    footerPoshReminder: 'POSH Dignity Charter & DPDP Act 2023 controls enforced server-side.',
    footerNoPiiReminder: 'Zero raw Aadhaar, PAN, phone, or exact GPS permitted in text logs.',
  },
  te: {
    title: 'భద్రత, SOS & గోప్యతా కన్సోల్',
    subtitle:
      'SOS హెచ్చరికలు, మాస్క్ చేసిన ఘటనల లాగ్, ₹0 రుసుము వర్కర్ అప్పీళ్లు మరియు DPDP గోప్యతా నియంత్రణలు.',
    unauthPrompt:
      'భద్రత, SOS, అప్పీళ్లు మరియు DPDP నియంత్రణల కోసం సక్రియ సెషన్‌తో సైన్ ఇన్ చేయండి.',
    zeroFeePill: '₹0 వర్కర్ ఫీజు · డైరెక్ట్ DBT',
    noPiiPill: 'GPS లేదు / వ్యక్తిగత ID లేదు',
    refreshBtn: 'డేటా రిఫ్రెష్',
    retryBtn: 'మళ్లీ ప్రయత్నించు',
    lastVerifiedLabel: 'చివరి ధృవీకరణ',
    syncUnknown: 'ధృవీకరించబడలేదు · లోడ్ అవసరం',
    syncVerifying: 'సింక్ అవుతోంది · రికార్డులు తనిఖీ',
    syncVerified: 'ధృవీకరించిన స్నాప్‌షాట్',
    syncStale: 'పాత డేటా · రిఫ్రెష్ అవసరం',
    syncUnavailable: 'అందుబాటులో లేదు',
    resourceUnavailable:
      'సర్వర్ నుండి రికార్డులు నిర్ధారించలేకపోయాము (తెలియకపోవడం సున్నా కాదు).',
    resourceLoading: 'సర్వర్ రికార్డులు తనిఖీ చేస్తోంది…',
    tabs: {
      summary: 'సారాంశం & జోన్లు',
      sos: 'SOS హెచ్చరికలు',
      incidents: 'ఘటనలు',
      appeals: 'వర్కర్ అప్పీళ్లు',
      dpdp: 'DPDP గోప్యత',
    },
    kpiUnackedSos: 'ధృవీకరించని SOS హెచ్చరికలు',
    kpiTotalSosPrefix: 'మొత్తం SOS',
    kpiAckedPrefix: 'ధృవీకరించినవి',
    kpiOpenIncidents: 'తెరిచి ఉన్న ఘటనలు',
    kpiReviewPrefix: 'సమీక్ష',
    kpiClosedPrefix: 'మూసివేసినవి',
    kpiOpenAppeals: 'తెరిచి ఉన్న అప్పీళ్లు',
    kpiAppealsPrivateHint: 'వర్కర్ & అడ్మిన్ ప్రైవేట్ న్యాయ ఛానల్',
    kpiAppealsZeroFeeHint: '₹0 రుసుము అప్పీల్ క్యూ',
    kpiPendingDpdp: 'పెండింగ్ DPDP అభ్యర్థనలు',
    poshAcked: 'POSH చార్టర్: ధృవీకరించబడింది',
    poshPending: 'POSH చార్టర్: పెండింగ్',
    privacyStatutoryHint: 'గోప్యత & చట్టబద్ధ సమ్మతి',
    m3SectionTitle: 'M3 k>=5 కోర్స్ జోన్ సాంద్రత',
    m3SectionDesc:
      'కోర్స్ బ్యాండ్‌లు (<5, 5-9, 10-14, 15+, UNKNOWN) మాత్రమే. ఖచ్చితమైన సంఖ్య లేదా GPS చూపబడదు; తెలియకపోవడం సున్నా కాదు.',
    m3NoZones: 'ఈ టెనెంట్ కోసం ఇంకా జియోఫెన్స్ జోన్లు సెట్ కాలేదు.',
    m3ThresholdWithheld:
      'M3 k>=5 గోప్యతా పరిమితి ధృవీకరించబడలేదు — జోన్ డేటా నిలిపివేయబడింది.',
    m3ZoneCol: 'జోన్ కోడ్',
    m3BandCol: 'M3 బ్యాండ్',
    m3StatusCol: 'గోప్యతా స్థితి',
    m3BandVerified: 'K-అనానిమిటీ బ్యాండ్ ధృవీకరించబడింది',
    sosTriggerTitle: 'అత్యవసర వర్కర్ SOS పంపండి',
    sosPendingAckPill: 'రెస్పాండర్ నిర్ధారణ పెండింగ్‌లో ఉంది',
    sosRecordedPendingMsg: SOS_HONEST_RECORDED_PENDING_MESSAGE,
    sosNotSentBanner:
      'పంపబడలేదు: వివరాలను సరిచేసి మళ్లీ పంపండి లేదా వెంటనే 112 కు కాల్ చేయండి.',
    sosUnconfirmedBanner:
      'డెలివరీ నిర్ధారించబడలేదు: సర్వర్ నిర్ధారణ అందలేదు. అదే కీతో మళ్లీ ప్రయత్నించండి లేదా వెంటనే 112 కు కాల్ చేయండి.',
    sosCall112Btn: '112 అత్యవసర కాల్',
    sosRetrySameKeyBtn: 'అదే SOS మళ్లీ పంపండి',
    sosZoneLabel: 'వేదిక జోన్ పేరు (GPS అక్షాంశాలు వద్దు)',
    sosZonePlaceholder: 'స్థూల జోన్ పేరు నమోదు చేయండి (ఉదా. బాంక్వెట్ ఎంట్రీ)',
    sosBookingLabel: 'షిఫ్ట్ బుకింగ్ (ఐచ్ఛికం)',
    sosGeneralBookingOption: 'సాధారణ వేదిక SOS',
    sosSubmitBtn: 'SOS పంపండి',
    sosSendingBtn: 'SOS పంపుతోంది…',
    sosListTitle: 'నమోదైన SOS హెచ్చరికలు',
    sosEmptyScope: 'ఈ పరిధిలో SOS హెచ్చరికలు లేవు.',
    sosZonePrefix: 'జోన్',
    sosLatestAckPrefix: 'తాజా నిర్ధారణ',
    sosAckBtn: 'SOS తక్షణమే ధృవీకరించండి',
    sosAckingBtn: 'ధృవీకరిస్తోంది…',
    sosAckNotePlaceholder: 'ఐచ్ఛిక నోట్ (ఖాళీగా ఉంచితే తక్షణ ధృవీకరణ, లేదా 3–300 అక్షరాలు)',
    sosAckSuccess: 'SOS తక్షణమే ధృవీకరించబడింది (MFA వేచి లేకుండా).',
    sosImmediateBadge: 'తక్షణ ధృవీకరణ · MFA లేదు',
    sosLoadMoreBtn: 'మరిన్ని SOS హెచ్చరికలు',
    incidentCreateTitle: 'భద్రతా ఘటన నమోదు',
    incidentRefLabel: 'మాస్క్ రిఫరెన్స్ (ఉదా. INC-A1B2C3)',
    incidentCategoryLabel: 'వర్గం',
    incidentGeneralOption: 'సాధారణ వేదిక ఘటన',
    incidentSummaryLabel: 'వివరణ (3–300 అక్షరాలు, PII/GPS లేకుండా)',
    incidentSummaryPlaceholder: 'ఉదా. సర్వీస్ కారిడార్ ఫ్లోర్ శుభ్రం చేయబడింది.',
    incidentSubmitBtn: 'ఘటన నమోదు చేయి',
    incidentSubmittingBtn: 'నమోదు అవుతోంది…',
    incidentRegisterTitle: 'ఘటనల రిజిస్టర్',
    incidentEmptyScope: 'ఈ పరిధిలో ఘటనలు నమోదు కాలేదు.',
    incidentDraftPlaceholder: 'సమీక్ష లేదా మూసివేత కారణం (5–300 అక్షరాలు)',
    incidentLoadMoreBtn: 'మరిన్ని ఘటనలు',
    proposeBtn: 'సమీక్ష ప్రతిపాదించు',
    closeIncidentBtn: 'మూసివేత ఖరారు (5-నిమి MFA)',
    appealCreateTitle: '₹0 వర్కర్ న్యాయ అప్పీల్',
    appealZeroFeePill: 'ఎల్లప్పుడూ ₹0 ఫీజు',
    appealKindLabel: 'అప్పీల్ రకం',
    appealGeneralOption: 'సాధారణ షిఫ్ట్ అప్పీల్',
    appealReasonLabel: 'కారణం (5–300 అక్షరాలు, PII/GPS లేకుండా)',
    appealReasonPlaceholder: 'ఉదా. నెట్‌వర్క్ అంతరాయంతో గేట్ స్కాన్ ఆలస్యమైంది.',
    appealSubmitBtn: 'అప్పీల్ సమర్పించు',
    appealSubmittingBtn: 'సమర్పిస్తోంది…',
    appealListTitle: 'వర్కర్ న్యాయ అప్పీళ్లు',
    appealFilterLabels: { ALL: 'అన్నీ', OPEN: 'తెరిచినవి', RESOLVED: 'పరిష్కరించినవి' },
    appealEmptyFilter: 'ఈ ఫిల్టర్‌కు అప్పీళ్లు లేవు.',
    appealOutcomePrefix: 'ఫలితం',
    appealDraftPlaceholder: 'సమీక్ష లేదా తీర్పు నోట్ (5–300 అక్షరాలు)',
    appealLoadMoreBtn: 'మరిన్ని అప్పీళ్లు',
    upholdBtn: 'అప్పీల్ ఆమోదించు (MFA)',
    dismissBtn: 'అప్పీల్ తిరస్కరించు (MFA)',
    makerCheckerLockHint:
      'Maker != Checker నియమం: మీ ప్రతిపాదనను మీరే తుది నిర్ణయం చేయలేరు.',
    dpdpConsentTitle: 'DPDP సమ్మతి నమోదు / ఉపసంహరణ',
    dpdpPurposeLabel: 'వినియోగ ఉద్దేశ్యం',
    dpdpActionTypeLabel: 'చర్య రకం',
    dpdpConsentOptions: {
      CONSENT: 'CONSENT (అనుమతి)',
      WITHDRAW: 'WITHDRAW (ఉపసంహరణ)',
      EXPORT: 'EXPORT (కాపీ)',
    },
    dpdpRequestTitle: 'డేటా ఎగుమతి / తొలగింపు అభ్యర్థన',
    dpdpReqKindLabel: 'అభ్యర్థన రకం',
    dpdpKindOptions: { EXPORT: 'డేటా ఎగుమతి', ERASURE: 'డేటా తొలగింపు' },
    dpdpRetentionLabel: 'చట్టబద్ధ గడువు తేదీ (ఐచ్ఛికం)',
    dpdpReasonLabel: 'కారణ నోట్ (5–250 అక్షరాలు, PII/GPS లేకుండా)',
    dpdpReasonPlaceholder: 'ఉదా. షిఫ్ట్ సమ్మతి లాగ్‌ల సారాంశం కోరుతున్నాను.',
    dpdpLegalHoldCheckLabel: 'చట్టపరమైన లీగల్ హోల్డ్ గుర్తుంచు (తొలగింపు ఆపుతుంది)',
    dpdpHistoryTitlePrefix: 'గోప్యతా అభ్యర్థనలు',
    dpdpConsentsWord: 'సమ్మతులు',
    dpdpEmptyRequests: 'DPDP ఎగుమతి లేదా తొలగింపు అభ్యర్థనలు ఇంకా లేవు.',
    dpdpLegalHoldBadge: 'లీగల్ హోల్డ్',
    dpdpRetainPrefix: 'నిల్వ <=',
    dpdpLegalHoldLabel: 'లీగల్ హోల్డ్',
    dpdpDecisionPlaceholder: 'నిర్ణయ ఆడిట్ నోట్ (5–250 అక్షరాలు)',
    dpdpLoadMoreBtn: 'మరిన్ని DPDP అభ్యర్థనలు',
    dpdpPurposeCol: 'ఉద్దేశ్యం',
    dpdpTypeCol: 'రకం',
    dpdpLocaleCol: 'భాష',
    dpdpPolicyCol: 'పాలసీ',
    dpdpGrantedLabel: 'ఆమోదించబడింది',
    dpdpWithdrawnLabel: 'ఉపసంహరించబడింది',
    dpdpSubmitConsentBtn: 'సమ్మతి సేవ్ చేయి',
    dpdpSavingBtn: 'సేవ్ అవుతోంది…',
    dpdpSubmitRequestBtn: 'గోప్యతా అభ్యర్థన పంపు',
    dpdpSubmittingBtn: 'పంపుతోంది…',
    dpdpDecideBtn: 'DPDP నిర్ణయం నమోదు',
    mfaPromptTitle: '5-నిమిషాల MFA స్టెప్-అప్ ధృవీకరణ',
    mfaPromptDesc:
      'తుది మూసివేతలు, అప్పీల్ తీర్పులు మరియు DPDP COMPLETED/REJECTED కోసం నమోదు చేసిన TOTP MFA తప్పనిసరి.',
    mfaOpenSettingsBtn: 'MFA సెట్టింగ్స్ తెరువు',
    mfaTotpLabel: '6-అంకెల TOTP కోడ్ (ఇప్పటికే ధృవీకరించకపోతే అవసరం)',
    mfaNotEnrolledFailClosed:
      'MFA నమోదు అవసరం: MFA లేకుండా అడ్మిన్ తుది నిర్ణయాలు కొనసాగించలేరు.',
    mfaVerifyAndCommitBtn: 'ధృవీకరించి నమోదు చేయి',
    mfaVerifyingBtn: 'ధృవీకరిస్తోంది…',
    mfaCancelBtn: 'రద్దు',
    footerPoshReminder: 'POSH మరియు DPDP చట్టం 2023 నియమాలు సర్వర్‌లో అమలు అవుతాయి.',
    footerNoPiiReminder: 'టెక్స్ట్ లాగ్‌లలో ఆధార్, PAN, ఫోన్ లేదా ఖచ్చితమైన GPS అనుమతించబడదు.',
  },
  hi: {
    title: 'सुरक्षा, SOS और गोपनीयता कंसोल',
    subtitle:
      'SOS अलर्ट, मास्क्ड घटना लॉग, ₹0 शुल्क वर्कर अपील और DPDP 2023 सहमति/इरेज़र नियंत्रण।',
    unauthPrompt:
      'सुरक्षा, SOS, अपील और DPDP नियंत्रणों के लिए सक्रिय सत्र के साथ साइन इन करें।',
    zeroFeePill: '₹0 वर्कर शुल्क · डायरेक्ट DBT',
    noPiiPill: 'कोई GPS / कच्चा PII नहीं',
    refreshBtn: 'सुरक्षा डेटा रीफ़्रेश करें',
    retryBtn: 'पुनः प्रयास करें',
    lastVerifiedLabel: 'अंतिम सत्यापन',
    syncUnknown: 'असत्यापित · लोड आवश्यक',
    syncVerifying: 'सिंक हो रहा है · रिकॉर्ड जाँच',
    syncVerified: 'सत्यापित स्नैपशॉट',
    syncStale: 'पुराना डेटा · रीफ़्रेश आवश्यक',
    syncUnavailable: 'अनुपलब्ध',
    resourceUnavailable:
      'सर्वर से रिकॉर्ड सत्यापित नहीं हो सके (अज्ञात का अर्थ शून्य नहीं है)।',
    resourceLoading: 'सर्वर रिकॉर्ड जाँचे जा रहे हैं…',
    tabs: {
      summary: 'सारांश व ज़ोन',
      sos: 'SOS अलर्ट',
      incidents: 'घटनाएँ',
      appeals: 'वर्कर अपील',
      dpdp: 'DPDP गोपनीयता',
    },
    kpiUnackedSos: 'अस्वीकृत SOS अलर्ट',
    kpiTotalSosPrefix: 'कुल SOS',
    kpiAckedPrefix: 'स्वीकृत',
    kpiOpenIncidents: 'खुली घटनाएँ',
    kpiReviewPrefix: 'समीक्षा',
    kpiClosedPrefix: 'बंद',
    kpiOpenAppeals: 'खुली अपीलें',
    kpiAppealsPrivateHint: 'वर्कर व एडमिन निजी निष्पक्षता चैनल',
    kpiAppealsZeroFeeHint: '₹0 वर्कर शुल्क अपील कतार',
    kpiPendingDpdp: 'लंबित DPDP अनुरोध',
    poshAcked: 'POSH चार्टर: स्वीकृत',
    poshPending: 'POSH चार्टर: लंबित',
    privacyStatutoryHint: 'गोपनीयता व वैधानिक अनुपालन',
    m3SectionTitle: 'M3 k>=5 स्थूल ज़ोन आपूर्ति घनत्व',
    m3SectionDesc:
      'केवल स्थूल बैंड (<5, 5-9, 10-14, 15+, UNKNOWN)। सटीक संख्या या GPS कभी साझा नहीं होते; अज्ञात शून्य नहीं है।',
    m3NoZones: 'इस टेनेंट के लिए अभी कोई जियोफ़ेंस ज़ोन कॉन्फ़िगर नहीं है।',
    m3ThresholdWithheld:
      'M3 k>=5 गोपनीयता सीमा सत्यापित नहीं है — ज़ोन आँकड़े रोके गए हैं।',
    m3ZoneCol: 'ज़ोन कोड',
    m3BandCol: 'M3 आपूर्ति बैंड',
    m3StatusCol: 'गोपनीयता स्थिति',
    m3BandVerified: 'K-गुमनामी बैंड सत्यापित',
    sosTriggerTitle: 'तत्काल वर्कर SOS भेजें',
    sosPendingAckPill: 'रिस्पॉन्डर पुष्टि लंबित',
    sosRecordedPendingMsg: SOS_HONEST_RECORDED_PENDING_MESSAGE,
    sosNotSentBanner:
      'नहीं भेजा गया: विवरण सुधारें या तुरंत आपातकालीन नंबर 112 पर कॉल करें।',
    sosUnconfirmedBanner:
      'डिलीवरी अपुष्ट: सर्वर पुष्टि नहीं मिली। उसी अनुरोध कुंजी से पुनः प्रयास करें या तुरंत 112 पर कॉल करें।',
    sosCall112Btn: '112 आपातकालीन कॉल',
    sosRetrySameKeyBtn: 'वही SOS पुनः भेजें',
    sosZoneLabel: 'स्थूल वेन्यू ज़ोन (सटीक GPS नहीं)',
    sosZonePlaceholder: 'स्थूल ज़ोन दर्ज करें (उदा. बैंक्वेट प्रवेश / सर्विस कॉरिडोर)',
    sosBookingLabel: 'शिफ़्ट बुकिंग (वैकल्पिक)',
    sosGeneralBookingOption: 'सामान्य वेन्यू SOS',
    sosSubmitBtn: 'SOS भेजें',
    sosSendingBtn: 'SOS भेजा जा रहा है…',
    sosListTitle: 'दर्ज SOS अलर्ट',
    sosEmptyScope: 'इस दायरे में कोई SOS अलर्ट दर्ज नहीं है।',
    sosZonePrefix: 'ज़ोन',
    sosLatestAckPrefix: 'नवीनतम पुष्टि',
    sosAckBtn: 'तुरंत SOS स्वीकार करें',
    sosAckingBtn: 'स्वीकार किया जा रहा है…',
    sosAckNotePlaceholder: 'वैकल्पिक टिप्पणी (तुरंत पुष्टि के लिए खाली छोड़ें, या 3–300 सुरक्षित अक्षर)',
    sosAckSuccess: 'SOS तुरंत स्वीकृत (बिना MFA प्रतीक्षा)।',
    sosImmediateBadge: 'तत्काल पुष्टि · बिना MFA प्रतीक्षा',
    sosLoadMoreBtn: 'और SOS अलर्ट लोड करें',
    incidentCreateTitle: 'सुरक्षा घटना दर्ज करें',
    incidentRefLabel: 'मास्क्ड संदर्भ (उदा. INC-A1B2C3)',
    incidentCategoryLabel: 'श्रेणी',
    incidentGeneralOption: 'सामान्य वेन्यू घटना',
    incidentSummaryLabel: 'सुरक्षित सारांश (3–300 अक्षर, PII/GPS नहीं)',
    incidentSummaryPlaceholder: 'उदा. सर्विस कॉरिडोर का फर्श साफ किया गया; कोई चोट नहीं।',
    incidentSubmitBtn: 'घटना दर्ज करें',
    incidentSubmittingBtn: 'दर्ज हो रहा है…',
    incidentRegisterTitle: 'घटना रजिस्टर',
    incidentEmptyScope: 'इस दायरे में कोई घटना दर्ज नहीं है।',
    incidentDraftPlaceholder: 'समीक्षा या समापन कारण (5–300 सुरक्षित अक्षर)',
    incidentLoadMoreBtn: 'और घटनाएँ लोड करें',
    proposeBtn: 'समीक्षा प्रस्तावित करें',
    closeIncidentBtn: 'समापन पक्का करें (5-मि MFA)',
    appealCreateTitle: '₹0 वर्कर निष्पक्षता अपील',
    appealZeroFeePill: 'सदैव ₹0 शुल्क',
    appealKindLabel: 'अपील प्रकार',
    appealGeneralOption: 'सामान्य शिफ़्ट अपील',
    appealReasonLabel: 'अपील कारण (5–300 अक्षर, PII/GPS नहीं)',
    appealReasonPlaceholder: 'उदा. लॉबी नेटवर्क ड्रॉप के कारण गेट स्कैन कतार में रहा।',
    appealSubmitBtn: 'अपील जमा करें',
    appealSubmittingBtn: 'जमा हो रहा है…',
    appealListTitle: 'वर्कर निष्पक्षता अपीलें',
    appealFilterLabels: { ALL: 'सभी', OPEN: 'खुली', RESOLVED: 'निपटाई गई' },
    appealEmptyFilter: 'इस फ़िल्टर से कोई अपील मेल नहीं खाती।',
    appealOutcomePrefix: 'परिणाम',
    appealDraftPlaceholder: 'समीक्षा या निर्णय टिप्पणी (5–300 सुरक्षित अक्षर)',
    appealLoadMoreBtn: 'और अपीलें लोड करें',
    upholdBtn: 'अपील स्वीकारें (MFA)',
    dismissBtn: 'अपील खारिज करें (MFA)',
    makerCheckerLockHint:
      'Maker != Checker नियम: आप अपने स्वयं के प्रस्ताव पर अंतिम निर्णय नहीं ले सकते।',
    dpdpConsentTitle: 'DPDP सहमति दर्ज या वापस लें',
    dpdpPurposeLabel: 'प्रोसेसिंग उद्देश्य',
    dpdpActionTypeLabel: 'कार्रवाई प्रकार',
    dpdpConsentOptions: {
      CONSENT: 'CONSENT (अनुमति)',
      WITHDRAW: 'WITHDRAW (वापसी)',
      EXPORT: 'EXPORT (प्रति)',
    },
    dpdpRequestTitle: 'डेटा निर्यात / विलोपन अनुरोध',
    dpdpReqKindLabel: 'अनुरोध प्रकार',
    dpdpKindOptions: { EXPORT: 'डेटा निर्यात', ERASURE: 'डेटा विलोपन' },
    dpdpRetentionLabel: 'वैधानिक प्रतिधारण तिथि (वैकल्पिक)',
    dpdpReasonLabel: 'कारण नोट (5–250 अक्षर, PII/GPS नहीं)',
    dpdpReasonPlaceholder: 'उदा. शिफ़्ट सहमति लॉग का सारांश अनुरोधित।',
    dpdpLegalHoldCheckLabel: 'सक्रिय वैधानिक लीगल होल्ड चिह्नित करें (विलोपन रोकता है)',
    dpdpHistoryTitlePrefix: 'गोपनीयता अनुरोध',
    dpdpConsentsWord: 'सहमतियाँ',
    dpdpEmptyRequests: 'अभी तक कोई DPDP निर्यात या विलोपन अनुरोध जमा नहीं हुआ।',
    dpdpLegalHoldBadge: 'लीगल होल्ड',
    dpdpRetainPrefix: 'प्रतिधारण <=',
    dpdpLegalHoldLabel: 'लीगल होल्ड',
    dpdpDecisionPlaceholder: 'निर्णय ऑडिट नोट (5–250 सुरक्षित अक्षर)',
    dpdpLoadMoreBtn: 'और DPDP अनुरोध लोड करें',
    dpdpPurposeCol: 'उद्देश्य',
    dpdpTypeCol: 'प्रकार',
    dpdpLocaleCol: 'भाषा',
    dpdpPolicyCol: 'नीति',
    dpdpGrantedLabel: 'स्वीकृत',
    dpdpWithdrawnLabel: 'वापस ली गई',
    dpdpSubmitConsentBtn: 'सहमति सहेजें',
    dpdpSavingBtn: 'सहेजा जा रहा है…',
    dpdpSubmitRequestBtn: 'गोपनीयता अनुरोध भेजें',
    dpdpSubmittingBtn: 'भेजा जा रहा है…',
    dpdpDecideBtn: 'DPDP निर्णय दर्ज करें',
    mfaPromptTitle: '5-मिनट MFA स्टेप-अप सत्यापन',
    mfaPromptDesc:
      'अंतिम समापन, अपील निर्णय और DPDP COMPLETED/REJECTED के लिए नामांकित TOTP MFA स्टेप-अप आवश्यक है।',
    mfaOpenSettingsBtn: 'MFA सेटिंग्स खोलें',
    mfaTotpLabel: '6-अंकों का TOTP कोड (यदि सत्र में सत्यापित नहीं है तो आवश्यक)',
    mfaNotEnrolledFailClosed:
      'MFA नामांकन आवश्यक: नामांकित MFA के बिना एडमिन अंतिम निर्णय आगे नहीं बढ़ सकते।',
    mfaVerifyAndCommitBtn: 'सत्यापित कर निर्णय सहेजें',
    mfaVerifyingBtn: 'सत्यापन जारी…',
    mfaCancelBtn: 'रद्द करें',
    footerPoshReminder: 'POSH गरिमा चार्टर और DPDP अधिनियम 2023 नियंत्रण सर्वर पर लागू हैं।',
    footerNoPiiReminder: 'टेक्स्ट लॉग में कच्चा आधार, PAN, फ़ोन या सटीक GPS प्रतिबंधित है।',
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

type ResourceMeta = {
  status: SafetyResourceStatus;
  error: string | null;
};

type ResourceKey = 'summary' | 'sos' | 'incidents' | 'appeals' | 'dpdp';

const INITIAL_RESOURCE_META: ResourceMeta = { status: 'idle', error: null };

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
  const ft = useFeatureText();
  const { lang, locale } = useI18n();
  const copy = useFeatureCopy('safety', SAFETY_PANEL_COPY[lang] ?? SAFETY_PANEL_COPY.en);

  const panelUid = useId();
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

  const isAuthenticated = Boolean(
    authUser && (authToken || authToken === 'COOKIE_SESSION' || authUser.sub)
  );
  const principalKey =
    authUser && isAuthenticated ? `${authUser.tenantId}:${authUser.sub}:${authUser.role}` : '';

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
  const [summaryMeta, setSummaryMeta] = useState<ResourceMeta>(INITIAL_RESOURCE_META);

  const [incidents, setIncidents] = useState<ClientSafetyIncidentItem[]>([]);
  const [incidentsCursor, setIncidentsCursor] = useState<string | null>(null);
  const [incidentsMeta, setIncidentsMeta] = useState<ResourceMeta>(INITIAL_RESOURCE_META);

  const [sosEvents, setSosEvents] = useState<ClientSafetySosItem[]>([]);
  const [sosCursor, setSosCursor] = useState<string | null>(null);
  const [sosMeta, setSosMeta] = useState<ResourceMeta>(INITIAL_RESOURCE_META);

  const [appeals, setAppeals] = useState<ClientSafetyAppealItem[]>([]);
  const [appealsCursor, setAppealsCursor] = useState<string | null>(null);
  const [appealsMeta, setAppealsMeta] = useState<ResourceMeta>(INITIAL_RESOURCE_META);

  const [consents, setConsents] = useState<ClientDpdpConsentItem[]>([]);
  const [dpdpRequests, setDpdpRequests] = useState<ClientDpdpRequestItem[]>([]);
  const [dpdpCursor, setDpdpCursor] = useState<string | null>(null);
  const [dpdpMeta, setDpdpMeta] = useState<ResourceMeta>(INITIAL_RESOURCE_META);

  const [loading, setLoading] = useState(false);
  const [lastVerifiedAtMs, setLastVerifiedAtMs] = useState<number | null>(null);
  const [isSyncStale, setIsSyncStale] = useState(false);
  const [actionStatus, setActionStatus] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Forms
  const [sosZoneInput, setSosZoneInput] = useState(() =>
    deriveInitialCoarseZone(bookings, selectedBookingId)
  );
  const [sosBookingInput, setSosBookingInput] = useState<string>(selectedBookingId ?? '');
  const [sosIdemKey, setSosIdemKey] = useState<string>(() => makeSafetyIdemKey('sos'));
  const [sosDeliveryState, setSosDeliveryState] = useState<SosDeliveryOutcome>('IDLE');
  const [sosDeliveryDetail, setSosDeliveryDetail] = useState<string | null>(null);
  const [sosPendingPayload, setSosPendingPayload] = useState<{
    bookingId: string | null;
    coarseZone: string;
    idempotencyKey: string;
  } | null>(null);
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

  // MFA step-up drawer state (no manual grant paste fallback)
  const [pendingMfa, setPendingMfa] = useState<PendingMfaDecision | null>(null);
  const [mfaTotpCode, setMfaTotpCode] = useState('');
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaError, setMfaError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const loadMoreAbortRef = useRef<AbortController | null>(null);
  const sosAbortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);
  const principalKeyRef = useRef(principalKey);
  const principalGenRef = useRef(0);
  const paginationGenRef = useRef<Record<'sos' | 'incidents' | 'appeals' | 'dpdp', number>>({
    sos: 0,
    incidents: 0,
    appeals: 0,
    dpdp: 0,
  });

  const tabRefs = useRef<Partial<Record<SafetySection, HTMLButtonElement | null>>>({});
  const mfaTotpInputRef = useRef<HTMLInputElement | null>(null);
  const mfaTriggerRef = useRef<HTMLElement | null>(null);

  principalKeyRef.current = principalKey;

  const isStaleRequest = useCallback(
    (reqPrincipalKey: string, reqGen: number, signal?: AbortSignal | null): boolean => {
      if (!mountedRef.current) return true;
      if (signal?.aborted) return true;
      if (principalKeyRef.current !== reqPrincipalKey) return true;
      if (principalGenRef.current !== reqGen) return true;
      return false;
    },
    []
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      loadMoreAbortRef.current?.abort();
      sosAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (selectedBookingId) {
      setSosBookingInput((prev) => prev || selectedBookingId);
      setIncBookingInput((prev) => prev || selectedBookingId);
      setAppealBookingInput((prev) => prev || selectedBookingId);
    }
  }, [selectedBookingId]);

  useEffect(() => {
    if (lastVerifiedAtMs === null) {
      setIsSyncStale(false);
      return;
    }
    setIsSyncStale(false);
    const timer = window.setTimeout(() => {
      if (mountedRef.current) {
        setIsSyncStale(true);
      }
    }, SAFETY_SYNC_STALE_TTL_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [lastVerifiedAtMs]);

  useEffect(() => {
    if (pendingMfa) {
      const raf = window.requestAnimationFrame(() => {
        mfaTotpInputRef.current?.focus();
      });
      return () => {
        window.cancelAnimationFrame(raf);
      };
    }
    return undefined;
  }, [pendingMfa]);

  const closeMfaDrawerAndRestoreFocus = useCallback(() => {
    setPendingMfa(null);
    setMfaTotpCode('');
    setMfaError(null);
    const trigger = mfaTriggerRef.current;
    mfaTriggerRef.current = null;
    if (trigger && typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        if (mountedRef.current && trigger.isConnected) {
          trigger.focus();
        }
      });
    }
  }, []);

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

  const loadAllSafetyData = useCallback(
    async (target: 'all' | ResourceKey = 'all') => {
      if (!authUser || !isAuthenticated || !principalKey) return;
      const reqPrincipalKey = principalKey;
      const reqGen = principalGenRef.current;

      if (target === 'all') {
        abortRef.current?.abort();
      }
      const controller = new AbortController();
      if (target === 'all') {
        abortRef.current = controller;
      }
      const seq = ++seqRef.current;
      const canFetchAppeals = authUser.role === 'WORKER' || authUser.role === 'ADMIN';
      const targets: ResourceKey[] =
        target === 'all'
          ? canFetchAppeals
            ? ['summary', 'sos', 'incidents', 'dpdp', 'appeals']
            : ['summary', 'sos', 'incidents', 'dpdp']
          : [target];

      if (target === 'all') {
        setLoading(true);
      }
      if (targets.includes('summary')) {
        setSummaryMeta((prev) => ({ status: 'loading', error: prev.error }));
      }
      if (targets.includes('sos')) {
        setSosMeta((prev) => ({ status: 'loading', error: prev.error }));
      }
      if (targets.includes('incidents')) {
        setIncidentsMeta((prev) => ({ status: 'loading', error: prev.error }));
      }
      if (targets.includes('dpdp')) {
        setDpdpMeta((prev) => ({ status: 'loading', error: prev.error }));
      }
      if (targets.includes('appeals')) {
        if (canFetchAppeals) {
          setAppealsMeta((prev) => ({ status: 'loading', error: prev.error }));
        } else {
          setAppeals([]);
          setAppealsCursor(null);
          setAppealsMeta({ status: 'restricted', error: null });
        }
      }
      if (!canFetchAppeals && target === 'all') {
        setAppeals([]);
        setAppealsCursor(null);
        setAppealsMeta({ status: 'restricted', error: null });
      }

      const fetchEndpoint = async (key: ResourceKey, url: string) => {
        const res = await fetch(url, {
          method: 'GET',
          credentials: 'include',
          headers: buildCookieRequestHeaders({ method: 'GET' }),
          signal: controller.signal,
        });
        const json: unknown = await res.json().catch(() => null);
        return { key, res, json };
      };

      const jobKeys: ResourceKey[] = [];
      const jobList: Promise<{ key: ResourceKey; res: Response; json: unknown }>[] = [];
      if (targets.includes('summary')) {
        jobKeys.push('summary');
        jobList.push(fetchEndpoint('summary', '/api/v1/safety/summary'));
      }
      if (targets.includes('sos')) {
        jobKeys.push('sos');
        jobList.push(fetchEndpoint('sos', '/api/v1/safety/sos?limit=25&sortBy=createdAt'));
      }
      if (targets.includes('incidents')) {
        jobKeys.push('incidents');
        jobList.push(fetchEndpoint('incidents', '/api/v1/safety/incidents?limit=25&sortBy=createdAt'));
      }
      if (targets.includes('dpdp')) {
        jobKeys.push('dpdp');
        jobList.push(fetchEndpoint('dpdp', '/api/v1/safety/dpdp?limit=25&sortBy=createdAt'));
      }
      if (targets.includes('appeals') && canFetchAppeals) {
        jobKeys.push('appeals');
        jobList.push(fetchEndpoint('appeals', '/api/v1/safety/appeals?limit=25&sortBy=createdAt'));
      }

      try {
        const settled = await Promise.allSettled(jobList);
        if (isStaleRequest(reqPrincipalKey, reqGen, controller.signal)) {
          return;
        }
        if (target === 'all' && seq !== seqRef.current) {
          return;
        }

        let anyVerifiedNow = false;
        let authRevoked = false;

        const setResourceError = (key: ResourceKey, message: string) => {
          const next: ResourceMeta = { status: 'error', error: message };
          if (key === 'summary') setSummaryMeta(next);
          else if (key === 'sos') setSosMeta(next);
          else if (key === 'incidents') setIncidentsMeta(next);
          else if (key === 'appeals') setAppealsMeta(next);
          else setDpdpMeta(next);
        };

        for (let idx = 0; idx < settled.length; idx++) {
          const entry = settled[idx];
          if (entry.status === 'rejected') {
            const errKey = jobKeys[idx];
            const reasonMsg =
              entry.reason instanceof Error
                ? entry.reason.message
                : 'Unable to reach safety endpoint.';
            if (errKey) {
              setResourceError(errKey, reasonMsg);
            }
            continue;
          }

          const { key, res, json } = entry.value;
          if (!res.ok) {
            const err = readSafetyServerError(json, res.status);
            if (!authRevoked && checkSessionRevoked(res.status, err.code)) {
              authRevoked = true;
            }
            setResourceError(key, `${err.code}: ${err.message}`);
            continue;
          }

          if (key === 'summary') {
            const parsed = validateSafetySummaryResponse(json);
            if (!parsed.ok) {
              setResourceError('summary', parsed.reason);
            } else {
              setSummary(parsed.value.summary);
              setSummaryMeta({ status: 'loaded', error: null });
              anyVerifiedNow = true;
            }
          } else if (key === 'sos') {
            const parsed = validateSafetySosResponse(json);
            if (!parsed.ok) {
              setResourceError('sos', parsed.reason);
            } else {
              paginationGenRef.current.sos += 1;
              setSosEvents(parsed.value.items);
              setSosCursor(parsed.value.nextCursor);
              setSosMeta({ status: 'loaded', error: null });
              anyVerifiedNow = true;
            }
          } else if (key === 'incidents') {
            const parsed = validateSafetyIncidentsResponse(json);
            if (!parsed.ok) {
              setResourceError('incidents', parsed.reason);
            } else {
              paginationGenRef.current.incidents += 1;
              setIncidents(parsed.value.items);
              setIncidentsCursor(parsed.value.nextCursor);
              setIncidentsMeta({ status: 'loaded', error: null });
              anyVerifiedNow = true;
            }
          } else if (key === 'dpdp') {
            const parsed = validateSafetyDpdpResponse(json);
            if (!parsed.ok) {
              setResourceError('dpdp', parsed.reason);
            } else {
              paginationGenRef.current.dpdp += 1;
              setConsents(parsed.value.consents);
              setDpdpRequests(parsed.value.requests);
              setDpdpCursor(parsed.value.nextCursor);
              setDpdpMeta({ status: 'loaded', error: null });
              anyVerifiedNow = true;
            }
          } else if (key === 'appeals') {
            const parsed = validateSafetyAppealsResponse(json);
            if (!parsed.ok) {
              setResourceError('appeals', parsed.reason);
            } else {
              paginationGenRef.current.appeals += 1;
              setAppeals(parsed.value.items);
              setAppealsCursor(parsed.value.nextCursor);
              setAppealsMeta({ status: 'loaded', error: null });
              anyVerifiedNow = true;
            }
          }
        }

        if (!authRevoked && anyVerifiedNow) {
          setLastVerifiedAtMs(Date.now());
          setIsSyncStale(false);
        }
      } finally {
        if (
          mountedRef.current &&
          principalKeyRef.current === reqPrincipalKey &&
          principalGenRef.current === reqGen &&
          (target !== 'all' || seq === seqRef.current)
        ) {
          setLoading(false);
        }
      }
    },
    [authUser, isAuthenticated, principalKey, checkSessionRevoked, isStaleRequest]
  );

  // Full state + abort reset on principal/tenant/role change (P1-07)
  useEffect(() => {
    abortRef.current?.abort();
    loadMoreAbortRef.current?.abort();
    sosAbortRef.current?.abort();
    principalGenRef.current += 1;
    paginationGenRef.current.sos += 1;
    paginationGenRef.current.incidents += 1;
    paginationGenRef.current.appeals += 1;
    paginationGenRef.current.dpdp += 1;

    setSummary(null);
    setSummaryMeta(INITIAL_RESOURCE_META);
    setIncidents([]);
    setIncidentsCursor(null);
    setIncidentsMeta(INITIAL_RESOURCE_META);
    setSosEvents([]);
    setSosCursor(null);
    setSosMeta(INITIAL_RESOURCE_META);
    setAppeals([]);
    setAppealsCursor(null);
    setAppealsMeta(INITIAL_RESOURCE_META);
    setConsents([]);
    setDpdpRequests([]);
    setDpdpCursor(null);
    setDpdpMeta(INITIAL_RESOURCE_META);

    setLoading(false);
    setLastVerifiedAtMs(null);
    setIsSyncStale(false);
    setActionStatus(null);
    setActionError(null);
    setBusyKey(null);

    setSosZoneInput(deriveInitialCoarseZone(bookings, selectedBookingId));
    setSosBookingInput(selectedBookingId ?? '');
    setSosIdemKey(makeSafetyIdemKey('sos'));
    setSosDeliveryState('IDLE');
    setSosDeliveryDetail(null);
    setSosPendingPayload(null);
    setAckNotes({});

    setIncRefInput(makeDefaultMaskedRef());
    setIncBookingInput(selectedBookingId ?? '');
    setIncSummaryInput('');
    setIncIdemKey(makeSafetyIdemKey('inc'));
    setIncDraftReasons({});

    setAppealBookingInput(selectedBookingId ?? '');
    setAppealReasonInput('');
    setAppealDraftReasons({});

    setDpdpReqReasonInput('');
    setDpdpLegalHoldInput(false);
    setDpdpRetentionInput('');
    setDpdpDecisionDrafts({});

    setPendingMfa(null);
    setMfaTotpCode('');
    setMfaBusy(false);
    setMfaError(null);

    if (authUser && isAuthenticated && principalKey) {
      void loadAllSafetyData('all');
    }
    // Intentionally reset & reload strictly on principalKey change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [principalKey]);

  const loadMoreResource = async (kind: 'sos' | 'incidents' | 'appeals' | 'dpdp') => {
    if (!authUser || !isAuthenticated || !principalKey) return;
    const cursor =
      kind === 'sos'
        ? sosCursor
        : kind === 'incidents'
          ? incidentsCursor
          : kind === 'appeals'
            ? appealsCursor
            : dpdpCursor;
    if (!cursor || (kind === 'appeals' && authUser.role !== 'WORKER' && authUser.role !== 'ADMIN')) {
      return;
    }

    const reqPrincipalKey = principalKey;
    const reqGen = principalGenRef.current;
    const pageGen = paginationGenRef.current[kind];
    loadMoreAbortRef.current?.abort();
    const controller = new AbortController();
    loadMoreAbortRef.current = controller;

    setBusyKey(`more-${kind}`);
    setActionError(null);
    try {
      const res = await fetch(
        `/api/v1/safety/${kind}?limit=25&sortBy=createdAt&cursor=${encodeURIComponent(cursor)}`,
        {
          method: 'GET',
          credentials: 'include',
          headers: buildCookieRequestHeaders({ method: 'GET' }),
          signal: controller.signal,
        }
      );
      if (isStaleRequest(reqPrincipalKey, reqGen, controller.signal)) return;
      if (paginationGenRef.current[kind] !== pageGen) return;

      const json: unknown = await res.json().catch(() => null);
      if (isStaleRequest(reqPrincipalKey, reqGen, controller.signal)) return;
      if (paginationGenRef.current[kind] !== pageGen) return;

      if (!res.ok) {
        const err = readSafetyServerError(json, res.status);
        if (checkSessionRevoked(res.status, err.code)) return;
        setActionError(`${err.code}: ${err.message}`);
        return;
      }

      if (kind === 'sos') {
        const p = validateSafetySosResponse(json);
        if (!p.ok) {
          setActionError(p.reason);
          return;
        }
        setSosEvents((prev) => [...prev, ...p.value.items]);
        setSosCursor(p.value.nextCursor);
      } else if (kind === 'incidents') {
        const p = validateSafetyIncidentsResponse(json);
        if (!p.ok) {
          setActionError(p.reason);
          return;
        }
        setIncidents((prev) => [...prev, ...p.value.items]);
        setIncidentsCursor(p.value.nextCursor);
      } else if (kind === 'appeals') {
        const p = validateSafetyAppealsResponse(json);
        if (!p.ok) {
          setActionError(p.reason);
          return;
        }
        setAppeals((prev) => [...prev, ...p.value.items]);
        setAppealsCursor(p.value.nextCursor);
      } else {
        const p = validateSafetyDpdpResponse(json);
        if (!p.ok) {
          setActionError(p.reason);
          return;
        }
        setDpdpRequests((prev) => [...prev, ...p.value.requests]);
        setDpdpCursor(p.value.nextCursor);
      }
    } catch (err) {
      if (isStaleRequest(reqPrincipalKey, reqGen, controller.signal)) return;
      setActionError(err instanceof Error ? err.message : ft("safety.err.loadMoreFailed", "Failed loading additional records."));
    } finally {
      if (mountedRef.current && principalKeyRef.current === reqPrincipalKey && principalGenRef.current === reqGen) {
        setBusyKey((curr) => (curr === `more-${kind}` ? null : curr));
      }
    }
  };

  const postSafetyMutation = async (
    path: string,
    body: Record<string, unknown>,
    stepUpToken?: string | null,
    options?: {
      timeoutMs?: number;
      externalAbortRef?: React.MutableRefObject<AbortController | null>;
    }
  ): Promise<
    | { ok: true; payload: unknown }
    | {
        ok: false;
        stage: 'HTTP' | 'TIMEOUT' | 'NETWORK' | 'ABORTED' | 'UNMOUNTED';
        status: number;
        code: string;
        message: string;
      }
  > => {
    const controller = new AbortController();
    if (options?.externalAbortRef) {
      options.externalAbortRef.current?.abort();
      options.externalAbortRef.current = controller;
    }

    let timedOut = false;
    const timeoutId =
      options?.timeoutMs && options.timeoutMs > 0
        ? window.setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, options.timeoutMs)
        : null;

    try {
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
        signal: controller.signal,
      });
      if (!mountedRef.current) {
        return {
          ok: false,
          stage: 'UNMOUNTED',
          status: 0,
          code: 'UNMOUNTED',
          message: 'Component unmounted',
        };
      }
      const json: unknown = await res.json().catch(() => null);
      if (!mountedRef.current) {
        return {
          ok: false,
          stage: 'UNMOUNTED',
          status: 0,
          code: 'UNMOUNTED',
          message: 'Component unmounted',
        };
      }
      if (!res.ok) {
        const err = readSafetyServerError(json, res.status);
        return { ok: false, stage: 'HTTP', status: res.status, ...err };
      }
      return { ok: true, payload: json };
    } catch (err) {
      if (!mountedRef.current) {
        return {
          ok: false,
          stage: 'UNMOUNTED',
          status: 0,
          code: 'UNMOUNTED',
          message: 'Component unmounted',
        };
      }
      if (timedOut) {
        return {
          ok: false,
          stage: 'TIMEOUT',
          status: 408,
          code: 'REQUEST_TIMEOUT',
          message: ft("safety.err.sosTimedOut", "SOS request timed out before server confirmation."),
        };
      }
      if (controller.signal.aborted) {
        return {
          ok: false,
          stage: 'ABORTED',
          status: 0,
          code: 'REQUEST_ABORTED',
          message: ft("safety.err.requestAborted", "Request superseded or cancelled."),
        };
      }
      return {
        ok: false,
        stage: 'NETWORK',
        status: 0,
        code: 'NETWORK_ERROR',
        message: err instanceof Error ? err.message : ft("safety.err.endpointUnreachable", "Unable to reach safety endpoint."),
      };
    } finally {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
      if (options?.externalAbortRef && options.externalAbortRef.current === controller) {
        options.externalAbortRef.current = null;
      }
    }
  };

  // --- Worker Trigger SOS (Bounded timeout, idempotent retry, honest pending ack) ---
  const executeSosSubmit = async (payload: {
    bookingId: string | null;
    coarseZone: string;
    idempotencyKey: string;
  }) => {
    const reqPrincipalKey = principalKey;
    const reqGen = principalGenRef.current;

    setBusyKey('sos-create');
    setSosDeliveryState('SENDING');
    setSosDeliveryDetail(null);
    setSosPendingPayload(payload);

    try {
      const res = await postSafetyMutation('/api/v1/safety/sos', payload, null, {
        timeoutMs: SAFETY_SOS_REQUEST_TIMEOUT_MS,
        externalAbortRef: sosAbortRef,
      });
      if (isStaleRequest(reqPrincipalKey, reqGen)) return;

      if (!res.ok) {
        if (res.stage === 'ABORTED' || res.stage === 'UNMOUNTED') {
          return;
        }
        if (checkSessionRevoked(res.status, res.code)) return;
        const failureKind = classifySosFailureOutcome({
          stage: res.stage === 'HTTP' ? 'HTTP' : res.stage === 'TIMEOUT' ? 'TIMEOUT' : 'NETWORK',
          httpStatus: res.status,
        });
        setSosDeliveryState(failureKind);
        setSosDeliveryDetail(`${res.code}: ${res.message}`);
        setActionError(`${res.code}: ${res.message}`);
        return;
      }

      const parsed = validateSafetySosCreateResponse(res.payload);
      if (!parsed.ok) {
        const failureKind = classifySosFailureOutcome({ stage: 'SCHEMA_2XX' });
        setSosDeliveryState(failureKind);
        setSosDeliveryDetail(parsed.reason);
        setActionError(parsed.reason);
        return;
      }

      // Confirmed 2xx with valid SOS record -> rotate idempotency key for next alert
      setSosIdemKey(makeSafetyIdemKey('sos'));
      setSosPendingPayload(null);
      setSosDeliveryState('RECORDED');
      setSosDeliveryDetail(null);
      setActionStatus(ft("safety.sosRecordedPendingMsg", copy.sosRecordedPendingMsg));
      await loadAllSafetyData('all');
    } finally {
      if (
        mountedRef.current &&
        principalKeyRef.current === reqPrincipalKey &&
        principalGenRef.current === reqGen
      ) {
        setBusyKey((curr) => (curr === 'sos-create' ? null : curr));
      }
    }
  };

  const handleTriggerSos = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionStatus(null);
    if (authUser?.role !== 'WORKER') {
      const msg = ft("safety.err.workerOnlySos", "FORBIDDEN: Only WORKER accounts can trigger worker SOS alerts.");
      setSosDeliveryState(classifySosFailureOutcome({ stage: 'ROLE_GUARD' }));
      setSosDeliveryDetail(msg);
      setActionError(msg);
      return;
    }
    const check = validateSafetyTextClient(sosZoneInput, 2, 64, locale);
    if (!check.ok) {
      setSosDeliveryState(classifySosFailureOutcome({ stage: 'VALIDATION' }));
      setSosDeliveryDetail(check.message);
      setActionError(check.message);
      return;
    }
    await executeSosSubmit({
      bookingId: sosBookingInput || null,
      coarseZone: check.text,
      idempotencyKey: sosIdemKey,
    });
  };

  const retryPendingSos = async () => {
    if (!sosPendingPayload) return;
    setActionError(null);
    setActionStatus(null);
    if (authUser?.role !== 'WORKER') {
      const msg = ft("safety.err.workerOnlySos", "FORBIDDEN: Only WORKER accounts can trigger worker SOS alerts.");
      setSosDeliveryState('NOT_SENT');
      setSosDeliveryDetail(msg);
      setActionError(msg);
      return;
    }
    await executeSosSubmit(sosPendingPayload);
  };

  // --- Immediate Responder SOS Ack (ZERO MFA! Optional note decoupled) ---
  const handleAckSos = async (sosId: string) => {
    const reqPrincipalKey = principalKey;
    const reqGen = principalGenRef.current;
    setActionError(null);
    setActionStatus(null);
    if (!canUserAckSos(authUser?.role)) {
      setActionError(ft("safety.err.workerSelfAckForbidden", "Workers cannot acknowledge their own SOS alerts."));
      return;
    }
    const check = resolveSosAckNote(ackNotes[sosId], locale);
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    setBusyKey(`sos-ack-${sosId}`);
    try {
      const res = await postSafetyMutation(`/api/v1/safety/sos/${encodeURIComponent(sosId)}/ack`, {
        reason: check.text,
      });
      if (isStaleRequest(reqPrincipalKey, reqGen)) return;
      if (!res.ok) {
        if (checkSessionRevoked(res.status, res.code)) return;
        setActionError(`${res.code}: ${res.message}`);
        return;
      }
      const parsed = validateSafetySosAckResponse(res.payload);
      if (!parsed.ok) {
        setActionError(parsed.reason);
        return;
      }
      setActionStatus(copy.sosAckSuccess);
      await loadAllSafetyData('all');
    } catch (err) {
      if (!isStaleRequest(reqPrincipalKey, reqGen)) {
        setActionError(err instanceof Error ? err.message : ft("safety.err.ackFailed", "Unable to acknowledge SOS."));
      }
    } finally {
      if (
        mountedRef.current &&
        principalKeyRef.current === reqPrincipalKey &&
        principalGenRef.current === reqGen
      ) {
        setBusyKey((curr) => (curr === `sos-ack-${sosId}` ? null : curr));
      }
    }
  };

  // --- Incident Create & Propose ---
  const handleCreateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    const reqPrincipalKey = principalKey;
    const reqGen = principalGenRef.current;
    setActionError(null);
    setActionStatus(null);
    const trimmedRef = incRefInput.trim().toUpperCase();
    if (!MASKED_INCIDENT_REF_REGEX.test(trimmedRef)) {
      setActionError(ft("safety.err.invalidMaskedRef", "Masked reference must match e.g. INC-A1B2C3 (2-4 letters, hyphen, 4-8 hex chars)."));
      return;
    }
    const check = validateSafetyTextClient(incSummaryInput, 3, 300, locale);
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    setBusyKey('inc-create');
    try {
      const res = await postSafetyMutation('/api/v1/safety/incidents', {
        bookingId: incBookingInput || null,
        refMasked: trimmedRef,
        category: incCatInput,
        summary: check.text,
        idempotencyKey: incIdemKey,
      });
      if (isStaleRequest(reqPrincipalKey, reqGen)) return;
      if (!res.ok) {
        if (checkSessionRevoked(res.status, res.code)) return;
        setActionError(`${res.code}: ${res.message}`);
        return;
      }
      const parsed = validateSafetyIncidentCreateResponse(res.payload);
      if (!parsed.ok) {
        setActionError(parsed.reason);
        return;
      }
      setIncRefInput(makeDefaultMaskedRef());
      setIncSummaryInput('');
      setIncIdemKey(makeSafetyIdemKey('inc'));
      setActionStatus(`Incident ${parsed.value.incident.refMasked} reported.`);
      await loadAllSafetyData('all');
    } catch (err) {
      if (!isStaleRequest(reqPrincipalKey, reqGen)) {
        setActionError(err instanceof Error ? err.message : ft("safety.err.incidentCreateFailed", "Unable to report incident."));
      }
    } finally {
      if (
        mountedRef.current &&
        principalKeyRef.current === reqPrincipalKey &&
        principalGenRef.current === reqGen
      ) {
        setBusyKey((curr) => (curr === 'inc-create' ? null : curr));
      }
    }
  };

  const handleProposeIncident = async (item: ClientSafetyIncidentItem) => {
    const reqPrincipalKey = principalKey;
    const reqGen = principalGenRef.current;
    setActionError(null);
    setActionStatus(null);
    const check = validateSafetyTextClient(incDraftReasons[item.id] ?? '', 5, 300, locale);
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
      if (isStaleRequest(reqPrincipalKey, reqGen)) return;
      if (!res.ok) {
        if (checkSessionRevoked(res.status, res.code)) return;
        setActionError(`${res.code}: ${res.message}`);
        return;
      }
      const parsed = validateSafetyIncidentProposeResponse(res.payload);
      if (!parsed.ok) {
        setActionError(parsed.reason);
        return;
      }
      setActionStatus(
        `Proposal submitted for ${parsed.value.incident.refMasked}; second admin required to close.`
      );
      await loadAllSafetyData('all');
    } catch (err) {
      if (!isStaleRequest(reqPrincipalKey, reqGen)) {
        setActionError(err instanceof Error ? err.message : ft("safety.err.incidentProposeFailed", "Unable to submit incident proposal."));
      }
    } finally {
      if (
        mountedRef.current &&
        principalKeyRef.current === reqPrincipalKey &&
        principalGenRef.current === reqGen
      ) {
        setBusyKey((curr) => (curr === `inc-propose-${item.id}` ? null : curr));
      }
    }
  };

  // --- Worker Appeal Create & Propose ---
  const handleCreateAppeal = async (e: React.FormEvent) => {
    e.preventDefault();
    const reqPrincipalKey = principalKey;
    const reqGen = principalGenRef.current;
    setActionError(null);
    setActionStatus(null);
    const check = validateSafetyTextClient(appealReasonInput, 5, 300, locale);
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    setBusyKey('appeal-create');
    try {
      const res = await postSafetyMutation('/api/v1/safety/appeals', {
        bookingId: appealBookingInput || null,
        appealKind: appealKindInput,
        reason: check.text,
      });
      if (isStaleRequest(reqPrincipalKey, reqGen)) return;
      if (!res.ok) {
        if (checkSessionRevoked(res.status, res.code)) return;
        setActionError(`${res.code}: ${res.message}`);
        return;
      }
      const parsed = validateSafetyAppealCreateResponse(res.payload);
      if (!parsed.ok) {
        setActionError(parsed.reason);
        return;
      }
      setAppealReasonInput('');
      setActionStatus(ft("safety.status.appealSubmitted", "Zero-fee fairness appeal submitted."));
      await loadAllSafetyData('all');
    } catch (err) {
      if (!isStaleRequest(reqPrincipalKey, reqGen)) {
        setActionError(err instanceof Error ? err.message : ft("safety.err.appealCreateFailed", "Unable to submit appeal."));
      }
    } finally {
      if (
        mountedRef.current &&
        principalKeyRef.current === reqPrincipalKey &&
        principalGenRef.current === reqGen
      ) {
        setBusyKey((curr) => (curr === 'appeal-create' ? null : curr));
      }
    }
  };

  const handleProposeAppeal = async (item: ClientSafetyAppealItem) => {
    const reqPrincipalKey = principalKey;
    const reqGen = principalGenRef.current;
    setActionError(null);
    setActionStatus(null);
    const check = validateSafetyTextClient(appealDraftReasons[item.id] ?? '', 5, 300, locale);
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
      if (isStaleRequest(reqPrincipalKey, reqGen)) return;
      if (!res.ok) {
        if (checkSessionRevoked(res.status, res.code)) return;
        setActionError(`${res.code}: ${res.message}`);
        return;
      }
      const parsed = validateSafetyAppealProposeResponse(res.payload);
      if (!parsed.ok) {
        setActionError(parsed.reason);
        return;
      }
      setActionStatus(ft("safety.status.appealProposalLogged", "Appeal review proposal logged; second admin required for ruling."));
      await loadAllSafetyData('all');
    } catch (err) {
      if (!isStaleRequest(reqPrincipalKey, reqGen)) {
        setActionError(err instanceof Error ? err.message : ft("safety.err.appealProposeFailed", "Unable to submit appeal proposal."));
      }
    } finally {
      if (
        mountedRef.current &&
        principalKeyRef.current === reqPrincipalKey &&
        principalGenRef.current === reqGen
      ) {
        setBusyKey((curr) => (curr === `appeal-propose-${item.id}` ? null : curr));
      }
    }
  };

  // --- DPDP Consent & Request Create ---
  const handleSubmitDpdpConsent = async (e: React.FormEvent) => {
    e.preventDefault();
    const reqPrincipalKey = principalKey;
    const reqGen = principalGenRef.current;
    setActionError(null);
    setActionStatus(null);
    const check = validateSafetyTextClient(dpdpPurposeInput, 2, 80, locale);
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
      if (isStaleRequest(reqPrincipalKey, reqGen)) return;
      if (!res.ok) {
        if (checkSessionRevoked(res.status, res.code)) return;
        setActionError(`${res.code}: ${res.message}`);
        return;
      }
      const parsed = validateSafetyDpdpConsentCreateResponse(res.payload);
      if (!parsed.ok) {
        setActionError(parsed.reason);
        return;
      }
      setActionStatus(`DPDP ${parsed.value.consent.requestType} consent entry recorded.`);
      await loadAllSafetyData('all');
    } catch (err) {
      if (!isStaleRequest(reqPrincipalKey, reqGen)) {
        setActionError(err instanceof Error ? err.message : ft("safety.err.consentFailed", "Unable to record consent."));
      }
    } finally {
      if (
        mountedRef.current &&
        principalKeyRef.current === reqPrincipalKey &&
        principalGenRef.current === reqGen
      ) {
        setBusyKey((curr) => (curr === 'dpdp-consent' ? null : curr));
      }
    }
  };

  const handleSubmitDpdpRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    const reqPrincipalKey = principalKey;
    const reqGen = principalGenRef.current;
    setActionError(null);
    setActionStatus(null);
    const check = validateSafetyTextClient(dpdpReqReasonInput, 5, 250, locale);
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    const trimmedRet = dpdpRetentionInput.trim();
    if (trimmedRet && !ISO_DATE_ONLY_REGEX.test(trimmedRet)) {
      setActionError(ft("safety.err.invalidRetentionDate", "Retention date must be YYYY-MM-DD format."));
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
      if (isStaleRequest(reqPrincipalKey, reqGen)) return;
      if (!res.ok) {
        if (checkSessionRevoked(res.status, res.code)) return;
        setActionError(`${res.code}: ${res.message}`);
        return;
      }
      const parsed = validateSafetyDpdpRequestCreateResponse(res.payload);
      if (!parsed.ok) {
        setActionError(parsed.reason);
        return;
      }
      setDpdpReqReasonInput('');
      setActionStatus(`DPDP ${parsed.value.request.requestKind} request queued.`);
      await loadAllSafetyData('all');
    } catch (err) {
      if (!isStaleRequest(reqPrincipalKey, reqGen)) {
        setActionError(err instanceof Error ? err.message : ft("safety.err.dpdpRequestFailed", "Unable to submit DPDP request."));
      }
    } finally {
      if (
        mountedRef.current &&
        principalKeyRef.current === reqPrincipalKey &&
        principalGenRef.current === reqGen
      ) {
        setBusyKey((curr) => (curr === 'dpdp-req-create' ? null : curr));
      }
    }
  };

  // --- Admin Terminal Decisions (Incident Close / Appeal Decide / DPDP Decide) ---
  const initiateIncidentClose = (item: ClientSafetyIncidentItem) => {
    setActionError(null);
    setMfaError(null);
    if (!item.pendingProposalEventId) {
      setActionError(ft("safety.err.proposalRequiredIncident", "Submit a closure proposal first before terminal close."));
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
          : ft("safety.err.incidentStateInvalid", "This incident cannot be decided in its current state.")
      );
      return;
    }
    const check = validateSafetyTextClient(incDraftReasons[item.id] ?? '', 5, 300, locale);
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    mfaTriggerRef.current =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setMfaTotpCode('');
    setPendingMfa({
      kind: 'INCIDENT_DECIDE',
      id: item.id,
      path: `/api/v1/safety/incidents/${encodeURIComponent(item.id)}/decide`,
      label: ft("safety.mfaLabel.closeIncident", "Close Incident {refMasked}", { refMasked: String(item.refMasked) }),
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
      setActionError(ft("safety.err.proposalRequiredAppeal", "Submit a review proposal first before recording an appeal ruling."));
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
          : ft("safety.err.appealStateInvalid", "This appeal cannot be decided in its current state.")
      );
      return;
    }
    const check = validateSafetyTextClient(appealDraftReasons[item.id] ?? '', 5, 300, locale);
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    mfaTriggerRef.current =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setMfaTotpCode('');
    setPendingMfa({
      kind: 'APPEAL_DECIDE',
      id: item.id,
      path: `/api/v1/safety/appeals/${encodeURIComponent(item.id)}/decide`,
      label: ft("safety.mfaLabel.appealDecision", "{decision} {appealKind} Appeal", { decision: String(decision), appealKind: String(item.appealKind) }),
      body: {
        decision,
        expectedRowVersion: item.rowVersion,
        proposalEventId: item.pendingProposalEventId,
        reason: check.text,
      },
    });
  };

  const initiateDpdpDecision = async (reqItem: ClientDpdpRequestItem) => {
    const reqPrincipalKey = principalKey;
    const reqGen = principalGenRef.current;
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
          : ft("safety.err.dpdpClosedOrRequiresAdmin", "DPDP request is already closed or requires ADMIN role.")
      );
      return;
    }
    const draft = dpdpDecisionDrafts[reqItem.id] ?? {
      status: 'VERIFIED' as DpdpDecisionStatus,
      legalHold: reqItem.legalHold,
      statutoryRetentionUntil: reqItem.statutoryRetentionUntil ?? '',
      summary: '',
    };
    const check = validateSafetyTextClient(draft.summary, 5, 250, locale);
    if (!check.ok) {
      setActionError(check.message);
      return;
    }
    const trimmedRet = draft.statutoryRetentionUntil.trim();
    if (trimmedRet && !ISO_DATE_ONLY_REGEX.test(trimmedRet)) {
      setActionError(ft("safety.err.invalidRetentionDate", "Retention date must be YYYY-MM-DD format."));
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
      mfaTriggerRef.current =
        typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setMfaTotpCode('');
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
      if (isStaleRequest(reqPrincipalKey, reqGen)) return;
      if (!res.ok) {
        if (checkSessionRevoked(res.status, res.code)) return;
        setActionError(`${res.code}: ${res.message}`);
        return;
      }
      const parsed = validateSafetyDpdpRequestDecideResponse(res.payload);
      if (!parsed.ok) {
        setActionError(parsed.reason);
        return;
      }
      setActionStatus(`DPDP request updated to ${parsed.value.request.status}.`);
      await loadAllSafetyData('all');
    } catch (err) {
      if (!isStaleRequest(reqPrincipalKey, reqGen)) {
        setActionError(err instanceof Error ? err.message : ft("safety.err.dpdpDecisionFailed", "Unable to record DPDP decision."));
      }
    } finally {
      if (
        mountedRef.current &&
        principalKeyRef.current === reqPrincipalKey &&
        principalGenRef.current === reqGen
      ) {
        setBusyKey((curr) => (curr === `dpdp-decide-${reqItem.id}` ? null : curr));
      }
    }
  };

  const handleConfirmMfaDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingMfa) return;
    const reqPrincipalKey = principalKey;
    const reqGen = principalGenRef.current;
    const mfaSnapshot = pendingMfa;
    const totpCode = mfaTotpCode.trim();
    setMfaTotpCode('');
    setMfaBusy(true);
    setMfaError(null);
    setActionError(null);

    try {
      if (totpCode) {
        const verifyRes = await fetch('/api/v1/auth/mfa/verify', {
          method: 'POST',
          credentials: 'include',
          headers: buildCookieRequestHeaders({
            method: 'POST',
            includeCsrf: true,
            hasJsonBody: true,
          }),
          body: JSON.stringify({ code: totpCode }),
        });
        if (isStaleRequest(reqPrincipalKey, reqGen)) return;
        const verifyJson: unknown = await verifyRes.json().catch(() => null);
        if (isStaleRequest(reqPrincipalKey, reqGen)) return;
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
          path: mfaSnapshot.path,
          targetId: mfaSnapshot.id.toLowerCase(),
          body: mfaSnapshot.body,
        }),
      });
      if (isStaleRequest(reqPrincipalKey, reqGen)) return;
      const stepUpJson: unknown = await stepUpRes.json().catch(() => null);
      if (isStaleRequest(reqPrincipalKey, reqGen)) return;
      if (!stepUpRes.ok) {
        const err = readSafetyServerError(stepUpJson, stepUpRes.status);
        if (checkSessionRevoked(stepUpRes.status, err.code)) return;
        // Strict fail-closed: NEVER bypass enrolled MFA when MFA_NOT_ENROLLED is returned
        if (err.code === 'MFA_NOT_ENROLLED') {
          setMfaError(copy.mfaNotEnrolledFailClosed);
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

      const finalRes = await postSafetyMutation(
        mfaSnapshot.path,
        mfaSnapshot.body,
        parsedStepUp.value.stepUpToken
      );
      if (isStaleRequest(reqPrincipalKey, reqGen)) return;
      if (!finalRes.ok) {
        if (checkSessionRevoked(finalRes.status, finalRes.code)) return;
        setMfaError(`${finalRes.code}: ${finalRes.message}`);
        return;
      }

      const validatedFinal =
        mfaSnapshot.kind === 'INCIDENT_DECIDE'
          ? validateSafetyIncidentDecideResponse(finalRes.payload)
          : mfaSnapshot.kind === 'APPEAL_DECIDE'
            ? validateSafetyAppealDecideResponse(finalRes.payload)
            : validateSafetyDpdpRequestDecideResponse(finalRes.payload);

      if (!validatedFinal.ok) {
        setMfaError(validatedFinal.reason);
        return;
      }

      closeMfaDrawerAndRestoreFocus();
      setActionStatus(`${mfaSnapshot.label} verified with 5-min MFA step-up.`);
      await loadAllSafetyData('all');
    } catch (err) {
      if (!isStaleRequest(reqPrincipalKey, reqGen)) {
        setMfaError(err instanceof Error ? err.message : ft("safety.err.mfaCommitFailed", "Unable to commit MFA decision."));
      }
    } finally {
      if (
        mountedRef.current &&
        principalKeyRef.current === reqPrincipalKey &&
        principalGenRef.current === reqGen
      ) {
        setMfaTotpCode('');
        setMfaBusy(false);
      }
    }
  };

  const activeMetas = useMemo(() => {
    const list: ResourceMeta[] = [summaryMeta, sosMeta, incidentsMeta, dpdpMeta];
    if (authUser?.role === 'WORKER' || authUser?.role === 'ADMIN') {
      list.push(appealsMeta);
    }
    return list;
  }, [authUser?.role, summaryMeta, sosMeta, incidentsMeta, dpdpMeta, appealsMeta]);

  const syncState = deriveSafetyConnectionState({
    authenticated: isAuthenticated,
    loading: loading || activeMetas.some((m) => m.status === 'loading'),
    hasAnySuccess: lastVerifiedAtMs !== null || activeMetas.some((m) => m.status === 'loaded'),
    anyResourceError: activeMetas.some((m) => m.status === 'error'),
    allResourcesError: activeMetas.length > 0 && activeMetas.every((m) => m.status === 'error'),
    isStaleByAge: isSyncStale,
  });

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    const count = availableSections.length;
    if (count === 0) return;
    let nextIndex = -1;
    if (e.key === 'ArrowRight') nextIndex = (currentIndex + 1) % count;
    else if (e.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + count) % count;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = count - 1;
    if (nextIndex < 0) return;
    e.preventDefault();
    const nextSection = availableSections[nextIndex];
    setActiveSection(nextSection);
    tabRefs.current[nextSection]?.focus();
  };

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
        <p className="text-xs text-[var(--ao-muted)]">{copy.unauthPrompt}</p>
      </SurfaceCard>
    );
  }

  const syncLabel =
    syncState.phase === 'VERIFIED'
      ? copy.syncVerified
      : syncState.phase === 'VERIFYING'
        ? copy.syncVerifying
        : syncState.phase === 'STALE'
          ? copy.syncStale
          : syncState.phase === 'UNAVAILABLE'
            ? copy.syncUnavailable
            : copy.syncUnknown;

  const canShowSummary = summaryMeta.status === 'loaded' && canDisplaySafetyCohortMetrics(summary);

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
              <StatusPill tone={syncState.tone} label={syncLabel} mono />
              <StatusPill tone="success" label={copy.zeroFeePill} showDot={false} />
              <StatusPill tone="petrol" label={copy.noPiiPill} showDot={false} />
            </div>
            <p className="text-xs text-[var(--ao-muted)]">{copy.subtitle}</p>
            <p className="text-[11px] font-mono text-[var(--ao-muted)]" data-testid="safety-last-verified">
              {copy.lastVerifiedLabel}: {formatVerifiedTime(lastVerifiedAtMs, locale)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <a
              href={SAFETY_EMERGENCY_PHONE_HREF}
              data-testid="safety-header-call-112"
              className="ao-focus inline-flex items-center gap-1.5 min-h-11 px-3 py-2 text-xs font-semibold rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-[var(--ao-danger-fg)] hover:opacity-90 shrink-0"
            >
              <PhoneCall className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{copy.sosCall112Btn}</span>
            </a>
            <Button
              type="button"
              variant="secondary"
              disabled={loading}
              onClick={() => void loadAllSafetyData('all')}
              leftIcon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />}
              className="min-h-11 text-xs shrink-0"
              data-testid="safety-refresh-btn"
            >
              {copy.refreshBtn}
            </Button>
          </div>
        </div>

        <div
          role="tablist"
          aria-label={copy.title}
          className="flex flex-wrap items-center gap-2 border-t border-[var(--ao-border)] pt-3"
        >
          {availableSections.map((section, idx) => {
            const active = activeSection === section;
            const badge =
              canShowSummary && summary
                ? section === 'sos' && summary.unackedSos !== null && summary.unackedSos > 0
                  ? ` (${summary.unackedSos})`
                  : section === 'incidents' && summary.openIncidents > 0
                    ? ` (${summary.openIncidents})`
                    : section === 'appeals' && summary.openAppeals > 0
                      ? ` (${summary.openAppeals})`
                      : section === 'dpdp' && summary.pendingDpdpRequests > 0
                        ? ` (${summary.pendingDpdpRequests})`
                        : ''
                : '';
            return (
              <button
                key={section}
                id={`${panelUid}-tab-${section}`}
                ref={(el) => {
                  tabRefs.current[section] = el;
                }}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`${panelUid}-tabpanel-${section}`}
                tabIndex={active ? 0 : -1}
                data-testid={`safety-tab-${section}`}
                onClick={() => setActiveSection(section)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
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

      {/* Pending 5-min MFA Step-Up Drawer (fail-closed TOTP, zero manual token paste) */}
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
                {copy.mfaOpenSettingsBtn}
              </Button>
            )}
          </div>
          {mfaError && (
            <p role="alert" data-testid="safety-mfa-error" className="text-xs text-[var(--ao-danger-fg)] font-medium">
              {mfaError}
            </p>
          )}
          <form onSubmit={(e) => void handleConfirmMfaDecision(e)} className="space-y-3">
            <div className="space-y-1 max-w-sm">
              <label htmlFor={mfaTotpId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                {copy.mfaTotpLabel}
              </label>
              <input
                ref={mfaTotpInputRef}
                id={mfaTotpId}
                type="password"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={mfaTotpCode}
                onChange={(e) => setMfaTotpCode(e.target.value)}
                placeholder="123456"
                className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" variant="primary" disabled={mfaBusy} className="min-h-11 text-xs">
                {mfaBusy ? copy.mfaVerifyingBtn : copy.mfaVerifyAndCommitBtn}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={mfaBusy}
                onClick={closeMfaDrawerAndRestoreFocus}
                className="min-h-11 text-xs"
              >
                {copy.mfaCancelBtn}
              </Button>
            </div>
          </form>
        </SurfaceCard>
      )}

      <div
        role="tabpanel"
        id={`${panelUid}-tabpanel-${activeSection}`}
        aria-labelledby={`${panelUid}-tab-${activeSection}`}
        tabIndex={0}
        className="ao-focus"
      >
        {/* SECTION: OVERVIEW & M3 ZONE BANDS */}
        {activeSection === 'summary' && (
          <div className="space-y-4">
            {summaryMeta.status === 'error' && (
              <div
                role="alert"
                data-testid="summary-resource-error"
                className="rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-4 py-3 text-xs text-[var(--ao-danger-fg)] flex flex-wrap items-center justify-between gap-2"
              >
                <span>
                  {copy.resourceUnavailable} {summaryMeta.error ? `(${summaryMeta.error})` : ''}
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void loadAllSafetyData('summary')}
                  className="min-h-11 text-xs shrink-0"
                  data-testid="summary-retry-btn"
                >
                  {copy.retryBtn}
                </Button>
              </div>
            )}

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <SurfaceCard elevation={1} padding="sm" className="space-y-1">
                <p className="text-[11px] font-medium text-[var(--ao-muted)]">{copy.kpiUnackedSos}</p>
                <p className="text-2xl font-bold ao-tabular text-[var(--ao-ink)]">
                  {canShowSummary && summary
                    ? summary.unackedSos !== null
                      ? summary.unackedSos
                      : 'k<5'
                    : '—'}
                </p>
                <p className="text-[11px] text-[var(--ao-muted)]">
                  {copy.kpiTotalSosPrefix}:{' '}
                  {canShowSummary && summary ? (summary.totalSos !== null ? summary.totalSos : 'k<5') : '—'} ·{' '}
                  {copy.kpiAckedPrefix}:{' '}
                  {canShowSummary && summary ? (summary.ackedSos !== null ? summary.ackedSos : 'k<5') : '—'}
                </p>
              </SurfaceCard>
              <SurfaceCard elevation={1} padding="sm" className="space-y-1">
                <p className="text-[11px] font-medium text-[var(--ao-muted)]">{copy.kpiOpenIncidents}</p>
                <p className="text-2xl font-bold ao-tabular text-[var(--ao-ink)]">
                  {canShowSummary && summary ? summary.openIncidents : '—'}
                </p>
                <p className="text-[11px] text-[var(--ao-muted)]">
                  {copy.kpiReviewPrefix}: {canShowSummary && summary ? summary.underReviewIncidents : '—'} ·{' '}
                  {copy.kpiClosedPrefix}: {canShowSummary && summary ? summary.closedIncidents : '—'}
                </p>
              </SurfaceCard>
              <SurfaceCard elevation={1} padding="sm" className="space-y-1">
                <p className="text-[11px] font-medium text-[var(--ao-muted)]">{copy.kpiOpenAppeals}</p>
                <p className="text-2xl font-bold ao-tabular text-[var(--ao-ink)]">
                  {authUser.role === 'BUYER' || authUser.role === 'AGENCY'
                    ? 'N/A'
                    : canShowSummary && summary
                      ? summary.openAppeals
                      : '—'}
                </p>
                <p className="text-[11px] text-[var(--ao-muted)]">
                  {authUser.role === 'BUYER' || authUser.role === 'AGENCY'
                    ? copy.kpiAppealsPrivateHint
                    : copy.kpiAppealsZeroFeeHint}
                </p>
              </SurfaceCard>
              <SurfaceCard elevation={1} padding="sm" className="space-y-1">
                <p className="text-[11px] font-medium text-[var(--ao-muted)]">{copy.kpiPendingDpdp}</p>
                <p className="text-2xl font-bold ao-tabular text-[var(--ao-ink)]">
                  {canShowSummary && summary ? summary.pendingDpdpRequests : '—'}
                </p>
                <p className="text-[11px] text-[var(--ao-muted)]">
                  {canShowSummary && summary?.poshAcknowledged === true
                    ? copy.poshAcked
                    : canShowSummary && summary?.poshAcknowledged === false
                      ? copy.poshPending
                      : copy.privacyStatutoryHint}
                </p>
              </SurfaceCard>
            </div>

            {authUser.role !== 'WORKER' && (
              <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="safety-zone-bands-card">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.m3SectionTitle}</h3>
                    <p className="text-xs text-[var(--ao-muted)]">{copy.m3SectionDesc}</p>
                  </div>
                  <StatusPill
                    tone={canShowSummary ? 'petrol' : 'neutral'}
                    label={ft("safety.minKLabel", "Min k = {minK}", { minK: String(canShowSummary && summary ? summary.minK : '—') })}
                    mono
                    showDot={false}
                  />
                </div>
                {summaryMeta.status === 'loading' && !summary ? (
                  <p className="text-xs text-[var(--ao-muted)]">{copy.resourceLoading}</p>
                ) : !canShowSummary || !summary ? (
                  <p className="text-xs text-[var(--ao-muted)]" data-testid="safety-m3-withheld">
                    {copy.m3ThresholdWithheld}
                  </p>
                ) : summary.zoneSupplyBands.length === 0 ? (
                  <p className="text-xs text-[var(--ao-muted)]">{copy.m3NoZones}</p>
                ) : (
                  <div role="region" aria-label={copy.m3SectionTitle} tabIndex={0} className="ao-focus min-w-0 overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[var(--ao-border)] text-[var(--ao-muted)]">
                          <th className="py-2 pr-3 font-medium">{copy.m3ZoneCol}</th>
                          <th className="py-2 pr-3 font-medium">{copy.m3BandCol}</th>
                          <th className="py-2 font-medium">{copy.m3StatusCol}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--ao-border)]">
                        {summary.zoneSupplyBands.map((zb) => {
                          const fmt = formatSafetyZoneBand(zb, summary.minK);
                          return (
                            <tr key={zb.zoneCode}>
                              <td className="py-2 pr-3 font-mono font-semibold text-[var(--ao-ink)]">
                                {fmt.zoneCode}
                              </td>
                              <td className="py-2 pr-3">
                                <StatusPill tone={fmt.tone} label={fmt.label} mono showDot={false} />
                              </td>
                              <td className="py-2 text-[var(--ao-muted)]">
                                {fmt.suppressionNote ?? copy.m3BandVerified}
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
                  <StatusPill tone="warn" label={copy.sosPendingAckPill} showDot={false} />
                </div>

                {sosDeliveryState === 'RECORDED' && (
                  <div
                    role="status"
                    aria-live="polite"
                    data-testid="sos-delivery-recorded"
                    className="rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] px-3 py-2.5 text-xs text-[var(--ao-success-fg)]"
                  >
                    {ft("safety.sosRecordedPendingMsg", copy.sosRecordedPendingMsg)}
                  </div>
                )}

                {(sosDeliveryState === 'NOT_SENT' || sosDeliveryState === 'DELIVERY_UNCONFIRMED') && (
                  <div
                    role="alert"
                    data-testid={
                      sosDeliveryState === 'NOT_SENT'
                        ? 'sos-delivery-not-sent'
                        : 'sos-delivery-unconfirmed'
                    }
                    className="rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-3 py-3 text-xs text-[var(--ao-danger-fg)] space-y-2"
                  >
                    <p className="font-semibold">
                      {sosDeliveryState === 'NOT_SENT' ? copy.sosNotSentBanner : copy.sosUnconfirmedBanner}
                    </p>
                    {sosDeliveryDetail && <p className="font-mono text-[11px]">{sosDeliveryDetail}</p>}
                    <div className="flex flex-wrap items-center gap-2">
                      {sosDeliveryState === 'DELIVERY_UNCONFIRMED' && sosPendingPayload && (
                        <Button
                          type="button"
                          variant="primary"
                          disabled={busyKey === 'sos-create'}
                          onClick={() => void retryPendingSos()}
                          className="min-h-11 text-xs"
                          data-testid="sos-retry-same-key-btn"
                        >
                          {copy.sosRetrySameKeyBtn}
                        </Button>
                      )}
                      <a
                        href={SAFETY_EMERGENCY_PHONE_HREF}
                        data-testid="sos-banner-call-112"
                        className="ao-focus inline-flex items-center gap-1.5 min-h-11 px-3 py-2 text-xs font-semibold rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-surface)] text-[var(--ao-danger-fg)]"
                      >
                        <PhoneCall className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{copy.sosCall112Btn}</span>
                      </a>
                    </div>
                  </div>
                )}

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
                      placeholder={copy.sosZonePlaceholder}
                      className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor={sosBookingId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                      {copy.sosBookingLabel}
                    </label>
                    <select
                      id={sosBookingId}
                      value={sosBookingInput}
                      onChange={(e) => setSosBookingInput(e.target.value)}
                      className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                    >
                      <option value="">{copy.sosGeneralBookingOption}</option>
                      {bookings.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.title} ({b.status})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2 flex flex-wrap items-center gap-2">
                    <Button
                      type="submit"
                      variant="primary"
                      disabled={busyKey === 'sos-create'}
                      className="min-h-11 text-xs"
                      data-testid="sos-trigger-submit"
                    >
                      {busyKey === 'sos-create' ? copy.sosSendingBtn : copy.sosSubmitBtn}
                    </Button>
                    <a
                      href={SAFETY_EMERGENCY_PHONE_HREF}
                      data-testid="sos-call-112-link"
                      className="ao-focus inline-flex items-center gap-1.5 min-h-11 px-3 py-2 text-xs font-semibold rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-[var(--ao-danger-fg)]"
                    >
                      <PhoneCall className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{copy.sosCall112Btn}</span>
                    </a>
                  </div>
                </form>
              </SurfaceCard>
            )}

            <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="sos-events-list">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.sosListTitle}</h3>
                <StatusPill tone="success" label={copy.sosImmediateBadge} showDot={false} />
              </div>

              {sosMeta.status === 'error' && (
                <div
                  role="alert"
                  data-testid="sos-resource-error"
                  className="rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-3 py-2.5 text-xs text-[var(--ao-danger-fg)] flex flex-wrap items-center justify-between gap-2"
                >
                  <span>
                    {copy.resourceUnavailable} {sosMeta.error ? `(${sosMeta.error})` : ''}
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void loadAllSafetyData('sos')}
                    className="min-h-11 text-xs shrink-0"
                    data-testid="sos-retry-btn"
                  >
                    {copy.retryBtn}
                  </Button>
                </div>
              )}

              {sosMeta.status === 'loading' && sosEvents.length === 0 ? (
                <p className="text-xs text-[var(--ao-muted)]">{copy.resourceLoading}</p>
              ) : shouldShowEmptyResourceMessage(sosMeta.status, sosEvents.length) ? (
                <p className="text-xs text-[var(--ao-muted)]">{copy.sosEmptyScope}</p>
              ) : (
                <div className="space-y-3">
                  {sosEvents.map((sos) => (
                    <div
                      key={sos.id}
                      className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span className="font-semibold text-[var(--ao-ink)]">
                            {copy.sosZonePrefix}: {sos.coarseZone}
                          </span>
                          <StatusPill
                            tone={sos.acknowledged ? 'success' : 'danger'}
                            label={sos.acknowledged ? ft("safety.ackedCountLabel", "ACKED ({ackCount})", { ackCount: String(sos.ackCount) }) : sos.status}
                            mono
                          />
                        </div>
                        <span className="font-mono text-[11px] text-[var(--ao-muted)]">
                          {sos.createdAt.slice(0, 19).replace('T', ' ')}
                        </span>
                      </div>
                      {sos.ackReason && (
                        <p className="text-[11px] text-[var(--ao-success-fg)]">
                          {copy.sosLatestAckPrefix}: {sos.ackReason}
                        </p>
                      )}
                      {canUserAckSos(authUser.role) && (
                        <div className="flex flex-col sm:flex-row gap-2 pt-1">
                          <input
                            type="text"
                            aria-label={`${copy.sosAckBtn}: ${sos.coarseZone}`}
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
                            {busyKey === `sos-ack-${sos.id}` ? copy.sosAckingBtn : copy.sosAckBtn}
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
                      {copy.sosLoadMoreBtn}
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
                    {copy.sosBookingLabel}
                  </label>
                  <select
                    id={incBookId}
                    value={incBookingInput}
                    onChange={(e) => setIncBookingInput(e.target.value)}
                    className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  >
                    <option value="">{copy.incidentGeneralOption}</option>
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
                    placeholder={copy.incidentSummaryPlaceholder}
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
                    {busyKey === 'inc-create' ? copy.incidentSubmittingBtn : copy.incidentSubmitBtn}
                  </Button>
                </div>
              </form>
            </SurfaceCard>

            <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="incident-list-card">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.incidentRegisterTitle}</h3>

              {incidentsMeta.status === 'error' && (
                <div
                  role="alert"
                  data-testid="incidents-resource-error"
                  className="rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-3 py-2.5 text-xs text-[var(--ao-danger-fg)] flex flex-wrap items-center justify-between gap-2"
                >
                  <span>
                    {copy.resourceUnavailable} {incidentsMeta.error ? `(${incidentsMeta.error})` : ''}
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void loadAllSafetyData('incidents')}
                    className="min-h-11 text-xs shrink-0"
                    data-testid="incidents-retry-btn"
                  >
                    {copy.retryBtn}
                  </Button>
                </div>
              )}

              {incidentsMeta.status === 'loading' && incidents.length === 0 ? (
                <p className="text-xs text-[var(--ao-muted)]">{copy.resourceLoading}</p>
              ) : shouldShowEmptyResourceMessage(incidentsMeta.status, incidents.length) ? (
                <p className="text-xs text-[var(--ao-muted)]">{copy.incidentEmptyScope}</p>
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
                              aria-label={`${copy.proposeBtn}: ${inc.refMasked}`}
                              value={incDraftReasons[inc.id] ?? ''}
                              onChange={(e) =>
                                setIncDraftReasons((prev) => ({ ...prev, [inc.id]: e.target.value }))
                              }
                              placeholder={copy.incidentDraftPlaceholder}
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
                      {copy.incidentLoadMoreBtn}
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
                  <StatusPill tone="success" label={copy.appealZeroFeePill} showDot={false} />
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
                      {copy.sosBookingLabel}
                    </label>
                    <select
                      id={appealBookId}
                      value={appealBookingInput}
                      onChange={(e) => setAppealBookingInput(e.target.value)}
                      className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                    >
                      <option value="">{copy.appealGeneralOption}</option>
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
                      placeholder={copy.appealReasonPlaceholder}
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
                      {busyKey === 'appeal-create' ? copy.appealSubmittingBtn : copy.appealSubmitBtn}
                    </Button>
                  </div>
                </form>
              </SurfaceCard>
            )}

            <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="worker-appeals-list">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.appealListTitle}</h3>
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
                      {copy.appealFilterLabels[f]}
                    </button>
                  ))}
                </div>
              </div>

              {appealsMeta.status === 'error' && (
                <div
                  role="alert"
                  data-testid="appeals-resource-error"
                  className="rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-3 py-2.5 text-xs text-[var(--ao-danger-fg)] flex flex-wrap items-center justify-between gap-2"
                >
                  <span>
                    {copy.resourceUnavailable} {appealsMeta.error ? `(${appealsMeta.error})` : ''}
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void loadAllSafetyData('appeals')}
                    className="min-h-11 text-xs shrink-0"
                    data-testid="appeals-retry-btn"
                  >
                    {copy.retryBtn}
                  </Button>
                </div>
              )}

              {appealsMeta.status === 'loading' && appeals.length === 0 ? (
                <p className="text-xs text-[var(--ao-muted)]">{copy.resourceLoading}</p>
              ) : shouldShowEmptyResourceMessage(appealsMeta.status, filteredAppeals.length) ? (
                <p className="text-xs text-[var(--ao-muted)]">{copy.appealEmptyFilter}</p>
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
                          <p className="text-[11px] text-[var(--ao-petrol)]">
                            {copy.appealOutcomePrefix}: {ap.resolutionNote}
                          </p>
                        )}
                        {authUser.role === 'ADMIN' &&
                          ap.status !== 'UPHELD' &&
                          ap.status !== 'DISMISSED' && (
                            <div className="space-y-2 pt-2 border-t border-[var(--ao-border)]">
                              <input
                                type="text"
                                aria-label={`${copy.proposeBtn}: ${ap.id}`}
                                value={appealDraftReasons[ap.id] ?? ''}
                                onChange={(e) =>
                                  setAppealDraftReasons((prev) => ({
                                    ...prev,
                                    [ap.id]: e.target.value,
                                  }))
                                }
                                placeholder={copy.appealDraftPlaceholder}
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
                      {copy.appealLoadMoreBtn}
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
                      {copy.dpdpPurposeLabel}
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
                      {copy.dpdpActionTypeLabel} ({SAFETY_POLICY_VERSION})
                    </label>
                    <select
                      id={dpdpConsentTypeId}
                      value={dpdpConsentTypeInput}
                      onChange={(e) => setDpdpConsentTypeInput(e.target.value as DpdpConsentRequestType)}
                      className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                    >
                      {DPDP_CONSENT_REQUEST_TYPES.map((opt) => (
                        <option key={opt} value={opt}>
                          {copy.dpdpConsentOptions[opt]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={busyKey === 'dpdp-consent'}
                    className="min-h-11 text-xs"
                    data-testid="dpdp-consent-submit"
                  >
                    {busyKey === 'dpdp-consent' ? copy.dpdpSavingBtn : copy.dpdpSubmitConsentBtn}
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
                        {copy.dpdpReqKindLabel}
                      </label>
                      <select
                        id={dpdpReqKindId}
                        value={dpdpReqKindInput}
                        onChange={(e) => setDpdpReqKindInput(e.target.value as DpdpRequestKind)}
                        className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                      >
                        {DPDP_REQUEST_KINDS.map((kind) => (
                          <option key={kind} value={kind}>
                            {copy.dpdpKindOptions[kind]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label htmlFor={dpdpRetentionId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                        {copy.dpdpRetentionLabel}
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
                      {copy.dpdpReasonLabel}
                    </label>
                    <input
                      id={dpdpReqReasonId}
                      type="text"
                      required
                      value={dpdpReqReasonInput}
                      onChange={(e) => setDpdpReqReasonInput(e.target.value)}
                      placeholder={copy.dpdpReasonPlaceholder}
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
                    <span>{copy.dpdpLegalHoldCheckLabel}</span>
                  </label>
                  <div>
                    <Button
                      type="submit"
                      variant="primary"
                      disabled={busyKey === 'dpdp-req-create'}
                      className="min-h-11 text-xs"
                      data-testid="dpdp-request-submit"
                    >
                      {busyKey === 'dpdp-req-create' ? copy.dpdpSubmittingBtn : copy.dpdpSubmitRequestBtn}
                    </Button>
                  </div>
                </form>
              </SurfaceCard>
            </div>

            <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="dpdp-history-card">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
                {copy.dpdpHistoryTitlePrefix} ({dpdpMeta.status === 'loaded' ? dpdpRequests.length : '—'}) &amp;{' '}
                {copy.dpdpConsentsWord} ({dpdpMeta.status === 'loaded' ? consents.length : '—'})
              </h3>

              {dpdpMeta.status === 'error' && (
                <div
                  role="alert"
                  data-testid="dpdp-resource-error"
                  className="rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-3 py-2.5 text-xs text-[var(--ao-danger-fg)] flex flex-wrap items-center justify-between gap-2"
                >
                  <span>
                    {copy.resourceUnavailable} {dpdpMeta.error ? `(${dpdpMeta.error})` : ''}
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void loadAllSafetyData('dpdp')}
                    className="min-h-11 text-xs shrink-0"
                    data-testid="dpdp-retry-btn"
                  >
                    {copy.retryBtn}
                  </Button>
                </div>
              )}

              {dpdpMeta.status === 'loading' && dpdpRequests.length === 0 ? (
                <p className="text-xs text-[var(--ao-muted)]">{copy.resourceLoading}</p>
              ) : shouldShowEmptyResourceMessage(dpdpMeta.status, dpdpRequests.length) ? (
                <p className="text-xs text-[var(--ao-muted)]">{copy.dpdpEmptyRequests}</p>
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
                            {reqItem.legalHold && (
                              <StatusPill tone="warn" label={copy.dpdpLegalHoldBadge} mono showDot={false} />
                            )}
                            {reqItem.statutoryRetentionUntil && (
                              <StatusPill
                                tone="neutral"
                                label={`${copy.dpdpRetainPrefix} ${reqItem.statutoryRetentionUntil}`}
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
                                  aria-label={`${copy.dpdpDecideBtn}: ${reqItem.id}`}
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
                                      {st} {isTerminalDpdpStatus(st) ? ft("safety.mfaTag", "(MFA)") : ''}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  type="date"
                                  aria-label={`${copy.dpdpRetentionLabel}: ${reqItem.id}`}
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
                                  <span>{copy.dpdpLegalHoldLabel}</span>
                                </label>
                              </div>
                              <div className="flex flex-col sm:flex-row gap-2">
                                <input
                                  type="text"
                                  aria-label={`${copy.dpdpDecisionPlaceholder}: ${reqItem.id}`}
                                  value={draft.summary}
                                  onChange={(e) =>
                                    setDpdpDecisionDrafts((prev) => ({
                                      ...prev,
                                      [reqItem.id]: { ...draft, summary: e.target.value },
                                    }))
                                  }
                                  placeholder={copy.dpdpDecisionPlaceholder}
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
                      {copy.dpdpLoadMoreBtn}
                    </Button>
                  )}
                </div>
              )}

              {consents.length > 0 && (
                <div role="region" aria-label={copy.dpdpHistoryTitlePrefix} tabIndex={0} className="ao-focus min-w-0 pt-3 border-t border-[var(--ao-border)] overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[var(--ao-border)] text-[var(--ao-muted)]">
                        <th className="py-2 pr-3 font-medium">{copy.dpdpPurposeCol}</th>
                        <th className="py-2 pr-3 font-medium">{copy.dpdpTypeCol}</th>
                        <th className="py-2 pr-3 font-medium">{copy.dpdpLocaleCol}</th>
                        <th className="py-2 font-medium">{copy.dpdpPolicyCol}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--ao-border)]">
                      {consents.slice(0, 10).map((c) => (
                        <tr key={c.id}>
                          <td className="py-2 pr-3 font-medium text-[var(--ao-ink)]">{c.purpose}</td>
                          <td className="py-2 pr-3">
                            <StatusPill
                              tone={c.granted ? 'success' : 'warn'}
                              label={`${c.requestType} (${c.granted ? copy.dpdpGrantedLabel : copy.dpdpWithdrawnLabel})`}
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
      </div>

      {/* Non-intrusive POSH / DPDP reminder footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ao-muted)] px-1">
        <span className="inline-flex items-center gap-1">
          <CheckCircle2 className="h-3.5 w-3.5 text-[var(--ao-petrol)]" aria-hidden="true" />
          {copy.footerPoshReminder}
        </span>
        <span className="inline-flex items-center gap-1">
          <AlertTriangle className="h-3.5 w-3.5 text-[var(--ao-warn-fg)]" aria-hidden="true" />
          {copy.footerNoPiiReminder}
        </span>
      </div>
    </div>
  );
}

export default SafetySosIncidentsPanel;
