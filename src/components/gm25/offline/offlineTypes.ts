/**
 * GM25 Offline Attendance Shared Types, Guards & Light-Mode State Notice
 *
 * Security & Honesty Invariants:
 *   - Strictly Light Mode `--ao-*` tokens only (zero dark-mode utilities, zero raw hexes).
 *   - NEVER weaken QR expiry: 15-minute ceiling; >15m basement outages escalate to supervisor fallback.
 *   - NEVER fabricate timestamps from client clocks or fake `SYNCED` receipts.
 *   - Coarse zone codes only; zero raw GPS coordinates, phone, Aadhaar, PAN, email, or OTP.
 */

export const QR_TOKEN_MAX_AGE_MINUTES = 15 as const;
export const QR_TOKEN_MAX_AGE_MS = QR_TOKEN_MAX_AGE_MINUTES * 60 * 1000;

export const GM25_OFFLINE_DESTINATIONS = {
  buyerCheckouts: 'buyer.gate.checkouts',
  workerOfflineQueue: 'worker.scan.offline-queue',
  workerReceipts: 'worker.scan.receipts',
  workerFallback: 'worker.scan.fallback',
  workerHistory: 'worker.scan.history',
} as const;

export type Gm25OfflineDestinationId =
  (typeof GM25_OFFLINE_DESTINATIONS)[keyof typeof GM25_OFFLINE_DESTINATIONS];

export type OfflineNetworkStatus = 'ONLINE' | 'OFFLINE';

export interface OfflineApiError {
  status: number;
  code: string;
  message: string;
}

export type OfflineBannerKind =
  | 'NONE'
  | 'UNAUTHENTICATED'
  | 'SERVICE_UNAVAILABLE'
  | 'OFFLINE'
  | 'ERROR';

export function classifyOfflineErrorKind(
  err: OfflineApiError | null | undefined,
  networkStatus: OfflineNetworkStatus
): OfflineBannerKind {
  if (err) {
    if (err.status === 401) return 'UNAUTHENTICATED';
    if (err.status === 503) return 'SERVICE_UNAVAILABLE';
    return 'ERROR';
  }
  if (networkStatus === 'OFFLINE') return 'OFFLINE';
  return 'NONE';
}

const PHONE_RE = /(?:\+91[\s-]*)?[6-9]\d{9}\b/;
const AADHAAR_RE = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/;
const PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/i;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const OTP_RE = /\b(?:otp|passcode|pin)\s*[:=-]?\s*\d{4,8}\b/i;
const EXACT_GPS_PAIR_RE = /-?\d{1,3}\.\d{3,}\s*[,\s/]\s*-?\d{1,3}\.\d{3,}/;
const LAT_LNG_KEYWORD_RE = /\b(?:lat|latitude|lng|lon|longitude)\s*[:=]?\s*-?\d{1,3}\.\d{2,}/i;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

/**
 * Rejects raw phone numbers, Aadhaar, PAN, email addresses, OTP codes,
 * control characters, and raw GPS coordinates before user notes leave the client.
 */
export function containsForbiddenPiiOrGps(raw: string): boolean {
  if (!raw) return false;
  return (
    CONTROL_CHAR_RE.test(raw) ||
    PHONE_RE.test(raw) ||
    AADHAAR_RE.test(raw) ||
    PAN_RE.test(raw) ||
    EMAIL_RE.test(raw) ||
    OTP_RE.test(raw) ||
    EXACT_GPS_PAIR_RE.test(raw) ||
    LAT_LNG_KEYWORD_RE.test(raw)
  );
}

export type OfflineQueueRecoveryState =
  | 'QUEUED_RETRYABLE'
  | 'SYNCED'
  | 'EXPIRED_NEEDS_SUPERVISOR_FALLBACK'
  | 'FAILED_TERMINAL';

export interface OfflineQueueItemForClassification {
  capturedAt: string | null;
  qrExpiresAt: string | null;
  serverReceiptId: string | null;
  serverVerifiedAt: string | null;
  qrExpired?: boolean;
  failedTerminal?: boolean;
}

export interface OfflineQueueClassification {
  state: OfflineQueueRecoveryState;
  ageMinutes: number | null;
  canRetryQrSync: boolean;
  requiresSupervisorFallback: boolean;
}

/**
 * Strictly classifies a queued offline gate scan without ever weakening QR expiry
 * or fabricating a synced receipt. Any scan older than 15 minutes or past `qrExpiresAt`
 * requires supervisor manual fallback recovery.
 */
export function classifyOfflineQueueItem(
  item: OfflineQueueItemForClassification,
  referenceNowMs: number | null
): OfflineQueueClassification {
  const capturedMs = item.capturedAt ? Date.parse(item.capturedAt) : Number.NaN;
  const expiresMs = item.qrExpiresAt ? Date.parse(item.qrExpiresAt) : Number.NaN;

  const validCapturedMs = Number.isFinite(capturedMs) ? capturedMs : null;
  const validExpiresMs = Number.isFinite(expiresMs) ? expiresMs : null;
  const ageMinutes =
    validCapturedMs !== null && referenceNowMs !== null && Number.isFinite(referenceNowMs)
      ? Math.max(0, Math.floor((referenceNowMs - validCapturedMs) / 60_000))
      : null;

  if (
    item.serverReceiptId &&
    item.serverReceiptId.trim().length > 0 &&
    item.serverVerifiedAt &&
    item.serverVerifiedAt.trim().length > 0
  ) {
    return {
      state: 'SYNCED',
      ageMinutes,
      canRetryQrSync: false,
      requiresSupervisorFallback: false,
    };
  }

  const pastExpiryTimestamp =
    validExpiresMs !== null &&
    referenceNowMs !== null &&
    Number.isFinite(referenceNowMs) &&
    referenceNowMs > validExpiresMs;

  const exceededBasementWindow =
    validCapturedMs !== null &&
    referenceNowMs !== null &&
    Number.isFinite(referenceNowMs) &&
    referenceNowMs - validCapturedMs > QR_TOKEN_MAX_AGE_MS;

  if (item.qrExpired === true || pastExpiryTimestamp || exceededBasementWindow) {
    return {
      state: 'EXPIRED_NEEDS_SUPERVISOR_FALLBACK',
      ageMinutes,
      canRetryQrSync: false,
      requiresSupervisorFallback: true,
    };
  }

  if (item.failedTerminal === true) {
    return {
      state: 'FAILED_TERMINAL',
      ageMinutes,
      canRetryQrSync: false,
      requiresSupervisorFallback: true,
    };
  }

  return {
    state: 'QUEUED_RETRYABLE',
    ageMinutes,
    canRetryQrSync: true,
    requiresSupervisorFallback: false,
  };
}

/**
 * Formats an authoritative ISO timestamp in Asia/Kolkata without ever inventing
 * a client-clock timestamp when the server timestamp is absent.
 */
export function formatServerTimestampOrUnavailable(
  iso: string | null | undefined,
  unavailableLabel = 'Pending server timestamp'
): string {
  if (!iso || !iso.trim()) return unavailableLabel;
  const parsedMs = Date.parse(iso);
  if (!Number.isFinite(parsedMs)) return unavailableLabel;
  try {
    return `${new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(parsedMs))} IST`;
  } catch {
    return iso;
  }
}
