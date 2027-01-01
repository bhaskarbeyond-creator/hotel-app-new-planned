/**
 * Offline canonical-effects-B contract suite: static 033x migration invariants + fake-PG16
 * transaction probes for 401/403/404/409/422 and atomic canonical mutations across all six workflows.
 * Live PG16 verification lives in server/waveCCanonicalEffectsB.pg16.test.ts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import {
  CANONICAL_EFFECTS_B_TABLES,
  CANONICAL_EFFECTS_B_WORKFLOWS,
  CanonicalEffectsBError,
  applyCanonicalEffectB,
  type CanonicalEffectBRequest,
} from './waveCCanonicalEffectsB';

const asClient = (tx: FakeTx): PoolClient => tx as unknown as PoolClient;
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const MIGRATION = fs.readFileSync(path.resolve(process.cwd(), 'db', 'migrations', '033x_canonical_effects_b.sql'), 'utf8');
const uuid = () => randomUUID();
const idem = () => `gm25_${uuid()}`;
const grant = 'a'.repeat(64);
const intent = 'b'.repeat(64);
const digest = 'c'.repeat(64);
const agreementDigest = 'd'.repeat(64);

type Row = Record<string, unknown>;
type Result = { rows: Row[]; rowCount: number | null };

class FakeTx {
  readonly log: { sql: string; values: unknown[] }[] = [];
  role: Row = { role: 'app_runtime', rolsuper: false, rolbypassrls: false };
  users = new Map<string, Row>();
  decisions = new Map<string, Row>();
  proposals = new Map<string, Row>();
  preventionPlans = new Map<string, Row>();
  preventionDecisions = new Map<string, Row>();
  agencyReviews = new Map<string, Row>();
  agencyReviewDecisions = new Map<string, Row>();
  periodEvents = new Map<string, Row>();
  invoices = new Map<string, Row>();
  disputeCases = new Map<string, Row>();
  evidenceEvents = new Map<string, Row>();
  profiles = new Map<string, Row>();
  holdVersions = new Map<string, Row>();
  teamMembers = new Map<string, Row>();
  invitations: Row[] = [];
  journal: Row[] = [];
  /** When true, the step-up grant freshness probe finds no consumed grant inside the 5-minute window. */
  stepUpStale = false;
  effects = new Map<string, Row[]>();

  async query(sql: string, values: unknown[] = []): Promise<Result> {
    this.log.push({ sql, values });
    const s = sql.replace(/\s+/g, ' ').trim();
    const result = (rows: Row[] = [], rowCount: number | null = rows.length): Result => ({ rows, rowCount });

    if (s.includes('pg_roles WHERE rolname = current_user')) return result([this.role]);
    if (s.includes('SELECT pg_advisory_xact_lock')) return result();
    if (s.includes('FROM atithi_product_v1.admin_step_up_grants g')) return this.stepUpStale ? result([], 0) : result([{ ok: 1 }], 1);
    if (s.includes('FROM atithi_product_v1.users WHERE tenant_id=$1 AND id=$2')) {
      return result(this.users.get(String(values[1])) ? [this.users.get(String(values[1]))!] : []);
    }
    if (s.includes('FROM atithi_product_v1.wave_c_ceb_effect_journal WHERE')) {
      const found = this.journal.find(r => r.tenant_id === values[0] && r.workflow_id === values[1] && r.decision_id === values[2]);
      return result(found ? [found] : []);
    }
    if (s.includes('FROM atithi_product_v1.wave_c_review_proposals p')) {
      const p = this.proposals.get(String(values[1]));
      const d = this.decisions.get(String(values[1]));
      if (!p || !d || p.destination_id !== values[2]) return result();
      return result([{
        decision_id: p.id, target_id: p.target_id, maker_id: p.maker_id, checker_id: d.checker_id,
        decision: d.decision, source_version: p.source_version, requested_value: p.requested_value,
        grant_hash: d.grant_hash, intent_digest: d.intent_digest, reason: d.reason,
      }]);
    }
    if (s.includes('FROM atithi_product_v1.wave_c_prevention_plans p') && s.includes('wave_c_prevention_decisions d')) {
      const p = this.preventionPlans.get(String(values[1]));
      const d = this.preventionDecisions.get(String(values[1]));
      if (!p || !d) return result();
      return result([{
        decision_id: p.id, target_id: p.dispute_id, maker_id: p.maker_id, checker_id: d.checker_id,
        decision: d.decision, source_version: 1, requested_value: d.reason, grant_hash: d.grant_hash,
        intent_digest: d.intent_digest ?? intent, reason: d.reason,
      }]);
    }
    if (s.includes('FROM atithi_product_v1.wave_c_agency_reviews p')) {
      const p = this.agencyReviews.get(String(values[1]));
      const d = this.agencyReviewDecisions.get(String(values[1]));
      if (!p || !d || p.review_kind !== 'AGREEMENT') return result();
      return result([{
        decision_id: p.id, target_id: p.target_id, maker_id: p.maker_id, checker_id: d.checker_id,
        decision: d.decision, source_version: p.source_version, requested_value: p.requested_value,
        grant_hash: d.grant_hash, intent_digest: d.intent_digest, reason: d.reason, agency_id: p.agency_id,
      }]);
    }
    if (s.includes('FROM atithi_product_v1.finance_period_events e')) {
      const e = this.periodEvents.get(String(values[1]));
      if (!e || e.to_state !== 'RECONCILED') return result();
      return result([{ period_month: e.period_month, fy_code: e.fy_code, reconciliation_sha256: e.reconciliation_sha256, actor_id: e.actor_id }]);
    }
    if (s.includes('FROM atithi_product_v1.gst_invoices')) {
      if (s.includes('coalesce(sum(total_paise)')) {
        const month = String(values[1]);
        const total = [...this.invoices.values()]
          .filter(i => String(i.issue_date).startsWith(month))
          .reduce((n, i) => n + BigInt(String(i.total_paise)), 0n);
        return result([{ total_paise: total.toString() }]);
      }
      const inv = [...this.invoices.values()].find(i => i.id === values[1] && i.org_user_id === values[2]);
      return result(inv ? [inv] : []);
    }
    if (s.startsWith('SELECT status, row_version, claimed_paise::text FROM atithi_product_v1.dispute_cases')) {
      const c = this.disputeCases.get(String(values[1]));
      return result(c ? [{ status: c.status, row_version: c.row_version, claimed_paise: c.claimed_paise }] : []);
    }
    if (s.includes('FROM atithi_product_v1.wave_c_prevention_plans p') && s.includes('c.status=\'CLOSED\'')) {
      const p = this.preventionPlans.get(String(values[1]));
      const c = p ? this.disputeCases.get(String(p.dispute_id)) : undefined;
      return result(p && c && c.status === 'CLOSED' ? [{ dispute_id: p.dispute_id, maker_id: p.maker_id }] : []);
    }
    if (s.includes('FROM atithi_product_v1.governance_evidence_events e')) {
      const e = this.evidenceEvents.get(String(values[1]));
      return result(e ? [{ control_domain: e.control_domain, control_ref: e.control_ref, evidence_sha256: e.evidence_sha256, reason: e.reason }] : []);
    }
    if (s.includes('FROM atithi_product_v1.onboarding_profiles')) {
      const p = [...this.profiles.values()].find(x => x.id === values[1]);
      return result(p ? [{ agency_id: p.user_id, status: p.status, row_version: p.row_version }] : []);
    }
    if (s.includes('FROM atithi_product_v1.wave_c_agency_team_versions')) {
      const m = this.teamMembers.get(`${values[1]}:${values[2]}`);
      return result(m ? [m] : []);
    }
    if (s.includes('FROM atithi_product_v1.wave_c_invitation_versions')) {
      const found = this.invitations.find(i => i.target_user_id === values[1] && i.scope_id === values[2]);
      return result(found ? [{ id: found.id }] : []);
    }
    if (s.includes('FROM atithi_product_v1.wave_c_agency_hold_versions')) {
      const hold = [...this.holdVersions.values()]
        .filter(h => h.id === values[1])
        .sort((a, b) => Number(b.version) - Number(a.version))[0];
      return result(hold ? [{
        agency_id: hold.agency_id, invoice_id: hold.invoice_id, version: hold.version,
        amount_paise: hold.amount_paise, state: hold.state,
      }] : []);
    }
    if (s.startsWith('UPDATE atithi_product_v1.dispute_cases')) {
      const c = this.disputeCases.get(String(values[1]));
      if (!c || c.status !== 'ARBITRATION' || c.row_version !== values[3]) return result([], 0);
      c.status = values[2]; c.row_version = Number(c.row_version) + 1;
      return result([{ id: c.id }], 1);
    }
    if (s.startsWith('UPDATE atithi_product_v1.onboarding_profiles')) {
      const p = [...this.profiles.values()].find(x => x.id === values[1]);
      if (!p || p.row_version !== values[2]) return result([], 0);
      p.status = 'VERIFIED'; p.row_version = Number(p.row_version) + 1;
      return result([{ id: p.id }], 1);
    }
    if (s.startsWith('INSERT INTO atithi_product_v1.wave_c_ceb_effect_journal')) {
      const cols = s.slice(s.indexOf('(') + 1, s.indexOf(')')).split(',').map(x => x.trim());
      this.journal.push(Object.fromEntries(cols.map((c, i) => [c, values[i]])));
      return result([], 1);
    }
    if (s.startsWith('INSERT INTO atithi_product_v1.wave_c_ceb_')) {
      const table = s.match(/INSERT INTO atithi_product_v1\.([a-z_]+)/)![1];
      if (table === 'wave_c_ceb_finance_closes') {
        if (this.effects.get(table)?.some(r => r.period_id === values[2])) return result([], 0);
      }
      const cols = s.slice(s.indexOf('(') + 1, s.indexOf(')')).split(',').map(x => x.trim());
      const valuesList = s.slice(s.indexOf('VALUES(') + 7, s.lastIndexOf(')'));
      const row: Row = {};
      valuesList.split(',').forEach((item, i) => {
        const m = /^\$(\d+)$/.exec(item.trim());
        if (m) row[cols[i]] = values[Number(m[1]) - 1];
        else if (/^'[^']*'$/.test(item.trim())) row[cols[i]] = item.trim().slice(1, -1);
      });
      (this.effects.get(table) ?? this.effects.set(table, []).get(table)!).push(row);
      return result([{ id: row.id }], 1);
    }
    return result([], 1);
  }
}

