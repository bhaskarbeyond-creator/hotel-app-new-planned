/**
 * AtithiOps V15.08 — V4-09A-ISOLATED: Buyer Invoice & Adjustment Controls Panel
 * Covers: `buyer.invoices.fy-schedule`, `buyer.invoices.gst-downloads`, `buyer.invoices.credit-notes`.
 *
 * Security & UI Invariants:
 *   - Light Mode `--ao-*` tokens ONLY; zero raw hexes, zero dark classes, zero banned utilities.
 *   - Zero browser web-storage; React state only.
 *   - Strictly BUYER own-scope + ADMIN; exact BIGINT paise strings; EN / TE / HI copy.
 */
import { useFeatureText, useFeatureCopy } from '../i18n/useFeatureText';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Calendar, Download, FileSpreadsheet, RefreshCw, Scale } from 'lucide-react';
import * as z from 'zod/mini';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  type ClientSessionUser,
} from '../domain/productApiClient';
import { useI18n, type SupportedLang } from '../i18n';
import { Button, StatusPill, SurfaceCard, ZeroFeeTrustShield } from '../ui';

const nonEmptyStr = z.string().check(z.minLength(1));
const bigintPaiseStr = z.string().check(z.regex(/^-?[0-9]+$/));

const invoiceItemSchema = z.object({
  id: nonEmptyStr,
  fyCode: nonEmptyStr,
  invoiceNumber: nonEmptyStr,
  taxablePaise: bigintPaiseStr,
  gstPaise: bigintPaiseStr,
  totalPaise: bigintPaiseStr,
  sacCode: nonEmptyStr,
  issueDate: nonEmptyStr,
  workerFeePaise: z.literal('0'),
});

const fySummarySchema = z.object({
  periodMonth: nonEmptyStr,
  invoiceCount: z.number(),
  taxablePaise: bigintPaiseStr,
  gstPaise: bigintPaiseStr,
  totalPaise: bigintPaiseStr,
});

