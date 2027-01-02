/**
 * AtithiOps V14.57 — Wave G End-to-End Vizag Pilot Golden-Path & Hardening Tests
 * (`server/pilotGoldenPath.test.ts`)
 *
 * Offline tests always run cleanly without PostgreSQL:
 *   - `resolveGstRateBps` slab resolution & rejection of unsupported slabs
 *   - `GET /api/v1/governance/outbox/dead-letter` auth (401), RBAC (403), method (405)
 *   - Mock-pool SQL contract for dead-letter listing + `failedCount` and invoice `gst_rate_bps`
 *
 * Live PG16 golden-path test runs whenever `DATABASE_URL` is set (GitHub CI `postgres16` job)
 * as the restricted `app_runtime` role with real PostgreSQL-backed product sessions across
 * Waves A–F + Wave G migration `011` CHECK constraints.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
import { signSessionToken } from './auth';
import { createPgPool, withTenantTx, type QueryablePool } from './db';
import { createPgProductRepository } from './productPgRepository';
import {
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  createInMemoryProductRepository,
  hashPassword,
  hashToken,
  signProductSessionToken,
  type DevSeedUserSpec,
  type ProductRepository,
  type ProductRole,
} from './productApi';
import { getIstIsoDate } from './pilotOpsApi';
import { clearWaveERestrictedDbRoleCacheForPool, resolveGstRateBps } from './waveEApi';
import { clearWaveFRestrictedDbRoleCacheForPool } from './waveFApi';

const TEST_SESSION_SECRET = 'wave-g-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-g-test-product-secret-fedcba9876543210';

const TENANT_OFFLINE = '66666666-6666-4666-8666-666666666601';
const ADMIN_OFFLINE = 'eeeeeeee-6666-4666-8666-666666666601';
const BUYER_OFFLINE = 'bbbbbbbb-6666-4666-8666-666666666601';
const WORKER_OFFLINE = 'aaaaaaaa-6666-4666-8666-666666666601';

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-g-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    {
      tenantId: TENANT_OFFLINE,
      id: ADMIN_OFFLINE,
      email: 'admin@waveg.test',
      role: 'ADMIN',
      displayName: 'Admin G',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_OFFLINE,
      id: BUYER_OFFLINE,
      email: 'buyer@waveg.test',
      role: 'BUYER',
      displayName: 'Buyer G',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_OFFLINE,
      id: WORKER_OFFLINE,
      email: 'worker@waveg.test',
      role: 'WORKER',
      displayName: 'Worker G',
      propertyId: null,
      passwordHash,
    },
  ];
  return createInMemoryProductRepository({ seedUsers });
}

async function issueProductToken(
  repo: ProductRepository,
  sub: string,
  tenantId: string,
  role: ProductRole
): Promise<string> {
  // [V4-CI-FLAKE] created_at must land inside the +/-1s window enforced by
  // atithi_product_v1.guard_bearer_session_insert (db/migrations/033c_v4_08s5_s6_hardening.sql:202), which is
  // measured against the DATABASE clock at INSERT execution time. Truncating to whole seconds silently spends
  // up to 999ms of that 1000ms budget before the pool checkout even begins, so the insert races CI latency and
  // intermittently dies with 42501 BEARER_SESSION_CREATED_AT_OUT_OF_WINDOW (postgres16 run #575, waveQ:388).
  // Integer seconds stay correct for the JWT claims (RFC 7519 requires NumericDate); only the stamped creation
  // instant changes, matching the product login path (server/productApi.ts uses new Date(nowMs)).
  const nowMs = Date.now();
  const now = Math.floor(nowMs / 1000);
  const jti = crypto.randomUUID();
  const token = signProductSessionToken(
    {
      sub,
      tenantId,
      role,
      aud: PRODUCT_TOKEN_AUDIENCE,
      typ: PRODUCT_TOKEN_TYPE,
      jti,
      iat: now,
      exp: now + 3600,
    },
    TEST_PRODUCT_SECRET
  );
  await repo.createSession({
    tenantId,
    jti,
    userId: sub,
    tokenHash: hashToken(token),
    audience: PRODUCT_TOKEN_AUDIENCE,
    expiresAt: new Date((now + 3600) * 1000).toISOString(),
    revokedAt: null,
    createdAt: new Date(nowMs).toISOString(),
  });
  return token;
}

function makeBareEngineToken(sub: string, tenantId: string, role: ProductRole): string {
  const now = Math.floor(Date.now() / 1000);
  return signSessionToken(
    { sub, tenantId, role, typ: 'session', iat: now, exp: now + 3600 },
    TEST_SESSION_SECRET
  );
}

async function withNoDbEnv<T>(fn: () => Promise<T>): Promise<T> {
  const keys = ['DATABASE_URL', 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'];
  const saved: Record<string, string | undefined> = {};
  for (const k of keys) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  try {
    return await fn();
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

async function startServer(repo: ProductRepository, pgPool?: QueryablePool) {
  const server = createAtithiOpsServer({
    nodeEnv: 'test',
    sessionSecret: TEST_SESSION_SECRET,
    productSessionSecret: TEST_PRODUCT_SECRET,
    productRepository: repo,
    ...(pgPool ? { pgPool } : { databaseUrl: '' }),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

async function stopServer(server: http.Server): Promise<void> {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve()))
  );
}

async function jsonReq(
  baseUrl: string,
  path: string,
  init: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}
) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      ...(init.headers ?? {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  return { status: res.status, text, json };
}

function addDaysIst(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

test('[V14.57] resolveGstRateBps derives exact allowlisted slab and rejects invalid slabs', () => {
  assert.equal(resolveGstRateBps(100000, 18000), 1800);
  assert.equal(resolveGstRateBps(0, 0), 1800);
  assert.equal(resolveGstRateBps(100000, 5000), 500);
  assert.equal(resolveGstRateBps(100000, 12000), 1200);
  assert.equal(resolveGstRateBps(100000, 28000), 2800);
  assert.equal(resolveGstRateBps(100000, 0, 0), 0);
  assert.equal(resolveGstRateBps(100000, 5000, 500), 500);
  assert.throws(() => resolveGstRateBps(100000, 10000, 1000), /Unsupported GST rate slab/);
  assert.throws(() => resolveGstRateBps(100000, 12345), /allowlisted Indian GST rate slab/);
});

test('[V14.57] Wave G offline contracts: dead-letter auth/RBAC/method/SQL & invoice gstRateBps persistence', async () => {
  await withNoDbEnv(async () => {
    const repo = createSeededRepo();
    const recordedSql: Array<{ sql: string; params: unknown[] | undefined }> = [];
    const failedJobId = crypto.randomUUID();
    const createdInvId = crypto.randomUUID();
    const todayIst = getIstIsoDate();

    const mockPool: QueryablePool = {
      async connect() {
        return {
          async query(sql: string, params?: unknown[]) {
            const trimmed = sql.trim();
            recordedSql.push({ sql: trimmed, params });

            if (trimmed === 'BEGIN' || trimmed === 'COMMIT' || trimmed === 'ROLLBACK') {
              return { rows: [] };
            }
            if (trimmed.includes('set_config(')) {
              return { rows: [] };
            }
            if (trimmed.includes('pg_roles')) {
              return { rows: [{ rolsuper: false, rolbypassrls: false }] };
            }
            if (trimmed.includes('COUNT(*)::int AS failed_count')) {
              return { rows: [{ failed_count: 1 }] };
            }
            if (
              trimmed.includes('FROM atithi_product_v1.notification_outbox') &&
              trimmed.includes("status = 'FAILED'")
            ) {
              return {
                rows: [
                  {
                    id: failedJobId,
                    tenant_id: TENANT_OFFLINE,
                    recipient_user_id: WORKER_OFFLINE,
                    template_key: 'shift.reminder',
                    purpose: 'SHIFT_ALERT',
                    locale: 'en',
                    idempotency_key: 'dlq-1',
                    status: 'FAILED',
                    attempts: 1,
                    max_attempts: 1,
                    lease_until: null,
                    claimed_by: 'worker-dlq',
                    created_at: '2026-12-27T08:00:00.000Z',
                    created_at_cursor: '2026-12-27 08:00:00.123456+00',
                    updated_at: '2026-12-27T08:06:00.000Z',
                  },
                ],
              };
            }
            if (trimmed.includes('FROM atithi_product_v1.users WHERE id = $1')) {
              return { rows: [{ role: 'BUYER' }] };
            }
            if (trimmed.includes('INSERT INTO atithi_product_v1.gst_serial_counters')) {
              return { rows: [{ last_seq: 1 }] };
            }
            if (trimmed.includes('INSERT INTO atithi_product_v1.gst_invoices')) {
              return {
                rows: [
                  {
                    id: createdInvId,
                    tenant_id: TENANT_OFFLINE,
                    booking_id: null,
                    org_user_id: BUYER_OFFLINE,
                    fy_code: '26-27',
                    invoice_number: 'AO2627INV000001',
                    taxable_paise: '100000',
                    gst_paise: '18000',
                    total_paise: '118000',
                    gst_rate_bps: 1800,
                    sac_code: '998519',
                    issue_date: todayIst,
                    created_at: '2026-12-27T08:00:00.000Z',
                  },
                ],
              };
            }
            return { rows: [] };
          },
          release() {
            // no-op
          },
        } as never;
      },
      async query(sql: string, params?: unknown[]) {
        recordedSql.push({ sql: sql.trim(), params });
        if (sql.includes('pg_roles')) {
          return {
            rows: [{ rolsuper: false, rolbypassrls: false }],
            command: 'SELECT',
            rowCount: 1,
            oid: 0,
            fields: [],
          } as never;
        }
        return { rows: [], command: 'SELECT', rowCount: 0, oid: 0, fields: [] } as never;
      },
      async end() {
        // no-op
      },
    };

    const { server, baseUrl } = await startServer(repo, mockPool);
    try {
      const bareTok = makeBareEngineToken(ADMIN_OFFLINE, TENANT_OFFLINE, 'ADMIN');
      assert.equal((await jsonReq(baseUrl, '/api/v1/governance/outbox/dead-letter')).status, 401);
      assert.equal(
        (await jsonReq(baseUrl, '/api/v1/governance/outbox/dead-letter', { token: bareTok })).status,
        401
      );

      const adminTok = await issueProductToken(repo, ADMIN_OFFLINE, TENANT_OFFLINE, 'ADMIN');
      const buyerTok = await issueProductToken(repo, BUYER_OFFLINE, TENANT_OFFLINE, 'BUYER');
      const workerTok = await issueProductToken(repo, WORKER_OFFLINE, TENANT_OFFLINE, 'WORKER');

      assert.equal(
        (await jsonReq(baseUrl, '/api/v1/governance/outbox/dead-letter', { token: buyerTok })).status,
        403
      );
      assert.equal(
        (await jsonReq(baseUrl, '/api/v1/governance/outbox/dead-letter', { token: workerTok })).status,
        403
      );
      assert.equal(
        (
          await jsonReq(baseUrl, '/api/v1/governance/outbox/dead-letter', {
            method: 'POST',
            token: adminTok,
            body: {},
          })
        ).status,
        405
      );

      const dlqRes = await jsonReq(baseUrl, '/api/v1/governance/outbox/dead-letter', {
        token: adminTok,
      });
      assert.equal(dlqRes.status, 200, dlqRes.text);
      const dlqData = dlqRes.json?.data as {
        items: Array<{ id: string; status: string }>;
        nextCursor: string | null;
        failedCount: number;
      };
      assert.equal(dlqData.failedCount, 1);
      assert.equal(dlqData.nextCursor, null);
      assert.equal(dlqData.items.length, 1);
      assert.equal(dlqData.items[0].id, failedJobId);
      assert.equal(dlqData.items[0].status, 'FAILED');
      assert.ok(
        recordedSql.some(
          (q) =>
            q.sql.includes("WHERE status = 'FAILED'") &&
            q.sql.includes('created_at::text AS created_at_cursor')
        )
      );

      const invRes = await jsonReq(baseUrl, '/api/v1/commercial/invoices', {
        method: 'POST',
        token: adminTok,
        body: {
          orgUserId: BUYER_OFFLINE,
          taxablePaise: 100000,
          gstPaise: 18000,
          sacCode: '998519',
          issueDate: todayIst,
        },
      });
      assert.equal(invRes.status, 503, invRes.text);
      assert.equal(invRes.json?.code, 'FEATURE_HELD_PENDING_035');
      const insertCall = recordedSql.find((q) =>
        q.sql.includes('INSERT INTO atithi_product_v1.gst_invoices')
      );
      assert.equal(insertCall, undefined);
    } finally {
      clearWaveERestrictedDbRoleCacheForPool(mockPool);
      clearWaveFRestrictedDbRoleCacheForPool(mockPool);
      await stopServer(server);
    }
  });
});

test(
  '[V14.57] Vizag Pilot end-to-end golden path (Waves A-G) as restricted app_runtime',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const databaseUrl = process.env.DATABASE_URL!;
    const pool = createPgPool({ connectionString: databaseUrl });
    const runTag = crypto.randomBytes(4).toString('hex');
    const tenantId = crypto.randomUUID();
    const propId = crypto.randomUUID();
    const bookingId = crypto.randomUUID();
    const bookingOverlapId = crypto.randomUUID();

    const ids = {
      admin: crypto.randomUUID(),
      admin2: crypto.randomUUID(),
      buyer: crypto.randomUUID(),
      agency: crypto.randomUUID(),
      worker: crypto.randomUUID(),
    };
    const emails = {
      admin: `gp-admin-${runTag}@vizag.test`,
      admin2: `gp-admin2-${runTag}@vizag.test`,
      buyer: `gp-buyer-${runTag}@vizag.test`,
      agency: `gp-agency-${runTag}@vizag.test`,
      worker: `gp-worker-${runTag}@vizag.test`,
    };
    const pw = `GpPass!${runTag}`;
    const pwHash = hashPassword(pw);
    const todayIst = getIstIsoDate();
    const futureIst = addDaysIst(todayIst, 120);
    const shiftDayIst = addDaysIst(todayIst, 1);
    const quoteValidUntil = `${addDaysIst(todayIst, 2)}T12:00:00.000Z`;
    const shiftStart = `${shiftDayIst}T06:30:00.000Z`; // 12:00 IST
    const shiftEnd = `${shiftDayIst}T12:30:00.000Z`; // 18:00 IST
    const overlapStart = `${shiftDayIst}T08:30:00.000Z`; // 14:00 IST
    const overlapEnd = `${shiftDayIst}T14:30:00.000Z`; // 20:00 IST
    const workerRosterId = crypto.randomUUID();
    const workerPhoneHash = crypto.createHash('sha256').update(`worker-phone:${runTag}`).digest('hex');

    await withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client) => {
      const users = [
        [ids.admin, emails.admin, 'ADMIN', 'Vizag Admin', null],
        [ids.admin2, emails.admin2, 'ADMIN', 'Vizag Admin Checker', null],
        [ids.buyer, emails.buyer, 'BUYER', 'Vizag Hotel Buyer', propId],
        [ids.agency, emails.agency, 'AGENCY', 'Vizag Staffing Agency', null],
        [ids.worker, emails.worker, 'WORKER', 'Vizag Captain', null],
      ] as const;
      for (const [id, email, role, displayName, propertyId] of users) {
        await client.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [tenantId, id, email, role, displayName, propertyId, pwHash]
        );
      }

      for (const [bId, title] of [
        [bookingId, 'Vizag Beachside Banquet'],
        [bookingOverlapId, 'Vizag Overlap Check Shift'],
      ] as const) {
        await client.query(
          `INSERT INTO atithi_product_v1.bookings
             (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
           VALUES ($1, $2, $3, $1, $4, $5, 'BANQUET_SERVER', 4, $6, $7, 'OPEN', 1)`,
          [tenantId, bId, ids.buyer, propId, title, shiftStart, shiftEnd]
        );
      }

      // Seed Wave A worker roster & accepted seat assignment required by POST /api/v1/pilot-ops/shift-alerts
      await client.query(
        `INSERT INTO atithi_product_v1.workers
           (tenant_id, id, user_id, agency_id, display_name, phone_hash, verified, active)
         VALUES ($1, $2, $3, $4, 'Vizag Captain', $5, true, true)`,
        [tenantId, workerRosterId, ids.worker, ids.agency, workerPhoneHash]
      );
      await client.query(
        `INSERT INTO atithi_product_v1.assignments
           (tenant_id, id, booking_id, seat_no, worker_id, status, row_version)
         VALUES ($1, $2, $3, 1, $4, 'ACCEPTED', 1)`,
        [tenantId, crypto.randomUUID(), bookingId, workerRosterId]
      );
    });

    const repo = createPgProductRepository(pool, { role: 'app_runtime' });
    const { server, baseUrl } = await startServer(repo, pool);
    const login = async (email: string) => {
      const r = await jsonReq(baseUrl, '/api/v1/auth/login', {
        method: 'POST',
        body: { email, password: pw },
      });
      assert.equal(r.status, 200, `Login failed for ${email}: ${r.text}`);
      return String(r.json?.token);
    };

    try {
      const adminTok = await login(emails.admin);
      const admin2Tok = await login(emails.admin2);
      const buyerTok = await login(emails.buyer);
      const agencyTok = await login(emails.agency);
      const workerTok = await login(emails.worker);

      // Step 1: Compliance doc -> Maker!=Checker review -> shift quote -> accept -> worker assignment + PG16 overlap exclusion
      const pendingDoc = await jsonReq(baseUrl, '/api/v1/marketplace/compliance-docs', {
        method: 'POST',
        token: agencyTok,
        body: {
          docType: 'FSSAI',
          refMasked: 'FSS-1A2B3C',
          expiryDate: futureIst,
        },
      });
      assert.equal(pendingDoc.status, 201, pendingDoc.text);
      assert.equal((pendingDoc.json?.data as { status: string }).status, 'PENDING');

      const verifiedDoc = await jsonReq(baseUrl, '/api/v1/marketplace/compliance-docs', {
        method: 'POST',
        token: adminTok,
        body: {
          agencyUserId: ids.agency,
          docType: 'LABOUR_LICENSE',
          refMasked: 'LAB-4D5E6F',
          expiryDate: futureIst,
          status: 'VERIFIED',
        },
      });
      assert.equal(verifiedDoc.status, 201, verifiedDoc.text);
      assert.equal((verifiedDoc.json?.data as { status: string }).status, 'PENDING');
      const verifiedDocId = String((verifiedDoc.json?.data as { id: string }).id);
      const docReview = await jsonReq(
        baseUrl,
        `/api/v1/marketplace/compliance-docs/${verifiedDocId}/review`,
        {
          method: 'POST',
          token: admin2Tok,
          body: { decision: 'VERIFIED', reviewNote: 'Pilot checker approval' },
        }
      );
      assert.equal(docReview.status, 201, docReview.text);
      assert.equal((docReview.json?.data as { effectiveStatus: string }).effectiveStatus, 'VERIFIED');

      const quote1 = await jsonReq(baseUrl, '/api/v1/marketplace/quotes', {
        method: 'POST',
        token: agencyTok,
        body: {
          bookingId,
          quotedRatePaise: 85000,
          headcount: 4,
          validUntil: quoteValidUntil,
          notes: 'Vizag pilot banquet staffing quote',
        },
      });
      assert.equal(quote1.status, 201, quote1.text);
      const quote1Id = String((quote1.json?.data as { id: string }).id);

      const quote2 = await jsonReq(baseUrl, '/api/v1/marketplace/quotes', {
        method: 'POST',
        token: agencyTok,
        body: {
          bookingId: bookingOverlapId,
          quotedRatePaise: 85000,
          headcount: 2,
          validUntil: quoteValidUntil,
        },
      });
      assert.equal(quote2.status, 201, quote2.text);
      const quote2Id = String((quote2.json?.data as { id: string }).id);

      for (const qId of [quote1Id, quote2Id]) {
        const accepted = await jsonReq(baseUrl, `/api/v1/marketplace/quotes/${qId}/accept`, {
          method: 'POST',
          token: buyerTok,
        });
        assert.equal(accepted.status, 200, accepted.text);
      }

      const assigned = await jsonReq(baseUrl, '/api/v1/marketplace/assignments', {
        method: 'POST',
        token: agencyTok,
        body: {
          bookingId,
          workerUserId: ids.worker,
          shiftStart,
          shiftEnd,
          status: 'ACTIVE',
        },
      });
      assert.equal(assigned.status, 201, assigned.text);

      const overlap = await jsonReq(baseUrl, '/api/v1/marketplace/assignments', {
        method: 'POST',
        token: agencyTok,
        body: {
          bookingId: bookingOverlapId,
          workerUserId: ids.worker,
          shiftStart: overlapStart,
          shiftEnd: overlapEnd,
          status: 'ACTIVE',
        },
      });
      assert.equal(overlap.status, 409, overlap.text);
      assert.equal(overlap.json?.code, 'WORKER_SHIFT_CONFLICT');

      // Step 2: Worker logs shift_alerts, posh_acknowledgements, and masked worker_kyc_docs
      const alert = await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-alerts', {
        method: 'POST',
        token: workerTok,
        body: {
          shiftRef: bookingId,
          alertType: 'RUNNING_LATE',
          etaMinutes: 15,
          note: 'Traffic near Beach Road',
        },
      });
      assert.equal(alert.status, 201, alert.text);

      const poshHash = crypto.createHash('sha256').update(`posh-v1:${runTag}`).digest('hex');
      const posh = await jsonReq(baseUrl, '/api/v1/trust/posh-ack', {
        method: 'POST',
        token: workerTok,
        body: {
          policyVersion: 'posh-2026.1',
          ackSha256: poshHash,
          locale: 'en',
        },
      });
      assert.equal(posh.status, 201, posh.text);

      const kyc = await jsonReq(baseUrl, '/api/v1/pilot-ops/worker-kyc', {
        method: 'POST',
        token: workerTok,
        body: {
          docType: 'AADHAAR',
          last4Masked: '4321',
          expiryDate: futureIst,
        },
      });
      assert.equal(kyc.status, 201, kyc.text);

      // Step 3: Buyer submits shift close (SUBMITTED) -> Admin approves (FINANCE_APPROVED)
      const submittedClose = await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-closes', {
        method: 'POST',
        token: buyerTok,
        body: {
          bookingId,
          approvedHeadcount: 4,
          status: 'SUBMITTED',
          notes: 'Full crew completed banquet service',
        },
      });
      assert.equal(submittedClose.status, 201, submittedClose.text);

      const approvedClose = await jsonReq(baseUrl, '/api/v1/pilot-ops/shift-closes', {
        method: 'POST',
        token: adminTok,
        body: {
          bookingId,
          approvedHeadcount: 4,
          status: 'FINANCE_APPROVED',
          notes: 'Approved for billing cycle',
        },
      });
      assert.equal(approvedClose.status, 503, approvedClose.text);
      assert.equal(approvedClose.json?.code, 'FEATURE_HELD_PENDING_035');

      await withTenantTx(pool, { tenantId, role: 'app_runtime' }, (client) =>
        client.query(
          `INSERT INTO atithi_product_v1.finance_shift_closes
             (id, tenant_id, booking_id, closed_by_user_id, actor_role, approved_headcount, status, notes)
           VALUES ($1, $2, $3, $4, 'ADMIN', 4, 'FINANCE_APPROVED', 'Seeded approved cycle for summary')`,
          [crypto.randomUUID(), tenantId, bookingId, ids.admin]
        )
      );

      // Step 4: Single-admin POST /invoices held pending migration 035 (503 FEATURE_HELD_PENDING_035)
      const inv18 = await jsonReq(baseUrl, '/api/v1/commercial/invoices', {
        method: 'POST',
        token: adminTok,
        body: {
          bookingId,
          orgUserId: ids.buyer,
          taxablePaise: 100000,
          gstPaise: 18000,
          sacCode: '998519',
          issueDate: todayIst,
        },
      });
      assert.equal(inv18.status, 503, inv18.text);
      assert.equal(inv18.json?.code, 'FEATURE_HELD_PENDING_035');

      const inv5 = await jsonReq(baseUrl, '/api/v1/commercial/invoices', {
        method: 'POST',
        token: adminTok,
        body: {
          orgUserId: ids.buyer,
          taxablePaise: 100000,
          gstPaise: 5000,
          gstRateBps: 500,
          sacCode: '998519',
          issueDate: todayIst,
        },
      });
      assert.equal(inv5.status, 503, inv5.text);
      assert.equal(inv5.json?.code, 'FEATURE_HELD_PENDING_035');

      const seededInvId = crypto.randomUUID();
      await withTenantTx(pool, { tenantId, role: 'app_runtime' }, (client) =>
        client.query(
          `INSERT INTO atithi_product_v1.gst_invoices
             (id, tenant_id, booking_id, org_user_id, fy_code, invoice_number, taxable_paise, gst_paise, total_paise, gst_rate_bps, sac_code, issue_date)
           VALUES ($1, $2, $3, $4, '26-27', $5, 100000, 18000, 118000, 1800, '998519', $6::date)`,
          [seededInvId, tenantId, bookingId, ids.buyer, `INV${seededInvId.slice(0, 6).toUpperCase()}`, todayIst]
        )
      );
      const inv18Data = { id: seededInvId };

      const invList = await jsonReq(baseUrl, '/api/v1/commercial/invoices', { token: buyerTok });
      assert.equal(invList.status, 200, invList.text);
      const listed = (invList.json?.data as { items: Array<{ id: string; gstRateBps: number | null }> }).items;
      assert.equal(listed.find((x) => x.id === inv18Data.id)?.gstRateBps, 1800);

      const validCn = await jsonReq(baseUrl, '/api/v1/commercial/adjustment-notes', {
        method: 'POST',
        token: adminTok,
        body: {
          invoiceId: inv18Data.id,
          noteKind: 'CN',
          amountPaise: 20000,
          reason: 'Pilot goodwill adjustment',
          issueDate: todayIst,
        },
      });
      assert.equal(validCn.status, 503, validCn.text);
      assert.equal(validCn.json?.code, 'FEATURE_HELD_PENDING_035');

      const overCapCn = await jsonReq(baseUrl, '/api/v1/commercial/adjustment-notes', {
        method: 'POST',
        token: adminTok,
        body: {
          invoiceId: inv18Data.id,
          noteKind: 'CN',
          amountPaise: 100000,
          reason: 'Exceeds remaining invoice balance',
          issueDate: todayIst,
        },
      });
      assert.equal(overCapCn.status, 503, overCapCn.text);
      assert.equal(overCapCn.json?.code, 'FEATURE_HELD_PENDING_035');

      // Step 5: Non-cash credits POST held pending migration 035 (503 FEATURE_HELD_PENDING_035)
      const grant = await jsonReq(baseUrl, '/api/v1/commercial/credits', {
        method: 'POST',
        token: adminTok,
        body: {
          orgUserId: ids.buyer,
          entryKind: 'GRANT',
          deltaPaise: 50000,
          referenceNote: 'Vizag pilot service credit grant',
          idempotencyKey: `gp-grant-${runTag}`,
        },
      });
      assert.equal(grant.status, 503, grant.text);
      assert.equal(grant.json?.code, 'FEATURE_HELD_PENDING_035');

      const consume = await jsonReq(baseUrl, '/api/v1/commercial/credits', {
        method: 'POST',
        token: buyerTok,
        body: {
          entryKind: 'CONSUME',
          deltaPaise: -20000,
          referenceNote: 'Applied to urgent shift listing',
          idempotencyKey: `gp-consume-${runTag}`,
        },
      });
      assert.equal(consume.status, 503, consume.text);
      assert.equal(consume.json?.code, 'FEATURE_HELD_PENDING_035');

      const overdraft = await jsonReq(baseUrl, '/api/v1/commercial/credits', {
        method: 'POST',
        token: buyerTok,
        body: {
          entryKind: 'CONSUME',
          deltaPaise: -40000,
          referenceNote: 'Overdraft must fail',
          idempotencyKey: `gp-overdraft-${runTag}`,
        },
      });
      assert.equal(overdraft.status, 503, overdraft.text);
      assert.equal(overdraft.json?.code, 'FEATURE_HELD_PENDING_035');

      // Step 6: DPDP consent -> outbox enqueue -> atomic claim -> exhausted FAILED sweep -> dead-letter endpoint
      const consent = await jsonReq(baseUrl, '/api/v1/pilot-ops/dpdp-consents', {
        method: 'POST',
        token: workerTok,
        body: {
          items: [
            {
              purpose: 'SHIFT_ALERT',
              granted: true,
              requestType: 'CONSENT',
              locale: 'en',
              policyVersion: 'v1.0',
            },
          ],
        },
      });
      assert.equal(consent.status, 201, consent.text);

      const enqueued = await jsonReq(baseUrl, '/api/v1/governance/outbox', {
        method: 'POST',
        token: adminTok,
        body: {
          recipientUserId: ids.worker,
          templateKey: 'shift.reminder',
          purpose: 'SHIFT_ALERT',
          locale: 'en',
          idempotencyKey: `gp-outbox-${runTag}`,
          maxAttempts: 1,
        },
      });
      assert.equal(enqueued.status, 201, enqueued.text);
      const outboxId = String((enqueued.json?.data as { id: string }).id);

      const claim1 = await jsonReq(baseUrl, '/api/v1/governance/outbox/claim', {
        method: 'POST',
        token: adminTok,
        body: { workerId: 'gp-worker-1', limit: 5 },
      });
      assert.equal(claim1.status, 200, claim1.text);
      assert.equal((claim1.json?.data as { items: Array<{ id: string }> }).items[0]?.id, outboxId);

      // Force lease expiry so next claim sweeps exhausted job to FAILED
      await withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client) => {
        await client.query(
          `UPDATE atithi_product_v1.notification_outbox
           SET lease_until = now() - interval '1 minute'
           WHERE id = $1`,
          [outboxId]
        );
      });

      const claim2 = await jsonReq(baseUrl, '/api/v1/governance/outbox/claim', {
        method: 'POST',
        token: adminTok,
        body: { workerId: 'gp-worker-2', limit: 5 },
      });
      assert.equal(claim2.status, 200, claim2.text);

      const dlq = await jsonReq(baseUrl, '/api/v1/governance/outbox/dead-letter', {
        token: adminTok,
      });
      assert.equal(dlq.status, 200, dlq.text);
      const dlqData = dlq.json?.data as {
        items: Array<{ id: string; status: string }>;
        nextCursor: string | null;
        failedCount: number;
      };
      assert.equal(dlqData.failedCount, 1);
      assert.equal(dlqData.nextCursor, null);
      assert.equal(dlqData.items[0]?.id, outboxId);
      assert.equal(dlqData.items[0]?.status, 'FAILED');

      // Step 7: Worker files ERASURE -> Admin sets legalHold -> Admin COMPLETED blocked with 409 LEGAL_HOLD_ACTIVE
      const erasure = await jsonReq(baseUrl, '/api/v1/governance/dpdp-requests', {
        method: 'POST',
        token: workerTok,
        body: {
          requestKind: 'ERASURE',
          reasonNote: 'Worker requested DPDP Rule 14 account erasure',
        },
      });
      assert.equal(erasure.status, 201, erasure.text);
      const erasureId = String((erasure.json?.data as { id: string }).id);

      const holdSet = await jsonReq(baseUrl, `/api/v1/governance/dpdp-requests/${erasureId}`, {
        method: 'PATCH',
        token: adminTok,
        body: {
          rowVersion: 1,
          status: 'BLOCKED_LEGAL_HOLD',
          legalHold: true,
          summary: 'Legal hold applied during dispute review',
        },
      });
      assert.equal(holdSet.status, 200, holdSet.text);

      const legacyComplete = await jsonReq(baseUrl, `/api/v1/governance/dpdp-requests/${erasureId}`, {
        method: 'PATCH',
        token: adminTok,
        body: {
          rowVersion: 2,
          status: 'COMPLETED',
          summary: 'Attempted legacy completion while legal hold is active',
        },
      });
      assert.equal(legacyComplete.status, 409, legacyComplete.text);
      assert.equal(legacyComplete.json?.code, 'USE_AUTHORITATIVE_SAFETY_ROUTE');

      const blockedComplete = await jsonReq(baseUrl, `/api/v1/safety/dpdp/requests/${erasureId}/decide`, {
        method: 'POST',
        token: adminTok,
        body: {
          expectedRowVersion: 2,
          status: 'COMPLETED',
          summary: 'Attempted completion while legal hold is active',
        },
      });
      assert.equal(blockedComplete.status, 409, blockedComplete.text);
      assert.equal(blockedComplete.json?.code, 'LEGAL_HOLD_ACTIVE');

      // Step 8: Command Centre Summary returns PG16_LIVE with real non-zero counts
      const summaryRes = await jsonReq(baseUrl, '/api/v1/pilot-ops/command-centre/summary', {
        token: adminTok,
      });
      assert.equal(summaryRes.status, 200, summaryRes.text);
      const summary = summaryRes.json?.data as {
        source: string;
        bookings: { total: number };
        shiftAlerts: { total: number };
        workerKyc: { total: number };
        dpdpConsents: { total: number; consents: number };
        financeShiftCloses: { total: number; submitted: number; financeApproved: number };
      };
      assert.equal(summary.source, 'PG16_LIVE');
      assert.ok(summary.bookings.total >= 2);
      assert.ok(summary.shiftAlerts.total >= 1);
      assert.ok(summary.workerKyc.total >= 1);
      assert.ok(summary.dpdpConsents.consents >= 1);
      assert.ok(summary.financeShiftCloses.submitted >= 1);
      assert.ok(summary.financeShiftCloses.financeApproved >= 1);

      // Wave G migration 011 CHECK constraints enforced directly in PG16
      await withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client) => {
        await assert.rejects(
          () =>
            client.query(
              `INSERT INTO atithi_product_v1.gst_invoices
                 (id, tenant_id, org_user_id, fy_code, invoice_number, taxable_paise, gst_paise, total_paise, gst_rate_bps, sac_code, issue_date)
               VALUES ($1, $2, $3, '26-27', 'AO2627INV999001', 10000, 1000, 11000, 1000, '998519', $4::date)`,
              [crypto.randomUUID(), tenantId, ids.buyer, todayIst]
            ),
          (err: unknown) => (err as { code?: string })?.code === '23514'
        );
      });

      await withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client) => {
        await assert.rejects(
          () =>
            client.query(
              `INSERT INTO atithi_product_v1.city_launch_configs
                 (id, tenant_id, city_code, city_name, launch_enabled, pilot_tier, updated_by_user_id)
               VALUES ($1, $2, 'VTZ', 'Visakhapatnam', true, 'DARK', $3)`,
              [crypto.randomUUID(), tenantId, ids.admin]
            ),
          (err: unknown) => (err as { code?: string })?.code === '23514'
        );
      });
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
