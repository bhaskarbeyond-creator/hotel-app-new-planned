/**
 * AtithiOps V15.08 — V4-09C/D-BATCH2: Agency Settings & Dispute Governance Panel
 * Covers 9 destinations:
 *   - `agency.settings.profile`, `agency.settings.team`, `agency.settings.notifications`,
 *     `agency.settings.templates`, `agency.settings.privacy`
 *   - `agency.disputes.evidence`, `agency.disputes.sla`, `agency.disputes.splits`, `agency.disputes.history`
 */
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Building2,
  Clock,
  FileSearch,
  History,
  Layers,
  Lock,
  RefreshCw,
  Scale,
  Users,
} from 'lucide-react';
import * as z from 'zod/mini';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  type ClientSessionUser,
} from '../domain/productApiClient';
import { useI18n, type SupportedLang } from '../i18n';
import { Button, MaskedIdentifierChip, StatusPill, SurfaceCard, ZeroFeeTrustShield } from '../ui';

const nonEmptyStr = z.string().check(z.minLength(1));
const safeNonNegInt = z.number().check(z.int(), z.minimum(0));

const teamMemberSchema = z.object({
  id: nonEmptyStr,
  agencyUserId: nonEmptyStr,
  staffLabelMasked: nonEmptyStr,
  permissionScope: nonEmptyStr,
  active: z.boolean(),
  createdAt: nonEmptyStr,
});

const disputeCaseSchema = z.object({
  id: nonEmptyStr,
  bookingId: z.nullable(nonEmptyStr),
  openedByUserId: nonEmptyStr,
  disputeKind: nonEmptyStr,
  status: nonEmptyStr,
  claimedPaise: safeNonNegInt,
  workerFeeDeductionPaise: z.literal(0),
  recoverySplitBuyerPct: safeNonNegInt,
  recoverySplitAgencyPct: safeNonNegInt,
  evidenceSha256: z.nullable(nonEmptyStr),
  summary: nonEmptyStr,
  slaDueAt: z.nullable(nonEmptyStr),
  createdAt: nonEmptyStr,
});

const scopeEventSchema = z.object({
  id: nonEmptyStr,
  destinationId: nonEmptyStr,
  eventKind: nonEmptyStr,
  targetRef: nonEmptyStr,
  summaryText: nonEmptyStr,
  metadataSha256: nonEmptyStr,
  createdAt: nonEmptyStr,
});

const settingsResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  agencyScope: nonEmptyStr,
  workerFeePaise: z.literal(0),
  zeroWorkerFee: z.literal(true),
  settlementChannel: z.literal('DIRECT_BANK_DBT'),
  zeroRawPiiExports: z.literal(true),
  teamMembers: z.array(teamMemberSchema),
  disputes: z.array(disputeCaseSchema),
  recentEvents: z.array(scopeEventSchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});

export type V4AgencySettingsTab =
  | 'profile'
  | 'team'
  | 'notifications'
  | 'templates'
  | 'privacy'
  | 'disputes.evidence'
  | 'disputes.sla'
  | 'disputes.splits'
  | 'disputes.history';

export interface V4AgencySettingsOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialTab?: V4AgencySettingsTab;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

interface SettingsCopy {
  title: string;
  subtitle: string;
  zeroFeeLabel: string;
  authTitle: string;
  authBody: string;
  tabProfile: string;
  tabTeam: string;
  tabAlerts: string;
  tabTemplates: string;
  tabPrivacy: string;
  tabDispEvidence: string;
  tabDispSla: string;
  tabDispSplits: string;
  tabDispHistory: string;
  refreshBtn: string;
  loadMoreBtn: string;
  loadingLabel: string;
  emptyTeam: string;
  emptyDisputes: string;
  emptyEvents: string;
  refLabel: string;
  summaryLabel: string;
  submitBtn: string;
  savedOk: string;
  privacyRule: string;
}

