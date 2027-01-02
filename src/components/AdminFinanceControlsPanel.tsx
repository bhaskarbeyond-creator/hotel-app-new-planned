/**
 * AtithiOps V15.08 — V4-09A-ISOLATED: Admin Finance Controls Panel
 * Covers: `admin.finance.credit-notes`, `admin.finance.tds-register`, `admin.finance.month-close`.
 *
 * Security & UI Invariants:
 *   - Light Mode `--ao-*` tokens ONLY; zero raw hexes, zero dark classes, zero banned utilities.
 *   - Zero browser web-storage; React state only.
 *   - Strictly ADMIN role; zero fake data when offline or 503; honest NOT_CONFIGURED IRP/RazorpayX status.
 *   - Maker != Checker + 5-min MFA step-up token on close/reopen/CN/DN/TDS/export sign-off.
 */
import { useFeatureText, useFeatureCopy } from '../i18n/useFeatureText';
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Download, FileCheck2, Landmark, Lock, RefreshCw, Scale } from 'lucide-react';
import * as z from 'zod/mini';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  type ClientSessionUser,
} from '../domain/productApiClient';
import { useI18n, type SupportedLang } from '../i18n';
import { Button, MaskedIdentifierChip, StatusPill, SurfaceCard, ZeroFeeTrustShield } from '../ui';

const nonEmptyStr = z.string().check(z.minLength(1));
const bigintPaiseStr = z.string().check(z.regex(/^-?[0-9]+$/));

const proposalSchema = z.object({
  id: nonEmptyStr,
  proposalKind: nonEmptyStr,
  resolutionState: nonEmptyStr,
  fyCode: nonEmptyStr,
  periodMonth: nonEmptyStr,
  invoiceId: z.nullable(nonEmptyStr),
  adjustmentKind: z.nullable(nonEmptyStr),
  amountPaise: z.nullable(bigintPaiseStr),
  workerFeePaise: z.literal('0'),
  makerUserId: nonEmptyStr,
  reason: nonEmptyStr,
  payloadSha256: nonEmptyStr,
  createdAt: nonEmptyStr,
});

const periodEventSchema = z.object({
  id: nonEmptyStr,
  fyCode: nonEmptyStr,
  periodMonth: nonEmptyStr,
  fromState: z.nullable(nonEmptyStr),
  toState: nonEmptyStr,
  proposalId: z.nullable(nonEmptyStr),
  makerUserId: z.nullable(nonEmptyStr),
  actorUserId: nonEmptyStr,
  mfaGrantId: z.nullable(nonEmptyStr),
  reconciliationSha256: nonEmptyStr,
  reason: nonEmptyStr,
  createdAt: nonEmptyStr,
});

const noteSchema = z.object({
  id: nonEmptyStr,
  invoiceId: nonEmptyStr,
  invoiceNumber: nonEmptyStr,
  noteKind: nonEmptyStr,
  fyCode: nonEmptyStr,
  noteNumber: nonEmptyStr,
  amountPaise: bigintPaiseStr,
  reason: nonEmptyStr,
  issueDate: nonEmptyStr,
  createdAt: nonEmptyStr,
});

const tdsSchema = z.object({
  id: nonEmptyStr,
  fyCode: nonEmptyStr,
  periodMonth: nonEmptyStr,
  quarterCode: nonEmptyStr,
  sectionCode: nonEmptyStr,
  subjectRole: nonEmptyStr,
  subjectUserId: nonEmptyStr,
  taxRefMasked: nonEmptyStr,
  grossPaise: bigintPaiseStr,
  tdsRateBps: z.number(),
  tdsPaise: bigintPaiseStr,
  netAfterTdsPaise: bigintPaiseStr,
  workerFeePaise: z.literal('0'),
  challanStatus: nonEmptyStr,
  createdAt: nonEmptyStr,
});

const exportArtifactSchema = z.object({
  id: nonEmptyStr,
  fyCode: nonEmptyStr,
  periodMonth: nonEmptyStr,
  exportFormat: nonEmptyStr,
  scopeRole: nonEmptyStr,
  rowCount: z.number(),
  totalTaxablePaise: bigintPaiseStr,
  totalGstPaise: bigintPaiseStr,
  artifactSha256: nonEmptyStr,
  watermarkText: nonEmptyStr,
  createdAt: nonEmptyStr,
});

const overviewResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  workerFeePaise: z.literal('0'),
  zeroWorkerFee: z.literal(true),
  settlementChannel: z.literal('DIRECT_BANK_DBT'),
  gstIrpStatus: z.enum(['NOT_CONFIGURED', 'CONFIGURED_UNVERIFIED']),
  razorpayXStatus: z.enum(['NOT_CONFIGURED', 'CONFIGURED_UNVERIFIED']),
  proposals: z.array(proposalSchema),
  periodEvents: z.array(periodEventSchema),
  tdsEntries: z.array(tdsSchema),
  creditDebitNotes: z.array(noteSchema),
  exportArtifacts: z.array(exportArtifactSchema),
  asOf: nonEmptyStr,
});

const exportResponseSchema = z.object({
  ok: z.literal(true),
  artifactId: nonEmptyStr,
  exportFormat: nonEmptyStr,
  artifactSha256: nonEmptyStr,
  watermarkText: nonEmptyStr,
  contentType: nonEmptyStr,
  filename: nonEmptyStr,
  contentBase64: nonEmptyStr,
});

export type AdminFinanceControlsTab = 'credit-notes' | 'tds-register' | 'month-close';

export interface AdminFinanceControlsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialTab?: AdminFinanceControlsTab;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

interface AdminCopy {
  title: string;
  subtitle: string;
  zeroFeeLabel: string;
  authTitle: string;
  authBody: string;
  tabCnDn: string;
  tabTds: string;
  tabClose: string;
  refreshBtn: string;
  loadingLabel: string;
  emptyNotes: string;
  emptyTds: string;
  emptyPeriods: string;
  emptyProposals: string;
  makerSectionTitle: string;
  fyLabel: string;
  periodLabel: string;
  kindLabel: string;
  invoiceIdLabel: string;
  amountPaiseLabel: string;
  reasonLabel: string;
  proposeBtn: string;
  decideTitle: string;
  mfaTokenLabel: string;
  approveBtn: string;
  rejectBtn: string;
  exportCsvBtn: string;
  exportXmlBtn: string;
  exportPdfBtn: string;
  providersTitle: string;
}

