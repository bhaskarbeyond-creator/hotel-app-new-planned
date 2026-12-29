/**
 * AtithiOps — Wave V4-08H.2: Team Leads, Captains, Coverage & Agency Reliability Panel
 *
 * Promoted destinations (11):
 *   - ADMIN:  admin.team-leads.roster, admin.team-leads.ratings, admin.team-leads.coverage
 *   - BUYER:  buyer.leads.preferred, buyer.leads.feedback, buyer.agencies.directory
 *   - AGENCY: agency.home.sla-health, agency.leads.assignments, agency.leads.performance,
 *             agency.reliability.hotels, agency.reliability.tier
 *
 * Security, Privacy & Light-Mode Invariants:
 *   - Strictly Light Mode `--ao-*` tokens (zero raw 6-digit hexes, zero dark classes, zero banned utilities).
 *   - M3 k>=5 honesty: NO_DATA and INSUFFICIENT_SAMPLE (<5) never fabricate or coerce to 0.
 *   - Masked entity aliases only (WRK-XXXX, AGN-XXXX); Rs. 0 worker fee forever.
 *   - AbortController + request generation guard + credentials: 'include' + buildCookieRequestHeaders.
 */
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Building2,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Star,
  Users,
} from 'lucide-react';
import * as z from 'zod/mini';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  type ClientSessionUser,
  type ClientUserRole,
} from '../domain/productApiClient';
import { useI18n, type SupportedLang } from '../i18n';
import {
  Button,
  StatusPill,
  SurfaceCard,
  ZeroFeeTrustShield,
  type StatusPillTone,
} from '../ui';

export type ReliabilityView =
  | 'captains'
  | 'coverage'
  | 'partners'
  | 'feedback'
  | 'sla'
  | 'tier';

export type ReliabilityDataState = 'NO_DATA' | 'INSUFFICIENT_SAMPLE' | 'SUFFICIENT';
export type ReliabilityStandingTier =
  | 'UNRATED_INSUFFICIENT_SAMPLE'
  | 'GOLD_STANDING'
  | 'SILVER_STANDING'
  | 'WATCHLIST';

export interface TeamReliabilityPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialView?: ReliabilityView;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

const ZONE_CODE_REGEX = /^[A-Z0-9_-]{2,24}$/;

const cohortMetricSchema = z.object({
  dataState: z.enum(['NO_DATA', 'INSUFFICIENT_SAMPLE', 'SUFFICIENT']),
  suppressed: z.boolean(),
  cohortBand: z.enum(['NONE', '<5', '5-9', '10-24', '25+']),
  sampleSize: z.nullable(z.number()),
  value: z.nullable(z.number()),
});
export type ClientCohortMetric = z.infer<typeof cohortMetricSchema>;

const captainItemSchema = z.object({
  id: z.string(),
  bookingId: z.string(),
  bookingTitle: z.string(),
  roleCode: z.string(),
  startsAt: z.string(),
  workerAlias: z.string(),
  status: z.string(),
  leadOptIn: z.boolean(),
  isColdStart: z.boolean(),
  boosterUnlocked: z.boolean(),
  zoneCode: z.nullable(z.string()),
  venueLabel: z.nullable(z.string()),
  ratingSummary: cohortMetricSchema,
  signalSummary: cohortMetricSchema,
  createdAt: z.string(),
});

const coverageItemSchema = z.object({
  id: z.string(),
  zoneCode: z.string(),
  venueLabel: z.string(),
  radiusMeters: z.number(),
  standbyBand: z.enum(['NONE', '<5', '5-9', '10-24', '25+']),
  standbySuppressed: z.boolean(),
  leadCoverageSummary: cohortMetricSchema,
  createdAt: z.string(),
});

const partnerItemSchema = z.object({
  id: z.string(),
  agencyAlias: z.string(),
  orgLabel: z.string(),
  planTier: z.string(),
  verificationStatus: z.string(),
  verifiedDocsCount: z.number(),
  standingTier: z.enum([
    'UNRATED_INSUFFICIENT_SAMPLE',
    'GOLD_STANDING',
    'SILVER_STANDING',
    'WATCHLIST',
  ]),
  acceptanceSummary: cohortMetricSchema,
  createdAt: z.string(),
});

