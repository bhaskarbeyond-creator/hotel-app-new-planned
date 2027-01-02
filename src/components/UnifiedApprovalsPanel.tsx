import { featureText } from '../i18n/featureLocales';
import { useFeatureText } from '../i18n/useFeatureText';
/**
 * AtithiOps — Unified Approval Queue & Maker!=Checker Decision Panel
 *
 * Security, Concurrency & UI Invariants:
 *   - Light Mode `--ao-*` CSS tokens ONLY (zero raw hexes, zero dark classes, zero banned utilities).
 *   - Zero browser storage APIs: all state stays strictly in React memory.
 *   - Uses `AbortController`, post-await mount/generation guards, `credentials: 'include'`,
 *     and `buildCookieRequestHeaders` (`X-CSRF-Token`) on all mutations.
 *   - Strictly blocks WORKER role (`403`) client-side and enforces Maker != Checker UI locks.
 *   - Supports 5-minute single-use action-bound MFA step-up grants (`X-MFA-Step-Up`) for
 *     high-risk ADMIN decisions (`TENANT_FEATURE_FLAG`, `AGENCY_COMPLIANCE_DOC`, `DISPUTE_RESOLUTION`).
 *   - Rejects PII, GPS coordinates, and control characters client-side after folding Telugu/Devanagari digits.
 */
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Filter,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import * as z from 'zod/mini';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  validateMfaStepUpResponse,
  validateMfaVerifyResponse,
  type ClientSessionUser,
  type ClientUserRole,
} from '../domain/productApiClient';
import { useFeatureCopy } from '../i18n/useFeatureText';
import { useI18n, type SupportedLang, type UiLocale } from '../i18n';
import {
  Button,
  StatusPill,
  SurfaceCard,
  type StatusPillTone,
} from '../ui';

export const APPROVAL_KINDS = [
  'BOOKING_CORRECTION',
  'TENANT_FEATURE_FLAG',
  'AGENCY_COMPLIANCE_DOC',
  'DISPUTE_RESOLUTION',
  'WORKER_SWAP',
  'SHIFT_QUOTE',
] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

export const APPROVAL_DECISIONS = ['APPROVED', 'REJECTED'] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

export const HIGH_RISK_ADMIN_APPROVAL_KINDS: ReadonlySet<ApprovalKind> = new Set<ApprovalKind>([
  'TENANT_FEATURE_FLAG',
  'AGENCY_COMPLIANCE_DOC',
  'DISPUTE_RESOLUTION',
]);

export const UNIFIED_APPROVAL_STEP_UP_ACTION = 'UNIFIED_APPROVAL_DECIDE' as const;

const nonEmptyStr = z.string().check(z.minLength(1));
const safePosInt = z.number().check(z.int(), z.minimum(1));

export const unifiedApprovalQueueItemSchema = z.object({
  id: nonEmptyStr,
  targetId: nonEmptyStr,
  tenantId: nonEmptyStr,
  kind: z.enum(APPROVAL_KINDS),
  status: nonEmptyStr,
  makerUserId: nonEmptyStr,
  rowVersion: safePosInt,
  summary: nonEmptyStr,
  reason: nonEmptyStr,
  bookingId: z.nullable(nonEmptyStr),
  propertyId: z.nullable(nonEmptyStr),
  requiresMfaStepUp: z.boolean(),
  canDecide: z.boolean(),
  createdAt: z.string(),
  expiresAt: z.nullable(z.string()),
});
export type ClientUnifiedApprovalQueueItem = z.infer<typeof unifiedApprovalQueueItemSchema>;

export const unifiedApprovalQueueResponseSchema = z.object({
  ok: z.literal(true),
  items: z.array(unifiedApprovalQueueItemSchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});
export type ClientUnifiedApprovalQueueResponse = z.infer<typeof unifiedApprovalQueueResponseSchema>;

export const unifiedApprovalDecisionRecordSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  kind: z.enum(APPROVAL_KINDS),
  targetId: nonEmptyStr,
  targetVersion: safePosInt,
  makerUserId: nonEmptyStr,
  checkerUserId: nonEmptyStr,
  decision: z.enum(APPROVAL_DECISIONS),
  reason: nonEmptyStr,
  mfaGrantId: z.nullable(nonEmptyStr),
  createdAt: z.string(),
});
export type ClientUnifiedApprovalDecisionRecord = z.infer<
  typeof unifiedApprovalDecisionRecordSchema
>;

export const unifiedApprovalDecideTargetSchema = z.looseObject({
  id: nonEmptyStr,
  kind: z.enum(APPROVAL_KINDS),
  status: nonEmptyStr,
  rowVersion: z.optional(safePosInt),
  updatedAt: z.optional(z.nullable(z.string())),
});

export const unifiedApprovalDecideResponseSchema = z.object({
  ok: z.literal(true),
  decision: unifiedApprovalDecisionRecordSchema,
  target: unifiedApprovalDecideTargetSchema,
});
export type ClientUnifiedApprovalDecideResponse = z.infer<
  typeof unifiedApprovalDecideResponseSchema
>;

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

export function validateUnifiedApprovalQueueResponse(
  payload: unknown
): ParseResult<ClientUnifiedApprovalQueueResponse> {
  return runZodParse(unifiedApprovalQueueResponseSchema, payload, 'Approvals queue response');
}

export function validateUnifiedApprovalDecideResponse(
  payload: unknown
): ParseResult<ClientUnifiedApprovalDecideResponse> {
  return runZodParse(unifiedApprovalDecideResponseSchema, payload, 'Approval decision response');
}

// ---------------------------------------------------------------------------
// Pure Helpers (digit folding, PII/GPS/control-char sanitizer, role & sync)
// ---------------------------------------------------------------------------

const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const ZERO_WIDTH_FORMAT_REGEX = /[\u200B-\u200F\u202A-\u202E\uFEFF]/g;
const UNICODE_HYPHEN_REGEX = /[\u2010-\u2015\u2212]/g;
const TELUGU_DIGITS_REGEX = /[\u0C66-\u0C6F]/g;
const DEVANAGARI_DIGITS_REGEX = /[\u0966-\u096F]/g;
const EXACT_GPS_PAIR_REGEX = /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/;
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

export function foldIndicDigits(input: string): string {
  return input
    .replace(TELUGU_DIGITS_REGEX, (ch) => String(ch.charCodeAt(0) - 0x0c66))
    .replace(DEVANAGARI_DIGITS_REGEX, (ch) => String(ch.charCodeAt(0) - 0x0966));
}

export type ReasonSanitizerCode =
  | 'CONTROL_CHARS'
  | 'LENGTH_OUT_OF_RANGE'
  | 'GPS_COORDS'
  | 'EMAIL_OR_HANDLE'
  | 'PHONE'
  | 'AADHAAR'
  | 'PAN'
  | 'TOKEN_SECRET';