const COPY: Record<SupportedLang, AdminCopy> = {
  en: {
    title: 'Admin Finance Controls, GST CN/DN & Period Close',
    subtitle: 'Dual-control (Maker != Checker + 5-min MFA step-up) across period close/reopen, capped CN/DN notes, TDS register, and Tally/PDF exports.',
    zeroFeeLabel: '₹0 Worker Fee · Direct Bank DBT',
    authTitle: 'ADMIN Access Required',
    authBody: 'Finance governance controls require verified ADMIN credentials.',
    tabCnDn: 'Credit & Debit Notes',
    tabTds: 'TDS Register',
    tabClose: 'Monthly Close Pack',
    refreshBtn: 'Refresh',
    loadingLabel: 'Loading admin finance controls…',
    emptyNotes: 'No Credit or Debit Notes issued yet.',
    emptyTds: 'No TDS withholding entries approved yet.',
    emptyPeriods: 'No financial period lifecycle transitions logged yet.',
    emptyProposals: 'No finance control proposals queued yet.',
    makerSectionTitle: 'Create Finance Control Proposal (Maker)',
    fyLabel: 'FY Code',
    periodLabel: 'Period (YYYY-MM)',
    kindLabel: 'Proposal Kind',
    invoiceIdLabel: 'Invoice UUID (CN/DN only)',
    amountPaiseLabel: 'Amount (Paise)',
    reasonLabel: 'Audit Reason (Zero PII)',
    proposeBtn: 'Submit Proposal',
    decideTitle: 'Checker Decision (Maker != Checker + X-MFA-Step-Up)',
    mfaTokenLabel: '5-Min MFA Step-Up Token',
    approveBtn: 'Approve',
    rejectBtn: 'Reject',
    exportCsvBtn: 'Export Tally CSV',
    exportXmlBtn: 'Export Tally XML',
    exportPdfBtn: 'Export Draft GST PDF',
    providersTitle: 'External Provider Connectors',
  },
  te: {
    title: 'అడ్మిన్ ఫైనాన్స్ నియంత్రణలు, GST CN/DN మరియు నెలవారీ క్లోజ్',
    subtitle: 'మేకర్ != చెకర్ + 5-నిమిషాల MFA తో నెలవారీ క్లోజ్, CN/DN క్యాప్, TDS రిజిస్టర్ మరియు ట్యాలీ/PDF ఎగుమతులు.',
    zeroFeeLabel: '₹0 కార్మిక రుసుము · నేరుగా బ్యాంక్ DBT',
    authTitle: 'ADMIN అనుమతి అవసరం',
    authBody: 'ఈ ఫైనాన్స్ నియంత్రణలకు ADMIN ఖాతా అవసరం.',
    tabCnDn: 'క్రెడిట్ & డెబిట్ నోట్లు',
    tabTds: 'TDS రిజిస్టర్',
    tabClose: 'నెలవారీ క్లోజ్ ప్యాక్',
    refreshBtn: 'రిఫ్రెష్',
    loadingLabel: 'ఫైనాన్స్ నియంత్రణలు లోడ్ అవుతున్నాయి…',
    emptyNotes: 'క్రెడిట్ లేదా డెబిట్ నోట్లు ఇంకా జారీ కాలేదు.',
    emptyTds: 'TDS ఎంట్రీలు ఇంకా ఆమోదించబడలేదు.',
    emptyPeriods: 'నెలవారీ పీరియడ్ మార్పులు ఇంకా నమోదు కాలేదు.',
    emptyProposals: 'ప్రతిపాదనలు ఇంకా లేవు.',
    makerSectionTitle: 'కొత్త ఫైనాన్స్ ప్రతిపాదన (మేకర్)',
    fyLabel: 'FY కోడ్',
    periodLabel: 'నెల (YYYY-MM)',
    kindLabel: 'ప్రతిపాదన రకం',
    invoiceIdLabel: 'ఇన్‌వాయిస్ UUID (CN/DN మాత్రమే)',
    amountPaiseLabel: 'మొత్తం (పైసలు)',
    reasonLabel: 'ఆడిట్ కారణం (PII లేకుండా)',
    proposeBtn: 'ప్రతిపాదన సమర్పించండి',
    decideTitle: 'చెకర్ నిర్ణయం (మేకర్ != చెకర్ + X-MFA-Step-Up)',
    mfaTokenLabel: '5-నిమి MFA టోకెన్',
    approveBtn: 'ఆమోదించు',
    rejectBtn: 'తిరస్కరించు',
    exportCsvBtn: 'ట్యాలీ CSV',
    exportXmlBtn: 'ట్యాలీ XML',
    exportPdfBtn: 'డ్రాఫ్ట్ GST PDF',
    providersTitle: 'బాహ్య ప్రొవైడర్ కనెక్టర్లు',
  },
  hi: {
    title: 'एडमिन वित्त नियंत्रण, GST CN/DN एवं माह बंद',
    subtitle: 'मेकर != चेकर + 5-मिनट MFA के साथ पीरियड क्लोज/रीओपन, सीमित CN/DN, TDS रजिस्टर और टैली/PDF निर्यात।',
    zeroFeeLabel: '₹0 वर्कर शुल्क · डायरेक्ट बैंक DBT',
    authTitle: 'ADMIN अनुमति आवश्यक',
    authBody: 'वित्त शासन नियंत्रण केवल सत्यापित ADMIN उपयोगकर्ताओं के लिए हैं।',
    tabCnDn: 'क्रेडिट एवं डेबिट नोट्स',
    tabTds: 'TDS सारांश रजिस्टर',
    tabClose: 'मासिक क्लोज़ पैक',
    refreshBtn: 'रीफ्रेश करें',
    loadingLabel: 'एडमिन वित्त नियंत्रण लोड हो रहे हैं…',
    emptyNotes: 'अभी तक कोई क्रेडिट या डेबिट नोट जारी नहीं हुआ है।',
    emptyTds: 'अभी तक कोई TDS प्रविष्टि स्वीकृत नहीं हुई है।',
    emptyPeriods: 'अभी तक कोई अवधि परिवर्तन दर्ज नहीं हुआ है।',
    emptyProposals: 'अभी तक कोई वित्त प्रस्ताव नहीं है।',
    makerSectionTitle: 'वित्त नियंत्रण प्रस्ताव बनाएँ (मेकर)',
    fyLabel: 'FY कोड',
    periodLabel: 'अवधि (YYYY-MM)',
    kindLabel: 'प्रस्ताव प्रकार',
    invoiceIdLabel: 'इनवॉइस UUID (केवल CN/DN)',
    amountPaiseLabel: 'राशि (पैसे)',
    reasonLabel: 'ऑडिट कारण (शून्य PII)',
    proposeBtn: 'प्रस्ताव सबमिट करें',
    decideTitle: 'चेकर निर्णय (मेकर != चेकर + X-MFA-Step-Up)',
    mfaTokenLabel: '5-मिनट MFA स्टेप-अप टोकन',
    approveBtn: 'स्वीकृत करें',
    rejectBtn: 'अस्वीकार करें',
    exportCsvBtn: 'टैली CSV निर्यात',
    exportXmlBtn: 'टैली XML निर्यात',
    exportPdfBtn: 'ड्राफ्ट GST PDF',
    providersTitle: 'बाहरी प्रदाता स्थिति',
  },
};