const COPY: Record<SupportedLang, SettingsCopy> = {
  en: {
    title: 'Agency Settings, Privacy & Dispute Governance',
    subtitle: 'Manage agency settings, dispatcher team scopes, zero raw-PII export policy, dispute SHA-256 evidence, SLA timers, and 55/45 recovery splits.',
    zeroFeeLabel: '₹0 Worker Fee · Zero Raw-PII Exports',
    authTitle: 'AGENCY or ADMIN Access Required',
    authBody: 'Agency settings and dispute governance views require verified AGENCY or ADMIN credentials.',
    tabProfile: 'Agency Profile',
    tabTeam: 'Dispatcher Access',
    tabAlerts: 'Alert Rules',
    tabTemplates: 'Roster Templates',
    tabPrivacy: 'Data Handling',
    tabDispEvidence: 'Evidence Submissions',
    tabDispSla: 'Response Timers',
    tabDispSplits: 'Recovery Splits',
    tabDispHistory: 'Closed Case Log',
    refreshBtn: 'Refresh',
    loadMoreBtn: 'Load More',
    loadingLabel: 'Loading agency settings and dispute records…',
    emptyTeam: 'No masked dispatcher team scopes configured yet.',
    emptyDisputes: 'No own-scope disputes matching this view.',
    emptyEvents: 'No settings or dispute audit entries recorded for this tab yet.',
    refLabel: 'Setting / Dispute Ref',
    summaryLabel: 'Policy / Evidence Summary (Zero PII)',
    submitBtn: 'Record Settings / Dispute Entry',
    savedOk: 'Own-scope settings/dispute record persisted.',
    privacyRule: 'Hard Constitutional Rule: Zero raw phone/Aadhaar exports, ₹0 worker deductions forever, and Direct Bank DBT settlement.',
  },
  te: {
    title: 'ఏజెన్సీ సెట్టింగ్‌లు, గోప్యత మరియు వివాద పరిష్కారం',
    subtitle: 'ఏజెన్సీ ప్రొఫైల్, డిస్పాచర్ యాక్సెస్, PII లేని డేటా నియమాలు, వివాద ఆధారాలు, SLA టైమర్లు మరియు 55/45 స్ప్లిట్.',
    zeroFeeLabel: '₹0 కార్మిక రుసుము · PII ఎగుమతులు లేవు',
    authTitle: 'AGENCY లేదా ADMIN అనుమతి అవసరం',
    authBody: 'ఏజెన్సీ సెట్టింగ్‌లు మరియు వివాద వీక్షణకు AGENCY లేదా ADMIN ఖాతా అవసరం.',
    tabProfile: 'ఏజెన్సీ ప్రొఫైల్',
    tabTeam: 'డిస్పాచర్ యాక్సెస్',
    tabAlerts: 'అలర్ట్ నియమాలు',
    tabTemplates: 'రోస్టర్ టెంప్లేట్లు',
    tabPrivacy: 'డేటా గోప్యత',
    tabDispEvidence: 'వివాద ఆధారాలు',
    tabDispSla: 'SLA టైమర్లు',
    tabDispSplits: 'రికవరీ స్ప్లిట్‌లు',
    tabDispHistory: 'మూసివేసిన కేసులు',
    refreshBtn: 'రిఫ్రెష్',
    loadMoreBtn: 'మరిన్ని లోడ్ చేయండి',
    loadingLabel: 'ఏజెన్సీ సెట్టింగ్‌లు మరియు వివాద వివరాలు లోడ్ అవుతున్నాయి…',
    emptyTeam: 'మాస్క్ చేయబడిన డిస్పాచర్ పాత్రలు ఇంకా లేవు.',
    emptyDisputes: 'ఈ విభాగంలో వివాదాలు లేవు.',
    emptyEvents: 'ఈ ట్యాబ్ కోసం అప్‌డేట్లు ఇంకా నమోదు కాలేదు.',
    refLabel: 'సెట్టింగ్ / వివాద రిఫరెన్స్',
    summaryLabel: 'విధాన / ఆధార సారాంశం (PII లేకుండా)',
    submitBtn: 'సెట్టింగ్ / వివాద ఎంట్రీ నమోదు చేయండి',
    savedOk: 'ఏజెన్సీ సెట్టింగ్ / వివాద ఎంట్రీ భద్రపరచబడింది.',
    privacyRule: 'నియమం: ఫోన్/ఆధార్ ఎగుమతులు నిషేధం, ₹0 కార్మిక రుసుము మరియు నేరుగా బ్యాంక్ DBT చెల్లింపు.',
  },
  hi: {
    title: 'एजेंसी सेटिंग्स, गोपनीयता एवं विवाद शासन',
    subtitle: 'एजेंसी प्रोफ़ाइल, टीम एक्सेस, शून्य कच्चा-PII निर्यात नियम, विवाद SHA-256 साक्ष्य, SLA टाइमर और 55/45 रिकवरी विभाजन।',
    zeroFeeLabel: '₹0 वर्कर शुल्क · शून्य PII निर्यात',
    authTitle: 'AGENCY या ADMIN अनुमति आवश्यक',
    authBody: 'एजेंसी सेटिंग्स और विवाद शासन केवल सत्यापित AGENCY या ADMIN उपयोगकर्ताओं के लिए हैं।',
    tabProfile: 'एजेंसी प्रोफ़ाइल',
    tabTeam: 'डिस्पैचर एक्सेस',
    tabAlerts: 'अलर्ट नियम',
    tabTemplates: 'रोस्टर टेम्पलेट',
    tabPrivacy: 'डेटा हैंडलिंग',
    tabDispEvidence: 'साक्ष्य प्रस्तुति',
    tabDispSla: 'SLA टाइमर',
    tabDispSplits: 'रिकवरी विभाजन',
    tabDispHistory: 'बंद केस लॉग',
    refreshBtn: 'रीफ्रेश करें',
    loadMoreBtn: 'और लोड करें',
    loadingLabel: 'एजेंसी सेटिंग्स और विवाद लॉग लोड हो रहे हैं…',
    emptyTeam: 'अभी तक कोई मास्क डिस्पैचर स्कोप कॉन्फ़िगर नहीं है।',
    emptyDisputes: 'इस दृश्य में कोई विवाद केस नहीं है।',
    emptyEvents: 'इस टैब के लिए अभी कोई प्रविष्टि दर्ज नहीं है।',
    refLabel: 'सेटिंग / विवाद संदर्भ',
    summaryLabel: 'नीति / साक्ष्य सारांश (शून्य PII)',
    submitBtn: 'सेटिंग / विवाद प्रविष्टि सहेजें',
    savedOk: 'एजेंसी सेटिंग्स / विवाद प्रविष्टि सहेजी गई।',
    privacyRule: 'अनिवार्य नियम: शून्य कच्चा PII निर्यात, ₹0 वर्कर शुल्क, और डायरेक्ट बैंक DBT निपटान।',
  },
};

