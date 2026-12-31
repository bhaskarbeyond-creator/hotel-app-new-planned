/**
 * AtithiOps V15.10 — Wave V4-09C/D-BATCH3: Worker Shift Operations Panel (EN / తె / हि)
 * Covers 5 destinations:
 *   - worker.shift.reporting    (Reporting Guide)
 *   - worker.shift.captain      (Team Lead Contact — masked, zero raw PII)
 *   - worker.shift.checklist    (Shift Checklist)
 *   - worker.shift.break-timer  (Break Log)
 *   - worker.shift.summary      (Shift Summary — Rs.0 fee, NO worker wallet, Direct Bank DBT)
 */
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Coffee,
  FileCheck2,
  MapPin,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useI18n, type SupportedLang } from '../i18n';
import { buildCookieRequestHeaders, type ClientSessionUser } from '../domain/productApiClient';
import { Button, StatusPill, SurfaceCard, ZeroFeeTrustShield } from '../ui';

export type WorkerShiftOpsSection =
  | 'reporting'
  | 'captain'
  | 'checklist'
  | 'break-timer'
  | 'summary';

export interface V4WorkerShiftOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialSection?: WorkerShiftOpsSection;
  bookingId?: string | null;
  assignmentId?: string | null;
}

interface ShiftOpEventItem {
  id: string;
  eventKind: string;
  checklistCode: string | null;
  statusTag: string;
  coarseZone: string | null;
  safeNote: string | null;
  createdAt: string;
}

const SECTIONS: readonly WorkerShiftOpsSection[] = [
  'reporting',
  'captain',
  'checklist',
  'break-timer',
  'summary',
];

export interface ShiftOpsIdempotencyState {
  key: string | null;
  fingerprint: string | null;
}

export interface ShiftOpsActionInput {
  bookingId?: string | null;
  assignmentId?: string | null;
  eventKind: string;
  checklistCode?: string;
  statusTag: string;
  coarseZone?: string;
  safeNote?: string;
}

/**
 * Generates an action-scoped CSPRNG UUIDv4 idempotency key (`shift-<kind>:<uuid>`).
 * Fails closed with `CSPRNG_UNAVAILABLE` when Web Crypto APIs are absent (zero Date.now() / Math.random()).
 */
export function createShiftOpsCsprngUuidV4Key(eventKind = 'shift'): string {
  const cleanKind =
    eventKind
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_.-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24) || 'shift';
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return `shift-${cleanKind}:${cryptoApi.randomUUID()}`;
  }
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoApi.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    const uuidV4 = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    return `shift-${cleanKind}:${uuidV4}`;
  }
  throw new Error('CSPRNG_UNAVAILABLE: Web Crypto API required to generate shift idempotencyKey.');
}

export function computeShiftOpFingerprint(input: ShiftOpsActionInput): string {
  return JSON.stringify([
    input.bookingId ?? null,
    input.assignmentId ?? null,
    input.eventKind,
    input.checklistCode ?? null,
    input.statusTag,
    input.coarseZone ?? null,
    input.safeNote ?? null,
  ]);
}

/**
 * Preserves the exact same CSPRNG UUIDv4 idempotencyKey across failed retries of an identical
 * action payload, minting a new key only after explicit reset (success or user input change).
 */
export function resolveActionScopedShiftIdempotencyKey(
  state: ShiftOpsIdempotencyState,
  input: ShiftOpsActionInput,
  keyGen: (eventKind: string) => string = createShiftOpsCsprngUuidV4Key
): string {
  const fingerprint = computeShiftOpFingerprint(input);
  if (state.key && state.fingerprint === fingerprint) {
    return state.key;
  }
  const nextKey = keyGen(input.eventKind);
  state.key = nextKey;
  state.fingerprint = fingerprint;
  return nextKey;
}

export function resetShiftIdempotencyState(state: ShiftOpsIdempotencyState): void {
  state.key = null;
  state.fingerprint = null;
}

