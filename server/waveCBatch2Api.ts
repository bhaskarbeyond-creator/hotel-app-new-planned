import type {PoolClient} from 'pg';
import {randomUUID} from 'node:crypto';
import {STRICT_UUID_REGEX} from './db';
import type {WaveCContract} from '../src/navigation/waveC/contracts';
import {paiseSchema} from '../src/navigation/waveC/contracts';
import {BATCH2_QUEUE_FIELDS,BATCH2_TABLE_INPUTS} from '../src/navigation/waveC/batch2Contracts';
// [V4-WIRE-T13] shared pagination bounds (25 default / 100 max, value-identical)
import {DEFAULT_PAGINATION_LIMIT,MAX_PAGINATION_LIMIT} from './v4WiredRequestSchemas';
// [V4-WIRE-T14] value-identical shared constants from STANDALONE_LIBRARY modules (no contract change):
//   k-anonymity floor 5, queue page bounds 1..100, keyset cursor cap 256 bytes, lowercase SHA-256 hex,
//   ISO invoice date, bulk batch cap 100.
import {M3_K_ANONYMITY_MIN} from './v4ScheduledExportPackager';
import {MIN_PAGE_LIMIT,MAX_PAGE_LIMIT} from './v4ApprovalQueueCursorCodec';
import {MAX_KEYSET_CURSOR_BYTES} from './v4DbSecurityGuards';
import {SHA256_LOWER_HEX_RE} from './v4DisputeEvidencePackVerifier';
import {INVOICE_DATE_REGEX} from './v4StatutoryReturnFormatter';
import {MAX_BULK_BATCH_SIZE} from './v4BulkOpsAuditContract';
// [V4-WIRE-T15] value-identical helpers: payload SHA-256, strict calendar date, headcount bounds, maker/checker.
import {computePayloadSha256} from './v4InboundEventDeduper';
import {parseStrictCalendarDateMs} from './v4AgencyComplianceExpiryEngine';
import {MIN_HEADCOUNT,MAX_HEADCOUNT} from './v4BulkShiftCsvValidator';
import {assertMakerCheckerSeparation} from './v4MakerCheckerContract';

const P='atithi_product_v1.';
export interface Batch2Violation {readonly code:string;readonly field:string;readonly zoneId:string;readonly message:string;}
export class Batch2Error extends Error {constructor(readonly status:number,readonly code:string,readonly violations?:readonly Batch2Violation[]){super(code);}}
const fail=(status:number,code:string):never=>{throw new Batch2Error(status,code);};
const table=(name:string,status:string,scope:string,updated='created_at',extra='')=>`SELECT id AS cursor_id,id AS "recordRef",${status} AS status,${updated} AS "updatedAt"${extra} FROM ${P}${name} WHERE ${scope}`;
const adminScopeSql='$1::uuid IS NOT NULL';
const scopedBooking=`EXISTS(SELECT 1 FROM ${P}bookings b WHERE (b.tenant_id,b.id)=(t.tenant_id,t.booking_id) AND b.buyer_user_id=$1)`;
const agentBooking=`EXISTS(SELECT 1 FROM ${P}assignments a JOIN ${P}workers w ON (w.tenant_id,w.id)=(a.tenant_id,a.worker_id) WHERE (a.tenant_id,a.booking_id)=(t.tenant_id,t.booking_id) AND w.agency_id=$1)`;
export const batch2Reads:Record<string,string>={
 'admin.governance.rbac-matrix':table('governance_evidence_events','event_kind',adminScopeSql+" AND control_domain='RBAC'"),
 'admin.governance.rls-register':table('governance_evidence_events','event_kind',adminScopeSql+" AND control_domain='RLS'"),
 'admin.governance.risk-register':table('governance_evidence_events','control_domain',adminScopeSql+" AND event_kind='RISK_FLAGGED'"),
 'admin.governance.board-evidence':table('governance_evidence_events','control_domain',adminScopeSql+" AND event_kind='EVIDENCE_ATTESTED'"),
 'admin.team-leads.escalations':table('shift_execution_events','status_tag',adminScopeSql+" AND event_kind='CAPTAIN_PING'"),
 'buyer.home.contacts':`SELECT t.id AS cursor_id,t.id AS "recordRef",t.status,t.updated_at AS "updatedAt" FROM ${P}booking_team_leads t WHERE t.status='ACTIVE' AND ${scopedBooking}`,
 'buyer.agencies.restrictions':`SELECT t.id AS cursor_id,t.id AS "recordRef",t.term_kind AS status,t.created_at AS "updatedAt" FROM ${P}commercial_term_events t WHERE t.term_kind='PARTNER_RESTRICTION_SET' AND t.property_id=(SELECT property_id FROM ${P}users WHERE id=$1)`,
 'agency.vault.audits':`SELECT r.id AS cursor_id,r.id AS "recordRef",r.decision AS status,r.created_at AS "updatedAt" FROM ${P}agency_compliance_doc_reviews r JOIN ${P}agency_compliance_docs d ON (d.tenant_id,d.id)=(r.tenant_id,r.doc_id) WHERE d.agency_user_id=$1`,
 'agency.onboarding.go-live':`SELECT p.id AS cursor_id,p.id AS "recordRef",CASE WHEN p.status<>'VERIFIED' THEN p.status WHEN NOT EXISTS(SELECT 1 FROM ${P}agency_compliance_docs d WHERE d.tenant_id=p.tenant_id AND d.agency_user_id=p.user_id AND d.doc_type='GST_REG' AND d.status='VERIFIED' AND d.expiry_date>=current_date) THEN 'DOCUMENT_REVIEW_REQUIRED' ELSE 'VERIFIED_PROFILE' END AS status,p.updated_at AS "updatedAt" FROM ${P}onboarding_profiles p WHERE p.user_id=$1 AND p.profile_kind='AGENCY'`,
 'buyer.home.alerts':`SELECT b.id AS cursor_id,b.id AS "recordRef",'STAFFING_SHORTFALL' AS status,b.created_at AS "updatedAt",NULL::text AS message FROM ${P}bookings b WHERE b.buyer_user_id=$1 AND b.status IN ('OPEN','ALLOCATED') AND b.starts_at BETWEEN now() AND now()+interval '24 hours' AND b.headcount>(SELECT count(*) FROM ${P}assignments a WHERE (a.tenant_id,a.booking_id)=(b.tenant_id,b.id) AND a.status='ACCEPTED') UNION ALL SELECT id,id,'BROADCAST',created_at,body FROM ${P}wave_c_broadcasts WHERE recipient_role='BUYER' AND $1::uuid IS NOT NULL`,
 'buyer.bookings.templates':`SELECT id AS cursor_id,id AS "recordRef",'SAVED' AS status,created_at AS "updatedAt",label,role_code AS "roleCode",headcount,duration_minutes AS "durationMinutes" FROM ${P}wave_c_booking_templates WHERE buyer_id=$1`,
 'buyer.bookings.drafts':`SELECT d.id AS cursor_id,d.id AS "recordRef",CASE WHEN s.draft_id IS NULL THEN 'DRAFT' ELSE 'SUBMITTED' END AS status,d.created_at AS "updatedAt",d.template_id AS "templateRef",d.shift_date::text AS "shiftDate",d.start_hour AS "startHour",d.headcount,d.version FROM ${P}wave_c_booking_draft_versions d LEFT JOIN ${P}wave_c_booking_draft_submissions s ON (s.tenant_id,s.draft_id)=(d.tenant_id,d.id) WHERE d.buyer_id=$1 AND NOT EXISTS(SELECT 1 FROM ${P}wave_c_booking_draft_versions n WHERE (n.tenant_id,n.id)=(d.tenant_id,d.id) AND n.version>d.version)`,
 'buyer.invoices.purchase-orders':`SELECT id AS cursor_id,id AS "recordRef",'RECORDED' AS status,created_at AS "updatedAt",booking_id AS "bookingRef",po_ref AS "poRef",cost_centre AS "costCentre",amount_paise::text FROM ${P}wave_c_purchase_orders WHERE buyer_id=$1`,
 'admin.finance.dead-letter':table('worker_payout_trackers','status',adminScopeSql+" AND status='FAILED'",'updated_at',',gross_amount_paise::text AS amount_paise'),
 'admin.disputes.recovery-ledger':table('commercial_term_events','term_kind',adminScopeSql+" AND term_kind='RECOVERY_LEDGER_COMMITTED'"),
 'admin.compliance.grievance-log':table('worker_grievances',"CASE WHEN status IN ('RESOLVED','CLOSED') THEN status WHEN sla_due_at<now() THEN 'OVERDUE' ELSE status END",adminScopeSql,'updated_at'),
 'admin.access.audit-stream':table('admin_control_audit_log','action',adminScopeSql),
 'admin.team-leads.briefings':table('team_lead_attestations','attestation_type',adminScopeSql),
 'buyer.venues.map':table('venue_geofence_configs',"CASE WHEN active THEN 'ACTIVE' ELSE 'INACTIVE' END",'buyer_user_id=$1','updated_at'),
 'buyer.venues.zones':table('venue_geofence_configs',"zone_code",'buyer_user_id=$1 AND active','updated_at'),
 'buyer.agencies.agreements':`SELECT t.id AS cursor_id,t.id AS "recordRef",t.status,t.updated_at AS "updatedAt" FROM ${P}shift_quotes t WHERE t.status='ACCEPTED' AND ${scopedBooking}`,
 'buyer.settings.sessions':table('auth_sessions_meta',"CASE WHEN revoked_at IS NOT NULL THEN 'REVOKED' WHEN expires_at<=now() THEN 'EXPIRED' ELSE 'ACTIVE' END",'user_id=$1','last_seen_at'),
 'agency.settings.sessions':table('auth_sessions_meta',"CASE WHEN revoked_at IS NOT NULL THEN 'REVOKED' WHEN expires_at<=now() THEN 'EXPIRED' ELSE 'ACTIVE' END",'user_id=$1','last_seen_at'),
 'worker.account.devices':table('auth_sessions_meta',"CASE WHEN revoked_at IS NOT NULL THEN 'REVOKED' WHEN expires_at<=now() THEN 'EXPIRED' ELSE 'ACTIVE' END",'user_id=$1','last_seen_at'),
 'agency.home.notifications':`SELECT id AS cursor_id,id AS "recordRef",status,updated_at AS "updatedAt",NULL::text AS message FROM ${P}notification_outbox WHERE recipient_user_id=$1 UNION ALL SELECT id,id,'BROADCAST',created_at,body FROM ${P}wave_c_broadcasts WHERE recipient_role='AGENCY' AND $1::uuid IS NOT NULL`,
 'agency.crew.skills':`SELECT q.id AS cursor_id,q.id AS "recordRef",q.code AS status,q.created_at AS "updatedAt" FROM ${P}worker_qualification_events q JOIN ${P}workers w ON (w.tenant_id,w.user_id)=(q.tenant_id,q.worker_user_id) WHERE w.agency_id=$1 AND q.record_kind='TRAINING_COMPLETED'`,
 'agency.disputes.splits':`SELECT t.id AS cursor_id,t.id AS "recordRef",t.term_kind AS status,t.created_at AS "updatedAt" FROM ${P}commercial_term_events t WHERE t.term_kind='RECOVERY_LEDGER_COMMITTED' AND ${agentBooking}`,
 'worker.shift.captain':`SELECT t.id AS cursor_id,t.id AS "recordRef",t.status,t.updated_at AS "updatedAt" FROM ${P}booking_team_leads t WHERE t.status='ACTIVE' AND EXISTS(SELECT 1 FROM ${P}assignments a JOIN ${P}workers w ON (w.tenant_id,w.id)=(a.tenant_id,a.worker_id) WHERE (a.tenant_id,a.booking_id)=(t.tenant_id,t.booking_id) AND a.status='ACCEPTED' AND w.user_id=$1)`,
 'admin.approvals.history':`SELECT p.id AS cursor_id,p.id AS "recordRef",d.decision AS status,d.created_at AS "updatedAt" FROM ${P}wave_c_review_proposals p JOIN ${P}wave_c_review_decisions d ON (d.tenant_id,d.proposal_id)=(p.tenant_id,p.id) WHERE p.surface='ADMIN' AND ${adminScopeSql}`,
 'buyer.approvals.history':`SELECT p.id AS cursor_id,p.id AS "recordRef",d.decision AS status,d.created_at AS "updatedAt" FROM ${P}wave_c_review_proposals p JOIN ${P}wave_c_review_decisions d ON (d.tenant_id,d.proposal_id)=(p.tenant_id,p.id) WHERE p.surface='BUYER' AND p.property_id=(SELECT property_id FROM ${P}users WHERE id=$1)`,
};
export function batch2ReadSql(c:WaveCContract){const query=batch2Reads[c.id];if(!query)return undefined;const key=c.fields.find(f=>f.key.endsWith('_status'))?.key;if(!key||!/^[a-z_]+$/.test(key))throw new Error('Invalid read projection');return `SELECT cursor_id,"recordRef",status AS "${key}","updatedAt"${c.fields.filter(f=>!['recordRef','updatedAt',key].includes(f.key)).map(f=>{if(!/^[A-Za-z_]+$/.test(f.key))throw new Error('Invalid projection');return ',"'+f.key+'"';}).join('')} FROM (${query}) scoped`;}

