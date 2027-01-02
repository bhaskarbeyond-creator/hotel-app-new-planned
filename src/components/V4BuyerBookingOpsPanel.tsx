/**
 * AtithiOps V15.05 — V4 Buyer Booking Ops Panel
 * Destinations: buyer.bookings.templates, buyer.bookings.drafts, buyer.bookings.quotes
 * Light Mode --ao-* tokens only · Zero browser storage · Own-property scoped
 */

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CalendarCheck2, CheckCircle2, RefreshCw } from 'lucide-react';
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
  'buyer.bookings.templates',
  'buyer.bookings.drafts',
  'buyer.bookings.quotes',
] as const;

type BuyerBookingDest = (typeof DESTINATIONS)[number];

const KIND_BY_DEST: Record<
  BuyerBookingDest,
  'BOOKING_TEMPLATE_SAVED' | 'BOOKING_DRAFT_SAVED' | 'QUOTE_COMPARED'
> = {
  'buyer.bookings.templates': 'BOOKING_TEMPLATE_SAVED',
  'buyer.bookings.drafts': 'BOOKING_DRAFT_SAVED',
  'buyer.bookings.quotes': 'QUOTE_COMPARED',
};

const termSchema = z.object({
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
  items: z.array(termSchema),
  nextCursor: z.nullable(z.string()),
});

type BookingTerm = z.infer<typeof termSchema>;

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
    tabs: Record<BuyerBookingDest, string>;
  }
> = {
  en: {
    title: 'Booking Templates, Drafts & Quote Comparison',
    subtitle: 'Reusable staffing templates, pending event drafts, and transparent Rs. 0 worker-fee agency quotes.',
    refresh: 'Refresh items',
    refLabel: 'Template / Quote Code',
    amountLabel: 'Quoted Estimate (Paise)',
    noteLabel: 'Staffing Mix / Notes',
    saveBtn: 'Save Booking Record',
    loadMore: 'Load older records',
    empty: 'No templates, drafts, or quotes saved for this view.',
    dbUnavailable: 'Persistence offline (503 DB_UNAVAILABLE).',
    zeroFeeBadge: 'Rs. 0 worker fee locked',
    tabs: {
      'buyer.bookings.templates': 'Event Templates',
      'buyer.bookings.drafts': 'Saved Drafts',
      'buyer.bookings.quotes': 'Quote Comparison',
    },
  },
  te: {
    title: 'బుకింగ్ టెంప్లేట్‌లు, డ్రాఫ్ట్‌లు & కోట్‌లు',
    subtitle: 'పునర్వినియోగ స్టాఫింగ్ టెంప్లేట్లు, డ్రాఫ్ట్లు మరియు పారదర్శక ఏజెన్సీ కోట్ పోలిక.',
    refresh: 'రిఫ్రెష్',
    refLabel: 'టెంప్లేట్ / కోట్ కోడ్',
    amountLabel: 'అంచనా మొత్తం (పైసలు)',
    noteLabel: 'స్టాఫింగ్ వివరాలు',
    saveBtn: 'రికార్డు సేవ్ చేయండి',
    loadMore: 'మరిన్ని చూడండి',
    empty: 'ఈ విభాగంలో ఇంకా రికార్డులు లేవు.',
    dbUnavailable: 'డేటాబేస్ అందుబాటులో లేదు (503 DB_UNAVAILABLE).',
    zeroFeeBadge: 'కార్మిక రుసుము రూ. 0',
    tabs: {
      'buyer.bookings.templates': 'టెంప్లేట్‌లు',
      'buyer.bookings.drafts': 'సేవ్ చేసిన డ్రాఫ్ట్‌లు',
      'buyer.bookings.quotes': 'కోట్ పోలిక',
    },
  },
  hi: {
    title: 'बुकिंग टेम्पलेट, ड्राफ्ट और कोट तुलना',
    subtitle: 'पुन: प्रयोज्य स्टाफिंग टेम्पलेट, लंबित ड्राफ्ट और पारदर्शी एजेंसी कोट तुलना।',
    refresh: 'रीफ़्रेश करें',
    refLabel: 'टेम्पलेट / कोट कोड',
    amountLabel: 'अनुमानित राशि (पैसे)',
    noteLabel: 'स्टाफिंग मिश्रण नोट',
    saveBtn: 'रिकॉर्ड सहेजें',
    loadMore: 'और लोड करें',
    empty: 'इस दृश्य में अभी कोई टेम्पलेट या कोट नहीं है।',
    dbUnavailable: 'डेटाबेस उपलब्ध नहीं है (503 DB_UNAVAILABLE)।',
    zeroFeeBadge: 'शून्य श्रमिक शुल्क लॉक',
    tabs: {
      'buyer.bookings.templates': 'इवेंट टेम्पलेट',
      'buyer.bookings.drafts': 'सहेजे गए ड्राफ्ट',
      'buyer.bookings.quotes': 'कोट तुलना',
    },
  },
};

