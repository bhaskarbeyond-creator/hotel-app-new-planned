/**
 * AtithiOps V15.05 — V4 Buyer Partner Ops Panel
 * Destinations: buyer.agencies.directory, buyer.agencies.scorecards, buyer.agencies.preferences,
 *               buyer.agencies.agreements, buyer.agencies.restrictions
 * Light Mode --ao-* tokens only · Zero browser storage · Own-property scoped
 */

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Handshake, RefreshCw } from 'lucide-react';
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
  'buyer.agencies.directory',
  'buyer.agencies.scorecards',
  'buyer.agencies.preferences',
  'buyer.agencies.agreements',
  'buyer.agencies.restrictions',
] as const;

type PartnerDest = (typeof DESTINATIONS)[number];

const KIND_BY_DEST: Record<
  PartnerDest,
  'AGREEMENT_RECORDED' | 'PARTNER_PREFERENCE_SET' | 'PARTNER_RESTRICTION_SET'
> = {
  'buyer.agencies.directory': 'PARTNER_PREFERENCE_SET',
  'buyer.agencies.scorecards': 'PARTNER_PREFERENCE_SET',
  'buyer.agencies.preferences': 'PARTNER_PREFERENCE_SET',
  'buyer.agencies.agreements': 'AGREEMENT_RECORDED',
  'buyer.agencies.restrictions': 'PARTNER_RESTRICTION_SET',
};

const itemSchema = z.object({
  id: z.string(),
  destinationId: z.string(),
  termKind: z.string(),
  amountPaise: z.nullable(z.number()),
  zeroWorkerFeeLocked: z.literal(true),
  termRef: z.string(),
  reason: z.string(),
  createdAt: z.string(),
});

const listSchema = z.object({
  ok: z.literal(true),
  items: z.array(itemSchema),
  nextCursor: z.nullable(z.string()),
});

type PartnerTerm = z.infer<typeof itemSchema>;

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
    tabs: Record<PartnerDest, string>;
  }
> = {
  en: {
    title: 'Approved Agencies, Scorecards & Agreements',
    subtitle: 'Active staffing partners, SLA scorecards, event category routing, rate sheets, and documented quality holds.',
    refresh: 'Refresh partners',
    refLabel: 'Partner / Agreement Code',
    amountLabel: 'Rate Ceiling (Paise, optional)',
    noteLabel: 'Partner Decision Note',
    saveBtn: 'Record Partner Entry',
    loadMore: 'Load older entries',
    empty: 'No agency partner records found for this view.',
    dbUnavailable: 'Persistence offline (503 DB_UNAVAILABLE).',
    tabs: {
      'buyer.agencies.directory': 'Approved Agencies',
      'buyer.agencies.scorecards': 'Scorecards',
      'buyer.agencies.preferences': 'Routing Preferences',
      'buyer.agencies.agreements': 'Rate Agreements',
      'buyer.agencies.restrictions': 'Blocklist & Holds',
    },
  },
  te: {
    title: 'అనుమతించబడిన ఏజెన్సీలు & ఒప్పందాలు',
    subtitle: 'సక్రియ ఏజెన్సీలు, స్కోర్‌కార్డ్‌లు, రూటింగ్ ప్రాధాన్యతలు, రేట్ ఒప్పందాలు మరియు హోల్డ్‌లు.',
    refresh: 'రిఫ్రెష్',
    refLabel: 'ఏజెన్సీ / ఒప్పంద కోడ్',
    amountLabel: 'రేట్ పరిమితి (పైసలు)',
    noteLabel: 'భాగస్వామి నోట్',
    saveBtn: 'నమోదు చేయండి',
    loadMore: 'మరిన్ని లోడ్ చేయండి',
    empty: 'భాగస్వామి రికార్డులు ఇంకా లేవు.',
    dbUnavailable: 'డేటాబేస్ అందుబాటులో లేదు (503 DB_UNAVAILABLE).',
    tabs: {
      'buyer.agencies.directory': 'ఏజెన్సీ డైరెక్టరీ',
      'buyer.agencies.scorecards': 'స్కోర్‌కార్డ్‌లు',
      'buyer.agencies.preferences': 'రూటింగ్ ప్రాధాన్యతలు',
      'buyer.agencies.agreements': 'రేట్ ఒప్పందాలు',
      'buyer.agencies.restrictions': 'నియంత్రణలు & హోల్డ్‌లు',
    },
  },
  hi: {
    title: 'अनुमोदित एजेंसियां, स्कोरकार्ड और समझौते',
    subtitle: 'सक्रिय स्टाफिंग साझेदार, SLA स्कोरकार्ड, रूटिंग प्राथमिकताएं, दर समझौते और गुणवत्ता होल्ड।',
    refresh: 'रीफ़्रेश करें',
    refLabel: 'एजेंसी / समझौता कोड',
    amountLabel: 'दर सीमा (पैसे, वैकल्पिक)',
    noteLabel: 'साझेदार निर्णय नोट',
    saveBtn: 'प्रविष्टि सहेजें',
    loadMore: 'और लोड करें',
    empty: 'इस श्रेणी में कोई एजेंसी रिकॉर्ड नहीं मिला।',
    dbUnavailable: 'डेटाबेस उपलब्ध नहीं है (503 DB_UNAVAILABLE)।',
    tabs: {
      'buyer.agencies.directory': 'अनुमोदित एजेंसियां',
      'buyer.agencies.scorecards': 'स्कोरकार्ड',
      'buyer.agencies.preferences': 'रूटिंग प्राथमिकताएं',
      'buyer.agencies.agreements': 'दर समझौते',
      'buyer.agencies.restrictions': 'ब्लॉकलिस्ट एवं होल्ड',
    },
  },
};

