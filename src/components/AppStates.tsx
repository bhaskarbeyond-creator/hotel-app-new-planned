import { useFeatureText } from '../i18n/useFeatureText';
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

export function LoadingSkeleton({ rows = 3, label }: { rows?: number; label?: string }) {
  const ft = useFeatureText();
  label ??= ft("appStates.loadingSkeleton.defaultLabel", "Loading records...");
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="space-y-3" aria-label={label}>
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
  title,
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  const ft = useFeatureText();
  title ??= ft("appStates.errorBanner.defaultTitle", "Request failed");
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
          className="text-xs border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] whitespace-normal break-words self-start sm:self-center"
        >{ft("appStates.errorBanner.retry", "Retry")}</Button>
      )}
    </div>
  );
}

export function OfflineBanner({ message }: { message?: string }) {
  const ft = useFeatureText();
  message ??= ft("appStates.offlineBanner.defaultMessage", "You appear to be offline. Financial commits are paused fail-closed until connectivity returns.");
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
  const ft = useFeatureText();
  return (
    <div
      role="alert"
      aria-live="assertive"
      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-lg)] text-xs"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-[var(--ao-warn-fg)]" aria-hidden="true" />
        <div>
          <strong className="font-semibold">{ft("appStates.conflictBanner.prefix", "Conflict (409):")}</strong> {message}
        </div>
      </div>
      {onRefresh && (
        <Button
          variant="secondary"
          onClick={onRefresh}
          className="text-xs border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] whitespace-normal break-words self-start sm:self-center"
        >{ft("appStates.conflictBanner.refreshState", "Refresh State")}</Button>
      )}
    </div>
  );
}

export function RateLimitBanner({
  retryAfterSec,
}: {
  retryAfterSec?: number;
}) {
  const ft = useFeatureText();
  return (
    <div
      role="alert"
      aria-live="polite"
      className="flex items-center gap-2.5 px-4 py-3 bg-[var(--ao-brass-tint)] border border-[var(--ao-brass-border)] text-[var(--ao-brass)] rounded-[var(--ao-radius-lg)] text-xs font-medium"
    >
      <Clock className="h-4 w-4 shrink-0 text-[var(--ao-brass)]" aria-hidden="true" />
      <span className="ao-tabular">
        {retryAfterSec ? ft("appStates.rateLimitBanner.withRetryAfter", "Too many requests (429). Please wait {retryAfterSec}s before retrying.", { retryAfterSec }) : ft("appStates.rateLimitBanner.generic", "Too many requests (429). Please wait a moment before retrying.")}
      </span>
    </div>
  );
}

export function MaintenanceBanner({
  message,
}: {
  message?: string;
}) {
  const ft = useFeatureText();
  message ??= ft("appStates.maintenanceBanner.defaultMessage", "Service temporarily unavailable (503). Requests fail closed until dependencies recover.");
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
  const ft = useFeatureText();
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
      <span title={ft("appStates.staleDataChip.lastSyncedTitle", "Last synced {lastSyncedLabel}", { lastSyncedLabel: String(lastSyncedLabel) })}>
        {isOffline ? ft("appStates.staleDataChip.offline", "Offline") : hasError ? ft("appStates.staleDataChip.syncIssue", "Sync issue") : ft("appStates.staleDataChip.synced", "Synced")}
      </span>
      {onRefresh && (
        <button
          type="button"
          onClick={onRefresh}
          aria-label={ft("appStates.staleDataChip.refreshAria", "Refresh data (synced {lastSyncedLabel})", { lastSyncedLabel: String(lastSyncedLabel) })}
          title={ft("appStates.staleDataChip.refreshTitle", "Refresh (synced {lastSyncedLabel})", { lastSyncedLabel: String(lastSyncedLabel) })}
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
  const ft = useFeatureText();
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-between gap-3 px-4 py-2.5 bg-[var(--ao-surface)] border border-[var(--ao-success-border)] text-[var(--ao-ink)] shadow-[var(--ao-elevation-3)] rounded-[var(--ao-radius-lg)] text-xs font-medium"
    >
      <div className="flex items-center gap-2 min-w-0">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--ao-success-fg)]" aria-hidden="true" />
        <span className="min-w-0 break-words">{message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="ao-focus min-h-11 min-w-11 px-2 inline-flex items-center justify-center text-xs text-[var(--ao-muted)] underline whitespace-nowrap hover:text-[var(--ao-ink)] rounded-[var(--ao-radius-sm)] shrink-0"
        >{ft("appStates.successToast.dismiss", "Dismiss")}</button>
      )}
    </div>
  );
}

