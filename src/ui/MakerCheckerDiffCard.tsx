import React from 'react';
import { ArrowRight } from 'lucide-react';
import { StatusPill, type StatusPillTone } from './StatusPill';
import { SurfaceCard } from './SurfaceCard';

export interface MakerCheckerFieldDiff {
  field: string;
  before: string;
  after: string;
  numeric?: boolean;
}

export interface MakerCheckerDiffCardProps {
  title: string;
  referenceId: string;
  statusLabel: string;
  statusTone?: StatusPillTone;
  makerLabel: string;
  checkerLabel?: string;
  reason?: string;
  diffs: readonly MakerCheckerFieldDiff[];
  footer?: React.ReactNode;
  className?: string;
}

/**
 * Token-driven before → after comparison card for maker-checker approvals,
 * GST adjustment notes, overtime corrections, and audit-safe overrides.
 */
export function MakerCheckerDiffCard({
  title,
  referenceId,
  statusLabel,
  statusTone = 'warn',
  makerLabel,
  checkerLabel,
  reason,
  diffs,
  footer,
  className = '',
}: MakerCheckerDiffCardProps) {
  return (
    <SurfaceCard as="article" elevation={1} padding="md" className={`space-y-4 ${className}`.trim()}>
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--ao-border)] pb-3">
        <div className="min-w-0 space-y-0.5">
          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{title}</h3>
          <p className="text-xs text-[var(--ao-muted)] ao-tabular">{referenceId}</p>
        </div>
        <StatusPill tone={statusTone} label={statusLabel} />
      </div>

      <dl className="divide-y divide-[var(--ao-border)] text-xs">
        {diffs.map((row) => (
          <div
            key={row.field}
            className="grid grid-cols-1 sm:grid-cols-[160px_1fr] gap-1.5 sm:gap-3 py-2.5 items-center"
          >
            <dt className="font-medium text-[var(--ao-muted)]">{row.field}</dt>
            <dd className="flex flex-wrap items-center gap-2 min-w-0">
              <span
                className={`px-2 py-0.5 rounded-[var(--ao-radius-sm)] bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] line-through ${
                  row.numeric ? 'ao-tabular' : ''
                }`}
              >
                {row.before}
              </span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--ao-muted)]" aria-hidden="true" />
              <span
                className={`px-2 py-0.5 rounded-[var(--ao-radius-sm)] bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] text-[var(--ao-success-fg)] font-semibold ${
                  row.numeric ? 'ao-tabular' : ''
                }`}
              >
                {row.after}
              </span>
            </dd>
          </div>
        ))}
      </dl>

      <div className="text-xs text-[var(--ao-ink-soft)] space-y-1 border-t border-[var(--ao-border)] pt-3">
        <div>
          <span className="font-semibold text-[var(--ao-ink)]">Maker:</span> {makerLabel}
          {checkerLabel ? (
            <>
              {' · '}
              <span className="font-semibold text-[var(--ao-ink)]">Checker:</span> {checkerLabel}
            </>
          ) : null}
        </div>
        {reason ? (
          <p className="text-[var(--ao-muted)]">
            <span className="font-semibold text-[var(--ao-ink)]">Reason:</span> {reason}
          </p>
        ) : null}
      </div>

      {footer ? <div className="flex flex-wrap items-center gap-2 pt-1">{footer}</div> : null}
    </SurfaceCard>
  );
}
