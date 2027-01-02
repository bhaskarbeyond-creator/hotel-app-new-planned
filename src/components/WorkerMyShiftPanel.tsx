/**
 * Worker My Shift & 1-Tap Running Late / SOS Swap (EN / తె / हि)
 * Thumb-first Shift Home Hero with >=48px Scan QR CTA, 2-up quick actions,
 * inline confirmation drawers, and honest offline/demo guards.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Info,
  MapPin,
  PhoneCall,
  QrCode,
  Shirt,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';
import {
  LIVE_BADGE_LABEL,
  OFFLINE_BADGE_LABEL,
  createShiftAlert,
  isAuthoritativeShiftId,
  type PilotOpsMode,
} from '../domain/pilotOpsClient';
import { Button, StatusPill, SurfaceCard, ZeroFeeTrustShield } from '../ui';

export type WorkerShiftAlertKind = 'LATE_15' | 'LATE_30' | 'SOS_SWAP';

export interface WorkerMyShiftProps {
  shiftCode?: string;
  roleTitle?: string;
  venueName?: string;
  reportingTime?: string;
  supervisorContact?: string;
  dressCode?: string;
  authToken?: string | null;
  onScanQrClick?: () => void;
  basePayPaise?: number;
  boosterPayPaise?: number;
  online?: boolean;
  pendingOfflineCount?: number;
  hasActiveAssignment?: boolean;
  unavailableAssignmentLabel?: string;
}

function formatInrWhole(paise: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Math.round(paise) / 100);
}

export function WorkerMyShiftPanel({
  shiftCode = 'BK-2601',
  roleTitle = 'Banquet Server',
  venueName = 'Grand Palace Convention, Gate 2',
  reportingTime = '17:40 IST (Shift 18:00–00:00)',
  supervisorContact,
  dressCode = 'Black trousers, white shirt, clean black shoes',
  authToken,
  onScanQrClick,
  basePayPaise,
  boosterPayPaise,
  online = true,
  pendingOfflineCount = 0,
  hasActiveAssignment,
  unavailableAssignmentLabel,
}: WorkerMyShiftProps) {
  const { t } = useI18n();
  const [selectedAlert, setSelectedAlert] = useState<WorkerShiftAlertKind | null>(null);
  const [openDrawer, setOpenDrawer] = useState<'LATE' | 'SOS' | null>(null);
  const [mode, setMode] = useState<PilotOpsMode>('OFFLINE');
  const [persistedAlertId, setPersistedAlertId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sessionGenRef = useRef(0);
  const lateToggleRef = useRef<HTMLButtonElement | null>(null);
  const sosToggleRef = useRef<HTMLButtonElement | null>(null);
  const isAuthoritativeShift = isAuthoritativeShiftId(shiftCode);
  const noAssignedShift = hasActiveAssignment === false;
  const assignmentMessage = unavailableAssignmentLabel ?? t('myShift.noActiveShift');
  const isDemoShift = !isAuthoritativeShift || noAssignedShift;

  useEffect(() => {
    // A51-10: Immediately clear prior-session state when authToken or shiftCode changes/clears
    sessionGenRef.current += 1;
    setSelectedAlert(null);
    setOpenDrawer(null);
    setPersistedAlertId(null);
    setErrorMsg(null);
    setBusy(false);
    setMode('OFFLINE');
  }, [authToken, shiftCode]);

  useEffect(() => {
    if (!openDrawer) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        const prev = openDrawer;
        setOpenDrawer(null);
        requestAnimationFrame(() => {
          (prev === 'LATE' ? lateToggleRef.current : sosToggleRef.current)?.focus();
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openDrawer]);

  const handleAlertClick = async (kind: WorkerShiftAlertKind) => {
    const gen = sessionGenRef.current;
    setSelectedAlert(kind);
    setPersistedAlertId(null);
    setErrorMsg(null);
    // A511-01: Demo / non-authoritative shifts NEVER write to PG16 even when authenticated
    if (!authToken || !isAuthoritativeShift) {
      setMode('OFFLINE');
      return;
    }
    setBusy(true);
    try {
      const payload =
        kind === 'LATE_15'
          ? { shiftRef: shiftCode, alertType: 'RUNNING_LATE' as const, etaMinutes: 15 }
          : kind === 'LATE_30'
            ? { shiftRef: shiftCode, alertType: 'RUNNING_LATE' as const, etaMinutes: 30 }
            : { shiftRef: shiftCode, alertType: 'SOS_STANDBY' as const, etaMinutes: null };
      const res = await createShiftAlert(payload, authToken);
      if (sessionGenRef.current !== gen) return;
      if (!res.ok) {
        if (res.mode === 'OFFLINE') {
          setMode('OFFLINE');
        } else {
          setErrorMsg(res.error);
        }
        return;
      }
      setMode('LIVE');
      setPersistedAlertId(res.data.id);
    } finally {
      if (sessionGenRef.current === gen) setBusy(false);
    }
  };

  const confirmationText =
    selectedAlert === 'LATE_15'
      ? t('myShift.confirmLate15')
      : selectedAlert === 'LATE_30'
        ? t('myShift.confirmLate30')
        : selectedAlert === 'SOS_SWAP'
          ? t('myShift.confirmSosSwap')
          : null;

  const badgeText = noAssignedShift
    ? assignmentMessage
    : isDemoShift
      ? t('myShift.previewOnlyDemo')
      : mode === 'LIVE'
        ? LIVE_BADGE_LABEL
        : OFFLINE_BADGE_LABEL;

  const isSynced = online && pendingOfflineCount === 0 && mode === 'LIVE' && !isDemoShift && !noAssignedShift;
  const syncStatusLabel = !online
    ? pendingOfflineCount > 0
      ? `${t('myShift.offlineSaved')} (${pendingOfflineCount})`
      : t('myShift.offlineSaved')
    : pendingOfflineCount > 0
      ? `${pendingOfflineCount} ${t('myShift.pendingSyncCount')}`
      : isSynced
        ? t('myShift.syncedStatus')
        : t('myShift.notSyncedPreview');

  const closeInlineDrawer = (kind: 'LATE' | 'SOS') => {
    setOpenDrawer(null);
    requestAnimationFrame(() => {
      (kind === 'LATE' ? lateToggleRef.current : sosToggleRef.current)?.focus();
    });
  };

  return (
    <section
      data-testid="worker-my-shift-panel"
      aria-labelledby="my-shift-panel-title"
      className="space-y-4 max-w-lg mx-auto"
    >
      <SurfaceCard elevation={2} padding="none" className="overflow-hidden">
        {/* Shift Home Hero — deep petrol hospitality header */}
        <header className="bg-[var(--ao-petrol)] text-[var(--ao-inverse)] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-[var(--ao-petrol-dark)] text-[var(--ao-inverse)] text-xs font-semibold">
              {roleTitle}
            </span>
            <span
              data-testid="myshift-sync-status"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--ao-petrol-dark)] text-[var(--ao-inverse)] text-[11px] font-medium whitespace-normal max-w-full"
            >
              {isSynced ? (
                <Wifi className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span className="min-w-0">{syncStatusLabel}</span>
            </span>
          </div>

          <div className="space-y-1.5">
            <p className="text-[11px] uppercase tracking-wider text-[var(--ao-inverse)] tabular-nums">
              {t('myShift.title')} · {shiftCode}
            </p>
            <h2
              id="my-shift-panel-title"
              className="font-display text-2xl font-semibold tracking-tight"
            >
              {venueName}
            </h2>
            <p className="flex items-center gap-1.5 text-sm text-[var(--ao-inverse)] tabular-nums">
              <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{reportingTime}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <ZeroFeeTrustShield compact label={t('myShift.zeroFeeDbtGuarantee')} />
          </div>

          {/* Guaranteed base pay vs optional conditional booster */}
          {!noAssignedShift && <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-0.5 min-w-0 rounded-[var(--ao-radius-md)] bg-[var(--ao-petrol-dark)] p-3">
              <p className="text-[11px] text-[var(--ao-inverse)]">{t('myShift.guaranteedBasePay')}</p>
              <p className="font-display text-lg font-semibold tabular-nums">
                {typeof basePayPaise === 'number' && basePayPaise > 0
                  ? formatInrWhole(basePayPaise)
                  : t('myShift.perRoster')}
              </p>
              <p className="text-[11px] text-[var(--ao-inverse)]">{t('myShift.waitingBankPayout')}</p>
            </div>
            <div className="space-y-0.5 min-w-0 rounded-[var(--ao-radius-md)] bg-[var(--ao-petrol-dark)] p-3">
              <p className="text-[11px] text-[var(--ao-inverse)]">{t('myShift.optionalBooster')}</p>
              <p className="font-display text-lg font-semibold tabular-nums">
                {typeof boosterPayPaise === 'number' && boosterPayPaise > 0
                  ? `+${formatInrWhole(boosterPayPaise)}`
                  : t('myShift.conditional')}
              </p>
              <p className="text-[11px] text-[var(--ao-inverse)]">{t('myShift.ifAwarded')}</p>
            </div>
          </div>}

          {onScanQrClick && !noAssignedShift ? (
            <button
              type="button"
              onClick={onScanQrClick}
              data-testid="myshift-scan-qr-cta"
              className="ao-focus w-full min-h-16 px-4 py-4 rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-petrol)] hover:bg-[var(--ao-hover-tint)] font-semibold text-base inline-flex items-center justify-center gap-2 text-center transition-colors"
            >
              <QrCode className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span className="min-w-0">{t('myShift.scanCheckInQrBtn')}</span>
            </button>
          ) : (
            <div
              role="note"
              data-testid="myshift-no-assignment-qr"
              className="w-full min-h-16 px-4 py-3 rounded-[var(--ao-radius-md)] bg-[var(--ao-petrol-dark)] text-[var(--ao-inverse)] text-xs flex items-center justify-center gap-2 text-center"
            >
              <QrCode className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span className="min-w-0">{assignmentMessage}</span>
            </div>
          )}
        </header>

        <div className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span data-testid="myshift-mode-badge">
              <StatusPill
                tone={mode === 'LIVE' && !isDemoShift ? 'success' : 'warn'}
                label={badgeText}
                mono
                className="text-[11px] whitespace-normal"
              />
            </span>
          </div>

          {(mode === 'OFFLINE' || isDemoShift) && (
            <div
              role="note"
              className="flex items-start gap-2.5 px-3.5 py-2.5 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-ink-soft)]"
            >
              <Info className="h-4 w-4 shrink-0 mt-0.5 text-[var(--ao-petrol)]" aria-hidden="true" />
              <div className="space-y-0.5">
                <p>{t('myShift.previewNotice')}</p>
                <p className="font-medium text-[var(--ao-ink)]">{t('myShift.zeroFeeNote')}</p>
              </div>
            </div>
          )}

          {/* Thumb-zone Quick Actions: 48px+ Running Late & full-width 64px Emergency SOS (reuses compiled min-h-11 py-3.5 / min-h-16 for CSS budget) */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[var(--ao-muted)] uppercase tracking-wider">
              {t('myShift.actionsHeading')}
            </h3>
            <div className="space-y-2.5">
              <button
                ref={lateToggleRef}
                type="button"
                aria-expanded={openDrawer === 'LATE'}
                aria-controls="myshift-late-drawer"
                data-testid="myshift-toggle-late"
                onClick={() => setOpenDrawer((prev) => (prev === 'LATE' ? null : 'LATE'))}
                className="ao-focus w-full min-h-11 min-w-0 px-4 py-3.5 rounded-[var(--ao-radius-md)] bg-[var(--ao-brass-tint)] border border-[var(--ao-brass-border)] text-[var(--ao-brass)] hover:bg-[var(--ao-tonal)] font-semibold text-sm inline-flex items-center justify-between gap-2 text-left transition-colors"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <Clock className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0">{t('myShift.runningLateBtn')}</span>
                </span>
                {openDrawer === 'LATE' ? (
                  <ChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
              </button>
              <button
                ref={sosToggleRef}
                type="button"
                aria-expanded={openDrawer === 'SOS'}
                aria-controls="myshift-sos-drawer"
                data-testid="myshift-toggle-sos"
                onClick={() => setOpenDrawer((prev) => (prev === 'SOS' ? null : 'SOS'))}
                className="ao-focus w-full min-h-16 min-w-0 px-4 py-4 rounded-[var(--ao-radius-md)] bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] hover:opacity-95 font-semibold text-base inline-flex items-center justify-between gap-2 text-left transition-colors"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <AlertCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0">{t('myShift.emergencySosBtn')}</span>
                </span>
                {openDrawer === 'SOS' ? (
                  <ChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
              </button>
            </div>

            {isDemoShift && (
              <p
                role="note"
                data-testid="myshift-demo-disabled-note"
                className="px-3 py-2 bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-warn-fg)]"
              >
                {noAssignedShift
                  ? assignmentMessage
                  : t('myShift.demoShiftPreviewHint')}
              </p>
            )}

            {openDrawer === 'LATE' && (
              <div
                id="myshift-late-drawer"
                className="p-3.5 rounded-[var(--ao-radius-md)] bg-[var(--ao-brass-tint)] border border-[var(--ao-brass-border)] space-y-2.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
                  <p className="text-xs font-medium text-[var(--ao-brass)] min-w-0">
                    {t('myShift.lateDrawerHint')}
                  </p>
                  <button
                    type="button"
                    data-testid="myshift-late-close"
                    aria-label={t('myShift.closeBtn')}
                    onClick={() => closeInlineDrawer('LATE')}
                    className="ao-focus min-h-11 min-w-0 py-3.5 px-3 inline-flex items-center justify-center gap-1.5 text-sm font-semibold whitespace-normal text-[var(--ao-brass)] bg-[var(--ao-surface)] border border-[var(--ao-brass-border)] rounded-[var(--ao-radius-md)] hover:bg-[var(--ao-hover-tint)]"
                  >
                    <X className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0">{t('myShift.closeBtn')}</span>
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="accent"
                    disabled={busy || isDemoShift}
                    data-testid="myshift-late-15"
                    onClick={() => void handleAlertClick('LATE_15')}
                    className="flex-1 min-w-0 min-h-11 py-3.5 text-sm whitespace-normal"
                  >
                    {t('myShift.late15Btn')}
                  </Button>
                  <Button
                    variant="accent"
                    disabled={busy || isDemoShift}
                    data-testid="myshift-late-30"
                    onClick={() => void handleAlertClick('LATE_30')}
                    className="flex-1 min-w-0 min-h-11 py-3.5 text-sm whitespace-normal"
                  >
                    {t('myShift.late30Btn')}
                  </Button>
                </div>
              </div>
            )}

            {openDrawer === 'SOS' && (
              <div
                id="myshift-sos-drawer"
                className="p-3.5 rounded-[var(--ao-radius-md)] bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] space-y-2.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
                  <p className="text-xs font-medium text-[var(--ao-danger-fg)] min-w-0">
                    {t('myShift.realEmergencyNote')}
                  </p>
                  <button
                    type="button"
                    data-testid="myshift-sos-close"
                    aria-label={t('myShift.closeBtn')}
                    onClick={() => closeInlineDrawer('SOS')}
                    className="ao-focus min-h-11 min-w-0 py-3.5 px-3 inline-flex items-center justify-center gap-1.5 text-sm font-semibold whitespace-normal text-[var(--ao-danger-fg)] bg-[var(--ao-surface)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] hover:bg-[var(--ao-hover-tint)]"
                  >
                    <X className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0">{t('myShift.closeBtn')}</span>
                  </button>
                </div>
                <Button
                  variant="danger"
                  fullWidth
                  disabled={busy || isDemoShift}
                  data-testid="myshift-sos-swap"
                  onClick={() => void handleAlertClick('SOS_SWAP')}
                  className="min-h-16 py-4 text-sm whitespace-normal"
                >
                  {t('myShift.sosSwapBtn')}
                </Button>
              </div>
            )}
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="px-3.5 py-2.5 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-danger-fg)]"
            >
              {errorMsg}
            </div>
          )}

          {confirmationText && (
            <div
              role="status"
              data-testid="myshift-confirmation"
              className={`p-3.5 border rounded-[var(--ao-radius-md)] space-y-2 text-xs ${
                selectedAlert === 'SOS_SWAP'
                  ? 'bg-[var(--ao-danger-bg)] border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)]'
                  : 'bg-[var(--ao-success-bg)] border-[var(--ao-success-border)] text-[var(--ao-success-fg)]'
              }`}
            >
              <div className="flex items-start gap-2">
                {selectedAlert === 'SOS_SWAP' ? (
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div className="space-y-1">
                  <p>{confirmationText}</p>
                  <p className="ao-tabular text-[11px]">
                    {persistedAlertId
                      ? t('myShift.savedToPostgresRef').replace('{ref}', persistedAlertId.slice(0, 8))
                      : isDemoShift
                        ? t('myShift.previewOnlyDemo')
                        : OFFLINE_BADGE_LABEL}
                  </p>
                </div>
              </div>
              <Button
                variant="secondary"
                onClick={() => {
                  setSelectedAlert(null);
                  setPersistedAlertId(null);
                  setErrorMsg(null);
                }}
                className="text-xs"
              >
                {t('myShift.resetBtn')}
              </Button>
            </div>
          )}

          {/* Compact reporting info */}
          <dl className="divide-y divide-[var(--ao-border)] border-t border-[var(--ao-border)] pt-2 text-sm">
            <div className="py-2.5 flex items-start justify-between gap-3">
              <dt className="text-xs font-medium text-[var(--ao-muted)] flex items-center gap-1.5 shrink-0">
                <MapPin className="h-3.5 w-3.5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                <span>{t('myShift.venueLabel')}</span>
              </dt>
              <dd className="text-xs text-right text-[var(--ao-ink)] min-w-0">{venueName}</dd>
            </div>
            <div className="py-2.5 flex items-start justify-between gap-3">
              <dt className="text-xs font-medium text-[var(--ao-muted)] flex items-center gap-1.5 shrink-0">
                <PhoneCall className="h-3.5 w-3.5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                <span>{t('myShift.supervisorLabel')}</span>
              </dt>
              <dd className="ao-tabular text-xs text-right text-[var(--ao-ink)] min-w-0">
                {supervisorContact ?? t('myShift.supervisorPlaceholder')}
              </dd>
            </div>
            <div className="py-2.5 flex items-start justify-between gap-3">
              <dt className="text-xs font-medium text-[var(--ao-muted)] flex items-center gap-1.5 shrink-0">
                <Shirt className="h-3.5 w-3.5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                <span>{t('myShift.dressCodeLabel')}</span>
              </dt>
              <dd className="text-xs text-right text-[var(--ao-ink)] min-w-0">{dressCode}</dd>
            </div>
          </dl>
        </div>
      </SurfaceCard>
    </section>
  );
}

export default WorkerMyShiftPanel;
