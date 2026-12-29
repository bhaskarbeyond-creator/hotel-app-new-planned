/**
 * AtithiOps V15.08 — V4-09C/D-BATCH2: Agency Crew Roster & Readiness Ops Panel
 * Covers: `agency.crew.directory`, `agency.crew.skills`, `agency.crew.availability`,
 *         `agency.crew.attendance-log`, `agency.crew.training`.
 */
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Award, CalendarCheck, ClipboardList, RefreshCw, Tag, Users } from 'lucide-react';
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

const crewWorkerSchema = z.object({
  workerId: nonEmptyStr,
  userId: z.nullable(nonEmptyStr),
  agencyUserId: z.nullable(nonEmptyStr),
  displayName: nonEmptyStr,
  verified: z.boolean(),
  active: z.boolean(),
  completedShifts: safeNonNegInt,
  workerFeePaise: z.literal(0),
  settlementChannel: z.literal('DIRECT_BANK_DBT'),
});

const crewEventSchema = z.object({
  id: nonEmptyStr,
  destinationId: nonEmptyStr,
  eventKind: nonEmptyStr,
  targetRef: nonEmptyStr,
  summaryText: nonEmptyStr,
  createdAt: nonEmptyStr,
});

const crewResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  agencyScope: nonEmptyStr,
  workerFeePaise: z.literal(0),
  zeroWorkerFee: z.literal(true),
  settlementChannel: z.literal('DIRECT_BANK_DBT'),
  items: z.array(crewWorkerSchema),
  recentEvents: z.array(crewEventSchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});

export type V4AgencyCrewTab = 'directory' | 'skills' | 'availability' | 'attendance-log' | 'training';

export interface V4AgencyCrewOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialTab?: V4AgencyCrewTab;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

interface CrewCopy {
  title: string;
  subtitle: string;
  zeroFeeLabel: string;
  authTitle: string;
  authBody: string;
  tabDirectory: string;
  tabSkills: string;
  tabAvailability: string;
  tabAttendance: string;
  tabTraining: string;
  refreshBtn: string;
  loadMoreBtn: string;
  loadingLabel: string;
  emptyCrew: string;
  refLabel: string;
  summaryLabel: string;
  submitBtn: string;
  savedOk: string;
}

