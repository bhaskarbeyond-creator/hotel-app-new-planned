import React, { useId, useMemo } from 'react';
import { Clock, RefreshCw, ShieldAlert, UploadCloud } from 'lucide-react';
import { Button, StatusPill, SurfaceCard, ZeroFeeTrustShield, type StatusPillTone } from '../../../ui';
import { OfflineStateNotice } from './OfflineStateNotice';
import {
  classifyOfflineQueueItem,
  formatServerTimestampOrUnavailable,
  GM25_OFFLINE_DESTINATIONS,
  QR_TOKEN_MAX_AGE_MINUTES,
  type OfflineApiError,
  type OfflineNetworkStatus,
  type OfflineQueueRecoveryState,
} from './offlineTypes';

export interface WorkerOfflineScanQueueItem {
  queueId: string;
  bookingId: string;
  purpose: 'CHECK_IN' | 'CHECK_OUT';
  zoneCode: string;
  capturedAt: string | null;
  qrExpiresAt: string | null;
  serverReceiptId: string | null;
  serverVerifiedAt: string | null;
  qrExpired?: boolean;
  failedTerminal?: boolean;
  retryCount: number;
  lastErrorMessage?: string | null;
}

export interface WorkerScanOfflineQueuePanelProps {
  queuedScans?: WorkerOfflineScanQueueItem[];
  referenceNowIso?: string | null;
  loading?: boolean;
  retryingId?: string | null;
  retryingAll?: boolean;
  networkStatus?: OfflineNetworkStatus;
  httpError?: OfflineApiError | null;
  onRetryItem?: (queueId: string) => void;
  onRetryAll?: () => void;
  onEscalateExpiredToFallback?: (queueId: string) => void;
  onReauthenticate?: () => void;
}

const STATE_BADGE: Record<OfflineQueueRecoveryState, { tone: StatusPillTone; label: string }> = {
  QUEUED_RETRYABLE: { tone: 'brass', label: 'Queued Locally (Unverified)' },
  SYNCED: { tone: 'success', label: 'Server Receipt Synced' },
  EXPIRED_NEEDS_SUPERVISOR_FALLBACK: {
    tone: 'danger',
    label: 'Expired (>15m) — Supervisor Fallback Required',
  },
  FAILED_TERMINAL: { tone: 'danger', label: 'Rejected — Supervisor Review Required' },
};

/**
 * Worker Offline Scan Queue (`worker.scan.offline-queue`):
 * Tracks unverified local gate scans in basement/low-signal zones without ever
 * weakening the 15-minute QR TTL, fabricating timestamps, or faking SYNCED status.
 */
