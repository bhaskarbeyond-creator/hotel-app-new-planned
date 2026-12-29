/**
 * AtithiOps V15.10 — Wave V4-09B: Admin Reports & Exports Panel (EN / తె / हि)
 * Covers all 5 ADMIN report destinations:
 *   - admin.reports.fill-rate         (Fill-Rate Trends)
 *   - admin.reports.attendance-sla    (Attendance Punctuality)
 *   - admin.reports.dispute-ratios    (Dispute Ratio Report)
 *   - admin.reports.scheduled-exports (Scheduled Exports)
 *   - admin.reports.board-pack        (Executive Summary Pack)
 *
 * Light Mode ONLY (--ao-* CSS tokens), M3 k >= 5 band-only suppression, unknown != zero.
 */
import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  CalendarClock,
  Download,
  FileSpreadsheet,
  Lock,
  RefreshCw,
  Save,
  ShieldCheck,
} from 'lucide-react';
import { useI18n, type SupportedLang } from '../i18n';
import { buildCookieRequestHeaders, type ClientSessionUser } from '../domain/productApiClient';
import { Button, StatusPill, SurfaceCard } from '../ui';

export type AdminReportDestinationId =
  | 'admin.reports.fill-rate'
  | 'admin.reports.attendance-sla'
  | 'admin.reports.dispute-ratios'
  | 'admin.reports.scheduled-exports'
  | 'admin.reports.board-pack';

export interface V4AdminReportsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialSection?: AdminReportDestinationId;
}

interface ReportBucketRow {
  bucketKey: string;
  metricDate: string;
  cityCode: string;
  roleTag: string;
  status: 'VISIBLE' | 'SUPPRESSED_LOW_N' | 'UNKNOWN';
  cohortBand: string;
  metricBand: string;
  spendBand: string;
}

interface SavedRevisionRow {
  id: string;
  reportKey: string;
  revisionNo: number;
  title: string;
  windowDays: number;
  kAnonymityMin: number;
  createdAt: string;
}

interface ExportJobRow {
  id: string;
  exportRef: string;
  reportKey: string;
  exportFormat: string;
  rowCount: number;
  suppressedBucketCount: number;
  unknownBucketCount: number;
  digestSha256: string;
  createdAt: string;
}

interface ScheduleRow {
  id: string;
  scheduleRef: string;
  reportKey: string;
  cadence: string;
  exportFormat: string;
  windowDays: number;
  revisionNo: number;
  createdAt: string;
}

const ADMIN_TABS: ReadonlyArray<{ id: AdminReportDestinationId; label: Record<SupportedLang, string> }> = [
  {
    id: 'admin.reports.fill-rate',
    label: { en: 'Fill-Rate Trends', te: 'ఫిల్-రేట్ ట్రెండ్స్', hi: 'फ़िल-रेट रुझान' },
  },
  {
    id: 'admin.reports.attendance-sla',
    label: { en: 'Attendance Punctuality', te: 'హాజరు సమయపాలన', hi: 'उपस्थिति समयपालन' },
  },
  {
    id: 'admin.reports.dispute-ratios',
    label: { en: 'Dispute Ratio Report', te: 'వివాద నిష్పత్తి నివేదిక', hi: 'विवाद अनुपात रिपोर्ट' },
  },
  {
    id: 'admin.reports.scheduled-exports',
    label: { en: 'Scheduled Exports', te: 'షెడ్యూల్డ్ ఎక్స్‌పోర్ట్‌లు', hi: 'निर्धारित निर्यात' },
  },
  {
    id: 'admin.reports.board-pack',
    label: { en: 'Executive Summary Pack', te: 'ఎగ్జిక్యూటివ్ సారాంశం', hi: 'कार्यकारी सारांश पैक' },
  },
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
    windowLabel: string;
    cityCol: string;
    roleCol: string;
    dateCol: string;
    cohortCol: string;
    rateCol: string;
    spendCol: string;
    statusCol: string;
    noBuckets: string;
    saveRevHeading: string;
    revTitleLabel: string;
    saveRevBtn: string;
    scheduleHeading: string;
    scheduleBtn: string;
    exportBtn: string;
    downloadCsv: string;
    loadMore: string;
  }
