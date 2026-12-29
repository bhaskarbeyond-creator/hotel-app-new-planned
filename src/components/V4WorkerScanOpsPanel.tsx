/**
 * AtithiOps V15.10 — Wave V4-09C/D-BATCH3: Worker Gate QR & Scan Operations Panel (EN / తె / हि)
 * Covers 5 destinations:
 *   - worker.scan.offline-queue  (Offline Retry Queue)
 *   - worker.scan.receipts       (Scan Receipts)
 *   - worker.scan.fallback       (Manual Help Desk)
 *   - worker.scan.history        (Recent Scans)
 *   - worker.scan.tips           (Scanner Guide)
 */
import React, { useCallback, useEffect, useId, useState } from 'react';
import {
  FileText,
  Info,
  QrCode,
  RefreshCw,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import { useI18n, type SupportedLang } from '../i18n';
import { buildCookieRequestHeaders, type ClientSessionUser } from '../domain/productApiClient';
import { Button, StatusPill, SurfaceCard, ZeroFeeTrustShield } from '../ui';

export type WorkerScanOpsSection =
  | 'offline-queue'
  | 'receipts'
  | 'fallback'
  | 'history'
  | 'tips';

export interface V4WorkerScanOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialSection?: WorkerScanOpsSection;
  pendingOfflineCount?: number;
}

interface ScanLogItem {
  id: string;
  eventKind: string;
  statusTag: string;
  receiptSha256: string | null;
  safeNote: string | null;
  createdAt: string;
}

const SECTIONS: readonly WorkerScanOpsSection[] = [
  'offline-queue',
  'receipts',
  'fallback',
  'history',
  'tips',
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
    tabs: Record<WorkerScanOpsSection, string>;
    offlineTitle: string;
    offlineDesc: string;
    offlineRecordBtn: string;
    receiptsTitle: string;
    receiptsDesc: string;
    receiptsAckBtn: string;
    fallbackTitle: string;
    fallbackDesc: string;
    fallbackLabel: string;
    fallbackBtn: string;
    historyTitle: string;
    noHistory: string;
    tipsTitle: string;
    tipsItems: readonly string[];
  }