const feedbackItemSchema = z.object({
  id: z.string(),
  bookingTitle: z.string(),
  roleCode: z.string(),
  startsAt: z.string(),
  feedbackSummary: cohortMetricSchema,
  createdAt: z.string(),
});

const slaSummarySchema = z.object({
  scopeRole: z.string(),
  standingTier: z.enum([
    'UNRATED_INSUFFICIENT_SAMPLE',
    'GOLD_STANDING',
    'SILVER_STANDING',
    'WATCHLIST',
  ]),
  slaScoreSummary: cohortMetricSchema,
  calloutFillSummary: cohortMetricSchema,
  zeroPenaltyStandbyEvents: z.number(),
  verifiedComplianceDocsCount: z.number(),
  kAnonymityMinK: z.number(),
  workerFeePaise: z.literal(0),
});

export const reliabilityResponseSchema = z.object({
  ok: z.literal(true),
  view: z.enum(['captains', 'coverage', 'partners', 'feedback', 'sla', 'tier']),
  kAnonymityMinK: z.number(),
  asOf: z.string(),
  summary: z.optional(slaSummarySchema),
  items: z.array(z.unknown()),
  nextCursor: z.nullable(z.string()),
});

const LOCALE_BY_LANG: Readonly<Record<SupportedLang, string>> = {
  en: 'en-IN',
  te: 'te-IN',
  hi: 'hi-IN',
};

const COPY: Readonly<
  Record<
    SupportedLang,
    {
      liveBadge: string;
      heading: string;
      subtitle: string;
      refresh: string;
      loading: string;
      loadMore: string;
      noDataState: string;
      insufficientSample: string;
      emptyList: string;
      zoneFilterLabel: string;
      zoneFilterPlaceholder: string;
      applyFilter: string;
      clearFilter: string;
      invalidZoneError: string;
      syncedPrefix: string;
      kAnonymityNote: string;
      zeroPenaltyNote: string;
      tabs: Readonly<Record<ReliabilityView, string>>;
      tierLabels: Readonly<Record<ReliabilityStandingTier, string>>;
      labels: {
        role: string;
        zone: string;
        rating: string;
        signals: string;
        optIn: string;
        coldStart: string;
        radius: string;
        standbyBand: string;
        leadCoverage: string;
        verifiedDocs: string;
        acceptance: string;
        tier: string;
        slaScore: string;
        calloutFill: string;
        zeroPenaltyCount: string;
        feedbackScore: string;
      };
    }
  >
