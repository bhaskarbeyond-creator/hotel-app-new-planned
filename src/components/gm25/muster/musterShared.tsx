/**
 * AtithiOps V4 — GM25 Digital Muster Shared Primitives, i18n, BigInt INR & PII/GPS Guards
 *
 * Strictly Light Mode (--ao-* CSS tokens only, zero dark-mode classes, zero white/slate utility tokens).
 * Zero browser storage APIs, zero mock data arrays, zero raw PII/GPS output.
 */
import React from 'react';
import { AlertTriangle, Inbox, RefreshCw, ShieldAlert, WifiOff, Wrench } from 'lucide-react';
import { useI18n, type SupportedLang } from '../../../i18n';
import { Button, SurfaceCard } from '../../../ui';

export type MusterDestinationId =
  | 'buyer.gate.supervisor-pad'
  | 'buyer.approvals.pending-reports'
  | 'agency.dispatch.reports'
  | 'admin.approvals.inbox'
  | 'buyer.compliance.muster-archive';

export type MusterLoadState =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'empty'
  | 'offline'
  | 'unauthorized'
  | 'unavailable'
  | 'error';

export interface MusterPanelStateProps {
  lang?: SupportedLang;
  loadState?: MusterLoadState;
  httpStatus?: number | null;
  isOffline?: boolean;
  isLoading?: boolean;
  errorMessage?: string | null;
  lastSyncedLabel?: string | null;
  onRetry?: () => void;
  onSignIn?: () => void;
}

export const WORKER_FEE_ZERO_PAISE = 0n as const;

const PHONE_REGEX = /(?:\+?91[\s-]?)?[6-9]\d{9}\b/g;
const AADHAAR_REGEX = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;
const PAN_REGEX = /\b[A-Z]{5}\d{4}[A-Z]\b/gi;
const EMAIL_REGEX = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const GPS_COORD_PAIR_REGEX = /\b-?(?:[1-8]?\d|90)\.\d{4,}\s*,\s*-?(?:1[0-7]\d|[1-9]?\d|180)\.\d{4,}\b/g;
const LABELED_GPS_REGEX = /\b(?:lat|lng|lon|latitude|longitude)\s*[:=]\s*-?\d+\.\d+/gi;

export function containsRawPiiOrGps(value: string): boolean {
  if (typeof value !== 'string' || value.length === 0) return false;
  PHONE_REGEX.lastIndex = 0;
  AADHAAR_REGEX.lastIndex = 0;
  PAN_REGEX.lastIndex = 0;
  EMAIL_REGEX.lastIndex = 0;
  GPS_COORD_PAIR_REGEX.lastIndex = 0;
  LABELED_GPS_REGEX.lastIndex = 0;
  return (
    PHONE_REGEX.test(value) ||
    AADHAAR_REGEX.test(value) ||
    PAN_REGEX.test(value) ||
    EMAIL_REGEX.test(value) ||
    GPS_COORD_PAIR_REGEX.test(value) ||
    LABELED_GPS_REGEX.test(value)
  );
}

export function sanitizeMusterText(value: string | null | undefined, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed
    .replace(EMAIL_REGEX, '[redacted-email]')
    .replace(PAN_REGEX, '[redacted-id]')
    .replace(AADHAAR_REGEX, '[redacted-id]')
    .replace(PHONE_REGEX, '[redacted-phone]')
    .replace(LABELED_GPS_REGEX, '[coarse-zone-only]')
    .replace(GPS_COORD_PAIR_REGEX, '[coarse-zone-only]');
}

function formatIndianRupeesDigits(rupees: bigint): string {
  const digits = rupees.toString();
  if (digits.length <= 3) return digits;
  return `${digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${digits.slice(-3)}`;
}

/**
 * Pure BigInt paise INR formatter with en-IN digit grouping (3,2,2).
 * Zero IEEE-754 floating-point division.
 */
export function formatMusterInr(paise: bigint | number | null | undefined): string {
  if (paise === null || paise === undefined) return 'Not available';
  const wholePaise =
    typeof paise === 'bigint'
      ? paise
      : Number.isFinite(paise)
        ? BigInt(Number.isInteger(paise) ? paise : Math.round(paise))
        : null;
  if (wholePaise === null) return 'Not available';

  const isNegative = wholePaise < 0n;
  const absPaise = isNegative ? -wholePaise : wholePaise;
  const rupees = absPaise / 100n;
  const remPaise = absPaise % 100n;
  const sign = isNegative && absPaise > 0n ? '-' : '';
  return `${sign}₹${formatIndianRupeesDigits(rupees)}.${remPaise.toString().padStart(2, '0')}`;
}

