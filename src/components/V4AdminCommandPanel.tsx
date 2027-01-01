/**
 * AtithiOps V15.05 — V4 Admin Command Panel
 * Destinations: admin.command.city-board, admin.command.sla-timers,
 *               admin.command.broadcasts, admin.command.handover
 * Light Mode --ao-* tokens only · Zero browser storage · Cookie+CSRF auth
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Radio, RefreshCw, Search } from 'lucide-react';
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
  'admin.command.city-board',
  'admin.command.sla-timers',
  'admin.command.broadcasts',
  'admin.command.handover',
] as const;

type AdminCommandDestination = (typeof DESTINATIONS)[number];

const EVENT_KIND_BY_DEST: Record<
  AdminCommandDestination,
  'ADMIN_CITY_SNAPSHOT' | 'ADMIN_SLA_WATCH' | 'ADMIN_BROADCAST_POSTED' | 'ADMIN_SHIFT_HANDOVER'
> = {
  'admin.command.city-board': 'ADMIN_CITY_SNAPSHOT',
  'admin.command.sla-timers': 'ADMIN_SLA_WATCH',
  'admin.command.broadcasts': 'ADMIN_BROADCAST_POSTED',
  'admin.command.handover': 'ADMIN_SHIFT_HANDOVER',
};

const accessItemSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  propertyId: z.nullable(z.string()),
  destinationId: z.string(),
  eventKind: z.string(),
  subjectRef: z.string(),
  zoneCode: z.nullable(z.string()),
  actorUserId: z.string(),
  reason: z.string(),
  metadataDigest: z.string(),
  createdAt: z.string(),
});

const listResponseSchema = z.object({
  ok: z.literal(true),
  items: z.array(accessItemSchema),
  nextCursor: z.nullable(z.string()),
});

type AccessItem = z.infer<typeof accessItemSchema>;

interface CopyPack {
  title: string;
  subtitle: string;
  refresh: string;
  filterPlaceholder: string;
  subjectLabel: string;
  zoneLabel: string;
  noteLabel: string;
  submit: string;
  submitting: string;
  loadMore: string;
  empty: string;
  dbUnavailable: string;
  forbidden: string;
  createdMsg: string;
  tabs: Record<AdminCommandDestination, string>;
}

const COPY: Record<SupportedLang, CopyPack> = {
  en: {
    title: 'Admin Command Operations',
    subtitle: 'City staffing readiness, dispatch SLA watchlists, targeted notices, and desk handovers.',
    refresh: 'Refresh feed',
    filterPlaceholder: 'Filter by masked code or note…',
    subjectLabel: 'Masked Code / City Ref',
    zoneLabel: 'Coarse Zone (optional)',
    noteLabel: 'Operational Entry Note (no raw PII)',
    submit: 'Append Command Entry',
    submitting: 'Saving…',
    loadMore: 'Load older entries',
    empty: 'No operational command entries recorded for this view yet.',
    dbUnavailable: 'Persistence offline (503 DB_UNAVAILABLE). Read-only retry only.',
    forbidden: 'Admin surface role required to view or append command logs.',
    createdMsg: 'Command event sealed to append-only ledger.',
    tabs: {
      'admin.command.city-board': 'City Pulse',
      'admin.command.sla-timers': 'SLA Watchlist',
      'admin.command.broadcasts': 'Broadcasts',
      'admin.command.handover': 'Shift Handover',
    },
  },
  te: {
    title: 'అడ్మిన్ కమాండ్ ఆపరేషన్స్',
    subtitle: 'నగర స్థాయి స్టాఫింగ్, SLA టైమర్లు, ప్రకటనలు మరియు షిఫ్ట్ హ్యాండోవర్ లాగ్‌లు.',
    refresh: 'రిఫ్రెష్',
    filterPlaceholder: 'కోడ్ లేదా నోట్ ద్వారా ఫిల్టర్ చేయండి…',
    subjectLabel: 'మాస్క్డ్ కోడ్ / నగర రిఫరెన్స్',
    zoneLabel: 'జోన్ కోడ్ (ఐచ్ఛికం)',
    noteLabel: 'ఆపరేషనల్ నోట్ (వ్యక్తిగత వివరాలు వద్దు)',
    submit: 'కమాండ్ ఎంట్రీ సేవ్ చేయండి',
    submitting: 'సేవ్ అవుతోంది…',
    loadMore: 'మరిన్ని చూడండి',
    empty: 'ఈ విభాగంలో ఇంకా కమాండ్ నమోదులు లేవు.',
    dbUnavailable: 'డేటాబేస్ అందుబాటులో లేదు (503 DB_UNAVAILABLE).',
    forbidden: 'ఈ విభాగాన్ని చూడటానికి అడ్మిన్ అనుమతి అవసరం.',
    createdMsg: 'కమాండ్ ఎంట్రీ భద్రపరచబడింది.',
    tabs: {
      'admin.command.city-board': 'సిటీ పల్స్',
      'admin.command.sla-timers': 'SLA వాచ్‌లిస్ట్',
      'admin.command.broadcasts': 'ప్రకటనలు',
      'admin.command.handover': 'హ్యాండోవర్ లాగ్',
    },
  },
  hi: {
    title: 'एडमिन कमांड ऑपरेशंस',
    subtitle: 'शहरवार स्टाफिंग तैयारी, SLA वॉचलिस्ट, प्रसारण सूचनाएं और शिफ्ट हैंडओवर।',
    refresh: 'रीफ़्रेश करें',
    filterPlaceholder: 'मास्क कोड या नोट से फ़िल्टर करें…',
    subjectLabel: 'मास्क कोड / शहर संदर्भ',
    zoneLabel: 'ज़ोन कोड (वैकल्पिक)',
    noteLabel: 'परिचालन नोट (कोई व्यक्तिगत डेटा नहीं)',
    submit: 'कमांड प्रविष्टि दर्ज करें',
    submitting: 'सहेजा जा रहा है…',
    loadMore: 'पुरानी प्रविष्टियां लोड करें',
    empty: 'इस दृश्य के लिए अभी कोई कमांड प्रविष्टि नहीं है।',
    dbUnavailable: 'डेटाबेस उपलब्ध नहीं है (503 DB_UNAVAILABLE)।',
    forbidden: 'इस अनुभाग के लिए एडमिन भूमिका आवश्यक है।',
    createdMsg: 'कमांड प्रविष्टि अपरिवर्तनीय बही में दर्ज हुई।',
    tabs: {
      'admin.command.city-board': 'सिटी पल्स',
      'admin.command.sla-timers': 'SLA वॉचलिस्ट',
      'admin.command.broadcasts': 'प्रसारण',
      'admin.command.handover': 'शिफ्ट हैंडओवर',
    },
  },
};

export interface V4AdminCommandPanelProps {
  user: ClientSessionUser;
  onSessionExpired?: (msg: string) => void;
  activeDestinationId?: string;
}

export function V4AdminCommandPanel({
  user,
  onSessionExpired,
  activeDestinationId,
}: V4AdminCommandPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang];

  const initialTab: AdminCommandDestination = DESTINATIONS.includes(
    activeDestinationId as AdminCommandDestination
  )
    ? (activeDestinationId as AdminCommandDestination)
    : 'admin.command.city-board';

  const [activeTab, setActiveTab] = useState<AdminCommandDestination>(initialTab);
  const [items, setItems] = useState<AccessItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState('');

  const [subjectRef, setSubjectRef] = useState('CITY_HYD_01');
  const [zoneCode, setZoneCode] = useState('HYD_CENTRAL');
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (DESTINATIONS.includes(activeDestinationId as AdminCommandDestination)) {
      setActiveTab(activeDestinationId as AdminCommandDestination);
    }
  }, [activeDestinationId]);

  const fetchList = useCallback(
    async (cursorVal: string | null, append: boolean) => {
      if (user.role !== 'ADMIN') {
        setErrorMsg(copy.forbidden);
        return;
      }
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setErrorMsg(null);
      try {
        const qs = new URLSearchParams({ destinationId: activeTab, limit: '25' });
        if (cursorVal) qs.set('cursor', cursorVal);
        const res = await fetch(`/api/v1/final-ops/admin/command?${qs.toString()}`, {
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
          setErrorMsg(
            res.status === 503 ? copy.dbUnavailable : String(payload?.error ?? `Request failed (${code})`)
          );
          return;
        }
        const parsed = listResponseSchema.safeParse(payload);
        if (!parsed.success) {
          setErrorMsg('Unexpected command response shape');
          return;
        }
        setItems((prev) => (append ? [...prev, ...parsed.data.items] : parsed.data.items));
        setNextCursor(parsed.data.nextCursor);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : copy.dbUnavailable);
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [activeTab, copy.dbUnavailable, copy.forbidden, onSessionExpired, user.role]
  );

  useEffect(() => {
    void fetchList(null, false);
  }, [fetchList, user.sub, user.tenantId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim() || !subjectRef.trim()) return;
    setSaving(true);
    setErrorMsg(null);
    setBannerMsg(null);
    try {
      const res = await fetch('/api/v1/final-ops/admin/command/events', {
        method: 'POST',
        credentials: 'include',
        headers: buildCookieRequestHeaders({ method: 'POST', hasJsonBody: true }),
        body: JSON.stringify({
          destinationId: activeTab,
          eventKind: EVENT_KIND_BY_DEST[activeTab],
          subjectRef: subjectRef.trim(),
          zoneCode: zoneCode.trim() || null,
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
      setBannerMsg(copy.createdMsg);
      await fetchList(null, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : copy.dbUnavailable);
    } finally {
      setSaving(false);
    }
  };

  const visibleItems = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.subjectRef.toLowerCase().includes(q) ||
        item.reason.toLowerCase().includes(q) ||
        (item.zoneCode ?? '').toLowerCase().includes(q)
    );
  }, [filterQuery, items]);

  return (
    <section
      className="space-y-4"
      data-testid="v4-admin-command-panel"
      aria-label={copy.title}
    >
      <SurfaceCard elevation={2} padding="md">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Radio className="h-5 w-5 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 className="text-lg font-bold text-[var(--ao-ink)]">{copy.title}</h2>
            </div>
            <p className="mt-1 text-sm text-[var(--ao-ink-soft)]">{copy.subtitle}</p>
          </div>
          <Button
            variant="secondary"
            leftIcon={<RefreshCw className="h-4 w-4" />}
            onClick={() => void fetchList(null, false)}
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
          {DESTINATIONS.map((dest) => {
            const active = activeTab === dest;
            return (
              <button
                key={dest}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(dest)}
                className={`ao-focus min-h-11 px-4 py-2 text-sm font-semibold rounded-[var(--ao-radius-md)] border transition-colors ${
                  active
                    ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                    : 'bg-[var(--ao-surface)] text-[var(--ao-ink)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
                }`}
              >
                {copy.tabs[dest]}
              </button>
            );
          })}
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

        {bannerMsg && (
          <div
            role="status"
            className="mt-4 flex items-center gap-2 rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] px-4 py-3 text-sm font-medium text-[var(--ao-success-fg)]"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{bannerMsg}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
          <label className="block">
            <span className="text-xs font-semibold text-[var(--ao-ink-soft)]">{copy.subjectLabel}</span>
            <input
              type="text"
              required
              minLength={3}
              maxLength={64}
              value={subjectRef}
              onChange={(e) => setSubjectRef(e.target.value)}
              className="ao-focus mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
            />
          </label>
          <label className="block">
            <span className="text-xs font-semibold text-[var(--ao-ink-soft)]">{copy.zoneLabel}</span>
            <input
              type="text"
              maxLength={32}
              value={zoneCode}
              onChange={(e) => setZoneCode(e.target.value)}
              className="ao-focus mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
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
          <div className="sm:col-span-4 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ao-muted)]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                placeholder={copy.filterPlaceholder}
                aria-label={copy.filterPlaceholder}
                className="ao-focus w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-tonal-soft)] pl-9 pr-3 text-sm text-[var(--ao-ink)]"
              />
            </div>
            <Button type="submit" loading={saving} disabled={user.role !== 'ADMIN'}>
              {saving ? copy.submitting : copy.submit}
            </Button>
          </div>
        </form>
      </SurfaceCard>

      <SurfaceCard elevation={1} padding="md">
        {loading && items.length === 0 ? (
          <div className="py-8 text-center text-sm text-[var(--ao-muted)]">{copy.refresh}…</div>
        ) : visibleItems.length === 0 ? (
          <div className="py-8 text-center text-sm text-[var(--ao-muted)]">{copy.empty}</div>
        ) : (
          <ul className="divide-y divide-[var(--ao-border)]">
            {visibleItems.map((item) => (
              <li key={item.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-[var(--ao-ink)]">{item.subjectRef}</span>
                    <StatusPill tone="petrol" label={item.eventKind} showDot={false} />
                  </div>
                  <p className="text-sm text-[var(--ao-ink-soft)]">{item.reason}</p>
                  <p className="text-xs text-[var(--ao-muted)] ao-tabular">
                    {item.zoneCode ? `${item.zoneCode} · ` : ''}
                    {item.metadataDigest.slice(0, 12)} · {new Date(item.createdAt).toLocaleString()}
                  </p>
                </div>
                <Activity className="h-4 w-4 text-[var(--ao-petrol)] shrink-0 mt-1" aria-hidden="true" />
              </li>
            ))}
          </ul>
        )}
        {nextCursor && (
          <div className="mt-4 flex justify-center">
            <Button
              variant="secondary"
              loading={loadingMore}
              onClick={() => void fetchList(nextCursor, true)}
            >
              {copy.loadMore}
            </Button>
          </div>
        )}
      </SurfaceCard>
    </section>
  );
}

export default V4AdminCommandPanel;
