/**
 * B13 — Buyer Supervisor Muster Mode (Preview / Live-Prop Ready)
 * Role-wise Committed vs Arrived vs Shortfall table with replacement ETA & timestamp.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, Users } from 'lucide-react';
import { useI18n } from '../i18n';
import {
  LIVE_BADGE_LABEL,
  OFFLINE_BADGE_LABEL,
  listShiftAlerts,
  listStandbyPool,
  updateShiftAlertStatus,
  type PilotOpsMode,
  type ShiftAlertRecord,
  type StandbyPoolRecord,
} from '../domain/pilotOpsClient';

export interface MusterRoleRow {
  roleCode: string;
  roleLabel: string;
  committed: number;
  arrived: number;
  replacementEta: string | null;
  updatedAt: string;
}

export interface BuyerMusterPanelProps {
  rows?: readonly MusterRoleRow[];
  isAuthenticated?: boolean;
  snapshotLabel?: string;
  authToken?: string | null;
}

const PREVIEW_MUSTER_ROWS: readonly MusterRoleRow[] = [
  {
    roleCode: 'BANQUET_CAPTAIN',
    roleLabel: 'Banquet Captain',
    committed: 2,
    arrived: 2,
    replacementEta: null,
    updatedAt: '17:58 IST',
  },
  {
    roleCode: 'BANQUET_SERVER',
    roleLabel: 'Banquet Server',
    committed: 12,
    arrived: 10,
    replacementEta: '18:25 IST (2 standby en route)',
    updatedAt: '18:02 IST',
  },
  {
    roleCode: 'BUFFET_RUNNER',
    roleLabel: 'Buffet Runner',
    committed: 8,
    arrived: 8,
    replacementEta: null,
    updatedAt: '18:00 IST',
  },
  {
    roleCode: 'BARTENDER',
    roleLabel: 'Bartender',
    committed: 4,
    arrived: 3,
    replacementEta: '18:40 IST (pending agency confirm)',
    updatedAt: '18:03 IST',
  },
];

/**
 * Computes muster totals by summing each role's deficit independently so surplus in
 * one role never masks a shortfall in another.
 */
export function computeMusterTotals(rows: readonly MusterRoleRow[]) {
  const committed = rows.reduce((sum, r) => sum + Math.max(0, r.committed), 0);
  const arrived = rows.reduce((sum, r) => sum + Math.max(0, r.arrived), 0);
  const shortfall = rows.reduce((sum, r) => sum + Math.max(0, r.committed - r.arrived), 0);
  return { committed, arrived, shortfall };
}