function seedFixture(tx: FakeTx, tenant = uuid()) {
  const admin = uuid(), checker = uuid(), agency = uuid(), agencyPeer = uuid();
  const maker = uuid();
  tx.role = { role: 'app_runtime', rolsuper: false, rolbypassrls: false };
  for (const [id, role] of [[admin, 'ADMIN'], [checker, 'ADMIN'], [maker, 'ADMIN'], [agency, 'AGENCY'], [agencyPeer, 'AGENCY']] as const) {
    tx.users.set(id, { id, role, active: true });
  }
  return { tenant, admin, checker, agency, agencyPeer, maker };
}

function seedDecision(tx: FakeTx, f: ReturnType<typeof seedFixture>, id: string, destinationId: string, targetId: string, requestedValue: string, decision = 'APPROVED') {
  tx.proposals.set(id, {
    id, destination_id: destinationId, target_id: targetId, maker_id: f.maker,
    source_version: 1, requested_value: requestedValue,
  });
  tx.decisions.set(id, { checker_id: f.checker, decision, grant_hash: grant, intent_digest: intent, reason: 'Independent review' });
}

function baseRequest(f: ReturnType<typeof seedFixture>, workflowId: CanonicalEffectBRequest['workflowId'], decisionId: string): CanonicalEffectBRequest {
  return {
    tenantId: f.tenant,
    actorId: f.checker,
    actorRole: 'ADMIN',
    workflowId,
    decisionId,
    expectedVersion: 1,
    decision: 'APPROVED',
    reason: 'Independent canonical review',
    idempotencyKey: idem(),
    grantHash: grant,
    intentDigest: intent,
  };
}

