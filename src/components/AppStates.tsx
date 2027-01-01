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
import { Button, Illustration } from '../ui';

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
      className="bg-[var(--ao-surface)] border border-dashed border-[var(--ao-border-control)] rounded-[var(--ao-radius-card)] p-8 text-center space-y-3"
    >
      <Illustration name="calendar-gala" size={72} decorative className="mx-auto" />
      <Inbox className="h-5 w-5 text-[var(--ao-muted)] mx-auto sr-only" aria-hidden="true" />
      <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{title}</h3>
      <p className="text-xs text-[var(--ao-ink-soft)] max-w-md mx-auto">{description}</p>
      {actionLabel && onAction && (
        <Button variant="primary" onClick={onAction} className="text-xs">
          {actionLabel}
        </Button>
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
          className="min-h-16 bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-lg)] p-4 animate-pulse flex items-center justify-between gap-4"
        >
          <div className="space-y-2 flex-1">
            <div className="h-3.5 w-24 bg-[var(--ao-border)] rounded-[var(--ao-radius-sm)]" />
            <div className="h-2 w-full bg-[var(--ao-tonal)] rounded-[var(--ao-radius-sm)]" />
          </div>
          <div className="h-6 w-20 bg-[var(--ao-border)] rounded-[var(--ao-radius-sm)] shrink-0" />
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
      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-lg)] text-xs"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-[var(--ao-danger-fg)]" aria-hidden="true" />
        <div>
          <strong className="font-semibold">{title}:</strong> {message}
        </div>
      </div>
      {onRetry && (
        <Button
          variant="secondary"
          onClick={onRetry}
          className="text-xs border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] whitespace-nowrap self-start sm:self-center"
        >
          Retry
        </Button>
      )}
    </div>
  );
}

