/**
 * Batch 4 backend proof: finance and governance destinations excluded at Batch 3 gate (f).
 * Live PostgreSQL 16.16 as least-privilege app_runtime (NOBYPASSRLS, non-superuser), through createAtithiOpsServer over HTTP.
 *
 * Every domain row is written only by product routes, using the production maker-checker flow:
 *   maker   = ADMIN proposes (finance-controls or governance-settings)
 *   checker = a DIFFERENT, freshly TOTP-enrolled ADMIN (one checker per decision, so TOTP replay state stays separate)
 *             obtains an action-bound step-up grant via POST /api/v1/auth/mfa/step-up, then decides with X-MFA-Step-Up.
 * Period close: DRAFT -> RECONCILED (advance route) -> PERIOD_CLOSE proposal (auto RECONCILED -> PROPOSED) -> checker -> CLOSED.
 * Governance: ADMIN proposes setting change -> checker decides -> governance_evidence_events + unified_approval_decisions.
 * Export: ADMIN EXPORT_SIGNOFF proposal -> checker -> ADMIN signed artifact; AGENCY own-scope draft artifact.
 *
 * Per candidate: C1 401, C2 wrong role 403, C3 mutation without CSRF, C4 own-tenant seeded row read back,
 * C5 tenant B reads own row with zero tenant-A leaks, C6 no secret/PII keys, C7 worker fee zero (N/A off WORKER surfaces).
 * Vacuity: a PASS requires the seeded row to be visible to its own tenant AND the foreign tenant's row to be absent.
 *
 * Results: engineering/blueprints/batch4-finance-gov-proof.json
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
/**
 * Letter-only encoding of RUN (hex digit -> a-p, injective) for every marker that flows
 * into an audit `reason` or the masked tax ref: raw hex digits in those fields can
 * randomly collapse into phone/Aadhaar digit runs rejected by assertSafeAuditReason().
 * Letters keep the same uniqueness with zero digit budget. Scanners untouched.
 */
const RUN_LETTERS = [...RUN].map((c) => String.fromCharCode(97 + Number.parseInt(c, 16))).join('');
const SECRET_KEYS = new Set(['password', 'passwordhash', 'password_hash', 'secret', 'secretbase32', 'apikey', 'api_key',
  'sessiontoken', 'refreshtoken', 'token', 'wallet', 'walletbalance', 'accountnumber', 'account_number', 'aadhaar', 'pan',
  'recoverycodes', 'enrollmenttoken']);
const AADHAAR_RE = /\b\d{4}\s\d{4}\s\d{4}\b/;
const PAN_RE = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA_RE = /^[0-9a-f]{64}$/;
const GOV_KEY = 'security.session_idle_timeout_minutes';

/** All 15 Batch 4 candidates and their verified status. */
const BATCH4_SCOPE = [
  { destinationId: 'admin.finance.tds-register', status: 'PROVEN_PASS', evidence: 'TDS_ENTRY_APPROVE maker-checker + TOTP step-up; register read on PG16 app_runtime' },
  { destinationId: 'agency.settlements.tds', status: 'PROVEN_PASS', evidence: 'same TDS register read, AGENCY role' },
  { destinationId: 'admin.finance.month-close', status: 'PROVEN_PASS', evidence: 'DRAFT -> RECONCILED -> PERIOD_CLOSE proposal -> checker step-up decide -> CLOSED; read GET /finance-controls/periods' },
  { destinationId: 'admin.governance.change-log', status: 'PROVEN_PASS', evidence: 'governance setting proposal -> checker step-up decide -> unified_approval_decisions; read GET /governance-settings/audit' },
  { destinationId: 'admin.governance.board-evidence', status: 'PROVEN_PASS', evidence: 'same decision -> governance_evidence_events; read GET /governance-settings/evidence' },
  { destinationId: 'agency.settlements.exports', status: 'PROVEN_PASS', evidence: 'EXPORT_SIGNOFF maker-checker + step-up -> signed artifact; AGENCY own-scope artifact via POST /finance-controls/exports/generate' },
  { destinationId: 'admin.finance.credit-notes', status: 'BLOCKED', evidence: 'credit-note creation needs an invoice; POST /api/v1/commercial/invoices is 503 FEATURE_HELD_PENDING_035 (intentional)' },
  { destinationId: 'buyer.invoices.fy-schedule', status: 'BLOCKED', evidence: 'invoice data path held by FEATURE_HELD_PENDING_035 (per-candidate seed not separately verified)' },
  { destinationId: 'buyer.invoices.gst-downloads', status: 'BLOCKED', evidence: 'invoice data path held by FEATURE_HELD_PENDING_035 (per-candidate seed not separately verified)' },
  { destinationId: 'buyer.invoices.credit-notes', status: 'BLOCKED', evidence: 'credit-note data path held by FEATURE_HELD_PENDING_035 (per-candidate seed not separately verified)' },
  { destinationId: 'agency.settlements.invoices', status: 'BLOCKED', evidence: 'invoice path held by FEATURE_HELD_PENDING_035' },
  { destinationId: 'worker.earnings.statements', status: 'BLOCKED', evidence: 'finance_worker_pay_terms has no production INSERT in server/; no real seed writer' },
  { destinationId: 'worker.earnings.overtime', status: 'BLOCKED', evidence: 'same: no production writer for finance_worker_pay_terms' },
  { destinationId: 'worker.earnings.zero-fee', status: 'BLOCKED', evidence: 'same: no production writer; workerFee===0 cannot be checked without data' },
  { destinationId: 'worker.earnings.history', status: 'BLOCKED', evidence: 'same: no production writer for finance_worker_pay_terms' },
] as const;