const COPY: Record<
  SupportedLang,
  {
    title: string;
    subtitle: string;
    zeroFeeBadge: string;
    unauthMsg: string;
    dbUnavailable: string;
    refreshBtn: string;
    tabs: Record<WorkerShiftOpsSection, string>;
    reportingTitle: string;
    reportingDesc: string;
    reportingGateLabel: string;
    reportingNoteLabel: string;
    reportingAckBtn: string;
    captainTitle: string;
    captainDesc: string;
    captainNoteLabel: string;
    captainPingBtn: string;
    checklistTitle: string;
    checklistDesc: string;
    checklistBtn: string;
    breakTitle: string;
    breakDesc: string;
    breakStartBtn: string;
    breakEndBtn: string;
    summaryTitle: string;
    summaryDesc: string;
    summaryConfirmBtn: string;
    recentEventsTitle: string;
    noEvents: string;
    savedPrefix: string;
  }
> = {
  en: {
    title: 'Shift Operations & Guide',
    subtitle: 'Gate reporting guide, masked team lead escalation, pre-shift checks, breaks, and summary.',
    zeroFeeBadge: '₹0 Worker Fee · No Wallet · Direct Bank DBT',
    unauthMsg: 'Sign in with a verified WORKER session to record live shift events.',
    dbUnavailable: 'PostgreSQL persistence is currently unavailable (503 DB_UNAVAILABLE). No fake confirmation recorded.',
    refreshBtn: 'Refresh Log',
    tabs: {
      reporting: 'Reporting Guide',
      captain: 'Team Lead Contact',
      checklist: 'Shift Checklist',
      'break-timer': 'Break Log',
      summary: 'Shift Summary',
    },
    reportingTitle: 'Venue Gate & Uniform Guide',
    reportingDesc: 'Report 20 minutes before shift start in clean black trousers, white shirt, and closed shoes.',
    reportingGateLabel: 'Coarse Venue Gate / Zone',
    reportingNoteLabel: 'Safe Arrival Readiness Note (zero PII/GPS)',
    reportingAckBtn: 'Acknowledge Reporting Instructions',
    captainTitle: 'Masked Shift Captain Escalation',
    captainDesc: 'Send a safe shift-floor escalation ping without exposing personal phone numbers.',
    captainNoteLabel: 'Topic for Shift Captain (zero PII)',
    captainPingBtn: 'Send Masked Captain Ping',
    checklistTitle: 'Pre-Shift Safety & Grooming Checklist',
    checklistDesc: 'Confirm hygiene, footwear, and gate instructions before stepping onto the banquet floor.',
    checklistBtn: 'Record Checklist Complete',
    breakTitle: 'Shift Break Timestamps',
    breakDesc: 'Log meal and rest breaks with server-verified timestamps.',
    breakStartBtn: 'Log Break Start',
    breakEndBtn: 'Log Break End',
    summaryTitle: 'Post-Shift Verified Confirmation',
    summaryDesc: 'Verified hours flow straight to Direct Bank DBT settlement — ₹0 worker fee, no worker wallet.',
    summaryConfirmBtn: 'Confirm Shift Summary',
    recentEventsTitle: 'Recorded Shift Execution Events',
    noEvents: 'No shift execution events logged yet.',
    savedPrefix: 'Recorded live event',
  },
  te: {
    title: 'షిఫ్ట్ కార్యకలాపాలు & గైడ్',
    subtitle: 'గేట్ రిపోర్టింగ్, మాస్క్ చేసిన కెప్టెన్ సహాయం, చెక్‌లిస్ట్, బ్రేక్ లాగ్ మరియు షిఫ్ట్ సారాంశం.',
    zeroFeeBadge: '₹0 కార్మిక రుసుము · వాలెట్ లేదు · నేరుగా బ్యాంక్ DBT',
    unauthMsg: 'లైవ్ షిఫ్ట్ ఈవెంట్‌లను నమోదు చేయడానికి WORKER ఖాతాతో సైన్ ఇన్ చేయండి.',
    dbUnavailable: 'PostgreSQL డేటాబేస్ అందుబాటులో లేదు (503 DB_UNAVAILABLE). నకిలీ నిర్ధారణ చేయబడదు.',
    refreshBtn: 'రిఫ్రెష్ చేయండి',
    tabs: {
      reporting: 'రిపోర్టింగ్ గైడ్',
      captain: 'టీమ్ లీడ్ సంప్రదింపు',
      checklist: 'షిఫ్ట్ చెక్‌లిస్ట్',
      'break-timer': 'బ్రేక్ లాగ్',
      summary: 'షిఫ్ట్ సారాంశం',
    },
    reportingTitle: 'వేదిక గేట్ & యూనిఫాం గైడ్',
    reportingDesc: 'షిఫ్ట్‌కు 20 నిమిషాల ముందు నలుపు ప్యాంట్, తెలుపు షర్ట్, బూట్లతో గేట్ వద్ద రిపోర్ట్ చేయండి.',
    reportingGateLabel: 'వేదిక గేట్ / జోన్',
    reportingNoteLabel: 'సురక్షిత రిపోర్టింగ్ నోట్ (PII/GPS వద్దు)',
    reportingAckBtn: 'రిపోర్టింగ్ సూచనలను నిర్ధారించండి',
    captainTitle: 'మాస్క్ చేసిన టీమ్ లీడ్ సహాయం',
    captainDesc: 'వ్యక్తిగత ఫోన్ నంబర్లు లేకుండా షిఫ్ట్ కెప్టెన్‌కు సురక్షిత సందేశం పంపండి.',
    captainNoteLabel: 'కెప్టెన్ సహాయ విషయం (PII వద్దు)',
    captainPingBtn: 'కెప్టెన్ పింగ్ పంపండి',
    checklistTitle: 'ప్రీ-షిఫ్ట్ భద్రత చెక్‌లిస్ట్',
    checklistDesc: 'పరిశుభ్రత, దుస్తులు మరియు గేట్ నియమాలను నిర్ధారించండి.',
    checklistBtn: 'చెక్‌లిస్ట్ పూర్తి చేయండి',
    breakTitle: 'షిఫ్ట్ బ్రేక్ సమయాలు',
    breakDesc: 'భోజనం మరియు విశ్రాంతి విరామాలను సర్వర్ సమయంతో నమోదు చేయండి.',
    breakStartBtn: 'బ్రేక్ ప్రారంభం',
    breakEndBtn: 'బ్రేక్ ముగింపు',
    summaryTitle: 'షిఫ్ట్ ముగింపు నిర్ధారణ',
    summaryDesc: 'ధృవీకరించబడిన గంటలకు నేరుగా బ్యాంక్ DBT చెల్లింపు — ₹0 రుసుము, వాలెట్ లేదు.',
    summaryConfirmBtn: 'షిఫ్ట్ సారాంశాన్ని నిర్ధారించండి',
    recentEventsTitle: 'నమోదు చేసిన షిఫ్ట్ ఈవెంట్లు',
    noEvents: 'ఇంకా షిఫ్ట్ ఈవెంట్లు నమోదు కాలేదు.',
    savedPrefix: 'లైవ్ ఈవెంట్ నమోదైంది',
  },
  hi: {
    title: 'शिफ्ट संचालन और मार्गदर्शिका',
    subtitle: 'गेट रिपोर्टिंग गाइड, मास्क्ड टीम लीड संपर्क, चेकलिस्ट, ब्रेक लॉग और शिफ्ट सारांश।',
    zeroFeeBadge: '₹0 वर्कर शुल्क · कोई वॉलेट नहीं · सीधा बैंक DBT',
    unauthMsg: 'लाइव शिफ्ट इवेंट दर्ज करने के लिए अपने WORKER खाते से साइन इन करें।',
    dbUnavailable: 'PostgreSQL डेटाबेस अभी उपलब्ध नहीं है (503 DB_UNAVAILABLE)। कोई नकली पुष्टि नहीं की गई।',
    refreshBtn: 'लॉग रीफ्रेश करें',
    tabs: {
      reporting: 'रिपोर्टिंग गाइड',
      captain: 'टीम लीड संपर्क',
      checklist: 'शिफ्ट चेकलिस्ट',
      'break-timer': 'ब्रेक लॉग',
      summary: 'शिफ्ट सारांश',
    },
    reportingTitle: 'वेन्यू गेट और यूनिफॉर्म गाइड',
    reportingDesc: 'शिफ्ट से 20 मिनट पहले काली पैंट, सफेद शर्ट और साफ जूतों में रिपोर्ट करें।',
    reportingGateLabel: 'वेन्यू गेट / ज़ोन',
    reportingNoteLabel: 'सुरक्षित रिपोर्टिंग नोट (बिना PII/GPS)',
    reportingAckBtn: 'रिपोर्टिंग निर्देश स्वीकार करें',
    captainTitle: 'मास्क्ड शिफ्ट कैप्टन सहायता',
    captainDesc: 'व्यक्तिगत फोन नंबर साझा किए बिना शिफ्ट कैप्टन को सुरक्षित संदेश भेजें।',
    captainNoteLabel: 'कैप्टन के लिए विषय (बिना PII)',
    captainPingBtn: 'मास्क्ड कैप्टन पिंग भेजें',
    checklistTitle: 'प्री-शिफ्ट सुरक्षा और ग्रूमिंग चेकलिस्ट',
    checklistDesc: 'बैंक्वेट फ्लोर पर जाने से पहले स्वच्छता, यूनिफॉर्म और गेट नियमों की पुष्टि करें।',
    checklistBtn: 'चेकलिस्ट पूर्ण दर्ज करें',
    breakTitle: 'शिफ्ट ब्रेक समय लॉग',
    breakDesc: 'सर्वर-सत्यापित समय के साथ भोजन और विश्राम ब्रेक दर्ज करें।',
    breakStartBtn: 'ब्रेक शुरू करें',
    breakEndBtn: 'ब्रेक समाप्त करें',
    summaryTitle: 'शिफ्ट समाप्ति पुष्टि',
    summaryDesc: 'सत्यापित घंटों का भुगतान सीधे बैंक DBT से — ₹0 वर्कर शुल्क, कोई वॉलेट नहीं।',
    summaryConfirmBtn: 'शिफ्ट सारांश पुष्टि करें',
    recentEventsTitle: 'दर्ज शिफ्ट संचालन इवेंट',
    noEvents: 'अभी तक कोई शिफ्ट इवेंट दर्ज नहीं हुआ है।',
    savedPrefix: 'लाइव इवेंट दर्ज हुआ',
  },
};

