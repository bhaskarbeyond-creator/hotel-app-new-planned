/**
 * AtithiOps V4 — Graceful Shutdown & Connection Drain Orchestrator
 *
 * Pure, zero-dependency operational lifecycle manager (`node:*` runtime-compatible,
 * zero external npm deps, injectable clocks/timers/signals/exit handler for deterministic testing):
 *   1. Idempotent single-flight `SIGTERM` / `SIGINT` / manual shutdown handling.
 *   2. Flips readiness draining flag (`isDraining() === true`, `isReady() === false`) FIRST
 *      before closing listeners or running cleanup hooks.
 *   3. Stops accepting new HTTP connections (`server.close()` + `closeIdleConnections?.()`)
 *      and drains in-flight requests within a bounded timeout.
 *   4. Executes ordered cleanup hooks (e.g. `order: 10` audit flush -> `order: 20` PG pool end)
 *      with strict error isolation so one failing hook never blocks subsequent hooks.
 *   5. Forces exit code `1` on drain/cleanup timeout, closes lingering keep-alive sockets,
 *      and clears ALL timers cleanly on normal completion (zero leaked timers).
 */

export type ShutdownSignal = 'SIGTERM' | 'SIGINT' | 'MANUAL';

export type ShutdownLifecycleState =
  | 'RUNNING'
  | 'DRAINING'
  | 'CLOSED'
  | 'TIMED_OUT';

export interface ShutdownHttpServerLike {
  close(callback?: (err?: Error | null) => void): unknown;
  closeIdleConnections?: () => void;
  closeAllConnections?: () => void;
}

export interface ShutdownPgPoolLike {
  end(): Promise<void> | void;
}

export interface ShutdownCleanupHook {
  readonly name: string;
  /** Lower numbers execute earlier (e.g., 10 = audit flush, 20 = pgPool.end). */
  readonly order?: number;
  readonly run: (signal: ShutdownSignal) => Promise<void> | void;
}

export interface ShutdownHookOutcome {
  readonly name: string;
  readonly order: number;
  readonly ok: boolean;
  readonly durationMs: number;
  readonly errorMessage: string | null;
}

export interface ShutdownReport {
  readonly signal: ShutdownSignal;
  readonly state: ShutdownLifecycleState;
  readonly timedOut: boolean;
  readonly exitCode: number;
  readonly duplicateSignalsIgnored: number;
  readonly serverClosed: boolean;
  readonly serverCloseError: string | null;
  readonly hookOutcomes: readonly ShutdownHookOutcome[];
  readonly hasHookFailures: boolean;
  readonly durationMs: number;
}

export interface ShutdownLoggerLike {
  info?: (meta: Record<string, unknown>, msg: string) => void;
  warn?: (meta: Record<string, unknown>, msg: string) => void;
  error?: (meta: Record<string, unknown>, msg: string) => void;
}

export interface ShutdownTimerHandle {
  unref?: () => unknown;
}

export interface SignalTargetLike {
  on(event: 'SIGTERM' | 'SIGINT', listener: () => void): unknown;
  off?(event: 'SIGTERM' | 'SIGINT', listener: () => void): unknown;
  removeListener?(event: 'SIGTERM' | 'SIGINT', listener: () => void): unknown;
}

export interface GracefulShutdownOptions {
  readonly server?: ShutdownHttpServerLike | null;
  readonly pgPool?: ShutdownPgPoolLike | null;
  readonly hooks?: readonly ShutdownCleanupHook[];
  /** Maximum total milliseconds allowed for HTTP drain + ordered hooks before forcing exit code 1. */
  readonly timeoutMs?: number;
  /** Exit code emitted on normal clean completion (default `0`). */
  readonly cleanExitCode?: number;
  /** Optional exit code override if any cleanup hook failed without timing out (default `0`). */
  readonly exitCodeOnHookFailure?: number;
  /** Exit handler (defaults to `process.exit`). Inject in tests to avoid killing runner. */
  readonly onExit?: (code: number, report: ShutdownReport) => void;
  /** Optional process signal emitter (defaults to `process`). */
  readonly signalTarget?: SignalTargetLike;
  readonly logger?: ShutdownLoggerLike;
  readonly nowMs?: () => number;
  readonly setTimeoutFn?: (fn: () => void, ms: number) => ShutdownTimerHandle;
  readonly clearTimeoutFn?: (handle: ShutdownTimerHandle) => void;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const MIN_TIMEOUT_MS = 10;
const MAX_TIMEOUT_MS = 120_000;

function sanitizeErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message.slice(0, 240) || err.name;
  }
  if (typeof err === 'string') {
    return err.slice(0, 240);
  }
  return 'Unknown error';
}

export interface GracefulShutdownController {
  isDraining(): boolean;
  isReady(): boolean;
  getState(): ShutdownLifecycleState;
  getInFlightCount(): number;
  getDuplicateSignalsIgnored(): number;
  trackRequestStart(): () => void;
  shutdown(signal?: ShutdownSignal): Promise<ShutdownReport>;
  installSignalHandlers(): () => void;
}