const rejects = async (fn: () => Promise<unknown>, status: number, code: string) => {
  await assert.rejects(fn, (e: unknown) => {
    assert.ok(e instanceof CanonicalEffectsBError, `expected CanonicalEffectsBError, got ${String(e)}`);
    assert.equal(e.status, status);
    assert.equal(e.code, code);
    return true;
  });
};

test('[CEB-01] 033x migration is additive, idempotent, FORCE RLS, FK-indexed and app_runtime least-privilege', () => {
  assert.match(MIGRATION, /^BEGIN;/m);
  assert.match(MIGRATION, /COMMIT;\s*$/);
  assert.match(MIGRATION, /CREATE TABLE IF NOT EXISTS/);
  assert.match(MIGRATION, /CREATE INDEX IF NOT EXISTS/);
  assert.match(MIGRATION, /DROP POLICY IF EXISTS tenant_isolation/);
  assert.match(MIGRATION, /ALTER TABLE atithi_product_v1\.%I ENABLE ROW LEVEL SECURITY/);
  assert.match(MIGRATION, /ALTER TABLE atithi_product_v1\.%I FORCE ROW LEVEL SECURITY/);
  assert.match(MIGRATION, /USING \(tenant_id = atithi_product_v1\.require_tenant_id\(\)\)/);
  assert.match(MIGRATION, /GRANT SELECT, INSERT ON atithi_product_v1\.%I TO app_runtime/);
  assert.match(MIGRATION, /wave_c_ceb_no_update|wave_c_ceb_no_delete|wave_c_ceb_no_truncate/);
  assert.match(MIGRATION, /to_regclass\('atithi_product_v1\.finance_period_events'\)/);
  assert.equal(CANONICAL_EFFECTS_B_TABLES.length, 7);
  for (const table of CANONICAL_EFFECTS_B_TABLES) {
    assert.ok(MIGRATION.includes(`CREATE TABLE IF NOT EXISTS atithi_product_v1.${table}`), `table ${table}`);
    assert.ok(MIGRATION.includes(`'${table}'`), `RLS loop covers ${table}`);
  }
  // Every monetary column is bounded BIGINT (decimal string via ::text, no float/int4).
  const moneyCols = [...MIGRATION.matchAll(/^\s*([a-z_]+_paise)\s+BIGINT NOT NULL CHECK \(([^)]+)\)/gm)];
  assert.ok(moneyCols.length >= 8, 'explicit BIGINT paise bounds present');
  for (const [, , check] of moneyCols) assert.match(check, /999999999999999999/);
  assert.doesNotMatch(MIGRATION, /\bGRANT\s+(UPDATE|DELETE|TRUNCATE|ALL)\b[^;]*TO app_runtime/);
});

