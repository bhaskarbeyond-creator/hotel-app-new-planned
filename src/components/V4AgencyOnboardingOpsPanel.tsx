/**
 * AtithiOps V15.08 — V4-09C/D-BATCH2: Agency Onboarding & Statutory Vault Ops Panel
 * Covers 7 destinations:
 *   `agency.onboarding.agreements`, `agency.onboarding.service-cities`, `agency.onboarding.go-live`,
 *   `agency.vault.licences`, `agency.vault.pf-esic`, `agency.vault.insurance`, `agency.vault.audits`.
 */
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  MapPin,
  RefreshCw,
  Shield,
  Umbrella,
} from 'lucide-react';
import * as z from 'zod/mini';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  type ClientSessionUser,
} from '../domain/productApiClient';
import { useI18n, type SupportedLang } from '../i18n';
import { Button, StatusPill, SurfaceCard, ZeroFeeTrustShield } from '../ui';

const nonEmptyStr = z.string().check(z.minLength(1));

const docItemSchema = z.object({
  id: nonEmptyStr,
  agencyUserId: nonEmptyStr,
  docType: nonEmptyStr,
  refMasked: nonEmptyStr,
  expiryDate: nonEmptyStr,
  status: nonEmptyStr,
  createdAt: nonEmptyStr,
});

const scopeEventSchema = z.object({
  id: nonEmptyStr,
  destinationId: nonEmptyStr,
  eventKind: nonEmptyStr,
  targetRef: nonEmptyStr,
  cityCode: z.nullable(z.string()),
  summaryText: nonEmptyStr,
  createdAt: nonEmptyStr,
});

const onboardingResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  agencyScope: nonEmptyStr,
  workerFeePaise: z.literal(0),
  zeroWorkerFee: z.literal(true),
  settlementChannel: z.literal('DIRECT_BANK_DBT'),
  items: z.array(docItemSchema),
  recentEvents: z.array(scopeEventSchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});

export type V4AgencyOnboardingTab =
  | 'agreements'
  | 'service-cities'
  | 'go-live'
  | 'licences'
  | 'pf-esic'
  | 'insurance'
  | 'audits';

export interface V4AgencyOnboardingOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialTab?: V4AgencyOnboardingTab;
  allowedTabs?: readonly V4AgencyOnboardingTab[];
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

interface OnboardingCopy {
  title: string;
  subtitle: string;
  zeroFeeLabel: string;
  authTitle: string;
  authBody: string;
  tabAgreements: string;
  tabCities: string;
  tabGoLive: string;
  tabLicences: string;
  tabPfEsic: string;
  tabInsurance: string;
  tabAudits: string;
  refreshBtn: string;
  loadMoreBtn: string;
  loadingLabel: string;
  emptyDocs: string;
  emptyEvents: string;
  refLabel: string;
  cityLabel: string;
  summaryLabel: string;
  submitBtn: string;
  savedOk: string;
}

