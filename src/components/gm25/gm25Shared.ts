/**
 * AtithiOps V4 — GM25 Shared Pure Logic Helpers
 *
 * Pure TypeScript module (zero CSS classes, zero JSX, zero browser storage APIs, zero raw PII/GPS):
 *   1. Strict BigInt paise -> INR formatting (`formatInrBigInt`) with zero floating-point money math.
 *   2. Safe plain-text display escaping/normalization (`sanitizeDisplayText`) with PII/GPS/token scrubbing.
 *   3. Typed error, banner, and load-status helpers (`classifyHttpError`, `buildGm25ErrorBanner`, `resolveGm25LoadStatus`).
 *   4. Race-safe `sessionGenRef` generation counter guard against stale async responses.
 */

import { useEffect, useRef } from 'react';

export const GM25_WORKER_FEE_ZERO_PAISE = 0n as const;
export const GM25_ZERO_WORKER_FEE_INR = '₹0.00' as const;

export type Gm25HttpErrorKind =
  | 'offline'
  | 'unauthorized'
  | 'forbidden'
  | 'conflict'
  | 'validation'
  | 'unavailable'
  | 'network'
  | 'unknown';

export type Gm25BannerTone = 'info' | 'success' | 'warn' | 'danger' | 'neutral';

export type Gm25LoadStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'empty'
  | 'offline'
  | 'unauthorized'
  | 'unavailable'
  | 'error';

export interface Gm25ErrorDescriptor {
  readonly kind: Gm25HttpErrorKind;
  readonly statusCode: number | null;
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
  readonly requiresAuth: boolean;
}

export interface Gm25BannerDescriptor {
  readonly tone: Gm25BannerTone;
  readonly title: string;
  readonly message: string;
  readonly role: 'status' | 'alert';
  readonly ariaLive: 'polite' | 'assertive';
  readonly actionLabel: string | null;
}

export interface Gm25StatusSummary {
  readonly status: Gm25LoadStatus;
  readonly label: string;
  readonly tone: Gm25BannerTone;
  readonly isBlocking: boolean;
  readonly canRetry: boolean;
}

export interface FormatInrBigIntOptions {
  /** Include `.pp` decimal paise (default `true`). When `false`, rounds half-up at >=50p using pure BigInt math. */
  readonly includePaise?: boolean;
  /** Render negative numbers in accounting parentheses `(-)` instead of `-₹...` when true (default `false`). */
  readonly parenthesesForNegative?: boolean;
}

export interface SanitizeDisplayTextOptions {
  readonly fallback?: string;
  readonly maxLength?: number;
  readonly redactPii?: boolean;
}

const CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const BIDI_INVISIBLE_REGEX = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g;
const SCRIPT_STYLE_BLOCK_REGEX = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi;
const HTML_TAG_REGEX = /<\/?[a-zA-Z][^>]*>/g;
const BEARER_TOKEN_REGEX = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const JWT_TOKEN_REGEX = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const EMAIL_REGEX = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PAN_REGEX = /\b[A-Z]{5}\d{4}[A-Z]\b/gi;
const AADHAAR_REGEX = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;
const PHONE_REGEX = /(?:\+?91[\s-]?)?[6-9]\d{9}\b/g;
const LABELED_GPS_REGEX = /\b(?:lat|lng|lon|latitude|longitude)\s*[:=]\s*-?\d+\.\d+/gi;
const RAW_GPS_PAIR_REGEX = /\b-?(?:[1-8]?\d|90)\.\d{4,}\s*,\s*-?(?:1[0-7]\d|[1-9]?\d|180)\.\d{4,}\b/g;

function formatIndianIntegerDigits(rupees: bigint): string {
  const digits = rupees.toString();
  if (digits.length <= 3) return digits;
  return `${digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${digits.slice(-3)}`;
}

/**
 * Normalizes a strict BigInt or safe-integer paise value to `bigint`.
 * Rejects floating-point numbers, NaN, Infinity, and malformed strings (zero float drift).
 */
export function coerceStrictPaiseBigInt(paise: bigint | number | string): bigint {
  if (typeof paise === 'bigint') {
    return paise;
  }
  if (typeof paise === 'number') {
    if (!Number.isSafeInteger(paise)) {
      throw new RangeError('Paise amount must be a BigInt or safe integer');
    }
    return BigInt(paise);
  }
  if (typeof paise === 'string') {
    const trimmed = paise.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      throw new RangeError('Paise string must be a base-10 integer');
    }
    return BigInt(trimmed);
  }
  throw new TypeError('Unsupported paise type');
}

/**
 * Pure BigInt half-up rounding from paise to whole rupees (`>= 50n` paise rounds away from zero).
 * Zero IEEE-754 floating-point division.
 */
