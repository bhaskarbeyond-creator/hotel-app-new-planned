/**
 * AtithiOps V15.10 — Wave V4-09C/D-BATCH3: Worker Safety & Respect Guide Panel (EN / తె / हि)
 * Covers 5 destinations:
 *   - worker.safety.emergency    (Emergency Contacts — 112 + escalation)
 *   - worker.safety.guidelines   (Venue Safety Rules)
 *   - worker.safety.respect      (Dignity Charter)
 *   - worker.safety.check-in     (Safe Arrival Note — zero exact GPS)
 *   - worker.safety.training     (Quick Refresher)
 */
import React, { useCallback, useEffect, useId, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  HeartHandshake,
  PhoneCall,
  ShieldAlert,
} from 'lucide-react';
import { useI18n, type SupportedLang } from '../i18n';
import { buildCookieRequestHeaders, type ClientSessionUser } from '../domain/productApiClient';
import { Button, SurfaceCard, ZeroFeeTrustShield } from '../ui';

export type WorkerSafetyGuideSection =
  | 'emergency'
  | 'guidelines'
  | 'respect'
  | 'check-in'
  | 'training';

export interface V4WorkerSafetyGuidePanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialSection?: WorkerSafetyGuideSection;
}

const SECTIONS: readonly WorkerSafetyGuideSection[] = [
  'emergency',
  'guidelines',
  'respect',
  'check-in',
  'training',
];

const COPY: Record<
  SupportedLang,
  {
    title: string;
    subtitle: string;
    zeroFeeBadge: string;
    unauthMsg: string;
    dbUnavailable: string;
    tabs: Record<WorkerSafetyGuideSection, string>;
    emergencyTitle: string;
    emergencyDesc: string;
    call112Btn: string;
    emergencyEscBtn: string;
    guidelinesTitle: string;
    guidelinesList: readonly string[];
    respectTitle: string;
    respectDesc: string;
    respectAckBtn: string;
    checkInTitle: string;
    checkInDesc: string;
    checkInCityLabel: string;
    checkInNoteLabel: string;
    checkInBtn: string;
    trainingTitle: string;
    trainingDesc: string;
    trainingBtn: string;
  }
