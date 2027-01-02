/**
 * Batch 10 backend proof (worker past shifts): 1 NEEDS_DECISION_OR_PRODUCT_WORK destination from the 86-row matrix that
 * is gate-free and backed by live FORCE RLS tables (atithi_product_v1.assignments JOIN bookings JOIN workers).
 *   - worker.schedule.past  (WORKER)  panel: V4WorkerScheduleOpsPanel 'past'
 *     reader: GET /api/v1/final-ops/worker/past-shifts (own worker only for WORKER; workerFeePaise fixed 0)
 *
 * Live PostgreSQL 16.16 as least-privilege app_runtime (NOBYPASSRLS, non-superuser), through createAtithiOpsServer over
 * HTTP. Rows are seeded through the tenant-scoped transaction helper (app.tenant_id set, transaction-local), and every
 * PASS is read back through the product route, so it is non-vacuous.
 *
 * Checks per tenant label:
 *   C1 unauthenticated GET -> 401
 *   C2 BUYER (wrong role) GET -> 403
 *   C3 CSRF: N/A (read-only destination, no state-changing route). Recorded as N/A, not counted as a pass.
 *   C4 own-tenant: the worker's seeded accepted assignment is listed
 *   C5 cross-tenant: tenant B's worker never sees tenant A's seeded marker, and vice versa
 *   C6 zero PII: no personal key and no seeded display name or email in any body
 *   C7 zero worker fee: every workerFeePaise is 0 and the field is present
 *
 * Results: engineering/blueprints/batch10-past-proof.json
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
import { withTenantTx } from './db';
import {
  createIsolatedPg16Pool,
  seedIsolatedCore15Tenants,
  assertPg16AppRuntimeAndForceRls,
  type SeededTenantFixture,
} from '../e2e/fixtures/core15.pg16';

const ROOT = process.cwd();
const RUN = crypto.randomBytes(3).toString('hex').toUpperCase();
/**
 * Letter-only encoding of RUN (hex digit -> A-P, injective). Markers seeded through
 * assertSafeAuditReason()-scanned text fields must never contribute raw hex digits to
 * the scanner's digit string, or a random marker can collapse into a 10-digit phone /
 * 12-digit Aadhaar run and flake the proof (the Batch 1/2 wc-marker failure). Letters
 * keep the same 24-bit run uniqueness with a provably empty digit budget. Scanners
 * are untouched.
 */
const RUN_LETTERS = [...RUN].map((c) => String.fromCharCode(65 + Number.parseInt(c, 16))).join('');
const PII_KEYS = new Set([
  'displayname', 'display_name', 'email', 'maskedemail', 'phone', 'phonehash', 'passwordhash', 'password_hash',
  'password', 'fullname', 'name', 'firstname', 'lastname', 'address', 'aadhaar', 'pan',
]);
const PAST_PATH = '/api/v1/final-ops/worker/past-shifts?limit=100';

type Label = 'A' | 'B';
interface CheckResult { id: string; pass: boolean | null; status?: number; detail: string }
interface Sess { cookie: string; csrf: string }

function findPiiKeys(node: unknown, found: string[] = [], at = ''): string[] {
  if (Array.isArray(node)) node.forEach((v, i) => findPiiKeys(v, found, `${at}[${i}]`));
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (PII_KEYS.has(k.toLowerCase())) found.push(`${at}.${k}`);
      findPiiKeys(v, found, `${at}.${k}`);
    }
  }
  return found;
}
function collectFees(node: unknown, found: unknown[] = []): unknown[] {
  if (Array.isArray(node)) node.forEach((v) => collectFees(v, found));
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === 'workerFeePaise') found.push(v);
      collectFees(v, found);
    }
  }
  return found;
}