> = {
  en: {
    title: 'Admin Operational & Executive Reports',
    subtitle:
      'Fill-rate trends, attendance punctuality, dispute ratios, scheduled exports, and executive packs (M3 k >= 5 band-only).',
    m3Policy: 'M3 Privacy Lock: k >= 5 cohorts only · Unknown never shown as 0 · CSV formula-escaped',
    unauthMsg: 'Sign in with a verified ADMIN session to load live PG16 report bands.',
    forbiddenMsg: 'ADMIN role required for tenant-wide operational report packs.',
    dbUnavailable: 'PostgreSQL persistence unavailable (503 DB_UNAVAILABLE). No synthetic values substituted.',
    refreshBtn: 'Refresh Report',
    windowLabel: 'Query Window (Max 90d)',
    cityCol: 'City',
    roleCol: 'Role Tag',
    dateCol: 'IST Date',
    cohortCol: 'Cohort Band',
    rateCol: 'Metric Band',
    spendCol: 'Value Band',
    statusCol: 'Privacy State',
    noBuckets: 'No aggregated cohorts recorded in the selected window.',
    saveRevHeading: 'Save Immutable Report Revision',
    revTitleLabel: 'Revision Snapshot Title',
    saveRevBtn: 'Save Revision',
    scheduleHeading: 'Automated Export Schedule',
    scheduleBtn: 'Save Schedule Revision',
    exportBtn: 'Generate Safe CSV Export',
    downloadCsv: 'Download CSV',
    loadMore: 'Load Older Jobs',
  },
  te: {
    title: 'అడ్మిన్ ఆపరేషనల్ & ఎగ్జిక్యూటివ్ నివేదికలు',
    subtitle: 'ఫిల్-రేట్, హాజరు సమయపాలన, వివాదాలు, షెడ్యూల్డ్ ఎక్స్‌పోర్ట్‌లు (M3 k >= 5 బ్యాండ్-ఓన్లీ).',
    m3Policy: 'M3 గోప్యత: k >= 5 సమూహాలు మాత్రమే · తెలియని విలువ 0 కాదు · CSV ఫార్ములా రక్షణ',
    unauthMsg: 'ప్రత్యక్ష నివేదికలను లోడ్ చేయడానికి ADMIN సెషన్‌తో సైన్ ఇన్ చేయండి.',
    forbiddenMsg: 'ఈ నివేదికలకు ADMIN పాత్ర అవసరం.',
    dbUnavailable: 'PostgreSQL డేటాబేస్ అందుబాటులో లేదు (503 DB_UNAVAILABLE).',
    refreshBtn: 'రిఫ్రెష్',
    windowLabel: 'రోజుల పరిధి (గరిష్టం 90)',
    cityCol: 'నగరం',
    roleCol: 'పాత్ర',
    dateCol: 'IST తేదీ',
    cohortCol: 'సమూహ బ్యాండ్',
    rateCol: 'కొలత బ్యాండ్',
    spendCol: 'విలువ బ్యాండ్',
    statusCol: 'గోప్యత స్థితి',
    noBuckets: 'ఎంచుకున్న పరిధిలో డేటా నమోదు కాలేదు.',
    saveRevHeading: 'రిపోర్ట్ రివిజన్ సేవ్ చేయండి',
    revTitleLabel: 'రివిజన్ శీర్షిక',
    saveRevBtn: 'రివిజన్ సేవ్ చేయండి',
    scheduleHeading: 'షెడ్యూల్డ్ CSV ఎక్స్‌పోర్ట్',
    scheduleBtn: 'షెడ్యూల్ సేవ్ చేయండి',
    exportBtn: 'సురక్షిత CSV రూపొందించండి',
    downloadCsv: 'CSV డౌన్‌లోడ్',
    loadMore: 'మరిన్ని లోడ్ చేయండి',
  },
  hi: {
    title: 'एडमिन संचालन और कार्यकारी रिपोर्ट',
    subtitle: 'फ़िल-रेट, उपस्थिति समयपालन, विवाद अनुपात और सुरक्षित CSV निर्यात (M3 k >= 5 बैंड-ओनली)।',
    m3Policy: 'M3 गोपनीयता: केवल k >= 5 समूह · अज्ञात मान कभी 0 नहीं · CSV फ़ॉर्मूला सुरक्षित',
    unauthMsg: 'लाइव रिपोर्ट बैंड लोड करने के लिए ADMIN सत्र से साइन इन करें।',
    forbiddenMsg: 'इन रिपोर्टों के लिए ADMIN भूमिका आवश्यक है।',
    dbUnavailable: 'PostgreSQL डेटाबेस उपलब्ध नहीं है (503 DB_UNAVAILABLE)।',
    refreshBtn: 'रीफ़्रेश करें',
    windowLabel: 'समय अवधि (अधिकतम 90 दिन)',
    cityCol: 'शहर',
    roleCol: 'भूमिका',
    dateCol: 'IST तिथि',
    cohortCol: 'समूह बैंड',
    rateCol: 'माप बैंड',
    spendCol: 'मूल्य बैंड',
    statusCol: 'गोपनीयता स्थिति',
    noBuckets: 'चयनित अवधि में कोई समेकित डेटा नहीं है।',
    saveRevHeading: 'रिपोर्ट संशोधन सहेजें',
    revTitleLabel: 'संशोधन शीर्षक',
    saveRevBtn: 'संशोधन सहेजें',
    scheduleHeading: 'स्वचालित निर्यात शेड्यूल',
    scheduleBtn: 'शेड्यूल सहेजें',
    exportBtn: 'सुरक्षित CSV निर्यात बनाएं',
    downloadCsv: 'CSV डाउनलोड करें',
    loadMore: 'और लोड करें',
  },
};