> = {
  en: {
    title: 'Safety, Dignity & Safe Return Guide',
    subtitle: 'Emergency 112 escalation, banquet safety guidelines, dignity charter, late-night safe check-in, and quick refresher.',
    zeroFeeBadge: '₹0 Worker Fee · Safe-Work Priority',
    unauthMsg: 'Sign in with a verified WORKER session to record safe check-ins and refresher completions.',
    dbUnavailable: 'PostgreSQL persistence unavailable (503 DB_UNAVAILABLE). Call 112 directly if in immediate danger.',
    tabs: {
      emergency: 'Emergency Contacts',
      guidelines: 'Venue Safety Rules',
      respect: 'Dignity Charter',
      'check-in': 'Safe Arrival Note',
      training: 'Quick Refresher',
    },
    emergencyTitle: 'Immediate Emergency & Safety Escalation',
    emergencyDesc: 'If anyone faces physical threat, medical emergency, or harassment, dial 112 immediately — escalation is free.',
    call112Btn: 'Dial 112 Emergency (India)',
    emergencyEscBtn: 'Log Masked Safety Desk Alert',
    guidelinesTitle: 'Banquet Floor, Kitchen & Late-Night Transport Rules',
    guidelinesList: [
      'Wear closed non-slip footwear near chafing dishes, service ramps, and kitchen pass doors.',
      'Never lift hot tandoors or stacked chafing trays alone — request a two-person carry.',
      'For shifts ending after 23:00 IST, exit via the lit service gate and record Safe Return check-in.',
    ],
    respectTitle: 'Zero-Tolerance Dignity Charter',
    respectDesc: 'Verbal abuse, withholding wages, or harassment at any property triggers mandatory safety review.',
    respectAckBtn: 'Acknowledge Dignity Charter',
    checkInTitle: 'Late-Night Safe Return Note (Zero GPS)',
    checkInDesc: 'Confirm you reached home or transit safely without sharing raw GPS coordinates or home address.',
    checkInCityLabel: 'City Code',
    checkInNoteLabel: 'Safe Arrival Note (zero GPS/address)',
    checkInBtn: 'Confirm Safe Return Check-In',
    trainingTitle: '2-Minute Hospitality Safety Refresher',
    trainingDesc: 'Refresh fire-exit awareness, food handling hygiene, and SOS escalation rules.',
    trainingBtn: 'Mark Quick Refresher Completed',
  },
  te: {
    title: 'భద్రత, గౌరవం & సురక్షిత రాక గైడ్',
    subtitle: 'అత్యవసర 112 సంప్రదింపు, వేదిక భద్రతా నియమాలు, గౌరవ చార్టర్, రాత్రి సురక్షిత నోట్ & శిక్షణ.',
    zeroFeeBadge: '₹0 కార్మిక రుసుము · సురక్షిత పని ప్రాధాన్యత',
    unauthMsg: 'సురక్షిత నోట్ మరియు శిక్షణ పూర్తి చేయడానికి WORKER ఖాతాతో సైన్ ఇన్ చేయండి.',
    dbUnavailable: 'PostgreSQL డేటాబేస్ అందుబాటులో లేదు (503 DB_UNAVAILABLE). అత్యవసరమైతే 112 కు కాల్ చేయండి.',
    tabs: {
      emergency: 'అత్యవసర నంబర్లు',
      guidelines: 'వేదిక భద్రతా నియమాలు',
      respect: 'గౌరవ చార్టర్',
      'check-in': 'సురక్షిత రాక నోట్',
      training: 'త్వరిత రిఫ్రెషర్',
    },
    emergencyTitle: 'తక్షణ అత్యవసర సహాయం',
    emergencyDesc: 'ప్రమాదం లేదా వేధింపు ఎదురైతే వెంటనే 112 కు కాల్ చేయండి — సేవ పూర్తిగా ఉచితం.',
    call112Btn: '112 అత్యవసర కాల్',
    emergencyEscBtn: 'మాస్క్ చేసిన సేఫ్టీ డెస్క్ అలర్ట్ పంపండి',
    guidelinesTitle: 'కిచెన్, బాంక్వెట్ మరియు రాత్రి ప్రయాణ నియమాలు',
    guidelinesList: [
      'కిచెన్ మరియు సర్వీస్ ప్రాంతాల్లో స్లిప్ కాని బూట్లు ధరించండి.',
      'వేడి పాత్రలను ఒంటరిగా ఎత్తకండి — ఇద్దరి సహాయం తీసుకోండి.',
      'రాత్రి 11 గంటల తర్వాత వెలుతురు ఉన్న గేట్ నుండి బయటకు వచ్చి సురక్షిత నోట్ నమోదు చేయండి.',
    ],
    respectTitle: 'జీరో-టాలరెన్స్ గౌరవ చార్టర్',
    respectDesc: 'వేధింపులు లేదా వేతన ఆలస్యంపై తప్పనిసరి సమీక్ష జరుగుతుంది.',
    respectAckBtn: 'గౌరవ చార్టర్‌ను నిర్ధారించండి',
    checkInTitle: 'రాత్రి సురక్షిత రాక నోట్ (GPS లేకుండా)',
    checkInDesc: 'GPS లేదా ఇంటి చిరునామా లేకుండా మీరు క్షేమంగా చేరుకున్నారని నమోదు చేయండి.',
    checkInCityLabel: 'నగరం కోడ్',
    checkInNoteLabel: 'సురక్షిత నోట్ (GPS/చిరునామా వద్దు)',
    checkInBtn: 'సురక్షిత రాకను నిర్ధారించండి',
    trainingTitle: '2 నిమిషాల భద్రతా రిఫ్రెషర్',
    trainingDesc: 'అగ్ని నివారణ, ఆహార పరిశుభ్రత మరియు SOS నియమాలను పునఃసమీక్షించండి.',
    trainingBtn: 'రిఫ్రెషర్ పూర్తయినట్లు నమోదు చేయండి',
  },
  hi: {
    title: 'सुरक्षा, सम्मान और सुरक्षित वापसी गाइड',
    subtitle: 'आपातकालीन 112 संपर्क, वेन्यू सुरक्षा नियम, सम्मान चार्टर, सुरक्षित वापसी नोट और त्वरित प्रशिक्षण।',
    zeroFeeBadge: '₹0 वर्कर शुल्क · सुरक्षित कार्य प्राथमिकता',
    unauthMsg: 'सुरक्षित वापसी नोट और प्रशिक्षण दर्ज करने के लिए WORKER खाते से साइन इन करें।',
    dbUnavailable: 'PostgreSQL डेटाबेस उपलब्ध नहीं है (503 DB_UNAVAILABLE)। खतरे में तुरंत 112 पर कॉल करें।',
    tabs: {
      emergency: 'आपातकालीन संपर्क',
      guidelines: 'वेन्यू सुरक्षा नियम',
      respect: 'सम्मान चार्टर',
      'check-in': 'सुरक्षित वापसी नोट',
      training: 'त्वरित रिफ्रेशर',
    },
    emergencyTitle: 'तत्काल आपातकालीन और सुरक्षा सहायता',
    emergencyDesc: 'किसी भी खतरे या उत्पीड़न की स्थिति में तुरंत 112 पर कॉल करें — यह सेवा नि:शुल्क है।',
    call112Btn: '112 आपातकालीन कॉल (भारत)',
    emergencyEscBtn: 'मास्क्ड सेफ्टी डेस्क अलर्ट भेजें',
    guidelinesTitle: 'बैंक्वेट फ्लोर, किचन और देर रात के नियम',
    guidelinesList: [
      'किचन और सर्विस गेट के पास नॉन-स्लिप बंद जूते पहनें।',
      'गर्म बर्तन या भारी ट्रे अकेले न उठाएं — साथी की मदद लें।',
      'रात 11 बजे के बाद रोशनी वाले सर्विस गेट से निकलें और सुरक्षित वापसी नोट दर्ज करें।',
    ],
    respectTitle: 'ज़ीरो-टॉलरेंस सम्मान चार्टर',
    respectDesc: 'दुर्व्यवहार या वेतन रोकने की हर शिकायत पर अनिवार्य सुरक्षा जांच होती है।',
    respectAckBtn: 'सम्मान चार्टर स्वीकार करें',
    checkInTitle: 'देर रात सुरक्षित वापसी नोट (बिना GPS)',
    checkInDesc: 'बिना सटीक GPS या घर का पता साझा किए सुरक्षित पहुंचने की पुष्टि दर्ज करें।',
    checkInCityLabel: 'शहर कोड',
    checkInNoteLabel: 'सुरक्षित वापसी नोट (बिना GPS/पता)',
    checkInBtn: 'सुरक्षित वापसी की पुष्टि करें',
    trainingTitle: '2-मिनट हॉस्पिटैलिटी सुरक्षा रिफ्रेशर',
    trainingDesc: 'फायर एग्जिट, खाद्य स्वच्छता और SOS एस्केलेशन नियम दोहराएं।',
    trainingBtn: 'रिफ्रेशर पूर्ण चिह्नित करें',
  },
};

