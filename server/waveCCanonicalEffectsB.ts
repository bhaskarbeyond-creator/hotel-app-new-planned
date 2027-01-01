/**
 * Wave C — canonical atomic business effects B (six remaining Batch 2 approval workflows).
 *
 * Every effect executes strictly inside the caller's tenant transaction (`withTenantTx` with
 * `SET LOCAL ROLE app_runtime` + `app.tenant_id`), so the decision receipt, canonical state
 * mutation, effect row and idempotency journal commit atomically or roll back together.
 *
 * Workflows:
 *   admin.finance.month-close         — seals reconciled period + exact BIGINT paise ledger digest
 *   admin.disputes.arbitration        — CAS dispute_cases transition + dispute_events + 55/45 split
 *   admin.disputes.preventive-actions — executes/verifies approved plan + dispute evidence attachment
 *   admin.compliance.certifications   — certification lifecycle + governance evidence outcome event
 *   agency.onboarding.agreements      — countersigns digest + CAS onboarding_profiles VERIFIED go-live gate
 *   agency.settlements.holds          — versioned canonical invoice-linked HELD / RELEASED ledger
 *
 * Guarantees: 401 unauthenticated/inactive actor, 403 wrong role / self-approval / out of agency scope,
 * 404 missing or cross-tenant source, 409 stale CAS version / duplicate decision / idempotency conflict,
 * 422 invalid option, reason, reference or decimal-string BIGINT paise, 503 unsafe DB role.
 * No external provider dispatch is claimed; money is exact paise as decimal strings, never Number casts.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { STRICT_UUID_REGEX } from './db';

const P = 'atithi_product_v1.';
const MAX_PAISE = 9_999_999_999_999_999_99n; // 10^18 - 1, fits signed BIGINT
const PAISE_REGEX = /^(0|[1-9][0-9]{0,17})$/;
const HEX64_REGEX = /^[0-9a-f]{64}$/;
const IDEMPOTENCY_REGEX = /^gm25_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})$/;

export const CANONICAL_EFFECTS_B_WORKFLOWS = [
  'admin.finance.month-close',
  'admin.disputes.arbitration',
  'admin.disputes.preventive-actions',
  'admin.compliance.certifications',
  'agency.onboarding.agreements',
  'agency.settlements.holds',
] as const;

export type CanonicalEffectsBWorkflow = (typeof CANONICAL_EFFECTS_B_WORKFLOWS)[number];
export type CanonicalEffectsBDecision = 'APPROVED' | 'REJECTED';

export interface CanonicalEffectBRequest {
  /** Authenticated actor's tenant id (UUID). */
  tenantId: string;
  /** Authenticated session subject (UUID); 401 when absent/inactive. */
  actorId: string;
  /** Claimed role from the authenticated session; re-verified against the canonical users row. */
  actorRole: 'ADMIN' | 'AGENCY';
  workflowId: CanonicalEffectsBWorkflow;
  /** Proposal / prevention plan / hold version id (UUID). */
  decisionId: string;
  /** Compare-and-swap version of the source record (1 for review proposals/plans; 1|2 for holds). */
  expectedVersion: number;
  decision: CanonicalEffectsBDecision;
  /** Checker's decision reason, validated against wave_c_safe_note semantics. */
  reason: string;
  /** Idempotency key (gm25_<uuid|32hex>). */
  idempotencyKey: string;
  /** Consumed MFA step-up token digest (64 lowercase hex) for review-based workflows. */
  grantHash?: string;
  /** Consumed MFA step-up intent digest (64 lowercase hex). */
  intentDigest?: string;
  /** Expected requested_value / agreement digest for review-based workflows. */
  requestedValue?: string;
}

export interface CanonicalEffectBAmounts {
  amountPaise?: string;
  claimedPaise?: string;
  awardPaise?: string;
  buyerRecoveryPaise?: string;
  agencyRecoveryPaise?: string;
  workerFeePaise?: string;
  invoiceTotalPaise?: string;
  availablePaise?: string;
}

export interface CanonicalEffectBReceipt {
  workflowId: CanonicalEffectsBWorkflow;
  decisionId: string;
  targetId: string;
  status: 'APPLIED' | 'REJECTED' | 'REPLAY';
  effectCode: string;
  effectId: string;
  effectDigestSha256: string;
  replay: boolean;
  amounts?: CanonicalEffectBAmounts;
}

export class CanonicalEffectsBError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
    this.name = 'CanonicalEffectsBError';
  }
}

