/**
 * AtithiOps V15.05 — V4 Buyer Settings Ops Panel
 * Destinations: buyer.settings.profile, buyer.settings.team, buyer.settings.approvals,
 *               buyer.settings.notifications, buyer.settings.integrations
 * Light Mode --ao-* tokens only · Zero browser storage · Own-property scoped
 */

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, Settings2 } from 'lucide-react';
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
  'buyer.settings.profile',
  'buyer.settings.team',
  'buyer.settings.approvals',
  'buyer.settings.notifications',
  'buyer.settings.integrations',
] as const;

type SettingsDest = (typeof DESTINATIONS)[number];

const itemSchema = z.object({
  id: z.string(),
  destinationId: z.string(),
  eventKind: z.optional(z.string()),
  ruleKind: z.optional(z.string()),
  subjectRef: z.optional(z.string()),
  ruleKey: z.optional(z.string()),
  reason: z.optional(z.string()),
  ruleSummary: z.optional(z.string()),
  createdAt: z.string(),
});

const listSchema = z.object({
  ok: z.literal(true),
  items: z.array(itemSchema),
  nextCursor: z.nullable(z.string()),
});

type SettingItem = z.infer<typeof itemSchema>;

const COPY: Record<
  SupportedLang,
  {
    title: string;
    subtitle: string;
    refresh: string;
    keyLabel: string;
    noteLabel: string;
    saveBtn: string;
    loadMore: string;
    empty: string;
    dbUnavailable: string;
    tabs: Record<SettingsDest, string>;
  }
> = {
  en: {
    title: 'Property Profile, Approvals & ERP Settings',
    subtitle: 'Legal entity/GSTIN metadata, hotel team roles, OT approval ceilings, alert preferences, and ERP reference mappings.',
    refresh: 'Refresh settings',
    keyLabel: 'Config / ERP Key',
    noteLabel: 'Setting Value / Governance Summary',
    saveBtn: 'Save Setting Version',
    loadMore: 'Load older changes',
    empty: 'No property configuration versions logged yet.',
    dbUnavailable: 'Persistence offline (503 DB_UNAVAILABLE).',
    tabs: {
      'buyer.settings.profile': 'Property Profile',
      'buyer.settings.team': 'Hotel Team',
      'buyer.settings.approvals': 'Approval Limits',
      'buyer.settings.notifications': 'Alert Channels',
      'buyer.settings.integrations': 'ERP References',
    },
  },
  te: {
    title: 'ప్రాపర్టీ ప్రొఫైల్, ఆమోదాలు & ERP సెట్టింగ్‌లు',
    subtitle: 'GSTIN వివరాలు, హోటల్ బృంద యాక్సెస్, OT ఆమోద పరిమితులు, అలర్ట్ ప్రాధాన్యతలు మరియు ERP కోడ్‌లు.',
    refresh: 'రిఫ్రెష్',
    keyLabel: 'సెట్టింగ్ / ERP కీ',
    noteLabel: 'సెట్టింగ్ వివరణ',
    saveBtn: 'సెట్టింగ్ సేవ్ చేయండి',
    loadMore: 'మరిన్ని లోడ్ చేయండి',
    empty: 'సెట్టింగ్ మార్పులు ఇంకా లేవు.',
    dbUnavailable: 'డేటాబేస్ అందుబాటులో లేదు (503 DB_UNAVAILABLE).',
    tabs: {
      'buyer.settings.profile': 'ప్రాపర్టీ ప్రొఫైల్',
      'buyer.settings.team': 'హోటల్ బృందం',
      'buyer.settings.approvals': 'ఆమోద పరిమితులు',
      'buyer.settings.notifications': 'అలర్ట్‌లు',
      'buyer.settings.integrations': 'ERP రిఫరెన్సులు',
    },
  },
  hi: {
    title: 'प्रॉपर्टी प्रोफ़ाइल, स्वीकृति एवं ERP सेटिंग्स',
    subtitle: 'GSTIN विवरण, होटल टीम एक्सेस, ओवरटाइम स्वीकृति सीमाएं, अलर्ट चैनल और ERP संदर्भ मैपिंग।',
    refresh: 'रीफ़्रेश करें',
    keyLabel: 'सेटिंग / ERP कुंजी',
    noteLabel: 'सेटिंग विवरण',
    saveBtn: 'सेटिंग संस्करण सहेजें',
    loadMore: 'और लोड करें',
    empty: 'अभी कोई सेटिंग परिवर्तन दर्ज नहीं है।',
    dbUnavailable: 'डेटाबेस उपलब्ध नहीं है (503 DB_UNAVAILABLE)।',
    tabs: {
      'buyer.settings.profile': 'प्रॉपर्टी प्रोफ़ाइल',
      'buyer.settings.team': 'होटल टीम',
      'buyer.settings.approvals': 'स्वीकृति सीमाएं',
      'buyer.settings.notifications': 'अलर्ट वरीयताएं',
      'buyer.settings.integrations': 'ERP संदर्भ',
    },
  },
};

