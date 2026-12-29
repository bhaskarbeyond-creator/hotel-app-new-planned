/**
 * AtithiOps V15.08 — V4-09C/D-BATCH2: Agency Dispatch Operations Panel
 * Covers: `agency.dispatch.board`, `agency.dispatch.transport`, `agency.dispatch.reports`.
 */
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, FileCheck, LayoutGrid, RefreshCw, Truck } from 'lucide-react';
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
const safePosInt = z.number().check(z.int(), z.minimum(1));

const dispatchSeatSchema = z.object({
  assignmentId: nonEmptyStr,
  bookingId: nonEmptyStr,
  bookingTitle: nonEmptyStr,
  seatNo: safePosInt,
  workerId: nonEmptyStr,
  workerLabel: nonEmptyStr,
  agencyUserId: z.nullable(nonEmptyStr),
  status: nonEmptyStr,
  createdAt: nonEmptyStr,
});

const dispatchEventSchema = z.object({
  id: nonEmptyStr,
  destinationId: nonEmptyStr,
  eventKind: nonEmptyStr,
  targetRef: nonEmptyStr,
  summaryText: nonEmptyStr,
  createdAt: nonEmptyStr,
});

const dispatchResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  agencyScope: nonEmptyStr,
  workerFeePaise: z.literal(0),
  zeroWorkerFee: z.literal(true),
  items: z.array(dispatchSeatSchema),
  recentEvents: z.array(dispatchEventSchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});

export type V4AgencyDispatchTab = 'board' | 'transport' | 'reports';

export interface V4AgencyDispatchOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialTab?: V4AgencyDispatchTab;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

interface DispatchCopy {
  title: string;
  subtitle: string;
  zeroFeeLabel: string;
  authTitle: string;
  authBody: string;
  tabBoard: string;
  tabTransport: string;
  tabReports: string;
  refreshBtn: string;
  loadMoreBtn: string;
  loadingLabel: string;
  emptySeats: string;
  emptyEvents: string;
  refLabel: string;
  noteLabel: string;
  submitBtn: string;
  savedOk: string;
}

