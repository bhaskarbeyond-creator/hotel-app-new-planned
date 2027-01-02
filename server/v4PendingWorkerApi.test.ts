import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  handlePendingWorkerRequest,
  PENDING_WORKER_DEFAULT_LIMIT,
  PENDING_WORKER_MAX_LIMIT,
  type PendingWorkerApiDeps,
  type PendingWorkerAuthOutcome,
  type PendingWorkerDbClient,
  type PendingWorkerDbPool,
} from './v4PendingWorkerApi.js';

const TENANT_A = 'a1000000-0000-4000-8000-000000000001';
const TENANT_B = 'b2000000-0000-4000-8000-000000000002';
const WORKER_1 = '11111111-1111-4111-8111-111111111111';
const WORKER_2 = '22222222-2222-4222-8222-222222222222';
const ADMIN_1 = '33333333-3333-4333-8333-333333333333';

interface RecordedQuery {
  text: string;
  values: readonly unknown[] | undefined;
  activeTenantId: string | null;
  roleSet: boolean;
}

interface SqlFixtures {
  shiftExecutionEvents: Array<Record<string, unknown>>;
  attendanceEvents: Array<Record<string, unknown>>;
  supportTicketEvents: Array<Record<string, unknown>>;
  workerPayoutTrackers: Array<Record<string, unknown>>;
}

function createDefaultFixtures(): SqlFixtures {
  return {
    shiftExecutionEvents: [
      {
        id: '10000000-0000-4000-8000-000000000001',
        tenant_id: TENANT_A,
        worker_user_id: WORKER_1,
        booking_id: '40000000-0000-4000-8000-000000000001',
        assignment_id: '50000000-0000-4000-8000-000000000001',
        event_kind: 'SCAN_OFFLINE_QUEUED',
        status_tag: 'QUEUED',
        coarse_zone: 'Banquet Gate B',
        receipt_sha256: 'a'.repeat(64),
        created_at: '2026-12-31T10:00:00.000000Z',
        created_at_cursor: '2026-12-31T10:00:00.000000+00',
      },
      {
        id: '10000000-0000-4000-8000-000000000002',
        tenant_id: TENANT_A,
        worker_user_id: WORKER_2,
        booking_id: '40000000-0000-4000-8000-000000000002',
        assignment_id: '50000000-0000-4000-8000-000000000002',
        event_kind: 'SCAN_OFFLINE_QUEUED',
        status_tag: 'QUEUED',
        coarse_zone: 'Other Worker Gate',
        receipt_sha256: 'b'.repeat(64),
        created_at: '2026-12-31T10:01:00.000000Z',
        created_at_cursor: '2026-12-31T10:01:00.000000+00',
      },
    ],
    attendanceEvents: [
      {
        id: '20000000-0000-4000-8000-000000000001',
        tenant_id: TENANT_A,
        actor_id: ADMIN_1,
        assignment_worker_user_id: WORKER_1,
        assignment_id: '50000000-0000-4000-8000-000000000001',
        booking_id: '40000000-0000-4000-8000-000000000001',
        event_type: 'CHECK_IN',
        qr_jti: '60000000-0000-4000-8000-000000000001',
        recorded_at: '2026-12-31T09:00:00.000000Z',
        created_at_cursor: '2026-12-31T09:00:00.000000+00',
      },
      {
        id: '20000000-0000-4000-8000-000000000002',
        tenant_id: TENANT_A,
        actor_id: ADMIN_1,
        assignment_worker_user_id: WORKER_1,
        assignment_id: '50000000-0000-4000-8000-000000000001',
        booking_id: '40000000-0000-4000-8000-000000000001',
        event_type: 'CHECK_OUT',
        qr_jti: '60000000-0000-4000-8000-000000000002',
        recorded_at: '2026-12-31T17:00:00.000000Z',
        created_at_cursor: '2026-12-31T17:00:00.000000+00',
      },
      {
        id: '20000000-0000-4000-8000-000000000003',
        tenant_id: TENANT_B,
        actor_id: ADMIN_1,
        assignment_worker_user_id: WORKER_1,
        assignment_id: '50000000-0000-4000-8000-000000000003',
        booking_id: '40000000-0000-4000-8000-000000000003',
        event_type: 'CHECK_IN',
        qr_jti: '60000000-0000-4000-8000-000000000003',
        recorded_at: '2026-12-31T18:00:00.000000Z',
        created_at_cursor: '2026-12-31T18:00:00.000000+00',
      },
    ],
    supportTicketEvents: [
      {
        id: '30000000-0000-4000-8000-000000000001',
        tenant_id: TENANT_A,
        worker_user_id: WORKER_1,
        ticket_ref: 'WKSUP-FALLBACK-01',
        category: 'SCAN_FALLBACK',
        event_kind: 'OPENED',
        safe_summary: 'Gate camera offline, requested captain PIN verification',
        fee_paise: '0',
        created_at: '2026-12-31T08:30:00.000000Z',
        created_at_cursor: '2026-12-31T08:30:00.000000+00',
      },
    ],
    workerPayoutTrackers: [
      {
        id: '70000000-0000-4000-8000-000000000003',
        tenant_id: TENANT_A,
        worker_id: WORKER_1,
        shift_close_id: '80000000-0000-4000-8000-000000000003',
        bank_account_masked: '****4321',
        upi_handle_masked: '****@okicici',
        gross_amount_paise: '9007199254740993',
        worker_fee_paise: '0',
        bonus_paise: '5',
        status: 'PAID',
        utr_masked: '****9876',
        created_at: '2026-12-31T19:00:00.000000Z',
        updated_at: '2026-12-31T19:05:00.000000Z',
        created_at_cursor: '2026-12-31T19:00:00.000000+00',
      },
      {
        id: '70000000-0000-4000-8000-000000000002',
        tenant_id: TENANT_A,
        worker_id: WORKER_1,
        shift_close_id: '80000000-0000-4000-8000-000000000002',
        bank_account_masked: '****4321',
        upi_handle_masked: null,
        gross_amount_paise: '150000',
        worker_fee_paise: '0',
        bonus_paise: '0',
        status: 'PROCESSING',
        utr_masked: null,
        created_at: '2026-12-31T18:00:00.000000Z',
        updated_at: '2026-12-31T18:01:00.000000Z',
        created_at_cursor: '2026-12-31T18:00:00.000000+00',
      },
      {
        id: '70000000-0000-4000-8000-000000000001',
        tenant_id: TENANT_A,
        worker_id: WORKER_1,
        shift_close_id: '80000000-0000-4000-8000-000000000001',
        bank_account_masked: '****4321',
        upi_handle_masked: null,
        gross_amount_paise: '120000',
        worker_fee_paise: '0',
        bonus_paise: '10000',
        status: 'SCHEDULED_SANDBOX',
        utr_masked: null,
        created_at: '2026-12-31T17:00:00.000000Z',
        updated_at: '2026-12-31T17:01:00.000000Z',
        created_at_cursor: '2026-12-31T17:00:00.000000+00',
      },
      {
        id: '70000000-0000-4000-8000-000000000099',
        tenant_id: TENANT_A,
        worker_id: WORKER_2,
        shift_close_id: '80000000-0000-4000-8000-000000000099',
        bank_account_masked: '****9999',
        upi_handle_masked: null,
        gross_amount_paise: '999999',
        worker_fee_paise: '0',
        bonus_paise: '0',
        status: 'PAID',
        utr_masked: '****0001',
        created_at: '2026-12-31T20:00:00.000000Z',
        updated_at: '2026-12-31T20:05:00.000000Z',
        created_at_cursor: '2026-12-31T20:00:00.000000+00',
      },
    ],
  };
}

