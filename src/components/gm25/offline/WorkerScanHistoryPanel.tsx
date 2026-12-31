import React, { useId, useMemo, useState } from 'react';
import { History, RefreshCw } from 'lucide-react';
import { Button, MaskedIdentifierChip, StatusPill, SurfaceCard, type StatusPillTone } from '../../../ui';
import { OfflineStateNotice } from './OfflineStateNotice';
import {
  formatServerTimestampOrUnavailable,
  GM25_OFFLINE_DESTINATIONS,
  type OfflineApiError,
  type OfflineNetworkStatus,
} from './offlineTypes';

export type WorkerHistoryPurposeFilter = 'ALL' | 'CHECK_IN' | 'CHECK_OUT';

export interface WorkerScanHistoryEntry {
  historyId: string;
  bookingId: string;
  shiftTitle: string;
  purpose: 'CHECK_IN' | 'CHECK_OUT';
  zoneCode: string;
  verificationSource: 'GATE_QR' | 'CAPTAIN_MANUAL_FALLBACK';
  receiptCode: string;
  serverVerifiedAt: string | null;
}

export interface WorkerScanHistoryPanelProps {
  entries?: WorkerScanHistoryEntry[];
  loading?: boolean;
  loadingMore?: boolean;
  hasMore?: boolean;
  networkStatus?: OfflineNetworkStatus;
  httpError?: OfflineApiError | null;
  onRefresh?: () => void;
  onLoadMore?: () => void;
  onReauthenticate?: () => void;
}

const FILTER_TABS: { id: WorkerHistoryPurposeFilter; label: string }[] = [
  { id: 'ALL', label: 'All History' },
  { id: 'CHECK_IN', label: 'Check-Ins' },
  { id: 'CHECK_OUT', label: 'Check-Outs' },
];

const SOURCE_BADGE: Record<
  WorkerScanHistoryEntry['verificationSource'],
  { tone: StatusPillTone; label: string }
> = {
  GATE_QR: { tone: 'success', label: 'Gate QR Verified' },
  CAPTAIN_MANUAL_FALLBACK: { tone: 'brass', label: 'Captain Fallback Verified' },
};

/**
 * Worker Scan History (`worker.scan.history`):
 * Chronological read-only archive of server-verified shift check-ins and check-outs
 * showing coarse zone codes and authoritative timestamps without PII or GPS telemetry.
 */