export interface V4BuyerSettingsOpsPanelProps {
  user: ClientSessionUser;
  onSessionExpired?: (msg: string) => void;
  activeDestinationId?: string;
  propertyId?: string | null;
}

export function V4BuyerSettingsOpsPanel({
  user,
  onSessionExpired,
  activeDestinationId,
  propertyId,
}: V4BuyerSettingsOpsPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang];
  const effectivePropertyId = propertyId ?? user.propertyId ?? null;

  const [activeTab, setActiveTab] = useState<SettingsDest>(() =>
    DESTINATIONS.includes(activeDestinationId as SettingsDest)
      ? (activeDestinationId as SettingsDest)
      : 'buyer.settings.profile'
  );
  const [items, setItems] = useState<SettingItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [settingKey, setSettingKey] = useState('PROP_CFG_01');
  const [settingNote, setSettingNote] = useState('');

  useEffect(() => {
    if (DESTINATIONS.includes(activeDestinationId as SettingsDest)) {
      setActiveTab(activeDestinationId as SettingsDest);
    }
  }, [activeDestinationId]);

  const usesAccessTable = activeTab === 'buyer.settings.team';

  const loadSettings = useCallback(
    async (cursorVal: string | null, append: boolean) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const qs = new URLSearchParams({
          destinationId: activeTab,
          kind: usesAccessTable ? 'access' : 'rules',
          limit: '25',
        });
        if (effectivePropertyId) qs.set('propertyId', effectivePropertyId);
        if (cursorVal) qs.set('cursor', cursorVal);
        const res = await fetch(`/api/v1/final-ops/buyer/settings?${qs.toString()}`, {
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
          setErrorMsg('Invalid settings response');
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
    [activeTab, copy.dbUnavailable, effectivePropertyId, onSessionExpired, usesAccessTable]
  );

  useEffect(() => {
    void loadSettings(null, false);
  }, [loadSettings, user.sub, user.tenantId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingNote.trim()) return;
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const endpoint = usesAccessTable
        ? '/api/v1/final-ops/buyer/access-events'
        : '/api/v1/final-ops/buyer/venue-rules';
      const ruleKind =
        activeTab === 'buyer.settings.approvals'
          ? 'APPROVAL_THRESHOLD'
          : activeTab === 'buyer.settings.notifications'
            ? 'NOTIFICATION_PREF'
            : 'ERP_MAPPING';
      const body = usesAccessTable
        ? {
            destinationId: activeTab,
            eventKind: 'TEAM_ACCESS_UPDATED',
            propertyId: effectivePropertyId,
            subjectRef: settingKey.trim(),
            reason: settingNote.trim(),
          }
        : {
            destinationId: activeTab,
            ruleKind,
            propertyId: effectivePropertyId,
            ruleKey: settingKey.trim(),
            versionNo: items.length + 1,
            ruleSummary: settingNote.trim(),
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
      setSettingNote('');
      setStatusMsg('Property setting recorded.');
      await loadSettings(null, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : copy.dbUnavailable);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-4" data-testid="v4-buyer-settings-panel" aria-label={copy.title}>
      <SurfaceCard elevation={2} padding="md">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Settings2 className="h-5 w-5 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 className="text-lg font-bold text-[var(--ao-ink)]">{copy.title}</h2>
            </div>
            <p className="mt-1 text-sm text-[var(--ao-ink-soft)]">{copy.subtitle}</p>
          </div>
          <Button
            variant="secondary"
            leftIcon={<RefreshCw className="h-4 w-4" />}
            onClick={() => void loadSettings(null, false)}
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
              value={settingKey}
              onChange={(e) => setSettingKey(e.target.value)}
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
              value={settingNote}
              onChange={(e) => setSettingNote(e.target.value)}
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
                  <span className="text-sm font-bold text-[var(--ao-ink)]">
                    {item.subjectRef ?? item.ruleKey ?? item.destinationId}
                  </span>
                  <StatusPill tone="neutral" label={item.eventKind ?? item.ruleKind ?? 'SETTING'} showDot={false} />
                </div>
                <p className="text-sm text-[var(--ao-ink-soft)]">{item.reason ?? item.ruleSummary}</p>
                <p className="text-xs text-[var(--ao-muted)] ao-tabular">
                  {new Date(item.createdAt).toLocaleString()}
                </p>
              </li>
            ))}
          </ul>
        )}
        {nextCursor && (
          <div className="mt-4 flex justify-center">
            <Button variant="secondary" onClick={() => void loadSettings(nextCursor, true)}>
              {copy.loadMore}
            </Button>
          </div>
        )}
      </SurfaceCard>
    </section>
  );
}

export default V4BuyerSettingsOpsPanel;