export function ForbiddenCard({
  roleLabel,
  message,
}: {
  roleLabel?: string;
  message?: string;
}) {
  const ft = useFeatureText();
  message ??= ft("appStates.forbiddenCard.defaultMessage", "Your current role does not have permission to perform this action.");
  return (
    <div
      role="alert"
      className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-lg)] p-5 flex items-start gap-3 text-[var(--ao-danger-fg)]"
    >
      <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5 text-[var(--ao-danger-fg)]" aria-hidden="true" />
      <div className="space-y-1 text-xs min-w-0 break-words">
        <h3 className="font-semibold text-sm">{roleLabel ? ft("appStates.forbiddenCard.headingWithRole", "Access Restricted (403) · Role: {roleLabel}", { roleLabel }) : ft("appStates.forbiddenCard.heading", "Access Restricted (403)")}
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
  const ft = useFeatureText();
  return (
    <div
      role="status"
      className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)] p-6 text-center space-y-2.5"
    >
      <SearchX className="h-5 w-5 text-[var(--ao-muted)] mx-auto" aria-hidden="true" />
      <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{query ? ft("appStates.zeroResultsCard.headingWithQuery", "No matching records for \"{query}\"", { query }) : ft("appStates.zeroResultsCard.headingNoQuery", "No matching records")}
      </h3>
      <p className="text-xs text-[var(--ao-ink-soft)]">{ft("appStates.zeroResultsCard.hint", "Try clearing your search or status filter.")}</p>
      <Button variant="secondary" onClick={onReset} className="text-xs">{ft("appStates.zeroResultsCard.resetFilters", "Reset Filters")}</Button>
    </div>
  );
}