export function validateApprovalDecisionReason(
  raw: string, locale: UiLocale = 'en'
): { ok: true; reason: string } | { ok: false; code: ReasonSanitizerCode; message: string } {
  if (typeof raw !== 'string') {
    return {
      ok: false,
      code: 'LENGTH_OUT_OF_RANGE',
      message: featureText(locale, "approvals.sanitizer.nonString", "Decision reason must be 5–240 safe characters."),
    };
  }
  if (CONTROL_CHARS_REGEX.test(raw)) {
    return {
      ok: false,
      code: 'CONTROL_CHARS',
      message: featureText(locale, "approvals.sanitizer.controlChars", "Decision reason cannot contain control or newline characters."),
    };
  }

  const cleaned = raw.normalize('NFKC').replace(ZERO_WIDTH_FORMAT_REGEX, '').trim();
  if (cleaned.length < 5 || cleaned.length > 240) {
    return {
      ok: false,
      code: 'LENGTH_OUT_OF_RANGE',
      message: featureText(locale, "approvals.sanitizer.lengthRange", "Decision reason must be between 5 and 240 characters."),
    };
  }

  const scanTarget = foldIndicDigits(cleaned).replace(UNICODE_HYPHEN_REGEX, '-');

  if (EXACT_GPS_PAIR_REGEX.test(scanTarget)) {
    return {
      ok: false,
      code: 'GPS_COORDS',
      message: featureText(locale, "approvals.sanitizer.gpsCoords", "Decision reason cannot include exact GPS latitude/longitude coordinates."),
    };
  }
  if (EMAIL_OR_UPI_REGEX.test(scanTarget) || WHATSAPP_LINK_REGEX.test(scanTarget)) {
    return {
      ok: false,
      code: 'EMAIL_OR_HANDLE',
      message: featureText(locale, "approvals.sanitizer.emailOrHandle", "Decision reason cannot contain email addresses, UPI handles, or phone links."),
    };
  }
  if (PAN_REGEX.test(scanTarget)) {
    return {
      ok: false,
      code: 'PAN',
      message: featureText(locale, "approvals.sanitizer.pan", "Decision reason cannot include PAN identifiers."),
    };
  }
  if (AADHAAR_REGEX.test(scanTarget)) {
    return {
      ok: false,
      code: 'AADHAAR',
      message: featureText(locale, "approvals.sanitizer.aadhaar", "Decision reason cannot include 12-digit Aadhaar numbers."),
    };
  }
  if (PHONE_REGEX.test(scanTarget)) {
    return {
      ok: false,
      code: 'PHONE',
      message: featureText(locale, "approvals.sanitizer.phone", "Decision reason cannot include mobile or phone numbers."),
    };
  }
  if (TOKEN_OR_SECRET_REGEX.test(scanTarget)) {
    return {
      ok: false,
      code: 'TOKEN_SECRET',
      message: featureText(locale, "approvals.sanitizer.tokenSecret", "Decision reason cannot include OTPs, PINs, passwords, or tokens."),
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
          message: featureText(locale, "approvals.sanitizer.sensitiveDigits", "Decision reason cannot include phone numbers or sensitive 12-digit IDs."),
        };
      }
    }
  }

  return { ok: true, reason: cleaned };
}

export function getAvailableApprovalKindsForRole(
  role: ClientUserRole | null | undefined
): readonly ApprovalKind[] {
  if (!role || role === 'WORKER') return [];
  if (role === 'ADMIN') return APPROVAL_KINDS;
  if (role === 'BUYER') return ['BOOKING_CORRECTION', 'WORKER_SWAP', 'SHIFT_QUOTE'];
  if (role === 'AGENCY') return ['WORKER_SWAP', 'SHIFT_QUOTE'];
  return [];
}

export function canRoleDecideApprovalKindClient(
  kind: ApprovalKind,
  role: ClientUserRole | null | undefined
): boolean {
  if (!role || role === 'WORKER') return false;
  if (role === 'ADMIN') return true;
  if (role === 'BUYER') {
    return kind === 'BOOKING_CORRECTION' || kind === 'WORKER_SWAP' || kind === 'SHIFT_QUOTE';
  }
  if (role === 'AGENCY') {
    return kind === 'WORKER_SWAP';
  }
  return false;
}

export function canClientUserDecideApprovalItem(
  item: Pick<ClientUnifiedApprovalQueueItem, 'kind' | 'makerUserId' | 'canDecide'>,
  user: Pick<ClientSessionUser, 'sub' | 'role'> | null | undefined
): {
  allowed: boolean;
  reasonCode: 'OK' | 'WORKER_FORBIDDEN' | 'ROLE_FORBIDDEN' | 'USER_IS_MAKER';
} {
  if (!user || user.role === 'WORKER') {
    return { allowed: false, reasonCode: 'WORKER_FORBIDDEN' };
  }
  if (!canRoleDecideApprovalKindClient(item.kind, user.role)) {
    return { allowed: false, reasonCode: 'ROLE_FORBIDDEN' };
  }
  const actorId = user.sub.trim().toLowerCase();
  if (!actorId || item.makerUserId.trim().toLowerCase() === actorId || !item.canDecide) {
    return { allowed: false, reasonCode: 'USER_IS_MAKER' };
  }
  return { allowed: true, reasonCode: 'OK' };
}

export type UnifiedApprovalsSyncPhase = 'INITIAL' | 'LIVE' | 'STALE' | 'UNAVAILABLE';