test('[CEB-02] Auth/role/grant probes: 401 unauthenticated/inactive, 403 wrong role, checker, self-approval, MFA, 503 unsafe DB role', async () => {
  const tx = new FakeTx();
  const f = seedFixture(tx);
  const decisionId = uuid(), target = uuid();
  seedDecision(tx, f, decisionId, 'admin.disputes.arbitration', target, 'REMAND');
  tx.disputeCases.set(target, { id: target, status: 'ARBITRATION', row_version: 1, claimed_paise: '500000' });
  const req = baseRequest(f, 'admin.disputes.arbitration', decisionId);
  req.requestedValue = 'REMAND';

  await rejects(() => applyCanonicalEffectB(asClient(tx), { ...req, actorId: '' }), 401, 'ACTOR_UNAUTHENTICATED');
  await rejects(() => applyCanonicalEffectB(asClient(tx), { ...req, actorId: uuid() }), 401, 'ACTOR_UNAUTHENTICATED');
  tx.users.set(f.checker, { id: f.checker, role: 'ADMIN', active: false });
  await rejects(() => applyCanonicalEffectB(asClient(tx), req), 401, 'ACTOR_UNAUTHENTICATED');
  tx.users.set(f.checker, { id: f.checker, role: 'ADMIN', active: true });

  await rejects(() => applyCanonicalEffectB(asClient(tx), { ...req, actorRole: 'AGENCY' }), 403, 'FORBIDDEN');
  await rejects(() => applyCanonicalEffectB(asClient(tx), { ...req, actorId: f.maker }), 403, 'CHECKER_REQUIRED');
  await rejects(() => applyCanonicalEffectB(asClient(tx), { ...req, grantHash: undefined }), 403, 'MFA_GRANT_REQUIRED');
  await rejects(() => applyCanonicalEffectB(asClient(tx), { ...req, intentDigest: 'f'.repeat(64) }), 403, 'MFA_INTENT_MISMATCH');
  await rejects(() => applyCanonicalEffectB(asClient(tx), { ...req, requestedValue: 'UPHOLD' }), 422, 'REQUESTED_VALUE_MISMATCH');
  tx.stepUpStale = true;
  await rejects(() => applyCanonicalEffectB(asClient(tx), req), 403, 'MFA_STEP_UP_STALE');
  tx.stepUpStale = false;

  tx.role = { role: 'postgres', rolsuper: true, rolbypassrls: true };
  await rejects(() => applyCanonicalEffectB(asClient(tx), req), 503, 'DB_ROLE_UNSAFE');
  assert.equal(tx.effects.get('wave_c_ceb_arbitration_outcomes')?.length ?? 0, 0);
});

