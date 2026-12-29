/**
 * AtithiOps V15.08 — Platform Governance Settings & Maker-Checker Proposal Panel
 *
 * Security & UI Invariants:
 *   - Light Mode `--ao-*` CSS tokens ONLY (zero raw hexes, zero dark classes, zero banned utilities).
 *   - Zero browser storage APIs; all state in React memory.
 *   - `security.admin_mfa_required` is visibly LOCKED ON (`true`) and cannot be disabled.
 *   - Maker != Checker UI lock prevents self-approval; server enforces + audits every decision.
 *   - Mandatory 5-minute (`<= 300s`) action-bound MFA step-up (`X-MFA-Step-Up`) for proposal decisions.
 *   - NFKC + Telugu/Devanagari-digit PII/GPS/secret sanitizer; EN / TE / HI copy via `useI18n()`.
 */
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, KeyRound, Lock, RefreshCw, Settings2, ShieldAlert, XCircle } from 'lucide-react';
import * as z from 'zod/mini';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  validateMfaStepUpResponse,
  validateMfaVerifyResponse,
  type ClientSessionUser,
} from '../domain/productApiClient';
import { useI18n, type SupportedLang } from '../i18n';
import {
  Button,
  MakerCheckerDiffCard,
  MaskedIdentifierChip,
  StatusPill,
  SurfaceCard,
} from '../ui';

export const GOVERNANCE_SETTING_STEP_UP_ACTION = 'GOVERNANCE_SETTING_DECIDE' as const;

const nonEmptyStr = z.string().check(z.minLength(1));
const safeNonNegInt = z.number().check(z.int(), z.minimum(0));

const settingItemSchema = z.object({
  key: nonEmptyStr,
  scope: nonEmptyStr,
  value: nonEmptyStr,
  defaultValue: nonEmptyStr,
  allowedValues: z.nullable(z.array(nonEmptyStr)),
  locked: z.boolean(),
  lockReason: z.nullable(z.string()),
  description: nonEmptyStr,
  updatedAt: z.nullable(z.string()),
  updatedByUserId: z.nullable(z.string()),
});

const settingsResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  adminMfaLockedOn: z.literal(true),
  workerFeePaise: z.literal(0),
  zeroWorkerFee: z.literal(true),
  settings: z.array(settingItemSchema),
  pendingProposalsCount: safeNonNegInt,
  asOf: nonEmptyStr,
});

const proposalItemSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  settingKey: nonEmptyStr,
  settingScope: nonEmptyStr,
  currentValue: nonEmptyStr,
  proposedValue: nonEmptyStr,
  proposerUserId: nonEmptyStr,
  reason: nonEmptyStr,
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED']),
  decidedByUserId: z.nullable(z.string()),
  decisionReason: z.nullable(z.string()),
  mfaGrantId: z.nullable(z.string()),
  decidedAt: z.nullable(z.string()),
  expiresAt: z.nullable(z.string()),
  createdAt: z.string(),
  requiresMfaStepUp: z.boolean(),
  canDecide: z.boolean(),
});

const proposalsResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  items: z.array(proposalItemSchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});

type SettingItem = z.infer<typeof settingItemSchema>;
type ProposalItem = z.infer<typeof proposalItemSchema>;

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;
const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\uFEFF]/g;
const TELUGU_DIGITS_RE = /[\u0C66-\u0C6F]/g;
const DEVANAGARI_DIGITS_RE = /[\u0966-\u096F]/g;
const GPS_PAIR_RE = /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/;
const EMAIL_UPI_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+/i;
const AADHAAR_RE = /\b\d{4}[\s.-]?\d{4}[\s.-]?\d{4}\b/;
const PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/;
const PHONE_RE = /(?:\+?91[\s.-]*)?[6-9](?:[\s.-]*\d){9}\b/;
const SECRET_RE = /\b(?:password|passwd|otp|pin|secret|bearer|token|api[_-]?key)\s*[:=]/i;

function foldIndicDigits(input: string): string {
  return input
    .replace(TELUGU_DIGITS_RE, (ch) => String(ch.charCodeAt(0) - 0x0c66))
    .replace(DEVANAGARI_DIGITS_RE, (ch) => String(ch.charCodeAt(0) - 0x0966));
}