> = {
  en: {
    liveBadge: 'Live',
    heading: 'Team Lead & Agency Reliability',
    subtitle:
      'Evidence-backed captain roster, venue zone readiness, approved agency directory, and k>=5 reliability standing.',
    refresh: 'Refresh',
    loading: 'Loading reliability data...',
    loadMore: 'Load more',
    noDataState: 'NO_DATA',
    insufficientSample: 'INSUFFICIENT_SAMPLE (<5)',
    emptyList: 'No tenant reliability records found for this view yet.',
    zoneFilterLabel: 'Zone Filter',
    zoneFilterPlaceholder: 'e.g. BLR_EAST',
    applyFilter: 'Apply',
    clearFilter: 'Clear',
    invalidZoneError: 'Zone code must be 2–24 uppercase letters, numbers, _ or -.',
    syncedPrefix: 'Synced',
    kAnonymityNote: 'Privacy floor k >= 5 enforced: cohorts with <5 records stay unrated instead of showing misleading zeroes.',
    zeroPenaltyNote: 'Worker-safe policy: declined or timed-out standby callouts carry 0 reliability penalty.',
    tabs: {
      captains: 'Captain Roster',
      coverage: 'Zone Coverage',
      partners: 'Approved Agencies',
      feedback: 'Shift Feedback',
      sla: 'SLA Scorecard',
      tier: 'Standing & Tiers',
    },
    tierLabels: {
      UNRATED_INSUFFICIENT_SAMPLE: 'Unrated (<5 events)',
      GOLD_STANDING: 'Gold Standing (>=95%)',
      SILVER_STANDING: 'Silver Standing (>=85%)',
      WATCHLIST: 'Review Watchlist',
    },
    labels: {
      role: 'Role',
      zone: 'Zone',
      rating: 'Shift Rating',
      signals: 'Net Signal',
      optIn: 'Captain Opt-In',
      coldStart: 'Cold-Start Guard',
      radius: 'Gate Radius',
      standbyBand: 'Standby Ready Cohort',
      leadCoverage: 'Captain Coverage',
      verifiedDocs: 'Verified Docs',
      acceptance: 'Quote Acceptance',
      tier: 'Standing Tier',
      slaScore: 'On-Time & Show SLA',
      calloutFill: 'Standby Callout Fill',
      zeroPenaltyCount: 'Zero-Penalty Standby Responses',
      feedbackScore: 'Verified Rating',
    },
  },
  te: {
    liveBadge: 'లైవ్',
    heading: 'టీమ్ లీడ్ & ఏజెన్సీ విశ్వసనీయత',
    subtitle:
      'కెప్టెన్ జాబితా, జోన్ సిద్ధత, ఆమోదిత ఏజెన్సీలు మరియు k>=5 విశ్వసనీయత స్థితి.',
    refresh: 'రిఫ్రెష్',
    loading: 'విశ్వసనీయత డేటా లోడ్ అవుతోంది...',
    loadMore: 'మరిన్ని చూడండి',
    noDataState: 'NO_DATA',
    insufficientSample: 'INSUFFICIENT_SAMPLE (<5)',
    emptyList: 'ఈ వీక్షణకు ఇంకా విశ్వసనీయత రికార్డులు లేవు.',
    zoneFilterLabel: 'జోన్ ఫిల్టర్',
    zoneFilterPlaceholder: 'ఉదా. BLR_EAST',
    applyFilter: 'వర్తింపజేయి',
    clearFilter: 'క్లియర్',
    invalidZoneError: 'జోన్ కోడ్ 2–24 అక్షరాలు, సంఖ్యలు, _ లేదా - ఉండాలి.',
    syncedPrefix: 'సింక్ అయిన సమయం',
    kAnonymityNote: 'k >= 5 నియమం: 5 కంటే తక్కువ రికార్డులు ఉంటే సున్నా కాకుండా స్పష్టమైన స్థితి చూపబడుతుంది.',
    zeroPenaltyNote: 'కార్మిక భద్రత: తిరస్కరించిన స్టాండ్‌బై ఆఫర్‌లకు ఎటువంటి పెనాల్టీ లేదు (0).',
    tabs: {
      captains: 'కెప్టెన్ జాబితా',
      coverage: 'జోన్ కవరేజ్',
      partners: 'ఆమోదిత ఏజెన్సీలు',
      feedback: 'షిఫ్ట్ ఫీడ్‌బ్యాక్',
      sla: 'SLA స్కోర్‌కార్డ్',
      tier: 'స్థాయి & టైర్',
    },
    tierLabels: {
      UNRATED_INSUFFICIENT_SAMPLE: 'రేటింగ్ లేదు (<5)',
      GOLD_STANDING: 'గోల్డ్ స్థాయి (>=95%)',
      SILVER_STANDING: 'సిల్వర్ స్థాయి (>=85%)',
      WATCHLIST: 'సమీక్ష జాబితా',
    },
    labels: {
      role: 'పాత్ర',
      zone: 'జోన్',
      rating: 'షిఫ్ట్ రేటింగ్',
      signals: 'నెట్ సిగ్నల్',
      optIn: 'కెప్టెన్ ఆప్ట్-ఇన్',
      coldStart: 'కోల్డ్-స్టార్ట్',
      radius: 'గేట్ పరిధి',
      standbyBand: 'స్టాండ్‌బై కోహోర్ట్',
      leadCoverage: 'కెప్టెన్ కవరేజ్',
      verifiedDocs: 'ధృవీకరించిన పత్రాలు',
      acceptance: 'కోట్ అంగీకారం',
      tier: 'స్థాయి',
      slaScore: 'సమయపాలన SLA',
      calloutFill: 'స్టాండ్‌బై పూరింపు',
      zeroPenaltyCount: 'సున్నా-పెనాల్టీ ప్రతిస్పందనలు',
      feedbackScore: 'సగటు రేటింగ్',
    },
  },
  hi: {
    liveBadge: 'लाइव',
    heading: 'टीम लीड और एजेंसी विश्वसनीयता',
    subtitle:
      'कैप्टन सूची, ज़ोन तैयारी, स्वीकृत एजेंसियां और k>=5 विश्वसनीयता स्थिति।',
    refresh: 'रीफ़्रेश',
    loading: 'विश्वसनीयता डेटा लोड हो रहा है...',
    loadMore: 'और लोड करें',
    noDataState: 'NO_DATA',
    insufficientSample: 'INSUFFICIENT_SAMPLE (<5)',
    emptyList: 'इस दृश्य के लिए अभी कोई विश्वसनीयता रिकॉर्ड नहीं मिला।',
    zoneFilterLabel: 'ज़ोन फ़िल्टर',
    zoneFilterPlaceholder: 'जैसे BLR_EAST',
    applyFilter: 'लागू करें',
    clearFilter: 'साफ़ करें',
    invalidZoneError: 'ज़ोन कोड 2–24 बड़े अक्षर, अंक, _ या - का होना चाहिए।',
    syncedPrefix: 'सिंक समय',
    kAnonymityNote: 'गोपनीयता नियम k >= 5: 5 से कम घटनाओं पर 0 के बजाय अपर्याप्त सैंपल दिखाया जाता है।',
    zeroPenaltyNote: 'वर्कर सुरक्षा: अस्वीकृत या समय-समाप्त स्टैंडबाय कॉलआउट पर 0 दंड लागू है।',
    tabs: {
      captains: 'कैप्टन सूची',
      coverage: 'ज़ोन कवरेज',
      partners: 'स्वीकृत एजेंसियां',
      feedback: 'शिफ्ट फीडबैक',
      sla: 'SLA स्कोरकार्ड',
      tier: 'स्तर और टियर',
    },
    tierLabels: {
      UNRATED_INSUFFICIENT_SAMPLE: 'अनरेटेड (<5)',
      GOLD_STANDING: 'गोल्ड स्तर (>=95%)',
      SILVER_STANDING: 'सिल्वर स्तर (>=85%)',
      WATCHLIST: 'समीक्षा सूची',
    },
    labels: {
      role: 'भूमिका',
      zone: 'ज़ोन',
      rating: 'शिफ्ट रेटिंग',
      signals: 'नेट सिग्नल',
      optIn: 'कैप्टन सहमति',
      coldStart: 'कोल्ड-स्टार्ट सुरक्षा',
      radius: 'गेट दायरा',
      standbyBand: 'स्टैंडबाय बैंड',
      leadCoverage: 'कैप्टन कवरेज',
      verifiedDocs: 'सत्यापित दस्तावेज़',
      acceptance: 'कोट स्वीकृति',
      tier: 'स्टैंडिंग टियर',
      slaScore: 'समयबद्धता SLA',
      calloutFill: 'कॉलआउट पूर्ति',
      zeroPenaltyCount: 'शून्य-दंड प्रतिक्रियाएं',
      feedbackScore: 'सत्यापित रेटिंग',
    },
  },
};

