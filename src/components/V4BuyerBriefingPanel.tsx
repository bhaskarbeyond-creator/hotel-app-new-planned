/**
 * AtithiOps V15.05 — V4 Buyer Briefing Panel
 * Destinations: buyer.leads.preferred, buyer.leads.briefing-notes, buyer.leads.feedback
 * Light Mode --ao-* tokens only · Zero browser storage · Own-property scoped
 */

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardList, RefreshCw } from 'lucide-react';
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
  'buyer.leads.preferred',
  'buyer.leads.briefing-notes',
  'buyer.leads.feedback',
] as const;

type BriefingDest = (typeof DESTINATIONS)[number];

const KIND_BY_DEST: Record<
  BriefingDest,
  'CAPTAIN_PREFERENCE' | 'BRIEFING_NOTE' | 'SHIFT_FEEDBACK'
> = {
  'buyer.leads.preferred': 'CAPTAIN_PREFERENCE',
  'buyer.leads.briefing-notes': 'BRIEFING_NOTE',
  'buyer.leads.feedback': 'SHIFT_FEEDBACK',
};

const ruleSchema = z.object({
  id: z.string(),
  destinationId: z.string(),
  ruleKind: z.string(),
  versionNo: z.number(),
  ruleKey: z.string(),
  ruleSummary: z.string(),
  createdAt: z.string(),
});

const listSchema = z.object({
  ok: z.literal(true),
  items: z.array(ruleSchema),
  nextCursor: z.nullable(z.string()),
});

type BriefingRule = z.infer<typeof ruleSchema>;

const COPY: Record<
  SupportedLang,
  {
    title: string;
    subtitle: string;
    refresh: string;
    keyLabel: string;
    summaryLabel: string;
    saveBtn: string;
    loadMore: string;
    empty: string;
    dbUnavailable: string;
    tabs: Record<BriefingDest, string>;
  }
> = {
  en: {
    title: 'Team Lead Briefings & Post-Shift Feedback',
    subtitle: 'Preferred shift captains, VIP/dietary service briefing notes, and structured shift feedback.',
    refresh: 'Refresh briefings',
    keyLabel: 'Captain / Shift Ref Code',
    summaryLabel: 'Briefing / Quality Note (no raw PII)',
    saveBtn: 'Save Briefing Entry',
    loadMore: 'Load older entries',
    empty: 'No captain preferences or briefing notes recorded.',
    dbUnavailable: 'Persistence offline (503 DB_UNAVAILABLE).',
    tabs: {
      'buyer.leads.preferred': 'Preferred Captains',
      'buyer.leads.briefing-notes': 'Event Briefings',
      'buyer.leads.feedback': 'Post-Shift Feedback',
    },
  },
  te: {
    title: 'టీమ్ లీడ్ బ్రీఫింగ్‌లు & ఫీడ్‌బ్యాక్',
    subtitle: 'ఇష్టమైన కెప్టెన్లు, ఈవెంట్ బ్రీఫింగ్ నోట్స్ మరియు షిఫ్ట్ తర్వాత రేటింగ్ వివరాలు.',
    refresh: 'రిఫ్రెష్',
    keyLabel: 'కెప్టెన్ / షిఫ్ట్ కోడ్',
    summaryLabel: 'బ్రీఫింగ్ / ఫీడ్‌బ్యాక్ నోట్',
    saveBtn: 'బ్రీఫింగ్ సేవ్ చేయండి',
    loadMore: 'మరిన్ని లోడ్ చేయండి',
    empty: 'బ్రీఫింగ్ నోట్స్ ఇంకా లేవు.',
    dbUnavailable: 'డేటాబేస్ అందుబాటులో లేదు (503 DB_UNAVAILABLE).',
    tabs: {
      'buyer.leads.preferred': 'ప్రిఫర్డ్ కెప్టెన్లు',
      'buyer.leads.briefing-notes': 'ఈవెంట్ బ్రీఫింగ్స్',
      'buyer.leads.feedback': 'షిఫ్ట్ ఫీడ్‌బ్యాక్',
    },
  },
  hi: {
    title: 'टीम लीड ब्रीफिंग एवं शिफ्ट फीडबैक',
    subtitle: 'पसंदीदा कैप्टन, VIP सेवा ब्रीफिंग नोट्स और शिफ्ट-पश्चात गुणवत्ता मूल्यांकन।',
    refresh: 'रीफ़्रेश करें',
    keyLabel: 'कैप्टन / शिफ्ट संदर्भ कोड',
    summaryLabel: 'ब्रीफिंग / फीडबैक नोट',
    saveBtn: 'ब्रीफिंग दर्ज करें',
    loadMore: 'और लोड करें',
    empty: 'कोई ब्रीफिंग या फीडबैक प्रविष्टि नहीं मिली।',
    dbUnavailable: 'डेटाबेस उपलब्ध नहीं है (503 DB_UNAVAILABLE)।',
    tabs: {
      'buyer.leads.preferred': 'पसंदीदा कैप्टन',
      'buyer.leads.briefing-notes': 'इवेंट ब्रीफिंग',
      'buyer.leads.feedback': 'शिफ्ट फीडबैक',
    },
  },
};

