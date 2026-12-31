/**
 * AtithiOps V14.52 — Reusable Race-Safe Pilot Ops Data Hook (`usePilotOpsResource`)
 *
 * Hardened pattern for Waves B–F:
 *   - `sessionGenRef` increments whenever `authToken` changes or clears, immediately wiping
 *     prior-session data so cross-account leakage is impossible.
 *   - Monotonic `requestGenRef` discards out-of-order responses within the same session.
 *   - Strict `zod/mini` schema validation (fail-closed -> `'error'` state with `INVALID_RESPONSE_SCHEMA`).
 *   - Honest status union: `'idle' | 'loading' | 'live' | 'preview' | 'error'`.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PilotOpsResult } from '../domain/pilotOpsClient';

export type PilotOpsResourceStatus = 'idle' | 'loading' | 'live' | 'preview' | 'error';

export interface SafeParseSchema<T> {
  safeParse: (input: unknown) => { success: true; data: T } | { success: false };
}

export interface UsePilotOpsResourceOptions<T> {
  authToken?: string | null;
  enabled?: boolean;
  /** Optional dependency key (e.g. selected bookingId) that triggers a clean refetch. */
  resourceKey?: string | null;
  loader: (authToken: string) => Promise<PilotOpsResult<T>>;
  /** Optional `zod/mini` schema for double-checking loaded payloads fail-closed. */
  schema?: SafeParseSchema<T>;
  previewData?: T | null;
}

export interface PilotOpsResourceState<T> {
  status: PilotOpsResourceStatus;
  data: T | null;
  error: string | null;
  errorCode: string | null;
  lastLoadedAt: string | null;
  reload: () => void;
  isLive: boolean;
  isPreview: boolean;
}

/**
 * Pure race-guard helper: only apply an async response if BOTH session and request generations
 * still match the latest values.
 */
export function shouldApplyResourceResponse(
  currentSessionGen: number,
  capturedSessionGen: number,
  currentRequestGen: number,
  capturedRequestGen: number
): boolean {
  return currentSessionGen === capturedSessionGen && currentRequestGen === capturedRequestGen;
}

export function resolveFailedResourceOutcome<T>(
  res: Extract<PilotOpsResult<T>, { ok: false }>,
  previewData: T | null
): {
  status: PilotOpsResourceStatus;
  data: T | null;
  error: string;
  errorCode: string;
  lastLoadedAt: null;
} {
  if (res.mode === 'OFFLINE' && previewData !== null) {
    return {
      status: 'preview',
      data: previewData,
      error: res.error,
      errorCode: res.code,
      lastLoadedAt: null,
    };
  }

  const fallbackError =
    res.status === 401
      ? 'Session expired or unauthorized — sign in again to load live records'
      : res.status === 503
        ? 'Live service temporarily unavailable — retry in a moment'
        : res.status === 0
          ? 'Unable to reach server — check connection and retry'
          : 'Request failed';

  return {
    status: 'error',
    data: null,
    error: res.error || fallbackError,
    errorCode: res.code || `HTTP_${res.status}`,
    lastLoadedAt: null,
  };
}

export function usePilotOpsResource<T>({
  authToken,
  enabled = true,
  resourceKey = null,
  loader,
  schema,
  previewData = null,
}: UsePilotOpsResourceOptions<T>): PilotOpsResourceState<T> {
  const sessionGenRef = useRef(0);
  const requestGenRef = useRef(0);
  const loaderRef = useRef(loader);
  const schemaRef = useRef(schema);
  const previewRef = useRef<T | null>(previewData);
  const [reloadTick, setReloadTick] = useState(0);

  loaderRef.current = loader;
  schemaRef.current = schema;
  previewRef.current = previewData;

  const [state, setState] = useState<{
    status: PilotOpsResourceStatus;
    data: T | null;
    error: string | null;
    errorCode: string | null;
    lastLoadedAt: string | null;
  }>(() => ({
    status: previewData !== null ? 'preview' : 'idle',
    data: previewData,
    error: null,
    errorCode: null,
    lastLoadedAt: null,
  }));

  useEffect(() => {
    const nextSessionGen = ++sessionGenRef.current;
    // Immediately clear prior-session data when authToken or resource identity changes
    if (!authToken || !enabled) {
      requestGenRef.current += 1;
      setState({
        status: previewRef.current !== null ? 'preview' : 'idle',
        data: previewRef.current,
        error: null,
        errorCode: null,
        lastLoadedAt: null,
      });
      return;
    }

    const reqGen = ++requestGenRef.current;
    setState({
      status: 'loading',
      data: null,
      error: null,
      errorCode: null,
      lastLoadedAt: null,
    });

    void (async () => {
      let res: PilotOpsResult<T>;
      try {
        res = await loaderRef.current(authToken);
      } catch {
        if (!shouldApplyResourceResponse(sessionGenRef.current, nextSessionGen, requestGenRef.current, reqGen)) {
          return;
        }
        setState(
          resolveFailedResourceOutcome(
            {
              ok: false,
              mode: 'OFFLINE',
              status: 0,
              code: 'NETWORK_ERROR',
              error: 'Unable to reach server — check connection and retry',
            },
            previewRef.current
          )
        );
        return;
      }

      if (!shouldApplyResourceResponse(sessionGenRef.current, nextSessionGen, requestGenRef.current, reqGen)) {
        return;
      }

      if (!res.ok) {
        setState(resolveFailedResourceOutcome(res, previewRef.current));
        return;
      }

      let validatedData = res.data;
      if (schemaRef.current) {
        const check = schemaRef.current.safeParse(res.data);
        if (!check.success) {
          setState({
            status: 'error',
            data: null,
            error: 'Unexpected response format from server',
            errorCode: 'INVALID_RESPONSE_SCHEMA',
            lastLoadedAt: null,
          });
          return;
        }
        validatedData = check.data;
      }

      setState({
        status: 'live',
        data: validatedData,
        error: null,
        errorCode: null,
        lastLoadedAt: new Date().toISOString(),
      });
    })();
  }, [authToken, enabled, resourceKey, reloadTick]);

  const reload = useCallback(() => {
    setReloadTick((n) => n + 1);
  }, []);

  return {
    ...state,
    reload,
    isLive: state.status === 'live',
    isPreview: state.status === 'preview',
  };
}