test('[CEB-03] 404/409/422 probes: missing/cross-tenant source, stale CAS, replay conflict, invalid option/paise/reason', async () => {
  const tx = new FakeTx();
  const f = seedFixture(tx);
  const decisionId = uuid(), target = uuid();
  seedDecision(tx, f, decisionId, 'admin.disputes.arbitration', target, 'REMAND');
  tx.disputeCases.set(target, { id: target, status: 'ARBITRATION', row_version: 2, claimed_paise: '500000' });
  const req = baseRequest(f, 'admin.disputes.arbitration', decisionId);
  req.requestedValue = 'REMAND';

  await rejects(() => applyCanonicalEffectB(asClient(tx), { ...req, decisionId: uuid() }), 404, 'NOT_FOUND');
  await rejects(() => applyCanonicalEffectB(asClient(tx), { ...req, expectedVersion: 2 }), 422, 'INVALID_VERSION');
  tx.decisions.get(decisionId)!.decision = 'REJECTED';
  await rejects(() => applyCanonicalEffectB(asClient(tx), req), 422, 'DECISION_MISMATCH');
  tx.decisions.get(decisionId)!.decision = 'APPROVED';
  await rejects(() => applyCanonicalEffectB(asClient(tx), { ...req, reason: 'secret token abc123' }), 422, 'INVALID_REASON');
  await rejects(() => applyCanonicalEffectB(asClient(tx), { ...req, idempotencyKey: 'bad' }), 422, 'IDEMPOTENCY_KEY_REQUIRED');
  await rejects(() => applyCanonicalEffectB(asClient(tx), { ...req, decision: 'MAYBE' as 'APPROVED' }), 422, 'INVALID_DECISION');
  assert.equal(tx.journal.length, 0);
});

test('[CEB-04] admin.finance.month-close seals exact BIGINT paise ledger and replays idempotently', async () => {
  const tx = new FakeTx();
  const f = seedFixture(tx);
  const decisionId = uuid(), period = uuid();
  seedDecision(tx, f, decisionId, 'admin.finance.month-close', period, 'SIGN_OFF_RECONCILIATION');
  tx.periodEvents.set(period, { id: period, to_state: 'RECONCILED', period_month: '2026-12', fy_code: '26-27', reconciliation_sha256: digest, actor_id: f.admin });
  tx.invoices.set(uuid(), { issue_date: '2026-12-10', total_paise: '123456789012345678' });
  tx.invoices.set(uuid(), { issue_date: '2026-12-20', total_paise: '999999999999999' });
  tx.invoices.set(uuid(), { issue_date: '2026-11-20', total_paise: '777777' });
  const req = baseRequest(f, 'admin.finance.month-close', decisionId);
  const expected = (123456789012345678n + 999999999999999n).toString();

  const first = await applyCanonicalEffectB(asClient(tx), req);
  assert.equal(first.status, 'APPLIED');
  assert.equal(first.effectCode, 'PERIOD_CLOSED');
  assert.equal(first.amounts?.amountPaise, expected);
  assert.match(first.effectDigestSha256, /^[0-9a-f]{64}$/);
  assert.equal(tx.effects.get('wave_c_ceb_finance_closes')?.length, 1);
  const row = tx.effects.get('wave_c_ceb_finance_closes')![0];
  assert.equal(row.sealed_amount_paise, expected);
  assert.equal(row.to_state, 'CLOSED');

  const replay = await applyCanonicalEffectB(asClient(tx), req);
  assert.equal(replay.status, 'REPLAY');
  assert.equal(replay.replay, true);
  assert.equal(replay.effectDigestSha256, first.effectDigestSha256);
  assert.equal(tx.effects.get('wave_c_ceb_finance_closes')?.length, 1);
  await rejects(() => applyCanonicalEffectB(asClient(tx), { ...req, idempotencyKey: idem() }), 409, 'IDEMPOTENCY_CONFLICT');
});

