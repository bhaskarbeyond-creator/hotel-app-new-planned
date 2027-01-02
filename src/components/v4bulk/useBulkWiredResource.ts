/**
 * AtithiOps V4 — Bulk WIRED cohort (E1–E6) read-state hook.
 *
 * Honest state machine only. This hook has NO seeded value, NO `previewData`, and NO catch that
 * synthesises rows: a read that has not succeeded renders as its own state.
 *
 *   idle          no auth material yet (never renders placeholder data)
 *   loading       request in flight
 *   live          schema-valid payload present (may legitimately be an empty page)
 *   error         typed failure union from gm25RequestJson (401 / 403 / 503 / INVALID_RESPONSE / OFFLINE)
 *
 * Stale-response protection uses the shared `sessionGenRef` generation counter, so a slow read
 * from a previous session can never paint over the current one.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createSessionGenRef,
  type Gm25AdapterRequestContext,
  type Gm25ApiFailure,
  type Gm25ApiResult,
} from '../../domain/gm25/gm25HttpCore';

export type BulkWiredResourceState<T> =
  | { readonly phase: 'idle' }
  | { readonly phase: 'loading' }
  | { readonly phase: 'live'; readonly data: T; readonly nextCursor: string | null }
  | { readonly phase: 'error'; readonly failure: Gm25ApiFailure };

export interface UseBulkWiredResourceArgs<T> {
  readonly enabled: boolean;
  /** `cursor` is the server-issued keyset token from the previous page, or null for page one. */
  readonly fetcher: (context: Gm25AdapterRequestContext, cursor: string | null) => Promise<Gm25ApiResult<T>>;
  /** Reads the keyset cursor out of a successful page so `Load more` can continue it. */
  readonly getCursor?: (data: T) => string | null;
}

export function useBulkWiredResource<T>(args: UseBulkWiredResourceArgs<T>) {
  const { enabled, fetcher, getCursor } = args;
  const [state, setState] = useState<BulkWiredResourceState<T>>({ phase: 'idle' });
  const [appending, setAppending] = useState(false);
  const generation = useRef(createSessionGenRef());
  const mounted = useRef(true);
  const cursorRef = useRef<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(
    async (mode: 'replace' | 'append') => {
      if (!enabled) {
        setState({ phase: 'idle' });
        return;
      }
      const gen = generation.current.current;
      if (mode === 'append') setAppending(true);
      else setState({ phase: 'loading' });

      const context: Gm25AdapterRequestContext = { sessionGenRef: generation.current };
      const result = await fetcher(context, mode === 'append' ? cursorRef.current : null);

      if (!mounted.current || generation.current.current !== gen) return;
      setAppending(false);

      if (!result.ok) {
        setState({ phase: 'error', failure: result });
        return;
      }
      const next = getCursor ? getCursor(result.data) : null;
      if (mode === 'append') {
        cursorRef.current = next;
        setState((prev) =>
          prev.phase === 'live'
            ? { phase: 'live', data: mergePage(prev.data, result.data, next), nextCursor: next }
            : { phase: 'live', data: result.data, nextCursor: next }
        );
        return;
      }
      cursorRef.current = next;
      setState({ phase: 'live', data: result.data, nextCursor: next });
    },
    [enabled, fetcher, getCursor]
  );

  useEffect(() => {
    cursorRef.current = null;
    void run('replace');
  }, [run]);

  const refresh = useCallback(() => {
    generation.current.bump();
    cursorRef.current = null;
    void run('replace');
  }, [run]);

  const loadMore = useCallback(() => {
    if (!cursorRef.current || appending) return;
    void run('append');
  }, [run, appending]);

  return { state, refreshing: state.phase === 'loading', appending, refresh, loadMore };
}

/**
 * Only list-shaped payloads merge across pages; the metric payload (E4) is a single object and is
 * replaced wholesale. Kept structural so a page schema cannot accidentally double-append.
 */
function mergePage<T>(previous: T, incoming: T, nextCursor: string | null): T {
  if (
    previous &&
    incoming &&
    typeof previous === 'object' &&
    typeof incoming === 'object' &&
    Array.isArray((previous as { items?: unknown }).items) &&
    Array.isArray((incoming as { items?: unknown }).items)
  ) {
  const prevItems = (previous as unknown as { items: unknown[] }).items;
  const newItems = (incoming as unknown as { items: unknown[] }).items;
  const seen = new Set(prevItems.map((row) => JSON.stringify(row)));
  const merged = [...prevItems, ...newItems.filter((row) => !seen.has(JSON.stringify(row)))];
  return { ...(incoming as Record<string, unknown>), items: merged, nextCursor } as T;
  }
  return incoming;
}

/** Role gate mirroring the mounted routes' own RBAC, so the UI never implies access it lacks. */
export function hasBulkWiredRole(
  userRole: string | null | undefined,
  allowed: readonly string[]
): boolean {
  return Boolean(userRole && allowed.includes(userRole));
}