// Aggregate bands use individual subjects (distinct bookings/workers), never row-count proxies for anonymity.
const bookings=(scope:string)=>`SELECT count(*)::int AS cohort, count(*) FILTER(WHERE fulfilled>=headcount)::text AS n, count(*)::text AS denominator FROM (SELECT b.id,b.headcount,(SELECT count(*) FROM ${P}assignments a WHERE (a.tenant_id,a.booking_id)=(b.tenant_id,b.id) AND a.status='ACCEPTED') AS fulfilled FROM ${P}bookings b WHERE b.status='CLOSED' AND b.ends_at>=now()-interval '30 days' AND ${scope}) s`;
export const batch2Metrics:Record<string,{sql:string;mode:'count'|'ratio'|'money'}>={
 'admin.reports.attendance-sla':{sql:`SELECT count(*)::int AS cohort,count(*) FILTER(WHERE compliant)::text AS n,count(*)::text AS denominator FROM (SELECT a.worker_id,bool_and(EXISTS(SELECT 1 FROM ${P}attendance_events e WHERE (e.tenant_id,e.assignment_id)=(a.tenant_id,a.id) AND e.event_type='CHECK_IN' AND e.recorded_at<=b.starts_at)) AS compliant FROM ${P}assignments a JOIN ${P}bookings b ON (b.tenant_id,b.id)=(a.tenant_id,a.booking_id) WHERE a.worker_id IS NOT NULL AND a.status='ACCEPTED' AND b.status='CLOSED' AND b.ends_at>=now()-interval '30 days' AND ${adminScopeSql} GROUP BY a.worker_id) workers`,mode:'ratio'},
 'admin.adapters.payments':{sql:`SELECT count(*)::int AS cohort,count(*) FILTER(WHERE compliant)::text AS n,count(*)::text AS denominator FROM (SELECT worker_id,bool_and(status='PAID') AS compliant FROM ${P}worker_payout_trackers WHERE worker_id IS NOT NULL AND ${adminScopeSql} AND created_at>=now()-interval '30 days' GROUP BY worker_id) workers`,mode:'ratio'},
 'agency.reliability.variance':{sql:`SELECT count(*)::int AS cohort,count(*) FILTER(WHERE b.headcount<>verified)::text AS n,count(*)::text AS denominator FROM (SELECT b.id,b.headcount,(SELECT count(DISTINCT a.worker_id) FROM ${P}assignments a JOIN ${P}workers w ON (w.tenant_id,w.id)=(a.tenant_id,a.worker_id) WHERE (a.tenant_id,a.booking_id)=(b.tenant_id,b.id) AND w.agency_id=$1 AND EXISTS(SELECT 1 FROM ${P}attendance_events e WHERE (e.tenant_id,e.assignment_id)=(a.tenant_id,a.id) AND e.event_type='CHECK_OUT')) AS verified FROM ${P}bookings b WHERE b.status='CLOSED' AND b.ends_at>=now()-interval '30 days' AND EXISTS(SELECT 1 FROM ${P}shift_quotes q WHERE (q.tenant_id,q.booking_id)=(b.tenant_id,b.id) AND q.agency_user_id=$1 AND q.status='ACCEPTED')) b`,mode:'ratio'},
 'admin.reports.fill-rate':{sql:bookings(adminScopeSql),mode:'ratio'},
 'buyer.disputes.patterns':{sql:`SELECT count(DISTINCT b.id)::int AS cohort,count(DISTINCT d.booking_id)::text AS n FROM ${P}bookings b LEFT JOIN ${P}dispute_cases d ON (d.tenant_id,d.booking_id)=(b.tenant_id,b.id) WHERE b.buyer_user_id=$1 AND b.created_at>=now()-interval '30 days'`,mode:'count'},
 'admin.reports.dispute-ratios':{sql:`SELECT count(DISTINCT b.id)::int AS cohort,count(DISTINCT d.booking_id)::text AS n,count(DISTINCT b.id)::text AS denominator FROM ${P}bookings b LEFT JOIN ${P}dispute_cases d ON (d.tenant_id,d.booking_id)=(b.tenant_id,b.id) WHERE ${adminScopeSql} AND b.created_at>=now()-interval '30 days'`,mode:'ratio'},
 'agency.reliability.metrics':{sql:bookings(`EXISTS(SELECT 1 FROM ${P}shift_quotes q WHERE (q.tenant_id,q.booking_id)=(b.tenant_id,b.id) AND q.agency_user_id=$1 AND q.status='ACCEPTED')`),mode:'ratio'},
 'buyer.analytics.overtime':{sql:`SELECT count(DISTINCT b.id)::int AS cohort,count(DISTINCT b.id) FILTER(WHERE o.extra_minutes>0 AND o.status='APPROVED')::text AS n FROM ${P}bookings b LEFT JOIN ${P}overtime_adjustments o ON (o.tenant_id,o.booking_id)=(b.tenant_id,b.id) WHERE b.buyer_user_id=$1 AND b.created_at>=now()-interval '30 days'`,mode:'count'},
 'worker.earnings.history':{sql:`SELECT count(DISTINCT booking_id)::int AS cohort,count(DISTINCT booking_id)::text AS n FROM ${P}finance_worker_pay_terms WHERE worker_id=$1`,mode:'count'},
};
const groupedMetricIds=['admin.command.city-board','admin.reports.board-pack','buyer.analytics.spend','buyer.analytics.role-mix','buyer.agencies.scorecards'] as const;
const K_FLOOR_BIG=BigInt(M3_K_ANONYMITY_MIN);
function countBand(n:bigint,cohort:number){return cohort===0?'UNKNOWN':cohort<M3_K_ANONYMITY_MIN||n<K_FLOOR_BIG?'SUPPRESSED':n<10n?'5-9':n<20n?'10-19':'20+';}
function ratioBand(n:bigint,d:bigint,cohort:number){if(cohort===0)return 'UNKNOWN';if(cohort<M3_K_ANONYMITY_MIN||d<K_FLOOR_BIG||n<K_FLOOR_BIG||d-n<K_FLOOR_BIG)return 'SUPPRESSED';const pct=n*100n/d;return pct<25n?'0-24%':pct<50n?'25-49%':pct<75n?'50-74%':'75-100%';}
export async function readBatch2GroupedMetric(db:PoolClient,id:string,actor:string){
 if(!(groupedMetricIds as readonly string[]).includes(id))return undefined;
 let buckets:{label:string;band:string}[]=[];
 if(id==='admin.command.city-board'){
  // Latest precomputed k-safe source bucket per city; never sum overlapping cohort snapshots.
  const r=await db.query(`SELECT DISTINCT ON(city_code) city_code,cohort_size,metric_numerator::text AS n,metric_denominator::text AS d FROM ${P}report_source_events WHERE source_domain='FILL_RATE' AND surface='ADMIN' AND ${adminScopeSql} AND city_code ~ '^[A-Z]{2,16}$' AND metric_date>=current_date-30 ORDER BY city_code,metric_date DESC,created_at DESC LIMIT 100`,[actor]);
  buckets=r.rows.map(q=>({label:q.city_code,band:q.n===null||q.d===null?'UNKNOWN':ratioBand(BigInt(q.n),BigInt(q.d),q.cohort_size)}));
 }else if(id==='admin.reports.board-pack'){
  for(const [label,metric] of [['FILL_RATE','admin.reports.fill-rate'],['ATTENDANCE_SLA','admin.reports.attendance-sla'],['DISPUTE_RATIO','admin.reports.dispute-ratios']] as const){const m=await readBatch2Metric(db,metric,actor);if(m)buckets.push({label,band:m.band});}
 }else if(id==='buyer.analytics.spend'){
  const q=(await db.query(`SELECT count(DISTINCT booking_id)::int AS cohort,coalesce(sum(total_paise),0)::text AS n FROM ${P}gst_invoices WHERE org_user_id=$1 AND issue_date>=current_date-30`,[actor])).rows[0];
  const n=BigInt(q.n);buckets=[{label:'ACTUAL_INVOICED',band:q.cohort===0?'UNKNOWN':q.cohort<M3_K_ANONYMITY_MIN?'SUPPRESSED':n<1000000n?'INR_LT_10K':n<10000000n?'INR_10K_100K':n<100000000n?'INR_100K_1M':'INR_GE_1M'},{label:'BUDGET',band:'UNKNOWN'}];
 }else if(id==='buyer.analytics.role-mix'){
  const q=await db.query(`SELECT b.role_code AS label,count(DISTINCT a.worker_id)::int AS cohort,coalesce(sum(extract(epoch FROM (a.scheduled_end_at-a.scheduled_start_at)))/3600,0)::bigint::text AS n FROM ${P}assignments a JOIN ${P}bookings b ON (b.tenant_id,b.id)=(a.tenant_id,a.booking_id) WHERE b.buyer_user_id=$1 AND a.status='ACCEPTED' AND b.ends_at>=now()-interval '30 days' AND b.status='CLOSED' AND b.role_code ~ '^[A-Z_]{2,40}$' AND a.scheduled_start_at IS NOT NULL AND a.scheduled_end_at>=a.scheduled_start_at GROUP BY b.role_code ORDER BY b.role_code LIMIT 100`,[actor]);
  buckets=q.rows.map(r=>({label:r.label,band:countBand(BigInt(r.n),r.cohort)}));
 }else if(id==='buyer.agencies.scorecards'){
  const q=await db.query(`SELECT q.agency_user_id AS agency,count(DISTINCT b.id)::int AS cohort,count(DISTINCT b.id) FILTER(WHERE (SELECT count(*) FROM ${P}assignments a JOIN ${P}workers w ON (w.tenant_id,w.id)=(a.tenant_id,a.worker_id) WHERE (a.tenant_id,a.booking_id)=(b.tenant_id,b.id) AND a.status='ACCEPTED' AND w.agency_id=q.agency_user_id)>=q.headcount)::text AS n FROM ${P}shift_quotes q JOIN ${P}bookings b ON (b.tenant_id,b.id)=(q.tenant_id,q.booking_id) WHERE b.buyer_user_id=$1 AND b.status='CLOSED' AND b.ends_at>=now()-interval '30 days' AND q.status='ACCEPTED' GROUP BY q.agency_user_id ORDER BY q.agency_user_id LIMIT 100`,[actor]);
  buckets=q.rows.map(r=>({label:'AG-'+String(r.agency).slice(0,8).toUpperCase(),band:ratioBand(BigInt(r.n),BigInt(r.cohort),r.cohort)}));
 }
 return {band:'UNKNOWN',asOf:new Date().toISOString(),buckets};
}
export async function readBatch2Metric(db:PoolClient,id:string,actor:string):Promise<{band:string;asOf:string;buckets?:{label:string;band:string}[]}|undefined>{
 const grouped=await readBatch2GroupedMetric(db,id,actor);if(grouped)return grouped;
 const spec=batch2Metrics[id];if(!spec)return undefined;
 const r=(await db.query(spec.sql,[actor])).rows[0];const n=BigInt(r.n),cohort=r.cohort;
 let band='UNKNOWN';
 if(cohort>0&&cohort<M3_K_ANONYMITY_MIN)band='SUPPRESSED';
 else if(cohort>=M3_K_ANONYMITY_MIN){if(spec.mode==='ratio'){const d=BigInt(r.denominator);if(d>=K_FLOOR_BIG&&n>=K_FLOOR_BIG&&d-n>=K_FLOOR_BIG){const pct=n*100n/d;band=pct<25n?'0-24%':pct<50n?'25-49%':pct<75n?'50-74%':'75-100%';}else band='SUPPRESSED';}
 else band=n<K_FLOOR_BIG?'SUPPRESSED':n<10n?'5-9':n<20n?'10-19':'20+';}
 return {band,asOf:new Date().toISOString()};
}