function fail(status: number, code: string): never {
  throw new CanonicalEffectsBError(status, code);
}
const sha = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex');
const uuid = (value: unknown): string => {
  if (typeof value !== 'string' || !STRICT_UUID_REGEX.test(value)) fail(422, 'INVALID_REFERENCE');
  return value;
};
const paise = (value: unknown): string => {
  const s = typeof value === 'bigint' ? value.toString() : typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : typeof value === 'string' ? value : '';
  if (!PAISE_REGEX.test(s) || BigInt(s) > MAX_PAISE) fail(422, 'INVALID_PAISE');
  return s;
};
const safeNote = (value: unknown, min = 3): string => {
  if (typeof value !== 'string' || value.length < min || value.length > 240) fail(422, 'INVALID_REASON');
  if (/[\u0000-\u001f\u007f]/.test(value) || value.includes('@')) fail(422, 'INVALID_REASON');
  if (/\d[\s.-]*\d[\s.-]*\d[\s.-]*\d[\s.-]*\d[\s.-]*\d[\s.-]*\d[\s.-]*\d[\s.-]*\d[\s.-]*\d/.test(value)) fail(422, 'INVALID_REASON');
  if (/[A-Z]{5}[0-9]{4}[A-Z]|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.|\b(otp|bearer|token|password|secret)\b/i.test(value)) fail(422, 'INVALID_REASON');
  return value;
};
const positiveVersion = (value: unknown, allowed?: readonly number[]): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) fail(422, 'INVALID_VERSION');
  if (allowed && !allowed.includes(value)) fail(422, 'INVALID_VERSION');
  return value;
};
const lock = async (db: PoolClient, key: string): Promise<void> => {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [key]);
};
async function one<T extends Record<string, unknown>>(db: PoolClient, sql: string, values: unknown[] = []): Promise<T | undefined> {
  const r = await db.query(sql, values);
  return r.rows[0] as T | undefined;
}

/** Fail closed unless the transaction runs as non-superuser, non-BYPASSRLS app_runtime. */
export async function assertCanonicalEffectsBRole(db: PoolClient): Promise<void> {
  const guard = await one<{ role: string; rolsuper: boolean; rolbypassrls: boolean }>(
    db,
    "SELECT current_user AS role, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user"
  );
  if (!guard || guard.role !== 'app_runtime' || guard.rolsuper || guard.rolbypassrls) fail(503, 'DB_ROLE_UNSAFE');
}

async function assertActor(db: PoolClient, tenantId: string, actorId: string, requiredRole: 'ADMIN' | 'AGENCY'): Promise<void> {
  const user = await one<{ role: string; active: boolean }>(
    db,
    `SELECT role, active FROM ${P}users WHERE tenant_id=$1 AND id=$2`,
    [tenantId, actorId]
  );
  if (!user || !user.active) fail(401, 'ACTOR_UNAUTHENTICATED');
  if (user.role !== requiredRole) fail(403, 'FORBIDDEN');
}

async function agencyScope(db: PoolClient, tenantId: string, actorId: string, ownerId: string): Promise<boolean> {
  if (actorId === ownerId) return true;
  const member = await one<{ member_state: string }>(
    db,
    `SELECT member_state FROM ${P}wave_c_agency_team_versions
      WHERE tenant_id=$1 AND agency_id=$2 AND member_id=$3 ORDER BY version DESC LIMIT 1`,
    [tenantId, ownerId, actorId]
  );
  if (member?.member_state !== 'ACTIVE') return false;
  return Boolean(await one(
    db,
    `SELECT i.id FROM ${P}wave_c_invitation_versions i
       JOIN ${P}wave_c_invite_acceptances a ON (a.tenant_id,a.invitation_id)=(i.tenant_id,i.id)
      WHERE i.tenant_id=$1 AND i.target_user_id=$2 AND i.scope_id=$3 AND i.target_role='AGENCY'
        AND i.invite_state='ISSUE'
        AND NOT EXISTS(SELECT 1 FROM ${P}wave_c_invitation_versions n
                        WHERE n.tenant_id=i.tenant_id AND n.target_user_id=i.target_user_id
                          AND n.scope_id=i.scope_id AND n.version>i.version)`,
    [tenantId, actorId, ownerId]
  ));
}

type DecisionRow = {
  decision_id: string;
  target_id: string;
  maker_id: string;
  checker_id: string;
  decision: string;
  source_version: number;
  requested_value: string;
  grant_hash: string;
  intent_digest?: string | null;
  reason: string;
  agency_id?: string;
};