function formatBigIntPaise(paiseStr: string): string {
  const n = BigInt(paiseStr);
  const neg = n < 0n;
  const abs = neg ? -n : n;
  const rupees = abs / 100n;
  const rem = (abs % 100n).toString(10).padStart(2, '0');
  const grouped = rupees.toString(10).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}₹${grouped}.${rem}`;
}

function readErr(payload: unknown, status: number): { code: string; message: string } {
  if (payload && typeof payload === 'object') {
    const r = payload as Record<string, unknown>;
    return {
      code: typeof r.code === 'string' && r.code ? r.code : `HTTP_${status}`,
      message: typeof r.error === 'string' && r.error ? r.error : `Request failed (${status})`,
    };
  }
  return { code: `HTTP_${status}`, message: `Request failed (${status})` };
}

function triggerDownloadFromBase64(base64: string, contentType: string, filename: string): void {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: contentType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AdminFinanceControlsPanel({
  authToken,
  authUser,
  initialTab = 'credit-notes',
  onCurrentSessionRevoked,
}: AdminFinanceControlsPanelProps) {
  const ft = useFeatureText();
  const { lang } = useI18n();
  const copy = useFeatureCopy('adminFinanceControls.copy', COPY[lang] ?? COPY.en);

  const fyInputId = useId();
  const periodInputId = useId();
  const kindInputId = useId();
  const invInputId = useId();
  const amtInputId = useId();
  const reasonInputId = useId();
  const mfaInputId = useId();

  const [activeTab, setActiveTab] = useState<AdminFinanceControlsTab>(initialTab);
  const [data, setData] = useState<z.infer<typeof overviewResponseSchema> | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [fyCode, setFyCode] = useState('26-27');
  const [periodMonth, setPeriodMonth] = useState('2026-04');
  const [proposalKind, setProposalKind] = useState('PERIOD_CLOSE');
  const [invoiceId, setInvoiceId] = useState('');
  const [amountPaise, setAmountPaise] = useState('');
  const [reason, setReason] = useState('');
  const [mfaStepUpToken, setMfaStepUpToken] = useState('');

  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const isAuthorized = Boolean(authUser && authUser.role === 'ADMIN');

  const loadData = useCallback(async () => {
    if (!isAuthorized) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/v1/finance-controls/overview', {
        method: 'GET',
        credentials: 'same-origin',
        headers: buildCookieRequestHeaders({
          method: 'GET',
          ...(authToken ? { extraHeaders: { Authorization: `Bearer ${authToken}` } } : {}),
        }),
        signal: ctrl.signal,
      });
      const json: unknown = await res.json().catch(() => null);
      if (!mountedRef.current) return;
      if (!res.ok) {
        const err = readErr(json, res.status);
        if (shouldClearSessionForAuthError(res.status, err.code)) {
          onCurrentSessionRevoked?.({
            status: res.status,
            code: err.code,
            message: formatReauthBannerMessage(err.code),
          });
        }
        setErrorMsg(`${err.code}: ${err.message}`);
        return;
      }
      const parsed = overviewResponseSchema.safeParse(json);
      if (!parsed.success) {
        setErrorMsg('INVALID_RESPONSE: Finance overview schema mismatch');
        return;
      }
      setData(parsed.data);
    } catch (e) {
      if (!mountedRef.current) return;
      if (e instanceof Error && e.name === 'AbortError') return;
      setErrorMsg('NETWORK_ERROR: Failed to fetch finance controls');
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [authToken, isAuthorized, onCurrentSessionRevoked]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthorized) return;
    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/v1/finance-controls/proposals', {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildCookieRequestHeaders({
          method: 'POST',
          includeCsrf: true,
          hasJsonBody: true,
          ...(authToken ? { extraHeaders: { Authorization: `Bearer ${authToken}` } } : {}),
        }),
        body: JSON.stringify({
          proposalKind,
          fyCode: fyCode.trim(),
          periodMonth: periodMonth.trim(),
          reason: reason.trim(),
          idempotencyKey: crypto.randomUUID(),
          ...(invoiceId.trim() ? { invoiceId: invoiceId.trim() } : {}),
          ...(amountPaise.trim() ? { amountPaise: amountPaise.trim() } : {}),
        }),
      });
      const json: unknown = await res.json().catch(() => null);
      if (!mountedRef.current) return;
      if (!res.ok) {
        const err = readErr(json, res.status);
        setErrorMsg(`${err.code}: ${err.message}`);
        return;
      }
      setReason('');
      setStatusMsg('Proposal created cleanly.');
      await loadData();
    } catch {
      if (mountedRef.current) setErrorMsg('NETWORK_ERROR: Could not submit proposal');
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const handleDecide = async (proposalId: string, decision: 'APPROVED' | 'REJECTED') => {
    if (!isAuthorized) return;
    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const extraHeaders: Record<string, string> = {};
      if (authToken) extraHeaders.Authorization = `Bearer ${authToken}`;
      if (mfaStepUpToken.trim()) extraHeaders['X-MFA-Step-Up'] = mfaStepUpToken.trim();
      const res = await fetch(`/api/v1/finance-controls/proposals/${encodeURIComponent(proposalId)}/decide`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildCookieRequestHeaders({
          method: 'POST',
          includeCsrf: true,
          hasJsonBody: true,
          extraHeaders,
        }),
        body: JSON.stringify({
          decision,
          reason: reason.trim() || `Checker ${decision.toLowerCase()} with MFA review`,
        }),
      });
      const json: unknown = await res.json().catch(() => null);
      if (!mountedRef.current) return;
      if (!res.ok) {
        const err = readErr(json, res.status);
        setErrorMsg(`${err.code}: ${err.message}`);
        return;
      }
      setMfaStepUpToken('');
      setStatusMsg(`Proposal ${decision} and recorded to unified approval audit.`);
      await loadData();
    } catch {
      if (mountedRef.current) setErrorMsg('NETWORK_ERROR: Decision request failed');
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const handleExport = async (exportFormat: 'TALLY_CSV' | 'TALLY_XML' | 'GST_DRAFT_PDF') => {
    if (!isAuthorized) return;
    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/v1/finance-controls/exports/generate', {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildCookieRequestHeaders({
          method: 'POST',
          includeCsrf: true,
          hasJsonBody: true,
          ...(authToken ? { extraHeaders: { Authorization: `Bearer ${authToken}` } } : {}),
        }),
        body: JSON.stringify({
          fyCode: fyCode.trim(),
          periodMonth: periodMonth.trim(),
          exportFormat,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const json: unknown = await res.json().catch(() => null);
      if (!mountedRef.current) return;
      if (!res.ok) {
        const err = readErr(json, res.status);
        setErrorMsg(`${err.code}: ${err.message}`);
        return;
      }
      const parsed = exportResponseSchema.safeParse(json);
      if (!parsed.success) {
        setErrorMsg('INVALID_RESPONSE: Export artifact schema invalid');
        return;
      }
      triggerDownloadFromBase64(parsed.data.contentBase64, parsed.data.contentType, parsed.data.filename);
      setStatusMsg(`Export ready (${parsed.data.filename}) · SHA256 ${parsed.data.artifactSha256.slice(0, 12)}…`);
      await loadData();
    } catch {
      if (mountedRef.current) setErrorMsg('NETWORK_ERROR: Export generation failed');
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  if (!isAuthorized) {
    return (
      <SurfaceCard elevation={1} padding="lg" className="min-w-0 max-w-full [overflow-wrap:anywhere] space-y-2">
        <div className="flex items-center gap-2 text-[var(--ao-ink)]">
          <AlertTriangle className="h-5 w-5 text-[var(--ao-warn-fg)]" aria-hidden="true" />
          <h2 className="text-lg font-semibold">{copy.authTitle}</h2>
        </div>
        <p className="text-sm text-[var(--ao-ink-muted)]">{copy.authBody}</p>
      </SurfaceCard>
    );
  }

  return (
    <SurfaceCard elevation={1} padding="md" className="min-w-0 max-w-full [overflow-wrap:anywhere] space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-[var(--ao-ink)]">{copy.title}</h2>
          <p className="text-sm text-[var(--ao-ink-muted)]">{copy.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ZeroFeeTrustShield label={copy.zeroFeeLabel} compact />
          <Button
            variant="secondary"
            size="md"
            className="min-h-11"
            onClick={() => void loadData()}
            disabled={loading}
          >
            <RefreshCw className="h-4 w-4 mr-1.5" aria-hidden="true" />
            {copy.refreshBtn}
          </Button>
        </div>
      </div>

      <div
        role="tablist"
        aria-label={copy.title}
        className="flex flex-wrap gap-2 border-b border-[var(--ao-border)] pb-3"
      >
        {(
          [
            { id: 'credit-notes', label: copy.tabCnDn, icon: <Scale className="h-4 w-4" /> },
            { id: 'tds-register', label: copy.tabTds, icon: <Landmark className="h-4 w-4" /> },
            { id: 'month-close', label: copy.tabClose, icon: <Lock className="h-4 w-4" /> },
          ] as const
        ).map((t) => {
          const selected = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-11 min-w-11 max-w-full rounded-[var(--ao-radius-button)] text-sm font-medium border whitespace-normal ${
                selected
                  ? 'bg-[var(--ao-petrol-tint)] border-[var(--ao-petrol-border)] text-[var(--ao-petrol)]'
                  : 'bg-[var(--ao-surface)] border-[var(--ao-border)] text-[var(--ao-ink-soft)]'
              }`}
            >
              <span aria-hidden="true">{t.icon}</span>
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-3 rounded-[var(--ao-radius-card)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-[var(--ao-danger-fg)] text-sm"
        >
          {errorMsg}
        </div>
      )}
      {statusMsg && (
        <div
          role="status"
          className="p-3 rounded-[var(--ao-radius-card)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] text-[var(--ao-success-fg)] text-sm"
        >
          {statusMsg}
        </div>
      )}

      {data && (
        <div className="flex flex-wrap items-center gap-3 p-3 rounded-[var(--ao-radius-card)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] text-xs text-[var(--ao-ink-soft)]">
          <span className="font-semibold text-[var(--ao-ink)]">{copy.providersTitle}:</span>
          <StatusPill
            tone={data.gstIrpStatus === 'NOT_CONFIGURED' ? 'warn' : 'petrol'}
            label={`GST IRP: ${data.gstIrpStatus}`}
            mono
          />
          <StatusPill
            tone={data.razorpayXStatus === 'NOT_CONFIGURED' ? 'warn' : 'petrol'}
            label={`RAZORPAYX: ${data.razorpayXStatus}`}
            mono
          />
        </div>
      )}

      {errorMsg && !data ? null : loading && !data ? (
        <p role="status" aria-live="polite" className="text-sm text-[var(--ao-ink-muted)] py-6">{copy.loadingLabel}</p>
      ) : (
        <div className="space-y-4">
          {activeTab === 'credit-notes' && (
            <div className="space-y-2">
              {(data?.creditDebitNotes.length ?? 0) === 0 ? (
                <p className="text-sm text-[var(--ao-ink-muted)]">{copy.emptyNotes}</p>
              ) : (
                <div className="min-w-0 max-w-full overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-[var(--ao-tonal)] text-[var(--ao-ink-soft)]">
                      <tr>
                        <th className="px-3 py-2.5 font-medium">{ft("adminFinanceControls.noteNo", "Note No")}</th>
                        <th className="px-3 py-2.5 font-medium">{ft("adminFinanceControls.invoice", "Invoice")}</th>
                        <th className="px-3 py-2.5 font-medium">{ft("adminFinanceControls.kind", "Kind")}</th>
                        <th className="px-3 py-2.5 font-medium">{ft("adminFinanceControls.amount", "Amount")}</th>
                        <th className="px-3 py-2.5 font-medium">{ft("adminFinanceControls.reason", "Reason")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--ao-border)]">
                      {data?.creditDebitNotes.map((n) => (
                        <tr key={n.id}>
                          <td className="px-3 py-2.5 font-medium ao-tabular">{n.noteNumber}</td>
                          <td className="px-3 py-2.5 ao-tabular text-[var(--ao-ink-soft)]">{n.invoiceNumber}</td>
                          <td className="px-3 py-2.5">
                            <StatusPill tone={n.noteKind === 'CN' ? 'petrol' : 'warn'} label={n.noteKind} mono />
                          </td>
                          <td className="px-3 py-2.5 ao-tabular font-semibold">{formatBigIntPaise(n.amountPaise)}</td>
                          <td className="px-3 py-2.5 text-[var(--ao-ink-muted)]">{n.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === 'tds-register' && (
            <div className="space-y-2">
              {(data?.tdsEntries.length ?? 0) === 0 ? (
                <p className="text-sm text-[var(--ao-ink-muted)]">{copy.emptyTds}</p>
              ) : (
                <div className="min-w-0 max-w-full overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-[var(--ao-tonal)] text-[var(--ao-ink-soft)]">
                      <tr>
                        <th className="px-3 py-2.5 font-medium">{ft("adminFinanceControls.periodQtr", "Period / Qtr")}</th>
                        <th className="px-3 py-2.5 font-medium">{ft("adminFinanceControls.section", "Section")}</th>
                        <th className="px-3 py-2.5 font-medium">{ft("adminFinanceControls.maskedTaxRef", "Masked Tax Ref")}</th>
                        <th className="px-3 py-2.5 font-medium">{ft("adminFinanceControls.grossTds", "Gross / TDS")}</th>
                        <th className="px-3 py-2.5 font-medium">{ft("adminFinanceControls.status", "Status")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--ao-border)]">
                      {data?.tdsEntries.map((t) => (
                        <tr key={t.id}>
                          <td className="px-3 py-2.5 ao-tabular">{t.periodMonth} · {t.quarterCode}</td>
                          <td className="px-3 py-2.5 ao-tabular font-medium">{t.sectionCode}</td>
                          <td className="px-3 py-2.5"><MaskedIdentifierChip label={ft("adminFinanceControls.tax", "Tax")} maskedValue={t.taxRefMasked} /></td>
                          <td className="px-3 py-2.5 ao-tabular">
                            {formatBigIntPaise(t.grossPaise)} · TDS {formatBigIntPaise(t.tdsPaise)}
                          </td>
                          <td className="px-3 py-2.5"><StatusPill tone="petrol" label={t.challanStatus} mono /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === 'month-close' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="md"
                  className="min-h-11"
                  onClick={() => void handleExport('GST_DRAFT_PDF')}
                  disabled={submitting}
                >
                  <Download className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  {copy.exportPdfBtn}
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  className="min-h-11"
                  onClick={() => void handleExport('TALLY_CSV')}
                  disabled={submitting}
                >
                  <Download className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  {copy.exportCsvBtn}
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  className="min-h-11"
                  onClick={() => void handleExport('TALLY_XML')}
                  disabled={submitting}
                >
                  <Download className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  {copy.exportXmlBtn}
                </Button>
              </div>
              {(data?.periodEvents.length ?? 0) === 0 ? (
                <p className="text-sm text-[var(--ao-ink-muted)]">{copy.emptyPeriods}</p>
              ) : (
                <ul className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
                  {data?.periodEvents.map((ev) => (
                    <li key={ev.id} className="p-3 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-[var(--ao-ink)] ao-tabular">
                          {ev.periodMonth} ({ev.fromState ?? 'NONE'} -&gt; {ev.toState})
                        </div>
                        <div className="text-xs text-[var(--ao-ink-muted)]">{ev.reason}</div>
                      </div>
                      <MaskedIdentifierChip label="SHA256" maskedValue={ev.reconciliationSha256} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Dual-control proposals queue */}
          <div className="space-y-2 pt-2 border-t border-[var(--ao-border)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)] flex items-center gap-1.5">
                <FileCheck2 className="h-4 w-4" aria-hidden="true" />
                {copy.decideTitle}
              </h3>
              <div className="flex items-center gap-2">
                <label htmlFor={mfaInputId} className="text-xs text-[var(--ao-ink-soft)]">
                  {copy.mfaTokenLabel}
                </label>
                <input
                  id={mfaInputId}
                  type="password"
                  value={mfaStepUpToken}
                  onChange={(e) => setMfaStepUpToken(e.target.value)}
                  className="min-h-11 px-3 rounded-[var(--ao-radius-button)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
                />
              </div>
            </div>
            {(data?.proposals.length ?? 0) === 0 ? (
              <p className="text-sm text-[var(--ao-ink-muted)]">{copy.emptyProposals}</p>
            ) : (
              <ul className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
                {data?.proposals.map((p) => (
                  <li key={p.id} className="p-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusPill tone="petrol" label={p.proposalKind} mono />
                        <span className="text-sm font-medium text-[var(--ao-ink)] ao-tabular">
                          {p.periodMonth} {p.amountPaise ? `· ${formatBigIntPaise(p.amountPaise)}` : ''}
                        </span>
                      </div>
                      <div className="text-xs text-[var(--ao-ink-muted)]">{p.reason}</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="primary"
                        size="md"
                        className="min-h-11"
                        onClick={() => void handleDecide(p.id, 'APPROVED')}
                        disabled={submitting || !mfaStepUpToken.trim()}
                      >
                        {copy.approveBtn}
                      </Button>
                      <Button
                        variant="secondary"
                        size="md"
                        className="min-h-11"
                        onClick={() => void handleDecide(p.id, 'REJECTED')}
                        disabled={submitting || !mfaStepUpToken.trim()}
                      >
                        {copy.rejectBtn}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <form
            onSubmit={(e) => void handleCreateProposal(e)}
            className="pt-3 border-t border-[var(--ao-border)] grid grid-cols-1 md:grid-cols-3 gap-3"
          >
            <div className="md:col-span-3 text-sm font-semibold text-[var(--ao-ink)]">
              {copy.makerSectionTitle}
            </div>
            <div>
              <label htmlFor={fyInputId} className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
                {copy.fyLabel}
              </label>
              <input
                id={fyInputId}
                type="text"
                required
                value={fyCode}
                onChange={(e) => setFyCode(e.target.value)}
                className="w-full min-h-11 px-3 rounded-[var(--ao-radius-button)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
              />
            </div>
            <div>
              <label htmlFor={periodInputId} className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
                {copy.periodLabel}
              </label>
              <input
                id={periodInputId}
                type="text"
                required
                value={periodMonth}
                onChange={(e) => setPeriodMonth(e.target.value)}
                className="w-full min-h-11 px-3 rounded-[var(--ao-radius-button)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
              />
            </div>
            <div>
              <label htmlFor={kindInputId} className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
                {copy.kindLabel}
              </label>
              <select
                id={kindInputId}
                value={proposalKind}
                onChange={(e) => setProposalKind(e.target.value)}
                className="w-full min-h-11 px-3 rounded-[var(--ao-radius-button)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
              >
                <option value="PERIOD_CLOSE">PERIOD_CLOSE</option>
                <option value="PERIOD_REOPEN">PERIOD_REOPEN</option>
                <option value="CN_ISSUE">CN_ISSUE</option>
                <option value="DN_ISSUE">DN_ISSUE</option>
                <option value="TDS_ENTRY_APPROVE">TDS_ENTRY_APPROVE</option>
                <option value="EXPORT_SIGNOFF">EXPORT_SIGNOFF</option>
              </select>
            </div>
            <div>
              <label htmlFor={invInputId} className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
                {copy.invoiceIdLabel}
              </label>
              <input
                id={invInputId}
                type="text"
                value={invoiceId}
                onChange={(e) => setInvoiceId(e.target.value)}
                className="w-full min-h-11 px-3 rounded-[var(--ao-radius-button)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
              />
            </div>
            <div>
              <label htmlFor={amtInputId} className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
                {copy.amountPaiseLabel}
              </label>
              <input
                id={amtInputId}
                type="text"
                value={amountPaise}
                onChange={(e) => setAmountPaise(e.target.value)}
                className="w-full min-h-11 px-3 rounded-[var(--ao-radius-button)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
              />
            </div>
            <div>
              <label htmlFor={reasonInputId} className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1">
                {copy.reasonLabel}
              </label>
              <div className="flex gap-2">
                <input
                  id={reasonInputId}
                  type="text"
                  required
                  minLength={5}
                  maxLength={240}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="flex-1 min-h-11 px-3 rounded-[var(--ao-radius-button)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  className="min-h-11"
                  disabled={submitting || reason.trim().length < 5}
                >
                  {copy.proposeBtn}
                </Button>
              </div>
            </div>
          </form>
        </div>
      )}
    </SurfaceCard>
  );
}

export default AdminFinanceControlsPanel;