export function resolveMusterLang(propLang?: SupportedLang): SupportedLang {
  const ctx = useI18n();
  if (propLang === 'en' || propLang === 'te' || propLang === 'hi') {
    return propLang;
  }
  return ctx.lang;
}

export interface MusterLocaleLabels {
  retryLabel: string;
  signInLabel: string;
  refreshLabel: string;
  loadingLabel: string;
  unauthorizedTitle: string;
  unauthorizedDesc: string;
  unavailableTitle: string;
  unavailableDesc: string;
  offlineTitle: string;
  offlineDesc: string;
  errorTitle: string;
  syncedPrefix: string;
  workerFeeGuarantee: string;
  emptyActionLabel: string;
  makerCheckerSameActorNotice: string;
  workerFeeViolationNotice: string;
  piiBlockedNotice: string;
}

const SHARED_MUSTER_COPY: Readonly<Record<SupportedLang, MusterLocaleLabels>> = {
  en: {
    retryLabel: 'Retry',
    signInLabel: 'Sign In',
    refreshLabel: 'Refresh',
    loadingLabel: 'Loading muster records...',
    unauthorizedTitle: 'Sign in required (401)',
    unauthorizedDesc: 'Your session is missing or expired. Sign in to view tenant-scoped muster records.',
    unavailableTitle: 'Service temporarily unavailable (503)',
    unavailableDesc: 'Muster verification service is temporarily unavailable. Commits fail closed until service recovers.',
    offlineTitle: 'Offline mode active',
    offlineDesc: 'Connectivity is unavailable. Approvals and sign-off commits are paused fail-closed.',
    errorTitle: 'Unable to load muster records',
    syncedPrefix: 'Synced',
    workerFeeGuarantee: '₹0 Worker Fee · Direct Bank DBT',
    emptyActionLabel: 'Check Again',
    makerCheckerSameActorNotice: 'Maker-checker rule: submitter cannot approve their own request.',
    workerFeeViolationNotice: 'Blocked fail-closed: worker fee must strictly remain ₹0.00.',
    piiBlockedNotice: 'Blocked: remove raw phone, Aadhaar, PAN, email, or GPS coordinates before submitting.',
  },
  te: {
    retryLabel: 'మళ్ళీ ప్రయత్నించండి',
    signInLabel: 'సైన్ ఇన్',
    refreshLabel: 'రిఫ్రెష్',
    loadingLabel: 'హాజరు రికార్డులు లోడ్ అవుతున్నాయి...',
    unauthorizedTitle: 'సైన్ ఇన్ అవసరం (401)',
    unauthorizedDesc: 'మీ సెషన్ గడువు ముగిసింది. రికార్డులు చూడటానికి మళ్ళీ సైన్ ఇన్ చేయండి.',
    unavailableTitle: 'సేవ తాత్కాలికంగా అందుబాటులో లేదు (503)',
    unavailableDesc: 'హాజరు సేవ తాత్కాలికంగా అందుబాటులో లేదు. సేవ పునరుద్ధరించబడే వరకు చర్యలు నిలిపివేయబడ్డాయి.',
    offlineTitle: 'ఆఫ్‌లైన్ మోడ్',
    offlineDesc: 'ఇంటర్నెట్ కనెక్షన్ లేదు. ఆమోదాలు తాత్కాలికంగా నిలిపివేయబడ్డాయి.',
    errorTitle: 'హాజరు రికార్డులు లోడ్ కాలేదు',
    syncedPrefix: 'సమకాలీకరణ',
    workerFeeGuarantee: '₹0 కార్మిక రుసుము · నేరుగా బ్యాంకు DBT',
    emptyActionLabel: 'మళ్ళీ తనిఖీ చేయండి',
    makerCheckerSameActorNotice: 'మేకర్-చెకర్ నియమం: సమర్పించినవారు తమ అభ్యర్థనను స్వయంగా ఆమోదించలేరు.',
    workerFeeViolationNotice: 'నిరోధించబడింది: కార్మిక రుసుము ఎల్లప్పుడూ ₹0.00 ఉండాలి.',
    piiBlockedNotice: 'నిరోధించబడింది: సమర్పించే ముందు ఫోన్, ఆధార్, PAN, ఇమెయిల్ లేదా GPS తొలగించండి.',
  },
  hi: {
    retryLabel: 'पुनः प्रयास करें',
    signInLabel: 'साइन इन करें',
    refreshLabel: 'रिफ्रेश',
    loadingLabel: 'उपस्थिति रिकॉर्ड लोड हो रहे हैं...',
    unauthorizedTitle: 'साइन इन आवश्यक (401)',
    unauthorizedDesc: 'आपका सत्र समाप्त हो गया है। उपस्थिति रिकॉर्ड देखने के लिए पुनः साइन इन करें।',
    unavailableTitle: 'सेवा अस्थायी रूप से अनुपलब्ध (503)',
    unavailableDesc: 'उपस्थिति सत्यापन सेवा अस्थायी रूप से अनुपलब्ध है। सेवा बहाल होने तक बदलाव सुरक्षित रूप से रुके हैं।',
    offlineTitle: 'ऑफ़लाइन मोड सक्रिय',
    offlineDesc: 'नेटवर्क उपलब्ध नहीं है। अनुमोदन और साइन-ऑफ सुरक्षित रूप से रोके गए हैं।',
    errorTitle: 'उपस्थिति रिकॉर्ड लोड नहीं हो सके',
    syncedPrefix: 'सिंक',
    workerFeeGuarantee: '₹0 वर्कर शुल्क · सीधे बैंक DBT',
    emptyActionLabel: 'पुनः जांचें',
    makerCheckerSameActorNotice: 'मेकर-चेकर नियम: सबमिट करने वाला स्वयं अपने अनुरोध को स्वीकृत नहीं कर सकता।',
    workerFeeViolationNotice: 'सुरक्षित रूप से अवरोधित: वर्कर शुल्क हमेशा ₹0.00 होना चाहिए।',
    piiBlockedNotice: 'अवरोधित: जमा करने से पहले फोन, आधार, पैन, ईमेल या GPS निर्देशांक हटाएं।',
  },
};

