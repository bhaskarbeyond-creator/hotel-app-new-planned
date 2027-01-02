/**
 * AtithiOps V15.08 — V4-09A-ISOLATED: Agency Settlement Controls Panel
 * Covers: `agency.settlements.invoices`, `agency.settlements.holds`,
 *         `agency.settlements.tds`, `agency.settlements.exports`.
 *
 * Security & UI Invariants:
 *   - Light Mode `--ao-*` tokens ONLY; zero raw hexes, zero dark classes, zero banned utilities.
 *   - Zero browser web-storage; React state only.
 *   - Strictly AGENCY own-scope + ADMIN; exact BIGINT paise strings; EN / TE / HI copy.
 */
import { useFeatureText, useFeatureCopy } from '../i18n/useFeatureText';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Download, FileText, Landmark, PauseCircle, RefreshCw } from 'lucide-react';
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

const invoiceSchema = z.object({
  id: nonEmptyStr,
  fyCode: nonEmptyStr,
  invoiceNumber: nonEmptyStr,
  taxablePaise: bigintPaiseStr,
  gstPaise: bigintPaiseStr,
  totalPaise: bigintPaiseStr,
  sacCode: nonEmptyStr,
  issueDate: nonEmptyStr,
});

const holdSchema = z.object({
  id: nonEmptyStr,
  fyCode: nonEmptyStr,
  periodMonth: nonEmptyStr,
  lineKind: nonEmptyStr,
  expectedPaise: bigintPaiseStr,
  recordedPaise: bigintPaiseStr,
  variancePaise: bigintPaiseStr,
  matchStatus: nonEmptyStr,
});

const tdsSchema = z.object({
  id: nonEmptyStr,
  fyCode: nonEmptyStr,
  periodMonth: nonEmptyStr,
  quarterCode: nonEmptyStr,
  sectionCode: nonEmptyStr,
  taxRefMasked: nonEmptyStr,
  grossPaise: bigintPaiseStr,
  tdsPaise: bigintPaiseStr,
  netAfterTdsPaise: bigintPaiseStr,
  challanStatus: nonEmptyStr,
});

const exportResponseSchema = z.object({
  ok: z.literal(true),
  filename: nonEmptyStr,
  contentType: nonEmptyStr,
  contentBase64: nonEmptyStr,
  artifactSha256: nonEmptyStr,
});

export type AgencySettlementControlsTab = 'invoices' | 'holds' | 'tds' | 'exports';

export interface AgencySettlementControlsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialTab?: AgencySettlementControlsTab;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

interface AgencySettlementCopy {
  title: string;
  subtitle: string;
  zeroFeeLabel: string;
  authTitle: string;
  authBody: string;
  tabInvoices: string;
  tabHolds: string;
  tabTds: string;
  tabExports: string;
  refreshBtn: string;
  loadingLabel: string;
  emptyInvoices: string;
  emptyHolds: string;
  emptyTds: string;
  exportCsvBtn: string;
  exportXmlBtn: string;
  exportPdfBtn: string;
}