export function roundPaiseToRupeesBigInt(paise: bigint): bigint {
  const isNegative = paise < 0n;
  const absPaise = isNegative ? -paise : paise;
  const roundedAbsRupees = (absPaise + 50n) / 100n;
  if (roundedAbsRupees === 0n) return 0n;
  return isNegative ? -roundedAbsRupees : roundedAbsRupees;
}

/**
 * Strict BigInt paise -> INR formatting (`en-IN` 3,2,2 digit grouping).
 * Never performs floating-point money division.
 */
export function formatInrBigInt(
  paise: bigint | number | string,
  options: FormatInrBigIntOptions = {}
): string {
  const wholePaise = coerceStrictPaiseBigInt(paise);
  const includePaise = options.includePaise !== false;
  const parenthesesForNegative = options.parenthesesForNegative === true;

  if (!includePaise) {
    const roundedRupees = roundPaiseToRupeesBigInt(wholePaise);
    const isNeg = roundedRupees < 0n;
    const absRupees = isNeg ? -roundedRupees : roundedRupees;
    const formatted = `₹${formatIndianIntegerDigits(absRupees)}`;
    if (!isNeg) return formatted;
    return parenthesesForNegative ? `(${formatted})` : `-${formatted}`;
  }

  const isNegative = wholePaise < 0n;
  const absPaise = isNegative ? -wholePaise : wholePaise;
  const rupees = absPaise / 100n;
  const remPaise = absPaise % 100n;
  const baseFormatted = `₹${formatIndianIntegerDigits(rupees)}.${remPaise.toString().padStart(2, '0')}`;

  if (!isNegative || absPaise === 0n) {
    return baseFormatted;
  }
  return parenthesesForNegative ? `(${baseFormatted})` : `-${baseFormatted}`;
}

/**
 * Safe plain-text escaping/normalization for UI display:
 *   - NFC normalizes Unicode
 *   - strips control & bidi override characters
 *   - strips script/style blocks and HTML tags/angle brackets
 *   - optionally scrubs accidental raw tokens, emails, PAN, Aadhaar, phone numbers, and GPS coordinates
 *   - collapses whitespace and enforces max length
 */
