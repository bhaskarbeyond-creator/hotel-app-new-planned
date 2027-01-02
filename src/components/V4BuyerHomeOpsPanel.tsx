/**
 * AtithiOps V15.05 — V4 Buyer Home Ops Panel
 * Destinations: buyer.home.today-shifts, buyer.home.alerts,
 *               buyer.home.quick-rebook, buyer.home.shift-feed, buyer.home.contacts
 * Light Mode --ao-* tokens only · Zero browser storage · Own-property scoped
 */

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, BellRing, Building2, CheckCircle2, RefreshCw } from 'lucide-react';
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
  'buyer.home.today-shifts',
  'buyer.home.alerts',
  'buyer.home.quick-rebook',
  'buyer.home.shift-feed',
  'buyer.home.contacts',
] as const;

type BuyerHomeDest = (typeof DESTINATIONS)[number];

const itemSchema = z.object({
  id: z.string(),
  propertyId: z.nullable(z.string()),
  destinationId: z.string(),
  eventKind: z.optional(z.string()),
  termKind: z.optional(z.string()),
  subjectRef: z.optional(z.string()),
  termRef: z.optional(z.string()),
  zoneCode: z.optional(z.nullable(z.string())),
  reason: z.string(),
  createdAt: z.string(),
});

const listSchema = z.object({
  ok: z.literal(true),
  propertyId: z.nullable(z.string()),
  items: z.array(itemSchema),
  nextCursor: z.nullable(z.string()),
});

type HomeItem = z.infer<typeof itemSchema>;

const COPY: Record<
  SupportedLang,
  {
    title: string;
    subtitle: string;
    refresh: string;
    refLabel: string;
    zoneLabel: string;
    noteLabel: string;
    submitBtn: string;
    loadMore: string;
    empty: string;
    dbUnavailable: string;
    forbidden: string;
    tabs: Record<BuyerHomeDest, string>;
  }
> = {
  en: {
    title: 'Hotel Command & Daily Operations',
    subtitle: 'Today’s shift roster, shortfall alerts, quick rebook triggers, activity timeline, and duty manager contacts.',
    refresh: 'Refresh property feed',
    refLabel: 'Shift / Escalation Code',
    zoneLabel: 'Hall / Zone Code',
    noteLabel: 'Property Ops Note (no raw worker PII)',
    submitBtn: 'Log Property Event',
    loadMore: 'Load older events',
    empty: 'No property feed updates recorded yet.',
    dbUnavailable: 'Persistence offline (503 DB_UNAVAILABLE).',
    forbidden: 'Buyer or Admin role with assigned property scope required.',
    tabs: {
      'buyer.home.today-shifts': 'Today’s Shifts',
      'buyer.home.alerts': 'Property Alerts',
      'buyer.home.quick-rebook': 'Quick Rebook',
      'buyer.home.shift-feed': 'Activity Timeline',
      'buyer.home.contacts': 'Duty Contacts',
    },
  },
  te: {
    title: 'హోటల్ కమాండ్ & రోజువారీ కార్యకలాపాలు',
    subtitle: 'నేటి షిఫ్ట్ రోస్టర్, హెచ్చరికలు, క్విక్ రీబుక్, టైమ్‌లైన్ మరియు డ్యూటీ మేనేజర్ వివరాలు.',
    refresh: 'రిఫ్రెష్',
    refLabel: 'షిఫ్ట్ / కాంటాక్ట్ కోడ్',
    zoneLabel: 'హాల్ / జోన్ కోడ్',
    noteLabel: 'ఆపరేషన్స్ నోట్ (వ్యక్తిగత వివరాలు వద్దు)',
    submitBtn: 'ఈవెంట్ నమోదు చేయండి',
    loadMore: 'మరిన్ని చూడండి',
    empty: 'ప్రాపర్టీ ఫీడ్ అప్‌డేట్‌లు ఇంకా లేవు.',
    dbUnavailable: 'డేటాబేస్ అందుబాటులో లేదు (503 DB_UNAVAILABLE).',
    forbidden: 'ఆమోదించబడిన ప్రాపర్టీ పరిధి అవసరం.',
    tabs: {
      'buyer.home.today-shifts': 'నేటి షిఫ్ట్‌లు',
      'buyer.home.alerts': 'హెచ్చరికలు',
      'buyer.home.quick-rebook': 'క్విక్ రీబుక్',
      'buyer.home.shift-feed': 'టైమ్‌లైన్',
      'buyer.home.contacts': 'డ్యూటీ కాంటాక్ట్స్',
    },
  },
  hi: {
    title: 'होटल कमांड एवं दैनिक संचालन',
    subtitle: 'आज की शिफ्ट रोस्टर, अलर्ट, क्विक रीबुक, गतिविधि टाइमलाइन और ड्यूटी मैनेजर संपर्क।',
    refresh: 'रीफ़्रेश करें',
    refLabel: 'शिफ्ट / संपर्क कोड',
    zoneLabel: 'हॉल / ज़ोन कोड',
    noteLabel: 'संचालन नोट (कोई व्यक्तिगत डेटा नहीं)',
    submitBtn: 'इवेंट दर्ज करें',
    loadMore: 'पुरानी प्रविष्टियां लोड करें',
    empty: 'इस प्रॉपर्टी के लिए अभी कोई गतिविधि दर्ज नहीं है।',
    dbUnavailable: 'डेटाबेस उपलब्ध नहीं है (503 DB_UNAVAILABLE)।',
    forbidden: 'मान्य प्रॉपर्टी दायरे के साथ बायर या एडमिन भूमिका आवश्यक है।',
    tabs: {
      'buyer.home.today-shifts': 'आज की शिफ्टें',
      'buyer.home.alerts': 'प्रॉपर्टी अलर्ट',
      'buyer.home.quick-rebook': 'क्विक रीबुक',
      'buyer.home.shift-feed': 'टाइमलाइन',
      'buyer.home.contacts': 'ड्यूटी संपर्क',
    },
  },
};

