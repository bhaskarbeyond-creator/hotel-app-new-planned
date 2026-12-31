import React from 'react';
import { AlertTriangle, Banknote, Lock, RefreshCw, ShieldAlert } from 'lucide-react';
import { Button, MaskedIdentifierChip } from '../../../ui';
import type { PilotOpsResourceState } from '../../../hooks/usePilotOpsResource';

export const PAYMENTS_LIVE_BADGE = 'LIVE API DATA';
export const PAYMENTS_OFFLINE_BADGE = 'UNAUTHENTICATED — sign in for live API data';

export const WORKER_FEE_PAISE_BIGINT = 0n;
export const WORKER_WALLET_SUPPORTED = false as const;

const RAW_AADHAAR_OR_UAN_RE = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/;
const RAW_PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/i;
const RAW_BANK_OR_STATUTORY_DIGITS_RE = /\b\d{9,18}\b/;
const RAW_PHONE_RE = /(?:\+91[\s-]?)?\b[6-9]\d{9}\b/;
const SENSITIVE_ERROR_RE =
  /\b(select|insert|update|delete|from|where)\b|bearer\s+[a-z0-9._-]+|eyj[a-z0-9._-]+|postgres:\/\//i;

export type ProviderSettlementDisplayStatus =
  | 'PENDING PROVIDER CONFIRMATION'
  | 'PROVIDER CONFIRMED'
  | 'TRANSFER FAILED — RETRY QUEUED';

export type BuyerInvoiceSettlementStatus =
  | 'FINANCE APPROVED · PENDING PROVIDER CONFIRMATION'
  | 'PENDING SHIFT CLOSE SIGN-OFF'
  | 'DISPUTED — SETTLEMENT HOLD';

export function toSafeBigIntPaise(value: bigint | number | string): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw new RangeError(`Paise amount must be a safe integer. Received: ${String(value)}`);
    }
    return BigInt(value);
  }
  const trimmed = value.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw new RangeError(`Invalid paise integer string: ${value}`);
  }
  return BigInt(trimmed);
}

/**
 * Formats exact BigInt paise as Indian Rupees (en-IN grouping) using pure integer
 * division and modulo — zero floating-point division drift.
 */
export function formatBigIntInrPaise(
  value: bigint | number | string,
  showPaise = true
): string {
  const paise = toSafeBigIntPaise(value);
  const sign = paise < 0n ? '-' : '';
  const abs = paise < 0n ? -paise : paise;
  const rupees = abs / 100n;
  const rem = abs % 100n;
  const formattedRupees = new Intl.NumberFormat('en-IN').format(rupees);
  if (!showPaise && rem === 0n) {
    return `${sign}₹${formattedRupees}`;
  }
  return `${sign}₹${formattedRupees}.${rem.toString().padStart(2, '0')}`;
}

export function sumBigIntPaise<T>(
  items: readonly T[],
  selector: (item: T) => bigint | number | string
): bigint {
  let total = 0n;
  for (const item of items) {
    total += toSafeBigIntPaise(selector(item));
  }
  return total;
}

export function computeWorkerNetDbtPaise(
  grossPaise: bigint | number | string,
  bonusPaise: bigint | number | string = 0n
): {
  grossPaise: bigint;
  bonusPaise: bigint;
  workerFeePaise: 0n;
  netDbtPaise: bigint;
  walletSupported: false;
} {
  const gross = toSafeBigIntPaise(grossPaise);
  const bonus = toSafeBigIntPaise(bonusPaise);
  if (gross < 0n || bonus < 0n) {
    throw new RangeError('Worker gross and bonus paise cannot be negative');
  }
  return {
    grossPaise: gross,
    bonusPaise: bonus,
    workerFeePaise: 0n,
    netDbtPaise: gross + bonus,
    walletSupported: false,
  };
}

export function resolveProviderSettlementStatus(
  rawStatus: string,
  liveSettlementEnabled: boolean,
  utrMasked: string | null | undefined
): ProviderSettlementDisplayStatus {
  const norm = rawStatus.trim().toUpperCase();
  if (norm === 'FAILED' || norm === 'DEAD_LETTER') {
    return 'TRANSFER FAILED — RETRY QUEUED';
  }
  if (liveSettlementEnabled && norm === 'PAID' && Boolean(utrMasked && utrMasked.trim())) {
    return 'PROVIDER CONFIRMED';
  }
  return 'PENDING PROVIDER CONFIRMATION';
}

