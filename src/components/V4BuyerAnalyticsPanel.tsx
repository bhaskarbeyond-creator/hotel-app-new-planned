/**
 * AtithiOps V15.05 — V4 Buyer Analytics Panel
 * Destinations: buyer.analytics.spend, buyer.analytics.role-mix, buyer.analytics.overtime,
 *               buyer.analytics.fill-speed, buyer.analytics.exports
 * Light Mode --ao-* tokens only · Zero browser storage · Own-property scoped
 */

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, PieChart, RefreshCw } from 'lucide-react';
import * as z from 'zod/mini';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  type ClientSessionUser,
} from '../domain/productApiClient';
import { useI18n, type SupportedLang } from '../i18n';
import { Button, StatusPill, SurfaceCard } from '../ui';
import { parseStrictPaiseInput } from '../domain/strictPaiseInput';

const DESTINATIONS = [
  'buyer.analytics.spend',
  'buyer.analytics.role-mix',
  'buyer.analytics.overtime',
  'buyer.analytics.fill-speed',
  'buyer.analytics.exports',
] as const;

type AnalyticsDest = (typeof DESTINATIONS)[number];

const itemSchema = z.object({
  id: z.string(),
  destinationId: z.string(),
  termKind: z.string(),
  amountPaise: z.nullable(z.number()),
  zeroWorkerFeeLocked: z.literal(true),
  termRef: z.string(),
  evidenceSha256: z.string(),
  reason: z.string(),
  createdAt: z.string(),
});

const listSchema = z.object({
  ok: z.literal(true),
  items: z.array(itemSchema),
  nextCursor: z.nullable(z.string()),
});

type AnalyticsTerm = z.infer<typeof itemSchema>;

const COPY: Record<
  SupportedLang,
  {
    title: string;
    subtitle: string;
    refresh: string;
    refLabel: string;
    amountLabel: string;
    noteLabel: string;
    saveBtn: string;
    loadMore: string;
    empty: string;
    dbUnavailable: string;
    zeroFeeBadge: string;
    tabs: Record<AnalyticsDest, string>;
  }
> = {
  en: {
    title: 'Spend, Role Mix & Reconciliation Analytics',
    subtitle: 'Budget vs actual spend, steward/chef/host mix, overtime drivers, fill-speed trends, and Finance CSV digests.',
    refresh: 'Refresh analytics',
    refLabel: 'Analytics Snapshot Code',
    amountLabel: 'Period Outlay (Paise)',
    noteLabel: 'Reconciliation Note',
    saveBtn: 'Record Analytics Snapshot',
    loadMore: 'Load older snapshots',
    empty: 'No reconciliation or spend analytics records found.',
    dbUnavailable: 'Persistence offline (503 DB_UNAVAILABLE).',
    zeroFeeBadge: 'Rs. 0 worker fee locked',
    tabs: {
      'buyer.analytics.spend': 'Spend Dashboard',
      'buyer.analytics.role-mix': 'Role Mix',
      'buyer.analytics.overtime': 'Overtime',
      'buyer.analytics.fill-speed': 'Fill Speed',
      'buyer.analytics.exports': 'Finance Exports',
    },
  },
  te: {
    title: 'ఖర్చు, రోల్ మిక్స్ & రీకన్సిలియేషన్ అనలిటిక్స్',
    subtitle: 'బడ్జెట్ వర్సెస్ వాస్తవ ఖర్చు, పాత్రల వారీ డిమాండ్, ఓవర్‌టైమ్ మరియు ఫైనాన్స్ ఎక్స్‌పోర్ట్‌లు.',
    refresh: 'రిఫ్రెష్',
    refLabel: 'అనలిటిక్స్ కోడ్',
    amountLabel: 'మొత్తం వ్యయం (పైసలు)',
    noteLabel: 'సారాంశ నోట్',
    saveBtn: 'స్నాప్‌షాట్ సేవ్ చేయండి',
    loadMore: 'మరిన్ని లోడ్ చేయండి',
    empty: 'అనలిటిక్స్ రికార్డులు ఇంకా లేవు.',
    dbUnavailable: 'డేటాబేస్ అందుబాటులో లేదు (503 DB_UNAVAILABLE).',
    zeroFeeBadge: 'కార్మిక రుసుము రూ. 0',
    tabs: {
      'buyer.analytics.spend': 'ఖర్చులు',
      'buyer.analytics.role-mix': 'రోల్ మిక్స్',
      'buyer.analytics.overtime': 'ఓవర్‌టైమ్',
      'buyer.analytics.fill-speed': 'ఫిల్ వేగం',
      'buyer.analytics.exports': 'ఫైనాన్స్ ఎక్స్‌పోర్ట్‌లు',
    },
  },
  hi: {
    title: 'व्यय, भूमिका मिश्रण एवं मिलान विश्लेषण',
    subtitle: 'बजट बनाम वास्तविक व्यय, भूमिकावार मांग, ओवरटाइम रुझान और वित्त एक्सपोर्ट।',
    refresh: 'रीफ़्रेश करें',
    refLabel: 'विश्लेषण संदर्भ कोड',
    amountLabel: 'व्यय राशि (पैसे)',
    noteLabel: 'मिलान विवरण नोट',
    saveBtn: 'विश्लेषण स्नैपशॉट दर्ज करें',
    loadMore: 'और लोड करें',
    empty: 'कोई व्यय या विश्लेषण रिकॉर्ड नहीं मिला।',
    dbUnavailable: 'डेटाबेस उपलब्ध नहीं है (503 DB_UNAVAILABLE)।',
    zeroFeeBadge: 'शून्य श्रमिक शुल्क लॉक',
    tabs: {
      'buyer.analytics.spend': 'व्यय डैशबोर्ड',
      'buyer.analytics.role-mix': 'भूमिका मिश्रण',
      'buyer.analytics.overtime': 'ओवरटाइम',
      'buyer.analytics.fill-speed': 'फिल गति',
      'buyer.analytics.exports': 'वित्त एक्सपोर्ट',
    },
  },
};