function validateSafeReasonClient(
  raw: string
): { ok: true; text: string } | { ok: false; message: string } {
  if (CONTROL_CHARS_RE.test(raw)) {
    return { ok: false, message: 'Reason cannot include control characters or newlines.' };
  }
  const cleaned = raw.normalize('NFKC').replace(ZERO_WIDTH_RE, '').trim();
  if (cleaned.length < 5 || cleaned.length > 240) {
    return { ok: false, message: 'Reason must be 5–240 safe characters.' };
  }
  const scan = foldIndicDigits(cleaned).replace(/[\u2010-\u2015\u2212]/g, '-');
  if (
    GPS_PAIR_RE.test(scan) ||
    EMAIL_UPI_RE.test(scan) ||
    AADHAAR_RE.test(scan) ||
    PAN_RE.test(scan) ||
    PHONE_RE.test(scan) ||
    SECRET_RE.test(scan)
  ) {
    return { ok: false, message: 'Reason cannot contain PII, GPS coordinates, or secret tokens.' };
  }
  return { ok: true, text: cleaned };
}

function maskUser(id: string | null | undefined): string {
  const s = (id ?? '').trim();
  if (!s) return '••••';
  return s.length > 10 ? `${s.slice(0, 6)}…${s.slice(-4)}` : s;
}

function readServerErr(payload: unknown, status: number): { code: string; message: string } {
  if (payload && typeof payload === 'object') {
    const rec = payload as Record<string, unknown>;
    return {
      code: typeof rec.code === 'string' && rec.code ? rec.code : `HTTP_${status}`,
      message: typeof rec.error === 'string' && rec.error ? rec.error : `Request failed (${status})`,
    };
  }
  return { code: `HTTP_${status}`, message: `Request failed (${status})` };
}

export interface PlatformSettingsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

interface SettingsCopy {
  title: string;
  subtitle: string;
  adminOnlyTitle: string;
  adminOnlyBody: string;
  adminMfaLockedBanner: string;
  lockedBadge: string;
  unlockedBadge: string;
  proposeTitle: string;
  settingSelectLabel: string;
  valueSelectLabel: string;
  reasonLabel: string;
  reasonPlaceholder: string;
  submitProposalBtn: string;
  queueTitle: string;
  decisionReasonLabel: string;
  decisionReasonPlaceholder: string;
  approveBtn: string;
  rejectBtn: string;
  selfApprovalLock: string;
  mfaPromptTitle: string;
  mfaPromptDesc: string;
  mfaTotpLabel: string;
  mfaTokenLabel: string;
  mfaConfirmBtn: string;
  mfaCancelBtn: string;
  refreshBtn: string;
  loadMoreBtn: string;
  loadingLabel: string;
  emptyProposals: string;
}

