/**
 * AtithiOps V14.30 — Enterprise Archetype 3: DetailWorkspacePage
 * KPI header strip, status indicator, action bar, main slot, and activity timeline slot.
 */
import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { useI18n } from '../../i18n';
import { StatusPill, type StatusPillTone } from '../../ui';

export interface DetailKpiItem {
  label: string;
  value: string;
  hint?: string;
}

export interface DetailTimelineItem {
  id: string;
  timestamp: string;
  actor: string;
  summary: string;
}

export interface DetailWorkspacePageProps {
  title: string;
  recordId: string;
  statusLabel: string;
  statusTone?: 'neutral' | 'info' | 'success' | 'warning' | 'danger';
  kpis: ReadonlyArray<DetailKpiItem>;
  actions?: React.ReactNode;
  onBack?: () => void;
  timeline?: ReadonlyArray<DetailTimelineItem>;
  children: React.ReactNode;
}

const PILL_TONES: Record<NonNullable<DetailWorkspacePageProps['statusTone']>, StatusPillTone> = {
  neutral: 'neutral',
  info: 'petrol',
  success: 'success',
  warning: 'warn',
  danger: 'danger',
};

export function DetailWorkspacePage({
  title,
  recordId,
  statusLabel,
  statusTone = 'neutral',
  kpis,
  actions,
  onBack,
  timeline = [],
  children,
}: DetailWorkspacePageProps) {
  const { t } = useI18n();

  return (
    <section className="space-y-5">
      <div className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="ao-focus min-h-11 -ml-2 px-2 inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ao-muted)] hover:text-[var(--ao-ink)] rounded-[var(--ao-radius-sm)]"
              >
                <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('action.back')}</span>
              </button>
            )}
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-xl font-semibold text-[var(--ao-ink)] truncate">{title}</h2>
              <StatusPill tone={PILL_TONES[statusTone]} label={statusLabel} />
            </div>
            <p className="text-xs font-mono text-[var(--ao-muted)]">{recordId}</p>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-[var(--ao-border)]">
          {kpis.map((kpi) => (
            <div key={kpi.label} className="bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] p-3">
              <div className="text-[11px] font-medium text-[var(--ao-muted)] uppercase tracking-wider">{kpi.label}</div>
              <div className="text-lg font-semibold text-[var(--ao-ink)] ao-tabular mt-0.5">{kpi.value}</div>
              {kpi.hint && <div className="text-[11px] text-[var(--ao-muted)] mt-0.5">{kpi.hint}</div>}
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 space-y-4">{children}</div>
        <aside className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)] p-4 space-y-3 h-fit">
          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{t('archetype.timelineTitle')}</h3>
          {timeline.length === 0 ? (
            <p className="text-xs text-[var(--ao-muted)]">{t('state.empty.title')}</p>
          ) : (
            <ol className="space-y-3 border-l-2 border-[var(--ao-border)] pl-3">
              {timeline.map((ev) => (
                <li key={ev.id} className="space-y-0.5">
                  <div className="text-xs font-medium text-[var(--ao-ink)]">{ev.summary}</div>
                  <div className="text-[11px] text-[var(--ao-muted)] font-mono ao-tabular">
                    {ev.actor} · {ev.timestamp}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </aside>
      </div>
    </section>
  );
}
