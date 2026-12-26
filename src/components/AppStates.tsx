import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Inbox,
  RefreshCw,
  SearchX,
  ShieldAlert,
  WifiOff,
  Wrench,
} from 'lucide-react';

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div
      role="status"
      className="bg-white border border-dashed border-[#CBD5E1] rounded-lg p-8 text-center space-y-3"
    >
      <Inbox className="h-6 w-6 text-[#64748B] mx-auto" aria-hidden="true" />
      <h3 className="text-sm font-semibold text-[#0F172A]">{title}</h3>
      <p className="text-xs text-[#475569] max-w-md mx-auto leading-relaxed">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="min-h-11 px-4 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] transition-colors"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function LoadingSkeleton({ rows = 3, label = 'Loading records...' }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-live="polite" className="space-y-3" aria-label={label}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-16 bg-white border border-[#E2E8F0] rounded-lg p-4 animate-pulse flex items-center justify-between gap-4"
        >
          <div className="space-y-2 flex-1">
            <div className="h-3.5 w-2/5 bg-[#E2E8F0] rounded" />
            <div className="h-2.5 w-3/5 bg-[#F1F5F9] rounded" />
          </div>
          <div className="h-6 w-20 bg-[#E2E8F0] rounded shrink-0" />
        </div>
      ))}
    </div>
  );
}

export function ErrorBanner({
  title = 'Request failed',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      aria-live="assertive"
      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-[#FEF2F2] border border-[#FECACA] text-[#7F1D1D] rounded-lg text-xs"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-[#B91C1C]" aria-hidden="true" />
        <div>
          <strong className="font-semibold">{title}:</strong> {message}
        </div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="min-h-11 px-3 py-1.5 text-xs font-medium bg-white border border-[#FCA5A5] text-[#7F1D1D] rounded hover:bg-[#FEF2F2] whitespace-nowrap self-start sm:self-center"
        >
          Retry
        </button>
      )}
    </div>
  );
}