export function sanitizeDisplayText(
  value: string | null | undefined,
  options: SanitizeDisplayTextOptions = {}
): string {
  const fallback = options.fallback ?? '';
  if (typeof value !== 'string') return fallback;

  const maxLength =
    typeof options.maxLength === 'number' &&
    Number.isSafeInteger(options.maxLength) &&
    options.maxLength >= 1
      ? options.maxLength
      : 500;
  const redactPii = options.redactPii !== false;

  let normalized = value
    .normalize('NFC')
    .replace(CONTROL_CHARS_REGEX, ' ')
    .replace(BIDI_INVISIBLE_REGEX, '')
    .replace(SCRIPT_STYLE_BLOCK_REGEX, ' ')
    .replace(HTML_TAG_REGEX, ' ')
    .replace(/[<>]/g, '');

  if (redactPii) {
    normalized = normalized
      .replace(BEARER_TOKEN_REGEX, '[redacted-token]')
      .replace(JWT_TOKEN_REGEX, '[redacted-token]')
      .replace(EMAIL_REGEX, '[redacted-email]')
      .replace(PAN_REGEX, '[redacted-id]')
      .replace(AADHAAR_REGEX, '[redacted-id]')
      .replace(PHONE_REGEX, '[redacted-phone]')
      .replace(LABELED_GPS_REGEX, '[coarse-zone-only]')
      .replace(RAW_GPS_PAIR_REGEX, '[coarse-zone-only]');
  }

  normalized = normalized.replace(/\s+/g, ' ').trim();
  if (!normalized) return fallback;

  if (normalized.length <= maxLength) {
    return normalized;
  }
  if (maxLength === 1) {
    return normalized.slice(0, 1);
  }
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

export function classifyHttpError(input: {
  httpStatus?: number | null;
  code?: string | null;
  message?: string | null;
  isOffline?: boolean;
}): Gm25ErrorDescriptor {
  const rawStatus =
    typeof input.httpStatus === 'number' && Number.isInteger(input.httpStatus)
      ? input.httpStatus
      : null;
  const code = sanitizeDisplayText(input.code, {
    fallback: rawStatus ? `HTTP_${rawStatus}` : 'UNEXPECTED_ERROR',
    maxLength: 64,
    redactPii: true,
  });

  if (input.isOffline) {
    return {
      kind: 'offline',
      statusCode: rawStatus,
      code: code === 'UNEXPECTED_ERROR' ? 'OFFLINE' : code,
      message: sanitizeDisplayText(input.message, {
        fallback: 'Connectivity is unavailable. Changes are paused fail-closed until online.',
      }),
      retryable: true,
      requiresAuth: false,
    };
  }

  if (rawStatus === 401) {
    return {
      kind: 'unauthorized',
      statusCode: 401,
      code,
      message: sanitizeDisplayText(input.message, {
        fallback: 'Session missing or expired. Please sign in again.',
      }),
      retryable: false,
      requiresAuth: true,
    };
  }

  if (rawStatus === 403) {
    return {
      kind: 'forbidden',
      statusCode: 403,
      code,
      message: sanitizeDisplayText(input.message, {
        fallback: 'You do not have permission for this tenant action.',
      }),
      retryable: false,
      requiresAuth: false,
    };
  }

  if (rawStatus === 409) {
    return {
      kind: 'conflict',
      statusCode: 409,
      code,
      message: sanitizeDisplayText(input.message, {
        fallback: 'Record changed concurrently. Refresh and retry.',
      }),
      retryable: true,
      requiresAuth: false,
    };
  }

  if (rawStatus === 400 || rawStatus === 422) {
    return {
      kind: 'validation',
      statusCode: rawStatus,
      code,
      message: sanitizeDisplayText(input.message, {
        fallback: 'Request failed compliance or validation checks.',
      }),
      retryable: false,
      requiresAuth: false,
    };
  }

  if (rawStatus === 502 || rawStatus === 503 || rawStatus === 504) {
    return {
      kind: 'unavailable',
      statusCode: rawStatus,
      code,
      message: sanitizeDisplayText(input.message, {
        fallback: 'Service temporarily unavailable. Requests fail closed until recovered.',
      }),
      retryable: true,
      requiresAuth: false,
    };
  }

  if (rawStatus === 0 || (rawStatus === null && /network|fetch|timeout/i.test(input.message ?? ''))) {
    return {
      kind: 'network',
      statusCode: rawStatus,
      code: code === 'UNEXPECTED_ERROR' ? 'NETWORK_ERROR' : code,
      message: sanitizeDisplayText(input.message, {
        fallback: 'Unable to reach server. Check network and retry.',
      }),
      retryable: true,
      requiresAuth: false,
    };
  }

  return {
    kind: 'unknown',
    statusCode: rawStatus,
    code,
    message: sanitizeDisplayText(input.message, {
      fallback: 'Unable to complete request safely.',
    }),
    retryable: true,
    requiresAuth: false,
  };
}

export function createGm25Banner(
  tone: Gm25BannerTone,
  title: string,
  message: string,
  actionLabel: string | null = null
): Gm25BannerDescriptor {
  const isUrgent = tone === 'danger' || tone === 'warn';
  return {
    tone,
    title: sanitizeDisplayText(title, { fallback: 'Notice', maxLength: 120 }),
    message: sanitizeDisplayText(message, { fallback: '', maxLength: 320 }),
    role: isUrgent ? 'alert' : 'status',
    ariaLive: tone === 'danger' ? 'assertive' : 'polite',
    actionLabel: actionLabel ? sanitizeDisplayText(actionLabel, { maxLength: 40 }) : null,
  };
}

export function buildGm25ErrorBanner(
  input:
    | Gm25ErrorDescriptor
    | {
        httpStatus?: number | null;
        code?: string | null;
        message?: string | null;
        isOffline?: boolean;
      }
): Gm25BannerDescriptor {
  const descriptor = 'kind' in input ? input : classifyHttpError(input);
  switch (descriptor.kind) {
    case 'offline':
      return createGm25Banner('warn', 'Offline mode active', descriptor.message, 'Retry');
    case 'unauthorized':
      return createGm25Banner('info', 'Sign in required (401)', descriptor.message, 'Sign In');
    case 'forbidden':
      return createGm25Banner('danger', 'Access denied (403)', descriptor.message, null);
    case 'unavailable':
      return createGm25Banner(
        'warn',
        `Service unavailable (${descriptor.statusCode ?? 503})`,
        descriptor.message,
        'Retry'
      );
    case 'conflict':
      return createGm25Banner('warn', 'Sync conflict (409)', descriptor.message, 'Refresh');
    case 'validation':
      return createGm25Banner('danger', 'Validation blocked', descriptor.message, null);
    case 'network':
      return createGm25Banner('danger', 'Connection error', descriptor.message, 'Retry');
    default:
      return createGm25Banner('danger', 'Operation failed', descriptor.message, 'Retry');
  }
}

export function resolveGm25LoadStatus(input: {
  isOffline?: boolean;
  httpStatus?: number | null;
  isLoading?: boolean;
  error?: string | null;
  hasItems: boolean;
  explicitStatus?: Gm25LoadStatus;
}): Gm25StatusSummary {
  if (input.isOffline || input.explicitStatus === 'offline') {
    return { status: 'offline', label: 'Offline', tone: 'warn', isBlocking: true, canRetry: true };
  }
  if (input.httpStatus === 401 || input.explicitStatus === 'unauthorized') {
    return {
      status: 'unauthorized',
      label: 'Sign in required',
      tone: 'info',
      isBlocking: true,
      canRetry: false,
    };
  }
  if (input.httpStatus === 503 || input.explicitStatus === 'unavailable') {
    return {
      status: 'unavailable',
      label: 'Unavailable (503)',
      tone: 'warn',
      isBlocking: true,
      canRetry: true,
    };
  }
  if (input.isLoading || input.explicitStatus === 'loading') {
    return { status: 'loading', label: 'Loading', tone: 'neutral', isBlocking: false, canRetry: false };
  }
  if (input.error || input.explicitStatus === 'error') {
    return { status: 'error', label: 'Error', tone: 'danger', isBlocking: true, canRetry: true };
  }
  if (input.explicitStatus === 'idle') {
    return { status: 'idle', label: 'Idle', tone: 'neutral', isBlocking: false, canRetry: false };
  }
  if (input.explicitStatus === 'empty' || !input.hasItems) {
    return { status: 'empty', label: 'Empty', tone: 'neutral', isBlocking: false, canRetry: true };
  }
  return { status: 'ready', label: 'Live PG16', tone: 'success', isBlocking: false, canRetry: true };
}

export interface SessionGenRefLike {
  current: number;
}

export interface SessionGenGuard {
  readonly sessionGenRef: SessionGenRefLike;
  bumpSessionGen: () => number;
  captureSessionGen: () => number;
  isCurrentSessionGen: (capturedGen: number) => boolean;
  runIfCurrent: <T>(
    fn: () => Promise<T>,
    onApply: (value: T) => void,
    onStale?: () => void
  ) => Promise<boolean>;
}

/**
 * Pure generation check compatible with React `useRef(0)` (`sessionGenRef`).
 * Rejects stale async responses when session/authToken/tenant changes mid-flight.
 */
export function isSessionGenCurrent(
  sessionGenRef: Readonly<SessionGenRefLike>,
  capturedGen: number
): boolean {
  return (
    Number.isSafeInteger(capturedGen) &&
    capturedGen >= 0 &&
    sessionGenRef.current === capturedGen
  );
}

/**
 * Advances `sessionGenRef.current` monotonically and returns the updated generation.
 */
export function advanceSessionGen(sessionGenRef: SessionGenRefLike): number {
  const next = Number.isSafeInteger(sessionGenRef.current) ? sessionGenRef.current + 1 : 1;
  sessionGenRef.current = next;
  return next;
}

/**
 * Framework-agnostic `sessionGenRef` guard factory (safe in Node unit tests and React components).
 */
export function createSessionGenGuard(existingRef?: SessionGenRefLike): SessionGenGuard {
  const sessionGenRef: SessionGenRefLike = existingRef ?? { current: 0 };

  const bumpSessionGen = (): number => advanceSessionGen(sessionGenRef);
  const captureSessionGen = (): number => sessionGenRef.current;
  const isCurrentSessionGen = (capturedGen: number): boolean =>
    isSessionGenCurrent(sessionGenRef, capturedGen);

  const runIfCurrent = async <T>(
    fn: () => Promise<T>,
    onApply: (value: T) => void,
    onStale?: () => void
  ): Promise<boolean> => {
    const captured = captureSessionGen();
    const result = await fn();
    if (!isCurrentSessionGen(captured)) {
      onStale?.();
      return false;
    }
    onApply(result);
    return true;
  };

  return {
    sessionGenRef,
    bumpSessionGen,
    captureSessionGen,
    isCurrentSessionGen,
    runIfCurrent,
  };
}

/**
 * React hook wrapping `createSessionGenGuard` that automatically bumps `sessionGenRef.current`
 * whenever `sessionIdentityKey` (e.g., `${authToken ?? ''}:${tenantId ?? ''}`) changes.
 */
export function useSessionGenRef(sessionIdentityKey?: string | null): SessionGenGuard {
  const sessionGenRef = useRef(0);
  const guardRef = useRef<SessionGenGuard | null>(null);
  if (!guardRef.current) {
    guardRef.current = createSessionGenGuard(sessionGenRef);
  }
  useEffect(() => {
    advanceSessionGen(sessionGenRef);
  }, [sessionIdentityKey]);

  return guardRef.current;
}