export function BuyerMusterPanel({
  rows,
  isAuthenticated = false,
  snapshotLabel = '2026-12-26 18:03 IST',
  authToken,
}: BuyerMusterPanelProps) {
  const { t } = useI18n();
  const [mode, setMode] = useState<PilotOpsMode>('OFFLINE');
  const [alerts, setAlerts] = useState<ShiftAlertRecord[]>([]);
  const [standby, setStandby] = useState<StandbyPoolRecord[]>([]);
  const [alertError, setAlertError] = useState<string | null>(null);
  const [standbyError, setStandbyError] = useState<string | null>(null);
  const [standbyRetrying, setStandbyRetrying] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const sessionGenRef = useRef(0);

  const activeRows = rows ?? PREVIEW_MUSTER_ROWS;
  const headcountsArePreview = !rows;
  const usingPreview = !isAuthenticated && headcountsArePreview;

  const totals = useMemo(() => computeMusterTotals(activeRows), [activeRows]);

  useEffect(() => {
    const gen = ++sessionGenRef.current;
    // A51-10: Immediately clear prior-session data when authToken changes/clears
    setAlerts([]);
    setStandby([]);
    setAlertError(null);
    setStandbyError(null);
    setStandbyRetrying(false);
    setUpdatingId(null);

    if (!authToken) {
      setMode('OFFLINE');
      return;
    }
    void (async () => {
      const [alertsRes, standbyRes] = await Promise.all([
        listShiftAlerts(authToken),
        listStandbyPool(authToken),
      ]);
      if (sessionGenRef.current !== gen) return;
      if (alertsRes.ok) {
        setAlerts(alertsRes.data);
        setAlertError(null);
      } else if (alertsRes.mode === 'ERROR') {
        setAlertError(alertsRes.error);
      }
      if (standbyRes.ok) {
        setStandby(standbyRes.data);
        setStandbyError(null);
      } else {
        setStandby([]);
        setStandbyError(standbyRes.error || 'Unable to load standby pool — retry');
      }
      if (alertsRes.ok || standbyRes.ok) {
        setMode('LIVE');
      } else {
        setMode('OFFLINE');
      }
    })();
  }, [authToken]);

  const handleRetryStandby = async () => {
    if (!authToken) return;
    const gen = sessionGenRef.current;
    setStandbyRetrying(true);
    setStandbyError(null);
    try {
      const standbyRes = await listStandbyPool(authToken);
      if (sessionGenRef.current !== gen) return;
      if (standbyRes.ok) {
        setStandby(standbyRes.data);
        setStandbyError(null);
        setMode('LIVE');
      } else {
        setStandby([]);
        setStandbyError(standbyRes.error || 'Unable to load standby pool — retry');
      }
    } finally {
      if (sessionGenRef.current === gen) setStandbyRetrying(false);
    }
  };

  const handleAlertTransition = async (id: string, status: 'ACKNOWLEDGED' | 'RESOLVED') => {
    if (!authToken) {
      setAlertError(OFFLINE_BADGE_LABEL);
      return;
    }
    const gen = sessionGenRef.current;
    setAlertError(null);
    setUpdatingId(id);
    try {
      const res = await updateShiftAlertStatus(id, { status }, authToken);
      if (sessionGenRef.current !== gen) return;
      if (!res.ok) {
        if (res.mode === 'OFFLINE') setMode('OFFLINE');
        setAlertError(res.error);
        return;
      }
      setMode('LIVE');
      setAlerts((prev) => prev.map((a) => (a.id === id ? res.data : a)));
    } finally {
      if (sessionGenRef.current === gen) setUpdatingId(null);
    }
  };

  const badgeLabel =
    mode === 'LIVE'
      ? headcountsArePreview
        ? 'LIVE ALERTS · Headcounts preview'
        : LIVE_BADGE_LABEL
      : OFFLINE_BADGE_LABEL;

  return (
    <section
      data-testid="buyer-muster-panel"
      aria-labelledby="muster-panel-title"
      className="space-y-4"
    >
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 sm:p-6 space-y-5">
        <header className="space-y-1.5 border-b border-[#E2E8F0] pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2
              id="muster-panel-title"
              className="text-lg font-semibold text-[#0F172A] flex items-center gap-2"
            >
              <Users className="h-5 w-5 text-[#1D4ED8] shrink-0" aria-hidden="true" />
              <span>{t('muster.title')}</span>
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="muster-mode-badge"
                className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
                  mode === 'LIVE' && !headcountsArePreview
                    ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#14532D]'
                    : 'bg-[#FFFBEB] border-[#FDE68A] text-[#78350F]'
                }`}
              >
                {badgeLabel}
              </span>
              <span className="text-xs font-mono text-[#475569] tabular-nums">
                B13 · {usingPreview ? t('muster.previewSource') : t('muster.liveSource')} · {t('muster.lastUpdatedLabel')}: {snapshotLabel}
              </span>
            </div>
          </div>
          <p className="text-sm text-[#475569]">{t('muster.subtitle')}</p>
        </header>

        {usingPreview && (
          <div
            role="note"
            className="flex items-start gap-2.5 px-4 py-3 bg-[#EFF6FF] border border-[#BFDBFE] rounded-md text-xs text-[#1E3A8A]"
          >
            <Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{t('muster.previewNotice')}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="p-3.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md">
            <div className="text-xs font-medium text-[#475569]">{t('muster.totalCommitted')}</div>
            <div
              data-testid="muster-total-committed"
              className="mt-1 text-2xl font-semibold text-[#0F172A] tabular-nums"
            >
              {totals.committed}
            </div>
          </div>
          <div className="p-3.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md">
            <div className="text-xs font-medium text-[#475569]">{t('muster.totalArrived')}</div>
            <div
              data-testid="muster-total-arrived"
              className="mt-1 text-2xl font-semibold text-[#0F172A] tabular-nums"
            >
              {totals.arrived}
            </div>
          </div>
          <div
            className={`p-3.5 border rounded-md ${
              totals.shortfall > 0
                ? 'bg-[#FEF2F2] border-[#FECACA]'
                : 'bg-[#F0FDF4] border-[#BBF7D0]'
            }`}
          >
            <div
              className={`text-xs font-medium ${
                totals.shortfall > 0 ? 'text-[#7F1D1D]' : 'text-[#14532D]'
              }`}
            >
              {t('muster.totalShortfall')}
            </div>
            <div
              data-testid="muster-total-shortfall"
              className={`mt-1 text-2xl font-semibold tabular-nums ${
                totals.shortfall > 0 ? 'text-[#7F1D1D]' : 'text-[#14532D]'
              }`}
            >
              {totals.shortfall}
            </div>
          </div>
        </div>

        {activeRows.length > 0 && (
          totals.shortfall > 0 ? (
            <div
              role="alert"
              data-testid="muster-shortfall-alert"
              className="flex items-start gap-2.5 px-4 py-3 bg-[#FFFBEB] border border-[#FDE68A] rounded-md text-xs text-[#78350F]"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <span className="font-semibold">{t('muster.alertHeading')}: </span>
                <span>{t('muster.alertBody')}</span>
              </div>
            </div>
          ) : (
            <div
              role="status"
              className="flex items-center gap-2 px-4 py-3 bg-[#F0FDF4] border border-[#BBF7D0] rounded-md text-xs text-[#14532D]"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('muster.allPresent')}</span>
            </div>
          )
        )}

        {activeRows.length === 0 ? (
          <div className="p-6 text-center text-sm text-[#475569] border border-dashed border-[#CBD5E1] rounded-md">
            {t('muster.emptyState')}
          </div>
        ) : (
          <div className="overflow-x-auto border border-[#E2E8F0] rounded-md">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-xs font-medium text-[#475569]">
                  <th scope="col" className="py-2.5 px-4 whitespace-nowrap">{t('muster.colRole')}</th>
                  <th scope="col" className="py-2.5 px-4 text-right whitespace-nowrap">{t('muster.colCommitted')}</th>
                  <th scope="col" className="py-2.5 px-4 text-right whitespace-nowrap">{t('muster.colArrived')}</th>
                  <th scope="col" className="py-2.5 px-4 text-right whitespace-nowrap">{t('muster.colShortfall')}</th>
                  <th scope="col" className="py-2.5 px-4 whitespace-nowrap">{t('muster.colEta')}</th>
                  <th scope="col" className="py-2.5 px-4 text-right whitespace-nowrap">{t('muster.colTimestamp')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {activeRows.map((row) => {
                  const shortfall = Math.max(0, row.committed - row.arrived);
                  return (
                    <tr key={row.roleCode} className="hover:bg-[#F8FAFC]">
                      <td className="py-3 px-4">
                        <div className="font-medium text-[#0F172A]">{row.roleLabel}</div>
                        <div className="text-[11px] font-mono text-[#64748B]">{row.roleCode}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-[#0F172A] tabular-nums">
                        {row.committed}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-[#0F172A] tabular-nums">
                        {row.arrived}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono text-xs font-semibold tabular-nums ${
                          shortfall > 0 ? 'text-[#7F1D1D]' : 'text-[#14532D]'
                        }`}
                      >
                        {shortfall}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#334155]">
                        {shortfall > 0 ? row.replacementEta ?? 'TBD' : t('muster.etaNotNeeded')}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-[#475569] tabular-nums whitespace-nowrap">
                        {row.updatedAt}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {mode === 'LIVE' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 border-t border-[#E2E8F0] pt-4">
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-[#0F172A]">Live Worker Shift Alerts</h3>
              {alertError ? (
                <div
                  role="alert"
                  data-testid="muster-alerts-error"
                  className="px-3 py-2.5 bg-[#FEF2F2] border border-[#FECACA] rounded-md text-xs text-[#7F1D1D]"
                >
                  {alertError}
                </div>
              ) : alerts.length === 0 ? (
                <p className="text-xs text-[#475569] border border-dashed border-[#CBD5E1] rounded-md p-3">
                  No open shift alerts recorded.
                </p>
              ) : (
                <ul className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-md text-xs">
                  {alerts.slice(0, 8).map((alert) => (
                    <li key={alert.id} className="p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-[#0F172A]">
                          {alert.shiftRef} · {alert.alertType}
                          {alert.etaMinutes !== null ? ` (+${alert.etaMinutes}m)` : ''}
                        </span>
                        <span className="font-mono text-[#475569]">{alert.status}</span>
                      </div>
                      {alert.status !== 'RESOLVED' && (
                        <div className="flex flex-wrap gap-2">
                          {alert.status === 'OPEN' && (
                            <button
                              type="button"
                              disabled={updatingId === alert.id}
                              onClick={() => void handleAlertTransition(alert.id, 'ACKNOWLEDGED')}
                              className="min-h-11 px-3 py-1.5 text-xs font-medium bg-white border border-[#CBD5E1] text-[#0F172A] rounded-md hover:bg-[#F8FAFC] disabled:opacity-60"
                            >
                              Acknowledge
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={updatingId === alert.id}
                            onClick={() => void handleAlertTransition(alert.id, 'RESOLVED')}
                            className="min-h-11 px-3 py-1.5 text-xs font-medium bg-[#1D4ED8] text-white rounded-md hover:bg-[#1E40AF] disabled:opacity-60"
                          >
                            Resolve
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-[#0F172A]">Standby Replacement Pool</h3>
              {standbyError ? (
                <div
                  role="alert"
                  data-testid="muster-standby-error"
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 bg-[#FEF2F2] border border-[#FECACA] rounded-md text-xs text-[#7F1D1D]"
                >
                  <span>Unable to load standby pool — retry ({standbyError})</span>
                  <button
                    type="button"
                    disabled={standbyRetrying}
                    onClick={() => void handleRetryStandby()}
                    className="min-h-11 px-3 py-1.5 text-xs font-medium bg-white border border-[#FCA5A5] text-[#7F1D1D] rounded-md hover:bg-[#FEE2E2] disabled:opacity-60"
                  >
                    {standbyRetrying ? 'Retrying…' : 'Retry'}
                  </button>
                </div>
              ) : standby.length === 0 ? (
                <p className="text-xs text-[#475569] border border-dashed border-[#CBD5E1] rounded-md p-3">
                  No standby pool entries configured.
                </p>
              ) : (
                <ul className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-md text-xs">
                  {standby.slice(0, 8).map((member) => (
                    <li key={member.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-[#0F172A]">
                        #{member.priorityRank} {member.workerLabelMasked} · {member.roleName}
                      </span>
                      <span className="font-mono text-[#475569]">{member.availabilityStatus}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

export default BuyerMusterPanel;