const COPY: Record<SupportedLang, OnboardingCopy> = {
  en: {
    title: 'Agency Onboarding, City Hubs & Compliance Vault',
    subtitle: 'Platform agreements (₹0 worker fee), operating cities, go-live gates, and masked statutory compliance packs.',
    zeroFeeLabel: '₹0 Worker Fee · Direct Bank DBT',
    authTitle: 'AGENCY or ADMIN Access Required',
    authBody: 'Onboarding and statutory vault destinations are restricted to verified AGENCY or ADMIN roles.',
    tabAgreements: 'Platform Terms',
    tabCities: 'Operating Cities',
    tabGoLive: 'Go-Live Checklist',
    tabLicences: 'Labour Licences',
    tabPfEsic: 'PF & ESIC Proof',
    tabInsurance: 'Liability Cover',
    tabAudits: 'Audit Findings',
    refreshBtn: 'Refresh',
    loadMoreBtn: 'Load More',
    loadingLabel: 'Loading onboarding and vault records…',
    emptyDocs: 'No masked compliance documents registered for this agency yet.',
    emptyEvents: 'No onboarding or vault attestations logged for this tab yet.',
    refLabel: 'Agreement / Vault Ref',
    cityLabel: 'City Code (e.g. VSP, HYD)',
    summaryLabel: 'Attestation / City / Remediation Note (Zero PII)',
    submitBtn: 'Record Compliance Action',
    savedOk: 'Onboarding / vault record appended.',
  },
  te: {
    title: 'ఏజెన్సీ ఆన్‌బోర్డింగ్, నగరాలు మరియు చట్టపరమైన వాల్ట్',
    subtitle: 'ప్లాట్‌ఫారమ్ ఒప్పందాలు (₹0 కార్మిక రుసుము), నగర హబ్‌లు, గో-లైవ్ మరియు మాస్క్ చేసిన లైసెన్స్ పత్రాలు.',
    zeroFeeLabel: '₹0 కార్మిక రుసుము · నేరుగా బ్యాంక్ DBT',
    authTitle: 'AGENCY లేదా ADMIN అనుమతి అవసరం',
    authBody: 'ఆన్‌బోర్డింగ్ మరియు వాల్ట్ విభాగాలు కేవలం AGENCY లేదా ADMIN ఖాతాలకు మాత్రమే.',
    tabAgreements: 'ప్లాట్‌ఫారమ్ ఒప్పందాలు',
    tabCities: 'నగర హబ్‌లు',
    tabGoLive: 'గో-లైవ్ చెక్‌లిస్ట్',
    tabLicences: 'లేబర్ లైసెన్సులు',
    tabPfEsic: 'PF & ESIC రుజువులు',
    tabInsurance: 'ఇన్సూరెన్స్ కవర్',
    tabAudits: 'ఆడిట్ అంశాలు',
    refreshBtn: 'రిఫ్రెష్',
    loadMoreBtn: 'మరిన్ని లోడ్ చేయండి',
    loadingLabel: 'ఆన్‌బోర్డింగ్ మరియు వాల్ట్ వివరాలు లోడ్ అవుతున్నాయి…',
    emptyDocs: 'ఈ ఏజెన్సీకి మాస్క్ చేసిన పత్రాలు ఇంకా నమోదు కాలేదు.',
    emptyEvents: 'ఈ ట్యాబ్ కోసం అటెస్టేషన్లు ఇంకా నమోదు కాలేదు.',
    refLabel: 'ఒప్పందం / వాల్ట్ రిఫరెన్స్',
    cityLabel: 'నగర కోడ్',
    summaryLabel: 'ధృవీకరణ / నగర సారాంశం (PII లేకుండా)',
    submitBtn: 'సమ్మతి చర్య నమోదు చేయండి',
    savedOk: 'ఆన్‌బోర్డింగ్ / వాల్ట్ రికార్డు భద్రపరచబడింది.',
  },
  hi: {
    title: 'एजेंसी ऑनबोर्डिंग, सेवा शहर एवं अनुपालन वॉल्ट',
    subtitle: 'प्लेटफ़ॉर्म शर्तें (₹0 वर्कर शुल्क), संचालन शहर, गो-लाइव जांच और मास्क किए गए वैधानिक दस्तावेज़।',
    zeroFeeLabel: '₹0 वर्कर शुल्क · डायरेक्ट बैंक DBT',
    authTitle: 'AGENCY या ADMIN अनुमति आवश्यक',
    authBody: 'ऑनबोर्डिंग और वॉल्ट अनुभाग केवल सत्यापित AGENCY या ADMIN उपयोगकर्ताओं के लिए हैं।',
    tabAgreements: 'प्लेटफ़ॉर्म शर्तें',
    tabCities: 'सेवा शहर',
    tabGoLive: 'गो-लाइव चेकलिस्ट',
    tabLicences: 'लेबर लाइसेंस',
    tabPfEsic: 'PF व ESIC प्रमाण',
    tabInsurance: 'बीमा कवर',
    tabAudits: 'ऑडिट निष्कर्ष',
    refreshBtn: 'रीफ्रेश करें',
    loadMoreBtn: 'और लोड करें',
    loadingLabel: 'ऑनबोर्डिंग एवं वॉल्ट रिकॉर्ड लोड हो रहे हैं…',
    emptyDocs: 'इस एजेंसी के लिए कोई मास्क दस्तावेज़ पंजीकृत नहीं है।',
    emptyEvents: 'इस टैब के लिए अभी तक कोई प्रविष्टि दर्ज नहीं है।',
    refLabel: 'अनुबंध / वॉल्ट संदर्भ',
    cityLabel: 'शहर कोड (उदा. VSP, HYD)',
    summaryLabel: 'सत्यापन / सुधार सारांश (शून्य PII)',
    submitBtn: 'अनुपालन अपडेट दर्ज करें',
    savedOk: 'अनुपालन रिकॉर्ड सफलतापूर्वक सहेजा गया।',
  },
};