function createPgHarness(options: {
  fixtures?: SqlFixtures;
  rolsuper?: boolean;
  rolbypassrls?: boolean;
  failConnect?: boolean;
  failSetLocalRole?: boolean;
} = {}): { pool: PendingWorkerDbPool; queries: RecordedQuery[] } {
  const fixtures = options.fixtures ?? createDefaultFixtures();
  const queries: RecordedQuery[] = [];

  const pool: PendingWorkerDbPool = {
    async connect(): Promise<PendingWorkerDbClient> {
      if (options.failConnect) {
        throw new Error('ECONNREFUSED');
      }
      let inTx = false;
      let roleSet = false;
      let activeTenantId: string | null = null;

      return {
        async query<R extends Record<string, unknown>>(
          text: string,
          values: readonly unknown[] = []
        ) {
          const normalized = text.replace(/\s+/g, ' ').trim();
          queries.push({ text: normalized, values, activeTenantId, roleSet });

          if (normalized === 'BEGIN READ ONLY') {
            inTx = true;
            roleSet = false;
            activeTenantId = null;
            return { rows: [] as R[] };
          }
          if (normalized === 'COMMIT' || normalized === 'ROLLBACK') {
            inTx = false;
            roleSet = false;
            activeTenantId = null;
            return { rows: [] as R[] };
          }
          if (normalized === 'SET LOCAL ROLE app_runtime') {
            assert.equal(inTx, true, 'SET LOCAL ROLE app_runtime must execute inside transaction');
            if (options.failSetLocalRole) {
              const err = new Error('role "app_runtime" does not exist') as Error & { code: string };
              err.code = '42704';
              throw err;
            }
            roleSet = true;
            return { rows: [] as R[] };
          }
          if (normalized.startsWith("SELECT set_config('app.tenant_id', $1, true)")) {
            assert.equal(inTx, true);
            activeTenantId = String(values[0]);
            return { rows: [] as R[] };
          }
          if (normalized.startsWith("SELECT set_config('app.user_id', $1, true)")) {
            assert.equal(inTx, true);
            assert.equal(roleSet, true);
            return { rows: [] as R[] };
          }
          if (normalized.includes('FROM pg_roles WHERE rolname = current_user')) {
            return {
              rows: [
                {
                  rolsuper: options.rolsuper ?? false,
                  rolbypassrls: options.rolbypassrls ?? false,
                } as unknown as R,
              ],
            };
          }

          assert.equal(inTx, true, 'All SQL queries must run inside tenant transaction');
          assert.equal(roleSet, true, 'SET LOCAL ROLE app_runtime must execute before queries');
          assert.ok(activeTenantId, 'app.tenant_id must be set before querying');

          const tenantId = String(values[0]);
          const workerId = String(values[1]);
          assert.equal(tenantId, activeTenantId, 'Query $1 tenantId must match RLS app.tenant_id');

          const normalizeTestTs = (v: unknown): number => {
            const normalized = String(v)
              .replace(' ', 'T')
              .replace(/([+-]\d{2})$/, '$1:00')
              .replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
            return Date.parse(normalized);
          };

          assert.equal(values.length, 5, 'Fixed static SQL bindings (tenant, worker, cursor time/id, limit)');
          const hasCursor = values[2] !== null;
          assert.equal(values[3] !== null, hasCursor, 'Cursor components are both present or both absent');
          const cursorTs = hasCursor ? normalizeTestTs(values[2]) : null;
          const cursorId = hasCursor ? String(values[3]) : null;
          const limit = Number(values[values.length - 1]);

          const applyKeysetAndLimit = <T extends Record<string, unknown>>(
            rows: T[],
            tsField: string
          ): T[] => {
            const sorted = rows
              .slice()
              .sort((a, b) => {
                const ta = normalizeTestTs(a[tsField]);
                const tb = normalizeTestTs(b[tsField]);
                if (ta !== tb) return tb - ta;
                return String(b.id).localeCompare(String(a.id));
              })
              .filter((r) => {
                if (!hasCursor || cursorTs === null || cursorId === null) return true;
                const rt = normalizeTestTs(r[tsField]);
                if (rt < cursorTs) return true;
                if (rt > cursorTs) return false;
                return String(r.id) < cursorId;
              });
            return sorted.slice(0, limit);
          };

          if (normalized.includes('FROM atithi_product_v1.shift_execution_events')) {
            const matched = fixtures.shiftExecutionEvents.filter(
              (r) =>
                r.tenant_id === tenantId &&
                r.worker_user_id === workerId &&
                r.event_kind === 'SCAN_OFFLINE_QUEUED'
            );
            return { rows: applyKeysetAndLimit(matched, 'created_at') as unknown as R[] };
          }

          if (normalized.includes('FROM atithi_product_v1.attendance_events')) {
            assert.match(normalized, /JOIN atithi_product_v1.workers w/);
            assert.match(normalized, /w.user_id = \$2::uuid/);
            const matched = fixtures.attendanceEvents.filter(
              (r) => r.tenant_id === tenantId && r.assignment_worker_user_id === workerId
            );
            return { rows: applyKeysetAndLimit(matched, 'recorded_at') as unknown as R[] };
          }

          if (normalized.includes('FROM atithi_product_v1.support_ticket_events')) {
            const matched = fixtures.supportTicketEvents.filter(
              (r) =>
                r.tenant_id === tenantId &&
                r.worker_user_id === workerId &&
                r.category === 'SCAN_FALLBACK'
            );
            return { rows: applyKeysetAndLimit(matched, 'created_at') as unknown as R[] };
          }

          if (normalized.includes('FROM atithi_product_v1.worker_payout_trackers')) {
            const matched = fixtures.workerPayoutTrackers.filter(
              (r) => r.tenant_id === tenantId && r.worker_id === workerId
            );
            return { rows: applyKeysetAndLimit(matched, 'created_at') as unknown as R[] };
          }

          throw new Error(`Unexpected SQL statement: ${normalized}`);
        },
        release() {
          // released
        },
      };
    },
  };

  return { pool, queries };
}

