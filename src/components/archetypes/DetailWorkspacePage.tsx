/**
 * AtithiOps V14.30 — Enterprise Archetype 3: DetailWorkspacePage
 * KPI header strip, status indicator, action bar, main slot, and activity timeline slot.
 */
import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { useI18n } from '../../i18n';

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

const STATUS_TONE_CLASSES: Record<NonNullable<DetailWorkspacePageProps['statusTone']>, string> = {
  neutral: 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]',
  info: 'bg-[#EFF6FF] text-[#1E3A8A] border-[#93C5FD]',
  success: 'bg-[#F0FDF4] text-[#14532D] border-[#86EFAC]',
  warning: 'bg-[#FFFBEB] text-[#78350F] border-[#FCD34D]',
  danger: 'bg-[#FEF2F2] text-[#7F1D1D] border-[#FCA5A5]',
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
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="min-h-11 -ml-2 px-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A] rounded"
              >
                <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('action.back')}</span>
              </button>
            )}
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-xl font-semibold text-[#0F172A] truncate">{title}</h2>
              <span
                className={`px-2.5 py-0.5 text-xs font-medium border rounded ${STATUS_TONE_CLASSES[statusTone]}`}
              >
                {statusLabel}
              </span>
            </div>
            <p className="text-xs font-mono text-[#64748B]">{recordId}</p>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-[#F1F5F9]">
          {kpis.map((kpi) => (
            <div key={kpi.label} className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-md p-3">
              <div className="text-[11px] font-medium text-[#64748B] uppercase tracking-wider">{kpi.label}</div>
              <div className="text-lg font-semibold text-[#0F172A] tabular-nums mt-0.5">{kpi.value}</div>
              {kpi.hint && <div className="text-[11px] text-[#64748B] mt-0.5">{kpi.hint}</div>}
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 space-y-4">{children}</div>
        <aside className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3 h-fit">
          <h3 className="text-sm font-semibold text-[#0F172A]">{t('archetype.timelineTitle')}</h3>
          {timeline.length === 0 ? (
            <p className="text-xs text-[#64748B]">{t('state.empty.title')}</p>
          ) : (
            <ol className="space-y-3 border-l-2 border-[#E2E8F0] pl-3">
              {timeline.map((ev) => (
                <li key={ev.id} className="space-y-0.5">
                  <div className="text-xs font-medium text-[#0F172A]">{ev.summary}</div>
                  <div className="text-[11px] text-[#64748B] font-mono">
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
