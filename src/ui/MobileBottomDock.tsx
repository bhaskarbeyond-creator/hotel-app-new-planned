import React, { useId } from 'react';

export interface MobileBottomDockItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  badgeCount?: number;
  disabled?: boolean;
  ariaExpanded?: boolean;
  ariaControls?: string;
  buttonRef?: React.Ref<HTMLButtonElement>;
}

export interface MobileBottomDockProps {
  items: MobileBottomDockItem[];
  activeId: string;
  onSelect: (id: string) => void;
  ariaLabel?: string;
  className?: string;
}

/**
 * Mobile bottom navigation dock designed for 375x812 viewports.
 * Enforces >= 44px touch targets and safe-area-inset-bottom padding.
 */
export function MobileBottomDock({
  items,
  activeId,
  onSelect,
  ariaLabel = 'Mobile bottom navigation',
  className = '',
}: MobileBottomDockProps) {
  const badgeIdBase = useId();
  return (
    <nav
      aria-label={ariaLabel}
      className={`w-full bg-[var(--ao-surface)] border-t border-[var(--ao-border)] shadow-[var(--ao-elevation-2)] p-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] ${className}`.trim()}
    >
      <ul className="flex items-stretch justify-between gap-1">
        {items.map((item) => {
          const isActive = item.id === activeId;
          const showBadge = typeof item.badgeCount === 'number' && item.badgeCount > 0;
          const describedBy = showBadge ? `${badgeIdBase}-${item.id}-badge` : undefined;
          return (
            <li key={item.id} className="flex-1 min-w-0">
              <button
                type="button"
                disabled={item.disabled}
                ref={item.buttonRef}
                data-nav-id={item.id}
                aria-label={item.label}
                aria-expanded={item.ariaExpanded}
                aria-controls={item.ariaControls}
                aria-describedby={describedBy}
                aria-current={isActive && item.ariaExpanded === undefined ? 'page' : undefined}
                onClick={() => onSelect(item.id)}
                className={`ao-focus relative w-full min-h-11 min-w-11 px-1.5 py-1.5 flex flex-col items-center justify-center gap-0.5 rounded-[var(--ao-radius-md)] text-[11px] font-medium transition-colors disabled:text-[var(--ao-disabled-fg)] disabled:cursor-not-allowed ${
                  isActive
                    ? 'bg-[var(--ao-petrol-tint)] text-[var(--ao-petrol)] font-semibold'
                    : 'text-[var(--ao-muted)] hover:bg-[var(--ao-tonal-soft)] hover:text-[var(--ao-ink)]'
                }`}
              >
                <span className="relative inline-flex items-center justify-center" aria-hidden="true">
                  {item.icon}
                  {showBadge && (
                    <span className="ml-1 px-1 text-[10px] font-bold font-mono tabular-nums rounded-full bg-[var(--ao-danger-fg)] text-[var(--ao-inverse)] ">
                      {item.badgeCount! > 99 ? '99+' : item.badgeCount}
                    </span>
                  )}
                </span>
                {/*
                  The dock label must never be clipped: at 375px a single row of five
                  columns leaves ~58px of usable width, and the Indic te/hi/ta/kn
                  labels expand well past that. `truncate` (nowrap + ellipsis) silently
                  cut those labels, so the label wraps instead: `min-w-0` lets the
                  flex item shrink, `break-words` breaks a long word rather than
                  pushing the dock into horizontal overflow, and the line-height stays
                  inherited so the Indic 1.55/1.6 rules from index.css still apply.
                */}
                <span className="w-full min-w-0 text-center break-words">{item.label}</span>
              </button>
              {describedBy && (
                <span id={describedBy} className="sr-only">{`Badge: ${item.badgeCount}`}</span>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