const COPY: Record<SupportedLang, SettingsCopy> = {
  en: {
    title: 'Platform Governance Settings',
    subtitle: 'Two-person maker-checker tenant policy controls with 5-minute MFA step-up and permanent ADMIN MFA lock.',
    adminOnlyTitle: 'ADMIN Authorization Required',
    adminOnlyBody: 'Platform governance settings and proposals are restricted to verified ADMIN principals.',
    adminMfaLockedBanner: 'ADMIN TOTP MFA (security.admin_mfa_required) is permanently LOCKED ON and cannot be disabled.',
    lockedBadge: 'LOCKED POLICY',
    unlockedBadge: 'CONFIGURABLE',
    proposeTitle: 'Propose Setting Change (Maker)',
    settingSelectLabel: 'Target Governance Setting',
    valueSelectLabel: 'Proposed Value',
    reasonLabel: 'Change Justification (5–240 safe characters, zero PII)',
    reasonPlaceholder: 'e.g. Align session idle timeout with security operations desk shift',
    submitProposalBtn: 'Submit Setting Proposal',
    queueTitle: 'Setting Proposals & Checker Decisions',
    decisionReasonLabel: 'Checker Reason (5–240 safe characters, zero PII)',
    decisionReasonPlaceholder: 'e.g. Verified dual-control justification and compliance alignment',
    approveBtn: 'Approve with MFA',
    rejectBtn: 'Reject with MFA',
    selfApprovalLock: 'Maker != Checker: You proposed this change and cannot decide it.',
    mfaPromptTitle: '5-Minute Action-Bound MFA Step-Up (<= 300s)',
    mfaPromptDesc: 'Enter 6-digit TOTP (if session requires fresh verification) or an active X-MFA-Step-Up grant token.',
    mfaTotpLabel: '6-digit Authenticator TOTP (optional if session already MFA-verified)',
    mfaTokenLabel: 'Existing X-MFA-Step-Up Token (optional)',
    mfaConfirmBtn: 'Issue Grant & Commit Decision',
    mfaCancelBtn: 'Cancel',
    refreshBtn: 'Refresh',
    loadMoreBtn: 'Load More',
    loadingLabel: 'Loading governance settings…',
    emptyProposals: 'No governance setting proposals submitted yet.',
  },
  te: {
    title: 'ప్లాట్‌ఫారమ్ పరిపాలనా సెట్టింగ్‌లు',
    subtitle: '5 నిమిషాల MFA స్టెప్-అప్ మరియు శాశ్వత ADMIN MFA లాక్‌తో మేకర్-చెకర్ పాలసీ నియంత్రణ.',
    adminOnlyTitle: 'ADMIN అనుమతి అవసరం',
    adminOnlyBody: 'ప్లాట్‌ఫారమ్ సెట్టింగ్‌లు మరియు ప్రతిపాదనలు కేవలం ADMIN వినియోగదారులకు మాత్రమే పరిమితం.',
    adminMfaLockedBanner: 'ADMIN TOTP MFA (security.admin_mfa_required) శాశ్వతంగా ఆన్‌లో లాక్ చేయబడింది — దీనిని ఆఫ్ చేయలేరు.',
    lockedBadge: 'లాక్ చేయబడిన విధానం',
    unlockedBadge: 'మార్చదగినది',
    proposeTitle: 'సెట్టింగ్ మార్పును ప్రతిపాదించండి (మేకర్)',
    settingSelectLabel: 'లక్ష్య సెట్టింగ్',
    valueSelectLabel: 'ప్రతిపాదిత విలువ',
    reasonLabel: 'కారణం (5–240 సురక్షిత అక్షరాలు, PII లేదు)',
    reasonPlaceholder: 'ఉదా. సెక్యూరిటీ డెస్క్ షిఫ్ట్ ప్రకారం సెషన్ గడువును సర్దుబాటు చేయడం',
    submitProposalBtn: 'ప్రతిపాదనను సమర్పించండి',
    queueTitle: 'సెట్టింగ్ ప్రతిపాదనలు మరియు చెకర్ నిర్ణయాలు',
    decisionReasonLabel: 'చెకర్ కారణం (5–240 సురక్షిత అక్షరాలు)',
    decisionReasonPlaceholder: 'ఉదా. ద్వి-నియంత్రణ సమీక్ష పూర్తయింది',
    approveBtn: 'MFAతో ఆమోదించండి',
    rejectBtn: 'MFAతో తిరస్కరించండి',
    selfApprovalLock: 'మేకర్ != చెకర్: మీరు సమర్పించిన ప్రతిపాదనను మీరే నిర్ణయించలేరు.',
    mfaPromptTitle: '5 నిమిషాల MFA స్టెప్-అప్ (<= 300s)',
    mfaPromptDesc: '6 అంకెల TOTP కోడ్ లేదా X-MFA-Step-Up టోకెన్ నమోదు చేయండి.',
    mfaTotpLabel: '6 అంకెల TOTP కోడ్',
    mfaTokenLabel: 'X-MFA-Step-Up టోకెన్ (ఐచ్ఛికం)',
    mfaConfirmBtn: 'గ్రాంట్ జారీ చేసి సమర్పించండి',
    mfaCancelBtn: 'రద్దు చేయండి',
    refreshBtn: 'రిఫ్రెష్',
    loadMoreBtn: 'మరిన్ని లోడ్ చేయండి',
    loadingLabel: 'సెట్టింగ్‌లు లోడ్ అవుతున్నాయి…',
    emptyProposals: 'ఇంకా సెట్టింగ్ ప్రతిపాదనలు లేవు.',
  },
  hi: {
    title: 'प्लेटफ़ॉर्म गवर्नेंस सेटिंग्स',
    subtitle: '5-मिनट MFA स्टेप-अप और स्थायी ADMIN MFA लॉक के साथ मेकर-चेकर नीति नियंत्रण।',
    adminOnlyTitle: 'ADMIN अनुमति आवश्यक',
    adminOnlyBody: 'प्लेटफ़ॉर्म सेटिंग्स और प्रस्ताव केवल सत्यापित ADMIN उपयोगकर्ताओं के लिए सीमित हैं।',
    adminMfaLockedBanner: 'ADMIN TOTP MFA (security.admin_mfa_required) स्थायी रूप से चालू और लॉक है — इसे बंद नहीं किया जा सकता।',
    lockedBadge: 'लॉक नीति',
    unlockedBadge: 'कॉन्फ़िगर करने योग्य',
    proposeTitle: 'सेटिंग बदलाव प्रस्तावित करें (मेकर)',
    settingSelectLabel: 'लक्ष्य गवर्नेंस सेटिंग',
    valueSelectLabel: 'प्रस्तावित मान',
    reasonLabel: 'परिवर्तन कारण (5–240 सुरक्षित अक्षर, कोई PII नहीं)',
    reasonPlaceholder: 'उदा. सुरक्षा डेस्क शिफ्ट के अनुसार सत्र टाइमआउट समायोजित करना',
    submitProposalBtn: 'प्रस्ताव जमा करें',
    queueTitle: 'सेटिंग प्रस्ताव एवं चेकर निर्णय',
    decisionReasonLabel: 'चेकर कारण (5–240 सुरक्षित अक्षर)',
    decisionReasonPlaceholder: 'उदा. दोहरे नियंत्रण और नीति अनुपालन की पुष्टि की गई',
    approveBtn: 'MFA से स्वीकृत करें',
    rejectBtn: 'MFA से अस्वीकार करें',
    selfApprovalLock: 'मेकर != चेकर: आप अपने ही प्रस्ताव पर निर्णय नहीं दे सकते।',
    mfaPromptTitle: '5-मिनट एक्शन-बाउंड MFA स्टेप-अप (<= 300s)',
    mfaPromptDesc: '6-अंकीय TOTP कोड या सक्रिय X-MFA-Step-Up टोकन दर्ज करें।',
    mfaTotpLabel: '6-अंकीय TOTP कोड (यदि सत्र सत्यापन आवश्यक हो)',
    mfaTokenLabel: 'मौजूदा X-MFA-Step-Up टोकन (वैकल्पिक)',
    mfaConfirmBtn: 'अनुदान जारी कर निर्णय दर्ज करें',
    mfaCancelBtn: 'रद्द करें',
    refreshBtn: 'रीफ्रेश करें',
    loadMoreBtn: 'और लोड करें',
    loadingLabel: 'गवर्नेंस सेटिंग्स लोड हो रही हैं…',
    emptyProposals: 'अभी तक कोई सेटिंग प्रस्ताव दर्ज नहीं है।',
  },
};

