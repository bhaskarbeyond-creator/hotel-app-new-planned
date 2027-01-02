/**
 * Batch 8 backend proof (worker): 6 NEEDS_DECISION_OR_PRODUCT_WORK destinations from the 86-row matrix that are
 * gate-free (no vendor credential, no CA/DPDP human gate, no FEATURE_HELD_PENDING_035 hold), have a live
 * FORCE RLS table, and have a reachable product writer + reader.
 *   - worker.shift.captain          (V4WorkerShiftOpsPanel 'captain')   writer POST /final-ops/worker/shift-ops CAPTAIN_PING
 *   - worker.shift.checklist        (V4WorkerShiftOpsPanel 'checklist') writer POST /final-ops/worker/shift-ops CHECKLIST_DONE
 *   - worker.shift.break-timer      (V4WorkerShiftOpsPanel 'break-timer') writer POST /final-ops/worker/shift-ops BREAK_START
 *   - worker.schedule.availability  (V4WorkerScheduleOpsPanel 'availability') writer POST /final-ops/worker/availability AVAILABILITY_SLOT
 *   - worker.schedule.cancellation  (V4WorkerScheduleOpsPanel 'cancellation') writer POST /final-ops/worker/availability CANCELLATION_ACK
 *   - worker.trust.badges           (V4WorkerTrustOpsPanel 'badges') ADMIN-granted BADGE_EARNED via POST /final-ops/worker/qualifications,
 *                                   read by the worker via GET; a WORKER self-grant must be refused (403 ADMIN_REQUIRED_FOR_BADGE).
 *   - worker.account.language / .profile / .notifications (V4WorkerAccountOpsPanel)
 *                                   writer POST /final-ops/worker/preferences (append-only, ON CONFLICT DO NOTHING), reader GET.
 *
 * Live PostgreSQL 16.16 as least-privilege app_runtime (NOBYPASSRLS, non-superuser), through createAtithiOpsServer over HTTP.
 * Rows are written through the product writers above, never by owner SQL, so every PASS is non-vacuous.
 *
 * Per destination: C1 unauth 401 | C2 wrong-role 403 (BUYER) | C3 POST without CSRF 403 | C4 own-tenant write then
 *   read-back shows the seeded marker | C5 tenant B reads back only its own marker, zero tenant-A leak | C6 no secret/PII keys |
 *   C7 zero worker fee: every workerFeePaise emitted is 0 (N/A where the route emits none) | C8 (badges) worker self-grant 403.
 *
 * Results: engineering/blueprints/batch8-worker-proof.json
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

type B8Kind = 'shift' | 'availability' | 'badge' | 'prefs';
type B8Dest = {
  destinationId: string; kind: B8Kind; eventKind?: string; statusTag?: string; checklistCode?: string;
  windowCode?: string; panel: string; section: string;
};
const DESTINATIONS: readonly B8Dest[] = [
  { destinationId: 'worker.shift.captain', kind: 'shift', eventKind: 'CAPTAIN_PING', statusTag: 'ACKNOWLEDGED', checklistCode: 'CAPTAIN_DESK', panel: 'V4WorkerShiftOpsPanel', section: 'captain' },
  { destinationId: 'worker.shift.checklist', kind: 'shift', eventKind: 'CHECKLIST_DONE', statusTag: 'VERIFIED', checklistCode: 'GATE_ARRIVAL_OK', panel: 'V4WorkerShiftOpsPanel', section: 'checklist' },
  { destinationId: 'worker.shift.break-timer', kind: 'shift', eventKind: 'BREAK_START', statusTag: 'LOGGED', panel: 'V4WorkerShiftOpsPanel', section: 'break-timer' },
  { destinationId: 'worker.schedule.availability', kind: 'availability', eventKind: 'AVAILABILITY_SLOT', windowCode: 'ANY', panel: 'V4WorkerScheduleOpsPanel', section: 'availability' },
  { destinationId: 'worker.schedule.cancellation', kind: 'availability', eventKind: 'CANCELLATION_ACK', windowCode: 'ANY', panel: 'V4WorkerScheduleOpsPanel', section: 'cancellation' },
  { destinationId: 'worker.trust.badges', kind: 'badge', panel: 'V4WorkerTrustOpsPanel', section: 'badges' },
  { destinationId: 'worker.account.language', kind: 'prefs', panel: 'V4WorkerAccountOpsPanel', section: 'language' },
  { destinationId: 'worker.account.profile', kind: 'prefs', panel: 'V4WorkerAccountOpsPanel', section: 'profile' },
  { destinationId: 'worker.account.notifications', kind: 'prefs', panel: 'V4WorkerAccountOpsPanel', section: 'notifications' },
];

const PATHS = {
  shiftWrite: '/api/v1/final-ops/worker/shift-ops',
  shiftRead: '/api/v1/final-ops/worker/shift-ops?limit=100',
  availabilityWrite: '/api/v1/final-ops/worker/availability',
  availabilityRead: '/api/v1/final-ops/worker/availability?limit=100',
  qualWrite: '/api/v1/final-ops/worker/qualifications',
  qualRead: '/api/v1/final-ops/worker/qualifications?limit=100',
  prefsWrite: '/api/v1/final-ops/worker/preferences',
  prefsRead: '/api/v1/final-ops/worker/preferences?limit=100',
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

test('Batch 8 worker proof: 6 destinations on live PG16 via product writers (non-vacuous)', async () => {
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
    sessions[L].ADMIN = await login(t.admin, t.tenantId, 'ADMIN');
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

  const results: Array<{ destinationId: string; panel: string; section: string; verdict: 'PASS' | 'FAIL'; checks: CheckResult[] }> = [];
  let vacuous = 0;

  for (const d of DESTINATIONS) {
    const checks: CheckResult[] = [];
    const marker: Record<Label, string> = { A: `B8${RUN_LETTERS}${d.destinationId.length}A`, B: `B8${RUN_LETTERS}${d.destinationId.length}B` };
    // The badge flow is written by ADMIN and read by the WORKER; shift/availability are written and read by the WORKER.
    const writerRole = d.kind === 'badge' ? 'ADMIN' : 'WORKER';
    const readerRole = 'WORKER';
    const writePath = d.kind === 'shift' ? PATHS.shiftWrite : d.kind === 'availability' ? PATHS.availabilityWrite : d.kind === 'prefs' ? PATHS.prefsWrite : PATHS.qualWrite;
    const readPath = d.kind === 'shift' ? PATHS.shiftRead : d.kind === 'availability' ? PATHS.availabilityRead : d.kind === 'prefs' ? PATHS.prefsRead : PATHS.qualRead;
    const buildBody = (L: Label): Record<string, unknown> => {
      const t = tenants[L];
      if (d.kind === 'badge') {
        return {
          recordKind: 'BADGE_EARNED',
          code: `B8-${RUN_LETTERS}-${L}`,
          status: 'VERIFIED',
          workerUserId: t.worker1.userId,
          idempotencyKey: `b8-${marker[L]}-${crypto.randomUUID()}`,
        };
      }
      if (d.kind === 'prefs') {
        // preferredCity carries the per-tenant marker (CITY_CODE_REGEX: A-Z0-9_- , 2..16 chars); the read-back must return it.
        return {
          locale: d.section === 'language' ? 'te' : 'en',
          preferredCity: marker[L],
          preferredRole: d.section === 'profile' ? 'CAPTAIN' : 'ALL',
          notifyOffers: d.section !== 'notifications',
          notifyReminders: true,
          notifyPayouts: true,
          notifySafety: true,
          idempotencyKey: `b8-${marker[L]}-${d.destinationId}-${crypto.randomUUID()}`,
        };
      }
      if (d.kind === 'availability') {
        return {
          eventKind: d.eventKind,
          windowCode: d.windowCode,
          cityCode: 'HYD',
          isAvailable: true,
          safeNote: `Batch 8 ${marker[L]} ${d.destinationId}`,
          idempotencyKey: `b8-${marker[L]}-${d.destinationId}-${crypto.randomUUID()}`,
        };
      }
      return {
        eventKind: d.eventKind,
        ...(d.checklistCode ? { checklistCode: d.checklistCode } : {}),
        statusTag: d.statusTag,
        coarseZone: 'GATE-1',
        safeNote: `Batch 8 ${marker[L]} ${d.destinationId}`,
        idempotencyKey: `b8-${marker[L]}-${d.destinationId}-${crypto.randomUUID()}`,
      };
    };
    // The marker for badges lives in the qualification code, which the read-back returns.
    const markerFor = (L: Label): string => (d.kind === 'badge' ? `B8-${RUN_LETTERS}-${L}` : marker[L]);

    // C1 unauthenticated read -> 401
    const c1 = await get(readPath);
    checks.push({ id: 'C1_UNAUTH_401', pass: c1.status === 401, status: c1.status, detail: `unauth GET -> ${c1.status}` });

    // C2 wrong-role read -> 403 (BUYER is outside the WORKER/ADMIN worker-ops gate)
    const c2 = await get(readPath, sessions.A.BUYER);
    checks.push({ id: 'C2_WRONG_ROLE_403', pass: c2.status === 403, status: c2.status, detail: `BUYER GET worker surface -> ${c2.status}` });

    // C3 write without CSRF -> 403
    const c3 = await post(writePath, buildBody('A'), sessions.A[writerRole], false);
    checks.push({ id: 'C3_NO_CSRF_403', pass: c3.status === 403, status: c3.status, detail: `POST without X-CSRF-Token -> ${c3.status}` });

    // C4 own-tenant write (CSRF) then read-back shows own marker
    const w4 = await post(writePath, buildBody('A'), sessions.A[writerRole]);
    const w4Text = await w4.text();
    const r4 = await get(readPath, sessions.A[readerRole]);
    const r4Text = await r4.text();
    const ownA = r4Text.includes(markerFor('A'));
    if (!ownA) vacuous += 1;
    checks.push({ id: 'C4_OWN_TENANT_WRITE_READBACK', pass: (w4.status === 200 || w4.status === 201) && r4.status === 200 && ownA, status: w4.status,
      detail: `write -> ${w4.status}; read-back -> ${r4.status}; own marker visible=${ownA}; write body=${w4Text.slice(0, 120)}` });

    // C5 tenant B writes its own marker, reads back its own, zero tenant-A leak
    const wB = await post(writePath, buildBody('B'), sessions.B[writerRole]);
    const rB = await get(readPath, sessions.B[readerRole]);
    const rBText = await rB.text();
    const bOwn = rBText.includes(markerFor('B'));
    const bLeakA = rBText.includes(markerFor('A'));
    checks.push({ id: 'C5_TENANT_ISOLATION', pass: (wB.status === 200 || wB.status === 201) && bOwn && !bLeakA, status: rB.status,
      detail: `tenant B write=${wB.status}; B sees own=${bOwn}; B sees tenant-A marker=${bLeakA}` });

    // C6 no secret keys in the response body
    const secrets = findSecretKeys(parseJson(r4Text));
    checks.push({ id: 'C6_NO_SECRET_KEYS', pass: secrets.length === 0, detail: secrets.length ? `found ${secrets.join(',')}` : 'none' });

    // C7 worker zero-fee invariant
    const fees = findWorkerFees(parseJson(r4Text));
    const feeOk = fees.every((f) => f === 0);
    checks.push({ id: 'C7_ZERO_WORKER_FEE', pass: feeOk, detail: `workerFeePaise values=${JSON.stringify(fees)}${fees.length === 0 ? ' (route emits no fee field: N/A, recorded)' : ''}` });

    // C8 (badges only) a WORKER may not self-grant a verified badge
    if (d.kind === 'badge') {
      const c8 = await post(writePath, { ...buildBody('A'), workerUserId: undefined, idempotencyKey: `b8-self-${RUN}-${crypto.randomUUID()}` }, sessions.A.WORKER);
      const c8Text = await c8.text();
      checks.push({ id: 'C8_WORKER_SELF_GRANT_403', pass: c8.status === 403 && c8Text.includes('ADMIN_REQUIRED_FOR_BADGE'), status: c8.status,
        detail: `WORKER POST BADGE_EARNED -> ${c8.status}` });
    }

    const verdict = checks.every((c) => c.pass) ? 'PASS' : 'FAIL';
    results.push({ destinationId: d.destinationId, panel: d.panel, section: d.section, verdict, checks });
  }

  server.close();
  const pass = results.filter((r) => r.verdict === 'PASS').length;
  const outPath = path.join(ROOT, 'engineering/blueprints/batch8-worker-proof.json');
  fs.writeFileSync(outPath, JSON.stringify({
    schema: 'ATITHIOPS_V4_BATCH8_WORKER_PG16_PROOF_V1', run: RUN, database: 'PG16.16 app_runtime',
    proven: { pass, fail: results.length - pass, skips: 0, vacuous },
    results,
  }, null, 2) + '\n');
  for (const r of results) {
    assert.equal(r.verdict, 'PASS', `${r.destinationId} failed: ${JSON.stringify(r.checks.filter((c) => !c.pass))}`);
  }
  assert.equal(vacuous, 0, 'no destination may pass vacuously');
});
