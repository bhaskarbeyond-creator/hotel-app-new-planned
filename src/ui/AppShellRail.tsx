import React, { useId, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, PanelLeftClose, PanelLeftOpen } from 'lucide-react';

export interface AppShellRailItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  group?: string;
  badgeCount?: number;
  badgeLabel?: string;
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
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  className?: string;
}

/**
 * Desktop left rail navigation shell built strictly on ui-kit --ao-* tokens.
 * Supports optional grouped collapsible sections, 64px icon-rail collapse,
 * active petrol pill, tabular badge counts/labels, and a footer context slot.
 */
export function AppShellRail({
  brandSlot,
  roleLabel,
  items,
  activeId,
  onSelect,
  footerSlot,
  ariaLabel = 'Primary workspace navigation',
  collapsible = false,
  defaultCollapsed = false,
  className = '',
}: AppShellRailProps) {
  const [railCollapsed, setRailCollapsed] = useState(defaultCollapsed);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  // Namespace for per-item badge descriptions. The badge text must NOT become part of the button's accessible
  // name: with live data a rail item renders as e.g. `Bookings 5`, which breaks any exact-name lookup
  // (`verify-core15.pg16.spec.ts:204` timed out exactly this way, because the desktop rail put the count inside
  // the button's name while MobileBottomDock correctly keeps it under an aria-hidden icon span).
  const badgeIdBase = useId();

  const hasGroups = useMemo(() => items.some((item) => Boolean(item.group)), [items]);

  const sections = useMemo(() => {
    if (!hasGroups) {
      return [{ label: null as string | null, items }];
    }
    const order: string[] = [];
    const map = new Map<string, AppShellRailItem[]>();
    for (const item of items) {
      const key = item.group ?? 'Workspace';
      if (!map.has(key)) {
        map.set(key, []);
        order.push(key);
      }
      map.get(key)!.push(item);
    }
    return order.map((label) => ({ label, items: map.get(label)! }));
  }, [hasGroups, items]);

  const toggleGroup = (groupLabel: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupLabel]: !prev[groupLabel] }));
  };

  const renderItem = (item: AppShellRailItem) => {
    const isActive = item.id === activeId;
    const showCount = typeof item.badgeCount === 'number' && item.badgeCount > 0;
    const showBadge = showCount || Boolean(item.badgeLabel);
    const badgeText = item.badgeLabel ?? String(item.badgeCount);
    // An explicit aria-label makes the accessible name exactly the item label whether or not a badge is
    // rendered, so the name is stable across empty and populated data. The count stays available to AT through
    // aria-describedby on a sibling description node, never through the name.
    const describedBy = showBadge ? `${badgeIdBase}-${item.id}-badge` : undefined;
    return (
      <React.Fragment key={item.id}>
      <button
        type="button"
        disabled={item.disabled}
        data-nav-id={item.id}
        title={railCollapsed ? item.label : undefined}
        aria-label={item.label}
        aria-describedby={describedBy}
        aria-current={isActive ? 'page' : undefined}
        onClick={() => onSelect(item.id)}
        className={`ao-focus relative w-full min-h-11 ${
          railCollapsed ? 'px-2 justify-center' : 'px-3 justify-between'
        } py-2 flex items-center gap-2 rounded-[var(--ao-radius-md)] text-sm font-medium text-left transition-colors disabled:bg-[var(--ao-disabled-bg)] disabled:text-[var(--ao-disabled-fg)] disabled:cursor-not-allowed ${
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
          {!railCollapsed && <span className="truncate">{item.label}</span>}
        </span>
        {!railCollapsed && showBadge && (
          <span
            aria-hidden="true"
            className={`inline-flex items-center justify-center px-1.5 py-0.5 text-xs font-semibold font-mono tabular-nums rounded-full shrink-0 ${
              isActive
                ? 'bg-[var(--ao-petrol-dark)] text-[var(--ao-inverse)]'
                : 'bg-[var(--ao-tonal)] text-[var(--ao-ink)] border border-[var(--ao-border)]'
            }`}
          >
            {badgeText}
          </span>
        )}
        {railCollapsed && showCount && (
          <span
            className="h-1.5 w-1.5 rounded-full bg-[var(--ao-brass)] shrink-0"
            aria-hidden="true"
          />
        )}
      </button>
      {describedBy && (
        // Sibling, not descendant: a node inside the button would be folded into its accessible name, which is
        // the exact defect this fixes. sr-only keeps it out of the visual layout while remaining announced.
        <span id={describedBy} className="sr-only">
          {`Badge: ${badgeText}`}
        </span>
      )}
      </React.Fragment>
    );
  };

  return (
    <aside
      aria-label={ariaLabel}
      className={`flex flex-col ${railCollapsed ? 'w-16' : 'w-64'} shrink-0 bg-[var(--ao-surface)] border-r border-[var(--ao-border)] h-full transition-colors ${className}`.trim()}
    >
      {(brandSlot || roleLabel || collapsible) && (
        <div
          className={`${
            railCollapsed ? 'px-2 items-center justify-center' : 'px-4'
          } py-3 border-b border-[var(--ao-border)] flex items-center justify-between gap-2`}
        >
          {!railCollapsed && (
            <div className="min-w-0 space-y-1">
              {brandSlot}
              {roleLabel && (
                <p className="text-xs font-semibold uppercase text-[var(--ao-muted)] truncate">
                  {roleLabel}
                </p>
              )}
            </div>
          )}
          {collapsible && (
            <button
              type="button"
              onClick={() => setRailCollapsed((prev) => !prev)}
              aria-label={railCollapsed ? 'Expand navigation rail' : 'Collapse navigation rail'}
              title={railCollapsed ? 'Expand navigation rail' : 'Collapse navigation rail'}
              className="ao-focus inline-flex items-center justify-center min-h-11 min-w-11 rounded-[var(--ao-radius-md)] text-[var(--ao-muted)] hover:bg-[var(--ao-hover-tint)] hover:text-[var(--ao-ink)] shrink-0"
            >
              {railCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      )}

      <nav aria-label={ariaLabel} className={`flex-1 ${railCollapsed ? 'px-2' : 'px-3'} py-3 space-y-3 overflow-y-auto`}>
        {sections.map((section, idx) => {
          const isGroupCollapsed = section.label ? Boolean(collapsedGroups[section.label]) : false;
          return (
            <div
              key={section.label ?? `section-${idx}`}
              className={idx > 0 ? 'pt-2 border-t border-[var(--ao-border)] space-y-1' : 'space-y-1'}
            >
              {section.label && !railCollapsed && (
                <button
                  type="button"
                  aria-expanded={!isGroupCollapsed}
                  onClick={() => toggleGroup(section.label!)}
                  className="ao-focus w-full min-h-11 px-2 flex items-center justify-between gap-2 text-xs font-semibold uppercase text-[var(--ao-muted)] hover:text-[var(--ao-ink)] rounded-[var(--ao-radius-sm)] text-left"
                >
                  <span className="truncate">{section.label}</span>
                  {isGroupCollapsed ? (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  )}
                </button>
              )}
              {(!isGroupCollapsed || railCollapsed) && (
                <div className="space-y-1">{section.items.map(renderItem)}</div>
              )}
            </div>
          );
        })}
      </nav>

      {footerSlot && !railCollapsed && (
        <div className="p-3 border-t border-[var(--ao-border)]">
          <div className="rounded-[var(--ao-radius-lg)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] p-3 text-xs text-[var(--ao-ink-soft)]">
            {footerSlot}
          </div>
        </div>
      )}
    </aside>
  );
}