const invoicesResponseSchema = z.object({
  ok: z.literal(true),
  items: z.array(invoiceItemSchema),
  fyMonthlySummary: z.array(fySummarySchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});

const cnItemSchema = z.object({
  id: nonEmptyStr,
  invoiceNumber: nonEmptyStr,
  noteKind: nonEmptyStr,
  noteNumber: nonEmptyStr,
  amountPaise: bigintPaiseStr,
  reason: nonEmptyStr,
  issueDate: nonEmptyStr,
});

const cnResponseSchema = z.object({
  ok: z.literal(true),
  items: z.array(cnItemSchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});

const exportResponseSchema = z.object({
  ok: z.literal(true),
  filename: nonEmptyStr,
  contentType: nonEmptyStr,
  contentBase64: nonEmptyStr,
  artifactSha256: nonEmptyStr,
});

export type BuyerInvoiceControlsTab = 'fy-schedule' | 'gst-downloads' | 'credit-notes';

export interface BuyerInvoiceControlsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialTab?: BuyerInvoiceControlsTab;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

interface BuyerCopy {
  title: string;
  subtitle: string;
  zeroFeeLabel: string;
  authTitle: string;
  authBody: string;
  tabFy: string;
  tabDownloads: string;
  tabNotes: string;
  refreshBtn: string;
  loadingLabel: string;
  emptyFy: string;
  emptyInvoices: string;
  emptyNotes: string;
  downloadPdfBtn: string;
  loadMoreBtn: string;
}

const COPY: Record<SupportedLang, BuyerCopy> = {
  en: {
    title: 'Buyer FY Billing Summary, GST PDFs & Adjustment Notes',
    subtitle: 'Own-property monthly GST schedule, watermarked draft tax invoice PDFs, and applied Credit/Debit notes.',
    zeroFeeLabel: '₹0 Worker Fee Verified',
    authTitle: 'BUYER or ADMIN Access Required',
    authBody: 'Buyer invoice controls require a verified BUYER or ADMIN session.',
    tabFy: 'Monthly Billing Summary',
    tabDownloads: 'GST Tax Downloads',
    tabNotes: 'Adjustment Notes',
    refreshBtn: 'Refresh',
    loadingLabel: 'Loading property GST billing summary…',
    emptyFy: 'No FY invoices found in your property scope.',
    emptyInvoices: 'No tax invoices issued yet for your property.',
    emptyNotes: 'No Credit or Debit adjustment notes applied yet.',
    downloadPdfBtn: 'Download Draft GST PDF',
    loadMoreBtn: 'Load More',
  },
  te: {
    title: 'కొనుగోలుదారు FY బిల్లింగ్ సారాంశం, GST PDFలు మరియు నోట్లు',
    subtitle: 'మీ ప్రాపర్టీ నెలవారీ GST షెడ్యూల్, డ్రాఫ్ట్ ట్యాక్స్ ఇన్‌వాయిస్ PDFలు మరియు క్రెడిట్/డెబిట్ నోట్లు.',
    zeroFeeLabel: '₹0 కార్మిక రుసుము ధృవీకరించబడింది',
    authTitle: 'BUYER లేదా ADMIN అనుమతి అవసరం',
    authBody: 'ఇన్‌వాయిస్ నియంత్రణలకు BUYER లేదా ADMIN ఖాతా అవసరం.',
    tabFy: 'నెలవారీ బిల్లింగ్ సారాంశం',
    tabDownloads: 'GST ట్యాక్స్ డౌన్‌లోడ్‌లు',
    tabNotes: 'సర్దుబాటు నోట్లు',
    refreshBtn: 'రిఫ్రెష్',
    loadingLabel: 'GST బిల్లింగ్ వివరాలు లోడ్ అవుతున్నాయి…',
    emptyFy: 'మీ పరిధిలో FY ఇన్‌వాయిస్‌లు లేవు.',
    emptyInvoices: 'మీ ప్రాపర్టీకి ఇంకా ఇన్‌వాయిస్‌లు జారీ కాలేదు.',
    emptyNotes: 'క్రెడిట్ లేదా డెబిట్ నోట్లు ఇంకా లేవు.',
    downloadPdfBtn: 'డ్రాఫ్ట్ GST PDF డౌన్‌లోడ్',
    loadMoreBtn: 'మరిన్ని లోడ్ చేయండి',
  },
  hi: {
    title: 'खरीदार FY बिलिंग सारांश, GST PDF एवं समायोजन नोट्स',
    subtitle: 'अपनी संपत्ति का मासिक GST सारांश, वॉटरमार्क ड्राफ्ट GST PDF और लागू क्रेडिट/डेबिट नोट्स देखें।',
    zeroFeeLabel: '₹0 वर्कर शुल्क सत्यापित',
    authTitle: 'BUYER या ADMIN अनुमति आवश्यक',
    authBody: 'खरीदार चालान नियंत्रण केवल सत्यापित BUYER या ADMIN के लिए हैं।',
    tabFy: 'मासिक बिलिंग सारांश',
    tabDownloads: 'GST कर डाउनलोड',
    tabNotes: 'समायोजन नोट्स',
    refreshBtn: 'रीफ्रेश करें',
    loadingLabel: 'GST बिलिंग सारांश लोड हो रहा है…',
    emptyFy: 'आपकी संपत्ति में कोई FY चालान नहीं मिला।',
    emptyInvoices: 'आपकी संपत्ति के लिए अभी कोई GST चालान जारी नहीं हुआ है।',
    emptyNotes: 'अभी तक कोई क्रेडिट या डेबिट नोट लागू नहीं हुआ है।',
    downloadPdfBtn: 'ड्राफ्ट GST PDF डाउनलोड करें',
    loadMoreBtn: 'और लोड करें',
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

export function BuyerInvoiceControlsPanel({
  authToken,
  authUser,
  initialTab = 'fy-schedule',
  onCurrentSessionRevoked,
}: BuyerInvoiceControlsPanelProps) {
  const ft = useFeatureText();
  const { lang } = useI18n();
  const copy = useFeatureCopy('buyerInvoiceControls.copy', COPY[lang] ?? COPY.en);

  const [activeTab, setActiveTab] = useState<BuyerInvoiceControlsTab>(initialTab);
  const [invData, setInvData] = useState<z.infer<typeof invoicesResponseSchema> | null>(null);
  const [cnData, setCnData] = useState<z.infer<typeof cnResponseSchema> | null>(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const isAuthorized = Boolean(authUser && (authUser.role === 'BUYER' || authUser.role === 'ADMIN'));

  const loadData = useCallback(async () => {
    if (!isAuthorized) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setErrorMsg(null);
    const headers = buildCookieRequestHeaders({
      method: 'GET',
      ...(authToken ? { extraHeaders: { Authorization: `Bearer ${authToken}` } } : {}),
    });
    try {
      const [invRes, cnRes] = await Promise.all([
        fetch('/api/v1/finance-controls/invoices?limit=25', {
          method: 'GET',
          credentials: 'same-origin',
          headers,
          signal: ctrl.signal,
        }),
        fetch('/api/v1/finance-controls/credit-notes?limit=25', {
          method: 'GET',
          credentials: 'same-origin',
          headers,
          signal: ctrl.signal,
        }),
      ]);
      const invJson: unknown = await invRes.json().catch(() => null);
      const cnJson: unknown = await cnRes.json().catch(() => null);
      if (!mountedRef.current) return;
      if (!invRes.ok) {
        const err = readErr(invJson, invRes.status);
        if (shouldClearSessionForAuthError(invRes.status, err.code)) {
          onCurrentSessionRevoked?.({
            status: invRes.status,
            code: err.code,
            message: formatReauthBannerMessage(err.code),
          });
        }
        setErrorMsg(`${err.code}: ${err.message}`);
        return;
      }
      if (!cnRes.ok) {
        const err = readErr(cnJson, cnRes.status);
        setErrorMsg(`${err.code}: ${err.message}`);
        return;
      }
      const pInv = invoicesResponseSchema.safeParse(invJson);
      const pCn = cnResponseSchema.safeParse(cnJson);
      if (!pInv.success || !pCn.success) {
        setErrorMsg('INVALID_RESPONSE: Buyer invoices payload validation failed');
        return;
      }
      setInvData(pInv.data);
      setCnData(pCn.data);
    } catch (e) {
      if (!mountedRef.current) return;
      if (e instanceof Error && e.name === 'AbortError') return;
      setErrorMsg('NETWORK_ERROR: Unable to load buyer invoices');
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [authToken, isAuthorized, onCurrentSessionRevoked]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleDownloadPdf = async () => {
    if (!isAuthorized) return;
    setDownloading(true);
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
          fyCode: '26-27',
          periodMonth: '2026-04',
          exportFormat: 'GST_DRAFT_PDF',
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
        setErrorMsg('INVALID_RESPONSE: Invalid PDF export response');
        return;
      }
      const bin = atob(parsed.data.contentBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: parsed.data.contentType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = parsed.data.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatusMsg(`Downloaded ${parsed.data.filename} · SHA256 ${parsed.data.artifactSha256.slice(0, 12)}…`);
    } catch {
      if (mountedRef.current) setErrorMsg('NETWORK_ERROR: PDF download failed');
    } finally {
      if (mountedRef.current) setDownloading(false);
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
            { id: 'fy-schedule', label: copy.tabFy, icon: <Calendar className="h-4 w-4" /> },
            { id: 'gst-downloads', label: copy.tabDownloads, icon: <FileSpreadsheet className="h-4 w-4" /> },
            { id: 'credit-notes', label: copy.tabNotes, icon: <Scale className="h-4 w-4" /> },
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

      {errorMsg && (!invData || !cnData) ? null : loading && !invData ? (
        <p role="status" aria-live="polite" className="text-sm text-[var(--ao-ink-muted)] py-6">{copy.loadingLabel}</p>
      ) : activeTab === 'fy-schedule' ? (
        (invData?.fyMonthlySummary.length ?? 0) === 0 ? (
          <p className="text-sm text-[var(--ao-ink-muted)] py-4">{copy.emptyFy}</p>
        ) : (
          <div className="min-w-0 max-w-full overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
            <table className="w-full text-left text-sm">
              <thead className="bg-[var(--ao-tonal)] text-[var(--ao-ink-soft)]">
                <tr>
                  <th className="px-3 py-2.5 font-medium">{ft("buyerInvoiceControls.month", "Month")}</th>
                  <th className="px-3 py-2.5 font-medium">{ft("buyerInvoiceControls.invoices", "Invoices")}</th>
                  <th className="px-3 py-2.5 font-medium">{ft("buyerInvoiceControls.taxable", "Taxable")}</th>
                  <th className="px-3 py-2.5 font-medium">GST</th>
                  <th className="px-3 py-2.5 font-medium">{ft("buyerInvoiceControls.total", "Total")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ao-border)]">
                {invData?.fyMonthlySummary.map((m) => (
                  <tr key={m.periodMonth}>
                    <td className="px-3 py-2.5 font-medium ao-tabular">{m.periodMonth}</td>
                    <td className="px-3 py-2.5 ao-tabular">{m.invoiceCount}</td>
                    <td className="px-3 py-2.5 ao-tabular">{formatBigIntPaise(m.taxablePaise)}</td>
                    <td className="px-3 py-2.5 ao-tabular">{formatBigIntPaise(m.gstPaise)}</td>
                    <td className="px-3 py-2.5 ao-tabular font-semibold">{formatBigIntPaise(m.totalPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : activeTab === 'gst-downloads' ? (
        <div className="space-y-3">
          <Button
            variant="primary"
            size="md"
            className="min-h-11"
            onClick={() => void handleDownloadPdf()}
            disabled={downloading}
          >
            <Download className="h-4 w-4 mr-1.5" aria-hidden="true" />
            {copy.downloadPdfBtn}
          </Button>
          {(invData?.items.length ?? 0) === 0 ? (
            <p className="text-sm text-[var(--ao-ink-muted)] py-4">{copy.emptyInvoices}</p>
          ) : (
            <div className="min-w-0 max-w-full overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
              <table className="w-full text-left text-sm">
                <thead className="bg-[var(--ao-tonal)] text-[var(--ao-ink-soft)]">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">{ft("buyerInvoiceControls.invoiceNo", "Invoice No")}</th>
                    <th className="px-3 py-2.5 font-medium">SAC</th>
                    <th className="px-3 py-2.5 font-medium">{ft("buyerInvoiceControls.date", "Date")}</th>
                    <th className="px-3 py-2.5 font-medium">{ft("buyerInvoiceControls.total", "Total")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ao-border)]">
                  {invData?.items.map((inv) => (
                    <tr key={inv.id}>
                      <td className="px-3 py-2.5 font-medium ao-tabular">{inv.invoiceNumber}</td>
                      <td className="px-3 py-2.5 ao-tabular text-[var(--ao-ink-soft)]">{inv.sacCode}</td>
                      <td className="px-3 py-2.5 ao-tabular text-[var(--ao-ink-muted)]">{inv.issueDate}</td>
                      <td className="px-3 py-2.5 ao-tabular font-semibold">{formatBigIntPaise(inv.totalPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (cnData?.items.length ?? 0) === 0 ? (
        <p className="text-sm text-[var(--ao-ink-muted)] py-4">{copy.emptyNotes}</p>
      ) : (
        <div className="min-w-0 max-w-full overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
          <table className="w-full text-left text-sm">
            <thead className="bg-[var(--ao-tonal)] text-[var(--ao-ink-soft)]">
              <tr>
                <th className="px-3 py-2.5 font-medium">{ft("buyerInvoiceControls.noteNo", "Note No")}</th>
                <th className="px-3 py-2.5 font-medium">{ft("buyerInvoiceControls.invoice", "Invoice")}</th>
                <th className="px-3 py-2.5 font-medium">{ft("buyerInvoiceControls.kind", "Kind")}</th>
                <th className="px-3 py-2.5 font-medium">{ft("buyerInvoiceControls.amount", "Amount")}</th>
                <th className="px-3 py-2.5 font-medium">{ft("buyerInvoiceControls.reason", "Reason")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ao-border)]">
              {cnData?.items.map((n) => (
                <tr key={n.id}>
                  <td className="px-3 py-2.5 font-medium ao-tabular">{n.noteNumber}</td>
                  <td className="px-3 py-2.5 ao-tabular">{n.invoiceNumber}</td>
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
    </SurfaceCard>
  );
}

export default BuyerInvoiceControlsPanel;
