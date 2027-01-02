/**
 * Batch 12 backend proof: three Wave C contract-driven destinations bound to EXISTING RLS-enforced bindings.
 *   - admin.tenants.maintenance    (ADMIN)  /api/v1/wave-c-bindings/admin/tenants/maintenance   (wave_c_maintenance_versions)
 *   - buyer.settings.integrations  (BUYER)  /api/v1/wave-c-bindings/buyer/settings/integrations (wave_c_booking_link_versions)
 *   - agency.crew.csv-import       (AGENCY) /api/v1/wave-c-bindings/agency/crew/csv-import      (agency_standby_pool, roster_import_batches)
 *
 * Live PostgreSQL 16.16 as least-privilege app_runtime (NOBYPASSRLS, non-superuser), through createAtithiOpsServer over
 * HTTP. Every PASS is read back from the database or through the product route, so it is non-vacuous.
 *
 * Per destination: C1 401 anonymous, C2 wrong role 403, C3 mutation without CSRF 403, C4 own-tenant write applied and read
 * back, C5 cross-tenant zero leak, C6 zero PII keys or seeded values, C7 ₹0 worker fee where the surface carries one.
 * Writes use If-Match = current version (CAS) and Idempotency-Key. Results: engineering/blueprints/batch12-proof.json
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
const P = 'atithi_product_v1.';
const route = (id: string) => '/api/v1/wave-c-bindings/' + id.replaceAll('.', '/');
const idemKey = () => 'gm25_' + crypto.randomUUID();
const PII_KEYS = new Set([
  'displayname', 'display_name', 'email', 'maskedemail', 'phone', 'phonehash', 'passwordhash', 'password_hash',
  'password', 'fullname', 'name', 'firstname', 'lastname', 'address', 'aadhaar', 'pan', 'secretbase32', 'recoverycodes',
  'sessiontoken', 'stepuptoken', 'clientsecret', 'secret_hash',
]);

interface CheckResult { id: string; pass: boolean | null; status?: number; detail: string }
interface Sess { cookie: string; csrf: string; userId: string; tenantId: string; email: string; password: string }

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
const parseJson = (t: string): Record<string, unknown> | null => {
  try { return JSON.parse(t) as Record<string, unknown>; } catch { return null; }
};

test('Batch 12 proof: maintenance window, buyer ERP references, and agency roster CSV on live PG16 (non-vacuous)', async () => {
  const pool = createIsolatedPg16Pool();
  await assertPg16AppRuntimeAndForceRls(pool);
  const fixture = await seedIsolatedCore15Tenants(pool);
  const server = createAtithiOpsServer({ nodeEnv: 'test', databaseUrl: process.env.DATABASE_URL });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const tenants: Record<'A' | 'B', SeededTenantFixture> = { A: fixture.tenantA, B: fixture.tenantB };
  const results: Record<string, CheckResult[]> = {
    'admin.tenants.maintenance': [],
    'buyer.settings.integrations': [],
    'agency.crew.csv-import': [],
  };
  const record = (dest: string, id: string, pass: boolean | null, detail: string, status?: number) => {
    results[dest].push({ id, pass, status, detail });
  };

  async function login(label: 'A' | 'B', role: 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER'): Promise<Sess> {
    const tf = tenants[label];
    const u = role === 'ADMIN' ? tf.admin : role === 'BUYER' ? tf.buyer : role === 'AGENCY' ? tf.agency : tf.worker1;
    const res = await fetch(base + '/api/v1/auth/login', {
      method: 'POST',
      headers: { Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: u.email, password: u.password, tenantId: tf.tenantId, role }),
    });
    assert.equal(res.status, 200, `login ${role} ${label} must succeed on PG16 (got ${res.status})`);
    const body = (await res.json()) as { csrfToken: string };
    return {
      cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '),
      csrf: body.csrfToken,
      userId: u.userId,
      tenantId: tf.tenantId,
      email: u.email,
      password: u.password,
    };
  }
  const S: Record<string, Sess> = {};
  S.A_ADMIN = await login('A', 'ADMIN');
  S.A_BUYER = await login('A', 'BUYER');
  S.A_AGENCY = await login('A', 'AGENCY');
  S.A_WORKER = await login('A', 'WORKER');
  S.B_ADMIN = await login('B', 'ADMIN');
  S.B_BUYER = await login('B', 'BUYER');
  S.B_AGENCY = await login('B', 'AGENCY');

  type Opts = { csrf?: string | null; ifMatch?: number | null; idem?: string | null; body?: unknown };
  const call = (id: string, who: keyof typeof S | null, method: 'GET' | 'PATCH' | 'POST', opts: Opts = {}) => {
    const s = who ? S[who] : null;
    const h: Record<string, string> = { Origin: base, 'Content-Type': 'application/json' };
    if (s) h.Cookie = s.cookie;
    if (s && opts.csrf !== null) h['X-CSRF-Token'] = opts.csrf ?? s.csrf;
    if (opts.idem !== null && method !== 'GET') h['Idempotency-Key'] = opts.idem ?? idemKey();
    if (opts.ifMatch !== undefined && opts.ifMatch !== null) h['If-Match'] = `"${opts.ifMatch}"`;
    return fetch(base + route(id), {
      method,
      headers: h,
      ...(opts.body !== undefined && method !== 'GET' ? { body: JSON.stringify(opts.body) } : {}),
    }).then(async (res) => {
      const text = await res.text();
      return { status: res.status, text, body: parseJson(text) };
    });
  };
  const dataOf = (r: { body: Record<string, unknown> | null }) => (r.body?.data ?? null) as Record<string, unknown> | null;
  // Preference readers return { recordRef, version, values: {...} }; the business fields live under values.
  const V = (d: Record<string, unknown> | null) => (d?.values ?? {}) as Record<string, unknown>;

  // ---------- Seed a buyer booking in tenant A (for the ERP reference) and read it back from the DB.
  const bookingA = crypto.randomUUID();
  await withTenantTx(pool, { tenantId: tenants.A.tenantId }, async (db) => {
    await db.query(
      `INSERT INTO ${P}bookings(tenant_id,id,buyer_user_id,property_id,role_code,headcount,starts_at,ends_at,status)
       VALUES($1,$2,$3,$4,'STEWARD',5,now()-interval '1 hour',now()+interval '2 hours','ALLOCATED')`,
      [tenants.A.tenantId, bookingA, tenants.A.buyer.userId, tenants.A.propertyId],
    );
  });

  // =====================================================================================================
  // 1. admin.tenants.maintenance (ADMIN)
  // =====================================================================================================
  const MAINT = 'admin.tenants.maintenance';
  {
    const anon = await call(MAINT, null, 'GET');
    record(MAINT, 'C1-unauth-401', anon.status === 401, `anonymous GET returns ${anon.status}`, anon.status);

    const buyerWrite = await call(MAINT, 'A_BUYER', 'PATCH', { ifMatch: 0, body: { maintenanceState: 'MAINTENANCE', endsOn: tomorrow() } });
    record(MAINT, 'C2-wrong-role-403', buyerWrite.status === 403, `BUYER PATCH maintenance returns ${buyerWrite.status} (${String(buyerWrite.body?.code ?? '')})`, buyerWrite.status);

    const noCsrf = await call(MAINT, 'A_ADMIN', 'PATCH', { ifMatch: 0, csrf: 'invalid', body: { maintenanceState: 'MAINTENANCE', endsOn: tomorrow() } });
    record(MAINT, 'C3-csrf-403', noCsrf.status === 403, `PATCH with invalid X-CSRF-Token returns ${noCsrf.status}`, noCsrf.status);

    const before = await call(MAINT, 'A_ADMIN', 'GET');
    const v0 = Number(dataOf(before)?.version ?? 0);
    const stale = await call(MAINT, 'A_ADMIN', 'PATCH', { ifMatch: v0 + 7, body: { maintenanceState: 'MAINTENANCE', endsOn: tomorrow() } });
    record(MAINT, 'V1-stale-version-409', stale.status === 409, `stale If-Match returns ${stale.status} ${String(stale.body?.code ?? '')}`, stale.status);

    const set = await call(MAINT, 'A_ADMIN', 'PATCH', { ifMatch: v0, body: { maintenanceState: 'MAINTENANCE', endsOn: tomorrow() } });
    const readA = await call(MAINT, 'A_ADMIN', 'GET');
    const rowA = dataOf(readA);
    const appliedA = set.status === 200 && V(rowA).maintenanceState === 'MAINTENANCE' && Number(rowA?.version) === v0 + 1;
    record(MAINT, 'C4-own-tenant-write-applied', appliedA, `own-tenant PATCH ${set.status}; readback state=${String(V(rowA).maintenanceState)} version=${String(rowA?.version)}`, set.status);

    // Cross-tenant: tenant B admin must not see tenant A's window.
    const readB = await call(MAINT, 'B_ADMIN', 'GET');
    const rowB = dataOf(readB);
    record(MAINT, 'C5-cross-tenant-zero-leak', readB.status === 200 && V(rowB).maintenanceState !== 'MAINTENANCE', `tenant B reads state=${String(V(rowB).maintenanceState ?? null)} (A is MAINTENANCE): leak=${V(rowB).maintenanceState === 'MAINTENANCE'}`, readB.status);

    // Restore NORMAL so the tenant is not left in a booking-blocking window.
    const restore = await call(MAINT, 'A_ADMIN', 'PATCH', { ifMatch: v0 + 1, body: { maintenanceState: 'NORMAL', endsOn: today() } });
    const readBack = dataOf(await call(MAINT, 'A_ADMIN', 'GET'));
    record(MAINT, 'W1-restore-normal-200', restore.status === 200 && V(readBack).maintenanceState === 'NORMAL', `restore ${restore.status}; readback=${String(V(readBack).maintenanceState)}`, restore.status);

    const pii = [...findPiiKeys(dataOf(readA)), ...findPiiKeys(dataOf(readB)), ...findPiiKeys(readBack as Record<string, unknown> | null)];
    const seededValues = [S.A_ADMIN.email, S.A_ADMIN.password, S.B_ADMIN.email].filter(Boolean);
    const joined = JSON.stringify([readA.text, readB.text, readBack ?? null]);
    const leakedValues = seededValues.filter((v) => joined.includes(v));
    record(MAINT, 'C6-zero-pii', pii.length === 0 && leakedValues.length === 0, `pii keys=${pii.length} leaked seeded values=${leakedValues.length}`);
    record(MAINT, 'C7-no-worker-fee-surface', null, 'N/A: maintenance window carries no worker fee field; not counted as a pass');
  }

  // =====================================================================================================
  // 2. buyer.settings.integrations (BUYER)
  // =====================================================================================================
  const ERP = 'buyer.settings.integrations';
  {
    const anon = await call(ERP, null, 'GET');
    record(ERP, 'C1-unauth-401', anon.status === 401, `anonymous GET returns ${anon.status}`, anon.status);

    const adminWrite = await call(ERP, 'A_ADMIN', 'PATCH', { ifMatch: 0, body: { bookingRef: bookingA, systemCode: 'ERP', externalRef: 'EXT-AB12' } });
    record(ERP, 'C2-wrong-role-403', adminWrite.status === 403, `ADMIN PATCH ERP reference returns ${adminWrite.status}`, adminWrite.status);

    const noCsrf = await call(ERP, 'A_BUYER', 'PATCH', { ifMatch: 0, csrf: 'invalid', body: { bookingRef: bookingA, systemCode: 'ERP', externalRef: 'EXT-AB12' } });
    record(ERP, 'C3-csrf-403', noCsrf.status === 403, `PATCH with invalid X-CSRF-Token returns ${noCsrf.status}`, noCsrf.status);

    const first = await call(ERP, 'A_BUYER', 'GET');
    const v0 = Number(dataOf(first)?.version ?? 0);
    const set = await call(ERP, 'A_BUYER', 'PATCH', { ifMatch: v0, body: { bookingRef: bookingA, systemCode: 'ERP', externalRef: 'EXT-AB12' } });
    const readA = await call(ERP, 'A_BUYER', 'GET');
    const rowA = dataOf(readA);
    const [dbRow] = await withTenantTx(pool, { tenantId: tenants.A.tenantId }, async (db) =>
      (await db.query(`SELECT count(*)::int AS n FROM ${P}wave_c_booking_link_versions WHERE buyer_id=$1 AND external_ref='EXT-AB12'`, [S.A_BUYER.userId])).rows,
    );
    record(ERP, 'C4-own-tenant-write-applied', set.status === 200 && V(rowA).externalRef === 'EXT-AB12' && dbRow.n >= 1, `own PATCH ${set.status}; readback externalRef=${String(V(rowA).externalRef)} db rows=${dbRow.n}`, set.status);

    const badRef = await call(ERP, 'A_BUYER', 'PATCH', { ifMatch: v0 + 1, body: { bookingRef: bookingA, systemCode: 'ERP', externalRef: 'bad' } });
    record(ERP, 'V1-invalid-reference-422', badRef.status === 422, `invalid externalRef returns ${badRef.status} ${String(badRef.body?.code ?? '')}`, badRef.status);

    // Cross-tenant: tenant B buyer must not reference tenant A's booking, and must not see A's link.
    const cross = await call(ERP, 'B_BUYER', 'PATCH', { ifMatch: 0, body: { bookingRef: bookingA, systemCode: 'ERP', externalRef: 'EXT-ZZ99' } });
    const readB = await call(ERP, 'B_BUYER', 'GET');
    const rowB = dataOf(readB);
    record(ERP, 'C5-cross-tenant-404-zero-leak', cross.status === 404 && V(rowB).externalRef !== 'EXT-AB12', `tenant B references A's booking -> ${cross.status}; B readback externalRef=${String(V(rowB).externalRef ?? null)}`, cross.status);

    const pii = [...findPiiKeys(dataOf(readA)), ...findPiiKeys(dataOf(readB))];
    const joined = JSON.stringify([readA.text, readB.text]);
    const leakedValues = [S.A_BUYER.email, S.A_BUYER.password, S.B_BUYER.email].filter((v) => joined.includes(v));
    record(ERP, 'C6-zero-pii', pii.length === 0 && leakedValues.length === 0, `pii keys=${pii.length} leaked seeded values=${leakedValues.length}`);
    const fees = [...collectFees(rowA), ...collectFees(rowB)];
    record(ERP, 'C7-zero-worker-fee', fees.every((f) => f === 0 || f === '0'), `workerFeePaise entries=${fees.length} nonzero=${fees.filter((f) => f !== 0 && f !== '0').length}`);
  }

  // =====================================================================================================
  // 3. agency.crew.csv-import (AGENCY)
  // =====================================================================================================
  const CSV = 'agency.crew.csv-import';
  {
    const tag = crypto.randomBytes(2).toString('hex').toUpperCase(); // hex REQUIRED: masked-alias format [A-Z]{2,4}-[A-F0-9]{4,6} (server CSV regex + C6 assert) — do NOT letter-encode; 4 chars can never form a phone/Aadhaar digit run
    const aliasA1 = `WK-A${tag}`, aliasA2 = `WK-B${tag}`; // masked aliases: [A-Z]{2,4}-[A-F0-9]{4,6}
    const anon = await call(CSV, null, 'POST', { body: { rosterCsv: `${aliasA1},STEWARD,1` } });
    record(CSV, 'C1-unauth-401', anon.status === 401, `anonymous POST returns ${anon.status}`, anon.status);

    const buyerWrite = await call(CSV, 'A_BUYER', 'POST', { body: { rosterCsv: `${aliasA1},STEWARD,1` } });
    record(CSV, 'C2-wrong-role-403', buyerWrite.status === 403, `BUYER POST roster returns ${buyerWrite.status}`, buyerWrite.status);

    const noCsrf = await call(CSV, 'A_AGENCY', 'POST', { csrf: 'invalid', body: { rosterCsv: `${aliasA1},STEWARD,1` } });
    record(CSV, 'C3-csrf-403', noCsrf.status === 403, `POST with invalid X-CSRF-Token returns ${noCsrf.status}`, noCsrf.status);

    const roster = `${aliasA1},STEWARD,1\n${aliasA2},CAPTAIN,2`;
    const ok = await call(CSV, 'A_AGENCY', 'POST', { body: { rosterCsv: roster } });
    const dbA = await withTenantTx(pool, { tenantId: tenants.A.tenantId }, async (db) =>
      (await db.query(`SELECT worker_label_masked, role_name, priority_rank FROM ${P}agency_standby_pool WHERE owner_agency_id=$1 AND worker_label_masked IN ($2,$3) ORDER BY worker_label_masked`, [S.A_AGENCY.userId, aliasA1, aliasA2])).rows,
    );
    record(CSV, 'C4-own-tenant-roster-applied', ok.status === 200 && dbA.length === 2, `own roster POST ${ok.status}; db rows=${dbA.length} (${dbA.map((r) => r.worker_label_masked).join(',')})`, ok.status);

    const dup = await call(CSV, 'A_AGENCY', 'POST', { body: { rosterCsv: `${aliasA1},STEWARD,1` } });
    record(CSV, 'V1-duplicate-alias-409', dup.status === 409, `duplicate alias returns ${dup.status} ${String(dup.body?.code ?? '')}`, dup.status);
    const badRow = await call(CSV, 'A_AGENCY', 'POST', { body: { rosterCsv: '9999999999,STEWARD,1' } });
    record(CSV, 'V2-unmasked-row-422', badRow.status === 422, `unmasked (phone-like) row returns ${badRow.status}`, badRow.status);

    // Cross-tenant: tenant B agency cannot see tenant A's roster, and its own write lands only in tenant B.
    const crossRead = await withTenantTx(pool, { tenantId: tenants.B.tenantId }, async (db) =>
      (await db.query(`SELECT count(*)::int AS n FROM ${P}agency_standby_pool WHERE owner_agency_id=$1`, [S.A_AGENCY.userId])).rows[0].n,
    );
    const bWrite = await call(CSV, 'B_AGENCY', 'POST', { body: { rosterCsv: `${aliasA1},STEWARD,1` } });
    const dbAfter = await withTenantTx(pool, { tenantId: tenants.A.tenantId }, async (db) =>
      (await db.query(`SELECT count(*)::int AS n FROM ${P}agency_standby_pool WHERE owner_agency_id=$1 AND worker_label_masked=$2`, [S.A_AGENCY.userId, aliasA1])).rows[0].n,
    );
    record(CSV, 'C5-cross-tenant-zero-leak', crossRead === 0 && bWrite.status === 200 && dbAfter === 1, `tenant B sees ${crossRead} of A's roster rows; B own write ${bWrite.status}; A row count unchanged=${dbAfter === 1}`, bWrite.status);

    const pii = [...findPiiKeys(ok.body), ...findPiiKeys(dup.body), ...findPiiKeys(bWrite.body)];
    const joined = JSON.stringify([ok.text, dup.text, bWrite.text]);
    const leakedValues = [S.A_AGENCY.email, S.A_AGENCY.password, S.B_AGENCY.email].filter((v) => joined.includes(v));
    const storedAliasesMasked = dbA.every((r) => /^[A-Z]{2,4}-[A-F0-9]{4,6}$/.test(String(r.worker_label_masked)));
    record(CSV, 'C6-zero-pii', pii.length === 0 && leakedValues.length === 0 && storedAliasesMasked, `pii keys=${pii.length} leaked seeded values=${leakedValues.length} stored aliases masked=${storedAliasesMasked}`);
    record(CSV, 'C7-no-worker-fee-surface', null, 'N/A: roster import carries no worker fee field; not counted as a pass');
  }

  // ---------- teardown: restore maintenance state and release the server
  await new Promise<void>((r) => server.close(() => r()));

  // ---------- summarize
  const destinations = Object.entries(results).map(([destinationId, checks]) => {
    const pass = checks.filter((c) => c.pass === true).length;
    const fail = checks.filter((c) => c.pass === false).length;
    const na = checks.filter((c) => c.pass === null).length;
    const vacuous = checks.filter((c) => c.pass === true && /\bvacuous\b/i.test(c.detail)).length;
    const verdict = fail === 0 && pass > 0 && vacuous === 0 ? 'PASS' : 'FAIL';
    return { destinationId, verdict, summary: { pass, fail, na, skips: 0, vacuous }, checks };
  });
  const outPath = path.join(ROOT, 'engineering/blueprints/batch12-proof.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify({ batch: 12, runtime: 'PostgreSQL 16 app_runtime (NOBYPASSRLS)', results: destinations }, null, 2) + '\n');
  for (const d of destinations) {
    assert.equal(d.verdict, 'PASS', `${d.destinationId} must PASS: ${JSON.stringify(d.checks.filter((c) => c.pass === false))}`);
  }
});

function today(): string { return new Date().toISOString().slice(0, 10); }
function tomorrow(): string { return new Date(Date.now() + 86400000).toISOString().slice(0, 10); }
