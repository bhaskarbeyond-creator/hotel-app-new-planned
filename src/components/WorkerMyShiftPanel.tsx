/**
 * W-10 — Worker My Shift & 1-Tap Running Late / SOS Swap (EN / తె / हि)
 * Mobile-first shift card with min-h-11 (44px) 1-tap delay and swap alert controls.
 * Live-first PG16 via `/api/v1/pilot-ops/shift-alerts` with honest offline preview fallback.
 */
import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Info, MapPin, PhoneCall, Shirt } from 'lucide-react';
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
}

export function WorkerMyShiftPanel({
  shiftCode = 'BK-2601',
  roleTitle = 'Banquet Server',
  venueName = 'Grand Palace Convention, Gate 2',
  reportingTime = '17:40 IST (Shift 18:00–00:00)',
  supervisorContact,
  dressCode = 'Black trousers, white shirt, clean black shoes',
  authToken,
}: WorkerMyShiftProps) {
  const { t } = useI18n();
  const [selectedAlert, setSelectedAlert] = useState<WorkerShiftAlertKind | null>(null);
  const [mode, setMode] = useState<PilotOpsMode>('OFFLINE');
  const [persistedAlertId, setPersistedAlertId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sessionGenRef = useRef(0);
  const isAuthoritativeShift = isAuthoritativeShiftId(shiftCode);
  const isDemoShift = !isAuthoritativeShift;

  useEffect(() => {
    // A51-10: Immediately clear prior-session state when authToken or shiftCode changes/clears
    sessionGenRef.current += 1;
    setSelectedAlert(null);
    setPersistedAlertId(null);
    setErrorMsg(null);
    setBusy(false);
    setMode('OFFLINE');
  }, [authToken, shiftCode]);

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

  const badgeText = isDemoShift
    ? 'PREVIEW ONLY — demo shift cannot persist to PG16'
    : mode === 'LIVE'
      ? LIVE_BADGE_LABEL
      : OFFLINE_BADGE_LABEL;

  return (
    <section
      data-testid="worker-my-shift-panel"
      aria-labelledby="my-shift-panel-title"
      className="space-y-4 max-w-lg mx-auto"
    >
      <SurfaceCard elevation={2} padding="md" className="space-y-5">
        <header className="space-y-2 border-b border-[var(--ao-border)] pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              id="my-shift-panel-title"
              className="text-lg font-semibold text-[var(--ao-ink)] flex items-center gap-2"
            >
              <Clock className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <span>{t('myShift.title')}</span>
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <span data-testid="myshift-mode-badge">
                <StatusPill
                  tone={mode === 'LIVE' && !isDemoShift ? 'success' : 'warn'}
                  label={badgeText}
                  mono
                  className="text-[11px] whitespace-normal"
                />
              </span>
              <span className="text-xs ao-tabular text-[var(--ao-success-fg)] tabular-nums">
                W-10 · {shiftCode}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[var(--ao-ink-soft)]">
              {t('myShift.subtitle')} · {t('myShift.zeroFeeNote')}
            </p>
            <ZeroFeeTrustShield compact label="₹0 Worker Fee · Zero Wallet" />
          </div>
        </header>

        {(mode === 'OFFLINE' || isDemoShift) && (
          <div
            role="note"
            className="flex items-start gap-2.5 px-3.5 py-3 bg-[var(--ao-petrol-tint)] border border-[var(--ao-petrol-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-petrol)]"
          >
            <Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{t('myShift.previewNotice')}</span>
          </div>
        )}

        <dl className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] bg-[var(--ao-tonal-soft)] text-sm">
          <div className="p-3.5 flex flex-col gap-0.5">
            <dt className="text-xs font-medium text-[var(--ao-muted)]">{t('myShift.roleLabel')}</dt>
            <dd className="font-semibold text-[var(--ao-ink)]">{roleTitle}</dd>
          </div>
          <div className="p-3.5 flex flex-col gap-0.5">
            <dt className="text-xs font-medium text-[var(--ao-muted)] flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <span>{t('myShift.venueLabel')}</span>
            </dt>
            <dd className="text-[var(--ao-ink)]">{venueName}</dd>
          </div>
          <div className="p-3.5 flex flex-col gap-0.5">
            <dt className="text-xs font-medium text-[var(--ao-muted)] flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <span>{t('myShift.reportingTimeLabel')}</span>
            </dt>
            <dd className="text-[var(--ao-ink)] tabular-nums">{reportingTime}</dd>
          </div>
          <div className="p-3.5 flex flex-col gap-0.5">
            <dt className="text-xs font-medium text-[var(--ao-muted)] flex items-center gap-1.5">
              <PhoneCall className="h-3.5 w-3.5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <span>{t('myShift.supervisorLabel')}</span>
            </dt>
            <dd className="ao-tabular text-xs text-[var(--ao-ink)]">
              {supervisorContact ?? t('myShift.supervisorPlaceholder')}
            </dd>
          </div>
          <div className="p-3.5 flex flex-col gap-0.5">
            <dt className="text-xs font-medium text-[var(--ao-muted)] flex items-center gap-1.5">
              <Shirt className="h-3.5 w-3.5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <span>{t('myShift.dressCodeLabel')}</span>
            </dt>
            <dd className="text-xs text-[var(--ao-ink)]">{dressCode}</dd>
          </div>
        </dl>

        <div className="space-y-2.5">
          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{t('myShift.actionsHeading')}</h3>
          {isDemoShift && (
            <p
              role="note"
              data-testid="myshift-demo-disabled-note"
              className="px-3 py-2 bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-warn-fg)]"
            >
              Demo shift preview — sign in with an assigned shift to send live alerts
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Button
              variant="accent"
              disabled={busy || isDemoShift}
              data-testid="myshift-late-15"
              onClick={() => void handleAlertClick('LATE_15')}
              className="text-sm whitespace-nowrap"
            >
              {t('myShift.late15Btn')}
            </Button>
            <Button
              variant="accent"
              disabled={busy || isDemoShift}
              data-testid="myshift-late-30"
              onClick={() => void handleAlertClick('LATE_30')}
              className="text-sm whitespace-nowrap"
            >
              {t('myShift.late30Btn')}
            </Button>
          </div>
          <Button
            variant="danger"
            fullWidth
            disabled={busy || isDemoShift}
            data-testid="myshift-sos-swap"
            onClick={() => void handleAlertClick('SOS_SWAP')}
            className="text-sm"
          >
            {t('myShift.sosSwapBtn')}
          </Button>
          <p className="text-xs text-[var(--ao-muted)]">{t('myShift.realEmergencyNote')}</p>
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
                    ? `Saved to PostgreSQL (ref: ${persistedAlertId.slice(0, 8)}).`
                    : isDemoShift
                      ? 'PREVIEW ONLY — demo shift cannot persist to PG16'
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
      </SurfaceCard>
    </section>
  );
}

export default WorkerMyShiftPanel;