export function allowedViewsForRole(role: ClientUserRole | undefined): readonly ReliabilityView[] {
  if (role === 'ADMIN') return ['captains', 'coverage', 'partners', 'feedback', 'sla', 'tier'];
  if (role === 'BUYER') return ['captains', 'coverage', 'partners', 'feedback'];
  if (role === 'AGENCY') return ['captains', 'coverage', 'feedback', 'sla', 'tier'];
  return [];
}

export function formatCohortMetricDisplay(
  metric: ClientCohortMetric,
  kind: 'bps_pct' | 'score_x100' | 'bps_raw',
  copy: { noDataState: string; insufficientSample: string }
): { text: string; tone: StatusPillTone } {
  if (metric.dataState === 'NO_DATA') {
    return { text: copy.noDataState, tone: 'neutral' };
  }
  if (metric.dataState === 'INSUFFICIENT_SAMPLE' || metric.suppressed || metric.value === null) {
    return { text: copy.insufficientSample, tone: 'warn' };
  }
  if (kind === 'bps_pct') {
    const pct = (metric.value / 100).toFixed(1);
    return {
      text: `${pct}% (n=${metric.sampleSize ?? '?'})`,
      tone: metric.value >= 9000 ? 'success' : metric.value >= 7500 ? 'petrol' : 'warn',
    };
  }
  if (kind === 'score_x100') {
    const score = (metric.value / 100).toFixed(2);
    return {
      text: `${score} / 5 (n=${metric.sampleSize ?? '?'})`,
      tone: metric.value >= 420 ? 'success' : 'petrol',
    };
  }
  return {
    text: `${metric.value} bps (n=${metric.sampleSize ?? '?'})`,
    tone: metric.value >= 0 ? 'success' : 'warn',
  };
}

