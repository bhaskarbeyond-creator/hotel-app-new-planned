import React from 'react';

export type StatusPillTone =
  | 'neutral'
  | 'petrol'
  | 'brass'
  | 'success'
  | 'warn'
  | 'danger';

const PILL_STYLES: Record<StatusPillTone, { wrap: string; dot: string }> = {
  neutral: {
    wrap: 'bg-[var(--ao-tonal)] border-[var(--ao-border-strong)] text-[var(--ao-ink-soft)]',
    dot: 'bg-[var(--ao-muted)]',
  },
  petrol: {
    wrap: 'bg-[var(--ao-petrol-tint)] border-[var(--ao-petrol-border)] text-[var(--ao-petrol)]',
    dot: 'bg-[var(--ao-petrol)]',
  },
  brass: {
    wrap: 'bg-[var(--ao-brass-tint)] border-[var(--ao-brass-border)] text-[var(--ao-brass)]',
    dot: 'bg-[var(--ao-brass)]',
  },
  success: {
    wrap: 'bg-[var(--ao-success-bg)] border-[var(--ao-success-border)] text-[var(--ao-success-fg)]',
    dot: 'bg-[var(--ao-success-fg)]',
  },
  warn: {
    wrap: 'bg-[var(--ao-warn-bg)] border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)]',
    dot: 'bg-[var(--ao-warn-fg)]',
  },
  danger: {
    wrap: 'bg-[var(--ao-danger-bg)] border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)]',
    dot: 'bg-[var(--ao-danger-fg)]',
  },
};

export interface StatusPillProps {
  tone?: StatusPillTone;
  label: string;
  showDot?: boolean;
  icon?: React.ReactNode;
  mono?: boolean;
  className?: string;
}

/**
 * Accessible StatusPill pairing verified Light-Mode fg/bg/border tokens with
 * explicit readable text (WCAG 1.4.11 non-color redundancy).
 */
export function StatusPill({
  tone = 'neutral',
  label,
  showDot = true,
  icon,
  mono = false,
  className = '',
}: StatusPillProps) {
  const styles = PILL_STYLES[tone];
  // Glyph width differs by script; character count cannot predict fitting.
  const wrapClass = className.includes('whitespace-') ? '' : 'whitespace-normal';
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold border rounded-full max-w-full min-w-0 ${wrapClass} ${
        mono ? 'ao-tabular' : ''
      } ${styles.wrap} ${className}`.trim()}
    >
      {icon ? (
        <span className="inline-flex shrink-0" aria-hidden="true">
          {icon}
        </span>
      ) : showDot ? (
        <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${styles.dot}`} aria-hidden="true" />
      ) : null}
      <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
    </span>
  );
}