async function startTestServer(
  depsFactory: (req: http.IncomingMessage) => PendingWorkerApiDeps
): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer(async (req, res) => {
    const handled = await handlePendingWorkerRequest(req, res, depsFactory(req));
    if (!handled) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, code: 'UNHANDLED_ROUTE' }));
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

function headerAuth(req: http.IncomingMessage): PendingWorkerAuthOutcome {
  const role = req.headers['x-test-role'];
  const userId = req.headers['x-test-user'];
  const tenantId = req.headers['x-test-tenant'];
  if (typeof role !== 'string' || typeof userId !== 'string' || typeof tenantId !== 'string') {
    return null;
  }
  return {
    ok: true,
    principal: { userId, tenantId, role },
  };
}

describe('AtithiOps V4 — Pending Worker Endpoints (/api/v1/pending/worker/*)', () => {
  it('1. serves all 7 WORKER endpoints with parameterized SQL, SET LOCAL ROLE app_runtime, and self-scoped rows', async () => {
    const { pool, queries } = createPgHarness();
    const srv = await startTestServer(() => ({
      authenticate: headerAuth,
      pool,
      txRole: 'app_runtime',
    }));

    try {
      const routes: Array<[string, string, number]> = [
        ['scan/offline-queue', 'worker.scan.offline-queue', 1],
        ['scan/receipts', 'worker.scan.receipts', 2],
        ['scan/fallback', 'worker.scan.fallback', 1],
        ['scan/history', 'worker.scan.history', 2],
        ['earnings/statements', 'worker.earnings.statements', 3],
        ['earnings/zero-fee', 'worker.earnings.zero-fee', 3],
        ['earnings/status', 'worker.earnings.status', 3],
      ];

      for (const [subPath, expectedDestId, expectedCount] of routes) {
        const res = await fetch(`${srv.baseUrl}/api/v1/pending/worker/${subPath}`, {
          headers: {
            'x-test-role': 'WORKER',
            'x-test-user': WORKER_1,
            'x-test-tenant': TENANT_A,
          },
        });
        assert.equal(res.status, 200, `Expected 200 for ${subPath}`);
        const json = (await res.json()) as {
          ok: boolean;
          data: {
            destinationId: string;
            workerUserId: string;
            items: Array<Record<string, unknown>>;
            limit: number;
            defaultLimit: number;
            maxLimit: number;
          };
        };
        assert.equal(json.ok, true);
        assert.equal(json.data.destinationId, expectedDestId);
        assert.equal(json.data.workerUserId, WORKER_1);
        assert.equal(json.data.items.length, expectedCount);
        assert.equal(json.data.limit, PENDING_WORKER_DEFAULT_LIMIT);
        assert.equal(json.data.defaultLimit, 25);
        assert.equal(json.data.maxLimit, 100);
      }

      // Verify SQL parameterization and SET LOCAL ROLE execution
      const dataQueries = queries.filter((q) =>
        q.text.includes('FROM atithi_product_v1.')
      );
      assert.equal(dataQueries.length, 7);
      for (const q of dataQueries) {
        assert.equal(q.roleSet, true);
        assert.equal(q.activeTenantId, TENANT_A);
        assert.ok(q.values && q.values[0] === TENANT_A && q.values[1] === WORKER_1);
        assert.equal(q.text.includes(TENANT_A), false, 'Tenant UUID must never be interpolated into SQL');
        assert.equal(q.text.includes(WORKER_1), false, 'Worker UUID must never be interpolated into SQL');
      }
    } finally {
      await srv.close();
    }
  });

  it('2. fails closed with 401 UNAUTHENTICATED on missing, null, throwing, or malformed auth principals', async () => {
    const { pool } = createPgHarness();
    const srv = await startTestServer((req) => {
      if (req.headers['x-auth-mode'] === 'throw') {
        return {
          authenticate: () => {
            throw new Error('session store down');
          },
          pool,
          txRole: 'app_runtime',
        };
      }
      return { authenticate: headerAuth, pool, txRole: 'app_runtime' };
    });

    try {
      const noAuth = await fetch(`${srv.baseUrl}/api/v1/pending/worker/scan/offline-queue`);
      assert.equal(noAuth.status, 401);
      const j1 = (await noAuth.json()) as { ok: boolean; code: string };
      assert.equal(j1.ok, false);
      assert.equal(j1.code, 'UNAUTHENTICATED');

      const throwAuth = await fetch(`${srv.baseUrl}/api/v1/pending/worker/earnings/status`, {
        headers: { 'x-auth-mode': 'throw' },
      });
      assert.equal(throwAuth.status, 401);

      const badUuid = await fetch(`${srv.baseUrl}/api/v1/pending/worker/scan/receipts`, {
        headers: {
          'x-test-role': 'WORKER',
          'x-test-user': 'not-a-uuid',
          'x-test-tenant': TENANT_A,
        },
      });
      assert.equal(badUuid.status, 401);

      // Non-matching prefix must fall through (`return false`)
      const unrelated = await fetch(`${srv.baseUrl}/api/v1/other/health`);
      const jOther = (await unrelated.json()) as { code: string };
      assert.equal(jOther.code, 'UNHANDLED_ROUTE');
    } finally {
      await srv.close();
    }
  });

  it('3. enforces strict WORKER-only RBAC (403 FORBIDDEN for ADMIN, BUYER, AGENCY, SYSTEM, OPERATOR)', async () => {
    const { pool, queries } = createPgHarness();
    const srv = await startTestServer(() => ({
      authenticate: headerAuth,
      pool,
      txRole: 'app_runtime',
    }));

    try {
      for (const forbiddenRole of ['ADMIN', 'BUYER', 'AGENCY', 'SYSTEM', 'OPERATOR', 'worker']) {
        const res = await fetch(`${srv.baseUrl}/api/v1/pending/worker/earnings/zero-fee`, {
          headers: {
            'x-test-role': forbiddenRole,
            'x-test-user': ADMIN_1,
            'x-test-tenant': TENANT_A,
          },
        });
        assert.equal(res.status, 403, `Role ${forbiddenRole} must receive 403 FORBIDDEN`);
        const json = (await res.json()) as { ok: boolean; code: string };
        assert.equal(json.ok, false);
        assert.equal(json.code, 'FORBIDDEN');
      }
      assert.equal(queries.length, 0, 'Forbidden roles must never touch PostgreSQL');
    } finally {
      await srv.close();
    }
  });

  it('4. enforces horizontal self-scoping lock (403 FORBIDDEN when targeting another workerId/userId)', async () => {
    const { pool } = createPgHarness();
    const srv = await startTestServer(() => ({
      authenticate: headerAuth,
      pool,
      txRole: 'app_runtime',
    }));

    try {
      for (const param of ['workerId', 'workerUserId', 'userId']) {
        const res = await fetch(
          `${srv.baseUrl}/api/v1/pending/worker/earnings/statements?${param}=${WORKER_2}`,
          {
            headers: {
              'x-test-role': 'WORKER',
              'x-test-user': WORKER_1,
              'x-test-tenant': TENANT_A,
            },
          }
        );
        assert.equal(res.status, 403);
        const json = (await res.json()) as { code: string };
        assert.equal(json.code, 'FORBIDDEN');
      }

      const selfRes = await fetch(
        `${srv.baseUrl}/api/v1/pending/worker/earnings/statements?workerUserId=${WORKER_1.toUpperCase()}`,
        {
          headers: {
            'x-test-role': 'WORKER',
            'x-test-user': WORKER_1,
            'x-test-tenant': TENANT_A,
          },
        }
      );
      assert.equal(selfRes.status, 200);
    } finally {
      await srv.close();
    }
  });

  it('5. rejects non-GET methods with 405 METHOD_NOT_ALLOWED (Allow: GET) and unknown subpaths with 404', async () => {
    const { pool } = createPgHarness();
    const srv = await startTestServer(() => ({
      authenticate: headerAuth,
      pool,
      txRole: 'app_runtime',
    }));

    try {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        const res = await fetch(`${srv.baseUrl}/api/v1/pending/worker/scan/offline-queue`, {
          method,
          headers: {
            'x-test-role': 'WORKER',
            'x-test-user': WORKER_1,
            'x-test-tenant': TENANT_A,
          },
        });
        assert.equal(res.status, 405);
        assert.equal(res.headers.get('allow'), 'GET');
        const json = (await res.json()) as { code: string };
        assert.equal(json.code, 'METHOD_NOT_ALLOWED');
      }

      const notFound = await fetch(`${srv.baseUrl}/api/v1/pending/worker/earnings/nonexistent`, {
        headers: {
          'x-test-role': 'WORKER',
          'x-test-user': WORKER_1,
          'x-test-tenant': TENANT_A,
        },
      });
      assert.equal(notFound.status, 404);
    } finally {
      await srv.close();
    }
  });

  it('6. fails closed with 503 DB_UNAVAILABLE and 503 DB_ROLE_UNSAFE on missing pool, connect failure, unsafe txRole, or superuser/BYPASSRLS DB role', async () => {
    const superHarness = createPgHarness({ rolsuper: true });
    const bypassHarness = createPgHarness({ rolbypassrls: true });
    const badRoleHarness = createPgHarness({ failSetLocalRole: true });
    const downHarness = createPgHarness({ failConnect: true });
    const goodHarness = createPgHarness();

    const srv = await startTestServer((req) => {
      const mode = String(req.headers['x-db-mode'] ?? '');
      if (mode === 'null-pool') return { authenticate: headerAuth, pool: null, txRole: 'app_runtime' };
      if (mode === 'down') return { authenticate: headerAuth, pool: downHarness.pool, txRole: 'app_runtime' };
      if (mode === 'wrong-tx-role') return { authenticate: headerAuth, pool: goodHarness.pool, txRole: 'postgres' };
      if (mode === 'missing-tx-role') return { authenticate: headerAuth, pool: goodHarness.pool, txRole: undefined };
      if (mode === 'superuser') return { authenticate: headerAuth, pool: superHarness.pool, txRole: 'app_runtime' };
      if (mode === 'bypassrls') return { authenticate: headerAuth, pool: bypassHarness.pool, txRole: 'app_runtime' };
      if (mode === 'no-role') return { authenticate: headerAuth, pool: badRoleHarness.pool, txRole: 'app_runtime' };
      return { authenticate: headerAuth, pool: goodHarness.pool, txRole: 'app_runtime' };
    });

    try {

      const authHeaders = {
        'x-test-role': 'WORKER',
        'x-test-user': WORKER_1,
        'x-test-tenant': TENANT_A,
      };

      for (const unavailableMode of ['null-pool', 'down']) {
        const res = await fetch(`${srv.baseUrl}/api/v1/pending/worker/scan/history`, {
          headers: { ...authHeaders, 'x-db-mode': unavailableMode },
        });
        assert.equal(res.status, 503);
        const json = (await res.json()) as { code: string };
        assert.equal(json.code, 'DB_UNAVAILABLE');
      }

      for (const unsafeMode of ['wrong-tx-role', 'missing-tx-role', 'superuser', 'bypassrls', 'no-role']) {
        const res = await fetch(`${srv.baseUrl}/api/v1/pending/worker/scan/history`, {
          headers: { ...authHeaders, 'x-db-mode': unsafeMode },
        });
        assert.equal(res.status, 503, `Expected 503 for mode=${unsafeMode}`);
        const json = (await res.json()) as { code: string };
        assert.equal(json.code, 'DB_ROLE_UNSAFE', `Expected DB_ROLE_UNSAFE for mode=${unsafeMode}`);
      }
    } finally {
      await srv.close();
    }
  });

  it('7. enforces ₹0 worker fee (worker_fee_paise === "0"), BigInt high-precision totals, no worker wallet, and fails closed on non-zero fee row', async () => {
    const cleanHarness = createPgHarness();
    const poisonedFixtures = createDefaultFixtures();
    poisonedFixtures.workerPayoutTrackers[0].worker_fee_paise = '500';
    const poisonedHarness = createPgHarness({ fixtures: poisonedFixtures });

    const srv = await startTestServer((req) => ({
      authenticate: headerAuth,
      pool: req.headers['x-poison'] === '1' ? poisonedHarness.pool : cleanHarness.pool,
      txRole: 'app_runtime',
    }));

    try {
      const zeroFeeRes = await fetch(`${srv.baseUrl}/api/v1/pending/worker/earnings/zero-fee`, {
        headers: {
          'x-test-role': 'WORKER',
          'x-test-user': WORKER_1,
          'x-test-tenant': TENANT_A,
        },
      });
      assert.equal(zeroFeeRes.status, 200);
      const body = (await zeroFeeRes.json()) as {
        ok: boolean;
        data: {
          worker_fee_paise: string;
          zeroFeeForever: boolean;
          directDbtOnly: boolean;
          walletModel: string;
          settlementRail: string;
          totals: {
            grossAmountPaise: string;
            bonusPaise: string;
            worker_fee_paise: string;
            netPayoutPaise: string;
          };
          items: Array<{
            grossAmountPaise: string;
            bonusPaise: string;
            worker_fee_paise: string;
            netPayoutPaise: string;
          }>;
        };
      };

      assert.equal(body.data.worker_fee_paise, '0');
      assert.equal(body.data.zeroFeeForever, true);
      assert.equal(body.data.directDbtOnly, true);
      assert.equal(body.data.walletModel, 'NO_WORKER_WALLET');
      assert.equal(body.data.settlementRail, 'DIRECT_BANK_DBT');
      // 9007199254740993 + 150000 + 120000 = 9007199255010993 (exact BigInt sum beyond MAX_SAFE_INTEGER)
      assert.equal(body.data.totals.grossAmountPaise, '9007199255010993');
      assert.equal(body.data.totals.bonusPaise, '10005');
      assert.equal(body.data.totals.worker_fee_paise, '0');
      assert.equal(body.data.totals.netPayoutPaise, '9007199255020998');
      assert.equal(body.data.items[0].grossAmountPaise, '9007199254740993');
      assert.equal(body.data.items[0].netPayoutPaise, '9007199254740998');

      // Non-zero worker_fee_paise from DB must fail closed (500 WORKER_FEE_INVARIANT_VIOLATION)
      const poisonedRes = await fetch(`${srv.baseUrl}/api/v1/pending/worker/earnings/zero-fee`, {
        headers: {
          'x-test-role': 'WORKER',
          'x-test-user': WORKER_1,
          'x-test-tenant': TENANT_A,
          'x-poison': '1',
        },
      });
      assert.equal(poisonedRes.status, 500);
      const poisonedJson = (await poisonedRes.json()) as { ok: boolean; code: string };
      assert.equal(poisonedJson.ok, false);
      assert.equal(poisonedJson.code, 'WORKER_FEE_INVARIANT_VIOLATION');
    } finally {
      await srv.close();
    }
  });

  it('8. supports keyset pagination (limit 1..100, default 25) and rejects invalid limits or tampered cursors', async () => {
    const { pool } = createPgHarness();
    const srv = await startTestServer(() => ({
      authenticate: headerAuth,
      pool,
      txRole: 'app_runtime',
    }));

    try {
      const authHeaders = {
        'x-test-role': 'WORKER',
        'x-test-user': WORKER_1,
        'x-test-tenant': TENANT_A,
      };

      const p1Res = await fetch(`${srv.baseUrl}/api/v1/pending/worker/earnings/statements?limit=2`, {
        headers: authHeaders,
      });
      assert.equal(p1Res.status, 200);
      const p1 = (await p1Res.json()) as {
        data: { items: Array<{ id: string }>; nextCursor: string | null; limit: number };
      };
      assert.equal(p1.data.limit, 2);
      assert.equal(p1.data.items.length, 2);
      assert.ok(p1.data.nextCursor);

      const p2Res = await fetch(
        `${srv.baseUrl}/api/v1/pending/worker/earnings/statements?limit=2&cursor=${encodeURIComponent(p1.data.nextCursor!)}`,
        { headers: authHeaders }
      );
      assert.equal(p2Res.status, 200);
      const p2 = (await p2Res.json()) as {
        data: { items: Array<{ id: string }>; nextCursor: string | null };
      };
      assert.equal(p2.data.items.length, 1);
      assert.equal(p2.data.nextCursor, null);

      const p1Ids = new Set(p1.data.items.map((x) => x.id));
      assert.equal(p1Ids.has(p2.data.items[0].id), false, 'Cursor pages must not overlap');

      // [V4-PENDING-PAGINATION] Unified contract (was: ['0','-1','101','abc','2.5'] -> INVALID_PAGINATION).
      //
      // '101' moved out of this loop on purpose. This assertion was the only thing pinning WORKER's divergent
      // behaviour: BUYER and AGENCY clamp an over-max limit to 100 (server/v4PendingBuyerApi.ts
      // `Math.min(parsed, MAX_LIMIT)`, server/v4PendingAgencyApi.ts `Math.min(n, MAX_PAGE_LIMIT)`) and report
      // `INVALID_LIMIT`, as do the canonical shared helpers server/keyset.ts:163-169 and
      // server/v4PaginationCursorCodec.ts. WORKER alone rejected it under a different code name. The loop
      // documented the drift rather than a contract, so the product changed (one shared parser in
      // server/v4PendingPagination.ts) and the over-max case is now asserted as a clamp below.
      //
      // Everything that was genuinely invalid stays invalid, including the ceiling: `limit=100` is still the
      // most any caller can request, and clamping can only ever return FEWER rows than asked for.
      for (const badLimit of ['0', '-1', 'abc', '2.5', '1e3', '+5', '5.0', 'NaN', '٣']) {
        const res = await fetch(
          `${srv.baseUrl}/api/v1/pending/worker/earnings/statements?limit=${encodeURIComponent(badLimit)}`,
          { headers: authHeaders }
        );
        assert.equal(res.status, 400, `limit=${JSON.stringify(badLimit)} must fail closed with 400`);
        const json = (await res.json()) as { code: string };
        assert.equal(json.code, 'INVALID_LIMIT', `limit=${JSON.stringify(badLimit)} code`);
      }

      // One genuine behaviour change from unifying, recorded rather than glossed: this module used to test the
      // raw query value against /^[1-9]\d*$/ with no trim, so `?limit=%205` was a 400. The shared parser trims
      // first, which is what server/keyset.ts (`searchParams.get('limit')?.trim()`) and both the BUYER and
      // AGENCY routers already did. A padded value is therefore now honoured as the number it encodes - it
      // cannot raise the ceiling, so this widens nothing.
      const paddedRes = await fetch(`${srv.baseUrl}/api/v1/pending/worker/earnings/statements?limit=%205`, {
        headers: authHeaders,
      });
      assert.equal(paddedRes.status, 200, 'a whitespace-padded numeric limit is trimmed, like every other surface');
      const padded = (await paddedRes.json()) as { data: { limit: number } };
      assert.equal(padded.data.limit, 5, 'trimmed limit must be applied, not defaulted to 25');

      // Over-max now clamps on this surface exactly as it does on BUYER/AGENCY, and the ceiling holds: the
      // server never returns more than PENDING_WORKER_MAX_LIMIT rows however large the request is.
      for (const overMax of ['101', '500', '100000']) {
        const res = await fetch(
          `${srv.baseUrl}/api/v1/pending/worker/earnings/statements?limit=${overMax}`,
          { headers: authHeaders }
        );
        assert.equal(res.status, 200, `limit=${overMax} must clamp, not reject`);
        const json = (await res.json()) as { data: { limit: number; items: unknown[] } };
        assert.equal(json.data.limit, PENDING_WORKER_MAX_LIMIT, `limit=${overMax} must report the ceiling`);
        assert.ok(
          json.data.items.length <= PENDING_WORKER_MAX_LIMIT,
          `limit=${overMax} must not return more rows than the ceiling`
        );
      }

      const badCursorRes = await fetch(
        `${srv.baseUrl}/api/v1/pending/worker/earnings/statements?cursor=not-valid-base64`,
        { headers: authHeaders }
      );
      assert.equal(badCursorRes.status, 400);
      const badCursorJson = (await badCursorRes.json()) as { code: string };
      assert.equal(badCursorJson.code, 'INVALID_CURSOR');
    } finally {
      await srv.close();
    }
  });

  it('9. guarantees zero external runtime dependencies in worker API and internal response safety', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'v4PendingWorkerApi.ts'),
      'utf8'
    );
    const importMatches = [...source.matchAll(/import\s+(?:type\s+)?[^'"]+from\s+['"]([^'"]+)['"]/g)].map(
      (m) => m[1]
    );
    // './v4MethodAllowHeader' ([V4-ALLOW-R1], RFC 9110 405 Allow) is first-party; the transitive census
    // below proves it contributes no third-party and no runtime `node:` dependency.
    // './v4PendingPagination' is first-party and imports nothing at all, so admitting it cannot smuggle a
    // third-party dependency past the transitive census below; it is the shared limit contract that replaced
    // this module's private (and divergent) copy.
    assert.deepEqual(importMatches, [
      'node:http',
      './v4PendingPagination',
      './v4PendingReadSafety',
      './v4MethodAllowHeader',
    ]);
    assertTransitiveFirstPartyOnly(importMatches, path.join(process.cwd(), 'server'));
    const safetySource = fs.readFileSync(path.join(process.cwd(), 'server', 'v4PendingReadSafety.ts'), 'utf8');
    assert.doesNotMatch(safetySource, /\b(?:import|require)\s*(?:\(|[^;]*from)/);
    assert.equal(/\brequire\s*\(/.test(source), false);
    assert.equal(PENDING_WORKER_DEFAULT_LIMIT, 25);
    assert.equal(PENDING_WORKER_MAX_LIMIT, 100);
  });
});

