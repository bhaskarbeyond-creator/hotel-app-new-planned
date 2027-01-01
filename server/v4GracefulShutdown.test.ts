import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createGracefulShutdownController,
  type ShutdownTimerHandle,
} from './v4GracefulShutdown';

test('[SHUTDOWN-01] Module is zero-dependency pure TypeScript with no external npm imports', () => {
  const src = fs.readFileSync(
    path.join(path.resolve(import.meta.dirname, '..'), 'server', 'v4GracefulShutdown.ts'),
    'utf8'
  );
  assert.equal(/^\s*import\s/m.test(src), false);
  assert.equal(/\brequire\s*\(/.test(src), false);
  assert.equal(/\bNumber\s*\([^)]*paise/i.test(src), false);
});

test('[SHUTDOWN-02] Normal ordered drain flips readiness FIRST, closes HTTP server, runs ordered hooks (audit -> PG pool), and exits 0', async () => {
  const timeline: string[] = [];
  let idleDropped = false;
  let exitCalled: { code: number } | null = null;
  let activeTimers = 0;

  const fakeServer = {
    closeIdleConnections() {
      idleDropped = true;
      timeline.push('server_close_idle');
    },
    close(cb?: (err?: Error | null) => void) {
      assert.equal(controller.isDraining(), true, 'Readiness draining flag must flip BEFORE server.close');
      assert.equal(controller.isReady(), false, 'isReady() must be false BEFORE server.close');
      timeline.push('server_close_start');
      queueMicrotask(() => {
        timeline.push('server_closed');
        cb?.(null);
      });
    },
  };

  const fakePool = {
    async end() {
      timeline.push('pg_pool_end');
    },
  };

  const controller = createGracefulShutdownController({
    server: fakeServer,
    pgPool: fakePool,
    timeoutMs: 2_000,
    hooks: [
      {
        name: 'metrics_flush',
        order: 20,
        run: async () => {
          timeline.push('hook_metrics_flush');
        },
      },
      {
        name: 'audit_flush',
        order: 10,
        run: async () => {
          timeline.push('hook_audit_flush');
        },
      },
    ],
    onExit: (code) => {
      exitCalled = { code };
    },
    setTimeoutFn: (fn, ms) => {
      activeTimers += 1;
      const t = setTimeout(fn, ms);
      return t;
    },
    clearTimeoutFn: (h) => {
      activeTimers -= 1;
      clearTimeout(h as ReturnType<typeof setTimeout>);
    },
  });

  assert.equal(controller.isReady(), true);
  assert.equal(controller.isDraining(), false);
  assert.equal(controller.getState(), 'RUNNING');

  const releaseReq = controller.trackRequestStart();
  assert.equal(controller.getInFlightCount(), 1);
  releaseReq();
  releaseReq(); // idempotent release
  assert.equal(controller.getInFlightCount(), 0);

  const report = await controller.shutdown('SIGTERM');

  assert.equal(idleDropped, true);
  assert.equal(report.signal, 'SIGTERM');
  assert.equal(report.state, 'CLOSED');
  assert.equal(report.timedOut, false);
  assert.equal(report.exitCode, 0);
  assert.equal(report.serverClosed, true);
  assert.equal(report.hasHookFailures, false);
  assert.deepEqual(exitCalled, { code: 0 });
  assert.equal(activeTimers, 0, 'All timers must be cleared on clean drain');
  assert.deepEqual(timeline, [
    'server_close_idle',
    'server_close_start',
    'server_closed',
    'hook_audit_flush',
    'hook_metrics_flush',
    'pg_pool_end',
  ]);
  assert.deepEqual(
    report.hookOutcomes.map((h) => h.name),
    ['audit_flush', 'metrics_flush', 'pg_pool_end']
  );
});

test('[SHUTDOWN-03] Duplicate SIGTERM/SIGINT signals are idempotent (single-flight execution, same Promise, uninstall cleans listeners)', async () => {
  let hookRunCount = 0;
  let exitCallCount = 0;
  const emitter = new EventEmitter();

  const controller = createGracefulShutdownController({
    signalTarget: emitter,
    timeoutMs: 1_000,
    hooks: [
      {
        name: 'audit_flush',
        order: 10,
        run: async () => {
          hookRunCount += 1;
          await new Promise((r) => setTimeout(r, 15));
        },
      },
    ],
    onExit: () => {
      exitCallCount += 1;
    },
  });

  const uninstall = controller.installSignalHandlers();
  assert.equal(emitter.listenerCount('SIGTERM'), 1);
  assert.equal(emitter.listenerCount('SIGINT'), 1);

  const p1 = controller.shutdown('SIGTERM');
  const p2 = controller.shutdown('SIGINT');
  const p3 = controller.shutdown('SIGTERM');

  // Fire duplicate OS signal on emitter too
  emitter.emit('SIGINT');

  assert.equal(p1, p2);
  assert.equal(p2, p3);

  const report = await p1;
  assert.equal(hookRunCount, 1);
  assert.equal(exitCallCount, 1);
  assert.equal(report.signal, 'SIGTERM');
  assert.equal(report.duplicateSignalsIgnored, 3);
  assert.equal(controller.getDuplicateSignalsIgnored(), 3);

  uninstall();
  assert.equal(emitter.listenerCount('SIGTERM'), 0);
  assert.equal(emitter.listenerCount('SIGINT'), 0);
});

test('[SHUTDOWN-04] Hung server.close or hung cleanup hook triggers bounded timeout -> exit code 1 and force-closes connections', async () => {
  let forceClosedAll = false;
  let exitCodeReceived: number | null = null;
  let unrefCalled = false;
  let pendingCallbacks: Array<() => void> = [];

  const hungServer = {
    close(_cb?: (err?: Error | null) => void) {
      // Never invokes callback -> simulates hung keep-alive/long-poll request
    },
    closeAllConnections() {
      forceClosedAll = true;
    },
  };

  const controller = createGracefulShutdownController({
    server: hungServer,
    pgPool: {
      end: async () => {
        // Should not hang past timeout
      },
    },
    timeoutMs: 25,
    onExit: (code) => {
      exitCodeReceived = code;
    },
    setTimeoutFn: (fn, _ms): ShutdownTimerHandle => {
      const wrapped = () => {
        pendingCallbacks = pendingCallbacks.filter((cb) => cb !== wrapped);
        fn();
      };
      pendingCallbacks.push(wrapped);
      return {
        unref: () => {
          unrefCalled = true;
        },
      };
    },
    clearTimeoutFn: () => {
      pendingCallbacks = [];
    },
  });

  const promise = controller.shutdown('SIGTERM');
  assert.equal(unrefCalled, true, 'Watchdog timer must be unref()ed');
  assert.equal(pendingCallbacks.length, 1);

  // Deterministically fire the timeout watchdog without real sleeping
  pendingCallbacks[0]();
  const report = await promise;

  assert.equal(forceClosedAll, true);
  assert.equal(report.timedOut, true);
  assert.equal(report.state, 'TIMED_OUT');
  assert.equal(report.exitCode, 1);
  assert.equal(exitCodeReceived, 1);
  assert.equal(pendingCallbacks.length, 0);
});

test('[SHUTDOWN-05] Hung cleanup hook times out -> exit code 1 cleanly without leaked timers', async () => {
  let exitCodeReceived: number | null = null;
  const activeHandles = new Set<ReturnType<typeof setTimeout>>();
  // Simulates a hung open socket/I/O resource keeping the event loop alive until shutdown forces exit
  const hungIoKeepAlive = setInterval(() => {}, 5_000);

  const controller = createGracefulShutdownController({
    timeoutMs: 20,
    hooks: [
      {
        name: 'hung_audit_flush',
        order: 10,
        run: () => new Promise<void>(() => {
          // Intentionally never resolves
        }),
      },
    ],
    onExit: (code) => {
      exitCodeReceived = code;
      clearInterval(hungIoKeepAlive);
    },
    setTimeoutFn: (fn, ms) => {
      const id = setTimeout(() => {
        activeHandles.delete(id);
        fn();
      }, ms);
      activeHandles.add(id);
      return id;
    },
    clearTimeoutFn: (h) => {
      const id = h as ReturnType<typeof setTimeout>;
      activeHandles.delete(id);
      clearTimeout(id);
    },
  });

  const report = await controller.shutdown('SIGINT');
  clearInterval(hungIoKeepAlive);
  assert.equal(report.timedOut, true);
  assert.equal(report.state, 'TIMED_OUT');
  assert.equal(report.exitCode, 1);
  assert.equal(exitCodeReceived, 1);
  assert.equal(activeHandles.size, 0, 'Zero timers may remain active after timeout');
});

test('[SHUTDOWN-06] Failing cleanup hook is isolated so remaining hooks (including pgPool.end) still execute', async () => {
  const executed: string[] = [];
  const loggedErrors: Array<{ hook?: unknown; error?: unknown }> = [];
  let activeTimers = 0;

  const controller = createGracefulShutdownController({
    pgPool: {
      end: async () => {
        executed.push('pg_pool_end');
      },
    },
    hooks: [
      {
        name: 'audit_flush',
        order: 10,
        run: async () => {
          executed.push('audit_flush');
          throw new Error('Disk write EROFS');
        },
      },
      {
        name: 'telemetry_flush',
        order: 20,
        run: async () => {
          executed.push('telemetry_flush');
        },
      },
    ],
    exitCodeOnHookFailure: 1,
    logger: {
      error: (meta) => {
        loggedErrors.push(meta);
      },
    },
    onExit: () => {},
    setTimeoutFn: (fn, ms) => {
      activeTimers += 1;
      return setTimeout(fn, ms);
    },
    clearTimeoutFn: (h) => {
      activeTimers -= 1;
      clearTimeout(h as ReturnType<typeof setTimeout>);
    },
  });

  const report = await controller.shutdown('SIGTERM');

  assert.deepEqual(executed, ['audit_flush', 'telemetry_flush', 'pg_pool_end']);
  assert.equal(report.timedOut, false);
  assert.equal(report.state, 'CLOSED');
  assert.equal(report.hasHookFailures, true);
  assert.equal(report.exitCode, 1);
  assert.equal(activeTimers, 0);
  assert.equal(loggedErrors.length, 1);
  assert.equal(loggedErrors[0]?.hook, 'audit_flush');
  assert.equal(report.hookOutcomes[0]?.ok, false);
  assert.equal(report.hookOutcomes[0]?.errorMessage, 'Disk write EROFS');
  assert.equal(report.hookOutcomes[1]?.ok, true);
  assert.equal(report.hookOutcomes[2]?.ok, true);
});