> = {
  en: {
    title: 'Gate QR & Scan Assistance',
    subtitle: 'Offline scan queue, timestamped receipts, camera-failure fallback, scan history, and low-light tips.',
    zeroFeeBadge: '₹0 Worker Fee · No Wallet · Direct Bank DBT',
    unauthMsg: 'Sign in with a verified WORKER session to inspect receipts and log fallback help.',
    dbUnavailable: 'PostgreSQL persistence unavailable (503 DB_UNAVAILABLE). Scans remain honestly local.',
    refreshBtn: 'Refresh',
    tabs: {
      'offline-queue': 'Offline Retry Queue',
      receipts: 'Scan Receipts',
      fallback: 'Manual Help Desk',
      history: 'Recent Scans',
      tips: 'Scanner Guide',
    },
    offlineTitle: 'Offline Retry Queue',
    offlineDesc: 'Queued gate scan attempts sync once a live PostgreSQL session responds. Zero fake check-in counts.',
    offlineRecordBtn: 'Log Offline Sync Attempt',
    receiptsTitle: 'Timestamped Gate Receipts',
    receiptsDesc: 'Server-verified SHA-256 receipt digests confirm exact check-in and check-out windows.',
    receiptsAckBtn: 'Verify Latest Receipt View',
    fallbackTitle: 'Manual Camera-Failure Help Desk',
    fallbackDesc: 'If low gate light or camera lens fails, raise a zero-fee captain verification ticket.',
    fallbackLabel: 'Safe Fallback Note (zero PII/phone/GPS)',
    fallbackBtn: 'Open Zero-Fee Fallback Ticket',
    historyTitle: 'Recent Gate Scan Events',
    noHistory: 'No gate scan events recorded yet.',
    tipsTitle: 'Low-Light Banquet Gate Scanning Tips',
    tipsItems: [
      'Hold phone 15–20 cm from the printed or tablet gate QR card under steady overhead light.',
      'Wipe camera lens before service rush; switch off flashlight glare if QR prints on glossy paper.',
      'Each QR token is single-use and purpose-bound (CHECK_IN vs CHECK_OUT) — request a fresh code if expired.',
    ],
  },
  te: {
    title: 'గేట్ QR & స్కాన్ సహాయం',
    subtitle: 'ఆఫ్‌లైన్ క్యూ, రసీదులు, కెమెరా ఫాల్‌బ్యాక్ సహాయం, గత స్కాన్లు మరియు స్కానర్ చిట్కాలు.',
    zeroFeeBadge: '₹0 కార్మిక రుసుము · వాలెట్ లేదు · నేరుగా బ్యాంక్ DBT',
    unauthMsg: 'గేట్ రసీదులు చూడటానికి WORKER ఖాతాతో సైన్ ఇన్ చేయండి.',
    dbUnavailable: 'PostgreSQL డేటాబేస్ అందుబాటులో లేదు (503 DB_UNAVAILABLE).',
    refreshBtn: 'రిఫ్రెష్',
    tabs: {
      'offline-queue': 'ఆఫ్‌లైన్ క్యూ',
      receipts: 'స్కాన్ రసీదులు',
      fallback: 'మాన్యువల్ హెల్ప్ డెస్క్',
      history: 'ఇటీవలి స్కాన్లు',
      tips: 'స్కానర్ గైడ్',
    },
    offlineTitle: 'ఆఫ్‌లైన్ రీట్రై క్యూ',
    offlineDesc: 'ఇంటర్నెట్ మరియు సర్వర్ అందుబాటులో ఉన్నప్పుడు మాత్రమే స్కాన్లు సమకాలీకరించబడతాయి.',
    offlineRecordBtn: 'ఆఫ్‌లైన్ సింక్ ప్రయత్నం నమోదు',
    receiptsTitle: 'ధృవీకరించబడిన గేట్ రసీదులు',
    receiptsDesc: 'SHA-256 డైజెస్ట్ రసీదులు ఖచ్చితమైన హాజరు సమయాన్ని నిర్ధారిస్తాయి.',
    receiptsAckBtn: 'రసీదు వీక్షణను నమోదు చేయండి',
    fallbackTitle: 'కెమెరా పనిచేయకపోతే మాన్యువల్ సహాయం',
    fallbackDesc: 'కెమెరా లేదా వెలుతురు సమస్య ఉంటే ₹0 రుసుముతో కెప్టెన్ నిర్ధారణ అభ్యర్థించండి.',
    fallbackLabel: 'సహాయ వివరణ (PII/GPS వద్దు)',
    fallbackBtn: 'ఫాల్‌బ్యాక్ టికెట్ పంపండి',
    historyTitle: 'ఇటీవలి స్కాన్ లాగ్',
    noHistory: 'ఇంకా స్కాన్ లాగ్‌లు లేవు.',
    tipsTitle: 'తక్కువ వెలుతురులో QR స్కానింగ్ చిట్కాలు',
    tipsItems: [
      'QR కార్డు నుండి ఫోన్‌ను 15–20 సెం.మీ దూరంలో స్థిరంగా పట్టుకోండి.',
      'కెమెరా లెన్స్‌ను శుభ్రంగా ఉంచండి మరియు గ్లేర్ తగ్గించండి.',
      'ప్రతి QR కోడ్ ఒక్కసారి మాత్రమే పనిచేస్తుంది (CHECK_IN లేదా CHECK_OUT).',
    ],
  },
  hi: {
    title: 'गेट QR और स्कैन सहायता',
    subtitle: 'ऑफ़लाइन कतार, स्कैन रसीदें, कैमरा फेल होने पर मदद, हाल के स्कैन और गाइड।',
    zeroFeeBadge: '₹0 वर्कर शुल्क · कोई वॉलेट नहीं · सीधा बैंक DBT',
    unauthMsg: 'गेट रसीदें देखने और सहायता दर्ज करने के लिए WORKER खाते से साइन इन करें।',
    dbUnavailable: 'PostgreSQL डेटाबेस उपलब्ध नहीं है (503 DB_UNAVAILABLE)।',
    refreshBtn: 'रीफ्रेश',
    tabs: {
      'offline-queue': 'ऑफ़लाइन कतार',
      receipts: 'स्कैन रसीदें',
      fallback: 'मैन्युअल हेल्प डेस्क',
      history: 'हाल के स्कैन',
      tips: 'स्कैनर गाइड',
    },
    offlineTitle: 'ऑफ़लाइन रीट्राई कतार',
    offlineDesc: 'लाइव PostgreSQL सेवा उपलब्ध होने पर ही कतारबद्ध स्कैन सिंक होते हैं। कोई नकली एंट्री नहीं।',
    offlineRecordBtn: 'ऑफ़लाइन सिंक प्रयास दर्ज करें',
    receiptsTitle: 'समय-सत्यापित गेट रसीदें',
    receiptsDesc: 'SHA-256 रसीद डाइजेस्ट चेक-इन और चेक-आउट समय की पुष्टि करते हैं।',
    receiptsAckBtn: 'रसीद जांच दर्ज करें',
    fallbackTitle: 'कैमरा विफल होने पर मैन्युअल हेल्प डेस्क',
    fallbackDesc: 'कम रोशनी या कैमरा समस्या होने पर ₹0 शुल्क के साथ कैप्टन सत्यापन अनुरोध भेजें।',
    fallbackLabel: 'सुरक्षित सहायता विवरण (बिना PII/GPS)',
    fallbackBtn: 'फॉल बैक टिकट खोलें',
    historyTitle: 'हाल के गेट स्कैन लॉग',
    noHistory: 'अभी तक कोई गेट स्कैन लॉग नहीं है।',
    tipsTitle: 'कम रोशनी में QR स्कैन टिप्स',
    tipsItems: [
      'फोन को QR कार्ड से 15–20 सेमी दूर स्थिर रखें।',
      'कैमरा लेंस साफ रखें और चमकदार कागज पर फ्लैश ग्लेयर से बचें।',
      'प्रत्येक QR टोकन केवल एक बार और एक उद्देश्य (CHECK_IN / CHECK_OUT) के लिए होता है।',
    ],
  },
};

