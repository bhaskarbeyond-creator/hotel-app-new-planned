/**
 * AtithiOps V15.08 — V4-09C/D-BATCH2: Agency Home Ops Panel
 * Covers: `agency.home.urgent-fill`, `agency.home.check-in-live`,
 *         `agency.home.notifications`, `agency.home.handover`.
 *
 * Security & UI Invariants:
 *   - Light Mode `--ao-*` CSS tokens ONLY; zero raw hexes, zero dark classes, zero banned utilities.
 *   - Zero browser web-storage; React memory only.
 *   - Strictly AGENCY own-scope + ADMIN; zero fake data offline/503.
 *   - Rs. 0 worker fee + Direct Bank DBT trust banner; EN / TE / HI copy.
 */
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Bell, ClipboardCheck, Clock, RefreshCw, Users } from 'lucide-react';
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

const urgentGapSchema = z.object({
  bookingId: nonEmptyStr,
  title: nonEmptyStr,
  roleCode: nonEmptyStr,
  headcount: safeNonNegInt,
  filledSeats: safeNonNegInt,
  gapSeats: safeNonNegInt,
  startsAt: nonEmptyStr,
  endsAt: nonEmptyStr,
  status: nonEmptyStr,
});

const liveCheckInSchema = z.object({
  id: nonEmptyStr,
  bookingId: nonEmptyStr,
  assignmentId: nonEmptyStr,
  workerId: nonEmptyStr,
  workerLabel: nonEmptyStr,
  eventType: nonEmptyStr,
  recordedAt: nonEmptyStr,
});

const scopeEventSchema = z.object({
  id: nonEmptyStr,
  tenantId: nonEmptyStr,
  agencyUserId: nonEmptyStr,
  actorUserId: nonEmptyStr,
  actorRole: nonEmptyStr,
  destinationId: nonEmptyStr,
  eventKind: nonEmptyStr,
  targetRef: nonEmptyStr,
  cityCode: z.nullable(z.string()),
  summaryText: nonEmptyStr,
  metadataSha256: nonEmptyStr,
  workerFeePaise: z.literal(0),
  settlementChannel: z.literal('DIRECT_BANK_DBT'),
  createdAt: nonEmptyStr,
});

const homeResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  agencyScope: nonEmptyStr,
  workerFeePaise: z.literal(0),
  zeroWorkerFee: z.literal(true),
  settlementChannel: z.literal('DIRECT_BANK_DBT'),
  urgentGaps: z.array(urgentGapSchema),
  liveCheckIns: z.array(liveCheckInSchema),
  items: z.array(scopeEventSchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});

export type V4AgencyHomeTab = 'urgent-fill' | 'check-in-live' | 'notifications' | 'handover';

export interface V4AgencyHomeOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialTab?: V4AgencyHomeTab;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

interface HomeCopy {
  title: string;
  subtitle: string;
  zeroFeeLabel: string;
  authTitle: string;
  authBody: string;
  tabUrgent: string;
  tabLive: string;
  tabFeed: string;
  tabHandover: string;
  refreshBtn: string;
  loadMoreBtn: string;
  loadingLabel: string;
  emptyUrgent: string;
  emptyLive: string;
  emptyEvents: string;
  targetRefLabel: string;
  cityCodeLabel: string;
  summaryLabel: string;
  submitHandoverBtn: string;
  submittingLabel: string;
  seatsGapLabel: string;
  recordedAtLabel: string;
  savedOk: string;
}