export function WorkerScanHistoryPanel({
  entries = [],
  loading = false,
  loadingMore = false,
  hasMore = false,
  networkStatus = 'ONLINE',
  httpError = null,
  onRefresh,
  onLoadMore,
  onReauthenticate,
}: WorkerScanHistoryPanelProps) {
  const titleId = useId();
  const [purposeFilter, setPurposeFilter] = useState<WorkerHistoryPurposeFilter>('ALL');

  const filteredEntries = useMemo(() => {
    if (purposeFilter === 'ALL') return entries;
    return entries.filter((entry) => entry.purpose === purposeFilter);
  }, [entries, purposeFilter]);

  return (
    <section
      aria-labelledby={titleId}
      data-testid="worker-scan-history-panel"
      data-destination={GM25_OFFLINE_DESTINATIONS.workerHistory}
      className="space-y-4 text-[var(--ao-ink)]"
    >
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <History className="h-5 w-5 shrink-0 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 id={titleId} className="text-lg font-bold text-[var(--ao-ink)]">
                Shift Scan History
              </h2>
              <StatusPill tone="neutral" label={httpError || loading || networkStatus === 'OFFLINE' ? 'Data unavailable' : `${entries.length} Records`} mono showDot={false} />
            </div>
            <p className="text-xs text-[var(--ao-ink-soft)]">
              Chronological audit log of server-confirmed check-ins and check-outs across recent hotel and banquet bookings.
            </p>
          </div>
          {onRefresh && (
            <Button
              type="button"
              variant="secondary"
              loading={loading}
              onClick={onRefresh}
              leftIcon={<RefreshCw className="h-4 w-4" />}
              data-testid="worker-history-refresh-btn"
              className="shrink-0 whitespace-nowrap"
            >
              Refresh History
            </Button>
          )}
        </div>

        <OfflineStateNotice
          httpError={httpError}
          networkStatus={networkStatus}
          onRetry={onRefresh}
          onReauthenticate={onReauthenticate}
          retrying={loading}
          testIdPrefix="worker-history"
        />

        <div role="tablist" aria-label="Filter scan history by event type" className="flex flex-wrap gap-2">
          {FILTER_TABS.map((tab) => {
            const selected = purposeFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setPurposeFilter(tab.id)}
                data-testid={`worker-history-filter-${tab.id.toLowerCase()}`}
                className={`ao-focus min-h-11 px-3.5 py-2 text-xs font-semibold rounded-[var(--ao-radius-md)] border transition-colors whitespace-nowrap ${
                  selected
                    ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                    : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </SurfaceCard>

      {httpError || networkStatus === 'OFFLINE' ? (
        <SurfaceCard elevation={0} tone="soft" padding="md">
          <p role="status" className="text-sm text-[var(--ao-ink-soft)]">Data unavailable.</p>
        </SurfaceCard>
      ) : loading && entries.length === 0 ? (
        <SurfaceCard elevation={0} tone="soft" padding="md">
          <p className="text-sm text-[var(--ao-ink-soft)]">Loading verified scan history…</p>
        </SurfaceCard>
      ) : filteredEntries.length === 0 ? (
        <SurfaceCard elevation={0} tone="soft" padding="md" data-testid="worker-history-empty">
          <p className="text-sm font-medium text-[var(--ao-ink)]">No verified scan history recorded.</p>
          <p className="text-xs text-[var(--ao-muted)] mt-1">
            Completed gate check-ins and check-outs appear here once confirmed by the server.
          </p>
        </SurfaceCard>
      ) : (
        <ol className="space-y-3" aria-label="Chronological attendance scan history">
          {filteredEntries.map((entry) => {
            const sourceBadge = SOURCE_BADGE[entry.verificationSource];
            return (
              <li key={entry.historyId}>
                <SurfaceCard elevation={1} padding="md" className="space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="text-sm font-bold text-[var(--ao-ink)]">
                        {entry.shiftTitle}
                      </span>
                      <StatusPill
                        tone="petrol"
                        label={entry.purpose === 'CHECK_IN' ? 'Check-In' : 'Check-Out'}
                        showDot={false}
                      />
                      <StatusPill tone="neutral" label={`Zone ${entry.zoneCode}`} mono showDot={false} />
                    </div>
                    <StatusPill tone={sourceBadge.tone} label={sourceBadge.label} />
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--ao-ink-soft)]">
                    <MaskedIdentifierChip label="Receipt" maskedValue={entry.receiptCode} />
                    <span>
                      <span className="text-[var(--ao-muted)]">Booking: </span>
                      <span className="ao-tabular font-semibold text-[var(--ao-ink)]">
                        {entry.bookingId}
                      </span>
                    </span>
                    <span>
                      <span className="text-[var(--ao-muted)]">Verified At: </span>
                      <span className="ao-tabular font-semibold text-[var(--ao-ink)]">
                        {formatServerTimestampOrUnavailable(entry.serverVerifiedAt, 'Unavailable')}
                      </span>
                    </span>
                  </div>
                </SurfaceCard>
              </li>
            );
          })}
        </ol>
      )}

      {hasMore && onLoadMore && (
        <div className="flex justify-center pt-1">
          <Button
            type="button"
            variant="secondary"
            loading={loadingMore}
            disabled={networkStatus === 'OFFLINE'}
            onClick={onLoadMore}
            data-testid="worker-history-load-more-btn"
          >
            Load Older Scans
          </Button>
        </div>
      )}
    </section>
  );
}