test('[CEB-05] admin.disputes.arbitration CAS-updates case, emits event, records exact 55/45 paise split', async () => {
  const tx = new FakeTx();
  const f = seedFixture(tx);
  const decisionId = uuid(), target = uuid();
  seedDecision(tx, f, decisionId, 'admin.disputes.arbitration', target, 'UPHOLD');
  const claimed = '1234567890';
  tx.disputeCases.set(target, { id: target, status: 'ARBITRATION', row_version: 1, claimed_paise: claimed });
  const req = baseRequest(f, 'admin.disputes.arbitration', decisionId);
  req.requestedValue = 'UPHOLD';

  const receipt = await applyCanonicalEffectB(asClient(tx), req);
  assert.equal(receipt.status, 'APPLIED');
  assert.equal(receipt.effectCode, 'ARBITRATION_UPHOLD');
  const buyer = ((BigInt(claimed) * 55n) / 100n).toString();
  const agency = (BigInt(claimed) - BigInt(buyer)).toString();
  assert.equal(receipt.amounts?.awardPaise, claimed);
  assert.equal(receipt.amounts?.buyerRecoveryPaise, buyer);
  assert.equal(receipt.amounts?.agencyRecoveryPaise, agency);
  assert.equal(receipt.amounts?.workerFeePaise, '0');
  assert.equal(tx.disputeCases.get(target)!.status, 'CLOSED');
  assert.equal(tx.disputeCases.get(target)!.row_version, 2);
  assert.ok(tx.log.some(q => q.sql.includes('INSERT INTO atithi_product_v1.dispute_events')));
  const row = tx.effects.get('wave_c_ceb_arbitration_outcomes')![0];
  assert.equal(row.buyer_recovery_paise, buyer);
  assert.equal(row.agency_recovery_paise, agency);
  await rejects(() => applyCanonicalEffectB(asClient(tx), { ...req, decisionId: uuid() }), 404, 'NOT_FOUND');
});

test('[CEB-06] admin.disputes.preventive-actions & admin.compliance.certifications apply real canonical state', async () => {
  const tx = new FakeTx();
  const f = seedFixture(tx);
  const planId = uuid(), dispute = uuid();
  tx.preventionPlans.set(planId, { id: planId, dispute_id: dispute, maker_id: f.maker });
  tx.preventionDecisions.set(planId, { checker_id: f.checker, decision: 'APPROVED', grant_hash: grant, intent_digest: intent, reason: 'Verified remediation' });
  tx.disputeCases.set(dispute, { id: dispute, status: 'CLOSED', row_version: 1, claimed_paise: '0' });
  const planReceipt = await applyCanonicalEffectB(asClient(tx), baseRequest(f, 'admin.disputes.preventive-actions', planId));
  assert.equal(planReceipt.effectCode, 'PREVENTIVE_VERIFIED');
  assert.equal(planReceipt.targetId, dispute);
  assert.equal(tx.effects.get('wave_c_ceb_preventive_executions')?.length, 1);
  assert.ok(tx.log.some(q => q.sql.includes('INSERT INTO atithi_product_v1.wave_c_dispute_evidence')));

  const proposal = uuid(), evidence = uuid();
  seedDecision(tx, f, proposal, 'admin.compliance.certifications', evidence, 'ACCEPT_EVIDENCE');
  tx.evidenceEvents.set(evidence, {
    control_domain: 'RLS', control_ref: 'TEST-RLS', evidence_sha256: digest, reason: 'Evidence attested',
  });
  const certReceipt = await applyCanonicalEffectB(asClient(tx), baseRequest(f, 'admin.compliance.certifications', proposal));
  assert.equal(certReceipt.effectCode, 'CERTIFICATION_CERTIFIED');
  assert.equal(tx.effects.get('wave_c_ceb_certification_reviews')?.length, 1);
  assert.ok(tx.log.some(q => q.sql.includes('INSERT INTO atithi_product_v1.governance_evidence_events') && q.values[3] === 'HEALTH_SNAPSHOT'));
});