const COPY: Record<SupportedLang, CrewCopy> = {
  en: {
    title: 'Agency Crew Directory, Skills & Readiness',
    subtitle: 'Manage own-agency worker directory, hospitality skills, weekly availability, verified shift counts, and safety orientation.',
    zeroFeeLabel: '₹0 Worker Fee · Direct Bank DBT',
    authTitle: 'AGENCY or ADMIN Access Required',
    authBody: 'Agency crew directory and skill management require verified AGENCY or ADMIN credentials.',
    tabDirectory: 'Crew Directory',
    tabSkills: 'Role Skill Tags',
    tabAvailability: 'Availability Grid',
    tabAttendance: 'Attendance History',
    tabTraining: 'Grooming & Safety',
    refreshBtn: 'Refresh',
    loadMoreBtn: 'Load More',
    loadingLabel: 'Loading own-agency crew roster…',
    emptyCrew: 'No verified workers found in your agency roster.',
    refLabel: 'Worker / Cohort Ref',
    summaryLabel: 'Skill / Availability / Training Summary (Zero PII)',
    submitBtn: 'Record Crew Update',
    savedOk: 'Crew update appended cleanly.',
  },
  te: {
    title: 'ఏజెన్సీ సిబ్బంది డైరెక్టరీ, నైపుణ్యాలు మరియు శిక్షణ',
    subtitle: 'మీ ఏజెన్సీ సిబ్బంది ప్రొఫైళ్లు, నైపుణ్య ట్యాగ్‌లు, లభ్యత, హాజరు మరియు భద్రతా శిక్షణ.',
    zeroFeeLabel: '₹0 కార్మిక రుసుము · నేరుగా బ్యాంక్ DBT',
    authTitle: 'AGENCY లేదా ADMIN అనుమతి అవసరం',
    authBody: 'సిబ్బంది డైరెక్టరీ కోసం AGENCY లేదా ADMIN లాగిన్ అవసరం.',
    tabDirectory: 'సిబ్బంది డైరెక్టరీ',
    tabSkills: 'నైపుణ్య ట్యాగ్‌లు',
    tabAvailability: 'లభ్యత గ్రిడ్',
    tabAttendance: 'హాజరు చరిత్ర',
    tabTraining: 'భద్రత & శిక్షణ',
    refreshBtn: 'రిఫ్రెష్',
    loadMoreBtn: 'మరిన్ని లోడ్ చేయండి',
    loadingLabel: 'సిబ్బంది వివరాలు లోడ్ అవుతున్నాయి…',
    emptyCrew: 'మీ ఏజెన్సీ పరిధిలో సిబ్బంది ఇంకా నమోదు కాలేదు.',
    refLabel: 'సిబ్బంది / బ్యాచ్ రిఫరెన్స్',
    summaryLabel: 'నైపుణ్య / లభ్యత / శిక్షణ గమనిక (PII లేకుండా)',
    submitBtn: 'సిబ్బంది అప్‌డేట్ నమోదు చేయండి',
    savedOk: 'సిబ్బంది అప్‌డేట్ భద్రపరచబడింది.',
  },
  hi: {
    title: 'एजेंसी क्रू डायरेक्टरी, कौशल एवं प्रशिक्षण',
    subtitle: 'अपनी एजेंसी के सत्यापित वर्कर, कौशल टैग, उपलब्धता, उपस्थिति इतिहास और सुरक्षा प्रशिक्षण देखें।',
    zeroFeeLabel: '₹0 वर्कर शुल्क · डायरेक्ट बैंक DBT',
    authTitle: 'AGENCY या ADMIN अनुमति आवश्यक',
    authBody: 'क्रू डायरेक्टरी के लिए सत्यापित AGENCY या ADMIN खाता आवश्यक है।',
    tabDirectory: 'क्रू डायरेक्टरी',
    tabSkills: 'भूमिका कौशल टैग',
    tabAvailability: 'उपलब्धता ग्रिड',
    tabAttendance: 'उपस्थिति इतिहास',
    tabTraining: 'ग्रूमिंग व सुरक्षा',
    refreshBtn: 'रीफ्रेश करें',
    loadMoreBtn: 'और लोड करें',
    loadingLabel: 'क्रू रोस्टर लोड हो रहा है…',
    emptyCrew: 'आपकी एजेंसी के दायरे में कोई सत्यापित वर्कर नहीं मिला।',
    refLabel: 'वर्कर / बैच संदर्भ',
    summaryLabel: 'कौशल / उपलब्धता / प्रशिक्षण सारांश (शून्य PII)',
    submitBtn: 'क्रू अपडेट दर्ज करें',
    savedOk: 'क्रू अपडेट सफलतापूर्वक सहेजा गया।',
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

export function V4AgencyCrewOpsPanel({
  authToken,
  authUser,
  initialTab = 'directory',
  onCurrentSessionRevoked,
}: V4AgencyCrewOpsPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang] ?? COPY.en;
  const refInputId = useId();
  const summaryInputId = useId();

  const [activeTab, setActiveTab] = useState<V4AgencyCrewTab>(initialTab);
  const [data, setData] = useState<z.infer<typeof crewResponseSchema> | null>(null);
  const [extraWorkers, setExtraWorkers] = useState<z.infer<typeof crewWorkerSchema>[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [targetRef, setTargetRef] = useState('CREW-BATCH-01');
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
        const res = await fetch(`/api/v1/final-ops/agency/crew?${qs.toString()}`, {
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
        const parsed = crewResponseSchema.safeParse(json);
        if (!parsed.success) {
          setErrorMsg('INVALID_RESPONSE: Invalid crew payload');
          return;
        }
        if (cursor) {
          setExtraWorkers((prev) => [...prev, ...parsed.data.items]);
        } else {
          setData(parsed.data);
          setExtraWorkers([]);
        }
        setNextCursor(parsed.data.nextCursor);
      } catch (e) {
        if (!mountedRef.current) return;
        if (e instanceof Error && e.name === 'AbortError') return;
        setErrorMsg('NETWORK_ERROR: Failed to fetch crew directory');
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

    const metaMap: Record<V4AgencyCrewTab, { dest: string; kind: string }> = {
      directory: { dest: 'agency.crew.directory', kind: 'CREW_PROFILE_TAGGED' },
      skills: { dest: 'agency.crew.skills', kind: 'CREW_SKILL_TAGGED' },
      availability: { dest: 'agency.crew.availability', kind: 'CREW_AVAILABILITY_SET' },
      'attendance-log': { dest: 'agency.crew.attendance-log', kind: 'CREW_ATTENDANCE_VERIFIED' },
      training: { dest: 'agency.crew.training', kind: 'CREW_TRAINING_COMPLETED' },
    };
    const meta = metaMap[activeTab];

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
      if (mountedRef.current) setErrorMsg('NETWORK_ERROR: Failed to record crew update');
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

  const workers = [...(data?.items ?? []), ...extraWorkers];
  const filteredEvents = (data?.recentEvents ?? []).filter(
    (ev) => ev.destinationId === `agency.crew.${activeTab}`
  );

  const tabs: Array<{ id: V4AgencyCrewTab; label: string; icon: React.ReactNode }> = [
    { id: 'directory', label: copy.tabDirectory, icon: <Users className="h-4 w-4" /> },
    { id: 'skills', label: copy.tabSkills, icon: <Tag className="h-4 w-4" /> },
    { id: 'availability', label: copy.tabAvailability, icon: <CalendarCheck className="h-4 w-4" /> },
    { id: 'attendance-log', label: copy.tabAttendance, icon: <ClipboardList className="h-4 w-4" /> },
    { id: 'training', label: copy.tabTraining, icon: <Award className="h-4 w-4" /> },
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
          {(activeTab === 'directory' || activeTab === 'attendance-log') && (
            <div className="space-y-3">
              {workers.length === 0 ? (
                <p className="text-sm text-[var(--ao-ink-muted)] py-4">{copy.emptyCrew}</p>
              ) : (
                <div className="overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-[var(--ao-tonal)] text-[var(--ao-ink-soft)]">
                      <tr>
                        <th className="px-3 py-2.5 font-medium">Crew</th>
                        <th className="px-3 py-2.5 font-medium">Completed Shifts</th>
                        <th className="px-3 py-2.5 font-medium">Payout Terms</th>
                        <th className="px-3 py-2.5 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--ao-border)]">
                      {workers.map((w) => (
                        <tr key={w.workerId}>
                          <td className="px-3 py-2.5 space-y-1">
                            <div className="font-medium text-[var(--ao-ink)]">{w.displayName}</div>
                            <MaskedIdentifierChip label="Worker" maskedValue={w.workerId} />
                          </td>
                          <td className="px-3 py-2.5 ao-tabular font-semibold">{w.completedShifts}</td>
                          <td className="px-3 py-2.5 text-xs text-[var(--ao-ink-muted)] ao-tabular">
                            ₹0 Fee · Direct Bank DBT
                          </td>
                          <td className="px-3 py-2.5">
                            <StatusPill
                              tone={w.verified && w.active ? 'success' : 'neutral'}
                              label={w.verified ? 'VERIFIED' : 'PENDING'}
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

          {filteredEvents.length > 0 && (
            <ul className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
              {filteredEvents.map((ev) => (
                <li key={ev.id} className="p-3 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium text-[var(--ao-ink)]">{ev.summaryText}</span>
                    <StatusPill tone="petrol" label={ev.eventKind} mono />
                  </div>
                  <div className="text-xs text-[var(--ao-ink-muted)] ao-tabular">
                    {ev.targetRef} · {new Date(ev.createdAt).toLocaleString()}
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

export default V4AgencyCrewOpsPanel;
