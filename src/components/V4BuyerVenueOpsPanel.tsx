/**
 * AtithiOps V15.05 — V4 Buyer Venue Ops Panel
 * Destinations: buyer.venues.map, buyer.venues.zones, buyer.venues.check-in-rules,
 *               buyer.venues.walkthrough, buyer.venues.multi-property, buyer.venues.assets
 * Light Mode --ao-* tokens only · Zero browser storage · Own-property scoped
 */

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, MapPin, RefreshCw } from 'lucide-react';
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
  'buyer.venues.map',
  'buyer.venues.zones',
  'buyer.venues.check-in-rules',
  'buyer.venues.walkthrough',
  'buyer.venues.multi-property',
  'buyer.venues.assets',
] as const;

type BuyerVenueDest = (typeof DESTINATIONS)[number];

const venueItemSchema = z.object({
  id: z.string(),
  destinationId: z.string(),
  eventKind: z.optional(z.string()),
  ruleKind: z.optional(z.string()),
  subjectRef: z.optional(z.string()),
  ruleKey: z.optional(z.string()),
  zoneCode: z.optional(z.nullable(z.string())),
  reason: z.optional(z.string()),
  ruleSummary: z.optional(z.string()),
  createdAt: z.string(),
});

const listSchema = z.object({
  ok: z.literal(true),
  items: z.array(venueItemSchema),
  nextCursor: z.nullable(z.string()),
});

type VenueItem = z.infer<typeof venueItemSchema>;

const COPY: Record<
  SupportedLang,
  {
    title: string;
    subtitle: string;
    refresh: string;
    keyLabel: string;
    zoneLabel: string;
    noteLabel: string;
    saveBtn: string;
    loadMore: string;
    empty: string;
    dbUnavailable: string;
    tabs: Record<BuyerVenueDest, string>;
  }
> = {
  en: {
    title: 'Venue Map, Gates, Walkthroughs & Badges',
    subtitle: 'Hall & gate zone rules, arrival dress/gate instructions, safety walkthroughs, sister properties, and staff badges.',
    refresh: 'Refresh venue rules',
    keyLabel: 'Gate / Zone Key',
    zoneLabel: 'Coarse Zone',
    noteLabel: 'Venue Protocol Summary (no raw GPS/PII)',
    saveBtn: 'Save Venue Record',
    loadMore: 'Load older venue updates',
    empty: 'No venue configuration entries recorded yet.',
    dbUnavailable: 'Persistence offline (503 DB_UNAVAILABLE).',
    tabs: {
      'buyer.venues.map': 'Venue Map',
      'buyer.venues.zones': 'Hall & Gate Zones',
      'buyer.venues.check-in-rules': 'Arrival Rules',
      'buyer.venues.walkthrough': 'Walkthrough',
      'buyer.venues.multi-property': 'Properties',
      'buyer.venues.assets': 'Badge Rules',
    },
  },
  te: {
    title: 'వేదిక మ్యాప్, గేట్లు & బ్యాడ్జ్ నియమాలు',
    subtitle: 'హాల్ జోన్లు, రాక సూచనలు, వాక్‌త్రూ చెక్‌లిస్ట్ మరియు యాక్సెస్ బ్యాడ్జ్ విధానాలు.',
    refresh: 'రిఫ్రెష్',
    keyLabel: 'గేట్ / జోన్ కీ',
    zoneLabel: 'జోన్ కోడ్',
    noteLabel: 'వేదిక నియమ సారాంశం',
    saveBtn: 'వేదిక రికార్డు సేవ్ చేయండి',
    loadMore: 'మరిన్ని లోడ్ చేయండి',
    empty: 'వేదిక నియమాలు ఇంకా నమోదు కాలేదు.',
    dbUnavailable: 'డేటాబేస్ అందుబాటులో లేదు (503 DB_UNAVAILABLE).',
    tabs: {
      'buyer.venues.map': 'వేదిక మ్యాప్',
      'buyer.venues.zones': 'జోన్లు',
      'buyer.venues.check-in-rules': 'రాక నియమాలు',
      'buyer.venues.walkthrough': 'వాక్‌త్రూ',
      'buyer.venues.multi-property': 'ప్రాపర్టీలు',
      'buyer.venues.assets': 'బ్యాడ్జ్ నియమాలు',
    },
  },
  hi: {
    title: 'वेन्यू मैप, गेट ज़ोन और बैज नियम',
    subtitle: 'हॉल व गेट ज़ोन कॉन्फ़िगरेशन, आगमन निर्देश, वॉकथ्रू चेकलिस्ट और एक्सेस बैज प्रोटोकॉल।',
    refresh: 'रीफ़्रेश करें',
    keyLabel: 'गेट / ज़ोन कुंजी',
    zoneLabel: 'ज़ोन कोड',
    noteLabel: 'वेन्यू प्रोटोकॉल विवरण',
    saveBtn: 'वेन्यू रिकॉर्ड सहेजें',
    loadMore: 'और लोड करें',
    empty: 'अभी कोई वेन्यू प्रोटोकॉल दर्ज नहीं है।',
    dbUnavailable: 'डेटाबेस उपलब्ध नहीं है (503 DB_UNAVAILABLE)।',
    tabs: {
      'buyer.venues.map': 'वेन्यू मैप',
      'buyer.venues.zones': 'हॉल और गेट',
      'buyer.venues.check-in-rules': 'आगमन नियम',
      'buyer.venues.walkthrough': 'वॉकथ्रू',
      'buyer.venues.multi-property': 'प्रॉपर्टी स्विचर',
      'buyer.venues.assets': 'बैज नियम',
    },
  },
};

