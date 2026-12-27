/**
 * B13 — Buyer Supervisor Muster Mode (Preview / Live-Prop Ready)
 * Role-wise Committed vs Arrived vs Shortfall table with replacement ETA & timestamp.
 */
import React, { useMemo } from 'react';
import { AlertTriangle, CheckCircle2, Info, Users } from 'lucide-react';
import { useI18n } from '../i18n';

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
}: BuyerMusterPanelProps) {
  const { t } = useI18n();
  const activeRows = rows ?? PREVIEW_MUSTER_ROWS;
  const usingPreview = !isAuthenticated || !rows;

  const totals = useMemo(() => computeMusterTotals(activeRows), [activeRows]);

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
            <span className="text-xs font-mono text-[#475569] tabular-nums">
              B13 · {usingPreview ? t('muster.previewSource') : t('muster.liveSource')} · {t('muster.lastUpdatedLabel')}: {snapshotLabel}
            </span>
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
      </div>
    </section>
  );
}

export default BuyerMusterPanel;