export function deriveUnifiedApprovalsSyncState(input: {
  authenticated: boolean;
  loading: boolean;
  hasSyncedLive: boolean;
  loadError: boolean;
  staleError: boolean;
}): { phase: UnifiedApprovalsSyncPhase; tone: StatusPillTone } {
  if (!input.authenticated) {
    return { phase: 'UNAVAILABLE', tone: 'neutral' };
  }
  if (input.loadError && !input.hasSyncedLive) {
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

export function buildUnifiedApprovalsQueueQuery(params: {
  kind?: ApprovalKind | 'ALL' | null;
  cursor?: string | null;
  limit?: number;
}): string {
  const sp = new URLSearchParams();
  if (params.kind && params.kind !== 'ALL') {
    sp.set('kind', params.kind);
  }
  if (params.cursor && params.cursor.trim()) {
    sp.set('cursor', params.cursor.trim());
  }
  if (typeof params.limit === 'number' && Number.isInteger(params.limit) && params.limit > 0) {
    sp.set('limit', String(Math.min(100, params.limit)));
  }
  return sp.toString();
}

// ---------------------------------------------------------------------------
// Localized Copy (EN / TE / HI)
// ---------------------------------------------------------------------------

export interface UnifiedApprovalsLocaleCopy {
  title: string;
  subtitle: string;
  historySubtitle: string;
  makerCheckerBadge: string;
  filterLabel: string;
  allKindsLabel: string;
  refreshBtn: string;
  loadMoreBtn: string;
  loadingLabel: string;
  emptyTitle: string;
  emptyBody: string;
  workerBlockedTitle: string;
  workerBlockedBody: string;
  syncInitial: string;
  syncLive: string;
  syncStale: string;
  syncUnavailable: string;
  reasonLabel: string;
  reasonPlaceholder: string;
  approveBtn: string;
  rejectBtn: string;
  makerBlockedHint: string;
  roleViewOnlyHint: string;
  mfaRequiredBadge: string;
  mfaBarTitle: string;
  mfaBarDesc: string;
  mfaConfirmSubmitBtn: string;
  mfaVerifyAndSubmitBtn: string;
  mfaTotpLabel: string;
  mfaTokenInputLabel: string;
  mfaCancelBtn: string;
  mfaOpenSettingsBtn: string;
  rowVersionLabel: string;
  expiresLabel: string;
  createdLabel: string;
  kindLabels: Record<ApprovalKind, string>;
}

export const UNIFIED_APPROVALS_COPY: Record<SupportedLang, UnifiedApprovalsLocaleCopy> = {
  en: {
    title: 'Unified Approval Queue',
    subtitle: 'Tenant-scoped maker-checker queue with optimistic version control and 5-minute MFA step-up for high-risk admin actions.',
    historySubtitle: 'Pending property approvals, shift reports, swaps, and immutable maker-checker audit trail.',
    makerCheckerBadge: 'Maker != Checker',
    filterLabel: 'Approval Category',
    allKindsLabel: 'All Pending Categories',
    refreshBtn: 'Refresh Queue',
    loadMoreBtn: 'Load More',
    loadingLabel: 'Loading pending approvals…',
    emptyTitle: 'No pending approvals in this queue',
    emptyBody: 'All tenant-scoped items matching your role and category filter have been decided or none are awaiting sign-off.',
    workerBlockedTitle: 'Approvals Restricted',
    workerBlockedBody: 'Worker accounts cannot view or decide organization approval queues.',
    syncInitial: 'INITIAL · Awaiting first queue sync',
    syncLive: 'LIVE',
    syncStale: 'STALE · Showing previous queue',
    syncUnavailable: 'UNAVAILABLE',
    reasonLabel: 'Decision Reason (5–240 safe characters, zero PII/GPS)',
    reasonPlaceholder: 'e.g. Verified hotel shift muster count and SLA evidence',
    approveBtn: 'Approve',
    rejectBtn: 'Reject',
    makerBlockedHint: 'Maker != Checker rule: You submitted this request and cannot decide it.',
    roleViewOnlyHint: 'Visible for tracking only — your role cannot decide this category.',
    mfaRequiredBadge: '5-min MFA Step-Up',
    mfaBarTitle: '5-Minute Single-Use MFA Step-Up Required',
    mfaBarDesc: 'This high-risk admin decision is bound to an action-specific 5-minute MFA step-up grant.',
    mfaConfirmSubmitBtn: 'Issue 5-min MFA Grant & Submit',
    mfaVerifyAndSubmitBtn: 'Verify TOTP, Issue Grant & Submit',
    mfaTotpLabel: '6-digit Authenticator TOTP (required if session is not MFA-verified yet)',
    mfaTokenInputLabel: 'Or paste existing X-MFA-Step-Up token (optional)',
    mfaCancelBtn: 'Cancel',
    mfaOpenSettingsBtn: 'Open MFA & Active Sessions',
    rowVersionLabel: 'Version',
    expiresLabel: 'Expires',
    createdLabel: 'Submitted',
    kindLabels: {
      BOOKING_CORRECTION: 'Booking Correction',
      TENANT_FEATURE_FLAG: 'Feature Flag',
      AGENCY_COMPLIANCE_DOC: 'Compliance Doc',
      DISPUTE_RESOLUTION: 'Dispute Resolution',
      WORKER_SWAP: 'Worker Swap',
      SHIFT_QUOTE: 'Shift Quote',
    },
  },
  te: {
    title: 'ఏకీకృత ఆమోద క్యూ',
    subtitle: 'టెనెంట్ పరిధిలో మేకర్-చెకర్ ఆమోద క్యూ మరియు అధిక రిస్క్ అడ్మిన్ నిర్ణయాలకు 5-నిమిషాల MFA స్టెప్-అప్.',
    historySubtitle: 'పెండింగ్ ఆమోదాలు, షిఫ్ట్ నివేదికలు, మార్పులు మరియు మేకర్-చెకర్ ఆడిట్ ట్రయల్.',
    makerCheckerBadge: 'Maker != Checker',
    filterLabel: 'ఆమోద వర్గం',
    allKindsLabel: 'అన్ని పెండింగ్ వర్గాలు',
    refreshBtn: 'క్యూ రిఫ్రెష్',
    loadMoreBtn: 'మరిన్ని లోడ్ చేయండి',
    loadingLabel: 'ఆమోద క్యూ లోడ్ అవుతోంది…',
    emptyTitle: 'ఈ క్యూలో పెండింగ్ ఆమోదాలు లేవు',
    emptyBody: 'మీ పాత్ర మరియు ఫిల్టర్‌కు సరిపోయే అంశాలు అన్నీ పరిష్కరించబడ్డాయి.',
    workerBlockedTitle: 'ఆమోదాలు పరిమితం చేయబడ్డాయి',
    workerBlockedBody: 'వర్కర్ ఖాతాలు సంస్థ ఆమోద క్యూలను చూడలేవు లేదా నిర్ణయించలేవు.',
    syncInitial: 'INITIAL · మొదటి సింక్ కోసం వేచి ఉంది',
    syncLive: 'LIVE',
    syncStale: 'STALE · పాత డేటా చూపుతోంది',
    syncUnavailable: 'UNAVAILABLE',
    reasonLabel: 'నిర్ణయ కారణం (5–240 అక్షరాలు, PII/GPS లేకుండా)',
    reasonPlaceholder: 'ఉదా. మస్టర్ లెక్క మరియు SLA ఆధారాలు ధృవీకరించబడ్డాయి',
    approveBtn: 'ఆమోదించు',
    rejectBtn: 'తిరస్కరించు',
    makerBlockedHint: 'Maker != Checker నియమం: మీ అభ్యర్థనను మీరే ఆమోదించలేరు.',
    roleViewOnlyHint: 'ట్రాకింగ్ కోసం మాత్రమే — మీ పాత్ర ఈ వర్గాన్ని నిర్ణయించలేదు.',
    mfaRequiredBadge: '5-నిమి MFA స్టెప్-అప్',
    mfaBarTitle: '5-నిమిషాల సింగిల్-యూజ్ MFA స్టెప్-అప్ అవసరం',
    mfaBarDesc: 'ఈ అధిక-రిస్క్ అడ్మిన్ నిర్ణయానికి 5-నిమిషాల MFA గ్రాంట్ తప్పనిసరి.',
    mfaConfirmSubmitBtn: '5-నిమి MFA గ్రాంట్ జారీ చేసి సమర్పించు',
    mfaVerifyAndSubmitBtn: 'TOTP ధృవీకరించి సమర్పించు',
    mfaTotpLabel: '6-అంకెల TOTP కోడ్ (సెషన్ ఇంకా ధృవీకరించకపోతే)',
    mfaTokenInputLabel: 'లేదా ఉన్న X-MFA-Step-Up టోకెన్ ఇవ్వండి',
    mfaCancelBtn: 'రద్దు',
    mfaOpenSettingsBtn: 'MFA & సెషన్లు తెరువు',
    rowVersionLabel: 'వెర్షన్',
    expiresLabel: 'గడువు',
    createdLabel: 'సమర్పించినది',
    kindLabels: {
      BOOKING_CORRECTION: 'బుకింగ్ సవరణ',
      TENANT_FEATURE_FLAG: 'ఫీచర్ ఫ్లాగ్',
      AGENCY_COMPLIANCE_DOC: 'కంప్లయన్స్ డాక్యుమెంట్',
      DISPUTE_RESOLUTION: 'వివాద పరిష్కారం',
      WORKER_SWAP: 'వర్కర్ మార్పు',
      SHIFT_QUOTE: 'షిఫ్ట్ కోట్',
    },
  },
  hi: {
    title: 'एकीकृत अनुमोदन कतार',
    subtitle: 'टेनेंट-स्कोप्ड मेकर-चेकर कतार और उच्च-जोखिम एडमिन निर्णयों के लिए 5-मिनट का MFA स्टेप-अप।',
    historySubtitle: 'लंबित प्रॉपर्टी अनुमोदन, शिफ्ट रिपोर्ट, बदलाव और मेकर-चेकर ऑडिट रिकॉर्ड।',
    makerCheckerBadge: 'Maker != Checker',
    filterLabel: 'अनुमोदन श्रेणी',
    allKindsLabel: 'सभी लंबित श्रेणियाँ',
    refreshBtn: 'कतार रीफ़्रेश करें',
    loadMoreBtn: 'और लोड करें',
    loadingLabel: 'लंबित अनुमोदन लोड हो रहे हैं…',
    emptyTitle: 'इस कतार में कोई लंबित अनुमोदन नहीं है',
    emptyBody: 'आपकी भूमिका और श्रेणी फ़िल्टर के सभी आइटम निपटाए जा चुके हैं।',
    workerBlockedTitle: 'अनुमोदन प्रतिबंधित',
    workerBlockedBody: 'वर्कर खाते संगठन की अनुमोदन कतार नहीं देख या तय कर सकते हैं।',
    syncInitial: 'INITIAL · पहले सिंक की प्रतीक्षा',
    syncLive: 'LIVE',
    syncStale: 'STALE · पिछला डेटा दिखाया जा रहा है',
    syncUnavailable: 'UNAVAILABLE',
    reasonLabel: 'निर्णय कारण (5–240 सुरक्षित अक्षर, बिना PII/GPS)',
    reasonPlaceholder: 'जैसे: मस्टर गिनती और SLA साक्ष्य सत्यापित किए गए',
    approveBtn: 'स्वीकृत करें',
    rejectBtn: 'अस्वीकृत करें',
    makerBlockedHint: 'Maker != Checker नियम: आप अपना स्वयं का अनुरोध तय नहीं कर सकते।',
    roleViewOnlyHint: 'केवल देखने के लिए — आपकी भूमिका इस श्रेणी पर निर्णय नहीं ले सकती।',
    mfaRequiredBadge: '5-मिनट MFA स्टेप-अप',
    mfaBarTitle: '5-मिनट सिंगल-यूज़ MFA स्टेप-अप आवश्यक',
    mfaBarDesc: 'यह उच्च-जोखिम एडमिन निर्णय 5-मिनट के एक्शन-बाउंड MFA अनुदान से सुरक्षित है।',
    mfaConfirmSubmitBtn: '5-मिनट MFA अनुदान जारी करें और सबमिट करें',
    mfaVerifyAndSubmitBtn: 'TOTP सत्यापित करें और सबमिट करें',
    mfaTotpLabel: '6-अंकों का TOTP कोड (यदि सत्र अभी सत्यापित नहीं है)',
    mfaTokenInputLabel: 'या मौजूदा X-MFA-Step-Up टोकन पेस्ट करें',
    mfaCancelBtn: 'रद्द करें',
    mfaOpenSettingsBtn: 'MFA और सक्रिय सत्र खोलें',
    rowVersionLabel: 'संस्करण',
    expiresLabel: 'समाप्ति',
    createdLabel: 'प्रस्तुत',
    kindLabels: {
      BOOKING_CORRECTION: 'बुकिंग सुधार',
      TENANT_FEATURE_FLAG: 'फ़ीचर फ़्लैग',
      AGENCY_COMPLIANCE_DOC: 'अनुपालन दस्तावेज़',
      DISPUTE_RESOLUTION: 'विवाद समाधान',
      WORKER_SWAP: 'वर्कर अदला-बदली',
      SHIFT_QUOTE: 'शिफ्ट कोट',
    },
  },
};

function formatIstDateTime(iso: string | null): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  try {
    return (
      new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(ms)) + ' IST'
    );
  } catch {
    return iso.slice(0, 16);
  }
}

