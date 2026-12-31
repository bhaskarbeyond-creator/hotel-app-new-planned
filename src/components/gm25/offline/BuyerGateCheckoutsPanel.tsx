import React, { useId, useMemo, useState } from 'react';
import { CheckCircle2, Clock, RefreshCw, ShieldAlert, UserCheck } from 'lucide-react';
import {
  Button,
  MaskedIdentifierChip,
  StatusPill,
  SurfaceCard,
  type StatusPillTone,
} from '../../../ui';
import { OfflineStateNotice } from './OfflineStateNotice';
import {
  containsForbiddenPiiOrGps,
  formatServerTimestampOrUnavailable,
  GM25_OFFLINE_DESTINATIONS,
  QR_TOKEN_MAX_AGE_MINUTES,
  type OfflineApiError,
  type OfflineNetworkStatus,
} from './offlineTypes';

export type GateCheckoutStatus =
  | 'PENDING_APPROVAL'
  | 'VERIFIED'
  | 'OVERTIME_FLAGGED'
  | 'FALLBACK_ESCALATED';

export type GateCheckoutFilter = 'ALL' | 'PENDING' | 'OVERTIME_FLAGGED' | 'BASEMENT_OVER_15M';

export interface BuyerGateCheckoutRecord {
  checkoutId: string;
  bookingId: string;
  workerMaskedAlias: string;
  workerCodeTail: string;
  roleLabel: string;
  zoneCode: string;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  serverVerifiedAt: string | null;
  scheduledDurationMinutes: number;
  recordedDurationMinutes: number | null;
  overtimeMinutes: number;
  queuedOfflineAgeMinutes: number | null;
  status: GateCheckoutStatus;
  verificationSource: 'GATE_QR' | 'CAPTAIN_MANUAL_FALLBACK' | 'UNVERIFIED_OFFLINE_DRAFT';
}

export interface BuyerGateCheckoutsPanelProps {
  bookingId?: string;
  checkouts?: BuyerGateCheckoutRecord[];
  loading?: boolean;
  busyCheckoutId?: string | null;
  networkStatus?: OfflineNetworkStatus;
  httpError?: OfflineApiError | null;
  lastSyncedAt?: string | null;
  onRefresh?: () => void;
  onApproveCheckout?: (checkoutId: string) => void;
  onFlagOvertime?: (checkoutId: string, reason: string) => void;
  onEscalateFallback?: (checkoutId: string, note: string) => void;
  onReauthenticate?: () => void;
}

const STATUS_BADGE: Record<GateCheckoutStatus, { tone: StatusPillTone; label: string }> = {
  PENDING_APPROVAL: { tone: 'brass', label: 'Awaiting Gate Sign-Off' },
  VERIFIED: { tone: 'success', label: 'Server Verified' },
  OVERTIME_FLAGGED: { tone: 'warn', label: 'Overtime Flagged' },
  FALLBACK_ESCALATED: { tone: 'danger', label: 'Supervisor Fallback Required' },
};

const FILTER_OPTIONS: { id: GateCheckoutFilter; label: string }[] = [
  { id: 'ALL', label: 'All Checkouts' },
  { id: 'PENDING', label: 'Pending Sign-Off' },
  { id: 'OVERTIME_FLAGGED', label: 'Overtime Flagged' },
  { id: 'BASEMENT_OVER_15M', label: '>15m Outage' },
];

/**
 * Buyer Gate Checkouts Console (`buyer.gate.checkouts`):
 * Lets Venue Managers review, approve, flag overtime, or escalate >15m basement
 * outages to supervised fallback without weakening QR expiry or exposing raw GPS/PII.
 */