export function createGracefulShutdownController(
  options: GracefulShutdownOptions = {}
): GracefulShutdownController {
  const rawTimeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (
    typeof rawTimeout !== 'number' ||
    !Number.isFinite(rawTimeout) ||
    rawTimeout < MIN_TIMEOUT_MS ||
    rawTimeout > MAX_TIMEOUT_MS
  ) {
    throw new RangeError(`timeoutMs must be between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`);
  }
  const timeoutMs = Math.trunc(rawTimeout);
  const cleanExitCode = options.cleanExitCode ?? 0;
  const exitCodeOnHookFailure = options.exitCodeOnHookFailure ?? cleanExitCode;

  const nowMs = options.nowMs ?? (() => Date.now());
  const setTimeoutFn: (fn: () => void, ms: number) => ShutdownTimerHandle =
    options.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimeoutFn: (handle: ShutdownTimerHandle) => void =
    options.clearTimeoutFn ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const onExit =
    options.onExit ??
    ((code: number) => {
      process.exit(code);
    });
  const logger = options.logger;

  // Assemble ordered hooks: user hooks + pgPool.end() at default order 100
  const assembledHooks: Array<Required<ShutdownCleanupHook> & { readonly index: number }> = [];
  if (Array.isArray(options.hooks)) {
    options.hooks.forEach((h, idx) => {
      assembledHooks.push({
        name: h.name,
        order: typeof h.order === 'number' && Number.isFinite(h.order) ? h.order : 50,
        run: h.run,
        index: idx,
      });
    });
  }
  if (options.pgPool) {
    assembledHooks.push({
      name: 'pg_pool_end',
      order: 100,
      run: async () => {
        await options.pgPool!.end();
      },
      index: assembledHooks.length,
    });
  }
  assembledHooks.sort((a, b) => (a.order !== b.order ? a.order - b.order : a.index - b.index));

  let state: ShutdownLifecycleState = 'RUNNING';
  let inFlightRequests = 0;
  let duplicateSignalsIgnored = 0;
  let activeShutdownPromise: Promise<ShutdownReport> | null = null;
  let installedHandlers: Array<{ event: 'SIGTERM' | 'SIGINT'; fn: () => void }> | null = null;

  function trackRequestStart(): () => void {
    inFlightRequests += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (inFlightRequests > 0) {
        inFlightRequests -= 1;
      }
    };
  }

  function closeHttpServer(): Promise<{ readonly closed: boolean; readonly error: string | null }> {
    const srv = options.server;
    if (!srv) {
      return Promise.resolve({ closed: true, error: null });
    }
    return new Promise((resolve) => {
      let settled = false;
      const done = (closed: boolean, error: string | null) => {
        if (settled) return;
        settled = true;
        resolve({ closed, error });
      };

      try {
        // Drop idle keep-alive sockets immediately so active drain focuses on real requests
        srv.closeIdleConnections?.();
        srv.close((err?: Error | null) => {
          if (err) {
            done(false, sanitizeErrorMessage(err));
          } else {
            done(true, null);
          }
        });
      } catch (err) {
        done(false, sanitizeErrorMessage(err));
      }
    });
  }

  async function executeShutdownWork(
    signal: ShutdownSignal,
    startedAtMs: number,
    isTimedOut: () => boolean
  ): Promise<Omit<ShutdownReport, 'duplicateSignalsIgnored'>> {
    // 1. Stop accepting new HTTP connections and wait for active drain
    const closeResult = await closeHttpServer();
    if (isTimedOut()) {
      return Object.freeze({
        signal,
        state: 'TIMED_OUT',
        timedOut: true,
        exitCode: 1,
        serverClosed: closeResult.closed,
        serverCloseError: closeResult.error,
        hookOutcomes: Object.freeze([]),
        hasHookFailures: false,
        durationMs: Math.max(0, nowMs() - startedAtMs),
      });
    }

    // 2. Run ordered cleanup hooks with per-hook error isolation
    const hookOutcomes: ShutdownHookOutcome[] = [];
    for (const hook of assembledHooks) {
      if (isTimedOut()) {
        break;
      }
      const hookStart = nowMs();
      try {
        await hook.run(signal);
        hookOutcomes.push(
          Object.freeze({
            name: hook.name,
            order: hook.order,
            ok: true,
            durationMs: Math.max(0, nowMs() - hookStart),
            errorMessage: null,
          })
        );
      } catch (err) {
        const errorMessage = sanitizeErrorMessage(err);
        logger?.error?.({ hook: hook.name, error: errorMessage }, 'shutdown_hook_failed');
        hookOutcomes.push(
          Object.freeze({
            name: hook.name,
            order: hook.order,
            ok: false,
            durationMs: Math.max(0, nowMs() - hookStart),
            errorMessage,
          })
        );
      }
    }

    const timedOut = isTimedOut();
    const hasHookFailures = hookOutcomes.some((h) => !h.ok);
    const finalState: ShutdownLifecycleState = timedOut ? 'TIMED_OUT' : 'CLOSED';
    const exitCode = timedOut
      ? 1
      : hasHookFailures || !closeResult.closed
        ? exitCodeOnHookFailure
        : cleanExitCode;

    return Object.freeze({
      signal,
      state: finalState,
      timedOut,
      exitCode,
      serverClosed: closeResult.closed,
      serverCloseError: closeResult.error,
      hookOutcomes: Object.freeze(hookOutcomes),
      hasHookFailures,
      durationMs: Math.max(0, nowMs() - startedAtMs),
    });
  }

  function shutdown(signal: ShutdownSignal = 'SIGTERM'): Promise<ShutdownReport> {
    if (activeShutdownPromise !== null) {
      duplicateSignalsIgnored += 1;
      logger?.warn?.(
        { signal, duplicateSignalsIgnored },
        'duplicate_shutdown_signal_ignored'
      );
      return activeShutdownPromise;
    }

    // Step 1: Flip readiness/draining flag FIRST before any async work
    state = 'DRAINING';
    const startedAtMs = nowMs();
    logger?.info?.({ signal, timeoutMs }, 'graceful_shutdown_started');

    activeShutdownPromise = new Promise<ShutdownReport>((resolve) => {
      let finalized = false;
      let timedOutFlag = false;
      let watchdogTimer: ShutdownTimerHandle | null = null;

      const finalize = (baseReport: Omit<ShutdownReport, 'duplicateSignalsIgnored'>) => {
        if (finalized) return;
        finalized = true;

        if (watchdogTimer !== null) {
          clearTimeoutFn(watchdogTimer);
          watchdogTimer = null;
        }

        state = baseReport.state;
        const fullReport: ShutdownReport = Object.freeze({
          ...baseReport,
          duplicateSignalsIgnored,
        });

        try {
          onExit(fullReport.exitCode, fullReport);
        } finally {
          resolve(fullReport);
        }
      };

      // Bounded drain watchdog: forces exit code 1 on hung HTTP close or cleanup hook
      watchdogTimer = setTimeoutFn(() => {
        watchdogTimer = null;
        timedOutFlag = true;
        try {
          options.server?.closeAllConnections?.();
        } catch (err) {
          const code =
            typeof err === 'object' && err !== null && 'code' in err
              ? String((err as { code?: unknown }).code)
              : '';
          console.error('[v4GracefulShutdown] closeAllConnections failed code=' + (/^[A-Za-z0-9_]{1,32}$/.test(code) ? code : 'UNKNOWN'));
        }
        logger?.error?.({ signal, timeoutMs }, 'graceful_shutdown_timed_out');
        finalize({
          signal,
          state: 'TIMED_OUT',
          timedOut: true,
          exitCode: 1,
          serverClosed: false,
          serverCloseError: 'Shutdown drain timed out',
          hookOutcomes: Object.freeze([]),
          hasHookFailures: false,
          durationMs: Math.max(0, nowMs() - startedAtMs),
        });
      }, timeoutMs);

      watchdogTimer.unref?.();

      void executeShutdownWork(signal, startedAtMs, () => timedOutFlag).then(
        (report) => {
          finalize(report);
        },
        (unexpectedErr) => {
          finalize({
            signal,
            state: timedOutFlag ? 'TIMED_OUT' : 'CLOSED',
            timedOut: timedOutFlag,
            exitCode: 1,
            serverClosed: false,
            serverCloseError: sanitizeErrorMessage(unexpectedErr),
            hookOutcomes: Object.freeze([]),
            hasHookFailures: true,
            durationMs: Math.max(0, nowMs() - startedAtMs),
          });
        }
      );
    });

    return activeShutdownPromise;
  }

  function installSignalHandlers(): () => void {
    const target: SignalTargetLike = options.signalTarget ?? process;
    if (installedHandlers !== null) {
      return () => uninstallSignalHandlers();
    }

    const onSigTerm = () => {
      void shutdown('SIGTERM');
    };
    const onSigInt = () => {
      void shutdown('SIGINT');
    };

    installedHandlers = [
      { event: 'SIGTERM', fn: onSigTerm },
      { event: 'SIGINT', fn: onSigInt },
    ];
    target.on('SIGTERM', onSigTerm);
    target.on('SIGINT', onSigInt);

    return () => uninstallSignalHandlers();
  }

  function uninstallSignalHandlers(): void {
    if (!installedHandlers) return;
    const target: SignalTargetLike = options.signalTarget ?? process;
    for (const { event, fn } of installedHandlers) {
      if (typeof target.off === 'function') {
        target.off(event, fn);
      } else if (typeof target.removeListener === 'function') {
        target.removeListener(event, fn);
      }
    }
    installedHandlers = null;
  }

  return Object.freeze({
    isDraining: () => state !== 'RUNNING',
    isReady: () => state === 'RUNNING',
    getState: () => state,
    getInFlightCount: () => inFlightRequests,
    getDuplicateSignalsIgnored: () => duplicateSignalsIgnored,
    trackRequestStart,
    shutdown,
    installSignalHandlers,
  });
}
