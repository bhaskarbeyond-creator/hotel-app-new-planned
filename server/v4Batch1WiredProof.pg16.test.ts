/**
 * Batch 1 backend proof for the 32 candidates in engineering/blueprints/batch1-candidates.json.
 * Runs against REAL PostgreSQL 16 as the least-privilege app_runtime role (NOBYPASSRLS, non-superuser),
 * through the real HTTP runtime (createAtithiOpsServer). No skips: every candidate runs every check.
 *
 * Checks per candidate (each is recorded; any failure fails that candidate's subtest):
 *   C1  unauthenticated GET                 -> 401
 *   C2  wrong-role GET (same tenant)        -> 403
 *   C3  mutation without CSRF token         -> 403
 *   C4  valid-role GET (tenant A)           -> 200, JSON object body (404/501/503 reported explicitly)
 *   C5  cross-tenant GET (tenant B)         -> 200/403/404, and NO tenant-A identifier or email in the body
 *   C6  leak scan of A and B bodies         -> no secret keys, no aadhaar/PAN-shaped values, no foreign emails
 *   C7  worker fee                          -> every fee-like numeric field is 0 (WORKER surfaces only; others N/A)
 *
 * Results are written to engineering/blueprints/batch1-proof-results.json.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
import { EXT038_DESTINATION_MAP } from './remainingOps038Api';
import {
  createIsolatedPg16Pool,
  seedIsolatedCore15Tenants,
  assertPg16AppRuntimeAndForceRls,
  type SeededUserAccount,
  type SeededTenantFixture,
} from '../e2e/fixtures/core15.pg16';

type Role = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';
interface Candidate {
  destinationId: string;
  surface: Role | 'PUBLIC';
  apiEndpoint: string;
  declaredIn: string;
  pg16Tables: string[];
}
interface CheckResult { id: string; pass: boolean; status?: number; detail: string }
interface CandidateResult { destinationId: string; role: Role; url: string; rowsTenantA: number; verdict: 'PASS' | 'FAIL'; checks: CheckResult[] }

const ROOT = process.cwd();
const CANDIDATES: Candidate[] = (JSON.parse(
  fs.readFileSync(path.join(ROOT, 'engineering/blueprints/batch1-candidates.json'), 'utf8'),
) as { candidates: Candidate[] }).candidates;
const ROLES: Role[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'];
const SECRET_KEYS = new Set(['password', 'passwordhash', 'password_hash', 'secret', 'secretbase32', 'apikey', 'api_key',
  'sessiontoken', 'refreshtoken', 'token', 'wallet', 'walletbalance', 'accountnumber', 'account_number', 'aadhaar', 'pan']);
const AADHAAR_RE = /\b\d{4}\s\d{4}\s\d{4}\b/;
const PAN_RE = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/;
const FEE_KEY_RE = /(fee|commission|charge|deduction|penalt)/i;

function resolveRoute(c: Candidate): { role: Role; url: string } {
  const ext = EXT038_DESTINATION_MAP[c.destinationId];
  if (ext) {
    return {
      role: ext.role as Role,
      url: `/api/v1/ext-038/records?domainKey=${encodeURIComponent(ext.domain)}&destinationId=${encodeURIComponent(c.destinationId)}`,
    };
  }
  if (c.apiEndpoint.startsWith('/api/v1/final-ops/admin/')) return { role: 'ADMIN', url: c.apiEndpoint };
  if (c.apiEndpoint.startsWith('/api/v1/final-ops/agency/')) return { role: 'AGENCY', url: c.apiEndpoint };
  if (c.apiEndpoint.startsWith('/api/v1/final-ops/buyer/')) return { role: 'BUYER', url: c.apiEndpoint };
  throw new Error(`UNROUTABLE_CANDIDATE ${c.destinationId} ${c.apiEndpoint}`);
}

function findSecretKeys(node: unknown, found: string[] = [], pathKey = ''): string[] {
  if (Array.isArray(node)) node.forEach((v, i) => findSecretKeys(v, found, `${pathKey}[${i}]`));
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (SECRET_KEYS.has(k.toLowerCase())) found.push(`${pathKey}.${k}`);
      findSecretKeys(v, found, `${pathKey}.${k}`);
    }
  }
  return found;
}

function collectFeeNumbers(node: unknown, out: Array<{ key: string; value: number }> = [], key = ''): Array<{ key: string; value: number }> {
  if (Array.isArray(node)) node.forEach((v) => collectFeeNumbers(v, out, key));
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) collectFeeNumbers(v, out, k);
  } else if (typeof node === 'number' && FEE_KEY_RE.test(key)) out.push({ key, value: node });
  return out;
}

test('Batch 1 backend proof: 32 candidates against live PostgreSQL 16 (app_runtime, RLS, real HTTP)', async (t) => {
  const pool = createIsolatedPg16Pool();
  const fixture = await seedIsolatedCore15Tenants(pool);
  await assertPg16AppRuntimeAndForceRls(pool);
  const server = createAtithiOpsServer({ nodeEnv: 'test', databaseUrl: process.env.DATABASE_URL });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;

  const A = fixture.tenantA, B = fixture.tenantB;
  const accountOf = (tf: SeededTenantFixture, role: Role): SeededUserAccount =>
    role === 'ADMIN' ? tf.admin : role === 'BUYER' ? tf.buyer : role === 'AGENCY' ? tf.agency : tf.worker1;
  const sessions = new Map<string, { cookie: string; csrf: string }>();
  async function login(tf: SeededTenantFixture, role: Role) {
    const key = `${tf.label}:${role}`;
    const cached = sessions.get(key);
    if (cached) return cached;
    const u = accountOf(tf, role);
    const res = await fetch(base + '/api/v1/auth/login', {
      method: 'POST',
      headers: { Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: u.email, password: u.password, tenantId: tf.tenantId, role: u.role }),
    });
    assert.equal(res.status, 200, `login ${key} must succeed on live PG16 (got ${res.status})`);
    const body = (await res.json()) as { csrfToken: string };
    const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const s = { cookie, csrf: body.csrfToken };
    sessions.set(key, s);
    return s;
  }
  const tenantAIdentifiers = [A.tenantId, A.admin.email, A.buyer.email, A.agency.email, A.worker1.email, A.admin.userId, A.buyer.userId];

  const results: CandidateResult[] = [];
  try {
    for (const c of CANDIDATES) {
      await t.test(`${c.destinationId} (${c.apiEndpoint})`, async () => {
        const { role, url } = resolveRoute(c);
        const wrongRole: Role = role === 'BUYER' ? 'AGENCY' : 'BUYER';
        const checks: CheckResult[] = [];
        const rec = (id: string, pass: boolean, detail: string, status?: number) => checks.push({ id, pass, status, detail });
        const own = await login(A, role);
        const other = await login(B, role);
        const wrong = await login(A, wrongRole);

        // C1 unauthenticated
        const c1 = await fetch(base + url, { headers: { Origin: base } });
        rec('C1_UNAUTH_401', c1.status === 401, `unauthenticated GET -> ${c1.status}`, c1.status);

        // C2 wrong role
        const c2 = await fetch(base + url, { headers: { Cookie: wrong.cookie, Origin: base, 'X-CSRF-Token': wrong.csrf } });
        rec('C2_WRONG_ROLE_403', c2.status === 403, `${wrongRole} GET on ${role} surface -> ${c2.status}`, c2.status);

        // C3 mutation without CSRF
        const c3 = await fetch(base + url, {
          method: 'POST',
          headers: { Cookie: own.cookie, Origin: base, 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        rec('C3_MUTATION_NO_CSRF_403', c3.status === 403, `POST without X-CSRF-Token -> ${c3.status}`, c3.status);

        // C4 valid role, own tenant
        const c4 = await fetch(base + url, { headers: { Cookie: own.cookie, Origin: base, 'X-CSRF-Token': own.csrf } });
        const c4text = await c4.text();
        let c4body: unknown = null;
        try { c4body = JSON.parse(c4text); } catch { c4body = null; }
        const c4ok = c4.status === 200 && c4body !== null && typeof c4body === 'object' && !Array.isArray(c4body);
        const c4reason = c4.status === 404 || c4.status === 501 || c4.status === 503
          ? `ENDPOINT_${c4.status}_NOT_SERVED` : c4ok ? 'JSON object' : `unexpected body (${c4.status})`;
        const rowsA = Array.isArray((c4body as any)?.items) ? (c4body as any).items.length : -1;
        rec('C4_VALID_ROLE_200_SHAPE', c4ok, `${role} GET own tenant -> ${c4.status} ${c4reason}; rows=${rowsA}`, c4.status);

        // C5 cross-tenant isolation
        const c5 = await fetch(base + url, { headers: { Cookie: other.cookie, Origin: base, 'X-CSRF-Token': other.csrf } });
        const c5text = await c5.text();
        const leakedA = tenantAIdentifiers.filter((v) => c5text.includes(v));
        const c5statusOk = [200, 403, 404].includes(c5.status);
        const vacuous = rowsA === 0 ? ' [VACUOUS: tenant A has 0 rows, leak check proves nothing]' : '';
        rec('C5_CROSS_TENANT_ISOLATED', c5statusOk && leakedA.length === 0,
          `tenant B ${role} GET -> ${c5.status}; tenant-A identifiers in body: ${leakedA.length}${vacuous}`, c5.status);

        // C6 leak scan (A and B bodies)
        const c6findings: string[] = [];
        for (const [label, text] of [['A', c4text], ['B', c5text]] as const) {
          let parsed: unknown = null;
          try { parsed = JSON.parse(text); } catch { parsed = null; }
          if (parsed !== null) for (const k of findSecretKeys(parsed)) c6findings.push(`${label}:key ${k}`);
          if (AADHAAR_RE.test(text)) c6findings.push(`${label}:aadhaar-shaped value`);
          if (PAN_RE.test(text)) c6findings.push(`${label}:PAN-shaped value`);
        }
        rec('C6_NO_SECRET_OR_PII_LEAK', c6findings.length === 0,
          c6findings.length === 0 ? 'no secret keys, aadhaar- or PAN-shaped values' : c6findings.slice(0, 4).join('; '));

        // C7 worker fee: every fee-like numeric field must be 0 on worker surfaces
        if (role === 'WORKER') {
          const fees = collectFeeNumbers(c4body);
          const nonZero = fees.filter((f) => f.value !== 0);
          rec('C7_WORKER_FEE_ZERO', nonZero.length === 0,
            `${fees.length} fee-like numeric field(s) checked; non-zero: ${nonZero.length}`);
        } else {
          rec('C7_WORKER_FEE_ZERO', true, `N/A: ${role} surface (worker fee rule applies to WORKER only)`);
        }

        const verdict = checks.every((x) => x.pass) ? 'PASS' : 'FAIL';
        results.push({ destinationId: c.destinationId, role, url, rowsTenantA: rowsA, verdict, checks });
        assert.equal(verdict, 'PASS', checks.filter((x) => !x.pass).map((x) => `${x.id}: ${x.detail}`).join(' | '));
      });
    }
  } finally {
    const out = {
      schema: 'ATITHIOPS_V4_BATCH1_PG16_PROOF_V1',
      database: 'PostgreSQL 16 (app_runtime, NOBYPASSRLS, non-superuser)',
      candidates: CANDIDATES.length,
      pass: results.filter((r) => r.verdict === 'PASS').length,
      vacuousIsolation: results.filter((r) => r.rowsTenantA === 0).length,
      fail: results.filter((r) => r.verdict === 'FAIL').length,
      results,
    };
    fs.writeFileSync(path.join(ROOT, 'engineering/blueprints/batch1-proof-results.json'), JSON.stringify(out, null, 1) + '\n');
    server.close();
    await pool.end();
  }
});
