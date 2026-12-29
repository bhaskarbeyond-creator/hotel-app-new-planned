/**
 * AtithiOps V15.08 — V4-09C/D-BATCH2: Agency Jobs & Bids Ops Panel
 * Covers: `agency.jobs.open-bids`, `agency.jobs.history`.
 */
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Briefcase, History, RefreshCw } from 'lucide-react';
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

const jobItemSchema = z.object({
  bookingId: nonEmptyStr,
  title: nonEmptyStr,
  roleCode: nonEmptyStr,
  headcount: safeNonNegInt,
  status: nonEmptyStr,
  quoteId: z.nullable(nonEmptyStr),
  quotedRatePaise: z.nullable(safeNonNegInt),
  quoteStatus: z.nullable(nonEmptyStr),
  workerFeePaise: z.literal(0),
  settlementChannel: z.literal('DIRECT_BANK_DBT'),
  startsAt: nonEmptyStr,
  endsAt: nonEmptyStr,
  createdAt: nonEmptyStr,
});

const jobsResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  agencyScope: nonEmptyStr,
  workerFeePaise: z.literal(0),
  zeroWorkerFee: z.literal(true),
  settlementChannel: z.literal('DIRECT_BANK_DBT'),
  items: z.array(jobItemSchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});

export type V4AgencyJobsTab = 'open-bids' | 'history';

export interface V4AgencyJobsOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialTab?: V4AgencyJobsTab;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

interface JobsCopy {
  title: string;
  subtitle: string;
  zeroFeeLabel: string;
  authTitle: string;
  authBody: string;
  tabOpenBids: string;
  tabHistory: string;
  refreshBtn: string;
  loadMoreBtn: string;
  loadingLabel: string;
  emptyRows: string;
  bookingRefLabel: string;
  noteLabel: string;
  submitBtn: string;
  savedOk: string;
}