export function V4WorkerShiftOpsPanel({
  authToken,
  authUser,
  initialSection = 'reporting',
  bookingId = null,
  assignmentId = null,
}: V4WorkerShiftOpsPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang];
  const uid = useId();
  const [section, setSection] = useState<WorkerShiftOpsSection>(initialSection);
  const [items, setItems] = useState<ShiftOpEventItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [coarseZone, setCoarseZone] = useState('Service Gate 2');
  const [safeNote, setSafeNote] = useState('Arriving in uniform at designated service gate.');
  const [captainNote, setCaptainNote] = useState('Requesting gate zone reporting clarification.');
  const idempotencyStateRef = useRef<ShiftOpsIdempotencyState>({ key: null, fingerprint: null });

  const isAuthorized = Boolean(authUser && (authUser.role === 'WORKER' || authUser.role === 'ADMIN'));

  useEffect(() => {
    resetShiftIdempotencyState(idempotencyStateRef.current);
  }, [authToken, bookingId, assignmentId]);

  useEffect(() => {
    resetShiftIdempotencyState(idempotencyStateRef.current);
    setSection(initialSection);
  }, [initialSection]);

  const buildHeaders = useCallback(
    (method: 'GET' | 'POST') =>
      buildCookieRequestHeaders({
        method,
        hasJsonBody: method === 'POST',
        extraHeaders: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      }),
    [authToken]
  );

  const loadEvents = useCallback(async () => {
    if (!isAuthorized) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/v1/final-ops/worker/shift-ops?limit=25', {
        method: 'GET',
        credentials: 'include',
        headers: buildHeaders('GET'),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; items?: ShiftOpEventItem[]; code?: string; error?: string }
        | null;
      if (res.status === 503 && data?.code === 'DB_UNAVAILABLE') {
        setErrorMsg(copy.dbUnavailable);
        return;
      }
      if (!res.ok || !data?.ok) {
        setErrorMsg(data?.error ?? `Unable to load shift ops (${res.status})`);
        return;
      }
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error loading shift ops');
    } finally {
      setLoading(false);
    }
  }, [buildHeaders, copy.dbUnavailable, isAuthorized]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  const submitEvent = async (payload: {
    eventKind: string;
    checklistCode?: string;
    statusTag: string;
    coarseZone?: string;
    safeNote?: string;
  }) => {
    if (!isAuthorized || busy) return;
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const idempotencyKey = resolveActionScopedShiftIdempotencyKey(idempotencyStateRef.current, {
        bookingId,
        assignmentId,
        eventKind: payload.eventKind,
        checklistCode: payload.checklistCode,
        statusTag: payload.statusTag,
        coarseZone: payload.coarseZone,
        safeNote: payload.safeNote,
      });
      const res = await fetch('/api/v1/final-ops/worker/shift-ops', {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders('POST'),
        body: JSON.stringify({
          ...(bookingId ? { bookingId } : {}),
          ...(assignmentId ? { assignmentId } : {}),
          eventKind: payload.eventKind,
          ...(payload.checklistCode ? { checklistCode: payload.checklistCode } : {}),
          statusTag: payload.statusTag,
          ...(payload.coarseZone ? { coarseZone: payload.coarseZone } : {}),
          ...(payload.safeNote ? { safeNote: payload.safeNote } : {}),
          idempotencyKey,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; item?: ShiftOpEventItem; code?: string; error?: string }
        | null;
      if (res.status === 503 && data?.code === 'DB_UNAVAILABLE') {
        setErrorMsg(copy.dbUnavailable);
        return;
      }
      if (!res.ok || !data?.ok || !data.item) {
        setErrorMsg(data?.error ?? `Action failed (${res.status})`);
        return;
      }
      resetShiftIdempotencyState(idempotencyStateRef.current);
      setNoticeMsg(`${copy.savedPrefix}: ${data.item.eventKind}`);
      setItems((prev) => [data.item!, ...prev].slice(0, 25));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error submitting shift event');
    } finally {
      setBusy(false);
    }
  };

  const renderedItems = useMemo(() => items, [items]);

  if (!isAuthorized) {
    return (
      <SurfaceCard elevation={1} padding="md" data-testid="v4-worker-shift-ops-unauth">
        <p className="text-sm text-[var(--ao-muted)]">{copy.unauthMsg}</p>
      </SurfaceCard>
    );
  }

  return (
    <div className="space-y-4 min-w-0" data-testid="v4-worker-shift-ops-panel">
      <SurfaceCard elevation={1} padding="md" className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Clock className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 className="ao-editorial-h1 text-lg text-[var(--ao-ink)]">{copy.title}</h2>
            </div>
            <p className="text-xs text-[var(--ao-muted)]">{copy.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <ZeroFeeTrustShield compact label={copy.zeroFeeBadge} />
            <Button
              type="button"
              variant="secondary"
              disabled={loading}
              onClick={() => void loadEvents()}
              leftIcon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />}
              className="min-h-11 text-xs"
            >
              {copy.refreshBtn}
            </Button>
          </div>
        </div>

        <div
          role="tablist"
          aria-label={copy.title}
          className="flex flex-wrap gap-2 border-t border-[var(--ao-border)] pt-3"
        >
          {SECTIONS.map((sec) => {
            const active = section === sec;
            return (
              <button
                key={sec}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`shift-ops-tab-${sec}`}
                onClick={() => {
                  resetShiftIdempotencyState(idempotencyStateRef.current);
                  setSection(sec);
                }}
                className={`ao-focus min-h-11 px-3 py-2 text-xs font-semibold rounded-[var(--ao-radius-md)] border transition-colors ${
                  active
                    ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                    : 'bg-[var(--ao-tonal-soft)] text-[var(--ao-ink-soft)] border-[var(--ao-border-strong)] hover:bg-[var(--ao-hover-tint)]'
                }`}
              >
                {copy.tabs[sec]}
              </button>
            );
          })}
        </div>
      </SurfaceCard>

      {errorMsg && (
        <div
          role="alert"
          data-testid="shift-ops-error"
          className="rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-4 py-3 text-xs text-[var(--ao-danger-fg)]"
        >
          {errorMsg}
        </div>
      )}

      {noticeMsg && (
        <div
          role="status"
          data-testid="shift-ops-notice"
          className="rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] px-4 py-3 text-xs text-[var(--ao-success-fg)]"
        >
          {noticeMsg}
        </div>
      )}

      {section === 'reporting' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="shift-section-reporting">
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.reportingTitle}</h3>
          </div>
          <p className="text-xs text-[var(--ao-muted)]">{copy.reportingDesc}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor={`${uid}-zone`} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                {copy.reportingGateLabel}
              </label>
              <input
                id={`${uid}-zone`}
                type="text"
                value={coarseZone}
                onChange={(e) => {
                  resetShiftIdempotencyState(idempotencyStateRef.current);
                  setCoarseZone(e.target.value);
                }}
                className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor={`${uid}-note`} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                {copy.reportingNoteLabel}
              </label>
              <input
                id={`${uid}-note`}
                type="text"
                value={safeNote}
                onChange={(e) => {
                  resetShiftIdempotencyState(idempotencyStateRef.current);
                  setSafeNote(e.target.value);
                }}
                className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
              />
            </div>
          </div>
          <Button
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() =>
              void submitEvent({
                eventKind: 'REPORTING_ACK',
                checklistCode: 'GATE_ARRIVAL_OK',
                statusTag: 'ACKNOWLEDGED',
                coarseZone,
                safeNote,
              })
            }
            className="min-h-11 text-xs"
          >
            {copy.reportingAckBtn}
          </Button>
        </SurfaceCard>
      )}

      {section === 'captain' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="shift-section-captain">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.captainTitle}</h3>
          </div>
          <p className="text-xs text-[var(--ao-muted)]">{copy.captainDesc}</p>
          <div className="space-y-1">
            <label htmlFor={`${uid}-captain`} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
              {copy.captainNoteLabel}
            </label>
            <input
              id={`${uid}-captain`}
              type="text"
              value={captainNote}
              onChange={(e) => {
                resetShiftIdempotencyState(idempotencyStateRef.current);
                setCaptainNote(e.target.value);
              }}
              className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
            />
          </div>
          <Button
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() =>
              void submitEvent({
                eventKind: 'CAPTAIN_PING',
                checklistCode: 'CAPTAIN_DESK',
                statusTag: 'ESCALATED',
                coarseZone,
                safeNote: captainNote,
              })
            }
            className="min-h-11 text-xs"
          >
            {copy.captainPingBtn}
          </Button>
        </SurfaceCard>
      )}

      {section === 'checklist' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="shift-section-checklist">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.checklistTitle}</h3>
          </div>
          <p className="text-xs text-[var(--ao-muted)]">{copy.checklistDesc}</p>
          <Button
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() =>
              void submitEvent({
                eventKind: 'CHECKLIST_DONE',
                checklistCode: 'UNIFORM_HYGIENE_PASS',
                statusTag: 'VERIFIED',
                coarseZone,
              })
            }
            className="min-h-11 text-xs"
          >
            {copy.checklistBtn}
          </Button>
        </SurfaceCard>
      )}

      {section === 'break-timer' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="shift-section-break-timer">
          <div className="flex items-center gap-2">
            <Coffee className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.breakTitle}</h3>
          </div>
          <p className="text-xs text-[var(--ao-muted)]">{copy.breakDesc}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void submitEvent({
                  eventKind: 'BREAK_START',
                  checklistCode: 'MEAL_BREAK',
                  statusTag: 'LOGGED',
                })
              }
              className="min-h-11 text-xs"
            >
              {copy.breakStartBtn}
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={busy}
              onClick={() =>
                void submitEvent({
                  eventKind: 'BREAK_END',
                  checklistCode: 'MEAL_BREAK',
                  statusTag: 'VERIFIED',
                })
              }
              className="min-h-11 text-xs"
            >
              {copy.breakEndBtn}
            </Button>
          </div>
        </SurfaceCard>
      )}

      {section === 'summary' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="shift-section-summary">
          <div className="flex items-center gap-2">
            <FileCheck2 className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.summaryTitle}</h3>
          </div>
          <p className="text-xs text-[var(--ao-muted)]">{copy.summaryDesc}</p>
          <Button
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() =>
              void submitEvent({
                eventKind: 'SUMMARY_CONFIRM',
                checklistCode: 'SHIFT_CLOSE_OK',
                statusTag: 'VERIFIED',
              })
            }
            className="min-h-11 text-xs"
          >
            {copy.summaryConfirmBtn}
          </Button>
        </SurfaceCard>
      )}

      <SurfaceCard elevation={1} padding="md" className="space-y-2">
        <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.recentEventsTitle}</h3>
        {renderedItems.length === 0 ? (
          <p className="text-xs text-[var(--ao-muted)]">{copy.noEvents}</p>
        ) : (
          <ul className="divide-y divide-[var(--ao-border)]">
            {renderedItems.map((item) => (
              <li key={item.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[var(--ao-success-fg)] shrink-0" aria-hidden="true" />
                  <span className="font-mono font-medium text-[var(--ao-ink)]">{item.eventKind}</span>
                  {item.coarseZone && <span className="text-[var(--ao-muted)]">· {item.coarseZone}</span>}
                </div>
                <StatusPill tone="neutral" label={item.statusTag} mono showDot={false} />
              </li>
            ))}
          </ul>
        )}
      </SurfaceCard>
    </div>
  );
}

export default V4WorkerShiftOpsPanel;
