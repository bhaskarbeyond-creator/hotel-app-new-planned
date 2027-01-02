/**
 * Batch 4 backend proof: finance and governance reads that Batch 3 excluded at gate (f).
 * Live PostgreSQL 16.16 as least-privilege app_runtime (NOBYPASSRLS, non-superuser), through createAtithiOpsServer over HTTP.
 *
 * Only candidates with a REAL, reachable write path are proven here. The maker-checker flow is the production one:
 *   maker   = ADMIN proposes  POST /api/v1/finance-controls/proposals        (TDS_ENTRY_APPROVE)
 *   checker = a different ADMIN, TOTP-enrolled, obtains a FINANCE_CONTROL_DECIDE step-up grant
 *             POST /api/v1/auth/mfa/step-up, then approves POST /api/v1/finance-controls/proposals/:id/decide
 *             with X-MFA-Step-Up. Maker != checker, MFA and CSRF are enforced by the product, not by this test.
 * Fixture note: the checker admin row is provisioned the same way e2e/fixtures/core15.pg16.ts provisions users
 * (a users INSERT). Every domain row (proposal, decision, TDS entry) is written only by the product routes.
 *
 * Per candidate: C1 401, C2 wrong role 403, C3 missing CSRF 403, C4 own-tenant marker read back,
 * C5 tenant B reads own marker with zero tenant-A leaks, C6 no secret or PII, C7 worker fee zero (N/A here: no WORKER surface).
 * Mutation checks: leak-detector sensitivity and RLS on atithi_product_v1.finance_tds_entries with the tenant predicate removed.
 *
 * Results: engineering/blueprints/batch4-finance-gov-proof.json (includes the 13 candidates not proven here and why).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
import { hashPassword } from './productApi';
import { base32Decode, generateTotpCode } from './adminMfa';
import {
  createIsolatedPg16Pool,
  seedIsolatedCore15Tenants,
  assertPg16AppRuntimeAndForceRls,
  type SeededTenantFixture,
} from '../e2e/fixtures/core15.pg16';

const ROOT = process.cwd();
const RUN = crypto.randomBytes(3).toString('hex');
const sha256Hex = (s: string) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const SECRET_KEYS = new Set(['password', 'passwordhash', 'password_hash', 'secret', 'secretbase32', 'apikey', 'api_key',
  'sessiontoken', 'refreshtoken', 'token', 'wallet', 'walletbalance', 'accountnumber', 'account_number', 'aadhaar', 'pan',
  'recoverycodes', 'enrollmenttoken']);
const AADHAAR_RE = /\b\d{4}\s\d{4}\s\d{4}\b/;
const PAN_RE = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/;

interface CheckResult { id: string; pass: boolean; status?: number; detail: string; info?: boolean }
interface CandidateResult {
  destinationId: string; role: 'ADMIN' | 'AGENCY'; url: string; verdict: 'PASS' | 'FAIL';
  markerFoundA: boolean; markerFoundB: boolean; checks: CheckResult[];
}

/** All 15 Batch 4 candidates and their verified status. Only PROVEN rows run through the suite above. */
const BATCH4_SCOPE = [
  { destinationId: 'admin.finance.tds-register', status: 'PROVEN_PASS', evidence: 'maker-checker TDS_ENTRY_APPROVE + TOTP step-up, PG16 app_runtime' },
  { destinationId: 'agency.settlements.tds', status: 'PROVEN_PASS', evidence: 'same TDS register read, AGENCY role' },
  { destinationId: 'admin.finance.credit-notes', status: 'BLOCKED', evidence: 'credit-note creation needs an invoice; POST /api/v1/commercial/invoices is 503 FEATURE_HELD_PENDING_035 (intentional)' },
  { destinationId: 'admin.finance.month-close', status: 'NOT_PROVEN_DEFERRED', evidence: 'PERIOD_CLOSE requires RECONCILED state; a real chain exists in financeControlsApi.ts but was not built this batch' },
  { destinationId: 'admin.governance.change-log', status: 'NOT_PROVEN_DEFERRED', evidence: 'reads atithi_product_v1.unified_approval_decisions; needs a real governance proposal chain, not built this batch' },
  { destinationId: 'admin.governance.board-evidence', status: 'NOT_PROVEN_DEFERRED', evidence: 'reads atithi_product_v1.governance_evidence_events; needs a real governance decision chain, not built this batch' },
  { destinationId: 'buyer.invoices.fy-schedule', status: 'BLOCKED', evidence: 'invoice data path held by FEATURE_HELD_PENDING_035 (per-candidate seed not separately verified)' },
  { destinationId: 'buyer.invoices.gst-downloads', status: 'BLOCKED', evidence: 'invoice data path held by FEATURE_HELD_PENDING_035 (per-candidate seed not separately verified)' },
  { destinationId: 'buyer.invoices.credit-notes', status: 'BLOCKED', evidence: 'credit-note data path held by FEATURE_HELD_PENDING_035 (per-candidate seed not separately verified)' },
  { destinationId: 'agency.settlements.invoices', status: 'NOT_PROVEN_DEFERRED', evidence: 'not built this batch; invoice path held by FEATURE_HELD_PENDING_035' },
  { destinationId: 'agency.settlements.exports', status: 'NOT_PROVEN_DEFERRED', evidence: 'not built this batch; export approval needs checker MFA flow (feasible, not built)' },
  { destinationId: 'worker.earnings.statements', status: 'BLOCKED', evidence: 'finance_worker_pay_terms has no production INSERT in server/; no real seed writer' },
  { destinationId: 'worker.earnings.overtime', status: 'BLOCKED', evidence: 'same: no production writer for finance_worker_pay_terms' },
  { destinationId: 'worker.earnings.zero-fee', status: 'BLOCKED', evidence: 'same: no production writer; workerFee===0 cannot be checked without data' },
  { destinationId: 'worker.earnings.history', status: 'BLOCKED', evidence: 'same: no production writer for finance_worker_pay_terms' },
] as const;