export interface V4BuyerHomeOpsPanelProps {
  user: ClientSessionUser;
  onSessionExpired?: (msg: string) => void;
  activeDestinationId?: string;
  allowedTabs?: readonly BuyerHomeDest[];
  propertyId?: string | null;
}

export function V4BuyerHomeOpsPanel({
  user,
  onSessionExpired,
  activeDestinationId,
  allowedTabs = DESTINATIONS,
  propertyId,
}: V4BuyerHomeOpsPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang];
  const effectivePropertyId = propertyId ?? user.propertyId ?? null;

  const [activeTab, setActiveTab] = useState<BuyerHomeDest>(() =>
    allowedTabs.includes(activeDestinationId as BuyerHomeDest)
      ? (activeDestinationId as BuyerHomeDest)
      : allowedTabs[0] ?? 'buyer.home.today-shifts'
  );
  const [items, setItems] = useState<HomeItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [refCode, setRefCode] = useState('SHIFT_BALLROOM_01');
  const [zoneCode, setZoneCode] = useState('BALLROOM_A');
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (allowedTabs.includes(activeDestinationId as BuyerHomeDest)) {
      setActiveTab(activeDestinationId as BuyerHomeDest);
    }
  }, [activeDestinationId, allowedTabs]);

  const loadFeed = useCallback(
    async (cursorVal: string | null, append: boolean) => {
      if (user.role !== 'BUYER' && user.role !== 'ADMIN') {
        setErrorMsg(copy.forbidden);
        return;
      }
      setLoading(true);
      setErrorMsg(null);
      try {
        const qs = new URLSearchParams({ destinationId: activeTab, limit: '25' });
        if (effectivePropertyId) qs.set('propertyId', effectivePropertyId);
        if (cursorVal) qs.set('cursor', cursorVal);
        const res = await fetch(`/api/v1/final-ops/buyer/home?${qs.toString()}`, {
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
          setErrorMsg('Invalid home feed response');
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
    [activeTab, copy.dbUnavailable, copy.forbidden, effectivePropertyId, onSessionExpired, user.role]
  );

  useEffect(() => {
    void loadFeed(null, false);
  }, [loadFeed, user.sub, user.tenantId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) return;
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const eventKind =
        activeTab === 'buyer.home.contacts' ? 'DUTY_CONTACT_UPDATED' : 'SHIFT_TIMELINE_NOTE';
      const res = await fetch('/api/v1/final-ops/buyer/access-events', {
        method: 'POST',
        credentials: 'include',
        headers: buildCookieRequestHeaders({ method: 'POST', hasJsonBody: true }),
        body: JSON.stringify({
          destinationId: activeTab,
          eventKind,
          propertyId: effectivePropertyId,
          subjectRef: refCode.trim(),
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
      setStatusMsg('Property operations entry recorded.');
      await loadFeed(null, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : copy.dbUnavailable);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-4" data-testid="v4-buyer-home-panel" aria-label={copy.title}>
      <SurfaceCard elevation={2} padding="md">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 className="text-lg font-bold text-[var(--ao-ink)]">{copy.title}</h2>
            </div>
            <p className="mt-1 text-sm text-[var(--ao-ink-soft)]">{copy.subtitle}</p>
          </div>
          <Button
            variant="secondary"
            leftIcon={<RefreshCw className="h-4 w-4" />}
            onClick={() => void loadFeed(null, false)}
            loading={loading}
          >
            {copy.refresh}
          </Button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2 border-b border-[var(--ao-border)] pb-3" role="tablist">
          {allowedTabs.map((dest) => (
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

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block">
            <span className="text-xs font-semibold text-[var(--ao-ink-soft)]">{copy.refLabel}</span>
            <input
              type="text"
              required
              value={refCode}
              onChange={(e) => setRefCode(e.target.value)}
              className="ao-focus mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
            />
          </label>
          <label className="block">
            <span className="text-xs font-semibold text-[var(--ao-ink-soft)]">{copy.zoneLabel}</span>
            <input
              type="text"
              value={zoneCode}
              onChange={(e) => setZoneCode(e.target.value)}
              className="ao-focus mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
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
              {copy.submitBtn}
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
              <li key={item.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <BellRing className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
                    <span className="text-sm font-bold text-[var(--ao-ink)]">
                      {item.subjectRef ?? item.termRef ?? item.destinationId}
                    </span>
                    <StatusPill tone="petrol" label={item.eventKind ?? item.termKind ?? 'EVENT'} showDot={false} />
                  </div>
                  <p className="text-sm text-[var(--ao-ink-soft)]">{item.reason}</p>
                  <p className="text-xs text-[var(--ao-muted)] ao-tabular">
                    {item.zoneCode ? `${item.zoneCode} · ` : ''}
                    {new Date(item.createdAt).toLocaleString()}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
        {nextCursor && (
          <div className="mt-4 flex justify-center">
            <Button variant="secondary" onClick={() => void loadFeed(nextCursor, true)}>
              {copy.loadMore}
            </Button>
          </div>
        )}
      </SurfaceCard>
    </section>
  );
}

export default V4BuyerHomeOpsPanel;
