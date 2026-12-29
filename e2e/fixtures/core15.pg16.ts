import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { createPgPool, withTenantTx } from '../../server/db';
import { hashPassword } from '../../server/productApi';

export interface SeededUserAccount {
  userId: string;
  email: string;
  password: string;
  passwordHash: string;
  role: 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';
  displayName: string;
  propertyId: string | null;
}

export interface SeededTenantFixture {
  label: 'tenantA' | 'tenantB';
  tenantId: string;
  propertyId: string;
  admin: SeededUserAccount;
  buyer: SeededUserAccount;
  agency: SeededUserAccount;
  worker1: SeededUserAccount & { workerId: string };
  worker2: SeededUserAccount & { workerId: string };
}

export interface Core15Pg16Fixture {
  runId: string;
  tenantA: SeededTenantFixture;
  tenantB: SeededTenantFixture;
}

export const CORE15_RLS_TABLES = [
  'users',
  'sessions',
  'cookie_sessions',
  'bookings',
  'workers',
  'assignments',
  'qr_grants',
  'attendance_events',
  'agency_standby_pool',
  'standby_claims',
  'worker_swap_requests',
  'incident_reports',
  'safety_case_events',
  'worker_appeals',
  'idempotency_keys',
  'audit_events',
] as const;

export function createIsolatedPg16Pool(databaseUrl?: string): Pool {
  const conn = (databaseUrl ?? process.env.DATABASE_URL ?? '').trim();
  if (!conn) {
    throw new Error('DATABASE_URL_REQUIRED');
  }
  return createPgPool({
    connectionString: conn,
    max: 5,
    connectionTimeoutMillis: 5000,
    queryTimeoutMillis: 15000,
  });
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function buildUserPassword(runId: string, label: string, roleTag: string): string {
  return `AtithiCore15!${runId}-${label}-${roleTag}`;
}

function buildTenantFixture(label: 'tenantA' | 'tenantB', runId: string): SeededTenantFixture {
  const tenantId = crypto.randomUUID();
  const propertyId = crypto.randomUUID();

  const makeUser = (
    role: 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER',
    roleTag: string,
    displayName: string,
    propId: string | null
  ): SeededUserAccount => {
    const userId = crypto.randomUUID();
    const password = buildUserPassword(runId, label, roleTag);
    return {
      userId,
      email: `core15.${runId}.${label}.${roleTag}@example.test`.toLowerCase(),
      password,
      passwordHash: hashPassword(password),
      role,
      displayName,
      propertyId: propId,
    };
  };

  const admin = makeUser('ADMIN', 'admin', `Core15 Admin ${label}`, null);
  const buyer = makeUser('BUYER', 'buyer', `Core15 Buyer ${label}`, propertyId);
  const agency = makeUser('AGENCY', 'agency', `Core15 Agency ${label}`, null);
  const worker1User = makeUser('WORKER', 'worker1', `Core15 Worker One ${label}`, null);
  const worker2User = makeUser('WORKER', 'worker2', `Core15 Worker Two ${label}`, null);

  return {
    label,
    tenantId,
    propertyId,
    admin,
    buyer,
    agency,
    worker1: {
      ...worker1User,
      workerId: crypto.randomUUID(),
    },
    worker2: {
      ...worker2User,
      workerId: crypto.randomUUID(),
    },
  };
}

export async function assertPg16AppRuntimeAndForceRls(pool: Pool): Promise<{
  version: string;
  versionNum: number;
  currentUser: string;
  verifiedTables: number;
}> {
  const metaRes = await pool.query<{
    version: string;
    version_num: number;
    current_user_name: string;
  }>(
    `SELECT version() AS version,
            current_setting('server_version_num')::int AS version_num,
            current_user AS current_user_name`
  );
  const meta = metaRes.rows[0];
  assert.ok(meta, 'Expected PostgreSQL session metadata row');
  assert.ok(
    meta.version.includes('PostgreSQL 16'),
    `Expected PostgreSQL 16 server version string, got: ${meta.version}`
  );
  assert.ok(
    meta.version_num >= 160000 && meta.version_num < 170000,
    `Expected server_version_num in 160000..169999, got: ${meta.version_num}`
  );
  assert.equal(
    meta.current_user_name,
    'app_runtime',
    `Expected least-privilege current_user = 'app_runtime', got: ${meta.current_user_name}`
  );

  const roleRes = await pool.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
    `SELECT rolsuper, rolbypassrls
       FROM pg_roles
      WHERE rolname = current_user
      LIMIT 1`
  );
  const roleRow = roleRes.rows[0];
  assert.ok(roleRow, 'Expected pg_roles entry for current_user');
  assert.equal(roleRow.rolsuper, false, 'app_runtime must NOT be a superuser');
  assert.equal(roleRow.rolbypassrls, false, 'app_runtime must NOT have BYPASSRLS');

  const rlsRes = await pool.query<{
    relname: string;
    relrowsecurity: boolean;
    relforcerowsecurity: boolean;
  }>(
    `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'atithi_product_v1'
        AND c.relname = ANY($1::text[])
      ORDER BY c.relname`,
    [[...CORE15_RLS_TABLES]]
  );

  const foundByTable = new Map(rlsRes.rows.map((row) => [row.relname, row]));
  for (const table of CORE15_RLS_TABLES) {
    const row = foundByTable.get(table);
    assert.ok(row, `Expected table atithi_product_v1.${table} to exist`);
    assert.equal(
      row.relrowsecurity,
      true,
      `Expected ROW LEVEL SECURITY enabled on atithi_product_v1.${table}`
    );
    assert.equal(
      row.relforcerowsecurity,
      true,
      `Expected FORCE ROW LEVEL SECURITY enabled on atithi_product_v1.${table}`
    );
  }

  return {
    version: meta.version,
    versionNum: meta.version_num,
    currentUser: meta.current_user_name,
    verifiedTables: CORE15_RLS_TABLES.length,
  };
}

