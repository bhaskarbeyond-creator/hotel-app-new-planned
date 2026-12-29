/**
 * Pure TypeScript bindings between live ProductShellView tab/panel IDs
 * and canonical navigation manifest destination IDs.
 */
import { NAVIGATION_MANIFEST, NAVIGATION_MODULES_BY_SURFACE } from './manifest';
import type { AppSurface } from './types';

export interface LegacyTabBinding {
  readonly surface: AppSurface;
  readonly legacyTabId: string;
  readonly destinationId: string;
  readonly moduleId: string;
}

const ALL_BINDINGS: readonly LegacyTabBinding[] = NAVIGATION_MANIFEST.flatMap((mod) =>
  mod.destinations
    .filter((dest): dest is typeof dest & { legacyTabId: string } => typeof dest.legacyTabId === 'string')
    .map((dest) => ({
      surface: dest.surface,
      legacyTabId: dest.legacyTabId,
      destinationId: dest.id,
      moduleId: dest.moduleId,
    }))
);

export const LEGACY_TAB_BINDINGS: readonly LegacyTabBinding[] = ALL_BINDINGS;

/**
 * Resolves a live ProductShellView tab/panel ID to its canonical manifest destination ID for a surface.
 */
export function resolveLegacyTabToDestinationId(
  surface: AppSurface,
  legacyTabId: string
): string | null {
  const mods = NAVIGATION_MODULES_BY_SURFACE[surface] ?? [];
  for (const mod of mods) {
    for (const dest of mod.destinations) {
      if (dest.legacyTabId === legacyTabId) {
        return dest.id;
      }
    }
  }
  return null;
}

/**
 * Resolves a canonical manifest destination ID back to its live ProductShellView tab/panel ID.
 */
export function resolveDestinationIdToLegacyTab(destinationId: string): string | null {
  for (const binding of ALL_BINDINGS) {
    if (binding.destinationId === destinationId) {
      return binding.legacyTabId;
    }
  }
  return null;
}
