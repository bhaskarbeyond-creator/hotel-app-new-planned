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
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 sm:p-6 space-y-5">
        <header className="space-y-1.5 border-b border-[#E2E8F0] pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              id="my-shift-panel-title"
              className="text-lg font-semibold text-[#0F172A] flex items-center gap-2"
            >
              <Clock className="h-5 w-5 text-[#1D4ED8] shrink-0" aria-hidden="true" />
              <span>{t('myShift.title')}</span>
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="myshift-mode-badge"
                className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
                  mode === 'LIVE' && !isDemoShift
                    ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#14532D]'
                    : 'bg-[#FFFBEB] border-[#FDE68A] text-[#78350F]'
                }`}
              >
                {badgeText}
              </span>
              <span className="text-xs font-mono text-[#14532D] tabular-nums">
                W-10 · {shiftCode}
              </span>
            </div>
          </div>
          <p className="text-xs text-[#475569]">
            {t('myShift.subtitle')} · {t('myShift.zeroFeeNote')}
          </p>
        </header>

        {(mode === 'OFFLINE' || isDemoShift) && (
          <div
            role="note"
            className="flex items-start gap-2.5 px-3.5 py-3 bg-[#EFF6FF] border border-[#BFDBFE] rounded-md text-xs text-[#1E3A8A]"
          >
            <Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{t('myShift.previewNotice')}</span>
          </div>
        )}

        <dl className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-md text-sm">
          <div className="p-3.5 flex flex-col gap-0.5">
            <dt className="text-xs font-medium text-[#475569]">{t('myShift.roleLabel')}</dt>
            <dd className="font-semibold text-[#0F172A]">{roleTitle}</dd>
          </div>
          <div className="p-3.5 flex flex-col gap-0.5">
            <dt className="text-xs font-medium text-[#475569] flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-[#64748B] shrink-0" aria-hidden="true" />
              <span>{t('myShift.venueLabel')}</span>
            </dt>
            <dd className="text-[#0F172A]">{venueName}</dd>
          </div>
          <div className="p-3.5 flex flex-col gap-0.5">
            <dt className="text-xs font-medium text-[#475569] flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-[#64748B] shrink-0" aria-hidden="true" />
              <span>{t('myShift.reportingTimeLabel')}</span>
            </dt>
            <dd className="text-[#0F172A] tabular-nums">{reportingTime}</dd>
          </div>
          <div className="p-3.5 flex flex-col gap-0.5">
            <dt className="text-xs font-medium text-[#475569] flex items-center gap-1.5">
              <PhoneCall className="h-3.5 w-3.5 text-[#64748B] shrink-0" aria-hidden="true" />
              <span>{t('myShift.supervisorLabel')}</span>
            </dt>
            <dd className="font-mono text-xs text-[#0F172A]">
              {supervisorContact ?? t('myShift.supervisorPlaceholder')}
            </dd>
          </div>
          <div className="p-3.5 flex flex-col gap-0.5">
            <dt className="text-xs font-medium text-[#475569] flex items-center gap-1.5">
              <Shirt className="h-3.5 w-3.5 text-[#64748B] shrink-0" aria-hidden="true" />
              <span>{t('myShift.dressCodeLabel')}</span>
            </dt>
            <dd className="text-xs text-[#0F172A]">{dressCode}</dd>
          </div>
        </dl>

        <div className="space-y-2.5">
          <h3 className="text-sm font-semibold text-[#0F172A]">{t('myShift.actionsHeading')}</h3>
          {isDemoShift && (
            <p
              role="note"
              data-testid="myshift-demo-disabled-note"
              className="px-3 py-2 bg-[#FFFBEB] border border-[#FDE68A] rounded-md text-xs text-[#78350F]"
            >
              Demo shift preview — sign in with an assigned shift to send live alerts
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={busy || isDemoShift}
              data-testid="myshift-late-15"
              onClick={() => void handleAlertClick('LATE_15')}
              className="min-h-11 px-4 py-2.5 text-sm font-medium text-[#78350F] bg-[#FFFBEB] border border-[#FCD34D] rounded-md hover:bg-[#FEF3C7] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D97706]"
            >
              {t('myShift.late15Btn')}
            </button>
            <button
              type="button"
              disabled={busy || isDemoShift}
              data-testid="myshift-late-30"
              onClick={() => void handleAlertClick('LATE_30')}
              className="min-h-11 px-4 py-2.5 text-sm font-medium text-[#78350F] bg-[#FFFBEB] border border-[#FCD34D] rounded-md hover:bg-[#FEF3C7] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D97706]"
            >
              {t('myShift.late30Btn')}
            </button>
          </div>
          <button
            type="button"
            disabled={busy || isDemoShift}
            data-testid="myshift-sos-swap"
            onClick={() => void handleAlertClick('SOS_SWAP')}
            className="w-full min-h-11 px-4 py-2.5 text-sm font-medium text-[#7F1D1D] bg-[#FEF2F2] border border-[#FCA5A5] rounded-md hover:bg-[#FEE2E2] disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B91C1C]"
          >
            {t('myShift.sosSwapBtn')}
          </button>
          <p className="text-xs text-[#475569]">{t('myShift.realEmergencyNote')}</p>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="px-3.5 py-2.5 bg-[#FEF2F2] border border-[#FECACA] rounded-md text-xs text-[#7F1D1D]"
          >
            {errorMsg}
          </div>
        )}

        {confirmationText && (
          <div
            role="status"
            data-testid="myshift-confirmation"
            className={`p-3.5 border rounded-md space-y-2 text-xs ${
              selectedAlert === 'SOS_SWAP'
                ? 'bg-[#FEF2F2] border-[#FECACA] text-[#7F1D1D]'
                : 'bg-[#F0FDF4] border-[#BBF7D0] text-[#14532D]'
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
                <p className="font-mono text-[11px]">
                  {persistedAlertId
                    ? `Saved to PostgreSQL (ref: ${persistedAlertId.slice(0, 8)}).`
                    : isDemoShift
                      ? 'PREVIEW ONLY — demo shift cannot persist to PG16'
                      : OFFLINE_BADGE_LABEL}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedAlert(null);
                setPersistedAlertId(null);
                setErrorMsg(null);
              }}
              className="min-h-11 px-3 py-1.5 text-xs font-medium bg-white border border-[#CBD5E1] text-[#0F172A] rounded-md hover:bg-[#F8FAFC]"
            >
              {t('myShift.resetBtn')}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

export default WorkerMyShiftPanel;