export function resolveBuyerInvoiceSettlementStatus(
  shiftCloseStatus: string | null | undefined
): BuyerInvoiceSettlementStatus {
  const norm = (shiftCloseStatus ?? '').trim().toUpperCase();
  if (norm === 'DISPUTED') return 'DISPUTED — SETTLEMENT HOLD';
  if (norm === 'FINANCE_APPROVED') return 'FINANCE APPROVED · PENDING PROVIDER CONFIRMATION';
  return 'PENDING SHIFT CLOSE SIGN-OFF';
}

export function detectRawPaymentPii(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (RAW_AADHAAR_OR_UAN_RE.test(trimmed)) {
    return 'Raw 12-digit Aadhaar or UAN values are blocked; masked tokens only.';
  }
  if (RAW_PAN_RE.test(trimmed)) {
    return 'Raw 10-character PAN numbers are blocked; masked tokens only.';
  }
  if (RAW_PHONE_RE.test(trimmed)) {
    return 'Raw phone numbers are blocked; masked destination references only.';
  }
  if (RAW_BANK_OR_STATUTORY_DIGITS_RE.test(trimmed)) {
    return 'Raw 9–18 digit bank account or statutory numbers are blocked; masked last-4 only.';
  }
  return null;
}

export function sanitizePaymentDisplayRef(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '•••• (masked)';
  if (detectRawPaymentPii(trimmed) !== null) {
    const tail = trimmed.replace(/\s+/g, '').slice(-4);
    return `•••• ${tail || '••••'}`;
  }
  return trimmed;
}

export function formatPaymentsResourceError<T>(
  res: Pick<PilotOpsResourceState<T>, 'status' | 'error' | 'errorCode'>
): string | null {
  if (res.status !== 'error' && !(res.status === 'preview' && Boolean(res.error))) {
    return null;
  }
  const code = res.errorCode?.trim();
  if (code === 'HTTP_401' || code === 'UNAUTHORIZED') {
    return 'HTTP_401: Session expired or unauthorized — sign in again and retry.';
  }
  if (code === 'HTTP_503' || code === 'SERVICE_UNAVAILABLE') {
    return 'HTTP_503: Live payment ledger temporarily unavailable — retry in a moment.';
  }
  if (code === 'NETWORK_ERROR' || code === 'HTTP_0') {
    return 'NETWORK_ERROR: Unable to reach server — check connection and retry.';
  }
  const rawMsg = res.error?.trim() || 'Unable to load payment records — retry.';
  const safeMsg = SENSITIVE_ERROR_RE.test(rawMsg)
    ? 'Unable to load live payment records — retry in a moment.'
    : rawMsg;
  return code ? `${code}: ${safeMsg}` : safeMsg;
}

export function shortPaymentTs(ts: string | undefined): string {
  if (!ts) return '—';
  return ts.slice(0, 16).replace('T', ' ');
}

export function PaymentStatusText({ status }: { status: string }) {
  const norm = status.trim().toUpperCase();
  const toneClass =
    norm === 'PROVIDER CONFIRMED' || norm === 'FINANCE_APPROVED' || norm === 'FINANCE APPROVED'
      ? 'text-[var(--ao-success-fg)]'
      : norm.includes('FAILED') || norm.includes('DISPUTED') || norm.includes('HOLD')
        ? 'text-[var(--ao-danger-fg)]'
        : norm.includes('PENDING') || norm === 'SUBMITTED' || norm === 'PROCESSING'
          ? 'text-[var(--ao-warn-fg)]'
          : 'text-[var(--ao-ink-soft)]';

  return (
    <span className={`font-mono text-xs font-semibold whitespace-nowrap ${toneClass}`}>
      {status}
    </span>
  );
}

export function MaskedPaymentRefCell({
  label,
  value,
}: {
  label: string;
  value: string | null | undefined;
}) {
  return <MaskedIdentifierChip label={label} maskedValue={sanitizePaymentDisplayRef(value)} />;
}