/** Loads the authenticated checker's canonical decision and enforces grant binding. */
async function loadDecision(
  db: PoolClient,
  workflowId: CanonicalEffectsBWorkflow,
  tenantId: string,
  actorId: string,
  decisionId: string,
  grantHash: string | undefined,
  intentDigest: string | undefined,
  requestedValue: string | undefined
): Promise<DecisionRow> {
  let row: DecisionRow | undefined;
  if (workflowId === 'admin.finance.month-close' || workflowId === 'admin.disputes.arbitration' || workflowId === 'admin.compliance.certifications') {
    row = await one<DecisionRow>(db,
      `SELECT p.id AS decision_id, p.target_id, p.maker_id, d.checker_id, d.decision,
              p.source_version, p.requested_value, d.grant_hash, d.intent_digest, d.reason
         FROM ${P}wave_c_review_proposals p
         JOIN ${P}wave_c_review_decisions d ON (d.tenant_id,d.proposal_id)=(p.tenant_id,p.id)
        WHERE p.tenant_id=$1 AND p.id=$2 AND p.destination_id=$3 AND d.version=2`,
      [tenantId, decisionId, workflowId]);
  } else if (workflowId === 'admin.disputes.preventive-actions') {
    row = await one<DecisionRow>(db,
      `SELECT p.id AS decision_id, p.dispute_id AS target_id, p.maker_id, d.checker_id, d.decision,
              1 AS source_version, d.reason AS requested_value, d.grant_hash, d.intent_digest, d.reason
         FROM ${P}wave_c_prevention_plans p
         JOIN ${P}wave_c_prevention_decisions d ON (d.tenant_id,d.plan_id)=(p.tenant_id,p.id)
        WHERE p.tenant_id=$1 AND p.id=$2 AND d.version=2`,
      [tenantId, decisionId]);
  } else if (workflowId === 'agency.onboarding.agreements') {
    row = await one<DecisionRow>(db,
      `SELECT p.id AS decision_id, p.target_id, p.maker_id, d.checker_id, d.decision,
              p.source_version, p.requested_value, d.grant_hash, d.intent_digest, d.reason,
              p.agency_id
         FROM ${P}wave_c_agency_reviews p
         JOIN ${P}wave_c_agency_review_decisions d ON (d.tenant_id,d.proposal_id)=(p.tenant_id,p.id)
        WHERE p.tenant_id=$1 AND p.id=$2 AND p.review_kind='AGREEMENT' AND d.version=2`,
      [tenantId, decisionId]);
  } else {
    fail(422, 'UNSUPPORTED_DECISION_WORKFLOW');
  }
  if (!row) fail(404, 'NOT_FOUND');
  if (row.checker_id !== actorId) fail(403, 'CHECKER_REQUIRED');
  if (row.maker_id === actorId) fail(403, 'SELF_APPROVAL_FORBIDDEN');
  if (!grantHash || !HEX64_REGEX.test(grantHash) || row.grant_hash !== grantHash) fail(403, 'MFA_GRANT_REQUIRED');
  if (row.intent_digest !== undefined && row.intent_digest !== null) {
    if (!intentDigest || !HEX64_REGEX.test(intentDigest) || row.intent_digest !== intentDigest) fail(403, 'MFA_INTENT_MISMATCH');
  }
  if (requestedValue !== undefined && row.requested_value !== requestedValue) fail(422, 'REQUESTED_VALUE_MISMATCH');
  return row;
}

interface AppliedEffect {
  effectCode: string;
  targetId: string;
  digest: string;
  effectId: string;
  amounts?: CanonicalEffectBAmounts;
}