const TAB_TO_META: Record<V4AgencySettingsTab, { dest: string; kind: string }> = {
  profile: { dest: 'agency.settings.profile', kind: 'SETTINGS_PROFILE_UPDATED' },
  team: { dest: 'agency.settings.team', kind: 'SETTINGS_TEAM_REVIEWED' },
  notifications: { dest: 'agency.settings.notifications', kind: 'SETTINGS_ALERTS_SET' },
  templates: { dest: 'agency.settings.templates', kind: 'SETTINGS_TEMPLATE_SAVED' },
  privacy: { dest: 'agency.settings.privacy', kind: 'SETTINGS_PRIVACY_ATTESTED' },
  'disputes.evidence': { dest: 'agency.disputes.evidence', kind: 'DISPUTE_EVIDENCE_LOGGED' },
  'disputes.sla': { dest: 'agency.disputes.sla', kind: 'DISPUTE_SLA_ACKED' },
  'disputes.splits': { dest: 'agency.disputes.splits', kind: 'DISPUTE_SPLIT_REVIEWED' },
  'disputes.history': { dest: 'agency.disputes.history', kind: 'DISPUTE_HISTORY_ARCHIVED' },
};

function readErr(payload: unknown, status: number): { code: string; message: string } {
  if (payload && typeof payload === 'object') {
    const r = payload as Record<string, unknown>;
    return {
      code: typeof r.code === 'string' && r.code ? r.code : `HTTP_${status}`,
      message: typeof r.error === 'string' && r.error ? r.error : `Request failed (${status})`,
    };
  }
  return { code: `HTTP_${status}`, message: `Request failed (${status})` };
}

