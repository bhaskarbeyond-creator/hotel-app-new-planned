/**
 * AtithiOps V15.10 — Wave V4-09B: Buyer Analytics & Exports Panel (EN / తె / हि)
 * Covers all 7 BUYER analytics & reporting destinations:
 *   - buyer.analytics.spend      (Spend Dashboard)
 *   - buyer.analytics.role-mix   (Role Demand Mix)
 *   - buyer.analytics.overtime   (Overtime Analysis)
 *   - buyer.analytics.fill-speed (Fill Reliability)
 *   - buyer.analytics.exports    (Finance Exports)
 *   - buyer.disputes.patterns    (Recurring Issues)
 *   - buyer.agencies.scorecards  (Partner Scorecards)
 *
 * Light Mode ONLY (--ao-* CSS tokens), M3 k >= 5 band-only suppression, unknown != zero.
 */
import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Download, FileSpreadsheet, Lock, RefreshCw, Save, ShieldCheck } from 'lucide-react';
import { useI18n, type SupportedLang } from '../i18n';
import { buildCookieRequestHeaders, type ClientSessionUser } from '../domain/productApiClient';
import { Button, StatusPill, SurfaceCard } from '../ui';

export type BuyerReportDestinationId =
  | 'buyer.analytics.spend'
  | 'buyer.analytics.role-mix'
  | 'buyer.analytics.overtime'
  | 'buyer.analytics.fill-speed'
  | 'buyer.analytics.exports'
  | 'buyer.disputes.patterns'
  | 'buyer.agencies.scorecards';

export interface V4BuyerReportsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialSection?: BuyerReportDestinationId;
}

interface BuyerReportBucket {
  bucketKey: string;
  metricDate: string;
  cityCode: string;
  roleTag: string;
  status: 'VISIBLE' | 'SUPPRESSED_LOW_N' | 'UNKNOWN';
  cohortBand: string;
  metricBand: string;
  spendBand: string;
}

interface BuyerExportJob {
  id: string;
  exportRef: string;
  reportKey: string;
  rowCount: number;
  suppressedBucketCount: number;
  unknownBucketCount: number;
  digestSha256: string;
}

const BUYER_TABS: ReadonlyArray<{ id: BuyerReportDestinationId; label: Record<SupportedLang, string> }> = [
  { id: 'buyer.analytics.spend', label: { en: 'Spend Dashboard', te: 'వ్యయ వివరాలు', hi: 'व्यय डैशबोर्ड' } },
  { id: 'buyer.analytics.role-mix', label: { en: 'Role Demand Mix', te: 'పాత్ర డిమాండ్ మిక్స్', hi: 'भूमिका मांग मिश्रण' } },
  { id: 'buyer.analytics.overtime', label: { en: 'Overtime Analysis', te: 'ఓవర్‌టైమ్ విశ్లేషణ', hi: 'ओवरटाइम विश्लेषण' } },
  { id: 'buyer.analytics.fill-speed', label: { en: 'Fill Reliability', te: 'ఫిల్ విశ్వసనీయత', hi: 'फ़िल विश्वसनीयता' } },
  { id: 'buyer.analytics.exports', label: { en: 'Finance Exports', te: 'ఫైనాన్స్ ఎక్స్‌పోర్ట్‌లు', hi: 'वित्त निर्यात' } },
  { id: 'buyer.disputes.patterns', label: { en: 'Recurring Issues', te: 'పునరావృత సమస్యలు', hi: 'आवर्ती मुद्दे' } },
  { id: 'buyer.agencies.scorecards', label: { en: 'Partner Scorecards', te: 'ఏజెన్సీ స్కోర్‌కార్డ్‌లు', hi: 'पार्टनर स्कोरकार्ड' } },
];

const COPY: Record<
  SupportedLang,
  {
    title: string;
    subtitle: string;
    m3Policy: string;
    unauthMsg: string;
    forbiddenMsg: string;
    dbUnavailable: string;
    refreshBtn: string;
    exportBtn: string;
    saveRevBtn: string;
    downloadCsv: string;
    noData: string;
  }