const COPY: Record<SupportedLang, HomeCopy> = {
  en: {
    title: 'Agency Dispatch Command & Handover',
    subtitle: 'Own-scope 24h urgent gaps, live QR gate arrivals, dispatch alerts, and shift handover journal.',
    zeroFeeLabel: '₹0 Worker Fee · Direct Bank DBT',
    authTitle: 'AGENCY or ADMIN Access Required',
    authBody: 'Agency Home command views are restricted to verified AGENCY own-scope or ADMIN principals.',
    tabUrgent: 'Urgent Gaps',
    tabLive: 'Live Arrival Pulse',
    tabFeed: 'Dispatch Feed',
    tabHandover: 'Desk Handover',
    refreshBtn: 'Refresh',
    loadMoreBtn: 'Load More',
    loadingLabel: 'Loading agency dispatch command data…',
    emptyUrgent: 'No urgent unfilled shift gaps detected in your scope.',
    emptyLive: 'No QR check-in events recorded yet for active agency seats.',
    emptyEvents: 'No dispatch feed or handover entries logged yet.',
    targetRefLabel: 'Shift / Desk Reference',
    cityCodeLabel: 'City Hub Code',
    summaryLabel: 'Handover / Gap Summary (Zero PII)',
    submitHandoverBtn: 'Log Agency Desk Event',
    submittingLabel: 'Saving…',
    seatsGapLabel: 'Seats Open',
    recordedAtLabel: 'Recorded',
    savedOk: 'Own-scope agency event recorded to append-only ledger.',
  },
  te: {
    title: 'ఏజెన్సీ డిస్పాచ్ కమాండ్ మరియు హ్యాండోవర్',
    subtitle: 'మీ పరిధిలోని 24గం అత్యవసర ఖాళీలు, లైవ్ QR హాజరు, డిస్పాచ్ అప్‌డేట్లు మరియు షిఫ్ట్ హ్యాండోవర్.',
    zeroFeeLabel: '₹0 కార్మిక రుసుము · నేరుగా బ్యాంక్ DBT',
    authTitle: 'AGENCY లేదా ADMIN అనుమతి అవసరం',
    authBody: 'ఈ ఏజెన్సీ హోమ్ వీక్షణ కేవలం AGENCY లేదా ADMIN ఖాతాలకు మాత్రమే అందుబాటులో ఉంటుంది.',
    tabUrgent: 'అత్యవసర ఖాళీలు',
    tabLive: 'లైవ్ రాక పల్స్',
    tabFeed: 'డిస్పాచ్ ఫీడ్',
    tabHandover: 'డెస్క్ హ్యాండోవర్',
    refreshBtn: 'రిఫ్రెష్',
    loadMoreBtn: 'మరిన్ని లోడ్ చేయండి',
    loadingLabel: 'ఏజెన్సీ డిస్పాచ్ వివరాలు లోడ్ అవుతున్నాయి…',
    emptyUrgent: 'మీ పరిధిలో అత్యవసర ఖాళీలు లేవు.',
    emptyLive: 'సక్రియ సీట్లకు QR చెక్-ఇన్ సంఘటనలు ఇంకా నమోదు కాలేదు.',
    emptyEvents: 'డిస్పాచ్ ఫీడ్ లేదా హ్యాండోవర్ ఎంట్రీలు ఇంకా లేవు.',
    targetRefLabel: 'షిఫ్ట్ / డెస్క్ రిఫరెన్స్',
    cityCodeLabel: 'నగర హబ్ కోడ్',
    summaryLabel: 'హ్యాండోవర్ / ఖాళీ సారాంశం (PII లేకుండా)',
    submitHandoverBtn: 'ఏజెన్సీ ఈవెంట్ నమోదు చేయండి',
    submittingLabel: 'భద్రపరుస్తోంది…',
    seatsGapLabel: 'ఖాళీ సీట్లు',
    recordedAtLabel: 'నమోదు సమయం',
    savedOk: 'ఏజెన్సీ ఈవెంట్ అపెండ్-ఓన్లీ లెడ్జర్‌లో భద్రపరచబడింది.',
  },
  hi: {
    title: 'एजेंसी डिस्पैच कमांड एवं हैंडओवर',
    subtitle: 'अपने दायरे के 24 घंटे के तत्काल गैप, लाइव QR उपस्थिति, डिस्पैच फ़ीड और डेस्क हैंडओवर।',
    zeroFeeLabel: '₹0 वर्कर शुल्क · डायरेक्ट बैंक DBT',
    authTitle: 'AGENCY या ADMIN अनुमति आवश्यक',
    authBody: 'यह एजेंसी होम दृश्य केवल सत्यापित AGENCY या ADMIN उपयोगकर्ताओं के लिए सीमित है।',
    tabUrgent: 'तत्काल गैप',
    tabLive: 'लाइव आगमन पल्स',
    tabFeed: 'डिस्पैच फ़ीड',
    tabHandover: 'डेस्क हैंडओवर',
    refreshBtn: 'रीफ्रेश करें',
    loadMoreBtn: 'और लोड करें',
    loadingLabel: 'एजेंसी डिस्पैच डेटा लोड हो रहा है…',
    emptyUrgent: 'आपके दायरे में कोई तत्काल खाली सीट नहीं है।',
    emptyLive: 'सक्रिय एजेंसी सीटों के लिए अभी कोई QR चेक-इन दर्ज नहीं है।',
    emptyEvents: 'अभी कोई डिस्पैच फ़ीड या हैंडओवर प्रविष्टि दर्ज नहीं है।',
    targetRefLabel: 'शिफ्ट / डेस्क संदर्भ',
    cityCodeLabel: 'सिटी हब कोड',
    summaryLabel: 'हैंडओवर / गैप सारांश (शून्य PII)',
    submitHandoverBtn: 'एजेंसी इवेंट दर्ज करें',
    submittingLabel: 'सहेजा जा रहा है…',
    seatsGapLabel: 'खाली सीटें',
    recordedAtLabel: 'दर्ज समय',
    savedOk: 'एजेंसी इवेंट अपेंड-ओनली लेज़र में सहेजा गया।',
  },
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

export function V4AgencyHomeOpsPanel({
  authToken,
  authUser,
  initialTab = 'urgent-fill',
  onCurrentSessionRevoked,
}: V4AgencyHomeOpsPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang] ?? COPY.en;
  const targetInputId = useId();
  const cityInputId = useId();
  const summaryInputId = useId();

  const [activeTab, setActiveTab] = useState<V4AgencyHomeTab>(initialTab);
  const [data, setData] = useState<z.infer<typeof homeResponseSchema> | null>(null);
  const [extraItems, setExtraItems] = useState<z.infer<typeof scopeEventSchema>[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [targetRef, setTargetRef] = useState('DESK-HANDOVER-01');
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
        const res = await fetch(`/api/v1/final-ops/agency/home?${qs.toString()}`, {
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
        const parsed = homeResponseSchema.safeParse(json);
        if (!parsed.success) {
          setErrorMsg('INVALID_RESPONSE: Response schema validation failed');
          return;
        }
        if (cursor) {
          setExtraItems((prev) => [...prev, ...parsed.data.items]);
        } else {
          setData(parsed.data);
          setExtraItems([]);
        }
        setNextCursor(parsed.data.nextCursor);
      } catch (e) {
        if (!mountedRef.current) return;
        if (e instanceof Error && e.name === 'AbortError') return;
        setErrorMsg('NETWORK_ERROR: Could not reach agency home API');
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

  const handleLogEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthorized || !authUser) return;
    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);

    const destByTab: Record<V4AgencyHomeTab, { dest: string; kind: string }> = {
      'urgent-fill': { dest: 'agency.home.urgent-fill', kind: 'URGENT_GAP_FLAGGED' },
      'check-in-live': { dest: 'agency.home.check-in-live', kind: 'CHECKIN_PULSE_LOGGED' },
      notifications: { dest: 'agency.home.notifications', kind: 'NOTIFICATION_ACKED' },
      handover: { dest: 'agency.home.handover', kind: 'HANDOVER_LOGGED' },
    };
    const meta = destByTab[activeTab];

    try {
      const headers = buildCookieRequestHeaders({
        method: 'POST',
        includeCsrf: true,
        hasJsonBody: true,
        ...(authToken ? { extraHeaders: { Authorization: `Bearer ${authToken}` } } : {}),
      });
      const res = await fetch('/api/v1/final-ops/agency/events', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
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
      if (mountedRef.current) setErrorMsg('NETWORK_ERROR: Could not submit agency event');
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

  const allEvents = [...(data?.items ?? []), ...extraItems];
  const filteredEvents = allEvents.filter((ev) => {
    if (activeTab === 'notifications') return ev.destinationId === 'agency.home.notifications';
    if (activeTab === 'handover') return ev.destinationId === 'agency.home.handover';
    return true;
  });

  const tabs: Array<{ id: V4AgencyHomeTab; label: string; icon: React.ReactNode }> = [
    { id: 'urgent-fill', label: copy.tabUrgent, icon: <AlertTriangle className="h-4 w-4" /> },
    { id: 'check-in-live', label: copy.tabLive, icon: <Clock className="h-4 w-4" /> },
    { id: 'notifications', label: copy.tabFeed, icon: <Bell className="h-4 w-4" /> },
    { id: 'handover', label: copy.tabHandover, icon: <ClipboardCheck className="h-4 w-4" /> },
  ];

  return (
    <div className="space-y-4">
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
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-11 rounded-[var(--ao-radius-button)] text-sm font-medium border transition-colors whitespace-nowrap shrink-0 ${
                  selected
                    ? 'bg-[var(--ao-petrol-tint)] border-[var(--ao-petrol-border)] text-[var(--ao-petrol)]'
                    : 'bg-[var(--ao-surface)] border-[var(--ao-border)] text-[var(--ao-ink-soft)] hover:bg-[var(--ao-tonal)]'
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
            {activeTab === 'urgent-fill' && (
              <div className="space-y-2">
                {(data?.urgentGaps.length ?? 0) === 0 ? (
                  <p className="text-sm text-[var(--ao-ink-muted)] py-4">{copy.emptyUrgent}</p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {data?.urgentGaps.map((gap) => (
                      <div
                        key={gap.bookingId}
                        className="p-3.5 rounded-[var(--ao-radius-card)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-sm font-semibold text-[var(--ao-ink)]">
                              {gap.title}
                            </div>
                            <div className="text-xs text-[var(--ao-ink-muted)] ao-tabular">
                              {gap.roleCode} · {new Date(gap.startsAt).toLocaleString()}
                            </div>
                          </div>
                          <StatusPill
                            tone={gap.gapSeats > 0 ? 'warn' : 'success'}
                            label={`${copy.seatsGapLabel}: ${gap.gapSeats}/${gap.headcount}`}
                            mono
                          />
                        </div>
                        <MaskedIdentifierChip label="Booking" maskedValue={gap.bookingId} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'check-in-live' && (
              <div className="space-y-2">
                {(data?.liveCheckIns.length ?? 0) === 0 ? (
                  <p className="text-sm text-[var(--ao-ink-muted)] py-4">{copy.emptyLive}</p>
                ) : (
                  <div className="overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-[var(--ao-tonal)] text-[var(--ao-ink-soft)]">
                        <tr>
                          <th className="px-3 py-2.5 font-medium">Crew</th>
                          <th className="px-3 py-2.5 font-medium">Event</th>
                          <th className="px-3 py-2.5 font-medium">{copy.recordedAtLabel}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--ao-border)]">
                        {data?.liveCheckIns.map((ev) => (
                          <tr key={ev.id}>
                            <td className="px-3 py-2.5 text-[var(--ao-ink)] font-medium">
                              <span className="inline-flex items-center gap-1.5">
                                <Users className="h-3.5 w-3.5 text-[var(--ao-ink-muted)]" aria-hidden="true" />
                                {ev.workerLabel}
                              </span>
                            </td>
                            <td className="px-3 py-2.5">
                              <StatusPill
                                tone={ev.eventType === 'CHECK_OUT' ? 'success' : 'petrol'}
                                label={ev.eventType}
                              />
                            </td>
                            <td className="px-3 py-2.5 text-xs text-[var(--ao-ink-muted)] ao-tabular">
                              {new Date(ev.recordedAt).toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {(activeTab === 'notifications' || activeTab === 'handover') && (
              <div className="space-y-3">
                {filteredEvents.length === 0 ? (
                  <p className="text-sm text-[var(--ao-ink-muted)] py-2">{copy.emptyEvents}</p>
                ) : (
                  <ul className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
                    {filteredEvents.map((ev) => (
                      <li key={ev.id} className="p-3 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-medium text-[var(--ao-ink)]">
                            {ev.summaryText}
                          </span>
                          <StatusPill tone="petrol" label={ev.eventKind} mono />
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--ao-ink-muted)] ao-tabular">
                          <span>{ev.targetRef}</span>
                          {ev.cityCode && <span>· {ev.cityCode}</span>}
                          <span>· {new Date(ev.createdAt).toLocaleString()}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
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

            <form
              onSubmit={(e) => void handleLogEvent(e)}
              className="pt-3 border-t border-[var(--ao-border)] grid grid-cols-1 md:grid-cols-3 gap-3"
            >
              <div>
                <label
                  htmlFor={targetInputId}
                  className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1"
                >
                  {copy.targetRefLabel}
                </label>
                <input
                  id={targetInputId}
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
                  {copy.cityCodeLabel}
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
                    className="flex-1 min-w-[220px] min-h-11 px-3 rounded-[var(--ao-radius-button)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)]"
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    className="min-h-11"
                    disabled={submitting || summaryText.trim().length < 3}
                  >
                    {submitting ? copy.submittingLabel : copy.submitHandoverBtn}
                  </Button>
                </div>
              </div>
            </form>
          </div>
        )}
      </SurfaceCard>
    </div>
  );
}

export default V4AgencyHomeOpsPanel;
