/**
 * AtithiOps V15.05 — V4 Admin Reporting Panel
 * Destinations: admin.reports.fill-rate, admin.reports.attendance-sla,
 *               admin.reports.dispute-ratios, admin.reports.scheduled-exports,
 *               admin.reports.board-pack
 * Light Mode --ao-* tokens only · Zero browser storage · Cookie+CSRF auth
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BarChart3, CheckCircle2, FileSpreadsheet, RefreshCw } from 'lucide-react';
import * as z from 'zod/mini';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  type ClientSessionUser,
} from '../domain/productApiClient';
import { useI18n, type SupportedLang } from '../i18n';
import { Button, StatusPill, SurfaceCard } from '../ui';

const DESTINATIONS = [
  'admin.reports.fill-rate',
  'admin.reports.attendance-sla',
  'admin.reports.dispute-ratios',
  'admin.reports.scheduled-exports',
  'admin.reports.board-pack',
] as const;

type AdminReportDest = (typeof DESTINATIONS)[number];

const reportItemSchema = z.object({
  id: z.string(),
  destinationId: z.string(),
  termKind: z.string(),
  termRef: z.string(),
  evidenceSha256: z.string(),
  zeroWorkerFeeLocked: z.literal(true),
  reason: z.string(),
  createdAt: z.string(),
});

const listSchema = z.object({
  ok: z.literal(true),
  items: z.array(reportItemSchema),
  nextCursor: z.nullable(z.string()),
});

type ReportItem = z.infer<typeof reportItemSchema>;

const COPY: Record<
  SupportedLang,
  {
    title: string;
    subtitle: string;
    refresh: string;
    termRefLabel: string;
    shaLabel: string;
    noteLabel: string;
    exportBtn: string;
    exporting: string;
    loadMore: string;
    empty: string;
    dbUnavailable: string;
    forbidden: string;
    saved: string;
    zeroFeeBadge: string;
    tabs: Record<AdminReportDest, string>;
  }
> = {
  en: {
    title: 'Admin Reporting & Executive Exports',
    subtitle: 'Signed fill-rate, punctuality SLA, dispute ratios, scheduled exports, and board packs.',
    refresh: 'Refresh reports',
    termRefLabel: 'Export Reference Code',
    shaLabel: 'SHA-256 Artifact Digest',
    noteLabel: 'Summary Note',
    exportBtn: 'Record Signed Export',
    exporting: 'Recording…',
    loadMore: 'Load older exports',
    empty: 'No signed report snapshots recorded for this report stream.',
    dbUnavailable: 'Persistence offline (503 DB_UNAVAILABLE).',
    forbidden: 'Admin surface role required.',
    saved: 'Report snapshot digest sealed in immutable ledger.',
    zeroFeeBadge: 'Rs. 0 worker fee invariant',
    tabs: {
      'admin.reports.fill-rate': 'Fill Rate',
      'admin.reports.attendance-sla': 'Attendance SLA',
      'admin.reports.dispute-ratios': 'Dispute Ratios',
      'admin.reports.scheduled-exports': 'Scheduled Exports',
      'admin.reports.board-pack': 'Board Pack',
    },
  },
  te: {
    title: 'అడ్మిన్ రిపోర్టింగ్ & బోర్డ్ ఎక్స్‌పోర్ట్‌లు',
    subtitle: 'ఫిల్-రేట్, హాజరు SLA, వివాద నిష్పత్తులు మరియు ఎగ్జిక్యూటివ్ ప్యాక్‌లు.',
    refresh: 'రిఫ్రెష్',
    termRefLabel: 'ఎక్స్‌పోర్ట్ రిఫరెన్స్',
    shaLabel: 'SHA-256 డైజెస్ట్',
    noteLabel: 'సారాంశ నోట్',
    exportBtn: 'సైన్డ్ ఎక్స్‌పోర్ట్ నమోదు చేయండి',
    exporting: 'నమోదు అవుతోంది…',
    loadMore: 'మరిన్ని లోడ్ చేయండి',
    empty: 'ఈ నివేదిక విభాగంలో ఇంకా రికార్డులు లేవు.',
    dbUnavailable: 'డేటాబేస్ అందుబాటులో లేదు (503 DB_UNAVAILABLE).',
    forbidden: 'అడ్మిన్ అనుమతి అవసరం.',
    saved: 'రిపోర్ట్ డైజెస్ట్ సేవ్ చేయబడింది.',
    zeroFeeBadge: 'కార్మిక రుసుము రూ. 0',
    tabs: {
      'admin.reports.fill-rate': 'ఫిల్ రేట్',
      'admin.reports.attendance-sla': 'హాజరు SLA',
      'admin.reports.dispute-ratios': 'వివాద నిష్పత్తులు',
      'admin.reports.scheduled-exports': 'షెడ్యూల్డ్ ఎక్స్‌పోర్ట్స్',
      'admin.reports.board-pack': 'బోర్డ్ ప్యాక్',
    },
  },
  hi: {
    title: 'एडमिन रिपोर्टिंग एवं बोर्ड एक्सपोर्ट',
    subtitle: 'फिल-रेट रुझान, उपस्थिति SLA, विवाद अनुपात, शेड्यूल्ड एक्सपोर्ट और बोर्ड पैक।',
    refresh: 'रीफ़्रेश करें',
    termRefLabel: 'एक्सपोर्ट संदर्भ कोड',
    shaLabel: 'SHA-256 डाइजेस्ट',
    noteLabel: 'सारांश नोट',
    exportBtn: 'हस्ताक्षरित एक्सपोर्ट दर्ज करें',
    exporting: 'सहेजा जा रहा है…',
    loadMore: 'और लोड करें',
    empty: 'इस रिपोर्ट श्रेणी में अभी कोई रिकॉर्ड नहीं है।',
    dbUnavailable: 'डेटाबेस उपलब्ध नहीं है (503 DB_UNAVAILABLE)।',
    forbidden: 'एडमिन भूमिका आवश्यक है।',
    saved: 'रिपोर्ट डाइजेस्ट अपरिवर्तनीय बही में दर्ज हुई।',
    zeroFeeBadge: 'शून्य श्रमिक शुल्क लॉक',
    tabs: {
      'admin.reports.fill-rate': 'फिल रेट',
      'admin.reports.attendance-sla': 'उपस्थिति SLA',
      'admin.reports.dispute-ratios': 'विवाद अनुपात',
      'admin.reports.scheduled-exports': 'शेड्यूल्ड एक्सपोर्ट',
      'admin.reports.board-pack': 'बोर्ड पैक',
    },
  },
};

export interface V4AdminReportingPanelProps {
  user: ClientSessionUser;
  onSessionExpired?: (msg: string) => void;
  activeDestinationId?: string;
}

export function V4AdminReportingPanel({
  user,
  onSessionExpired,
  activeDestinationId,
}: V4AdminReportingPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang];

  const [activeTab, setActiveTab] = useState<AdminReportDest>(() =>
    DESTINATIONS.includes(activeDestinationId as AdminReportDest)
      ? (activeDestinationId as AdminReportDest)
      : 'admin.reports.fill-rate'
  );
  const [items, setItems] = useState<ReportItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [termRef, setTermRef] = useState('RPT_2026_MONTHLY');
  const [evidenceSha256, setEvidenceSha256] = useState('a'.repeat(64));
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (DESTINATIONS.includes(activeDestinationId as AdminReportDest)) {
      setActiveTab(activeDestinationId as AdminReportDest);
    }
  }, [activeDestinationId]);

  const loadReports = useCallback(
    async (cursorVal: string | null, append: boolean) => {
      if (user.role !== 'ADMIN') {
        setErrorMsg(copy.forbidden);
        return;
      }
      setLoading(true);
      setErrorMsg(null);
      try {
        const qs = new URLSearchParams({ destinationId: activeTab, limit: '25' });
        if (cursorVal) qs.set('cursor', cursorVal);
        const res = await fetch(`/api/v1/final-ops/admin/reports?${qs.toString()}`, {
          method: 'GET',
          credentials: 'include',
          headers: buildCookieRequestHeaders({ method: 'GET' }),
        });
        const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!res.ok) {
          const code = String(payload?.code ?? `HTTP_${res.status}`);
          if (shouldClearSessionForAuthError(res.status, code)) {
            onSessionExpired?.(formatReauthBannerMessage(code));
            return;
          }
          setErrorMsg(res.status === 503 ? copy.dbUnavailable : String(payload?.error ?? code));
          return;
        }
        const parsed = listSchema.safeParse(payload);
        if (!parsed.success) {
          setErrorMsg('Invalid reports payload');
          return;
        }
        setItems((prev) => (append ? [...prev, ...parsed.data.items] : parsed.data.items));
        setNextCursor(parsed.data.nextCursor);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : copy.dbUnavailable);
      } finally {
        setLoading(false);
      }
    },
    [activeTab, copy.dbUnavailable, copy.forbidden, onSessionExpired, user.role]
  );

  useEffect(() => {
    void loadReports(null, false);
  }, [loadReports, user.sub, user.tenantId]);

  const handleCreateExport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) return;
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const termKind =
        activeTab === 'admin.reports.board-pack' ? 'BOARD_PACK_GENERATED' : 'REPORT_EXPORT_LOGGED';
      const res = await fetch('/api/v1/final-ops/admin/reports/exports', {
        method: 'POST',
        credentials: 'include',
        headers: buildCookieRequestHeaders({ method: 'POST', hasJsonBody: true }),
        body: JSON.stringify({
          destinationId: activeTab,
          termKind,
          termRef: termRef.trim(),
          evidenceSha256: evidenceSha256.trim(),
          reason: reason.trim(),
        }),
      });
      const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok) {
        const code = String(payload?.code ?? `HTTP_${res.status}`);
        if (shouldClearSessionForAuthError(res.status, code)) {
          onSessionExpired?.(formatReauthBannerMessage(code));
          return;
        }
        setErrorMsg(res.status === 503 ? copy.dbUnavailable : String(payload?.error ?? code));
        return;
      }
      setReason('');
      setStatusMsg(copy.saved);
      await loadReports(null, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : copy.dbUnavailable);
    } finally {
      setSaving(false);
    }
  };

  const countLabel = useMemo(() => `${items.length}`, [items.length]);

  return (
    <section
      className="space-y-4"
      data-testid="v4-admin-reporting-panel"
      aria-label={copy.title}
    >
      <SurfaceCard elevation={2} padding="md">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <BarChart3 className="h-5 w-5 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 className="text-lg font-bold text-[var(--ao-ink)]">{copy.title}</h2>
              <StatusPill tone="success" label={copy.zeroFeeBadge} />
            </div>
            <p className="mt-1 text-sm text-[var(--ao-ink-soft)]">{copy.subtitle}</p>
          </div>
          <Button
            variant="secondary"
            leftIcon={<RefreshCw className="h-4 w-4" />}
            onClick={() => void loadReports(null, false)}
            loading={loading}
          >
            {copy.refresh}
          </Button>
        </div>

        <div
          className="mt-4 flex flex-wrap gap-2 border-b border-[var(--ao-border)] pb-3"
          role="tablist"
          aria-label={copy.title}
        >
          {DESTINATIONS.map((dest) => (
            <button
              key={dest}
              type="button"
              role="tab"
              aria-selected={activeTab === dest}
              onClick={() => setActiveTab(dest)}
              className={`ao-focus min-h-11 px-4 py-2 text-sm font-semibold rounded-[var(--ao-radius-md)] border transition-colors ${
                activeTab === dest
                  ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                  : 'bg-[var(--ao-surface)] text-[var(--ao-ink)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
              }`}
            >
              {copy.tabs[dest]}
            </button>
          ))}
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="mt-4 flex items-center gap-2 rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-4 py-3 text-sm font-medium text-[var(--ao-danger-fg)]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        {statusMsg && (
          <div
            role="status"
            className="mt-4 flex items-center gap-2 rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] px-4 py-3 text-sm font-medium text-[var(--ao-success-fg)]"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{statusMsg}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleCreateExport(e)} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block">
            <span className="text-xs font-semibold text-[var(--ao-ink-soft)]">{copy.termRefLabel}</span>
            <input
              type="text"
              required
              minLength={3}
              maxLength={64}
              value={termRef}
              onChange={(e) => setTermRef(e.target.value)}
              className="ao-focus mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-xs font-semibold text-[var(--ao-ink-soft)]">{copy.shaLabel}</span>
            <input
              type="text"
              required
              pattern="[0-9a-fA-F]{64}"
              value={evidenceSha256}
              onChange={(e) => setEvidenceSha256(e.target.value)}
              className="ao-focus mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 font-mono text-xs text-[var(--ao-ink)]"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-xs font-semibold text-[var(--ao-ink-soft)]">{copy.noteLabel}</span>
            <input
              type="text"
              required
              minLength={3}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="ao-focus mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
            />
          </label>
          <div className="flex items-end justify-end">
            <Button type="submit" loading={saving} disabled={user.role !== 'ADMIN'}>
              {saving ? copy.exporting : copy.exportBtn}
            </Button>
          </div>
        </form>
      </SurfaceCard>

      <SurfaceCard elevation={1} padding="md">
        <div className="mb-3 flex items-center justify-between text-xs font-semibold text-[var(--ao-muted)]">
          <span>{copy.tabs[activeTab]}</span>
          <span className="ao-tabular">{countLabel}</span>
        </div>
        {items.length === 0 ? (
          <div className="py-8 text-center text-sm text-[var(--ao-muted)]">{copy.empty}</div>
        ) : (
          <ul className="divide-y divide-[var(--ao-border)]">
            {items.map((item) => (
              <li key={item.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <FileSpreadsheet className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
                    <span className="text-sm font-bold text-[var(--ao-ink)]">{item.termRef}</span>
                    <StatusPill tone="brass" label={item.termKind} showDot={false} />
                  </div>
                  <p className="text-sm text-[var(--ao-ink-soft)]">{item.reason}</p>
                  <p className="text-xs text-[var(--ao-muted)] ao-tabular">
                    SHA-256 {item.evidenceSha256.slice(0, 16)}… · {new Date(item.createdAt).toLocaleString()}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
        {nextCursor && (
          <div className="mt-4 flex justify-center">
            <Button variant="secondary" onClick={() => void loadReports(nextCursor, true)}>
              {copy.loadMore}
            </Button>
          </div>
        )}
      </SurfaceCard>
    </section>
  );
}

export default V4AdminReportingPanel;
