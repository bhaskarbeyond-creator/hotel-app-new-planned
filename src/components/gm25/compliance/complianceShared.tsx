import React from 'react';
import * as z from 'zod/mini';
import { AlertTriangle, Lock, RefreshCw, ShieldAlert } from 'lucide-react';
import { Button, MaskedIdentifierChip } from '../../../ui';
import type { PilotOpsResourceState } from '../../../hooks/usePilotOpsResource';

export const COMPLIANCE_LIVE_BADGE = 'LIVE API DATA';
export const COMPLIANCE_OFFLINE_BADGE = 'UNAUTHENTICATED — sign in for live API data';

export const MASKED_DOC_REF_HINT = 'XX-1A2B3C (2–4 uppercase prefix + 4–8 hex chars)';
export const MASKED_DOC_REF_RE = /^[A-Z]{2,4}-[0-9A-F]{4,8}$/;
export const ISO_EXPIRY_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const RAW_AADHAAR_OR_UAN_RE = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/;
const RAW_PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/i;
const RAW_ESIC_RE = /\b\d{10,17}\b/;
const RAW_PHONE_RE = /(?:\+91[\s-]?)?\b[6-9]\d{9}\b/;
// A digit run split by a separator ("98765 43210", "98765-43210") is not matched by the
// plain digit-run patterns above, so a grouped 10-digit phone/statutory id must be
// caught separately instead of slipping through as "safe".
const RAW_GROUPED_DIGITS_ONLY_RE = /^[\d\s-]+$/;
const SENSITIVE_ERROR_RE =
  /\b(select|insert|update|delete|from|where)\b|bearer\s+[a-z0-9._-]+|eyj[a-z0-9._-]+|postgres:\/\//i;

export const buyerComplianceDocItemSchema = z.object({
  id: z.string().check(z.minLength(1)),
  docType: z.enum(['FSSAI', 'LABOUR_LICENSE', 'GST_REG', 'POLICE_VERIFICATION', 'INSURANCE']),
  expiryDate: z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/)),
  status: z.enum(['PENDING', 'VERIFIED', 'REJECTED']),
  effectiveStatus: z.enum(['PENDING', 'VERIFIED', 'EXPIRING_SOON', 'EXPIRED', 'REJECTED']),
  refMasked: z.optional(z.string()),
  agencyUserId: z.optional(z.string()),
  createdAt: z.optional(z.string()),
});

export type BuyerComplianceDocItem = z.infer<typeof buyerComplianceDocItemSchema>;

export const buyerComplianceDocPageSchema = z.object({
  items: z.array(buyerComplianceDocItemSchema),
  nextCursor: z.nullable(z.string()),
});

export interface BuyerComplianceDocPage {
  items: BuyerComplianceDocItem[];
  nextCursor: string | null;
}

/**
 * Rejects accidental raw Aadhaar, PAN, 12-digit UAN, 17-digit ESIC, or phone strings
 * BEFORE values are stored in component state or submitted to any backend endpoint.
 */
export function detectRawCompliancePii(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (RAW_AADHAAR_OR_UAN_RE.test(trimmed)) {
    return 'Full 12-digit Aadhaar or UAN numbers are strictly blocked; enter a masked reference only.';
  }
  if (RAW_PAN_RE.test(trimmed)) {
    return 'Full 10-character PAN numbers are strictly blocked; enter a masked reference only.';
  }
  if (RAW_PHONE_RE.test(trimmed)) {
    return 'Raw phone numbers are strictly blocked; enter a masked reference only.';
  }
  if (RAW_ESIC_RE.test(trimmed)) {
    return 'Full numeric statutory IDs (10+ digits) are strictly blocked; enter masked last-4 format only.';
  }
  if (RAW_GROUPED_DIGITS_ONLY_RE.test(trimmed)) {
    const groupedDigitCount = trimmed.replace(/\D/g, '').length;
    if (groupedDigitCount >= 10) {
      return 'Full numeric statutory IDs (10+ digits) are strictly blocked; enter masked last-4 format only.';
    }
  }
  return null;
}

/**
 * Fail-closed display sanitizer ensuring raw Aadhaar/PAN/UAN/phone never appear in DOM output.
 */
export function sanitizeComplianceDisplayRef(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '•••• (masked)';
  if (detectRawCompliancePii(trimmed) !== null) {
    const tail = trimmed.replace(/\s+/g, '').slice(-4);
    return `•••• ${tail || '••••'}`;
  }
  return trimmed;
}

export function formatComplianceResourceError<T>(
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
    return 'HTTP_503: Live compliance service temporarily unavailable — retry in a moment.';
  }
  if (code === 'NETWORK_ERROR' || code === 'HTTP_0') {
    return 'NETWORK_ERROR: Unable to reach server — check connection and retry.';
  }
  const rawMsg = res.error?.trim() || 'Unable to load compliance records — retry.';
  const safeMsg = SENSITIVE_ERROR_RE.test(rawMsg)
    ? 'Unable to load live compliance records — retry in a moment.'
    : rawMsg;
  return code ? `${code}: ${safeMsg}` : safeMsg;
}

export function sanitizeActionError(code: string | undefined, rawMessage: string | undefined): string {
  if (code === 'HTTP_401' || code === 'UNAUTHORIZED') {
    return 'HTTP_401: Session expired or unauthorized — sign in again and retry.';
  }
  if (code === 'HTTP_503' || code === 'SERVICE_UNAVAILABLE') {
    return 'HTTP_503: Service temporarily unavailable — retry in a moment.';
  }
  const msg = rawMessage?.trim() || 'Action failed — retry.';
  if (SENSITIVE_ERROR_RE.test(msg)) {
    return `${code ?? 'ERROR'}: Compliance request rejected — check inputs and retry.`;
  }
  return code ? `${code}: ${msg}` : msg;
}

export function shortComplianceTs(ts: string | undefined): string {
  if (!ts) return '—';
  return ts.slice(0, 16).replace('T', ' ');
}

/**
 * Clean unboxed semantic status label with explicit text and tabular weight
 * (no decorative pill capsules or color-only signaling).
 */
export function ComplianceStatusText({ status }: { status: string }) {
  const norm = status.trim().toUpperCase();
  const colorClass =
    norm === 'VERIFIED' || norm === 'VALID'
      ? 'text-[var(--ao-success-fg)]'
      : norm === 'REJECTED' || norm === 'EXPIRED'
        ? 'text-[var(--ao-danger-fg)]'
        : norm === 'EXPIRING_SOON' || norm === 'PENDING' || norm === 'PENDING_BACKEND_INTEGRATION'
          ? 'text-[var(--ao-warn-fg)]'
          : 'text-[var(--ao-ink-soft)]';

  return (
    <span className={`font-mono text-xs font-semibold whitespace-nowrap ${colorClass}`}>
      {norm.replace(/_/g, ' ')}
    </span>
  );
}

export function MaskedRefCell({ label, value }: { label: string; value: string | null | undefined }) {
  return <MaskedIdentifierChip label={label} maskedValue={sanitizeComplianceDisplayRef(value)} />;
}

export function ComplianceErrorBanner({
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

export function SignInRequiredNotice({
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
          records are substituted offline.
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

export function RoleRestrictionBanner({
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
        <p>Compliance vault queries are blocked fail-closed outside authorized workspace roles.</p>
      </div>
    </div>
  );
}

export function ComplianceSummaryCell({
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