async function applyFinanceMonthClose(
  db: PoolClient, tenantId: string, actorId: string, decision: DecisionRow,
  reason: string, idempotencyKey: string
): Promise<AppliedEffect> {
  if (decision.decision !== 'APPROVED') fail(422, 'INVALID_DECISION');
  const version = positiveVersion(decision.source_version, [1]);
  const src = await one<{
    period_month: string; fy_code: string; reconciliation_sha256: string; actor_id: string;
  }>(db,
    `SELECT e.period_month, e.fy_code, e.reconciliation_sha256, e.actor_id
       FROM ${P}finance_period_events e
       JOIN ${P}wave_c_review_proposals p ON (p.tenant_id,p.target_id)=(e.tenant_id,e.id)
      WHERE e.tenant_id=$1 AND e.id=$2 AND e.to_state='RECONCILED' AND p.id=$3
        AND NOT EXISTS(SELECT 1 FROM ${P}finance_period_events n
                        WHERE n.tenant_id=e.tenant_id AND n.period_month=e.period_month
                          AND (n.created_at,n.id)>(e.created_at,e.id))`,
    [tenantId, decision.target_id, decision.decision_id]);
  if (!src || version !== 1) fail(404, 'NOT_FOUND');
  if (src.actor_id === actorId) fail(403, 'SELF_APPROVAL_FORBIDDEN');
  const ledger = await one<{ total_paise: string }>(db,
    `SELECT coalesce(sum(total_paise),0)::text AS total_paise
       FROM ${P}gst_invoices WHERE tenant_id=$1 AND to_char(issue_date,'YYYY-MM')=$2`,
    [tenantId, src.period_month]);
  const sealed = paise(ledger?.total_paise ?? '0');
  const digest = sha(`finance-close|${tenantId}|${decision.target_id}|${src.period_month}|${sealed}|${src.reconciliation_sha256}`);
  const effectId = randomUUID();
  const inserted = await db.query(
    `INSERT INTO ${P}wave_c_ceb_finance_closes
       (tenant_id,id,period_id,period_month,fy_code,from_state,to_state,sealed_amount_paise,
        reconciliation_sha256,proposal_id,actor_id,idempotency_key,reason)
     VALUES($1,$2,$3,$4,$5,'RECONCILED','CLOSED',$6,$7,$8,$9,$10,$11)
     ON CONFLICT(tenant_id,period_id) DO NOTHING RETURNING id`,
    [tenantId, effectId, decision.target_id, src.period_month, src.fy_code, sealed, digest,
      decision.decision_id, actorId, idempotencyKey, reason]); // 11 binds + 2 literals = 13 columns
  if (inserted.rowCount !== 1) fail(409, 'PERIOD_ALREADY_CLOSED');
  return { effectCode: 'PERIOD_CLOSED', targetId: decision.target_id, digest, effectId, amounts: { amountPaise: sealed } };
}

async function applyDisputeArbitration(
  db: PoolClient, tenantId: string, actorId: string, decision: DecisionRow,
  reason: string
): Promise<AppliedEffect> {
  if (decision.decision !== 'APPROVED') fail(422, 'INVALID_DECISION');
  const outcome = decision.requested_value;
  if (!['UPHOLD', 'DISMISS', 'REMAND'].includes(outcome)) fail(422, 'INVALID_OPTION');
  const version = positiveVersion(decision.source_version);
  const source = await one<{ status: string; row_version: number; claimed_paise: string }>(
    db,
    `SELECT status, row_version, claimed_paise::text FROM ${P}dispute_cases
      WHERE tenant_id=$1 AND id=$2 AND status='ARBITRATION'`,
    [tenantId, decision.target_id]);
  if (!source || source.row_version !== version) fail(source ? 409 : 404, source ? 'SOURCE_CHANGED' : 'NOT_FOUND');
  const claimed = paise(source.claimed_paise);
  if (outcome === 'UPHOLD' && BigInt(claimed) === 0n) fail(422, 'ZERO_CLAIM_NOT_ARBITRABLE');
  const award = outcome === 'UPHOLD' ? claimed : '0';
  const buyer = outcome === 'UPHOLD' ? ((BigInt(award) * 55n) / 100n).toString() : '0';
  const agency = outcome === 'UPHOLD' ? (BigInt(award) - BigInt(buyer)).toString() : '0';
  const toStatus = outcome === 'REMAND' ? 'UNDER_REVIEW' : 'CLOSED';
  const updated = await db.query(
    `UPDATE ${P}dispute_cases SET status=$3, row_version=row_version+1, updated_at=now()
      WHERE tenant_id=$1 AND id=$2 AND status='ARBITRATION' AND row_version=$4 RETURNING id`,
    [tenantId, decision.target_id, toStatus, version]);
  if (updated.rowCount !== 1) fail(409, 'SOURCE_CHANGED');
  const eventType = outcome === 'REMAND' ? 'ESCALATED' : 'CLOSED';
  await db.query(
    `INSERT INTO ${P}dispute_events(tenant_id,dispute_id,actor_user_id,event_type,note)
     VALUES($1,$2,$3,$4,$5)`,
    [tenantId, decision.target_id, actorId, eventType, reason]);
  const digest = sha(`arbitration|${tenantId}|${decision.target_id}|${outcome}|${award}|${buyer}|${agency}`);
  const effectId = randomUUID();
  await db.query(
    `INSERT INTO ${P}wave_c_ceb_arbitration_outcomes
       (tenant_id,id,dispute_id,proposal_id,outcome,from_status,to_status,claimed_paise,
        award_paise,buyer_recovery_paise,agency_recovery_paise,worker_fee_paise,actor_id,reason)
     VALUES($1,$2,$3,$4,$5,'ARBITRATION',$6,$7,$8,$9,$10,0,$11,$12)`,
    [tenantId, effectId, decision.target_id, decision.decision_id, outcome, toStatus,
      claimed, award, buyer, agency, actorId, reason]);
  return {
    effectCode: `ARBITRATION_${outcome}`, targetId: decision.target_id, digest, effectId,
    amounts: { claimedPaise: claimed, awardPaise: award, buyerRecoveryPaise: buyer, agencyRecoveryPaise: agency, workerFeePaise: '0' },
  };
}