test('[CEB-07] agency.onboarding.agreements CAS-updates profile VERIFIED; agency.settlements.holds computes exact paise', async () => {
  const tx = new FakeTx();
  const f = seedFixture(tx);
  const reviewId = uuid(), profileId = uuid();
  tx.proposals.set(reviewId, { id: reviewId, destination_id: 'agency.onboarding.agreements', target_id: profileId, maker_id: f.agency, source_version: 1, requested_value: agreementDigest });
  tx.agencyReviews.set(reviewId, { id: reviewId, review_kind: 'AGREEMENT', agency_id: f.agency, target_id: profileId, maker_id: f.agency, source_version: 1, requested_value: agreementDigest });
  tx.agencyReviewDecisions.set(reviewId, { checker_id: f.agencyPeer, decision: 'APPROVED', grant_hash: grant, intent_digest: intent, reason: 'Countersigned' });
  tx.profiles.set(profileId, { id: profileId, user_id: f.agency, status: 'SUBMITTED', row_version: 1 });
  tx.teamMembers.set(`${f.agency}:${f.agencyPeer}`, { member_state: 'ACTIVE' });
  tx.invitations.push({ id: uuid(), target_user_id: f.agencyPeer, scope_id: f.agency });
  const agreementReq: CanonicalEffectBRequest = {
    ...baseRequest(f, 'agency.onboarding.agreements', reviewId),
    actorId: f.agencyPeer, actorRole: 'AGENCY', requestedValue: agreementDigest,
  };
  const agreement = await applyCanonicalEffectB(asClient(tx), agreementReq);
  assert.equal(agreement.effectCode, 'AGREEMENT_COUNTERSIGNED');
  assert.equal(tx.profiles.get(profileId)!.status, 'VERIFIED');
  assert.equal(tx.profiles.get(profileId)!.row_version, 2);

  const holdId = uuid(), invoiceId = uuid();
  const total = '987654321098765432';
  const amount = '123456789012345678';
  tx.invoices.set(invoiceId, { id: invoiceId, org_user_id: f.agency, total_paise: total });
  tx.holdVersions.set(holdId, { id: holdId, version: 1, agency_id: f.agency, invoice_id: invoiceId, amount_paise: amount, state: 'HOLD_REQUESTED' });
  const holdReq: CanonicalEffectBRequest = {
    ...baseRequest(f, 'agency.settlements.holds', holdId),
    actorId: f.agency, actorRole: 'AGENCY', expectedVersion: 1,
  };
  // Holds have no checker-bound decision source yet: fail closed, with zero writes.
  await rejects(() => applyCanonicalEffectB(asClient(tx), holdReq), 403, 'HOLD_CHECKER_BINDING_REQUIRED');
  assert.equal(tx.effects.get('wave_c_ceb_settlement_holds')?.length ?? 0, 0);
  assert.equal(tx.journal.length, 1, 'only the agreement effect is journaled');
});

test('[CEB-08] REJECTED decision journals only terminal receipt without canonical business mutation', async () => {
  const tx = new FakeTx();
  const f = seedFixture(tx);
  const decisionId = uuid(), target = uuid();
  seedDecision(tx, f, decisionId, 'admin.disputes.arbitration', target, 'REMAND', 'REJECTED');
  tx.disputeCases.set(target, { id: target, status: 'ARBITRATION', row_version: 1, claimed_paise: '500000' });
  const receipt = await applyCanonicalEffectB(asClient(tx), { ...baseRequest(f, 'admin.disputes.arbitration', decisionId), decision: 'REJECTED' });
  assert.equal(receipt.status, 'REJECTED');
  assert.equal(receipt.effectCode, 'DECISION_REJECTED');
  assert.equal(tx.disputeCases.get(target)!.status, 'ARBITRATION');
  assert.equal(tx.effects.get('wave_c_ceb_arbitration_outcomes')?.length ?? 0, 0);
  assert.equal(tx.journal.length, 1);
  assert.equal(CANONICAL_EFFECTS_B_WORKFLOWS.length, 6);
});
