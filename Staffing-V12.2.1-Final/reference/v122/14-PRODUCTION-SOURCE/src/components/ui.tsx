import React from 'react';
import type { DecisionStatus, TraceabilityClass } from '../data/v122Specs';

/**
 * Clean unboxed semantic decision label — never a pill capsule,
 * always pairs color with an explicit readable text label.
 */
export function DecisionLabel({ status }: { status: DecisionStatus }) {
  const cls =
    status === 'GO'
      ? 'text-[#15803D]'
      : status === 'CONDITIONAL GO'
      ? 'text-[#B45309]'
      : 'text-[#B91C1C]';
  return <span className={`font-semibold whitespace-nowrap ${cls}`}>{status}</span>;
}

export function SeverityText({ severity }: { severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' }) {
  const cls =
    severity === 'CRITICAL'
      ? 'text-[#B91C1C]'
      : severity === 'HIGH'
      ? 'text-[#C2410C]'
      : severity === 'MEDIUM'
      ? 'text-[#B45309]'
      : 'text-[#475569]';
  return <span className={`font-mono text-xs font-semibold whitespace-nowrap ${cls}`}>{severity}</span>;
}

export function TraceabilityText({ value }: { value: TraceabilityClass }) {
  const color =
    value === 'IMPLEMENTED_AND_TESTED'
      ? 'text-[#15803D]'
      : value === 'EXTERNAL_EVIDENCE_REQUIRED'
      ? 'text-[#B45309]'
      : value === 'MISSING'
      ? 'text-[#B91C1C]'
      : 'text-[#475569]';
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
      className="flex items-center gap-6 overflow-x-auto no-scrollbar border-b border-[#E2E8F0] mb-8"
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
            className={`relative pb-3 text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2 ${
              isActive
                ? 'text-[#0F172A] border-b-2 border-[#1D4ED8] -mb-[1px]'
                : 'text-[#64748B] hover:text-[#0F172A]'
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
        <h2 className="text-xl font-semibold tracking-tight text-[#0F172A] text-balance">
          {title}
        </h2>
        <p className="mt-1 text-sm text-[#475569] leading-relaxed">{description}</p>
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
      ? 'text-[#15803D]'
      : tone === 'warning'
      ? 'text-[#B45309]'
      : tone === 'danger'
      ? 'text-[#B91C1C]'
      : 'text-[#0F172A]';
  return (
    <div className="py-4 px-5 bg-white border border-[#E2E8F0] rounded-lg">
      <div className="text-xs font-medium text-[#64748B]">{label}</div>
      <div className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums tracking-tight ${valColor}`}>
        {value}
      </div>
      {subtext ? <div className="mt-1 text-xs text-[#64748B]">{subtext}</div> : null}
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
      ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#78350F]'
      : tone === 'red'
      ? 'bg-[#FEF2F2] border-[#FECACA] text-[#7F1D1D]'
      : tone === 'green'
      ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#14532D]'
      : 'bg-[#F1F5F9] border-[#CBD5E1] text-[#1E293B]';
  return (
    <div className={`rounded-lg border px-4 py-3 text-sm leading-relaxed ${palette}`}>
      <span className="font-semibold">{title}: </span>
      {children}
    </div>
  );
}