async function applyPreventiveActions(
  db: PoolClient, tenantId: string, actorId: string, decision: DecisionRow,
  reason: string
): Promise<AppliedEffect> {
  if (decision.decision !== 'APPROVED') fail(422, 'INVALID_DECISION');
  const source = await one<{ dispute_id: string; maker_id: string }>(
    db,
    `SELECT p.dispute_id, p.maker_id FROM ${P}wave_c_prevention_plans p
      WHERE p.tenant_id=$1 AND p.id=$2 AND EXISTS(
        SELECT 1 FROM ${P}dispute_cases c WHERE c.tenant_id=p.tenant_id AND c.id=p.dispute_id AND c.status='CLOSED')`,
    [tenantId, decision.decision_id]);
  if (!source || source.dispute_id !== decision.target_id) fail(404, 'NOT_FOUND');
  const digest = sha(`preventive|${tenantId}|${decision.decision_id}|${source.dispute_id}|${reason}|${decision.grant_hash}`);
  const evidenceId = randomUUID();
  await db.query(
    `INSERT INTO ${P}wave_c_dispute_evidence(tenant_id,id,dispute_id,actor_id,digest_sha256,note)
     VALUES($1,$2,$3,$4,$5,$6)`,
    [tenantId, evidenceId, source.dispute_id, actorId, digest, reason]);
  const effectId = randomUUID();
  await db.query(
    `INSERT INTO ${P}wave_c_ceb_preventive_executions
       (tenant_id,id,plan_id,dispute_id,evidence_id,execution_state,owner_id,verified_by,
        verification_sha256,due_at,reason)
     VALUES($1,$2,$3,$4,$5,'VERIFIED',$6,$7,$8,now()+interval '7 days',$9)`,
    [tenantId, effectId, decision.decision_id, source.dispute_id, evidenceId,
      source.maker_id, actorId, digest, reason]);
  return { effectCode: 'PREVENTIVE_VERIFIED', targetId: source.dispute_id, digest, effectId };
}