export const queueIds=Object.keys(BATCH2_QUEUE_FIELDS);
// Explicit workflow targets; approval is a local reviewed proposal, never external settlement.
// Each query retrieves the current authoritative source value and version for evidence and CAS.
const targets:Record<string,string>={
 'admin.approvals.rate-cards':`SELECT quoted_rate_paise::text AS prior,row_version AS version,NULL::uuid AS property FROM ${P}shift_quotes WHERE id=$1 AND status IN ('DRAFT','SENT') AND $2::uuid IS NOT NULL`,
 'admin.approvals.credit-limits':`SELECT NULL::text AS prior,1 AS version,NULL::uuid AS property FROM ${P}users WHERE id=$1 AND role='BUYER' AND active AND $2::uuid IS NOT NULL`,
 'admin.approvals.payout-releases':`SELECT gross_amount_paise::text AS prior,1 AS version,NULL::uuid AS property FROM ${P}worker_payout_trackers WHERE id=$1 AND status='FAILED' AND $2::uuid IS NOT NULL`,
 'admin.approvals.waivers':`SELECT total_paise::text AS prior,1 AS version,NULL::uuid AS property FROM ${P}gst_invoices WHERE id=$1 AND $2::uuid IS NOT NULL`,
 'admin.finance.month-close':`SELECT to_state AS prior,1 AS version,NULL::uuid AS property FROM ${P}finance_period_events e WHERE e.id=$1 AND e.to_state='RECONCILED' AND $2::uuid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM ${P}finance_period_events n WHERE n.tenant_id=e.tenant_id AND n.period_month=e.period_month AND (n.created_at,n.id)>(e.created_at,e.id))`,
 'admin.compliance.certifications':`SELECT evidence_sha256 AS prior,1 AS version,NULL::uuid AS property FROM ${P}governance_evidence_events WHERE id=$1 AND event_kind='EVIDENCE_ATTESTED' AND $2::uuid IS NOT NULL`,
 'admin.disputes.arbitration':`SELECT status AS prior,row_version AS version,NULL::uuid AS property FROM ${P}dispute_cases WHERE id=$1 AND status='ARBITRATION' AND $2::uuid IS NOT NULL`,
 'admin.compliance.retention':`SELECT status AS prior,row_version AS version,NULL::uuid AS property FROM ${P}dpdp_requests WHERE id=$1 AND NOT legal_hold AND $2::uuid IS NOT NULL`,
 'admin.tenants.provisioning':`SELECT status AS prior,row_version AS version,NULL::uuid AS property FROM ${P}tenant_lifecycle_records WHERE id=$1 AND status='PROVISIONED' AND $2::uuid IS NOT NULL`,
 'admin.tenants.rollouts':`SELECT CASE WHEN enabled THEN 'ON' ELSE 'OFF' END AS prior,row_version AS version,NULL::uuid AS property FROM ${P}tenant_feature_flags WHERE id=$1 AND $2::uuid IS NOT NULL`,
 'admin.access.mfa-policy':`SELECT role AS prior,1 AS version,NULL::uuid AS property FROM ${P}users WHERE id=$1 AND role IN ('ADMIN','BUYER') AND active AND $2::uuid IS NOT NULL`,
 'buyer.approvals.early-release':`SELECT to_char(b.ends_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS prior,b.row_version AS version,b.property_id AS property FROM ${P}bookings b JOIN ${P}users u ON u.tenant_id=b.tenant_id AND u.id=$2 AND u.property_id=b.property_id WHERE b.id=$1 AND b.status IN ('ALLOCATED','IN_PROGRESS')`,
 'buyer.approvals.break-rules':`SELECT b.status AS prior,b.row_version AS version,b.property_id AS property FROM ${P}bookings b JOIN ${P}users u ON u.tenant_id=b.tenant_id AND u.id=$2 AND u.property_id=b.property_id WHERE b.id=$1 AND b.status IN ('ALLOCATED','IN_PROGRESS')`,
 'buyer.approvals.headcount-edits':`SELECT b.headcount::text AS prior,b.row_version AS version,b.property_id AS property FROM ${P}bookings b JOIN ${P}users u ON u.tenant_id=b.tenant_id AND u.id=$2 AND u.property_id=b.property_id WHERE b.id=$1 AND b.status='OPEN'`,
};
// Approval-queue reads. Two modes, so existing callers keep their shape:
//  - Legacy (neither `limit` nor `cursor` supplied): a bare array, capped at 100 rows, exactly as before.
//  - Paged (`limit` and/or `cursor` supplied): `{ items, hasMore, nextCursor }` in a deterministic
//    keyset order (created_at DESC, id DESC). `nextCursor` is null on the last page, so no actionable
//    record is silently dropped.
const QUEUE_PAGE_DEFAULT = DEFAULT_PAGINATION_LIMIT;
const QUEUE_PAGE_MAX = MAX_PAGINATION_LIMIT;
const QUEUE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Exact-precision Postgres timestamptz text, kept internal so keyset ties are never skipped.
const QUEUE_PG_TS_TEXT_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}(:?\d{2})?$/;

