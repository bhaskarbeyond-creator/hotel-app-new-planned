/**
 * AtithiOps V15.08 — V4-09C/D-BATCH2: Agency Captain Ops Panel
 * Covers: `agency.leads.checklists`, `agency.leads.communications`.
 */
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, CheckSquare, Megaphone, RefreshCw } from 'lucide-react';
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

const captainAssignmentSchema = z.object({
  id: nonEmptyStr,
  bookingId: nonEmptyStr,
  workerId: nonEmptyStr,
  status: nonEmptyStr,
  assignedAt: nonEmptyStr,
});

const scopeEventSchema = z.object({
  id: nonEmptyStr,
  destinationId: nonEmptyStr,
  eventKind: nonEmptyStr,
  targetRef: nonEmptyStr,
  summaryText: nonEmptyStr,
  createdAt: nonEmptyStr,
});

const captainResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStr,
  agencyScope: nonEmptyStr,
  workerFeePaise: z.literal(0),
  zeroWorkerFee: z.literal(true),
  captains: z.array(captainAssignmentSchema),
  items: z.array(scopeEventSchema),
  nextCursor: z.nullable(nonEmptyStr),
  asOf: nonEmptyStr,
});

export type V4AgencyCaptainTab = 'checklists' | 'communications';

export interface V4AgencyCaptainOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialTab?: V4AgencyCaptainTab;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

interface CaptainCopy {
  title: string;
  subtitle: string;
  zeroFeeLabel: string;
  authTitle: string;
  authBody: string;
  tabChecklists: string;
  tabComms: string;
  refreshBtn: string;
  loadMoreBtn: string;
  loadingLabel: string;
  emptyCaptains: string;
  emptyEvents: string;
  refLabel: string;
  summaryLabel: string;
  submitBtn: string;
  savedOk: string;
}