async function applyCertifications(
  db: PoolClient, tenantId: string, actorId: string, decision: DecisionRow,
  reason: string, idempotencyKey: string
): Promise<AppliedEffect> {
  if (decision.decision !== 'APPROVED') fail(422, 'INVALID_DECISION');
  const requested = decision.requested_value;
  if (!['ACCEPT_EVIDENCE', 'REQUIRE_REMEDIATION'].includes(requested)) fail(422, 'INVALID_OPTION');
  const certState = requested === 'ACCEPT_EVIDENCE' ? 'CERTIFIED' : 'REMEDIATION_REQUIRED';
  const version = positiveVersion(decision.source_version, [1]);
  const src = await one<{ control_domain: string; control_ref: string; evidence_sha256: string; reason: string }>(
    db,
    `SELECT e.control_domain, e.control_ref, e.evidence_sha256, e.reason
       FROM ${P}governance_evidence_events e
       JOIN ${P}wave_c_review_proposals p ON (p.tenant_id,p.target_id)=(e.tenant_id,e.id)
      WHERE e.tenant_id=$1 AND e.id=$2 AND e.event_kind='EVIDENCE_ATTESTED' AND p.id=$3`,
    [tenantId, decision.target_id, decision.decision_id]);
  if (!src || version !== 1) fail(404, 'NOT_FOUND');
  // Governance evidence reason must be 5..240 characters (034_ constraint); pad validated safe note if needed.
  const outcomeReason = (reason.length >= 5 ? reason : `${reason} review`).slice(0, 240);
  if (!/^[A-Z]{2,20}$/.test(src.control_domain) || !/^[A-Za-z0-9_.:-]{2,80}$/.test(src.control_ref)) fail(422, 'INVALID_EVIDENCE');
  const digest = sha(`certification|${tenantId}|${decision.target_id}|${certState}|${src.evidence_sha256}|${decision.grant_hash}`);
  const outcomeEventId = randomUUID();
  await db.query(
    `INSERT INTO ${P}governance_evidence_events
       (tenant_id,id,actor_user_id,event_kind,control_domain,control_ref,evidence_sha256,reason)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
    [tenantId, outcomeEventId, actorId, certState === 'CERTIFIED' ? 'HEALTH_SNAPSHOT' : 'RISK_FLAGGED',
      src.control_domain, src.control_ref, digest, outcomeReason]);
  const effectId = randomUUID();
  await db.query(
    `INSERT INTO ${P}wave_c_ceb_certification_reviews
       (tenant_id,id,evidence_id,outcome_event_id,proposal_id,certification_state,control_domain,
        control_ref,source_digest_sha256,decision_digest_sha256,valid_until,actor_id,reason)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,CASE WHEN $6='CERTIFIED' THEN now()+interval '365 days' ELSE NULL END,$11,$12)`,
    [tenantId, effectId, decision.target_id, outcomeEventId, decision.decision_id, certState,
      src.control_domain, src.control_ref, src.evidence_sha256, digest, actorId, reason]);
  void idempotencyKey;
  return { effectCode: certState === 'CERTIFIED' ? 'CERTIFICATION_CERTIFIED' : 'CERTIFICATION_REMEDIATION', targetId: decision.target_id, digest, effectId };
}

async function applySignedAgreement(
  db: PoolClient, tenantId: string, actorId: string, decision: DecisionRow,
  reason: string
): Promise<AppliedEffect> {
  if (decision.decision !== 'APPROVED') fail(422, 'INVALID_DECISION');
  if (!HEX64_REGEX.test(decision.requested_value)) fail(422, 'AGREEMENT_DIGEST_REQUIRED');
  const version = positiveVersion(decision.source_version);
  const src = await one<{ agency_id: string; status: string; row_version: number }>(
    db,
    `SELECT user_id AS agency_id, status, row_version FROM ${P}onboarding_profiles
      WHERE tenant_id=$1 AND id=$2 AND profile_kind='AGENCY' AND status IN ('SUBMITTED','VERIFIED')`,
    [tenantId, decision.target_id]);
  if (!src || src.row_version !== version) fail(sourceStatus(src), sourceStatus(src) === 404 ? 'NOT_FOUND' : 'SOURCE_CHANGED');
  if (decision.agency_id && decision.agency_id !== src.agency_id) fail(404, 'NOT_FOUND');
  if (!(await agencyScope(db, tenantId, actorId, src.agency_id))) fail(403, 'FORBIDDEN');
  const updated = await db.query(
    `UPDATE ${P}onboarding_profiles SET status='VERIFIED', row_version=row_version+1, updated_at=now()
      WHERE tenant_id=$1 AND id=$2 AND row_version=$3 AND status IN ('SUBMITTED','VERIFIED') RETURNING id`,
    [tenantId, decision.target_id, version]);
  if (updated.rowCount !== 1) fail(409, 'SOURCE_CHANGED');
  const digest = sha(`agreement|${tenantId}|${decision.target_id}|${decision.requested_value}|${decision.grant_hash}`);
  const effectId = randomUUID();
  await db.query(
    `INSERT INTO ${P}wave_c_ceb_signed_agreements
       (tenant_id,id,profile_id,agency_id,proposal_id,agreement_digest_sha256,
        execution_digest_sha256,agreement_state,profile_status,source_version,actor_id,reason)
     VALUES($1,$2,$3,$4,$5,$6,$7,'COUNTERSIGNED','VERIFIED',$8,$9,$10)`,
    [tenantId, effectId, decision.target_id, src.agency_id, decision.decision_id,
      decision.requested_value, digest, version, actorId, reason]);
  return { effectCode: 'AGREEMENT_COUNTERSIGNED', targetId: decision.target_id, digest, effectId };
}

function sourceStatus(src: unknown): 404 | 409 {
  return src ? 409 : 404;
}

async function applySettlementHold(
  db: PoolClient, tenantId: string, actorId: string, decisionId: string,
  version: number, decision: CanonicalEffectsBDecision, reason: string,
  idempotencyKey: string
): Promise<AppliedEffect> {
  const hold = await one<{
    agency_id: string; invoice_id: string; version: number; amount_paise: string; state: string;
  }>(
    db,
    `SELECT agency_id, invoice_id, version, amount_paise::text, state
       FROM ${P}wave_c_agency_hold_versions
      WHERE tenant_id=$1 AND id=$2 ORDER BY version DESC LIMIT 1`,
    [tenantId, decisionId]);
  if (!hold) fail(404, 'NOT_FOUND');
  if (!(await agencyScope(db, tenantId, actorId, hold.agency_id))) fail(403, 'FORBIDDEN');
  if (hold.version !== version) fail(409, 'STALE_VERSION');
  const invoice = await one<{ total_paise: string; org_user_id: string }>(
    db,
    `SELECT total_paise::text, org_user_id FROM ${P}gst_invoices
      WHERE tenant_id=$1 AND id=$2 AND org_user_id=$3`,
    [tenantId, hold.invoice_id, hold.agency_id]);
  if (!invoice) fail(404, 'NOT_FOUND');
  const amount = paise(hold.amount_paise);
  const total = paise(invoice.total_paise);
  if (BigInt(amount) <= 0n || BigInt(amount) > BigInt(total)) fail(422, 'AMOUNT_MISMATCH');
  if (decision !== 'APPROVED') fail(422, 'INVALID_DECISION');
  const holdState = hold.state === 'HOLD_REQUESTED' ? 'HELD' : hold.state === 'RELEASE_REQUESTED' ? 'RELEASED' : fail(409, 'INVALID_HOLD_STATE');
  const available = (BigInt(total) - (holdState === 'HELD' ? BigInt(amount) : 0n)).toString();
  const digest = sha(`hold|${tenantId}|${decisionId}|${hold.version}|${holdState}|${amount}|${total}|${available}`);
  const effectId = randomUUID();
  const inserted = await db.query(
    `INSERT INTO ${P}wave_c_ceb_settlement_holds
       (tenant_id,id,hold_id,source_version,agency_id,invoice_id,hold_state,amount_paise,
        invoice_total_paise,available_paise,idempotency_key,actor_id,reason)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [tenantId, effectId, decisionId, hold.version, hold.agency_id, hold.invoice_id, holdState,
      amount, total, available, idempotencyKey, actorId, reason]);
  if (inserted.rowCount !== 1) fail(409, 'HOLD_EFFECT_EXISTS');
  return {
    effectCode: holdState === 'HELD' ? 'SETTLEMENT_HELD' : 'SETTLEMENT_RELEASED',
    targetId: hold.invoice_id, digest, effectId,
    amounts: { amountPaise: amount, invoiceTotalPaise: total, availablePaise: available },
  };
}

