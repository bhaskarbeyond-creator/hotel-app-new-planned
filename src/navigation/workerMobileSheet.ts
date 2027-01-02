import { getVisibleRailModules } from './selectors';
import type { AppSurface } from './types';

type RailTarget = { readonly id: string; readonly disabled?: boolean };

/**
 * Worker-only, live manifest × authorized shell rail join. A destination
 * with no selectable shell binding fails closed instead of becoming a dead
 * button or falling back to the worker's default view.
 */
export function getWorkerMobileSheetModules(
  surface: AppSurface | null | undefined,
  railItems: readonly RailTarget[],
) {
  if (surface !== 'WORKER') return [];
  const selectable = new Set(railItems.filter((item) => !item.disabled).map((item) => item.id));
  return getVisibleRailModules(surface).flatMap((mod) => {
    const destinations = mod.destinations.flatMap((dest) =>
      dest.surface === surface && dest.legacyTabId && selectable.has(dest.legacyTabId)
        ? [{ id: dest.id, label: dest.label, targetNavId: dest.legacyTabId }]
        : []
    );
    return destinations.length ? [{ id: mod.id, label: mod.label, destinations }] : [];
  });
}