const TAB_TO_META: Record<V4AgencyOnboardingTab, { dest: string; kind: string }> = {
  agreements: { dest: 'agency.onboarding.agreements', kind: 'AGREEMENT_ATTESTED' },
  'service-cities': { dest: 'agency.onboarding.service-cities', kind: 'SERVICE_CITY_CONFIGURED' },
  'go-live': { dest: 'agency.onboarding.go-live', kind: 'GO_LIVE_CHECKED' },
  licences: { dest: 'agency.vault.licences', kind: 'VAULT_LICENCE_LOGGED' },
  'pf-esic': { dest: 'agency.vault.pf-esic', kind: 'VAULT_PF_ESIC_LOGGED' },
  insurance: { dest: 'agency.vault.insurance', kind: 'VAULT_INSURANCE_LOGGED' },
  audits: { dest: 'agency.vault.audits', kind: 'VAULT_AUDIT_REMEDIATED' },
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

export function V4AgencyOnboardingOpsPanel({
  authToken,
  authUser,
  initialTab = 'agreements',
  allowedTabs,
  onCurrentSessionRevoked,
}: V4AgencyOnboardingOpsPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang] ?? COPY.en;
  const refInputId = useId();
  const cityInputId = useId();
  const summaryInputId = useId();

  const [activeTab, setActiveTab] = useState<V4AgencyOnboardingTab>(() => !allowedTabs || allowedTabs.includes(initialTab) ? initialTab : allowedTabs[0] ?? initialTab);
  const [data, setData] = useState<z.infer<typeof onboardingResponseSchema> | null>(null);
  const [extraDocs, setExtraDocs] = useState<z.infer<typeof docItemSchema>[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [targetRef, setTargetRef] = useState('VAULT-AGREEMENT-01');
  const [cityCode, setCityCode] = useState('VSP');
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
        const res = await fetch(`/api/v1/final-ops/agency/onboarding?${qs.toString()}`, {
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
        const parsed = onboardingResponseSchema.safeParse(json);
        if (!parsed.success) {
          setErrorMsg('INVALID_RESPONSE: Invalid onboarding response');
          return;
        }
        if (cursor) {
          setExtraDocs((prev) => [...prev, ...parsed.data.items]);
        } else {
          setData(parsed.data);
          setExtraDocs([]);
        }
        setNextCursor(parsed.data.nextCursor);
      } catch (e) {
        if (!mountedRef.current) return;
        if (e instanceof Error && e.name === 'AbortError') return;
        setErrorMsg('NETWORK_ERROR: Failed to fetch onboarding vault');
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
          cityCode: cityCode.trim() || null,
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
      if (mountedRef.current) setErrorMsg('NETWORK_ERROR: Failed to record compliance update');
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

  const docs = [...(data?.items ?? []), ...extraDocs];
  const activeDest = TAB_TO_META[activeTab].dest;
  const filteredEvents = (data?.recentEvents ?? []).filter((ev) => ev.destinationId === activeDest);

  const tabs: Array<{ id: V4AgencyOnboardingTab; label: string; icon: React.ReactNode }> = [
    { id: 'agreements', label: copy.tabAgreements, icon: <FileText className="h-4 w-4" /> },
    { id: 'service-cities', label: copy.tabCities, icon: <MapPin className="h-4 w-4" /> },
    { id: 'go-live', label: copy.tabGoLive, icon: <CheckCircle2 className="h-4 w-4" /> },
    { id: 'licences', label: copy.tabLicences, icon: <Shield className="h-4 w-4" /> },
    { id: 'pf-esic', label: copy.tabPfEsic, icon: <ClipboardCheck className="h-4 w-4" /> },
    { id: 'insurance', label: copy.tabInsurance, icon: <Umbrella className="h-4 w-4" /> },
    { id: 'audits', label: copy.tabAudits, icon: <AlertTriangle className="h-4 w-4" /> },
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
        {tabs.filter((t) => !allowedTabs || allowedTabs.includes(t.id)).map((t) => {
          const selected = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-11 rounded-[var(--ao-radius-button)] text-sm font-medium border whitespace-nowrap shrink-0 ${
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
          {docs.length === 0 ? (
            <p className="text-sm text-[var(--ao-ink-muted)]">{copy.emptyDocs}</p>
          ) : (
            <div className="overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
              <table className="w-full text-left text-sm">
                <thead className="bg-[var(--ao-tonal)] text-[var(--ao-ink-soft)]">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">Document</th>
                    <th className="px-3 py-2.5 font-medium">Masked Ref</th>
                    <th className="px-3 py-2.5 font-medium">Expiry</th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ao-border)]">
                  {docs.map((d) => (
                    <tr key={d.id}>
                      <td className="px-3 py-2.5 font-medium text-[var(--ao-ink)]">{d.docType}</td>
                      <td className="px-3 py-2.5 ao-tabular text-[var(--ao-ink-soft)]">{d.refMasked}</td>
                      <td className="px-3 py-2.5 ao-tabular text-[var(--ao-ink-muted)]">{d.expiryDate}</td>
                      <td className="px-3 py-2.5">
                        <StatusPill
                          tone={d.status === 'VERIFIED' ? 'success' : d.status === 'REJECTED' ? 'danger' : 'warn'}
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
                  <div className="text-xs text-[var(--ao-ink-muted)] ao-tabular">
                    {ev.targetRef}
                    {ev.cityCode ? ` · ${ev.cityCode}` : ''} · {new Date(ev.createdAt).toLocaleString()}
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
            <div>
              <label
                htmlFor={cityInputId}
                className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1"
              >
                {copy.cityLabel}
              </label>
              <input
                id={cityInputId}
                type="text"
                value={cityCode}
                onChange={(e) => setCityCode(e.target.value)}
                className="w-full min-h-11 px-3 rounded-[var(--ao-radius-button)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
              />
            </div>
            <div className="md:col-span-3">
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

export default V4AgencyOnboardingOpsPanel;