function tierTone(tier: ReliabilityStandingTier): StatusPillTone {
  if (tier === 'GOLD_STANDING') return 'success';
  if (tier === 'SILVER_STANDING') return 'petrol';
  if (tier === 'WATCHLIST') return 'danger';
  return 'warn';
}

function formatIsoIst(iso: string, lang: SupportedLang): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  try {
    return new Intl.DateTimeFormat(LOCALE_BY_LANG[lang] ?? 'en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Kolkata',
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

export function TeamReliabilityPanel({
  authToken,
  authUser,
  initialView = 'captains',
  onCurrentSessionRevoked,
}: TeamReliabilityPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang] ?? COPY.en;
  const headingId = useId();

  const allowedTabs = useMemo(() => allowedViewsForRole(authUser?.role), [authUser?.role]);
  const safeInitial = allowedTabs.includes(initialView) ? initialView : (allowedTabs[0] ?? 'captains');

  const [activeView, setActiveView] = useState<ReliabilityView>(safeInitial);
  useEffect(() => {
    setActiveView(allowedTabs.includes(initialView) ? initialView : (allowedTabs[0] ?? 'captains'));
  }, [initialView, allowedTabs]);

  const [zoneDraft, setZoneDraft] = useState('');
  const [appliedZone, setAppliedZone] = useState('');
  const [zoneError, setZoneError] = useState<string | null>(null);

  const [items, setItems] = useState<unknown[]>([]);
  const [summary, setSummary] = useState<z.infer<typeof slaSummarySchema> | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [asOf, setAsOf] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const genRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const fetchReliability = useCallback(
    async (view: ReliabilityView, cursorArg: string | null, append: boolean, zoneArg: string) => {
      if (allowedTabs.length === 0) return;
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const myGen = ++genRef.current;

      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setErrorMsg(null);
      }

      try {
        const qs = new URLSearchParams({ view, limit: '20' });
        if (cursorArg) qs.set('cursor', cursorArg);
        if (zoneArg && (view === 'captains' || view === 'coverage')) {
          qs.set('zoneCode', zoneArg);
        }
        const res = await fetch(`/api/v1/standby-callouts/reliability?${qs.toString()}`, {
          method: 'GET',
          credentials: 'include',
          headers: buildCookieRequestHeaders({
            method: 'GET',
            extraHeaders: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
          }),
          signal: ctrl.signal,
        });
        const json: unknown = await res.json().catch(() => ({}));
        if (ctrl.signal.aborted || myGen !== genRef.current) return;

        if (!res.ok) {
          const obj = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
          const code = typeof obj.code === 'string' ? obj.code : `HTTP_${res.status}`;
          const message = typeof obj.error === 'string' ? obj.error : `Request failed (${code})`;
          if (shouldClearSessionForAuthError(res.status, code)) {
            onCurrentSessionRevoked?.({
              status: res.status,
              code,
              message: formatReauthBannerMessage(code),
            });
            return;
          }
          setErrorMsg(`${code}: ${message}`);
          return;
        }

        const parsed = reliabilityResponseSchema.safeParse(json);
        if (!parsed.success) {
          setErrorMsg('VALIDATION_FAILED: Unexpected reliability payload shape.');
          return;
        }
        setAsOf(parsed.data.asOf);
        setNextCursor(parsed.data.nextCursor);
        setSummary(parsed.data.summary ?? null);
        setItems((prev) => (append ? [...prev, ...parsed.data.items] : parsed.data.items));
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError' || myGen !== genRef.current) return;
        setErrorMsg('NETWORK_ERROR: Unable to load reliability records.');
      } finally {
        if (myGen === genRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [allowedTabs.length, authToken, onCurrentSessionRevoked]
  );

  useEffect(() => {
    void fetchReliability(activeView, null, false, appliedZone);
    return () => {
      abortRef.current?.abort();
    };
  }, [activeView, appliedZone, fetchReliability]);

  const handleApplyZone = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = zoneDraft.trim().toUpperCase();
    if (cleaned && !ZONE_CODE_REGEX.test(cleaned)) {
      setZoneError(copy.invalidZoneError);
      return;
    }
    setZoneError(null);
    setAppliedZone(cleaned);
  };

  if (allowedTabs.length === 0) {
    return (
      <SurfaceCard elevation={1} padding="md">
        <p className="text-sm text-[var(--ao-danger-fg)]">
          This reliability workspace is restricted to Hotel Buyers, Staffing Agencies, and Operations Admins.
        </p>
      </SurfaceCard>
    );
  }

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-5"
      data-testid="team-reliability-panel"
    >
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill tone="petrol" label={copy.liveBadge} />
              <h2 id={headingId} className="ao-editorial-h1 text-xl text-[var(--ao-ink)]">
                {copy.heading}
              </h2>
            </div>
            <p className="text-xs text-[var(--ao-ink-soft)]">{copy.subtitle}</p>
            {asOf && (
              <p className="text-xs text-[var(--ao-muted)] tabular-nums">
                {copy.syncedPrefix}: {formatIsoIst(asOf, lang)} IST
              </p>
            )}
          </div>
          <Button
            type="button"
            variant="secondary"
            className="min-h-11 shrink-0"
            leftIcon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
            disabled={loading}
            onClick={() => void fetchReliability(activeView, null, false, appliedZone)}
          >
            {copy.refresh}
          </Button>
        </div>

        <ZeroFeeTrustShield compact />

        <div className="rounded-lg border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] px-3 py-2 text-xs text-[var(--ao-ink-soft)] space-y-1">
          <p>{copy.kAnonymityNote}</p>
          <p>{copy.zeroPenaltyNote}</p>
        </div>

        <nav aria-label={copy.heading} className="flex flex-wrap gap-2">
          {allowedTabs.map((tab) => {
            const selected = activeView === tab;
            return (
              <Button
                key={tab}
                type="button"
                variant={selected ? 'primary' : 'secondary'}
                aria-pressed={selected}
                className="min-h-11 text-xs"
                onClick={() => setActiveView(tab)}
                data-testid={`reliability-tab-${tab}`}
              >
                {copy.tabs[tab]}
              </Button>
            );
          })}
        </nav>

        {(activeView === 'captains' || activeView === 'coverage') && (
          <form onSubmit={handleApplyZone} className="flex flex-wrap items-end gap-2 pt-1">
            <div className="space-y-1">
              <label htmlFor={`${headingId}-zone`} className="block text-xs font-medium text-[var(--ao-ink)]">
                {copy.zoneFilterLabel}
              </label>
              <input
                id={`${headingId}-zone`}
                type="text"
                value={zoneDraft}
                onChange={(e) => setZoneDraft(e.target.value)}
                placeholder={copy.zoneFilterPlaceholder}
                className="min-h-11 rounded-md border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
              />
            </div>
            <Button type="submit" variant="secondary" className="min-h-11">
              {copy.applyFilter}
            </Button>
            {appliedZone && (
              <Button
                type="button"
                variant="tertiary"
                className="min-h-11"
                onClick={() => {
                  setZoneDraft('');
                  setAppliedZone('');
                  setZoneError(null);
                }}
              >
                {copy.clearFilter}
              </Button>
            )}
            {zoneError && (
              <p role="alert" className="w-full text-xs text-[var(--ao-danger-fg)]">
                {zoneError}
              </p>
            )}
          </form>
        )}
      </SurfaceCard>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] p-3 text-xs text-[var(--ao-danger-fg)]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {loading && (
        <SurfaceCard elevation={1} padding="md">
          <p role="status" aria-live="polite" className="text-sm text-[var(--ao-ink-soft)]">
            {copy.loading}
          </p>
        </SurfaceCard>
      )}

      {!loading && (activeView === 'sla' || activeView === 'tier') && summary && (
        <SurfaceCard elevation={1} padding="md" className="space-y-4" data-testid="reliability-sla-summary">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Award className="h-5 w-5 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h3 className="text-base font-semibold text-[var(--ao-ink)]">{copy.labels.tier}</h3>
            </div>
            <StatusPill tone={tierTone(summary.standingTier)} label={copy.tierLabels[summary.standingTier]} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {(() => {
              const slaDisp = formatCohortMetricDisplay(summary.slaScoreSummary, 'bps_pct', copy);
              const fillDisp = formatCohortMetricDisplay(summary.calloutFillSummary, 'bps_pct', copy);
              return (
                <>
                  <div className="rounded-lg border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3 space-y-1">
                    <p className="text-xs text-[var(--ao-ink-soft)]">{copy.labels.slaScore}</p>
                    <StatusPill tone={slaDisp.tone} label={slaDisp.text} />
                  </div>
                  <div className="rounded-lg border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3 space-y-1">
                    <p className="text-xs text-[var(--ao-ink-soft)]">{copy.labels.calloutFill}</p>
                    <StatusPill tone={fillDisp.tone} label={fillDisp.text} />
                  </div>
                  <div className="rounded-lg border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3 space-y-1">
                    <p className="text-xs text-[var(--ao-ink-soft)]">{copy.labels.zeroPenaltyCount}</p>
                    <p className="text-sm font-semibold text-[var(--ao-ink)] tabular-nums">
                      {summary.zeroPenaltyStandbyEvents}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3 space-y-1">
                    <p className="text-xs text-[var(--ao-ink-soft)]">{copy.labels.verifiedDocs}</p>
                    <p className="text-sm font-semibold text-[var(--ao-ink)] tabular-nums">
                      {summary.verifiedComplianceDocsCount}
                    </p>
                  </div>
                </>
              );
            })()}
          </div>
        </SurfaceCard>
      )}

      {!loading && activeView !== 'sla' && activeView !== 'tier' && items.length === 0 && !errorMsg && (
        <SurfaceCard elevation={1} padding="md">
          <p className="text-sm text-[var(--ao-ink-soft)]">{copy.emptyList}</p>
        </SurfaceCard>
      )}

      {!loading && activeView === 'captains' && items.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3" data-testid="reliability-captains-list">
          {items.map((raw, idx) => {
            const parsed = captainItemSchema.safeParse(raw);
            if (!parsed.success) return null;
            const c = parsed.data;
            const ratingDisp = formatCohortMetricDisplay(c.ratingSummary, 'score_x100', copy);
            const sigDisp = formatCohortMetricDisplay(c.signalSummary, 'bps_raw', copy);
            return (
              <SurfaceCard key={`${c.id}-${idx}`} elevation={1} padding="md" className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <Users className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
                      <span className="font-mono text-sm font-semibold text-[var(--ao-ink)]">
                        {c.workerAlias}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--ao-ink-soft)] mt-0.5">
                      {c.bookingTitle || 'Shift Assignment'} · {c.roleCode}
                    </p>
                  </div>
                  <StatusPill tone={c.status === 'COMPLETED' ? 'success' : 'petrol'} label={c.status} />
                </div>
                <div className="flex flex-wrap gap-2 text-xs">
                  <StatusPill tone={ratingDisp.tone} label={`${copy.labels.rating}: ${ratingDisp.text}`} />
                  <StatusPill tone={sigDisp.tone} label={`${copy.labels.signals}: ${sigDisp.text}`} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ao-border)] pt-2 text-xs text-[var(--ao-muted)]">
                  <span>
                    {copy.labels.zone}: {c.zoneCode ?? copy.noDataState}
                  </span>
                  <span>
                    {copy.labels.optIn}: {c.leadOptIn ? 'YES' : 'NO'} ·{' '}
                    {copy.labels.coldStart}: {c.isColdStart ? 'ACTIVE' : 'CLEARED'}
                  </span>
                </div>
              </SurfaceCard>
            );
          })}
        </div>
      )}

      {!loading && activeView === 'coverage' && items.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3" data-testid="reliability-coverage-list">
          {items.map((raw, idx) => {
            const parsed = coverageItemSchema.safeParse(raw);
            if (!parsed.success) return null;
            const zItem = parsed.data;
            const covDisp = formatCohortMetricDisplay(zItem.leadCoverageSummary, 'bps_pct', copy);
            const standbyLabel =
              zItem.standbyBand === 'NONE'
                ? copy.noDataState
                : zItem.standbySuppressed
                  ? copy.insufficientSample
                  : `${zItem.standbyBand}`;
            return (
              <SurfaceCard key={`${zItem.id}-${idx}`} elevation={1} padding="md" className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <MapPin className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
                      <span className="font-semibold text-sm text-[var(--ao-ink)]">
                        {zItem.venueLabel}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--ao-ink-soft)] font-mono mt-0.5">
                      {zItem.zoneCode} · {copy.labels.radius}: {zItem.radiusMeters}m
                    </p>
                  </div>
                  <StatusPill
                    tone={zItem.standbySuppressed ? 'warn' : zItem.standbyBand === 'NONE' ? 'neutral' : 'success'}
                    label={`${copy.labels.standbyBand}: ${standbyLabel}`}
                  />
                </div>
                <div className="flex flex-wrap gap-2 text-xs">
                  <StatusPill tone={covDisp.tone} label={`${copy.labels.leadCoverage}: ${covDisp.text}`} />
                </div>
              </SurfaceCard>
            );
          })}
        </div>
      )}

      {!loading && activeView === 'partners' && items.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3" data-testid="reliability-partners-list">
          {items.map((raw, idx) => {
            const parsed = partnerItemSchema.safeParse(raw);
            if (!parsed.success) return null;
            const p = parsed.data;
            const accDisp = formatCohortMetricDisplay(p.acceptanceSummary, 'bps_pct', copy);
            return (
              <SurfaceCard key={`${p.id}-${idx}`} elevation={1} padding="md" className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <Building2 className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
                      <span className="font-semibold text-sm text-[var(--ao-ink)]">{p.orgLabel}</span>
                    </div>
                    <p className="text-xs font-mono text-[var(--ao-muted)] mt-0.5">
                      {p.agencyAlias} · {p.planTier}
                    </p>
                  </div>
                  <StatusPill tone={tierTone(p.standingTier)} label={copy.tierLabels[p.standingTier]} />
                </div>
                <div className="flex flex-wrap gap-2 text-xs">
                  <StatusPill
                    tone={p.verificationStatus === 'APPROVED' ? 'success' : 'neutral'}
                    icon={<ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />}
                    label={`${p.verificationStatus} (${copy.labels.verifiedDocs}: ${p.verifiedDocsCount})`}
                  />
                  <StatusPill tone={accDisp.tone} label={`${copy.labels.acceptance}: ${accDisp.text}`} />
                </div>
              </SurfaceCard>
            );
          })}
        </div>
      )}

      {!loading && activeView === 'feedback' && items.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3" data-testid="reliability-feedback-list">
          {items.map((raw, idx) => {
            const parsed = feedbackItemSchema.safeParse(raw);
            if (!parsed.success) return null;
            const f = parsed.data;
            const fbDisp = formatCohortMetricDisplay(f.feedbackSummary, 'score_x100', copy);
            return (
              <SurfaceCard key={`${f.id}-${idx}`} elevation={1} padding="md" className="space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <Star className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
                      <span className="text-sm font-semibold text-[var(--ao-ink)]">{f.bookingTitle}</span>
                    </div>
                    <p className="text-xs text-[var(--ao-ink-soft)] mt-0.5">
                      {f.roleCode} · {formatIsoIst(f.startsAt, lang)} IST
                    </p>
                  </div>
                  <StatusPill tone={fbDisp.tone} label={`${copy.labels.feedbackScore}: ${fbDisp.text}`} />
                </div>
              </SurfaceCard>
            );
          })}
        </div>
      )}

      {nextCursor && (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="secondary"
            className="min-h-11"
            disabled={loadingMore}
            onClick={() => void fetchReliability(activeView, nextCursor, true, appliedZone)}
          >
            {copy.loadMore}
          </Button>
        </div>
      )}
    </section>
  );
}

export default TeamReliabilityPanel;
