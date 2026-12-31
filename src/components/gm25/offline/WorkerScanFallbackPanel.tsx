import React, { useId, useState } from 'react';
import { RefreshCw, Send, ShieldAlert } from 'lucide-react';
import { Button, StatusPill, SurfaceCard, ZeroFeeTrustShield, type StatusPillTone } from '../../../ui';
import { OfflineStateNotice } from './OfflineStateNotice';
import {
  containsForbiddenPiiOrGps,
  formatServerTimestampOrUnavailable,
  GM25_OFFLINE_DESTINATIONS,
  QR_TOKEN_MAX_AGE_MINUTES,
  type OfflineApiError,
  type OfflineNetworkStatus,
} from './offlineTypes';

export type FallbackReasonCode =
  | 'CAMERA_UNAVAILABLE'
  | 'BASEMENT_OUTAGE_OVER_15M'
  | 'LOW_LIGHT_UNREADABLE';

export type FallbackRequestStatus =
  | 'PENDING_CAPTAIN_REVIEW'
  | 'CAPTAIN_VERIFIED'
  | 'REJECTED';

export interface CoarseZoneOption {
  zoneCode: string;
  zoneLabel: string;
}

export interface WorkerScanFallbackSubmitInput {
  assignmentId: string;
  purpose: 'CHECK_IN' | 'CHECK_OUT';
  reasonCode: FallbackReasonCode;
  zoneCode: string;
  note: string;
}

export interface WorkerScanFallbackRequestRecord {
  fallbackId: string;
  assignmentId: string;
  purpose: 'CHECK_IN' | 'CHECK_OUT';
  reasonCode: FallbackReasonCode;
  zoneCode: string;
  status: FallbackRequestStatus;
  supervisorMaskedAlias?: string | null;
  serverRecordedAt: string | null;
  serverDecidedAt: string | null;
}

export interface WorkerScanFallbackPanelProps {
  assignmentId?: string;
  coarseZones?: CoarseZoneOption[];
  requests?: WorkerScanFallbackRequestRecord[];
  loading?: boolean;
  submitting?: boolean;
  networkStatus?: OfflineNetworkStatus;
  httpError?: OfflineApiError | null;
  onSubmitFallback?: (input: WorkerScanFallbackSubmitInput) => void;
  onRefresh?: () => void;
  onReauthenticate?: () => void;
}

const REASON_LABELS: Record<FallbackReasonCode, string> = {
  BASEMENT_OUTAGE_OVER_15M: `Basement outage >${QR_TOKEN_MAX_AGE_MINUTES} minutes (QR expired)`,
  CAMERA_UNAVAILABLE: 'Device camera / scanner unavailable',
  LOW_LIGHT_UNREADABLE: 'Low-light gate / damaged placard unreadable',
};

const REQUEST_STATUS_BADGE: Record<FallbackRequestStatus, { tone: StatusPillTone; label: string }> = {
  PENDING_CAPTAIN_REVIEW: { tone: 'brass', label: 'Awaiting Captain Verification' },
  CAPTAIN_VERIFIED: { tone: 'success', label: 'Captain Verified' },
  REJECTED: { tone: 'danger', label: 'Rejected — Contact Help Desk' },
};

const COARSE_ZONE_CODE_RE = /^[A-Z0-9_-]{2,24}$/;

/**
 * Worker Manual Help-Desk Fallback (`worker.scan.fallback`):
 * Captures supervised captain verification requests when QR expires past 15m or
 * camera/lighting fails — strictly coarse zone only, zero raw GPS/PII, honest pending states.
 */
