/**
 * AtithiOps V15.10 — Wave V4-09C/D-BATCH3: Worker Schedule & Availability Panel (EN / తె / हि)
 * Covers 4 destinations:
 *   - worker.schedule.availability   (My Availability)
 *   - worker.schedule.past           (Past Shifts — Rs.0 fee, NO wallet, Direct Bank DBT)
 *   - worker.schedule.reminders      (Arrival Reminders)
 *   - worker.schedule.cancellation   (Cancellation Notice)
 */
import React, { useCallback, useEffect, useId, useState } from 'react';
import { Bell, Calendar, Clock, RefreshCw } from 'lucide-react';
import { useI18n, type SupportedLang } from '../i18n';
import { buildCookieRequestHeaders, type ClientSessionUser } from '../domain/productApiClient';
import { Button, StatusPill, SurfaceCard, ZeroFeeTrustShield } from '../ui';

export type WorkerScheduleOpsSection =
  | 'availability'
  | 'past'
  | 'reminders'
  | 'cancellation';

export interface V4WorkerScheduleOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialSection?: WorkerScheduleOpsSection;
}

interface AvailabilityItem {
  id: string;
  eventKind: string;
  shiftDate: string | null;
  windowCode: string;
  cityCode: string;
  isAvailable: boolean;
  safeNote: string | null;
  createdAt: string;
}

interface PastShiftItem {
  assignmentId: string;
  bookingId: string;
  title: string;
  roleCode: string;
  bookingStatus: string;
  startsAt: string;
  endsAt: string;
  workerFeePaise: number;
  settlementRail: string;
}

const SECTIONS: readonly WorkerScheduleOpsSection[] = [
  'availability',
  'past',
  'reminders',
  'cancellation',
];

const COPY: Record<
  SupportedLang,
  {
    title: string;
    subtitle: string;
    zeroFeeBadge: string;
    unauthMsg: string;
    dbUnavailable: string;
    refreshBtn: string;
    tabs: Record<WorkerScheduleOpsSection, string>;
    availTitle: string;
    cityLabel: string;
    windowLabel: string;
    availBtn: string;
    pastTitle: string;
    noPast: string;
    remindersTitle: string;
    remindersDesc: string;
    remindersBtn: string;
    cancelTitle: string;
    cancelDesc: string;
    cancelBtn: string;
    recentTitle: string;
  }