export function WorkerScanOfflineQueuePanel({
  queuedScans = [],
  referenceNowIso = null,
  loading = false,
  retryingId = null,
  retryingAll = false,
  networkStatus = 'ONLINE',
  httpError = null,
  onRetryItem,
  onRetryAll,
  onEscalateExpiredToFallback,
  onReauthenticate,
}: WorkerScanOfflineQueuePanelProps) {
  const titleId = useId();
  const parsedReferenceNowMs = useMemo(() => {
    if (!referenceNowIso) return null;
    const ms = Date.parse(referenceNowIso);
    return Number.isFinite(ms) ? ms : null;
  }, [referenceNowIso]);

  const classifiedItems = useMemo(
    () =>
      queuedScans.map((item) => ({
        item,
        classification: classifyOfflineQueueItem(item, parsedReferenceNowMs),
      })),
    [parsedReferenceNowMs, queuedScans]
  );

  const counts = useMemo(() => {
    let retryable = 0;
    let expiredFallback = 0;
    let synced = 0;
    for (const entry of classifiedItems) {
      if (entry.classification.state === 'QUEUED_RETRYABLE') retryable += 1;
      else if (entry.classification.state === 'SYNCED') synced += 1;
      else expiredFallback += 1;
    }
    return { retryable, expiredFallback, synced };
  }, [classifiedItems]);

  return (
    <section
      aria-labelledby={titleId}
      data-testid="worker-scan-offline-queue-panel"
      data-destination={GM25_OFFLINE_DESTINATIONS.workerOfflineQueue}
      className="space-y-4 text-[var(--ao-ink)]"
    >
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <UploadCloud className="h-5 w-5 shrink-0 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 id={titleId} className="text-lg font-bold text-[var(--ao-ink)]">
                Offline Gate Scan Queue
              </h2>
              <ZeroFeeTrustShield compact />
            </div>
            <p className="text-xs text-[var(--ao-ink-soft)]">
              Scans remain local until the server returns an authoritative receipt ID. QR tokens expire strictly at {QR_TOKEN_MAX_AGE_MINUTES} minutes; basement outages past 15 minutes require supervisor manual verification.
            </p>
          </div>
          {onRetryAll && (
            <Button
              type="button"
              variant="primary"
              disabled={counts.retryable === 0 || networkStatus === 'OFFLINE'}
              loading={retryingAll}
              onClick={onRetryAll}
              leftIcon={<RefreshCw className="h-4 w-4" />}
              data-testid="worker-queue-retry-all-btn"
              className="shrink-0 whitespace-nowrap"
            >
              Retry Eligible Scans ({httpError || loading ? '—' : counts.retryable})
            </Button>
          )}
        </div>

        <OfflineStateNotice
          httpError={httpError}
          networkStatus={networkStatus}
          onRetry={onRetryAll}
          onReauthenticate={onReauthenticate}
          retrying={retryingAll || loading}
          testIdPrefix="worker-offline-queue"
        />

        <div className="grid grid-cols-3 gap-3" aria-label="Offline queue counts">
          <div className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
            <div className="text-xs text-[var(--ao-muted)]">Retryable (&le;15m)</div>
            <div className="text-lg font-bold ao-tabular text-[var(--ao-brass)]">
              {httpError || loading ? '—' : counts.retryable}
            </div>
          </div>
          <div className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
            <div className="text-xs text-[var(--ao-muted)]">Needs Fallback</div>
            <div className="text-lg font-bold ao-tabular text-[var(--ao-danger-fg)]">
              {httpError || loading ? '—' : counts.expiredFallback}
            </div>
          </div>
          <div className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
            <div className="text-xs text-[var(--ao-muted)]">Server Verified</div>
            <div className="text-lg font-bold ao-tabular text-[var(--ao-success-fg)]">
              {httpError || loading ? '—' : counts.synced}
            </div>
          </div>
        </div>
      </SurfaceCard>

      {httpError ? (
        <SurfaceCard elevation={0} tone="soft" padding="md">
          <p role="status" className="text-sm text-[var(--ao-ink-soft)]">Data unavailable.</p>
        </SurfaceCard>
      ) : loading && queuedScans.length === 0 ? (
        <SurfaceCard elevation={0} tone="soft" padding="md">
          <p className="text-sm text-[var(--ao-ink-soft)]">Inspecting offline scan queue…</p>
        </SurfaceCard>
      ) : classifiedItems.length === 0 ? (
        <SurfaceCard elevation={0} tone="soft" padding="md" data-testid="worker-queue-empty">
          <p className="text-sm font-medium text-[var(--ao-ink)]">No pending offline gate scans.</p>
          <p className="text-xs text-[var(--ao-muted)] mt-1">
            When basement signal drops during check-in or check-out, unverified drafts queue here safely until server confirmation.
          </p>
        </SurfaceCard>
      ) : (
        <ul className="space-y-3" aria-label="Queued offline scans">
          {classifiedItems.map(({ item, classification }) => {
            const badge = STATE_BADGE[classification.state];
            const busy = retryingId === item.queueId || retryingAll;

            return (
              <li key={item.queueId}>
                <SurfaceCard elevation={1} padding="md" className="space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <StatusPill
                        tone="petrol"
                        label={item.purpose === 'CHECK_IN' ? 'Check-In Draft' : 'Check-Out Draft'}
                        showDot={false}
                      />
                      <StatusPill tone="neutral" label={`Booking ${item.bookingId}`} mono showDot={false} />
                      <StatusPill tone="neutral" label={`Zone ${item.zoneCode}`} mono showDot={false} />
                    </div>
                    <StatusPill tone={badge.tone} label={badge.label} />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-[var(--ao-ink-soft)]">
                    <div>
                      <span className="text-[var(--ao-muted)]">QR Token Window Ends: </span>
                      <span className="ao-tabular font-medium text-[var(--ao-ink)]">
                        {formatServerTimestampOrUnavailable(item.qrExpiresAt, 'Unavailable')}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--ao-muted)]">Server Receipt: </span>
                      <span className="ao-tabular font-medium text-[var(--ao-ink)]">
                        {classification.state === 'SYNCED' && item.serverReceiptId
                          ? item.serverReceiptId
                          : 'Unverified — awaiting server'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--ao-muted)]" aria-hidden="true" />
                      <span className="ao-tabular">
                        Attempts: {item.retryCount}
                        {classification.ageMinutes !== null ? ` · Age ${classification.ageMinutes}m` : ''}
                      </span>
                    </div>
                  </div>

                  {item.lastErrorMessage && (
                    <p className="text-xs text-[var(--ao-danger-fg)]">{item.lastErrorMessage}</p>
                  )}

                  {classification.requiresSupervisorFallback && (
                    <div
                      role="alert"
                      data-testid={`worker-queue-expired-alert-${item.queueId}`}
                      className="flex items-start gap-2 p-3 rounded-[var(--ao-radius-sm)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-xs text-[var(--ao-danger-fg)]"
                    >
                      <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>
                        Expired (&gt;15m outage) — Supervisor fallback required. Stale QR scans cannot be extended or retried automatically.
                      </span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {classification.canRetryQrSync && onRetryItem && (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={networkStatus === 'OFFLINE' || busy}
                        loading={busy}
                        onClick={() => onRetryItem(item.queueId)}
                        leftIcon={<RefreshCw className="h-4 w-4" />}
                        data-testid={`worker-queue-retry-${item.queueId}`}
                      >
                        Retry QR Sync
                      </Button>
                    )}

                    {classification.requiresSupervisorFallback && onEscalateExpiredToFallback && (
                      <Button
                        type="button"
                        variant="accent"
                        disabled={busy}
                        onClick={() => onEscalateExpiredToFallback(item.queueId)}
                        leftIcon={<ShieldAlert className="h-4 w-4" />}
                        data-testid={`worker-queue-fallback-${item.queueId}`}
                      >
                        Request Manual Help Desk
                      </Button>
                    )}
                  </div>
                </SurfaceCard>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