const COPY: Record<SupportedLang, CaptainCopy> = {
  en: {
    title: 'Shift Captain Checklists & Gate Briefings',
    subtitle: 'Confirm pre-shift uniform/reporting checklists and dispatch non-PII gate briefing notices to team leads.',
    zeroFeeLabel: '₹0 Worker Fee · Captain Ops',
    authTitle: 'AGENCY or ADMIN Access Required',
    authBody: 'Captain checklists and briefing notices are restricted to verified AGENCY or ADMIN roles.',
    tabChecklists: 'Pre-Shift Checklists',
    tabComms: 'Briefing Notices',
    refreshBtn: 'Refresh',
    loadMoreBtn: 'Load More',
    loadingLabel: 'Loading shift captain logs…',
    emptyCaptains: 'No shift captains currently assigned in your agency scope.',
    emptyEvents: 'No captain checklists or briefing notices logged yet.',
    refLabel: 'Captain / Shift Ref',
    summaryLabel: 'Checklist Verification / Gate Briefing (Zero PII)',
    submitBtn: 'Log Captain Update',
    savedOk: 'Captain operation saved cleanly.',
  },
  te: {
    title: 'షిఫ్ట్ కెప్టెన్ చెక్‌లిస్ట్‌లు మరియు గేట్ సూచనలు',
    subtitle: 'ప్రీ-షిఫ్ట్ యూనిఫాం చెక్‌లిస్ట్‌లు మరియు టీమ్ లీడ్ బ్రీఫింగ్ నోటీసులను నిర్ధారించండి.',
    zeroFeeLabel: '₹0 కార్మిక రుసుము · కెప్టెన్ ఆప్స్',
    authTitle: 'AGENCY లేదా ADMIN అనుమతి అవసరం',
    authBody: 'కెప్టెన్ చెక్‌లిస్ట్‌లు మరియు బ్రీఫింగ్ నోటీసులు AGENCY లేదా ADMIN ఖాతాలకు మాత్రమే.',
    tabChecklists: 'ప్రీ-షిఫ్ట్ చెక్‌లిస్ట్‌లు',
    tabComms: 'బ్రీఫింగ్ నోటీసులు',
    refreshBtn: 'రిఫ్రెష్',
    loadMoreBtn: 'మరిన్ని లోడ్ చేయండి',
    loadingLabel: 'కెప్టెన్ వివరాలు లోడ్ అవుతున్నాయి…',
    emptyCaptains: 'మీ పరిధిలో షిఫ్ట్ కెప్టెన్‌లు ఇంకా నియమించబడలేదు.',
    emptyEvents: 'చెక్‌లిస్ట్ లేదా బ్రీఫింగ్ ఎంట్రీలు ఇంకా లేవు.',
    refLabel: 'కెప్టెన్ / షిఫ్ట్ రిఫరెన్స్',
    summaryLabel: 'చెక్‌లిస్ట్ / బ్రీఫింగ్ సారాంశం (PII లేకుండా)',
    submitBtn: 'కెప్టెన్ అప్‌డేట్ నమోదు చేయండి',
    savedOk: 'కెప్టెన్ అప్‌డేట్ భద్రపరచబడింది.',
  },
  hi: {
    title: 'शिफ्ट कैप्टन चेकलिस्ट एवं गेट ब्रीफिंग',
    subtitle: 'प्री-शिफ्ट चेकलिस्ट की पुष्टि करें और टीम लीड्स को गैर-PII गेट ब्रीफिंग भेजें।',
    zeroFeeLabel: '₹0 वर्कर शुल्क · कैप्टन ऑप्स',
    authTitle: 'AGENCY या ADMIN अनुमति आवश्यक',
    authBody: 'कैप्टन चेकलिस्ट और ब्रीफिंग केवल सत्यापित AGENCY या ADMIN उपयोगकर्ताओं के लिए हैं।',
    tabChecklists: 'प्री-शिफ्ट चेकलिस्ट',
    tabComms: 'ब्रीफिंग सूचनाएँ',
    refreshBtn: 'रीफ्रेश करें',
    loadMoreBtn: 'और लोड करें',
    loadingLabel: 'कैप्टन लॉग लोड हो रहे हैं…',
    emptyCaptains: 'आपकी एजेंसी सीमा में कोई शिफ्ट कैप्टन आवंटित नहीं है।',
    emptyEvents: 'अभी तक कोई चेकलिस्ट या ब्रीफिंग दर्ज नहीं है।',
    refLabel: 'कैप्टन / शिफ्ट संदर्भ',
    summaryLabel: 'चेकलिस्ट / ब्रीफिंग विवरण (शून्य PII)',
    submitBtn: 'कैप्टन अपडेट दर्ज करें',
    savedOk: 'कैप्टन अपडेट सफलतापूर्वक सहेजा गया।',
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

export function V4AgencyCaptainOpsPanel({
  authToken,
  authUser,
  initialTab = 'checklists',
  onCurrentSessionRevoked,
}: V4AgencyCaptainOpsPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang] ?? COPY.en;
  const refInputId = useId();
  const summaryInputId = useId();

  const [activeTab, setActiveTab] = useState<V4AgencyCaptainTab>(initialTab);
  const [data, setData] = useState<z.infer<typeof captainResponseSchema> | null>(null);
  const [extraItems, setExtraItems] = useState<z.infer<typeof scopeEventSchema>[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [targetRef, setTargetRef] = useState('CAPTAIN-SHIFT-01');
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
        const res = await fetch(`/api/v1/final-ops/agency/captain?${qs.toString()}`, {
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
        const parsed = captainResponseSchema.safeParse(json);
        if (!parsed.success) {
          setErrorMsg('INVALID_RESPONSE: Invalid captain response');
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
        setErrorMsg('NETWORK_ERROR: Failed to fetch captain logs');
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

    const dest =
      activeTab === 'checklists' ? 'agency.leads.checklists' : 'agency.leads.communications';
    const eventKind =
      activeTab === 'checklists' ? 'CAPTAIN_CHECKLIST_COMPLETED' : 'CAPTAIN_BRIEFING_SENT';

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
      await loadData(null);
    } catch {
      if (mountedRef.current) setErrorMsg('NETWORK_ERROR: Failed to submit captain update');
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

  const allItems = [...(data?.items ?? []), ...extraItems].filter(
    (ev) => ev.destinationId === `agency.leads.${activeTab}`
  );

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
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'checklists'}
          onClick={() => setActiveTab('checklists')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-11 rounded-[var(--ao-radius-button)] text-sm font-medium border whitespace-nowrap shrink-0 ${
            activeTab === 'checklists'
              ? 'bg-[var(--ao-petrol-tint)] border-[var(--ao-petrol-border)] text-[var(--ao-petrol)]'
              : 'bg-[var(--ao-surface)] border-[var(--ao-border)] text-[var(--ao-ink-soft)]'
          }`}
        >
          <CheckSquare className="h-4 w-4" aria-hidden="true" />
          <span>{copy.tabChecklists}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'communications'}
          onClick={() => setActiveTab('communications')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-11 rounded-[var(--ao-radius-button)] text-sm font-medium border whitespace-nowrap shrink-0 ${
            activeTab === 'communications'
              ? 'bg-[var(--ao-petrol-tint)] border-[var(--ao-petrol-border)] text-[var(--ao-petrol)]'
              : 'bg-[var(--ao-surface)] border-[var(--ao-border)] text-[var(--ao-ink-soft)]'
          }`}
        >
          <Megaphone className="h-4 w-4" aria-hidden="true" />
          <span>{copy.tabComms}</span>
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

      {loading && !data ? (
        <p className="text-sm text-[var(--ao-ink-muted)] py-6">{copy.loadingLabel}</p>
      ) : (
        <div className="space-y-4">
          {(data?.captains.length ?? 0) === 0 ? (
            <p className="text-sm text-[var(--ao-ink-muted)]">{copy.emptyCaptains}</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {data?.captains.map((cap) => (
                <div
                  key={cap.id}
                  className="p-3 rounded-[var(--ao-radius-card)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] flex items-center justify-between gap-2"
                >
                  <div className="space-y-1">
                    <MaskedIdentifierChip label="Booking" maskedValue={cap.bookingId} />
                    <MaskedIdentifierChip label="Captain" maskedValue={cap.workerId} />
                  </div>
                  <StatusPill tone="petrol" label={cap.status} />
                </div>
              ))}
            </div>
          )}

          {allItems.length === 0 ? (
            <p className="text-sm text-[var(--ao-ink-muted)] py-2">{copy.emptyEvents}</p>
          ) : (
            <ul className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
              {allItems.map((ev) => (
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

export default V4AgencyCaptainOpsPanel;