> = {
  en: {
    title: 'Schedule, Availability & Past Shifts',
    subtitle: 'Preferred shift windows, verified past assignments (₹0 worker fee DBT), arrival reminders, and cancellation rules.',
    zeroFeeBadge: '₹0 Worker Fee · No Wallet · Direct Bank DBT',
    unauthMsg: 'Sign in with a verified WORKER session to manage availability and inspect past shifts.',
    dbUnavailable: 'PostgreSQL persistence unavailable (503 DB_UNAVAILABLE). No local fabrication shown.',
    refreshBtn: 'Refresh',
    tabs: {
      availability: 'My Availability',
      past: 'Past Shifts',
      reminders: 'Arrival Reminders',
      cancellation: 'Cancellation Notice',
    },
    availTitle: 'Set Preferred Shift Window & Operating City',
    cityLabel: 'City Code (e.g. HYD, BLR, DEL)',
    windowLabel: 'Shift Window',
    availBtn: 'Save Availability Slot',
    pastTitle: 'Completed & Verified Past Shifts',
    noPast: 'No past shifts recorded yet.',
    remindersTitle: 'Pre-Shift Reporting Reminders',
    remindersDesc: 'Acknowledge automatic 2-hour pre-shift arrival reminder delivery.',
    remindersBtn: 'Enable Pre-Shift Reminder',
    cancelTitle: 'Transparent Worker Cancellation Notice',
    cancelDesc: 'Giving at least 12 hours notice prevents no-show penalties and triggers clean standby replacement.',
    cancelBtn: 'Acknowledge Notice Policy',
    recentTitle: 'Recorded Availability & Reminder Log',
  },
  te: {
    title: 'షెడ్యూల్, లభ్యత & గత షిఫ్టులు',
    subtitle: 'సమయ లభ్యత, గత షిఫ్టులు (₹0 రుసుము DBT), రిమైండర్లు మరియు రద్దు నియమాలు.',
    zeroFeeBadge: '₹0 కార్మిక రుసుము · వాలెట్ లేదు · నేరుగా బ్యాంక్ DBT',
    unauthMsg: 'షెడ్యూల్ మరియు గత షిఫ్టుల కోసం WORKER ఖాతాతో సైన్ ఇన్ చేయండి.',
    dbUnavailable: 'PostgreSQL డేటాబేస్ అందుబాటులో లేదు (503 DB_UNAVAILABLE).',
    refreshBtn: 'రిఫ్రెష్',
    tabs: {
      availability: 'నా లభ్యత',
      past: 'గత షిఫ్టులు',
      reminders: 'రాక రిమైండర్లు',
      cancellation: 'రద్దు నోటీసు',
    },
    availTitle: 'నగరం & షిఫ్ట్ సమయ లభ్యతను సెట్ చేయండి',
    cityLabel: 'నగరం కోడ్ (ఉదా. HYD, BLR)',
    windowLabel: 'షిఫ్ట్ సమయం',
    availBtn: 'లభ్యతను సేవ్ చేయండి',
    pastTitle: 'పూర్తయిన గత షిఫ్టులు',
    noPast: 'ఇంకా గత షిఫ్టులు లేవు.',
    remindersTitle: 'షిఫ్ట్‌కు ముందు రిమైండర్లు',
    remindersDesc: 'షిఫ్ట్‌కు 2 గంటల ముందు రిమైండర్ నోటిఫికేషన్‌ను నిర్ధారించండి.',
    remindersBtn: 'రిమైండర్‌ను ప్రారంభించండి',
    cancelTitle: 'పారదర్శక రద్దు నోటీసు నియమాలు',
    cancelDesc: '12 గంటల ముందు సమాచారం ఇస్తే పెనాల్టీ లేకుండా స్టాండ్‌బై మార్పు జరుగుతుంది.',
    cancelBtn: 'రద్దు నియమాలను అంగీకరించండి',
    recentTitle: 'నమోదు చేసిన లభ్యత లాగ్',
  },
  hi: {
    title: 'शेड्यूल, उपलब्धता और पिछली शिफ्ट',
    subtitle: 'पसंदीदा शिफ्ट समय, सत्यापित पिछली शिफ्ट (₹0 शुल्क DBT), रिमाइंडर और रद्दीकरण नियम।',
    zeroFeeBadge: '₹0 वर्कर शुल्क · कोई वॉलेट नहीं · सीधा बैंक DBT',
    unauthMsg: 'उपलब्धता और पिछली शिफ्ट देखने के लिए WORKER खाते से साइन इन करें।',
    dbUnavailable: 'PostgreSQL डेटाबेस उपलब्ध नहीं है (503 DB_UNAVAILABLE)।',
    refreshBtn: 'रीफ्रेश',
    tabs: {
      availability: 'मेरी उपलब्धता',
      past: 'पिछली शिफ्ट',
      reminders: 'आगमन रिमाइंडर',
      cancellation: 'रद्दीकरण नियम',
    },
    availTitle: 'शहर और शिफ्ट समय उपलब्धता चुनें',
    cityLabel: 'शहर कोड (जैसे HYD, BLR, DEL)',
    windowLabel: 'शिफ्ट समय',
    availBtn: 'उपलब्धता सहेजें',
    pastTitle: 'सत्यापित पिछली शिफ्ट सूची',
    noPast: 'अभी तक कोई पिछली शिफ्ट रिकॉर्ड नहीं है।',
    remindersTitle: 'शिफ्ट-पूर्व रिपोर्टिंग रिमाइंडर',
    remindersDesc: 'शिफ्ट से 2 घंटे पहले आगमन रिमाइंडर की पुष्टि करें।',
    remindersBtn: 'प्री-शिफ्ट रिमाइंडर सक्रिय करें',
    cancelTitle: 'पारदर्शी वर्कर रद्दीकरण नियम',
    cancelDesc: 'कम से कम 12 घंटे पहले सूचना देने से नो-शो दंड से बचाव और स्टैंडबाय बदलाव होता है।',
    cancelBtn: 'रद्दीकरण नियम स्वीकार करें',
    recentTitle: 'दर्ज उपलब्धता और रिमाइंडर लॉग',
  },
};