const FIELD_CLASS =
  'ao-focus w-full min-h-11 px-3 py-2 text-xs bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] text-[var(--ao-ink)] placeholder:text-[var(--ao-muted)]';

export function PlatformSettingsPanel({
  authToken,
  authUser,
  onCurrentSessionRevoked,
}: PlatformSettingsPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang] ?? COPY.en;

  const settingSelectId = useId();
  const valueSelectId = useId();
  const proposeReasonId = useId();
  const totpInputId = useId();
  const tokenInputId = useId();

  const [settings, setSettings] = useState<SettingItem[]>([]);
  const [proposals, setProposals] = useState<ProposalItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [selectedKey, setSelectedKey] = useState<string>('');
  const [proposedValue, setProposedValue] = useState<string>('');
  const [proposeReason, setProposeReason] = useState<string>('');
  const [submittingProposal, setSubmittingProposal] = useState(false);

  const [decisionReasons, setDecisionReasons] = useState<Record<string, string>>({});
  const [mfaPrompt, setMfaPrompt] = useState<{
    proposal: ProposalItem;
    decision: 'APPROVED' | 'REJECTED';
    reason: string;
  } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [manualStepUpToken, setManualStepUpToken] = useState('');
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaError, setMfaError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const isAdmin = Boolean(authUser && authUser.role === 'ADMIN' && (authToken || authUser.sub));

  const configurableSettings = useMemo(
    () => settings.filter((s) => !s.locked),
    [settings]
  );

  const selectedSetting = useMemo(
    () => configurableSettings.find((s) => s.key === selectedKey) ?? configurableSettings[0] ?? null,
    [configurableSettings, selectedKey]
  );

  useEffect(() => {
    if (selectedSetting) {
      if (!selectedKey) setSelectedKey(selectedSetting.key);
      const nextAlt =
        selectedSetting.allowedValues?.find((v) => v !== selectedSetting.value) ??
        selectedSetting.allowedValues?.[0] ??
        '';
      setProposedValue(nextAlt);
    }
  }, [selectedSetting, selectedKey]);

  const loadData = useCallback(
    async (opts: { cursor?: string | null; append?: boolean } = {}) => {
      if (!isAdmin) return;
      const append = Boolean(opts.append);
      if (!append) abortRef.current?.abort();
      const controller = new AbortController();
      if (!append) abortRef.current = controller;
      const seq = ++reqSeqRef.current;

      if (append) setLoadingMore(true);
      else {
        setLoading(true);
        setErrorMsg(null);
      }

      try {
        const sp = new URLSearchParams({ limit: '25' });
        if (opts.cursor) sp.set('cursor', opts.cursor);

        if (append) {
          const pRes = await fetch(`/api/v1/governance-settings/proposals?${sp.toString()}`, {
            method: 'GET',
            credentials: 'include',
            headers: buildCookieRequestHeaders({ method: 'GET' }),
            signal: controller.signal,
          });
          if (!mountedRef.current || controller.signal.aborted || seq !== reqSeqRef.current) return;
          const pJson: unknown = await pRes.json().catch(() => null);
          if (!pRes.ok) {
            const err = readServerErr(pJson, pRes.status);
            setErrorMsg(`${err.code}: ${err.message}`);
            return;
          }
          const parsedP = proposalsResponseSchema.safeParse(pJson);
          if (!parsedP.success) {
            setErrorMsg('SCHEMA_ERROR: Invalid proposals page');
            return;
          }
          setProposals((prev) => [...prev, ...parsedP.data.items]);
          setNextCursor(parsedP.data.nextCursor);
          return;
        }

        const [sRes, pRes] = await Promise.all([
          fetch('/api/v1/governance-settings/settings', {
            method: 'GET',
            credentials: 'include',
            headers: buildCookieRequestHeaders({ method: 'GET' }),
            signal: controller.signal,
          }),
          fetch(`/api/v1/governance-settings/proposals?${sp.toString()}`, {
            method: 'GET',
            credentials: 'include',
            headers: buildCookieRequestHeaders({ method: 'GET' }),
            signal: controller.signal,
          }),
        ]);
        if (!mountedRef.current || controller.signal.aborted || seq !== reqSeqRef.current) return;

        const [sJson, pJson] = await Promise.all([
          sRes.json().catch(() => null),
          pRes.json().catch(() => null),
        ]);
        if (!mountedRef.current || controller.signal.aborted || seq !== reqSeqRef.current) return;

        if (!sRes.ok) {
          const err = readServerErr(sJson, sRes.status);
          if (shouldClearSessionForAuthError(sRes.status, err.code)) {
            onCurrentSessionRevoked?.({
              status: sRes.status,
              code: err.code,
              message: formatReauthBannerMessage(err.code),
            });
            return;
          }
          setErrorMsg(`${err.code}: ${err.message}`);
          return;
        }
        if (!pRes.ok) {
          const err = readServerErr(pJson, pRes.status);
          setErrorMsg(`${err.code}: ${err.message}`);
          return;
        }

        const parsedS = settingsResponseSchema.safeParse(sJson);
        const parsedP = proposalsResponseSchema.safeParse(pJson);
        if (!parsedS.success || !parsedP.success) {
          setErrorMsg('SCHEMA_ERROR: Invalid settings or proposals response');
          return;
        }
        setSettings(parsedS.data.settings);
        setProposals(parsedP.data.items);
        setNextCursor(parsedP.data.nextCursor);
      } catch (err) {
        if (!mountedRef.current || controller.signal.aborted || seq !== reqSeqRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : 'Unable to reach governance settings service.');
      } finally {
        if (mountedRef.current && seq === reqSeqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [isAdmin, onCurrentSessionRevoked]
  );

  useEffect(() => {
    if (!isAdmin) {
      setSettings([]);
      setProposals([]);
      setNextCursor(null);
      return;
    }
    void loadData({ append: false });
  }, [isAdmin, loadData]);

  const handleSubmitProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSetting) return;
    setErrorMsg(null);
    setNoticeMsg(null);

    const check = validateSafeReasonClient(proposeReason);
    if (!check.ok) {
      setErrorMsg(check.message);
      return;
    }

    setSubmittingProposal(true);
    try {
      const idemKey = `gov-${selectedSetting.key}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const res = await fetch('/api/v1/governance-settings/proposals', {
        method: 'POST',
        credentials: 'include',
        headers: buildCookieRequestHeaders({ method: 'POST', includeCsrf: true, hasJsonBody: true }),
        body: JSON.stringify({
          settingKey: selectedSetting.key,
          settingScope: selectedSetting.scope,
          proposedValue: proposedValue.trim(),
          reason: check.text,
          idempotencyKey: idemKey,
        }),
      });
      if (!mountedRef.current) return;
      const json: unknown = await res.json().catch(() => null);
      if (!mountedRef.current) return;
      if (!res.ok) {
        const err = readServerErr(json, res.status);
        setErrorMsg(`${err.code}: ${err.message}`);
        return;
      }
      setProposeReason('');
      setNoticeMsg(`Submitted proposal for ${selectedSetting.key} -> ${proposedValue}.`);
      await loadData({ append: false });
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMsg(err instanceof Error ? err.message : 'Failed to submit proposal.');
    } finally {
      if (mountedRef.current) setSubmittingProposal(false);
    }
  };

  const handleOpenDecision = (proposal: ProposalItem, decision: 'APPROVED' | 'REJECTED') => {
    setErrorMsg(null);
    setNoticeMsg(null);
    setMfaError(null);
    if (!proposal.canDecide || proposal.proposerUserId.toLowerCase() === authUser?.sub.toLowerCase()) {
      setErrorMsg(copy.selfApprovalLock);
      return;
    }
    const check = validateSafeReasonClient(decisionReasons[proposal.id] ?? '');
    if (!check.ok) {
      setErrorMsg(check.message);
      return;
    }
    setMfaPrompt({ proposal, decision, reason: check.text });
  };

  const handleCommitMfaDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaPrompt) return;
    setMfaBusy(true);
    setMfaError(null);

    const { proposal, decision, reason } = mfaPrompt;
    const decidePath = `/api/v1/governance-settings/proposals/${encodeURIComponent(proposal.id)}/decide`;

    try {
      let stepUpToken = manualStepUpToken.trim();

      if (!stepUpToken && totpCode.trim()) {
        const verifyRes = await fetch('/api/v1/auth/mfa/verify', {
          method: 'POST',
          credentials: 'include',
          headers: buildCookieRequestHeaders({ method: 'POST', includeCsrf: true, hasJsonBody: true }),
          body: JSON.stringify({ code: totpCode.trim() }),
        });
        if (!mountedRef.current) return;
        const verifyJson: unknown = await verifyRes.json().catch(() => null);
        if (!verifyRes.ok) {
          const err = readServerErr(verifyJson, verifyRes.status);
          setMfaError(`${err.code}: ${err.message}`);
          return;
        }
        const verified = validateMfaVerifyResponse(verifyJson);
        if (!verified.ok) {
          setMfaError(verified.reason);
          return;
        }
      }

      if (!stepUpToken) {
        const stepUpRes = await fetch('/api/v1/auth/mfa/step-up', {
          method: 'POST',
          credentials: 'include',
          headers: buildCookieRequestHeaders({ method: 'POST', includeCsrf: true, hasJsonBody: true }),
          body: JSON.stringify({
            action: GOVERNANCE_SETTING_STEP_UP_ACTION,
            method: 'POST',
            path: decidePath,
            targetId: proposal.id.toLowerCase(),
            body: { decision, reason },
          }),
        });
        if (!mountedRef.current) return;
        const stepUpJson: unknown = await stepUpRes.json().catch(() => null);
        if (!stepUpRes.ok) {
          const err = readServerErr(stepUpJson, stepUpRes.status);
          setMfaError(`${err.code}: ${err.message}`);
          return;
        }
        const parsedGrant = validateMfaStepUpResponse(stepUpJson);
        if (!parsedGrant.ok) {
          setMfaError(parsedGrant.reason);
          return;
        }
        stepUpToken = parsedGrant.value.stepUpToken;
      }

      const decideRes = await fetch(decidePath, {
        method: 'POST',
        credentials: 'include',
        headers: buildCookieRequestHeaders({
          method: 'POST',
          includeCsrf: true,
          hasJsonBody: true,
          extraHeaders: { 'X-MFA-Step-Up': stepUpToken },
        }),
        body: JSON.stringify({ decision, reason }),
      });
      if (!mountedRef.current) return;
      const decideJson: unknown = await decideRes.json().catch(() => null);
      if (!decideRes.ok) {
        const err = readServerErr(decideJson, decideRes.status);
        setMfaError(`${err.code}: ${err.message}`);
        return;
      }

      setMfaPrompt(null);
      setTotpCode('');
      setManualStepUpToken('');
      setDecisionReasons((prev) => {
        const next = { ...prev };
        delete next[proposal.id];
        return next;
      });
      setNoticeMsg(`Proposal ${decision}: ${proposal.settingKey}.`);
      await loadData({ append: false });
    } catch (err) {
      if (!mountedRef.current) return;
      setMfaError(err instanceof Error ? err.message : 'Failed to commit MFA-protected decision.');
    } finally {
      if (mountedRef.current) setMfaBusy(false);
    }
  };

  if (!isAdmin) {
    return (
      <SurfaceCard tone="soft" elevation={1} padding="md" className="space-y-2">
        <div className="flex items-center gap-2 text-[var(--ao-danger-fg)]">
          <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden="true" />
          <h2 className="text-sm font-semibold">{copy.adminOnlyTitle}</h2>
        </div>
        <p className="text-xs text-[var(--ao-ink-soft)]">{copy.adminOnlyBody}</p>
      </SurfaceCard>
    );
  }

  return (
    <section className="space-y-4" aria-label={copy.title}>
      <SurfaceCard elevation={1} padding="md" className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Settings2 className="h-5 w-5 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[var(--ao-ink)]">{copy.title}</h2>
              <StatusPill tone="success" label="ADMIN MFA LOCKED ON" mono />
            </div>
            <p className="text-xs text-[var(--ao-muted)]">{copy.subtitle}</p>
          </div>
          <Button
            variant="secondary"
            size="md"
            onClick={() => void loadData({ append: false })}
            disabled={loading}
            className="min-h-11"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{copy.refreshBtn}</span>
          </Button>
        </div>

        <SurfaceCard tone="petrol-tint" elevation={0} padding="sm" className="flex items-center gap-2">
          <Lock className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
          <span className="text-xs font-medium text-[var(--ao-ink)]">{copy.adminMfaLockedBanner}</span>
        </SurfaceCard>
      </SurfaceCard>

      {errorMsg ? (
        <SurfaceCard tone="soft" elevation={0} padding="sm" role="alert" className="border-[var(--ao-danger-border)]">
          <div className="flex items-center gap-2 text-xs text-[var(--ao-danger-fg)] font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        </SurfaceCard>
      ) : null}

      {noticeMsg ? (
        <SurfaceCard tone="petrol-tint" elevation={0} padding="sm" role="status">
          <div className="flex items-center gap-2 text-xs text-[var(--ao-success-fg)] font-medium">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{noticeMsg}</span>
          </div>
        </SurfaceCard>
      ) : null}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {settings.map((s) => (
          <SurfaceCard key={s.key} elevation={1} padding="md" className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <StatusPill tone="petrol" label={s.scope} mono />
                <StatusPill tone={s.locked ? 'brass' : 'success'} label={s.locked ? copy.lockedBadge : copy.unlockedBadge} mono />
              </div>
              <StatusPill tone="neutral" label={s.value} mono />
            </div>
            <h3 className="text-xs font-semibold text-[var(--ao-ink)] ao-tabular">{s.key}</h3>
            <p className="text-xs text-[var(--ao-ink-soft)]">{s.description}</p>
            {s.lockReason ? (
              <p className="text-xs font-medium text-[var(--ao-brass)]">{s.lockReason}</p>
            ) : null}
          </SurfaceCard>
        ))}
      </div>

      {configurableSettings.length > 0 ? (
        <SurfaceCard as="section" elevation={1} padding="md" className="space-y-3">
          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.proposeTitle}</h3>
          <form onSubmit={handleSubmitProposal} className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label htmlFor={settingSelectId} className="block text-xs font-medium text-[var(--ao-muted)]">
                {copy.settingSelectLabel}
              </label>
              <select
                id={settingSelectId}
                className={FIELD_CLASS}
                value={selectedSetting?.key ?? ''}
                onChange={(e) => setSelectedKey(e.target.value)}
              >
                {configurableSettings.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.key} ({s.value})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor={valueSelectId} className="block text-xs font-medium text-[var(--ao-muted)]">
                {copy.valueSelectLabel}
              </label>
              {selectedSetting?.allowedValues ? (
                <select
                  id={valueSelectId}
                  className={FIELD_CLASS}
                  value={proposedValue}
                  onChange={(e) => setProposedValue(e.target.value)}
                >
                  {selectedSetting.allowedValues.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id={valueSelectId}
                  type="text"
                  className={FIELD_CLASS}
                  value={proposedValue}
                  onChange={(e) => setProposedValue(e.target.value)}
                  required
                />
              )}
            </div>

            <div className="space-y-1 md:col-span-3">
              <label htmlFor={proposeReasonId} className="block text-xs font-medium text-[var(--ao-muted)]">
                {copy.reasonLabel}
              </label>
              <input
                id={proposeReasonId}
                type="text"
                className={FIELD_CLASS}
                value={proposeReason}
                onChange={(e) => setProposeReason(e.target.value)}
                placeholder={copy.reasonPlaceholder}
                minLength={5}
                maxLength={240}
                required
              />
            </div>

            <div className="md:col-span-3">
              <Button type="submit" variant="primary" size="md" disabled={submittingProposal} className="min-h-11">
                {copy.submitProposalBtn}
              </Button>
            </div>
          </form>
        </SurfaceCard>
      ) : null}

      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.queueTitle}</h3>
        {loading ? (
          <SurfaceCard elevation={0} padding="md" role="status">
            <p className="text-xs text-[var(--ao-muted)]">{copy.loadingLabel}</p>
          </SurfaceCard>
        ) : proposals.length === 0 ? (
          <SurfaceCard elevation={0} padding="md">
            <p className="text-xs text-[var(--ao-muted)]">{copy.emptyProposals}</p>
          </SurfaceCard>
        ) : (
          proposals.map((p) => {
            const isMaker = p.proposerUserId.toLowerCase() === (authUser?.sub ?? '').toLowerCase();
            return (
              <MakerCheckerDiffCard
                key={p.id}
                title={p.settingKey}
                referenceId={p.id}
                statusLabel={p.status}
                statusTone={p.status === 'APPROVED' ? 'success' : p.status === 'REJECTED' ? 'danger' : 'warn'}
                makerLabel={maskUser(p.proposerUserId)}
                checkerLabel={p.decidedByUserId ? maskUser(p.decidedByUserId) : undefined}
                reason={p.reason}
                diffs={[{ field: p.settingScope, before: p.currentValue, after: p.proposedValue }]}
                footer={
                  p.status === 'PENDING' ? (
                    <div className="w-full space-y-2">
                      {isMaker ? (
                        <p className="text-xs font-medium text-[var(--ao-warn-fg)]">{copy.selfApprovalLock}</p>
                      ) : (
                        <>
                          <input
                            type="text"
                            className={FIELD_CLASS}
                            aria-label={copy.decisionReasonLabel}
                            placeholder={copy.decisionReasonPlaceholder}
                            value={decisionReasons[p.id] ?? ''}
                            onChange={(e) =>
                              setDecisionReasons((prev) => ({ ...prev, [p.id]: e.target.value }))
                            }
                          />
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              variant="primary"
                              size="md"
                              className="min-h-11"
                              onClick={() => handleOpenDecision(p, 'APPROVED')}
                            >
                              <KeyRound className="h-4 w-4" aria-hidden="true" />
                              <span>{copy.approveBtn}</span>
                            </Button>
                            <Button
                              type="button"
                              variant="danger"
                              size="md"
                              className="min-h-11"
                              onClick={() => handleOpenDecision(p, 'REJECTED')}
                            >
                              <XCircle className="h-4 w-4" aria-hidden="true" />
                              <span>{copy.rejectBtn}</span>
                            </Button>
                          </div>
                        </>
                      )}
                    </div>
                  ) : p.mfaGrantId ? (
                    <MaskedIdentifierChip label="MFA Grant" maskedValue={maskUser(p.mfaGrantId)} />
                  ) : null
                }
              />
            );
          })
        )}

        {nextCursor ? (
          <div className="flex justify-center pt-2">
            <Button
              variant="secondary"
              size="md"
              className="min-h-11"
              disabled={loadingMore}
              onClick={() => void loadData({ cursor: nextCursor, append: true })}
            >
              {copy.loadMoreBtn}
            </Button>
          </div>
        ) : null}
      </div>

      {mfaPrompt ? (
        <SurfaceCard tone="brass-tint" elevation={2} padding="md" className="space-y-3" role="dialog" aria-label={copy.mfaPromptTitle}>
          <div className="flex items-center gap-2 text-[var(--ao-ink)]">
            <KeyRound className="h-5 w-5 text-[var(--ao-brass)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold">{copy.mfaPromptTitle}</h3>
          </div>
          <p className="text-xs text-[var(--ao-ink-soft)]">{copy.mfaPromptDesc}</p>
          {mfaError ? (
            <p className="text-xs font-medium text-[var(--ao-danger-fg)]" role="alert">
              {mfaError}
            </p>
          ) : null}
          <form onSubmit={handleCommitMfaDecision} className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor={totpInputId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                  {copy.mfaTotpLabel}
                </label>
                <input
                  id={totpInputId}
                  type="text"
                  inputMode="numeric"
                  className={FIELD_CLASS}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="123456"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor={tokenInputId} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                  {copy.mfaTokenLabel}
                </label>
                <input
                  id={tokenInputId}
                  type="password"
                  className={FIELD_CLASS}
                  value={manualStepUpToken}
                  onChange={(e) => setManualStepUpToken(e.target.value)}
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="primary" size="md" disabled={mfaBusy} className="min-h-11">
                {copy.mfaConfirmBtn}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="md"
                className="min-h-11"
                onClick={() => setMfaPrompt(null)}
                disabled={mfaBusy}
              >
                {copy.mfaCancelBtn}
              </Button>
            </div>
          </form>
        </SurfaceCard>
      ) : null}
    </section>
  );
}

export default PlatformSettingsPanel;
