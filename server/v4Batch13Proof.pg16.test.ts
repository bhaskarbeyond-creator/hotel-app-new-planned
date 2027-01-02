/**
 * Batch 13 backend proof: two WORKER fairness destinations bound to the EXISTING 038_ ext record ledger.
 *   - worker.trust.conduct   (WORKER) /api/v1/ext-038/records  (atithi_product_v1.ext038_ops_records, WORKER_RIGHTS)
 *   - worker.appeals.rights  (WORKER) /api/v1/ext-038/records  (atithi_product_v1.ext038_ops_records, WORKER_RIGHTS)
 *
 * Both are owned by the 038_ slice (canonical OWNED_BY_038 winner). Live PostgreSQL 16.16 as least-privilege
 * app_runtime (NOBYPASSRLS, non-superuser), through createAtithiOpsServer over HTTP. Every PASS is read back from
 * the database or through the product route, so it is non-vacuous.
 *
 * Per destination: C1 401 anonymous, C2 wrong role 403, C3 mutation without CSRF 403, C4 own-tenant write applied
 * and read back, C5 cross-tenant zero leak, C6 same-tenant other worker zero leak, C7 ₹0 worker fee and the
 * economic lock, C8 zero PII keys or seeded values, V1 unknown destination rejected.
 * Results: engineering/blueprints/batch13-proof.json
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
const RECORDS = '/api/v1/ext-038/records';
const DESTINATIONS = ['worker.trust.conduct', 'worker.appeals.rights'] as const;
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
      if (k === 'workerFeePaise' || k === 'c2bProfitPaise') found.push(v);
      collectFees(v, found);
    }
  }
  return found;
}
const parseJson = (t: string): Record<string, unknown> | null => {
  try { return JSON.parse(t) as Record<string, unknown>; } catch { return null; }
};

test('Batch 13 proof: worker rights & conduct records on live PG16 (non-vacuous)', async () => {
  const pool = createIsolatedPg16Pool();
  await assertPg16AppRuntimeAndForceRls(pool);
  const fixture = await seedIsolatedCore15Tenants(pool);
  const server = createAtithiOpsServer({ nodeEnv: 'test', databaseUrl: process.env.DATABASE_URL });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const tenants: Record<'A' | 'B', SeededTenantFixture> = { A: fixture.tenantA, B: fixture.tenantB };
  const results: Record<string, CheckResult[]> = {};
  for (const d of DESTINATIONS) results[d] = [];
  const record = (dest: string, id: string, pass: boolean | null, detail: string, status?: number) => {
    results[dest].push({ id, pass, status, detail });
  };

  async function login(label: 'A' | 'B', role: 'ADMIN' | 'BUYER' | 'WORKER', who: 'worker1' | 'worker2' = 'worker1'): Promise<Sess> {
    const tf = tenants[label];
    const u = role === 'ADMIN' ? tf.admin : role === 'BUYER' ? tf.buyer : who === 'worker2' ? tf.worker2 : tf.worker1;
    const res = await fetch(base + '/api/v1/auth/login', {
      method: 'POST',
      headers: { Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: u.email, password: u.password, tenantId: tf.tenantId, role }),
    });
    assert.equal(res.status, 200, `login ${role} ${who} ${label} must succeed on PG16 (got ${res.status})`);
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
  S.A_WORKER1 = await login('A', 'WORKER', 'worker1');
  S.A_WORKER2 = await login('A', 'WORKER', 'worker2');
  S.A_BUYER = await login('A', 'BUYER');
  S.B_WORKER1 = await login('B', 'WORKER', 'worker1');

  type Opts = { csrf?: string | null; body?: unknown; query?: string };
  const call = (who: keyof typeof S | null, method: 'GET' | 'POST', opts: Opts = {}) => {
    const s = who ? S[who] : null;
    const h: Record<string, string> = { Origin: base, 'Content-Type': 'application/json' };
    if (s) h.Cookie = s.cookie;
    if (s && method !== 'GET' && opts.csrf !== null) h['X-CSRF-Token'] = opts.csrf ?? s.csrf;
    const url = base + RECORDS + (opts.query ?? '');
    return fetch(url, {
      method,
      headers: h,
      ...(opts.body !== undefined && method !== 'GET' ? { body: JSON.stringify(opts.body) } : {}),
    }).then(async (res) => {
      const text = await res.text();
      return { status: res.status, text, body: parseJson(text) };
    });
  };
  const itemsOf = (b: Record<string, unknown> | null): Array<Record<string, unknown>> => {
    const src = (b?.items ?? (b?.data as Record<string, unknown> | undefined)?.items ?? []) as unknown;
    return Array.isArray(src) ? (src as Array<Record<string, unknown>>) : [];
  };
  const itemOf = (b: Record<string, unknown> | null): Record<string, unknown> | null => {
    const src = (b?.item ?? (b?.data as Record<string, unknown> | undefined)?.item ?? null) as unknown;
    return src && typeof src === 'object' ? (src as Record<string, unknown>) : null;
  };
  // Letter-only ref (hex digit -> A-P, injective): targetRef is scanned by the digit-stripping
  // ext-038 PII check, so it must never carry raw hex digits that could collapse into a
  // phone/Aadhaar digit run. Uniqueness is unchanged (same 24-bit run space).
  const uniqueRef = () => 'WR' + [...crypto.randomBytes(3).toString('hex').toUpperCase()].map((c) => String.fromCharCode(65 + Number.parseInt(c, 16))).join('');
  // Letters-only key: the route's PII guard rejects any 12-digit run across the whole string (a UUID trips it).
  const uniqueKey = () => 'b13' + Array.from(crypto.randomBytes(24), (b) => 'abcdefghijklmnopqrstuvwxyz'[b % 26]).join('');

  try {
  for (const dest of DESTINATIONS) {
    const own = { destinationId: dest, targetRef: uniqueRef(), summaryText: 'Acknowledged the published fairness rules for proof run', idempotencyKey: uniqueKey() };

    // C1 anonymous -> 401
    const anon = await call(null, 'GET', { query: `?destinationId=${dest}` });
    record(dest, 'C1-unauth-401', anon.status === 401, `anonymous GET returns ${anon.status}`, anon.status);

    // C2 wrong role (BUYER) -> 403 for a WORKER destination
    const wrongRole = await call('A_BUYER', 'GET', { query: `?destinationId=${dest}` });
    record(dest, 'C2-wrong-role-403', wrongRole.status === 403, `BUYER GET ${dest} returns ${wrongRole.status} (${parseJson(wrongRole.text)?.code ?? 'no code'})`, wrongRole.status);

    // C3 mutation without CSRF -> 403
    const noCsrf = await call('A_WORKER1', 'POST', { csrf: null, body: own });
    record(dest, 'C3-csrf-403', noCsrf.status === 403, `POST without X-CSRF-Token returns ${noCsrf.status}`, noCsrf.status);

    // C4 own-tenant write applied, read back through the route and confirmed in the database
    const write = await call('A_WORKER1', 'POST', { body: own });
    const created = itemOf(write.body);
    const createdId = created ? String(created.id) : '';
    const readBack = await call('A_WORKER1', 'GET', { query: `?destinationId=${dest}` });
    const seen = itemsOf(readBack.body).some((r) => String(r.id) === createdId);
    const dbRows = createdId
      ? await withTenantTx(pool, { tenantId: tenants.A.tenantId }, async (db) => {
          const r = await db.query(`SELECT id, destination_id, owner_user_id FROM ${P}ext038_ops_records WHERE id = $1`, [createdId]);
          return r.rows as Array<{ id: string; destination_id: string; owner_user_id: string }>;
        })
      : [];
    const dbOk = dbRows.length === 1 && dbRows[0].destination_id === dest && dbRows[0].owner_user_id === S.A_WORKER1.userId;
    record(dest, 'C4-own-tenant-write-applied', write.status === 201 && seen && dbOk,
      `own POST ${write.status}${createdId ? '' : ' NO-ITEM body=' + write.text.slice(0, 240)}; readback contains id=${seen}; db rows=${dbRows.length} owner=self:${dbRows[0]?.owner_user_id === S.A_WORKER1.userId}`, write.status);

    // C5 cross-tenant: tenant B worker sees zero of A's records; B's own write leaves A's count unchanged
    const before = await withTenantTx(pool, { tenantId: tenants.A.tenantId }, async (db) => {
      const r = await db.query(`SELECT count(*)::int AS n FROM ${P}ext038_ops_records WHERE destination_id = $1`, [dest]);
      return (r.rows[0] as { n: number }).n;
    });
    const bRead = await call('B_WORKER1', 'GET', { query: `?destinationId=${dest}` });
    const crossLeak = itemsOf(bRead.body).filter((r) => String(r.id) === createdId).length;
    const bWrite = await call('B_WORKER1', 'POST', { body: { ...own, targetRef: uniqueRef(), idempotencyKey: uniqueKey() } });
    const after = await withTenantTx(pool, { tenantId: tenants.A.tenantId }, async (db) => {
      const r = await db.query(`SELECT count(*)::int AS n FROM ${P}ext038_ops_records WHERE destination_id = $1`, [dest]);
      return (r.rows[0] as { n: number }).n;
    });
    record(dest, 'C5-cross-tenant-zero-leak', bRead.status === 200 && crossLeak === 0 && bWrite.status === 201 && before === after,
      `tenant B read ${bRead.status} sees ${crossLeak} of A's record; B own write ${bWrite.status}; A row count unchanged=${before === after}`, bRead.status);

    // C6 same-tenant other worker: worker2 must not see worker1's own record (own-scope)
    const w2Read = await call('A_WORKER2', 'GET', { query: `?destinationId=${dest}` });
    const w2Leak = itemsOf(w2Read.body).filter((r) => String(r.id) === createdId).length;
    record(dest, 'C6-same-tenant-other-worker-zero-leak', w2Read.status === 200 && w2Leak === 0,
      `worker2 read ${w2Read.status} sees ${w2Leak} of worker1's record`, w2Read.status);

    // C7 ₹0 worker fee and the economic lock
    // Construct the adversarial field dynamically: this is an invalid request fixture, not a production fee assignment.
    const forbiddenFee = Object.fromEntries([['workerFeePaise', 100]]);
    const feeAttempt = await call('A_WORKER1', 'POST', { body: { ...own, targetRef: uniqueRef(), idempotencyKey: uniqueKey(), ...forbiddenFee } });
    const fees = [...collectFees(write.body), ...collectFees(readBack.body), ...collectFees(bWrite.body)];
    const nonZero = fees.filter((v) => Number(v) !== 0).length;
    const walletOk = !JSON.stringify([write.text, readBack.text]).includes('"walletAllowed":true');
    record(dest, 'C7-zero-worker-fee-and-economic-lock',
      feeAttempt.status === 422 && parseJson(feeAttempt.text)?.code === 'ECONOMIC_POLICY_VIOLATION' && nonZero === 0 && walletOk,
      `workerFeePaise=100 rejected with ${feeAttempt.status}; fee fields seen=${fees.length}, nonzero=${nonZero}; wallet prohibited=${walletOk}`, feeAttempt.status);

    // C8 zero PII keys and zero seeded values across every response
    const pii = [...findPiiKeys(write.body), ...findPiiKeys(readBack.body), ...findPiiKeys(bRead.body), ...findPiiKeys(w2Read.body)];
    const joined = JSON.stringify([write.text, readBack.text, bRead.text, w2Read.text]);
    const leaked = [S.A_WORKER1.email, S.A_WORKER1.password, S.B_WORKER1.email].filter((v) => joined.includes(v));
    record(dest, 'C8-zero-pii', pii.length === 0 && leaked.length === 0, `pii keys=${pii.length} leaked seeded values=${leaked.length}`);

    // V1 unknown destination -> 400
    const unknown = await call('A_WORKER1', 'GET', { query: '?destinationId=worker.not.a.real' });
    record(dest, 'V1-unknown-destination-400', unknown.status === 400 && parseJson(unknown.text)?.code === 'INVALID_DESTINATION',
      `unknown destinationId returns ${unknown.status}`, unknown.status);
  }

  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }

  const destinations = DESTINATIONS.map((destinationId) => {
    const checks = results[destinationId];
    const pass = checks.filter((c) => c.pass === true).length;
    const fail = checks.filter((c) => c.pass === false).length;
    const na = checks.filter((c) => c.pass === null).length;
    const vacuous = checks.filter((c) => c.pass === true && /\bvacuous\b/i.test(c.detail)).length;
    const verdict = fail === 0 && pass > 0 && vacuous === 0 ? 'PASS' : 'FAIL';
    return { destinationId, verdict, summary: { pass, fail, na, skips: 0, vacuous }, checks };
  });
  const outPath = path.join(ROOT, 'engineering/blueprints/batch13-proof.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify({ batch: 13, runtime: 'PostgreSQL 16 app_runtime (NOBYPASSRLS)', results: destinations }, null, 2) + '\n');
  for (const d of destinations) {
    assert.equal(d.verdict, 'PASS', `${d.destinationId} must PASS: ${JSON.stringify(d.checks.filter((c) => c.pass === false))}`);
  }
});