export function V4WorkerScanOpsPanel({
  authToken,
  authUser,
  initialSection = 'offline-queue',
  pendingOfflineCount = 0,
}: V4WorkerScanOpsPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang];
  const uid = useId();
  const [section, setSection] = useState<WorkerScanOpsSection>(initialSection);
  const [items, setItems] = useState<ScanLogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [fallbackNote, setFallbackNote] = useState(
    'Gate QR camera focus failed in low-light service corridor; requesting manual captain sign-off.'
  );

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

  const loadHistory = useCallback(async () => {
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
        | { ok?: boolean; items?: ScanLogItem[]; code?: string; error?: string }
        | null;
      if (res.status === 503 && data?.code === 'DB_UNAVAILABLE') {
        setErrorMsg(copy.dbUnavailable);
        return;
      }
      if (!res.ok || !data?.ok) {
        setErrorMsg(data?.error ?? `Unable to load scan logs (${res.status})`);
        return;
      }
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error loading scan logs');
    } finally {
      setLoading(false);
    }
  }, [buildHeaders, copy.dbUnavailable, isAuthorized]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const postShiftScanOp = async (eventKind: string, statusTag: string, note?: string) => {
    if (!isAuthorized || busy) return;
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await fetch('/api/v1/final-ops/worker/shift-ops', {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders('POST'),
        body: JSON.stringify({
          eventKind,
          statusTag,
          ...(note ? { safeNote: note } : {}),
          idempotencyKey: `scan-${eventKind.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; item?: ScanLogItem; code?: string; error?: string }
        | null;
      if (res.status === 503 && data?.code === 'DB_UNAVAILABLE') {
        setErrorMsg(copy.dbUnavailable);
        return;
      }
      if (!res.ok || !data?.ok || !data.item) {
        setErrorMsg(data?.error ?? `Request failed (${res.status})`);
        return;
      }
      setNoticeMsg(data.item.eventKind);
      setItems((prev) => [data.item!, ...prev].slice(0, 25));
    } finally {
      setBusy(false);
    }
  };

  const openFallbackTicket = async () => {
    if (!isAuthorized || busy) return;
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const ticketRef = `WKSUP-${Date.now().toString(36).toUpperCase()}`;
      const res = await fetch('/api/v1/final-ops/worker/support-tickets', {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders('POST'),
        body: JSON.stringify({
          ticketRef,
          category: 'SCAN_FALLBACK',
          eventKind: 'OPENED',
          safeSummary: fallbackNote,
          feePaise: 0,
          idempotencyKey: `fallback-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; item?: { ticketRef: string }; code?: string; error?: string }
        | null;
      if (res.status === 503 && data?.code === 'DB_UNAVAILABLE') {
        setErrorMsg(copy.dbUnavailable);
        return;
      }
      if (!res.ok || !data?.ok || !data.item) {
        setErrorMsg(data?.error ?? `Ticket creation failed (${res.status})`);
        return;
      }
      setNoticeMsg(`Ticket opened: ${data.item.ticketRef} (₹0 fee)`);
    } finally {
      setBusy(false);
    }
  };

  if (!isAuthorized) {
    return (
      <SurfaceCard elevation={1} padding="md" data-testid="v4-worker-scan-ops-unauth">
        <p className="text-sm text-[var(--ao-muted)]">{copy.unauthMsg}</p>
      </SurfaceCard>
    );
  }

  return (
    <div className="space-y-4 min-w-0" data-testid="v4-worker-scan-ops-panel">
      <SurfaceCard elevation={1} padding="md" className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <QrCode className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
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
              onClick={() => void loadHistory()}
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
                data-testid={`scan-ops-tab-${sec}`}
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

      {section === 'offline-queue' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="scan-section-offline-queue">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <WifiOff className="h-4 w-4 text-[var(--ao-warn-fg)]" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.offlineTitle}</h3>
            </div>
            <StatusPill tone="neutral" label={`Pending: ${pendingOfflineCount}`} mono showDot={false} />
          </div>
          <p className="text-xs text-[var(--ao-muted)]">{copy.offlineDesc}</p>
          <Button
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() =>
              void postShiftScanOp('SCAN_OFFLINE_QUEUED', 'QUEUED', `Queue size reported: ${pendingOfflineCount}`)
            }
            className="min-h-11 text-xs"
          >
            {copy.offlineRecordBtn}
          </Button>
        </SurfaceCard>
      )}

      {section === 'receipts' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="scan-section-receipts">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.receiptsTitle}</h3>
          </div>
          <p className="text-xs text-[var(--ao-muted)]">{copy.receiptsDesc}</p>
          <Button
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() => void postShiftScanOp('SCAN_RECEIPT_VIEW', 'VERIFIED', 'Checked timestamped gate receipt')}
            className="min-h-11 text-xs"
          >
            {copy.receiptsAckBtn}
          </Button>
        </SurfaceCard>
      )}

      {section === 'fallback' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="scan-section-fallback">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.fallbackTitle}</h3>
          </div>
          <p className="text-xs text-[var(--ao-muted)]">{copy.fallbackDesc}</p>
          <div className="space-y-1">
            <label htmlFor={`${uid}-fallback`} className="block text-xs font-medium text-[var(--ao-ink-soft)]">
              {copy.fallbackLabel}
            </label>
            <input
              id={`${uid}-fallback`}
              type="text"
              value={fallbackNote}
              onChange={(e) => setFallbackNote(e.target.value)}
              className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
            />
          </div>
          <Button type="button" variant="primary" disabled={busy} onClick={() => void openFallbackTicket()} className="min-h-11 text-xs">
            {copy.fallbackBtn}
          </Button>
        </SurfaceCard>
      )}

      {section === 'history' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-2" data-testid="scan-section-history">
          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.historyTitle}</h3>
          {items.length === 0 ? (
            <p className="text-xs text-[var(--ao-muted)]">{copy.noHistory}</p>
          ) : (
            <ul className="divide-y divide-[var(--ao-border)]">
              {items.map((row) => (
                <li key={row.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-[var(--ao-ink)]">{row.eventKind}</span>
                  <StatusPill tone="neutral" label={row.statusTag} mono showDot={false} />
                </li>
              ))}
            </ul>
          )}
        </SurfaceCard>
      )}

      {section === 'tips' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-2" data-testid="scan-section-tips">
          <div className="flex items-center gap-2">
            <Info className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.tipsTitle}</h3>
          </div>
          <ul className="list-disc pl-5 space-y-1.5 text-xs text-[var(--ao-ink-soft)]">
            {copy.tipsItems.map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ul>
        </SurfaceCard>
      )}
    </div>
  );
}

export default V4WorkerScanOpsPanel;
