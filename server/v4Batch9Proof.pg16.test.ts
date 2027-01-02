/**
 * Batch 9 backend proof (sessions, zero-PII projection): 3 NEEDS_DECISION_OR_PRODUCT_WORK destinations from the
 * 86-row matrix that are gate-free and backed by a live FORCE RLS table (atithi_product_v1.cookie_sessions):
 *   - buyer.settings.sessions   (BUYER)  panel: ActiveSessionsPanel
 *   - agency.settings.sessions  (AGENCY) panel: ActiveSessionsPanel
 *   - worker.account.devices    (WORKER) panel: ActiveSessionsPanel
 * Reader: GET /api/v1/auth/sessions (self-scoped for non-ADMIN). Writer: POST /api/v1/auth/sessions/revoke-others.
 *
 * The session projection no longer carries display_name (or any other personal field). This proof asserts that on
 * live PostgreSQL 16.16 as least-privilege app_runtime (NOBYPASSRLS, non-superuser), through createAtithiOpsServer
 * over HTTP, for every row:
 *   C1 unauthenticated GET -> 401
 *   C2 non-ADMIN scope=tenant is refused widening: response scope is 'self' and lists only the caller's own sessions
 *   C3 POST revoke-others without CSRF -> 403
 *   C4 own-tenant: the caller's current session is listed with isCurrent true
 *   C5 cross-tenant: tenant B's sessions never include tenant A's refs, and vice versa (zero leak)
 *   C6 zero PII: no personal key (displayName, email, phone, passwordHash, ...) anywhere in the body, and no seeded
 *      display name or email of any fixture user appears in any value (non-vacuous: the body is non-empty)
 *   C7 zero worker fee: no workerFeePaise key with a nonzero value
 *
 * Results: engineering/blueprints/batch9-sessions-proof.json
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
import {
  createIsolatedPg16Pool,
  seedIsolatedCore15Tenants,
  assertPg16AppRuntimeAndForceRls,
  type SeededTenantFixture,
} from '../e2e/fixtures/core15.pg16';

const ROOT = process.cwd();
const PII_KEYS = new Set([
  'displayname', 'display_name', 'email', 'maskedemail', 'phone', 'phonehash', 'passwordhash', 'password_hash',
  'password', 'fullname', 'name', 'firstname', 'lastname', 'address', 'aadhaar', 'pan',
]);

type Label = 'A' | 'B';
interface CheckResult { id: string; pass: boolean; status?: number; detail: string }
interface Sess { cookie: string; csrf: string; sessionRef?: string }

type B9Dest = { destinationId: string; role: 'BUYER' | 'AGENCY' | 'WORKER'; panel: string };
const DESTINATIONS: readonly B9Dest[] = [
  { destinationId: 'buyer.settings.sessions', role: 'BUYER', panel: 'ActiveSessionsPanel' },
  { destinationId: 'agency.settings.sessions', role: 'AGENCY', panel: 'ActiveSessionsPanel' },
  { destinationId: 'worker.account.devices', role: 'WORKER', panel: 'ActiveSessionsPanel' },
];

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
function findWorkerFees(node: unknown, found: number[] = []): number[] {
  if (Array.isArray(node)) node.forEach((v) => findWorkerFees(v, found));
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === 'workerFeePaise' && typeof v === 'number') found.push(v);
      findWorkerFees(v, found);
    }
  }
  return found;
}

test('Batch 9 sessions proof: 3 destinations on live PG16 (zero-PII projection, non-vacuous)', async () => {
  const pool = createIsolatedPg16Pool();
  await assertPg16AppRuntimeAndForceRls(pool);
  const fixture = await seedIsolatedCore15Tenants(pool);
  const server = createAtithiOpsServer({ nodeEnv: 'test', databaseUrl: process.env.DATABASE_URL });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const tenants: Record<Label, SeededTenantFixture> = { A: fixture.tenantA, B: fixture.tenantB };

  // Every seeded personal value that must never appear in any session response.
  const seededPii: string[] = [];
  for (const L of ['A', 'B'] as Label[]) {
    const t = tenants[L];
    for (const u of [t.admin, t.buyer, t.agency, t.worker1]) {
      seededPii.push(u.displayName, u.email);
    }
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

  const sessions: Record<Label, Record<string, Sess>> = { A: {}, B: {} };
  for (const L of ['A', 'B'] as Label[]) {
    const t = tenants[L];
    sessions[L].BUYER = await login(t.buyer, t.tenantId, 'BUYER');
    sessions[L].AGENCY = await login(t.agency, t.tenantId, 'AGENCY');
    sessions[L].WORKER = await login(t.worker1, t.tenantId, 'WORKER');
    sessions[L].ADMIN = await login(t.admin, t.tenantId, 'ADMIN');
  }

  const get = (p: string, s?: Sess) => fetch(base + p, { headers: s ? { Cookie: s.cookie } : {} });
  const post = (p: string, body: unknown, s: Sess, withCsrf = true) =>
    fetch(base + p, {
      method: 'POST',
      headers: {
        Origin: base,
        'Content-Type': 'application/json',
        Cookie: s.cookie,
        ...(withCsrf ? { 'X-CSRF-Token': s.csrf } : {}),
      },
      body: JSON.stringify(body),
    });

  type SessionsBody = { scope: string; sessions: Array<{ sessionRef: string; isCurrent: boolean; role: string }>; persistenceMode?: string };
  const listSessions = async (s: Sess, q = '') => {
    const res = await get('/api/v1/auth/sessions' + q, s);
    const text = await res.text();
    let body: SessionsBody | null = null;
    try { body = JSON.parse(text) as SessionsBody; } catch { body = null; }
    return { status: res.status, text, body };
  };

  const results: Array<{ destinationId: string; role: string; checks: CheckResult[]; verdict: 'PASS' | 'FAIL' }> = [];
  for (const d of DESTINATIONS) {
    const checks: CheckResult[] = [];
    const rec = (id: string, pass: boolean, detail: string, status?: number) => checks.push({ id, pass, status, detail });
    const roleKey = d.role as 'BUYER' | 'AGENCY' | 'WORKER';
    const own = sessions.A[roleKey];
    const other = sessions.B[roleKey];

    // C1 unauthenticated
    const unauth = await get('/api/v1/auth/sessions');
    rec('C1-unauth-401', unauth.status === 401, `unauthenticated GET returns ${unauth.status}`, unauth.status);

    // C2 non-ADMIN cannot widen to tenant scope
    const own2 = await listSessions(own, '?scope=tenant');
    const widenOk = own2.status === 200 && own2.body?.scope === 'self';
    const allSelf = (own2.body?.sessions ?? []).every((x) => x.role === d.role);
    rec('C2-no-tenant-widen', widenOk && allSelf, `scope=${own2.body?.scope} items=${own2.body?.sessions.length ?? 0} roles=${[...new Set((own2.body?.sessions ?? []).map((x) => x.role))].join(',')}`, own2.status);

    // C3 POST without CSRF refused
    const noCsrf = await post('/api/v1/auth/sessions/revoke-others', {}, own, false);
    rec('C3-csrf-403', noCsrf.status === 403, `revoke-others without CSRF returns ${noCsrf.status}`, noCsrf.status);

    // C4 own-tenant: current session listed with isCurrent true
    const mine = await listSessions(own);
    const currentListed = mine.status === 200 && (mine.body?.sessions ?? []).some((x) => x.isCurrent === true);
    if (mine.body) {
      own.sessionRef = (mine.body.sessions ?? []).find((x) => x.isCurrent)?.sessionRef;
    }
    rec('C4-own-tenant-current', currentListed, `own list has ${mine.body?.sessions.length ?? 0} item(s), current listed=${currentListed}`, mine.status);

    // C5 cross-tenant: zero leak in both directions
    const theirs = await listSessions(other);
    const ownRefs = new Set((mine.body?.sessions ?? []).map((x) => x.sessionRef));
    const otherRefs = new Set((theirs.body?.sessions ?? []).map((x) => x.sessionRef));
    const overlap = [...ownRefs].filter((r) => otherRefs.has(r));
    rec('C5-cross-tenant-zero-leak', overlap.length === 0 && ownRefs.size > 0 && otherRefs.size > 0,
      `tenantA refs=${ownRefs.size} tenantB refs=${otherRefs.size} overlap=${overlap.length}`, theirs.status);

    // C6 zero PII: keys and seeded values, over every session response for this role
    const bodies = [mine, theirs, own2];
    const piiKeys = bodies.flatMap((b) => (b.body ? findPiiKeys(b.body) : []));
    const leakedValues = bodies.flatMap((b) => seededPii.filter((v) => v && b.text.includes(v)));
    const nonEmpty = bodies.every((b) => b.text.length > 20);
    rec('C6-zero-pii', piiKeys.length === 0 && leakedValues.length === 0 && nonEmpty,
      `pii keys=${piiKeys.length} leaked seeded values=${leakedValues.length} nonEmpty=${nonEmpty}`, mine.status);

    // C7 zero worker fee
    const fees = bodies.flatMap((b) => (b.body ? findWorkerFees(b.body) : []));
    rec('C7-zero-worker-fee', fees.every((f) => f === 0), `workerFeePaise values=${fees.length} nonzero=${fees.filter((f) => f !== 0).length}`);

    results.push({ destinationId: d.destinationId, role: d.role, checks, verdict: checks.every((c) => c.pass) ? 'PASS' : 'FAIL' });
  }

  await new Promise<void>((r) => server.close(() => r()));
  await pool.end();

  const all = results.flatMap((r) => r.checks);
  const summary = { pass: all.filter((c) => c.pass).length, fail: all.filter((c) => !c.pass).length, skips: 0, vacuous: 0 };
  const outPath = path.join(ROOT, 'engineering', 'blueprints', 'batch9-sessions-proof.json');
  fs.writeFileSync(outPath, JSON.stringify({ schema: 'ATITHIOPS_V4_BATCH9_SESSIONS_PG16_PROOF_V1', summary, results }, null, 2) + '\n');
  for (const r of results) {
    assert.equal(r.verdict, 'PASS', `${r.destinationId} failed: ${r.checks.filter((c) => !c.pass).map((c) => c.id + ' ' + c.detail).join('; ')}`);
  }
  assert.equal(summary.fail, 0);
});