export interface V4BuyerVenueOpsPanelProps {
  user: ClientSessionUser;
  onSessionExpired?: (msg: string) => void;
  activeDestinationId?: string;
  propertyId?: string | null;
}

export function V4BuyerVenueOpsPanel({
  user,
  onSessionExpired,
  activeDestinationId,
  propertyId,
}: V4BuyerVenueOpsPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang];
  const effectivePropertyId = propertyId ?? user.propertyId ?? null;

  const [activeTab, setActiveTab] = useState<BuyerVenueDest>(() =>
    DESTINATIONS.includes(activeDestinationId as BuyerVenueDest)
      ? (activeDestinationId as BuyerVenueDest)
      : 'buyer.venues.map'
  );
  const [items, setItems] = useState<VenueItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [keyCode, setKeyCode] = useState('SERVICE_GATE_02');
  const [zoneCode, setZoneCode] = useState('LAWN_WEST');
  const [note, setNote] = useState('');

  useEffect(() => {
    if (DESTINATIONS.includes(activeDestinationId as BuyerVenueDest)) {
      setActiveTab(activeDestinationId as BuyerVenueDest);
    }
  }, [activeDestinationId]);

  const usesRuleTable =
    activeTab === 'buyer.venues.zones' || activeTab === 'buyer.venues.check-in-rules';

  const loadVenues = useCallback(
    async (cursorVal: string | null, append: boolean) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const qs = new URLSearchParams({
          destinationId: activeTab,
          kind: usesRuleTable ? 'rules' : 'access',
          limit: '25',
        });
        if (effectivePropertyId) qs.set('propertyId', effectivePropertyId);
        if (cursorVal) qs.set('cursor', cursorVal);
        const res = await fetch(`/api/v1/final-ops/buyer/venues?${qs.toString()}`, {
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
          setErrorMsg('Invalid venue payload');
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
    [activeTab, copy.dbUnavailable, effectivePropertyId, onSessionExpired, usesRuleTable]
  );

  useEffect(() => {
    void loadVenues(null, false);
  }, [loadVenues, user.sub, user.tenantId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!note.trim()) return;
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const endpoint = usesRuleTable
        ? '/api/v1/final-ops/buyer/venue-rules'
        : '/api/v1/final-ops/buyer/access-events';
      const body = usesRuleTable
        ? {
            destinationId: activeTab,
            ruleKind:
              activeTab === 'buyer.venues.check-in-rules'
                ? 'ARRIVAL_INSTRUCTION'
                : 'GEOFENCE_ZONE_RULE',
            propertyId: effectivePropertyId,
            ruleKey: keyCode.trim(),
            versionNo: items.length + 1,
            ruleSummary: note.trim(),
          }
        : {
            destinationId: activeTab,
            eventKind:
              activeTab === 'buyer.venues.walkthrough'
                ? 'WALKTHROUGH_LOGGED'
                : activeTab === 'buyer.venues.multi-property'
                  ? 'MULTI_PROPERTY_LINKED'
                  : activeTab === 'buyer.venues.assets'
                    ? 'BADGE_POLICY_SET'
                    : 'GATE_RULE_SET',
            propertyId: effectivePropertyId,
            subjectRef: keyCode.trim(),
            zoneCode: zoneCode.trim() || null,
            reason: note.trim(),
          };

      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: buildCookieRequestHeaders({ method: 'POST', hasJsonBody: true }),
        body: JSON.stringify(body),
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
      setNote('');
      setStatusMsg('Venue configuration updated.');
      await loadVenues(null, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : copy.dbUnavailable);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-4" data-testid="v4-buyer-venue-panel" aria-label={copy.title}>
      <SurfaceCard elevation={2} padding="md">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <MapPin className="h-5 w-5 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 className="text-lg font-bold text-[var(--ao-ink)]">{copy.title}</h2>
            </div>
            <p className="mt-1 text-sm text-[var(--ao-ink-soft)]">{copy.subtitle}</p>
          </div>
          <Button
            variant="secondary"
            leftIcon={<RefreshCw className="h-4 w-4" />}
            onClick={() => void loadVenues(null, false)}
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
            <span className="text-xs font-semibold text-[var(--ao-ink-soft)]">{copy.keyLabel}</span>
            <input
              type="text"
              required
              value={keyCode}
              onChange={(e) => setKeyCode(e.target.value)}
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
              value={note}
              onChange={(e) => setNote(e.target.value)}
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
              <li key={item.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-[var(--ao-ink)]">
                      {item.subjectRef ?? item.ruleKey ?? item.destinationId}
                    </span>
                    <StatusPill tone="petrol" label={item.eventKind ?? item.ruleKind ?? 'VENUE'} showDot={false} />
                  </div>
                  <p className="text-sm text-[var(--ao-ink-soft)]">{item.reason ?? item.ruleSummary}</p>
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
            <Button variant="secondary" onClick={() => void loadVenues(nextCursor, true)}>
              {copy.loadMore}
            </Button>
          </div>
        )}
      </SurfaceCard>
    </section>
  );
}

export default V4BuyerVenueOpsPanel;