export function OfflineBanner({ message = 'You appear to be offline. Financial commits are paused fail-closed until connectivity returns.' }: { message?: string }) {
  return (
    <div
      role="alert"
      aria-live="polite"
      className="flex items-center gap-2.5 px-4 py-3 bg-[#FFFBEB] border border-[#FDE68A] text-[#78350F] rounded-lg text-xs font-medium"
    >
      <WifiOff className="h-4 w-4 shrink-0 text-[#B45309]" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

export function ConflictBanner({
  message,
  onRefresh,
}: {
  message: string;
  onRefresh?: () => void;
}) {
  return (
    <div
      role="alert"
      aria-live="assertive"
      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-[#FFFBEB] border border-[#F59E0B] text-[#78350F] rounded-lg text-xs"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-[#B45309]" aria-hidden="true" />
        <div>
          <strong className="font-semibold">Conflict (409):</strong> {message}
        </div>
      </div>
      {onRefresh && (
        <button
          type="button"
          onClick={onRefresh}
          className="min-h-11 px-3 py-1.5 text-xs font-medium bg-white border border-[#FCD34D] text-[#78350F] rounded hover:bg-[#FFFBEB] whitespace-nowrap self-start sm:self-center"
        >
          Refresh State
        </button>
      )}
    </div>
  );
}

export function RateLimitBanner({
  retryAfterSec,
}: {
  retryAfterSec?: number;
}) {
  return (
    <div
      role="alert"
      aria-live="polite"
      className="flex items-center gap-2.5 px-4 py-3 bg-[#FFF7ED] border border-[#FDBA74] text-[#9A3412] rounded-lg text-xs font-medium"
    >
      <Clock className="h-4 w-4 shrink-0 text-[#C2410C]" aria-hidden="true" />
      <span>
        Too many requests (429). Please wait{retryAfterSec ? ` ${retryAfterSec}s` : ' a moment'} before retrying.
      </span>
    </div>
  );
}

export function MaintenanceBanner({
  message = 'Service temporarily unavailable (503). Requests fail closed until dependencies recover.',
}: {
  message?: string;
}) {
  return (
    <div
      role="alert"
      aria-live="polite"
      className="flex items-center gap-2.5 px-4 py-3 bg-[#F1F5F9] border border-[#94A3B8] text-[#1E293B] rounded-lg text-xs font-medium"
    >
      <Wrench className="h-4 w-4 shrink-0 text-[#475569]" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

export function StaleDataChip({
  lastSyncedLabel,
  onRefresh,
}: {
  lastSyncedLabel: string;
  onRefresh?: () => void;
}) {
  return (
    <span
      role="status"
      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] rounded-md"
    >
      <RefreshCw className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>Synced {lastSyncedLabel}</span>
      {onRefresh && (
        <button
          type="button"
          onClick={onRefresh}
          className="min-h-11 px-2 inline-flex items-center underline font-semibold hover:text-[#78350F] ml-1"
        >
          Refresh
        </button>
      )}
    </span>
  );
}

export function SuccessToast({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss?: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-between gap-3 px-4 py-3 bg-[#F0FDF4] border border-[#BBF7D0] text-[#14532D] rounded-lg text-xs font-medium"
    >
      <div className="flex items-center gap-2">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15803D]" aria-hidden="true" />
        <span>{message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="min-h-11 px-2 inline-flex items-center text-xs underline whitespace-nowrap hover:text-[#052E16]"
        >
          Dismiss
        </button>
      )}
    </div>
  );
}

export function ForbiddenCard({
  roleLabel,
  message = 'Your current role does not have permission to perform this action.',
}: {
  roleLabel?: string;
  message?: string;
}) {
  return (
    <div
      role="alert"
      className="bg-[#FEF2F2]/70 border border-[#FECACA] rounded-lg p-5 flex items-start gap-3 text-[#7F1D1D]"
    >
      <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5 text-[#B91C1C]" aria-hidden="true" />
      <div className="space-y-1 text-xs">
        <h3 className="font-semibold text-sm">
          Access Restricted (403){roleLabel ? ` · Role: ${roleLabel}` : ''}
        </h3>
        <p className="leading-relaxed">{message}</p>
      </div>
    </div>
  );
}

export function ZeroResultsCard({
  query,
  onReset,
}: {
  query?: string;
  onReset: () => void;
}) {
  return (
    <div
      role="status"
      className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center space-y-2.5"
    >
      <SearchX className="h-5 w-5 text-[#64748B] mx-auto" aria-hidden="true" />
      <h3 className="text-sm font-semibold text-[#0F172A]">
        No matching records{query ? ` for "${query}"` : ''}
      </h3>
      <p className="text-xs text-[#475569]">Try clearing your search or status filter.</p>
      <button
        type="button"
        onClick={onReset}
        className="min-h-11 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-[#F1F5F9] border border-[#CBD5E1] rounded-md hover:bg-[#E2E8F0]"
      >
        Reset Filters
      </button>
    </div>
  );
}

export function UnauthenticatedCard({
  title = 'Sign in required (401)',
  message = 'Your session is missing or has expired. Sign in again to access tenant-scoped records.',
  actionLabel = 'Go to Sign In',
  onAction,
}: {
  title?: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div
      role="alert"
      className="bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[#0F172A]"
    >
      <div className="flex items-start gap-3">
        <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5 text-[#334155]" aria-hidden="true" />
        <div className="space-y-1 text-xs">
          <h3 className="font-semibold text-sm">{title}</h3>
          <p className="text-[#475569] leading-relaxed">{message}</p>
        </div>
      </div>
      {onAction && (
        <button
          type="button"
          onClick={onAction}
          className="min-h-11 px-4 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] whitespace-nowrap self-start sm:self-center"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function PartialSuccessPanel({
  succeededCount,
  failedCount,
  summary,
  onRetryFailed,
}: {
  succeededCount: number;
  failedCount: number;
  summary: string;
  onRetryFailed?: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-[#FFFBEB] border border-[#FCD34D] rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[#78350F] text-xs"
    >
      <div className="space-y-1">
        <strong className="font-semibold">
          Partial Success: {succeededCount} succeeded, {failedCount} failed
        </strong>
        <p className="leading-relaxed">{summary}</p>
      </div>
      {onRetryFailed && failedCount > 0 && (
        <button
          type="button"
          onClick={onRetryFailed}
          className="min-h-11 px-3 py-1.5 text-xs font-medium bg-white border border-[#F59E0B] text-[#78350F] rounded hover:bg-[#FEF3C7] whitespace-nowrap self-start sm:self-center"
        >
          Retry Failed
        </button>
      )}
    </div>
  );
}

export function SessionExpiryDraftBar({
  draftLabel = 'unsaved booking draft',
  onRestore,
  onDiscard,
}: {
  draftLabel?: string;
  onRestore?: () => void;
  onDiscard?: () => void;
}) {
  return (
    <div
      role="alert"
      className="bg-[#EFF6FF] border border-[#93C5FD] rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[#1E3A8A] text-xs"
    >
      <span>
        Your session expired, and your <strong>{draftLabel}</strong> was held safely for this tab until you sign in or clear it.
      </span>
      <div className="flex items-center gap-2 shrink-0">
        {onRestore && (
          <button
            type="button"
            onClick={onRestore}
            className="min-h-11 px-3 py-1.5 font-medium text-white bg-[#1D4ED8] rounded hover:bg-[#1E40AF]"
          >
            Sign In &amp; Resume
          </button>
        )}
        {onDiscard && (
          <button
            type="button"
            onClick={onDiscard}
            className="min-h-11 px-3 py-1.5 font-medium bg-white border border-[#93C5FD] text-[#1E3A8A] rounded hover:bg-[#DBEAFE]"
          >
            Discard Draft
          </button>
        )}
      </div>
    </div>
  );
}

export function PrepaidExhaustedCard({
  availableLabel = '₹0',
  requiredLabel,
  onTopUp,
}: {
  availableLabel?: string;
  requiredLabel?: string;
  onTopUp?: () => void;
}) {
  return (
    <div
      role="alert"
      className="bg-[#FFF7ED] border border-[#FDBA74] rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[#9A3412] text-xs"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5 text-[#C2410C]" aria-hidden="true" />
        <div className="space-y-1">
          <h3 className="font-semibold text-sm">Prepaid Balance Exhausted</h3>
          <p className="leading-relaxed">
            Available balance: <strong className="font-mono">{availableLabel}</strong>
            {requiredLabel ? ` · Required to confirm: ${requiredLabel}` : ''}. Top up before confirming new bookings.
          </p>
        </div>
      </div>
      {onTopUp && (
        <button
          type="button"
          onClick={onTopUp}
          className="min-h-11 px-4 py-2 font-medium text-white bg-[#C2410C] rounded-md hover:bg-[#9A3412] whitespace-nowrap self-start sm:self-center"
        >
          Add Prepaid Credit
        </button>
      )}
    </div>
  );
}

export function DocumentExpiredCard({
  documentName = 'PSARA / Labour Licence',
  expiredOn,
  onUpload,
}: {
  documentName?: string;
  expiredOn?: string;
  onUpload?: () => void;
}) {
  return (
    <div
      role="alert"
      className="bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[#7F1D1D] text-xs"
    >
      <div className="flex items-start gap-2.5">
        <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5 text-[#B91C1C]" aria-hidden="true" />
        <div className="space-y-1">
          <h3 className="font-semibold text-sm">Compliance Hold: {documentName} Expired</h3>
          <p className="leading-relaxed">
            {expiredOn ? `Expired on ${expiredOn}. ` : ''}Settlements and roster dispatch are blocked fail-closed until a renewed document is verified.
          </p>
        </div>
      </div>
      {onUpload && (
        <button
          type="button"
          onClick={onUpload}
          className="min-h-11 px-4 py-2 font-medium text-white bg-[#B91C1C] rounded-md hover:bg-[#991B1B] whitespace-nowrap self-start sm:self-center"
        >
          Upload Renewal
        </button>
      )}
    </div>
  );
}

export function OtpCooldownTimer({
  secondsRemaining,
  onResend,
}: {
  secondsRemaining: number;
  onResend?: () => void;
}) {
  const locked = secondsRemaining > 0;
  return (
    <div
      role="status"
      aria-live="polite"
      className="inline-flex items-center gap-2 px-3 py-2 bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-xs text-[#334155]"
    >
      <Clock className="h-3.5 w-3.5 shrink-0 text-[#64748B]" aria-hidden="true" />
      {locked ? (
        <span className="font-mono">Resend OTP in {secondsRemaining}s</span>
      ) : (
        <button
          type="button"
          onClick={onResend}
          className="min-h-11 px-2 font-medium text-[#1D4ED8] underline hover:text-[#1E40AF]"
        >
          Resend OTP
        </button>
      )}
    </div>
  );
}