export function OfflineBanner({ message = 'You appear to be offline. Financial commits are paused fail-closed until connectivity returns.' }: { message?: string }) {
  return (
    <div
      role="alert"
      aria-live="polite"
      className="flex items-center gap-2.5 px-4 py-3 bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-lg)] text-xs font-medium"
    >
      <WifiOff className="h-4 w-4 shrink-0 text-[var(--ao-warn-fg)]" aria-hidden="true" />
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
      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-lg)] text-xs"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-[var(--ao-warn-fg)]" aria-hidden="true" />
        <div>
          <strong className="font-semibold">Conflict (409):</strong> {message}
        </div>
      </div>
      {onRefresh && (
        <Button
          variant="secondary"
          onClick={onRefresh}
          className="text-xs border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] whitespace-nowrap self-start sm:self-center"
        >
          Refresh State
        </Button>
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
      className="flex items-center gap-2.5 px-4 py-3 bg-[var(--ao-brass-tint)] border border-[var(--ao-brass-border)] text-[var(--ao-brass)] rounded-[var(--ao-radius-lg)] text-xs font-medium"
    >
      <Clock className="h-4 w-4 shrink-0 text-[var(--ao-brass)]" aria-hidden="true" />
      <span className="ao-tabular">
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
      className="flex items-center gap-2.5 px-4 py-3 bg-[var(--ao-tonal)] border border-[var(--ao-border-control)] text-[var(--ao-ink)] rounded-[var(--ao-radius-lg)] text-xs font-medium"
    >
      <Wrench className="h-4 w-4 shrink-0 text-[var(--ao-muted)]" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

export function StaleDataChip({
  lastSyncedLabel,
  onRefresh,
  isOffline = false,
  hasError = false,
}: {
  lastSyncedLabel: string;
  onRefresh?: () => void;
  isOffline?: boolean;
  hasError?: boolean;
}) {
  const showWarn = isOffline || hasError;
  return (
    <span
      role="status"
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs ao-tabular rounded-full border ${
        showWarn
          ? 'bg-[var(--ao-warn-bg)] border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)]'
          : 'bg-[var(--ao-tonal-soft)] border-[var(--ao-border)] text-[var(--ao-muted)]'
      }`}
    >
      <span
        aria-hidden="true"
        className={`h-2 w-2 rounded-full shrink-0 ${
          showWarn ? 'bg-[var(--ao-warn-fg)]' : 'bg-[var(--ao-success-fg)]'
        }`}
      />
      <span title={`Last synced ${lastSyncedLabel}`}>
        {isOffline ? 'Offline' : hasError ? 'Sync issue' : 'Synced'}
      </span>
      {onRefresh && (
        <button
          type="button"
          onClick={onRefresh}
          aria-label={`Refresh data (synced ${lastSyncedLabel})`}
          title={`Refresh (synced ${lastSyncedLabel})`}
          className="ao-focus min-h-11 min-w-11 inline-flex items-center justify-center hover:text-[var(--ao-ink)] rounded-full"
        >
          <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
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
      className="flex items-center justify-between gap-3 px-4 py-2.5 bg-[var(--ao-surface)] border border-[var(--ao-success-border)] text-[var(--ao-ink)] shadow-[var(--ao-elevation-3)] rounded-[var(--ao-radius-lg)] text-xs font-medium"
    >
      <div className="flex items-center gap-2 min-w-0">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--ao-success-fg)]" aria-hidden="true" />
        <span className="truncate">{message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="ao-focus min-h-11 min-w-11 px-2 inline-flex items-center justify-center text-xs text-[var(--ao-muted)] underline whitespace-nowrap hover:text-[var(--ao-ink)] rounded-[var(--ao-radius-sm)] shrink-0"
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
      className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-lg)] p-5 flex items-start gap-3 text-[var(--ao-danger-fg)]"
    >
      <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5 text-[var(--ao-danger-fg)]" aria-hidden="true" />
      <div className="space-y-1 text-xs">
        <h3 className="font-semibold text-sm">
          Access Restricted (403){roleLabel ? ` · Role: ${roleLabel}` : ''}
        </h3>
        <p>{message}</p>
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
      className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)] p-6 text-center space-y-2.5"
    >
      <SearchX className="h-5 w-5 text-[var(--ao-muted)] mx-auto" aria-hidden="true" />
      <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
        No matching records{query ? ` for "${query}"` : ''}
      </h3>
      <p className="text-xs text-[var(--ao-ink-soft)]">Try clearing your search or status filter.</p>
      <Button variant="secondary" onClick={onReset} className="text-xs">
        Reset Filters
      </Button>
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
      className="bg-[var(--ao-tonal-soft)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-lg)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[var(--ao-ink)]"
    >
      <div className="flex items-start gap-3">
        <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5 text-[var(--ao-petrol)]" aria-hidden="true" />
        <div className="space-y-1 text-xs">
          <h3 className="font-semibold text-sm">{title}</h3>
          <p className="text-[var(--ao-ink-soft)]">{message}</p>
        </div>
      </div>
      {onAction && (
        <Button variant="primary" onClick={onAction} className="text-xs whitespace-nowrap self-start sm:self-center">
          {actionLabel}
        </Button>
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
      className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-[var(--ao-radius-lg)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[var(--ao-warn-fg)] text-xs"
    >
      <div className="space-y-1">
        <strong className="font-semibold ao-tabular">
          Partial Success: {succeededCount} succeeded, {failedCount} failed
        </strong>
        <p>{summary}</p>
      </div>
      {onRetryFailed && failedCount > 0 && (
        <Button
          variant="secondary"
          onClick={onRetryFailed}
          className="text-xs border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] whitespace-nowrap self-start sm:self-center"
        >
          Retry Failed
        </Button>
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
      className="bg-[var(--ao-petrol-tint)] border border-[var(--ao-petrol-border)] rounded-[var(--ao-radius-lg)] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[var(--ao-petrol)] text-xs"
    >
      <span>
        Your session expired, and your <strong>{draftLabel}</strong> was held safely for this tab until you sign in or clear it.
      </span>
      <div className="flex items-center gap-2 shrink-0">
        {onRestore && (
          <Button variant="primary" onClick={onRestore} className="text-xs">
            Sign In &amp; Resume
          </Button>
        )}
        {onDiscard && (
          <Button variant="secondary" onClick={onDiscard} className="text-xs">
            Discard Draft
          </Button>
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
      className="bg-[var(--ao-brass-tint)] border border-[var(--ao-brass-border)] rounded-[var(--ao-radius-lg)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[var(--ao-brass)] text-xs"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5 text-[var(--ao-brass)]" aria-hidden="true" />
        <div className="space-y-1">
          <h3 className="font-semibold text-sm">Prepaid Balance Exhausted</h3>
          <p>
            Available balance: <strong className="ao-tabular">{availableLabel}</strong>
            {requiredLabel ? ` · Required to confirm: ${requiredLabel}` : ''}. Add booking balance before confirming new bookings.
          </p>
        </div>
      </div>
      {onTopUp && (
        <Button variant="accent" onClick={onTopUp} className="text-xs whitespace-nowrap self-start sm:self-center">
          Add Prepaid Credit
        </Button>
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
      className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-lg)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[var(--ao-danger-fg)] text-xs"
    >
      <div className="flex items-start gap-2.5">
        <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5 text-[var(--ao-danger-fg)]" aria-hidden="true" />
        <div className="space-y-1">
          <h3 className="font-semibold text-sm">Compliance Hold: {documentName} Expired</h3>
          <p>
            {expiredOn ? `Expired on ${expiredOn}. ` : ''}Settlements and roster dispatch are blocked fail-closed until a renewed document is verified.
          </p>
        </div>
      </div>
      {onUpload && (
        <Button variant="danger" onClick={onUpload} className="text-xs whitespace-nowrap self-start sm:self-center">
          Upload Renewal
        </Button>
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
      className="inline-flex items-center gap-2 px-3 py-2 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-ink-soft)]"
    >
      <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--ao-muted)]" aria-hidden="true" />
      {locked ? (
        <span className="ao-tabular">Resend OTP in {secondsRemaining}s</span>
      ) : (
        <button
          type="button"
          onClick={onResend}
          className="ao-focus min-h-11 min-w-11 px-2 font-semibold text-[var(--ao-petrol)] underline hover:text-[var(--ao-petrol-dark)] rounded-[var(--ao-radius-sm)]"
        >
          Resend OTP
        </button>
      )}
    </div>
  );
}