export interface QueueReadPageParams {
  readonly limit?: string | null;
  readonly cursor?: string | null;
}
export interface QueueReadPage {
  readonly items: Record<string, unknown>[];
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
}

export function encodeQueueCursor(pgTimestampText: string, proposalId: string): string {
  return Buffer.from(JSON.stringify({ t: pgTimestampText, i: proposalId }), 'utf8').toString('base64url');
}

export function decodeQueueCursor(raw: string): { t: string; i: string } {
  if (Buffer.byteLength(raw, 'utf8') > MAX_KEYSET_CURSOR_BYTES) return fail(422, 'INVALID_CURSOR');
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    return fail(422, 'INVALID_CURSOR');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fail(422, 'INVALID_CURSOR');
  const keys = Object.keys(parsed);
  const c = parsed as Record<string, unknown>;
  if (keys.length !== 2 || typeof c.t !== 'string' || typeof c.i !== 'string') return fail(422, 'INVALID_CURSOR');
  if (!QUEUE_PG_TS_TEXT_RE.test(c.t) || !QUEUE_UUID_RE.test(c.i)) return fail(422, 'INVALID_CURSOR');
  // Reject impossible calendar dates (for example 2027-02-31) before they reach SQL.
  if (parseStrictCalendarDateMs(c.t.slice(0, 10)) === null) return fail(422, 'INVALID_CURSOR');
  return { t: c.t, i: c.i };
}

function parseQueuePageSize(raw: string | null | undefined): number {
  if (raw === null || raw === undefined) return QUEUE_PAGE_DEFAULT;
  if (!/^[1-9]\d{0,2}$/.test(raw)) return fail(422, 'INVALID_LIMIT');
  const n = Number(raw);
  if (n < MIN_PAGE_LIMIT || n > QUEUE_PAGE_MAX) return fail(422, 'INVALID_LIMIT');
  return n;
}

// Static SQL for the approval queue. Only the proven-constant schema prefix is interpolated.
// Cursor and page-size values are always bound parameters ($3/$4 and the LIMIT parameter).
const QUEUE_SELECT_SQL = `SELECT p.id,coalesce(d.version,1) AS version,p.maker_id=$1 AS "makerIsCurrentUser",p.reason AS description,coalesce(d.decision,'PENDING') AS status,p.target_id AS "disputeRef",d.reason,p.prior_value AS "priorValue",p.requested_value AS "requestedValue",p.amount_paise::text AS amount_paise,p.created_at::text AS "_cat",to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "proposedAt",to_char(d.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "decidedAt",d.intent_digest AS "intentDigest",to_char(g.issued_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "mfaIssuedAt",to_char(g.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "mfaExpiresAt",to_char(g.consumed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "mfaConsumedAt" FROM ${P}wave_c_review_proposals p LEFT JOIN ${P}wave_c_review_decisions d ON (d.tenant_id,d.proposal_id)=(p.tenant_id,p.id) LEFT JOIN ${P}admin_step_up_grants g ON (g.tenant_id,g.token_digest)=(d.tenant_id,d.grant_hash) WHERE p.destination_id=$2 AND (p.surface='ADMIN' OR p.property_id=(SELECT property_id FROM ${P}users WHERE id=$1))`;
const QUEUE_ORDER_SQL = ' ORDER BY p.created_at DESC,p.id DESC';
const QUEUE_CURSOR_SQL = ' AND (p.created_at,p.id)<($3::timestamptz,$4::uuid)';
const QUEUE_LEGACY_LIMIT_SQL = ` LIMIT ${MAX_PAGE_LIMIT}`;
const QUEUE_LIMIT_NO_CURSOR_SQL = ' LIMIT $3';
const QUEUE_LIMIT_WITH_CURSOR_SQL = ' LIMIT $5';

export async function queueRead(
  db: PoolClient,
  id: string,
  actor: string,
  page?: QueueReadPageParams
): Promise<Record<string, unknown>[] | QueueReadPage> {
  // Evidence columns come from the backend row only. `intentDigest` is the decision's SHA-256 intent
  // digest. MFA timestamps come from the step-up grant whose token digest equals the decision's
  // grant_hash (both are hashOpaqueToken(token)). They are null for pending rows or when no grant
  // matches. No token, token digest, or grant hash is ever returned.
  const strip = (rows: Record<string, unknown>[]) => rows.map(({ _cat: _ignored, ...row }) => row);
  const paged = page !== undefined && (page.limit != null || page.cursor != null);

  if (!paged) {
    const q = await db.query(QUEUE_SELECT_SQL + QUEUE_ORDER_SQL + QUEUE_LEGACY_LIMIT_SQL, [actor, id]);
    return strip(q.rows as Record<string, unknown>[]);
  }

  const pageSize = parseQueuePageSize(page.limit);
  if (page.cursor != null) {
    const c = decodeQueueCursor(page.cursor);
    const q = await db.query(
      QUEUE_SELECT_SQL + QUEUE_CURSOR_SQL + QUEUE_ORDER_SQL + QUEUE_LIMIT_WITH_CURSOR_SQL,
      [actor, id, c.t, c.i, pageSize + 1]
    );
    return finishQueuePage(q.rows as Record<string, unknown>[], pageSize, strip);
  }
  const q = await db.query(
    QUEUE_SELECT_SQL + QUEUE_ORDER_SQL + QUEUE_LIMIT_NO_CURSOR_SQL,
    [actor, id, pageSize + 1]
  );
  return finishQueuePage(q.rows as Record<string, unknown>[], pageSize, strip);
}

function finishQueuePage(
  rows: Record<string, unknown>[],
  pageSize: number,
  strip: (rows: Record<string, unknown>[]) => Record<string, unknown>[]
): QueueReadPage {
  const hasMore = rows.length > pageSize;
  const pageRows = hasMore ? rows.slice(0, pageSize) : rows;
  const last = pageRows[pageRows.length - 1];
  const nextCursor = hasMore && last ? encodeQueueCursor(String(last._cat), String(last.id)) : null;
  return { items: strip(pageRows), hasMore, nextCursor };
}