> = {
  en: {
    title: 'Hotel Spend, Reliability & Partner Reports',
    subtitle:
      'Property spend bands, role demand mix, overtime tracking, recurring dispute patterns, and safe CSV finance exports.',
    m3Policy: 'M3 k >= 5 Band-Only Privacy · Unknown never shown as 0 · CSV formula-escaped',
    unauthMsg: 'Sign in with a verified BUYER or ADMIN session to view property analytics.',
    forbiddenMsg: 'BUYER or ADMIN session required to access hotel analytics.',
    dbUnavailable: 'PostgreSQL persistence unavailable (503 DB_UNAVAILABLE). No synthetic figures shown.',
    refreshBtn: 'Refresh',
    exportBtn: 'Export Band CSV',
    saveRevBtn: 'Save Snapshot',
    downloadCsv: 'Download CSV',
    noData: 'No cohort observations found for this property in the selected window.',
  },
  te: {
    title: 'హోటల్ వ్యయం & భాగస్వామి నివేదికలు',
    subtitle: 'వ్యయ బ్యాండ్లు, పాత్రల డిమాండ్, ఓవర్‌టైమ్, వివాదాలు మరియు CSV ఎక్స్‌పోర్ట్‌లు.',
    m3Policy: 'M3 k >= 5 బ్యాండ్-ఓన్లీ గోప్యత · తెలియని విలువ 0 కాదు',
    unauthMsg: 'వివరాల కోసం BUYER లేదా ADMIN సెషన్‌తో సైన్ ఇన్ చేయండి.',
    forbiddenMsg: 'BUYER లేదా ADMIN అనుమతి అవసరం.',
    dbUnavailable: 'PostgreSQL అందుబాటులో లేదు (503 DB_UNAVAILABLE).',
    refreshBtn: 'రిఫ్రెష్',
    exportBtn: 'CSV ఎక్స్‌పోర్ట్',
    saveRevBtn: 'స్నాప్‌షాట్ సేవ్',
    downloadCsv: 'CSV డౌన్‌లోడ్',
    noData: 'ఎంచుకున్న పరిధిలో డేటా లేదు.',
  },
  hi: {
    title: 'होटल व्यय, विश्वसनीयता और पार्टनर रिपोर्ट',
    subtitle: 'संपत्ति व्यय बैंड, भूमिका मांग, ओवरटाइम, विवाद पैटर्न और सुरक्षित CSV निर्यात।',
    m3Policy: 'M3 k >= 5 बैंड-ओनली गोपनीयता · अज्ञात मान कभी 0 नहीं',
    unauthMsg: 'संपत्ति विश्लेषण देखने के लिए BUYER या ADMIN सत्र से साइन इन करें।',
    forbiddenMsg: 'BUYER या ADMIN भूमिका आवश्यक है।',
    dbUnavailable: 'PostgreSQL उपलब्ध नहीं है (503 DB_UNAVAILABLE)।',
    refreshBtn: 'रीफ़्रेश करें',
    exportBtn: 'CSV निर्यात करें',
    saveRevBtn: 'स्नैपशॉट सहेजें',
    downloadCsv: 'CSV डाउनलोड',
    noData: 'चयनित अवधि में कोई डेटा उपलब्ध नहीं है।',
  },
};

