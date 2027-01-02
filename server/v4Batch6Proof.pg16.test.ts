/**
 * Batch 6 backend proof: 6 INTEGRATION_PENDING destinations whose panel route AND product writer both exist.
 *   - buyer.compliance.records, buyer.compliance.muster-archive  (V4BuyerComplianceDeskPanel)
 *       writer: POST /api/v1/final-ops/buyer/venue-rules   reader: GET /api/v1/final-ops/buyer/compliance
 *   - worker.scan.offline-queue, worker.scan.receipts, worker.scan.history  (V4WorkerScanOpsPanel)
 *       writer: POST /api/v1/final-ops/worker/shift-ops    reader: GET /api/v1/final-ops/worker/shift-ops
 *   - worker.scan.fallback  (V4WorkerScanOpsPanel)
 *       writer: POST /api/v1/final-ops/worker/support-tickets  reader: GET /api/v1/final-ops/worker/support-tickets
 *
 * Live PostgreSQL 16.16 as least-privilege app_runtime (NOBYPASSRLS, non-superuser), through createAtithiOpsServer
 * over HTTP. Rows are written through the product writers above, never by owner SQL, so every PASS is non-vacuous.
 *
 * Per destination: C1 unauth 401 | C2 wrong-role 403 | C3 POST without CSRF 403 | C4 own-tenant write then read-back
 *   shows the seeded marker | C5 tenant B reads back only its own marker, zero tenant-A leak | C6 no secret/PII keys |
 *   C7 worker routes: workerFeePaise === 0 (zero-fee invariant).
 *
 * Roles: ADMIN is allowed on every surface by design (assertSurfacePermission), so the wrong-role probe for the
 *   BUYER and WORKER surfaces is AGENCY (for buyer) and BUYER (for worker), never ADMIN.
 *
 * Results: engineering/blueprints/batch6-scan-compliance-proof.json
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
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
const SECRET_KEYS = new Set(['password', 'passwordhash', 'password_hash', 'secret', 'token', 'sessiontoken',
  'refreshtoken', 'wallet', 'walletbalance', 'accountnumber', 'account_number', 'aadhaar', 'pan', 'recoverycodes']);

type Label = 'A' | 'B';
interface CheckResult { id: string; pass: boolean; status?: number; detail: string }
interface Sess { cookie: string; csrf: string }

const DESTINATIONS = [
  { destinationId: 'buyer.compliance.records', surface: 'BUYER', kind: 'venue', ruleKind: 'APPROVAL_THRESHOLD', wrongRole: 'AGENCY', panel: 'V4BuyerComplianceDeskPanel' },
  { destinationId: 'buyer.compliance.muster-archive', surface: 'BUYER', kind: 'venue', ruleKind: 'MUSTER_ARCHIVE_SNAP', wrongRole: 'AGENCY', panel: 'V4BuyerComplianceDeskPanel' },
  { destinationId: 'worker.scan.offline-queue', surface: 'WORKER', kind: 'shift', eventKind: 'SCAN_OFFLINE_QUEUED', statusTag: 'QUEUED', wrongRole: 'BUYER', panel: 'V4WorkerScanOpsPanel' },
  { destinationId: 'worker.scan.receipts', surface: 'WORKER', kind: 'shift', eventKind: 'SCAN_RECEIPT_VIEW', statusTag: 'VERIFIED', wrongRole: 'BUYER', panel: 'V4WorkerScanOpsPanel' },
  { destinationId: 'worker.scan.history', surface: 'WORKER', kind: 'shift', eventKind: 'CHECKLIST_DONE', statusTag: 'LOGGED', wrongRole: 'BUYER', panel: 'V4WorkerScanOpsPanel' },
  { destinationId: 'worker.scan.fallback', surface: 'WORKER', kind: 'ticket', category: 'SCAN_FALLBACK', eventKind: 'OPENED', wrongRole: 'BUYER', panel: 'V4WorkerScanOpsPanel' },
] as const;

const PATHS = {
  venueWrite: '/api/v1/final-ops/buyer/venue-rules',
  buyerRead: '/api/v1/final-ops/buyer/compliance',
  shiftWrite: '/api/v1/final-ops/worker/shift-ops',
  shiftRead: '/api/v1/final-ops/worker/shift-ops?limit=100',
  ticketWrite: '/api/v1/final-ops/worker/support-tickets',
  ticketRead: '/api/v1/final-ops/worker/support-tickets?limit=100',
} as const;

const parseJson = (t: string): unknown => { try { return JSON.parse(t); } catch { return null; } };
function findSecretKeys(node: unknown, found: string[] = [], at = ''): string[] {
  if (Array.isArray(node)) node.forEach((v, i) => findSecretKeys(v, found, `${at}[${i}]`));
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (SECRET_KEYS.has(k.toLowerCase())) found.push(`${at}.${k}`);
      findSecretKeys(v, found, `${at}.${k}`);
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

test('Batch 6 proof: 6 destinations (buyer.compliance x2, worker.scan x4) on live PG16 via product writers', async () => {
  const pool = createIsolatedPg16Pool();
  await assertPg16AppRuntimeAndForceRls(pool);
  const fixture = await seedIsolatedCore15Tenants(pool);
  const server = createAtithiOpsServer({ nodeEnv: 'test', databaseUrl: process.env.DATABASE_URL });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const tenants: Record<Label, SeededTenantFixture> = { A: fixture.tenantA, B: fixture.tenantB };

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

  const results: Array<{ destinationId: string; surface: string; panel: string; verdict: 'PASS' | 'FAIL'; checks: CheckResult[] }> = [];

  for (const d of DESTINATIONS) {
    const checks: CheckResult[] = [];
    const marker: Record<Label, string> = { A: `B6${RUN_LETTERS}${d.destinationId.length}A`, B: `B6${RUN_LETTERS}${d.destinationId.length}B` };
    const readPath = d.kind === 'venue' ? `${PATHS.buyerRead}?destinationId=${d.destinationId}` : d.kind === 'shift' ? PATHS.shiftRead : PATHS.ticketRead;
    const roleOfWriter = d.surface; // BUYER or WORKER

    // C1 unauthenticated read -> 401
    const c1 = await get(readPath);
    checks.push({ id: 'C1_UNAUTH_401', pass: c1.status === 401, status: c1.status, detail: `unauth GET -> ${c1.status}` });

    // C2 wrong-role read -> 403 (as tenant A)
    const c2 = await get(readPath, sessions.A[d.wrongRole]);
    checks.push({ id: 'C2_WRONG_ROLE_403', pass: c2.status === 403, status: c2.status, detail: `${d.wrongRole} GET ${d.surface} surface -> ${c2.status}` });

    // C3 write without CSRF -> 403 (as the owning role, tenant A)
    const writeBody = buildBody(d, marker.A, fixture.tenantA);
    const writePath = d.kind === 'venue' ? PATHS.venueWrite : d.kind === 'shift' ? PATHS.shiftWrite : PATHS.ticketWrite;
    const c3 = await post(writePath, writeBody, sessions.A[roleOfWriter], false);
    checks.push({ id: 'C3_NO_CSRF_403', pass: c3.status === 403, status: c3.status, detail: `POST without X-CSRF-Token -> ${c3.status}` });

    // C4 own-tenant write (CSRF) then read-back shows own marker
    const w4 = await post(writePath, writeBody, sessions.A[roleOfWriter]);
    const w4Text = await w4.text();
    const r4 = await get(readPath, sessions.A[roleOfWriter]);
    const r4Text = await r4.text();
    const ownA = r4Text.includes(marker.A);
    checks.push({ id: 'C4_OWN_TENANT_WRITE_READBACK', pass: (w4.status === 200 || w4.status === 201) && r4.status === 200 && ownA, status: w4.status,
      detail: `write -> ${w4.status}; read-back -> ${r4.status}; own marker visible=${ownA}; write body=${w4Text.slice(0, 120)}` });

    // Tenant B writes its own marker, then reads back
    const wB = await post(writePath, buildBody(d, marker.B, fixture.tenantB), sessions.B[roleOfWriter]);
    const rB = await get(readPath, sessions.B[roleOfWriter]);
    const rBText = await rB.text();
    const bOwn = rBText.includes(marker.B);
    const bLeakA = rBText.includes(marker.A);
    checks.push({ id: 'C5_TENANT_ISOLATION', pass: (wB.status === 200 || wB.status === 201) && bOwn && !bLeakA, status: rB.status,
      detail: `tenant B write=${wB.status}; B sees own=${bOwn}; B sees tenant-A marker=${bLeakA}` });

    // C6 no secret keys in the response body
    const secrets = findSecretKeys(parseJson(r4Text));
    checks.push({ id: 'C6_NO_SECRET_KEYS', pass: secrets.length === 0, detail: secrets.length ? `found ${secrets.join(',')}` : 'none' });

    // C7 worker zero-fee invariant (worker routes only)
    if (d.surface === 'WORKER') {
      const fees = findWorkerFees(parseJson(r4Text));
      checks.push({ id: 'C7_ZERO_WORKER_FEE', pass: fees.length > 0 && fees.every((f) => f === 0), detail: `workerFeePaise values=${JSON.stringify(fees)}` });
    } else {
      checks.push({ id: 'C7_ZERO_WORKER_FEE', pass: true, detail: 'N/A (buyer compliance surface carries no worker fee)' });
    }

    const verdict = checks.every((c) => c.pass) ? 'PASS' : 'FAIL';
    results.push({ destinationId: d.destinationId, surface: d.surface, panel: d.panel, verdict, checks });
  }

  server.close();
  const outPath = path.join(ROOT, 'engineering/blueprints/batch6-scan-compliance-proof.json');
  fs.writeFileSync(outPath, JSON.stringify({ schema: 'batch6-proof/1', run: RUN, database: 'PG16.16 app_runtime', results }, null, 2) + '\n');
  for (const r of results) {
    assert.equal(r.verdict, 'PASS', `${r.destinationId} failed: ${JSON.stringify(r.checks.filter((c) => !c.pass))}`);
  }
});

function buildBody(d: (typeof DESTINATIONS)[number], marker: string, t: SeededTenantFixture): Record<string, unknown> {
  if (d.kind === 'venue') {
    return {
      destinationId: d.destinationId,
      ruleKind: d.ruleKind,
      propertyId: t.propertyId,
      ruleKey: `b6.${d.destinationId.split('.').pop()}.${RUN.toLowerCase()}`,
      versionNo: 1 + Math.floor(Math.random() * 9000),
      ruleSummary: `Batch 6 ${marker} compliance rule`,
    };
  }
  if (d.kind === 'shift') {
    return {
      eventKind: d.eventKind,
      statusTag: d.statusTag,
      coarseZone: 'GATE-1',
      safeNote: `Batch 6 ${marker} scan event`,
      idempotencyKey: `b6-${marker}-${d.destinationId}-${crypto.randomUUID()}`,
      ...(d.destinationId === 'worker.scan.receipts'
        ? { receiptSha256: crypto.createHash('sha256').update(marker).digest('hex') }
        : {}),
    };
  }
  return {
    ticketRef: `WKSUP-${RUN_LETTERS}${Math.floor(Math.random() * 9000) + 1000}`,
    category: d.category,
    eventKind: d.eventKind,
    safeSummary: `Batch 6 ${marker} manual help request`,
    feePaise: 0,
    idempotencyKey: `b6-${marker}-${crypto.randomUUID()}`,
  };
}