export function UnauthenticatedCard({
  title,
  message,
  actionLabel,
  onAction,
}: {
  title?: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const ft = useFeatureText();
  title ??= ft("appStates.unauthenticatedCard.defaultTitle", "Sign in required (401)");
  message ??= ft("appStates.unauthenticatedCard.defaultMessage", "Your session is missing or has expired. Sign in again to access tenant-scoped records.");
  actionLabel ??= ft("appStates.unauthenticatedCard.defaultActionLabel", "Go to Sign In");
  return (
    <div
      role="alert"
      className="bg-[var(--ao-tonal-soft)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-lg)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[var(--ao-ink)]"
    >
      <div className="flex items-start gap-3">
        <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5 text-[var(--ao-petrol)]" aria-hidden="true" />
        <div className="space-y-1 text-xs min-w-0 break-words">
          <h3 className="font-semibold text-sm">{title}</h3>
          <p className="text-[var(--ao-ink-soft)]">{message}</p>
        </div>
      </div>
      {onAction && (
        <Button variant="primary" onClick={onAction} className="text-xs whitespace-normal break-words self-start sm:self-center">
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
  const ft = useFeatureText();
  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-[var(--ao-radius-lg)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[var(--ao-warn-fg)] text-xs"
    >
      <div className="space-y-1">
        <strong className="font-semibold ao-tabular">{ft("appStates.partialSuccessPanel.heading", "Partial Success: {succeededCount} succeeded, {failedCount} failed", { succeededCount: String(succeededCount), failedCount: String(failedCount) })}</strong>
        <p>{summary}</p>
      </div>
      {onRetryFailed && failedCount > 0 && (
        <Button
          variant="secondary"
          onClick={onRetryFailed}
          className="text-xs border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] whitespace-normal break-words self-start sm:self-center"
        >{ft("appStates.partialSuccessPanel.retryFailed", "Retry Failed")}</Button>
      )}
    </div>
  );
}

export function SessionExpiryDraftBar({
  draftLabel,
  onRestore,
  onDiscard,
}: {
  draftLabel?: string;
  onRestore?: () => void;
  onDiscard?: () => void;
}) {
  const ft = useFeatureText();
  draftLabel ??= ft("appStates.sessionExpiryDraftBar.defaultDraftLabel", "unsaved booking draft");
  return (
    <div
      role="alert"
      className="bg-[var(--ao-petrol-tint)] border border-[var(--ao-petrol-border)] rounded-[var(--ao-radius-lg)] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[var(--ao-petrol)] text-xs"
    >
      <span>
        {ft("appStates.sessionExpiryDraftBar.message", "Your session expired, and your {draftLabel} was held safely for this tab until you sign in or clear it.", { draftLabel })}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        {onRestore && (
          <Button variant="primary" onClick={onRestore} className="text-xs">{ft("appStates.sessionExpiryDraftBar.signInAndResume", "Sign In & Resume")}</Button>
        )}
        {onDiscard && (
          <Button variant="secondary" onClick={onDiscard} className="text-xs">{ft("appStates.sessionExpiryDraftBar.discardDraft", "Discard Draft")}</Button>
        )}
      </div>
    </div>
  );
}

export function PrepaidExhaustedCard({
  availableLabel = '—',
  requiredLabel,
  onTopUp,
}: {
  availableLabel?: string;
  requiredLabel?: string;
  onTopUp?: () => void;
}) {
  const ft = useFeatureText();
  return (
    <div
      role="alert"
      className="bg-[var(--ao-brass-tint)] border border-[var(--ao-brass-border)] rounded-[var(--ao-radius-lg)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[var(--ao-brass)] text-xs"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5 text-[var(--ao-brass)]" aria-hidden="true" />
        <div className="space-y-1">
          <h3 className="font-semibold text-sm">{ft("appStates.prepaidExhaustedCard.heading", "Buyer Booking Credit Exhausted")}</h3>
          <p>
            {ft("appStates.prepaidExhaustedCard.availableBalance", "Available booking balance: {availableLabel}", { availableLabel })}
            {requiredLabel ? ft("appStates.prepaidExhaustedCard.requiredToConfirm", " · Required to confirm: {requiredLabel}", { requiredLabel: String(requiredLabel) }) : ''}. {ft("appStates.prepaidExhaustedCard.hint", "Add booking balance before confirming new bookings.")}
          </p>
        </div>
      </div>
      {onTopUp && (
        <Button variant="accent" onClick={onTopUp} className="text-xs whitespace-normal break-words self-start sm:self-center">{ft("appStates.prepaidExhaustedCard.cta", "Add Prepaid Credit")}</Button>
      )}
    </div>
  );
}

export function DocumentExpiredCard({
  documentName,
  expiredOn,
  onUpload,
}: {
  documentName?: string;
  expiredOn?: string;
  onUpload?: () => void;
}) {
  const ft = useFeatureText();
  documentName ??= ft("appStates.documentExpiredCard.defaultDocName", "PSARA / Labour Licence");
  return (
    <div
      role="alert"
      className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-lg)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[var(--ao-danger-fg)] text-xs"
    >
      <div className="flex items-start gap-2.5">
        <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5 text-[var(--ao-danger-fg)]" aria-hidden="true" />
        <div className="space-y-1">
          <h3 className="font-semibold text-sm">{ft("appStates.documentExpiredCard.heading", "Compliance Hold: {documentName} Expired", { documentName: String(documentName) })}</h3>
          <p>
            {expiredOn ? ft("appStates.documentExpiredCard.expiredOnPrefix", "Expired on {expiredOn}. ", { expiredOn: String(expiredOn) }) : ''}{ft("appStates.documentExpiredCard.blockedNotice", "Settlements and roster dispatch are blocked fail-closed until a renewed document is verified.")}</p>
        </div>
      </div>
      {onUpload && (
        <Button variant="danger" onClick={onUpload} className="text-xs whitespace-normal break-words self-start sm:self-center">{ft("appStates.documentExpiredCard.cta", "Upload Renewal")}</Button>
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
  const ft = useFeatureText();
  const locked = secondsRemaining > 0;
  return (
    <div
      role="status"
      aria-live="polite"
      className="inline-flex items-center gap-2 px-3 py-2 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-ink-soft)]"
    >
      <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--ao-muted)]" aria-hidden="true" />
      {locked ? (
        <span className="ao-tabular">{ft("appStates.otpCooldownTimer.resendIn", "Resend OTP in {secondsRemaining}s", { secondsRemaining: String(secondsRemaining) })}</span>
      ) : (
        <button
          type="button"
          onClick={onResend}
          className="ao-focus min-h-11 min-w-11 px-2 font-semibold text-[var(--ao-petrol)] underline hover:text-[var(--ao-petrol-dark)] rounded-[var(--ao-radius-sm)]"
        >{ft("appStates.otpCooldownTimer.resend", "Resend OTP")}</button>
      )}
    </div>
  );
}