export interface V4BuyerBookingOpsPanelProps {
  user: ClientSessionUser;
  onSessionExpired?: (msg: string) => void;
  activeDestinationId?: string;
  propertyId?: string | null;
}

export function V4BuyerBookingOpsPanel({
  user,
  onSessionExpired,
  activeDestinationId,
  propertyId,
}: V4BuyerBookingOpsPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang];
  const effectivePropertyId = propertyId ?? user.propertyId ?? null;

  const [activeTab, setActiveTab] = useState<BuyerBookingDest>(() =>
    DESTINATIONS.includes(activeDestinationId as BuyerBookingDest)
      ? (activeDestinationId as BuyerBookingDest)
      : 'buyer.bookings.templates'
  );
  const [items, setItems] = useState<BookingTerm[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [termRef, setTermRef] = useState('TPL_BANQUET_20');
  const [amountPaise, setAmountPaise] = useState('120000');
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (DESTINATIONS.includes(activeDestinationId as BuyerBookingDest)) {
      setActiveTab(activeDestinationId as BuyerBookingDest);
    }
  }, [activeDestinationId]);

  const loadBookings = useCallback(
    async (cursorVal: string | null, append: boolean) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const qs = new URLSearchParams({ destinationId: activeTab, limit: '25' });
        if (effectivePropertyId) qs.set('propertyId', effectivePropertyId);
        if (cursorVal) qs.set('cursor', cursorVal);
        const res = await fetch(`/api/v1/final-ops/buyer/bookings?${qs.toString()}`, {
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
          setErrorMsg('Invalid booking response');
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
    void loadBookings(null, false);
  }, [loadBookings, user.sub, user.tenantId]);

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
      setStatusMsg('Booking specification saved.');
      await loadBookings(null, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : copy.dbUnavailable);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-4" data-testid="v4-buyer-booking-panel" aria-label={copy.title}>
      <SurfaceCard elevation={2} padding="md">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <CalendarCheck2 className="h-5 w-5 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 className="text-lg font-bold text-[var(--ao-ink)]">{copy.title}</h2>
              <StatusPill tone="success" label={copy.zeroFeeBadge} />
            </div>
            <p className="mt-1 text-sm text-[var(--ao-ink-soft)]">{copy.subtitle}</p>
          </div>
          <Button
            variant="secondary"
            leftIcon={<RefreshCw className="h-4 w-4" />}
            onClick={() => void loadBookings(null, false)}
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
              <li key={item.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-[var(--ao-ink)]">{item.termRef}</span>
                    <StatusPill tone="brass" label={item.termKind} showDot={false} />
                  </div>
                  <p className="text-sm text-[var(--ao-ink-soft)]">{item.reason}</p>
                  <p className="text-xs text-[var(--ao-muted)] ao-tabular">
                    {item.amountPaise !== null ? `INR ${(item.amountPaise / 100).toFixed(2)} · ` : ''}
                    {new Date(item.createdAt).toLocaleString()}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
        {nextCursor && (
          <div className="mt-4 flex justify-center">
            <Button variant="secondary" onClick={() => void loadBookings(nextCursor, true)}>
              {copy.loadMore}
            </Button>
          </div>
        )}
      </SurfaceCard>
    </section>
  );
}

export default V4BuyerBookingOpsPanel;
