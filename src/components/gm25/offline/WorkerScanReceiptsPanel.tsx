import React, { useId, useMemo, useState } from 'react';
import { CheckCircle2, FileCheck2, RefreshCw } from 'lucide-react';
import { Button, MaskedIdentifierChip, StatusPill, SurfaceCard } from '../../../ui';
import { OfflineStateNotice } from './OfflineStateNotice';
import {
  formatServerTimestampOrUnavailable,
  GM25_OFFLINE_DESTINATIONS,
  type OfflineApiError,
  type OfflineNetworkStatus,
} from './offlineTypes';

export type ScanReceiptPurposeFilter = 'ALL' | 'CHECK_IN' | 'CHECK_OUT';

export interface WorkerScanReceiptRecord {
  receiptId: string;
  receiptCode: string;
  bookingId: string;
  purpose: 'CHECK_IN' | 'CHECK_OUT';
  verificationMethod: 'GATE_QR' | 'SUPERVISOR_MANUAL_FALLBACK';
  zoneCode: string;
  workerMaskedAlias: string;
  serverVerifiedAt: string | null;
  proofDigestShort: string;
}

export interface WorkerScanReceiptsPanelProps {
  receipts?: WorkerScanReceiptRecord[];
  selectedReceiptId?: string | null;
  loading?: boolean;
  networkStatus?: OfflineNetworkStatus;
  httpError?: OfflineApiError | null;
  onSelectReceipt?: (receiptId: string) => void;
  onRefresh?: () => void;
  onReauthenticate?: () => void;
}

const PURPOSE_TABS: { id: ScanReceiptPurposeFilter; label: string }[] = [
  { id: 'ALL', label: 'All Receipts' },
  { id: 'CHECK_IN', label: 'Check-In' },
  { id: 'CHECK_OUT', label: 'Check-Out' },
];

/**
 * Worker Scan Receipts (`worker.scan.receipts`):
 * Read-only list of server-signed attendance confirmation proofs showing coarse zone
 * and authoritative server timestamps without exposing raw GPS coordinates or PII.
 */
export function WorkerScanReceiptsPanel({
  receipts = [],
  selectedReceiptId = null,
  loading = false,
  networkStatus = 'ONLINE',
  httpError = null,
  onSelectReceipt,
  onRefresh,
  onReauthenticate,
}: WorkerScanReceiptsPanelProps) {
  const titleId = useId();
  const [purposeFilter, setPurposeFilter] = useState<ScanReceiptPurposeFilter>('ALL');

  const visibleReceipts = useMemo(() => {
    if (purposeFilter === 'ALL') return receipts;
    return receipts.filter((receipt) => receipt.purpose === purposeFilter);
  }, [purposeFilter, receipts]);

  return (
    <section
      aria-labelledby={titleId}
      data-testid="worker-scan-receipts-panel"
      data-destination={GM25_OFFLINE_DESTINATIONS.workerReceipts}
      className="space-y-4 text-[var(--ao-ink)]"
    >
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <FileCheck2 className="h-5 w-5 shrink-0 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 id={titleId} className="text-lg font-bold text-[var(--ao-ink)]">
                Verified Scan Receipts
              </h2>
              <StatusPill tone={httpError || loading || networkStatus === 'OFFLINE' ? 'neutral' : 'success'} label={httpError || loading || networkStatus === 'OFFLINE' ? 'Data unavailable' : `${receipts.length} Issued`} mono />
            </div>
            <p className="text-xs text-[var(--ao-ink-soft)]">
              Cryptographic proof codes issued by the server after QR verification or supervised manual captain sign-off.
            </p>
          </div>
          {onRefresh && (
            <Button
              type="button"
              variant="secondary"
              loading={loading}
              onClick={onRefresh}
              leftIcon={<RefreshCw className="h-4 w-4" />}
              data-testid="worker-receipts-refresh-btn"
              className="shrink-0 whitespace-nowrap"
            >
              Refresh Receipts
            </Button>
          )}
        </div>

        <OfflineStateNotice
          httpError={httpError}
          networkStatus={networkStatus}
          onRetry={onRefresh}
          onReauthenticate={onReauthenticate}
          retrying={loading}
          testIdPrefix="worker-receipts"
        />

        <div role="tablist" aria-label="Filter scan receipts by type" className="flex flex-wrap gap-2">
          {PURPOSE_TABS.map((tab) => {
            const selected = purposeFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setPurposeFilter(tab.id)}
                data-testid={`worker-receipts-filter-${tab.id.toLowerCase()}`}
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
      ) : loading && receipts.length === 0 ? (
        <SurfaceCard elevation={0} tone="soft" padding="md">
          <p className="text-sm text-[var(--ao-ink-soft)]">Loading cryptographic attendance receipts…</p>
        </SurfaceCard>
      ) : visibleReceipts.length === 0 ? (
        <SurfaceCard elevation={0} tone="soft" padding="md" data-testid="worker-receipts-empty">
          <p className="text-sm font-medium text-[var(--ao-ink)]">No verified receipts available yet.</p>
          <p className="text-xs text-[var(--ao-muted)] mt-1">
            Receipts appear only after server confirmation — offline drafts are never shown as verified proof.
          </p>
        </SurfaceCard>
      ) : (
        <ul className="space-y-3" aria-label="Verified gate scan receipts">
          {visibleReceipts.map((receipt) => {
            const isSelected = selectedReceiptId === receipt.receiptId;
            return (
              <li key={receipt.receiptId}>
                <SurfaceCard
                  elevation={isSelected ? 2 : 1}
                  tone={isSelected ? 'petrol-tint' : 'default'}
                  padding="md"
                  className="space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--ao-success-fg)]" aria-hidden="true" />
                      <span className="text-sm font-bold ao-tabular text-[var(--ao-ink)]">
                        {receipt.receiptCode}
                      </span>
                      <StatusPill
                        tone="petrol"
                        label={receipt.purpose === 'CHECK_IN' ? 'Check-In Proof' : 'Check-Out Proof'}
                        showDot={false}
                      />
                      <StatusPill tone="neutral" label={`Zone ${receipt.zoneCode}`} mono showDot={false} />
                    </div>
                    <StatusPill
                      tone={receipt.verificationMethod === 'GATE_QR' ? 'success' : 'brass'}
                      label={
                        receipt.verificationMethod === 'GATE_QR'
                          ? 'Gate QR Verified'
                          : 'Supervisor Manual Sign-Off'
                      }
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--ao-ink-soft)]">
                    <MaskedIdentifierChip label="Worker" maskedValue={receipt.workerMaskedAlias} />
                    <MaskedIdentifierChip label="Digest" maskedValue={receipt.proofDigestShort} />
                    <span>
                      <span className="text-[var(--ao-muted)]">Booking: </span>
                      <span className="ao-tabular font-semibold text-[var(--ao-ink)]">{receipt.bookingId}</span>
                    </span>
                    <span>
                      <span className="text-[var(--ao-muted)]">Verified At: </span>
                      <span className="ao-tabular font-semibold text-[var(--ao-ink)]">
                        {formatServerTimestampOrUnavailable(receipt.serverVerifiedAt, 'Unavailable')}
                      </span>
                    </span>
                  </div>

                  {onSelectReceipt && (
                    <div>
                      <Button
                        type="button"
                        variant={isSelected ? 'primary' : 'secondary'}
                        onClick={() => onSelectReceipt(receipt.receiptId)}
                        data-testid={`worker-receipt-select-${receipt.receiptId}`}
                      >
                        {isSelected ? 'Selected Proof' : 'Inspect Proof'}
                      </Button>
                    </div>
                  )}
                </SurfaceCard>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