const COPY: Record<SupportedLang, DispatchCopy> = {
  en: {
    title: 'Agency Dispatch Board, Logistics & Muster Reports',
    subtitle: 'Track own-agency crew seats, reporting logistics, and shift muster submissions.',
    zeroFeeLabel: '₹0 Worker Fee · Own-Scope Roster',
    authTitle: 'AGENCY or ADMIN Access Required',
    authBody: 'Dispatch board, logistics, and shift reports require verified AGENCY or ADMIN access.',
    tabBoard: 'Dispatch Board',
    tabTransport: 'Reporting Logistics',
    tabReports: 'Submit Shift Report',
    refreshBtn: 'Refresh',
    loadMoreBtn: 'Load More',
    loadingLabel: 'Loading own-scope dispatch board…',
    emptySeats: 'No crew seat assignments in your agency scope.',
    emptyEvents: 'No logistics or shift report events logged yet.',
    refLabel: 'Assignment / Venue Ref',
    noteLabel: 'Dispatch / Logistics / Report Note (Zero PII)',
    submitBtn: 'Record Dispatch Event',
    savedOk: 'Dispatch event saved.',
  },
  te: {
    title: 'ఏజెన్సీ డిస్పాచ్ బోర్డ్, రవాణా మరియు మస్టర్ నివేదికలు',
    subtitle: 'మీ సిబ్బంది సీట్లు, రిపోర్టింగ్ వివరాలు మరియు షిఫ్ట్ నివేదికలను ట్రాక్ చేయండి.',
    zeroFeeLabel: '₹0 కార్మిక రుసుము · స్వంత రోస్టర్',
    authTitle: 'AGENCY లేదా ADMIN అనుమతి అవసరం',
    authBody: 'డిస్పాచ్ బోర్డ్ మరియు నివేదికలకు AGENCY లేదా ADMIN ఖాతా అవసరం.',
    tabBoard: 'డిస్పాచ్ బోర్డ్',
    tabTransport: 'రిపోర్టింగ్ వివరాలు',
    tabReports: 'షిఫ్ట్ నివేదిక',
    refreshBtn: 'రిఫ్రెష్',
    loadMoreBtn: 'మరిన్ని లోడ్ చేయండి',
    loadingLabel: 'డిస్పాచ్ బోర్డ్ లోడ్ అవుతోంది…',
    emptySeats: 'మీ ఏజెన్సీ పరిధిలో సీట్ల కేటాయింపులు లేవు.',
    emptyEvents: 'లాజిస్టిక్స్ లేదా షిఫ్ట్ నివేదికలు ఇంకా లేవు.',
    refLabel: 'అసైన్‌మెంట్ / వేదిక రిఫరెన్స్',
    noteLabel: 'డిస్పాచ్ / లాజిస్టిక్స్ గమనిక (PII లేకుండా)',
    submitBtn: 'డిస్పాచ్ ఈవెంట్ నమోదు చేయండి',
    savedOk: 'డిస్పాచ్ ఈవెంట్ భద్రపరచబడింది.',
  },
  hi: {
    title: 'एजेंसी डिस्पैच बोर्ड, लॉजिस्टिक्स एवं मस्टर रिपोर्ट',
    subtitle: 'अपने क्रू की सीटें, रिपोर्टिंग समय और शिफ्ट मस्टर सबमिशन ट्रैक करें।',
    zeroFeeLabel: '₹0 वर्कर शुल्क · अपना रोस्टर',
    authTitle: 'AGENCY या ADMIN अनुमति आवश्यक',
    authBody: 'डिस्पैच बोर्ड और रिपोर्ट्स के लिए सत्यापित AGENCY या ADMIN लॉगिन आवश्यक है।',
    tabBoard: 'डिस्पैच बोर्ड',
    tabTransport: 'रिपोर्टिंग लॉजिस्टिक्स',
    tabReports: 'शिफ्ट रिपोर्ट भेजें',
    refreshBtn: 'रीफ्रेश करें',
    loadMoreBtn: 'और लोड करें',
    loadingLabel: 'डिस्पैच बोर्ड लोड हो रहा है…',
    emptySeats: 'आपकी एजेंसी सीमा में कोई सीट आवंटन नहीं मिला।',
    emptyEvents: 'अभी तक कोई लॉजिस्टिक्स या शिफ्ट रिपोर्ट दर्ज नहीं है।',
    refLabel: 'असाइनमेंट / वेन्यू संदर्भ',
    noteLabel: 'डिस्पैच / रिपोर्ट विवरण (शून्य PII)',
    submitBtn: 'डिस्पैच इवेंट दर्ज करें',
    savedOk: 'डिस्पैच इवेंट सहेजा गया।',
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

export function V4AgencyDispatchOpsPanel({
  authToken,
  authUser,
  initialTab = 'board',
  onCurrentSessionRevoked,
}: V4AgencyDispatchOpsPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang] ?? COPY.en;
  const refInputId = useId();
  const noteInputId = useId();

  const [activeTab, setActiveTab] = useState<V4AgencyDispatchTab>(initialTab);
  const [data, setData] = useState<z.infer<typeof dispatchResponseSchema> | null>(null);
  const [extraSeats, setExtraSeats] = useState<z.infer<typeof dispatchSeatSchema>[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [targetRef, setTargetRef] = useState('DISPATCH-GATE-01');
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
        const res = await fetch(`/api/v1/final-ops/agency/dispatch?${qs.toString()}`, {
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
        const parsed = dispatchResponseSchema.safeParse(json);
        if (!parsed.success) {
          setErrorMsg('INVALID_RESPONSE: Invalid dispatch payload');
          return;
        }
        if (cursor) {
          setExtraSeats((prev) => [...prev, ...parsed.data.items]);
        } else {
          setData(parsed.data);
          setExtraSeats([]);
        }
        setNextCursor(parsed.data.nextCursor);
      } catch (e) {
        if (!mountedRef.current) return;
        if (e instanceof Error && e.name === 'AbortError') return;
        setErrorMsg('NETWORK_ERROR: Failed to fetch dispatch board');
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

    const mapTab: Record<V4AgencyDispatchTab, { dest: string; kind: string }> = {
      board: { dest: 'agency.dispatch.board', kind: 'DISPATCH_BOARD_UPDATED' },
      transport: { dest: 'agency.dispatch.transport', kind: 'REPORTING_LOGISTICS_SET' },
      reports: { dest: 'agency.dispatch.reports', kind: 'SHIFT_REPORT_SUBMITTED' },
    };
    const meta = mapTab[activeTab];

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
      if (mountedRef.current) setErrorMsg('NETWORK_ERROR: Could not submit dispatch event');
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

  const seats = [...(data?.items ?? []), ...extraSeats];
  const filteredEvents = (data?.recentEvents ?? []).filter((ev) => {
    if (activeTab === 'transport') return ev.destinationId === 'agency.dispatch.transport';
    if (activeTab === 'reports') return ev.destinationId === 'agency.dispatch.reports';
    return ev.destinationId === 'agency.dispatch.board';
  });

  const tabs: Array<{ id: V4AgencyDispatchTab; label: string; icon: React.ReactNode }> = [
    { id: 'board', label: copy.tabBoard, icon: <LayoutGrid className="h-4 w-4" /> },
    { id: 'transport', label: copy.tabTransport, icon: <Truck className="h-4 w-4" /> },
    { id: 'reports', label: copy.tabReports, icon: <FileCheck className="h-4 w-4" /> },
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
      ) : activeTab === 'board' ? (
        <div className="space-y-3">
          {seats.length === 0 ? (
            <p className="text-sm text-[var(--ao-ink-muted)] py-4">{copy.emptySeats}</p>
          ) : (
            <div className="overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
              <table className="w-full text-left text-sm">
                <thead className="bg-[var(--ao-tonal)] text-[var(--ao-ink-soft)]">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">Seat</th>
                    <th className="px-3 py-2.5 font-medium">Booking</th>
                    <th className="px-3 py-2.5 font-medium">Crew</th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ao-border)]">
                  {seats.map((s) => (
                    <tr key={s.assignmentId}>
                      <td className="px-3 py-2.5 ao-tabular font-semibold">#{s.seatNo}</td>
                      <td className="px-3 py-2.5 text-[var(--ao-ink)]">{s.bookingTitle}</td>
                      <td className="px-3 py-2.5 text-[var(--ao-ink-soft)]">{s.workerLabel}</td>
                      <td className="px-3 py-2.5">
                        <StatusPill
                          tone={s.status === 'ACCEPTED' ? 'success' : 'petrol'}
                          label={s.status}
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
      ) : filteredEvents.length === 0 ? (
        <p className="text-sm text-[var(--ao-ink-muted)] py-4">{copy.emptyEvents}</p>
      ) : (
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
            htmlFor={noteInputId}
            className="block text-xs font-medium text-[var(--ao-ink-soft)] mb-1"
          >
            {copy.noteLabel}
          </label>
          <div className="flex flex-wrap gap-2">
            <input
              id={noteInputId}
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
    </SurfaceCard>
  );
}

export default V4AgencyDispatchOpsPanel;