export interface V4BuyerPartnerOpsPanelProps {
  user: ClientSessionUser;
  onSessionExpired?: (msg: string) => void;
  activeDestinationId?: string;
  propertyId?: string | null;
}

export function V4BuyerPartnerOpsPanel({
  user,
  onSessionExpired,
  activeDestinationId,
  propertyId,
}: V4BuyerPartnerOpsPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang];
  const effectivePropertyId = propertyId ?? user.propertyId ?? null;

  const [activeTab, setActiveTab] = useState<PartnerDest>(() =>
    DESTINATIONS.includes(activeDestinationId as PartnerDest)
      ? (activeDestinationId as PartnerDest)
      : 'buyer.agencies.directory'
  );
  const [items, setItems] = useState<PartnerTerm[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [termRef, setTermRef] = useState('AGY_PARTNER_01');
  const [amountPaise, setAmountPaise] = useState('85000');
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (DESTINATIONS.includes(activeDestinationId as PartnerDest)) {
      setActiveTab(activeDestinationId as PartnerDest);
    }
  }, [activeDestinationId]);

  const loadPartners = useCallback(
    async (cursorVal: string | null, append: boolean) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const qs = new URLSearchParams({ destinationId: activeTab, limit: '25' });
        if (effectivePropertyId) qs.set('propertyId', effectivePropertyId);
        if (cursorVal) qs.set('cursor', cursorVal);
        const res = await fetch(`/api/v1/final-ops/buyer/partners?${qs.toString()}`, {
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
          setErrorMsg('Invalid partner response');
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
    void loadPartners(null, false);
  }, [loadPartners, user.sub, user.tenantId]);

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
          termKind: KIND_BY_DEST[activeTab],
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
      setStatusMsg('Partner governance entry saved.');
      await loadPartners(null, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : copy.dbUnavailable);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-4" data-testid="v4-buyer-partner-panel" aria-label={copy.title}>
      <SurfaceCard elevation={2} padding="md">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Handshake className="h-5 w-5 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 className="text-lg font-bold text-[var(--ao-ink)]">{copy.title}</h2>
            </div>
            <p className="mt-1 text-sm text-[var(--ao-ink-soft)]">{copy.subtitle}</p>
          </div>
          <Button
            variant="secondary"
            leftIcon={<RefreshCw className="h-4 w-4" />}
            onClick={() => void loadPartners(null, false)}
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
                  <StatusPill
                    tone={item.termKind === 'PARTNER_RESTRICTION_SET' ? 'warn' : 'petrol'}
                    label={item.termKind}
                    showDot={false}
                  />
                </div>
                <p className="text-sm text-[var(--ao-ink-soft)]">{item.reason}</p>
                <p className="text-xs text-[var(--ao-muted)] ao-tabular">
                  {item.amountPaise !== null ? `INR ${(item.amountPaise / 100).toFixed(2)} · ` : ''}
                  {new Date(item.createdAt).toLocaleString()}
                </p>
              </li>
            ))}
          </ul>
        )}
        {nextCursor && (
          <div className="mt-4 flex justify-center">
            <Button variant="secondary" onClick={() => void loadPartners(nextCursor, true)}>
              {copy.loadMore}
            </Button>
          </div>
        )}
      </SurfaceCard>
    </section>
  );
}

export default V4BuyerPartnerOpsPanel;