export function WorkerScanFallbackPanel({
  assignmentId = '',
  coarseZones = [],
  requests = [],
  loading = false,
  submitting = false,
  networkStatus = 'ONLINE',
  httpError = null,
  onSubmitFallback,
  onRefresh,
  onReauthenticate,
}: WorkerScanFallbackPanelProps) {
  const titleId = useId();
  const purposeId = useId();
  const reasonId = useId();
  const zoneId = useId();
  const noteId = useId();

  const [purpose, setPurpose] = useState<'CHECK_IN' | 'CHECK_OUT'>('CHECK_IN');
  const [reasonCode, setReasonCode] = useState<FallbackReasonCode>('BASEMENT_OUTAGE_OVER_15M');
  const [selectedZoneCode, setSelectedZoneCode] = useState('');
  const [note, setNote] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const effectiveZoneCode =
    selectedZoneCode || (coarseZones.length > 0 ? coarseZones[0].zoneCode : '');

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!assignmentId.trim()) {
      setValidationError('Active assignment ID is required to submit supervised fallback.');
      return;
    }
    const normalizedZone = effectiveZoneCode.trim().toUpperCase();
    if (!COARSE_ZONE_CODE_RE.test(normalizedZone) || containsForbiddenPiiOrGps(normalizedZone)) {
      setValidationError(
        'Select or enter a valid coarse zone code (2–24 alphanumeric/hyphen characters, zero GPS coordinates).'
      );
      return;
    }
    const trimmedNote = note.trim();
    if (trimmedNote.length < 4) {
      setValidationError('Enter a brief location observation for the gate captain (min 4 characters).');
      return;
    }
    if (containsForbiddenPiiOrGps(trimmedNote)) {
      setValidationError(
        'Do not enter phone numbers, Aadhaar/PAN, email, OTPs, or GPS coordinates in the note.'
      );
      return;
    }

    setValidationError(null);
    onSubmitFallback?.({
      assignmentId: assignmentId.trim(),
      purpose,
      reasonCode,
      zoneCode: normalizedZone,
      note: trimmedNote,
    });
    setNote('');
  }

  return (
    <section
      aria-labelledby={titleId}
      data-testid="worker-scan-fallback-panel"
      data-destination={GM25_OFFLINE_DESTINATIONS.workerFallback}
      className="space-y-4 text-[var(--ao-ink)]"
    >
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldAlert className="h-5 w-5 shrink-0 text-[var(--ao-brass)]" aria-hidden="true" />
              <h2 id={titleId} className="text-lg font-bold text-[var(--ao-ink)]">
                Manual Help-Desk &amp; Captain Verification
              </h2>
              <ZeroFeeTrustShield compact />
            </div>
            <p className="text-xs text-[var(--ao-ink-soft)]">
              Use supervised fallback if basement signal loss exceeds {QR_TOKEN_MAX_AGE_MINUTES} minutes or QR scanning cannot read the placard. Coarse zone code only — zero GPS location tracking.
            </p>
          </div>
          {onRefresh && (
            <Button
              type="button"
              variant="secondary"
              loading={loading}
              onClick={onRefresh}
              leftIcon={<RefreshCw className="h-4 w-4" />}
              data-testid="worker-fallback-refresh-btn"
              className="shrink-0 whitespace-nowrap"
            >
              Refresh Status
            </Button>
          )}
        </div>

        <OfflineStateNotice
          httpError={httpError}
          networkStatus={networkStatus}
          onRetry={onRefresh}
          onReauthenticate={onReauthenticate}
          retrying={loading}
          testIdPrefix="worker-fallback"
        />

        {onSubmitFallback && (
          <form onSubmit={handleSubmit} className="space-y-3 pt-1" data-testid="worker-fallback-form">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label htmlFor={purposeId} className="block text-xs font-semibold text-[var(--ao-ink)]">
                  Scan Type
                </label>
                <select
                  id={purposeId}
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value as 'CHECK_IN' | 'CHECK_OUT')}
                  className="ao-focus w-full min-h-11 px-3 py-2 text-sm rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                >
                  <option value="CHECK_IN">Shift Check-In</option>
                  <option value="CHECK_OUT">Shift Check-Out</option>
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor={reasonId} className="block text-xs font-semibold text-[var(--ao-ink)]">
                  Fallback Reason
                </label>
                <select
                  id={reasonId}
                  value={reasonCode}
                  onChange={(e) => setReasonCode(e.target.value as FallbackReasonCode)}
                  className="ao-focus w-full min-h-11 px-3 py-2 text-sm rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                >
                  {(Object.keys(REASON_LABELS) as FallbackReasonCode[]).map((code) => (
                    <option key={code} value={code}>
                      {REASON_LABELS[code]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor={zoneId} className="block text-xs font-semibold text-[var(--ao-ink)]">
                  Coarse Venue Zone
                </label>
                {coarseZones.length > 0 ? (
                  <select
                    id={zoneId}
                    value={effectiveZoneCode}
                    onChange={(e) => setSelectedZoneCode(e.target.value)}
                    className="ao-focus w-full min-h-11 px-3 py-2 text-sm rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  >
                    {coarseZones.map((zone) => (
                      <option key={zone.zoneCode} value={zone.zoneCode}>
                        {zone.zoneLabel} ({zone.zoneCode})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={zoneId}
                    type="text"
                    value={selectedZoneCode}
                    onChange={(e) => setSelectedZoneCode(e.target.value)}
                    maxLength={24}
                    placeholder="e.g., BASEMENT_B2"
                    className="ao-focus w-full min-h-11 px-3 py-2 text-sm rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  />
                )}
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor={noteId} className="block text-xs font-semibold text-[var(--ao-ink)]">
                Zone Observation for Gate Captain (zero PII / phone / GPS)
              </label>
              <input
                id={noteId}
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={140}
                placeholder="e.g., Reported at Basement Service Dock B2 steward desk"
                data-testid="worker-fallback-note-input"
                className="ao-focus w-full min-h-11 px-3 py-2 text-sm rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
              />
            </div>

            {validationError && (
              <p
                role="alert"
                data-testid="worker-fallback-validation-error"
                className="text-xs font-medium text-[var(--ao-danger-fg)]"
              >
                {validationError}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="submit"
                variant="primary"
                loading={submitting}
                disabled={networkStatus === 'OFFLINE'}
                leftIcon={<Send className="h-4 w-4" />}
                data-testid="worker-fallback-submit-btn"
              >
                Submit Captain Fallback Request
              </Button>
              {networkStatus === 'OFFLINE' && (
                <span className="text-xs text-[var(--ao-warn-fg)]">
                  Reconnect to submit supervisor verification request.
                </span>
              )}
            </div>
          </form>
        )}
      </SurfaceCard>

      {httpError || networkStatus === 'OFFLINE' ? (
        <SurfaceCard elevation={0} tone="soft" padding="md">
          <p role="status" className="text-sm text-[var(--ao-ink-soft)]">Data unavailable.</p>
        </SurfaceCard>
      ) : loading && requests.length === 0 ? (
        <SurfaceCard elevation={0} tone="soft" padding="md">
          <p className="text-sm text-[var(--ao-ink-soft)]">Loading manual verification requests…</p>
        </SurfaceCard>
      ) : requests.length === 0 ? (
        <SurfaceCard elevation={0} tone="soft" padding="md" data-testid="worker-fallback-empty">
          <p className="text-sm font-medium text-[var(--ao-ink)]">No manual fallback requests submitted.</p>
          <p className="text-xs text-[var(--ao-muted)] mt-1">
            Requests stay pending until an authorized gate captain or venue supervisor records confirmation on the server.
          </p>
        </SurfaceCard>
      ) : (
        <ul className="space-y-3" aria-label="Submitted fallback verification requests">
          {requests.map((req) => {
            const badge = REQUEST_STATUS_BADGE[req.status];
            return (
              <li key={req.fallbackId}>
                <SurfaceCard elevation={1} padding="md" className="space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <StatusPill
                        tone="petrol"
                        label={req.purpose === 'CHECK_IN' ? 'Check-In' : 'Check-Out'}
                        showDot={false}
                      />
                      <StatusPill tone="neutral" label={`Zone ${req.zoneCode}`} mono showDot={false} />
                      <span className="text-xs font-medium text-[var(--ao-ink-soft)]">
                        {REASON_LABELS[req.reasonCode]}
                      </span>
                    </div>
                    <StatusPill tone={badge.tone} label={badge.label} />
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--ao-ink-soft)]">
                    <span>
                      <span className="text-[var(--ao-muted)]">Assignment: </span>
                      <span className="ao-tabular font-semibold text-[var(--ao-ink)]">
                        {req.assignmentId}
                      </span>
                    </span>
                    <span>
                      <span className="text-[var(--ao-muted)]">Submitted: </span>
                      <span className="ao-tabular font-medium text-[var(--ao-ink)]">
                        {formatServerTimestampOrUnavailable(req.serverRecordedAt, 'Pending server timestamp')}
                      </span>
                    </span>
                    <span>
                      <span className="text-[var(--ao-muted)]">Captain Review: </span>
                      <span className="ao-tabular font-medium text-[var(--ao-ink)]">
                        {formatServerTimestampOrUnavailable(req.serverDecidedAt, 'Awaiting review')}
                      </span>
                    </span>
                    {req.supervisorMaskedAlias && (
                      <span>
                        <span className="text-[var(--ao-muted)]">Supervisor: </span>
                        <span className="font-medium text-[var(--ao-ink)]">
                          {req.supervisorMaskedAlias}
                        </span>
                      </span>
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