export function V4WorkerSafetyGuidePanel({
  authToken,
  authUser,
  initialSection = 'emergency',
}: V4WorkerSafetyGuidePanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang];
  const uid = useId();
  const [section, setSection] = useState<WorkerSafetyGuideSection>(initialSection);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [cityCode, setCityCode] = useState('HYD');
  const [safeNote, setSafeNote] = useState('Reached main transit hub safely after late shift.');

  const isAuthorized = Boolean(authUser && (authUser.role === 'WORKER' || authUser.role === 'ADMIN'));

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const headersPost = useCallback(
    () =>
      buildCookieRequestHeaders({
        method: 'POST',
        hasJsonBody: true,
        extraHeaders: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      }),
    [authToken]
  );

  const postSafetyAlertTicket = async () => {
    if (!isAuthorized || busy) return;
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await fetch('/api/v1/final-ops/worker/support-tickets', {
        method: 'POST',
        credentials: 'include',
        headers: headersPost(),
        body: JSON.stringify({
          ticketRef: `WKSUP-${Date.now().toString(36).toUpperCase()}`,
          category: 'SAFETY_HELP',
          eventKind: 'OPENED',
          safeSummary: 'Requesting masked duty safety desk callback at venue floor.',
          feePaise: 0,
          idempotencyKey: `safety-desk-${Date.now()}`,
        }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; item?: { ticketRef: string }; code?: string; error?: string } | null;
      if (res.status === 503 && data?.code === 'DB_UNAVAILABLE') {
        setErrorMsg(copy.dbUnavailable);
        return;
      }
      if (!res.ok || !data?.ok || !data.item) {
        setErrorMsg(data?.error ?? `Escalation failed (${res.status})`);
        return;
      }
      setNoticeMsg(`Escalation logged: ${data.item.ticketRef}`);
    } finally {
      setBusy(false);
    }
  };

  const postQualAck = async (recordKind: 'CONDUCT_CHARTER_ACK' | 'TRAINING_COMPLETED', code: string) => {
    if (!isAuthorized || busy) return;
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await fetch('/api/v1/final-ops/worker/qualifications', {
        method: 'POST',
        credentials: 'include',
        headers: headersPost(),
        body: JSON.stringify({
          recordKind,
          code,
          locale: lang,
          status: recordKind === 'TRAINING_COMPLETED' ? 'VERIFIED' : 'ACKNOWLEDGED',
          idempotencyKey: `${code.toLowerCase()}-${Date.now()}`,
        }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; item?: { code: string }; code?: string; error?: string } | null;
      if (res.status === 503 && data?.code === 'DB_UNAVAILABLE') {
        setErrorMsg(copy.dbUnavailable);
        return;
      }
      if (!res.ok || !data?.ok || !data.item) {
        setErrorMsg(data?.error ?? `Action failed (${res.status})`);
        return;
      }
      setNoticeMsg(`Recorded: ${data.item.code}`);
    } finally {
      setBusy(false);
    }
  };

  const postSafeCheckIn = async () => {
    if (!isAuthorized || busy) return;
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await fetch('/api/v1/final-ops/worker/availability', {
        method: 'POST',
        credentials: 'include',
        headers: headersPost(),
        body: JSON.stringify({
          eventKind: 'SAFE_RETURN_NOTE',
          windowCode: 'LATE_SHIFT',
          cityCode: cityCode.trim().toUpperCase() || 'HYD',
          isAvailable: true,
          safeNote,
          idempotencyKey: `safe-return-${Date.now()}`,
        }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; item?: { id: string }; code?: string; error?: string } | null;
      if (res.status === 503 && data?.code === 'DB_UNAVAILABLE') {
        setErrorMsg(copy.dbUnavailable);
        return;
      }
      if (!res.ok || !data?.ok) {
        setErrorMsg(data?.error ?? `Safe return note failed (${res.status})`);
        return;
      }
      setNoticeMsg('Safe return check-in logged.');
    } finally {
      setBusy(false);
    }
  };

  if (!isAuthorized) {
    return (
      <SurfaceCard elevation={1} padding="md" data-testid="v4-worker-safety-guide-unauth">
        <p className="text-sm text-[var(--ao-muted)]">{copy.unauthMsg}</p>
      </SurfaceCard>
    );
  }

  return (
    <div className="space-y-4 min-w-0" data-testid="v4-worker-safety-guide-panel">
      <SurfaceCard elevation={1} padding="md" className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 className="ao-editorial-h1 text-lg text-[var(--ao-ink)]">{copy.title}</h2>
            </div>
            <p className="text-xs text-[var(--ao-muted)]">{copy.subtitle}</p>
          </div>
          <ZeroFeeTrustShield compact label={copy.zeroFeeBadge} />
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
                data-testid={`safety-guide-tab-${sec}`}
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

      {section === 'emergency' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="safety-section-emergency">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-[var(--ao-danger-fg)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.emergencyTitle}</h3>
          </div>
          <p className="text-xs text-[var(--ao-muted)]">{copy.emergencyDesc}</p>
          <div className="flex flex-wrap gap-2">
            <a
              href="tel:112"
              className="ao-focus inline-flex items-center gap-1.5 min-h-11 px-3.5 py-2 text-xs font-semibold rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-[var(--ao-danger-fg)]"
            >
              <PhoneCall className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{copy.call112Btn}</span>
            </a>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => void postSafetyAlertTicket()} className="min-h-11 text-xs">
              {copy.emergencyEscBtn}
            </Button>
          </div>
        </SurfaceCard>
      )}

      {section === 'guidelines' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-2" data-testid="safety-section-guidelines">
          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.guidelinesTitle}</h3>
          <ul className="list-disc pl-5 space-y-1.5 text-xs text-[var(--ao-ink-soft)]">
            {copy.guidelinesList.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </SurfaceCard>
      )}

      {section === 'respect' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="safety-section-respect">
          <div className="flex items-center gap-2">
            <HeartHandshake className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.respectTitle}</h3>
          </div>
          <p className="text-xs text-[var(--ao-muted)]">{copy.respectDesc}</p>
          <Button
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() => void postQualAck('CONDUCT_CHARTER_ACK', 'DIGNITY_CHARTER_V1')}
            className="min-h-11 text-xs"
          >
            {copy.respectAckBtn}
          </Button>
        </SurfaceCard>
      )}

      {section === 'check-in' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="safety-section-check-in">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.checkInTitle}</h3>
          </div>
          <p className="text-xs text-[var(--ao-muted)]">{copy.checkInDesc}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor={`${uid}-city`} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                {copy.checkInCityLabel}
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
              <label htmlFor={`${uid}-note`} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                {copy.checkInNoteLabel}
              </label>
              <input
                id={`${uid}-note`}
                type="text"
                value={safeNote}
                onChange={(e) => setSafeNote(e.target.value)}
                className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
              />
            </div>
          </div>
          <Button type="button" variant="primary" disabled={busy} onClick={() => void postSafeCheckIn()} className="min-h-11 text-xs">
            {copy.checkInBtn}
          </Button>
        </SurfaceCard>
      )}

      {section === 'training' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="safety-section-training">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.trainingTitle}</h3>
          </div>
          <p className="text-xs text-[var(--ao-muted)]">{copy.trainingDesc}</p>
          <Button
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() => void postQualAck('TRAINING_COMPLETED', 'SAFETY_REFRESHER_V1')}
            className="min-h-11 text-xs"
          >
            {copy.trainingBtn}
          </Button>
        </SurfaceCard>
      )}
    </div>
  );
}

export default V4WorkerSafetyGuidePanel;
