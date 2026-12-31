/**
 * AtithiOps V15.10 — Wave V4-09B: Agency Reliability & Variance Panel (EN / తె / हि)
 * Covers the 2 AGENCY analytics destinations:
 *   - agency.reliability.metrics  (SLA Dashboard)
 *   - agency.reliability.variance (Variance Analysis)
 *
 * Light Mode ONLY (--ao-* CSS tokens), M3 k >= 5 band-only suppression, unknown != zero.
 */
import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Download, FileSpreadsheet, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { useI18n, type SupportedLang } from '../i18n';
import { buildCookieRequestHeaders, type ClientSessionUser } from '../domain/productApiClient';
import {
  buildSafeAuthHeaders,
  classifyAgencyWorkerApiFailure,
  deriveStableMutationKey,
  downloadAuthorizedCsvReport,
} from '../domain/v4AgencyWorkerGuards';
import { Button, StatusPill, SurfaceCard } from '../ui';

export type AgencyReportDestinationId =
  | 'agency.reliability.metrics'
  | 'agency.reliability.variance';

export interface V4AgencyReportsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialSection?: AgencyReportDestinationId;
}

interface AgencyReportBucket {
  bucketKey: string;
  metricDate: string;
  cityCode: string;
  roleTag: string;
  status: 'VISIBLE' | 'SUPPRESSED_LOW_N' | 'UNKNOWN';
  cohortBand: string;
  metricBand: string;
  spendBand: string;
}

interface AgencyExportJob {
  id: string;
  exportRef: string;
  reportKey: string;
  rowCount: number;
}

const AGENCY_TABS: ReadonlyArray<{ id: AgencyReportDestinationId; label: Record<SupportedLang, string> }> = [
  { id: 'agency.reliability.metrics', label: { en: 'SLA Dashboard', te: 'SLA డాష్‌బోర్డ్', hi: 'SLA डैशबोर्ड' } },
  { id: 'agency.reliability.variance', label: { en: 'Variance Analysis', te: 'వ్యత్యాస విశ్లేషణ', hi: 'विचलन विश्लेषण' } },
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
    downloadCsv: string;
    noData: string;
  }
> = {
  en: {
    title: 'Agency Fill-Rate & Headcount Variance',
    subtitle: 'Punctuality KPIs, verified completion bands, and booked vs. verified headcount variance.',
    m3Policy: 'M3 k >= 5 Band-Only Privacy · Unknown never shown as 0 · CSV formula-escaped',
    unauthMsg: 'Sign in with a verified AGENCY or ADMIN session to view agency reliability reports.',
    forbiddenMsg: 'AGENCY or ADMIN session required to access dispatch reliability metrics.',
    dbUnavailable: 'PostgreSQL persistence unavailable (503 DB_UNAVAILABLE). No synthetic values shown.',
    refreshBtn: 'Refresh',
    exportBtn: 'Export Variance CSV',
    downloadCsv: 'Download CSV',
    noData: 'No cohort observations found in the selected window.',
  },
  te: {
    title: 'ఏజెన్సీ SLA & వ్యత్యాస నివేదికలు',
    subtitle: 'సమయపాలన KPIలు మరియు బుక్ చేసిన vs ధృవీకరించిన సిబ్బంది వ్యత్యాసం.',
    m3Policy: 'M3 k >= 5 బ్యాండ్-ఓన్లీ గోప్యత · తెలియని విలువ 0 కాదు',
    unauthMsg: 'వివరాల కోసం AGENCY లేదా ADMIN సెషన్‌తో సైన్ ఇన్ చేయండి.',
    forbiddenMsg: 'AGENCY లేదా ADMIN అనుమతి అవసరం.',
    dbUnavailable: 'PostgreSQL అందుబాటులో లేదు (503 DB_UNAVAILABLE).',
    refreshBtn: 'రిఫ్రెష్',
    exportBtn: 'CSV ఎక్స్‌పోర్ట్',
    downloadCsv: 'CSV డౌన్‌లోడ్',
    noData: 'ఎంచుకున్న పరిధిలో డేటా లేదు.',
  },
  hi: {
    title: 'एजेंसी SLA और विचलन विश्लेषण',
    subtitle: 'समयपालन KPI और बुक बनाम सत्यापित उपस्थिति विचलन बैंड।',
    m3Policy: 'M3 k >= 5 बैंड-ओनली गोपनीयता · अज्ञात मान कभी 0 नहीं',
    unauthMsg: 'एजेंसी विश्वसनीयता रिपोर्ट देखने के लिए AGENCY या ADMIN सत्र से साइन इन करें।',
    forbiddenMsg: 'AGENCY या ADMIN भूमिका आवश्यक है।',
    dbUnavailable: 'PostgreSQL उपलब्ध नहीं है (503 DB_UNAVAILABLE)।',
    refreshBtn: 'रीफ़्रेश करें',
    exportBtn: 'CSV निर्यात करें',
    downloadCsv: 'CSV डाउनलोड',
    noData: 'चयनित अवधि में कोई डेटा उपलब्ध नहीं है।',
  },
};