export function V4AgencySettingsOpsPanel({
  authToken,
  authUser,
  initialTab = 'profile',
  onCurrentSessionRevoked,
}: V4AgencySettingsOpsPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang] ?? COPY.en;
  const refInputId = useId();
  const summaryInputId = useId();

  const [activeTab, setActiveTab] = useState<V4AgencySettingsTab>(initialTab);
  const [data, setData] = useState<z.infer<typeof settingsResponseSchema> | null>(null);
  const [extraDisputes, setExtraDisputes] = useState<z.infer<typeof disputeCaseSchema>[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [targetRef, setTargetRef] = useState('AGENCY-CFG-01');
  const [summaryText, setSummaryText] = useState('');

  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const isAuthorized = Boolean(
    authUser && (authUser.role === 'AGENCY' || authUser.role === 'ADMIN')
  );

  const loadData = useCallback(
    async (cursor?: string | null) => {
      if (!isAuthorized) return;
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      if (cursor) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setErrorMsg(null);
      }

      try {
        const qs = new URLSearchParams({ limit: '25' });
        if (cursor) qs.set('cursor', cursor);
        const res = await fetch(`/api/v1/final-ops/agency/settings?${qs.toString()}`, {
          method: 'GET',
          credentials: 'same-origin',
          headers: buildCookieRequestHeaders({
            method: 'GET',
            ...(authToken ? { extraHeaders: { Authorization: `Bearer ${authToken}` } } : {}),
          }),
          signal: ctrl.signal,
        });
        const json: unknown = await res.json().catch(() => null);
        if (!mountedRef.current) return;
        if (!res.ok) {
          const err = readErr(json, res.status);
          if (shouldClearSessionForAuthError(res.status, err.code)) {
            onCurrentSessionRevoked?.({
              status: res.status,
              code: err.code,
              message: formatReauthBannerMessage(err.code),
            });
          }
          setErrorMsg(`${err.code}: ${err.message}`);
          return;
        }
        const parsed = settingsResponseSchema.safeParse(json);
        if (!parsed.success) {
          setErrorMsg('INVALID_RESPONSE: Invalid settings response');
          return;
        }
        if (cursor) {
          setExtraDisputes((prev) => [...prev, ...parsed.data.disputes]);
        } else {
          setData(parsed.data);
          setExtraDisputes([]);
        }
        setNextCursor(parsed.data.nextCursor);
      } catch (e) {
        if (!mountedRef.current) return;
        if (e instanceof Error && e.name === 'AbortError') return;
        setErrorMsg('NETWORK_ERROR: Failed to fetch settings and disputes');
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [authToken, isAuthorized, onCurrentSessionRevoked]
  );

  useEffect(() => {
    void loadData(null);
  }, [loadData]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthorized || !authUser) return;
    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);

    const meta = TAB_TO_META[activeTab];
    try {
      const res = await fetch('/api/v1/final-ops/agency/events', {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildCookieRequestHeaders({
          method: 'POST',
          includeCsrf: true,
          hasJsonBody: true,
          ...(authToken ? { extraHeaders: { Authorization: `Bearer ${authToken}` } } : {}),
        }),
        body: JSON.stringify({
          ...(authUser.role === 'ADMIN' ? { agencyUserId: authUser.sub } : {}),
          destinationId: meta.dest,
          eventKind: meta.kind,
          targetRef: targetRef.trim(),
          summaryText: summaryText.trim(),
          idempotencyKey: crypto.randomUUID(),
          workerFeePaise: 0,
          settlementChannel: 'DIRECT_BANK_DBT',
        }),
      });
      const json: unknown = await res.json().catch(() => null);
      if (!mountedRef.current) return;
      if (!res.ok) {
        const err = readErr(json, res.status);
        setErrorMsg(`${err.code}: ${err.message}`);
        return;
      }
      setSummaryText('');
      setStatusMsg(copy.savedOk);
      await loadData(null);
    } catch {
      if (mountedRef.current) setErrorMsg('NETWORK_ERROR: Failed to save entry');
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  if (!isAuthorized) {
    return (
      <SurfaceCard elevation={1} padding="lg" className="space-y-2">
        <div className="flex items-center gap-2 text-[var(--ao-ink)]">
          <AlertTriangle className="h-5 w-5 text-[var(--ao-warn-fg)]" aria-hidden="true" />
          <h2 className="text-lg font-semibold">{copy.authTitle}</h2>
        </div>
        <p className="text-sm text-[var(--ao-ink-muted)]">{copy.authBody}</p>
      </SurfaceCard>
    );
  }

  const allDisputes = [...(data?.disputes ?? []), ...extraDisputes];
  const filteredDisputes =
    activeTab === 'disputes.history'
      ? allDisputes.filter((d) => d.status === 'CLOSED')
      : allDisputes;

  const activeDest = TAB_TO_META[activeTab].dest;
  const filteredEvents = (data?.recentEvents ?? []).filter((ev) => ev.destinationId === activeDest);
  const isDisputeTab = activeTab.startsWith('disputes.');

  const tabs: Array<{ id: V4AgencySettingsTab; label: string; icon: React.ReactNode }> = [
    { id: 'profile', label: copy.tabProfile, icon: <Building2 className="h-4 w-4" /> },
    { id: 'team', label: copy.tabTeam, icon: <Users className="h-4 w-4" /> },
    { id: 'notifications', label: copy.tabAlerts, icon: <Bell className="h-4 w-4" /> },
    { id: 'templates', label: copy.tabTemplates, icon: <Layers className="h-4 w-4" /> },
    { id: 'privacy', label: copy.tabPrivacy, icon: <Lock className="h-4 w-4" /> },
    { id: 'disputes.evidence', label: copy.tabDispEvidence, icon: <FileSearch className="h-4 w-4" /> },
    { id: 'disputes.sla', label: copy.tabDispSla, icon: <Clock className="h-4 w-4" /> },
    { id: 'disputes.splits', label: copy.tabDispSplits, icon: <Scale className="h-4 w-4" /> },
    { id: 'disputes.history', label: copy.tabDispHistory, icon: <History className="h-4 w-4" /> },
  ];

  return (
    <SurfaceCard elevation={1} padding="md" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-[var(--ao-ink)]">{copy.title}</h2>
          <p className="text-sm text-[var(--ao-ink-muted)]">{copy.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ZeroFeeTrustShield label={copy.zeroFeeLabel} compact />
          <Button
            variant="secondary"
            size="md"
            className="min-h-11"
            onClick={() => void loadData(null)}
            disabled={loading}
          >
            <RefreshCw className="h-4 w-4 mr-1.5" aria-hidden="true" />
            {copy.refreshBtn}
          </Button>
        </div>
      </div>

      <div
        role="tablist"
        aria-label={copy.title}
        className="flex flex-wrap gap-2 border-b border-[var(--ao-border)] pb-3"
      >
        {tabs.map((t) => {
          const selected = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-11 rounded-[var(--ao-radius-button)] text-sm font-medium border whitespace-nowrap shrink-0 ${
                selected
                  ? 'bg-[var(--ao-petrol-tint)] border-[var(--ao-petrol-border)] text-[var(--ao-petrol)]'
                  : 'bg-[var(--ao-surface)] border-[var(--ao-border)] text-[var(--ao-ink-soft)]'
              }`}
            >
              <span aria-hidden="true">{t.icon}</span>
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-3 rounded-[var(--ao-radius-card)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-[var(--ao-danger-fg)] text-sm"
        >
          {errorMsg}
        </div>
      )}
      {statusMsg && (
        <div
          role="status"
          className="p-3 rounded-[var(--ao-radius-card)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] text-[var(--ao-success-fg)] text-sm"
        >
          {statusMsg}
        </div>
      )}

      {loading && !data ? (
        <p className="text-sm text-[var(--ao-ink-muted)] py-6">{copy.loadingLabel}</p>
      ) : (
        <div className="space-y-4">
          {activeTab === 'privacy' && (
            <div className="p-3.5 rounded-[var(--ao-radius-card)] border border-[var(--ao-petrol-border)] bg-[var(--ao-petrol-tint)] text-sm text-[var(--ao-ink)]">
              {copy.privacyRule}
            </div>
          )}

          {activeTab === 'team' && (
            <div className="space-y-2">
              {(data?.teamMembers.length ?? 0) === 0 ? (
                <p className="text-sm text-[var(--ao-ink-muted)]">{copy.emptyTeam}</p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {data?.teamMembers.map((m) => (
                    <div
                      key={m.id}
                      className="p-3 rounded-[var(--ao-radius-card)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] flex items-center justify-between gap-2"
                    >
                      <div>
                        <div className="text-sm font-medium text-[var(--ao-ink)] ao-tabular">
                          {m.staffLabelMasked}
                        </div>
                        <div className="text-xs text-[var(--ao-ink-muted)]">{m.permissionScope}</div>
                      </div>
                      <StatusPill
                        tone={m.active ? 'success' : 'neutral'}
                        label={m.active ? 'ACTIVE' : 'REVOKED'}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {isDisputeTab && (
            <div className="space-y-3">
              {filteredDisputes.length === 0 ? (
                <p className="text-sm text-[var(--ao-ink-muted)]">{copy.emptyDisputes}</p>
              ) : (
                <div className="overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-[var(--ao-tonal)] text-[var(--ao-ink-soft)]">
                      <tr>
                        <th className="px-3 py-2.5 font-medium">Case / Summary</th>
                        <th className="px-3 py-2.5 font-medium">Recovery Split</th>
                        <th className="px-3 py-2.5 font-medium">SLA / Digest</th>
                        <th className="px-3 py-2.5 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--ao-border)]">
                      {filteredDisputes.map((d) => (
                        <tr key={d.id}>
                          <td className="px-3 py-2.5 space-y-1">
                            <div className="font-medium text-[var(--ao-ink)]">{d.summary}</div>
                            <MaskedIdentifierChip label="Case" maskedValue={d.id} />
                          </td>
                          <td className="px-3 py-2.5 ao-tabular text-xs text-[var(--ao-ink-soft)]">
                            {d.recoverySplitBuyerPct}% Buyer / {d.recoverySplitAgencyPct}% Agency · Worker ₹0
                          </td>
                          <td className="px-3 py-2.5 ao-tabular text-xs text-[var(--ao-ink-muted)]">
                            <div>{d.slaDueAt ? new Date(d.slaDueAt).toLocaleString() : '—'}</div>
                            {d.evidenceSha256 && (
                              <MaskedIdentifierChip label="SHA256" maskedValue={d.evidenceSha256} />
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <StatusPill
                              tone={d.status === 'CLOSED' ? 'success' : 'warn'}
                              label={d.status}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {nextCursor && (
                <Button
                  variant="secondary"
                  size="md"
                  className="min-h-11"
                  onClick={() => void loadData(nextCursor)}
                  disabled={loadingMore}
                >
                  {copy.loadMoreBtn}
                </Button>
              )}
            </div>
          )}

          {filteredEvents.length === 0 ? (
            <p className="text-sm text-[var(--ao-ink-muted)]">{copy.emptyEvents}</p>
          ) : (
            <ul className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
              {filteredEvents.map((ev) => (
                <li key={ev.id} className="p-3 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium text-[var(--ao-ink)]">{ev.summaryText}</span>
                    <StatusPill tone="petrol" label={ev.eventKind} mono />
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--ao-ink-muted)] ao-tabular">
                    <span>{ev.targetRef}</span>
                    <MaskedIdentifierChip label="SHA" maskedValue={ev.metadataSha256} />
                    <span>{new Date(ev.createdAt).toLocaleString()}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="pt-3 border-t border-[var(--ao-border)] grid grid-cols-1 md:grid-cols-3 gap-3"
          >
            <div>
              <label
                htmlFor={refInputId}
                className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1"
              >
                {copy.refLabel}
              </label>
              <input
                id={refInputId}
                type="text"
                required
                value={targetRef}
                onChange={(e) => setTargetRef(e.target.value)}
                className="w-full min-h-11 px-3 rounded-[var(--ao-radius-button)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
              />
            </div>
            <div className="md:col-span-2">
              <label
                htmlFor={summaryInputId}
                className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1"
              >
                {copy.summaryLabel}
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  id={summaryInputId}
                  type="text"
                  required
                  minLength={3}
                  maxLength={240}
                  value={summaryText}
                  onChange={(e) => setSummaryText(e.target.value)}
                  className="flex-1 min-w-[200px] min-h-11 px-3 rounded-[var(--ao-radius-button)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  className="min-h-11"
                  disabled={submitting || summaryText.trim().length < 3}
                >
                  {copy.submitBtn}
                </Button>
              </div>
            </div>
          </form>
        </div>
      )}
    </SurfaceCard>
  );
}

export default V4AgencySettingsOpsPanel;