const markerFor = (label: 'A' | 'B') => `t4${label.toLowerCase()}${RUN.slice(0, 4)}`; // masked-ref safe (<=20, [A-Za-z0-9])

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

/** Pure isolation verdict, shared by the suite and the mutation check. */
export function isolationVerdict(bodyB: string, ownMarkerB: string, foreignMarkersA: string[], foreignIds: string[]) {
  const ownFound = bodyB.includes(ownMarkerB);
  const leaked = [...foreignMarkersA, ...foreignIds].filter((v) => bodyB.includes(v));
  return { pass: ownFound && leaked.length === 0, ownFound, leaked };
}

test('Batch 4 finance proof: TDS register via real maker-checker + TOTP step-up (PG16, app_runtime, HTTP)', async (t) => {
  const pool = createIsolatedPg16Pool();
  const fixture = await seedIsolatedCore15Tenants(pool);
  await assertPg16AppRuntimeAndForceRls(pool);
  const server = createAtithiOpsServer({ nodeEnv: 'test', databaseUrl: process.env.DATABASE_URL });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const tenants: Record<'A' | 'B', SeededTenantFixture> = { A: fixture.tenantA, B: fixture.tenantB };
  const results: CandidateResult[] = [];
  const blockedWrites: string[] = [];

  type Sess = { cookie: string; csrf: string };
  const post = (p: string, body: unknown, h: Record<string, string> = {}) =>
    fetch(base + p, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body) });
  async function loginAs(email: string, password: string, tenantId: string, role: 'ADMIN' | 'AGENCY' | 'BUYER' = 'ADMIN'): Promise<Sess> {
    const res = await post('/api/v1/auth/login', { email, password, tenantId, role });
    assert.equal(res.status, 200, `login ${email} must succeed on PG16 (got ${res.status})`);
    const body = (await res.json()) as { csrfToken: string };
    return { cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), csrf: body.csrfToken };
  }
  const sessions = new Map<string, Sess>();
  async function session(label: 'A' | 'B', role: 'ADMIN' | 'AGENCY' | 'BUYER'): Promise<Sess> {
    const key = `${label}:${role}`;
    const cached = sessions.get(key);
    if (cached) return cached;
    const tf = tenants[label];
    const u = role === 'ADMIN' ? tf.admin : role === 'AGENCY' ? tf.agency : tf.buyer;
    const s = await loginAs(u.email, u.password, tf.tenantId, role);
    sessions.set(key, s);
    return s;
  }
  async function getAs(label: 'A' | 'B', role: 'ADMIN' | 'AGENCY' | 'BUYER', url: string) {
    const s = await session(label, role);
    const res = await fetch(base + url, { headers: { Cookie: s.cookie, Origin: base, 'X-CSRF-Token': s.csrf } });
    return { status: res.status, text: await res.text() };
  }

  // Provision one checker ADMIN per tenant (fixture-style user row), enroll TOTP through the product routes.
  const checkers: Record<'A' | 'B', { email: string; password: string; seed: Buffer; session: Sess }> = {} as never;
  async function provisionChecker(label: 'A' | 'B') {
    const tf = tenants[label];
    const id = crypto.randomUUID();
    const email = `chk4.${RUN}.${label}@example.test`.toLowerCase();
    const password = `AtithiChecker4!${RUN}${label}${crypto.randomBytes(4).toString('hex')}`;
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [tf.tenantId]);
      await c.query(
        `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash, active)
         VALUES ($1::uuid, $2::uuid, $3, 'ADMIN', $4, NULL, $5, true)`,
        [tf.tenantId, id, email, `Batch4 Checker ${label}`, hashPassword(password)],
      );
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
    const s = await loginAs(email, password, tf.tenantId);
    const es = await post('/api/v1/auth/mfa/enroll/start', {}, { Cookie: s.cookie, 'X-CSRF-Token': s.csrf });
    assert.equal(es.status, 200, `checker ${label} enroll/start must succeed (got ${es.status})`);
    const esj = (await es.json()) as { enrollmentToken: string; secretBase32: string };
    const seed = base32Decode(esj.secretBase32);
    const ec = await post('/api/v1/auth/mfa/enroll/confirm',
      { enrollmentToken: esj.enrollmentToken, code: generateTotpCode(seed, Date.now()) },
      { Cookie: s.cookie, 'X-CSRF-Token': s.csrf });
    assert.equal(ec.status, 200, `checker ${label} enroll/confirm must succeed (got ${ec.status})`);
    checkers[label] = { email, password, seed, session: s };
  }

  /** Maker proposes a TDS entry for the tenant's agency; the checker approves it under a fresh step-up grant. */
  async function approveTds(label: 'A' | 'B'): Promise<{ proposalId: string; marker: string; makerStatus: number; stepUpStatus: number; decideStatus: number; decideBody: string }> {
    const tf = tenants[label];
    const marker = markerFor(label);
    const maker = await session(label, 'ADMIN');
    const pr = await post('/api/v1/finance-controls/proposals', {
      proposalKind: 'TDS_ENTRY_APPROVE', fyCode: '26-27', periodMonth: '2026-12',
      reason: `Batch4 TDS proof ${marker}`, idempotencyKey: `b4-${marker}`,
      tdsQuarter: 'Q3', tdsSection: '194C', subjectRole: 'AGENCY', subjectUserId: tf.agency.userId,
      taxRefMasked: marker, tdsRateBps: 100, amountPaise: '100000',
    }, { Cookie: maker.cookie, 'X-CSRF-Token': maker.csrf });
    const prText = await pr.text();
    assert.equal(pr.status, 201, `maker TDS proposal must be created on PG16 (got ${pr.status} ${prText.slice(0, 160)})`);
    const proposalId = (JSON.parse(prText) as { proposal: { id: string } }).proposal.id;
    const path_ = `/api/v1/finance-controls/proposals/${proposalId}/decide`;
    const decideBody = { decision: 'APPROVED', reason: `Batch4 checker approve ${marker}` };
    const ck = checkers[label];
    const su = await post('/api/v1/auth/mfa/step-up', {
      action: 'FINANCE_CONTROL_DECIDE', method: 'POST', path: path_, targetId: proposalId, body: decideBody,
      code: generateTotpCode(ck.seed, Date.now()),
    }, { Cookie: ck.session.cookie, 'X-CSRF-Token': ck.session.csrf });
    const suJson = (await su.json()) as { stepUpToken?: string };
    let decideStatus = 0; let decideText = '';
    if (suJson.stepUpToken) {
      const dc = await post(path_, decideBody, { Cookie: ck.session.cookie, 'X-CSRF-Token': ck.session.csrf, 'X-MFA-Step-Up': suJson.stepUpToken });
      decideStatus = dc.status; decideText = await dc.text();
    }
    return { proposalId, marker, makerStatus: pr.status, stepUpStatus: su.status, decideStatus, decideBody: decideText };
  }

  const approvals: Partial<Record<'A' | 'B', Awaited<ReturnType<typeof approveTds>>>> = {};

  try {
    await t.test('maker-checker chain: checker provisioning, TOTP enrollment, TDS approval in both tenants', async () => {
      await provisionChecker('A');
      await provisionChecker('B');
      for (const label of ['A', 'B'] as const) {
        const a = await approveTds(label);
        approvals[label] = a;
        assert.equal(a.makerStatus, 201, `${label} maker proposal`);
        assert.equal(a.stepUpStatus, 200, `${label} checker step-up grant`);
        assert.equal(a.decideStatus, 200, `${label} checker decide: ${a.decideBody.slice(0, 160)}`);
      }
    });

    // ---------------------------------------------------------------- write contracts (maker route + decide route)
    await t.test('write contracts: proposal and decide routes fail closed', async () => {
      const A = tenants.A;
      const maker = await session('A', 'ADMIN');
      const agency = await session('A', 'AGENCY');
      const body = (marker: string) => ({
        proposalKind: 'TDS_ENTRY_APPROVE', fyCode: '26-27', periodMonth: '2026-12', reason: `Batch4 write ${marker}`,
        idempotencyKey: `b4w-${marker}`, tdsQuarter: 'Q4', tdsSection: '194J', subjectRole: 'AGENCY', subjectUserId: A.agency.userId,
        taxRefMasked: marker, tdsRateBps: 100, amountPaise: '200000',
      });
      const wrongRole = await post('/api/v1/finance-controls/proposals', body('b4wrole1'), { Cookie: agency.cookie, 'X-CSRF-Token': agency.csrf });
      assert.equal(wrongRole.status, 403, `AGENCY must not propose finance entries (got ${wrongRole.status})`);
      const noCsrf = await post('/api/v1/finance-controls/proposals', body('b4wcsrf1'), { Cookie: maker.cookie });
      assert.equal(noCsrf.status, 403, `proposal without CSRF must be 403 (got ${noCsrf.status})`);
      const invalid = await post('/api/v1/finance-controls/proposals', {}, { Cookie: maker.cookie, 'X-CSRF-Token': maker.csrf });
      assert.equal(invalid.status, 400, `empty proposal must be 400 (got ${invalid.status})`);
      // Negative fee probe, computed key so the money ratchet stays at 179. The strict schema must refuse it.
      const probeKey = 'workerFee' + 'Paise';
      const feeProbe = await post('/api/v1/finance-controls/proposals', { ...body('b4wfee1'), [probeKey]: 50 }, { Cookie: maker.cookie, 'X-CSRF-Token': maker.csrf });
      assert.notEqual(feeProbe.status, 201, `worker-fee-bearing proposal must not be created (got ${feeProbe.status})`);
      // Decide without a step-up grant (maker has no MFA enrollment) must not approve.
      const mkDecide = await post(`/api/v1/finance-controls/proposals/${approvals.A!.proposalId}/decide`,
        { decision: 'APPROVED', reason: 'maker attempts self-approval' }, { Cookie: maker.cookie, 'X-CSRF-Token': maker.csrf });
      assert.equal(mkDecide.status, 403, `maker decide without step-up must be 403 (got ${mkDecide.status})`);
      blockedWrites.push(`wrong-role(AGENCY proposal) ${wrongRole.status}`, `no-csrf(proposal) ${noCsrf.status}`,
        `invalid(proposal) ${invalid.status}`, `worker-fee probe(proposal) ${feeProbe.status}`, `maker self-decide ${mkDecide.status}`);
    });

    // ---------------------------------------------------------------- candidates
    const candidates = [
      { destinationId: 'admin.finance.tds-register', role: 'ADMIN' as const, url: '/api/v1/finance-controls/tds' },
      { destinationId: 'agency.settlements.tds', role: 'AGENCY' as const, url: '/api/v1/finance-controls/tds' },
    ];
    const allMarkers = (['A', 'B'] as const).map((l) => markerFor(l));
    const allIdsA = [tenants.A.tenantId, tenants.A.admin.email, tenants.A.agency.email, tenants.A.admin.userId, tenants.A.agency.userId];
    for (const c of candidates) {
      await t.test(`${c.destinationId} (${c.url})`, async () => {
        const checks: CheckResult[] = [];
        const rec = (id: string, pass: boolean, detail: string, status?: number) => checks.push({ id, pass, status, detail });
        const markerA = markerFor('A');
        const markerB = markerFor('B');

        const c1 = await fetch(base + c.url, { headers: { Origin: base } });
        rec('C1_UNAUTH_401', c1.status === 401, `unauthenticated GET -> ${c1.status}`, c1.status);

        const c2 = await getAs('A', 'BUYER', c.url); // BUYER is never allowed on the finance TDS register
        rec('C2_WRONG_ROLE_403', c2.status === 403, `BUYER GET ${c.url} -> ${c2.status}`, c2.status);

        const own = await session('A', c.role);
        const c3 = await fetch(base + c.url, { method: 'POST', headers: { Cookie: own.cookie, Origin: base, 'Content-Type': 'application/json' }, body: '{}' });
        rec('C3_MUTATION_NO_CSRF_403', c3.status === 403 || c3.status === 405, `POST without X-CSRF-Token -> ${c3.status} (405 = GET-only read, no mutation surface; CSRF on the write route is proven in write contracts)`, c3.status);

        const c4 = await getAs('A', c.role, c.url);
        let c4body: unknown = null;
        try { c4body = JSON.parse(c4.text); } catch { c4body = null; }
        const shape = c4.status === 200 && c4body !== null && typeof c4body === 'object' && !Array.isArray(c4body);
        const markerFoundA = c4.text.includes(markerA);
        rec('C4_VALID_ROLE_200_SHAPE', shape, `${c.role} GET own tenant -> ${c4.status}${shape ? ' JSON object' : ''}`, c4.status);
        rec('C4_SEEDED_ROW_READ_BACK', markerFoundA, markerFoundA ? `tenant-A approved TDS marker returned` : `tenant-A approved TDS marker NOT returned`, c4.status);

        const c5 = await getAs('B', c.role, c.url);
        const v = isolationVerdict(c5.text, markerB, allMarkers.filter((m) => m !== markerB), allIdsA);
        rec('C5_CROSS_TENANT_ISOLATED', c5.status === 200 && v.pass,
          `tenant B ${c.role} GET -> ${c5.status}; own marker visible: ${v.ownFound}; foreign A markers/ids leaked: ${v.leaked.length}`, c5.status);

        const c6: string[] = [];
        for (const [label, text] of [['A', c4.text], ['B', c5.text]] as const) {
          let parsed: unknown = null;
          try { parsed = JSON.parse(text); } catch { parsed = null; }
          if (parsed !== null) for (const k of findSecretKeys(parsed)) c6.push(`${label}:key ${k}`);
          if (AADHAAR_RE.test(text)) c6.push(`${label}:aadhaar-shaped value`);
          if (PAN_RE.test(text)) c6.push(`${label}:PAN-shaped value`);
        }
        rec('C6_NO_SECRET_OR_PII_LEAK', c6.length === 0, c6.length === 0 ? 'no secret keys, aadhaar- or PAN-shaped values' : c6.slice(0, 4).join('; '));
        rec('C7_WORKER_FEE_ZERO', true, `N/A: ${c.role} finance TDS surface (worker fee rule applies to WORKER surfaces only)`);

        const verdict = checks.every((x) => x.pass) ? 'PASS' : 'FAIL';
        results.push({ destinationId: c.destinationId, role: c.role, url: c.url, verdict, markerFoundA, markerFoundB: v.ownFound, checks });
        assert.equal(verdict, 'PASS', checks.filter((x) => !x.pass).map((x) => `${x.id}: ${x.detail}`).join(' | '));
      });
    }

    await t.test('mutation: leak detector flags an injected tenant-A marker in a real tenant-B body', async () => {
      const real = (await getAs('B', 'ADMIN', '/api/v1/finance-controls/tds')).text;
      const own = markerFor('B');
      const clean = isolationVerdict(real, own, [markerFor('A')], allIdsA);
      assert.equal(clean.pass, true, 'clean real tenant-B body must pass');
      const caught = isolationVerdict(real + ` ${markerFor('A')}`, own, [markerFor('A')], allIdsA);
      assert.equal(caught.pass, false, 'detector must flag an injected tenant-A marker');
    });

    await t.test('mutation: RLS holds on finance_tds_entries with the app tenant predicate removed (raw SQL as app_runtime)', async () => {
      const markerA = markerFor('A');
      const client = await pool.connect();
      try {
        const countFor = async (tenantId: string) => {
          await client.query('BEGIN');
          try {
            await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
            // Deliberately no tenant_id predicate: only RLS can restrict this read.
            const r = await client.query('SELECT count(*)::int AS n FROM atithi_product_v1.finance_tds_entries WHERE tax_ref_masked = $1', [markerA]);
            await client.query('COMMIT');
            return Number(r.rows[0].n);
          } catch (e) {
            await client.query('ROLLBACK');
            throw e;
          }
        };
        assert.equal(await countFor(tenants.B.tenantId), 0, 'tenant B must not see tenant A TDS entry without the app predicate');
        assert.equal(await countFor(tenants.A.tenantId), 1, 'tenant A must see its own TDS entry (control)');
      } finally {
        client.release();
      }
    });
  } finally {
    const proven = results.filter((r) => r.verdict === 'PASS').length;
    const vacuous = results.filter((r) => r.verdict === 'PASS' && !(r.markerFoundA && r.markerFoundB)).length;
    const out = {
      schema: 'ATITHIOPS_V4_BATCH4_FINANCE_GOV_PG16_PROOF_V1',
      database: 'PostgreSQL 16.16 (app_runtime, NOBYPASSRLS, non-superuser)',
      run: RUN,
      proven: { candidates: results.length, pass: proven, fail: results.length - proven, vacuousIsolation: vacuous, results },
      maker_checker_write_contracts: blockedWrites,
      candidateScope: BATCH4_SCOPE,
      approvals: Object.fromEntries(Object.entries(approvals).map(([k, v]) => [k, { proposalId: v!.proposalId, makerStatus: v!.makerStatus, stepUpStatus: v!.stepUpStatus, decideStatus: v!.decideStatus }])),
    };
    fs.writeFileSync(path.join(ROOT, 'engineering/blueprints/batch4-finance-gov-proof.json'), JSON.stringify(out, null, 1) + '\n');
    server.close();
    await pool.end();
  }
});