function readServerErr(payload: unknown, fallbackStatus: number): {
  code: string;
  message: string;
  currentVersion?: number;
} {
  const obj = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const code =
    typeof obj.code === 'string' && obj.code.trim()
      ? obj.code.trim()
      : typeof obj.error === 'string' && obj.error.trim()
        ? obj.error.trim()
        : `HTTP_${fallbackStatus}`;
  const message =
    typeof obj.error === 'string' && obj.error.trim() && obj.error.trim() !== code
      ? obj.error.trim()
      : typeof obj.message === 'string' && obj.message.trim()
        ? obj.message.trim()
        : `Request failed (${code})`;
  const currentVersion =
    typeof obj.currentVersion === 'number' && Number.isInteger(obj.currentVersion)
      ? obj.currentVersion
      : undefined;
  return { code, message, currentVersion };
}

function formatDecisionErrorMessage(err: {
  code: string;
  message: string;
  currentVersion?: number;
}, locale: UiLocale = 'en'): string {
  switch (err.code) {
    case 'SELF_APPROVAL_FORBIDDEN':
      return featureText(locale, "approvals.err.selfApproval", "Maker != Checker blocked this decision: requester cannot decide their own request.");
    case 'VERSION_CONFLICT':
      return err.currentVersion !== undefined
        ? featureText(locale, "approvals.err.versionConflictWithServer", "Version conflict (server version {currentVersion}). Refresh the queue and retry with your draft reason.", { currentVersion: err.currentVersion })
        : featureText(locale, "approvals.err.rowVersionMismatch", "Row version mismatch. Refresh the queue and retry.");
    case 'ALREADY_DECIDED':
      return featureText(locale, "approvals.err.alreadyDecided", "This approval item has already been finalized by another checker. Refreshing queue recommended.");
    case 'WORKER_CONSENT_REQUIRED':
      return featureText(locale, "approvals.err.workerConsentRequired", "Worker consent is required before this replacement swap can be approved.");
    case 'QUOTE_EXPIRED':
      return featureText(locale, "approvals.err.quoteExpired", "This shift quote has expired and can no longer be approved.");
    case 'MFA_STEP_UP_REQUIRED':
    case 'STEP_UP_EXPIRED':
    case 'STEP_UP_INVALID':
    case 'STEP_UP_INTENT_MISMATCH':
    case 'STEP_UP_REPLAYED':
      return featureText(locale, "approvals.err.mfaStepUpFailed", "MFA Step-Up check failed ({code}): {message}", { code: err.code, message: err.message });
    case 'MFA_NOT_ENROLLED':
      return featureText(locale, "approvals.err.mfaNotEnrolled", "Admin TOTP MFA is not enrolled yet. Open MFA & Active Sessions to enroll first.");
    default:
      return `${err.code}: ${err.message}`;
  }
}