export function V4AgencyReportsPanel({
  authToken,
  authUser,
  initialSection = 'agency.reliability.metrics',
}: V4AgencyReportsPanelProps) {
  const { lang } = useI18n();
  const c = COPY[lang] ?? COPY.en;
  const headingId = useId();

  const [activeTab, setActiveTab] = useState<AgencyReportDestinationId>(initialSection);
  const [windowDays, setWindowDays] = useState<number>(30);
  const [buckets, setBuckets] = useState<AgencyReportBucket[]>([]);
  const [jobs, setJobs] = useState<AgencyExportJob[]>([]);
  const [suppressedCount, setSuppressedCount] = useState<number>(0);
  const [unknownCount, setUnknownCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [downloadingJobId, setDownloadingJobId] = useState<string | null>(null);
  const [exportAttempt, setExportAttempt] = useState<number>(1);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab(initialSection);
  }, [initialSection]);

  const hasSession = Boolean(authToken || authUser);
  const isPermitted = authUser?.role === 'AGENCY' || authUser?.role === 'ADMIN';

  const buildHeaders = useCallback(
    (method: 'GET' | 'POST') => buildSafeAuthHeaders(method, authToken, buildCookieRequestHeaders),
    [authToken]
  );

  const loadAgencyData = useCallback(async () => {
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
        fetch('/api/v1/reports-exports/jobs?surface=AGENCY', {
          headers: getHeaders,
          credentials: 'include',
        }),
      ]);

      const anaBody = (await anaRes.json().catch(() => null)) as {
        buckets?: AgencyReportBucket[];
        suppressedBucketCount?: number;
        unknownBucketCount?: number;
        code?: string;
        error?: string;
      } | null;
      const jobBody = (await jobRes.json().catch(() => null)) as {
        items?: AgencyExportJob[];
        code?: string;
        error?: string;
      } | null;

      if (!anaRes.ok) {
        setBuckets([]);
        setSuppressedCount(0);
        setUnknownCount(0);
        setErrorMsg(
          classifyAgencyWorkerApiFailure(anaRes.status, anaBody, c.dbUnavailable, 'Analytics unavailable')
        );
      } else {
        setBuckets(anaBody?.buckets ?? []);
        setSuppressedCount(anaBody?.suppressedBucketCount ?? 0);
        setUnknownCount(anaBody?.unknownBucketCount ?? 0);
      }

      if (!jobRes.ok) {
        setJobs([]);
        if (anaRes.ok) {
          setErrorMsg(
            classifyAgencyWorkerApiFailure(jobRes.status, jobBody, c.dbUnavailable, 'Export jobs unavailable')
          );
        }
      } else {
        setJobs(jobBody?.items ?? []);
      }
    } catch (err) {
      setBuckets([]);
      setJobs([]);
      setErrorMsg(
        err instanceof Error && err.message ? err.message : c.dbUnavailable
      );
    } finally {
      setLoading(false);
    }
  }, [activeTab, buildHeaders, c.dbUnavailable, hasSession, isPermitted, windowDays]);

  useEffect(() => {
    void loadAgencyData();
  }, [loadAgencyData]);

  const handleExportCsv = async () => {
    if (!hasSession || !isPermitted || busy) return;
    setBusy(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const idempotencyKey = deriveStableMutationKey(
        'agency-exp',
        [activeTab, windowDays],
        exportAttempt
      );
      const res = await fetch('/api/v1/reports-exports/jobs', {
        method: 'POST',
        headers: buildHeaders('POST'),
        credentials: 'include',
        body: JSON.stringify({
          reportKey: activeTab,
          exportFormat: 'CSV',
          windowDays,
          idempotencyKey,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | { job?: AgencyExportJob; code?: string; error?: string }
        | null;
      if (!res.ok) {
        setErrorMsg(
          classifyAgencyWorkerApiFailure(res.status, data, c.dbUnavailable, 'CSV export failed')
        );
        return;
      }
      setExportAttempt((prev) => prev + 1);
      setNotice(`CSV export ready: ${data?.job?.exportRef ?? 'RPT-EXP'}`);
      await loadAgencyData();
    } catch (err) {
      setErrorMsg(
        err instanceof Error && err.message
          ? `Network error generating export: ${err.message}`
          : 'Network error generating export.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadCsv = async (job: AgencyExportJob) => {
    if (!hasSession || !isPermitted || downloadingJobId) return;
    setDownloadingJobId(job.id);
    setErrorMsg(null);
    setNotice(null);
    try {
      const result = await downloadAuthorizedCsvReport({
        url: `/api/v1/reports-exports/download?jobId=${encodeURIComponent(job.id)}`,
        headers: buildHeaders('GET'),
        fallbackFileName: `${job.exportRef || 'agency-report'}.csv`,
        dbUnavailableMsg: c.dbUnavailable,
      });
      if (!result.ok) {
        setErrorMsg(result.error);
        return;
      }
      setNotice(`Downloaded ${result.fileName}`);
    } finally {
      setDownloadingJobId(null);
    }
  };

  return (
    <section
      aria-labelledby={headingId}
      data-testid="v4-agency-reports-panel"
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
            onClick={() => void loadAgencyData()}
            disabled={loading || !hasSession || !isPermitted}
            leftIcon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
          >
            {c.refreshBtn}
          </Button>
        </div>

        {/* 2 AGENCY destination tabs */}
        <div role="tablist" aria-label={c.title} className="flex flex-wrap gap-2">
          {AGENCY_TABS.map((tab) => {
            const active = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`agency-report-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`ao-focus min-h-11 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-[var(--ao-radius-sm)] border transition-colors whitespace-nowrap ${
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

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--ao-border)]">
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
                <th className="py-2.5 px-3 font-semibold">Privacy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ao-border)] bg-[var(--ao-surface)]">
              {buckets.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 px-4 text-center text-sm text-[var(--ao-muted)]">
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
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy || downloadingJobId !== null}
                  onClick={() => void handleDownloadCsv(j)}
                  leftIcon={<Download className="h-3.5 w-3.5" aria-hidden="true" />}
                  className="min-h-11 text-xs"
                >
                  {c.downloadCsv}
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </SurfaceCard>
    </section>
  );
}

export default V4AgencyReportsPanel;