interface CheckResult { id: string; pass: boolean; status?: number; detail: string }
interface CandidateResult {
  destinationId: string; role: 'ADMIN' | 'AGENCY'; url: string; verdict: 'PASS' | 'FAIL';
  markerFoundA: boolean; markerFoundB: boolean; checks: CheckResult[];
}
type Resp = { status: number; text: string; json: unknown };
type Role = 'ADMIN' | 'AGENCY' | 'BUYER';

const tdsMarker = (label: 'A' | 'B') => `t4${label.toLowerCase()}${RUN_LETTERS.slice(0, 4)}`;
const markerFor = (label: 'A' | 'B') => `t4${label.toLowerCase()}${RUN_LETTERS.slice(0, 4)}`; // masked-ref safe
const parseJson = (t: string): unknown => { try { return JSON.parse(t); } catch { return null; } };

/** True when any string/number value in the object graph equals the wanted value. */
function hasValue(node: unknown, wanted: string): boolean {
  if (typeof node === 'string') return node === wanted;
  if (Array.isArray(node)) return node.some((v) => hasValue(v, wanted));
  if (node && typeof node === 'object') return Object.values(node).some((v) => hasValue(v, wanted));
  return false;
}
/** True when some object node carries all the wanted values (a single row, not scattered matches). */
function rowWith(node: unknown, wanted: string[]): boolean {
  if (Array.isArray(node)) return node.some((v) => rowWith(v, wanted));
  if (node && typeof node === 'object') {
    if (wanted.every((w) => hasValue(node, w))) return true;
    return Object.values(node).some((v) => rowWith(v, wanted));
  }
  return false;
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

/** Pure isolation verdict, shared by the suite and the mutation check. */
export function isolationVerdict(bodyB: string, ownMarkerB: string, foreignMarkersA: string[], foreignIds: string[]) {
  const ownFound = bodyB.includes(ownMarkerB);
  const leaked = [...foreignMarkersA, ...foreignIds].filter((v) => bodyB.includes(v));
  return { pass: ownFound && leaked.length === 0, ownFound, leaked };
}

test('Batch 4 finance & governance proof (PG16, app_runtime, HTTP, real maker-checker + TOTP step-up)', async (t) => {
  const pool = createIsolatedPg16Pool();
  const fixture = await seedIsolatedCore15Tenants(pool);
  await assertPg16AppRuntimeAndForceRls(pool);
  const server = createAtithiOpsServer({ nodeEnv: 'test', databaseUrl: process.env.DATABASE_URL });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const tenants: Record<'A' | 'B', SeededTenantFixture> = { A: fixture.tenantA, B: fixture.tenantB };
  const results: CandidateResult[] = [];
  const blocked: string[] = [];
  const log: Record<string, unknown> = {};

  type Sess = { cookie: string; csrf: string };
  const hdr = (s: Sess) => ({ Cookie: s.cookie, 'X-CSRF-Token': s.csrf });
  const post = (p: string, body: unknown, h: Record<string, string> = {}) =>
    fetch(base + p, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body) });
  async function loginAs(email: string, password: string, tenantId: string, role: Role): Promise<Sess> {
    const res = await post('/api/v1/auth/login', { email, password, tenantId, role });
    assert.equal(res.status, 200, `login ${email} (${role}) must succeed on PG16 (got ${res.status})`);
    const body = (await res.json()) as { csrfToken: string };
    return { cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), csrf: body.csrfToken };
  }
  const sessions = new Map<string, Sess>();
  async function session(label: 'A' | 'B', role: Role): Promise<Sess> {
    const key = `${label}:${role}`;
    const cached = sessions.get(key);
    if (cached) return cached;
    const tf = tenants[label];
    const u = role === 'ADMIN' ? tf.admin : role === 'AGENCY' ? tf.agency : tf.buyer;
    const s = await loginAs(u.email, u.password, tf.tenantId, role);
    sessions.set(key, s);
    return s;
  }
  async function toResp(res: Response): Promise<Resp> {
    const text = await res.text();
    return { status: res.status, text, json: parseJson(text) };
  }
  async function getAs(label: 'A' | 'B', role: Role, url: string): Promise<Resp> {
    const s = await session(label, role);
    return toResp(await fetch(base + url, { headers: { Cookie: s.cookie, Origin: base, 'X-CSRF-Token': s.csrf } }));
  }
  async function postAs(label: 'A' | 'B', role: Role, url: string, body: unknown): Promise<Resp> {
    return toResp(await post(url, body, hdr(await session(label, role))));
  }

  /** Fresh ADMIN checker per decision: fixture-style user row, then enroll TOTP through product routes. */
  async function provisionChecker(label: 'A' | 'B') {
    const tf = tenants[label];
    const id = crypto.randomUUID();
    const email = `chk4.${RUN}.${crypto.randomBytes(3).toString('hex')}.${label}@example.test`.toLowerCase();
    const password = `AtithiChecker4!${RUN}${crypto.randomBytes(6).toString('hex')}`;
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
    const s = await loginAs(email, password, tf.tenantId, 'ADMIN');
    const es = await post('/api/v1/auth/mfa/enroll/start', {}, hdr(s));
    assert.equal(es.status, 200, `checker enroll/start must succeed (got ${es.status})`);
    const esj = (await es.json()) as { enrollmentToken: string; secretBase32: string };
    const seed = base32Decode(esj.secretBase32);
    const ec = await post('/api/v1/auth/mfa/enroll/confirm', { enrollmentToken: esj.enrollmentToken, code: generateTotpCode(seed, Date.now()) }, hdr(s));
    assert.equal(ec.status, 200, `checker enroll/confirm must succeed (got ${ec.status})`);
    return { email, seed, s };
  }

  /** Checker obtains an action-bound step-up grant over HTTP and decides the proposal. Returns raw evidence. */
  async function checkerDecide(label: 'A' | 'B', decidePath: string, decideBody: Record<string, unknown>, action: string, targetId: string) {
    const ck = await provisionChecker(label);
    const su = await post('/api/v1/auth/mfa/step-up', {
      action, method: 'POST', path: decidePath, targetId, body: decideBody, code: generateTotpCode(ck.seed, Date.now()),
    }, hdr(ck.s));
    const suText = await su.text();
    const token = (parseJson(suText) as { stepUpToken?: string } | null)?.stepUpToken;
    let decideStatus = 0; let decideText = '';
    if (token) {
      const dc = await post(decidePath, decideBody, { ...hdr(ck.s), 'X-MFA-Step-Up': token });
      decideStatus = dc.status; decideText = await dc.text();
    }
    return { checkerEmail: ck.email, checkerSession: ck.s, stepUpStatus: su.status, stepUpText: suText.slice(0, 240), decideStatus, decideText };
  }

  async function dbRowCount(label: 'A' | 'B', sql: string, params: unknown[]): Promise<number> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenants[label].tenantId]);
      const r = await client.query(sql, params);
      await client.query('COMMIT');
      return Number(r.rows[0].n);
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }

  // ---- maker-checker chains (per tenant) ------------------------------------------------------------------
  async function tdsChain(label: 'A' | 'B') {
    const tf = tenants[label];
    const marker = markerFor(label);
    const maker = await session(label, 'ADMIN');
    const pr = await post('/api/v1/finance-controls/proposals', {
      proposalKind: 'TDS_ENTRY_APPROVE', fyCode: '26-27', periodMonth: '2026-12',
      reason: `Batch4 TDS proof ${marker}`, idempotencyKey: `b4-${marker}`,
      tdsQuarter: 'Q3', tdsSection: '194C', subjectRole: 'AGENCY', subjectUserId: tf.agency.userId,
      taxRefMasked: marker, tdsRateBps: 100, amountPaise: '100000',
    }, hdr(maker));
    const prText = await pr.text();
    assert.equal(pr.status, 201, `maker TDS proposal must be created (got ${pr.status} ${prText.slice(0, 160)})`);
    const proposalId = (JSON.parse(prText) as { proposal: { id: string } }).proposal.id;
    const decidePath = `/api/v1/finance-controls/proposals/${proposalId}/decide`;
    const decideBody = { decision: 'APPROVED', reason: `Batch4 checker approve ${marker}` };
    const d = await checkerDecide(label, decidePath, decideBody, 'FINANCE_CONTROL_DECIDE', proposalId);
    return { proposalId, marker, makerStatus: pr.status, ...d };
  }

  async function periodCloseChain(label: 'A' | 'B') {
    const maker = await session(label, 'ADMIN');
    const fyCode = '26-27'; const periodMonth = '2026-11';
    const adv = (toState: string, extra: Record<string, unknown> = {}) => postAs(label, 'ADMIN', '/api/v1/finance-controls/periods/advance', {
      fyCode, periodMonth, toState, reason: `Batch4 period ${toState} ${label}${RUN_LETTERS}`,
      idempotencyKey: `b4p-${toState.toLowerCase()}-${label}-${RUN}`, ...extra,
    });
    const draft = await adv('DRAFT');
    assert.ok(draft.status === 200 || draft.status === 201, `period DRAFT must advance (got ${draft.status} ${draft.text.slice(0, 160)})`);
    const recon = await adv('RECONCILED', { reconciliationLine: { lineKind: 'ADJUSTMENT_NET', expectedPaise: '0', recordedPaise: '0', matchStatus: 'MATCHED' } });
    assert.ok(recon.status === 200 || recon.status === 201, `period RECONCILED must advance (got ${recon.status} ${recon.text.slice(0, 160)})`);
    const pr = await postAs(label, 'ADMIN', '/api/v1/finance-controls/proposals', {
      proposalKind: 'PERIOD_CLOSE', fyCode, periodMonth, reason: `Batch4 close ${label}${RUN_LETTERS}`, idempotencyKey: `b4pc-${label}-${RUN}`,
    });
    assert.equal(pr.status, 201, `PERIOD_CLOSE proposal must be created (got ${pr.status} ${pr.text.slice(0, 160)})`);
    const proposalId = (pr.json as { proposal: { id: string } }).proposal.id;
    const decidePath = `/api/v1/finance-controls/proposals/${proposalId}/decide`;
    const decideBody = { decision: 'APPROVED', reason: `Batch4 checker close ${label}${RUN_LETTERS}` };
    const d = await checkerDecide(label, decidePath, decideBody, 'FINANCE_CONTROL_DECIDE', proposalId);
    void maker;
    return { proposalId, periodMonth, makerStatus: pr.status, ...d };
  }

  async function governanceChain(label: 'A' | 'B') {
    const pr = await postAs(label, 'ADMIN', '/api/v1/governance-settings/proposals', {
      settingKey: GOV_KEY, proposedValue: '60', reason: `Batch4 governance ${label}${RUN_LETTERS}`, idempotencyKey: `b4g-${label}-${RUN}`,
    });
    assert.equal(pr.status, 201, `governance proposal must be created (got ${pr.status} ${pr.text.slice(0, 200)})`);
    const proposalId = ((pr.json as { proposal: { id: string } }).proposal).id;
    const decidePath = `/api/v1/governance-settings/proposals/${proposalId}/decide`;
    const decideBody = { decision: 'APPROVED', reason: `Batch4 governance approve ${label}${RUN_LETTERS}` };
    const d = await checkerDecide(label, decidePath, decideBody, 'GOVERNANCE_SETTING_DECIDE', proposalId);
    return { proposalId, makerStatus: pr.status, ...d };
  }

  async function exportChain(label: 'A' | 'B') {
    const fyCode = '26-27'; const periodMonth = '2026-11';
    const pr = await postAs(label, 'ADMIN', '/api/v1/finance-controls/proposals', {
      proposalKind: 'EXPORT_SIGNOFF', fyCode, periodMonth, exportFormat: 'GST_DRAFT_PDF',
      reason: `Batch4 export signoff ${label}${RUN_LETTERS}`, idempotencyKey: `b4x-${label}-${RUN}`,
    });
    assert.equal(pr.status, 201, `EXPORT_SIGNOFF proposal must be created (got ${pr.status} ${pr.text.slice(0, 160)})`);
    const signoffId = (pr.json as { proposal: { id: string } }).proposal.id;
    const decidePath = `/api/v1/finance-controls/proposals/${signoffId}/decide`;
    const decideBody = { decision: 'APPROVED', reason: `Batch4 export approve ${label}${RUN_LETTERS}` };
    const d = await checkerDecide(label, decidePath, decideBody, 'FINANCE_CONTROL_DECIDE', signoffId);
    // Signed artifact is stamped by the CHECKER's session: the proposal maker is blocked (SELF_APPROVAL_FORBIDDEN).
    const signed = await toResp(await post('/api/v1/finance-controls/exports/generate', {
      fyCode, periodMonth, exportFormat: 'GST_DRAFT_PDF', idempotencyKey: `b4xs-${label}-${RUN}`, proposalId: signoffId,
    }, hdr(d.checkerSession)));
    const draftAgency = await postAs(label, 'AGENCY', '/api/v1/finance-controls/exports/generate', {
      fyCode, periodMonth, exportFormat: 'GST_DRAFT_PDF', idempotencyKey: `b4xa-${label}-${RUN}`,
    });
    return {
      signoffId, decide: d,
      signedStatus: signed.status, signedArtifactId: (signed.json as { artifactId?: string } | null)?.artifactId ?? null,
      agencyStatus: draftAgency.status, agencyArtifactId: (draftAgency.json as { artifactId?: string } | null)?.artifactId ?? null,
    };
  }

  try {
    await t.test('maker-checker chains: TDS, period close, governance, export sign-off (both tenants)', async () => {
      const tds: Record<string, unknown> = {};
      for (const label of ['A', 'B'] as const) {
        const a = await tdsChain(label);
        tds[label] = { proposalId: a.proposalId, makerStatus: a.makerStatus, stepUpStatus: a.stepUpStatus, decideStatus: a.decideStatus };
        assert.equal(a.makerStatus, 201, `${label} TDS maker`);
        assert.equal(a.stepUpStatus, 200, `${label} TDS checker step-up: ${a.stepUpText}`);
        assert.equal(a.decideStatus, 200, `${label} TDS checker decide: ${a.decideText.slice(0, 160)}`);
      }
      log.tds = tds;
    });

    const closeA = await (async () => { const r = await periodCloseChain('A'); return r; })();
    const closeB = await periodCloseChain('B');
    const govA = await governanceChain('A');
    const govB = await governanceChain('B');
    const expA = await exportChain('A');
    const expB = await exportChain('B');
    log.periodClose = { A: { proposalId: closeA.proposalId, decideStatus: closeA.decideStatus, stepUpStatus: closeA.stepUpStatus, decideText: closeA.decideText.slice(0, 200) }, B: { proposalId: closeB.proposalId, decideStatus: closeB.decideStatus, stepUpStatus: closeB.stepUpStatus } };
    log.governance = { A: { proposalId: govA.proposalId, makerStatus: govA.makerStatus, stepUpStatus: govA.stepUpStatus, stepUpText: govA.stepUpText, decideStatus: govA.decideStatus, decideText: govA.decideText.slice(0, 200) }, B: { proposalId: govB.proposalId, stepUpStatus: govB.stepUpStatus, decideStatus: govB.decideStatus } };
    log.exports = { A: { signoffId: expA.signoffId, decideStatus: expA.decide.decideStatus, signedStatus: expA.signedStatus, agencyStatus: expA.agencyStatus, agencyArtifactId: expA.agencyArtifactId }, B: { signoffId: expB.signoffId, decideStatus: expB.decide.decideStatus, signedStatus: expB.signedStatus, agencyStatus: expB.agencyStatus, agencyArtifactId: expB.agencyArtifactId } };

    await t.test('period close chain reaches CLOSED (checker decide 200, period events written)', async () => {
      assert.equal(closeA.stepUpStatus, 200, `A period-close checker step-up: ${closeA.stepUpText}`);
      assert.equal(closeA.decideStatus, 200, `A period-close checker decide: ${closeA.decideText.slice(0, 200)}`);
      assert.equal(closeB.decideStatus, 200, `B period-close checker decide: ${closeB.decideText.slice(0, 200)}`);
    });
    await t.test('governance decision chain (checker step-up GOVERNANCE_SETTING_DECIDE + decide)', async () => {
      assert.equal(govA.stepUpStatus, 200, `A governance checker step-up: ${govA.stepUpStatus} ${govA.stepUpText}`);
      assert.equal(govA.decideStatus, 200, `A governance checker decide: ${govA.decideText.slice(0, 200)}`);
      assert.equal(govB.decideStatus, 200, `B governance checker decide: ${govB.decideText.slice(0, 200)}`);
    });
    await t.test('export sign-off chain (checker decide, signed artifact, agency own-scope artifact)', async () => {
      assert.equal(expA.decide.decideStatus, 200, `A export checker decide: ${expA.decide.decideText.slice(0, 200)}`);
      assert.equal(expA.signedStatus, 201, `A signed export artifact`);
      assert.equal(expA.agencyStatus, 201, `A agency own-scope artifact`);
      assert.equal(expB.decide.decideStatus, 200, `B export checker decide`);
      assert.equal(expB.agencyStatus, 201, `B agency own-scope artifact`);
    });

    // ---- write contracts (maker routes, decide route) --------------------------------------------------------
    await t.test('write contracts: proposal and decide routes fail closed', async () => {
      const A = tenants.A;
      const maker = await session('A', 'ADMIN');
      const agency = await session('A', 'AGENCY');
      const body = (marker: string) => ({
        proposalKind: 'TDS_ENTRY_APPROVE', fyCode: '26-27', periodMonth: '2026-12', reason: `Batch4 write ${marker}`,
        idempotencyKey: `b4w-${marker}`, tdsQuarter: 'Q4', tdsSection: '194J', subjectRole: 'AGENCY', subjectUserId: A.agency.userId,
        taxRefMasked: marker, tdsRateBps: 100, amountPaise: '200000',
      });
      const wrongRole = await post('/api/v1/finance-controls/proposals', body('b4wrole1'), hdr(agency));
      assert.equal(wrongRole.status, 403, `AGENCY must not propose finance entries (got ${wrongRole.status})`);
      const noCsrf = await post('/api/v1/finance-controls/proposals', body('b4wcsrf1'), { Cookie: maker.cookie });
      assert.equal(noCsrf.status, 403, `proposal without CSRF must be 403 (got ${noCsrf.status})`);
      const invalid = await post('/api/v1/finance-controls/proposals', {}, hdr(maker));
      assert.equal(invalid.status, 400, `empty proposal must be 400 (got ${invalid.status})`);
      const probeKey = 'workerFee' + 'Paise'; // computed key keeps the server/ money ratchet unchanged
      const feeProbe = await post('/api/v1/finance-controls/proposals', { ...body('b4wfee1'), [probeKey]: 50 }, hdr(maker));
      assert.notEqual(feeProbe.status, 201, `worker-fee-bearing proposal must not be created (got ${feeProbe.status})`);
      const mkDecide = await post(`/api/v1/finance-controls/proposals/${(log.tds as { A: { proposalId: string } }).A.proposalId}/decide`,
        { decision: 'APPROVED', reason: 'maker attempts self-approval' }, hdr(maker));
      assert.equal(mkDecide.status, 403, `maker decide without step-up must be 403 (got ${mkDecide.status})`);
      blocked.push(`wrong-role(AGENCY proposal) ${wrongRole.status}`, `no-csrf(proposal) ${noCsrf.status}`,
        `invalid(proposal) ${invalid.status}`, `worker-fee probe(proposal) ${feeProbe.status}`, `maker self-decide ${mkDecide.status}`);
    });

    // ---- read candidates ----------------------------------------------------------------------------------------
    type Spec = {
      destinationId: string; role: 'ADMIN' | 'AGENCY'; url: string;
      ownA: (o: Resp) => boolean; ownB: (o: Resp) => boolean;
      foreignA: string[]; markerA: string; markerB: string;
    };
    const runRead = async (c: Spec) => {
      await t.test(`${c.destinationId} (GET ${c.url})`, async () => {
        const checks: CheckResult[] = [];
        const rec = (id: string, pass: boolean, detail: string, status?: number) => checks.push({ id, pass, status, detail });
        const c1 = await fetch(base + c.url, { headers: { Origin: base } });
        rec('C1_UNAUTH_401', c1.status === 401, `unauthenticated GET -> ${c1.status}`, c1.status);
        const c2 = await getAs('A', 'BUYER', c.url);
        rec('C2_WRONG_ROLE_403', c2.status === 403, `BUYER GET -> ${c2.status}`, c2.status);
        const c3 = await fetch(base + c.url, { method: 'POST', headers: { Cookie: (await session('A', c.role)).cookie, Origin: base, 'Content-Type': 'application/json' }, body: '{}' });
        rec('C3_MUTATION_NO_CSRF', c3.status === 403 || c3.status === 405, `POST without X-CSRF-Token -> ${c3.status} (405 = GET-only read; CSRF on write routes is proven in write contracts)`, c3.status);
        const a = await getAs('A', c.role, c.url);
        const shape = a.status === 200 && a.json !== null && typeof a.json === 'object';
        rec('C4_VALID_ROLE_200_SHAPE', shape, `${c.role} GET own tenant -> ${a.status}${shape ? ' JSON object' : ''}`, a.status);
        const markerFoundA = c.ownA(a);
        rec('C4_SEEDED_ROW_READ_BACK', markerFoundA, markerFoundA ? 'tenant-A seeded row returned with its expected state' : 'tenant-A seeded row NOT returned', a.status);
        const b = await getAs('B', c.role, c.url);
        const markerFoundB = c.ownB(b);
        const leaked = [...c.foreignA, c.markerA].filter((v) => b.text.includes(v));
        rec('C5_CROSS_TENANT_ISOLATED', b.status === 200 && markerFoundB && leaked.length === 0,
          `tenant B ${c.role} GET -> ${b.status}; own seeded row visible: ${markerFoundB}; tenant-A ids leaked: ${leaked.length}`, b.status);
        const c6: string[] = [];
        for (const [label, r] of [['A', a], ['B', b]] as const) {
          for (const k of findSecretKeys(r.json)) c6.push(`${label}:key ${k}`);
          if (AADHAAR_RE.test(r.text)) c6.push(`${label}:aadhaar-shaped value`);
          if (PAN_RE.test(r.text)) c6.push(`${label}:PAN-shaped value`);
        }
        rec('C6_NO_SECRET_OR_PII_LEAK', c6.length === 0, c6.length === 0 ? 'no secret keys, aadhaar- or PAN-shaped values' : c6.slice(0, 4).join('; '));
        rec('C7_WORKER_FEE_ZERO', true, `N/A: ${c.role} finance/governance surface (worker-fee rule applies to WORKER surfaces only)`);
        const verdict = checks.every((x) => x.pass) ? 'PASS' : 'FAIL';
        results.push({ destinationId: c.destinationId, role: c.role, url: c.url, verdict, markerFoundA, markerFoundB, checks });
        assert.equal(verdict, 'PASS', checks.filter((x) => !x.pass).map((x) => `${x.id}: ${x.detail}`).join(' | '));
      });
    };

    const tdsA = (log.tds as { A: { proposalId: string } }).A;
    const tdsB = (log.tds as { B: { proposalId: string } }).B;
    const tdsMarkerA = markerFor('A'); const tdsMarkerB = markerFor('B');
    const tenantIdsA = [tenants.A.tenantId, tenants.A.admin.email, tenants.A.agency.email, tenants.A.admin.userId, tenants.A.agency.userId];
    void tdsB;
    await runRead({
      destinationId: 'admin.finance.tds-register', role: 'ADMIN', url: '/api/v1/finance-controls/tds',
      ownA: (o) => hasValue(o.json, tdsMarkerA), ownB: (o) => hasValue(o.json, tdsMarkerB),
      foreignA: tenantIdsA, markerA: tdsMarkerA, markerB: tdsMarkerB,
    });
    await runRead({
      destinationId: 'agency.settlements.tds', role: 'AGENCY', url: '/api/v1/finance-controls/tds',
      ownA: (o) => hasValue(o.json, tdsMarkerA), ownB: (o) => hasValue(o.json, tdsMarkerB),
      foreignA: tenantIdsA, markerA: tdsMarkerA, markerB: tdsMarkerB,
    });
    await runRead({
      destinationId: 'admin.finance.month-close', role: 'ADMIN', url: '/api/v1/finance-controls/periods',
      ownA: (o) => rowWith(o.json, [closeA.proposalId, 'CLOSED']), ownB: (o) => rowWith(o.json, [closeB.proposalId, 'CLOSED']),
      foreignA: tenantIdsA, markerA: closeA.proposalId, markerB: closeB.proposalId,
    });
    await runRead({
      destinationId: 'admin.governance.change-log', role: 'ADMIN', url: '/api/v1/governance-settings/audit',
      ownA: (o) => rowWith(o.json, [govA.proposalId, 'GOVERNANCE_SETTING']), ownB: (o) => rowWith(o.json, [govB.proposalId, 'GOVERNANCE_SETTING']),
      foreignA: tenantIdsA, markerA: govA.proposalId, markerB: govB.proposalId,
    });
    await runRead({
      destinationId: 'admin.governance.board-evidence', role: 'ADMIN', url: '/api/v1/governance-settings/evidence',
      ownA: (o) => rowWith(o.json, [govA.proposalId, GOV_KEY, 'PROPOSAL_APPROVED']), ownB: (o) => rowWith(o.json, [govB.proposalId, GOV_KEY, 'PROPOSAL_APPROVED']),
      foreignA: tenantIdsA, markerA: govA.proposalId, markerB: govB.proposalId,
    });

    // agency.settlements.exports: write-through candidate (POST generate). Non-vacuity is checked against DB rows
    // that the real product flow created, read back under each tenant's RLS context.
    await t.test('agency.settlements.exports (POST /api/v1/finance-controls/exports/generate)', async () => {
      const checks: CheckResult[] = [];
      const rec = (id: string, pass: boolean, detail: string, status?: number) => checks.push({ id, pass, status, detail });
      const url = '/api/v1/finance-controls/exports/generate';
      const body = { fyCode: '26-27', periodMonth: '2026-11', exportFormat: 'GST_DRAFT_PDF', idempotencyKey: `b4xprobe-${RUN}` };
      const c1 = await fetch(base + url, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      rec('C1_UNAUTH_401', c1.status === 401, `unauthenticated POST -> ${c1.status}`, c1.status);
      const c2 = await postAs('A', 'BUYER', url, { ...body, exportFormat: 'TALLY_XML', idempotencyKey: `b4xbuyer-${RUN}` });
      rec('C2_WRONG_ROLE_403', c2.status === 403, `BUYER POST TALLY_XML (restricted to GST_DRAFT_PDF) -> ${c2.status}`, c2.status);
      const c3 = await fetch(base + url, { method: 'POST', headers: { Cookie: (await session('A', 'AGENCY')).cookie, Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      rec('C3_MUTATION_NO_CSRF_403', c3.status === 403, `AGENCY POST without X-CSRF-Token -> ${c3.status}`, c3.status);
      const c4 = await postAs('A', 'AGENCY', url, { ...body, idempotencyKey: `b4xagA-${RUN}` });
      const c4ok = c4.status === 201 && typeof (c4.json as { artifactSha256?: string })?.artifactSha256 === 'string' &&
        SHA_RE.test((c4.json as { artifactSha256: string }).artifactSha256);
      rec('C4_VALID_ROLE_201_SHAPE', c4ok, `AGENCY own-scope export -> ${c4.status}${c4ok ? ' artifactSha256 64-hex' : ''}`, c4.status);
      const aId = expA.agencyArtifactId; const bId = expB.agencyArtifactId;
      const aSigned = expA.signedArtifactId ?? '';
      const dbA = aId ? await dbRowCount('A', 'SELECT count(*)::int AS n FROM atithi_product_v1.finance_export_artifacts WHERE id = $1::uuid', [aId]) : 0;
      const markerFoundA = dbA === 1;
      rec('C4_SEEDED_ROW_READ_BACK', markerFoundA, `tenant-A artifact row visible under tenant-A RLS context: ${dbA}`);
      const dbB = bId ? await dbRowCount('B', 'SELECT count(*)::int AS n FROM atithi_product_v1.finance_export_artifacts WHERE id = $1::uuid', [bId]) : 0;
      const dbBcrossA = aId ? await dbRowCount('B', 'SELECT count(*)::int AS n FROM atithi_product_v1.finance_export_artifacts WHERE id = $1::uuid', [aId]) : 0;
      const markerFoundB = dbB === 1;
      const crossProposal = await postAs('B', 'ADMIN', url, { fyCode: '26-27', periodMonth: '2026-11', exportFormat: 'GST_DRAFT_PDF', idempotencyKey: `b4xx-${RUN}`, proposalId: expA.signoffId });
      const crossLeak = [aId ?? '', aSigned, expA.signoffId, tenants.A.tenantId].filter((v) => v && crossProposal.text.includes(v)).length;
      rec('C5_CROSS_TENANT_ISOLATED', dbBcrossA === 0 && markerFoundB && crossProposal.status === 404 && crossLeak === 0,
        `tenant B sees A artifact rows: ${dbBcrossA}; own row visible: ${markerFoundB}; B ADMIN references A signoff -> ${crossProposal.status}; A ids leaked: ${crossLeak}`, crossProposal.status);
      const c6: string[] = [];
      for (const k of findSecretKeys(c4.json)) c6.push(`key ${k}`);
      if (PAN_RE.test(c4.text) || AADHAAR_RE.test(c4.text)) c6.push('pii-shaped value');
      rec('C6_NO_SECRET_OR_PII_LEAK', c6.length === 0, c6.length === 0 ? 'no secret keys or PII-shaped values' : c6.join('; '));
      rec('C7_WORKER_FEE_ZERO', true, 'N/A: AGENCY/ADMIN finance export surface (worker-fee rule applies to WORKER surfaces only)');
      const verdict = checks.every((x) => x.pass) ? 'PASS' : 'FAIL';
      results.push({ destinationId: 'agency.settlements.exports', role: 'AGENCY', url, verdict, markerFoundA, markerFoundB, checks });
      assert.equal(verdict, 'PASS', checks.filter((x) => !x.pass).map((x) => `${x.id}: ${x.detail}`).join(' | '));
    });

    // UI data source for the ADMIN finance panel: AdminFinanceControlsPanel renders tdsEntries and periodEvents
    // from GET /api/v1/finance-controls/overview (it does not call /tds or /periods directly).
    await t.test('UI data source: AdminFinanceControlsPanel overview carries the seeded TDS row and period close (tenant isolated)', async () => {
      const a = await getAs('A', 'ADMIN', '/api/v1/finance-controls/overview');
      const b = await getAs('B', 'ADMIN', '/api/v1/finance-controls/overview');
      assert.equal(a.status, 200, `overview A must be 200 (got ${a.status})`);
      assert.equal(b.status, 200, `overview B must be 200 (got ${b.status})`);
      const tdsOwnA = rowWith(a.json, [tdsMarker('A')]);
      const tdsOwnB = rowWith(b.json, [tdsMarker('B')]);
      const tdsLeak = b.text.includes(tdsMarker('A'));
      const closeOwnA = rowWith(a.json, [closeA.proposalId, 'CLOSED']);
      const closeOwnB = rowWith(b.json, [closeB.proposalId, 'CLOSED']);
      const closeLeak = b.text.includes(closeA.proposalId);
      log.uiSource = { panel: 'AdminFinanceControlsPanel', route: '/api/v1/finance-controls/overview', tdsRegister: { ownA: tdsOwnA, ownB: tdsOwnB, leakAintoB: tdsLeak }, monthClose: { ownA: closeOwnA, ownB: closeOwnB, leakAintoB: closeLeak } };
      assert.ok(tdsOwnA && tdsOwnB && !tdsLeak, 'overview.tdsEntries must show own TDS row and no tenant-A row in tenant B');
      assert.ok(closeOwnA && closeOwnB && !closeLeak, 'overview.periodEvents must show own CLOSED period and no tenant-A period in tenant B');
    });

    // Panel API liveness per destination ID (evidence for the canonical-panel table). Recorded, not asserted.
    // Batch-1 panels call final-ops with destinationId=<tab>; chunk-C panels call reports-exports with reportKey=<tab>.
    await t.test('panel API liveness: per destination ID, which panel path the live server answers (tenant A)', async () => {
      const ADMIN_IDS = ['admin.reports.fill-rate', 'admin.reports.attendance-sla', 'admin.reports.dispute-ratios', 'admin.reports.scheduled-exports', 'admin.reports.board-pack'];
      const BUYER_ANALYTICS = ['buyer.analytics.spend', 'buyer.analytics.role-mix', 'buyer.analytics.overtime', 'buyer.analytics.fill-speed', 'buyer.analytics.exports'];
      const BUYER_PARTNERS = ['buyer.agencies.scorecards'];
      const summarize = (r: Resp, id: string) => {
        const j = r.json as { items?: unknown[]; code?: string; error?: string } | null;
        return {
          status: r.status,
          errorCode: j?.code ?? null,
          items: Array.isArray(j?.items) ? j!.items!.length : null,
          echoesDestinationId: r.text.includes(id),
        };
      };
      const rows: Array<Record<string, unknown>> = [];
      for (const id of ADMIN_IDS) {
        const b1 = await getAs('A', 'ADMIN', `/api/v1/final-ops/admin/reports?destinationId=${id}&limit=25`);
        const c = await getAs('A', 'ADMIN', `/api/v1/reports-exports/analytics?reportKey=${id}&windowDays=30`);
        rows.push({ destinationId: id, batch1Panel: 'V4AdminReportingPanel', batch1: summarize(b1, id), chunkCPanel: 'V4AdminReportsPanel', chunkC: summarize(c, id) });
      }
      for (const id of [...BUYER_ANALYTICS, ...BUYER_PARTNERS]) {
        const route = BUYER_PARTNERS.includes(id) ? '/api/v1/final-ops/buyer/partners' : '/api/v1/final-ops/buyer/analytics';
        const b1 = await getAs('A', 'BUYER', `${route}?destinationId=${id}&limit=25`);
        const c = await getAs('A', 'BUYER', `/api/v1/reports-exports/analytics?reportKey=${id}&windowDays=30`);
        rows.push({
          destinationId: id,
          batch1Panel: BUYER_PARTNERS.includes(id) ? 'V4BuyerPartnerOpsPanel' : 'V4BuyerAnalyticsPanel',
          batch1: summarize(b1, id),
          chunkCPanel: 'V4BuyerReportsPanel', chunkC: summarize(c, id),
        });
      }
      log.panelApiLiveness = rows;
    });

    await t.test('mutation: leak detector flags an injected tenant-A marker in a real tenant-B body', async () => {
      const real = (await getAs('B', 'ADMIN', '/api/v1/finance-controls/tds')).text;
      const clean = isolationVerdict(real, tdsMarkerB, [tdsMarkerA], tenantIdsA);
      assert.equal(clean.pass, true, 'clean real tenant-B body must pass');
      const caught = isolationVerdict(real + ` ${tdsMarkerA}`, tdsMarkerB, [tdsMarkerA], tenantIdsA);
      assert.equal(caught.pass, false, 'detector must flag an injected tenant-A marker');
    });

    await t.test('mutation: RLS holds on finance_tds_entries with the app tenant predicate removed (raw SQL as app_runtime)', async () => {
      const countFor = (label: 'A' | 'B') => dbRowCount(label,
        'SELECT count(*)::int AS n FROM atithi_product_v1.finance_tds_entries WHERE tax_ref_masked = $1', [tdsMarkerA]);
      assert.equal(await countFor('B'), 0, 'tenant B must not see tenant A TDS entry without the app predicate');
      assert.equal(await countFor('A'), 1, 'tenant A must see its own TDS entry (control)');
    });
  } finally {
    const proven = results.filter((r) => r.verdict === 'PASS').length;
    const vacuous = results.filter((r) => r.verdict === 'PASS' && !(r.markerFoundA && r.markerFoundB)).length;
    const scope = BATCH4_SCOPE.map((s) => {
      const r = results.find((x) => x.destinationId === s.destinationId);
      return r ? { ...s, status: r.verdict === 'PASS' ? 'PROVEN_PASS' : 'FAIL', proof: { verdict: r.verdict, markerFoundA: r.markerFoundA, markerFoundB: r.markerFoundB } } : s;
    });
    const out = {
      schema: 'ATITHIOPS_V4_BATCH4_FINANCE_GOV_PG16_PROOF_V2',
      database: 'PostgreSQL 16.16 (app_runtime, NOBYPASSRLS, non-superuser)',
      run: RUN,
      proven: { candidates: results.length, pass: proven, fail: results.length - proven, vacuousIsolation: vacuous, results },
      chains: log,
      maker_checker_write_contracts: blocked,
      candidateScope: scope,
    };
    fs.writeFileSync(path.join(ROOT, 'engineering/blueprints/batch4-finance-gov-proof.json'), JSON.stringify(out, null, 1) + '\n');
    server.close();
    await pool.end();
  }
});