const COPY: Record<SupportedLang, JobsCopy> = {
  en: {
    title: 'Agency Shift Bids & Completed History',
    subtitle: 'Respond to open hotel staffing demands and inspect closed bookings with ₹0 worker deductions.',
    zeroFeeLabel: '₹0 Worker Fee · Direct Bank DBT',
    authTitle: 'AGENCY or ADMIN Access Required',
    authBody: 'Agency shift bids and completed booking history require verified AGENCY or ADMIN access.',
    tabOpenBids: 'Open Shift Bids',
    tabHistory: 'Completed Shifts',
    refreshBtn: 'Refresh',
    loadMoreBtn: 'Load More',
    loadingLabel: 'Loading agency shift bids and history…',
    emptyRows: 'No bookings found for the selected view.',
    bookingRefLabel: 'Booking Reference',
    noteLabel: 'Bid / Attestation Summary (Zero PII)',
    submitBtn: 'Submit Agency Job Event',
    savedOk: 'Job event recorded cleanly.',
  },
  te: {
    title: 'ఏజెన్సీ షిఫ్ట్ బిడ్‌లు మరియు పూర్తయిన చరిత్ర',
    subtitle: 'ఓపెన్ హోటల్ సిబ్బంది డిమాండ్లకు బిడ్ వేయండి మరియు పూర్తయిన షిఫ్ట్‌లను పరిశీలించండి.',
    zeroFeeLabel: '₹0 కార్మిక రుసుము · నేరుగా బ్యాంక్ DBT',
    authTitle: 'AGENCY లేదా ADMIN అనుమతి అవసరం',
    authBody: 'షిఫ్ట్ బిడ్‌లు మరియు చరిత్ర వీక్షణకు AGENCY లేదా ADMIN ఖాతా అవసరం.',
    tabOpenBids: 'ఓపెన్ షిఫ్ట్ బిడ్‌లు',
    tabHistory: 'పూర్తయిన షిఫ్ట్‌లు',
    refreshBtn: 'రిఫ్రెష్',
    loadMoreBtn: 'మరిన్ని లోడ్ చేయండి',
    loadingLabel: 'షిఫ్ట్ బిడ్‌లు మరియు చరిత్ర లోడ్ అవుతున్నాయి…',
    emptyRows: 'ఈ విభాగంలో బుకింగ్‌లు లేవు.',
    bookingRefLabel: 'బుకింగ్ రిఫరెన్స్',
    noteLabel: 'బిడ్ / ధృవీకరణ సారాంశం (PII లేకుండా)',
    submitBtn: 'జాబ్ ఈవెంట్ నమోదు చేయండి',
    savedOk: 'జాబ్ ఈవెంట్ భద్రపరచబడింది.',
  },
  hi: {
    title: 'एजेंसी शिफ्ट बोलियाँ एवं पूर्ण इतिहास',
    subtitle: 'खुली होटल मांगों पर बोली लगाएँ और ₹0 वर्कर शुल्क के साथ बंद बुकिंग देखें।',
    zeroFeeLabel: '₹0 वर्कर शुल्क · डायरेक्ट बैंक DBT',
    authTitle: 'AGENCY या ADMIN अनुमति आवश्यक',
    authBody: 'शिफ्ट बोलियाँ और इतिहास देखने के लिए सत्यापित AGENCY या ADMIN लॉगिन आवश्यक है।',
    tabOpenBids: 'खुली शिफ्ट बोलियाँ',
    tabHistory: 'पूर्ण शिफ्ट इतिहास',
    refreshBtn: 'रीफ्रेश करें',
    loadMoreBtn: 'और लोड करें',
    loadingLabel: 'एजेंसी बोलियाँ और इतिहास लोड हो रहे हैं…',
    emptyRows: 'चयनित दृश्य के लिए कोई बुकिंग नहीं मिली।',
    bookingRefLabel: 'बुकिंग संदर्भ',
    noteLabel: 'बोली / सत्यापन सारांश (शून्य PII)',
    submitBtn: 'जॉब इवेंट सहेजें',
    savedOk: 'जॉब इवेंट सफलतापूर्वक दर्ज हुआ।',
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

export function V4AgencyJobsOpsPanel({
  authToken,
  authUser,
  initialTab = 'open-bids',
  onCurrentSessionRevoked,
}: V4AgencyJobsOpsPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang] ?? COPY.en;
  const refInputId = useId();
  const noteInputId = useId();

  const [activeTab, setActiveTab] = useState<V4AgencyJobsTab>(initialTab);
  const [items, setItems] = useState<z.infer<typeof jobItemSchema>[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [targetRef, setTargetRef] = useState('BOOKING-BID-01');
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

  const loadJobs = useCallback(
    async (view: V4AgencyJobsTab, cursor?: string | null) => {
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
        const qs = new URLSearchParams({ view, limit: '25' });
        if (cursor) qs.set('cursor', cursor);
        const res = await fetch(`/api/v1/final-ops/agency/jobs?${qs.toString()}`, {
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
        const parsed = jobsResponseSchema.safeParse(json);
        if (!parsed.success) {
          setErrorMsg('INVALID_RESPONSE: Invalid jobs payload');
          return;
        }
        setItems((prev) => (cursor ? [...prev, ...parsed.data.items] : parsed.data.items));
        setNextCursor(parsed.data.nextCursor);
      } catch (e) {
        if (!mountedRef.current) return;
        if (e instanceof Error && e.name === 'AbortError') return;
        setErrorMsg('NETWORK_ERROR: Unable to load jobs');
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
    void loadJobs(activeTab, null);
  }, [activeTab, loadJobs]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthorized || !authUser) return;
    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);

    const dest = activeTab === 'open-bids' ? 'agency.jobs.open-bids' : 'agency.jobs.history';
    const eventKind = activeTab === 'open-bids' ? 'BID_SUBMITTED' : 'SHIFT_HISTORY_ATTESTED';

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
          destinationId: dest,
          eventKind,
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
      await loadJobs(activeTab, null);
    } catch {
      if (mountedRef.current) setErrorMsg('NETWORK_ERROR: Could not submit job event');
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
            onClick={() => void loadJobs(activeTab, null)}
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
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'open-bids'}
          onClick={() => setActiveTab('open-bids')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-11 rounded-[var(--ao-radius-button)] text-sm font-medium border whitespace-nowrap shrink-0 ${
            activeTab === 'open-bids'
              ? 'bg-[var(--ao-petrol-tint)] border-[var(--ao-petrol-border)] text-[var(--ao-petrol)]'
              : 'bg-[var(--ao-surface)] border-[var(--ao-border)] text-[var(--ao-ink-soft)]'
          }`}
        >
          <Briefcase className="h-4 w-4" aria-hidden="true" />
          <span>{copy.tabOpenBids}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'history'}
          onClick={() => setActiveTab('history')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-11 rounded-[var(--ao-radius-button)] text-sm font-medium border whitespace-nowrap shrink-0 ${
            activeTab === 'history'
              ? 'bg-[var(--ao-petrol-tint)] border-[var(--ao-petrol-border)] text-[var(--ao-petrol)]'
              : 'bg-[var(--ao-surface)] border-[var(--ao-border)] text-[var(--ao-ink-soft)]'
          }`}
        >
          <History className="h-4 w-4" aria-hidden="true" />
          <span>{copy.tabHistory}</span>
        </button>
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

      {loading && items.length === 0 ? (
        <p className="text-sm text-[var(--ao-ink-muted)] py-6">{copy.loadingLabel}</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-[var(--ao-ink-muted)] py-4">{copy.emptyRows}</p>
      ) : (
        <div className="overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
          <table className="w-full text-left text-sm">
            <thead className="bg-[var(--ao-tonal)] text-[var(--ao-ink-soft)]">
              <tr>
                <th className="px-3 py-2.5 font-medium">Shift</th>
                <th className="px-3 py-2.5 font-medium">Role / Seats</th>
                <th className="px-3 py-2.5 font-medium">Quote / Fee</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ao-border)]">
              {items.map((row) => (
                <tr key={row.bookingId}>
                  <td className="px-3 py-2.5 space-y-1">
                    <div className="font-medium text-[var(--ao-ink)]">{row.title}</div>
                    <MaskedIdentifierChip label="Booking" maskedValue={row.bookingId} />
                  </td>
                  <td className="px-3 py-2.5 ao-tabular text-[var(--ao-ink-soft)]">
                    {row.roleCode} · {row.headcount} seats
                  </td>
                  <td className="px-3 py-2.5 ao-tabular text-[var(--ao-ink)]">
                    {row.quotedRatePaise !== null ? `₹${(row.quotedRatePaise / 100).toFixed(0)} / seat` : 'Unquoted'}
                    <div className="text-xs text-[var(--ao-ink-muted)]">Worker Fee: ₹0</div>
                  </td>
                  <td className="px-3 py-2.5">
                    <StatusPill
                      tone={row.status === 'OPEN' ? 'petrol' : 'success'}
                      label={row.quoteStatus ? `${row.status} · ${row.quoteStatus}` : row.status}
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
          onClick={() => void loadJobs(activeTab, nextCursor)}
          disabled={loadingMore}
        >
          {copy.loadMoreBtn}
        </Button>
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
            {copy.bookingRefLabel}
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

export default V4AgencyJobsOpsPanel;