export interface V4BuyerBriefingPanelProps {
  user: ClientSessionUser;
  onSessionExpired?: (msg: string) => void;
  activeDestinationId?: string;
  propertyId?: string | null;
}

export function V4BuyerBriefingPanel({
  user,
  onSessionExpired,
  activeDestinationId,
  propertyId,
}: V4BuyerBriefingPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang];
  const effectivePropertyId = propertyId ?? user.propertyId ?? null;

  const [activeTab, setActiveTab] = useState<BriefingDest>(() =>
    DESTINATIONS.includes(activeDestinationId as BriefingDest)
      ? (activeDestinationId as BriefingDest)
      : 'buyer.leads.preferred'
  );
  const [items, setItems] = useState<BriefingRule[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [ruleKey, setRuleKey] = useState('CAPT_REF_01');
  const [ruleSummary, setRuleSummary] = useState('');

  useEffect(() => {
    if (DESTINATIONS.includes(activeDestinationId as BriefingDest)) {
      setActiveTab(activeDestinationId as BriefingDest);
    }
  }, [activeDestinationId]);

  const loadBriefings = useCallback(
    async (cursorVal: string | null, append: boolean) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const qs = new URLSearchParams({ destinationId: activeTab, limit: '25' });
        if (effectivePropertyId) qs.set('propertyId', effectivePropertyId);
        if (cursorVal) qs.set('cursor', cursorVal);
        const res = await fetch(`/api/v1/final-ops/buyer/briefings?${qs.toString()}`, {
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
          setErrorMsg('Invalid briefing response');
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
    void loadBriefings(null, false);
  }, [loadBriefings, user.sub, user.tenantId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleSummary.trim()) return;
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/v1/final-ops/buyer/venue-rules', {
        method: 'POST',
        credentials: 'include',
        headers: buildCookieRequestHeaders({ method: 'POST', hasJsonBody: true }),
        body: JSON.stringify({
          destinationId: activeTab,
          ruleKind: KIND_BY_DEST[activeTab],
          propertyId: effectivePropertyId,
          ruleKey: ruleKey.trim(),
          versionNo: items.length + 1,
          ruleSummary: ruleSummary.trim(),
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
      setRuleSummary('');
      setStatusMsg('Briefing note saved.');
      await loadBriefings(null, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : copy.dbUnavailable);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-4" data-testid="v4-buyer-briefing-panel" aria-label={copy.title}>
      <SurfaceCard elevation={2} padding="md">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <ClipboardList className="h-5 w-5 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 className="text-lg font-bold text-[var(--ao-ink)]">{copy.title}</h2>
            </div>
            <p className="mt-1 text-sm text-[var(--ao-ink-soft)]">{copy.subtitle}</p>
          </div>
          <Button
            variant="secondary"
            leftIcon={<RefreshCw className="h-4 w-4" />}
            onClick={() => void loadBriefings(null, false)}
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
              value={ruleKey}
              onChange={(e) => setRuleKey(e.target.value)}
              className="ao-focus mt-1 w-full min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-xs font-semibold text-[var(--ao-ink-soft)]">{copy.summaryLabel}</span>
            <input
              type="text"
              required
              minLength={3}
              maxLength={300}
              value={ruleSummary}
              onChange={(e) => setRuleSummary(e.target.value)}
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
                  <span className="text-sm font-bold text-[var(--ao-ink)]">{item.ruleKey}</span>
                  <StatusPill tone="petrol" label={`${item.ruleKind} v${item.versionNo}`} showDot={false} />
                </div>
                <p className="text-sm text-[var(--ao-ink-soft)]">{item.ruleSummary}</p>
                <p className="text-xs text-[var(--ao-muted)] ao-tabular">
                  {new Date(item.createdAt).toLocaleString()}
                </p>
              </li>
            ))}
          </ul>
        )}
        {nextCursor && (
          <div className="mt-4 flex justify-center">
            <Button variant="secondary" onClick={() => void loadBriefings(nextCursor, true)}>
              {copy.loadMore}
            </Button>
          </div>
        )}
      </SurfaceCard>
    </section>
  );
}

export default V4BuyerBriefingPanel;