type ReviewResult={subject:string;status:string;v:number};
export async function queueCreate(db:PoolClient,c:WaveCContract,actor:string,tenant:string,payload:Record<string,unknown>,safe:(v:unknown)=>string):Promise<ReviewResult>{
 const spec=BATCH2_QUEUE_FIELDS[c.id];if(!spec||Object.keys(payload).sort().join(',')!=='reason,targetRef,value')return fail(422,'INVALID_FIELDS');
 const target=String(payload.targetRef);if(!STRICT_UUID_REGEX.test(target))return fail(422,'INVALID_REFERENCE');
 const reason=safe(payload.reason);if(reason.length<3)return fail(422,'INVALID_REASON');const raw=payload.value;
 let value:string|null=null,amount:string|null=null;
 if(spec.kind==='paise'){if(!paiseSchema.safeParse(raw).success)return fail(422,'INVALID_PAISE');amount=String(raw);if(BigInt(amount)===0n)return fail(422,'INVALID_PAISE');}
 else if(spec.kind==='count'){if(typeof raw!=='number'||!Number.isInteger(raw)||raw<(spec.min??1)||raw>(spec.max??1000))return fail(422,'INVALID_QUANTITY');value=String(raw);}
 else{if(typeof raw!=='string'||!spec.options?.includes(raw))return fail(422,'INVALID_OPTION');value=raw;}
 if(!targets[c.id])return fail(503,'BINDING_NOT_IMPLEMENTED');
 const t=(await db.query(targets[c.id],[target,actor])).rows[0];if(!t)return fail(404,'NOT_FOUND');
 if(c.id==='admin.approvals.waivers'&&BigInt(amount!)>BigInt(t.prior))return fail(422,'AMOUNT_EXCEEDS_INVOICE');
 if(c.id==='admin.approvals.payout-releases'&&amount!==t.prior)return fail(422,'PAYOUT_AMOUNT_MISMATCH');
 const subject=randomUUID();
 await db.query(`INSERT INTO ${P}wave_c_review_proposals(tenant_id,id,destination_id,surface,target_id,property_id,maker_id,source_version,prior_value,requested_value,amount_paise,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,[tenant,subject,c.id,c.surface,target,t.property,actor,t.version,t.prior,value,amount,reason]);
 return {subject,status:'PENDING',v:1};
}
// [V4-WIRE-T15] Maker/checker separation via v4MakerCheckerContract. Only its SELF_APPROVAL_FORBIDDEN outcome
// is a refusal here; missing-identity outcomes keep the prior behaviour. Equality is case-insensitive (stricter).
export function isSelfApproval(makerId: unknown, checkerId: string): boolean {
  const r = assertMakerCheckerSeparation({
    persistedMakerUserId: typeof makerId === 'string' ? makerId : null,
    checkerUserId: checkerId,
  });
  return !r.ok && r.error === 'SELF_APPROVAL_FORBIDDEN';
}

export async function queueDecide(db:PoolClient,c:WaveCContract,actor:string,tenant:string,proposal:string,expectedVersion:number,payload:Record<string,unknown>,safe:(v:unknown)=>string,consume:()=>Promise<{grantHash:string;intent:string}>):Promise<ReviewResult>{
 await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['wave-c-batch2-review:'+tenant+':'+proposal]);
 const p=(await db.query(`SELECT * FROM ${P}wave_c_review_proposals WHERE id=$1 AND destination_id=$2 AND (surface='ADMIN' OR property_id=(SELECT property_id FROM ${P}users WHERE id=$3))`,[proposal,c.id,actor])).rows[0];
 if(!p)return fail(404,'NOT_FOUND');if(isSelfApproval(p.maker_id,actor))return fail(403,'SELF_APPROVAL_FORBIDDEN');
 if(expectedVersion!==1||payload.version!==1||(await db.query(`SELECT 1 FROM ${P}wave_c_review_decisions WHERE proposal_id=$1`,[proposal])).rowCount)return fail(409,'STALE_VERSION');
 if(Object.keys(payload).sort().join(',')!=='decision,reason,version'||!['APPROVED','REJECTED'].includes(String(payload.decision)))return fail(422,'INVALID_DECISION');
 const reason=safe(payload.reason);if(reason.length<3)return fail(422,'INVALID_REASON');
 const t=(await db.query(targets[c.id],[p.target_id,actor])).rows[0];if(!t||t.version!==p.source_version||t.prior!==p.prior_value)return fail(409,'SOURCE_CHANGED');
 const {grantHash,intent}=await consume();
 if(payload.decision==='APPROVED'&&c.id==='buyer.approvals.headcount-edits'){
  // Canonical booking and current property policy are locked before applying the reviewed change.
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['wave-c-batch3-pref:'+tenant+':buyer.settings.approvals:'+p.property_id]);
  const booking=(await db.query(`SELECT id,headcount,row_version,status,property_id FROM ${P}bookings WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,[tenant,p.target_id])).rows[0];
  if(!booking||booking.status!=='OPEN'||booking.property_id!==p.property_id||booking.row_version!==p.source_version||String(booking.headcount)!==p.prior_value)return fail(409,'SOURCE_CHANGED');
  const next=Number(p.requested_value);
  if(!Number.isInteger(next)||next<1||next>500)return fail(422,'INVALID_QUANTITY');
  const limit=(await db.query(`SELECT approval_headcount FROM ${P}wave_c_buyer_approval_versions WHERE property_id=$1 ORDER BY version DESC LIMIT 1`,[booking.property_id])).rows[0];
  if(limit&&next>limit.approval_headcount)return fail(422,'APPROVAL_LIMIT_EXCEEDED');
  // Do not silently rewrite or invalidate active offers/assignments.
  const obligations=await db.query(`SELECT 1 FROM ${P}assignments WHERE booking_id=$1 AND status NOT IN ('CANCELLED','REJECTED') UNION ALL SELECT 1 FROM ${P}shift_quotes WHERE booking_id=$1 AND status IN ('DRAFT','SENT','ACCEPTED') LIMIT 1`,[booking.id]);
  if(obligations.rowCount)return fail(409,'ACTIVE_BOOKING_OBLIGATIONS');
  const applied=await db.query(`UPDATE ${P}bookings SET headcount=$3,row_version=row_version+1 WHERE tenant_id=$1 AND id=$2 AND row_version=$4 AND status='OPEN' RETURNING id`,[tenant,booking.id,next,p.source_version]);
  if(applied.rowCount!==1)return fail(409,'SOURCE_CHANGED');
 }
 if(payload.decision==='APPROVED'&&c.id==='admin.tenants.rollouts'){
  // Do not overwrite a pending proposal in the canonical feature-flag workflow.
  const applied=await db.query(`UPDATE ${P}tenant_feature_flags SET enabled=$3,
    requested_by=$4,approved_by=$5,reason=$6,row_version=row_version+1,updated_at=now()
    WHERE tenant_id=$1 AND id=$2 AND row_version=$7 AND change_status='STABLE'
      AND pending_enabled IS NULL AND enabled=($8='ON') RETURNING id`,
    [tenant,p.target_id,p.requested_value==='ON',p.maker_id,actor,reason,p.source_version,p.prior_value]);
  if(applied.rowCount!==1)return fail(409,'SOURCE_CHANGED');
 }
 await db.query(`INSERT INTO ${P}wave_c_review_decisions(tenant_id,proposal_id,maker_id,checker_id,version,decision,reason,grant_hash,intent_digest) VALUES($1,$2,$3,$4,2,$5,$6,$7,$8)`,[tenant,proposal,p.maker_id,actor,payload.decision,reason,grantHash,intent]);
 return {subject:proposal,status:String(payload.decision),v:2};
}