export function V4BuyerReportsPanel({
  authToken,
  authUser,
  initialSection = 'buyer.analytics.spend',
}: V4BuyerReportsPanelProps) {
  const { lang } = useI18n();
  const c = COPY[lang] ?? COPY.en;
  const headingId = useId();

  const [activeTab, setActiveTab] = useState<BuyerReportDestinationId>(initialSection);
  const [windowDays, setWindowDays] = useState<number>(30);
  const [buckets, setBuckets] = useState<BuyerReportBucket[]>([]);
  const [jobs, setJobs] = useState<BuyerExportJob[]>([]);
  const [suppressedCount, setSuppressedCount] = useState<number>(0);
  const [unknownCount, setUnknownCount] = useState<number>(0);
  const [revTitle, setRevTitle] = useState<string>('Banquet Spend & Fill Review');
  const [loading, setLoading] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab(initialSection);
  }, [initialSection]);

  const hasSession = Boolean(authToken || authUser);
  const isPermitted = authUser?.role === 'BUYER' || authUser?.role === 'ADMIN';

  const buildHeaders = useCallback(
    (method: 'GET' | 'POST') =>
      buildCookieRequestHeaders({
        method,
        hasJsonBody: method === 'POST',
        extraHeaders:
          authToken && authToken !== 'cookie-session'
            ? { Authorization: `Bearer ${authToken}` }
            : undefined,
      }),
    [authToken]
  );

  const loadBuyerData = useCallback(async () => {
    if (!hasSession || !isPermitted) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const getHeaders = buildHeaders('GET');
      const [anaRes, jobRes] = await Promise.all([
        fetch(
          `/api/v1/reports-exports/analytics?reportKey=${encodeURIComponent(activeTab)}&windowDays=${windowDays}`,
          { headers: getHeaders, credentials: 'include' }
        ),
        fetch('/api/v1/reports-exports/jobs?surface=BUYER', {
          headers: getHeaders,
          credentials: 'include',
        }),
      ]);

      if (anaRes.status === 503 || jobRes.status === 503) {
        setErrorMsg(c.dbUnavailable);
        setBuckets([]);
        return;
      }
      if (anaRes.ok) {
        const data = (await anaRes.json()) as {
          buckets?: BuyerReportBucket[];
          suppressedBucketCount?: number;
          unknownBucketCount?: number;
        };
        setBuckets(data.buckets ?? []);
        setSuppressedCount(data.suppressedBucketCount ?? 0);
        setUnknownCount(data.unknownBucketCount ?? 0);
      }
      if (jobRes.ok) {
        const jData = (await jobRes.json()) as { items?: BuyerExportJob[] };
        setJobs(jData.items ?? []);
      }
    } catch {
      setErrorMsg(c.dbUnavailable);
    } finally {
      setLoading(false);
    }
  }, [activeTab, buildHeaders, c.dbUnavailable, hasSession, isPermitted, windowDays]);

  useEffect(() => {
    void loadBuyerData();
  }, [loadBuyerData]);

  const handleSaveSnapshot = async () => {
    if (!hasSession || !isPermitted || !revTitle.trim()) return;
    setBusy(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/v1/reports-exports/revisions', {
        method: 'POST',
        headers: buildHeaders('POST'),
        credentials: 'include',
        body: JSON.stringify({
          reportKey: activeTab,
          title: revTitle.trim(),
          windowDays,
          idempotencyKey: `buyer-rev-${Date.now()}`,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorMsg(err.error ?? c.dbUnavailable);
        return;
      }
      setNotice(`Saved snapshot revision for ${activeTab}.`);
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = async () => {
    if (!hasSession || !isPermitted) return;
    setBusy(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/v1/reports-exports/jobs', {
        method: 'POST',
        headers: buildHeaders('POST'),
        credentials: 'include',
        body: JSON.stringify({
          reportKey: activeTab,
          exportFormat: 'CSV',
          windowDays,
          idempotencyKey: `buyer-exp-${Date.now()}`,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorMsg(err.error ?? c.dbUnavailable);
        return;
      }
      const data = (await res.json()) as { job?: BuyerExportJob };
      setNotice(`Safe band-only export ready: ${data.job?.exportRef ?? 'RPT-EXP'}`);
      await loadBuyerData();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby={headingId}
      data-testid="v4-buyer-reports-panel"
      className="space-y-4 min-w-0 max-w-full text-[var(--ao-ink)]"
    >
      <SurfaceCard elevation={1} padding="lg" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <h2 id={headingId} className="ao-editorial-h1 text-lg sm:text-xl text-[var(--ao-ink)]">
              {c.title}
            </h2>
            <p className="text-sm text-[var(--ao-ink-soft)]">{c.subtitle}</p>
            <p className="text-xs font-medium text-[var(--ao-petrol)] inline-flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{c.m3Policy}</span>
            </p>
          </div>
          <Button
            variant="secondary"
            onClick={() => void loadBuyerData()}
            disabled={loading || !hasSession || !isPermitted}
            leftIcon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
          >
            {c.refreshBtn}
          </Button>
        </div>

        {/* 7 BUYER destination tabs */}
        <div role="tablist" aria-label={c.title} className="flex flex-wrap gap-2">
          {BUYER_TABS.map((tab) => {
            const active = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`buyer-report-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`ao-focus min-h-11 px-3 py-2 text-xs sm:text-sm font-semibold rounded-[var(--ao-radius-sm)] border transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                    : 'bg-[var(--ao-surface)] text-[var(--ao-ink)] border-[var(--ao-border)] hover:bg-[var(--ao-tonal-soft)]'
                }`}
              >
                {tab.label[lang] ?? tab.label.en}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-end gap-2 pt-2 border-t border-[var(--ao-border)]">
          <select
            aria-label="Query window days"
            value={windowDays}
            onChange={(e) => setWindowDays(Number(e.target.value))}
            className="ao-focus min-h-11 px-3 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
          >
            <option value={7}>7 days</option>
            <option value={30}>30 days</option>
            <option value={90}>90 days (Max)</option>
          </select>

          <input
            type="text"
            aria-label="Snapshot title"
            value={revTitle}
            maxLength={120}
            onChange={(e) => setRevTitle(e.target.value)}
            className="ao-focus min-h-11 px-3 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)] flex-1 min-w-44"
          />

          <Button
            variant="secondary"
            onClick={() => void handleSaveSnapshot()}
            disabled={busy || !hasSession || !isPermitted}
            leftIcon={<Save className="h-4 w-4" aria-hidden="true" />}
          >
            {c.saveRevBtn}
          </Button>

          <Button
            variant="primary"
            onClick={() => void handleExportCsv()}
            disabled={busy || !hasSession || !isPermitted}
            leftIcon={<FileSpreadsheet className="h-4 w-4" aria-hidden="true" />}
          >
            {c.exportBtn}
          </Button>
        </div>

        {!hasSession ? (
          <div className="rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-4 text-sm text-[var(--ao-ink-soft)] flex items-center gap-2">
            <Lock className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
            <span>{c.unauthMsg}</span>
          </div>
        ) : !isPermitted ? (
          <div className="rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] p-4 text-sm text-[var(--ao-danger-fg)]">
            {c.forbiddenMsg}
          </div>
        ) : null}

        {errorMsg ? (
          <div
            role="alert"
            className="rounded-[var(--ao-radius-md)] border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] p-3 text-sm text-[var(--ao-warn-fg)]"
          >
            {errorMsg}
          </div>
        ) : null}

        {notice ? (
          <div
            role="status"
            className="rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] p-3 text-sm text-[var(--ao-success-fg)]"
          >
            {notice}
          </div>
        ) : null}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3">
            <div className="text-[var(--ao-muted)]">Visible Bands</div>
            <div className="font-mono tabular-nums text-base font-semibold">
              {buckets.filter((b) => b.status === 'VISIBLE').length}
            </div>
          </div>
          <div className="rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3">
            <div className="text-[var(--ao-muted)]">Suppressed (n &lt; 5)</div>
            <div className="font-mono tabular-nums text-base font-semibold text-[var(--ao-brass)]">
              {suppressedCount}
            </div>
          </div>
          <div className="rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3">
            <div className="text-[var(--ao-muted)]">Unknown (Not Zero)</div>
            <div className="font-mono tabular-nums text-base font-semibold">{unknownCount}</div>
          </div>
        </div>

        <div className="overflow-x-auto rounded-[var(--ao-radius-md)] border border-[var(--ao-border)]">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-[var(--ao-tonal-soft)] text-[var(--ao-muted)] border-b border-[var(--ao-border)]">
              <tr>
                <th className="py-2.5 px-3 font-semibold">IST Date</th>
                <th className="py-2.5 px-3 font-semibold">City</th>
                <th className="py-2.5 px-3 font-semibold">Role</th>
                <th className="py-2.5 px-3 font-semibold">Cohort Band</th>
                <th className="py-2.5 px-3 font-semibold">Metric Band</th>
                <th className="py-2.5 px-3 font-semibold">Spend Band</th>
                <th className="py-2.5 px-3 font-semibold">Privacy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ao-border)] bg-[var(--ao-surface)]">
              {buckets.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 px-4 text-center text-sm text-[var(--ao-muted)]">
                    {c.noData}
                  </td>
                </tr>
              ) : (
                buckets.map((b) => (
                  <tr key={`${b.bucketKey}-${b.metricDate}`} className="hover:bg-[var(--ao-tonal-soft)]">
                    <td className="py-2.5 px-3 font-mono tabular-nums">{b.metricDate}</td>
                    <td className="py-2.5 px-3 font-medium">{b.cityCode}</td>
                    <td className="py-2.5 px-3">{b.roleTag}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums">{b.cohortBand}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums">{b.metricBand}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums">{b.spendBand}</td>
                    <td className="py-2.5 px-3">
                      <StatusPill
                        tone={
                          b.status === 'VISIBLE'
                            ? 'success'
                            : b.status === 'SUPPRESSED_LOW_N'
                              ? 'brass'
                              : 'neutral'
                        }
                        label={b.status}
                        showDot={false}
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {jobs.length > 0 ? (
          <div className="divide-y divide-[var(--ao-border)] border-t border-[var(--ao-border)] pt-2 text-xs">
            {jobs.slice(0, 5).map((j) => (
              <div key={j.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[var(--ao-ink)]">
                  {j.exportRef} · {j.reportKey} ({j.rowCount} rows)
                </span>
                <a
                  href={`/api/v1/reports-exports/download?jobId=${encodeURIComponent(j.id)}`}
                  className="ao-focus inline-flex items-center gap-1 min-h-11 px-3 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] text-xs font-semibold text-[var(--ao-petrol)] hover:bg-[var(--ao-tonal-soft)]"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{c.downloadCsv}</span>
                </a>
              </div>
            ))}
          </div>
        ) : null}
      </SurfaceCard>
    </section>
  );
}

export default V4BuyerReportsPanel;
