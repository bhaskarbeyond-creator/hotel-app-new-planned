import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import {
  createHealthReadinessGuard,
  type HealthReadinessGuardOptions,
  type HealthRequestLike,
  type HealthResponseLike,
} from './v4HealthReadinessGuard';

interface RecordedResponse extends HealthResponseLike {
  headers: Record<string, string>;
  body: string;
  endedSynchronously: boolean;
}

function createMockResponse(): RecordedResponse {
  const headers: Record<string, string> = {};
  const res: RecordedResponse = {
    statusCode: 0,
    headersSent: false,
    writableEnded: false,
    headers,
    body: '',
    endedSynchronously: false,
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    end(chunk?: string) {
      if (typeof chunk === 'string') {
        res.body += chunk;
      }
      res.headersSent = true;
      res.writableEnded = true;
      res.endedSynchronously = true;
    },
  };
  return res;
}

async function withHttpServer<T>(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
  fn: (baseUrl: string) => Promise<T>
): Promise<T> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object', 'ephemeral server address must exist');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    return await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('server/v4HealthReadinessGuard', () => {
  it('returns 200 OK across /livez, /readyz, and /startupz when healthy with verified DB and migration version', async () => {
    const signals = new EventEmitter();
    let pingCount = 0;
    let migrationCount = 0;

    const guard = createHealthReadinessGuard({
      signalSource: signals,
      dbPingTimeoutMs: 500,
      pingDb: async () => {
        pingCount += 1;
        return true;
      },
      expectedMigrationVersion: '033_v4_08s5_s6_security_provider_pipeline',
      getAppliedMigrationVersion: async () => {
        migrationCount += 1;
        return '033_v4_08s5_s6_security_provider_pipeline';
      },
      maxRssBytes: 512 * 1024 * 1024,
      maxHeapUsedBytes: 256 * 1024 * 1024,
      getMemoryUsage: () => ({ rss: 64 * 1024 * 1024, heapUsed: 32 * 1024 * 1024 }),
    });

    try {
      await withHttpServer(
        (req, res) => {
          void Promise.resolve(guard.handleRequest(req, res)).then((handled) => {
            if (!handled) {
              res.statusCode = 404;
              res.end();
            }
          });
        },
        async (baseUrl) => {
          for (const probe of ['livez', 'readyz', 'startupz'] as const) {
            const resp = await fetch(`${baseUrl}/${probe}?check=1`);
            assert.equal(resp.status, 200, `/${probe} must return 200`);
            assert.match(resp.headers.get('cache-control') ?? '', /no-store/);
            assert.equal(resp.headers.get('x-content-type-options'), 'nosniff');
            const payload = (await resp.json()) as Record<string, unknown>;
            assert.deepEqual(payload, { ok: true, probe, status: 'OK' });
          }

          const headResp = await fetch(`${baseUrl}/readyz`, { method: 'HEAD' });
          assert.equal(headResp.status, 200);
          assert.equal(await headResp.text(), '');

          const postResp = await fetch(`${baseUrl}/readyz`, { method: 'POST' });
          assert.equal(postResp.status, 405);
          assert.equal(postResp.headers.get('allow'), 'GET, HEAD');
        }
      );

      assert.ok(pingCount >= 2, 'readyz and startupz must execute bounded DB ping');
      assert.ok(migrationCount >= 2, 'readyz and startupz must verify migration version');
    } finally {
      guard.dispose();
    }
  });

  it('returns 503 DB_TIMEOUT when DB ping exceeds timeout and aborts AbortSignal cleanly', async () => {
    const signals = new EventEmitter();
    let aborted = false;
    let lateRejectTimer: ReturnType<typeof setTimeout> | undefined;

    const guard = createHealthReadinessGuard({
      signalSource: signals,
      dbPingTimeoutMs: 30,
      getMemoryUsage: () => ({ rss: 10_000_000, heapUsed: 5_000_000 }),
      pingDb: (signal) =>
        new Promise<boolean>((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => {
              aborted = true;
            },
            { once: true }
          );
          // Reject after timeout to verify unhandled rejection is suppressed
          lateRejectTimer = setTimeout(() => reject(new Error('LATE_PG_SOCKET_ERROR')), 50);
          lateRejectTimer.unref();
        }),
    });

    try {
      const req: HealthRequestLike = { method: 'GET', url: '/readyz' };
      const res = createMockResponse();
      await guard.readyz(req, res);

      assert.equal(res.statusCode, 503);
      assert.equal(aborted, true, 'DB ping AbortSignal must abort on timeout');
      assert.deepEqual(JSON.parse(res.body), {
        ok: false,
        probe: 'readyz',
        status: 'UNAVAILABLE',
        code: 'DB_TIMEOUT',
      });
    } finally {
      if (lateRejectTimer) clearTimeout(lateRejectTimer);
      guard.dispose();
    }
  });

  it('returns synchronous 503 DRAINING immediately on SIGTERM without touching DB', async () => {
    const signals = new EventEmitter();
    let dbCalled = false;

    const guard = createHealthReadinessGuard({
      signalSource: signals,
      getMemoryUsage: () => ({ rss: 10_000_000, heapUsed: 5_000_000 }),
      pingDb: async () => {
        dbCalled = true;
        return true;
      },
    });

    try {
      assert.equal(guard.isDraining(), false);
      assert.equal(signals.listenerCount('SIGTERM'), 1);

      // Trigger synchronous SIGTERM drain
      signals.emit('SIGTERM');
      assert.equal(guard.isDraining(), true);

      // readyz must finish synchronously with 503 before returning a Promise or calling DB
      const readyRes = createMockResponse();
      const maybePromiseReady = guard.readyz({ method: 'GET', url: '/readyz' }, readyRes);
      assert.equal(maybePromiseReady, undefined, 'draining readyz must respond synchronously');
      assert.equal(readyRes.endedSynchronously, true);
      assert.equal(readyRes.statusCode, 503);
      assert.equal(dbCalled, false, 'draining readyz must not await DB ping');
      assert.deepEqual(JSON.parse(readyRes.body), {
        ok: false,
        probe: 'readyz',
        status: 'UNAVAILABLE',
        code: 'DRAINING',
      });

      // startupz also returns synchronous 503 when draining
      const startupRes = createMockResponse();
      const maybePromiseStartup = guard.startupz({ method: 'GET', url: '/startupz' }, startupRes);
      assert.equal(maybePromiseStartup, undefined);
      assert.equal(startupRes.statusCode, 503);
      assert.deepEqual(JSON.parse(startupRes.body), {
        ok: false,
        probe: 'startupz',
        status: 'UNAVAILABLE',
        code: 'DRAINING',
      });

      // livez remains 200 by default during graceful drain so pod is not SIGKILLed mid-flight
      const liveRes = createMockResponse();
      guard.livez({ method: 'GET', url: '/livez' }, liveRes);
      assert.equal(liveRes.statusCode, 200);
    } finally {
      guard.dispose();
    }

    assert.equal(signals.listenerCount('SIGTERM'), 0, 'dispose must detach SIGTERM listener');
  });

  it('returns 503 MEMORY_PRESSURE when RSS or heapUsed crosses configured threshold', async () => {
    const signals = new EventEmitter();
    let rss = 600 * 1024 * 1024;
    let heapUsed = 100 * 1024 * 1024;

    const guard = createHealthReadinessGuard({
      signalSource: signals,
      maxRssBytes: 512 * 1024 * 1024,
      maxHeapUsedBytes: 256 * 1024 * 1024,
      getMemoryUsage: () => ({ rss, heapUsed }),
      pingDb: async () => true,
    });

    try {
      const rssRes = createMockResponse();
      guard.readyz({ method: 'GET', url: '/readyz' }, rssRes);
      assert.equal(rssRes.statusCode, 503);
      assert.deepEqual(JSON.parse(rssRes.body), {
        ok: false,
        probe: 'readyz',
        status: 'UNAVAILABLE',
        code: 'MEMORY_PRESSURE',
      });

      // Drop RSS below cap, exceed heapUsed instead
      rss = 200 * 1024 * 1024;
      heapUsed = 260 * 1024 * 1024;
      const heapRes = createMockResponse();
      guard.readyz({ method: 'GET', url: '/readyz' }, heapRes);
      assert.equal(heapRes.statusCode, 503);
      assert.deepEqual(JSON.parse(heapRes.body), {
        ok: false,
        probe: 'readyz',
        status: 'UNAVAILABLE',
        code: 'MEMORY_PRESSURE',
      });

      // Recover within budget
      heapUsed = 128 * 1024 * 1024;
      const okRes = createMockResponse();
      await guard.readyz({ method: 'GET', url: '/readyz' }, okRes);
      assert.equal(okRes.statusCode, 200);
    } finally {
      guard.dispose();
    }
  });

  it('enforces migration-version verification and startup gate fail-closed semantics', async () => {
    const signals = new EventEmitter();
    let appliedVersion: string | null = '032_v4_08h2_standby_callouts';

    const guard = createHealthReadinessGuard({
      signalSource: signals,
      initialStartupComplete: false,
      expectedMigrationVersion: '033_v4_08s5_s6_security_provider_pipeline',
      getAppliedMigrationVersion: async () => appliedVersion,
      getMemoryUsage: () => ({ rss: 64 * 1024 * 1024, heapUsed: 32 * 1024 * 1024 }),
      pingDb: async () => true,
    });

    try {
      // Before startup complete: startupz & readyz -> 503 STARTUP_INCOMPLETE; livez -> 200
      const startupPending = createMockResponse();
      guard.startupz({ method: 'GET', url: '/startupz' }, startupPending);
      assert.equal(startupPending.statusCode, 503);
      assert.equal(JSON.parse(startupPending.body).code, 'STARTUP_INCOMPLETE');

      const liveOk = createMockResponse();
      guard.livez({ method: 'GET', url: '/livez' }, liveOk);
      assert.equal(liveOk.statusCode, 200);

      // Mark startup complete while migration still lags -> 503 MIGRATION_MISMATCH
      guard.markStartupComplete();
      const mismatchRes = createMockResponse();
      await guard.readyz({ method: 'GET', url: '/readyz' }, mismatchRes);
      assert.equal(mismatchRes.statusCode, 503);
      assert.equal(JSON.parse(mismatchRes.body).code, 'MIGRATION_MISMATCH');

      // Apply expected migration -> 200 OK
      appliedVersion = '033_v4_08s5_s6_security_provider_pipeline';
      const readyOk = createMockResponse();
      await guard.readyz({ method: 'GET', url: '/readyz' }, readyOk);
      assert.equal(readyOk.statusCode, 200);
    } finally {
      guard.dispose();
    }
  });

  it('never leaks stack traces, DB credentials/SQL, or PG/Node/migration versions in HTTP responses', async () => {
    const signals = new EventEmitter();
    const failureEvents: Array<{ probe: string; code: string }> = [];
    const sensitiveTokens = [
      'PostgreSQL 16.4',
      'postgres://',
      'secret-db-pass-9988',
      'db.internal.prod',
      'SELECT * FROM pg_shadow',
      '033_v4_08s5_s6_security_provider_pipeline',
      '031_wrong_migration_row',
      'v4HealthReadinessGuard.test.ts',
      'Error:',
      'at Object.',
      process.version,
    ];

    const leakedDbError = new Error(
      'Connection to postgres://svc:secret-db-pass-9988@db.internal.prod:5432/atithiops failed on PostgreSQL 16.4 while running SELECT * FROM pg_shadow'
    );
    leakedDbError.stack =
      'Error: DB_FAIL\n    at Object.<anonymous> (/app/server/v4HealthReadinessGuard.test.ts:280:15)';

    let throwDbError = true;
    const guard = createHealthReadinessGuard({
      signalSource: signals,
      dbPingTimeoutMs: 200,
      expectedMigrationVersion: '033_v4_08s5_s6_security_provider_pipeline',
      getMemoryUsage: () => ({ rss: 64 * 1024 * 1024, heapUsed: 32 * 1024 * 1024 }),
      onProbeFailure: (event) => failureEvents.push(event),
      pingDb: async () => {
        if (throwDbError) throw leakedDbError;
        return true;
      },
      getAppliedMigrationVersion: async () => '031_wrong_migration_row',
    });

    try {
      await withHttpServer(
        (req, res) => {
          void guard.handleRequest(req, res);
        },
        async (baseUrl) => {
          // 1) DB exception path
          const dbFailResp = await fetch(`${baseUrl}/readyz`);
          assert.equal(dbFailResp.status, 503);
          const dbFailRaw = await dbFailResp.text();
          const dbHeadersStr = JSON.stringify([...dbFailResp.headers.entries()]);
          for (const token of sensitiveTokens) {
            assert.equal(dbFailRaw.includes(token), false, `Body leaked token: ${token}`);
            assert.equal(dbHeadersStr.includes(token), false, `Headers leaked token: ${token}`);
          }
          assert.deepEqual(JSON.parse(dbFailRaw), {
            ok: false,
            probe: 'readyz',
            status: 'UNAVAILABLE',
            code: 'DB_UNAVAILABLE',
          });

          // 2) Migration mismatch path
          throwDbError = false;
          const migFailResp = await fetch(`${baseUrl}/startupz`);
          assert.equal(migFailResp.status, 503);
          const migFailRaw = await migFailResp.text();
          const migHeadersStr = JSON.stringify([...migFailResp.headers.entries()]);
          for (const token of sensitiveTokens) {
            assert.equal(migFailRaw.includes(token), false, `Body leaked token: ${token}`);
            assert.equal(migHeadersStr.includes(token), false, `Headers leaked token: ${token}`);
          }
          assert.deepEqual(JSON.parse(migFailRaw), {
            ok: false,
            probe: 'startupz',
            status: 'UNAVAILABLE',
            code: 'MIGRATION_MISMATCH',
          });
        }
      );

      assert.deepEqual(failureEvents, [
        { probe: 'readyz', code: 'DB_UNAVAILABLE' },
        { probe: 'startupz', code: 'MIGRATION_MISMATCH' },
      ]);
    } finally {
      guard.dispose();
    }
  });

  it('rejects invalid constructor thresholds fail-closed', () => {
    const signals = new EventEmitter();
    assert.throws(
      () => createHealthReadinessGuard({ signalSource: signals, dbPingTimeoutMs: 0 }),
      /INVALID_DB_PING_TIMEOUT_MS/
    );
    assert.throws(
      () => createHealthReadinessGuard({ signalSource: signals, maxRssBytes: -10 }),
      /INVALID_MAX_RSS_BYTES/
    );
    assert.throws(
      () => createHealthReadinessGuard({ signalSource: signals, maxHeapUsedBytes: Number.NaN }),
      /INVALID_MAX_HEAP_USED_BYTES/
    );
    assert.throws(
      () => createHealthReadinessGuard({ signalSource: signals, expectedMigrationVersion: '   ' }),
      /INVALID_EXPECTED_MIGRATION_VERSION/
    );
  });

  it('supports QueryablePool ping/migration defaults and returns 503 DRAINING if SIGTERM fires mid-probe', async () => {
    const signals = new EventEmitter();
    const seenSql: string[] = [];

    const mockPool = {
      async query(text: string) {
        seenSql.push(text);
        if (text.includes('schema_migrations')) {
          return { rows: [{ version: '033_v4_08s5_s6_security_provider_pipeline' }] };
        }
        // Trigger SIGTERM while the DB ping is in flight on the second call
        if (seenSql.length === 3) {
          signals.emit('SIGTERM');
        }
        return { rows: [{ ok: 1 }] };
      },
    };

    const guard = createHealthReadinessGuard({
      signalSource: signals,
      pool: mockPool as unknown as HealthReadinessGuardOptions['pool'],
      expectedMigrationVersion: '033_v4_08s5_s6_security_provider_pipeline',
      getMemoryUsage: () => ({ rss: 64 * 1024 * 1024, heapUsed: 32 * 1024 * 1024 }),
    });

    try {
      const okRes = createMockResponse();
      await guard.readyz({ method: 'GET', url: '/readyz' }, okRes);
      assert.equal(okRes.statusCode, 200);
      assert.equal(seenSql.length, 2);

      // Next call triggers SIGTERM mid-ping -> fails closed with 503 DRAINING
      const midDrainRes = createMockResponse();
      await guard.readyz({ method: 'GET', url: '/readyz' }, midDrainRes);
      assert.equal(midDrainRes.statusCode, 503);
      assert.deepEqual(JSON.parse(midDrainRes.body), {
        ok: false,
        probe: 'readyz',
        status: 'UNAVAILABLE',
        code: 'DRAINING',
      });
    } finally {
      guard.dispose();
    }
  });
});
