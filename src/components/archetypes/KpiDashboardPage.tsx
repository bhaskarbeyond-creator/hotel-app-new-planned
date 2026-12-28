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
  neutral: 'text-[var(--ao-muted)]',
  positive: 'text-[var(--ao-success-fg)]',
  warning: 'text-[var(--ao-warn-fg)]',
  danger: 'text-[var(--ao-danger-fg)]',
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
          <h2 className="text-xl font-semibold text-[var(--ao-ink)]">{title}</h2>
          {subtitle && <p className="text-xs text-[var(--ao-muted)] mt-0.5">{subtitle}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StaleDataChip lastSyncedLabel={lastSyncedLabel} onRefresh={onRefresh} />
          <div role="group" aria-label="Period" className="inline-flex items-center rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-tonal)] p-0.5">
            {periods.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={period === p.id}
                onClick={() => onPeriodChange(p.id)}
                className={`ao-focus min-h-11 px-3 text-xs font-medium rounded-[var(--ao-radius-sm)] transition-colors ${
                  period === p.id
                    ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] shadow-[var(--ao-elevation-1)]'
                    : 'text-[var(--ao-muted)] hover:text-[var(--ao-ink)]'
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
              className="ao-focus min-h-11 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[var(--ao-surface)] border border-[var(--ao-border-control)] text-[var(--ao-ink)] rounded-[var(--ao-radius-md)] hover:bg-[var(--ao-hover-tint)]"
            >
              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('action.exportCsv')}</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((card) => (
          <div key={card.id} className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)] p-4 space-y-1">
            <div className="text-xs font-medium text-[var(--ao-muted)] uppercase tracking-wider">{card.label}</div>
            <div className="text-2xl font-semibold text-[var(--ao-ink)] ao-tabular">{card.value}</div>
            {card.delta && (
              <div className={`text-xs font-medium ao-tabular ${DELTA_CLASSES[card.tone ?? 'neutral']}`}>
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
