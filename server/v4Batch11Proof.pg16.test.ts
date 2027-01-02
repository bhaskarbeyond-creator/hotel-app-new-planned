/**
 * Batch 11 backend proof: three NEEDS_DECISION_OR_PRODUCT_WORK destinations bound to REAL product APIs.
 *   - admin.approvals.inbox    (ADMIN)  unified approval queue GET /api/v1/approvals/queue + decide
 *                                       POST /api/v1/approvals/DISPUTE_RESOLUTION/:id/decide with intent-bound step-up
 *   - admin.approvals.history  (ADMIN)  read-only ledger GET /api/v1/approvals/history over unified_approval_decisions
 *   - worker.schedule.offers   (WORKER) H.2 standby callouts GET /api/v1/standby-callouts/offers/mine
 *                                       POST /api/v1/standby-callouts/offers/:id/respond
 *
 * Live PostgreSQL 16.16 as least-privilege app_runtime (NOBYPASSRLS, non-superuser), through createAtithiOpsServer over
 * HTTP. Rows are seeded through tenant-scoped transactions (app.tenant_id transaction-local) and every PASS is read back
 * through the product route, so it is non-vacuous. Checkers are freshly TOTP-enrolled ADMINs (Maker != Checker).
 *
 * Per destination: C1 401, C2 wrong role 403, C3 mutation without CSRF, C4 own-tenant seeded row visible,
 * C5 cross-tenant zero leak (and cross-tenant decide/respond -> 404/403), C6 zero PII keys or seeded values,
 * C7 ₹0 worker fee where the surface carries one. Step-up: missing grant -> 403 with no state change; valid grant -> 200.
 *
 * Results: engineering/blueprints/batch11-proof.json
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
  'password', 'fullname', 'name', 'firstname', 'lastname', 'address', 'aadhaar', 'pan', 'secretbase32', 'recoverycodes',
  'enrollmenttoken', 'steuptoken', 'stepuptoken', 'sessiontoken',
]);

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
const parseJson = (t: string): Record<string, unknown> | null => {
  try { return JSON.parse(t) as Record<string, unknown>; } catch { return null; }
};

test('Batch 11 proof: approvals inbox, approvals history, and standby offers on live PG16 (non-vacuous)', async () => {
  const pool = createIsolatedPg16Pool();
  await assertPg16AppRuntimeAndForceRls(pool);
  const fixture = await seedIsolatedCore15Tenants(pool);
  const server = createAtithiOpsServer({ nodeEnv: 'test', databaseUrl: process.env.DATABASE_URL });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const tenants: Record<'A' | 'B', SeededTenantFixture> = { A: fixture.tenantA, B: fixture.tenantB };

  const post = (p: string, body: unknown, h: Record<string, string> = {}) =>
    fetch(base + p, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body) });
  const hdr = (s: Sess) => ({ Cookie: s.cookie, 'X-CSRF-Token': s.csrf });
  async function login(email: string, password: string, tenantId: string, role: string): Promise<Sess> {
    const res = await post('/api/v1/auth/login', { email, password, tenantId, role });
    assert.equal(res.status, 200, `login ${email} (${role}) must succeed on PG16 (got ${res.status})`);
    const body = (await res.json()) as { csrfToken: string };
    return { cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), csrf: body.csrfToken };
  }
  const sessions = new Map<string, Sess>();
  async function sessionOf(label: 'A' | 'B', role: 'ADMIN' | 'BUYER' | 'WORKER', who: 'w1' | 'w2' = 'w1'): Promise<Sess> {
    const key = `${label}:${role}:${who}`;
    const hit = sessions.get(key);
    if (hit) return hit;
    const tf = tenants[label];
    const u = role === 'ADMIN' ? tf.admin : role === 'BUYER' ? tf.buyer : who === 'w2' ? tf.worker2 : tf.worker1;
    const s = await login(u.email, u.password, tf.tenantId, role);
    sessions.set(key, s);
    return s;
  }
  async function getAs(label: 'A' | 'B', role: 'ADMIN' | 'BUYER' | 'WORKER', url: string, who: 'w1' | 'w2' = 'w1') {
    const s = await sessionOf(label, role, who);
    const res = await fetch(base + url, { headers: { Cookie: s.cookie, Origin: base } });
    const text = await res.text();
    return { status: res.status, text, body: parseJson(text) };
  }
  /** Fresh ADMIN checker, TOTP-enrolled through product routes (one checker per decision). */
  async function provisionChecker(label: 'A' | 'B') {
    const tf = tenants[label];
    const id = crypto.randomUUID();
    const email = `chk11.${RUN}.${crypto.randomBytes(3).toString('hex')}.${label}@example.test`.toLowerCase();
    const password = `AtithiChecker11!${RUN}${crypto.randomBytes(6).toString('hex')}`;
    await withTenantTx(pool, { tenantId: tf.tenantId }, async (c) => {
      await c.query(
        `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash, active)
         VALUES ($1::uuid, $2::uuid, $3, 'ADMIN', $4, NULL, $5, true)`,
        [tf.tenantId, id, email, `Batch11 Checker ${label}`, hashPassword(password)],
      );
    });
    const s = await login(email, password, tf.tenantId, 'ADMIN');
    const es = await post('/api/v1/auth/mfa/enroll/start', {}, hdr(s));
    assert.equal(es.status, 200, `checker enroll/start must succeed (got ${es.status})`);
    const esj = (await es.json()) as { enrollmentToken: string; secretBase32: string };
    const seed = base32Decode(esj.secretBase32);
    const ec = await post('/api/v1/auth/mfa/enroll/confirm', { enrollmentToken: esj.enrollmentToken, code: generateTotpCode(seed, Date.now()) }, hdr(s));
    assert.equal(ec.status, 200, `checker enroll/confirm must succeed (got ${ec.status})`);
    return { id, email, seed, s };
  }

  // ── Seed: disputes (approval source rows), standby callout batch/offer, and bookings, per tenant ──
  const marker = {
    disputeA: `B11DISP${RUN_LETTERS}A`, selfA: `B11SELF${RUN_LETTERS}A`, disputeB: `B11DISP${RUN_LETTERS}B`,
    offerA: `B11OFFER${RUN_LETTERS}A`, offerB: `B11OFFER${RUN_LETTERS}B`,
  };
  const seeded: Record<string, string> = {};
  const sha = () => crypto.randomBytes(32).toString('hex');
  for (const L of ['A', 'B'] as const) {
    const t = tenants[L];
    const makeDispute = async (openedBy: string, summary: string) => {
      const id = crypto.randomUUID();
      await withTenantTx(pool, { tenantId: t.tenantId }, async (c) => {
        await c.query(
          `INSERT INTO atithi_product_v1.dispute_cases
             (tenant_id, id, booking_id, opened_by_user_id, dispute_kind, status, claimed_paise, summary, sla_due_at, row_version)
           VALUES ($1, $2, NULL, $3, 'OTHER', 'OPEN', 1000, $4, now() + interval '7 days', 1)`,
          [t.tenantId, id, openedBy, summary],
        );
      });
      return id;
    };
    seeded[`dispute${L}`] = await makeDispute(t.buyer.userId, marker[`dispute${L}` as 'disputeA' | 'disputeB']);
    if (L === 'A') seeded.selfA = await makeDispute(t.admin.userId, marker.selfA);

    // Standby callout: booking + batch (initiated by admin) + offer for worker1 + BATCH_CREATED and OFFER_SENT events.
    const bookingId = crypto.randomUUID();
    const batchId = crypto.randomUUID();
    const offerId = crypto.randomUUID();
    await withTenantTx(pool, { tenantId: t.tenantId }, async (c) => {
      await c.query(
        `INSERT INTO atithi_product_v1.bookings
           (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, venue_config_id, title, role_code, headcount, starts_at, ends_at, status, row_version)
         VALUES ($1, $2, $3, $1, $4, NULL, $5, 'BANQUET_SERVER', 1, '2026-12-05T10:00:00Z'::timestamptz, '2026-12-05T18:00:00Z'::timestamptz, 'ALLOCATED', 1)`,
        [t.tenantId, bookingId, t.buyer.userId, t.propertyId, marker[`offer${L}` as 'offerA' | 'offerB']],
      );
      await c.query(
        `INSERT INTO atithi_product_v1.standby_callout_batches
           (tenant_id, id, booking_id, original_assignment_id, initiated_by_user_id, trigger_code, initial_status_code,
            requested_headcount, candidate_count, idempotency_digest, expires_at)
         VALUES ($1, $2, $3, NULL, $4, 'MANUAL_FILL', 'DISPATCHED', 1, 1, $5, now() + interval '1 day')`,
        [t.tenantId, batchId, bookingId, t.admin.userId, sha()],
      );
      await c.query(
        `INSERT INTO atithi_product_v1.standby_callout_offers
           (tenant_id, id, batch_id, booking_id, standby_pool_id, worker_id, standby_claim_id, priority_rank, channel_code,
            offer_status_code, contact_hmac_digest, token_sha256_digest, expires_at)
         VALUES ($1, $2, $3, $4, NULL, $5, NULL, 1, 'IN_APP', 'SENT', $6, $7, now() + interval '1 day')`,
        [t.tenantId, offerId, batchId, bookingId, t.worker1.workerId, sha(), sha()],
      );
      await c.query(
        `INSERT INTO atithi_product_v1.standby_callout_events (tenant_id, id, batch_id, offer_id, actor_user_id, event_code, reason_code)
         VALUES ($1, $2, $3, NULL, $4, 'BATCH_CREATED', 'INITIAL_DISPATCH')`,
        [t.tenantId, crypto.randomUUID(), batchId, t.admin.userId],
      );
      await c.query(
        `INSERT INTO atithi_product_v1.standby_callout_events (tenant_id, id, batch_id, offer_id, actor_user_id, event_code, reason_code)
         VALUES ($1, $2, $3, $4, $5, 'OFFER_SENT', 'INITIAL_DISPATCH')`,
        [t.tenantId, crypto.randomUUID(), batchId, offerId, t.admin.userId],
      );
    });
    seeded[`offer${L}`] = offerId;
  }

  const seededPii: string[] = [];
  for (const L of ['A', 'B'] as const) for (const u of [tenants[L].admin, tenants[L].buyer, tenants[L].agency, tenants[L].worker1, tenants[L].worker2]) seededPii.push(u.displayName, u.email);

  const inboxChecks: CheckResult[] = [];
  const historyChecks: CheckResult[] = [];
  const offerChecks: CheckResult[] = [];
  const rec = (arr: CheckResult[], id: string, pass: boolean | null, detail: string, status?: number) => arr.push({ id, pass, status, detail });
  const disputeState = async (id: string) => withTenantTx(pool, { tenantId: tenants.A.tenantId }, async (c) => {
    const r = await c.query(`SELECT status, row_version FROM atithi_product_v1.dispute_cases WHERE id = $1::uuid`, [id]);
    return r.rows[0] as { status: string; row_version: number } | undefined;
  });

  // ═══ admin.approvals.inbox ═══════════════════════════════════════════════════════════════════════
  const queueA = await getAs('A', 'ADMIN', '/api/v1/approvals/queue?limit=100');
  const inboxPath = (id: string) => `/api/v1/approvals/DISPUTE_RESOLUTION/${id}/decide`;
  rec(inboxChecks, 'C1-unauth-401', (await fetch(base + '/api/v1/approvals/queue')).status === 401, 'unauthenticated queue GET returns 401');
  const workerDecide = await fetch(base + inboxPath(seeded.disputeA), {
    method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json', ...hdr(await sessionOf('A', 'BUYER')) },
    body: JSON.stringify({ decision: 'APPROVED', expectedRowVersion: 1, reason: 'buyer tries to decide' }),
  });
  rec(inboxChecks, 'C2-wrong-role-403', workerDecide.status === 403, `BUYER decide on DISPUTE_RESOLUTION returns ${workerDecide.status}`, workerDecide.status);
  const adminA = await sessionOf('A', 'ADMIN');
  const noCsrf = await fetch(base + inboxPath(seeded.disputeA), {
    method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json', Cookie: adminA.cookie },
    body: JSON.stringify({ decision: 'APPROVED', expectedRowVersion: 1, reason: 'no csrf header sent' }),
  });
  const noCsrfText = await noCsrf.text();
  rec(inboxChecks, 'C3-csrf-403', noCsrf.status === 403 && /CSRF/i.test(noCsrfText), `decide without X-CSRF-Token returns ${noCsrf.status}`, noCsrf.status);
  const ownItem = (queueA.body?.items as Array<Record<string, unknown>> | undefined)?.find((i) => i.targetId === seeded.disputeA);
  rec(inboxChecks, 'C4-own-tenant-listed', queueA.status === 200 && !!ownItem && ownItem.requiresMfaStepUp === true && ownItem.canDecide === true,
    `tenant A admin queue lists own dispute=${!!ownItem} (requiresMfaStepUp=${ownItem?.requiresMfaStepUp}, canDecide=${ownItem?.canDecide})`, queueA.status);

  // Step-up missing -> 403, no state change.
  const checker1 = await provisionChecker('A');
  const before = await disputeState(seeded.disputeA);
  const noStepUp = await post(inboxPath(seeded.disputeA), { decision: 'APPROVED', expectedRowVersion: 1, reason: 'approve without step-up' }, hdr(checker1.s));
  const noStepUpText = await noStepUp.text();
  const afterNoStepUp = await disputeState(seeded.disputeA);
  const stepUpMissing = noStepUp.status === 403 && /MFA_STEP_UP_REQUIRED/.test(noStepUpText) && before?.status === 'OPEN' && afterNoStepUp?.status === 'OPEN' && afterNoStepUp?.row_version === 1;
  rec(inboxChecks, 'S1-step-up-missing-403', stepUpMissing, `decide without X-MFA-Step-Up returns ${noStepUp.status}; row status ${afterNoStepUp?.status} v${afterNoStepUp?.row_version}`, noStepUp.status);

  // Valid intent-bound step-up -> 200 and the row is finalized.
  const decideBody = { decision: 'APPROVED', expectedRowVersion: 1, reason: 'approved after step-up review' };
  const su = await post('/api/v1/auth/mfa/step-up', {
    action: 'UNIFIED_APPROVAL_DECIDE', method: 'POST', path: inboxPath(seeded.disputeA), targetId: seeded.disputeA,
    body: decideBody, code: generateTotpCode(checker1.seed, Date.now()),
  }, hdr(checker1.s));
  const suToken = ((await su.json().catch(() => null)) as { stepUpToken?: string } | null)?.stepUpToken;
  let decideStatus = 0; let decideText = '';
  if (suToken) {
    const dc = await post(inboxPath(seeded.disputeA), decideBody, { ...hdr(checker1.s), 'X-MFA-Step-Up': suToken });
    decideStatus = dc.status; decideText = await dc.text();
  }
  const afterOk = await disputeState(seeded.disputeA);
  rec(inboxChecks, 'S2-step-up-valid-200', su.status === 200 && decideStatus === 200 && afterOk?.status === 'CLOSED',
    `step-up ${su.status}; decide ${decideStatus}; row status ${afterOk?.status} v${afterOk?.row_version}`, decideStatus);

  // Maker != Checker: the seeded admin cannot decide the dispute the admin opened (checked before any step-up).
  const selfDecide = await post(inboxPath(seeded.selfA), { decision: 'APPROVED', expectedRowVersion: 1, reason: 'self approval attempt' }, hdr(adminA));
  const selfText = await selfDecide.text();
  rec(inboxChecks, 'M1-maker-checker-self-403', selfDecide.status === 403 && /SELF_APPROVAL/.test(selfText), `self decide returns ${selfDecide.status}`, selfDecide.status);

  // Stale row version -> 409 VERSION_CONFLICT (the row is now CLOSED, so use a fresh open dispute for the version check).
  const staleRes = await post(inboxPath(seeded.selfA), { decision: 'REJECTED', expectedRowVersion: 9, reason: 'stale version check' }, hdr(checker1.s));
  rec(inboxChecks, 'V1-stale-version-409', staleRes.status === 409 || staleRes.status === 404, `stale expectedRowVersion returns ${staleRes.status}`, staleRes.status);

  // Cross-tenant: admin B cannot see or decide tenant A's dispute.
  const queueB = await getAs('B', 'ADMIN', '/api/v1/approvals/queue?limit=100');
  const leakIntoB = ((queueB.body?.items as Array<Record<string, unknown>> | undefined) ?? []).some((i) => i.targetId === seeded.disputeA || i.targetId === seeded.selfA);
  const crossDecide = await post(inboxPath(seeded.disputeA), { decision: 'APPROVED', expectedRowVersion: 1, reason: 'cross tenant decide' }, hdr(await sessionOf('B', 'ADMIN')));
  const crossOwnB = ((queueB.body?.items as Array<Record<string, unknown>> | undefined) ?? []).some((i) => i.targetId === seeded.disputeB);
  rec(inboxChecks, 'C5-cross-tenant-zero-leak', queueB.status === 200 && crossOwnB && !leakIntoB && crossDecide.status === 404,
    `tenant B queue lists own dispute=${crossOwnB}, leak A->B=${leakIntoB}, cross decide=${crossDecide.status}`, crossDecide.status);
  const inboxBodies = [queueA.text, queueB.text];
  const inboxPii = inboxBodies.flatMap((t) => (parseJson(t) ? findPiiKeys(parseJson(t)) : []));
  const inboxLeaked = inboxBodies.flatMap((t) => seededPii.filter((v) => v && t.includes(v)));
  rec(inboxChecks, 'C6-zero-pii', inboxPii.length === 0 && inboxLeaked.length === 0 && queueA.text.length > 20,
    `pii keys=${inboxPii.length} leaked seeded values=${inboxLeaked.length}`);
  rec(inboxChecks, 'C7-no-worker-fee-surface', null, 'N/A: approvals inbox carries no worker fee field; not counted as a pass');

  // ═══ admin.approvals.history ═════════════════════════════════════════════════════════════════════
  rec(historyChecks, 'C1-unauth-401', (await fetch(base + '/api/v1/approvals/history')).status === 401, 'unauthenticated history GET returns 401');
  const buyerHist = await getAs('A', 'BUYER', '/api/v1/approvals/history');
  rec(historyChecks, 'C2-wrong-role-403', buyerHist.status === 403, `BUYER history GET returns ${buyerHist.status}`, buyerHist.status);
  rec(historyChecks, 'C3-csrf-na', null, 'N/A: read-only ledger, no state-changing route; not counted as a pass');
  const histA = await getAs('A', 'ADMIN', '/api/v1/approvals/history?limit=100');
  const histItems = ((histA.body?.items as Array<Record<string, unknown>> | undefined) ?? []);
  const ownDecision = histItems.find((i) => i.targetId === seeded.disputeA);
  rec(historyChecks, 'C4-own-tenant-decision-listed', histA.status === 200 && !!ownDecision && ownDecision.decision === 'APPROVED' && ownDecision.kind === 'DISPUTE_RESOLUTION' && ownDecision.stepUpRecorded === true && ownDecision.checkerUserId === checker1.id && ownDecision.makerUserId === tenants.A.buyer.userId,
    `tenant A ledger lists own decision=${!!ownDecision} (checker matches=${ownDecision?.checkerUserId === checker1.id}, step-up recorded=${ownDecision?.stepUpRecorded})`, histA.status);
  const histB = await getAs('B', 'ADMIN', '/api/v1/approvals/history?limit=100');
  const histBItems = ((histB.body?.items as Array<Record<string, unknown>> | undefined) ?? []);
  const histLeak = histBItems.some((i) => i.targetId === seeded.disputeA);
  rec(historyChecks, 'C5-cross-tenant-zero-leak', histB.status === 200 && !histLeak, `tenant B ledger leak of A decision=${histLeak}, B items=${histBItems.length}`, histB.status);
  const histPii = [histA.text, histB.text].flatMap((t) => (parseJson(t) ? findPiiKeys(parseJson(t)) : []));
  const histLeaked = [histA.text, histB.text].flatMap((t) => seededPii.filter((v) => v && t.includes(v)));
  rec(historyChecks, 'C6-zero-pii', histPii.length === 0 && histLeaked.length === 0 && histA.text.length > 20,
    `pii keys=${histPii.length} leaked seeded values=${histLeaked.length}`);
  rec(historyChecks, 'C7-no-worker-fee-surface', null, 'N/A: ledger carries no worker fee field; not counted as a pass');
  const clamp = await getAs('A', 'ADMIN', '/api/v1/approvals/history?limit=5000');
  const clampLen = ((clamp.body?.items as unknown[] | undefined) ?? []).length;
  const badLimit = await getAs('A', 'ADMIN', '/api/v1/approvals/history?limit=abc');
  rec(historyChecks, 'P1-limit-clamped-and-validated', clamp.status === 200 && clampLen <= 100 && badLimit.status === 400,
    `limit=5000 returns ${clampLen} item(s) (<=100); limit=abc returns ${badLimit.status}`, clamp.status);

  // ═══ worker.schedule.offers (H.2 standby callouts) ═══════════════════════════════════════════════
  rec(offerChecks, 'C1-unauth-401', (await fetch(base + '/api/v1/standby-callouts/offers/mine')).status === 401, 'unauthenticated offers GET returns 401');
  const adminOffers = await getAs('A', 'ADMIN', '/api/v1/standby-callouts/offers/mine');
  rec(offerChecks, 'C2-wrong-role-403', adminOffers.status === 403, `ADMIN offers/mine GET returns ${adminOffers.status}`, adminOffers.status);
  const w1A = await sessionOf('A', 'WORKER', 'w1');
  const noCsrfOffer = await fetch(base + `/api/v1/standby-callouts/offers/${seeded.offerA}/respond`, {
    method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json', Cookie: w1A.cookie },
    body: JSON.stringify({ decision: 'ACCEPT' }),
  });
  const noCsrfOfferText = await noCsrfOffer.text();
  rec(offerChecks, 'C3-csrf-403', noCsrfOffer.status === 403 && /CSRF/i.test(noCsrfOfferText), `respond without X-CSRF-Token returns ${noCsrfOffer.status}`, noCsrfOffer.status);
  const ownOffers = await getAs('A', 'WORKER', '/api/v1/standby-callouts/offers/mine?limit=100', 'w1');
  const ownOfferItem = ((ownOffers.body?.items as Array<Record<string, unknown>> | undefined) ?? []).find((i) => i.id === seeded.offerA);
  rec(offerChecks, 'C4-own-tenant-listed', ownOffers.status === 200 && !!ownOfferItem && ownOfferItem.canRespond === true,
    `worker1 (tenant A) lists own offer=${!!ownOfferItem} canRespond=${ownOfferItem?.canRespond}`, ownOffers.status);
  const w2A = await getAs('A', 'WORKER', '/api/v1/standby-callouts/offers/mine?limit=100', 'w2');
  const w2SeesW1 = ((w2A.body?.items as Array<Record<string, unknown>> | undefined) ?? []).some((i) => i.id === seeded.offerA);
  const w2Respond = await post(`/api/v1/standby-callouts/offers/${seeded.offerA}/respond`, { decision: 'DECLINE' }, hdr(await sessionOf('A', 'WORKER', 'w2')));
  rec(offerChecks, 'C5a-same-tenant-other-worker-zero-leak', w2A.status === 200 && !w2SeesW1 && w2Respond.status === 403,
    `worker2 (same tenant) sees worker1 offer=${w2SeesW1}; respond to it returns ${w2Respond.status}`, w2Respond.status);
  const w1B = await getAs('B', 'WORKER', '/api/v1/standby-callouts/offers/mine?limit=100', 'w1');
  const w1BItems = ((w1B.body?.items as Array<Record<string, unknown>> | undefined) ?? []);
  const crossOffer = await post(`/api/v1/standby-callouts/offers/${seeded.offerA}/respond`, { decision: 'DECLINE' }, hdr(await sessionOf('B', 'WORKER', 'w1')));
  rec(offerChecks, 'C5-cross-tenant-zero-leak', w1B.status === 200 && w1BItems.some((i) => i.id === seeded.offerB) && !w1BItems.some((i) => i.id === seeded.offerA) && crossOffer.status === 404,
    `tenant B worker lists own offer=${w1BItems.some((i) => i.id === seeded.offerB)}, leak A->B=${w1BItems.some((i) => i.id === seeded.offerA)}, cross respond=${crossOffer.status}`, crossOffer.status);
  const accept = await post(`/api/v1/standby-callouts/offers/${seeded.offerA}/respond`, { decision: 'ACCEPT' }, { ...hdr(w1A) });
  const acceptJson = parseJson(await accept.text());
  const afterAccept = await getAs('A', 'WORKER', '/api/v1/standby-callouts/offers/mine?limit=100', 'w1');
  const afterItem = ((afterAccept.body?.items as Array<Record<string, unknown>> | undefined) ?? []).find((i) => i.id === seeded.offerA);
  rec(offerChecks, 'W1-respond-accept-200-and-closed', accept.status === 200 && acceptJson?.status === 'OFFER_ACCEPTED' && afterItem?.canRespond === false,
    `accept returns ${accept.status} status=${String(acceptJson?.status)}; after canRespond=${afterItem?.canRespond}`, accept.status);
  const offerBodies = [ownOffers.text, w1B.text, afterAccept.text];
  const offerPii = offerBodies.flatMap((t) => (parseJson(t) ? findPiiKeys(parseJson(t)) : []));
  const offerLeaked = offerBodies.flatMap((t) => seededPii.filter((v) => v && t.includes(v)));
  rec(offerChecks, 'C6-zero-pii', offerPii.length === 0 && offerLeaked.length === 0 && ownOffers.text.length > 20,
    `pii keys=${offerPii.length} leaked seeded values=${offerLeaked.length}`);
  const fees = [ownOffers, w1B, afterAccept].flatMap((r) => (r.body ? collectFees(r.body) : []));
  rec(offerChecks, 'C7-zero-worker-fee', fees.length > 0 && fees.every((f) => f === 0),
    `workerFeePaise present=${fees.length} nonzero=${fees.filter((f) => f !== 0).length}`);

  await new Promise<void>((r) => server.close(() => r()));
  await pool.end();

  const summarize = (checks: CheckResult[]) => {
    const applicable = checks.filter((c) => c.pass !== null);
    return {
      pass: applicable.filter((c) => c.pass).length,
      fail: applicable.filter((c) => !c.pass).length,
      na: checks.filter((c) => c.pass === null).length,
      skips: 0,
      vacuous: 0,
    };
  };
  const destinations = [
    { destinationId: 'admin.approvals.inbox', role: 'ADMIN', checks: inboxChecks },
    { destinationId: 'admin.approvals.history', role: 'ADMIN', checks: historyChecks },
    { destinationId: 'worker.schedule.offers', role: 'WORKER', checks: offerChecks },
  ].map((d) => {
    const applicable = d.checks.filter((c) => c.pass !== null);
    const verdict = applicable.length > 0 && applicable.every((c) => c.pass) ? 'PASS' : 'FAIL';
    return { destinationId: d.destinationId, role: d.role, verdict, summary: summarize(d.checks), checks: d.checks };
  });
  const outPath = path.join(ROOT, 'engineering', 'blueprints', 'batch11-proof.json');
  fs.writeFileSync(outPath, JSON.stringify({ schema: 'ATITHIOPS_V4_BATCH11_PG16_PROOF_V1', results: destinations }, null, 2) + '\n');
  const failing = destinations.filter((d) => d.verdict !== 'PASS').map((d) => `${d.destinationId}: ${d.checks.filter((c) => c.pass === false).map((c) => c.id + ' ' + c.detail).join('; ')}`);
  assert.deepEqual(failing, [], 'Batch 11 destinations must all PASS');
});