const COPY: Record<SupportedLang, AgencySettlementCopy> = {
  en: {
    title: 'Agency Settlement Invoices, Holds, TDS & Ledger Exports',
    subtitle: 'Own-agency monthly billing statements, held variance adjustments, TDS withholding certificates, and formula-safe CSV/XML/PDF exports.',
    zeroFeeLabel: '₹0 Worker Fee · Direct Bank DBT',
    authTitle: 'AGENCY or ADMIN Access Required',
    authBody: 'Agency settlement controls require verified AGENCY or ADMIN credentials.',
    tabInvoices: 'Agency Invoices',
    tabHolds: 'Held Adjustments',
    tabTds: 'TDS Statements',
    tabExports: 'Ledger Exports',
    refreshBtn: 'Refresh',
    loadingLabel: 'Loading own-agency settlements and TDS statements…',
    emptyInvoices: 'No agency invoices registered in your scope.',
    emptyHolds: 'No open reconciliation holds or adjustments found.',
    emptyTds: 'No TDS withholding entries recorded for your agency yet.',
    exportCsvBtn: 'Download Tally CSV (Formula-Safe)',
    exportXmlBtn: 'Download Tally XML (Escaped)',
    exportPdfBtn: 'Download Draft GST PDF',
  },
  te: {
    title: 'ఏజెన్సీ సెటిల్‌మెంట్ ఇన్‌వాయిస్‌లు, హోల్డ్‌లు, TDS మరియు ఎగుమతులు',
    subtitle: 'మీ ఏజెన్సీ నెలవారీ ఇన్‌వాయిస్‌లు, హోల్డ్ సర్దుబాట్లు, TDS స్టేట్‌మెంట్లు మరియు CSV/XML/PDF ఎగుమతులు.',
    zeroFeeLabel: '₹0 కార్మిక రుసుము · నేరుగా బ్యాంక్ DBT',
    authTitle: 'AGENCY లేదా ADMIN అనుమతి అవసరం',
    authBody: 'సెటిల్‌మెంట్ నియంత్రణలకు AGENCY లేదా ADMIN ఖాతా అవసరం.',
    tabInvoices: 'ఏజెన్సీ ఇన్‌వాయిస్‌లు',
    tabHolds: 'హోల్డ్ సర్దుబాట్లు',
    tabTds: 'TDS స్టేట్‌మెంట్లు',
    tabExports: 'లెడ్జర్ ఎగుమతులు',
    refreshBtn: 'రిఫ్రెష్',
    loadingLabel: 'ఏజెన్సీ సెటిల్‌మెంట్ వివరాలు లోడ్ అవుతున్నాయి…',
    emptyInvoices: 'మీ పరిధిలో ఏజెన్సీ ఇన్‌వాయిస్‌లు లేవు.',
    emptyHolds: 'హోల్డ్ సర్దుబాట్లు ఏవీ లేవు.',
    emptyTds: 'మీ ఏజెన్సీకి TDS ఎంట్రీలు ఇంకా లేవు.',
    exportCsvBtn: 'ట్యాలీ CSV డౌన్‌లోడ్',
    exportXmlBtn: 'ట్యాలీ XML డౌన్‌లోడ్',
    exportPdfBtn: 'డ్రాఫ్ట్ GST PDF డౌన్‌లోడ్',
  },
  hi: {
    title: 'एजेंसी निपटान चालान, होल्ड, TDS एवं लेज़र निर्यात',
    subtitle: 'अपनी एजेंसी के मासिक बिलिंग विवरण, होल्ड समायोजन, TDS प्रमाणपत्र और सूत्र-सुरक्षित CSV/XML/PDF निर्यात।',
    zeroFeeLabel: '₹0 वर्कर शुल्क · डायरेक्ट बैंक DBT',
    authTitle: 'AGENCY या ADMIN अनुमति आवश्यक',
    authBody: 'एजेंसी निपटान नियंत्रण केवल सत्यापित AGENCY या ADMIN उपयोगकर्ताओं के लिए हैं।',
    tabInvoices: 'एजेंसी चालान',
    tabHolds: 'होल्ड समायोजन',
    tabTds: 'TDS विवरण',
    tabExports: 'लेज़र निर्यात',
    refreshBtn: 'रीफ्रेश करें',
    loadingLabel: 'एजेंसी निपटान विवरण लोड हो रहे हैं…',
    emptyInvoices: 'आपकी एजेंसी सीमा में कोई चालान नहीं है।',
    emptyHolds: 'कोई लंबित होल्ड या मिलान अंतर नहीं है।',
    emptyTds: 'आपकी एजेंसी के लिए अभी तक कोई TDS प्रविष्टि दर्ज नहीं है।',
    exportCsvBtn: 'टैली CSV डाउनलोड करें',
    exportXmlBtn: 'टैली XML डाउनलोड करें',
    exportPdfBtn: 'ड्राफ्ट GST PDF डाउनलोड करें',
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

export function AgencySettlementControlsPanel({
  authToken,
  authUser,
  initialTab = 'invoices',
  onCurrentSessionRevoked,
}: AgencySettlementControlsPanelProps) {
  const ft = useFeatureText();
  const { lang } = useI18n();
  const copy = useFeatureCopy('agencySettlementControls.copy', COPY[lang] ?? COPY.en);

  const [activeTab, setActiveTab] = useState<AgencySettlementControlsTab>(initialTab);
  const [invoices, setInvoices] = useState<z.infer<typeof invoiceSchema>[]>([]);
  const [holds, setHolds] = useState<z.infer<typeof holdSchema>[]>([]);
  const [tdsRows, setTdsRows] = useState<z.infer<typeof tdsSchema>[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [exporting, setExporting] = useState(false);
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

  const isAuthorized = Boolean(
    authUser && (authUser.role === 'AGENCY' || authUser.role === 'ADMIN')
  );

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
      const [invRes, holdsRes, tdsRes] = await Promise.all([
        fetch('/api/v1/finance-controls/invoices?limit=25', { method: 'GET', credentials: 'same-origin', headers, signal: ctrl.signal }),
        fetch('/api/v1/finance-controls/holds?limit=25', { method: 'GET', credentials: 'same-origin', headers, signal: ctrl.signal }),
        fetch('/api/v1/finance-controls/tds?limit=25', { method: 'GET', credentials: 'same-origin', headers, signal: ctrl.signal }),
      ]);
      const invJson: unknown = await invRes.json().catch(() => null);
      const holdsJson: unknown = await holdsRes.json().catch(() => null);
      const tdsJson: unknown = await tdsRes.json().catch(() => null);
      if (!mountedRef.current) return;

      for (const [r, j] of [[invRes, invJson], [holdsRes, holdsJson], [tdsRes, tdsJson]] as const) {
        if (!r.ok) {
          const err = readErr(j, r.status);
          if (shouldClearSessionForAuthError(r.status, err.code)) {
            onCurrentSessionRevoked?.({
              status: r.status,
              code: err.code,
              message: formatReauthBannerMessage(err.code),
            });
          }
          setErrorMsg(`${err.code}: ${err.message}`);
          return;
        }
      }

      const pInv = z.object({ ok: z.literal(true), items: z.array(invoiceSchema) }).safeParse(invJson);
      const pHolds = z.object({ ok: z.literal(true), items: z.array(holdSchema) }).safeParse(holdsJson);
      const pTds = z.object({ ok: z.literal(true), items: z.array(tdsSchema) }).safeParse(tdsJson);
      if (!pInv.success || !pHolds.success || !pTds.success) {
        setErrorMsg('INVALID_RESPONSE: Invalid agency settlement payload');
        return;
      }
      setInvoices(pInv.data.items);
      setHolds(pHolds.data.items);
      setTdsRows(pTds.data.items);
      setHasLoaded(true);
    } catch (e) {
      if (!mountedRef.current) return;
      if (e instanceof Error && e.name === 'AbortError') return;
      setErrorMsg('NETWORK_ERROR: Failed to fetch agency settlement data');
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [authToken, isAuthorized, onCurrentSessionRevoked]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleExport = async (exportFormat: 'TALLY_CSV' | 'TALLY_XML' | 'GST_DRAFT_PDF') => {
    if (!isAuthorized) return;
    setExporting(true);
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
        setErrorMsg('INVALID_RESPONSE: Invalid export response');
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
      setStatusMsg(`Exported ${parsed.data.filename} · SHA256 ${parsed.data.artifactSha256.slice(0, 12)}…`);
    } catch {
      if (mountedRef.current) setErrorMsg('NETWORK_ERROR: Export generation failed');
    } finally {
      if (mountedRef.current) setExporting(false);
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
            { id: 'invoices', label: copy.tabInvoices, icon: <FileText className="h-4 w-4" /> },
            { id: 'holds', label: copy.tabHolds, icon: <PauseCircle className="h-4 w-4" /> },
            { id: 'tds', label: copy.tabTds, icon: <Landmark className="h-4 w-4" /> },
            { id: 'exports', label: copy.tabExports, icon: <Download className="h-4 w-4" /> },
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

      {errorMsg && !hasLoaded ? null : loading && !hasLoaded ? (
        <p role="status" aria-live="polite" className="text-sm text-[var(--ao-ink-muted)] py-6">{copy.loadingLabel}</p>
      ) : activeTab === 'invoices' ? (
        invoices.length === 0 ? (
          <p className="text-sm text-[var(--ao-ink-muted)] py-4">{copy.emptyInvoices}</p>
        ) : (
          <div className="min-w-0 max-w-full overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
            <table className="w-full text-left text-sm">
              <thead className="bg-[var(--ao-tonal)] text-[var(--ao-ink-soft)]">
                <tr>
                  <th className="px-3 py-2.5 font-medium">{ft("agencySettlementControls.invoiceNo", "Invoice No")}</th>
                  <th className="px-3 py-2.5 font-medium">{ft("agencySettlementControls.taxable", "Taxable")}</th>
                  <th className="px-3 py-2.5 font-medium">GST</th>
                  <th className="px-3 py-2.5 font-medium">{ft("agencySettlementControls.total", "Total")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ao-border)]">
                {invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="px-3 py-2.5 font-medium ao-tabular">{inv.invoiceNumber}</td>
                    <td className="px-3 py-2.5 ao-tabular">{formatBigIntPaise(inv.taxablePaise)}</td>
                    <td className="px-3 py-2.5 ao-tabular">{formatBigIntPaise(inv.gstPaise)}</td>
                    <td className="px-3 py-2.5 ao-tabular font-semibold">{formatBigIntPaise(inv.totalPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : activeTab === 'holds' ? (
        holds.length === 0 ? (
          <p className="text-sm text-[var(--ao-ink-muted)] py-4">{copy.emptyHolds}</p>
        ) : (
          <div className="min-w-0 max-w-full overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
            <table className="w-full text-left text-sm">
              <thead className="bg-[var(--ao-tonal)] text-[var(--ao-ink-soft)]">
                <tr>
                  <th className="px-3 py-2.5 font-medium">{ft("agencySettlementControls.periodKind", "Period / Kind")}</th>
                  <th className="px-3 py-2.5 font-medium">{ft("agencySettlementControls.expectedVsRecorded", "Expected vs Recorded")}</th>
                  <th className="px-3 py-2.5 font-medium">{ft("agencySettlementControls.variance", "Variance")}</th>
                  <th className="px-3 py-2.5 font-medium">{ft("agencySettlementControls.status", "Status")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ao-border)]">
                {holds.map((h) => (
                  <tr key={h.id}>
                    <td className="px-3 py-2.5 ao-tabular">{h.periodMonth} · {h.lineKind}</td>
                    <td className="px-3 py-2.5 ao-tabular">
                      {formatBigIntPaise(h.expectedPaise)} / {formatBigIntPaise(h.recordedPaise)}
                    </td>
                    <td className="px-3 py-2.5 ao-tabular font-semibold">{formatBigIntPaise(h.variancePaise)}</td>
                    <td className="px-3 py-2.5">
                      <StatusPill tone={h.matchStatus === 'MATCHED' ? 'success' : 'warn'} label={h.matchStatus} mono />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : activeTab === 'tds' ? (
        tdsRows.length === 0 ? (
          <p className="text-sm text-[var(--ao-ink-muted)] py-4">{copy.emptyTds}</p>
        ) : (
          <div className="min-w-0 max-w-full overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
            <table className="w-full text-left text-sm">
              <thead className="bg-[var(--ao-tonal)] text-[var(--ao-ink-soft)]">
                <tr>
                  <th className="px-3 py-2.5 font-medium">{ft("agencySettlementControls.periodQuarter", "Period / Quarter")}</th>
                  <th className="px-3 py-2.5 font-medium">{ft("agencySettlementControls.section", "Section")}</th>
                  <th className="px-3 py-2.5 font-medium">{ft("agencySettlementControls.taxRef", "Tax Ref")}</th>
                  <th className="px-3 py-2.5 font-medium">{ft("agencySettlementControls.tdsDeducted", "TDS Deducted")}</th>
                  <th className="px-3 py-2.5 font-medium">{ft("agencySettlementControls.net", "Net")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ao-border)]">
                {tdsRows.map((t) => (
                  <tr key={t.id}>
                    <td className="px-3 py-2.5 ao-tabular">{t.periodMonth} · {t.quarterCode}</td>
                    <td className="px-3 py-2.5 ao-tabular font-medium">{t.sectionCode}</td>
                    <td className="px-3 py-2.5"><MaskedIdentifierChip label={ft("agencySettlementControls.tax", "Tax")} maskedValue={t.taxRefMasked} /></td>
                    <td className="px-3 py-2.5 ao-tabular">{formatBigIntPaise(t.tdsPaise)}</td>
                    <td className="px-3 py-2.5 ao-tabular font-semibold">{formatBigIntPaise(t.netAfterTdsPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : (
        <div className="flex flex-wrap gap-3 py-2">
          <Button
            variant="primary"
            size="md"
            className="min-h-11"
            onClick={() => void handleExport('TALLY_CSV')}
            disabled={exporting}
          >
            <Download className="h-4 w-4 mr-1.5" aria-hidden="true" />
            {copy.exportCsvBtn}
          </Button>
          <Button
            variant="secondary"
            size="md"
            className="min-h-11"
            onClick={() => void handleExport('TALLY_XML')}
            disabled={exporting}
          >
            <Download className="h-4 w-4 mr-1.5" aria-hidden="true" />
            {copy.exportXmlBtn}
          </Button>
          <Button
            variant="secondary"
            size="md"
            className="min-h-11"
            onClick={() => void handleExport('GST_DRAFT_PDF')}
            disabled={exporting}
          >
            <Download className="h-4 w-4 mr-1.5" aria-hidden="true" />
            {copy.exportPdfBtn}
          </Button>
        </div>
      )}
    </SurfaceCard>
  );
}

export default AgencySettlementControlsPanel;