export function PaymentsErrorBanner({
  message,
  onRetry,
  retrying = false,
  testId,
}: {
  message: string;
  onRetry: () => void;
  retrying?: boolean;
  testId?: string;
}) {
  return (
    <div
      role="alert"
      aria-live="assertive"
      data-testid={testId}
      className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-4 py-3 text-xs text-[var(--ao-danger-fg)]"
    >
      <div className="flex items-start gap-2 min-w-0">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ao-danger-fg)]" aria-hidden="true" />
        <span className="min-w-0 break-words font-medium">{message}</span>
      </div>
      <Button
        type="button"
        variant="secondary"
        onClick={onRetry}
        disabled={retrying}
        className="min-h-11 shrink-0 border-[var(--ao-danger-border)] text-xs text-[var(--ao-danger-fg)]"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} aria-hidden="true" />
        <span>Retry</span>
      </Button>
    </div>
  );
}

export function PaymentsSignInNotice({
  scopeLabel,
  onRetry,
  testId,
}: {
  scopeLabel: string;
  onRetry?: () => void;
  testId?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid={testId}
      className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] px-4 py-3 text-xs text-[var(--ao-warn-fg)]"
    >
      <div className="flex items-start gap-2 min-w-0">
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ao-warn-fg)]" aria-hidden="true" />
        <span>
          Sign in with an authorized session to load API {scopeLabel}. Zero mock or sample
          financial rows are substituted offline.
        </span>
      </div>
      {onRetry && (
        <Button
          type="button"
          variant="secondary"
          onClick={onRetry}
          className="min-h-11 shrink-0 border-[var(--ao-warn-border)] text-xs text-[var(--ao-warn-fg)]"
        >
          Retry Connection
        </Button>
      )}
    </div>
  );
}

export function PaymentsRoleGuardBanner({
  allowedRolesLabel,
  currentRole,
  testId,
}: {
  allowedRolesLabel: string;
  currentRole?: string | null;
  testId?: string;
}) {
  return (
    <div
      role="alert"
      data-testid={testId}
      className="flex items-start gap-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-4 py-3 text-xs text-[var(--ao-danger-fg)]"
    >
      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ao-danger-fg)]" aria-hidden="true" />
      <div className="space-y-1">
        <p className="font-semibold">
          Access Restricted (403) · Allowed: {allowedRolesLabel}
          {currentRole ? ` · Current role: ${currentRole}` : ''}
        </p>
        <p>Financial ledger queries fail closed outside authorized account scopes.</p>
      </div>
    </div>
  );
}

export function ZeroFeeDbtInvariantStrip({
  testId,
  pendingProviderNote = 'PENDING PROVIDER CONFIRMATION — live RazorpayX / bank webhook settlement confirmation is not active in this environment.',
}: {
  testId?: string;
  pendingProviderNote?: string;
}) {
  return (
    <div
      role="status"
      data-testid={testId}
      className="rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] px-4 py-3 text-xs text-[var(--ao-success-fg)] space-y-1"
    >
      <div className="flex items-center gap-2 font-semibold">
        <Banknote className="h-4 w-4 shrink-0 text-[var(--ao-success-fg)]" aria-hidden="true" />
        <span>₹0 Worker Fee Forever · No Worker Wallet · Direct Bank DBT Only</span>
      </div>
      <p className="text-[var(--ao-ink-soft)]">{pendingProviderNote}</p>
    </div>
  );
}

export function PaymentSummaryCell({
  label,
  value,
  tone = 'default',
}: {
  label: string;
  value: string;
  tone?: 'default' | 'positive' | 'warning' | 'danger';
}) {
  const toneClass =
    tone === 'positive'
      ? 'text-[var(--ao-success-fg)]'
      : tone === 'warning'
        ? 'text-[var(--ao-warn-fg)]'
        : tone === 'danger'
          ? 'text-[var(--ao-danger-fg)]'
          : 'text-[var(--ao-ink)]';

  return (
    <div className="rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] px-4 py-3">
      <div className="text-xs font-medium text-[var(--ao-muted)]">{label}</div>
      <div className={`mt-1 font-mono text-lg font-semibold ao-tabular tracking-tight ${toneClass}`}>
        {value}
      </div>
    </div>
  );
}
