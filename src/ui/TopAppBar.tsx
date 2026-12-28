import React from 'react';

export interface TopAppBarProps {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  roleBadge?: React.ReactNode;
  leadingAction?: React.ReactNode;
  primaryAction?: React.ReactNode;
  secondaryActions?: React.ReactNode;
  sticky?: boolean;
  className?: string;
}

/**
 * Clean light-mode role and screen header bar with dedicated action slots.
 * Uses only --ao-* surface, border, typography, and z-index tokens.
 */
export function TopAppBar({
  title,
  subtitle,
  eyebrow,
  roleBadge,
  leadingAction,
  primaryAction,
  secondaryActions,
  sticky = false,
  className = '',
}: TopAppBarProps) {
  return (
    <header
      className={`w-full bg-[var(--ao-surface)] border-b border-[var(--ao-border)] px-4 sm:px-6 py-3 ${
        sticky ? 'sticky top-0 z-[var(--ao-z-header)]' : ''
      } ${className}`.trim()}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {leadingAction && <div className="shrink-0">{leadingAction}</div>}
          <div className="min-w-0 space-y-0.5">
            {(eyebrow || roleBadge) && (
              <div className="flex flex-wrap items-center gap-2">
                {eyebrow && (
                  <span className="text-xs font-semibold uppercase text-[var(--ao-muted)]">
                    {eyebrow}
                  </span>
                )}
                {roleBadge}
              </div>
            )}
            <h1 className="text-base font-semibold tracking-tight text-[var(--ao-ink)] truncate">
              {title}
            </h1>
            {subtitle && (
              <p className="text-xs text-[var(--ao-muted)] truncate">{subtitle}</p>
            )}
          </div>
        </div>

        {(secondaryActions || primaryAction) && (
          <div className="flex items-center gap-2 shrink-0">
            {secondaryActions}
            {primaryAction}
          </div>
        )}
      </div>
    </header>
  );
}