async function seedSingleTenantInTx(c: PoolClient, fixture: SeededTenantFixture): Promise<void> {
  const users = [fixture.admin, fixture.buyer, fixture.agency, fixture.worker1, fixture.worker2];
  for (const user of users) {
    await c.query(
      `INSERT INTO atithi_product_v1.users (
         tenant_id, id, email, role, display_name, property_id, password_hash, active
       ) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid, $7, true)
       ON CONFLICT DO NOTHING`,
      [
        fixture.tenantId,
        user.userId,
        user.email,
        user.role,
        user.displayName,
        user.propertyId,
        user.passwordHash,
      ]
    );
  }

  const workers = [
    {
      workerId: fixture.worker1.workerId,
      userId: fixture.worker1.userId,
      displayName: fixture.worker1.displayName,
      phoneHash: sha256Hex(`+910000000001:${fixture.tenantId}:${fixture.worker1.workerId}`),
    },
    {
      workerId: fixture.worker2.workerId,
      userId: fixture.worker2.userId,
      displayName: fixture.worker2.displayName,
      phoneHash: sha256Hex(`+910000000002:${fixture.tenantId}:${fixture.worker2.workerId}`),
    },
  ];

  for (const worker of workers) {
    await c.query(
      `INSERT INTO atithi_product_v1.workers (
         tenant_id, id, user_id, agency_id, display_name, phone_hash, verified, active
       ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, true, true)
       ON CONFLICT DO NOTHING`,
      [
        fixture.tenantId,
        worker.workerId,
        worker.userId,
        fixture.agency.userId,
        worker.displayName,
        worker.phoneHash,
      ]
    );
  }
}

export async function seedIsolatedCore15Tenants(pool: Pool): Promise<Core15Pg16Fixture> {
  const runId = crypto.randomBytes(6).toString('hex');
  const tenantA = buildTenantFixture('tenantA', runId);
  const tenantB = buildTenantFixture('tenantB', runId);

  await withTenantTx(pool, { tenantId: tenantA.tenantId }, async (client) => {
    await seedSingleTenantInTx(client, tenantA);
  });

  await withTenantTx(pool, { tenantId: tenantB.tenantId }, async (client) => {
    await seedSingleTenantInTx(client, tenantB);
  });

  return { runId, tenantA, tenantB };
}

export async function queryBookingsForTenant(
  pool: Pool,
  tenantId: string
): Promise<Array<{ id: string; tenantId: string; status: string; rowVersion: number }>> {
  return withTenantTx(pool, { tenantId }, async (client) => {
    const res = await client.query<{
      id: string;
      tenant_id: string;
      status: string;
      row_version: number;
    }>(
      `SELECT id, tenant_id, status, row_version
         FROM atithi_product_v1.bookings
        ORDER BY created_at DESC`
    );
    return res.rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      status: r.status,
      rowVersion: Number(r.row_version),
    }));
  });
}

export async function queryBookingRowByIdWithTenant(
  pool: Pool,
  tenantId: string,
  bookingId: string
): Promise<{ id: string; status: string; rowVersion: number } | null> {
  return withTenantTx(pool, { tenantId }, async (client) => {
    const res = await client.query<{
      id: string;
      status: string;
      row_version: number;
    }>(
      `SELECT id, status, row_version
         FROM atithi_product_v1.bookings
        WHERE id = $1::uuid
        LIMIT 1`,
      [bookingId]
    );
    const row = res.rows[0];
    return row
      ? { id: row.id, status: row.status, rowVersion: Number(row.row_version) }
      : null;
  });
}
