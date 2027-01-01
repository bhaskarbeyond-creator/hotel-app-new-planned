import type { DraftPrimitive } from '../../domain/waveCLocaleDraftPreserver';

/**
 * Minimal bridge between `WaveCDestinationRoute` and a stateful form shell so
 * unsaved edits survive a locale switch (`en/te/hi/ta/kn`) without persisting
 * any PII. The route snapshots the registered handle's dirty fields via
 * `WaveCLocaleDraftPreserver` (server-mirrored strict contract: PII/secret
 * keys and values stripped, TTL <= 30m, optimistic version, in-memory only),
 * and hands them back to the freshly mounted shell through the
 * `draftRestore` prop. Shells clear the snapshot via `onDraftCommitted` after
 * a confirmed successful write.
 */
export interface WaveCDraftHandle {
  /** True while the shell holds unsaved edits worth preserving. */
  isDirty(): boolean;
  /** Non-PII field snapshot to preserve (secrets are excluded by the shell itself too). */
  exportFields(): Record<string, DraftPrimitive>;
}

export interface WaveCDraftBridge {
  register(handle: WaveCDraftHandle | null): void;
  current(): WaveCDraftHandle | null;
}

export function createWaveCDraftBridge(): WaveCDraftBridge {
  let handle: WaveCDraftHandle | null = null;
  return {
    register(next) {
      handle = next;
    },
    current() {
      return handle;
    },
  };
}

/** Payload passed down to a remounted shell so it can rehydrate dirty edits. */
export interface WaveCDraftRestore {
  fields: Record<string, DraftPrimitive>;
  savedInLocale: string;
}

/** Optional draft-preservation props accepted by stateful Wave C form shells. */
export interface WaveCDraftExtras {
  draftBridge?: WaveCDraftBridge;
  draftRestore?: WaveCDraftRestore | null;
  /** Called by the shell after a confirmed successful write so the route can clear the snapshot. */
  onDraftCommitted?: () => void;
}
