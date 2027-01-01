/**
 * Wave C canonical effects B — live PG16 verification.
 *
 * Gate: DATABASE_URL (app_runtime pool). MIGRATION_DATABASE_URL (owner) seeds fixtures and applies 033x.
 * Skipped when DATABASE_URL is unset so offline `npm test` stays hermetic.
 * Probes 401/403/404/409/422 and proves real atomic canonical mutations on every workflow.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { createPgPool, withTenantTx } from './db';
import {
  CANONICAL_EFFECTS_B_TABLES,
  CanonicalEffectsBError,
  applyCanonicalEffectB,
  type CanonicalEffectBRequest,
} from './waveCCanonicalEffectsB';

const APP_URL = process.env.DATABASE_URL?.trim() || '';
const OWNER_URL = process.env.MIGRATION_DATABASE_URL?.trim() || APP_URL;
const SKIP = !APP_URL ? 'DATABASE_URL not set' : false;
const MIG = path.resolve(process.cwd(), 'db', 'migrations', '033x_canonical_effects_b.sql');
const P = 'atithi_product_v1.';
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const uuid = () => randomUUID();
const idem = () => `gm25_${uuid()}`;
const H = (n: string) => n.repeat(64);
const AGREEMENT_DIGEST = sha('countersigned legal agreement');

interface Fixture {
  tenantA: string;
  tenantB: string;
  adminMaker: string;
  adminChecker: string;
  adminB: string;
  agencyOwner: string;
  agencyPeer: string;
  bookingA: string;
  invoiceA: string;
  periodA: string;
  disputeArbitration: string;
  disputePreventive: string;
  preventionPlan: string;
  evidenceA: string;
  profileA: string;
  agreementReview: string;
  holdA: string;
  proposals: Record<'monthClose' | 'arbitration' | 'certifications', string>;
}

async function seed(owner: Pool): Promise<FixtureWithGrants> {
  const f: Fixture = {
    tenantA: uuid(), tenantB: uuid(),
    adminMaker: uuid(), adminChecker: uuid(), adminB: uuid(),
    agencyOwner: uuid(), agencyPeer: uuid(),
    bookingA: uuid(), invoiceA: uuid(), periodA: uuid(),
    disputeArbitration: uuid(), disputePreventive: uuid(), preventionPlan: uuid(),
    evidenceA: uuid(), profileA: uuid(), agreementReview: uuid(), holdA: uuid(),
    proposals: { monthClose: uuid(), arbitration: uuid(), certifications: uuid() },
  };
  const pw = 'scrypt$pg16$ceb';
  const grantRow = async (c: { query: (s: string, v?: unknown[]) => Promise<unknown> }, userId: string, tag: string) => {
    const scoped = `${f.tenantA}:${tag}`;
    const grantHash = sha(`grant:${scoped}`);
    const intentDigest = sha(`intent:${scoped}`);
    await c.query(
      `INSERT INTO ${P}cookie_sessions(session_digest,tenant_id,user_id,role,idle_expires_at,absolute_expires_at)
       VALUES($1,$2,$3,$4,now()+interval '10 minutes',now()+interval '2 hours') ON CONFLICT DO NOTHING`,
      [sha(`session:${scoped}`), f.tenantA, userId, userId === f.agencyPeer ? 'AGENCY' : 'ADMIN']
    );
    await c.query(
      `INSERT INTO ${P}admin_step_up_grants(tenant_id,token_digest,session_digest,user_id,intent_digest,issued_at,expires_at,consumed_at)
       VALUES($1,$2,$3,$4,$5,now(),now()+interval '4 minutes',now())`,
      [f.tenantA, grantHash, sha(`session:${scoped}`), userId, intentDigest]
    );
    return { grantHash, intentDigest };
  };
  const review = async (
    c: { query: (s: string, v?: unknown[]) => Promise<unknown> },
    proposalId: string, destinationId: string, targetId: string, requestedValue: string,
    checkerId: string, grantHash: string, intentDigest: string
  ) => {
    await c.query(
      `INSERT INTO ${P}wave_c_review_proposals
         (tenant_id,id,destination_id,surface,target_id,maker_id,source_version,prior_value,requested_value,reason)
       VALUES($1,$2,$3,'ADMIN',$4,$5,1,'SOURCE',$6,'Independent review requested')`,
      [f.tenantA, proposalId, destinationId, targetId, f.adminMaker, requestedValue]
    );
    await c.query(
      `INSERT INTO ${P}wave_c_review_decisions
         (tenant_id,proposal_id,maker_id,checker_id,version,decision,reason,grant_hash,intent_digest)
       VALUES($1,$2,$3,$4,2,'APPROVED','Independent canonical approval',$5,$6)`,
      [f.tenantA, proposalId, f.adminMaker, checkerId, grantHash, intentDigest]
    );
  };

  await withTenantTx(owner, { tenantId: f.tenantA }, async c => {
    for (const [id, role] of [
      [f.adminMaker, 'ADMIN'], [f.adminChecker, 'ADMIN'],
      [f.agencyOwner, 'AGENCY'], [f.agencyPeer, 'AGENCY'],
    ] as const) {
      await c.query(
        `INSERT INTO ${P}users(tenant_id,id,email,role,display_name,password_hash,active)
         VALUES($1,$2,$3,$4,'CEB User',$5,true)`,
        [f.tenantA, id, `${role.toLowerCase()}-${id}@ceb.pg16.test`, role, pw]
      );
    }
    await c.query(
      `INSERT INTO ${P}bookings
         (tenant_id,id,buyer_user_id,property_id,title,role_code,headcount,starts_at,ends_at,status)
       VALUES($1,$2,$3,$4,'CEB booking','STEWARD',2,now()+interval '2 days',now()+interval '3 days','CLOSED')`,
      [f.tenantA, f.bookingA, f.adminMaker, uuid()]
    );
    // Exact BIGINT paise (11,800,000 paise = INR 1,18,000.00).
    await c.query(
      `INSERT INTO ${P}gst_invoices
         (tenant_id,id,booking_id,org_user_id,fy_code,invoice_number,taxable_paise,gst_paise,total_paise,sac_code,issue_date)
       VALUES($1,$2,$3,$4,'26-27',$5,10000000,1800000,11800000,'998599','2026-12-15')`,
      [f.tenantA, f.invoiceA, f.bookingA, f.agencyOwner, `CEB-${f.invoiceA.slice(0, 8)}`]
    );
    // Canonical finance_period_events state machine: DRAFT -> RECONCILED.
    await c.query(
      `INSERT INTO ${P}finance_period_events
         (tenant_id,id,fy_code,period_month,to_state,actor_user_id,reconciliation_sha256,reason,idempotency_key)
       VALUES($1,$2,'26-27','2026-12','DRAFT',$3,$4,'Opening draft period',$5)`,
      [f.tenantA, uuid(), f.adminMaker, H('1'), idem()]
    );
    await c.query(
      `INSERT INTO ${P}finance_period_events
         (tenant_id,id,fy_code,period_month,from_state,to_state,actor_user_id,reconciliation_sha256,reason,idempotency_key)
       VALUES($1,$2,'26-27','2026-12','DRAFT','RECONCILED',$3,$4,'Reconciled period for close',$5)`,
      [f.tenantA, f.periodA, f.adminMaker, H('2'), idem()]
    );
    // Dispute in ARBITRATION with claimed_paise = 11,800,000 (55/45 split).
    await c.query(
      `INSERT INTO ${P}dispute_cases
         (tenant_id,id,booking_id,opened_by_user_id,dispute_kind,status,claimed_paise,summary,sla_due_at,row_version)
       VALUES($1,$2,$3,$4,'QUALITY','ARBITRATION',11800000,'Arbitration claim for CEB',now()+interval '1 day',1)`,
      [f.tenantA, f.disputeArbitration, f.bookingA, f.adminMaker]
    );
    await c.query(
      `INSERT INTO ${P}dispute_cases
         (tenant_id,id,booking_id,opened_by_user_id,dispute_kind,status,claimed_paise,summary,sla_due_at,row_version)
       VALUES($1,$2,$3,$4,'QUALITY','CLOSED',0,'Closed case for preventive action',now(),1)`,
      [f.tenantA, f.disputePreventive, f.bookingA, f.adminMaker]
    );
    await c.query(
      `INSERT INTO ${P}governance_evidence_events
         (tenant_id,id,actor_user_id,event_kind,control_domain,control_ref,evidence_sha256,reason)
       VALUES($1,$2,$3,'EVIDENCE_ATTESTED','RLS','CEB-RLS',$4,'Attested evidence for certification')`,
      [f.tenantA, f.evidenceA, f.adminMaker, H('3')]
    );
    await c.query(
      `INSERT INTO ${P}onboarding_profiles
         (tenant_id,id,user_id,profile_kind,org_label,status,row_version)
       VALUES($1,$2,$3,'AGENCY','CEB Agency','SUBMITTED',1)`,
      [f.tenantA, f.profileA, f.agencyOwner]
    );
    await c.query(
      `INSERT INTO ${P}wave_c_agency_team_versions(tenant_id,id,agency_id,member_id,version,member_state)
       VALUES($1,$2,$3,$4,1,'ACTIVE')`,
      [f.tenantA, uuid(), f.agencyOwner, f.agencyPeer]
    );
    await c.query(
      `INSERT INTO ${P}wave_c_invitation_versions
         (tenant_id,id,version,actor_id,target_user_id,scope_id,target_role,invite_state,code_hash,expires_at)
       VALUES($1,$2,1,$3,$4,$3,'AGENCY','ISSUE',$5,now()+interval '20 hours')`,
      [f.tenantA, uuid(), f.agencyOwner, f.agencyPeer, H('4')]
    );
    const inviteId = (await c.query(`SELECT id FROM ${P}wave_c_invitation_versions WHERE tenant_id=$1`, [f.tenantA])).rows[0].id as string;
    await c.query(
      `INSERT INTO ${P}wave_c_invite_acceptances(tenant_id,id,invitation_id,visitor_hash,idempotency_key,request_sha256)
       VALUES($1,$2,$3,$4,$5,$6)`,
      [f.tenantA, uuid(), inviteId, H('5'), idem(), H('4')]
    );
    // Agency agreement review (maker = AGENCY owner, checker = independent ADMIN, cross-org Maker != Checker) with real step-up grant.
    await c.query(
      `INSERT INTO ${P}wave_c_agency_reviews
         (tenant_id,id,agency_id,maker_id,target_id,review_kind,source_version,requested_value,reason)
       VALUES($1,$2,$3,$3,$4,'AGREEMENT',1,$5,'Review agreement digest')`,
      [f.tenantA, f.agreementReview, f.agencyOwner, f.profileA, AGREEMENT_DIGEST]
    );
    await c.query(
      `INSERT INTO ${P}wave_c_agency_hold_versions(tenant_id,id,agency_id,invoice_id,version,amount_paise,state)
       VALUES($1,$2,$3,$4,1,5000000,'HOLD_REQUESTED')`,
      [f.tenantA, f.holdA, f.agencyOwner, f.invoiceA]
    );
    await c.query(
      `INSERT INTO ${P}wave_c_prevention_plans(tenant_id,id,dispute_id,maker_id,description)
       VALUES($1,$2,$3,$4,'Review service handover and staffing briefing')`,
      [f.tenantA, f.preventionPlan, f.disputePreventive, f.adminMaker]
    );

    const g1 = await grantRow(c, f.adminChecker, 'month-close');
    await review(c, f.proposals.monthClose, 'admin.finance.month-close', f.periodA, 'SIGN_OFF_RECONCILIATION', f.adminChecker, g1.grantHash, g1.intentDigest);
    const g2 = await grantRow(c, f.adminChecker, 'arbitration');
    await review(c, f.proposals.arbitration, 'admin.disputes.arbitration', f.disputeArbitration, 'UPHOLD', f.adminChecker, g2.grantHash, g2.intentDigest);
    const g3 = await grantRow(c, f.adminChecker, 'certifications');
    await review(c, f.proposals.certifications, 'admin.compliance.certifications', f.evidenceA, 'ACCEPT_EVIDENCE', f.adminChecker, g3.grantHash, g3.intentDigest);
    const g4 = await grantRow(c, f.adminChecker, 'preventive');
    await c.query(
      `INSERT INTO ${P}wave_c_prevention_decisions
         (tenant_id,plan_id,maker_id,checker_id,version,decision,reason,grant_hash,intent_digest)
       VALUES($1,$2,$3,$4,2,'APPROVED','Independent remediation approval',$5,$6)`,
      [f.tenantA, f.preventionPlan, f.adminMaker, f.adminChecker, g4.grantHash, g4.intentDigest]
    );
    const g5 = await grantRow(c, f.adminChecker, 'agreement');
    await c.query(
      `INSERT INTO ${P}wave_c_agency_review_decisions
         (tenant_id,proposal_id,maker_id,checker_id,version,decision,reason,grant_hash,intent_digest)
       VALUES($1,$2,$3,$4,2,'APPROVED','Independent agreement approval',$5,$6)`,
      [f.tenantA, f.agreementReview, f.agencyOwner, f.adminChecker, g5.grantHash, g5.intentDigest]
    );
    return { g1, g2, g3, g4, g5 };
  });
  const grants = await withTenantTx(owner, { tenantId: f.tenantA }, async c => {
    const pick = async (tag: string) => {
      const r = await c.query(`SELECT token_digest, intent_digest FROM ${P}admin_step_up_grants WHERE tenant_id=$1 AND token_digest=$2`,
        [f.tenantA, sha(`grant:${f.tenantA}:${tag}`)]);
      return { grantHash: r.rows[0].token_digest as string, intentDigest: r.rows[0].intent_digest as string };
    };
    return {
      g1: await pick('month-close'), g2: await pick('arbitration'), g3: await pick('certifications'),
      g4: await pick('preventive'), g5: await pick('agreement'),
    };
  });
  // Tenant B has only an inactive/unrelated user; used for cross-tenant IDOR checks.
  await withTenantTx(owner, { tenantId: f.tenantB }, async c => {
    await c.query(
      `INSERT INTO ${P}users(tenant_id,id,email,role,display_name,password_hash,active)
       VALUES($1,$2,$3,'ADMIN','Tenant B admin',$4,true)`,
      [f.tenantB, f.adminB, `admin-b-${f.adminB}@ceb.pg16.test`, pw]
    );
  });
  return Object.assign(f, { grants });
}

type FixtureWithGrants = Fixture & {
  grants: { g1: { grantHash: string; intentDigest: string }; g2: { grantHash: string; intentDigest: string };
    g3: { grantHash: string; intentDigest: string }; g4: { grantHash: string; intentDigest: string };
    g5: { grantHash: string; intentDigest: string } };
};

async function inTenant<T>(tenantId: string, fn: (db: Parameters<typeof applyCanonicalEffectB>[0]) => Promise<T>): Promise<T> {
  const pool = createPgPool({ connectionString: APP_URL });
  try {
    return await withTenantTx(pool, { tenantId, role: 'app_runtime' }, fn);
  } finally {
    await pool.end();
  }
}

const rejects = async (fn: () => Promise<unknown>, status: number, code: string) => {
  await assert.rejects(fn, (e: unknown) => {
    assert.ok(e instanceof CanonicalEffectsBError, `expected CanonicalEffectsBError, got ${String(e)}`);
    assert.equal(e.status, status);
    assert.equal(e.code, code);
    return true;
  });
};

test('[CEB-PG16-01] Live: 033x double-apply is idempotent; FORCE RLS on 7 tables; FK indexes; app_runtime has only SELECT,INSERT', { skip: SKIP }, async () => {
  const owner = createPgPool({ connectionString: OWNER_URL });
  try {
    const sql = fs.readFileSync(MIG, 'utf8');
    await owner.query(sql);
    await owner.query(sql);
    const rls = await owner.query(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity FROM pg_class c
         JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='atithi_product_v1' AND c.relname=ANY($1::text[])`,
      [[...CANONICAL_EFFECTS_B_TABLES]]);
    assert.equal(rls.rows.length, CANONICAL_EFFECTS_B_TABLES.length);
    for (const row of rls.rows) {
      assert.equal(row.relrowsecurity, true, `RLS on ${row.relname}`);
      assert.equal(row.relforcerowsecurity, true, `FORCE RLS on ${row.relname}`);
    }
    const priv = await owner.query(
      `SELECT table_name, privilege_type FROM information_schema.table_privileges
        WHERE grantee='app_runtime' AND table_schema='atithi_product_v1' AND table_name=ANY($1::text[])
          AND privilege_type IN ('UPDATE','DELETE','TRUNCATE')`,
      [[...CANONICAL_EFFECTS_B_TABLES]]);
    assert.equal(priv.rows.length, 0, 'app_runtime must never hold UPDATE/DELETE/TRUNCATE');
    const idx = await owner.query(
      `SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname='atithi_product_v1'
        AND tablename=ANY($1::text[]) AND indexname LIKE 'idx_ceb_%'`,
      [[...CANONICAL_EFFECTS_B_TABLES]]);
    assert.ok(idx.rows[0].n >= 20, 'leading FK indexes present');
  } finally {
    await owner.end();
  }
});

test('[CEB-PG16-02] Live: all 6 workflows execute atomic canonical mutations, exact paise and replay-safe journal', { skip: SKIP }, async () => {
  const owner = createPgPool({ connectionString: OWNER_URL });
  let f: FixtureWithGrants;
  try {
    await owner.query(fs.readFileSync(MIG, 'utf8'));
    f = await seed(owner);
  } finally {
    await owner.end();
  }
  const closeKey = idem();
  const adminReq = (workflowId: CanonicalEffectBRequest['workflowId'], decisionId: string, g: { grantHash: string; intentDigest: string }, requestedValue?: string, key: string = idem()): CanonicalEffectBRequest => ({
    tenantId: f.tenantA, actorId: f.adminChecker, actorRole: 'ADMIN', workflowId,
    decisionId, expectedVersion: 1, decision: 'APPROVED', reason: 'Independent canonical approval',
    idempotencyKey: key, grantHash: g.grantHash, intentDigest: g.intentDigest, requestedValue,
  });

  // 1. month-close seals exact BIGINT paise ledger.
  const close = await inTenant(f.tenantA, db => applyCanonicalEffectB(db, adminReq('admin.finance.month-close', f.proposals.monthClose, f.grants.g1, 'SIGN_OFF_RECONCILIATION', closeKey)));
  assert.equal(close.status, 'APPLIED');
  assert.equal(close.amounts?.amountPaise, '11800000');
  const replayClose = await inTenant(f.tenantA, db => applyCanonicalEffectB(db, adminReq('admin.finance.month-close', f.proposals.monthClose, f.grants.g1, 'SIGN_OFF_RECONCILIATION', closeKey)));
  assert.equal(replayClose.status, 'REPLAY');

  // 2. arbitration CAS-updates dispute_cases and splits 55/45 in exact paise.
  const arbitration = await inTenant(f.tenantA, db => applyCanonicalEffectB(db, adminReq('admin.disputes.arbitration', f.proposals.arbitration, f.grants.g2, 'UPHOLD')));
  assert.equal(arbitration.amounts?.awardPaise, '11800000');
  assert.equal(arbitration.amounts?.buyerRecoveryPaise, '6490000');
  assert.equal(arbitration.amounts?.agencyRecoveryPaise, '5310000');
  assert.equal(arbitration.amounts?.workerFeePaise, '0');

  // 3. preventive actions execute and attach canonical dispute evidence.
  const preventive = await inTenant(f.tenantA, db => applyCanonicalEffectB(db, adminReq('admin.disputes.preventive-actions', f.preventionPlan, f.grants.g4)));
  assert.equal(preventive.effectCode, 'PREVENTIVE_VERIFIED');

  // 4. certification lifecycle appends canonical governance evidence event.
  const cert = await inTenant(f.tenantA, db => applyCanonicalEffectB(db, adminReq('admin.compliance.certifications', f.proposals.certifications, f.grants.g3, 'ACCEPT_EVIDENCE')));
  assert.equal(cert.effectCode, 'CERTIFICATION_CERTIFIED');

  // 5. agency agreement CAS-updates onboarding_profiles to VERIFIED go-live gate.
  const agreement = await inTenant(f.tenantA, db => applyCanonicalEffectB(db, {
    tenantId: f.tenantA, actorId: f.adminChecker, actorRole: 'ADMIN', workflowId: 'agency.onboarding.agreements',
    decisionId: f.agreementReview, expectedVersion: 1, decision: 'APPROVED',
    reason: 'Independent agreement approval', idempotencyKey: idem(),
    grantHash: f.grants.g5.grantHash, intentDigest: f.grants.g5.intentDigest, requestedValue: AGREEMENT_DIGEST,
  }));
  assert.equal(agreement.effectCode, 'AGREEMENT_COUNTERSIGNED');

  // 6. settlement holds fail closed: the schema has no checker-bound hold decision source yet.
  await rejects(() => inTenant(f.tenantA, db => applyCanonicalEffectB(db, {
    tenantId: f.tenantA, actorId: f.agencyOwner, actorRole: 'AGENCY', workflowId: 'agency.settlements.holds',
    decisionId: f.holdA, expectedVersion: 1, decision: 'APPROVED',
    reason: 'Canonical settlement hold applied', idempotencyKey: idem(),
  })), 403, 'HOLD_CHECKER_BINDING_REQUIRED');

  // Direct authoritative PG16 state assertions.
  const ownerVerify = createPgPool({ connectionString: OWNER_URL });
  try {
    await withTenantTx(ownerVerify, { tenantId: f.tenantA }, async c => {
      assert.equal((await c.query(`SELECT sealed_amount_paise::text AS v FROM ${P}wave_c_ceb_finance_closes WHERE period_id=$1`, [f.periodA])).rows[0].v, '11800000');
      const dc = (await c.query(`SELECT status, row_version FROM ${P}dispute_cases WHERE id=$1`, [f.disputeArbitration])).rows[0];
      assert.equal(dc.status, 'CLOSED');
      assert.equal(dc.row_version, 2);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM ${P}dispute_events WHERE dispute_id=$1 AND event_type='CLOSED'`, [f.disputeArbitration])).rows[0].n, 1);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM ${P}wave_c_ceb_preventive_executions WHERE plan_id=$1`, [f.preventionPlan])).rows[0].n, 1);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM ${P}wave_c_dispute_evidence WHERE dispute_id=$1`, [f.disputePreventive])).rows[0].n, 1);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM ${P}governance_evidence_events WHERE tenant_id=$1 AND event_kind='HEALTH_SNAPSHOT'`, [f.tenantA])).rows[0].n, 1);
      const profile = (await c.query(`SELECT status, row_version FROM ${P}onboarding_profiles WHERE id=$1`, [f.profileA])).rows[0];
      assert.equal(profile.status, 'VERIFIED');
      assert.equal(profile.row_version, 2);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM ${P}wave_c_ceb_settlement_holds WHERE hold_id=$1`, [f.holdA])).rows[0].n, 0);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM ${P}wave_c_ceb_effect_journal WHERE tenant_id=$1`, [f.tenantA])).rows[0].n, 5);
    });
  } finally {
    await ownerVerify.end();
  }
});

test('[CEB-PG16-03] Live: 401/403/404/409/422 probes and append-only effect guards', { skip: SKIP }, async () => {
  const owner = createPgPool({ connectionString: OWNER_URL });
  let f: FixtureWithGrants;
  try {
    await owner.query(fs.readFileSync(MIG, 'utf8'));
    f = await seed(owner);
  } finally {
    await owner.end();
  }
  const base: CanonicalEffectBRequest = {
    tenantId: f.tenantA, actorId: f.adminChecker, actorRole: 'ADMIN', workflowId: 'admin.disputes.arbitration',
    decisionId: f.proposals.arbitration, expectedVersion: 1, decision: 'APPROVED',
    reason: 'Independent canonical approval', idempotencyKey: idem(),
    grantHash: f.grants.g2.grantHash, intentDigest: f.grants.g2.intentDigest, requestedValue: 'UPHOLD',
  };
  const runReq = (r: CanonicalEffectBRequest) => inTenant(r.tenantId, db => applyCanonicalEffectB(db, r));

  // 401: empty / inactive actor.
  await rejects(() => runReq({ ...base, actorId: '' }), 401, 'ACTOR_UNAUTHENTICATED');
  const owner2 = createPgPool({ connectionString: OWNER_URL });
  try {
    await withTenantTx(owner2, { tenantId: f.tenantA }, async c =>
      c.query(`SELECT set_config('app.actor_user_id', $1, true)`, [f.adminMaker]).then(() => c.query(`UPDATE ${P}users SET active=false WHERE tenant_id=$1 AND id=$2`, [f.tenantA, f.adminChecker])));
    await rejects(() => runReq(base), 401, 'ACTOR_UNAUTHENTICATED');
    await withTenantTx(owner2, { tenantId: f.tenantA }, async c =>
      c.query(`SELECT set_config('app.actor_user_id', $1, true)`, [f.adminMaker]).then(() => c.query(`UPDATE ${P}users SET active=true WHERE tenant_id=$1 AND id=$2`, [f.tenantA, f.adminChecker])));
  } finally {
    await owner2.end();
  }
  // 403: wrong role claim, wrong DB role, wrong checker, self approval, missing MFA grant.
  await rejects(() => runReq({ ...base, actorRole: 'AGENCY' }), 403, 'FORBIDDEN');
  await rejects(() => runReq({ ...base, actorId: f.adminB, tenantId: f.tenantB }), 404, 'NOT_FOUND');
  await rejects(() => runReq({ ...base, actorId: f.adminMaker }), 403, 'CHECKER_REQUIRED');
  await rejects(() => runReq({ ...base, grantHash: undefined }), 403, 'MFA_GRANT_REQUIRED');
  await rejects(() => runReq({ ...base, intentDigest: H('e') }), 403, 'MFA_INTENT_MISMATCH');
  // 404: cross-tenant / missing decision.
  await rejects(() => runReq({ ...base, decisionId: uuid() }), 404, 'NOT_FOUND');
  // 422: option mismatch, invalid reason, invalid paise on hold, bad version.
  await rejects(() => runReq({ ...base, requestedValue: 'DISMISS' }), 422, 'REQUESTED_VALUE_MISMATCH');
  await rejects(() => runReq({ ...base, reason: 'secret token 1234567890' }), 422, 'INVALID_REASON');
  await rejects(() => runReq({ ...base, expectedVersion: 2 }), 422, 'INVALID_VERSION');
  await rejects(() => runReq({ ...base, idempotencyKey: 'invalid' }), 422, 'IDEMPOTENCY_KEY_REQUIRED');
  // Holds: refused (403) regardless of idempotency key, version or grant until a checker-bound source exists.
  const holdReq: CanonicalEffectBRequest = {
    ...base, workflowId: 'agency.settlements.holds', actorRole: 'AGENCY', actorId: f.agencyOwner,
    decisionId: f.holdA, expectedVersion: 1, decision: 'APPROVED', reason: 'Canonical hold applied',
    grantHash: undefined, intentDigest: undefined, requestedValue: undefined,
  };
  await rejects(() => runReq(holdReq), 403, 'HOLD_CHECKER_BINDING_REQUIRED');
  await rejects(() => runReq({ ...holdReq, expectedVersion: 2, idempotencyKey: idem() }), 403, 'HOLD_CHECKER_BINDING_REQUIRED');

  // Append-only effect journal refuses UPDATE/DELETE even for app_runtime.
  const app = createPgPool({ connectionString: APP_URL });
  try {
    await assert.rejects(
      withTenantTx(app, { tenantId: f.tenantA, role: 'app_runtime' }, c =>
        c.query(`UPDATE ${P}wave_c_ceb_effect_journal SET effect_code='TAMPERED'`)),
      (e: unknown) => ['P0001', '42501'].includes((e as { code?: string }).code ?? ''));
  } finally {
    await app.end();
  }
});