export function V4AdminReportsPanel({
  authToken,
  authUser,
  initialSection = 'admin.reports.fill-rate',
}: V4AdminReportsPanelProps) {
  const { lang } = useI18n();
  const c = COPY[lang] ?? COPY.en;
  const headingId = useId();
  const revInputId = useId();

  const [activeTab, setActiveTab] = useState<AdminReportDestinationId>(initialSection);
  const [windowDays, setWindowDays] = useState<number>(30);
  const [cityCode, setCityCode] = useState<string>('');
  const [buckets, setBuckets] = useState<ReportBucketRow[]>([]);
  const [suppressedCount, setSuppressedCount] = useState<number>(0);
  const [unknownCount, setUnknownCount] = useState<number>(0);
  const [revisions, setRevisions] = useState<SavedRevisionRow[]>([]);
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [jobs, setJobs] = useState<ExportJobRow[]>([]);
  const [jobsNextCursor, setJobsNextCursor] = useState<string | null>(null);
  const [revTitle, setRevTitle] = useState<string>('Monthly Admin Fill Snapshot');
  const [cadence, setCadence] = useState<'DAILY' | 'WEEKLY' | 'MONTHLY'>('WEEKLY');
  const [loading, setLoading] = useState<boolean>(false);
  const [busyAction, setBusyAction] = useState<boolean>(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab(initialSection);
  }, [initialSection]);

  const isAdmin = authUser?.role === 'ADMIN';
  const hasSession = Boolean(authToken || authUser);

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

  const loadAll = useCallback(async () => {
    if (!hasSession || !isAdmin) return;
    setLoading(true);
    setStatusError(null);
    try {
      const qCity = cityCode.trim() ? `&cityCode=${encodeURIComponent(cityCode.trim().toUpperCase())}` : '';
      const getHeaders = buildHeaders('GET');
      const [anaRes, revRes, schRes, jobRes] = await Promise.all([
        fetch(
          `/api/v1/reports-exports/analytics?reportKey=${encodeURIComponent(activeTab)}&windowDays=${windowDays}${qCity}`,
          { headers: getHeaders, credentials: 'include' }
        ),
        fetch(
          `/api/v1/reports-exports/revisions?surface=ADMIN&reportKey=${encodeURIComponent(activeTab)}`,
          { headers: getHeaders, credentials: 'include' }
        ),
        fetch('/api/v1/reports-exports/schedules?surface=ADMIN', {
          headers: getHeaders,
          credentials: 'include',
        }),
        fetch('/api/v1/reports-exports/jobs?surface=ADMIN', {
          headers: getHeaders,
          credentials: 'include',
        }),
      ]);

      if (anaRes.status === 503 || revRes.status === 503) {
        setStatusError(c.dbUnavailable);
        setBuckets([]);
        return;
      }
      if (anaRes.ok) {
        const data = (await anaRes.json()) as {
          buckets?: ReportBucketRow[];
          suppressedBucketCount?: number;
          unknownBucketCount?: number;
        };
        setBuckets(data.buckets ?? []);
        setSuppressedCount(data.suppressedBucketCount ?? 0);
        setUnknownCount(data.unknownBucketCount ?? 0);
      }
      if (revRes.ok) {
        const rData = (await revRes.json()) as { items?: SavedRevisionRow[] };
        setRevisions(rData.items ?? []);
      }
      if (schRes.ok) {
        const sData = (await schRes.json()) as { items?: ScheduleRow[] };
        setSchedules(sData.items ?? []);
      }
      if (jobRes.ok) {
        const jData = (await jobRes.json()) as { items?: ExportJobRow[]; nextCursor?: string | null };
        setJobs(jData.items ?? []);
        setJobsNextCursor(jData.nextCursor ?? null);
      }
    } catch {
      setStatusError(c.dbUnavailable);
    } finally {
      setLoading(false);
    }
  }, [activeTab, buildHeaders, c.dbUnavailable, cityCode, hasSession, isAdmin, windowDays]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasSession || !isAdmin || !revTitle.trim()) return;
    setBusyAction(true);
    setActionNotice(null);
    setStatusError(null);
    try {
      const res = await fetch('/api/v1/reports-exports/revisions', {
        method: 'POST',
        headers: buildHeaders('POST'),
        credentials: 'include',
        body: JSON.stringify({
          reportKey: activeTab,
          title: revTitle.trim(),
          windowDays,
          cityFilter: cityCode.trim() ? cityCode.trim().toUpperCase() : null,
          idempotencyKey: `adm-rev-${Date.now()}`,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setStatusError(err.error ?? c.dbUnavailable);
        return;
      }
      setActionNotice(`Saved immutable revision for ${activeTab}.`);
      await loadAll();
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveSchedule = async () => {
    if (!hasSession || !isAdmin) return;
    setBusyAction(true);
    setActionNotice(null);
    setStatusError(null);
    try {
      const refSuffix = activeTab.replace(/[^a-z0-9]/gi, '').slice(-8).toUpperCase();
      const res = await fetch('/api/v1/reports-exports/schedules', {
        method: 'POST',
        headers: buildHeaders('POST'),
        credentials: 'include',
        body: JSON.stringify({
          scheduleRef: `RPT-SCH-${refSuffix}`,
          reportKey: activeTab,
          cadence,
          exportFormat: 'CSV',
          windowDays,
          idempotencyKey: `adm-sch-${Date.now()}`,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setStatusError(err.error ?? c.dbUnavailable);
        return;
      }
      setActionNotice(`Schedule saved (${cadence} CSV, ${windowDays}d).`);
      await loadAll();
    } finally {
      setBusyAction(false);
    }
  };

  const handleGenerateExport = async () => {
    if (!hasSession || !isAdmin) return;
    setBusyAction(true);
    setActionNotice(null);
    setStatusError(null);
    try {
      const res = await fetch('/api/v1/reports-exports/jobs', {
        method: 'POST',
        headers: buildHeaders('POST'),
        credentials: 'include',
        body: JSON.stringify({
          reportKey: activeTab,
          exportFormat: 'CSV',
          windowDays,
          cityCode: cityCode.trim() ? cityCode.trim().toUpperCase() : null,
          idempotencyKey: `adm-exp-${Date.now()}`,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setStatusError(err.error ?? c.dbUnavailable);
        return;
      }
      const data = (await res.json()) as { job?: ExportJobRow };
      setActionNotice(`CSV export job created: ${data.job?.exportRef ?? 'RPT-EXP'}`);
      await loadAll();
    } finally {
      setBusyAction(false);
    }
  };

  const handleLoadMoreJobs = async () => {
    if (!jobsNextCursor || !hasSession || !isAdmin) return;
    setBusyAction(true);
    try {
      const res = await fetch(
        `/api/v1/reports-exports/jobs?surface=ADMIN&cursor=${encodeURIComponent(jobsNextCursor)}`,
        { headers: buildHeaders('GET'), credentials: 'include' }
      );
      if (res.ok) {
        const data = (await res.json()) as { items?: ExportJobRow[]; nextCursor?: string | null };
        setJobs((prev) => [...prev, ...(data.items ?? [])]);
        setJobsNextCursor(data.nextCursor ?? null);
      }
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <section
      aria-labelledby={headingId}
      data-testid="v4-admin-reports-panel"
      className="space-y-5 min-w-0 max-w-full text-[var(--ao-ink)]"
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
            onClick={() => void loadAll()}
            disabled={loading || !hasSession || !isAdmin}
            leftIcon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
          >
            {c.refreshBtn}
          </Button>
        </div>

        {/* 5 ADMIN destination tabs */}
        <div role="tablist" aria-label={c.title} className="flex flex-wrap gap-2">
          {ADMIN_TABS.map((tab) => {
            const active = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`admin-report-tab-${tab.id}`}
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

        {/* Controls: window (max 90d) + city code + export */}
        <div className="flex flex-wrap items-end gap-3 pt-2 border-t border-[var(--ao-border)]">
          <label className="space-y-1 text-xs font-medium text-[var(--ao-ink-soft)]">
            <span className="block">{c.windowLabel}</span>
            <select
              aria-label={c.windowLabel}
              value={windowDays}
              onChange={(e) => setWindowDays(Number(e.target.value))}
              className="ao-focus min-h-11 px-3 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
            >
              <option value={7}>7 days</option>
              <option value={30}>30 days</option>
              <option value={90}>90 days (Max)</option>
            </select>
          </label>

          <label className="space-y-1 text-xs font-medium text-[var(--ao-ink-soft)]">
            <span className="block">City Code (Optional)</span>
            <input
              type="text"
              value={cityCode}
              maxLength={16}
              placeholder="HYD / BOM / BLR"
              onChange={(e) => setCityCode(e.target.value)}
              className="ao-focus min-h-11 px-3 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)] w-36"
            />
          </label>

          <Button
            variant="primary"
            onClick={() => void handleGenerateExport()}
            disabled={busyAction || !hasSession || !isAdmin}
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
        ) : !isAdmin ? (
          <div className="rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] p-4 text-sm text-[var(--ao-danger-fg)]">
            {c.forbiddenMsg}
          </div>
        ) : null}

        {statusError ? (
          <div
            role="alert"
            className="rounded-[var(--ao-radius-md)] border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] p-3 text-sm text-[var(--ao-warn-fg)]"
          >
            {statusError}
          </div>
        ) : null}

        {actionNotice ? (
          <div
            role="status"
            className="rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] p-3 text-sm text-[var(--ao-success-fg)]"
          >
            {actionNotice}
          </div>
        ) : null}

        {/* M3 Summary Metrics Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3">
            <div className="text-[var(--ao-muted)]">Visible Bands (k &gt;= 5)</div>
            <div className="font-mono tabular-nums text-base font-semibold text-[var(--ao-ink)]">
              {buckets.filter((b) => b.status === 'VISIBLE').length}
            </div>
          </div>
          <div className="rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3">
            <div className="text-[var(--ao-muted)]">Suppressed Low-N (n &lt; 5)</div>
            <div className="font-mono tabular-nums text-base font-semibold text-[var(--ao-brass)]">
              {suppressedCount}
            </div>
          </div>
          <div className="rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3">
            <div className="text-[var(--ao-muted)]">Unknown (Not Zero)</div>
            <div className="font-mono tabular-nums text-base font-semibold text-[var(--ao-ink)]">
              {unknownCount}
            </div>
          </div>
        </div>

        {/* Band-Only Data Table */}
        <div className="overflow-x-auto rounded-[var(--ao-radius-md)] border border-[var(--ao-border)]">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-[var(--ao-tonal-soft)] text-[var(--ao-muted)] border-b border-[var(--ao-border)]">
              <tr>
                <th className="py-2.5 px-3 font-semibold">{c.dateCol}</th>
                <th className="py-2.5 px-3 font-semibold">{c.cityCol}</th>
                <th className="py-2.5 px-3 font-semibold">{c.roleCol}</th>
                <th className="py-2.5 px-3 font-semibold">{c.cohortCol}</th>
                <th className="py-2.5 px-3 font-semibold">{c.rateCol}</th>
                <th className="py-2.5 px-3 font-semibold">{c.spendCol}</th>
                <th className="py-2.5 px-3 font-semibold">{c.statusCol}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ao-border)] bg-[var(--ao-surface)]">
              {buckets.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 px-4 text-center text-sm text-[var(--ao-muted)]">
                    {c.noBuckets}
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
      </SurfaceCard>

      {/* Saved Revisions & Scheduled Exports */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <SurfaceCard elevation={1} padding="md" className="space-y-3">
          <h3 className="text-sm font-semibold text-[var(--ao-ink)] flex items-center gap-2">
            <Save className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <span>{c.saveRevHeading}</span>
          </h3>
          <form onSubmit={(e) => void handleSaveRevision(e)} className="flex flex-wrap gap-2 items-end">
            <label htmlFor={revInputId} className="flex-1 min-w-44 space-y-1 text-xs text-[var(--ao-ink-soft)]">
              <span className="block">{c.revTitleLabel}</span>
              <input
                id={revInputId}
                type="text"
                value={revTitle}
                maxLength={120}
                onChange={(e) => setRevTitle(e.target.value)}
                className="ao-focus w-full min-h-11 px-3 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
              />
            </label>
            <Button type="submit" variant="secondary" disabled={busyAction || !hasSession || !isAdmin}>
              {c.saveRevBtn}
            </Button>
          </form>
          <ul className="divide-y divide-[var(--ao-border)] text-xs">
            {revisions.slice(0, 5).map((r) => (
              <li key={r.id} className="py-2 flex items-center justify-between gap-2">
                <span className="font-medium text-[var(--ao-ink)] truncate">
                  v{r.revisionNo} · {r.title}
                </span>
                <span className="font-mono tabular-nums text-[var(--ao-muted)] shrink-0">
                  {r.windowDays}d · k&gt;={r.kAnonymityMin}
                </span>
              </li>
            ))}
          </ul>
        </SurfaceCard>

        <SurfaceCard elevation={1} padding="md" className="space-y-3">
          <h3 className="text-sm font-semibold text-[var(--ao-ink)] flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <span>{c.scheduleHeading}</span>
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Export cadence"
              value={cadence}
              onChange={(e) => setCadence(e.target.value as 'DAILY' | 'WEEKLY' | 'MONTHLY')}
              className="ao-focus min-h-11 px-3 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
            >
              <option value="DAILY">DAILY</option>
              <option value="WEEKLY">WEEKLY</option>
              <option value="MONTHLY">MONTHLY</option>
            </select>
            <Button
              variant="secondary"
              onClick={() => void handleSaveSchedule()}
              disabled={busyAction || !hasSession || !isAdmin}
            >
              {c.scheduleBtn}
            </Button>
          </div>
          <ul className="divide-y divide-[var(--ao-border)] text-xs">
            {schedules.slice(0, 4).map((s) => (
              <li key={s.id} className="py-2 flex items-center justify-between gap-2">
                <span className="font-mono text-[var(--ao-ink)]">
                  {s.scheduleRef} (v{s.revisionNo})
                </span>
                <span className="text-[var(--ao-muted)]">
                  {s.cadence} · {s.exportFormat} · {s.windowDays}d
                </span>
              </li>
            ))}
          </ul>
        </SurfaceCard>
      </div>

      {/* Export Jobs History */}
      <SurfaceCard elevation={1} padding="md" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
            Safe Export Jobs ({jobs.length})
          </h3>
          {jobsNextCursor ? (
            <Button variant="secondary" onClick={() => void handleLoadMoreJobs()} disabled={busyAction}>
              {c.loadMore}
            </Button>
          ) : null}
        </div>
        <div className="divide-y divide-[var(--ao-border)] text-xs">
          {jobs.map((j) => (
            <div key={j.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <div className="font-mono font-semibold text-[var(--ao-ink)]">
                  {j.exportRef} · {j.reportKey}
                </div>
                <div className="text-[var(--ao-muted)] font-mono tabular-nums truncate">
                  {j.rowCount} rows · suppressed={j.suppressedBucketCount} · sha256={j.digestSha256.slice(0, 12)}…
                </div>
              </div>
              <a
                href={`/api/v1/reports-exports/download?jobId=${encodeURIComponent(j.id)}`}
                className="ao-focus inline-flex items-center gap-1.5 min-h-11 px-3 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-xs font-semibold text-[var(--ao-petrol)] hover:bg-[var(--ao-tonal-soft)]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{c.downloadCsv}</span>
              </a>
            </div>
          ))}
        </div>
      </SurfaceCard>
    </section>
  );
}

export default V4AdminReportsPanel;
