import React, { useEffect, useId, useRef, useState } from 'react';
import { Compass } from 'lucide-react';
import { getWorkerMobileSheetModules } from '../navigation/workerMobileSheet';
import type { AppSurface } from '../navigation/types';

interface WorkerMobileNavigationSheetProps {
  surface: AppSurface;
  railItems: readonly { id: string; disabled?: boolean }[];
  activeNavId: string;
  label: string;
  onSelect: (id: string) => void;
}

/** Inline disclosure, not a dock overflow item, modal or overlay. */
export function WorkerMobileNavigationSheet({
  surface, railItems, activeNavId, label, onSelect,
}: WorkerMobileNavigationSheetProps) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const modules = getWorkerMobileSheetModules(surface, railItems);

  // Close on navigation from other controls and when leaving mobile layout.
  useEffect(() => setExpanded(false), [surface, activeNavId]);
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)');
    const closeOnDesktop = () => {
      if (desktop.matches) setExpanded(false);
    };
    desktop.addEventListener('change', closeOnDesktop);
    return () => desktop.removeEventListener('change', closeOnDesktop);
  }, []);

  if (surface !== 'WORKER' || modules.length === 0) return null;

  const close = () => {
    setExpanded(false);
    triggerRef.current?.focus();
  };

  return (
    <section
      data-testid="worker-mobile-navigation"
      className="lg:hidden space-y-2"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && expanded) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        data-testid="worker-mobile-sheet-toggle"
        aria-label={label}
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded((previous) => !previous)}
        className="ao-focus w-full min-h-11 min-w-11 px-3 py-2 flex items-center gap-2 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-sm font-medium text-[var(--ao-ink)] hover:bg-[var(--ao-hover-tint)] text-left"
      >
        <Compass className="h-4 w-4 shrink-0" aria-hidden="true" />
        {label}
      </button>
      <nav
        id={panelId}
        aria-label={label}
        data-testid="worker-mobile-sheet"
        hidden={!expanded}
        className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-card)] p-3 space-y-3 max-h-[65dvh] overflow-y-auto"
      >
        {expanded && modules.map((mod) => (
          <div key={mod.id} className="space-y-1">
            <h2 className="text-xs font-semibold text-[var(--ao-ink)]">{mod.label}</h2>
            {mod.destinations.map((dest) => {
              const isActive = activeNavId === dest.targetNavId;
              return (
                <button
                  key={dest.id}
                  type="button"
                  data-testid={`worker-mobile-destination-${dest.id}`}
                  aria-label={dest.label}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => {
                    if (surface !== 'WORKER') return;
                    close();
                    onSelect(dest.targetNavId);
                  }}
                  className={`ao-focus w-full min-h-11 min-w-11 px-3 py-2 text-left text-sm font-medium rounded-[var(--ao-radius-md)] border [overflow-wrap:anywhere] ${
                    isActive
                      ? 'border-[var(--ao-petrol)] bg-[var(--ao-petrol-tint)] text-[var(--ao-petrol)]'
                      : 'border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] hover:bg-[var(--ao-hover-tint)]'
                  }`}
                >
                  {dest.label}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
    </section>
  );
}