export function BuyerGateCheckoutsPanel({
  bookingId,
  checkouts = [],
  loading = false,
  busyCheckoutId = null,
  networkStatus = 'ONLINE',
  httpError = null,
  lastSyncedAt = null,
  onRefresh,
  onApproveCheckout,
  onFlagOvertime,
  onEscalateFallback,
  onReauthenticate,
}: BuyerGateCheckoutsPanelProps) {
  const titleId = useId();
  const noteInputId = useId();
  const [activeFilter, setActiveFilter] = useState<GateCheckoutFilter>('ALL');
  const [activeActionRow, setActiveActionRow] = useState<{
    checkoutId: string;
    mode: 'OVERTIME' | 'FALLBACK';
  } | null>(null);
  const [actionNote, setActionNote] = useState('');
  const [noteValidationError, setNoteValidationError] = useState<string | null>(null);

  const summary = useMemo(() => {
    let verified = 0;
    let overtimeFlagged = 0;
    let over15mOutages = 0;
    for (const row of checkouts) {
      if (row.status === 'VERIFIED') verified += 1;
      if (row.status === 'OVERTIME_FLAGGED' || row.overtimeMinutes > 0) overtimeFlagged += 1;
      if (
        (row.queuedOfflineAgeMinutes !== null &&
          row.queuedOfflineAgeMinutes > QR_TOKEN_MAX_AGE_MINUTES) ||
        row.status === 'FALLBACK_ESCALATED'
      ) {
        over15mOutages += 1;
      }
    }
    return {
      total: checkouts.length,
      verified,
      overtimeFlagged,
      over15mOutages,
    };
  }, [checkouts]);

  const filteredCheckouts = useMemo(() => {
    return checkouts.filter((row) => {
      if (activeFilter === 'PENDING') return row.status === 'PENDING_APPROVAL';
      if (activeFilter === 'OVERTIME_FLAGGED') {
        return row.status === 'OVERTIME_FLAGGED' || row.overtimeMinutes > 0;
      }
      if (activeFilter === 'BASEMENT_OVER_15M') {
        return (
          (row.queuedOfflineAgeMinutes !== null &&
            row.queuedOfflineAgeMinutes > QR_TOKEN_MAX_AGE_MINUTES) ||
          row.status === 'FALLBACK_ESCALATED'
        );
      }
      return true;
    });
  }, [activeFilter, checkouts]);

  function openActionForm(checkoutId: string, mode: 'OVERTIME' | 'FALLBACK') {
    setActiveActionRow({ checkoutId, mode });
    setActionNote('');
    setNoteValidationError(null);
  }

  function handleActionSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeActionRow) return;
    const trimmed = actionNote.trim();
    if (trimmed.length < 4) {
      setNoteValidationError('Enter a brief zone or shift observation (at least 4 characters).');
      return;
    }
    if (containsForbiddenPiiOrGps(trimmed)) {
      setNoteValidationError(
        'Remove phone numbers, Aadhaar/PAN, email, OTP codes, or raw GPS coordinates.'
      );
      return;
    }
    setNoteValidationError(null);
    if (activeActionRow.mode === 'OVERTIME') {
      onFlagOvertime?.(activeActionRow.checkoutId, trimmed);
    } else {
      onEscalateFallback?.(activeActionRow.checkoutId, trimmed);
    }
    setActiveActionRow(null);
    setActionNote('');
  }

  return (
    <section
      aria-labelledby={titleId}
      data-testid="buyer-gate-checkouts-panel"
      data-destination={GM25_OFFLINE_DESTINATIONS.buyerCheckouts}
      className="space-y-4 text-[var(--ao-ink)]"
    >
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <UserCheck className="h-5 w-5 shrink-0 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 id={titleId} className="text-lg font-bold text-[var(--ao-ink)]">
                Gate Checkouts &amp; Sign-Off
              </h2>
              {bookingId && (
                <StatusPill tone="petrol" label={`Booking ${bookingId}`} mono />
              )}
            </div>
            <p className="text-xs text-[var(--ao-ink-soft)]">
              Approve verified worker departures, review overtime variance, or route &gt;15-minute basement outages to supervised verification. Coarse zone tags only.
            </p>
          </div>
          {onRefresh && (
            <Button
              type="button"
              variant="secondary"
              loading={loading}
              onClick={onRefresh}
              leftIcon={<RefreshCw className="h-4 w-4" />}
              data-testid="buyer-gate-checkouts-refresh-btn"
              className="shrink-0 whitespace-nowrap"
            >
              Refresh Checkouts
            </Button>
          )}
        </div>

        <OfflineStateNotice
          httpError={httpError}
          networkStatus={networkStatus}
          onRetry={onRefresh}
          onReauthenticate={onReauthenticate}
          retrying={loading}
          testIdPrefix="buyer-gate-checkouts"
        />

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" aria-label="Checkout summary">
          <div className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
            <div className="text-xs text-[var(--ao-muted)]">Total Records</div>
            <div className="text-lg font-bold ao-tabular text-[var(--ao-ink)]">
              {httpError || loading || networkStatus === 'OFFLINE' ? '—' : summary.total}
            </div>
          </div>
          <div className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
            <div className="text-xs text-[var(--ao-muted)]">Verified</div>
            <div className="text-lg font-bold ao-tabular text-[var(--ao-success-fg)]">
              {httpError || loading || networkStatus === 'OFFLINE' ? '—' : summary.verified}
            </div>
          </div>
          <div className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
            <div className="text-xs text-[var(--ao-muted)]">Overtime Flagged</div>
            <div className="text-lg font-bold ao-tabular text-[var(--ao-warn-fg)]">
              {httpError || loading || networkStatus === 'OFFLINE' ? '—' : summary.overtimeFlagged}
            </div>
          </div>
          <div className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
            <div className="text-xs text-[var(--ao-muted)]">&gt;15m Escalations</div>
            <div className="text-lg font-bold ao-tabular text-[var(--ao-danger-fg)]">
              {httpError || loading || networkStatus === 'OFFLINE' ? '—' : summary.over15mOutages}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div role="tablist" aria-label="Filter gate checkouts" className="flex flex-wrap gap-2">
            {FILTER_OPTIONS.map((tab) => {
              const selected = activeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveFilter(tab.id)}
                  data-testid={`buyer-gate-filter-${tab.id.toLowerCase()}`}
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
          <span className="text-xs ao-tabular text-[var(--ao-muted)]">
            Last server sync: {formatServerTimestampOrUnavailable(lastSyncedAt, 'Not yet synced')}
          </span>
        </div>
      </SurfaceCard>

      {httpError || networkStatus === 'OFFLINE' ? (
        <SurfaceCard elevation={0} tone="soft" padding="md">
          <p role="status" className="text-sm text-[var(--ao-ink-soft)]">Data unavailable.</p>
        </SurfaceCard>
      ) : loading && checkouts.length === 0 ? (
        <SurfaceCard elevation={0} tone="soft" padding="md">
          <p className="text-sm text-[var(--ao-ink-soft)]">Loading gate checkout records…</p>
        </SurfaceCard>
      ) : filteredCheckouts.length === 0 ? (
        <SurfaceCard elevation={0} tone="soft" padding="md" data-testid="buyer-gate-checkouts-empty">
          <p className="text-sm font-medium text-[var(--ao-ink)]">No checkout records match this view.</p>
          <p className="text-xs text-[var(--ao-muted)] mt-1">
            Worker gate departures appear here after server receipt sync or supervised fallback submission.
          </p>
        </SurfaceCard>
      ) : (
        <ul className="space-y-3" aria-label="Gate checkout records">
          {filteredCheckouts.map((row) => {
            const badge = STATUS_BADGE[row.status];
            const over15m =
              row.queuedOfflineAgeMinutes !== null &&
              row.queuedOfflineAgeMinutes > QR_TOKEN_MAX_AGE_MINUTES;
            const isBusy = busyCheckoutId === row.checkoutId;
            const canSignOff =
              !over15m &&
              row.verificationSource !== 'UNVERIFIED_OFFLINE_DRAFT' &&
              row.status === 'PENDING_APPROVAL';
            const editingThisRow = activeActionRow?.checkoutId === row.checkoutId;

            return (
              <li key={row.checkoutId}>
                <SurfaceCard elevation={1} padding="md" className="space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="text-sm font-bold text-[var(--ao-ink)]">
                        {row.workerMaskedAlias}
                      </span>
                      <MaskedIdentifierChip label="Worker Ref" maskedValue={row.workerCodeTail} />
                      <StatusPill tone="neutral" label={row.roleLabel} showDot={false} />
                      <StatusPill tone="petrol" label={`Zone ${row.zoneCode}`} mono />
                    </div>
                    <StatusPill tone={badge.tone} label={badge.label} />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-[var(--ao-ink-soft)]">
                    <div>
                      <span className="text-[var(--ao-muted)]">Check-In: </span>
                      <span className="ao-tabular font-medium text-[var(--ao-ink)]">
                        {formatServerTimestampOrUnavailable(row.checkedInAt, 'Pending server check-in')}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--ao-muted)]">Check-Out: </span>
                      <span className="ao-tabular font-medium text-[var(--ao-ink)]">
                        {formatServerTimestampOrUnavailable(row.checkedOutAt, 'Pending server check-out')}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--ao-muted)]">Duration / Overtime: </span>
                      <span className="ao-tabular font-medium text-[var(--ao-ink)]">
                        {row.recordedDurationMinutes !== null
                          ? `${row.recordedDurationMinutes}m`
                          : 'Unverified'}{' '}
                        / {row.scheduledDurationMinutes}m
                        {row.overtimeMinutes > 0 ? ` (+${row.overtimeMinutes}m OT)` : ''}
                      </span>
                    </div>
                  </div>

                  {over15m && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 p-3 rounded-[var(--ao-radius-sm)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-xs text-[var(--ao-danger-fg)]"
                    >
                      <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>
                        Offline outage age ({row.queuedOfflineAgeMinutes}m) exceeded the{' '}
                        {QR_TOKEN_MAX_AGE_MINUTES}-minute QR expiry window. Direct QR approval is blocked; escalate to supervised captain verification.
                      </span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {onApproveCheckout && (
                      <Button
                        type="button"
                        variant="primary"
                        disabled={!canSignOff}
                        loading={isBusy}
                        onClick={() => onApproveCheckout(row.checkoutId)}
                        leftIcon={<CheckCircle2 className="h-4 w-4" />}
                        data-testid={`buyer-approve-checkout-${row.checkoutId}`}
                      >
                        Approve Checkout
                      </Button>
                    )}
                    {onFlagOvertime && row.status !== 'VERIFIED' && (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={isBusy}
                        onClick={() => openActionForm(row.checkoutId, 'OVERTIME')}
                        leftIcon={<Clock className="h-4 w-4" />}
                        data-testid={`buyer-flag-overtime-${row.checkoutId}`}
                      >
                        Flag Overtime
                      </Button>
                    )}
                    {onEscalateFallback && (over15m || row.verificationSource === 'UNVERIFIED_OFFLINE_DRAFT') && (
                      <Button
                        type="button"
                        variant="accent"
                        disabled={isBusy}
                        onClick={() => openActionForm(row.checkoutId, 'FALLBACK')}
                        leftIcon={<ShieldAlert className="h-4 w-4" />}
                        data-testid={`buyer-escalate-fallback-${row.checkoutId}`}
                      >
                        Escalate Manual Fallback
                      </Button>
                    )}
                  </div>

                  {editingThisRow && activeActionRow && (
                    <form
                      onSubmit={handleActionSubmit}
                      className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] space-y-2"
                    >
                      <label htmlFor={`${noteInputId}-${row.checkoutId}`} className="block text-xs font-semibold text-[var(--ao-ink)]">
                        {activeActionRow.mode === 'OVERTIME'
                          ? 'Overtime variance observation (coarse zone only — zero PII/GPS)'
                          : 'Supervisor fallback escalation note (coarse zone only — zero PII/GPS)'}
                      </label>
                      <input
                        id={`${noteInputId}-${row.checkoutId}`}
                        type="text"
                        value={actionNote}
                        onChange={(e) => setActionNote(e.target.value)}
                        maxLength={140}
                        placeholder="e.g., Service Bay B teardown held 25m by banquet lead"
                        className="ao-focus w-full min-h-11 px-3 py-2 text-sm rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                      />
                      {noteValidationError && (
                        <p role="alert" className="text-xs font-medium text-[var(--ao-danger-fg)]">
                          {noteValidationError}
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <Button type="submit" variant="primary" loading={isBusy}>
                          {activeActionRow.mode === 'OVERTIME' ? 'Submit Overtime Flag' : 'Send to Supervisor Fallback'}
                        </Button>
                        <Button
                          type="button"
                          variant="tertiary"
                          onClick={() => {
                            setActiveActionRow(null);
                            setNoteValidationError(null);
                          }}
                        >
                          Cancel
                        </Button>
                      </div>
                    </form>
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