export function V4WorkerScheduleOpsPanel({
  authToken,
  authUser,
  initialSection = 'availability',
}: V4WorkerScheduleOpsPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang];
  const uid = useId();
  const [section, setSection] = useState<WorkerScheduleOpsSection>(initialSection);
  const [availability, setAvailability] = useState<AvailabilityItem[]>([]);
  const [pastShifts, setPastShifts] = useState<PastShiftItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [cityCode, setCityCode] = useState('HYD');
  const [windowCode, setWindowCode] = useState<'MORNING' | 'AFTERNOON' | 'EVENING' | 'NIGHT' | 'ANY'>('EVENING');

  const isAuthorized = Boolean(authUser && (authUser.role === 'WORKER' || authUser.role === 'ADMIN'));

  useEffect(() => {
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

  const loadScheduleData = useCallback(async () => {
    if (!isAuthorized) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [aRes, pRes] = await Promise.all([
        fetch('/api/v1/final-ops/worker/availability?limit=25', {
          method: 'GET',
          credentials: 'include',
          headers: buildHeaders('GET'),
        }),
        fetch('/api/v1/final-ops/worker/past-shifts?limit=25', {
          method: 'GET',
          credentials: 'include',
          headers: buildHeaders('GET'),
        }),
      ]);
      const aJson = (await aRes.json().catch(() => null)) as { ok?: boolean; items?: AvailabilityItem[]; code?: string } | null;
      const pJson = (await pRes.json().catch(() => null)) as { ok?: boolean; items?: PastShiftItem[]; code?: string } | null;
      if ((aRes.status === 503 && aJson?.code === 'DB_UNAVAILABLE') || (pRes.status === 503 && pJson?.code === 'DB_UNAVAILABLE')) {
        setErrorMsg(copy.dbUnavailable);
        return;
      }
      if (aRes.ok && aJson?.ok) setAvailability(Array.isArray(aJson.items) ? aJson.items : []);
      if (pRes.ok && pJson?.ok) setPastShifts(Array.isArray(pJson.items) ? pJson.items : []);
    } finally {
      setLoading(false);
    }
  }, [buildHeaders, copy.dbUnavailable, isAuthorized]);

  useEffect(() => {
    void loadScheduleData();
  }, [loadScheduleData]);

  const postAvailabilityEvent = async (eventKind: 'AVAILABILITY_SLOT' | 'REMINDER_PREF' | 'CANCELLATION_ACK', safeNote?: string) => {
    if (!isAuthorized || busy) return;
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await fetch('/api/v1/final-ops/worker/availability', {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders('POST'),
        body: JSON.stringify({
          eventKind,
          windowCode,
          cityCode: cityCode.trim().toUpperCase() || 'HYD',
          isAvailable: true,
          ...(safeNote ? { safeNote } : {}),
          idempotencyKey: `sched-${eventKind.toLowerCase()}-${Date.now()}`,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; item?: AvailabilityItem; code?: string; error?: string }
        | null;
      if (res.status === 503 && data?.code === 'DB_UNAVAILABLE') {
        setErrorMsg(copy.dbUnavailable);
        return;
      }
      if (!res.ok || !data?.ok || !data.item) {
        setErrorMsg(data?.error ?? `Action failed (${res.status})`);
        return;
      }
      setNoticeMsg(`${data.item.eventKind}: ${data.item.cityCode} (${data.item.windowCode})`);
      setAvailability((prev) => [data.item!, ...prev].slice(0, 25));
    } finally {
      setBusy(false);
    }
  };

  if (!isAuthorized) {
    return (
      <SurfaceCard elevation={1} padding="md" data-testid="v4-worker-schedule-ops-unauth">
        <p className="text-sm text-[var(--ao-muted)]">{copy.unauthMsg}</p>
      </SurfaceCard>
    );
  }

  return (
    <div className="space-y-4 min-w-0" data-testid="v4-worker-schedule-ops-panel">
      <SurfaceCard elevation={1} padding="md" className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Calendar className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 className="ao-editorial-h1 text-lg text-[var(--ao-ink)]">{copy.title}</h2>
            </div>
            <p className="text-xs text-[var(--ao-muted)]">{copy.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ZeroFeeTrustShield compact label={copy.zeroFeeBadge} />
            <Button
              type="button"
              variant="secondary"
              disabled={loading}
              onClick={() => void loadScheduleData()}
              leftIcon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />}
              className="min-h-11 text-xs"
            >
              {copy.refreshBtn}
            </Button>
          </div>
        </div>

        <div role="tablist" aria-label={copy.title} className="flex flex-wrap gap-2 border-t border-[var(--ao-border)] pt-3">
          {SECTIONS.map((sec) => {
            const active = section === sec;
            return (
              <button
                key={sec}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`schedule-ops-tab-${sec}`}
                onClick={() => setSection(sec)}
                className={`ao-focus min-h-11 px-3 py-2 text-xs font-semibold rounded-[var(--ao-radius-md)] border ${
                  active
                    ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                    : 'bg-[var(--ao-tonal-soft)] text-[var(--ao-ink-soft)] border-[var(--ao-border-strong)]'
                }`}
              >
                {copy.tabs[sec]}
              </button>
            );
          })}
        </div>
      </SurfaceCard>

      {errorMsg && (
        <div role="alert" className="rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-4 py-3 text-xs text-[var(--ao-danger-fg)]">
          {errorMsg}
        </div>
      )}
      {noticeMsg && (
        <div role="status" className="rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] px-4 py-3 text-xs text-[var(--ao-success-fg)]">
          {noticeMsg}
        </div>
      )}

      {section === 'availability' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="schedule-section-availability">
          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.availTitle}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor={`${uid}-city`} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                {copy.cityLabel}
              </label>
              <input
                id={`${uid}-city`}
                type="text"
                value={cityCode}
                onChange={(e) => setCityCode(e.target.value.toUpperCase())}
                className="ao-focus w-full min-h-11 px-3 text-xs font-mono border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor={`${uid}-win`} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                {copy.windowLabel}
              </label>
              <select
                id={`${uid}-win`}
                value={windowCode}
                onChange={(e) => setWindowCode(e.target.value as typeof windowCode)}
                className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
              >
                <option value="MORNING">MORNING</option>
                <option value="AFTERNOON">AFTERNOON</option>
                <option value="EVENING">EVENING</option>
                <option value="NIGHT">NIGHT</option>
                <option value="ANY">ANY</option>
              </select>
            </div>
          </div>
          <Button
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() => void postAvailabilityEvent('AVAILABILITY_SLOT', 'Preferred slot updated')}
            className="min-h-11 text-xs"
          >
            {copy.availBtn}
          </Button>
        </SurfaceCard>
      )}

      {section === 'past' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-2" data-testid="schedule-section-past">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.pastTitle}</h3>
          </div>
          {pastShifts.length === 0 ? (
            <p className="text-xs text-[var(--ao-muted)]">{copy.noPast}</p>
          ) : (
            <ul className="divide-y divide-[var(--ao-border)]">
              {pastShifts.map((s) => (
                <li key={s.assignmentId} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-[var(--ao-ink)]">{s.title} ({s.roleCode})</span>
                  <StatusPill tone="success" label="₹0 Fee · DBT" mono showDot={false} />
                </li>
              ))}
            </ul>
          )}
        </SurfaceCard>
      )}

      {section === 'reminders' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="schedule-section-reminders">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.remindersTitle}</h3>
          </div>
          <p className="text-xs text-[var(--ao-muted)]">{copy.remindersDesc}</p>
          <Button
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() => void postAvailabilityEvent('REMINDER_PREF', '2-hour pre-shift reminder active')}
            className="min-h-11 text-xs"
          >
            {copy.remindersBtn}
          </Button>
        </SurfaceCard>
      )}

      {section === 'cancellation' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="schedule-section-cancellation">
          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.cancelTitle}</h3>
          <p className="text-xs text-[var(--ao-muted)]">{copy.cancelDesc}</p>
          <Button
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() => void postAvailabilityEvent('CANCELLATION_ACK', '12-hour notice policy acknowledged')}
            className="min-h-11 text-xs"
          >
            {copy.cancelBtn}
          </Button>
        </SurfaceCard>
      )}

      <SurfaceCard elevation={1} padding="md" className="space-y-2">
        <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.recentTitle}</h3>
        <ul className="divide-y divide-[var(--ao-border)]">
          {availability.map((row) => (
            <li key={row.id} className="py-2 flex items-center justify-between gap-2 text-xs">
              <span className="font-mono text-[var(--ao-ink)]">{row.eventKind} · {row.cityCode} ({row.windowCode})</span>
              <StatusPill tone="neutral" label={row.isAvailable ? 'AVAILABLE' : 'OFF'} mono showDot={false} />
            </li>
          ))}
        </ul>
      </SurfaceCard>
    </div>
  );
}

export default V4WorkerScheduleOpsPanel;