/**
 * Transitive first-party dependency census.
 *
 * The import list asserted above is an exact allowlist, so admitting a first-party specifier is only
 * honest if that module cannot smuggle a real dependency in behind it. This walks the relative
 * specifiers recursively and requires every transitive import to be a `node:` specifier that is
 * imported **type-only** (erased at runtime). Strictly stronger than the previous one-level check.
 */
function assertTransitiveFirstPartyOnly(
  specifiers: string[],
  entryDir: string,
  seen = new Set<string>()
): void {
  for (const spec of specifiers) {
    if (spec.startsWith('node:')) continue;
    assert.ok(spec.startsWith('.'), `dependency census: non-first-party dependency ${spec}`);
    const resolved = path.resolve(entryDir, `${spec}.ts`);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    const depSrc = fs.readFileSync(resolved, 'utf8');
    const stmts = [...depSrc.matchAll(/\bimport\s+(type\s+)?[^;]*?from\s+['"]([^'"]+)['"]/g)];
    for (const [, typeOnly, depSpec] of stmts) {
      assert.ok(
        depSpec.startsWith('node:'),
        `${spec} must contribute zero dependencies to the census (found ${depSpec})`
      );
      assert.ok(
        Boolean(typeOnly),
        `${spec} may only use ${depSpec} type-only, otherwise the census module gains a runtime dependency`
      );
    }
    assertTransitiveFirstPartyOnly(stmts.map((m) => m[2]), path.dirname(resolved), seen);
  }
}