/**
 * Applies one canonical effect atomically within `db`'s active transaction.
 * Caller is responsible for BEGIN/COMMIT (withTenantTx) and for consuming the MFA step-up grant
 * before calling when decision='APPROVED'.
 */
export async function applyCanonicalEffectB(
  db: PoolClient,
  req: CanonicalEffectBRequest
): Promise<CanonicalEffectBReceipt> {
  if (!req || typeof req !== 'object') fail(401, 'UNAUTHENTICATED');
  if (typeof req.tenantId !== 'string' || typeof req.actorId !== 'string' || !req.tenantId || !req.actorId) fail(401, 'ACTOR_UNAUTHENTICATED');
  const tenantId = uuid(req.tenantId);
  const actorId = uuid(req.actorId);
  if (req.actorRole !== 'ADMIN' && req.actorRole !== 'AGENCY') fail(401, 'UNAUTHENTICATED');
  if (!(CANONICAL_EFFECTS_B_WORKFLOWS as readonly string[]).includes(req.workflowId)) fail(422, 'UNKNOWN_WORKFLOW');
  const workflowId = req.workflowId;
  const decisionId = uuid(req.decisionId);
  const expectedVersion = positiveVersion(req.expectedVersion, workflowId === 'agency.settlements.holds' ? [1, 2] : [1]);
  const decision = req.decision;
  if (decision !== 'APPROVED' && decision !== 'REJECTED') fail(422, 'INVALID_DECISION');
  const reason = safeNote(req.reason);
  if (typeof req.idempotencyKey !== 'string' || !IDEMPOTENCY_REGEX.test(req.idempotencyKey)) fail(422, 'IDEMPOTENCY_KEY_REQUIRED');
  const idempotencyKey = req.idempotencyKey;
  const grantHash = req.grantHash ? req.grantHash.toLowerCase() : undefined;
  const intentDigest = req.intentDigest ? req.intentDigest.toLowerCase() : undefined;
  if (grantHash !== undefined && !HEX64_REGEX.test(grantHash)) fail(422, 'INVALID_MFA_GRANT');
  if (intentDigest !== undefined && !HEX64_REGEX.test(intentDigest)) fail(422, 'INVALID_MFA_INTENT');

  // Auth first, then role/scope, then idempotency lookup before any mutation guard.
  await assertCanonicalEffectsBRole(db);
  const requiredRole = workflowId.startsWith('agency.') ? 'AGENCY' : 'ADMIN';
  if (req.actorRole !== requiredRole) fail(403, 'FORBIDDEN');
  await assertActor(db, tenantId, actorId, requiredRole);
  await lock(db, `wave-c-ceb:${tenantId}:${workflowId}:${decisionId}`);

  const prior = await one<{
    decision_id: string; target_id: string; effect_id: string; effect_code: string;
    effect_digest_sha256: string; idempotency_key: string;
  }>(
    db,
    `SELECT decision_id, target_id, effect_id, effect_code, effect_digest_sha256, idempotency_key
       FROM ${P}wave_c_ceb_effect_journal WHERE tenant_id=$1 AND workflow_id=$2 AND decision_id=$3`,
    [tenantId, workflowId, decisionId]);
  if (prior) {
    if (prior.idempotency_key !== idempotencyKey) fail(409, 'IDEMPOTENCY_CONFLICT');
    return {
      workflowId, decisionId, targetId: prior.target_id, status: 'REPLAY', effectCode: prior.effect_code,
      effectId: prior.effect_id, effectDigestSha256: prior.effect_digest_sha256, replay: true,
    };
  }

  let applied: AppliedEffect;
  if (decision === 'REJECTED') {
    // A rejection never mutates canonical business state; record only the terminal decision receipt.
    applied = {
      effectCode: 'DECISION_REJECTED', targetId: decisionId,
      digest: sha(`rejected|${tenantId}|${workflowId}|${decisionId}|${reason}`),
      effectId: randomUUID(),
    };
    if (workflowId !== 'agency.settlements.holds') {
      const d = await loadDecision(db, workflowId, tenantId, actorId, decisionId, grantHash, intentDigest, req.requestedValue);
      if (d.decision !== 'REJECTED') fail(422, 'DECISION_MISMATCH');
      applied.targetId = d.target_id;
    }
  } else if (workflowId === 'agency.settlements.holds') {
    applied = await applySettlementHold(db, tenantId, actorId, decisionId, expectedVersion, decision, reason, idempotencyKey);
  } else {
    const d = await loadDecision(db, workflowId, tenantId, actorId, decisionId, grantHash, intentDigest, req.requestedValue);
    if (d.decision !== 'APPROVED') fail(422, 'DECISION_MISMATCH');
    if (workflowId === 'admin.finance.month-close') {
      applied = await applyFinanceMonthClose(db, tenantId, actorId, d, reason, idempotencyKey);
    } else if (workflowId === 'admin.disputes.arbitration') {
      applied = await applyDisputeArbitration(db, tenantId, actorId, d, reason);
    } else if (workflowId === 'admin.disputes.preventive-actions') {
      applied = await applyPreventiveActions(db, tenantId, actorId, d, reason);
    } else if (workflowId === 'admin.compliance.certifications') {
      applied = await applyCertifications(db, tenantId, actorId, d, reason, idempotencyKey);
    } else if (workflowId === 'agency.onboarding.agreements') {
      applied = await applySignedAgreement(db, tenantId, actorId, d, reason);
    } else {
      fail(422, 'UNKNOWN_WORKFLOW');
    }
  }

  const journalDigest = req.requestedValue === undefined
    ? sha(`journal|${workflowId}|${decision}|${applied.digest}`)
    : sha(`journal|${workflowId}|${decision}|${applied.digest}|${req.requestedValue}`);
  await db.query(
    `INSERT INTO ${P}wave_c_ceb_effect_journal
       (tenant_id,id,workflow_id,decision_id,target_id,actor_id,effect_id,effect_code,
        effect_digest_sha256,idempotency_key)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [tenantId, randomUUID(), workflowId, decisionId, applied.targetId, actorId, applied.effectId,
      applied.effectCode, journalDigest, idempotencyKey]);
  return {
    workflowId, decisionId, targetId: applied.targetId,
    status: decision === 'REJECTED' ? 'REJECTED' : 'APPLIED',
    effectCode: applied.effectCode, effectId: applied.effectId,
    effectDigestSha256: journalDigest, replay: false, amounts: applied.amounts,
  };
}

/** Static export of SQL patterns used by the canonical audit / regression checks. */
export const CANONICAL_EFFECTS_B_TABLES = [
  'wave_c_ceb_effect_journal',
  'wave_c_ceb_finance_closes',
  'wave_c_ceb_arbitration_outcomes',
  'wave_c_ceb_preventive_executions',
  'wave_c_ceb_certification_reviews',
  'wave_c_ceb_signed_agreements',
  'wave_c_ceb_settlement_holds',
] as const;
