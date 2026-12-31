import React from 'react';
import { AlertTriangle, RefreshCw, ShieldAlert, WifiOff } from 'lucide-react';
import { Button } from '../../../ui';
import {
  classifyOfflineErrorKind,
  type OfflineApiError,
  type OfflineNetworkStatus,
} from './offlineTypes';

export interface OfflineStateNoticeProps {
  httpError?: OfflineApiError | null;
  networkStatus?: OfflineNetworkStatus;
  onRetry?: () => void;
  onReauthenticate?: () => void;
  retrying?: boolean;
  testIdPrefix?: string;
}

/**
 * Shared accessible alert banner rendering explicit 401 (re-auth),
 * 503 (service unavailable), and offline retry states using Light Mode `--ao-*` tokens.
 */
export function OfflineStateNotice({
  httpError,
  networkStatus = 'ONLINE',
  onRetry,
  onReauthenticate,
  retrying = false,
  testIdPrefix = 'gm25-offline',
}: OfflineStateNoticeProps) {
  const kind = classifyOfflineErrorKind(httpError, networkStatus);
  if (kind === 'NONE') return null;

  if (kind === 'UNAUTHENTICATED') {
    return (
      <div
        role="alert"
        data-testid={`${testIdPrefix}-401-banner`}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-xs text-[var(--ao-danger-fg)]"
      >
        <div className="flex items-start gap-2.5 min-w-0">
          <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5 min-w-0">
            <p className="font-semibold">
              Session verification required ({httpError?.code ?? 'UNAUTHENTICATED'})
            </p>
            <p className="break-words">
              {httpError?.message ||
                'Your session has expired. Sign in again to keep offline attendance recovery drafts synced.'}
            </p>
          </div>
        </div>
        {onReauthenticate && (
          <Button
            type="button"
            variant="danger"
            onClick={onReauthenticate}
            data-testid={`${testIdPrefix}-reauth-btn`}
            className="shrink-0 whitespace-nowrap"
          >
            Sign In Again
          </Button>
        )}
      </div>
    );
  }

  if (kind === 'SERVICE_UNAVAILABLE') {
    return (
      <div
        role="alert"
        data-testid={`${testIdPrefix}-503-banner`}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-[var(--ao-radius-md)] border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] text-xs text-[var(--ao-warn-fg)]"
      >
        <div className="flex items-start gap-2.5 min-w-0">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5 min-w-0">
            <p className="font-semibold">
              Attendance sync unavailable ({httpError?.code ?? 'SERVICE_UNAVAILABLE'})
            </p>
            <p className="break-words">
              {httpError?.message ||
                'Attendance service is temporarily unavailable (503). Queued evidence remains intact until retry succeeds.'}
            </p>
          </div>
        </div>
        {onRetry && (
          <Button
            type="button"
            variant="secondary"
            loading={retrying}
            onClick={onRetry}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            data-testid={`${testIdPrefix}-retry-503-btn`}
            className="shrink-0 whitespace-nowrap"
          >
            Retry Sync
          </Button>
        )}
      </div>
    );
  }

  if (kind === 'OFFLINE') {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid={`${testIdPrefix}-offline-banner`}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-[var(--ao-radius-md)] border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] text-xs text-[var(--ao-warn-fg)]"
      >
        <div className="flex items-start gap-2.5 min-w-0">
          <WifiOff className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5 min-w-0">
            <p className="font-semibold">Offline basement mode — awaiting signal</p>
            <p className="break-words">
              QR scans remain local and unverified until server confirmation. Outages beyond 15 minutes require supervisor manual fallback.
            </p>
          </div>
        </div>
        {onRetry && (
          <Button
            type="button"
            variant="secondary"
            loading={retrying}
            onClick={onRetry}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            data-testid={`${testIdPrefix}-retry-offline-btn`}
            className="shrink-0 whitespace-nowrap"
          >
            Retry Connection
          </Button>
        )}
      </div>
    );
  }

  return (
    <div
      role="alert"
      data-testid={`${testIdPrefix}-error-banner`}
      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-xs text-[var(--ao-danger-fg)]"
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-0.5 min-w-0">
          <p className="font-semibold">
            Request failed ({httpError?.code ?? 'REQUEST_FAILED'})
          </p>
          <p className="break-words">{httpError?.message}</p>
        </div>
      </div>
      {onRetry && (
        <Button
          type="button"
          variant="secondary"
          loading={retrying}
          onClick={onRetry}
          leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          data-testid={`${testIdPrefix}-retry-error-btn`}
          className="shrink-0 whitespace-nowrap"
        >
          Retry
        </Button>
      )}
    </div>
  );
}