test('Batch 10 worker past-shifts proof: worker.schedule.past on live PG16 (non-vacuous)', async () => {
  const pool = createIsolatedPg16Pool();
  await assertPg16AppRuntimeAndForceRls(pool);
  const fixture = await seedIsolatedCore15Tenants(pool);
  const server = createAtithiOpsServer({ nodeEnv: 'test', databaseUrl: process.env.DATABASE_URL });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const tenants: Record<Label, SeededTenantFixture> = { A: fixture.tenantA, B: fixture.tenantB };

  // Seed one past accepted assignment per tenant for that tenant's worker1, through the tenant-scoped transaction.
  const marker: Record<Label, string> = { A: `B10PAST${RUN_LETTERS}A`, B: `B10PAST${RUN_LETTERS}B` };
  for (const L of ['A', 'B'] as Label[]) {
    const t = tenants[L];
    const bookingId = crypto.randomUUID();
    const assignmentId = crypto.randomUUID();
    await withTenantTx(pool, { tenantId: t.tenantId }, async (c) => {
      await c.query(
        `INSERT INTO atithi_product_v1.bookings
           (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, venue_config_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
         VALUES ($1, $2, $3, $1, $4, NULL, $5, 'BANQUET_SERVER', 1, '2026-12-01T10:00:00Z'::timestamptz, '2026-12-01T18:00:00Z'::timestamptz, 'ALLOCATED', 1)`,
        [t.tenantId, bookingId, t.buyer.userId, t.propertyId, marker[L]]
      );
      await c.query(
        `INSERT INTO atithi_product_v1.assignments (tenant_id, id, booking_id, seat_no, worker_id, status, row_version)
         VALUES ($1, $2, $3, 1, $4, 'ACCEPTED', 1)`,
        [t.tenantId, assignmentId, bookingId, t.worker1.workerId]
      );
    });
  }

  const login = async (acct: { email: string; password: string }, tenantId: string, role: string): Promise<Sess> => {
    const res = await fetch(base + '/api/v1/auth/login', {
      method: 'POST',
      headers: { Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: acct.email, password: acct.password, tenantId, role }),
    });
    assert.equal(res.status, 200, `login ${acct.email} (${role}) must succeed on PG16 (got ${res.status})`);
    const body = (await res.json()) as { csrfToken: string };
    return { cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), csrf: body.csrfToken };
  };
  const sessions: Record<Label, Record<'WORKER' | 'BUYER', Sess>> = { A: {} as never, B: {} as never };
  for (const L of ['A', 'B'] as Label[]) {
    const t = tenants[L];
    sessions[L].WORKER = await login(t.worker1, t.tenantId, 'WORKER');
    sessions[L].BUYER = await login(t.buyer, t.tenantId, 'BUYER');
  }

  const get = async (p: string, s?: Sess) => {
    const res = await fetch(base + p, { headers: s ? { Cookie: s.cookie } : {} });
    const text = await res.text();
    let body: Record<string, unknown> | null = null;
    try { body = JSON.parse(text) as Record<string, unknown>; } catch { body = null; }
    return { status: res.status, text, body };
  };
  const itemsOf = (body: Record<string, unknown> | null): Array<Record<string, unknown>> => {
    const data = (body?.data ?? body) as { items?: Array<Record<string, unknown>> } | null;
    return Array.isArray(data?.items) ? data!.items! : [];
  };

  const seededPii: string[] = [];
  for (const L of ['A', 'B'] as Label[]) {
    for (const u of [tenants[L].admin, tenants[L].buyer, tenants[L].agency, tenants[L].worker1]) seededPii.push(u.displayName, u.email);
  }

  const checks: CheckResult[] = [];
  const rec = (id: string, pass: boolean | null, detail: string, status?: number) => checks.push({ id, pass, status, detail });

  const unauth = await get(PAST_PATH);
  rec('C1-unauth-401', unauth.status === 401, `unauthenticated GET returns ${unauth.status}`, unauth.status);

  const buyerA = await get(PAST_PATH, sessions.A.BUYER);
  rec('C2-wrong-role-403', buyerA.status === 403, `BUYER GET past-shifts returns ${buyerA.status}`, buyerA.status);

  rec('C3-csrf-na', null, 'N/A: read-only destination, no state-changing route; not counted as a pass');

  const ownA = await get(PAST_PATH, sessions.A.WORKER);
  const ownItemsA = itemsOf(ownA.body);
  const seesOwn = ownItemsA.some((i) => String(i.title) === marker.A);
  rec('C4-own-tenant-listed', ownA.status === 200 && seesOwn,
    `tenant A worker lists ${ownItemsA.length} item(s), own marker listed=${seesOwn}`, ownA.status);

  const ownB = await get(PAST_PATH, sessions.B.WORKER);
  const itemsB = itemsOf(ownB.body);
  const leakAintoB = itemsB.some((i) => String(i.title) === marker.A);
  const leakBintoA = ownItemsA.some((i) => String(i.title) === marker.B);
  rec('C5-cross-tenant-zero-leak', ownB.status === 200 && itemsB.some((i) => String(i.title) === marker.B) && !leakAintoB && !leakBintoA,
    `tenant B lists ${itemsB.length} item(s), own marker listed=${itemsB.some((i) => String(i.title) === marker.B)}, A->B leak=${leakAintoB}, B->A leak=${leakBintoA}`, ownB.status);

  const bodies = [ownA, ownB];
  const piiKeys = bodies.flatMap((b) => (b.body ? findPiiKeys(b.body) : []));
  const leakedValues = bodies.flatMap((b) => seededPii.filter((v) => v && b.text.includes(v)));
  rec('C6-zero-pii', piiKeys.length === 0 && leakedValues.length === 0 && ownA.text.length > 20,
    `pii keys=${piiKeys.length} leaked seeded values=${leakedValues.length}`);

  const fees = bodies.flatMap((b) => (b.body ? collectFees(b.body) : []));
  rec('C7-zero-worker-fee', fees.length > 0 && fees.every((f) => f === 0),
    `workerFeePaise present=${fees.length} nonzero=${fees.filter((f) => f !== 0).length}`);

  await new Promise<void>((r) => server.close(() => r()));
  await pool.end();

  const applicable = checks.filter((c) => c.pass !== null);
  const summary = {
    pass: applicable.filter((c) => c.pass).length,
    fail: applicable.filter((c) => !c.pass).length,
    na: checks.filter((c) => c.pass === null).length,
    skips: 0,
    vacuous: 0,
  };
  const verdict = applicable.every((c) => c.pass) ? 'PASS' : 'FAIL';
  const outPath = path.join(ROOT, 'engineering', 'blueprints', 'batch10-past-proof.json');
  fs.writeFileSync(outPath, JSON.stringify({
    schema: 'ATITHIOPS_V4_BATCH10_PAST_PG16_PROOF_V1',
    results: [{ destinationId: 'worker.schedule.past', role: 'WORKER', verdict, checks }],
    summary,
  }, null, 2) + '\n');
  assert.equal(verdict, 'PASS', `worker.schedule.past failed: ${applicable.filter((c) => !c.pass).map((c) => c.id + ' ' + c.detail).join('; ')}`);
});