export function getSharedMusterCopy(lang: SupportedLang): MusterLocaleLabels {
  return SHARED_MUSTER_COPY[lang] ?? SHARED_MUSTER_COPY.en;
}

export function resolveMusterStatusKind(props: MusterPanelStateProps, hasItems: boolean): MusterLoadState {
  if (props.isOffline || props.loadState === 'offline') return 'offline';
  if (props.httpStatus === 401 || props.loadState === 'unauthorized') return 'unauthorized';
  if (props.httpStatus === 503 || props.loadState === 'unavailable') return 'unavailable';
  if (props.isLoading || props.loadState === 'loading') return 'loading';
  if (props.errorMessage || props.loadState === 'error') return 'error';
  if (props.loadState === 'empty' || !hasItems) return 'empty';
  return 'ready';
}

export function MusterStatusSection({
  status,
  lang,
  errorMessage,
  emptyTitle,
  emptyDescription,
  onRetry,
  onSignIn,
}: {
  status: MusterLoadState;
  lang: SupportedLang;
  errorMessage?: string | null;
  emptyTitle: string;
  emptyDescription: string;
  onRetry?: () => void;
  onSignIn?: () => void;
}) {
  const copy = getSharedMusterCopy(lang);

  if (status === 'loading') {
    return (
      <div role="status" aria-live="polite" className="space-y-3" aria-label={copy.loadingLabel}>
        <p className="text-xs font-medium text-[var(--ao-muted)]">{copy.loadingLabel}</p>
        {[0, 1, 2].map((idx) => (
          <div
            key={idx}
            className="min-h-16 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-[var(--ao-radius-lg)] p-4 animate-pulse flex items-center justify-between gap-4"
          >
            <div className="space-y-2 flex-1">
              <div className="h-3.5 w-40 bg-[var(--ao-border)] rounded-[var(--ao-radius-sm)]" />
              <div className="h-2.5 w-3/4 bg-[var(--ao-tonal)] rounded-[var(--ao-radius-sm)]" />
            </div>
            <div className="h-8 w-24 bg-[var(--ao-border)] rounded-[var(--ao-radius-sm)] shrink-0" />
          </div>
        ))}
      </div>
    );
  }

  if (status === 'unauthorized') {
    return (
      <div
        role="alert"
        aria-live="assertive"
        className="bg-[var(--ao-tonal-soft)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-lg)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-[var(--ao-ink)]"
      >
        <div className="flex items-start gap-3">
          <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5 text-[var(--ao-petrol)]" aria-hidden="true" />
          <div className="space-y-1 text-xs">
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.unauthorizedTitle}</h3>
            <p className="text-[var(--ao-ink-soft)]">
              {errorMessage ? sanitizeMusterText(errorMessage, copy.unauthorizedDesc) : copy.unauthorizedDesc}
            </p>
          </div>
        </div>
        {(onSignIn || onRetry) && (
          <Button
            variant="primary"
            onClick={onSignIn ?? onRetry}
            className="min-h-11 whitespace-nowrap self-start sm:self-center"
          >
            {onSignIn ? copy.signInLabel : copy.retryLabel}
          </Button>
        )}
      </div>
    );
  }

  if (status === 'unavailable') {
    return (
      <div
        role="alert"
        aria-live="assertive"
        className="bg-[var(--ao-tonal)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-lg)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-[var(--ao-ink)]"
      >
        <div className="flex items-start gap-3">
          <Wrench className="h-5 w-5 shrink-0 mt-0.5 text-[var(--ao-muted)]" aria-hidden="true" />
          <div className="space-y-1 text-xs">
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.unavailableTitle}</h3>
            <p className="text-[var(--ao-ink-soft)]">
              {errorMessage ? sanitizeMusterText(errorMessage, copy.unavailableDesc) : copy.unavailableDesc}
            </p>
          </div>
        </div>
        {onRetry && (
          <Button
            variant="secondary"
            onClick={onRetry}
            leftIcon={<RefreshCw className="h-4 w-4" />}
            className="min-h-11 whitespace-nowrap self-start sm:self-center"
          >
            {copy.retryLabel}
          </Button>
        )}
      </div>
    );
  }

  if (status === 'offline') {
    return (
      <div
        role="alert"
        aria-live="polite"
        className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-[var(--ao-radius-lg)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-[var(--ao-warn-fg)]"
      >
        <div className="flex items-start gap-3">
          <WifiOff className="h-5 w-5 shrink-0 mt-0.5 text-[var(--ao-warn-fg)]" aria-hidden="true" />
          <div className="space-y-1 text-xs">
            <h3 className="text-sm font-semibold">{copy.offlineTitle}</h3>
            <p>{copy.offlineDesc}</p>
          </div>
        </div>
        {onRetry && (
          <Button
            variant="secondary"
            onClick={onRetry}
            leftIcon={<RefreshCw className="h-4 w-4" />}
            className="min-h-11 border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] whitespace-nowrap self-start sm:self-center"
          >
            {copy.retryLabel}
          </Button>
        )}
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div
        role="alert"
        aria-live="assertive"
        className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-lg)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-[var(--ao-danger-fg)]"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5 text-[var(--ao-danger-fg)]" aria-hidden="true" />
          <div className="space-y-1 text-xs">
            <h3 className="text-sm font-semibold">{copy.errorTitle}</h3>
            <p>{sanitizeMusterText(errorMessage, copy.errorTitle)}</p>
          </div>
        </div>
        {onRetry && (
          <Button
            variant="secondary"
            onClick={onRetry}
            leftIcon={<RefreshCw className="h-4 w-4" />}
            className="min-h-11 border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] whitespace-nowrap self-start sm:self-center"
          >
            {copy.retryLabel}
          </Button>
        )}
      </div>
    );
  }

  return (
    <SurfaceCard tone="soft" elevation={0} padding="lg">
      <div role="status" className="text-center space-y-3 py-4">
        <Inbox className="h-6 w-6 text-[var(--ao-muted)] mx-auto" aria-hidden="true" />
        <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{emptyTitle}</h3>
        <p className="text-xs text-[var(--ao-ink-soft)] max-w-md mx-auto">{emptyDescription}</p>
        {onRetry && (
          <Button
            variant="secondary"
            onClick={onRetry}
            leftIcon={<RefreshCw className="h-4 w-4" />}
            className="min-h-11"
          >
            {copy.emptyActionLabel}
          </Button>
        )}
      </div>
    </SurfaceCard>
  );
}
