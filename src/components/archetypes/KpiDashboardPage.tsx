/**
 * AtithiOps V14.30 — Enterprise Archetype 5: KpiDashboardPage
 * KPI cards, period pill toggle, StaleDataChip, and export action button.
 */
import React from 'react';
import { Download } from 'lucide-react';
import { StaleDataChip } from '../AppStates';
import { useI18n } from '../../i18n';

export type DashboardPeriod = '7d' | '30d' | '90d';

export interface DashboardKpiCard {
  id: string;
  label: string;
  value: string;
  delta?: string;
  tone?: 'neutral' | 'positive' | 'warning' | 'danger';
}

export interface KpiDashboardPageProps {
  title: string;
  subtitle?: string;
  period: DashboardPeriod;
  onPeriodChange: (next: DashboardPeriod) => void;
  lastSyncedLabel: string;
  onRefresh?: () => void;
  onExport?: () => void;
  kpis: ReadonlyArray<DashboardKpiCard>;
  children?: React.ReactNode;
}

const DELTA_CLASSES: Record<NonNullable<DashboardKpiCard['tone']>, string> = {
  neutral: 'text-[#64748B]',
  positive: 'text-[#15803D]',
  warning: 'text-[#B45309]',
  danger: 'text-[#B91C1C]',
};

export function KpiDashboardPage({
  title,
  subtitle,
  period,
  onPeriodChange,
  lastSyncedLabel,
  onRefresh,
  onExport,
  kpis,
  children,
}: KpiDashboardPageProps) {
  const { t } = useI18n();
  const periods: Array<{ id: DashboardPeriod; label: string }> = [
    { id: '7d', label: t('archetype.period.7d') },
    { id: '30d', label: t('archetype.period.30d') },
    { id: '90d', label: t('archetype.period.90d') },
  ];

  return (
    <section className="space-y-5">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-[#0F172A]">{title}</h2>
          {subtitle && <p className="text-xs text-[#64748B] mt-0.5">{subtitle}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StaleDataChip lastSyncedLabel={lastSyncedLabel} onRefresh={onRefresh} />
          <div role="group" aria-label="Period" className="inline-flex items-center rounded-md border border-[#CBD5E1] bg-[#F1F5F9] p-0.5">
            {periods.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={period === p.id}
                onClick={() => onPeriodChange(p.id)}
                className={`min-h-11 px-3 text-xs font-medium rounded transition-colors ${
                  period === p.id
                    ? 'bg-[#0F172A] text-white shadow-sm'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          {onExport && (
            <button
              type="button"
              onClick={onExport}
              className="min-h-11 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-[#CBD5E1] text-[#0F172A] rounded-md hover:bg-[#F1F5F9]"
            >
              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('action.exportCsv')}</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((card) => (
          <div key={card.id} className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-1">
            <div className="text-xs font-medium text-[#64748B] uppercase tracking-wider">{card.label}</div>
            <div className="text-2xl font-semibold text-[#0F172A] tabular-nums">{card.value}</div>
            {card.delta && (
              <div className={`text-xs font-medium tabular-nums ${DELTA_CLASSES[card.tone ?? 'neutral']}`}>
                {card.delta}
              </div>
            )}
          </div>
        ))}
      </div>

      {children}
    </section>
  );
}