it('re-probes runtime role on the same read-only transaction and never echoes poisoned payment data', async () => {
  const options = { rolbypassrls: false, fixtures: createDefaultFixtures() };
  const { pool, queries } = createPgHarness(options);
  const srv = await startTestServer(() => ({ authenticate: headerAuth, pool, txRole: 'app_runtime' }));
  const headers = { 'x-test-role': 'WORKER', 'x-test-user': WORKER_1, 'x-test-tenant': TENANT_A };
  try {
    const endpoint = srv.baseUrl + '/api/v1/pending/worker/earnings/status';
    assert.equal((await fetch(endpoint, { headers })).status, 200);
    options.rolbypassrls = true;
    assert.equal((await fetch(endpoint, { headers })).status, 503);
    assert.equal(queries.filter(q => q.text.includes('FROM pg_roles')).length, 2);
    options.rolbypassrls = false;
    const poison = 'raw-sensitive-synthetic-fixture';
    options.fixtures.workerPayoutTrackers[0].worker_fee_paise = poison;
    const response = await fetch(endpoint, { headers });
    assert.equal(response.status, 500);
    assert.doesNotMatch(await response.text(), /raw-sensitive-synthetic-fixture/);
  } finally {
    await srv.close();
  }
});

it('redacts persisted sensitive free text, never returns QR grant IDs, and rejects unknown fees', async () => {
  const fixtures = createDefaultFixtures();
  const poison = 'OTP: 123456';
  fixtures.shiftExecutionEvents[0].coarse_zone = poison;
  fixtures.supportTicketEvents[0].safe_summary = poison;
  fixtures.supportTicketEvents[0].ticket_ref = 'WKSUP-123456';
  const { pool } = createPgHarness({ fixtures });
  const srv = await startTestServer(() => ({ authenticate: headerAuth, pool, txRole: 'app_runtime' }));
  const headers = { 'x-test-role': 'WORKER', 'x-test-user': WORKER_1, 'x-test-tenant': TENANT_A };
  try {
    for (const route of ['scan/offline-queue', 'scan/fallback', 'scan/receipts']) {
      const response = await fetch(srv.baseUrl + '/api/v1/pending/worker/' + route, { headers });
      assert.equal(response.status, 200);
      const body = await response.text();
      assert.doesNotMatch(body, /123456|qrJti|qr_jti/);
      if (route === 'scan/offline-queue') assert.equal(JSON.parse(body).data.items[0].coarseZone, null);
      if (route === 'scan/fallback') {
        assert.equal(JSON.parse(body).data.items[0].safeSummary, null);
        assert.equal(JSON.parse(body).data.items[0].ticketRef, null);
      }
    }
    fixtures.supportTicketEvents[0].fee_paise = null;
    assert.equal((await fetch(srv.baseUrl + '/api/v1/pending/worker/scan/fallback', { headers })).status, 500);
  } finally {
    await srv.close();
  }
});
