import React from 'react';
import type { DecisionStatus, TraceabilityClass } from '../data/v122Specs';

/**
 * Clean unboxed semantic decision label — never a pill capsule,
 * always pairs color with an explicit readable text label.
 */
export function DecisionLabel({ status }: { status: DecisionStatus }) {
  const cls =
    status === 'GO'
      ? 'text-[var(--ao-success-fg)]'
      : status === 'CONDITIONAL GO'
      ? 'text-[var(--ao-warn-fg)]'
      : 'text-[var(--ao-danger-fg)]';
  return <span className={`font-semibold whitespace-nowrap ${cls}`}>{status}</span>;
}

export function SeverityText({ severity }: { severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' }) {
  const cls =
    severity === 'CRITICAL'
      ? 'text-[var(--ao-danger-fg)]'
      : severity === 'HIGH'
      ? 'text-[var(--ao-warn-fg)]'
      : severity === 'MEDIUM'
      ? 'text-[var(--ao-brass)]'
      : 'text-[var(--ao-muted)]';
  return <span className={`font-mono text-xs font-semibold whitespace-nowrap ${cls}`}>{severity}</span>;
}

export function TraceabilityText({ value }: { value: TraceabilityClass }) {
  const color =
    value === 'IMPLEMENTED_AND_TESTED'
      ? 'text-[var(--ao-success-fg)]'
      : value === 'EXTERNAL_EVIDENCE_REQUIRED'
      ? 'text-[var(--ao-warn-fg)]'
      : value === 'MISSING'
      ? 'text-[var(--ao-danger-fg)]'
      : 'text-[var(--ao-muted)]';
  return (
    <span className={`font-mono text-xs font-medium whitespace-nowrap ${color}`}>
      {value.replace(/_/g, ' ')}
    </span>
  );
}

export function SubNavTabs<T extends string>({
  tabs,
  active,
  onChange,
  ariaLabel,
}: {
  tabs: Array<{ id: T; label: string }>;
  active: T;
  onChange: (id: T) => void;
  ariaLabel: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="flex items-center gap-6 overflow-x-auto no-scrollbar border-b border-[var(--ao-border)] mb-8"
    >
      {tabs.map((tab) => {
        const isActive = tab.id === active;
        return (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className={`ao-focus relative min-h-11 pb-3 text-sm font-medium whitespace-nowrap shrink-0 transition-colors rounded-t-[var(--ao-radius-sm)] ${
              isActive
                ? 'text-[var(--ao-ink)] border-b-2 border-[var(--ao-petrol)] -mb-[1px]'
                : 'text-[var(--ao-muted)] hover:text-[var(--ao-ink)]'
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

export function SectionHeader({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
      <div className="max-w-3xl">
        <h2 className="text-xl font-semibold tracking-tight text-[var(--ao-ink)] text-balance">
          {title}
        </h2>
        <p className="mt-1 text-sm text-[var(--ao-muted)]">{description}</p>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export function MetricCell({
  label,
  value,
  subtext,
  tone = 'default',
}: {
  label: string;
  value: string;
  subtext?: string;
  tone?: 'default' | 'positive' | 'warning' | 'danger';
}) {
  const valColor =
    tone === 'positive'
      ? 'text-[var(--ao-success-fg)]'
      : tone === 'warning'
      ? 'text-[var(--ao-warn-fg)]'
      : tone === 'danger'
      ? 'text-[var(--ao-danger-fg)]'
      : 'text-[var(--ao-ink)]';
  return (
    <div className="py-4 px-5 bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)]">
      <div className="text-xs font-medium text-[var(--ao-muted)]">{label}</div>
      <div className={`mt-1.5 text-2xl font-semibold font-mono ao-tabular tracking-tight ${valColor}`}>
        {value}
      </div>
      {subtext ? <div className="mt-1 text-xs text-[var(--ao-muted)]">{subtext}</div> : null}
    </div>
  );
}

export function NoticeCallout({
  tone = 'amber',
  title,
  children,
}: {
  tone?: 'amber' | 'slate' | 'red' | 'green';
  title: string;
  children: React.ReactNode;
}) {
  const palette =
    tone === 'amber'
      ? 'bg-[var(--ao-warn-bg)] border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)]'
      : tone === 'red'
      ? 'bg-[var(--ao-danger-bg)] border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)]'
      : tone === 'green'
      ? 'bg-[var(--ao-success-bg)] border-[var(--ao-success-border)] text-[var(--ao-success-fg)]'
      : 'bg-[var(--ao-tonal)] border-[var(--ao-border-strong)] text-[var(--ao-ink)]';
  return (
    <div className={`rounded-[var(--ao-radius-card)] border px-4 py-3 text-sm ${palette}`}>
      <span className="font-semibold">{title}: </span>
      {children}
    </div>
  );
}