export interface V4BuyerAnalyticsPanelProps {
  user: ClientSessionUser;
  onSessionExpired?: (msg: string) => void;
  activeDestinationId?: string;
  propertyId?: string | null;
}

export function V4BuyerAnalyticsPanel({
  user,
  onSessionExpired,
  activeDestinationId,
  propertyId,
}: V4BuyerAnalyticsPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang];
  const effectivePropertyId = propertyId ?? user.propertyId ?? null;

  const [activeTab, setActiveTab] = useState<AnalyticsDest>(() =>
    DESTINATIONS.includes(activeDestinationId as AnalyticsDest)
      ? (activeDestinationId as AnalyticsDest)
      : 'buyer.analytics.spend'
  );
  const [items, setItems] = useState<AnalyticsTerm[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [termRef, setTermRef] = useState('FIN_RECON_JUNE');
  const [amountPaise, setAmountPaise] = useState('240000');
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (DESTINATIONS.includes(activeDestinationId as AnalyticsDest)) {
      setActiveTab(activeDestinationId as AnalyticsDest);
    }
  }, [activeDestinationId]);

  const loadAnalytics = useCallback(
    async (cursorVal: string | null, append: boolean) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const qs = new URLSearchParams({ destinationId: activeTab, limit: '25' });
        if (effectivePropertyId) qs.set('propertyId', effectivePropertyId);
        if (cursorVal) qs.set('cursor', cursorVal);
        const res = await fetch(`/api/v1/final-ops/buyer/analytics?${qs.toString()}`, {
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
          setErrorMsg('Invalid analytics response');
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
    [activeTab, copy.dbUnavailable, effectivePropertyId, onSessionExpired]
  );

  useEffect(() => {
    void loadAnalytics(null, false);
  }, [loadAnalytics, user.sub, user.tenantId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) return;
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const parsedAmt = parseStrictPaiseInput(amountPaise) ?? Number.NaN;
      const res = await fetch('/api/v1/final-ops/buyer/commercial-terms', {
        method: 'POST',
        credentials: 'include',
        headers: buildCookieRequestHeaders({ method: 'POST', hasJsonBody: true }),
        body: JSON.stringify({
          destinationId: activeTab,
          termKind: 'REPORT_EXPORT_LOGGED',
          propertyId: effectivePropertyId,
          termRef: termRef.trim(),
          amountPaise: Number.isFinite(parsedAmt) && parsedAmt >= 0 ? parsedAmt : null,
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
      setStatusMsg('Analytics export snapshot saved.');
      await loadAnalytics(null, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : copy.dbUnavailable);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-4" data-testid="v4-buyer-analytics-panel" aria-label={copy.title}>
      <SurfaceCard elevation={2} padding="md">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <PieChart className="h-5 w-5 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 className="text-lg font-bold text-[var(--ao-ink)]">{copy.title}</h2>
              <StatusPill tone="success" label={copy.zeroFeeBadge} />
            </div>
            <p className="mt-1 text-sm text-[var(--ao-ink-soft)]">{copy.subtitle}</p>
          </div>
          <Button
            variant="secondary"
            leftIcon={<RefreshCw className="h-4 w-4" />}
            onClick={() => void loadAnalytics(null, false)}
            loading={loading}
          >
            {copy.refresh}
          </Button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2 border-b border-[var(--ao-border)] pb-3" role="tablist">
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

        <form onSubmit={(e) => void handleSave(e)} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block">
            <span className="text-xs font-semibold text-[var(--ao-ink-soft)]">{copy.refLabel}</span>
            <input
              type="text"
              required
              value={termRef}
              onChange={(e) => setTermRef(e.target.value)}
              className="ao-focus mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
            />
          </label>
          <label className="block">
            <span className="text-xs font-semibold text-[var(--ao-ink-soft)]">{copy.amountLabel}</span>
            <input
              type="number"
              min={0}
              value={amountPaise}
              onChange={(e) => setAmountPaise(e.target.value)}
              className="ao-focus mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)] ao-tabular"
            />
          </label>
          <label className="block">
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
          <div className="sm:col-span-3 flex justify-end">
            <Button type="submit" loading={saving}>
              {copy.saveBtn}
            </Button>
          </div>
        </form>
      </SurfaceCard>

      <SurfaceCard elevation={1} padding="md">
        {items.length === 0 ? (
          <div className="py-8 text-center text-sm text-[var(--ao-muted)]">{copy.empty}</div>
        ) : (
          <ul className="divide-y divide-[var(--ao-border)]">
            {items.map((item) => (
              <li key={item.id} className="py-3 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-[var(--ao-ink)]">{item.termRef}</span>
                  <StatusPill tone="brass" label={item.termKind} showDot={false} />
                </div>
                <p className="text-sm text-[var(--ao-ink-soft)]">{item.reason}</p>
                <p className="text-xs text-[var(--ao-muted)] ao-tabular">
                  {item.amountPaise !== null ? `INR ${(item.amountPaise / 100).toFixed(2)} · ` : ''}
                  {item.evidenceSha256.slice(0, 12)} · {new Date(item.createdAt).toLocaleString()}
                </p>
              </li>
            ))}
          </ul>
        )}
        {nextCursor && (
          <div className="mt-4 flex justify-center">
            <Button variant="secondary" onClick={() => void loadAnalytics(nextCursor, true)}>
              {copy.loadMore}
            </Button>
          </div>
        )}
      </SurfaceCard>
    </section>
  );
}

export default V4BuyerAnalyticsPanel;
