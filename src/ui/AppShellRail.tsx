import React from 'react';

export interface AppShellRailItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  badgeCount?: number;
  disabled?: boolean;
}

export interface AppShellRailProps {
  brandSlot?: React.ReactNode;
  roleLabel?: string;
  items: AppShellRailItem[];
  activeId: string;
  onSelect: (id: string) => void;
  footerSlot?: React.ReactNode;
  ariaLabel?: string;
  className?: string;
}

/**
 * Desktop left rail navigation shell built strictly on ui-kit --ao-* tokens.
 * Features an active petrol pill, tabular badge counts, and a footer context slot.
 */
export function AppShellRail({
  brandSlot,
  roleLabel,
  items,
  activeId,
  onSelect,
  footerSlot,
  ariaLabel = 'Primary workspace navigation',
  className = '',
}: AppShellRailProps) {
  return (
    <aside
      aria-label={ariaLabel}
      className={`flex flex-col w-64 shrink-0 bg-[var(--ao-surface)] border-r border-[var(--ao-border)] h-full ${className}`.trim()}
    >
      {(brandSlot || roleLabel) && (
        <div className="px-4 py-4 border-b border-[var(--ao-border)] space-y-2">
          {brandSlot}
          {roleLabel && (
            <p className="text-xs font-semibold uppercase text-[var(--ao-muted)]">
              {roleLabel}
            </p>
          )}
        </div>
      )}

      <nav aria-label={ariaLabel} className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {items.map((item) => {
          const isActive = item.id === activeId;
          const showBadge = typeof item.badgeCount === 'number' && item.badgeCount > 0;
          return (
            <button
              key={item.id}
              type="button"
              disabled={item.disabled}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onSelect(item.id)}
              className={`ao-focus w-full min-h-11 px-3 py-2 flex items-center justify-between gap-2 rounded-[var(--ao-radius-md)] text-sm font-medium text-left transition-colors disabled:bg-[var(--ao-disabled-bg)] disabled:text-[var(--ao-disabled-fg)] disabled:cursor-not-allowed ${
                isActive
                  ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] shadow-[var(--ao-elevation-1)]'
                  : 'text-[var(--ao-ink-soft)] hover:bg-[var(--ao-hover-tint)] hover:text-[var(--ao-ink)]'
              }`}
            >
              <span className="inline-flex items-center gap-2.5 min-w-0">
                {item.icon && (
                  <span className="inline-flex shrink-0" aria-hidden="true">
                    {item.icon}
                  </span>
                )}
                <span className="truncate">{item.label}</span>
              </span>
              {showBadge && (
                <span
                  className={`inline-flex items-center justify-center px-1.5 py-0.5 text-xs font-semibold font-mono tabular-nums rounded-full shrink-0 ${
                    isActive
                      ? 'bg-[var(--ao-petrol-dark)] text-[var(--ao-inverse)]'
                      : 'bg-[var(--ao-tonal)] text-[var(--ao-ink)] border border-[var(--ao-border)]'
                  }`}
                >
                  {item.badgeCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {footerSlot && (
        <div className="p-3 border-t border-[var(--ao-border)]">
          <div className="rounded-[var(--ao-radius-lg)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] p-3 text-xs text-[var(--ao-ink-soft)]">
            {footerSlot}
          </div>
        </div>
      )}
    </aside>
  );
}