export interface UnifiedApprovalsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialViewMode?: 'queue' | 'history';
  onDecisionCommitted?: (record: ClientUnifiedApprovalDecisionRecord) => void;
  onOpenMfaSettings?: () => void;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

export function UnifiedApprovalsPanel({
  authToken,
  authUser,
  initialViewMode = 'queue',
  onDecisionCommitted,
  onOpenMfaSettings,
  onCurrentSessionRevoked,
}: UnifiedApprovalsPanelProps) {
  const ft = useFeatureText();
  const { lang, locale } = useI18n();
  const copy = useFeatureCopy('approvals', UNIFIED_APPROVALS_COPY[lang] ?? UNIFIED_APPROVALS_COPY.en);

  const filterSelectId = useId();
  const totpInputId = useId();
  const manualStepUpInputId = useId();

  const availableKinds = useMemo(
    () => getAvailableApprovalKindsForRole(authUser?.role),
    [authUser?.role]
  );

  const [selectedKind, setSelectedKind] = useState<ApprovalKind | 'ALL'>('ALL');
  const [items, setItems] = useState<ClientUnifiedApprovalQueueItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [asOf, setAsOf] = useState<string | null>(null);
  const [hasSyncedLive, setHasSyncedLive] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [staleError, setStaleError] = useState<string | null>(null);

  // Per-item draft decision reason keyed by `${kind}:${targetId}` (preserved across conflicts)
  const [draftReasons, setDraftReasons] = useState<Record<string, string>>({});
  const [decisionBusyKey, setDecisionBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lastDecisionNotice, setLastDecisionNotice] = useState<{
    decision: ClientUnifiedApprovalDecisionRecord;
    nextStatus: string;
  } | null>(null);

  // Inline 5-min MFA step-up state for high-risk ADMIN items
  const [mfaPrompt, setMfaPrompt] = useState<{
    itemKey: string;
    item: ClientUnifiedApprovalQueueItem;
    decision: ApprovalDecision;
    reason: string;
    needsTotpVerify: boolean;
  } | null>(null);
  const [totpCodeInput, setTotpCodeInput] = useState<string>('');
  const [manualStepUpToken, setManualStepUpToken] = useState<string>('');
  const [mfaBusy, setMfaBusy] = useState<boolean>(false);
  const [mfaError, setMfaError] = useState<string | null>(null);

  const mountedRef = useRef<boolean>(true);
  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef<number>(0);
  const itemsCountRef = useRef<number>(0);

  useEffect(() => {
    itemsCountRef.current = items.length;
  }, [items.length]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const isWorker = authUser?.role === 'WORKER';
  const isAuthenticated = Boolean(authUser && (authToken || authToken === 'COOKIE_SESSION' || authUser.sub));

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

  const loadQueue = useCallback(
    async (opts: { cursor?: string | null; append?: boolean } = {}) => {
      if (!authUser || authUser.role === 'WORKER') return;
      const append = Boolean(opts.append);

      if (!append) {
        abortRef.current?.abort();
      }
      const controller = new AbortController();
      if (!append) {
        abortRef.current = controller;
      }
      const seq = ++requestSeqRef.current;

      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setLoadError(null);
        setStaleError(null);
      }

      try {
        const qs = buildUnifiedApprovalsQueueQuery({
          kind: selectedKind,
          cursor: opts.cursor ?? null,
          limit: 25,
        });
        const url = qs ? `/api/v1/approvals/queue?${qs}` : '/api/v1/approvals/queue';
        const res = await fetch(url, {
          method: 'GET',
          credentials: 'include',
          headers: buildCookieRequestHeaders({ method: 'GET' }),
          signal: controller.signal,
        });

        if (!mountedRef.current || controller.signal.aborted || seq !== requestSeqRef.current) {
          return;
        }

        const payload: unknown = await res.json().catch(() => null);
        if (!mountedRef.current || controller.signal.aborted || seq !== requestSeqRef.current) {
          return;
        }

        if (!res.ok) {
          const err = readServerErr(payload, res.status);
          if (checkSessionRevoked(res.status, err.code)) return;
          const msg = `${err.code}: ${err.message}`;
          if (append || itemsCountRef.current > 0) {
            setStaleError(msg);
          } else {
            setItems([]);
            setNextCursor(null);
            setLoadError(msg);
          }
          return;
        }

        const parsed = validateUnifiedApprovalQueueResponse(payload);
        if (!parsed.ok) {
          if (append || itemsCountRef.current > 0) {
            setStaleError(parsed.reason);
          } else {
            setLoadError(parsed.reason);
          }
          return;
        }

        setItems((prev) => (append ? [...prev, ...parsed.value.items] : parsed.value.items));
        setNextCursor(parsed.value.nextCursor);
        setAsOf(parsed.value.asOf);
        setHasSyncedLive(true);
        setLoadError(null);
        setStaleError(null);
      } catch (err) {
        if (!mountedRef.current || controller.signal.aborted || seq !== requestSeqRef.current) {
          return;
        }
        const msg = err instanceof Error ? err.message : ft("approvals.err.unreachableQueue", "Unable to reach approvals queue service.");
        if (append || itemsCountRef.current > 0) {
          setStaleError(msg);
        } else {
          setLoadError(msg);
        }
      } finally {
        if (mountedRef.current && seq === requestSeqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [authUser, selectedKind, checkSessionRevoked, ft]
  );

  useEffect(() => {
    if (!authUser || authUser.role === 'WORKER') {
      setItems([]);
      setNextCursor(null);
      setHasSyncedLive(false);
      return;
    }
    void loadQueue({ append: false });
  }, [authUser, selectedKind, loadQueue]);

  const submitDecisionRequest = useCallback(
    async (
      item: ClientUnifiedApprovalQueueItem,
      decision: ApprovalDecision,
      cleanReason: string,
      stepUpToken?: string | null
    ): Promise<
      | { ok: true; data: ClientUnifiedApprovalDecideResponse }
      | { ok: false; status: number; code: string; message: string; currentVersion?: number }
    > => {
      const path = `/api/v1/approvals/${encodeURIComponent(item.kind)}/${encodeURIComponent(item.targetId)}/decide`;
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
        body: JSON.stringify({
          decision,
          expectedRowVersion: item.rowVersion,
          reason: cleanReason,
        }),
      });
      if (!mountedRef.current) {
        return { ok: false, status: 0, code: 'UNMOUNTED', message: 'Component unmounted' };
      }
      const payload: unknown = await res.json().catch(() => null);
      if (!mountedRef.current) {
        return { ok: false, status: 0, code: 'UNMOUNTED', message: 'Component unmounted' };
      }
      if (!res.ok) {
        const err = readServerErr(payload, res.status);
        return { ok: false, status: res.status, ...err };
      }
      const parsed = validateUnifiedApprovalDecideResponse(payload);
      if (!parsed.ok) {
        return { ok: false, status: res.status, code: 'SCHEMA_INVALID', message: parsed.reason };
      }
      return { ok: true, data: parsed.value };
    },
    []
  );

  const handleDecisionSuccess = useCallback(
    (itemKey: string, resData: ClientUnifiedApprovalDecideResponse) => {
      setItems((prev) =>
        prev.filter((row) => `${row.kind}:${row.targetId}` !== itemKey)
      );
      setDraftReasons((prev) => {
        const next = { ...prev };
        delete next[itemKey];
        return next;
      });
      setMfaPrompt(null);
      setTotpCodeInput('');
      setManualStepUpToken('');
      setMfaError(null);
      setActionError(null);
      setLastDecisionNotice({
        decision: resData.decision,
        nextStatus: resData.target.status,
      });
      onDecisionCommitted?.(resData.decision);
    },
    [onDecisionCommitted]
  );

  const handleInitiateDecision = async (
    item: ClientUnifiedApprovalQueueItem,
    decision: ApprovalDecision
  ) => {
    const itemKey = `${item.kind}:${item.targetId}`;
    setActionError(null);
    setMfaError(null);

    const permission = canClientUserDecideApprovalItem(item, authUser);
    if (!permission.allowed) {
      setActionError(
        permission.reasonCode === 'USER_IS_MAKER' ? copy.makerBlockedHint : copy.roleViewOnlyHint
      );
      return;
    }

    const rawReason = draftReasons[itemKey] ?? '';
    const check = validateApprovalDecisionReason(rawReason, locale);
    if (!check.ok) {
      setActionError(check.message);
      return;
    }

    if (item.requiresMfaStepUp) {
      setMfaPrompt({
        itemKey,
        item,
        decision,
        reason: check.reason,
        needsTotpVerify: false,
      });
      return;
    }

    setDecisionBusyKey(itemKey);
    try {
      const outcome = await submitDecisionRequest(item, decision, check.reason);
      if (!mountedRef.current) return;
      if (!outcome.ok) {
        if (checkSessionRevoked(outcome.status, outcome.code)) return;
        setActionError(formatDecisionErrorMessage(outcome, locale));
        return;
      }
      handleDecisionSuccess(itemKey, outcome.data);
    } catch (err) {
      if (!mountedRef.current) return;
      setActionError(err instanceof Error ? err.message : ft("approvals.err.networkSubmit", "Network error submitting decision."));
    } finally {
      if (mountedRef.current) {
        setDecisionBusyKey(null);
      }
    }
  };

  const handleConfirmMfaDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaPrompt) return;
    setMfaBusy(true);
    setMfaError(null);
    setActionError(null);

    const { item, itemKey, decision, reason } = mfaPrompt;
    const decidePath = `/api/v1/approvals/${encodeURIComponent(item.kind)}/${encodeURIComponent(item.targetId)}/decide`;

    try {
      let stepUpToken = manualStepUpToken.trim();

      if (!stepUpToken && totpCodeInput.trim()) {
        const verifyRes = await fetch('/api/v1/auth/mfa/verify', {
          method: 'POST',
          credentials: 'include',
          headers: buildCookieRequestHeaders({
            method: 'POST',
            includeCsrf: true,
            hasJsonBody: true,
          }),
          body: JSON.stringify({ code: totpCodeInput.trim() }),
        });
        if (!mountedRef.current) return;
        const verifyPayload: unknown = await verifyRes.json().catch(() => null);
        if (!mountedRef.current) return;
        if (!verifyRes.ok) {
          const err = readServerErr(verifyPayload, verifyRes.status);
          if (checkSessionRevoked(verifyRes.status, err.code)) return;
          setMfaError(formatDecisionErrorMessage(err, locale));
          return;
        }
        const verifiedParsed = validateMfaVerifyResponse(verifyPayload);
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
            action: UNIFIED_APPROVAL_STEP_UP_ACTION,
            method: 'POST',
            path: decidePath,
            targetId: item.targetId.toLowerCase(),
            body: {
              decision,
              expectedRowVersion: item.rowVersion,
              reason,
            },
          }),
        });
        if (!mountedRef.current) return;
        const stepUpPayload: unknown = await stepUpRes.json().catch(() => null);
        if (!mountedRef.current) return;

        if (!stepUpRes.ok) {
          const err = readServerErr(stepUpPayload, stepUpRes.status);
          if (checkSessionRevoked(stepUpRes.status, err.code)) return;
          if (err.code === 'MFA_NOT_ENROLLED') {
            // In non-enforced sandbox environments, allow direct decide probe; server returns 403 MFA_STEP_UP_REQUIRED if enforced.
            const directProbe = await submitDecisionRequest(item, decision, reason, null);
            if (!mountedRef.current) return;
            if (directProbe.ok) {
              handleDecisionSuccess(itemKey, directProbe.data);
              return;
            }
            if (checkSessionRevoked(directProbe.status, directProbe.code)) return;
            setMfaError(formatDecisionErrorMessage(directProbe, locale));
            return;
          }
          if (err.code === 'STEP_UP_INVALID') {
            setMfaPrompt((prev) => (prev ? { ...prev, needsTotpVerify: true } : prev));
          }
          setMfaError(formatDecisionErrorMessage(err, locale));
          return;
        }

        const parsedStepUp = validateMfaStepUpResponse(stepUpPayload);
        if (!parsedStepUp.ok) {
          setMfaError(parsedStepUp.reason);
          return;
        }
        stepUpToken = parsedStepUp.value.stepUpToken;
      }

      const outcome = await submitDecisionRequest(item, decision, reason, stepUpToken);
      if (!mountedRef.current) return;
      if (!outcome.ok) {
        if (checkSessionRevoked(outcome.status, outcome.code)) return;
        setMfaError(formatDecisionErrorMessage(outcome, locale));
        return;
      }
      handleDecisionSuccess(itemKey, outcome.data);
    } catch (err) {
      if (!mountedRef.current) return;
      setMfaError(err instanceof Error ? err.message : ft("approvals.err.networkMfaSubmit", "Network error during MFA step-up decision."));
    } finally {
      if (mountedRef.current) {
        setMfaBusy(false);
      }
    }
  };

  if (isWorker) {
    return (
      <SurfaceCard elevation={1} padding="md" data-testid="unified-approvals-worker-blocked">
        <div role="alert" className="flex items-start gap-3">
          <ShieldAlert className="h-5 w-5 text-[var(--ao-danger-fg)] shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1 min-w-0">
            <h2 className="text-base font-semibold text-[var(--ao-ink)]">{copy.workerBlockedTitle}</h2>
            <p className="text-sm text-[var(--ao-ink-soft)]">{copy.workerBlockedBody}</p>
          </div>
        </div>
      </SurfaceCard>
    );
  }

  const syncState = deriveUnifiedApprovalsSyncState({
    authenticated: isAuthenticated,
    loading,
    hasSyncedLive,
    loadError: Boolean(loadError),
    staleError: Boolean(staleError),
  });

  const syncText =
    syncState.phase === 'LIVE'
      ? `${copy.syncLive} · ${items.length}`
      : syncState.phase === 'STALE'
        ? copy.syncStale
        : syncState.phase === 'UNAVAILABLE'
          ? copy.syncUnavailable
          : copy.syncInitial;

  return (
    <section
      data-testid="unified-approvals-panel"
      className="space-y-5 min-w-0"
      aria-label={copy.title}
    >
      {/* Header & Honest Sync Status */}
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 min-w-0">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 className="ao-editorial-h1 text-xl text-[var(--ao-ink)] break-words">
                {copy.title}
              </h2>
              <StatusPill tone="warn" label={copy.makerCheckerBadge} mono showDot={false} />
            </div>
            <p className="text-xs text-[var(--ao-ink-soft)] break-words">
              {initialViewMode === 'history' ? copy.historySubtitle : copy.subtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div
              role="status"
              aria-live="polite"
              data-testid="unified-approvals-sync-status"
              className="flex flex-wrap items-center gap-2"
            >
              <StatusPill tone={syncState.tone} label={syncText} mono />
              {asOf && (
                <span className="text-xs text-[var(--ao-muted)] ao-tabular">
                  {formatIstDateTime(asOf)}
                </span>
              )}
            </div>
            <Button
              type="button"
              variant="secondary"
              data-testid="unified-approvals-refresh-btn"
              onClick={() => void loadQueue({ append: false })}
              disabled={loading || !isAuthenticated}
              leftIcon={<RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />}
              className="min-h-11 text-xs font-semibold"
            >
              {copy.refreshBtn}
            </Button>
          </div>
        </div>

        {/* Category Filter */}
        <div className="border-t border-[var(--ao-border)] pt-3 flex flex-col sm:flex-row sm:items-end justify-between gap-3 min-w-0">
          <div className="w-full sm:max-w-xs space-y-1 min-w-0">
            <label
              htmlFor={filterSelectId}
              className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ao-ink-soft)]"
            >
              <Filter className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{copy.filterLabel}</span>
            </label>
            <select
              id={filterSelectId}
              data-testid="unified-approvals-kind-filter"
              value={selectedKind}
              onChange={(e) => setSelectedKind(e.target.value as ApprovalKind | 'ALL')}
              className="ao-focus w-full min-h-11 px-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
            >
              <option value="ALL">{copy.allKindsLabel}</option>
              {availableKinds.map((kind) => (
                <option key={kind} value={kind}>
                  {copy.kindLabels[kind]}
                </option>
              ))}
            </select>
          </div>
        </div>
      </SurfaceCard>

      {/* Banners (Stale / Error / Decision Receipt) */}
      {(loadError || staleError || actionError) && (
        <div
          role="alert"
          data-testid="unified-approvals-error-banner"
          className="rounded-[var(--ao-radius-card)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] p-4 flex items-start gap-3"
        >
          <AlertTriangle className="h-5 w-5 text-[var(--ao-danger-fg)] shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-sm font-medium text-[var(--ao-danger-fg)] break-words min-w-0">
            {actionError ?? staleError ?? loadError}
          </p>
        </div>
      )}

      {lastDecisionNotice && (
        <div
          role="status"
          aria-live="polite"
          data-testid="unified-approvals-decision-receipt"
          className="rounded-[var(--ao-radius-card)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] p-4 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <CheckCircle2 className="h-5 w-5 text-[var(--ao-success-fg)] shrink-0" aria-hidden="true" />
            <div className="text-sm text-[var(--ao-success-fg)] min-w-0 break-words">
              <span className="font-semibold">
                {copy.kindLabels[lastDecisionNotice.decision.kind]} · {lastDecisionNotice.decision.decision}
              </span>{' '}
              ({lastDecisionNotice.nextStatus}) — {lastDecisionNotice.decision.reason}
            </div>
          </div>
          {lastDecisionNotice.decision.mfaGrantId && (
            <StatusPill tone="petrol" label={ft("approvals.mfaVerifiedBadge", "MFA Verified")} mono showDot={false} />
          )}
        </div>
      )}

      {/* Queue List */}
      {loading && items.length === 0 ? (
        <SurfaceCard elevation={1} padding="md">
          <div role="status" aria-live="polite" className="text-sm text-[var(--ao-muted)] py-4">
            {copy.loadingLabel}
          </div>
        </SurfaceCard>
      ) : items.length === 0 ? (
        <SurfaceCard elevation={1} padding="md" data-testid="unified-approvals-empty-state">
          <div className="space-y-1 py-3">
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.emptyTitle}</h3>
            <p className="text-xs text-[var(--ao-muted)]">{copy.emptyBody}</p>
          </div>
        </SurfaceCard>
      ) : (
        <div className="space-y-4 overflow-x-auto min-w-0" data-testid="unified-approvals-list">
          {items.map((item) => {
            const itemKey = `${item.kind}:${item.targetId}`;
            const permission = canClientUserDecideApprovalItem(item, authUser);
            const reasonInputId = `approval-reason-${item.kind}-${item.targetId}`;
            const draftReason = draftReasons[itemKey] ?? '';
            const isBusy = decisionBusyKey === itemKey;
            const isMfaOpen = mfaPrompt?.itemKey === itemKey;

            return (
              <SurfaceCard
                key={itemKey}
                elevation={1}
                padding="md"
                data-testid={`approval-item-${item.targetId}`}
                className="space-y-3 min-w-0"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 min-w-0">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill
                        tone={item.requiresMfaStepUp ? 'warn' : 'petrol'}
                        label={copy.kindLabels[item.kind]}
                        showDot={false}
                      />
                      <StatusPill tone="neutral" label={item.status} mono showDot={false} />
                      <StatusPill
                        tone="neutral"
                        label={`${copy.rowVersionLabel} v${item.rowVersion}`}
                        mono
                        showDot={false}
                      />
                      {item.requiresMfaStepUp && (
                        <StatusPill tone="warn" label={copy.mfaRequiredBadge} mono showDot={false} />
                      )}
                    </div>
                    <h3 className="text-sm font-semibold text-[var(--ao-ink)] break-words">
                      {item.summary}
                    </h3>
                    <p className="text-xs text-[var(--ao-ink-soft)] break-words">
                      {item.reason}
                    </p>
                  </div>

                  <div className="text-xs text-[var(--ao-muted)] ao-tabular shrink-0 space-y-0.5">
                    <div>
                      {copy.createdLabel}: {formatIstDateTime(item.createdAt)}
                    </div>
                    {item.expiresAt && (
                      <div className="flex items-center gap-1">
                        <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>
                          {copy.expiresLabel}: {formatIstDateTime(item.expiresAt)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Permission Lock Notice or Decision Controls */}
                {!permission.allowed ? (
                  <div
                    data-testid={`approval-locked-${item.targetId}`}
                    title={
                      permission.reasonCode === 'USER_IS_MAKER'
                        ? copy.makerBlockedHint
                        : copy.roleViewOnlyHint
                    }
                    className="rounded-[var(--ao-radius-md)] border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <p className="text-xs font-medium text-[var(--ao-warn-fg)] break-words">
                      {permission.reasonCode === 'USER_IS_MAKER'
                        ? copy.makerBlockedHint
                        : copy.roleViewOnlyHint}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Button
                        type="button"
                        variant="secondary"
                        disabled
                        title={
                          permission.reasonCode === 'USER_IS_MAKER'
                            ? copy.makerBlockedHint
                            : copy.roleViewOnlyHint
                        }
                        className="min-h-11 text-xs"
                      >
                        {copy.approveBtn}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled
                        title={
                          permission.reasonCode === 'USER_IS_MAKER'
                            ? copy.makerBlockedHint
                            : copy.roleViewOnlyHint
                        }
                        className="min-h-11 text-xs"
                      >
                        {copy.rejectBtn}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="border-t border-[var(--ao-border)] pt-3 space-y-3 min-w-0">
                    <div className="space-y-1 min-w-0">
                      <label
                        htmlFor={reasonInputId}
                        className="block text-xs font-semibold text-[var(--ao-ink-soft)]"
                      >
                        {copy.reasonLabel}
                      </label>
                      <input
                        id={reasonInputId}
                        type="text"
                        maxLength={240}
                        data-testid={`approval-reason-input-${item.targetId}`}
                        value={draftReason}
                        onChange={(e) =>
                          setDraftReasons((prev) => ({
                            ...prev,
                            [itemKey]: e.target.value,
                          }))
                        }
                        placeholder={copy.reasonPlaceholder}
                        className="ao-focus w-full min-h-11 px-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)] placeholder:text-[var(--ao-muted)]"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="primary"
                        data-testid={`approval-approve-btn-${item.targetId}`}
                        disabled={isBusy || mfaBusy}
                        onClick={() => void handleInitiateDecision(item, 'APPROVED')}
                        leftIcon={<CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
                        className="min-h-11 text-xs font-semibold"
                      >
                        {copy.approveBtn}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        data-testid={`approval-reject-btn-${item.targetId}`}
                        disabled={isBusy || mfaBusy}
                        onClick={() => void handleInitiateDecision(item, 'REJECTED')}
                        leftIcon={<XCircle className="h-4 w-4" aria-hidden="true" />}
                        className="min-h-11 text-xs font-semibold"
                      >
                        {copy.rejectBtn}
                      </Button>
                    </div>
                  </div>
                )}

                {/* Inline 5-min MFA Step-Up Bar for ADMIN high-risk decisions */}
                {isMfaOpen && mfaPrompt && (
                  <form
                    onSubmit={(e) => void handleConfirmMfaDecision(e)}
                    role="region"
                    aria-label={copy.mfaBarTitle}
                    data-testid={`approval-mfa-stepup-${item.targetId}`}
                    className="rounded-[var(--ao-radius-md)] border border-[var(--ao-warn-border)] bg-[var(--ao-surface-alt)] p-3.5 space-y-3"
                  >
                    <div className="flex items-start gap-2.5">
                      <KeyRound className="h-4 w-4 text-[var(--ao-petrol)] shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="space-y-0.5 min-w-0">
                        <div className="text-xs font-semibold text-[var(--ao-ink)]">
                          {copy.mfaBarTitle} — {mfaPrompt.decision}
                        </div>
                        <p className="text-xs text-[var(--ao-ink-soft)] break-words">
                          {copy.mfaBarDesc}
                        </p>
                      </div>
                    </div>

                    {mfaError && (
                      <div
                        role="alert"
                        className="rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-3 py-2 text-xs font-medium text-[var(--ao-danger-fg)]"
                      >
                        {mfaError}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label
                          htmlFor={totpInputId}
                          className="block text-xs font-medium text-[var(--ao-ink-soft)]"
                        >
                          {copy.mfaTotpLabel}
                        </label>
                        <input
                          id={totpInputId}
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          maxLength={8}
                          value={totpCodeInput}
                          onChange={(e) => setTotpCodeInput(e.target.value)}
                          placeholder="123456"
                          className="ao-focus w-full min-h-11 px-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-sm ao-tabular text-[var(--ao-ink)]"
                        />
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor={manualStepUpInputId}
                          className="block text-xs font-medium text-[var(--ao-ink-soft)]"
                        >
                          {copy.mfaTokenInputLabel}
                        </label>
                        <input
                          id={manualStepUpInputId}
                          type="password"
                          value={manualStepUpToken}
                          onChange={(e) => setManualStepUpToken(e.target.value)}
                          placeholder={ft("approvals.mfaTokenPlaceholder", "Optional step-up token")}
                          className="ao-focus w-full min-h-11 px-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-sm ao-tabular text-[var(--ao-ink)]"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="submit"
                        variant="primary"
                        disabled={mfaBusy}
                        data-testid={`approval-mfa-submit-${item.targetId}`}
                        className="min-h-11 text-xs font-semibold"
                      >
                        {totpCodeInput.trim() ? copy.mfaVerifyAndSubmitBtn : copy.mfaConfirmSubmitBtn}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={mfaBusy}
                        onClick={() => {
                          setMfaPrompt(null);
                          setMfaError(null);
                        }}
                        className="min-h-11 text-xs"
                      >
                        {copy.mfaCancelBtn}
                      </Button>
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
                  </form>
                )}
              </SurfaceCard>
            );
          })}

          {nextCursor && (
            <div className="flex justify-center pt-2">
              <Button
                type="button"
                variant="secondary"
                data-testid="unified-approvals-load-more-btn"
                disabled={loadingMore}
                onClick={() => void loadQueue({ cursor: nextCursor, append: true })}
                className="min-h-11 text-xs font-semibold"
              >
                {copy.loadMoreBtn}
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default UnifiedApprovalsPanel;
