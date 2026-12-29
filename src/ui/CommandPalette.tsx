import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';

export type CommandPaletteCategory = 'Navigation' | 'Quick Action' | 'Booking' | 'Language';

export interface CommandPaletteItem {
  id: string;
  label: string;
  description?: string;
  category: CommandPaletteCategory;
  keywords?: readonly string[];
  allowedRoles?: readonly string[];
  shortcut?: string;
  icon?: React.ReactNode;
  onSelect: () => void;
}

/**
 * Pure, fail-closed role-scoped command filter.
 * Items that specify `allowedRoles` are ONLY returned when `userRole` matches one of them.
 */
export function filterCommandPaletteItems(
  items: readonly CommandPaletteItem[],
  query: string,
  userRole?: string | null
): CommandPaletteItem[] {
  const normalizedRole = userRole ? userRole.trim().toUpperCase() : '';
  const needle = query.trim().toLowerCase();

  return items.filter((item) => {
    if (item.allowedRoles && item.allowedRoles.length > 0) {
      if (!normalizedRole) return false;
      const allowed = item.allowedRoles.some((r) => r.trim().toUpperCase() === normalizedRole);
      if (!allowed) return false;
    }

    if (!needle) return true;

    const haystacks = [
      item.label,
      item.description ?? '',
      item.category,
      ...(item.keywords ?? []),
    ];
    return haystacks.some((part) => part.toLowerCase().includes(needle));
  });
}

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  items: readonly CommandPaletteItem[];
  userRole?: string | null;
  placeholder?: string;
  title?: string;
}

/**
 * Light-mode, strictly --ao-* token-styled Cmd+K command palette.
 * Full keyboard navigation (ArrowUp / ArrowDown / Enter / Escape) and ARIA dialog semantics.
 */
export function CommandPalette({
  open,
  onClose,
  items,
  userRole,
  placeholder = 'Search section or action…',
  title = 'Command palette',
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const filtered = useMemo(
    () => filterCommandPaletteItems(items, query, userRole),
    [items, query, userRole]
  );

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setQuery('');
    setActiveIndex(0);
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      previousFocusRef.current?.focus();
      previousFocusRef.current = null;
    };
  }, [open]);

  useEffect(() => {
    setActiveIndex((prev) => {
      if (filtered.length === 0) return 0;
      return prev >= filtered.length ? filtered.length - 1 : prev;
    });
  }, [filtered.length]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const activeItem = filtered[activeIndex];
    if (!activeItem) return;
    document.getElementById(`cmd-opt-${activeItem.id}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex, filtered]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), [href], select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !dialogRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !dialogRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filtered.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const target = filtered[activeIndex];
      if (target) {
        target.onSelect();
        onClose();
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid="command-palette-dialog"
        className="w-full max-w-lg bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)] shadow-[var(--ao-elevation-4)] overflow-hidden flex flex-col"
      >
        <div className="flex items-center gap-2 px-4 py-2 border-b border-[var(--ao-border)]">
          <Search className="h-4 w-4 text-[var(--ao-muted)] shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-listbox"
            aria-activedescendant={filtered[activeIndex] ? `cmd-opt-${filtered[activeIndex].id}` : undefined}
            aria-label="Search commands"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder={placeholder}
            className="ao-focus flex-1 min-w-0 min-h-11 bg-[var(--ao-surface)] text-sm text-[var(--ao-ink)] placeholder:text-[var(--ao-muted)] px-1"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="ao-focus inline-flex items-center justify-center min-h-11 min-w-11 rounded-[var(--ao-radius-sm)] text-[var(--ao-muted)] hover:bg-[var(--ao-tonal-soft)] hover:text-[var(--ao-ink)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <ul
          id="command-palette-listbox"
          role="listbox"
          aria-label="Matching commands"
          className="flex-1 max-h-[420px] overflow-y-auto p-2 space-y-1"
        >
          {filtered.length === 0 ? (
            <li className="px-3 py-6 text-center text-xs text-[var(--ao-muted)]">
              No matching commands for “{query}”.
            </li>
          ) : (
            filtered.map((item, idx) => {
              const active = idx === activeIndex;
              return (
                <li key={item.id} role="presentation">
                  <button
                    id={`cmd-opt-${item.id}`}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => {
                      item.onSelect();
                      onClose();
                    }}
                    className={`ao-focus w-full min-h-11 px-3 py-2 rounded-[var(--ao-radius-md)] flex items-center justify-between gap-3 text-left transition-colors ${
                      active
                        ? 'bg-[var(--ao-petrol-tint)] text-[var(--ao-petrol)]'
                        : 'text-[var(--ao-ink)] hover:bg-[var(--ao-tonal-soft)]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      {item.icon && (
                        <span className="shrink-0" aria-hidden="true">
                          {item.icon}
                        </span>
                      )}
                      <span className="min-w-0">
                        <span className="block text-sm font-medium truncate">{item.label}</span>
                        {item.description && (
                          <span className="block text-xs text-[var(--ao-muted)] truncate">
                            {item.description}
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="flex items-center gap-2 shrink-0">
                      <span className="text-[11px] font-mono uppercase text-[var(--ao-muted)]">
                        {item.shortcut ?? item.category}
                      </span>
                      {active && (
                        <span className="text-xs font-mono" aria-hidden="true">
                          ↵
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })
          )}
        </ul>

        <footer className="px-4 py-2 border-t border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ao-muted)]">
          <span className="font-mono">↑↓ navigate · Enter open · Esc close</span>
          <span>{userRole ? `Role: ${userRole}` : 'Scoped view'}</span>
        </footer>
      </div>
    </div>
  );
}