export const batch2Intakes=[
 'admin.command.broadcasts','buyer.home.quick-rebook','buyer.gate.uniform-check','buyer.compliance.safety','agency.leads.checklists',
 'buyer.disputes.appeals','agency.disputes.evidence','worker.appeals.evidence','agency.onboarding.bank',
 'worker.schedule.cancellation','worker.safety.check-in','worker.account.data-copy','worker.account.help','agency.crew.csv-import','agency.leads.communications','agency.settlements.exports','worker.safety.emergency','worker.safety.training'
] as const;
export const batch2Preferences=['buyer.settings.profile','agency.settings.profile','worker.account.profile','agency.onboarding.service-cities','buyer.venues.check-in-rules','buyer.venues.walkthrough','buyer.venues.assets','buyer.agencies.preferences','agency.settings.templates','agency.reliability.actions','buyer.settings.integrations'] as const;
const protocol:Record<string,string>={'buyer.venues.check-in-rules':'CHECK_IN','buyer.venues.walkthrough':'WALKTHROUGH','buyer.venues.assets':'ENTRY_PASS'};
const findWorkerBooking=`SELECT b.id,b.starts_at::date::text AS shift_date FROM ${P}bookings b JOIN ${P}assignments a ON (a.tenant_id,a.booking_id)=(b.tenant_id,b.id) JOIN ${P}workers w ON (w.tenant_id,w.id)=(a.tenant_id,a.worker_id) WHERE b.id=$1 AND w.user_id=$2 AND a.status='ACCEPTED'`;
function ref(v:unknown){if(typeof v!=='string'||!STRICT_UUID_REGEX.test(v))return fail(422,'INVALID_REFERENCE');return v;}
function choice(v:unknown,opts:readonly string[]){if(typeof v!=='string'||!opts.includes(v))return fail(422,'INVALID_OPTION');return v;}
async function city(db:PoolClient,v:unknown){if(typeof v!=='string'||!/^[A-Z]{2,16}$/.test(v))return fail(422,'INVALID_CITY');if(!(await db.query(`SELECT 1 FROM ${P}city_launch_configs WHERE city_code=$1 AND launch_enabled`,[v])).rowCount)return fail(422,'CITY_NOT_CONFIGURED');return v;}
export async function batch2Intake(db:PoolClient,c:WaveCContract,actor:string,tenant:string,subject:string,p:Record<string,unknown>,key:string,safe:(v:unknown)=>string):Promise<string>{
 const id=c.id;
 if(id==='admin.command.broadcasts'){
  await db.query(`INSERT INTO ${P}wave_c_broadcasts(tenant_id,id,author_id,recipient_role,body) VALUES($1,$2,$3,$4,$5)`,[tenant,subject,actor,choice(p.recipientRole,['BUYER','AGENCY']),safe(p.safeSummary)]);return 'SAVED';
 }
 if(id==='buyer.home.quick-rebook'){
  const src=ref(p.recordRef),day=String(p.shiftDate);if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||day<=new Date().toISOString().slice(0,10))return fail(422,'INVALID_SHIFT_DATE');
  // Clone staffing need only; never copy previous assignments or payment terms.
  const r=await db.query(`INSERT INTO ${P}bookings(tenant_id,id,buyer_user_id,property_id,title,role_code,headcount,starts_at,ends_at,status,venue_config_id) SELECT tenant_id,$1,buyer_user_id,property_id,'Recurring staffing request',role_code,headcount,($3::date+(starts_at AT TIME ZONE 'Asia/Kolkata')::time) AT TIME ZONE 'Asia/Kolkata',(($3::date+(starts_at AT TIME ZONE 'Asia/Kolkata')::time) AT TIME ZONE 'Asia/Kolkata')+(ends_at-starts_at),'OPEN',venue_config_id FROM ${P}bookings WHERE id=$2 AND buyer_user_id=$4 AND status<>'CANCELLED'`,[subject,src,day,actor]);if(!r.rowCount)return fail(404,'NOT_FOUND');return 'OPEN';
 }
 if(['buyer.gate.uniform-check','buyer.compliance.safety','agency.leads.checklists'].includes(id)){
  const booking=ref(p.recordRef),kind=id==='buyer.gate.uniform-check'?'UNIFORM':id==='buyer.compliance.safety'?'VENUE_SAFETY':'AGENCY_BRIEFING';
  const predicate=c.surface==='BUYER'?'t.buyer_user_id=$1':`EXISTS(SELECT 1 FROM ${P}assignments a JOIN ${P}workers w ON (w.tenant_id,w.id)=(a.tenant_id,a.worker_id) WHERE (a.tenant_id,a.booking_id)=(t.tenant_id,t.id) AND w.agency_id=$1)`;
  if(!(await db.query(`SELECT 1 FROM ${P}bookings t WHERE t.id=$2 AND ${predicate} AND t.status IN ('OPEN','ALLOCATED','IN_PROGRESS')`,[actor,booking])).rowCount)return fail(404,'NOT_FOUND');
  await db.query(`INSERT INTO ${P}wave_c_booking_checks(tenant_id,id,booking_id,actor_id,check_kind,outcome,note) VALUES($1,$2,$3,$4,$5,$6,$7)`,[tenant,subject,booking,actor,kind,choice(p.checkOutcome,['PASS','FAIL','NOT_READY']),safe(p.safeSummary)]);return 'LOGGED';
 }
 if(['buyer.disputes.appeals','agency.disputes.evidence','worker.appeals.evidence'].includes(id)){
  const target=ref(p.recordRef),digest=String(p.evidenceDigest),summary=safe(p.safeSummary);if(!SHA256_LOWER_HEX_RE.test(digest))return fail(422,'INVALID_DIGEST');
  const worker=c.surface==='WORKER';
  const sql=worker?`SELECT 1 FROM ${P}worker_appeals WHERE id=$2 AND worker_user_id=$1 AND status IN ('SUBMITTED','UNDER_REVIEW')`:`SELECT 1 FROM ${P}dispute_cases t WHERE id=$2 AND status IN ('OPEN','UNDER_REVIEW','ARBITRATION') AND (${c.surface==='BUYER'?`t.opened_by_user_id=$1 OR ${scopedBooking}`:`t.opened_by_user_id=$1 OR ${agentBooking}`})`;
  if(!(await db.query(sql,[actor,target])).rowCount)return fail(404,'NOT_FOUND');
  const r=await db.query(`INSERT INTO ${P}wave_c_dispute_evidence(tenant_id,id,dispute_id,appeal_id,actor_id,digest_sha256,note) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,[tenant,subject,worker?null:target,worker?target:null,actor,digest,summary]);
  if(!r.rowCount)return fail(409,'EVIDENCE_ALREADY_RECORDED');
  if(!worker)await db.query(`INSERT INTO ${P}dispute_events(tenant_id,dispute_id,actor_user_id,event_type,note) VALUES($1,$2,$3,'EVIDENCE_ATTACHED','Evidence digest registered')`,[tenant,target,actor]);
  return 'LOGGED';
 }
 if(id==='agency.onboarding.bank'){
  const profile=ref(p.recordRef),masked=String(p.bankRefMasked);if(!/^\*{4}[A-Z0-9]{4}$/.test(masked))return fail(422,'MASKED_BANK_REFERENCE_REQUIRED');
  if(!(await db.query(`SELECT 1 FROM ${P}onboarding_profiles WHERE id=$1 AND user_id=$2 AND profile_kind='AGENCY'`,[profile,actor])).rowCount)return fail(404,'NOT_FOUND');
  await db.query(`INSERT INTO ${P}wave_c_bank_change_requests(tenant_id,id,agency_id,profile_id,bank_ref_masked) VALUES($1,$2,$3,$4,$5)`,[tenant,subject,actor,profile,masked]);return 'PENDING_PROVIDER';
 }
 if(id==='worker.schedule.cancellation'||id==='worker.safety.check-in'){
  const booking=ref(id==='worker.schedule.cancellation'?p.bookingId:p.recordRef),b=(await db.query(findWorkerBooking,[booking,actor])).rows[0];if(!b)return fail(404,'NOT_FOUND');
  const cityCode=await city(db,p.cityCode),cancel=id==='worker.schedule.cancellation';
  if(cancel&&p.shiftDate!==b.shift_date)return fail(422,'SHIFT_DATE_MISMATCH');
  await db.query(`INSERT INTO ${P}worker_availability_events(tenant_id,id,worker_user_id,event_kind,shift_date,window_code,city_code,is_available,safe_note,booking_id,idempotency_key) VALUES($1,$2,$3,$4,$5,'ANY',$6,$7,$8,$9,$10)`,[tenant,subject,actor,cancel?'CANCELLATION_ACK':'SAFE_RETURN_NOTE',b.shift_date,cityCode,!cancel,cancel?'Cancellation notice acknowledged':safe(p.safeSummary),booking,key]);return 'LOGGED';
 }
 if(id==='agency.settlements.exports'){
  const from=String(p.fromDate),to=String(p.toDate);
  if(!INVOICE_DATE_REGEX.test(from)||!INVOICE_DATE_REGEX.test(to)||to<from||Date.parse(to)-Date.parse(from)>92*86400000)return fail(422,'INVALID_EXPORT_WINDOW');
  const rows=(await db.query(`SELECT id,issue_date::text AS date,taxable_paise::text AS taxable,gst_paise::text AS tax,total_paise::text AS total FROM ${P}gst_invoices WHERE org_user_id=$1 AND issue_date BETWEEN $2::date AND $3::date ORDER BY issue_date,id LIMIT 501`,[actor,from,to])).rows;
  if(rows.length>500)return fail(422,'EXPORT_WINDOW_TOO_LARGE');
  const csv='invoice_ref,issue_date,taxable_paise,gst_paise,total_paise\n'+rows.map(r=>[r.id,r.date,r.taxable,r.tax,r.total].join(',')).join('\n')+'\n';
  await db.query(`INSERT INTO ${P}wave_c_settlement_exports(tenant_id,id,agency_id,from_date,to_date,row_count,csv_body,digest_sha256) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[tenant,subject,actor,from,to,rows.length,csv,computePayloadSha256(csv)]);return 'SAVED';
 }
 if(id==='agency.crew.csv-import'){
  const csv=String(p.rosterCsv);const rows=csv.trim().split(/\r?\n/);if(rows.length>MAX_BULK_BATCH_SIZE||rows.length<1)return fail(422,'INVALID_ROSTER_SIZE');
  const seen=new Set<string>();await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['wave-c-roster:'+tenant+':'+actor]);
  for(const line of rows){const match=line.match(/^([A-Z]{2,4}-[A-F0-9]{4,6}),(BANQUET_SERVER|STEWARD|KITCHEN_HELPER|HOUSEKEEPING|CAPTAIN),([1-9][0-9]{0,2})$/);
   if(!match||seen.has(match[1]))return fail(422,'INVALID_MASKED_ROSTER_ROW');seen.add(match[1]);
   if((await db.query(`SELECT 1 FROM ${P}agency_standby_pool WHERE owner_agency_id=$1 AND worker_label_masked=$2`,[actor,match[1]])).rowCount)return fail(409,'ROSTER_ALIAS_EXISTS');
   await db.query(`INSERT INTO ${P}agency_standby_pool(tenant_id,id,owner_agency_id,worker_label_masked,role_name,priority_rank,availability_status) VALUES($1,$2,$3,$4,$5,$6,'READY')`,[tenant,randomUUID(),actor,match[1],match[2],parseInt(match[3],10)]);
  }
  await db.query(`INSERT INTO ${P}roster_import_batches(tenant_id,id,agency_user_id,total_rows,accepted_rows,rejected_rows,accepted_aliases,status) VALUES($1,$2,$3,$4,$4,0,$5::jsonb,'COMPLETED')`,[tenant,subject,actor,rows.length,JSON.stringify([...seen])]);return 'SAVED';
 }
 if(id==='agency.leads.communications'){
  const booking=ref(p.recordRef),summary=safe(p.safeSummary);
  if(!(await db.query(`SELECT 1 FROM ${P}bookings b WHERE b.id=$1 AND EXISTS(SELECT 1 FROM ${P}assignments a JOIN ${P}workers w ON (w.tenant_id,w.id)=(a.tenant_id,a.worker_id) WHERE (a.tenant_id,a.booking_id)=(b.tenant_id,b.id) AND w.agency_id=$2) AND b.status IN ('ALLOCATED','IN_PROGRESS')`,[booking,actor])).rowCount)return fail(404,'NOT_FOUND');
  await db.query(`INSERT INTO ${P}wave_c_handover_notes(tenant_id,id,booking_id,author_id,kind,note) VALUES($1,$2,$3,$4,'AGENCY_HANDOVER',$5)`,[tenant,subject,booking,actor,summary]);return 'SAVED';
 }
 if(id==='worker.safety.emergency'){
  const booking=ref(p.recordRef),zone=choice(p.coarseZone,['SERVICE_GATE','BANQUET_HALL','KITCHEN','STAFF_AREA','OTHER']);
  if(!(await db.query(findWorkerBooking,[booking,actor])).rowCount)return fail(404,'NOT_FOUND');
  await db.query(`INSERT INTO ${P}sos_events(id,tenant_id,worker_user_id,booking_id,coarse_zone,status,idempotency_key) VALUES($1,$2,$3,$4,$5,'TRIGGERED',$6)`,[subject,tenant,actor,booking,zone,key]);return 'LOGGED';
 }
 if(id==='worker.safety.training'){
  const code=choice(p.trainingCode,['MANUAL_HANDLING','FOOD_HYGIENE','FIRE_SAFETY']);
  if(p.acknowledged!==true)return fail(422,'ACKNOWLEDGMENT_REQUIRED');
  await db.query(`INSERT INTO ${P}worker_qualification_events(tenant_id,id,worker_user_id,record_kind,code,status,idempotency_key) VALUES($1,$2,$3,'TRAINING_COMPLETED',$4,'ACKNOWLEDGED',$5)`,[tenant,subject,actor,code,key]);return 'LOGGED';
 }
 if(id==='worker.account.data-copy'){
  await db.query(`INSERT INTO ${P}dpdp_requests(id,tenant_id,requester_user_id,request_kind,reason_note) VALUES($1,$2,$3,'EXPORT',$4)`,[subject,tenant,actor,safe(p.safeSummary)]);
  await db.query(`INSERT INTO ${P}dpdp_request_outcomes(tenant_id,request_id,actor_user_id,outcome_status,summary) VALUES($1,$2,$3,'REQUESTED','Data access requested')`,[tenant,subject,actor]);return 'OPENED';
 }
 if(id==='worker.account.help'){
  const summary=safe(p.safeSummary);if(summary.length<3)return fail(422,'INVALID_SUMMARY');
  await db.query(`INSERT INTO ${P}support_ticket_events(tenant_id,id,worker_user_id,ticket_ref,category,event_kind,actor_role,safe_summary,idempotency_key) VALUES($1,$2,$3,$4,$5,'OPENED','WORKER',$6,$7)`,[tenant,subject,actor,'WKSUP-'+subject.slice(0,8).toUpperCase(),choice(p.supportCategory,['SHIFT_REPORTING','SCAN_FALLBACK','SAFETY_HELP','FAQ_ESCALATION']),summary,key]);return 'OPENED';
 }
 return fail(503,'BINDING_NOT_IMPLEMENTED');
}
async function property(db:PoolClient,actor:string){const p=(await db.query(`SELECT property_id FROM ${P}users WHERE id=$1 AND role='BUYER' AND active`,[actor])).rows[0]?.property_id;if(!p)return fail(403,'PROPERTY_REQUIRED');return p as string;}
export async function batch2PrefRead(db:PoolClient,c:WaveCContract,actor:string){
 let row;
 if(c.id==='buyer.settings.profile'||c.id==='agency.settings.profile'){row=(await db.query(`SELECT row_version AS version,CASE WHEN atithi_product_v1.wave_c_safe_note(org_label) THEN org_label ELSE 'REVIEW_REQUIRED' END AS "orgLabel",CASE WHEN tax_ref_masked ~ '^GST-[A-Z0-9]{4}$' THEN tax_ref_masked ELSE 'NOT-SET' END AS "taxRefMasked" FROM ${P}onboarding_profiles WHERE user_id=$1 AND profile_kind=$2`,[actor,c.surface])).rows[0];}
 else if(c.id==='worker.account.profile'){row=(await db.query(`SELECT version_no AS version,preferred_city AS "preferredCity",preferred_role AS "preferredRole" FROM ${P}user_preference_versions WHERE user_id=$1 ORDER BY version_no DESC LIMIT 1`,[actor])).rows[0];}
 else if(c.id==='buyer.agencies.preferences'){row=(await db.query(`SELECT version,agency_id AS "agencyRef",role_code AS "roleCode",priority FROM ${P}wave_c_partner_rank_versions WHERE buyer_id=$1 ORDER BY version DESC LIMIT 1`,[actor])).rows[0];}
 else if(c.id==='agency.settings.templates'){row=(await db.query(`SELECT version,role_code AS "roleCode",headcount FROM ${P}wave_c_crew_mix_versions WHERE agency_id=$1 ORDER BY version DESC LIMIT 1`,[actor])).rows[0];}
 else if(c.id==='agency.reliability.actions'){row=(await db.query(`SELECT version,metric,target_pct AS "targetPct",due_date::text AS "dueDate" FROM ${P}wave_c_reliability_target_versions WHERE agency_id=$1 ORDER BY version DESC LIMIT 1`,[actor])).rows[0];}
 else if(c.id==='buyer.settings.integrations'){row=(await db.query(`SELECT version,booking_id AS "bookingRef",system_code AS "systemCode",external_ref AS "externalRef" FROM ${P}wave_c_booking_link_versions WHERE buyer_id=$1 ORDER BY version DESC LIMIT 1`,[actor])).rows[0];}
 else if(c.id==='agency.onboarding.service-cities'){row=(await db.query(`SELECT version,city_code AS "cityCode" FROM ${P}wave_c_service_city_versions WHERE agency_id=$1 ORDER BY version DESC LIMIT 1`,[actor])).rows[0];}
 else if(protocol[c.id]){row=(await db.query(`SELECT version,instruction FROM ${P}wave_c_venue_protocol_versions WHERE property_id=$1 AND protocol=$2 ORDER BY version DESC LIMIT 1`,[await property(db,actor),protocol[c.id]])).rows[0];}
 else return fail(503,'BINDING_NOT_IMPLEMENTED');
 if(!row)return {version:0,values:null};
 const {version,...values}=row;return {version,values};
}
export async function batch2PrefWrite(db:PoolClient,c:WaveCContract,actor:string,tenant:string,p:Record<string,unknown>,expected:number,key:string,safe:(v:unknown)=>string){
 const lockKey=c.id==='worker.account.profile'?'worker-preferences:'+actor:protocol[c.id]?'venue-protocol:'+await property(db,actor)+':'+protocol[c.id]:c.id+':'+actor;
 await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[tenant+':'+lockKey]);
 const current=await batch2PrefRead(db,c,actor);if(current.version!==expected)return fail(409,'STALE_VERSION');const v=expected+1;
 if(c.id==='buyer.settings.profile'||c.id==='agency.settings.profile'){
  const label=safe(p.orgLabel),tax=String(p.taxRefMasked);if(label.length>120||!/^GST-[A-Z0-9]{4}$/.test(tax))return fail(422,'MASKED_TAX_REFERENCE_REQUIRED');
  if(expected===0){const inserted=await db.query(`INSERT INTO ${P}onboarding_profiles(tenant_id,user_id,profile_kind,org_label,tax_ref_masked,status) VALUES($1,$2,$3,$4,$5,'DRAFT') ON CONFLICT(tenant_id,user_id,profile_kind) DO NOTHING`,[tenant,actor,c.surface,label,tax]);if(!inserted.rowCount)return fail(409,'STALE_VERSION');}
  else{const r=await db.query(`UPDATE ${P}onboarding_profiles SET org_label=$4,tax_ref_masked=$5,status='DRAFT',row_version=row_version+1,updated_at=now() WHERE user_id=$1 AND profile_kind=$2 AND row_version=$3`,[actor,c.surface,expected,label,tax]);if(!r.rowCount)return fail(409,'STALE_VERSION');}
 }else if(c.id==='worker.account.profile'){
  const preferredCity=await city(db,p.preferredCity),preferredRole=choice(p.preferredRole,['BANQUET_SERVER','STEWARD','KITCHEN_HELPER','HOUSEKEEPING','CAPTAIN','ALL']);
  const prev=(await db.query(`SELECT locale,notify_offers,notify_reminders,notify_payouts,notify_safety FROM ${P}user_preference_versions WHERE user_id=$1 ORDER BY version_no DESC LIMIT 1`,[actor])).rows[0];
  await db.query(`INSERT INTO ${P}user_preference_versions(tenant_id,user_id,version_no,locale,preferred_city,preferred_role,notify_offers,notify_reminders,notify_payouts,notify_safety,idempotency_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[tenant,actor,v,prev?.locale??'en',preferredCity,preferredRole,prev?.notify_offers??false,prev?.notify_reminders??true,prev?.notify_payouts??true,prev?.notify_safety??true,key]);
 }else if(c.id==='buyer.agencies.preferences'){
  const agency=ref(p.agencyRef);if(!(await db.query(`SELECT 1 FROM ${P}users WHERE id=$1 AND active AND role='AGENCY'`,[agency])).rowCount)return fail(404,'NOT_FOUND');
  await db.query(`INSERT INTO ${P}wave_c_partner_rank_versions(tenant_id,buyer_id,version,agency_id,role_code,priority) VALUES($1,$2,$3,$4,$5,$6)`,[tenant,actor,v,agency,roleCode(p.roleCode),boundedInt(p.priority,1,100)]);
 }else if(c.id==='agency.settings.templates'){await db.query(`INSERT INTO ${P}wave_c_crew_mix_versions(tenant_id,agency_id,version,role_code,headcount) VALUES($1,$2,$3,$4,$5)`,[tenant,actor,v,roleCode(p.roleCode),boundedInt(p.headcount,MIN_HEADCOUNT,MAX_HEADCOUNT)]);}
 else if(c.id==='agency.reliability.actions'){const date=futureDate(p.dueDate);await db.query(`INSERT INTO ${P}wave_c_reliability_target_versions(tenant_id,agency_id,version,metric,target_pct,due_date) VALUES($1,$2,$3,$4,$5,$6)`,[tenant,actor,v,choice(p.metric,['FILL_RATE','ATTENDANCE_SLA']),boundedInt(p.targetPct,5,100),date]);}
 else if(c.id==='buyer.settings.integrations'){const book=ref(p.bookingRef),external=String(p.externalRef);if(!/^EXT-[A-Z0-9]{4,8}$/.test(external))return fail(422,'INVALID_EXTERNAL_REFERENCE');if(!(await db.query(`SELECT 1 FROM ${P}bookings WHERE id=$1 AND buyer_user_id=$2`,[book,actor])).rowCount)return fail(404,'NOT_FOUND');await db.query(`INSERT INTO ${P}wave_c_booking_link_versions(tenant_id,buyer_id,version,booking_id,system_code,external_ref) VALUES($1,$2,$3,$4,$5,$6)`,[tenant,actor,v,book,choice(p.systemCode,['PMS','ERP','BANQUET']),external]);}
 else if(c.id==='agency.onboarding.service-cities'){await db.query(`INSERT INTO ${P}wave_c_service_city_versions(tenant_id,agency_id,version,city_code) VALUES($1,$2,$3,$4)`,[tenant,actor,v,await city(db,p.cityCode)]);}
 else if(protocol[c.id]){await db.query(`INSERT INTO ${P}wave_c_venue_protocol_versions(tenant_id,property_id,buyer_id,protocol,version,instruction) VALUES($1,$2,$3,$4,$5,$6)`,[tenant,await property(db,actor),actor,protocol[c.id],v,safe(p.instruction)]);}
 else return fail(503,'BINDING_NOT_IMPLEMENTED');
 return v;
}

const roleCode=(v:unknown)=>choice(v,['BANQUET_SERVER','STEWARD','KITCHEN_HELPER','HOUSEKEEPING','CAPTAIN']);
function boundedInt(v:unknown,min:number,max:number){if(typeof v!=='number'||!Number.isInteger(v)||v<min||v>max)return fail(422,'INVALID_QUANTITY');return v;}
function futureDate(v:unknown){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v||v<=new Date().toISOString().slice(0,10))return fail(422,'INVALID_DATE');return v;}
export async function batch2TableWrite(db:PoolClient,c:WaveCContract,actor:string,tenant:string,p:Record<string,unknown>,safe:(v:unknown)=>string,action?:{id:string;version:number;method:string}):Promise<{subject:string;status:string;v?:number}>{
 const subject=action?.id??randomUUID(),prop=await property(db,actor);
 if(action?.method==='submit'){
  if(c.id!=='buyer.bookings.drafts'||Object.keys(p).length)return fail(422,'INVALID_SUBMIT');
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['wave-c-draft:'+tenant+':'+subject]);
  const r=(await db.query(`SELECT d.*,t.role_code,t.duration_minutes FROM ${P}wave_c_booking_draft_versions d JOIN ${P}wave_c_booking_templates t ON (t.tenant_id,t.id)=(d.tenant_id,d.template_id) WHERE d.id=$1 AND d.buyer_id=$2 AND d.property_id=$3 ORDER BY d.version DESC LIMIT 1`,[subject,actor,prop])).rows[0];if(!r)return fail(404,'NOT_FOUND');
  if(r.version!==action.version||(await db.query(`SELECT 1 FROM ${P}wave_c_booking_draft_submissions WHERE draft_id=$1`,[subject])).rowCount)return fail(409,'STALE_VERSION');
  const b=randomUUID();
  await db.query(`INSERT INTO ${P}bookings(tenant_id,id,buyer_user_id,property_id,title,role_code,headcount,starts_at,ends_at,status) SELECT $1,$2,$3,$4,'Staffing request',$5,$6,($7::date+make_interval(hours=>$8)) AT TIME ZONE 'Asia/Kolkata',(($7::date+make_interval(hours=>$8)) AT TIME ZONE 'Asia/Kolkata')+make_interval(mins=>$9),'OPEN'`,[tenant,b,actor,prop,r.role_code,r.headcount,r.shift_date,r.start_hour,r.duration_minutes]);
  await db.query(`INSERT INTO ${P}wave_c_booking_draft_submissions(tenant_id,draft_id,version,booking_id,buyer_id) VALUES($1,$2,$3,$4,$5)`,[tenant,subject,r.version,b,actor]);return {subject:b,status:'OPEN'};
 }
 const fields=BATCH2_TABLE_INPUTS[c.id];if(!fields||Object.keys(p).length!==fields.length||fields.some(f=>!Object.hasOwn(p,f.key)))return fail(422,'INVALID_FIELDS');
 if(c.id==='buyer.bookings.templates'){const label=safe(p.label);if(label.length>80)return fail(422,'INVALID_LABEL');await db.query(`INSERT INTO ${P}wave_c_booking_templates(tenant_id,id,buyer_id,property_id,label,role_code,headcount,duration_minutes) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[tenant,subject,actor,prop,label,roleCode(p.roleCode),boundedInt(p.headcount,MIN_HEADCOUNT,MAX_HEADCOUNT),boundedInt(p.durationMinutes,60,720)]);}
 else if(c.id==='buyer.bookings.drafts'){
  const template=ref(p.templateRef);if(!(await db.query(`SELECT 1 FROM ${P}wave_c_booking_templates WHERE id=$1 AND buyer_id=$2 AND property_id=$3`,[template,actor,prop])).rowCount)return fail(404,'NOT_FOUND');
  let v=1;
  if(action){await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['wave-c-draft:'+tenant+':'+subject]);const r=(await db.query(`SELECT version FROM ${P}wave_c_booking_draft_versions WHERE id=$1 AND buyer_id=$2 AND property_id=$3 ORDER BY version DESC LIMIT 1`,[subject,actor,prop])).rows[0];if(!r)return fail(404,'NOT_FOUND');if(r.version!==action.version||(await db.query(`SELECT 1 FROM ${P}wave_c_booking_draft_submissions WHERE draft_id=$1`,[subject])).rowCount)return fail(409,'STALE_VERSION');v=r.version+1;}
  await db.query(`INSERT INTO ${P}wave_c_booking_draft_versions(tenant_id,id,version,buyer_id,property_id,template_id,shift_date,start_hour,headcount) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[tenant,subject,v,actor,prop,template,futureDate(p.shiftDate),boundedInt(p.startHour,0,23),boundedInt(p.headcount,MIN_HEADCOUNT,MAX_HEADCOUNT)]);return {subject,status:'SAVED',v};
 }else if(c.id==='buyer.invoices.purchase-orders'){
  const booking=ref(p.bookingRef),po=String(p.poRef),cost=String(p.costCentre);if(!/^PO-[A-Z0-9]{4,8}$/.test(po)||! /^[A-Z]{2,8}-[A-Z0-9]{2,6}$/.test(cost)||!paiseSchema.safeParse(p.amount_paise).success)return fail(422,'INVALID_PURCHASE_ORDER');
  if(!(await db.query(`SELECT 1 FROM ${P}bookings WHERE id=$1 AND buyer_user_id=$2 AND property_id=$3`,[booking,actor,prop])).rowCount)return fail(404,'NOT_FOUND');
  const r=await db.query(`INSERT INTO ${P}wave_c_purchase_orders(tenant_id,id,buyer_id,booking_id,po_ref,cost_centre,amount_paise) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(tenant_id,buyer_id,po_ref) DO NOTHING`,[tenant,subject,actor,booking,po,cost,p.amount_paise]);if(!r.rowCount)return fail(409,'PURCHASE_ORDER_EXISTS');
 }else return fail(503,'BINDING_NOT_IMPLEMENTED');
 return {subject,status:'SAVED'};
}
